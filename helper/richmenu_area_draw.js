/**
 * Flow Designer：在 Rich Menu 圖上畫新框（Tim 2026-12-08，做法 A：畫框時就選要接什麼）。
 * 這裡只有規則（座標換算、能不能放、接的東西填好沒），畫面在 js/flow_designer.js 的 drawRichmenuAreas。
 * 新框寫回 LINE 走原本的 planRichMenuWriteBack（helper/flow_bridge.js）。
 */

/** LINE 一個 Rich Menu 最多 20 格 */
export const MAX_RICHMENU_AREAS = 20;
/** 太小的框手機上按不到，也多半是誤點 */
export const MIN_AREA_SIZE = 50;

/**
 * 新框可以接的節點（和 actionForFlowNode 能轉成按鈕動作的一致）。
 * viaKeyword：按鈕裝不下訊息本身，中間自動夾一個「只限按鈕」的關鍵字（lm:reply），客人打字不會觸發。
 */
export const NEW_AREA_TARGETS = [
    { type: 'message_text', label: '文字訊息', input: 'textarea', placeholder: '按了要回的文字', viaKeyword: true },
    { type: 'message_imagemap', label: 'Imagemap', input: 'select', canCreate: true, viaKeyword: true },
    { type: 'message_flex', label: 'Flex 訊息', input: 'select', canCreate: true },
    { type: 'keyword', label: '關鍵字（打字也會觸發）', input: 'text', placeholder: '輸入關鍵字（新的或現有的）' },
    { type: 'url', label: '網址', input: 'text', placeholder: 'https://' },
    { type: 'richmenu', label: '切換到另一個選單', input: 'select', canCreate: true },
];

/** 文字訊息上限（LINE） */
const MAX_TEXT = 5000;

/**
 * 夾在按鈕和訊息中間的關鍵字名稱：「按鈕-」＋ 6 碼，不和現有的重複。
 * 按鈕的暗號是 lm:reply?key=<編碼後的名稱>，LINE 限 300 字元、我們限 64，所以不能用長的中文。
 */
export function buttonKeywordName(existing, rand = () => Math.random().toString(36).slice(2, 8).padEnd(6, '0')) {
    const taken = new Set(existing || []);
    for (let i = 0; i < 50; i++) {
        const name = `按鈕-${rand()}`;
        if (!taken.has(name)) return name;
    }
    return `按鈕-${Date.now().toString(36).slice(-6)}`;
}

/** 選單裡「新建」的值：先建空白節點，再從節點屬性「到編輯器新建」 */
export const NEW_BLANK = '__new__';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * 畫面上的拖拉（圖片左上角為原點的像素）→ 選單座標。
 * @param {{x:number,y:number}} a 起點  @param {{x:number,y:number}} b 終點
 * @param {number} scale 顯示寬度 / 選單寬度
 */
export function toMenuRect(a, b, scale, size) {
    if (!(scale > 0) || !size) return null;
    const x1 = clamp(Math.round(Math.min(a.x, b.x) / scale), 0, size.width);
    const y1 = clamp(Math.round(Math.min(a.y, b.y) / scale), 0, size.height);
    const x2 = clamp(Math.round(Math.max(a.x, b.x) / scale), 0, size.width);
    const y2 = clamp(Math.round(Math.max(a.y, b.y) / scale), 0, size.height);
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

function overlaps(a, b) {
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** 一個新框能不能放；可以 → null，不行 → 原因 */
export function newAreaProblem(rect, others, size) {
    if (!rect || rect.width < MIN_AREA_SIZE || rect.height < MIN_AREA_SIZE) return '框太小，手機上按不到';
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > size.width || rect.y + rect.height > size.height) return '框超出選單圖片';
    if ((others || []).some(o => o && overlaps(rect, o))) return '和其他框重疊（重疊的地方 LINE 不一定按到哪一格）';
    return null;
}

/** 新框接的東西填好沒；好了 → null */
export function newAreaTargetProblem(target) {
    const t = NEW_AREA_TARGETS.find(x => x.type === (target && target.type));
    if (!t) return '這種節點不能當按鈕';
    const value = typeof target.value === 'string' ? target.value.trim() : '';
    if (t.type === 'keyword' && !value) return '要填關鍵字';
    if (t.type === 'message_text' && !value) return '要填文字';
    if (t.type === 'message_text' && value.length > MAX_TEXT) return `文字最多 ${MAX_TEXT} 字`;
    if (t.type === 'url' && !/^https:\/\/\S+$/i.test(value)) return '網址要是 https:// 開頭';
    if (t.input === 'select' && !value) return `要選一個${t.label}`;
    return null;
}

/**
 * 整批檢查。
 * @param {Array<{bounds:object,target:{type:string,value:string}}>} areas 新框
 * @param {Array<{bounds:object}>} existing 選單上原本的格
 * @returns {Array<{index:number,message:string}>} index -1 = 整批的問題
 */
export function validateNewAreas(areas, existing, size) {
    const errors = [];
    const list = Array.isArray(areas) ? areas : [];
    const placed = (Array.isArray(existing) ? existing : []).map(b => b && b.bounds).filter(Boolean);
    if (placed.length + list.length > MAX_RICHMENU_AREAS) {
        errors.push({ index: -1, message: `一個選單最多 ${MAX_RICHMENU_AREAS} 格（原本 ${placed.length} 格，新畫 ${list.length} 格）` });
    }
    list.forEach((area, i) => {
        const where = newAreaProblem(area && area.bounds, placed, size);
        const what = where ? null : newAreaTargetProblem(area && area.target);
        if (where || what) errors.push({ index: i, message: `新框 ${i + 1}：${where || what}` });
        if (area && area.bounds) placed.push(area.bounds);
    });
    return errors;
}
