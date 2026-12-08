/**
 * 圖文訊息（Imagemap）編輯器（Tim 2026-12-08，訊息頁重整第 4 步）。
 *
 * 跟 Flex 編輯器同一套版面：左邊列表、中間是圖（直接在圖上拖曳畫區域、拖動、拉角落改大小）、
 * 右邊是名稱、圖片、區域清單與選到那一格的動作。存檔前檢查 LINE 會退回的地方（helper/imagemap_ops.js）。
 *
 * 存檔一筆一筆存（/imagemap/save-one，帶 rev 防互蓋）；刪除前查哪裡還在用（/imagemap/delete）。
 * 一則圖文訊息以圖片網址（baseUrl）認，所以已存的不能換圖，要換就新增一則。
 */
import { notifyEmbedSaved } from '../helper/embed.js';
import { uploadImage, clearMessageCache } from '../helper/message.helper.js';
import { setUserId } from '../helper/state.js';
import { api } from '../helper/api.client.js';
import { showConfirm } from '../helper/modal.helper.js';
import { toast, withButtonLoading } from '../helper/toast.js';
import { saveItem, deleteItem } from '../helper/item_sync.js';
import {
  BASE_WIDTH, MAX_AREAS, rectFromPoints, moveRect, resizeRect, gridAreas, newArea, normalizeAction,
  imagemapProblems, areaLabel, clampRect,
} from '../helper/imagemap_ops.js';

const MAX_HEIGHT = 2080;
const DRAW_MIN = 8; // 拖不到這麼大（圖片像素）就當成點一下

let list = [];
let current = null;   // 已存的那一筆（null = 新的）
let draft = null;     // 正在編輯的內容
let selected = -1;
let baseline = '';

const $ = (id) => document.getElementById(id);
const revOf = (item) => (item && Number.isInteger(item.rev) ? item.rev : 0);

async function postRaw(endpoint, body) {
  const res = await api.post(endpoint, body, { rawResponse: true, showErrorToast: false });
  let json = null;
  try { json = await res.json(); } catch { /* 下面以 status 判斷 */ }
  return { status: res.status, body: json };
}

function toDraft(item) {
  const d = { ...item, actions: (item.actions || []).map(normalizeAction) };
  delete d.rev;
  return d;
}

function snapshot() {
  return draft ? JSON.stringify({ a: draft.altText, u: draft.baseUrl, s: draft.baseSize, x: draft.actions }) : '';
}

function updateStatus() {
  const el = $('save-status');
  if (!el) return;
  el.replaceChildren();
  if (!draft) return;
  const badge = document.createElement('span');
  if (snapshot() !== baseline) { badge.className = 'badge bg-warning text-dark'; badge.textContent = '⚠️ 有未儲存的修改'; }
  else if (current) { badge.className = 'badge bg-success'; badge.textContent = '✅ 已儲存'; }
  else return;
  el.appendChild(badge);
}

export async function pageInit(pageData) {
  setUserId(pageData.userId);
  list = [];
  current = null;
  draft = null;
  selected = -1;

  $('im-new-btn')?.addEventListener('click', () => openItem(null));
  $('im-refresh-btn')?.addEventListener('click', () => { clearMessageCache(); loadList(); });
  $('im-save-btn')?.addEventListener('click', save);
  $('im-delete-btn')?.addEventListener('click', remove);
  $('im-upload')?.addEventListener('change', onUpload);
  $('im-alt')?.addEventListener('input', (e) => { if (draft) { draft.altText = e.target.value; changed({ areas: false }); } });
  $('im-clear-btn')?.addEventListener('click', async () => {
    if (!draft || !draft.actions.length) return;
    if (!(await showConfirm({ title: '清掉全部區域', message: `確定要清掉 ${draft.actions.length} 個區域嗎？`, type: 'warning' }))) return;
    draft.actions = [];
    selected = -1;
    changed();
  });
  document.querySelectorAll('[data-grid]').forEach(b => b.addEventListener('click', () => applyGrid(b.dataset.grid)));
  bindStage();

  const mark = $('im-stage');
  const onKey = (e) => {
    if (!mark || !mark.isConnected) { document.removeEventListener('keydown', onKey); return; } // 已離開這一頁
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (document.querySelector('.modal.show')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && draft && selected >= 0) { e.preventDefault(); removeArea(selected); }
  };
  document.addEventListener('keydown', onKey);

  await loadList();
}

async function loadList() {
  try {
    const res = await api.get('/imagemap/list', { showErrorToast: false });
    list = Array.isArray(res && res.imagemaps) ? res.imagemaps : [];
  } catch (err) {
    console.error('❌ 讀取圖文訊息失敗', err);
    list = [];
    toast.error('讀不到圖文訊息列表，請重新整理');
  }
  renderList();
}

function renderList() {
  const box = $('im-list');
  if (!box) return;
  box.replaceChildren();
  const count = $('im-count');
  if (count) count.textContent = `(${list.length})`;
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'text-muted small p-3';
    empty.textContent = '還沒有圖文訊息，按右上角「新增圖文訊息」。';
    box.appendChild(empty);
    return;
  }
  list.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'list-group-item re-list-row d-flex gap-2 align-items-center';
    if (current && current.baseUrl === item.baseUrl) row.classList.add('re-active');
    row.dataset.baseUrl = item.baseUrl;
    const img = document.createElement('img');
    img.className = 'im-thumb';
    img.src = item.baseUrl;
    img.alt = '';
    img.loading = 'lazy';
    const main = document.createElement('div');
    main.className = 'overflow-hidden';
    const title = document.createElement('div');
    title.className = 'fw-bold text-truncate';
    title.textContent = item.altText || '（沒有名稱）';
    const meta = document.createElement('div');
    meta.className = 're-list-meta';
    meta.textContent = `${(item.actions || []).length} 個區域`;
    main.append(title, meta);
    row.append(img, main);
    row.addEventListener('click', () => openItem(item));
    box.appendChild(row);
  });
}

async function openItem(item) {
  if (draft && snapshot() !== baseline) {
    const ok = await showConfirm({ title: '捨棄修改', message: '目前的修改還沒儲存，確定要換嗎？', type: 'warning' });
    if (!ok) return;
  }
  current = item;
  draft = item ? toDraft(item) : { type: 'imagemap', baseUrl: '', altText: '', baseSize: null, actions: [] };
  selected = -1;
  baseline = snapshot();
  $('im-side-empty')?.classList.add('d-none');
  $('im-side')?.classList.remove('d-none');
  $('im-alt').value = draft.altText || '';
  $('im-delete-btn').disabled = !item;
  $('im-upload-label')?.classList.toggle('d-none', !!item);
  $('im-image-info').textContent = item
    ? `${draft.baseSize ? `${draft.baseSize.width} × ${draft.baseSize.height}` : ''}（已存的不能換圖，要換就新增一則）`
    : `寬度會自動縮放成 ${BASE_WIDTH}，JPG／PNG`;
  renderList();
  render();
  if (!item) $('im-alt')?.focus();
}

// ── 畫面 ──────────────────────────────────────────────

function changed({ areas = true } = {}) {
  if (areas) renderAreas();
  renderAreaList();
  renderPanel();
  renderCheck();
  updateStatus();
}

function render() {
  const has = !!(draft && draft.baseUrl);
  $('im-empty')?.classList.toggle('d-none', has);
  $('im-stage')?.classList.toggle('d-none', !has);
  $('im-tools')?.classList.toggle('d-none', !has);
  if (has) $('im-image').src = draft.baseUrl;
  changed();
}

function renderAreas() {
  const box = $('im-areas');
  if (!box) return;
  box.replaceChildren();
  if (!draft || !draft.baseSize) return;
  const { width, height } = draft.baseSize;
  const bad = new Set(imagemapProblems(draft).errors.map(e => e.index));
  draft.actions.forEach((a, i) => {
    if (!a || !a.area) return;
    const el = document.createElement('div');
    el.className = 'im-area';
    if (i === selected) el.classList.add('im-selected');
    if (bad.has(i)) el.classList.add('im-bad');
    el.dataset.areaIndex = String(i);
    el.style.left = `${(a.area.x / width) * 100}%`;
    el.style.top = `${(a.area.y / height) * 100}%`;
    el.style.width = `${(a.area.width / width) * 100}%`;
    el.style.height = `${(a.area.height / height) * 100}%`;
    el.title = areaLabel(a);
    const num = document.createElement('span');
    num.className = 'im-area-num';
    num.textContent = String(i + 1);
    el.appendChild(num);
    if (i === selected) {
      const h = document.createElement('span');
      h.className = 'im-handle';
      h.dataset.handle = '1';
      el.appendChild(h);
    }
    box.appendChild(el);
  });
}

function renderAreaList() {
  const box = $('im-area-list');
  if (!box) return;
  box.replaceChildren();
  const n = draft ? draft.actions.length : 0;
  const count = $('im-area-count');
  if (count) count.textContent = `${n} / ${MAX_AREAS}`;
  if (!draft) return;
  if (!n) {
    const empty = document.createElement('div');
    empty.className = 'list-group-item text-muted';
    empty.textContent = draft.baseUrl ? '在圖上拖曳畫一格，或用「快速分格」' : '先上傳圖片';
    box.appendChild(empty);
    return;
  }
  draft.actions.forEach((a, i) => {
    const row = document.createElement('div');
    row.className = 'list-group-item';
    if (i === selected) row.classList.add('im-active');
    row.dataset.areaRow = String(i);
    row.textContent = `${i + 1}. ${areaLabel(a)}`;
    row.addEventListener('click', () => select(i));
    box.appendChild(row);
  });
}

function field(labelText, input) {
  const wrap = document.createElement('div');
  wrap.className = 'mb-2';
  const label = document.createElement('label');
  label.className = 'form-label small mb-1';
  label.textContent = labelText;
  wrap.append(label, input);
  return wrap;
}

function renderPanel() {
  const box = $('im-area-panel');
  if (!box) return;
  box.replaceChildren();
  if (!draft || selected < 0 || !draft.actions[selected]) return;
  const a = draft.actions[selected];
  const head = document.createElement('div');
  head.className = 'd-flex align-items-center mb-2';
  const title = document.createElement('span');
  title.className = 'fw-bold small me-auto';
  title.textContent = `第 ${selected + 1} 格：客人點了…`;
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'btn btn-sm btn-outline-danger';
  del.textContent = '刪除這格';
  del.dataset.removeArea = String(selected);
  del.addEventListener('click', () => removeArea(selected));
  head.append(title, del);
  box.appendChild(head);

  const type = document.createElement('select');
  type.className = 'form-select form-select-sm';
  type.id = 'im-area-type';
  for (const [v, t] of [['message', '幫客人送出一段文字'], ['uri', '開啟網址']]) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = t;
    type.appendChild(o);
  }
  if (a.type !== 'message' && a.type !== 'uri') {
    const o = document.createElement('option');
    o.value = a.type;
    o.textContent = `${a.type}（LINE 不接受，請改）`;
    type.appendChild(o);
  }
  type.value = a.type;
  type.addEventListener('change', () => {
    const area = draft.actions[selected].area;
    draft.actions[selected] = type.value === 'uri' ? { area, type: 'uri', linkUri: '' } : { area, type: 'message', text: '' };
    changed();
  });
  box.appendChild(field('動作', type));

  if (a.type === 'message' || a.type === 'uri') {
    const input = document.createElement(a.type === 'message' ? 'textarea' : 'input');
    input.className = 'form-control form-control-sm';
    input.id = 'im-area-value';
    if (a.type === 'message') { input.rows = 2; input.value = a.text || ''; input.placeholder = '例如：價目表（有同名的關鍵字就會自動回覆）'; }
    else { input.type = 'url'; input.value = a.linkUri || ''; input.placeholder = 'https://'; }
    input.addEventListener('input', () => {
      if (a.type === 'message') draft.actions[selected].text = input.value;
      else draft.actions[selected].linkUri = input.value.trim();
      changed({ areas: false });
      renderAreas();
    });
    box.appendChild(field(a.type === 'message' ? '送出的文字' : '網址', input));
  }

  const grid = document.createElement('div');
  grid.className = 'row g-1';
  for (const key of ['x', 'y', 'width', 'height']) {
    const col = document.createElement('div');
    col.className = 'col-3';
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'form-control form-control-sm';
    input.value = String(a.area[key]);
    input.dataset.areaKey = key;
    input.addEventListener('change', () => {
      const n = Number(input.value);
      if (!Number.isFinite(n)) return;
      draft.actions[selected].area = clampRect({ ...draft.actions[selected].area, [key]: n }, draft.baseSize);
      changed();
    });
    const lab = document.createElement('div');
    lab.className = 'small text-muted';
    lab.textContent = { x: 'X', y: 'Y', width: '寬', height: '高' }[key];
    col.append(lab, input);
    grid.appendChild(col);
  }
  box.appendChild(grid);
  const issue = document.createElement('div');
  issue.className = 'small text-danger mt-1';
  issue.dataset.areaIssue = '1';
  issue.textContent = imagemapProblems(draft).errors.filter(e => e.index === selected).map(e => e.message).join('；');
  box.appendChild(issue);
}

function renderCheck() {
  const box = $('im-check');
  if (!box) return;
  box.replaceChildren();
  if (!draft) return;
  const { errors, warnings } = imagemapProblems(draft);
  const head = document.createElement('div');
  head.className = `small fw-bold ${errors.length ? 'text-danger' : warnings.length ? 'text-warning' : 'text-success'}`;
  head.dataset.checkSummary = errors.length ? 'error' : warnings.length ? 'warning' : 'ok';
  head.textContent = errors.length ? `⛔ 有 ${errors.length} 個地方 LINE 會退回，改好才能儲存`
    : warnings.length ? `⚠️ ${warnings.length} 個提醒` : '✅ 檢查通過';
  box.appendChild(head);
  const ul = document.createElement('ul');
  ul.className = 'list-unstyled small mb-0 mt-1';
  for (const [items, cls] of [[errors, 'text-danger'], [warnings, 'text-warning-emphasis']]) {
    for (const p of items.slice(0, 20)) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn-link btn-sm p-0 text-start ${cls}`;
      b.textContent = p.index >= 0 ? `第 ${p.index + 1} 格：${p.message}` : p.message;
      if (p.index >= 0) b.addEventListener('click', () => select(p.index));
      li.appendChild(b);
      ul.appendChild(li);
    }
  }
  if (ul.children.length) box.appendChild(ul);
}

function select(i) {
  selected = i;
  changed();
  $(`im-area-value`)?.focus();
}

function removeArea(i) {
  if (!draft || i < 0 || i >= draft.actions.length) return;
  draft.actions = draft.actions.filter((_, j) => j !== i);
  selected = -1;
  changed();
}

function applyGrid(spec) {
  if (!draft || !draft.baseSize) return;
  const [cols, rows] = spec.split('x').map(Number);
  const apply = () => {
    draft.actions = gridAreas(draft.baseSize, cols, rows);
    selected = 0;
    changed();
  };
  if (!draft.actions.length) { apply(); return; }
  showConfirm({ title: '快速分格', message: `會換掉目前的 ${draft.actions.length} 個區域，確定嗎？`, type: 'warning' })
    .then(ok => { if (ok) apply(); });
}

// ── 在圖上畫、拖、拉 ──────────────────────────────────────────────

function bindStage() {
  const box = $('im-areas');
  if (!box) return;
  let mode = null; // 'draw' | 'move' | 'resize'
  let start = null;
  let startRect = null;
  let draftEl = null;

  const toImage = (e) => {
    const r = box.getBoundingClientRect();
    const scale = draft.baseSize.width / r.width;
    return { x: (e.clientX - r.left) * scale, y: (e.clientY - r.top) * scale, scale };
  };

  box.addEventListener('pointerdown', (e) => {
    if (!draft || !draft.baseSize || e.button > 0) return;
    const p = toImage(e);
    const areaEl = e.target.closest('[data-area-index]');
    if (e.target.dataset.handle && selected >= 0) {
      mode = 'resize';
    } else if (areaEl) {
      const i = Number(areaEl.dataset.areaIndex);
      if (i !== selected) { selected = i; changed(); }
      mode = 'move';
    } else {
      if (draft.actions.length >= MAX_AREAS) { toast.warning(`最多 ${MAX_AREAS} 個區域`); return; }
      mode = 'draw';
      draftEl = document.createElement('div');
      draftEl.className = 'im-draft';
      box.appendChild(draftEl);
    }
    start = p;
    startRect = selected >= 0 && draft.actions[selected] ? { ...draft.actions[selected].area } : null;
    box.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });

  box.addEventListener('pointermove', (e) => {
    if (!mode) return;
    const p = toImage(e);
    const { width, height } = draft.baseSize;
    if (mode === 'draw') {
      const r = rectFromPoints(start, p, draft.baseSize);
      Object.assign(draftEl.style, {
        left: `${(r.x / width) * 100}%`, top: `${(r.y / height) * 100}%`,
        width: `${(r.width / width) * 100}%`, height: `${(r.height / height) * 100}%`,
      });
    } else if (startRect) {
      const dx = p.x - start.x, dy = p.y - start.y;
      draft.actions[selected].area = mode === 'move' ? moveRect(startRect, dx, dy, draft.baseSize) : resizeRect(startRect, dx, dy, draft.baseSize);
      renderAreas();
    }
  });

  const finish = (e) => {
    if (!mode) return;
    const m = mode;
    mode = null;
    if (m === 'draw') {
      draftEl?.remove();
      draftEl = null;
      const r = rectFromPoints(start, toImage(e), draft.baseSize);
      if (r.width >= DRAW_MIN && r.height >= DRAW_MIN) {
        draft.actions = [...draft.actions, newArea(r)];
        selected = draft.actions.length - 1;
        changed();
        $('im-area-value')?.focus();
      } else if (selected >= 0) {
        selected = -1;
        changed();
      }
      return;
    }
    changed();
  };
  box.addEventListener('pointerup', finish);
  box.addEventListener('pointercancel', finish);
}

// ── 圖片 ──────────────────────────────────────────────

/** 寬度縮放成 1040、轉 JPEG（透明的地方補白），回傳 dataURL 與尺寸 */
async function prepareImage(file) {
  if (!/^image\/(jpeg|png)$/.test(file.type)) throw new Error('只接受 JPG 或 PNG');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('讀不到這張圖片'));
      i.src = url;
    });
    const width = BASE_WIDTH;
    const height = Math.round(img.naturalHeight * (BASE_WIDTH / img.naturalWidth));
    if (height > MAX_HEIGHT) throw new Error(`圖片太長：縮成寬 ${BASE_WIDTH} 後高 ${height}，最多 ${MAX_HEIGHT}`);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.9), width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function onUpload(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file || !draft || current) return;
  try {
    const { dataUrl, width, height } = await prepareImage(file);
    const url = await uploadImage(dataUrl, file.name.replace(/\.\w+$/, '.jpg'));
    if (list.some(i => i.baseUrl === url)) throw new Error('這張圖已經是另一則圖文訊息');
    draft.baseUrl = url;
    draft.baseSize = { width, height };
    draft.actions = draft.actions.map(a => ({ ...a, area: clampRect(a.area, draft.baseSize) }));
    if (!draft.altText) {
      draft.altText = file.name.replace(/\.\w+$/, '');
      $('im-alt').value = draft.altText;
    }
    $('im-image-info').textContent = `${width} × ${height}`;
    render();
  } catch (err) {
    toast.error(`圖片不行：${err.message || err}`);
  }
}

// ── 存、刪 ──────────────────────────────────────────────

async function save() {
  if (!draft) return;
  const { errors } = imagemapProblems(draft);
  if (errors.length) {
    const first = errors[0];
    toast.error(first.index >= 0 ? `第 ${first.index + 1} 格：${first.message}` : first.message);
    if (first.index >= 0) select(first.index);
    return;
  }
  const label = draft.altText.trim();
  await withButtonLoading($('im-save-btn'), async () => {
    const item = { ...draft, type: 'imagemap', altText: label, actions: draft.actions.map(normalizeAction) };
    const r = await saveItem({
      post: postRaw, confirm: showConfirm, endpoint: '/imagemap/save-one',
      item, baseRev: current ? revOf(current) : null, label,
    });
    if (r.status === 'saved') {
      putInList(r.item);
      clearMessageCache();
      reopen(r.item);
      toast.success('✅ 已儲存');
      notifyEmbedSaved('imagemap');
    } else if (r.status === 'reload') {
      putInList(r.current);
      reopen(r.current);
      toast.info('已載入對方的版本');
    } else if (r.status === 'error') {
      toast.error(`儲存失敗：${r.message}`);
    }
  }, '儲存中...');
}

function putInList(item) {
  const i = list.findIndex(x => x.baseUrl === item.baseUrl);
  if (i >= 0) list[i] = item; else list.push(item);
}

function reopen(item) {
  baseline = '';
  draft = null;
  return openItem(item);
}

async function remove() {
  if (!current) return;
  const target = current;
  const label = target.altText || '這則圖文訊息';
  const ok = await showConfirm({ title: '刪除圖文訊息', message: `確定要刪除「${label}」嗎？`, type: 'danger', confirmText: '刪除' });
  if (!ok) return;
  await withButtonLoading($('im-delete-btn'), async () => {
    const r = await deleteItem({
      post: postRaw, confirm: showConfirm, endpoint: '/imagemap/delete',
      body: { baseUrl: target.baseUrl, baseRev: revOf(target) }, label,
    });
    if (r.status === 'deleted') {
      list = list.filter(x => x.baseUrl !== target.baseUrl);
      clearMessageCache();
      current = null;
      draft = null;
      selected = -1;
      $('im-side')?.classList.add('d-none');
      $('im-side-empty')?.classList.remove('d-none');
      renderList();
      render();
      updateStatus();
      toast.success('已刪除');
      notifyEmbedSaved('imagemap');
    } else if (r.status === 'reload') {
      putInList(r.current);
      reopen(r.current);
      toast.info('已載入對方的版本');
    } else if (r.status === 'error') {
      toast.error(`刪除失敗：${r.message}`);
    }
  }, '');
}
