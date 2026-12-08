/**
 * 圖文訊息編輯器第 4 步（Tim 2026-12-08）：在圖上畫區域、每格設定動作、存檔前檢查。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    BASE_WIDTH, MAX_AREAS, rectFromPoints, clampRect, moveRect, resizeRect, hitTest, gridAreas, newArea,
    normalizeAction, imagemapProblems, areaLabel,
} from '../../helper/imagemap_ops.js';

const size = { width: 1040, height: 1040 };
const msgs = (list) => list.map(p => `${p.index}|${p.message}`);
const item = (actions, extra = {}) => ({ type: 'imagemap', baseUrl: 'https://a.tw/m', altText: '選單', baseSize: size, actions, ...extra });
const msg = (x, y, w, h, text = 'hi') => ({ area: { x, y, width: w, height: h }, type: 'message', text });

describe('區域幾何', () => {
    it('rectFromPoints：任何方向拖都對、四捨五入、夾在圖內', () => {
        assert.deepEqual(rectFromPoints({ x: 100.4, y: 200.6 }, { x: 10, y: 20 }, size), { x: 10, y: 20, width: 90, height: 181 });
        assert.deepEqual(rectFromPoints({ x: -50, y: -5 }, { x: 2000, y: 1100 }, size), { x: 0, y: 0, width: 1040, height: 1040 });
    });

    it('clampRect：超出邊界拉回、寬高至少 1', () => {
        assert.deepEqual(clampRect({ x: 1000, y: -10, width: 100, height: 0 }, size), { x: 1000, y: 0, width: 40, height: 1 });
        assert.deepEqual(clampRect({ x: 1040, y: 1040, width: 5, height: 5 }, size), { x: 1039, y: 1039, width: 1, height: 1 });
    });

    it('moveRect：整塊移動，碰到邊就停、大小不變', () => {
        const r = { x: 100, y: 100, width: 200, height: 100 };
        assert.deepEqual(moveRect(r, 50, -30, size), { x: 150, y: 70, width: 200, height: 100 });
        assert.deepEqual(moveRect(r, 5000, 5000, size), { x: 840, y: 940, width: 200, height: 100 });
        assert.deepEqual(moveRect(r, -5000, -5000, size), { x: 0, y: 0, width: 200, height: 100 });
    });

    it('resizeRect：拉右下角，最小 20、不超出圖', () => {
        const r = { x: 100, y: 100, width: 200, height: 100 };
        assert.deepEqual(resizeRect(r, 40, 60, size), { x: 100, y: 100, width: 240, height: 160 });
        assert.deepEqual(resizeRect(r, -500, -500, size), { x: 100, y: 100, width: 20, height: 20 });
        assert.deepEqual(resizeRect(r, 5000, 5000, size), { x: 100, y: 100, width: 940, height: 940 });
    });

    it('hitTest：點到哪一格；重疊時後畫的優先；邊界含左上不含右下', () => {
        const acts = [msg(0, 0, 500, 500), msg(400, 400, 300, 300)];
        assert.equal(hitTest(acts, 10, 10), 0);
        assert.equal(hitTest(acts, 450, 450), 1);
        assert.equal(hitTest(acts, 500, 10), -1);
        assert.equal(hitTest(acts, 0, 0), 0);
        assert.equal(hitTest(acts, 900, 900), -1);
        assert.equal(hitTest([{ type: 'message' }], 1, 1), -1);
    });

    it('gridAreas：平均切格，最後一格補滿餘數', () => {
        const g = gridAreas({ width: 1040, height: 700 }, 3, 2);
        assert.equal(g.length, 6);
        assert.deepEqual(g[0].area, { x: 0, y: 0, width: 346, height: 350 });
        assert.deepEqual(g[2].area, { x: 692, y: 0, width: 348, height: 350 });
        assert.deepEqual(g[5].area, { x: 692, y: 350, width: 348, height: 350 });
        assert.deepEqual(g[0], { area: g[0].area, type: 'message', text: '' });
        assert.deepEqual(gridAreas(size, 1, 1)[0].area, { x: 0, y: 0, width: 1040, height: 1040 });
    });

    it('newArea 預設傳送文字', () => {
        assert.deepEqual(newArea({ x: 1, y: 2, width: 3, height: 4 }), { area: { x: 1, y: 2, width: 3, height: 4 }, type: 'message', text: '' });
    });
});

describe('normalizeAction：舊資料', () => {
    it('keyword → message、uri 的舊欄位 uri → linkUri、不需要的欄位拿掉', () => {
        assert.deepEqual(normalizeAction({ area: { x: 0 }, type: 'keyword', keyword: '價目' }), { area: { x: 0 }, type: 'message', text: '價目' });
        assert.deepEqual(normalizeAction({ area: { x: 0 }, type: 'keyword', text: 'A', keyword: 'B' }), { area: { x: 0 }, type: 'message', text: 'A' });
        assert.deepEqual(normalizeAction({ area: { x: 0 }, type: 'uri', uri: 'https://a', label: 'x', data: 'd' }), { area: { x: 0 }, type: 'uri', linkUri: 'https://a', label: 'x' });
        assert.deepEqual(normalizeAction({ area: { x: 0 }, type: 'message', text: 'a', data: 'z', tags: [] }), { area: { x: 0 }, type: 'message', text: 'a' });
        assert.deepEqual(normalizeAction({ area: { x: 0 }, type: 'postback', data: 'a' }), { area: { x: 0 }, type: 'postback', data: 'a' });
        assert.equal(normalizeAction(null), null);
    });
});

describe('imagemapProblems', () => {
    it('正常的沒有問題', () => {
        assert.deepEqual(imagemapProblems(item([msg(0, 0, 520, 1040), { area: { x: 520, y: 0, width: 520, height: 1040 }, type: 'uri', linkUri: 'https://imhoti.tw' }])), { errors: [], warnings: [] });
    });

    it('名稱、圖片、尺寸、沒有區域、超過 50 格', () => {
        const e = msgs(imagemapProblems(item([], { altText: '', baseUrl: 'data:image/png;base64,AA', baseSize: { width: 800, height: 800 } })).errors);
        assert.deepEqual(e, ['-1|要填名稱（客人通知列看到的文字）', '-1|圖片還沒上傳', '-1|寬度要是 1040（現在 800）', '-1|至少要畫一個區域']);
        assert.match(msgs(imagemapProblems(item([msg(0, 0, 1, 1)], { altText: 'x'.repeat(401) })).errors)[0], /名稱最多 400 字/);
        const many = Array.from({ length: MAX_AREAS + 1 }, (_, i) => msg(i, 0, 1, 1));
        assert.ok(msgs(imagemapProblems(item(many)).errors).includes(`-1|最多 ${MAX_AREAS} 個區域（現在 ${MAX_AREAS + 1} 個）`));
        assert.deepEqual(imagemapProblems(item(many.slice(0, MAX_AREAS))).errors, []);
        assert.equal(BASE_WIDTH, 1040);
        assert.deepEqual(msgs(imagemapProblems(item([msg(0, 0, 1, 1)], { baseSize: null })).errors), ['-1|讀不到圖片尺寸']);
    });

    it('每一格：超出圖、文字空、文字太長、網址不對、LINE 不收的動作', () => {
        const e = msgs(imagemapProblems(item([
            msg(1000, 0, 100, 10), msg(0, 0, 10, 10, ' '), msg(0, 0, 10, 10, 'x'.repeat(401)),
            { area: { x: 0, y: 0, width: 10, height: 10 }, type: 'uri', linkUri: 'javascript:1' },
            { area: { x: 0, y: 0, width: 10, height: 10 }, type: 'postback', data: 'a' },
            { area: { x: 0, y: 0, width: 0, height: 10 }, type: 'message', text: 'a' },
            { type: 'message', text: 'a' },
        ])).errors);
        assert.deepEqual(e, [
            '0|超出圖片範圍',
            '1|要填客人點了送出的文字',
            '2|文字最多 400 字（現在 401 字）',
            '3|網址要是 https://、http://、line:// 或 tel: 開頭',
            '4|LINE 的圖文訊息不接受「postback」，請改成傳送文字或開網址',
            '5|區域太小',
            '6|區域太小',
        ]);
        assert.deepEqual(imagemapProblems(item([msg(0, 0, 10, 10, 'x'.repeat(400))])).errors, []);
        for (const u of ['http://a', 'line://x', 'tel:0912']) {
            assert.deepEqual(imagemapProblems(item([{ area: { x: 0, y: 0, width: 5, height: 5 }, type: 'uri', linkUri: u }])).errors, [], u);
        }
        assert.deepEqual(imagemapProblems(item([{ area: { x: 0, y: 0, width: 5, height: 5 }, type: 'keyword', keyword: 'a' }])).errors, []);
        assert.deepEqual(msgs(imagemapProblems(item([{ area: { x: 0, y: 0, width: 5, height: 5 }, type: 'uri' }])).errors), ['0|網址要是 https://、http://、line:// 或 tel: 開頭']);
        assert.deepEqual(msgs(imagemapProblems(item([msg(0, 1040, 5, 1)])).errors), ['0|超出圖片範圍']);
        assert.deepEqual(imagemapProblems(item([msg(1035, 1035, 5, 5)])).errors, []);
    });

    it('重疊只提醒', () => {
        const r = imagemapProblems(item([msg(0, 0, 600, 600), msg(500, 500, 300, 300), msg(600, 0, 100, 100)]));
        assert.deepEqual(r.errors, []);
        assert.deepEqual(msgs(r.warnings), ['1|跟第 1 格重疊（客人點重疊的地方，以後面這格為準）']);
    });
});

describe('areaLabel', () => {
    it('一句話', () => {
        assert.equal(areaLabel(msg(0, 0, 1, 1, '價目表')), '💬 價目表');
        assert.equal(areaLabel({ type: 'uri', linkUri: 'https://imhoti.tw' }), '🔗 https://imhoti.tw');
        assert.equal(areaLabel({ type: 'keyword', keyword: 'A' }), '💬 A');
        assert.equal(areaLabel({ type: 'message', text: '' }), '💬（未填）');
        assert.equal(areaLabel({ type: 'postback' }), '⚠️ postback');
    });
});

describe('邊界（mutation 補測）', () => {
    it('寬或高算出 0 時至少留 1 像素', () => {
        assert.equal(clampRect({ x: 10, y: 10, width: 0, height: 0 }, size).width, 1);
        assert.equal(clampRect({ x: 10, y: 10, width: 0, height: 0 }, size).height, 1);
    });
    it('分格除不盡：最後一列補到圖的底', () => {
        const g = gridAreas({ width: 1040, height: 1001 }, 1, 3);
        assert.equal(g[2].area.y + g[2].area.height, 1001);
    });
    it('名稱剛好 400 字、文字剛好 400 字可以', () => {
        const ok = imagemapProblems(item([{ area: { x: 0, y: 0, width: 10, height: 10 }, type: 'message', text: 'y'.repeat(400) }], { altText: 'x'.repeat(400) }));
        assert.deepEqual(ok.errors, []);
    });
    it('只是邊碰邊不算重疊', () => {
        const r = imagemapProblems(item([
            { area: { x: 0, y: 0, width: 520, height: 100 }, type: 'message', text: 'a' },
            { area: { x: 520, y: 0, width: 520, height: 100 }, type: 'message', text: 'b' },
        ]));
        assert.deepEqual(r.warnings, []);
        const flipped = imagemapProblems(item([
            { area: { x: 520, y: 0, width: 520, height: 100 }, type: 'message', text: 'b' },
            { area: { x: 0, y: 0, width: 520, height: 100 }, type: 'message', text: 'a' },
        ]));
        assert.deepEqual(flipped.warnings, []);
    });
});
