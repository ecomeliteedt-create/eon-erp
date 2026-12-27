// Admin company access, in a real browser: the admin screens (Users & PIN → Companies, the Company access table, the user's
// dialog, the add-user form) and what a user then sees (only their companies, landing in their one company, the no-company notice).
// Each user is a browser context with the x-dev-user header (the test server passes it to the API). Made-up users only.
// Run: node --no-warnings tests/admin-cos.browser.mjs      Optional: SHOT_DIR=/dir saves screenshots (1440 px at 2x, and 390 px).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(root, 'public');
const PORT = 8831;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

let bad = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== '' && !cond ? '  ' + JSON.stringify(extra) : '')); if (!cond) bad++; };

const app = await makeApp({ DEV_USER: 'admin' });
app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
app.seed('settings', 'main', { facs: ['Main'] });
app.seed('products', 'p1', { code: 'T100', name: 'Test T100', sizes: ['M'] });
app.seed('roles', 'stock', { name: 'Stock', rights: { in: 'vaed', out: 'vaed', overview: 'v', catalog: 'vae', dashboard: 'v' }, money: false });
app.seed('ops', 'sup1', { name: 'Super One Demo', role: 'super' });
app.seed('ops', 'adm1', { name: 'Admin One Demo', role: 'admin' });
app.seed('ops', 'yj1', { name: 'Yamuna Lead Demo', role: 'stock', cos: ['yamuna', 'chat', 'tasks'], phone: '90000 00001' });
app.seed('ops', 'eon1', { name: 'Eon Demo', role: 'stock', cos: ['eon', 'chat', 'tasks'] });
app.seed('ops', 'mix1', { name: 'Mixed Demo', role: 'stock', cos: ['eon', 'edp', 'fabtex', 'chat', 'tasks'] });
app.seed('ops', 'leg1', { name: 'Legacy Demo', role: 'stock' });
app.seed('ops', 'none1', { name: 'Nobody Demo', role: 'stock', cos: [] });
app.seed('ops', 'paus1', { name: 'Paused Demo', role: 'stock', cos: ['eon'], active: false });
app.seed('ops', 'long1', { name: 'A Very Long Name For A Demo User Number One', role: 'stock', cos: ['eon', 'edp', 'yamuna', 'fabtex', 'teaching', 'elite', 'etnowear'] });
app.seed('ops', 'gone1', { name: 'Removed Demo', role: 'stock', cos: ['eon'], active: false, removed: 5 });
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
const topOf = p => p.evaluate(() => [...document.querySelectorAll('#topRow a')].filter(a => !a.classList.contains('hide')).map(a => a.dataset.t));
const shot = async (p, name, full = false) => { if (SHOT) await p.screenshot({ path: path.join(SHOT, name), fullPage: full }); };
const toastOf = p => p.evaluate(() => { const t = document.getElementById('toast'); return getComputedStyle(t).display !== 'none' ? t.textContent : ''; });
const yes = async p => { await p.waitForSelector('#cfDlg[open]'); await p.click('#cfY'); await p.waitForTimeout(350); };
const noOverflow = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

try {
  /* ---------- 1. the admin: Users & PIN list ---------- */
  const pa = await openAs('sup1', '#admin'); // the Super Admin (made-up)
  check('Admin Panel has the Company access tab', await pa.evaluate(() => !!document.querySelector('#admSeg [data-seg="co"]')));
  const cols = await pa.evaluate(() => [...document.querySelectorAll('#tOpsU thead th')].map(t => t.textContent.trim()));
  check('user list has a Companies column', cols.includes('Companies'), cols);
  const chips = id => pa.evaluate(i => { const b = document.querySelector(`#tOpsU [data-cou="${i}"]`); return b ? [...b.closest('.cocell').querySelectorAll('.chip')].map(c => c.textContent.trim()) : null; }, id);
  check('chips: the Yamuna Ji user shows Yamuna Ji only', JSON.stringify(await chips('yj1')) === '["Yamuna Ji"]', await chips('yj1'));
  check('chips: a user from before lists shows what the role gave (EON)', JSON.stringify(await chips('leg1')) === '["EON"]', await chips('leg1'));
  check('chips: no company is said so', JSON.stringify(await chips('none1')) === '["No company"]', await chips('none1'));
  check('chips: an Admin shows All companies', /All companies/.test((await chips('adm1') || [''])[0]), await chips('adm1'));
  check('a removed user is not listed', await pa.evaluate(() => !document.querySelector('#tOpsU [data-cou="gone1"]')));
  await shot(pa, 'users-1440.png');
  const rowsNow = () => pa.evaluate(() => [...document.querySelectorAll('#tOpsU tbody tr')].map(r => (r.querySelector('.it b') || {}).textContent).filter(Boolean));
  await pa.selectOption('#uCoF', 'yamuna'); await pa.waitForTimeout(200);
  check('filter by company: everyone who can open Yamuna Ji (its users and the Admins)', JSON.stringify(await rowsNow()) === JSON.stringify(['A Very Long Name For A Demo User Number One', 'Admin One Demo', 'Super One Demo', 'Yamuna Lead Demo']), await rowsNow());
  check('the count says how many are shown', /^4 of \d+ users$/.test(await pa.textContent('#uCnt')), await pa.textContent('#uCnt'));
  await pa.selectOption('#uCoF', '_none'); await pa.waitForTimeout(200);
  check('filter: No company', JSON.stringify(await rowsNow()) === '["Nobody Demo"]', await rowsNow());
  await pa.selectOption('#uCoF', '_adm'); await pa.waitForTimeout(200);
  check('filter: Admins', JSON.stringify(await rowsNow()) === JSON.stringify(['Admin One Demo', 'Super One Demo']), await rowsNow());
  await pa.selectOption('#uCoF', ''); await pa.selectOption('#uStF', 'off'); await pa.waitForTimeout(200);
  check('filter: Paused', JSON.stringify(await rowsNow()) === '["Paused Demo"]', await rowsNow());
  await pa.selectOption('#uStF', ''); await pa.fill('#uQ', 'yamuna le'); await pa.waitForTimeout(250);
  check('search by name', JSON.stringify(await rowsNow()) === '["Yamuna Lead Demo"]', await rowsNow());
  await pa.fill('#uQ', '9000000001'); await pa.waitForTimeout(250);
  check('search by phone', JSON.stringify(await rowsNow()) === '["Yamuna Lead Demo"]', await rowsNow());
  await pa.fill('#uQ', 'zzzz'); await pa.waitForTimeout(250);
  check('search with no match says so', /No user matches/.test(await pa.textContent('#tOpsU tbody')));
  await pa.fill('#uQ', ''); await pa.waitForTimeout(250);

  /* ---------- 2. one user's dialog: give only Yamuna Ji ---------- */
  await pa.click('#tOpsU [data-cou="eon1"]'); await pa.waitForSelector('#coDlg[open]');
  check('dialog names the user', /Eon Demo/.test(await pa.textContent('#coTitle')));
  const boxes = () => pa.evaluate(() => [...document.querySelectorAll('#coList input[name=coC]')].map(i => [i.value, i.checked, i.disabled]));
  check('dialog: one box per company, EON ticked', JSON.stringify(await boxes()) === JSON.stringify([['eon', true, false], ['edp', false, false], ['yamuna', false, false], ['fabtex', false, false], ['teaching', false, false], ['elite', false, false], ['etnowear', false, false]]), await boxes());
  check('dialog: Chat and Tasks are ticked and locked', await pa.evaluate(() => { const l = [...document.querySelectorAll('#coList .colock input')]; return l.length === 2 && l.every(i => i.checked && i.disabled); }));
  check('dialog: every box has a label', await pa.evaluate(() => [...document.querySelectorAll('#coDlg input[type=checkbox]')].every(i => (i.closest('label') && i.closest('label').textContent.trim()) || i.getAttribute('aria-label'))));
  check('dialog: Admin switch with a warning', await pa.evaluate(() => !document.getElementById('coAdm').checked && /Warning/.test(document.getElementById('coAdmNote').textContent)));
  await shot(pa, 'dialog-1440.png');
  await pa.click('#coAll'); check('Select all ticks all seven', (await boxes()).every(b => b[1]));
  await pa.click('#coNone'); check('Clear unticks all seven', (await boxes()).every(b => !b[1]));
  await pa.check('#coList input[value=yamuna]');
  await pa.keyboard.press('Enter'); await pa.waitForTimeout(600);
  check('saved with a toast that names the user', /Company access saved for Eon Demo/.test(await toastOf(pa)), await toastOf(pa));
  check('saved list: Yamuna Ji, Chat, Tasks', JSON.stringify(app.doc('ops', 'eon1').cos) === '["yamuna","chat","tasks"]', app.doc('ops', 'eon1').cos);
  check('the list row now shows Yamuna Ji', JSON.stringify(await chips('eon1')) === '["Yamuna Ji"]', await chips('eon1'));
  // leaving a user with no company asks first
  await pa.click('#tOpsU [data-cou="eon1"]'); await pa.waitForSelector('#coDlg[open]'); await pa.click('#coNone'); await pa.click('#coForm .b-ind');
  await pa.waitForSelector('#cfDlg[open]'); check('no company: the app asks first', /without a company/.test(await pa.textContent('#cfT')));
  await pa.click('#cfDlg button[value=no]'); await pa.waitForTimeout(300);
  check('answering Cancel saves nothing', JSON.stringify(app.doc('ops', 'eon1').cos) === '["yamuna","chat","tasks"]');
  await pa.click('#coCancel');
  // Escape closes without saving
  await pa.click('#tOpsU [data-cou="mix1"]'); await pa.waitForSelector('#coDlg[open]'); await pa.click('#coAll'); await pa.keyboard.press('Escape'); await pa.waitForTimeout(250);
  check('Escape closes the dialog and saves nothing', !(await pa.evaluate(() => document.getElementById('coDlg').open)) && app.doc('ops', 'mix1').cos.length === 5);

  /* ---------- 3. Admin switch ---------- */
  await pa.click('#tOpsU [data-cou="adm1"]'); await pa.waitForSelector('#coDlg[open]');
  check('an Admin: every company ticked and locked, Admin on', (await boxes()).every(b => b[1] && b[2]) && await pa.isChecked('#coAdm'));
  await pa.uncheck('#coAdm'); check('Admin off: the boxes open', (await boxes()).every(b => !b[2]));
  await pa.click('#coCancel');
  await pa.click('#tOpsU [data-cou="mix1"]'); await pa.waitForSelector('#coDlg[open]'); await pa.check('#coAdm');
  check('Admin on: all ticked and locked', (await boxes()).every(b => b[1] && b[2]));
  await pa.click('#coForm .b-ind'); await pa.waitForSelector('#cfDlg[open]');
  check('Admin on: a clear question first', /Make Mixed Demo Admin\?/.test(await pa.textContent('#cfT')) && /every company/.test(await pa.textContent('#cfX')));
  await pa.click('#cfY'); await pa.waitForSelector('#oDlg[open]');
  check('Admin on: next the new PIN of 6 to 8 digits', /New PIN for Mixed Demo/.test(await pa.textContent('#oTitle')) && await pa.evaluate(() => document.getElementById('oCoW').hidden));
  await pa.fill('#oPin', '1234'); await pa.fill('#oPin2', '1234'); await pa.click('#oForm .b-ind'); await pa.waitForTimeout(200);
  check('Admin on: a 4-digit PIN is refused', /6 to 8 digits/.test(await pa.textContent('#oErr')) && app.doc('ops', 'mix1').role === 'stock');
  await pa.click('#oCancel');
  check('Admin not given when the PIN step is cancelled', app.doc('ops', 'mix1').role === 'stock');

  /* ---------- 4. add user: the form has the company section ---------- */
  await pa.click('#opNew'); await pa.waitForSelector('#oDlg[open]');
  check('add user: company section shown, nothing ticked, Chat and Tasks locked on', await pa.evaluate(() => !document.getElementById('oCoW').hidden && [...document.querySelectorAll('#oCoList input[name=oCo]')].length === 7 && ![...document.querySelectorAll('#oCoList input[name=oCo]')].some(i => i.checked) && document.querySelectorAll('#oCoList .colock input:checked:disabled').length === 2));
  await shot(pa, 'adduser-1440.png');
  await pa.fill('#oName', 'eon  demo'); await pa.fill('#oPin', '1357'); await pa.fill('#oPin2', '1357'); await pa.click('#oForm .b-ind'); await pa.waitForTimeout(200);
  check('add user: a name that exists (other case, extra space) is refused', /already exists/.test(await pa.textContent('#oErr')), await pa.textContent('#oErr'));
  await pa.fill('#oName', 'Fresh <Demo>'); await pa.click('#oForm .b-ind'); await pa.waitForTimeout(150);
  check('add user: < and > are refused', /cannot contain/.test(await pa.textContent('#oErr')));
  await pa.fill('#oName', 'Fresh Demo'); await pa.check('#oCoList input[value=fabtex]'); await pa.click('#oForm .b-ind'); await pa.waitForTimeout(700);
  const fresh = app.DB.raw.prepare("SELECT data FROM docs WHERE col='ops' AND json_extract(data,'$.name')='Fresh Demo'").get();
  check('add user: saved with the ticked company', !!fresh && JSON.stringify(JSON.parse(fresh.data).cos) === '["fabtex","chat","tasks"]', fresh && JSON.parse(fresh.data).cos);
  await pa.click('#opNew'); await pa.waitForSelector('#oDlg[open]'); await pa.fill('#oName', 'Removed Demo'); await pa.fill('#oPin', '1357'); await pa.fill('#oPin2', '1357'); await pa.click('#oForm .b-ind'); await pa.waitForTimeout(700);
  check('R283: a removed user added again is reported as added, with Chat and Tasks only', /User added/.test(await toastOf(pa)) && JSON.stringify(app.doc('ops', 'gone1').cos) === '["chat","tasks"]' && app.doc('ops', 'gone1').active === true, [await toastOf(pa), app.doc('ops', 'gone1')]);

  /* ---------- 5. the Company access table ---------- */
  await pa.click('#admSeg [data-seg="co"]'); await pa.waitForTimeout(300);
  check('the table tab has its own link and title', (await pa.evaluate(() => location.hash)) === '#admin/co' && /Company access/.test(await pa.title()), [await pa.evaluate(() => location.hash), await pa.title()]);
  const head = await pa.evaluate(() => [...document.querySelectorAll('#tCoM thead th')].map(t => t.childNodes[0].textContent.trim()));
  check('table: users down, companies across', JSON.stringify(head) === JSON.stringify(['User', 'EON', 'EDP', 'Yamuna Ji', 'Fabtex', 'Teaching', 'Elite Edition', 'Etnowear', 'Chat', 'Tasks', 'Admin', 'Row']), head);
  check('table: lists active and paused users', await pa.evaluate(() => !!document.querySelector('#tCoM [data-cor="paus1"]') && !!document.querySelector('#tCoM [data-cor="yj1"]')));
  await pa.selectOption('#coShow', 'off'); await pa.waitForTimeout(150);
  check('table: "Paused users" shows only them', JSON.stringify(await pa.evaluate(() => [...document.querySelectorAll('#tCoM tbody tr')].map(r => r.dataset.cor))) === '["paus1"]');
  await pa.selectOption('#coShow', ''); await pa.waitForTimeout(150);
  check('table: every tick box has a name for screen readers', await pa.evaluate(() => [...document.querySelectorAll('#tCoM input[type=checkbox]')].every(i => /for /.test(i.getAttribute('aria-label') || ''))));
  check('table: Admin rows and Chat / Tasks are locked', await pa.evaluate(() => [...document.querySelectorAll('#tCoM [data-cor="adm1"] input')].every(i => i.disabled && i.checked) && [...document.querySelectorAll('#tCoM td.lk input')].every(i => i.disabled && i.checked)));
  await pa.check('#tCoM [data-com="yj1|edp"]'); await pa.waitForTimeout(150);
  check('a tick is a draft: the row is marked and nothing is saved yet', await pa.evaluate(() => document.querySelector('#tCoM [data-cor="yj1"]').classList.contains('chg') && !document.getElementById('coBar').hidden) && app.doc('ops', 'yj1').cos.length === 3);
  check('the bar counts the changed users', /^1 user changed/.test(await pa.textContent('#coBarN')), await pa.textContent('#coBarN'));
  check('keyboard: focus stays on the box that was ticked', await pa.evaluate(() => (document.activeElement.dataset || {}).com === 'yj1|edp'));
  await pa.uncheck('#tCoM [data-com="yj1|edp"]'); await pa.waitForTimeout(150);
  check('ticking back removes the draft', await pa.evaluate(() => document.getElementById('coBar').hidden));
  await pa.click('#tCoM [data-corow="none1"]'); await pa.waitForTimeout(150);
  check('row "all / none" ticks the whole row', await pa.evaluate(() => [...document.querySelectorAll('#tCoM [data-cor="none1"] [data-com]')].every(i => i.checked)));
  await pa.click('#tCoM [data-corow="none1"]'); await pa.waitForTimeout(150);
  check('and unticks it again', await pa.evaluate(() => ![...document.querySelectorAll('#tCoM [data-cor="none1"] [data-com]')].some(i => i.checked)));
  await pa.fill('#coQ', 'demo'); await pa.waitForTimeout(200);
  await pa.click('#tCoM [data-cocol="teaching"]'); await pa.waitForTimeout(200);
  const nChg = await pa.evaluate(() => document.querySelectorAll('#tCoM tr.chg').length);
  check('column "all" ticks the company for every user shown (not Admins)', nChg >= 5 && await pa.evaluate(() => [...document.querySelectorAll('#tCoM [data-com$="|teaching"]:not(:disabled)')].every(i => i.checked)), nChg);
  await shot(pa, 'matrix-1440.png');
  await pa.click('#coDiscard'); await pa.waitForTimeout(200);
  check('Discard drops every draft', await pa.evaluate(() => document.getElementById('coBar').hidden && !document.querySelector('#tCoM tr.chg')));
  await pa.fill('#coQ', ''); await pa.waitForTimeout(150);
  await pa.check('#tCoM [data-com="none1|yamuna"]'); await pa.check('#tCoM [data-com="leg1|edp"]'); await pa.uncheck('#tCoM [data-com="leg1|eon"]'); await pa.waitForTimeout(150);
  await pa.selectOption('#coShow', 'chg'); await pa.waitForTimeout(200);
  check('"Changed, not saved" lists the two users', (await pa.evaluate(() => [...document.querySelectorAll('#tCoM tbody tr')].map(r => r.dataset.cor))).sort().join() === 'leg1,none1');
  await pa.selectOption('#coShow', ''); await pa.click('#coSaveAll'); await pa.waitForSelector('#cfDlg[open]');
  check('Save changes: asks once and lists who gets what', /2 users/.test(await pa.textContent('#cfT')) && /Nobody Demo: Yamuna Ji/.test(await pa.textContent('#cfX')) && /Legacy Demo: EDP/.test(await pa.textContent('#cfX')), await pa.textContent('#cfX'));
  await pa.click('#cfY'); await pa.waitForTimeout(900);
  check('Save changes: both saved, toast says so', /saved for 2 users/.test(await toastOf(pa)) && JSON.stringify(app.doc('ops', 'none1').cos) === '["yamuna","chat","tasks"]' && JSON.stringify(app.doc('ops', 'leg1').cos) === '["edp","chat","tasks"]', [await toastOf(pa), app.doc('ops', 'none1').cos, app.doc('ops', 'leg1').cos]);
  check('after saving nothing is left as a draft', await pa.evaluate(() => document.getElementById('coBar').hidden));
  await pa.click('#tCoM [data-cou="yj1"]'); await pa.waitForSelector('#coDlg[open]');
  check('a name in the table opens that user\'s dialog', /Yamuna Lead Demo/.test(await pa.textContent('#coTitle'))); await pa.click('#coCancel');

  /* ---------- 6. the audit trail and Check access ---------- */
  await pa.click('#admSeg [data-seg="act"]'); await pa.waitForTimeout(900);
  const act = await pa.textContent('#tAct tbody');
  check('Activity log shows who changed whose companies, before and after', /Company access of Eon Demo: EON, Chat, Tasks → Yamuna Ji, Chat, Tasks/.test(act) && /Company access of Fresh Demo: set to Fabtex, Chat, Tasks/.test(act) && /Company access of Legacy Demo: EON, Chat, Tasks → EDP, Chat, Tasks/.test(act), act.slice(0, 400));
  await shot(pa, 'activity-1440.png');
  await pa.click('#admSeg [data-seg="chk"]'); await pa.waitForTimeout(300); await pa.selectOption('#ckWho', 'yj1'); await pa.waitForTimeout(300);
  check('Check access names the user\'s companies', /Companies: Yamuna Ji/.test((await pa.textContent('#ckOne')).replace(/\s+/g, ' ')));
  check('admin screens: no page errors', pa.errs.length === 0, pa.errs);

  /* ---------- 7. the last Admin and your own access (signed in as the Super Admin; then as the only Admin) ---------- */
  const ps = await openAs('sup1', '#admin');
  check('own row: no Remove button, status cannot be pressed to pause', await ps.evaluate(() => !document.querySelector('#tOpsU [data-rmu="ops|sup1"]')));
  await ps.click('#tOpsU [data-tog="ops|sup1"]'); await ps.waitForTimeout(300);
  check('pausing yourself is refused', /cannot pause your own/.test(await toastOf(ps)) && app.doc('ops', 'sup1').active !== false, await toastOf(ps));
  await ps.click('#tOpsU [data-cou="sup1"]'); await ps.waitForSelector('#coDlg[open]'); await ps.uncheck('#coAdm'); await ps.click('#coForm .b-ind'); await ps.waitForTimeout(300);
  check('the only Super Admin cannot switch off their own Admin', /Keep at least one Super Admin/.test(await ps.textContent('#coErr')) && app.doc('ops', 'sup1').role === 'super', await ps.textContent('#coErr'));
  await ps.click('#coCancel');
  await ps.click('#tOpsU [data-cou="adm1"]'); await ps.waitForSelector('#coDlg[open]'); await ps.uncheck('#coAdm'); await ps.check('#coList input[value=eon]'); await ps.click('#coForm .b-ind');
  await ps.waitForSelector('#cfDlg[open]'); check('Admin off for someone else: asked first', /Switch off Admin for Admin One Demo\?/.test(await ps.textContent('#cfT')));
  await ps.click('#cfY'); await ps.waitForTimeout(700);
  check('Admin off: the user is Staff with the ticked companies', app.doc('ops', 'adm1').role === 'staff' && JSON.stringify(app.doc('ops', 'adm1').cos) === '["eon","chat","tasks"]', app.doc('ops', 'adm1'));
  check('super admin screens: no page errors', ps.errs.length === 0, ps.errs);
  await ps.context().close();

  /* ---------- 8. the Yamuna Ji user ---------- */
  const py = await openAs('yj1', '');
  check('Yamuna Ji user: top row is Yamuna Ji, Chat, Tasks only', JSON.stringify(await topOf(py)) === '["yamuna","chat","tasks"]', await topOf(py));
  check('Yamuna Ji user lands in Yamuna Ji', (await py.evaluate(() => location.hash)) === '#yamuna' && await py.evaluate(() => !document.getElementById('v-yamuna').hidden), await py.evaluate(() => location.hash));
  check('Yamuna Ji user: no "no company" notice, no SJIT link, no EON screens', await py.evaluate(() => document.getElementById('noCo').hidden && document.querySelector('.sjitlink').classList.contains('hide') && ![...document.querySelectorAll('#tabs a[data-t]')].some(a => a.offsetParent)));
  for (const h of ['dashboard', 'overview', 'edp', 'fabtex', 'admin', 'admin/co', 'reports', 'finance']) {
    await py.evaluate(x => { location.hash = x; }, h); await py.waitForTimeout(350);
    const now = await py.evaluate(() => [location.hash, (document.querySelector('section[id^=v-]:not([hidden])') || {}).id]);
    check(`Yamuna Ji user typing #${h} is sent back to Yamuna Ji`, now[0] === '#yamuna' && now[1] === 'v-yamuna', now);
  }
  const api = await py.evaluate(async () => { const o = {}; for (const p of ['doc/products/p1', 'doc/edp/x', 'logs', 'counters', 'fabtex/x']) o[p] = (await fetch('/api/' + p)).status; o.w = (await fetch('/api/write', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ops: [{ col: 'products', id: 'zz', data: { code: 'Z', name: 'Z', sizes: ['M'] } }] }) })).status; return o; });
  check('Yamuna Ji user: EON, EDP and admin APIs answer 403 from the browser', Object.values(api).every(s => s === 403), api);
  await py.click('#topRow a[data-t="tasks"]'); await py.waitForTimeout(400);
  check('Yamuna Ji user opens Tasks', await py.evaluate(() => !document.getElementById('v-tasks').hidden));
  await py.click('#topRow a[data-t="chat"]'); await py.waitForTimeout(400);
  check('Yamuna Ji user opens Chat', await py.evaluate(() => !document.getElementById('v-chat').hidden));
  await shot(py, 'yamuna-user-1440.png');
  check('Yamuna Ji user: no page errors', py.errs.length === 0, py.errs);

  /* ---------- 9. a change reaches an open page without signing out ---------- */
  await py.evaluate(() => { location.hash = 'yamuna'; }); await py.waitForTimeout(300);
  await app.write([{ col: 'ops', id: 'yj1', data: { ...app.doc('ops', 'yj1'), cos: ['yamuna', 'eon'] } }]);
  let got = false; for (let i = 0; i < 30 && !got; i++) { await py.waitForTimeout(1000); try { got = (await topOf(py)).includes('eon'); } catch (_) {} }
  check('EON given by the admin shows up on the open page by itself (no sign-out)', got, await topOf(py).catch(() => 'page busy'));
  await app.write([{ col: 'ops', id: 'yj1', data: { ...app.doc('ops', 'yj1'), cos: ['yamuna'] } }]);
  got = false; for (let i = 0; i < 30 && !got; i++) { await py.waitForTimeout(1000); try { got = !(await topOf(py)).includes('eon'); } catch (_) {} }
  check('EON taken away disappears from the open page by itself', got);
  await py.context().close();

  /* ---------- 10. no company at all ---------- */
  await app.write([{ col: 'ops', id: 'none1', data: { ...app.doc('ops', 'none1'), cos: [] } }]);
  const pn = await openAs('none1', '');
  check('no company: Chat and Tasks only in the top row', JSON.stringify(await topOf(pn)) === '["chat","tasks"]', await topOf(pn));
  check('no company: a clear notice, and a screen that works', await pn.evaluate(() => !document.getElementById('noCo').hidden && /not in any company yet/.test(document.getElementById('noCo').textContent) && !!document.querySelector('section[id^=v-]:not([hidden])')), await pn.evaluate(() => location.hash));
  await shot(pn, 'no-company-1440.png');
  check('no company: no page errors', pn.errs.length === 0, pn.errs);
  await pn.context().close();

  /* ---------- 11. an EON user and a legacy user keep working ---------- */
  await app.write([{ col: 'ops', id: 'eon1', data: { ...app.doc('ops', 'eon1'), cos: ['eon'] } }]);
  const pe = await openAs('eon1', '');
  check('EON user: EON, Chat, Tasks; lands on the Dashboard; SJIT link shown', JSON.stringify(await topOf(pe)) === '["eon","chat","tasks"]' && (await pe.evaluate(() => location.hash || '#dashboard')) === '#dashboard' && await pe.evaluate(() => !document.querySelector('.sjitlink').classList.contains('hide')), [await topOf(pe), await pe.evaluate(() => location.hash)]);
  check('EON user: no notice, no Admin', await pe.evaluate(() => document.getElementById('noCo').hidden && document.querySelector('#topRow a[data-t=admin]').classList.contains('hide')));
  await pe.context().close();

  /* ---------- 12. phone, 390 px ---------- */
  const PH = { width: 390, height: 844 };
  const pp = await openAs('sup1', '#admin', PH);
  check('phone: Users & PIN fits the screen (no sideways scroll)', await noOverflow(pp));
  await shot(pp, 'users-390.png', true);
  await pp.evaluate(() => document.querySelector('#tOpsU [data-cou="yj1"]').scrollIntoView({ block: 'center' })); await pp.waitForTimeout(150);
  await pp.click('#tOpsU [data-cou="yj1"]'); await pp.waitForSelector('#coDlg[open]');
  check('phone: the dialog fits, boxes are finger-sized', await pp.evaluate(() => { const d = document.getElementById('coDlg').getBoundingClientRect(); return d.left >= 0 && d.right <= innerWidth + 1 && [...document.querySelectorAll('#coList label')].every(l => l.getBoundingClientRect().height >= 40); }));
  await shot(pp, 'dialog-390.png');
  await pp.click('#coCancel');
  await pp.evaluate(() => { location.hash = 'admin/co'; }); await pp.waitForTimeout(500);
  check('phone: the table is a list of cards, one per user, that fits the screen', await noOverflow(pp) && await pp.evaluate(() => { const r = document.querySelector('#tCoM [data-cor="yj1"]'); const b = r.getBoundingClientRect(); return getComputedStyle(r).display === 'grid' && b.width <= innerWidth && [...r.querySelectorAll('td[data-l]')].every(td => td.getBoundingClientRect().height >= 40); }));
  await pp.evaluate(() => document.querySelector('#tCoM [data-com="yj1|fabtex"]').scrollIntoView({ block: 'center' })); await pp.waitForTimeout(150);
  await pp.tap('#tCoM [data-com="yj1|fabtex"]'); await pp.waitForTimeout(250);
  check('phone: a tap ticks; the Save bar sits above the bottom menu', await pp.evaluate(() => { const b = document.getElementById('coBar'), n = document.getElementById('bnav'); if (b.hidden) return false; const r = b.getBoundingClientRect(), m = n.getBoundingClientRect(); return r.bottom <= m.top + 1 && r.top > 0; }));
  await shot(pp, 'matrix-390.png'); await shot(pp, 'matrix-390-full.png', true);
  await pp.tap('#coSaveAll'); await yes(pp); await pp.waitForTimeout(700);
  check('phone: saved', JSON.stringify(app.doc('ops', 'yj1').cos) === '["yamuna","fabtex","chat","tasks"]', app.doc('ops', 'yj1').cos);
  check('phone admin: no page errors', pp.errs.length === 0, pp.errs);
  await pp.context().close();
  await app.write([{ col: 'ops', id: 'yj1', data: { ...app.doc('ops', 'yj1'), cos: ['yamuna'] } }]);
  const pq = await openAs('yj1', '', PH);
  check('phone, Yamuna Ji user: lands in Yamuna Ji', (await pq.evaluate(() => location.hash)) === '#yamuna', await pq.evaluate(() => location.hash));
  check('phone, Yamuna Ji user: bottom bar has its own company button (like EDP), no EON or EDP', JSON.stringify(await pq.evaluate(() => [...document.querySelectorAll('#bnav a')].filter(a => a.offsetParent).map(a => a.dataset.t || a.id))) === '["yamuna","chat","tasks","bnMore"]', await pq.evaluate(() => [...document.querySelectorAll('#bnav a')].filter(a => a.offsetParent).map(a => a.dataset.t || a.id)));
  await pq.tap('#bnMore'); await pq.waitForSelector('#mnDlg[open]');
  const menu = await pq.evaluate(() => [...document.querySelectorAll('#mnGrid button')].map(b => b.dataset.mt || b.dataset.ma));
  check('phone, Yamuna Ji user: More lists Yamuna Ji, Chat, Tasks and no other company', JSON.stringify(menu) === '["yamuna","chat","tasks","search","set","out"]', menu);
  await shot(pq, 'yamuna-user-more-390.png');
  check('phone, Yamuna Ji user: no page errors', pq.errs.length === 0, pq.errs);
  await pq.context().close();
  const pz = await openAs('none1', '', PH);
  check('phone, no company: the notice is on screen and fits', await noOverflow(pz) && await pz.evaluate(() => { const n = document.getElementById('noCo'); return !n.hidden && n.getBoundingClientRect().width > 100; }));
  await shot(pz, 'no-company-390.png');
  await pz.context().close();
} catch (e) {
  bad++; console.log('FAIL exception: ' + String(e && e.stack || e).slice(0, 600));
} finally {
  await browser.close(); server.close();
}
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exitCode = bad ? 1 : 0;
