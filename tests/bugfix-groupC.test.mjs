// Bug fixes, group C (decided by the owner): EON-F13-002, EON-F14-006, EON-F14-007, EON-F15-007, EON-F20-007. Made-up data only.
// Run: node --no-warnings tests/bugfix-groupC.test.mjs
// The client files are checked by running the changed functions on their own (no browser). The 390 px / 1440 px checks are in
// tests/edp-morning-view.browser.mjs (EDP morning check) and were run by hand for the label sheet (see the fix report).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, eq, ok, done } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => readFileSync(path.join(root, f), 'utf8');
const MOBILE = read('public/js/mobile.js'), EDP = read('public/js/edp.js'), CORE = read('public/js/core.js');
const I18N = read('public/js/i18n.js'), INV = read('public/js/yj/inventory.js'), CFS = read('public/js/cf-shim.js');
const SERVER = read('functions/api/[[path]].js');
const DEVA_GUJ = /[\u0900-\u097F\u0A80-\u0AFF]/;

// ---- F13-002: a label counts once while it is held still; a second label with the same code counts again ----
// Runs the real camHit() from mobile.js with a fake clock.
function camRun(frames) {
  const src = MOBILE.slice(MOBILE.indexOf('function camHit(txt) {'), MOBILE.indexOf('async function openCam('));
  const CAM = { held: null, cb: null, cont: true };
  const counted = [];
  CAM.cb = code => { counted.push(code); return true; };
  const els = { camDlg: { open: true }, camMsg: { textContent: '', className: '' }, camLog: { children: [], prepend(li) { this.children.unshift(li); } }, qsMsg: null };
  const $ = id => els[id];
  const CAM_GAP = 400;
  const camNorm = t => String(t);
  const camMsg = () => {};
  const clock = { t: 0 };
  const Date = { now: () => clock.t };
  const navigator = {};
  const document = { createElement: () => ({ textContent: '', className: '' }) };
  const V = { skuBy: {} }, pcNum = () => false;
  const fn = new Function('CAM', 'CAM_GAP', 'camNorm', 'camMsg', '$', 'Date', 'navigator', 'document', 'closeCam', 'V', 'pcNum', src + '\nreturn camHit;');
  const camHit = fn(CAM, CAM_GAP, camNorm, camMsg, $, Date, navigator, document, () => {}, V, pcNum);
  for (const [code, at] of frames) { clock.t = at; camHit(code); }
  return counted;
}
const range = (from, to, step = 83) => { const a = []; for (let t = from; t <= to; t += step) a.push(t); return a; };

await test('F13-002 one label held still counts once (frames about every 83 ms for 2 s)', async () => {
  const frames = range(0, 2000).map(t => ['SKU-DEMO-1', 1000 + t]);
  eq(camRun(frames), ['SKU-DEMO-1'], 'one count');
});

await test('F13-002 two physical labels with the same code, one after the other, count twice', async () => {
  // label A in view 0-300 ms, label B (same code) in view 900-1400 ms: a 600 ms gap with no frame
  const frames = [...range(0, 300).map(t => ['SKU-DEMO-2', t]), ...range(900, 1400).map(t => ['SKU-DEMO-2', t])];
  eq(camRun(frames), ['SKU-DEMO-2', 'SKU-DEMO-2'], 'both labels counted (was one)');
});

await test('F13-002 a different code always counts, and a one-frame gap does not split a held label', async () => {
  const frames = [...range(0, 500).map(t => ['SKU-DEMO-3', t]), ...range(580, 900).map(t => ['SKU-DEMO-4', t]), ...range(1000, 1200).map(t => ['SKU-DEMO-3', t])];
  eq(camRun(frames), ['SKU-DEMO-3', 'SKU-DEMO-4', 'SKU-DEMO-3'], 'three counts');
  // a short hiccup (about 3 missed frames, 250 ms) does not count the same label again
  const hiccup = [...range(0, 500).map(t => ['SKU-DEMO-5', t]), ...range(750, 1200).map(t => ['SKU-DEMO-5', t])];
  eq(camRun(hiccup), ['SKU-DEMO-5'], 'still one count');
});

await test('F13-002 the fixed 2 s window is gone from camHit', async () => {
  const src = MOBILE.slice(MOBILE.indexOf('function camHit(txt) {'), MOBILE.indexOf('async function openCam('));
  ok(!/now - was < 2000/.test(src), 'no fixed 2 s window');
  ok(/CAM_GAP/.test(src) && /CAM\.held/.test(src), 'the held-label rule is used');
});

// ---- F14-006: an admin may correct a saved morning check in the app (same as the server rule) ----
await test('F14-006 the client allows an admin to edit a saved morning check, others still view-only', async () => {
  const line = EDP.split('\n').find(l => l.startsWith('const edpCanEdit ='));
  ok(line && /!\(W\.kind === 'mc' && !W\.isNew && !admin\)/.test(line), 'edpCanEdit: saved mc is locked unless admin');
  // the same rule as the server: EDP_MC_LOCKED unless u.level is admin
  ok(/was\.kind === 'mc' && u\.level !== 'admin'/.test(SERVER), 'server rule: a saved mc is locked unless admin');
  // run the rule itself
  const saved = { kind: 'mc', isNew: false }, fresh = { kind: 'mc', isNew: true };
  const body = line.slice(line.indexOf('=>') + 2).replace(/;\s*\/\/.*$/, '').trim().replace(/;$/, '');
  const edit = (W, adm) => new Function('canWrite', 'canS', 'admin', 'W', 'return ' + body + ';')(true, () => true, adm, W);
  eq(!!edit(saved, true), true, 'admin can correct a saved morning check');
  eq(!!edit(saved, false), false, 'staff cannot change a saved morning check');
  eq(!!edit(fresh, false), true, 'a new morning check is still open to staff with the add right');
});

// ---- F14-007: a reopened draft says how many photos were not saved ----
// Runs the real edpLoad() on a draft with 2 photos that were never saved.
await test('F14-007 a restored draft reports the photos that were not saved (count)', async () => {
  const blankSrc = EDP.split('\n').find(l => l.startsWith('const edpBlank ='));
  const start = EDP.indexOf('function edpLoad(kind, date, saved) {');
  const end = EDP.indexOf('\n}\n', start) + 3;
  // a challan draft (kind dr) of a saved report: photos 1 and 2 were saved, 3 and 4 were added in the draft and never saved
  const drafts = { 'dr-2026-12-01': { base: 5, d: { kind: 'dr', rows: [{}], purchase: [{}], ticks: [], times: {}, notes: 'Made-up', photos: [1, 2, 3, 4] }, t: 1 } };
  const fn = new Function('edpDrafts', 'edpDraftDrop', blankSrc + '\n' + EDP.slice(start, end) + '\nreturn edpLoad;')(() => drafts, () => {});
  const W = fn('dr', '2026-12-01', { kind: 'dr', date: '2026-12-01', rows: [{}], purchase: [{}], ticks: [], times: {}, notes: '', photos: [1, 2], _at: 5 });
  eq(W.restored, true, 'draft restored');
  eq(W.d.photos, [1, 2], 'only the photos that were saved are kept');
  eq(W.lostPh, 2, 'two photos were not saved');
  // a new morning check whose draft has 3 photos, none saved yet
  const mcDraft = { 'mc-2026-12-01': { base: 0, d: { kind: 'mc', ticks: ['c1'], qty: {}, extra: [], notes: 'Made-up', photos: [1, 2, 3] }, t: 1 } };
  const fn2 = new Function('edpDrafts', 'edpDraftDrop', blankSrc + '\n' + EDP.slice(start, end) + '\nreturn edpLoad;')(() => mcDraft, () => {});
  const W2 = fn2('mc', '2026-12-01', null);
  eq(W2.lostPh, 3, 'a new day with a draft of 3 unsaved photos: three lost');
  eq(W2.restored, true, 'the new-day draft is restored');
  ok(/id="edpLost"/.test(EDP) && /W\.lostPh/.test(EDP), 'the form shows the lost-photo line');
  ok(I18N.includes('{0} photo(s) not saved: attach them again.|'), 'the message is translated (Hindi and Gujarati) in i18n.js');
  const row = I18N.split('\n').find(l => l.startsWith('    "{0} photo(s) not saved'));
  ok(row && row.split('|').length === 3 && DEVA_GUJ.test(row.split('|')[1]) && DEVA_GUJ.test(row.split('|')[2]), 'both languages are filled');
});

// ---- F15-007: barcode bars at whole pixels (integer module width, no CSS scaling) ----
await test('F15-007 roll label bars use an integer module width and keep their drawn size', async () => {
  const block = INV.slice(INV.indexOf('function printLabels(rs)'), INV.indexOf('/* ======================= SAMPLE'));
  ok(/width: w \}/.test(block) && /draw\(2\)/.test(block) && /draw\(1\)/.test(block), 'integer module widths 2 and 1 only');
  ok(!/width: 1\.4/.test(block), 'no fractional module width');
  ok(/s\.style\.maxWidth = 'none'/.test(block) && /setAttribute\('width', pw\)/.test(block), 'SVG keeps its whole-pixel size, no CSS scaling');
  ok(/max-width:100%;height:auto/.test(INV), 'the other label rules are unchanged');
});

// ---- F20-007: server messages in Hindi and Gujarati; unknown ones give one generic sentence ----
// The server's literal fail() messages (what a user can see) and the translation table in i18n.js.
const literal = [...new Set([...SERVER.matchAll(/fail\(\d+, '[a-z_]+', '((?:[^'\\]|\\.)*)'\)/g)].map(m => m[1].replace(/\\'/g, "'")))];
const srvStart = I18N.indexOf('  /* ---------- F20-007');
const srvEnd = I18N.indexOf('  window.i18nApply = root =>');
const srvCode = I18N.slice(srvStart, srvEnd);
const SRV_ROWS = new Function('norm', 'curLang', 'window', 'console', srvCode + '\nreturn SRV;')(s => s.replace(/\s+/g, ' ').trim().toLowerCase(), () => 'en', {}, { warn() {} });

await test('F20-007 every literal server message has a Hindi and a Gujarati translation', async () => {
  ok(literal.length > 100, 'the server messages were found (' + literal.length + ')');
  const en = new Set(SRV_ROWS.map(r => r[0].replace(/\s+/g, ' ').trim().toLowerCase()));
  const missing = literal.filter(m => !en.has(m.replace(/\s+/g, ' ').trim().toLowerCase()));
  eq(missing, [], 'missing translations');
  for (const [en1, hi, gu] of SRV_ROWS) {
    ok(hi && gu && DEVA_GUJ.test(hi) && DEVA_GUJ.test(gu), 'translated: ' + en1.slice(0, 40));
  }
});

await test('F20-007 srvText: Hindi / Gujarati for a listed message, one generic sentence for an unknown one', async () => {
  // the table is evaluated again for each language (curLang() returns hi, gu or en)
  const run = lang => new Function('norm', 'curLang', 'window', 'console', srvCode + '\nreturn window.srvText;')(s => s.replace(/\s+/g, ' ').trim().toLowerCase(), () => lang, {}, { warn() {} });
  const hi = run('hi'), gu = run('gu'), en = run('en');
  eq(hi('Chat not found'), 'चैट नहीं मिली', 'Hindi message');
  eq(gu('Chat not found'), 'ચૅટ મળી નથી', 'Gujarati message');
  eq(hi('Not saved', undefined), 'सेव नहीं हुआ', 'prefix alone is translated');
  eq(hi('PIN must be 4 to 8 digits', 'Not saved'), 'सेव नहीं हुआ: PIN 4 से 8 अंकों का होना चाहिए', 'prefix + message');
  eq(hi('Some new server text nobody translated'), 'कुछ गलत हुआ, दोबारा कोशिश करें।', 'Hindi generic sentence');
  eq(gu('Some new server text nobody translated'), 'કંઈક ખોટું થયું, ફરી પ્રયાસ કરો.', 'Gujarati generic sentence');
  eq(en('Some new server text nobody translated'), 'Some new server text nobody translated', 'English stays as the server sent it');
  eq(en('Chat not found', 'Not saved'), 'Not saved: Chat not found', 'English with prefix as before');
});

await test('F20-007 the client shows the translated text (core.js failMsg, cf-shim login)', async () => {
  const fm = CORE.slice(CORE.indexOf('const srvT ='), CORE.indexOf('let booting = true'));
  ok(/srvT\(m, 'Not saved'\)/.test(fm) && /srvT\(m\.replace/.test(fm) && /srvT\(m\)/.test(fm), 'failMsg uses the translated server text');
  ok(!/'Not saved: ' \+ m/.test(fm), 'no raw English "Not saved: " + server text left');
  ok(/window\.srvText\(j\.error\.message\)/.test(CFS), 'login error uses the translation');
});

// ---- no Devanagari or Gujarati script in src files other than i18n.js ----
await test('no Devanagari or Gujarati script in the changed src files (only i18n.js has it)', async () => {
  // public/js/yj/inventory.js already had Hindi text on the base branch (not part of this change), so it is not listed here
  for (const f of ['public/js/mobile.js', 'public/js/edp.js', 'public/js/core.js', 'public/js/cf-shim.js', 'functions/api/[[path]].js'])
    ok(!DEVA_GUJ.test(read(f)), f + ' has Devanagari/Gujarati');
});

done();
