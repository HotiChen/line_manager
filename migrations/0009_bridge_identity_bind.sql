-- LM-4C+：新好友自助註冊（身分碼 → 綁定票 → POST /bridge/v1/identity/bind）（binding: BRIDGE_DB）
-- 部署新程式之前由人在 D1 Console 對 bridge-db 與 bridge-db-dev 各貼一次整份；
-- 未套用時：身分流程照常（identity/token 不發 bind_ticket），identity/bind 回 503 bridge_not_configured（fail-closed）。
-- 注意：這份檔案在每個資料庫只能整份貼一次（CREATE TABLE 重複套用會明確失敗）。

-- 綁定票：exchange 時（未綁定、連結有 contacts:bind、是這個 OA 的 webhook 會員）先寫一列待用列（ticket_hash 為 NULL，
-- 以身分碼的雜湊為鍵）；產品用身分碼換 ref 時才產生票並寫入票的 SHA-256、把期限改成 30 分鐘。
-- line_user_id 和 contacts 表一樣只供綁定使用，任何回應、audit、log 都不得出現。單次：used_at。
-- bound_ref：這張票新建綁定時的 ref；同一張票＋同一個 ref 在原有效期內重送時回同樣的成功（產品沒收到回應時可安全重送）。
CREATE TABLE identity_bind_tickets (
  code_hash    TEXT PRIMARY KEY,
  ticket_hash  TEXT UNIQUE,
  link_id      TEXT NOT NULL,
  bot_id       TEXT NOT NULL,
  line_user_id TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  used_at      INTEGER,
  bound_ref    TEXT
);
CREATE INDEX idx_identity_bind_tickets_expiry ON identity_bind_tickets (expires_at);
