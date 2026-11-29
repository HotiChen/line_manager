/**
 * 各編輯器提供哪些動作／訊息類型（純資料，刻意不碰 DOM，才能單元測試）。
 *
 * 這裡最重要的是 **imagemap**：LINE 的圖文訊息只接受 `uri` / `message` / `clipboard`
 * 三種 action。放 `postback`、或是「再連結到另一個 imagemap」，LINE 會拒收**整則訊息**，
 * 客人什麼都收不到。所以那些選項不能出現在圖文訊息的下拉裡。
 * 參考：https://developers.line.biz/en/reference/messaging-api/#imagemap-message
 *
 * 從 message.helper.js 抽出來的原因與 richmenu_catalog.js 相同：那支會 import
 * `js/shared/loader.js`，載入時就碰 `window`，在 node 下 import 不起來。
 */

/** 各訊息類型對應支援的 action type */
export const messageTypeActionSupport = {
  flex: ["postback", "message", "uri", "keyword", "datetimepicker", "camera", "cameraRoll", "location", "richmenuswitch"],
  // LINE 的限制：只有 uri / message / clipboard（keyword 會轉成 message）
  imagemap: ["uri", "message", "keyword"],
  richmenu: ["message", "uri", "keyword", "postback", "product", "richmenuswitch"],
  quickReply: ["postback", "message", "uri", "keyword", "datetimepicker", "camera", "cameraRoll", "location"],
};

/** 各 builder 支援的訊息類型清單 */
export const supportMap = {
  keywords: ["text", "imagemap", "flex", "image", "uri", "postback"],
  // 圖文訊息的區塊：LINE 接受開啟網址與文字訊息（keyword 也會轉成 message）。
  // 不能是 postback，也不能再連到另一個 imagemap —— LINE 沒有這兩種 action。
  imagemap: ["uri", "message", "keyword"],
  richmenu: ["message", "keyword", "uri", "postback", "product", "richmenuswitch"],
  flex: ["message", "keyword", "uri", "postback", "imagemap", "datetimepicker", "camera", "cameraRoll", "location"],
  welcome: ["message", "imagemap", "flex", "image", "uri", "postback"],
  default: ["message", "uri", "postback"],
};

/**
 * 查詢當前頁面支援的訊息類型。
 *
 * @param {string} builder builder 代號
 * @returns {Array<string>} 支援的類型
 */
export function getSupportedMsgTypes(builder) {
  return supportMap[builder] || [];
}
