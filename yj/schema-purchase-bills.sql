-- YJ area purchase-bills: extra table (owned by yj/srv/purchase-bills.js).
-- One row per grey lot on a weaver bill: what the lot looked like at inward, so that cancelling or editing the bill
-- can put the lot's rate back. (yj_purchase_bill_links holds the BILL metres / rate / amount of the same lot.)
CREATE TABLE IF NOT EXISTS yj_weaver_bill_lots (
  id TEXT PRIMARY KEY,                               -- same id as the yj_purchase_bill_links row
  bill_id TEXT NOT NULL, lot_id TEXT NOT NULL,
  inward_mtr INTEGER NOT NULL DEFAULT 0,             -- lot metres at inward (mtr x 100)
  inward_rate INTEGER NOT NULL DEFAULT 0,            -- lot rate before the bill (paise per metre)
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_weaver_bill_lots_b ON yj_weaver_bill_lots (bill_id);
CREATE INDEX IF NOT EXISTS yj_weaver_bill_lots_l ON yj_weaver_bill_lots (lot_id);
