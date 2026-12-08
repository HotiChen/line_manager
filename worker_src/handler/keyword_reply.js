import { jsonResponse } from "../lib/utils.js";
import { openBotStore } from "../lib/bot_store.js";
import { ensureTagExists } from "../lib/tag_system.js";
import { repliesProblem } from "../lib/reply_rules.js";

// 儲存一組 keyword + replies
export async function handleSaveKeywordReply(request, env, userId) {
  const { keyword, replies, quickReplyId, addTags, removeTags, buttonOnly } = await request.json();

  if (!keyword || !Array.isArray(replies)) {
    console.warn("❌ [Save] 缺少必要欄位");
    return jsonResponse({ success: false, error: "缺少必要欄位" }, 400);
  }
  const problem = repliesProblem(replies);
  if (problem) return jsonResponse({ success: false, error: problem }, 400);

  const store = await openBotStore(env, userId);
  const existing = await store.getOr('keywords', []);

  // 建立新的 keyword 物件，包含所有欄位
  const keywordData = {
    keyword,
    replies,
    addTags: Array.isArray(addTags) ? addTags : [],
    removeTags: Array.isArray(removeTags) ? removeTags : []
  };

  if (quickReplyId) {
    keywordData.quickReplyId = quickReplyId;
  }

  // 只限按鈕（客人打字不觸發）：沒帶就保留原本的設定，關鍵字頁改內容時不會把它弄丟
  const before = existing.find(item => item.keyword === keyword);
  const isButtonOnly = typeof buttonOnly === 'boolean' ? buttonOnly : !!(before && before.buttonOnly === true);
  if (isButtonOnly) keywordData.buttonOnly = true;

  // 🆕 立即註冊所有標籤到全域清單（讓管理員可立即在「標籤管理」與「分眾選單」使用）
  const allTags = [...(keywordData.addTags || []), ...(keywordData.removeTags || [])];
  const registeredTags = [];

  for (const tag of allTags) {
    if (tag && tag.trim()) {
      const trimmedTag = tag.trim();
      await ensureTagExists(store, trimmedTag);
      registeredTags.push(trimmedTag);
    }
  }

  const index = existing.findIndex(item => item.keyword === keyword);
  if (index >= 0) {
    existing[index] = keywordData;
  } else {
    existing.push(keywordData);
  }

  await store.put('keywords', existing);

  // 🆕 回傳更詳細的資訊
  return jsonResponse({
    success: true,
    newTagsRegistered: registeredTags.length > 0 ? registeredTags : null
  });
}

/**
 * POST /keyword/import  { items: [{ keyword, replies: [{type:'text', text}], addTags? }] }
 *
 * CSV 匯入（helper/keyword_csv.js 在前端整理好）。一律新增、不覆蓋：已有的關鍵字跳過。
 * 只收文字回覆；任何一筆不合格就整批拒絕，一筆都不寫（避免匯一半）。
 */
const IMPORT_MAX_ITEMS = 500;
const IMPORT_MAX_REPLIES = 5;
const IMPORT_MAX_TEXT = 5000;

function importItemProblem(item) {
  if (!item || typeof item !== 'object') return '格式不對';
  if (typeof item.keyword !== 'string' || item.keyword.trim() === '' || item.keyword.length > 200) return '關鍵字空白或太長';
  if (!Array.isArray(item.replies) || item.replies.length === 0 || item.replies.length > IMPORT_MAX_REPLIES) return `回覆要 1–${IMPORT_MAX_REPLIES} 則`;
  for (const r of item.replies) {
    if (!r || r.type !== 'text' || typeof r.text !== 'string' || r.text.trim() === '' || r.text.length > IMPORT_MAX_TEXT) {
      return `只能匯入文字回覆，每則 ${IMPORT_MAX_TEXT} 字內`;
    }
  }
  if (item.addTags !== undefined && (!Array.isArray(item.addTags) || item.addTags.some(t => typeof t !== 'string'))) return '標籤格式不對';
  return null;
}

export async function handleImportKeywords(request, env, userId) {
  let body;
  try { body = await request.json(); } catch { body = null; }
  const items = body && Array.isArray(body.items) ? body.items : null;
  if (!items || items.length === 0) return jsonResponse({ success: false, error: '沒有要匯入的關鍵字' }, 400);
  if (items.length > IMPORT_MAX_ITEMS) return jsonResponse({ success: false, error: `一次最多 ${IMPORT_MAX_ITEMS} 筆` }, 400);
  for (const [i, item] of items.entries()) {
    const problem = importItemProblem(item);
    if (problem) return jsonResponse({ success: false, error: `第 ${i + 1} 筆：${problem}` }, 400);
  }

  const store = await openBotStore(env, userId);
  const list = await store.getOr('keywords', []);
  const existing = new Set(list.map(k => k && k.keyword));
  const added = [];
  const skipped = [];
  const tags = [];
  for (const item of items) {
    const keyword = item.keyword.trim();
    if (existing.has(keyword)) { skipped.push(keyword); continue; }
    const addTags = (item.addTags || []).map(t => t.trim()).filter(Boolean);
    list.push({
      keyword,
      replies: item.replies.map(r => ({ type: 'text', text: r.text })),
      addTags,
      removeTags: [],
    });
    existing.add(keyword);
    added.push(keyword);
    for (const t of addTags) if (!tags.includes(t)) tags.push(t);
  }

  if (added.length > 0) {
    await store.put('keywords', list);
    for (const t of tags) await ensureTagExists(store, t);
  }
  return jsonResponse({ success: true, added, skipped });
}

// 取得所有 keyword replies
export async function handleListKeywordReplies(env, userId) {
  const store = await openBotStore(env, userId);
  const list = await store.getOr('keywords', []);
  return jsonResponse({ success: true, data: list });
}

// 刪除指定 keyword
export async function handleDeleteKeywordReply(request, env, userId) {
  const { keyword, keywords } = await request.json();

  const keywordsToDelete = [];
  if (keyword) keywordsToDelete.push(keyword);
  if (Array.isArray(keywords)) keywordsToDelete.push(...keywords);

  if (keywordsToDelete.length === 0) {
    console.warn("❌ [Delete] 缺少 keyword 或 keywords");
    return jsonResponse({ success: false, error: "缺少 keyword 或 keywords" }, 400);
  }

  const store = await openBotStore(env, userId);

  // 1️⃣ 刪除 keyword_reply_list
  const list = await store.getOr('keywords', []);

  const updated = list.filter(item => !keywordsToDelete.includes(item.keyword));
  await store.put('keywords', updated);

  // 2️⃣ 同時刪除 keyword_stats 中對應的統計
  const stats = await store.getOr('keywordStats', {});

  let statsModified = false;
  for (const k of keywordsToDelete) {
    if (stats[k]) {
      delete stats[k];
      statsModified = true;
    }
  }
  if (statsModified) {
    await store.put('keywordStats', stats);
  }

  return jsonResponse({ success: true, deleted: keywordsToDelete });
}

// 取得單一 keyword 的統計資料
async function handleKeywordStats(request, env, userId) {
  const { keyword } = await request.json();

  if (!keyword) {
    console.warn("❌ [Stats] 缺少 keyword");
    return jsonResponse({ success: false, error: "缺少 keyword" }, 400);
  }

  const store = await openBotStore(env, userId);
  const stats = await store.getOr('keywordStats', {});
  const stat = stats[keyword] || { total: 0, monthly: {} };

  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastMonthKey = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, '0')}`;

  const thisMonth = stat.monthly?.[currentMonthKey] || 0;
  const lastMonth = stat.monthly?.[lastMonthKey] || 0;

  return jsonResponse({
    success: true,
    stats: {
      total: stat.total || 0,
      thisMonth,
      lastMonth
    }
  });
}

// 路由處理
export function route(request, env, userId, pathname) {

  if (pathname === "/keyword/save") return handleSaveKeywordReply(request, env, userId);
  if (pathname === "/keyword/import" && request.method === "POST") return handleImportKeywords(request, env, userId);
  if (pathname === "/keyword/list") return handleListKeywordReplies(env, userId);
  if (pathname === "/keyword/delete") return handleDeleteKeywordReply(request, env, userId);
  if (pathname === "/keyword/stats") return handleKeywordStats(request, env, userId);

  console.warn("❌ [Route] 找不到路由：", pathname);
  return jsonResponse({ success: false, error: "Invalid keyword route" }, 404);
}