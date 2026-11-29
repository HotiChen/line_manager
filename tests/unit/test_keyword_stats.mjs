/**
 * 關鍵字統計與訊息統計要真的被寫進去（2026-11-29 回報：總觸發永遠是 0）。
 *
 * 原本這段工作註冊在 `ctx.waitUntil` 裡，而 webhook 已經把整個事件處理包在一個
 * `ctx.waitUntil` 中了（handler/webhook.js:139）—— 巢狀註冊在回應送出後不保證會跑。
 * 沒有 ctx 時（例如測試）更是直接整段跳過，只印一行「改為同步處理背景任務」卻什麼都沒做。
 *
 * 所以這裡用 `ctx = null` 呼叫：統計仍然必須寫進去。
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys } from '../../worker_src/lib/kv_schema.js';
import { handleMessageEvent } from '../../worker_src/lib/event_handler.js';

const OWNER = 'Uowner00000000000000000000000001';
const BOT = 'Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbb01';
const USER = 'Umember000000000000000000000001';

let env;
let sent;
const originalFetch = globalThis.fetch;
const originalLog = { error: console.error, warn: console.warn, log: console.log };

beforeEach(() => {
    env = { KV_LINE_STORAGE: createMockKV() };
    sent = [];
    globalThis.fetch = async (url, init) => {
        if (String(url).includes('/v2/profile')) return new Response(JSON.stringify({ displayName: '王小明' }), { status: 200 });
        if (String(url).includes('/message/reply')) sent.push(JSON.parse(init.body));
        return new Response('{}', { status: 200 });
    };
    const quiet = () => {};
    console.error = quiet; console.warn = quiet; console.log = quiet;
});
afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.assign(console, originalLog);
});

const textEvent = (text) => ({
    type: 'message', replyToken: 'rt-1', message: { type: 'text', text },
    source: { type: 'user', userId: USER },
});

const seedKeyword = (keyword, replyText) => env.KV_LINE_STORAGE.put(
    BotKeys.keywords(BOT),
    JSON.stringify([{ keyword, replies: [{ type: 'text', text: replyText }] }]),
);

const readJson = async (key) => JSON.parse(await env.KV_LINE_STORAGE.get(key) || 'null');

// ctx = null：webhook 已經在 waitUntil 裡，這一層不可以再註冊一次
const send = (event, ctx = null) => handleMessageEvent(event, env, OWNER, 'tok', ctx, BOT);

describe('關鍵字統計', () => {
    it('配對到關鍵字就 +1（總數與當月），而且回覆照常送出', async () => {
        await seedKeyword('222', '收到 222');
        await send(textEvent('222'));

        assert.equal(sent.length, 1, '回覆沒送出');
        const stats = await readJson(BotKeys.keywordStats(BOT));
        const month = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
        assert.equal(stats['222'].total, 1);
        assert.equal(stats['222'].monthly[month], 1);
    });

    it('同一個關鍵字連續兩次就是 2', async () => {
        await seedKeyword('222', '收到');
        await send(textEvent('222'));
        await send(textEvent('222'));
        const stats = await readJson(BotKeys.keywordStats(BOT));
        assert.equal(stats['222'].total, 2);
    });

    it('沒配對到的訊息不會記任何關鍵字', async () => {
        await seedKeyword('222', '收到');
        await send(textEvent('不存在的字'));
        assert.equal(await env.KV_LINE_STORAGE.get(BotKeys.keywordStats(BOT)), null);
        assert.equal(sent.length, 0);
    });

    it('統計用設定的關鍵字當 key，不是客人打的字（大小寫不同也算同一個）', async () => {
        await seedKeyword('Hello', '嗨');
        await send(textEvent('hello'));
        const stats = await readJson(BotKeys.keywordStats(BOT));
        assert.deepEqual(Object.keys(stats), ['Hello']);
    });
});

describe('訊息統計', () => {
    it('關鍵字回覆也要計入 reply 與 total', async () => {
        await seedKeyword('222', '收到');
        await send(textEvent('222'));
        const stats = await readJson(BotKeys.messageStats(BOT));
        assert.equal(stats.total, 1);
        assert.equal(stats.reply, 1);
    });
});

describe('有 ctx 時也一樣（不依賴 waitUntil 有沒有被執行）', () => {
    it('ctx.waitUntil 從來沒被跑到，統計仍然要寫進去', async () => {
        await seedKeyword('222', '收到');
        const never = [];
        await send(textEvent('222'), { waitUntil: (p) => never.push(p) });
        const stats = await readJson(BotKeys.keywordStats(BOT));
        assert.equal(stats['222'].total, 1, 'ctx 存在時又把工作丟回 waitUntil 了');
    });
});
