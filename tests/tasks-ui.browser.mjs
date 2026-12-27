// Tasks screen (UI only): browser checks against a local mock of the /api/tasks/* contract. Test-only: the mock is not shipped.
// Run: PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs node --no-warnings tests/tasks-ui.browser.mjs
// Made-up names only (Asha Demo, Bala Demo, Chitra Demo) and made-up tasks.
import http from 'node:http';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const { chromium } = await import(process.env.PLAYWRIGHT_MJS || 'playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SHOTS = process.env.SHOTS || '/home/user/chat-ui/tasks-build';
fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')');

const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const TODAY = new Date(Date.now() + 19800000).toISOString().slice(0, 10); // the app's date (India)
const addD = (n) => { const d = new Date(TODAY + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/* ---------- mock of the contract ---------- */
const ME = 'u-asha';
const PEOPLE = [{ id: 'u-asha', name: 'Asha Demo' }, { id: 'u-bala', name: 'Bala Demo' }, { id: 'u-chitra', name: 'Chitra Demo' }];
const PROJECTS = [{ id: 'p-godown', name: 'Godown' }, { id: 'p-photo', name: 'Photo shoot' }];
const mkTask = (o) => ({ id: o.id, title: o.title, status: o.status || 'todo', priority: o.priority || 'normal', due: o.due || '', due_time: o.due_time || '',
  project_id: o.project_id || '', project_name: (PROJECTS.find(p => p.id === o.project_id) || {}).name || '', by_uid: o.by || 'u-bala', by_name: (PEOPLE.find(p => p.id === (o.by || 'u-bala')) || {}).name || '',
  assignees: (o.ass || []).map(u => ({ uid: u, name: PEOPLE.find(p => p.id === u).name })), items: o.items || [], done_count: (o.items || []).filter(i => i.done).length,
  items_total: (o.items || []).length, comment_count: o.cc || 0, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', done_at: null,
  repeat: 'never', description: o.desc || '', source: o.source || 'manual' });
function seedTasks() { return [
  mkTask({ id: 't1', title: 'Festival stock list', due: addD(3), project_id: 'p-godown', ass: ['u-chitra'], by: 'u-asha', priority: 'normal', cc: 0 }),
  mkTask({ id: 't2', title: 'Send sample to the shop', due: addD(10), project_id: 'p-photo', ass: ['u-bala'], by: 'u-asha', priority: 'low', cc: 1 }),
  mkTask({ id: 't3', title: 'Count rack 4 and send the sheet', due: addD(-1), due_time: '17:00', project_id: 'p-godown', ass: ['u-asha'], by: 'u-bala', priority: 'high', status: 'doing',
    items: [{ id: 'i1', text: 'Count rack 4', done: true }, { id: 'i2', text: 'Send the sheet', done: false }, { id: 'i3', text: 'Tag the bins', done: false }], cc: 2 }),
  mkTask({ id: 't4', title: 'Photo shoot for kurtas', due: TODAY, project_id: 'p-photo', ass: ['u-asha', 'u-bala'], by: 'u-asha', priority: 'urgent', status: 'doing', cc: 3 }),
  mkTask({ id: 't5', title: 'Check godown shelf B', due: addD(-2), project_id: 'p-godown', ass: ['u-chitra'], by: 'u-asha', status: 'waiting' }),
  mkTask({ id: 't6', title: 'Send price sheet to transport', project_id: 'p-godown', ass: ['u-bala'], by: 'u-asha', status: 'done' }),
  mkTask({ id: 't7', title: '<img src=x onerror="alert(1)">Label bins', due: addD(0), project_id: 'p-godown', ass: ['u-asha'], by: 'u-chitra', priority: 'low' }),
  mkTask({ id: 't8', title: 'Recount shelf A', project_id: 'p-godown', ass: ['u-asha'], by: 'u-asha', status: 'done' }),
]; }
function mockState() { return { tasks: seedTasks(), projects: PROJECTS.slice(), comments: {}, activity: {}, seq: 100, log: [] }; }

function handle(S, method, url, body) {
  const u = new URL(url, 'http://x'), p = u.pathname.replace(/^\/api\//, ''), q = u.searchParams;
  const jsonOK = (o) => [200, o];
  const err = (code, msg, st = 400) => [st, { error: { code, message: msg || code } }];
  const find = id => S.tasks.find(t => t.id === id);
  S.log.push(method + ' ' + p + (method === 'POST' ? ' ' + body : ''));
  if (p === 'chat/people') return jsonOK({ people: PEOPLE.filter(x => x.id !== ME) });
  if (p === 'tasks/people') return jsonOK({ people: PEOPLE }); // R81: Tasks has its own list, with me in it
  if (p === 'tasks/comment-del' && method === 'POST') { const b = JSON.parse(body), t = find(b.id); if (!t) return err('not_found', 'missing', 404); S.comments[t.id] = (S.comments[t.id] || []).filter(c => String(c.id) !== String(b.comment_id)); t.comment_count = S.comments[t.id].length; return jsonOK({ ok: true, task: t }); }
  if (p === 'tasks/projects') return jsonOK({ projects: S.projects });
  if (p === 'tasks/project' && method === 'POST') { const b = JSON.parse(body); const pr = { id: 'p-' + (++S.seq), name: b.name }; S.projects.push(pr); return jsonOK({ project: pr }); }
  if (p === 'tasks/list') {
    const v = q.get('view') || 'all', pj = q.get('project') || '';
    let L = S.tasks.filter(t => !pj || t.project_id === pj);
    if (v === 'mine') L = L.filter(t => t.assignees.some(a => a.uid === ME));
    if (v === 'given') L = L.filter(t => t.by_uid === ME);
    if (v === 'overdue') L = L.filter(t => t.due && t.due < TODAY && t.status !== 'done');
    if (v === 'done') L = L.filter(t => t.status === 'done');
    return jsonOK({ tasks: L });
  }
  if (p === 'tasks/get') { const t = find(q.get('id')); if (!t) return err('not_found', 'This task is not there any more.', 404);
    return jsonOK({ task: t, comments: S.comments[t.id] || [], activity: S.activity[t.id] || [{ uid: ME, name: 'Asha Demo', what: 'created the task', at: '2026-01-01T09:00:00Z' }] }); }
  if (p === 'tasks/create' && method === 'POST') { const b = JSON.parse(body); const t = mkTask({ id: 'n' + (++S.seq), title: b.title, due: b.due, due_time: b.due_time, priority: b.priority, status: b.status, project_id: b.project_id,
    ass: b.assignees, by: ME, items: (b.items || []).map((x, i) => ({ id: 'ni' + i, text: x, done: false })), desc: b.description, source: b.source }); t.repeat = b.repeat; S.tasks.push(t); return jsonOK({ task: t }); }
  if (p === 'tasks/update' && method === 'POST') { const b = JSON.parse(body), t = find(b.id); if (!t) return err('not_found', 'missing', 404);
    for (const k of ['title', 'due', 'due_time', 'priority', 'description', 'repeat']) if (k in b) t[k] = b[k];
    if ('project_id' in b) { t.project_id = b.project_id; t.project_name = (S.projects.find(x => x.id === b.project_id) || {}).name || ''; }
    if ('assignees' in b) { t.assignees = b.assignees.map(u => ({ uid: u, name: PEOPLE.find(x => x.id === u).name })); }
    return jsonOK({ task: t }); }
  if (p === 'tasks/status' && method === 'POST') { const b = JSON.parse(body), t = find(b.id); if (!t) return err('not_found', 'missing', 404); t.status = b.status; return jsonOK({ task: t }); }
  if (p === 'tasks/comment' && method === 'POST') { const b = JSON.parse(body), t = find(b.id); if (!t) return err('not_found', 'missing', 404);
    const c = { id: 'c' + (++S.seq), uid: ME, name: 'Asha Demo', text: b.text, at: '2026-01-02T10:00:00Z' }; (S.comments[t.id] = S.comments[t.id] || []).push(c); t.comment_count++; return jsonOK({ comment: c }); }
  if (p === 'tasks/item' && method === 'POST') { const b = JSON.parse(body), t = find(b.id); if (!t) return err('not_found', 'missing', 404);
    if (b.text) t.items.push({ id: 'ni' + (++S.seq), text: b.text, done: false });
    if (b.item_id) { const it = t.items.find(i => i.id === b.item_id); if (b.remove) t.items = t.items.filter(i => i.id !== b.item_id); else if (it && 'done' in b) it.done = !!b.done; }
    t.items_total = t.items.length; t.done_count = t.items.filter(i => i.done).length; return jsonOK({ task: t }); }
  if (p === 'tasks/delete' && method === 'POST') { const b = JSON.parse(body); S.tasks = S.tasks.filter(t => t.id !== b.id); return jsonOK({ ok: true }); }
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
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: width <= 700, hasTouch: width <= 700, deviceScaleFactor: opts.dsf || 1 });
  const page = await ctx.newPage(); const S = mockState(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.route('**/api/**', async (route) => {
    const r = route.request(); const [st, out] = handle(S, r.method(), r.url(), r.postData());
    await route.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(out) });
  });
  await page.goto(base + '/' + (opts.hash || '#tasks'), { waitUntil: 'load' });
  await page.evaluate(() => { document.body.classList.remove('boot', 'gated'); document.getElementById('cfWall')?.remove(); window.TC = window.TC || {}; TC.me = 'u-asha'; }); // no sign-in server here: the test starts signed in
  await page.evaluate(() => { dispatchEvent(new Event('hashchange')); }); // what the app does after its first data: draw the route
  await page.waitForFunction(() => document.querySelector('#tkBody') && !document.querySelector('#tkBody').textContent.includes('Loading tasks'), null, { timeout: 8000 }).catch(() => {});
  return { page, S, errors, close: () => ctx.close() };
}
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });
const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const cnt = (page, sel) => page.locator(sel).count();

/* 1. entry points */
{ const { page, errors, close } = await open(1366, 820, { hash: '#dashboard' });
  await page.locator('#topRow a[data-t=tasks]').click();
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => location.hash === '#tasks'), 'top tab Tasks sets #tasks');
  ok(await page.locator('#v-tasks').isVisible(), 'top tab opens the Tasks view');
  const tabs = await page.locator('#topRow a').allInnerTexts();
  eq(tabs.indexOf('Tasks'), tabs.indexOf('Chat') + 1, 'Tasks tab sits right after Chat');
  ok(errors.length === 0, 'desktop: no JS errors ' + errors.join(' | '));
  await close(); }
{ const { page, errors, close } = await open(390, 800, { hash: '#dashboard' });
  await page.evaluate(() => document.getElementById('bnMore').click()); await page.waitForTimeout(200);
  const menu = await page.locator('#mnGrid button[data-mt=tasks]').count();
  eq(menu, 1, 'phone: Tasks is in the More menu (bottom bar full)');
  await page.locator('#mnGrid button[data-mt=tasks]').click(); await page.waitForTimeout(300);
  ok(await page.evaluate(() => location.hash === '#tasks'), 'phone: More → Tasks opens the view');
  ok(errors.length === 0, 'phone entry: no JS errors ' + errors.join(' | '));
  await close(); }

/* 2. layout fits at 390, 360, 820, 1366 with no sideways scroll; board columns */
for (const w of [390, 360, 820, 1366]) {
  const { page, errors, close } = await open(w, w <= 700 ? 800 : 800);
  ok(await noSideScroll(page), `no sideways scroll at ${w}`);
  eq(await page.locator('#tkBody .tk-col h3 span').allInnerTexts(), ['To do', 'In progress', 'Waiting', 'Done'], `board columns at ${w}`);
  if (w === 1366) {
    eq(await cnt(page, '#tkRail .tk-it'), 7, 'rail: 4 views + all projects + 2 projects');
    ok(await page.locator('#tkRail').isVisible(), 'desktop rail visible');
    await shot(page, 'tasks-desktop-1366-board');
  } else {
    ok(!(await page.locator('#tkRail').isVisible()), `rail hidden at ${w}`);
    ok(await page.locator('#tkProjSel').isVisible(), `project select shown at ${w}`);
    await shot(page, 'tasks-phone-' + w + '-board');
  }
  if (w === 390) {
    const small = await page.evaluate(() => [...document.querySelectorAll('#v-tasks button, #v-tasks input, #v-tasks select')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && (r.height < 44 || r.width < 44) && !e.closest('.chip') ? true : false; }).map(e => (e.id || e.className || e.tagName) + ':' + Math.round(e.getBoundingClientRect().height)));
    eq(small.filter(x => !/^(tkQ|tkProjSel)/.test(x)).slice(0, 5), [], 'phone: every control at least 44 px (first few misses)');
    await page.evaluate(() => document.querySelector('#tkNew').click()); await page.waitForTimeout(200);
    await shot(page, 'tasks-phone-390-new');
    await page.evaluate(() => document.querySelector('#tkNewDlg').close());
  }
  if (w === 360) { await page.locator('.tk-card[data-id=t3]').click(); await page.waitForTimeout(300); await shot(page, 'tasks-phone-360-detail'); }
  ok(errors.length === 0, `no JS errors at ${w} ${errors.join(' | ')}`);
  await close();
}
/* 3. filter counts (desktop) */
{ const { page, S, errors, close } = await open(1366);
  const chips = await page.locator('#tkChips .chip').allInnerTexts();
  eq(chips.map(s => s.replace(/\s+/g, '')), ['All6', 'Mine3', 'Givenbyme4', 'Overdue2', 'Waiting1', 'Done2'], 'filter chip counts: All, Mine and Given by me leave out done; only Done counts them (R110, CT125)');
  await page.locator('#tkChips .chip[data-ch=done]').click(); await page.waitForTimeout(300);
  eq(await page.locator('#tkBody .tk-card').count(), 2, 'Done chip lists the two done tasks (board, Done column)');
  await page.locator('#tkChips .chip[data-ch=waiting]').click(); await page.waitForTimeout(300);
  eq(await page.locator('#tkBody .tk-card').count(), 1, 'Waiting chip shows the waiting task');
  await page.locator('#tkChips .chip[data-ch=all]').click(); await page.waitForTimeout(300);
  await page.locator('#tkSeg button[data-vw=list]').click();
  eq(await page.locator('.tk-row').count(), 8, 'list view shows all 8');
  await page.locator('#tkSeg button[data-vw=board]').click();
  ok(errors.length === 0, 'filters: no JS errors ' + errors.join(' | '));
  await close(); }

/* 4. the rail counts and an unsafe title */
{ const { page, errors, close } = await open(1366);
  ok((await page.locator('.tk-card[data-id=t7] .tk-t').innerHTML()).includes('&lt;img'), 'title is escaped (no HTML from user text)');
  eq(await page.locator('#tkBody img').count(), 0, 'no image element from a task title');
  await close(); }

/* 5. create through the form */
{ const { page, S, errors, close } = await open(1366);
  await page.locator('#tkNew').click();
  await page.locator('#tkNT').fill('Count rack 9 and send the sheet');
  await page.locator('#tkND').fill(addD(2));
  await page.locator('#tkNPri button[data-npr=high]').click();
  await page.locator('#tkNIt').fill('Count the top shelf'); await page.locator('#tkNAddI').click();
  await page.locator('#tkNAddP').click(); await page.waitForTimeout(200);
  await page.locator('#tkPplList label').nth(1).locator('input').check();
  await page.locator('#tkPplOk').click(); await page.waitForTimeout(150);
  await page.locator('#tkNSave').click(); await page.waitForTimeout(500);
  const created = S.tasks.find(t => t.title === 'Count rack 9 and send the sheet');
  ok(!!created, 'create sent to the server');
  ok(created && created.priority === 'high' && created.due === addD(2), 'create body has priority and date');
  ok(created && created.assignees.some(a => a.uid === 'u-bala'), 'create body has the assignee chosen in the sheet');
  ok(created && created.items.length === 1, 'create body has the checklist item');
  ok(await page.locator('#tkBody .tk-card[data-id="' + (created && created.id) + '"]').count() === 1, 'new card on the board');
  ok(errors.length === 0, 'create: no JS errors ' + errors.join(' | '));
  await close(); }
{ const { page, S, close } = await open(1366);
  await page.locator('#tkNew').click(); await page.locator('#tkNSave').click(); await page.waitForTimeout(150);
  ok(!S.tasks.some(t => t.title === ''), 'empty title is not sent');
  eq(await page.locator('#tkNErr').innerText(), 'Enter a title for the task.', 'empty title message');
  await close(); }

/* 6. status change, checklist tick, comment, add people */
{ const { page, S, errors, close } = await open(1366);
  await page.locator('.tk-card[data-id=t3]').click(); await page.waitForTimeout(300);
  ok(await page.locator('#tkDet').isVisible(), 'detail panel opens');
  await page.locator('#tkDet button[data-st=done]').click(); await page.waitForTimeout(400);
  eq(S.tasks.find(t => t.id === 't3').status, 'done', 'status change sent');
  await page.locator('#tkDet input[data-it=i2]').check(); await page.waitForTimeout(400);
  eq(S.tasks.find(t => t.id === 't3').items.find(i => i.id === 'i2').done, true, 'checklist tick sent');
  await page.locator('#tkCmT').fill('Sheet sent to the shop'); await page.locator('#tkCmS').click(); await page.waitForTimeout(400);
  eq((S.comments.t3 || []).map(c => c.text), ['Sheet sent to the shop'], 'comment sent');
  ok((await page.locator('#tkDet .tk-c').innerText()).includes('Sheet sent to the shop'), 'comment shows in the thread');
  await page.locator('#tkAddP').click(); await page.waitForTimeout(200);
  eq(await page.locator('#tkPplList .tk-pr').count(), 3, 'add people sheet lists the three people');
  const rows = await page.locator('#tkPplList .tk-pr').evaluateAll(els => els.map(e => e.getBoundingClientRect().height));
  ok(rows.every(h => h >= 44), 'people rows are 44 px');
  await page.locator('#tkPplList .tk-pr').nth(2).locator('input').check();
  await page.locator('#tkPplOk').click(); await page.waitForTimeout(400);
  ok(S.tasks.find(t => t.id === 't3').assignees.some(a => a.uid === 'u-chitra'), 'add people sent the new assignee');
  await shot(page, 'tasks-desktop-1366-detail');
  ok(errors.length === 0, 'detail: no JS errors ' + errors.join(' | '));
  await close(); }

/* 7. calendar: a dot per day with tasks; tap a day to list them */
{ const { page, errors, close } = await open(1366);
  await page.locator('#tkSeg button[data-vw=cal]').click(); await page.waitForTimeout(200);
  const dayCell = page.locator('.tk-day[data-cal="' + TODAY + '"]');
  ok(await dayCell.locator('.tk-dots i').count() >= 1, 'today has a dot (Photo shoot for kurtas due today)');
  eq(await page.locator('.tk-day[data-cal="' + addD(-7) + '"] .tk-dots i').count(), 0, 'empty day has no dot');
  await dayCell.click(); await page.waitForTimeout(150);
  ok((await page.locator('.tk-dayl').innerText()).includes('Photo shoot for kurtas'), 'tapping the day lists its tasks');
  await shot(page, 'tasks-desktop-1366-calendar');
  ok(errors.length === 0, 'calendar: no JS errors ' + errors.join(' | '));
  await close(); }

/* 8. phone detail is full-screen with Back; delete is creator-only and needs two taps */
{ const { page, S, errors, close } = await open(390, 800);
  await page.locator('.tk-card[data-id=t1]').click(); await page.waitForTimeout(300);
  const r = await page.locator('#tkDet').boundingBox();
  ok(r && r.width >= 385 && r.height >= 700, 'phone detail covers the screen');
  ok(await page.locator('#tkDel').count() === 1, 'delete shown: t1 was made by me');
  await page.evaluate(() => { admin = false; }); await page.locator('#tkBack').click(); await page.locator('.tk-card[data-id=t1]').click(); await page.waitForTimeout(200);
  ok(await page.locator('#tkDel').count() === 1, 'creator sees delete');
  await page.locator('#tkBack').click(); await page.waitForTimeout(150);
  ok(!(await page.locator('#tkDet').isVisible()), 'Back closes the detail');
  await page.locator('.tk-card[data-id=t7]').click(); await page.waitForTimeout(300);
  ok(await page.locator('#tkDel').count() === 0, 'delete hidden: made by Chitra Demo, not me (not admin)');
  await page.locator('#tkBack').click(); await page.waitForTimeout(150);
  await page.locator('.tk-card[data-id=t8]').click(); await page.waitForTimeout(300);
  await page.locator('#tkDel').click();
  ok(S.tasks.some(t => t.id === 't8'), 'first tap does not delete');
  await page.locator('#tkDel').click(); await page.waitForTimeout(400);
  ok(!S.tasks.some(t => t.id === 't8'), 'second tap deletes the task');
  ok(errors.length === 0, 'phone detail: no JS errors ' + errors.join(' | '));
  await close(); }

/* 9. a missing task says so */
{ const { page, S, errors, close } = await open(1366);
  await page.locator('.tk-card[data-id=t2]').click(); await page.waitForTimeout(300);
  S.tasks = S.tasks.filter(t => t.id !== 't2');
  await page.locator('#tkCmT').fill('x'); await page.evaluate(() => {});
  await page.evaluate(() => { document.getElementById('tkCmT').value = 'hello'; });
  await page.locator('#tkCmS').click(); await page.waitForTimeout(500);
  ok((await page.locator('#toast').innerText()).includes('This task is not there any more'), 'missing task message shown');
  ok(errors.length === 0, 'missing: no JS errors ' + errors.join(' | '));
  await close(); }

/* 10. dark theme and Hindi label */
{ const { page, errors, close } = await open(1366);
  const lightBg = await page.locator('.tk-card').first().evaluate(e => getComputedStyle(e).backgroundColor);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.waitForTimeout(200);
  const darkBg = await page.locator('.tk-card').first().evaluate(e => getComputedStyle(e).backgroundColor);
  ok(lightBg !== darkBg, 'dark theme changes card colours');
  ok(await noSideScroll(page), 'dark: no sideways scroll');
  await shot(page, 'tasks-desktop-1366-dark');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.evaluate(() => { const s = document.getElementById('lang'); s.value = 'hi'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(400);
  const tabTxt = await page.locator('#topRow a[data-t=tasks]').innerText();
  ok(tabTxt.trim() !== 'Tasks' && /[^\x00-\x7F]/.test(tabTxt), 'Hindi: Tasks tab label is translated: ' + tabTxt.trim());
  const newTxt = await page.locator('#tkNew').innerText();
  ok(/[^\x00-\x7F]/.test(newTxt), 'Hindi: New task button is translated');
  await page.evaluate(() => { const s = document.getElementById('lang'); s.value = 'en'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(200);
  eq((await page.locator('#topRow a[data-t=tasks]').innerText()).trim(), 'Tasks', 'English label comes back');
  ok(errors.length === 0, 'theme/language: no JS errors ' + errors.join(' | '));
  await close(); }

/* 11. New task dialog and add-people sheet: one close control, no stray red marker, sheet inside the viewport, no sideways scroll */
const FIX_SHOTS = '/home/user/chat-ui/tasks-build/fix';
fs.mkdirSync(FIX_SHOTS, { recursive: true });
for (const w of [1366, 1919]) {
  const { page, errors, close } = await open(w, 900);
  await page.locator('#tkNew').click(); await page.waitForTimeout(200);
  const closes = await page.evaluate(() => [...document.querySelectorAll('#tkNewDlg button')].filter(b => /^(close|✕)$/i.test(b.getAttribute('aria-label') || b.textContent.trim()) && !b.closest('.tk-items') && !b.closest('#tkNAss')).length);
  eq(closes, 1, `New task dialog has exactly one close control at ${w}`);
  const marks = await page.evaluate(() => [...document.querySelectorAll('#tkNewDlg *')].filter(e => {
    const cs = getComputedStyle(e), pa = getComputedStyle(e, '::after'), pb = getComputedStyle(e, '::before');
    const bad = c => c && c !== 'none' && c !== 'normal';
    return bad(pa.content) || bad(pb.content) || /\b(req|required|dot|star|marker)\b/i.test(String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className)); }).map(e => e.tagName + '.' + e.className));
  eq(marks, [], `no stray marker or red dot in the New task form at ${w}`);
  ok(await noSideScroll(page), `New task dialog: no sideways scroll at ${w}`);
  await page.locator('#tkNAddP').click(); await page.waitForTimeout(250);
  const sheet = await page.evaluate(() => { const r = document.getElementById('tkPplDlg').getBoundingClientRect(); const d = document.getElementById('tkPplOk').getBoundingClientRect(); const c = document.getElementById('tkPplCancel').getBoundingClientRect();
    const inside = q => q.left >= 0 && q.top >= 0 && q.right <= innerWidth && q.bottom <= innerHeight; const row = document.querySelector('#tkPplList .tk-pr').getBoundingClientRect();
    return { sheetIn: inside(r), doneIn: inside(d) && d.width > 0, cancelIn: inside(c), rowIn: inside(row), title: document.querySelector('#tkPplDlg h2').getBoundingClientRect().left - r.left }; });
  ok(sheet.sheetIn, `add-people sheet fully inside the viewport at ${w}`);
  ok(sheet.doneIn && sheet.cancelIn && sheet.rowIn, `add-people Done, Cancel and first row visible at ${w}`);
  ok(sheet.title >= 8, `add-people title has padding at ${w} (offset ${sheet.title})`);
  ok(await noSideScroll(page), `add-people sheet: no sideways scroll at ${w}`);
  await page.screenshot({ path: path.join(FIX_SHOTS, `tasks-new-sheet-${w}.png`) });
  ok(errors.length === 0, `new task and sheet: no JS errors at ${w} ${errors.join(' | ')}`);
  await close(); }
for (const w of [390, 360, 820, 1366, 1919]) {
  const { page, close } = await open(w, 800);
  await page.locator('#tkNew').click(); await page.waitForTimeout(150);
  ok(await noSideScroll(page), `no sideways scroll with New task open at ${w}`);
  await page.evaluate(() => document.getElementById('tkNewDlg').close());
  await close(); }

/* 12. Tasks toolbar, Variant B (desktop): title, filter strip, search, view switch and New task on ONE line */
const LIVE = process.env.LIVE_SHOTS || path.join(SHOTS, 'live');
fs.mkdirSync(LIVE, { recursive: true });
const topOf = (page, sel) => page.locator(sel).first().evaluate(e => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
{ const { page, errors, close } = await open(1440, 900);
  const tops = await Promise.all(['.tk-h', '#tkChips', '.tk-search', '#tkSeg', '#tkNew'].map(sel => topOf(page, sel)));
  ok(Math.max(...tops) - Math.min(...tops) <= 3, 'toolbar at 1440: title, filters, search, view switch and New task on one line (centres ' + tops.join(',') + ')');
  const wraps = await page.evaluate(() => { const c = document.getElementById('tkChips'); const ys = new Set([...c.querySelectorAll('.chip')].map(b => Math.round(b.getBoundingClientRect().top))); return ys.size; });
  eq(wraps, 1, 'filter pills do not wrap at 1440');
  ok(await page.evaluate(() => document.getElementById('tkChips').scrollWidth <= document.getElementById('tkChips').clientWidth + 1), 'filter pills all fit at 1440 (no sideways scroll in the strip)');
  const sw = await page.locator('.tk-search').evaluate(e => Math.round(e.getBoundingClientRect().width));
  ok(sw >= 240 && sw <= 270, 'search is about 260 px at 1440 (got ' + sw + ')');
  ok(await page.locator('.tk-h').isVisible(), 'the word Tasks shows at 1440');
  ok(await page.evaluate(() => document.getElementById('tkNew').getBoundingClientRect().width > 100), 'New task is the full button at 1440');
  for (const k of ['all', 'mine', 'given', 'overdue', 'waiting', 'done']) {
    await page.locator('#tkChips .chip[data-ch=' + k + ']').click(); await page.waitForTimeout(150);
    eq(await page.locator('#tkChips .chip.on').getAttribute('data-ch'), k, 'pill ' + k + ' is the selected one after a click');
  }
  await page.locator('#tkChips .chip[data-ch=mine]').click(); await page.waitForTimeout(300);
  eq(await page.locator('#tkBody .tk-card').count(), 3, 'Mine pill filters the board (Asha Demo has 3 open tasks; done ones are left out, R110)');
  await page.locator('#tkChips .chip[data-ch=all]').click(); await page.waitForTimeout(200);
  await page.locator('#tkSeg button[data-vw=list]').click(); await page.waitForTimeout(100);
  ok(await page.locator('#tkBody .tk-rows').count() === 1, 'view switch: List shows the list');
  await page.locator('#tkSeg button[data-vw=cal]').click(); await page.waitForTimeout(100);
  ok(await page.locator('#tkBody .tk-cal').count() === 1, 'view switch: Calendar shows the calendar');
  await page.locator('#tkSeg button[data-vw=board]').click(); await page.waitForTimeout(100);
  ok(await page.locator('#tkBody .tk-board').count() === 1, 'view switch: Board shows the board');
  ok(errors.length === 0, 'desktop toolbar: no JS errors ' + errors.join(' | '));
  await page.screenshot({ path: path.join(LIVE, 'desktop-1440.png') });
  await close(); }
/* the long-title side fix: a long title wraps inside its card */
{ const { page, S, errors, close } = await open(1440, 900);
  S.tasks.push(mkTask({ id: 'long1', title: 'A long made-up task title that goes on for a while so that it must wrap onto several lines inside the card on the board', project_id: 'p-godown', ass: ['u-asha'], by: 'u-asha' }));
  await page.evaluate(() => tkLoad(true)); await page.waitForTimeout(300);
  const c = await page.locator('.tk-card[data-id=long1]').evaluate(card => { const t = card.querySelector('.tk-t'), a = card.getBoundingClientRect(), b = t.getBoundingClientRect();
    return { ws: getComputedStyle(card).whiteSpace, inside: b.right <= a.right + 1 && b.left >= a.left - 1, lines: Math.round(b.height / parseFloat(getComputedStyle(t).lineHeight || 20)) }; });
  eq(c.ws, 'normal', 'task card allows wrapping (white-space normal)');
  ok(c.inside, 'long title stays inside its card');
  ok(c.lines >= 2, 'long title wraps onto more than one line (' + c.lines + ')');
  await page.locator('.tk-card[data-id=long1]').scrollIntoViewIfNeeded();
  await page.locator('.tk').screenshot({ path: path.join(LIVE, 'desktop-1440-long-title.png') }).catch(() => {});
  ok(errors.length === 0, 'long title: no JS errors ' + errors.join(' | '));
  await close(); }
/* the one-line bar narrows: at 1280 the word Tasks leaves the line; at 1024 the rail is hidden and nothing wraps */
for (const w of [1890, 1280, 1024]) {
  const { page, errors, close } = await open(w, 900);
  const tops = await page.evaluate(() => { const ys = ['#tkChips', '.tk-search', '#tkSeg', '#tkNew'].map(s => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }); return ys; });
  ok(Math.max(...tops) - Math.min(...tops) <= 3, `toolbar is one line at ${w} (centres ${tops.join(',')})`);
  ok(await noSideScroll(page), `no sideways scroll at ${w}`);
  await page.screenshot({ path: path.join(LIVE, `desktop-${w}.png`) });
  if (w === 1280) ok(!(await page.locator('.tk-h').isVisible()), 'at 1280 the word Tasks leaves the line');
  ok(errors.length === 0, `toolbar ${w}: no JS errors ` + errors.join(' | '));
  await close(); }
/* narrow Tasks area (under 860 px): search is an icon that opens over the line, New task is a + */
{ const { page, errors, close } = await open(820, 900);
  const sw = await page.locator('.tk-search').evaluate(e => Math.round(e.getBoundingClientRect().width));
  ok(sw <= 40, 'narrow: search is an icon (width ' + sw + ')');
  await page.locator('.tk-search').click(); await page.waitForTimeout(150);
  const open1 = await page.locator('.tk-search').evaluate(e => Math.round(e.getBoundingClientRect().width));
  ok(open1 > 200, 'narrow: search opens over the line when pressed (width ' + open1 + ')');
  await page.keyboard.press('Escape'); await page.locator('#tkQ').blur();
  ok(await noSideScroll(page), 'narrow: no sideways scroll');
  await page.screenshot({ path: path.join(LIVE, 'desktop-820-narrow.png') });
  ok(errors.length === 0, 'narrow toolbar: no JS errors ' + errors.join(' | '));
  await close(); }

/* 13. phone P1 (390 px): title and search/view icons on line 1, filters in one scrolling line with the project chip, round + for New task */
{ const { page, S, errors, close } = await open(390, 800);
  ok(await page.locator('.tk-h').isVisible(), 'phone: the title Tasks shows');
  ok(!(await page.locator('#tkQ').isVisible()), 'phone: search field hidden until the icon is pressed');
  await page.locator('#tkSBtn').click(); await page.waitForTimeout(150);
  ok(await page.locator('#tkQ').isVisible(), 'phone: search opens with a full-width field');
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id === 'tkQ'), 'phone: search field has focus');
  await page.locator('#tkQ').fill('ledger'); await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(LIVE, 'phone-390-search.png') });
  await page.locator('#tkSBack').click(); await page.waitForTimeout(150);
  ok(!(await page.locator('#tkQ').isVisible()), 'phone: Back closes the search');
  eq(await page.locator('#tkQ').inputValue(), '', 'phone: Back clears the search text');
  await page.locator('#tkVBtn').click(); await page.waitForTimeout(150);
  ok(await page.locator('#tkSeg').isVisible(), 'phone: view button opens the Board / List / Calendar menu');
  await page.screenshot({ path: path.join(LIVE, 'phone-390-view-menu.png') });
  await page.locator('#tkSeg button[data-vw=list]').click(); await page.waitForTimeout(150);
  ok(!(await page.locator('#tkSeg').isVisible()), 'phone: picking a view closes the menu');
  ok(await page.locator('#tkBody .tk-rows').count() === 1, 'phone: the view menu switches to List');
  await page.locator('#tkVBtn').click(); await page.locator('#tkSeg button[data-vw=board]').click(); await page.waitForTimeout(150);
  ok(await page.locator('#tkBody .tk-board').count() === 1, 'phone: switching back to Board works');
  const sc = await page.locator('#tkChips').evaluate(e => ({ scroll: e.scrollWidth > e.clientWidth + 1, top: Math.round(e.getBoundingClientRect().top), h: Math.round(e.getBoundingClientRect().height) }));
  ok(sc.scroll, 'phone: the six filters scroll sideways');
  const ids = await page.locator('#tkChips .chip').evaluateAll(els => new Set(els.map(e => Math.round(e.getBoundingClientRect().top))).size);
  eq(ids, 1, 'phone: filters stay in one line');
  await page.locator('#tkChips .chip[data-ch=done]').click(); await page.waitForTimeout(250);
  eq(await page.locator('#tkChips .chip.on').getAttribute('data-ch'), 'done', 'phone: a filter pill can be picked');
  eq(await page.locator('#tkBody .tk-card').count(), 2, 'phone: the Done pill filters the board');
  await page.locator('#tkChips .chip[data-ch=all]').click(); await page.waitForTimeout(200);
  const sizes = await page.evaluate(() => ['#tkSBtn', '#tkVBtn', '#tkNew', '#tkProjSel', '#tkChips .chip'].map(s => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return [s, Math.round(r.width), Math.round(r.height)]; }));
  ok(sizes.every(([, w, h]) => w >= 44 && h >= 44), 'phone: icon buttons, pills, project chip and + are 44 px or larger ' + JSON.stringify(sizes));
  const fab = await page.locator('#tkNew').evaluate(e => { const r = e.getBoundingClientRect(); return { right: innerWidth - r.right, bottomGap: innerHeight - r.bottom, w: r.width }; });
  ok(fab.w >= 52 && fab.right >= 8 && fab.right <= 24, 'phone: New task is a round + at the right (' + JSON.stringify(fab) + ')');
  await page.locator('#tkNew').click(); await page.waitForTimeout(150);
  ok(await page.locator('#tkNewDlg').evaluate(d => d.open), 'phone: + opens the New task form');
  await page.locator('#tkNT').fill('Phone made task'); await page.locator('#tkNSave').click(); await page.waitForTimeout(500);
  ok(S.tasks.some(t => t.title === 'Phone made task'), 'phone: + creates a task');
  await page.screenshot({ path: path.join(LIVE, 'phone-390.png') });
  await page.evaluate(() => { canWrite = false; tkDraw(); }); await page.waitForTimeout(100);
  ok(!(await page.locator('#tkNew').isVisible()), 'phone: a viewer sees no +');
  ok(await noSideScroll(page), 'phone toolbar: no sideways scroll');
  ok(errors.length === 0, 'phone P1: no JS errors ' + errors.join(' | '));
  await close(); }

/* 10. the pending list of 25 Dec 2026: comment box, comment delete, board columns, my own name in the people list, what an assignee and a viewer can do */
{ const { page, S, errors, close } = await open(1366);
  await page.locator('.tk-card[data-id=t3]').click(); await page.waitForTimeout(300);
  eq(await page.locator('#tkCmT').evaluate(e => e.tagName), 'TEXTAREA', 'CT100: the comment box takes more than one line');
  await page.locator('#tkCmT').fill('Line one'); await page.locator('#tkCmT').press('Shift+Enter'); await page.locator('#tkCmT').type('Line two');
  eq((S.comments.t3 || []).length, 0, 'CT100: Shift+Enter does not send');
  await page.locator('#tkCmT').press('Enter'); await page.waitForTimeout(500);
  eq((S.comments.t3 || []).map(c => c.text), ['Line one\nLine two'], 'CT100: Enter sends both lines');
  eq(await page.locator('#tkCmT').inputValue(), '', 'CT71: the box is empty after the comment is saved (a second press cannot send it again)');
  await page.locator('#tkCmS').click(); await page.waitForTimeout(300); eq((S.comments.t3 || []).length, 1, 'CT71: nothing is sent twice');
  await page.locator('#tkNewItem').fill('Label the bins'); await page.locator('#tkAddI').click(); await page.waitForTimeout(500);
  eq(await page.locator('#tkNewItem').inputValue(), '', 'CT71: the new item box is empty after the item is saved');
  eq(S.tasks.find(t => t.id === 't3').items.filter(i => i.text === 'Label the bins').length, 1);
  eq(await page.locator('#tkDet .tk-c [data-rmc]').count(), 1, 'CT45: my own comment has Delete');
  await page.locator('#tkDet .tk-c [data-rmc]').click(); eq((S.comments.t3 || []).length, 1, 'CT45: the first tap only arms it');
  await page.locator('#tkDet .tk-c [data-rmc]').click(); await page.waitForTimeout(500); eq((S.comments.t3 || []).length, 0, 'CT45: the second tap deletes the comment');
  ok(await page.locator('#tkDD').getAttribute('max') === '2099-12-31' && await page.locator('#tkDD').getAttribute('min') === '2020-01-01', 'CT21: the due date field has its range');
  await page.locator('#tkClose').click();
  // board columns by chip
  const cols = async () => page.locator('#tkBody .tk-col h3 span').allInnerTexts();
  eq((await cols()).length, 4, 'CT54: All shows the four columns');
  await page.locator('#tkChips [data-ch=done]').click(); await page.waitForTimeout(400); eq(await cols(), ['Done'], 'CT54: the Done chip shows the Done column only');
  await page.locator('#tkChips [data-ch=mine]').click(); await page.waitForTimeout(400); ok(!(await cols()).includes('Done') && (await cols()).length === 3, 'CT54: Mine has no Done column');
  await page.locator('#tkChips [data-ch=all]').click(); await page.waitForTimeout(400);
  // the people list
  await page.locator('#tkNew').click(); await page.waitForTimeout(200); await page.locator('#tkNAddP').click(); await page.waitForTimeout(300);
  ok((await page.locator('#tkPplList .tk-pr').first().innerText()).includes('Asha Demo'), 'R81: my own name is in the people list, first');
  ok(S.log.some(l => l === 'GET tasks/people') && !S.log.some(l => l === 'GET chat/people'), 'R81: read from tasks/people');
  await page.locator('#tkPplCancel').click(); await page.locator('#tkNCancel').click();
  // a task made by someone else, with no project: what I may change, and the line under the title
  await page.evaluate(() => { admin = false; }); S.tasks.find(t => t.id === 't7').project_id = ''; S.tasks.find(t => t.id === 't7').project_name = '';
  await page.locator('.tk-card[data-id=t7]').click(); await page.waitForTimeout(400);
  const sub = (await page.locator('#tkDet > p.muted').first().innerText()).trim(); ok(/^by /.test(sub) && !sub.startsWith('·'), 'CT140: no stray dot before "by" when there is no project: ' + sub);
  ok(await page.locator('#tkDD').isDisabled() && await page.locator('#tkDP').isDisabled() && (await page.locator('#tkAddP').count()) === 0, 'R114: a person who did not make the task cannot change its date, project or people');
  ok(await page.locator('#tkDet button[data-st=done]').isEnabled() && (await page.locator('#tkCmT').count()) === 1, 'R114: but can change the status and comment');
  await page.evaluate(() => { canWrite = false; TK.shown = ''; tkDraw(); }); await page.waitForTimeout(200);
  ok(await page.locator('#tkDet button[data-st=done]').isDisabled() && (await page.locator('#tkCmT').count()) === 0 && (await page.locator('#tkNewItem').count()) === 0, 'R114: a viewer reads only');
  ok(errors.length === 0, 'pending list: no JS errors ' + errors.join(' | '));
  await close(); }

/* 14. the fixes of the finder round (F07/F09/F10 client): offline message and retry, one request id per save, time kept for its own task,
   the rail counts, the bell, the server clock for overdue, unsaved text over a 60 s redraw, a time without a date */
{ const { page, S, errors, close } = await open(1366);
  // F10-002: an offline save says it was not saved and keeps the form open with the typed text
  const rids = []; page.on('request', r => { if (/\/api\/tasks\/create$/.test(r.url()) && r.method() === 'POST') { try { rids.push(JSON.parse(r.postData()).rid); } catch (e) { rids.push(null); } } });
  await page.route('**/api/tasks/create', r => r.abort());
  await page.locator('#tkNew').click(); await page.waitForTimeout(150);
  await page.locator('#tkNT').fill('Offline made task'); await page.locator('#tkNSave').click(); await page.waitForTimeout(600);
  ok(/Not saved: no connection/.test(await page.locator('#tkNErr').innerText()), 'F10-002: the offline save says it is not saved: ' + await page.locator('#tkNErr').innerText());
  ok(await page.locator('#tkNewDlg').evaluate(d => d.open) && (await page.locator('#tkNT').inputValue()) === 'Offline made task', 'F10-002: the form stays open with the typed title');
  // F10-003: the retry sends the same request id, and it is saved once
  await page.unroute('**/api/tasks/create'); await page.locator('#tkNSave').click(); await page.waitForTimeout(600);
  ok(rids.length >= 2 && rids[0] && rids.every(x => x === rids[0]), 'F10-003: the retry carries the same request id: ' + JSON.stringify(rids));
  eq(S.tasks.filter(t => t.title === 'Offline made task').length, 1, 'F10-003: the task is saved once');
  // F07-008: a time without a date: the date field is the one to fix, nothing is sent
  await page.locator('#tkNew').click(); await page.waitForTimeout(150);
  await page.locator('#tkNT').fill('Timed no date'); await page.locator('#tkNTm').fill('09:00'); const before = S.log.filter(l => l.startsWith('POST tasks/create')).length;
  await page.locator('#tkNSave').click(); await page.waitForTimeout(300);
  ok(/Set a due date to go with the time/.test(await page.locator('#tkNErr').innerText()) && S.log.filter(l => l.startsWith('POST tasks/create')).length === before, 'F07-008: the time without a date is not sent');
  await page.locator('#tkNCancel').click(); await page.waitForTimeout(150);
  // F10-008 / F07-003: a time typed for one task without a date does not go to the next one
  await page.locator('.tk-card[data-id=t6]').click(); await page.waitForTimeout(300);
  await page.locator('#tkDTm').fill('10:00'); await page.locator('#tkDTm').dispatchEvent('change'); await page.waitForTimeout(300);
  await page.locator('#tkClose').click(); await page.waitForTimeout(150);
  await page.locator('.tk-card[data-id=t8]').click(); await page.waitForTimeout(300);
  await page.locator('#tkDD').fill(TODAY); await page.locator('#tkDD').dispatchEvent('change'); await page.waitForTimeout(400);
  eq(S.tasks.find(t => t.id === 't8').due_time || '', '', 'F10-008: the time typed for t6 is not saved on t8');
  await page.locator('#tkClose').click(); await page.waitForTimeout(150);
  // F07-005: the description typed but not yet saved survives the 60 s redraw
  await page.locator('.tk-card[data-id=t2]').click(); await page.waitForTimeout(300);
  await page.locator('#tkDDesc').fill('Half typed description'); await page.evaluate(() => tkLoad(true)); await page.waitForTimeout(400);
  eq(await page.locator('#tkDDesc').inputValue(), 'Half typed description', 'F07-005: the typed description survives a reload');
  await page.locator('#tkClose').click(); await page.waitForTimeout(150);
  // F07-001: the rail counts of a project include the tasks of the other projects
  await page.locator('#tkRail [data-pj=p-godown]').click(); await page.waitForTimeout(400);
  const photo = await page.locator('#tkRail [data-pj=p-photo] b').innerText();
  ok(Number(photo) > 0, 'F07-001: Photo shoot shows its count while Godown is picked: ' + photo);
  await page.locator('#tkRail [data-pj=""]').click(); await page.waitForTimeout(300);
  // F10-005: the bell has the overdue tasks of the Tasks module
  const bell = await page.evaluate(() => notes().map(n => n.t));
  ok(bell.some(t => /overdue/.test(t)), 'F10-005: the bell counts the overdue tasks: ' + JSON.stringify(bell));
  // F07-004: an answer for a task that is no longer open does not replace the open one (the slow answer comes last)
  await page.route('**/api/tasks/get?id=t2*', async r => { await new Promise(x => setTimeout(x, 900)); const [st, out] = handle(S, 'GET', r.request().url(), null); await r.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(out) }); });
  await page.locator('.tk-card[data-id=t2]').click(); await page.waitForTimeout(100);
  await page.evaluate(() => tkLoad(true)); await page.waitForTimeout(150);
  await page.locator('.tk-card[data-id=t3]').click(); await page.waitForTimeout(1500);
  eq(await page.evaluate(() => [TK.open, TK.det && TK.det.task.id]), ['t3', 't3'], 'F07-004: the detail shows the task that is open');
  await page.unroute('**/api/tasks/get?id=t2*');
  // F10-007: the overdue test uses the server clock: a device an hour fast does not make a task due in ten minutes overdue
  const hmServer = new Date(Date.now() + 600000 + 19800000).toISOString().slice(11, 16);
  S.tasks.find(t => t.id === 't4').due_time = hmServer; S.tasks.find(t => t.id === 't4').due = TODAY;
  await page.evaluate(() => { window.cfClockOff = 3600000; }); await page.evaluate(() => tkLoad(true)); await page.waitForTimeout(400);
  eq(await page.evaluate(() => tkOver(TK.all.find(t => t.id === 't4'))), false, 'F10-007: not overdue by the server clock');
  await page.evaluate(() => { window.cfClockOff = 0; });
  await close();
  if (errors.length) console.log('errors:', errors.join(' | ')); }

/* 15. the offline save message on a phone (390 px and 360 px): screenshots for a look (FIX_SHOTS) */
for (const w of [390, 360]) { const { page, errors, close } = await open(w, 800, { dsf: 2 });
  await page.route('**/api/tasks/create', r => r.abort());
  await page.locator('#tkNew').click(); await page.waitForTimeout(150);
  await page.locator('#tkNT').fill('Offline made task'); await page.locator('#tkNSave').click(); await page.waitForTimeout(600);
  ok(await page.locator('#tkNErr').isVisible(), 'phone ' + w + ': the offline message shows');
  ok(await noSideScroll(page), 'phone ' + w + ': no sideways scroll on the form');
  await page.screenshot({ path: path.join(process.env.FIX_SHOTS || SHOTS, 'fix-tasks-offline-' + w + '.png') });
  ok(errors.length === 0, 'phone ' + w + ': no JS errors');
  await close(); }

console.log(`tasks-ui browser: ${pass} passed, ${fail} failed`);
await browser.close(); srv.close();
process.exit(fail ? 1 : 0);
