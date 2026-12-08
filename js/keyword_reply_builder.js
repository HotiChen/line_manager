/**
 * 關鍵字自動回覆（Tim 2026-12-08，訊息頁重整第 2 步）。
 *
 * 跟 Flex 編輯器同一套版面：左邊列表、中間手機預覽＋存檔前檢查、右邊編輯。
 * 回覆的編輯、預覽、檢查都在 js/reply_editor.js（歡迎訊息也用同一個）。
 * 後端以關鍵字本身當 key（/keyword/save），所以已存的關鍵字不能改名，要改就新增一個再刪掉舊的。
 */
import { initKeywordCsvImport } from "./keyword_csv_import.js";
import { getUserId, setUserId } from "../helper/state.js";
import { api } from "../helper/api.client.js";
import { clearMessageCache } from "../helper/message.helper.js";
import { toast, withButtonLoading } from "../helper/toast.js";
import { showConfirm } from '../helper/modal.helper.js';
import { pickKeywordStats, EMPTY_KEYWORD_STATS } from '../helper/keyword_stats.js';
import { replySummary, normalizeReply } from '../helper/reply_list.js';
import { createReplyEditor, postForResult } from './reply_editor.js';

let keywords = [];
let current = null;       // 正在編輯的那一筆（null + editing = 新增）
let editing = false;
let baseline = '';        // 載入時的內容，用來判斷有沒有改
let editor = null;
const statsCache = new Map();

const $ = (id) => document.getElementById(id);
const splitTags = (v) => String(v || '').split(',').map(t => t.trim()).filter(Boolean);

function snapshot() {
  if (!editing) return '';
  const { replies, quickReplyId } = editor.get();
  return JSON.stringify({
    keyword: $('keyword-input')?.value.trim() || '',
    replies, quickReplyId,
    addTags: splitTags($('keyword-add-tags')?.value),
    removeTags: splitTags($('keyword-remove-tags')?.value),
  });
}

function isDirty() {
  return editing && snapshot() !== baseline;
}

function updateStatus() {
  const el = $('save-status');
  if (!el) return;
  el.replaceChildren();
  if (!editing) return;
  const badge = document.createElement('span');
  if (isDirty()) { badge.className = 'badge bg-warning text-dark'; badge.textContent = '⚠️ 有未儲存的修改'; }
  else if (current) { badge.className = 'badge bg-success'; badge.textContent = '✅ 已儲存'; }
  else return;
  el.appendChild(badge);
}

export async function pageInit(pageData) {
  setUserId(pageData.userId);

  editor = createReplyEditor({
    editorEl: $('re-editor'),
    previewEl: $('re-preview'),
    checkEl: $('re-check'),
    min: 1,
    onChange: updateStatus,
  });

  initKeywordCsvImport(() => loadList());
  $('create-keyword-btn')?.addEventListener('click', () => openKeyword(null));
  $('save-keyword-btn')?.addEventListener('click', saveKeyword);
  $('delete-keyword-btn')?.addEventListener('click', () => current && deleteKeywords([current.keyword]));
  $('delete-selected-btn')?.addEventListener('click', () => {
    const picked = [...document.querySelectorAll('.keyword-checkbox:checked')].map(cb => cb.dataset.keyword);
    if (!picked.length) { toast.warning('先勾選要刪除的關鍵字'); return; }
    deleteKeywords(picked);
  });
  $('refresh-stats-btn')?.addEventListener('click', async (e) => {
    statsCache.clear();
    await withButtonLoading(e.currentTarget, () => loadList(), '');
  });
  $('select-all-checkbox')?.addEventListener('change', (e) => {
    document.querySelectorAll('#reply-list .re-list-row:not(.d-none) .keyword-checkbox').forEach(cb => { cb.checked = e.target.checked; });
  });
  $('keyword-search')?.addEventListener('input', (e) => filterList(e.target.value));
  for (const id of ['keyword-input', 'keyword-add-tags', 'keyword-remove-tags']) $(id)?.addEventListener('input', updateStatus);

  editor.render();
  await Promise.all([loadList(), editor.loadLibrary()]);
}

async function loadList() {
  try {
    const json = await api.get('/keyword/list');
    keywords = (json.data || []).map(item => {
      // 很舊的格式：{ replyType, replyContent }
      if (!Array.isArray(item.replies)) {
        item.replies = item.replyType ? [{ type: item.replyType, text: item.replyContent || '' }] : [];
      }
      return item;
    });
  } catch (err) {
    console.error('❌ 載入關鍵字失敗', err);
    keywords = [];
  }
  renderList();
  loadStats();
}

function renderList() {
  const box = $('reply-list');
  if (!box) return;
  box.replaceChildren();
  const count = $('keyword-count');
  if (count) count.textContent = `(${keywords.length})`;
  if (!keywords.length) {
    const empty = document.createElement('div');
    empty.className = 'text-muted small p-3';
    empty.textContent = '還沒有關鍵字，按右上角「新增關鍵字」。';
    box.appendChild(empty);
    return;
  }
  for (const item of keywords) box.appendChild(renderRow(item));
  filterList($('keyword-search')?.value || '');
}

function renderRow(item) {
  const row = document.createElement('div');
  row.className = 'list-group-item re-list-row d-flex gap-2 align-items-start';
  if (current && current.keyword === item.keyword) row.classList.add('re-active');
  row.dataset.keyword = item.keyword;
  row.dataset.search = `${item.keyword} ${item.replies.map(replySummary).join(' ')}`.toLowerCase();

  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.className = 'keyword-checkbox form-check-input mt-1';
  cb.dataset.keyword = item.keyword;
  cb.addEventListener('click', (e) => e.stopPropagation());

  const main = document.createElement('div');
  main.className = 'flex-grow-1 overflow-hidden';
  const title = document.createElement('div');
  title.className = 'fw-bold text-truncate';
  title.textContent = item.keyword;
  const meta = document.createElement('div');
  meta.className = 're-list-meta';
  meta.textContent = `${item.replies.length} 則：${item.replies.map(r => replySummary(normalizeReply(r))).join('／')}`;
  const badges = document.createElement('div');
  badges.className = 'd-flex flex-wrap gap-1 mt-1';
  if (item.quickReplyId) {
    const b = document.createElement('span');
    b.className = 'badge bg-warning text-dark';
    b.textContent = '⚡ QR';
    badges.appendChild(b);
  }
  // 只限按鈕：客人打字不會觸發，只有 Rich Menu 按鈕會（Flow Designer 建的）
  if (item.buttonOnly === true) {
    const b = document.createElement('span');
    b.className = 'badge bg-info text-dark';
    b.title = '只有 Rich Menu 按鈕會觸發，客人打字不會';
    b.textContent = '按鈕專用';
    badges.appendChild(b);
  }
  const stat = document.createElement('span');
  stat.className = 'badge text-bg-light border';
  stat.dataset.statFor = item.keyword;
  stat.title = '總觸發／本月／上月';
  stat.textContent = '…';
  badges.appendChild(stat);
  main.append(title, meta, badges);
  row.append(cb, main);
  row.addEventListener('click', () => openKeyword(item));
  return row;
}

async function loadStats() {
  await Promise.all(keywords.map(async (item) => {
    let s = statsCache.get(item.keyword);
    if (!s) {
      try {
        // 後端回的是 { success, stats }，不是 { data }
        s = pickKeywordStats(await api.post('/keyword/stats', { keyword: item.keyword }, { showErrorToast: false }));
      } catch {
        s = { ...EMPTY_KEYWORD_STATS };
      }
      statsCache.set(item.keyword, s);
    }
    const el = document.querySelector(`[data-stat-for="${CSS.escape(item.keyword)}"]`);
    if (el) el.textContent = `${s.total || 0}／${s.thisMonth || 0}／${s.lastMonth || 0}`;
  }));
}

function filterList(term) {
  const t = String(term || '').toLowerCase().trim();
  let shown = 0;
  document.querySelectorAll('#reply-list .re-list-row').forEach(row => {
    const hit = !t || row.dataset.search.includes(t);
    row.classList.toggle('d-none', !hit);
    if (hit) shown++;
  });
  const out = $('search-result-count');
  if (out) out.textContent = t ? `找到 ${shown} 個` : '';
}

async function openKeyword(item) {
  if (isDirty()) {
    const ok = await showConfirm({ title: '捨棄修改', message: '目前的修改還沒儲存，確定要換到別的關鍵字嗎？', type: 'warning' });
    if (!ok) return;
  }
  current = item;
  editing = true;
  $('keyword-editor-empty')?.classList.add('d-none');
  $('keyword-editor')?.classList.remove('d-none');
  const input = $('keyword-input');
  input.value = item ? item.keyword : '';
  input.readOnly = !!item;
  $('keyword-input-hint').textContent = item ? '已存的關鍵字不能改名（要改就新增一個，再刪掉這個）' : '客人打的字完全一樣才會觸發';
  $('keyword-button-only')?.classList.toggle('d-none', !(item && item.buttonOnly === true));
  $('keyword-add-tags').value = item?.addTags ? item.addTags.join(', ') : '';
  $('keyword-remove-tags').value = item?.removeTags ? item.removeTags.join(', ') : '';
  $('delete-keyword-btn').disabled = !item;
  // keyword 層級的 Quick Reply；舊資料可能掛在某一則回覆上
  const qr = item?.quickReplyId || item?.replies?.find(r => r.quickReplyId)?.quickReplyId || null;
  editor.set({ replies: item ? item.replies : [], quickReplyId: qr });
  baseline = snapshot();
  updateStatus();
  document.querySelectorAll('#reply-list .re-list-row').forEach(r => r.classList.toggle('re-active', !!item && r.dataset.keyword === item.keyword));
  if (!item) input.focus();
}

let saving = false;
async function saveKeyword() {
  if (saving || !editing) return;
  const keyword = $('keyword-input').value.trim();
  if (!keyword) { toast.warning('請輸入關鍵字'); $('keyword-input').focus(); return; }
  if (!current && keywords.some(k => k.keyword.toLowerCase() === keyword.toLowerCase())) {
    toast.warning(`關鍵字「${keyword}」已經有了`);
    return;
  }
  if (!editor.passes()) return;
  const { replies, quickReplyId } = editor.get();
  const body = {
    keyword,
    replies,
    addTags: splitTags($('keyword-add-tags').value),
    removeTags: splitTags($('keyword-remove-tags').value),
  };
  if (quickReplyId) body.quickReplyId = quickReplyId;

  saving = true;
  try {
    await withButtonLoading($('save-keyword-btn'), async () => {
      const res = await postForResult('/keyword/save', body);
      if (!res.ok) {
        toast.error(`儲存失敗：${res.error}`);
        return;
      }
      const newTags = res.body.newTagsRegistered;
      toast.success(newTags && newTags.length ? `已儲存，並建立 ${newTags.length} 個新標籤：${newTags.join(', ')}` : '已儲存');
      clearMessageCache();
      await loadList();
      editing = false; // 已存，換過去不用再問
      await openKeyword(keywords.find(k => k.keyword === keyword) || null);
    }, '儲存中...');
  } finally {
    saving = false;
  }
}

async function deleteKeywords(list) {
  const ok = await showConfirm({
    title: '刪除關鍵字',
    message: list.length === 1 ? `確定要刪除關鍵字「${list[0]}」嗎？` : `確定要刪除 ${list.length} 個關鍵字嗎？`,
    type: 'danger',
    confirmText: '刪除',
  });
  if (!ok) return;
  let done = false;
  try {
    await api.post('/keyword/delete', { keywords: list }, { showErrorToast: false });
    done = true;
    toast.success(`已刪除 ${list.length} 個關鍵字`);
  } catch (err) {
    toast.error(`刪除失敗：${err.message || err}`);
  }
  if (done && current && list.includes(current.keyword)) {
    current = null;
    editing = false;
    $('keyword-editor')?.classList.add('d-none');
    $('keyword-editor-empty')?.classList.remove('d-none');
    editor.set({ replies: [] });
    updateStatus();
  }
  const all = $('select-all-checkbox');
  if (all) all.checked = false;
  await loadList();
}
