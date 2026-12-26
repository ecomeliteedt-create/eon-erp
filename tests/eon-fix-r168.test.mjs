// R168: a damaged sales return is not sellable. One rule (stockLoc) puts it in Damaged everywhere: Stock Overview,
// Piece Tracking, the stock ledger, valuation and the server stock guard. Old saved entries (condition Damaged with a
// facility in loc) follow the same rule with no data change. Made-up data only (Test Kurta, Shop North, Shop South).
// Run: node --no-warnings tests/eon-fix-r168.test.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { makeApp, test, eq, ok, done, today } from './harness.mjs';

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

function seedBasics(c) {
  c.api.resetD();
  c.api.setD({
    settings: { main: { facs: ['Shop North', 'Shop South'], company: 'Test Co' } },
    products: { p1: { id: 'p1', code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'], loc: 'Shop North', hsn: '6204' } },
    costs: { p1: { buy: { M: 100, L: 100 } } },
  });
}
// 5 pieces bought (IDs 1..5), 3 sold (1, 2, 3). Piece 1 comes back damaged in an OLD saved entry (condition Damaged,
// loc still the facility), piece 2 comes back damaged in a new entry (loc Damaged, facility in rf), piece 3 comes back good.
const TXNS = {
  i1: { id: 'i1', type: 'in', no: 'IN-1', date: '2026-12-01', at: 1, party: 'Vendor A', lines: [{ pid: 'p1', size: 'M', qty: 5, loc: 'Shop North', ser: [1, 2, 3, 4, 5] }] },
  o1: { id: 'o1', type: 'out', no: 'D-1', date: '2026-12-02', at: 2, party: 'Customer A', lines: [{ pid: 'p1', size: 'M', qty: 3, rate: 500, loc: 'Shop North', ser: [1, 2, 3] }] },
  r1: { id: 'r1', type: 'sret', no: 'RET-1', date: '2026-12-03', at: 3, party: 'Customer A', lines: [{ pid: 'p1', size: 'M', qty: 1, rate: 500, loc: 'Shop North', cond: 'Damaged', ser: [1] }] },
  r2: { id: 'r2', type: 'sret', no: 'RET-2', date: '2026-12-04', at: 4, party: 'Customer A', lines: [{ pid: 'p1', size: 'M', qty: 1, rate: 500, loc: 'Damaged', rf: 'Shop North', cond: 'Damaged', ser: [2] }] },
  r3: { id: 'r3', type: 'sret', no: 'RET-3', date: '2026-12-05', at: 5, party: 'Customer A', lines: [{ pid: 'p1', size: 'M', qty: 1, rate: 500, loc: 'Shop South', cond: 'Good', ser: [3] }] },
};
const client = async () => { const c = await load(); seedBasics(c); c.api.setD({ txns: JSON.parse(JSON.stringify(TXNS)), txnprice: { i1: { rates: [100], extra: 0 } } }); c.api.derive(); return c; };

await test('R168 rule: stockLoc puts a damaged sales return in Damaged, whatever loc was saved; everything else keeps its loc', async () => {
  const c = await load();
  eq(c.run(`stockLoc({ type: 'sret' }, { cond: 'Damaged', loc: 'Shop North' })`), 'Damaged', 'old entry');
  eq(c.run(`stockLoc({ type: 'sret' }, { cond: 'Damaged', loc: 'Damaged', rf: 'Shop North' })`), 'Damaged', 'new entry');
  eq(c.run(`stockLoc({ type: 'sret' }, { cond: 'Good', loc: 'Shop South' })`), 'Shop South', 'good return');
  eq(c.run(`stockLoc({ type: 'sret' }, { loc: 'Shop South' })`), 'Shop South', 'no condition saved = good');
  eq(c.run(`stockLoc({ type: 'in' }, { cond: 'Damaged', loc: 'Shop North' })`), 'Shop North', 'only sales returns');
  eq(c.run(`JSON.stringify(eff({ type: 'sret' }, { cond: 'Damaged', loc: 'Shop North', qty: 2 }))`), '[["Damaged",2]]', 'eff follows the rule');
});

await test('R168 Stock Overview: damaged returns are in Damaged, sellable stock does not rise, a good return goes to its facility', async () => {
  const c = await client();
  eq(c.run(`V.stock['p1|M|Shop North']`), 2, 'Shop North sellable: 5 in, 3 out, no damaged return added');
  eq(c.run(`V.stock['p1|M|Shop South']`), 1, 'the good return is in Shop South');
  eq(c.run(`V.stock['p1|M|Damaged']`), 2, 'both damaged returns are in Damaged');
  eq(c.run(`V.dmg['p1|M']`), 2, 'Damaged column');
  eq(c.run(`V.vt['p1|M']`), 3, 'sellable total');
  c.els.ovFac = { value: '' }; c.els.ovQ = { value: '' }; c.els.ovSize = { value: '' };
  const row = c.run(`ovRows(true)`).find(x => x.k === 'p1|M');
  eq(row.qty, 3, 'Stock Overview quantity'); eq(row.dmg, 2, 'Stock Overview damaged');
  eq(c.run(`(V.layers['p1|M'] || []).reduce((a, x) => a + x.q, 0)`), 3, 'valuation layers hold sellable pieces only');
});

await test('R168 Piece Tracking agrees with Stock Overview: the same pieces are damaged, none is a duplicate', async () => {
  const c = await client();
  eq(c.run(`[1, 2, 3, 4, 5].map(n => V.pc[n].st + '@' + V.pc[n].loc).join(' ')`), 'dmg@Damaged dmg@Damaged in@Shop South in@Shop North in@Shop North', 'state and place of each piece');
  for (const loc of ['Shop North', 'Shop South', 'Damaged'])
    eq(c.run(`(V.pcPool['p1|M|${loc}'] || []).length`), c.run(`V.stock['p1|M|${loc}']`), 'pieces = stock at ' + loc);
});

await test('R168 reports and ledger: the damaged stock report and the item ledger use the same place', async () => {
  const c = await client();
  const rep = c.run(`REPORTS.find(r => r.id === 'damaged').run()`);
  ok(JSON.stringify(rep).includes('TK-1'), 'the damaged stock report lists the SKU');
  eq(c.run(`let n = 0; V.txns.forEach(t => (t.lines || []).forEach(l => eff(t, l).forEach(([loc, q]) => { if (loc === 'Shop North') n += q; }))); n`), 2, 'ledger balance of Shop North');
});

/* ---------- server ---------- */
const T = today();
const line = (qty, loc, extra = {}) => ({ code: 'TK-1_M', pid: 'p1', size: 'M', qty, loc, rate: 100, ...extra });
const txn = (type, no, lines, extra = {}) => ({ type, no, date: T, party: 'Test Party', status: 'ok', lines, ...extra });
const server = async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('products', 'p1', { code: 'TK-1', name: 'Test Kurta', sizes: ['M'], active: true });
  return a;
};

await test('R168 server: a damaged sales return (old entry, loc = facility) cannot be sold as sellable stock', async () => {
  const a = await server();
  a.seed('txns', 'r1', txn('sret', 'RET-1', [line(2, 'Main', { cond: 'Damaged' })]));
  const r = await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line(1, 'Main')]) }]);
  eq(r.status, 400, 'the sale is refused: ' + JSON.stringify(r.body));
  ok(/Not enough stock/.test(JSON.stringify(r.body)), 'with the stock message');
  eq(a.doc('txns', 'o1'), null, 'nothing was saved');
});

await test('R168 server: a damaged sales return saved in Damaged cannot be sold either; a good one can, from its facility only', async () => {
  const a = await server();
  a.seed('txns', 'r2', txn('sret', 'RET-2', [line(1, 'Damaged', { cond: 'Damaged', rf: 'Main' })]));
  a.seed('txns', 'r3', txn('sret', 'RET-3', [line(1, 'Second', { cond: 'Good' })]));
  let r = await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line(1, 'Main')]) }]);
  eq(r.status, 400, 'no sellable stock at Main');
  r = await a.write([{ col: 'txns', id: 'o2', data: txn('out', 'D-2', [line(1, 'Second')]) }]);
  eq(r.status, 200, 'the good return is sold from Second: ' + JSON.stringify(r.body));
});

await test('R168 server: saving a damaged return then selling it is refused; the damaged piece can still leave Damaged', async () => {
  const a = await server();
  let r = await a.write([{ col: 'txns', id: 'r1', data: txn('sret', 'RET-1', [line(1, 'Main', { cond: 'Damaged' })]) }]);
  eq(r.status, 200, 'the return is saved: ' + JSON.stringify(r.body));
  r = await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line(1, 'Main')]) }]);
  eq(r.status, 400, 'not sellable');
  r = await a.write([{ col: 'txns', id: 'p1', data: txn('pret', 'PR-1', [line(1, 'Damaged')]) }]);
  eq(r.status, 200, 'it can go back to the vendor from Damaged: ' + JSON.stringify(r.body));
});

await test('R168 server: the in-database guard (two devices at once) counts a damaged return in Damaged too', async () => {
  const a = await server();
  a.seed('txns', 'i1', txn('in', 'IN-1', [line(1, 'Main')]));
  a.seed('txns', 'r1', txn('sret', 'RET-1', [line(1, 'Main', { cond: 'Damaged' })]));
  // another device sells the one sellable piece after this request has read the stock, before its save runs
  const prep = a.DB.prepare; let raced = 0;
  a.DB.prepare = sql => { if (!raced && /WITH k\(pid, size, loc, b\)/.test(sql)) { raced = 1; a.seed('txns', 'ox', txn('out', 'D-X', [line(1, 'Main')])); } return prep(sql); };
  const r = await a.write([{ col: 'txns', id: 'o1', data: txn('out', 'D-1', [line(1, 'Main')]) }]);
  a.DB.prepare = prep;
  eq(raced, 1, 'the guard ran');
  ok(r.status !== 200, 'the second sale is refused (status ' + r.status + ')');
  eq(a.doc('txns', 'o1'), null, 'nothing was saved');
});

done();
