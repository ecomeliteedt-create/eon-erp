// Companies browser check: the top row (EON, EDP, Chat, Tasks, Admin) shows only the companies a user is in.
// Each user is a browser context with the x-dev-user header (the test server passes it to the API). Made-up users only.
// Serves public/ and the API (functions/api/[[path]].js on the in-memory test database, dev user admin).
// Made-up data only. Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs node tests/ui1-nav.browser.mjs
// Optional: SHOT_DIR=/dir to save two screenshots (EON active, Chat active) at deviceScaleFactor 2.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';
import { readFileSync as rf } from 'node:fs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8814;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };

import { makeYjDb } from './yj-harness.mjs';
const app = await makeApp({ DEV_USER: 'admin', YJ_DB: makeYjDb() }); // YJ_DB: the Yamuna Ji company's own (empty, in-memory) database
app.seed('settings', 'main', { facs: ['Main'] });
app.seed('roles', 'stock', { name: 'Stock', rights: { in: 'vaed', out: 'vaed', overview: 'v', catalog: 'vae', dashboard: 'v' }, money: false });
app.seed('roles', 'edpr', { name: 'EDP', rights: { edp: 'vae', chat: 'v' }, money: false });
app.seed('roles', 'bothr', { name: 'Both', rights: { edp: 'vae', chat: 'v', dashboard: 'v', overview: 'v', catalog: 'v' }, money: false });
app.seed('ops', 'both', { name: 'Both Companies', role: 'bothr', cos: ['eon', 'edp', 'chat', 'tasks'] });
app.seed('ops', 'edpo', { name: 'EDP Only', role: 'edpr', cos: ['edp', 'chat'] });
app.seed('ops', 'nothing', { name: 'No Company', role: 'stock', cos: [] });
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
const SHOT = process.env.SHOT_DIR;
async function openAs(user) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 }, deviceScaleFactor: 2, extraHTTPHeaders: user ? { 'x-dev-user': user } : {} });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/#dashboard`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  return p;
}
const topOf = p => p.evaluate(() => [...document.querySelectorAll('#topRow a')].filter(a => !a.classList.contains('hide') && getComputedStyle(a).display !== 'none').map(a => a.dataset.t));
const subOf = p => p.evaluate(() => [...document.querySelectorAll('#tabs a[data-t]')].filter(a => !a.classList.contains('hide') && getComputedStyle(a).display !== 'none').map(a => a.dataset.t));
const shot = async (p, name) => { if (SHOT) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: path.join(SHOT, name), clip: { x: 0, y: 0, width: 1000, height: 150 } }); } };
try {
  // 1. a user in EON and EDP (both), and the sub-bar lists EON screens only
  const pb = await openAs('both');
  const tb = await topOf(pb);
  check('EON+EDP user sees EON, EDP, Chat, Tasks (no Admin, no new company)', JSON.stringify(tb) === JSON.stringify(['eon', 'edp', 'chat', 'tasks']), tb);
  await pb.click('#topRow a[data-t="edp"]'); await pb.waitForTimeout(300);
  check('EON+EDP user opens EDP', (await pb.evaluate(() => document.querySelector('section[id^=v-]:not([hidden])')?.id)) === 'v-edp');
  await shot(pb, 'companies-both-edp-active.png');
  await pb.click('#topRow a[data-t="eon"]'); await pb.waitForTimeout(300);
  const sb = await subOf(pb);
  check('EON+EDP user: EON sub-bar has Dashboard', sb.includes('dashboard'), sb);
  await shot(pb, 'companies-both-eon-active.png');
  check('EON+EDP user: no page errors', pb.errs.length === 0, pb.errs);

  // 2. EDP only: no EON button, no EON sub-bar, EDP and Chat only
  const pe = await openAs('edpo');
  const te = await topOf(pe);
  check('EDP-only user sees EDP, Chat and Tasks (Chat and Tasks are always on)', JSON.stringify(te) === JSON.stringify(['edp', 'chat', 'tasks']), te);
  check('EDP-only user: EON sub-bar hidden', (await subOf(pe)).length === 0, await subOf(pe));
  const hashE = await pe.evaluate(() => location.hash);
  await pe.goto(`http://localhost:${PORT}/#dashboard`); await pe.waitForTimeout(500);
  check('EDP-only user typed #dashboard is sent to EDP', (await pe.evaluate(() => location.hash)) === '#edp', [hashE, await pe.evaluate(() => location.hash)]);
  await shot(pe, 'companies-edp-only.png');
  check('EDP-only user: no page errors', pe.errs.length === 0, pe.errs);

  // 3. no company: no top button, the notice is shown
  const pn = await openAs('nothing');
  const tn = await topOf(pn);
  check('no-company user: no company button, Chat and Tasks only', JSON.stringify(tn) === JSON.stringify(['chat', 'tasks']), tn);
  check('no-company user: notice shown', await pn.evaluate(() => !document.getElementById('noCo').hidden));

  // 4. the dev admin sees all five, Admin last
  const pa = await openAs(null);
  const ta = await topOf(pa);
  check('admin sees EON, EDP, the 5 new companies, Chat, Tasks, Admin', JSON.stringify(ta) === JSON.stringify(['eon', 'edp', 'yamuna', 'fabtex', 'teaching', 'elite', 'etnowear', 'chat', 'tasks', 'admin']), ta);
  const txt = await pa.evaluate(() => [...document.querySelectorAll('#topRow a')].map(a => a.querySelector('span').textContent.trim()));
  check('top row labels in order', JSON.stringify(txt) === JSON.stringify(['EON', 'EDP', 'Yamuna Ji', 'Fabtex', 'Teaching', 'Elite Edition', 'Etnowear', 'Chat', 'Tasks', 'Admin']), txt);
  await shot(pa, 'companies-admin-all.png');
  check('admin: no page errors', pa.errs.length === 0, pa.errs);

  // 5. the new companies: a member sees only the ones they are in; Yamuna Ji opens its module, the others their "Coming soon" screen
  const pm = await openAs('newco');
  const tm = await topOf(pm);
  check('member of Yamuna Ji and Elite Edition sees only those two company buttons (plus Chat and Tasks)', JSON.stringify(tm) === JSON.stringify(['yamuna', 'elite', 'chat', 'tasks']), tm);
  for (const k of ['yamuna', 'elite']) {
    await pm.click(`#topRow a[data-t="${k}"]`); await pm.waitForTimeout(300);
    const shown = await pm.evaluate(() => { const s = document.querySelector('section[id^=v-]:not([hidden])'); return s ? [s.id, s.textContent.replace(/\s+/g, ' ').trim()] : null; });
    // Yamuna Ji is a real module now (js/yj-boot.js loads it when opened): its own menu is shown; Elite Edition is still a placeholder
    if (k === 'yamuna') { await pm.waitForFunction(() => window.YJ && window.YJ.boot && document.querySelector('#yjview .yjscreen'), null, { timeout: 30000 }).catch(() => {}); const y = await pm.evaluate(() => [document.querySelector('section[id^=v-]:not([hidden])')?.id, document.querySelector('#yjCoPill')?.textContent || '', [...document.querySelectorAll('#yjtabs a')].map(a => a.textContent).join('|')]);
      check('yamuna opens the Yamuna Ji module with its own menu', y[0] === 'v-yamuna' && y[1].includes('YAMUNAJI CREATION') && y[2] === 'Dashboard|Sales|Purchase|Fabric Process|Job Work|Inventory|Finance|Reports', y); continue; }
    check(`${k} opens its placeholder with Coming soon`, !!shown && shown[0] === 'v-' + k && shown[1].includes('Coming soon'), shown);
  }
  check('member of new companies: no page errors', pm.errs.length === 0, pm.errs);
  // a user with no company sees none of the five (checked above with 'nothing'), and EON+EDP does not see them either
  const tb2 = await topOf(pb);
  check('EON+EDP user does not see any of the five new company buttons', !tb2.some(k => ['yamuna', 'fabtex', 'teaching', 'elite', 'etnowear'].includes(k)), tb2);
} catch (e) {
  bad++; console.log('FAIL exception: ' + e.message.slice(0, 300));
} finally {
  await browser.close(); server.close();
}
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exitCode = bad ? 1 : 0;
