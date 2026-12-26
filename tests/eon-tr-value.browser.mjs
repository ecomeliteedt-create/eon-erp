// Transfer value: the "Value per piece" box on the Transfer entry form in a real browser.
// Cost is pre-filled, a typed value is saved, another state shows IGST and lands in GST summary by HSN, the same state
// shows no GST, a line without cost saves, and a user without the "see prices" right sees no cost at all.
// Serves public/ and the API on the in-memory test database. Made-up users and data only.
// Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs node tests/eon-tr-value.browser.mjs   (SHOT_DIR=... also saves screenshots)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8847;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };


const T = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const GJ = '24AAAAA0000A1Z5', MH = '27AAAAA0000A1Z5';
const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Shop North', 'Shop South', 'Shop West'], company: 'Test Co', state: 'Gujarat', gstin: GJ, gstSlab: true, incl: true,
  facInfo: { 'Shop North': { type: 'own', state: 'Gujarat', gstin: GJ }, 'Shop South': { type: 'own', state: 'Gujarat' }, 'Shop West': { type: 'own', state: 'Maharashtra', gstin: MH } } });
app.seed('products', 'p1', { code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'], loc: 'Shop North', hsn: '6204', sale: { M: 1050, L: 1050 }, active: true });
app.seed('products', 'p2', { code: 'TS-2', name: 'Test Shirt', sizes: ['M'], loc: 'Shop North', hsn: '6205', active: true });
app.seed('costs', 'p1', { buy: { M: 120, L: 130 } }); // Test Shirt: no cost known
app.seed('txns', 'i1', { type: 'in', no: 'IN-1', date: T, party: 'Opening stock', status: 'ok', at: Date.now() - 5000, lines: [{ pid: 'p1', size: 'M', qty: 50, loc: 'Shop North' }, { pid: 'p2', size: 'M', qty: 50, loc: 'Shop North' }] });
app.seed('roles', 'godown', { name: 'Godown', rights: { dashboard: 'v', overview: 'v', tr: 'vae', ops: 'vae' }, money: false });
app.seed('ops', 'gd', { name: 'Godown User', role: 'godown', cos: ['eon'] });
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
const SHOT = process.env.SHOT_DIR || '';
async function openAs(user, w = 1440, h = 900) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, extraHTTPHeaders: user ? { 'x-dev-user': user } : {} });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/#dashboard`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForTimeout(600);
  return p;
}
const code = (p, pid) => p.evaluate(id => V.skus.find(o => o.pid === id && o.s === 'M').code, pid);
const setLine = async (p, i, sku, qty) => { await p.fill(`#eLines [data-f=code][data-i="${i}"]`, sku); await p.dispatchEvent(`#eLines [data-f=code][data-i="${i}"]`, 'change'); await p.waitForTimeout(150); await p.fill(`#eLines [data-f=qty][data-i="${i}"]`, String(qty)); };
const rateOf = (p, i) => p.evaluate(n => { const e = document.querySelector(`#eLines [data-f=rate][data-i="${n}"]`); return e ? e.value : null; }, i);
const tax = p => p.evaluate(() => { const e = document.getElementById('eTax'); return e.hidden ? '' : e.innerText.replace(/\s+/g, ' ').trim(); });
const shot = async (p, name) => { if (SHOT) await p.locator('#eDlg').screenshot({ path: path.join(SHOT, name) }).catch(() => p.screenshot({ path: path.join(SHOT, name) })); };

async function fillForm(p, to) {
  await p.evaluate(() => openEntry('tr')); await p.waitForTimeout(400);
  await p.selectOption('#eFac', 'Shop North'); await p.selectOption('#eTo', to);
  await setLine(p, 0, await code(p, 'p1'), 10);
}

{ // admin, desktop: cost pre-filled, value typed, another state
  const p = await openAs('admin');
  await fillForm(p, 'Shop West');
  check('the head says "Value per piece ₹"', /Value per piece ₹/.test(await p.evaluate(() => document.getElementById('eHead').textContent)));
  check('the box is pre-filled with the item cost (120)', await rateOf(p, 0) === '120', await rateOf(p, 0));
  check('another state: IGST 5% on 10 x 120', /Taxable value ₹1,200\.00 · IGST 5% ₹60\.00 · Total ₹1,260\.00/.test(await tax(p)), await tax(p));
  await p.fill('#eLines [data-f=rate][data-i="0"]', '400');
  check('a typed value: taxable 4,000, IGST 200, total 4,200', /Taxable value ₹4,000\.00 · IGST 5% ₹200\.00 · Total ₹4,200\.00/.test(await tax(p)), await tax(p));
  check('no hint while every line has a value', !/No cost known/.test(await tax(p)));
  await p.click('#eAdd'); await setLine(p, 1, await code(p, 'p2'), 3);
  check('no cost known: the box is empty, with a plain hint', await rateOf(p, 1) === '' && /No cost known for a line: type a value, or leave it empty\./.test(await tax(p)), [await rateOf(p, 1), await tax(p)]);
  await shot(p, 'transfer-form-1440.png');
  await p.click('#eSave'); await p.waitForTimeout(1200);
  const t = await p.evaluate(() => Object.values(D.txns).find(x => x.type === 'tr'));
  check('saved: the typed value on line 1, no value on line 2', !!t && t.lines.length === 2 && t.lines[0].rate === 400 && !('rate' in t.lines[1]) && t.lines[0].to === 'Shop West', t && t.lines);
  const srv = t && app.doc('txns', t.id);
  check('the same on the server', !!srv && srv.lines[0].rate === 400 && !('rate' in srv.lines[1]), srv && srv.lines);
  const g = await p.evaluate(d => { const r = REPORTS.find(x => x.id === 'gst').run([d, d], ''); return { rows: r.rows, note: r.note }; }, T);
  const n = v => Math.round(+String(v).replace(/[^0-9.-]/g, '') * 100);
  check('GST summary by HSN: 6204, 5%, taxable 4,000, IGST 200, total 4,200', g.rows.length === 1 && g.rows[0][0] === '6204' && g.rows[0][1] === '5%' && n(g.rows[0][3]) === 400000 && n(g.rows[0][6]) === 20000 && n(g.rows[0][7]) === 420000 && n(g.rows[0][4]) === 0, g.rows);
  check('the line without a value is in the "without tax value" count', /Inter-state transfers without tax value: 1/.test(g.note), g.note);
  await p.evaluate(id => openView(id), t.id); await p.waitForTimeout(400);
  const v = await p.evaluate(() => document.getElementById('vBody').innerText.replace(/\s+/g, ' '));
  check('the saved transfer shows the value and the IGST', /IGST 5% ₹200\.00/.test(v) && /Total ₹4,200\.00/.test(v), v.slice(-260));
  if (SHOT) await p.screenshot({ path: path.join(SHOT, 'transfer-view-1440.png') });
  check('no script error (admin)', !p.errs.length, p.errs);
  await p.context().close();
}

{ // admin: same state and same GSTIN
  const p = await openAs('admin');
  await fillForm(p, 'Shop South');
  check('same state: "Same state: no GST on this transfer"', (await tax(p)) === 'Same state: no GST on this transfer', await tax(p));
  await shot(p, 'transfer-form-same-state-1440.png');
  await p.click('#eSave'); await p.waitForTimeout(1200);
  const g = await p.evaluate(d => REPORTS.find(x => x.id === 'gst').run([d, d], '').rows, T);
  check('the same-state transfer stays out of the GST summary', g.length === 1 && g[0][2] === 10, g);
  await p.context().close();
}

{ // admin, phone, Hindi and Gujarati labels
  const p = await openAs('admin', 390, 844);
  await fillForm(p, 'Shop West');
  await p.fill('#eLines [data-f=rate][data-i="0"]', '400');
  check('phone: the value box and the IGST line are there', (await rateOf(p, 0)) === '400' && /IGST 5% ₹200\.00/.test(await tax(p)), await tax(p));
  const wide = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('phone: the form does not scroll sideways', !wide);
  if (SHOT) await p.screenshot({ path: path.join(SHOT, 'transfer-form-390.png'), fullPage: false });
  if (SHOT) { await p.evaluate(() => document.getElementById('eTax').scrollIntoView({ block: 'center' })); await p.waitForTimeout(200); await p.screenshot({ path: path.join(SHOT, 'transfer-form-390-tax.png') }); }
  check('no script error (phone)', !p.errs.length, p.errs);
  await p.context().close();
}

{ // a user without the "see prices" right
  const p = await openAs('gd');
  check('this user has no costs on the device', await p.evaluate(() => !seeMoney && !Object.keys(D.costs || {}).length));
  const before = await p.evaluate(() => Object.values(D.txns).filter(x => x.type === 'tr').flatMap(x => x.lines.map(l => l.rate)));
  check('saved transfers come without their value', before.length > 0 && before.every(r => r === undefined), before);
  await fillForm(p, 'Shop West');
  check('no value box and no tax line', (await rateOf(p, 0)) === null && (await tax(p)) === '' && !/Value per piece/.test(await p.evaluate(() => document.getElementById('eHead').textContent)));
  check('no cost anywhere in the form', !/120|₹/.test(await p.evaluate(() => document.getElementById('eDlg').innerText)));
  await shot(p, 'transfer-form-no-price-right-1440.png');
  const had = new Set(await p.evaluate(() => Object.keys(D.txns)));
  await p.click('#eSave'); await p.waitForTimeout(1200);
  const id = (await p.evaluate(() => Object.keys(D.txns))).find(k => !had.has(k)), srv = id && app.doc('txns', id);
  check('the transfer saves, with no value filled in by the server', !!srv && srv.type === 'tr' && !('rate' in srv.lines[0]), srv);
  check('no script error (no price right)', !p.errs.length, p.errs);
  await p.context().close();
}

await browser.close(); server.close();
console.log(bad ? `\n${bad} check(s) FAILED` : '\nall checks passed');
process.exit(bad ? 1 : 0);
