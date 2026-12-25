// T2: the app runs under the Content-Security-Policy the server sends (same string as functions/api/[[path]].js CSP).
// Serves public/ with that header, loads the app, and fails on any CSP violation or uncaught error.
// Run: PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs node --no-warnings tests/csp.browser.mjs
// Made-up data only. Test-only server; nothing is shipped.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MJS || 'playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const apiMod = await import(pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'functions/api/[[path]].js')).href);
const CSP = apiMod.CSP;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  const problems = [];
  page.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push('console: ' + m.text().slice(0, 200)); });
  page.on('pageerror', e => problems.push('pageerror: ' + String(e.message).slice(0, 200)));
  await page.addInitScript(() => { document.addEventListener('securitypolicyviolation', e => { window.__csp = (window.__csp || []).concat([e.violatedDirective + ' ' + e.blockedURI]); }); });
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const cspHits = await page.evaluate(() => window.__csp || []);
  ok(cspHits.length === 0, 'no CSP violation on the sign-in page: ' + cspHits.join(' | '));
  ok(problems.length === 0, 'no CSP or page errors: ' + problems.join(' | '));

  // the photo fallbacks: a photo link that does not load is replaced by the placeholder (no inline handler needed)
  await page.evaluate(() => {
    const a = document.createElement('img'); a.dataset.fb = 'thumb'; a.dataset.cls = 'x'; a.src = 'https://127.0.0.1:9/none.png'; a.id = 'tA'; document.body.appendChild(a);
    const b = document.createElement('img'); b.dataset.fb = 'skn'; b.src = 'https://127.0.0.1:9/none.png'; b.id = 'tB'; document.body.appendChild(b);
    const c = document.createElement('img'); c.dataset.fb = 'gph'; c.src = 'https://127.0.0.1:9/none.png'; c.id = 'tC'; document.body.appendChild(c);
  });
  await page.waitForTimeout(1500);
  const shapes = await page.evaluate(() => ['tA', 'tB', 'tC'].map(id => { const el = document.getElementById(id); return el ? el.tagName + ':' + (el.className || '') : 'gone'; }));
  ok(shapes[0] === 'SPAN:th x' || shapes[0] === 'gone', 'thumb fallback replaced the image: ' + shapes[0]);
  ok(shapes[1] === 'DIV:skn' || shapes[1] === 'gone', 'skn fallback replaced the image: ' + shapes[1]);
  ok(shapes[2] === 'DIV:gph' || shapes[2] === 'gone', 'gph fallback replaced the image: ' + shapes[2]);
  const cspAfter = await page.evaluate(() => window.__csp || []);
  ok(cspAfter.length === 0, 'fallbacks cause no CSP violation: ' + cspAfter.join(' | '));
  console.log(`${pass} passed, ${fail} failed`);
} finally {
  await browser.close(); server.close();
}
if (fail) process.exitCode = 1;
