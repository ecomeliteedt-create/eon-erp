// Party picker (EDP Daily Report) and the Parties screen (Settings menu): browser checks on the real page in local mode
// (no server: data is in this browser only). Made-up party names only.
// Run: PLAYWRIGHT_MJS=/opt/node22/lib/node_modules/playwright/index.mjs node --no-warnings tests/party-ui.browser.mjs
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const { chromium } = await import(process.env.PLAYWRIGHT_MJS || 'playwright');
const ROOT = process.env.PUBLIC_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'); // PUBLIC_DIR: run against a built copy
const SHOTS = process.env.SHOTS || path.join(process.env.TMPDIR || '/tmp', 'party-ui-shots');
fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')');

// the static site. The app's data layer is a small in-memory stand-in (window.claude, set before the page scripts run); no server.
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  const f = path.join(ROOT, u === '/' ? 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('nf'); }
  const ext = path.extname(f), ct = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream';
  r.writeHead(200, { 'content-type': ct }); fs.createReadStream(f).pipe(r);
});
await new Promise(res => srv.listen(0, '127.0.0.1', res));
const BASE = `http://127.0.0.1:${srv.address().port}/`;

const SEED = { ops: { 'op-admin': { id: 'op-admin', name: 'Admin Demo', role: 'admin', active: true } }, settings: { main: {
  customers: ['Asha Traders', 'Anand Fabrics', 'Amar Stores', 'Arya Prints', 'Anil Garments', 'Aakash Mills', 'Ananya Cloth', 'Bala Textiles'],
  vendors: ['Chitra Prints', 'Chandan Dyes'], generalParties: ['Dev Garments'] } } };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e.message || e)));
await page.addInitScript(seed => {
  const store = JSON.parse(seed); window.__erpStore = store; const lis = {};
  sessionStorage.setItem('erpSess', JSON.stringify({ k: 'op', id: 'op-admin', at: Date.now() }));
  const snap = col => ({ metadata: { fromCache: false, hasPendingWrites: false }, docs: Object.entries(store[col] || {}).map(([id, d]) => ({ id, exists: true, data: () => JSON.parse(JSON.stringify(d)) })) });
  const emit = col => (lis[col] || []).forEach(cb => cb(snap(col)));
  const db = { collection: col => ({
    doc: id => ({ set: async d => { (store[col] = store[col] || {})[id] = JSON.parse(JSON.stringify(d)); emit(col); },
      delete: async () => { delete (store[col] || {})[id]; emit(col); }, get: async () => ({ exists: !!(store[col] || {})[id], data: () => (store[col] || {})[id] }) }),
    onSnapshot: cb => { (lis[col] = lis[col] || []).push(cb); setTimeout(() => cb(snap(col)), 0); return () => {}; } }) };
  const user = { canEdit: async () => true, can: async () => true, isOwner: async () => true, id: async () => 'u-admin' };
  const api = { use: async n => (n === 'db' ? db : n === 'user' ? user : null) };
  Object.defineProperty(window, 'claude', { configurable: true, get: () => api, set: () => {} });
}, JSON.stringify(SEED));
await page.goto(BASE, { waitUntil: 'load' });
await page.waitForFunction(() => document.querySelector('#bnav, #stkNav, #setBtn') && !document.body.classList.contains('boot'), null, { timeout: 15000 });
await page.evaluate(() => { location.hash = '#edp'; });
await page.waitForSelector('#edpSeg', { state: 'visible', timeout: 15000 });
// the stub has no connection status: the banner that says so is hidden here
await page.addStyleTag({ content: '#status{display:none!important}' });
await page.click('#edpSeg [data-edp="dr"]');
await page.waitForSelector('#edpRows [data-ri="0"] input[data-rf="party"]', { timeout: 15000 });

const row = 'input[data-rf="party"]';
// the names offered (the add line, which starts with ＋, is not a suggestion)
const opts = async () => (await page.$$eval('#ptPop [data-pi]', els => els.map(e => e.textContent))).filter(x => !x.startsWith('＋'));
const addLine = () => page.$$eval('#ptPop [data-pi]', els => els.map(e => e.textContent).filter(x => x.startsWith('＋')));
const popOpen = () => page.$eval('#ptPop', p => !p.hidden).catch(() => false);
const typeIn = async (sel, text) => { await page.click(sel); await page.fill(sel, ''); await page.type(sel, text); };

// 1. focusing an empty party box shows at most 6 names
await page.click(`#edpRows [data-ri="0"] ${row}`);
ok(await popOpen(), 'dropdown opens on the empty party box');
const first = await opts();
ok(first.length >= 1 && first.length <= 6, 'at most 6 suggestions when empty (got ' + first.length + ')');

// 2. a letter filters by its first letters
await typeIn(`#edpRows [data-ri="0"] ${row}`, 'A');
let o = await opts();
await page.screenshot({ path: path.join(SHOTS, 'edp-dropdown.png') });
ok(o.length === 6, 'six suggestions for A (got ' + o.length + ')');
ok(o.every(x => x.startsWith('A')), 'every suggestion starts with A: ' + o.join(' | '));
ok(!o.some(x => x.includes('Bala')), 'Bala is not shown for A');

// 3. two letters narrow it
await page.fill(`#edpRows [data-ri="0"] ${row}`, '');
await page.type(`#edpRows [data-ri="0"] ${row}`, 'An');
o = await opts();
eq(o, ['Anand Fabrics', 'Ananya Cloth', 'Anil Garments'], 'An narrows to three names');
eq(await addLine(), ['＋ Add “An” as a Sale party'], 'and offers An as a new party');

// 4. keyboard: arrow down then Enter picks the second
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
eq(await page.$eval(`#edpRows [data-ri="0"] ${row}`, e => e.value), 'Ananya Cloth', 'arrow and Enter pick the second name');
ok(!(await popOpen()), 'dropdown closes after a pick');

// 5. a name that is not in the list: the first line adds it
await page.click('#edpRowAdd');
await page.waitForSelector(`#edpRows [data-ri="1"] ${row}`);
await page.click(`#edpRows [data-ri="1"] ${row}`);
await page.type(`#edpRows [data-ri="1"] ${row}`, 'Zq Demo');
o = await opts();
eq(o, [], 'no name starts with Zq');
eq(await addLine(), ['＋ Add “Zq Demo” as a Sale party'], 'the add line is offered');
await page.click('#ptPop [data-pi="0"]');
await page.waitForTimeout(200);
const stored = await page.evaluate(() => window.__erpStore.settings.main.customers);
ok(stored.includes('Zq Demo'), 'the new sale party is saved in the list: ' + stored.join(', '));
eq(await page.$eval(`#edpRows [data-ri="1"] ${row}`, e => e.value), 'Zq Demo', 'the row takes the new name');
await page.screenshot({ path: path.join(SHOTS, 'edp-picker.png') });

// 6. the purchase row uses the purchase list (vendors) and general names
await page.click('#edpPur [data-pi="0"] input[data-pf="party"]');
o = await opts();
ok(o.includes('Chitra Prints') && o.includes('Dev Garments') && !o.includes('Asha Traders'), 'purchase row: vendors and general only: ' + o.join(' | '));

// 7. Parties screen from the Settings menu: add to the purchase list, rename a sale party
await page.click('#setBtn');
await page.click('#ptBtn');
await page.waitForSelector('#ptDlg[open]', { timeout: 5000 });
await page.fill('[data-ptnew="ven"]', 'Esha Dyeing');
await page.click('[data-ptadd="ven"]');
await page.waitForTimeout(200);
const ptText = await page.textContent('#ptBody');
ok(ptText.includes('Esha Dyeing'), 'added purchase party is listed in Parties');
await page.click('[data-ptren="cus|0"]');
await page.fill('[data-pte]', 'Asha Traders Pvt');
await page.click('[data-ptsave="cus|0"]');
await page.waitForTimeout(200);
const after = await page.evaluate(() => window.__erpStore.settings.main);
ok(after.vendors.includes('Esha Dyeing'), 'purchase list saved');
eq(after.customers[0], 'Asha Traders Pvt', 'the sale party is renamed in place');
ok(!after.customers.includes('Asha Traders'), 'the old spelling is gone from the list');
// duplicate is refused
await page.fill('[data-ptnew="gen"]', 'dev garments');
await page.click('[data-ptadd="gen"]');
ok((await page.textContent('#ptErr')).includes('already in the list'), 'duplicate general party refused');
// no delete control on this screen
ok(!(await page.$('#ptBody button:has-text("Delete")')), 'no delete control');
await page.screenshot({ path: path.join(SHOTS, 'parties.png') });
await page.click('#ptClose');

ok(errors.length === 0, 'no page errors: ' + errors.join(' | '));

await browser.close();
srv.close();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
