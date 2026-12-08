/**
 * Flex 編輯器：用「JSON 路徑」指到元件（Tim 2026-12-08）。
 *
 * 以前點預覽時用「這張 bubble 裡第幾個同類元件」去找 JSON，畫面順序和 JSON 不同（例如空 box 被略過、
 * hero/header 顯示順序）就會改錯元件。現在每個畫出來的元件都帶自己的路徑，點哪個就改哪個。
 *
 * 路徑是 key 的陣列，例如 carousel 第 2 張 body 第 3 個元件：['contents', 1, 'body', 'contents', 2]；
 * 單一 bubble 的根是 []。字串形式用 '.' 連接（'contents.1.body.contents.2'，根是 ''）。
 */

export const SECTIONS = Object.freeze(['header', 'hero', 'body', 'footer']);

export function pathToString(path) {
    return (Array.isArray(path) ? path : []).join('.');
}

export function parsePath(str) {
    if (typeof str !== 'string' || str === '') return [];
    return str.split('.').map(k => (/^\d+$/.test(k) ? Number(k) : k));
}

export function getAt(root, path) {
    let cur = root;
    for (const k of (Array.isArray(path) ? path : [])) {
        if (cur === null || typeof cur !== 'object') return undefined;
        cur = cur[k];
    }
    return cur;
}

/** 這個路徑屬於哪一張 bubble（carousel 才有編號；單一 bubble 回 0）與 bubble 本身的路徑 */
export function bubbleOf(root, path) {
    if (root && root.type === 'carousel') {
        const p = Array.isArray(path) ? path : [];
        if (p[0] === 'contents' && Number.isInteger(p[1])) return { index: p[1], path: ['contents', p[1]] };
        return { index: -1, path: null };
    }
    return { index: 0, path: [] };
}

/** 一個節點底下可以放元件的子節點（照 LINE 顯示順序：header → hero → body → footer → contents） */
export function childrenOf(node, path = []) {
    const out = [];
    if (!node || typeof node !== 'object') return out;
    if (node.type === 'carousel') {
        (Array.isArray(node.contents) ? node.contents : []).forEach((c, i) => {
            if (c && typeof c === 'object') out.push({ path: [...path, 'contents', i], node: c });
        });
        return out;
    }
    if (node.type === 'bubble') {
        for (const s of SECTIONS) {
            if (node[s] && typeof node[s] === 'object') out.push({ path: [...path, s], node: node[s], section: s });
        }
        return out;
    }
    if ((node.type === 'box' || node.type === 'text') && Array.isArray(node.contents)) {
        node.contents.forEach((c, i) => {
            if (c && typeof c === 'object') out.push({ path: [...path, 'contents', i], node: c });
        });
    }
    return out;
}

/** 走過整份 Flex（深度優先、照顯示順序），列出每個節點的路徑與深度 */
export function listNodes(root) {
    const out = [];
    const walk = (node, path, depth, section) => {
        out.push({ path, node, depth, ...(section ? { section } : {}) });
        for (const c of childrenOf(node, path)) walk(c.node, c.path, depth + 1, c.section);
    };
    if (root && typeof root === 'object') walk(root, [], 0);
    return out;
}

/** 麵包屑：從最外層走到這個路徑的每一層（不含不存在的層） */
export function ancestry(root, path) {
    const p = Array.isArray(path) ? path : [];
    const out = [];
    const keep = (sub) => {
        const node = getAt(root, sub);
        if (node && typeof node === 'object' && typeof node.type === 'string') out.push({ path: sub, node });
    };
    keep([]);
    for (let i = 1; i <= p.length; i++) keep(p.slice(0, i));
    return out;
}

/** 顯示用名稱：text 帶前幾個字、section 用區塊名、carousel 裡的 bubble 標號 */
export function nodeLabel(node, path = []) {
    if (!node || typeof node !== 'object') return '';
    const last = path[path.length - 1];
    if (node.type === 'bubble') {
        return (path.length >= 2 && path[0] === 'contents') ? `Bubble ${path[1] + 1}` : 'Bubble';
    }
    const where = SECTIONS.includes(last) ? `${last} ` : '';
    if (node.type === 'text' || node.type === 'span') {
        const t = String(node.text ?? '').replace(/\s+/g, ' ').trim();
        return `${where}${node.type}「${t.length > 12 ? t.slice(0, 12) + '…' : t}」`;
    }
    if (node.type === 'button') {
        const t = String(node.action?.label ?? '').trim();
        return `${where}button${t ? `「${t}」` : ''}`;
    }
    if (node.type === 'box') return `${where}box（${node.layout || '?'}）`;
    return `${where}${node.type}`;
}
