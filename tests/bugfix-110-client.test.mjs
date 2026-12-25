// Tests for the 110-bug fix round (client helpers). The functions are read from public/js and run alone (no browser).
// Made-up data only. Run: node --no-warnings tests/bugfix-110-client.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, eq, ok, done } from './harness.mjs';

const JS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js');
// Take one top-level function (from its first line to the line that closes it at column 0) out of a source file.
function fnSource(file, name) {
  const src = fs.readFileSync(path.join(JS, file), 'utf8').split('\n');
  const i = src.findIndex(l => l.startsWith('function ' + name + '(') || l.startsWith('async function ' + name + '('));
  if (i < 0) throw new Error(name + ' not found in ' + file);
  const j = src.findIndex((l, k) => k > i && l === '}');
  return src.slice(i, j + 1).join('\n');
}
const load = (file, names, ctx = {}) => vm.runInNewContext(names.map(n => fnSource(file, n)).join('\n') + '\n({' + names.join(',') + '})', ctx);

const views = load('views.js', ['convSelfBad']);
const admin = load('admin.js', ['ssSelfTransferBad']);

await test('T16: a SKU change from one style to another that is merged into it is caught', () => {
  const txns = { t1: { lines: [{ pid: 'A', tpid: 'B' }] } };
  ok(views.convSelfBad(txns, new Set(['A', 'B'])), 'both styles in the merge: refused');
  ok(!views.convSelfBad(txns, new Set(['A', 'C'])), 'the target style is not in the merge: allowed');
  ok(!views.convSelfBad({ t2: { lines: [{ pid: 'A' }] } }, new Set(['A', 'B'])), 'a plain sale is not a SKU change');
});

await test('T81: a transfer between the two facilities being merged is caught in both directions', () => {
  const tr = (loc, to) => ({ lines: [{ loc, to }] });
  ok(admin.ssSelfTransferBad({ a: tr('North', 'South') }, 'North', 'South'), 'North to South');
  ok(admin.ssSelfTransferBad({ a: tr('South', 'North') }, 'North', 'South'), 'South to North');
  ok(!admin.ssSelfTransferBad({ a: tr('North', 'East') }, 'North', 'South'), 'North to East is fine');
  ok(!admin.ssSelfTransferBad({ a: { lines: [{ loc: 'North' }] } }, 'North', 'South'), 'a sale is not a transfer');
});

await test('T59: uid() uses the browser crypto random source, not Math.random', () => {
  const src = fs.readFileSync(path.join(JS, 'core.js'), 'utf8').split('\n').find(l => l.startsWith('const uid ='));
  ok(!src.split('//')[0].includes('Math.random'), 'uid does not use Math.random (its comment aside)');
  ok(/getRandomValues/.test(src), 'uid uses crypto.getRandomValues');
  eq(fs.readFileSync(path.join(JS, 'core.js'), 'utf8').split('\n').filter(l => l.startsWith('const uid =')).length, 1, 'one uid definition');
});

done();
