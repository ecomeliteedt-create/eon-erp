// YJ round-2 browser bug tests: sales invoice popup and sales order popup (real client, in-memory API, made-up data).
// Run: node tests/yj-bugs-sales-r2-b.test.mjs
import { makeYj, openYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const D = calc.addDays(TODAY, -1);

// a challan for customer Y that names broker P (the broker is on the challan, not on the customer)
const [r1] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444, date: D });
const ch = await api('POST', 'sale-challans', { date: D, customer_id: S.custY, broker_id: S.brokerP, items: [{ roll_id: r1.id, rate: 8400 }] }, 'sales');
eq(ch.status, 200, JSON.stringify(ch.body));

// ---- YJS2-006: the new invoice popup takes the broker of the picked challan ----
await test('YJS2-006 new invoice popup shows the broker of the challan it is made from', async () => {
  const b = await openYj(yj, { route: 'sales/invoices' });
  try {
    await b.page.click('[data-act="new"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.page.evaluate(id => { const h = document.querySelector('dialog[open] input[name=customer_id]'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, S.custY);
    await b.page.waitForTimeout(500);
    const brokerVal = await b.page.evaluate(() => { const h = document.querySelector('dialog[open] input[name=broker_id]'); return h ? h.value : null; });
    eq(brokerVal, S.brokerP, 'the broker field must show the challan broker, not the blank default');
    eq(b.errors, [], 'no page errors');
  } finally { await b.close(); }
});

// ---- YJS2-010: editing a sales order keeps its colour even when that colour was switched off since ----
await test('YJS2-010 editing an order keeps the colour of a line whose colour is now switched off', async () => {
  const o = await api('POST', 'sales-orders', { customer_id: S.custX, date: D, lines: [{ quality_id: S.q1, colour_id: S.colRed, qty_mtr: 10000, rate: 100 }] }, 'acc');
  eq(o.status, 200, JSON.stringify(o.body));
  await yj.db.prepare('UPDATE yj_colours SET active=0 WHERE id=?').bind(S.colRed).run();
  const b = await openYj(yj, { route: 'sales/orders' });
  try {
    await b.page.click(`[data-act="view"][data-id="${o.body.id}"]`);
    await b.page.waitForSelector('dialog.yjdlg[open] [data-act="edit"]');
    await b.page.click('dialog[open] [data-act="edit"]');
    await b.page.waitForSelector('dialog.yjdlg[open] [data-act="save"]');
    await b.page.fill('dialog[open] textarea[name=remarks]', 'remark only');
    await b.page.click('dialog[open] [data-act="save"]');
    await b.page.waitForTimeout(600);
    eq(yj.q1('SELECT colour_id FROM yj_sales_order_lines WHERE order_id=?', o.body.id).colour_id, S.colRed, 'the colour of the line must not be dropped on save');
    eq(b.errors, [], 'no page errors');
  } finally { await b.close(); }
});

// ---- YJS2-011: a rate typed as a negative number is reported as the number being wrong, not as missing ----
await test('YJS2-011 a negative rate on a new order is reported as a bad number', async () => {
  const b = await openYj(yj, { route: 'sales/orders' });
  try {
    await b.page.click('[data-act="neworder"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.page.evaluate(id => { const h = document.querySelector('dialog[open] input[name=customer_id]'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, S.custX);
    await b.page.selectOption('dialog[open] tbody[data-n="lines"] select[name=q]', S.q1);
    await b.page.fill('dialog[open] tbody[data-n="lines"] input[name=m]', '100');
    await b.page.fill('dialog[open] tbody[data-n="lines"] input[name=r]', '-5');
    await b.page.click('dialog[open] [data-act="save"]');
    await b.page.waitForTimeout(400);
    const msg = await b.page.evaluate(() => (document.querySelector('dialog[open] [data-err]') || {}).textContent || '');
    ok(!/is needed/.test(msg), 'the message must not say the rate is missing when a number was typed: "' + msg + '"');
    ok(/number|0 or more|negative/i.test(msg), 'the message must say the rate is not a valid number: "' + msg + '"');
    eq(yj.q1("SELECT COUNT(*) AS n FROM yj_sales_orders WHERE customer_id=? AND date=? AND amount=0", S.custX, D).n, 0, 'nothing is saved');
  } finally { await b.close(); }
});

// ---- YJS2-012: credit days typed with a decimal or text is refused, not cut to a whole number or replaced by the default ----
await test('YJS2-012 invoice refuses credit days that are not a whole number', async () => {
  const before = yj.q1('SELECT COUNT(*) AS n FROM yj_invoices').n;
  const b = await openYj(yj, { route: 'sales/invoices' });
  try {
    await b.page.click('[data-act="new"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.page.evaluate(id => { const h = document.querySelector('dialog[open] input[name=customer_id]'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, S.custY);
    await b.page.waitForTimeout(500);
    await b.page.fill('dialog[open] [name=credit_days]', '1.5');
    await b.page.click('dialog[open] [data-act="save"]');
    await b.page.waitForTimeout(500);
    const msg = await b.page.evaluate(() => (document.querySelector('dialog[open] [data-err]') || {}).textContent || '');
    ok(/whole number/i.test(msg), 'the form must say credit days must be a whole number: "' + msg + '"');
    eq(yj.q1('SELECT COUNT(*) AS n FROM yj_invoices').n, before, 'no invoice is saved');
  } finally { await b.close(); }
});

done();
