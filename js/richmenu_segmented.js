/**
 * 分眾圖文選單管理邏輯
 */
import { api, ApiClient } from '../helper/api.client.js';
import { toast } from '../helper/toast.js';
import { setInnerHTML } from '../helper/security.js';
import { confirmDanger } from '../helper/modal.helper.js';
import { parseRichMenuCatalog, listCatalogSegments } from '../helper/richmenu_catalog.js';

let currentRules = [];
let allTags = [];
let allRichMenus = [];

/** 產品分眾：<product_key>:<segment>，與後端 segmented_richmenu_logic.js 相同 */
const SEGMENT_RE = /^[a-z][a-z0-9]{1,15}:[a-z][a-z0-9_-]{0,31}$/;

/** 用來比對「同一個條件」的字串 */
function matchKey(match) {
    if (!match) return '';
    return match.segment !== undefined ? `segment:${match.segment}` : `tag:${match.tag}`;
}

/**
 * pageInit
 * 頁面初始化進入點 (由 main.js 調用)
 * 
 * Pre-conditions:
 * - 無
 * 
 * Post-conditions:
 * - 載入標籤、選單和分眾規則資料
 * - 綁定畫面事件
 */
export async function pageInit(pageData = {}) {
    await loadInitialData();
    initEventListeners();
    loadProductKeys(); // 不等：只是輸入提示，失敗不影響頁面
}

/**
 * LM-4D / LM-4M：載入已連結產品的 product_key 與已註冊的分眾清單（供下拉快選與輸入提示）。
 * 需要 Bridge 開啟；任何失敗都安靜略過。
 */
async function loadProductKeys() {
    try {
        const get = async (path, headers) => {
            const res = await ApiClient.request('GET', path, null, { rawResponse: true, showErrorToast: false, customHeaders: headers });
            return res.ok ? res.json() : null;
        };
        const team = await get('/team/members');
        const botId = team && typeof team.botId === 'string' ? team.botId : null;
        if (!botId) return;

        let keys = [];
        let registeredSegments = [];
        const catRaw = await get('/bridge/v1/admin/richmenu-catalog', { 'X-Bot-Id': botId });
        if (catRaw) {
            const extracted = listCatalogSegments(parseRichMenuCatalog(catRaw));
            keys = extracted.productKeys;
            registeredSegments = extracted.segments;
        }
        if (keys.length === 0) {
            const data = await get('/bridge/v1/admin/links', { 'X-Bot-Id': botId });
            keys = [...new Set((data?.links || [])
                .filter(l => l && l.status === 'active' && typeof l.product_key === 'string' && /^[a-z][a-z0-9]{1,15}$/.test(l.product_key))
                .map(l => l.product_key))];
        }

        const catSelect = document.getElementById('segmentCatalogSelect');
        const segInput = document.getElementById('segmentInput');
        if (catSelect && registeredSegments.length > 0) {
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = '從已註冊的產品分眾快速選擇…';
            const opts = registeredSegments.map((s) => {
                const o = document.createElement('option');
                o.value = s.value;
                o.textContent = `${s.productName} — ${s.label} (${s.value})`;
                return o;
            });
            catSelect.replaceChildren(placeholder, ...opts);
            catSelect.style.display = '';
            catSelect.onchange = () => {
                if (catSelect.value && segInput) segInput.value = catSelect.value;
            };
        }

        const list = document.getElementById('productKeyList');
        const hint = document.getElementById('productKeyHint');
        if (!list || (keys.length === 0 && registeredSegments.length === 0)) return;
        const datalistNodes = [
            ...registeredSegments.map((s) => {
                const opt = document.createElement('option');
                opt.value = s.value;
                opt.label = `${s.productName} — ${s.label}`;
                return opt;
            }),
            ...keys.map((k) => {
                const opt = document.createElement('option');
                opt.value = `${k}:`;
                return opt;
            }),
        ];
        list.replaceChildren(...datalistNodes);
        if (hint && keys.length > 0) {
            hint.textContent = registeredSegments.length > 0
                ? `已連結的產品：${keys.join('、')}（可從上方選單直接挑選，或手動輸入如 ${registeredSegments[0].value}）`
                : `已連結的產品：${keys.join('、')}（分眾名稱由產品決定，例如 ${keys[0]}:vip）`;
        }
    } catch {
        // 提示而已，略過
    }
}

/**
 * loadInitialData
 * 載入初始資料 (標籤、選單、現有規則)
 * 
 * Post-conditions:
 * - 利用 api.parallel 查詢所有所需資料
 * - 更新全域陣列 allTags, allRichMenus, currentRules
 * - 觸發畫面的 render 動作
 */
async function loadInitialData() {
    try {
        const [tagRes, menuRes, rulesRes] = await api.parallel([
            { method: 'GET', endpoint: '/tag/list' },
            { method: 'GET', endpoint: '/richmenu/list' },
            { method: 'GET', endpoint: '/richmenu/segmented/list' }
        ]);

        if (!tagRes.error && tagRes.success) {
            allTags = tagRes.data || [];
            renderTagSelect();
        }

        if (!menuRes.error && menuRes.richmenus) {
            allRichMenus = menuRes.richmenus;
            renderRichMenuSelect();
        }

        if (!rulesRes.error && rulesRes.success) {
            // 舊格式 {tag, richMenuId}（LM-4R 前）已廢除，不顯示
            currentRules = (rulesRes.rules || []).filter(r => r && r.match);
            renderRuleList();
        }

    } catch (error) {
        console.error('載入資料失敗:', error);
        toast.error('載入資料失敗，請檢查網路連線');
    }
}

/**
 * 渲染標籤下拉選單
 */
function renderTagSelect() {
    const select = document.getElementById('tagSelect');
    if (!select) return;
    select.innerHTML = '<option value="">請選擇標籤...</option>'; // safe: static placeholder option
    allTags.forEach(tag => {
        const option = document.createElement('option');
        option.value = tag.name;
        option.textContent = `${tag.name} (${tag.total || 0})`;
        select.appendChild(option);
    });
}

/**
 * 渲染圖文選單下拉選單
 */
function renderRichMenuSelect() {
    const select = document.getElementById('richmenuSelect');
    if (!select) return;
    select.innerHTML = '<option value="">請選擇對應選單...</option>'; // safe: static placeholder option
    allRichMenus.forEach(menu => {
        const option = document.createElement('option');
        option.value = menu.richMenuId;
        option.textContent = menu.name + (menu.richMenuAliasId ? ` (${menu.richMenuAliasId})` : '');
        select.appendChild(option);
    });
}

/**
 * 初始化事件監聽
 */
function initEventListeners() {
    // 條件類型切換
    document.getElementById('matchTypeSelect')?.addEventListener('change', (e) => {
        const isSegment = e.target.value === 'segment';
        document.getElementById('tagGroup').style.display = isSegment ? 'none' : '';
        document.getElementById('segmentGroup').style.display = isSegment ? '' : 'none';
    });

    // 新增規則
    document.getElementById('addRuleBtn')?.addEventListener('click', () => {
        const type = document.getElementById('matchTypeSelect').value;
        const richMenuId = document.getElementById('richmenuSelect').value;
        const priority = parseInt(document.getElementById('priorityInput').value, 10);

        let match;
        if (type === 'segment') {
            const segment = document.getElementById('segmentInput').value.trim();
            if (!SEGMENT_RE.test(segment)) {
                toast.warning('分眾格式須為 product_key:分眾，例如 ip:vip（小寫英數）');
                return;
            }
            match = { segment };
        } else {
            const tag = document.getElementById('tagSelect').value;
            if (!tag) {
                toast.warning('請選擇標籤');
                return;
            }
            match = { tag };
        }
        if (!richMenuId) {
            toast.warning('請選擇對應選單');
            return;
        }
        if (!Number.isInteger(priority) || priority < 1) {
            toast.warning('優先級須為 1 以上的整數');
            return;
        }
        if (currentRules.some(r => matchKey(r.match) === matchKey(match))) {
            toast.warning('這個條件已經有規則了');
            return;
        }

        currentRules.push({ match, richMenuId, priority });
        currentRules.sort((a, b) => a.priority - b.priority); // 自動排序
        renderRuleList();

        // 重置輸入
        document.getElementById('tagSelect').value = '';
        document.getElementById('segmentInput').value = '';
        document.getElementById('richmenuSelect').value = '';
    });

    // 儲存所有規則
    document.getElementById('saveRulesBtn')?.addEventListener('click', async () => {
        try {
            const res = await api.post('/richmenu/segmented/save', { rules: currentRules });
            if (res.success) {
                toast.success('儲存成功！規則已即時生效。');
            } else {
                toast.error('儲存失敗: ' + (res.error || '未知錯誤'));
            }
        } catch (error) {
            toast.error('系統錯誤，請稍後再試');
        }
    });

    // 「同步所有用戶」按鈕
    document.getElementById('syncAllBtn')?.addEventListener('click', () => {
        toast.info('尚未提供批次同步：規則會在好友的標籤或分眾變更、加好友時重新計算。');
    });
}

/**
 * 渲染規則列表
 */
function renderRuleList() {
    const container = document.getElementById('ruleList');
    if (!container) return;

    if (currentRules.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'list-group-item text-center text-muted py-4';
        const icon = document.createElement('i');
        icon.className = 'bi bi-layers fs-3 d-block mb-2';
        empty.append(icon, '尚未建立分眾規則，點擊上方按鈕開始新增。');
        container.replaceChildren(empty);
        return;
    }

    const rows = currentRules.map((rule, index) => {
        const menu = allRichMenus.find(m => m.richMenuId === rule.richMenuId);
        const isSegment = rule.match.segment !== undefined;

        const item = document.createElement('div');
        item.className = 'list-group-item d-flex align-items-center gap-3';

        const priority = document.createElement('span');
        priority.className = 'badge rounded-pill text-bg-secondary flex-shrink-0';
        priority.title = '優先級';
        priority.textContent = `#${rule.priority}`;

        const body = document.createElement('div');
        body.className = 'flex-grow-1';
        body.style.minWidth = '0';

        const cond = document.createElement('div');
        cond.className = 'small';
        const condLabel = document.createElement('span');
        condLabel.className = 'text-muted me-1';
        condLabel.textContent = isSegment ? '產品分眾' : '會員標籤';
        const condValue = document.createElement('span');
        condValue.className = isSegment ? 'badge text-bg-info' : 'badge text-bg-light border';
        condValue.textContent = isSegment ? rule.match.segment : rule.match.tag;
        cond.append(condLabel, condValue);

        const target = document.createElement('div');
        target.className = 'small text-break';
        const arrow = document.createElement('span');
        arrow.className = 'text-muted me-1';
        arrow.textContent = '→ 顯示選單';
        const menuName = document.createElement('span');
        if (menu) {
            menuName.className = 'fw-semibold';
            menuName.textContent = menu.name;
        } else {
            menuName.className = 'text-danger';
            menuName.textContent = '找不到這個選單（已刪除或屬於別的官方帳號），請刪除這條規則';
        }
        target.append(arrow, menuName);
        body.append(cond, target);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-sm btn-outline-danger flex-shrink-0';
        delBtn.title = '移除規則';
        delBtn.setAttribute('aria-label', '移除規則');
        const trash = document.createElement('i');
        trash.className = 'bi bi-trash';
        delBtn.appendChild(trash);
        delBtn.onclick = () => window.deleteRule(index);

        item.append(priority, body, delBtn);
        return item;
    });
    container.replaceChildren(...rows);
}

/**
 * 刪除規則 (全域函數給 HTML 調用)
 */
window.deleteRule = async (index) => {
    const confirmed = await confirmDanger('確定要移除此規則嗎？（記得按「儲存所有規則」才會生效）', '移除規則');
    if (confirmed) {
        currentRules.splice(index, 1);
        renderRuleList();
    }
};
