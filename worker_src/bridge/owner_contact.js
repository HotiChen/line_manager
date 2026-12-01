/**
 * LM-5C：Rich Menu「聯絡攝影師」（`lm:contact`）的通知側。
 *
 * 這是 **LM 自己的功能**，產品（IP）完全不參與：要直接打開「和這位客人」的聊天室需要客人的
 * LINE userId，只有 LM 有。所以它**不是對外契約的一部分**，`bridge-v1.yaml` 不動，
 * 也**不受 `BRIDGE_ENABLED` 影響**（沒綁定產品的好友按下去一樣有效），而且不碰 D1。
 *
 * 放在 `bridge/` 只為了共用 LM-5B 已經做好的三件事，不是因為它屬於 Bridge：
 *   - 收件人：`lm_service.getOwnerPushTarget`（owner 必須是「經這個官方帳號 webhook 互動過」的會員）
 *   - 訊息外觀：`content.js` 的固定 Flex 範本與 `checkActionUrl` 網址白名單
 *   - LINE 月額度對帳：`quota.js`
 * （`bridge/` 不得 import LM 內部模組，所以顯示名稱由呼叫端用 `resolveDisplayName` 回呼提供。）
 *
 * 安全性質：
 *   - 「開啟聊天」連結裡有客人的 LINE userId。它**只**出現在推給攝影師本人的那則 LINE 訊息裡，
 *     不進任何 API 回應、稽核或 log（`tests/unit/test_owner_contact.mjs` 擋著）。
 *   - 連結由 LM 自己組，botId／userId 必須是 `[A-Za-z0-9_-]{2,64}`，組好之後再過一次
 *     `checkActionUrl(…, CHAT_CONSOLE_DOMAINS)`：兩道關卡都過不了就不附按鈕（或整則不送）。
 *   - 顯示名稱來自客人，會被 `sanitizeDisplayName` 洗掉網址與控制字元再進內文。
 *   - 節流兩層（KV fixed-window，`middleware/rate_limiter.js` 的 `checkBucket`）：
 *     同一人 30 分鐘 1 則；每個官方帳號每小時 3 則、每天 10 則。節流只擋「通知攝影師」，
 *     客人的回覆由呼叫端無條件送出。
 *   - 月額度保留 `PRODUCT_QUOTA_RESERVE` 則給產品的 `notify-owner`（選片完成等），
 *     剩餘不足時寧可不通知攝影師，也不要擠掉產品的通知。
 *   - 任何失敗（沒有 owner、未加好友、封鎖、額度用完、LINE 不通）只回 outcome 並記原因碼，
 *     絕不丟錯 —— webhook 不可以因為通知失敗而噴錯。
 */
import { getOwnerPushTarget } from "../lm_service.js";
import { pushMessage } from "../lib/line_api.js";
import { BotKeys } from "../lib/kv_schema.js";
import { checkBucket } from "../middleware/rate_limiter.js";
import { buildFlexMessage, checkActionUrl, validateContent } from "./content.js";
import { checkQuota, recordUsage } from "./quota.js";

/** 固定文案。規格（IP 2026-12-01 來信）寫死，不讓產品或後台改。 */
export const CONTACT_TEXT = Object.freeze({
  customerTitle: "聯絡攝影師",
  // 不寫「已通知攝影師」：LM 無法保證推播送到（未加好友、封鎖、額度用完都可能失敗）
  customerBody: "收到！請直接在這個聊天室留言，攝影師看到會盡快回覆你。",
  ownerTitle: "客人想聯絡你",
  ownerButton: "開啟聊天",
  fallbackName: "這位客人",
});

/** LM 內部的按鈕網址白名單（LINE 官方帳號管理後台的聊天室）。產品登記的 url_domains 與這裡無關。 */
export const CHAT_CONSOLE_DOMAINS = Object.freeze(["chat.line.biz"]);

/** 同一位客人：30 分鐘 1 則通知（他自己的回覆照常每次都收到） */
export const PER_USER_LIMIT = Object.freeze({ limit: 1, windowSec: 30 * 60 });
/**
 * 每個官方帳號每小時 3 則。
 *
 * 為什麼是 3：這是「要人看一眼」的通知，不是資料同步 —— 一小時 3 次已經超過攝影師能即時處理的量。
 * 陌生人連按時，同一人 30 分鐘 1 則已經擋掉大半，這層是擋「多人同時亂按」。
 */
export const PER_BOT_HOUR_LIMIT = Object.freeze({ limit: 3, windowSec: 3600 });
/**
 * 每個官方帳號每天 10 則。
 *
 * 為什麼是 10：免費方案每月 200 則推播要和產品的通知（IP 的選片完成／確認／修改）共用。
 * 正常使用一天 0–2 則；10 則是「異常」的界線，超過就先別再花額度。真正的硬界線是下面的
 * PRODUCT_QUOTA_RESERVE 與 LINE 自己的月額度。
 */
export const PER_BOT_DAY_LIMIT = Object.freeze({ limit: 10, windowSec: 24 * 3600 });

/**
 * 月額度要留給產品的則數。
 *
 * IP 的 `notify-owner`（選片完成、客人確認、客人要求修改）是有業務意義的通知，
 * 優先度高於「客人按了聯絡攝影師」。剩餘額度不足 1 + 這個數字時，就不送聯絡通知。
 */
export const PRODUCT_QUOTA_RESERVE = 20;

/** botId／userId 允許的字元：放進網址路徑不需要編碼，也不可能鑽出路徑 */
const ID_RE = /^[A-Za-z0-9_-]{2,64}$/;
const MAX_NAME_CHARS = 40;
// C0/C1 control chars. U+2028/U+2029 need not be listed: the \s+ collapse below removes them (JS \s matches line separators)
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/g;

/**
 * 「開啟聊天」的網址：LINE 官方帳號管理後台裡「這位客人」的聊天室。
 *
 * 形式 `https://chat.line.biz/<botId>/chat/<userId>`，botId 就是 webhook 的 `destination`
 * （LM 到處用的那個 botId）。**實機行為（手機點了開 App 還是網頁）尚未驗證**，見
 * `docs/integration/ops-checklist-ip.md`。
 *
 * @param {unknown} botId
 * @param {unknown} lineUserId
 * @returns {string|null} 任一個 id 形狀不對、或組出的網址不在白名單內就回 null
 */
export function buildOwnerChatUrl(botId, lineUserId) {
  if (typeof botId !== "string" || typeof lineUserId !== "string") return null;
  if (!ID_RE.test(botId) || !ID_RE.test(lineUserId)) return null;
  const checked = checkActionUrl(`https://${CHAT_CONSOLE_DOMAINS[0]}/${botId}/chat/${lineUserId}`, CHAT_CONSOLE_DOMAINS);
  return checked.ok ? checked.url : null;
}

/**
 * 客人的顯示名稱 → 可以安全放進內文的字串。
 * 去掉控制字元與 `http(s)://`（`validateContent` 會因為它們退回），截到 40 字元；空的用通用稱呼。
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function sanitizeDisplayName(raw) {
  if (typeof raw !== "string") return CONTACT_TEXT.fallbackName;
  const cleaned = raw
    .replace(CONTROL_RE, " ")
    .replace(/https?:\/\//gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return CONTACT_TEXT.fallbackName;
  const chars = [...cleaned];
  return chars.length > MAX_NAME_CHARS ? chars.slice(0, MAX_NAME_CHARS).join("") : cleaned;
}

/** 客人按下按鈕後收到的那則訊息（標題＋內文，沒有按鈕）。 */
export function buildCustomerReply() {
  return buildFlexMessage({ title: CONTACT_TEXT.customerTitle, body: CONTACT_TEXT.customerBody, action: null });
}

/**
 * 推給攝影師的那則訊息。
 *
 * @param {{displayName: string, chatUrl: string|null}} input chatUrl 為 null 時不附按鈕（通知照送）
 * @returns {object|null} 內容驗證不過、或 chatUrl 不在白名單內時回 null（呼叫端不送）
 */
export function buildOwnerNotice({ displayName, chatUrl }) {
  const content = {
    title: CONTACT_TEXT.ownerTitle,
    body: `${sanitizeDisplayName(displayName)} 在 LINE 按了「聯絡攝影師」，請回覆他。`,
  };
  if (chatUrl !== null && chatUrl !== undefined) {
    const checked = checkActionUrl(chatUrl, CHAT_CONSOLE_DOMAINS);
    if (!checked.ok) return null;
    content.action = { label: CONTACT_TEXT.ownerButton, url: checked.url };
  }
  const parsed = validateContent(content);
  if (parsed.error) return null;
  return buildFlexMessage(parsed.value);
}

/** 原因碼只記這些穩定字串，絕不記 userId、顯示名稱或聊天室連結 */
function note(outcome, detail) {
  console.warn(`[OwnerContact] ${outcome}${detail ? `: ${detail}` : ""}`);
  return { outcome };
}

/**
 * 節流：同一人 → 官方帳號每小時 → 官方帳號每天。
 *
 * 順序是故意的：同一人被擋下時不吃掉官方帳號的名額，所以一個人連按不會排擠別人。
 * 每小時放行、每天擋下時那一個小時名額已經被記走（KV 沒有原子回收）—— 偏保守，可接受。
 *
 * @returns {Promise<{allowed: true} | {allowed: false, outcome: string}>}
 */
async function takeThrottle(env, botId, lineUserId) {
  const user = await checkBucket(env, (w) => BotKeys.contactUserThrottle(botId, lineUserId, w), PER_USER_LIMIT);
  if (!user.allowed) return { allowed: false, outcome: "throttled_user" };

  for (const [scope, limit] of [["hour", PER_BOT_HOUR_LIMIT], ["day", PER_BOT_DAY_LIMIT]]) {
    const bucket = await checkBucket(env, (w) => BotKeys.contactBotThrottle(botId, scope, w), limit);
    if (!bucket.allowed) return { allowed: false, outcome: "throttled_bot" };
  }
  return { allowed: true };
}

/**
 * 通知攝影師「客人想聯絡你」。**永不丟錯**，也不改變客人那側的回覆。
 *
 * @param {Object} env
 * @param {Object} args
 * @param {string} args.botId webhook 的 destination
 * @param {string} args.lineUserId 按下按鈕的客人
 * @param {string} args.accessToken 該官方帳號的 LINE token（呼叫端已經有了）
 * @param {() => Promise<string|null>} [args.resolveDisplayName] 只在真的要送時才會被呼叫（節流擋下時不查 LINE）
 * @returns {Promise<{outcome: "sent"|"throttled_user"|"throttled_bot"|"owner_not_reachable"|"no_token"|"quota_reserved"|"content_rejected"|"push_failed"}>}
 */
export async function notifyOwnerOfContact(env, { botId, lineUserId, accessToken, resolveDisplayName }) {
  try {
    if (typeof accessToken !== "string" || accessToken === "") return note("no_token");

    const throttle = await takeThrottle(env, botId, lineUserId);
    if (!throttle.allowed) return note(throttle.outcome);

    const ownerId = await getOwnerPushTarget(env, botId);
    if (!ownerId) return note("owner_not_reachable");

    // 保留額度給產品的通知：要求 1 + RESERVE 則的餘裕，不夠就不送
    const quota = await checkQuota(env, botId, accessToken, 1 + PRODUCT_QUOTA_RESERVE);
    if (!quota.allowed) return note("quota_reserved");

    let displayName = null;
    if (typeof resolveDisplayName === "function") {
      try {
        displayName = await resolveDisplayName();
      } catch {
        displayName = null; // 查不到名字不是不通知的理由
      }
    }

    const message = buildOwnerNotice({ displayName, chatUrl: buildOwnerChatUrl(botId, lineUserId) });
    if (!message) return note("content_rejected");

    await pushMessage(accessToken, ownerId, [message]);
    await recordUsage(env, botId, 1);
    return { outcome: "sent" };
  } catch (err) {
    // err.message 可能含 LINE 的回應，但不含 userId；仍只記固定前綴 + message
    return note("push_failed", err && err.message);
  }
}
