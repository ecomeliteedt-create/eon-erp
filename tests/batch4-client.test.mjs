// Tests for the batch 4 Tasks client fixes: sidebar counts, the No project option, clearing a due date.
// Loads public/js/tasks.js into a sandbox with stubs. Made-up data only. Run: node --no-warnings tests/batch4-client.test.mjs
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { test, eq, ok, done } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = readFileSync(path.join(root, 'public/js/tasks.js'), 'utf8');
// Any DOM object: every property and call returns another stub, so top-level setup code runs without a browser.
function stub() {
  const f = function () { return p; };
  const p = new Proxy(f, { get(t, k) { if (k === Symbol.toPrimitive) return () => ''; if (k === 'then') return undefined; if (k === 'innerHTML' || k === 'value' || k === 'textContent') return ''; return p; }, set() { return true; }, apply() { return p; }, construct() { return p; } });
  return p;
}
function load() {
  const sent = [];
  const ctx = { console, Date, Math, JSON, Set, Map, String, Number, Array, Object, RegExp, Promise, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, navigator: {}, location: {}, localStorage: { getItem: () => null, setItem() {} } };
  ctx.window = ctx; ctx.tab = 'none'; ctx.document = stub(); ctx.TC = { me: 'u-me' }; ctx.VIEWS = {};
  ctx.cfApi = async (path, o) => { sent.push([path.replace('tasks/', ''), JSON.parse(o.body)]); return { json: async () => ({}) }; }; ctx.toast = () => {};
  ctx.addEventListener = () => {}; ctx.fetch = async () => ({ json: async () => ({}) });
  for (const k of ['$', 'fD', 'toast']) if (!(k in ctx)) ctx[k] = stub();
  ctx.esc = (x) => String(x ?? ''); ctx.opNow = () => null; ctx.failMsg = () => '';
  vm.createContext(ctx);
  vm.runInContext(src + '\n;this.__ex = { tkCounts, tkDetOp, tkDetail, TK, tkMut };', ctx);
  return { ex: ctx.__ex, ctx, sent };
}

await test('R110: My tasks and Given by me counts leave out done tasks', async () => {
  const { ex } = load();
  ex.TK.all = [
    { id: '1', status: 'todo', by_uid: 'u-other', assignees: [{ uid: 'u-me' }] },
    { id: '2', status: 'done', by_uid: 'u-other', assignees: [{ uid: 'u-me' }] },
    { id: '3', status: 'todo', by_uid: 'u-me', assignees: [{ uid: 'u-other' }] },
    { id: '4', status: 'done', by_uid: 'u-me', assignees: [{ uid: 'u-other' }] },
  ];
  const c = ex.tkCounts();
  eq(c.mine, 1, 'mine: one open task');
  eq(c.given, 1, 'given: one open task');
  eq(c.done, 2, 'done count unchanged');
});

await test('R112: clearing the due date also sends an empty due time', async () => {
  const { ex, sent } = load();
  ex.TK.open = 't1';
  ex.TK.det = { task: { id: 't1', due: '2026-12-30', due_time: '10:00' } };
  ex.tkDetOp({ id: 'tkDD', value: '' });
  await new Promise(r => setTimeout(r, 0));
  eq(sent[0], ['update', { id: 't1', due: '', due_time: '' }], 'cleared date sends both empty');
  sent.length = 0;
  ex.tkDetOp({ id: 'tkDD', value: '2026-12-31' });
  await new Promise(r => setTimeout(r, 0));
  eq(sent[0], ['update', { id: 't1', due: '2026-12-31' }], 'a set date sends only the date');
});

await test('R80: the project list starts with a No project option', async () => {
  const { ctx } = load();
  ok(/<option value=""[^>]*>No project<\/option>/.test(src), 'tkDetail renders a No project option');
});

done();
