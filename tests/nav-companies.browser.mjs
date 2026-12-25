// Company sub-menu browser check: each company shows only its own sub-menu (#tabs).
// The EON sub-menu lists EON screens only; EDP, the five new companies, Chat, Tasks and Admin show no EON screens.
// Serves public/ and the API (functions/api/[[path]].js on the in-memory test database). Made-up users and data only.
// Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs node tests/nav-companies.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8815;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };

// The EON screens: the only items that may appear in the EON sub-menu.
const EON_SCREENS = ['dashboard', 'overview', 'inward', 'outward', 'orders', 'reports', 'store', 'returns', 'finance'];

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'] });
app.seed('roles', 'bothr', { name: 'Both', rights: { edp: 'vae', chat: 'v', dashboard: 'v', overview: 'v', catalog: 'v' }, money: false });
app.seed('roles', 'stock', { name: 'Stock', rights: { in: 'vaed', out: 'vaed', overview: 'v', catalog: 'vae', dashboard: 'v' }, money: false });
app.seed('ops', 'both', { name: 'Both Companies', role: 'bothr', cos: ['eon', 'edp', 'chat', 'tasks'] });
app.seed('ops', 'newco', { name: 'Two New Companies', role: 'stock', cos: ['yamuna', 'elite'] }); // made-up: member of two of the five new companies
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
async function openAs(user) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 }, deviceScaleFactor: 1, extraHTTPHeaders: user ? { 'x-dev-user': user } : {} });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/#dashboard`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  return p;
}
// The sub-menu items a user can see right now (the bar itself hidden = none).
const subVisible = p => p.evaluate(() => {
  const bar = document.getElementById('tabs');
  if (!bar || getComputedStyle(bar).display === 'none') return [];
  return [...bar.querySelectorAll('a[data-t]')].filter(a => !a.classList.contains('hide') && getComputedStyle(a).display !== 'none').map(a => a.dataset.t);
});
const topVisible = p => p.evaluate(() => [...document.querySelectorAll('#topRow a')].filter(a => !a.classList.contains('hide') && getComputedStyle(a).display !== 'none').map(a => a.dataset.t));
const openCo = async (p, t) => { await p.click(`#topRow a[data-t="${t}"]`); await p.waitForTimeout(350); };
const onlyEon = list => list.every(t => EON_SCREENS.includes(t));

try {
  // 1. EON + EDP user: EON shows EON screens; EDP, Chat and Tasks show no EON screen.
  const pb = await openAs('both');
  check('EON+EDP user sees EON, EDP, Chat, Tasks', JSON.stringify(await topVisible(pb)) === JSON.stringify(['eon', 'edp', 'chat', 'tasks']), await topVisible(pb));
  await openCo(pb, 'eon');
  const sEon = await subVisible(pb);
  check('EON open: sub-menu shows Dashboard and the EON screens', sEon.includes('dashboard') && sEon.length > 0 && onlyEon(sEon), sEon);
  for (const t of ['edp', 'chat', 'tasks']) {
    await openCo(pb, t);
    const s = await subVisible(pb);
    check(`${t} open: sub-menu shows no EON screen (none of its own)`, s.length === 0, s);
    const on = await pb.evaluate(() => [...document.querySelectorAll('#topRow a.on')].map(a => a.dataset.t));
    check(`${t} open: only ${t} is active in the top row`, JSON.stringify(on) === JSON.stringify([t]), on);
    const setVis = await pb.evaluate(() => { const b = document.getElementById('setBtn'); return !!b && getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().width > 0; });
    check(`${t} open: Settings button still visible`, setVis);
  }
  check('EON+EDP user: no page errors', pb.errs.length === 0, pb.errs);

  // 2. Member of two new companies: their buttons show no EON screens.
  const pm = await openAs('newco');
  for (const t of ['yamuna', 'elite']) {
    await openCo(pm, t);
    const s = await subVisible(pm);
    check(`${t} open (new company): sub-menu shows no EON screen`, s.length === 0, s);
  }
  check('new-company member: no page errors', pm.errs.length === 0, pm.errs);

  // 3. Admin (sees every company): each company's sub-menu is its own; Admin shows only admin screens (none under EON).
  const pa = await openAs(null);
  const companies = ['eon', 'edp', 'yamuna', 'fabtex', 'teaching', 'elite', 'etnowear', 'chat', 'tasks', 'admin'];
  for (const t of companies) {
    await openCo(pa, t);
    const s = await subVisible(pa);
    const on = await pa.evaluate(() => [...document.querySelectorAll('#topRow a.on')].map(a => a.dataset.t));
    if (t === 'eon') check('admin: EON open shows the EON sub-menu (Dashboard, only EON screens)', s.includes('dashboard') && onlyEon(s), s);
    else check(`admin: ${t} open shows no EON screen`, s.length === 0, s);
    check(`admin: ${t} open marks only ${t} in the top row`, JSON.stringify(on) === JSON.stringify([t]), on);
  }
  check('admin: no page errors', pa.errs.length === 0, pa.errs);

  // 4. Going from EON to EDP and back hides and shows the EON sub-menu.
  await openCo(pa, 'eon'); const before = await subVisible(pa);
  await openCo(pa, 'edp'); const during = await subVisible(pa);
  await openCo(pa, 'eon'); const after = await subVisible(pa);
  check('EON -> EDP -> EON: sub-menu comes back unchanged', before.length > 0 && JSON.stringify(before) === JSON.stringify(after) && during.length === 0, { before, during, after });
} catch (e) {
  bad++; console.log('FAIL exception: ' + e.message.slice(0, 300));
} finally {
  await browser.close(); server.close();
}
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exitCode = bad ? 1 : 0;
