// Tests for the HIGH-severity bug fixes of the bugs-500 round (server side). Made-up data only.
// Run: node --no-warnings tests/bugfix-high.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
const T = today();
const prod = (sizes, x = {}) => ({ id: 'p1', code: 'K-1', name: 'Test Kurta', sizes, sale: Object.fromEntries(sizes.map(s => [s, 500])), mrp: {}, loc: 'Shop North', brand: 'B', cat: 'C', ...x });
const stockIn = (id, size, qty, loc = 'Shop North') => ({ col: 'txns', id, data: { id, type: 'in', no: 'IN-' + id, date: T, party: 'V', lines: [{ pid: 'p1', size, qty, loc, rate: 100 }] } });

await test('EON-F01-001: a size with stock cannot be removed from a product (server refuses)', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'] } }]);
  eq((await a.write([{ col: 'products', id: 'p1', data: prod(['M', 'L']) }])).status, 200, 'product saved');
  eq((await a.write([stockIn('i1', 'L', 5)])).status, 200, 'stock in size L');
  const r = await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }]);
  eq(r.status, 400, 'remove L with stock refused');
  ok(/still has stock/.test(JSON.stringify(r.body)), 'message names the stock');
  eq(a.doc('products', 'p1').sizes, ['M', 'L'], 'product sizes unchanged');
});

await test('EON-F01-001: a size with no stock and no open order can still be removed', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'] } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M', 'L']) }]);
  await a.write([stockIn('i1', 'M', 3)]);
  eq((await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }])).status, 200, 'remove L (no stock) is fine');
  eq(a.doc('products', 'p1').sizes, ['M'], 'L removed');
});

await test('EON-F01-001: stock sold out to zero lets the size go; damaged stock still blocks it', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'] } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M', 'L']) }]);
  await a.write([stockIn('i1', 'L', 2)]);
  await a.write([{ col: 'txns', id: 'o1', data: { id: 'o1', type: 'out', no: 'OUT-1', date: T, party: 'C', lines: [{ pid: 'p1', size: 'L', qty: 2, loc: 'Shop North', rate: 500 }] } }]);
  eq((await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }])).status, 200, 'sold out, removal allowed');
  const b = await makeApp();
  await b.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'] } }]);
  await b.write([{ col: 'products', id: 'p1', data: prod(['M', 'L']) }]);
  await b.write([{ col: 'txns', id: 'i1', data: { id: 'i1', type: 'in', no: 'IN-2', date: T, party: 'V', lines: [{ pid: 'p1', size: 'L', qty: 1, loc: 'Shop North', rate: 100 }] } }]);
  await b.write([{ col: 'txns', id: 'd1', data: { id: 'd1', type: 'dmg', no: 'DMG-1', date: T, lines: [{ pid: 'p1', size: 'L', qty: 1, loc: 'Shop North' }] } }]);
  eq((await b.write([{ col: 'products', id: 'p1', data: prod(['M']) }])).status, 400, 'piece in Damaged blocks removal');
});

await test('EON-F01-001: a size on an open sales order cannot be removed', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'] } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M', 'L']) }]);
  await a.write([{ col: 'so', id: 'so1', data: { id: 'so1', no: 'SO-1', date: T, party: 'C', status: 'open', lines: [{ pid: 'p1', size: 'L', qty: 2, rate: 500 }] } }]);
  const r = await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }]);
  eq(r.status, 400, 'removal refused while the order is open');
  ok(/open sales/.test(JSON.stringify(r.body)), 'message names the order');
});

done();
