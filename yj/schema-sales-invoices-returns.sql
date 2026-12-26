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

-- what each returned roll looked like before the credit note, so that cancelling the note puts it back exactly
CREATE TABLE IF NOT EXISTS yj_credit_note_prev (
  id TEXT PRIMARY KEY, cn_id TEXT NOT NULL, roll_id TEXT NOT NULL, grade TEXT, godown_id TEXT, rack_id TEXT, finish_date TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_credit_note_prev_i ON yj_credit_note_prev (cn_id);

-- broker commission taken back by a sales return (one row per return made on an invoice that has a broker, from the release on).
-- Old credit notes have no row and their commission is never changed. The row is kept when the note is cancelled (the note's cancelled flag hides it).
CREATE TABLE IF NOT EXISTS yj_credit_note_broker (
  id TEXT PRIMARY KEY, cn_id TEXT NOT NULL, invoice_id TEXT NOT NULL, broker_id TEXT NOT NULL,
  taxable INTEGER NOT NULL DEFAULT 0,              -- taxable paise returned on the note
  brokerage_rev INTEGER NOT NULL DEFAULT 0,        -- commission paise taken back
  tds_rev INTEGER NOT NULL DEFAULT 0,              -- TDS paise taken back on that commission
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_credit_note_broker_i ON yj_credit_note_broker (invoice_id);
CREATE INDEX IF NOT EXISTS yj_credit_note_broker_c ON yj_credit_note_broker (cn_id);
