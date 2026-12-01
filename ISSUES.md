# Project Issues Tracker

**審查日期**: 2026-06-07  
**審查範圍**: 全 codebase（frontend + worker_src）  
**狀態凡例**: 🔴 待處理 | 🟡 進行中 | ✅ 已完成

---

## 目錄

1. [資安問題（Security）](#security)
2. [Bug](#bugs)
3. [待開發功能](#features)（含 FEAT-009 成員權限、FEAT-010 危險操作再驗證、FEAT-011 等待動畫）
4. [人多時才會發生的問題（Scaling）](#scaling)
5. [技術債（Tech Debt）](#tech-debt)

---

## Security

### SEC-001 — [CRITICAL] 邀請接受 API 未驗證 userId 身份

**狀態**: ✅ 已完成 — `handleAcceptInvite` 改為接受 router 傳入的已驗證 `userId`（第三參數），body 的 `userId` 欄位被完全忽略；`/team/invite/accept` 納入 `requiresAuth`，`/team/invite/preview` 保持公開  
**檔案**: [`worker_src/handler/team.js:204`](worker_src/handler/team.js)  
**嚴重度**: Critical — 可偽造任意用戶身份加入團隊

**問題描述**  
`handleAcceptInvite` 從 request body 直接讀取 `userId`，完全沒有透過 LIFF token 驗證。任何拿到合法 invite token 的人都能傳入任意 userId，把任何帳號加入團隊。

```js
// 現況 — 危險
export async function handleAcceptInvite(request, env) {
    const { token, userId, displayName, pictureUrl } = await request.json();
    // userId 沒有驗證，攻擊者可偽造任意 LINE userId
```

**修法**  
邀請接受流程應改為：
1. 前端呼叫時帶 `Authorization: Bearer <LIFF token>`
2. Worker 透過 LINE API 驗證 token 取得真實 userId
3. 忽略 body 裡的 userId 欄位

---

### SEC-002 — [CRITICAL] LIFF 模式下 X-User-Id Header 可繞過認證

**狀態**: ✅ 已完成 — `authMode === "liff"` 分支中的 `X-User-Id` 回退完全移除，無 Bearer token 時直接回傳 `authenticated: false`  
**檔案**: [`worker_src/middleware/auth.js:71`](worker_src/middleware/auth.js)  
**嚴重度**: Critical — 任何人可偽裝成任意用戶呼叫所有 API

**問題描述**  
生產模式 (`AUTH_MODE=liff`) 下，仍接受 `X-User-Id` header 作為回退認證，僅印 warning 但直接通過：

```js
if (authMode === "liff") {
    const userId = request.headers.get("X-User-Id");
    if (userId) {
        console.warn(...); // 只是警告，仍然通過！
        return { authenticated: true, userId }; // ← Auth Bypass
    }
}
```

**修法**  
生產環境移除 X-User-Id 回退分支，必須要有合法 LIFF token：

```js
if (authMode === "liff") {
    return { authenticated: false, error: "Authorization header required" };
}
```

---

### SEC-003 — [HIGH] Webhook 簽章驗證可被跳過

**狀態**: ✅ 已完成 (`worker_src/handler/webhook.js`)  
**檔案**: [`worker_src/handler/webhook.js:37`](worker_src/handler/webhook.js)  
**嚴重度**: High — 缺少 secret 時任何人可偽造 LINE webhook

**問題描述**  
`LINE_CHANNEL_SECRET` 未設定時，簽章驗證完全跳過，不回傳錯誤：

```js
if (channelSecret) {
    const isValid = await verifySignature(request, bodyText, channelSecret);
    if (!isValid) return new Response('Unauthorized', { status: 401 });
} else {
    logger.warn('CONFIG', '缺少 LINE_CHANNEL_SECRET，跳過簽章驗證');
    // ← 照常繼續處理，沒有任何阻擋
}
```

**修法**  
`channelSecret` 不存在時應直接拒絕請求：

```js
if (!channelSecret) {
    logger.error('CONFIG', '未設定 LINE_CHANNEL_SECRET，拒絕所有 webhook 請求');
    return new Response('Service Misconfigured', { status: 500 });
}
const isValid = await verifySignature(request, bodyText, channelSecret);
if (!isValid) return new Response('Unauthorized', { status: 401 });
```

---

### SEC-004 — [HIGH] 67 處 innerHTML 直接賦值（未過 DOMPurify）

**狀態**: ✅ 已完成（2026-06-07）  
**偵測指令**: `grep -rn "\.innerHTML\s*=" js/ | grep -v "setInnerHTML"`  
**嚴重度**: High — 若有任一處使用到用戶輸入，即可 XSS

**修復摘要**  
原始 67 處 `innerHTML` 直接賦值，審查後分類如下：

- **UNSAFE → 已修復（共 20 處）**：改用 `setInnerHTML()` 或 DOM API（`textContent`、`createElement`）
  - `js/member_builder.js` — 會員表格渲染（`m.name`、`m.email`、`m.tags` 等 API 資料）→ 改用 DOM API
  - `js/quick_reply_builder.js` — QR 列表與預覽（`item.name`、`action.label` 等）→ 改用 DOM API；新增 `setInnerHTML` import
  - `js/message_push.js` — 會員列表、標籤篩選、訊息預覽、發送日誌（含 memberName、err.message）→ 改用 DOM API + appendLog helper；新增 `setInnerHTML` import
  - `js/dashboard.js` — 訊息統計詳情（`msgData.reply`、`paid`）→ 改用 `textContent`；新增 `setInnerHTML` import
  - `js/tier_settings.js` — 等級規則表格、統計卡片（`tier.name`、`menu.name` 等）→ 改用 DOM API；新增 `setInnerHTML` import
  - `js/richmenu_segmented.js` — 分眾規則列表（`rule.tag`、`menuName`）→ 改用 DOM API；新增 `setInnerHTML` import
  - `js/flow_designer.js` — 節點渲染（`node.data.*`）、debug modal（API 資料）、confirm modal（含 `<br>`）、flex 渲染錯誤（`error.message`）、搜尋結果（`n.data.label`）→ 改用 `setInnerHTML()` 或 DOM API；新增 `setInnerHTML` import
  - `js/flow_node_adapter.js` — API 編輯器（`node.data.url`、`node.data.headers` 等）→ 改用 DOM API；條件值（`cond.value`）→ 改用 DOM API
- **SAFE-STATIC / SAFE-COMPUTED（47 處）**：已驗證無用戶資料，加上 `// safe:` 標注留原樣

---

### SEC-005 — [MEDIUM] CORS 全開 `Access-Control-Allow-Origin: *`

**狀態**: ✅ 已完成 — `getCorsHeaders(request, env)` 新增 origin 反射邏輯，讀取逗號分隔的 `ALLOWED_ORIGIN` 環境變數做白名單；未設定時回退 `*`（開發環境相容）；OPTIONS preflight 及 auth-401 回應均已套用  
**檔案**: [`worker_src/index.js:42`](worker_src/index.js), [`worker_src/lib/utils.js:25`](worker_src/lib/utils.js)  
**嚴重度**: Medium

**問題描述**  
所有 API 回應（包含寫入操作）都帶 wildcard CORS，允許任意第三方網站呼叫你的 API。

**修法**  
限定 origin 白名單：

```js
const ALLOWED_ORIGINS = [
    "https://your-production-domain.workers.dev",
    "https://liff.line.me",
];
const origin = request.headers.get("Origin");
const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];

// 回應時使用
"Access-Control-Allow-Origin": allowOrigin,
```

---

### SEC-006 — [MEDIUM] Rate Limiter 在多 Isolate 環境無效

**狀態**: ✅ 已修復 — 改用 KV fixed-window 分散式計數器，移除 in-memory Map，所有 isolate 共享同一計數。  
**檔案**: [`worker_src/middleware/rate_limiter.js`](worker_src/middleware/rate_limiter.js)  
**嚴重度**: Medium — 實際限制遠低於設定值

**問題描述**  
Rate limiter 使用 in-memory `Map`，每個 Cloudflare Worker isolate 獨立計數。同一 userId 的請求分散到多個 isolate 時，每個 isolate 的計數各自從 0 開始，實際有效限制 = 設定值 / isolate 數量。

**修法**  
改用 Cloudflare Durable Objects 或 KV 做分散式計數：

```js
// 使用 KV 做簡易分散式 rate limit
const kvKey = `rl_${userId}_${Math.floor(Date.now() / (windowSec * 1000))}`;
const count = parseInt(await env.KV_LINE_STORAGE.get(kvKey) || "0") + 1;
await env.KV_LINE_STORAGE.put(kvKey, String(count), { expirationTtl: windowSec * 2 });
if (count > limit) { /* 拒絕 */ }
```

---

### SEC-007 — [LOW] 敏感設定值暴露在版控

**狀態**: 🔴 待處理  
**檔案**: [`wrangler.jsonc:4`](wrangler.jsonc)  
**嚴重度**: Low

**問題描述**  
LIFF_ID (`1653928585-8Kkz0jnz`) 和 KV namespace ID 硬編碼在版控中。

**修法**  
- LIFF_ID 透過 `wrangler secret put LIFF_ID` 設定（已有類似 MIGRATION_SECRET 的做法）
- 或至少加入 `.gitignore` 的 secrets 範本說明

---

### SEC-008 — [MEDIUM] 圖片上傳端點沒有認證，任何人都能寫進 WordPress 媒體庫

**狀態**: 🔴 待處理（要修的程式不在這個 repo）
**檔案**: [`helper/message.helper.js:251`](helper/message.helper.js)（呼叫端）、`uploadimage2wordpress` worker（另一個 repo）
**嚴重度**: Medium

**問題描述**
Flex 編輯器與 Imagemap 編輯器的「上傳圖片」不經過 LM 自己的 worker，而是把 base64 直接 POST 到
`https://uploadimage2wordpress.hotichen.workers.dev/`，由那支 worker 寫進 `imhoti.tw` 的 WordPress 媒體庫；
回傳的網址直接存進訊息 JSON，LINE 之後也是去那個網址抓圖。

這個呼叫**刻意不帶任何認證**（程式碼裡的註解就寫著 "This API is external and doesn't use the standard
apiClient headers/base_url"），也沒有來源限制。知道那個網址的人不必登入 LM 後台，就能往媒體庫上傳檔案 ——
塞爆空間、放惡意內容，或是拿它當免費圖床。

**連帶的脆弱點**
圖片的真實位置在 WordPress，不在 KV／R2 也不在 LINE。那邊的檔案被刪或換網址，**已經發出去的 LINE 訊息就會破圖**。
另外 LINE 的 imagemap 要求 `baseUrl/<尺寸>` 這種網址，WordPress 給不了，所以 [`worker_src/lib/line_client.js:84`](worker_src/lib/line_client.js)
又繞過**第二支**外部 worker（`pinti-line-imagemap-url-redirect`）。等於圖片這件事現在靠兩支 repo 外的 worker 撐著。

**修法**
- 在 `uploadimage2wordpress` worker 加共用密鑰（LM 這邊改成帶 header 呼叫），或限制 `Origin` 只收 `imhoti.tw`
- 順手加大小與 MIME 檢查、每日上傳上限
- 要修的程式在另一個 repo，LM 這邊只有呼叫端要跟著改

---

## Bugs

### BUG-001 — 登出後 localStorage 未清除（userId 殘留）

**狀態**: ✅ 已完成 (`helper/state.js` + `js/main.js`)  
**檔案**: [`js/main.js:108`](js/main.js) + [`helper/state.js:14`](helper/state.js)

**問題描述**  
登出時呼叫 `setUserId(null)`，但 `setUserId` 對 null/非字串 early return，localStorage 從未清除。重整頁面後舊 userId 仍在，實際上沒有真正登出。

```js
// helper/state.js
export function setUserId(id) {
    if (!id || typeof id !== 'string') {
        console.warn('...invalid...');
        return; // ← 沒有清除 localStorage
    }
    localStorage.setItem('linebot_userId', id);
}

// js/main.js 登出時
setUserId(null); // ← null 觸發 early return，localStorage 不動
```

**修法**  
在登出流程明確清除 localStorage：

```js
// 登出 handler 裡加這幾行
localStorage.removeItem('linebot_userId');
localStorage.removeItem('flow_designer_bot');
state.userId = null;
```

---

### BUG-002 — `initializeBotSelector` 重複呼叫堆疊 event listener

**狀態**: ✅ 已完成 (`js/main.js` — AbortController)  
**檔案**: [`js/main.js:69`](js/main.js)

**問題描述**  
每次切換頁面呼叫 `initializeBotSelector` 時，都在 `#bot-select-global` 上新增一個 `change` event listener，沒有先移除舊的。切換 10 次頁面後，change 事件會觸發 10 次。

**修法**  
使用 `{ once: false }` + 先移除舊的，或用 clone：

```js
// 方法一：用 AbortController 移除
const controller = new AbortController();
botSelect.addEventListener('change', handler, { signal: controller.signal });
// 下次呼叫前 controller.abort() 清除

// 方法二：換用 clone 清除所有 listener
const newSelect = botSelect.cloneNode(true);
botSelect.parentNode.replaceChild(newSelect, botSelect);
```

---

### BUG-003 — `loadPage` 不檢查 HTTP status

**狀態**: ✅ 已完成 (`js/main.js`)  
**檔案**: [`js/main.js:38`](js/main.js)

**問題描述**  
fetch HTML 後直接注入，不管 response 是否成功。404 或 500 的錯誤 HTML 會被當作頁面內容顯示。

```js
const res = await fetch(`./pages/${pageName}.html?cb=${Date.now()}`);
setInnerHTML(content, await res.text()); // ← 沒有 if (!res.ok) throw ...
```

**修法**  

```js
const res = await fetch(`./pages/${pageName}.html?cb=${Date.now()}`);
if (!res.ok) throw new Error(`頁面載入失敗 (${res.status}): ${pageName}`);
setInnerHTML(content, await res.text());
```

---

### BUG-004 — Flow 列表 index 累積孤兒 ID

**狀態**: ✅ 已完成 (`worker_src/handler/flow.js`)  
**檔案**: [`worker_src/handler/flow.js`](worker_src/handler/flow.js)

**問題描述**  
刪除 flow 時若 KV 操作部分失敗（網路中斷等），list index 裡的 flowId 會殘留。長期下來 `handleListFlows` 每次都要 fetch N 個找不到的 KV key，影響效能與回應速度。

**修法**  
`handleDeleteFlow` 刪除後同步更新 list index；`handleListFlows` filter 掉 null 後，把清理後的 list 寫回 KV：

```js
// handleListFlows 末尾加
const validIds = flows.filter(Boolean).map(f => f.id);
if (validIds.length !== ids.length) {
    await env.KV_LINE_STORAGE.put(listKey(userId, botId), JSON.stringify(validIds));
}
```

### BUG-005 — CI 偶發失敗的那一個測試找到了（限流的時間窗邊界）

**狀態**: 🟡 已定位，未修（2026-11-29）
**檔案**: [`tests/unit/test_bridge_segments.mjs:219`](tests/unit/test_bridge_segments.mjs)、[`worker_src/middleware/rate_limiter.js:57`](worker_src/middleware/rate_limiter.js)

**問題描述**
`ops-checklist-ip.md` 記了「CI 偶發 1 個測試失敗，重跑變綠，沒查出是哪一個」。2026-11-29 在本機重現到一次：
`限流：每條連結每分鐘 60 次，第 61 次 → 429` 這條拿到 **204**（成功）而不是 429。

原因是限流用的是對齊時鐘的 fixed window：`windowIndex = Math.floor(now / (windowSec * 1000))`。
測試連打 61 次，**只要第 61 次剛好跨過整分鐘**，計數就歸零，於是放行。跑得快所以機率低，但不是零 ——
正好就是「偶發、重跑變綠」的樣子。

**順帶的真實影響**
同一個性質在線上也成立：**貼著整分鐘邊界可以在很短的時間內送出 2 倍的量**（上一窗尾巴 60 次 + 下一窗開頭 60 次）。

**另一個也是偶發的**
`tests/unit/test_bridge_counters_db.mjs` 的 `claimFlag：沒有或已過期才搶到；並行 10 個只有 1 個贏`
在 2026-11-29 的一次全跑裡也紅過一次，單獨重跑三次都綠。那條靠真的 D1（Miniflare）比時間，
同樣是時間敏感的測試。所以「偶發紅燈」至少有兩個來源，不是同一條。

**兩種修法（擇一，要先決定）**
- 邊界也看前一窗的計數（真正修掉 2 倍突發），代價是每次請求多一次 KV 讀 —— 與 SCALE-001 的 KV 額度衝突，要先算。
- 只讓測試不受時鐘影響：`checkBucket` 收一個可注入的 `now`，測試固定時間。線上行為不變，2 倍突發仍在。

---

## Scaling

人少時沒感覺、人多（使用者或 LINE 好友變多）才會出問題的項目。現在都**不用處理**，只要記得在下列「什麼時候要處理」的情況出現時回來看。

### SCALE-001 — 登入驗證快取會用掉 KV 寫入額度

**狀態**: 🔴 待觀察（2026-11-29 隨 Antigravity 的 `feat(worker,security)` commit 加入）
**檔案**: [`worker_src/middleware/auth.js`](worker_src/middleware/auth.js)（`verifyLiffToken`、`auth_cache:` 開頭的 KV key）

**白話說明**
以前後台每個請求都要問 LINE「這個登入是真的嗎？」，現在問過一次會在 KV 記 5 分鐘，期間直接放行。比喻：警衛第一次打電話跟總公司確認門禁卡，之後 5 分鐘內同一張卡不再打電話。

**人多時的問題**
- 每位**正在使用後台**的人，大約每 5 分鐘寫一次 KV（一小時約 12 次）。
- Cloudflare **免費方案 KV 每天只能寫 1000 次**（付費方案額度大很多，以 Cloudflare 現行方案為準）。寫入額度是整個帳號共用的，會員資料、標籤等其他功能也在用。
- 粗估：幾個人每天用一兩小時 → 每天幾十到一兩百次，沒問題。十個人以上整天開著後台 → 可能吃掉幾百次，加上其他功能的寫入就可能超過。
- 超過額度時，**寫入會失敗**：快取寫不進去只會變慢（程式已處理，不影響登入），但同一個帳號的其他 KV 寫入（存會員、存標籤、存設定）也會一起失敗，這才是真正的問題。

**另一個代價（安全）**
登入在 LINE 那邊被作廢（登出、手機遺失被撤銷）後，最多還能用 5 分鐘。把人**移出團隊是即時生效**的（權限每次都重新檢查），所以影響很小。

**什麼時候要處理**
- Cloudflare 後台 KV 用量接近每日上限，或出現寫入失敗的錯誤。
- 後台使用者超過 10 人，而且還在免費方案。

**可以怎麼處理（擇一）**
1. 升級 Cloudflare Workers 付費方案（最簡單）。
2. 把快取時間從 5 分鐘拉長（例如 15 分鐘）→ 寫入少三分之二，但作廢後可用的時間也變長。常數在 `auth.js` 的 `AUTH_CACHE_MAX_TTL_SEC`。
3. 改用 Cloudflare Cache API 存驗證結果（不算 KV 寫入）。

---

### SCALE-002 — 會員越多，部分頁面讀 KV 的次數越多

**狀態**: 🔴 待觀察
**檔案**: [`worker_src/handler/member.js`](worker_src/handler/member.js)（`/member/list-full`）、[`worker_src/lib/tier_system.js`](worker_src/lib/tier_system.js)（`getTierStatistics`）

**白話說明**
主控台、訊息發送頁、等級統計會「把每一位會員的資料都讀一次」。會員（加過 OA 的 LINE 好友）100 人就讀 100 次，5000 人就讀 5000 次。2026-11 的修改已經改成 50 筆一批同時讀，比較快，但**次數沒有變少**。

**人多時的問題**
- 頁面變慢（會員上千人時明顯）。
- Cloudflare 單次請求有子請求數與 CPU 時間上限，會員太多時可能直接失敗；免費方案 KV 每天讀取也有上限（以 Cloudflare 現行方案為準）。

**什麼時候要處理**
- 單一 OA 的好友超過約 1000 人，或主控台／訊息發送頁開始明顯變慢、偶爾載入失敗。

**可以怎麼處理**
- 維護一份「統計摘要」（各等級人數、總人數），會員變動時順手更新，頁面只讀摘要。
- 會員清單改成分頁載入，不要一次全抓。

---

## Features

### FEAT-001 — Flow 版本歷史 UI

**狀態**: 🔴 待開發  
**優先度**: 高  
**背景**: Backend 已有版本儲存邏輯（KV key `flow_version_*`，TTL 30 天），但完全沒有前端介面。

**期望功能**  
- 在 Flow Designer 右上角加「版本歷史」按鈕
- 顯示過去 30 天的版本列表（時間 + 節點數）
- 點擊可預覽或還原

---

### FEAT-002 — Webhook 事件 Log

**狀態**: 🔴 待開發  
**優先度**: 高  
**背景**: 現在用戶完全看不到 LINE 發來了哪些 webhook、哪個 flow 被觸發、回覆了什麼。Debug 時需要完全依賴 Cloudflare Dashboard。

**期望功能**  
- 在 Dashboard 加「事件記錄」頁籤
- 顯示最近 N 筆 webhook 事件（類型、觸發時間、處理結果）
- 可以展開看詳細 payload

---

### FEAT-003 — Flow 執行引擎

**狀態**: 🔴 待確認  
**優先度**: 高  
**背景**: Flow Designer 的視覺化設計非常完整，但 webhook handler 目前路由到 `EventHandler`（`lib/event_handler.js`），需確認是否有實際讀取 flow 定義執行的邏輯。若無，Flow Designer 目前只是設計工具，沒有和 bot 行為連動。

**期望功能**  
- Webhook 收到事件 → 查找對應 bot 的 flow 定義 → 按 flow 節點執行

---

### FEAT-004 — 排程廣播訊息

**狀態**: 🔴 待開發  
**優先度**: 中  
**背景**: Message Push 頁面只能立即發送，無法設定未來時間點發送。

**期望功能**  
- 廣播時可選「立即」或「排程」
- 排程使用 Cloudflare Queues 或 Cron Triggers 實作

---

### FEAT-005 — Flow 匯出 / 匯入

**狀態**: 🔴 待開發  
**優先度**: 中  

**期望功能**  
- Flow Designer 加「匯出 JSON」按鈕，下載完整 flow 定義
- 支援從 JSON 檔案匯入 flow（覆蓋或新建）
- 方便帳號間複製、版本備份

---

### FEAT-006 — 操作稽核日誌

**狀態**: 🔴 待開發  
**優先度**: 中  

**期望功能**  
- 記錄關鍵操作：成員新增/移除、Token 變更、Flow 刪除、廣播發送
- 顯示操作者、時間、詳情
- 僅 owner 可查看

---

### FEAT-007 — 推播訊息成效追蹤

**狀態**: 🔴 待開發  
**優先度**: 低  

**期望功能**  
- 廣播後顯示送達人數
- 搭配 LINE Insight API 顯示開啟率（若 API 支援）

---

### FEAT-008 — A/B 測試訊息

**狀態**: 🔴 待開發  
**優先度**: 低  

**期望功能**  
- 同一個關鍵字/flow 節點可設定多個回覆版本
- 按比例隨機分流
- 比較各版本點擊/互動率

---

### FEAT-009 — 團隊成員權限設定（每位成員各自勾選權限）

**狀態**: 🔴 待處理（Tim 2026-11-29：寫成工單，先不做）
**風險**: 高（授權）。依 `CLAUDE.md`：先進 plan mode、測試先行、授權一律走 `withPermission`。

**為什麼**
2026-11-29 合併的 Antigravity commit（`feat(worker,security)`）讓受邀成員可以使用 OA 擁有者的 LINE token（`worker_src/lib/token_store.js` 的 `getSharedBotAccessToken`）。目前角色只有 `owner`／`member`，而且只有團隊管理（邀請、移除成員）與刪除會員有檢查角色；Rich Menu、推播、關鍵字、Flex、Imagemap 等 handler **都沒有檢查角色**，所以成員能做擁有者能做的大部分事，包含發推播（花 LINE 額度）。在這張工單完成前，**只邀請完全信任的人當成員**。

**要做的**
- 每位成員一組權限（存在 `bot:{botId}:permissions` 的成員項目，欄位只增不改；舊資料沒有權限欄位時，`member` 的預設權限要 Tim 決定，建議預設「檢視＋編輯內容」，不含發送）：

| 權限 | 可以做的事 |
|---|---|
| `view` | 只能看 |
| `content` | Rich Menu、關鍵字、Flex、Imagemap、歡迎訊息、對話流程 |
| `send` | 推播、群發（花額度） |
| `members` | 會員資料、標籤、等級 |
| `team` | 邀請、移除成員（只有 owner，不可授予） |

- `withPermission(handler, { perm: 'send' })` 之類的檢查，套到**每一個**會改資料或發送的路由；新增測試逐一走過每個路由（沒有權限 → 403、有權限 → 通過），避免漏掉。
- 團隊管理頁：成員列表旁可勾選權限（純 DOM，不可新增裸 `innerHTML`）。
- `getCurrentAccessToken` 共用擁有者 token 的行為保留，但由上面的路由檢查擋住沒有權限的操作。

**驗收**
- 只有 `view` 的成員按任何「儲存／發送／刪除」都被拒絕，畫面顯示「沒有權限」。
- 有 `content` 沒有 `send` 的成員可以改 Rich Menu，但不能推播。
- 擁有者不受影響。

---

### FEAT-010 — 危險操作前再驗證一次（生物辨識／passkey）

**狀態**: 🔴 待處理（Tim 2026-11-29：寫成工單，先不做；建議在 FEAT-009 之後、多人協作開始時再做）
**風險**: 高（認證）。先進 plan mode。

**為什麼**
後台用 LINE 登入（LIFF），沒有密碼。手機 LINE 可以自己開「密碼鎖定」（Face ID／指紋），但打開 LINE 之後所有操作都不再驗證。多人協作後，希望「會花錢或刪不回來的操作」前再確認一次是本人。

**要做的**
- 用 WebAuthn（passkey）：使用者在後台登記一次手機的 Face ID／指紋（`navigator.credentials.create`），之後執行危險操作前呼叫 `navigator.credentials.get` 驗證。
- 後端：登記與驗證的 challenge 一次性、短效（例如 2 分鐘）；驗證成功後發一個只對「這一個操作」有效的短效憑證，危險路由檢查這個憑證。
- 套用範圍（建議）：推播與群發、刪除 Rich Menu／關鍵字／會員、移除團隊成員、輪替或刪除 OA token。
- 沒登記 passkey 的人：第一次執行危險操作時引導登記；LINE 內建瀏覽器若不支援 WebAuthn，改開外部瀏覽器或退回「再輸入一次確認文字」（實作前要先在 iPhone 與 Android 的 LINE 內建瀏覽器實測支援度）。

**驗收**
- 沒通過驗證時，危險路由一律拒絕（伺服器端檢查，不能只靠前端）。
- 一次驗證只能用在一個操作，不能重放。
- iPhone 與 Android 的 LINE 內建瀏覽器實測可用（或有明確的退回方式）。

---

### FEAT-011 — 等產品回覆時顯示「…」載入動畫

**狀態**: 🔴 待處理（Tim 2026-11-29 提出；寫成工單）
**風險**: 中（動到 Bridge 轉發路徑；LINE userId 不可進 Bridge）

**為什麼**
客人按 `px:ip:*`（工作室方案、查詢進度）時，LM 要把事件轉給 IP 等它回覆（最多約 2.5 秒，逾時才回備援訊息）。這段時間聊天室沒有任何反應，客人可能以為沒按到、再按一次。LINE 有官方的「…」載入動畫可以填這段空白。

**LINE 的規則**
- API：`POST https://api.line.me/v2/bot/chat/loading/start`，body `{ chatId: <客人 userId>, loadingSeconds: 5–60（5 的倍數）}`。
- 只能用在一對一聊天室（群組、多人聊天室不行）；OA 送出下一則訊息時動畫自動消失；不算訊息額度。

**要做的**
- 只在「真的要轉給產品」時才開動畫：通過資格、去重、限流之後，送出請求之前。不轉發的情況（沒連結、被限流、重送）不開，以免動畫轉 5 秒卻沒有回覆。
- userId 不進 Bridge：由 `event_handler` 傳一個回呼給 `forwardPostback`（例如 `onForwarding()`），回呼裡才用 userId 呼叫 LINE；Bridge 只負責「何時呼叫」。
- 與轉發並行、不等待結果（用 `ctx.waitUntil`）；動畫 API 失敗只記 log，不影響回覆。
- `loadingSeconds` 用 5（轉發上限約 2.5 秒，加備援仍在 5 秒內）。
- `lm:reply`／`lm:flex`／關鍵字回覆是讀 KV、很快，不需要動畫。

**之後可延伸**（另開工單）
- IP 自己需要較久的處理（例如產生下載連結）時，經 Bridge 請 LM 開動畫：要新增契約端點（只增不改）。

**驗收**
- 轉給 IP 的按鈕：手機上先看到「…」，IP 回覆後動畫消失、出現回覆。
- 群組裡按、沒有連結的產品、被限流、LINE 重送同一事件：都不呼叫動畫 API。
- 測試確認 userId 不出現在 Bridge 的稽核與 log（`test_import_boundary`、`test_bridge_db_boundary` 仍綠）。

---

### FEAT-012 — 圖片搬到 LM 自己的 R2（收掉兩支 repo 外的 worker）

**狀態**: 🔴 待處理（Tim 2026-11-29 決定要做）
**風險**: 中（動到已經發出去的訊息所依賴的圖片網址；上傳要鑑權）
**相關**: SEC-008（上傳端點沒有認證）

**為什麼**
LINE 的素材是管道側的東西，本來就該住在 LM。現在圖片這件事靠兩支不在這個 repo 的 worker 撐著：
`uploadimage2wordpress`（寫進 `imhoti.tw` 的 WordPress 媒體庫）、`pinti-line-imagemap-url-redirect`
（湊出 imagemap 要的 `baseUrl/<尺寸>` 網址，見 [`worker_src/lib/line_client.js:84`](worker_src/lib/line_client.js)）。
後者的存在就是癥狀：WordPress 給不了 LINE 要的那種網址。換成 R2 之後上傳可以吃現有的 `withAuth`、
網址永遠不會變（WordPress 改版或刪檔不再讓已發出的訊息破圖）、尺寸尾碼在 worker 裡處理，
而且 R2 沒有流量出口費 —— 圖片正是會被 LINE 大量重複抓的東西。

**要做的**
- `wrangler.jsonc` 加 R2 binding，dev 與 prod 各一個 bucket（比照 D1 的作法，`test_wrangler_config` 要擋住兩邊指同一個）。
- 上傳：LM 自己的 handler，走 `withAuth`；限制大小與 MIME（只收 jpeg／png），檔名由伺服器產生（不信任前端），key 帶 botId。
- 公開讀取：一條只收 GET 的路由，回正確的 `Content-Type` 與長快取；**同一支處理 imagemap 的 `<key>/<尺寸>`**，
  讓 `pinti-line-imagemap-url-redirect` 可以退休。
- 前端 `uploadImage`（[`helper/message.helper.js:251`](helper/message.helper.js)）改打自己家，不再直接 POST 外部 worker。
- 舊圖**不搬**：WordPress 上的網址繼續有效，只有新上傳進 R2。真要統一再另開工單寫一次性搬運。

**要 Tim 先做的**
在 Cloudflare 建兩個 R2 bucket（prod／dev），把名字給我填進 `wrangler.jsonc`。

**驗收**
- 後台上傳一張圖 → 網址是 LM 自己的網域 → LINE 收得到圖。
- 未登入打上傳端點 → 401（SEC-008 關掉）。
- imagemap 用新網址送出 → 圖正常顯示，而且 `line_client.js` 不再改寫成那支 redirect worker。
- 既有訊息裡的 WordPress 舊網址照常顯示。

---

## 優先執行順序

```
立即處理（資安）:
  SEC-002 → SEC-001 → SEC-003 → SEC-004

這週內（Bug）:
  BUG-001 → BUG-003 → BUG-002 → BUG-004

下一個 Sprint（架構）:
  SEC-005 → SEC-006

功能開發（依業務優先度排）:
  FEAT-003（確認執行引擎）→ FEAT-002 → FEAT-001 → FEAT-005 → FEAT-004 → FEAT-006

排進來（Tim 2026-11-29）:
  FEAT-012（圖片搬 R2，一併關掉 SEC-008）→ FEAT-011（等產品回覆的「…」動畫）
```

---

## Tech Debt

### DEBT-001 — `content.js` 與 `quota.js` 是 LM 側的東西，住在 `bridge/` 裡

**狀態**: 🟡 已定位，刻意不動（2026-12-01，三次法則）
**檔案**: [`worker_src/bridge/content.js`](worker_src/bridge/content.js)（`buildFlexMessage`）、[`worker_src/bridge/quota.js`](worker_src/bridge/quota.js)、[`eslint.config.js`](eslint.config.js)（`no-restricted-imports` 的 (i-b) 區塊）、[`tests/helpers/import_boundary.mjs`](tests/helpers/import_boundary.mjs)（`LM_SIDE_BRIDGE_ALLOWED`）

**白話說明**
`worker_src/bridge/` 的規矩是「產品整合專用，LM 側不准 import 它」。但 `content.js` 的 Flex 訊息範本和 `quota.js` 的 LINE 月額度對帳其實是 **LM 側的概念** —— 和產品無關，只是當初先在 Bridge 裡用到，就寫在那裡了。

於是每次有「LM 自己的功能要用到這兩個東西」，就得在 `event_handler.js` 的 bridge import 白名單上多開一格。目前開了三格：

| 工單 | 放行的檔 | 為什麼 |
|---|---|---|
| LM-3A | `bridge/binding.js` | webhook 收綁定碼 |
| LM-4B | `bridge/events.js` | `px:` postback 轉發給產品 |
| LM-5C | `bridge/owner_contact.js` | `lm:contact` 通知攝影師（**完全不經產品**，只是要共用 `content.js` 與 `quota.js`） |

前兩個是真的要碰產品，第三個不是 —— 它之所以住在 `bridge/`，純粹因為它要用的工具在那裡。

**為什麼現在不動**
把 `owner_contact.js` 搬到 `lib/` 會變成 `lib/` 反過來 import `bridge/`，那個方向比現在更糟（也會撞到 `test_import_boundary` 規則 (i)）。eslint 那條放行規則把三個檔與各自的工單理由都寫明了，讀得懂、擋得住，夠用。Tim 2026-12-01 看過 diff 後決定維持現狀。

**什麼時候要處理（觸發條件）**
出現**第四個**需要從 `event_handler.js` 碰 `bridge/` 的功能時。那時不要再把 `no-restricted-imports` 放寬一格，而是把 LM 側的東西抽出來：

- `bridge/content.js` 的 `buildFlexMessage`（以及 `checkActionUrl`）→ `lib/line_card.js`
- `bridge/quota.js` → `lib/push_quota.js`

抽出來之後 `bridge/` 用放行清單 import 它們（`BRIDGE_ALLOWED_EXTERNAL` 加兩筆），LM 側直接 import，`owner_contact.js` 就可以搬回 `lib/`，白名單縮回只剩真的要碰產品的 `binding.js` 與 `events.js`。

**判斷依據**：三次法則 —— 兩次是巧合，第三次還能忍（白名單寫得夠清楚），第四次就是模式，該重構了。

