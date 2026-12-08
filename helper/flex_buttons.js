/**
 * Flex 內容裡的按鈕清單（Flow 設計器用）。
 *
 * 順序要跟畫面上 flex2html 畫出來的按鈕一致，Flow 才能把「第 i 個按鈕」對到畫面上那一顆放連接點：
 * bubble 內固定 header → hero → body → footer，box 照 contents 順序，carousel 照卡片順序。
 * 沒有 action 的按鈕也算一顆（畫面上一樣有），只是 action 是 null。
 *
 * @returns {{label:string, action:object|null, bubble:number}[]}  bubble = 第幾張卡片（單張為 0）
 */
const BUBBLE_ORDER = ['header', 'hero', 'body', 'footer'];

export function extractFlexButtons(contents) {
    const out = [];
    const walk = (node, bubble) => {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'button') {
            const action = node.action && typeof node.action === 'object' ? node.action : null;
            out.push({ label: (action && (action.label || action.text)) || node.label || '按鈕', action, bubble });
            return;
        }
        if (Array.isArray(node.contents)) node.contents.forEach(c => walk(c, bubble));
    };
    const bubbleOf = (b, i) => BUBBLE_ORDER.forEach(k => walk(b && b[k], i));
    if (!contents || typeof contents !== 'object') return out;
    if (contents.type === 'carousel') (contents.contents || []).forEach((b, i) => bubbleOf(b, i));
    else bubbleOf(contents, 0);
    return out;
}
