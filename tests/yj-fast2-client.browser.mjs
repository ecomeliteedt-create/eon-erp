// Yamuna Ji speed, second pass (the page): asking ahead, one ask per address, screens asked again after a save, the ping that
// keeps saved screens usable, Settings lists shown at once, long tables drawn in parts. Made-up data.
// node tests/yj-fast2-client.browser.mjs
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
for (let i = 0; i < 60; i++) await yj.fx.lot({ challan_no: 'CH-' + String(i).padStart(3, '0') });
const b = await openYj(yj, { route: 'fabric/grey' }), page = b.page;
const sleep = ms => page.waitForTimeout(ms);
const text = () => page.evaluate(() => document.querySelector('#yjview').innerText);
const hash = h => page.evaluate(x => { location.hash = x; }, h);
const has = t => page.waitForFunction(x => document.querySelector('#yjview').innerText.includes(x), t, { timeout: 8000 });
const settled = () => page.waitForFunction(() => document.querySelector('#yjview .yjscreen') && !document.querySelector('#yjview .yjload'), null, { timeout: 8000 });
// every call the page makes, and slow answers when asked for
let slow = 0; const asked = [];
await page.route('**/api/yj/**', async r => { const u = new URL(r.request().url()); asked.push(r.request().method() + ' ' + u.pathname.slice(8) + u.search); if (slow) await new Promise(f => setTimeout(f, slow)); await r.continue(); });
const count = part => asked.filter(a => a.startsWith('GET ' + part)).length;

await test('the pointer on a menu link asks for that screen; the click then shows it without a second ask', async () => {
  await has('CH-000'); asked.length = 0;
  const link = await page.$('#yjbar a[href="#yamuna/sales/orders"], #yjbar [data-go="sales/orders"]');
  if (link && await link.isVisible()) await link.hover(); else await page.evaluate(() => window.YJ.ahead('#yamuna/sales/orders'));
  await sleep(500); eq(count('sales-orders'), 1, 'asked ahead');
  slow = 1500; // if the click asked again, the grey bars would show for 1.5 s
  await hash('#yamuna/sales/orders'); await sleep(250);
  ok(!(await page.$('#yjview .yjload')), 'no waiting bars'); ok((await text()).includes('Sales Order') || (await text()).includes('order'), 'the screen is drawn');
  eq(count('sales-orders'), 1, 'not asked twice'); slow = 0;
});
await test('the click while the answer is still on its way waits for that same answer (one ask)', async () => {
  asked.length = 0; slow = 600;
  await page.evaluate(() => window.YJ.ahead('#yamuna/fabric/rfd')); await sleep(100);
  await hash('#yamuna/fabric/rfd'); await settled(); eq(count('rfd?'), 1); slow = 0;
});
await test('two asks for the same address at the same moment are one call, and each gets its own copy', async () => {
  asked.length = 0;
  const r = await page.evaluate(async () => { const [a, b] = await Promise.all([window.YJ.get('qualities'), window.YJ.get('qualities')]); a.rows.push('x'); return [a.rows.length, b.rows.length]; });
  eq(count('qualities'), 1); eq(r[0], r[1] + 1);
});
await test('asking ahead keeps to the rights: a screen the person may not open is not asked for', async () => {
  const g = await openYj(yj, { route: 'fabric/grey', who: 'godown' }), got = [];
  await g.page.route('**/api/yj/**', async r => { got.push(new URL(r.request().url()).pathname); await r.continue(); });
  await g.page.evaluate(() => { window.YJ.ahead('#yamuna/finance/receipts'); window.YJ.ahead('#yamuna/settings/admin'); }); await g.page.waitForTimeout(400);
  eq(got.filter(p => /receipts|admin/.test(p)), []); ok(!g.errors.length, g.errors.join(' | '));
  await g.page.unrouteAll({ behavior: 'ignoreErrors' }); await g.close();
});
await test('after a save the screens seen last are asked again by themselves: going back shows the new figures at once, never the old', async () => {
  await hash('#yamuna/fabric/grey'); await settled(); await has('CH-000');
  await hash('#yamuna/job/out'); await settled();
  await yj.fx.lot({ challan_no: 'CH-NEW-AFTER-SAVE' });
  asked.length = 0;
  await page.evaluate(() => window.YJ.post('grey/none/rack', {}).catch(() => {})); // any save, even a refused one
  await sleep(1500); eq(count('grey?'), 1, 'grey asked again in the background');
  slow = 1500; await hash('#yamuna/fabric/grey'); await sleep(250);
  const now = await text(); ok(now.includes('CH-NEW-AFTER-SAVE'), 'figures from after the save, at once'); ok(!(await page.$('#yjview .yjload')));
  slow = 0; await sleep(1700);
});
await test('while the company is open and in use the page pings; a ping keeps saved screens usable and reads no list', async () => {
  asked.length = 0;
  await page.evaluate(() => { window.YJ.beatMs = 500; }); await page.mouse.click(5, 5);
  await page.waitForFunction(() => true, null, { timeout: 1000 }); await sleep(6500);
  ok(count('ping') >= 1, 'a ping went out'); eq(asked.filter(a => !a.startsWith('GET ping')), []);
  await page.evaluate(() => { window.YJ.beatMs = 20000; });
});
await test('Settings lists seen before are shown at once; the Settings forms always wait for the server', async () => {
  await hash('#yamuna/settings/parties'); await settled(); await hash('#yamuna/settings/company'); await settled(); await hash('#yamuna/fabric/grey'); await settled();
  slow = 1200;
  await hash('#yamuna/settings/parties'); await sleep(200); ok(!(await page.$('#yjview .yjload')), 'party list at once');
  await sleep(1500);
  await hash('#yamuna/settings/company'); await sleep(200); ok(await page.$('#yjview .yjload'), 'company form waits');
  slow = 0; await settled();
});
await test('a long table: the first rows at once, the rest right after, the same rows in the same order', async () => {
  await hash('#yamuna/job/out'); await settled();
  const rowsOf = () => page.evaluate(() => [...document.querySelectorAll('#yjview .yjtbl tbody')[0].querySelectorAll('tr')].map(tr => tr.innerText));
  await page.evaluate(() => { window.YJ.tableFirst = 100000; }); await hash('#yamuna/fabric/grey'); await settled(); await sleep(300);
  const whole = await rowsOf(); ok(whole.length >= 60, 'rows ' + whole.length);
  await hash('#yamuna/job/out'); await settled();
  await page.evaluate(() => { window.YJ.tableFirst = 20; window.YJ.tablePart = 15; }); await hash('#yamuna/fabric/grey'); await settled();
  await page.waitForFunction(() => !document.querySelector('#yjview .yjtbl[data-more]'), null, { timeout: 5000 });
  eq(await rowsOf(), whole);
  await page.evaluate(() => { window.YJ.tableFirst = 200; window.YJ.tablePart = 400; });
});
await test('no page errors', async () => { ok(!b.errors.length, b.errors.join(' | ')); });
await page.unrouteAll({ behavior: 'ignoreErrors' }); await b.close();
done();
