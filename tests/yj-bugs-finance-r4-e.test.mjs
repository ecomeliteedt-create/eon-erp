// YJ finance round 4 regressions (part e): an unpaid interest debit note is not an overdue bill (Outstanding list rule),
// so the Overdue report and the Receivable ageing must not count it as overdue either.
// Made-up data only. Run: node tests/yj-bugs-finance-r4-e.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const q1 = (sql, ...a) => yj.q1(sql, ...a);

await test('YJF4-010 overdue report: an unpaid interest debit note is not an overdue bill (same as the Outstanding list)', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 1000000, gst_bp: 0, date: '2026-09-05', credit_days: 30, interest_bp: 150 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const note = await api('POST', 'interest/notes', { party_id: S.custX, date: '2026-11-30', bill_ids: [bill.id], rate_bp: 150 }, 'acc');
  eq(note.status, 200, 'interest note posted');
  const asOn = '2026-12-20';
  const os = await api('GET', `outstanding?asOn=${asOn}`, undefined, 'owner');
  const od = await api('GET', `reports/overdue?to=${asOn}`, undefined, 'owner');
  eq(od.status, 200, 'overdue report opens');
  const noteRows = od.body.rows.filter(r => String(r.invoice_no || '').startsWith('IN') || r.invoice_no === note.body.note_no);
  eq(noteRows.length, 0, 'the interest debit note is not in the overdue report');
  const odTotal = od.body.rows.reduce((t, r) => t + r.balance, 0);
  eq(odTotal, os.body.kpi.overdue, 'overdue report total = Outstanding overdue figure');
});

await test('YJF4-011 credit check: an unpaid interest debit note alone does not make the customer overdue beyond dhara', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custY, taxable: 1000000, gst_bp: 0, date: '2026-09-05', credit_days: 30, interest_bp: 150 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  // pay the invoice in full on time (no overdue invoice left), then only the interest note is open
  await yj.fx.settle({ bill_id: bill.id, amount: 1000000, date: '2026-10-01' });
  const note = await api('POST', 'interest/notes', { party_id: S.custY, date: '2026-11-30', bill_ids: [bill.id], rate_bp: 150 }, 'acc');
  eq(note.status, 400, 'no interest is due on a paid bill (nothing to note)');
  const inv2 = await yj.fx.invoice({ customer_id: S.custY, taxable: 500000, gst_bp: 0, date: '2026-09-05', credit_days: 30, interest_bp: 150 });
  const bill2 = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv2.id);
  const n2 = await api('POST', 'interest/notes', { party_id: S.custY, date: '2026-11-30', bill_ids: [bill2.id], rate_bp: 150 }, 'acc');
  eq(n2.status, 200, 'interest note posted on the open bill');
  await yj.fx.settle({ bill_id: bill2.id, amount: 500000, date: '2026-12-01' });
  const cc = await core.creditCheck(yj.c(), S.custY, 0, '2026-12-20');
  eq(cc.overdue, 0, 'nothing is overdue beyond dhara: the bill is paid and the note is not an overdue bill');
});

done();
