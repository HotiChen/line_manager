/**
 * 回覆編輯器：關鍵字、歡迎訊息共用（Tim 2026-12-08，訊息頁重整第 2 步）。
 *
 * 跟 Flex 編輯器同一套版面：中間是手機預覽（LINE 對話框），右邊是編輯，預覽下方是存檔前檢查。
 * - 最多 5 則（LINE 的上限），可拖曳或上下移排序
 * - 每則可以是文字、Flex、圖文訊息、圖片；Flex／圖文訊息從庫裡選，沒有就「＋ 新建」（大視窗，不換頁）
 * - Quick Reply 掛在最後一則下面（webhook 就是這樣送的）
 * 資料操作在 helper/reply_list.js（純函式、有單元測試）。
 */
import { api } from '../helper/api.client.js';
import { toast } from '../helper/toast.js';
import { uploadImage } from '../helper/message.helper.js';
import {
    MAX_REPLIES, MAX_TEXT, REPLY_TYPES, REPLY_LABELS, normalizeReply, addReply, removeReply, moveReply,
    pickFlex, pickImagemap, replyIssues, blockingIssues, newReply,
} from '../helper/reply_list.js';
import { renderFlexEditable } from './flex_editor_render.js';
import { openEmbeddedEditor } from './shared/embedded_editor.js';

const SAMPLE_NAME = '王小明';

/** 存檔用：錯誤時把後端講的原因帶回來（api.post 預設只給「HTTP 400」） */
export async function postForResult(endpoint, body) {
    try {
        const res = await api.post(endpoint, body, { rawResponse: true, showErrorToast: false });
        let json = null;
        try { json = await res.json(); } catch { /* 下面以 status 判斷 */ }
        if (res.ok && json && json.success !== false) return { ok: true, body: json };
        return { ok: false, error: (json && json.error) || `HTTP ${res.status}` };
    } catch (err) {
        return { ok: false, error: (err && err.message) || '連不上伺服器' };
    }
}

function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
}

function button(cls, text, title) {
    const b = el('button', cls, text);
    b.type = 'button';
    if (title) { b.title = title; b.setAttribute('aria-label', title); }
    return b;
}

/** 預覽用：把 (@name) 這類變數換成範例 */
function sampleText(t) {
    return String(t || '').replaceAll('(@name)', SAMPLE_NAME);
}

export function createReplyEditor({ editorEl, previewEl, checkEl, min = 1, onChange = () => {} }) {
    const state = { replies: [], quickReplyId: null };
    const lib = { flexs: null, imagemaps: null, quickReplies: null };

    async function loadLibrary() {
        const [f, m, q] = await Promise.all([
            api.get('/flex/list', { showErrorToast: false }).catch(() => null),
            api.get('/imagemap/list', { showErrorToast: false }).catch(() => null),
            api.get('/quickreply/list', { showErrorToast: false }).catch(() => null),
        ]);
        lib.flexs = f ? (f.flexs || f.data || []) : null;
        lib.imagemaps = m ? (m.imagemaps || m.data || []) : null;
        if (q) {
            const seen = new Map();
            for (const item of q.data || []) if (item && !seen.has(item.id)) seen.set(item.id, item);
            lib.quickReplies = [...seen.values()];
        } else lib.quickReplies = null;
        render();
    }

    function library() {
        return {
            flexIds: lib.flexs ? new Set(lib.flexs.map(x => x.id)) : null,
            imagemapUrls: lib.imagemaps ? new Set(lib.imagemaps.map(x => x.baseUrl)) : null,
        };
    }

    function issues() {
        return replyIssues(state.replies, { min, library: library() });
    }

    function changed({ rerender = true } = {}) {
        if (rerender) renderEditor();
        renderPreview();
        renderCheck();
        onChange(get());
    }

    function set({ replies = [], quickReplyId = null } = {}) {
        state.replies = (Array.isArray(replies) ? replies : []).map(normalizeReply);
        state.quickReplyId = quickReplyId || null;
        render();
    }

    function get() {
        return { replies: state.replies.map(r => ({ ...r })), quickReplyId: state.quickReplyId };
    }

    function render() {
        renderEditor();
        renderPreview();
        renderCheck();
    }

    // ── 編輯區 ──────────────────────────────────────────────
    let dragFrom = null;

    function renderEditor() {
        if (!editorEl) return;
        editorEl.replaceChildren();
        const list = el('div', 're-replies');
        state.replies.forEach((r, i) => list.appendChild(renderCard(r, i)));
        if (!state.replies.length) list.appendChild(el('div', 'text-muted small py-2', '還沒有回覆，從下面加一則'));
        editorEl.appendChild(list);

        const add = el('div', 're-add');
        const full = state.replies.length >= MAX_REPLIES;
        add.appendChild(el('span', 'small text-muted me-1', '加一則：'));
        for (const type of REPLY_TYPES) {
            const b = button('btn btn-sm btn-outline-primary', `＋ ${REPLY_LABELS[type]}`);
            b.dataset.addReply = type;
            b.disabled = full;
            b.onclick = () => {
                const r = addReply(state.replies, type);
                if (r.error) { toast.warning(r.error); return; }
                state.replies = r.list;
                changed();
                editorEl.querySelector(`.re-card[data-index="${r.index}"] textarea, .re-card[data-index="${r.index}"] select.re-pick`)?.focus();
            };
            add.appendChild(b);
        }
        const count = el('span', `small ms-auto ${full ? 'text-danger fw-bold' : 'text-muted'}`, `${state.replies.length} / ${MAX_REPLIES}`);
        count.dataset.replyCount = String(state.replies.length);
        add.appendChild(count);
        editorEl.appendChild(add);
        if (full) editorEl.appendChild(el('div', 'small text-muted', `LINE 一次最多回 ${MAX_REPLIES} 則，要再加先刪掉一則`));

        editorEl.appendChild(renderQuickReply());
    }

    function renderCard(raw, index) {
        const r = normalizeReply(raw);
        const card = el('div', 're-card');
        card.dataset.index = String(index);
        const head = el('div', 're-card-head');
        const handle = el('span', 're-handle', '⠿');
        handle.title = '拖曳排序';
        handle.addEventListener('pointerdown', () => { card.draggable = true; });
        card.addEventListener('dragstart', (e) => {
            dragFrom = index;
            card.classList.add('re-dragging');
            e.dataTransfer.effectAllowed = 'move';
            try { e.dataTransfer.setData('text/plain', String(index)); } catch { /* 某些瀏覽器不給設 */ }
        });
        card.addEventListener('dragend', () => { card.draggable = false; card.classList.remove('re-dragging'); dragFrom = null; });
        card.addEventListener('dragover', (e) => { if (dragFrom !== null) { e.preventDefault(); card.classList.add('re-drop'); } });
        card.addEventListener('dragleave', () => card.classList.remove('re-drop'));
        card.addEventListener('drop', (e) => {
            e.preventDefault();
            card.classList.remove('re-drop');
            if (dragFrom === null) return;
            state.replies = moveReply(state.replies, dragFrom, index);
            dragFrom = null;
            changed();
        });

        const num = el('span', 'badge text-bg-secondary', String(index + 1));
        const typeSel = el('select', 'form-select form-select-sm re-type');
        const known = REPLY_TYPES.includes(r && r.type);
        for (const t of REPLY_TYPES) {
            const o = el('option', null, REPLY_LABELS[t]);
            o.value = t;
            typeSel.appendChild(o);
        }
        if (!known) {
            const o = el('option', null, `${(r && r.type) || '未知'}（不會送出）`);
            o.value = '';
            typeSel.appendChild(o);
        }
        typeSel.value = known ? r.type : '';
        typeSel.onchange = () => {
            if (!typeSel.value) return;
            state.replies = state.replies.map((x, i) => (i === index ? newReply(typeSel.value) : x));
            changed();
        };
        const up = button('btn btn-sm btn-outline-secondary', '↑', '往上移');
        up.disabled = index === 0;
        up.onclick = () => { state.replies = moveReply(state.replies, index, index - 1); changed(); };
        const down = button('btn btn-sm btn-outline-secondary', '↓', '往下移');
        down.disabled = index === state.replies.length - 1;
        down.onclick = () => { state.replies = moveReply(state.replies, index, index + 1); changed(); };
        const del = button('btn btn-sm btn-outline-danger', '✕', '刪除這則');
        del.dataset.removeReply = String(index);
        del.onclick = () => { state.replies = removeReply(state.replies, index); changed(); };
        head.append(handle, num, typeSel, up, down, del);
        card.appendChild(head);

        const body = el('div', 're-card-body');
        if (!known) {
            body.appendChild(el('div', 'alert alert-warning small mb-0', `這則是「${(r && r.type) || '未知'}」，LINE 不會送出。請在上面改成文字、Flex、圖文訊息或圖片，或刪掉這則。`));
        } else if (r.type === 'text') {
            body.appendChild(renderText(r, index));
        } else if (r.type === 'flex') {
            body.appendChild(renderPicker(index, 'flex'));
        } else if (r.type === 'imagemap') {
            body.appendChild(renderPicker(index, 'imagemap'));
        } else if (r.type === 'image') {
            body.appendChild(renderImage(r, index));
        }
        card.appendChild(body);
        const issueBox = el('div', 're-card-issue small text-danger');
        issueBox.dataset.issueFor = String(index);
        card.appendChild(issueBox);
        return card;
    }

    function renderText(r, index) {
        const wrap = el('div');
        const ta = el('textarea', 'form-control form-control-sm');
        ta.rows = 3;
        ta.value = r.text || '';
        ta.placeholder = '要回給客人的文字';
        const meta = el('div', 'd-flex small text-muted mt-1');
        const hint = el('span', null, '可用 (@name) 帶入客人的 LINE 名字');
        const counter = el('span', 'ms-auto');
        const updateCount = () => {
            counter.textContent = `${ta.value.length} / ${MAX_TEXT}`;
            counter.classList.toggle('text-danger', ta.value.length > MAX_TEXT);
        };
        updateCount();
        ta.addEventListener('input', () => {
            state.replies = state.replies.map((x, i) => (i === index ? { ...x, text: ta.value } : x));
            updateCount();
            changed({ rerender: false });
        });
        meta.append(hint, counter);
        wrap.append(ta, meta);
        return wrap;
    }

    function renderPicker(index, kind) {
        const r = state.replies[index];
        const items = kind === 'flex' ? lib.flexs : lib.imagemaps;
        const wrap = el('div', 'd-flex gap-1 align-items-center');
        const sel = el('select', 'form-select form-select-sm re-pick');
        sel.dataset.pick = kind;
        const empty = el('option', null, items ? `— 選一則${kind === 'flex' ? ' Flex' : '圖文訊息'} —` : '載入中…');
        empty.value = '';
        sel.appendChild(empty);
        const current = kind === 'flex' ? r.id : r.baseUrl;
        let found = false;
        for (const item of items || []) {
            const value = kind === 'flex' ? item.id : item.baseUrl;
            const o = el('option', null, kind === 'flex' ? (item.title || item.name || item.id) : (item.altText || item.baseUrl));
            o.value = value;
            if (value === current) found = true;
            sel.appendChild(o);
        }
        if (current && !found) {
            const o = el('option', null, `（已不在庫裡）${kind === 'flex' ? (r.title || r.id) : (r.altText || r.baseUrl)}`);
            o.value = current;
            sel.appendChild(o);
        }
        sel.value = current || '';
        sel.onchange = () => {
            const item = (items || []).find(x => (kind === 'flex' ? x.id : x.baseUrl) === sel.value);
            const next = item ? (kind === 'flex' ? pickFlex(item) : pickImagemap(item)) : newReply(kind);
            state.replies = state.replies.map((x, i) => (i === index ? next : x));
            changed();
        };
        const create = button('btn btn-sm btn-outline-success text-nowrap', '＋ 新建', `新建${kind === 'flex' ? ' Flex' : '圖文訊息'}`);
        create.onclick = () => createAndPick(index, kind);
        wrap.append(sel, create);
        return wrap;
    }

    /** 大視窗開編輯器，存檔後重新載入庫，選剛做好的那一則 */
    async function createAndPick(index, kind) {
        const keyOf = kind === 'flex' ? (x => x.id) : (x => x.baseUrl);
        const before = new Set(((kind === 'flex' ? lib.flexs : lib.imagemaps) || []).map(keyOf));
        const saved = await openEmbeddedEditor(kind);
        if (!saved) return;
        await loadLibrary();
        const fresh = ((kind === 'flex' ? lib.flexs : lib.imagemaps) || []).filter(x => !before.has(keyOf(x)));
        const pick = fresh[fresh.length - 1];
        if (!pick || !state.replies[index]) return;
        state.replies = state.replies.map((x, i) => (i === index ? (kind === 'flex' ? pickFlex(pick) : pickImagemap(pick)) : x));
        changed();
        toast.success('已選好剛建立的那一則');
    }

    function renderImage(r, index) {
        const wrap = el('div', 'd-flex gap-2 align-items-center');
        if (r.url) {
            const img = el('img', 're-thumb');
            img.src = r.url;
            img.alt = '';
            wrap.appendChild(img);
        }
        const label = el('label', 'btn btn-sm btn-outline-primary mb-0', r.url ? '換一張' : '上傳圖片');
        const input = el('input');
        input.type = 'file';
        input.accept = 'image/jpeg,image/png';
        input.hidden = true;
        input.onchange = async () => {
            const file = input.files && input.files[0];
            if (!file) return;
            if (file.size > 10 * 1024 * 1024) { toast.warning('圖片最大 10 MB'); return; }
            try {
                const base64 = await new Promise((resolve, reject) => {
                    const fr = new FileReader();
                    fr.onload = () => resolve(fr.result);
                    fr.onerror = () => reject(fr.error);
                    fr.readAsDataURL(file);
                });
                const url = await uploadImage(base64, file.name);
                state.replies = state.replies.map((x, i) => (i === index ? { type: 'image', url } : x));
                changed();
            } catch (err) {
                toast.error(`上傳失敗：${err.message || err}`);
            }
        };
        label.appendChild(input);
        wrap.appendChild(label);
        wrap.appendChild(el('span', 'small text-muted', 'JPG／PNG，10 MB 內'));
        return wrap;
    }

    function renderQuickReply() {
        const box = el('div', 're-qr');
        const head = el('div', 'd-flex align-items-center gap-1');
        head.appendChild(el('span', 'small fw-bold me-auto', '⚡ Quick Reply（掛在最後一則下面）'));
        const sel = el('select', 'form-select form-select-sm re-qr-select');
        const none = el('option', null, lib.quickReplies ? '不附加' : '載入中…');
        none.value = '';
        sel.appendChild(none);
        let found = false;
        for (const q of lib.quickReplies || []) {
            const o = el('option', null, `${q.name}（${(q.items || []).length} 個按鈕）`);
            o.value = q.id;
            if (q.id === state.quickReplyId) found = true;
            sel.appendChild(o);
        }
        if (state.quickReplyId && !found) {
            const o = el('option', null, '（已不在 Quick Reply 庫裡）');
            o.value = state.quickReplyId;
            sel.appendChild(o);
        }
        sel.value = state.quickReplyId || '';
        sel.onchange = () => { state.quickReplyId = sel.value || null; changed({ rerender: false }); };
        const create = button('btn btn-sm btn-outline-success text-nowrap', '＋ 新建', '新建 Quick Reply');
        create.onclick = async () => {
            const before = new Set((lib.quickReplies || []).map(q => q.id));
            if (!(await openEmbeddedEditor('quickreply'))) return;
            await loadLibrary();
            const fresh = (lib.quickReplies || []).filter(q => !before.has(q.id));
            if (fresh.length) { state.quickReplyId = fresh[fresh.length - 1].id; changed(); }
        };
        const row = el('div', 'd-flex gap-1 mt-1');
        row.append(sel, create);
        box.append(head, row);
        return box;
    }

    // ── 手機預覽 ──────────────────────────────────────────────
    function renderPreview() {
        if (!previewEl) return;
        previewEl.replaceChildren();
        const phone = el('div', 're-phone');
        const chat = el('div', 're-chat');
        if (!state.replies.length) chat.appendChild(el('div', 're-empty', '加了回覆就會在這裡看到客人收到的樣子'));
        state.replies.forEach((raw, i) => {
            const r = normalizeReply(raw);
            const msg = el('div', 're-msg');
            msg.dataset.previewIndex = String(i);
            msg.appendChild(el('div', 're-avatar'));
            msg.appendChild(renderPreviewBody(r));
            msg.addEventListener('click', () => focusCard(i));
            chat.appendChild(msg);
        });
        phone.appendChild(chat);
        const qr = (lib.quickReplies || []).find(q => q.id === state.quickReplyId);
        if (qr && state.replies.length) {
            const chips = el('div', 're-qr-chips');
            for (const item of qr.items || []) {
                const a = item.action || {};
                chips.appendChild(el('span', 're-chip', a.label || a.text || a.type || '按鈕'));
            }
            phone.appendChild(chips);
        }
        previewEl.appendChild(phone);
    }

    function renderPreviewBody(r) {
        if (!r || !REPLY_TYPES.includes(r.type)) return el('div', 're-bubble re-bad', `（${(r && r.type) || '未知'}：不會送出）`);
        if (r.type === 'text') {
            const b = el('div', 're-bubble', sampleText(r.text) || '（空白）');
            if (!(r.text || '').trim()) b.classList.add('re-bad');
            return b;
        }
        if (r.type === 'flex') {
            const contents = r.contents || ((lib.flexs || []).find(f => f.id === r.id) || {}).contents;
            if (!contents) return el('div', 're-bubble re-bad', r.id ? `Flex「${r.title || r.id}」找不到` : '（還沒選 Flex）');
            const wrap = el('div', 're-flex');
            try { wrap.appendChild(renderFlexEditable(contents)); } catch { wrap.textContent = 'Flex 預覽失敗'; }
            return wrap;
        }
        const url = r.type === 'image' ? r.url : r.baseUrl;
        if (!url) return el('div', 're-bubble re-bad', r.type === 'image' ? '（還沒上傳圖片）' : '（還沒選圖文訊息）');
        const img = el('img', 're-image');
        img.src = url;
        img.alt = r.altText || '';
        return img;
    }

    function focusCard(i) {
        const card = editorEl && editorEl.querySelector(`.re-card[data-index="${i}"]`);
        if (!card) return;
        card.scrollIntoView?.({ block: 'nearest' });
        card.classList.add('re-flash');
        setTimeout(() => card.classList.remove('re-flash'), 800);
        card.querySelector('textarea, select.re-pick')?.focus();
    }

    // ── 存檔前檢查 ──────────────────────────────────────────────
    function renderCheck() {
        const all = issues();
        if (editorEl) {
            editorEl.querySelectorAll('[data-issue-for]').forEach(box => {
                const i = Number(box.dataset.issueFor);
                box.textContent = all.filter(x => x.index === i).map(x => x.message).join('；');
            });
        }
        if (!checkEl) return;
        checkEl.replaceChildren();
        const blocking = blockingIssues(all);
        const head = el('div', `small fw-bold ${blocking.length ? 'text-danger' : all.length ? 'text-warning' : 'text-success'}`);
        head.dataset.checkSummary = blocking.length ? 'error' : all.length ? 'warning' : 'ok';
        head.textContent = blocking.length ? `⛔ 有 ${blocking.length} 個地方要改好才能儲存`
            : all.length ? `⚠️ ${all.length} 個提醒` : '✅ 檢查通過';
        checkEl.appendChild(head);
        if (!all.length) return;
        const ul = el('ul', 'list-unstyled small mb-0 mt-1');
        for (const x of all) {
            const li = el('li');
            const b = button(`btn btn-link btn-sm p-0 text-start ${blocking.includes(x) ? 'text-danger' : 'text-warning-emphasis'}`,
                x.index >= 0 ? `第 ${x.index + 1} 則：${x.message}` : x.message);
            if (x.index >= 0) b.onclick = () => focusCard(x.index);
            li.appendChild(b);
            ul.appendChild(li);
        }
        checkEl.appendChild(ul);
    }

    /** 存檔前呼叫：有擋存檔的問題就提示、選到第一個，回 false */
    function passes() {
        const blocking = blockingIssues(issues());
        if (!blocking.length) return true;
        const first = blocking[0];
        toast.error(first.index >= 0 ? `第 ${first.index + 1} 則：${first.message}` : first.message);
        if (first.index >= 0) focusCard(first.index);
        return false;
    }

    return { loadLibrary, set, get, issues, passes, render };
}
