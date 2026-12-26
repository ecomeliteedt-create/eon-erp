// Team chat in a real browser: a PDF opens in the view-only viewer (no download), other files and photos unchanged,
// 390 px with no overflow, no page errors. Made-up users and a made-up PDF. Run:
//   PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs [SHOTS=dir] node tests/chat-pdf-view.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8852;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };
const SHOTS = process.env.SHOTS || '';
const b64 = s => Buffer.from(s, 'latin1').toString('base64');
const PDF = b64('%PDF-1.4\nmade-up pdf for a test\n%%EOF\n'), XLSX = b64('PK\x03\x04' + '[Content_Types].xml' + 'y'.repeat(100)), PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC';

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' }); app.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' }); app.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
const c = (await app.call('POST', 'chat/open', { to: 'ub' }, 'ua')).body.c;
const send = (body) => app.call('POST', 'chat/send', { c, ...body }, 'ua');
const pdfMsg = (await send({ kind: 'file', text: 'Please view the price list', meta: { name: 'Price List.pdf', data: PDF } })).body.msg;
const xlsxMsg = (await send({ kind: 'file', meta: { name: 'stock.xlsx', data: XLSX } })).body.msg;
const photoMsg = (await send({ text: '', img: PNG })).body.msg;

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
  const p = await ctx.newPage(); p.dlUrls = [];
  p.on('download', d => { p.dlUrls.push(d.url()); });
  p.on('pageerror', e => errs.push(who + ' ' + viewport.width + ' PAGEERR ' + e.message.slice(0, 200)));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(who + ' CON ' + m.text().slice(0, 200)); });
  await p.goto(`http://localhost:${PORT}/#chat`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  await p.click('#tcList .tcli:has-text("Asha Test")'); await p.waitForSelector('#tcV:not([hidden])');
  await p.waitForFunction(() => TC.M[TC.open] && TC.M[TC.open].loaded, null, { timeout: 20000 }); await p.waitForTimeout(500);
  return p;
}

// ---- laptop, 1440 px ----
{
  const p = await openAs('ub', { width: 1440, height: 900 });
  await p.waitForSelector('#tcMsgs [data-tcaview]', { timeout: 15000 });
  const pdfCard = await p.evaluate(id => { const b = document.querySelector(`#tcMsgs .tcb[data-m="${id}"]`); return b ? { view: !!b.querySelector('[data-tcaview]'), dl: !!b.querySelector('[data-tcadl]'), label: b.querySelector('.tca_view') && b.querySelector('.tca_view').textContent } : null; }, pdfMsg.id);
  check('PDF card has a view button and no download button', pdfCard && pdfCard.view && !pdfCard.dl, pdfCard);
  check('the PDF card says View only', pdfCard && /View only/.test(pdfCard.label || ''));
  const xl = await p.evaluate(id => { const b = document.querySelector(`#tcMsgs .tcb[data-m="${id}"]`); return b ? { view: !!b.querySelector('[data-tcaview]'), dl: !!b.querySelector('[data-tcadl]') } : null; }, xlsxMsg.id);
  check('other file (xlsx) keeps its download button, no viewer', xl && xl.dl && !xl.view, xl);
  check('photo still opens the photo viewer', await p.evaluate(() => !!document.querySelector('#tcMsgs [data-pic]')));
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/chat-1440.png` });

  await p.click(`#tcMsgs .tcb[data-m="${pdfMsg.id}"] [data-tcaview]`);
  await p.waitForSelector('#tcPdfDlg[open]', { timeout: 5000 });
  const dlg = await p.evaluate(() => {
    const d = document.getElementById('tcPdfDlg'), f = document.getElementById('tcPdfFrame');
    return { src: f.getAttribute('src'), title: document.getElementById('tcPdfTitle').textContent, buttons: [...d.querySelectorAll('button')].map(b => b.textContent.trim()), links: d.querySelectorAll('a').length, downloadAttr: d.querySelectorAll('[download]').length, rect: d.getBoundingClientRect().width };
  });
  check('clicking the PDF opens the viewer with the PDF inline', dlg.src === `/api/chat/file/${pdfMsg.id}?view=1#toolbar=0&navpanes=0`, dlg.src);
  check('viewer title is the file name', dlg.title === 'Price List.pdf', dlg.title);
  check('viewer has only close buttons (no download, print or open-in-tab)', dlg.buttons.length > 0 && dlg.buttons.every(t => t === 'Close' || t === '✕') && dlg.links === 0 && dlg.downloadAttr === 0, dlg);
  const fetched = await p.evaluate(async src => { const r = await fetch(src, { cache: 'no-store' }); await r.arrayBuffer(); return { status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), cache: r.headers.get('cache-control') }; }, dlg.src);
  check('the viewer URL answers inline, PDF, no-store', fetched.status === 200 && fetched.type === 'application/pdf' && /^inline/.test(fetched.disp) && fetched.cache === 'private, no-store', fetched);
  await p.waitForTimeout(800);
  // A save of the PDF's own address is the frame loading it, not a button: the headless Chromium of this rig has no PDF viewer and saves it.
  // Any other save would be a download button, and fails the test.
  const other = p.dlUrls.filter(u => !u.includes('?view=1'));
  check('no download from any button (only the frame itself)', other.length === 0, other);
  console.log(p.dlUrls.length ? 'INFO  the frame\'s PDF was saved by this headless Chromium (no PDF viewer here): not proof that a real browser would show it inline' : 'INFO  the frame showed the PDF without a save');
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/viewer-1440.png` });
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  check('closing the viewer lets the PDF go', await p.evaluate(() => !document.getElementById('tcPdfDlg').open && document.getElementById('tcPdfFrame').getAttribute('src') === 'about:blank'));
  await p.click(`#tcMsgs .tcb[data-m="${photoMsg.id}"] [data-pic]`).catch(() => {});
  check('photo viewer still opens for a photo', await p.waitForSelector('#tcBigDlg[open]', { timeout: 3000 }).then(() => true, () => false));
  await p.evaluate(() => document.getElementById('tcBigDlg').close());
  await p.close();
}

// ---- phone, 390 px ----
{
  const p = await openAs('ub', { width: 390, height: 844 }, true);
  await p.waitForSelector('#tcMsgs [data-tcaview]', { timeout: 15000 });
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check('390 px: chat has no horizontal overflow', !overflow);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/chat-390.png` });
  await p.click(`#tcMsgs .tcb[data-m="${pdfMsg.id}"] [data-tcaview]`);
  await p.waitForSelector('#tcPdfDlg[open]', { timeout: 5000 });
  const r = await p.evaluate(() => { const d = document.getElementById('tcPdfDlg').getBoundingClientRect(); return { left: d.left, right: d.right, w: innerWidth, sw: document.documentElement.scrollWidth }; });
  check('390 px: the viewer fits the screen', r.left >= 0 && r.right <= r.w + 0.5 && r.sw <= r.w, r);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/viewer-390.png` });
  await p.close();
}

check('no page errors', errs.length === 0, errs);
await browser.close(); server.close();
console.log(bad ? bad + ' FAILED' : 'ALL PASS');
process.exit(bad ? 1 : 0);
