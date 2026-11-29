/**
 * 圖文訊息（imagemap）的 action 限制。
 *
 * LINE 的 imagemap 只接受 uri / message / clipboard；postback 不在其中，而且只要有一個
 * 區塊的 action 不合法，**整則訊息**都會被拒收（客人什麼都收不到）。所以：
 *   - 後台不再讓人把 imagemap 的區塊設成 postback（message.helper.js 的兩張表）
 *   - 送出前把擋不住的舊資料濾掉，讓其餘區塊照常送出（line_client.js）
 *
 * 參考：https://developers.line.biz/en/reference/messaging-api/#imagemap-message
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeImagemapActions, formatReplyMessage } from '../../worker_src/lib/line_client.js';

const baseMsg = (actions) => ({
    type: 'imagemap',
    baseUrl: 'https://example.com/img',
    altText: '圖文訊息',
    baseSize: { width: 1040, height: 1040 },
    actions,
});
const area = (i) => ({ x: i * 10, y: 0, width: 10, height: 10 });

describe('normalizeImagemapActions — 只留 LINE 接受的 action', () => {
    it('uri 與 message 原樣保留', () => {
        const msg = baseMsg([
            { type: 'uri', linkUri: 'https://example.com/a', area: area(0) },
            { type: 'message', text: '你好', area: area(1) },
        ]);
        assert.deepEqual(normalizeImagemapActions(msg).actions, msg.actions);
    });

    it('keyword 轉成 message（既有行為）', () => {
        const out = normalizeImagemapActions(baseMsg([
            { type: 'keyword', keyword: '方案', area: area(0) },
        ]));
        assert.deepEqual(out.actions, [{ type: 'message', keyword: '方案', text: '方案', area: area(0) }]);
    });

    it('postback 被丟掉，其餘區塊照送 —— 不讓一格拖垮整則訊息', () => {
        const out = normalizeImagemapActions(baseMsg([
            { type: 'uri', linkUri: 'https://example.com/a', area: area(0) },
            { type: 'postback', data: 'px:ip:plans', label: '工作室方案', area: area(1) },
            { type: 'message', text: '你好', area: area(2) },
        ]));
        assert.deepEqual(out.actions.map((a) => a.type), ['uri', 'message']);
    });

    it('其他沒聽過的型別也一併丟掉', () => {
        const out = normalizeImagemapActions(baseMsg([
            { type: 'datetimepicker', data: 'd', area: area(0) },
            { type: 'richmenuswitch', richMenuAliasId: 'a', area: area(1) },
            { type: 'message', text: 'ok', area: area(2) },
        ]));
        assert.deepEqual(out.actions.map((a) => a.type), ['message']);
    });

    it('clipboard 留著（LINE 有支援）', () => {
        const out = normalizeImagemapActions(baseMsg([
            { type: 'clipboard', clipboardText: 'ABC', area: area(0) },
        ]));
        assert.deepEqual(out.actions.map((a) => a.type), ['clipboard']);
    });

    it('全部都不合法時留空陣列，不回 undefined', () => {
        const out = normalizeImagemapActions(baseMsg([
            { type: 'postback', data: 'x', area: area(0) },
        ]));
        assert.deepEqual(out.actions, []);
    });

    it('不是 imagemap 或沒有 actions 就原樣回傳', () => {
        const text = { type: 'text', text: 'hi' };
        assert.equal(normalizeImagemapActions(text), text);
        assert.equal(normalizeImagemapActions(null), null);
        const noActions = { type: 'imagemap' };
        assert.equal(normalizeImagemapActions(noActions), noActions);
    });

    it('不改到原本的訊息物件', () => {
        const msg = baseMsg([{ type: 'postback', data: 'x', area: area(0) }]);
        normalizeImagemapActions(msg);
        assert.equal(msg.actions.length, 1);
        assert.equal(msg.actions[0].type, 'postback');
    });
});

describe('formatReplyMessage — imagemap 的 baseUrl（FEAT-012）', () => {
    const reply = (baseUrl) => ({
        type: 'imagemap',
        baseUrl,
        altText: '圖文訊息',
        baseSize: { width: 1040, height: 1040 },
        actions: [],
    });

    it('自己的 /media/f/ 網址原樣送出 —— 尺寸尾碼由 handler/media.js 處理', async () => {
        const url = 'https://imhoti.tw/lm/media/f/Ubot/abcdef0123456789abcdef0123456789.jpg';
        assert.equal((await formatReplyMessage(reply(url))).baseUrl, url);
    });

    it('舊的外部圖片網址維持原本的重導向（WordPress 給不了 baseUrl/<尺寸>）', async () => {
        const out = await formatReplyMessage(reply('https://imhoti.tw/wp-content/uploads/2026/01/a.jpg'));
        assert.ok(out.baseUrl.startsWith('https://pinti-line-imagemap-url-redirect.hotichen.workers.dev/?uri='));
        assert.ok(!out.baseUrl.endsWith('.jpg'), '重導向的目標要去掉副檔名');
    });

    it('相對路徑不動它', async () => {
        assert.equal((await formatReplyMessage(reply('/images/a'))).baseUrl, '/images/a');
    });
});

describe('formatReplyMessage — 圖文訊息的區域以儲存的那一份為準', () => {
    /**
     * 關鍵字規則裡存的 imagemap 是「設定當下的快照」。之後在圖文訊息編輯器或
     * Flow Designer 改了區域，若送出前不回查，客人點到的還是舊動作 ——
     * 後台看起來存好了，手機上卻沒變。Flex 早就用 id 回查，這裡用 baseUrl 回查。
     */
    const BOT = 'Ubot_imagemap_reply';
    const OWNER = 'Uowner_imagemap_reply';
    const BASE_URL = 'https://imhoti.tw/lm/media/f/Ubot/abcdef0123456789abcdef0123456789.jpg';

    const stale = () => ({
        type: 'imagemap',
        baseUrl: BASE_URL,
        altText: '服務項目',
        baseSize: { width: 1040, height: 1040 },
        actions: [{ type: 'message', text: '舊的文字', area: area(0) }],
    });
    const fresh = [{ type: 'uri', linkUri: 'https://imhoti.tw/booking', area: area(0) }];

    async function envWithImagemaps(actions, { baseSize } = {}) {
        const { createMockKV } = await import('../helpers/mock_kv.mjs');
        const { UserKeys, BotKeys } = await import('../../worker_src/lib/kv_schema.js');
        const kv = createMockKV();
        await kv.put(UserKeys.bots(OWNER), JSON.stringify({ currentBotId: BOT, bots: [{ botId: BOT, role: 'owner' }] }));
        await kv.put(BotKeys.imagemaps(BOT), JSON.stringify([
            { type: 'imagemap', baseUrl: BASE_URL, altText: '服務項目', baseSize: baseSize || { width: 1040, height: 1040 }, actions },
        ]));
        return { KV_LINE_STORAGE: kv };
    }

    it('儲存的區域已更新 → 送出的是新的，不是關鍵字裡的舊快照', async () => {
        const env = await envWithImagemaps(fresh);
        const out = await formatReplyMessage(stale(), env, OWNER);
        assert.deepEqual(out.actions, fresh);
    });

    it('圖片換尺寸重畫過 → baseSize 也跟著用儲存的那一份（否則區域會對不準）', async () => {
        const env = await envWithImagemaps(fresh, { baseSize: { width: 700, height: 700 } });
        const out = await formatReplyMessage(stale(), env, OWNER);
        assert.deepEqual(out.baseSize, { width: 700, height: 700 });
    });

    it('儲存清單裡沒有這則（已刪除）→ 保留關鍵字裡的快照，不要變成空的', async () => {
        const env = await envWithImagemaps(fresh);
        const other = { ...stale(), baseUrl: 'https://imhoti.tw/lm/media/f/Ubot/999.jpg' };
        const out = await formatReplyMessage(other, env, OWNER);
        assert.deepEqual(out.actions, other.actions);
    });

    it('沒有 env／userId，或 KV 讀不到 → 照舊用快照送出，不要整則壞掉', async () => {
        assert.deepEqual((await formatReplyMessage(stale())).actions, stale().actions);
        const broken = { KV_LINE_STORAGE: { get: () => { throw new Error('KV down'); } } };
        assert.deepEqual((await formatReplyMessage(stale(), broken, OWNER)).actions, stale().actions);
    });
});
