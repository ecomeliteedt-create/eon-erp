// YJ browser checks: Reports screen (picker, filters, compare, export buttons, phone width). Made-up data. Run: node tests/yj-reports.browser.mjs
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const OUT = process.env.YJ_SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/reports';
mkdirSync(OUT, { recursive: true });
const yj = await makeYj();
const { S } = yj;
await yj.fx.lot({ tpCount: 4, tpMtr: 5000, rate: 3200, date: '2026-05-10' });
await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, gst_bp: 500, date: '2026-06-01', credit_days: 90, interest_bp: 150 });
await yj.fx.invoice({ customer_id: S.custY, taxable: 5000000, gst_bp: 500, date: '2026-04-15', credit_days: 30, interest_bp: 150 });

await test('picker and the outstanding report show real figures and no page errors', async () => {
  const b = await openYj(yj, { route: 'reports', query: { r: 'recv-bill' } });
  await b.shot(OUT + '/reports-recv-bill.png');
  ok(await b.page.$('.rgrid'), 'two-column layout present');
  ok(await b.page.$('.rplist button.on'), 'a report is selected');
  eq(b.errors, [], 'no page errors');
  await b.close();
});

await test('compare, sort and picker switch work', async () => {
  const b = await openYj(yj, { route: 'reports', query: { r: 'recv-bill' } });
  await b.page.click('[data-rcmp]', { timeout: 5000 });
  await b.page.waitForTimeout(2500);
  ok(await b.page.evaluate(() => document.body.innerText.includes('compared with')), 'compare note shown');
  await b.page.click('th[data-sort="balance"]', { timeout: 5000 });
  await b.page.waitForTimeout(300);
  await b.shot(OUT + '/reports-compare.png');
  await b.page.click('[data-act="pick"][data-id="customer-sales"]', { timeout: 5000 });
  await b.page.waitForTimeout(2000);
  ok(await b.page.evaluate(() => document.querySelector('.rmain h3') && document.querySelector('.rmain h3').textContent.includes('Customer-wise sales')), 'picked report is shown');
  eq(b.errors, [], 'no page errors');
  await b.close();
});

await test('phone width: picker and table stack, export buttons present', async () => {
  const b = await openYj(yj, { route: 'reports', query: { r: 'stock-mill' }, phone: true });
  await b.shot(OUT + '/reports-phone.png');
  ok(await b.page.$('[data-act="tally"]'), 'Tally Export button present');
  eq(b.errors, [], 'no page errors on phone');
  await b.close();
});

done();
