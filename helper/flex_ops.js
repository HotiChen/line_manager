/**
 * Flex 編輯器第 2 步（Tim 2026-12-08）：改結構——新增、刪除、上下移、複製元件，加 section、復原／重做。
 *
 * 全部是純函式、就地修改傳入的 Flex JSON，回傳操作後「該選哪個路徑」。不合 LINE 規則的操作回 { error }，不動 JSON。
 */
import { getAt, SECTIONS } from './flex_path.js';

/** box 依 layout 能放的元件（LINE 規格：icon 只能在 baseline；baseline 只能放 text/icon/filler） */
const BOX_CHILDREN = Object.freeze({
    vertical: ['box', 'text', 'image', 'button', 'separator', 'filler'],
    horizontal: ['box', 'text', 'image', 'button', 'separator', 'filler'],
    baseline: ['text', 'icon', 'filler'],
});

export const NEW_TYPES = Object.freeze(['text', 'box', 'image', 'button', 'separator', 'icon', 'filler', 'span']);

export const TYPE_LABELS = Object.freeze({
    text: '文字', box: '容器 box', image: '圖片', button: '按鈕', separator: '分隔線', icon: '圖示', filler: '填充', span: '文字片段',
});

export const MAX_BUBBLES = 12;

/** 新元件的預設內容（圖片、圖示的網址要自己填，面板會標出必填） */
export function newComponent(type) {
    switch (type) {
        case 'text': return { type: 'text', text: '文字', wrap: true };
        case 'box': return { type: 'box', layout: 'vertical', contents: [] };
        case 'image': return { type: 'image', url: '', size: 'full', aspectMode: 'cover' };
        case 'button': return { type: 'button', style: 'primary', action: { type: 'message', label: '按鈕', text: '按鈕' } };
        case 'separator': return { type: 'separator' };
        case 'icon': return { type: 'icon', url: '' };
        case 'filler': return { type: 'filler' };
        case 'span': return { type: 'span', text: '文字' };
        default: return null;
    }
}

export function newBubble() {
    return { type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [newComponent('text')] } };
}

/** 這個節點底下能直接放哪些元件；不能放子元件回 [] */
export function childTypesOf(node) {
    if (!node || typeof node !== 'object') return [];
    if (node.type === 'box') return BOX_CHILDREN[node.layout] || BOX_CHILDREN.vertical;
    if (node.type === 'text') return ['span'];
    return [];
}

function parentOf(path) {
    // 元件在陣列裡：[..., 'contents', i]
    if (path.length >= 2 && path[path.length - 2] === 'contents' && Number.isInteger(path[path.length - 1])) {
        return { listPath: path.slice(0, -1), parentPath: path.slice(0, -2), index: path[path.length - 1] };
    }
    return null;
}

/**
 * 選到某個元件後按「新增」可以放哪裡：
 * - inside：它自己能放子元件（box；text 只能放 span）→ 放進最後面
 * - after：它的父層能放 → 放在它後面
 * bubble、hero 圖片這種兩邊都沒有的回 { inside: null, after: null }。
 */
export function insertionTargets(root, path) {
    const out = { inside: null, after: null };
    const node = getAt(root, path);
    if (!node || typeof node !== 'object') return out;
    const inside = childTypesOf(node);
    if (inside.length) out.inside = { parentPath: path, index: Array.isArray(node.contents) ? node.contents.length : 0, types: inside };
    const at = parentOf(path);
    if (at) {
        const types = childTypesOf(getAt(root, at.parentPath));
        if (types.length) out.after = { parentPath: at.parentPath, index: at.index + 1, types };
    }
    return out;
}

/** 這個元件放得進去的位置；能放進去就優先放進去，不然放在後面。type 不給就回第一個可用的位置 */
export function insertionTarget(root, path, type) {
    const { inside, after } = insertionTargets(root, path);
    if (type === undefined) return inside || after;
    if (inside && inside.types.includes(type)) return inside;
    if (after && after.types.includes(type)) return after;
    return null;
}

/** 選到這個元件時，「新增」選單可以列哪些（照 NEW_TYPES 順序） */
export function insertableTypes(root, path) {
    const { inside, after } = insertionTargets(root, path);
    const ok = new Set([...(inside ? inside.types : []), ...(after ? after.types : [])]);
    return NEW_TYPES.filter(t => ok.has(t));
}

/** 新增元件；回傳新元件路徑或 { error } */
export function insertComponent(root, path, type) {
    if (!insertionTarget(root, path)) return { error: '這裡不能新增元件' };
    const target = insertionTarget(root, path, type);
    if (!target) return { error: `這裡不能放 ${TYPE_LABELS[type] || type}` };
    const parent = getAt(root, target.parentPath);
    if (!Array.isArray(parent.contents)) parent.contents = [];
    parent.contents.splice(target.index, 0, newComponent(type));
    return { path: [...target.parentPath, 'contents', target.index] };
}

/** 刪除：陣列裡的元件、carousel 裡的 bubble、bubble 的 section。回傳刪完該選的路徑（上一個兄弟或父層） */
export function removeAt(root, path) {
    if (!Array.isArray(path) || path.length === 0) return { error: '不能刪掉整份 Flex' };
    const last = path[path.length - 1];
    if (SECTIONS.includes(last)) {
        const bubblePath = path.slice(0, -1);
        const bubble = getAt(root, bubblePath);
        if (!bubble || bubble.type !== 'bubble' || !bubble[last]) return { error: '找不到要刪的區塊' };
        delete bubble[last];
        if (bubble.styles && bubble.styles[last]) {
            delete bubble.styles[last];
            if (!Object.keys(bubble.styles).length) delete bubble.styles;
        }
        return { path: bubblePath };
    }
    const at = parentOf(path);
    if (!at) return { error: '找不到要刪的元件' };
    const list = getAt(root, at.listPath);
    if (!Array.isArray(list) || at.index >= list.length) return { error: '找不到要刪的元件' };
    const parent = getAt(root, at.parentPath);
    if (parent && parent.type === 'carousel' && list.length <= 1) return { error: '至少要留一張 bubble' };
    list.splice(at.index, 1);
    if (list.length === 0) return { path: at.parentPath };
    return { path: [...at.listPath, Math.max(0, at.index - 1)] };
}

/** 上下移（同一層內）；delta = -1 往前、+1 往後。到頭了回 { error } */
export function moveAt(root, path, delta) {
    const at = parentOf(Array.isArray(path) ? path : []);
    if (!at) return { error: '這個不能移動' };
    const list = getAt(root, at.listPath);
    const to = at.index + delta;
    if (!Array.isArray(list) || to < 0 || to >= list.length) return { error: delta < 0 ? '已經在最前面' : '已經在最後面' };
    const [item] = list.splice(at.index, 1);
    list.splice(to, 0, item);
    return { path: [...at.listPath, to] };
}

/** 複製一份放在後面（carousel 的 bubble 有 12 張上限） */
export function duplicateAt(root, path) {
    const at = parentOf(Array.isArray(path) ? path : []);
    if (!at) return { error: '這個不能複製' };
    const list = getAt(root, at.listPath);
    if (!Array.isArray(list) || at.index >= list.length) return { error: '找不到要複製的元件' };
    const parent = getAt(root, at.parentPath);
    if (parent && parent.type === 'carousel' && list.length >= MAX_BUBBLES) return { error: `一則 carousel 最多 ${MAX_BUBBLES} 張 bubble` };
    list.splice(at.index + 1, 0, JSON.parse(JSON.stringify(list[at.index])));
    return { path: [...at.listPath, at.index + 1] };
}

/** bubble 還沒有的 section（照顯示順序） */
export function missingSections(bubble) {
    if (!bubble || bubble.type !== 'bubble') return [];
    return SECTIONS.filter(s => !bubble[s]);
}

/** 加 section：header/body/footer 是空的 vertical box；hero 是圖片（網址自己填） */
export function addSection(root, bubblePath, section) {
    const bubble = getAt(root, bubblePath);
    if (!bubble || bubble.type !== 'bubble') return { error: '要先選一張 bubble' };
    if (!SECTIONS.includes(section)) return { error: '沒有這個區塊' };
    if (bubble[section]) return { error: `已經有 ${section}` };
    bubble[section] = section === 'hero' ? newComponent('image') : newComponent('box');
    // 物件 key 的順序不影響 LINE，但匯出的 JSON 好讀一點：照 header/hero/body/footer 重排
    const entries = Object.entries(bubble);
    for (const [k] of entries) delete bubble[k];
    for (const [k, v] of entries) if (!SECTIONS.includes(k)) bubble[k] = v;
    for (const s of SECTIONS) {
        const hit = entries.find(([k]) => k === s);
        if (hit) bubble[s] = hit[1];
    }
    return { path: [...bubblePath, section] };
}

/**
 * 復原／重做。存的是 JSON 字串。連續改同一個欄位（group 相同、間隔 < mergeMs）合成一步，打字不會一字一步。
 */
export function createHistory({ limit = 100, mergeMs = 1000 } = {}) {
    let stack = [];
    let index = -1;
    let lastGroup = null;
    let lastAt = 0;
    return {
        reset(state) {
            stack = [state];
            index = 0;
            lastGroup = null;
        },
        record(state, group = null, now = Date.now()) {
            if (index >= 0 && stack[index] === state) return false;
            // 復原／重做會清掉 lastGroup，所以不會合併到復原回去的那一步
            const merge = group !== null && group === lastGroup && now - lastAt < mergeMs;
            if (merge) {
                stack[index] = state;
            } else {
                stack = stack.slice(0, index + 1);
                stack.push(state);
                if (stack.length > limit) stack.shift();
                index = stack.length - 1;
            }
            lastGroup = group;
            lastAt = now;
            return true;
        },
        undo() {
            if (index <= 0) return null;
            index -= 1;
            lastGroup = null;
            return stack[index];
        },
        redo() {
            if (index >= stack.length - 1) return null;
            index += 1; // 能重做表示剛復原過，lastGroup 已經清掉
            return stack[index];
        },
        canUndo: () => index > 0,
        canRedo: () => index >= 0 && index < stack.length - 1,
        current: () => (index >= 0 ? stack[index] : null),
    };
}
