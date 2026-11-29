/**
 * Flow Designer 與 LM 現有功能的橋接純邏輯（無 DOM 依賴）。
 *
 * 1. extractKeywordRulesFromFlow：將畫布上「關鍵字 → 回覆節點」編譯為 `/keyword/save` 規則
 * 2. formatFlowActionLabel：結合 LM-4M 產品目錄，辨識 px:ip:* 與 LIFF 身分頁按鈕
 * 3. summarizeSegmentedEntryRules：整理分眾圖文選單入口清單，供畫布檢視與快速放置
 */
import { matchActionToCatalogItem, flattenCatalogItems } from './richmenu_catalog.js';

const MAX_REPLIES_PER_KEYWORD = 5;

function toReplyPayload(node) {
  if (!node || typeof node !== 'object' || !node.data) return null;
  const d = node.data;

  if (node.type === 'message_text') {
    const text = typeof d.text === 'string' ? d.text.trim() : '';
    if (!text) return null;
    return { type: 'text', text };
  }

  if (node.type === 'message_flex') {
    const id = typeof d.flexId === 'string' && d.flexId.trim() !== '' ? d.flexId.trim() : (typeof d.id === 'string' ? d.id.trim() : '');
    const contents = d.contents && typeof d.contents === 'object' ? d.contents : null;
    if (!id && !contents) return null;
    return {
      type: 'flex',
      ...(id ? { id } : {}),
      altText: (typeof d.altText === 'string' && d.altText.trim()) || (typeof d.title === 'string' && d.title.trim()) || 'Flex 訊息',
      ...(contents ? { contents } : {}),
    };
  }

  if (node.type === 'message_imagemap') {
    const baseUrl = typeof d.baseUrl === 'string' ? d.baseUrl.trim() : '';
    if (!baseUrl) return null;
    return {
      type: 'imagemap',
      baseUrl,
      altText: (typeof d.altText === 'string' && d.altText.trim()) || '圖文訊息',
      ...(d.baseSize ? { baseSize: d.baseSize } : {}),
      ...(Array.isArray(d.actions) ? { actions: d.actions } : {}),
    };
  }

  return null;
}

/**
 * 將 Flow Designer 的節點與連線萃取為 LM `/keyword/save` 可發佈的關鍵字規則。
 *
 * @param {Array<object>} nodes 畫布節點
 * @param {Array<object>} edges 畫布連線（source → target）
 * @returns {{rules: Array<object>, skipped: Array<{keyword: string, reason: string}>}}
 */
export function extractKeywordRulesFromFlow(nodes = [], edges = []) {
  const nodeMap = new Map();
  for (const n of Array.isArray(nodes) ? nodes : []) {
    if (n && typeof n.id === 'string') nodeMap.set(n.id, n);
  }

  const outgoing = new Map();
  for (const e of Array.isArray(edges) ? edges : []) {
    if (!e || typeof e.source !== 'string' || typeof e.target !== 'string') continue;
    if (!outgoing.has(e.source)) outgoing.set(e.source, []);
    outgoing.get(e.source).push(e.target);
  }

  const rules = [];
  const skipped = [];
  const seenKeywords = new Set();

  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || node.type !== 'keyword') continue;
    const rawKw = typeof node.data?.keyword === 'string'
      ? node.data.keyword
      : (typeof node.data?.label === 'string' ? node.data.label : '');
    const keyword = rawKw.trim();
    if (!keyword) {
      skipped.push({ keyword: '(未命名關鍵字節點)', reason: '尚未填寫關鍵字文字' });
      continue;
    }
    if (seenKeywords.has(keyword)) {
      skipped.push({ keyword, reason: '畫布上有重複的關鍵字節點（僅採用第一筆）' });
      continue;
    }
    seenKeywords.add(keyword);

    const targetIds = outgoing.get(node.id) || [];
    const replies = [];
    for (const tid of targetIds) {
      if (replies.length >= MAX_REPLIES_PER_KEYWORD) break;
      const payload = toReplyPayload(nodeMap.get(tid));
      if (payload) replies.push(payload);
    }

    if (replies.length === 0) {
      skipped.push({ keyword, reason: '未連接任何有效的回覆節點（文字／Flex／Imagemap）' });
      continue;
    }

    const rule = {
      keyword,
      replies,
      addTags: Array.isArray(node.data?.addTags) ? node.data.addTags.filter((t) => typeof t === 'string' && t.trim() !== '') : [],
      removeTags: Array.isArray(node.data?.removeTags) ? node.data.removeTags.filter((t) => typeof t === 'string' && t.trim() !== '') : [],
    };
    if (typeof node.data?.quickReplyId === 'string' && node.data.quickReplyId.trim() !== '') {
      rule.quickReplyId = node.data.quickReplyId.trim();
    }
    rules.push(rule);
  }

  return { rules, skipped };
}

/**
 * 格式化 Rich Menu / Flex / Imagemap 按鈕在流程圖中的顯示標籤。
 * 若命中已連結產品目錄（LM-4M，如 Image Picker），自動標示為 `🧩 產品名稱：功能名稱`。
 *
 * @param {object|null|undefined} action LINE action 物件
 * @param {object|null|undefined} productCatalog parseRichMenuCatalog 回傳的正規化目錄
 * @returns {string}
 */
export function formatFlowActionLabel(action, productCatalog = null) {
  if (!action || typeof action !== 'object') return '未設定';

  const matched = productCatalog ? matchActionToCatalogItem(action, productCatalog) : null;
  if (matched) {
    const title = (typeof action.label === 'string' && action.label.trim()) || matched.label;
    return `🧩 ${matched.productName}：${title}`;
  }

  switch (action.type) {
    case 'message':
      return `💬 ${String(action.text || '訊息').slice(0, 15)}`;
    case 'uri':
      return `🔗 ${uriDisplayName(action, productCatalog)}`;
    case 'postback':
      return `📦 ${action.label || action.data || 'Postback'}`;
    case 'richmenuswitch':
      return `🔄 ${action.label || action.richMenuAliasId || '切換選單'}`;
    default:
      return String(action.type || '未設定');
  }
}

/**
 * 整理分眾圖文選單規則與選單名稱對照表，依優先級排序供流程設計器顯示。
 *
 * @param {Array<object>} rules `/richmenu/segmented/list` 的 rules
 * @param {Array<object>} richmenus `/richmenu/list` 的 richmenus
 * @returns {Array<{priority: number, kind: 'tag'|'segment', conditionText: string, richMenuId: string, richMenuName: string}>}
 */
export function summarizeSegmentedEntryRules(rules = [], richmenus = []) {
  const menuNameMap = new Map();
  for (const m of Array.isArray(richmenus) ? richmenus : []) {
    if (m && m.richMenuId) menuNameMap.set(m.richMenuId, m.name || m.richMenuId);
  }

  return (Array.isArray(rules) ? rules : [])
    .filter((r) => r && r.match && typeof r.richMenuId === 'string')
    .map((r, index) => {
      const isSegment = typeof r.match.segment === 'string';
      return {
        index,
        priority: Number.isInteger(r.priority) ? r.priority : 999,
        kind: isSegment ? 'segment' : 'tag',
        conditionText: isSegment ? r.match.segment : String(r.match.tag || ''),
        richMenuId: r.richMenuId,
        richMenuName: menuNameMap.get(r.richMenuId) || '未知選單',
      };
    })
    .sort((a, b) => (a.priority - b.priority) || (a.index - b.index))
    .map(({ index: _i, ...rest }) => rest);
}

/**
 * 流程圖上 postback 節點要顯示的名稱（給人看的中文，不是技術代碼）。
 *
 * 順序：產品目錄的名稱（px:ip:plans → 工作室方案）→ lm:reply?key=X → 「回覆：X」
 * → 有意義的自訂 label（不等於 data 本身）→ 原始 data。
 *
 * @param {object|null|undefined} action LINE postback action
 * @param {object|null|undefined} productCatalog parseRichMenuCatalog 回傳的正規化目錄
 * @returns {string}
 */
export function postbackDisplayName(action, productCatalog = null) {
  if (!action || typeof action !== 'object') return 'Postback';
  const data = typeof action.data === 'string' ? action.data : '';
  const label = typeof action.label === 'string' ? action.label.trim() : '';

  if (productCatalog && data) {
    const matched = matchActionToCatalogItem({ type: 'postback', data }, productCatalog);
    if (matched) return matched.label;
  }
  const reply = /^lm:reply\?key=(.+)$/.exec(data);
  if (reply && (!label || label === data)) {
    try { return `回覆：${decodeURIComponent(reply[1])}`; } catch { return `回覆：${reply[1]}`; }
  }
  if (label && label !== data) return label;
  return data || label || 'Postback';
}

function parseUrl(s) {
  try { return new URL(s); } catch { return null; }
}

/** 目錄項目的網址是否「涵蓋」實際網址：同一頁面，且目錄網址的每個參數實際網址都有同樣的值（例如 ?p=ip 涵蓋 ?p=ip&to=/photos）。 */
function catalogUriCovers(itemUri, uri) {
  const a = parseUrl(itemUri);
  const b = parseUrl(uri);
  if (!a || !b || a.origin !== b.origin || a.pathname.replace(/\/$/, '') !== b.pathname.replace(/\/$/, '')) return false;
  for (const [k, v] of a.searchParams) {
    if (b.searchParams.get(k) !== v) return false;
  }
  return true;
}

/** label 是不是沒意義（空、「URL」「URI」、或只是網址本身／被 LINE 20 字上限截斷的網址）。 */
function isPlaceholderUriLabel(label, uri) {
  if (!label) return true;
  if (/^(url|uri|link|連結)$/i.test(label)) return true;
  return /^https?:\/\//i.test(label) && typeof uri === 'string' && uri.startsWith(label);
}

/**
 * 流程圖上 URI 節點要顯示的名稱。
 *
 * 順序：產品目錄名稱（含同一 LIFF 頁面多帶參數的網址）→ 有意義的自訂 label
 * → LIFF 頁面「LIFF：ID 後段」→ 一般網址「網域/路徑」→ 原始 label／網址。
 *
 * @param {object|null|undefined} action LINE uri action（uri 或 imagemap 的 linkUri）
 * @param {object|null|undefined} productCatalog parseRichMenuCatalog 回傳的正規化目錄
 * @returns {string}
 */
export function uriDisplayName(action, productCatalog = null) {
  if (!action || typeof action !== 'object') return 'URL';
  const uri = typeof action.uri === 'string' ? action.uri : (typeof action.linkUri === 'string' ? action.linkUri : '');
  const label = typeof action.label === 'string' ? action.label.trim() : '';

  if (productCatalog && uri) {
    const exact = matchActionToCatalogItem({ type: 'uri', uri }, productCatalog);
    if (exact) return exact.label;
    for (const item of flattenCatalogItems(productCatalog)) {
      const la = item.lineAction;
      if (la && la.type === 'uri' && typeof la.uri === 'string' && catalogUriCovers(la.uri, uri)) return item.label;
    }
  }
  if (!isPlaceholderUriLabel(label, uri)) return label;

  const u = parseUrl(uri);
  if (u && u.hostname === 'liff.line.me') {
    const liffId = u.pathname.split('/').filter(Boolean)[0] || '';
    const tail = liffId.includes('-') ? liffId.split('-').pop() : liffId;
    return tail ? `LIFF：${tail}` : 'LIFF 頁面';
  }
  if (u && /^https?:$/.test(u.protocol)) {
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    const short = `${u.hostname.replace(/^www\./, '')}${path}`;
    return short.length > 32 ? `${short.slice(0, 31)}…` : short;
  }
  return label || uri || 'URL';
}
