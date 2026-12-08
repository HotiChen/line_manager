/**
 * Flex 編輯器右側屬性面板（Tim 2026-12-08，取代以前一個一個開的編輯視窗）。
 *
 * 照 helper/flex_schema.js 長出欄位；改了就即時寫回 JSON（不合法的值不寫、欄位標紅），
 * 呼叫 onChange() 讓預覽重畫。面板本身不重畫，打字時游標不會跳掉。
 */
import { getAt, ancestry, nodeLabel } from '../helper/flex_path.js';
import {
    propsFor, readProp, checkProp, writeProp, buildAction, actionProblem, ACTION_TYPES,
} from '../helper/flex_schema.js';
import { surfaceAllowsProduct, findProductItem, createProductActionPicker } from '../helper/product_action.js';

const TYPE_NAMES = {
    bubble: 'Bubble', box: '容器 box', text: '文字 text', span: '文字片段 span', image: '圖片 image',
    button: '按鈕 button', icon: '圖示 icon', separator: '分隔線 separator', filler: '填充 filler',
    spacer: '間隔 spacer', video: '影片 video', carousel: 'Carousel',
};

function el(tag, attrs = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children) if (c) e.appendChild(c);
    return e;
}

let uid = 0;

function fieldFor(prop, node, commit) {
    const id = `fe-prop-${++uid}`;
    const current = readProp(node, prop.key);
    const err = el('div', { class: 'invalid-feedback d-block small fe-err' });
    const label = el('label', { class: 'form-label small mb-1', for: id, text: prop.required ? `${prop.label} *` : prop.label });
    let input;

    const apply = (raw) => {
        const r = checkProp(prop, raw);
        if (!r.ok) {
            input.classList.add('is-invalid');
            err.textContent = r.error;
            return;
        }
        input.classList.remove('is-invalid');
        err.textContent = '';
        writeProp(node, prop.key, r.value);
        commit(prop.key);
    };

    if (prop.kind === 'enum' || prop.kind === 'bool') {
        input = el('select', { class: 'form-select form-select-sm', id, 'data-prop': prop.key });
        const opts = prop.kind === 'bool' ? [['', '（預設）'], ['true', '是'], ['false', '否']]
            : [['', prop.required ? '（請選）' : '（預設）'], ...prop.options.map(o => [o, o])];
        for (const [v, t] of opts) input.appendChild(el('option', { value: v, text: t }));
        input.value = current === undefined ? '' : String(current);
        input.addEventListener('change', () => apply(prop.kind === 'bool' && input.value === '' ? null : input.value));
    } else if (prop.kind === 'text' && prop.multiline) {
        input = el('textarea', { class: 'form-control form-control-sm', id, rows: 2, 'data-prop': prop.key });
        input.value = current ?? '';
        input.addEventListener('input', () => apply(input.value));
    } else {
        input = el('input', { class: 'form-control form-control-sm', id, type: 'text', 'data-prop': prop.key, autocomplete: 'off' });
        input.value = current === undefined ? '' : String(current);
        if (prop.kind === 'sizeish') {
            const listId = `${id}-list`;
            input.setAttribute('list', listId);
            input.placeholder = [...prop.options.slice(0, 4), '或 12px'].join(' / ');
            const dl = el('datalist', { id: listId });
            for (const o of prop.options) dl.appendChild(el('option', { value: o }));
            input.after?.(dl);
            input._datalist = dl;
        }
        if (prop.kind === 'color') input.placeholder = '#RRGGBB';
        if (prop.kind === 'url') input.placeholder = 'https://';
        if (prop.kind === 'ratio') input.placeholder = '例如 20:13';
        input.addEventListener('input', () => apply(input.value));
    }

    const wrap = el('div', { class: 'mb-2 fe-field', 'data-field': prop.key }, label);
    if (prop.kind === 'color') {
        const swatch = el('input', { type: 'color', class: 'form-control form-control-color form-control-sm fe-swatch', 'aria-label': `${prop.label} 選色` });
        swatch.value = /^#[0-9a-fA-F]{6}/.test(current || '') ? current.slice(0, 7) : '#000000';
        swatch.addEventListener('input', () => { input.value = swatch.value.toUpperCase(); apply(input.value); });
        input.addEventListener('input', () => { if (/^#[0-9a-fA-F]{6}/.test(input.value)) swatch.value = input.value.slice(0, 7); });
        wrap.appendChild(el('div', { class: 'input-group input-group-sm' }, swatch, input));
    } else {
        wrap.appendChild(input);
        if (input._datalist) wrap.appendChild(input._datalist);
    }
    wrap.appendChild(err);
    wrap._input = input;
    // 一打開就標出現有的問題（例如新加的圖片還沒填網址、匯入的 JSON 有不合法的值），但不改 JSON
    const initial = checkProp(prop, current === undefined ? null : current);
    if (!initial.ok) {
        input.classList.add('is-invalid');
        err.textContent = initial.error;
    }
    return wrap;
}

function uploadRow(urlField, uploadImage, notify) {
    if (typeof uploadImage !== 'function') return null;
    const file = el('input', { type: 'file', accept: 'image/*', class: 'form-control form-control-sm' });
    const btn = el('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary', text: '上傳' });
    btn.addEventListener('click', async () => {
        const f = file.files && file.files[0];
        if (!f) { notify('請先選一個圖片檔', 'warning'); return; }
        btn.disabled = true;
        try {
            const base64 = await new Promise((resolve, reject) => {
                const r = new FileReader();
                r.onload = (e) => resolve(e.target.result);
                r.onerror = () => reject(new Error('讀取檔案失敗'));
                r.readAsDataURL(f);
            });
            const url = await uploadImage(base64, f.name);
            urlField._input.value = url;
            urlField._input.dispatchEvent(new Event('input'));
            notify('圖片上傳成功', 'success');
        } catch (err) {
            notify(`上傳失敗：${err.message}`, 'error');
        } finally {
            btn.disabled = false;
        }
    });
    return el('div', { class: 'input-group input-group-sm mb-2' }, file, btn);
}

function actionSection(node, type, ctx) {
    const { productCatalog, commit } = ctx;
    const card = el('div', { class: 'fe-section', 'data-section': 'action' }, el('h6', { class: 'fe-section-title', text: type === 'button' ? '按鈕文字與點擊動作' : '點擊動作' }));
    const action = node.action || null;
    const productOk = surfaceAllowsProduct(productCatalog, 'flex');
    const isProduct = Boolean(action && productOk && findProductItem(action, productCatalog, 'flex'));

    const typeSel = el('select', { class: 'form-select form-select-sm mb-2', 'data-action-field': 'type' });
    const types = [['none', '無'], ['uri', '開網址 uri'], ['message', '送出文字 message'], ['postback', '暗號 postback']];
    if (productOk) types.push(['product', '🧩 產品功能（已連結產品）']);
    for (const [v, t] of types) typeSel.appendChild(el('option', { value: v, text: t }));
    const known = ['uri', 'message', 'postback'];
    typeSel.value = isProduct ? 'product' : (action && known.includes(action.type) ? action.type : 'none');

    const labelIn = el('input', { class: 'form-control form-control-sm mb-2', type: 'text', 'data-action-field': 'label', placeholder: type === 'button' ? '按鈕上的字' : '動作名稱（可空）' });
    labelIn.value = action?.label ?? '';
    const valueLabel = el('label', { class: 'form-label small mb-1' });
    const valueIn = el('input', { class: 'form-control form-control-sm mb-2', type: 'text', 'data-action-field': 'value' });
    valueIn.value = action?.uri ?? action?.text ?? action?.data ?? '';
    const productBox = el('div', { class: 'mb-2' });
    const err = el('div', { class: 'invalid-feedback d-block small fe-err', 'data-action-error': '1' });
    const unsupported = action && !known.includes(action.type) && !isProduct
        ? el('div', { class: 'alert alert-secondary small py-1 px-2 mb-2', text: `目前的動作是 ${action.type}（這裡不能編輯，改類型會取代它）` })
        : null;

    const showError = (msg) => { err.textContent = msg || ''; };

    const write = (next) => {
        const problem = actionProblem(type, next);
        showError(problem);
        if (problem) return;
        if (next) node.action = next; else delete node.action;
        commit('action');
    };

    const fromInputs = () => {
        const t = typeSel.value;
        if (t === 'none') return null;
        return { ...buildAction(t, { label: labelIn.value, value: valueIn.value }) };
    };

    const layout = () => {
        const t = typeSel.value;
        const isNone = t === 'none';
        const isProd = t === 'product';
        labelIn.classList.toggle('d-none', isNone || isProd);
        valueLabel.classList.toggle('d-none', isNone || isProd);
        valueIn.classList.toggle('d-none', isNone || isProd);
        productBox.classList.toggle('d-none', !isProd);
        valueLabel.textContent = t === 'uri' ? '網址' : t === 'message' ? '要送出的文字（空白就用上面的名稱）' : 'Postback 資料（空白就用上面的名稱）';
        valueIn.placeholder = t === 'uri' ? 'https://example.com' : t === 'postback' ? 'action=buy&id=1' : '';
    };

    const renderProduct = (current) => {
        productBox.replaceChildren(createProductActionPicker({
            catalog: productCatalog,
            surface: 'flex',
            action: current,
            onChange: (resolved) => write(resolved ? { ...resolved } : null),
        }));
    };

    typeSel.addEventListener('change', () => {
        layout();
        if (typeSel.value === 'product') { renderProduct(null); return; }
        valueIn.value = '';
        write(fromInputs());
    });
    labelIn.addEventListener('input', () => write(fromInputs()));
    valueIn.addEventListener('input', () => write(fromInputs()));

    if (isProduct) renderProduct(action);
    layout();
    showError(actionProblem(type, action));

    if (unsupported) card.appendChild(unsupported);
    card.append(typeSel, labelIn, valueLabel, valueIn, productBox, err);
    return card;
}

function tagSection(node, ctx) {
    const card = el('div', { class: 'fe-section', 'data-section': 'tags' }, el('h6', { class: 'fe-section-title', text: '點了貼標籤（tags）' }));
    const pills = el('div', { class: 'd-flex flex-wrap gap-1 mb-2', 'data-tag-pills': '1' });
    const select = el('select', { class: 'form-select form-select-sm' }, el('option', { value: '', text: '— 選標籤 —' }));
    const add = el('button', { type: 'button', class: 'btn btn-sm btn-outline-primary', text: '加入' });

    const draw = () => {
        pills.replaceChildren();
        for (const t of (Array.isArray(node.tags) ? node.tags : [])) {
            const x = el('button', { type: 'button', class: 'btn-close btn-close-white ms-1', 'aria-label': `移除 ${t}` });
            x.addEventListener('click', () => {
                node.tags = node.tags.filter(v => v !== t);
                if (!node.tags.length) delete node.tags;
                draw();
                ctx.commit('tags');
            });
            pills.appendChild(el('span', { class: 'badge rounded-pill bg-primary d-flex align-items-center', text: t }, x));
        }
    };
    add.addEventListener('click', () => {
        const t = select.value;
        if (!t) return;
        const list = Array.isArray(node.tags) ? node.tags : [];
        if (!list.includes(t)) node.tags = [...list, t];
        select.value = '';
        draw();
        ctx.commit('tags');
    });
    Promise.resolve(typeof ctx.loadTags === 'function' ? ctx.loadTags() : [])
        .then(tags => { for (const t of tags || []) select.appendChild(el('option', { value: t.name, text: t.name })); })
        .catch(() => {});
    draw();
    card.append(pills, el('div', { class: 'input-group input-group-sm' }, select, add));
    return card;
}

/**
 * 把面板畫進 container。
 * ctx: { root, path, commit(), select(path), productCatalog, loadTags(), uploadImage(base64, name), notify(msg, type) }
 */
export function renderPropertyPanel(container, ctx) {
    container.replaceChildren();
    const { root, path } = ctx;
    const node = path ? getAt(root, path) : undefined;
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') {
        container.appendChild(el('div', { class: 'text-muted small p-3 fe-empty-panel', text: '點預覽裡的元件，這裡就會出現它的設定。' }));
        return;
    }

    const crumbs = el('nav', { class: 'fe-crumbs small mb-2', 'aria-label': '元件位置' });
    const chain = ancestry(root, path).filter(c => c.node.type !== 'carousel');
    chain.forEach((c, i) => {
        if (i > 0) crumbs.appendChild(el('span', { class: 'text-muted mx-1', text: '›' }));
        const last = i === chain.length - 1;
        crumbs.appendChild(el(last ? 'span' : 'button', {
            type: last ? undefined : 'button',
            class: last ? 'fw-bold' : 'btn btn-link btn-sm p-0 align-baseline',
            text: nodeLabel(c.node, c.path),
            'data-crumb': c.path.join('.'),
            onclick: last ? undefined : () => ctx.select(c.path),
        }));
    });
    container.appendChild(crumbs);
    container.appendChild(el('h6', { class: 'fe-type mb-2', text: TYPE_NAMES[node.type] || node.type }));

    const props = propsFor(node.type);
    if (!props.length) {
        container.appendChild(el('div', { class: 'alert alert-secondary small', text: `「${node.type}」不是這裡能編輯的元件，請用 JSON 修改。` }));
        return;
    }
    const main = el('div', { class: 'fe-section', 'data-section': 'props' });
    const more = el('details', { class: 'fe-section fe-more' }, el('summary', { class: 'small', text: '版面（flex、外距、定位、偏移）' }));
    let moreCount = 0;
    for (const prop of props) {
        const f = fieldFor(prop, node, ctx.commit);
        if (prop.group === 'layout') { more.appendChild(f); moreCount++; } else main.appendChild(f);
        if (prop.kind === 'url' && (node.type === 'image' || node.type === 'icon') && prop.key === 'url') {
            const row = uploadRow(f, ctx.uploadImage, ctx.notify || (() => {}));
            if (row) main.appendChild(row);
        }
    }
    container.appendChild(main);
    if (moreCount) container.appendChild(more);

    if (ACTION_TYPES.includes(node.type)) {
        container.appendChild(actionSection(node, node.type, ctx));
        container.appendChild(tagSection(node, ctx));
    }
}
