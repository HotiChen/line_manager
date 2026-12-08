/**
 * 個人設定 →「設定搬家」：匯出目前官方帳號的設定，或把檔案加進目前的帳號。
 * 後端：worker_src/handler/settings_transfer.js（owner 限定，一律新增、不覆蓋）。
 */
import { api } from "../helper/api.client.js";

const REASON_TEXT = {
  bridge: "IP 串接按鈕（新帳號接上 IP 後才會動）",
  contact: "聯絡攝影師（要在新帳號設定通知對象）",
  liff: "LIFF 連結（換帳號要換成新的 LIFF ID）",
  richmenu_missing: "對應的選單沒建成，規則沒有匯入",
  switch_missing: "切換按鈕的目標選單沒建成，按了不會動",
};

const SKIP_TEXT = {
  same_id: "目前帳號已有同一筆",
  same_keyword: "目前帳號已有同一個關鍵字",
  exists: "目前帳號已有設定，保留原本的",
};

const TYPE_TEXT = {
  keywords: "關鍵字", flexList: "Flex 卡片", images: "圖片訊息", imagemaps: "Imagemap",
  quickReplies: "Quick Reply", welcome: "歡迎訊息", tierConfig: "等級設定", tags: "標籤",
  segmentedRichMenuRules: "分眾選單規則", flows: "Flow", richmenus: "Rich Menu",
};

const typeName = (t) => TYPE_TEXT[t] || t;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function section(title, items) {
  const box = el("div", null, "mb-3");
  box.appendChild(el("div", `${title}（${items.length}）`, "fw-bold mb-1"));
  const ul = el("ul", null, "small mb-0");
  for (const text of items) ul.appendChild(el("li", text));
  box.appendChild(ul);
  return box;
}

export function renderReport(container, report) {
  container.replaceChildren();
  if (!report) {
    container.appendChild(el("p", "還沒有匯入過。", "text-muted small mb-0"));
    return;
  }

  const added = Object.entries(report.added || {}).filter(([, n]) => n > 0)
    .map(([t, n]) => `${typeName(t)} ${n} 筆`);
  const rm = report.richmenus || {};
  const summary = el("p", null, "mb-2");
  summary.textContent = `新增：${added.length ? added.join("、") : "沒有"}；Rich Menu 建立 ${(rm.created || []).length} 個。`;
  container.appendChild(summary);

  const pending = report.pending || [];
  if (pending.length) {
    const box = section("待處理", pending.map(p => `${typeName(p.type)}「${p.name}」：${REASON_TEXT[p.reason] || p.reason}`));
    box.classList.add("alert", "alert-warning", "py-2");
    container.appendChild(box);
  }
  if ((rm.errors || []).length) {
    const box = section("Rich Menu 沒建成", rm.errors.map(e => `「${e.name}」：${e.error}`));
    box.classList.add("alert", "alert-danger", "py-2");
    container.appendChild(box);
  }
  if (rm.sourceDefault) {
    container.appendChild(el("p", `原帳號的預設選單是「${rm.sourceDefault}」。為了不立刻換掉所有好友看到的選單，這裡沒有設預設，請到 Rich Menu 頁自己設定。`, "small"));
  }
  if ((rm.aliasRenamed || []).length) {
    container.appendChild(section("選單別名已被使用，改名", rm.aliasRenamed.map(a => `${a.from} → ${a.to}`)));
  }
  if ((report.renamed || []).length) {
    container.appendChild(section("同名，加上「（匯入）」", report.renamed.map(r => `${typeName(r.type)}：${r.from} → ${r.to}`)));
  }
  if ((report.skipped || []).length) {
    container.appendChild(section("跳過（目前帳號已有）", report.skipped.map(s => `${typeName(s.type)}「${s.name}」：${SKIP_TEXT[s.reason] || s.reason}`)));
  }
}

function setStatus(text, isError = false) {
  const status = document.getElementById("transfer-status");
  if (!status) return;
  status.textContent = text;
  status.className = `small mt-2 ${isError ? "text-danger" : "text-muted"}`;
}

async function doExport() {
  const btn = document.getElementById("transfer-export");
  btn.disabled = true;
  setStatus("匯出中…（Rich Menu 圖片較多時要等一下）");
  try {
    const bundle = await api.get("/transfer/export", { timeout: 120000, showErrorToast: false });
    const blob = new Blob([JSON.stringify(bundle)], { type: "application/json" });
    const name = (bundle.source && bundle.source.displayName) || "oa";
    const date = (bundle.exportedAt || new Date().toISOString()).slice(0, 10);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `lm-settings-${name}-${date}.json`.replace(/[\\/:*?"<>|\s]+/g, "_");
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setStatus(`已匯出：${(bundle.richmenus || []).length} 個 Rich Menu、${(bundle.flows || []).length} 個 Flow。`);
  } catch (err) {
    setStatus(`匯出失敗：${err?.message || err}`, true);
  } finally {
    btn.disabled = false;
  }
}

async function doImport(file) {
  const btn = document.getElementById("transfer-import");
  let bundle;
  try {
    bundle = JSON.parse(await file.text());
  } catch {
    setStatus("這不是 LM 匯出的設定檔。", true);
    return;
  }
  const from = (bundle.source && bundle.source.displayName) || "另一個帳號";
  const ok = window.confirm(`把「${from}」的設定加進目前選的帳號？\n\n・目前帳號已有的東西不會被改或刪\n・Rich Menu 會在 LINE 上新建，但不會設成預設\n・IP 串接的按鈕會保留，列成「待處理」`);
  if (!ok) return;

  btn.disabled = true;
  setStatus("匯入中…");
  try {
    const res = await api.post("/transfer/import", bundle, { timeout: 180000, showErrorToast: false });
    renderReport(document.getElementById("transfer-report"), res.report);
    setStatus("匯入完成，結果在下面。");
  } catch (err) {
    setStatus(`匯入失敗：${err?.message || err}`, true);
  } finally {
    btn.disabled = false;
  }
}

export async function initSettingsTransfer() {
  const exportBtn = document.getElementById("transfer-export");
  const importBtn = document.getElementById("transfer-import");
  const fileInput = document.getElementById("transfer-file");
  if (!exportBtn || !importBtn || !fileInput) return;

  exportBtn.addEventListener("click", doExport);
  importBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if (file) doImport(file);
  });

  try {
    const res = await api.get("/transfer/report", { showErrorToast: false });
    renderReport(document.getElementById("transfer-report"), res && res.report);
  } catch {
    // 不是 owner 時 403：整塊藏起來
    const card = document.getElementById("transfer-card");
    if (card) card.classList.add("d-none");
  }
}
