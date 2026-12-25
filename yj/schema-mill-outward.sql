-- YJ area: mill-outward. Extra tables only (CREATE ... IF NOT EXISTS). Shared tables are never altered here.

-- The lines of a CANCELLED mill challan. On cancel the rows leave yj_mill_challan_items (so the TP is free for a new challan:
-- that table has a unique index on tp_id) and are kept here, so the cancelled challan can still be opened and printed.
CREATE TABLE IF NOT EXISTS yj_mill_challan_void_items (
  id TEXT PRIMARY KEY, challan_id TEXT NOT NULL,
  tp_id TEXT, roll_id TEXT, lot_id TEXT,
  mtr INTEGER NOT NULL, rate INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_mill_challan_void_items_c ON yj_mill_challan_void_items (challan_id);

-- One row per roll that is out on a re-process challan right now. The primary key makes a second challan for the same roll
-- fail inside the save (all or nothing). The row is removed when the challan is cancelled / edited, and a stale row
-- (roll no longer in status 'reprocess') is cleared by the next save that picks the roll.
CREATE TABLE IF NOT EXISTS yj_mill_roll_locks (
  roll_id TEXT PRIMARY KEY, challan_id TEXT NOT NULL,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_mill_roll_locks_c ON yj_mill_roll_locks (challan_id);
