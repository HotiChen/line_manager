/**
 * Unit Tests — bridge/owner_contact.js（LM-5C：Rich Menu「聯絡攝影師」的通知側）
 *
 * 不變量：
 *   - 「開啟聊天」連結只能是 https://chat.line.biz/<botId>/chat/<userId>，且網域在 LM 內部白名單內；
 *     botId／userId 任何不是 [A-Za-z0-9_-] 的字元都讓連結變成 null（不組出可被注入的網址）
 *   - 客人的 LINE userId 與「開啟聊天」連結只出現在推給攝影師本人的訊息裡，**不進 log**
 *   - 節流兩層：同一人 30 分鐘 1 次、每個官方帳號每小時 3 次／每天 10 次；被擋下時不打 LINE
 *   - 月額度要留 PRODUCT_QUOTA_RESERVE 則給產品（IP 的 notify-owner），剩餘不足時不送通知
 *   - 收件人沿用 LM-5B 的 getOwnerPushTarget（owner 必須經這個 OA 的 webhook 互動過）
 *   - 任何失敗都只回 outcome、不丟錯
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys } from '../../worker_src/lib/kv_schema.js';
import { currentPeriod } from '../../worker_src/bridge/quota.js';
import {
    CONTACT_TEXT,
    CHAT_CONSOLE_DOMAINS,
    PER_USER_LIMIT,
    PER_BOT_HOUR_LIMIT,
    PER_BOT_DAY_LIMIT,
    PRODUCT_QUOTA_RESERVE,
    buildOwnerChatUrl,
    sanitizeDisplayName,
    buildCustomerReply,
    buildOwnerNotice,
    notifyOwnerOfContact,
} from '../../worker_src/bridge/owner_contact.js';

const OWNER = 'Uowner0000000000000000000000001';
const PUSH = 'Upush000000000000000000000000001'; // OA 給的 userId（LM-5D 認領的收件人），與 OWNER 的登入 id 不同
const BOT = 'Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbb01';
const USER = 'Umember000000000000000000000001';
const TOKEN = 'TOKEN_SECRET_VALUE_X';
const PUSH_URL = 'https://api.line.me/v2/bot/message/push';

let env;
let kv;
let line;
let logs;
const originalFetch = globalThis.fetch;
const consoleMethods = ['error', 'warn', 'log', 'info'];
const originalConsole = Object.fromEntries(consoleMethods.map((m) => [m, console[m]]));

function installLine() {
    line = { usage: 10, limit: 200, pushCalls: [], push: () => new Response('{}', { status: 200 }) };
    globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (u.endsWith('/v2/bot/message/quota/consumption')) return new Response(JSON.stringify({ totalUsage: line.usage }), { status: 200 });
        if (u.endsWith('/v2/bot/message/quota')) return new Response(JSON.stringify({ type: 'limited', value: line.limit }), { status: 200 });
        if (u === PUSH_URL) {
            line.pushCalls.push(JSON.parse(init.body));
            return line.push(line.pushCalls.length);
        }
        throw new Error(`unexpected fetch ${u}`);
    };
}

beforeEach(async () => {
    kv = createMockKV();
    env = { KV_LINE_STORAGE: kv };
    logs = [];
    for (const m of consoleMethods) console[m] = (...args) => { logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); };
    installLine();
    await kv.put(BotKeys.owner(BOT), OWNER);
    // owner 是「經這個 OA 的 webhook 互動過」的會員（有 botIds）→ 可以推
    await kv.put(BotKeys.ownerPush(BOT), JSON.stringify({ lineUserId: PUSH, ownerId: OWNER, setAt: 1 })); // LM-5D：owner 已用通知碼認領
});
afterEach(() => {
    for (const m of consoleMethods) console[m] = originalConsole[m];
    globalThis.fetch = originalFetch;
});

const notify = (over = {}) => notifyOwnerOfContact(env, {
    botId: BOT, lineUserId: USER, accessToken: TOKEN, resolveDisplayName: async () => '王小明', ...over,
});

describe('buildOwnerChatUrl', () => {
    it('組出 LINE 官方帳號管理後台的該客人聊天室網址', () => {
        assert.equal(buildOwnerChatUrl(BOT, USER), `https://chat.line.biz/${BOT}/chat/${USER}`);
    });

    it('網域就是白名單裡那一個', () => {
        assert.deepEqual([...CHAT_CONSOLE_DOMAINS], ['chat.line.biz']);
        assert.equal(new URL(buildOwnerChatUrl(BOT, USER)).hostname, 'chat.line.biz');
    });

    for (const [name, botId, userId] of [
        ['botId 有斜線', `${BOT}/../evil`, USER],
        ['userId 有斜線', BOT, `${USER}/x`],
        ['userId 有 query', BOT, `${USER}?a=1`],
        ['userId 有冒號', BOT, `${USER}:x`],
        ['userId 有空白', BOT, `${USER} x`],
        ['userId 是整個網址', BOT, 'https://evil.example.com/'],
        ['空字串', '', USER],
        ['不是字串', BOT, null],
        ['過長', BOT, 'U'.repeat(200)],
    ]) {
        it(`${name} → null`, () => {
            assert.equal(buildOwnerChatUrl(botId, userId), null);
        });
    }
});

describe('sanitizeDisplayName', () => {
    it('保留一般的顯示名稱', () => {
        assert.equal(sanitizeDisplayName('王小明'), '王小明');
        assert.equal(sanitizeDisplayName('  Amy Lin  '), 'Amy Lin');
    });

    it('拿掉會讓訊息驗證失敗的東西：網址、控制字元、換行', () => {
        assert.ok(!sanitizeDisplayName('https://evil.example.com 王').includes('https://'));
        assert.ok(!sanitizeDisplayName('HTTP://evil.example.com').toLowerCase().includes('http://'));
        assert.ok(!/[\n\r]/.test(sanitizeDisplayName('王\n小\r明')));
    });

    it('空的、全空白、undefined → 通用稱呼', () => {
        for (const v of ['', '   ', undefined, null, 42, {}]) {
            assert.equal(sanitizeDisplayName(v), CONTACT_TEXT.fallbackName);
        }
    });

    it('過長的名字會被截短（不讓內文超過上限）', () => {
        assert.ok([...sanitizeDisplayName('名'.repeat(500))].length <= 40);
    });
});

describe('客人的回覆內容', () => {
    it('標題與內文就是規格寫的那兩句', () => {
        assert.equal(CONTACT_TEXT.customerTitle, '聯絡攝影師');
        assert.equal(CONTACT_TEXT.customerBody, '收到！請直接在這個聊天室留言，攝影師看到會盡快回覆你。');
    });

    it('不寫「已通知攝影師」（LM 無法保證送到）', () => {
        assert.ok(!JSON.stringify(buildCustomerReply()).includes('已通知'));
    });

    it('是一則 Flex，altText 是標題，不含任何按鈕與網址', () => {
        const msg = buildCustomerReply();
        assert.equal(msg.type, 'flex');
        assert.equal(msg.altText, CONTACT_TEXT.customerTitle);
        const dump = JSON.stringify(msg);
        assert.ok(dump.includes(CONTACT_TEXT.customerBody));
        assert.ok(!dump.includes('http'));
    });
});

describe('攝影師的通知內容', () => {
    const chatUrl = `https://chat.line.biz/${BOT}/chat/${USER}`;

    it('標題、內文、按鈕都照規格', () => {
        const msg = buildOwnerNotice({ displayName: '王小明', chatUrl });
        const dump = JSON.stringify(msg);
        assert.equal(msg.altText, '客人想聯絡你');
        assert.ok(dump.includes('王小明 在 LINE 按了「聯絡攝影師」，請回覆他。'));
        assert.equal(msg.contents.footer.contents[0].action.type, 'uri');
        assert.equal(msg.contents.footer.contents[0].action.label, '開啟聊天');
        assert.equal(msg.contents.footer.contents[0].action.uri, chatUrl);
    });

    it('沒有連結 → 還是送通知，只是沒有按鈕', () => {
        const msg = buildOwnerNotice({ displayName: '王小明', chatUrl: null });
        assert.ok(msg);
        assert.equal(msg.contents.footer, undefined);
    });

    it('連結不在白名單 → null（不送出未經檢查的網址）', () => {
        assert.equal(buildOwnerNotice({ displayName: '王小明', chatUrl: 'https://evil.example.com/chat/x' }), null);
        assert.equal(buildOwnerNotice({ displayName: '王小明', chatUrl: 'http://chat.line.biz/a/chat/b' }), null);
    });
});

describe('notifyOwnerOfContact — 正常送出', () => {
    it('推一則 Flex 給 owner，帶「開啟聊天」按鈕', async () => {
        const r = await notify();
        assert.equal(r.outcome, 'sent');
        assert.equal(line.pushCalls.length, 1);
        assert.equal(line.pushCalls[0].to, PUSH);
        const dump = JSON.stringify(line.pushCalls[0]);
        assert.ok(dump.includes(`https://chat.line.biz/${BOT}/chat/${USER}`));
        assert.ok(dump.includes('王小明'));
    });

    it('記入 LINE 額度使用量（和產品的通知記在同一個計數器）', async () => {
        await notify();
        const cache = JSON.parse(await kv.get(BotKeys.quota(BOT, currentPeriod())));
        assert.equal(cache.pushed, 1);
        assert.equal(cache.lineRemaining, line.limit - line.usage - 1);
    });

    it('回傳值只有 outcome —— 連結與 userId 不會被呼叫端寫進回應或稽核', async () => {
        const r = await notify();
        assert.deepEqual(Object.keys(r), ['outcome']);
        assert.ok(!JSON.stringify(r).includes(USER));
        assert.ok(!JSON.stringify(r).includes('chat.line.biz'));
    });

    it('客人的 userId 與聊天室連結都不出現在 log 裡', async () => {
        await notify();
        const dump = logs.join('\n');
        assert.ok(!dump.includes(USER), `log 外洩 userId: ${dump}`);
        assert.ok(!dump.includes('chat.line.biz'), `log 外洩聊天室連結: ${dump}`);
        assert.ok(!dump.includes(TOKEN));
    });

    it('顯示名稱取不到 → 用通用稱呼，照樣送出', async () => {
        const r = await notify({ resolveDisplayName: async () => null });
        assert.equal(r.outcome, 'sent');
        assert.ok(JSON.stringify(line.pushCalls[0]).includes(CONTACT_TEXT.fallbackName));
    });

    it('顯示名稱塞網址 → 洗掉協定後照樣送出，訊息裡唯一的連結還是聊天室', async () => {
        const r = await notify({ resolveDisplayName: async () => 'https://evil.example.com' });
        assert.equal(r.outcome, 'sent');
        const dump = JSON.stringify(line.pushCalls[0]);
        assert.ok(!dump.includes('https://evil'), '協定沒洗掉');
        const uris = JSON.stringify(line.pushCalls[0]).match(/https?:\/\/[^"]+/g) || [];
        assert.deepEqual(uris, [`https://chat.line.biz/${BOT}/chat/${USER}`]);
    });

    it('取顯示名稱時丟錯 → 不影響通知', async () => {
        const r = await notify({ resolveDisplayName: async () => { throw new Error('boom'); } });
        assert.equal(r.outcome, 'sent');
        assert.equal(line.pushCalls.length, 1);
    });
});

describe('notifyOwnerOfContact — 節流', () => {
    it('同一人連按 5 次 → 只推 1 則', async () => {
        const outcomes = [];
        for (let i = 0; i < 5; i += 1) outcomes.push((await notify()).outcome);
        assert.equal(line.pushCalls.length, 1);
        assert.deepEqual(outcomes, ['sent', 'throttled_user', 'throttled_user', 'throttled_user', 'throttled_user']);
    });

    it('同一人的上限就是 1', () => {
        assert.equal(PER_USER_LIMIT.limit, 1);
        assert.equal(PER_USER_LIMIT.windowSec, 30 * 60);
    });

    it('不同的人各自計算，直到官方帳號的每小時上限', async () => {
        const outcomes = [];
        for (let i = 0; i < PER_BOT_HOUR_LIMIT.limit + 2; i += 1) {
            const user = `Uperson${String(i).padStart(24, '0')}`;
            outcomes.push((await notify({ lineUserId: user })).outcome);
        }
        assert.equal(line.pushCalls.length, PER_BOT_HOUR_LIMIT.limit);
        assert.equal(outcomes.filter((o) => o === 'sent').length, PER_BOT_HOUR_LIMIT.limit);
        assert.ok(outcomes.includes('throttled_bot'));
    });

    it('每小時上限留了餘裕給產品的通知，每天上限更低於 LINE 的月額度', () => {
        assert.ok(PER_BOT_HOUR_LIMIT.limit >= 1 && PER_BOT_HOUR_LIMIT.limit <= 5, '每小時上限應該是個小數字');
        assert.equal(PER_BOT_HOUR_LIMIT.windowSec, 3600);
        assert.equal(PER_BOT_DAY_LIMIT.windowSec, 24 * 3600);
        assert.ok(PER_BOT_DAY_LIMIT.limit >= PER_BOT_HOUR_LIMIT.limit);
    });

    it('被節流時完全不打 LINE（連 profile 都不查）', async () => {
        let profileCalls = 0;
        await notify({ resolveDisplayName: async () => { profileCalls += 1; return '王小明'; } });
        await notify({ resolveDisplayName: async () => { profileCalls += 1; return '王小明'; } });
        assert.equal(profileCalls, 1);
        assert.equal(line.pushCalls.length, 1);
    });

    it('同一人被擋下時，不吃掉官方帳號的每小時名額', async () => {
        await notify();                       // sent（吃掉 1 個 bot 名額）
        for (let i = 0; i < 4; i += 1) await notify(); // throttled_user
        // 還剩 PER_BOT_HOUR_LIMIT.limit - 1 個名額給別人
        const outcomes = [];
        for (let i = 0; i < PER_BOT_HOUR_LIMIT.limit - 1; i += 1) {
            outcomes.push((await notify({ lineUserId: `Uother${String(i).padStart(25, '0')}` })).outcome);
        }
        assert.deepEqual(outcomes, new Array(PER_BOT_HOUR_LIMIT.limit - 1).fill('sent'));
    });
});

describe('notifyOwnerOfContact — 送不到攝影師時只記錄', () => {
    it('owner 還沒認領收件人 → owner_not_reachable，不打 LINE', async () => {
        await kv.delete(BotKeys.ownerPush(BOT));
        const r = await notify();
        assert.equal(r.outcome, 'owner_not_reachable');
        assert.equal(line.pushCalls.length, 0);
    });

    it('沒有 owner → owner_not_reachable', async () => {
        await kv.delete(BotKeys.owner(BOT));
        assert.equal((await notify()).outcome, 'owner_not_reachable');
        assert.equal(line.pushCalls.length, 0);
    });

    it('owner 封鎖官方帳號（LINE 403）→ push_failed，不丟錯', async () => {
        line.push = () => new Response(JSON.stringify({ message: 'blocked' }), { status: 403 });
        const r = await notify();
        assert.equal(r.outcome, 'push_failed');
    });

    it('LINE 月額度用盡（429）→ push_failed，不丟錯', async () => {
        line.push = () => new Response(JSON.stringify({ message: 'You have reached your monthly limit.' }), { status: 429 });
        const r = await notify();
        assert.equal(r.outcome, 'push_failed');
    });

    it('LINE 整個不通 → push_failed，不丟錯', async () => {
        line.push = () => { throw new Error('network down'); };
        const r = await notify();
        assert.equal(r.outcome, 'push_failed');
    });

    it('沒有 access token → no_token，不打 LINE', async () => {
        assert.equal((await notify({ accessToken: '' })).outcome, 'no_token');
        assert.equal(line.pushCalls.length, 0);
    });

    it('KV 整個不見 → owner_not_reachable，不丟錯', async () => {
        const r = await notifyOwnerOfContact({}, { botId: BOT, lineUserId: USER, accessToken: TOKEN, resolveDisplayName: async () => '王' });
        assert.equal(r.outcome, 'owner_not_reachable');
    });

    it('失敗時的 log 也不含 userId 與聊天室連結', async () => {
        line.push = () => new Response('{}', { status: 403 });
        await notify();
        const dump = logs.join('\n');
        assert.ok(!dump.includes(USER), dump);
        assert.ok(!dump.includes('chat.line.biz'), dump);
    });
});

describe('notifyOwnerOfContact — 月額度要留給產品的通知', () => {
    it('剩餘額度低於保留量 → 不送通知（讓 IP 的選片完成通知還有額度）', async () => {
        line.usage = line.limit - PRODUCT_QUOTA_RESERVE; // 剩下剛好等於保留量
        const r = await notify();
        assert.equal(r.outcome, 'quota_reserved');
        assert.equal(line.pushCalls.length, 0);
    });

    it('剩餘額度高於保留量 → 照送', async () => {
        line.usage = line.limit - PRODUCT_QUOTA_RESERVE - 1;
        assert.equal((await notify()).outcome, 'sent');
    });

    it('保留量是個正數，並且說明寫在模組裡', () => {
        assert.ok(Number.isInteger(PRODUCT_QUOTA_RESERVE) && PRODUCT_QUOTA_RESERVE > 0);
    });
});
