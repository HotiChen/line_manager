/**
 * webhook 接上「通知攝影師的收件人認領」（LM-5D：lib/event_handler.js → lib/owner_push.js）
 *
 *   - 1 對 1 聊天室傳來通知碼 → 記下 OA 給的 userId、回一則確認、不跑關鍵字
 *   - 不受 BRIDGE_ENABLED 影響（5C「聯絡攝影師」不經 Bridge）
 *   - 群組、錯的碼、一般文字：一般文字照走關鍵字；群組不處理
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys } from '../../worker_src/lib/kv_schema.js';
import { handleMessageEvent } from '../../worker_src/lib/event_handler.js';
import { issueOwnerPushCode, readOwnerPushTarget, OWNER_PUSH_CLAIMED_TEXT, OWNER_PUSH_INVALID_TEXT } from '../../worker_src/lib/owner_push.js';

const OWNER = 'Uowner00000000000000000000000001';
const BOT = 'Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbb01';
const PUSH = 'Upush000000000000000000000000001';

let env, sent, logs;
const originalFetch = globalThis.fetch;
const originalLog = { error: console.error, warn: console.warn, log: console.log, info: console.info, debug: console.debug };

beforeEach(async () => {
    env = { KV_LINE_STORAGE: createMockKV() };
    await env.KV_LINE_STORAGE.put(BotKeys.owner(BOT), OWNER);
    sent = [];
    logs = [];
    globalThis.fetch = async (url, init) => {
        if (String(url).includes('/v2/profile')) return new Response(JSON.stringify({ displayName: '攝影師' }), { status: 200 });
        if (String(url).includes('/message/reply')) sent.push(JSON.parse(init.body));
        return new Response('{}', { status: 200 });
    };
    const grab = (...a) => logs.push(a.map(String).join(' '));
    Object.assign(console, { error: grab, warn: grab, log: grab, info: grab, debug: grab });
});
afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.assign(console, originalLog);
});

const textEvent = (text, source = { type: 'user', userId: PUSH }) => ({
    type: 'message', replyToken: 'rt-1', message: { type: 'text', text }, source,
});
const send = (event) => handleMessageEvent(event, env, OWNER, 'tok', null, BOT);
const replies = () => sent.flatMap(b => b.messages.map(m => m.text));

describe('通知碼經 webhook 認領', () => {
    it('owner 傳碼 → 記下 OA 給的 userId，回確認，不跑關鍵字；BRIDGE_ENABLED 沒開也可以', async () => {
        const { code } = await issueOwnerPushCode(env, BOT, OWNER);
        await env.KV_LINE_STORAGE.put(BotKeys.keywords(BOT), JSON.stringify([{ keyword: code, replies: [{ type: 'text', text: 'KEYWORD HIT' }] }]));
        await send(textEvent(code));
        assert.deepEqual(replies(), [OWNER_PUSH_CLAIMED_TEXT]);
        assert.equal(await readOwnerPushTarget(env, BOT), PUSH);
        assert.ok(!logs.join('\n').includes(code) && !logs.join('\n').includes(code.slice(4)), '碼不進 log');
    });
    it('錯的碼 → 回「無效」，不記收件人，不跑關鍵字', async () => {
        await issueOwnerPushCode(env, BOT, OWNER);
        await env.KV_LINE_STORAGE.put(BotKeys.keywords(BOT), JSON.stringify([{ keyword: 'LMN-0000-0000-0000', replies: [{ type: 'text', text: 'KEYWORD HIT' }] }]));
        await send(textEvent('LMN-0000-0000-0000'));
        assert.deepEqual(replies(), [OWNER_PUSH_INVALID_TEXT]);
        assert.equal(await readOwnerPushTarget(env, BOT), null);
    });
    it('群組裡傳碼 → 不處理（不認領）', async () => {
        const { code } = await issueOwnerPushCode(env, BOT, OWNER);
        await send(textEvent(code, { type: 'group', groupId: 'Cgroup', userId: PUSH }));
        assert.equal(await readOwnerPushTarget(env, BOT), null);
        assert.ok(!replies().includes(OWNER_PUSH_CLAIMED_TEXT));
    });
    it('一般文字照走關鍵字', async () => {
        await env.KV_LINE_STORAGE.put(BotKeys.keywords(BOT), JSON.stringify([{ keyword: '營業時間', replies: [{ type: 'text', text: '9-18' }] }]));
        await send(textEvent('營業時間'));
        assert.deepEqual(replies(), ['9-18']);
    });
});
