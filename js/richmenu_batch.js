/**
 * Rich Menu 頁 →「批次換選單」：綁在舊選單的好友一次改綁到新選單。
 * 後端：worker_src/handler/richmenu_batch.js（owner 限定）。
 */
import { api } from "../helper/api.client.js";

const PHASE_TEXT = { ongoing: "LINE 處理中…", succeeded: "完成：綁在舊選單的好友都換到新選單了。", failed: "LINE 處理失敗，請稍後再試一次。" };

function setStatus(text, cls = "text-muted") {
  const el = document.getElementById("batch-status");
  if (!el) return;
  el.textContent = text;
  el.className = `small ${cls}`;
}

function fillSelect(select, menus) {
  select.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "請選擇";
  placeholder.disabled = true;
  placeholder.selected = true;
  select.appendChild(placeholder);
  for (const m of menus) {
    const opt = document.createElement("option");
    opt.value = m.richMenuId;
    opt.textContent = m.richMenuAliasId ? `${m.name}（${m.richMenuAliasId}）` : m.name;
    select.appendChild(opt);
  }
}

async function loadMenus() {
  setStatus("讀取選單中…");
  try {
    const data = await api.get("/richmenu/list", { showErrorToast: false });
    const menus = (data && data.richmenus) || [];
    fillSelect(document.getElementById("batch-from"), menus);
    fillSelect(document.getElementById("batch-to"), menus);
    setStatus(menus.length < 2 ? "LINE 上至少要有兩個選單才能換。" : "");
  } catch (err) {
    setStatus(`讀取選單失敗：${err?.message || err}`, "text-danger");
  }
}

async function pollProgress(requestId, tries = 0) {
  if (!requestId) return;
  try {
    const res = await api.get(`/richmenu/batch-progress?requestId=${encodeURIComponent(requestId)}`, { showErrorToast: false });
    const phase = res && res.phase;
    const cls = phase === "failed" ? "text-danger" : phase === "succeeded" ? "text-success" : "text-muted";
    const extra = document.getElementById("batch-status").dataset.extra || "";
    setStatus(`${PHASE_TEXT[phase] || phase}${extra}`, cls);
    if (phase === "ongoing" && tries < 20) setTimeout(() => pollProgress(requestId, tries + 1), 3000);
  } catch {
    // 查不到進度不影響結果，LINE 會自己做完
  }
}

async function submit() {
  const from = document.getElementById("batch-from").value;
  const to = document.getElementById("batch-to").value;
  if (!from || !to || from === to) {
    setStatus("請選兩個不同的選單。", "text-danger");
    return;
  }
  const fromText = document.getElementById("batch-from").selectedOptions[0].textContent;
  const toText = document.getElementById("batch-to").selectedOptions[0].textContent;
  if (!window.confirm(`把綁在「${fromText}」的所有好友換到「${toText}」？\n舊選單不會被刪。`)) return;

  const btn = document.getElementById("batch-replace-submit");
  btn.disabled = true;
  setStatus("送出中…");
  try {
    const res = await api.post("/richmenu/batch-replace", { from, to }, { rawResponse: true });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.success) {
      setStatus((data && data.message) || `失敗（${res.status}）`, "text-danger");
      return;
    }
    let extra = "";
    if (data.rulesRepointed > 0) extra += ` 分眾規則 ${data.rulesRepointed} 條已改指新選單。`;
    if (data.rulesError) extra += ` ${data.rulesError}`;
    if (data.fromIsDefault) extra += " 注意：舊選單是目前的預設選單，看預設的人沒有被換，請另外把新選單設為預設。";
    document.getElementById("batch-status").dataset.extra = extra;
    setStatus(`LINE 已接受，處理中…${extra}`);
    pollProgress(data.requestId);
  } catch (err) {
    setStatus(`失敗：${err?.message || err}`, "text-danger");
  } finally {
    btn.disabled = false;
  }
}

export function initRichmenuBatch() {
  const modal = document.getElementById("batch-replace-modal");
  const btn = document.getElementById("batch-replace-submit");
  if (!modal || !btn) return;
  modal.addEventListener("show.bs.modal", () => {
    document.getElementById("batch-status").dataset.extra = "";
    loadMenus();
  });
  btn.addEventListener("click", submit);
}
