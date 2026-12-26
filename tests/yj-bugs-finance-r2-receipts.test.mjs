// YJ finance round 2 regressions: receipts and payments (edit pending, PDC deposit into an inactive bank).
// Made-up data only. Run: node tests/yj-bugs-finance-r2-receipts.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const q1 = (sql, ...a) => yj.q1(sql, ...a);

await test('YJF2-001 payment edit: the bill pending for the edit popup includes this payment\'s own discount, TDS and debit note', async () => {
  // bill Rs 10,000.00 to a mill; paid Rs 9,000.00 with a discount of Rs 500.00 -> left Rs 500.00 on the bill
  const pb = await yj.fx.purchaseBill({ type: 'mill', party_id: S.millM1, taxable: 1000000, gst_bp: 0, date: '2026-10-05' });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', pb.id);
  const cr = await api('POST', 'payments', { date: '2026-12-01', party_id: S.millM1, mode: 'neft', bank_id: S.bank, amount: 900000,
    bills: [{ bill_id: bill.id, pay: 900000, disc: 50000 }] }, 'acc');
  eq(cr.status, 200, 'payment saved');
  const pid = cr.body.id;
  // the pending the edit popup starts from: the bill's full balance, because this payment's own use goes back on edit
  const edit = await api('GET', `payments/bills?party_id=${S.millM1}&voucher_id=${pid}`, undefined, 'acc');
  eq(edit.status, 200);
  const row = edit.body.rows.find(r => r.id === bill.id);
  ok(row, 'bill is listed for the edit');
  eq(row.pending, 1000000, 'edit starts from the full Rs 10,000.00 (own payment and discount given back)');
  // without the voucher (a new payment) the balance is what is really left
  const fresh = await api('GET', `payments/bills?party_id=${S.millM1}`, undefined, 'acc');
  eq(fresh.body.rows.find(r => r.id === bill.id).pending, 50000, 'new payment sees Rs 500.00 left');
});

await test('YJF2-002 PDC deposit: a cheque cannot be deposited into a bank that is switched off', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-10-05', credit_days: 30 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const r = await api('POST', 'receipts', { date: '2026-11-01', party_id: S.custZ, mode: 'cheque', bank_id: S.bank, cheque_no: '900', cheque_date: '2026-12-30', amount: 100000,
    bills: [{ bill_id: bill.id, adj: 100000 }] }, 'acc');
  eq(r.status, 200, 'PDC saved');
  const ch = q1('SELECT * FROM yj_cheques WHERE voucher_id=?', r.body.id);
  eq(ch.status, 'in_hand', 'cheque is a PDC in hand');
  // a bank that is switched off (the UI only lists active banks, but the API must refuse too)
  await core.batch(yj.db, [core.ins(yj.c(), 'yj_banks', { id: 'BK_OFF', bank_name: 'Sample Closed Bank', ac_no: '1', ifsc: 'SAMP0000001', branch: 'x', on_invoice: 0, active: 0, ledger_id: 'L_BANK_OFF' })]);
  const dep = await api('POST', 'cheques/' + ch.id + '/deposit', { date: '2026-12-31', bank_id: 'BK_OFF' }, 'acc');
  eq(dep.status, 400, 'deposit refused');
  ok(/not active/.test(dep.body.error.message), 'message says the bank is not active');
  eq(q1('SELECT status FROM yj_cheques WHERE id=?', ch.id).status, 'in_hand', 'cheque still in hand');
});

await test('YJF2-004 lists: a From date after the To date is refused (not an empty list that looks like no entries)', async () => {
  for (const u of ['receipts', 'payments']) {
    const r = await api('GET', `${u}?from=2026-12-31&to=2026-01-01`, undefined, 'acc');
    eq(r.status, 400, u + ': reversed range refused');
    ok(/From date is after the To date/.test(r.body.error.message), u + ': message');
  }
  const v = await api('GET', 'vouchers?from=2026-12-31&to=2026-01-01', undefined, 'acc');
  eq(v.status, 400, 'vouchers: reversed range refused');
});

done();
