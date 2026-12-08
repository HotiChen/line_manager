/**
 * Flow Designer 與 LM 現有功能的橋接純邏輯（無 DOM 依賴）。
 *
 * 1. extractKeywordRulesFromFlow：將畫布上「關鍵字 → 回覆節點」編譯為 `/keyword/save` 規則
 * 2. formatFlowActionLabel：結合 LM-4M 產品目錄，辨識 px:ip:* 與 LIFF 身分頁按鈕
 * 3. summarizeSegmentedEntryRules：整理分眾圖文選單入口清單，供畫布檢視與快速放置
 */
import { matchActionToCatalogItem, flattenCatalogItems } from './richmenu_catalog.js';
import { messageTypeActionSupport } from './message_types.js';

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
    // 只限按鈕（客人打字不觸發）：畫布上碰過才帶；沒碰過不帶，後端保留原本的設定
    if (typeof node.data?.buttonOnly === 'boolean') rule.buttonOnly = node.data.buttonOnly;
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
    const raw = typeof action.label === 'string' ? action.label.trim() : '';
    const isCode = !raw || raw === action.data || raw === action.uri || /^(px|lm):/.test(raw) || /^https?:\/\//i.test(raw);
    const title = isCode ? matched.label : raw;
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
 * 順序：產品目錄的名稱（px:ip:plans → 工作室方案）→ LM 內建動作（lm:contact）→ lm:reply?key=X → 「回覆：X」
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
  // LM 內建動作：名稱固定在後端，不讓 label 蓋掉（label 常被填成 data 本身）
  if (data === 'lm:contact') return '聯絡攝影師';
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

/** LINE action label 上限 20 字 */
function clipLabel(s, fallback) {
  const t = (typeof s === 'string' && s.trim()) || fallback || '';
  return Array.from(t).slice(0, 20).join('');
}

/**
 * Flex ID（`flex_<建立者 userId>_<時間>_<亂數>`）放進 postback 時只取後段，
 * 不把建立者的 LINE userId 寫進 Rich Menu。後端 lm:flex 以「完全相同或以 _<ref> 結尾」比對。
 */
export function flexPostbackRef(flexId) {
  const id = typeof flexId === 'string' ? flexId : '';
  const m = /_(\d{10,}_[a-z0-9]+)$/i.exec(id);
  return m ? m[1] : id;
}

/** 節點是不是「展開時照原按鈕動作畫出來的那個」（沒改接過） */
function nodeMatchesAction(node, action) {
  if (!node || !action) return false;
  const d = node.data || {};
  switch (action.type) {
    case 'uri': return node.type === 'url' && d.url === action.uri;
    case 'postback': {
      if (node.type === 'keyword') { // lm:reply?key=X 展開成關鍵字節點時，沒改接就算同一個
        const m = /^lm:reply\?key=(.+)$/.exec(String(action.data || ''));
        let key = null; try { key = m ? decodeURIComponent(m[1]) : null; } catch { key = null; }
        return !!key && String(d.keyword || '').split(/[,，、]/).map(x => x.trim()).includes(key);
      }
      return node.type === 'postback' && !d.isMenuSwitch && d.data === action.data;
    }
    case 'richmenuswitch':
      if (node.type === 'richmenu') return (!!d.alias && d.alias === action.richMenuAliasId) || (!!d.richmenuId && d.richmenuId === action.richMenuAliasId);
      return node.type === 'postback' && d.isMenuSwitch === true && d.targetRichmenuId === action.richMenuAliasId;
    case 'message':
      if (node.type === 'message_text') return d.text === action.text;
      if (node.type === 'keyword') return typeof d.label === 'string' && d.label === `🔑 ${action.text}`;
      return false;
    default: return false;
  }
}

/** 兩個按鈕動作做的事是否相同（label 不算） */
function sameAction(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === 'postback') return a.data === b.data;
  if (a.type === 'uri') return a.uri === b.uri;
  if (a.type === 'richmenuswitch') return a.richMenuAliasId === b.richMenuAliasId;
  return false;
}

function stripNumberPrefix(label) {
  const s = typeof label === 'string' ? label : '';
  const m = /^.*?\d+ - (.*)$/.exec(s);
  return (m ? m[1] : s.replace(/^\S+\s/, '')).trim();
}

/**
 * 把一個畫布節點轉成 Rich Menu 按鈕動作。
 * @returns {{action: object}|{error: string}}
 */
export function actionForFlowNode(node, { aliases = [] } = {}) {
  if (!node || typeof node !== 'object') return { error: '找不到連到的節點' };
  const d = node.data || {};
  switch (node.type) {
    case 'message_flex': {
      if (typeof d.flexId !== 'string' || !d.flexId) return { error: 'Flex 節點還沒選擇 Flex 訊息' };
      const ref = flexPostbackRef(d.flexId);
      if (ref.length > 64) return { error: 'Flex ID 太長，無法放進按鈕' };
      return { action: { type: 'postback', data: `lm:flex?id=${encodeURIComponent(ref)}`, label: clipLabel(d.title, 'Flex 訊息') } };
    }
    case 'keyword': {
      const kw = String(d.keyword || '').split(',')[0].trim();
      if (!kw) return { error: '關鍵字節點還沒填關鍵字' };
      const enc = encodeURIComponent(kw);
      if (enc.length > 64) return { error: '關鍵字太長，無法放進按鈕' };
      return { action: { type: 'postback', data: `lm:reply?key=${enc}`, label: clipLabel(kw) } };
    }
    case 'url': {
      const url = typeof d.url === 'string' ? d.url.trim() : '';
      if (!/^https:\/\//i.test(url) && !/^line:\/\//i.test(url) && !/^tel:/i.test(url)) return { error: 'URL 節點的網址要是 https://' };
      return { action: { type: 'uri', uri: url, label: clipLabel(stripNumberPrefix(d.label), '開啟連結') } };
    }
    case 'richmenu': {
      const alias = (Array.isArray(aliases) ? aliases : []).find(a => a && a.richMenuId === d.richmenuId);
      if (!alias) return { error: '目標選單沒有別名（alias），請先到「圖文選單（Rich Menu）」幫它設定別名' };
      return { action: { type: 'richmenuswitch', richMenuAliasId: alias.richMenuAliasId, data: `switch_to_${alias.richMenuAliasId}`, label: clipLabel(d.name, '切換選單') } };
    }
    case 'postback': {
      if (d.isMenuSwitch === true && d.targetRichmenuId) {
        return { action: { type: 'richmenuswitch', richMenuAliasId: d.targetRichmenuId, data: `switch_to_${d.targetRichmenuId}`, label: '切換選單' } };
      }
      if (typeof d.data !== 'string' || !d.data) return { error: 'Postback 節點沒有資料' };
      if (d.data.length > 300) return { error: 'Postback 資料超過 300 字' };
      return { action: { type: 'postback', data: d.data, label: clipLabel(stripNumberPrefix(d.label), d.data) } };
    }
    case 'message_text':
      return { error: '文字訊息不能直接當按鈕：請改接一個「關鍵字」節點（關鍵字再接這則文字）' };
    case 'message_imagemap':
      return { error: 'Imagemap 不能直接當按鈕：請改接一個「關鍵字」節點（關鍵字再接這則 Imagemap）' };
    default:
      return { error: '這種節點只是示意，不能當按鈕動作' };
  }
}

/**
 * 依畫布上「Rich Menu 按鈕 → 節點」的連線，算出寫回 LINE 的新 areas 與變更清單。
 * 沒連線或仍接著原本展開出來的節點 → 維持原動作；改接到別的節點 → 換成該節點的動作。
 *
 * @returns {{areas: Array<{bounds: object, action: object}>, changes: Array<{index: number, before: object, after: object}>, errors: Array<{index: number, message: string}>}}
 */
export function planRichMenuWriteBack({ menuNodeId, buttons = [], nodes = [], edges = [], aliases = [] }) {
  const nodeMap = new Map((Array.isArray(nodes) ? nodes : []).filter(n => n && n.id).map(n => [n.id, n]));
  const areas = [];
  const changes = [];
  const errors = [];

  (Array.isArray(buttons) ? buttons : []).forEach((btn, i) => {
    const original = btn && btn.action ? btn.action : null;
    const out = (Array.isArray(edges) ? edges : []).filter(e => e && e.source === menuNodeId && (e.sourceHandle === `button_${i}` || e.sourceHandle === `btn_${i}`));
    if (out.length > 1) {
      errors.push({ index: i, message: `按鈕 ${i + 1} 接了 ${out.length} 條線，一個按鈕只能接一條` });
      areas.push({ bounds: btn.bounds, action: original });
      return;
    }
    const target = out.length === 1 ? nodeMap.get(out[0].target) : null;
    // 在 Flow Designer 新畫的框（還沒寫回 LINE）：沒有原動作，一定要接一個能當按鈕的節點
    if (btn && btn.isNew) {
      const r = target ? actionForFlowNode(target, { aliases }) : { error: '還沒接節點' };
      if (r.error) {
        errors.push({ index: i, message: `新框（按鈕 ${i + 1}）：${r.error}` });
        areas.push({ bounds: btn.bounds, action: null });
        return;
      }
      areas.push({ bounds: btn.bounds, action: r.action });
      changes.push({ index: i, before: null, after: r.action });
      return;
    }
    if (!target || nodeMatchesAction(target, original) || sameAction(actionForFlowNode(target, { aliases }).action, original)) {
      areas.push({ bounds: btn.bounds, action: original });
      return;
    }
    const r = actionForFlowNode(target, { aliases });
    if (r.error) {
      errors.push({ index: i, message: `按鈕 ${i + 1}：${r.error}` });
      areas.push({ bounds: btn.bounds, action: original });
      return;
    }
    areas.push({ bounds: btn.bounds, action: r.action });
    changes.push({ index: i, before: original, after: r.action });
  });

  return { areas, changes, errors };
}

function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}

/**
 * 找出畫布上這個選單在 LINE 上「現在」是哪一個。
 * 編輯選單會換新 ID（LINE 不能改選單），所以依序用：原 ID → 別名 → 名稱（唯一時）。
 *
 * @returns {{menu: object, richMenuId: string, via: 'id'|'alias'|'name'}|null}
 */
export function findCurrentRichMenu({ richMenuId, alias, name } = {}, richmenus = [], aliases = []) {
  const list = Array.isArray(richmenus) ? richmenus.filter(m => m && m.richMenuId) : [];
  const byId = list.find(m => m.richMenuId === richMenuId);
  if (byId) return { menu: byId, richMenuId: byId.richMenuId, via: 'id' };
  if (alias) {
    const a = (Array.isArray(aliases) ? aliases : []).find(x => x && x.richMenuAliasId === alias);
    const m = a && list.find(x => x.richMenuId === a.richMenuId);
    if (m) return { menu: m, richMenuId: m.richMenuId, via: 'alias' };
  }
  if (name) {
    const same = list.filter(m => m.name === name);
    if (same.length === 1) return { menu: same[0], richMenuId: same[0].richMenuId, via: 'name' };
  }
  return null;
}

/**
 * 畫布上記的按鈕和 LINE 上的實際區域是否不同（在編輯器改過）。
 * @returns {{changed: boolean, before: number, after: number}}
 */
export function richMenuButtonsDiffer(buttons = [], areas = []) {
  // 還沒寫回的新框不在 LINE 上，不算「被別處改過」
  const a = (Array.isArray(buttons) ? buttons : []).filter(b => !(b && b.isNew)).map(b => stableJson({ bounds: b && b.bounds, action: b && b.action }));
  const b = (Array.isArray(areas) ? areas : []).map(x => stableJson({ bounds: x && x.bounds, action: x && x.action }));
  return { changed: a.length !== b.length || a.some((v, i) => v !== b[i]), before: a.length, after: b.length };
}

/* ── Imagemap（圖文訊息）的區域寫回 ──────────────────────────────────────────
 * LINE 的 imagemap 只接受 uri / message / clipboard。放 postback、或再連到另一則
 * imagemap，LINE 會拒收**整則訊息**，客人什麼都收不到。白名單一律以
 * helper/message_types.js 的 messageTypeActionSupport.imagemap 為準（後端
 * worker_src/lib/line_client.js 的 normalizeImagemapActions 是同一份規則的最後一道），
 * 不要在這裡再寫死一份。
 */

/** 畫布節點接到 imagemap 區域時，會產生哪一種 LINE action type */
const IMAGEMAP_NODE_ACTION_KIND = {
  url: 'uri',
  message_text: 'message',
  keyword: 'keyword',
  message_flex: 'postback',
  postback: 'postback',
  richmenu: 'richmenuswitch',
  message_imagemap: 'imagemap',
};

/** 講給人聽的節點名稱（toast 要說清楚「對方是什麼」） */
const IMAGEMAP_NODE_KIND_NAMES = {
  url: '開啟網址',
  message_text: '文字訊息',
  keyword: '關鍵字',
  message_flex: 'Flex 訊息',
  postback: 'Postback／產品功能',
  richmenu: 'Rich Menu 切換',
  message_imagemap: '另一則圖文訊息',
};

const IMAGEMAP_ACTION_TYPE_NAMES = {
  postback: 'postback',
  richmenuswitch: 'richmenuswitch（切換選單）',
  imagemap: 'imagemap（巢狀圖文訊息）',
};

/** LINE message action 的 text 上限 */
const IMAGEMAP_MESSAGE_TEXT_MAX = 400;

function imagemapTypeAllowed(type) {
  return messageTypeActionSupport.imagemap.includes(type);
}

/**
 * 把一個畫布節點轉成 imagemap 的區域動作（不含 area 座標）。
 * 不合法的型別當場回 error，呼叫端要據此**拒絕建立連線**並說明原因。
 *
 * @param {object|null|undefined} node 畫布節點
 * @returns {{action: object}|{error: string, actionType: string|null}}
 */
export function imagemapActionForFlowNode(node) {
  if (!node || typeof node !== 'object') return { error: '找不到連到的節點', actionType: null };
  const d = node.data || {};
  const kind = IMAGEMAP_NODE_ACTION_KIND[node.type] || null;
  const name = IMAGEMAP_NODE_KIND_NAMES[node.type] || '這種節點';

  if (!kind) return { error: `「${name}」只是示意，不能當圖文訊息的區域動作`, actionType: null };
  if (!imagemapTypeAllowed(kind)) {
    const typeName = IMAGEMAP_ACTION_TYPE_NAMES[kind] || kind;
    return {
      error: `接到「${name}」會變成 ${typeName} 動作，LINE 的圖文訊息只接受開啟網址與文字訊息；這樣送出去整則訊息會被 LINE 退回，客人什麼都收不到`,
      actionType: kind,
    };
  }

  switch (node.type) {
    case 'url': {
      const url = typeof d.url === 'string' ? d.url.trim() : '';
      if (!/^https:\/\//i.test(url) && !/^line:\/\//i.test(url) && !/^tel:/i.test(url)) {
        return { error: '開啟網址節點的網址要是 https://', actionType: 'uri' };
      }
      return { action: { type: 'uri', linkUri: url } };
    }
    case 'message_text': {
      const text = typeof d.text === 'string' ? d.text.trim() : '';
      if (!text) return { error: '文字訊息節點還沒填內容', actionType: 'message' };
      if (text.length > IMAGEMAP_MESSAGE_TEXT_MAX) {
        return { error: `文字訊息超過 ${IMAGEMAP_MESSAGE_TEXT_MAX} 字，無法放進圖文訊息的區域`, actionType: 'message' };
      }
      return { action: { type: 'message', text } };
    }
    case 'keyword': {
      const kw = String(d.keyword || '').split(',')[0].trim();
      if (!kw) return { error: '關鍵字節點還沒填關鍵字', actionType: 'keyword' };
      // LINE 沒有 keyword action：點了就是幫客人送出這段文字，再由關鍵字自動回覆接手
      return { action: { type: 'message', text: kw } };
    }
    default:
      return { error: `「${name}」不能當圖文訊息的區域動作`, actionType: kind };
  }
}

/** 區域動作去掉 area 座標後，實際要送給 LINE 的那一半 */
function imagemapActionOnly(area) {
  if (!area || typeof area !== 'object') return null;
  const { area: _bounds, ...rest } = area;
  return rest;
}

/** 節點是不是「展開這個區域時照原動作畫出來的那個」（沒改接過） */
function imagemapNodeMatchesAction(node, area) {
  if (!node || !area) return false;
  const d = node.data || {};
  switch (area.type) {
    case 'uri': return node.type === 'url' && d.url === area.linkUri;
    case 'message':
      if (node.type === 'message_text') return d.text === area.text;
      if (node.type === 'keyword') return typeof d.label === 'string' && d.label === `🔑 ${area.text}`;
      return false;
    // 既有的不合法資料展開出來的節點：維持原樣，由 invalid 標示，不要當成改接
    case 'postback': return node.type === 'postback' && !d.isMenuSwitch && d.data === area.data;
    case 'richmenuswitch': return node.type === 'postback' && d.isMenuSwitch === true && d.targetRichmenuId === area.richMenuAliasId;
    default: return false;
  }
}

/** 兩個區域動作做的事是否相同 */
function sameImagemapAction(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === 'uri') return a.linkUri === b.linkUri;
  if (a.type === 'message') return a.text === b.text;
  return false;
}

/**
 * 依畫布上「Imagemap 區域 → 節點」的連線，算出要存回 /imagemap/save-one 的新 actions 與變更清單。
 * 沒連線或仍接著原本展開出來的節點 → 維持原動作；改接到別的節點 → 換成該節點的動作。
 *
 * @param {object} params
 * @param {string} params.imagemapNodeId 畫布上的 Imagemap 節點 id
 * @param {Array<object>} params.actions 目前儲存的區域（含 area 座標）
 * @param {Array<object>} params.nodes 畫布節點
 * @param {Array<object>} params.edges 畫布連線
 * @returns {{actions: Array<object>, changes: Array<{index: number, before: object, after: object}>, errors: Array<{index: number, message: string}>, invalid: Array<{index: number, type: string, message: string}>}}
 */
export function planImagemapWriteBack({ imagemapNodeId, actions = [], nodes = [], edges = [] }) {
  const nodeMap = new Map((Array.isArray(nodes) ? nodes : []).filter(n => n && n.id).map(n => [n.id, n]));
  const out = [];
  const changes = [];
  const errors = [];
  const invalid = [];

  (Array.isArray(actions) ? actions : []).forEach((area, i) => {
    const original = area && typeof area === 'object' ? area : null;
    const originalAction = imagemapActionOnly(original);

    if (originalAction && originalAction.type && !imagemapTypeAllowed(originalAction.type)) {
      const typeName = IMAGEMAP_ACTION_TYPE_NAMES[originalAction.type] || originalAction.type;
      invalid.push({
        index: i,
        type: originalAction.type,
        message: `區域 ${i + 1} 目前是 ${typeName}，LINE 的圖文訊息不接受；這則訊息送出去會被整則退回，請改接到「開啟網址」或「文字訊息」節點再寫回`,
      });
    }

    const outgoing = (Array.isArray(edges) ? edges : []).filter(e => e && e.source === imagemapNodeId && e.sourceHandle === `action_${i}`);
    if (outgoing.length > 1) {
      errors.push({ index: i, message: `區域 ${i + 1} 接了 ${outgoing.length} 條線，一個區域只能接一條` });
      out.push(original);
      return;
    }

    const target = outgoing.length === 1 ? nodeMap.get(outgoing[0].target) : null;
    if (!target || imagemapNodeMatchesAction(target, original)) {
      out.push(original);
      return;
    }

    const r = imagemapActionForFlowNode(target);
    if (r.error) {
      errors.push({ index: i, message: `區域 ${i + 1}：${r.error}` });
      out.push(original);
      return;
    }
    if (sameImagemapAction(r.action, originalAction)) {
      out.push(original);
      return;
    }
    out.push({ ...(original && original.area ? { area: original.area } : {}), ...r.action });
    changes.push({ index: i, before: originalAction, after: r.action });
  });

  return { actions: out, changes, errors, invalid };
}

/**
 * 畫布上記的區域和儲存的 imagemap 是否不同（在圖文訊息編輯器改過）。
 * @returns {{changed: boolean, before: number, after: number}}
 */
export function imagemapAreasDiffer(canvasActions = [], savedActions = []) {
  const a = (Array.isArray(canvasActions) ? canvasActions : []).map(stableJson);
  const b = (Array.isArray(savedActions) ? savedActions : []).map(stableJson);
  return { changed: a.length !== b.length || a.some((v, i) => v !== b[i]), before: a.length, after: b.length };
}
