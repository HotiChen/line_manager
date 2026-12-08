/**
 * Flex 編輯器：每種元件有哪些屬性、能填什麼（照 LINE Messaging API 的 Flex Message 規格）。
 *
 * 右側屬性面板照這裡長出來；值不合法就不寫進 JSON（面板顯示錯誤），空值代表「用 LINE 預設」→ 刪掉該屬性。
 * 動作（action）、標籤（tags）、子元件不在這裡，另外處理。
 */

const SIZES = ['xxs', 'xs', 'sm', 'md', 'lg', 'xl', 'xxl', '3xl', '4xl', '5xl'];
const SPACES = ['none', 'xs', 'sm', 'md', 'lg', 'xl', 'xxl'];
const ALIGN = ['start', 'end', 'center'];
const GRAVITY = ['top', 'bottom', 'center'];
const POSITION = ['relative', 'absolute'];

const PX = /^\d+(\.\d+)?px$/;
const PCT = /^\d+(\.\d+)?%$/;
const COLOR = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RATIO = /^[1-9]\d*(\.\d+)?:[1-9]\d*(\.\d+)?$/;

/**
 * kind：
 *  enum     只能選 options
 *  sizeish  options 或 px（allowPct 時也可 %）
 *  color    #RRGGBB / #RRGGBBAA
 *  int      整數（min 起）
 *  bool     勾選
 *  text     任意文字（required 時不可空）
 *  url      https 網址
 *  ratio    寬:高
 */
const p = (key, label, kind, extra = {}) => Object.freeze({ key, label, kind, ...extra });

const layoutProps = [
    p('flex', '佔比 flex', 'int', { min: 0, group: 'layout' }),
    p('margin', '外距 margin', 'sizeish', { options: SPACES, group: 'layout' }),
    p('position', '定位 position', 'enum', { options: POSITION, group: 'layout' }),
    p('offsetTop', '上偏移', 'sizeish', { options: SPACES, allowPct: true, group: 'layout' }),
    p('offsetBottom', '下偏移', 'sizeish', { options: SPACES, allowPct: true, group: 'layout' }),
    p('offsetStart', '左偏移', 'sizeish', { options: SPACES, allowPct: true, group: 'layout' }),
    p('offsetEnd', '右偏移', 'sizeish', { options: SPACES, allowPct: true, group: 'layout' }),
];

export const COMPONENT_PROPS = Object.freeze({
    bubble: Object.freeze([
        p('size', '尺寸 size', 'enum', { options: ['nano', 'micro', 'deca', 'hecto', 'kilo', 'mega', 'giga'] }),
        p('direction', '文字方向', 'enum', { options: ['ltr', 'rtl'] }),
        p('styles.header.backgroundColor', 'header 背景色', 'color'),
        p('styles.hero.backgroundColor', 'hero 背景色', 'color'),
        p('styles.body.backgroundColor', 'body 背景色', 'color'),
        p('styles.footer.backgroundColor', 'footer 背景色', 'color'),
    ]),
    box: Object.freeze([
        p('layout', '排列 layout', 'enum', { options: ['vertical', 'horizontal', 'baseline'], required: true }),
        p('backgroundColor', '背景色', 'color'),
        p('borderColor', '框線色', 'color'),
        p('borderWidth', '框線粗細', 'sizeish', { options: ['none', 'light', 'normal', 'medium', 'semi-bold', 'bold'] }),
        p('cornerRadius', '圓角', 'sizeish', { options: SPACES }),
        p('spacing', '子元件間距 spacing', 'sizeish', { options: SPACES }),
        p('paddingAll', '內距（全部）', 'sizeish', { options: SPACES, allowPct: true }),
        p('paddingTop', '內距 上', 'sizeish', { options: SPACES, allowPct: true }),
        p('paddingBottom', '內距 下', 'sizeish', { options: SPACES, allowPct: true }),
        p('paddingStart', '內距 左', 'sizeish', { options: SPACES, allowPct: true }),
        p('paddingEnd', '內距 右', 'sizeish', { options: SPACES, allowPct: true }),
        p('justifyContent', '主軸對齊', 'enum', { options: ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'] }),
        p('alignItems', '交叉軸對齊', 'enum', { options: ['flex-start', 'center', 'flex-end'] }),
        p('width', '寬 width', 'sizeish', { options: [], allowPct: true }),
        p('height', '高 height', 'sizeish', { options: [], allowPct: true }),
        p('maxWidth', '最大寬', 'sizeish', { options: [], allowPct: true }),
        p('maxHeight', '最大高', 'sizeish', { options: [], allowPct: true }),
        ...layoutProps,
    ]),
    text: Object.freeze([
        p('text', '文字', 'text', { multiline: true, required: true }),
        p('size', '字級 size', 'sizeish', { options: SIZES }),
        p('weight', '粗細', 'enum', { options: ['regular', 'bold'] }),
        p('color', '文字顏色', 'color'),
        p('align', '水平對齊', 'enum', { options: ALIGN }),
        p('gravity', '垂直對齊', 'enum', { options: GRAVITY }),
        p('wrap', '自動換行', 'bool'),
        p('maxLines', '最多行數', 'int', { min: 0 }),
        p('lineSpacing', '行距', 'sizeish', { options: [] }),
        p('style', '樣式', 'enum', { options: ['normal', 'italic'] }),
        p('decoration', '裝飾線', 'enum', { options: ['none', 'underline', 'line-through'] }),
        p('adjustMode', '自動縮小', 'enum', { options: ['shrink-to-fit'] }),
        ...layoutProps,
    ]),
    span: Object.freeze([
        p('text', '文字', 'text', { required: true }),
        p('size', '字級 size', 'sizeish', { options: SIZES }),
        p('weight', '粗細', 'enum', { options: ['regular', 'bold'] }),
        p('color', '文字顏色', 'color'),
        p('style', '樣式', 'enum', { options: ['normal', 'italic'] }),
        p('decoration', '裝飾線', 'enum', { options: ['none', 'underline', 'line-through'] }),
    ]),
    image: Object.freeze([
        p('url', '圖片網址', 'url', { required: true }),
        p('size', '大小 size', 'sizeish', { options: [...SIZES, 'full'], allowPct: true }),
        p('aspectRatio', '比例（寬:高）', 'ratio'),
        p('aspectMode', '填滿方式', 'enum', { options: ['fit', 'cover'] }),
        p('backgroundColor', '背景色', 'color'),
        p('align', '水平對齊', 'enum', { options: ALIGN }),
        p('gravity', '垂直對齊', 'enum', { options: GRAVITY }),
        p('animated', '動態圖（APNG）', 'bool'),
        ...layoutProps,
    ]),
    button: Object.freeze([
        p('style', '樣式', 'enum', { options: ['link', 'primary', 'secondary'] }),
        p('color', '顏色（primary/secondary 是底色，link 是字色）', 'color'),
        p('height', '高度', 'enum', { options: ['sm', 'md'] }),
        p('gravity', '垂直對齊', 'enum', { options: GRAVITY }),
        p('adjustMode', '自動縮小', 'enum', { options: ['shrink-to-fit'] }),
        ...layoutProps,
    ]),
    icon: Object.freeze([
        p('url', '圖示網址', 'url', { required: true }),
        p('size', '大小 size', 'sizeish', { options: SIZES }),
        p('aspectRatio', '比例（寬:高）', 'ratio'),
        p('margin', '外距 margin', 'sizeish', { options: SPACES }),
        p('position', '定位 position', 'enum', { options: POSITION }),
        p('offsetTop', '上偏移', 'sizeish', { options: SPACES, allowPct: true }),
        p('offsetBottom', '下偏移', 'sizeish', { options: SPACES, allowPct: true }),
        p('offsetStart', '左偏移', 'sizeish', { options: SPACES, allowPct: true }),
        p('offsetEnd', '右偏移', 'sizeish', { options: SPACES, allowPct: true }),
    ]),
    separator: Object.freeze([
        p('margin', '外距 margin', 'sizeish', { options: SPACES }),
        p('color', '線的顏色', 'color'),
    ]),
    filler: Object.freeze([
        p('flex', '佔比 flex', 'int', { min: 0 }),
    ]),
    spacer: Object.freeze([
        p('size', '大小 size', 'sizeish', { options: SIZES.slice(0, 7) }),
    ]),
    video: Object.freeze([
        p('url', '影片網址（mp4）', 'url', { required: true }),
        p('previewUrl', '預覽圖網址', 'url', { required: true }),
        p('aspectRatio', '比例（寬:高）', 'ratio'),
    ]),
});

/** 哪些元件可以設點擊動作；button 一定要有 */
export const ACTION_TYPES = Object.freeze(['box', 'text', 'image', 'button', 'bubble']);
export const ACTION_REQUIRED = Object.freeze(['button']);

export function propsFor(type) {
    return COMPONENT_PROPS[type] || [];
}

export function readProp(node, key) {
    let cur = node;
    for (const k of key.split('.')) {
        if (cur === null || typeof cur !== 'object') return undefined;
        cur = cur[k];
    }
    return cur;
}

/**
 * 檢查值；回傳 { ok, value, error }。空字串（或 bool 的 null）＝刪掉屬性用預設（required 的不行）。
 * value 是要寫進 JSON 的值（int 轉成數字、bool 轉成布林）。
 */
export function checkProp(prop, raw) {
    const empty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');
    if (empty) {
        if (prop.required) return { ok: false, error: '必填' };
        return { ok: true, value: undefined };
    }
    const s = typeof raw === 'string' ? raw.trim() : raw;
    switch (prop.kind) {
        case 'enum':
            return prop.options.includes(s) ? { ok: true, value: s } : { ok: false, error: `只能是 ${prop.options.join(' / ')}` };
        case 'sizeish': {
            if (prop.options.includes(s) || PX.test(s) || (prop.allowPct && PCT.test(s))) return { ok: true, value: s };
            const parts = [...prop.options, '數字px', ...(prop.allowPct ? ['數字%'] : [])];
            return { ok: false, error: `只能是 ${parts.join(' / ')}` };
        }
        case 'color':
            return COLOR.test(s) ? { ok: true, value: s } : { ok: false, error: '顏色要是 #RRGGBB 或 #RRGGBBAA' };
        case 'int': {
            const n = typeof s === 'number' ? s : (/^-?\d+$/.test(String(s)) ? Number(s) : NaN);
            if (!Number.isInteger(n)) return { ok: false, error: '要是整數' };
            if (prop.min !== undefined && n < prop.min) return { ok: false, error: `不能小於 ${prop.min}` };
            return { ok: true, value: n };
        }
        case 'bool':
            if (s === true || s === 'true') return { ok: true, value: true };
            if (s === false || s === 'false') return { ok: true, value: false };
            return { ok: false, error: '要是 true 或 false' };
        case 'url':
            return /^https:\/\/\S+$/.test(String(s)) ? { ok: true, value: String(s) } : { ok: false, error: '要是 https:// 開頭的網址' };
        case 'ratio':
            return RATIO.test(String(s)) ? { ok: true, value: String(s) } : { ok: false, error: '格式是 寬:高，例如 20:13' };
        case 'text':
        default:
            return { ok: true, value: typeof raw === 'string' ? raw : String(raw) };
    }
}

/**
 * 把一個屬性寫進節點（就地修改）。value 為 undefined → 刪掉；巢狀 key（styles.body.backgroundColor）
 * 刪完後把空掉的物件一起清掉，JSON 才不會留下 "styles": { "body": {} }。
 */
export function writeProp(node, key, value) {
    const keys = key.split('.');
    if (value === undefined) {
        const chain = [node];
        for (const k of keys.slice(0, -1)) {
            const next = chain[chain.length - 1]?.[k];
            if (!next || typeof next !== 'object') return node;
            chain.push(next);
        }
        delete chain[chain.length - 1][keys[keys.length - 1]];
        for (let i = chain.length - 1; i > 0; i--) {
            if (Object.keys(chain[i]).length === 0) delete chain[i - 1][keys[i - 1]];
            else break;
        }
        return node;
    }
    let cur = node;
    for (const k of keys.slice(0, -1)) {
        if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
        cur = cur[k];
    }
    cur[keys[keys.length - 1]] = value;
    return node;
}

/** 面板「點擊動作」：從表單欄位組出 LINE action（none → null） */
export function buildAction(type, { label = '', value = '' } = {}) {
    const l = String(label ?? '');
    const v = String(value ?? '');
    switch (type) {
        case 'uri': return { type: 'uri', label: l, uri: v };
        case 'message': return { type: 'message', label: l, text: v || l };
        case 'postback': return { type: 'postback', label: l, data: v || l };
        default: return null;
    }
}

/** 動作的問題（給面板顯示，也擋住不合法的寫入）；沒問題回 null */
export function actionProblem(componentType, action) {
    if (!action) return ACTION_REQUIRED.includes(componentType) ? '按鈕一定要有點擊動作' : null;
    if (componentType === 'button' && !String(action.label ?? '').trim()) return '按鈕文字不能空白';
    if (action.type === 'uri' && !/^(https?:\/\/|line:\/\/|tel:|mailto:)\S+$/.test(String(action.uri ?? ''))) {
        return '網址要是 https:// 、line:// 、tel: 或 mailto: 開頭';
    }
    if (action.type === 'message' && !String(action.text ?? '').trim()) return '要送出的文字不能空白';
    if (action.type === 'message' && String(action.text).length > 300) return '要送出的文字最多 300 字';
    if (action.type === 'postback' && !String(action.data ?? '').trim()) return 'Postback 資料不能空白';
    if (action.type === 'postback' && String(action.data).length > 300) return 'Postback 資料最多 300 字';
    return null;
}
