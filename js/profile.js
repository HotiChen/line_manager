import { setInnerHTML } from "../helper/security.js";
import { apiBase, getUserId, setUserId } from "../helper/state.js";
import { api } from "../helper/api.client.js";
import { showConfirm } from "../helper/modal.helper.js";
import { initSettingsTransfer } from "./settings_transfer.js";

let projectData = {}; // 用於存儲專案名稱和 Token 的對應

export async function pageInit(pageData) {
  // 如果有傳入 userId，更新 state
  if (pageData && pageData.userId) {
    setUserId(pageData.userId);
  }

  const currentUserId = getUserId();

  // 1. 載入使用者個人資料 (Profile)
  await loadUserProfile();

  // 2. 載入專案列表 (Access Tokens & Bots)
  // 若 DOM 尚未準備好，延後執行
  if (!document.getElementById("project-select")) {
    console.warn("[profile.js] ⏳ DOM 未就緒，延後載入專案列表");
    requestAnimationFrame(loadProfile);
  } else {
    await loadProfile();
    bindEvents(); // 綁定按鈕事件
    initSettingsTransfer();
  }
}

function bindEvents() {
  const addBtn = document.getElementById("add-project");
  const editBtn = document.getElementById("edit-project");
  const deleteBtn = document.getElementById("delete-project");
  const saveBtn = document.getElementById("save-profile");
  const submitEditBtn = document.getElementById("submit-edit-project");
  const submitAddBtn = document.getElementById("submit-add-project");

  if (!addBtn || !editBtn || !deleteBtn || !saveBtn) {
    console.warn("[profile.js] ⚠️ 部分按鈕未找到，跳過事件綁定");
    return;
  }

  // 儲存個人資料
  saveBtn.addEventListener("click", registerProfile);

  // 開啟新增視窗
  addBtn.addEventListener("click", () => {
    new bootstrap.Modal(document.getElementById("add-modal")).show();
  });

  // 開啟編輯視窗
  editBtn.addEventListener("click", () => {
    const selectedProject = document.getElementById("project-select")?.value;
    if (!selectedProject || selectedProject === "請選擇專案") {
      showStatusMessage("請先選擇一個專案", true);
      return;
    }
    document.getElementById("edit-project-name").value = selectedProject;
    // 不預填：projectData 的值是 botId 不是 token，預填會讓「更新」把 botId 當 token 送出
    document.getElementById("edit-project-token").value = "";
    document.getElementById("edit-project-channel-secret").value = "";
    showModalError("edit-modal", "");
    loadChannelSecretStatus(selectedProject);
    new bootstrap.Modal(document.getElementById("edit-modal")).show();
  });

  // 刪除專案
  deleteBtn.addEventListener("click", deleteProject);

  // 提交編輯
  submitEditBtn.addEventListener("click", submitEditProject);

  // 提交新增
  submitAddBtn.addEventListener("click", submitAddProject);
}

/**
 * 載入使用者個人資料
 */
async function loadUserProfile() {
  const userId = getUserId();
  try {
    // ApiClient already returns parsed JSON, no need for .json()
    const data = await api.post('/profile/check');

    if (data.exists && data.profile) {
      document.getElementById("user-name").value = data.profile.userName || data.profile.name || "";
      document.getElementById("user-email").value = data.profile.userEmail || data.profile.email || "";
      document.getElementById("line-id").value = data.profile.lineDisplayName || data.profile.lineName || "";
    }
  } catch (err) {
    console.error("[profile.js] ❌ 載入 Profile 失敗:", err);
  }
}

/**
 * 載入專案列表 (包含 Access Tokens 和 Team Bots)
 */
async function loadProfile() {
  const userId = getUserId();
  try {
    // ApiClient already returns parsed JSON, no need for .json()
    projectData = await api.get('/token/list');

    const projectSelect = document.getElementById("project-select");
    if (projectSelect) {
      setInnerHTML(projectSelect, "<option selected disabled>請選擇專案</option>");

      Object.entries(projectData).forEach(([project, token]) => {
        const option = document.createElement("option");
        option.value = project;
        option.textContent = project;
        projectSelect.appendChild(option);
      });

      // 綁定選擇變更事件
      projectSelect.onchange = () => {
        const hasSelection = projectSelect.value && projectSelect.value !== "請選擇專案";
        document.getElementById("edit-project").disabled = !hasSelection;
        document.getElementById("delete-project").disabled = !hasSelection;
      };
    }
  } catch (err) {
    console.error("[profile.js] ❌ 載入專案列表失敗:", err);
  }
}

/**
 * 註冊/更新個人資料
 */
async function registerProfile() {
  const userId = getUserId();
  const body = {
    userName: document.getElementById("user-name").value.trim(),
    userEmail: document.getElementById("user-email").value.trim(),
    lineDisplayName: document.getElementById("line-id").value.trim()
  };

  // 添加確認對話框
  const confirmed = await showConfirm({
    title: '儲存個人資料',
    message: '確定要儲存個人資料嗎？',
    type: 'info',
    confirmText: '儲存',
    cancelText: '取消'
  });

  if (!confirmed) return;

  try {
    const result = await api.post('/profile/register', body);

    if (result.success || result.ok) {
      showStatusMessage("✅ 個人資料已儲存！");
    } else {
      showStatusMessage("❌ 儲存失敗：" + (result.error || "未知錯誤"), true);
    }
  } catch (err) {
    console.error('[registerProfile] 錯誤:', err);
    if (err instanceof Response) {
      try {
        const errorData = await err.json();
        showStatusMessage("❌ 儲存失敗：" + (errorData.error || err.statusText), true);
      } catch {
        showStatusMessage("❌ 儲存失敗：" + err.statusText, true);
      }
    } else {
      showStatusMessage("❌ 系統錯誤", true);
    }
  }
}

async function deleteProject() {
  const project = document.getElementById("project-select")?.value;
  const confirmed = await showConfirm({
    title: '刪除專案',
    message: `確定要刪除專案 "${project}"？`,
    type: 'danger',
    confirmText: '刪除',
    cancelText: '取消'
  });

  if (!confirmed) return;

  try {
    // DELETE 請求需要用 POST 方式傳送 body
    const result = await api.post('/token/delete', { project });

    if (result.success) {
      showStatusMessage("✅ 刪除成功");
      await loadProfile();
    } else {
      showStatusMessage("❌ 刪除失敗：" + (result.error || "未知錯誤"), true);
    }
  } catch (err) {
    console.error('[deleteProject] 錯誤:', err);
    if (err instanceof Response) {
      try {
        const errorData = await err.json();
        showStatusMessage("❌ 刪除失敗：" + (errorData.error || err.statusText), true);
      } catch {
        showStatusMessage("❌ 刪除失敗：" + err.statusText, true);
      }
    } else {
      showStatusMessage("❌ 系統錯誤", true);
    }
  }
}

/**
 * POST 並自己處理錯誤，回傳 { ok, status, data }。
 *
 * 不走 api 預設的錯誤提示：它只認 400／401／403／404／500，其他狀態（例如 409、503）
 * 一律顯示「發生未知錯誤」，而伺服器其實附了清楚的說明。
 */
async function postJson(path, body) {
  try {
    const res = await api.post(path, body, { rawResponse: true, showErrorToast: false });
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "無法連線到伺服器，請檢查網路後再試" } };
  }
}

/** 錯誤顯示在對話框裡（#status 在對話框後面，使用者看不到） */
function showModalError(modalId, message) {
  const el = document.getElementById(`${modalId}-error`);
  if (!el) return;
  el.textContent = message || "";
  el.classList.toggle("d-none", !message);
}

function describeFailure(result) {
  return result.data?.error || result.data?.message || `儲存失敗（錯誤 ${result.status || "網路"}）`;
}

/** 顯示這個專案有沒有設定 Channel Secret（只有「有／沒有」，伺服器不會回密鑰） */
async function loadChannelSecretStatus(project) {
  const el = document.getElementById("edit-secret-status");
  if (!el) return;
  el.textContent = "目前：確認中…";
  try {
    const result = await api.get(`/token/channel-secret?project=${encodeURIComponent(project)}`, { showErrorToast: false });
    if (result.legacy) {
      el.textContent = "目前：未設定。這個專案是舊格式，請同時填入 Token 與 Channel Secret，再按更新。";
    } else {
      el.textContent = result.configured ? "目前：已設定" : "目前：未設定（這個官方帳號可能收不到事件）";
    }
  } catch {
    el.textContent = "目前：無法確認";
  }
}

function closeModal(modalId) {
  const modalEl = document.getElementById(modalId);
  const instance = modalEl && bootstrap.Modal.getInstance(modalEl);
  if (!instance) return;
  instance.hide();
  setTimeout(() => {
    document.querySelectorAll('.modal-backdrop').forEach(el => el.remove());
    document.body.classList.remove('modal-open');
    document.body.style.removeProperty('overflow');
    document.body.style.removeProperty('padding-right');
  }, 300);
}

async function submitEditProject() {
  const name = document.getElementById("edit-project-name").value;
  const token = document.getElementById("edit-project-token").value.trim();
  const channelSecret = document.getElementById("edit-project-channel-secret").value.trim();

  // 只更新 Channel Secret：不必重填 token
  if (!token && channelSecret) {
    showModalError("edit-modal", "");
    const result = await postJson('/token/channel-secret', { project: name, channelSecret });
    if (result.ok && result.data.success) {
      showStatusMessage("✅ Channel Secret 已儲存");
      document.getElementById("edit-project-channel-secret").value = "";
      closeModal("edit-modal");
    } else {
      showModalError("edit-modal", describeFailure(result));
    }
    return;
  }

  if (!token) {
    showModalError("edit-modal", "請填寫要更換的 Token 或 Channel Secret");
    return;
  }
  await saveProject(name, token, "edit-modal", channelSecret);
}

async function submitAddProject() {
  const name = document.getElementById("add-project-name").value.trim();
  const token = document.getElementById("add-project-token").value.trim();
  const channelSecret = document.getElementById("add-project-channel-secret").value.trim();
  await saveProject(name, token, "add-modal", channelSecret);
}

async function saveProject(name, token, modalId, channelSecret = "") {
  if (!name || !token) {
    showModalError(modalId, "請填寫專案名稱和 Token");
    return;
  }

  showModalError(modalId, "");
  const body = { project: name, token };
  if (channelSecret) body.channelSecret = channelSecret;
  const result = await postJson('/token/register', body);

  if (result.ok && (result.data.success || result.data.destination)) {
    showStatusMessage(`✅ 專案 ${name} 已儲存`);
    projectData[name] = token;
    await loadProfile();

    for (const id of ["add-project-channel-secret", "edit-project-channel-secret"]) {
      const input = document.getElementById(id);
      if (input) input.value = "";
    }
    closeModal(modalId);
  } else {
    showModalError(modalId, describeFailure(result));
  }
}

function showStatusMessage(msg, isError = false) {
  const el = document.getElementById("status");
  if (el) {
    el.textContent = msg;
    el.className = isError ? "fw-bold text-danger" : "fw-bold text-success";
    setTimeout(() => el.textContent = "", 3000);
  }
}