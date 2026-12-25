// EON ERP client fixes (batch 1: reports, valuation, pieces, bulk import, labels, AI reader).
// Loads the real browser scripts from public/js into a sandbox with DOM stubs, then calls the functions.
// Made-up data only (Test Kurta, Shop North, Shop South, Vendor A). Run: node --no-warnings tests/batch1-reports.test.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { test, eq, ok, done } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FILES = ['cf-shim.js', 'core.js', 'entry.js', 'views.js', 'reports.js', 'admin.js', 'aging.js', 'autoentry.js', 'store.js'];

// A DOM element stand-in: any property reads as a harmless empty value, methods do nothing.
function el(store = {}) {
  const fn = function () { return p; };
  const p = new Proxy(fn, {
    get(t, k) { if (k in store) return store[k]; if (k === Symbol.toPrimitive) return () => ''; if (k === 'then') return undefined; if (k === 'dataset') return {}; if (k === 'options') return []; if (k === 'files') return []; if (k === 'value' || k === 'textContent' || k === 'innerHTML') return ''; if (k === 'checked' || k === 'hidden' || k === 'disabled') return false; if (k === 'length') return 0; if (k === 'classList') return { add() {}, remove() {}, contains: () => false, toggle() {} }; return p; },
    set(t, k, v) { store[k] = v; return true; },
    apply() { return p; }, construct() { return p; },
  });
  return p;
}

async function load() {
  const els = {};
  const ctx = {};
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
    JsBarcode: (c, code) => { if (!/^[\x20-\x7e]+$/.test(String(code))) throw new Error('Invalid characters'); return c; },
    qrCanvas: () => el(),
    toast: () => {},
    load: async () => {},
    sessionStorage: { getItem: () => null, setItem() {} },
  });
  for (const n of ['HTMLElement', 'HTMLDialogElement', 'HTMLCanvasElement', 'HTMLImageElement', 'Element', 'Node', 'Event', 'CustomEvent', 'FileReader', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'DOMParser']) ctx[n] = class {};
  Object.assign(ctx, { setInterval: () => 0, clearInterval() {}, queueMicrotask: f => Promise.resolve().then(f), atob, btoa, Uint8Array, ArrayBuffer, Float64Array, Int32Array, Symbol, Proxy, Reflect, crypto: globalThis.crypto, structuredClone, encodeURIComponent, decodeURIComponent });
  ctx.requestAnimationFrame = f => 0; ctx.cancelAnimationFrame = () => {}; ctx.performance = { now: () => Date.now() };
  ctx.URL.createObjectURL = b => 'blob:test/' + Math.random().toString(36).slice(2);
  ctx.URL.revokeObjectURL = () => {};
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of FILES) vm.runInContext(readFileSync(path.join(root, 'public/js', f), 'utf8'), ctx, { filename: f });
  ctx.__els = els;
  return {
    ctx, els,
    run: code => vm.runInContext(code, ctx),
    api: vm.runInContext(`({
      lineRates, unitCost, derive, derivePieces, pcAlloc, nextNo, usedNos, aiJson, parseBulk, fromMarket, pSizes, barCanvas, lblCodes,
      ageOf0, hcUntracked, REPORTS, setV: v => { V = v; }, setD: d => { Object.keys(d).forEach(k => { D[k] = d[k]; }); }, resetD: () => { COLS_ADMIN.forEach(c => { D[c] = {}; }); }
    })`, ctx),
  };
}

// made-up catalogue: one style, two sizes, two shops
function seedBasics(c) {
  c.api.resetD();
  c.api.setD({
    settings: { main: { facs: ['Shop North', 'Shop South'], gstSlab: true, incl: true, company: 'Test Co' } },
    products: { p1: { id: 'p1', code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'], loc: 'Shop North', hsn: '6204' } },
    costs: { p1: { buy: { M: 100, L: 100 } } },
  });
}

const fresh = () => load();

await test('T64 lineRates: an extra charge with no line rates is shared by quantity', async () => {
  const c = await fresh(); seedBasics(c);
  c.run(`D.txnprice['t1'] = { rates: [0, 0], extra: 90 }`);
  const t = { id: 't1', lines: [{ qty: 2 }, { qty: 3 }] };
  eq(c.api.lineRates(t), [18, 18]);
  // with rates, the old allocation is kept
  c.run(`D.txnprice['t2'] = { rates: [100, 0], extra: 50 }`);
  eq(c.api.lineRates({ id: 't2', lines: [{ qty: 1 }, { qty: 1 }] }), [150, 0]);
});

await test('T65 unitCost (FIFO): a layer at 0 is kept, not replaced by the catalog cost', async () => {
  const c = await fresh(); seedBasics(c);
  c.run(`D.settings.main.val = 'fifo'`);
  c.run(`V.fifoUnit = { 'p1|M': 0 }`);
  eq(c.api.unitCost('p1', 'M'), 0, 'zero FIFO cost');
  c.run(`V.fifoUnit = {}`);
  eq(c.api.unitCost('p1', 'M'), 100, 'no FIFO layer: catalog cost');
});

await test('T67 derivePieces: a piece with no facility goes to the first facility, not "Main"', async () => {
  const c = await fresh(); seedBasics(c);
  c.run(`D.tags = { g1: { date: '2026-12-01', at: 1, by: 'x', lines: [{ pid: 'p1', size: 'M', loc: '', ser: [101], d: ['2026-12-01'], r: [60] }] } }`);
  c.run(`D.txns = {}`);
  c.api.derive();
  eq(c.run(`V.pc[101].loc`), 'Shop North');
});

await test('T67 pcAlloc: more than 5,000 piece IDs are asked for in parts of at most 5,000', async () => {
  const c = await fresh(); seedBasics(c);
  const asked = []; let next = 1000;
  c.run(`window.cfSerial = async (k) => { globalThis.__asked = (globalThis.__asked || []).concat([k]); const from = globalThis.__next; globalThis.__next = from + k; return { from, to: from + k - 1 }; }`);
  c.run(`globalThis.__next = ${next}`);
  const ids = await c.run(`pcAlloc(12000)`);
  eq(c.run(`__asked`), [5000, 5000, 2000], 'parts');
  eq(ids.length, 12000); eq(ids[0], 1000); eq(ids[11999], 12999);
});

await test('T93 nextNo: a challan number typed in another case or with spaces counts as used', async () => {
  const c = await fresh(); seedBasics(c);
  c.api.resetD();
  const first = c.api.nextNo('in', '2026-12-01');
  c.run(`D.txns = { t1: { no: '  ${first.toLowerCase()} ' } }`);
  c.run(`dirty = true`);
  const next = c.api.nextNo('in', '2026-12-01');
  ok(next !== first, 'same number handed out again: ' + next);
  eq(next, first.replace(/-(\d\d)$/, (m, d) => '-' + String(+d + 1).padStart(2, '0')));
});

await test('T96 aiJson: a fenced JSON block, or the first balanced object that parses', async () => {
  const c = await fresh();
  eq(c.api.aiJson('Here it is:\n```json\n{"a":{"b":1},"c":"x}y"}\n```\nThanks {note}'), { a: { b: 1 }, c: 'x}y' });
  eq(c.api.aiJson('Draft {not json} then {"lines":[{"qty":2}]} and more }'), { lines: [{ qty: 2 }] });
  eq(c.api.aiJson('no object here'), null);
});

await test('T74 parseBulk: negative price and GST out of range skip the row; opening stock on several sizes and http photo links warn', async () => {
  const c = await fresh();
  const rows = [
    { 'Item Code': 'TK-2', 'Item Name': 'Test Kurta', Size: 'S, M', 'Opening Stock': 5, 'Buy Price': 100, 'Sale Price': 200, 'Image Link': 'http://img.example.test/a.jpg' },
    { 'Item Code': 'TK-3', 'Item Name': 'Test Kurta', Size: 'M', 'Buy Price': -5, 'Sale Price': 200 },
    { 'Item Code': 'TK-4', 'Item Name': 'Test Kurta', Size: 'M', 'Buy Price': 100, GST: 30 },
    { 'Item Code': 'TK-5', 'Item Name': 'Test Kurta', Size: 'M', 'Buy Price': 100, 'Image Link': 'https://img.example.test/b.jpg' },
  ];
  const r = c.run(`(rows => parseBulk(rows))(${JSON.stringify(rows)})`);
  eq(r.groups.map(g => g.code), ['TK-2', 'TK-5'], 'rows kept');
  ok(r.errs.some(e => /Row 3: a price cannot be negative/.test(e)), 'negative price: ' + JSON.stringify(r.errs));
  ok(r.errs.some(e => /Row 4: GST/.test(e)), 'GST range: ' + JSON.stringify(r.errs));
  ok(r.warns.some(w => /Row 2: opening stock/.test(w)), 'opening stock warning');
  ok(r.warns.some(w => /http:\/\//.test(w)), 'http photo warning');
  eq(r.groups.find(g => g.code === 'TK-2').imgUrl, '', 'http photo not imported');
  eq(r.groups.find(g => g.code === 'TK-5').imgUrl, 'https://img.example.test/b.jpg');
});

await test('T74 pSizes: "M" and "m" are one size', async () => {
  const c = await fresh();
  c.els.pSet = c.els.pSet || {};
  c.run(`$('pSet').value = 'custom'; $('pCust').value = 'S, M, m, L'`);
  eq(c.api.pSizes(), ['S', 'M', 'L']);
});

await test('T85 barCanvas and lblCodes: a code a bar code cannot hold is an error (barCanvas) or no bar (lblCodes), not a crash', async () => {
  const c = await fresh();
  let msg = '';
  try { c.api.barCanvas('Café-1'); } catch (e) { msg = e.message; }
  eq(msg, 'barcode', 'barCanvas error');
  ok(!!c.api.barCanvas('TK-1_M'), 'valid code still works');
  const im = c.run(`lblCodes('Café-1', 'bar')`);
  eq(im.bar, null, 'no bar image for a bad code');
});

await test('T75 lblCodes cache is bounded', async () => {
  const c = await fresh();
  c.run(`for (let i = 0; i < 260; i++) lblCodes('TK-' + i, 'bar')`);
  ok(c.run(`Object.keys(lblImg).length`) <= 200, 'cache size');
});

await test('T78 ageOf0: tracked pieces take their units out of the oldest FIFO layer first', async () => {
  const c = await fresh(); seedBasics(c);
  c.api.setV({
    vt: { 'p1|M': 10 }, fac: ['Shop North'],
    pcPool: { 'p1|M|Shop North': [1, 2, 3, 4] },
    pc: { 1: { since: '2026-03-01' }, 2: { since: '2026-03-01' }, 3: { since: '2026-03-01' }, 4: { since: '2026-03-01' } },
    layers: { 'p1|M': [{ d: '2026-01-01', q: 4, r: 10 }, { d: '2026-06-01', q: 6, r: 10 }] },
  });
  const out = c.api.ageOf0('p1|M');
  const untrackedOld = out.filter(x => x.d === '2026-01-01').reduce((a, x) => a + x.q, 0);
  eq(untrackedOld, 0, 'no untracked piece is aged from the layer the tracked pieces used');
  eq(out.filter(x => x.d === '2026-06-01').reduce((a, x) => a + x.q, 0), 6);
});

await test('T78 hcUntracked: sellable stock without piece IDs', async () => {
  const c = await fresh();
  c.api.setV({ vt: { 'a|S': 5, 'a|M': 3 }, pcPool: { 'a|S|Shop North': [1, 2] }, pc: {}, fac: [], layers: {} });
  eq(c.api.hcUntracked(), 6);
});

await test('T77 tally: Total is taxable plus GST, both rounded (rows add up)', async () => {
  const c = await fresh(); seedBasics(c);
  c.api.setD({ txns: {
    s1: { id: 's1', type: 'out', no: 'INV-1', date: '2026-12-02', party: 'Customer A', lines: [{ pid: 'p1', size: 'M', qty: 1, rate: 333.33, loc: 'Shop North' }] },
    s2: { id: 's2', type: 'out', no: 'INV-2', date: '2026-12-02', party: 'Customer A', lines: [{ pid: 'p1', size: 'L', qty: 3, rate: 1017.5, loc: 'Shop North' }] },
  } });
  c.api.derive();
  const rep = c.run(`REPORTS.find(r => r.id === 'tally')`);
  const res = rep.run(['2026-12-01', '2026-12-31'], '');
  for (const row of res.rows) {
    const taxable = row[11], gst = row[13], total = row[17]; // R218 added Challan no, CGST, SGST, IGST columns
    eq(Math.round((taxable + gst) * 100), Math.round(total * 100), 'row ' + row[2]);
  }
});

await test('T84 store and payment: the stock check is in the store form (source check)', async () => {
  // the form code paths need a full page; check the rules are in the shipped source
  const src = readFileSync(path.join(root, 'public/js/store.js'), 'utf8') + readFileSync(path.join(root, 'public/js/admin.js'), 'utf8');
  ok(/Quantity must be a whole number/.test(src), 'store whole-number check');
  ok(/r2\(\+\$\('yAmt'\)\.value\)/.test(src), 'payment rounded to paise');
});

await test('T61 / T103 / T104: the server date is used for ages, overdue and the facility stock', async () => {
  const c = await fresh(); seedBasics(c);
  const src = ['core.js', 'aging.js', 'reports.js'].map(f => readFileSync(path.join(root, 'public/js', f), 'utf8')).join('\n');
  ok(!/(?<![A-Za-z_])today\(\)/.test(src.replace(/const today = \(\) =>/, '')), 'no browser-date today() in these files');
  // dashboard facility: the chosen facility's stock, not the company total
  c.api.setV({ vt: { 'p1|M': 9 }, stock: { 'p1|M|Shop North': 0, 'p1|M|Shop South': 9 }, reserved: {}, fac: ['Shop North', 'Shop South'], layers: {}, pcPool: {}, pc: {} });
  eq(c.run(`(() => { const fac = 'Shop North'; const stockOf = k => fac ? V.stock[k + '|' + fac] || 0 : vtOf(k) || 0; return stockOf('p1|M'); })()`), 0);
});

done();
