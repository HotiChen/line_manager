/**
 * 圖片儲存（FEAT-012）—— Flex 與圖文訊息的圖片放在 LM 自己的 R2。
 *
 * 之前這些圖是前端直接 POST 到 repo 外的 `uploadimage2wordpress` worker，寫進 WordPress 媒體庫：
 * 那支沒有任何認證（SEC-008），而且圖片的真實位置在 WordPress —— 那邊刪檔或改網址，
 * 已經發出去的 LINE 訊息就會破圖。
 *
 * 這裡的兩條路徑刻意分開：
 *   POST /media/upload   需要認證（index.js 的 requiresAuthentication 擋在前面）
 *   GET  /media/f/<key>  公開，LINE 要抓得到；只讀，不接受任何寫入
 *
 * 不信任前端：檔名由伺服器產生、型別看檔頭（不看副檔名也不看 Content-Type）、大小在解碼後才算。
 *
 * imagemap 的 `baseUrl/<尺寸>`（LINE 會去抓 `/1040`、`/700`…）由同一支處理，
 * 所以不再需要 `pinti-line-imagemap-url-redirect` 那支外部 worker。
 * 註：我們不做真的縮圖，各尺寸回同一張原圖 —— LINE 只要求那些網址拿得到圖。
 */

import { jsonResponse } from "../lib/utils.js";
import { normalizeMount } from "../lib/mount.js";

/** 解碼後的大小上限（LINE 的圖片訊息上限是 10MB，這裡抓一半還有餘裕） */
export const MEDIA_MAX_BYTES = 5 * 1024 * 1024;

/** LINE 的 imagemap 會去抓這幾個尺寸 */
const IMAGEMAP_SIZES = new Set(["240", "300", "460", "700", "1040"]);

/** 只收這兩種：LINE 的 imagemap 與 Flex 圖片都只吃 JPEG／PNG */
const JPEG = "image/jpeg";
const PNG = "image/png";

const BOT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const KEY_RE = /^[A-Za-z0-9_-]{1,64}\/[a-f0-9]{32}\.(jpg|png)$/;

/**
 * 看檔頭判斷型別，認不得就回 null（不看副檔名，也不看前端給的 Content-Type）。
 *
 * @param {Uint8Array} bytes 圖片位元組
 * @returns {{contentType: string, ext: string}|null} 型別資訊
 */
function sniffImageType(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { contentType: JPEG, ext: "jpg" };
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { contentType: PNG, ext: "png" };
  }
  return null;
}

/**
 * base64 → 位元組；不合法回 null。
 *
 * @param {unknown} raw base64 字串（允許 data URL 前綴）
 * @returns {Uint8Array|null} 位元組
 */
function decodeBase64(raw) {
  if (typeof raw !== "string" || raw === "") return null;
  const cleaned = raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw;
  if (!/^[A-Za-z0-9+/\r\n]*={0,2}$/.test(cleaned) || cleaned.trim() === "") return null;
  try {
    const binary = atob(cleaned.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** 32 個 hex 字元的隨機檔名（CSPRNG） */
function randomName() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * 組出給 LINE 用的絕對網址（含掛載前綴）。
 *
 * @param {Request} request 原始請求
 * @param {object} env 環境
 * @param {string} key R2 的 key
 * @returns {string} 絕對網址
 */
function publicUrlFor(request, env, key) {
  const mount = normalizeMount(env.MOUNT_PATH);
  return `${new URL(request.url).origin}${mount}/media/f/${key}`;
}

/**
 * 上傳：需要認證（由 index.js 擋），botId 來自 X-Bot-Id。
 *
 * @param {Request} request 請求
 * @param {object} env 環境
 * @returns {Promise<Response>} 回應
 */
async function handleUpload(request, env) {
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405, request, env);
  if (!env.MEDIA_BUCKET) return jsonResponse({ error: "Media storage is not configured" }, 503, request, env);

  const botId = request.headers.get("X-Bot-Id");
  if (typeof botId !== "string" || !BOT_ID_RE.test(botId)) {
    return jsonResponse({ error: "X-Bot-Id is required" }, 400, request, env);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Body must be JSON" }, 400, request, env);
  }

  const bytes = decodeBase64(body && body.base64);
  if (!bytes || bytes.length === 0) return jsonResponse({ error: "base64 is required" }, 400, request, env);
  // 大小在解碼之後才算：base64 比原始資料大約 1/3，用字串長度判斷會放行過大的檔案
  if (bytes.length > MEDIA_MAX_BYTES) {
    return jsonResponse({ error: `Image must be at most ${MEDIA_MAX_BYTES} bytes` }, 413, request, env);
  }

  const kind = sniffImageType(bytes);
  if (!kind) return jsonResponse({ error: "Only JPEG and PNG are accepted" }, 415, request, env);

  const key = `${botId}/${randomName()}.${kind.ext}`;
  await env.MEDIA_BUCKET.put(key, bytes, {
    httpMetadata: { contentType: kind.contentType, cacheControl: "public, max-age=31536000, immutable" },
    customMetadata: { botId },
  });

  return jsonResponse({ url: publicUrlFor(request, env, key) }, 200, request, env);
}

/**
 * 公開讀取：LINE 要抓得到，所以不帶認證；只允許讀。
 *
 * @param {Request} request 請求
 * @param {object} env 環境
 * @param {string} rest `/media/f/` 之後的路徑
 * @returns {Promise<Response>} 回應
 */
async function handleRead(request, env, rest) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse({ error: "Method not allowed" }, 405, request, env);
  }
  if (!env.MEDIA_BUCKET) return jsonResponse({ error: "Media storage is not configured" }, 503, request, env);

  // `<botId>/<name>.<ext>` 或 imagemap 的 `<botId>/<name>.<ext>/<尺寸>`
  const parts = rest.split("/");
  let key = rest;
  if (parts.length === 3) {
    if (!IMAGEMAP_SIZES.has(parts[2])) return new Response("Not Found", { status: 404 });
    key = `${parts[0]}/${parts[1]}`;
  } else if (parts.length !== 2) {
    return new Response("Not Found", { status: 404 });
  }
  // key 的形狀自己就擋掉 `..` 與任何奇怪字元
  if (!KEY_RE.test(key)) return new Response("Not Found", { status: 404 });

  const object = await env.MEDIA_BUCKET.get(key);
  if (!object) return new Response("Not Found", { status: 404 });

  const contentType = (object.httpMetadata && object.httpMetadata.contentType)
    || (key.endsWith(".png") ? PNG : JPEG);
  const headers = {
    "Content-Type": contentType,
    // 不可變：key 是隨機的，內容不會被覆寫
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  };
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(await object.arrayBuffer(), { status: 200, headers });
}

/**
 * `/media/*` 的分派。
 *
 * @param {Request} request 請求
 * @param {object} env 環境
 * @param {string|null} userId 已認證的使用者（公開讀取時為 null）
 * @param {string} pathname 去掉掛載前綴的路徑
 * @returns {Promise<Response>} 回應
 */
export async function route(request, env, userId, pathname) {
  if (pathname === "/media/upload") return handleUpload(request, env);
  if (pathname.startsWith("/media/f/")) return handleRead(request, env, pathname.slice("/media/f/".length));
  return new Response("Not Found", { status: 404 });
}
