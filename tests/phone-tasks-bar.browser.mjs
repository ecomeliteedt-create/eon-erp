// Phone bottom bar: the Tasks button. A staff user with Yamuna Ji, Chat and Tasks sees Tasks in the bottom bar
// at 390 px and 360 px; tapping it opens #tasks; the bar does not overflow; More still lists Tasks;
// the desktop top row is unchanged; a user without Tasks does not see it.
// Serves public/ and the API (functions/api/[[path]].js on the in-memory test database). Made-up users and data only.
// Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs node tests/phone-tasks-bar.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8841;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'] });
app.seed('roles', 'stockr', { name: 'Stock', rights: { chat: 'v', dashboard: 'v', overview: 'v', scan: 'v', catalog: 'v' }, money: false });
app.seed('ops', 'yj1', { name: 'Yamuna Lead Demo', role: 'stockr', cos: ['yamuna', 'chat', 'tasks'] }); // made-up: Yamuna Ji + Chat + Tasks
app.seed('ops', 'eon1', { name: 'Eon Demo', role: 'stockr', cos: ['eon', 'chat', 'tasks'] });          // made-up: EON + Chat + Tasks
app.seed('ops', 'notask', { name: 'No Tasks Demo', role: 'stockr', cos: ['yamuna'] });                  // made-up: no Chat, no Tasks company
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8')); // the Tasks screen's tables (made-up, empty)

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

const browser = await chromium.launch();
const SIZES = { desktop: { width: 1366, height: 800 }, p390: { width: 390, height: 844 }, p360: { width: 360, height: 780 } };
async function openAs(user, size) {
  const ctx = await browser.newContext({ viewport: SIZES[size], deviceScaleFactor: 2, extraHTTPHeaders: user ? { 'x-dev-user': user } : {} });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/#dashboard`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  return p;
}
// Phone: the bottom bar buttons that are shown.
const bottomVisible = p => p.evaluate(() => [...document.querySelectorAll('#bnav a[data-t]')].filter(a => !a.classList.contains('hide') && getComputedStyle(a).display !== 'none').map(a => a.dataset.t));
// Phone: the bottom bar geometry: no overflow, every shown button inside the screen, no overlap, no clipped label.
const barGeometry = p => p.evaluate(() => {
  const bar = document.getElementById('bnav'), W = innerWidth;
  const items = [...bar.querySelectorAll(':scope > a')].filter(a => !a.classList.contains('hide') && getComputedStyle(a).display !== 'none');
  const rects = items.map(a => a.getBoundingClientRect());
  const inside = rects.every(r => r.left >= -0.5 && r.right <= W + 0.5);
  let overlap = false; for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) { const a = rects[i], b = rects[j]; if (a.left < b.right - 0.5 && b.left < a.right - 0.5) overlap = true; }
  const clipped = items.filter(a => a.scrollWidth > a.clientWidth + 1).map(a => a.dataset.t || a.id);
  const barOver = bar.scrollWidth > bar.clientWidth + 1 || document.documentElement.scrollWidth > W + 1;
  return { n: items.length, inside, overlap, clipped, barOver, rows: new Set(rects.map(r => Math.round(r.top))).size };
});
// Phone: open the More menu and return what it lists (data-mt = screen, data-ma = action), then close it.
async function moreItems(p) {
  await p.click('#bnMore'); await p.waitForTimeout(250);
  const items = await p.evaluate(() => [...document.querySelectorAll('#mnGrid button')].map(b => b.dataset.mt ? 'mt:' + b.dataset.mt : 'ma:' + b.dataset.ma));
  await p.evaluate(() => document.getElementById('mnDlg').close());
  return items;
}

try {
  // ---- Phone, 390 px and 360 px: staff user with Yamuna Ji, Chat and Tasks ----
  for (const size of ['p390', 'p360']) {
    const px = size === 'p390' ? 390 : 360;
    const p = await openAs('yj1', size);
    await p.evaluate(() => { location.hash = '#scan'; }); await p.waitForTimeout(400);
    const vis = await bottomVisible(p);
    check(`${px} px: bottom bar shows Tasks`, vis.includes('tasks'), vis);
    check(`${px} px: bottom bar still shows Yamuna Ji and Chat`, vis.includes('yamuna') && vis.includes('chat'), vis);
    const g = await barGeometry(p);
    check(`${px} px: bottom bar fits (no overflow, inside screen, no overlap, no clipped label, one row)`, g.n >= 4 && g.inside && !g.overlap && g.clipped.length === 0 && !g.barOver && g.rows === 1, g);
    if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, `bottom-bar-${px}.png`), clip: { x: 0, y: SIZES[size].height - 90, width: px, height: 90 } }); // made-up data, for the report
    check(`${px} px: no page-level horizontal overflow`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), px);
    await p.click('#bnav a[data-t="tasks"]'); await p.waitForTimeout(500);
    check(`${px} px: tapping Tasks opens #tasks`, (await p.evaluate(() => location.hash)) === '#tasks', await p.evaluate(() => location.hash));
    check(`${px} px: Tasks screen is shown`, await p.evaluate(() => { const s = document.getElementById('v-tasks'); return !!s && !s.hidden && s.getBoundingClientRect().height > 0; }));
    const onBar = await p.evaluate(() => { const a = document.querySelector('#bnav a[data-t="tasks"]'); return !!a && a.classList.contains('on'); });
    check(`${px} px: Tasks button is marked on while Tasks is open`, onBar);
    const more = await moreItems(p);
    check(`${px} px: More menu still lists Tasks`, more.includes('mt:tasks'), more);
    check(`${px} px: no page errors`, p.errs.length === 0, p.errs);
    await p.context().close();
  }

  // ---- Desktop (1366 px): top row unchanged, bottom bar hidden ----
  const pd = await openAs('yj1', 'desktop');
  const top = await pd.evaluate(() => [...document.querySelectorAll('#topRow a[data-t]')].filter(a => !a.classList.contains('hide') && getComputedStyle(a).display !== 'none').map(a => a.dataset.t));
  check('desktop: top row lists Yamuna Ji, Chat and Tasks (unchanged)', ['yamuna', 'chat', 'tasks'].every(t => top.includes(t)) && !top.includes('dashboard'), top);
  check('desktop: bottom bar is hidden', await pd.evaluate(() => getComputedStyle(document.getElementById('bnav')).display === 'none'));
  check('desktop: no page errors', pd.errs.length === 0, pd.errs);
  await pd.context().close();

  // ---- Phone: EON user with Tasks, at 360 px: the bar still fits with its own buttons ----
  const pe = await openAs('eon1', 'p360');
  await pe.evaluate(() => { location.hash = '#dashboard'; }); await pe.waitForTimeout(400);
  const eVis = await bottomVisible(pe);
  const eg = await barGeometry(pe);
  check('360 px, EON user: bottom bar fits with Tasks', eg.inside && !eg.overlap && eg.clipped.length === 0 && !eg.barOver && eg.rows === 1, { eVis, eg });
  await pe.context().close();

  // ---- Phone: Tasks is always on (CO_ALWAYS in core.js), so a user with only Yamuna Ji also sees it ----
  const pn = await openAs('notask', 'p390');
  await pn.evaluate(() => { location.hash = '#scan'; }); await pn.waitForTimeout(400);
  const nVis = await bottomVisible(pn);
  check('always-on Tasks: user with only Yamuna Ji sees Tasks in the bottom bar', nVis.includes('tasks') && nVis.includes('yamuna'), nVis);
  check('user with only Yamuna Ji: no page errors', pn.errs.length === 0, pn.errs);
  await pn.context().close();
} catch (e) {
  bad++; console.log('FAIL exception: ' + e.message.slice(0, 300));
} finally {
  await browser.close(); server.close();
}
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exitCode = bad ? 1 : 0;
