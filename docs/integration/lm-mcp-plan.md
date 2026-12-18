# LM-6：讓 AI 經 MCP 幫忙建 LM 的設定（設計）

- 狀態：**設計草案**，2026-12-18，等 Tim 決定做到哪一階段（§9）。還沒有任何程式。
- 範圍：**只有 LM**（`line_manager`）。IP 不動（Tim 2026-12-16「不動 ip」）。
- 相關：`adr-001-lm-product-boundary.md`（LM 只管 LINE 管道）、`bridge-v1.yaml`、`lm-sec-plan.md`、`worker_src/lib/settings_transfer.js`（設定匯出／匯入）、`docs/flow_designer/`

## 0. 結論

1. **不要給 AI 一把能寫 LM 的金鑰。** 讓 AI 做「草稿」，由人在 LM 後台按一下才生效。
2. **第一步不用改伺服器**：LM 已經有「設定匯出／匯入」（`lm-settings` 檔，**只新增不覆蓋**、有報告、永遠不設預設 Rich Menu、不帶 token）。MCP 只在本機產生這種檔，人用既有的「設定匯入」匯進去。零憑證、零新攻擊面。
3. 之後才依需要加：唯讀金鑰（讓 AI 看得到現況）→ 草稿匣（不用下載上傳檔案）。**直接發佈的權限不做。**
4. 「做遊戲」「把所有東西建好」都在第一步的能力範圍內（關鍵字、Flex、快速回覆、歡迎訊息、標籤、Flow、Rich Menu 都在 bundle 裡）。

## 1. 為什麼不是「AI 直接呼叫 LM API」

| 風險 | 直接給寫入金鑰會怎樣 |
|---|---|
| 提示注入 | AI 讀到的任何文字（網頁、客人訊息、貼進來的文件）都可能夾帶指令。金鑰能寫，就能被誘導去改關鍵字、換 Rich Menu、發訊息。 |
| 誤操作 | LM 的寫入多半是覆蓋；一個錯的批次就改掉營運中的選單與自動回覆，LINE 端無法復原。 |
| 外洩 | 金鑰放在 AI 用戶端設定檔裡，等於放在使用者電腦上。 |
| 帳號風險 | 群發、推播有額度，且濫發有被 LINE 限制的風險。 |
| 現有認證不合用 | LM 後台用 LIFF token，綁個人、短效；拿來給機器用會讓 AI 以 Tim 本人完整權限行動。 |

結論：**預設是 AI 只能「提議」**，生效的那一下永遠是人（owner）在 LM 後台按的。

## 2. 分階段

### M0 — 離線草稿（建議現在做，**不改 worker**）

本機 stdio MCP（和 IP 的 `tools/album-cutter-mcp` 同一型），**不持有任何 LM 憑證、不連網**。

流程：人在 LM「設定匯出」得到 `lm-settings` 檔 →（可選）告訴 AI 檔案路徑讓它看現況 → AI 產出新的 bundle 檔寫到指定資料夾 → 人在 LM「設定匯入」匯入 → 看匯入報告。

| 工具 | 做什麼 |
|---|---|
| `lm_read_bundle` | 讀人匯出的檔，回摘要（關鍵字、Flex、Flow、標籤、Rich Menu 的名稱與數量；**不回 base64 圖與任何 token**） |
| `lm_draft_add` | 往草稿加一筆：`keywords`／`flexList`／`quickReplies`／`welcome`／`tags`／`flows`／`segmentedRichMenuRules`；每筆即時驗證 |
| `lm_draft_show` | 目前草稿的內容與驗證結果 |
| `lm_draft_write` | 寫出 `lm-settings` 檔（`output_dir` 必須已存在、完整路徑；已有同名檔不覆蓋，除非 `overwrite`） |

做法重點：
- 驗證用 LM 自己的規則，不另寫一套：把 `settings_transfer.js` 的**純函式**（`mergeSettings`、`findPending`、`remapStrings`）與各 handler 的驗證抽成可被本機工具 import 的純模組。`settings_transfer.js` 目前 import 了 `handler/richmenu.js`（含 LINE 呼叫），**要先確認能乾淨切開**（開工前先查，切不開就把純函式搬出來，handler 改 import 新位置）。
- 匯入端本來就擋：只新增、同 id 跳過、同名加「（匯入）」、同觸發詞跳過、Rich Menu 不設預設、bridge 相關標「待處理」。所以**即使 AI 產出有問題的檔，最壞是多出一些人可以刪的東西**，不會覆蓋現有設定。
- Rich Menu 的圖（bundle 內是 base64）：M0 只支援「沿用匯出檔裡已有的選單」，AI 不產生圖。要新選單就由人做圖；之後再評估。
- **不做**：任何會呼叫 LINE 或 LM 的工具。

M0 能做到的範例：「幫我做一個 15 個節點的風格測驗遊戲」→ AI 產出關鍵字＋Flex/Quick Reply 分支（用現有 `lm:reply`／`lm:flex` postback，見 `lib/postback_route.js`）→ 人匯入 → 在 LINE 實測。

### M1 — 唯讀金鑰（讓 AI 看得到「現在的」設定）

目的：省掉「人先匯出再給路徑」那一步，也能讓 AI 對照現況避免重複。

- 重用 Bridge 的系統金鑰機制（D1 存雜湊、可撤銷、每金鑰限流、`audit_log`）。新增 scope **`ops:read`**，同 `raw:push`：**只由 owner 手動發放**，連結流程永遠不能發出（加入 `FORBIDDEN_LINK_SCOPES`；`systems.js` 的 `ALLOWED_SCOPES` 加入；scope 欄位是 JSON，**不用 D1 遷移**）。
- 端點（新增、`/bridge/v1/ops/*`，契約只增不改，同步更新 `bridge-v1.yaml`）：`GET /ops/settings` 回與匯出相同的設定資料，但**固定剔除**：token、channel secret、會員、會員標籤、統計、訊息紀錄、Rich Menu 圖（只回有無）。
- Bridge 邊界照舊：只經 `lm_service.js` 取資料；SQL 只在 `bridge/db.js`；任何回應、稽核、log 不含 LINE userId。
- 需要 `BRIDGE_ENABLED=1` 與 D1；旗標關閉時整段 404（現有行為）。

### M2 — 草稿匣（不用手動下載上傳）

- 新增 scope **`ops:draft`**。`POST /bridge/v1/ops/drafts` 收一份 bundle 片段，經與匯入相同的驗證後存進 KV（`bot:{botId}:drafts:{id}`，TTL 14 天、每 bot 最多 20 份、單份大小上限）。**草稿永遠不生效、不呼叫 LINE。**
- LM 後台新增「草稿匣」頁（LIFF＋owner）：列出草稿、顯示與現況的差異、按「套用」＝走既有的 `mergeSettings` 只新增匯入、按「丟棄」刪除。套用／丟棄由人觸發並寫稽核。
- AI 端工具：`lm_submit_draft`（把 M0 的草稿送進匣子）、`lm_list_drafts`。

### M3 — 直接發佈（**不做**）

M2 的「套用」只要一下點擊，為了省這一下去給 AI 發佈權限不值得。若日後真的要，條件：每份草稿單獨簽核、限只新增類資源、發佈不含 Rich Menu 預設與任何推播。**現在不設計。**

## 3. 永遠不給 AI 的能力（不論哪一階段）

- 推播、群發、多播（`/api/*` push、`raw:push` 一律不進 MCP 工具）。
- 讀 token、channel secret、LIFF／Login 設定、`MIGRATION_SECRET`。
- 讀會員清單、會員標籤、訊息紀錄、LINE userId。
- 刪除、覆蓋、設定預設 Rich Menu、解除 Rich Menu 連結、換 webhook。
- 動 Bridge 的連結、產品、聯絡人、身分。

## 4. 提示注入與資料流

- AI 看到的資料只有 **owner 自己寫的設定**（關鍵字、Flex、Flow 文字）。**不把客人說的話、會員名稱、訊息紀錄送進 AI**——那是注入的主要入口，M1 的剔除清單就是為了這個。
- 工具輸出一律當資料；每個工具的回傳不含「請你接著做 X」之類的指令文字。
- 所有生效步驟都在人手上（M0 匯入、M2 套用），即使 AI 被誘導產出惡意草稿，也要有人看過報告／差異才會進系統。
- 草稿內容也要過現有的長度、數量、URL 規則（`action.url` 網域）；`px:` postback 與 LIFF 連結在匯入端標為「待處理」，不會自動生效。

## 5. 金鑰與稽核（M1 起）

- 每個 AI 用戶端一把獨立金鑰、最小 scope、可隨時在「系統整合」撤銷／輪替（現有流程）。
- 限流：沿用每系統 KV 限流（寫 60／讀 120 每分鐘）；`ops` 另設較低值（讀 30、寫 10 每分鐘，可由 `rate_limit` 欄位調）。
- 稽核（`audit_log`）：`ops_read`、`ops_draft_create`、`ops_draft_apply`、`ops_draft_discard`；`detail` 只放資源類型與數量，**不放內容、不放 LINE userId**。
- 金鑰只在建立當下顯示一次（現有行為）；MCP 設定檔放使用者本機，文件要寫明「不要提交進 git」。

## 6. 開工前要先確認的事（M0 之前）

1. `settings_transfer.js` 的純函式能否獨立 import（見 §2 M0）。
2. bundle 的 `flows` 匯入的實際欄位與驗證規則（`handler/flow.js`），以及 `findPending` 如何處理 `lm:` postback。
3. 匯入報告畫面是否足以讓人一眼看出 AI 加了什麼（不夠就在 M2 的差異頁一起補）。
4. AI 用戶端：目前打算接 Claude Desktop（本機 stdio）。

## 7. 測試（TDD，依 `CLAUDE.md`）

- M0：`tests/unit/test_lm_mcp_draft.mjs`——每種資源的驗證（長度、數量、必填、非法 URL）、輸出檔通過 `mergeSettings` 且對空帳號全新增、對含同 id/同觸發詞的帳號全部跳過（不覆蓋）、輸出不含 token／base64 圖（掃描）、不覆蓋既有檔案、`output_dir` 不存在或相對路徑被拒。MCP 伺服器另用 stdio client 跑一輪（同 album-cutter-mcp 做法）。
- M1：scope 測試（無 scope／連結金鑰／撤銷／旗標關閉皆被擋）、`FORBIDDEN_LINK_SCOPES` 含 `ops:read`、回應掃描無 token／userId／會員資料、`test_import_boundary`／`test_bridge_db_boundary` 仍綠、`bridge-v1.yaml` 契約測試。
- M2：草稿上限與 TTL、套用只新增、套用要 owner、丟棄、稽核內容無明文。
- 變異測試：驗證規則與「不覆蓋」「剔除清單」各挑關鍵分支做變異。

## 8. 工作量與順序

| 階段 | 動到 | D1 遷移 | 部署風險 |
|---|---|---|---|
| M0 | 新增 `tools/lm-mcp/`；可能把純函式搬出 `settings_transfer.js` | 無 | 低（worker 行為不變） |
| M1 | `bridge/`（scope、端點、`lm_service`）、`bridge-v1.yaml` | 無（預期） | 中（新增對外端點，需安全審查一次） |
| M2 | KV 草稿、LM 後台新頁 | 無 | 中（新 UI＋套用路徑） |

M1、M2 各自算「權限／寫入」類，開工前先進 plan mode。

## 9. 要 Tim 決定的事

1. **只做 M0 先用看看**（建議），還是直接規劃到 M1？
2. M0 的第一個實戰：先做 **風格測驗遊戲**，還是先把現有 OA 的設定盤點、補齊？
3. 同意「永遠不給推播／讀會員」這條底線（§3）嗎？
