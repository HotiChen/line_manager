/**
 * 產品與連結的選單能力目錄（LM-4M）：驗證、網域白名單、產品預設與連結覆寫合併、後台動作解析
 *
 * 邊界與安全性質：
 *   - 純函式模組（不碰 D1、不碰 LINE userId）；只依賴同目錄 ./content.js
 *   - 文字欄位（label ≤ 20、description ≤ 100、segment.label ≤ 40）以 code point 計，禁控制字元與 http(s)://
 *   - kind = uri 的網址必須通過 checkActionUrl（https、443、非 IP／localhost、在產品 url_domains 內）
 *   - kind = identity 的 to 必須是相對路徑（/ 開頭、非 // 開頭），實際網址由 LM 以 OA 已驗證的 liff_url 組出
 *   - kind = postback 組出的 px:<product_key>:<action>[?params] 不得超過 LINE 300 字元上限
 */
import { checkActionUrl, isPlainObject } from "./content.js";

export const CATALOG_ID_RE = /^[a-z][a-z0-9_-]{0,31}$/;
export const CATALOG_ACTION_RE = /^[a-z][a-z0-9_.-]{0,31}$/;
export const CATALOG_PARAM_KEY_RE = /^[a-z][a-z0-9_]{0,15}$/;
export const CATALOG_TO_RE = /^\/[A-Za-z0-9/_.?=&-]{0,199}$/;
export const CATALOG_SEGMENT_RE = /^[a-z][a-z0-9_-]{0,31}$/;
export const CATALOG_KINDS = Object.freeze(["postback", "identity", "uri"]);

export const MAX_CATALOG_ITEMS = 20;
export const MAX_CATALOG_SEGMENTS = 20;
export const MAX_ITEM_LABEL = 20;
export const MAX_ITEM_DESCRIPTION = 100;
export const MAX_SEGMENT_LABEL = 40;
export const MAX_POSTBACK_PARAMS = 8;
export const MAX_PARAM_VALUE = 64;
export const MAX_POSTBACK_DATA = 300;

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const TOP_FIELDS = ["items", "segments"];
const SEGMENT_FIELDS = ["segment", "label"];
const KIND_FIELDS = {
  postback: ["id", "kind", "label", "description", "action", "params"],
  identity: ["id", "kind", "label", "description", "to"],
  uri: ["id", "kind", "label", "description", "url"],
};

const charLength = (s) => Array.from(s).length;
const hasLink = (s) => {
  const lower = s.toLowerCase();
  return lower.includes("http://") || lower.includes("https://");
};

function checkShortText(field, value, max) {
  if (typeof value !== "string") return `${field} must be a string`;
  const len = charLength(value);
  if (len < 1 || len > max) return `${field} must be 1-${max} characters`;
  if (value.trim() === "") return `${field} must not be blank`;
  if (CONTROL_RE.test(value)) return `${field} must not contain control characters`;
  if (hasLink(value)) return `${field} must not contain links`;
  return null;
}

/**
 * 組出 postback data：`px:<productKey>:<action>`（有 params 時附上 URLSearchParams）。
 *
 * @param {string} productKey 產品代號
 * @param {string} action 動作名稱
 * @param {Record<string, string>|undefined} [params] 選填參數
 * @returns {string} 組裝後的 postback data 字串
 */
export function buildCatalogPostbackData(productKey, action, params) {
  const base = `px:${productKey}:${action}`;
  if (!params || Object.keys(params).length === 0) return base;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) qs.append(k, v);
  return `${base}?${qs.toString()}`;
}

function validateItem(raw, index, productKey) {
  if (!isPlainObject(raw)) return { error: `items[${index}] must be an object` };
  if (typeof raw.kind !== "string" || !CATALOG_KINDS.includes(raw.kind)) {
    return { error: `items[${index}].kind must be one of: ${CATALOG_KINDS.join(", ")}` };
  }
  const allowed = KIND_FIELDS[raw.kind];
  for (const k of Object.keys(raw)) {
    if (!allowed.includes(k)) return { error: `Unknown or disallowed field on ${raw.kind} item: ${k.slice(0, 40)}` };
  }
  if (typeof raw.id !== "string" || !CATALOG_ID_RE.test(raw.id)) {
    return { error: `items[${index}].id must match ^[a-z][a-z0-9_-]{0,31}$` };
  }
  const labelErr = checkShortText(`items[${index}].label`, raw.label, MAX_ITEM_LABEL);
  if (labelErr) return { error: labelErr };

  let description;
  if (raw.description !== undefined) {
    const descErr = checkShortText(`items[${index}].description`, raw.description, MAX_ITEM_DESCRIPTION);
    if (descErr) return { error: descErr };
    description = raw.description;
  }

  const base = {
    id: raw.id,
    kind: raw.kind,
    label: raw.label,
    ...(description !== undefined ? { description } : {}),
  };

  if (raw.kind === "postback") {
    if (!productKey) return { error: "postback catalog items require product_key on this product" };
    if (typeof raw.action !== "string" || !CATALOG_ACTION_RE.test(raw.action)) {
      return { error: `items[${index}].action must match ^[a-z][a-z0-9_.-]{0,31}$` };
    }
    let params;
    if (raw.params !== undefined) {
      if (!isPlainObject(raw.params)) return { error: `items[${index}].params must be an object` };
      const entries = Object.entries(raw.params);
      if (entries.length > MAX_POSTBACK_PARAMS) {
        return { error: `items[${index}].params may have at most ${MAX_POSTBACK_PARAMS} entries` };
      }
      params = {};
      for (const [k, v] of entries) {
        if (!CATALOG_PARAM_KEY_RE.test(k)) return { error: `Invalid param key in items[${index}].params` };
        if (typeof v !== "string" || charLength(v) > MAX_PARAM_VALUE || CONTROL_RE.test(v)) {
          return { error: `Invalid param value in items[${index}].params` };
        }
        params[k] = v;
      }
    }
    const data = buildCatalogPostbackData(productKey, raw.action, params);
    if (data.length > MAX_POSTBACK_DATA) {
      return { error: `items[${index}] postback data exceeds ${MAX_POSTBACK_DATA} characters` };
    }
    return {
      value: {
        ...base,
        action: raw.action,
        ...(params && Object.keys(params).length > 0 ? { params } : {}),
      },
    };
  }

  if (raw.kind === "identity") {
    if (!productKey) return { error: "identity catalog items require product_key on this product" };
    let to;
    if (raw.to !== undefined) {
      if (typeof raw.to !== "string" || raw.to.startsWith("//") || !CATALOG_TO_RE.test(raw.to)) {
        return { error: `items[${index}].to must be a relative path starting with single '/'` };
      }
      to = raw.to;
    }
    return { value: { ...base, ...(to !== undefined ? { to } : {}) } };
  }

  // kind === "uri"
  if (typeof raw.url !== "string" || raw.url === "") {
    return { error: `items[${index}].url must be a non-empty string` };
  }
  return { value: { ...base, url: raw.url } };
}

function validateSegment(raw, index, productKey) {
  if (!productKey) return { error: "segment catalog entries require product_key on this product" };
  if (!isPlainObject(raw)) return { error: `segments[${index}] must be an object` };
  for (const k of Object.keys(raw)) {
    if (!SEGMENT_FIELDS.includes(k)) return { error: `Unknown field on segment: ${k.slice(0, 40)}` };
  }
  if (typeof raw.segment !== "string" || !CATALOG_SEGMENT_RE.test(raw.segment)) {
    return { error: `segments[${index}].segment must match ^[a-z][a-z0-9_-]{0,31}$` };
  }
  const labelErr = checkShortText(`segments[${index}].label`, raw.label, MAX_SEGMENT_LABEL);
  if (labelErr) return { error: labelErr };
  return { value: { segment: raw.segment, label: raw.label } };
}

/**
 * 驗證目錄結構與格式（不含 uri 白名單檢查，白名單由 checkCatalogUrls 單獨驗證以區分 400 與 422）。
 *
 * @param {unknown} body 請求本文
 * @param {{productKey?: string|null}} [opts] 產品目前的 product_key
 * @returns {{error: string} | {value: {items: object[], segments: object[]}}} 驗證結果
 */
export function validateCatalog(body, { productKey = null } = {}) {
  if (!isPlainObject(body)) return { error: "Catalog must be a JSON object" };
  for (const k of Object.keys(body)) {
    if (!TOP_FIELDS.includes(k)) return { error: `Unknown field: ${k.slice(0, 40)}` };
  }

  const rawItems = body.items === undefined ? [] : body.items;
  if (!Array.isArray(rawItems) || rawItems.length > MAX_CATALOG_ITEMS) {
    return { error: `items must be an array of at most ${MAX_CATALOG_ITEMS} entries` };
  }
  const items = [];
  const seenIds = new Set();
  for (let i = 0; i < rawItems.length; i++) {
    const checked = validateItem(rawItems[i], i, productKey);
    if (checked.error) return checked;
    if (seenIds.has(checked.value.id)) return { error: `Duplicate catalog item id: ${checked.value.id}` };
    seenIds.add(checked.value.id);
    items.push(checked.value);
  }

  const rawSegments = body.segments === undefined ? [] : body.segments;
  if (!Array.isArray(rawSegments) || rawSegments.length > MAX_CATALOG_SEGMENTS) {
    return { error: `segments must be an array of at most ${MAX_CATALOG_SEGMENTS} entries` };
  }
  const segments = [];
  const seenSegs = new Set();
  for (let i = 0; i < rawSegments.length; i++) {
    const checked = validateSegment(rawSegments[i], i, productKey);
    if (checked.error) return checked;
    if (seenSegs.has(checked.value.segment)) return { error: `Duplicate catalog segment: ${checked.value.segment}` };
    seenSegs.add(checked.value.segment);
    segments.push(checked.value);
  }

  return { value: { items, segments } };
}

/**
 * 檢查並正規化目錄內所有 `kind: "uri"` 項目的網址（必須符合產品登記的 url_domains）。
 *
 * @param {{items: object[], segments: object[]}} catalog 已通過 validateCatalog 的目錄
 * @param {unknown} urlDomains 產品的 url_domains
 * @returns {{ok: true, value: {items: object[], segments: object[]}} | {ok: false}} 檢查結果
 */
export function checkCatalogUrls(catalog, urlDomains) {
  const items = [];
  for (const item of catalog.items) {
    if (item.kind === "uri") {
      const checked = checkActionUrl(item.url, urlDomains);
      if (!checked.ok) return { ok: false };
      items.push({ ...item, url: checked.url });
    } else {
      items.push(item);
    }
  }
  return { ok: true, value: { items, segments: [...catalog.segments] } };
}

function asCatalog(raw) {
  if (!isPlainObject(raw)) return { items: [], segments: [] };
  return {
    items: Array.isArray(raw.items) ? raw.items : [],
    segments: Array.isArray(raw.segments) ? raw.segments : [],
  };
}

/**
 * 合併產品預設目錄與連結級目錄：同 id／同 segment 由連結級原地覆蓋，新增的附加於後。
 *
 * @param {object|null|undefined} productCatalog 產品預設目錄
 * @param {object|null|undefined} linkCatalog 連結自訂目錄
 * @returns {{items: object[], segments: object[]}} 合併後的有效目錄
 */
export function mergeCatalog(productCatalog, linkCatalog) {
  const base = asCatalog(productCatalog);
  const over = asCatalog(linkCatalog);

  const overItemMap = new Map(over.items.map((x) => [x.id, x]));
  const items = base.items.map((x) => (overItemMap.has(x.id) ? overItemMap.get(x.id) : x));
  const baseIds = new Set(base.items.map((x) => x.id));
  for (const x of over.items) {
    if (!baseIds.has(x.id)) items.push(x);
  }

  const overSegMap = new Map(over.segments.map((s) => [s.segment, s]));
  const segments = base.segments.map((s) => (overSegMap.has(s.segment) ? overSegMap.get(s.segment) : s));
  const baseSegs = new Set(base.segments.map((s) => s.segment));
  for (const s of over.segments) {
    if (!baseSegs.has(s.segment)) segments.push(s);
  }

  return { items, segments };
}

function resolveOneItem(item, link, { identityVerified, liffUrl }) {
  const scopes = Array.isArray(link.scopes) ? link.scopes : [];
  const base = {
    id: item.id,
    kind: item.kind,
    label: item.label,
    description: item.description ?? null,
    action: item.kind === "postback" ? item.action : null,
  };

  if (item.kind === "postback") {
    if (!link.productKey || !scopes.includes("events:receive")) {
      return { ...base, available: false, unavailable_reason: "missing_scope", line_action: null };
    }
    const data = buildCatalogPostbackData(link.productKey, item.action, item.params);
    if (data.length > MAX_POSTBACK_DATA) return null;
    return {
      ...base,
      available: true,
      unavailable_reason: null,
      line_action: { type: "postback", data, label: item.label },
    };
  }

  if (item.kind === "identity") {
    if (!link.productKey || !scopes.includes("identity:read")) {
      return { ...base, available: false, unavailable_reason: "missing_scope", line_action: null };
    }
    if (!identityVerified || !liffUrl) {
      return { ...base, available: false, unavailable_reason: "identity_not_verified", line_action: null };
    }
    let u;
    try {
      u = new URL(liffUrl);
    } catch {
      return { ...base, available: false, unavailable_reason: "identity_not_verified", line_action: null };
    }
    u.searchParams.append("p", link.productKey);
    if (item.to) u.searchParams.append("to", item.to);
    return {
      ...base,
      available: true,
      unavailable_reason: null,
      line_action: { type: "uri", uri: u.toString(), label: item.label },
    };
  }

  if (item.kind === "uri") {
    const checked = checkActionUrl(item.url, link.urlDomains);
    if (!checked.ok) return null;
    return {
      ...base,
      available: true,
      unavailable_reason: null,
      line_action: { type: "uri", uri: checked.url, label: item.label },
    };
  }

  return null;
}

/**
 * 組出 LM 後台（Rich Menu 編輯器、備用訊息、分眾選單）直接可用的產品能力清單。
 *
 * @param {{links: object[], identityChannel: {liffUrl?: string|null, verifiedAt?: number|null}|null}} input 連結與身分設定
 * @returns {{identity_verified: boolean, products: object[]}} 解析結果
 */
export function resolveBotCatalog({ links, identityChannel }) {
  const identityVerified = Boolean(
    identityChannel && identityChannel.verifiedAt !== null && identityChannel.verifiedAt !== undefined && identityChannel.liffUrl
  );
  const liffUrl = identityVerified ? identityChannel.liffUrl : null;

  const products = [];
  for (const link of Array.isArray(links) ? links : []) {
    if (!link || link.productDisabled) continue;
    const merged = mergeCatalog(link.productCatalog, link.linkCatalog);
    const items = [];
    for (const item of merged.items) {
      const resolved = resolveOneItem(item, link, { identityVerified, liffUrl });
      if (resolved) items.push(resolved);
    }
    const scopes = Array.isArray(link.scopes) ? link.scopes : [];
    const segments = link.productKey && scopes.includes("segments:write")
      ? merged.segments.map((s) => ({
          segment: s.segment,
          value: `${link.productKey}:${s.segment}`,
          label: s.label,
        }))
      : [];

    products.push({
      link_id: link.linkId,
      product_id: link.productId,
      product_key: link.productKey ?? null,
      product_name: link.productName || link.productId,
      items,
      segments,
    });
  }

  return { identity_verified: identityVerified, products };
}
