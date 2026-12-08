/**
 * 只限按鈕的關鍵字（Tim 2026-12-08）：Rich Menu 按鈕（lm:reply?key=）照樣回，
 * 客人在聊天室打這個字不回。用在選單上「按了回一段文字／Imagemap」，不想讓打字也觸發。
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMockKV } from '../helpers/mock_kv.mjs';
import { BotKeys, UserKeys } from '../../worker_src/lib/kv_schema.js';
import { findMatchingKeyword } from '../../worker_src/lib/keyword_matcher.js';
import { handleMessageEvent, handlePostbackEvent } from '../../worker_src/lib/event_handler.js';
import { handleSaveKeywordReply } from '../../worker_src/handler/keyword_reply.js';

const OWNER = 'Uowner00000000000000000000000001';
const BOT = 'Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbb01';
const USER = 'Umember000000000000000000000001';

const list = [
    { keyword: '按鈕-ab12', buttonOnly: true, replies: [{ type: 'text', text: '價目表內容' }] },
    { keyword: '營業時間', replies: [{ type: 'text', text: '10-19' }] },
];

describe('findMatchingKeyword', () => {
    it('預設（按鈕觸發）找得到只限按鈕的', () => {
        assert.equal(findMatchingKeyword('按鈕-ab12', list).keyword, '按鈕-ab12');
    });
    it('打字觸發：跳過只限按鈕的', () => {
        assert.equal(findMatchingKeyword('按鈕-ab12', list, { typed: true }), null);
        assert.equal(findMatchingKeyword('營業時間', list, { typed: true }).keyword, '營業時間');
    });
});

describe('webhook', () => {
    let env, replies;
    const originalFetch = globalThis.fetch;
    const originalLog = { error: console.error, warn: console.warn, log: console.log, info: console.info, debug: console.debug };
    beforeEach(async () => {
        env = { KV_LINE_STORAGE: createMockKV() };
        replies = [];
        globalThis.fetch = async (url, init = {}) => {
            const u = String(url);
            if (u.includes('/message/reply')) { replies.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); }
            if (u.includes('/v2/bot/profile/')) return new Response(JSON.stringify({ displayName: '王小明' }), { status: 200 });
            return new Response('{}', { status: 200 });
        };
        const quiet = () => {};
        Object.assign(console, { error: quiet, warn: quiet, log: quiet, info: quiet, debug: quiet });
        await env.KV_LINE_STORAGE.put(BotKeys.keywords(BOT), JSON.stringify(list));
    });
    afterEach(() => {
        globalThis.fetch = originalFetch;
        Object.assign(console, originalLog);
    });
    const typed = (text) => handleMessageEvent(
        { type: 'message', replyToken: 'rt-1', message: { type: 'text', text }, source: { type: 'user', userId: USER } }, env, OWNER, 'tok', null, BOT);
    const pressed = (data) => handlePostbackEvent(
        { type: 'postback', replyToken: 'rt-2', postback: { data }, source: { type: 'user', userId: USER } }, env, OWNER, 'tok', null, BOT);

    it('客人打字 → 不回', async () => {
        await typed('按鈕-ab12');
        assert.equal(replies.length, 0);
    });
    it('客人按選單按鈕 → 回', async () => {
        await pressed(`lm:reply?key=${encodeURIComponent('按鈕-ab12')}`);
        assert.equal(replies.length, 1);
        assert.equal(replies[0].messages[0].text, '價目表內容');
    });
    it('一般關鍵字打字照舊', async () => {
        await typed('營業時間');
        assert.equal(replies.length, 1);
    });
});

describe('POST /keyword/save', () => {
    let env;
    const req = (body) => new Request('https://lm.test/keyword/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const saved = async () => JSON.parse(await env.KV_LINE_STORAGE.get(BotKeys.keywords(BOT)));
    beforeEach(async () => {
        env = { KV_LINE_STORAGE: createMockKV() };
        await env.KV_LINE_STORAGE.put(UserKeys.bots(OWNER), JSON.stringify({ currentBotId: BOT }));
        await env.KV_LINE_STORAGE.put(BotKeys.keywords(BOT), JSON.stringify(list));
    });

    it('buttonOnly: true 存起來', async () => {
        await handleSaveKeywordReply(req({ keyword: '新按鈕', buttonOnly: true, replies: [{ type: 'text', text: 'x' }] }), env, OWNER);
        assert.equal((await saved()).find(k => k.keyword === '新按鈕').buttonOnly, true);
    });
    it('一般關鍵字不帶這個欄位', async () => {
        await handleSaveKeywordReply(req({ keyword: '一般', replies: [{ type: 'text', text: 'x' }] }), env, OWNER);
        assert.equal('buttonOnly' in (await saved()).find(k => k.keyword === '一般'), false);
    });
    it('在關鍵字頁改內容（沒帶 buttonOnly）→ 保留原本的「只限按鈕」', async () => {
        await handleSaveKeywordReply(req({ keyword: '按鈕-ab12', replies: [{ type: 'text', text: '改過' }] }), env, OWNER);
        const k = (await saved()).find(x => x.keyword === '按鈕-ab12');
        assert.equal(k.buttonOnly, true);
        assert.equal(k.replies[0].text, '改過');
    });
    it('明確 buttonOnly: false → 取消', async () => {
        await handleSaveKeywordReply(req({ keyword: '按鈕-ab12', buttonOnly: false, replies: [{ type: 'text', text: 'x' }] }), env, OWNER);
        assert.equal('buttonOnly' in (await saved()).find(x => x.keyword === '按鈕-ab12'), false);
    });
    it('不是 true／false（例如字串）→ 當成沒帶', async () => {
        await handleSaveKeywordReply(req({ keyword: '新的', buttonOnly: 'yes', replies: [{ type: 'text', text: 'x' }] }), env, OWNER);
        assert.equal('buttonOnly' in (await saved()).find(x => x.keyword === '新的'), false);
    });
});

describe('Flow Designer：關鍵字節點', async () => {
    const { readFileSync } = await import('node:fs');
    const { extractKeywordRulesFromFlow } = await import('../../helper/flow_bridge.js');
    const fd = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
    const kwPage = readFileSync(new URL('../../js/keyword_reply_builder.js', import.meta.url), 'utf8');
    const flow = (data) => ({
        nodes: [{ id: 'k', type: 'keyword', data: { keyword: '按鈕-ab12', ...data } }, { id: 't', type: 'message_text', data: { text: 'hi' } }],
        edges: [{ source: 'k', target: 't' }],
    });

    it('發佈時帶上「只限按鈕」：勾了 true、取消 false、沒碰過不帶（保留後台原本的）', () => {
        assert.equal(extractKeywordRulesFromFlow(flow({ buttonOnly: true }).nodes, flow({}).edges).rules[0].buttonOnly, true);
        assert.equal(extractKeywordRulesFromFlow(flow({ buttonOnly: false }).nodes, flow({}).edges).rules[0].buttonOnly, false);
        assert.equal('buttonOnly' in extractKeywordRulesFromFlow(flow({}).nodes, flow({}).edges).rules[0], false);
    });
    it('Quick Reply 照舊帶 quickReplyId', () => {
        assert.equal(extractKeywordRulesFromFlow(flow({ quickReplyId: 'qr1' }).nodes, flow({}).edges).rules[0].quickReplyId, 'qr1');
    });
    it('屬性面板：「只限按鈕」勾選、Quick Reply 下拉、新建 Quick Reply', () => {
        const body = fd.slice(fd.indexOf('    renderKeywordProperties(node) {'), fd.indexOf('    renderDelayProperties('));
        assert.match(body, /data-fd-change="updateNodeButtonOnly" data-fd-args='\["\$\{node\.id\}","\$checked"\]'/);
        assert.match(body, /data-fd-change="updateNodeQuickReply"/);
        assert.match(body, /data-fd-click="newQuickReply"/);
        for (const m of ['updateNodeButtonOnly', 'updateNodeQuickReply', 'newQuickReply']) assert.match(fd, new RegExp(`'${m}'`));
        assert.match(fd, /if \(a === '\$checked'\) return !!el\.checked;/);
    });
    it('載入現有關鍵字時帶出「只限按鈕」與 Quick Reply', () => {
        assert.match(fd, /node\.data\.buttonOnly = keywordData\.buttonOnly === true;/);
        assert.match(fd, /node\.data\.quickReplyId = keywordData\.quickReplyId \|\| '';/);
    });
    it('關鍵字頁列表標「按鈕專用」', () => {
        assert.match(kwPage, /if \(item\.buttonOnly === true\) \{[\s\S]{0,300}按鈕專用/);
    });
});
