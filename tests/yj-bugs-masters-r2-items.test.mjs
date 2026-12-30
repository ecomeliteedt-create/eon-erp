// YJ masters round 2 bug fixes (ledgers, ledger groups, yearly / number series). Made-up data only. Run: node tests/yj-bugs-masters-r2-items.test.mjs
import { makeYj, test, eq, ok, done, core } from './yj-harness.mjs';

const yj = await makeYj();
const ledger = name => yj.q1('SELECT * FROM yj_ledgers WHERE name=?', name);

await test('YJM2-001 a ledger saved without its opening fields keeps its opening balance', async () => {
  const made = await yj.api('POST', 'ledgers', { name: 'Sample Opening Keep', group_id: 'G_CUR_ASSETS', opening_dr: 10000 }, 'acc');
  eq(made.status, 200);
  const r = await yj.api('PUT', 'ledgers/' + made.body.id, { name: 'Sample Opening Keep 2', group_id: 'G_CUR_LIAB' }, 'acc');
  eq(r.status, 200);
  const l = ledger('Sample Opening Keep 2');
  eq(l.opening_dr, 10000, 'opening Dr is not wiped by a save that does not send it');
  eq(l.opening_cr, 0);
});

await test('YJM2-001 a ledger saved with the opening sent as 0 is set to 0', async () => {
  const made = await yj.api('POST', 'ledgers', { name: 'Sample Opening Zero', group_id: 'G_CUR_ASSETS', opening_dr: 500 }, 'acc');
  const r = await yj.api('PUT', 'ledgers/' + made.body.id, { name: 'Sample Opening Zero', group_id: 'G_IND_EXP', opening_dr: 0, opening_cr: 0 }, 'acc');
  eq(r.status, 200);
  eq(ledger('Sample Opening Zero').opening_dr, 0);
});

await test('YJM2-008 years list starts with the financial year of the books start (Jan to Mar start)', async () => {
  const c = yj.c();
  await core.batch(yj.db, [core.setSetting(c, 'books_start', '2026-02-01')]);
  const y = await yj.api('GET', 'admin/years', null, 'acc');
  eq(y.status, 200);
  eq(y.body.rows[0].fy, '2526', 'the year that holds 1 Feb 2026 is 2526');
  eq(y.body.rows[0].start, '2025-04-01');
  await core.batch(yj.db, [core.setSetting(c, 'books_start', '2026-04-01')]);
});

await test('YJM2-009 an opening bill no differing only in capital letters is refused for the same party', async () => {
  const S = yj.S;
  const a = await yj.api('POST', 'admin/opening/bills', { date: '2026-03-31', rows: [{ side: 'R', party_id: S.custX, doc_no: 'OB-77', doc_date: '2026-01-05', amount: 100 }] }, 'owner');
  eq(a.status, 200);
  const b = await yj.api('POST', 'admin/opening/bills', { date: '2026-03-31', rows: [{ side: 'R', party_id: S.custX, doc_no: 'ob-77', doc_date: '2026-01-06', amount: 100 }] }, 'owner');
  eq(b.status, 409);
});

await test('YJM2-015 an opening bill with no credit days takes the party dhara days', async () => {
  const S = yj.S;                                                 // Sample Customer X: dhara 90 days
  const r = await yj.api('POST', 'admin/opening/bills', { date: '2026-03-31', rows: [{ side: 'R', party_id: S.custX, doc_no: 'DH-1', doc_date: '2026-01-05', amount: 100 }] }, 'owner');
  eq(r.status, 200);
  const b = yj.q1("SELECT credit_days, due_date FROM yj_bills WHERE doc_no='DH-1'");
  eq(b.credit_days, 90, 'credit days come from the party');
  eq(b.due_date, '2026-04-05');
});

await test('YJM2-016 an opening bill on the Cr side carries no interest %', async () => {
  const S = yj.S;
  const r = await yj.api('POST', 'admin/opening/bills', { date: '2026-03-31', rows: [{ side: 'P', party_id: S.millM1, doc_no: 'CP-9', doc_date: '2026-01-05', amount: 100, interest_bp: 150 }] }, 'owner');
  eq(r.status, 200);
  eq(yj.q1("SELECT interest_bp FROM yj_bills WHERE doc_no='CP-9'").interest_bp, 0);
});

await test('YJM2-010 the edit-log search treats % as a plain character', async () => {
  const p = await yj.api('POST', 'parties', { name: 'Sample 50% Off Mill', roles: ['customer'] }, 'acc');
  eq(p.status, 200);
  const r = await yj.api('GET', 'admin/audit?q=' + encodeURIComponent('%'), null, 'owner');
  eq(r.status, 200);
  ok(r.body.rows.length >= 1, 'the row with % is found');
  ok(r.body.rows.every(x => String(x.doc_no || '').includes('%') || String(x.note || '').includes('%') || String(x.by_name || '').includes('%') || String(x.row_id || '').includes('%')), 'only rows with a % are listed');
});

await test('YJM2-018 the ledger of a bank account cannot be switched off from the ledger screen (the bank is switched off in Other Masters)', async () => {
  const b = await yj.api('POST', 'banks', { bank_name: 'Sample Bank Off', ac_no: '55556666', opening_dr: 0 }, 'acc');
  eq(b.status, 200);
  const led = yj.q1('SELECT ledger_id FROM yj_banks WHERE id=?', b.body.id).ledger_id;
  const r = await yj.api('POST', 'ledgers/' + led + '/active', { active: 0 }, 'acc');
  eq(r.status, 409);
  eq(yj.q1('SELECT active FROM yj_ledgers WHERE id=?', led).active, 1, 'the ledger stays on');
  eq(yj.q1('SELECT active FROM yj_banks WHERE id=?', b.body.id).active, 1, 'the bank stays on');
});

done();
