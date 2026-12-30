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
  // F11-006: after a wrong PIN the name waits (1 s, 2 s, 4 s ...): the test moves the name's last try 60 s back before each try.
  const wait = () => a.DB.raw.prepare("UPDATE fails SET t = t - 60000 WHERE k LIKE 'a:%'").run();
  for (let i = 0; i < 3; i++) { if (i) wait(); eq((await a.call('POST', 'login', { name: 'pin user', pin: '0000' }, 'none')).status, 401); }
  wait(); eq((await a.call('POST', 'login', { name: 'pin user', pin: '4321' }, 'none')).status, 200);
  for (let i = 0; i < 4; i++) { if (i) wait(); eq((await a.call('POST', 'login', { name: 'pin user', pin: '0000' }, 'none')).status, 401); }
  wait(); eq((await a.call('POST', 'login', { name: 'pin user', pin: '4321' }, 'none')).status, 200);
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
  // owner rule (R170 / R222): a price this user sends is not accepted, the saved one stays
  const r2 = await a.write([{ col: 'products', id: 'p2', data: { ...g.body.data, sale: { M: 0, L: 600 }, mrp: { M: 0, L: 0 } } }], 'pk');
  eq(r2.status, 200); eq(a.doc('products', 'p2').sale, { M: 500, L: 520 }); eq(a.doc('products', 'p2').mrp, { M: 999, L: 999 });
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
// EON-F14-002: a save of a report that exists sends the base it read (the app does this); a save with no base is a new day.
const edpW = (a, who, d, x = []) => { const id = d.kind + '-' + d.date, r = a.DB.raw.prepare("SELECT at FROM docs WHERE col='edp' AND id=? AND deleted=0").get(id); return a.write([{ col: 'edp', id, data: d, ...(r ? { base: r.at } : {}) }, ...x], who); };

await test('edp: a user with the EDP right saves and reads both forms', async () => {
  const a = await withEdp();
  let r = await edpW(a, 'e1', mcDoc()); eq(r.status, 200, 'morning check saved');
  eq(r.body.saved[0][2].by, 'op:e1', 'who saved comes from the sign-in');
  r = await edpW(a, 'e1', drDoc()); eq(r.status, 200, 'daily report saved');
  const s = await a.call('GET', 'sync?since=0', null, 'e1');
  eq(s.body.docs.filter(d => d[0] === 'edp').map(d => d[1]).sort(), ['dr-' + T, 'mc-' + T], 'both come in sync');
  const g = await a.call('GET', 'doc/edp/dr-' + T, null, 'e1');
  eq(g.body.data.rows[0].party, 'Test Party'); eq(g.body.data.times.heat, '10:20');
  const before = JSON.stringify(a.doc('edp', 'mc-' + T));
  r = await edpW(a, 'e1', mcDoc(T, { ticks: ['c1'] })); eq(r.status, 403, 'a saved morning check is view-only, even with the edit right');
  eq(JSON.stringify(a.doc('edp', 'mc-' + T)), before, 'stored unchanged');
  r = await edpW(a, 'e1', drDoc(T, { notes: 'edited' })); eq(r.status, 200, 'a daily report can still be edited with the edit right');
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
  eq((await edpW(a, 'e1', mcDoc(T, { notes: 'changed' }))).status, 403, 'edit right cannot change a saved morning check');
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
  eq((await a.write([att(3)], 'admin')).status, 400, 'a photo the report does not list');
  eq((await edpW(a, 'admin', mcDoc(T, { photos: [1, 2, 3, 4, 5, 6, 7] }))).status, 400, 'seven photos');
  eq((await a.write([{ col: 'att', id: 'edp-mc-' + T + '-7', data: { img: PNG, at: 1 } }], 'e1')).status, 403, 'photo place 7 is not an EDP photo');
  eq((await edpW(a, 'admin', mcDoc(T, { photos: [3] }), [att(3, 'data:image/svg+xml;base64,AAAA')])).status, 400, 'not a picture');
  eq((await edpW(a, 'admin', mcDoc(T, { photos: [3] }), [att(3, 'data:image/png;base64,' + 'A'.repeat(700001))])).status, 400, 'too big');
  eq((await edpW(a, 'admin', mcDoc(T, { photos: [2] }))).status, 200, 'photo 1 taken off (by the admin, who may correct a saved check)');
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
  eq((await edpW(a, 'e1', drDoc(T, { rows: Array.from({ length: 100 }, (_, i) => ({ ch: 'DC-' + i, fresh: i, total: i })) }))).status, 200, '100 rows are fine');  // F14-008: each row now carries its total
});

await test('edp: a user with only the EDP right gets no stock data and can save only EDP', async () => {
  const a = await withEdp();
  a.seed('roles', 'edpmix', { name: 'EDP and stock', rights: { edp: 'vae', in: 'va', overview: 'v', catalog: 'v' } }); // F11-002: products need the catalog view right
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
/* ---------- team chat ---------- */
const PIC = 'data:image/jpeg;base64,/9j/4AAA' + 'A'.repeat(392); // made-up picture that starts with the JPEG signature (CT2)
async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', in: 'va', chat: '' } });
  a.seed('roles', 'edponly', { name: 'EDP Only', rights: { edp: 'vae' } });
  a.seed('roles', 'edpmute', { name: 'EDP No Chat', rights: { edp: 'vae', chat: '' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'viewer' });
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'nochat' });
  a.seed('ops', 'ue', { name: 'Esha Test', role: 'edponly' });
  a.seed('ops', 'uf', { name: 'Farid Test', role: 'edpmute' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  a.seed('ops', 'uz', { name: 'Gone Test', role: 'staff', active: false });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  // the poll answer is a list of events: sorted here into chats (and 'gone' notes) and messages
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body, ev = b.ev || [];
    return { ...b, chats: ev.filter(e => e.k === 'chat' || e.k === 'gone').map(e => e.k === 'gone' ? { id: e.c, gone: true } : e.chat), msgs: ev.filter(e => e.k === 'msg').map(e => e.m) }; };
  return { ...a, P, G, open, say, poll };
}
await test('chat: two people, one chat per pair, messages arrive', async () => {
  const a = await chatApp();
  const c1 = await a.open('ua', 'ub'), c2 = await a.open('ub', 'ua');
  ok(/^[A-Za-z0-9_-]{20}$/.test(c1), 'a random chat id');
  eq(c2, c1, 'the same chat from both sides');
  eq((await a.P('open', { to: 'ua' }, 'ua')).status, 400, 'no chat with yourself');
  eq((await a.P('open', { to: 'uz' }, 'ua')).status, 400, 'no chat with a paused user');
  eq((await a.P('open', { to: 'ud' }, 'ua')).status, 400, 'no chat with a user without the chat right');
  eq((await a.P('open', { to: 'nobody' }, 'ua')).status, 400, 'no chat with an unknown user');
  const m = await a.say(c1, 'ua', '  Hello <b>there</b>\r\nline two  ');
  eq(m.t, 'Hello <b>there</b>\nline two', 'text kept as typed (the app escapes it), trimmed');
  eq(m.u, 'ua');
  const pb = await a.poll('ub');
  eq(pb.chats.length, 1); eq(pb.chats[0].unread, 1, 'one unread for the other person'); eq(pb.chats[0].last.t, 'Hello <b>there</b>\nline two');
  eq(pb.chats[0].members.map(x => x.name).sort(), ['Asha Test', 'Bala Test']);
  const pa = await a.poll('ua'); eq(pa.chats[0].unread, 0, 'own message is not unread');
  const h = await a.G('msgs?c=' + c1, 'ub'); eq(h.status, 200); eq(h.body.msgs.map(x => x.t), ['Hello <b>there</b>\nline two']);
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_rooms').get().n, 1, 'one chat row');
});
await test('chat: only members can see, read, post or fetch a photo', async () => {
  const a = await chatApp();
  const c = await a.open('ua', 'ub');
  const m = await a.say(c, 'ua', 'private words', { img: PIC });
  eq(m.img, 1);
  eq((await a.G('img/' + m.id, 'ub')).body.img, PIC, 'a member gets the photo');
  for (const who of ['uc', 'ux', 'admin']) { // another user, an admin, the super admin
    eq((await a.poll(who)).chats.length, 0, who + ': not in the list');
    eq((await a.G('msgs?c=' + c, who)).status, 404, who + ': cannot read');
    eq((await a.P('send', { c, text: 'let me in' }, who)).status, who === 'uc' ? 403 : 404, who + ': cannot post (a view-only user is refused for its role)');
    eq((await a.G('img/' + m.id, who)).status, 404, who + ': cannot fetch the photo');
    eq((await a.P('read', { c, id: m.id }, who)).status, 404, who + ': cannot mark read');
    eq((await a.P('del', { id: m.id }, who)).status, who === 'uc' ? 403 : 404, who + ': cannot delete');
    eq((await a.P('edit', { c, name: 'Mine now' }, who)).status, who === 'uc' ? 403 : 404, who + ': cannot change');
    eq((await a.P('leave', { c }, who)).status, 404, who + ': cannot leave');
    eq((await a.poll(who, 0, c)).msgs.length, 0, who + ': no messages through the poll');
  }
  eq((await a.G('msgs?c=AAAAAAAAAAAAAAAAAAAA', 'ua')).status, 404, 'a chat that does not exist gives the same answer');
  eq((await a.G('msgs?c=' + encodeURIComponent("x' OR 1=1 --"), 'ua')).status, 404, 'a bad id');
  // chat photos are not in the app's general photo store, the sync or the admin photo backup
  eq((await a.call('GET', 'doc/att/' + m.id, null, 'ux')).body.exists, false);
  ok(!JSON.stringify((await a.call('GET', 'sync?since=0', null, 'admin')).body).includes('private words'), 'not in the sync');
  eq((await a.call('GET', 'att', null, 'admin')).body.docs.length, 0, 'not in the photo backup');
  const far = await a.mod.onRequest({ request: new Request('http://localhost/api/chat/send', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://other.example', 'x-dev-user': 'ua' }, body: JSON.stringify({ c, text: 'x' }) }), env: a.env, waitUntil() {} });
  eq(far.status, 403, 'another site cannot post');
});
await test('chat: groups, who may change them, leaving', async () => {
  const a = await chatApp();
  eq((await a.P('group', { name: '', members: ['ub'] }, 'ua')).status, 400, 'a name is needed');
  eq((await a.P('group', { name: 'Team', members: [] }, 'ua')).status, 400, 'members are needed');
  eq((await a.P('group', { name: 'Team', members: ['ud'] }, 'ua')).status, 400, 'members must be on chat');
  eq((await a.P('group', { name: 'Bad <b>', members: ['ub'] }, 'ua')).status, 400, 'no < or > in the name');
  const g = (await a.P('group', { name: ' Packing  Team ', members: ['ub', 'ub', 'ua'] }, 'ua')).body.c;
  let pb = await a.poll('ub'); eq(pb.chats[0].name, 'Packing Team'); eq(pb.chats[0].by, 'ua'); eq(pb.chats[0].members.map(x => x.id), ['ua', 'ub']);
  await a.say(g, 'ua', 'first');
  eq((await a.P('edit', { c: g, name: 'Renamed' }, 'ub')).status, 403, 'a member cannot rename');
  eq((await a.P('edit', { c: g, add: ['uc'] }, 'ub')).status, 403, 'a member cannot add');
  eq((await a.P('edit', { c: g, remove: ['ua'] }, 'ub')).status, 403, 'a member cannot remove');
  eq((await a.P('edit', { c: g, add: ['ux'] }, 'ux')).status, 404, 'an admin outside the group cannot add themselves');
  eq((await a.P('edit', { c: g, name: 'Night Shift', add: ['uc', 'ux'], hist: true }, 'ua')).status, 200, 'the creator renames and adds'); // hist: "Show them the earlier messages" ticked (not ticked: tests/chat-h.test.mjs)
  eq((await a.P('edit', { c: g, add: ['ud'] }, 'ua')).status, 400, 'cannot add a user without chat');
  const pc = await a.poll('uc'); eq(pc.chats[0].name, 'Night Shift'); eq(pc.chats[0].unread, 0, 'older messages are not unread for a new member');
  eq((await a.G('msgs?c=' + g, 'uc')).body.msgs.length, 1, 'a new member can read the group');
  eq((await a.P('edit', { c: g, name: 'By Admin' }, 'ux')).status, 200, 'an admin who is a member may change the group');
  const v = (await a.poll('uc')).v;
  eq((await a.P('edit', { c: g, remove: ['uc'] }, 'ua')).status, 200, 'the creator removes a member');
  const gone = await a.poll('uc', v); eq(gone.chats, [{ id: g, gone: true }], 'the removed user is told once, with nothing else');
  await a.say(g, 'ua', 'after removal');
  eq((await a.poll('uc', gone.v)).chats.length, 0, 'and hears nothing more');
  eq((await a.G('msgs?c=' + g, 'uc')).status, 404, 'a removed member cannot read');
  eq((await a.P('send', { c: g, text: 'still here?' }, 'uc')).status, 403, 'a removed member (a view-only user here) cannot post');
  eq((await a.poll('uc')).chats.length, 0, 'a fresh list does not show it');
  eq((await a.P('edit', { c: g, remove: ['ua'] }, 'ua')).status, 400, 'use Leave for yourself');
  eq((await a.P('leave', { c: g }, 'ua')).status, 200, 'the creator leaves');
  pb = await a.poll('ub'); eq(pb.chats[0].by, 'ub', 'the longest-standing member looks after the group'); eq(pb.chats[0].members.filter(x => !x.gone).map(x => x.id), ['ub', 'ux']);
  eq(pb.chats[0].members.filter(x => x.gone), [{ id: 'ua', name: 'Asha Test', gone: 1 }, { id: 'uc', name: 'Chitra Test', gone: 1 }], 'those who left: the name only (their old messages keep it)');
  eq((await a.P('edit', { c: g, name: 'Mine' }, 'ub')).status, 200);
  const d = await a.open('ua', 'ub');
  eq((await a.P('leave', { c: d }, 'ua')).status, 400, 'a two-person chat cannot be left');
  eq((await a.P('edit', { c: d, name: 'x' }, 'ua')).status, 400, 'or renamed');
});
await test('chat: unread counts, read marker, incremental fetch', async () => {
  const a = await chatApp();
  const c = await a.open('ua', 'ub');
  const m1 = await a.say(c, 'ua', 'one'), m2 = await a.say(c, 'ua', 'two');
  let pb = await a.poll('ub', 0, c); eq(pb.chats[0].unread, 2); eq(pb.msgs.map(x => x.t), ['one', 'two']); eq(pb.c, c);
  const same = await a.poll('ub', pb.v, c); eq(same.chats.length, 0, 'nothing new: empty answer'); eq(same.msgs.length, 0); eq(same.v, pb.v);
  const m3 = await a.say(c, 'ua', 'three');
  const inc = await a.poll('ub', pb.v, c); eq(inc.msgs.map(x => x.t), ['three'], 'only what came after'); eq(inc.chats[0].unread, 3);
  eq((await a.poll('ub', pb.v)).msgs.length, 0, 'messages only for the chat that is open');
  eq((await a.P('read', { c, id: m2.id }, 'ub')).body.seen, m2.id);
  pb = await a.poll('ub'); eq(pb.chats[0].unread, 1, 'one left after reading two'); eq(pb.chats[0].seen, m2.id);
  const pa = await a.poll('ua', inc.v); eq(pa.chats[0].members.find(x => x.id === 'ub').seen, m2.id, 'the sender sees how far the other has read');
  eq((await a.P('read', { c, id: m1.id }, 'ub')).body.seen, m2.id, 'the marker never goes back');
  eq((await a.P('read', { c, id: 999999 }, 'ub')).body.seen, m3.id, 'and never beyond the newest message');
  eq((await a.poll('ub')).chats[0].unread, 0);
  // another chat's changes do not leak into this user's answers
  const o = await a.open('ub', 'uc'); await a.say(o, 'ub', 'elsewhere');
  const pa2 = await a.poll('ua', pa.v); ok(pa2.v > pa.v, 'the number moves on'); eq(pa2.chats.filter(x => x.id === o).length, 0, 'but nothing of the other chat is sent');
  // paging
  for (let i = 0; i < 45; i++) a.DB.raw.prepare("INSERT INTO chat_msgs (chat, uid, at, body, ver) VALUES (?, 'ua', ?, ?, 1)").run(c, Date.now() - 500000, 'old ' + i);
  const p1 = await a.G('msgs?c=' + c, 'ub'); eq(p1.body.msgs.length, 40); eq(p1.body.more, true);
  const p2 = await a.G('msgs?c=' + c + '&before=' + p1.body.msgs[0].id, 'ub'); eq(p2.body.msgs.length, 8); eq(p2.body.more, false);
  ok(p2.body.msgs[7].id < p1.body.msgs[0].id, 'older page');
});
await test('chat: reply, delete own only, photo and text limits, repeat send', async () => {
  const a = await chatApp();
  const c = await a.open('ua', 'ub'), o = await a.open('ub', 'uc');
  const m1 = await a.say(c, 'ua', 'question', { img: PIC }), far = await a.say(o, 'ub', 'other chat');
  const r = await a.say(c, 'ub', 'answer', { re: m1.id });
  eq(r.re, { id: m1.id, u: 'ua', kind: 'text', t: 'question', img: 1, del: 0 }, 'the quote');
  eq((await a.P('send', { c, text: 'x', re: far.id }, 'ua')).status, 400, 'cannot quote a message of another chat');
  eq((await a.P('del', { id: m1.id }, 'ub')).status, 403, 'not someone else\'s message');
  const v = (await a.poll('ub')).v;
  eq((await a.P('del', { id: m1.id }, 'ua')).status, 200, 'own message');
  const pb = await a.poll('ub', v, c); eq(pb.msgs.find(x => x.id === m1.id), { id: m1.id, c, u: 'ua', at: m1.at, kind: 'text', t: '', img: 0, del: 1, meta: null, re: null }, 'the others get the deleted mark, no text');
  eq((await a.G('img/' + m1.id, 'ua')).status, 404, 'its photo is gone');
  eq(a.DB.raw.prepare('SELECT body FROM chat_msgs WHERE id=?').get(m1.id).body, null, 'the text is removed from the database');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_imgs').get().n, 0, 'and the photo');
  eq((await a.G('msgs?c=' + c, 'ub')).body.msgs.find(x => x.id === r.id).re.del, 1, 'the quote shows it as deleted');
  eq((await a.P('send', { c, text: '   ' }, 'ua')).status, 400, 'an empty message');
  eq((await a.P('send', { c, text: 'x'.repeat(4001) }, 'ua')).status, 400, 'too long');
  eq((await a.P('send', { c, text: 'x'.repeat(4000) }, 'ua')).status, 200, 'just fits');
  eq((await a.P('send', { c, img: 'data:image/svg+xml;base64,AAAA' }, 'ua')).status, 400, 'not an SVG');
  eq((await a.P('send', { c, img: 'data:image/jpeg;base64,' + 'A'.repeat(700000) }, 'ua')).status, 400, 'photo too large');
  eq((await a.P('send', { c, img: PIC }, 'ua')).status, 200, 'a photo without text');
  const s1 = await a.P('send', { c, text: 'once', cid: 'abcd1234efgh' }, 'ua'), s2 = await a.P('send', { c, text: 'once', cid: 'abcd1234efgh' }, 'ua');
  eq(s2.body.msg.id, s1.body.msg.id, 'the same send twice is one message');
  eq((await a.call('GET', 'chat/send', null, 'ua')).status, 404, 'send needs POST');
  eq((await a.P('send', { c, kind: 'nosuch', text: 'x' }, 'ua')).status, 400, 'an unknown kind of message');
  eq((await a.P('send', { c, kind: 'constructor', text: 'x' }, 'ua')).status, 400);
  eq((await a.G('poll', 'ua')).body.ev.every(e => ['chat', 'gone', 'msg', 'epres', 'emute'].includes(e.k)), true, 'the poll answer is a list of events');
});
await test('chat: sending is rate limited', async () => {
  const a = await chatApp();
  const c = await a.open('ua', 'ub');
  for (let i = 0; i < 30; i++) eq((await a.P('send', { c, text: 'm' + i }, 'ua')).status, 200, 'message ' + i);
  eq((await a.P('send', { c, text: 'one too many' }, 'ua')).status, 429);
  eq((await a.P('send', { c, text: 'someone else is fine' }, 'ub')).status, 200);
  a.DB.raw.prepare("UPDATE chat_msgs SET at = at - 61000 WHERE uid='ua'").run();
  eq((await a.P('send', { c, text: 'a minute later' }, 'ua')).status, 200);
});
await test('chat: the chat right (on by default, off when unticked, EDP-only user)', async () => {
  const a = await chatApp();
  for (const p of ['poll', 'people', 'msgs?c=AAAAAAAAAAAAAAAAAAAA', 'img/1']) eq((await a.G(p, 'ud')).status, 403, 'no chat right: GET ' + p);
  for (const p of ['send', 'read', 'del', 'open', 'group', 'edit', 'leave']) eq((await a.P(p, { to: 'ua' }, 'ud')).status, 403, 'no chat right: POST ' + p);
  eq((await a.G('poll', 'none')).status, 401, 'not signed in');
  eq((await a.G('poll', 'uz')).status, 401, 'a paused user');
  const ppl = (await a.G('people', 'ua')).body.people.map(x => x.id).sort();
  eq(ppl, ['ub', 'uc', 'ue', 'ux'], 'people: active users with chat, not me');
  // batch 2 bug 96: a view-only user (chat 'v') reads chat but cannot post; the write right is needed
  const c = await a.open('uc', 'ua'); eq((await a.P('send', { c, text: 'from a viewer' }, 'uc')).status, 403, 'view-only cannot send');
  // a user with only the EDP right, chat on by default: chat works, and nothing else opens
  const e = await a.open('ue', 'ua'); eq((await a.P('send', { c: e, text: 'from EDP' }, 'ue')).status, 200);
  eq((await a.poll('ua')).chats.length, 1, 'the view-only user could not open a chat (only the EDP user has one)');
  const s = await a.call('GET', 'sync?since=0', null, 'ue'), cols = new Set(s.body.docs.map(d => d[0]));
  ok(!cols.has('products') && !cols.has('txns'), 'still no stock data');
  ok(/\+eo/.test((await a.call('GET', 'me', null, 'ue')).body.lv), 'still an EDP-only user');
  eq((await a.write([{ col: 'products', id: 'p9', data: { code: 'T900', name: 'Test', sizes: ['M'] } }], 'ue')).status, 403, 'cannot write products');
  eq((await a.G('poll', 'uf')).status, 403, 'EDP-only with chat unticked: no chat');
  ok(/\+eo/.test((await a.call('GET', 'me', null, 'uf')).body.lv));
  // the admin switches chat off for a role: it stops at once
  a.seed('roles', 'staff', { name: 'Staff', rights: { dashboard: 'v', in: 'va', chat: '' } });
  eq((await a.G('poll', 'ua')).status, 403);
  eq((await a.G('poll', 'ux')).status, 200, 'an admin always has chat');
});
done();
