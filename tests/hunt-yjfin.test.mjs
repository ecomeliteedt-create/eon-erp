// Hunt round, Yamuna Ji finance and ledger (HUNT-YJF-nn). Made-up data only.
// Run: node --no-warnings tests/hunt-yjfin.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const BANK_CHARGES = () => yj.q1("SELECT COALESCE(SUM(dr),0) AS v FROM yj_gl WHERE ledger_id=?", core.LED.BANK_CHARGES).v;
const SUSPENSE = () => yj.q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', core.LED.SUSPENSE).b;
const BANK_BAL = () => yj.q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', core.LED.BANK).b;

await test('HUNT-YJF-01 GSTR-1 JSON: a credit note to an unregistered buyer with no linked invoice is listed in cdnur; Rs 2.1 lakh is under the limit, so typ B2CS', async () => {
  const id = core.newId('cn'), taxable = 200000, cgst = 5000, sgst = 5000;
  await core.batch(yj.db, [core.ins(yj.c(), 'yj_credit_notes', { id, cn_no: 'CN-HUNT-1', date: '2026-11-20', customer_id: S.custZ, invoice_id: null, kind: 'return',
    reason: 'Sample return', roll_count: 0, mtr: 0, taxable, cgst, sgst, igst: 0, round_off: 0, total: taxable + cgst + sgst, irn_status: 'na', cancelled: 0 })]);
  const r = await api('GET', 'gst/gstr1-json?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(r.status, 200, 'GSTR-1 JSON opens');
  const note = r.body.gstr1.cdnur.find(n => n.nt_num === 'CN-HUNT-1');
  ok(note, 'the note to the unregistered buyer is in cdnur');
  eq(note.typ, 'B2CS', 'no linked invoice: the note itself (Rs 2.1 lakh) is under the limit, so typ B2CS (owner rule)');
});

await test('HUNT-YJF-02 cheque return: a PDC returned before it was deposited posts its bank charges to Bank Charges / Suspense, the bank is not credited', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 4000000, date: '2026-11-01' });
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'cheque', amount: inv.total, bank_id: S.bank, cheque_no: 'CHQ-HUNT-2',
    cheque_date: '2026-12-20', bills: [{ bill_id: inv.bill_id, adj: inv.total }] });
  eq(r.status, 200, 'PDC receipt saved');
  const ck = yj.q1('SELECT * FROM yj_cheques WHERE voucher_id=?', r.body.id);
  eq(ck.status, 'in_hand', 'the cheque is in hand, not deposited');
  const bc0 = BANK_CHARGES(), bank0 = BANK_BAL();
  const sus0 = SUSPENSE();
  const ret = await api('POST', 'cheques/' + ck.id + '/return', { return_date: '2026-12-12', reason: 'Sample: returned', bank_charges: 50000 });
  eq(ret.status, 200, 'the return is accepted (owner rule: charges posted, not to the bank)');
  eq(BANK_CHARGES() - bc0, 50000, 'Bank Charges is debited with the charges');
  eq(SUSPENSE() - sus0, -50000, 'Suspense is credited with the charges (dr minus cr is -50000)');
  eq(BANK_BAL(), bank0, 'bank ledger not credited: the cheque never reached the bank');
});

await test('HUNT-YJF-03 bank import: a statement line cannot be posted to the bank account it came from', async () => {
  const BANK = core.LED.BANK;
  const up = await api('POST', 'bank/imports', { bank_ledger_id: BANK, file_name: 'hunt.csv', file_hash: 'huntaaaaaaaaaaaaaaaa1', lines: [
    { date: '2026-12-05', narration: 'Sample self transfer', withdrawal: 10000 }] });
  eq(up.status, 200, 'statement loaded');
  const ln = yj.q1('SELECT id, status FROM yj_bank_lines WHERE import_id=?', up.body.id);
  eq(ln.status, 'new', 'the line is not matched');
  const bad = await api('POST', 'bank/lines/post', { lines: [{ id: ln.id, ledger_id: BANK }] }, 'owner');
  eq(bad.status, 400, 'posting the line to its own bank account is refused');
  eq(yj.q1('SELECT status FROM yj_bank_lines WHERE id=?', ln.id).status, 'new', 'the line stays new');
  // the same line posted to a cash account is still allowed (a contra from the bank to cash)
  const bank0 = BANK_BAL();
  const good = await api('POST', 'bank/lines/post', { lines: [{ id: ln.id, ledger_id: core.LED.CASH }] }, 'owner');
  eq(good.status, 200, 'posting the line to a cash account is accepted');
  eq(BANK_BAL(), bank0 - 10000, 'the bank is credited with the withdrawal once');
});

done();
