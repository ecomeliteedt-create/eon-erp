// Desktop launcher (Chat and Tasks button, bottom-right): browser checks against a local mock of the /api/tasks/* and /api/chat/poll contracts.
// Test-only: the mock is not shipped. Run: PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs node --no-warnings tests/launcher.browser.mjs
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

/* 1. the button: bottom-right at 1366 and 1919, absent at 390 */
for (const w of [1366, 1919]) {
  const { page, errors, close } = await open(w, 768);
  const r = await page.evaluate(() => { const b = document.getElementById('lnFab').getBoundingClientRect(); return { right: innerWidth - b.right, bottom: innerHeight - b.bottom, w: b.width, h: b.height, label: document.getElementById('lnFab').getAttribute('aria-label') }; });
  eq(r.right, 24, `button 24 px from the right at ${w}`);
  eq(r.bottom, 24, `button 24 px from the bottom at ${w}`);
  ok(r.w >= 36 && r.h >= 36, `button at least 36 px at ${w}`);
  eq(r.label, 'Open chat and tasks', `button has an aria-label at ${w}`);
  eq(await page.evaluate(() => document.body.classList.contains('ln-on')), true, `launcher on at ${w}`);
  eq(await page.evaluate(() => getComputedStyle(document.querySelector('.wrap')).paddingBottom), '96px', `96 px clear space at the bottom at ${w}`);
  eq(await page.evaluate(() => { const b = document.getElementById('lnBd'); return b.hidden ? '' : b.textContent; }), String(EXPECT_UNREAD + EXPECT_DUE), `button badge: chat unread + tasks due (CT98) at ${w}`);
  eq(await page.evaluate(() => document.getElementById('lnBTasks').textContent), String(EXPECT_DUE), `tasks due count at ${w}`);
  await shot(page, `a-closed-${w}`);
  ok(errors.length === 0, `closed: no JS errors at ${w} ${errors.join(' | ')}`);
  await close();
}
{ const { page, errors, close } = await open(390, 800, { hash: '#dashboard' });
  ok(!(await visible(page, '#lnFab')), 'button absent at 390 px');
  eq(await page.evaluate(() => document.body.classList.contains('ln-on')), false, 'no launcher class at 390 px');
  ok(errors.length === 0, 'phone: no JS errors ' + errors.join(' | '));
  await close(); }

/* 2. the menu: two rows, each 44 px or more; 3. Chat and Tasks panels; 4. minimise, bar, reopen; 5. Esc */
for (const w of [1366, 1919]) {
  const { page, errors, close } = await open(w, 768);
  await page.locator('#lnFab').click(); await page.waitForTimeout(120);
  eq(await page.locator('#lnMenu .ln-mrow').count(), 2, `menu shows two rows at ${w}`);
  const hs = await page.evaluate(() => [...document.querySelectorAll('#lnMenu .ln-mrow')].map(b => b.getBoundingClientRect().height));
  ok(hs.every(h => h >= 44), `menu rows at least 44 px at ${w} (${hs.join(', ')})`);
  await shot(page, `b-open-menu-${w}`);
  await page.locator('#lnRowChat').click(); await page.waitForTimeout(250);
  ok(await visible(page, '#lnPChat'), `chat panel opens at ${w}`);
  const rooms = await page.locator('#lnChatHost #tcList .tcli').count();
  ok(rooms >= 2, `existing chat list renders in the panel at ${w} (${rooms} rooms)`);
  const pb = await page.evaluate(() => { const r = document.getElementById('lnPChat').getBoundingClientRect(); return { w: r.width, bottom: innerHeight - r.bottom, right: innerWidth - r.right, top: r.top }; });
  eq(pb.w, 380, `chat panel 380 px wide at ${w}`);
  eq(pb.right, 24, `chat panel 24 px from the right at ${w}`);
  ok(pb.bottom >= 80 && pb.bottom <= 92, `chat panel sits above the button at ${w}`);
  eq(await page.evaluate(() => document.querySelector('#v-chat').contains(document.getElementById('tc'))), false, `chat box moved into the panel at ${w}`);
  await shot(page, `c-chat-panel-${w}`);
  await page.locator('#lnPChat [data-ln=min]').click(); await page.waitForTimeout(150);
  ok(await visible(page, '#lnBar'), `minimise shows the bar at ${w}`);
  eq(await page.evaluate(() => document.getElementById('lnBar').textContent.replace(/\s+/g, ' ').trim()), 'Chat · ' + EXPECT_UNREAD + ' Tasks · ' + EXPECT_DUE, `bar text at ${w}`);
  eq(await page.evaluate(() => document.querySelector('#v-chat').contains(document.getElementById('tc'))), true, `chat box back on the Chat tab when minimised at ${w}`);
  await shot(page, `e-minimised-bar-${w}`);
  await page.locator('#lnBar [data-ln=tasks]').click(); await page.waitForTimeout(200);
  ok(await visible(page, '#lnPTasks'), `bar reopens the Tasks panel at ${w}`);
  eq(await page.locator('#lnTList .ln-trow').count(), 3, `My tasks lists the open tasks of Asha at ${w}`);
  ok(await page.evaluate(() => !document.getElementById('lnTList').innerHTML.includes('<img')), `task title is escaped at ${w}`);
  await shot(page, `d-tasks-panel-${w}`);
  await page.locator('#lnTNew').click(); await page.waitForTimeout(300);
  ok(await page.evaluate(() => document.getElementById('tkNewDlg').open), `+ New task opens the existing New task dialog at ${w}`);
  await page.evaluate(() => document.getElementById('tkNewDlg').close());
  await page.locator('#lnFab').click(); await page.waitForTimeout(100);
  await page.keyboard.press('Escape'); await page.waitForTimeout(120);
  ok(!(await visible(page, '#lnPTasks')) && !(await visible(page, '#lnMenu')), `Esc closes the open panel and menu at ${w}`);
  ok(await visible(page, '#lnFab'), `button back after Esc at ${w}`);
  // Esc with the panel open
  await page.locator('#lnFab').click(); await page.locator('#lnRowTasks').click(); await page.waitForTimeout(150);
  await page.keyboard.press('Escape'); await page.waitForTimeout(120);
  ok(!(await visible(page, '#lnPTasks')), `Esc closes the Tasks panel at ${w}`);
  // the button does not cover the top tabs, nor any panel the top tabs
  const cover = await page.evaluate(() => { const t = document.getElementById('tabs').getBoundingClientRect();
    return ['lnFab', 'lnMenu', 'lnPChat', 'lnPTasks', 'lnBar'].map(id => { const e = document.getElementById(id); if (e.hidden) return null; const r = e.getBoundingClientRect(); return r.top < t.bottom + 8 && r.bottom > t.top; }).filter(x => x === true).length; });
  eq(cover, 0, `launcher never covers the top tabs at ${w}`);
  ok(await noSideScroll(page), `no sideways scroll with the launcher at ${w}`);
  ok(errors.length === 0, `launcher: no JS errors at ${w} ${errors.join(' | ')}`);
  await close();
}
/* 6. no sideways scroll at 1000 px, and the Chat tab hands its box back */
{ const { page, errors, close } = await open(1000, 768, { hash: '#dashboard' });
  ok(await noSideScroll(page), 'no sideways scroll at 1000 px');
  await page.locator('#lnFab').click(); await page.locator('#lnRowChat').click(); await page.waitForTimeout(150);
  await page.evaluate(() => { location.hash = '#chat'; }); await page.waitForTimeout(300);
  eq(await page.evaluate(() => document.querySelector('#v-chat').contains(document.getElementById('tc'))), true, 'opening the Chat tab takes the box back');
  ok(!(await visible(page, '#lnPChat')), 'the Chat panel closes on the Chat tab');
  ok(errors.length === 0, '1000 px: no JS errors ' + errors.join(' | '));
  await close(); }

/* 7. dark theme */
{ const { page, errors, close } = await open(1366, 768, { dark: true });
  await page.locator('#lnFab').click(); await page.waitForTimeout(100);
  const bg = await page.evaluate(() => getComputedStyle(document.getElementById('lnMenu')).backgroundColor);
  ok(lum(bg) < 60, `dark theme: menu background is dark (${bg})`);
  await shot(page, 'b-open-menu-dark-1366');
  await page.locator('#lnRowTasks').click(); await page.waitForTimeout(200);
  const pbg = await page.evaluate(() => getComputedStyle(document.getElementById('lnPTasks')).backgroundColor);
  ok(lum(pbg) < 60, `dark theme: Tasks panel background is dark (${pbg})`);
  ok(errors.length === 0, 'dark: no JS errors ' + errors.join(' | '));
  await close(); }

/* 8. signed out: nothing */
{ const { page, errors, close } = await open(1366, 768);
  await page.evaluate(() => document.body.classList.add('gated'));
  await page.waitForTimeout(2200);
  ok(!(await visible(page, '#lnFab')), 'signed out: button hidden');
  ok(errors.length === 0, 'signed out: no JS errors ' + errors.join(' | '));
  await close(); }

console.log(`launcher browser: ${pass} passed, ${fail} failed`);
await browser.close(); srv.close();
process.exit(fail ? 1 : 0);
