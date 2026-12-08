import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clampPoint } from '../../helper/richmenu_draw.js';

const js = readFileSync(new URL('../../js/richmenu.js', import.meta.url), 'utf8');

describe('clampPoint', () => {
    it('圖內不動、圖外貼邊', () => {
        assert.deepEqual(clampPoint({ x: 10, y: 20 }, 100, 50), { x: 10, y: 20 });
        assert.deepEqual(clampPoint({ x: -5, y: 70 }, 100, 50), { x: 0, y: 50 });
        assert.deepEqual(clampPoint({ x: 130, y: -1 }, 100, 50), { x: 100, y: 0 });
        assert.deepEqual(clampPoint({ x: 100, y: 50 }, 100, 50), { x: 100, y: 50 });
    });
});

describe('Rich Menu 畫框（Tim 2026-12-09）', () => {
    it('拖曳時框一直跟著滑鼠：不因為出圖、重疊就停住（只用顏色提示不能放）', () => {
        const move = js.slice(js.indexOf("canvas.addEventListener('mousemove'"), js.indexOf("document.addEventListener('mouseup'"));
        assert.match(move, /clampPoint\(rawPos, canvas\.width, canvas\.height\)/);
        assert.doesNotMatch(move, /if \(!isMouseInsideCanvas\(mousePos\)\) return;/);
        assert.doesNotMatch(move, /if \(!isValidArea\(tempArea\)\) return;/);
        assert.match(move, /const valid = isValidArea\(tempArea\);\s*redrawCanvasWithAreas\(\);/);
    });
    it('放開後沒畫成（太小、重疊、超過上限）就把暫時的框擦掉', () => {
        const up = js.slice(js.indexOf("document.addEventListener('mouseup'"), js.indexOf('function getMousePos'));
        assert.equal((up.match(/redrawCanvasWithAreas\(\);\s*return;/g) || []).length, 3);
    });
    it('放開在圖外也算結束；沒在畫就不處理（點既有區域後的放開不會誤建新框）', () => {
        assert.match(js, /document\.addEventListener\('mouseup', \(e\) => \{\s*mouseCoordsEl\.style\.display = "none";\s*if \(!drawing\) return;/);
    });
});

it('取消編輯視窗（新增區域）時重繪畫布，清掉未儲存的紅框', () => {
  const src = readFileSync(new URL('../../js/richmenu.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('async function openEditModal'));
  assert.match(fn, /modalEl\.addEventListener\("hidden\.bs\.modal", \(\) => redrawCanvasWithAreas\(\), \{ once: true \}\);\s*\n\s*modal\.show\(\);/);
});
