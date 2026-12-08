/**
 * 回覆編輯器（關鍵字、歡迎訊息共用，Tim 2026-12-08）的純資料操作：不碰 DOM，方便單元測試。
 *
 * 回覆的形狀（後端 worker_src/lib/line_client.js formatReplyMessage 只送這四種）：
 *   text      { type, text }
 *   flex      { type, id, title, altText }          後端用 id 回查 Flex 庫
 *   imagemap  { type, baseUrl, altText, baseSize, actions }  後端用 baseUrl 回查最新區域
 *   image     { type, url }                         https，先上傳到 /media/f/
 * 其他型別（舊資料的 uri／postback…）後端不送，編輯器標出來請人改。
 */
export const MAX_REPLIES = 5;
export const MAX_TEXT = 5000;
export const REPLY_TYPES = Object.freeze(['text', 'flex', 'imagemap', 'image']);
export const REPLY_LABELS = Object.freeze({ text: '文字', flex: 'Flex', imagemap: '圖文訊息', image: '圖片' });

export function newReply(type) {
    switch (type) {
        case 'text': return { type: 'text', text: '' };
        case 'flex': return { type: 'flex', id: '', title: '', altText: '' };
        case 'imagemap': return { type: 'imagemap', baseUrl: '' };
        case 'image': return { type: 'image', url: '' };
        default: return null;
    }
}

/** 舊資料的別名欄位統一（flexId → id、imagemapId → baseUrl），不改其他欄位 */
export function normalizeReply(reply) {
    if (!reply || typeof reply !== 'object') return reply;
    const r = { ...reply };
    if (r.type === 'flex' && !r.id && typeof r.flexId === 'string') { r.id = r.flexId; delete r.flexId; }
    if (r.type === 'imagemap' && !r.baseUrl && typeof r.imagemapId === 'string') { r.baseUrl = r.imagemapId; delete r.imagemapId; }
    return r;
}

export function addReply(list, type) {
    if (list.length >= MAX_REPLIES) return { error: `LINE 一次最多 ${MAX_REPLIES} 則回覆` };
    const r = newReply(type);
    if (!r) return { error: '不支援的回覆類型' };
    return { list: [...list, r], index: list.length };
}

export function removeReply(list, index) {
    return list.filter((_, i) => i !== index);
}

/** 把 from 那則移到 to 的位置（拖曳、上下移共用）；超出範圍就原樣 */
export function moveReply(list, from, to) {
    if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
    const next = list.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
}

/** 選了庫裡的 Flex／圖文訊息 → 寫進回覆（圖文訊息留快照，後端找不到時照快照送） */
export function pickFlex(flex) {
    const title = flex.title || flex.name || '';
    return { type: 'flex', id: flex.id, title, altText: flex.altText || title || 'Flex Message' };
}
export function pickImagemap(m) {
    const out = { type: 'imagemap', baseUrl: m.baseUrl, altText: m.altText || '圖文訊息', baseSize: m.baseSize, actions: m.actions || [] };
    if (out.baseSize === undefined) delete out.baseSize;
    return out;
}

/**
 * 存檔前檢查：回 [{index, message}]，index = -1 是整組的問題。
 * library：{ flexIds: Set|null, imagemapUrls: Set|null }；null = 還沒載入，不檢查「庫裡找不到」。
 */
export function replyIssues(replies, { min = 1, library = {} } = {}) {
    const issues = [];
    const list = Array.isArray(replies) ? replies : [];
    if (list.length < min) issues.push({ index: -1, message: `至少要 ${min} 則回覆` });
    if (list.length > MAX_REPLIES) issues.push({ index: -1, message: `LINE 一次最多 ${MAX_REPLIES} 則（現在 ${list.length} 則）` });
    list.forEach((raw, index) => {
        const r = normalizeReply(raw);
        const add = (message) => issues.push({ index, message });
        if (!r || !REPLY_TYPES.includes(r.type)) {
            add(`「${(r && r.type) || '未知'}」這種回覆 LINE 不會送出，請改成文字、Flex、圖文訊息或圖片`);
            return;
        }
        if (r.type === 'text') {
            const t = typeof r.text === 'string' ? r.text : '';
            if (!t.trim()) add('文字是空的');
            else if (t.length > MAX_TEXT) add(`文字最多 ${MAX_TEXT} 字（現在 ${t.length} 字）`);
        } else if (r.type === 'flex') {
            if (r.contents && typeof r.contents === 'object') return; // 舊資料直接帶內容
            if (!r.id) add('還沒選 Flex');
            else if (library.flexIds && !library.flexIds.has(r.id)) add(`Flex「${r.title || r.id}」已經不在 Flex 庫裡`);
        } else if (r.type === 'imagemap') {
            if (!r.baseUrl) add('還沒選圖文訊息');
            else if (library.imagemapUrls && !library.imagemapUrls.has(r.baseUrl)) add('這則圖文訊息已經不在圖文訊息庫裡（會照存的快照送）');
        } else if (r.type === 'image') {
            if (typeof r.url !== 'string' || !r.url.startsWith('https://')) add('圖片還沒上傳（要 https 網址）');
        }
    });
    return issues;
}

/** 只有「會讓 LINE 退回或送不出」的才擋存檔；圖文訊息不在庫裡只提醒 */
export function blockingIssues(issues) {
    return issues.filter(i => !/會照存的快照送/.test(i.message));
}

/** 列表上的一句話摘要 */
export function replySummary(raw) {
    const r = normalizeReply(raw);
    if (!r) return '';
    switch (r.type) {
        case 'text': return (r.text || '').replace(/\s+/g, ' ').slice(0, 30);
        case 'flex': return `Flex：${r.title || r.altText || r.id || '未選'}`;
        case 'imagemap': return `圖文訊息：${r.altText || '未選'}`;
        case 'image': return '圖片';
        default: return `（${r.type}，不會送出）`;
    }
}
