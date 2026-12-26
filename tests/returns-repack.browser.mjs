// Repacking in a real browser, the whole flow (made-up data only): scan worn returns, make a challan, receive it back in two parts,
// the pieces in stock exactly once, print and Excel, cancel, a user without the Sales return right, the report, and a 390 px phone.
// Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs [SHOTS=dir] node tests/returns-repack.browser.mjs
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8846;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };
const SHOTS = process.env.SHOTS || '';
const T = new Date(Date.now() + 19800000).toISOString().slice(0, 10), NO = n => 'RP-' + T.slice(2, 4) + T.slice(5, 7) + '-' + String(n).padStart(3, '0');
const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'], company: 'Test Co', state: 'Gujarat' });
app.seed('products', 'p1', { code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'], loc: 'Main', brand: 'ZQ', cat: 'KURTA', sale: { M: 1050, L: 1050 }, mrp: { M: 1999, L: 1999 }, active: true });
app.seed('txns', 'i1', { type: 'in', no: 'IN-1', date: T, party: 'Vendor A', status: 'ok', at: Date.now() - 5000, lines: [{ pid: 'p1', size: 'M', qty: 3, loc: 'Main', ser: [1, 2, 3] }, { pid: 'p1', size: 'L', qty: 20, loc: 'Main', ser: Array.from({ length: 20 }, (_, i) => i + 4) }] });
app.seed('txns', 'd1', { type: 'out', no: 'D-1', date: T, party: 'Customer A', ref: 'ORD-TEST-1', status: 'ok', at: Date.now() - 4000, lines: [{ pid: 'p1', size: 'M', qty: 2, rate: 1050, loc: 'Main', ser: [1, 2] }, { pid: 'p1', size: 'L', qty: 12, rate: 1050, loc: 'Main', ser: Array.from({ length: 12 }, (_, i) => i + 4) }] });
app.DB.raw.prepare("INSERT INTO counters (k, v) VALUES ('piece', 23)").run(); // piece IDs 1 to 23 are used by the made-up stock above
const base = { dashboard: 'v', scan: 'va', overview: 'v', in: 'va', out: 'va', catalog: 'vae', reports: 'v' };
const role = (id, rights) => { app.seed('roles', id, { name: 'Test ' + id, rights, money: false, export: true }); app.seed('ops', id, { name: 'U ' + id, role: id, cos: ['eon'] }); };
role('nosret', { ...base, returns: 'va' }); // may use Returns, may not add sales returns
role('see', { ...base, returns: 'v' });
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
const HOP = new Set(['host', 'connection', 'content-length', 'accept-encoding']);
const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname.startsWith('/api/')) {
      let body = ''; for await (const c of req) body += c;
      const h = {}; for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !HOP.has(k)) h[k] = v;
      h.origin = 'http://localhost';
      const r = await app.mod.onRequest({ request: new Request('http://localhost' + u.pathname + u.search, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body || '{}' }), env: app.env, waitUntil: () => {} });
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' }); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const file = path.join(PUB, p); if (!file.startsWith(PUB)) { res.writeHead(403); res.end(); return; }
    const b = await readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(b);
  } catch (e) { res.writeHead(404); res.end('not found'); }
});
await new Promise(r => server.listen(PORT, r));

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const errs = [];
async function openAs(user, w = 1440, h = 900) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: SHOTS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': user } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(user + ' ' + w + ' PAGEERR ' + e.message.slice(0, 200)));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(user + ' ' + w + ' CON ' + m.text().slice(0, 200)); });
  await p.goto(`http://localhost:${PORT}/#returns`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  await p.evaluate(() => { window.__saved = []; window.save = async (filename, data) => { window.__saved.push([filename, data ? data.byteLength || data.length || 0 : 0]); window.__last = data; }; });
  return p;
}
const seg = async (p, k) => { await p.click(`#rtSeg button[data-rt="${k}"]`); await p.waitForTimeout(500); };
const toastOf = p => p.evaluate(() => document.getElementById('toast').textContent);
const shot = async (p, name, full = true) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: full }); };
const idle = p => p.waitForFunction(() => !rtBusy, null, { timeout: 20000 });
const scan = async (p, awb, pc) => { await seg(p, 'scan'); await p.fill('#rtAwb', awb); await p.selectOption('#rtCh', 'Myntra'); await p.selectOption('#rtCond', 'worn'); await p.fill('#rtPc', pc || ''); await p.click('#rtGo'); await idle(p); await p.waitForTimeout(400); };
const stock = p => p.evaluate(() => ({ L: V.stock['p1|L|Main'] || 0, M: V.stock['p1|M|Main'] || 0, pc2: (V.pc[2] || {}).st, sret: V.txns.filter(t => t.type === 'sret' && live(t)).map(t => [t.note, t.lines[0].qty, t.lines[0].loc]) }));
const st = p => p.evaluate(() => Object.values(D.repack).sort((a, b) => a.no < b.no ? -1 : 1).map(c => [c.no, c.status, c.lines.slice().sort((a, b) => a.awb < b.awb ? -1 : 1).map(l => l.back + '/' + l.sent).join(' ')]));
// the key of one challan line on the screen ("challan id|line number"), found by its AWB
const key = (p, awb) => p.evaluate(a => { for (const c of Object.values(D.repack)) { const i = c.lines.findIndex(l => l.awb === a); if (i >= 0 && c.status !== 'cancelled') return c.id + '|' + i; } return ''; }, awb);

// ---------- admin, desktop: the whole flow ----------
const p = await openAs('admin');
await scan(p, 'TESTRP0001', 'TK-1_L'); await scan(p, 'TESTRP0002', 'EE000002'); await scan(p, 'TESTRP0003', '');
let s0 = await stock(p);
check('worn returns are saved and are not in stock (L 8, M 1, piece 2 out)', s0.L === 8 && s0.M === 1 && s0.pc2 !== 'in' && s0.sret.length === 0, s0);
check('scan list says Waiting for repacking', (await p.evaluate(() => [...document.querySelectorAll('#tRtToday tbody tr')].map(r => r.innerText))).filter(x => /Waiting for repacking/.test(x)).length === 3);
await seg(p, 'pack');
check('made-up sample is gone and the empty note shows', !(await p.evaluate(() => document.getElementById('rtBody').innerText)).includes('SAMPLE') && (await p.evaluate(() => document.getElementById('rtBody').innerText)).includes('No repacking challan is saved yet'));
check('challan number preview is the next of the month', await p.evaluate(no => [...document.querySelectorAll('#rtBody input[readonly]')].some(i => i.value === no), NO(1)));
await p.check('[data-pkchk="TESTRP0001"]'); await p.waitForTimeout(200);
check('ticking gives 1 piece by default', await p.evaluate(() => RT.pk.TESTRP0001) === 1);
await p.click('[data-pkq="TESTRP0001"][data-n="5"]'); await p.waitForTimeout(200);
await p.check('[data-pkchk="TESTRP0002"]'); await p.waitForTimeout(200);
check('a parcel with a piece ID is one piece (no count box)', await p.evaluate(() => !document.querySelector('[data-pkn="TESTRP0002"]') && /one piece/.test(document.getElementById('tPkOut').innerText)));
await p.fill('[data-pkn="TESTRP0003"]', '2'); await p.press('[data-pkn="TESTRP0003"]', 'Tab'); await p.waitForTimeout(300);
await p.fill('[data-pkn="TESTRP0003"]', '1500'); await p.press('[data-pkn="TESTRP0003"]', 'Tab'); await p.waitForTimeout(300);
check('pieces are capped at 999', await p.evaluate(() => RT.pk.TESTRP0003) === 999);
await p.fill('[data-pkn="TESTRP0003"]', '2'); await p.press('[data-pkn="TESTRP0003"]', 'Tab'); await p.waitForTimeout(300);
await p.click('#rpGo'); await p.waitForTimeout(300);
check('no unit: asked for it, nothing saved', /repacking unit/.test(await toastOf(p)) && (await st(p)).length === 0, await toastOf(p));
await p.fill('#rpUnit', 'Test Repack Bench'); await p.press('#rpUnit', 'Tab'); await p.waitForTimeout(200);
check('preview: 3 AWB, 8 pieces', /Selected: 3 AWB · 8 pieces/.test(await p.evaluate(() => document.getElementById('rtBody').innerText)));
await shot(p, 'send-out-1440');
await p.click('#rpGo'); await idle(p); await p.waitForTimeout(500);
check('challan saved with the first number, open', JSON.stringify(await st(p)) === JSON.stringify([[NO(1), 'open', '0/5 0/1 0/2']]), await st(p));
check('toast names the challan', (await toastOf(p)).includes(NO(1)), await toastOf(p));
check('nothing waits to be sent now; the next number shows', await p.evaluate(no => !document.getElementById('tPkOut') && [...document.querySelectorAll('#rtBody input[readonly]')].some(i => i.value === no), NO(2)));
check('unit is remembered and offered again', await p.evaluate(() => document.getElementById('rpUnit').value === 'Test Repack Bench' && [...document.querySelectorAll('#dlRpUnit option')].some(o => o.value === 'Test Repack Bench')));
check('KPI shows 8 pieces at repacking', /At repacking\s*8/.test(await p.evaluate(() => document.getElementById('rtKpi').innerText)), await p.evaluate(() => document.getElementById('rtKpi').innerText.slice(0, 200)));
await shot(p, 'challan-saved-1440');
s0 = await stock(p); check('still not in stock while at repacking', s0.L === 8 && s0.sret.length === 0, s0);
await seg(p, 'scan');
check('Today · scan says At repacking · number', (await p.evaluate(() => document.getElementById('tRtToday').innerText)).split('At repacking · ' + NO(1)).length === 4);
await seg(p, 'all');
check('All returns says At repacking · number', (await p.evaluate(() => document.getElementById('tRtAll').innerText)).includes('At repacking · ' + NO(1)));
check('returns Excel export says At repacking', await p.evaluate(no => EXPORTS.returns().rows.every(r => r[7] === 'At repacking · ' + no), NO(1)));
// a return on a challan: its condition cannot be changed in the edit window
await p.click('#tRtAll [data-rtedit]'); await p.waitForTimeout(300);
check('edit window: condition, SKU and date are fixed while on a challan', await p.evaluate(() => document.getElementById('rtEcond').disabled && document.getElementById('rtEsku').disabled && document.getElementById('rtEdate').disabled && !document.getElementById('rtEstk') && /On repacking challan/.test(document.getElementById('rtDlgB').innerText)));
await p.click('#rtCancel');
// receive: part
await seg(p, 'pack');
const k1 = await key(p, 'TESTRP0001'), k2 = await key(p, 'TESTRP0002'), k3 = await key(p, 'TESTRP0003');
await p.fill(`[data-rbin="${k1}"]`, '9'); await p.press(`[data-rbin="${k1}"]`, 'Tab'); await p.waitForTimeout(300);
check('received now cannot be more than is out (9 becomes 5)', await p.evaluate(k => document.querySelector(`[data-rbin="${k}"]`).value === '5', k1) && /Only 5 pieces/.test(await toastOf(p)), await toastOf(p));
await p.fill(`[data-rbin="${k1}"]`, '-4'); await p.press(`[data-rbin="${k1}"]`, 'Tab'); await p.waitForTimeout(300);
check('a negative count becomes 0', await p.evaluate(k => document.querySelector(`[data-rbin="${k}"]`).value === '', k1));
await p.fill(`[data-rbin="${k1}"]`, '3'); await p.press(`[data-rbin="${k1}"]`, 'Tab'); await p.waitForTimeout(300);
await p.fill(`[data-rbin="${k3}"]`, '1'); await p.press(`[data-rbin="${k3}"]`, 'Tab'); await p.waitForTimeout(300);
await p.click('[data-rbgo]'); await idle(p); await p.waitForTimeout(600);
check('receipt 1 saved: Partly back', JSON.stringify(await st(p)) === JSON.stringify([[NO(1), 'part', '3/5 0/1 1/2']]), await st(p));
s0 = await stock(p);
check('3 pieces of the SKU line are in stock through one sales return; the text-only line is not', s0.L === 11 && s0.sret.length === 1 && s0.sret[0][1] === 3 && s0.sret[0][2] === 'Main', s0);
check('receipt toast', /Receipt saved\. Pieces are back in Main\. 1 without SKU: received as text only\./.test(await toastOf(p)), await toastOf(p));
check('the return is linked to its stock entry (r.txn)', await p.evaluate(() => { const r = Object.values(D.returns).find(x => x.awb === 'TESTRP0001'); return !!r.txn && D.txns[r.txn].type === 'sret'; }));
check('card shows the receipt, what is still out, and the text-only note', await p.evaluate(() => { const t = document.querySelector('.rpcard').innerText; return /Receipt 1 · /.test(t) && /Partly back/.test(t) && /received as text only/.test(t) && /Back in Main/.test(t); }));
await shot(p, 'receive-part-1440');
await seg(p, 'scan');
check('scan list: still at repacking with the count that is back', (await p.evaluate(() => document.getElementById('tRtToday').innerText)).includes(`At repacking · ${NO(1)} · 3 of 5 back`));
await seg(p, 'pack');
// receive: the rest
for (const k of [k1, k2, k3]) { await p.click(`[data-rbq="${k}"][data-n="all"]`); await p.waitForTimeout(250); }
await p.click('[data-rbgo]'); await idle(p); await p.waitForTimeout(600);
check('receipt 2 saved: Closed', JSON.stringify(await st(p)) === JSON.stringify([[NO(1), 'closed', '5/5 1/1 2/2']]), await st(p));
s0 = await stock(p);
check('all pieces in stock exactly once: L 8+5, piece 2 back, three entries (3, 2, 1)', s0.L === 13 && s0.M === 2 && s0.pc2 === 'in' && s0.sret.length === 3 && s0.sret.map(x => x[1]).sort().join() === '1,2,3', s0);
await p.evaluate(async () => { const c = Object.values(D.repack)[0]; await rpStockRcpt(c.id, 0); await rpStockRcpt(c.id, 1); refresh(); }); await p.waitForTimeout(500);
const s1 = await stock(p);
check('asking again adds nothing (never twice)', s1.L === 13 && s1.sret.length === 3, s1);
check('no Add to stock button is left; KPI shows 0 at repacking', await p.evaluate(() => !document.querySelector('[data-rbadd]') && /At repacking\s*0/.test(document.getElementById('rtKpi').innerText)));
await p.click('[data-rpview]'); await p.waitForTimeout(300);
await shot(p, 'receive-closed-1440');
// filter and search
await p.click('[data-rpf="open"]'); await p.waitForTimeout(250);
check('filter Open hides the closed challan', await p.evaluate(() => !document.querySelector('.rpcard')));
await p.click('[data-rpf="closed"]'); await p.waitForTimeout(250);
check('filter Closed shows it', await p.evaluate(() => document.querySelectorAll('.rpcard').length === 1));
await p.click('[data-rpf="all"]'); await p.fill('#rpQ', 'testrp0003'); await p.waitForTimeout(300);
check('search by AWB finds it', await p.evaluate(() => document.querySelectorAll('.rpcard').length === 1 && document.activeElement.id === 'rpQ'));
await p.fill('#rpQ', 'nothing-like-this'); await p.waitForTimeout(300);
check('search with no match says so', await p.evaluate(() => !document.querySelector('.rpcard') && /Nothing matches/.test(document.getElementById('rpCards').innerText)), await p.evaluate(() => [RT.rpq, document.getElementById('rpCards').innerText.slice(0, 200)]));
await p.fill('#rpQ', NO(1).toLowerCase()); await p.waitForTimeout(300);
check('search by challan number finds it', await p.evaluate(() => document.querySelectorAll('.rpcard').length === 1));
await p.fill('#rpQ', ''); await p.waitForTimeout(300);
// print and Excel
await p.click('[data-rpprint]'); await p.waitForFunction(() => window.__saved.length > 0, null, { timeout: 20000 });
const pdf = await p.evaluate(() => window.__saved[0]);
check('print: a PDF of the challan is made', /^Repacking-challan-RP-\d{4}-001.*\.pdf$/.test(pdf[0]) && pdf[1] > 2000, pdf);
if (SHOTS) await writeFile(path.join(SHOTS, 'challan.pdf'), Buffer.from(await p.evaluate(() => Array.from(new Uint8Array(window.__last)))));
await p.click('#rtBody [data-x="xlsx"]'); await p.waitForFunction(() => window.__saved.length > 1, null, { timeout: 20000 });
const xl = await p.evaluate(() => window.__saved[1]);
check('Excel: the challans are exported', /^Repacking-challans.*\.xlsx$/.test(xl[0]) && xl[1] > 1000, xl);
check('Excel rows: one per line with sent, back and stock', await p.evaluate(() => { const x = EXPORTS.returns(); const r = a => x.rows.find(y => y[4] === a); return x.rows.length === 3 && r('TESTRP0001')[8] === 5 && r('TESTRP0001')[9] === 5 && r('TESTRP0001')[12] === 'Back in Main' && r('TESTRP0003')[12] === 'Received as text only'; }));
// the print page (the app's own print view, used when the text is not Latin): looked at as a picture
{ const [pop] = await Promise.all([p.context().waitForEvent('page'), p.evaluate(() => { const c = Object.values(D.repack)[0]; const keep = window.doPdf; window.doPdf = (x, h, o) => printHtml(x, h, o); rpPrint(c.id); window.doPdf = keep; })]);
  await pop.waitForLoadState(); await pop.waitForTimeout(300);
  const txt = await pop.evaluate(() => document.body.innerText);
  check('print page: number, unit, lines, totals and the receipts', txt.includes('Repacking challan ' + NO(1)) && txt.includes('Test Repack Bench') && txt.includes('TESTRP0001') && /Total/.test(txt) && /Receipt 2:/.test(txt) && /Prepared by/.test(txt), txt.slice(0, 200));
  if (SHOTS) { await pop.setViewportSize({ width: 1000, height: 700 }); await pop.screenshot({ path: path.join(SHOTS, 'print-view.png'), fullPage: true }); }
  await pop.close(); }
// report
await seg(p, 'rep');
{ const rp = await p.evaluate(() => { const h = [...document.querySelectorAll('#tRtRep thead th')].map(x => x.textContent), f = [...document.querySelectorAll('#tRtRep tfoot td')].map(x => x.textContent); return [f[h.indexOf('At repacking')], f[h.indexOf('Back from repacking')], f[h.indexOf('Back in stock')]]; });
  check('report has At repacking and Back from repacking (0 and 3 now; 2 of them back in stock)', rp.join() === '0,3,2', rp); }
// cancel: a new challan with nothing received
await scan(p, 'TESTRP0004', 'TK-1_L'); await seg(p, 'pack');
await p.check('[data-pkchk="TESTRP0004"]'); await p.waitForTimeout(200); await p.click('#rpGo'); await idle(p); await p.waitForTimeout(500);
check('second challan takes the next number', (await st(p)).map(x => x[0]).join() === NO(1) + ',' + NO(2), await st(p));
await seg(p, 'rep');
check('report: 1 at repacking now', await p.evaluate(() => { const h = [...document.querySelectorAll('#tRtRep thead th')].map(x => x.textContent), f = [...document.querySelectorAll('#tRtRep tfoot td')].map(x => x.textContent); return f[h.indexOf('At repacking')] === '1'; }));
await seg(p, 'pack');
check('only the open challan with no receipt can be cancelled', await p.evaluate(() => document.querySelectorAll('[data-rpcancel]').length === 1));
await p.click('[data-rpcancel]'); await p.waitForTimeout(300); await p.click('#cfDlg button.b-ind'); await idle(p); await p.waitForTimeout(600);
check('cancelled: the parcel waits for repacking again', (await st(p))[1][1] === 'cancelled' && await p.evaluate(() => !!document.querySelector('[data-pkchk="TESTRP0004"]')), await st(p));
await seg(p, 'scan');
check('scan list: back to Waiting for repacking', /TESTRP0004[\s\S]*Waiting for repacking/.test(await p.evaluate(() => document.querySelector('#tRtToday tbody tr').innerText)));
check('corrections are written on the screen', await (async () => { await seg(p, 'pack'); const t = await p.evaluate(() => document.getElementById('rtBody').innerText); return /an admin can cancel a challan while nothing is received/.test(t) && /cancel the stock entry in Stock → Sales returns/.test(t); })());

// ---------- a user who may use Returns but may not add sales returns ----------
const q = await openAs('nosret');
await seg(q, 'pack');
await q.check('[data-pkchk="TESTRP0004"]'); await q.waitForTimeout(200); await q.fill('#rpUnit', 'Test Repack Bench'); await q.click('#rpGo'); await idle(q); await q.waitForTimeout(500);
check('staff: challan made; number after the cancelled one (not reused)', (await st(q)).map(x => x[0] + x[1]).join() === [NO(1) + 'closed', NO(2) + 'cancelled', NO(3) + 'open'].join(), await st(q));
check('staff: no Cancel button', await q.evaluate(() => !document.querySelector('[data-rpcancel]')));
await q.click('[data-rbq][data-n="all"]'); await q.waitForTimeout(250); await q.click('[data-rbgo]'); await idle(q); await q.waitForTimeout(600);
check('staff without Sales return: Add: the receipt is saved, the piece is not added, and the screen says why', (await st(q))[2][1] === 'closed' && /Receipt saved, but the piece was not added to stock: TESTRP0004 · you do not have the right to add sales returns/.test(await toastOf(q)), await toastOf(q));
// the admin then adds it
await p.goto(`http://localhost:${PORT}/#returns`); await p.reload(); await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 }); try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {} await p.waitForTimeout(600);
console.log(await p.evaluate(() => [location.hash, tab, document.getElementById('v-returns').hidden]));
await seg(p, 'pack');
await p.evaluate(no => { RT.rpx = Object.values(D.repack).find(c => c.no === no).id; refresh(); }, NO(3)); await p.waitForTimeout(300);
check('admin sees Not added to stock with an Add to stock button', await p.evaluate(() => document.querySelectorAll('[data-rbadd]').length === 1 && /Not added to stock/.test(document.getElementById('rpCards').innerText)), await p.evaluate(() => [RT.rpx, document.getElementById('rpCards').innerText.slice(0, 900)]));
await p.evaluate(() => { window.__saved = []; }); const b4 = await stock(p);
await p.click('[data-rbadd]'); await idle(p); await p.waitForTimeout(600);
const a4 = await stock(p);
check('Add to stock: one more entry of 1 piece, and the button is gone', a4.L === b4.L + 1 && a4.sret.length === b4.sret.length + 1 && await p.evaluate(() => !document.querySelector('[data-rbadd]')), [b4.L, a4.L]);
// a see-only user
const v = await openAs('see'); await seg(v, 'pack');
check('see-only: challans show, nothing can be made, received or cancelled', await v.evaluate(() => document.querySelectorAll('.rpcard').length === 3 && !document.getElementById('rpGo') && !document.querySelector('[data-rbgo]') && !document.querySelector('[data-rbin]') && !document.querySelector('[data-rpcancel]')));

// ---------- a worn or tried return never makes a stock entry before it is received back ----------
{ const n0 = async () => (await stock(p)).sret.length, L0 = async () => (await stock(p)).L;
  const edit = async awb => { await seg(p, 'all'); await p.fill('#rtQ', awb); await p.waitForTimeout(300); await p.click('#tRtAll [data-rtedit]'); await p.waitForTimeout(300); };
  const save = async () => { await p.click('#rtSave'); await idle(p); await p.waitForTimeout(500); };
  await scan(p, 'TESTWORN001', 'TK-1_L'); let a = await n0(), l = await L0();
  check('worn, scan save with a SKU: no stock entry', (await toastOf(p)) === 'Return saved. It waits for repacking.' && a === (await n0()), await toastOf(p));
  await edit('TESTWORN001');
  check('worn, edit window: the Add to stock box is off and cannot be ticked, and the window says why', await p.evaluate(() => { const b = document.getElementById('rtEstk'); return b && !b.checked && b.disabled && !document.getElementById('rtEstkN').hidden; }));
  await p.fill('#rtEnote', 'made-up note'); await save();
  check('worn, edit window saved: no stock entry, stock unchanged, still waiting for repacking', a === (await n0()) && l === (await L0()) && await p.evaluate(() => { const r = Object.values(D.returns).find(x => x.awb === 'TESTWORN001'); return !r.txn && r.note === 'made-up note' && rtStockTxt(r) === 'Waiting for repacking'; }), [a, await n0()]);
  // even with the box forced on, and through the stock function itself
  await edit('TESTWORN001'); await p.evaluate(() => { const b = document.getElementById('rtEstk'); b.disabled = false; b.checked = true; }); await save();
  check('worn, box forced on: still no stock entry', a === (await n0()) && l === (await L0()));
  const direct = await p.evaluate(async () => { const r = Object.values(D.returns).find(x => x.awb === 'TESTWORN001'); return rtStock(r, rtItem(r.sku), 'Main'); });
  check('worn, the stock function itself refuses', !!direct.err && /Repacking first/.test(direct.err) && a === (await n0()), direct);
  // a good return changed to worn in the edit window: the box goes off, nothing is added
  await scan(p, 'TESTWORN002', ''); await p.evaluate(() => { RT.cond = 'good'; });
  await p.evaluate(async () => { const r = Object.values(D.returns).find(x => x.awb === 'TESTWORN002'); await put('returns', r.id, { ...strip(r), cond: 'good' }); refresh(); }); await p.waitForTimeout(300);
  await edit('TESTWORN002'); await p.fill('#rtEsku', 'TK-1_L');
  check('good return: the box is on', await p.evaluate(() => document.getElementById('rtEstk').checked && !document.getElementById('rtEstk').disabled));
  await p.selectOption('#rtEcond', 'worn'); await p.waitForTimeout(150);
  check('changed to worn in the window: the box goes off', await p.evaluate(() => !document.getElementById('rtEstk').checked && document.getElementById('rtEstk').disabled));
  await save();
  check('good changed to worn: no stock entry', a === (await n0()) && l === (await L0()) && await p.evaluate(() => Object.values(D.returns).find(x => x.awb === 'TESTWORN002').cond === 'worn'));
  // a Wrong RTO is not added either
  await edit('TESTWORN002'); await p.selectOption('#rtEcond', 'good'); await p.selectOption('#rtEtype', 'wrong'); await p.waitForTimeout(150);
  check('Wrong RTO in the window: the box is off', await p.evaluate(() => !document.getElementById('rtEstk').checked && document.getElementById('rtEstk').disabled));
  await save(); check('Wrong RTO: no stock entry', a === (await n0()));
  // a worn return re-graded to Good by hand still goes into stock (a deliberate change), once
  await edit('TESTWORN001'); await p.selectOption('#rtEcond', 'good'); await p.waitForTimeout(150);
  check('worn changed to Good in the window: the box comes on', await p.evaluate(() => document.getElementById('rtEstk').checked && !document.getElementById('rtEstk').disabled));
  await save();
  check('re-graded to Good: one stock entry of 1 piece', (await n0()) === a + 1 && (await L0()) === l + 1, [a, await n0()]);
  check('no sales return was ever made for a return that is still worn and not received back', await p.evaluate(() => Object.values(D.returns).every(r => r.cond !== 'worn' || !rtTxn(r) || !!rpOf(r))));
  await seg(p, 'all'); await p.fill('#rtQ', ''); await p.waitForTimeout(200);
}

// ---------- phone, 390 px ----------
const m = await openAs('admin', 390, 844);
await scan(m, 'TESTRP0005', 'TK-1_L'); await scan(m, 'TESTRP0006', '');
await seg(m, 'pack');
await m.check('[data-pkchk="TESTRP0005"]'); await m.waitForTimeout(200); await m.click('[data-pkq="TESTRP0005"][data-n="2"]'); await m.waitForTimeout(200); await m.check('[data-pkchk="TESTRP0006"]'); await m.waitForTimeout(200);
await m.fill('#rpUnit', 'Test Repack Bench'); await m.press('#rpUnit', 'Tab');
const wide = pg => pg.evaluate(() => document.documentElement.scrollWidth);
check('phone: send-out fits 390 px', (await wide(m)) <= 390, await wide(m));
await shot(m, 'send-out-390');
await m.click('#rpGo'); await idle(m); await m.waitForTimeout(500);
check('phone: challan saved', (await st(m)).some(x => x[0] === NO(4) && x[1] === 'open'), await st(m));
await m.evaluate(() => document.querySelector('.rpcard').scrollIntoView()); await shot(m, 'challan-saved-390');
await m.click(`[data-rbq="${await key(m, 'TESTRP0005')}"][data-n="all"]`); await m.waitForTimeout(250); await m.click('.rpcard [data-rbgo]'); await idle(m); await m.waitForTimeout(600);
check('phone: partly back', (await st(m)).some(x => x[0] === NO(4) && x[1] === 'part'), await st(m));
check('phone: still fits 390 px', (await wide(m)) <= 390, await wide(m));
await shot(m, 'receive-part-390');
await m.click(`[data-rbq="${await key(m, 'TESTRP0006')}"][data-n="all"]`); await m.waitForTimeout(250); await m.click('.rpcard [data-rbgo]'); await idle(m); await m.waitForTimeout(600);
check('phone: closed', (await st(m)).some(x => x[0] === NO(4) && x[1] === 'closed'), await st(m));
await m.evaluate(no => { RT.rpx = Object.values(D.repack).find(c => c.no === no).id; refresh(); }, NO(4)); await m.waitForTimeout(300);
check('phone: closed challan fits 390 px', (await wide(m)) <= 390, await wide(m));
await shot(m, 'receive-closed-390');
await seg(m, 'rep'); check('phone: report fits 390 px', (await wide(m)) <= 390, await wide(m));
// Hindi: the new words are in the dictionary
await seg(m, 'pack'); await m.evaluate(() => { const l = document.getElementById('lang'); l.value = 'hi'; l.dispatchEvent(new Event('change', { bubbles: true })); }); await m.waitForTimeout(900);
const hi = await m.evaluate(() => document.getElementById('rtBody').innerText);
if (SHOTS) await writeFile(path.join(SHOTS, 'hindi.txt'), hi + '\n----\n' + await m.evaluate(() => document.getElementById('rtKpi').innerText));
check('Hindi: the Repacking screen is translated (no English headings left)', !/Send out to repacking|Back from repacking|Create repacking challan|Save receipt|Print challan|Partly back|Corrections:/.test(hi), hi.slice(0, 160));
await m.evaluate(() => { const l = document.getElementById('lang'); l.value = 'gu'; l.dispatchEvent(new Event('change', { bubbles: true })); }); await m.waitForTimeout(900);
const gu = await m.evaluate(() => document.getElementById('rtBody').innerText);
check('Gujarati: the Repacking screen is translated', !/Send out to repacking|Back from repacking|Create repacking challan|Save receipt|Print challan|Partly back|Corrections:/.test(gu), gu.slice(0, 160));
if (SHOTS) await shot(m, 'gujarati-390');

check('no page errors', errs.length === 0, errs);
await browser.close(); server.close();
console.log(`\n${bad ? bad + ' FAILED' : 'ALL PASS'}`);
process.exit(bad ? 1 : 0);
