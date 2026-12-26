// Auto sign-out after 1 hour without use, in the real app on a phone screen with faked clocks (browser and server move together).
// The saved setting and the device copy hold the old value (10 minutes): the app must still wait 1 hour. Made-up data only.
// Run: node --no-warnings tests/idle-1h.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp } from './harness.mjs';

const PUB = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');
let bad = 0, good = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); if (cond) good++; else bad++; };

const real = Date.now.bind(Date); let off = 0; Date.now = () => real() + off; // the server's clock
const app = await makeApp();
app.seed('settings', 'main', { facs: ['Main'], idle: 10 });
const made = await app.call('POST', 'ops/pin', { id: '', data: { name: 'Idle Demo', role: 'admin', pin: '246813' } });
if (made.status !== 200) throw new Error('user not made: ' + JSON.stringify(made.body));
app.env.DEV_USER = ''; // real sign-in with name and PIN
const HOP = new Set(['host', 'connection', 'content-length', 'accept-encoding']);
const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname.startsWith('/api/')) {
      let body = ''; for await (const c of req) body += c;
      const h = {}; for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !HOP.has(k)) h[k] = v;
      h.origin = 'http://localhost';
      const r = await app.mod.onRequest({ request: new Request('http://localhost' + u.pathname + u.search, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body || '{}' }), env: app.env, waitUntil: () => {} });
      const out = { 'content-type': r.headers.get('content-type') || 'application/json' };
      if (r.headers.get('set-cookie')) out['set-cookie'] = r.headers.get('set-cookie');
      res.writeHead(r.status, out); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const file = path.join(PUB, p); if (!file.startsWith(PUB)) { res.writeHead(403); res.end(); return; }
    const b = await readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(b);
  } catch (e) { res.writeHead(404); res.end('not found'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch();
const MIN = 60000;
const isReady = p => p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
const wall = p => p.evaluate(() => { const w = document.getElementById('cfWall'); return w ? w.innerText : ''; });
async function signedIn(lang) {
  off = 0;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  if (lang) await ctx.addInitScript(l => localStorage.setItem('erpLang', JSON.stringify(l)), lang);
  const p = await ctx.newPage(); await p.clock.install({ time: real() }); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(base);
  await p.fill('#cfName', 'Idle Demo'); await p.fill('#cfPin', '246813'); await p.click('#cfGo');
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready && !document.getElementById('cfWall'), null, { timeout: 60000 });
  await p.waitForTimeout(500);
  return { ctx, p };
}
// The phone was in the background (frozen: no timers ran) for n minutes, then is looked at again.
async function sleep(p, n) {
  off += n * MIN;
  await p.clock.fastForward(n * MIN);
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await p.waitForTimeout(1500);
}
// The app was closed for n minutes and opened again.
async function reopen(ctx, p, n) {
  await p.evaluate(() => localStorage.setItem('erpIdle', '10')); // a device that still holds the old number
  await p.close(); off += n * MIN;
  const q = await ctx.newPage(); await q.clock.install({ time: Date.now() }); q.errs = p.errs; await q.goto(base); await q.waitForTimeout(2500); return q;
}
try {
  {
    const { ctx, p } = await signedIn();
    check('the device keeps 60 minutes', await p.evaluate(() => localStorage.getItem('erpIdle') === '60'));
    await sleep(p, 15);
    check('background 15 minutes: still signed in', !(await wall(p)));
    await p.mouse.click(5, 400); await sleep(p, 55);
    check('background 55 minutes: still signed in', !(await wall(p)), await wall(p));
    await p.mouse.click(5, 400); await sleep(p, 65);
    const t = await wall(p);
    check('background 65 minutes: signed out, the message says 1 hour', t.includes('Signed out: the app was not used for 1 hour. Please sign in again.'), t.slice(0, 200));
    check('no page errors', !p.errs.length, p.errs);
    await ctx.close();
  }
  {
    const { ctx, p } = await signedIn();
    const q = await reopen(ctx, p, 55);
    await isReady(q);
    check('closed 55 minutes, opened again: still signed in', !(await wall(q)), await wall(q));
    const r = await reopen(ctx, q, 65);
    const t = await wall(r);
    check('closed 65 minutes, opened again: signed out with the 1 hour message', t.includes('not used for 1 hour.'), t.slice(0, 200));
    await ctx.close();
  }
  for (const [lang, words] of [['hi', 'ऐप 1 घंटे तक'], ['gu', 'ઍપ 1 કલાક સુધી']]) {
    const { ctx, p } = await signedIn(lang);
    await sleep(p, 65);
    const t = await wall(p);
    check('the message in ' + lang + ' says 1 hour', t.includes(words), t.slice(0, 250));
    await ctx.close();
  }
  {
    const { ctx, p } = await signedIn();
    await p.evaluate(() => { location.hash = '#admin'; }); await p.waitForTimeout(400);
    await p.evaluate(() => admGo('set')); await p.evaluate(() => renderTab()); await p.waitForTimeout(400);
    check('Settings shows 60 for the old saved 10', await p.evaluate(() => document.getElementById('sIdle').value === '60'));
    await p.evaluate(() => { document.getElementById('sIdle').value = '30'; document.getElementById('setForm').requestSubmit(); });
    await p.waitForTimeout(400);
    check('Settings refuses less than 60', (await p.evaluate(() => document.getElementById('sErr').textContent)).includes('60 (1 hour)'));
    await ctx.close();
  }
} finally {
  console.log(`${good} passed, ${bad} failed`);
  await browser.close(); server.close();
}
if (bad) process.exitCode = 1;
