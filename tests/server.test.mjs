import { makeApp, test, eq, ok, done, today } from './harness.mjs';
const T = today();
const prod = (code, sizes = ['M', 'L']) => ({ code, name: 'Test ' + code, sizes });
const line = (pid, size, qty, loc = 'Main', x = {}) => ({ pid, size, qty, loc, ...x });
const txn = (type, no, lines, x = {}) => ({ type, no, date: T, party: 'Test Party', lines, ...x });
async function base() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('products', 'p1', prod('T100'));
  a.seed('ops', 'staff1', { name: 'Staff One', role: 'staff', pin: 'x', salt: 's' });
  return a;
}

await test('login works (userCache)', async () => {
  const a = await base();
  const r0 = await a.write([{ col: 'ops', id: 'u9', data: { name: 'Pin User', role: 'staff', pin: '4321' } }]);
  eq(r0.status, 200, 'saving a user');
  const r = await a.call('POST', 'login', { name: 'pin user', pin: '4321' }, 'none');
  eq(r.status, 200, 'login status');
  ok(/erp_s=/.test(r.headers.get('set-cookie') || ''), 'cookie set');
});

async function withRole() {
  const a = await base();
  a.seed('roles', 'packer', { name: 'Packer', rights: { in: 'vaed', out: 'vaed', sret: 'vae', catalog: 'vae', so: 'vae', po: 'vae', ledger: 'v', finance: 'v' }, money: false });
  a.seed('ops', 'pk', { name: 'Packer One', role: 'packer' });
  a.seed('ops', 'pkf', { name: 'Packer Fac', role: 'packer', facs: ['Second'] });
  return a;
}

await test('sync: a challan moved out of a restricted user\'s facility is taken off that device', async () => {
  const a = await withRole();
  let r = await a.write([{ col: 'txns', id: 't1', data: txn('in', 'CH-1', [line('p1', 'M', 5, 'Second')]) }]);
  eq(r.status, 200);
  const s0 = await a.call('GET', 'sync?since=0', null, 'pkf');
  ok(s0.body.docs.some(d => d[0] === 'txns' && d[1] === 't1' && d[2]), 'first sync has the challan');
  r = await a.write([{ col: 'txns', id: 't1', data: txn('in', 'CH-1', [line('p1', 'M', 5, 'Main')]) }]);
  eq(r.status, 200);
  const s1 = await a.call('GET', 'sync?since=' + s0.body.seq, null, 'pkf');
  const row = s1.body.docs.find(d => d[0] === 'txns' && d[1] === 't1');
  ok(row && row[2] === null, 'the device is told to drop it');
});

await test('level string changes when a user\'s facilities change (device reloads its copy)', async () => {
  const a = await withRole();
  const m0 = await a.call('GET', 'me', null, 'pkf');
  await a.write([{ col: 'ops', id: 'pkf', data: { name: 'Packer Fac', role: 'packer', facs: ['Second', 'Main'] } }]);
  const m1 = await a.call('GET', 'me', null, 'pkf');
  ok(m0.body.lv !== m1.body.lv, 'lv differs: ' + m0.body.lv + ' / ' + m1.body.lv);
});

await test('login: wrong PINs sent at the same moment are all counted', async () => {
  const a = await base();
  await a.write([{ col: 'ops', id: 'u9', data: { name: 'Pin User', role: 'staff', pin: '4321' } }]);
  const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => a.call('POST', 'login', { name: 'pin user', pin: String(1000 + i) }, 'none')));
  const wrong = rs.filter(r => r.status === 401).length, limited = rs.filter(r => r.status === 429).length;
  ok(wrong <= 5, 'at most 5 tries are checked, got ' + wrong); eq(wrong + limited, 12);
});

await test('login: a right PIN after wrong ones still works and clears the count', async () => {
  const a = await base();
  await a.write([{ col: 'ops', id: 'u9', data: { name: 'Pin User', role: 'staff', pin: '4321' } }]);
  for (let i = 0; i < 3; i++) eq((await a.call('POST', 'login', { name: 'pin user', pin: '0000' }, 'none')).status, 401);
  eq((await a.call('POST', 'login', { name: 'pin user', pin: '4321' }, 'none')).status, 200);
  for (let i = 0; i < 4; i++) eq((await a.call('POST', 'login', { name: 'pin user', pin: '0000' }, 'none')).status, 401);
  eq((await a.call('POST', 'login', { name: 'pin user', pin: '4321' }, 'none')).status, 200);
});

await test('money: MRP is not sent to a user without "see prices" when the product has no sale price', async () => {
  const a = await withRole();
  a.seed('products', 'p2', { ...prod('T200'), mrp: { M: 999 } });
  const g = await a.call('GET', 'doc/products/p2', null, 'pk');
  ok(g.body.data && g.body.data.mrp === undefined, 'mrp hidden');
});

await test('money: a product saved by a user without "see prices" keeps its sale price and MRP', async () => {
  const a = await withRole();
  a.seed('products', 'p2', { ...prod('T200'), sale: { M: 500, L: 520 }, mrp: { M: 999, L: 999 } });
  const g = await a.call('GET', 'doc/products/p2', null, 'pk');
  const r = await a.write([{ col: 'products', id: 'p2', data: { ...g.body.data, name: 'Renamed' } }], 'pk');
  eq(r.status, 200);
  eq(a.doc('products', 'p2').sale, { M: 500, L: 520 }); eq(a.doc('products', 'p2').mrp, { M: 999, L: 999 }); eq(a.doc('products', 'p2').name, 'Renamed');
  // what the app sends: empty price boxes are 0; a price this user typed is kept
  const r2 = await a.write([{ col: 'products', id: 'p2', data: { ...g.body.data, sale: { M: 0, L: 600 }, mrp: { M: 0, L: 0 } } }], 'pk');
  eq(r2.status, 200); eq(a.doc('products', 'p2').sale, { M: 500, L: 600 }); eq(a.doc('products', 'p2').mrp, { M: 999, L: 999 });
});

await test('money: a dispatch edited by a user without "see prices" keeps its sale rates', async () => {
  const a = await withRole();
  a.seed('products', 'p2', { ...prod('T200'), sale: { M: 500, L: 520 } });
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p2', 'M', 10), line('p2', 'L', 10)]) }]);
  await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line('p2', 'M', 2, 'Main', { rate: 450 }), line('p2', 'L', 1, 'Main', { rate: 470 })]) }]);
  const g = await a.call('GET', 'doc/txns/o1', null, 'pk');
  ok(g.body.data.lines.every(l => l.rate === undefined), 'rates are hidden from this user');
  const d = g.body.data; d.note = 'packed'; d.lines.forEach(l => { l.rate = 0; });   // what the app sends: it never got the rates
  d.lines.push(line('p2', 'M', 1, 'Main', { rate: 0 }));
  const r = await a.write([{ col: 'txns', id: 'o1', data: d }], 'pk');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(a.doc('txns', 'o1').lines.map(l => l.rate), [450, 470, 500], 'old lines keep their rate, the new line takes the product sale price');
  ok(r.body.saved.every(x => x[0] !== 'txns' || x[2].lines.every(l => l.rate === undefined)), 'rates are not sent back');
});

await test('money: a sales order edited by a user without "see prices" keeps its rates', async () => {
  const a = await withRole();
  a.seed('products', 'p2', { ...prod('T200'), sale: { M: 500 } });
  await a.write([{ col: 'so', id: 's1', data: { no: 'SO-1', date: T, party: 'Test Party', status: 'open', lines: [{ pid: 'p2', size: 'M', qty: 3, rate: 480 }] } }]);
  const g = await a.call('GET', 'doc/so/s1', null, 'pk'); const d = g.body.data; d.lines[0].rate = 0; d.note = 'x';
  eq((await a.write([{ col: 'so', id: 's1', data: d }], 'pk')).status, 200);
  eq(a.doc('so', 's1').lines[0].rate, 480);
});

await test('invoice: no number for a challan that does not exist, is not a dispatch, or is cancelled', async () => {
  const a = await base();
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p1', 'M', 10)]) }]);
  await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line('p1', 'M', 1, 'Main', { rate: 100 })], { status: 'cancelled' }) }]);
  const fy = +T.slice(5, 7) >= 4 ? +T.slice(0, 4) : +T.slice(0, 4) - 1;
  for (const id of ['nope', 'i1', 'o1']) { const r = await a.call('POST', 'invoice', { id, fy, txn: 'X', date: T }, 'staff1'); ok(r.status >= 400, id + ' refused, got ' + r.status); }
  eq(a.DB.raw.prepare("SELECT COALESCE(MAX(v),0) AS v FROM counters WHERE k LIKE 'inv-%'").get().v, 0, 'no number used up');
});

await test('invoice: the series year and the date come from the challan, not from the request', async () => {
  const a = await base();
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p1', 'M', 10)], { date: '2026-03-01' }) }]);
  await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line('p1', 'M', 1, 'Main', { rate: 100 })], { date: '2026-03-31' }) }]);
  const r = await a.call('POST', 'invoice', { id: 'o1', fy: 2099, txn: 'WRONG', date: '2031-01-01' }, 'staff1');
  eq(r.status, 200, JSON.stringify(r.body)); eq(r.body.no, 'INV/25-26/0001'); eq(r.body.date, '2026-03-31'); eq(r.body.txn, 'D-1');
  // the challan can still be edited (note) after the invoice: its number and date match the invoice record
  const d = a.doc('txns', 'o1'); d.note = 'n';
  eq((await a.write([{ col: 'txns', id: 'o1', data: d }])).status, 200);
});

await test('invoice: works again after the invoice record was deleted', async () => {
  const a = await base();
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p1', 'M', 10)]) }]);
  await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line('p1', 'M', 1, 'Main', { rate: 100 })]) }]);
  const fy = +T.slice(5, 7) >= 4 ? +T.slice(0, 4) : +T.slice(0, 4) - 1;
  eq((await a.call('POST', 'invoice', { id: 'o1', fy, txn: 'D-1', date: T })).status, 200);
  eq((await a.write([{ col: 'inv', id: 'o1', del: true }])).status, 200);
  const r = await a.call('POST', 'invoice', { id: 'o1', fy, txn: 'D-1', date: T });
  eq(r.status, 200); ok(/0002$/.test(r.body.no), r.body.no);
});

await test('invoice: a facility-limited user gets no number for another facility\'s dispatch; lock date holds', async () => {
  const a = await withRole();
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p1', 'M', 10)]) }]);
  await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line('p1', 'M', 1, 'Main', { rate: 100 })]) }]);
  eq((await a.call('POST', 'invoice', { id: 'o1', fy: 2026, txn: 'D-1', date: T }, 'pkf')).status, 403);
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Main', 'Second'], lockDate: T } }]);
  eq((await a.call('POST', 'invoice', { id: 'o1', fy: 2026, txn: 'D-1', date: T }, 'pk')).status, 403);
  eq((await a.call('POST', 'invoice', { id: 'o1', fy: 2026, txn: 'D-1', date: T })).status, 200, 'admin may');
});

await test('staff cannot write an invoice record or use up invoice numbers directly', async () => {
  const a = await base();
  const r = await a.write([{ col: 'inv', id: 'zz', data: { no: 'INV/26-27/0001', fy: 2026, n: 1, txn: 'X', date: T } }], 'staff1');
  eq(r.status, 403);
  const s = await a.call('POST', 'serial', { n: 10, k: 'inv-2026' }, 'staff1');
  ok(s.status >= 400, 'serial refused, got ' + s.status);
});

await test('activity log pages: rows saved in the same moment are not lost at a page edge', async () => {
  const a = await base();
  const ops = Array.from({ length: 7 }, (_, i) => ({ col: 'log', id: 'l' + i, data: { act: 'a' + i, at: 1 } }));
  eq((await a.write(ops)).status, 200);
  const got = new Set(); let q = 'logs?limit=3';
  for (let i = 0; i < 10; i++) { const j = (await a.call('GET', q)).body; j.docs.forEach(d => got.add(d[0])); if (!j.more) break; const last = j.docs[j.docs.length - 1]; q = 'logs?limit=3&before=' + last[2] + '&bid=' + encodeURIComponent(last[0]); }
  eq(got.size, 7);
});

await test('store: stock can be added to an item whose balance is below zero', async () => {
  const a = await base();
  a.seed('store', 'it1', { name: 'Tape', rate: 10 });
  a.seed('storemv', 'm0', { type: 'use', item: 'it1', qty: 5, date: T });
  const r = await a.write([{ col: 'storemv', id: 'm1', data: { type: 'add', item: 'it1', qty: 2, date: T } }]);
  eq(r.status, 200, JSON.stringify(r.body));
});

await test('a save sent again after a lost answer is not called a conflict (approval on)', async () => {
  const a = await base();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Main', 'Second'], approval: true } }]);
  a.seed('ops', 'ed', { name: 'Editor', role: 'staff', perms: { edit: true } });
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p1', 'M', 10)]) }]);
  const at0 = a.DB.raw.prepare("SELECT at FROM docs WHERE col='txns' AND id='i1'").get().at;
  const d = { ...a.doc('txns', 'i1'), lines: [line('p1', 'M', 12)], status: 'ok' };
  eq((await a.write([{ col: 'txns', id: 'i1', data: d, base: at0 }], 'ed')).status, 200);
  eq(a.doc('txns', 'i1').status, 'pending');
  const r2 = await a.write([{ col: 'txns', id: 'i1', data: d, base: at0 }], 'ed');
  eq(r2.status, 200, JSON.stringify(r2.body));
});

await test('malformed lines give 400, not a server error', async () => {
  const a = await base();
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p1', 'M', 10)]) }]);
  eq((await a.write([{ col: 'txns', id: 'i1', data: { ...txn('in', 'CH-1', []), lines: 'abc' } }])).status, 400);
  eq((await a.write([{ col: 'txns', id: 'i2', data: { ...txn('in', 'CH-2', []), lines: [null] } }], 'staff1')).status, 400);
  eq((await a.write([{ col: 'po', id: 'x1', data: { no: 'PO-1', date: T, party: 'V', status: 'open' } }])).status, 400);
});

await test('bill photo of another facility\'s challan is not given to a facility-limited user', async () => {
  const a = await withRole();
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p1', 'M', 10)]) }]);
  await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line('p1', 'M', 1, 'Main', { rate: 100 })], { att: true }) }, { col: 'att', id: 'o1', data: { img: 'data:image/jpeg;base64,AAAA' } }]);
  const g = await a.call('GET', 'doc/att/o1', null, 'pkf');
  ok(g.status === 403 || (g.body && g.body.exists === false), 'refused');
});

await test('money: a sales return saved by a user without "see prices" is not saved at rate 0', async () => {
  const a = await withRole();
  a.seed('products', 'p2', { ...prod('T200'), sale: { M: 500, L: 520 } });
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p2', 'M', 10)]) }]);
  await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line('p2', 'M', 2, 'Main', { rate: 450 })]) }]);
  const r = await a.write([{ col: 'txns', id: 'r1', data: txn('sret', 'SR-1', [line('p2', 'M', 1, 'Main', { rate: 0, cond: 'Good' })]) }], 'pk');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(a.doc('txns', 'r1').lines[0].rate, 500, 'takes the product sale price');
});

await test('rent and bills (costs/_holding) can be changed by an admin only', async () => {
  const a = await withRole();
  a.seed('roles', 'buyer', { name: 'Buyer', rights: { in: 'vaed', catalog: 'vae' }, money: true });
  a.seed('ops', 'by', { name: 'Buyer One', role: 'buyer' });
  const r = await a.write([{ col: 'costs', id: '_holding', data: { rent: 1 } }], 'by');
  eq(r.status, 403, JSON.stringify(r.body));
  eq((await a.write([{ col: 'costs', id: '_holding', data: { rent: 5000 } }])).status, 200);
});

await test('invoice: the date and number of a challan with an issued invoice cannot be changed', async () => {
  const a = await withRole();
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p1', 'M', 10)]) }]);
  await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line('p1', 'M', 1, 'Main', { rate: 100 })]) }]);
  eq((await a.call('POST', 'invoice', { id: 'o1' })).status, 200);
  const d = a.doc('txns', 'o1');
  eq((await a.write([{ col: 'txns', id: 'o1', data: { ...d, no: 'D-9' } }])).status, 400, 'number');
  eq((await a.write([{ col: 'txns', id: 'o1', data: { ...d, date: '2026-12-01' } }])).status, 400, 'date');
  eq((await a.write([{ col: 'txns', id: 'o1', data: { ...d, note: 'ok to change' } }])).status, 200, 'note');
});
/* ---------- EDP reports (made-up data) ---------- */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const mcDoc = (date = T, x = {}) => ({ kind: 'mc', date, ticks: ['c1', 'c2', 'c5', 'i_butter'], qty: { butter_60: 1, white_58: 5, grando_c: 30 }, extra: [{ item: 'white', size: '56', qty: 3 }], notes: 'Test note', photos: [], ...x });
const drDoc = (date = T, x = {}) => ({ kind: 'dr', date, rows: [{ ch: 'DC-1', job: 'JC-7', party: 'Test Party', fab: 1.5, fus: 0.5, prn: 2, fresh: 40, total: 44 }], purchase: [{ party: 'Test Seller', type: 'Ink', details: 'Made-up item', qty: 2 }], ticks: ['k1', 'k7'], times: { start: '09:08', heat: '10:20', end: '21:00' }, notes: '', photos: [], ...x });
async function withEdp() {
  const a = await base();
  a.seed('roles', 'edpfull', { name: 'EDP', rights: { edp: 'vae' } });
  a.seed('roles', 'edpadd', { name: 'EDP add', rights: { edp: 'va' } });
  a.seed('roles', 'edpview', { name: 'EDP view', rights: { edp: 'v' } });
  a.seed('ops', 'e1', { name: 'Edp One', role: 'edpfull' });
  a.seed('ops', 'e2', { name: 'Edp Two', role: 'edpadd' });
  a.seed('ops', 'e3', { name: 'Edp Three', role: 'edpview' });
  return a;
}
const edpW = (a, who, d, x = []) => a.write([{ col: 'edp', id: d.kind + '-' + d.date, data: d }, ...x], who);

await test('edp: a user with the EDP right saves and reads both forms', async () => {
  const a = await withEdp();
  let r = await edpW(a, 'e1', mcDoc()); eq(r.status, 200, 'morning check saved');
  eq(r.body.saved[0][2].by, 'op:e1', 'who saved comes from the sign-in');
  r = await edpW(a, 'e1', drDoc()); eq(r.status, 200, 'daily report saved');
  const s = await a.call('GET', 'sync?since=0', null, 'e1');
  eq(s.body.docs.filter(d => d[0] === 'edp').map(d => d[1]).sort(), ['dr-' + T, 'mc-' + T], 'both come in sync');
  const g = await a.call('GET', 'doc/edp/dr-' + T, null, 'e1');
  eq(g.body.data.rows[0].party, 'Test Party'); eq(g.body.data.times.heat, '10:20');
  r = await edpW(a, 'e1', mcDoc(T, { ticks: ['c1'] })); eq(r.status, 200, 'edit with the edit right');
  eq(a.doc('edp', 'mc-' + T).ticks, ['c1']); eq(a.doc('edp', 'mc-' + T).editedBy, 'op:e1');
  const m = await a.call('GET', 'me', null, 'e1'); ok(/\+e/.test(m.body.lv), 'the level text carries the EDP right');
});

await test('edp: a user without the right is refused and gets no EDP records', async () => {
  const a = await withEdp();
  eq((await edpW(a, 'admin', mcDoc())).status, 200);
  eq((await edpW(a, 'admin', drDoc(T, { photos: [1] }), [{ col: 'att', id: 'edp-dr-' + T + '-1', data: { img: PNG, at: 1 } }])).status, 200, 'admin saves a report with a photo');
  eq((await edpW(a, 'staff1', mcDoc('2026-01-05'))).status, 403, 'write refused');
  eq((await edpW(a, 'staff1', mcDoc())).status, 403, 'edit refused');
  eq((await a.write([{ col: 'edp', id: 'mc-' + T, del: true }], 'staff1')).status, 403, 'delete refused');
  const s = await a.call('GET', 'sync?since=0', null, 'staff1');
  eq(s.body.docs.filter(d => d[0] === 'edp' || /^edp-/.test(d[1])).length, 0, 'no EDP records in sync');
  ok(s.body.docs.some(d => d[0] === 'products'), 'other records still come');
  eq((await a.call('GET', 'doc/edp/mc-' + T, null, 'staff1')).status, 403, 'one record refused');
  eq((await a.call('GET', 'doc/att/edp-dr-' + T + '-1', null, 'staff1')).status, 403, 'photo refused');
  eq((await a.write([{ col: 'att', id: 'edp-dr-' + T + '-1', data: { img: PNG, at: 2 } }], 'staff1')).status, 403, 'photo write refused');
  eq((await a.write([{ col: 'att', id: 'edp-dr-' + T + '-1', del: true }], 'staff1')).status, 403, 'photo delete refused');
  ok(!/\+e/.test((await a.call('GET', 'me', null, 'staff1')).body.lv), 'no EDP in the level text');
});

await test('edp: view, add and edit levels; only an admin deletes', async () => {
  const a = await withEdp();
  eq((await edpW(a, 'e3', mcDoc())).status, 403, 'view only cannot save');
  eq((await edpW(a, 'e2', mcDoc())).status, 200, 'add right saves a new day');
  eq((await edpW(a, 'e2', mcDoc(T, { notes: 'changed' }))).status, 403, 'add right cannot change a saved day');
  eq((await edpW(a, 'e2', mcDoc())).status, 200, 'the same save sent again is kept');
  eq((await a.call('GET', 'doc/edp/mc-' + T, null, 'e3')).body.data.notes, 'Test note', 'view right reads');
  eq((await edpW(a, 'e1', mcDoc(T, { notes: 'changed' }))).status, 200, 'edit right changes it');
  eq((await a.write([{ col: 'edp', id: 'mc-' + T, del: true }], 'e1')).status, 403, 'staff cannot delete');
  eq((await a.write([{ col: 'edp', id: 'mc-' + T, del: true }], 'admin')).status, 200, 'admin deletes');
  eq(a.doc('edp', 'mc-' + T), null);
});

await test('edp: photos are kept with their report, six at most', async () => {
  const a = await withEdp();
  const pid = n => 'edp-mc-' + T + '-' + n, att = (n, img = PNG) => ({ col: 'att', id: pid(n), data: { img, at: 1 } });
  eq((await a.write([att(1)], 'e1')).status, 400, 'a photo without its report');
  eq((await edpW(a, 'e2', mcDoc(T, { photos: [1, 2] }), [att(1), att(2)])).status, 200, 'report and two photos in one save');
  eq((await a.call('GET', 'doc/att/' + pid(1), null, 'e3')).body.data.img, PNG, 'photo opens with the view right');
  eq((await a.call('GET', 'sync?since=0', null, 'e1')).body.docs.filter(d => d[0] === 'att').length, 0, 'photos are not in sync');
  eq((await a.write([att(3)], 'e1')).status, 400, 'a photo the report does not list');
  eq((await edpW(a, 'e1', mcDoc(T, { photos: [1, 2, 3, 4, 5, 6, 7] }))).status, 400, 'seven photos');
  eq((await a.write([{ col: 'att', id: 'edp-mc-' + T + '-7', data: { img: PNG, at: 1 } }], 'e1')).status, 403, 'photo place 7 is not an EDP photo');
  eq((await edpW(a, 'e1', mcDoc(T, { photos: [3] }), [att(3, 'data:image/svg+xml;base64,AAAA')])).status, 400, 'not a picture');
  eq((await edpW(a, 'e1', mcDoc(T, { photos: [3] }), [att(3, 'data:image/png;base64,' + 'A'.repeat(700001))])).status, 400, 'too big');
  eq((await edpW(a, 'e1', mcDoc(T, { photos: [2] }))).status, 200, 'photo 1 taken off');
  eq(a.doc('att', pid(1)), null, 'its picture is deleted'); ok(a.doc('att', pid(2)), 'photo 2 stays');
  eq((await a.write([{ col: 'txns', id: pid(4), data: txn('in', 'CH-77', [line('p1', 'M', 1)]) }])).status, 400, 'the photo names are kept for EDP');
  eq((await a.write([{ col: 'edp', id: 'mc-' + T, del: true }], 'admin')).status, 200);
  eq(a.doc('att', pid(2)), null, 'deleting the report deletes its photos');
});

await test('edp: bad data is refused', async () => {
  const a = await withEdp();
  const bad = async (d, why, id) => eq((await a.write([{ col: 'edp', id: id || d.kind + '-' + d.date, data: d }], 'e1')).status, 400, why);
  await bad(mcDoc(T, { kind: 'zz' }), 'unknown kind', 'zz-' + T);
  await bad(mcDoc('2026-02-31'), 'not a real date');
  await bad(mcDoc('21-12-2026'), 'date format');
  await bad(mcDoc(T), 'id does not match', 'dr-' + T);
  await bad(mcDoc('2099-01-01'), 'future date');
  await bad(mcDoc(T, { qty: { butter_60: -1 } }), 'negative stock');
  await bad(mcDoc(T, { qty: { butter_60: '5' } }), 'number as text');
  await bad(mcDoc(T, { qty: { butter_60: 1e12 } }), 'number too large');
  await bad(mcDoc(T, { extra: [{ item: 'ink', size: '56', qty: 1 }] }), 'unknown extra item');
  await bad(mcDoc(T, { extra: Array.from({ length: 21 }, () => ({ item: 'white', size: '56', qty: 1 })) }), 'too many extra sizes');
  await bad(mcDoc(T, { ticks: ['c1', 'c1'] }), 'tick twice');
  await bad(mcDoc(T, { ticks: ['<b>'] }), 'bad tick name');
  await bad(mcDoc(T, { notes: 'x'.repeat(1001) }), 'long notes');
  await bad(mcDoc(T, { rows: [] }), 'rows on a morning check');
  await bad(drDoc(T, { rows: Array.from({ length: 101 }, () => ({ party: 'Test Party' })) }), 'too many rows');
  await bad(drDoc(T, { rows: [{ party: 'x'.repeat(81) }] }), 'long party');
  await bad(drDoc(T, { rows: [{ fab: -2 }] }), 'negative wastage');
  await bad(drDoc(T, { rows: [{ fresh: NaN }, 'x'] }), 'row is not an object');
  await bad(drDoc(T, { rows: 'x' }), 'rows not a list');
  await bad(drDoc(T, { purchase: [{ qty: -1 }] }), 'negative purchase qty');
  await bad(drDoc(T, { purchase: [{ details: 'x'.repeat(201) }] }), 'long details');
  await bad(drDoc(T, { times: { start: '25:00' } }), 'bad time');
  await bad(drDoc(T, { times: { lunch: '12:00' } }), 'unknown time');
  await bad(drDoc(T, { qty: {} }), 'stock numbers on a daily report');
  eq((await edpW(a, 'e1', drDoc(T, { rows: [{ ch: '', job: '', party: '', fab: null, fus: '', prn: 0 }], times: { start: '', heat: null } }))).status, 200, 'empty boxes are fine');
  eq((await edpW(a, 'e1', drDoc(T, { rows: Array.from({ length: 100 }, (_, i) => ({ ch: 'DC-' + i, fresh: i })) }))).status, 200, '100 rows are fine');
});

await test('edp: a user with only the EDP right gets no stock data and can save only EDP', async () => {
  const a = await withEdp();
  a.seed('roles', 'edpmix', { name: 'EDP and stock', rights: { edp: 'vae', in: 'va', overview: 'v' } });
  a.seed('ops', 'e5', { name: 'Edp Five', role: 'edpmix' });
  eq((await a.write([{ col: 'txns', id: 't9', data: txn('in', 'CH-9', [line('p1', 'M', 3)]) }])).status, 200);
  eq((await edpW(a, 'e1', mcDoc())).status, 200, 'EDP save still works');
  const s = await a.call('GET', 'sync?since=0', null, 'e1'), cols = new Set(s.body.docs.map(d => d[0]));
  ok(cols.has('edp') && cols.has('settings'), 'gets EDP reports and settings');
  ok(!cols.has('products') && !cols.has('txns'), 'no products, no challans');
  eq((await a.call('GET', 'doc/txns/t9', null, 'e1')).status, 403, 'cannot open a challan');
  eq((await a.write([{ col: 'storemv', id: 'm1', data: { item: 'x', qty: 1, date: T } }], 'e1')).status, 403, 'cannot write store moves');
  eq((await a.write([{ col: 'products', id: 'p7', data: prod('T700') }], 'e1')).status, 403, 'cannot write products');
  const s5 = await a.call('GET', 'sync?since=0', null, 'e5'), c5 = new Set(s5.body.docs.map(d => d[0]));
  ok(c5.has('products') && c5.has('txns') && c5.has('edp'), 'a user with EDP and stock rights gets both');
});
done();
