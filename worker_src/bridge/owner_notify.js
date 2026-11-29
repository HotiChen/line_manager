/**
 * 通知攝影師端點（LM-5B）。設計見 docs/integration/lm-5b-plan.md。
 *
 *   POST /bridge/v1/notify-owner   連結金鑰（owner:notify）  { title, body, action? } → 200 {status:"sent", sent_at}
 *
 * 產品通知「這條連結所屬 OA 的 owner」（客人要找你、選片完成……）。收件人由 LM 決定，產品拿不到也不能指定；
 * owner 的 LINE userId 只在 handler 內存活，不進回應、audit、log。
 *
 * 安全性質：
 *   - 認證一律 withLink(…, "owner:notify")；系統金鑰是 INVALID_KEY，無 scope 是 SCOPE_DENIED，撤銷連結是 LINK_REVOKED
 *   - 收件人必須是「經該 OA webhook 互動過」的 owner（lm_service.getOwnerPushTarget）；否則 409 OWNER_NOT_REACHABLE，不推
 *   - 內容走 validateContent（無連結、無控制字元）＋ checkActionUrl（產品登記網域）；外觀同客人通知的固定 Flex
 *   - 預算（D1 原子計數）：每連結每小時 10 則（RATE_LIMITED）、每日 50 則（BRIDGE_OWNER_DAILY_CAP，正整數；QUOTA_EXCEEDED）；
 *     驗證不通過、收件人不可達、網址不合的請求把名額還回去；被擋的請求不打 LINE
 *   - 沒有冪等紀錄（至少一次）：有帶 Idempotency-Key 時衍生成 LINE 的 X-Line-Retry-Key（24 小時內 LINE 不重複投遞）
 *   - audit（owner_notified／owner_notify_failed）detail 只有 product_id、link_id、error_code、status
 *   - 缺 BRIDGE_DB 或查詢失敗 → 503 INTERNAL bridge_not_configured（fail-closed）
 */
import { getBotAccessToken, getOwnerPushTarget } from "../lm_service.js";
import { pushMessage, LineApiError } from "../lib/line_api.js";
import { bridgeError } from "./errors.js";
import { withLink } from "./auth.js";
import { json, rateLimited, isoOrNull } from "./links.js";
import { NOTIFY_OWNER_PATH } from "./routes.js";
import { retryKeyFor } from "./retry_key.js";
import { checkQuota, recordUsage, markExhausted } from "./quota.js";
import { checkActionUrl, validateContent, buildFlexMessage } from "./content.js";
import { BridgeDbError, getProduct, writeAudit, takeToken, giveBackTokens } from "./db.js";

export const OWNER_HOURLY_LIMIT = { limit: 10, windowSec: 3600 };
export const DEFAULT_OWNER_DAILY_CAP = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_CHARS = 5_000;
const MAX_IDEM_KEY_LENGTH = 128;

const unavailable = () => bridgeError("INTERNAL", "bridge_not_configured", { status: 503 });
const invalidRequest = (message) => bridgeError("INVALID_REQUEST", message);
const notReachable = (message = "Owner cannot receive messages from this account") => bridgeError("OWNER_NOT_REACHABLE", message);

/** BRIDGE_OWNER_DAILY_CAP：正整數（≤ 1e9）才採用，其餘一律用預設 */
export function ownerDailyCapFor(env) {
  const raw = env && env.BRIDGE_OWNER_DAILY_CAP;
  const text = typeof raw === "number" ? String(raw) : raw;
  if (typeof text !== "string" || !/^[1-9][0-9]{0,8}$/.test(text.trim())) return DEFAULT_OWNER_DAILY_CAP;
  return Number(text.trim());
}

async function giveBackQuietly(env, tokens) {
  try {
    await giveBackTokens(env, tokens);
  } catch (err) {
    console.error("[OwnerNotify] budget refund failed:", err && err.message);
  }
}

async function takeBudget(env, linkId) {
  const now = Date.now();
  const plan = [
    { key: `ownernotify:hour:${linkId}`, windowMs: OWNER_HOURLY_LIMIT.windowSec * 1000, cap: OWNER_HOURLY_LIMIT.limit, daily: false },
    { key: `ownernotify:day:${linkId}`, windowMs: DAY_MS, cap: ownerDailyCapFor(env), daily: true },
  ];
  const tokens = [];
  try {
    for (const step of plan) {
      const t = await takeToken(env, { key: step.key, windowMs: step.windowMs, cap: step.cap, now });
      if (!t.allowed) {
        await giveBackQuietly(env, tokens);
        return {
          denied: step.daily
            ? bridgeError("QUOTA_EXCEEDED", "Daily owner notification budget for this link is exhausted")
            : rateLimited(t.resetAt),
        };
      }
      tokens.push({ key: step.key, window: t.window });
    }
  } catch (err) {
    await giveBackQuietly(env, tokens);
    throw err;
  }
  return { tokens };
}

async function readBody(request) {
  let text;
  try {
    text = await request.text();
  } catch {
    return { invalid: true };
  }
  if (text.length > MAX_BODY_CHARS) return { tooLarge: true };
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { invalid: true };
  }
}

/** 稽核是盡力而為：不可讓它改變回應。只放白名單欄位（沒有 userId、標題、內文、網址） */
async function audit(env, principal, { code, status }) {
  try {
    await writeAudit(env, {
      actorType: "service_key", actorId: principal.linkId, botId: principal.botId,
      action: code === undefined ? "owner_notified" : "owner_notify_failed",
      result: code === undefined ? "ok" : "failed",
      detail: { product_id: principal.productId, link_id: principal.linkId, error_code: code, status },
    });
  } catch (err) {
    console.error("[OwnerNotify] audit failed:", err && err.message);
  }
}

async function handleNotify(request, env, principal) {
  const read = await readBody(request);
  if (read.tooLarge) return bridgeError("INVALID_REQUEST", "Request body too large", { status: 413 });
  if (read.invalid) return invalidRequest("Invalid JSON body");
  const parsed = validateContent(read.body);
  if (parsed.error) return invalidRequest(parsed.error);
  const content = parsed.value;

  const idemKey = request.headers.get("Idempotency-Key");
  if (idemKey !== null && (idemKey === "" || idemKey.length > MAX_IDEM_KEY_LENGTH)) {
    return invalidRequest(`Idempotency-Key must be 1-${MAX_IDEM_KEY_LENGTH} characters`);
  }

  if (content.action) {
    const product = await getProduct(env, principal.productId);
    const checked = checkActionUrl(content.action.url, product && product.urlDomains);
    if (!checked.ok) {
      await audit(env, principal, { code: "INVALID_URL_DOMAIN", status: 422 });
      return bridgeError("INVALID_URL_DOMAIN", "action.url must be an https URL on a domain registered for this product");
    }
    content.action = { label: content.action.label, url: checked.url };
  }

  const { botId, linkId } = principal;
  const budget = await takeBudget(env, linkId);
  if (budget.denied) return budget.denied;

  // 失敗但「什麼都沒送」的情況把名額還回去
  const fail = async (res, code) => {
    await giveBackQuietly(env, budget.tokens);
    await audit(env, principal, { code, status: res.status });
    return res;
  };

  const ownerId = await getOwnerPushTarget(env, botId);
  if (!ownerId) return fail(notReachable("Owner has not interacted with this account"), "OWNER_NOT_REACHABLE");

  const token = await getBotAccessToken(env, botId);
  if (!token) return fail(unavailable(), "INTERNAL");

  const quota = await checkQuota(env, botId, token, 1);
  if (!quota.allowed) return fail(bridgeError("QUOTA_EXCEEDED", "Monthly message quota exhausted"), "QUOTA_EXCEEDED");

  const retryKey = idemKey ? await retryKeyFor(botId, `owner:${linkId}`, idemKey) : undefined;
  let consumed = 1;
  try {
    await pushMessage(token, ownerId, [buildFlexMessage(content)], { retryKey });
  } catch (err) {
    if (err instanceof LineApiError && err.status === 409) consumed = 0; // retry key 已被接受 = 已送達
    else return fail(...(await mapLineError(err, env, botId)));
  }

  if (consumed > 0) await recordUsage(env, botId, consumed);
  await audit(env, principal, { status: 200 });
  return json({ status: "sent", sent_at: isoOrNull(Date.now()) }, 200);
}

/** @returns {Promise<[Response, string]>} [回應, error_code] */
async function mapLineError(err, env, botId) {
  if (!(err instanceof LineApiError)) {
    console.error("[OwnerNotify] LINE request failed:", err && err.message);
    return [bridgeError("INTERNAL", "LINE is unreachable, retry later", { status: 502, retryable: true }), "INTERNAL"];
  }
  switch (err.status) {
    case 403:
      return [notReachable("Owner has blocked the account"), "OWNER_NOT_REACHABLE"];
    case 429:
      if (/monthly limit/i.test(String(err.body?.message || ""))) {
        await markExhausted(env, botId); // 月額度用盡：標記，讓下次直接擋下
        return [bridgeError("QUOTA_EXCEEDED", "Monthly message quota exhausted"), "QUOTA_EXCEEDED"];
      }
      return [
        bridgeError("RATE_LIMITED", "LINE rate limit, retry later", { headers: { "Retry-After": String(Math.max(1, Math.ceil(err.retryAfter ?? 1))) } }),
        "RATE_LIMITED",
      ];
    case 400:
      return [invalidRequest("LINE rejected the message"), "INVALID_REQUEST"];
    case 401:
      return [unavailable(), "INTERNAL"];
  }
  console.error(`[OwnerNotify] LINE ${err.status}:`, err.message);
  return [bridgeError("INTERNAL", "LINE is unavailable, retry later", { status: 502, retryable: err.status >= 500 }), "INTERNAL"];
}

/**
 * 處理 POST /bridge/v1/notify-owner（pathname 已去掉掛載前綴）。
 *
 * @param {Request} request
 * @param {Object} env
 * @param {string} pathname
 * @returns {Promise<Response>}
 */
export async function route(request, env, pathname) {
  if (pathname !== NOTIFY_OWNER_PATH || request.method !== "POST") return bridgeError("NOT_FOUND", "Not found");
  try {
    return await withLink(handleNotify, "owner:notify")(request, env);
  } catch (err) {
    if (err instanceof BridgeDbError) return unavailable();
    console.error("[OwnerNotify] unhandled:", err && err.message);
    return bridgeError("INTERNAL", "Internal error");
  }
}
