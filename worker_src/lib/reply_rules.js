/**
 * 一組回覆（關鍵字、歡迎訊息）的共同規則（Tim 2026-12-08）。
 * LINE 的 reply API 一次最多 5 則；以前只有 CSV 匯入有擋，從編輯頁存 6 則會整組被 LINE 退回。
 * 內容細節（文字空白、Flex 沒選…）由前端編輯器檢查；這裡只擋一定會壞的形狀。
 */
export const MAX_REPLIES = 5;

export function repliesProblem(replies, { min = 1 } = {}) {
    if (!Array.isArray(replies)) return 'replies 要是陣列';
    if (replies.length < min) return `至少 ${min} 則回覆`;
    if (replies.length > MAX_REPLIES) return `LINE 一次最多 ${MAX_REPLIES} 則回覆（現在 ${replies.length} 則）`;
    const bad = replies.findIndex(r => !r || typeof r !== 'object' || typeof r.type !== 'string' || !r.type);
    if (bad >= 0) return `第 ${bad + 1} 則回覆格式不對`;
    return null;
}
