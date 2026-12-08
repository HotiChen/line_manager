/**
 * 圖文訊息（Imagemap）編輯器第 4 步（Tim 2026-12-08）的純資料操作：不碰 DOM。
 *
 * 座標都是圖片的像素（baseSize，寬固定 1040），畫面上再換算成百分比。
 * LINE 的限制：https://developers.line.biz/en/reference/messaging-api/#imagemap-message
 *   - baseSize.width 1040；altText 必填、400 字內；actions 1–50 個
 *   - action 只收 uri（linkUri）／message（text，400 字內）／clipboard；postback 整則退回
 */
export const BASE_WIDTH = 1040;
export const MAX_AREAS = 50;
export const MAX_TEXT = 400;
export const MIN_SIDE = 20; // 拉角落縮小時的下限（畫面上至少點得到）
const URI_RE = /^(https?:\/\/|line:\/\/|tel:)/;

const round = Math.round;

export function clampRect(r, size) {
    const x = Math.min(Math.max(0, round(r.x)), size.width - 1);
    const y = Math.min(Math.max(0, round(r.y)), size.height - 1);
    const width = Math.max(1, Math.min(round(r.width), size.width - x));
    const height = Math.max(1, Math.min(round(r.height), size.height - y));
    return { x, y, width, height };
}

/** 從按下的點拖到放開的點（任何方向） */
export function rectFromPoints(a, b, size) {
    const x1 = Math.max(0, Math.min(a.x, b.x)), y1 = Math.max(0, Math.min(a.y, b.y));
    const x2 = Math.min(size.width, Math.max(a.x, b.x)), y2 = Math.min(size.height, Math.max(a.y, b.y));
    const x = round(x1), y = round(y1);
    return { x, y, width: round(x2) - x, height: round(y2) - y };
}

export function moveRect(r, dx, dy, size) {
    const x = Math.min(Math.max(0, round(r.x + dx)), size.width - r.width);
    const y = Math.min(Math.max(0, round(r.y + dy)), size.height - r.height);
    return { x, y, width: r.width, height: r.height };
}

/** 拉右下角 */
export function resizeRect(r, dw, dh, size) {
    const width = Math.min(Math.max(MIN_SIDE, round(r.width + dw)), size.width - r.x);
    const height = Math.min(Math.max(MIN_SIDE, round(r.height + dh)), size.height - r.y);
    return { x: r.x, y: r.y, width, height };
}

/** 點到哪一格（重疊時後面的優先，跟 LINE 一樣）；沒有 → -1 */
export function hitTest(actions, x, y) {
    for (let i = actions.length - 1; i >= 0; i--) {
        const a = actions[i] && actions[i].area;
        if (!a) continue;
        if (x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height) return i;
    }
    return -1;
}

export function newArea(rect) {
    return { area: rect, type: 'message', text: '' };
}

/** 快速分格：cols × rows 平均切，最後一欄／列補滿除不盡的像素 */
export function gridAreas(size, cols, rows) {
    const w = Math.floor(size.width / cols), h = Math.floor(size.height / rows);
    const out = [];
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const x = c * w, y = r * h;
            out.push(newArea({
                x, y,
                width: c === cols - 1 ? size.width - x : w,
                height: r === rows - 1 ? size.height - y : h,
            }));
        }
    }
    return out;
}

/** 舊資料：keyword → message（webhook 本來就這樣轉）、uri 的舊欄位 uri → linkUri、拿掉不屬於 LINE action 的欄位 */
export function normalizeAction(a) {
    if (!a || typeof a !== 'object') return a;
    if (a.type === 'keyword') return { area: a.area, type: 'message', text: a.text || a.keyword || '' };
    if (a.type === 'uri') {
        const out = { area: a.area, type: 'uri', linkUri: a.linkUri || a.uri || '' };
        if (a.label) out.label = a.label;
        return out;
    }
    if (a.type === 'message') {
        const out = { area: a.area, type: 'message', text: a.text || '' };
        if (a.label) out.label = a.label;
        return out;
    }
    return { ...a };
}

const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** {errors, warnings}，每筆 {index, message}；index -1 = 整則 */
export function imagemapProblems(item) {
    const errors = [];
    const warnings = [];
    const err = (index, message) => errors.push({ index, message });
    const alt = typeof item.altText === 'string' ? item.altText.trim() : '';
    if (!alt) err(-1, '要填名稱（客人通知列看到的文字）');
    else if (alt.length > MAX_TEXT) err(-1, `名稱最多 ${MAX_TEXT} 字（現在 ${alt.length} 字）`);
    if (typeof item.baseUrl !== 'string' || !item.baseUrl.startsWith('https://')) err(-1, '圖片還沒上傳');
    const size = item.baseSize;
    if (!size || !size.width || !size.height) err(-1, '讀不到圖片尺寸');
    else if (size.width !== BASE_WIDTH) err(-1, `寬度要是 ${BASE_WIDTH}（現在 ${size.width}）`);
    const actions = Array.isArray(item.actions) ? item.actions : [];
    if (!actions.length) err(-1, '至少要畫一個區域');
    if (actions.length > MAX_AREAS) err(-1, `最多 ${MAX_AREAS} 個區域（現在 ${actions.length} 個）`);

    actions.forEach((raw, i) => {
        const a = normalizeAction(raw);
        const r = a && a.area;
        if (!r || !(r.width > 0) || !(r.height > 0)) { err(i, '區域太小'); return; }
        if (size && size.width && (r.x < 0 || r.y < 0 || r.x + r.width > size.width || r.y + r.height > size.height)) err(i, '超出圖片範圍');
        if (a.type === 'message') {
            const t = a.text || '';
            if (!t.trim()) err(i, '要填客人點了送出的文字');
            else if (t.length > MAX_TEXT) err(i, `文字最多 ${MAX_TEXT} 字（現在 ${t.length} 字）`);
        } else if (a.type === 'uri') {
            if (!URI_RE.test(a.linkUri || '')) err(i, '網址要是 https://、http://、line:// 或 tel: 開頭');
        } else if (a.type !== 'clipboard') {
            err(i, `LINE 的圖文訊息不接受「${a.type}」，請改成傳送文字或開網址`);
        }
        for (let j = 0; j < i; j++) {
            const o = actions[j] && actions[j].area;
            if (o && o.width > 0 && o.height > 0 && overlaps(o, r)) {
                warnings.push({ index: i, message: `跟第 ${j + 1} 格重疊（客人點重疊的地方，以後面這格為準）` });
                break;
            }
        }
    });
    return { errors, warnings };
}

export function areaLabel(raw) {
    const a = normalizeAction(raw);
    if (a.type === 'message') return a.text ? `💬 ${a.text}` : '💬（未填）';
    if (a.type === 'uri') return a.linkUri ? `🔗 ${a.linkUri}` : '🔗（未填）';
    if (a.type === 'clipboard') return `📋 ${a.clipboardText || ''}`;
    return `⚠️ ${a.type}`;
}
