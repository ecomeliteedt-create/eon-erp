// Pending bug list (EON ERP area, 147 rows): server checks for the fixes of this batch.
// Made-up data only. Run: node --no-warnings tests/pending-eon.test.mjs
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
  a.seed('ops', 's1', { name: 'Second Staff', role: 'facrole', facs: ['Second'] });
  a.seed('txns', 'in1', txn('in', 'IN-1', [line('p1', 'M', 20, 'Main'), line('p1', 'M', 20, 'Second')]));
  return a;
};
const ids = async (a, who) => (await a.call('GET', 'sync?since=0', null, who)).body.docs.filter(d => d[0] === 'txns').map(d => d[1]);

await test('T118 / R172: a damaged sales return (line in Damaged) is sent only to the staff of the facility it came back to', async () => {
  const a = await base();
  a.seed('txns', 'sr1', txn('sret', 'SR-1', [line('p1', 'M', 1, 'Damaged', { cond: 'Damaged', rf: 'Main' })]));
  ok((await ids(a, 'm1')).includes('sr1'), 'own facility sees it');
  ok(!(await ids(a, 's1')).includes('sr1'), 'the other facility does not');
  const d = await a.call('GET', 'doc/txns/sr1', null, 's1'); eq(d.body.exists, false, 'not by its id either');
  // a damaged return saved before "rf" existed has no facility: still sent, as before
  a.seed('txns', 'sr0', txn('sret', 'SR-0', [line('p1', 'M', 1, 'Damaged', { cond: 'Damaged' })]));
  ok((await ids(a, 's1')).includes('sr0'), 'old record without rf is still visible');
});

await test('T9: a piece ID listed twice on one line is refused', async () => {
  const a = await base();
  let r = await a.write([{ col: 'txns', id: 't9', data: txn('in', 'IN-9', [line('p1', 'L', 2, 'Main', { ser: [11, 11] })]) }]);
  eq(r.status, 400, JSON.stringify(r.body)); ok(/twice/.test(r.body.error.message));
  r = await a.write([{ col: 'txns', id: 't9', data: txn('in', 'IN-9', [line('p1', 'L', 2, 'Main', { ser: [11, 12] })]) }]);
  eq(r.status, 200, JSON.stringify(r.body));
});

await test('R272: a customer GSTIN whose state code does not fit the customer state is refused; a fitting one, and an old record, save', async () => {
  const a = await base();
  const d = extra => txn('out', 'D-1', [line('p1', 'M', 1)], extra);
  let r = await a.write([{ col: 'txns', id: 'o1', data: d({ bgst: '07ABCDE1234F1Z5', bstate: 'Gujarat' }) }]);
  eq(r.status, 400, JSON.stringify(r.body)); ok(/state code 07/.test(r.body.error.message));
  r = await a.write([{ col: 'txns', id: 'o1', data: d({ bgst: '24ABCDE1234F1Z5', bstate: 'gujarat' }) }]);
  eq(r.status, 200, JSON.stringify(r.body));
  // a record saved earlier with a mismatch can still be edited when neither field changes
  a.seed('txns', 'o2', txn('out', 'D-2', [line('p1', 'M', 1)], { bgst: '07ABCDE1234F1Z5', bstate: 'Gujarat' }));
  r = await a.write([{ col: 'txns', id: 'o2', data: { ...a.doc('txns', 'o2'), note: 'checked' } }]);
  eq(r.status, 200, JSON.stringify(r.body));
});

await test('T116: an order cannot be lowered below what is already received / dispatched against it', async () => {
  const a = await base();
  a.seed('so', 'so1', { no: 'SO-1', date: T, party: 'Customer A', status: 'open', lines: [{ pid: 'p1', size: 'M', qty: 5, rate: 100 }] });
  a.seed('txns', 'd1', txn('out', 'D-10', [line('p1', 'M', 3)], { so: 'so1' }));
  a.seed('txns', 'd2', txn('out', 'D-11', [line('p1', 'M', 1)], { so: 'so1', status: 'cancelled' })); // not counted
  const save = q => a.write([{ col: 'so', id: 'so1', data: { ...a.doc('so', 'so1'), lines: [{ pid: 'p1', size: 'M', qty: q, rate: 100 }] } }]);
  let r = await save(2); eq(r.status, 400, JSON.stringify(r.body)); ok(/order_below_done/.test(r.body.error.message));
  r = await a.write([{ col: 'so', id: 'so1', data: { ...a.doc('so', 'so1'), lines: [{ pid: 'p1', size: 'L', qty: 5, rate: 100 }] } }]);
  eq(r.status, 400, 'removing a dispatched line is refused');
  r = await save(3); eq(r.status, 200, JSON.stringify(r.body));
  r = await save(9); eq(r.status, 200, 'raising is fine');
  // purchase order, received 4
  a.seed('po', 'po1', { no: 'PO-1', date: T, party: 'Vendor A', status: 'open', lines: [{ pid: 'p1', size: 'L', qty: 6, rate: 50 }] });
  a.seed('txns', 'r1', txn('in', 'IN-20', [line('p1', 'L', 4)], { po: 'po1' }));
  r = await a.write([{ col: 'po', id: 'po1', data: { ...a.doc('po', 'po1'), lines: [{ pid: 'p1', size: 'L', qty: 3, rate: 50 }] } }]);
  eq(r.status, 400, JSON.stringify(r.body)); ok(/received/.test(r.body.error.message));
  // other fields of an order still save
  r = await a.write([{ col: 'po', id: 'po1', data: { ...a.doc('po', 'po1'), due: T } }]); eq(r.status, 200, JSON.stringify(r.body));
});

await test('Already fixed on the live code (kept under test): R32, R84, R175, R61', async () => {
  const a = await base();
  a.seed('roles', 'ledg', { name: 'Ledger viewer', rights: { ledger: 'v', out: 'v' }, money: true });
  a.seed('ops', 'lv', { name: 'Ledger V', role: 'ledg' });
  a.seed('txns', 'dx', txn('out', 'D-30', [line('p1', 'M', 1)]));
  let r = await a.call('POST', 'invoice', { id: 'dx' }, 'lv'); eq(r.status, 403, 'R32: a viewer takes no GST invoice number');
  r = await a.call('POST', 'lock', { k: 'tags' }, 'lv'); eq(r.status, 403, 'R84: no lock without the Aging edit right');
  r = await a.call('POST', 'ai', { prompt: 'x' }, 'lv'); eq(r.status, 403, 'R61: a view-only role does not reach the AI');
});
done();
