// 歡迎訊息（加好友時送出）：webhook 讀 store 'welcome'（lib/event_handler.js handleFollowEvent）
import { jsonResponse } from "../lib/utils.js";
import { openBotStore } from "../lib/bot_store.js";
import { repliesProblem } from "../lib/reply_rules.js";

function normalize(raw) {
  const w = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: w.enabled === true,
    replies: Array.isArray(w.replies) ? w.replies : [],
    quickReplyId: typeof w.quickReplyId === 'string' && w.quickReplyId ? w.quickReplyId : null,
  };
}

export async function handleGetWelcome(env, userId) {
  const store = await openBotStore(env, userId);
  return jsonResponse({ success: true, data: normalize(await store.getOr('welcome', null)) });
}

export async function handleSaveWelcome(request, env, userId) {
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ success: false, error: '格式錯誤' }, 400); }
  const data = normalize(body);
  const problem = repliesProblem(data.replies, { min: data.enabled ? 1 : 0 });
  if (problem) return jsonResponse({ success: false, error: problem }, 400);
  const store = await openBotStore(env, userId);
  await store.put('welcome', data);
  return jsonResponse({ success: true, data });
}

export function route(request, env, userId, pathname) {
  if (pathname === '/welcome/get') return handleGetWelcome(env, userId);
  if (pathname === '/welcome/save' && request.method === 'POST') return handleSaveWelcome(request, env, userId);
  return jsonResponse({ success: false, error: '無效的 welcome 路由' }, 404);
}
