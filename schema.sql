-- Store ERP: one table holds every record, like the claude.ai version.
-- col = collection (products, txns, team ...), id = record id, data = the record as JSON.
-- seq goes up by one on every change; phones and PCs ask "what changed after seq N?" to stay live.
CREATE TABLE IF NOT EXISTS docs (
  col     TEXT NOT NULL,
  id      TEXT NOT NULL,
  data    TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq     INTEGER NOT NULL,
  by      TEXT,
  at      INTEGER,
  PRIMARY KEY (col, id)
);
CREATE INDEX IF NOT EXISTS docs_seq ON docs(seq);
-- Wrong-PIN counter (slows down guessing).
CREATE TABLE IF NOT EXISTS fails (k TEXT PRIMARY KEY, n INTEGER NOT NULL, t INTEGER NOT NULL);
-- Counters (unique piece numbers for aging).
CREATE TABLE IF NOT EXISTS counters (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
-- Challan / order numbers are checked for repeats on every save: an index keeps that quick.
CREATE INDEX IF NOT EXISTS docs_no_lc ON docs(lower(trim(json_extract(data,'$.no')))) WHERE col IN ('txns','po','so');
-- Indexes for the checks that scan all records (login, stock, codes, challan numbers, the activity log).
CREATE INDEX IF NOT EXISTS docs_col_del ON docs(col, deleted);
CREATE INDEX IF NOT EXISTS docs_col_at ON docs(col, at);
DROP INDEX IF EXISTS docs_no;
CREATE INDEX IF NOT EXISTS docs_no ON docs(lower(trim(json_extract(data,'$.no')))) WHERE col IN ('txns','po','so');
CREATE INDEX IF NOT EXISTS docs_prod_code ON docs(lower(trim(json_extract(data,'$.code')))) WHERE col='products';
