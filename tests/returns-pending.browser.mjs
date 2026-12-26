// Returns → Pending stock in a real browser (made-up data only): the card's counts, the list, adding one piece by a typed SKU
// (exactly one stock entry), Add all, a user without the Sales return: Add right, 1440 / 1366 / 390 px layout, Hindi text.
// Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs [SHOTS=dir] node tests/returns-pending.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = +process.env.PORT || 8893;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0, good = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond && extra !== '' ? '  ' + JSON.stringify(extra) : '')); if (cond) good++; else bad++; };
const SHOTS = process.env.SHOTS || '';
const T = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'], company: 'Test Co', state: 'Gujarat' });
app.seed('products', 'p1', { code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'], loc: 'Main', brand: 'ZQ', cat: 'KURTA', sale: { M: 1050, L: 1050 }, mrp: { M: 1999, L: 1999 }, active: true });
app.seed('txns', 'i1', { type: 'in', no: 'IN-1', date: T, party: 'Vendor A', status: 'ok', at: Date.now() - 9000, lines: [{ pid: 'p1', size: 'M', qty: 6, loc: 'Main', ser: [1, 2, 3, 4, 5, 6] }] });
app.seed('txns', 'd1', { type: 'out', no: 'D-1', date: T, party: 'Customer A', ref: 'ORD-77', status: 'ok', at: Date.now() - 8000, lines: [{ pid: 'p1', size: 'M', qty: 5, rate: 1050, loc: 'Main', ser: [1, 2, 3, 4, 5] }] });
const base = { dashboard: 'v', scan: 'va', overview: 'v', in: 'va', out: 'va', catalog: 'vae', aging: 'v', reports: 'v', returns: 'vae' };
app.seed('roles', 'nosr', { name: 'No sales return', rights: { ...base, sret: 'v' }, money: false }); app.seed('ops', 'nosr', { name: 'U nosr', role: 'nosr', cos: ['eon'] });
app.seed('roles', 'see', { name: 'See only', rights: { ...base, sret: 'va', returns: 'v' }, money: false }); app.seed('ops', 'see', { name: 'U see', role: 'see', cos: ['eon'] });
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
async function openAs(user, width, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, extraHTTPHeaders: user ? { 'x-dev-user': user } : {} });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/#returns`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(700);
  await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.style.display = 'none'; });
  return p;
}
const shot = async (p, name) => { if (SHOTS) { await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.style.display = 'none'; window.scrollTo(0, 0); }); await p.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: false }); } };
const card = p => p.evaluate(() => { const c = document.getElementById('rtKpiP'); return c ? { tag: c.tagName, n: c.querySelector('b').textContent.trim(), cls: c.querySelector('b').className, sub: c.querySelector('span').textContent.trim(), title: c.querySelector('small').textContent.trim() } : null; });
const rows = (p, id) => p.evaluate(id => [...document.querySelectorAll('#' + id + ' tbody tr')].filter(r => !r.querySelector('td.note,td[colspan]')).length, id);
const toastTxt = p => p.evaluate(() => { const t = document.getElementById('toast'); return t && t.style.display !== 'none' ? t.textContent : ''; });
const noOverflow = p => p.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1);
const kpiRows = p => p.evaluate(() => [...new Set([...document.querySelectorAll('#rtKpi > *')].map(e => e.offsetTop))].length);
const srets = () => app.DB.raw.prepare("SELECT data FROM docs WHERE col='txns' AND deleted=0 AND json_extract(data,'$.type')='sret'").all().map(r => JSON.parse(r.data));
const ret = awb => { const r = app.DB.raw.prepare("SELECT data FROM docs WHERE col='returns' AND deleted=0 AND json_extract(data,'$.awb')=?").get(awb); return r && JSON.parse(r.data); };

let SKU = '';
{ // admin, 1440 px: seed made-up returns through the app's own put(), then the card and the list
  const p = await openAs('admin', 1440);
  SKU = await p.evaluate(async () => {
    const d = srvToday(), now = Date.now(), code = skuCode(D.products.p1, 'M');
    const rows = [
      { id: 'n1', awb: 'PEND-0001', ch: 'Myntra', type: 'cr', cond: 'good', claim: '' },                       // SKU not matched: no SKU
      { id: 'n2', awb: 'PEND-0002', ch: 'Shopdeck', type: 'cr', cond: 'dmg', claim: 'raise', sku: 'SKU-330' }, // SKU not matched: text the catalog does not know
      { id: 'r1', awb: 'PEND-0003', ch: 'Flipkart', type: 'rto', cond: 'good', claim: '', sku: code },         // ready: SKU known
      { id: 'r2', awb: 'PEND-0004', ch: 'Meesho', type: 'cr', cond: 'good', claim: '', sku: code, pc: 2 },     // ready: piece ID known
      { id: 'r3', awb: 'PEND-0005', ch: 'Myntra', type: 'cr', cond: 'dmg', claim: 'raise', sku: code },        // ready: damaged
      { id: 'x1', awb: 'PEND-0006', ch: 'Meesho', type: 'wrong', cond: 'good', claim: '', sku: code },         // Wrong RTO: not counted
      { id: 'x2', awb: 'PEND-0007', ch: 'Other', type: 'cr', cond: 'wrong', claim: 'raise' },                  // Wrong item: not counted
      { id: 'x3', awb: 'PEND-0008', ch: 'Flipkart', type: 'cr', cond: 'worn', claim: '', sku: code },          // Worn or tried: not counted
    ];
    for (let i = 0; i < rows.length; i++) await put('returns', rows[i].id, { ...rows[i], date: d, at: now - 1000 * (rows.length - i) });
    refresh(); return code;
  });
  await p.waitForTimeout(900);
  let c = await card(p);
  check('card: a real button titled Pending stock', !!c && c.tag === 'BUTTON' && c.title === 'Pending stock', c);
  check('card: 5 pending (Wrong RTO, Wrong item, Worn or tried not counted)', c && c.n === '5' && !/pos/.test(c.cls), c);
  check('card: small line 2 SKU not matched · 3 ready to add', c && c.sub === '2 SKU not matched · 3 ready to add', c);
  check('1440: seven cards on one line (Pending stock, and At repacking since the repacking release)', (await kpiRows(p)) === 1 && (await p.evaluate(() => document.querySelectorAll('#rtKpi > *').length)) === 7);
  check('1440: the card looks like the others (same size, font and border)', await p.evaluate(() => { const k = [...document.querySelectorAll('#rtKpi > *')], a = k[0], b = document.getElementById('rtKpiP'), s = e => { const c = getComputedStyle(e); return [c.borderRadius, c.borderTopWidth, c.backgroundColor, c.paddingLeft, c.paddingTop, c.boxShadow].join('|'); }, f = (e, q) => { const c = getComputedStyle(e.querySelector(q)); return [c.fontSize, c.fontWeight, c.fontFamily, q === 'b' ? '' : c.color].join('|'); };
    return s(a) === s(b) && ['small', 'b', 'span'].every(q => f(a, q) === f(b, q)) && a.offsetHeight === b.offsetHeight; }));
  check('1440: no sideways scroll', await noOverflow(p));
  await shot(p, 'top-1440');
  await p.focus('#rtKpiP'); await p.keyboard.press('Enter'); await p.waitForTimeout(600);
  check('keyboard: Enter on the card opens the Pending stock tab', await p.evaluate(() => RT.seg === 'pend' && document.querySelector('#rtSeg [data-rt=pend]').classList.contains('on') && !!document.getElementById('tRtPnm')));
  check('tab: Pending stock sits after All returns', await p.evaluate(() => [...document.querySelectorAll('#rtSeg button')].map(b => b.dataset.rt).join(',') === 'scan,all,pend,claims,pack,rep'));
  check('list: 2 rows in SKU not matched, 3 in Ready to add', (await rows(p, 'tRtPnm')) === 2 && (await rows(p, 'tRtPrd')) === 3);
  check('list: the headings carry the counts', await p.evaluate(() => $('rtPnmH').textContent === 'SKU not matched · 2' && $('rtPrdH').textContent === 'Ready to add · 3'));
  check('list: the typed-SKU box uses the scan form\'s datalist', await p.evaluate(() => [...document.querySelectorAll('[data-pvin]')].every(i => i.getAttribute('list') === 'dlSku' && i.classList.contains('mono'))));
  await shot(p, 'list-1440');
  // search
  await p.fill('#rtPq', 'pend-0003'); await p.waitForTimeout(300);
  check('search: only the matching AWB stays, the counts in the headings do not change', (await rows(p, 'tRtPnm')) === 0 && (await rows(p, 'tRtPrd')) === 1 && /Nothing matches/.test(await p.evaluate(() => $('tRtPnm').innerText)) && await p.evaluate(() => $('rtPnmH').textContent === 'SKU not matched · 2'));
  check('search: the box keeps the focus while typing', await p.evaluate(() => document.activeElement.id === 'rtPq'));
  await p.fill('#rtPq', ''); await p.waitForTimeout(300);
  // a wrong code
  await p.fill('[data-pvin="n1"]', 'NOPE-1'); await p.click('[data-padd="n1"]'); await p.waitForTimeout(700);
  check('wrong code: the app\'s own message, nothing added', /is not a piece ID or a SKU in the catalog/.test(await toastTxt(p)) && srets().length === 0, await toastTxt(p));
  check('wrong code: what was typed stays in the box', (await p.inputValue('[data-pvin="n1"]')) === 'NOPE-1');
  // the right SKU, pressed twice quickly: one stock entry
  await p.fill('[data-pvin="n1"]', SKU);
  await p.evaluate(() => { const b = document.querySelector('[data-padd="n1"]'); b.click(); b.click(); }); await p.waitForTimeout(2500);
  let s = srets(), r = ret('PEND-0001');
  check('add one: exactly one sales-return entry for the parcel', s.filter(t => t.note === 'Return parcel PEND-0001').length === 1 && s.length === 1, s.map(t => t.note));
  check('add one: 1 piece of the SKU into Main', s[0] && s[0].lines.length === 1 && s[0].lines[0].qty === 1 && s[0].lines[0].pid === 'p1' && s[0].lines[0].size === 'M' && s[0].lines[0].loc === 'Main', s[0] && s[0].lines);
  check('add one: the return carries the SKU and the link to the entry', !!r && r.sku === SKU && !!r.txn, r);
  check('add one: the message is the scan form\'s', (await toastTxt(p)) === 'Saved. Piece is back in Main.', await toastTxt(p));
  c = await card(p);
  check('add one: the row left the list and the counts dropped', (await rows(p, 'tRtPnm')) === 1 && c.n === '4' && c.sub === '1 SKU not matched · 3 ready to add', c);
  check('add one: the facility is remembered (erpRtFac)', await p.evaluate(() => lsGet('erpRtFac', '') === 'Main'));
  check('admin 1440: no page error', p.errs.length === 0, p.errs); await p.context().close();
}
{ // 1366 px
  const p = await openAs('admin', 1366, 800);
  check('1366: the cards on one line, no sideways scroll', (await kpiRows(p)) === 1 && await noOverflow(p), await kpiRows(p));
  check('1366: the number is not shrunk (28 px like the other cards)', await p.evaluate(() => getComputedStyle(document.querySelector('#rtKpiP b')).fontSize === '28px' && getComputedStyle(document.querySelector('#rtKpi > div b')).fontSize === '28px'));
  check('1366: no card text is cut', await p.evaluate(() => [...document.querySelectorAll('#rtKpi > * > *')].every(e => e.scrollWidth <= e.clientWidth + 1)));
  await shot(p, 'top-1366');
  await p.click('#rtKpiP'); await p.waitForTimeout(500); check('1366: the list has no sideways scroll', await noOverflow(p)); await shot(p, 'list-1366');
  check('1366: no page error', p.errs.length === 0, p.errs); await p.context().close();
}
{ // a user who may edit returns but not add sales returns
  const p = await openAs('nosr', 1366, 800);
  await p.click('#rtKpiP'); await p.waitForTimeout(500);
  const before = srets().length;
  await p.click('[data-padd="r1"]'); await p.waitForTimeout(900);
  check('no Sales return: Add right: the existing message', (await toastTxt(p)) === 'Scanning a piece back into stock needs the Sales return: Add right. Nothing was saved.', await toastTxt(p));
  check('no Sales return: Add right: nothing added, the row stays', srets().length === before && !ret('PEND-0003').txn && (await rows(p, 'tRtPrd')) === 3);
  await p.click('#rtPselB'); await p.waitForTimeout(300); await p.click('#rtPall'); await p.waitForTimeout(900);
  check('no Sales return: Add right: Add all gives the same message and adds nothing', /needs the Sales return: Add right/.test(await toastTxt(p)) && srets().length === before);
  check('no right: no page error', p.errs.length === 0, p.errs); await p.context().close();
}
{ // a user who can only see returns
  const p = await openAs('see', 1366, 800);
  await p.click('#rtKpiP'); await p.waitForTimeout(500);
  check('see only: the list shows, with no box, tick or button', (await rows(p, 'tRtPrd')) === 3 && await p.evaluate(() => !document.querySelector('[data-padd],[data-pvin],[data-ptk],#rtPall,#rtPfac')));
  check('see only: no page error', p.errs.length === 0, p.errs); await p.context().close();
}
{ // phone 390 px, then Add all
  const p = await openAs('admin', 390, 844);
  check('390: no sideways scroll on the Returns top', await noOverflow(p));
  check('390: the cards sit two in a row', await p.evaluate(() => { const k = [...document.querySelectorAll('#rtKpi > *')]; return k.length === 7 && k[0].offsetTop === k[1].offsetTop && k[2].offsetTop > k[0].offsetTop && k.every(e => e.getBoundingClientRect().right <= 391); }));
  await shot(p, 'top-390');
  await p.evaluate(() => document.getElementById('rtKpiP').click()); await p.waitForTimeout(600);
  check('390: the list has no sideways scroll', await noOverflow(p));
  check('390: rows are shown as cards with their labels', await p.evaluate(() => $('tRtPrd').classList.contains('cardt') && !!document.querySelector('#tRtPnm td[data-l]')));
  await p.evaluate(() => document.getElementById('rtBody').scrollIntoView()); if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'list-390.png'), fullPage: false });
  if (SHOTS) { await p.evaluate(() => document.getElementById('tRtPrd').closest('.card').scrollIntoView()); await p.screenshot({ path: path.join(SHOTS, 'list-390-ready.png'), fullPage: false }); }
  check('Add all: off until a parcel is ticked', await p.evaluate(() => $('rtPall').disabled));
  await p.evaluate(() => document.getElementById('rtPselB').click()); await p.waitForTimeout(300);
  check('Select all: the three parcels are ticked', await p.evaluate(() => [...document.querySelectorAll('[data-ptk]')].filter(x => x.checked).length === 3 && !$('rtPall').disabled));
  await p.evaluate(() => { const b = document.getElementById('rtPall'); b.click(); b.click(); }); await p.waitForFunction(() => Object.values(D.returns).filter(r => /PEND-000[345]/.test(r.awb) && r.txn).length === 3 && !rtBusy, null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(400);
  const s = srets(), by = n => s.filter(t => t.note === 'Return parcel ' + n);
  check('Add all: one entry for each of the three parcels, four in all', s.length === 4 && ['PEND-0003', 'PEND-0004', 'PEND-0005'].every(n => by(n).length === 1), s.map(t => t.note));
  check('Add all: the piece ID parcel brought its own piece back', by('PEND-0004')[0] && (by('PEND-0004')[0].lines[0].ser || [])[0] === 2 && await p.evaluate(() => V.pc[2].st === 'in'));
  check('Add all: the damaged parcel went to Damaged', by('PEND-0005')[0] && await p.evaluate(() => { const t = Object.values(D.txns).find(t => t.note === 'Return parcel PEND-0005'); return t.lines[0].loc === DMG && t.lines[0].rf === 'Main'; }));
  check('Add all: every return is linked to its entry', ['PEND-0003', 'PEND-0004', 'PEND-0005'].every(n => !!ret(n).txn));
  check('Add all: the message counts them', (await toastTxt(p)) === '3 added to stock', await toastTxt(p));
  let c = await card(p);
  check('Add all: the list is empty with the app\'s note, the card shows 1 · 0', (await rows(p, 'tRtPrd')) === 0 && /No parcel is ready to add/.test(await p.evaluate(() => $('tRtPrd').innerText)) && c.n === '1' && c.sub === '1 SKU not matched · 0 ready to add', c);
  // the last one, by its piece ID
  const PC = await p.evaluate(() => [1, 3, 4, 5].find(n => V.pc[n].st !== 'in' && V.pc[n].st !== 'dmg')); // a sold piece that is still out
  await p.fill('[data-pvin="n2"]', await p.evaluate(n => pcCode(n), PC)); await p.press('[data-pvin="n2"]', 'Enter'); await p.waitForTimeout(2500);
  c = await card(p);
  check('piece ID + Enter: added, order number filled from the sale', !!ret('PEND-0002').txn && ret('PEND-0002').pc === PC && ret('PEND-0002').order === 'ORD-77', ret('PEND-0002'));
  check('nothing pending: the card shows 0 in green', c.n === '0' && /\bpos\b/.test(c.cls) && c.sub === '0 SKU not matched · 0 ready to add', c);
  check('nothing pending: both sections show their empty note', /No parcel is waiting for a SKU/.test(await p.evaluate(() => $('tRtPnm').innerText)) && /No parcel is ready to add/.test(await p.evaluate(() => $('tRtPrd').innerText)));
  check('stock: 5 sales-return entries in all, no duplicate', srets().length === 5 && new Set(srets().map(t => t.note)).size === 5);
  // Hindi
  await p.evaluate(() => { const s = document.getElementById('lang'); s.value = 'hi'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await p.waitForTimeout(700);
  const hi = await p.evaluate(() => ({ t: document.querySelector('#rtKpiP small').textContent, s: document.querySelector('#rtKpiP span').textContent, tab: document.querySelector('#rtSeg [data-rt=pend]').textContent, h: $('rtPnmH').textContent }));
  check('Hindi: the card, tab and heading are translated', !/[A-Za-z]{4,}/.test(hi.t + hi.tab) && /SKU मेल नहीं हुआ/.test(hi.s) && /जोड़ने के लिए तैयार/.test(hi.s) && /SKU मेल नहीं हुआ · 0/.test(hi.h), hi);
  await p.evaluate(() => { const s = document.getElementById('lang'); s.value = 'gu'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await p.waitForTimeout(700);
  const gu = await p.evaluate(() => ({ t: document.querySelector('#rtKpiP small').textContent, s: document.querySelector('#rtKpiP span').textContent }));
  check('Gujarati: the card is translated', !/[A-Za-z]{4,}/.test(gu.t) && /SKU મેળ નથી/.test(gu.s) && /ઉમેરવા તૈયાર/.test(gu.s), gu);
  check('390: no sideways scroll in Gujarati', await noOverflow(p));
  check('phone: no page error', p.errs.length === 0, p.errs); await p.context().close();
}
await browser.close(); server.close();
console.log(`\n${good} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
