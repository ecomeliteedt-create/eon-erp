// Pending bug list (EON ERP area, 147 rows): client checks for the fixes of this batch.
// The real browser scripts from public/js run in a sandbox with DOM stubs. Made-up data only.
// Run: node --no-warnings tests/pending-eon-client.test.mjs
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


const src = f => readFileSync(path.join(root, 'public/js', f), 'utf8');
const setMoney = (c, on) => c.run(`seeMoney = ${on}; admin = ${on}; if (!${on}) myR = { reports: 'v', so: 'v', po: 'v', out: 'v', dashboard: 'v', finance: 'v' };`);
function seedSales(c) {
  seedBasics(c);
  c.api.setD({ txns: {
    s1: { id: 's1', type: 'out', no: 'D-1', date: '2026-12-02', party: 'Customer A', bstate: 'Gujarat', lines: [{ pid: 'p1', size: 'M', qty: 2, rate: 1050, loc: 'Shop North' }] },
    s2: { id: 's2', type: 'out', no: 'D-2', date: '2026-12-03', party: 'Customer B', bstate: 'Delhi', lines: [{ pid: 'p1', size: 'L', qty: 1, rate: 2100, loc: 'Shop North' }] },
    r1: { id: 'r1', type: 'sret', no: 'R-1', date: '2026-12-04', party: 'Customer A', lines: [{ pid: 'p1', size: 'M', qty: 2, rate: 1050, loc: 'Shop North' }] },
    r2: { id: 'r2', type: 'sret', no: 'R-2', date: '2026-12-05', party: 'Customer A', lines: [{ pid: 'p1', size: 'M', qty: 1, rate: 1050, loc: 'Shop North' }] },
    i1: { id: 'i1', type: 'in', no: 'IN-1', date: '2026-12-01', party: 'Vendor A', lines: [{ pid: 'p1', size: 'M', qty: 10, loc: 'Shop North' }, { pid: 'p1', size: 'L', qty: 10, loc: 'Shop North' }] },
  }, txnprice: { i1: { rates: [100, 100], extra: 0 } }, inv: { s1: { no: 'INV/26-27/0001', date: '2026-12-02', txn: 'D-1' } } });
  c.run(`D.settings.main.state = 'Gujarat'`);
  c.api.derive();
}
const RG = ['2026-12-01', '2026-12-31'];
const rep = (c, id) => c.run(`REPORTS.find(r => r.id === '${id}')`).run(RG, '');

await test('R219: Sales summary shows the sale value before GST, the same base as the profit', async () => {
  const c = await fresh(); seedSales(c);
  const r = rep(c, 'sales'), i = r.h.indexOf('Sale value'); ok(i > 0, 'column');
  const tot = r.rows.reduce((a, x) => a + x[i], 0);
  // 2 x 1050 + 1 x 2100 - 3 x 1050 = 1050 with GST; before GST (5%) = 1000
  eq(Math.round(tot), 1000);
  ok(/before GST/.test(r.note || ''), 'the note says so');
});
await test('R233 / T76 / R263: Top styles and Top SKUs give no sale value and no out-of-range total without the money right', async () => {
  const c = await fresh(); seedSales(c); setMoney(c, false);
  for (const id of ['topstyle', 'topsku', 'customer', 'sales', 'cat', 'dead', 'damaged', 'ageing']) {
    const r = rep(c, id);
    ok(!r.h.some(h => /value|profit|margin/i.test(h)), id + ' has a money column: ' + r.h.join(','));
    ok((r.sum || []).every(i => i < r.h.length), id + ' sums a column that is not there');
    r.rows.forEach(row => eq(row.length, r.h.length, id + ' row width'));
  }
  setMoney(c, true);
  for (const id of ['topstyle', 'topsku']) { const r = rep(c, id); ok(r.h.includes('Sale value') && (r.sum || []).every(i => i < r.h.length), id); r.rows.forEach(row => eq(row.length, r.h.length)); }
});
await test('R244: Sell-through is not negative when more came back than was sold', async () => {
  const c = await fresh(); seedBasics(c);
  c.api.setD({ txns: {
    i1: { id: 'i1', type: 'in', no: 'IN-1', date: '2026-11-01', party: 'Vendor A', lines: [{ pid: 'p1', size: 'M', qty: 10, loc: 'Shop North' }] },
    s0: { id: 's0', type: 'out', no: 'D-0', date: '2026-11-20', party: 'Customer A', lines: [{ pid: 'p1', size: 'M', qty: 3, rate: 500, loc: 'Shop North' }] },
    r1: { id: 'r1', type: 'sret', no: 'R-1', date: '2026-12-04', party: 'Customer A', lines: [{ pid: 'p1', size: 'M', qty: 2, rate: 500, loc: 'Shop North' }] },
  } }); c.api.derive();
  const r = rep(c, 'turn'); ok(r.rows.length === 1, 'one style');
  ok(!/^-/.test(String(r.rows[0][5])) && !(r.rows[0][6] < 0), 'no minus: ' + r.rows[0][5] + ' / ' + r.rows[0][6]);
});
await test('R218: Tally export uses the GST invoice number and splits CGST / SGST / IGST for sales', async () => {
  const c = await fresh(); seedSales(c);
  const r = rep(c, 'tally'), H = n => r.h.indexOf(n);
  ok(H('CGST') > 0 && H('SGST') > 0 && H('IGST') > 0 && H('Challan no') > 0, 'columns');
  const row = no => r.rows.find(x => x[H('Challan no')] === no);
  eq(row('D-1')[H('Voucher no')], 'INV/26-27/0001'); eq(row('D-2')[H('Voucher no')], 'D-2');
  // same state: CGST + SGST = GST amount, no IGST
  const a = row('D-1'); eq(Math.round((a[H('CGST')] + a[H('SGST')]) * 100), Math.round(a[H('GST amount')] * 100)); eq(a[H('IGST')], '');
  // another state: IGST
  const b = row('D-2'); eq(b[H('IGST')], b[H('GST amount')]); eq(b[H('CGST')], '');
  // a purchase has no split (the vendor state is not kept)
  const p = row('IN-1'); eq(p[H('CGST')], ''); eq(p[H('IGST')], '');
  r.rows.forEach(x => eq(x.length, r.h.length));
});
await test('T116: an order cannot be saved below what is already received / dispatched', async () => {
  const c = await fresh(); seedBasics(c);
  c.api.setD({ so: { o1: { id: 'o1', no: 'SO-1', date: '2026-12-01', party: 'Customer A', status: 'open', lines: [{ pid: 'p1', size: 'M', qty: 5, rate: 500 }] } },
    txns: { i1: { id: 'i1', type: 'in', no: 'IN-1', date: '2026-12-01', party: 'Vendor A', lines: [{ pid: 'p1', size: 'M', qty: 10, loc: 'Shop North' }] },
      s1: { id: 's1', type: 'out', no: 'D-1', date: '2026-12-02', party: 'Customer A', so: 'o1', lines: [{ pid: 'p1', size: 'M', qty: 3, rate: 500, loc: 'Shop North' }] } } });
  c.api.derive(); c.run(`globalThis.__saved = []; put = async (...a) => { __saved.push(a); }; logIt = () => {};`);
  const save = q => c.run(`saveEntry({ type: 'so', id: 'o1', no: 'SO-1', date: '2026-12-01', party: 'Customer A', lines: [{ code: 'TK-1_M', pid: 'p1', size: 'M', qty: '${q}', rate: 500 }] })`);
  const low = await save(2); ok(typeof low === 'string' && /already dispatched/.test(low), 'refused: ' + JSON.stringify(low));
  const fine = await save(3); ok(fine && fine.id === 'o1', 'equal to dispatched is allowed: ' + JSON.stringify(fine));
});
await test('R272: a customer GSTIN must fit the customer state', async () => {
  const c = await fresh(); seedBasics(c);
  c.api.setD({ txns: { i1: { id: 'i1', type: 'in', no: 'IN-1', date: '2026-12-01', party: 'Vendor A', lines: [{ pid: 'p1', size: 'M', qty: 10, loc: 'Shop North' }] } } }); c.api.derive();
  c.run(`putMany = async () => {}; logIt = () => {};`);
  c.ctx.document.querySelectorAll = sel => (sel === '#dlState option' ? [{ value: 'Gujarat' }, { value: 'Delhi' }] : []);
  const gst = pre => c.run(`'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(x => '${pre}' + x).find(gstinOk)`); // a made-up GSTIN with a right check digit
  const save = (g, st) => c.run(`saveEntry({ type: 'out', no: 'D-9', date: srvToday(), party: 'Customer A', fac: 'Shop North', bgst: '${g}', bstate: '${st}', lines: [{ code: 'TK-1_M', pid: 'p1', size: 'M', qty: '1', rate: 500, loc: 'Shop North' }] })`);
  const bad = await save(gst('07ABCDE1234F1Z'), 'Gujarat'); ok(typeof bad === 'string' && /state code 07/.test(bad) && /Gujarat/.test(bad), String(bad));
  const none = await save(gst('24ABCDE1234F1Z'), '');
  const fine = await save(gst('24ABCDE1234F1Z'), 'Gujarat'); ok(typeof fine !== 'string' || !/GSTIN|state/.test(fine), 'a fitting state passes this check: ' + JSON.stringify(fine)); ok(typeof none === 'string' && /Choose the customer state/.test(none), String(none));
});
await test('R177: one GST invoice is not made for lines from facilities in different states (source check)', async () => {
  const s = src('entry.js'), i = s.indexOf('async function taxInvoice'), j = s.indexOf('invNoOf(t)', i), k = s.indexOf('different states', i);
  ok(k > i && k < j, 'the check runs before an invoice number is taken');
});
await test('R220 / R273 / R269 / R268: money columns and cards need the money right (source checks)', async () => {
  const v = src('views.js'), r = src('reports.js'), a = src('admin.js');
  ok(!/sv = seeMoney \|\| !isIn/.test(v), 'dispatch list and export: value only with money');
  ok(!/seeMoney \|\| ordSeg === 'so'/.test(v), 'orders: value only with money');
  ok(/canS\(ordSeg, 'a'\)\) return toast/.test(v), 'new order button checks the add right');
  ok(/seeMoney \? k\('SALES VALUE'/.test(r), 'dashboard sales value');
  ok(/SALES THIS MONTH<\/small><b>\$\{M \? inr0\(S\.value\) : '—'\}/.test(a), 'finance sales card');
});
await test('R273: Pending pieces does not stop on an order with no state and is never negative', async () => {
  const v = src('views.js'); ok(/V\.orderState\[o\.id\] \|\| \{ want: 0, got: 0 \}; return a \+ Math\.max\(0, s\.want - s\.got\)/.test(v));
});
await test('R239: with a facility chosen, Low stock also takes off the stock kept for orders', async () => {
  const c = await fresh(); seedBasics(c);
  c.api.setD({ txns: { i1: { id: 'i1', type: 'in', no: 'IN-1', date: '2026-12-01', party: 'Vendor A', lines: [{ pid: 'p1', size: 'M', qty: 10, loc: 'Shop North' }] } },
    so: { o1: { id: 'o1', no: 'SO-1', date: '2026-12-01', party: 'Customer A', status: 'open', lines: [{ pid: 'p1', size: 'M', qty: 8, rate: 500 }] } } });
  c.api.derive(); c.els.ovFac = { value: 'Shop North' }; c.els.ovQ = { value: '' }; c.els.ovSize = { value: '' };
  const rows = c.run(`ovRows(true)`), all = rows.find(x => x.k === 'p1|M');
  c.run(`inRange = () => true`);
  const one = c.run(`ovRows()`).find(x => x.k === 'p1|M');
  eq(all.st, 'low'); eq(one && one.st, 'low', 'facility view agrees with the all-facility view (10 in stock, 8 kept for an order, re-order level 5)');
});
await test('T105 / T121: opening stock is not put in the first facility without a word (source check)', async () => {
  const v = src('views.js'); ok(/Choose the storage facility for the opening stock\./.test(v)); ok(/no facility is given, so the opening stock goes to/.test(v));
});
await test('T61 / R255 / R256: file names use the server (India) date', async () => {
  for (const f of ['views.js', 'admin.js', 'reports.js', 'aging.js', 'entry.js', 'extras.js']) ok(!/[^a-zA-Z.v]today\(\)/.test(src(f).replace(/const today = \(\) =>/, '')), f + ' still uses the device date');
});
await test('R197: the full Excel export has orders, GST invoices, store and returns sheets', async () => {
  const a = src('admin.js'); for (const n of ['Purchase orders', 'Sales orders', 'GST invoices', 'Store items', 'Store entries', 'Returns']) ok(a.includes(`add('${n}'`), n);
});
await test('R176: Finance takes purchase returns off this month\'s vendor purchases', async () => {
  const a = src('admin.js'); ok(/PR = linesIn\(rg, '', \['pret'\]\)/.test(a) && /- PR\.reduce/.test(a));
});
done();
