/**
 * 關鍵字統計回應的解析（純邏輯，不碰 DOM，才能單元測試）。
 *
 * 2026-11-29：關鍵字頁的「總觸發／本月／上月」整排都是 0，但 KV 裡其實有資料
 * （例如 `222` 已經 4 次）。原因是後端回的是 `{ success, stats: {...} }`，
 * 前端卻讀 `json.data` —— 永遠是 undefined，於是每一列都退回 0。
 *
 * 兩種欄位名都接受：舊的 `data` 包法還存在於別的端點，不要再為了名字不同而失真。
 */

/** 讀不到時的安全值 */
export const EMPTY_KEYWORD_STATS = { total: 0, thisMonth: 0, lastMonth: 0 };

const toCount = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

/**
 * 從 `/keyword/stats` 的回應取出三個數字。
 *
 * @param {unknown} json API 回應
 * @returns {{total: number, thisMonth: number, lastMonth: number}} 統計數字
 */
export function pickKeywordStats(json) {
  if (!json || typeof json !== "object") return { ...EMPTY_KEYWORD_STATS };
  const stats = json.stats || json.data;
  if (!stats || typeof stats !== "object") return { ...EMPTY_KEYWORD_STATS };
  return {
    total: toCount(stats.total),
    thisMonth: toCount(stats.thisMonth),
    lastMonth: toCount(stats.lastMonth),
  };
}
