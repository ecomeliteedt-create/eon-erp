// YJP3 bug check (browser): New Mill Bill takes the GST % of the challan's process, not a fixed 5%. Made-up data only.
// Run: node tests/yj-bugs-purchase-r3-millbill.browser.mjs
import { makeYj, openYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';
const OUT = process.env.YJ_SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-hunt/purchase-r3';
const yj = await makeYj(); const { S, db } = yj;
const c = yj.c();
// the process of the challan carries 12% GST (the seed process has 5%)
await core.batch(db, [core.upd(c, 'yj_processes', S.procRfd, { gst_bp: 1200 })]);
const lot = await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: calc.addDays(TODAY, -30), lot_no: 'LOTGRAY-R3-MB-1' });
await yj.fx.millChallan({ lot, mill_id: S.millM1, rate: 800 });

await test('YJP3-011 New Mill Bill: GST % is the process GST of the challan (12%), not 5%', async () => {
  const b = await openYj(yj, { route: 'fabric/mill-bills' });
  await b.page.click('button[data-act="newbill"]');
  await b.page.waitForSelector('dialog.yjdlg[open] [name=mill_id]', { state: 'attached' });
  await b.page.evaluate(m => YJ.pickValue(document.querySelector('dialog.yjdlg[open]'), 'mill_id', m), S.millM1);
  await b.page.waitForSelector('dialog.yjdlg[open] [data-chs] input[name=on]', { timeout: 15000 });
  await b.page.waitForTimeout(300);
  await b.shot(OUT + '/yjp3-011-mill-bill-gst.png', { full: false });
  eq(await b.page.inputValue('dialog.yjdlg[open] [name=gst_bp]'), '12.00', 'GST prefilled from the process');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

done();
