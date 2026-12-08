/**
 * 設定匯出／匯入（把 OA1 的設定搬到 OA2）
 *
 * Tim 2026-12-08 的兩個決定：
 *   1. Bridge 相關（px: postback、LIFF 連結、聯絡攝影師）保留原設定，標成「待處理」。
 *      新帳號接上 IP 之前它們不會動，但內容不改，接上之後就能用。
 *   2. 一律新增、不覆蓋：目標帳號已有的東西一筆都不動。同 id 跳過；
 *      不同 id 同名加「（匯入）」；同觸發詞的關鍵字跳過（同觸發詞等於覆蓋）。
 *
 * 不搬：會員、會員標籤、統計、訊息紀錄（那是這個帳號自己的人，不是設定）、
 * token 與 channel secret（檔案會被下載、轉寄，不能帶祕密）。
 *
 * 這個檔案只放純函式與 Rich Menu 的 LINE 呼叫；KV 讀寫在 handler/settings_transfer.js。
 */
import {
    createRichMenu,
    uploadRichMenuImage,
    deleteRichMenuQuietly,
    fetchAliasList,
    getDefaultRichMenuId,
    lineError,
    validateMenuShape,
} from '../handler/richmenu.js';

export const BUNDLE_FORMAT = 'lm-settings';
export const BUNDLE_VERSION = 1;

const LINE_API = 'https://api.line.me/v2/bot';
const LINE_DATA_API = 'https://api-data.line.me/v2/bot';

/** 帶 id 的清單型資源 */
const ID_LISTS = ['flexList', 'images', 'imagemaps', 'quickReplies'];
/** 單一物件型資源：目標已有就保留目標的 */
const SINGLES = ['welcome', 'tierConfig'];

/** bundle.settings 會帶的全部資源（順序也是報告的順序） */
export const SETTING_RESOURCES = ['keywords', ...ID_LISTS, ...SINGLES, 'tags', 'segmentedRichMenuRules'];

const IMPORT_SUFFIX = '（匯入）';
const ALIAS_MAX = 32;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const asList = (v) => (Array.isArray(v) ? v : []);

function displayName(type, item) {
    if (type === 'keywords') return item.keyword;
    if (type === 'welcome') return '歡迎訊息';
    if (type === 'tierConfig') return '等級設定';
    if (type === 'segmentedRichMenuRules') {
        const m = isObj(item.match) ? item.match : {};
        return m.tag !== undefined ? `標籤 ${m.tag}` : `分眾 ${m.segment ?? ''}`;
    }
    return item.name || item.altText || item.id || '（未命名）';
}

/** 不同 id 同名時取一個沒被用過的名字 */
function uniqueName(name, taken) {
    let candidate = `${name}${IMPORT_SUFFIX}`;
    let n = 2;
    while (taken.has(candidate)) candidate = `${name}${IMPORT_SUFFIX.slice(0, -1)}${n++}）`;
    return candidate;
}

/**
 * 合併：target 是目標帳號現有的設定，incoming 是檔案裡的。
 *
 * @returns {{next: Object, changed: string[], report: {added: Object<string,number>, skipped: Array, renamed: Array}}}
 */
export function mergeSettings(target, incoming) {
    const t = isObj(target) ? target : {};
    const src = isObj(incoming) ? incoming : {};
    const next = {};
    const changed = new Set();
    const report = { added: {}, skipped: [], renamed: [] };
    const add = (type) => { report.added[type] = (report.added[type] || 0) + 1; changed.add(type); };
    const skip = (type, item, reason) => report.skipped.push({ type, name: displayName(type, item), reason });

    // 帶 id 的清單
    for (const type of ID_LISTS) {
        const list = asList(t[type]).slice();
        const ids = new Set(list.filter(isObj).map(x => x.id).filter(Boolean));
        const names = new Set(list.filter(isObj).map(x => x.name).filter(Boolean));
        for (const item of asList(src[type])) {
            if (!isObj(item)) continue;
            if (item.id && ids.has(item.id)) { skip(type, item, 'same_id'); continue; }
            let copy = { ...item };
            if (copy.name && names.has(copy.name)) {
                const to = uniqueName(copy.name, names);
                report.renamed.push({ type, from: copy.name, to });
                copy = { ...copy, name: to };
            }
            list.push(copy);
            if (copy.id) ids.add(copy.id);
            if (copy.name) names.add(copy.name);
            add(type);
        }
        next[type] = list;
    }

    // 關鍵字：觸發詞相同就跳過
    const keywords = asList(t.keywords).slice();
    const words = new Set(keywords.filter(isObj).map(k => k.keyword));
    for (const item of asList(src.keywords)) {
        if (!isObj(item) || typeof item.keyword !== 'string') continue;
        if (words.has(item.keyword)) { skip('keywords', item, 'same_keyword'); continue; }
        keywords.push({ ...item });
        words.add(item.keyword);
        add('keywords');
    }
    next.keywords = keywords;

    // 單一物件
    for (const type of SINGLES) {
        const mine = t[type];
        const theirs = src[type];
        if (mine !== null && mine !== undefined) {
            next[type] = mine;
            if (theirs !== null && theirs !== undefined) skip(type, theirs, 'exists');
        } else if (theirs !== null && theirs !== undefined) {
            next[type] = theirs;
            add(type);
        } else {
            next[type] = mine ?? null;
        }
    }

    // 標籤：聯集，加上匯入的關鍵字用到的標籤
    const tags = asList(t.tags).slice();
    const tagSet = new Set(tags);
    const wanted = [...asList(src.tags)];
    for (const k of asList(src.keywords)) {
        if (!isObj(k)) continue;
        wanted.push(...asList(k.addTags), ...asList(k.removeTags));
    }
    for (const raw of wanted) {
        const tag = typeof raw === 'string' ? raw.trim() : '';
        if (!tag || tagSet.has(tag)) continue;
        tags.push(tag);
        tagSet.add(tag);
        changed.add('tags');
    }
    next.tags = tags;

    // 分眾規則：附加；完全相同的不重複
    const rules = asList(t.segmentedRichMenuRules).slice();
    const seen = new Set(rules.map(r => JSON.stringify(r)));
    for (const rule of asList(src.segmentedRichMenuRules)) {
        if (!isObj(rule)) continue;
        const key = JSON.stringify(rule);
        if (seen.has(key)) { skip('segmentedRichMenuRules', rule, 'exists'); continue; }
        rules.push(rule);
        seen.add(key);
        add('segmentedRichMenuRules');
    }
    next.segmentedRichMenuRules = rules;

    return { next, changed: [...changed], report };
}

/**
 * 一個值裡面有沒有新帳號接上之前不會動的東西。回傳第一個找到的原因。
 *   bridge   px: postback（交給 IP 處理）
 *   contact  lm:contact（聯絡攝影師，要先在新帳號設好通知對象）
 *   liff     LIFF 連結（LIFF 綁在 channel 上，換帳號要換新的 LIFF ID）
 */
function pendingReason(value) {
    let found = null;
    const walk = (v) => {
        if (found) return;
        if (typeof v === 'string') {
            if (v.startsWith('px:')) found = 'bridge';
            else if (v.startsWith('lm:contact')) found = 'contact';
            else if (v.includes('liff.line.me/') || v.startsWith('line://app/')) found = 'liff';
            return;
        }
        if (Array.isArray(v)) { for (const x of v) walk(x); return; }
        if (isObj(v)) for (const x of Object.values(v)) walk(x);
    };
    walk(value);
    return found;
}

/**
 * 列出待處理的項目。內容不改 —— 只是告訴使用者哪幾筆接上 IP 之前不會動。
 *
 * @param {Object} settings bundle.settings 的形狀，可另帶 flows、richmenus
 * @returns {Array<{type: string, name: string, reason: string}>}
 */
export function findPending(settings) {
    const s = isObj(settings) ? settings : {};
    const out = [];
    for (const [type, value] of Object.entries(s)) {
        const items = Array.isArray(value) ? value : (value === null || value === undefined ? [] : [value]);
        for (const item of items) {
            if (!isObj(item)) continue;
            const reason = pendingReason(item);
            if (reason) out.push({ type, name: displayName(type, item), reason });
        }
    }
    return out;
}

/** 深層替換：只換「整個字串完全等於」map 裡某個 key 的值 */
export function remapStrings(value, map) {
    if (typeof value === 'string') return map.has(value) ? map.get(value) : value;
    if (Array.isArray(value)) return value.map(v => remapStrings(v, map));
    if (isObj(value)) {
        const out = {};
        for (const [k, v] of Object.entries(value)) out[k] = remapStrings(v, map);
        return out;
    }
    return value;
}

/** 目標帳號已用掉這個別名時，取一個沒用過的（LINE 別名上限 32 字） */
export function importAliasFor(alias, taken) {
    if (!taken.has(alias)) return alias;
    for (let n = 1; ; n++) {
        const suffix = n === 1 ? '_imp' : `_imp${n}`;
        const candidate = alias.slice(0, ALIAS_MAX - suffix.length) + suffix;
        if (!taken.has(candidate)) return candidate;
    }
}

// ── Rich Menu（只存在 LINE 上，要經 API 讀寫）──

function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
}

function fromBase64(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

/**
 * 讀出這個帳號的全部 Rich Menu：設定、圖、別名、是不是預設。
 * 圖讀不到的選單照樣列出（image: null），匯入時會被列成錯誤，而不是整份匯出失敗。
 */
export async function exportRichMenus(token) {
    const res = await fetch(`${LINE_API}/richmenu/list`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw await lineError(res, '讀取選單列表失敗');
    const { richmenus = [] } = await res.json();
    const aliases = await fetchAliasList(token).catch(() => []);
    const defaultId = await getDefaultRichMenuId(token);

    const out = [];
    for (const m of richmenus) {
        let image = null;
        try {
            const img = await fetch(`${LINE_DATA_API}/richmenu/${m.richMenuId}/content`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            if (img.ok) {
                image = { type: img.headers.get('content-type') || 'image/png', base64: toBase64(await img.arrayBuffer()) };
            }
        } catch {
            image = null;
        }
        const alias = aliases.find(a => a.richMenuId === m.richMenuId);
        out.push({
            richMenuId: m.richMenuId,
            name: m.name,
            size: m.size,
            selected: m.selected === true,
            chatBarText: m.chatBarText,
            areas: m.areas || [],
            alias: alias ? alias.richMenuAliasId : '',
            isDefault: m.richMenuId === defaultId,
            image,
        });
    }
    return out;
}

async function createAlias(aliasId, richMenuId, token) {
    const res = await fetch(`${LINE_API}/richmenu/alias`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ richMenuAliasId: aliasId, richMenuId }),
    });
    if (!res.ok) throw await lineError(res, '建立別名失敗');
}

/**
 * 在目標帳號重建選單。永遠不設預設選單 —— 那會立刻換掉所有好友看到的選單，
 * 要使用者自己確認過再按。
 *
 * @returns {Promise<{idMap: Map<string,string>, created: Array, errors: Array, aliasRenamed: Array, sourceDefault: string|null, brokenSwitches: Array}>}
 */
export async function importRichMenus(menus, token) {
    const list = asList(menus).filter(isObj);
    const result = { idMap: new Map(), created: [], errors: [], aliasRenamed: [], sourceDefault: null, brokenSwitches: [] };
    if (list.length === 0) return result;

    const existing = await fetchAliasList(token);
    const taken = new Set(existing.map(a => a.richMenuAliasId));

    // 先決定每個別名在目標帳號叫什麼，切換按鈕才能一起改
    const aliasMap = new Map();
    for (const m of list) {
        if (!m.alias) continue;
        const to = importAliasFor(m.alias, taken);
        taken.add(to);
        aliasMap.set(m.alias, to);
        if (to !== m.alias) result.aliasRenamed.push({ from: m.alias, to });
    }

    const createdAliases = new Set();
    for (const m of list) {
        if (m.isDefault) result.sourceDefault = m.name || m.richMenuId;
        let createdId = null;
        try {
            if (!m.image || typeof m.image.base64 !== 'string' || m.image.base64 === '') {
                throw new Error('檔案裡沒有這個選單的圖');
            }
            const areas = asList(m.areas).map(a => {
                const action = isObj(a) && isObj(a.action) ? a.action : null;
                if (action && action.type === 'richmenuswitch' && aliasMap.has(action.richMenuAliasId)) {
                    return { ...a, action: { ...action, richMenuAliasId: aliasMap.get(action.richMenuAliasId) } };
                }
                return a;
            });
            const size = isObj(m.size) ? m.size : {};
            const item = {
                name: m.name,
                diamention: [size.width, size.height],
                selected: m.selected === true,
                chatBarText: m.chatBarText,
                areas,
            };
            validateMenuShape(item);
            createdId = await createRichMenu(item, token);
            const bytes = fromBase64(m.image.base64);
            await uploadRichMenuImage(createdId, { type: m.image.type || 'image/png', arrayBuffer: async () => bytes }, token);
            if (m.alias) {
                await createAlias(aliasMap.get(m.alias), createdId, token);
                createdAliases.add(aliasMap.get(m.alias));
            }
            result.idMap.set(m.richMenuId, createdId);
            result.created.push({ name: m.name, richMenuId: createdId, alias: m.alias ? aliasMap.get(m.alias) : '' });
        } catch (err) {
            if (createdId) await deleteRichMenuQuietly(createdId, token);
            result.errors.push({ name: m.name || m.richMenuId, error: err.message });
        }
    }

    // 切換按鈕指向的選單沒建成：按了不會動
    const allAliases = new Set([...existing.map(a => a.richMenuAliasId), ...createdAliases]);
    for (const c of result.created) {
        const src = list.find(m => result.idMap.get(m.richMenuId) === c.richMenuId);
        for (const a of asList(src && src.areas)) {
            const action = isObj(a) && isObj(a.action) ? a.action : null;
            if (!action || action.type !== 'richmenuswitch') continue;
            const target = aliasMap.get(action.richMenuAliasId) || action.richMenuAliasId;
            if (!allAliases.has(target)) result.brokenSwitches.push({ name: c.name, alias: target });
        }
    }
    return result;
}
