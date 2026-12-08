/**
 * 歡迎訊息（Tim 2026-12-08，訊息頁重整第 2 步；以前這頁只有空殼，存不了）。
 * 回覆的編輯、預覽、檢查跟關鍵字共用 js/reply_editor.js。
 * 後端：GET /welcome/get、POST /welcome/save（worker_src/handler/welcome.js），webhook 加好友時讀同一份。
 */
import { setUserId } from "../helper/state.js";
import { api } from "../helper/api.client.js";
import { toast, withButtonLoading } from "../helper/toast.js";
import { createReplyEditor, postForResult } from './reply_editor.js';

const $ = (id) => document.getElementById(id);
let editor = null;
let baseline = '';
let loaded = false;

function snapshot() {
  return JSON.stringify({ enabled: !!$('welcome-enabled')?.checked, ...editor.get() });
}

function updateStatus() {
  const enabled = !!$('welcome-enabled')?.checked;
  const state = $('welcome-state');
  if (state) state.textContent = enabled ? '開著：新加入的好友會收到右邊這些訊息' : '關著：加好友時不送任何訊息';
  const el = $('save-status');
  if (!el) return;
  el.replaceChildren();
  if (!loaded) return;
  const badge = document.createElement('span');
  if (snapshot() !== baseline) { badge.className = 'badge bg-warning text-dark'; badge.textContent = '⚠️ 有未儲存的修改'; }
  else { badge.className = 'badge bg-success'; badge.textContent = '✅ 已儲存'; }
  el.appendChild(badge);
}

export async function pageInit(pageData) {
  setUserId(pageData.userId);
  loaded = false;
  editor = createReplyEditor({
    editorEl: $('re-editor'),
    previewEl: $('re-preview'),
    checkEl: $('re-check'),
    min: 0,
    onChange: updateStatus,
  });
  editor.render();
  $('welcome-enabled')?.addEventListener('change', updateStatus);
  $('save-welcome')?.addEventListener('click', save);

  const [res] = await Promise.all([
    api.get('/welcome/get', { showErrorToast: false }).catch(() => null),
    editor.loadLibrary(),
  ]);
  if (!res || !res.success) {
    toast.error('讀不到目前的歡迎訊息，請重新整理');
    return;
  }
  $('welcome-enabled').checked = res.data.enabled === true;
  editor.set({ replies: res.data.replies, quickReplyId: res.data.quickReplyId });
  baseline = snapshot();
  loaded = true;
  updateStatus();
}

async function save() {
  if (!loaded) return;
  const enabled = !!$('welcome-enabled').checked;
  const { replies, quickReplyId } = editor.get();
  if (enabled && !replies.length) { toast.warning('開著的話至少要 1 則回覆'); return; }
  if (replies.length && !editor.passes()) return;
  await withButtonLoading($('save-welcome'), async () => {
    const res = await postForResult('/welcome/save', { enabled, replies, quickReplyId });
    if (!res.ok) {
      toast.error(`儲存失敗：${res.error}`);
      return;
    }
    baseline = snapshot();
    updateStatus();
    toast.success(enabled ? '已儲存，新好友會收到這些訊息' : '已儲存（目前關著）');
  }, '儲存中...');
}
