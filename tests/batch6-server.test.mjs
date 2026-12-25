// Tests for the batch 6 bug fixes (server side): issued GST invoice lock, store delete stock check, bill photo checks,
// price rows without a challan, facility filter for price and invoice rows, HEAD routing, logo errors, AI quota.
// Made-up data only. Run: node --no-warnings tests/batch6-server.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';

const T = today();
const line = (pid, size, qty, loc = 'Main', extra = {}) => ({ code: pid.toUpperCase() + '-' + size, pid, size, qty, loc, rate: 100, ...extra });
const txn = (type, no, lines, extra = {}) => ({ type, no, date: T, party: 'Test Party', status: 'ok', lines, ...extra });
const base = async (extra) => {
  const a = await makeApp(extra);
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('roles', 'buyerf', { name: 'Buyer Facility', rights: { in: 'vaed', out: 'vaed', sret: 'vae', catalog: 'vae' }, money: true });
  a.seed('roles', 'packer', { name: 'Packer', rights: { out: 'vaed', sret: 'vae', po: 'vae', catalog: 'vae', store: 'vae', storemv: 'vae' }, money: false });
  a.seed('ops', 'bf', { name: 'Buyer Fac', role: 'buyerf', facs: ['Second'] });
  a.seed('ops', 'pk', { name: 'Packer One', role: 'packer' });
  return a;
};

await test('R169: a challan with an issued GST invoice cannot be deleted or changed; an unissued one still can', async () => {
  const a = await base();
  a.seed('txns', 'g1', txn('out', 'D-G1', [line('p1', 'M', 2)]));
  a.seed('inv', 'g1', { no: 'INV/26-27/0001', date: T, txn: 'D-G1' });
  let r = await a.write([{ col: 'txns', id: 'g1', del: true }]);
  eq(r.status, 400, 'delete of an invoiced challan is refused');
  r = await a.write([{ col: 'txns', id: 'g1', data: { ...a.doc('txns', 'g1'), status: 'cancelled' } }]);
  eq(r.status, 400, 'cancelling an invoiced challan is refused');
  r = await a.write([{ col: 'txns', id: 'g1', data: { ...a.doc('txns', 'g1'), lines: [line('p1', 'M', 9)] } }]);
  eq(r.status, 400, 'changing the quantity of an invoiced challan is refused');
  eq(a.doc('txns', 'g1').lines[0].qty, 2, 'the challan is unchanged');
  a.seed('txns', 'g2', txn('out', 'D-G2', [line('p1', 'M', 1)]));
  r = await a.write([{ col: 'txns', id: 'g2', del: true }]);
  eq(r.status, 200, 'a challan with no invoice can still be deleted: ' + JSON.stringify(r.body));
});

await test('R173: deleting a store "add" entry that leaves an item below zero is refused', async () => {
  const a = await base();
  a.seed('store', 'st1', { name: 'Test Thread', active: true });
  let r = await a.write([{ col: 'storemv', id: 'm1', data: { item: 'st1', type: 'add', qty: 5, rate: 2, date: T } }]);
  eq(r.status, 200, 'add 5: ' + JSON.stringify(r.body));
  r = await a.write([{ col: 'storemv', id: 'm2', data: { item: 'st1', type: 'use', qty: 5, date: T } }]);
  eq(r.status, 200, 'use 5: ' + JSON.stringify(r.body));
  r = await a.write([{ col: 'storemv', id: 'm1', del: true }]);
  eq(r.status, 400, 'deleting the add would leave -5');
  ok(a.doc('storemv', 'm1'), 'the add entry is still there');
});

await test('R174: a bill photo must be a small JPEG, PNG or WebP picture and nothing else', async () => {
  const a = await base();
  a.seed('txns', 'b1', txn('in', 'CH-B1', [line('p1', 'M', 1)]));
  let r = await a.write([{ col: 'att', id: 'b1', data: { img: 'data:text/html;base64,PGgxPmhpPC9oMT4=' } }]);
  eq(r.status, 400, 'html is refused');
  r = await a.write([{ col: 'att', id: 'b1', data: { img: 'data:image/png;base64,iVBORw0KGgo=', junk: 'x' } }]);
  eq(r.status, 400, 'an extra key is refused');
  r = await a.write([{ col: 'att', id: 'b1', data: { img: 'data:image/png;base64,iVBORw0KGgo=', at: 1 } }]);
  eq(r.status, 200, 'a small PNG is saved: ' + JSON.stringify(r.body));
});

await test('R186: a price row for a challan that does not exist is refused; deleting such a row is allowed', async () => {
  const a = await base();
  let r = await a.write([{ col: 'txnprice', id: 'nope1', data: { rates: [50], extra: 0 } }], 'bf');
  ok(r.status !== 200, 'orphan price refused: ' + r.status);
  ok(!a.doc('txnprice', 'nope1'), 'nothing was saved');
  a.seed('txnprice', 'nope2', { rates: [50], extra: 0 });
  r = await a.write([{ col: 'txnprice', id: 'nope2', del: true }], 'bf');
  eq(r.status, 200, 'an orphan price can be deleted: ' + JSON.stringify(r.body));
});

await test('R186: a price row for a challan that exists is still saved by a user who may enter it', async () => {
  const a = await base();
  a.seed('txns', 'c1', txn('in', 'CH-C1', [line('p1', 'M', 1, 'Second')]));
  const r = await a.write([{ col: 'txnprice', id: 'c1', data: { rates: [50], extra: 0 } }], 'bf');
  eq(r.status, 200, 'saved: ' + JSON.stringify(r.body));
});

await test('R171: a facility-restricted user gets neither the buy prices nor the invoice of another facility\'s challan', async () => {
  const a = await base();
  a.seed('txns', 'h1', txn('out', 'D-H1', [line('p1', 'M', 1, 'Main')]));
  a.seed('txnprice', 'h1', { rates: [77], extra: 0 });
  a.seed('inv', 'h1', { no: 'INV/26-27/0009', date: T, txn: 'D-H1' });
  a.seed('txns', 'h2', txn('out', 'D-H2', [line('p1', 'M', 1, 'Second')]));
  a.seed('txnprice', 'h2', { rates: [88], extra: 0 });
  const s = await a.call('GET', 'sync?since=0', null, 'bf');
  eq(s.status, 200);
  const ids = s.body.docs.filter(d => d[0] === 'txnprice' || d[0] === 'inv').map(d => d[0] + '|' + d[1]);
  ok(!ids.includes('txnprice|h1') && !ids.includes('inv|h1'), 'other facility rows are not sent: ' + ids.join(','));
  ok(ids.includes('txnprice|h2'), 'own facility price row is sent');
  const d1 = await a.call('GET', 'doc/txnprice/h1', null, 'bf');
  eq(d1.body.exists, false, 'a direct read of the other facility price is refused');
  const d2 = await a.call('GET', 'doc/txnprice/h2', null, 'bf');
  eq(d2.body.exists, true, 'a direct read of the own facility price works');
});

await test('R188: a HEAD request on a signed-in route answers like its GET (not 404)', async () => {
  const a = await base();
  const req = new Request('http://localhost/api/me', { method: 'HEAD', headers: { 'x-dev-user': 'admin' } });
  const res = await a.mod.onRequest({ request: req, env: a.env, waitUntil: () => {} });
  eq(res.status, 200, 'HEAD /api/me status');
});

await test('R189: a logo with broken base64 is "no logo" (404), not a server error', async () => {
  const a = await base();
  a.seed('settings', 'brand', { logo: 'data:image/png;base64,@@@not-base64@@@' });
  const r = await a.call('GET', 'logo', null, 'admin');
  eq(r.status, 404, 'broken logo gives 404');
});

await test('R190: an attachment type the AI cannot read is refused with 400 and does not use up an ask', async () => {
  const a = await base({ ANTHROPIC_API_KEY: 'test-key-not-real', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' });
  const r = await a.call('POST', 'ai', { prompt: 'read this', images: [{ type: 'image/svg+xml', data: 'AAAA' }] }, 'admin');
  eq(r.status, 400, 'svg refused');
  const c = a.DB.raw.prepare("SELECT k FROM counters WHERE k LIKE 'ai:%'").all();
  eq(c.length, 0, 'no hourly count was taken');
});

await test('R170: a user without buy prices cannot set a purchase rate; a sale rate is taken from the product, not from the device', async () => {
  const a = await base();
  a.seed('products', 'p9', { code: 'T900', name: 'Test Item', sale: { M: 500 }, sizes: ['M'], mrp: { M: 600 } });
  eq((await a.write([{ col: 'txns', id: 'in9', data: txn('in', 'CH-9', [line('p9', 'M', 5, 'Main', { rate: 300 })]) }])).status, 200, 'stock in');
  let r = await a.write([{ col: 'txns', id: 'f1', data: txn('out', 'D-F1', [line('p9', 'M', 1, 'Main', { rate: 1 })]) }], 'pk');
  eq(r.status, 200, 'dispatch: ' + JSON.stringify(r.body));
  eq(a.doc('txns', 'f1').lines[0].rate, 500, 'forged rate 1 is replaced with the sale price');
  r = await a.write([{ col: 'po', id: 'po1', data: { no: 'PO-1', date: T, party: 'Test Vendor', status: 'open', lines: [{ code: 'T900-M', pid: 'p9', size: 'M', qty: 2, rate: 0.5 }] } }], 'pk');
  eq(r.status, 200, 'order: ' + JSON.stringify(r.body));
  ok(a.doc('po', 'po1').lines[0].rate !== 0.5, 'forged purchase rate is not kept');
});

await test('R169 guard: an uninvoiced challan can still be edited by an admin', async () => {
  const a = await base();
  a.seed('txns', 'n1', txn('out', 'D-N1', [line('p1', 'M', 1)]));
  const r = await a.write([{ col: 'txns', id: 'n1', data: { ...a.doc('txns', 'n1'), note: 'fixed note' } }]);
  eq(r.status, 200, 'edit of a note: ' + JSON.stringify(r.body));
});

done();
