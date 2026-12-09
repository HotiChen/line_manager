import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { layoutFlow, centerOn } from '../../helper/flow_layout.js';

const n = (id, type = 'x') => ({ id, type });
const e = (source, target, srcOffsetY) => ({ source, target, srcOffsetY });
const S = (w, h) => ({ w, h });

describe('layoutFlow', () => {
    it('一層一欄，左到右', () => {
        const p = layoutFlow([n('m', 'richmenu'), n('a'), n('b')], [e('m', 'a', 20), e('a', 'b', 20)], { m: S(300, 200), a: S(200, 80), b: S(200, 80) });
        assert.ok(p.m.x < p.a.x && p.a.x < p.b.x);
        assert.equal(p.a.x, p.m.x + 300 + 140);
    });
    it('同一欄照來源點的高度由上到下排（線不交叉），即使陣列順序相反', () => {
        const nodes = [n('m', 'richmenu'), n('low'), n('high')];
        const p = layoutFlow(nodes, [e('m', 'low', 150), e('m', 'high', 30)], { m: S(300, 200), low: S(200, 60), high: S(200, 60) });
        assert.ok(p.high.y < p.low.y);
    });
    it('節點對齊自己的起點（起點高度 − 自己的一半）', () => {
        const p = layoutFlow([n('m', 'richmenu'), n('a')], [e('m', 'a', 150)], { m: S(300, 200), a: S(200, 60) });
        assert.equal(p.a.y, p.m.y + 150 - 30);
    });
    it('擋到前一個就往下推、不重疊', () => {
        const p = layoutFlow([n('m', 'richmenu'), n('tall'), n('b')], [e('m', 'tall', 20), e('m', 'b', 40)], { m: S(300, 200), tall: S(200, 300), b: S(200, 60) });
        assert.ok(p.b.y >= p.tall.y + 300 + 28);
    });
    it('回頭的線不參與分層（兩個選單互切不會亂）', () => {
        const nodes = [n('m1', 'richmenu'), n('sw'), n('m2', 'richmenu'), n('sw2')];
        const p = layoutFlow(nodes, [e('m1', 'sw', 10), e('sw', 'm2', 10), e('m2', 'sw2', 10), e('sw2', 'm1', 10)], {});
        assert.ok(p.m1.x < p.sw.x && p.sw.x < p.m2.x && p.m2.x < p.sw2.x);
    });
    it('沒有任何線的節點全放第 0 欄，往下排不重疊', () => {
        const p = layoutFlow([n('a'), n('b')], [], { a: S(100, 50), b: S(100, 50) });
        assert.equal(p.a.x, p.b.x);
        assert.ok(p.b.y >= p.a.y + 50);
    });
    it('兩條線連同一個節點：取起點平均', () => {
        const p = layoutFlow([n('m', 'richmenu'), n('t')], [e('m', 't', 40), e('m', 't', 100)], { m: S(300, 200), t: S(200, 60) });
        assert.equal(p.t.y, p.m.y + 70 - 30);
    });
    it('指到不存在的節點、連自己的線會被忽略', () => {
        const p = layoutFlow([n('a')], [e('a', 'zzz', 0), e('a', 'a', 0)], {});
        assert.deepEqual(Object.keys(p), ['a']);
    });
    it('Rich Menu 優先當起點：它在最左，即使陣列裡排在後面', () => {
        const p = layoutFlow([n('t'), n('m', 'richmenu')], [e('m', 't', 10)], {});
        assert.ok(p.m.x < p.t.x);
    });
    it('三層（Rich Menu → 關鍵字 → 文字）依序往右', () => {
        const p = layoutFlow([n('m', 'richmenu'), n('k', 'keyword'), n('t')], [e('m', 'k', 10), e('k', 't', 10)], {});
        assert.ok(p.m.x < p.k.x && p.k.x < p.t.x);
    });
});

describe('layoutFlow：同一排的連出點', () => {
    it('高度差在 8px 內時越右邊的排越上面（左邊的線要橫過右邊的按鈕）', () => {
        const p = layoutFlow([n('m', 'flex'), n('L'), n('R')], [
            { source: 'm', target: 'L', srcOffsetY: 100, srcOffsetX: 50 },
            { source: 'm', target: 'R', srcOffsetY: 103, srcOffsetX: 400 },
        ], { m: S(500, 200), L: S(100, 40), R: S(100, 40) });
        assert.ok(p.R.y < p.L.y);
    });
    it('不同排（差超過 8px）仍以高度為先', () => {
        const p = layoutFlow([n('m', 'flex'), n('up'), n('down')], [
            { source: 'm', target: 'up', srcOffsetY: 60, srcOffsetX: 10 },
            { source: 'm', target: 'down', srcOffsetY: 160, srcOffsetX: 400 },
        ], { m: S(500, 200), up: S(100, 40), down: S(100, 40) });
        assert.ok(p.up.y < p.down.y);
    });
});

describe('layoutFlow：細節', () => {
    it('第 0 欄的節點之間隔 60', () => {
        const p = layoutFlow([n('a'), n('b')], [], { a: S(100, 50), b: S(100, 50) });
        assert.equal(p.b.y - p.a.y, 50 + 60);
    });
    it('同一排、同樣的 x：高度小的在上', () => {
        const p = layoutFlow([n('m', 'flex'), n('p'), n('q')], [
            { source: 'm', target: 'p', srcOffsetY: 103, srcOffsetX: 50 },
            { source: 'm', target: 'q', srcOffsetY: 100, srcOffsetX: 50 },
        ], { m: S(500, 200), p: S(100, 40), q: S(100, 40) });
        assert.ok(p.q.y < p.p.y);
    });
});

describe('layoutFlow：起點', () => {
    it('第一個節點在 (0, 0)', () => {
        const p = layoutFlow([n('a'), n('b')], [e('a', 'b', 10)], { a: S(100, 50), b: S(100, 50) });
        assert.deepEqual(p.a, { x: 0, y: 0 });
        assert.ok(p.b.y >= 0);
    });
});

describe('centerOn', () => {
    it('整批外框的中心落在指定點，相對位置不變', () => {
        const r = centerOn({ a: { x: 0, y: 0 }, b: { x: 300, y: 100 } }, { a: S(100, 50), b: S(100, 50) }, 2500, 2500);
        assert.equal(r.b.x - r.a.x, 300);
        assert.equal(r.b.y - r.a.y, 100);
        assert.equal((r.a.x + r.b.x + 100) / 2, 2500);
        assert.equal((r.a.y + r.b.y + 50) / 2, 2500);
    });
    it('沒有尺寸資料時用預設 200×100；空輸入回空物件', () => {
        const r = centerOn({ a: { x: 0, y: 0 } }, {}, 1000, 1000);
        assert.deepEqual(r.a, { x: 900, y: 950 });
        assert.deepEqual(centerOn({}, {}, 1, 1), {});
    });
});

describe('Flex 的按鈕節點排在自己那張 bubble 底下', () => {
    const fe = (target, srcBubble, colX, srcOffsetY = 100) => ({ source: 'f', target, srcBubble, colX, srcOffsetY, srcOffsetX: colX + 200 });
    const base = () => ({
        nodes: [n('f', 'message_flex'), n('a'), n('b'), n('c')],
        edges: [fe('a', 0, 0), fe('b', 1, 280), fe('c', 1, 280, 140)],
        sizes: { f: S(560, 300), a: S(200, 90), b: S(200, 90), c: S(200, 90) },
    });
    it('在 Flex 下方；單一按鈕的節點在自己 bubble 右緣外一點', () => {
        const { nodes, edges, sizes } = base();
        edges.forEach(e => { e.colW = 260; });
        const p = layoutFlow(nodes, edges, sizes);
        for (const id of ['a', 'b', 'c']) assert.ok(p[id].y >= p.f.y + 300, id);
        assert.equal(p.a.x, p.f.x + 0 + 260 + 10);      // bubble 0 只有一顆
    });
    it('同一張 bubble 的由上到下排成階梯：越下面越靠左，最上面那個在 bubble 右緣外', () => {
        const { nodes, edges, sizes } = base();
        edges.forEach(e => { e.colW = 260; });
        const p = layoutFlow(nodes, edges, sizes);
        assert.ok(p.c.y > p.b.y);
        assert.equal(p.b.x, p.f.x + 280 + 260 + 10);    // 第 1 張的最上面一個
        assert.equal(p.b.x - p.c.x, 22);
    });
    it('bubble 太窄放不下節點時，往右推不重疊', () => {
        const { nodes, edges, sizes } = base();
        edges[1].colX = 100; edges[2].colX = 100;
        const p = layoutFlow(nodes, edges, sizes);
        assert.ok(p.b.x >= p.a.x + 200);
    });
    it('不再排到 Flex 右邊的欄', () => {
        const { nodes, edges, sizes } = base();
        const p = layoutFlow(nodes, edges, sizes);
        assert.ok(p.b.x < p.f.x + 560 + 140);
    });
    it('同一欄下一個節點不會壓到 Flex 底下的那一塊', () => {
        const { nodes, edges, sizes } = base();
        nodes.push(n('r', 'keyword')); sizes.r = S(200, 80);
        const p = layoutFlow(nodes, edges, sizes);
        const blockBottom = Math.max(p.a.y, p.b.y, p.c.y) + 90;
        assert.ok(p.r.y >= blockBottom || p.r.x >= p.f.x + 560, `r.y=${p.r.y} bottom=${blockBottom}`);
    });
    it('底下節點再往下連的，排在整塊右邊', () => {
        const { nodes, edges, sizes } = base();
        nodes.push(n('d')); sizes.d = S(200, 80);
        edges.push({ source: 'a', target: 'd', srcOffsetY: 40 });
        const p = layoutFlow(nodes, edges, sizes);
        assert.ok(p.d.x >= p.f.x + 560 + 140 - 1 || p.d.x >= p.b.x + 200);
    });
    it('Richmenu 連出去的不受影響（沒有 srcBubble）', () => {
        const p = layoutFlow([n('m', 'richmenu'), n('a')], [e('m', 'a', 20)], { m: S(300, 200), a: S(200, 80) });
        assert.equal(p.a.x, p.m.x + 300 + 140);
    });
    it('被兩個以上的節點連進來的不算「自己的」，照一般分層', () => {
        const nodes = [n('f', 'message_flex'), n('k', 'keyword'), n('a')];
        const edges = [{ source: 'f', target: 'a', srcBubble: 0, colX: 0, srcOffsetY: 50 }, { source: 'k', target: 'a', srcOffsetY: 10 }];
        const p = layoutFlow(nodes, edges, { f: S(300, 200), k: S(200, 80), a: S(200, 80) });
        assert.ok(p.a.x > p.f.x);
    });
});

import { placeAroundMenu, menuGroupOf } from '../../helper/flow_layout.js';

describe('menuGroupOf：按鈕在選單的哪一排', () => {
    const size = { width: 2500, height: 1686 };
    const at = (y, h) => ({ y, height: h, x: 0, width: 100 });
    it('上 1/3 → top、下 1/3 → bottom、中間 → side', () => {
        assert.equal(menuGroupOf(at(0, 421), size), 'top');
        assert.equal(menuGroupOf(at(500, 400), size), 'side');
        assert.equal(menuGroupOf(at(1264, 422), size), 'bottom');
    });
    it('兩排：上排 top、下排 bottom；單排 → side', () => {
        const s2 = { width: 2500, height: 843 };
        assert.equal(menuGroupOf({ x: 0, y: 0, width: 1, height: 421 }, s2), 'top');
        assert.equal(menuGroupOf({ x: 0, y: 421, width: 1, height: 422 }, s2), 'bottom');
        assert.equal(menuGroupOf({ x: 0, y: 0, width: 1, height: 843 }, s2), 'side');
    });
    it('沒有尺寸／座標 → side', () => {
        assert.equal(menuGroupOf(null, size), 'side');
        assert.equal(menuGroupOf({ x: 0, y: 0, width: 1, height: 1 }, null), 'side');
    });
});

describe('placeAroundMenu：上／側／下三群', () => {
    const P = { x: 100, y: 500 }, PS = { w: 300, h: 200 };
    const it_ = (id, group, order, w = 200, h = 80) => ({ id, group, order, w, h });
    it('上群在選單上方由左到右、下群在下方、側群在右邊由上到下', () => {
        const r = placeAroundMenu(P, PS, [it_('t2', 'top', 2), it_('t1', 'top', 1), it_('b1', 'bottom', 1), it_('s2', 'side', 2), it_('s1', 'side', 1)]);
        assert.ok(r.pos.t1.y + 80 <= P.y && r.pos.t2.y + 80 <= P.y);
        assert.ok(r.pos.t1.x < r.pos.t2.x);
        assert.ok(r.pos.b1.y >= P.y + 200);
        assert.ok(r.pos.s1.x >= P.x + 300 && r.pos.s1.y < r.pos.s2.y);
    });
    it('回報上方、下方的高度與整塊寬度', () => {
        const r = placeAroundMenu(P, PS, [it_('t1', 'top', 1, 200, 80), it_('b1', 'bottom', 1, 200, 120)]);
        assert.ok(r.top >= 80 && r.bottom >= 120);
        assert.ok(r.width >= 300);
    });
    it('沒有節點就全是 0', () => {
        const r = placeAroundMenu(P, PS, []);
        assert.deepEqual([r.top, r.bottom, r.width], [0, 0, 300]);
    });
});

describe('layoutFlow：Richmenu 的節點依按鈕所在的排分三群', () => {
    const me = (target, menuGroup, menuOrder) => ({ source: 'm', target, menuGroup, menuOrder, srcOffsetY: 50 });
    it('上排的在選單上方、下排的在下方、中排的在右邊', () => {
        const nodes = [n('m', 'richmenu'), n('t'), n('s'), n('b')];
        const p = layoutFlow(nodes, [me('t', 'top', 1), me('s', 'side', 1), me('b', 'bottom', 1)], { m: S(300, 200), t: S(200, 80), s: S(200, 80), b: S(200, 80) });
        assert.ok(p.t.y + 80 <= p.m.y);
        assert.ok(p.b.y >= p.m.y + 200);
        assert.ok(p.s.x >= p.m.x + 300);
    });
    it('上方的節點不會跑到畫面上方的別人頭上：同一欄上一個節點在下面排', () => {
        const nodes = [n('m1', 'richmenu'), n('m2', 'richmenu'), n('t1'), n('t2')];
        const p = layoutFlow(nodes, [{ source: 'm1', target: 't1', menuGroup: 'top', menuOrder: 1 }, { source: 'm2', target: 't2', menuGroup: 'top', menuOrder: 1 }], { m1: S(300, 200), m2: S(300, 200), t1: S(200, 80), t2: S(200, 80) });
        const [a, b] = p.m1.y < p.m2.y ? [p.m1, p.m2] : [p.m2, p.m1];
        assert.ok(b.y >= a.y + 200);
    });
    it('Richmenu 連到另一個 Richmenu 不算（照一般分層，在右邊一欄）', () => {
        const p = layoutFlow([n('m', 'richmenu'), n('m2', 'richmenu')], [{ source: 'm', target: 'm2', menuGroup: 'top', menuOrder: 1 }], { m: S(300, 200), m2: S(300, 200) });
        assert.ok(p.m2.x > p.m.x);
    });
    it('側群的下一層（底下節點再往下連）排在整塊右邊', () => {
        const nodes = [n('m', 'richmenu'), n('s'), n('d')];
        const p = layoutFlow(nodes, [me('s', 'side', 1), { source: 's', target: 'd', srcOffsetY: 40 }], { m: S(300, 200), s: S(200, 80), d: S(200, 80) });
        assert.ok(p.d.x >= p.s.x + 200);
    });
});
