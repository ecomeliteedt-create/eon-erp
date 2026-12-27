// Team chat search in a real browser: words, person and day filters (and together), Clear, 390 px and 1440 px with no overflow,
// screenshots with filters, no page errors. Made-up users and messages only. Run:
//   PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs [SHOTS=dir] node tests/chat-search-person-date.browser.mjs
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8857;
const SHOTS = process.env.SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/chat-search';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };
const IST = d => new Date(Date.now() + 19800000).toISOString().slice(0, 10); // today's day in India time (the app's day)
const today = IST(0);

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' }); app.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' }); app.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
const c = (await app.call('POST', 'chat/open', { to: 'ub' }, 'ua')).body.c;
const send = (who, text) => app.call('POST', 'chat/send', { c, text }, who);
await send('ua', 'pallet count from Asha one'); await send('ua', 'pallet count from Asha two'); await send('ub', 'pallet count from Bala');
const gone = (await send('ua', 'pallet count deleted')).body.msg; await app.call('POST', 'chat/del', { id: gone.id }, 'ua');
const old = (d, uid, body) => app.DB.raw.prepare('INSERT INTO chat_msgs (chat, uid, at, body, ver) VALUES (?, ?, ?, ?, 1)').run(c, uid, Date.parse(d + 'T10:00:00+05:30'), body);
old('2026-12-20', 'ua', 'pallet count from Asha old'); old('2026-12-20', 'ub', 'pallet count from Bala old');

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
async function openSearch(viewport, mobile) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile, extraHTTPHeaders: { 'x-dev-user': 'ub' } });
  const p = await ctx.newPage(); const who = 'ub ' + viewport.width;
  p.on('pageerror', e => errs.push(who + ' PAGEERR ' + e.message.slice(0, 200)));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(who + ' CON ' + m.text().slice(0, 200)); });
  await p.goto(`http://localhost:${PORT}/#chat`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  await p.click('#tcdSBtn'); await p.waitForSelector('#tcdSDlg[open]');
  return p;
}
const hits = p => p.$$eval('#tcdSRes .tcdhit', els => els.map(e => e.querySelector('.tcdhh b').textContent));
const settle = p => p.waitForTimeout(900);

for (const [vp, mobile, tag] of [[{ width: 1440, height: 900 }, false, '1440'], [{ width: 390, height: 844 }, true, '390']]) {
  const p = await openSearch(vp, mobile);
  check(tag + ': person list has the people of my chats', (await p.$$eval('#tcdSWho option', o => o.map(x => x.textContent))).join('|') === 'Anyone|Asha Test', await p.$$eval('#tcdSWho option', o => o.map(x => x.textContent)));
  check(tag + ': a word alone: 5 hits (deleted left out)', (await p.fill('#tcdSQ', 'pallet'), await settle(p), (await hits(p)).length) === 5);
  await p.selectOption('#tcdSWho', 'ua'); await settle(p);
  const who = await hits(p); check(tag + ': person Asha: 3 hits, all Asha', who.length === 3 && who.every(n => n === 'Asha Test'), who);
  await p.fill('#tcdSFrom', today); await p.fill('#tcdSTo', today); await settle(p);
  const two = await hits(p); check(tag + ': Asha and today: 2 hits', two.length === 2 && two.every(n => n === 'Asha Test'), two);
  await p.fill('#tcdSFrom', '2026-12-20'); await p.fill('#tcdSTo', '2026-12-20'); await p.selectOption('#tcdSWho', ''); await settle(p);
  check(tag + ': the old day, anyone: 2 hits', (await hits(p)).length === 2);
  await p.fill('#tcdSQ', ''); await settle(p);
  check(tag + ': a day with no words: 2 hits', (await hits(p)).length === 2);
  await p.click('#tcdSClr'); await p.fill('#tcdSQ', 'pallet'); await settle(p);
  check(tag + ': Clear puts everything back', (await hits(p)).length === 5 && (await p.inputValue('#tcdSFrom')) === '');
  await p.fill('#tcdSFrom', '2026-12-27'); await p.fill('#tcdSTo', '2026-12-26'); await settle(p);
  check(tag + ': from after to shows the message', /from date is after/.test(await p.textContent('#tcdSRes')));
  await p.fill('#tcdSFrom', '2026-12-20'); await p.fill('#tcdSTo', '2026-12-20'); await settle(p);
  const ov = await p.evaluate(() => { const d = document.querySelector('#tcdSDlg'), dl = d.querySelector('.dlg'); return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, dlg: dl.scrollWidth - dl.clientWidth, fl: d.querySelector('.tcdfl').getBoundingClientRect().right <= innerWidth + 1 }; });
  check(tag + ': no overflow with filters on', ov.page <= 0 && ov.dlg <= 1 && ov.fl, ov);
  await mkdir(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, `search-${tag}.png`) });
  await p.close();
}
check('no page errors', errs.length === 0, errs);
await browser.close(); server.close(); console.log(bad ? bad + ' FAILED' : 'all passed');
process.exit(bad ? 1 : 0);
