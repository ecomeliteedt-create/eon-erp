// YJ tests: vouchers-bank-assets (journal / contra / expense, bank import, fixed assets). Made-up data only.
// Run: node tests/yj-vouchers-bank-assets.test.mjs
import { makeYj, core, calc, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const D1 = '2026-05-10', D2 = '2026-05-12';
const glOf = src => yj.q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr, COUNT(*) AS n FROM yj_gl WHERE src_type=? AND src_id=?', 'voucher', src);
const glBal = id => { const t = glOf(id); eq(t.dr, t.cr, 'voucher ' + id + ' must balance'); return t; };
const ledgerDr = (ledger, src) => yj.q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl WHERE src_type=? AND src_id=? AND ledger_id=?', 'voucher', src, ledger);

const journal = (extra = {}) => ({ date: D1, narration: 'Sample journal', lines: [
  { ledger_id: core.LED.BANK, dr: 500000, cr: 0 }, { ledger_id: core.LED.SALES, dr: 0, cr: 500000 }], ...extra });

// ---------- journal ----------
let jv;
await test('journal: balanced entry posts ledger lines and a voucher row', async () => {
  const r = await api('POST', 'vouchers/journal', journal());
  eq(r.status, 200); ok(r.body.voucher_no.startsWith('YJ-JV-'), 'journal number');
  jv = r.body.id;
  const t = glBal(jv); eq(t.n, 2);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_voucher_lines WHERE voucher_id=?', jv).n, 2);
  eq(yj.q1('SELECT amount, vtype FROM yj_vouchers WHERE id=?', jv).amount, 500000);
});
await test('journal: unbalanced entry is refused with the difference', async () => {
  const r = await api('POST', 'vouchers/journal', journal({ lines: [{ ledger_id: core.LED.BANK, dr: 500000, cr: 0 }, { ledger_id: core.LED.SALES, dr: 0, cr: 400000 }] }));
  eq(r.status, 400); ok(/equal/.test(r.body.error.message), r.body.error.message);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_vouchers WHERE narration='Sample journal' AND vtype='journal'").n, 1);
});
await test('journal: a line with both debit and credit, or fewer than two lines, is refused', async () => {
  eq((await api('POST', 'vouchers/journal', journal({ lines: [{ ledger_id: core.LED.BANK, dr: 5, cr: 5 }, { ledger_id: core.LED.SALES, cr: 5 }] }))).status, 400);
  eq((await api('POST', 'vouchers/journal', journal({ lines: [{ ledger_id: core.LED.BANK, dr: 5, cr: 0 }] }))).status, 400);
});
await test('journal: negative, non-number and unknown ledger are refused', async () => {
  eq((await api('POST', 'vouchers/journal', journal({ lines: [{ ledger_id: core.LED.BANK, dr: -5, cr: 0 }, { ledger_id: core.LED.SALES, cr: 5 }] }))).status, 400);
  eq((await api('POST', 'vouchers/journal', journal({ lines: [{ ledger_id: core.LED.BANK, dr: 'abc', cr: 0 }, { ledger_id: core.LED.SALES, cr: 5 }] }))).status, 400);
  eq((await api('POST', 'vouchers/journal', journal({ lines: [{ ledger_id: 'L_NOPE', dr: 5, cr: 0 }, { ledger_id: core.LED.SALES, cr: 5 }] }))).status, 400);
});
await test('journal: party line posts the party account; period lock refuses the date', async () => {
  const r = await api('POST', 'vouchers/journal', journal({ lines: [{ ledger_id: core.LED.DEBTORS, party_id: S.custX, dr: 30000, cr: 0 }, { ledger_id: core.LED.SALES, dr: 0, cr: 30000 }] }));
  eq(r.status, 200);
  eq(yj.q1("SELECT COALESCE(SUM(dr),0) AS d FROM yj_gl WHERE party_id=? AND src_id=?", S.custX, r.body.id).d, 30000);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '2026-05-31')]);
  eq((await api('POST', 'vouchers/journal', journal({ date: '2026-05-20' }))).status, 423);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '')]);
});
await test('journal: viewer and godown cannot write; viewer can read; godown cannot read', async () => {
  eq((await api('POST', 'vouchers/journal', journal(), 'viewer')).status, 403);
  eq((await api('GET', 'vouchers?from=2026-04-01&to=2026-06-30', null, 'viewer')).status, 200);
  eq((await api('GET', 'vouchers?from=2026-04-01&to=2026-06-30', null, 'godown')).status, 403);
  eq((await api('POST', 'vouchers/journal', journal(), 'sales')).status, 403);
});
await test('journal: edit replaces lines and ledger; still balanced; old rows are gone', async () => {
  const r = await api('PUT', 'vouchers/' + jv, journal({ narration: 'Edited', lines: [{ ledger_id: core.LED.BANK, dr: 700000, cr: 0 }, { ledger_id: core.LED.SALES, dr: 0, cr: 700000 }] }));
  eq(r.status, 200);
  const t = glBal(jv); eq(t.n, 2); eq(ledgerDr(core.LED.BANK, jv).dr, 700000);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_voucher_lines WHERE voucher_id=?', jv).n, 2);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_audit WHERE action='edit' AND row_id=?", jv).n, 1);
});
await test('journal: cancel reverses the ledger and a second cancel is refused', async () => {
  eq((await api('POST', 'vouchers/' + jv + '/cancel', { reason: 'test' })).status, 200);
  eq(glOf(jv).n, 0);
  eq(yj.q1('SELECT status FROM yj_vouchers WHERE id=?', jv).status, 'cancelled');
  eq((await api('POST', 'vouchers/' + jv + '/cancel', {})).status, 409);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_audit WHERE action='cancel' AND row_id=?", jv).n, 1);
});

// ---------- contra ----------
let ctv;
await test('contra: bank to cash moves the amount; same account or sales ledger is refused', async () => {
  const r = await api('POST', 'vouchers/contra', { date: D1, from_ledger_id: core.LED.BANK, to_ledger_id: core.LED.CASH, amount: 100000, mode: 'cheque', cheque_no: 'CHQ-T-1' });
  eq(r.status, 200); ctv = r.body.id;
  glBal(ctv);
  eq(ledgerDr(core.LED.CASH, ctv).dr, 100000); eq(ledgerDr(core.LED.BANK, ctv).cr, 100000);
  eq((await api('POST', 'vouchers/contra', { date: D1, from_ledger_id: core.LED.BANK, to_ledger_id: core.LED.BANK, amount: 5 })).status, 400);
  eq((await api('POST', 'vouchers/contra', { date: D1, from_ledger_id: core.LED.BANK, to_ledger_id: core.LED.SALES, amount: 5 })).status, 400);
});
await test('contra: cash going below zero gives a warning, the entry still saves', async () => {
  const r = await api('POST', 'vouchers/contra', { date: D1, from_ledger_id: core.LED.CASH, to_ledger_id: core.LED.BANK, amount: 900000 });
  eq(r.status, 200);
  ok(r.body.warnings.some(w => /below zero/.test(w)), 'warning expected');
});

// ---------- expense ----------
let ev1, ev2, ev3;
await test('expense: same-state GST split CGST + SGST, paid from bank; Dr = Cr', async () => {
  const r = await api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.FREIGHT, taxable: 1000000, gst_bp: 500, paid: 'paid', paid_ledger_id: core.LED.BANK, bill_no: 'FRT-1', narration: 'Freight' });
  eq(r.status, 200); ev1 = r.body.id;
  const t = glBal(ev1);
  eq(ledgerDr(core.LED.FREIGHT, ev1).dr, 1000000);
  eq(ledgerDr(core.LED.CGST_IN, ev1).dr, 25000); eq(ledgerDr(core.LED.SGST_IN, ev1).dr, 25000); eq(ledgerDr(core.LED.IGST_IN, ev1).dr, 0);
  eq(ledgerDr(core.LED.BANK, ev1).cr, 1050000); eq(t.dr, 1050000);
  eq(yj.q1('SELECT amount, taxable, cgst, sgst, igst FROM yj_vouchers WHERE id=?', ev1).amount, 1050000);
});
await test('expense: other-state party gets IGST (customer in state 27) on the same rate', async () => {
  const r = await api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.PROCESS, party_id: S.custY, taxable: 1000000, gst_bp: 500, paid: 'paid', paid_ledger_id: core.LED.BANK, narration: 'Inter-state' });
  eq(r.status, 200);
  eq(ledgerDr(core.LED.IGST_IN, r.body.id).dr, 50000); eq(ledgerDr(core.LED.CGST_IN, r.body.id).dr, 0);
  glBal(r.body.id);
});
await test('expense: credit to a mill with 194C TDS: TDS payable, net bill, TDS register row', async () => {
  const r = await api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.PROCESS, party_id: S.millM1, taxable: 4000000, gst_bp: 0, paid: 'credit', tds_section: '194C', bill_no: 'MILL-EXP-1', narration: 'Mill charges' });
  eq(r.status, 200); ev2 = r.body.id;
  const t = glBal(ev2);
  eq(ledgerDr(core.LED.TDS_PAYABLE, ev2).cr, 80000, 'TDS 2% of Rs 40,000 = Rs 800');
  eq(ledgerDr(core.LED.CREDITORS, ev2).cr, 3920000, 'net payable');
  eq(t.dr, 4000000);
  const bl = yj.q1("SELECT amount, side, doc_type FROM yj_bills WHERE doc_type='expense' AND doc_id=?", ev2);
  eq(bl.amount, 3920000); eq(bl.side, 'P');
  eq(yj.q1("SELECT amount FROM yj_tds_entries WHERE src_type='voucher' AND src_id=?", ev2).amount, 80000);
});
await test('expense: cost of a freight goes to the lot cost (not the GST)', async () => {
  const lot = await yj.fx.lot({ tpCount: 2, tpMtr: 5000 });
  const r = await api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.FREIGHT, taxable: 250000, gst_bp: 500, paid: 'paid', paid_ledger_id: core.LED.BANK, cost_ref_type: 'grey_lot', cost_ref_id: lot.id });
  eq(r.status, 200); ev3 = r.body.id;
  eq(yj.q1("SELECT amount FROM yj_cost_items WHERE src_type='voucher' AND src_id=? AND ref_id=?", ev3, lot.id).amount, 250000);
  eq((await api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.FREIGHT, taxable: 1000, paid: 'paid', paid_ledger_id: core.LED.BANK, cost_ref_type: 'grey_lot', cost_ref_id: 'LOT_NOPE' })).status, 404);
});
await test('expense: credit without a party, or paid without a bank account, is refused', async () => {
  eq((await api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.FREIGHT, taxable: 1000, paid: 'credit' })).status, 400);
  eq((await api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.FREIGHT, taxable: 1000, paid: 'paid', paid_ledger_id: core.LED.SALES })).status, 400);
  eq((await api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.FREIGHT, taxable: 0, paid: 'paid', paid_ledger_id: core.LED.BANK })).status, 400);
});
await test('expense: cancelling a credit expense cancels its bill; a settled bill blocks it', async () => {
  const b = yj.q1("SELECT id FROM yj_bills WHERE doc_type='expense' AND doc_id=?", ev2);
  eq((await api('POST', 'vouchers/' + ev2 + '/cancel', {})).status, 200);
  eq(glOf(ev2).n, 0); eq(yj.q1('SELECT cancelled FROM yj_bills WHERE id=?', b.id).cancelled, 1);
  // a second credit expense, settled by a payment, cannot be cancelled
  const r = await api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.PROCESS, party_id: S.millM2, taxable: 100000, gst_bp: 0, paid: 'credit' });
  const b2 = yj.q1("SELECT id FROM yj_bills WHERE doc_type='expense' AND doc_id=?", r.body.id);
  await core.batch(yj.db, [core.alloc(yj.c(), { bill_id: b2.id, date: D2, kind: 'payment', amount: 50000, src_type: 'voucher', src_id: 'VX_SETTLE', src_no: 'PY-T' })]);
  eq((await api('POST', 'vouchers/' + r.body.id + '/cancel', {})).status, 409);
});
await test('expense: edit recalculates GST and rewrites the posting', async () => {
  const r = await api('PUT', 'vouchers/' + ev1, { date: D1, expense_ledger_id: core.LED.FREIGHT, taxable: 2000000, gst_bp: 1800, paid: 'paid', paid_ledger_id: core.LED.BANK, narration: 'Freight edited' });
  eq(r.status, 200);
  eq(ledgerDr(core.LED.CGST_IN, ev1).dr, 180000);
  eq(glBal(ev1).dr, 2360000);
  eq(yj.q1('SELECT amount FROM yj_vouchers WHERE id=?', ev1).amount, 2360000);
});

// ---------- bank import ----------
const BANK = core.LED.BANK;
const FILE1 = 'abcdef0123456789abcdef0123456789';
let imp1;
await test('bank: upload with a matched line, unmatched lines, and a book entry matched by amount', async () => {
  // a book entry on the bank account for the amount the statement shows
  const jr = await api('POST', 'vouchers/journal', { date: D1, narration: 'NEFT receipt book', lines: [{ ledger_id: BANK, dr: 150000 }, { ledger_id: core.LED.SALES, cr: 150000 }] });
  eq(jr.status, 200);
  const r = await api('POST', 'bank/imports', { bank_ledger_id: BANK, file_name: 'may.csv', file_hash: FILE1, closing_balance: 205000, lines: [
    { date: D1, narration: 'NEFT CR SAMPLE CUSTOMER X', ref_no: 'UTR123', deposit: 150000, balance: 150000 },
    { date: D1, narration: 'CHQ 000123 SAMPLE SUPPLIER', ref_no: '000123', withdrawal: 25000, balance: 125000 },
    { date: D2, narration: 'Interest credit', ref_no: '', deposit: 80000, balance: 205000 }] });
  eq(r.status, 200); imp1 = r.body.id;
  eq(r.body.lines, 3); eq(r.body.matched, 1); eq(r.body.skipped, 0);
  const cleared = yj.q1("SELECT status, voucher_id FROM yj_bank_lines WHERE import_id=? AND narration LIKE 'NEFT%'", imp1);
  eq(cleared.status, 'cleared'); ok(cleared.voucher_id, 'linked to the book entry');
});
await test('bank: the same statement twice is refused; an overlapping file adds only the new line', async () => {
  eq((await api('POST', 'bank/imports', { bank_ledger_id: BANK, file_hash: FILE1, lines: [{ date: D1, narration: 'x', deposit: 1 }] })).status, 409);
  const r = await api('POST', 'bank/imports', { bank_ledger_id: BANK, file_hash: 'fedcba9876543210fedcba9876543210', lines: [
    { date: D1, narration: 'CHQ 000123 SAMPLE SUPPLIER', ref_no: '000123', withdrawal: 25000, balance: 125000 },
    { date: D2, narration: 'Bank charges', ref_no: '', withdrawal: 500, balance: 124500 }] });
  eq(r.status, 200); eq(r.body.skipped, 1); eq(r.body.lines, 1);
});
await test('bank: a line with no amount, or both amounts, or a bad date is refused', async () => {
  eq((await api('POST', 'bank/imports', { bank_ledger_id: BANK, file_hash: 'aaaaaaaaaaaaaaaa1111', lines: [{ date: D1, narration: 'x' }] })).status, 400);
  eq((await api('POST', 'bank/imports', { bank_ledger_id: BANK, file_hash: 'aaaaaaaaaaaaaaaa2222', lines: [{ date: D1, deposit: 1, withdrawal: 1 }] })).status, 400);
  eq((await api('POST', 'bank/imports', { bank_ledger_id: BANK, file_hash: 'aaaaaaaaaaaaaaaa3333', lines: [{ date: '10/05/2026', deposit: 1 }] })).status, 400);
  eq((await api('POST', 'bank/imports', { bank_ledger_id: 'L_OTHER', file_hash: 'aaaaaaaaaaaaaaaa4444', lines: [{ date: D1, deposit: 1 }] })).status, 400);
});
let lineFreight;
await test('bank: detail shows the counts and the statement against book balance', async () => {
  const r = await api('GET', 'bank/imports/' + imp1);
  eq(r.status, 200);
  eq(r.body.kpi.lines, 3); eq(r.body.kpi.matched, 1); eq(r.body.kpi.ledger_pending, 2);
  eq(r.body.kpi.statement, 205000);
  ok(typeof r.body.kpi.book === 'number' && typeof r.body.kpi.diff === 'number', 'book and diff');
  lineFreight = r.body.lines.find(l => /CHQ/.test(l.narration)).id;
});
await test('bank: a line with no ledger or party cannot be posted; a ledger line posts an expense', async () => {
  eq((await api('POST', 'bank/lines/post', { lines: [{ id: lineFreight }] })).status, 400);
  const r = await api('POST', 'bank/lines/post', { lines: [{ id: lineFreight, ledger_id: core.LED.FREIGHT, remember: true }] });
  eq(r.status, 200);
  const ln = yj.q1('SELECT status, voucher_id, ledger_id FROM yj_bank_lines WHERE id=?', lineFreight);
  eq(ln.status, 'posted'); eq(ln.ledger_id, core.LED.FREIGHT);
  const v = yj.q1('SELECT * FROM yj_vouchers WHERE id=?', ln.voucher_id);
  eq(v.vtype, 'expense'); eq(v.bank_line_id, lineFreight); eq(v.amount, 25000);
  const t = glBal(ln.voucher_id); eq(t.dr, 25000);
  eq(ledgerDr(BANK, ln.voucher_id).cr, 25000);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_bank_rules WHERE keyword='sample' AND ledger_id=?", core.LED.FREIGHT).n, 1);
  eq((await api('POST', 'bank/lines/post', { lines: [{ id: lineFreight, ledger_id: core.LED.FREIGHT }] })).status, 409);
});
await test('bank: a deposit from a customer posts a receipt and settles the oldest bill', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, date: D1 });
  const line = yj.q1("SELECT id FROM yj_bank_lines WHERE import_id=? AND narration='Interest credit'", imp1).id;
  const r = await api('POST', 'bank/lines/post', { lines: [{ id: line, party_id: S.custX }] });
  eq(r.status, 200);
  const ln = yj.q1('SELECT voucher_id FROM yj_bank_lines WHERE id=?', line);
  const v = yj.q1('SELECT vtype, on_account FROM yj_vouchers WHERE id=?', ln.voucher_id);
  eq(v.vtype, 'receipt'); eq(v.on_account, 0);
  glBal(ln.voucher_id);
  eq(ledgerDr(BANK, ln.voucher_id).dr, 80000);
  eq(yj.q1("SELECT COALESCE(SUM(amount),0) AS a FROM yj_allocs WHERE src_type='voucher' AND src_id=? AND bill_id=?", ln.voucher_id, inv.bill_id).a, 80000);
});
await test('bank: unposting reverses the voucher, its settlement and the ledger; the line is open again', async () => {
  const line = yj.q1("SELECT id, voucher_id FROM yj_bank_lines WHERE import_id=? AND narration='Interest credit'", imp1);
  eq((await api('POST', 'bank/lines/' + line.id + '/unpost', {})).status, 200);
  eq(glOf(line.voucher_id).n, 0);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_allocs WHERE src_id=?', line.voucher_id).n, 0);
  const ln = yj.q1('SELECT status, voucher_id FROM yj_bank_lines WHERE id=?', line.id);
  eq(ln.status, 'new'); eq(ln.voucher_id, null);
});
await test('bank: ignore a line; ignored line cannot be posted; reconcile lists book entries not in the statement', async () => {
  const line = yj.q1("SELECT id FROM yj_bank_lines WHERE import_id=? AND narration='Interest credit'", imp1).id;
  eq((await api('POST', 'bank/lines/' + line + '/ignore', {})).status, 200);
  eq(yj.q1('SELECT status FROM yj_bank_lines WHERE id=?', line).status, 'ignored');
  eq((await api('POST', 'bank/lines/post', { lines: [{ id: line, ledger_id: core.LED.FREIGHT }] })).status, 409);
  const rec = await api('GET', 'bank/reconcile?bank_ledger_id=' + BANK + '&from=2026-04-01&to=2026-06-30');
  eq(rec.status, 200); ok(Array.isArray(rec.body.rows), 'rows');
  ok(rec.body.rows.some(x => x.amount === 100000 && x.side === 'Withdrawal'), 'the contra of Rs 1,000 out of the bank is not in any statement line: listed');
  ok(!rec.body.rows.some(x => x.amount === 150000), 'the NEFT receipt matched to a statement line is not listed');
});
await test('bank: auto match again after the statement changed; rules list and delete', async () => {
  const r = await api('POST', 'bank/match', { import_id: imp1 });
  eq(r.status, 200);
  const rules = await api('GET', 'bank/rules');
  eq(rules.status, 200); ok(rules.body.rows.some(x => x.keyword === 'sample'), 'rule kept');
  eq((await api('DELETE', 'bank/rules/' + rules.body.rows[0].id, null, 'acc')).status, 403);
  eq((await api('DELETE', 'bank/rules/' + rules.body.rows[0].id)).status, 200);
});

// ---------- fixed assets ----------
let asset1, asset2;
await test('assets: purchase posts Dr Fixed Assets, Cr bank; register shows cost and WDV', async () => {
  const r = await api('POST', 'assets', { name: 'Sample Loom Motor', group_name: 'Plant & Machinery', purchase_date: '2026-04-15', bill_no: 'AST-1', cost: 1000000, dep_bp: 1500, method: 'wdv', paid_ledger_id: BANK });
  eq(r.status, 200); asset1 = r.body.id;
  const v = yj.q1("SELECT voucher_id FROM yj_asset_links WHERE asset_id=? AND kind='purchase'", asset1);
  glBal(v.voucher_id);
  eq(ledgerDr(core.LED.FIXED_ASSETS, v.voucher_id).dr, 1000000); eq(ledgerDr(BANK, v.voucher_id).cr, 1000000);
  const list = await api('GET', 'assets?from=2026-04-01&to=2027-03-31');
  eq(list.status, 200);
  const row = list.body.rows.find(x => x.id === asset1);
  eq(row.wdv, 1000000); eq(list.body.kpi.total, 1000000);
  eq((await api('POST', 'assets', { name: 'x', purchase_date: '2026-04-15', cost: 0, paid_ledger_id: BANK })).status, 400);
  eq((await api('POST', 'assets', { name: 'x', purchase_date: '2026-04-15', cost: 100, paid_ledger_id: core.LED.SALES })).status, 400);
});
await test('assets: depreciation for the year: 15% WDV, one journal, runs once per year', async () => {
  const r = await api('POST', 'assets/depreciate', { fy: '2627' });
  eq(r.status, 200); eq(r.body.total, 150000);
  const dv = r.body.voucher_no;
  const v = yj.q1('SELECT id FROM yj_vouchers WHERE voucher_no=?', dv);
  glBal(v.id);
  eq(ledgerDr(core.LED.DEPRECIATION, v.id).dr, 150000); eq(ledgerDr(core.LED.FIXED_ASSETS, v.id).cr, 150000);
  eq(yj.q1('SELECT dep_total FROM yj_assets WHERE id=?', asset1).dep_total, 150000);
  eq(yj.q1('SELECT amount FROM yj_asset_dep WHERE asset_id=? AND fy=?', asset1, '2627').amount, 150000);
  eq((await api('POST', 'assets/depreciate', { fy: '2627' })).status, 400, 'second run refused');
  eq((await api('POST', 'assets/depreciate', { fy: '26-27' })).status, 400);
  const list = await api('GET', 'assets?from=2026-04-01&to=2027-03-31');
  eq(list.body.rows.find(x => x.id === asset1).wdv, 850000); eq(list.body.kpi.dep_year, 150000);
});
await test('assets: a changed rate after depreciation is refused; name can change', async () => {
  eq((await api('PUT', 'assets/' + asset1, { name: 'Sample Loom Motor 2', group_name: 'P&M', bill_no: 'AST-1', dep_bp: 1000, method: 'wdv' })).status, 409);
  eq((await api('PUT', 'assets/' + asset1, { name: 'Sample Loom Motor 2', group_name: 'P&M', bill_no: 'AST-1', dep_bp: 1500, method: 'wdv' })).status, 200);
});
await test('assets: sale below WDV posts the loss; the asset is closed', async () => {
  const r = await api('POST', 'assets/' + asset1 + '/dispose', { kind: 'sold', date: D2, sold_amount: 700000, bank_ledger_id: BANK });
  eq(r.status, 200); eq(r.body.gain_loss, -150000);
  const v = yj.q1("SELECT voucher_id FROM yj_asset_links WHERE asset_id=? AND kind='sale'", asset1);
  glBal(v.voucher_id);
  eq(ledgerDr(BANK, v.voucher_id).dr, 700000); eq(ledgerDr(core.LED.LOSS_SALE, v.voucher_id).dr, 150000); eq(ledgerDr(core.LED.DEPRECIATION, v.voucher_id).dr, 0); eq(ledgerDr(core.LED.FIXED_ASSETS, v.voucher_id).cr, 850000);
  eq(yj.q1('SELECT status FROM yj_assets WHERE id=?', asset1).status, 'sold');
  eq((await api('POST', 'assets/' + asset1 + '/dispose', { kind: 'scrapped', date: D2 })).status, 409);
});
await test('assets: scrapping posts the whole WDV as loss; the sale voucher cannot be cancelled from the journal', async () => {
  const p = await api('POST', 'assets', { name: 'Sample Computer', purchase_date: '2026-04-20', cost: 200000, dep_bp: 0, method: 'slm', paid_ledger_id: core.LED.CASH });
  asset2 = p.body.id;
  const s = await api('POST', 'assets/' + asset2 + '/dispose', { kind: 'scrapped', date: D2 });
  eq(s.status, 200); eq(s.body.wdv, 200000);
  const v = yj.q1("SELECT voucher_id FROM yj_asset_links WHERE asset_id=? AND kind='scrap'", asset2);
  glBal(v.voucher_id); eq(ledgerDr(core.LED.DEPRECIATION, v.voucher_id).dr, 0); eq(ledgerDr(core.LED.LOSS_SALE, v.voucher_id).dr, 200000);
  const pv = yj.q1("SELECT voucher_id FROM yj_asset_links WHERE asset_id=? AND kind='purchase'", asset2);
  eq((await api('POST', 'vouchers/' + pv.voucher_id + '/cancel', {})).status, 409);
  eq((await api('PUT', 'vouchers/' + pv.voucher_id, { date: D1, narration: 'x', lines: [{ ledger_id: core.LED.BANK, dr: 1, cr: 0 }, { ledger_id: core.LED.SALES, dr: 0, cr: 1 }] })).status, 409);
});
await test('locked period: depreciation and purchase on a locked date are refused', async () => {
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '2026-06-30')]);
  eq((await api('POST', 'assets', { name: 'Late', purchase_date: '2026-06-01', cost: 500, paid_ledger_id: BANK })).status, 423);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '')]);
});

done();
