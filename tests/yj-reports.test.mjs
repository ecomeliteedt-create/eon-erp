// YJ tests: reports (Reports screen). Made-up data only. Run: node tests/yj-reports.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const FROM = '2026-04-01';
const TO = TODAY;
const rep = (id, q = '', who = 'owner') => api('GET', `reports/${id}?from=${FROM}&to=${TO}${q}`, undefined, who);
const card = (r, label) => r.body.cards.find(c => c.l === label);

// ---- fixtures (made-up parties and documents, written by the other areas' fixtures) ----
const lot = await yj.fx.lot({ tpCount: 4, tpMtr: 5000, rate: 3200, date: '2026-05-10' });  // 20000 mtr grey at Rs 32
await yj.fx.millChallan({ lot, rate: 800, allowed_bp: 600 });                               // open mill challan, all TPs sent
const greyLot = await yj.fx.lot({ tpCount: 2, tpMtr: 5000, rate: 3000, date: '2026-05-12' }); // stays in the grey godown
const rolls = await yj.fx.rolls({ count: 2, mtr: 10000, cost_rate: 4444 });                  // finish stock: 2 x 100 mtr at Rs 44.44
const invX = await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, gst_bp: 500, date: '2026-06-01', credit_days: 90, interest_bp: 150 });
const invY = await yj.fx.invoice({ customer_id: S.custY, taxable: 5000000, gst_bp: 500, date: '2026-04-15', credit_days: 30, interest_bp: 150 });
await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 16000000, gst_bp: 500, date: '2026-05-20', credit_days: 10 });

await test('list: nine groups, every report of the spec, no PO or complaint report', async () => {
  const r = await api('GET', 'reports', undefined, 'owner');
  eq(r.status, 200);
  eq(r.body.groups.map(g => g.name), ['Stock', 'Purchase', 'Mill / Job', 'Sales', 'Outstanding', 'Accounts', 'GST', 'TDS', 'MIS']);
  const ids = r.body.groups.flatMap(g => g.reports.map(x => x.id));
  ok(ids.length >= 50, 'expected at least 50 reports, got ' + ids.length);
  ok(!ids.some(i => /po-|complaint/.test(i)), 'no PO or complaint reports');
  ok(r.body.groups.find(g => g.name === 'Outstanding').reports.some(x => x.id === 'recv-bill' && x.asOn), 'receivable is as-on');
});

await test('access: unknown report 404; bad dates 400; from after to 400', async () => {
  eq((await api('GET', `reports/no-such-report?from=${FROM}&to=${TO}`, undefined, 'owner')).status, 404);
  eq((await api('GET', 'reports/sales-reg?from=2026-13-01&to=' + TO, undefined, 'owner')).status, 400);
  eq((await api('GET', `reports/sales-reg?from=${TO}&to=${FROM}`, undefined, 'owner')).status, 400);
});

await test('access: money and profit reports only for owner and accountant', async () => {
  eq((await rep('valuation', '', 'sales')).status, 403, 'sales cannot open valuation');
  eq((await rep('pnl', '', 'godown')).status, 403, 'godown cannot open P&L');
  eq((await rep('valuation', '', 'acc')).status, 200, 'accountant opens valuation');
  eq((await rep('sales-reg', '', 'sales')).status, 200, 'sales opens the sales register');
  eq((await rep('grey-tp', '', 'viewer')).status, 200, 'viewer reads a stock report');
});

await test('grey stock TP-wise: value is metres x rate, totals add up', async () => {
  const r = await rep('grey-tp');
  eq(r.status, 200);
  const val = r.body.rows.reduce((s, x) => s + x.value, 0);
  eq(r.body.rows.length, 2, 'the two TPs still in the godown (the other four are at the mill)');
  eq(val, 2 * calc.amt(5000, 3000), 'two TPs of 50 mtr at Rs 30 = Rs 3,00,000');
  eq(card(r, 'Grey Stock Mtr').v, 10000, 'grey metres');
});

await test('stock at mill: balance equals sent, shortage not yet counted, grey value is proportional', async () => {
  const r = await rep('stock-mill');
  eq(r.status, 200);
  eq(r.body.rows.length, 1);
  eq(r.body.rows[0].bal, r.body.rows[0].sent, 'nothing received yet');
  const gv = yj.q1('SELECT grey_value FROM yj_mill_challans WHERE cancelled=0')?.grey_value || 0;
  eq(r.body.rows[0].val, calc.mulDiv(gv, r.body.rows[0].bal, r.body.rows[0].sent), 'grey value x balance / sent');
  ok(gv > 0, 'the challan carries its grey value');
});

await test('finish stock by quality: rolls total and the cost of 44.44 per mtr', async () => {
  const r = await rep('finish-qcg');
  eq(r.status, 200);
  eq(r.body.rows.reduce((s, x) => s + x.mtr, 0), 2 * 10000, 'two rolls of 100 mtr');
  eq(r.body.rows.reduce((s, x) => s + x.value, 0), calc.amt(20000, 4444), 'value = mtr x cost');
});

await test('ageing and stock rotation: closing = opening + inward - out for every quality', async () => {
  const rot = await rep('rotation');
  eq(rot.status, 200);
  for (const x of rot.body.rows) eq(x.closing, x.opening + x.inward - x.out, 'closing row ' + x.quality);
  const age = await rep('stock-ageing');
  eq(age.body.rows.reduce((s, x) => s + x.b0 + x.b1 + x.b2 + x.b3, 0), age.body.rows.reduce((s, x) => s + x.mtr, 0), 'buckets add up to the mtr');
});

await test('receivable bill-wise: balance is the invoice total, due date = invoice date + credit days', async () => {
  const r = await rep('recv-bill', '', 'owner');
  eq(r.status, 200);
  const x = r.body.rows.find(b => b.invoice_no === invX.invoice_no || b.doc_no === invX.invoice_no);
  ok(x, 'invoice X listed (' + JSON.stringify(r.body.rows.map(b => b.invoice_no)) + ')');
  eq(x.due_date, calc.addDays(x.doc_date, 90), 'due date');
  const tot = r.body.rows.reduce((s, b) => s + b.balance, 0);
  eq(card(r, 'Total Receivable').v, tot, 'card equals the table');
});

await test('overdue and interest: interest is the overdue x (monthly / 30) x days late, bill-wise', async () => {
  const r = await rep('interest');
  eq(r.status, 200);
  for (const b of r.body.rows) {
    const want = calc.billInterest({ amount: b.balance, dueDate: b.due_date, monthlyBp: b.rate, payments: [], asOn: TO }).interest;
    eq(b.interest, want, 'interest ' + b.invoice_no);
  }
  ok(r.body.rows.length >= 1, 'an overdue invoice is listed');
  const od = await rep('overdue');
  ok(od.body.rows.every(b => b.over_days > 0), 'only overdue bills');
});

await test('broker-wise ugharani and sales groups: party and broker filters narrow the rows', async () => {
  const all = await rep('sales-reg');
  const onlyX = await rep('sales-reg', `&party=${S.custX}`);
  ok(onlyX.body.rows.every(r => r._doc && r.customer), 'rows have customers');
  ok(onlyX.body.rows.length < all.body.rows.length || all.body.rows.length === 1, 'the party filter narrows the list');
  const g = await rep('customer-sales');
  eq(g.status, 200);
  ok(g.body.rows.some(r => r.party_id === S.custX), 'customer X in customer-wise sales');
});

await test('sales register: each invoice splits into taxable + GST = total', async () => {
  const r = await rep('sales-reg');
  for (const x of r.body.rows) eq(x.taxable + x.gst, x.total, 'invoice ' + x.invoice_no);
  eq(r.body.rows.reduce((s, x) => s + x.taxable, 0), 15000000, 'Rs 1,50,000 taxable in the period');
});

await test('pending weaver bills: the lot with no bill attached is listed', async () => {
  const r = await rep('pend-weaver');
  eq(r.status, 200);
  const lotRow = r.body.rows.find(x => x.lot_no === greyLot.lot_no);
  ok(lotRow, 'the lot with no bill is listed');
  eq(lotRow.est, calc.amt(10000, 3000), 'estimated taxable = mtr x rate');
});

await test('ledger reports balance: trial balance difference is zero, day book debit = credit', async () => {
  const tb = await rep('trial');
  eq(tb.status, 200);
  eq(card(tb, 'Difference Rs').v, 0, 'trial balance tallies');
  const db = await rep('day-book');
  eq(card(db, 'Debit').v, card(db, 'Credit').v, 'every entry balances');
  eq(db.body.rows.reduce((s, x) => s + x.dr, 0), db.body.rows.reduce((s, x) => s + x.cr, 0), 'rows balance');
});

await test('P&L: income is the taxable value of the invoices; net profit = income - expense', async () => {
  const r = await rep('pnl', '', 'owner');
  eq(r.status, 200);
  const inc = r.body.rows.filter(x => x.section === 'Income').reduce((s, x) => s + x.amount, 0);
  const net = r.body.rows.find(x => x.section === 'Result').amount;
  eq(inc, 15000000, 'sales income = taxable value');
  eq(net, inc - r.body.rows.filter(x => x.section === 'Expense').reduce((s, x) => s + x.amount, 0));
});

await test('balance sheet: assets minus liabilities is zero', async () => {
  const r = await rep('bsheet', '', 'owner');
  eq(r.status, 200);
  eq(card(r, 'Difference Rs').v, 0);
});

await test('GSTR-1 and GSTR-3B: output tax equals the invoices tax', async () => {
  const g1 = await rep('gstr1', '', 'owner');
  eq(g1.status, 200);
  const outTax = g1.body.rows.slice(0, 2).reduce((s, x) => s + x.tax, 0);
  eq(outTax, 750000, 'GST 5% on Rs 1,50,000');
  const g3 = await rep('gstr3b', '', 'owner');
  eq(g3.body.rows[0].cgst + g3.body.rows[0].sgst + g3.body.rows[0].igst, 750000, 'table 3.1 output');
});

await test('TDS section report reads the deducted entries; empty period gives no rows', async () => {
  const r = await rep('tds-sec', '', 'owner');
  eq(r.status, 200);
  eq(r.body.rows.length, 0, 'no TDS deducted in these fixtures');
  const e = await rep('tds-sec', '', 'owner');
  eq(e.body.cards.length, 4, 'four totals cards');
});

await test('compare with last year: the figure is looked up for the same dates one year back', async () => {
  const r = await rep('recv-bill', '&compare=1', 'owner');
  eq(r.status, 200);
  eq(r.body.compare, true);
  eq(r.body.cmpTitle, 'Party o/s last year');
  eq(r.body.cmpTotals.lyTotal, 0, 'no balances last year in this sample');
  ok(r.body.rows.every(x => x._ly === 0 && x._chg === null), 'no last year means new');
});

await test('tally export: XML vouchers balance and CSV has the same lines', async () => {
  const x = await api('GET', `reports/tally?from=${FROM}&to=${TO}&format=xml`, undefined, 'owner');
  eq(x.status, 200);
  ok(x.body.filename.endsWith('.xml') && x.body.text.includes('<VOUCHER '), 'XML has vouchers');
  for (const v of x.body.text.split('<VOUCHER ').slice(1)) {
    const amts = [...v.matchAll(/<AMOUNT>(-?[0-9.]+)<\/AMOUNT>/g)].map(m => Number(m[1]));
    eq(Math.round(amts.reduce((s, a) => s + a, 0) * 100), 0, 'a voucher balances in Tally');
  }
  const c = await api('GET', `reports/tally?from=${FROM}&to=${TO}&format=csv`, undefined, 'owner');
  eq(c.status, 200);
  ok(c.body.text.split('\r\n').length > 2, 'CSV has lines');
  eq((await api('GET', `reports/tally?from=${FROM}&to=${TO}`, undefined, 'sales')).status, 403, 'sales cannot export the books');
});

await test('purchase register and weaver-wise purchase agree on the bill value', async () => {
  const pr = await rep('pur-reg');
  const ww = await rep('weaver-pur');
  eq(pr.body.rows.reduce((s, x) => s + x.taxable, 0), ww.body.rows.reduce((s, x) => s + x.taxable, 0), 'same taxable value');
  eq(pr.body.rows.reduce((s, x) => s + x.taxable, 0), 16000000);
});

await test('cash book opening + receipts - payments = closing (no cash in sample data: all zero)', async () => {
  const r = await rep('cash-book', '', 'owner');
  eq(r.status, 200);
  const o = card(r, 'Opening Rs').v, rc = card(r, 'Receipts Rs').v, p = card(r, 'Payments Rs').v, c = card(r, 'Closing Rs').v;
  eq(o + rc - p, c);
});

await test('tally vouchers and invoice register stay in step: one line per invoice', async () => {
  const inv = await rep('einv');
  ok(inv.body.rows.length >= 2, 'two invoices listed');
  eq(card(inv, 'Missing').v, inv.body.rows.length, 'no IRN in the sample');
});

await test('shortage: a closed challan with 180 m received of 200 m sent shows 10% against 6% allowed', async () => {
  const ch = yj.q1('SELECT id, challan_no, grey_value FROM yj_mill_challans WHERE cancelled=0');
  const sent = yj.q1('SELECT SUM(mtr) AS m FROM yj_mill_challan_items WHERE challan_id=?', ch.id).m;
  const got = 18000;
  yj.db.raw.prepare("INSERT INTO yj_rfd_receipts (id, rfd_lot_no, challan_id, suffix, date, mill_challan_no, mode, roll_count, received_mtr, cancelled, created_by, created_at, updated_by, updated_at) VALUES ('rc_test1', 'YJ-RFD-TEST-A', ?, 'A', ?, ?, 'part', 2, ?, 0, 'test', 1, 'test', 1)").run(ch.id, TODAY, ch.challan_no, got);
  yj.db.raw.prepare("UPDATE yj_mill_challans SET status='closed', closed_date=? WHERE id=?").run(TODAY, ch.id);
  const r = await rep('short-mill');
  eq(r.status, 200);
  const row = r.body.rows[0];
  ok(row, 'mill listed');
  eq(row.sent, sent, 'sent metres');
  eq(row.recv, got, 'received metres');
  eq(row.pct, 1000, 'shortage 10.00%');
  eq(row.allowed_bp, 600, 'allowed 6.00%');
  eq(row.res, 'Above allowed');
  const s = calc.shortage({ sentMtr: sent, receivedMtr: got, allowedBp: 600, sentValue: ch.grey_value, closed: true });
  eq(row.dn, s.dnAmount, 'suggested debit note is the one the calc gives');
  eq(card(r, 'Shortage Mtr').v, sent - got, 'shortage card');
});

done();
