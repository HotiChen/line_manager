/**
 * 「產品功能」動作（LM-4M）在各編輯器的共用邏輯。
 *
 * Rich Menu 的版本寫在 helper/message.helper.js 的 generateReplyInputUI 裡；這個檔案把同一件事
 * 抽成可重用的形式，給自己做 UI 的編輯器用（Quick Reply、Flex）。
 *
 * 為什麼要分 surface：**LINE 每種訊息允許的 action type 不同**。
 * imagemap 只接受 uri / message / clipboard，不接受 postback，所以 `px:` 類的產品動作
 * 放進 imagemap 會被 LINE 拒收 —— 不能讓它出現在那裡的下拉。
 * 參考：https://developers.line.biz/en/reference/messaging-api/#imagemap-message
 *
 * 純邏輯的部分不碰 DOM，單元測試直接驗（tests/unit/test_product_action.mjs）。
 */

import { flattenCatalogItems, describeUnavailableReason, parseRichMenuCatalog, withBuiltinActions } from './richmenu_catalog.js';
import { clampActionLabel } from './action_label.js';
import { ApiClient } from './api.client.js';

/** 目錄載不到時的安全值：所有 surface 都會得到空清單，編輯器照舊運作 */
export const EMPTY_CATALOG = { identityVerified: false, products: [] };

/** 各編輯器（LINE 訊息類型）接受的 action type */
const SURFACE_ACTION_TYPES = {
  richmenu: ['postback', 'uri'],
  quickReply: ['postback', 'uri'],
  flex: ['postback', 'uri'],
  imagemap: ['uri'],
};

const KIND_TEXT = { postback: '即時回覆', identity: 'LINE 身分頁', uri: '開啟網頁' };

/**
 * 這個編輯器現在可以選的產品項目（已過濾掉尚未啟用、以及該編輯器放不了的動作）。
 *
 * @param {{products?: Array<object>}|null|undefined} catalog 正規化後的目錄
 * @param {string} surface 編輯器代號（richmenu／quickReply／flex／imagemap）
 * @returns {Array<object>} 目錄項目
 */
export function productItemsFor(catalog, surface) {
  const allowed = SURFACE_ACTION_TYPES[surface];
  if (!allowed) return [];
  return flattenCatalogItems(catalog)
    .filter((item) => item && item.available && item.lineAction && allowed.includes(item.lineAction.type));
}

/**
 * 這個編輯器要不要顯示「產品功能」這個選項。
 *
 * @param {{products?: Array<object>}|null|undefined} catalog 正規化後的目錄
 * @param {string} surface 編輯器代號
 * @returns {boolean} 有東西可選才 true
 */
export function surfaceAllowsProduct(catalog, surface) {
  return productItemsFor(catalog, surface).length > 0;
}

/**
 * 把目錄項目轉成真正要存進訊息的 LINE action。
 *
 * 存進去的是一般的 postback／uri action，不是自訂型別 —— 重開編輯器時用 findProductItem 反查。
 *
 * @param {object|null|undefined} item 目錄項目
 * @param {string} [customLabel] 使用者自己打的按鈕標籤
 * @returns {object|null} LINE action；項目不可用時回 null
 */
export function productActionFrom(item, customLabel) {
  if (!item || !item.lineAction) return null;
  const typed = typeof customLabel === 'string' ? customLabel.trim() : '';
  const label = clampActionLabel(typed !== '' ? typed : (item.lineAction.label || item.label));
  return { ...item.lineAction, label };
}

/**
 * 反查：這顆按鈕的 action 是不是某個產品項目（重開編輯器時要預選「產品功能」）。
 *
 * @param {unknown} action 既有的 LINE action
 * @param {{products?: Array<object>}|null|undefined} catalog 正規化後的目錄
 * @param {string} surface 編輯器代號
 * @returns {object|null} 命中的目錄項目
 */
export function findProductItem(action, catalog, surface) {
  if (!action || typeof action !== 'object') return null;
  for (const item of productItemsFor(catalog, surface)) {
    const la = item.lineAction;
    if (action.type === 'postback' && la.type === 'postback' && action.data === la.data) return item;
    if (action.type === 'uri' && la.type === 'uri' && action.uri === la.uri) return item;
  }
  return null;
}

/**
 * 選項文字：「工作室方案（即時回覆）」。
 *
 * @param {object} item 目錄項目
 * @returns {string} 顯示文字
 */
export function productOptionText(item) {
  return `${item.label}（${KIND_TEXT[item.kind] || item.kind}）`;
}

/**
 * 讀取已連結產品的選單能力目錄。Bridge 沒開、不是 owner、或任何錯誤都安全退回空目錄
 * （編輯器照舊可用，只是沒有「產品功能」可選），與 js/richmenu.js 的作法一致。
 *
 * @returns {Promise<{identityVerified: boolean, products: Array<object>}>} 正規化後的目錄
 */
export async function loadProductCatalog() {
  // LM 內建動作（聯絡攝影師）不經 Bridge：產品目錄載不到時也一樣能選
  return withBuiltinActions(await loadLinkedCatalog());
}

async function loadLinkedCatalog() {
  try {
    const get = async (path, headers) => {
      const res = await ApiClient.request('GET', path, null, {
        rawResponse: true, showErrorToast: false, customHeaders: headers,
      });
      return res.ok ? res.json() : null;
    };
    const team = await get('/team/members');
    const botId = team && typeof team.botId === 'string' ? team.botId : null;
    if (!botId) return EMPTY_CATALOG;
    const data = await get('/bridge/v1/admin/richmenu-catalog', { 'X-Bot-Id': botId });
    return data ? parseRichMenuCatalog(data) : EMPTY_CATALOG;
  } catch {
    return EMPTY_CATALOG;
  }
}

// ── DOM（薄薄一層，邏輯都在上面）──

/**
 * 產品功能選擇器：下拉（依產品分組）＋ 說明 ＋ 按鈕標籤輸入。
 *
 * @param {{catalog: object, surface: string, action?: object|null, onChange: Function}} options 設定
 * @returns {HTMLElement} 可直接 append 的容器
 */
export function createProductActionPicker({ catalog, surface, action = null, onChange }) {
  const wrap = document.createElement('div');
  wrap.className = 'product-action-picker';

  const items = productItemsFor(catalog, surface);
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'alert alert-info small mb-0';
    empty.textContent = surface === 'imagemap'
      ? '目前沒有可放進圖文訊息的產品功能。圖文訊息只能放「開啟網頁」類的動作（LINE 的限制）。'
      : '目前沒有已連結產品註冊的可選功能。請先在「系統整合」確認已連結產品（例如 Image Picker）。';
    wrap.appendChild(empty);
    if (typeof onChange === 'function') onChange(null);
    return wrap;
  }

  const select = document.createElement('select');
  select.className = 'form-select form-select-sm';
  select.dataset.productActionSelect = '1';
  const byProduct = new Map();
  for (const item of items) {
    if (!byProduct.has(item.productName)) byProduct.set(item.productName, []);
    byProduct.get(item.productName).push(item);
  }
  for (const [productName, group] of byProduct) {
    const optgroup = document.createElement('optgroup');
    optgroup.label = productName;
    for (const item of group) {
      const opt = document.createElement('option');
      opt.value = item.optionKey;
      opt.textContent = productOptionText(item);
      optgroup.appendChild(opt);
    }
    select.appendChild(optgroup);
  }

  const meta = document.createElement('div');
  meta.className = 'form-text text-break';

  const labelWrap = document.createElement('div');
  labelWrap.className = 'mt-2';
  const labelTitle = document.createElement('label');
  labelTitle.className = 'form-label small text-muted mb-1';
  labelTitle.textContent = '按鈕標籤（最多 20 字）';
  const labelInput = document.createElement('input');
  labelInput.type = 'text';
  labelInput.className = 'form-control form-control-sm';
  labelInput.maxLength = 20;
  labelWrap.append(labelTitle, labelInput);

  const matched = findProductItem(action, catalog, surface);
  if (matched) select.value = matched.optionKey;
  const hadCustomLabel = Boolean(matched && action && typeof action.label === 'string' && action.label.trim() !== ''
    && action.label.trim() !== matched.label);
  if (hadCustomLabel) labelInput.value = action.label.trim().slice(0, 20);

  const emit = (keepLabel) => {
    const picked = items.find((i) => i.optionKey === select.value) || items[0];
    if (!keepLabel) labelInput.value = picked.label || '';
    meta.textContent = picked.lineAction.type === 'postback'
      ? `自動帶入回傳資料：${picked.lineAction.data}`
      : `自動帶入網址：${picked.lineAction.uri}`;
    if (picked.description) meta.textContent += ` — ${picked.description}`;
    if (typeof onChange === 'function') onChange(productActionFrom(picked, labelInput.value));
  };

  select.addEventListener('change', () => emit(false));
  labelInput.addEventListener('input', () => emit(true));
  emit(hadCustomLabel);

  wrap.append(select, meta, labelWrap);
  return wrap;
}

export { describeUnavailableReason };
