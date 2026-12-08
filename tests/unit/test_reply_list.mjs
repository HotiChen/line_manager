import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_REPLIES, MAX_TEXT, REPLY_TYPES, newReply, normalizeReply, addReply, removeReply, moveReply,
    pickFlex, pickImagemap, replyIssues, blockingIssues, replySummary,
} from '../../helper/reply_list.js';

const text = (t) => ({ type: 'text', text: t });
const msgs = (issues) => issues.map(i => `${i.index}|${i.message}`);

describe('reply_list：新增、刪除、移動', () => {
    it('四種類型；第 6 則加不進去', () => {
        assert.deepEqual(REPLY_TYPES, ['text', 'flex', 'imagemap', 'image']);
        let list = [];
        for (const t of ['text', 'flex', 'imagemap', 'image', 'text']) {
            const r = addReply(list, t);
            assert.equal(r.index, list.length);
            list = r.list;
        }
        assert.equal(list.length, MAX_REPLIES);
        assert.deepEqual(list[1], { type: 'flex', id: '', title: '', altText: '' });
        assert.match(addReply(list, 'text').error, /最多 5 則/);
        assert.match(addReply([], 'uri').error, /不支援/);
        assert.equal(newReply('uri'), null);
    });

    it('移動：拖曳前後都對；超出範圍不動；不改原陣列', () => {
        const list = ['a', 'b', 'c', 'd'];
        assert.deepEqual(moveReply(list, 0, 2), ['b', 'c', 'a', 'd']);
        assert.deepEqual(moveReply(list, 3, 0), ['d', 'a', 'b', 'c']);
        assert.equal(moveReply(list, 1, 1), list);
        assert.equal(moveReply(list, -1, 0), list);
        assert.equal(moveReply(list, 0, 4), list);
        assert.equal(moveReply(list, 4, 0), list);
        assert.equal(moveReply(list, 0, -1), list);
        assert.deepEqual(list, ['a', 'b', 'c', 'd']);
        assert.deepEqual(removeReply(list, 1), ['a', 'c', 'd']);
    });
});

describe('reply_list：舊資料、選庫裡的', () => {
    it('flexId → id、imagemapId → baseUrl；已經有就不動', () => {
        assert.deepEqual(normalizeReply({ type: 'flex', flexId: 'f1', title: 'T' }), { type: 'flex', id: 'f1', title: 'T' });
        assert.deepEqual(normalizeReply({ type: 'flex', id: 'f2', flexId: 'f1' }), { type: 'flex', id: 'f2', flexId: 'f1' });
        assert.deepEqual(normalizeReply({ type: 'imagemap', imagemapId: 'https://x' }), { type: 'imagemap', baseUrl: 'https://x' });
        assert.equal(normalizeReply(null), null);
    });

    it('pickFlex／pickImagemap', () => {
        assert.deepEqual(pickFlex({ id: 'f', name: '名', contents: {} }), { type: 'flex', id: 'f', title: '名', altText: '名' });
        assert.deepEqual(pickFlex({ id: 'f', title: 'T', altText: 'A' }), { type: 'flex', id: 'f', title: 'T', altText: 'A' });
        assert.equal(pickFlex({ id: 'f' }).altText, 'Flex Message');
        const m = { baseUrl: 'https://x', altText: '圖', baseSize: { width: 1040, height: 1040 }, actions: [1], rev: 3 };
        assert.deepEqual(pickImagemap(m), { type: 'imagemap', baseUrl: 'https://x', altText: '圖', baseSize: { width: 1040, height: 1040 }, actions: [1] });
        assert.deepEqual(pickImagemap({ baseUrl: 'https://x' }), { type: 'imagemap', baseUrl: 'https://x', altText: '圖文訊息', actions: [] });
    });
});

describe('replyIssues', () => {
    const library = { flexIds: new Set(['f1']), imagemapUrls: new Set(['https://m/1']) };

    it('全部正常 → 沒有問題', () => {
        const ok = [text('hi'), { type: 'flex', id: 'f1' }, { type: 'imagemap', baseUrl: 'https://m/1' }, { type: 'image', url: 'https://i/1' }];
        assert.deepEqual(replyIssues(ok, { library }), []);
    });

    it('數量：0 則（min 1）、6 則；min 0 可以空', () => {
        assert.deepEqual(msgs(replyIssues([])), ['-1|至少要 1 則回覆']);
        assert.deepEqual(replyIssues([], { min: 0 }), []);
        assert.ok(msgs(replyIssues(Array.from({ length: 6 }, () => text('a')))).includes('-1|LINE 一次最多 5 則（現在 6 則）'));
        assert.deepEqual(replyIssues(null, { min: 0 }), []);
    });

    it('每種內容的問題，帶 index', () => {
        const m = msgs(replyIssues([
            text('  '), text('x'.repeat(MAX_TEXT + 1)), { type: 'flex', id: '' }, { type: 'flex', id: 'gone', title: '舊卡' },
            { type: 'image', url: 'http://a' },
        ], { library }));
        assert.deepEqual(m, [
            '0|文字是空的', `1|文字最多 ${MAX_TEXT} 字（現在 ${MAX_TEXT + 1} 字）`, '2|還沒選 Flex', '3|Flex「舊卡」已經不在 Flex 庫裡', '4|圖片還沒上傳（要 https 網址）',
        ]);
        assert.deepEqual(msgs(replyIssues([text('x'.repeat(MAX_TEXT))])), []);
        assert.deepEqual(msgs(replyIssues([{ type: 'flex', id: 'gone' }], { library })), ['0|Flex「gone」已經不在 Flex 庫裡']);
        assert.deepEqual(msgs(replyIssues([{ type: 'image' }])), ['0|圖片還沒上傳（要 https 網址）']);
        assert.deepEqual(msgs(replyIssues([{ type: 'text' }])), ['0|文字是空的']);
    });

    it('不支援的型別、壞資料；舊資料的 flexId、內嵌 contents 算正常', () => {
        const m = msgs(replyIssues([{ type: 'uri', uri: 'https://a' }, null, { type: 'flex', flexId: 'f1' }, { type: 'flex', contents: { type: 'bubble' } }], { library }));
        assert.equal(m.length, 2);
        assert.match(m[0], /^0\|「uri」這種回覆 LINE 不會送出/);
        assert.match(m[1], /^1\|「未知」/);
    });

    it('庫還沒載入（null）不檢查在不在庫裡', () => {
        assert.deepEqual(replyIssues([{ type: 'flex', id: 'x' }, { type: 'imagemap', baseUrl: 'https://z' }], { library: { flexIds: null, imagemapUrls: null } }), []);
    });

    it('圖文訊息：沒選擋；不在庫裡只提醒不擋', () => {
        const issues = replyIssues([{ type: 'imagemap', baseUrl: '' }, { type: 'imagemap', imagemapId: 'https://z' }], { library });
        assert.deepEqual(msgs(issues), ['0|還沒選圖文訊息', '1|這則圖文訊息已經不在圖文訊息庫裡（會照存的快照送）']);
        assert.deepEqual(msgs(blockingIssues(issues)), ['0|還沒選圖文訊息']);
    });
});

describe('replySummary', () => {
    it('各型別一句話', () => {
        assert.equal(replySummary(text('a\n  b' + 'c'.repeat(40))), 'a b' + 'c'.repeat(27));
        assert.equal(replySummary({ type: 'text' }), '');
        assert.equal(replySummary({ type: 'flex', flexId: 'f1' }), 'Flex：f1');
        assert.equal(replySummary({ type: 'flex', title: 'T', altText: 'A' }), 'Flex：T');
        assert.equal(replySummary({ type: 'flex', altText: 'A' }), 'Flex：A');
        assert.equal(replySummary({ type: 'flex' }), 'Flex：未選');
        assert.equal(replySummary({ type: 'imagemap', altText: '圖' }), '圖文訊息：圖');
        assert.equal(replySummary({ type: 'imagemap' }), '圖文訊息：未選');
        assert.equal(replySummary({ type: 'image', url: 'https://a' }), '圖片');
        assert.equal(replySummary({ type: 'uri' }), '（uri，不會送出）');
        assert.equal(replySummary(null), '');
    });
});

describe('embeddedEditorUrl：「＋ 新建」開的編輯頁', async () => {
    const { embeddedEditorUrl } = await import('../../js/shared/embedded_editor.js');
    it('同一層的 index.html、embed=1、hash 是頁名；原本的 query 不帶', () => {
        assert.equal(embeddedEditorUrl('flex', 'https://imhoti.tw/lm/index.html?x=1#keyword_reply_builder'), 'https://imhoti.tw/lm/index.html?embed=1#flex_builder');
        assert.equal(embeddedEditorUrl('imagemap', 'https://a.tw/'), 'https://a.tw/index.html?embed=1#imagemap_builder');
        assert.equal(embeddedEditorUrl('quickreply', 'https://a.tw/'), 'https://a.tw/index.html?embed=1#quick_reply_builder');
        assert.equal(embeddedEditorUrl('richmenu', 'https://a.tw/'), null);
    });
});

describe('頁面接線（來源檢查；畫面行為用 Playwright 驗過）', async () => {
    const { readFileSync } = await import('node:fs');
    const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
    it('關鍵字、歡迎訊息都用共用的回覆編輯器，存檔前檢查', () => {
        for (const f of ['js/keyword_reply_builder.js', 'js/welcome_msg_builder.js']) {
            assert.match(read(f), /createReplyEditor\(\{/, f);
            assert.match(read(f), /!editor\.passes\(\)\) return;/, f);
        }
        assert.match(read('js/welcome_msg_builder.js'), /postForResult\('\/welcome\/save'/);
        assert.match(read('js/keyword_reply_builder.js'), /postForResult\('\/keyword\/save', body\)/);
    });
    it('回覆編輯器載入 Flex、圖文訊息、Quick Reply 庫；CSS 有掛上', () => {
        const re = read('js/reply_editor.js');
        for (const p of ['/flex/list', '/imagemap/list', '/quickreply/list']) assert.ok(re.includes(`'${p}'`), p);
        assert.match(read('index.html'), /<link rel="stylesheet" href="css\/reply_editor\.css">/);
    });
});
