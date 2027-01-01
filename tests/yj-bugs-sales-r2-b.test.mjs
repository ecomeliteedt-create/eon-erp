// YJ round-2 browser bug tests: sales invoice popup and sales order popup (real client, in-memory API, made-up data).
// Run: node tests/yj-bugs-sales-r2-b.test.mjs
import { makeYj, openYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
// today, not yesterday: on the 1st of a month yesterday is in the last month, which the list does not show by default
const D = TODAY;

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

// ---- YJS2-013: the roll picker of a challan says how many rolls it does not show ----
await test('YJS2-013 roll picker with more than 300 free rolls says it shows the first 300', async () => {
  await yj.fx.rolls({ count: 305, mtr: 1000, cost_rate: 4444, date: D });
  const b = await openYj(yj, { route: 'sales/challans' });
  try {
    await b.page.click('[data-act="newch"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.page.evaluate(id => { const h = document.querySelector('dialog[open] input[name=customer_id]'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, S.custX);
    await b.page.waitForTimeout(700);
    const info = await b.page.evaluate(() => ({ rows: document.querySelectorAll('dialog[open] [data-n="picker"] tbody tr').length, note: (document.querySelector('dialog[open] [data-n="pcount"]') || {}).textContent || '' }));
    eq(info.rows, 300, 'the picker draws 300 rows');
    ok(/300 shown/.test(info.note), 'the count must say only 300 are shown: "' + info.note + '"');
  } finally { await b.close(); }
});

// ---- YJS2-014: changing the customer on a new invoice takes the new customer's credit days and interest ----
await test('YJS2-014 changing the customer on a new invoice changes the credit days to the new customer', async () => {
  for (const cu of [S.custX, S.custY]) { const [rr] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444, date: D }); await api('POST', 'sale-challans', { date: D, customer_id: cu, items: [{ roll_id: rr.id, rate: 8400 }] }, 'sales'); }
  const b = await openYj(yj, { route: 'sales/invoices' });
  try {
    await b.page.click('[data-act="new"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    const setCust = id => b.page.evaluate(id => { const h = document.querySelector('dialog[open] input[name=customer_id]'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, id);
    await setCust(S.custX);
    await b.page.waitForTimeout(500);
    eq(await b.page.evaluate(() => document.querySelector('dialog[open] [name=credit_days]').value), '90', 'customer X has 90 days');
    await setCust(S.custY);
    await b.page.waitForTimeout(500);
    eq(await b.page.evaluate(() => document.querySelector('dialog[open] [name=credit_days]').value), '60', 'customer Y has 60 days: the field must follow the new customer');
  } finally { await b.close(); }
});

// ---- YJS2-015: changing the broker on a new invoice changes the brokerage % to the new broker's ----
await test('YJS2-015 changing the broker on a new invoice changes the brokerage % to the new broker', async () => {
  await yj.db.prepare("INSERT INTO yj_parties (id, name, is_broker, city, state_code, state, phone, brokerage_bp, active) VALUES ('P_R2B', 'Sample Broker Two', 1, 'Sample City', '24', 'Gujarat', '0000000000', 250, 1)").run();
  const b = await openYj(yj, { route: 'sales/invoices' });
  try {
    await b.page.click('[data-act="new"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    const setVal = (n, id) => b.page.evaluate(([n, id]) => { const h = document.querySelector('dialog[open] input[name=' + n + ']'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, [n, id]);
    await setVal('customer_id', S.custX);
    await b.page.waitForTimeout(500);
    await setVal('broker_id', S.brokerP);
    await b.page.waitForTimeout(500);
    eq(await b.page.evaluate(() => document.querySelector('dialog[open] [name=brokerage_pct]').value), '1.00', 'broker P is 1%');
    await setVal('broker_id', 'P_R2B');
    await b.page.waitForTimeout(500);
    eq(await b.page.evaluate(() => document.querySelector('dialog[open] [name=brokerage_pct]').value), '2.50', 'the brokerage % must follow the new broker (2.50%)');
  } finally { await b.close(); }
});

// ---- YJS2-016: a new order shows the customer's broker (the save applies it, so the form must show it) ----
await test('YJS2-016 new order popup shows the default broker of the customer it picks', async () => {
  const b = await openYj(yj, { route: 'sales/orders' });
  try {
    await b.page.click('[data-act="neworder"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.page.evaluate(id => { const h = document.querySelector('dialog[open] input[name=customer_id]'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, S.custX);
    await b.page.waitForTimeout(400);
    eq(await b.page.evaluate(() => document.querySelector('dialog[open] input[name=broker_id]').value), S.brokerP, 'the broker of customer X must be shown on the order');
  } finally { await b.close(); }
});

// ---- YJS2-017: picking an order after rolls are on a challan re-prices those rolls at the order rate ----
await test('YJS2-017 a challan that gets its order after the rolls are picked shows the order rate', async () => {
  const [rr] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444, date: D });
  const od = await api('POST', 'sales-orders', { customer_id: S.custX, date: D, lines: [{ quality_id: S.q1, colour_id: S.colBlue, qty_mtr: 10000, rate: 5000 }] }, 'acc');
  eq(od.status, 200, JSON.stringify(od.body));
  const b = await openYj(yj, { route: 'sales/challans' });
  try {
    await b.page.click('[data-act="newch"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.page.evaluate(id => { const h = document.querySelector('dialog[open] input[name=customer_id]'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, S.custX);
    await b.page.waitForTimeout(500);
    await b.page.fill('dialog[open] [data-n="psearch"]', rr.roll_no);
    await b.page.waitForTimeout(150);
    await b.page.click('dialog[open] [data-add]');
    await b.page.waitForTimeout(150);
    await b.page.fill('dialog[open] [data-n="items"] input[name=rate]', '84');
    // pick the order (the select fires its change for the picker)
    await b.page.evaluate(id => { const s = document.querySelector('dialog[open] select[name=order_id]'); s.value = id; s.dispatchEvent(new Event('change', { bubbles: true })); }, od.body.id);
    await b.page.waitForTimeout(400);
    const amt = await b.page.evaluate(() => document.querySelector('dialog[open] [data-o="amt"]').textContent);
    eq(b.errors, [], 'no page errors');
    eq(amt, '5000.00', 'the amount must use the order rate Rs 50.00 for 100 mtr, not the typed Rs 84.00');
  } finally { await b.close(); }
});

done();
