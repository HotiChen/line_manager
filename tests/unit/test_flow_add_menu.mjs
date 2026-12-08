/**
 * Flow Designer 右鍵「新增節點 → 類型 → 新增空白／選現有的」（Tim 2026-12-08）
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { existingChoices, hasExistingSource, EXISTING_SOURCES } from '../../js/flow_add_menu.js';

describe('existingChoices', () => {
    const cache = {
        richmenus: [{ richMenuId: 'richmenu-1', name: '主頁' }, { richMenuId: 'richmenu-2', name: '' }],
        keywords: [{ keyword: '價格' }, { keyword: '地址' }, { keyword: '價格' }],
        flexMessages: [{ id: 'f1', title: '交件卡' }, { id: 'f2', name: '只有 name' }, { title: '沒有 id' }],
        imagemaps: [{ baseUrl: 'https://x/im1', altText: '活動' }],
    };

    it('四種可選現有的節點各自列出清單，值和屬性面板一致', () => {
        assert.deepEqual(existingChoices('richmenu', cache), [{ value: 'richmenu-1', label: '主頁' }, { value: 'richmenu-2', label: 'richmenu-2' }]);
        assert.deepEqual(existingChoices('message_flex', cache), [{ value: 'f1', label: '交件卡' }, { value: 'f2', label: '只有 name' }]);
        assert.deepEqual(existingChoices('message_imagemap', cache), [{ value: 'https://x/im1', label: '活動' }]);
    });

    it('重複的只列一次', () => {
        assert.deepEqual(existingChoices('keyword', cache).map(c => c.value), ['價格', '地址']);
    });

    it('搜尋比對名稱，不分大小寫', () => {
        assert.deepEqual(existingChoices('message_flex', { flexMessages: [{ id: 'a', title: 'VIP 卡' }, { id: 'b', title: '一般' }] }, 'vip').map(c => c.value), ['a']);
    });

    it('沒有現有資源的類型（文字訊息、延遲…）回空清單', () => {
        assert.equal(hasExistingSource('message_text'), false);
        assert.deepEqual(existingChoices('message_text', cache), []);
        assert.deepEqual(existingChoices('keyword', undefined), []);
    });

    it('對應的 select 方法在 FlowDesigner 上真的存在，而且接受直接傳入的值', () => {
        const src = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
        for (const { select } of Object.values(EXISTING_SOURCES)) {
            assert.match(src, new RegExp(`async ${select}\\(nodeId, value\\)`), select);
        }
    });

    it('右鍵選單用這份清單（有「新增節點」入口）', () => {
        const src = readFileSync(new URL('../../js/flow_designer.js', import.meta.url), 'utf8');
        const body = src.slice(src.indexOf('    showContextMenu(x, y) {'), src.indexOf('    findOpenPosition('));
        assert.match(body, /新增節點/);
        assert.match(body, /existingChoices\(/);
    });
});
