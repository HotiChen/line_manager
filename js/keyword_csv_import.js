/**
 * 關鍵字頁「CSV 匯入」：貼上或選檔 → 預覽 → 匯入（POST /keyword/import，只新增不覆蓋）
 * 解析規則在 helper/keyword_csv.js（後端會再檢查一次）。
 */
import { api } from "../helper/api.client.js";
import { toast } from "../helper/toast.js";
import { parseCsv, buildKeywordImport } from "../helper/keyword_csv.js";

let pending = { items: [], errors: [] };

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function preview() {
  const text = document.getElementById("csv-import-text").value;
  const box = document.getElementById("csv-import-preview");
  const submit = document.getElementById("csv-import-submit");
  pending = text.trim() ? buildKeywordImport(parseCsv(text)) : { items: [], errors: [] };
  box.replaceChildren();
  submit.disabled = pending.items.length === 0;
  if (!text.trim()) return;

  const replies = pending.items.reduce((n, i) => n + i.replies.length, 0);
  box.appendChild(el("div", `可匯入：${pending.items.length} 個關鍵字、${replies} 則回覆`, "fw-bold mb-1"));
  if (pending.items.length) {
    const ul = el("ul", undefined, "mb-1");
    for (const item of pending.items.slice(0, 8)) {
      const tags = item.addTags.length ? `（標籤：${item.addTags.join("、")}）` : "";
      ul.appendChild(el("li", `${item.keyword} → ${item.replies.length} 則回覆${tags}`));
    }
    if (pending.items.length > 8) ul.appendChild(el("li", `…還有 ${pending.items.length - 8} 個`));
    box.appendChild(ul);
  }
  if (pending.errors.length) {
    const warn = el("div", undefined, "alert alert-warning py-1 px-2 mb-0");
    warn.appendChild(el("div", `這些列不會匯入（${pending.errors.length}）：`, "fw-bold"));
    for (const e of pending.errors.slice(0, 10)) warn.appendChild(el("div", `第 ${e.line} 列：${e.reason}`));
    box.appendChild(warn);
  }
}

async function submit(onDone) {
  const btn = document.getElementById("csv-import-submit");
  btn.disabled = true;
  try {
    const res = await api.post("/keyword/import", { items: pending.items }, { rawResponse: true });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.success) {
      toast.error((data && data.error) || `匯入失敗（${res.status}）`);
      return;
    }
    const skipped = data.skipped.length ? `，${data.skipped.length} 個已經有了所以跳過（${data.skipped.slice(0, 5).join("、")}${data.skipped.length > 5 ? "…" : ""}）` : "";
    toast.success(`已匯入 ${data.added.length} 個關鍵字${skipped}`);
    document.getElementById("csv-import-text").value = "";
    preview();
    window.bootstrap?.Modal.getInstance(document.getElementById("csv-import-modal"))?.hide();
    if (onDone) await onDone();
  } catch (err) {
    toast.error(`匯入失敗：${err?.message || err}`);
  } finally {
    btn.disabled = pending.items.length === 0;
  }
}

export function initKeywordCsvImport(onDone) {
  const text = document.getElementById("csv-import-text");
  const file = document.getElementById("csv-import-file");
  const btn = document.getElementById("csv-import-submit");
  if (!text || !file || !btn) return;
  text.addEventListener("input", preview);
  file.addEventListener("change", async () => {
    const f = file.files && file.files[0];
    if (!f) return;
    text.value = await f.text();
    file.value = "";
    preview();
  });
  btn.addEventListener("click", () => submit(onDone));
}
