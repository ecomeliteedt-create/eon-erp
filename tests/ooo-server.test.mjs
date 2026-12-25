// Tests for the Elite Edition bug list (25 Dec 2026, batch 9 'ooo'): server side.
// R327: a challan number of "0" is refused on save (it is a placeholder, not a number).
// Made-up data only. Run: node --no-warnings tests/ooo-server.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';

const T = today();
const line = (pid, size, qty, loc = 'Main', extra = {}) => ({ code: pid.toUpperCase() + '-' + size, pid, size, qty, loc, rate: 100, ...extra });
const txn = (type, no, lines, extra = {}) => ({ type, no, date: T, party: 'Test Party', status: 'ok', lines, ...extra });

const base = async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('products', 'p1', { code: 'P1', name: 'Test Item', sizes: ['M'], sale: 100 });
  return a;
};

await test('R327: a challan numbered "0" is refused', async () => {
  const a = await base();
  const r = await a.write([{ col: 'txns', id: 'z1', data: txn('in', '0', [line('p1', 'M', 1)]) }], 'admin');
  eq(r.status, 400, 'status');
  ok(String(JSON.stringify(r.body)).includes('Challan number 0 is not allowed'), 'message: ' + JSON.stringify(r.body));
  eq(a.doc('txns', 'z1'), null, 'nothing saved');
});

await test('R327: a normal challan number is still accepted', async () => {
  const a = await base();
  const r = await a.write([{ col: 'txns', id: 'z2', data: txn('in', 'CH-26-0001', [line('p1', 'M', 1)]) }], 'admin');
  eq(r.status, 200, 'status: ' + JSON.stringify(r.body));
  ok(a.doc('txns', 'z2') !== null, 'saved');
});

done();
