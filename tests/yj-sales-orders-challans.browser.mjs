// YJ browser checks: sales-orders-challans (real client, in-memory API, made-up data). Run: node tests/yj-sales-orders-challans.browser.mjs
import { makeYj, openYj, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';
const SHOTS = '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/sales-orders-challans';
const yj = await makeYj();
const { api, S } = yj;
const D = calc.addDays(TODAY, -2);
// seed: an order with a booked roll and one delivered challan, plus a free roll set for the picker
const ord = await api('POST', 'sales-orders', { date: D, customer_id: S.custX, delivery_date: calc.addDays(D, 9), remarks: 'Sample order remarks',
  lines: [{ quality_id: S.q1, colour_id: S.colBlue, qty_mtr: 30000, rate: 5000 }] }, 'sales');
const rolls = await yj.fx.rolls({ count: 4, mtr: 10000, cost_rate: 4444, date: D });
await api('POST', 'sales-orders/' + ord.body.id + '/book', { roll_ids: [rolls[0].id, rolls[1].id] }, 'sales');
const ch = await api('POST', 'sale-challans', { date: D, customer_id: S.custX, order_id: ord.body.id, transport_id: S.transT, lr_no: 'LR-SAMPLE-7', items: [{ roll_id: rolls[0].id }] }, 'sales');
const ch2 = await api('POST', 'sale-challans', { date: D, customer_id: S.custZ, items: [{ roll_id: rolls[3].id, rate: 5000 }] }, 'sales');
eq(ch.status, 200); eq(ch2.status, 200);
await api('POST', 'sales-orders', { date: calc.addDays(D, -1), customer_id: S.custY, lines: [{ quality_id: S.q2, qty_mtr: 5000, rate: 4000 }] }, 'sales');

await test('sales orders screen: KPIs, table, view popup, new popup', async () => {
  const b = await openYj(yj, { route: 'sales/orders' });
  try {
    await b.shot(SHOTS + '/orders.png');
    ok(await b.page.$('table') !== null, 'table drawn');
    await b.page.click('[data-act="view"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.shot(SHOTS + '/order-view.png', { full: false });
    await b.page.click('dialog[open] [data-close]');
    await b.page.click('[data-act="neworder"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.shot(SHOTS + '/order-new.png', { full: false });
    await b.page.click('dialog[open] [data-close]');
    eq(b.errors, [], 'no page errors');
  } finally { await b.close(); }
});
await test('sale challans screen: KPIs, table, new challan popup with a picked roll, view popup', async () => {
  const b = await openYj(yj, { route: 'sales/challans' });
  try {
    await b.shot(SHOTS + '/challans.png');
    await b.page.click('[data-act="newch"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.page.evaluate(id => { const h = document.querySelector('dialog[open] input[name=customer_id]'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, S.custZ);
    await b.page.waitForTimeout(400);
    await b.page.click('dialog[open] [data-add]');
    await b.page.waitForTimeout(150);
    await b.shot(SHOTS + '/challan-new.png', { full: false });
    await b.page.click('dialog[open] [data-close]');
    await b.page.click('[data-act="view"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.shot(SHOTS + '/challan-view.png', { full: false });
    await b.page.click('dialog[open] [data-close]');
    eq(b.errors, [], 'no page errors');
  } finally { await b.close(); }
});
await test('phone width: challans and orders at 390 px, no page errors', async () => {
  const b = await openYj(yj, { route: 'sales/challans', phone: true });
  try { await b.shot(SHOTS + '/challans-phone.png'); await b.go('sales/orders'); await b.shot(SHOTS + '/orders-phone.png'); eq(b.errors, [], 'no page errors'); }
  finally { await b.close(); }
});
done();
