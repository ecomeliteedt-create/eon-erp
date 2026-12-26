// Company tabs in Admin > Roles & rights, and Yamuna Ji with ticked screens, in a real browser (made-up data only).
// Run: [SHOTS=dir] node tests/yj-rights.browser.mjs
import { makeYj, serveYj, openYj } from './yj-harness.mjs';
const { YJR } = await import('../yj/perm.js');

let bad = 0, n = 0;
const check = (name, cond, extra = '') => { n++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  ' + JSON.stringify(extra))); if (!cond) bad++; };
const SHOTS = process.env.SHOTS || '';
const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');

const yj = await makeYj(), { app } = yj;
await yj.fx.lot({ lot_no: 'LOT-DEMO' });
app.seed('ops', 'sup', { name: 'Demo Super', role: 'super' });
const yjT = { money: false, s: { dashboard: 'v', 'fabric/grey': 'va', 'fabric/mill': 'v', 'inventory/finish': 'v' } };
app.seed('roles', 'r_gate', { name: 'Demo Gate', rights: { dashboard: 'v', chat: 'v', store: '', returns: '' }, money: false, export: true, yj: yjT });
app.seed('ops', 'gate', { name: 'Demo Gate User', role: 'r_gate', cos: ['yamuna', 'chat', 'tasks'] });

const srv = await serveYj(yj), browser = await chromium.launch();
async function admin(phone) {
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1890, height: 960 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, extraHTTPHeaders: { 'x-dev-user': 'sup' } });
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e.message).slice(0, 300)));
  await page.goto(`http://127.0.0.1:${srv.port}/#admin/roles`);
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await page.click('text=Continue →', { timeout: 1500 }); } catch (_) {}
  await page.evaluate(() => { location.hash = '#admin/roles'; });
  await page.waitForSelector('#rlEdit [data-rltab]', { timeout: 20000 });
  const shot = async (name, sel) => { if (!SHOTS) return; if (sel) await page.locator(sel).screenshot({ path: `${SHOTS}/${name}.png` }); else await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
  return { page, errors, ctx, shot };
}
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const phone of [false, true]) {
  const d = phone ? 'phone' : 'desktop', a = await admin(phone), p = a.page;
  await p.click('[data-rl="r_gate"]');
  check(d + ': four company tabs', (await p.$$eval('#rlEdit [data-rltab]', x => x.map(b => b.textContent.trim()))).join('|') === 'EON|EDP|Yamuna Ji|Chat');
  check(d + ': EON tab has no EDP or Chat row', await p.$$eval('#rlEdit table.rlm tbody tr td:first-child', x => !x.some(t => /EDP|^Chat/.test(t.textContent))));
  await a.shot(d + '-1-eon', '#rlEdit');
  await p.click('[data-rltab="edp"]'); check(d + ': EDP tab has its one right', (await p.$$('#rlEdit [data-rk="edp"]')).length === 3); await a.shot(d + '-2-edp', '#rlEdit');
  await p.click('[data-rltab="yj"]');
  check(d + ': Yamuna Ji lists every screen', (await p.$$('#rlEdit [data-yrow]')).length === YJR.SCREENS.length);
  check(d + ': ticks of the role are shown', await p.isChecked('#rlEdit [data-yk="fabric/grey"][data-ya="a"]') && !(await p.isChecked('#rlEdit [data-ymoney]')));
  check(d + ': a ticked box looks ticked', await p.$eval('#rlEdit [data-yk="fabric/grey"][data-ya="a"]', e => getComputedStyle(e).appearance !== 'none' || getComputedStyle(e).backgroundImage.includes('svg')));
  check(d + ': money screens locked without money', await p.isDisabled('#rlEdit [data-yk="finance/receipts"][data-ya="v"]'));
  check(d + ': says who has the company', /1 of 1/.test(await p.textContent('#rlEdit .rlco')));
  check(d + ': no sideways page scroll', (await overflow(p)) <= 1, await overflow(p));
  await a.shot(d + '-3-yamuna', '#rlEdit');
  if (SHOTS) { await p.locator('#rlEdit .rltabs').evaluate(e => e.scrollIntoView({ block: 'start' })); await p.evaluate(() => scrollBy(0, -130)); await a.shot(d + '-3-yamuna-screen'); }
  if (!phone) {
    await p.check('#rlEdit [data-ymoney]'); await p.check('#rlEdit [data-yk="finance/receipts"][data-ya="a"]');
    check('adding also ticks view', await p.isChecked('#rlEdit [data-yk="finance/receipts"][data-ya="v"]'));
    await p.click('#rlSave'); await p.waitForTimeout(900);
    const saved = app.doc('roles', 'r_gate');
    check('saved on the role', saved.yj && saved.yj.money === true && saved.yj.s['finance/receipts'] === 'va' && saved.yj.s['fabric/grey'] === 'va', saved.yj);
    check('EON rights untouched by a Yamuna save', saved.rights.dashboard === 'v' && saved.rights.chat === 'v' && saved.money === false, saved);
    app.DB.raw.prepare("UPDATE docs SET data=? WHERE col='roles' AND id='r_gate'").run(JSON.stringify({ ...saved, yj: yjT }));
    await p.click('[data-rl="staff"]'); await p.click('[data-rltab="yj"]');
    check('a role never set says "Not set yet"', /Not set yet/.test(await p.textContent('#rlEdit')));
    await a.shot(d + '-4-notset', '#rlEdit');
    await p.click('#rlYjSet');
    check('setting it starts from what they have today', (await p.isChecked('#rlEdit [data-ymoney]')) && (await p.isChecked('#rlEdit [data-yk="settings/parties"][data-ya="d"]')));
    await p.click('#rlNew'); await p.click('[data-rltab="yj"]');
    check('a new role starts unticked', (await p.$$eval('#rlEdit [data-yk]', x => x.filter(i => i.checked).length)) === 0);
  }
  if (!phone) { await p.reload(); await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 }); try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {} }
  await p.evaluate(() => { location.hash = '#admin/chk'; }); await p.waitForSelector('#ckWho', { state: 'visible' });
  await p.selectOption('#ckWho', 'gate'); await p.waitForSelector('#ckOne table.yjm');
  check(d + ': Check access shows Yamuna Ji ticks', /From the ticks of the role Demo Gate/.test(await p.textContent('#ckOne')) && (await p.$$('#ckOne table.yjm .ckok')).length === 5);
  await a.shot(d + '-5-check', '#ckOne');
  check(d + ': no page errors', !a.errors.length, a.errors);
  await a.ctx.close();
}
await browser.close(); await srv.close();

for (const phone of [false, true]) {
  const d = phone ? 'phone' : 'desktop';
  const s = await openYj(yj, { who: 'gate', route: 'fabric/grey', phone, width: 1890, height: 960, scale: 2 }), p = s.page;
  const seen = await p.$$eval('#yjtabs a, .comenu a', x => [...new Set(x.filter(e => e.offsetParent).map(e => e.textContent.trim()))]);
  check(d + ': only groups with a ticked screen', !seen.some(t => /Sales|Purchase|Finance|Reports|Job/.test(t)) && seen.some(t => /Fabric/.test(t)), seen);
  const acts = () => p.$$eval('#yjview button[data-act]', x => x.filter(e => e.offsetParent).map(e => e.dataset.act));
  const g = await acts();
  check(d + ': may add grey', g.includes('lotnew') || g.includes('new'), g);
  check(d + ': no edit / bill / mill buttons', !g.some(x => ['lotedit', 'attach', 'mill', 'millnew', 'edit', 'cancel', 'unbill'].includes(x)), g);
  if (SHOTS) await s.shot(`${SHOTS}/${d}-6-gate-user.png`, { full: false });
  await s.go('inventory/finish'); const f = await acts();
  check(d + ': view-only screen has no action buttons', !f.some(x => ['challan', 'job', 'sample', 'transfer', 'grade', 'new'].includes(x)), f);
  await p.evaluate(() => { location.hash = '#yamuna/finance/receipts'; }); await p.waitForTimeout(700);
  check(d + ': a screen not ticked says so', /no right to open/.test(await p.textContent('#yjview')));
  check(d + ': no page errors', !s.errors.length, s.errors);
  await s.close();
}
console.log(`\n${n - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
