// YJ finance round 4 regressions (part c): an on-account adjustment cannot be dated before the receipt it comes from;
// a cheque issued as a PDC is already out of the bank in the books, so the 30-day cash-flow does not take it out again.
// Made-up data only. Run: node tests/yj-bugs-finance-r4-c.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const q1 = (sql, ...a) => yj.q1(sql, ...a);
const rowOf = (rows, pred) => (rows || []).find(pred);

await test('YJF4-006 adjust: an on-account adjustment dated before its receipt is refused', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-10-05', credit_days: 30 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custZ, mode: 'neft', bank_id: S.bank, amount: 1000000, bills: [] }, 'acc');
  eq(r.status, 200, 'receipt on account saved');
  const adj = await api('POST', `receipts/${r.body.id}/adjust`, { date: '2026-11-01', bills: [{ bill_id: bill.id, amount: 300000 }] }, 'acc');
  eq(adj.status, 400, 'adjustment dated before the receipt refused');
  eq(yj.q('SELECT COALESCE(SUM(amount),0) AS s FROM yj_allocs WHERE bill_id=?', bill.id)[0].s, 0, 'the bill is not paid');
});

await test('YJF4-007 cash-flow: a cheque we issued (already credited to the bank) is not taken out a second time', async () => {
  // weaver bill Rs 10,000.00; payment on 10-12-2026 by cheque dated 30-12-2026 (issued, not yet cleared)
  const pb = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 1000000, gst_bp: 0, date: '2026-12-01', credit_days: 30 });
  const p = await api('POST', 'payments', { date: '2026-12-10', party_id: S.weaverA, mode: 'cheque', bank_id: S.bank, cheque_no: 'IS-1', cheque_date: '2026-12-30', amount: 1000000, bills: [{ bill_id: pb.bill_id, pay: 1000000 }] }, 'acc');
  eq(p.status, 200, 'cheque payment saved');
  const cf = await api('GET', 'reports/cashflow?to=2026-12-20', undefined, 'owner');
  eq(cf.status, 200, 'cash-flow opens');
  const pdcOut = cf.body.rows.reduce((t, r) => t + r.pdcOut, 0);
  eq(pdcOut, 0, 'the issued cheque is not counted as PDC out (the bank was credited on issue)');
});

done();
