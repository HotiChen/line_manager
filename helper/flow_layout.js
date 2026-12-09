/**
 * Flow 設計器「整理版面」的純計算（不碰 DOM）。
 *
 * 一層一欄由左到右排：沒人連進來的（Rich Menu、關鍵字）在最左邊，它連出去的在下一欄，依此類推。
 * 每欄的節點照「連進來那條線的起點高度」由上到下排，所以一對多的樹狀連線不會交叉；
 * 節點盡量對齊起點（Rich Menu 圖上的紅點、Flex 的按鈕），擋到前一個就往下推。
 * 回頭的線（例如 Menu Switch 切回前一個選單）不參與分層，不然會形成環。
 *
 * 做不到的：多個框連同一節點、回頭線、線穿過自己那張圖——這些交叉無法避免。
 */

const COL_GAP = 140;
const ROW_GAP = 28;
const ROOT_GAP = 60;
const ORIGIN = { x: 0, y: 0 }; // 內容從畫布左上角開始（整理後畫面也對齊左上角）

const UNDER_GAP = 50;   // Flex 底下那塊離 Flex 的距離
const UNDER_ROW = 20;   // 同一張 bubble 底下，節點上下的間距
const UNDER_COL = 16;   // 相鄰 bubble 的節點左右最少間距
const UNDER_STEP = 22;  // 同一張 bubble 底下，越下面的節點往左退多少（線從右邊的紅點出發，才不會穿過上面的節點）
const UNDER_LEAD = 10;  // 最上面那個節點離 bubble 右緣的距離

/**
 * Flex 連出去的節點：排在自己那張 bubble 的底下，同一張的由上到下疊成階梯（越下面越靠左），
 * 線從按鈕右邊的紅點出發，就不會穿過上面的節點。每張 bubble 一組，組與組不重疊。
 * items: {id, bubble, colX（bubble 左緣離 Flex 左緣）, colW（bubble 寬）, offY（排序用）, w, h}
 * @returns {{pos: Record<string,{x:number,y:number}>, width:number, height:number}} width／height 是整塊（含 Flex 本身寬度以外的延伸、Flex 底下的高度）
 */
export function placeUnderBubbles(parent, parentSize, items) {
    const groups = new Map();
    for (const it of items) {
        if (!groups.has(it.bubble)) groups.set(it.bubble, []);
        groups.get(it.bubble).push(it);
    }
    const pos = {};
    const top = parent.y + parentSize.h + UNDER_GAP;
    let prevRight = -Infinity, maxRight = parent.x + parentSize.w, maxBottom = top;
    for (const b of [...groups.keys()].sort((a, c) => a - c)) {
        const g = groups.get(b).sort((a, c) => (a.offY ?? 0) - (c.offY ?? 0));
        const colX = g[0].colX || 0;
        const colW = g[0].colW || 260;
        const n = g.length;
        // 階梯最左邊（最下面那個）；最上面那個在 bubble 右緣外一點
        let left = parent.x + colX + colW + UNDER_LEAD - (n - 1) * UNDER_STEP;
        left = Math.max(left, prevRight + UNDER_COL, parent.x);
        let y = top;
        let right = left;
        g.forEach((it, k) => {
            const x = Math.round(left + (n - 1 - k) * UNDER_STEP);
            pos[it.id] = { x, y: Math.round(y) };
            y += it.h + UNDER_ROW;
            maxBottom = Math.max(maxBottom, y - UNDER_ROW);
            right = Math.max(right, x + it.w);
        });
        prevRight = right;
        maxRight = Math.max(maxRight, prevRight);
    }
    return { pos, width: maxRight - parent.x, height: maxBottom - (parent.y + parentSize.h) };
}

const MENU_GAP = 50;      // 上／下群離選單的距離
const MENU_SIDE_GAP = 60; // 側群離選單的距離
const MENU_ROW_GAP = 16;  // 同一群節點的間距

/**
 * 一顆 Richmenu 按鈕在選單的哪一排：上 1/3 → 'top'，下 1/3 → 'bottom'，其他 → 'side'。
 * bounds = {x,y,width,height}（選單座標），size = {width,height}（選單尺寸）。
 */
export function menuGroupOf(bounds, size) {
    if (!bounds || !size || !(size.height > 0) || !Number.isFinite(bounds.y) || !Number.isFinite(bounds.height)) return 'side';
    const yc = (bounds.y + bounds.height / 2) / size.height;
    if (yc < 1 / 3) return 'top';
    if (yc > 2 / 3) return 'bottom';
    return 'side';
}

/**
 * Richmenu 連出去的節點分三群：靠近哪一排按鈕就放在哪個方向（上方一列、右邊一欄、下方一列）。
 * items: {id, group:'top'|'side'|'bottom', order（排序用：上下群用按鈕的 x、側群用 y）, w, h}
 * @returns {{pos, top:number, bottom:number, width:number}} top／bottom = 選單上方／下方要留的高度；width = 整塊（含選單）寬度
 */
export function placeAroundMenu(parent, parentSize, items) {
    const by = (g) => items.filter(it => it.group === g).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const pos = {};
    let top = 0, bottom = 0, right = parent.x + parentSize.w;
    const tops = by('top');
    if (tops.length) {
        top = Math.max(...tops.map(it => it.h)) + MENU_GAP;
        let x = parent.x;
        for (const it of tops) { pos[it.id] = { x: Math.round(x), y: Math.round(parent.y - MENU_GAP - it.h) }; x += it.w + MENU_ROW_GAP; right = Math.max(right, x - MENU_ROW_GAP); }
    }
    const bots = by('bottom');
    let bottomEdge = parent.y + parentSize.h;
    if (bots.length) {
        let x = parent.x;
        const y = parent.y + parentSize.h + MENU_GAP;
        for (const it of bots) { pos[it.id] = { x: Math.round(x), y: Math.round(y) }; x += it.w + MENU_ROW_GAP; right = Math.max(right, x - MENU_ROW_GAP); bottomEdge = Math.max(bottomEdge, y + it.h); }
    }
    const sides = by('side');
    if (sides.length) {
        const x = parent.x + parentSize.w + MENU_SIDE_GAP;
        let y = parent.y;
        for (const it of sides) { pos[it.id] = { x: Math.round(x), y: Math.round(y) }; y += it.h + MENU_ROW_GAP; right = Math.max(right, x + it.w); bottomEdge = Math.max(bottomEdge, y - MENU_ROW_GAP); }
    }
    return { pos, top, bottom: Math.max(0, bottomEdge - (parent.y + parentSize.h)), width: right - parent.x };
}

/**
 * @param {{id:string, type?:string}[]} nodes
 * @param {{source:string, target:string, srcOffsetY?:number, srcOffsetX?:number, srcBubble?:number, colX?:number, colW?:number}[]} edges  srcOffsetY／X = 線的起點離來源節點上緣／左緣多少；srcBubble／colX = Flex 按鈕在第幾張 bubble、那張 bubble 左緣離節點左緣多少
 * @param {Record<string,{w:number,h:number}>} sizes  節點在畫布上的尺寸
 * @returns {Record<string,{x:number,y:number}>}
 */
export function layoutFlow(nodes, edges, sizes) {
    const ids = nodes.map(n => n.id);
    const idSet = new Set(ids);
    const typeOf = new Map(nodes.map(n => [n.id, n.type]));
    const size = (id) => sizes[id] || { w: 200, h: 100 };
    const live = edges.filter(e => idSet.has(e.source) && idSet.has(e.target) && e.source !== e.target);

    const out = new Map(ids.map(id => [id, []]));
    for (const e of live) out.get(e.source).push(e);

    // DFS 找回頭的線。起點優先選觸發類（Rich Menu、關鍵字），其次沒人連進來的，最後才是剩下的
    const indeg = new Map(ids.map(id => [id, 0]));
    for (const e of live) indeg.set(e.target, indeg.get(e.target) + 1);
    const rank = (id) => (['richmenu', 'keyword'].includes(typeOf.get(id)) ? 0 : indeg.get(id) === 0 ? 1 : 2);
    const startOrder = [...ids].sort((a, b) => rank(a) - rank(b) || ids.indexOf(a) - ids.indexOf(b));

    const state = new Map(); // 1 = 走訪中, 2 = 走完
    const back = new Set();
    const dfs = (id) => {
        state.set(id, 1);
        for (const e of out.get(id)) {
            const s = state.get(e.target);
            if (s === 1) back.add(e);
            else if (!s) dfs(e.target);
        }
        state.set(id, 2);
    };
    for (const id of startOrder) if (!state.get(id)) dfs(id);

    const fwd = live.filter(e => !back.has(e));
    const inc = new Map(ids.map(id => [id, []]));
    for (const e of fwd) inc.get(e.target).push(e);

    // 分層：最長路徑。沒有連進來的前向線 = 第 0 層
    const layer = new Map();
    const depth = (id, seen = new Set()) => {
        if (layer.has(id)) return layer.get(id);
        if (seen.has(id)) return 0;
        seen.add(id);
        let d = 0;
        for (const e of inc.get(id)) d = Math.max(d, depth(e.source, seen) + 1);
        layer.set(id, d);
        return d;
    };
    ids.forEach(id => depth(id));

    const layers = [];
    for (const id of ids) (layers[layer.get(id)] = layers[layer.get(id)] || []).push(id);

    // Flex 連出去、而且只被它連進來的節點：排在自己那張 bubble 底下（不進右邊的欄）
    const attachedEdge = new Map();
    for (const id of ids) {
        const ins = inc.get(id);
        if (ins.length !== 1 || typeOf.get(id) === 'richmenu') continue;
        const e0 = ins[0];
        if (typeOf.get(e0.source) === 'message_flex' && Number.isInteger(e0.srcBubble)) attachedEdge.set(id, e0);
        else if (typeOf.get(e0.source) === 'richmenu' && ['top', 'side', 'bottom'].includes(e0.menuGroup)) attachedEdge.set(id, e0);
    }
    const menuItemsOf = (menuId) => [...attachedEdge.entries()].filter(([, e0]) => e0.source === menuId).map(([id, e0]) => ({
        id, group: e0.menuGroup, order: e0.menuOrder, w: size(id).w, h: size(id).h,
    }));
    const attachedOf = (flexId) => [...attachedEdge.entries()].filter(([, e0]) => e0.source === flexId).map(([id, e0]) => ({
        id, bubble: e0.srcBubble, colX: e0.colX || 0, colW: e0.colW, offY: e0.srcOffsetY, w: size(id).w, h: size(id).h,
    }));

    const pos = {};
    const blockW = new Map();
    let x = ORIGIN.x;
    layers.forEach((col0, li) => {
        const col = (col0 || []).filter(id => !attachedEdge.has(id));
        if (!col.length) return;
        // 想放的高度：對齊連進來那些線的起點（多條取平均），沒有連進來的先照原順序
        const want = new Map();
        const wantX = new Map();
        col.forEach((id, i) => {
            const ins = inc.get(id);
            if (!ins.length) { want.set(id, null); return; }
            const xs = ins.map(e => (Number.isFinite(e.srcOffsetX) ? e.srcOffsetX : 0));
            wantX.set(id, xs.reduce((a, b) => a + b, 0) / xs.length);
            const ys = ins.map(e => pos[e.source].y + (Number.isFinite(e.srcOffsetY) ? e.srcOffsetY : size(e.source).h / 2) - size(id).h / 2);
            want.set(id, ys.reduce((a, b) => a + b, 0) / ys.length);
        });
        const ordered = [...col].sort((a, b) => {
            const wa = want.get(a), wb = want.get(b);
            if (wa === null && wb === null) return col.indexOf(a) - col.indexOf(b);
            if (wa === null) return -1;
            if (wb === null) return 1;
            // 同一排（高度差在 8px 內，例如 Carousel 各張卡片同一列的按鈕）：越右邊的排越上面。
            // 左邊的線要橫過右邊的按鈕，這樣排它們才不會互相交叉
            const ra = Math.round(wa / 8), rb = Math.round(wb / 8);
            return ra - rb || (wantX.get(b) - wantX.get(a)) || wa - wb || col.indexOf(a) - col.indexOf(b);
        });
        let bottom = ORIGIN.y - (li === 0 ? ROOT_GAP : ROW_GAP);
        for (const id of ordered) {
            const gap = li === 0 ? ROOT_GAP : ROW_GAP;
            const w = want.get(id);
            const menuItems = typeOf.get(id) === 'richmenu' ? menuItemsOf(id) : [];
            const topExt = menuItems.length ? placeAroundMenu({ x: 0, y: 0 }, size(id), menuItems).top : 0;
            const y = Math.max(w === null ? bottom + gap : w, bottom + gap + topExt, ORIGIN.y + topExt);
            pos[id] = { x, y: Math.round(y) };
            const under = attachedOf(id);
            if (menuItems.length) {
                const blk = placeAroundMenu(pos[id], size(id), menuItems);
                Object.assign(pos, blk.pos);
                blockW.set(id, blk.width);
                bottom = y + size(id).h + blk.bottom;
            } else if (under.length) {
                const blk = placeUnderBubbles(pos[id], size(id), under);
                Object.assign(pos, blk.pos);
                blockW.set(id, blk.width);
                bottom = y + size(id).h + blk.height;
            } else {
                bottom = y + size(id).h;
            }
        }
        x += Math.max(...col.map(id => Math.max(size(id).w, blockW.get(id) || 0))) + COL_GAP;
    });
    return pos;
}

/**
 * 整批平移，讓所有節點的外框中心落在 (cx, cy)。整理版面用：內容放在整張畫布的正中央，
 * 往上下左右移動都有空間（不要貼在 0,0 的角落）。
 */
export function centerOn(pos, sizes, cx, cy) {
    const ids = Object.keys(pos);
    if (!ids.length) return {};
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const id of ids) {
        const { w = 200, h = 100 } = sizes[id] || {};
        minX = Math.min(minX, pos[id].x);
        minY = Math.min(minY, pos[id].y);
        maxX = Math.max(maxX, pos[id].x + w);
        maxY = Math.max(maxY, pos[id].y + h);
    }
    const dx = Math.round(cx - (minX + maxX) / 2);
    const dy = Math.round(cy - (minY + maxY) / 2);
    const out = {};
    for (const id of ids) out[id] = { x: pos[id].x + dx, y: pos[id].y + dy };
    return out;
}
