// YJ masters bug fixes: bank accounts own their ledger. Made-up data only. Run: node tests/yj-bugs-masters-banks.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const bankA = { bank_name: 'Sample Bank Alpha', ac_no: '1111222233', ifsc: 'SAMP0000001', branch: 'Main', on_invoice: 0 };
const bankB = { bank_name: 'Sample Bank Beta', ac_no: '4444555566', ifsc: 'SAMP0000002', branch: 'Second', on_invoice: 0 };
const ledgerOf = id => yj.q1('SELECT l.* FROM yj_banks b JOIN yj_ledgers l ON l.id=b.ledger_id WHERE b.id=?', id);

await test('YJM-001 two banks keep their own ledgers and openings apart', async () => {
  const a = await yj.api('POST', 'banks', { ...bankA, opening_dr: 100000, opening_cr: 0 }, 'acc');
  const b = await yj.api('POST', 'banks', { ...bankB, opening_dr: 0, opening_cr: 250000 }, 'acc');
  eq(a.status, 200); eq(b.status, 200);
  ok(a.body.ledger_id !== b.body.ledger_id, 'each bank has its own ledger');
  ok(a.body.ledger_id !== 'L_BANK' && b.body.ledger_id !== 'L_BANK', 'no bank uses the shared Bank Account ledger');
  // change the opening of bank B only
  const r = await yj.api('PUT', 'banks/' + b.body.id, { ...bankB, opening_dr: 0, opening_cr: 300000 }, 'acc');
  eq(r.status, 200);
  eq(ledgerOf(a.body.id).opening_dr, 100000);
  eq(ledgerOf(a.body.id).opening_cr, 0);
  eq(ledgerOf(b.body.id).opening_cr, 300000);
  eq(yj.q1("SELECT opening_dr, opening_cr FROM yj_ledgers WHERE id='L_BANK'").opening_dr, 0);
});

await test('YJM-001 a bank whose ledger is missing gets its own ledger on the next save', async () => {
  const made = await yj.api('POST', 'banks', { ...bankA, ac_no: '7777888899', bank_name: 'Sample Bank Gamma', opening_dr: 0, opening_cr: 0 }, 'acc');
  yj.db.raw.prepare('UPDATE yj_banks SET ledger_id=NULL WHERE id=?').run(made.body.id);
  const r = await yj.api('PUT', 'banks/' + made.body.id, { ...bankA, ac_no: '7777888899', bank_name: 'Sample Bank Gamma', opening_dr: 5000, opening_cr: 0 }, 'acc');
  eq(r.status, 200);
  const led = ledgerOf(made.body.id);
  ok(led, 'a ledger was created for the bank');
  ok(led.id !== 'L_BANK' && led.id !== bankOther(), 'not the shared ledger nor another bank ledger');
  eq(led.opening_dr, 5000);
  eq(led.group_id, 'G_BANK');
  eq(yj.q1("SELECT opening_dr FROM yj_ledgers WHERE id='L_BANK'").opening_dr, 0);
});

function bankOther() { return yj.q1("SELECT ledger_id FROM yj_banks WHERE bank_name='Sample Bank Alpha'").ledger_id; }

await test('YJM-001 a bank on the shared Bank Account ledger: its opening is not written there', async () => {
  const made = await yj.api('POST', 'banks', { ...bankA, ac_no: '1212343456', bank_name: 'Sample Bank Delta', opening_dr: 0, opening_cr: 0 }, 'acc');
  yj.db.raw.prepare("UPDATE yj_banks SET ledger_id='L_BANK' WHERE id=?").run(made.body.id);
  const before = yj.q1("SELECT opening_dr, opening_cr FROM yj_ledgers WHERE id='L_BANK'");
  const r = await yj.api('PUT', 'banks/' + made.body.id, { ...bankA, ac_no: '1212343456', bank_name: 'Sample Bank Delta', opening_dr: 999900, opening_cr: 0 }, 'acc');
  ok(r.status !== 200, 'the shared ledger opening is refused or moved to its own ledger');
  const after = yj.q1("SELECT opening_dr, opening_cr FROM yj_ledgers WHERE id='L_BANK'");
  eq(after.opening_dr, before.opening_dr);
  eq(after.opening_cr, before.opening_cr);
});

done();
