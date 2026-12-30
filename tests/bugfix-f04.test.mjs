// F04-001: a worn or tried parcel with no SKU and no piece ID, back from repacking, is listed in Pending stock so its SKU can be
// chosen and it can go into stock. The worn rule stays for every other worn parcel. Loads public/js/returns.js like the R168 test.
// Made-up data only (Test Kurta, Shop North, AWB-TEST-...). Run: node --no-warnings tests/bugfix-f04.test.mjs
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

function freshRpt(c, extra = {}) {
  c.api.resetD();
  c.api.setD({
    settings: { main: { facs: ['Shop North', 'Shop South'], company: 'Test Co' } },
    products: { p1: { id: 'p1', code: 'TK-1', name: 'Test Kurta', sizes: ['M'], loc: 'Shop North', hsn: '6204' } },
    costs: { p1: { buy: { M: 100 } } },
    returns: {}, repack: {}, txns: {},
    ...extra,
  });
  c.api.setV({ skuBy: { 'tk-1_m': { pid: 'p1', s: 'M', code: 'TK-1_M' } }, skus: [], txns: [], pc: {}, stock: {} });
  c.run(`nextNo = () => 'SR-TEST-1';`); // admin is the default user here, so the rights checks pass
  c.run(`window.__saved = []; saveEntry = async d => { const id = 'T' + (__saved.length + 1); __saved.push(d); D.txns[id] = { ...d, id, status: 'ok' }; return { id }; };`);
  c.run(`put = async (col, id, doc) => { (D[col] = D[col] || {})[id] = { ...doc, id }; };`);
}
// A worn parcel with no SKU and no piece ID, sent on challan RP-TEST-1 and received back in full (1 of 1)
const wornRet = (over = {}) => ({ id: 'rw1', awb: 'AWB-TEST-001', ch: 'Other', date: '2026-12-10', type: 'cr', cond: 'worn', claim: '', ...over });
const challan = (back, over = {}) => ({ id: 'rp1', no: 'RP-TEST-1', date: '2026-12-11', unit: 'Unit A', status: back ? 'closed' : 'open',
  lines: [{ rid: 'rw1', awb: 'AWB-TEST-001', ch: 'Other', sku: '', sent: 1, back }], rcpts: back ? [{ date: '2026-12-12', fac: 'Shop North', n: [1], tx: [''], by: 'x' }] : [], ...over });

await test('F04-001 rule: a worn parcel with no SKU is listed in Pending stock (SKU not matched) once it is back from repacking', async () => {
  const c = await load(); freshRpt(c, { returns: { rw1: wornRet() }, repack: { rp1: challan(1) } });
  const p = c.run('rtPend(rtAll())');
  eq(p.nm.map(r => r.id), ['rw1'], 'listed under SKU not matched');
  eq(p.rd.length, 0, 'not ready to add');
});

await test('F04-001 rule: a worn parcel still out at repacking is not listed', async () => {
  const c = await load(); freshRpt(c, { returns: { rw1: wornRet() }, repack: { rp1: challan(0) } });
  eq(c.run('rtPend(rtAll()).nm.length'), 0, 'nothing in Pending stock');
});

await test('F04-001 rule: a worn parcel that already has a SKU is still not listed (worn rule unchanged)', async () => {
  const c = await load(); freshRpt(c, { returns: { rw1: wornRet({ sku: 'TK-1_M' }) }, repack: { rp1: challan(1, { lines: [{ rid: 'rw1', awb: 'AWB-TEST-001', ch: 'Other', sku: 'TK-1_M', sent: 1, back: 1 }] }) } });
  eq(c.run('rtPend(rtAll()).nm.length + rtPend(rtAll()).rd.length'), 0, 'not in Pending stock');
});

await test('F04-001 rule: a worn parcel with a piece ID, and a worn parcel not from repacking, are not listed', async () => {
  const c = await load(); freshRpt(c, { returns: { rw1: wornRet({ pc: 5 }) }, repack: { rp1: challan(1, { lines: [{ rid: 'rw1', awb: 'AWB-TEST-001', ch: 'Other', sent: 1, back: 1, pc: 5 }] }) } });
  eq(c.run('rtPend(rtAll()).nm.length'), 0, 'piece ID parcel is left to the receipt path');
  freshRpt(c, { returns: { rw1: wornRet() }, repack: {} });
  eq(c.run('rtPend(rtAll()).nm.length'), 0, 'no challan: not listed');
});

await test('F04-001 fix: the SKU chosen in Pending stock puts the worn parcel into stock, and the return shows Back in the facility', async () => {
  const c = await load(); freshRpt(c, { returns: { rw1: wornRet() }, repack: { rp1: challan(1) } });
  const res = await c.run(`rtPendAdd('rw1', 'TK-1_M', 'Shop North')`);
  eq(res.ok, 1, 'added: ' + JSON.stringify(res));
  const r = c.run('D.returns.rw1');
  eq(r.sku, 'TK-1_M', 'SKU kept on the return'); eq(r.txn, 'T1', 'linked to its stock entry');
  eq(c.run('__saved.length'), 1, 'one sales-return entry');
  eq(c.run('__saved[0].type + " " + __saved[0].lines[0].code + " " + __saved[0].lines[0].loc + " " + __saved[0].lines[0].qty'), 'sret TK-1_M Shop North 1', 'entry of one piece into Shop North');
  eq(c.run('rtStockTxt(D.returns.rw1)'), 'Back in Shop North', 'list shows it in stock');
  eq(c.run('rtPend(rtAll()).nm.length'), 0, 'no longer in Pending stock');
});

await test('F04-001 guard: a worn parcel still out at repacking cannot be added, even with a SKU typed', async () => {
  const c = await load(); freshRpt(c, { returns: { rw1: wornRet() }, repack: { rp1: challan(0) } });
  const res = await c.run(`rtPendAdd('rw1', 'TK-1_M', 'Shop North')`);
  ok(res.err && /Repacking/.test(res.err), 'refused: ' + JSON.stringify(res));
  eq(c.run('__saved.length'), 0, 'no stock entry');
});

done();
