// Tasks "Do not disturb", in a real browser (made-up users only): the switch saves for the person, shows its state after
// a reload, gates the alert check for that person only, fits at 390 px and 1440 px, and raises no page errors.
// Run: node --no-warnings tests/tasks-dnd.browser.mjs      Optional: SHOT_DIR=/dir saves screenshots.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8851;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0, good = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' && !cond ? '  ' + JSON.stringify(extra) : '')); if (cond) good++; else bad++; };

const app = await makeApp({ DEV_USER: 'admin' });
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
app.seed('settings', 'main', { facs: ['Main'] });
app.seed('ops', 'st1', { name: 'Stock Demo', role: 'staff' });
app.seed('ops', 'st2', { name: 'Other Demo', role: 'staff' });
await app.call('POST', 'tasks/create', { title: 'Demo task for st2', assignees: ['st2'] }, 'st1');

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
const SHOT = process.env.SHOT_DIR;
async function openAs(user, hash, vp) {
  const phone = vp.width < 700;
  const ctx = await browser.newContext({ viewport: vp, isMobile: phone, hasTouch: phone, deviceScaleFactor: 2, extraHTTPHeaders: { 'x-dev-user': user } });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/${hash}`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1200 }); } catch (_) {}
  await p.waitForTimeout(700);
  return p;
}
const stored = id => (app.doc('ops', id) || {}).tkDnd;
const switchState = p => p.evaluate(() => { const b = document.getElementById('tkDnd'); return b ? b.getAttribute('aria-checked') : 'missing'; });

try {
  for (const [name, vp] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const p = await openAs('st1', '#tasks', vp);
    await p.waitForSelector('#tkDnd', { state: 'attached', timeout: 15000 });
    check(name + ': switch starts off', (await switchState(p)) === 'false', await switchState(p));
    await p.click('#tkDnd');
    await p.waitForTimeout(700);
    check(name + ': switch turns on and is saved for the person', (await switchState(p)) === 'true' && stored('st1') === true, { ui: await switchState(p), saved: stored('st1') });
    check(name + ': alert check is off for st1, on for st2', (await p.evaluate(() => [tkAlertOn(tkMe()), tkAlertOn('st2')])).join() === 'false,true');
    check(name + ': other person not switched on', stored('st2') !== true);
    const fit = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, box: (() => { const r = document.getElementById('tkDnd').getBoundingClientRect(); return { l: r.left, r: r.right, w: innerWidth }; })() }));
    check(name + ': no horizontal overflow and switch inside the screen', fit.over <= 0 && fit.box.l >= 0 && fit.box.r <= fit.box.w, fit);
    if (SHOT) await p.screenshot({ path: path.join(SHOT, name + '-dnd-switch.png') });
    await p.reload();
    await p.waitForSelector('#tkDnd', { state: 'attached', timeout: 15000 });
    await p.waitForTimeout(500);
    check(name + ': after reload the switch still shows on', (await switchState(p)) === 'true', await switchState(p));
    await p.click('#tkDnd');
    await p.waitForTimeout(700);
    check(name + ': switch turns off and is saved', (await switchState(p)) === 'false' && stored('st1') === false, { ui: await switchState(p), saved: stored('st1') });
    check(name + ': no page errors', !p.errs.length, p.errs);
    await p.context().close();
  }
} finally { await browser.close(); server.close(); }
console.log(good + ' passed, ' + bad + ' failed');
process.exit(bad ? 1 : 0);
