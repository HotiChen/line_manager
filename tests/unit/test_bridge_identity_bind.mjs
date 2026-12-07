/**
 * Unit Tests — 自助註冊：身分碼 → 綁定票 → POST /bridge/v1/identity/bind（經 handleBridge，真 D1、記憶體 KV、假 LINE）
 *
 * 契約（add-only）：
 *   - identity/token：contact 為 null 且金鑰（∩連結）有 contacts:bind → 多回 bind_ticket（lmt_ + 43）與 bind_ticket_expires_at；
 *     其他情形這兩個欄位不存在（不是 null）
 *   - identity/bind：identity:read + contacts:bind；{bind_ticket, external_contact_ref}
 *     票 30 分鐘、單次、只存雜湊、綁連結與「證明過身分的 LINE 使用者」；錯票一律 400 INVALID_TICKET
 *     成功 → 200 {contact:{external_contact_ref, status}, created}；已綁定 → created:false 回既有 ref；
 *     ref 被別人綁 → 409 REF_TAKEN 且票不消耗；每連結每分鐘 30 次
 *   - LINE userId 不進任何回應、稽核、log；票明文不進資料庫
 */
import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { createTestD1 } from '../helpers/mock_d1.mjs';
import { seedLink, all, count } from '../helpers/bridge_seed.mjs';
import { BotKeys, UserKeys } from '../../worker_src/lib/kv_schema.js';
import { sha256Hex } from '../../worker_src/lib/crypto_util.js';
import { handleBridge } from '../../worker_src/bridge/index.js';
import { isIdentityRoute, isBridgeServiceRoute } from '../../worker_src/bridge/routes.js';
import { requiresAuthentication } from '../../worker_src/middleware/auth_routes.js';
import * as bdb from '../../worker_src/bridge/db.js';

const ORIGIN = 'https://worker.example.com';
const OWNER = 'Uowner0000000000000000000000001';
const BOT = 'Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbb01';
const BOT2 = 'Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbb02';
const ENC_KEY = Buffer.alloc(32, 7).toString('base64');
const CHANNEL_ID = '1234567890';
const CHANNEL_SECRET = 'b'.repeat(32);
const LIFF_ID = '1234567890-AbCdEfGh';
const LNK = 'lnk_aaaaaaaaaaaaaaaa';
const LNK_B = 'lnk_bbbbbbbbbbbbbbbb';
const PRD = 'prd_aaaaaaaaaaaa';
const PRD_B = 'prd_bbbbbbbbbbbb';
const KEY = 'brk_aaaaaa_link-key-for-a-0000000000000000000000';
const KEY_B = 'brk_bbbbbb_link-key-for-b-0000000000000000000000';
const SCOPES = ['link:manage', 'contacts:bind', 'identity:read'];
const RETURN_URI = 'https://picker.example.com/lm/identity';
const CUSTOMER = 'Ucustomer00000000000000000000001';
const STRANGER = 'Ustranger00000000000000000000009';
const NONMEMBER = 'Unonmember0000000000000000000007';
const REF = 'customer-0001';
const REF2 = 'customer-0002';
const TICKET_RE = /^lmt_[A-Za-z0-9_-]{43}$/;
const TTL_MS = 30 * 60 * 1000;

let d1;
let env;
let kv;
let seen;
let logs;
let lineCalls;
const originalFetch = globalThis.fetch;
const originalLog = { error: console.error, warn: console.warn, log: console.log };

before(async () => { d1 = await createTestD1(); });
after(async () => { await d1.dispose(); });

const NOW_S = () => Math.floor(Date.now() / 1000);

beforeEach(async () => {
    await d1.reset();
    kv = createMockKV();
    env = { KV_LINE_STORAGE: kv, BRIDGE_DB: d1.db, BRIDGE_ENABLED: '1', AUTH_MODE: 'legacy', TOKEN_ENCRYPTION_KEY: ENC_KEY };
    seen = []; logs = []; lineCalls = [];
    const grab = (...a) => logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
    console.error = grab; console.warn = grab; console.log = grab;
    let liffApps = [];
    globalThis.fetch = async (url, init = {}) => {
        const u = String(url);
        const method = init.method || 'GET';
        lineCalls.push({ url: u, method });
        const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
        if (u.endsWith('/oauth2/v3/token')) return reply({ access_token: 'LOGIN_TOKEN_X', expires_in: 900 });
        if (u.endsWith('/liff/v1/apps') && method === 'GET') return reply({ apps: liffApps });
        if (u.endsWith('/liff/v1/apps') && method === 'POST') {
            liffApps = [{ liffId: LIFF_ID, view: JSON.parse(init.body).view }];
            return reply({ liffId: LIFF_ID });
        }
        if (u.endsWith('/oauth2/v2.1/verify')) {
            const token = new URLSearchParams(init.body).get('id_token');
            if (token.startsWith('tok:')) return reply({ iss: 'https://access.line.me', sub: token.slice(4), aud: CHANNEL_ID, exp: NOW_S() + 3600, iat: NOW_S() });
            return reply({ error_description: 'Invalid IdToken.' }, 400);
        }
        throw new Error(`unexpected fetch ${method} ${u}`);
    };
    await kv.put(BotKeys.permissions(BOT), JSON.stringify({ users: [{ userId: OWNER, role: 'owner' }] }));
    await kv.put(UserKeys.bots(OWNER), JSON.stringify({ bots: [{ botId: BOT, role: 'owner' }], currentBotId: BOT }));
    await kv.put(BotKeys.owner(BOT), OWNER);
    // webhook 建立的會員才有 botIds（= 加過這個 OA 好友、和它互動過）
    for (const u of [CUSTOMER, STRANGER]) await kv.put(BotKeys.member(BOT, u), JSON.stringify({ memberId: u, tags: [], botIds: [BOT] }));
});
afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.assign(console, originalLog);
});

async function call(method, path, { headers = {}, body, e = env, raw } = {}) {
    const init = { method, headers: { ...headers } };
    if (body !== undefined) { init.body = raw ? body : JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
    const url = new URL(`${ORIGIN}${path}`);
    const res = await handleBridge(new Request(url, init), e, url.pathname);
    const text = await res.text();
    seen.push(text);
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* 204 */ }
    return { res, text, body: parsed };
}
const errCode = (r) => r.body && r.body.error && r.body.error.code;
const exchange = (sub = CUSTOMER, e = env) => call('POST', '/bridge/v1/identity/exchange', { e, body: { bot_id: BOT, id_token: `tok:${sub}`, p: 'ip' } });
const redeem = (code, key = KEY, e = env) => call('POST', '/bridge/v1/identity/token', { e, headers: { Authorization: `Bearer ${key}` }, body: { code } });
const bind = (body, key = KEY, e = env) => call('POST', '/bridge/v1/identity/bind', { e, headers: { Authorization: `Bearer ${key}` }, body });
const codeFrom = (r) => new URL(r.body.redirect_to).searchParams.get('code');

async function setScopes(linkId, linkScopes, keyScopes = linkScopes) {
    await d1.db.prepare('UPDATE links SET scopes = ?2 WHERE link_id = ?1').bind(linkId, JSON.stringify(linkScopes)).run();
    await d1.db.prepare('UPDATE service_keys SET scopes = ?2 WHERE link_id = ?1').bind(linkId, JSON.stringify(keyScopes)).run();
}

/** 設定 channel、驗證、登記產品與連結（product_key = ip） */
async function ready(db = d1.db, e = env) {
    const owner = { 'X-User-Id': OWNER, 'X-Bot-Id': BOT };
    assert.equal((await call('PUT', '/bridge/v1/admin/identity', { e, headers: owner, body: { channel_id: CHANNEL_ID, channel_secret: CHANNEL_SECRET } })).res.status, 200);
    assert.equal((await call('POST', '/bridge/v1/identity/verify', { e, body: { bot_id: BOT, id_token: `tok:${CUSTOMER}` } })).res.status, 200);
    await seedLink(db, { linkId: LNK, productId: PRD, botId: BOT, key: KEY, scopes: SCOPES });
    await db.prepare("UPDATE products SET product_key = 'ip', identity_return_uris = ?2, scopes = ?3 WHERE product_id = ?1")
        .bind(PRD, JSON.stringify([RETURN_URI]), JSON.stringify(SCOPES)).run();
}

/** 跑完 exchange → token，回 token 的回應 */
async function ticketFor(sub = CUSTOMER) {
    const r = await redeem(codeFrom(await exchange(sub)));
    assert.equal(r.res.status, 200, r.text);
    return r;
}
async function freshTicket(sub = CUSTOMER) {
    const r = await ticketFor(sub);
    assert.match(r.body.bind_ticket, TICKET_RE, r.text);
    return r.body.bind_ticket;
}
const insertContact = (ref, user, { link = LNK, status = 'bound' } = {}) => d1.db.prepare(
    'INSERT INTO contacts (link_id, external_contact_ref, bot_id, line_user_id, status, bound_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 1, 1)'
).bind(link, ref, BOT, user, status).run();
const contactRows = () => all(d1.db, 'SELECT link_id, external_contact_ref, line_user_id, status FROM contacts ORDER BY external_contact_ref');

// ───────────────────────── identity/token 發票 ─────────────────────────

describe('POST /identity/token：未綁定且有 contacts:bind → 多回 bind_ticket', () => {
    it('回 bind_ticket（lmt_ + 43）與 30 分鐘後的 bind_ticket_expires_at；link_id、contact 不變', async () => {
        await ready();
        const before = Date.now();
        const r = await ticketFor();
        assert.deepEqual(Object.keys(r.body).sort(), ['bind_ticket', 'bind_ticket_expires_at', 'contact', 'link_id']);
        assert.equal(r.body.link_id, LNK);
        assert.equal(r.body.contact, null);
        assert.match(r.body.bind_ticket, TICKET_RE);
        const exp = Date.parse(r.body.bind_ticket_expires_at);
        assert.equal(new Date(exp).toISOString(), r.body.bind_ticket_expires_at);
        assert.ok(exp >= before + TTL_MS - 1000 && exp <= Date.now() + TTL_MS + 1000, r.body.bind_ticket_expires_at);
        assert.equal(r.res.headers.get('cache-control'), 'no-store');
    });

    it('每次不同；資料庫只存 SHA-256，任何表都沒有票的明文', async () => {
        await ready();
        const a = await freshTicket();
        const b = await freshTicket();
        assert.notEqual(a, b);
        const rows = await all(d1.db, 'SELECT * FROM identity_bind_tickets WHERE ticket_hash IS NOT NULL ORDER BY created_at');
        assert.equal(rows.length, 2);
        const hashes = rows.map((x) => x.ticket_hash).sort();
        assert.deepEqual(hashes, [await sha256Hex(a), await sha256Hex(b)].sort());
        const dump = JSON.stringify(await Promise.all(['identity_bind_tickets', 'identity_codes', 'audit_log', 'contacts', 'counters'].map((t) => all(d1.db, `SELECT * FROM ${t}`))));
        assert.ok(!dump.includes(a) && !dump.includes(b));
        assert.ok(!dump.includes(a.slice(4)) && !dump.includes(b.slice(4)));
    });

    it('已綁定 → 沒有 bind_ticket／bind_ticket_expires_at 欄位（不是 null）', async () => {
        await ready();
        await insertContact(REF, CUSTOMER);
        const r = await ticketFor();
        assert.deepEqual(r.body, { link_id: LNK, contact: { external_contact_ref: REF, status: 'bound' } });
        assert.equal(await count(d1.db, 'identity_bind_tickets'), 0, '已綁定不該留下待用票');
    });

    it('連結沒有 contacts:bind → 沒有票（也不留待用列）', async () => {
        await ready();
        await setScopes(LNK, ['identity:read']);
        const r = await ticketFor();
        assert.deepEqual(r.body, { link_id: LNK, contact: null });
        assert.equal(await count(d1.db, 'identity_bind_tickets'), 0);
    });

    it('連結有 contacts:bind、但金鑰沒有 → 沒有票（principal 是 金鑰 ∩ 連結）', async () => {
        await ready();
        await setScopes(LNK, SCOPES, ['identity:read']);
        const r = await ticketFor();
        assert.deepEqual(r.body, { link_id: LNK, contact: null });
        assert.equal(await count(d1.db, 'identity_bind_tickets', 'ticket_hash IS NOT NULL'), 0);
    });

    it('不是這個 OA 的 webhook 會員（沒加過好友、沒互動過）→ 沒有票', async () => {
        await ready();
        const r = await ticketFor(NONMEMBER);
        assert.deepEqual(r.body, { link_id: LNK, contact: null });
        assert.equal(await count(d1.db, 'identity_bind_tickets'), 0);
    });

    it('待用列綁「發碼那條連結」：別條連結的金鑰兌換不了碼，也拿不到票', async () => {
        await ready();
        await seedLink(d1.db, { linkId: LNK_B, productId: PRD_B, botId: BOT2, key: KEY_B, scopes: SCOPES });
        const code = codeFrom(await exchange());
        assert.equal(errCode(await redeem(code, KEY_B)), 'INVALID_CODE');
        const ok = await redeem(code);
        assert.match(ok.body.bind_ticket, TICKET_RE);
    });

    it('資料層：activateBindTicket 只能啟用一次（同一個碼不會發出第二張票）', async () => {
        await ready();
        const code = codeFrom(await exchange());
        const codeHash = await sha256Hex(code);
        assert.equal(await bdb.activateBindTicket(env, { codeHash, linkId: LNK_B, ticketHash: 'h3'.padEnd(64, '0') }), null, '別條連結不能啟用');
        const first = await bdb.activateBindTicket(env, { codeHash, linkId: LNK, ticketHash: 'h1'.padEnd(64, '0') });
        assert.ok(first && Number.isSafeInteger(first.expiresAt));
        assert.equal(await bdb.activateBindTicket(env, { codeHash, linkId: LNK, ticketHash: 'h2'.padEnd(64, '0') }), null);
    });

    it('建立待用列時順手清掉早已過期的票', async () => {
        await ready();
        await d1.db.prepare(
            "INSERT INTO identity_bind_tickets (code_hash, ticket_hash, link_id, bot_id, line_user_id, created_at, expires_at, used_at) VALUES ('old', 'oldt', ?1, ?2, 'Uold', 1, 2, NULL)"
        ).bind(LNK, BOT).run();
        await exchange();
        assert.equal(await count(d1.db, 'identity_bind_tickets', "code_hash = 'old'"), 0);
    });
});

// ───────────────────────── identity/bind ─────────────────────────

describe('POST /bridge/v1/identity/bind', () => {
    it('成功：綁定證明過身分的 LINE 使用者 → 200 {contact:{ref, bound}, created:true}；no-store；之後 token 直接回這個 ref', async () => {
        await ready();
        const ticket = await freshTicket();
        const r = await bind({ bind_ticket: ticket, external_contact_ref: REF });
        assert.equal(r.res.status, 200, r.text);
        assert.equal(r.res.headers.get('cache-control'), 'no-store');
        assert.deepEqual(r.body, { contact: { external_contact_ref: REF, status: 'bound' }, created: true });
        assert.deepEqual(await contactRows(), [{ link_id: LNK, external_contact_ref: REF, line_user_id: CUSTOMER, status: 'bound' }]);
        // 下次走身分流程：已綁定、沒有票
        const again = await ticketFor();
        assert.deepEqual(again.body, { link_id: LNK, contact: { external_contact_ref: REF, status: 'bound' } });
    });

    it('請求裡帶 userId 一律忽略：綁的永遠是票上的人', async () => {
        await ready();
        const ticket = await freshTicket();
        const r = await bind({ bind_ticket: ticket, external_contact_ref: REF, line_user_id: STRANGER, user_id: STRANGER, userId: STRANGER, sub: STRANGER });
        assert.equal(r.res.status, 200, r.text);
        assert.deepEqual(await contactRows(), [{ link_id: LNK, external_contact_ref: REF, line_user_id: CUSTOMER, status: 'bound' }]);
    });

    it('重送冪等：成功後用同一張票＋同一個 ref 再送 → 同樣的 200 created:true；換一個 ref → INVALID_TICKET', async () => {
        await ready();
        const ticket = await freshTicket();
        const first = await bind({ bind_ticket: ticket, external_contact_ref: REF });
        assert.equal(first.res.status, 200, first.text);
        const again = await bind({ bind_ticket: ticket, external_contact_ref: REF });
        assert.equal(again.res.status, 200, again.text);
        assert.deepEqual(again.body, first.body);
        assert.deepEqual(again.body, { contact: { external_contact_ref: REF, status: 'bound' }, created: true });
        assert.equal(await count(d1.db, 'contacts'), 1);
        const other = await bind({ bind_ticket: ticket, external_contact_ref: REF2 });
        assert.equal(other.res.status, 400);
        assert.equal(errCode(other), 'INVALID_TICKET');
        assert.equal(other.body.error.retryable, false);
        assert.equal(await count(d1.db, 'contacts'), 1);
    });

    it('重送冪等只在票的原有效期內、而且綁定還在：過期、解除綁定、ref 改綁別人 → INVALID_TICKET', async () => {
        await ready();
        const ticket = await freshTicket();
        assert.equal((await bind({ bind_ticket: ticket, external_contact_ref: REF })).res.status, 200);
        const hash = await sha256Hex(ticket);
        const setExp = (v) => d1.db.prepare('UPDATE identity_bind_tickets SET expires_at = ?2 WHERE ticket_hash = ?1').bind(hash, v).run();
        await setExp(Date.now() - 1);
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF })), 'INVALID_TICKET', '過期');
        await setExp(Date.now() + 60_000);
        await d1.db.prepare('UPDATE contacts SET line_user_id = ?1').bind(STRANGER).run();
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF })), 'INVALID_TICKET', '改綁別人');
        await d1.db.prepare('DELETE FROM contacts').run();
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF })), 'INVALID_TICKET', '已解除');
        assert.equal(await count(d1.db, 'contacts'), 0, '重送不會重新建立綁定');
    });

    it('created:false（原本就綁定）之後重送同一張票 → INVALID_TICKET（產品應重新走身分流程）', async () => {
        await ready();
        const ticket = await freshTicket();
        await insertContact(REF, CUSTOMER);
        assert.equal((await bind({ bind_ticket: ticket, external_contact_ref: REF2 })).body.created, false);
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF2 })), 'INVALID_TICKET');
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF })), 'INVALID_TICKET');
    });

    it('created:false 而且送的正好是自己既有的 ref → 重送也是 INVALID_TICKET（不會被當成 created:true 重放）', async () => {
        await ready();
        const ticket = await freshTicket();
        await insertContact(REF, CUSTOMER);
        assert.equal((await bind({ bind_ticket: ticket, external_contact_ref: REF })).body.created, false);
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF })), 'INVALID_TICKET');
    });

    it('資料層：重送在產品停用或連結撤銷後失效', async () => {
        await ready();
        const ticket = await freshTicket();
        const ticketHash = await sha256Hex(ticket);
        assert.equal((await bdb.bindWithIdentityTicket(env, { ticketHash, linkId: LNK, ref: REF })).created, true);
        assert.equal((await bdb.bindWithIdentityTicket(env, { ticketHash, linkId: LNK, ref: REF })).replayed, true);
        await d1.db.prepare('UPDATE products SET disabled = 1 WHERE product_id = ?1').bind(PRD).run();
        assert.equal(await bdb.bindWithIdentityTicket(env, { ticketHash, linkId: LNK, ref: REF }), null);
        await d1.db.prepare('UPDATE products SET disabled = 0 WHERE product_id = ?1').bind(PRD).run();
        await d1.db.prepare("UPDATE links SET status = 'revoked' WHERE link_id = ?1").bind(LNK).run();
        assert.equal(await bdb.bindWithIdentityTicket(env, { ticketHash, linkId: LNK, ref: REF }), null);
    });

    it('並行：同一張票同時送出，恰好一個成功、只寫一列', async () => {
        await ready();
        const ticket = await freshTicket();
        const results = await Promise.all([REF, REF2, 'customer-0003'].map((ref) => bind({ bind_ticket: ticket, external_contact_ref: ref })));
        assert.equal(results.filter((x) => x.res.status === 200).length, 1, results.map((x) => x.text).join('\n'));
        for (const r of results.filter((x) => x.res.status !== 200)) assert.equal(errCode(r), 'INVALID_TICKET');
        assert.equal(await count(d1.db, 'contacts'), 1);
    });

    it('過期（30 分鐘）→ INVALID_TICKET，不綁定', async () => {
        await ready();
        const ticket = await freshTicket();
        await d1.db.prepare('UPDATE identity_bind_tickets SET expires_at = ?1 WHERE ticket_hash IS NOT NULL').bind(Date.now() - 1).run();
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF })), 'INVALID_TICKET');
        assert.equal(await count(d1.db, 'contacts'), 0);
    });

    it('還有效的票：expires_at 在未來就能用（邊界）', async () => {
        await ready();
        const ticket = await freshTicket();
        await d1.db.prepare('UPDATE identity_bind_tickets SET expires_at = ?1 WHERE ticket_hash IS NOT NULL').bind(Date.now() + 5000).run();
        assert.equal((await bind({ bind_ticket: ticket, external_contact_ref: REF })).res.status, 200);
    });

    it('別條連結的票（同時有兩個 scope 的另一條連結）→ INVALID_TICKET，而且不消耗', async () => {
        await ready();
        const ticket = await freshTicket();
        await seedLink(d1.db, { linkId: LNK_B, productId: PRD_B, botId: BOT2, key: KEY_B, scopes: SCOPES });
        const wrong = await bind({ bind_ticket: ticket, external_contact_ref: REF }, KEY_B);
        assert.equal(wrong.res.status, 400);
        assert.equal(errCode(wrong), 'INVALID_TICKET');
        assert.equal(await count(d1.db, 'contacts'), 0);
        const ok = await bind({ bind_ticket: ticket, external_contact_ref: REF });
        assert.equal(ok.res.status, 200, ok.text);
    });

    it('格式不合、亂票、不存在、不是字串 → INVALID_TICKET（同一種回應）', async () => {
        await ready();
        const texts = new Set();
        for (const t of ['', 'lmt_short', `lmt_${'A'.repeat(43)}`, `lmi_${'A'.repeat(43)}`, `lmt_${'A'.repeat(44)}`, `lmt_${'A'.repeat(42)}!`, 'x'.repeat(500), 5, null, undefined, ['lmt_']]) {
            const r = await bind({ bind_ticket: t, external_contact_ref: REF });
            assert.equal(r.res.status, 400, String(t));
            assert.equal(errCode(r), 'INVALID_TICKET', String(t));
            texts.add(r.text);
        }
        assert.equal(texts.size, 1);
    });

    it('external_contact_ref 不合 ContactRef → 400 INVALID_REQUEST，票不消耗；本文不是 JSON → INVALID_REQUEST', async () => {
        await ready();
        const ticket = await freshTicket();
        for (const ref of ['short', 'a'.repeat(65), 'has space ok', '中文中文中文中文', 12345678, null, undefined]) {
            const r = await bind({ bind_ticket: ticket, external_contact_ref: ref });
            assert.equal(r.res.status, 400, String(ref));
            assert.equal(errCode(r), 'INVALID_REQUEST', String(ref));
        }
        const notJson = await call('POST', '/bridge/v1/identity/bind', { headers: { Authorization: `Bearer ${KEY}` }, body: 'nope', raw: true });
        assert.equal(errCode(notJson), 'INVALID_REQUEST');
        assert.equal((await bind({ bind_ticket: ticket, external_contact_ref: REF })).res.status, 200, '票沒被燒掉');
    });

    it('在拿票與綁定之間已經綁好了（例如用綁定碼）→ 200 created:false、回他既有的 ref；票被消耗；不多寫一列', async () => {
        await ready();
        const ticket = await freshTicket();
        await insertContact(REF, CUSTOMER);
        const r = await bind({ bind_ticket: ticket, external_contact_ref: REF2 });
        assert.equal(r.res.status, 200, r.text);
        assert.deepEqual(r.body, { contact: { external_contact_ref: REF, status: 'bound' }, created: false });
        assert.deepEqual((await contactRows()).map((x) => x.external_contact_ref), [REF]);
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF2 })), 'INVALID_TICKET');
    });

    it('已綁定、而且要的 ref 正好是自己的 → created:false（冪等，不算 REF_TAKEN）', async () => {
        await ready();
        const ticket = await freshTicket();
        await insertContact(REF, CUSTOMER);
        const r = await bind({ bind_ticket: ticket, external_contact_ref: REF });
        assert.deepEqual(r.body, { contact: { external_contact_ref: REF, status: 'bound' }, created: false });
    });

    it('已綁定但狀態是 blocked → created:false，回實際狀態 blocked', async () => {
        await ready();
        const ticket = await freshTicket();
        await insertContact(REF, CUSTOMER, { status: 'blocked' });
        const r = await bind({ bind_ticket: ticket, external_contact_ref: REF2 });
        assert.equal(r.res.status, 200, r.text);
        assert.deepEqual(r.body, { contact: { external_contact_ref: REF, status: 'blocked' }, created: false });
        assert.equal(await count(d1.db, 'contacts'), 1);
    });

    it('別條連結下的綁定不算「已綁定」：照常建立', async () => {
        await ready();
        await seedLink(d1.db, { linkId: LNK_B, productId: PRD_B, botId: BOT2, key: KEY_B, scopes: SCOPES });
        await insertContact(REF, CUSTOMER, { link: LNK_B });
        const ticket = await freshTicket();
        const r = await bind({ bind_ticket: ticket, external_contact_ref: REF });
        assert.deepEqual(r.body, { contact: { external_contact_ref: REF, status: 'bound' }, created: true });
    });

    it('ref 已被另一位 LINE 使用者綁定 → 409 REF_TAKEN，票不消耗、不覆蓋；換一個 ref 就能用同一張票', async () => {
        await ready();
        await insertContact(REF, STRANGER);
        const ticket = await freshTicket();
        const r = await bind({ bind_ticket: ticket, external_contact_ref: REF });
        assert.equal(r.res.status, 409, r.text);
        assert.equal(errCode(r), 'REF_TAKEN');
        assert.equal(r.body.error.retryable, false);
        assert.deepEqual(await contactRows(), [{ link_id: LNK, external_contact_ref: REF, line_user_id: STRANGER, status: 'bound' }]);
        const used = await all(d1.db, 'SELECT used_at FROM identity_bind_tickets WHERE ticket_hash = ?1', await sha256Hex(ticket));
        assert.equal(used[0].used_at, null);
        const ok = await bind({ bind_ticket: ticket, external_contact_ref: REF2 });
        assert.deepEqual(ok.body, { contact: { external_contact_ref: REF2, status: 'bound' }, created: true });
    });

    it('ref 被別人綁定、但狀態是 blocked → 一樣 REF_TAKEN（不覆蓋）', async () => {
        await ready();
        await insertContact(REF, STRANGER, { status: 'blocked' });
        const ticket = await freshTicket();
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF })), 'REF_TAKEN');
    });

    it('過期或已用的票撞上別人的 ref → INVALID_TICKET（不洩漏 ref 是否被占用）', async () => {
        await ready();
        await insertContact(REF, STRANGER);
        const ticket = await freshTicket();
        await d1.db.prepare('UPDATE identity_bind_tickets SET expires_at = ?1 WHERE ticket_hash IS NOT NULL').bind(Date.now() - 1).run();
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF })), 'INVALID_TICKET');
        const t2 = await freshTicket();
        await d1.db.prepare('UPDATE identity_bind_tickets SET used_at = 1 WHERE ticket_hash = ?1').bind(await sha256Hex(t2)).run();
        assert.equal(errCode(await bind({ bind_ticket: t2, external_contact_ref: REF })), 'INVALID_TICKET');
    });

    it('scope：只有 identity:read、只有 contacts:bind、兩者都沒有 → 403 SCOPE_DENIED（不消耗票）', async () => {
        await ready();
        const ticket = await freshTicket();
        for (const scopes of [['identity:read'], ['contacts:bind'], ['link:manage']]) {
            await setScopes(LNK, scopes);
            const r = await bind({ bind_ticket: ticket, external_contact_ref: REF });
            assert.equal(r.res.status, 403, JSON.stringify(scopes));
            assert.equal(errCode(r), 'SCOPE_DENIED');
        }
        await setScopes(LNK, SCOPES, ['identity:read']); // 連結有、金鑰沒有
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF })), 'SCOPE_DENIED');
        await setScopes(LNK, SCOPES);
        assert.equal((await bind({ bind_ticket: ticket, external_contact_ref: REF })).res.status, 200);
    });

    it('認證：沒金鑰／亂金鑰 → 401；連結撤銷 → 403 LINK_REVOKED；GET → 404', async () => {
        await ready();
        const ticket = await freshTicket();
        assert.equal((await call('POST', '/bridge/v1/identity/bind', { body: { bind_ticket: ticket, external_contact_ref: REF } })).res.status, 401);
        assert.equal((await bind({ bind_ticket: ticket, external_contact_ref: REF }, 'brk_nope')).res.status, 401);
        assert.equal((await call('GET', '/bridge/v1/identity/bind', { headers: { Authorization: `Bearer ${KEY}` } })).res.status, 404);
        await d1.db.prepare("UPDATE links SET status = 'revoked' WHERE link_id = ?1").bind(LNK).run();
        assert.equal(errCode(await bind({ bind_ticket: ticket, external_contact_ref: REF })), 'LINK_REVOKED');
        assert.equal(await count(d1.db, 'contacts'), 0);
    });

    it('資料層：連結撤銷或產品停用後，票在資料層就失效', async () => {
        await ready();
        const ticket = await freshTicket();
        const ticketHash = await sha256Hex(ticket);
        await d1.db.prepare('UPDATE products SET disabled = 1 WHERE product_id = ?1').bind(PRD).run();
        assert.equal(await bdb.bindWithIdentityTicket(env, { ticketHash, linkId: LNK, ref: REF }), null);
        await d1.db.prepare('UPDATE products SET disabled = 0 WHERE product_id = ?1').bind(PRD).run();
        await d1.db.prepare("UPDATE links SET status = 'revoked' WHERE link_id = ?1").bind(LNK).run();
        assert.equal(await bdb.bindWithIdentityTicket(env, { ticketHash, linkId: LNK, ref: REF }), null);
        assert.equal(await count(d1.db, 'contacts'), 0);
    });

    it('限流：每連結每分鐘 30 次 → 429 RATE_LIMITED + Retry-After', async () => {
        await ready();
        const realNow = Date.now;
        const pinned = Math.floor(realNow() / 60000) * 60000 + 20000;
        Date.now = () => pinned;
        try {
            let last;
            for (let i = 0; i < 31; i++) last = await bind({ bind_ticket: `lmt_${'A'.repeat(43)}`, external_contact_ref: REF });
            assert.equal(last.res.status, 429);
            assert.equal(errCode(last), 'RATE_LIMITED');
            assert.match(last.res.headers.get('Retry-After'), /^[1-9]\d*$/);
        } finally {
            Date.now = realNow;
        }
    });

    it('綁定一個全新的 ref 不呼叫 LINE（新 ref 沒有分眾，Rich Menu 不需重算）', async () => {
        await ready();
        const ticket = await freshTicket();
        const before = lineCalls.length;
        assert.equal((await bind({ bind_ticket: ticket, external_contact_ref: REF })).res.status, 200);
        assert.equal(lineCalls.length, before);
    });
});

// ───────────────────────── 個資、稽核、路由、遷移 ─────────────────────────

describe('LINE userId 與票不外流', () => {
    it('整個流程（成功、REF_TAKEN、已綁定）之後：回應、稽核、log 都沒有 userId；log、稽核、資料庫沒有票明文', async () => {
        await ready();
        const t1 = await freshTicket();
        await bind({ bind_ticket: t1, external_contact_ref: REF }); // created
        await d1.db.prepare('DELETE FROM contacts').run();
        await insertContact(REF2, STRANGER);
        const t2 = await freshTicket();
        await bind({ bind_ticket: t2, external_contact_ref: REF2 }); // REF_TAKEN
        await insertContact('customer-0009', CUSTOMER);
        await bind({ bind_ticket: t2, external_contact_ref: 'customer-0005' }); // existing
        await ticketFor(STRANGER); // 另一位使用者也走一次身分流程（已綁定 → 沒有票）
        const stored = [
            logs.join('\n'),
            JSON.stringify(await all(d1.db, 'SELECT * FROM audit_log')),
            JSON.stringify(await all(d1.db, 'SELECT * FROM identity_codes')),
        ].join('\n');
        const responses = seen.join('\n');
        for (const s of [CUSTOMER, STRANGER]) {
            assert.ok(!stored.includes(s), `stored: ${s}`);
            assert.ok(!responses.includes(s), `responses: ${s}`);
        }
        const db = JSON.stringify(await all(d1.db, 'SELECT * FROM identity_bind_tickets'));
        for (const t of [t1, t2]) {
            assert.ok(!stored.includes(t) && !db.includes(t), '票明文進了 log／稽核／資料庫');
        }
    });

    it('稽核 bind_via_identity：成功 outcome=created、重送 outcome=replayed、已綁定 outcome=existing、REF_TAKEN result=blocked outcome=ref_taken；只有 product_id、link_id、outcome', async () => {
        await ready();
        await insertContact(REF2, STRANGER);
        const t = await freshTicket();
        await bind({ bind_ticket: t, external_contact_ref: REF2 });
        await bind({ bind_ticket: t, external_contact_ref: REF });
        await bind({ bind_ticket: t, external_contact_ref: REF }); // 重送
        await d1.db.prepare('DELETE FROM contacts WHERE external_contact_ref = ?1').bind(REF).run();
        const t2 = await freshTicket();
        await insertContact(REF, CUSTOMER);
        await bind({ bind_ticket: t2, external_contact_ref: 'customer-0003' });
        const rows = await all(d1.db, "SELECT actor_type, actor_id, action, result, detail FROM audit_log WHERE action = 'bind_via_identity' ORDER BY id");
        assert.deepEqual(rows.map((r) => [r.result, JSON.parse(r.detail)]), [
            ['blocked', { product_id: PRD, link_id: LNK, outcome: 'ref_taken' }],
            ['ok', { product_id: PRD, link_id: LNK, outcome: 'created' }],
            ['ok', { product_id: PRD, link_id: LNK, outcome: 'replayed' }],
            ['ok', { product_id: PRD, link_id: LNK, outcome: 'existing' }],
        ]);
        for (const r of rows) assert.deepEqual([r.actor_type, r.actor_id], ['service_key', LNK]);
    });
});

describe('路由分類', () => {
    it('/bridge/v1/identity/bind 是身分路由、不是 service key 路由、不是公開路徑', () => {
        assert.equal(isIdentityRoute('/bridge/v1/identity/bind'), true);
        assert.equal(isIdentityRoute('/bridge/v1/identity/bindx'), false);
        assert.equal(isBridgeServiceRoute('/bridge/v1/identity/bind'), false);
        assert.equal(requiresAuthentication('/bridge/v1/identity/bind'), true);
    });

    it('旗標關閉 → 404，不碰 D1', async () => {
        const r = await bind({ bind_ticket: `lmt_${'A'.repeat(43)}`, external_contact_ref: REF }, KEY, { ...env, BRIDGE_ENABLED: '0', BRIDGE_DB: undefined });
        assert.equal(r.res.status, 404);
    });
});

describe('缺 0009 遷移 → 身分流程照常、只是不發票；bind 回 503', () => {
    it('exchange 200、token 200 且沒有票、bind 503 INTERNAL', async () => {
        const old = await createTestD1({ upTo: '0008' });
        try {
            const e = { ...env, BRIDGE_DB: old.db };
            await ready(old.db, e);
            const ex = await exchange(CUSTOMER, e);
            assert.equal(ex.res.status, 200, ex.text);
            const r = await redeem(codeFrom(ex), KEY, e);
            assert.equal(r.res.status, 200, r.text);
            assert.deepEqual(r.body, { link_id: LNK, contact: null });
            const b = await bind({ bind_ticket: `lmt_${'A'.repeat(43)}`, external_contact_ref: REF }, KEY, e);
            assert.equal(b.res.status, 503);
            assert.equal(errCode(b), 'INTERNAL');
        } finally {
            await old.dispose();
        }
    });
});
