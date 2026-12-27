// Chat task card with "Open in Tasks" (fix-chat-task-link): the button is there for the person it is given to, it opens the
// Tasks item, and the card fits at 1440 and 390 px with no overflow and no page errors. Made-up users only. Run:
//   PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs [SHOTS=dir] node tests/fix-chat-task-link.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8853;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };
const SHOTS = process.env.SHOTS || '';
const TITLE = 'Count the blue shelf';

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' }); app.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' }); app.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
const c = (await app.call('POST', 'chat/group', { name: 'Team', members: ['ub', 'uc'] }, 'ua')).body.c;
const made = (await app.call('POST', 'chat/task', { c, title: TITLE, to: 'ub', due: '2027-01-05' }, 'ua')).body.msg;
const tk = made.meta.tk;

const HOP = new Set(['host', 'connection', 'content-length', 'accept-encoding']);
const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname.startsWith('/api/')) {
      let body = ''; for await (const ch of req) body += ch;
      const h = {}; for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !HOP.has(k)) h[k] = v;
      h.origin = 'http://localhost';
      const r = await app.mod.onRequest({ request: new Request('http://localhost' + u.pathname + u.search, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body || '{}' }), env: app.env, waitUntil: () => {} });
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const file = path.join(PUB, p); if (!file.startsWith(PUB)) { res.writeHead(403); res.end(); return; }
    const b = await readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(b);
  } catch (e) { res.writeHead(404); res.end('not found'); }
});
await new Promise(r => server.listen(PORT, r));

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const errs = [];
async function openAs(who, viewport, mobile = false) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: mobile, hasTouch: mobile, extraHTTPHeaders: { 'x-dev-user': who } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(who + ' ' + viewport.width + ' PAGEERR ' + e.message.slice(0, 200)));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(who + ' CON ' + m.text().slice(0, 200)); });
  await p.goto(`http://localhost:${PORT}/#chat/${c}`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForSelector('#tcMsgs .tccard', { timeout: 20000 }); await p.waitForTimeout(500);
  return p;
}
const cardInfo = p => p.evaluate(() => { const card = document.querySelector('#tcMsgs .tcct'); const btn = card && card.querySelector('[data-tcc="tk"]');
  return { card: !!card, btn: !!btn, text: btn ? btn.textContent.trim() : '', overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });

// ---- the person it is given to, laptop 1440 px ----
{
  const p = await openAs('ub', { width: 1440, height: 900 });
  const info = await cardInfo(p);
  check('the card has an "Open in Tasks" button for the assignee', info.card && info.btn && info.text === 'Open in Tasks', info);
  check('no horizontal overflow at 1440 px', info.overflow <= 0, info.overflow);
  if (SHOTS) { const el = await p.$('#tcMsgs .tcct'); await el.screenshot({ path: `${SHOTS}/card-1440.png` }); }
  await p.click('#tcMsgs [data-tcc="tk"]');
  const opened = await p.waitForFunction(id => typeof TK !== 'undefined' && TK.open === id && document.body.innerText.includes('Count the blue shelf'), tk, { timeout: 20000 }).then(() => true, () => false);
  check('the button opens the task in Tasks', opened, opened ? '' : await p.evaluate(() => ({ open: typeof TK !== 'undefined' ? TK.open : 'no TK', hash: location.hash })));
  await p.close();
}
// ---- phone 390 px ----
{
  const p = await openAs('ub', { width: 390, height: 844 }, true);
  const info = await cardInfo(p);
  check('the card has the button at 390 px', info.btn, info);
  check('no horizontal overflow at 390 px', info.overflow <= 0, info.overflow);
  if (SHOTS) { const el = await p.$('#tcMsgs .tcct'); await el.screenshot({ path: `${SHOTS}/card-390.png` }); }
  await p.close();
}
// ---- a person who is neither the assignee nor the creator sees no button ----
{
  const p = await openAs('uc', { width: 1440, height: 900 });
  check('a third member sees the card but no "Open in Tasks" button', (await cardInfo(p)).btn === false);
  await p.close();
}
check('no page errors', errs.length === 0, errs);
await browser.close(); server.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exitCode = bad ? 1 : 0;

