/**
 * Flow Designer 裡直接開編輯器（Tim 2026-12-08）：編輯器頁嵌在大視窗（iframe），
 * 存檔成功時通知 Flow Designer，Flow Designer 重新載入清單、自動選剛做好的那個。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EMBED_MESSAGE, EMBED_KINDS, isEmbedded, notifyEmbedSaved, readEmbedSaved, newlyAdded } from '../../helper/embed.js';
import { builderUrl, BUILDER_PAGES } from '../../js/flow_add_menu.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

function fakeWindow({ search = '?embed=1', embedded = true } = {}) {
    const sent = [];
    const win = { location: { search, origin: 'https://lm.example' } };
    win.parent = embedded ? { postMessage: (data, origin) => sent.push({ data, origin }) } : win;
    return { win, sent };
}

describe('嵌入模式判斷', () => {
    it('網址有 embed=1 且在 iframe 裡 → 嵌入模式', () => {
        assert.equal(isEmbedded(fakeWindow().win), true);
    });
    it('不在 iframe 裡（自己就是最上層）→ 不是', () => {
        assert.equal(isEmbedded(fakeWindow({ embedded: false }).win), false);
    });
    it('在 iframe 裡但網址沒有 embed=1 → 不是', () => {
        assert.equal(isEmbedded(fakeWindow({ search: '' }).win), false);
        assert.equal(isEmbedded(fakeWindow({ search: '?embed=0' }).win), false);
    });
});

describe('編輯器存檔成功 → 通知 Flow Designer', () => {
    it('只送給同一個網域，內容只有種類（不帶任何資料）', () => {
        const { win, sent } = fakeWindow();
        assert.equal(notifyEmbedSaved('flex', win), true);
        assert.deepEqual(sent, [{ data: { type: EMBED_MESSAGE, kind: 'flex' }, origin: 'https://lm.example' }]);
    });
    it('不是嵌入模式 → 不送', () => {
        const { win, sent } = fakeWindow({ search: '' });
        assert.equal(notifyEmbedSaved('flex', win), false);
        assert.equal(sent.length, 0);
    });
    it('不認得的種類 → 不送', () => {
        const { win, sent } = fakeWindow();
        assert.equal(notifyEmbedSaved('keyword', win), false);
        assert.equal(sent.length, 0);
    });
    it('支援 Flex、Imagemap、Quick Reply、Rich Menu', () => {
        assert.deepEqual([...EMBED_KINDS].sort(), ['flex', 'imagemap', 'quickreply', 'richmenu']);
    });
});

describe('Flow Designer 收通知：只信自己開的那個視窗', () => {
    const frame = {};
    const ok = { origin: 'https://lm.example', source: frame, data: { type: EMBED_MESSAGE, kind: 'flex' } };
    const opts = { origin: 'https://lm.example', source: frame };
    it('同網域、來自自己的 iframe → 種類', () => {
        assert.equal(readEmbedSaved(ok, opts), 'flex');
    });
    it('別的網域 → 不理', () => {
        assert.equal(readEmbedSaved({ ...ok, origin: 'https://evil.example' }, opts), null);
    });
    it('別的視窗送的 → 不理', () => {
        assert.equal(readEmbedSaved({ ...ok, source: {} }, opts), null);
    });
    it('格式不對 → 不理', () => {
        assert.equal(readEmbedSaved({ ...ok, data: { type: 'x', kind: 'flex' } }, opts), null);
        assert.equal(readEmbedSaved({ ...ok, data: { type: EMBED_MESSAGE, kind: 'keyword' } }, opts), null);
        assert.equal(readEmbedSaved({ ...ok, data: null }, opts), null);
    });
});

describe('找出剛做好的', () => {
    it('存檔前沒有的 → 新的', () => {
        const after = [{ value: 'a' }, { value: 'b' }, { value: 'c' }];
        assert.deepEqual(newlyAdded(['a', 'b'], after), [{ value: 'c' }]);
        assert.deepEqual(newlyAdded(['a', 'b', 'c'], after), []);
    });
});

describe('編輯器網址', () => {
    it('嵌入版帶 embed=1', () => {
        const url = new URL(builderUrl('flex', 'https://lm.example/pages/flow_designer_full.html', { embed: true }));
        assert.equal(url.pathname, '/index.html');
        assert.equal(url.searchParams.get('embed'), '1');
        assert.equal(url.hash, '#flex_builder');
    });
    it('一般版不帶', () => {
        const url = new URL(builderUrl('flex', 'https://lm.example/pages/flow_designer_full.html'));
        assert.equal(url.searchParams.get('embed'), null);
    });
    it('Quick Reply 也有編輯器', () => {
        assert.equal(BUILDER_PAGES.quickreply.page, 'quick_reply_builder');
    });
});

describe('四個編輯器存檔成功時都會通知', () => {
    it('Flex：一筆存好（或刪除、複製）之後；載入對方版本不算', () => {
        const fb = read('js/flex_builder.js');
        assert.match(fb, /showNotification\("✅ 已儲存", "success"\);\s*notifyEmbedSaved\('flex'\);\s*\} else if \(r\.status === 'reload'\)/);
        assert.equal(fb.match(/notifyEmbedSaved\('flex'\)/g).length, 3);
    });
    it('Imagemap：一筆存好（或刪除）之後；載入對方版本不算', () => {
        const im = read('js/imagemap_builder.js');
        assert.match(im, /toast\.success\('✅ 已儲存'\);\s*notifyEmbedSaved\('imagemap'\);\s*\} else if \(r\.status === 'reload'\)/);
        assert.match(im, /toast\.success\('已刪除'\);\s*notifyEmbedSaved\('imagemap'\);\s*\} else if \(r\.status === 'reload'\)/);
        assert.equal(im.match(/notifyEmbedSaved\('imagemap'\)/g).length, 2);
    });
    it('Quick Reply：後端存成功才通知（失敗只存本地，不算）', () => {
        assert.match(read('js/quick_reply_builder.js'), /\}\);\s*notifyEmbedSaved\('quickreply'\);\s*\} catch \(error\) \{\s*console\.warn\('後端儲存失敗/);
    });
    it('Rich Menu：所有步驟完成、重新載入清單之後', () => {
        assert.match(read('js/richmenu.js'), /addLog\("🎉 所有步驟同步完成！"\);\s*await fetchRichMenuList\(\);\s*notifyEmbedSaved\('richmenu'\);/);
    });
    it('主後台在嵌入模式藏起側邊欄', () => {
        assert.match(read('js/main.js'), /if \(isEmbedded\(\)\) document\.body\.classList\.add\('lm-embed'\);/);
        assert.match(read('index.html'), /body\.lm-embed \.sidebar-container/);
        assert.match(read('index.html'), /body\.lm-embed \.main-content-area \{[^}]*margin-left: 0/);
    });
});

describe('Flow Designer 用大視窗開編輯器（不開新分頁）', () => {
    const src = read('js/flow_designer.js');
    it('openBuilder 開嵌入視窗，不再 window.open', () => {
        const body = src.slice(src.indexOf('    async openBuilder(kind'), src.indexOf('    async openRichmenuEditor('));
        assert.match(body, /builderUrl\(kind, window\.location\.href, \{ embed: true \}\)/);
        assert.doesNotMatch(body, /window\.open\(/);
    });
    it('收訊息時用 readEmbedSaved 檢查來源', () => {
        assert.match(src, /readEmbedSaved\(event, \{ origin: window\.location\.origin, source: frame\.contentWindow \}\)/);
    });
    it('Rich Menu 的「到編輯器修改」也在大視窗裡開', () => {
        const body = src.slice(src.indexOf('    async openRichmenuEditor('), src.indexOf('    async loadAliases('));
        assert.match(body, /url\.searchParams\.set\('embed', '1'\)/);
        assert.doesNotMatch(body, /window\.open\(/);
    });
});
