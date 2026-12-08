/**
 * Rich Menu 畫區域時的座標小標要貼著滑鼠（Tim 2026-12-09：在 Flow 的嵌入視窗裡差很遠）。
 * 小標是 position:absolute，要以圖片外框為基準算，不能直接用視窗座標 clientX/clientY。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../../js/richmenu.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../css/richmenu_css.css', import.meta.url), 'utf8');

describe('Rich Menu 座標小標', () => {
    it('外框是定位基準', () => {
        assert.match(css, /\.uploaded-image-container\s*\{[^}]*position:\s*relative/);
    });
    it('位置扣掉外框的左上角', () => {
        assert.match(js, /mouseCoordsEl\.style\.left = \(e\.clientX - box\.left \+ 10\) \+ "px";/);
        assert.match(js, /mouseCoordsEl\.style\.top = \(e\.clientY - box\.top \+ 10\) \+ "px";/);
        assert.match(js, /const box = mouseCoordsEl\.parentElement\.getBoundingClientRect\(\);/);
    });
});
