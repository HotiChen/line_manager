/**
 * 訊息頁重整第 2 步（Tim 2026-12-08）：關鍵字與歡迎訊息共用回覆編輯器。
 * 後端：LINE 一次最多 5 則（以前只有 CSV 匯入有擋）、歡迎訊息有存檔路由、圖片回覆真的送得出去。
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_REPLIES, repliesProblem } from '../../worker_src/lib/reply_rules.js';
import { handleSaveKeywordReply } from '../../worker_src/handler/keyword_reply.js';
import { route as welcomeRoute } from '../../worker_src/handler/welcome.js';
import { formatReplyMessage } from '../../worker_src/lib/line_client.js';
import { requiresAuthentication } from '../../worker_src/middleware/auth_routes.js';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { UserKeys, BotKeys } from '../../worker_src/lib/kv_schema.js';

const OWNER = 'Uowner_reply_1';
const BOT = 'Ubot_reply_1';
const text = (t = 'x') => ({ type: 'text', text: t });
const post = (path, body) => new Request(`https://lm.test${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('repliesProblem', () => {
    it('最多 5 則', () => {
        assert.equal(MAX_REPLIES, 5);
        assert.equal(repliesProblem(Array.from({ length: 5 }, () => text())), null);
        assert.match(repliesProblem(Array.from({ length: 6 }, () => text())), /最多 5 則/);
    });
    it('要是陣列、每則要有 type；min 預設 1', () => {
        assert.match(repliesProblem(null), /replies/);
        assert.match(repliesProblem([]), /至少 1 則/);
        assert.equal(repliesProblem([], { min: 0 }), null);
        assert.match(repliesProblem([{}]), /第 1 則/);
        assert.match(repliesProblem([text(), null]), /第 2 則/);
    });
});

describe('POST /keyword/save：超過 5 則擋下', () => {
    let env;
    beforeEach(async () => {
        env = { KV_LINE_STORAGE: createMockKV() };
        await env.KV_LINE_STORAGE.put(UserKeys.bots(OWNER), JSON.stringify({ currentBotId: BOT }));
    });
    it('6 則 → 400，不寫入；5 則 → 存', async () => {
        const bad = await handleSaveKeywordReply(post('/keyword/save', { keyword: 'a', replies: Array.from({ length: 6 }, () => text()) }), env, OWNER);
        assert.equal(bad.status, 400);
        assert.equal(await env.KV_LINE_STORAGE.get(BotKeys.keywords(BOT)), null);
        const ok = await handleSaveKeywordReply(post('/keyword/save', { keyword: 'a', replies: Array.from({ length: 5 }, () => text()) }), env, OWNER);
        assert.equal(ok.status, 200);
    });
});

describe('/welcome/get、/welcome/save', () => {
    let env;
    beforeEach(async () => {
        env = { KV_LINE_STORAGE: createMockKV() };
        await env.KV_LINE_STORAGE.put(UserKeys.bots(OWNER), JSON.stringify({ currentBotId: BOT }));
    });
    const get = () => welcomeRoute(new Request('https://lm.test/welcome/get'), env, OWNER, '/welcome/get');
    const save = (body) => welcomeRoute(post('/welcome/save', body), env, OWNER, '/welcome/save');

    it('還沒設定 → 預設關閉、沒有回覆', async () => {
        assert.deepEqual((await (await get()).json()).data, { enabled: false, replies: [], quickReplyId: null });
    });

    it('存了讀得回來；webhook 讀的 key 就是這個', async () => {
        const res = await save({ enabled: true, replies: [text('歡迎')], quickReplyId: 'qr1' });
        assert.equal(res.status, 200);
        assert.deepEqual((await (await get()).json()).data, { enabled: true, replies: [text('歡迎')], quickReplyId: 'qr1' });
        assert.deepEqual(JSON.parse(await env.KV_LINE_STORAGE.get(BotKeys.welcome(BOT))).replies, [text('歡迎')]);
    });

    it('開啟時至少 1 則；關閉時可以沒有；超過 5 則都擋', async () => {
        assert.equal((await save({ enabled: true, replies: [] })).status, 400);
        assert.equal((await save({ enabled: false, replies: [] })).status, 200);
        assert.equal((await save({ enabled: false, replies: Array.from({ length: 6 }, () => text()) })).status, 400);
    });

    it('enabled 只認 true；quickReplyId 不是字串就不存', async () => {
        await save({ enabled: 'yes', replies: [text()], quickReplyId: 5 });
        const d = (await (await get()).json()).data;
        assert.equal(d.enabled, false);
        assert.equal(d.quickReplyId, null);
    });

    it('壞掉的 JSON → 400；其他路徑 404', async () => {
        const res = await welcomeRoute(new Request('https://lm.test/welcome/save', { method: 'POST', body: '{' }), env, OWNER, '/welcome/save');
        assert.equal(res.status, 400);
        assert.equal((await welcomeRoute(new Request('https://lm.test/welcome/x'), env, OWNER, '/welcome/x')).status, 404);
    });

    it('/welcome 要登入', () => {
        assert.equal(requiresAuthentication('/welcome/get'), true);
        assert.equal(requiresAuthentication('/welcome/save'), true);
    });
});

describe('formatReplyMessage：圖片回覆', () => {
    it('https 網址 → LINE image 訊息', async () => {
        assert.deepEqual(await formatReplyMessage({ type: 'image', url: 'https://imhoti.tw/lm/media/f/a' }, {}, OWNER), {
            type: 'image', originalContentUrl: 'https://imhoti.tw/lm/media/f/a', previewImageUrl: 'https://imhoti.tw/lm/media/f/a',
        });
    });
    it('沒有網址或不是 https → 不送', async () => {
        assert.equal(await formatReplyMessage({ type: 'image', url: 'http://a.tw/x.png' }, {}, OWNER), null);
        assert.equal(await formatReplyMessage({ type: 'image' }, {}, OWNER), null);
    });
});
