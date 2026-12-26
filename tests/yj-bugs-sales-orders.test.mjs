// YJ bug regression tests: sales orders, sale challans, and roll return to stock (areas sales-orders-challans, sales-invoices-returns). Made-up data only.
// Run: node tests/yj-bugs-sales-orders.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
const rolls = (n, o = {}) => yj.fx.rolls({ count: n, mtr: 10000, cost_rate: 4444, ...o });
const order = async (lines, o = {}) => api('POST', 'sales-orders', { customer_id: o.customer_id || S.custX, date: o.date || TODAY, delivery_date: o.delivery_date, lines }, o.who || 'acc');

// ---- YJS-002: a sales user does not see cost (warnings, challan detail, roll picker) ----
await test('YJS-002 sales role gets no cost in the warning or the challan detail', async () => {
  const [r1] = await rolls(1, { cost_rate: 9000 });
  const r = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, items: [{ roll_id: r1.id, rate: 5000 }] }, 'sales');
  eq(r.status, 200, JSON.stringify(r.body));
  ok(r.body.warnings.length === 1, 'the below-cost flag still goes to the sales user'); ok(!/Rs \d/.test(JSON.stringify(r.body.warnings)), 'warning must not show the cost figure to sales: ' + JSON.stringify(r.body.warnings));
  const d = await api('GET', 'sale-challans/' + r.body.id, null, 'sales');
  eq(d.status, 200);
  ok(d.body.items.every(i => i.cost_rate === undefined), 'challan items must not carry cost_rate for sales');
  const owner = await api('GET', 'sale-challans/' + r.body.id, null, 'acc');
  ok(owner.body.items.some(i => i.cost_rate === 9000), 'accountant still sees the cost');
});

await test('YJS-002 sales role gets no cost in the roll picker and the order warning', async () => {
  await rolls(1, { cost_rate: 9000 });
  const pick = await api('GET', 'sale-challans/rolls?customer_id=' + S.custX, null, 'sales');
  eq(pick.status, 200);
  ok(pick.body.rows.every(r => r.cost_rate === undefined), 'picker must not carry cost_rate for sales');
  const o = await order([{ quality_id: S.q1, qty_mtr: 10000, rate: 100 }], { who: 'sales' });
  eq(o.status, 200, JSON.stringify(o.body));
  ok(!/Rs \d/.test(JSON.stringify(o.body.warnings)), 'order warning must not show the cost figure to sales: ' + JSON.stringify(o.body.warnings));
});

// ---- YJS-003: a godown user gets no amount back from a challan save ----
await test('YJS-003 godown role does not get the challan amount back', async () => {
  const [r] = await rolls(1);
  const res = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, items: [{ roll_id: r.id, rate: 8400 }] }, 'godown');
  eq(res.status, 200, JSON.stringify(res.body));
  ok(res.body.amount === undefined, 'godown must not see amount: ' + JSON.stringify(res.body));
  ok(res.body.mtr === 10000, 'metres still returned');
});

// ---- YJS-009: delivery date is not before the order date ----
await test('YJS-009 an order can not have a delivery date before its order date', async () => {
  const r = await order([{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }], { delivery_date: '2020-01-01' });
  eq(r.status, 400, JSON.stringify(r.body));
  const same = await order([{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }], { delivery_date: TODAY });
  eq(same.status, 200, JSON.stringify(same.body));
  const edit = await api('PUT', 'sales-orders/' + same.body.id, { delivery_date: '2020-01-01', lines: [{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }] }, 'acc');
  eq(edit.status, 400, 'edit must refuse too: ' + JSON.stringify(edit.body));
});

// ---- YJS-010: the order quantity can not go below the metres already booked ----
await test('YJS-010 an order can not shrink below its booked metres', async () => {
  const o = await order([{ quality_id: S.q1, qty_mtr: 20000, rate: 8400 }]);
  eq(o.status, 200, JSON.stringify(o.body));
  const [r] = await rolls(1); // 100 m
  eq((await api('POST', 'sales-orders/' + o.body.id + '/book', { roll_ids: [r.id] }, 'acc')).status, 200);
  const shrink = await api('PUT', 'sales-orders/' + o.body.id, { lines: [{ quality_id: S.q1, qty_mtr: 5000, rate: 8400 }] }, 'acc');
  eq(shrink.status, 400, 'order below 100 m booked must be refused: ' + JSON.stringify(shrink.body));
  const keep = await api('PUT', 'sales-orders/' + o.body.id, { lines: [{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }] }, 'acc');
  eq(keep.status, 200, 'an order that still covers the booking is allowed: ' + JSON.stringify(keep.body));
});

// ---- YJS-011: changing order lines can not leave a booked roll that fits no line ----
await test('YJS-011 a booked roll must still fit the order lines after an edit', async () => {
  const o = await order([{ quality_id: S.q1, qty_mtr: 20000, rate: 8400 }]);
  const [r] = await rolls(1);
  eq((await api('POST', 'sales-orders/' + o.body.id + '/book', { roll_ids: [r.id] }, 'acc')).status, 200);
  const change = await api('PUT', 'sales-orders/' + o.body.id, { lines: [{ quality_id: S.q2, qty_mtr: 20000, rate: 8400 }] }, 'acc');
  eq(change.status, 409, 'quality change with a q1 roll booked must be refused: ' + JSON.stringify(change.body));
  eq(yj.q1('SELECT status FROM yj_rolls WHERE id=?', r.id).status, 'booked');
});

// ---- YJS-012: a roll that comes back on a credit note is free for every customer ----
await test('YJS-012 a returned roll is not tied to the old customer booking', async () => {
  const o = await order([{ quality_id: S.q1, qty_mtr: 20000, rate: 8400 }], { customer_id: S.custX });
  const [r] = await rolls(1);
  eq((await api('POST', 'sales-orders/' + o.body.id + '/book', { roll_ids: [r.id] }, 'acc')).status, 200);
  const ch = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, order_id: o.body.id, items: [{ roll_id: r.id }] }, 'acc');
  eq(ch.status, 200, JSON.stringify(ch.body));
  const inv = await api('POST', 'invoices', { challan_ids: [ch.body.id], date: TODAY }, 'acc');
  eq(inv.status, 200, JSON.stringify(inv.body));
  const cn = await api('POST', 'credit-notes', { invoice_id: inv.body.id, date: TODAY, kind: 'return', reason: 'damaged', lines: [{ roll_id: r.id, grade: 'second' }] }, 'acc');
  eq(cn.status, 200, JSON.stringify(cn.body));
  const row = yj.q1('SELECT status, booked_party_id, booked_order_id FROM yj_rolls WHERE id=?', r.id);
  eq(row.status, 'free');
  eq(row.booked_party_id, null, 'booking to the old customer must be cleared');
  eq(row.booked_order_id, null);
  const other = await api('GET', 'sale-challans/rolls?customer_id=' + S.custY, null, 'acc');
  ok(other.body.rows.some(x => x.id === r.id), 'the returned roll must be offered to another customer');
});

// ---- YJS-013: a challan that leaves an order gives its metres back to that order ----
await test('YJS-013 moving or unlinking a challan returns its metres to the old order', async () => {
  const oA = await order([{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }]);
  const oB = await order([{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }]);
  const [r] = await rolls(1);
  const ch = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, order_id: oA.body.id, items: [{ roll_id: r.id }] }, 'acc');
  eq(ch.status, 200, JSON.stringify(ch.body));
  eq(yj.q1('SELECT status FROM yj_sales_orders WHERE id=?', oA.body.id).status, 'closed');
  const mv = await api('PUT', 'sale-challans/' + ch.body.id, { customer_id: S.custX, date: TODAY, order_id: oB.body.id, items: [{ roll_id: r.id, rate: 8400 }] }, 'acc');
  eq(mv.status, 200, JSON.stringify(mv.body));
  const a = yj.q1('SELECT status, delivered_mtr FROM yj_sales_orders WHERE id=?', oA.body.id);
  eq(a.delivered_mtr, 0, 'old order must have nothing delivered: ' + JSON.stringify(a));
  eq(a.status, 'open');
  eq(yj.q('SELECT delivered_mtr FROM yj_sales_order_lines WHERE order_id=?', oA.body.id)[0].delivered_mtr, 0);
  eq(yj.q1('SELECT delivered_mtr, status FROM yj_sales_orders WHERE id=?', oB.body.id).delivered_mtr, 10000);
  const un = await api('PUT', 'sale-challans/' + ch.body.id, { customer_id: S.custX, date: TODAY, items: [{ roll_id: r.id, rate: 8400 }] }, 'acc');
  eq(un.status, 200, JSON.stringify(un.body));
  eq(yj.q1('SELECT delivered_mtr FROM yj_sales_orders WHERE id=?', oB.body.id).delivered_mtr, 0, 'order B gives the metres back when the challan has no order');
});

// ---- YJS-016: a challan e-way Bill number is 12 digits ----
await test('YJS-016 a challan refuses an e-way Bill number that is not 12 digits', async () => {
  const [r] = await rolls(1);
  const bad = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, eway_no: 'ABC-not-a-number', items: [{ roll_id: r.id, rate: 8400 }] }, 'acc');
  eq(bad.status, 400, 'text e-way number must be refused: ' + JSON.stringify(bad.body));
  const good = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, eway_no: '123456789012', items: [{ roll_id: r.id, rate: 8400 }] }, 'acc');
  eq(good.status, 200, JSON.stringify(good.body));
});

done();
