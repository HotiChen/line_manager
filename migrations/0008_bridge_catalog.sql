-- LM-4M：產品預設與連結級的選單能力目錄（binding: BRIDGE_DB）
-- 供 LM 後台 Rich Menu 編輯器、備用訊息與分眾圖文選單直接下拉選用；NULL = 未設定。
-- 部署新程式之前由人在 D1 Console 對 bridge-db 與 bridge-db-dev 各貼一次整份；
-- 未套用時，目錄查詢與更新失敗 → 503 bridge_not_configured（fail-closed）。
-- 注意：這份檔案在每個資料庫只能整份貼一次（ALTER TABLE 重複套用會明確失敗）。

ALTER TABLE products ADD COLUMN catalog_json TEXT;
ALTER TABLE links ADD COLUMN catalog_json TEXT;
