/**
 * renderSavedFlexList
 * 渲染左側/列表區的 Flex Messages，將全域 `allFlexMessages` 反映到 UI 上。
 * 
 * Why (為什麼要這樣寫):
 * - 所有針對 Flex 的增刪改都是在記憶體中（allFlexMessages）進行，此函式負責將記憶體狀態（包括新增、修改、刪除標籤）單向綁定到 DOM 上，確保 UI 與 State 的一致性，減少直接操作 DOM 產生的混亂。
 * 
 * Pre-conditions:
 * - `allFlexMessages` 必須是陣列，且 DOM 必須存在 `#saved-flex-list`。
 * Post-conditions:
 * - 列表容器將被清空並重新填入最新狀態的 Flex 卡片。
 */
function renderSavedFlexList() {
  const container = document.getElementById('saved-flex-list');
  if (!container) return;

  setInnerHTML(container, '');
  if (allFlexMessages.length === 0) {
    setInnerHTML(container, "<div class='text-muted'>目前沒有已儲存的 Flex</div>");
    return;
  }

  allFlexMessages.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'card mb-2 p-2';
    card.dataset.id = item.id;

    if (item.isDeleted) {
      card.classList.add('bg-light', 'text-muted');
      card.style.opacity = '0.6';
      card.style.cursor = 'not-allowed';
    } else {
      card.style.cursor = 'pointer';
    }

    // NEW: Highlighting logic is now part of the render function
    if (currentFlex && item.id === currentFlex.id) {
      card.style.border = '2px solid #0d6efd';
      card.style.boxShadow = '0 0 0 3px rgba(13, 110, 253, 0.25)';
    }

    const row = document.createElement('div');
    row.className = 'd-flex justify-content-between align-items-center';

    const titleContainer = document.createElement('div');
    const title = document.createElement('span');
    title.className = 'fw-bold';
    title.textContent = `${index + 1}. ${item.title || item.name || '未命名'} `;
    titleContainer.appendChild(title);

    if (item.isDeleted) {
      const badge = document.createElement('span');
      badge.className = 'badge bg-danger ms-2';
      badge.textContent = '刪除';
      titleContainer.appendChild(badge);
    } else if (item.isNew) {
      const badge = document.createElement('span');
      badge.className = 'badge bg-success ms-2';
      badge.textContent = '新增';
      titleContainer.appendChild(badge);
    } else if (item.isUpdated) {
      const badge = document.createElement('span');
      badge.className = 'badge bg-warning text-dark ms-2';
      badge.textContent = '修改';
      titleContainer.appendChild(badge);
    }

    row.appendChild(titleContainer);
    card.appendChild(row);

    // 生成縮圖預覽
    if (item.contents) {
      const previewWrapper = document.createElement('div');
      // 修改樣式：設定固定寬度和改善顯示
      previewWrapper.style.cssText = "width: 1520px; transform: scale(0.25); transform-origin: top left; height: 120px; pointer-events: none; margin-top: 5px; overflow: hidden; background: rgba(248, 249, 250, 0.5); border: 1px solid #dee2e6; border-radius: 4px;";

      try {
        const previewContents = item.contents.type === 'carousel' ? item.contents.contents[0] : item.contents;

        if (previewContents) {
          const previewElement = createNameCardComponent(previewContents, false, false, null);

          if (previewElement) {
            previewWrapper.appendChild(previewElement);
          } else {
            console.warn(`[renderSavedFlexList] ⚠️ createNameCardComponent returned null for ${item.title}`);
            setInnerHTML(previewWrapper, '<div class="text-warning small">預覽元素為空</div>');
          }
        } else {
          console.warn(`[renderSavedFlexList] ⚠️ No preview contents for ${item.title}`);
          setInnerHTML(previewWrapper, '<div class="text-warning small">無預覽內容</div>');
        }
      } catch (e) {
        console.error(`[renderSavedFlexList] ❌ Could not generate preview for ${item.title}:`, e);
        setInnerHTML(previewWrapper, '<div class="text-danger small">無法產生預覽</div>');
      }
      card.appendChild(previewWrapper);
    } else {
      console.warn(`[renderSavedFlexList] ⚠️ Item ${item.title} has no contents`);
    }

    container.appendChild(card);
  });
}

// 搜尋篩選 Flex 列表
function filterFlexList(searchTerm) {
  const cards = document.querySelectorAll("#saved-flex-list .card");
  const term = searchTerm.toLowerCase().trim();
  let visibleCount = 0;

  if (!term) {
    // 如果搜尋欄位為空，顯示所有
    cards.forEach(card => {
      card.style.display = "";
      visibleCount++;
    });
  } else {
    cards.forEach(card => {
      const title = card.querySelector("span.fw-bold")?.textContent.toLowerCase() || "";

      if (title.includes(term)) {
        card.style.display = "";
        visibleCount++;
      } else {
        card.style.display = "none";
      }
    });
  }

  // 更新搜尋結果計數
  const resultCount = document.getElementById("flex-search-result-count");
  if (resultCount) {
    if (term) {
      resultCount.textContent = `找到 ${visibleCount} 個符合的 Flex`;
    } else {
      resultCount.textContent = "";
    }
  }
}

let isFetchingFlexList = false;

/**
 * loadAndRenderInitialList
 * 從後端 API 取得現有 Flex 列表並載入記憶體。
 * 
 * Why (為什麼要這樣寫):
 * - 確保編輯器一載入時擁有最完整的對照清單。加入 Lock 鎖防止網路延遲時多次調用引發 Race Condition（載入兩次導致清單重複）。
 * 
 * Pre-conditions:
 * - userId 不得為空。不可並行重複呼叫。
 * Post-conditions:
 * - 取得資料後標記為 clean 狀態 (isNew/isUpdated = false) 並存放於 allFlexMessages。
 */
async function loadAndRenderInitialList(userId) {
  if (!userId) {
    showNotification("無法獲取使用者 ID，功能可能異常", "error");
    return;
  }
  if (isFetchingFlexList) return;
  isFetchingFlexList = true;

  try {
    LoadingManager.show('flex-fetch', '正在從後端讀取列表...');
    const messages = await fetchMessageListByType("flex", userId);
    allFlexMessages = messages.map(m => ({ ...m, isNew: false, isUpdated: false, isDeleted: false }));
    renderSavedFlexList();
  } catch (e) {
    console.error("❌ 載入 Flex 列表失敗:", e);
    const container = document.getElementById('saved-flex-list');
    if (container) setInnerHTML(container, "<div class='text-danger'>無法載入列表，請稍後再試。</div>");
  } finally {
    isFetchingFlexList = false;
    LoadingManager.hide('flex-fetch');
    updateButtonStates();
  }
}

import { withBuiltinActions } from '../helper/richmenu_catalog.js';
import { notifyEmbedSaved } from '../helper/embed.js';
import { getTagList } from './tag.js';
import { showConfirm } from '../helper/modal.helper.js';
import { toast, withButtonLoading } from "../helper/toast.js";
import { setInnerHTML } from "../helper/security.js";
import { createNameCardComponent } from "../js/flexcards.js";
import { renderFlexEditable, markSelected } from "./flex_editor_render.js";
import { renderPropertyPanel } from "./flex_editor_panel.js";
import { getAt, parsePath, bubbleOf } from "../helper/flex_path.js";
import { renderStructure } from "./flex_editor_tree.js";
import {
  createHistory, insertComponent, moveAt, duplicateAt, removeAt, addSection, MAX_BUBBLES,
} from "../helper/flex_ops.js";
import { flexProblems } from "../helper/flex_validate.js";
import { apiBase, debug, getUserId, setUserId } from "../helper/state.js";
import { api } from "../helper/api.client.js";
import {
  detectBuilder,
  getSupportedMsgTypes,
  getSavedMessages,
  formatMessagePreview,
  messageTypeLabels,
  fetchMessageListByType,
  generateMessagePreviewHTML,
  getMessageTypeIcon,
  clearMessageCache,
  refreshMessageType,
  searchMessages,
  uploadImage
} from "../helper/message.helper.js";
import { systemTemplates } from "./shared/flex_templates.js";
import {
  EMPTY_CATALOG,
  loadProductCatalog,
} from "../helper/product_action.js";

// 已連結產品的選單能力目錄（LM-4M）。載不到就是空的，「產品功能」選項會被藏起來。
let productCatalog = withBuiltinActions(EMPTY_CATALOG); // 聯絡攝影師（LM 內建）在載入前就能選

// 顯示通知
function showNotification(message, type = "info") {
  if (toast[type]) {
    toast[type](message);
  } else {
    toast.info(message);
  }
}

/**
 * 畫預覽（Tim 2026-12-08）：每個元件帶 data-flex-path，點了在右邊屬性面板編輯。
 * 每次重畫順便記一步復原（內容沒變就不記），所以所有改動（面板、結構、bubble 按鈕、匯入 JSON）都能復原。
 */
function renderPreview() {
  const host = document.getElementById('fe-preview');
  if (!host) return;
  // 整份換掉（載入別的 Flex、匯入 JSON）或結構變了（刪 bubble）：面板手上的元件已經不是這個路徑的了
  if (panelRoot !== flexJson || (selectedPath && getAt(flexJson, selectedPath) !== panelNode)) {
    if (panelRoot !== flexJson || !isComponentAt(flexJson, selectedPath)) selectedPath = null;
    renderPanel();
  }
  host.replaceChildren(renderFlexEditable(flexJson, { selectedPath }));
  editHistory.record(JSON.stringify(flexJson), pendingGroup);
  pendingGroup = null;
  renderTree();
  renderCheck();
  updateBubbleCount();
  checkUnsavedChanges();
}

/** 預覽下方：會被 LINE 退回的地方（helper/flex_validate.js），點一筆就選到那個元件 */
function renderCheck() {
  const box = document.getElementById('fe-check');
  if (!box) return;
  box.replaceChildren();
  const isEmpty = !flexJson || !flexJson.type || (flexJson.type === 'carousel' && !(flexJson.contents || []).length);
  if (isEmpty) return;
  const { errors, warnings } = flexProblems(flexJson);
  const head = document.createElement('div');
  head.className = `small fw-bold ${errors.length ? 'text-danger' : warnings.length ? 'text-warning' : 'text-success'}`;
  head.dataset.checkSummary = errors.length ? 'error' : warnings.length ? 'warning' : 'ok';
  head.textContent = errors.length
    ? `⛔ 有 ${errors.length} 個地方 LINE 會退回，改好才能儲存`
    : warnings.length ? `⚠️ ${warnings.length} 個提醒` : '✅ 檢查通過';
  box.appendChild(head);
  const list = document.createElement('ul');
  list.className = 'list-unstyled small mb-0 mt-1';
  for (const [items, cls] of [[errors, 'text-danger'], [warnings, 'text-warning-emphasis']]) {
    for (const p of items.slice(0, 20)) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn-link btn-sm p-0 text-start ${cls}`;
      b.dataset.checkPath = p.path.join('.');
      b.textContent = p.label ? `${p.label}：${p.message}` : p.message;
      b.addEventListener('click', () => selectPath(p.path));
      li.appendChild(b);
      list.appendChild(li);
    }
  }
  if (list.children.length) box.appendChild(list);
}

/** 存檔前：有 LINE 一定會退回的錯就擋下來，指出第一個 */
function passesCheck(root) {
  const { errors } = flexProblems(root);
  if (!errors.length) return true;
  showNotification(`還有 ${errors.length} 個地方要改（${errors[0].label ? errors[0].label + '：' : ''}${errors[0].message}）`, 'error');
  if (errors[0].path.length) selectPath(errors[0].path);
  document.getElementById('fe-check')?.scrollIntoView?.({ block: 'nearest' });
  return false;
}

// 復原／重做（helper/flex_ops.js createHistory）。換一份 Flex 時重來。
const editHistory = createHistory();
let pendingGroup = null; // 面板連續改同一欄位 → 合成一步

function resetHistory() {
  editHistory.reset(JSON.stringify(flexJson));
}

function renderTree() {
  const tree = document.getElementById('fe-tree');
  if (!tree) return;
  renderStructure(tree, {
    root: flexJson,
    selectedPath,
    canUndo: editHistory.canUndo(),
    canRedo: editHistory.canRedo(),
    select: (path) => selectPath(path),
    act: (op, arg) => structureAction(op, arg),
  });
}

/** 結構工具列、快捷鍵：改 JSON（helper/flex_ops.js），不合規則的跳提示、不動 */
function structureAction(op, arg) {
  if (op === 'undo' || op === 'redo') {
    const state = op === 'undo' ? editHistory.undo() : editHistory.redo();
    if (state === null) return;
    const keep = selectedPath;
    flexJson = JSON.parse(state);
    renderPreview();
    selectPath(keep);
    return;
  }
  if (!selectedPath) {
    showNotification('先點一個元件', 'warning');
    return;
  }
  let result;
  switch (op) {
    case 'insert': result = insertComponent(flexJson, selectedPath, arg); break;
    case 'up': result = moveAt(flexJson, selectedPath, -1); break;
    case 'down': result = moveAt(flexJson, selectedPath, 1); break;
    case 'duplicate': result = duplicateAt(flexJson, selectedPath); break;
    case 'remove': result = removeAt(flexJson, selectedPath); break;
    case 'section': result = addSection(flexJson, selectedPath, arg); break;
    default: return;
  }
  if (result.error) {
    showNotification(result.error, 'warning');
    renderTree(); // 把下拉選單歸位
    return;
  }
  renderPreview();
  selectPath(result.path);
}

function isComponentAt(root, path) {
  const n = getAt(root, path);
  return Boolean(n && typeof n === 'object' && typeof n.type === 'string');
}

/** 目前選到的元件在第幾張 bubble（沒選或單一 bubble 回 0） */
function activeBubbleIndex() {
  if (flexJson && flexJson.type === 'carousel' && selectedPath) {
    const b = bubbleOf(flexJson, selectedPath);
    if (b.index >= 0) return b.index;
  }
  return 0;
}

function selectPath(path) {
  selectedPath = path && isComponentAt(flexJson, path) ? path : null;
  const host = document.getElementById('fe-preview');
  const canvas = host && host.querySelector('.fe-canvas');
  if (canvas) {
    const el = markSelected(canvas, selectedPath);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  renderPanel();
  renderTree();
}

let panelRoot = null; // 面板目前畫的是哪一份 flexJson、哪一個元件
let panelNode = null;

function renderPanel() {
  const panel = document.getElementById('fe-panel');
  if (!panel) return;
  panelRoot = flexJson;
  panelNode = selectedPath ? getAt(flexJson, selectedPath) : null;
  renderPropertyPanel(panel, {
    root: flexJson,
    path: selectedPath,
    productCatalog,
    commit: (group) => {
      pendingGroup = group ? `${(selectedPath || []).join('.')}@${group}` : null;
      renderPreview();
    },
    select: (path) => selectPath(path),
    loadTags: () => getTagList(getUserId()),
    uploadImage,
    notify: showNotification,
  });
}

// 顯示目前 Bubble 數量
function updateBubbleCount() {
  const bubbleCount = (flexJson.type === "carousel" && Array.isArray(flexJson.contents)) ? flexJson.contents.length : 1;
  let bubbleCountEl = document.getElementById("bubble-count");
  if (!bubbleCountEl) return;
  bubbleCountEl.textContent = `${bubbleCount} `;
}


import { showLoader, hideLoader, LoadingManager } from './shared/loader.js';

// NEW: Centralized function to update button states based on selection
function updateButtonStates() {
  const cloneBtn = document.getElementById('clone-list-item-btn');
  const deleteBtn = document.getElementById('delete-flex-btn');

  // Buttons should be enabled only when a valid (non-deleted) item is selected
  const isItemSelected = currentFlex && !currentFlex.isDeleted;

  if (cloneBtn) {
    cloneBtn.disabled = !isItemSelected;
  }
  if (deleteBtn) {
    deleteBtn.disabled = !isItemSelected;
  }
}

// 檢查未儲存變更並顯示狀態
function checkUnsavedChanges() {
  const flexNameInput = document.getElementById("flex-name");
  const statusEl = document.getElementById("save-status");

  if (!flexNameInput || !statusEl) return;

  const flexName = flexNameInput.value.trim();
  const hasName = flexName.length > 0;
  const hasChanges = JSON.stringify(flexJson) !== JSON.stringify(originalFlexJson);

  if (hasChanges && hasName) {
    setInnerHTML(statusEl, '<span class="badge bg-warning text-dark">⚠️ 有未儲存的修改</span>');
    statusEl.classList.remove('d-none');
  } else if (currentFlex && !hasChanges) {
    setInnerHTML(statusEl, '<span class="badge bg-success">✅ 已儲存</span>');
    statusEl.classList.remove('d-none');
  } else {
    statusEl.classList.add('d-none');
  }
}

// 更新同步按鈕狀態（顯示待同步數量）
function updateSyncButtonState() {
  const syncBtn = document.getElementById("sync-flex-btn");
  if (!syncBtn) return;

  const changedCount = allFlexMessages.filter(item =>
    item.isNew || item.isUpdated || item.isDeleted
  ).length;

  if (changedCount > 0) {
    setInnerHTML(syncBtn, `☁️ 同步到 LINE <span class="badge bg-light text-dark ms-1">${changedCount}</span>`);
    syncBtn.classList.remove('btn-outline-success');
    syncBtn.classList.add('btn-warning');
  } else {
    setInnerHTML(syncBtn, '☁️ 同步到 LINE');
    syncBtn.classList.remove('btn-warning');
    syncBtn.classList.add('btn-outline-success');
  }
}

let templateSwiper = null;

// NEW STATE MANAGEMENT
let allFlexMessages = []; // Holds the entire list of flex messages from the backend
let currentFlex = null; // The currently selected flex message object for editing
let flexJson = {}; // The JSON for the active flex message being edited in the preview
let originalFlexJson = {}; // A clean copy of the JSON to check for unsaved changes
let userId = null; // Will be set in pageInit via state.js

let selectedPath = null; // 右側面板正在編輯的元件（JSON 路徑，見 helper/flex_path.js）

export async function pageInit(pageData) {
  // 防止重複執行事件綁定
  const bindMark = document.getElementById('fe-preview');
  if (!bindMark || bindMark.dataset.bound === '1') {
    // 仍然需要載入資料和更新 UI
    setUserId(pageData.userId);
    const userId = getUserId();
    loadAndRenderInitialList(userId);
    return;
  }
  bindMark.dataset.bound = '1';

  setUserId(pageData.userId);
  const userId = getUserId();

  // 已連結產品的選單能力目錄（失敗不影響頁面，只是沒有「產品功能」可選）
  loadProductCatalog().then((catalog) => { productCatalog = catalog; });
  // ... (existing pageInit code)

  // 預覽：點元件就選它（a 連結不跳走）；滑過去標出是哪一個
  bindMark.addEventListener('click', (e) => {
    const hit = e.target.closest('[data-flex-path]');
    if (e.target.closest('a')) e.preventDefault();
    if (!hit || !bindMark.contains(hit)) return;
    e.preventDefault();
    selectPath(parsePath(hit.dataset.flexPath));
  });
  bindMark.addEventListener('mouseover', (e) => {
    bindMark.querySelectorAll('.fe-hover').forEach(x => x.classList.remove('fe-hover'));
    const hit = e.target.closest('[data-flex-path]');
    if (hit && bindMark.contains(hit)) hit.classList.add('fe-hover');
  });
  const onKey = (e) => {
    if (!bindMark.isConnected) { document.removeEventListener('keydown', onKey); return; } // 已離開這一頁
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (document.querySelector('.modal.show')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); structureAction(e.shiftKey ? 'redo' : 'undo'); }
    else if (mod && k === 'y') { e.preventDefault(); structureAction('redo'); }
    else if (e.key === 'Delete' && selectedPath) { e.preventDefault(); structureAction('remove'); }
  };
  document.addEventListener('keydown', onKey);
  bindMark.addEventListener('mouseleave', () => {
    bindMark.querySelectorAll('.fe-hover').forEach(x => x.classList.remove('fe-hover'));
  });
  renderPanel();

  // Load the initial list from the backend, passing the userId
  loadAndRenderInitialList(userId);

  // Add a single delegated event listener for the entire list
  const listContainer = document.getElementById('saved-flex-list');
  if (listContainer) {
    listContainer.addEventListener('click', async (e) => {
      const card = e.target.closest('.card');
      if (!card || !card.dataset.id) return;

      const itemId = card.dataset.id;
      const item = allFlexMessages.find(m => m.id === itemId);

      if (!item) {
        console.warn(`Clicked item with id ${itemId} but not found in allFlexMessages.`);
        return;
      }

      if (item.isDeleted) {
        showNotification("此訊息已被標記為刪除，無法載入", "warning");
        return;
      }

      const isDirty = JSON.stringify(flexJson) !== JSON.stringify(originalFlexJson);
      if (isDirty && currentFlex) {
        const confirmed = await showConfirm({
          title: '捨棄變更',
          message: '您有未儲存的變更，確定要載入嗎？這將會捨棄目前的變更。',
          type: 'warning'
        });
        if (!confirmed) return;
      }

      currentFlex = item;
      flexJson = JSON.parse(JSON.stringify(item.contents));
      originalFlexJson = JSON.parse(JSON.stringify(item.contents));
      resetHistory();
      document.getElementById('flex-name').value = item.title || item.name || '';

      renderPreview();
      renderSavedFlexList(); // Re-render the list to apply highlight
      updateButtonStates();
      showNotification(`已載入 ${item.title || item.name} `, "success");
    });
  }


  // 偵測 builder 類型
  const builder = "flex";

  // 🚀 載入已儲存的 Flex Message 清單

  // === (REWORKED) Button Event Listeners for local-first workflow ===

  // "Update to List" button
  const updateListBtn = document.getElementById("update-list-btn");
  if (updateListBtn) {
    updateListBtn.addEventListener("click", () => {
      const name = document.getElementById("flex-name").value.trim();
      if (!name) {
        showNotification("請為此 Flex Message 命名", "error");
        return;
      }
      if (!passesCheck(flexJson)) return;

      if (currentFlex) {
        // Update existing item
        currentFlex.title = name;
        currentFlex.name = name;
        currentFlex.contents = JSON.parse(JSON.stringify(flexJson));
        if (!currentFlex.isNew) { // Don't overwrite the 'new' status
          currentFlex.isUpdated = true;
        }
      } else {
        // Add new item
        const newFlex = {
          id: `local_${Date.now()} `,
          name: name,
          title: name,
          contents: JSON.parse(JSON.stringify(flexJson)),
          isNew: true,
          isUpdated: false,
          isDeleted: false,
        };
        allFlexMessages.push(newFlex);
        currentFlex = newFlex; // Set the new one as current
      }

      originalFlexJson = JSON.parse(JSON.stringify(flexJson)); // Update clean state
      showNotification("✅ 已儲存修改", "success");
      renderSavedFlexList();
      checkUnsavedChanges(); // 更新狀態顯示
      updateSyncButtonState(); // 更新同步按鈕
    });
  }

  // "Delete from List" button
  const deleteFlexBtn = document.getElementById("delete-flex-btn");
  if (deleteFlexBtn) {
    deleteFlexBtn.addEventListener("click", async () => {
      if (!currentFlex) {
        showNotification("請先從左側列表載入一個訊息", "warning");
        return;
      }

      const confirmed = await showConfirm({
        title: '標記刪除',
        message: `確定要將「${currentFlex.title}」標記為刪除嗎？\n變更將在點擊「上傳」後生效。`,
        type: 'danger'
      });
      if (!confirmed) return;

      currentFlex.isDeleted = true;

      // Reset editor
      currentFlex = null;
      flexJson = {};
      originalFlexJson = {};
      resetHistory();
      document.getElementById('flex-name').value = '';
      renderPreview();

      showNotification("已在列表中標記為刪除", "info");
      renderSavedFlexList();
      updateButtonStates();
    });
  }

  // "Upload Changes to Backend" button
  const syncFlexBtn = document.getElementById("sync-flex-btn");
  if (syncFlexBtn) {
    syncFlexBtn.addEventListener("click", async () => {
      if (!getUserId()) { // Use module-level userId
        showNotification("無法獲取使用者 ID", "error");
        return;
      }

      const confirmed = await showConfirm({
        title: '確認上傳',
        message: '確定要將目前的變更上傳到後台嗎？這將會覆寫後台的資料。',
        type: 'warning',
        confirmText: '上傳'
      });
      if (!confirmed) return;

      // 1. Filter out deleted items
      let payload = allFlexMessages.filter(item => !item.isDeleted);

      // 2. Clean up local-only flags before sending
      payload = payload.map(item => {
        const { isNew, isUpdated, isDeleted, ...itemToSend } = item;
        // By no longer deleting the ID, the locally generated ID becomes permanent.
        return itemToSend;
      });
      const changedIds = new Set(allFlexMessages.filter(i => !i.isDeleted && (i.isNew || i.isUpdated)).map(i => i.id));
      const broken = payload.filter(item => flexProblems(item.contents).errors.length > 0);
      const brokenChanged = broken.filter(item => changedIds.has(item.id));
      if (brokenChanged.length) {
        showNotification(`「${brokenChanged.map(i => i.title || i.name).join('」「')}」還有 LINE 會退回的地方，先改好再同步`, 'error');
        return;
      }


      await withButtonLoading(syncFlexBtn, async () => {
        try {
          const result = await api.post('/flex/sync', { flexs: payload });

          if (!result.success) {
            throw new Error(result.error || "同步失敗");
          }

          showNotification("✅ 成功同步變更到後台！", "success");

          // CRITICAL FIX: Clear the cache before reloading the list
          clearMessageCache();

          // Reload everything from the server to get a fresh, clean state
          await loadAndRenderInitialList(getUserId());
          updateSyncButtonState(); // 更新同步按鈕狀態
          notifyEmbedSaved('flex');

        } catch (err) {
          console.error("❌ 同步失敗:", err);
          showNotification(`❌ 同步失敗: ${err.message}`, "error");
        }
      }, '同步中...');
    });
  }

  // "Clone Current Flex" button
  const cloneListItemBtn = document.getElementById("clone-list-item-btn");
  if (cloneListItemBtn) {
    cloneListItemBtn.addEventListener("click", () => {
      if (!currentFlex) {
        showNotification("請先從列表中選擇一個要複製的 Flex Message", "warning");
        return;
      }

      // Create a deep copy of the current flex message
      const clone = JSON.parse(JSON.stringify(currentFlex));

      // Modify properties for the new clone
      clone.id = `local_${Date.now()} `;
      clone.title = `${currentFlex.title} (複製)`;
      clone.name = clone.title;
      clone.isNew = true;
      clone.isUpdated = false;
      clone.isDeleted = false;

      // Find the index of the current item to insert the clone after it
      const currentIndex = allFlexMessages.findIndex(item => item.id === currentFlex.id);

      if (currentIndex !== -1) {
        allFlexMessages.splice(currentIndex + 1, 0, clone);
      } else {
        // Fallback: just add to the end if the original couldn't be found
        allFlexMessages.push(clone);
      }

      // Set the new clone as the current item
      currentFlex = clone;

      showNotification(`已複製「${clone.title}」`, "success");
      renderSavedFlexList(); // Re-render the list to show the new item and highlight
      updateButtonStates();
    });
  }

  // "Add Bubble" button - Opens the template modal
  const addBubbleBtn = document.getElementById("add-bubble-btn");
  if (addBubbleBtn) {
    addBubbleBtn.addEventListener("click", () => {
      try {
        if (!flexJson) {
          flexJson = { type: "carousel", contents: [] };
        }

        // If the current message is a single bubble, convert it to a carousel first
        if (flexJson.type === "bubble") {
          flexJson = { type: "carousel", contents: [flexJson] };
          renderPreview();
          updateBubbleCount();
        }

        if (flexJson.contents.length >= 12) {
          showNotification("一個輪播訊息中，最多只能有 12 個 Bubble！", "warning");
          return;
        }

        // Open the template selection modal
        const templateModalEl = document.getElementById("templateModal");
        if (templateModalEl) {
          const templateModal = new bootstrap.Modal(templateModalEl);
          templateModal.show();
        }

      } catch (err) {
        console.error("❌ 處理新增 Bubble 流程失敗:", err);
        showNotification("打開樣板選擇視窗時發生錯誤", "error");
      }
    });
  }

  // 綁定複製目前 Bubble 按鈕（簡單複製 activeIndex 的 bubble）
  const cloneFlexBtn = document.getElementById("clone-flex-btn");
  if (cloneFlexBtn) {
    cloneFlexBtn.addEventListener("click", () => {
      try {
        if (!flexJson) return;
        if (flexJson.type === "carousel" && Array.isArray(flexJson.contents) && flexJson.contents.length > 0) {
          const activeIndex = activeBubbleIndex();
          const src = flexJson.contents[activeIndex] || flexJson.contents[0];
          const clone = JSON.parse(JSON.stringify(src));
          if (flexJson.contents.length >= 12) {
            showNotification("最多只能加入 12 個 Bubble！", "warning");
            return;
          }
          const targetIndex = activeIndex + 1;
          flexJson.contents.splice(targetIndex, 0, clone);
          renderPreview();
          updateBubbleCount();
          // 選到新複製的那一張
          selectPath(['contents', targetIndex]);
          return;
        } else if (flexJson.type === "bubble") {
          // 單一 bubble -> 轉成 carousel 並複製一份
          const original = JSON.parse(JSON.stringify(flexJson));
          flexJson = { type: "carousel", contents: [original, JSON.parse(JSON.stringify(original))] };
          renderPreview();
          updateBubbleCount();
          selectPath(['contents', 1]);
          return;
        }
      } catch (err) {
        console.error("❌ 複製 Bubble 失敗:", err);
        showNotification("複製 Bubble 發生錯誤", "error");
      }
    });
  }

  // 新增：建立 start-create-flex-btn 的事件邏輯
  const startCreateFlexBtn = document.getElementById("start-create-flex-btn");
  if (startCreateFlexBtn) {
    startCreateFlexBtn.addEventListener("click", async () => {
      const defaultEmptyBubble = {
        type: "bubble",
        body: { type: "box", layout: "vertical", contents: [] }
      };

      const isEditing = JSON.stringify(flexJson) !== JSON.stringify(defaultEmptyBubble);

      if (isEditing) {
        const decision = await showConfirm({
          title: '儲存變更',
          message: '目前有正在編輯的 Flex Message，要儲存嗎？',
          confirmText: '儲存',
          cancelText: '捨棄變更',
          type: 'info'
        });
        if (decision) {
          toast.success("✅ Flex Message 已儲存");
        }
      }

      // 清空 Flex JSON 為預設空白 bubble
      flexJson = defaultEmptyBubble;

      // 重新 render
      renderPreview();

      // 改為觸發現有的 template modal 邏輯，才能載入 slides
      const openTemplateModalBtn = document.getElementById("open-template-modal");
      if (openTemplateModalBtn) {
        openTemplateModalBtn.click();
      }
    });
  }

  const newFlexBtn = document.getElementById('new-flex-btn');
  if (newFlexBtn) {
    newFlexBtn.addEventListener('click', () => {
      // Clear the input field for the new modal
      const newFlexNameInput = document.getElementById("new-flex-name");
      if (newFlexNameInput) newFlexNameInput.value = '';

      // Show only the naming modal
      const newFlexModalEl = document.getElementById("newFlexModal");
      if (newFlexModalEl) {
        const newFlexModal = new bootstrap.Modal(newFlexModalEl);
        newFlexModal.show();
      }
    });
  }

  // Add logic for the "Create" button inside the naming modal
  const createFlexBtn = document.getElementById('create-flex-btn');
  if (createFlexBtn) {
    createFlexBtn.addEventListener('click', () => {
      const newFlexNameInput = document.getElementById('new-flex-name');
      const flexNameInput = document.getElementById('flex-name'); // Main page's name input
      if (!newFlexNameInput || !flexNameInput) return;

      const newName = newFlexNameInput.value.trim();
      if (!newName) {
        showNotification("請輸入 Flex 名稱", "error");
        return;
      }

      // 1. Set the main page's name input
      flexNameInput.value = newName;

      // 2. Reset the current flex message to an empty carousel
      currentFlex = null; // CRITICAL: Reset current flex to indicate we are in creation mode
      flexJson = { type: "carousel", contents: [] };
      originalFlexJson = JSON.parse(JSON.stringify(flexJson)); // Also reset the clean state
      resetHistory();
      renderPreview(); // This will clear the preview

      // 3. Close the current modal
      const newFlexModal = bootstrap.Modal.getInstance(document.getElementById('newFlexModal'));
      newFlexModal?.hide();

      // 4. Open the template selection modal
      const templateModalEl = document.getElementById("templateModal");
      if (templateModalEl) {
        const templateModal = new bootstrap.Modal(templateModalEl);
        templateModal.show();
        updateButtonStates();
      }
    });
  }
  // Initialize with a clean, empty state
  currentFlex = null;
  flexJson = { type: "carousel", contents: [] };
  originalFlexJson = JSON.parse(JSON.stringify(flexJson));
  selectedPath = null;
  resetHistory();
  document.getElementById('flex-name').value = '';
  renderPreview();
  renderPanel();

  const addCarouselBubbleBtn = document.getElementById("add-carousel-bubble");
  if (addCarouselBubbleBtn) {
    addCarouselBubbleBtn.addEventListener("click", () => {



      const bubble = systemTemplates.hello; // 使用完整樣板
      try {
        if (flexJson.contents.length >= 12) {
          showNotification("最多只能加入 12 個 Bubble！", "warning");
          return;
        }

        if (!flexJson || flexJson.type !== "carousel") {
          const original = flexJson;
          flexJson = {
            type: "carousel",
            contents: [original]
          };
        } else {
          flexJson.contents.push(bubble);
        }
        renderPreview();
        updateBubbleCount();
      } catch (err) {
        showNotification("❌ 加入 bubble 失敗：" + err.message, "error");
        console.error(err);
      }
    });
  }

  // 綁定刪除目前 Bubble 按鈕
  const deleteBubbleBtn = document.getElementById("delete-bubble-btn");
  if (deleteBubbleBtn) {
    deleteBubbleBtn.addEventListener("click", (e) => {
      e.preventDefault();
      deleteCurrentBubble();
    });
  }


  // 綁定清除快取按鈕
  const clearCacheBtn = document.getElementById('clear-cache-btn');
  if (clearCacheBtn) {
    clearCacheBtn.addEventListener('click', () => {
      clearMessageCache();
      showNotification('🧹 快取已清除！正在重新載入列表...', 'info');
      renderSavedFlexList();
    });
  }

  const addButtonBtn = document.getElementById("add-button");
  if (addButtonBtn) {
    addButtonBtn.addEventListener("click", () => {
      const button = {
        type: "button",
        style: "link",
        action: {
          type: "uri",
          label: "新按鈕",
          uri: "https://example.com"
        }
      };
      const target = flexJson.body?.contents;
      if (Array.isArray(target)) {
        target.push(button);
        renderPreview();
      } else {
        toast.error("❌ 無法加入按鈕，找不到可用的 body");
      }
    });
  }

  const openTemplateModalBtn = document.getElementById("open-template-modal");
  if (openTemplateModalBtn) {
    openTemplateModalBtn.addEventListener("click", () => {
      // 移除舊的 swiper
      const templateModalEl = document.getElementById("templateModal");
      if (templateModalEl) {
        const templateModal = new bootstrap.Modal(templateModalEl);
        templateModal.show();
      }
      const wrapper = document.getElementById("template-swiper-wrapper");
      if (wrapper) {
        setInnerHTML(wrapper, ""); // 清空原本內容
        if (Array.isArray(systemTemplates.sampleTemplate.contents)) {
          systemTemplates.sampleTemplate.contents.forEach((bubble, index) => {
            const div = document.createElement("div");
            div.className = "swiper-slide";
            const preview = createNameCardComponent(bubble, false, false, null);
            div.appendChild(preview);
            wrapper.appendChild(div);
          });
        }
      }
      // Removed templateSwiper initialization.
    });
  }



  const insertTemplateBtn = document.getElementById("insert-template-btn");
  if (insertTemplateBtn) {
    insertTemplateBtn.addEventListener("click", () => {
      try {
        if (!templateSwiper) {
          showNotification("樣板選擇器尚未初始化", "error");
          return;
        }

        const activeSlide = templateSwiper.slides[templateSwiper.activeIndex];
        if (!activeSlide || !activeSlide.templateJson) {
          console.error("Could not find template JSON on the active slide.");
          showNotification("找不到對應的樣板資料", "error");
          return;
        }
        const selectedTemplate = activeSlide.templateJson;

        // Since the new flex flow already resets flexJson, we just push the new template.
        if (!flexJson || !Array.isArray(flexJson.contents)) {
          flexJson = { type: "carousel", contents: [] };
        }
        if (flexJson.contents.length >= MAX_BUBBLES) {
          showNotification(`一則 carousel 最多 ${MAX_BUBBLES} 張 bubble`, "warning");
          return;
        }
        flexJson.contents.push(JSON.parse(JSON.stringify(selectedTemplate)));

        // Re-render the main preview
        renderPreview();
        selectPath(['contents', flexJson.contents.length - 1]);

        // Close the modal
        const templateModal = bootstrap.Modal.getInstance(document.getElementById("templateModal"));
        templateModal?.hide();
      } catch (err) {
        console.error("❌ 加入樣板失敗", err);
        showNotification("加入樣板時發生錯誤！", "error");
      }
    });
  }



  // --- Function moved to top of file to fix ReferenceError ---

  // --- Functions moved to top of file ---

  // 工具函式：更新 selector
  function updateBubbleSelector(contents) {
    const selector = document.getElementById("bubble-selector");
    setInnerHTML(selector, "");
    contents.forEach((_, i) => {
      const option = document.createElement("option");
      option.value = i;
      option.textContent = `Bubble ${i + 1} `;
      selector.appendChild(option);
    });
  }

  const modalElTemplate = document.getElementById("templateModal");
  modalElTemplate?.addEventListener("shown.bs.modal", () => {
    const wrapper = document.getElementById("template-swiper-wrapper");
    if (wrapper) {
      setInnerHTML(wrapper, ""); // Clear previous slides

      Object.values(systemTemplates).forEach(template => {
        let bubbles = [];
        if (template.type === 'carousel' && Array.isArray(template.contents)) {
          bubbles = template.contents;
        } else if (template.type === 'bubble') {
          bubbles.push(template);
        } else if (template.type === 'flex' && template.contents && template.contents.type === 'bubble') {
          bubbles.push(template.contents);
        }

        bubbles.forEach(bubble => {
          if (bubble && bubble.type === 'bubble') {
            const slide = document.createElement("div");
            slide.className = "swiper-slide flex-preview-wrapper"; // Add the wrapper class for styling
            slide.templateJson = bubble; // Attach the JSON object to the slide element
            const preview = createNameCardComponent(bubble, false, false, null);
            slide.appendChild(preview);
            wrapper.appendChild(slide);
          }
        });
      });
    }

    if (templateSwiper && typeof templateSwiper.destroy === "function") {
      templateSwiper.destroy(true, true);
      templateSwiper = null;
    }

    templateSwiper = new Swiper(".template-swiper", {
      initialSlide: 0,
      effect: "coverflow",
      grabCursor: true,
      centeredSlides: true,
      slidesPerView: "auto",
      coverflowEffect: {
        rotate: 30,
        stretch: 0,
        depth: 100,
        modifier: 1,
        slideShadows: true,
      },
      pagination: {
        el: ".swiper-pagination",
      },
    });

    templateSwiper.slideTo(templateSwiper.activeIndex, 0);
    const templateSwiperEl = document.querySelector(".template-swiper");
    if (templateSwiperEl) {
      templateSwiperEl.style.maxWidth = "100%";
      templateSwiperEl.style.width = "100%";
      templateSwiperEl.style.margin = "0 auto";
      templateSwiperEl.style.boxSizing = "border-box";
    }

    const modalBody = document.querySelector("#templateModal .modal-body");
    if (modalBody) {
      modalBody.style.overflowX = "hidden";
      modalBody.style.padding = "1rem";
    }

    // 新增程式碼：更新樣板頁碼顯示
    const currentPageDisplay = document.getElementById("template-page-number");
    if (currentPageDisplay) {
      templateSwiper.on("slideChange", () => {
        currentPageDisplay.textContent = `樣板 ${templateSwiper.activeIndex + 1} / ${templateSwiper.slides.length}`;
      });
      // 初始設定
      currentPageDisplay.textContent = `樣板 ${templateSwiper.activeIndex + 1} / ${templateSwiper.slides.length}`;
    }
  });

  // 解決 aria-hidden + focus 問題：modal 關閉時把焦點移回主按鈕
  const templateModalEl2 = document.getElementById('templateModal');
  if (templateModalEl2) {
    templateModalEl2.addEventListener('hidden.bs.modal', () => {
      const newFlexBtn = document.getElementById('new-flex-btn');
      if (newFlexBtn) newFlexBtn.focus();
    });
  }
  // --- Old, unused API and helper functions have been removed. ---

  // 顯示通知


  // ---------- Function moved to top of file to fix ReferenceError ----------

  async function deleteCurrentBubble() {
    try {
      if (!flexJson) return;

      if (flexJson.type === 'carousel' && Array.isArray(flexJson.contents)) {
        const count = flexJson.contents.length;
        const activeIndex = activeBubbleIndex();

        if (count <= 0) {
          showNotification("目前沒有可刪除的 Bubble", "error");
          return;
        }

        const confirmed = await showConfirm({
          title: '刪除 Bubble',
          message: `將刪除第 ${activeIndex + 1} 個 Bubble（總數 ${count}）。確定嗎？`,
          type: 'warning'
        });
        if (!confirmed) return;

        flexJson.contents.splice(activeIndex, 1);

        if (flexJson.contents.length === 0) {
          flexJson = {
            type: "bubble",
            body: { type: "box", layout: "vertical", contents: [] }
          };
        } else if (flexJson.contents.length === 1) {
          flexJson = flexJson.contents[0];
        }

        renderPreview();
        updateBubbleCount();
        showNotification("🗑️ 已刪除該 Bubble", "success");
        return;
      }

      const confirmedSingle = await showConfirm({
        title: '清空內容',
        message: '目前只有一個 Bubble，刪除會清空內容（會保留一個空白 bubble）。確定嗎？',
        type: 'warning'
      });
      if (!confirmedSingle) return;

      flexJson = {
        type: "bubble",
        body: { type: "box", layout: "vertical", contents: [] }
      };
      renderPreview();
      updateBubbleCount();
      showNotification("🗑️ 已清空目前 Bubble（重置為空白）", "success");
    } catch (err) {
      console.error("❌ 刪除 Bubble 發生錯誤：", err);
      showNotification("刪除 Bubble 發生錯誤，查看 Console", "error");
    }
  }

  // --- JSON Import/Export Modal Logic ---
  const jsonIoBtn = document.getElementById('json-io-btn');
  const jsonIoModalEl = document.getElementById('json-io-modal');
  const jsonIoTextarea = document.getElementById('json-io-textarea');
  if (jsonIoBtn && jsonIoModalEl && jsonIoTextarea) {
    const jsonIoModal = new bootstrap.Modal(jsonIoModalEl);
    jsonIoBtn.addEventListener('click', () => {
      jsonIoTextarea.value = JSON.stringify(flexJson, null, 2);
      jsonIoModal.show();
    });

    const copyJsonBtn = document.getElementById('copy-json-btn');
    if (copyJsonBtn) {
      copyJsonBtn.addEventListener('click', () => {
        jsonIoTextarea.select();
        navigator.clipboard.writeText(jsonIoTextarea.value).then(() => {
          showNotification('✅ 已複製到剪貼簿！', 'success');
        }).catch(err => {
          showNotification('❌ 複製失敗', 'error');
          console.error('Copy failed', err);
        });
      });
    }

    const updateJsonBtn = document.getElementById('update-json-btn');
    if (updateJsonBtn) {
      updateJsonBtn.addEventListener('click', () => {
        try {
          const newJsonString = jsonIoTextarea.value;
          const newJson = JSON.parse(newJsonString);

          if (typeof newJson.type !== 'string') {
            throw new Error('JSON 缺少 "type" 屬性');
          }

          flexJson = newJson;
          renderPreview();
          jsonIoModal.hide();
          showNotification('✅ Flex 預覽已更新', 'success');

        } catch (err) {
          toast.error('JSON 格式錯誤，請檢查後再試一次。\\n\\n' + err.message);
          console.error("Invalid JSON:", err);
        }
      });
    }
  }

  // ✅ 綁定 Flex 搜尋功能
  const flexSearchInput = document.getElementById("flex-search");
  const clearFlexSearchBtn = document.getElementById("clear-flex-search");

  flexSearchInput?.addEventListener("input", (e) => {
    filterFlexList(e.target.value);
  });

  clearFlexSearchBtn?.addEventListener("click", () => {
    if (flexSearchInput) {
      flexSearchInput.value = "";
      filterFlexList("");
    }
  });

  // ✅ 監聽 Flex 名稱輸入，檢查未儲存變更
  const flexNameInput = document.getElementById("flex-name");
  if (flexNameInput) {
    flexNameInput.addEventListener("input", checkUnsavedChanges);
  }

}