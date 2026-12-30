// Tests for EON-F06-001 (high): a facility-limited user's device has only its own facilities' challans, so a PO or SO
// received or dispatched at another facility looked fully pending. The server now sends an 'osum' record per order with the
// received/dispatched totals over all facilities. Made-up data only.
// Run: node --no-warnings tests/bugfix-f06.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';

const T = today();
const line = (pid, size, qty, loc = 'Main', extra = {}) => ({ pid, size, qty, loc, rate: 100, ...extra });
const txn = (type, no, lines, extra = {}) => ({ type, no, date: T, party: 'Test Party', status: 'ok', lines, ...extra });
const base = async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('products', 'p1', { code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'] });
  a.seed('roles', 'facrole', { name: 'Facility staff', rights: { in: 'vaed', out: 'vaed', sret: 'vaed', so: 'vaed', po: 'vaed', catalog: 'v' }, money: true });
  a.seed('ops', 'm1', { name: 'Main Staff', role: 'facrole', facs: ['Main'] });
  return a;
};
const syncOf = async (a, who) => (await a.call('GET', 'sync?since=0', null, who)).body;
const osumOf = (body, key) => { const d = body.docs.find(x => x[0] === 'osum' && x[1] === key); return d ? JSON.parse(d[2]) : undefined; };

await test('EON-F06-001: facility user sees the full received figure of a PO received at another facility', async () => {
  const a = await base();
  a.seed('po', 'po3', { no: 'PO-3', date: T, party: 'Vendor A', status: 'open', lines: [{ pid: 'p1', size: 'L', qty: 6, rate: 50 }] });
  a.seed('txns', 'r3', txn('in', 'IN-30', [line('p1', 'L', 6, 'Second')], { po: 'po3' }));
  const body = await syncOf(a, 'm1');
  ok(body.docs.some(d => d[0] === 'po' && d[1] === 'po3'), 'the PO itself is sent');
  ok(!body.docs.some(d => d[0] === 'txns' && d[1] === 'r3' && d[2]), 'the other-facility challan itself is not sent');
  eq(osumOf(body, 'po:po3'), { done: { 'p1|L': 6 } }, 'summary carries the 6 received over all facilities');
});

await test('EON-F06-001: sales order dispatched at another facility shows its dispatched total to the facility user', async () => {
  const a = await base();
  a.seed('so', 'so4', { no: 'SO-4', date: T, party: 'Customer B', status: 'open', lines: [{ pid: 'p1', size: 'M', qty: 5, rate: 300 }] });
  a.seed('txns', 'd4', txn('out', 'OUT-40', [line('p1', 'M', 3, 'Second')], { so: 'so4' }));
  const body = await syncOf(a, 'm1');
  eq(osumOf(body, 'so:so4'), { done: { 'p1|M': 3 } }, 'summary carries the 3 dispatched');
});

await test('EON-F06-001: cancelled challans are not counted in the summary', async () => {
  const a = await base();
  a.seed('po', 'po5', { no: 'PO-5', date: T, party: 'Vendor A', status: 'open', lines: [{ pid: 'p1', size: 'M', qty: 4, rate: 50 }] });
  a.seed('txns', 'r5', txn('in', 'IN-50', [line('p1', 'M', 4, 'Second')], { po: 'po5', status: 'cancelled' }));
  a.seed('txns', 'r6', txn('in', 'IN-51', [line('p1', 'M', 1, 'Second')], { po: 'po5' }));
  const body = await syncOf(a, 'm1');
  eq(osumOf(body, 'po:po5'), { done: { 'p1|M': 1 } }, 'only the live challan counts');
});

await test('EON-F06-001: the summary holds only piece quantities (no challan id, date, party or money)', async () => {
  const a = await base();
  a.seed('po', 'po6', { no: 'PO-6', date: T, party: 'Vendor A', status: 'open', lines: [{ pid: 'p1', size: 'L', qty: 2, rate: 50 }] });
  a.seed('txns', 'r7', txn('in', 'IN-60', [line('p1', 'L', 2, 'Second', { rate: 987 })], { po: 'po6', party: 'Secret Supplier' }));
  const body = await syncOf(a, 'm1');
  const d = body.docs.find(x => x[0] === 'osum' && x[1] === 'po:po6');
  eq(Object.keys(JSON.parse(d[2])), ['done'], 'only the done map');
  ok(!/r7|IN-60|Secret Supplier|987/.test(d[2]), 'no challan id, number, party or rate in the summary');
});

await test('EON-F06-001: an admin (all facilities) gets no summary records and the same rows as before', async () => {
  const a = await base();
  a.seed('po', 'po7', { no: 'PO-7', date: T, party: 'Vendor A', status: 'open', lines: [{ pid: 'p1', size: 'L', qty: 6, rate: 50 }] });
  a.seed('txns', 'r8', txn('in', 'IN-70', [line('p1', 'L', 6, 'Second')], { po: 'po7' }));
  const body = await syncOf(a, undefined);
  eq(body.docs.filter(x => x[0] === 'osum').length, 0, 'no osum for a user who sees all facilities');
  ok(body.docs.some(d => d[0] === 'txns' && d[1] === 'r8'), 'admin still gets the challan itself');
});

await test('EON-F06-001: a stored osum row is never served back, and staff cannot write one', async () => {
  const a = await base();
  a.seed('po', 'po8', { no: 'PO-8', date: T, party: 'Vendor A', status: 'open', lines: [{ pid: 'p1', size: 'L', qty: 6, rate: 50 }] });
  a.seed('osum', 'po:po8', { done: { 'p1|L': 99 } });
  const body = await syncOf(a, 'm1');
  eq(osumOf(body, 'po:po8'), { done: {} }, 'the computed summary (nothing received) is sent, not the stored one');
  const w = await a.write([{ col: 'osum', id: 'po:po9', data: { done: { 'p1|L': 1 } } }], 'm1');
  ok(w.status !== 200 || !a.doc('osum', 'po:po9'), 'staff write to osum is refused');
});

await test('EON-F06-001: a later challan at another facility sends an updated summary in the next pull', async () => {
  const a = await base();
  a.seed('po', 'po10', { no: 'PO-10', date: T, party: 'Vendor A', status: 'open', lines: [{ pid: 'p1', size: 'L', qty: 6, rate: 50 }] });
  const first = await syncOf(a, 'm1');
  const seq = first.seq;
  await a.write([{ col: 'txns', id: 'r10', data: txn('in', 'IN-100', [line('p1', 'L', 4, 'Second')], { po: 'po10' }) }], undefined);
  const next = (await a.call('GET', 'sync?since=' + seq, null, 'm1')).body;
  eq(osumOf(next, 'po:po10'), { done: { 'p1|L': 4 } }, 'the next pull carries the new total');
  ok(!next.docs.some(d => d[0] === 'txns' && d[1] === 'r10' && d[2]), 'the challan itself is still not sent');
});

done();
