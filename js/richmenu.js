

import { initRichmenuBatch } from "./richmenu_batch.js";
import { notifyEmbedSaved } from '../helper/embed.js';
import { showLoader, hideLoader, LoadingManager } from './shared/loader.js';
import { setInnerHTML } from "../helper/security.js";
import { processImageFor } from './image.helper.js';
import { getUserId, setUserId, apiBase } from "../helper/state.js";
import { api, ApiClient } from "../helper/api.client.js";
import { parseRichMenuCatalog, formatRichMenuAreaDisplay, withBuiltinActions } from "../helper/richmenu_catalog.js";
import { RICHMENU_LAYOUT_PRESETS, generatePresetAreas } from "../helper/richmenu_presets.js";
import { clampPoint } from "../helper/richmenu_draw.js";
import { confirmWarning } from "../helper/modal.helper.js";
import {
  detectBuilder,
  getSupportedMsgTypes,
  getSavedMessages,
  formatMessagePreview,
  messageTypeLabels,
  fetchMessageListByType,
  generateMessagePreviewHTML,
  getMessageTypeIcon,
  createAction,
  generateReplyInputUI,
  getCurrentReplyInput,
  clearMessageCache,
  refreshMessageType,
  searchMessages,
  fetchRichMenuDetails,
  MessageFactory
} from "../helper/message.helper.js";

import { toast, withButtonLoading } from "../helper/toast.js";

// ====== 🌐 全域變數區 ======
const canvas = document.getElementById('uploaded-image-canvas');
const ctx = canvas.getContext('2d');

// LINE 的硬上限，與 worker_src/handler/richmenu.js 的 validateMenuShape 一致。
// 前端先擋是為了讓使用者當場看到哪裡超過，而不是等同步時收到一個 400。
const CHAT_BAR_TEXT_MAX = 14;
const AREAS_MAX = 20;



let allRichmenus = [];
let currentRichmenu = null; // 👈 目前選中的 Richmenu（供編輯時使用）
let img = new Image();
let currentArea = null;
let drawing = false;
let startPoint = null;
let endPoint = null;
let selectedAreas = [];
let imgDiamenions = [];
let defaultRichmenuId = null;
// LM 內建動作（聯絡攝影師）不經 Bridge，所以目錄載不到時也要有
let productCatalog = withBuiltinActions(null);
let productCatalogLoaded = false;

async function loadRichMenuCatalog() {
  try {
    const get = async (path, headers) => {
      const res = await ApiClient.request('GET', path, null, { rawResponse: true, showErrorToast: false, customHeaders: headers });
      return res.ok ? res.json() : null;
    };
    const team = await get('/team/members');
    const botId = team && typeof team.botId === 'string' ? team.botId : null;
    if (!botId) return productCatalog;
    const data = await get('/bridge/v1/admin/richmenu-catalog', { 'X-Bot-Id': botId });
    if (data) {
      productCatalog = withBuiltinActions(parseRichMenuCatalog(data));
      productCatalogLoaded = true;
    }
  } catch {
    // Bridge 未啟用或非 owner 時靜默略過，不影響既有選單功能
  }
  return productCatalog;
}


let isCloningRichmenu = false;
let cloneSourceRichmenu = null;
let cloningRichmenuAreas = [];
let processedImageFile = null; // To store the processed image file

const scaleFactor = 0.3; // 根據實際圖片大小和顯示大小計算縮放比例

/**
 * Converts a base64 data URL to a File object.
 * @param {string} dataurl The base64 data URL.
 * @param {string} filename The desired filename for the new File.
 * @returns {File}
 */
function dataURLtoFile(dataurl, filename) {
  let arr = dataurl.split(','), mime = arr[0].match(/:(.*?);/)[1],
    bstr = atob(arr[1]), n = bstr.length, u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new File([u8arr], filename, { type: mime });
}

/**
 * Richmenu
 *
 * Why (為什麼 richMenuId 與 imageID 是同一個欄位):
 * - 這個類別原本把 LINE 的選單 ID 存成 `imageID`，但程式裡有一半的地方讀
 *   `menu.richMenuId`（深連結、設為預設、同步確認的下拉選單），全部拿到
 *   undefined —— 而 undefined 不會報錯，只會讓功能安靜地不動作。
 * - 現在以 `richMenuId` 為正名（跟 LINE API 與後端一致），`imageID` 留成
 *   同一個值的別名，讓既有呼叫端不必一次改完。
 */
class Richmenu {
  constructor(name, diamention, imageUrl, richMenuId, alias, areas, chatBarText, selected, imageFile = null) {
    this.name = name;
    this.diamention = diamention;
    this.imageUrl = imageUrl;
    this.richMenuId = richMenuId || "";
    this.alias = alias;
    this.areas = areas;
    this.chatBarText = chatBarText;
    this.selected = selected;
    this.imageFile = imageFile;

    this.isDefault = false;
    this.isUpdated = false;
    this.isNew = false;
    this.isDeleted = false;
  }

  /** @deprecated 舊名稱；與 richMenuId 是同一個值 */
  get imageID() { return this.richMenuId; }
  set imageID(value) { this.richMenuId = value || ""; }
}

/**
 * validateMenuShape
 * 與後端同一組規則，但在這裡失敗可以直接指出是哪一個欄位。
 *
 * @returns {string|null} 錯誤訊息，通過則回 null
 */
function validateMenuShape({ chatBarText, areas }) {
  const text = chatBarText || "";
  if ([...text].length > CHAT_BAR_TEXT_MAX) {
    return `聊天列文字最多 ${CHAT_BAR_TEXT_MAX} 字（目前 ${[...text].length} 字）`;
  }
  if ((areas || []).length > AREAS_MAX) {
    return `區域最多 ${AREAS_MAX} 個（目前 ${(areas || []).length} 個）`;
  }
  return null;
}

// ====== 🌐 全域變數區結束 ======

function resetUIState() {
  selectedAreas = [];
  currentArea = null;

  sessionStorage.removeItem("areas");
  sessionStorage.setItem("currentAreas", "[]");
  sessionStorage.setItem("currentImage", "");
  sessionStorage.setItem("selectedIndex", "-1");

  document.getElementById("menu-name").value = "";
  clearCanvas();

  const cloneIndicatorEl = document.getElementById("clone-indicator");
  if (cloneIndicatorEl) {
    cloneIndicatorEl.classList.add("d-none");
    cloneIndicatorEl.textContent = "複製";
  }
  isCloningRichmenu = false;
  cloneSourceRichmenu = null;
  cloningRichmenuAreas = [];

  const areasTableBody = document.getElementById("areas-table").querySelector("tbody");
  setInnerHTML(areasTableBody, "");

  document.querySelectorAll(".richmenu-thumbnail-container").forEach(container => {
    container.setAttribute("data-selected", "false");
    container.style.backgroundColor = "#00000022";
  });
}

function isOverlap(rect1, rect2) {
  const getPoints = (rect) => {
    if (rect.bounds) {
      const { x, y, width, height } = rect.bounds;
      return {
        startPoint: { x: x * scaleFactor, y: y * scaleFactor },
        endPoint: { x: (x + width) * scaleFactor, y: (y + height) * scaleFactor }
      };
    } else if (rect.startPoint && rect.endPoint) {
      return {
        startPoint: rect.startPoint,
        endPoint: rect.endPoint
      };
    } else {
      console.error("無效的區域數據結構:", rect);
      return null;
    }
  };

  const points1 = getPoints(rect1);
  const points2 = getPoints(rect2);

  if (!points1 || !points2) {
    return false;
  }

  return (
    points1.startPoint.x < points2.endPoint.x &&
    points1.endPoint.x > points2.startPoint.x &&
    points1.startPoint.y < points2.endPoint.y &&
    points1.endPoint.y > points2.startPoint.y
  );
}

function isValidArea(newArea) {
  if (
    newArea.startPoint.x < 0 ||
    newArea.startPoint.y < 0 ||
    newArea.endPoint.x > canvas.width ||
    newArea.endPoint.y > canvas.height
  ) {
    return false;
  }

  for (const area of selectedAreas) {
    if (isOverlap(area, newArea)) {
      return false;
    }
  }

  return true;
}

function isMouseInsideCanvas(point) {
  return (
    point.x >= 0 &&
    point.x <= canvas.width &&
    point.y >= 0 &&
    point.y <= canvas.height
  );
}

async function openEditModal(area, index) {
  const modalEl = document.getElementById("edit-modal");
  const modal = new bootstrap.Modal(modalEl);
  const container = document.getElementById("richmenu-action-editor-container");
  const saveBtn = document.getElementById("save-action-button");
  const deleteBtn = document.getElementById("delete-button");
  const areaInfoDisplay = document.getElementById("area-info-display");

  // 取得 userId
  const userId = getUserId();

  // 顯示區域資訊
  if (areaInfoDisplay && area.bounds) {
    const bounds = area.bounds;
    areaInfoDisplay.innerHTML = `
      <i class="bi bi-geo-alt text-primary"></i> 區域 ${index + 1} |
      座標: (${bounds.x}, ${bounds.y}) |
      尺寸: ${bounds.width} × ${bounds.height}
    `; // safe: only numeric geometric values from canvas interaction, no user text
  } else if (areaInfoDisplay) {
    areaInfoDisplay.innerHTML = `<i class="bi bi-plus-circle text-success"></i> 新增區域`; // safe: static icon + hardcoded text
  }

  // 1. 準備並產生 UI
  setInnerHTML(container, `<p class="text-muted text-center py-3"><span class="spinner-border spinner-border-sm me-2"></span>載入中...</p>`);
  // 取消／關閉視窗後重繪：新增區域沒儲存就不該留紅框
  modalEl.addEventListener("hidden.bs.modal", () => redrawCanvasWithAreas(), { once: true });
  modal.show();

  if (!productCatalogLoaded) {
    await loadRichMenuCatalog();
  }

  const initialReply = (index !== -1 && area.action) ? area.action : null;

  // 使用 helper 產生動態 UI
  const ui = await generateReplyInputUI({
    builder: 'richmenu',
    userId,
    initialReply,
    customData: {
      richmenus: allRichmenus,
      currentMenu: currentRichmenu,
      productCatalog
    }
  });
  setInnerHTML(container, '');
  container.appendChild(ui);

  // 2. 處理儲存按鈕點擊事件
  // 透過複製再取代的方式，移除所有舊的監聽器，避免重複綁定
  saveBtn.replaceWith(saveBtn.cloneNode(true));
  const newSaveBtn = document.getElementById("save-action-button");

  newSaveBtn.onclick = () => {
    const reply = getCurrentReplyInput(); // 從 helper 取得輸入結果
    if (!reply || !reply.item) {
      toast.warning("請輸入或選擇有效的動作內容。");
      return;
    }

    // 即時輸入驗證
    if (reply.type === 'uri') {
      try {
        // 使用 new URL() 來驗證是否為一個合法的絕對路徑網址
        new URL(reply.item.uri);
      } catch (e) {
        toast.warning("您輸入的連結不是一個有效的網址，請確認包含 https://");
        return;
      }
    }

    const currentAreas = JSON.parse(sessionStorage.getItem("currentAreas") || "[]");

    if (index === -1) { // 新增區域
      area.action = reply.item;
      currentAreas.push(area);
    } else { // 更新現有區域
      if (currentAreas[index]) {
        currentAreas[index].action = reply.item;
      }
    }

    sessionStorage.setItem("currentAreas", JSON.stringify(currentAreas));
    redrawCanvasWithAreas();
    updateAreasTable();

    // 正確關閉 modal 並清理 backdrop
    modal.hide();

    // 確保 backdrop 和 body 樣式被清理
    setTimeout(() => {
      document.querySelectorAll('.modal-backdrop').forEach(el => el.remove());
      document.body.classList.remove('modal-open');
      document.body.style.removeProperty('overflow');
      document.body.style.removeProperty('padding-right');
    }, 300);
  };

  // 3. 處理刪除按鈕點擊事件
  deleteBtn.replaceWith(deleteBtn.cloneNode(true));
  const newDeleteBtn = document.getElementById("delete-button");

  if (index === -1) {
    // 如果是新增區域，沒有什麼可以刪的，隱藏按鈕
    newDeleteBtn.style.display = 'none';
  } else {
    newDeleteBtn.style.display = 'inline-block';
    newDeleteBtn.onclick = () => {
      // 使用 Modal 確認刪除
      const currentAreas = JSON.parse(sessionStorage.getItem("currentAreas") || "[]");
      const areaInfo = currentAreas[index];
      const areaNum = index + 1;


      // 設定 Modal 內容
      const deleteAreaInfo = document.getElementById('delete-area-info');

      // 取得動作資訊
      const action = areaInfo.action || {};
      let actionText = '無動作';
      let contentText = '-';
      const formatted = formatRichMenuAreaDisplay(action, productCatalog);

      // 根據動作類型設定顯示文字
      if (formatted.isProductItem) {
        actionText = '🧩 產品功能';
        contentText = formatted.displayText;
      } else switch (action.type) {
        case 'uri':
          actionText = '🔗 開啟網址';
          contentText = action.uri || '-';
          break;
        case 'message':
          actionText = '💬 發送訊息';
          contentText = action.text || '-';
          break;
        case 'postback':
          actionText = '📤 Postback';
          contentText = formatted.displayText || action.data || '-';
          break;
        case 'richmenuswitch':
          actionText = '📱 切換選單';
          // 優先顯示 label（richmenu 名稱）
          if (action.label) {
            contentText = action.label;
          } else if (action.richMenuAliasId) {
            // 如果沒有 label，嘗試從 allRichmenus 中查找對應的名稱
            const targetMenu = allRichmenus.find(m => m.alias === action.richMenuAliasId);
            contentText = targetMenu ? targetMenu.name : action.richMenuAliasId;
          } else if (action.data) {
            // 最後嘗試用 data 查找
            const targetRichmenu = allRichmenus.find(rm => rm.richMenuId === action.data);
            contentText = targetRichmenu ? targetRichmenu.name : action.data;
          } else {
            contentText = action.richMenuId || '-';
          }
          break;
        default:
          actionText = '無動作';
          contentText = '-';
      }

      // 組合顯示內容
      const infoText = `區域 ${areaNum}
座標：(${areaInfo.bounds.x}, ${areaInfo.bounds.y})
尺寸：${areaInfo.bounds.width} x ${areaInfo.bounds.height}
功能：${actionText}
內容：${contentText}`;

      deleteAreaInfo.textContent = infoText;
      deleteAreaInfo.style.whiteSpace = 'pre-line';


      // 顯示 Modal
      const deleteModal = new bootstrap.Modal(document.getElementById('confirm-delete-area-modal'));

      // 移除舊的事件監聽器
      const confirmBtn = document.getElementById('confirm-delete-area-btn');
      const newConfirmBtn = confirmBtn.cloneNode(true);
      confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);

      // 綁定確認刪除事件
      document.getElementById('confirm-delete-area-btn').addEventListener('click', function () {
        currentAreas.splice(index, 1);
        sessionStorage.setItem("currentAreas", JSON.stringify(currentAreas));
        updateAreasTable();
        modal.hide();
        deleteModal.hide();

        // 確保 backdrop 被清理
        setTimeout(() => {
          document.querySelectorAll('.modal-backdrop').forEach(el => el.remove());
          document.body.classList.remove('modal-open');
          document.body.style.removeProperty('overflow');
          document.body.style.removeProperty('padding-right');
        }, 300);

        // 🆕 重繪 Canvas 以移除已刪除區域的框框
        redrawCanvasWithAreas();

        // 顯示成功通知
        toast.success(`已刪除區域 ${areaNum}`);
      });

      deleteModal.show();
    };
  }
}

canvas.addEventListener('mousedown', (e) => {
  const clickPoint = getMousePos(e);
  const areas = JSON.parse(sessionStorage.getItem("currentAreas")) || [];

  for (let index = 0; index < areas.length; index++) {
    const area = areas[index];
    let startX, startY, width, height;

    if (area.bounds) {
      startX = area.bounds.x * scaleFactor;
      startY = area.bounds.y * scaleFactor;
      width = area.bounds.width * scaleFactor;
      height = area.bounds.height * scaleFactor;
    } else if (area.startPoint && area.endPoint) {
      startX = area.startPoint.x;
      startY = area.startPoint.y;
      width = area.endPoint.x - area.startPoint.x;
      height = area.endPoint.y - area.startPoint.y;
    } else {
      console.error("無效的區域數據結構:", area);
      continue;
    }

    if (
      clickPoint.x >= startX &&
      clickPoint.x <= startX + width &&
      clickPoint.y >= startY &&
      clickPoint.y <= startY + height
    ) {
      openEditModal(area, index);
      return;
    }
  }

  drawing = true;
  startPoint = clickPoint;
});

const mouseCoordsEl = document.getElementById("mouse-coords");
canvas.addEventListener('mousemove', (e) => {
  if (!drawing) return;

  const rawPos = getMousePos(e);
  // 拖出圖外就貼在邊緣：框一直跟著滑鼠，不會停在原地
  const mousePos = clampPoint(rawPos, canvas.width, canvas.height);

  mouseCoordsEl.style.display = "block";
  // 小標是 absolute，基準是圖片外框（嵌在 Flow 視窗裡時，外框離視窗左上角很遠）
  const box = mouseCoordsEl.parentElement.getBoundingClientRect();
  mouseCoordsEl.style.left = (e.clientX - box.left + 10) + "px";
  mouseCoordsEl.style.top = (e.clientY - box.top + 10) + "px";
  mouseCoordsEl.textContent = `(${Math.round(mousePos.x)}, ${Math.round(mousePos.y)})`;

  const rectStartPoint = {
    x: Math.min(startPoint.x, mousePos.x),
    y: Math.min(startPoint.y, mousePos.y),
  };
  const rectWidth = Math.abs(mousePos.x - startPoint.x);
  const rectHeight = Math.abs(mousePos.y - startPoint.y);

  const tempArea = {
    startPoint: rectStartPoint,
    endPoint: {
      x: rectStartPoint.x + rectWidth,
      y: rectStartPoint.y + rectHeight,
    },
  };

  // 重疊的地方不能放：照樣跟著滑鼠，只是填一層紅色提示
  const valid = isValidArea(tempArea);
  redrawCanvasWithAreas();

  ctx.beginPath();
  ctx.setLineDash([6]);
  ctx.rect(rectStartPoint.x, rectStartPoint.y, rectWidth, rectHeight);
  if (!valid) {
    ctx.fillStyle = 'rgba(231, 76, 60, 0.2)';
    ctx.fill();
  }
  ctx.strokeStyle = "red";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);
});

// 放在 document：放開在圖外也要結束；沒在畫（例如點既有區域開編輯視窗後放開）就不處理
document.addEventListener('mouseup', (e) => {
  mouseCoordsEl.style.display = "none";
  if (!drawing) return;
  drawing = false;

  endPoint = clampPoint(getMousePos(e), canvas.width, canvas.height);

  const existingAreas = JSON.parse(sessionStorage.getItem("currentAreas")) || [];

  if (existingAreas.length >= 20) {
    toast.warning('最多只能選取20個區域');
    redrawCanvasWithAreas();
    return;
  }

  const rectStartPoint = {
    x: Math.round(Math.min(startPoint.x, endPoint.x)),
    y: Math.round(Math.min(startPoint.y, endPoint.y)),
  };
  const rectWidth = Math.round(Math.abs(endPoint.x - startPoint.x));
  const rectHeight = Math.round(Math.abs(endPoint.y - startPoint.y));

  if (rectWidth < 100 || rectHeight < 10) {
    toast.warning("您的框框太小囉 ");
    redrawCanvasWithAreas();
    return;
  }

  const newArea = {
    bounds: {
      x: Math.round(rectStartPoint.x / scaleFactor),
      y: Math.round(rectStartPoint.y / scaleFactor),
      width: Math.round(rectWidth / scaleFactor),
      height: Math.round(rectHeight / scaleFactor)
    },
    action: MessageFactory.empty('uri')  // ✅ 使用 MessageFactory 統一格式

  };

  let hasOverlap = false;
  for (const area of existingAreas) {
    if (isOverlap(area, newArea)) {
      hasOverlap = true;
      break;
    }
  }

  if (hasOverlap) {
    toast.warning('區域不能重疊');
    redrawCanvasWithAreas();
    return;
  }

  ctx.beginPath();
  ctx.rect(rectStartPoint.x, rectStartPoint.y, rectWidth, rectHeight);
  ctx.strokeStyle = 'red';
  ctx.lineWidth = 2;
  ctx.stroke();

  currentArea = newArea;

  openEditModal(newArea, -1);
});

function getMousePos(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * (canvas.width / rect.width),
    y: (e.clientY - rect.top) * (canvas.height / rect.height)
  };
}

function clearCanvas() {
  const canvas = document.getElementById("uploaded-image-canvas");
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}



function drawRectangles(areas = null) {
  const canvas = document.getElementById("uploaded-image-canvas");
  const ctx = canvas.getContext("2d");

  if (!areas) {
    areas = JSON.parse(sessionStorage.getItem("currentAreas") || "[]");
  }

  areas.forEach((area, index) => {
    let startX, startY, width, height;

    if (area.bounds) {
      startX = area.bounds.x * scaleFactor;
      startY = area.bounds.y * scaleFactor;
      width = area.bounds.width * scaleFactor;
      height = area.bounds.height * scaleFactor;
    } else if (area.startPoint && area.endPoint) {
      startX = area.startPoint.x;
      startY = area.startPoint.y;
      width = area.endPoint.x - area.startPoint.x;
      height = area.endPoint.y - area.startPoint.y;

      area.bounds = {
        x: Math.round(startX / scaleFactor),
        y: Math.round(startY / scaleFactor),
        width: Math.round(width / scaleFactor),
        height: Math.round(height / scaleFactor)
      };
      delete area.startPoint;
      delete area.endPoint;
    } else {
      console.error(`[drawRectangles] 無效的區域數據結構:`, area);
      return;
    }

    ctx.fillStyle = "rgba(255, 0, 0, 0.3)";
    ctx.fillRect(startX, startY, width, height);

    ctx.strokeStyle = "#ff0000";
    ctx.lineWidth = 2;
    ctx.strokeRect(startX, startY, width, height);

    ctx.fillStyle = "#ff0000";
    ctx.font = "bold 24px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      index + 1,
      startX + width / 2,
      startY + height / 2
    );
  });

  sessionStorage.setItem("currentAreas", JSON.stringify(areas));
}

function redrawCanvasWithAreas(areas) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  drawRectangles(areas);
}

function updateAreasTable() {
  const tableBody = document.querySelector('#areas-table tbody');
  setInnerHTML(tableBody, '');

  const currentAreas = JSON.parse(sessionStorage.getItem("currentAreas") || "[]");

  // 定義類型的圖示和顏色配置
  const typeConfig = {
    uri: { icon: '🔗', label: '網址', color: 'primary' },
    message: { icon: '💬', label: '文字', color: 'success' },
    postback: { icon: '📦', label: '回傳', color: 'info' },
    richmenuswitch: { icon: '🔄', label: '切換選單', color: 'warning' },
    keyword: { icon: '🔑', label: '關鍵字', color: 'secondary' }
  };

  currentAreas.forEach((area, index) => {
    const row = document.createElement('tr');
    row.style.cursor = 'pointer';
    row.style.transition = 'background-color 0.2s';

    // Hover 效果
    row.addEventListener('mouseenter', () => {
      row.style.backgroundColor = '#f8f9fa';
    });
    row.addEventListener('mouseleave', () => {
      row.style.backgroundColor = '';
    });

    // 點擊整行編輯
    row.addEventListener('click', (e) => {
      if (!e.target.closest('button')) {
        openEditModal(area, index);
      }
    });

    // 獲取座標資訊
    let x = 0, y = 0, width = 0, height = 0;
    if (area.bounds) {
      x = Math.round(area.bounds.x);
      y = Math.round(area.bounds.y);
      width = Math.round(area.bounds.width);
      height = Math.round(area.bounds.height);
    } else if (area.startPoint && area.endPoint) {
      x = Math.round(area.startPoint.x / scaleFactor);
      y = Math.round(area.startPoint.y / scaleFactor);
      width = Math.round((area.endPoint.x - area.startPoint.x) / scaleFactor);
      height = Math.round((area.endPoint.y - area.startPoint.y) / scaleFactor);
    } else {
      console.warn('[updateAreasTable] Invalid area structure:', area);
    }

    // 獲取動作資訊
    const action = area.action || {};
    const actionType = action.type || "uri";
    const formatted = formatRichMenuAreaDisplay(action, productCatalog);
    const config = formatted.isProductItem
      ? { icon: '🧩', label: '產品功能', color: 'dark' }
      : (typeConfig[actionType] || { icon: '❓', label: actionType, color: 'secondary' });

    let actionDisplay = "";
    if (formatted.isProductItem) {
      actionDisplay = formatted.displayText;
    } else switch (actionType) {
      case "uri":
        actionDisplay = action.uri || action.data || "";
        break;
      case "message":
        actionDisplay = action.text || action.data || "";
        break;
      case "keyword":
        actionDisplay = action.keyword || action.text || action.data || "";
        break;
      case "postback":
        actionDisplay = formatted.displayText || action.data || "";
        break;
      case "richmenuswitch":
        // 優先顯示 label（richmenu 名稱）
        if (action.label) {
          actionDisplay = action.label;
        } else if (action.richMenuAliasId) {
          // 如果沒有 label，嘗試從 allRichmenus 中查找對應的名稱
          const targetMenu = allRichmenus.find(m => m.alias === action.richMenuAliasId);
          actionDisplay = targetMenu ? targetMenu.name : action.richMenuAliasId;
        } else {
          actionDisplay = action.richMenuId || "";
        }
        break;
      default:
        actionDisplay = action.data || action.uri || action.text || "";
    }

    // 截斷過長的內容
    const maxLength = 40;
    const displayText = actionDisplay.length > maxLength
      ? actionDisplay.substring(0, maxLength) + '...'
      : actionDisplay;

    // 建立表格內容 - 使用 DOM API

    // 第1列：序號
    const cell1 = document.createElement('td');
    cell1.className = 'text-center';
    cell1.style.width = '60px';
    const badge = document.createElement('span');
    badge.className = 'badge bg-secondary rounded-circle';
    badge.textContent = index + 1;
    cell1.appendChild(badge);

    // 第2列：座標與尺寸
    const cell2 = document.createElement('td');
    cell2.style.width = '150px';
    cell2.style.fontSize = '0.85rem';
    cell2.style.color = '#6c757d';
    const coordDiv = document.createElement('div');
    coordDiv.textContent = `📍 (${x}, ${y})`;
    const sizeDiv = document.createElement('div');
    sizeDiv.style.fontSize = '0.75rem';
    sizeDiv.textContent = `📐 ${width} × ${height}`;
    cell2.appendChild(coordDiv);
    cell2.appendChild(sizeDiv);

    // 第3列：類型
    const cell3 = document.createElement('td');
    cell3.style.width = '130px';
    const typeBadge = document.createElement('span');
    typeBadge.className = `badge bg-${config.color}`;
    typeBadge.style.fontSize = '0.85rem';
    typeBadge.textContent = `${config.icon} ${config.label}`;
    cell3.appendChild(typeBadge);

    // 第4列：內容
    const cell4 = document.createElement('td');
    cell4.style.minWidth = '250px';
    cell4.style.maxWidth = '400px';
    cell4.style.overflow = 'hidden';
    cell4.style.textOverflow = 'ellipsis';
    cell4.style.whiteSpace = 'nowrap';
    cell4.title = actionDisplay;
    const contentSpan = document.createElement('span');
    contentSpan.style.fontSize = '0.9rem';
    contentSpan.textContent = displayText;
    cell4.appendChild(contentSpan);

    // 第5列：操作按鈕
    const cell5 = document.createElement('td');
    cell5.className = 'text-center';
    cell5.style.width = '120px';

    const editBtn = document.createElement('button');
    editBtn.className = 'btn btn-sm btn-outline-primary me-1';
    editBtn.title = '編輯';
    editBtn.textContent = '✏️';

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'btn btn-sm btn-outline-danger';
    deleteBtn.title = '刪除';
    deleteBtn.textContent = '🗑️';

    cell5.appendChild(editBtn);
    cell5.appendChild(deleteBtn);

    // 組裝所有列到 row
    row.appendChild(cell1);
    row.appendChild(cell2);
    row.appendChild(cell3);
    row.appendChild(cell4);
    row.appendChild(cell5);

    // 綁定按鈕事件

    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditModal(area, index);
    });


    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();

      // 使用 Modal 確認刪除
      const currentAreas = JSON.parse(sessionStorage.getItem("currentAreas") || "[]");
      const areaInfo = currentAreas[index];
      const areaNum = index + 1;

      // 設定 Modal 內容
      const deleteAreaInfo = document.getElementById('delete-area-info');

      // 取得動作資訊
      const action = areaInfo.action || {};
      let actionText = '無動作';
      let contentText = '-';
      const delFormatted = formatRichMenuAreaDisplay(action, productCatalog);

      // 根據動作類型設定顯示文字
      if (delFormatted.isProductItem) {
        actionText = '🧩 產品功能';
        contentText = delFormatted.displayText;
      } else switch (action.type) {
        case 'uri':
          actionText = '🔗 開啟網址';
          contentText = action.uri || '-';
          break;
        case 'message':
          actionText = '💬 發送訊息';
          contentText = action.text || '-';
          break;
        case 'postback':
          actionText = '📤 Postback';
          contentText = delFormatted.displayText || action.data || '-';
          break;
        case 'richmenuswitch':
          actionText = '📱 切換選單';
          // 優先顯示 label（richmenu 名稱）
          if (action.label) {
            contentText = action.label;
          } else if (action.richMenuAliasId) {
            // 如果沒有 label，嘗試從 allRichmenus 中查找對應的名稱
            const targetMenu = allRichmenus.find(m => m.alias === action.richMenuAliasId);
            contentText = targetMenu ? targetMenu.name : action.richMenuAliasId;
          } else if (action.data) {
            // 最後嘗試用 data 查找
            const targetRichmenu = allRichmenus.find(rm => rm.richMenuId === action.data);
            contentText = targetRichmenu ? targetRichmenu.name : action.data;
          } else {
            contentText = action.richMenuId || '-';
          }
          break;
        default:
          actionText = '無動作';
          contentText = '-';
      }

      // 組合顯示內容
      const infoText = `區域 ${areaNum}
座標：(${areaInfo.bounds.x}, ${areaInfo.bounds.y})
尺寸：${areaInfo.bounds.width} x ${areaInfo.bounds.height}
功能：${actionText}
內容：${contentText}`;

      deleteAreaInfo.textContent = infoText;
      deleteAreaInfo.style.whiteSpace = 'pre-line';

      // 顯示 Modal
      const deleteModal = new bootstrap.Modal(document.getElementById('confirm-delete-area-modal'));

      // 移除舊的事件監聽器
      const confirmBtn = document.getElementById('confirm-delete-area-btn');
      const newConfirmBtn = confirmBtn.cloneNode(true);
      confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);

      // 綁定確認刪除事件
      document.getElementById('confirm-delete-area-btn').addEventListener('click', function () {
        const currentAreas = JSON.parse(sessionStorage.getItem("currentAreas") || "[]");
        currentAreas.splice(index, 1);
        sessionStorage.setItem("currentAreas", JSON.stringify(currentAreas));
        redrawCanvasWithAreas();
        updateAreasTable();
        deleteModal.hide();

        // 顯示成功通知
        toast.success(`已刪除區域 ${areaNum}`);
      });

      deleteModal.show();
    });


    tableBody.appendChild(row);
  });
}

function displayRichmenuThumbnails(richmenus) {
  const container = document.getElementById("richmenu-thumbnails");
  setInnerHTML(container, "");

  richmenus.forEach((richmenu, index) => {
    const thumbnail = createRichmenuThumbnail(richmenu, index);
    container.appendChild(thumbnail);
  });
}

function createRichmenuThumbnail(richmenu, index) {
  const richmenuContainer = document.createElement("div");
  richmenuContainer.classList.add("richmenu-thumbnail-container");
  richmenuContainer.setAttribute("data-index", index);
  richmenuContainer.setAttribute("data-selected", "false");
  // 「顯示預設」按鈕與 ?edit=<id> 深連結都靠這個屬性找到縮圖；
  // 以前沒人設過它，所以兩個功能都只是安靜地不動作。
  if (richmenu.richMenuId) {
    richmenuContainer.setAttribute("data-richmenu-id", richmenu.richMenuId);
  }
  richmenuContainer.style.position = "relative";
  richmenuContainer.style.margin = "10px";
  richmenuContainer.style.cursor = "pointer";
  richmenuContainer.style.padding = "10px";
  richmenuContainer.style.borderRadius = "10px";
  richmenuContainer.style.backgroundColor = "#00000022";

  const isUpdated = richmenu.isUpdated || false;
  const isNew = richmenu.isNew || false;
  const isDefault = richmenu.isDefault || false;

  richmenuContainer.addEventListener("click", () => {
    document.querySelectorAll(".richmenu-thumbnail-container").forEach(container => {
      container.setAttribute("data-selected", "false");
      container.style.backgroundColor = "#00000022";
    });
    richmenuContainer.setAttribute("data-selected", "true");
    richmenuContainer.style.backgroundColor = "#A58A7B";
    loadRichmenuData(richmenu);
    redrawCanvasWithAreas();
    highlightThumbnail(richmenuContainer.querySelector("img"));
  });

  richmenuContainer.addEventListener("mouseover", () => {
    if (richmenuContainer.getAttribute("data-selected") !== "true") {
      richmenuContainer.style.backgroundColor = "#0000ff22";
    }
  });

  richmenuContainer.addEventListener("mouseout", () => {
    if (richmenuContainer.getAttribute("data-selected") !== "true") {
      richmenuContainer.style.backgroundColor = "#00000022";
    }
  });

  const richmenuName = document.createElement("div");
  richmenuName.innerText = richmenu.name;
  richmenuName.style.fontWeight = "bold";
  richmenuName.style.textAlign = "center";
  richmenuName.style.marginBottom = "5px";

  const richmenuThumbnail = document.createElement("img");
  richmenuThumbnail.classList.add("richmenu-thumbnail");
  if (richmenu.richMenuId) {
    richmenuThumbnail.setAttribute("data-richmenu-id", richmenu.richMenuId);
  }
  richmenuThumbnail.src = richmenu.imageUrl;
  richmenuThumbnail.style.width = "110px";
  richmenuThumbnail.style.height = "auto";
  richmenuThumbnail.style.border = "1px solid #ccc";

  // if (richmenu.alias) {
  //   const aliasBadge = document.createElement("span");
  //   aliasBadge.textContent = `alias: ${richmenu.alias}`;
  //   aliasBadge.title = "Richmenu Alias ID";
  //   aliasBadge.style.position = "absolute";
  //   aliasBadge.style.bottom = "5px";
  //   aliasBadge.style.left = "50%";
  //   aliasBadge.style.transform = "translateX(-50%)";
  //   aliasBadge.style.backgroundColor = "#6c757d";
  //   aliasBadge.style.color = "white";
  //   aliasBadge.style.padding = "2px 6px";
  //   aliasBadge.style.borderRadius = "3px";
  //   aliasBadge.style.fontSize = "11px";
  //   richmenuContainer.appendChild(aliasBadge);
  // }

  if (isNew || isUpdated) {
    const unsyncedBadge = document.createElement("span");
    unsyncedBadge.textContent = "未同步";
    unsyncedBadge.title = "此選單有未同步的變更";
    unsyncedBadge.style.position = "absolute";
    unsyncedBadge.style.bottom = "5px";
    unsyncedBadge.style.right = "5px";
    unsyncedBadge.style.backgroundColor = "#ffc107"; // Orange/Yellow
    unsyncedBadge.style.color = "black";
    unsyncedBadge.style.padding = "2px 6px";
    unsyncedBadge.style.borderRadius = "3px";
    unsyncedBadge.style.fontSize = "12px";
    richmenuContainer.appendChild(unsyncedBadge);
  }

  if (richmenu.isDeleted) {
    const deletedBadge = document.createElement("span");
    deletedBadge.textContent = "已刪除";
    deletedBadge.title = "這是已標記為刪除的選單";
    deletedBadge.style.position = "absolute";
    deletedBadge.style.bottom = "5px";
    deletedBadge.style.left = "5px";
    deletedBadge.style.backgroundColor = "#dc3545";
    deletedBadge.style.color = "white";
    deletedBadge.style.padding = "2px 6px";
    deletedBadge.style.borderRadius = "3px";
    deletedBadge.style.fontSize = "12px";
    richmenuContainer.appendChild(deletedBadge);
  }

  if (isDefault) {
    const defaultBadge = document.createElement("span");
    defaultBadge.textContent = "預設";
    defaultBadge.title = "這是預設選單";
    defaultBadge.style.position = "absolute";
    defaultBadge.style.top = "5px";
    defaultBadge.style.left = "5px";
    defaultBadge.style.backgroundColor = "#007bff";
    defaultBadge.style.color = "white";
    defaultBadge.style.padding = "2px 6px";
    defaultBadge.style.borderRadius = "3px";
    defaultBadge.style.fontSize = "12px";
    richmenuContainer.appendChild(defaultBadge);
  }

  richmenuContainer.appendChild(richmenuName);
  richmenuContainer.appendChild(richmenuThumbnail);
  return richmenuContainer;
}

function loadRichmenuData(richmenu) {
  const cloneIndicatorEl = document.getElementById("clone-indicator");
  if (cloneIndicatorEl) {
    cloneIndicatorEl.classList.add("d-none");
    cloneIndicatorEl.textContent = "複製";
  }
  isCloningRichmenu = false;
  cloneSourceRichmenu = null;
  cloningRichmenuAreas = [];

  currentRichmenu = richmenu;

  selectedAreas = richmenu.areas.map(area => {
    if (area.bounds) {
      return {
        bounds: area.bounds,
        action: area.action || { type: "uri", uri: "" }
      };
    }
    return {
      bounds: {
        x: Math.round(area.startPoint.x / scaleFactor),
        y: Math.round(area.startPoint.y / scaleFactor),
        width: Math.round((area.endPoint.x - area.startPoint.x) / scaleFactor),
        height: Math.round((area.endPoint.y - area.startPoint.y) / scaleFactor)
      },
      action: {
        type: area.linkType || "uri",
        uri: area.data || ""
      }
    };
  });


  sessionStorage.setItem("currentAreas", JSON.stringify(selectedAreas));

  const menuNameInput = document.getElementById("menu-name");
  menuNameInput.value = richmenu.name;

  // 顯示詳細資訊面板
  const detailsPanel = document.getElementById("richmenu-details-panel");
  if (detailsPanel) {
    detailsPanel.style.display = "block";

    // 填入聊天列文字
    const chatBarInput = document.getElementById("edit-chat-bar-text");
    if (chatBarInput) chatBarInput.value = richmenu.chatBarText || "Tap to open";

    // 填入別名
    const aliasInput = document.getElementById("edit-alias");
    if (aliasInput) aliasInput.value = richmenu.alias || "";

    // 填入預設開啟狀態
    const selectedCheck = document.getElementById("edit-selected");
    if (selectedCheck) selectedCheck.checked = richmenu.selected || false;
  }

  const newImg = new Image();
  newImg.onload = function () {
    if (richmenu.diamention && Array.isArray(richmenu.diamention)) {
      canvas.width = richmenu.diamention[0] * scaleFactor;
      canvas.height = richmenu.diamention[1] * scaleFactor;
    } else {
      canvas.width = newImg.width * scaleFactor;
      canvas.height = newImg.height * scaleFactor;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(newImg, 0, 0, canvas.width, canvas.height);

    img = newImg;

    redrawCanvasWithAreas();
  };

  newImg.src = richmenu.imageUrl;

  updateAreasTable();
}

function getSelectedRichmenuIndex() {
  const selected = document.querySelector("[data-selected='true']");

  if (selected) {
    return parseInt(selected.getAttribute("data-index"));
  }
  return -1;
}

function generateClonedName(baseName) {
  const existingNames = new Set(allRichmenus.map(menu => menu.name));
  let clonedName = `${baseName}-複製`;
  let counter = 1;
  while (existingNames.has(clonedName)) {
    clonedName = `${baseName}-複製${counter}`;
    counter += 1;
  }
  return clonedName;
}

export function generateDeterministicAlias(userId, suffix = "1") {
  const hash = Array.from(userId)
    .reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) % 1000000, 0)
    .toString(36);
  const timestamp = Date.now();
  return `alias_${hash}_${timestamp}`;
}

// createUniqueAlieasID 已移除：沒有任何呼叫端，而且它引用一個不存在的
// 全域 userId —— 一旦有人叫它就會丟 ReferenceError。
// 產生別名請用 generateDeterministicAlias(getUserId())。

/**
 * saveEditedRichmenu
 * 儲存目前正在編輯的 Richmenu 到本地的 allRichmenus 陣列中。
 * 
 * Why (為什麼要這樣寫):
 * - 避免每畫一個框就打 API 導致效能低落或不完整。統一暫存於記憶體，使用者確認無誤後再按同步 (sync) 一起發送。
 * 
 * Pre-conditions:
 * - 必須輸入 richmenuName 且不可為空。
 * Post-conditions:
 * - 若為新選單則 push 進全域陣列；若為舊選單則覆寫原有設定，標記 isUpdated = true 並更新 UI 預覽圖。
 */
async function saveEditedRichmenu() {
  // 沒有選單在編輯中就按儲存：以前會憑空造出一個沒有圖片、尺寸寫死 2500x1686
  // 的新選單，同步時必定失敗。與其讓使用者去追那個 400，不如當場說清楚。
  if (!currentRichmenu) {
    toast.warning("請先從左側選擇一個選單，或用「新增 Richmenu」建立");
    return;
  }

  const richmenuName = document.getElementById("menu-name").value.trim();
  if (!richmenuName) {
    toast.warning("請輸入 Richmenu 名稱");
    return;
  }

  const currentAreas = JSON.parse(sessionStorage.getItem("currentAreas") || "[]");

  // 讀取詳細資訊欄位
  const chatBarInputField = document.getElementById("edit-chat-bar-text");
  const chatBarTextInput = (chatBarInputField && chatBarInputField.value.trim())
    ? chatBarInputField.value.trim()
    : (currentRichmenu.chatBarText || "Tap to open");

  const aliasInputField = document.getElementById("edit-alias");
  const aliasInput = aliasInputField ? aliasInputField.value.trim() : (currentRichmenu.alias || "");

  const selectedCheckbox = document.getElementById("edit-selected");
  const selectedInput = selectedCheckbox ? selectedCheckbox.checked : false;

  const shapeError = validateMenuShape({ chatBarText: chatBarTextInput, areas: currentAreas });
  if (shapeError) {
    toast.error(shapeError);
    return;
  }

  // 換圖（選填）。沒換就沿用原圖 —— 後端會把舊選單的圖搬到新選單。
  const replacementInput = document.getElementById("edit-image-upload");
  const replacementFile = replacementInput?.files?.[0] || null;
  let replacementImageUrl = null;
  if (replacementFile) {
    try {
      replacementImageUrl = await processImageFor(replacementFile, 'richmenu');
    } catch (error) {
      toast.error(error.message);
      return;
    }
  }

  // 列表重新載入後 allRichmenus 會換成新物件，而 currentRichmenu 還指著舊的：
  // indexOf 找不到時改用 richMenuId 對回清單裡的那一份，否則已存在的選單會被誤當成「新增」
  let existingIndex = allRichmenus.indexOf(currentRichmenu);
  if (existingIndex === -1 && currentRichmenu.richMenuId) {
    existingIndex = allRichmenus.findIndex(m => m.richMenuId === currentRichmenu.richMenuId);
  }
  const target = existingIndex !== -1 ? allRichmenus[existingIndex] : currentRichmenu;
  currentRichmenu = target;

  target.name = richmenuName;
  target.areas = currentAreas;
  target.chatBarText = chatBarTextInput;
  target.alias = aliasInput;
  target.selected = selectedInput;
  target.isUpdated = true;

  if (replacementImageUrl) {
    target.imageUrl = replacementImageUrl;
    target.imageFile = dataURLtoFile(
      replacementImageUrl,
      replacementFile.name.replace(/\.\w+$/, '.jpg')
    );
  }

  if (existingIndex === -1) {
    target.isNew = true;
    allRichmenus.push(target);
  }

  if (replacementInput) replacementInput.value = "";

  redrawCanvasWithAreas();
  displayRichmenuThumbnails(allRichmenus);

  const cloneIndicatorEl = document.getElementById("clone-indicator");
  if (cloneIndicatorEl) {
    cloneIndicatorEl.classList.add("d-none");
    cloneIndicatorEl.textContent = "複製";
  }
  isCloningRichmenu = false;
  cloneSourceRichmenu = null;
  cloningRichmenuAreas = [];

  toast.success(`Richmenu 儲存成功！\n名稱: ${richmenuName}\n區域數量: ${currentAreas.length}`);
}


let isFetchingRichmenuList = false;

/**
 * fetchRichMenuList
 * 平行取得 Richmenu 列表與預設選單設定，然後刷新 UI 呈現
 * 
 * Why (為什麼要這樣寫):
 * - 列表 (List) 與預設狀態 (Default) 在後端是分開的介面，使用 Promise.all 併發請求可縮減等待時間，提供更好的 UX。
 * 
 * Pre-conditions:
 * - 不可與其他 Fetch 重疊 (防禦 Race Condition)
 * 
 * Post-conditions:
 * - 取回最新狀態並渲染 UI。若無資料顯示空狀態。
 */
async function fetchRichMenuList() {
  if (isFetchingRichmenuList) {
    console.warn("[fetchRichMenuList] 取消重複呼叫，仍在加載中...");
    return;
  }
  isFetchingRichmenuList = true;

  try {
    LoadingManager.show('richmenu-fetch', '載入 Richmenu 列表...');

    const [listRes, defaultRes] = await api.parallel([
      { method: 'GET', endpoint: '/richmenu/list' },
      { method: 'GET', endpoint: '/richmenu/default' }
    ]);

    allRichmenus.forEach((rm) => {
      if (rm && typeof rm.imageUrl === 'string' && rm.imageUrl.startsWith('blob:')) {
        try { URL.revokeObjectURL(rm.imageUrl); } catch { /* ignore */ }
      }
    });

    allRichmenus = (!listRes.error && listRes.richmenus) ? listRes.richmenus : [];
    defaultRichmenuId = (!defaultRes.error && defaultRes.richMenuId) ? defaultRes.richMenuId : null;

    if (allRichmenus.length === 0) {
      setInnerHTML(document.getElementById("richmenu-thumbnails"), "<p class='text-muted'>目前沒有設定任何 Richmenu，請新增</p>");
      return;
    }

    const fragment = document.createDocumentFragment();
    await Promise.all(
      allRichmenus.map(async richmenu => {
        const isDefault = (richmenu.richMenuId === defaultRichmenuId);
        const richmenuElement = await fetchRichMenuImage(richmenu, isDefault);
        if (richmenuElement) {
          fragment.appendChild(richmenuElement);
        }
      })
    );

    const thumbnailsContainer = document.getElementById("richmenu-thumbnails");
    setInnerHTML(thumbnailsContainer, "");
    thumbnailsContainer.appendChild(fragment);

  } catch (error) {
    console.error("❌ 初始化 Richmenu 列表失敗:", error);
  } finally {
    isFetchingRichmenuList = false;
    LoadingManager.hide('richmenu-fetch');
  }
}

/**
 * fetchRichMenuImage
 * 從後端取得單一 Richmenu 的詳細圖片與行為設定，並生成側邊欄縮圖元素
 * 
 * Pre-conditions:
 * - richmenuData: 包含 richMenuId 等基本屬性的物件
 * - isDefault: boolean，標示該選單是否為預設啟動選單
 * 
 * Post-conditions:
 * - 回傳組裝完成的 DOM element，供列表呈現，或於失敗時回傳 null
 */
async function fetchRichMenuImage(richmenuData, isDefault = false) {
  const { richMenuId, name: richMenuName } = richmenuData;
  try {
    // Call the new shared helper function
    const richmenuDetails = await fetchRichMenuDetails(richmenuData, getUserId());

    // Check if the fetch failed (indicated by a null imageUrl)
    if (!richmenuDetails.imageUrl) {
      throw new Error(`無法取得 Richmenu (${richMenuId}) 的圖片資料`);
    }

    // Re-create a Richmenu class instance to be safe and match original behavior.
    const richmenu = new Richmenu(
      richmenuDetails.name,
      richmenuDetails.diamention,
      richmenuDetails.imageUrl,
      richmenuDetails.richMenuId,
      richmenuDetails.richMenuAliasId,
      richmenuDetails.areas,
      richmenuDetails.chatBarText,
      richmenuDetails.selected,
      null // imageFile is null when fetching from server
    );

    richmenu.isDefault = isDefault;
    richmenu.isNew = false;
    richmenu.isUpdated = false;

    const richmenuIndex = allRichmenus.findIndex(menu => menu.richMenuId === richMenuId);
    if (richmenuIndex !== -1) {
      allRichmenus[richmenuIndex] = richmenu;
    } else {
      allRichmenus.push(richmenu);
    }

    return createRichmenuThumbnail(richmenu, richmenuIndex);

  } catch (error) {
    console.error(`❌ 無法取得 Richmenu ${richMenuName} (${richMenuId}) 的縮圖與資料:`, error);
    return null;
  }
}

function highlightThumbnail(selectedImg) {
  document.querySelectorAll(".richmenu-thumbnail").forEach(img => {
    img.classList.remove("selected-thumbnail");
  });
  selectedImg.classList.add("selected-thumbnail");
}

document.getElementById("show-default-richmenu").addEventListener("click", async function () {
  if (!defaultRichmenuId) {
    toast.info("目前沒有設定 Default Richmenu");
    return;
  }

  const thumbnail = document.querySelector(`img[data-richmenu-id="${defaultRichmenuId}"]`);
  if (thumbnail) {
    thumbnail.scrollIntoView({ behavior: "smooth", block: "center" });
    thumbnail.click();
  }
});

function clearRichMenuDisplay() {
  setInnerHTML(document.getElementById("richmenu-thumbnails"), "");

  const canvas = document.getElementById("uploaded-image-canvas");
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  setInnerHTML(document.querySelector("#areas-table tbody"), "");

  // #status 這個元素在 richmenu.html 上並不存在；沒有防呆時這個函式
  // 一被呼叫就丟 TypeError，連前面幾行清空都跟著失效。
  const statusEl = document.getElementById("status");
  if (statusEl) statusEl.innerText = "";

  const detailsPanel = document.getElementById("richmenu-details-panel");
  if (detailsPanel) detailsPanel.style.display = "none";
}

const deleteButton = document.getElementById("delete-selected-richmenu");
if (deleteButton) {
  deleteButton.addEventListener("click", function () {
    const selectedIndex = getSelectedRichmenuIndex();
    if (selectedIndex !== -1) {
      const richmenuName = allRichmenus[selectedIndex].name;

      // 顯示 Modal 確認對話框
      const deleteModal = new bootstrap.Modal(document.getElementById('confirm-delete-modal'));
      const deleteNameEl = document.getElementById('delete-richmenu-name');
      const confirmDeleteBtn = document.getElementById('confirm-delete-btn');

      // 設定要刪除的 richmenu 名稱
      deleteNameEl.textContent = richmenuName;

      // 移除舊的事件監聽器（避免重複綁定）
      const newConfirmBtn = confirmDeleteBtn.cloneNode(true);
      confirmDeleteBtn.parentNode.replaceChild(newConfirmBtn, confirmDeleteBtn);

      // 綁定確認刪除事件
      document.getElementById('confirm-delete-btn').addEventListener('click', function () {
        // 標記為已刪除
        allRichmenus[selectedIndex].isDeleted = true;

        // 重新渲染縮略圖（顯示「已刪除」標籤）
        displayRichmenuThumbnails(allRichmenus);

        // 清空編輯區
        document.getElementById("menu-name").value = "";
        clearCanvas();
        const areasTableBody = document.getElementById("areas-table").querySelector("tbody");
        setInnerHTML(areasTableBody, "");

        // 重新選中這個項目，讓用戶看到「已刪除」標籤
        const containers = document.querySelectorAll(".richmenu-thumbnail-container");
        if (containers[selectedIndex]) {
          containers[selectedIndex].setAttribute("data-selected", "true");
          containers[selectedIndex].style.backgroundColor = "#A58A7B";
        }

        // 關閉 Modal
        deleteModal.hide();

        // 顯示成功訊息
        toast.success(`已標記「${richmenuName}」為刪除\n請點擊「同步所有變更至 Line@」來套用變更`);
      });

      // 顯示 Modal
      deleteModal.show();
    } else {
      toast.warning("請先選擇一個要刪除的 Richmenu");
    }
  });
}

let isSyncingRichmenus = false;

/**
 * syncRichmenusToServer
 * 將本地端的 Richmenu 狀態 (包含新增、刪除、預設) 批次同步到遠端。
 * 
 * Why (為什麼要這樣寫):
 * - Richmenu 的圖片上傳、元資料關聯十分繁瑣，一次過批次處理可以減少多次 API 往返的 Loading 中斷感，同時確保 UI 狀態最終一致性。
 * 
 * Pre-conditions:
 * - 必須不在 isSyncingRichmenus 狀態，防止 Race Condition 導致同一張圖片被上傳兩次或 ID 衝突。
 * 
 * Post-conditions:
 * - 同步成功後更新 UI 日誌，並重新 fetchRichMenuList() 清單確保與伺服器完全同步。
 */
async function syncRichmenusToServer(desiredDefaultMenuName = null) {
  if (isSyncingRichmenus) {
    toast.warning("同步正在進行中，請稍候...");
    return;
  }
  isSyncingRichmenus = true;

  LoadingManager.show('richmenu-sync', '同步中請稍候...');

  const log = document.getElementById("upload-task-log");
  if (log) setInnerHTML(log, "");

  function addLog(msg, isSuccess = true) {
    if (!log) return;
    const li = document.createElement("li");
    li.textContent = msg;
    li.style.color = isSuccess ? "green" : "red";
    log.appendChild(li);
  }

  /**
   * 後端對每一種操作都回 { added, updated, removed, errors, setDefault }。
   * 只要 errors 不是空的就算這一步失敗 —— 原本有幾處只看 HTTP 有沒有丟例外，
   * 於是 LINE 明明拒絕了，畫面還是顯示「✅ 已設定」。
   */
  function describeErrors(result) {
    if (!result || !Array.isArray(result.errors) || result.errors.length === 0) return null;
    return result.errors.map(e => e.error || JSON.stringify(e)).join("；");
  }

  /** 把本地選單轉成後端 sync 要的形狀 */
  function toSyncItem(richmenu) {
    return {
      name: richmenu.name,
      diamention: richmenu.diamention,
      areas: (richmenu.areas || []).map(area => ({
        bounds: area.bounds,
        action: createAction(area.action, 'richmenu')
      })),
      alias: richmenu.alias || "",
      chatBarText: richmenu.chatBarText || "Tap to open",
      selected: richmenu.selected === true
    };
  }

  try {
    // 1. 刪除
    const removeList = allRichmenus.filter(menu => menu.isDeleted && menu.richMenuId).map(menu => menu.richMenuId);
    if (removeList.length > 0) {
      addLog(`🗑️ 刪除 ${removeList.length} 個 Richmenu...`);
      const result = await api.post('/richmenu/sync', { add: [], update: [], remove: removeList, setDefault: null });

      const failure = describeErrors(result);
      if (failure) {
        addLog(`❌ 刪除失敗，停止後續同步：${failure}`, false);
        toast.error(`刪除失敗：${failure}`);
        return;
      }
      addLog("✅ 刪除成功");
    }

    // 2. 新增
    for (const richmenu of allRichmenus) {
      if (!richmenu.isNew || richmenu.isDeleted) continue;

      if (!richmenu.imageFile) {
        addLog(`❌ 新增失敗: ${richmenu.name}（沒有選單圖片）`, false);
        toast.error(`「${richmenu.name}」沒有選單圖片，請先在編輯頁上傳圖片再同步。`);
        return;
      }

      try {
        const result = await api.upload('/richmenu/sync', richmenu.imageFile, 'imageFile', toSyncItem(richmenu));
        const failure = describeErrors(result);
        if (failure || !(result.added?.length > 0)) {
          addLog(`❌ 新增失敗: ${richmenu.name}${failure ? `（${failure}）` : ""}`, false);
          toast.error(`新增「${richmenu.name}」失敗：${failure || "伺服器沒有回報新選單"}`);
          return;
        }
        // 記住後端剛配給的 ID，稍後設定預設時要用
        richmenu.richMenuId = result.added[0].richMenuId;
        addLog(`✅ 成功新增 Richmenu: ${richmenu.name}`);
      } catch (err) {
        addLog(`❌ 新增失敗: ${richmenu.name}（${err.message || err}）`, false);
        toast.error(`新增「${richmenu.name}」失敗：${err.message || err}`);
        return;
      }
    }

    // 3. 編輯既有選單
    //    LINE 沒有修改 API，後端會走「建新 → 傳圖 → 改別名 → 刪舊」，
    //    所以編輯完成後選單會換一個新的 richMenuId。
    for (const richmenu of allRichmenus) {
      if (richmenu.isNew || richmenu.isDeleted || !richmenu.isUpdated || !richmenu.richMenuId) continue;

      const item = { ...toSyncItem(richmenu), richMenuId: richmenu.richMenuId };

      try {
        const result = richmenu.imageFile
          ? await api.upload('/richmenu/sync', richmenu.imageFile, 'imageFile',
            { ...item, op: 'update' })
          : await api.post('/richmenu/sync', { add: [], update: [item], remove: [], setDefault: null });

        const failure = describeErrors(result);
        if (failure || !(result.updated?.length > 0)) {
          addLog(`❌ 更新失敗: ${richmenu.name}${failure ? `（${failure}）` : ""}`, false);
          toast.error(`更新「${richmenu.name}」失敗：${failure || "伺服器沒有回報更新結果"}`);
          return;
        }
        richmenu.richMenuId = result.updated[0].richMenuId;
        addLog(`✅ 成功更新 Richmenu: ${richmenu.name}`);
      } catch (err) {
        addLog(`❌ 更新失敗: ${richmenu.name}（${err.message || err}）`, false);
        toast.error(`更新「${richmenu.name}」失敗：${err.message || err}`);
        return;
      }
    }

    // 4. 預設選單。呼叫端沒指定名稱就代表「不更動」—— 不要自作主張重設，
    //    那會在使用者只是想同步區域改動時，意外改掉線上的預設選單。
    const defaultMenu = desiredDefaultMenuName
      ? allRichmenus.find(menu => menu.name === desiredDefaultMenuName)
      : null;

    if (defaultMenu && !defaultMenu.isDeleted) {
      addLog(`🌟 設定預設選單：${defaultMenu.name}`);
      try {
        const result = await api.post('/richmenu/sync', {
          add: [], update: [], remove: [],
          setDefault: { name: defaultMenu.name, richMenuId: defaultMenu.richMenuId || "" }
        });

        const failure = describeErrors(result);
        if (failure || !result.setDefault) {
          addLog(`❌ 設定預設選單失敗${failure ? `：${failure}` : ""}`, false);
          toast.error(`設定預設選單失敗：${failure || "伺服器沒有確認"}`);
          return;
        }
        addLog("✅ 預設選單已設定");
      } catch (err) {
        addLog(`❌ 設定預設選單失敗（${err.message || err}）`, false);
        toast.error(`設定預設選單失敗：${err.message || err}`);
        return;
      }
    }

    addLog("🎉 所有步驟同步完成！");
    await fetchRichMenuList();
    notifyEmbedSaved('richmenu');
  } finally {
    // 確保 loader 與 lock 一定會被關閉
    isSyncingRichmenus = false;
    LoadingManager.hide('richmenu-sync');
  }
}

// 搜尋篩選 Richmenu 列表
function filterRichmenuList(searchTerm) {
  const thumbnails = document.querySelectorAll("#richmenu-thumbnails > div");
  const term = searchTerm.toLowerCase().trim();
  let visibleCount = 0;

  if (!term) {
    // 如果搜尋欄位為空，顯示所有
    thumbnails.forEach(thumb => {
      thumb.style.display = "";
      visibleCount++;
    });
  } else {
    thumbnails.forEach(thumb => {
      const title = thumb.querySelector("p")?.textContent.toLowerCase() || "";

      if (title.includes(term)) {
        thumb.style.display = "";
        visibleCount++;
      } else {
        thumb.style.display = "none";
      }
    });
  }

  // 更新搜尋結果計數
  const resultCount = document.getElementById("richmenu-search-result-count");
  if (resultCount) {
    if (term) {
      resultCount.textContent = `找到 ${visibleCount} 個符合的 Richmenu`;
    } else {
      resultCount.textContent = "";
    }
  }
}

let isInitialized = false; // 防止重複初始化

function setupLayoutPresetBar() {
  const bar = document.getElementById('richmenu-preset-bar');
  if (!bar) return;

  for (const preset of RICHMENU_LAYOUT_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm btn-outline-secondary';
    btn.title = preset.description;
    btn.textContent = preset.label;
    btn.addEventListener('click', async () => {
      if (!currentRichmenu) {
        toast.warning('請先從左側選擇或新增一個 Richmenu');
        return;
      }
      const existing = JSON.parse(sessionStorage.getItem('currentAreas') || '[]');
      if (existing.length > 0) {
        const ok = await confirmWarning(
          `確定要套用「${preset.label}」嗎？目前的 ${existing.length} 個區塊將被取代。`,
          '套用版型'
        );
        if (!ok) return;
      }
      const width = img.naturalWidth || (Array.isArray(imgDiamenions) && imgDiamenions[0]) || 2500;
      const height = img.naturalHeight || (Array.isArray(imgDiamenions) && imgDiamenions[1]) || 1686;
      const generated = generatePresetAreas(preset.id, width, height);
      sessionStorage.setItem('currentAreas', JSON.stringify(generated));
      redrawCanvasWithAreas(generated);
      updateAreasTable();
      toast.success(`已套用「${preset.label}」（${generated.length} 格），點各列 ✏️ 即可設定動作或產品功能`);
    });
    bar.appendChild(btn);
  }
}

export async function pageInit(pageData) {

  if (isInitialized) {
    console.warn('⚠️ [Richmenu] 已經初始化過了，跳過重複調用');
    return;
  }

  isInitialized = true;

  setUserId(pageData.userId);
  const userId = getUserId();

  setupLayoutPresetBar();
  initRichmenuBatch();

  // Directly fetch the rich menu list as the project is now set globally.
  loadRichMenuCatalog().then(() => updateAreasTable());
  await fetchRichMenuList();

  // 🆕 检查 URL 参数（从 Flow Designer 跳转过来）
  const urlParams = new URLSearchParams(window.location.search);
  const editRichmenuId = urlParams.get('edit');
  const createNew = urlParams.get('new');

  if (editRichmenuId) {
    // 编辑模式：自动载入指定的 Richmenu
    const richmenu = allRichmenus.find(rm => rm.richMenuId === editRichmenuId);
    if (richmenu) {
      // 找到对应的缩图并点击
      setTimeout(() => {
        const thumbnail = document.querySelector(`[data-richmenu-id="${editRichmenuId}"]`);
        if (thumbnail) {
          thumbnail.click();
        }
      }, 500); // 等待 UI 渲染完成
    }
  } else if (createNew === 'true') {
    // 创建模式：打开创建 Modal
    setTimeout(() => {
      const createBtn = document.getElementById('create-new-richmenu');
      if (createBtn) {
        createBtn.click();
      }
    }, 500);
  }


  const updateAllBtn = document.getElementById("update-all-richmenus");
  const confirmUpdateBtn = document.getElementById("confirm-update-line");
  const defaultSelect = document.getElementById("select-default-richmenu");

  if (updateAllBtn && confirmUpdateBtn && defaultSelect) {
    updateAllBtn.addEventListener("click", function () {
      setInnerHTML(defaultSelect, "");

      // 「維持現狀」必須是一個明確的選項。沒有它的話，下拉選單一開啟就等於
      // 在替使用者挑一個預設選單，而他可能只是想同步區域的改動。
      const keepOption = document.createElement("option");
      keepOption.value = "";
      keepOption.textContent = "不更動預設選單";
      defaultSelect.appendChild(keepOption);

      const currentDefault = allRichmenus.find(menu => menu.isDefault);

      allRichmenus.forEach(menu => {
        if (menu.isDeleted) return;
        const option = document.createElement("option");
        // 還沒同步的新選單沒有 ID，用名稱當 value；同步時會先新增再回頭對上
        option.value = menu.richMenuId || "";
        option.textContent = menu === currentDefault ? `${menu.name}（目前預設）` : menu.name;
        option.dataset.menuName = menu.name;
        if (menu === currentDefault) option.selected = true;
        defaultSelect.appendChild(option);
      });

      const modal = new bootstrap.Modal(document.getElementById("confirm-update-modal"));
      modal.show();
    });

    confirmUpdateBtn.addEventListener("click", async function () {
      // 下拉選單是這次同步的意圖來源；選「不更動預設選單」時就不碰它。
      const chosenName = defaultSelect.selectedOptions[0]?.dataset.menuName || null;
      if (chosenName) {
        allRichmenus.forEach(menu => { menu.isDefault = (menu.name === chosenName); });
      }

      await withButtonLoading(confirmUpdateBtn, async () => {
        await syncRichmenusToServer(chosenName);
      }, '同步中...');

      const modal = bootstrap.Modal.getInstance(document.getElementById("confirm-update-modal"));
      modal.hide();
    });

    const setDefaultButton = document.getElementById("set-default-richmenu");
    if (setDefaultButton) {
      setDefaultButton.addEventListener("click", async function () {
        const selectedIndex = getSelectedRichmenuIndex();
        if (selectedIndex === -1) {
          toast.warning("請先選擇一個 Richmenu");
          return;
        }

        const selectedRichmenu = allRichmenus[selectedIndex];
        try {
          allRichmenus.forEach(menu => (menu.isDefault = false));
          selectedRichmenu.isDefault = true;
          defaultRichmenuId = selectedRichmenu.richMenuId;
          displayRichmenuThumbnails(allRichmenus);
          toast.success(`${selectedRichmenu.name} 已設為預設 Richmenu`);
        } catch (error) {
          console.error("❌ 設定預設 Richmenu 發生錯誤:", error);
          toast.error("設定預設 Richmenu 發生錯誤");
        }
      });
    }
  }

  const imageUpload = document.getElementById("new-image-upload");
  const imagePreview = document.getElementById("image-preview");
  const menuNameInput = document.getElementById("new-menu-name");
  const chatBarInput = document.getElementById("new-chat-bar-text");
  const aliasInput = document.getElementById("new-richmenu-alias");
  const canvas = document.getElementById("uploaded-image-canvas");
  const ctx = canvas.getContext("2d");

  const newRichmenuModal = document.getElementById("new-richmenu-modal");
  const newRichmenuTitle = document.getElementById("newRichmenuLabel");

  const resetNewRichmenuForm = () => {
    if (newRichmenuTitle) newRichmenuTitle.textContent = "新增 Richmenu";
    isCloningRichmenu = false;
    cloneSourceRichmenu = null;
    cloningRichmenuAreas = [];
    menuNameInput.value = "";
    chatBarInput.value = "";
    aliasInput.value = "";
    if (imageUpload) imageUpload.value = "";
    if (imagePreview) {
      imagePreview.src = "";
      imagePreview.style.display = "none";
    }
    delete newRichmenuModal.dataset.cloneSourceIndex;
  };

  const createButton = document.getElementById("create-new-richmenu");
  if (createButton) {
    createButton.addEventListener("click", () => {
      resetNewRichmenuForm();
    });
  }

  const cloneIndicator = document.getElementById("clone-indicator");
  const cloneButton = document.getElementById("clone-richmenu-btn");
  if (cloneButton) {
    cloneButton.addEventListener("click", async () => {
      const selectedIndex = getSelectedRichmenuIndex();
      if (selectedIndex === -1) {
        toast.warning("請先選擇一個要複製的 Richmenu");
        return;
      }

      const source = allRichmenus[selectedIndex];
      if (!source) {
        toast.error("找不到要複製的 Richmenu");
        return;
      }

      document.getElementById("newRichmenuLabel").textContent = "複製 Richmenu";

      document.getElementById("new-menu-name").value = generateClonedName(source.name);
      document.getElementById("new-chat-bar-text").value = source.chatBarText || "";
      document.getElementById("new-richmenu-alias").value = generateDeterministicAlias(getUserId());
      document.getElementById("new-menu-selected").checked = source.selected || false;

      const imagePreview = document.getElementById("image-preview");
      imagePreview.src = source.imageUrl;
      imagePreview.style.display = "block";

      const modalEl = document.getElementById("new-richmenu-modal");
      modalEl.dataset.cloneSourceIndex = selectedIndex;

      const modal = new bootstrap.Modal(modalEl);
      modal.show();
    });
  }

  if (newRichmenuModal) {
    newRichmenuModal.addEventListener("shown.bs.modal", function () {

      const fileInput = document.getElementById("new-image-upload");
      const imagePreview = document.getElementById("image-preview");

      if (fileInput && imagePreview) {
        fileInput.addEventListener("change", function (event) {
          const file = event.target.files[0];
          if (!file) {
            console.warn("⚠️ 沒有選擇任何檔案");
            return;
          }

          const reader = new FileReader();
          reader.onload = function (e) {
            imagePreview.src = e.target.result;
            imagePreview.style.display = "block";
          };
          reader.readAsDataURL(file);
        }, { once: true });
      } else {
        console.warn("❌ 找不到圖片 input 或預覽元件");
      }
    });

    newRichmenuModal.addEventListener("hidden.bs.modal", () => {
      resetNewRichmenuForm();
    });
  }

  imageUpload.addEventListener("change", async function () {
    const file = this.files[0];
    const imagePreview = document.getElementById("image-preview");

    if (!file) {
      processedImageFile = null;
      imagePreview.src = "";
      imagePreview.style.display = "none";
      return;
    }

    LoadingManager.show('richmenu-image-process', '正在處理圖片...');
    try {
      const processedDataUrl = await processImageFor(file, 'richmenu');

      imagePreview.src = processedDataUrl;
      imagePreview.style.display = "block";

      // Convert the processed base64 back to a File object for the upload function
      const newFilename = file.name.replace(/\.\w+$/, '.jpg'); // Save as jpg because of compression
      processedImageFile = dataURLtoFile(processedDataUrl, newFilename);

    } catch (error) {
      toast.error(error.message);
      this.value = ''; // Reset file input
      imagePreview.src = "";
      imagePreview.style.display = "none";
      processedImageFile = null;
    } finally {
      LoadingManager.hide('richmenu-image-process');
    }
  });

  document.getElementById("preview-richmenu").addEventListener("click", function () {
    const imageSrc = imagePreview.src;
    if (!imageSrc || imageSrc === window.location.href) {
      toast.warning("請選擇圖片或輸入圖片網址");
      return;
    }

    img = new Image();
    img.src = imageSrc;
    img.onload = function () {
      canvas.width = img.width * scaleFactor;
      canvas.height = img.height * scaleFactor;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
  });

  document.getElementById("save-new-richmenu").addEventListener("click", async function () {

    const modalEl = document.getElementById("new-richmenu-modal");
    const sourceIndex = modalEl.dataset.cloneSourceIndex;
    const isCloning = sourceIndex !== undefined && sourceIndex !== null;

    const menuName = document.getElementById("new-menu-name").value.trim();
    const imagePreview = document.getElementById("image-preview");
    const imageSrc = imagePreview.src;

    if (!menuName) {
      toast.warning("請輸入選單名稱");
      return;
    }
    if (!imageSrc || imageSrc === window.location.href) {
      toast.warning("請提供圖片");
      return;
    }

    let imageFile = processedImageFile;
    let areasForNewMenu = [];
    let sourceMenu = null;
    // Get dimensions from the preview image's intrinsic size, which reflects the original file dimensions
    let diamention = [imagePreview.naturalWidth, imagePreview.naturalHeight];

    if (isCloning) {
      sourceMenu = allRichmenus[sourceIndex];
      areasForNewMenu = (sourceMenu.areas || []).map(area => JSON.parse(JSON.stringify(area)));
      diamention = sourceMenu.diamention; // For cloning, use the source's dimension
    }

    if (!imageFile && !isCloning) {
      toast.error("圖片資料遺失或處理失敗，請重新選擇圖片。");
      return;
    }

    // If cloning and no new file was processed (e.g., just changing name), create a file from the source URL
    if (isCloning && !imageFile) {
      try {
        const response = await fetch(sourceMenu.imageUrl);
        const blob = await response.blob();
        imageFile = new File([blob], "cloned_image.png", { type: blob.type });
      } catch (err) {
        console.error("複製圖片時發生錯誤:", err);
        toast.error("處理來源圖片時發生錯誤。");
        return;
      }
    }

    selectedAreas = areasForNewMenu.map(area => JSON.parse(JSON.stringify(area)));
    sessionStorage.setItem("currentAreas", JSON.stringify(selectedAreas));
    updateAreasTable();

    document.getElementById("menu-name").value = menuName;

    img = new Image();
    img.src = imageSrc;
    img.onload = function () {
      canvas.width = img.width * scaleFactor;
      canvas.height = img.height * scaleFactor;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      redrawCanvasWithAreas(selectedAreas);
    };

    const aliasValue = document.getElementById("new-richmenu-alias").value.trim() || generateDeterministicAlias(getUserId());
    const chatBarText = document.getElementById("new-chat-bar-text").value.trim() || "Tap to open";
    const isSelected = document.getElementById("new-menu-selected").checked;

    const shapeError = validateMenuShape({ chatBarText, areas: areasForNewMenu });
    if (shapeError) {
      toast.error(shapeError);
      return;
    }

    currentRichmenu = new Richmenu(
      menuName,
      diamention,
      imageSrc,
      "",
      aliasValue,
      areasForNewMenu,
      chatBarText,
      isSelected,
      imageFile
    );

    currentRichmenu.isNew = true;
    currentRichmenu.isUpdated = true;

    allRichmenus.push(currentRichmenu);
    displayRichmenuThumbnails(allRichmenus);


    delete modalEl.dataset.cloneSourceIndex;
    document.getElementById("newRichmenuLabel").textContent = "新增 Richmenu";
    const modalInstance = bootstrap.Modal.getInstance(modalEl);
    modalInstance?.hide();
  });

  const saveButton = document.getElementById("save-edited-richmenu");
  if (saveButton) {
    saveButton.addEventListener("click", function (e) {
      saveEditedRichmenu();
    });
  } else {
    console.error("Save button not found!");
  }

  // ✅ 綁定 Richmenu 搜尋功能
  const richmenuSearchInput = document.getElementById("richmenu-search");
  const clearRichmenuSearchBtn = document.getElementById("clear-richmenu-search");

  richmenuSearchInput?.addEventListener("input", (e) => {
    filterRichmenuList(e.target.value);
  });

  clearRichmenuSearchBtn?.addEventListener("click", () => {
    if (richmenuSearchInput) {
      richmenuSearchInput.value = "";
      filterRichmenuList("");
    }
  });

};