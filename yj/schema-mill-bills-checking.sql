-- YJ area mill-bills-checking: two small guard tables (no shared table is changed).
-- A mill challan can be on ONE live mill bill, a roll can be on ONE live checking: the primary key stops a second save that races the first.
-- The row is removed when the bill / checking is cancelled (or the line is taken off in an edit).
CREATE TABLE IF NOT EXISTS yj_mill_bill_locks (
  id TEXT PRIMARY KEY,                               -- yj_mill_challans.id
  bill_id TEXT NOT NULL,                             -- yj_purchase_bills.id
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_mill_bill_locks_b ON yj_mill_bill_locks (bill_id);
CREATE TABLE IF NOT EXISTS yj_checking_locks (
  id TEXT PRIMARY KEY,                               -- yj_rolls.id
  checking_id TEXT NOT NULL,                         -- yj_checkings.id
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_checking_locks_c ON yj_checking_locks (checking_id);
