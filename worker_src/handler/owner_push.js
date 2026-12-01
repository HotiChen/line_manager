/**
 * 後台「接收通知的 LINE」（LM-5D，lib/owner_push.js）
 *
 *   GET    /team/owner-notify        → { configured, set_at, pending_until }
 *   POST   /team/owner-notify/code   → { code, expires_at }   產生一次性碼（取代舊碼）
 *   DELETE /team/owner-notify        → { configured: false }  取消收件人與等待中的碼
 *
 * 只有這個官方帳號的 owner 本人能用（withPermission 'owner'；產生碼時再對一次 bot:{botId}:owner）。
 * 回應不含任何 LINE userId。
 */
import { jsonResponse } from "../lib/utils.js";
import { withPermission } from "../middleware/permission.js";
import { issueOwnerPushCode, ownerPushStatus, clearOwnerPush } from "../lib/owner_push.js";

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const statusView = (s) => ({ configured: s.configured, set_at: iso(s.setAt), pending_until: iso(s.pendingUntil) });

async function handleStatus(request, env, userId, botId) {
    return jsonResponse(statusView(await ownerPushStatus(env, botId)), 200, request, env);
}

async function handleIssue(request, env, userId, botId) {
    const r = await issueOwnerPushCode(env, botId, userId);
    if (!r) return jsonResponse({ error: "只有官方帳號的擁有者可以設定接收通知的 LINE" }, 403, request, env);
    return jsonResponse({ code: r.code, expires_at: iso(r.expiresAt) }, 200, request, env);
}

async function handleClear(request, env, userId, botId) {
    await clearOwnerPush(env, botId);
    return jsonResponse({ configured: false, set_at: null, pending_until: null }, 200, request, env);
}

const status = withPermission(handleStatus, "owner");
const issue = withPermission(handleIssue, "owner");
const clear = withPermission(handleClear, "owner");

export function route(request, env, userId, pathname) {
    if (pathname === "/team/owner-notify" && request.method === "GET") return status(request, env, userId);
    if (pathname === "/team/owner-notify" && request.method === "DELETE") return clear(request, env, userId);
    if (pathname === "/team/owner-notify/code" && request.method === "POST") return issue(request, env, userId);
    return jsonResponse({ error: "Not Found" }, 404, request, env);
}
