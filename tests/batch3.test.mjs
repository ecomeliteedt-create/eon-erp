// Tests for the batch 3 fixes (server side): GST invoice numbers for ledger viewers (R32),
// EDP photo delete (R44), EDP future dates for staff (R62). Made-up data only.
// Run: node --no-warnings tests/batch3.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
const T = today();
const prod = (code) => ({ code, name: 'Test ' + code, sizes: ['M'] });
const line = (pid, size, qty, loc = 'Main', x = {}) => ({ pid, size, qty, loc, ...x });
const txn = (type, no, lines, x = {}) => ({ type, no, date: T, party: 'Test Party', lines, ...x });
async function base() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('products', 'p1', prod('T100'));
  a.seed('ops', 'staff1', { name: 'Staff One', role: 'staff', pin: 'x', salt: 's' });
  a.seed('roles', 'viewer', { name: 'Ledger Viewer', rights: { ledger: 'v', out: '', in: '' }, money: false });
  a.seed('roles', 'dispatcher', { name: 'Dispatcher', rights: { out: 'vae', in: 'vae', ledger: 'v' }, money: false });
  a.seed('ops', 'lv', { name: 'Ledger Viewer One', role: 'viewer' });
  a.seed('ops', 'dp', { name: 'Dispatcher One', role: 'dispatcher' });
  return a;
}
const fy = +T.slice(5, 7) >= 4 ? +T.slice(0, 4) : +T.slice(0, 4) - 1;

await test('R32: a ledger viewer with no dispatch rights gets no GST invoice number', async () => {
  const a = await base();
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p1', 'M', 10)]) }]);
  await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line('p1', 'M', 1, 'Main', { rate: 100 })]) }]);
  const r = await a.call('POST', 'invoice', { id: 'o1', fy, txn: 'D-1', date: T }, 'lv');
  eq(r.status, 403, 'viewer refused');
  eq(a.DB.raw.prepare("SELECT COALESCE(MAX(v),0) AS v FROM counters WHERE k LIKE 'inv-%'").get().v, 0, 'no number used up');
  eq((await a.call('POST', 'invoice', { id: 'o1', fy, txn: 'D-1', date: T }, 'dp')).status, 200, 'dispatch user still gets the number');
});

await test('R44: a staff user cannot delete an EDP photo that is still on its report', async () => {
  const a = await base();
  a.seed('roles', 'edpuser', { name: 'EDP User', rights: { edp: 'e' }, money: false });
  a.seed('ops', 'ed', { name: 'EDP One', role: 'edpuser' });
  const rid = 'r1';
  a.seed('edp', rid, { date: T, photos: [1], by: 'ed' });
  a.seed('att', 'edp-' + rid + '-1', { name: 'photo.jpg' });
  const r = await a.write([{ col: 'att', id: 'edp-' + rid + '-1', del: true }], 'ed');
  ok(r.status >= 400, 'photo still on the report cannot be deleted by staff, got ' + r.status);
  eq(a.doc('att', 'edp-' + rid + '-1') !== null, true, 'photo kept');
});

await test('R62: staff cannot file an EDP report dated tomorrow (IST)', async () => {
  const a = await base();
  a.seed('roles', 'edpuser', { name: 'EDP User', rights: { edp: 'e' }, money: false });
  a.seed('ops', 'ed', { name: 'EDP One', role: 'edpuser' });
  const tomorrow = new Date(Date.now() + 19800000 + 86400000).toISOString().slice(0, 10);
  const r = await a.write([{ col: 'edp', id: 'rt', data: { date: tomorrow, photos: [] } }], 'ed');
  ok(r.status >= 400, 'tomorrow refused, got ' + r.status);
});

done();
