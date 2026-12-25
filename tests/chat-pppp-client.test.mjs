// Bug list batch (cfe9e1ba, 36 rows): client-side checks for the EON ERP screens.
// Functions are read from public/js and run alone in a vm (no browser). Made-up data only.
// Run: node --no-warnings tests/chat-pppp-client.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, eq, ok, done } from './harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JS = path.join(ROOT, 'public', 'js');
const read = f => fs.readFileSync(path.isAbsolute(f) ? f : path.join(JS, f), 'utf8');

// One top-level function or const: from the line that starts with `start` to the line where its braces close.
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
const has = (file, text) => read(file).includes(text);
const hasRe = (file, re) => re.test(read(file));

// ---- R286: the single letter "d" is "days" only after a number (i18n.js, dateTr) ----
const { dateTr } = vm.runInNewContext(
  [block('i18n.js', '  const MON = '), block('i18n.js', '  function dateTr(')].join('\n') + '\n({ dateTr })',
  { });
const hiDateTr = (t) => dateTr(t, 'hi');

await test('R286: a lone "d", "D-1" or "AM-1" is not turned into the Hindi word for days', () => {
  eq(hiDateTr('d'), null, 'lone d left alone');
  eq(hiDateTr('D-1'), null, 'D-1 left alone');
  eq(hiDateTr('AM-1'), 'AM-1', 'AM-1 unchanged');
});
await test('R286: "10d" and "0–30 d" still become days after a number', () => {
  eq(hiDateTr('10d'), '10दिन', '10d');
  eq(hiDateTr('0–30 d'), '0–30 दिन', '0–30 d');
  eq(hiDateTr('11 Dec 2026'), '11 दिस 2026', 'month names still translated');
});

// ---- R278: untracked piece count only for the facilities this user may see (aging.js) ----
await test('R278: a restricted user counts untracked pieces of their own facilities only', () => {
  const agUntracked = vm.runInNewContext(block('aging.js', 'function agUntracked()') + '\nagUntracked()', {
    V: { stock: { 'p1|M|F1': 5, 'p1|M|F2': 3 }, pcPool: { 'p1|M|F1': [] } }, myFacs: ['F1'] });
  eq(agUntracked.u, 5, 'only F1 counted');
  eq(Object.keys(agUntracked.by), ['p1|M|F1'], 'only F1 key');
});
await test('R278: an admin (no facility limit) still sees every facility', () => {
  const agUntracked = vm.runInNewContext(block('aging.js', 'function agUntracked()') + '\nagUntracked()', {
    V: { stock: { 'p1|M|F1': 5, 'p1|M|F2': 3 }, pcPool: {} }, myFacs: null });
  eq(agUntracked.u, 8, 'both facilities');
});

// ---- R281: EDP times are real times and the extra sizes are capped (edp.js, edpClean) ----
function edpCtx() {
  return {
    EDP_NUM: ['fab', 'fus', 'prn', 'fresh', 'total'], EDP_MAXX: 20,
    EDP_TIMES: [['start', 'Fusing start time'], ['heat', 'Heating time'], ['end', 'Fusing end time']],
    edpN: v => (v === '' || v == null) ? null : (+v >= 0 ? +v : NaN),
    edpRowTotal() {}, edpRowEmpty: () => true,
  };
}
const edpClean = vm.runInNewContext(block('edp.js', 'function edpClean(W)') + '\nedpClean', edpCtx());
const drWith = times => ({ kind: 'dr', date: '2026-12-01', d: { ticks: [], notes: '', photos: [], rows: [], purchase: [], times } });
await test('R281: 99:99 is refused, 09:30 is kept', () => {
  const bad = edpClean(drWith({ start: '99:99' }));
  ok(bad.err && /00:00 to 23:59/.test(bad.err), 'refused: ' + JSON.stringify(bad));
  const good = edpClean(drWith({ start: '09:30', heat: '', end: '23:59' }));
  ok(!good.err, 'valid times are fine');
  eq(good.doc.times, { start: '09:30', end: '23:59' }, 'kept, the empty one dropped');
});
await test('R281: more than 20 extra sizes are refused', () => {
  const W = { kind: 'mc', date: '2026-12-01', d: { ticks: [], notes: '', photos: [], qty: {}, extra: Array.from({ length: 21 }, (_, i) => ({ item: 'white', size: 'S' + i, qty: 1 })) } };
  ok(edpClean(W).err, 'refused above the cap');
  W.d.extra.pop();
  ok(!edpClean(W).err, 'exactly 20 is fine');
});

// ---- R274: no negative price in the product form (views.js) ----
await test('R274: product form refuses a negative sale, MRP or buy price', () => {
  ok(has('views.js', 'a price cannot be below 0.'), 'negative price message present');
  ok(hasRe('views.js', /sale\[z\] < 0 \|\| mrp\[z\] < 0 \|\| \(buy\[z\] \|\| 0\) < 0/), 'check on every size');
});

// ---- R301: gallery download skips deleted products and uses the server date ----
await test('R301: the gallery export drops missing products and uses the server date', () => {
  ok(has('views.js', "selPids().map(id => D.products[id]).filter(Boolean)"), 'filter(Boolean) present');
  ok(has('views.js', "'photo-links-' + srvToday()"), 'server date in the name');
});

// ---- R351: merging styles needs the catalog delete right (views.js) ----
await test('R351: merge style is refused without admin or catalog delete', () => {
  ok(has('views.js', "if (!(admin || (canWrite && canS('catalog', 'd')))) return toast("), 'guard before the merge');
});

// ---- R268: finance payment buttons check the rights in the handler, not only by hiding ----
await test('R268: record and delete payment need their finance rights', () => {
  ok(has('admin.js', "if (!canWrite || !canS('finance', 'a')) return toast("), 'record guard');
  ok(has('admin.js', "if (!canWrite || !canS('finance', 'd')) return toast("), 'delete guard');
});

// ---- R270: duplicate-ID clean-up needs the aging edit right (aging.js) ----
await test('R270: duplicate piece ID clean-up is refused without the aging edit right', () => {
  ok(has('aging.js', "if (!(admin || (canWrite && canS('aging', 'e')))) return toast("), 'guard at the start of agDupFix');
});

// ---- R271: returns form (returns.js) ----
await test('R271: returns form checks write right, lock date, back days, amount and paid claim', () => {
  ok(has('returns.js', "if (!rtMay('e')) return $('rtErr').textContent = 'You have view-only access.'"), 'write right');
  ok(has('returns.js', 'if (locked(doc.date) || (had && locked(r.date)))'), 'lock date');
  ok(has('returns.js', "if (!admin && +SET().backDays > 0 && doc.date < addDays("), 'back days');
  ok(has('returns.js', 'if (!(+a >= 0) || +a > 1e7)'), 'amount range');
  ok(has('returns.js', "claim === 'paid' && r.claim !== 'paid' && (!seeMoney || !(doc.amt > 0))"), 'paid claim needs money right and an amount');
});

// ---- R364: returns report shows every channel it adds up (returns.js) ----
await test('R364: a channel outside the fixed list still gets a row in the report', () => {
  ok(has('returns.js', "[...RT_CH, ...Object.keys(by).filter(c => !RT_CH.includes(c))].filter(c => by[c])"), 'rows from all channels');
});

// ---- R279 / R363: holding cost save is admin only and single-flight (aging.js) ----
await test('R279: holding cost save is admin only and not sent twice at once', () => {
  ok(has('aging.js', 'if (!admin || hcSaving) return;'), 'guard');
  ok(has('aging.js', 'finally { hcSaving = false; }'), 'released after the save');
});

// ---- R284: opening the scanner stops a scanner that is still running (mobile.js) ----
await test('R284: a running scanner is stopped before a new one opens', () => {
  ok(has('mobile.js', 'if (CAM.inst) { const old = CAM.inst; CAM.inst = null; try { await old.stop(); }'), 'stop before the new start');
});

// ---- R285: store changes go to the Activity Log; delete needs admin ----
await test('R285: store item and stock changes are logged; store delete checks admin', () => {
  ok(has('store.js', "logIt((old.name ? 'Store item changed: ' : 'Store item added: ')"), 'item log');
  ok(has('store.js', "logIt(`Store: ${mode === 'use' ? 'used' : 'added'}"), 'movement log');
  ok(has('store.js', "$('stDel').onclick = async () => { if (!admin) return toast("), 'admin check on delete');
});

// ---- R283: re-adding a removed user is not a PIN change (admin.js) ----
await test('R283: a removed user added again is reported as added, not as a PIN change', () => {
  ok(has('admin.js', 'const readd = !!(old && old.removed);'), 'readd flag');
  ok(has('admin.js', "toast(toRole ? 'Role updated. Tell them the new PIN.' : old && !readd ? 'PIN changed'"), 'toast uses it');
});

// ---- R300: the empty row of the aging sold table has as many columns as the header (aging.js) ----
await test('R300: sold table empty row uses 5 columns without money, 10 with money', () => {
  ok(has('aging.js', 'colspan="${seeMoney ? 10 : 5}" class="empty">Nothing went out'), 'colspan follows seeMoney');
});

// ---- R373: pinch zoom is allowed (index.html) ----
await test('R373: the viewport meta does not block pinch zoom', () => {
  const m = read(path.join(ROOT, 'public', 'index.html')).match(/<meta name="viewport"[^>]*>/);
  ok(m && !/maximum-scale|user-scalable=no/.test(m[0]), 'viewport: ' + (m && m[0]));
});

// ---- R374: every dialog has a name, and the close button can be reached by Tab (index.html, chat-d.js, extras.js) ----
await test('R374: every dialog in index.html has an accessible name', () => {
  const dialogs = read(path.join(ROOT, 'public', 'index.html')).match(/<dialog\b[^>]*>/g) || [];
  ok(dialogs.length >= 30, 'dialogs found: ' + dialogs.length);
  const unnamed = dialogs.filter(d => !/aria-label(ledby)?="/.test(d));
  eq(unnamed, [], 'unnamed dialogs');
});
await test('R374: the injected close button is not taken out of the Tab order', () => {
  ok(!has('extras.js', 'class="dx" tabindex="-1"'), 'extras.js');
  ok(!has('chat-d.js', 'class="dx" tabindex="-1"'), 'chat-d.js');
});

// ---- R375: the Hindi / Gujarati file is saved with the app shell (sw.js) ----
await test('R375: the service worker saves js/i18n.js with the shell', () => {
  ok(has('../sw.js', "new URL('js/i18n.js?v=' + ver, location.origin).href"), 'i18n added to the shell files');
});

// ---- R288: print stylesheet (css/app.css) ----
await test('R288: printing hides navigation and dialogs, and does not clip wide tables', () => {
  const css = read(path.join(ROOT, 'public', 'css', 'app.css'));
  ok(/@media print\s*\{/.test(css), '@media print block');
  ok(/\.scroll[^{]*\{\s*overflow:\s*visible !important/.test(css), '.scroll not clipped in print');
  ok(/nav, aside[^{]*\{\s*display: none !important/.test(css), 'navigation hidden in print');
});

// ---- R287: the app's own confirm for EDP delete (edp.js) ----
await test('R287: EDP delete uses the app dialog, not the browser confirm', () => {
  ok(has('edp.js', "if (!(await confirm2(`Delete the ${EDP_KIND[W.kind].toLowerCase()} of ${fD(W.date)}?`"), 'confirm2 used');
  ok(!has('edp.js', 'if (!confirm(`Delete the'), 'no native confirm');
});

// ---- R281 (save order): the local save writes photos before the report (edp.js) ----
await test('R281: local save writes the photos before the report that uses them', () => {
  ok(has('edp.js', "for (const [n, img] of adds) await putAtt(edpPhId(W.key, n), { img, at: Date.now() }); await put('edp', W.key, c.doc);"), 'order');
});

// ---- R360 / R359 / R371 html lang: checked against the current code; no change needed ----
await test('R371: the page language is set when the language changes (extras.js applyLang)', () => {
  ok(has('extras.js', 'document.documentElement.lang = LANG;'), 'html lang follows the language');
});

done();
