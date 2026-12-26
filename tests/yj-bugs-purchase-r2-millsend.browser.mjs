// YJP2 bug checks: Send to Mill from the grey inward list must open the mill challan popup with that lot's TPs visible.
// Made-up data only. Run: node tests/yj-bugs-purchase-r2-millsend.browser.mjs
import { makeYj, openYj, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';
const OUT = process.env.YJ_SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-hunt/purchase-r2';
const yj = await makeYj(); const { S } = yj;
const D = calc.addDays(TODAY, -40);
const lotA = await yj.fx.lot({ tps: [5025, 4975], rate: 3200, date: D, lot_no: 'LOTGRAY-R2-A' });
const lotB = await yj.fx.lot({ tps: [100000], rate: 3200, date: D, lot_no: 'LOTGRAY-R2-B' });
eq(lotA.lot_no || 'LOTGRAY-R2-A', 'LOTGRAY-R2-A');

await test('YJP2-001 Send to Mill on a grey lot shows that lot TP rows in the mill challan popup', async () => {
  const b = await openYj(yj, { route: 'fabric/grey' });
  await b.page.click(`[data-act="millnew"][data-id="${lotA.id}"]`);
  await b.page.waitForSelector('dialog.yjdlg[open] .yjgrid');
  await b.page.waitForTimeout(200);
  const shown = await b.page.locator('dialog [data-tplist] tr[data-lotrow="LOTGRAY-R2-A"]:not([hidden])').count();
  await b.shot(OUT + '/yjp2-001-send-to-mill.png', { full: false });
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  eq(shown, 2, 'TP rows of the sent lot visible');
  const picked = await b.page.locator('dialog [data-tplist] tr[data-lotrow="LOTGRAY-R2-A"] input[data-tpchk]:checked').count();
  eq(picked, 2, 'TP rows of the sent lot are pre-selected');
  await b.close();
});

await test('YJP2-001 the other lot TP rows stay hidden when a lot is sent', async () => {
  const b = await openYj(yj, { route: 'fabric/grey' });
  await b.page.click(`[data-act="millnew"][data-id="${lotA.id}"]`);
  await b.page.waitForSelector('dialog.yjdlg[open] .yjgrid');
  await b.page.waitForTimeout(200);
  const other = await b.page.locator('dialog [data-tplist] tr[data-lotrow="LOTGRAY-R2-B"]:not([hidden])').count();
  eq(other, 0, 'TP rows of another lot hidden');
  await b.close();
});

done();
