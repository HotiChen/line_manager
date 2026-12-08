/**
 * 清單型設定（Flex、圖文訊息）一筆一筆存（Tim 2026-12-08）。
 *
 * KV 裡仍是一整份陣列（讀的地方不用改），但寫的時候只換掉那一筆，
 * 並用每筆的 rev 擋住「兩個人同時改，後存的把先存的蓋掉」：
 * 存檔帶「開始改的時候看到的 rev」，跟 KV 裡的不同就回 conflict。
 * 舊資料沒有 rev 當成 0。
 *
 * KV 沒有交易，讀→比→寫之間仍有極短的空窗；這裡擋的是「畫面開了一陣子才存」
 * 這種常見情況，不是同一毫秒的兩次寫入。
 */

const revOf = (item) => (item && Number.isInteger(item.rev) ? item.rev : 0);

/**
 * @param {Array} list   KV 裡目前的清單
 * @param {object} item  要存的那一筆（key 由 keyOf 算）
 * @param {number|null} baseRev  開始改時的 rev；null／undefined = 新的
 * @returns {{status:'ok', list, item} | {status:'conflict', current} | {status:'gone'}}
 */
export function saveOne(list, item, baseRev, keyOf) {
    const key = keyOf(item);
    const index = list.findIndex(i => i && keyOf(i) === key);
    const isNew = baseRev === null || baseRev === undefined;
    if (isNew) {
        if (index >= 0) return { status: 'conflict', current: list[index] };
        const saved = { ...item, rev: 1 };
        return { status: 'ok', list: [...list, saved], item: saved };
    }
    if (index < 0) return { status: 'gone' };
    if (revOf(list[index]) !== baseRev) return { status: 'conflict', current: list[index] };
    const saved = { ...item, rev: baseRev + 1 };
    const next = list.slice();
    next[index] = saved;
    return { status: 'ok', list: next, item: saved };
}

export function removeOne(list, key, baseRev, keyOf) {
    const index = list.findIndex(i => i && keyOf(i) === key);
    if (index < 0) return { status: 'gone' };
    if (revOf(list[index]) !== baseRev) return { status: 'conflict', current: list[index] };
    return { status: 'ok', list: list.filter((_, i) => i !== index) };
}

/**
 * 整份覆寫的舊端點（/flex/sync、Flow 寫回的 /imagemap/save）也要讓 rev 往上，
 * 不然開著的 per-item 編輯器不知道內容被改過。送進來的 rev 不算數。
 */
export function carryRevs(before, next, keyOf) {
    const old = new Map();
    for (const i of before) if (i) old.set(keyOf(i), i);
    const strip = (i) => { const { rev: _rev, ...rest } = i; return JSON.stringify(rest); };
    return next.map(item => {
        if (!item || typeof item !== 'object') return item;
        const prev = old.get(keyOf(item));
        if (!prev) return { ...item, rev: 1 };
        const rev = revOf(prev);
        return { ...item, rev: strip(prev) === strip(item) ? rev : rev + 1 };
    });
}
