// YJ bug fixes, batch 2. Made-up data only. Run: node tests/yj-bugs-batch2.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const bank = { bank_name: 'Sample Bank', ac_no: '1234', ifsc: 'SAMP0000001', branch: 'X', on_invoice: 0 };

await test('YJB-009 a bank opening balance cannot change inside a locked period', async () => {
  const made = await yj.api('POST', 'banks', { ...bank, opening_dr: 0, opening_cr: 0 }, 'acc');
  eq(made.status, 200);
  const id = made.body.id;
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '2026-12-31')]);
  const r = await yj.api('PUT', 'banks/' + id, { ...bank, opening_dr: 500000, opening_cr: 0 }, 'acc');
  eq(r.status, 423);
  eq(yj.q1('SELECT opening_dr FROM yj_ledgers WHERE id=(SELECT ledger_id FROM yj_banks WHERE id=?)', id).opening_dr, 0);
  // the same bank can still be renamed in the locked period (no opening change)
  const ok2 = await yj.api('PUT', 'banks/' + id, { ...bank, bank_name: 'Sample Bank 2', opening_dr: 0, opening_cr: 0 }, 'acc');
  eq(ok2.status, 200);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '')]);
  const open = await yj.api('PUT', 'banks/' + id, { ...bank, opening_dr: 500000, opening_cr: 0 }, 'acc');
  eq(open.status, 200);
});

done();
