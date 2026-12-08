/**
 * Flow Designer 右鍵「新增節點」的「選現有的」清單。
 *
 * 純函式：只看 dataLoader.cache，不碰 DOM／網路，方便測試。
 * 欄位和屬性面板的 renderResourceSelector 一致（同一個值丟給 selectXxx 就能載入）。
 */

/** 節點類型 → 它能選的現有資源、載入它的 FlowDesigner 方法、dataLoader 的載入函式 */
export const EXISTING_SOURCES = {
    richmenu: { cacheKey: 'richmenus', loader: 'loadRichmenus', select: 'selectRichmenu', idField: 'richMenuId', nameFields: ['name'] },
    keyword: { cacheKey: 'keywords', loader: 'loadKeywords', select: 'selectKeyword', idField: 'keyword', nameFields: ['keyword'] },
    message_flex: { cacheKey: 'flexMessages', loader: 'loadFlexMessages', select: 'selectFlex', idField: 'id', nameFields: ['title', 'name', 'altText'] },
    message_imagemap: { cacheKey: 'imagemaps', loader: 'loadImagemaps', select: 'selectImagemap', idField: 'baseUrl', nameFields: ['altText', 'name'] },
};

/** 這種節點能不能選現有的 */
export function hasExistingSource(nodeType) {
    return Object.prototype.hasOwnProperty.call(EXISTING_SOURCES, nodeType);
}

/**
 * @param {string} nodeType
 * @param {object} cache dataLoader.cache
 * @param {string} [query] 搜尋字（不分大小寫，比對名稱）
 * @returns {Array<{value: string, label: string}>}
 */
export function existingChoices(nodeType, cache, query = '') {
    const src = EXISTING_SOURCES[nodeType];
    if (!src) return [];
    const list = cache && Array.isArray(cache[src.cacheKey]) ? cache[src.cacheKey] : [];
    const q = String(query || '').trim().toLowerCase();
    const out = [];
    const seen = new Set();
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const value = item[src.idField];
        if (typeof value !== 'string' || value === '' || seen.has(value)) continue;
        const name = src.nameFields.map(f => item[f]).find(v => typeof v === 'string' && v.trim() !== '') || value;
        if (q && !name.toLowerCase().includes(q)) continue;
        seen.add(value);
        out.push({ value, label: name });
    }
    return out;
}
