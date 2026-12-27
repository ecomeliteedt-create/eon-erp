// Team chat in a real browser: the sender edits a text message (Edit bar, Cancel, Send), the other member sees the new text and the
// "edited" mark, Delete and Edit are hidden after 60 minutes, a tampered delete is refused, 390 px and 1440 px with no overflow,
// no page errors. Made-up users and text. Run:
//   PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs [SHOTS=dir] node tests/chat-edit-delete.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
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
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC';

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' }); app.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
const c = (await app.call('POST', 'chat/open', { to: 'ub' }, 'ua')).body.c;
const send = body => app.call('POST', 'chat/send', { c, ...body }, 'ua');
const photoMsg = (await send({ text: 'Photo of the rack', img: PNG })).body.msg;
const hour = (await send({ text: 'Sent an hour ago' })).body.msg;
app.DB.raw.exec(`UPDATE chat_msgs SET at = at - 7200000 WHERE id = ${hour.id}`); // sent two hours ago (server clock)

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
  await p.goto(`http://localhost:${PORT}/#chat`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  const other = who === 'ua' ? 'Bala Test' : 'Asha Test';
  await p.click(`#tcList .tcli:has-text("${other}")`); await p.waitForSelector('#tcV:not([hidden])');
  await p.waitForFunction(() => TC.M[TC.open] && TC.M[TC.open].loaded, null, { timeout: 20000 }); await p.waitForTimeout(500);
  return p;
}
const overflow = p => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const bubble = (p, id) => p.locator(`#tcMsgs .tcb[data-m="${id}"]`);

let shared = null; // the 390 px message, checked by the other member below
for (const [label, viewport, mobile] of [['1440', { width: 1440, height: 900 }, false], ['390', { width: 390, height: 844 }, true]]) {
  const oldMsg = (await send({ text: 'Rack list is 12 pieces ' + label })).body.msg; // a message of its own for each screen size
  const p = await openAs('ua', viewport, mobile);
  await bubble(p, oldMsg.id).locator('.tcbb').click();
  await p.waitForSelector(`#tcMsgs .tcb[data-m="${oldMsg.id}"] [data-ma="edit"]`, { timeout: 5000 });
  check(label + ': menu of my text message shows Edit and Delete', await bubble(p, oldMsg.id).locator('[data-ma="del"]').count() === 1);
  if (SHOTS) await bubble(p, oldMsg.id).screenshot({ path: `${SHOTS}/menu-${label}.png` });

  await bubble(p, oldMsg.id).locator('[data-ma="edit"]').click();
  check(label + ': Editing message bar shows with the text', await p.isVisible('#tcEd') && (await p.textContent('#tcEdTx')) === 'Rack list is 12 pieces ' + label);
  check(label + ': composer holds the old text', (await p.inputValue('#tcIn')) === 'Rack list is 12 pieces ' + label);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/editbar-${label}.png` });
  check(label + ': no page overflow while editing', (await overflow(p)) <= 0, await overflow(p));

  await p.click('#tcEdX');
  check(label + ': Cancel edit hides the bar and keeps the old text', !(await p.isVisible('#tcEd')) && (await bubble(p, oldMsg.id).locator('.tctx').textContent()) === 'Rack list is 12 pieces ' + label);

  await bubble(p, oldMsg.id).locator('.tcbb').click();
  await bubble(p, oldMsg.id).locator('[data-ma="edit"]').click();
  await p.fill('#tcIn', 'Rack list is 14 pieces ' + label);
  await p.click('#tcSend'); // (on the phone layout Enter makes a new line, so Send is the button)
  await p.waitForFunction(a => (document.querySelector(`#tcMsgs .tcb[data-m="${a.id}"] .tctx`) || {}).textContent === a.text, { id: oldMsg.id, text: 'Rack list is 14 pieces ' + label }, { timeout: 5000 });
  check(label + ': the bubble shows the new text and the edited mark', (await bubble(p, oldMsg.id).locator('i.tced').count()) === 1 && !(await p.isVisible('#tcEd')));
  check(label + ': the server has the new text', app.DB.raw.prepare('SELECT body FROM chat_msgs WHERE id = ?').get(oldMsg.id).body === 'Rack list is 14 pieces ' + label);

  // an old message (sent two hours ago): no Edit and no Delete on the menu
  await bubble(p, hour.id).locator('.tcbb').click();
  await p.waitForTimeout(200);
  check(label + ': message older than 60 minutes shows neither Edit nor Delete', (await bubble(p, hour.id).locator('[data-ma="edit"], [data-ma="del"]').count()) === 0);
  // a photo message: no Edit
  await bubble(p, photoMsg.id).locator('.tcbb').click();
  await p.waitForTimeout(200);
  check(label + ': a photo has no Edit', (await bubble(p, photoMsg.id).locator('[data-ma="edit"]').count()) === 0);
  // a tampered client: the server refuses the delete of the old message
  const r = await p.evaluate(async id => { const x = await fetch('/api/chat/del', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }); return x.status; }, hour.id);
  check(label + ': the server refuses a delete after 60 minutes', r === 403, r);
  if (label === '390') shared = oldMsg;
  await p.close();
}

// the other member sees the new text and the mark on the next poll
{
  const q = await openAs('ub', { width: 1440, height: 900 }); // (the 390 px message is the one checked here)
  await q.waitForFunction(a => (document.querySelector(`#tcMsgs .tcb[data-m="${a.id}"] .tctx`) || {}).textContent === a.text, { id: shared.id, text: 'Rack list is 14 pieces 390' }, { timeout: 20000 }).then(() => check('other member sees the edited text after a poll', true), () => check('other member sees the edited text after a poll', false));
  check('other member sees the edited mark', (await q.locator(`#tcMsgs .tcb[data-m="${shared.id}"] i.tced`).count()) === 1);
  await q.close();
}

check('no page errors', errs.length === 0, errs);
await browser.close(); server.close();
console.log(bad ? bad + ' FAILED' : 'ALL PASSED');
process.exitCode = bad ? 1 : 0;
