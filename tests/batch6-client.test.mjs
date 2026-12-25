// Tests for the batch 6 client fixes: a damaged sales return goes to Damaged (keeping its facility), and the store
// fallback buy rate is the latest priced entry. Loads public/js/returns.js and public/js/store.js into a sandbox with stubs.
// Made-up data only. Run: node --no-warnings tests/batch6-client.test.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { test, eq, ok, done } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => readFileSync(path.join(root, 'public/js', f), 'utf8');
// Any DOM object: every property and call returns another stub, so top-level setup code runs without a browser.
function stub() {
  const f = function () { return p; };
  const p = new Proxy(f, { get(t, k) { if (k === Symbol.toPrimitive) return () => ''; if (k === 'then') return undefined; if (k === 'innerHTML' || k === 'value' || k === 'textContent') return ''; return p; }, set() { return true; }, apply() { return p; }, construct() { return p; } });
  return p;
}
function sandbox(extra = {}) {
  const ctx = { console, Date, Math, JSON, Set, Map, String, Number, Array, Object, RegExp, Promise, Error, isNaN, parseFloat, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, navigator: {}, location: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, DMG: 'Damaged', VIEWS: {}, V: { txns: [], stock: {}, fac: [], pay: {} }, saleOf: () => 0, live: () => true, ...extra };
  ctx.window = ctx; ctx.document = stub(); ctx.addEventListener = () => {}; ctx.toast = () => {}; ctx.fetch = async () => ({ json: async () => ({}) });
  for (const k of ['$', 'fD', 'esc', 'inr', 'inr0', 'num', 'r2', 'failMsg', 'confirm2', 'logIt', 'fillSel', 'renderTab']) if (!(k in ctx)) ctx[k] = stub();
  ctx.esc = x => String(x ?? ''); ctx.r2 = x => Math.round((+x || 0) * 100) / 100;
  vm.createContext(ctx);
  return ctx;
}

await test('R168: a damaged sales return is saved in Damaged, with its facility kept in rf', async () => {
  const sent = [];
  const ctx = sandbox({ EXPORTS: {}, saveEntry: async e => { sent.push(e); return { ok: true }; }, canS: () => true, nextNo: () => 'SR-1', srvToday: () => '2026-12-25' });
  vm.runInContext(read('returns.js'), ctx);
  const item = { pid: 'p1', size: 'M', code: 'P1-M', n: null, party: 'Test Party', rate: 0 };
  await vm.runInContext('rtSave1({ type: "rto", cond: "dmg", awb: "AWB-1", date: "2026-12-25", ch: "Test Party" }, ' + JSON.stringify(item) + ', "Main", "SR-1")', ctx);
  const line = sent[0].lines[0];
  eq(line.loc, 'Damaged', 'loc of a damaged return');
  eq(line.rf, 'Main', 'facility kept');
  eq(line.cond, 'Damaged', 'condition');
});

await test('R168: a good sales return still goes to its facility', async () => {
  const sent = [];
  const ctx = sandbox({ EXPORTS: {}, saveEntry: async e => { sent.push(e); return { ok: true }; }, canS: () => true, nextNo: () => 'SR-2', srvToday: () => '2026-12-25' });
  vm.runInContext(read('returns.js'), ctx);
  const item = { pid: 'p1', size: 'M', code: 'P1-M', n: null, party: 'Test Party', rate: 0 };
  await vm.runInContext('rtSave1({ type: "other", cond: "good", awb: "AWB-2", date: "2026-12-25", ch: "Test Party" }, ' + JSON.stringify(item) + ', "Second", "SR-2")', ctx);
  const line = sent[0].lines[0];
  eq(line.loc, 'Second', 'loc of a good return');
  ok(!('rf' in line), 'no rf on a good return');
});

await test('R194: the fallback buy rate is the latest entry with a rate (by date), not a zero rate', async () => {
  const ctx = sandbox({ srvToday: () => '2026-12-25', addDays: (d) => d, D: { storemv: {
    a: { item: 's1', type: 'add', qty: 5, rate: 0, date: '2026-12-20', at: 30 },
    b: { item: 's1', type: 'add', qty: 2, rate: 40, date: '2026-12-10', at: 9 },
    c: { item: 's1', type: 'add', qty: 2, rate: 35, date: '2026-12-15', at: 1 } } } });
  vm.runInContext(read('store.js'), ctx);
  const L = await vm.runInContext('stLevels()', ctx);
  eq(L.s1.priced.rate, 35, 'latest priced entry by date');
  eq(L.s1.qty, 9, 'stock count unchanged');
  const rate = await vm.runInContext('stRate({ id: "s1", rate: 1 }, ' + JSON.stringify(L) + ')', ctx);
  eq(rate, 35, 'stRate uses the priced entry');
});

done();
