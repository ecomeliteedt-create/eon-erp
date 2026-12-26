// YJP3 bug check (browser): WhatsApp reminder for all pending lots goes to one weaver, so it must count only that weaver's lots.
// Made-up data only. Run: node tests/yj-bugs-purchase-r3-reminder.browser.mjs
import { makeYj, openYj, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';
const yj = await makeYj(); const { S } = yj;
const D = calc.addDays(TODAY, -20);
await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: D, lot_no: 'LOTGRAY-R3-WA-1' });
await yj.fx.lot({ tps: [5000], rate: 3200, date: D, lot_no: 'LOTGRAY-R3-WA-2', weaver_id: S.weaverB });

await test('YJP3-012 reminder for all pending lots counts only the lots of the weaver it is sent to', async () => {
  const b = await openYj(yj, { route: 'purchase/bills' });
  let opened = null;
  b.page.on('popup', p => { opened = p.url(); p.close().catch(() => {}); });
  await b.page.evaluate(() => { window.open = (u) => { window.__wa = u; return null; }; });
  await b.page.click('.sp button[data-act="wa"]');
  await b.page.waitForSelector('dialog.yjdlg[open] [data-msg]');
  const head = await b.page.locator('dialog.yjdlg[open] .head2 p.note').innerText();
  const wa = await b.page.evaluate(() => window.__wa || null);
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  ok(/ 1 lot\./.test(head), 'dialog counts the lots of the weaver it goes to (1), got: ' + head);
  await b.close();
});

done();
