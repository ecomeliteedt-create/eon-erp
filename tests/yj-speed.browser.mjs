// Saved screens: shown at once, refreshed behind, and never shown again after a save or a change of rights.
// node tests/yj-speed.browser.mjs
import { makeYj, openYj, test, ok, eq, done } from './yj-harness.mjs';

const yj = await makeYj();
await yj.fx.lot({ challan_no: 'CH-FIRST' });
const b = await openYj(yj, { route: 'fabric/grey' }), page = b.page;
const sleep = ms => page.waitForTimeout(ms);
const text = () => page.evaluate(() => document.querySelector('#yjview').innerText);
const hash = h => page.evaluate(x => { location.hash = x; }, h);
const has = t => page.waitForFunction(x => document.querySelector('#yjview').innerText.includes(x), t, { timeout: 8000 });
// slow answers, so that what is on the screen before the server answers can be seen
let slow = 0;
await page.route('**/api/yj/**', async r => { if (slow) await new Promise(f => setTimeout(f, slow)); await r.continue(); });
const leaveAndReturn = async () => { await hash('#yamuna/job/out'); await sleep(slow + 600); await hash('#yamuna/fabric/grey'); await sleep(150); };

await test('a screen seen before is shown at once and then refreshed', async () => {
  await has('CH-FIRST');
  await yj.fx.lot({ challan_no: 'CH-OTHER-USER' }); // somebody else saved
  slow = 1200;
  await leaveAndReturn();
  const now = await text(); ok(now.includes('CH-FIRST'), 'saved rows at once'); ok(!now.includes('CH-OTHER-USER'));
  await has('CH-OTHER-USER');
  slow = 0;
});
await test('after a save nothing saved earlier is shown', async () => {
  await yj.fx.lot({ challan_no: 'CH-AFTER-SAVE' });
  // (the screens seen last are asked again by themselves after a save, see tests/yj-fast2-client.browser.mjs; that is switched off
  // here, so that this test shows what is on the screen when no new answer has come yet)
  await page.evaluate(() => { window.__afterSave = window.YJ.afterSave; window.YJ.afterSave = null; });
  await page.evaluate(() => window.YJ.post('grey/none/rack', {}).catch(() => {})); // any save, even a refused one
  slow = 1200;
  await leaveAndReturn();
  ok(!(await text()).includes('CH-FIRST'), 'skeleton, not old rows'); ok(await page.$('#yjview .yjload'));
  await has('CH-AFTER-SAVE'); slow = 0;
  await page.evaluate(() => { window.YJ.afterSave = window.__afterSave; });
});
await test('EON drawing the tab again does not blank the screen', async () => {
  slow = 800;
  await page.evaluate(() => renderTab()); await sleep(100);
  ok((await text()).includes('CH-FIRST')); ok(!(await page.$('#yjview .yjload')));
  await sleep(1200); slow = 0;
});
await test('newer data does not replace the screen under an open popup', async () => {
  await yj.fx.lot({ challan_no: 'CH-POPUP' });
  await page.evaluate(() => { window.YJ.dialog('<div class="dlg"><button data-close>x</button></div>'); renderTab(); });
  await sleep(900); ok(!(await text()).includes('CH-POPUP'));
  await page.evaluate(() => window.YJ.closeDialog()); await has('CH-POPUP');
});
await test('a role changed on the server drops the saved screens (money is not shown again)', async () => {
  const a = await openYj(yj, { route: 'fabric/grey', who: 'acc' }), pg = a.page;
  const seen = () => pg.evaluate(() => document.querySelector('#yjview').innerText);
  const to = async h => { await pg.evaluate(x => { location.hash = x; }, h); };
  await pg.waitForFunction(() => /Rate/i.test(document.querySelector('#yjview').innerText));
  await to('#yamuna/job/out'); await pg.waitForTimeout(600);
  yj.db.raw.prepare("UPDATE yj_users SET role='godown' WHERE op='yjacc'").run();
  await to('#yamuna/sales/orders'); await pg.waitForTimeout(900); // any answer carries the new stamp
  await pg.route('**/api/yj/grey?**', async r => { await new Promise(f => setTimeout(f, 1200)); await r.continue(); });
  await to('#yamuna/fabric/grey'); await pg.waitForTimeout(200);
  ok(!/Rate/i.test(await seen()), 'the old money screen is not shown'); ok(await pg.$('#yjview .yjload'));
  await pg.waitForFunction(() => !document.querySelector('#yjview .yjload'), null, { timeout: 8000 });
  ok(!/Rate/i.test(await seen()));
  ok(!a.errors.length, a.errors.join(' | '));
  await pg.unrouteAll({ behavior: 'ignoreErrors' }); await a.close();
});
await test('after a quiet spell nothing saved is shown before the server has answered', async () => {
  await hash('#yamuna/fabric/grey'); await has('CH-FIRST');
  await page.evaluate(() => { window.YJ.trustMs = 0; });
  slow = 1200; await leaveAndReturn();
  ok(await page.$('#yjview .yjload')); await has('CH-FIRST'); slow = 0;
});
eq(b.errors.length, 0, b.errors.join(' | '));
await page.unrouteAll({ behavior: 'ignoreErrors' });
await b.close();
done();
