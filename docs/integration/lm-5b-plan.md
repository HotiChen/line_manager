# LM-5B：產品通知攝影師（owner notify）

- 狀態：**已實作（`worker_src/bridge/owner_notify.js`，尚未部署）**，2026-11-29。實作與下方草案的差異：收件人以「owner 必須是經該 OA webhook 互動過的會員」判定（`lm_service.getOwnerPushTarget`），不依賴好友狀態 API；請求本文是 `{title, body, action?}`（沒有 `event_type`）；預算為每小時 10 則、每日 50 則（`BRIDGE_OWNER_DAILY_CAP`）；新增錯誤碼 `OWNER_NOT_REACHABLE`；沒有冪等紀錄，有帶 `Idempotency-Key` 時轉成 LINE 重試鍵
- 相關：`adr-001-lm-product-boundary.md`、`bridge-v1.yaml`

## 1. 問題

`POST /bridge/v1/messages` 只能發給**客人**，且客人要已綁定。產品想通知**攝影師**（客人要找你、選片完成、客人封鎖 OA、尾款逾期、通知發送失敗）時，只能走產品自己的管道（網頁後台、email），攝影師不會在 LINE 上看到。

## 2. 決定（草案）

新增 `POST /bridge/v1/notify-owner`：產品只傳「哪個連結、什麼事件、一段文字」，LM 把訊息推到該 OA 擁有者的 LINE。

- 產品**拿不到**攝影師的 LINE userId（符合 ADR-001：LINE userId 不跨邊界）。
- 新增 scope `owner:notify`，契約只增不改。
- 內容只收純文字（標題＋內文，長度上限），不收 URL 以外的 markup；網址須在產品登記的網域內。
- 每日上限獨立計數（沿用 `counters`），避免產品出 bug 時洗版；超過回 429。
- 撤銷連結後立即停用。

## 3. 開工前要先確認

1. 擁有者的 LINE userId 在哪取得：`kv_schema.js` 有 `bot.owner` key，需讀程式確認它存的是不是 userId。
2. 用該 OA 的 token 推播給擁有者，擁有者必須是該 OA 的好友；沒加好友時要回明確錯誤，不能靜默失敗。
3. 是否同時通知團隊成員（`team.js` 的角色）；預設只通知 owner。

## 4. 可用情境

| 事件 | 內容 |
|---|---|
| 客人按「聯絡攝影師」 | 「王小姐要找你」 |
| 客人選片完成 | 「王小姐選完了，共 50 張」 |
| 客人完成綁定 | 「王小姐已連結 LINE」 |
| 客人封鎖 OA | 需要先有「事件轉發 follow／unfollow」才做得到 |
| 尾款逾期、通知發送失敗 | 產品自己判斷後呼叫 |

## 5. 明確不做

- 不把攝影師的 LINE userId 回給產品。
- 不做雙向（攝影師回覆不會回到產品）。
- 不取代 IP 自己的後台通知，只是多一條管道。

## 6. 測試與遷移

- 測試：`tests/unit/test_bridge_notify_owner.mjs`（scope、每日上限、撤銷、未加好友、內容驗證）、契約測試、`bridge-v1.yaml` 同步更新。
- 遷移：預期不需要 D1 遷移（計數沿用 `counters`）。
