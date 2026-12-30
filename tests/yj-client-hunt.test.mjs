// Yamuna Ji client hunt (screens and printing): source checks for the YJU fixes.
// Made-up data only. Run: node --no-warnings tests/yj-client-hunt.test.mjs
import { test, eq, ok, done } from './harness.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => readFileSync(path.join(root, f), 'utf8');
const jobwork = read('public/js/yj/jobwork.js');
const inventory = read('public/js/yj/inventory.js');
const mill = read('public/js/yj/mill-bills-checking.js');

await test('YJU-01 jobwork receive: each returned row carries its sent metres', async () => {
  ok(/<tr data-roll="\$\{esc\(r\.roll_id\)\}" data-sent="\$\{Number\(r\.sent_mtr\) \|\| 0\}">/.test(jobwork), 'row has data-sent');
});

await test('YJU-01 jobwork receive: a roll returned above its sent metres adds a warning', async () => {
  ok(jobwork.includes("const overRolls = got.filter(tr => (C.toMtr((tr.querySelector('[name=\"mtr\"]') || {}).value) || 0) > Number(tr.dataset.sent || 0));"), 'over-return check');
  ok(jobwork.includes("warn.push(overRolls.length + ' roll(s) came back with more metres than sent.');"), 'warning text');
  ok(!jobwork.includes("s = Number(tr.dataset.sent || 0); });"), 'old dead loop removed');
});

await test('YJU-02 label sheets: barcode SVG drawn with crisp edges so bars do not print with white seams', async () => {
  ok(/\.yjlabel svg\{[^}]*shape-rendering:crispEdges/.test(inventory), 'inventory label CSS');
  ok(/\.mbc-lab svg\{[^}]*shape-rendering:crispEdges/.test(mill), 'mill-bills label CSS');
});

done();
