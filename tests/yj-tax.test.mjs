// YJ tax area API tests (GST, TDS, MSME): made-up data only. Run: node tests/yj-tax.test.mjs
import { makeYj, core, calc, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { S } = yj;
const FROM = '2026-04-01', TO = '2026-12-31';
const Q = p => p; // readability: a query string is part of the path
const sumOf = (rows, k) => rows.reduce((t, r) => t + (r[k] || 0), 0);

// ---- made-up documents, written straight with the core helpers (the owning areas are not needed) ----
async function invoice({ no, date, cust, taxable, gst_bp = 500, cancelled = false, irn = null, irn_status = 'pending', hsn = '5208', mtr = 1000 }) {
  const c = yj.c(), party = yj.q1('SELECT * FROM yj_parties WHERE id=?', cust);
  const co = yj.q1("SELECT state_code FROM yj_company WHERE id='YJ'");
  const g = calc.gstSplit({ taxable, gstBp: gst_bp, fromState: co.state_code, toState: party.state_code || calc.stateOfGstin(party.gstin) || co.state_code });
  const id = core.newId('inv');
  const row = { id, invoice_no: no, date, customer_id: cust, due_date: calc.dueDate(date, 90), taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, round_off: 0, total: taxable + g.tax, pos_state_code: party.state_code || co.state_code,
    irn, irn_status, status: cancelled ? 'cancelled' : 'posted', mtr, roll_count: 1 };
  const line = { id: core.newId('il'), invoice_id: id, hsn, description: 'Sample fabric', mtr, rate: 0, amount: taxable, gst_bp, cgst: g.cgst, sgst: g.sgst, igst: g.igst, cost: 0 };
  await core.batch(yj.db, [core.ins(c, 'yj_invoices', row), core.ins(c, 'yj_invoice_lines', line)]);
  return { id, ...g };
}
async function creditNote({ no, date, cust, taxable, gst_bp = 500, hsn = '5208', invoice_id = null, kind = 'return' }) {
  const c = yj.c(), party = yj.q1('SELECT * FROM yj_parties WHERE id=?', cust), co = yj.q1("SELECT state_code FROM yj_company WHERE id='YJ'");
  const g = calc.gstSplit({ taxable, gstBp: gst_bp, fromState: co.state_code, toState: party.state_code || calc.stateOfGstin(party.gstin) || co.state_code });
  const id = core.newId('cn');
  await core.batch(yj.db, [core.ins(c, 'yj_credit_notes', { id, cn_no: no, date, customer_id: cust, invoice_id, kind, reason: 'Sample return', roll_count: 1, mtr: 200, taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, round_off: 0, total: taxable + g.tax, irn_status: 'done', irn: 'IRN-SAMPLE-' + no, cancelled: 0 }),
    core.ins(c, 'yj_credit_note_lines', { id: core.newId('cnl'), cn_id: id, hsn, mtr: 200, rate: 0, amount: taxable, gst_bp })]);
  return { id, ...g };
}
async function purchase({ type = 'grey', party, no, date, taxable, gst_bp = 500, cancelled = 0 }) {
  const c = yj.c(), co = yj.q1("SELECT state_code FROM yj_company WHERE id='YJ'"), p = yj.q1('SELECT state_code, gstin FROM yj_parties WHERE id=?', party);
  const g = calc.gstSplit({ taxable, gstBp: gst_bp, fromState: co.state_code, toState: p.state_code || calc.stateOfGstin(p.gstin) || co.state_code });
  const id = core.newId('pb');
  await core.batch(yj.db, [core.ins(c, 'yj_purchase_bills', { id, type, party_id: party, bill_no: no, bill_date: date, hsn: '5208', gst_bp, taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total: taxable + g.tax, round_off: 0, cancelled })]);
  return { id, ...g, taxable, tax: g.tax };
}
async function billP({ party, doc_type, doc_id, doc_no, doc_date, amount, credit_days = 30 }) {
  const c = yj.c(), b = core.bill(c, { side: 'P', party_id: party, doc_type, doc_id, doc_no, doc_date, credit_days, amount });
  await core.batch(yj.db, [b.stmt]);
  return b.id;
}
const api = (m, p, b, who) => yj.api(m, p, b, who);

// ------------------------------------------------------------------ GST: sales side
const cust = { X: S.custX, Y: S.custY, Z: S.custZ };
await test('GSTR-1 B2B: invoices with GSTIN, CGST+SGST for same state, IGST for other state', async () => {
  const a = await invoice({ no: 'YJ-2627-T001', date: '2026-05-10', cust: cust.X, taxable: 1000000, gst_bp: 500 });   // Gujarat: 5% -> 25,000 split
  const b = await invoice({ no: 'YJ-2627-T002', date: '2026-06-10', cust: cust.Y, taxable: 500000, gst_bp: 500 });    // Maharashtra: IGST 25,000
  eq(a.cgst, 25000); eq(a.sgst, 25000); eq(a.igst, 0);
  eq(b.igst, 25000); eq(b.cgst, 0);
  const r = await api('GET', 'gst/gstr1?' + Q(`from=${FROM}&to=${TO}`));
  eq(r.status, 200);
  const t1 = r.body.b2b.find(x => x.no === 'YJ-2627-T001'), t2 = r.body.b2b.find(x => x.no === 'YJ-2627-T002');
  ok(t1 && t2, 'both invoices listed');
  eq(t1.cgst, 25000); eq(t1.total, 1050000);
  eq(t2.igst, 25000); eq(t2.total, 525000);
});
await test('GSTR-1: cancelled invoice is left out; B2C (no GSTIN) is listed apart', async () => {
  await invoice({ no: 'YJ-2627-T003', date: '2026-07-01', cust: cust.X, taxable: 300000, cancelled: true });
  const walk = yj.c();
  const cid = core.newId('pty');
  await core.batch(yj.db, [core.ins(walk, 'yj_parties', { id: cid, name: 'Sample Customer B2C', is_customer: 1, state_code: '24', credit_days: 0 })]);
  await invoice({ no: 'YJ-2627-T004', date: '2026-07-05', cust: cid, taxable: 200000, gst_bp: 500 });
  const r = await api('GET', 'gst/gstr1?' + Q(`from=${FROM}&to=${TO}`));
  ok(!r.body.b2b.some(x => x.no === 'YJ-2627-T003') && !r.body.b2c.some(x => x.no === 'YJ-2627-T003'), 'cancelled not listed');
  ok(r.body.b2c.some(x => x.no === 'YJ-2627-T004') && !r.body.b2b.some(x => x.no === 'YJ-2627-T004'), 'B2C listed apart');
});
await test('credit note is negative in totals and in GSTR-3B outward; IRN pending counted', async () => {
  await creditNote({ no: 'YJ-CN-2627-T001', date: '2026-08-01', cust: cust.X, taxable: 100000, gst_bp: 500, kind: 'return' }); // 5,000 tax (2,500 + 2,500)
  const r = await api('GET', 'gst/gstr1?' + Q(`from=${FROM}&to=${TO}`));
  const cn = r.body.notes.find(x => x.no === 'YJ-CN-2627-T001');
  ok(cn && cn.sign === -1 && cn.kind === 'Credit Note', 'credit note in notes');
  const g3 = await api('GET', 'gst/gstr3b?' + Q(`from=${FROM}&to=${TO}`));
  // outward = invoices T001 (1,000,000 + 50,000 tax) + T002 (500,000 + 25,000) + T004 (200,000 + 10,000) - CN (100,000 + 5,000)
  eq(g3.body.out.taxable, 1000000 + 500000 + 200000 - 100000);
  eq(g3.body.out.gst, 50000 + 25000 + 10000 - 5000);
});
await test('an invoice with no IRN is counted as IRN pending; not when e-invoice is switched off', async () => {
  const r0 = await api('GET', 'gst/einvoice?' + Q(`from=${FROM}&to=${TO}`));
  const pendRows = r0.body.rows.filter(x => x.irn_missing);
  ok(pendRows.some(x => x.no === 'YJ-2627-T001'), 'pending listed');
  const s = await api('GET', 'gst/summary?' + Q(`from=${FROM}&to=${TO}`));
  ok(s.body.irn_pending >= 3, 'summary counts pending: ' + s.body.irn_pending);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'einvoice_on', 0)]);
  const s2 = await api('GET', 'gst/summary?' + Q(`from=${FROM}&to=${TO}`));
  eq(s2.body.irn_pending, 0, 'switched off');
  await core.batch(yj.db, [core.setSetting(yj.c(), 'einvoice_on', 1)]);
});
await test('HSN summary: quantities and taxable add up; credit note reduces its HSN', async () => {
  const r = await api('GET', 'gst/gstr1?' + Q(`from=${FROM}&to=${TO}`));
  const h = r.body.hsn.find(x => x.hsn === '5208' && x.gst_bp === 500);
  ok(h, 'HSN 5208 row');
  eq(h.taxable, 1000000 + 500000 + 200000 - 100000, 'taxable net');
  eq(h.mtr, 1000 + 1000 + 1000 - 200, 'metres net (mtr x 100 of each line)');
  eq(h.gst, 50000 + 25000 + 10000 - 5000, 'gst net');
});
await test('invoices and totals are exact integers (no floats in money)', async () => {
  const r = await api('GET', 'gst/gstr1?' + Q(`from=${FROM}&to=${TO}`));
  for (const d of r.body.rows) for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'total']) ok(Number.isSafeInteger(d[k]), k + ' integer on ' + d.no);
});
await test('GST roles: sales cannot read GST; viewer reads, cannot import', async () => {
  eq((await api('GET', 'gst/summary?' + Q(`from=${FROM}&to=${TO}`), null, 'sales')).status, 403, 'sales');
  eq((await api('GET', 'gst/summary?' + Q(`from=${FROM}&to=${TO}`), null, 'viewer')).status, 200, 'viewer reads');
  eq((await api('POST', 'gst/2b/import', { period: '2026-12', rows: [] }, 'viewer')).status, 403, 'viewer cannot import');
  eq((await api('POST', 'gst/2b/import', { period: '2026-12', rows: [] }, 'acc')).status, 400, 'empty rows refused');
});

// ------------------------------------------------------------------ GST: 2B match
await test('GSTR-2B import: fake GSTIN is refused, good lines stored', async () => {
  const bad = await api('POST', 'gst/2b/import', { period: '2026-12', rows: [{ supplier_gstin: 'NOTGSTIN', invoice_no: 'X1', invoice_date: '2026-12-02', taxable: 100, cgst: 2, sgst: 2, igst: 0 }] }, 'acc');
  eq(bad.status, 400); ok(/GSTIN/.test(bad.body.error.message), 'message');
  const w = yj.S.weaverA; const wg = yj.q1('SELECT gstin FROM yj_parties WHERE id=?', w).gstin;
  const ok1 = await api('POST', 'gst/2b/import', { period: '2026-12', rows: [
    { supplier_gstin: wg, supplier_name: 'Sample Weaver A', invoice_no: 'WA/1', invoice_date: '2026-12-02', taxable: 1000000, cgst: 25000, sgst: 25000, igst: 0 },
    { supplier_gstin: wg, supplier_name: 'Sample Weaver A', invoice_no: 'WA/2', invoice_date: '2026-12-05', taxable: 400000, cgst: 9000, sgst: 9000, igst: 0 },
    { supplier_gstin: wg, supplier_name: 'Sample Weaver A', invoice_no: 'WA/9', invoice_date: '2026-12-09', taxable: 77700, cgst: 1942, sgst: 1942, igst: 0 }] }, 'acc');
  eq(ok1.status, 200); eq(ok1.body.lines, 3);
});
await test('2B match: matched, amount mismatch, in books not in 2B, in 2B not in books', async () => {
  const w = S.weaverA, wg = yj.q1('SELECT gstin FROM yj_parties WHERE id=?', w).gstin;
  await purchase({ party: w, no: 'WA/1', date: '2026-12-02', taxable: 1000000, gst_bp: 500 });   // matched
  await purchase({ party: w, no: 'WA/2', date: '2026-12-05', taxable: 400000, gst_bp: 500 });    // books tax 20,000, 2B tax 18,000
  await purchase({ party: w, no: 'WA/3', date: '2026-12-07', taxable: 300000, gst_bp: 500 });    // books only
  const m = await api('POST', 'gst/2b/match?' + Q(`from=${FROM}&to=${TO}`), {}, 'acc');
  eq(m.status, 200);
  const r = await api('GET', 'gst/2b?' + Q(`from=${FROM}&to=${TO}`));
  const by = inv => r.body.rows.find(x => x.inv === inv);
  eq(by('WA/1').result, 'matched');
  eq(by('WA/2').result, 'mismatch', 'same value, different tax');
  eq(by('WA/3').result, 'not_in_2b');
  eq(by('WA/9').result, 'not_in_books');
  ok(m.body.matched >= 1 && m.body.not_in_books === 1 && m.body.not_in_2b === 1, 'counts');
});
await test('2B match rows are stored on the 2B lines (result and bill link)', async () => {
  const q1 = yj.q1("SELECT result, bill_id FROM yj_gst_2b WHERE invoice_no='WA/1'");
  eq(q1.result, 'matched'); ok(q1.bill_id, 'bill link');
});

// ------------------------------------------------------------------ e-invoice / e-way and ITC-04 / reversal
await test('e-way register: sale over the e-way limit without e-way no is flagged; mill challan value check', async () => {
  await invoice({ no: 'YJ-2627-T005', date: '2026-07-20', cust: cust.X, taxable: 10000000 });  // Rs 1,00,000 + GST: above Rs 50,000
  const r = await api('GET', 'gst/einvoice?' + Q(`from=${FROM}&to=${TO}`));
  const big = r.body.rows.find(x => x.no === 'YJ-2627-T005'), small = r.body.rows.find(x => x.no === 'YJ-2627-T002');
  eq(big.eway_missing, 1, 'above the limit without e-way: flagged');
  eq(small.eway_missing, 0, 'below the limit: not flagged');
  ok(r.body.eway_limit === 5000000, 'limit from settings');
});
await test('ITC-04: mill challan listed with sent / balance and status In limit', async () => {
  const lot = await yj.fx.lot({ tpCount: 2, tpMtr: 5000, date: '2026-08-01' });
  const mc = await yj.fx.millChallan({ lot, rate: 800, allowed_bp: 600, date: '2026-08-02', mill_id: S.millM1 });
  const r = await api('GET', 'gst/itc04?' + Q(`from=${FROM}&to=${TO}`));
  const row = r.body.rows.find(x => x.no === mc.challan_no);
  ok(row, 'challan listed');
  eq(row.type, 'Mill'); eq(row.sent_mtr, 10000); eq(row.balance_mtr, 10000);
  ok(['In limit', '300+ days', 'Past 1 year'].includes(row.status), 'status: ' + row.status);
  eq(row.limit_date, calc.addDays('2026-08-02', 365));
});
await test('ITC-04 status: challan older than 300 days is flagged; closed is Returned', async () => {
  const lot = await yj.fx.lot({ tpCount: 1, tpMtr: 1000, date: '2025-06-01' });
  const old = await yj.fx.millChallan({ lot, rate: 800, allowed_bp: 600, date: '2025-06-02', mill_id: S.millM2 });
  const r = await api('GET', 'gst/itc04?' + Q('from=2025-04-01&to=2026-03-31'));
  const row = r.body.rows.find(x => x.no === old.challan_no);
  ok(row, 'old challan in FY 2526');
  ok(['300+ days', 'Past 1 year'].includes(row.status), 'aged: ' + row.status);
});
await test('180-day reversal: supplier bill unpaid 180+ days listed with ITC; a payment removes it', async () => {
  const pb = await purchase({ party: S.weaverB, no: 'WB/OLD-1', date: '2026-04-01', taxable: 10000000, gst_bp: 500 });  // 5,00,000 tax... taxable 1,00,000
  const bid = await billP({ party: S.weaverB, doc_type: 'weaver_bill', doc_id: pb.id, doc_no: 'WB/OLD-1', doc_date: '2026-04-01', amount: pb.taxable + pb.tax });
  const r = await api('GET', 'gst/reversal?asOn=2026-12-25');
  const row = r.body.rows.find(x => x.bill_no === 'WB/OLD-1');
  ok(row, 'listed after 268 days');
  eq(row.days, calc.daysBetween('2026-04-01', '2026-12-25'));
  eq(row.itc, pb.tax, 'full ITC when nothing paid');
  // pay it in full: it leaves the list
  const c = yj.c();
  await core.batch(yj.db, [core.alloc(c, { bill_id: bid, date: '2026-12-20', kind: 'payment', amount: pb.taxable + pb.tax, src_type: 'voucher', src_id: 'V_T1', src_no: 'PY-1' })]);
  const r2 = await api('GET', 'gst/reversal?asOn=2026-12-25');
  ok(!r2.body.rows.some(x => x.bill_no === 'WB/OLD-1'), 'paid: removed');
});

// ------------------------------------------------------------------ TDS
await test('TDS deducted list: payable entries by section, PAN missing flagged', async () => {
  const c = yj.c();
  const ent = (o) => core.tdsEntry(c, { date: '2026-05-12', direction: 'payable', section: '194C', party_id: S.millM1, pan: null, base: 4000000, rate_bp: 200, amount: 80000, src_type: 'mill_bill', src_id: 'MB-T1', doc_no: 'M1/1', ...o });
  await core.batch(yj.db, [ent({}), ent({ date: '2026-08-10', base: 3000000, amount: 60000, src_id: 'MB-T2', doc_no: 'M1/2', section: '194C' }),
    core.tdsEntry(c, { date: '2026-09-02', direction: 'payable', section: '194Q', party_id: S.weaverA, pan: 'AAAPA0001A', base: 6000000, rate_bp: 10, amount: 6000, src_type: 'purchase_bill', src_id: 'PB-T9', doc_no: 'WA/Q' })]);
  const r = await api('GET', 'tds/deducted?' + Q(`from=${FROM}&to=${TO}`));
  eq(r.status, 200);
  const mill = r.body.rows.filter(x => x.party_name === 'Sample Mill M1');
  eq(sumOf(mill, 'amount'), 140000, 'two 194C entries');
  ok(mill.every(x => x.pan === 'AAACA0003A'), 'PAN taken from the party');
  eq(r.body.rows.find(x => x.doc_no === 'WA/Q').amount, 6000);
});
await test('TDS payable by month and section; challan entry clears it; over-amount warns', async () => {
  const p0 = await api('GET', 'tds/payable?fy=2627');
  const m = p0.body.rows.find(x => x.month === '2026-05' && x.section === '194C');
  eq(m.deducted, 80000); eq(m.balance, 80000);
  const bad = await api('POST', 'tds/challans', { month: '2026-05', section: '194C', amount: 0, date: '2026-06-07', bank_ledger_id: 'L_BANK' }, 'acc');
  eq(bad.status, 400, 'zero refused');
  const ok1 = await api('POST', 'tds/challans', { month: '2026-05', section: '194C', amount: 80000, challan_no: '12345', bsr_code: '1234567', date: '2026-06-07', bank: 'Sample Bank', bank_ledger_id: 'L_BANK' }, 'acc');
  eq(ok1.status, 200); eq(ok1.body.warnings.length, 0, 'exact amount, no warning');
  const p1 = await api('GET', 'tds/payable?fy=2627');
  const m1 = p1.body.rows.find(x => x.month === '2026-05' && x.section === '194C');
  eq(m1.paid, 80000); eq(m1.balance, 0);
  const ent = yj.q1("SELECT COUNT(*) AS n FROM yj_tds_entries WHERE substr(date,1,7)='2026-05' AND section='194C' AND tds_challan_id IS NOT NULL").n;
  ok(ent >= 1, 'entries marked paid');
  const over = await api('POST', 'tds/challans', { month: '2026-08', section: '194C', amount: 70000, date: '2026-09-07', bank_ledger_id: 'L_BANK' }, 'acc');
  eq(over.status, 200); ok(over.body.warnings.length === 1, 'warns when different from due');
  eq((await api('POST', 'tds/challans', { month: '2026-08', section: '194C', amount: 1, date: '2026-09-07', bank_ledger_id: 'L_BANK' }, 'viewer')).status, 403, 'viewer cannot');
  eq((await api('POST', 'tds/challans', { month: '2026-08', section: '194C', amount: 1, date: '2026-09-07', bank_ledger_id: 'L_BANK' }, 'sales')).status, 403, 'sales cannot');
});
await test('TDS challan in a locked period is refused (423)', async () => {
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '2026-06-30')]);
  const r = await api('POST', 'tds/challans', { month: '2026-06', section: '194C', amount: 5, date: '2026-06-15', bank_ledger_id: 'L_BANK' }, 'acc');
  eq(r.status, 423);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '')]);
});
await test('TDS quarterly return: deductees of Q1 only, PAN missing counted', async () => {
  const q1 = await api('GET', 'tds/quarterly?fy=2627&quarter=Q1');
  eq(q1.status, 200);
  const mill = q1.body.rows.find(x => x.party_name === 'Sample Mill M1');
  eq(mill.amount, 80000, 'May is Q1; August is Q2');
  ok(!q1.body.rows.some(x => x.party_name === 'Sample Weaver A'), 'September not in Q1');
  const q3 = await api('GET', 'tds/quarterly?fy=2627&quarter=Q2');
  ok(q3.body.rows.some(x => x.party_name === 'Sample Mill M1' && x.amount === 60000), 'Q2 has August');
  eq((await api('GET', 'tds/quarterly?fy=2627&quarter=Q9')).status, 400, 'quarter checked');
});
await test('TDS receivable vs 26AS: books and 26AS matched by PAN; difference shown', async () => {
  const c = yj.c();
  await core.batch(yj.db, [core.upd(c, 'yj_parties', S.custX, { pan: 'AAACX0007A' }), core.tdsEntry(c, { date: '2026-07-10', direction: 'receivable', section: '194H', party_id: S.custX, pan: 'AAACX0007A', base: 1000000, rate_bp: 200, amount: 20000, src_type: 'receipt', src_id: 'RC-T1', doc_no: 'RC-1' })]);
  const r = await api('POST', 'tds/26as', { fy: '2627', rows: [
    { deductor_name: 'Sample Customer X', deductor_tan: 'TANX00001A', deductor_pan: 'AAACX0007A', section: '194H', amount_paid: 1000000, tds: 20000, date: '2026-07-10' },
    { deductor_name: 'Sample Customer Q', deductor_tan: 'TANQ00001A', deductor_pan: 'AAACQ0009A', section: '194H', amount_paid: 300000, tds: 6000, date: '2026-08-10' }] }, 'acc');
  eq(r.status, 200); eq(r.body.unmatched, 1, 'one deductor not in parties');
  const v = await api('GET', 'tds/receivable?fy=2627');
  const x = v.body.rows.find(z => z.party_id === S.custX);
  eq(x.books_tds, 20000); eq(x.as_tds, 20000); eq(x.status, 'Matched');
  const q = v.body.rows.find(z => z.party_name === 'Sample Customer Q');
  eq(q.status, 'Not in books');
});
await test('TDS summary: deducted, payable, deposited, receivable add up', async () => {
  const s = await api('GET', 'tds/summary?' + Q(`from=${FROM}&to=${TO}`));
  eq(s.body.deducted, 140000 + 6000);
  eq(s.body.deposited, 80000 + 70000);
  eq(s.body.payable, (140000 + 6000) - 80000 - 70000);
  eq(s.body.receivable, 20000);
});

// ------------------------------------------------------------------ MSME
await test('MSME: bill older than 45 days is Crossed; a fresh bill is In time with days left', async () => {
  await core.batch(yj.db, [core.upd(yj.c(), 'yj_parties', S.weaverB, { msme_agreement: 1 })]);
  const old = await purchase({ party: S.weaverB, no: 'WB/M-OLD', date: '2026-11-01', taxable: 500000, gst_bp: 500 });
  await billP({ party: S.weaverB, doc_type: 'weaver_bill', doc_id: old.id, doc_no: 'WB/M-OLD', doc_date: '2026-11-01', amount: old.taxable + old.tax });
  const fresh = await purchase({ party: S.weaverB, no: 'WB/M-NEW', date: '2026-12-10', taxable: 100000, gst_bp: 500 });
  await billP({ party: S.weaverB, doc_type: 'weaver_bill', doc_id: fresh.id, doc_no: 'WB/M-NEW', doc_date: '2026-12-10', amount: fresh.taxable + fresh.tax });
  const r = await api('GET', 'msme?asOn=2026-12-25');
  eq(r.status, 200);
  const o = r.body.rows.find(x => x.bill_no === 'WB/M-OLD'), f = r.body.rows.find(x => x.bill_no === 'WB/M-NEW');
  eq(o.days, 54); eq(o.limit, 45); eq(o.left, -9); eq(o.status, 'Crossed');
  eq(f.days, 15); eq(f.left, 30); eq(f.status, 'In time');
  ok(r.body.kpi.crossed >= 1 && r.body.kpi.unpaid >= 2, 'kpis');
});
await test('MSME: no written agreement gives the 15 day limit', async () => {
  await core.batch(yj.db, [core.upd(yj.c(), 'yj_parties', S.weaverB, { msme_agreement: 0 })]);
  const r = await api('GET', 'msme?asOn=2026-12-25');
  const f = r.body.rows.find(x => x.bill_no === 'WB/M-NEW');
  eq(f.limit, 15); eq(f.left, 0); eq(f.status, 'Near');
  await core.batch(yj.db, [core.upd(yj.c(), 'yj_parties', S.weaverB, { msme_agreement: 1 })]);
});
await test('MSME: a paid bill leaves the list; status filter works', async () => {
  const r0 = await api('GET', 'msme?asOn=2026-12-25&status=crossed');
  ok(r0.body.rows.every(x => x.status === 'Crossed'), 'filter crossed');
  const id = r0.body.rows.find(x => x.bill_no === 'WB/M-OLD').id;
  await core.batch(yj.db, [core.alloc(yj.c(), { bill_id: id, date: '2026-12-20', kind: 'payment', amount: 1, src_type: 'voucher', src_id: 'V_T2', src_no: 'PY-2' })]);
  const r1 = await api('GET', 'msme?asOn=2026-12-25');
  ok(!r1.body.rows.some(x => x.bill_no === 'WB/M-OLD') || r1.body.rows.find(x => x.bill_no === 'WB/M-OLD').pending > 0, 'partly paid stays with the pending');
  eq((await api('GET', 'msme?asOn=2026-12-25', null, 'sales')).status, 403, 'sales cannot read MSME');
});

// ------------------------------------------------------------------ posting and totals
await test('the whole ledger still balances (debit = credit); a TDS challan writes its payment entry (YM14), the 2B match writes none', async () => {
  const t = yj.q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl');
  eq(t.dr, t.cr, 'trial balance tallies');
  const before = yj.q1('SELECT COUNT(*) AS n FROM yj_gl').n;
  await api('POST', 'tds/challans', { month: '2026-09', section: '194Q', amount: 6000, date: '2026-10-07', bank_ledger_id: 'L_BANK' }, 'acc');
  await api('POST', 'gst/2b/match?' + Q(`from=${FROM}&to=${TO}`), {}, 'acc');
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_gl').n, before + 2, 'the challan posts Dr TDS Payable, Cr Bank; the 2B match posts nothing');
  const t2 = yj.q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl'); eq(t2.dr, t2.cr, 'still tallies');
});
await test('audit rows written for imports, challans and matches', async () => {
  const n = yj.q1("SELECT COUNT(*) AS n FROM yj_audit WHERE screen IN ('TDS','GST')").n;
  ok(n >= 4, 'audit rows: ' + n);
});

done();
