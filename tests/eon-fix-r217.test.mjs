// R217: GST summary by HSN counts inter-state branch transfers (type tr) as outward supply.
// Made-up data only (Test Kurta, Shop North, Shop South, Shop West, Shop East). Run: node --no-warnings tests/eon-fix-r217.test.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { test, eq, ok, done } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FILES = ['cf-shim.js', 'core.js', 'entry.js', 'views.js', 'reports.js', 'admin.js', 'aging.js', 'autoentry.js', 'store.js'];

function el(store = {}) {
  const fn = function () { return p; };
  const p = new Proxy(fn, {
    get(t, k) { if (k in store) return store[k]; if (k === Symbol.toPrimitive) return () => ''; if (k === 'then') return undefined; if (k === 'dataset') return {}; if (k === 'options') return []; if (k === 'files') return []; if (k === 'value' || k === 'textContent' || k === 'innerHTML') return ''; if (k === 'checked' || k === 'hidden' || k === 'disabled') return false; if (k === 'length') return 0; if (k === 'classList') return { add() {}, remove() {}, contains: () => false, toggle() {} }; return p; },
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

// North and South are in Gujarat (one GSTIN), West is in Maharashtra, East is in Gujarat with its own GSTIN
const GJ = '24AAAAA0000A1Z5', MH = '27AAAAA0000A1Z5', GJ2 = '24BBBBB0000B1Z5';
function seed(txns) {
  const c = load();
  c.api.resetD();
  c.api.setD({
    settings: { main: { facs: ['Shop North', 'Shop South', 'Shop West', 'Shop East'], gstSlab: true, incl: false, company: 'Test Co', state: 'Gujarat', gstin: GJ,
      facInfo: { 'Shop North': { type: 'own', state: 'Gujarat', gstin: GJ }, 'Shop South': { type: 'own', state: 'Gujarat' }, 'Shop West': { type: 'own', state: 'Maharashtra', gstin: MH }, 'Shop East': { type: 'own', state: 'Gujarat', gstin: GJ2 } } } },
    products: { p1: { id: 'p1', code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'], loc: 'Shop North', hsn: '6204' } },
    costs: { p1: { buy: { M: 100, L: 100 } } },
    txns: { i1: { id: 'i1', type: 'in', no: 'IN-1', date: '2026-12-01', party: 'Vendor A', lines: [{ pid: 'p1', size: 'M', qty: 100, loc: 'Shop North' }] }, ...txns },
  });
  c.api.derive();
  return c;
}
const gst = (c, fac = '') => c.run(`REPORTS.find(r => r.id === 'gst')`).run(['2026-12-01', '2026-12-31'], fac);
const tr = (id, to, o = {}) => ({ id, type: 'tr', no: 'TR-' + id, date: '2026-12-05', lines: [{ pid: 'p1', size: 'M', qty: 10, loc: 'Shop North', to, ...(o.rate ? { rate: o.rate } : {}) }], ...(o.status ? { status: o.status } : {}) });
const LABEL = 'Transfers between facilities without tax value (inter-state and same-state): ';

await test('inter-state transfer with a stored value is counted as outward with IGST', async () => {
  const res = gst(seed({ t1: tr('t1', 'Shop West', { rate: 400 }) }));
  eq(res.rows.length, 1, 'one HSN row');
  const r = res.rows[0];
  eq([r[0], r[1], r[2]], ['6204', '5%', 10], 'HSN, rate, qty');
  eq([r[3], r[4], r[5], r[6], r[7]].map(v => Math.round(+String(v).replace(/[^0-9.-]/g, '') * 100)), [400000, 0, 0, 20000, 420000], 'taxable 4000, no CGST/SGST, IGST 200, total 4200');
  ok(!res.note.includes(LABEL), 'no "without tax value" count when the value is stored');
});

await test('same-state transfer under the same GSTIN is not counted', async () => {
  const res = gst(seed({ t1: tr('t1', 'Shop South', { rate: 400 }), t2: tr('t2', 'Shop South') }));
  eq(res.rows.length, 0, 'no rows');
  ok(!res.note.includes(LABEL), 'no count');
});

await test('cancelled inter-state transfer is not counted', async () => {
  const res = gst(seed({ t1: tr('t1', 'Shop West', { rate: 400, status: 'cancelled' }), t2: tr('t2', 'Shop West', { status: 'cancelled' }) }));
  eq(res.rows.length, 0, 'no rows');
  ok(!res.note.includes(LABEL), 'no count');
});

await test('inter-state transfer without a stored value: no invented tax, shown as a labelled count', async () => {
  const res = gst(seed({ t1: tr('t1', 'Shop West'), t2: tr('t2', 'Shop West'), t3: tr('t3', 'Shop West', { rate: 400 }) }));
  eq(res.rows.length, 1, 'only the valued transfer makes a row');
  eq(res.rows[0][2], 10, 'qty of the valued transfer only');
  ok(res.note.includes(LABEL + '2'), 'count of 2 in the note: ' + res.note);
  ok(res.note.includes('TR-t1') && res.note.includes('TR-t2'), 'their numbers are named');
});

await test('same state but a different GSTIN: a supply, taxed CGST+SGST (not IGST)', async () => {
  const res = gst(seed({ t1: tr('t1', 'Shop East', { rate: 400 }) }));
  eq(res.rows.length, 1);
  eq([res.rows[0][4], res.rows[0][6]].map(v => Math.round(+String(v).replace(/[^0-9.-]/g, '') * 100)), [10000, 0], 'CGST 100, IGST 0');
});

await test('outward at the sending facility only; sales and totals stay in step', async () => {
  const c = seed({ t1: tr('t1', 'Shop West', { rate: 400 }), s1: { id: 's1', type: 'out', no: 'INV-1', date: '2026-12-06', party: 'Customer A', bstate: 'Gujarat', lines: [{ pid: 'p1', size: 'M', qty: 2, rate: 500, loc: 'Shop North' }] } });
  eq(gst(c, 'Shop West').rows.length, 0, 'receiving facility: not outward');
  const all = gst(c), north = gst(c, 'Shop North');
  eq(all.rows, north.rows, 'all facilities = sending facility');
  const r = all.rows[0], n = v => Math.round(+String(v).replace(/[^0-9.-]/g, '') * 100);
  eq([r[2], n(r[3]), n(r[4]), n(r[5]), n(r[6])], [12, 500000, 2500, 2500, 20000], 'sale 1000 (CGST+SGST 25+25) plus transfer 4000 (IGST 200)');
  eq(n(r[7]), n(r[3]) + n(r[4]) + n(r[5]) + n(r[6]), 'total = taxable + taxes');
});

await test('role rule unchanged: admin only', async () => {
  const c = seed({});
  eq(c.run("REPORTS.find(r => r.id === 'gst').admin"), 1, 'flagged admin');
  eq(c.run("seeMoney = false; visReps().map(r => r.id).includes('gst')"), false, 'hidden without the money right');
});

done();
