# LM-5C：Rich Menu「聯絡攝影師」（`lm:contact`）

- 狀態：**已實作（`worker_src/bridge/owner_contact.js` + `worker_src/lib/event_handler.js`，尚未部署）**，2026-12-01
- 起因：IP 2026-12-01 來信。要直接打開「和這位客人」的聊天室需要客人的 LINE userId，只有 LM 有，所以這個功能由 **LM 全權處理，不經過 IP**
- 相關：`adr-001-lm-product-boundary.md`（附註 B：分工規則）、`lm-5b-plan.md`（產品通知攝影師）、`ops-checklist-ip.md`

## 1. 範圍

Rich Menu（或任何按鈕）用 `lm:contact` 這個 postback。按下去：

1. **客人**收到一則 Flex：標題「聯絡攝影師」，內文「收到！請直接在這個聊天室留言，攝影師看到會盡快回覆你。」
   - 刻意**不寫**「已通知攝影師」：LM 無法保證推播送到（未加好友、封鎖、額度用完都可能失敗）。
2. **攝影師**收到一則 Flex：標題「客人想聯絡你」，內文「{顯示名稱} 在 LINE 按了「聯絡攝影師」，請回覆他。」，附一顆「開啟聊天列表」按鈕，開 LINE 官方帳號管理後台的聊天首頁（2026-12-01 起；見 §3）。

對外契約（`bridge-v1.yaml`）**沒有動**：這條路徑不經過任何 Bridge 端點，IP 不參與。

## 2. 為什麼程式放在 `worker_src/bridge/owner_contact.js`

它不屬於 Bridge 契約，但要用 LM-5B 已經做好的三件事：收件人判定（`lm_service.getOwnerPushTarget`）、固定的 Flex 範本與網址白名單（`bridge/content.js`）、LINE 月額度對帳（`bridge/quota.js`）。`bridge/` 不得 import LM 內部模組，反過來 LM 只准 `lib/event_handler.js` import 指定的幾個 bridge 模組，所以：

- 模組放 `bridge/`，`event_handler.js` 的接縫白名單加上 `owner_contact.js`（`eslint.config.js` 與 `tests/helpers/import_boundary.mjs` 兩層都要改，LM-3A／4B 的做法）。
- 客人的顯示名稱由 `event_handler.js` 用回呼（`resolveDisplayName`）提供 —— `bridge/` 不能 import `lib/line_client.js`。
- **不受 `BRIDGE_ENABLED` 影響、不碰 D1**：沒綁定 IP 的好友按下去一樣有效。

這是刻意的妥協，不是理想的擺法：`content.js` 的 Flex 範本與 `quota.js` 的額度對帳本來就是 LM 側的概念，只是住在 `bridge/` 裡。**第四個**需要從 `event_handler.js` 碰 `bridge/` 的功能出現時，不要再把白名單放寬一格，而是把那兩個東西抽成 `lib/line_card.js`、`lib/push_quota.js`。觸發條件與做法記在 `ISSUES.md` 的 DEBT-001。

## 3. 「開啟聊天」連結

> **2026-12-01 實機結果，改為開聊天首頁 `https://chat.line.biz/`**：直接開某位客人聊天室的網址是
> `https://chat.line.biz/U40cc…/chat/U3235c…`，**兩段都不是** Messaging API 的 id（destination 是 `U5eadd6c…`，客人的 userId 是 `Ub565cc…`），
> 用 API 的 id 組出來的網址顯示「此帳號不存在或沒有使用其聊天功能的權限」。API 查不到聊天用的 id，所以只能開聊天首頁，
> 攝影師依通知內文的顯示名稱找客人。下面是原本的設計，留作紀錄。

```
https://chat.line.biz/<botId>/chat/<userId>
```

`botId` 就是 webhook 的 `destination`（LM 到處用的那個 botId），`userId` 是客人的 LINE userId。

- 兩個 id 都必須符合 `^[A-Za-z0-9_-]{2,64}$`，組好之後再過一次 `checkActionUrl(…, ["chat.line.biz"])`。兩道關卡任一不過就不附按鈕（通知照送，只是沒有按鈕）。
- `chat.line.biz` 加進 **LM 內部**的按鈕白名單（`CHAT_CONSOLE_DOMAINS`）。這和產品登記的 `url_domains` 無關 —— IP 永遠不能把按鈕指到這個網域。
- **安全約定**：連結裡有客人的 LINE userId，所以它**只**能出現在推給攝影師本人的那則 LINE 訊息裡。不進客人的回覆、不進 API 回應、不進稽核、不進 log（`notifyOwnerOfContact` 只回 outcome 字串；`tests/unit/test_owner_contact.mjs` 與 `test_event_handler_contact.mjs` 都有測試擋住）。
- **尚未驗證**：這個網址格式與手機上的行為（點了開「LINE 官方帳號」App 還是網頁）**沒有實機確認過**。要 Tim 驗，見 §6。

## 4. 節流與額度

| 層 | 上限 | 實作 |
|---|---|---|
| 同一位客人 | 30 分鐘 1 則通知 | KV fixed-window（`BotKeys.contactUserThrottle`） |
| 每個官方帳號 | 每小時 3 則 | KV fixed-window（`BotKeys.contactBotThrottle(…, 'hour')`） |
| 每個官方帳號 | 每天 10 則 | 同上，`'day'` |
| LINE 月額度 | 剩餘須 > 20 則才送 | `bridge/quota.js` 的 `checkQuota(env, botId, token, 1 + 20)` |

- **節流只擋「通知攝影師」**。客人的回覆一律送出（`handleLmContact` 先回覆、後通知）。
- 順序是「先同一人、再官方帳號」：一個人連按不會吃掉別人的名額。
- **為什麼每小時 3**：這是「要人看一眼」的通知，不是資料同步；一小時 3 次已超過攝影師能即時處理的量。陌生人連按時，同一人 30 分鐘 1 則已擋掉大半，這層擋的是「多人同時亂按」。
- **為什麼每天 10**：正常使用一天 0–2 則。10 則是「異常」的界線。它不是月額度的硬界線（10 × 30 > 200），硬界線是下面這條。
- **為什麼保留 20 則**：IP 的 `notify-owner`（選片完成、客人確認、客人要求修改）是有業務意義的通知，優先度高於「客人按了聯絡攝影師」。剩餘額度不足 1 + 20 時，寧可不通知攝影師。這直接回答 IP 擔心的「陌生人連按把額度用光、擠掉選片完成通知」。
- 兩層節流都是 KV fixed-window，窗邊界一過計數歸零（「30 分鐘 1 次」＝「每個 30 分鐘的窗 1 次」）。KV 沒有原子操作，高併發下可能多放幾則 —— 與 `middleware/rate_limiter.js` 其他限流同一個已知限制。

## 5. 失敗時怎麼辦

`notifyOwnerOfContact` **永不丟錯**，只回一個 outcome，由 `event_handler.js` 寫進 postback 稽核（`lm_contact_<outcome>`，不含 userId）：

| outcome | 情況 |
|---|---|
| `sent` | 已推給攝影師 |
| `throttled_user` / `throttled_bot` | 被節流（客人照常收到回覆） |
| `owner_not_reachable` | 沒有 owner，或 owner 還沒在「系統整合 → 接收通知的 LINE」設定（LM-5D），或認領後 owner 換人 |
| `quota_reserved` | 月額度剩餘要留給產品的通知 |
| `no_token` | 拿不到 OA 的 access token |
| `content_rejected` | 內容或連結驗證不過（理論上不會發生） |
| `push_failed` | LINE 回 4xx／5xx（含封鎖、月額度用盡）或整個不通 |

客人的回覆在通知之前就送出，所以上面任何一種都不影響客人。webhook 也不會因此噴錯。

## 6. Tim 要做的（實機）

1. **驗證聊天室連結格式**：在電腦瀏覽器登入 LINE 官方帳號管理後台（`chat.line.biz`），點進任一位好友的聊天室，看網址列。確認它真的是 `https://chat.line.biz/<一串 U… 的 id>/chat/<另一串 U… 的 id>`，而且第一段等於 LM 後台顯示的 botId（= webhook 的 destination）。
   - 若第一段其實是 basic ID（`@xxxxxxx`）或別的東西：改 `owner_contact.js` 的 `buildOwnerChatUrl` 一個函式即可（`lm_service.getBotBasicId` 已經有了）。
2. **手機實測**：在手機 LINE 收到「客人想聯絡你」後按「開啟聊天」，記錄它開的是「LINE 官方帳號」App 還是瀏覽器網頁，以及是否直接停在**那位客人**的聊天室（不是聊天列表）。電腦上同樣確認一次。
3. **攝影師本人要先在「系統整合 → 接收通知的 LINE」產生設定碼，用手機 LINE 傳給這個 OA**（LM-5D，同 LM-5B 的前提），否則 outcome 一直是 `owner_not_reachable`。
4. **後台設一顆按鈕**：Rich Menu（或 Flow Designer）區塊動作選「訊息回傳（postback）」，data 填 `lm:contact`，label 填「聯絡攝影師」。
5. 驗收：同一人 30 分鐘內連按 5 次 → 自己收到 5 則回覆、攝影師只收到 1 則通知。
