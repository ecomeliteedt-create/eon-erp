-- YAMUNAJI CREATION (YJ) module: complete schema. Own D1 database (binding YJ_DB). Everything here is YJ only.
-- RULES (see yj/CONTRACT.md):
--   id          TEXT primary key made by the server (newId('inv') -> 'inv_xxxxxxxxxxxx'); never AUTOINCREMENT.
--   money       INTEGER paise (Rs 1 = 100).            Columns: amount, taxable, cgst, sgst, igst, total, tds, ... and rate.
--   rate        INTEGER paise per metre (Rs 44.44 = 4444).
--   metres      INTEGER metres x 100 (50.25 m = 5025). Columns named mtr or *_mtr. Raw material qty is also x 100.
--   percent     INTEGER basis points (1% = 100; 1.5% = 150; GST 5% = 500; TDS 0.1% = 10). Columns named *_bp.
--   dates       TEXT 'YYYY-MM-DD'. created_at / updated_at: INTEGER milliseconds.
--   flags       INTEGER 0 / 1.   cancelled = 1 keeps the row (documents are never deleted).
--   Every table ends with created_by, created_at, updated_by, updated_at (user id text, ms).

-- ============ company, settings, users, audit, files ============
CREATE TABLE IF NOT EXISTS yj_company (
  id TEXT PRIMARY KEY,                -- always 'YJ'
  name TEXT NOT NULL, code TEXT, address TEXT, city TEXT, pin TEXT, state_code TEXT, state TEXT,
  gstin TEXT, pan TEXT, tan TEXT, phone TEXT, email TEXT, udyam_no TEXT, logo_file TEXT,
  invoice_terms TEXT, jurisdiction TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);

CREATE TABLE IF NOT EXISTS yj_settings (  -- one row per setting; v is JSON. Defaults live in yj/core.js (DEFAULT_SETTINGS)
  k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_by TEXT, updated_at INTEGER);

CREATE TABLE IF NOT EXISTS yj_users (     -- YJ role of an EON user. No row: EON admin = owner, EON viewer = viewer, else accountant
  op TEXT PRIMARY KEY,                    -- EON user id (ops record id)
  name TEXT, role TEXT NOT NULL,          -- owner | accountant | godown | sales | viewer
  active INTEGER NOT NULL DEFAULT 1, last_seen INTEGER,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);

CREATE TABLE IF NOT EXISTS yj_audit (     -- edit log: every add / edit / cancel / delete
  id TEXT PRIMARY KEY, at INTEGER NOT NULL, by TEXT, by_name TEXT,
  action TEXT NOT NULL,                   -- add | edit | cancel | delete | post | lock | setting | login
  screen TEXT, tbl TEXT, row_id TEXT, doc_no TEXT, old_json TEXT, new_json TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS yj_audit_at ON yj_audit (at);
CREATE INDEX IF NOT EXISTS yj_audit_row ON yj_audit (tbl, row_id);

CREATE TABLE IF NOT EXISTS yj_files (     -- scans / photos; data is base64 (max about 1.4 MB per file)
  id TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER, data TEXT NOT NULL, ref_type TEXT, ref_id TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_files_ref ON yj_files (ref_type, ref_id);

CREATE TABLE IF NOT EXISTS yj_series (    -- number series; fy '' = runs on without a yearly reset
  key TEXT NOT NULL, fy TEXT NOT NULL DEFAULT '', next INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (key, fy));
CREATE TABLE IF NOT EXISTS yj_series_def ( -- template per document type, editable in Settings > Other Masters
  key TEXT PRIMARY KEY, label TEXT, template TEXT NOT NULL, -- '{FY}' is replaced by e.g. 2627; with {FY} the series restarts each April
  width INTEGER NOT NULL DEFAULT 4,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);

CREATE TABLE IF NOT EXISTS yj_year_close (
  fy TEXT PRIMARY KEY, closed_at INTEGER, closed_by TEXT, note TEXT);

-- ============ masters ============
CREATE TABLE IF NOT EXISTS yj_parties (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  is_customer INTEGER NOT NULL DEFAULT 0, is_weaver INTEGER NOT NULL DEFAULT 0, is_mill INTEGER NOT NULL DEFAULT 0,
  is_jobber INTEGER NOT NULL DEFAULT 0, is_broker INTEGER NOT NULL DEFAULT 0, is_transport INTEGER NOT NULL DEFAULT 0,
  is_supplier INTEGER NOT NULL DEFAULT 0, -- other supplier (expenses, raw material)
  gstin TEXT, pan TEXT, address TEXT, city TEXT, pin TEXT, state_code TEXT, state TEXT, phone TEXT, email TEXT, contact TEXT,
  credit_days INTEGER NOT NULL DEFAULT 0,          -- dhara
  interest_on INTEGER NOT NULL DEFAULT 0, interest_bp INTEGER NOT NULL DEFAULT 0,  -- % per month in bp (1.5% = 150)
  credit_limit INTEGER NOT NULL DEFAULT 0,         -- paise; 0 = no limit
  broker_id TEXT, brokerage_bp INTEGER NOT NULL DEFAULT 0,
  msme INTEGER NOT NULL DEFAULT 0, udyam_no TEXT, msme_agreement INTEGER NOT NULL DEFAULT 1, -- 1 = written agreement (45 days), 0 = 15 days
  tds_section TEXT, tds_kind TEXT,                 -- tds_kind: individual | other
  allowed_shortage_bp INTEGER,                     -- mill / jobber; NULL = use the setting
  bank_name TEXT, bank_ac TEXT, bank_ifsc TEXT, transporter_id TEXT,
  notes TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_parties_name ON yj_parties (name);
CREATE UNIQUE INDEX IF NOT EXISTS yj_parties_gstin ON yj_parties (gstin) WHERE gstin IS NOT NULL AND gstin <> '';

CREATE TABLE IF NOT EXISTS yj_party_rates (        -- mill / jobber process rates
  id TEXT PRIMARY KEY, party_id TEXT NOT NULL, process_id TEXT NOT NULL, rate INTEGER NOT NULL DEFAULT 0,
  basis TEXT NOT NULL DEFAULT 'grey',              -- grey | finish  (jobber: sent | received use the same two words: grey = sent, finish = received)
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS yj_party_rates_u ON yj_party_rates (party_id, process_id);

CREATE TABLE IF NOT EXISTS yj_qualities (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, width TEXT, hsn TEXT, gst_bp INTEGER NOT NULL DEFAULT 500, unit TEXT NOT NULL DEFAULT 'MTR',
  active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_colours (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_designs (
  id TEXT PRIMARY KEY, design_no TEXT NOT NULL UNIQUE, name TEXT, photo_file TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_processes (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, for_type TEXT NOT NULL DEFAULT 'mill', -- mill | job
  rate INTEGER NOT NULL DEFAULT 0, hsn TEXT, gst_bp INTEGER NOT NULL DEFAULT 500, active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_hsn (
  hsn TEXT PRIMARY KEY, description TEXT, gst_bp INTEGER NOT NULL DEFAULT 500, from_date TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_godowns (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, address TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_racks (
  id TEXT PRIMARY KEY, godown_id TEXT NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS yj_racks_u ON yj_racks (godown_id, name);
CREATE TABLE IF NOT EXISTS yj_banks (               -- company bank accounts; each has its own ledger (yj_ledgers.kind = 'bank')
  id TEXT PRIMARY KEY, bank_name TEXT NOT NULL, ac_no TEXT, ifsc TEXT, branch TEXT, on_invoice INTEGER NOT NULL DEFAULT 0,
  ledger_id TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_terms (
  id TEXT PRIMARY KEY, doc_type TEXT NOT NULL, body TEXT, -- doc_type: invoice | sale_challan | mill_challan | job_challan
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);

CREATE TABLE IF NOT EXISTS yj_ledger_groups (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, parent_id TEXT,
  nature TEXT NOT NULL,                             -- asset | liability | income | expense
  system INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_ledgers (             -- ids of system ledgers are fixed codes: see LED in yj/core.js
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, group_id TEXT NOT NULL,
  opening_dr INTEGER NOT NULL DEFAULT 0, opening_cr INTEGER NOT NULL DEFAULT 0, -- opening of the first year in the books
  kind TEXT,                                        -- bank | cash | debtors | creditors | NULL
  gst_on INTEGER NOT NULL DEFAULT 0, tds_on INTEGER NOT NULL DEFAULT 0,
  system INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_tax_rules (           -- TDS sections and other dated rules (GST % is per quality / HSN)
  id TEXT PRIMARY KEY, kind TEXT NOT NULL,          -- tds
  code TEXT NOT NULL, name TEXT,                    -- 194C, 194Q, 194H (editable: new Act renumbers)
  rate_ind_bp INTEGER NOT NULL DEFAULT 0, rate_other_bp INTEGER NOT NULL DEFAULT 0,
  threshold_single INTEGER NOT NULL DEFAULT 0, threshold_year INTEGER NOT NULL DEFAULT 0, -- paise
  from_date TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_tax_rules_code ON yj_tax_rules (kind, code, from_date);

-- ============ general ledger, bills (open items), allocations ============
CREATE TABLE IF NOT EXISTS yj_gl (                  -- every posting. Written ONLY through post() in yj/core.js (debit = credit per call)
  id TEXT PRIMARY KEY, entry_id TEXT NOT NULL,      -- one post() call = one entry_id
  date TEXT NOT NULL, fy TEXT NOT NULL,
  vtype TEXT NOT NULL,                              -- Sales, Purchase, Mill Bill, Job Bill, Receipt, Payment, Journal, Contra, Expense, Debit Note, Credit Note, Interest, Depreciation, Opening, Stock Adj
  vno TEXT,                                         -- voucher / document number shown in the ledger
  ledger_id TEXT NOT NULL,                          -- yj_ledgers.id (a party posting uses L_DEBTORS or L_CREDITORS + party_id)
  party_id TEXT,
  dr INTEGER NOT NULL DEFAULT 0, cr INTEGER NOT NULL DEFAULT 0,
  narration TEXT,
  src_type TEXT NOT NULL, src_id TEXT NOT NULL,     -- the document that made it (table short name + id), so a click opens it
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_gl_ledger ON yj_gl (ledger_id, date);
CREATE INDEX IF NOT EXISTS yj_gl_party ON yj_gl (party_id, date);
CREATE INDEX IF NOT EXISTS yj_gl_src ON yj_gl (src_type, src_id);
CREATE INDEX IF NOT EXISTS yj_gl_date ON yj_gl (date);

CREATE TABLE IF NOT EXISTS yj_bills (               -- the open-item register: every amount a party owes us (R) or we owe a party (P)
  id TEXT PRIMARY KEY,
  side TEXT NOT NULL,                               -- R = receivable, P = payable
  party_id TEXT NOT NULL,
  doc_type TEXT NOT NULL,                           -- invoice | interest_note | opening | weaver_bill | mill_bill | jobber_bill | expense | brokerage | cheque_return
  doc_id TEXT, doc_no TEXT NOT NULL, doc_date TEXT NOT NULL,
  credit_days INTEGER NOT NULL DEFAULT 0, due_date TEXT NOT NULL,
  amount INTEGER NOT NULL,                          -- bill amount (payable side: net of TDS deducted on the bill)
  interest_bp INTEGER NOT NULL DEFAULT 0,           -- % per month copied from the party / invoice; 0 = no interest
  broker_id TEXT,
  itc INTEGER NOT NULL DEFAULT 0,                   -- P side: input GST on this bill (for the 180-day reversal list)
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_bills_party ON yj_bills (party_id, side);
CREATE INDEX IF NOT EXISTS yj_bills_doc ON yj_bills (doc_type, doc_id);
CREATE INDEX IF NOT EXISTS yj_bills_due ON yj_bills (side, due_date);

CREATE TABLE IF NOT EXISTS yj_allocs (              -- what reduced a bill. pending = bill.amount - SUM(allocs.amount)
  id TEXT PRIMARY KEY, bill_id TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,                               -- payment | discount | rate_diff | tds | credit_note | debit_note | on_account | write_off
  amount INTEGER NOT NULL,
  src_type TEXT NOT NULL, src_id TEXT NOT NULL,     -- voucher | credit_note | debit_note ...
  src_no TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_allocs_bill ON yj_allocs (bill_id);
CREATE INDEX IF NOT EXISTS yj_allocs_src ON yj_allocs (src_type, src_id);

-- ============ stock movements (the only source for stock reports) ============
CREATE TABLE IF NOT EXISTS yj_stock_moves (         -- written ONLY through move() in yj/core.js
  id TEXT PRIMARY KEY, date TEXT NOT NULL,
  item_type TEXT NOT NULL,                          -- tp | roll
  item_id TEXT NOT NULL,
  from_stage TEXT,                                  -- NULL = comes into the books. Stages: grey | mill | rfd | finish | jobber | sample | sold | weaver_return | shortage | adjust
  to_stage TEXT,                                    -- NULL never; leaving the books = sold / weaver_return / shortage / adjust
  mtr INTEGER NOT NULL,
  quality_id TEXT, party_id TEXT,                   -- party the goods are with (mill, jobber, customer) when relevant
  ref_type TEXT, ref_id TEXT,                       -- holder document: mill_challan | job_challan | grey_lot | sample ...
  doc_type TEXT NOT NULL, doc_id TEXT NOT NULL, doc_no TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_stock_moves_item ON yj_stock_moves (item_type, item_id);
CREATE INDEX IF NOT EXISTS yj_stock_moves_doc ON yj_stock_moves (doc_type, doc_id);
CREATE INDEX IF NOT EXISTS yj_stock_moves_date ON yj_stock_moves (date);

CREATE TABLE IF NOT EXISTS yj_cost_items (          -- extra cost on a lot / challan (process charge, freight, debit note = minus)
  id TEXT PRIMARY KEY, date TEXT NOT NULL,
  ref_type TEXT NOT NULL, ref_id TEXT NOT NULL,     -- grey_lot | mill_challan | job_challan
  kind TEXT NOT NULL,                               -- mill | job | freight | debit_note | other
  amount INTEGER NOT NULL,                          -- paise; debit notes are negative
  src_type TEXT, src_id TEXT, note TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_cost_items_ref ON yj_cost_items (ref_type, ref_id);
CREATE INDEX IF NOT EXISTS yj_cost_items_src ON yj_cost_items (src_type, src_id);

-- ============ grey inward, weaver bills, grey returns ============
CREATE TABLE IF NOT EXISTS yj_grey_lots (
  id TEXT PRIMARY KEY, lot_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
  weaver_id TEXT NOT NULL, challan_no TEXT NOT NULL, quality_id TEXT NOT NULL,
  rate INTEGER NOT NULL DEFAULT 0,                  -- grey rate; corrected when the bill has another rate
  godown_id TEXT, rack_id TEXT, broker_id TEXT, transport_id TEXT, lr_no TEXT, vehicle TEXT, remarks TEXT,
  hsn TEXT, gst_bp INTEGER NOT NULL DEFAULT 500, purchase_type TEXT, payment_terms TEXT,
  bill_status TEXT NOT NULL DEFAULT 'pending',      -- pending | received
  bill_id TEXT,                                     -- yj_purchase_bills.id when received
  tp_count INTEGER NOT NULL DEFAULT 0, total_mtr INTEGER NOT NULL DEFAULT 0,
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS yj_grey_lots_ch ON yj_grey_lots (weaver_id, challan_no) WHERE cancelled = 0;
CREATE INDEX IF NOT EXISTS yj_grey_lots_bill ON yj_grey_lots (bill_status);

CREATE TABLE IF NOT EXISTS yj_grey_tps (            -- one taka / TP
  id TEXT PRIMARY KEY, lot_id TEXT NOT NULL, tp_no TEXT NOT NULL, mtr INTEGER NOT NULL,
  stage TEXT NOT NULL DEFAULT 'grey',               -- grey | mill | returned | adjust
  mill_challan_id TEXT, rack_id TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS yj_grey_tps_u ON yj_grey_tps (lot_id, tp_no);
CREATE INDEX IF NOT EXISTS yj_grey_tps_stage ON yj_grey_tps (stage);
CREATE INDEX IF NOT EXISTS yj_grey_tps_ch ON yj_grey_tps (mill_challan_id);

CREATE TABLE IF NOT EXISTS yj_purchase_bills (      -- weaver (grey), mill, jobber and expense / raw material bills
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,                               -- grey | mill | jobber | expense | rm
  party_id TEXT NOT NULL, bill_no TEXT NOT NULL, bill_date TEXT NOT NULL,
  basis TEXT,                                       -- mill / jobber: grey | finish
  mtr INTEGER NOT NULL DEFAULT 0, rate INTEGER NOT NULL DEFAULT 0,
  hsn TEXT, gst_bp INTEGER NOT NULL DEFAULT 0,
  taxable INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, igst INTEGER NOT NULL DEFAULT 0,
  round_off INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,                 -- taxable + gst + round_off
  tds_section TEXT, tds_bp INTEGER NOT NULL DEFAULT 0, tds INTEGER NOT NULL DEFAULT 0,
  dn_amount INTEGER NOT NULL DEFAULT 0,             -- less shortage debit note(s) raised with this bill
  net_payable INTEGER NOT NULL DEFAULT 0,           -- total - tds - dn_amount
  credit_days INTEGER NOT NULL DEFAULT 0, due_date TEXT,
  scan_file TEXT, remarks TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS yj_purchase_bills_u ON yj_purchase_bills (party_id, bill_no, type) WHERE cancelled = 0;
CREATE INDEX IF NOT EXISTS yj_purchase_bills_date ON yj_purchase_bills (type, bill_date);
CREATE TABLE IF NOT EXISTS yj_purchase_bill_links (
  id TEXT PRIMARY KEY, bill_id TEXT NOT NULL,
  ref_type TEXT NOT NULL, ref_id TEXT NOT NULL,     -- grey_lot | mill_challan | job_challan
  mtr INTEGER NOT NULL DEFAULT 0, rate INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_purchase_bill_links_b ON yj_purchase_bill_links (bill_id);
CREATE INDEX IF NOT EXISTS yj_purchase_bill_links_r ON yj_purchase_bill_links (ref_type, ref_id);

CREATE TABLE IF NOT EXISTS yj_debit_notes (         -- on weaver (return / rate difference / short), on mill or jobber (shortage, quality claim)
  id TEXT PRIMARY KEY, dn_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL, party_id TEXT NOT NULL,
  kind TEXT NOT NULL,                               -- grey_return | rate_diff | short | mill_shortage | job_shortage | quality
  reason TEXT,
  lot_id TEXT, ref_type TEXT, ref_id TEXT,          -- grey lot; or mill_challan / job_challan / purchase_bill
  bill_id TEXT,                                     -- purchase bill it is adjusted against (if any)
  mtr INTEGER NOT NULL DEFAULT 0, rate INTEGER NOT NULL DEFAULT 0,
  gst_bp INTEGER NOT NULL DEFAULT 0,
  taxable INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, igst INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  eway_no TEXT, status TEXT NOT NULL DEFAULT 'open',-- open | accepted | adjusted
  remarks TEXT, cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_debit_notes_party ON yj_debit_notes (party_id, date);
CREATE TABLE IF NOT EXISTS yj_debit_note_lines (
  id TEXT PRIMARY KEY, dn_id TEXT NOT NULL, tp_id TEXT, roll_id TEXT,
  mtr INTEGER NOT NULL DEFAULT 0, rate INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_debit_note_lines_d ON yj_debit_note_lines (dn_id);

-- ============ mill outward, RFD receive, checking ============
CREATE TABLE IF NOT EXISTS yj_mill_challans (
  id TEXT PRIMARY KEY, challan_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'fresh',               -- fresh (TPs) | reprocess (rolls back to the mill)
  mill_id TEXT NOT NULL, process_id TEXT, quality_id TEXT,
  colour_instr TEXT, instructions TEXT, vehicle TEXT, driver TEXT,
  eway_no TEXT, expected_date TEXT,
  allowed_shortage_bp INTEGER NOT NULL DEFAULT 0, rate INTEGER NOT NULL DEFAULT 0, rate_basis TEXT NOT NULL DEFAULT 'grey',
  item_count INTEGER NOT NULL DEFAULT 0,
  sent_mtr INTEGER NOT NULL DEFAULT 0,              -- always = SUM(yj_mill_challan_items.mtr)
  grey_value INTEGER NOT NULL DEFAULT 0,            -- SUM(item mtr x lot rate) at save
  status TEXT NOT NULL DEFAULT 'open',              -- open | part | closed
  closed_date TEXT, bill_id TEXT, remarks TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_mill_challans_mill ON yj_mill_challans (mill_id, date);
CREATE INDEX IF NOT EXISTS yj_mill_challans_st ON yj_mill_challans (status);
CREATE TABLE IF NOT EXISTS yj_mill_challan_items (
  id TEXT PRIMARY KEY, challan_id TEXT NOT NULL,
  tp_id TEXT, roll_id TEXT,                         -- fresh: tp_id; reprocess: roll_id
  lot_id TEXT, mtr INTEGER NOT NULL, rate INTEGER NOT NULL DEFAULT 0, -- rate = grey rate (tp) or cost rate (roll)
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_mill_challan_items_c ON yj_mill_challan_items (challan_id);
CREATE UNIQUE INDEX IF NOT EXISTS yj_mill_challan_items_tp ON yj_mill_challan_items (tp_id) WHERE tp_id IS NOT NULL; -- a TP goes on one mill challan only

CREATE TABLE IF NOT EXISTS yj_rfd_receipts (        -- mill receive; one row per part receipt
  id TEXT PRIMARY KEY, rfd_lot_no TEXT NOT NULL UNIQUE, -- YJ-RFD-YJMC04-A, -B, ...
  challan_id TEXT NOT NULL, suffix TEXT NOT NULL, date TEXT NOT NULL,
  mill_challan_no TEXT,                             -- the mill's own challan number
  mode TEXT NOT NULL DEFAULT 'part',                -- part | close
  godown_id TEXT, rack_id TEXT,
  roll_count INTEGER NOT NULL DEFAULT 0, received_mtr INTEGER NOT NULL DEFAULT 0,
  checked INTEGER NOT NULL DEFAULT 0, remarks TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_rfd_receipts_c ON yj_rfd_receipts (challan_id);

CREATE TABLE IF NOT EXISTS yj_rolls (               -- one finished roll, from mill receive until sold
  id TEXT PRIMARY KEY, roll_no TEXT NOT NULL UNIQUE, barcode TEXT,
  src_type TEXT NOT NULL,                           -- rfd | job | sale_return | opening | cut
  receipt_id TEXT,                                  -- yj_rfd_receipts.id
  mill_challan_id TEXT, rfd_lot_no TEXT,
  parent_roll_id TEXT,                              -- cut roll / job re-make
  quality_id TEXT, colour_id TEXT, colour_text TEXT, design_id TEXT,
  grade TEXT,                                       -- fresh | second | damage | cut ; NULL until checked
  received_mtr INTEGER NOT NULL DEFAULT 0,          -- as received from the mill
  mtr INTEGER NOT NULL DEFAULT 0,                   -- current metres (checked metres after checking)
  cost_rate INTEGER NOT NULL DEFAULT 0,             -- cost per metre, paise
  godown_id TEXT, rack_id TEXT,
  status TEXT NOT NULL DEFAULT 'checking',          -- checking | free | booked | job | sample | sold | reprocess | gone
  booked_order_id TEXT, booked_party_id TEXT,
  job_challan_id TEXT, sample_id TEXT, sale_challan_id TEXT,
  finish_date TEXT,                                 -- the day it came into finish stock (age counts from here)
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_rolls_status ON yj_rolls (status);
CREATE INDEX IF NOT EXISTS yj_rolls_receipt ON yj_rolls (receipt_id);
CREATE INDEX IF NOT EXISTS yj_rolls_q ON yj_rolls (quality_id, colour_id, grade);
CREATE INDEX IF NOT EXISTS yj_rolls_barcode ON yj_rolls (barcode);

CREATE TABLE IF NOT EXISTS yj_checkings (
  id TEXT PRIMARY KEY, check_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'mill',                -- mill | job (job re-check)
  receipt_id TEXT, job_receipt_id TEXT,
  checker TEXT, godown_id TEXT, rack_id TEXT,
  roll_count INTEGER NOT NULL DEFAULT 0, received_mtr INTEGER NOT NULL DEFAULT 0, checked_mtr INTEGER NOT NULL DEFAULT 0,
  remarks TEXT, cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_checking_lines (
  id TEXT PRIMARY KEY, checking_id TEXT NOT NULL, roll_id TEXT NOT NULL,
  received_mtr INTEGER NOT NULL DEFAULT 0, checked_mtr INTEGER NOT NULL DEFAULT 0,
  grade TEXT NOT NULL, defect TEXT, responsible TEXT, -- responsible: weaver | mill | jobber | NULL
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_checking_lines_c ON yj_checking_lines (checking_id);
CREATE INDEX IF NOT EXISTS yj_checking_lines_r ON yj_checking_lines (roll_id);

-- ============ job work ============
CREATE TABLE IF NOT EXISTS yj_job_challans (
  id TEXT PRIMARY KEY, challan_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
  jobber_id TEXT NOT NULL, process_id TEXT, design_id TEXT, design_text TEXT,
  rate INTEGER NOT NULL DEFAULT 0, rate_basis TEXT NOT NULL DEFAULT 'grey', -- grey = sent mtr | finish = received mtr
  expected_date TEXT, eway_no TEXT, allowed_shortage_bp INTEGER NOT NULL DEFAULT 0, vehicle TEXT, remarks TEXT,
  item_count INTEGER NOT NULL DEFAULT 0, sent_mtr INTEGER NOT NULL DEFAULT 0, sent_value INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',              -- open | part | closed
  closed_date TEXT, bill_id TEXT, cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_job_challans_j ON yj_job_challans (jobber_id, date);
CREATE TABLE IF NOT EXISTS yj_job_challan_items (
  id TEXT PRIMARY KEY, challan_id TEXT NOT NULL, roll_id TEXT NOT NULL, mtr INTEGER NOT NULL, rate INTEGER NOT NULL DEFAULT 0, -- rate = roll cost rate when sent
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_job_challan_items_c ON yj_job_challan_items (challan_id);
CREATE TABLE IF NOT EXISTS yj_job_receipts (
  id TEXT PRIMARY KEY, receipt_no TEXT NOT NULL UNIQUE, challan_id TEXT NOT NULL, suffix TEXT NOT NULL, date TEXT NOT NULL,
  jobber_challan_no TEXT, mode TEXT NOT NULL DEFAULT 'part', -- part | close
  godown_id TEXT, rack_id TEXT,
  roll_count INTEGER NOT NULL DEFAULT 0, received_mtr INTEGER NOT NULL DEFAULT 0,
  recheck INTEGER NOT NULL DEFAULT 0, checked INTEGER NOT NULL DEFAULT 0, remarks TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_job_receipts_c ON yj_job_receipts (challan_id);
CREATE TABLE IF NOT EXISTS yj_job_receipt_items (
  id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL, roll_id TEXT NOT NULL, -- the same roll comes back (same yj_rolls row, new metres / design)
  sent_mtr INTEGER NOT NULL DEFAULT 0, mtr INTEGER NOT NULL DEFAULT 0, shortage_mtr INTEGER NOT NULL DEFAULT 0,
  design_id TEXT, recheck INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_job_receipt_items_r ON yj_job_receipt_items (receipt_id);

-- ============ inventory: samples, physical check, raw material ============
CREATE TABLE IF NOT EXISTS yj_samples (
  id TEXT PRIMARY KEY, sample_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
  customer_id TEXT NOT NULL, broker_id TEXT, expected_date TEXT, eway_no TEXT, remarks TEXT,
  roll_count INTEGER NOT NULL DEFAULT 0, mtr INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'out',               -- out | returned | sold | part
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_sample_items (
  id TEXT PRIMARY KEY, sample_id TEXT NOT NULL, roll_id TEXT NOT NULL, mtr INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'out',               -- out | returned | sold
  closed_date TEXT, sale_challan_id TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_sample_items_s ON yj_sample_items (sample_id);
CREATE TABLE IF NOT EXISTS yj_roll_transfers (      -- godown / rack transfer log (no stage change)
  id TEXT PRIMARY KEY, date TEXT NOT NULL, roll_id TEXT NOT NULL,
  from_godown_id TEXT, from_rack_id TEXT, to_godown_id TEXT, to_rack_id TEXT, note TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_stock_checks (
  id TEXT PRIMARY KEY, check_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL, godown_id TEXT,
  stock_type TEXT NOT NULL DEFAULT 'finish',        -- finish | grey
  checked_by TEXT, status TEXT NOT NULL DEFAULT 'open', -- open | finished | posted
  approved_by TEXT, posted_at INTEGER, remarks TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_stock_check_items (
  id TEXT PRIMARY KEY, check_id TEXT NOT NULL,
  item_id TEXT, item_no TEXT NOT NULL,              -- roll / TP id (NULL = found but not in the books) and its number
  quality_id TEXT, colour_id TEXT,
  book_mtr INTEGER NOT NULL DEFAULT 0, book_rack_id TEXT,
  scanned INTEGER NOT NULL DEFAULT 0, found_rack_id TEXT, found_mtr INTEGER, scanned_at INTEGER,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_stock_check_items_c ON yj_stock_check_items (check_id);
CREATE TABLE IF NOT EXISTS yj_rm_items (            -- raw material items (colour, chemical, packing ...)
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, unit TEXT NOT NULL DEFAULT 'KG', hsn TEXT, gst_bp INTEGER NOT NULL DEFAULT 0,
  min_qty INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_rm_moves (            -- raw material stock = SUM(qty) (in +, out -)
  id TEXT PRIMARY KEY, date TEXT NOT NULL, item_id TEXT NOT NULL,
  type TEXT NOT NULL,                               -- in | out | adjust
  qty INTEGER NOT NULL,                             -- x 100, signed
  rate INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL DEFAULT 0,
  party_id TEXT, bill_no TEXT, bill_id TEXT, remarks TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_rm_moves_i ON yj_rm_moves (item_id, date);

-- ============ sales ============
CREATE TABLE IF NOT EXISTS yj_sales_orders (
  id TEXT PRIMARY KEY, order_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
  customer_id TEXT NOT NULL, broker_id TEXT, delivery_date TEXT,
  credit_days INTEGER NOT NULL DEFAULT 0, interest_bp INTEGER NOT NULL DEFAULT 0, remarks TEXT,
  qty_mtr INTEGER NOT NULL DEFAULT 0, delivered_mtr INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',              -- open | part | closed | cancelled
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_sales_orders_c ON yj_sales_orders (customer_id, date);
CREATE TABLE IF NOT EXISTS yj_sales_order_lines (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL, quality_id TEXT, colour_id TEXT, design_id TEXT,
  qty_mtr INTEGER NOT NULL DEFAULT 0, rate INTEGER NOT NULL DEFAULT 0, delivered_mtr INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_sales_order_lines_o ON yj_sales_order_lines (order_id);
-- roll booking = yj_rolls.status 'booked' + booked_order_id + booked_party_id

CREATE TABLE IF NOT EXISTS yj_sale_challans (
  id TEXT PRIMARY KEY, challan_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
  customer_id TEXT NOT NULL, ship_to TEXT, order_id TEXT, transport_id TEXT, lr_no TEXT, vehicle TEXT, broker_id TEXT,
  eway_no TEXT, remarks TEXT,
  roll_count INTEGER NOT NULL DEFAULT 0, mtr INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL DEFAULT 0, -- amount = estimate (mtr x rate)
  status TEXT NOT NULL DEFAULT 'unbilled',          -- unbilled | billed
  invoice_id TEXT, cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_sale_challans_c ON yj_sale_challans (customer_id, date);
CREATE INDEX IF NOT EXISTS yj_sale_challans_s ON yj_sale_challans (status);
CREATE TABLE IF NOT EXISTS yj_sale_challan_items (
  id TEXT PRIMARY KEY, challan_id TEXT NOT NULL, roll_id TEXT NOT NULL,
  quality_id TEXT, colour_id TEXT, design_id TEXT,
  mtr INTEGER NOT NULL, rate INTEGER NOT NULL DEFAULT 0, cost_rate INTEGER NOT NULL DEFAULT 0, order_line_id TEXT,
  returned_mtr INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_sale_challan_items_c ON yj_sale_challan_items (challan_id);
CREATE INDEX IF NOT EXISTS yj_sale_challan_items_r ON yj_sale_challan_items (roll_id);

CREATE TABLE IF NOT EXISTS yj_invoices (
  id TEXT PRIMARY KEY, invoice_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
  customer_id TEXT NOT NULL, broker_id TEXT, brokerage_bp INTEGER NOT NULL DEFAULT 0, brokerage INTEGER NOT NULL DEFAULT 0,
  credit_days INTEGER NOT NULL DEFAULT 0, due_date TEXT NOT NULL, interest_bp INTEGER NOT NULL DEFAULT 0,
  bank_id TEXT, terms TEXT, pos_state_code TEXT,    -- place of supply; decides CGST+SGST or IGST
  transport_id TEXT, lr_no TEXT, vehicle TEXT,
  roll_count INTEGER NOT NULL DEFAULT 0, mtr INTEGER NOT NULL DEFAULT 0,
  gross INTEGER NOT NULL DEFAULT 0, discount INTEGER NOT NULL DEFAULT 0, taxable INTEGER NOT NULL DEFAULT 0,
  cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, igst INTEGER NOT NULL DEFAULT 0,
  round_off INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
  cost_total INTEGER NOT NULL DEFAULT 0,            -- SUM(mtr x roll cost); profit = taxable - cost_total
  irn TEXT, ack_no TEXT, ack_date TEXT, qr TEXT,
  irn_status TEXT NOT NULL DEFAULT 'pending',       -- na | pending | done | cancelled
  eway_no TEXT, eway_date TEXT, eway_valid TEXT,
  eway_status TEXT NOT NULL DEFAULT 'na',           -- na | pending | done
  remarks TEXT, status TEXT NOT NULL DEFAULT 'posted', -- posted | cancelled
  cancel_reason TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_invoices_c ON yj_invoices (customer_id, date);
CREATE INDEX IF NOT EXISTS yj_invoices_d ON yj_invoices (date);
CREATE TABLE IF NOT EXISTS yj_invoice_lines (
  id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, challan_id TEXT,
  quality_id TEXT, colour_id TEXT, design_id TEXT, description TEXT, hsn TEXT,
  rolls INTEGER NOT NULL DEFAULT 0, mtr INTEGER NOT NULL DEFAULT 0, rate INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL DEFAULT 0, -- amount = taxable of the line
  gst_bp INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, igst INTEGER NOT NULL DEFAULT 0,
  cost INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_invoice_lines_i ON yj_invoice_lines (invoice_id);

CREATE TABLE IF NOT EXISTS yj_credit_notes (        -- sale return / rate difference
  id TEXT PRIMARY KEY, cn_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
  customer_id TEXT NOT NULL, invoice_id TEXT,
  kind TEXT NOT NULL DEFAULT 'return',              -- return | rate_diff | quality
  reason TEXT, remarks TEXT,
  roll_count INTEGER NOT NULL DEFAULT 0, mtr INTEGER NOT NULL DEFAULT 0,
  taxable INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, igst INTEGER NOT NULL DEFAULT 0,
  round_off INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
  irn TEXT, ack_no TEXT, ack_date TEXT, irn_status TEXT NOT NULL DEFAULT 'pending',
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_credit_notes_c ON yj_credit_notes (customer_id, date);
CREATE TABLE IF NOT EXISTS yj_credit_note_lines (
  id TEXT PRIMARY KEY, cn_id TEXT NOT NULL, invoice_line_id TEXT, roll_id TEXT, -- roll_id: the roll that came back (same yj_rolls row goes back to finish)
  hsn TEXT, mtr INTEGER NOT NULL DEFAULT 0, rate INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL DEFAULT 0, gst_bp INTEGER NOT NULL DEFAULT 0,
  grade TEXT, godown_id TEXT, rack_id TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_credit_note_lines_c ON yj_credit_note_lines (cn_id);

-- ============ finance ============
CREATE TABLE IF NOT EXISTS yj_vouchers (            -- receipt | payment | journal | contra | expense
  id TEXT PRIMARY KEY, vtype TEXT NOT NULL, voucher_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL,
  party_id TEXT, broker_id TEXT,
  bank_ledger_id TEXT,                              -- the cash / bank ledger (receipt: Dr, payment / expense: Cr; contra: from)
  to_ledger_id TEXT,                                -- contra: to ; expense: the expense ledger
  mode TEXT,                                        -- cash | cheque | neft | rtgs | upi | other
  amount INTEGER NOT NULL DEFAULT 0,                -- money that moved
  cheque_no TEXT, cheque_date TEXT, is_pdc INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0, rate_diff INTEGER NOT NULL DEFAULT 0,
  tds INTEGER NOT NULL DEFAULT 0, tds_section TEXT,
  on_account INTEGER NOT NULL DEFAULT 0,            -- part not adjusted against any bill
  bill_no TEXT, taxable INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, igst INTEGER NOT NULL DEFAULT 0, -- expense
  cost_ref_type TEXT, cost_ref_id TEXT,             -- expense added to a lot / challan cost
  scan_file TEXT, bank_line_id TEXT, narration TEXT,
  status TEXT NOT NULL DEFAULT 'posted',            -- posted | pdc (not yet in the bank) | returned | cancelled
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_vouchers_t ON yj_vouchers (vtype, date);
CREATE INDEX IF NOT EXISTS yj_vouchers_p ON yj_vouchers (party_id, date);
CREATE TABLE IF NOT EXISTS yj_voucher_lines (       -- journal / expense lines as entered (the GL rows are in yj_gl)
  id TEXT PRIMARY KEY, voucher_id TEXT NOT NULL, ledger_id TEXT NOT NULL, party_id TEXT,
  dr INTEGER NOT NULL DEFAULT 0, cr INTEGER NOT NULL DEFAULT 0, narration TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_voucher_lines_v ON yj_voucher_lines (voucher_id);

CREATE TABLE IF NOT EXISTS yj_cheques (             -- PDC / cheque register (received and issued)
  id TEXT PRIMARY KEY, direction TEXT NOT NULL,     -- received | issued
  voucher_id TEXT, party_id TEXT, cheque_no TEXT, bank_name TEXT, cheque_date TEXT, amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'in_hand',           -- in_hand | deposited | cleared | returned
  deposit_ledger_id TEXT, deposit_date TEXT, clear_date TEXT, return_date TEXT, return_reason TEXT, bank_charges INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_cheques_s ON yj_cheques (status, cheque_date);

CREATE TABLE IF NOT EXISTS yj_bank_imports (
  id TEXT PRIMARY KEY, bank_ledger_id TEXT NOT NULL, file_name TEXT, file_hash TEXT UNIQUE,
  period_from TEXT, period_to TEXT, closing_balance INTEGER, line_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_bank_lines (
  id TEXT PRIMARY KEY, import_id TEXT NOT NULL, bank_ledger_id TEXT NOT NULL,
  date TEXT NOT NULL, narration TEXT, ref_no TEXT,
  withdrawal INTEGER NOT NULL DEFAULT 0, deposit INTEGER NOT NULL DEFAULT 0, balance INTEGER,
  line_hash TEXT NOT NULL UNIQUE,                   -- bank + date + ref + amounts + narration + position among equal lines: the same line never loads twice
  party_id TEXT, ledger_id TEXT, voucher_id TEXT, alloc_json TEXT,
  status TEXT NOT NULL DEFAULT 'new',               -- new | matched | posted | cleared | ignored
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_bank_lines_i ON yj_bank_lines (import_id);
CREATE INDEX IF NOT EXISTS yj_bank_lines_s ON yj_bank_lines (status);
CREATE TABLE IF NOT EXISTS yj_bank_rules (          -- remembered narration keyword -> ledger / party
  id TEXT PRIMARY KEY, keyword TEXT NOT NULL UNIQUE, ledger_id TEXT, party_id TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);

CREATE TABLE IF NOT EXISTS yj_assets (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, group_name TEXT, purchase_date TEXT, bill_no TEXT,
  cost INTEGER NOT NULL DEFAULT 0, dep_bp INTEGER NOT NULL DEFAULT 0, method TEXT NOT NULL DEFAULT 'wdv', -- wdv | slm
  dep_total INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',            -- active | sold | scrapped
  sold_date TEXT, sold_amount INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_asset_dep (
  id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, fy TEXT NOT NULL, amount INTEGER NOT NULL DEFAULT 0, voucher_id TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS yj_asset_dep_u ON yj_asset_dep (asset_id, fy);

CREATE TABLE IF NOT EXISTS yj_interest_notes (      -- interest debit note on a customer
  id TEXT PRIMARY KEY, note_no TEXT NOT NULL UNIQUE, date TEXT NOT NULL, party_id TEXT NOT NULL,
  period_from TEXT, period_to TEXT,
  amount INTEGER NOT NULL DEFAULT 0, gst INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
  remarks TEXT, status TEXT NOT NULL DEFAULT 'posted', -- posted | waived | cancelled
  waive_reason TEXT, waived_by TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_interest_note_lines (
  id TEXT PRIMARY KEY, note_id TEXT NOT NULL, bill_id TEXT NOT NULL, bill_no TEXT,
  due_date TEXT, upto_date TEXT, overdue_amount INTEGER NOT NULL DEFAULT 0, days INTEGER NOT NULL DEFAULT 0,
  rate_bp INTEGER NOT NULL DEFAULT 0, interest INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_interest_note_lines_n ON yj_interest_note_lines (note_id);
CREATE TABLE IF NOT EXISTS yj_interest_note_tax (   -- the tax an interest debit note was made with, one row per GST rate (the rate of the invoices it is for).
                                                    -- A note with no row here was made before 26-Dec-2026: its tax is read from its ledger lines.
  id TEXT PRIMARY KEY, note_id TEXT NOT NULL, gst_bp INTEGER NOT NULL DEFAULT 0,
  taxable INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, igst INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_interest_note_tax_n ON yj_interest_note_tax (note_id);
CREATE INDEX IF NOT EXISTS yj_interest_note_lines_b ON yj_interest_note_lines (bill_id);

CREATE TABLE IF NOT EXISTS yj_followups (           -- collection follow-up notes (Outstanding)
  id TEXT PRIMARY KEY, party_id TEXT NOT NULL, date TEXT NOT NULL, note TEXT,
  next_date TEXT, promise_amount INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_followups_p ON yj_followups (party_id, date);

-- ============ tax ============
CREATE TABLE IF NOT EXISTS yj_tds_entries (
  id TEXT PRIMARY KEY, date TEXT NOT NULL, fy TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'payable',        -- payable (we deducted) | receivable (customer deducted)
  section TEXT NOT NULL, party_id TEXT NOT NULL, pan TEXT,
  base INTEGER NOT NULL DEFAULT 0, rate_bp INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL DEFAULT 0,
  src_type TEXT NOT NULL, src_id TEXT NOT NULL, doc_no TEXT,
  tds_challan_id TEXT,                              -- set when paid to the government
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_tds_entries_p ON yj_tds_entries (party_id, fy, section);
CREATE INDEX IF NOT EXISTS yj_tds_entries_src ON yj_tds_entries (src_type, src_id);
CREATE TABLE IF NOT EXISTS yj_tds_challans (
  id TEXT PRIMARY KEY, month TEXT NOT NULL,         -- YYYY-MM
  section TEXT NOT NULL, amount INTEGER NOT NULL DEFAULT 0, challan_no TEXT, bsr_code TEXT, date TEXT, bank TEXT, voucher_id TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_tds_challan_cancel (  -- a TDS challan that was cancelled (its payment entry is reversed); the challan row itself is kept
  challan_id TEXT PRIMARY KEY, reason TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_tds_26as (
  id TEXT PRIMARY KEY, fy TEXT NOT NULL, party_id TEXT, deductor_tan TEXT, deductor_name TEXT, section TEXT,
  amount_paid INTEGER NOT NULL DEFAULT 0, tds INTEGER NOT NULL DEFAULT 0, date TEXT, upload_id TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS yj_gst_2b (              -- uploaded GSTR-2B lines + match result
  id TEXT PRIMARY KEY, period TEXT NOT NULL,        -- YYYY-MM
  supplier_gstin TEXT, supplier_name TEXT, invoice_no TEXT, invoice_date TEXT,
  taxable INTEGER NOT NULL DEFAULT 0, igst INTEGER NOT NULL DEFAULT 0, cgst INTEGER NOT NULL DEFAULT 0, sgst INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
  result TEXT,                                      -- matched | mismatch | not_in_books  (in books not in 2B is computed from the bills)
  bill_id TEXT, upload_id TEXT,
  created_by TEXT, created_at INTEGER, updated_by TEXT, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS yj_gst_2b_p ON yj_gst_2b (period);
