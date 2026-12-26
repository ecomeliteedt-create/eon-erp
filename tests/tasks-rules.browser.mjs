// Tasks owner rules, in a real browser: an EDP-only user (desktop and phone) opens a task given to him and works on it,
// sees no other screen; the counters count unfinished work only. Made-up users only.
// Run: node --no-warnings tests/tasks-rules.browser.mjs      Optional: SHOT_DIR=/dir saves screenshots.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8847;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0, good = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' && !cond ? '  ' + JSON.stringify(extra) : '')); if (cond) good++; else bad++; };

const app = await makeApp({ DEV_USER: 'admin' });
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
app.seed('settings', 'main', { facs: ['Main'] });
app.seed('roles', 'edprole', { name: 'Edp Report', rights: { edp: 'vae' } });
app.seed('ops', 'st1', { name: 'Stock Demo', role: 'staff' });
app.seed('ops', 'ed1', { name: 'Edp Demo', role: 'edprole' });
const make = async (b) => (await app.call('POST', 'tasks/create', b, 'st1')).body.task;
await make({ title: 'EDP open task', assignees: ['ed1'], items: ['Step one'] });
const d = await make({ title: 'EDP finished task', assignees: ['ed1'] });
await app.call('POST', 'tasks/status', { id: d.id, status: 'done' }, 'st1');
await make({ title: 'Someone else task', assignees: ['st1'] });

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
async function openAs(user, hash, vp) {
  const phone = vp.width < 700;
  const ctx = await browser.newContext({ viewport: vp, isMobile: phone, hasTouch: phone, extraHTTPHeaders: { 'x-dev-user': user } });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  await p.goto(`http://localhost:${PORT}/${hash}`);
  await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1200 }); } catch (_) {}
  await p.waitForTimeout(700);
  return p;
}
// the numbers on screen: the pills and the rail, by their key
const counts = p => p.evaluate(() => ({ pills: Object.fromEntries([...document.querySelectorAll('#tkChips .chip')].map(b => [b.dataset.ch, +b.querySelector('.c').textContent])),
  rail: Object.fromEntries([...document.querySelectorAll('#tkRail .tk-it')].map(b => [b.dataset.ch || 'pj:' + b.dataset.pj, +b.querySelector('b').textContent])) }));

try {
  for (const [name, vp] of [['desktop', { width: 1366, height: 850 }], ['phone', { width: 390, height: 844 }]]) {
    const p = await openAs('ed1', '#edp', vp);
    if (name === 'phone') { await p.click('#bnMore'); await p.click('#mnGrid [data-mt=tasks]'); }
    else await p.click('#topRow a[data-t=tasks]');
    await p.waitForSelector('#tkBody .tk-card', { timeout: 15000 });
    const c = await counts(p);
    check(name + ': All counts unfinished only (1 of 2)', c.pills.all === 1 && c.pills.mine === 1 && c.pills.done === 1, c.pills);
    check(name + ': rail All projects counts unfinished only', c.rail['pj:'] === 1 && c.rail.mine === 1 && c.rail.done === 1, c.rail);
    const titles = await p.evaluate(() => [...document.querySelectorAll('#tkBody .tk-card .tk-t')].map(e => e.textContent).sort());
    check(name + ': board shows his two tasks and not the other', JSON.stringify(titles) === '["EDP finished task","EDP open task"]', titles);
    const nav = await p.evaluate(() => ({ top: [...document.querySelectorAll('#topRow a')].filter(a => !a.classList.contains('hide')).map(a => a.dataset.t).sort(), edponly: document.body.classList.contains('edponly') }));
    check(name + ': only EDP, Chat and Tasks', nav.edponly && JSON.stringify(nav.top) === '["chat","edp","tasks"]', nav);
    if (SHOT) await p.screenshot({ path: path.join(SHOT, name + '-edp-tasks.png') });
    await p.click('#tkBody .tk-card:has-text("EDP open task")');
    await p.waitForSelector('#tkCmT');
    if (name === 'desktop') {
      await p.click('#tkDet input[type=checkbox]');
      await p.waitForTimeout(600);
      const t = (await app.call('GET', 'tasks/list?view=mine', null, 'ed1')).body.tasks[0];
      check('EDP user ticks the checklist from the screen', t && t.done_count === 1, t && t.done_count);
    }
    check(name + ': no page errors', !p.errs.length, p.errs);
    await p.context().close();
  }
  const s = await openAs('st1', '#tasks', { width: 1366, height: 850 });
  await s.waitForSelector('#tkBody .tk-card', { timeout: 15000 });
  const c = await counts(s);
  check('staff maker: All 2, Given 2, Done 1', c.pills.all === 2 && c.pills.given === 2 && c.pills.done === 1 && c.rail['pj:'] === 2, c);
  await s.click('#tkNew');
  await s.click('#tkNAdd, #tkNewDlg button:has-text("Add")').catch(() => {});
  await s.waitForTimeout(700);
  const names = await s.evaluate(() => (TK.people || []).map(x => x.name));
  if (names.length) check('picker offers the EDP-only person', names.includes('Edp Demo'), names);
  else { const l = await s.evaluate(async () => { await tkPeople(); return TK.people.map(x => x.name); }); check('picker offers the EDP-only person', l.includes('Edp Demo'), l); }
} finally { await browser.close(); server.close(); }
console.log(good + ' passed, ' + bad + ' failed');
process.exit(bad ? 1 : 0);
