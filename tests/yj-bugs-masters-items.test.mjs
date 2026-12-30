// YJ masters / inventory bug fixes (items, ledgers, raw material). Made-up data only. Run: node tests/yj-bugs-masters-items.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const lock = d => core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', d)]);

await test('YJM-002 a new ledger with an opening balance is refused inside a locked period', async () => {
  await lock('2026-12-31');
  const before = yj.q1("SELECT COUNT(*) AS n FROM yj_ledgers WHERE name='Sample Locked Ledger'").n;
  const r = await yj.api('POST', 'ledgers', { name: 'Sample Locked Ledger', group_id: 'G_CUR_ASSETS', opening_dr: 770000, opening_cr: 0 }, 'acc');
  eq(r.status, 423);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_ledgers WHERE name='Sample Locked Ledger'").n, before);
  // without an opening the same ledger can be made in the locked period
  const ok2 = await yj.api('POST', 'ledgers', { name: 'Sample Locked Ledger', group_id: 'G_IND_EXP', opening_dr: 0, opening_cr: 0 }, 'acc');
  eq(ok2.status, 200);
  await lock('');
  const open = await yj.api('POST', 'ledgers', { name: 'Sample Open Ledger', group_id: 'G_CUR_ASSETS', opening_dr: 770000, opening_cr: 0 }, 'acc');
  eq(open.status, 200);
});

await test('YJM-002 a new bank account with an opening balance is refused inside a locked period', async () => {
  await lock('2026-12-31');
  const r = await yj.api('POST', 'banks', { bank_name: 'Sample Locked Bank', ac_no: '50500600700', ifsc: 'SAMP0000003', branch: 'X', opening_dr: 770000, opening_cr: 0 }, 'acc');
  eq(r.status, 423);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_banks WHERE bank_name='Sample Locked Bank'").n, 0);
  await lock('');
});

await test('YJM-003 two raw material items cannot have the same name', async () => {
  const a = await yj.api('POST', 'rm', { name: 'Sample Yarn A', unit: 'KG', opening_qty: 0 }, 'acc');
  eq(a.status, 200);
  const dup = await yj.api('POST', 'rm', { name: 'sample yarn a', unit: 'KG' }, 'acc');
  eq(dup.status, 409);
  const b = await yj.api('POST', 'rm', { name: 'Sample Yarn B', unit: 'KG' }, 'acc');
  eq(b.status, 200);
  const ren = await yj.api('PUT', 'rm/' + b.body.id, { name: '  SAMPLE YARN A ' }, 'acc');
  eq(ren.status, 409);
  // keeping its own name is fine
  const same = await yj.api('PUT', 'rm/' + a.body.id, { name: 'Sample Yarn A', min_qty: 5 }, 'acc');
  eq(same.status, 200);
});

await test('YJM-004 a raw material HSN follows the same 4, 6 or 8 digit rule as the HSN list', async () => {
  const bad = await yj.api('POST', 'rm', { name: 'Sample Dye', unit: 'KG', hsn: 'ABC' }, 'acc');
  eq(bad.status, 400);
  const short = await yj.api('POST', 'rm', { name: 'Sample Dye', unit: 'KG', hsn: '32' }, 'acc');
  eq(short.status, 400);
  const good = await yj.api('POST', 'rm', { name: 'Sample Dye', unit: 'KG', hsn: '3204' }, 'acc');
  eq(good.status, 200);
  const edit = await yj.api('PUT', 'rm/' + good.body.id, { hsn: '3204 1' }, 'acc');
  eq(edit.status, 400);
});

await test('YJM-005 control characters in a quality name become spaces (no hidden bell or tab in the name)', async () => {
  const r = await yj.api('POST', 'qualities', { name: 'Sample\u0007Weave\tQ9', unit: 'MTR' }, 'acc');
  eq(r.status, 200);
  eq(yj.q1('SELECT name FROM yj_qualities WHERE id=?', r.body.id).name, 'Sample Weave Q9');
});

done();
