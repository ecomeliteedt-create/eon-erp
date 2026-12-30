// EDP morning check in a real browser (made-up data only): Save goes straight into the history, the saved check opens
// view-only for everyone but an admin (who may correct it), an old saved check opens view-only, a user without the add right cannot save, and 390 px
// has no overflow. Run: PLAYWRIGHT_MJS=/path/to/playwright/index.mjs [SHOTS=dir] node tests/edp-morning-view.browser.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, today } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8851;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };
const SHOTS = process.env.SHOTS || '';
const T = today(), OLD = '2026-12-20';
const mcDoc = (date, extra = {}) => ({ kind: 'mc', date, ticks: ['c1', 'c2'], qty: { butter_60: 40 }, extra: [], notes: 'Made-up note', photos: [], ...extra });

const app = await makeApp({ DEV_USER: 'admin' });
app.seed('settings', 'main', { facs: ['Main'], company: 'Test Co' });
const role = (id, rights) => { app.seed('roles', id, { name: 'Test ' + id, rights }); app.seed('ops', id, { name: 'U ' + id, role: id }); };
role('edp', { edp: 'vae' });
role('adder', { edp: 'va' });
role('see', { edp: 'v' });
app.seed('edp', 'mc-' + OLD, { ...mcDoc(OLD), by: 'seed', at: 1 }); // a report saved before this change
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8')); // the Tasks tables the app asks for at start
const HOP = new Set(['host', 'connection', 'content-length', 'accept-encoding']);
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

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const errs = [];
async function openAs(user, w = 1440, h = 900) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: SHOTS ? 2 : 1, extraHTTPHeaders: { 'x-dev-user': user } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(user + ' ' + w + ' PAGEERR ' + e.message.slice(0, 200)));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(user + ' ' + w + ' CON ' + m.text().slice(0, 200)); });
  await p.goto(`http://localhost:${PORT}/#edp`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await p.waitForSelector('#edpSeg', { timeout: 20000 });
  await p.waitForTimeout(400);
  return p;
}
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name), fullPage: false }); };
// every field and button of the open form is off, and there is no Edit or Add control
const viewOnly = p => p.evaluate(() => {
  const body = document.getElementById('edpBody');
  const fields = [...body.querySelectorAll('input:not([type=file]), textarea, select')];
  const btns = [...body.querySelectorAll('button')].map(b => (b.textContent || '').trim());
  return { fields: fields.length, enabled: fields.filter(f => !f.disabled).length, save: !!document.getElementById('edpSave'),
    edit: btns.some(t => /edit/i.test(t)), addPhoto: !!document.getElementById('edpFile') || !!body.querySelector('.edpadd') };
});
const noOverflow = p => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

// 1. admin, 1440 px (F14-006): fill the morning check, Save, it is saved and the admin can correct it in the app
{
  const p = await openAs('admin');
  await p.click('[data-tick="c1"]'); await p.click('[data-tick="c3"]');
  await p.fill('[data-qty="butter_60"]', '25'); await p.fill('#edpNotes', 'Made-up note for the test');
  await shot(p, '1440-1-form-before-save.png');
  await p.click('#edpSave');
  await p.waitForFunction(() => /Saved/.test((document.getElementById('edpSave') || {}).textContent || ''), null, { timeout: 15000 });
  const v = await viewOnly(p);
  check('1440: admin after Save: the saved check stays editable (Save and fields on, no view-only note)', v.save === true && v.enabled > 0 && !/can only be viewed/.test(await p.textContent('#edpBody')), v);
  const stored = app.doc('edp', 'mc-' + T);
  check('1440: Save wrote the report straight to the store (one step)', !!stored && stored.ticks.includes('c3') && stored.qty.butter_60 === 25, stored && stored.ticks);
  check('1440: no draft left behind on this device', await p.evaluate(() => !(JSON.parse(localStorage.getItem('erpEdpDraft') || '{}')['mc-' + document.getElementById('edpDate').value])));
  // the admin corrects the saved check (the server allows it for an admin): 25 -> 30 pieces
  await p.fill('[data-qty="butter_60"]', '30');
  await p.click('#edpSave');
  await p.waitForFunction(() => /Saved/.test((document.getElementById('edpSave') || {}).textContent || ''), null, { timeout: 15000 });
  const corrected = app.doc('edp', 'mc-' + T);
  check('1440: admin correction of a saved check is stored', !!corrected && corrected.qty.butter_60 === 30, corrected && corrected.qty);
  await shot(p, '1440-2-saved-admin-can-correct.png');
  await p.click('[data-edp="hist"]'); await p.waitForSelector('.edphist');
  check('1440: the saved day is in the history', (await p.$(`[data-open="mc|${T}"] .chip`)) !== null);
  await shot(p, '1440-3-history.png');
  await p.click(`[data-open="mc|${T}"]`); await p.waitForSelector('#edpBody h3');
  const v2 = await viewOnly(p);
  check('1440: opened from the history the admin can still correct it', v2.save === true && v2.enabled > 0, v2);
  await shot(p, '1440-4-saved-opened-admin-edit.png');
  await p.context().close();
}

// 2. the EDP-only user with edit right, 390 px: same flow, no overflow
{
  const p = await openAs('edp', 390, 844);
  await p.click('#edpPrev'); // yesterday: today's check is already saved by test 1
  await p.click('[data-edp="mc"]').catch(() => {});
  await p.waitForSelector('#edpSave');
  await p.click('[data-tick="c4"]');
  await p.fill('#edpNotes', 'Phone note');
  check('390: the form fits the width', await noOverflow(p));
  await shot(p, '390-1-form-before-save.png');
  await p.click('#edpSave');
  await p.waitForFunction(() => !document.getElementById('edpSave') && /can only be viewed/.test(document.getElementById('edpBody').textContent), null, { timeout: 15000 });
  check('390: saved report is view-only', (await viewOnly(p)).save === false);
  check('390: the view-only report fits the width', await noOverflow(p));
  await shot(p, '390-2-saved-view-only.png');
  await p.click('[data-edp="hist"]'); await p.waitForSelector('.edphist');
  check('390: history fits the width', await noOverflow(p));
  await shot(p, '390-3-history.png');
  await p.context().close();
}

// 3. an old saved report (before this change) opens view-only
{
  const p = await openAs('edp');
  await p.click('[data-edp="hist"]'); await p.waitForSelector('.edphist');
  await p.click(`[data-open="mc|${OLD}"]`); await p.waitForSelector('#edpBody h3');
  const v = await viewOnly(p);
  check('old saved report opens view-only', v.save === false && v.enabled === 0 && !v.edit, v);
  check('old saved report shows its ticks', await p.evaluate(() => document.querySelectorAll('[data-tick]:checked').length === 2));
  await p.context().close();
}

// 4. a user with only the view right: no Save, cannot add a day
{
  const p = await openAs('see');
  await p.click('[data-edp="mc"]').catch(() => {});
  await p.waitForSelector('#edpBody');
  const today0 = await p.evaluate(() => document.getElementById('edpBody').textContent);
  check('view-only user cannot save a new morning check', !(await p.$('#edpSave')) && /This morning check is saved|No morning check is saved/.test(today0), today0.slice(0, 120));
  await p.click('[data-edp="hist"]'); await p.waitForSelector('.edphist');
  await p.click(`[data-open="mc|${OLD}"]`); await p.waitForSelector('#edpBody h3');
  check('view-only user sees a saved report with no Save', (await viewOnly(p)).save === false);
  await p.context().close();
}

// 5. a user with add right only: saves a new day, which then opens view-only
{
  const p = await openAs('adder');
  await p.click('#edpPrev'); await p.click('#edpPrev'); // two days back: a day nobody saved yet
  await p.click('[data-edp="mc"]').catch(() => {});
  await p.waitForSelector('#edpSave');
  await p.click('[data-tick="c5"]');
  await p.click('#edpSave');
  await p.waitForFunction(() => !document.getElementById('edpSave'), null, { timeout: 15000 });
  check('add-only user: saved day opens view-only', (await viewOnly(p)).enabled === 0);
  await p.context().close();
}

check('no page errors', errs.length === 0, errs.slice(0, 5));
await browser.close(); server.close();
console.log(`\n${bad ? bad + ' FAILED' : 'all passed'}`);
process.exitCode = bad ? 1 : 0;
