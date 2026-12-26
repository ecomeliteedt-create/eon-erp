-- Yamuna Ji speed (fast2): indexes for lookups that were reading a whole table once for every row of a list.
-- Additive only (CREATE INDEX IF NOT EXISTS): no table, column or row is changed. Loaded after every other yj/schema-*.sql.
-- Each line names the read it serves. Checked with EXPLAIN QUERY PLAN (tests/yj-fast2-server.test.mjs).

-- Ledger screen: "particulars" = the other lines of the same entry (was a scan of yj_gl for every line shown)
CREATE INDEX IF NOT EXISTS yj_gl_entry ON yj_gl (entry_id);
-- Journal / Contra / Expense list: who added the voucher (was a scan of yj_audit for every voucher)
CREATE INDEX IF NOT EXISTS yj_audit_rowact ON yj_audit (row_id, action);
-- Outstanding: how much of a debit note is adjusted (was a scan of yj_allocs for every debit note)
CREATE INDEX IF NOT EXISTS yj_allocs_srcno ON yj_allocs (src_no, kind);
-- Sales Orders list: challans of an order (was a scan of yj_sale_challans for every order)
CREATE INDEX IF NOT EXISTS yj_sale_challans_order ON yj_sale_challans (order_id);
-- Sales Orders list: metres booked to an order (was every booked roll for every order)
CREATE INDEX IF NOT EXISTS yj_rolls_order ON yj_rolls (booked_order_id);
-- Sales Invoices list: credit notes of an invoice (was a scan of yj_credit_notes for every invoice)
CREATE INDEX IF NOT EXISTS yj_credit_notes_inv ON yj_credit_notes (invoice_id);
-- Item Masters: where a quality is used (was a scan of the lots and of the order lines for every quality)
CREATE INDEX IF NOT EXISTS yj_grey_lots_q ON yj_grey_lots (quality_id);
CREATE INDEX IF NOT EXISTS yj_sales_order_lines_q ON yj_sales_order_lines (quality_id);
-- Receipts / Payments / Cheque register: the cheque of a voucher (the database built a throw-away index on every read)
CREATE INDEX IF NOT EXISTS yj_cheques_voucher ON yj_cheques (voucher_id);
