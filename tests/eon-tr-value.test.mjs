// Transfer value: a "Value per piece" on each transfer line (cost by default), saved before tax on the line (rate),
// IGST on a transfer to another state, CGST+SGST for the same state under another GSTIN, none for the same GSTIN.
// Made-up data only (Test Kurta, Shop North / South / West / East). Run: node --no-warnings tests/eon-tr-value.test.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { makeApp, test, eq, ok, done, today } from './harness.mjs';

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


const GJ = '24AAAAA0000A1Z5', MH = '27AAAAA0000A1Z5', GJ2 = '24BBBBB0000B1Z5';
const SETT = { facs: ['Shop North', 'Shop South', 'Shop West', 'Shop East'], gstSlab: true, incl: true /* sales rates include GST: a transfer value still does not */, company: 'Test Co', state: 'Gujarat', gstin: GJ,
  facInfo: { 'Shop North': { type: 'own', state: 'Gujarat', gstin: GJ }, 'Shop South': { type: 'own', state: 'Gujarat' }, 'Shop West': { type: 'own', state: 'Maharashtra', gstin: MH }, 'Shop East': { type: 'own', state: 'Gujarat', gstin: GJ2 } } };
const PROD = { p1: { id: 'p1', code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'], loc: 'Shop North', hsn: '6204' }, p2: { id: 'p2', code: 'TS-2', name: 'Test Shirt', sizes: ['M'], loc: 'Shop North', hsn: '6205' } };
function seed(txns = {}) {
  const c = load(); c.api.resetD();
  c.api.setD({ settings: { main: SETT }, products: PROD, costs: { p1: { buy: { M: 120, L: 130 } } } /* p2: no cost known */,
    txns: { i1: { id: 'i1', type: 'in', no: 'IN-1', date: '2026-12-01', party: 'Opening stock', lines: [{ pid: 'p1', size: 'M', qty: 100, loc: 'Shop North' }, { pid: 'p2', size: 'M', qty: 100, loc: 'Shop North' }] }, ...txns } });
  c.api.derive(); return c;
}
const gst = (c, fac = '') => c.run(`REPORTS.find(r => r.id === 'gst')`).run(['2026-12-01', '2026-12-31'], fac);
const tr = (id, to, rate, pid = 'p1') => ({ id, type: 'tr', no: 'TR-' + id, date: '2026-12-05', lines: [{ pid, size: 'M', qty: 10, loc: 'Shop North', to, ...(rate != null ? { rate } : {}) }] });
const n = v => Math.round(+String(v).replace(/[^0-9.-]/g, '') * 100);
const LABEL = 'Transfers between facilities without tax value (inter-state and same-state): ';
const J = v => JSON.parse(JSON.stringify(v));

await test('form: the value box is pre-filled with the item cost; no cost known: empty', async () => {
  const c = seed();
  eq(c.run(`TYPE.tr.rate`), 'value'); eq(c.run(`showRate('tr')`), true, 'box shown to a user who sees prices');
  eq(c.run(`E.type = 'tr'; var l1 = blankLine(); defaults(l1, V.skuBy['tk-1-m'] || V.skus.find(o => o.pid === 'p1' && o.s === 'M')); l1.rate`), 120, 'cost of Test Kurta M');
  eq(c.run(`var l2 = blankLine(); defaults(l2, V.skus.find(o => o.pid === 'p2')); l2.rate`), '', 'no cost: empty box');
  eq(c.run(`unitCost('p1', 'M')`), 120, 'same source as the stock valuation');
});

await test('role without the "see prices" right: no box, no pre-filled cost, no value in the view', async () => {
  const c = seed({ t1: tr('t1', 'Shop West', 400) });
  c.run(`seeMoney = false`);
  eq(c.run(`showRate('tr')`), false, 'box hidden');
  eq(c.run(`E.type = 'tr'; var l3 = blankLine(); defaults(l3, V.skus.find(o => o.pid === 'p1' && o.s === 'M')); l3.rate`), '', 'nothing pre-filled');
  ok(!/Rate|Amount/.test(c.run(`lineTable(D.txns.t1)`)), 'view: no rate columns');
  c.run(`seeMoney = true`);
  ok(/Rate/.test(c.run(`lineTable(D.txns.t1)`)), 'with the right: rate columns');
  ok(!/Rate/.test(c.run(`D.txns.t0 = ${JSON.stringify(tr('t0', 'Shop West'))}; lineTable(D.txns.t0)`)), 'an old transfer without a value: no empty rate columns');
});

await test('another state: taxable value, IGST at the item rate, total (value is before tax even when sales rates include GST)', async () => {
  const c = seed();
  const t = J(c.run(`(() => { const t = trTax([{ pid: 'p1', qty: 10, rate: 400, loc: 'Shop North', to: 'Shop West' }]); return { ...t, g: [...t.g] }; })()`));
  eq([t.tx, t.i, t.c, t.total, t.g], [4000, 200, 0, 4200, [5]], '4000 + IGST 5% 200 = 4200');
  const h = c.run(`trTaxHtml([{ pid: 'p1', qty: 10, rate: 400, loc: 'Shop North', to: 'Shop West' }])`);
  ok(/Taxable value/.test(h) && /IGST<\/span> 5%/.test(h) && /Total/.test(h) && !/CGST/.test(h), h);
  const hi = J(c.run(`(() => { const t = trTax([{ pid: 'p1', qty: 1, rate: 3000, loc: 'Shop North', to: 'Shop West' }]); return [t.i, [...t.g]]; })()`));
  eq(hi, [540, [18]], 'above the slab limit: 18% (gstOf, value taken as before tax)');
});

await test('same state and same GSTIN: "Same state: no GST on this transfer"; another GSTIN in the state: CGST + SGST', async () => {
  const c = seed();
  eq(c.run(`trSupply('Shop North', 'Shop South')`), ''); eq(c.run(`trSupply('Shop North', 'Shop West')`), 'i'); eq(c.run(`trSupply('Shop North', 'Shop East')`), 'c');
  eq(c.run(`trTaxHtml([{ pid: 'p1', qty: 10, rate: 400, loc: 'Shop North', to: 'Shop South' }])`), '<span>Same state: no GST on this transfer</span>');
  const h = c.run(`trTaxHtml([{ pid: 'p1', qty: 10, rate: 400, loc: 'Shop North', to: 'Shop East' }])`);
  ok(/CGST/.test(h) && /SGST/.test(h) && !/IGST/.test(h), h);
  const t = J(c.run(`(() => { const t = trTax([{ pid: 'p1', qty: 10, rate: 400, loc: 'Shop North', to: 'Shop East' }]); return [t.tx, t.c, t.i, t.total]; })()`));
  eq(t, [4000, 100, 0, 4200]);
});

await test('GST summary by HSN: inter-state transfer value counted as tax-exclusive; same state stays out; no value: counted as without value', async () => {
  const res = gst(seed({ t1: tr('t1', 'Shop West', 400), t2: tr('t2', 'Shop South', 400), t3: tr('t3', 'Shop West', null, 'p2'), t4: tr('t4', 'Shop West', 0, 'p2') }));
  eq(res.rows.length, 1, 'one row: ' + JSON.stringify(res.rows));
  const r = res.rows[0];
  eq([r[0], r[1], r[2], n(r[3]), n(r[4]), n(r[5]), n(r[6]), n(r[7])], ['6204', '5%', 10, 400000, 0, 0, 20000, 420000], 'taxable 4000 (not 4000 / 1.05), IGST 200, total 4200');
  ok(res.note.includes(LABEL + '2'), res.note); ok(res.note.includes('TR-t3') && res.note.includes('TR-t4'), 'named');
});

await test('the screen text has Hindi and Gujarati', async () => {
  const s = readFileSync(path.join(root, 'public/js/i18n.js'), 'utf8');
  for (const t of ['Value per piece ₹', 'Same state: no GST on this transfer', 'No cost known for a line: type a value, or leave it empty.', 'IGST', 'Taxable value', 'Total'])
    ok(s.split('\n').some(l => l.trim().startsWith(JSON.stringify(t + '|').slice(0, -1)) && l.split('|').length === 3), t);
});

// ---------- server ----------
const T = today();
async function app() {
  const a = await makeApp();
  a.seed('settings', 'main', SETT); a.seed('products', 'p1', PROD.p1); a.seed('costs', 'p1', { buy: { M: 120 } });
  a.seed('txns', 'i1', { type: 'in', no: 'IN-1', date: T, party: 'Opening stock', status: 'ok', lines: [{ pid: 'p1', size: 'M', qty: 100, loc: 'Shop North' }], at: 1 });
  a.seed('roles', 'godown', { name: 'Godown', rights: { dashboard: 'v', overview: 'v', tr: 'vae' }, money: false }); a.seed('ops', 'godown', { name: 'Godown User', role: 'godown' });
  a.seed('roles', 'acct', { name: 'Accounts', rights: { dashboard: 'v', overview: 'v', tr: 'vae' }, money: true }); a.seed('ops', 'acct', { name: 'Accounts User', role: 'acct' });
  return a;
}
const trDoc = (no, lines) => ({ type: 'tr', no, date: T, party: '', ref: '', note: '', status: 'ok', at: Date.now(), lines });
const ln = (rate, o = {}) => ({ pid: 'p1', size: 'M', qty: 5, loc: 'Shop North', to: 'Shop West', ...(rate !== undefined ? { rate } : {}), ...o });
const save = (a, who, id, doc) => a.write([{ col: 'txns', id, data: doc }], who);

await test('server: a value is saved on the line; a line without a value saves too', async () => {
  const a = await app();
  eq((await save(a, 'admin', 't1', trDoc('TR-1', [ln(450.5)]))).status, 200); eq(a.doc('txns', 't1').lines[0].rate, 450.5);
  eq((await save(a, 'acct', 't2', trDoc('TR-2', [ln()]))).status, 200, 'no value'); ok(!('rate' in a.doc('txns', 't2').lines[0]), 'nothing made up');
  eq((await save(a, 'acct', 't3', trDoc('TR-3', [ln(0)]))).status, 200, 'zero is allowed');
});

await test('server validation: a number, 0 or more, not too large', async () => {
  const a = await app(); let i = 0;
  for (const bad of [-1, 'abc', '400', 1e7 + 1, 1e12, {}]) { const r = await save(a, 'admin', 'b' + (++i), trDoc('TR-B' + i, [ln(bad)])); eq(r.status, 400, JSON.stringify(bad) + ' ' + JSON.stringify(r.body)); ok(!a.doc('txns', 'b' + i), 'not saved'); }
  eq((await save(a, 'admin', 'g1', trDoc('TR-G1', [ln(1e7)]))).status, 200, 'the upper limit itself');
});

await test('server: a user without "see prices" never reads the value and cannot set or change it', async () => {
  const a = await app();
  eq((await save(a, 'admin', 't1', trDoc('TR-1', [ln(450)]))).status, 200);
  const sync = await a.call('GET', 'sync?since=0', null, 'godown'), d = sync.body.docs.find(x => x[0] === 'txns' && x[1] === 't1');
  ok(d, 'the transfer is sent'); ok(!String(d[2]).includes('450') && !String(d[2]).includes('"rate"'), 'without the value: ' + d[2]);
  ok(!sync.body.docs.some(x => x[0] === 'costs'), 'and no costs');
  { const s2 = String((await a.call('GET', 'sync?since=0', null, 'acct')).body.docs.find(x => x[0] === 'txns' && x[1] === 't1')[2]); ok(s2.includes('"rate":450'), 'a user with the right reads it: ' + s2); }
  const r = await save(a, 'godown', 't9', trDoc('TR-9', [ln(999)])); eq(r.status, 200, JSON.stringify(r.body));
  ok(!('rate' in a.doc('txns', 't9').lines[0]), 'a value sent by this user is not kept, and no cost is filled in');
  ok(!JSON.stringify(r.body).includes('999') && !JSON.stringify(r.body).includes('"rate"'), 'nothing back either');
  const e = await save(a, 'godown', 't1', { ...a.doc('txns', 't1'), note: 'edited', lines: [ln(undefined)] }); eq(e.status, 200, JSON.stringify(e.body));
  eq(a.doc('txns', 't1').lines[0].rate, 450, 'an edit by this user keeps the stored value'); eq(a.doc('txns', 't1').note, 'edited');
});

await test('server: an old transfer without a value is still read and re-saved', async () => {
  const a = await app();
  a.seed('txns', 'o1', trDoc('TR-OLD', [ln()]));
  eq((await save(a, 'admin', 'o1', { ...a.doc('txns', 'o1'), note: 'checked' })).status, 200);
  ok(!('rate' in a.doc('txns', 'o1').lines[0]));
});

done();
