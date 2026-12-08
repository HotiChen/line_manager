import { jsonResponse } from "../lib/utils.js";
import { openBotStore } from "../lib/bot_store.js";
import { saveOne, removeOne, carryRevs } from "../lib/item_store.js";
import { findUsages } from "../lib/content_usage.js";

const keyOf = (item) => item.id;

/** 新的 Flex ID：不含建立者的 LINE userId（lm:flex 以「_<後段>」比對，這個形狀照樣對得上） */
function newFlexId() {
  return `flex_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

/** GET /flex/list */
export async function handleListFlexMessages(env, userId) {
  const store = await openBotStore(env, userId);
  const flexMessages = await store.getOr('flexList', []);
  return jsonResponse({ success: true, flexs: flexMessages });
}

/**
 * POST /flex/sync —— 舊的整份覆寫（保留給還沒改的呼叫端）。
 * 改過的那幾筆 rev 往上，開著的 per-item 編輯器再存就會知道內容被改過。
 */
export async function handleSyncFlexMessages(request, env, userId) {
  const body = await readJson(request);
  const flexs = body && body.flexs;
  if (!Array.isArray(flexs)) {
    return jsonResponse({ error: "資料格式錯誤，'flexs' 必須是一個陣列。" }, 400);
  }
  const processed = flexs.map(item => (item && !item.id ? { ...item, id: newFlexId() } : item));
  const store = await openBotStore(env, userId);
  const before = await store.getOr('flexList', []);
  await store.put('flexList', carryRevs(Array.isArray(before) ? before : [], processed, keyOf));
  return jsonResponse({ success: true, message: `成功同步 ${processed.length} 個 Flex Message。` });
}

function badFlex(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return '缺少 item';
  const c = item.contents;
  if (!c || typeof c !== 'object' || (c.type !== 'bubble' && c.type !== 'carousel')) return 'contents 要是 bubble 或 carousel';
  if (JSON.stringify(item).length > 256 * 1024) return 'Flex 太大';
  return null;
}

/** POST /flex/save { item, baseRev } —— 只存這一筆；baseRev 對不上 409 */
export async function handleSaveOneFlex(request, env, userId) {
  const body = await readJson(request);
  const item = body && body.item;
  const problem = badFlex(item);
  if (problem) return jsonResponse({ success: false, error: problem }, 400);
  const baseRev = body.baseRev ?? null;
  if (baseRev !== null && !Number.isInteger(baseRev)) return jsonResponse({ success: false, error: 'baseRev 格式錯誤' }, 400);

  const toSave = { ...item };
  // 新的一律由後端給 id（前端的 local_ 暫時 id 不留）
  if (baseRev === null) toSave.id = newFlexId();
  else if (typeof toSave.id !== 'string' || !toSave.id) return jsonResponse({ success: false, error: '缺少 id' }, 400);

  const store = await openBotStore(env, userId);
  const list = await store.getOr('flexList', []);
  const r = saveOne(Array.isArray(list) ? list : [], toSave, baseRev, keyOf);
  if (r.status === 'conflict') return jsonResponse({ success: false, error: 'conflict', current: r.current }, 409);
  if (r.status === 'gone') return jsonResponse({ success: false, error: 'gone' }, 409);
  await store.put('flexList', r.list);
  return jsonResponse({ success: true, item: r.item });
}

/** POST /flex/delete { id, baseRev, force } —— 有地方在用時沒帶 force 就 409 in_use */
export async function handleDeleteOneFlex(request, env, userId) {
  const body = await readJson(request);
  const id = body && body.id;
  if (typeof id !== 'string' || !id) return jsonResponse({ success: false, error: '缺少 id' }, 400);
  const baseRev = Number.isInteger(body.baseRev) ? body.baseRev : 0;

  const store = await openBotStore(env, userId);
  const list = await store.getOr('flexList', []);
  const r = removeOne(Array.isArray(list) ? list : [], id, baseRev, keyOf);
  if (r.status === 'gone') return jsonResponse({ success: true, alreadyGone: true });
  if (r.status === 'conflict') return jsonResponse({ success: false, error: 'conflict', current: r.current }, 409);
  if (body.force !== true) {
    const usedBy = await findUsages(env, userId, { kind: 'flex', id });
    if (usedBy.length) return jsonResponse({ success: false, error: 'in_use', usedBy }, 409);
  }
  await store.put('flexList', r.list);
  return jsonResponse({ success: true });
}

/** GET /flex/usage?id= */
export async function handleFlexUsage(request, env, userId) {
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return jsonResponse({ success: false, error: '缺少 id' }, 400);
  return jsonResponse({ success: true, usedBy: await findUsages(env, userId, { kind: 'flex', id }) });
}

export function route(request, env, userId, pathname) {
  if (pathname === "/flex/list") return handleListFlexMessages(env, userId);
  if (pathname === "/flex/sync") return handleSyncFlexMessages(request, env, userId);
  if (pathname === "/flex/save" && request.method === 'POST') return handleSaveOneFlex(request, env, userId);
  if (pathname === "/flex/delete" && request.method === 'POST') return handleDeleteOneFlex(request, env, userId);
  if (pathname === "/flex/usage") return handleFlexUsage(request, env, userId);
  return jsonResponse({ success: false, error: "無效的 flex 路由" }, 404);
}
