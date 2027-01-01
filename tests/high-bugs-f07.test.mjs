// F07-001: the device's "same" flag must not skip the rights checks. Made-up data only.
// Run: node --no-warnings tests/high-bugs-f07.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

async function setup() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('roles', 'clerk', { name: 'Clerk', rights: { in: 'va' }, money: false });
  a.seed('ops', 'clerk1', { name: 'Clerk One', role: 'clerk' });
  a.seed('store', 'item1', { name: 'Demo Item', rate: 5, active: true });
  return a;
}

await test('F07-001 a staff user with only add rights cannot delete a record by sending same:true', async () => {
  const a = await setup();
  const r = await a.write([{ col: 'store', id: 'item1', del: true, same: true }], 'clerk1');
  ok(r.status >= 400, 'refused, got ' + r.status);
});

await test('F07-001 the record is still there after the refused delete', async () => {
  const a = await setup();
  await a.write([{ col: 'store', id: 'item1', del: true, same: true }], 'clerk1');
  ok(a.doc('store', 'item1'), 'the item is still stored');
});

done();
