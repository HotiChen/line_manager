/**
 * 解除某位好友的個人選單（POST /member/richmenu/unlink）
 *
 * 2026-12-08：Tim 在 OA2 按過切換按鈕，LINE 把那個選單綁給他個人；之後設了新的預設，
 * 他的聊天室還是舊的（個人綁定優先於預設）。解除後他就回到預設選單。
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys, UserKeys, V1Keys } from '../../worker_src/lib/kv_schema.js';
import { handleUnlinkMemberRichMenu } from '../../worker_src/handler/member_richmenu.js';

const OWNER = 'Uowner0000000000000000000000000001';
const BOT = 'Ubot000000000000000000000000000001';
const OTHER_BOT = 'Ubot000000000000000000000000000002';
const FRIEND = 'U' + 'a'.repeat(32);

const req = (body) => new Request('https://lm.test/member/richmenu/unlink', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

describe('handleUnlinkMemberRichMenu', () => {
    let env;
    let calls;
    const realFetch = globalThis.fetch;

    beforeEach(async () => {
        env = { KV_LINE_STORAGE: createMockKV() };
        const kv = env.KV_LINE_STORAGE;
        await kv.put(UserKeys.bots(OWNER), JSON.stringify({ currentBotId: BOT }));
        await kv.put(BotKeys.permissions(BOT), JSON.stringify({ users: [{ userId: OWNER, role: 'owner' }] }));
        await kv.put(V1Keys.currentToken(OWNER), 'p');
        await kv.put(V1Keys.accessTokens(OWNER), JSON.stringify({ p: { token: 'tok', destination: BOT } }));
        await kv.put(BotKeys.member(BOT, FRIEND), JSON.stringify({ memberId: FRIEND, tags: [] }));
        calls = [];
        globalThis.fetch = async (url, init = {}) => {
            calls.push({ url: String(url), method: init.method, auth: init.headers && init.headers.Authorization });
            return new Response('{}', { status: 200 });
        };
    });
    afterEach(() => { globalThis.fetch = realFetch; });

    it('呼叫 LINE 解除這位好友的個人選單', async () => {
        const res = await handleUnlinkMemberRichMenu(req({ memberId: FRIEND }), env, OWNER);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.willRelink, false);
        assert.deepEqual(calls, [{ url: `https://api.line.me/v2/bot/user/${FRIEND}/richmenu`, method: 'DELETE', auth: 'Bearer tok' }]);
    });

    it('這位好友符合分眾規則時，照樣解除，但提醒下次會再被綁回去', async () => {
        const kv = env.KV_LINE_STORAGE;
        await kv.put(BotKeys.member(BOT, FRIEND), JSON.stringify({ memberId: FRIEND, tags: ['VIP'] }));
        await kv.put(BotKeys.segmentedRichMenuRules(BOT), JSON.stringify([{ match: { tag: 'VIP' }, priority: 1, richMenuId: 'richmenu-vip' }]));
        const body = await (await handleUnlinkMemberRichMenu(req({ memberId: FRIEND }), env, OWNER)).json();
        assert.equal(body.success, true);
        assert.equal(body.willRelink, true);
    });

    it('不是這個帳號的會員：404，不呼叫 LINE', async () => {
        const res = await handleUnlinkMemberRichMenu(req({ memberId: 'U' + 'b'.repeat(32) }), env, OWNER);
        assert.equal(res.status, 404);
        assert.equal(calls.length, 0);
    });

    it('不是 LINE userId 格式（例如測試會員）：400，不呼叫 LINE', async () => {
        const res = await handleUnlinkMemberRichMenu(req({ memberId: 'demo_1' }), env, OWNER);
        assert.equal(res.status, 400);
        assert.equal(calls.length, 0);
    });

    it('目前的 token 不是這個帳號的：409，不呼叫 LINE', async () => {
        await env.KV_LINE_STORAGE.put(V1Keys.accessTokens(OWNER), JSON.stringify({ p: { token: 'tok', destination: OTHER_BOT } }));
        const res = await handleUnlinkMemberRichMenu(req({ memberId: FRIEND }), env, OWNER);
        assert.equal(res.status, 409);
        assert.equal(calls.length, 0);
    });

    it('不是這個帳號的成員：403', async () => {
        const res = await handleUnlinkMemberRichMenu(req({ memberId: FRIEND }), env, 'Ustranger000000000000000000000009');
        assert.equal(res.status, 403);
        assert.equal(calls.length, 0);
    });

    it('LINE 回錯：502', async () => {
        globalThis.fetch = async () => new Response('{"message":"x"}', { status: 400 });
        const res = await handleUnlinkMemberRichMenu(req({ memberId: FRIEND }), env, OWNER);
        assert.equal(res.status, 502);
    });
});
