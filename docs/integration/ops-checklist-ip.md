# LM ↔ IP（Image Picker）整合操作表

最後更新：2026-12-01（LM-5C「聯絡攝影師」＋回覆 IP 的三個確認；LM-5D 接收通知的 LINE）。每次動到整合就更新這張表；換 session 先讀它。

**下一個 session 從「交接（2026-11-29 晚）」那一段開始。**
兩邊的分工原則見 `adr-001-lm-product-boundary.md`；LM 這側的設計見 `lm-4-plan.md`。

## 基本資料（非機密）

| 項目 | 值 |
|---|---|
| 產品 | Image Picker（IP），repo `HotiChen/imge_picker`，Worker `imagepicker` |
| product_id / product_key | `prd_cff6b79e5038` / `ip` |
| LM Worker | `pinti-line`（prod）、`pinti-line-dev` |
| 事件網址（LM → IP） | `https://imagepicker.hotichen.workers.dev/api/line/events` |
| 身分導回（LM → IP） | `https://imagepicker.hotichen.workers.dev/api/line/identity` |
| 授權 scopes | `link:manage` `contacts:bind` `messages:send` `segments:write` `events:receive` `identity:read` |
| LIFF（LM 建立） | `https://liff.line.me/1661215693-0Y7057vq`（LINE Login channel `1661215693`） |

密鑰只存在 Worker secret：LM 的 `BRIDGE_ADMIN_SECRET`、`TOKEN_ENCRYPTION_KEY`；IP 的 `LM_PRODUCT_SECRET`、`LM_EVENT_SIGNING_SECRET`（`wrangler secret put` 一定要在對的 repo 目錄下執行，確認輸出的 Worker 名稱）。

## 已完成（含驗證方式）

| 項目 | 哪邊 | 狀態 |
|---|---|---|
| Bridge、事件轉送、分眾、備用訊息、LINE 身分的程式 | LM | 已合併；單元測試 |
| D1 遷移 0001–0007（`bridge-db`，正式） | LM | 2026-11-26 查 `sqlite_master` 與欄位：14 張表、13 個 index、四個 ALTER 欄位都在 |
| 部署 LM（#47 訊息回傳輸入框、#48 imageFile、#49 label 20 字） | LM | 2026-11-26 01:57（+08）已部署；線上 `helper/action_label.js`、`helper/message.helper.js` 的 md5 與本地一致。測試 2094 pass、`eslint worker_src tests` 乾淨、`deploy:check` 15 通過 |
| `WEBHOOK_GLOBAL_SECRET_DISABLED=1` | LM | 已部署 |
| IP 產品登記、六個 scopes、event_url、identity_return_uris、url_domains | LM（營運 PATCH） | PATCH 回應已確認 |
| 事件簽章密鑰（已輪替）放在 IP Worker `imagepicker` | IP | Tim 確認 |
| IP 重新連結（拿到新 scopes） | IP | 後台「已連結的產品」顯示六個權限 |
| 後台「系統整合」頁：備用訊息、LINE 身分 | LM | 手機與桌機看過 |
| 備用訊息 `plans`、`status` | LM | 已設；2026-11-26 Tim 把測試字（`hi`、`hihi`）換成正式文字 |
| LINE 身分（Login channel 1661215693 + LIFF）已啟用 | LM | 後台顯示「已啟用」，手機驗證通過 |
| LIFF → LM 驗證身分 → 導回 IP | LM | 實測：手機停在 IP 的 `/api/line/identity`。這同時驗證了：LINE Login token 可建 LIFF、LIFF 轉送 `p` 參數、ID token 驗證 |
| IP 遷移 `2026-11-25-client-sessions.sql` | IP | 2026-11-26 查：線上 `/api/mine` 回 401（未套用時會是 503），schema probe 過 |
| IP 的 L2 安全審查（第二次、獨立） | IP | 2026-11-26 完成，審 `main` 的 `fad624f`。結論：pilot 範圍（只有 Tim 一位攝影師）**沒有阻擋上線的漏洞**；身分換 ref、session、view 連結、旗標 fail-closed、userId／身分碼／token 不外洩五項都過。報告 `docs/l2-my-photos-security-review.md`，commit `83e551f` 在分支 `review/l2-security`，**還沒 push** |
| `LINE_MY_PHOTOS = "on"` 並部署 | IP | `origin/main` 的 `worker/wrangler.toml:78` 已是 `"on"`（`fad624f`，2026-11-25 Tim）；2026-11-26 查線上 `/api/line/identity` 回 302 → `mine.html#e=expired`（旗標關時會是 `{"error":"Not found"}`），確認已部署 |
| Rich Menu 兩個「訊息回傳」按鈕 `px:ip:plans`、`px:ip:status`，已同步 | LM 後台 | 2026-11-25 夜 Tim 設好並手機實測，IP 有回覆。備用訊息那條路徑沒單獨測（IP 正常回應時不會走到） |
| Rich Menu「我的相片」網址按鈕 `https://liff.line.me/1661215693-0Y7057vq?p=ip` | LM 後台 | 2026-11-25 夜 Tim 設好 |
| 手機實測「我的相片」（已綁定客人） | 手機 | 2026-11-25 夜通過。未綁定客人的畫面（`mine.html#e=bind`）還沒看過 |
| D1 遷移補齊（`bridge-db-dev`，開發） | LM | 2026-11-26 Tim 在 D1 Console 補貼 0003、0004 與 0005 漏掉的 `ALTER TABLE contacts ADD COLUMN segment`；查 `sqlite_master` 得 14 張表（不含 `_cf_KV`、`sqlite_sequence`）、13 個 index，`bind_codes`、`contacts`、`counters`、`flags` 都在，`bind_codes.allow_rebind`、`contacts.segment`、`products.product_key` 三個欄位都在 —— 與正式庫 `bridge-db` 一致 |
| 選單能力目錄（LM-4M：產品預設＋連結動態註冊＋Rich Menu／備用訊息／分眾下拉） | LM | 2026-11-29 合併到 `main`（`b83bffb`，含 Antigravity 的 UI、安全強化、Flow Designer 三個 commit）；測試 2141 pass |
| D1 遷移 0008（`bridge-db` 與 `bridge-db-dev`） | LM | 2026-11-29 Tim 兩邊都套用 |
| 部署 LM `b83bffb` | LM | 2026-11-29 Tim 從本機 `npm run deploy`（Version `7235caf6-4b1e-43ac-b747-1ac853284923`）。**GitHub Actions 自動部署從 #45 起全部失敗**（見「還沒做」#0） |
| `BRIDGE_ADMIN_SECRET` 換新 | LM | 2026-11-29 舊值找不到，Tim 重設（44 字元）。只用於營運登記／PATCH 產品，換掉不影響連結 |
| IP 產品預設 `catalog`（`my_photos`、`plans`、`status`；分眾 `vip`） | LM（營運 PATCH） | 2026-11-29 PATCH 回應含 `catalog`。`my_photos` 沒有 `to`，組出的網址與現有 Rich Menu 按鈕 `…?p=ip` 相同，既有按鈕會被辨認為產品功能 |

## 還沒做（依順序）

| # | 項目 | 哪邊 | 備註 |
|---|---|---|---|
| 0 | **修 GitHub 自動部署**：`CLOUDFLARE_API_TOKEN` 失效（`Authentication error [code: 10000]`，測試與 lint 都過，卡在上傳）。Cloudflare 建新 token（Edit Cloudflare Workers 範本、Zone 含 `imhoti.tw`）→ GitHub repo secret 更新 → Re-run 最新的 Deploy | LM（Tim） | 修好前每次合併 `main` 都要手動 `npm run deploy`，而且要在 `main` 最新版的資料夾執行 |
| 0a | 手機打開 LM 後台 Rich Menu 編輯器，確認區塊動作有「產品功能」下拉、既有三顆按鈕顯示為「🧩 Image Picker：…」；分眾頁可選 `ip:vip` | 手機／LM 後台 | 2026-11-29 目錄剛設好，畫面還沒看過 |
| 0a-1 | 部署 2026-11-29 的分眾規則修正後，到**沒有設定過規則的官方帳號**（例如「熱茶小秘書」）打開分眾圖文選單：若還看到別的帳號的 `ip:vip` 規則（紅字「找不到這個選單」），按垃圾桶刪除再「儲存所有規則」 | LM 後台 | 修正前規則存在 owner 共用的 key，切換帳號會互相看到；修正後各帳號分開，但先前可能已被複製過去 |
| 0b | （選做）IP 呼叫 `PUT /bridge/v1/links/{id}/catalog` 登記每位攝影師的公開方案頁（`plans.html?s=…`，`kind: uri`），並重新 vendor 契約 1.1.0 | IP | 只有 Tim 一位攝影師時，Rich Menu 手動貼網址即可；第二位攝影師加入前再做。**2026-11-29 起這是方案展示的首選路線**（ADR-001 附註 A：方案在 IP 凍結） |
| 0c | **LM-5B 通知攝影師**（`POST /bridge/v1/notify-owner`、scope `owner:notify`）：部署後，IP 要有這個 scope 才能呼叫 —— 營運 `PATCH` 產品 `scopes` 加上 `owner:notify`（只增），**再讓攝影師重新授權一次連結**（既有連結的 scope 在授權當下就固定了）。前提：攝影師本人要先加 OA 為好友並傳過一則訊息，否則回 `OWNER_NOT_REACHABLE`。沒有 D1 遷移 | LM／IP | 2026-11-29 實作完成（尚未部署）。IP 側要在「客人要找你」「選片完成」等事件呼叫它 |
| 0d | **LM-5C「聯絡攝影師」**（`lm:contact`，LM 全權處理、不經 IP、不受 `BRIDGE_ENABLED` 影響、沒有 D1 遷移）：部署後 Tim 要 ①在後台把一顆 Rich Menu 按鈕設成 postback `lm:contact` ②在電腦上登入 `chat.line.biz` 開任一位好友的聊天室，確認網址真的是 `https://chat.line.biz/<botId>/chat/<userId>`、第一段等於 botId（destination）③手機與電腦各按一次通知裡的「開啟聊天」，確認直接停在那位客人的聊天室、並記錄開 App 還是網頁 ④本人先加 OA 好友並傳過一則訊息（否則 `owner_not_reachable`）。設計與完整驗收：`lm-5c-plan.md` | LM／Tim | 2026-12-01 實作完成（尚未部署）。**網址格式與手機行為還沒實機驗證過** |
| 0e | **LM-5D 接收通知的 LINE**（取代 0c／0d 的「本人先加好友並傳過訊息」）：部署後到 LM 後台「系統整合 → 接收通知的 LINE」按「產生設定碼」，用手機 LINE 把 `LMN-…` 傳給 OA，OA 回「已設定完成」後按「重新檢查」顯示「已設定」。再從客人端送一次選片（改選一張），應收到「選片完成」。原因：2026-12-01 實測 `OWNER_NOT_REACHABLE`，LM 後台登入 channel `1653928585` 與 OA 不在同一個 Provider，登入 id 永遠對不上 OA 的 userId | LM／Tim | **2026-12-01 實機通過**：`cf646ad` 合併並由 Tim 本機部署；後台「已設定」、手機收到 OA 回「已設定完成」、客人送出選片後 Tim 的 LINE 收到「選片完成」。0c 的 `owner:notify` PATCH 與 IP 重新授權也已完成。還沒測：5C「聯絡攝影師」（`lm:contact`）的聊天室連結 |
| 0f | **新好友自助註冊**（`identity/token` 多回 `bind_ticket`、新端點 `POST /bridge/v1/identity/bind`，見 `bridge-v1.yaml`、`bridge-v1.1-draft.md` §C.5）：①**先**在 D1 Console 對 `bridge-db` 與 `bridge-db-dev` 貼遷移 `0009_bridge_identity_bind.sql`，再部署 ②IP 的連結要**同時**有 `identity:read` 與 `contacts:bind`（現有六個 scopes 已含，不用 PATCH、不用重新授權；新攝影師授權時兩個都要勾）③Rich Menu 加一顆「我的帳號」網址按鈕，同「我的相片」的 LIFF 網址、`to` 指向 IP 的註冊頁 ④實機：用一個**沒有客人卡**的 LINE 帳號（先加好友並傳一則訊息）按「我的帳號」→ IP 註冊頁填資料送出 → IP 收到 `created:true`；再按一次應直接進「我的資料」 | LM／IP／Tim | 2026-12-07 LM 實作完成（分支 `feat/identity-bind`，尚未合併）。IP 同步開發中。沒有票的情形：不是好友（沒互動過）、缺 `contacts:bind`、還沒貼 0009 |
| 1 | 確認未綁定客人的「我的相片」畫面 | 手機 | 未綁定會導到 `mine.html#e=bind`。已綁定那條路徑 2026-11-25 夜實測過 |
| 2 | 處理 L2 審查的三個「應修」 | IP | ①identity 節流只有全站 key、沒有 per-IP ②公開路由每次請求跑無索引全表 DELETE，且在 cap 之前 ③`main` 上兩個 D1 statement 預算測試是紅的（3028/3030），10 分鐘 cron 距上限只剩 8 句 |
| 3 | push `review/l2-security` 或把報告併進 `main` | IP | 報告目前只在本機 |
| 4 | L3 分眾（IP → LM `PUT /contacts/{ref}/segment`）實測，再決定要不要設 `ip:<segment>` 的 Rich Menu 規則 | 兩邊 | 目前沒有設定任何分眾規則 |
| 5 | **加入第二位攝影師之前必修**：審查發現 4，`LINE_IDENTITY_TRIES` 的候選迴圈會用 A 的連結金鑰去兌換可能屬於 B 的碼 | IP | 程式自己已寫明這件事；單一攝影師的 pilot 不受影響 |

## 交接（2026-11-29 晚）

### 這次做完的（都在 LM `main`，Tim 已手動部署到 `8d7ce4a`；之後只多了文件）
| commit | 內容 |
|---|---|
| `dc55f4c` | Flow Designer：postback 節點顯示中文（`px:ip:plans` → 工作室方案） |
| `de0b230` | URI 節點顯示名稱（我的相片／`LIFF：…`／網域）；拖連線終點改接到別的節點 |
| `e100e67` | 「寫回 Rich Menu」「重設回目前設定」；後端新增 `lm:flex?id=<Flex ID 後段>`；**選單換 ID 時分眾規則跟著改指新 ID**（修 VIP 默默掉回預設選單） |
| `75d4927` | 縮圖載入後節點變高，線停在舊位置 |
| `1c0d594` | 選單 A ⇄ B 互相切換被當成循環而少畫線（舊流程要按「重設回目前設定」才補線，Tim 已確認） |
| `8d7ce4a` | 在編輯器改過選單（換新 ID）後重設沒反應 → 用原 ID／別名／唯一名稱找回；「到編輯器修改」按鈕；側欄「已在別處改過」提示；改過時擋寫回（Tim 已確認重設後出現新按鈕） |
| `b32f2ba` | `ISSUES.md` FEAT-011（等 IP 回覆時的「…」動畫），只寫工單 |

### 下一步（Tim 定的順序；實測發現的問題優先於新功能）
1. **A1 修 GitHub 自動部署**（見上表「還沒做」#0）。Tim 在 Cloudflare 建新 token、更新 GitHub secret；session 只能幫忙看 Actions log。
2. **A2～A6 實測今天的功能**（Tim 用手機）：
   - A2：Rich Menu 編輯器把「工作室方案」「查詢進度」兩格改選「產品功能（已連結產品）」再同步（label 變中文）。
   - A3：到沒設過分眾規則的 OA 刪掉殘留的 `ip:vip` 規則（上表 #0a-1）。
   - A4：VIP 分眾實測（Tim 自己的帳號；與 IP 的 L3 一起）。
   - A5：未綁定客人的「我的相片」畫面（上表 #1）。
   - A6：Flow Designer 寫回 → 手機按那格出 Flex（`lm:flex`）；寫回後分眾頁的規則要指新選單；「到編輯器修改」打開時要自動選好選單（用編輯器既有的 `?edit=`，沒在真頁面測過）。
   - 另：群組「菜單」（Imagemap＋Quick Reply＋關鍵字設「完全符合」）在群組實測，Imagemap 圖有沒有出來。
3. **B1 IP 的三個應修**（上表 #2）：在 IP repo 的 session 做；先確認 IP `main` 現況是否已修。
4. **FEAT-011**（`ISSUES.md`）：設計已寫好，中風險（Bridge 轉發路徑），照守則先寫測試。

### 實測結果（2026-11-29 深夜，Tim 實機）
| 項目 | 結果 |
|---|---|
| A1 GitHub 自動部署 | **還是紅的**。最新一次 Deploy（`861a3a6`，06:48 UTC）仍是 `/memberships` → `Authentication error [code: 10000]`；GitHub secret `CLOUDFLARE_API_TOKEN` 的 `updated_at` 還停在 2026-11-15，新 token 還沒更新上去。建 token 要含 **User → Memberships:Read**（Edit Cloudflare Workers 模板有帶），因為 workflow 刻意不設 `account_id`，wrangler 第一個呼叫就是 `/memberships` |
| A2 產品功能下拉 | **過**。下拉有「產品功能（已連結產品）」、群組標題 `Image Picker 選片系統`、三個選項（我的相片／工作室方案／查詢進度）、自動帶入網址與中文按鈕標籤；同步後手機按下去 IP 有回。**只有 Rich Menu 有這個下拉**（Quick Reply／Imagemap／Flex 的動作清單沒有 `product`），但後端只看 postback 前綴，那些地方手動填 `px:ip:plans` 一樣會通 |
| A3 殘留分眾規則 | **過**，熱茶小秘書乾淨、沒有殘留，兩個帳號互不干擾 |
| A6 Flow Designer 寫回 | **四個檢查點全過**：手機按那格出 Flex、分眾規則改指新選單、「到編輯器修改」會自動選好選單（`?edit=`，先前沒在真頁面測過）、編輯器改過後的「已在別處改過」提示與重設 |
| A5 未綁定的「我的相片」 | **畫面過**：`https://imhoti.tw/studio/mine.html#e=bind` 顯示「請先在 LINE 完成綁定」。**完整導向還沒測**（要一個沒綁過的 LINE 帳號按 Rich Menu 的「我的相片」，驗 302 到 `#e=bind`） |
| A4 VIP 分眾 | **過**。LM 建 `ip:vip` 規則 → IP 客人卡勾 VIP → `PUT /contacts/{ref}/segment` → 手機上 Rich Menu 換成 VIP 選單；取消勾選會回到預設 |
| 電腦版看不到回覆 | 不是 bug，是同步時間差，後來正常 |
| 產品回覆的版面 | 太擠。`buildFlexMessage` 改了（`780411d`）：標題下加分隔線、內文按行拆成獨立 text、留白統一、按鈕改 LINE 綠 |
| Quick Reply／Flex 的「產品功能」下拉 | **做了**（`b6de22c`）。共用邏輯在 `helper/product_action.js`；存進去的是一般的 postback／uri action，重開編輯器時反查認回來。目錄空的時候選項自動隱藏 |
| Imagemap 不能放 postback | **既有問題，已修**（`ca4667f`）。LINE 的 imagemap 只接受 uri／message／clipboard，後台卻讓人選「訊息回傳」，送出時整則訊息會被 LINE 拒收（客人什麼都收不到）。現在後台不再提供；舊資料會顯示「訊息回傳（LINE 不支援，請改選）」不被默默換掉；`normalizeImagemapActions` 送出前濾掉不合法的 action，壞一格不再拖垮整則 |
| 2026-11-29 深夜部署 | Tim 本機 `npm run deploy`。驗證：七個前端檔 md5 與本機一致、`X-User-Id` 自報身分回 401、`/lm` 回 301、`richmenu-catalog` 回 401（不是 404）。三個新畫面（Quick Reply／Flex 的產品功能下拉、Imagemap 只剩三種動作）Tim 實測都過 |

### 2026-11-29 深夜的第二輪（實測中抓出來的，都已修並部署）
| 問題 | 原因與修法 |
|---|---|
| 關鍵字頁「總觸發／本月／上月」全是 0 | **資料一直都在**（直接讀正式 KV：`222` 當月 6 次）。後端回 `{success, stats}`，前端讀 `json.data` —— 欄位名對不上，整排退回 0。解析抽成 `helper/keyword_stats.js` 並加測試（`de73983`） |
| 關鍵字編輯視窗的 × 刪不掉；邀請列表「複製 Token」沒反應 | 行內 `onclick` 寫在會經過 `setInnerHTML`（DOMPurify）的 HTML 裡，事件屬性被消毒掉 —— 按鈕畫得出來、按了沒反應、也沒有錯誤。改成 `data-` 屬性 + 委派監聽，並加掃描測試擋住再犯（`6e91afc`） |
| Rich Menu「修改選項 → 關鍵字」整排顯示 UUID | 名稱的退路順序把 `id` 排在 `keyword` 前面（`2ee45f3`） |
| 部署了畫面卻沒變，要硬重新整理 | worker 完全沒送 `Cache-Control`；`APP_VERSION` 只管 `pages/*.html`，`helper/*.js` 是靜態 import 沒有版本號。程式與頁面改成 `no-cache`、圖片字型快取一週（`dc60a78`） |
| 回覆之後的工作（統計、互動次數、升級、自動標籤）包在第二層 `ctx.waitUntil` | 不是上面那個 0 的原因（正式環境確實有跑），但沒有 ctx 時整段會被跳過。改成先送回覆再直接 `await`（`ee14dd0`） |

### 2026-11-29 深夜的第三輪（圖文訊息編輯器）
| 問題 | 原因與修法 |
|---|---|
| 所有編輯器的「修改」視窗卡在「載入中…」 | **我自己造成的回歸**：抽類型表時只寫 `export … from`，那不會把名字帶進本檔案，`generateReplyInputUI` 第一行就丟 `ReferenceError`。ESLint 的 `no-undef` 會直接指出來，但 CI 只 lint `worker_src` 與 `tests`，而我沒 lint 剛改的那個檔。已修，並加掃描測試禁止 `export … from`（`f9d1f5a`） |
| 文字區塊被標成「LINE 不支援」 | 拿掉 postback 時連 `message` 一起漏了，而編輯器把所有非網址的區塊都當成 message 載入。警告文字也寫死成「訊息回傳」，現在照實際型別顯示（`25e8d43`） |
| 點圖片上的框框沒反應 | 框是畫在 canvas 上的像素不是元素，沒有東西可以點。加了命中判斷，點一下就開那一格的編輯視窗，重疊取畫在上面的（`10ec132`）。**真正的原因**是畫布的四個滑鼠事件只掛在「確認新圖片」那條路，從清單載入既有圖文訊息時完全沒掛 —— 連拖曳畫新框也不能用。抽成一個函式、兩條路都呼叫（`26e03d3`） |

### Flow Designer 已知小尾巴（未排程）
- 節點用 `+` `-` 縮放後線可能對不準（`transform: scale`，`edgeEndpoints` 用 `offsetWidth/Height` 沒乘縮放）。
- 觸控（手機／平板）不能拖線改接；改接只支援滑鼠。
- 延遲／條件判斷／標籤操作／結束節點只是示意（LM 沒有流程執行引擎，只有「關鍵字 → 回覆」會發佈），面板沒標「僅示意」。
- 寫回時選單有多個別名，只會改指第一個（畫面會提醒）。
- 刪除互相切換的選單節點會連另一個選單整串一起刪（確認視窗有顯示數量）。
- Imagemap 圖片網址可能要 `/1040` 尾碼，沒查。
- 群組功能：加入群組打招呼（`join`／`memberJoined` 事件沒處理）、關鍵字只在一對一回，都還沒做；Tim 沒要求，先記著。

### 本機驗證方式（給下一個 session）
Flow Designer 沒有瀏覽器測試套件。這次用 Playwright 開 `pages/flow_designer_full.html`，CDN 函式庫換成 npm 套件、API 用正式回應形狀模擬（腳本在 session scratchpad，不在 repo）。單元測試：`npm test`（2165 pass）、`npx eslint worker_src tests --quiet`。

## 待你決定／已知小事

- **方案與價目在 IP 凍結**（2026-11-29 決定，ADR-001 附註 A）：不再為方案加欄位、加後台 UI 或開新的公開路由。LINE 上要帶圖的方案卡 → Rich Menu 網址按鈕開 `plans.html?s=…`，或用 LM 自己的 Flex（`lm:flex`）手刻。不為此擴充 Bridge 契約。

- ~~`pinti-line` 上誤放的 `LM_EVENT_SIGNING_SECRET`~~：2026-11-26 查 `wrangler secret list`，`pinti-line` 只剩 `BRIDGE_ADMIN_SECRET`、`BRIDGE_ENABLED`、`LINE_CHANNEL_SECRET`、`TOKEN_ENCRYPTION_KEY` —— 已經不在了，這件事結案。
- 「已連結的產品」頁會列出所有已撤銷與測試連結，要不要收合已撤銷的。
- 稽核欄位 `actorId` 的規則與 CLAUDE.md 的差異，尚未決定。
- CI 偶發 1 個測試失敗（2026-11-25，重跑變綠），沒查出是哪一個。
- IP 的 L2／L3 在 LM 這邊沒有審查過。

## 操作備忘

- 登記產品／改權限是營運操作（`BRIDGE_ADMIN_SECRET` + `PATCH /bridge/v1/admin/products/{id}`），scopes 與 `url_domains` 只增不減；要重新連結才會拿到新 scope。
- 在 LM 後台找：側邊選單「系統整合」，頁面下方「已連結的產品」→「備用訊息」，再往下是「LINE 身分（我的相片）」。
- **IP 的頁面不在 workers.dev 上**：`mine.html`、`plans.html` 這些靜態頁由 `https://imhoti.tw/studio/` 提供（worker.js 的 `LINE_PICK_PAGE`），`imagepicker.hotichen.workers.dev` 只收 API，開頁面會得到 `{"error":"Unauthorized"}`。要直接看畫面就開 `https://imhoti.tw/studio/mine.html#e=bind`。
- **IP 的資料夾有兩層同一個 repo 的 checkout**：`~/Desktop/Claude code/imge_picker`（外層，HEAD 停在 `db03cf6`，`worker/wrangler.toml` 裡連 `LINE_MY_PHOTOS` 都還沒有）與 `~/Desktop/Claude code/imge_picker/imge_picker`（內層，現行版本）。部署或跑遷移前先 `git log --oneline -1` 確認在內層，不然會部到舊版。

## 交接（2026-12-01：IP 來信兩件事）

### 【一】IP 問 notify-owner 的兩個確認 —— 都查過了，結論在這

1. **`owner:notify` scope**：IP 現在那條連結**還沒有**這個 scope（上面「基本資料」的「授權 scopes」只有六個，不含 `owner:notify`）。
   - 補法照 #0c：營運 `PATCH /bridge/v1/admin/products/{id}` 把 `owner:notify` 加進產品 `scopes`（只增），**再讓攝影師重新授權一次連結** —— 既有連結的 scope 在授權當下就固定了（`worker_src/bridge/auth.js` 的 `authenticateLink` 取的是 金鑰 ∩ 連結 ∩ `LINK_SCOPES` 的交集）。只改產品不重新授權，連結還是沒有這個 scope。
   - 403 `SCOPE_DENIED` 實際擋在 `worker_src/bridge/auth.js` 的 `authenticateLink`：`if (requiredScope && !scopes.includes(requiredScope)) return deny("SCOPE_DENIED", …)`，由 `owner_notify.js` 的 `withLink(handleNotify, "owner:notify")` 帶進去。
2. **Provider 不同 → userId 不同 → 一直 409 `OWNER_NOT_REACHABLE`**：LM 已經是 fail-closed 的設計，不會推給不確定的 id，但 IP 擔心的「一直 409」確實會發生，而且**不是 LM 選錯收件人**：
   - LM 的收件人是 `lm_service.getOwnerPushTarget`：先 `resolveOwner(env, botId)` 拿 `bot:{botId}:owner`（那是後台 LINE Login／LIFF 登入的 userId），**再要求他本人是 `hasWebhookMember`** —— 會員資料的 `botIds` 含這個 bot，而 `botIds` 只有 webhook（事件的 destination）會寫入，`/member/save` 不接受 body 裡的 botIds。
   - 所以「Login channel 與 Messaging API channel 不同 Provider」時，後台登入拿到的 userId 不會出現在這個 OA 的 webhook 會員裡 → `hasWebhookMember` 回 false → `getOwnerPushTarget` 回 null → 409，而**不會**誤推給別人。這是對的行為。
   - 真正的修法是把兩個 channel 放到同一個 Provider（Tim 的清單，見下），而**不是**改 LM 的收件人邏輯。LM-4C 的實作紀錄已經寫明：LINE 沒有「查兩個 channel 是否同 Provider」的 API，只能用「這個 userId 是不是這個 OA 的 webhook 會員」反證。
   - **現況很可能已經是同一個 Provider**：LIFF `1661215693-0Y7057vq` 是 LM 幫 Tim 在他自己的 Provider 下建的（LM-4C 要求「在自己 OA 的 Provider 底下建立 LINE Login channel」），而且「LIFF → LM 驗證身分 → 導回 IP」已經實測通過 —— 那條路徑同樣經過 `hasWebhookMember`，過得了就代表 userId 對得上。**所以 409 更可能的原因是 scope 沒補（第 1 點），或 Tim 本人沒加 OA 好友／沒傳過訊息。**
   - 要在綁定當下就擋掉而不是等到要送通知才 409：授權頁可以在勾選 `owner:notify` 時先跑一次 `hasWebhookMember`，不通過就顯示「請先加這個官方帳號為好友並傳一則訊息」。**這次沒做**（會動到 `link_authorize_form`，而且現況大概不是這個問題）；要做再開一張單。

### 【二】LM-5C「聯絡攝影師」已實作（見上表 #0d、`lm-5c-plan.md`）

回答 IP 問的三件事：

1. **聊天室連結格式**：`https://chat.line.biz/<botId>/chat/<userId>`，`botId` = webhook 的 `destination`。**LM 這邊也沒有實機驗證過**（LINE 官方文件沒有寫這個網址，只有社群貼文提到 `https://chat.line.biz/YYYY/chat/XXXX` 的形狀）。已寫進程式，列進 Tim 的實機清單；若第一段其實是 basic ID，改 `owner_contact.js` 的 `buildOwnerChatUrl` 一個函式即可。手機上點了開 App 還是網頁同樣要實機確認。
2. **白名單**：`chat.line.biz` 已加進 **LM 內部**的按鈕白名單（`owner_contact.js` 的 `CHAT_CONSOLE_DOMAINS`）。這和產品登記的 `url_domains` 是兩套 —— IP 永遠不能把 `action.url` 指到這個網域。
3. **額度是否共用**：**LINE 的月額度共用，節流／預算分開。**
   - 共用的：OA 的 LINE 月訊息額度（免費 200 則）。兩邊都走 `bridge/quota.js` 的 `checkQuota`／`recordUsage`，記在同一個 `bot:{botId}:quota:{YYYYMM}`。
   - 分開的：IP 的 `notify-owner` 是 D1 原子計數、每連結每小時 10 則／每日 50 則；LM-5C 是 KV fixed-window、同一人 30 分鐘 1 則＋每個 OA 每小時 3 則／每天 10 則。
   - 為了不擠掉 IP 的通知：LM-5C 送通知前要求月額度剩餘 **> 20 則**（`PRODUCT_QUOTA_RESERVE`），不足就不送聯絡通知、只記 log。IP 的 `notify-owner` 沒有這個保留，所以是 IP 優先。

### 多人收件（老闆＋助理）—— 待決，這次不做
設計草案寫在 `adr-001-lm-product-boundary.md` 附註 B.4：名單沿用 `bot:{botId}:permissions` 的 `users[]` 加一個 `notify: true` 欄位（不另開名單、不需遷移）；額度**按人次**算（LINE 對 push 就是按收件人數計費，`quota.js` 的 `cost` 本來就是收件人數）；`notify-owner` 的每連結預算維持按「則」。要先確認 Tim 願意讓標了 `notify` 的人看到客人的聊天室（「開啟聊天」連結裡有客人的 userId）。
