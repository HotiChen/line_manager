/**
 * Unit Tests — LM-4M：產品與連結選單能力目錄（Catalog）
 *
 *   1. 純函式：validateCatalog、checkCatalogUrls、mergeCatalog、buildCatalogPostbackData、resolveBotCatalog
 *   2. 營運端點：POST /bridge/v1/admin/products 與 PATCH /bridge/v1/admin/products/{id} 帶 catalog（含清除）
 *   3. 產品端點：GET|PUT /bridge/v1/links/{link_id}/catalog（合併產品預設、覆寫、網域白名單 422、限流 429、重新授權保留、明確撤銷不保留、缺 0008 遷移 503）
 *   4. 後台端點：GET /bridge/v1/admin/richmenu-catalog（LIFF + owner、結合 identity_channels 組出 LIFF 網址、缺 scope 或身分未驗證時標記 available:false）
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { createTestD1 } from '../helpers/mock_d1.mjs';
import { withPinnedWindow } from '../helpers/pin_time.mjs';
import { seedLink } from '../helpers/bridge_seed.mjs';
import { LINK_SCOPES } from '../../worker_src/bridge/scopes.js';
import { BotKeys, UserKeys } from '../../worker_src/lib/kv_schema.js';
import { handleBridge } from '../../worker_src/bridge/index.js';
import {
    validateCatalog, checkCatalogUrls, mergeCatalog, buildCatalogPostbackData, resolveBotCatalog,
} from '../../worker_src/bridge/catalog.js';

const ORIGIN = 'https://worker.example.com';
const ADMIN = 'test-admin-secret-catalog';
const ENC_KEY = Buffer.alloc(32, 7).toString('base64');
const OWNER = 'Uowner0000000000000000000000099';
const OTHER = 'Uother0000000000000000000000099';
const BOT = 'Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbb99';
const URI = 'https://imhoti.tw/ip/callback';
const EVENT_URL = 'https://imagepicker.hotichen.workers.dev/api/line/events';
const IDENTITY_URI = 'https://imagepicker.hotichen.workers.dev/api/line/identity';
const DOMAINS = ['imhoti.tw', 'imagepicker.hotichen.workers.dev'];

describe('validateCatalog / checkCatalogUrls / mergeCatalog（純函式）', () => {
    it('空物件預設為空 items 與 segments；合法的 postback、identity、uri、segments 全數通過', () => {
        const empty = validateCatalog({}, { productKey: 'ip' });
        assert.deepEqual(empty, { value: { items: [], segments: [] } });

        const full = validateCatalog({
            items: [
                { id: 'plans', kind: 'postback', label: '工作室方案', description: '即時回覆方案摘要', action: 'plans', params: { cat: 'wedding' } },
                { id: 'my_photos', kind: 'identity', label: '我的相片', to: '/mine.html' },
                { id: 'portfolio', kind: 'uri', label: '公開作品集', url: 'https://imhoti.tw/studio/tim' },
            ],
            segments: [
                { segment: 'vip', label: 'VIP 熟客' },
            ],
        }, { productKey: 'ip' });
        assert.equal(full.error, undefined);
        assert.equal(full.value.items.length, 3);
        assert.equal(full.value.segments.length, 1);

        const urls = checkCatalogUrls(full.value, DOMAINS);
        assert.equal(urls.ok, true);
        assert.equal(urls.value.items[2].url, 'https://imhoti.tw/studio/tim');
    });

    it('postback、identity、segments 需要產品已設定 product_key；只有 uri 時不需要', () => {
        assert.ok(validateCatalog({ items: [{ id: 'plans', kind: 'postback', label: '方案', action: 'plans' }] }, { productKey: null }).error);
        assert.ok(validateCatalog({ items: [{ id: 'photos', kind: 'identity', label: '相片' }] }, { productKey: null }).error);
        assert.ok(validateCatalog({ segments: [{ segment: 'vip', label: 'VIP' }] }, { productKey: null }).error);
        const uriOnly = validateCatalog({ items: [{ id: 'site', kind: 'uri', label: '官網', url: 'https://imhoti.tw/about' }] }, { productKey: null });
        assert.equal(uriOnly.error, undefined);
    });

    it('拒絕未知欄位、跨 kind 混帶欄位、重複 id／segment、超長 label（以 code point 計）、文字夾帶連結、不合法 to', () => {
        const opts = { productKey: 'ip' };
        assert.ok(validateCatalog({ extra: 1 }, opts).error);
        assert.ok(validateCatalog({ items: [{ id: 'a', kind: 'postback', label: 'x', action: 'plans', url: 'https://imhoti.tw' }] }, opts).error);
        assert.ok(validateCatalog({ items: [{ id: 'a', kind: 'identity', label: 'x', action: 'plans' }] }, opts).error);
        assert.ok(validateCatalog({ items: [{ id: 'a', kind: 'uri', label: 'x', url: 'https://imhoti.tw', to: '/a' }] }, opts).error);
        // 重複 id
        assert.ok(validateCatalog({
            items: [
                { id: 'dup', kind: 'postback', label: '一', action: 'a' },
                { id: 'dup', kind: 'postback', label: '二', action: 'b' },
            ],
        }, opts).error);
        // 重複 segment
        assert.ok(validateCatalog({
            segments: [{ segment: 'vip', label: 'A' }, { segment: 'vip', label: 'B' }],
        }, opts).error);
        // label 20 個 emoji 通過，21 個拒絕
        assert.equal(validateCatalog({ items: [{ id: 'ok', kind: 'postback', label: '📷'.repeat(20), action: 'a' }] }, opts).error, undefined);
        assert.ok(validateCatalog({ items: [{ id: 'long', kind: 'postback', label: '📷'.repeat(21), action: 'a' }] }, opts).error);
        // 文字內不可含 http(s)://
        assert.ok(validateCatalog({ items: [{ id: 'lnk', kind: 'postback', label: 'https://x.tw', action: 'a' }] }, opts).error);
        assert.ok(validateCatalog({ items: [{ id: 'lnk', kind: 'postback', label: '方案', description: '看 http://x.tw', action: 'a' }] }, opts).error);
        // identity.to 不可為 // 開頭或非 / 開頭
        assert.ok(validateCatalog({ items: [{ id: 'id1', kind: 'identity', label: '相片', to: '//evil.com' }] }, opts).error);
        assert.ok(validateCatalog({ items: [{ id: 'id2', kind: 'identity', label: '相片', to: 'mine.html' }] }, opts).error);
        // postback 組裝後超過 300 字元拒絕
        assert.ok(validateCatalog({
            items: [{
                id: 'big', kind: 'postback', label: '過長', action: 'a'.repeat(30),
                params: { k1: 'v'.repeat(64), k2: 'v'.repeat(64), k3: 'v'.repeat(64), k4: 'v'.repeat(64), k5: 'v'.repeat(64) },
            }],
        }, opts).error);
    });

    it('checkCatalogUrls 擋下不在 url_domains、http、localhost 與 IP 位址', () => {
        for (const badUrl of ['https://evil.example.com/a', 'http://imhoti.tw/a', 'https://localhost/a', 'https://127.0.0.1/a']) {
            const parsed = validateCatalog({ items: [{ id: 'u', kind: 'uri', label: '網站', url: badUrl }] }, { productKey: 'ip' });
            assert.equal(parsed.error, undefined);
            assert.equal(checkCatalogUrls(parsed.value, DOMAINS).ok, false, badUrl);
        }
    });

    it('mergeCatalog：同 id 由連結級覆蓋原位置，新 id 接在後面；segments 同理', () => {
        const base = {
            items: [
                { id: 'my_photos', kind: 'identity', label: '我的相片' },
                { id: 'plans', kind: 'postback', label: '方案', action: 'plans' },
            ],
            segments: [{ segment: 'vip', label: 'VIP' }],
        };
        const over = {
            items: [
                { id: 'plans', kind: 'postback', label: '工作室方案', action: 'plans' },
                { id: 'portfolio', kind: 'uri', label: '作品集', url: 'https://imhoti.tw/s/tim' },
            ],
            segments: [
                { segment: 'vip', label: 'VIP 熟客' },
                { segment: 'wedding', label: '婚禮客' },
            ],
        };
        const merged = mergeCatalog(base, over);
        assert.deepEqual(merged.items.map((i) => [i.id, i.label]), [
            ['my_photos', '我的相片'],
            ['plans', '工作室方案'],
            ['portfolio', '作品集'],
        ]);
        assert.deepEqual(merged.segments, [
            { segment: 'vip', label: 'VIP 熟客' },
            { segment: 'wedding', label: '婚禮客' },
        ]);
        assert.equal(buildCatalogPostbackData('ip', 'plans', { cat: 'a b' }), 'px:ip:plans?cat=a+b');
    });

    it('resolveBotCatalog：依連結權限與 identity_channels 驗證狀態決定 available 與組出的 LINE action', () => {
        const productCatalog = {
            items: [
                { id: 'my_photos', kind: 'identity', label: '我的相片', to: '/mine.html' },
                { id: 'plans', kind: 'postback', label: '工作室方案', action: 'plans' },
            ],
            segments: [{ segment: 'vip', label: 'VIP 熟客' }],
        };
        const linkCatalog = {
            items: [{ id: 'portfolio', kind: 'uri', label: '作品集', url: 'https://imhoti.tw/s/tim' }],
            segments: [],
        };
        const unverified = resolveBotCatalog({
            links: [{
                linkId: 'lnk_1', productId: 'prd_1', productName: 'Image Picker', productKey: 'ip',
                scopes: ['link:manage', 'events:receive', 'identity:read', 'segments:write'],
                urlDomains: DOMAINS, productDisabled: false,
                productCatalog, linkCatalog,
            }],
            identityChannel: null,
        });
        assert.equal(unverified.identity_verified, false);
        const items1 = unverified.products[0].items;
        assert.equal(items1[0].available, false);
        assert.equal(items1[0].unavailable_reason, 'identity_not_verified');
        assert.equal(items1[0].line_action, null);
        assert.deepEqual(items1[1].line_action, { type: 'postback', data: 'px:ip:plans', label: '工作室方案' });
        assert.deepEqual(items1[2].line_action, { type: 'uri', uri: 'https://imhoti.tw/s/tim', label: '作品集' });
        assert.deepEqual(unverified.products[0].segments, [{ segment: 'vip', value: 'ip:vip', label: 'VIP 熟客' }]);

        const verified = resolveBotCatalog({
            links: [{
                linkId: 'lnk_1', productId: 'prd_1', productName: 'Image Picker', productKey: 'ip',
                scopes: ['link:manage', 'identity:read'],
                urlDomains: DOMAINS, productDisabled: false,
                productCatalog, linkCatalog,
            }],
            identityChannel: { liffUrl: 'https://liff.line.me/1661215693-0Y7057vq', verifiedAt: 1700000000000 },
        });
        assert.equal(verified.identity_verified, true);
        assert.deepEqual(verified.products[0].items[0].line_action, {
            type: 'uri',
            uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip&to=%2Fmine.html',
            label: '我的相片',
        });
        // 這條連結沒給 events:receive 與 segments:write → postback 標 missing_scope，segments 不回傳
        assert.equal(verified.products[0].items[1].available, false);
        assert.equal(verified.products[0].items[1].unavailable_reason, 'missing_scope');
        assert.deepEqual(verified.products[0].segments, []);
    });
});

describe('Worker 端到端：產品預設目錄、連結動態目錄、後台 Rich Menu 目錄', () => {
    let d1;
    let kv;
    let env;

    before(async () => { d1 = await createTestD1(); });
    after(async () => { await d1.dispose(); });

    beforeEach(async () => {
        await d1.reset();
        kv = createMockKV();
        env = {
            BRIDGE_ENABLED: '1',
            BRIDGE_DB: d1.db,
            KV_LINE_STORAGE: kv,
            BRIDGE_ADMIN_SECRET: ADMIN,
            TOKEN_ENCRYPTION_KEY: ENC_KEY,
            AUTH_MODE: 'legacy',
        };
        await kv.put(BotKeys.permissions(BOT), JSON.stringify({ users: [{ userId: OWNER, role: 'owner' }] }));
        await kv.put(BotKeys.info(BOT), JSON.stringify({ displayName: 'Tim Studio' }));
        await kv.put(BotKeys.owner(BOT), OWNER);
        await kv.put(UserKeys.bots(OWNER), JSON.stringify({ bots: [{ botId: BOT, role: 'owner' }] }));
    });

    async function send(method, pathname, { headers = {}, body } = {}) {
        const init = { method, headers: { ...headers } };
        if (body !== undefined) {
            init.headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body);
        }
        const res = await handleBridge(new Request(`${ORIGIN}${pathname}`, init), env, pathname);
        const text = await res.text();
        return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null, text };
    }

    async function createIpProduct(catalog) {
        const r = await send('POST', '/bridge/v1/admin/products', {
            headers: { Authorization: `Bearer ${ADMIN}` },
            body: {
                name: 'Image Picker',
                product_key: 'ip',
                redirect_uris: [URI],
                url_domains: DOMAINS,
                scopes: LINK_SCOPES,
                event_url: EVENT_URL,
                identity_return_uris: [IDENTITY_URI],
                ...(catalog !== undefined ? { catalog } : {}),
            },
        });
        assert.equal(r.status, 201, r.text);
        return r.body;
    }

    async function authorizeAndExchange(product) {
        const approve = await send('POST', '/bridge/v1/link/authorize/approve', {
            headers: { 'X-User-Id': OWNER },
            body: { product_id: product.product_id, state: 'st1', redirect_uri: URI, bot_id: BOT },
        });
        assert.equal(approve.status, 200, approve.text);
        const code = new URL(approve.body.redirect_to).searchParams.get('code');
        const tok = await send('POST', '/bridge/v1/links/token', {
            headers: { Authorization: `Bearer ${product.product_secret}` },
            body: { code, redirect_uri: URI },
        });
        assert.equal(tok.status, 200, tok.text);
        return tok.body;
    }

    it('營運登記與 PATCH 產品可設定／更新／清除預設 catalog；連結建立後立即可讀到預設並覆寫／新增專屬項目', async () => {
        const defaultCatalog = {
            items: [
                { id: 'my_photos', kind: 'identity', label: '我的相片', description: '開啟客戶相簿', to: '/mine.html' },
                { id: 'plans', kind: 'postback', label: '工作室方案', action: 'plans' },
                { id: 'status', kind: 'postback', label: '查詢進度', action: 'status' },
            ],
            segments: [{ segment: 'vip', label: 'VIP 熟客' }],
        };
        const prod = await createIpProduct(defaultCatalog);
        assert.deepEqual(prod.catalog, defaultCatalog);

        const link = await authorizeAndExchange(prod);

        // 尚未 PUT 連結目錄前，GET 直接回傳產品預設
        const initial = await send('GET', `/bridge/v1/links/${link.link_id}/catalog`, {
            headers: { Authorization: `Bearer ${link.service_key}` },
        });
        assert.equal(initial.status, 200);
        assert.deepEqual(initial.body, defaultCatalog);

        // IP 為這位攝影師動態註冊公開作品集網址，並微調 plans 按鈕名稱
        const putRes = await send('PUT', `/bridge/v1/links/${link.link_id}/catalog`, {
            headers: { Authorization: `Bearer ${link.service_key}` },
            body: {
                items: [
                    { id: 'plans', kind: 'postback', label: '拍攝方案與價目', action: 'plans' },
                    { id: 'portfolio', kind: 'uri', label: 'Tim 作品集', url: 'https://imhoti.tw/studio/tim' },
                ],
            },
        });
        assert.equal(putRes.status, 204, putRes.text);

        const merged = await send('GET', `/bridge/v1/links/${link.link_id}/catalog`, {
            headers: { Authorization: `Bearer ${link.service_key}` },
        });
        assert.equal(merged.status, 200);
        assert.deepEqual(merged.body.items.map((x) => [x.id, x.label]), [
            ['my_photos', '我的相片'],
            ['plans', '拍攝方案與價目'],
            ['status', '查詢進度'],
            ['portfolio', 'Tim 作品集'],
        ]);
        assert.deepEqual(merged.body.segments, [{ segment: 'vip', label: 'VIP 熟客' }]);

        // 設定並驗證此 OA 的 LINE 身分後，後台 richmenu-catalog 組出完整可用的動作
        await d1.db.prepare(
            `INSERT INTO identity_channels (bot_id, channel_id, secret_enc, liff_id, liff_url, verified_at, updated_at)
             VALUES (?1, '1661215693', 'enc.v1.x', '1661215693-0Y7057vq', 'https://liff.line.me/1661215693-0Y7057vq', 1700000000000, 1700000000000)`
        ).bind(BOT).run();

        const adminCat = await send('GET', '/bridge/v1/admin/richmenu-catalog', {
            headers: { 'X-User-Id': OWNER, 'X-Bot-Id': BOT },
        });
        assert.equal(adminCat.status, 200, adminCat.text);
        assert.equal(adminCat.body.identity_verified, true);
        assert.equal(adminCat.body.products.length, 1);
        const p0 = adminCat.body.products[0];
        assert.equal(p0.product_key, 'ip');
        assert.deepEqual(p0.items.map((i) => i.line_action), [
            { type: 'uri', uri: 'https://liff.line.me/1661215693-0Y7057vq?p=ip&to=%2Fmine.html', label: '我的相片' },
            { type: 'postback', data: 'px:ip:plans', label: '拍攝方案與價目' },
            { type: 'postback', data: 'px:ip:status', label: '查詢進度' },
            { type: 'uri', uri: 'https://imhoti.tw/studio/tim', label: 'Tim 作品集' },
        ]);
        assert.deepEqual(p0.segments, [{ segment: 'vip', value: 'ip:vip', label: 'VIP 熟客' }]);

        // 非該 Bot owner 查詢 → 404；未登入 → 401
        const notOwner = await send('GET', '/bridge/v1/admin/richmenu-catalog', {
            headers: { 'X-User-Id': OTHER, 'X-Bot-Id': BOT },
        });
        assert.equal(notOwner.status, 404);
        const unauth = await send('GET', '/bridge/v1/admin/richmenu-catalog', {
            headers: { 'X-Bot-Id': BOT },
        });
        assert.equal(unauth.status, 401);

        // PATCH 產品 catalog: null 可清除產品預設，只剩連結自訂項
        const patched = await send('PATCH', `/bridge/v1/admin/products/${prod.product_id}`, {
            headers: { Authorization: `Bearer ${ADMIN}` },
            body: { catalog: null },
        });
        assert.equal(patched.status, 200, patched.text);
        assert.equal(patched.body.catalog, null);

        const afterClear = await send('GET', `/bridge/v1/links/${link.link_id}/catalog`, {
            headers: { Authorization: `Bearer ${link.service_key}` },
        });
        assert.deepEqual(afterClear.body.items.map((x) => x.id), ['plans', 'portfolio']);
    });

    it('重新授權取代 active 連結時保留連結級 catalog；明確撤銷後再重新授權則不保留', async () => {
        const prod = await createIpProduct();
        const link1 = await authorizeAndExchange(prod);
        await send('PUT', `/bridge/v1/links/${link1.link_id}/catalog`, {
            headers: { Authorization: `Bearer ${link1.service_key}` },
            body: { items: [{ id: 'portfolio', kind: 'uri', label: '作品集', url: 'https://imhoti.tw/s/tim' }] },
        });

        // 直接重新授權（取代 active 連結）→ 保留
        const link2 = await authorizeAndExchange(prod);
        const kept = await send('GET', `/bridge/v1/links/${link2.link_id}/catalog`, {
            headers: { Authorization: `Bearer ${link2.service_key}` },
        });
        assert.equal(kept.body.items.length, 1);
        assert.equal(kept.body.items[0].id, 'portfolio');

        // 明確撤銷後重新授權 → 清空
        const del = await send('DELETE', `/bridge/v1/links/${link2.link_id}`, {
            headers: { Authorization: `Bearer ${link2.service_key}` },
        });
        assert.equal(del.status, 204);
        const link3 = await authorizeAndExchange(prod);
        const reset = await send('GET', `/bridge/v1/links/${link3.link_id}/catalog`, {
            headers: { Authorization: `Bearer ${link3.service_key}` },
        });
        assert.deepEqual(reset.body, { items: [], segments: [] });
    });

    it('PUT /links/{id}/catalog：非白名單網域回 422 INVALID_URL_DOMAIN、超過每分鐘 30 次回 429、稽核不含網址與文字', async () => {
        const key = 'brk_cccccc_catalog-test-key-00000000000000000000';
        await seedLink(d1.db, { linkId: 'lnk_1111111111111111', productId: 'prd_111111111111', botId: BOT, key, scopes: LINK_SCOPES });
        await d1.db.prepare('UPDATE products SET product_key = ?2, url_domains = ?3 WHERE product_id = ?1')
            .bind('prd_111111111111', 'ip', JSON.stringify(['imhoti.tw'])).run();

        const badDomain = await send('PUT', '/bridge/v1/links/lnk_1111111111111111/catalog', {
            headers: { Authorization: `Bearer ${key}` },
            body: { items: [{ id: 'bad', kind: 'uri', label: '外部網站', url: 'https://evil.example.com/phish' }] },
        });
        assert.equal(badDomain.status, 422);
        assert.equal(badDomain.body.error.code, 'INVALID_URL_DOMAIN');

        await withPinnedWindow(async () => {
            let last;
            for (let i = 0; i < 31; i++) {
                last = await send('PUT', '/bridge/v1/links/lnk_1111111111111111/catalog', {
                    headers: { Authorization: `Bearer ${key}` },
                    body: { items: [] },
                });
            }
            assert.equal(last.status, 429);
            assert.equal(last.body.error.code, 'RATE_LIMITED');
            assert.match(last.headers.get('Retry-After'), /^[1-9]\d*$/);
        });

        const audits = await d1.db.prepare("SELECT action, detail FROM audit_log WHERE action = 'link_catalog_updated'").all();
        assert.ok(audits.results.length > 0);
        for (const row of audits.results) {
            assert.doesNotMatch(String(row.detail), /evil|imhoti|外部網站/);
        }
    });

    it('缺 0008 遷移時 fail-closed 回 503 bridge_not_configured', async () => {
        const oldD1 = await createTestD1({ upTo: '0007' });
        try {
            const key = 'brk_dddddd_old-schema-key-0000000000000000000000';
            await seedLink(oldD1.db, { linkId: 'lnk_2222222222222222', productId: 'prd_222222222222', botId: BOT, key, scopes: LINK_SCOPES });
            const oldEnv = { ...env, BRIDGE_DB: oldD1.db };
            const r1 = await handleBridge(
                new Request(`${ORIGIN}/bridge/v1/links/lnk_2222222222222222/catalog`, { headers: { Authorization: `Bearer ${key}` } }),
                oldEnv,
                '/bridge/v1/links/lnk_2222222222222222/catalog'
            );
            assert.equal(r1.status, 503);

            const r2 = await handleBridge(
                new Request(`${ORIGIN}/bridge/v1/admin/richmenu-catalog`, { headers: { 'X-User-Id': OWNER, 'X-Bot-Id': BOT } }),
                oldEnv,
                '/bridge/v1/admin/richmenu-catalog'
            );
            assert.equal(r2.status, 503);
        } finally {
            await oldD1.dispose();
        }
    });
});
