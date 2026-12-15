# AGENTS.md — 給 Antigravity 等 AI 代理的專案規則

**先讀 `CLAUDE.md`（本專案的完整指南，是唯一權威）。這份只列「絕不能違反」的底線；兩者不一致時以 `CLAUDE.md` 為準。**
**`.agent/skills`、`.agent/workflows` 是通用範本，與本檔衝突時，一律以本檔為準**（例如 `/auto-dev` 的「自主決策」、`/qa-deploy` 的「推上正式環境」、`/auto-commit` 都不得繞過下面的規則）。

## 專案
LINE Bot 管理後台：Cloudflare Worker（`worker_src/`）+ KV + 原生 JS 前端（無框架、無 bundler）+ LIFF 認證。LM 只管「LINE 管道」（Rich Menu、固定／關鍵字回覆、Flex、廣播）。客人、專案、相本都在另一個產品（IP），LM 與它只經 Bridge 契約溝通（只增不改）。**不要提議在 LM 做客人 CRM。**

## 回覆與溝通
- 一律用**繁體中文**（不可用簡體），精簡、先講結論。
- 工作中不要旁白進度；只在「完成」或「卡住需要決定」時開口。
- 不確定就說不確定，並說明還需要真機／正式環境驗證什麼；不要把沒跑過的說成做完。

## 開發流程（不可省）
1. 改 `worker_src/` 前先寫或先改測試（`tests/unit/test_<模組>.mjs`，`node:test`）。修 bug：先寫會重現的失敗測試。
2. 需要 KV 的測試用 `tests/helpers/mock_kv.mjs` 的 `createMockKV()`，不要傳空的 `env = {}`。
3. **`npm test` 必須全綠才能 commit**；後端 lint：`npx eslint worker_src tests --quiet`。
4. 前端每次改動要更新 `js/main.js` 的 `APP_VERSION`。
5. 不可跳過、刪除或弱化測試來讓它變綠。

## Git 與部署（人說了才做）
- **不要 push 到 `main`，不要合併，不要部署，不要建立 PR**，除非使用者在對話中明確說「合併」／要求建立 PR。推 main 會自動部署到正式環境。
- 在 `claude/<topic>` 之類的功能分支上工作並 commit；commit 訊息說明「為什麼」。
- 合併後的回報要附「合併後你要確認」清單：Actions 部署、D1 遷移（沒有就寫「無」）、是否需要 Purge Everything、要在真機／正式環境確認的項目與預期結果、沒驗證的與待決定的事。
- 有 D1 遷移時，直接在回覆裡貼出要執行的 SQL，並說明要貼在 `bridge-db` 與 `bridge-db-dev`、「先貼再部署」。

## 安全底線（不可退步）
- Fail-closed：`AUTH_MODE` 缺值視同 `liff`；CORS 不可退回 `*`；`MIGRATION_SECRET` 未設定時 `/admin/migrate` 必須拒絕。
- 認證一律走 `withAuth`，授權一律走 `withPermission`；不可信任 body／query 裡的 userId／ownerId。
- HTTP 回應不可包含 `err.stack`。
- 前端不可新增裸 `innerHTML` 賦值（用 `helper/security.js` 的 `setInnerHTML`）。
- **LINE userId 不可出現在任何回應、稽核或 log。**
- Bridge 邊界：只經 `worker_src/lm_service.js` 使用 LM；SQL 只寫在 `bridge/db.js`；契約只增不改。改 Bridge 端點要同步更新 `docs/integration/bridge-v1.yaml`。
- 密鑰、token、`.env` 不可 commit，也不可貼進回覆或 log。
- dev 與 prod 的 KV namespace 不同；本地看不到正式資料。不要把設定指回正式環境。

## 改動前先確認（不要自行決定）
- 會影響真實客人的動作：廣播、套用 Rich Menu 給所有人、改正式的關鍵字／流程。
- 架構或安全相關的改動（先進規劃模式、先講方案再動手）。
- 任何要新增對外網路請求、新依賴、新的長期憑證的做法。

## 常用指令
```
npm test
npx eslint worker_src tests --quiet
npm run dev
```
