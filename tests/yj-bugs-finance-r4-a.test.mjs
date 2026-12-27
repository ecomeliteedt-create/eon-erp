// YJ finance round 4 regressions (part a): GSTR-3B report vs GST screen, GSTR-1 JSON B2C, receipt edit keeps on-account adjustments,
// 30-day cash-flow window, 180-day ITC reversal interest rate.
// Made-up data only. Run: node tests/yj-bugs-finance-r4-a.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const q1 = (sql, ...a) => yj.q1(sql, ...a);
const rowOf = (rows, pred) => (rows || []).find(pred);

await test('YJF4-001 GSTR-3B report: interest debit notes are in table 3.1, same as the GST screen', async () => {
  // invoice Rs 10,000.00 in Nov (no GST, so only the taxable value matters here); overdue bill of Sept, interest note posted on 30-11-2026
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 1000000, gst_bp: 0, date: '2026-09-05', credit_days: 30, interest_bp: 150 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const note = await api('POST', 'interest/notes', { party_id: S.custX, date: '2026-11-30', bill_ids: [bill.id], rate_bp: 150 }, 'acc');
  eq(note.status, 200, 'interest note posted');
  ok(note.body.amount > 0, 'interest is due on the note');
  const screen = await api('GET', 'gst/gstr3b?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(screen.status, 200, 'GST screen 3B opens');
  const rep = await api('GET', 'reports/gstr3b?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(rep.status, 200, 'GSTR-3B report opens');
  const out = rowOf(rep.body.rows, r => r.table === '3.1');
  eq(out.taxable, screen.body.out.taxable, 'outward taxable in the report = GST screen (note interest included)');
  eq(out.igst + out.cgst + out.sgst, screen.body.out.gst, 'output tax in the report = GST screen');
});

await test('YJF4-002 GSTR-1 JSON: B2C invoices (no GSTIN) are in the upload, so its totals match the screen', async () => {
  // customer without GSTIN: Rs 10,000.00 taxable in the month
  await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 500, date: '2026-11-08', credit_days: 30 });
  const screen = await api('GET', 'gst/gstr1?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  const b2c = rowOf(screen.body.rows, r => r.kind === 'Invoice' && !r.gstin);
  ok(b2c, 'the screen has the B2C invoice');
  const js = await api('GET', 'gst/gstr1-json?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(js.status, 200, 'JSON opens');
  const sec = js.body.gstr1.b2cs || [];
  const txval = sec.reduce((t, x) => t + Math.round(Number(x.txval) * 100), 0);
  eq(txval, b2c.taxable, 'B2C taxable in the JSON (b2cs) = screen B2C taxable');
});

await test('YJF4-003 receipt edit: an amount adjusted to a bill from the on-account part is kept', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-10-05', credit_days: 30 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  // Rs 10,000.00 received on account
  const r = await api('POST', 'receipts', { date: '2026-10-10', party_id: S.custZ, mode: 'neft', bank_id: S.bank, amount: 1000000, bills: [] }, 'acc');
  eq(r.status, 200, 'receipt on account saved');
  // Rs 3,000.00 of it adjusted to the bill afterwards
  const adj = await api('POST', `receipts/${r.body.id}/adjust`, { date: '2026-10-12', bills: [{ bill_id: bill.id, amount: 300000 }] }, 'acc');
  eq(adj.status, 200, 'adjusted to the bill');
  // the receipt is edited (same amount, no bills in the form)
  const ed = await api('PUT', `receipts/${r.body.id}`, { date: '2026-10-10', party_id: S.custZ, mode: 'neft', bank_id: S.bank, amount: 1000000, bills: [] }, 'acc');
  eq(ed.status, 409, 'edit refused while part of it is adjusted to a bill (it would wipe that adjustment)');
  const paid = yj.q('SELECT COALESCE(SUM(amount),0) AS s FROM yj_allocs WHERE bill_id=?', bill.id)[0].s;
  eq(paid, 300000, 'the bill keeps the Rs 3,000.00 adjusted from the receipt');
  const v = await api('GET', `receipts/${r.body.id}`, undefined, 'acc');
  eq(v.body.voucher.on_account, 700000, 'Rs 7,000.00 still on account');
});

await test('YJF4-004 cash-flow 30 days: a bill due beyond the 30-day window is not in the money-in rows', async () => {
  // bill dated 01-12-2026 with 90 days credit: due 01-03-2027, 70 days after the as-on date 20-12-2026
  await yj.fx.invoice({ customer_id: S.custX, taxable: 1000000, gst_bp: 0, date: '2026-12-01', credit_days: 90 });
  const cf = await api('GET', 'reports/cashflow?to=2026-12-20', undefined, 'owner');
  eq(cf.status, 200, 'cash-flow opens');
  // Week 5 covers days 29-35 only: a bill 70 days out must not be clamped into it
  eq(cf.body.rows[5].recv, 0, 'Week 5 holds no receivable due 70 days after the as-on date');
});

console.log('skip - YJF4-005 180-day ITC reversal interest: Owner decision: rule not applied for now (pending)');
if (false) await test('YJF4-005 180-day ITC reversal interest: the statutory 18% a year, not the GST-on-interest setting (0 by default)', async () => {
  // purchase bill of Rs 10,000.00 + 5% GST (Rs 500.00 ITC) dated 05-01-2026, unpaid on 20-12-2026 (349 days; 169 days past 180)
  const pb = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 1000000, gst_bp: 500, date: '2026-01-05', credit_days: 30 });
  const r = await api('GET', 'reports/rev180?to=2026-12-20', undefined, 'owner');
  eq(r.status, 200, '180-day report opens');
  const row = rowOf(r.body.rows, x => x.doc_no === pb.bill_no);
  ok(row, 'the bill is in the 180-day list');
  eq(row.itc, 50000, 'ITC to reverse is the GST on the unpaid bill');
  eq(row.interest, 4315, 'interest is 18% a year on the ITC for 169 days (Rs 43.15)');
});

done();
