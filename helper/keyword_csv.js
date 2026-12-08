/**
 * CSV → 關鍵字匯入（關鍵字頁「CSV 匯入」）
 *
 * 格式：關鍵字,回覆文字[,標籤（用 ; 或 、 分隔）]；第一列可以是標題列。
 * 同一個關鍵字出現多列 → 一則關鍵字、多則文字回覆（LINE 一次最多回 5 則）。
 * 純函式，前端用來預覽，後端 /keyword/import 會再檢查一次。
 */

export const MAX_REPLIES = 5;
export const MAX_TEXT = 5000;

/** RFC 4180 風格：引號、欄位內逗號／換行、"" 跳脫、BOM、CRLF；空白列略過 */
export function parseCsv(text) {
    const src = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < src.length; i++) {
        const c = src[i];
        if (quoted) {
            if (c === '"') {
                if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
            } else field += c;
            continue;
        }
        if (c === '"' && field === '') { quoted = true; continue; }
        if (c === ',') { row.push(field); field = ''; continue; }
        if (c === '\r') continue;
        if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
        field += c;
    }
    row.push(field);
    rows.push(row);
    return rows.filter(r => r.some(cell => cell.trim() !== ''));
}

const HEADER_WORDS = new Set(['關鍵字', 'keyword', '关键字']);

/**
 * @param {string[][]} rows parseCsv 的結果
 * @returns {{items: Array<{keyword:string, replies:Array<{type:'text',text:string}>, addTags:string[]}>, errors: Array<{line:number, reason:string}>}}
 */
export function buildKeywordImport(rows) {
    const items = [];
    const byKeyword = new Map();
    const errors = [];
    (Array.isArray(rows) ? rows : []).forEach((row, index) => {
        const line = index + 1;
        const keyword = String(row[0] ?? '').trim();
        const text = String(row[1] ?? '').trim();
        if (index === 0 && HEADER_WORDS.has(keyword.toLowerCase())) return;
        if (!keyword) { errors.push({ line, reason: '沒有關鍵字' }); return; }
        if (!text) { errors.push({ line, reason: `「${keyword}」沒有回覆文字` }); return; }
        if (text.length > MAX_TEXT) { errors.push({ line, reason: `「${keyword}」的回覆超過 ${MAX_TEXT} 字` }); return; }

        let item = byKeyword.get(keyword);
        if (!item) {
            item = { keyword, replies: [], addTags: [] };
            byKeyword.set(keyword, item);
            items.push(item);
        }
        if (item.replies.length >= MAX_REPLIES) {
            errors.push({ line, reason: `「${keyword}」超過 ${MAX_REPLIES} 則回覆（LINE 一次最多回 ${MAX_REPLIES} 則）` });
            return;
        }
        item.replies.push({ type: 'text', text });
        for (const tag of String(row[2] ?? '').split(/[;；、]/)) {
            const t = tag.trim();
            if (t && !item.addTags.includes(t)) item.addTags.push(t);
        }
    });
    return { items, errors };
}
