// YJ finance round 4 regressions (part d): a PDC cannot be cleared or returned (bounced) before the day it was deposited.
// Made-up data only. Run: node tests/yj-bugs-finance-r4-d.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const q1 = (sql, ...a) => yj.q1(sql, ...a);

async function depositedPdc(no, depositDate) {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-10-05', credit_days: 30 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const r = await api('POST', 'receipts', { date: '2026-11-01', party_id: S.custZ, mode: 'cheque', bank_id: S.bank, cheque_no: no, cheque_date: '2026-11-20', amount: 100000, bills: [{ bill_id: bill.id, adj: 100000 }] }, 'acc');
  // the cheque is dated 20-11 but it is a PDC only if dated after the receipt: receipt dated 01-11 with cheque 20-11 -> PDC in hand
  eq(r.status, 200, 'PDC saved');
  const cq = q1('SELECT * FROM yj_cheques WHERE voucher_id=?', r.body.id);
  const dep = await api('POST', `cheques/${cq.id}/deposit`, { date: depositDate, bank_id: S.bank }, 'acc');
  eq(dep.status, 200, 'deposited on ' + depositDate);
  return { cq, v: r.body };
}

await test('YJF4-008 PDC clear: a cheque cannot be marked cleared on a date before it was deposited', async () => {
  const { cq } = await depositedPdc('D-1', '2026-11-25');
  const c = await api('POST', `cheques/${cq.id}/clear`, { date: '2026-11-22' }, 'acc');
  eq(c.status, 400, 'clear date before the deposit date refused');
  eq(q1('SELECT status FROM yj_cheques WHERE id=?', cq.id).status, 'deposited', 'the cheque stays deposited');
});

await test('YJF4-009 PDC return (bounce): the return cannot be dated before the deposit date', async () => {
  const { cq } = await depositedPdc('D-2', '2026-11-25');
  const rt = await api('POST', `cheques/${cq.id}/return`, { return_date: '2026-11-22', reason: 'Funds short' }, 'acc');
  eq(rt.status, 400, 'return date before the deposit date refused');
  eq(q1('SELECT status FROM yj_cheques WHERE id=?', cq.id).status, 'deposited', 'the cheque stays deposited');
});

done();
