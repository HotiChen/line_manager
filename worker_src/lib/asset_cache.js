/**
 * 靜態資源的快取標頭。
 *
 * 之前後端完全不設 Cache-Control，瀏覽器就自己用啟發式規則決定快取多久 —— 結果是部署完
 * 常常要手動硬重新整理才看得到新版，而且別人的瀏覽器會拿到舊檔更久。`APP_VERSION`（js/main.js）
 * 只管 `pages/*.html`，`helper/*.js`、`js/*.js` 是用靜態 import 載入的，沒有任何版本號。
 *
 * 作法：
 *   - 程式與頁面（.js／.css／.html／SPA 退回的 index.html）：`no-cache`。
 *     不是「不快取」，是「每次都先問伺服器」；沒變就回 304，幾乎不花流量，但部署後一定是新的。
 *   - 圖片與字型：快取一週。這些檔案改動時通常是換檔名，不需要每次問。
 */

const REVALIDATE = "no-cache";
const LONG_LIVED = "public, max-age=604800";

const LONG_LIVED_EXT = new Set([
  "png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "avif",
  "woff", "woff2", "ttf", "otf", "eot",
]);

/**
 * 這個路徑該用哪種 Cache-Control。
 *
 * @param {unknown} pathname 路徑（已去掉掛載前綴）
 * @returns {string} Cache-Control 的值
 */
export function cacheControlFor(pathname) {
  if (typeof pathname !== "string") return REVALIDATE;
  const last = pathname.split("/").pop() || "";
  const dot = last.lastIndexOf(".");
  // 沒有副檔名（SPA 的路由）一律當成 HTML
  if (dot <= 0) return REVALIDATE;
  const ext = last.slice(dot + 1).toLowerCase();
  return LONG_LIVED_EXT.has(ext) ? LONG_LIVED : REVALIDATE;
}

/**
 * 幫靜態資源的回應補上 Cache-Control（已經有的就不動，讓呼叫端能覆寫）。
 *
 * @param {Response} response 原始回應
 * @param {string} pathname 路徑
 * @returns {Response} 加了標頭的回應
 */
export function withAssetCacheHeaders(response, pathname) {
  if (!response || response.headers.has("Cache-Control")) return response;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", cacheControlFor(pathname));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
