-- YJ: sales invoices and credit notes (area sales-invoices-returns): one row per roll billed on an invoice.
-- Keeps the amount, rate and cost of each roll so a credit note can take back exactly what was billed for it.
CREATE TABLE IF NOT EXISTS yj_invoice_items (
  id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, line_id TEXT NOT NULL,
  challan_id TEXT, challan_item_id TEXT, roll_id TEXT NOT NULL,
  hsn TEXT, mtr INTEGER NOT NULL DEFAULT 0, rate INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,               -- taxable paise of this roll (after the line discount, pro rata)
  gst_bp INTEGER NOT NULL DEFAULT 0, cost INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_invoice_items_i ON yj_invoice_items (invoice_id);
CREATE INDEX IF NOT EXISTS yj_invoice_items_r ON yj_invoice_items (roll_id);
