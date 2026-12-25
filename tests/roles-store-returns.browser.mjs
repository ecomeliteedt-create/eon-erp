// Store and Returns rights in a real browser (made-up users only): role screen, hidden tabs / buttons / menus / search / shortcuts,
// see-only and add-only users, the price boxes without "see prices", and the holding-cost monthly ledger. Desktop and 390 px phone.
// Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs [SHOTS=dir] node tests/roles-store-returns.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8837;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };


const SHOTS = process.env.SHOTS || '';
const T = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'], company: 'Test Co', state: 'Gujarat' });
app.seed('products', 'p1', { code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'], loc: 'Main', brand: 'ZQ', cat: 'KURTA', sale: { M: 1050, L: 1050 }, mrp: { M: 1999, L: 1999 }, active: true });
app.seed('txns', 'i1', { type: 'in', no: 'IN-1', date: T, party: 'Vendor A', status: 'ok', at: Date.now() - 5000, lines: [{ pid: 'p1', size: 'M', qty: 3, loc: 'Main', ser: [1, 2, 3] }] });
app.seed('txns', 'd1', { type: 'out', no: 'D-1', date: T, party: 'Customer A', status: 'ok', at: Date.now() - 4000, lines: [{ pid: 'p1', size: 'M', qty: 2, rate: 1050, loc: 'Main', ser: [1, 2] }] });
app.seed('store', 's1', { name: 'Test Tape', unit: 'pcs', active: true });
app.seed('storemv', 'm1', { item: 's1', type: 'add', qty: 5, date: T, at: 1 });
app.seed('returns', 'r1', { awb: 'AWB0001', ch: 'Other', type: 'cr', cond: 'good', claim: '', date: T, at: 1 });
const base = { dashboard: 'v', scan: 'va', overview: 'v', in: 'va', out: 'va', sret: 'va', catalog: 'vae', aging: 'v', reports: 'v' };
const role = (id, rights, money = false) => { app.seed('roles', id, { name: 'Test ' + id, rights, money }); app.seed('ops', id, { name: 'U ' + id, role: id, cos: ['eon'] }); };
role('nost', { ...base, store: '', returns: '' });
role('see', { ...base, store: 'v', returns: 'v' });
role('add', { ...base, store: 'va', returns: 'va' });
role('old', { ...base }, true);
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
const HOP = new Set(['host', 'connection', 'content-length', 'accept-encoding']);
const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname.startsWith('/api/')) {
      let body = ''; for await (const c of req) body += c;
      const h = {}; for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !HOP.has(k)) h[k] = v;
      h.origin = 'http://localhost'; // the API checks the origin of writes; the test is local
      const r = await app.mod.onRequest({ request: new Request('http://localhost' + u.pathname + u.search, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body || '{}' }), env: app.env, waitUntil: () => {} });
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' }); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const file = path.join(PUB, p); if (!file.startsWith(PUB)) { res.writeHead(403); res.end(); return; }
    const b = await readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(b);
  } catch (e) { res.writeHead(404); res.end('not found'); }
});
await new Promise(r => server.listen(PORT, r));

const browser = await chromium.launch();
// size: 'desktop' (1366 x 800) or 'phone' (390 x 844)
async function openAs(user, size) {
  const viewport = size === 'phone' ? { width: 390, height: 844 } : { width: 1366, height: 800 };
  const ctx = await browser.newContext({ viewport, extraHTTPHeaders: user ? { 'x-dev-user': user } : {} });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/#dashboard`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  return p;
}

const text = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); return e ? e.innerText : ''; }, sel);
const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, hash); await p.waitForTimeout(700); };


const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: false }); };
const vis = (p, sel) => p.evaluate(s => [...document.querySelectorAll(s)].some(e => e.offsetParent !== null), sel);
const hash = p => p.evaluate(() => location.hash);

for (const size of ['desktop', 'phone']) {
  { // no Store / Returns
    const p = await openAs('nost', size);
    check(size + ' none: no Store / Returns link in any menu', !(await p.evaluate(() => [...document.querySelectorAll('a[data-t=store],a[data-t=returns]')].some(a => !a.classList.contains('hide')))));
    for (const h of ['store', 'returns']) { await go(p, h); check(size + ' none: #' + h + ' does not open', (await hash(p)) !== '#' + h && !(await vis(p, '#v-' + h)), await hash(p)); }
    if (size === 'phone') { await p.click('#bnMore'); await p.waitForTimeout(300); const m = await text(p, '#mnGrid'); check('phone none: More menu has no Store / Returns', !/^(Store|Returns)$/m.test(m), m); await shot(p, 'phone-more-no-rights'); await p.evaluate(() => $('mnDlg').close()); }
    else { await p.keyboard.press('Alt+5'); await p.waitForTimeout(500); check('desktop none: Alt+5 does not open Store', !(await vis(p, '#v-store'))); }
    const pal = await p.evaluate(() => ACTIONS().map(a => a[0]).join(' | '));
    check(size + ' none: search offers no Store / Returns', !/Go to (Store|Returns)( \||$)/.test(pal), pal.slice(0, 80));
    check(size + ' none: the device got no store or returns records', await p.evaluate(() => !Object.keys(D.store).length && !Object.keys(D.storemv).length && !Object.keys(D.returns).length));
    check(size + ' none: no page error', p.errs.length === 0, p.errs); await p.context().close();
  }
  { // see only
    const p = await openAs('see', size);
    await go(p, 'store');
    check(size + ' see: Store opens with the item', /Test Tape/.test(await text(p, '#tStore')));
    check(size + ' see: no add / use / edit buttons', !(await vis(p, '#stNew, #stAdd, #stUse, [data-stuse], [data-stadd], [data-stedit]')));
    await go(p, 'returns');
    check(size + ' see: Returns opens, no scan form', (await vis(p, '#v-returns')) && !(await vis(p, '#rtAwb, [data-rtedit]')));
    check(size + ' see: no page error', p.errs.length === 0, p.errs); await p.context().close();
  }
  { // an older role with no entry: as before
    const p = await openAs('old', size);
    await go(p, 'store'); check(size + ' old role: Store with add and edit buttons', (await vis(p, '#stNew')) && (await vis(p, '[data-stedit]')));
    await go(p, 'returns'); check(size + ' old role: Returns with the scan form', await vis(p, '#rtAwb'));
    check(size + ' old role: no page error', p.errs.length === 0, p.errs); await p.context().close();
  }
}
{ // add only: scanning a piece back saves the return, the stock entry and the link between them
  const p = await openAs('add', 'phone');
  await go(p, 'store');
  check('add: + New item and − Use, but no Edit', (await vis(p, '#stNew')) && (await vis(p, '[data-stuse]')) && !(await vis(p, '[data-stedit]')));
  await go(p, 'returns');
  await p.fill('#rtAwb', 'MYS123456'); await p.fill('#rtPc', await p.evaluate(() => pcCode(1))); await p.click('#rtGo'); await p.waitForTimeout(2500);
  const row = app.DB.raw.prepare("SELECT data FROM docs WHERE col='returns' AND json_extract(data,'$.awb')='MYS123456'").get();
  check('add: the scanned return is saved and linked to its stock entry', !!row && !!JSON.parse(row.data).txn, row && row.data);
  check('add: no Edit button on returns', !(await vis(p, '[data-rtedit]')));
  check('add: no page error', p.errs.length === 0, p.errs); await p.context().close();
}
{ // price boxes without "see prices"
  const p = await openAs('see', 'phone');
  await go(p, 'catalog'); await p.evaluate(() => openProduct('p1')); await p.waitForTimeout(400);
  check('no money: sale and MRP boxes are disabled, with a note', await p.evaluate(() => { const i = [...document.querySelectorAll('#pSizes [data-f=sale], #pSizes [data-f=mrp]')]; return i.length === 4 && i.every(x => x.disabled && x.value === '') && !$('pNoPrice').hidden && !$('pAllSale').offsetParent && !$('pAllMrp').offsetParent; }));
  await shot(p, 'phone-product-no-prices');
  await p.evaluate(() => { $('pName').value = 'Test Kurta renamed'; $('pForm').requestSubmit(); }); await p.waitForTimeout(1500);
  const d = app.doc('products', 'p1');
  check('no money: saving keeps the stored sale price and MRP', d.name === 'Test Kurta renamed' && d.sale.M === 1050 && d.mrp.L === 1999, d);
  check('price form: no page error', p.errs.length === 0, p.errs); await p.context().close();
}
for (const size of ['desktop', 'phone']) { // the role screen
  const p = await openAs('', size);
  await go(p, 'admin/roles'); await p.waitForTimeout(500);
  const boxes = k => p.evaluate(k => ['v', 'a', 'e', 'd'].map(a => { const c = document.querySelector(`#rlEdit [data-rk="${k}"][data-ra="${a}"]`); return c ? (c.checked ? a.toUpperCase() : a) : '-'; }).join(''), k);
  const pick = async id => { await p.click(`[data-rl="${id}"]`); await p.waitForTimeout(300); };
  check(size + ' Staff role shows today\'s access as ticked (view, add, edit)', (await boxes('store')) === 'VAE-' && (await boxes('returns')) === 'VAE-', await boxes('store'));
  await pick('viewer'); check(size + ' View only role shows view only', (await boxes('store')) === 'Vae-', await boxes('store'));
  await pick('nost'); check(size + ' a role with no access shows nothing ticked', (await boxes('store')) === 'vae-', await boxes('store'));
  await pick('old'); check(size + ' an older role shows view, add, edit', (await boxes('returns')) === 'VAE-', await boxes('returns'));
  await p.evaluate(() => document.querySelector('#rlEdit [data-rk="store"]').scrollIntoView({ block: 'center' })); await shot(p, size + '-roles-old-role');
  await p.click('#rlNew'); await p.waitForTimeout(300);
  check(size + ' a new role starts with Store and Returns unticked', (await boxes('store')) === 'vae-' && (await boxes('returns')) === 'vae-');
  await p.evaluate(() => document.querySelector('#rlEdit [data-rk="store"]').scrollIntoView({ block: 'center' })); await shot(p, size + '-roles-new-role');
  if (size === 'desktop') {
    await p.fill('#rlName', 'Fresh role'); await p.click('#rlSave'); await p.waitForTimeout(1200);
    const r = app.DB.raw.prepare("SELECT data FROM docs WHERE col='roles' AND json_extract(data,'$.name')='Fresh role'").get();
    check('the new role is saved with no Store / Returns access', !!r && JSON.parse(r.data).rights.store === '' && JSON.parse(r.data).rights.returns === '', r && r.data);
  }
  check(size + ' role screen: no page error', p.errs.length === 0, p.errs); await p.context().close();
}
{ // holding cost: months with no handled piece
  app.seed('costs', '_holding', { hold: { rents: [{ from: '2026-01-01', sqft: 100, rate: 10 }], m: { '2026-01': { sal: 5000 } } } });
  app.seed('txns', 'iA', { type: 'in', no: 'IN-A', date: '2026-03-05', party: 'Vendor A', status: 'ok', at: 1, lines: [{ pid: 'p1', size: 'L', qty: 2, loc: 'Main', ser: [11, 12] }] });
  for (const size of ['desktop', 'phone']) {
    const p = await openAs('', size);
    await go(p, 'aging'); await p.click('[data-ag="mon"]'); await p.waitForTimeout(600);
    const t = await text(p, '#v-aging');
    check(size + ' monthly ledger: shared-over-stock months and the amount on no piece are said', /in stock \*/i.test(t) && /not shared/i.test(t) && /NOT ON ANY PIECE/i.test(t), t.slice(0, 200));
    await shot(p, size + '-holding-monthly');
    check(size + ' ledger: no page error', p.errs.length === 0, p.errs); await p.context().close();
  }
}
await browser.close(); server.close();
console.log(bad ? bad + ' FAILED' : 'all browser checks passed');
process.exit(bad ? 1 : 0);
