-- vouchers-bank-assets: extra table only (CREATE IF NOT EXISTS). Links a fixed-asset purchase / depreciation / sale voucher to its asset.
CREATE TABLE IF NOT EXISTS yj_asset_links (
  id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, voucher_id TEXT NOT NULL, kind TEXT NOT NULL, -- purchase | depreciation | sale | scrap
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_asset_links_a ON yj_asset_links (asset_id);
CREATE INDEX IF NOT EXISTS yj_asset_links_v ON yj_asset_links (voucher_id);
