/**
 * LM-5D：通知攝影師的收件人改由 OA 認人（lib/owner_push.js）
 *
 * 2026-12-01 實測：owner 的 id（LM 後台 LINE Login）與 OA 收到的 userId 屬於不同 Provider，永遠不相等，
 * 舊做法（拿登入 id 對 webhook 會員）一律 OWNER_NOT_REACHABLE。改成 owner 在後台產生一次性碼，
 * 用手機傳給 OA，webhook 記下 OA 給的 userId。
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys } from '../../worker_src/lib/kv_schema.js';
import {
    issueOwnerPushCode, tryClaimOwnerPush, readOwnerPushTarget, ownerPushStatus, clearOwnerPush,
    normalizeOwnerPushCode, OWNER_PUSH_CODE_TTL_MS, OWNER_PUSH_CLAIMED_TEXT, OWNER_PUSH_INVALID_TEXT,
} from '../../worker_src/lib/owner_push.js';

const BOT = 'Ubot00000000000000000000000000001';
const OTHER_BOT = 'Ubot00000000000000000000000000002';
const OWNER = 'Uowner0000000000000000000000001';     // LM 登入 Provider 的 id
const PUSH = 'Upush00000000000000000000000001';       // OA Provider 的 id（同一個人）
const STRANGER = 'Ustranger000000000000000000001';

let env, kv;
beforeEach(async () => {
    kv = createMockKV();
    env = { KV_LINE_STORAGE: kv };
    await kv.put(BotKeys.owner(BOT), OWNER);
    await kv.put(BotKeys.owner(OTHER_BOT), OWNER);
});

describe('normalizeOwnerPushCode', () => {
    it('認得 LMN-XXXX-XXXX-XXXX，大小寫、連字號、前後空白都可以', () => {
        assert.equal(normalizeOwnerPushCode('LMN-ABCD-EFGH-JKMN'), 'LMN-ABCDEFGHJKMN');
        assert.equal(normalizeOwnerPushCode('  lmn-abcd-efgh-jkmn \n'), 'LMN-ABCDEFGHJKMN');
        assert.equal(normalizeOwnerPushCode('LMNABCDEFGHJKMN'), 'LMN-ABCDEFGHJKMN');
    });
    it('不是通知碼 → null（客人的綁定碼 LM-… 也不是）', () => {
        for (const t of ['hi', 'LM-ABCD-EFGH-JKMN', 'LMN-ABCD-EFGH-JKM', 'LMN-ABCD-EFGH-JKMNP', 'LMN-ABCD-EFGH-JKMI',
            'x LMN-ABCD-EFGH-JKMN', '', null, 42, 'LMN-' + 'A'.repeat(100)]) {
            assert.equal(normalizeOwnerPushCode(t), null, String(t));
        }
    });
});

describe('issueOwnerPushCode', () => {
    it('owner 本人 → 一組碼，KV 只存雜湊，15 分鐘', async () => {
        const now = 1_000_000;
        const r = await issueOwnerPushCode(env, BOT, OWNER, now);
        assert.match(r.code, /^LMN-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
        assert.equal(r.expiresAt, now + OWNER_PUSH_CODE_TTL_MS);
        assert.equal(OWNER_PUSH_CODE_TTL_MS, 15 * 60 * 1000);
        const raw = await kv.get(BotKeys.ownerPushCode(BOT));
        assert.ok(!raw.includes(r.code.replace(/-/g, '').slice(3)), '原文不進 KV');
        assert.equal(JSON.parse(raw).ownerId, OWNER);
    });
    it('不是 owner（團隊成員、陌生人）→ null，不寫 KV', async () => {
        assert.equal(await issueOwnerPushCode(env, BOT, STRANGER), null);
        assert.equal(await kv.get(BotKeys.ownerPushCode(BOT)), null);
    });
    it('沒有 owner 的 bot → null', async () => {
        assert.equal(await issueOwnerPushCode(env, 'Unobot000000000000000000000000009', OWNER), null);
    });
    it('每次的碼都不同；新碼取代舊碼（舊碼失效）', async () => {
        const a = await issueOwnerPushCode(env, BOT, OWNER);
        const b = await issueOwnerPushCode(env, BOT, OWNER);
        assert.notEqual(a.code, b.code);
        const old = await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: a.code });
        assert.equal(old.claimed, false);
        const cur = await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: b.code });
        assert.equal(cur.claimed, true);
    });
});

describe('tryClaimOwnerPush（webhook）', () => {
    it('正確的碼 → 記下 OA 給的 userId；回覆成功文字；碼只能用一次', async () => {
        const { code } = await issueOwnerPushCode(env, BOT, OWNER);
        const r = await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: code.toLowerCase() });
        assert.deepEqual([r.handled, r.claimed, r.replyText], [true, true, OWNER_PUSH_CLAIMED_TEXT]);
        assert.equal(await readOwnerPushTarget(env, BOT), PUSH);
        assert.equal(await kv.get(BotKeys.ownerPushCode(BOT)), null);
        const again = await tryClaimOwnerPush(env, { botId: BOT, lineUserId: STRANGER, text: code });
        assert.deepEqual([again.handled, again.claimed, again.replyText], [true, false, OWNER_PUSH_INVALID_TEXT]);
        assert.equal(await readOwnerPushTarget(env, BOT), PUSH, '第二次不會蓋掉');
    });
    it('碼送到別的 OA → 無效（只查 destination 自己的碼）', async () => {
        const { code } = await issueOwnerPushCode(env, BOT, OWNER);
        const r = await tryClaimOwnerPush(env, { botId: OTHER_BOT, lineUserId: PUSH, text: code });
        assert.equal(r.claimed, false);
        assert.equal(await readOwnerPushTarget(env, OTHER_BOT), null);
        assert.equal((await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: code })).claimed, true);
    });
    it('過期 → 無效', async () => {
        const now = 5_000_000;
        const { code } = await issueOwnerPushCode(env, BOT, OWNER, now);
        const r = await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: code, now: now + OWNER_PUSH_CODE_TTL_MS });
        assert.equal(r.claimed, false);
        assert.equal(await readOwnerPushTarget(env, BOT), null);
    });
    it('錯的碼 → handled（不跑關鍵字）但無效', async () => {
        await issueOwnerPushCode(env, BOT, OWNER);
        const r = await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: 'LMN-0000-0000-0000' });
        assert.deepEqual([r.handled, r.claimed], [true, false]);
        assert.equal(await readOwnerPushTarget(env, BOT), null);
    });
    it('沒產生過碼 → 無效', async () => {
        const r = await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: 'LMN-ABCD-EFGH-JKMN' });
        assert.deepEqual([r.handled, r.claimed], [true, false]);
    });
    it('產生碼之後 owner 換人 → 無效，碼作廢', async () => {
        const { code } = await issueOwnerPushCode(env, BOT, OWNER);
        await kv.put(BotKeys.owner(BOT), STRANGER);
        const r = await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: code });
        assert.equal(r.claimed, false);
        assert.equal(await kv.get(BotKeys.ownerPushCode(BOT)), null);
    });
    it('一般文字 → 不處理、不讀 KV', async () => {
        let reads = 0;
        const spy = { ...kv, get: async (...a) => { reads++; return kv.get(...a); } };
        const r = await tryClaimOwnerPush({ KV_LINE_STORAGE: spy }, { botId: BOT, lineUserId: PUSH, text: '你好' });
        assert.deepEqual(r, { handled: false });
        assert.equal(reads, 0);
    });
    it('KV 壞掉 → 失敗的回覆，不丟錯', async () => {
        const broken = { get: async () => { throw new Error('boom'); } };
        const r = await tryClaimOwnerPush({ KV_LINE_STORAGE: broken }, { botId: BOT, lineUserId: PUSH, text: 'LMN-ABCD-EFGH-JKMN' });
        assert.deepEqual([r.handled, r.claimed], [true, false]);
    });
});

describe('readOwnerPushTarget', () => {
    it('沒認領 → null（不會退回 owner 的登入 id）', async () => {
        assert.equal(await readOwnerPushTarget(env, BOT), null);
    });
    it('owner 換人 → 舊的收件人失效', async () => {
        const { code } = await issueOwnerPushCode(env, BOT, OWNER);
        await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: code });
        await kv.put(BotKeys.owner(BOT), STRANGER);
        assert.equal(await readOwnerPushTarget(env, BOT), null);
    });
    it('紀錄壞掉 → null', async () => {
        await kv.put(BotKeys.ownerPush(BOT), '{"lineUserId":5}');
        assert.equal(await readOwnerPushTarget(env, BOT), null);
        await kv.put(BotKeys.ownerPush(BOT), 'not json');
        assert.equal(await readOwnerPushTarget(env, BOT), null);
    });
});

describe('ownerPushStatus / clearOwnerPush', () => {
    it('狀態不含任何 LINE userId；取消後清空', async () => {
        const now = 9_000_000;
        const { code, expiresAt } = await issueOwnerPushCode(env, BOT, OWNER, now);
        assert.deepEqual(await ownerPushStatus(env, BOT, now), { configured: false, setAt: null, pendingUntil: expiresAt });
        await tryClaimOwnerPush(env, { botId: BOT, lineUserId: PUSH, text: code, now: now + 1 });
        const s = await ownerPushStatus(env, BOT, now + 2);
        assert.deepEqual(s, { configured: true, setAt: now + 1, pendingUntil: null });
        assert.ok(!JSON.stringify(s).includes(PUSH) && !JSON.stringify(s).includes(OWNER));
        await clearOwnerPush(env, BOT);
        assert.deepEqual(await ownerPushStatus(env, BOT, now + 3), { configured: false, setAt: null, pendingUntil: null });
    });
});
