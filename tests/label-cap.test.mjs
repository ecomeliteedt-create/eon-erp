// Label print cap: one print job makes at most LBL_MAX (1000) labels; the label window says the rest must be printed in another run.
// Made-up data only. Run: node --no-warnings tests/label-cap.test.mjs
import { test, eq, ok, done } from './harness.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const views = readFileSync(path.join(root, 'public/js/views.js'), 'utf8');
const i18n = readFileSync(path.join(root, 'public/js/i18n.js'), 'utf8');

await test('label cap: LBL_MAX is 1000 per print job', async () => {
  const m = views.match(/^const LBL_MAX = (\d+);$/m);
  ok(m, 'LBL_MAX constant found');
  eq(+m[1], 1000, 'LBL_MAX');
});

await test('label cap: asking for 1500 labels prints only the first 1000', async () => {
  const line = views.split('\n').find(l => l.startsWith('const lblList = '));
  ok(line, 'lblList found');
  const ctx = { QK: ['p1|M', 'p2|M'], QQ: { 'p1|M': 1500, 'p2|M': 0 }, LBL_MAX: 1000, Math };
  vm.createContext(ctx);
  vm.runInContext(`${views.match(/^const LBL_MAX = \d+;$/m)[0]}\n${line}\nthis.out = lblList().length;`, ctx);
  eq(ctx.out, 1000, 'labels printed');
  ctx.QQ = { 'p1|M': 500, 'p2|M': 600 };
  vm.runInContext(`this.out = lblList().length;`, ctx);
  eq(ctx.out, 1000, 'two SKUs over the cap still stop at 1000');
});

await test('label cap: exactly 1000 labels print all', async () => {
  const line = views.split('\n').find(l => l.startsWith('const lblList = '));
  const ctx = { QK: ['p1|M'], QQ: { 'p1|M': 1000 }, LBL_MAX: 1000, Math };
  vm.createContext(ctx);
  vm.runInContext(`${views.match(/^const LBL_MAX = \d+;$/m)[0]}\n${line}\nthis.out = lblList().length;`, ctx);
  eq(ctx.out, 1000, 'labels printed');
});

await test('label cap: the label window says only the first 1000 print and the rest go in another run', async () => {
  ok(views.includes('Only the first ${num(LBL_MAX)} will print in this run. Print the rest in another run.'), 'English message in views.js');
  const lines = i18n.split('\n').filter(l => l.startsWith('    "Only the first {0} will print in this run. Print the rest in another run.|'));
  eq(lines.length, 1, 'Hindi / Gujarati phrase present');
  const p = lines[0].trim().replace(/^"|",?$/g, '').split('|');
  eq(p.length, 3, 'English|Hindi|Gujarati');
  ok(/[\u0900-\u097F]/.test(p[1]) && /[\u0A80-\u0AFF]/.test(p[2]), 'Hindi and Gujarati text');
  ok(p[1].includes('{0}') && p[2].includes('{0}'), 'count kept as {0} in both');
});

await test('label cap: the 50 SKU confirm is unchanged', async () => {
  ok(views.includes('ks.length > 50'), 'confirm threshold kept');
  ok(views.includes('`Yes, all ${num(ks.length)}`'), 'confirm button kept');
});

done();
