// Group owner when an admin pauses the owner, in a real browser: the choice dialog (required, one per group, from the group's members),
// the save, and the result in the data. Made-up users only. Run: node --no-warnings tests/chat-owner-admin.browser.mjs
// Optional: SHOT_DIR=/dir saves screenshots (1440 px and 390 px at 2x). PLAYWRIGHT_MJS=path if the playwright import fails.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8833;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' && !cond ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };

const app = await makeApp({ DEV_USER: 'sup1' });
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
app.seed('settings', 'main', { facs: ['Main'] });
app.seed('ops', 'sup1', { name: 'Super Demo', role: 'super' });
app.seed('ops', 'ua', { name: 'Asha Demo', role: 'staff' });
app.seed('ops', 'ub', { name: 'Bala Demo', role: 'staff' });
app.seed('ops', 'uc', { name: 'Chitra Demo', role: 'staff' });
app.seed('ops', 'ua2', { name: 'Esha Demo', role: 'staff' });
const made = await app.call('POST', 'chat/group', { name: 'Demo Team', members: ['ub', 'uc'] }, 'ua');
const GROUP = made.body.c;
const made2 = await app.call('POST', 'chat/group', { name: 'Second Team', members: ['ub'] }, 'ua2');
const GROUP2 = made2.body.c;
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
const browser = await chromium.launch();
const SHOT = process.env.SHOT_DIR;
async function openAs(user, hash = '', vp = { width: 1440, height: 900 }) {
  const phone = vp.width < 700;
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, extraHTTPHeaders: user ? { 'x-dev-user': user } : {} });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/${hash}`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1200 }); } catch (_) {}
  await p.waitForTimeout(700);
  return p;
}
const noOverflow = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const by = id => app.DB.raw.prepare('SELECT by FROM chat_rooms WHERE id = ?').get(id).by;
const active = id => app.doc('ops', id).active !== false;
const dlgOpen = p => p.evaluate(() => !!document.getElementById('ownDlg').open);
try {
  for (const [label, vp] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]]) {
    const pa = await openAs('sup1', '#admin', vp);
    await pa.waitForSelector('#tOpsU [data-tog="ops|ua"]', { timeout: 20000 });
    await pa.click('#tOpsU [data-tog="ops|ua"]');
    await pa.waitForSelector('#ownDlg[open]', { timeout: 10000 });
    check(label + ': pausing an owner opens the choice dialog', await dlgOpen(pa));
    check(label + ': the dialog lists the group with its members (not the owner)', await pa.evaluate(() => [...document.querySelectorAll('#ownList select option')].map(o => o.textContent).join('|') === 'Choose a member|Bala Demo|Chitra Demo'));
    check(label + ': save is disabled until a new group admin is chosen', await pa.evaluate(() => document.getElementById('ownGo').disabled === true));
    check(label + ': the owner is still active before saving', active('ua') && by(GROUP) === 'ua');
    if (SHOT) await pa.screenshot({ path: path.join(SHOT, `owner-pause-dialog-${label}.png`) });
    check(label + ': no horizontal overflow with the dialog open', await noOverflow(pa));
    await pa.selectOption('#ownList select', 'ub');
    check(label + ': save is enabled once the group has a new admin', await pa.evaluate(() => document.getElementById('ownGo').disabled === false));
    await pa.click('#ownGo');
    await pa.waitForFunction(() => !document.getElementById('ownDlg').open, null, { timeout: 10000 });
    await pa.waitForTimeout(900);
    check(label + ': the owner is paused after the save', !active('ua'));
    check(label + ': the chosen member is the group admin', by(GROUP) === 'ub', by(GROUP));
    check(label + ': no page errors', pa.errs.length === 0, pa.errs);
    await pa.close();
    // reset the data for the second pass
    app.DB.raw.prepare("UPDATE docs SET data = json_set(data, '$.active', 1) WHERE col = 'ops' AND id = 'ua'").run();
    app.DB.raw.prepare('UPDATE chat_rooms SET by = ? WHERE id = ?').run('ua', GROUP);
  }
  // cancel: nothing is saved
  const pc = await openAs('sup1', '#admin');
  await pc.waitForSelector('#tOpsU [data-tog="ops|ua2"]', { timeout: 20000 });
  await pc.click('#tOpsU [data-tog="ops|ua2"]');
  await pc.waitForSelector('#ownDlg[open]');
  await pc.click('#ownNo');
  await pc.waitForTimeout(700);
  check('cancel: the user stays active and the group keeps its owner', active('ua2') && by(GROUP2) === 'ua2');
  check('cancel: no page errors', pc.errs.length === 0, pc.errs);
} finally {
  await browser.close(); server.close();
}
console.log(bad ? `\n${bad} failed` : '\nall passed');
if (bad) process.exitCode = 1;
