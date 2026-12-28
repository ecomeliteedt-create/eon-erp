// Barcode / label print job size in a real browser (made-up products only, headless, nothing is sent to a printer).
// Measures the print document that lblPrint() builds for N labels: pages, image count, bytes of embedded PNG data.
// Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs COUNT=200 node tests/barcode-print-size.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = +process.env.PORT || 8894;
const COUNT = +process.env.COUNT || 200; // number of labels in the job (one SKU each, one label each)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0, good = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond && extra !== '' ? '  ' + JSON.stringify(extra) : '')); if (cond) good++; else bad++; };

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'], company: 'Test Co', state: 'Gujarat' });
for (let i = 1; i <= COUNT; i++) app.seed('products', 'p' + i, { code: 'TK-' + String(i).padStart(4, '0'), name: 'Test Kurta ' + i, sizes: ['M'], loc: 'Main', brand: 'ZQ', cat: 'KURTA', sale: { M: 1050 }, mrp: { M: 1999 }, active: true });
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
const HOP = new Set(['host', 'connection', 'content-length', 'accept-encoding']);
const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname.startsWith('/api/')) {
      let body = ''; for await (const c of req) body += c;
      const h = {}; for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !HOP.has(k)) h[k] = v;
      h.origin = 'http://localhost';
      const r = await app.mod.onRequest({ request: new Request('http://localhost' + u.pathname + u.search, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body || '{}' }), env: app.env, waitUntil: () => {}, passThroughOnException: () => {} });
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' }); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const file = path.join(PUB, p); if (!file.startsWith(PUB)) { res.writeHead(403); res.end(); return; }
    const b = await readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(b);
  } catch (e) { res.writeHead(404); res.end('not found'); }
});
await new Promise(r => server.listen(PORT, r));

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'x-dev-user': 'admin' } });
const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
await p.goto(`http://localhost:${PORT}/#catalog`);
await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
await p.waitForTimeout(700);

// Build the job the way the Labels window does (one label per SKU, qty 1), then run the same print path.
const m = await p.evaluate(async () => {
  await codeLibs('both');
  const ks = Object.keys(D.products).map(id => id + '|M');
  QK = ks; LS = lblLoad(); QQ = {}; QK.forEach(k => QQ[k] = 1);
  const list = lblList();
  const L = lblOf(LS.out);
  const pages = lblPages(list, L).length;
  const t0 = performance.now();
  await lblPrint(list, LS.out, LS.t, LS.F, LS.extra);
  const ms = Math.round(performance.now() - t0);
  const f = [...document.querySelectorAll('iframe')].filter(x => x.style.position === 'fixed').pop();
  const doc = f && f.contentDocument;
  const html = doc ? doc.documentElement.outerHTML : '';
  const dataUrls = html.match(/data:image\/png;base64,[A-Za-z0-9+/=]+/g) || [];
  return { labels: list.length, out: LS.out, design: LS.t, jsPages: pages, htmlPages: doc ? doc.querySelectorAll('.pg').length : -1,
    imgs: doc ? doc.images.length : -1, htmlBytes: html.length, dataUrlCount: dataUrls.length, dataUrlBytes: dataUrls.reduce((a, s) => a + s.length, 0),
    distinctDataUrls: new Set(dataUrls).size, buildMs: ms, pageSizeMm: doc ? (doc.querySelector('style') || {}).textContent.match(/@page\{size:[^}]*\}/)?.[0] : '' };
});
console.log(JSON.stringify({ COUNT, ...m }, null, 1));
check('job has the requested labels', m.labels === Math.min(COUNT, 3000), m);
check('one print page per label on 50x25 roll', m.htmlPages === m.labels, m);
check('no page errors', p.errs.length === 0, p.errs);
await browser.close(); server.close();
console.log(`\n${good} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
