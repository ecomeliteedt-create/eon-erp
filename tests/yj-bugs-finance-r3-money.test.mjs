// YJ finance round 3 regressions: receipts over-allocation, balance sheet after a profit year, GST 3B and brokerage net of credit notes,
// cancelled PDC shown as a bounced cheque, cash-flow overdue PDCs.
// Made-up data only. Run: node tests/yj-bugs-finance-r3-money.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const q1 = (sql, ...a) => yj.q1(sql, ...a);
const reportRow = (body, pred) => (body.rows || []).find(pred);

// a credit note row written straight to the tables (the reports read these columns)
async function creditNote({ no, date, taxable, cgst, sgst, igst, invoice, customer }) {
  const id = core.newId('cn'), total = taxable + cgst + sgst + igst;
  await core.batch(yj.db, [core.ins(yj.c(), 'yj_credit_notes', { id, cn_no: no, date, customer_id: customer, invoice_id: invoice, kind: 'return', reason: 'Sample return',
    roll_count: 0, mtr: 0, taxable, cgst, sgst, igst, round_off: 0, total, irn_status: 'na', cancelled: 0 })]);
  return id;
}

await test('YJF3-001 receipt adjust: the same bill twice in one request cannot take more than its pending balance', async () => {
  // bill Rs 10,000.00 (no GST); Rs 5,000.00 already received against it -> Rs 5,000.00 pending
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-10-05', credit_days: 30 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const first = await api('POST', 'receipts', { date: '2026-10-10', party_id: S.custZ, mode: 'neft', bank_id: S.bank, amount: 500000, bills: [{ bill_id: bill.id, adj: 500000 }] }, 'acc');
  eq(first.status, 200, 'receipt against the bill saved');
  // Rs 10,000.00 on account from another receipt
  const onacc = await api('POST', 'receipts', { date: '2026-10-11', party_id: S.custZ, mode: 'neft', bank_id: S.bank, amount: 1000000, bills: [] }, 'acc');
  eq(onacc.status, 200, 'receipt on account saved');
  // adjust Rs 3,000.00 twice against the same bill (pending is only Rs 5,000.00)
  const adj = await api('POST', `receipts/${onacc.body.id}/adjust`, { date: '2026-10-12', bills: [{ bill_id: bill.id, amount: 300000 }, { bill_id: bill.id, amount: 300000 }] }, 'acc');
  eq(adj.status, 400, 'over-allocation refused');
  const paid = yj.q('SELECT COALESCE(SUM(amount),0) AS s FROM yj_allocs WHERE bill_id=?', bill.id)[0].s;
  eq(paid, 500000, 'bill has only the first receipt against it (Rs 5,000.00)');
});

await test('YJF3-002 balance sheet: profit of an earlier year is in the liabilities side, so the check is zero in later years', async () => {
  // Rs 10,000.00 sale in FY 2526 (January 2026), nothing received; balance sheet as on 31-12-2026 (FY 2627, no profit yet)
  await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-01-10', credit_days: 30 });
  const bs = await api('GET', 'reports/bsheet?to=2026-12-31', undefined, 'owner');
  eq(bs.status, 200, 'balance sheet opens');
  const check = reportRow(bs.body, r => r.side === 'Check');
  ok(check, 'check row is there');
  eq(check.amount, 0, 'assets minus liabilities is zero (the Rs 10,000.00 profit of the earlier year is counted)');
});

await test('YJF3-003 GST 3B report: credit notes reduce the outward taxable value and the output tax (same as GST summary)', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 1000000, gst_bp: 500, date: '2026-11-05', credit_days: 30 });
  const invRow = q1('SELECT * FROM yj_invoices WHERE id=?', inv.id);
  await creditNote({ no: 'CN-R3-1', date: '2026-11-20', taxable: 200000, cgst: 5000, sgst: 5000, igst: 0, invoice: inv.id, customer: S.custX });
  const r = await api('GET', 'reports/gstr3b?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(r.status, 200, 'GSTR-3B report opens');
  const out = reportRow(r.body, x => x.table === '3.1');
  eq(out.taxable, invRow.taxable - 200000, 'outward taxable is the invoice less the return');
  eq(out.cgst, invRow.cgst - 5000, 'output CGST is less the credit note tax');
  eq(out.sgst, invRow.sgst - 5000, 'output SGST is less the credit note tax');
  const g = await api('GET', 'gst/gstr3b?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(out.cgst, g.body.out.cgst, 'same CGST as the GST screen');
});

await test('YJF3-004 brokerage report: commission on a sales return comes back (net of the credit note share of the invoice)', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-11-05', credit_days: 30, broker_id: 'P_brokerP' });
  yj.db.raw.prepare('UPDATE yj_invoices SET brokerage=? WHERE id=?').run(20000, inv.id);   // Rs 200.00 commission on the Rs 10,000.00 invoice
  await creditNote({ no: 'CN-R3-2', date: '2026-11-20', taxable: 500000, cgst: 0, sgst: 0, igst: 0, invoice: inv.id, customer: S.custZ });
  const r = await api('GET', 'reports/brokerage?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(r.status, 200, 'brokerage report opens');
  const row = reportRow(r.body, x => x.party_id === 'P_brokerP');
  ok(row, 'broker row is there');
  eq(row.sale, 500000, 'sale is net of the returned half');
  eq(row.comm, 10000, 'commission is net of the returned half (Rs 100.00)');
});

await test('YJF3-005 receipts list: a cancelled PDC is not counted as a bounced cheque', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-10-05', credit_days: 30 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const r = await api('POST', 'receipts', { date: '2026-11-01', party_id: S.custZ, mode: 'cheque', bank_id: S.bank, cheque_no: '777', cheque_date: '2026-12-30', amount: 100000, bills: [{ bill_id: bill.id, adj: 100000 }] }, 'acc');
  eq(r.status, 200, 'PDC saved');
  const c = await api('POST', `receipts/${r.body.id}/cancel`, { reason: 'Entered twice' }, 'acc');
  eq(c.status, 200, 'cancelled');
  const list = await api('GET', 'receipts?from=2026-01-01&to=2026-12-31', undefined, 'acc');
  eq(list.body.kpi.returned_n, 0, 'cancelled PDC is not in the returned cheques count');
  eq(list.body.kpi.returned, 0, 'nor in the returned amount');
});

await test('YJF3-006 cash-flow: a PDC in hand that is already past its date is shown as overdue, not dropped', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-10-05', credit_days: 30 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  // PDC dated 10-12 (in the past against the as-on date 20-12), not deposited yet
  const r = await api('POST', 'receipts', { date: '2026-11-01', party_id: S.custZ, mode: 'cheque', bank_id: S.bank, cheque_no: '778', cheque_date: '2026-12-10', amount: 100000, bills: [{ bill_id: bill.id, adj: 100000 }] }, 'acc');
  eq(r.status, 200, 'PDC saved');
  const cf = await api('GET', 'reports/cashflow?to=2026-12-20', undefined, 'owner');
  eq(cf.status, 200, 'cash-flow opens');
  const overdue = cf.body.rows[0];
  eq(overdue.week, 'Overdue', 'first row is the overdue row');
  eq(overdue.pdcIn, 100000, 'the PDC in hand is in the overdue row');
});

done();
