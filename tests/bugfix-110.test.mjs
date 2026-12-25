// Tests for the 110-bug fix round (server side). Made-up data only. Run: node --no-warnings tests/bugfix-110.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
const T = today();
const ret = (awb, x = {}) => ({ awb, ch: 'Myntra', type: 'cr', cond: 'good', date: T, claim: '', order: 'ORD-1', sku: 'SKU-1', ...x });

await test('T101: two returns with the same AWB in one save are refused', async () => {
  const a = await makeApp();
  const r = await a.write([{ col: 'returns', id: 'r1', data: ret('TRK-0001') }, { col: 'returns', id: 'r2', data: ret('trk-0001') }]);
  eq(r.status, 400, 'status');
  ok(/duplicate_awb/.test(JSON.stringify(r.body)), 'message names the duplicate AWB');
});

await test('T101: an AWB already used by another return is refused (case and spaces ignored)', async () => {
  const a = await makeApp();
  eq((await a.write([{ col: 'returns', id: 'r1', data: ret('TRK-0002') }])).status, 200, 'first return saved');
  const r = await a.write([{ col: 'returns', id: 'r2', data: ret(' trk-0002 ') }]);
  eq(r.status, 400, 'second return refused');
});

await test('T101: a return can be saved again with its own AWB, and a different AWB is fine', async () => {
  const a = await makeApp();
  eq((await a.write([{ col: 'returns', id: 'r1', data: ret('TRK-0003') }])).status, 200, 'first save');
  eq((await a.write([{ col: 'returns', id: 'r1', data: ret('TRK-0003', { note: 'edited' }) }])).status, 200, 'own record again');
  eq((await a.write([{ col: 'returns', id: 'r2', data: ret('TRK-0004') }])).status, 200, 'other AWB');
});

await test('T6: a PIN record gets a random session tag, and a save with the same PIN keeps it', async () => {
  const a = await makeApp();
  eq((await a.write([{ col: 'ops', id: 'u7', data: { name: 'Tag Test', role: 'staff', pin: '5678' } }])).status, 200, 'save user');
  const d1 = a.doc('ops', 'u7');
  ok(/^[0-9a-f]{18}$/.test(d1.ptag || ''), 'ptag is 18 random hex characters, got ' + d1.ptag);
  ok(!String(d1.pin).startsWith(String(d1.ptag).slice(0, 6)), 'ptag is not a prefix of the stored PIN hash');
  eq((await a.write([{ col: 'ops', id: 'u7', data: { ...d1, name: 'Tag Test 2' } }])).status, 200, 'edit name only');
  eq(a.doc('ops', 'u7').ptag, d1.ptag, 'same PIN keeps the same tag');
});

await test('T79: counters are read by an admin only, and a restore never lowers them', async () => {
  const a = await makeApp();
  a.seed('ops', 'staff1', { name: 'Staff One', role: 'staff', pin: 'x', salt: 's' });
  a.DB.raw.prepare("INSERT OR REPLACE INTO counters (k, v) VALUES ('piece', 40), ('inv-2026-27', 7), ('lock:tags', 99)").run();
  const g = await a.call('GET', 'counters', null, 'admin');
  eq(g.status, 200, 'admin reads');
  eq(g.body.counters, { piece: 40, 'inv-2026-27': 7 }, 'only the number counters, not locks');
  const s = await a.call('GET', 'counters', null, 'staff1');
  eq(s.status, 403, 'a staff user is refused');
  const up = await a.call('POST', 'counters', { counters: { piece: 10, 'inv-2026-27': 30, 'lock:tags': 5, 'piece2': 1 } }, 'admin');
  eq(up.status, 200, 'restore accepted');
  eq((await a.call('GET', 'counters', null, 'admin')).body.counters, { piece: 40, 'inv-2026-27': 30 }, 'raised only where higher; unknown keys ignored');
  eq((await a.call('POST', 'counters', { counters: { piece: 1 } }, 'staff1')).status, 403, 'a staff user cannot write counters');
});

done();
