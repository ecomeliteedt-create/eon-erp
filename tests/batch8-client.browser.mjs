// Chat and Tasks bug batch 8, browser checks: the Quick Access drawer stays open on chat clicks, Escape closes only the attach menu, a tap outside the launcher menu closes it, and the mobile Tasks project list has New project (for users who may write). Mock data only.
// Run: PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs node --no-warnings tests/batch8-client.browser.mjs
// Made-up names only (Asha Demo, Bala Demo, Chitra Demo) and made-up tasks and messages.
import http from 'node:http';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const { chromium } = await import(process.env.PLAYWRIGHT_MJS || 'playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SHOTS = process.env.SHOTS || '/home/user/chat-ui/launcher-build';
fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')');

const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const TODAY = new Date(Date.now() + 19800000).toISOString().slice(0, 10); // the app's date (India)
const addD = (n) => { const d = new Date(TODAY + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/* ---------- mock of the contract (made-up data) ---------- */
const ME = 'u-asha';
const PEOPLE = [{ id: 'u-asha', name: 'Asha Demo' }, { id: 'u-bala', name: 'Bala Demo' }, { id: 'u-chitra', name: 'Chitra Demo' }];
const PROJECTS = [{ id: 'p-godown', name: 'Godown' }, { id: 'p-photo', name: 'Photo shoot' }];
const mkTask = (o) => ({ id: o.id, title: o.title, status: o.status || 'todo', priority: o.priority || 'normal', due: o.due || '', due_time: o.due_time || '',
  project_id: o.project_id || '', project_name: (PROJECTS.find(p => p.id === o.project_id) || {}).name || '', by_uid: o.by || 'u-bala', by_name: (PEOPLE.find(p => p.id === (o.by || 'u-bala')) || {}).name || '',
  assignees: (o.ass || []).map(u => ({ uid: u, name: PEOPLE.find(p => p.id === u).name })), items: [], done_count: 0, items_total: 0, comment_count: 0,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', done_at: null, repeat: 'never', description: '', source: 'manual' });
const seedTasks = () => [
  mkTask({ id: 't1', title: 'Festival stock list', due: addD(3), project_id: 'p-godown', ass: ['u-chitra'], by: 'u-asha' }),
  mkTask({ id: 't3', title: 'Count rack 4 and send the sheet', due: addD(-1), project_id: 'p-godown', ass: ['u-asha'], by: 'u-bala', priority: 'high', status: 'doing' }),
  mkTask({ id: 't4', title: 'Photo shoot for kurtas', due: TODAY, project_id: 'p-photo', ass: ['u-asha', 'u-bala'], by: 'u-asha', priority: 'urgent', status: 'doing' }),
  mkTask({ id: 't5', title: 'Check godown shelf B', due: addD(-2), project_id: 'p-godown', ass: ['u-chitra'], by: 'u-asha', status: 'waiting' }),
  mkTask({ id: 't7', title: '<img src=x onerror="alert(1)">Label bins', due: TODAY, project_id: 'p-godown', ass: ['u-asha'], by: 'u-chitra', priority: 'low' }),
  mkTask({ id: 't8', title: 'Recount shelf A', project_id: 'p-godown', ass: ['u-asha'], by: 'u-asha', status: 'done' }),
];
const EXPECT_DUE = 3; // open and mine, due today or before: t3, t4, t7
const EXPECT_UNREAD = 3; // made-up chats below: 2 + 1
function mockState() { return { tasks: seedTasks(), projects: PROJECTS.slice(), seq: 100 }; }
const CHATS = [
  { id: 'c1', kind: 'g', name: 'Godown team', members: [{ id: 'u-asha', name: 'Asha Demo' }, { id: 'u-bala', name: 'Bala Demo' }, { id: 'u-chitra', name: 'Chitra Demo' }],
    last: { id: 11, u: 'u-bala', t: 'Rack 4 is due today', at: Date.now() - 60000 }, unread: 2, seen: 0 },
  { id: 'c2', kind: 'd', members: [{ id: 'u-asha', name: 'Asha Demo' }, { id: 'u-chitra', name: 'Chitra Demo' }],
    last: { id: 12, u: 'u-chitra', t: 'Transport booked for 4 pm', at: Date.now() - 120000 }, unread: 1, seen: 0 },
];
function handle(S, method, url, body) {
  const u = new URL(url, 'http://x'), p = u.pathname.replace(/^\/api\//, ''), q = u.searchParams;
  const jsonOK = (o) => [200, o];
  const err = (code, msg, st = 400) => [st, { error: { code, message: msg || code } }];
  const find = id => S.tasks.find(t => t.id === id);
  if (p === 'chat/people') return jsonOK({ people: PEOPLE });
  if (p === 'chat/msgs') return jsonOK({ c: q.get('c'), more: false, msgs: [] });
  if (p === 'chat/poll') return jsonOK({ v: 7, me: ME, ev: CHATS.map(c => ({ k: 'chat', chat: c })) });
  if (p === 'tasks/projects') return jsonOK({ projects: S.projects });
  if (p === 'tasks/list') { const v = q.get('view') || 'all'; let L = S.tasks.slice();
    if (v === 'mine') L = L.filter(t => t.assignees.some(a => a.uid === ME));
    return jsonOK({ tasks: L }); }
  if (p === 'tasks/get') { const t = find(q.get('id')); if (!t) return err('not_found', 'This task is not there any more.', 404); return jsonOK({ task: t, comments: [], activity: [] }); }
  if (p === 'tasks/create' && method === 'POST') { const b = JSON.parse(body); const t = mkTask({ id: 'n' + (++S.seq), title: b.title, due: b.due, ass: [], by: ME }); S.tasks.push(t); return jsonOK({ task: t }); }
  return err('not_found', 'no route ' + p, 404);
}

/* ---------- static server + browser ---------- */
const port = await freePort();
const srv = http.createServer((req, res) => {
  let f = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const t = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' }[path.extname(f)] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': t }); fs.createReadStream(f).pipe(res);
});
await new Promise(r => srv.listen(port, '127.0.0.1', r));
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();

async function open(width, height = 820, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: opts.dark ? 'dark' : 'light' });
  const page = await ctx.newPage(); const S = mockState(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.route('**/api/**', async (route) => {
    const r = route.request(); const [st, out] = handle(S, r.method(), r.url(), r.postData());
    await route.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(out) });
  });
  await page.goto(base + '/' + (opts.hash || '#dashboard'), { waitUntil: 'load' });
  // no sign-in server here: the test starts signed in (same as tests/tasks-ui.browser.mjs)
  await page.evaluate(() => { document.body.classList.remove('boot', 'gated'); document.getElementById('cfWall')?.remove(); window.TC = window.TC || {}; TC.me = 'u-asha'; ready = true; });
  await page.evaluate(() => { dispatchEvent(new Event('hashchange')); });
  await page.evaluate(() => tcPoll());
  await page.evaluate(() => tkLoad(true));
  await page.waitForTimeout(400);
  return { page, S, errors, close: () => ctx.close() };
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });
const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const visible = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); if (!e || e.hidden) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }, sel);
const lum = c => { const m = c.match(/\d+(\.\d+)?/g).map(Number); return (m[0] * 299 + m[1] * 587 + m[2] * 114) / 1000; };


/* CT103: a click on a chat inside the Quick Access drawer keeps the drawer open (the ERP screen stays) */
{ const { page, errors, close } = await open(1366, 768, { hash: '#dashboard' });
  await page.locator('#lnFab').click(); await page.waitForTimeout(120);
  await page.locator('#lnRowChat').click(); await page.waitForTimeout(300);
  eq(await page.evaluate(() => LN.st), 'chat', 'the chat is open in the drawer');
  const row = page.locator('#tcList [data-c="c1"]');
  if (await row.count()) { await row.first().click(); await page.waitForTimeout(300); }
  eq(await page.evaluate(() => LN.st), 'chat', 'CT103: still open after a chat click');
  eq(await page.evaluate(() => location.hash), '#dashboard', 'CT103: the hash stays on the ERP screen');
  eq(await page.evaluate(() => TC.open), 'c1', 'CT103: the chosen chat is open in the drawer');
  ok(errors.length === 0, 'CT103: no JS errors ' + errors.join(' | '));
  await close(); }

/* CT133: Escape in the attach menu closes the menu only (the attach button is for phones) */
{ const { page, errors, close } = await open(390, 800, { hash: '#chat' });
  await page.waitForTimeout(200); await page.evaluate(() => { tcOpen('c1'); tcDraw(); }); await page.waitForTimeout(200);
  await page.locator('#tcxPlus').click(); await page.waitForTimeout(100);
  eq(await page.evaluate(() => document.getElementById('tcxPlus').closest('form').classList.contains('tcxopen')), true, 'CT133: attach menu open');
  await page.keyboard.press('Escape'); await page.waitForTimeout(120);
  eq(await page.evaluate(() => document.getElementById('tcxPlus').closest('form').classList.contains('tcxopen')), false, 'CT133: attach menu closed');
  ok(errors.length === 0, 'CT133: no JS errors ' + errors.join(' | '));
  await close(); }

/* CT134: a tap outside the launcher menu closes it */
{ const { page, errors, close } = await open(1366, 768, { hash: '#dashboard' });
  await page.locator('#lnFab').click(); await page.waitForTimeout(120);
  eq(await page.evaluate(() => LN.st), 'menu', 'menu open');
  await page.mouse.click(200, 300); await page.waitForTimeout(150);
  eq(await page.evaluate(() => LN.st), 'closed', 'CT134: a tap outside closes the menu');
  ok(errors.length === 0, 'CT134: no JS errors ' + errors.join(' | '));
  await close(); }

/* CT106 / CT141: phone width: the project list offers New project to a writer */
{ const { page, errors, close } = await open(390, 800, { hash: '#tasks' });
  await page.waitForTimeout(200);
  eq(await page.evaluate(() => !!document.querySelector('#tkProjSel option[value="__new"]')), true, 'CT106: New project option in the phone project list');
  ok(errors.length === 0, 'CT106: no JS errors ' + errors.join(' | '));
  await close(); }

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
await browser.close(); srv.close();
