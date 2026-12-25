// UI 1 navigation browser check: top row EON, EDP, Chat, Tasks; EON sub-bar starts with Dashboard.
// Serves public/ and the API (functions/api/[[path]].js on the in-memory test database, dev user admin).
// Made-up data only. Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs node tests/ui1-nav.browser.mjs
// Optional: SHOT_DIR=/dir to save two screenshots (EON active, Chat active) at deviceScaleFactor 2.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8813;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };

const app = await makeApp({ DEV_USER: 'admin' });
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
const SHOT = process.env.SHOT_DIR;
try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/#dashboard`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(500);

  const top = () => p.evaluate(() => [...document.querySelectorAll('#topRow a')].map(a => a.dataset.t));
  const topText = await p.evaluate(() => [...document.querySelectorAll('#topRow a')].map(a => a.querySelector('span').textContent.trim()));
  check('top row order is EON, EDP, Yamuna Ji, Fabtex, Teaching, Elite Edition, Etnowear, Chat, Tasks, Admin', JSON.stringify(topText) === JSON.stringify(['EON', 'EDP', 'Yamuna Ji', 'Fabtex', 'Teaching', 'Elite Edition', 'Etnowear', 'Chat', 'Tasks', 'Admin']), topText); /* Admin: shown to the admin role only (Companies) */
  check('top row sits in its own nav (not in the EON sub-bar)', (await p.evaluate(() => !document.querySelector('#tabs a[data-t="edp"],#tabs a[data-t="chat"],#tabs a[data-t="tasks"]'))));

  const sizes = await p.evaluate(() => [...document.querySelectorAll('#topRow a')].map(a => { const cs = getComputedStyle(a); return [cs.fontSize, cs.fontWeight, cs.fontFamily, cs.padding]; }));
  check('all four top buttons have the same font-size, weight, family and padding', sizes.every(s => JSON.stringify(s) === JSON.stringify(sizes[0])), sizes);

  const subFirst = await p.evaluate(() => { const a = [...document.querySelectorAll('#tabs a[data-t]')].filter(x => !x.classList.contains('hide'))[0]; return a ? [a.dataset.t, a.textContent.trim()] : null; });
  check('Dashboard is the first item of the EON sub-bar', subFirst && subFirst[0] === 'dashboard' && subFirst[1] === 'Dashboard', subFirst);

  // Clicking each top button: that button, and only it, gets the active class; the screen changes.
  const expect = { eon: 'EON', edp: 'EDP', chat: 'Chat', tasks: 'Tasks' };
  const order = ['chat', 'eon', 'edp', 'tasks', 'eon'];
  for (const t of order) {
    await p.click(`#topRow a[data-t="${t}"]`);
    await p.waitForTimeout(350);
    const on = await p.evaluate(() => [...document.querySelectorAll('#topRow a.on')].map(a => a.dataset.t));
    check(`clicking ${expect[t]} makes only ${expect[t]} active`, JSON.stringify(on) === JSON.stringify([t]), on);
    const sec = await p.evaluate(() => document.querySelector('section[id^=v-]:not([hidden])')?.id || '');
    const want = { eon: 'v-dashboard', edp: 'v-edp', chat: 'v-chat', tasks: 'v-tasks' }[t];
    check(`clicking ${expect[t]} shows its screen (${want})`, sec === want, sec);
    if (t === 'chat' && SHOT) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(SHOT, 'ui1-chat-active.png'), clip: { x: 0, y: 0, width: 1000, height: 150 } }); }
    if (t === 'eon' && SHOT && order.indexOf(t) === 1) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(SHOT, 'ui1-eon-active.png'), clip: { x: 0, y: 0, width: 1000, height: 150 } }); }
  }

  // The sub-bar marks its own current screen and stays under EON only.
  await p.click('#tabs a[data-t="overview"]'); await p.waitForTimeout(300);
  const eonOn = await p.evaluate(() => [...document.querySelectorAll('#topRow a.on')].map(a => a.dataset.t));
  const subOn = await p.evaluate(() => [...document.querySelectorAll('#tabs a.on')].map(a => a.dataset.t));
  check('Stock overview keeps EON active and marks itself in the sub-bar', JSON.stringify(eonOn) === '["eon"]' && JSON.stringify(subOn) === '["overview"]', { eonOn, subOn });
  console.log('top row data-t: ' + (await top()).join(', '));
  check('no page errors', errs.length === 0, errs);
} catch (e) {
  bad++; console.log('FAIL exception: ' + e.message.slice(0, 300));
} finally {
  await browser.close(); server.close();
}
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exitCode = bad ? 1 : 0;
