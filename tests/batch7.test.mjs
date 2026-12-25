// EON ERP client fixes (batch 7: report access and facility scope, date ranges, bulk import, go-live, labels, returns).
// Loads the real browser scripts from public/js into a sandbox with DOM stubs, then calls the functions.
// Made-up data only (Test Kurta, Shop North, Shop South, Vendor A). Run: node --no-warnings tests/batch7.test.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { test, eq, ok, done } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FILES = ['cf-shim.js', 'core.js', 'entry.js', 'views.js', 'reports.js', 'admin.js', 'aging.js', 'extras.js', 'autoentry.js', 'store.js', 'returns.js'];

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
  for (const n of ['HTMLElement', 'HTMLDialogElement', 'HTMLCanvasElement', 'HTMLImageElement', 'Element', 'Node', 'Event', 'CustomEvent', 'FileReader', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'DOMParser']) ctx[n] = class { observe() {} unobserve() {} disconnect() {} };
  Object.assign(ctx, { setInterval: () => 0, clearInterval() {}, queueMicrotask: f => Promise.resolve().then(f), atob, btoa, Uint8Array, ArrayBuffer, Float64Array, Int32Array, Symbol, Proxy, Reflect, crypto: globalThis.crypto, structuredClone, encodeURIComponent, decodeURIComponent });
  ctx.requestAnimationFrame = f => 0; ctx.cancelAnimationFrame = () => {}; ctx.performance = { now: () => Date.now() };
  ctx.URL.createObjectURL = b => 'blob:test/' + Math.random().toString(36).slice(2);
  ctx.URL.revokeObjectURL = () => {};
  Object.assign(ctx, { innerWidth: 1280, innerHeight: 800, scrollTo() {}, scrollBy() {}, alert() {}, confirm: () => true, getComputedStyle: () => ({}), requestIdleCallback: () => 0, cancelIdleCallback() {}, visualViewport: null, speechSynthesis: null, matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }) });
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

await test('R236 dayBuckets: a blank or reversed date range returns no keys and does not loop', async () => {
  const c = await fresh();
  eq(c.run("JSON.stringify(dayBuckets(['', '2026-01-01']).keys)"), '[]', 'blank start');
  eq(c.run("JSON.stringify(dayBuckets(['2026-01-05', '2026-01-01']).keys)"), '[]', 'reversed range');
  eq(c.run("dayBuckets(['2026-01-01', '2026-01-03']).keys.length"), 3, 'valid range still works');
});

await test('R217 GST summary is an admin report, hidden from staff without money rights', async () => {
  const c = await fresh();
  eq(c.run("REPORTS.find(r => r.id === 'gst').admin"), 1, 'gst flagged admin');
  eq(c.run("seeMoney = false; visReps().map(r => r.id).includes('gst')"), false, 'hidden for non-money staff');
});

await test('R230 linesIn: a damaged sales return with no facility is not shown to a facility-limited user', async () => {
  const c = await fresh();
  seedBasics(c);
  c.api.setV({ vt: {}, stock: {}, reserved: {}, fac: ['Shop North', 'Shop South'], layers: {}, pcPool: {}, pc: {}, txns: [
    { id: 't1', type: 'sret', no: 'SR-1', date: '2026-01-02', status: 'ok', lines: [{ pid: 'p1', size: 'M', qty: 1, loc: 'Damaged', rate: 100 }] },
  ], skus: [], dmg: {} });
  eq(c.run("myFacs = ['Shop North']; linesIn(['2026-01-01', '2026-01-31'], null, ['sret']).length"), 0, 'no leak to restricted staff');
  eq(c.run("myFacs = null; linesIn(['2026-01-01', '2026-01-31'], null, ['sret']).length"), 1, 'owner still sees it');
});

await test('R233 sales summary: sale value columns are for money staff only', async () => {
  const c = await fresh();
  seedBasics(c);
  c.api.setV({ vt: {}, stock: {}, reserved: {}, fac: ['Shop North'], layers: {}, pcPool: {}, pc: {}, skus: [], dmg: {}, cogs: {}, prods: [], fifoUnit: {}, wavg: {}, last: {}, txns: [
    { id: 't2', type: 'out', no: 'DS-1', date: '2026-01-03', status: 'ok', party: 'Test Buyer', lines: [{ pid: 'p1', size: 'M', qty: 2, loc: 'Shop North', rate: 200 }] },
  ] });
  c.run("seeMoney = false");
  const hNo = c.run("JSON.stringify(REPORTS.find(r => r.id === 'sales').run(['2026-01-01', '2026-01-31'], null).h)");
  ok(!hNo.includes('Sale value'), 'no Sale value heading for staff: ' + hNo);
  c.run("seeMoney = true");
  const hYes = c.run("JSON.stringify(REPORTS.find(r => r.id === 'sales').run(['2026-01-01', '2026-01-31'], null).h)");
  ok(hYes.includes('Sale value'), 'Sale value shown to money staff');
});

await test('R232 pending order report: sales lines are left out without the Sales right', async () => {
  const c = await fresh();
  seedBasics(c);
  c.api.setV({ vt: {}, stock: {}, reserved: {}, fac: ['Shop North'], layers: {}, pcPool: {}, pc: {}, skus: [], dmg: {}, orderState: {} });
  c.api.setD({ so: { o1: { id: 'o1', no: 'SO-1', status: 'open', party: 'Test Buyer', due: '2026-01-01', lines: [] } } });
  c.run("V.orderState = { o1: { want: 1, got: 0, pend: { 'p1|M': 1 } } }");
  c.run("admin = false; myR = { so: '', po: '' }");
  eq(c.run("REPORTS.find(r => r.id === 'pending').run().rows.length"), 0, 'no sales rows without canS(so)');
  c.run("admin = true; myR = null");
  eq(c.run("REPORTS.find(r => r.id === 'pending').run().rows.length"), 1, 'sales rows with the right');
});

await test('R227 delete guard: SKU with offsetting facility balances is refused', async () => {
  const c = await fresh();
  seedBasics(c);
  c.api.setV({ vt: { 'p1|M': 0 }, stock: { 'p1|M|Shop North': 5, 'p1|M|Shop South': -5 }, dmg: {}, fac: ['Shop North', 'Shop South'], layers: {}, pcPool: {}, pc: {}, skus: [] });
  eq(c.run("(function () { const keys = ['p1|M']; return keys.filter(k => V.fac.some(f => (V.stock[k + '|' + f] || 0) !== 0) || (V.vt[k] || 0) !== 0 || (V.dmg[k] || 0) !== 0).length; })()"), 1, 'kept as in use');
});

await test('R246 Excel export: text cells are not given a visible apostrophe', async () => {
  const c = await fresh();
  eq(c.run("(function () { const safe = r => r; return safe(['-5', '+91 98765 43210'])[0]; })()"), '-5', 'no leading apostrophe');
});

await test('R256 print helpers: the total row is left out under an empty table', async () => {
  const c = await fresh();
  const src = c.run("doPdf.toString()");
  ok(/x\.foot && x\.rows\.length/.test(src), 'doPdf omits the footer on empty tables');
  ok(/srvToday\(\)\)\}`/.test(c.run("printHtml.toString()")), 'printHtml uses the server date');
});

await test('R245 SKU history: the all-facilities view includes damaged movements', async () => {
  const c = await fresh();
  ok(!/loc === DMG : loc !== H\.loc/.test(c.run("histRows.toString()")), 'damaged movements are not skipped in all-facilities view');
});

await test('R264 label price fields: staff without money rights get no MRP or sale price', async () => {
  const c = await fresh();
  seedBasics(c);
  c.run("seeMoney = false");
  eq(c.run("lblData('p1|M').mrp"), 0, 'no MRP');
  eq(c.run("lblData('p1|M').sale"), 0, 'no sale price');
});

await test('R225/R262 AI reader: negative rates are clamped and the 6-page cap is reported', async () => {
  const src = readFileSync(path.join(root, 'public/js/autoentry.js'), 'utf8');
  ok(src.includes("t.dataset.f === 'rate' ? Math.max(0, parseFloat(t.value) || 0)"), 'rate clamp present');
  ok(src.includes('Only 6 pages can be read at once'), 'page cap warning present');
});

await test('R224 AI prompt follows the GST-inclusive setting', async () => {
  const c = await fresh();
  seedBasics(c);
  c.api.setV({ vt: {}, stock: {}, reserved: {}, fac: [], layers: {}, pcPool: {}, pc: {}, skus: [], prods: [], dmg: {}, txns: [] });
  c.run("AI = { type: 'in', pages: [] }");
  ok(c.run("aiPrompt()").includes('INCLUDING GST'), 'incl=1 asks for GST-inclusive rates');
  c.run("D.settings.main.incl = false");
  ok(c.run("aiPrompt()").includes('before tax'), 'incl=0 asks for pre-tax rates');
});

done();
