// YJ tests: cash hunt (receipts, payments, cheques, bank import, vouchers). Made-up data only.
// Run: node tests/yj-cash-hunt.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const LED = core.LED;
const q1 = (sql, ...a) => yj.q1(sql, ...a);
const bankBal = () => q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', LED.BANK).b;
const balanced = (src, id) => { const t = q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl WHERE src_type=? AND src_id=?', src, id); eq(t.dr, t.cr); return t; };

// a made-up PDC receipt from a customer, not yet deposited
async function pdcReceipt(amount, cheque_no) {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: amount, date: '2026-11-01', credit_days: 90 });
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'cheque', amount: inv.total, bank_id: S.bank, cheque_no, cheque_date: '2026-12-25', bills: [{ bill_id: inv.bill_id, adj: inv.total }] });
  eq(r.status, 200);
  return { id: r.body.id, bill: inv.bill_id, total: inv.total };
}

await test('YJC-01 receipt: a bank-import receipt is changed or cancelled in Bank Import, not in Receipts', async () => {
  const up = await api('POST', 'bank/imports', { bank_ledger_id: LED.BANK, file_name: 'yjc01.csv', file_hash: 'yjc01hash0123456789abcdef', lines: [
    { date: '2026-12-11', narration: 'NEFT from sample customer', ref_no: 'UTR-YJC01', deposit: 200000 }] });
  eq(up.status, 200);
  const ln = q1('SELECT id FROM yj_bank_lines WHERE import_id=?', up.body.id);
  const pst = await api('POST', 'bank/lines/post', { lines: [{ id: ln.id, party_id: S.custX }] });
  eq(pst.status, 200);
  const vid = q1('SELECT voucher_id FROM yj_bank_lines WHERE id=?', ln.id).voucher_id;
  const edit = await api('PUT', 'receipts/' + vid, { date: '2026-12-11', party_id: S.custX, mode: 'neft', amount: 150000, bank_id: S.bank, bills: [] });
  eq(edit.status, 409);
  const cancel = await api('POST', 'receipts/' + vid + '/cancel', { reason: 'test' });
  eq(cancel.status, 409);
  eq(q1('SELECT status FROM yj_bank_lines WHERE id=?', ln.id).status, 'posted');
});

await test('YJC-02 cheque: a PDC returned before it was deposited posts its bank charges to Bank Charges / Suspense, the bank is not credited', async () => {
  const p = await pdcReceipt(1000000, 'CHQ-YJC02');
  const ck = q1('SELECT id FROM yj_cheques WHERE voucher_id=?', p.id);
  const b0 = bankBal();
  const bc0 = q1('SELECT COALESCE(SUM(dr),0) AS v FROM yj_gl WHERE ledger_id=?', LED.BANK_CHARGES).v;
  const r = await api('POST', 'cheques/' + ck.id + '/return', { return_date: '2026-12-20', reason: 'funds short', bank_charges: 10000 });
  eq(r.status, 200);
  // owner rule (EON-F09-006): the cheque never reached the bank, so the bank is not credited; the charges go to Bank Charges / Suspense
  eq(bankBal(), b0, 'bank ledger not credited');
  eq(q1('SELECT COALESCE(SUM(dr),0) AS v FROM yj_gl WHERE ledger_id=?', LED.BANK_CHARGES).v - bc0, 10000);
  eq(q1('SELECT status FROM yj_cheques WHERE id=?', ck.id).status, 'returned');
  balanced('cheque', ck.id);
});

await test('YJC-02 cheque: a deposited PDC returned with bank charges books the charges to the bank', async () => {
  const p = await pdcReceipt(500000, 'CHQ-YJC02B');
  const ck = q1('SELECT id FROM yj_cheques WHERE voucher_id=?', p.id);
  eq((await api('POST', 'cheques/' + ck.id + '/deposit', { date: '2026-12-26', bank_id: S.bank })).status, 200);
  const b0 = bankBal();
  const r = await api('POST', 'cheques/' + ck.id + '/return', { return_date: '2026-12-27', reason: 'bounced', bank_charges: 10000 });
  eq(r.status, 200);
  eq(b0 - bankBal(), p.total + 10000);   // the deposit is reversed, then the charges
  balanced('cheque', ck.id);
});

await test('YJC-03 bank import: the suggested count never goes below zero and leaves out matched lines', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 100000, date: '2026-11-01', credit_days: 90 });
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custZ, mode: 'neft', bank_id: S.bank, amount: 52500, cheque_no: 'UTR-YJC03', bills: [] });
  eq(r.status, 200);
  // a remembered narration suggests a party for the matched line only
  await api('POST', 'bank/imports', { bank_ledger_id: LED.BANK, file_name: 'yjc03-seed.csv', file_hash: 'yjc03seed0123456789abcdef', lines: [{ date: '2026-12-01', narration: 'ZZYJC03 seed', deposit: 1 }] });
  const up = await api('POST', 'bank/imports', { bank_ledger_id: LED.BANK, file_name: 'yjc03.csv', file_hash: 'yjc03hash0123456789abcdef', lines: [
    { date: '2026-12-10', narration: 'NEFT CUSTOMER Z', ref_no: 'UTR-YJC03', deposit: 52500, balance: 52500 }] });
  eq(up.status, 200);
  eq(up.body.matched, 1);
  ok(up.body.suggested >= 0, 'suggested is not negative: ' + up.body.suggested);
  eq(up.body.suggested, 0);
});

await test('YJC-04 bank import: a deposit from a party that is not a customer is refused, as in Receipts', async () => {
  const up = await api('POST', 'bank/imports', { bank_ledger_id: LED.BANK, file_name: 'yjc04.csv', file_hash: 'yjc04hash0123456789abcdef', lines: [
    { date: '2026-12-12', narration: 'NEFT from weaver', ref_no: 'UTR-YJC04', deposit: 33300, balance: 33300 },
    { date: '2026-12-13', narration: 'NEFT to customer', ref_no: 'UTR-YJC04B', withdrawal: 1100, balance: 32200 }] });
  eq(up.status, 200);
  const [dep, wd] = yj.q('SELECT id, deposit, withdrawal FROM yj_bank_lines WHERE import_id=? ORDER BY date', up.body.id);
  const r1 = await api('POST', 'bank/lines/post', { lines: [{ id: dep.id, party_id: S.weaverA }] });
  eq(r1.status, 400);
  const r2 = await api('POST', 'bank/lines/post', { lines: [{ id: wd.id, party_id: S.custX }] });
  eq(r2.status, 400);
  eq(q1('SELECT status FROM yj_bank_lines WHERE id=?', dep.id).status, 'new');
  // a payment to a weaver and a receipt from a customer still post
  const ok1 = await api('POST', 'bank/lines/post', { lines: [{ id: dep.id, party_id: S.custX }, { id: wd.id, party_id: S.weaverA }] });
  eq(ok1.status, 200);
});

await test('YJC-05 bank import: a statement line cannot be posted to the same bank account (no contra to itself)', async () => {
  const up = await api('POST', 'bank/imports', { bank_ledger_id: LED.BANK, file_name: 'yjc05.csv', file_hash: 'yjc05hash0123456789abcdef', lines: [
    { date: '2026-12-15', narration: 'SELF TRANSFER YJC05', withdrawal: 5000, balance: 1 }] });
  eq(up.status, 200);
  const ln = yj.q1('SELECT id FROM yj_bank_lines WHERE import_id=?', up.body.id);
  const r = await api('POST', 'bank/lines/post', { lines: [{ id: ln.id, ledger_id: LED.BANK }] });
  eq(r.status, 400);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_vouchers WHERE bank_line_id=?', ln.id).n, 0);
  eq(q1('SELECT status FROM yj_bank_lines WHERE id=?', ln.id).status, 'new');
  eq((await api('POST', 'bank/lines/post', { lines: [{ id: ln.id, ledger_id: LED.CASH }] })).status, 200);
});

done();
