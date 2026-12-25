// Tests for the batch 1 bug fixes (server side): login counting, order checks, activity log, product delete, approval size check.
// Made-up data only. Run: node --no-warnings tests/batch1-ops.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
const T = today();
const prod = (code, sizes = ['M', 'L']) => ({ code, name: 'Test ' + code, sizes });
const line = (pid, size, qty, loc = 'Main', x = {}) => ({ pid, size, qty, loc, ...x });
async function base() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('products', 'p1', prod('T100'));
  a.seed('ops', 'staff1', { name: 'Staff One', role: 'staff', pin: 'x', salt: 's' });
  return a;
}

await test('T21: a stored operator name with spaces still signs in', async () => {
  const a = await makeApp();
  const r0 = await a.write([{ col: 'ops', id: 'u7', data: { name: '  Ops Lead ', role: 'staff', pin: '5566' } }]);
  eq(r0.status, 200, 'saving the user');
  const r = await a.call('POST', 'login', { name: 'ops lead', pin: '5566' }, 'none');
  eq(r.status, 200, 'login with the trimmed name');
});

await test('T21: right PINs from one office network do not lock the office', async () => {
  const a = await makeApp();
  await a.write([{ col: 'ops', id: 'u1', data: { name: 'Office A', role: 'staff', pin: '1357' } }]);
  await a.write([{ col: 'ops', id: 'u2', data: { name: 'Office B', role: 'staff', pin: '2468' } }]);
  const h = { 'cf-connecting-ip': '198.51.100.7' };
  for (let i = 0; i < 12; i++) {
    const who = i % 2 ? ['Office A', '1357'] : ['Office B', '2468'];
    eq((await a.call('POST', 'login', { name: who[0], pin: who[1] }, 'none', h)).status, 200, 'right PIN, try ' + i);
  }
  const n = a.DB.raw.prepare("SELECT n FROM fails WHERE k = 'i:198.51.100.7'").get();
  ok(!n || n.n === 0, 'right PINs do not count against the network');
});

await test('T21: wrong PINs from one network are still limited', async () => {
  const a = await makeApp();
  const h = { 'cf-connecting-ip': '198.51.100.9' };
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => a.call('POST', 'login', { name: 'nobody' + i, pin: '1111' }, 'none', h)));
  ok(rs.every(r => r.status === 401), 'the first 20 wrong tries get the normal answer');
  eq((await a.call('POST', 'login', { name: 'nobody99', pin: '1111' }, 'none', h)).status, 429, 'the 21st wrong try from that network is refused');
});

await test('T31: a sales order whose due date is before its order date is refused', async () => {
  const a = await base();
  const po = { no: 'SO-T31-1', date: T, due: '2020-01-01', party: 'Test Buyer', status: 'open', lines: [line('p1', 'M', 2)] };
  const r = await a.write([{ col: 'so', id: 'so1', data: po }]);
  eq(r.status, 400, 'refused');
  ok(/due date/i.test(JSON.stringify(r.body)), 'message names the due date');
});

await test('T31: an order with a due date on or after its date is saved', async () => {
  const a = await base();
  const po = { no: 'PO-T31-2', date: T, due: T, party: 'Test Vendor', status: 'open', lines: [line('p1', 'M', 2)] };
  eq((await a.write([{ col: 'po', id: 'po2', data: po }])).status, 200, 'saved');
});

await test('T31: an order to a facility that is not in the list is refused', async () => {
  const a = await base();
  const po = { no: 'PO-T31-3', date: T, party: 'Test Vendor', status: 'open', facs: ['Nowhere'], lines: [line('p1', 'M', 2)] };
  eq((await a.write([{ col: 'po', id: 'po3', data: po }])).status, 400, 'refused');
  const ok2 = { no: 'PO-T31-4', date: T, party: 'Test Vendor', status: 'open', facs: ['Second'], lines: [line('p1', 'M', 2)] };
  eq((await a.write([{ col: 'po', id: 'po4', data: ok2 }])).status, 200, 'a listed facility is saved');
});

await test('T108: an activity-log line gets the server time and keeps only its text and number', async () => {
  const a = await base();
  const before = Date.now();
  const r = await a.write([{ col: 'log', id: 'l1', data: { act: 'Test entry', qty: 3, at: 1000 } }], 'staff1');
  eq(r.status, 200, 'staff can add a log line');
  const d = a.doc('log', 'l1');
  ok(d && d.at >= before - 1000, 'the time is the server time, not the 1000 sent');
  eq((await a.write([{ col: 'log', id: 'l2', data: { act: 42 } }], 'staff1')).status, 400, 'a log text that is not text is refused');
  eq((await a.write([{ col: 'log', id: 'l1', data: { act: 'Changed' } }], 'staff1')).status, 403, 'an existing log line cannot be changed');
});

await test('T73: deleting a product also removes its buy-price (costs) record', async () => {
  const a = await base();
  a.seed('costs', 'p1', { buy: { M: 50, L: 60 } });
  eq((await a.write([{ col: 'products', id: 'p1', del: true }])).status, 200, 'product deleted');
  eq(a.doc('costs', 'p1'), null, 'costs record gone');
});

await test('T112: an entry waiting for approval cannot be approved once its size is gone from the product', async () => {
  const a = await base();
  a.seed('txns', 't1', { type: 'in', no: 'IN-T112-1', date: T, party: 'Test Vendor', status: 'pending', lines: [line('p1', 'XL', 2)] });
  const r = await a.write([{ col: 'txns', id: 't1', data: { type: 'in', no: 'IN-T112-1', date: T, party: 'Test Vendor', status: 'ok', lines: [line('p1', 'XL', 2)] } }]);
  eq(r.status, 400, 'approval refused');
  ok(/XL/.test(JSON.stringify(r.body)), 'message names the size');
});

await test('T112: an entry waiting for approval with a size still on the product is approved', async () => {
  const a = await base();
  a.seed('txns', 't2', { type: 'in', no: 'IN-T112-2', date: T, party: 'Test Vendor', status: 'pending', lines: [line('p1', 'M', 2)] });
  const r = await a.write([{ col: 'txns', id: 't2', data: { type: 'in', no: 'IN-T112-2', date: T, party: 'Test Vendor', status: 'ok', lines: [line('p1', 'M', 2)] } }]);
  eq(r.status, 200, 'approved');
});

await test('T35: a save refused by a guard is re-checked against the saved records (duplicate number still reported)', async () => {
  const a = await base();
  a.seed('txns', 'old1', { type: 'in', no: 'IN-T35-1', date: T, party: 'Test Vendor', status: 'ok', lines: [line('p1', 'M', 1)] });
  const r = await a.write([{ col: 'txns', id: 'new1', data: { type: 'in', no: 'IN-T35-1', date: T, party: 'Test Vendor', status: 'ok', lines: [line('p1', 'M', 1)] } }]);
  eq(r.status, 400, 'refused');
  ok(/duplicate_no/.test(JSON.stringify(r.body)), 'duplicate number named');
});

done();
