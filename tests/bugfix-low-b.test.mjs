// Low-severity bug fixes, group B (bug list f06, f07, f08, f10, f14; rows EON-F06-005/007/008, F07-006/007/008,
// F08-005, F10-004, F14-008/009). Server checks run the API; client checks run the functions from public/js in a vm.
// Made-up data only. Run: node --no-warnings tests/bugfix-low-b.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done, today } from './harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

// The top-level function or const that starts with `start`, up to the line where its braces close.
function block(file, start) {
  const lines = read(file).split('\n'), i = lines.findIndex(l => l.startsWith(start));
  if (i < 0) throw new Error(start + ' not found in ' + file);
  let depth = 0, seen = false;
  for (let j = i; j < lines.length; j++) {
    for (const ch of lines[j].replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '')) {
      if (ch === '{') { depth++; seen = true; } else if (ch === '}') depth--;
    }
    if (seen && depth === 0) return lines.slice(i, j + 1).join('\n');
    if (!seen && lines[j].trim().endsWith(';')) return lines.slice(i, j + 1).join('\n');
  }
  throw new Error('no end for ' + start);
}
// The statement that starts with `start` and ends at the first later line that ends with `endsWith`.
function stmt(file, start, endsWith) {
  const lines = read(file).split('\n'), i = lines.findIndex(l => l.includes(start));
  if (i < 0) throw new Error(start + ' not found in ' + file);
  const j = lines.findIndex((l, k) => k >= i && l.trimEnd().endsWith(endsWith));
  return lines.slice(i, j + 1).join('\n');
}

const T = today();
const msg = r => String((r.body && r.body.error && r.body.error.message) || (typeof r.body === 'string' ? r.body : ''));

// ---- F14-008: an EDP row with no total is refused (was accepted: NaN > 0.005 is false) ----
const drRow = x => ({ ch: 'DC-1', job: 'JC-7', party: 'Test Party', fab: 1.5, fus: 0.5, prn: 2, fresh: 40, ...x });
const drDoc = rows => ({ kind: 'dr', date: T, rows, purchase: [], ticks: [], times: {}, notes: '', photos: [] });

await test('EON-F14-008: a daily report row with no total is refused', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'edp', { name: 'edp', rights: { edp: 'vae' } });
  a.seed('ops', 'edp', { name: 'U edp', role: 'edp' });
  const r = await a.write([{ col: 'edp', id: 'dr-' + T, data: drDoc([drRow({ total: undefined })]) }], 'edp');
  eq(r.status, 400, 'status without total');
  ok(/Row total is missing/.test(msg(r)), 'message says the total is missing, got ' + msg(r));
  ok(a.doc('edp', 'dr-' + T) === null, 'nothing saved');
});

await test('EON-F14-008: a row with a correct total is still saved', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'edp', { name: 'edp', rights: { edp: 'vae' } });
  a.seed('ops', 'edp', { name: 'U edp', role: 'edp' });
  const r = await a.write([{ col: 'edp', id: 'dr-' + T, data: drDoc([drRow({ total: 44 })]) }], 'edp');
  eq(r.status, 200, 'status with total');
});

await test('EON-F14-008: a blank row (no metres) may go without a total', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'edp', { name: 'edp', rights: { edp: 'vae' } });
  a.seed('ops', 'edp', { name: 'U edp', role: 'edp' });
  const r = await a.write([{ col: 'edp', id: 'dr-' + T, data: drDoc([drRow({ fab: 0, fus: '', prn: 0, fresh: 0, total: undefined })]) }], 'edp');
  eq(r.status, 200, 'blank row accepted');
});

// ---- F07-007: the entry-form Excel import skips a blank column and reads the next filled one ----
await test('EON-F07-007: a blank Qty column does not hide a filled Quantity column', () => {
  const src = block('public/js/entry.js', "  const pick = (r, ...ks)");
  const pick = vm.runInNewContext(src.trim() + '\npick', {});
  eq(pick({ Qty: '', Quantity: ' 5 ' }, 'qty', 'quantity', 'pcs'), '5', 'Qty blank, Quantity 5');
  eq(pick({ SKU: '', 'Sku Code': 'A-1' }, 'sku', 'skucode', 'code'), 'A-1', 'SKU blank, Sku Code filled');
  eq(pick({ Qty: '3' }, 'qty', 'quantity', 'pcs'), '3', 'a filled column still works');
  eq(pick({ Qty: '', Quantity: '' }, 'qty', 'quantity'), '', 'all blank gives empty');
});

// ---- F07-006: a typed physical count must be a whole number 0 or more; the box goes back to the old count ----
await test('EON-F07-006: a typed count of -5 or 1e3 is refused and the box keeps the old count', () => {
  const src = stmt('public/js/views.js', "$('cBody').addEventListener('change'", 'cSumUpdate(); });');
  let handler = null;
  const toasts = [], CNT = { got: { k1: 7 }, ids: {} };
  const ctx = { $: () => ({ addEventListener: (ev, fn) => { handler = fn; } }), CNT, toast: m => toasts.push(m), cRowUpdate() {}, cSumUpdate() {} };
  vm.runInNewContext(src, ctx);
  const run = value => { const target = { dataset: { ck: 'k1' }, value }; handler({ target }); return target; };
  let t = run('-5');
  eq(CNT.got.k1, 7, 'negative keeps the old count');
  eq(t.value, 7, 'box shows the old count again');
  t = run('1e3');
  eq(CNT.got.k1, 7, '1e3 keeps the old count');
  eq(t.value, 7, 'box shows the old count after 1e3');
  eq(toasts.length, 2, 'each refused value is said');
  t = run('12');
  eq(CNT.got.k1, 12, 'a whole number is stored');
  t = run('');
  eq('k1' in CNT.got, false, 'an empty box clears the count');
});

// ---- F06-007: a sales order line with no stock anywhere is left out and said, not added with no facility ----
function fillLinkFixture(stockRows) {
  const src = block('public/js/entry.js', "$('eLinkFill').onclick");
  const els = {}, toasts = [];
  const $ = id => (els[id] = els[id] || { value: '', dataset: {}, firstChild: null });
  const E = { type: 'out', link: null, lines: [] };
  const D = { so: { o1: { id: 'o1', no: 'SO-1', party: 'Test Party', status: 'open', lines: [{ pid: 'p1', size: 'M', qty: 10, rate: 0 }] } }, products: { p1: { name: 'Test Shirt', code: 'TS' } } };
  const V = { orderState: { o1: { want: 10, got: 0, pend: { 'p1|M': 10 }, done: {} } } };
  const ctx = { $, E, D, V, toast: m => toasts.push(m), drawLines() {}, fillPick() {}, blankLine: () => ({}), skuCode: () => 'TS-M', stockFacs: () => stockRows };
  vm.runInNewContext(src, ctx);
  $('eLink').value = 'o1';
  els.eLinkFill.onclick();
  return { lines: E.lines, toasts };
}

await test('EON-F06-007: no stock anywhere: the line is not added and the short quantity is named', () => {
  const r = fillLinkFixture([]);
  eq(r.lines.length, 0, 'no line with an empty facility');
  ok(r.toasts.some(t => /Test Shirt M: 10/.test(t)), 'the short quantity is in the message: ' + JSON.stringify(r.toasts));
});

await test('EON-F06-007: stock in one facility still fills the line from that facility', () => {
  const r = fillLinkFixture([['Main', 4]]);
  eq(r.lines.map(l => [l.loc, l.qty]), [['Main', 4]], 'four from Main');
  ok(r.toasts.some(t => /Test Shirt M: 6/.test(t)), 'the six short are said');
});

// ---- F10-004: an interest debit note past its date is not "not due (-N days left)" in the reminder text ----
await test('EON-F10-004: an interest note in the reminder is not given a negative "days left"', () => {
  const src = [block('yj/srv/outstanding-interest.js', 'const TONE_EN'), block('yj/srv/outstanding-interest.js', 'function partyText(')].join('\n');
  const ctx = { RS: p => 'Rs ' + p, sum: (a, f) => a.reduce((t, x) => t + f(x), 0), calc: { dmy: d => d, fmtPct: p => p, fmtRs: p => String(p) } };
  ctx.TONE_HI = {}; ctx.TONE_EN = null;
  vm.runInNewContext(src.replace('const TONE_EN', 'var TONE_EN').replace('function partyText', 'var partyText = function'), ctx);
  const st = {
    asOn: '2026-12-30', party: { name: 'Test Party' }, company: { name: 'Test Co' }, rate_bp: 150, bank: null,
    totals: { pending: 100000, overdue: 0, oldest: 0, interest: 0, onacc: 0 },
    bills: [
      { doc_no: 'IN/0001', doc_date: '2026-12-10', pending: 100000, over: -20, overdue: 0, is_note: 1 },
      { doc_no: 'IN/0002', doc_date: '2026-11-01', pending: 50000, over: -20, overdue: 0, is_note: 0 },
    ],
  };
  const text = ctx.partyText(st, 'soft', 'en');
  ok(/IN\/0001 .*interest note, payable/.test(text), 'note row says interest note, payable');
  ok(!/IN\/0001 .*days left/.test(text), 'note row has no days-left tail');
  ok(/IN\/0002 .*not due \(20 days left\)/.test(text), 'a normal bill not yet due still says days left');
});

// ---- Source-level checks for the rows whose code is a large inline handler (checked where they are written) ----
await test('EON-F06-005: a closed or cancelled order shows 0 pending, and a full progress bar', () => {
  const src = read('public/js/views.js');
  ok(/shut = o\.status !== 'open'/.test(src), 'shut is set from the status');
  ok(/left: shut \? 0 : s\.want - s\.got/.test(src), 'pending is 0 for a shut order');
  ok(/r\.shut \? 100 :/.test(src), 'progress bar is full for a shut order');
  const ent = read('public/js/entry.js');
  ok(/t\.status === 'open' \|\| !t\.status \? Math\.max\(0, \(\+l\.qty \|\| 0\) - dn\) : 0/.test(ent), 'order view pending is 0 when not open');
});

await test('EON-F06-008: an edit of an order keeps the facs list it already has', () => {
  const ent = read('public/js/entry.js');
  ok(/status: old \? old\.status : 'open', \.\.\.\(old && old\.facs !== undefined \? \{ facs: old\.facs \} : \{\}\)/.test(ent), 'facs carried over on edit');
});

await test('EON-F07-008: a re-order level that is not a whole number is reported in the bulk upload', () => {
  const src = read('public/js/views.js');
  ok(/const rv = numS\(pick\(r, 'reorderlevel', 'reorder', 'minstock'\)\); if \(rv !== '' && !\/\^\\d\+\$\/\.test\(rv\)\) return errs\.push/.test(src), 'row error for a non-whole re-order level');
});

await test('EON-F08-005: the dashboard swaps a From date after the To date, as the other screens do', () => {
  const src = read('public/js/reports.js');
  ok(/if \(\$\('dbPer'\)\.value === 'custom'\) fixSwap\('dbFrom', 'dbTo'\);/.test(src), 'fixSwap runs before the dashboard range is read');
  ok(src.indexOf("fixSwap('dbFrom', 'dbTo')") < src.indexOf("const rg = perRange('dbPer', 'dbFrom', 'dbTo')"), 'swap happens before the range is computed');
});

await test('EON-F14-009: the wipe warning names the EDP reports and their photos', () => {
  const src = read('public/js/views.js');
  ok(/payment, store record and EDP report with its photos will be removed/.test(src), 'warning text names EDP reports');
});

done();
