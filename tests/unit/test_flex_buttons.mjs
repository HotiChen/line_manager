import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractFlexButtons } from '../../helper/flex_buttons.js';

const btn = (label, extra = {}) => ({ type: 'button', action: { type: 'uri', label, uri: 'https://a.tw' }, ...extra });

describe('extractFlexButtons', () => {
    it('單張 bubble：header → hero → body → footer（不看 JSON 的鍵順序）', () => {
        const r = extractFlexButtons({ type: 'bubble', footer: { type: 'box', contents: [btn('F')] }, body: { type: 'box', contents: [btn('B')] }, header: { type: 'box', contents: [btn('H')] } });
        assert.deepEqual(r.map(b => b.label), ['H', 'B', 'F']);
        assert.ok(r.every(b => b.bubble === 0));
    });
    it('carousel：照卡片順序，並記是第幾張', () => {
        const r = extractFlexButtons({ type: 'carousel', contents: [
            { type: 'bubble', body: { type: 'box', contents: [btn('A1'), btn('A2')] } },
            { type: 'bubble', body: { type: 'box', contents: [btn('B1')] } },
        ] });
        assert.deepEqual(r.map(b => `${b.bubble}:${b.label}`), ['0:A1', '0:A2', '1:B1']);
    });
    it('巢狀 box 照順序走', () => {
        const r = extractFlexButtons({ type: 'bubble', body: { type: 'box', contents: [{ type: 'box', contents: [btn('x'), btn('y')] }, btn('z')] } });
        assert.deepEqual(r.map(b => b.label), ['x', 'y', 'z']);
    });
    it('沒有 action 的按鈕也算一顆，action 是 null', () => {
        const r = extractFlexButtons({ type: 'bubble', body: { type: 'box', contents: [{ type: 'button' }, btn('ok')] } });
        assert.equal(r.length, 2);
        assert.equal(r[0].action, null);
        assert.equal(r[0].label, '按鈕');
    });
    it('標籤：action.label、沒有就 action.text', () => {
        const r = extractFlexButtons({ type: 'bubble', body: { type: 'box', contents: [{ type: 'button', action: { type: 'message', text: '你好' } }] } });
        assert.equal(r[0].label, '你好');
    });
    it('空或亂的輸入回空陣列', () => {
        assert.deepEqual(extractFlexButtons(null), []);
        assert.deepEqual(extractFlexButtons('x'), []);
        assert.deepEqual(extractFlexButtons({ type: 'carousel' }), []);
    });
    it('text／image 即使有 action 也不算（畫面上沒有連接點可放）', () => {
        const r = extractFlexButtons({ type: 'bubble', body: { type: 'box', contents: [{ type: 'text', text: 't', action: { type: 'uri', uri: 'https://a.tw' } }] } });
        assert.deepEqual(r, []);
    });
});
