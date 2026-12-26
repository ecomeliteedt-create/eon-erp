// YJ browser checks: dashboard-admin screens (Dashboard, Tax & Rules, Admin Panel). Made-up data. Run: node tests/yj-dashboard-admin.browser.mjs
import { makeYj, openYj, test, eq, ok, done, TODAY } from './yj-harness.mjs';
import path from 'node:path';

const SHOTS = process.env.YJ_SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/dashboard-admin';
const yj = await makeYj();
const lot = await yj.fx.lot({ tpCount: 4, tpMtr: 5000, rate: 3200 });
await yj.fx.millChallan({ lot, rate: 800, allowed_bp: 600 });
await yj.fx.rolls({ count: 2, mtr: 10000, cost_rate: 4444 });
await yj.fx.invoice({ customer_id: yj.S.custX, taxable: 10000000, gst_bp: 500, date: TODAY, credit_days: 90 });
await yj.fx.invoice({ customer_id: yj.S.custY, taxable: 5000000, gst_bp: 500, date: '2026-01-01', credit_days: 30 });

const b = await openYj(yj, { route: 'dashboard' });
await test('dashboard: 13 cards, alerts and top overdue draw with no console errors', async () => {
  const n = await b.page.locator('#yjview .yjdash .kpi').count();
  eq(n, 13);
  ok(await b.page.locator('#yjview .dgrid table').count() >= 2, 'two tables');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
});
await test('dashboard: the period dropdown redraws the figures', async () => {
  await b.page.click('#yjPerBtn'); await b.page.click('[data-per="Last Year"]');
  await b.page.waitForTimeout(400);
  eq(await b.page.locator('#yjview .yjdash .kpi').count(), 13);
  eq(b.errors.length, 0);
});
await b.go('dashboard');
await b.shot(path.join(SHOTS, 'dashboard-1440.png'));
await test('dashboard: a card opens its screen', async () => {
  await b.page.locator('#yjview .yjdash .kpi').first().click();
  await b.page.waitForTimeout(300);
  ok((await b.page.url()).includes('#yamuna/sales/invoices'), 'Sales card opens sales invoices');
});
await b.go('settings/tax-rules');
await b.shot(path.join(SHOTS, 'tax-rules-1440.png'));
await test('tax & rules: draws with the settings and the TDS table', async () => {
  ok(await b.page.locator('#rulesForm input[name=default_credit_days]').count() === 1);
  ok(await b.page.locator('#yjview table').count() >= 2, 'rules tables drawn');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
});
await b.go('settings/admin');
await b.shot(path.join(SHOTS, 'admin-users-1440.png'));
await b.go('settings/admin', {}); 
await test('admin panel: tabs switch and draw; no console errors', async () => {
  for (const tab of ['lock', 'log', 'years', 'opening', 'backup', 'roles', 'users']) {
    await b.page.click(`.adm-tabs [data-seg="${tab}"]`); await b.page.waitForTimeout(350);
    ok(await b.page.locator('#yjview .yjscreen').count() === 1);
    await b.page.waitForFunction(() => !/Loading/.test(document.querySelector('#yjview .yjscreen').textContent), null, { timeout: 8000 });
    ok(await b.page.locator('#yjview table, #yjview .card.pad').count() >= 1, tab + ' drew');
  }
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
});
await b.page.click('.adm-tabs [data-seg="log"]'); await b.page.waitForTimeout(300);
await b.shot(path.join(SHOTS, 'admin-log-1440.png'));
await b.close();

const p = await openYj(yj, { route: 'dashboard', phone: true });
await test('dashboard on a phone (390 px): no page errors', async () => {
  eq(p.errors.length, 0, 'page errors: ' + p.errors.join(' | '));
});
await p.shot(path.join(SHOTS, 'dashboard-390.png'));
await p.close();
done();
