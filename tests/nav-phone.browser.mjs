// Phone and desktop navigation check: the EON screens are listed only while EON is the open company.
// Desktop (1366 px): the EON sub-menu (#tabs) is empty while EDP is open, Settings stays visible.
// Phone (390 px): the bottom bar's EON buttons (data-eon) and the More menu list no EON screen while EDP is open;
// Settings stays reachable from More. On EON the EON screens are listed again on both sizes.
// Serves public/ and the API (functions/api/[[path]].js on the in-memory test database). Made-up users and data only.
// Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs node tests/nav-phone.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8816;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };

// The EON screens (sub-menu) and the EON buttons of the phone bottom bar.
const EON_SCREENS = ['dashboard', 'overview', 'inward', 'outward', 'orders', 'reports', 'store', 'returns', 'finance'];
const EON_BOTTOM = ['dashboard', 'scan', 'overview', 'inward', 'outward'];

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'] });
app.seed('roles', 'bothr', { name: 'Both', rights: { edp: 'vae', chat: 'v', dashboard: 'v', overview: 'v', catalog: 'v', scan: 'v' }, money: false });
app.seed('ops', 'both', { name: 'Both Companies', role: 'bothr', cos: ['eon', 'edp', 'chat', 'tasks'] }); // made-up user: EON + EDP
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8')); // the Tasks screen's tables (made-up, empty)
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
// Desktop: the sub-menu items a user can see right now (the bar hidden = none).
const subVisible = p => p.evaluate(() => {
  const bar = document.getElementById('tabs');
  if (!bar || getComputedStyle(bar).display === 'none') return [];
  return [...bar.querySelectorAll('a[data-t]')].filter(a => !a.classList.contains('hide') && getComputedStyle(a).display !== 'none').map(a => a.dataset.t);
});
const settingsVisible = p => p.evaluate(() => { const b = document.getElementById('setBtn'); return !!b && getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().width > 0; });
// Phone: the bottom bar buttons that are shown (data-t of each visible item).
const bottomVisible = p => p.evaluate(() => [...document.querySelectorAll('#bnav a[data-t]')].filter(a => !a.classList.contains('hide') && getComputedStyle(a).display !== 'none').map(a => a.dataset.t));
// Phone: open the More menu and return what it lists (data-mt = screen, data-ma = action), then close it.
async function moreItems(p) {
  await p.click('#bnMore'); await p.waitForTimeout(250);
  const items = await p.evaluate(() => [...document.querySelectorAll('#mnGrid button')].map(b => b.dataset.mt ? 'mt:' + b.dataset.mt : 'ma:' + b.dataset.ma));
  await p.evaluate(() => document.getElementById('mnDlg').close());
  return items;
}
const screensIn = items => items.filter(x => x.startsWith('mt:')).map(x => x.slice(3));
async function goMore(p, t) { await p.click('#bnMore'); await p.waitForTimeout(250); await p.click(`#mnGrid button[data-mt="${t}"]`); await p.waitForTimeout(400); }

try {
  // ---- Desktop (1366 px): EON + EDP user ----
  const pd = await openAs('both', 'desktop');
  await pd.click('#topRow a[data-t="eon"]'); await pd.waitForTimeout(350);
  const dEon = await subVisible(pd);
  check('desktop, EON open: sub-menu lists EON screens (Dashboard included)', dEon.includes('dashboard') && dEon.every(t => EON_SCREENS.includes(t)), dEon);
  await pd.click('#topRow a[data-t="edp"]'); await pd.waitForTimeout(350);
  const dEdp = await subVisible(pd);
  check('desktop, EDP open: sub-menu lists no EON screen', dEdp.length === 0, dEdp);
  check('desktop, EDP open: Settings visible', await settingsVisible(pd));
  check('desktop: no page errors', pd.errs.length === 0, pd.errs);
  await pd.context().close();

  // ---- Phone (390 px): same user ----
  const pp = await openAs('both', 'phone');
  // EON is open first (go to the EON dashboard, then open the More menu)
  await pp.evaluate(() => { location.hash = '#dashboard'; }); await pp.waitForTimeout(400);
  const pEonBottom = await bottomVisible(pp);
  check('phone, EON open: bottom bar shows the EON buttons (two fit beside Chat, Tasks and More in one row; the rest are under More)', EON_BOTTOM.filter(t => pEonBottom.includes(t)).length >= 2, pEonBottom);
  const mEon = await moreItems(pp);
  const sEon = screensIn(mEon);
  check('phone, EON open: More menu lists Dashboard and Stock Overview', sEon.includes('dashboard') && sEon.includes('overview'), mEon);
  check('phone, EON open: More menu has no EON entry (already on EON)', !mEon.includes('mt:eon'), mEon);
  check('phone, EON open: More menu has Settings', mEon.includes('ma:set'), mEon);

  // Open EDP from the More menu: no EON screen is listed, and the EON bottom buttons are hidden.
  await goMore(pp, 'edp'); await pp.waitForTimeout(300);
  const mEdp = await moreItems(pp);
  const sEdp = screensIn(mEdp);
  check('phone, EDP open: More menu lists no EON screen', sEdp.every(t => !EON_SCREENS.includes(t) && t !== 'scan'), sEdp);
  check('phone, EDP open: More menu still lists EDP and Settings', sEdp.includes('edp') && mEdp.includes('ma:set'), mEdp);
  check('phone, EDP open: More menu offers a way back to EON', mEdp.includes('mt:eon'), mEdp);
  const pEdpBottom = await bottomVisible(pp);
  check('phone, EDP open: no EON button in the bottom bar', !pEdpBottom.some(t => EON_BOTTOM.includes(t)), pEdpBottom);
  const bnavEonShown = await pp.evaluate(() => [...document.querySelectorAll('#bnav a[data-eon]')].filter(a => getComputedStyle(a).display !== 'none').length);
  check('phone, EDP open: EON bottom buttons not displayed', bnavEonShown === 0, bnavEonShown);

  // Back to EON: the EON screens come back in the More menu.
  await goMore(pp, 'eon'); await pp.waitForTimeout(300);
  const mBack = screensIn(await moreItems(pp));
  check('phone, back on EON: More menu lists the EON screens again', mBack.includes('dashboard') && mBack.includes('overview'), mBack);
  check('phone: no page errors', pp.errs.length === 0, pp.errs);
  await pp.context().close();
} catch (e) {
  bad++; console.log('FAIL exception: ' + e.message.slice(0, 300));
} finally {
  await browser.close(); server.close();
}
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exitCode = bad ? 1 : 0;
