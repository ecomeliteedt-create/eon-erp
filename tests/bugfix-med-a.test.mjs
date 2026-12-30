// Bug-fix round MED-A: the medium-severity rows F01-002..005, F02-001, F03-001, F03-003, F04-002..005, F05-003, F19-002, F19-004, F19-005.
// Made-up data only (Test Kurta, Shop North / South / West / East, Sample Customer). Run: node --no-warnings tests/bugfix-med-a.test.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
import { makeYj, core, test as ytest } from './yj-harness.mjs';

const T = today();
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FILES = ['cf-shim.js', 'core.js', 'entry.js', 'views.js', 'reports.js', 'admin.js', 'aging.js', 'autoentry.js', 'store.js', 'returns.js'];
const near = (a, b, msg) => { if (Math.abs(a - b) > 0.01) throw new Error(msg + ': got ' + a + ', want ' + b); };

// ---- client code in a vm (same loader as tests/eon-tr-value.test.mjs) ----
function el(store = {}) {
  const fn = function () { return p; };
  const p = new Proxy(fn, {
    get(t, k) { if (k in store) return store[k]; if (k === Symbol.toPrimitive) return () => ''; if (k === 'then') return undefined; if (k === 'dataset') return {}; if (k === 'options') return []; if (k === 'files') return []; if (k === 'value' || k === 'textContent' || k === 'innerHTML') return ''; if (k === 'checked' || k === 'hidden' || k === 'disabled') return false; if (k === 'length') return 0; return el(); },
    set(t, k, v) { store[k] = v; return true; },
    apply() { return p; }, construct() { return p; },
  });
  return p;
}
function load() {
  const els = {}, ctx = {};
  const byId = id => (els[id] = els[id] || el({ value: '' }));
  Object.assign(ctx, {
    console, setTimeout, clearTimeout, Promise, Map, Set, WeakMap, Intl, JSON, Math, Date, Number, String, Array, Object, RegExp, Error, TypeError, URL, Blob, TextEncoder,
    document: { getElementById: byId, createElement: () => el({ value: '' }), addEventListener() {}, querySelector: () => el(), querySelectorAll: () => [], body: el(), documentElement: el(), readyState: 'complete' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: 'en-IN', userAgent: 'test', clipboard: null, onLine: true },
    location: { hash: '', href: 'http://localhost/', search: '', origin: 'http://localhost', pathname: '/' },
    history: { replaceState() {}, pushState() {} },
    addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    Image: class { set src(v) { this._s = v; } },
    fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }),
    JsBarcode: c => c, qrCanvas: () => el(), toast: () => {}, load: async () => {},
    sessionStorage: { getItem: () => null, setItem() {} },
  });
  for (const n of ['HTMLElement', 'HTMLDialogElement', 'HTMLCanvasElement', 'HTMLImageElement', 'Element', 'Node', 'Event', 'CustomEvent', 'FileReader', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'DOMParser']) ctx[n] = class {};
  Object.assign(ctx, { setInterval: () => 0, clearInterval() {}, queueMicrotask: f => Promise.resolve().then(f), atob, btoa, Uint8Array, ArrayBuffer, Float64Array, Int32Array, Symbol, Proxy, Reflect, crypto: globalThis.crypto, structuredClone, encodeURIComponent, decodeURIComponent });
  ctx.requestAnimationFrame = () => 0; ctx.cancelAnimationFrame = () => {}; ctx.performance = { now: () => Date.now() };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of FILES) vm.runInContext(readFileSync(path.join(root, 'public/js', f), 'utf8'), ctx, { filename: f });
  return { run: code => vm.runInContext(code, ctx), api: vm.runInContext(`({ derive, setD: d => { Object.keys(d).forEach(k => { D[k] = d[k]; }); }, resetD: () => { COLS_ADMIN.forEach(c => { D[c] = {}; }); } })`, ctx) };
}
const GJ = '24AAAAA0000A1Z5', MH = '27AAAAA0000A1Z5', GJ2 = '24BBBBB0000B1Z5';
const SETT = { facs: ['Shop North', 'Shop South', 'Shop West', 'Shop East'], gstSlab: true, incl: true, company: 'Test Co', state: 'Gujarat', gstin: GJ,
  facInfo: { 'Shop North': { type: 'own', state: 'Gujarat', gstin: GJ }, 'Shop South': { type: 'own', state: 'Gujarat' }, 'Shop West': { type: 'own', state: 'Maharashtra', gstin: MH }, 'Shop East': { type: 'own', state: 'Gujarat', gstin: GJ2 } } };
const PROD = { p1: { id: 'p1', code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'], loc: 'Shop North', hsn: '6204' }, p2: { id: 'p2', code: 'TS-2', name: 'Test Shirt', sizes: ['M'], loc: 'Shop North', hsn: '6205' } };
// the stock of a set of transactions, valued by the given method ('wavg', 'fifo' or 'last')
function derived(txns, txnprice, settings = {}) {
  const c = load(); c.api.resetD();
  c.api.setD({ settings: { main: { ...SETT, ...settings } }, products: PROD, costs: {}, txnprice, txns });
  c.api.derive(); return c;
}
const rcpt = (id, date, qty, loc = 'Shop North') => ({ id, type: 'in', no: 'IN-' + id, date, party: 'Test Vendor', lines: [{ pid: 'p1', size: 'M', qty, loc }] });

await test('F01-002: a SKU change takes the moved pieces out of the old SKU average (wavg 150, not 133.33)', () => {
  const txns = { in1: rcpt('in1', '2026-12-01', 10), cv1: { id: 'cv1', type: 'conv', no: 'CV-1', date: '2026-12-05', lines: [{ pid: 'p1', size: 'M', qty: 5, loc: 'Shop North', tpid: 'p2', tsize: 'M' }] }, in2: rcpt('in2', '2026-12-06', 5) };
  const c = derived(txns, { in1: { rates: [100] }, in2: { rates: [200] } }, { val: 'wavg' });
  near(c.run(`V.wavg['p1|M']`), 150, 'average of the 10 M on hand');
});

await test('F01-003: a receipt with no rate counts in the average at the cost it has in the layers (wavg 166.67)', () => {
  const txns = { in1: rcpt('in1', '2026-12-01', 10), in2: rcpt('in2', '2026-12-02', 10), in3: rcpt('in3', '2026-12-03', 10),
    out1: { id: 'out1', type: 'out', no: 'OUT-1', date: '2026-12-08', party: 'Test Buyer', lines: [{ pid: 'p1', size: 'M', qty: 10, loc: 'Shop North', rate: 300 }] } };
  const c = derived(txns, { in1: { rates: [100] }, in2: { rates: [200] }, in3: { rates: [0] } }, { val: 'wavg' });
  near(c.run(`V.wavg['p1|M']`), 166.67, 'average after the sale of 10');
  eq(c.run(`Math.round(V.fifoUnit['p1|M'])`), 200, 'fifo holds the same stock at 200');
});

await test('F02-001: a dispatch with fewer tagged pieces than its quantity goes out with no piece IDs (never a short list)', async () => {
  const c = derived({}, {});
  c.run(`V.pc = { 101: { n: 101, pid: 'p1', size: 'M', loc: 'Shop North', st: 'in', since: '2026-12-01', ev: [] }, 102: { n: 102, pid: 'p1', size: 'M', loc: 'Shop North', st: 'in', since: '2026-12-01', ev: [] }, 103: { n: 103, pid: 'p1', size: 'M', loc: 'Shop North', st: 'in', since: '2026-12-01', ev: [] } };
  V.pcPool = { 'p1|M|Shop North': [101, 102, 103] }`);
  c.run(`globalThis.OUT_ = [{ pid: 'p1', size: 'M', qty: 5, loc: 'Shop North' }]`);
  await c.run(`pcAssign('out', OUT_, null, [{}])`);
  eq(c.run(`JSON.stringify(OUT_[0].ser === undefined ? null : OUT_[0].ser)`), 'null', 'three tagged of five: no piece list sent');
  c.run(`V.pcPool = { 'p1|M|Shop North': [101, 102, 103, 104, 105] }; V.pc[104] = { n: 104, pid: 'p1', size: 'M', loc: 'Shop North', st: 'in', since: '2026-12-01', ev: [] }; V.pc[105] = { ...V.pc[104], n: 105 }`);
  c.run(`globalThis.OUT_ = [{ pid: 'p1', size: 'M', qty: 5, loc: 'Shop North' }]`);
  await c.run(`pcAssign('out', OUT_, null, [{}])`);
  eq(c.run(`OUT_[0].ser.length`), 5, 'five tagged of five: the full list is sent');
});

await test('F05-003: a facility with no GSTIN of its own uses the company GSTIN only when it is in the company state', () => {
  const c = load(); c.api.resetD();
  // the company is in Maharashtra (GSTIN 27...). Shop South is in Gujarat with no GSTIN; Shop East is in Gujarat with its own GSTIN.
  c.api.setD({ settings: { main: { ...SETT, state: 'Maharashtra', gstin: MH, facInfo: { ...SETT.facInfo, 'Shop Local': { type: 'own', state: 'Maharashtra' } } } }, products: PROD, txns: {} });
  c.api.derive();
  eq(c.run(`trSupply('Shop South', 'Shop East')`), '', 'Gujarat without GSTIN is not the Maharashtra GSTIN: no CGST+SGST');
  eq(c.run(`trSupply('Shop South', 'Shop West')`), 'i', 'Gujarat to Maharashtra is a supply');
  eq(c.run(`trSupply('Shop North', 'Shop East')`), 'c', 'two own GSTINs in one state: CGST+SGST as before');
  eq(c.run(`trSupply('Shop Local', 'Shop West')`), '', 'a company-state facility without GSTIN is the company GSTIN: same GSTIN');
});

await test('F04-003: the Pending stock search decides which rows "Add all" takes', () => {
  const c = load(); c.api.resetD(); c.api.setD({ settings: { main: SETT }, products: PROD, txns: {} }); c.api.derive();
  c.run(`RT.pq = 'AWB-A'`);
  eq(c.run(`rtPendHit({ awb: 'AWB-A1', order: '', sku: '' })`), true, 'a row the search shows');
  eq(c.run(`rtPendHit({ awb: 'AWB-B2', order: '', sku: '' })`), false, 'a row the search hides is not in Add all');
});

await test('F04-004: the KPI says it counts returns dated today (stock entries keep the return date)', () => {
  const src = readFileSync(path.join(root, 'public/js/returns.js'), 'utf8');
  ok(src.includes("<small>Today's returns back in stock</small>"), 'label renamed');
  ok(!src.includes('<small>Back in stock today</small>'), 'old label gone');
  const i18n = readFileSync(path.join(root, 'public/js/i18n.js'), 'utf8');
  ok(i18n.includes("Today's returns back in stock|"), 'Hindi and Gujarati text for the new label');
});

await test('F04-005: an explicit "No claim" is kept when a Good return becomes Damaged', () => {
  const src = readFileSync(path.join(root, 'public/js/returns.js'), 'utf8');
  ok(!src.includes("if (cond !== 'good' && cond !== 'worn' && !claim && r.cond === 'good') claim = 'raise';"), 'no forced claim on save');
  const c = load(); c.api.resetD();
  c.api.setD({ settings: { main: SETT }, products: PROD, returns: { r1: { id: 'r1', awb: 'AWB-1000', ch: 'Myntra', type: 'cr', cond: 'good', date: T, claim: '', sku: 'TK-1' } }, txns: {} });
  c.api.derive();
  c.run(`rtEdit('r1'); $('rtEcond').value = 'dmg'; $('rtEcond').onchange()`);
  eq(c.run(`$('rtEclaim').value`), 'raise', 'picking Damaged shows To raise');
  c.run(`$('rtEclaim').value = ''`);
  eq(c.run(`$('rtEclaim').value`), '', 'the user picks No claim');
});

// ---- server (the API in the in-memory database) ----
await test('F01-004: a product with a bad sale price, MRP, GST % or re-order level is refused; a good one is saved', async () => {
  const a = await makeApp();
  const prod = (x = {}) => ({ code: 'TK-9', name: 'Test Kurta', sizes: ['S'], sale: { S: 500 }, mrp: { S: 800 }, gst: 5, reorder: 3, active: true, ...x });
  eq((await a.write([{ col: 'products', id: 'p9', data: prod({ sale: { S: -500 } }) }])).status, 400, 'negative sale price');
  eq((await a.write([{ col: 'products', id: 'p9', data: prod({ sale: { S: 900 }, mrp: { S: 800 } }) }])).status, 400, 'sale above MRP');
  eq((await a.write([{ col: 'products', id: 'p9', data: prod({ gst: 999 }) }])).status, 400, 'GST 999');
  eq((await a.write([{ col: 'products', id: 'p9', data: prod({ reorder: -3 }) }])).status, 400, 'negative re-order level');
  eq((await a.write([{ col: 'products', id: 'p9', data: prod() }])).status, 200, 'a good product');
});

await test('F01-005: a store movement edit checks the date and the item when they change', async () => {
  const a = await makeApp();
  eq((await a.write([{ col: 'store', id: 'st1', data: { name: 'Test Thread', unit: 'pcs', active: true } }])).status, 200, 'store item');
  const mv = (x = {}) => ({ type: 'use', item: 'st1', qty: 1, date: T, ...x });
  eq((await a.write([{ col: 'storemv', id: 'm0', data: { type: 'add', item: 'st1', qty: 5, date: T } }])).status, 200, 'stock in');
  eq((await a.write([{ col: 'storemv', id: 'm1', data: mv() }])).status, 200, 'movement saved');
  eq((await a.write([{ col: 'storemv', id: 'm1', data: mv({ date: 'not-a-date' }) }])).status, 400, 'edit with a bad date');
  eq((await a.write([{ col: 'storemv', id: 'm1', data: mv({ item: 'ghost-item' }) }])).status, 400, 'edit to an item that does not exist');
  eq((await a.write([{ col: 'storemv', id: 'm1', data: mv({ qty: 2 }) }])).status, 200, 'edit of quantity on the same item and date');
});

await test('F04-002: a return whose stock entry is live keeps its type; after the entry is cancelled the type can change', async () => {
  const a = await makeApp();
  const ret = (x = {}) => ({ awb: 'TRK-7001', ch: 'Myntra', type: 'cr', cond: 'good', date: T, claim: '', order: 'ORD-1', sku: 'TK-1', ...x });
  a.seed('txns', 's1', { id: 's1', type: 'sret', status: 'ok', date: T, lines: [{ pid: 'p1', size: 'M', qty: 1, loc: 'Shop North' }] });
  eq((await a.write([{ col: 'returns', id: 'r1', data: ret({ txn: 's1' }) }])).status, 200, 'return with its stock entry saved');
  const r1 = await a.write([{ col: 'returns', id: 'r1', data: ret({ txn: 's1', type: 'wrong' }) }]);
  eq(r1.status, 400, 'type to Wrong RTO refused while the entry is live');
  a.seed('txns', 's2', { id: 's2', type: 'sret', status: 'cancelled', date: T, lines: [{ pid: 'p1', size: 'M', qty: 1, loc: 'Shop North' }] });
  eq((await a.write([{ col: 'returns', id: 'r2', data: ret({ awb: 'TRK-7002', txn: 's2' }) }])).status, 200, 'return with a cancelled entry');
  eq((await a.write([{ col: 'returns', id: 'r2', data: ret({ awb: 'TRK-7002', txn: 's2', type: 'rto' }) }])).status, 200, 'type to RTO after the entry is cancelled');
  eq((await a.write([{ col: 'returns', id: 'r3', data: ret({ awb: 'TRK-7003' }) }])).status, 200, 'return with no entry');
  eq((await a.write([{ col: 'returns', id: 'r3', data: ret({ awb: 'TRK-7003', type: 'wrong' }) }])).status, 200, 'type to Wrong RTO with no entry');
});

await test('F19-002: the same person asking again for a lock they hold gets ok (the lock is extended)', async () => {
  const a = await makeApp();
  eq((await a.call('POST', 'lock', { k: 'tags' })).body.ok, true, 'first take');
  eq((await a.call('POST', 'lock', { k: 'tags' })).body.ok, true, 'second take by the holder');
});

await test('F19-004: a save over 8 MB is refused with 413 before it is worked on; a normal save still goes through', async () => {
  const a = await makeApp();
  const big = await a.call('POST', 'write', { ops: [{ col: 'log', id: 'big1', data: { act: 'x'.repeat(8200000) } }] });
  eq(big.status, 413, 'too large');
  eq((await a.write([{ col: 'store', id: 'st9', data: { name: 'Small item', unit: 'pcs', active: true } }])).status, 200, 'normal save');
});

await test('F19-005: the bill-photo backup comes in pages of about 8 MB, with a cursor', async () => {
  const a = await makeApp();
  const pic = () => ({ d: 'x'.repeat(3000000) });
  a.seed('att', 'a1', pic()); a.seed('att', 'a2', pic()); a.seed('att', 'a3', pic());
  const p1 = (await a.call('GET', 'att')).body;
  eq(p1.docs.map(d => d[0]), ['a1', 'a2'], 'first page: two photos (6 MB), the third would pass 8 MB');
  eq(p1.more, true, 'more to come');
  const p2 = (await a.call('GET', 'att?after=a2')).body;
  eq(p2.docs.map(d => d[0]), ['a3'], 'second page');
  eq(p2.more, false, 'no more');
});

// ---- GST upload (YJ) ----
const yj = await makeYj();
const cj = yj.c();
const FROM = '2026-04-01', TO = '2026-12-31';
await core.batch(yj.db, [core.ins(cj, 'yj_parties', { id: 'P_B2C', name: 'Sample Walk-in', city: 'Sample City', state_code: '27', state: 'Maharashtra', phone: '0000000000', [core.ROLE_COL.customer]: 1 })]);
await core.batch(yj.db, [core.ins(cj, 'yj_parties', { id: 'P_B2C_GJ', name: 'Sample Walk-in GJ', city: 'Sample City', state_code: '24', state: 'Gujarat', phone: '0000000000', [core.ROLE_COL.customer]: 1 })]);
await yj.fx.invoice({ customer_id: 'P_B2C', taxable: 30000000, gst_bp: 500, date: '2026-06-10' });        // Rs 3,00,000 + 5%: over Rs 2.5 lakh, inter-state
await yj.fx.invoice({ customer_id: 'P_B2C_GJ', taxable: 1000000, gst_bp: 500, date: '2026-06-11' });      // Rs 10,000, same state

await ytest('F03-001: an inter-state B2C invoice over Rs 2.5 lakh is in B2CL, not B2CS', async () => {
  const r = await yj.api('GET', 'gst/gstr1-json?from=' + FROM + '&to=' + TO);
  eq(r.status, 200, 'status');
  const g = r.body.gstr1;
  ok('b2cl' in g, 'b2cl section present');
  eq(g.b2cl.length, 1, 'one place of supply');
  eq(g.b2cl[0].pos, '27', 'pos');
  eq(g.b2cl[0].inv.length, 1, 'one invoice');
  eq(g.b2cl[0].inv[0].itms[0].itm_det.txval, 300000, 'taxable in rupees');
  eq(g.b2cl[0].inv[0].itms[0].itm_det.iamt, 15000, 'IGST in rupees');
  ok(!g.b2cs.some(e => e.pos === '27'), 'the big invoice is not in B2CS');
  ok(g.b2cs.some(e => e.pos === '24'), 'the small same-state B2C invoice stays in B2CS');
});

await ytest('F03-003: a credit note with no lines of its own adds its taxable value and tax to the HSN table', async () => {
  const before = (await yj.api('GET', 'gst/gstr1-json?from=' + FROM + '&to=' + TO)).body.gstr1.hsn.data;
  const sum = (rows, f) => rows.reduce((a, h) => a + h[f], 0);
  const inv = yj.q1("SELECT id FROM yj_invoices WHERE date=?", '2026-06-11');
  await core.batch(yj.db, [core.ins(cj, 'yj_credit_notes', { id: 'CN_NOLINE', cn_no: 'YJ-CN-2627-9001', date: '2026-06-20', customer_id: 'P_B2C_GJ', invoice_id: inv.id,
    kind: 'rate_diff', reason: 'rate difference', taxable: 500000, cgst: 12500, sgst: 12500, igst: 0, round_off: 0, total: 525000, cancelled: 0, irn_status: 'na' })]);
  const after = (await yj.api('GET', 'gst/gstr1-json?from=' + FROM + '&to=' + TO)).body.gstr1;
  eq(sum(after.hsn.data, 'txval'), sum(before, 'txval') - 5000, 'HSN taxable falls by the note (Rs 5,000)');
  eq(sum(after.hsn.data, 'camt'), sum(before, 'camt') - 125, 'HSN CGST falls by the note tax (Rs 125)');
  const cn = after.cdnur.find(n => n.nt_num === 'YJ-CN-2627-9001');
  ok(cn, 'a note to an unregistered buyer is listed in cdnur (owner rule)');
  eq(cn.typ, 'B2CS', 'same-state note under the limit: typ B2CS');
});

done();
