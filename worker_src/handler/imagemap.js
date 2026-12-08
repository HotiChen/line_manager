// 圖文訊息（Imagemap）：以 baseUrl 認一筆

import { jsonResponse } from "../lib/utils.js";
import { openBotStore } from "../lib/bot_store.js";
import { saveOne, removeOne, carryRevs } from "../lib/item_store.js";
import { findUsages } from "../lib/content_usage.js";

const keyOf = (item) => item.baseUrl;

async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

/** POST /imagemap/save —— 舊的整份覆寫（Flow Designer 寫回在用）；改過的那筆 rev 往上 */
export async function handleSaveImagemapData(request, env, userId) {
  const body = await readJson(request);
  const imagemaps = body && body.imagemaps;
  if (!Array.isArray(imagemaps)) return jsonResponse({ error: "Invalid imagemap data" }, 400);

  const store = await openBotStore(env, userId);
  const before = await store.getOr('imagemaps', []);
  await store.put('imagemaps', carryRevs(Array.isArray(before) ? before : [], imagemaps, keyOf));
  return jsonResponse({ success: true, message: `已儲存 ${imagemaps.length} 筆 ImageMap` });
}

export async function handleListImagemaps(env, userId) {
  try {
    const store = await openBotStore(env, userId);
    return jsonResponse({ success: true, imagemaps: await store.getOr('imagemaps', []) });
  } catch (err) {
    console.error("[handleListImagemaps] ❌", err);
    return jsonResponse({ error: err.message }, 500);
  }
}

function badImagemap(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return '缺少 item';
  if (typeof item.baseUrl !== 'string' || !/^https:\/\//.test(item.baseUrl)) return '圖片要先上傳（baseUrl 要是 https 網址）';
  if (!Array.isArray(item.actions)) return 'actions 要是陣列';
  if (JSON.stringify(item).length > 256 * 1024) return '圖文訊息太大';
  return null;
}

/** POST /imagemap/save-one { item, baseRev } */
export async function handleSaveOneImagemap(request, env, userId) {
  const body = await readJson(request);
  const item = body && body.item;
  const problem = badImagemap(item);
  if (problem) return jsonResponse({ success: false, error: problem }, 400);
  const baseRev = body.baseRev ?? null;
  if (baseRev !== null && !Number.isInteger(baseRev)) return jsonResponse({ success: false, error: 'baseRev 格式錯誤' }, 400);

  const store = await openBotStore(env, userId);
  const list = await store.getOr('imagemaps', []);
  const r = saveOne(Array.isArray(list) ? list : [], item, baseRev, keyOf);
  if (r.status === 'conflict') return jsonResponse({ success: false, error: 'conflict', current: r.current }, 409);
  if (r.status === 'gone') return jsonResponse({ success: false, error: 'gone' }, 409);
  await store.put('imagemaps', r.list);
  return jsonResponse({ success: true, item: r.item });
}

/** POST /imagemap/delete { baseUrl, baseRev, force } */
export async function handleDeleteOneImagemap(request, env, userId) {
  const body = await readJson(request);
  const baseUrl = body && body.baseUrl;
  if (typeof baseUrl !== 'string' || !baseUrl) return jsonResponse({ success: false, error: '缺少 baseUrl' }, 400);
  const baseRev = Number.isInteger(body.baseRev) ? body.baseRev : 0;

  const store = await openBotStore(env, userId);
  const list = await store.getOr('imagemaps', []);
  const r = removeOne(Array.isArray(list) ? list : [], baseUrl, baseRev, keyOf);
  if (r.status === 'gone') return jsonResponse({ success: true, alreadyGone: true });
  if (r.status === 'conflict') return jsonResponse({ success: false, error: 'conflict', current: r.current }, 409);
  if (body.force !== true) {
    const usedBy = await findUsages(env, userId, { kind: 'imagemap', id: baseUrl });
    if (usedBy.length) return jsonResponse({ success: false, error: 'in_use', usedBy }, 409);
  }
  await store.put('imagemaps', r.list);
  return jsonResponse({ success: true });
}

/** GET /imagemap/usage?baseUrl= */
export async function handleImagemapUsage(request, env, userId) {
  const baseUrl = new URL(request.url).searchParams.get('baseUrl');
  if (!baseUrl) return jsonResponse({ success: false, error: '缺少 baseUrl' }, 400);
  return jsonResponse({ success: true, usedBy: await findUsages(env, userId, { kind: 'imagemap', id: baseUrl }) });
}

export function route(request, env, userId, pathname) {
  if (pathname === "/imagemap/save") return handleSaveImagemapData(request, env, userId);
  if (pathname === "/imagemap/list") return handleListImagemaps(env, userId);
  if (pathname === "/imagemap/save-one" && request.method === 'POST') return handleSaveOneImagemap(request, env, userId);
  if (pathname === "/imagemap/delete" && request.method === 'POST') return handleDeleteOneImagemap(request, env, userId);
  if (pathname === "/imagemap/usage") return handleImagemapUsage(request, env, userId);
  return jsonResponse({ success: false, error: "Invalid imagemap route" }, 404);
}
