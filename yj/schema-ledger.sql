-- YJ area: ledger. Extra tables only (the ledger itself is yj_gl in schema.sql).
-- Balance confirmation letters: one row per letter issued (number, period, closing balance as on the letter date).
CREATE TABLE IF NOT EXISTS yj_ledger_letters (
  id TEXT PRIMARY KEY, letter_no TEXT NOT NULL UNIQUE, fy TEXT NOT NULL, party_id TEXT NOT NULL,
  letter_date TEXT NOT NULL, date_from TEXT NOT NULL, date_to TEXT NOT NULL,
  closing INTEGER NOT NULL DEFAULT 0,               -- paise, signed: plus = Dr (party owes us), minus = Cr
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_ledger_letters_party ON yj_ledger_letters (party_id, letter_date);
-- own counter for the letter numbers (BC/2627/0001 ...): next free number per financial year
CREATE TABLE IF NOT EXISTS yj_ledger_letter_seq (
  fy TEXT PRIMARY KEY, next INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
