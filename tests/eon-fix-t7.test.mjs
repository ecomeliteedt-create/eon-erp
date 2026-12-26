// T7: GST % of a line: the product's own GST %, else the clothing price rule (when on), else the Settings default.
// The real browser scripts from public/js run in a sandbox with DOM stubs. Made-up data only.
// Run: node --no-warnings tests/eon-fix-t7.test.mjs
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

// made-up catalogue: p1 has no GST % of its own, p2 is a 12% item, p3 is a 0% item, p4 is a costly 5% item
function seed(c, set = {}) {
  c.api.resetD();
  c.api.setD({
    settings: { main: Object.assign({ facs: ['Shop North'], gstSlab: true, incl: true, company: 'Test Co', state: 'Gujarat' }, set) },
    products: {
      p1: { id: 'p1', code: 'TK-1', name: 'Test Kurta', sizes: ['M'], loc: 'Shop North', hsn: '6204' },
      p2: { id: 'p2', code: 'TB-1', name: 'Test Bag', sizes: ['M'], loc: 'Shop North', hsn: '4202', gst: 12 },
      p3: { id: 'p3', code: 'TX-1', name: 'Test Exempt', sizes: ['M'], loc: 'Shop North', hsn: '4901', gst: 0 },
      p4: { id: 'p4', code: 'TS-1', name: 'Test Shawl', sizes: ['M'], loc: 'Shop North', hsn: '6214', gst: 5 },
    },
    costs: { p1: { buy: { M: 100 } }, p2: { buy: { M: 100 } }, p3: { buy: { M: 100 } }, p4: { buy: { M: 100 } } },
  });
}
const RG = ['2026-12-01', '2026-12-31'];
const rep = (c, id) => c.run(`REPORTS.find(r => r.id === '${id}')`).run(RG, '');
const g = (c, pid, rate, incl) => c.run(`gstOf(D.products.${pid}, ${rate}, ${incl})`);

await test('T7: a product with its own GST % uses it, also when the clothing price rule is on', async () => {
  const c = await load(); seed(c);
  eq(g(c, 'p2', 1120, true), 12); eq(g(c, 'p2', 5000, true), 12);
  eq(g(c, 'p3', 1000, true), 0, 'a 0% product stays 0%');
  eq(g(c, 'p4', 3150, true), 5, 'own 5% above the limit');
  eq(c.run(`gstOf({ gst: '' }, 1000, true)`), 5, 'an empty GST box is not a rate');
  eq(c.run(`gstOf({ gst: null }, 3000, true)`), 18);
});
await test('T7: a product without its own GST % follows the clothing price rule when it is on (limit before GST)', async () => {
  const c = await load(); seed(c);
  eq(g(c, 'p1', 2625, true), 5); eq(g(c, 'p1', 2626, true), 18); // 2625 / 1.05 = 2500
  eq(g(c, 'p1', 2500, false), 5); eq(g(c, 'p1', 2501, false), 18);
  seed(c, { gstLim: 1000 }); eq(g(c, 'p1', 1050, true), 5); eq(g(c, 'p1', 1051, true), 18);
});
await test('T7: price rule off: product GST %, else Settings default, else 5; 0 works', async () => {
  const c = await load(); seed(c, { gstSlab: false, gst: 18 });
  eq(g(c, 'p1', 1000, true), 18); eq(g(c, 'p2', 1000, true), 12); eq(g(c, 'p3', 1000, true), 0);
  seed(c, { gstSlab: false, gst: 0 }); eq(g(c, 'p1', 1000, true), 0);
  seed(c, { gstSlab: false }); eq(g(c, 'p1', 9000, true), 5);
});
await test('T7: GST summary, Tally export and profit base split an inclusive price by the product rate', async () => {
  const c = await load(); seed(c);
  c.api.setD({ txns: {
    s1: { id: 's1', type: 'out', no: 'D-1', date: '2026-12-02', party: 'Customer A', bstate: 'Gujarat', lines: [{ pid: 'p2', size: 'M', qty: 1, rate: 1120, loc: 'Shop North' }] },
    s2: { id: 's2', type: 'out', no: 'D-2', date: '2026-12-03', party: 'Customer A', bstate: 'Gujarat', lines: [{ pid: 'p3', size: 'M', qty: 2, rate: 500, loc: 'Shop North' }] },
    s3: { id: 's3', type: 'out', no: 'D-3', date: '2026-12-04', party: 'Customer A', bstate: 'Gujarat', lines: [{ pid: 'p1', size: 'M', qty: 1, rate: 1050, loc: 'Shop North' }] },
  } });
  c.api.derive();
  const r = rep(c, 'gst'), H = n => r.h.findIndex(h => new RegExp(n, 'i').test(h)), row = hsn => r.rows.find(x => String(x[0]) === hsn);
  const tx = H('taxable'), a = row('4202'), b = row('4901'), k = row('6204');
  ok(a && b && k, 'rows: ' + JSON.stringify(r.rows)); ok(tx > 0, 'columns: ' + r.h.join(','));
  eq(a[tx], 1000, '1120 at 12%'); eq(b[tx], 1000, '2 x 500 at 0%'); eq(k[tx], 1000, '1050 at 5% (price rule)');
  ok(a.includes(120) || a.includes(60), 'GST 120 on the 12% row: ' + JSON.stringify(a));
  const t = rep(c, 'tally'), T = n => t.h.indexOf(n), tr = no => t.rows.find(x => x.includes(no));
  eq(tr('D-1')[T('GST amount')], 120); eq(tr('D-2')[T('GST amount')], 0); eq(tr('D-3')[T('GST amount')], 50);
  eq(Math.round(c.run(`taxRateOf({ p: D.products.p2, rate: 1120 })`) * 100), 100000);
  eq(c.run(`taxRateOf({ p: D.products.p3, rate: 500 })`), 500);
});
await test('T7: no fixed 1.05 divisor is left in the app scripts', async () => {
  for (const f of FILES) ok(!/\/\s*1\.05\b/.test(readFileSync(path.join(root, 'public/js', f), 'utf8')), f);
});
done();
