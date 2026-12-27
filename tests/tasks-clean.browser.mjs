// Tasks, clean round (browser): (a) the phone bottom bar is one row at 360 and 390 px for every kind of user, with Chat and
// Tasks in it when the user may open them, and fits inside the space the page leaves for it; (b) the add-person sheet does
// not list a switched-off person, and saving it keeps that person on the task. Made-up data only.
// Serves public/ and the API (functions/api/[[path]].js on the in-memory test database).
// Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs node tests/tasks-clean.browser.mjs
// Set SHOT_DIR to a folder to save the screenshots (bottom bar at 360 and 390 px, the sheet at 390 px).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8866;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'] });
app.seed('roles', 'full', { name: 'Full', rights: { dashboard: 'vae', overview: 'vae', scan: 'vae', catalog: 'vae', in: 'vae', out: 'vae', chat: 'vae', edp: 'vae', reports: 'vae' }, money: false });
app.seed('ops', 'eonall', { name: 'Eon All Demo', role: 'full', cos: ['eon', 'edp', 'yamuna', 'chat', 'tasks'] }); // made-up
app.seed('ops', 'edpyj', { name: 'Edp Yj Demo', role: 'full', cos: ['edp', 'yamuna', 'chat', 'tasks'] });     // made-up
app.seed('ops', 'edponly', { name: 'Edp Only Demo', role: 'full', cos: ['edp', 'chat', 'tasks'] });            // made-up
app.seed('ops', 'ua', { name: 'Asha Demo', role: 'full', cos: ['eon', 'chat', 'tasks'] });                     // made-up: the creator
app.seed('ops', 'ub', { name: 'Bala Demo', role: 'full', cos: ['eon', 'chat', 'tasks'] });                     // made-up
app.seed('ops', 'uc', { name: 'Chitra Demo', role: 'full', cos: ['eon', 'chat', 'tasks'] });                   // made-up
app.seed('ops', 'uz', { name: 'Gone Demo', role: 'full', cos: ['eon', 'chat', 'tasks'], active: false });      // made-up: switched off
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

const browser = await chromium.launch();
async function openAs(user, width, height = 780) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, extraHTTPHeaders: user ? { 'x-dev-user': user } : {} });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/#dashboard`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  return p;
}
// The bottom bar as the user sees it: the links shown, their rows, the bar height and the page padding kept for it.
const bar = p => p.evaluate(() => {
  const bn = document.getElementById('bnav');
  const shown = [...bn.querySelectorAll(':scope > a')].filter(a => getComputedStyle(a).display !== 'none');
  const rects = shown.map(a => a.getBoundingClientRect());
  const inside = rects.every(r => r.left >= -0.5 && r.right <= innerWidth + 0.5);
  let overlap = false; for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) { const a = rects[i], b = rects[j]; if (a.left < b.right - 0.5 && b.left < a.right - 0.5) overlap = true; }
  const clipped = shown.filter(a => a.scrollWidth > a.clientWidth + 1).map(a => a.id || a.dataset.t);
  return { shown: shown.map(a => a.id || a.dataset.t), rows: new Set(rects.map(r => Math.round(r.top))).size, height: Math.round(bn.getBoundingClientRect().height), pad: parseFloat(getComputedStyle(document.body).paddingBottom), inside, overlap, clipped, pageWide: document.documentElement.scrollWidth > innerWidth };
});

try {
  // ---- (a) bottom bar: one row at 360 and 390 px, for each kind of user ----
  const users = [['eonall', 'EON, EDP, Yamuna Ji, Chat, Tasks'], ['edpyj', 'EDP, Yamuna Ji, Chat, Tasks'], ['edponly', 'EDP, Chat, Tasks'], [null, 'admin (no sign-in header)']];
  for (const [user, label] of users) for (const px of [360, 390]) {
    const p = await openAs(user, px);
    await p.evaluate(() => { location.hash = '#dashboard'; }); await p.waitForTimeout(400);
    const g = await bar(p);
    check(`${px} px, ${label}: bottom bar is one row`, g.rows === 1 && !g.overlap && g.inside && g.clipped.length === 0 && !g.pageWide, g);
    check(`${px} px, ${label}: bottom bar fits the space the page keeps for it`, g.height <= g.pad, { height: g.height, pad: g.pad });
    check(`${px} px, ${label}: Chat and Tasks are in the bar`, g.shown.includes('bnChat') && g.shown.includes('bnTasks'), g.shown);
    check(`${px} px, ${label}: no page errors`, p.errs.length === 0, p.errs);
    if (process.env.SHOT_DIR && user === 'eonall') await p.screenshot({ path: path.join(process.env.SHOT_DIR, `bottom-bar-${px}.png`), clip: { x: 0, y: 780 - 90, width: px, height: 90 } }); // made-up data
    if (process.env.SHOT_DIR && user === 'edpyj') await p.screenshot({ path: path.join(process.env.SHOT_DIR, `bottom-bar-${px}-edp-yj.png`), clip: { x: 0, y: 780 - 90, width: px, height: 90 } });
    await p.context().close();
  }
  // desktop: the bottom bar is hidden
  const pd = await openAs('eonall', 1440, 900);
  check('1440 px: bottom bar is hidden', await pd.evaluate(() => getComputedStyle(document.getElementById('bnav')).display === 'none'));
  if (process.env.SHOT_DIR) await pd.screenshot({ path: path.join(process.env.SHOT_DIR, 'desktop-1440.png') });
  await pd.context().close();

  // ---- (b) add-person sheet at 390 px: a switched-off person is not listed and stays on the task when the sheet is saved ----
  const mk = await app.call('POST', 'tasks/create', { title: 'Sheet check task', assignees: ['ub'] }, 'ua');
  const taskId = mk.body.task.id;
  app.DB.raw.prepare('INSERT INTO task_assignees (task_id, uid) VALUES (?, ?)').run(taskId, 'uz'); // made-up: switched off after being given the task
  const p = await openAs('ua', 390);
  await p.evaluate(() => { location.hash = '#tasks'; }); await p.waitForTimeout(600);
  await p.click(`[data-id="${taskId}"]`); await p.waitForTimeout(500);
  await p.click('#tkAddP'); await p.waitForSelector('#tkPplDlg[open]');
  const listed = await p.$$eval('#tkPplList input', ins => ins.map(i => i.value));
  check('add-person sheet does not list a switched-off person', !listed.includes('uz') && listed.includes('uc'), listed);
  await p.click('#tkPplList input[value="uc"]');
  if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'add-person-sheet-390.png') });
  await p.click('#tkPplOk'); await p.waitForTimeout(700);
  const after = await app.call('GET', 'tasks/get?id=' + taskId, null, 'ua');
  check('saving the sheet adds the new person', after.body.task.assignees.map(a => a.uid).sort().join() === 'ub,uc,uz', after.body.task.assignees);
  const on = app.DB.raw.prepare('SELECT uid FROM task_assignees WHERE task_id = ? ORDER BY uid').all(taskId).map(r => r.uid);
  check('saving the sheet keeps the switched-off person on the task', on.join() === 'ub,uc,uz', on);
  check('sheet check: no page errors', p.errs.length === 0, p.errs);
  await p.context().close();
} catch (e) {
  bad++; console.log('FAIL exception ' + e.message);
} finally {
  await browser.close(); server.close();
}
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exitCode = bad ? 1 : 0;
