-- YJ jobwork: extra tables (area: jobwork). Only CREATE ... IF NOT EXISTS; shared tables are never altered here.

-- What a roll looked like just before a job receipt changed it (metres, design, cost, place).
-- Used only to put the roll back exactly when that receipt is cancelled.
CREATE TABLE IF NOT EXISTS yj_job_roll_prev (
  id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL, roll_id TEXT NOT NULL,
  mtr INTEGER NOT NULL DEFAULT 0, design_id TEXT, cost_rate INTEGER NOT NULL DEFAULT 0,
  godown_id TEXT, rack_id TEXT, finish_date TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_job_roll_prev_r ON yj_job_roll_prev (receipt_id);

-- Always empty. A save puts "INSERT ... SELECT NULL WHERE NOT (condition)" first in its batch: when the condition is false
-- (a roll was taken by another save a moment ago) the NOT NULL rule fails and the whole batch is refused.
CREATE TABLE IF NOT EXISTS yj_job_guard (ok INTEGER NOT NULL, created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
