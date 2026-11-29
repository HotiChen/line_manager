/**
 * 下拉選單的顯示名稱（helper/message.helper.js 的 messageOptionLabel）。
 *
 * 2026-11-29：Rich Menu 的「修改選項 → 關鍵字」整排顯示成 UUID。原因是名稱的
 * 退路順序把 `id` 排在 `keyword` 前面，而關鍵字項目兩個欄位都有。
 * id 是識別碼不是名字，只能當最後的退路。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { messageOptionLabel } from '../../helper/message_label.js';

describe('messageOptionLabel', () => {
    it('關鍵字顯示關鍵字本身，不是 UUID', () => {
        assert.equal(messageOptionLabel({
            id: '6a070ddf-b065-4b69-89f5-bd5033d70248',
            keyword: '222',
            replies: [],
        }), '222');
    });

    it('Flex／圖文訊息照舊用 altText 或 title', () => {
        assert.equal(messageOptionLabel({ id: 'x', altText: '熱茶介紹' }), '熱茶介紹');
        assert.equal(messageOptionLabel({ id: 'x', title: 'test flex' }), 'test flex');
        assert.equal(messageOptionLabel({ id: 'x', label: '按鈕' }), '按鈕');
    });

    it('altText 優先於 title（既有行為）', () => {
        assert.equal(messageOptionLabel({ altText: 'A', title: 'B' }), 'A');
    });

    it('只有空白的名稱不算數，往後找', () => {
        assert.equal(messageOptionLabel({ altText: '   ', title: '真名' }), '真名');
    });

    it('真的沒有名字才退回 id', () => {
        assert.equal(messageOptionLabel({ id: 'abc-123' }), 'abc-123');
    });

    it('什麼都沒有時回「未命名」，不回 undefined', () => {
        assert.equal(messageOptionLabel({}), '未命名');
        assert.equal(messageOptionLabel(null), '未命名');
        assert.equal(messageOptionLabel('字串'), '未命名');
    });
});
