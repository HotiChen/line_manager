/**
 * Unit Tests — Rich Menu「聯絡攝影師」的 webhook 路徑（LM-5C）
 *
 *   lm:contact → ① 一律回覆客人（標題「聯絡攝影師」）② 盡力通知攝影師（節流、失敗只記錄）
 *
 * 驗收條件（IP 2026-12-01 來信）：
 *   - 同一人 30 分鐘內連按 5 次：客人收到 5 則回覆，攝影師只收到 1 則通知
 *   - 攝影師那端送不出去（未加好友、封鎖、額度用完、LINE 不通）時，客人照樣收到回覆，webhook 不噴錯
 *   - 沒綁定產品（BRIDGE_ENABLED 沒開、沒有 D1）也一樣有效
 *   - 客人的 LINE userId 與聊天室連結只出現在推給攝影師的訊息裡，不進客人的回覆、也不進 log
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys } from '../../worker_src/lib/kv_schema.js';
import { handlePostbackEvent } from '../../worker_src/lib/event_handler.js';
import { CONTACT_TEXT } from '../../worker_src/bridge/owner_contact.js';

const OWNER = 'Uowner0000000000000000000000001';
const PUSH = 'Upush000000000000000000000000001'; // OA 給的 userId（LM-5D 認領的收件人），與 OWNER 的登入 id 不同
const BOT = 'Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbb01';
const USER = 'Umember000000000000000000000001';
const PUSH_URL = 'https://api.line.me/v2/bot/message/push';

let env;
let kv;
let replies;
let pushes;
let logs;
let line;
const originalFetch = globalThis.fetch;
const consoleMethods = ['error', 'warn', 'log', 'info', 'debug'];
const originalConsole = Object.fromEntries(consoleMethods.map((m) => [m, console[m]]));

beforeEach(async () => {
    kv = createMockKV();
    env = { KV_LINE_STORAGE: kv };   // 刻意不給 BRIDGE_DB／BRIDGE_ENABLED
    replies = [];
    pushes = [];
    logs = [];
    line = { usage: 10, limit: 200, push: () => new Response('{}', { status: 200 }), profile: { displayName: '王小明' } };
    for (const m of consoleMethods) console[m] = (...args) => { logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); };
    globalThis.fetch = async (url, init = {}) => {
        const u = String(url);
        if (u.includes('/v2/bot/profile/')) {
            return line.profile
                ? new Response(JSON.stringify(line.profile), { status: 200 })
                : new Response('{}', { status: 404 });
        }
        if (u.endsWith('/v2/bot/message/quota/consumption')) return new Response(JSON.stringify({ totalUsage: line.usage }), { status: 200 });
        if (u.endsWith('/v2/bot/message/quota')) return new Response(JSON.stringify({ type: 'limited', value: line.limit }), { status: 200 });
        if (u.includes('/message/reply')) { replies.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); }
        if (u === PUSH_URL) { pushes.push(JSON.parse(init.body)); return line.push(pushes.length); }
        throw new Error(`unexpected fetch ${u}`);
    };
    await kv.put(BotKeys.owner(BOT), OWNER);
    await kv.put(BotKeys.ownerPush(BOT), JSON.stringify({ lineUserId: PUSH, ownerId: OWNER, setAt: 1 })); // LM-5D：owner 已用通知碼認領
});
afterEach(() => {
    for (const m of consoleMethods) console[m] = originalConsole[m];
    globalThis.fetch = originalFetch;
});

const press = (userId = USER) => handlePostbackEvent(
    { type: 'postback', replyToken: 'rt-1', postback: { data: 'lm:contact' }, source: { type: 'user', userId } },
    env, OWNER, 'tok', null, BOT);

describe('lm:contact — 客人那側', () => {
    it('回覆就是規格寫的那兩句，並計入回覆統計', async () => {
        await press();
        assert.equal(replies.length, 1);
        const msg = replies[0].messages[0];
        assert.equal(msg.type, 'flex');
        assert.equal(msg.altText, CONTACT_TEXT.customerTitle);
        assert.ok(JSON.stringify(msg).includes(CONTACT_TEXT.customerBody));
        assert.equal(JSON.parse(await kv.get(BotKeys.messageStats(BOT))).total, 1);
    });

    it('回覆裡沒有「已通知攝影師」、沒有 userId、沒有聊天室連結', async () => {
        await press();
        const dump = JSON.stringify(replies);
        assert.ok(!dump.includes('已通知'));
        assert.ok(!dump.includes(USER));
        assert.ok(!dump.includes('chat.line.biz'));
    });

    it('先回客人、後通知攝影師（回覆不等攝影師那端）', async () => {
        const order = [];
        const inner = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
            const u = String(url);
            if (u.includes('/message/reply')) order.push('reply');
            if (u === PUSH_URL) order.push('push');
            return inner(url, init);
        };
        await press();
        assert.equal(order[0], 'reply');
        assert.ok(order.includes('push'));
    });
});

describe('lm:contact — 攝影師那側', () => {
    it('推一則「客人想聯絡你」，附指向這位客人聊天室的「開啟聊天」按鈕', async () => {
        await press();
        assert.equal(pushes.length, 1);
        assert.equal(pushes[0].to, PUSH);
        const msg = pushes[0].messages[0];
        assert.equal(msg.altText, CONTACT_TEXT.ownerTitle);
        assert.ok(JSON.stringify(msg).includes('王小明 在 LINE 按了「聯絡攝影師」，請回覆他。'));
        assert.equal(msg.contents.footer.contents[0].action.label, CONTACT_TEXT.ownerButton);
        assert.equal(msg.contents.footer.contents[0].action.uri, `https://chat.line.biz/${BOT}/chat/${USER}`);
    });

    it('查不到顯示名稱 → 用通用稱呼，照樣通知', async () => {
        line.profile = null;
        await press();
        assert.equal(replies.length, 1);
        assert.ok(JSON.stringify(pushes[0]).includes(CONTACT_TEXT.fallbackName));
    });
});

describe('lm:contact — 節流（驗收條件）', () => {
    it('同一人連按 5 次：客人 5 則回覆，攝影師 1 則通知', async () => {
        for (let i = 0; i < 5; i += 1) await press();
        assert.equal(replies.length, 5, '客人應該每次都收到回覆');
        assert.equal(pushes.length, 1, '攝影師只該收到 1 則通知');
    });

    it('節流記在稽核 log，但不含 userId', async () => {
        await press();
        await press();
        const dump = logs.join('\n');
        assert.match(dump, /throttled_user/);
        assert.ok(!dump.includes(USER), dump);
        assert.ok(!dump.includes('chat.line.biz'), dump);
    });
});

describe('lm:contact — 攝影師收不到時只記錄，不影響客人', () => {
    const cases = [
        ['攝影師還沒設定接收通知的 LINE（沒有認領）', async () => { await kv.delete(BotKeys.ownerPush(BOT)); }],
        ['沒有設定 owner', async () => { await kv.delete(BotKeys.owner(BOT)); }],
        ['攝影師封鎖了官方帳號（403）', async () => { line.push = () => new Response('{}', { status: 403 }); }],
        ['月額度用盡（429）', async () => { line.push = () => new Response(JSON.stringify({ message: 'You have reached your monthly limit.' }), { status: 429 }); }],
        ['LINE 整個不通', async () => { line.push = () => { throw new Error('network down'); }; }],
        ['額度剩餘不足，要留給產品的通知', async () => { line.usage = line.limit - 1; }],
    ];
    for (const [name, setup] of cases) {
        it(`${name} → 客人照樣收到回覆，不丟錯`, async () => {
            await setup();
            await press();
            assert.equal(replies.length, 1);
            assert.ok(JSON.stringify(replies[0]).includes(CONTACT_TEXT.customerBody));
        });
    }
});

describe('lm:contact — 不依賴 Bridge', () => {
    it('沒有 BRIDGE_ENABLED、沒有 BRIDGE_DB 也能完整運作（沒綁定產品的好友一樣有效）', async () => {
        assert.equal(env.BRIDGE_ENABLED, undefined);
        assert.equal(env.BRIDGE_DB, undefined);
        await press();
        assert.equal(replies.length, 1);
        assert.equal(pushes.length, 1);
    });
});
