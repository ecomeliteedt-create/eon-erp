// Team chat, several photos at once, in a real browser: the composer takes many photos (multiple selection), shows a preview row
// with a remove (x) for each and a count, and Send posts each photo as its own photo message in the order picked. At most 10 per send
// (the rest are left out, with a message). A photo the server refuses (the per-minute photo limit, or one that fails) does not stop the
// others; the ones refused are told about. 390 px and 1440 px: no overflow, no page errors. Made-up solid-colour pictures and users. Run:
//   PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs [SHOTS=dir] node tests/chat-multiphoto.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8871;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };
const SHOTS = process.env.SHOTS || '';

// A made-up 8 x 8 PNG of one solid colour (the colour tells the picture apart after the server stores it)
const crc = buf => { let c, crcv = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crcv ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcv = (crcv >>> 8) ^ c; } return (crcv ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cr]); };
function solidPng(r, g, b) {
  const w = 8, h = 8, row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) { row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b; }
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const RED = [200, 20, 20], GREEN = [20, 200, 20], BLUE = [20, 20, 200], YELLOW = [220, 220, 20];
const pic = (name, c) => ({ name, mimeType: 'image/png', buffer: solidPng(...c) });
const COLOUR_NAMES = { '200,20,20': 'red', '20,200,20': 'green', '20,20,200': 'blue', '220,220,20': 'yellow' };

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' }); app.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
const c = (await app.call('POST', 'chat/open', { to: 'ub' }, 'ua')).body.c;
// Messages of the last minute count toward the photo limit: age them between phases (what a person would wait for)
const ageAll = () => app.DB.raw.exec('UPDATE chat_msgs SET at = at - 120000');
const photoMsgs = () => app.DB.raw.prepare("SELECT id, img FROM chat_msgs WHERE chat = ? AND uid = 'ua' AND img = 1 ORDER BY id").all(c).map(r => r.id);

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
const thumbs = p => p.locator('#tcPhRow img');
const toastText = p => p.evaluate(() => (document.getElementById('toast') || {}).textContent || '');
// the colours of the photos the server stored for these message ids, in order (a canvas reads one pixel of each)
async function coloursOf(p, ids) {
  return p.evaluate(async ids => {
    const out = [];
    for (const id of ids) {
      const j = await (await fetch('/api/chat/img/' + id, { headers: { 'x-dev-user': 'ua' } })).json();
      const im = new Image(); im.src = j.img; await im.decode();
      const cv = document.createElement('canvas'); cv.width = cv.height = 8; const x = cv.getContext('2d'); x.drawImage(im, 0, 0);
      const d = x.getImageData(4, 4, 1, 1).data; out.push([d[0], d[1], d[2]].map(v => Math.round(v / 10) * 10).join(','));
    }
    return out;
  }, ids);
}
const norm = rgb => { const v = rgb.split(',').map(n => Math.round(+n / 20) * 20); return v.join(','); };
const named = arr => arr.map(x => COLOUR_NAMES[norm(x)] || x);

// ---- 1440 px: three photos, remove the middle one, add one more: sent in the order shown
{
  const p = await openAs('ua', { width: 1440, height: 900 });
  check('multiple selection is on the photo input', (await p.getAttribute('#tcFile', 'multiple')) !== null);
  await p.setInputFiles('#tcFile', [pic('a.png', RED), pic('b.png', GREEN), pic('c.png', BLUE)]);
  await p.waitForFunction(() => document.querySelectorAll('#tcPhRow img').length === 3, null, { timeout: 10000 }).catch(() => {});
  check('three photos show as three preview thumbnails', (await thumbs(p).count()) === 3);
  check('the composer shows the count', (await p.textContent('#tcPhCount')) === '3 photos selected', await p.textContent('#tcPhCount'));
  check('the composer strip is shown', await p.isVisible('#tcPh'));
  check('1440 px: no overflow with three photos', (await overflow(p)) <= 0, await overflow(p));
  if (SHOTS) { await p.waitForTimeout(300); await p.locator('#tcPh').screenshot({ path: `${SHOTS}/strip-1440.png` }).catch(() => {}); await p.locator('#tcForm').screenshot({ path: `${SHOTS}/composer-1440-3photos.png` }); }

  await p.click('#tcPhRow [data-phx="1"]'); // remove the green one
  check('remove (x) takes one photo off the preview', (await thumbs(p).count()) === 2 && (await p.textContent('#tcPhCount')) === '2 photos selected');
  await p.setInputFiles('#tcFile', [pic('d.png', GREEN)]);
  await p.waitForFunction(() => document.querySelectorAll('#tcPhRow img').length === 3, null, { timeout: 10000 }).catch(() => {});
  const before = photoMsgs().length;
  await p.click('#tcSend');
  await p.waitForFunction(n => document.querySelectorAll('#tcMsgs .tcb img, #tcMsgs [data-pic]').length >= 0 && window.TC && TC.ph === '', null, { timeout: 5000 }).catch(() => {});
  await p.waitForFunction(n => { const s = TC.M[TC.open]; return s && s.list.every(m => !m.pend); }, null, { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(300);
  const sent = photoMsgs().slice(before);
  check('three photos go as three photo messages', sent.length === 3, sent.length);
  check('they go in the order picked (red, blue, green)', JSON.stringify(named(await coloursOf(p, sent))) === JSON.stringify(['red', 'blue', 'green']), named(await coloursOf(p, sent)));
  check('the preview is cleared after the send', !(await p.isVisible('#tcPh')));
  check('no page overflow after the send', (await overflow(p)) <= 0);
  ageAll();
  await p.close();
}

// ---- 1440 px: eleven picked, only ten kept, with a message; then all ten sent
{
  const p = await openAs('ua', { width: 1440, height: 900 });
  const many = [RED, GREEN, BLUE, YELLOW, RED, GREEN, BLUE, YELLOW, RED, GREEN, BLUE].map((c, i) => pic('m' + i + '.png', c));
  await p.setInputFiles('#tcFile', many);
  await p.waitForFunction(() => document.querySelectorAll('#tcPhRow img').length === 10, null, { timeout: 15000 }).catch(() => {});
  check('11 picked: 10 are kept in the composer', (await thumbs(p).count()) === 10, await thumbs(p).count());
  const t = await toastText(p);
  check('11 picked: a message says the limit of 10 (in English)', /10 photos/.test(t) && /1 not added/.test(t), t);
  check('the count says 10', (await p.textContent('#tcPhCount')) === '10 photos selected', await p.textContent('#tcPhCount'));
  const before = photoMsgs().length;
  await p.click('#tcSend');
  await p.waitForFunction(() => { const s = TC.M[TC.open]; return s && s.list.every(m => !m.pend); }, null, { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(300);
  check('ten photos are sent as ten photo messages', photoMsgs().length - before === 10, photoMsgs().length - before);
  check('1440 px: the ten are on screen with no overflow', (await overflow(p)) <= 0);
  ageAll();
  await p.close();
}

// ---- 1440 px: the per-minute photo limit (10): eight sent, then a batch of three: two go, the third is refused and said so
{
  const p = await openAs('ua', { width: 1440, height: 900 });
  await p.setInputFiles('#tcFile', [RED, GREEN, BLUE, YELLOW, RED, GREEN, BLUE, YELLOW].map((c, i) => pic('e' + i + '.png', c)));
  await p.waitForFunction(() => document.querySelectorAll('#tcPhRow img').length === 8, null, { timeout: 15000 }).catch(() => {});
  await p.click('#tcSend');
  await p.waitForFunction(() => { const s = TC.M[TC.open]; return s && s.list.every(m => !m.pend); }, null, { timeout: 20000 }).catch(() => {});
  await p.setInputFiles('#tcFile', [RED, GREEN, BLUE].map((c, i) => pic('f' + i + '.png', c)));
  await p.waitForFunction(() => document.querySelectorAll('#tcPhRow img').length === 3, null, { timeout: 15000 }).catch(() => {});
  const before = photoMsgs().length;
  await p.click('#tcSend');
  await p.waitForFunction(() => { const s = TC.M[TC.open]; return s && s.list.every(m => !m.pend); }, null, { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(300);
  const got = photoMsgs().length - before;
  check('per-minute photo limit: two of the three go', got === 2, got);
  const t = await toastText(p);
  check('per-minute photo limit: the refused photo is said so', /Too many messages|could not be sent/.test(t), t);
  check('the refused photo is still in the chat as not sent', (await p.locator('#tcMsgs').textContent()).includes('Not sent'));
  ageAll();
  await p.close();
}

// ---- 390 px: three photos, no overflow, the remove (x) works; a photo the server refuses does not stop the others
{
  const p = await openAs('ua', { width: 390, height: 844 }, true);
  await p.setInputFiles('#tcFile', [pic('g.png', RED), pic('h.png', GREEN), pic('i.png', BLUE)]);
  await p.waitForFunction(() => document.querySelectorAll('#tcPhRow img').length === 3, null, { timeout: 10000 }).catch(() => {});
  check('390 px: three photos show in the composer', (await thumbs(p).count()) === 3);
  check('390 px: no overflow with three photos', (await overflow(p)) <= 0, await overflow(p));
  if (SHOTS) { await p.locator('#tcPh').screenshot({ path: `${SHOTS}/strip-390.png` }); await p.locator('#tcForm').screenshot({ path: `${SHOTS}/composer-390-3photos.png` }); }
  await p.click('#tcPhRow [data-phx="0"]');
  check('390 px: remove (x) on the first photo leaves two', (await thumbs(p).count()) === 2);
  await p.click('#tcPhRow [data-phx="0"]');
  await p.click('#tcPhRow [data-phx="0"]');
  check('390 px: removing the last photo hides the strip', !(await p.isVisible('#tcPh')));

  // the second send of a batch of three is refused by the server (a bad photo): the first and third still go, in order
  let n = 0;
  await p.route('**/api/chat/send', async route => {
    n++; if (n === 2) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 'invalid_argument', message: 'The photo was not accepted. Use a smaller photo.' } }) });
    return route.continue();
  });
  await p.setInputFiles('#tcFile', [pic('j.png', RED), pic('k.png', GREEN), pic('l.png', BLUE)]);
  await p.waitForFunction(() => document.querySelectorAll('#tcPhRow img').length === 3, null, { timeout: 10000 }).catch(() => {});
  const before = photoMsgs().length;
  await p.click('#tcSend');
  await p.waitForFunction(() => { const s = TC.M[TC.open]; return s && s.list.every(m => !m.pend || m.fail); }, null, { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(300);
  const sent = photoMsgs().slice(before);
  check('a refused photo does not block the others: two are saved', sent.length === 2, sent.length);
  check('the two saved are the first and the third, in order', JSON.stringify(named(await coloursOf(p, sent))) === JSON.stringify(['red', 'blue']), named(await coloursOf(p, sent)));
  check('the user is told one photo was not sent', /1 of 3 photos could not be sent/.test(await toastText(p)), await toastText(p));
  check('390 px: no overflow after the batch', (await overflow(p)) <= 0);
  await p.unroute('**/api/chat/send');
  ageAll();
  await p.close();
}

check('no page errors', errs.length === 0, errs);
await browser.close(); server.close();
console.log(bad ? bad + ' FAILED' : 'ALL PASSED');
process.exitCode = bad ? 1 : 0;
