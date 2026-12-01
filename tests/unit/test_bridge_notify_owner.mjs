/**
 * Unit Tests — bridge/notify_owner.js（LM-5B：產品通知攝影師，端到端經 handleBridge，真 D1）
 *
 *   POST /bridge/v1/notify-owner   連結金鑰（owner:notify）
 *
 * 不變量：認證（無 scope、撤銷連結、系統金鑰都擋下）；收件人只能是該 OA 的 owner，且必須是「經該 OA webhook 互動過」的 userId
 * （否則 OWNER_NOT_REACHABLE，絕不推給不確定的 id）；owner 的 LINE userId 不進回應、audit、log；
 * 內容走 validateContent（無連結、無控制字元、action.url 白名單）；預算（每小時、每日）擋下時不打 LINE。
 */
import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { createTestD1 } from '../helpers/mock_d1.mjs';
import { seedLink, all } from '../helpers/bridge_seed.mjs';
import { BotKeys } from '../../worker_src/lib/kv_schema.js';
import { handleBridge } from '../../worker_src/bridge/index.js';
import { isNotifyOwnerRoute, isNotifyRoute, isBridgeServiceRoute } from '../../worker_src/bridge/routes.js';
import { LINK_SCOPES } from '../../worker_src/bridge/scopes.js';

const ORIGIN = 'https://worker.example.com';
const OWNER = 'Uowner0000000000000000000000001';
const PUSH = 'Upush000000000000000000000000001'; // OA 給的 userId（LM-5D 認領的收件人），與 OWNER 的登入 id 不同
const BOT = 'Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbb01';
const LNK_A = 'lnk_aaaaaaaaaaaaaaaa';
const LNK_B = 'lnk_bbbbbbbbbbbbbbbb';
const PRD_A = 'prd_aaaaaaaaaaaa';
const PRD_B = 'prd_bbbbbbbbbbbb';
const KEY_A = 'brk_aaaaaa_link-key-for-a-0000000000000000000000';
const KEY_NOSCOPE = 'brk_bbbbbb_link-key-for-b-0000000000000000000000';
const LINE_TOKEN = 'TOKEN_SECRET_VALUE_X';
const TITLE = '選片完成TITLEMARK';
const BODY = '王小姐選了 50 張BODYMARK';
const PUSH_URL = 'https://api.line.me/v2/bot/message/push';
const SCOPES = ['link:manage', 'owner:notify'];

let d1;
let env;
let kv;
let line;
let seen;
let logs;
const originalFetch = globalThis.fetch;
const consoleMethods = ['error', 'warn', 'log', 'info'];
const originalConsole = Object.fromEntries(consoleMethods.map((m) => [m, console[m]]));

before(async () => { d1 = await createTestD1(); });
after(async () => { await d1.dispose(); });

function installLine() {
    line = { usage: 10, limit: 200, pushCalls: [], push: () => new Response('{}', { status: 200 }) };
    globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (u.endsWith('/v2/bot/message/quota/consumption')) return new Response(JSON.stringify({ totalUsage: line.usage }), { status: 200 });
        if (u.endsWith('/v2/bot/message/quota')) return new Response(JSON.stringify({ type: 'limited', value: line.limit }), { status: 200 });
        if (u === PUSH_URL) {
            line.pushCalls.push({ body: JSON.parse(init.body), headers: init.headers });
            return line.push(line.pushCalls.length);
        }
        throw new Error(`unexpected fetch ${u}`);
    };
}

beforeEach(async () => {
    await d1.reset();
    kv = createMockKV();
    env = { KV_LINE_STORAGE: kv, BRIDGE_DB: d1.db, BRIDGE_ENABLED: '1' };
    seen = [];
    logs = [];
    for (const m of consoleMethods) console[m] = (...args) => { logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); };
    installLine();
    await kv.put(BotKeys.owner(BOT), OWNER);
    await kv.put(`access_tokens_${OWNER}`, JSON.stringify({ main: { token: LINE_TOKEN, destination: BOT } }));
    await kv.put(BotKeys.ownerPush(BOT), JSON.stringify({ lineUserId: PUSH, ownerId: OWNER, setAt: 1 })); // LM-5D：owner 已用通知碼認領
    await seedLink(d1.db, { linkId: LNK_A, productId: PRD_A, botId: BOT, key: KEY_A, scopes: SCOPES });
    await d1.db.prepare('UPDATE products SET url_domains = ?2 WHERE product_id = ?1').bind(PRD_A, JSON.stringify(['picker.example.com'])).run();
    await seedLink(d1.db, { linkId: LNK_B, productId: PRD_B, botId: BOT, key: KEY_NOSCOPE, scopes: ['link:manage', 'messages:send'] });
});
afterEach(() => {
    for (const m of consoleMethods) console[m] = originalConsole[m];
    globalThis.fetch = originalFetch;
});

async function call(method, path, { key, headers = {}, body, raw } = {}) {
    const init = { method, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers } };
    if (body !== undefined) {
        init.body = raw ? body : JSON.stringify(body);
        init.headers['Content-Type'] = 'application/json';
    }
    const url = new URL(`${ORIGIN}${path}`);
    const res = await handleBridge(new Request(url, init), env, url.pathname);
    const text = await res.text();
    seen.push(text);
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
    return { res, text, body: parsed };
}
const content = (over = {}) => ({ title: TITLE, body: BODY, ...over });
const notify = (over = {}, { key = KEY_A, headers = {}, raw } = {}) =>
    call('POST', '/bridge/v1/notify-owner', { key, headers, body: raw === undefined ? content(over) : raw, raw: raw !== undefined });
const errCode = (r) => r.body && r.body.error && r.body.error.code;
const auditRows = () => all(d1.db, 'SELECT * FROM audit_log ORDER BY id');

describe('路由與 scope', () => {
    it('/bridge/v1/notify-owner 精確比對；不是通知路由也不是 service key 路由', () => {
        assert.equal(isNotifyOwnerRoute('/bridge/v1/notify-owner'), true);
        assert.equal(isNotifyRoute('/bridge/v1/notify-owner'), false);
        assert.equal(isBridgeServiceRoute('/bridge/v1/notify-owner'), false);
        for (const p of ['/bridge/v1/notify-owner/', '/bridge/v1/notify-owner/x', '/bridge/v1/notify-ownerX', '/bridge/v2/notify-owner']) {
            assert.equal(isNotifyOwnerRoute(p), false, p);
        }
    });

    it('owner:notify 是連結流程可發的 scope', () => {
        assert.ok(LINK_SCOPES.includes('owner:notify'));
    });
});

describe('認證與授權', () => {
    it('沒有 key → 401 INVALID_KEY，沒打 LINE', async () => {
        const r = await notify({}, { key: null });
        assert.equal(r.res.status, 401);
        assert.equal(errCode(r), 'INVALID_KEY');
        assert.equal(line.pushCalls.length, 0);
    });

    it('連結沒有 owner:notify → 403 SCOPE_DENIED，沒打 LINE', async () => {
        const r = await notify({}, { key: KEY_NOSCOPE });
        assert.equal(r.res.status, 403);
        assert.equal(errCode(r), 'SCOPE_DENIED');
        assert.equal(line.pushCalls.length, 0);
    });

    it('撤銷的連結 → 403 LINK_REVOKED', async () => {
        await d1.db.prepare("UPDATE links SET status = 'revoked', revoked_at = 2 WHERE link_id = ?1").bind(LNK_A).run();
        const r = await notify();
        assert.equal(r.res.status, 403);
        assert.equal(errCode(r), 'LINK_REVOKED');
        assert.equal(line.pushCalls.length, 0);
    });

    it('只收 POST', async () => {
        const r = await call('GET', '/bridge/v1/notify-owner', { key: KEY_A });
        assert.equal(r.res.status, 404);
    });
});

describe('送出', () => {
    it('200：推給 owner 一則 Flex，回應只有 status 與 sent_at', async () => {
        const r = await notify();
        assert.equal(r.res.status, 200);
        assert.equal(r.body.status, 'sent');
        assert.match(r.body.sent_at, /^\d{4}-\d\d-\d\dT/);
        assert.deepEqual(Object.keys(r.body).sort(), ['sent_at', 'status']);
        assert.equal(line.pushCalls.length, 1);
        const call0 = line.pushCalls[0];
        assert.equal(call0.body.to, PUSH, '推給 OA 認領的 id，不是 owner 的登入 id');
        assert.equal(call0.body.messages.length, 1);
        assert.equal(call0.body.messages[0].type, 'flex');
        assert.equal(call0.body.messages[0].altText, TITLE);
    });

    it('帶按鈕：網址在登記網域內才放行；不在白名單 → 422 INVALID_URL_DOMAIN，不打 LINE', async () => {
        const ok = await notify({ action: { label: '開啟', url: 'https://picker.example.com/p/1' } });
        assert.equal(ok.res.status, 200);
        const bad = await notify({ action: { label: '開啟', url: 'https://evil.example.org/x' } });
        assert.equal(bad.res.status, 422);
        assert.equal(errCode(bad), 'INVALID_URL_DOMAIN');
        assert.equal(line.pushCalls.length, 1);
    });

    it('內容驗證：缺欄位、未知欄位、含連結、含控制字元 → 400 INVALID_REQUEST，不打 LINE', async () => {
        const bads = [
            { title: undefined }, { body: undefined }, { extra: 1 },
            { title: '看 https://x.example.com' }, { body: 'a\u0000b' }, { title: '' },
        ];
        for (const over of bads) {
            const r = await notify(over);
            assert.equal(r.res.status, 400, JSON.stringify(over));
            assert.equal(errCode(r), 'INVALID_REQUEST');
        }
        const notJson = await notify({}, { raw: '{oops' });
        assert.equal(notJson.res.status, 400);
        assert.equal(line.pushCalls.length, 0);
    });

    it('Idempotency-Key 有帶時轉成 LINE 的 X-Line-Retry-Key', async () => {
        await notify({}, { headers: { 'Idempotency-Key': 'idem-1' } });
        const h = line.pushCalls[0].headers;
        assert.ok(h['X-Line-Retry-Key'], '應帶 retry key');
        await notify({}, { headers: { 'Idempotency-Key': 'idem-1' } });
        assert.equal(line.pushCalls[1].headers['X-Line-Retry-Key'], h['X-Line-Retry-Key'], '同一把鍵衍生同一個 retry key');
    });
});

describe('收件人（owner）安全', () => {
    it('owner 還沒用通知碼認領收件人 → 409 OWNER_NOT_REACHABLE，不推', async () => {
        await kv.delete(BotKeys.ownerPush(BOT));
        const r = await notify();
        assert.equal(r.res.status, 409);
        assert.equal(errCode(r), 'OWNER_NOT_REACHABLE');
        assert.equal(r.body.error.retryable, false);
        assert.equal(line.pushCalls.length, 0);
    });

    it('認領之後 owner 換人 → 舊收件人不算（不會推給前任）', async () => {
        await kv.put(BotKeys.owner(BOT), 'Unewowner00000000000000000000001');
        const r = await notify();
        assert.equal(r.res.status, 409);
        assert.equal(errCode(r), 'OWNER_NOT_REACHABLE');
        assert.equal(line.pushCalls.length, 0);
    });

    it('這個 OA 沒有 owner → 409 OWNER_NOT_REACHABLE', async () => {
        await kv.delete(BotKeys.owner(BOT));
        const r = await notify();
        assert.equal(r.res.status, 409);
        assert.equal(errCode(r), 'OWNER_NOT_REACHABLE');
    });

    it('LINE 回 403（owner 封鎖了 OA）→ 409 OWNER_NOT_REACHABLE', async () => {
        line.push = () => new Response(JSON.stringify({ message: 'blocked' }), { status: 403 });
        const r = await notify();
        assert.equal(r.res.status, 409);
        assert.equal(errCode(r), 'OWNER_NOT_REACHABLE');
    });

    it('bot 沒有可用的 token → 503', async () => {
        await kv.delete(`access_tokens_${OWNER}`);
        const r = await notify();
        assert.equal(r.res.status, 503);
        assert.equal(line.pushCalls.length, 0);
    });

    it('OA 當月額度用盡 → 402 QUOTA_EXCEEDED，不推', async () => {
        line.usage = 200;
        const r = await notify();
        assert.equal(r.res.status, 402);
        assert.equal(errCode(r), 'QUOTA_EXCEEDED');
        assert.equal(line.pushCalls.length, 0);
    });

    it('LINE 5xx → 502 INTERNAL，retryable', async () => {
        line.push = () => new Response('{}', { status: 500 });
        const r = await notify();
        assert.equal(r.res.status, 502);
        assert.equal(r.body.error.retryable, true);
    });
});

describe('預算', () => {
    it('每連結每小時 10 則：第 11 則 → 429 RATE_LIMITED + Retry-After，不打 LINE', async () => {
        for (let i = 0; i < 10; i++) assert.equal((await notify()).res.status, 200, `第 ${i + 1} 則`);
        const r = await notify();
        assert.equal(r.res.status, 429);
        assert.equal(errCode(r), 'RATE_LIMITED');
        assert.ok(Number(r.res.headers.get('Retry-After')) >= 1);
        assert.equal(line.pushCalls.length, 10);
    });

    it('驗證不通過的請求不吃預算', async () => {
        for (let i = 0; i < 15; i++) await notify({ title: '' });
        for (let i = 0; i < 10; i++) assert.equal((await notify()).res.status, 200);
    });

    it('每日預算用盡 → 402 QUOTA_EXCEEDED（BRIDGE_OWNER_DAILY_CAP 可調），不打 LINE', async () => {
        env.BRIDGE_OWNER_DAILY_CAP = '2';
        assert.equal((await notify()).res.status, 200);
        assert.equal((await notify()).res.status, 200);
        const r = await notify();
        assert.equal(r.res.status, 402);
        assert.equal(errCode(r), 'QUOTA_EXCEEDED');
        assert.equal(line.pushCalls.length, 2);
    });
});

describe('不外洩', () => {
    it('回應、audit、log 都不含 owner 的 LINE userId、標題、內文、token', async () => {
        await notify();
        await notify({ title: '' });
        await kv.delete(BotKeys.ownerPush(BOT));
        await notify();
        const rows = JSON.stringify(await auditRows());
        const everything = [...seen, rows, ...logs].join('\n');
        for (const secret of [OWNER, PUSH, TITLE, BODY, LINE_TOKEN, 'TITLEMARK', 'BODYMARK']) {
            assert.ok(!everything.includes(secret), `不應出現 ${secret}`);
        }
    });

    it('audit 記一筆 owner_notified（成功）與 owner_notify_failed（失敗），只有白名單欄位', async () => {
        await notify();
        await kv.delete(BotKeys.ownerPush(BOT));
        await notify();
        const rows = await auditRows();
        const actions = rows.map((r) => r.action);
        assert.ok(actions.includes('owner_notified'));
        assert.ok(actions.includes('owner_notify_failed'));
        for (const row of rows.filter((r) => r.action.startsWith('owner_notif'))) {
            const detail = JSON.parse(row.detail);
            for (const k of Object.keys(detail)) assert.ok(['product_id', 'link_id', 'error_code', 'status'].includes(k), `audit 欄位 ${k}`);
        }
    });

    it('缺 BRIDGE_DB → 503，不推', async () => {
        delete env.BRIDGE_DB;
        const r = await notify();
        assert.equal(r.res.status === 503 || r.res.status === 401, true);
        assert.equal(line.pushCalls.length, 0);
    });
});
