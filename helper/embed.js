/**
 * 編輯器嵌在 Flow Designer 的大視窗（iframe）裡用（Tim 2026-12-08：都在 Flow 裡完成，不換頁）。
 *
 * - 主後台網址帶 `?embed=1` 且在 iframe 裡 → 嵌入模式（藏側邊欄，見 js/main.js、index.html）。
 * - 編輯器存檔成功 → notifyEmbedSaved(kind)：只送給同網域的上層，內容只有種類，不帶任何資料。
 * - Flow Designer 收到 → readEmbedSaved 檢查來源（同網域、而且是自己開的那個 iframe），
 *   重新載入清單，用 newlyAdded 找出剛做好的。
 */

export const EMBED_MESSAGE = 'lm:saved';
export const EMBED_KINDS = Object.freeze(['flex', 'imagemap', 'quickreply', 'richmenu']);

export function isEmbedded(win = globalThis.window) {
    try {
        if (!win || !win.parent || win.parent === win) return false;
        return new URLSearchParams(win.location.search).get('embed') === '1';
    } catch {
        return false;
    }
}

export function notifyEmbedSaved(kind, win = globalThis.window) {
    if (!EMBED_KINDS.includes(kind) || !isEmbedded(win)) return false;
    try {
        win.parent.postMessage({ type: EMBED_MESSAGE, kind }, win.location.origin);
        return true;
    } catch {
        return false;
    }
}

/** @returns {string|null} 種類；不是自己開的 iframe 送來的、或格式不對 → null */
export function readEmbedSaved(event, { origin, source }) {
    if (!event || event.origin !== origin || !source || event.source !== source) return null;
    const d = event.data;
    if (!d || typeof d !== 'object' || d.type !== EMBED_MESSAGE || !EMBED_KINDS.includes(d.kind)) return null;
    return d.kind;
}

/** 存檔前沒有的項目 */
export function newlyAdded(beforeValues, choices) {
    const before = new Set(beforeValues || []);
    return (Array.isArray(choices) ? choices : []).filter(c => c && !before.has(c.value));
}
