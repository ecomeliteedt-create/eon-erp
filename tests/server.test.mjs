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

await test('rights: old per-user "can edit" does not add Edit to a custom role', async () => {
  const a = await withRole();
  a.seed('roles', 'adder', { name: 'Adder', rights: { in: 'va', out: 'va' }, money: true });
  a.seed('ops', 'ad', { name: 'Adder One', role: 'adder', perms: { edit: true, cancel: true } });
  await a.write([{ col: 'txns', id: 'i1', data: txn('in', 'CH-1', [line('p1', 'M', 10)]) }]);
  const d = a.doc('txns', 'i1');
  const r = await a.write([{ col: 'txns', id: 'i1', data: { ...d, note: 'changed' } }], 'ad');
  eq(r.status, 403, JSON.stringify(r.body));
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
done();
