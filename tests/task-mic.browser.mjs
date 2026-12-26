// Speak to type in the New task window: browser checks with a made-up SpeechRecognition (no real microphone, no outside service).
// Run: PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs node --no-warnings tests/task-mic.browser.mjs
// Made-up names and tasks only. SHOTS=<folder> also saves pictures (1440 and 390 px, idle and listening).
import http from 'node:http';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const { chromium } = await import(process.env.PLAYWRIGHT_MJS || 'playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')');

const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const TODAY = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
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
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: width <= 700, hasTouch: width <= 700, deviceScaleFactor: 2 });
  await ctx.addInitScript(opts.noApi ? NO_API : FAKE); if (opts.ls) await ctx.addInitScript(o => { for (const k in o) if (localStorage.getItem(k) === null) localStorage.setItem(k, o[k]); }, opts.ls);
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
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const noSideScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const cnt = (page, sel) => page.locator(sel).count();


/* the made-up recogniser: the test says what it "hears" */
const FAKE = () => {
  const all = []; window.__sr = all;
  class FakeSR { constructor() { this.lang = ''; this.continuous = false; this.interimResults = false; this.state = 'new'; all.push(this); }
    start() { if (window.__srThrow) throw new Error('made-up start failure'); this.state = 'on'; }
    stop() { if (this.state !== 'on') return; this.state = 'stopping'; setTimeout(() => { if (this.pending) this.say(this.pending, true); this.finish(); }, 20); }
    abort() { if (this.state === 'ended') return; this.state = 'ended'; if (this.onerror) this.onerror({ error: 'aborted' }); if (this.onend) this.onend({}); }
    finish() { if (this.state === 'ended') return; this.state = 'ended'; if (this.onend) this.onend({}); }
    say(parts, fin) { this.done = this.done || []; const list = Array.isArray(parts) ? parts : [parts]; const res = this.done.map(t => Object.assign([{ transcript: t }], { isFinal: true }));
      if (fin) { for (const t of list) { this.done.push(t); res.push(Object.assign([{ transcript: t }], { isFinal: true })); } this.pending = null; } else { for (const t of list) res.push(Object.assign([{ transcript: t }], { isFinal: false })); this.pending = list.join(''); }
      if (this.onresult) this.onresult({ resultIndex: 0, results: res }); if (fin && !this.continuous) this.finish(); }
    fail(code) { if (this.onerror) this.onerror({ error: code }); this.finish(); } }
  window.SpeechRecognition = undefined; window.webkitSpeechRecognition = FakeSR;
};
const NO_API = () => { try { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; } catch (e) {} Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true }); Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined, configurable: true }); };
const last = page => page.evaluate(() => { const r = window.__sr[window.__sr.length - 1]; return r ? { lang: r.lang, continuous: r.continuous, interim: r.interimResults, state: r.state, n: window.__sr.length } : null; });
const say = (page, t, fin) => page.evaluate(([t, fin]) => window.__sr[window.__sr.length - 1].say(t, fin), [t, fin]);
const val = (page, id) => page.evaluate(id => document.getElementById(id).value, id);
const pressed = (page, f) => page.getAttribute(`#tkNewDlg .tk-mic[data-mic=${f}]`, 'aria-pressed');
const mic = (page, f) => page.locator(`#tkNewDlg .tk-mic[data-mic=${f}]`);
const newTask = async page => { await page.locator('#tkNew').click(); await page.waitForSelector('#tkNewDlg[open]'); };
const errText = page => page.evaluate(() => document.getElementById('tkNErr').textContent);

/* 1. the buttons: on the three boxes, real buttons, 44 px, named, an SVG and no text */
{ const { page, errors, close } = await open(1440, 900); await newTask(page);
  for (const f of ['tkNT', 'tkNDesc', 'tkNIt']) {
    const b = mic(page, f); eq(await b.count(), 1, 'one microphone button for ' + f); ok(await b.isVisible(), 'microphone visible for ' + f);
    const i = await b.evaluate(x => { const r = x.getBoundingClientRect(), fr = document.getElementById(x.dataset.mic).getBoundingClientRect(); return { tag: x.tagName, type: x.type, w: r.width, h: r.height, label: x.getAttribute('aria-label'), pressed: x.getAttribute('aria-pressed'), svg: !!x.querySelector('svg'), text: x.textContent.trim(), right: r.left >= fr.right - 1, sameRow: r.top < fr.bottom && r.bottom > fr.top }; });
    eq([i.tag, i.type], ['BUTTON', 'button'], f + ': a real button of type button'); ok(i.w >= 44 && i.h >= 44, f + ': 44 px touch target (' + i.w + 'x' + i.h + ')');
    ok(i.label && i.label.length > 5, f + ': has an aria-label'); eq(i.pressed, 'false', f + ': not pressed at first'); ok(i.svg && i.text === '', f + ': an SVG icon, no text or emoji');
    ok(i.right && i.sameRow, f + ': sits to the right of its box, in the same row'); }
  eq(await page.locator('#tkMicLang option').evaluateAll(o => o.map(x => x.value)), ['gu-IN', 'hi-IN', 'en-IN'], 'language choices');
  eq(await val(page, 'tkMicLang'), 'gu-IN', 'Gujarati when nothing was chosen');
  ok(await page.locator('#tkMicLangBox').isVisible(), 'language choice visible');
  await shot(page, 'task-mic-1440-idle');

  /* 2. title: click starts, interim then final text, one sentence */
  await mic(page, 'tkNT').click();
  let r = await last(page); eq([r.state, r.lang, r.continuous, r.interim], ['on', 'gu-IN', false, true], 'title: started, Gujarati, one sentence, interim on');
  eq(await pressed(page, 'tkNT'), 'true', 'title: button shows listening'); eq(await mic(page, 'tkNT').getAttribute('aria-label'), 'Stop listening', 'title: label says stop');
  ok(await page.evaluate(() => { const b = document.querySelector('.tk-mic[data-mic=tkNT]'); return getComputedStyle(b).backgroundColor !== getComputedStyle(document.querySelector('.tk-mic[data-mic=tkNIt]')).backgroundColor && document.getElementById('tkNT').classList.contains('tk-lis'); }), 'title: listening colour differs and the box is marked');
  await say(page, 'count rack', false); eq(await val(page, 'tkNT'), 'count rack', 'interim text shows live');
  await say(page, 'count rack four today', false); eq(await val(page, 'tkNT'), 'count rack four today', 'interim text is replaced, not added twice');
  await shot(page, 'task-mic-1440-listening');
  await say(page, 'Count rack 4 today', true); eq(await val(page, 'tkNT'), 'Count rack 4 today', 'final text replaces the interim text');
  eq(await pressed(page, 'tkNT'), 'false', 'title: stops by itself after the sentence'); eq((await last(page)).state, 'ended', 'title: recogniser ended');
  eq(await mic(page, 'tkNT').getAttribute('aria-label'), 'Speak the title', 'title: label back');

  /* 3. at the cursor, with spaces */
  await page.evaluate(() => { const e = document.getElementById('tkNT'); e.value = 'Count rack today'; e.focus(); e.setSelectionRange(10, 10); });
  await mic(page, 'tkNT').click(); await say(page, 'four and five', false); eq(await val(page, 'tkNT'), 'Count rack four and five today', 'interim lands at the cursor');
  await say(page, '4 and 5', true); eq(await val(page, 'tkNT'), 'Count rack 4 and 5 today', 'final lands at the cursor');
  eq(await page.evaluate(() => document.getElementById('tkNT').selectionStart), 'Count rack 4 and 5'.length, 'cursor after the spoken words');

  /* 4. second click stops; the last words still arrive */
  await page.evaluate(() => { document.getElementById('tkNT').value = ''; });
  await mic(page, 'tkNT').click(); await say(page, 'send the sheet', false); await mic(page, 'tkNT').click();
  eq(await pressed(page, 'tkNT'), 'false', 'second click: not pressed'); await page.waitForTimeout(80);
  eq((await last(page)).state, 'ended', 'second click: recogniser stopped'); eq(await val(page, 'tkNT'), 'send the sheet', 'second click: words kept');

  /* 5. description keeps listening; another microphone stops the first */
  await mic(page, 'tkNDesc').click(); r = await last(page); eq([r.state, r.continuous], ['on', true], 'description: keeps listening');
  await say(page, 'First line.', true); eq(await pressed(page, 'tkNDesc'), 'true', 'description: still listening after a sentence');
  await say(page, 'Second line.', true); eq(await val(page, 'tkNDesc'), 'First line. Second line.', 'description: sentences joined');
  const nBefore = (await last(page)).n; await mic(page, 'tkNIt').click();
  eq(await page.evaluate(n => window.__sr[n - 1].state, nBefore), 'ended', 'another microphone: the first one is stopped');
  eq([await pressed(page, 'tkNDesc'), await pressed(page, 'tkNIt')], ['false', 'true'], 'another microphone: only the new one listens');
  eq(await page.locator('#tkNewDlg .tk-mic[aria-pressed=true]').count(), 1, 'one microphone listening at a time');
  await say(page, 'Tag the bins', true); eq(await val(page, 'tkNIt'), 'Tag the bins', 'checklist box gets the words'); eq(await errText(page), '', 'no message after normal use');
  await page.locator('#tkNAddI').click(); eq(await page.locator('#tkNItems li span').allInnerTexts(), ['Tag the bins'], 'spoken checklist item added');

  /* 6. typing while listening ends it and keeps the typing */
  await mic(page, 'tkNT').click(); await say(page, 'hello', false); await page.locator('#tkNT').focus(); await page.keyboard.type('X');
  eq(await pressed(page, 'tkNT'), 'false', 'typing ends listening'); ok((await val(page, 'tkNT')).includes('X'), 'typed letter kept');

  /* 7. length limit */
  await page.evaluate(() => { const e = document.getElementById('tkNT'); e.value = 'a'.repeat(195); e.setSelectionRange(195, 195); });
  await mic(page, 'tkNT').click(); await say(page, 'one two three four', true);
  eq((await val(page, 'tkNT')).length, 200, 'spoken text is cut at the 200 limit'); ok(/full/.test(await errText(page)), 'a message says the box is full');

  /* 8. errors: plain messages in the form's error line */
  for (const [code, re] of [['not-allowed', /microphone is not allowed/], ['audio-capture', /No microphone was found/], ['network', /needs the internet/], ['no-speech', /Nothing was heard/]]) {
    await page.evaluate(() => { document.getElementById('tkNT').value = ''; }); await mic(page, 'tkNT').click(); eq(await errText(page), '', code + ': message cleared on a new start');
    await page.evaluate(c => window.__sr[window.__sr.length - 1].fail(c), code);
    ok(re.test(await errText(page)), code + ': message shown (' + await errText(page) + ')'); eq(await pressed(page, 'tkNT'), 'false', code + ': not listening after the error'); }
  await page.evaluate(() => { window.__srThrow = true; }); await mic(page, 'tkNT').click(); ok(/did not work/.test(await errText(page)), 'start failure: message'); eq(await pressed(page, 'tkNT'), 'false', 'start failure: not pressed');
  await page.evaluate(() => { window.__srThrow = false; });

  /* 9. closing the window stops it: Cancel, Escape, Save */
  await mic(page, 'tkNDesc').click(); await page.locator('#tkNCancel').click(); await page.waitForTimeout(50); eq((await last(page)).state, 'ended', 'Cancel stops listening');
  await newTask(page); eq(await page.locator('#tkNewDlg .tk-mic[aria-pressed=true]').count(), 0, 'reopened: nothing listening'); eq(await val(page, 'tkNDesc'), '', 'reopened: empty');
  await mic(page, 'tkNDesc').click(); await page.keyboard.press('Escape'); await page.waitForTimeout(50); eq((await last(page)).state, 'ended', 'Escape stops listening');
  await newTask(page); await mic(page, 'tkNT').click(); await say(page, 'Recount shelf C', false); await page.locator('#tkNSave').click(); await page.waitForTimeout(300);
  eq((await last(page)).state, 'ended', 'Save stops listening'); 
  ok(await page.evaluate(() => !document.getElementById('tkNewDlg').open), 'saved and closed');

  /* 10. the language choice is remembered */
  await newTask(page); await page.selectOption('#tkMicLang', 'hi-IN'); eq(await page.evaluate(() => localStorage.getItem('tkMicLang')), 'hi-IN', 'choice saved on the device');
  await mic(page, 'tkNT').click(); eq((await last(page)).lang, 'hi-IN', 'recogniser uses the chosen language'); await page.locator('#tkNCancel').click();
  await page.reload({ waitUntil: 'load' }); await page.evaluate(() => { document.body.classList.remove('boot', 'gated'); document.getElementById('cfWall')?.remove(); window.TC = window.TC || {}; TC.me = 'u-asha'; dispatchEvent(new Event('hashchange')); });
  await page.waitForFunction(() => document.querySelector('#tkNew')); await newTask(page); eq(await val(page, 'tkMicLang'), 'hi-IN', 'choice kept after a reload');
  await mic(page, 'tkNIt').click(); eq((await last(page)).lang, 'hi-IN', 'after reload: recogniser uses it');
  ok(errors.length === 0, 'desktop: no page errors ' + errors.join(' | '));
  await close(); }

/* 11. default from the app language */
for (const [app, want] of [['"en"', 'en-IN'], ['"hi"', 'hi-IN'], ['"gu"', 'gu-IN']]) { const { page, errors, close } = await open(1440, 900, { ls: { erpLang: app } }); await newTask(page);
  eq(await val(page, 'tkMicLang'), want, 'app language ' + app + ' gives ' + want); ok(errors.length === 0, 'app language ' + app + ': no page errors ' + errors.join(' | ')); await close(); }

/* 12. no speech recognition in the browser: nothing shown, the form still works */
{ const { page, S, errors, close } = await open(1440, 900, { noApi: true }); await newTask(page);
  eq(await page.locator('#tkNewDlg .tk-mic:visible').count(), 0, 'no API: microphone buttons hidden'); ok(!(await page.locator('#tkMicLangBox').isVisible()), 'no API: language choice hidden');
  await page.fill('#tkNT', 'Typed task'); await page.locator('#tkNSave').click(); await page.waitForTimeout(300);
  ok(S.tasks.some(t => t.title === 'Typed task'), 'no API: a typed task still saves'); ok(errors.length === 0, 'no API: no page errors ' + errors.join(' | ')); await close(); }

/* 13. phone, 390 px: fits, 44 px targets, speaking works; Hindi and Gujarati screens too */
{ const { page, S, errors, close } = await open(390, 800); await newTask(page);
  const fit = () => page.evaluate(() => { const d = document.getElementById('tkNewDlg'), f = d.querySelector('.tk-form'), out = [...d.querySelectorAll('*')].filter(x => x.offsetParent && x.getBoundingClientRect().right > innerWidth + 0.5).length;
    return [document.documentElement.scrollWidth <= innerWidth + 1, f.scrollWidth <= f.clientWidth + 1, out]; });
  eq(await fit(), [true, true, 0], '390: no sideways overflow, nothing past the edge');
  for (const f of ['tkNT', 'tkNDesc', 'tkNIt']) { const b = await mic(page, f).boundingBox(); ok(b && b.width >= 44 && b.height >= 44 && b.x + b.width <= 390, '390: ' + f + ' button 44 px and inside'); }
  await shot(page, 'task-mic-390-idle');
  await mic(page, 'tkNT').tap(); await say(page, 'Check godown shelf C', false); await shot(page, 'task-mic-390-listening'); eq(await fit(), [true, true, 0], '390 listening: no overflow');
  await say(page, 'Check godown shelf C', true); await page.locator('#tkNDesc').scrollIntoViewIfNeeded(); await mic(page, 'tkNDesc').tap(); await say(page, 'Count every bin and write the sheet.', true);
  await page.locator('#tkNSave').scrollIntoViewIfNeeded(); await page.locator('#tkNSave').tap(); await page.waitForTimeout(300);
  const t = S.tasks.find(x => x.title === 'Check godown shelf C'); ok(!!t, '390: spoken task saved'); eq(t && t.description, 'Count every bin and write the sheet.', '390: spoken description saved');
  ok(errors.length === 0, '390: no page errors ' + errors.join(' | ')); await close(); }
for (const lg of ['hi', 'gu']) { const { page, errors, close } = await open(390, 800, { ls: { erpLang: JSON.stringify(lg) } }); await page.waitForFunction(() => window.i18nApply, null, { timeout: 8000 }).catch(() => {}); await newTask(page); await page.waitForTimeout(200);
  const lb = await mic(page, 'tkNT').getAttribute('aria-label'); ok(lb && lb !== 'Speak the title', lg + ': the button name is translated (' + lb + ')');
  ok(await page.evaluate(() => { const d = document.getElementById('tkNewDlg'); return document.documentElement.scrollWidth <= innerWidth + 1 && ![...d.querySelectorAll('*')].some(x => x.offsetParent && x.getBoundingClientRect().right > innerWidth + 0.5); }), lg + ' at 390: no overflow');
  await mic(page, 'tkNT').tap(); await page.evaluate(() => window.__sr[window.__sr.length - 1].fail('not-allowed')); await page.waitForTimeout(200);
  const m = await errText(page); ok(m && !/microphone/.test(m), lg + ': the message is translated'); ok(await page.evaluate(() => { const r = document.getElementById('tkNErr').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), lg + ': the message is in view on the phone ' + await page.evaluate(() => { const r = document.getElementById('tkNErr').getBoundingClientRect(); return [r.top, r.bottom, innerHeight, document.querySelector('#tkNewDlg .tk-form').scrollTop].join(','); })); await shot(page, 'task-mic-390-' + lg + '-denied');
  ok(errors.length === 0, lg + ': no page errors ' + errors.join(' | ')); await close(); }

/* 14. source rules: English only in the source files touched; no key or outside service */
{ const js = fs.readFileSync(path.join(ROOT, 'js/tasks.js'), 'utf8'), html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), dlg = html.slice(html.indexOf('<dialog id="tkNewDlg"'), html.indexOf('<dialog id="tkPplDlg"'));
  ok(!/[\u0900-\u097F\u0A80-\u0AFF]/.test(js) && !/[\u0900-\u097F\u0A80-\u0AFF]/.test(dlg), 'no Devanagari or Gujarati script in tasks.js or the New task markup');
  ok(!/https?:\/\//.test(js.slice(js.indexOf('speak to type'), js.indexOf('---------- new task'))), 'the speech code names no outside address');
  const hd = fs.readFileSync(path.join(ROOT, '_headers'), 'utf8'); ok(/Permissions-Policy:.*microphone=\(self\)/.test(hd), 'Permissions-Policy allows the microphone for the app itself'); }

await browser.close(); srv.close();
console.log(`task-mic: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
