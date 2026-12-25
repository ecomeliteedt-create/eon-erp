// Batch 2 (bugs 51-100) client-side fixes: pure functions taken from the browser files and run here. Made-up data only.
// Run: node --no-warnings tests/batch2-client.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test, eq, ok, done } from './harness.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = f => readFileSync(path.join(root, 'public/js', f), 'utf8');

// Cut one top-level function (by brace matching) or one one-line const out of a browser file.
function cut(text, name) {
  let fi = text.indexOf('function ' + name + '('); if (fi >= 6 && text.slice(fi - 6, fi) === 'async ') fi -= 6; // keep 'async'
  const ci = text.search(new RegExp('\\n(const|let) ' + name + ' = '));
  if (fi >= 0) { let i = text.indexOf('{', fi), d = 0; for (; i < text.length; i++) { if (text[i] === '{') d++; else if (text[i] === '}' && --d === 0) break; } return text.slice(fi, i + 1); }
  if (ci >= 0) return text.slice(ci + 1, text.indexOf('\n', ci + 1));
  return null;
}
// Each name is taken from the first of the files that has it; a const is then also made a property of the sandbox.
const load = (files, names, ctx = {}) => {
  const box = vm.createContext({ console, ...ctx });
  for (const n of names) {
    const f = files.find(x => cut(src(x), n) !== null);
    if (!f) throw new Error('not found: ' + n);
    vm.runInContext(cut(src(f), n) + '\n;this.' + n + ' = ' + n + ';', box);
  }
  return box;
};

await test('bug 71: words() reads a negative amount as Minus ..., and 0 still reads Zero', async () => {
  const b = load(['entry.js'], ['words']);
  eq(b.words(-1234), 'Minus One Thousand Two Hundred Thirty Four');
  eq(b.words(0), 'Zero'); eq(b.words(5), 'Five');
});

await test('bug 69: pd() keeps years 0 to 99 (not 1900 to 1999) and reads a normal date', async () => {
  const b = load(['core.js'], ['pd']);
  eq(b.pd('0042-03-05').getFullYear(), 42, 'year 42');
  eq(b.pd('2026-02-10').getMonth(), 1, 'month'); eq(b.pd('2026-02-10').getDate(), 10, 'day');
});

await test('bug 69: agPeriod for the last 30 days counts calendar days back', async () => {
  const ctx = { agPer: '30', srvToday: () => '2026-03-31' };
  ctx.pad = n => String(n).padStart(2, '0');
  const b = load(['core.js', 'aging.js'], ['pad', 'pd', 'ymd', 'agPeriod'], ctx);
  eq(b.agPeriod(), ['2026-03-02', '2026-03-31'], 'the 30 days ending 31 March');
});

await test('bug 83: status() counts only the facilities a restricted user can see', async () => {
  const V = { vt: { 'A|1': 10 }, reserved: {}, stock: { 'A|1|Shop Ax': 0, 'A|1|Shop Bx': 10 } };
  const b = load(['core.js'], ['status', 'reorderOf'], { V, myFacs: ['Shop Ax'], lowLimit: () => 2 });
  eq(b.status({ k: 'A|1', p: { reorder: 2 } }), 'out', 'this user has no stock in Shop Ax');
  b.myFacs = null; eq(b.status({ k: 'A|1', p: { reorder: 2 } }), 'ok', 'an admin sees the company total');
});

await test('bug 62: the last purchase rate is the latest by its date, a back-dated add does not win', async () => {
  const D = { storemv: {
    m1: { item: 'i1', type: 'add', qty: 5, date: '2026-03-10', at: 1000 },
    m2: { item: 'i1', type: 'add', qty: 5, date: '2026-03-20', at: 2000 },
    m3: { item: 'i1', type: 'add', qty: 5, date: '2026-03-01', at: 3000 } } };
  const b = load(['store.js'], ['stLevels'], { D, srvToday: () => '2026-03-31', addDays: (d, n) => d });
  eq(b.stLevels().i1.last.date, '2026-03-20', 'the back-dated add (saved last) is not the last purchase');
});

await test('bug 56: a piece that went back to the vendor, or was written off, is refused as a customer return', async () => {
  const D = { products: { p1: { code: 'P1', name: 'Demo Kurta' } }, txns: {} };
  const V = { pc: { 7: { st: 'pret', pid: 'p1', size: 'M', loc: 'Shop A' }, 8: { st: 'lost', pid: 'p1', size: 'M', loc: 'Shop A' }, 9: { st: 'sold', pid: 'p1', size: 'M', outT: 't1', sale: 100 } }, skuBy: {} };
  const b = load(['returns.js'], ['rtItem'], { D, V, pcNum: s => +String(s).replace(/\D/g, '') || 0, pcCode: n => 'PC' + n, skuCode: (p, s) => p.code + '-' + s });
  ok(/returned to the vendor/.test(b.rtItem('PC7').err || ''), 'pret refused');
  ok(/written off/.test(b.rtItem('PC8').err || ''), 'lost refused');
  eq(b.rtItem('PC9').n, 9, 'a sold piece is still taken back as a return');
});

await test('bug 77: the entry form label is set in its text node, or a new one is made', async () => {
  const b = load(['entry.js'], ['setLbl']);
  const text = { nodeType: 3, textContent: 'old' }, el = { firstChild: text, insertBefore() { throw new Error('should not be called'); } };
  b.setLbl(el, 'Party'); eq(text.textContent, 'Party');
  const made = []; const el2 = { firstChild: { nodeType: 1 }, insertBefore: (n, before) => made.push([n.textContent, before && before.nodeType]) };
  b.document = { createTextNode: t => ({ textContent: t }) }; b.setLbl(el2, 'Ref'); eq(made, [['Ref', 1]], 'a text node goes before the element');
});

await test('bug 61 and 73 and 69: the source change is present (shim sends the copy time on delete, radix on sums)', async () => {
  const shim = src('cf-shim.js');
  ok(/del: true, base: S\.at\[col \+ '\|' \+ id\]/.test(shim), 'delete carries base');
  ok(!/parseInt\(l\.qty\)/.test(src('entry.js')), 'no radix-less parseInt on qty');
});

await test('bug 67: a failed IndexedDB open is not kept (retried next time)', async () => {
  ok(/q\.onerror = \(\) => \{ idbP = null; rej\(q\.error\); \}/.test(src('cf-shim.js')), 'onerror resets the cached promise');
});

await test('bug 57: renaming or merging a facility also rewrites the return facility (rf) of damaged sales returns', async () => {
  const putted = [];
  const D = { txns: { t1: { id: 't1', lines: [{ loc: 'Damaged', rf: 'Shop Old', qty: 1 }] }, t2: { id: 't2', lines: [{ loc: 'Shop Keep', qty: 2 }] } }, tags: {}, ops: {}, products: {}, store: {} };
  const b = load(['admin.js'], ['ssMove'], { D, ssSelfTransferBad: () => false, strip: x => { const { id, ...r } = x; return r; }, putMany: async ops => { putted.push(...ops); }, window: {}, logIt: () => {} });
  await b.ssMove('Shop Old', 'Shop New');
  eq(putted.length, 1, 'only the entry that names the old facility is rewritten');
  eq(putted[0][2].lines[0].rf, 'Shop New', 'rf moves to the new name');
  eq(putted[0][2].lines[0].loc, 'Damaged', 'the damaged place itself is kept');
});

await test('bug 60, 70, 74, 75, 76, 79, 82, 84, 68: source checks for the fixes that need a browser page', async () => {
  eq(/lf\(l\) === f/.test(src('views.js')), true, 'stock operations filter uses the return facility');
  eq(/facHas\(x\.was \|\| x\.n\)/.test(src('admin.js')), true, 'facility removal refused for any stock line');
  eq(/No SKU in this report needs an order/.test(src('reports.js')), true, 'empty reorder PO shows a message');
  eq(/realDay\(from\)/.test(src('aging.js')), true, 'rent start date is a real calendar date');
  eq(/logIt\('Holding cost: removed rent line from '/.test(src('aging.js')), true, 'holding rent removal is logged');
  eq(/if \(!isFinite\(a0\)\) return ''/.test(src('aging.js')), true, 'passbook guard');
  eq(/aiF = \(\(\$\('dbFac'\) \|\| \{\}\)\.value\)/.test(src('reports.js')) || /const aiF = /.test(src('reports.js')), true, 'AI facts use the Dashboard facility');
  eq(/q\.onblocked/.test(src('cf-shim.js')), true, 'IndexedDB blocked is handled');
  eq(/seq = S\.seq;/.test(src('cf-shim.js')), true, 'cache seq read inside the save step');
  eq(/toast\('This screen could not be shown/.test(src('core.js')), true, 'a screen error is shown to the user');
});

done();
