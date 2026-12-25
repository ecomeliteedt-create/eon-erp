// Pending bug list (EON ERP area): the fixed screens in a real browser.
// A user without the money right sees no sale value on the Dashboard, the Dispatch list, Orders and the sales reports;
// an admin sees them, the Tally export has the new columns, and no screen throws an error.
// Serves public/ and the API on the in-memory test database. Made-up users and data only.
// Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs node tests/pending-eon.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8831;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };


const T = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'], company: 'Test Co', state: 'Gujarat' });
app.seed('products', 'p1', { code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'], loc: 'Main', sale: { M: 1050, L: 1050 }, active: true });
app.seed('costs', 'p1', { buy: { M: 400, L: 400 } });
app.seed('txns', 'i1', { type: 'in', no: 'IN-1', date: T, party: 'Vendor A', status: 'ok', at: Date.now() - 5000, lines: [{ pid: 'p1', size: 'M', qty: 10, loc: 'Main' }] });
app.seed('txnprice', 'i1', { rates: [400], extra: 0 });
app.seed('txns', 'd1', { type: 'out', no: 'D-1', date: T, party: 'Customer A', bstate: 'Delhi', status: 'ok', at: Date.now() - 4000, lines: [{ pid: 'p1', size: 'M', qty: 2, rate: 1050, loc: 'Main' }] });
app.seed('so', 'o1', { no: 'SO-1', date: T, party: 'Customer A', status: 'open', lines: [{ pid: 'p1', size: 'M', qty: 3, rate: 1050 }] });
app.seed('roles', 'nomoney', { name: 'No money', rights: { dashboard: 'v', overview: 'v', out: 'va', so: 'va', reports: 'v', finance: 'v', catalog: 'v' }, money: false });
app.seed('ops', 'nm', { name: 'No Money', role: 'nomoney', cos: ['eon'] });
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
const HOP = new Set(['host', 'connection', 'content-length', 'accept-encoding']);
const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname.startsWith('/api/')) {
      let body = ''; for await (const c of req) body += c;
      const h = {}; for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !HOP.has(k)) h[k] = v;
      h.origin = 'http://localhost'; // the API checks the origin of writes; the test is local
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
// size: 'desktop' (1366 x 800) or 'phone' (390 x 844)
async function openAs(user, size) {
  const viewport = size === 'phone' ? { width: 390, height: 844 } : { width: 1366, height: 800 };
  const ctx = await browser.newContext({ viewport, extraHTTPHeaders: user ? { 'x-dev-user': user } : {} });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/#dashboard`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  return p;
}

const text = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); return e ? e.innerText : ''; }, sel);
const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, hash); await p.waitForTimeout(700); };

{ // a user without the money right
  const p = await openAs('nm', 'desktop');
  const kp = await text(p, '#dbKpis');
  check('R269 dashboard: no SALES VALUE card without the money right', !/SALES VALUE/i.test(kp) && /NET UNITS/i.test(kp), kp.slice(0, 120));
  await go(p, 'outward');
  const oh = await text(p, '#tOut thead'), os = await text(p, '#outSub');
  check('R220 dispatch list: no Sale value column or card without the money right', !/sale value/i.test(oh) && !/SALE VALUE/i.test(os), oh);
  check('the dispatch itself is listed', /D-1/.test(await text(p, '#tOut tbody')));
  await go(p, 'orders/so');
  const th = await text(p, '#tOrd thead');
  check('R273 orders: no Value column without the money right', !/value/i.test(th), th);
  check('R273 orders: pending pieces card is drawn', /PENDING PIECES/i.test(await text(p, '#ordSub')));
  for (const id of ['sales', 'topstyle', 'topsku', 'customer']) {
    await go(p, 'reports/' + id);
    const h = await p.evaluate(i => { const r = REPORTS.find(x => x.id === i).run(perRange('rpPer', 'rpFrom', 'rpTo'), ''); return { h: r.h, sum: r.sum || [], w: r.rows.map(x => x.length) }; }, id);
    check('R233 report ' + id + ': no money column, totals inside the table', !h.h.some(x => /value|profit|margin/i.test(x)) && h.sum.every(i => i < h.h.length) && h.w.every(n => n === h.h.length), h.h);
  }
  await go(p, 'finance');
  const fs = await text(p, '#finSub');
  check('R268 finance: Sales this month is a dash without the money right', /SALES THIS MONTH\s*—/i.test(fs), fs.slice(-80));
  check('no page error (user without money)', p.errs.length === 0, p.errs);
  await p.context().close();
}
{ // the admin
  const p = await openAs('', 'desktop');
  check('admin dashboard: SALES VALUE card is there', /SALES VALUE/i.test(await text(p, '#dbKpis')));
  await go(p, 'outward');
  check('admin dispatch list: Sale value column is there', /sale value/i.test(await text(p, '#tOut thead')));
  await go(p, 'orders/so');
  check('admin orders: Value column is there', /value/i.test(await text(p, '#tOrd thead')));
  await go(p, 'reports/tally');
  const r = await p.evaluate(() => { const x = REPORTS.find(r => r.id === 'tally').run(perRange('rpPer', 'rpFrom', 'rpTo'), ''); return { h: x.h, rows: x.rows }; });
  const H = n => r.h.indexOf(n), d = r.rows.find(x => x[H('Challan no')] === 'D-1');
  check('R218 tally: CGST / SGST / IGST columns, IGST for a customer in another state', H('IGST') > 0 && !!d && d[H('IGST')] === d[H('GST amount')] && d[H('CGST')] === '', d);
  await go(p, 'reports/sales');
  check('R219 sales summary: the note says the value is before GST', /before GST/i.test(await text(p, '#rpNote')));
  await go(p, 'finance'); await go(p, 'overview'); await go(p, 'dashboard');
  check('no page error (admin)', p.errs.length === 0, p.errs);
  await p.context().close();
}
await browser.close(); server.close();
console.log(bad ? `\n${bad} FAILED` : '\nall passed'); process.exit(bad ? 1 : 0);
