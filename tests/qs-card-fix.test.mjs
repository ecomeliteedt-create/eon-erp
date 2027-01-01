// Quick Scan: the closed "View only" PDF viewer card is not drawn at the bottom of Quick Scan on a phone.
// The fix is a plain rule (no :has(), so older browsers hide it too): dialog.tcpdf:not([open]) is display:none.
// Source checks, then a headless Chromium check at 390 px: on Quick Scan the closed dialog has computed display none,
// and an open one (showModal sets [open], as chat does) still shows. Made-up data only.
// Run: node --no-warnings tests/qs-card-fix.test.mjs   (needs the playwright package; never runs playwright install)
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, ok, done, makeApp } from './harness.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(ROOT, 'public');
const read = f => readFileSync(path.join(PUB, f), 'utf8');
const css = read('css/app.css'), html = read('index.html');
const NEW_RULE = 'dialog.tcpdf:not([open]){display:none!important}';

await test('the new plain rule exists in css/app.css', () => {
  ok(css.includes(NEW_RULE), 'dialog.tcpdf:not([open]) rule present');
});

await test('the new rule has no :has()', () => {
  const i = css.indexOf(NEW_RULE);
  const line = css.slice(css.lastIndexOf('\n', i) + 1, i + NEW_RULE.length);
  ok(!/:has\(/.test(line), 'rule line without :has');
});

await test('the old :has() rule is kept and the viewer keeps its open layout', () => {
  ok(css.includes('body:has(#v-scan:not([hidden])) dialog#tcPdfDlg:not([open]){display:none!important}'), 'old rule kept');
  ok(/dialog\.tcpdf\{[^}]*display:flex/.test(css), 'dialog.tcpdf still display:flex when open');
});

await test('the new rule only targets the PDF viewer class, not other dialogs', () => {
  const sel = NEW_RULE.split('{')[0];
  ok(sel === 'dialog.tcpdf:not([open])', 'selector is tcpdf only');
  ok((html.match(/class="tcpdf"/g) || []).length === 1, 'only one element has class tcpdf (the PDF viewer)');
  ok(html.includes('<dialog id="tcPdfDlg" class="tcpdf"'), 'tcPdfDlg is still the tcpdf dialog');
});

// ---- headless Chromium at 390 px ----
const PORT = 8877;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const HOP = new Set(['host', 'connection', 'content-length', 'accept-encoding']);
const { chromium } = createRequire(import.meta.url)('playwright');

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'] });
app.seed('roles', 'stockr', { name: 'Stock', rights: { chat: 'v', dashboard: 'v', overview: 'v', scan: 'v', catalog: 'v' }, money: false });
app.seed('ops', 'scan1', { name: 'Scan Demo', role: 'stockr', cos: ['eon', 'chat'] }); // made-up user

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
let browserErr = null;
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, extraHTTPHeaders: { 'x-dev-user': 'scan1' } });
  const p = await ctx.newPage();
  await p.goto(`http://localhost:${PORT}/#dashboard`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.evaluate(() => { location.hash = '#scan'; });
  await p.waitForTimeout(500);

  await test('390 px on Quick Scan: the closed PDF viewer has computed display none', async () => {
    const st = await p.evaluate(() => {
      const d = document.getElementById('tcPdfDlg');
      return { scanShown: !document.getElementById('v-scan').hidden, open: d.open, display: getComputedStyle(d).display };
    });
    ok(st.scanShown, 'Quick Scan is the shown screen: ' + JSON.stringify(st));
    ok(!st.open, 'dialog closed');
    ok(st.display === 'none', 'computed display is none: ' + JSON.stringify(st));
  });

  await test('390 px: an open PDF viewer (showModal) still shows', async () => {
    const st = await p.evaluate(() => {
      const d = document.getElementById('tcPdfDlg');
      d.showModal();
      return { open: d.open, display: getComputedStyle(d).display };
    });
    ok(st.open, 'dialog opened');
    ok(st.display !== 'none', 'computed display is not none while open: ' + JSON.stringify(st));
    await p.evaluate(() => document.getElementById('tcPdfDlg').close());
  });
} catch (e) {
  browserErr = e;
} finally {
  await browser.close();
  server.close();
}
if (browserErr) { console.log('FAIL - browser run: ' + browserErr.message.split('\n')[0]); process.exitCode = 1; }
done();
