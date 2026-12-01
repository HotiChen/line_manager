/**
 * 已連結產品選單能力目錄（LM-4M）的前端純邏輯。
 *
 * 刻意不碰 DOM、window、fetch，讓單元測試可直接驗證：
 *   - Rich Menu 動作選擇器（helper/message.helper.js）
 *   - Rich Menu 區域列表與 Canvas 顯示（js/richmenu.js）
 *   - 系統整合「備用訊息」動作快選（js/system_management.js）
 *   - 分眾圖文選單快選（js/richmenu_segmented.js）
 */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function cleanLineAction(raw) {
  if (!isObj(raw) || typeof raw.type !== 'string') return null;
  if (raw.type === 'postback' && typeof raw.data === 'string' && raw.data !== '') {
    return {
      type: 'postback',
      data: raw.data,
      label: typeof raw.label === 'string' && raw.label !== '' ? raw.label.slice(0, 20) : raw.data.slice(0, 20),
    };
  }
  if (raw.type === 'uri' && typeof raw.uri === 'string' && raw.uri.startsWith('https://')) {
    return {
      type: 'uri',
      uri: raw.uri,
      label: typeof raw.label === 'string' && raw.label !== '' ? raw.label.slice(0, 20) : raw.uri.slice(0, 20),
    };
  }
  return null;
}

/**
 * 整理 `/bridge/v1/admin/richmenu-catalog` 回應，格式不符時安全退回空結構。
 *
 * @param {unknown} data API 回傳資料
 * @returns {{identityVerified: boolean, products: Array<object>}} 正規化目錄
 */
export function parseRichMenuCatalog(data) {
  if (!isObj(data) || !Array.isArray(data.products)) {
    return { identityVerified: false, products: [] };
  }
  const products = [];
  for (const p of data.products) {
    if (!isObj(p) || typeof p.link_id !== 'string' || p.link_id === '') continue;
    const productKey = typeof p.product_key === 'string' && p.product_key !== '' ? p.product_key : null;
    const productName = typeof p.product_name === 'string' && p.product_name.trim() !== '' ? p.product_name.trim() : p.link_id;

    const items = [];
    for (const it of Array.isArray(p.items) ? p.items : []) {
      if (!isObj(it) || typeof it.id !== 'string' || typeof it.label !== 'string') continue;
      if (!['postback', 'identity', 'uri'].includes(it.kind)) continue;
      const lineAction = cleanLineAction(it.line_action);
      const available = it.available === true && lineAction !== null;
      items.push({
        optionKey: `${p.link_id}:${it.id}`,
        linkId: p.link_id,
        productKey,
        productName,
        id: it.id,
        kind: it.kind,
        label: it.label,
        description: typeof it.description === 'string' && it.description !== '' ? it.description : null,
        available,
        unavailableReason: typeof it.unavailable_reason === 'string' ? it.unavailable_reason : null,
        action: typeof it.action === 'string' ? it.action : null,
        lineAction,
      });
    }

    const segments = [];
    for (const seg of Array.isArray(p.segments) ? p.segments : []) {
      if (!isObj(seg) || typeof seg.value !== 'string' || typeof seg.label !== 'string') continue;
      segments.push({
        value: seg.value,
        segment: typeof seg.segment === 'string' ? seg.segment : seg.value,
        label: seg.label,
        productKey,
        productName,
      });
    }

    products.push({
      linkId: p.link_id,
      productId: typeof p.product_id === 'string' ? p.product_id : '',
      productKey,
      productName,
      items,
      segments,
    });
  }

  return {
    identityVerified: data.identity_verified === true,
    products,
  };
}

/** LM 內建動作的群組代號（不是任何產品的 link_id：link_id 一定是 lnk_ 開頭） */
export const BUILTIN_GROUP_ID = 'lm';

/**
 * LM 自己處理的 postback（不經任何產品），讓編輯器能像產品功能一樣用下拉選，不必手打 `lm:contact`。
 * 後端見 worker_src/lib/event_handler.js 的 handleLmContact（LM-5C）。
 */
const BUILTIN_ITEMS = Object.freeze([
  {
    id: 'contact', kind: 'postback', label: '聯絡攝影師',
    description: '客人按了會收到「請直接在這個聊天室留言」的回覆，你的 LINE 會收到通知並可一鍵打開這位客人的聊天室（要先在「系統整合 → 接收通知的 LINE」設定）。',
    lineAction: { type: 'postback', data: 'lm:contact', label: '聯絡攝影師' },
  },
]);

/**
 * 在目錄最後加上「LM 內建」這一組。不改動傳入的物件；已經有這一組就原樣回傳；壞輸入當空目錄。
 *
 * @param {{identityVerified?: boolean, products?: Array<object>}|null|undefined} catalog 正規化後的目錄
 * @returns {{identityVerified: boolean, products: Array<object>}} 含內建動作的目錄
 */
export function withBuiltinActions(catalog) {
  const base = isObj(catalog) && Array.isArray(catalog.products) ? catalog : { identityVerified: false, products: [] };
  if (base.products.some((p) => p && p.linkId === BUILTIN_GROUP_ID)) return base;
  const productName = 'LM 內建功能';
  const items = BUILTIN_ITEMS.map((it) => ({
    optionKey: `${BUILTIN_GROUP_ID}:${it.id}`,
    linkId: BUILTIN_GROUP_ID,
    productKey: null,
    productName,
    id: it.id,
    kind: it.kind,
    label: it.label,
    description: it.description,
    available: true,
    unavailableReason: null,
    action: null,
    lineAction: { ...it.lineAction },
  }));
  return {
    identityVerified: base.identityVerified === true,
    products: [...base.products, { linkId: BUILTIN_GROUP_ID, productId: '', productKey: null, productName, items, segments: [] }],
  };
}

/**
 * 展開所有已連結產品的選單項目。
 *
 * @param {{products?: Array<object>}|null|undefined} catalog 正規化後的目錄
 * @returns {Array<object>} 扁平項目清單
 */
export function flattenCatalogItems(catalog) {
  if (!catalog || !Array.isArray(catalog.products)) return [];
  return catalog.products.flatMap((p) => p.items || []);
}

/**
 * 將既有 Rich Menu 區域的 LINE action 反查回已註冊的產品項目（找不到回 null）。
 *
 * @param {unknown} action Rich Menu 區域的 action 物件
 * @param {{products?: Array<object>}|null|undefined} catalog 正規化後的目錄
 * @returns {object|null} 命中的目錄項目
 */
export function matchActionToCatalogItem(action, catalog) {
  if (!isObj(action)) return null;
  const items = flattenCatalogItems(catalog);
  for (const item of items) {
    if (!item.lineAction) continue;
    if (action.type === 'postback' && item.lineAction.type === 'postback' && action.data === item.lineAction.data) {
      return item;
    }
    if (action.type === 'uri' && item.lineAction.type === 'uri' && action.uri === item.lineAction.uri) {
      return item;
    }
  }
  return null;
}

/**
 * 產生不可用原因的中文提示文字。
 *
 * @param {string|null} reason 後端回傳的 unavailable_reason
 * @returns {string} 給使用者看的中文說明
 */
export function describeUnavailableReason(reason) {
  if (reason === 'identity_not_verified') {
    return '請先至「系統整合 → LINE 身分（我的相片）」完成設定與手機驗證，才能使用此項目';
  }
  if (reason === 'missing_scope') {
    return '目前的產品連結尚未包含此功能所需權限，請在產品端重新連結官方帳號';
  }
  return '此功能目前無法使用';
}

/**
 * 產生 Rich Menu 區域表格與提示的顯示文字（並修掉舊版將所有 postback 顯示為「不顯示」的問題）。
 *
 * @param {unknown} action Rich Menu 區域的 action
 * @param {{products?: Array<object>}|null|undefined} catalog 正規化後的目錄
 * @returns {{isProductItem: boolean, displayText: string}} 顯示資訊
 */
export function formatRichMenuAreaDisplay(action, catalog) {
  if (!isObj(action)) return { isProductItem: false, displayText: '' };
  const matched = matchActionToCatalogItem(action, catalog);
  if (matched) {
    const title = typeof action.label === 'string' && action.label.trim() !== '' ? action.label.trim() : matched.label;
    return {
      isProductItem: true,
      displayText: `${matched.productName}：${title}`,
    };
  }
  if (action.type === 'postback') {
    const data = typeof action.data === 'string' ? action.data : '';
    const label = typeof action.label === 'string' ? action.label.trim() : '';
    if (label && data && label !== data) {
      return { isProductItem: false, displayText: `${label} (${data})` };
    }
    return { isProductItem: false, displayText: data || label || '未設定' };
  }
  return { isProductItem: false, displayText: '' };
}

/**
 * 取出指定 product_key 下已註冊的所有 postback 動作，供「備用訊息」快速帶入。
 *
 * @param {{products?: Array<object>}|null|undefined} catalog 正規化後的目錄
 * @param {string} productKey 產品代號
 * @returns {Array<{action: string, label: string, description: string|null}>} 動作清單
 */
export function listCatalogFallbackActions(catalog, productKey) {
  if (!catalog || !Array.isArray(catalog.products) || !productKey) return [];
  const seen = new Set();
  const out = [];
  for (const p of catalog.products) {
    if (p.productKey !== productKey) continue;
    for (const it of p.items || []) {
      if (it.kind === 'postback' && it.action && !seen.has(it.action)) {
        seen.add(it.action);
        out.push({ action: it.action, label: it.label, description: it.description });
      }
    }
  }
  return out;
}

/**
 * 整理分眾圖文選單頁需要的「已連結產品代號」與「已註冊分眾清單」。
 *
 * @param {{products?: Array<object>}|null|undefined} catalog 正規化後的目錄
 * @returns {{productKeys: string[], segments: Array<{value: string, segment: string, label: string, productKey: string|null, productName: string}>}} 分眾選項
 */
export function listCatalogSegments(catalog) {
  if (!catalog || !Array.isArray(catalog.products)) return { productKeys: [], segments: [] };
  const productKeys = [...new Set(
    catalog.products
      .map((p) => p.productKey)
      .filter((k) => typeof k === 'string' && /^[a-z][a-z0-9]{1,15}$/.test(k))
  )];
  const seen = new Set();
  const segments = [];
  for (const p of catalog.products) {
    for (const seg of p.segments || []) {
      if (!seen.has(seg.value)) {
        seen.add(seg.value);
        segments.push(seg);
      }
    }
  }
  return { productKeys, segments };
}
