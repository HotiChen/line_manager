/**
 * 圖文訊息畫布的點擊命中判斷（js/canva.module.js 的 findAreaAt）。
 *
 * 區塊是畫在 canvas 上的像素，不是 DOM 元素，所以點不到 —— 要自己算點在哪一格裡。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CanvasHelper } from '../../js/canva.module.js';

const box = (x, y, width, height) => ({ area: { x, y, width, height }, type: 'message', text: 'x' });

// 兩個分開的框，加上一個蓋在第一個上面的
const AREAS = [
    box(0, 0, 100, 50),      // 0
    box(200, 200, 100, 100), // 1
    box(50, 20, 100, 100),   // 2：與 0 重疊，畫在後面＝在上面
];

describe('findAreaAt', () => {
    it('點在框裡就回那一格', () => {
        assert.equal(CanvasHelper.findAreaAt(AREAS, 10, 10), 0);
        assert.equal(CanvasHelper.findAreaAt(AREAS, 250, 250), 1);
    });

    it('重疊時回畫在上面的那一個（陣列後面的）', () => {
        assert.equal(CanvasHelper.findAreaAt(AREAS, 60, 30), 2);
    });

    it('點在空白處回 -1', () => {
        assert.equal(CanvasHelper.findAreaAt(AREAS, 180, 10), -1);
        assert.equal(CanvasHelper.findAreaAt(AREAS, 1000, 1000), -1);
    });

    it('邊界：左上角算在裡面，右下角算在外面（不會兩格都中）', () => {
        assert.equal(CanvasHelper.findAreaAt([box(10, 10, 10, 10)], 10, 10), 0);
        assert.equal(CanvasHelper.findAreaAt([box(10, 10, 10, 10)], 20, 20), -1);
        assert.equal(CanvasHelper.findAreaAt([box(10, 10, 10, 10)], 19, 19), 0);
    });

    it('壞資料不會丟錯', () => {
        assert.equal(CanvasHelper.findAreaAt(null, 1, 1), -1);
        assert.equal(CanvasHelper.findAreaAt([{}, null, { area: null }], 1, 1), -1);
        assert.equal(CanvasHelper.findAreaAt(AREAS, NaN, 10), -1);
        assert.equal(CanvasHelper.findAreaAt(AREAS, undefined, undefined), -1);
    });

    it('空清單回 -1', () => {
        assert.equal(CanvasHelper.findAreaAt([], 5, 5), -1);
    });
});
