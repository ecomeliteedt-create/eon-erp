-- YJ area grey-inward: extra table (never ALTER a shared table).
-- A weaver bill that came with the goods but was NOT auto-posted: the invoice no / date typed in the Grey Inward popup are kept
-- here so the list can show them. The lot stays bill_status = 'pending' (it is in Pending Weaver Bills) until a purchase bill is posted.
CREATE TABLE IF NOT EXISTS yj_grey_bill_notes (
  lot_id TEXT PRIMARY KEY,
  bill_no TEXT NOT NULL, bill_date TEXT, credit_days INTEGER NOT NULL DEFAULT 0, round_off INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
