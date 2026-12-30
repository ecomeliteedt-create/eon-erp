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

const txnIn = (id, lines, x = {}) => ({ id, type: 'in', no: 'IN-' + id, date: T, party: 'Test Vendor', lines, ...x });
const pl = (pid, size, qty, loc = 'Shop North') => ({ pid, size, qty, loc });

await test('EON-F02-002: with approval on, a staff change of only the buy rate sends the inward back for approval', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'], approval: true } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }]);
  a.seed('roles', 'buyer', { name: 'Buyer', rights: { in: 'vaed', catalog: 'v' }, money: true });
  a.seed('ops', 'buy1', { name: 'Buyer One', role: 'buyer', pin: '1111' });
  await a.write([{ col: 'txns', id: 'i1', data: txnIn('i1', [pl('p1', 'M', 4)]) }]);
  await a.write([{ col: 'txnprice', id: 'i1', data: { rates: [100], extra: 0 } }]);
  eq(a.doc('txns', 'i1').status || 'ok', 'ok', 'admin entry is live');
  const d = { ...a.doc('txns', 'i1') };
  const r = await a.write([{ col: 'txns', id: 'i1', data: d }, { col: 'txnprice', id: 'i1', data: { rates: [120], extra: 0 } }], 'buy1');
  eq(r.status, 200, 'staff save: ' + JSON.stringify(r.body));
  eq(a.doc('txns', 'i1').status, 'pending', 'rate change needs approval again');
  eq(a.doc('txnprice', 'i1').rates, [120], 'new rate saved');
});

await test('EON-F02-002: with approval on, a staff change of only the other charges (extra) sends the inward back for approval', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'], approval: true } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }]);
  a.seed('roles', 'buyer', { name: 'Buyer', rights: { in: 'vaed', catalog: 'v' }, money: true });
  a.seed('ops', 'buy1', { name: 'Buyer One', role: 'buyer', pin: '1111' });
  await a.write([{ col: 'txns', id: 'i1', data: txnIn('i1', [pl('p1', 'M', 4)]) }]);
  await a.write([{ col: 'txnprice', id: 'i1', data: { rates: [100], extra: 0 } }]);
  const d = { ...a.doc('txns', 'i1') };
  const r = await a.write([{ col: 'txns', id: 'i1', data: d }, { col: 'txnprice', id: 'i1', data: { rates: [100], extra: 50 } }], 'buy1');
  eq(r.status, 200, 'staff save: ' + JSON.stringify(r.body));
  eq(a.doc('txns', 'i1').status, 'pending', 'other charges change needs approval again');
});

await test('EON-F02-002: an unchanged inward (same rates and charges) is not sent back for approval', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'], approval: true } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }]);
  a.seed('roles', 'buyer', { name: 'Buyer', rights: { in: 'vaed', catalog: 'v' }, money: true });
  a.seed('ops', 'buy1', { name: 'Buyer One', role: 'buyer', pin: '1111' });
  await a.write([{ col: 'txns', id: 'i1', data: txnIn('i1', [pl('p1', 'M', 4)]) }]);
  await a.write([{ col: 'txnprice', id: 'i1', data: { rates: [100], extra: 0 } }]);
  const d = { ...a.doc('txns', 'i1') };
  const r = await a.write([{ col: 'txns', id: 'i1', data: d }, { col: 'txnprice', id: 'i1', data: { rates: [100], extra: 0 } }], 'buy1');
  eq(r.status, 200, 'staff save: ' + JSON.stringify(r.body));
  eq(a.doc('txns', 'i1').status || 'ok', 'ok', 'no approval needed for an unchanged entry');
});

await test('EON-F19-001: a facility-limited user is refused an invoice number that already exists for another facility\'s dispatch', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('roles', 'packer', { name: 'Packer', rights: { in: 'vaed', out: 'vaed', sret: 'vae', catalog: 'vae', so: 'vae', po: 'vae', ledger: 'v', finance: 'v' }, money: false });
  a.seed('ops', 'pkf', { name: 'Packer Fac', role: 'packer', facs: ['Main'] });
  await a.write([{ col: 'txns', id: 'i0', data: { type: 'in', no: 'CH-0', date: T, party: 'Test Vendor', lines: [{ pid: 'p1', size: 'M', qty: 5, loc: 'Second', rate: 100 }] } }]);
  await a.write([{ col: 'txns', id: 'o1', data: { type: 'out', no: 'D-1', date: T, party: 'Test Party', lines: [{ pid: 'p1', size: 'M', qty: 1, loc: 'Second', rate: 100 }] } }]);
  eq((await a.call('POST', 'invoice', { id: 'o1', fy: 2026, txn: 'D-1', date: T })).status, 200, 'admin takes the number');
  const r = await a.call('POST', 'invoice', { id: 'o1', fy: 2026, txn: 'D-1', date: T }, 'pkf');
  eq(r.status, 403, 'restricted user gets no invoice details of another facility');
  ok(!/INV\//.test(JSON.stringify(r.body)), 'no invoice number in the answer');
});

await test('EON-F18-001: a task made from a chat card is hidden from a person removed from that chat (get and list)', async () => {
  const a = await makeApp();
  a.seed('ops', 'cara', { name: 'Cara', role: 'staff', pin: '1111' });
  a.seed('ops', 'dev2', { name: 'Dev Two', role: 'staff', pin: '2222' });
  const now = Date.now(), TID = 'abcdefghijklmnopqrst';
  a.DB.raw.prepare("INSERT INTO chat_rooms (id, kind, name, dkey, by, at, ver, last) VALUES ('room1','g','Team','','cara',?,1,1)").run(now);
  a.DB.raw.prepare("INSERT INTO chat_members (chat, uid, seen, gone, at) VALUES ('room1','cara',0,0,?), ('room1','dev2',0,0,?)").run(now, now);
  a.DB.raw.prepare("INSERT INTO chat_msgs (id, chat, uid, at, body, ver, kind) VALUES (7,'room1','cara',?,'Ship it',1,'task')").run(now);
  a.DB.raw.prepare("INSERT INTO tasks (id, title, status, priority, due, due_time, by_uid, created_at, updated_at, repeat, description, source) VALUES (?, 'Ship it', 'todo', 'normal', '', '', 'cara', ?, ?, '', '', 'chat:7')").run(TID, now, now);
  a.DB.raw.prepare("INSERT INTO task_assignees (task_id, uid) VALUES (?, 'dev2')").run(TID);
  eq((await a.call('GET', 'tasks/get?id=' + TID, null, 'dev2')).status, 200, 'member still sees the chat task');
  a.DB.raw.prepare("UPDATE chat_members SET gone = 5 WHERE chat = 'room1' AND uid = 'dev2'").run();
  eq((await a.call('GET', 'tasks/get?id=' + TID, null, 'dev2')).status, 404, 'removed member gets no task');
  const l = await a.call('GET', 'tasks/list?view=mine', null, 'dev2');
  ok(!JSON.stringify(l.body).includes(TID), 'removed member does not see it in the list');
  eq((await a.call('GET', 'tasks/get?id=' + TID, null, 'cara')).status, 200, 'creator still in the chat sees it');
});

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
await test('EON-F14-001: a photo of a daily report dated on or before the lock date cannot be replaced by staff', async () => {
  const a = await makeApp();
  a.seed('roles', 'edpuser', { name: 'EDP User', rights: { edp: 'vae' }, money: false });
  a.seed('ops', 'ed', { name: 'EDP One', role: 'edpuser' });
  a.seed('settings', 'main', { facs: ['Main'], lockDate: T });
  a.seed('edp', 'dr-' + T, { kind: 'dr', date: T, rows: [], photos: [1], by: 'ed' });
  a.seed('att', 'edp-dr-' + T + '-1', { img: PNG });
  const r = await a.write([{ col: 'att', id: 'edp-dr-' + T + '-1', data: { img: 'data:image/png;base64,iVBORw0KGgo=' } }], 'ed');
  eq(r.status, 403, 'photo of a locked report refused');
  ok(/locked/.test(JSON.stringify(r.body)), 'lock message');
  eq(a.doc('att', 'edp-dr-' + T + '-1').img, PNG, 'photo unchanged');
});

await test('EON-F14-002: a new-day save of a daily report that already exists is refused (no silent overwrite)', async () => {
  const a = await makeApp();
  a.seed('roles', 'edpuser', { name: 'EDP User', rights: { edp: 'vae' }, money: false });
  a.seed('ops', 'ed', { name: 'EDP One', role: 'edpuser' });
  a.seed('edp', 'dr-' + T, { kind: 'dr', date: T, rows: [{ c: 'Saved row' }], photos: [], by: 'other' });
  const other = { kind: 'dr', date: T, rows: [{ c: 'Other device row' }], photos: [], notes: '' };
  const r = await a.write([{ col: 'edp', id: 'dr-' + T, data: other }], 'ed');
  eq(r.status, 409, 'refused with a conflict');
  ok(/aborted|changed/.test(JSON.stringify(r.body)), 'says someone else changed it');
  eq(a.doc('edp', 'dr-' + T).rows[0].c, 'Saved row', 'saved report kept');
});

await test('EON-F14-002: sending the same saved daily report again (no base) is not a conflict', async () => {
  const a = await makeApp();
  a.seed('roles', 'edpuser', { name: 'EDP User', rights: { edp: 'vae' }, money: false });
  a.seed('ops', 'ed', { name: 'EDP One', role: 'edpuser' });
  const d = { kind: 'dr', date: T, rows: [{ c: 'Same row' }], photos: [], notes: '' };
  a.seed('edp', 'dr-' + T, { ...d, by: 'ed' });
  eq((await a.write([{ col: 'edp', id: 'dr-' + T, data: d }], 'ed')).status, 200, 'same content accepted');
});

done();
