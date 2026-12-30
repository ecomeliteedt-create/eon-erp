// Tests for the medium-severity fixes, group C (bug CSVs f11-f15). Made-up data only.
// Run: node --no-warnings tests/bugfix-med-c.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
import { makeYj } from './yj-harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const T = today();
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const drDoc = (date = T, x = {}) => ({ kind: 'dr', date, rows: [{ ch: 'DC-1', job: 'JC-7', party: 'Test Party', fab: 1.5, fus: 0.5, prn: 2, fresh: 40, total: 44 }], purchase: [{ party: 'Test Seller', type: 'Ink', details: 'Made-up item', qty: 2 }], ticks: ['k1', 'k7'], times: { start: '09:08', heat: '10:20', end: '21:00' }, notes: '', photos: [], ...x });

// ---------- F11-001: EDP-only company without the EDP screen right ----------
await test('EON-F11-001: a user with the EDP company but no EDP screen right does not read EDP reports', async () => {
  const a = await makeApp();
  a.seed('roles', 'stock', { name: 'Stock', rights: { in: 'vae', out: 'vae', dashboard: 'v' } });
  a.seed('ops', 'ed1', { name: 'Ops Ed', role: 'stock', cos: ['edp', 'chat', 'tasks'] });
  a.seed('edp', 'mc-' + T, { kind: 'mc', date: T, ticks: ['c1'] });
  const s = await a.call('GET', 'sync?since=0', null, 'ed1');
  eq(s.status, 200, 'sync answers');
  ok(!s.body.docs.some(d => d[0] === 'edp'), 'no EDP report in sync: ' + JSON.stringify(s.body.docs.map(d => d[0])));
  eq((await a.call('GET', 'doc/edp/mc-' + T, null, 'ed1')).status, 403, 'a single EDP report is refused');
});

await test('EON-F11-001: the same EDP-only user with the EDP view right still reads reports', async () => {
  const a = await makeApp();
  a.seed('roles', 'edpv', { name: 'EDP viewer', rights: { edp: 'v', dashboard: 'v' } });
  a.seed('ops', 'ed2', { name: 'Ops Ed Two', role: 'edpv', cos: ['edp', 'chat', 'tasks'] });
  a.seed('edp', 'mc-' + T, { kind: 'mc', date: T, ticks: ['c1'] });
  eq((await a.call('GET', 'doc/edp/mc-' + T, null, 'ed2')).status, 200, 'EDP report opens');
});

// ---------- F11-003 / F11-004: paused = active 0 for the Admin rules ----------
await test('EON-F11-003: an Admin cannot pause their own account with active 0', async () => {
  const a = await makeApp();
  a.seed('ops', 'boss', { name: 'Boss Two', role: 'admin', pin: 'x', salt: 's', active: true });
  const r = await a.write([{ col: 'ops', id: 'boss', data: { ...a.doc('ops', 'boss'), active: 0 } }], 'boss');
  eq(r.status, 403, 'own pause refused: ' + JSON.stringify(r.body));
  eq(a.doc('ops', 'boss').active, true, 'record unchanged');
});

await test('EON-F11-004: the last active Admin cannot be paused with active 0 (same as active false)', async () => {
  const a = await makeApp();
  a.seed('ops', 'boss', { name: 'Boss One', role: 'admin', pin: 'x', salt: 's', active: true });
  a.seed('ops', 'other', { name: 'Other One', role: 'staff', pin: 'x', salt: 's', active: true });
  const d = a.doc('ops', 'boss');
  eq((await a.write([{ col: 'ops', id: 'boss', data: { ...d, active: false } }])).status, 403, 'active false refused');
  const r = await a.write([{ col: 'ops', id: 'boss', data: { ...d, active: 0 } }]);
  eq(r.status, 403, 'active 0 refused: ' + JSON.stringify(r.body));
  eq(a.doc('ops', 'boss').active, true, 'still active');
});

// ---------- F11-005: store item removed with active 0 ----------
await test('EON-F11-005: staff with Store edit right cannot remove a store item with active 0', async () => {
  const a = await makeApp();
  a.seed('roles', 'storer', { name: 'Storer', rights: { store: 'vae', storemv: 'vae', dashboard: 'v' } });
  a.seed('ops', 'stf1', { name: 'Staff Store', role: 'storer', pin: 'x', salt: 's', cos: ['eon', 'chat', 'tasks'] });
  a.seed('store', 'it1', { name: 'Sample Item', active: true, rate: 10 });
  const item = a.doc('store', 'it1');
  eq((await a.write([{ col: 'store', id: 'it1', data: { ...item, active: 0 } }], 'stf1')).status, 403, 'active 0 refused');
  eq((await a.write([{ col: 'store', id: 'it1', data: { ...item, active: false } }], 'stf1')).status, 403, 'active false refused');
  eq(a.doc('store', 'it1').active, true, 'item still active');
});

// ---------- F11-007: pausing a user ends their sessions for good ----------
await test('EON-F11-007: a session made before a pause does not work after the user is made active again', async () => {
  const a = await makeApp();
  eq((await a.call('POST', 'ops/pin', { id: '', data: { name: 'Pause Zed', role: 'stock', pin: '2468' } })).status, 200);
  const id = a.DB.raw.prepare("SELECT id FROM docs WHERE col='ops' AND json_extract(data,'$.name')='Pause Zed'").get().id;
  a.env.DEV_USER = '';
  const li = await a.call('POST', 'login', { name: 'pause zed', pin: '2468', keep: true });
  eq(li.status, 200, 'signed in');
  const cookie = li.headers.get('set-cookie').split(';')[0];
  eq((await a.call('GET', 'me', null, null, { cookie })).status, 200, 'session works');
  a.env.DEV_USER = 'admin';
  eq((await a.write([{ col: 'ops', id, data: { ...a.doc('ops', id), active: false } }])).status, 200, 'paused');
  eq((await a.write([{ col: 'ops', id, data: { ...a.doc('ops', id), active: true } }])).status, 200, 'active again');
  a.env.DEV_USER = '';
  eq((await a.call('GET', 'me', null, null, { cookie })).status, 401, 'the old cookie stays dead');
});

// ---------- F11-008: sales returns carry a sale rate ----------
await test('EON-F11-008: a user without "see prices" gets no rate on a sales return line', async () => {
  const a = await makeApp();
  a.seed('roles', 'nomoney', { name: 'No money', rights: { out: 'vae', sret: 'vae', dashboard: 'v' } });
  a.seed('ops', 'nm1', { name: 'No Money One', role: 'nomoney', pin: 'x', salt: 's', cos: ['eon', 'chat', 'tasks'] });
  a.seed('txns', 'so-ret', { type: 'sret', date: T, party: 'Sample Party', lines: [{ pid: 'p1', size: 'M', qty: 1, rate: 777, loc: 'Main' }] });
  a.seed('txns', 'so-out', { type: 'out', date: T, party: 'Sample Party', lines: [{ pid: 'p1', size: 'M', qty: 1, rate: 999, loc: 'Main' }] });
  const s = await a.call('GET', 'sync?since=0', null, 'nm1');
  const ret = s.body.docs.find(d => d[0] === 'txns' && d[1] === 'so-ret'), out = s.body.docs.find(d => d[0] === 'txns' && d[1] === 'so-out');
  ok(ret && out, 'both challans sent');
  eq(JSON.parse(ret[2]).lines[0].rate, undefined, 'sales return rate left out');
  eq(JSON.parse(out[2]).lines[0].rate, undefined, 'dispatch rate left out (as before)');
});

// ---------- F12-005: a PIN saved from an old copy of the user ----------
await test('EON-F12-005: a PIN saved from an old copy is refused after someone else changed the user', async () => {
  const a = await makeApp();
  eq((await a.call('POST', 'ops/pin', { id: '', data: { name: 'Stale Copy', role: 'stock', pin: '1357' } })).status, 200, 'user made');
  const id = a.DB.raw.prepare("SELECT id FROM docs WHERE col='ops' AND json_extract(data,'$.name')='Stale Copy'").get().id;
  const at0 = a.DB.raw.prepare("SELECT at FROM docs WHERE col='ops' AND id=?").get(id).at;
  // another admin pauses the user (a normal save) after this copy was read
  a.DB.raw.prepare("UPDATE docs SET at = ? WHERE col='ops' AND id=?").run(at0 + 5000, id);
  const pause = await a.write([{ col: 'ops', id, data: { ...a.doc('ops', id), active: false }, base: at0 + 5000 }]);
  eq(pause.status, 200, 'pause saved');
  const stale = await a.call('POST', 'ops/pin', { id, base: at0, data: { ...a.doc('ops', id), name: 'Stale Copy', pin: '2468', active: true } });
  eq(stale.status, 409, 'stale PIN save refused: ' + JSON.stringify(stale.body));
  eq(a.doc('ops', id).active, false, 'the pause is kept');
});

// ---------- F12-007: the activity log is add-only ----------
await test('EON-F12-007: an Admin cannot edit or delete an activity log line, and a client cannot add an access line', async () => {
  const a = await makeApp();
  a.seed('log', 'l-1', { act: 'Sample entry', qty: 0, by: 'op:x', at: 1 });
  eq((await a.write([{ col: 'log', id: 'l-1', data: { act: 'Changed', qty: 0, by: 'op:x', at: 1 } }], 'admin')).status, 403, 'admin edit refused');
  eq((await a.write([{ col: 'log', id: 'l-1', del: true }], 'admin')).status, 403, 'admin delete refused');
  eq(a.doc('log', 'l-1').act, 'Sample entry', 'line kept');
  a.seed('roles', 'stock', { name: 'Stock', rights: { dashboard: 'v', in: 'va' } });
  a.seed('ops', 'stf2', { name: 'Staff Log', role: 'stock', pin: 'x', salt: 's', cos: ['eon', 'chat', 'tasks'] });
  eq((await a.write([{ col: 'log', id: 'l-2', data: { act: 'Company access of X: Admin', qty: 0, by: 'op:boss', kind: 'access', at: 1 } }], 'stf2')).status, 403, 'fake access line refused');
  eq((await a.write([{ col: 'log', id: 'l-3', data: { act: 'Sold 2 pieces', qty: 2, at: 1 } }], 'stf2')).status, 200, 'an ordinary line can be added');
});

// ---------- F14-004: row total with a half-cent rounding ----------
await test('EON-F14-004: a row whose total is the app-rounded sum (0.125 + 0 + 0 + 0 shown as 0.13) is accepted', async () => {
  const a = await makeApp();
  const r = await a.write([{ col: 'edp', id: 'dr-' + T, data: drDoc(T, { rows: [{ ch: 'DC-1', job: 'JC-7', party: 'Test Party', fab: 0.125, fus: 0, prn: 0, fresh: 0, total: 0.13 }] }) }]);
  eq(r.status, 200, 'accepted: ' + JSON.stringify(r.body));
  // a second report on another day: the first one is saved, so a save without its base is refused as a conflict (F14-002)
  const yest = new Date(Date.now() - 86400000 * 2).toISOString().slice(0, 10);
  const bad = await a.write([{ col: 'edp', id: 'dr-' + yest, data: drDoc(yest, { rows: [{ ch: 'DC-1', job: 'JC-7', party: 'Test Party', fab: 0.125, fus: 0, prn: 0, fresh: 0, total: 0.2 }] }) }]);
  eq(bad.status, 400, 'a real difference is still refused');
});

// ---------- F14-005: add-only user cannot replace an EDP photo ----------
await test('EON-F14-005: an add-only EDP user cannot replace a photo that is already on their saved report', async () => {
  const a = await makeApp();
  a.seed('roles', 'adder', { name: 'Adder', rights: { edp: 'va', dashboard: 'v' } });
  a.seed('ops', 'adder', { name: 'Adder One', role: 'adder', pin: 'x', salt: 's', cos: ['edp', 'chat', 'tasks'] });
  a.seed('edp', 'dr-' + T, { ...drDoc(T, { photos: [1] }), by: 'op:adder' });
  a.seed('att', 'edp-dr-' + T + '-1', { img: PNG, at: 1 });
  const r = await a.write([{ col: 'att', id: 'edp-dr-' + T + '-1', data: { img: PNG, at: 2 } }], 'adder');
  eq(r.status, 403, 'replace refused: ' + JSON.stringify(r.body));
  eq(a.doc('att', 'edp-dr-' + T + '-1').at, 1, 'photo kept');
});

// ---------- F15-004: godown switch-off counts grey pieces by their rack ----------
await test('F15-004: a godown with a grey piece on its rack cannot be switched off (partial rack move)', async () => {
  const yj = await makeYj();
  const { api, S } = yj;
  const D1 = '2026-10-05';
  const f = await yj.fx.lot({ tps: [5000, 5000], challan_no: 'FX-GD', date: D1 });
  const g = await api('POST', 'godowns', { name: 'Sample Godown T2', address: 'Sample Road' }); eq(g.status, 200, 'godown made');
  const rk = await api('POST', 'racks', { godown_id: g.body.id, name: 'T-1' }); eq(rk.status, 200, 'rack made');
  eq((await api('POST', 'grey/' + f.id + '/rack', { rack_id: rk.body.id, tp_ids: [f.tp_ids[0]] }, 'godown')).status, 200, 'one piece moved');
  const off = await api('POST', 'godowns/' + g.body.id + '/active', { active: false }, 'owner');
  eq(off.status, 409, 'switch-off refused: ' + JSON.stringify(off.body));
  eq((await api('POST', 'godowns/' + g.body.id + '/active', { active: true }, 'owner')).status, 200, 'still switchable on');
  void S;
});

// ---------- F12-004 / F11-002 / F11-006 / F11-009 / F13-002 / F14-006 / F15-007: not changed (see report) ----------

// ---------- client code: run the real file in a sandbox with stubs (no browser) ----------
// anyStub: any property or call returns another stub, so top-level setup code runs without a DOM.
function anyStub(extra = {}) {
  const f = function () { return p; };
  const p = new Proxy(f, {
    get(_t, k) { if (k in extra) return extra[k]; if (k === Symbol.toPrimitive) return () => ''; if (k === 'then') return undefined; if (k === 'innerHTML' || k === 'value' || k === 'textContent') return ''; if (k === 'checked' || k === 'hidden' || k === 'disabled') return false; if (k === 'length') return 0; return p; },
    set() { return true; }, apply() { return p; }, construct() { return p; }
  });
  return p;
}
function sandbox(file, ctx) {
  const src = readFileSync(path.join(root, file), 'utf8');
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: file });
  return ctx;
}

await test('F13-003: the bell counts a SKU low when stock kept for orders takes it under the reorder level', () => {
  // only notes() is loaded (the file itself needs the whole app at start-up)
  const src = readFileSync(path.join(root, 'public/js/extras.js'), 'utf8');
  const fn = src.slice(src.indexOf('function notes() {'), src.indexOf('let NN = [];'));
  ok(fn.length > 500, 'notes() found in extras.js');
  const sku = { k: 'SKU1', on: true, p: { reorder: 5, name: 'Sample Shirt' }, pid: 'P1', s: 'M' };
  const V = { skus: [sku], active: new Set(['SKU1']), txns: [], orderState: {}, stock: { 'SKU1|Main': 10 }, vt: { SKU1: 10 }, reserved: { SKU1: 8 }, fac: ['Main'], tin: {}, tout: {}, dmg: {}, skuBy: {} };
  const ctx = { console, Date, Math, JSON, Set, Map, String, Number, Array, Object, Error, V, myFacs: ['Main'], admin: false, me: 'op:x', D: { seen: {}, team: {}, so: {}, po: {}, ops: {}, txns: {} }, sess: null, OVF: {}, ovSeg: '', location: { hash: '' }, TK: { ready: false }, tcNotes: undefined, srvToday: () => T, live: () => false, TYPE: {}, lsGet: (k, d) => d, erpSeen: 0,
    vtOf: k => V.vt[k] || 0, freeQty: k => (V.vt[k] || 0) - (V.reserved[k] || 0), reorderOf: p => p.reorder, status: () => 'ok', tabOK: () => true, canS: () => true, lowLimit: () => 0, ordLate: () => false, V2: null };
  vm.createContext(ctx);
  const N = vm.runInContext('(function(){ ' + fn + ' return notes(); })()', ctx);
  const low = N.filter(n => /low on stock/.test(n.t));
  eq(low.length, 1, 'one SKU reported low: ' + JSON.stringify(N.map(n => n.t)));
});

// ---------- F14-003: unsaved EDP drafts are removed on sign-out ----------
await test('F14-003: sign-out removes the unsaved EDP draft key (erpEdpDraft), other keys stay', async () => {
  const store = { erpEdpDraft: '{"dr-x":{}}', erpOp: 'op1', other: 'keep' };
  const removed = [];
  const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { removed.push(k); delete store[k]; } };
  const ctx = { console, Date, Math, JSON, Set, Map, String, Number, Array, Object, RegExp, Promise, Error, Symbol, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, navigator: {}, location: { reload() {}, protocol: 'https:', hash: '' }, addEventListener() {}, removeEventListener() {}, fetch: async () => ({}), indexedDB: undefined, document: anyStub(), localStorage: { getItem: ls.getItem, setItem: ls.setItem, removeItem: ls.removeItem, key: () => null, get length() { return Object.keys(store).length; } }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  // Object.keys(localStorage) must list the stored keys: give the stub real own keys
  Object.defineProperty(ctx, 'localStorage', { value: new Proxy({ ...ls }, { ownKeys: () => Object.keys(store), getOwnPropertyDescriptor: (t, k) => (k in store ? { value: store[k], enumerable: true, configurable: true, writable: true } : undefined), get: (t, k) => (k in ls ? ls[k] : store[k]) }) });
  ctx.window = ctx;
  sandbox('public/js/cf-shim.js', ctx);
  ok(typeof ctx.cfLogout === 'function', 'cfLogout defined');
  await ctx.cfLogout();
  ok(removed.includes('erpEdpDraft'), 'draft key removed: ' + JSON.stringify(removed));
  ok(!removed.includes('other'), 'other keys kept');
});

// ---------- F15-006: select-all on Finish Stock takes only the rows on screen ----------
await test('F15-006: select-all on Finish Stock picks only the rolls shown under the chip', async () => {
  const screens = {};
  const rows = [
    { id: 'R1', roll_no: 'R-1', status_label: 'Free', quality_name: 'Q', colour: 'C', design_no: 'D', grade_label: 'A', mtr: 10, age: 5, barcode: 'b1', godown_name: 'G', rack_name: 'K', lot: 'L1', finish_date: T, value: 1, godown_id: 'g', rack_id: 'k' },
    { id: 'R2', roll_no: 'R-2', status_label: 'Booked', quality_name: 'Q', colour: 'C', design_no: 'D', grade_label: 'A', mtr: 10, age: 5, barcode: 'b2', godown_name: 'G', rack_name: 'K', lot: 'L1', finish_date: T, value: 1, godown_id: 'g', rack_id: 'k' },
  ];
  const YJ = anyStub({ screen: (name, def) => { screens[name] = def; }, get: async () => ({ rows }), lib: async () => ({}), boot: {}, hit: () => true });
  const ctx = { console, Date, Math, JSON, Set, Map, String, Number, Array, Object, Promise, Intl, RegExp, setTimeout: () => 0, clearTimeout() {}, YJ, esc: x => String(x ?? ''), document: anyStub(), localStorage: { getItem: () => null, setItem() {} } };
  ctx.window = ctx;
  sandbox('public/js/yj/inventory.js', ctx);
  const def = screens['inventory/finish'];
  ok(def && typeof def.render === 'function', 'finish screen registered');
  const st = { chip: 'Free', view: 'rolls', q: '', quality: '', colour: '', grade: '', rack: '', age: '', period: 'all', sel: {} };
  let handler = null;
  const el = anyStub({ addEventListener(type, f) { if (type === 'change') handler = f; }, querySelectorAll: () => [] });
  await def.render(el, { state: st, query: {}, actions() {}, draw() {}, pgr: { pg: 1 } });
  eq(typeof handler, 'function', 'change handler attached');
  handler({ target: { dataset: { selall: '1' }, checked: true } });
  eq(Object.keys(st.sel).sort(), ['R1'], 'only the Free roll is picked');
});

done();
