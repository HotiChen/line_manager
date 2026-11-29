/**
 * 訊息項目的顯示名稱（純邏輯，刻意不碰 DOM／window，才能單元測試）。
 *
 * 放在獨立檔案的原因與 helper/richmenu_catalog.js 相同：`message.helper.js` 會 import
 * `js/shared/loader.js`，那支在載入時就碰 `window`，所以在 node 下 import 不起來。
 */

/**
 * 下拉選單裡要顯示的名稱。
 *
 * id 是最後的退路，不是名字：關鍵字的項目同時有 `id`（UUID）與 `keyword`，
 * 先前的順序把 `id` 排在 `keyword` 前面，於是整排關鍵字顯示成一串 UUID，
 * 只有沒有 id 的舊資料才看得到真正的名字。
 *
 * @param {object|null|undefined} item 訊息項目
 * @returns {string} 顯示文字
 */
export function messageOptionLabel(item) {
  if (!item || typeof item !== "object") return "未命名";
  for (const name of [item.keyword, item.altText, item.title, item.label, item.name]) {
    if (typeof name === "string" && name.trim() !== "") return name;
  }
  return typeof item.id === "string" && item.id !== "" ? item.id : "未命名";
}
