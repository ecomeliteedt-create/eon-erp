// YJ round-4 bug regression tests (sales): sales return gives the metres back to the sales order. Made-up data only.
// Run: node tests/yj-bugs-sales-r4-a.test.mjs
import { makeYj, core, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
const rolls = (n, o = {}) => yj.fx.rolls({ count: n, mtr: 10000, cost_rate: 4444, ...o });
const order = async (lines, o = {}) => api('POST', 'sales-orders', { customer_id: o.customer_id || S.custX, date: TODAY, lines }, 'acc');
const orderRow = id => yj.q1('SELECT status, delivered_mtr, qty_mtr FROM yj_sales_orders WHERE id=?', id);
const lineRow = id => yj.q1('SELECT delivered_mtr FROM yj_sales_order_lines WHERE order_id=?', id);
const credit = (inv, rollIds, kind = 'return') => api('POST', 'credit-notes', { invoice_id: inv.id, date: TODAY, kind, reason: 'Sample: returned', lines: rollIds.map(id => ({ roll_id: id, grade: 'fresh', godown_id: 'GD_MAIN' })) }, 'acc');

// ---- YJS4-001: a sales return gives the returned metres back to the sales order (the order is open again) ----
await test('YJS4-001 a sales return gives the returned metres back to the sales order', async () => {
  const o = await order([{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }]);
  eq(o.status, 200, JSON.stringify(o.body));
  const [r] = await rolls(1);
  const ch = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, order_id: o.body.id, items: [{ roll_id: r.id }] }, 'acc');
  eq(ch.status, 200, JSON.stringify(ch.body));
  eq(orderRow(o.body.id).status, 'closed', 'before the return the order is closed');
  const inv = await api('POST', 'invoices', { challan_ids: [ch.body.id], date: TODAY }, 'acc');
  eq(inv.status, 200, JSON.stringify(inv.body));
  const cn = await credit(inv.body, [r.id]);
  eq(cn.status, 200, JSON.stringify(cn.body));
  const after = orderRow(o.body.id);
  eq(after.delivered_mtr, 0, 'the returned metres must go back to the order: ' + JSON.stringify(after));
  eq(after.status, 'open', 'the order must be open again after the return');
  eq(lineRow(o.body.id).delivered_mtr, 0, 'the order line must show nothing delivered');
});

// ---- YJS4-001b: a partial return (one of two rolls) gives back only that roll's metres ----
await test('YJS4-001b a partial sales return gives back only the returned roll', async () => {
  const o = await order([{ quality_id: S.q1, qty_mtr: 20000, rate: 8400 }]);
  eq(o.status, 200, JSON.stringify(o.body));
  const [r1, r2] = await rolls(2);
  const ch = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, order_id: o.body.id, items: [{ roll_id: r1.id }, { roll_id: r2.id }] }, 'acc');
  eq(ch.status, 200, JSON.stringify(ch.body));
  const inv = await api('POST', 'invoices', { challan_ids: [ch.body.id], date: TODAY }, 'acc');
  eq(inv.status, 200, JSON.stringify(inv.body));
  const cn = await credit(inv.body, [r1.id]);
  eq(cn.status, 200, JSON.stringify(cn.body));
  const after = orderRow(o.body.id);
  eq(after.delivered_mtr, 10000, 'only the returned roll (10000 mtr) is taken back: ' + JSON.stringify(after));
  eq(after.status, 'part');
  eq(lineRow(o.body.id).delivered_mtr, 10000);
});

// ---- YJS4-001c: cancelling the credit note delivers the metres to the order again ----
await test('YJS4-001c cancelling the return closes the order again', async () => {
  const o = await order([{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }]);
  const [r] = await rolls(1);
  const ch = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, order_id: o.body.id, items: [{ roll_id: r.id }] }, 'acc');
  const inv = await api('POST', 'invoices', { challan_ids: [ch.body.id], date: TODAY }, 'acc');
  const cn = await credit(inv.body, [r.id]);
  eq(cn.status, 200, JSON.stringify(cn.body));
  eq(orderRow(o.body.id).delivered_mtr, 0);
  const cx = await api('POST', 'credit-notes/' + cn.body.id + '/cancel', { reason: 'Sample: entered by mistake' }, 'acc');
  eq(cx.status, 200, JSON.stringify(cx.body));
  eq(orderRow(o.body.id).delivered_mtr, 10000, 'cancelled return: the metres are delivered on the order again');
  eq(orderRow(o.body.id).status, 'closed');
});

// ---- YJS4-001d: after a return the order lines may change (nothing delivered); cancelling that return must not lose the metres ----
await test('YJS4-001d a return whose order lines were changed since can not be cancelled silently', async () => {
  const o = await order([{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }]);
  const [r] = await rolls(1);
  const ch = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, order_id: o.body.id, items: [{ roll_id: r.id }] }, 'acc');
  const inv = await api('POST', 'invoices', { challan_ids: [ch.body.id], date: TODAY }, 'acc');
  const cn = await credit(inv.body, [r.id]);
  eq(cn.status, 200, JSON.stringify(cn.body));
  const ed = await api('PUT', 'sales-orders/' + o.body.id, { lines: [{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }] }, 'acc');
  eq(ed.status, 200, JSON.stringify(ed.body));
  const cx = await api('POST', 'credit-notes/' + cn.body.id + '/cancel', { reason: 'Sample: entered by mistake' }, 'acc');
  ok(cx.status === 409 || cx.status === 200, 'the cancel answers with a clear refusal or a correct update');
  const after = orderRow(o.body.id);
  ok(after.delivered_mtr === 0 || after.delivered_mtr === 10000, 'delivered is either 0 or the full metres: ' + JSON.stringify(after));
  if (cx.status === 200) eq(after.delivered_mtr, 10000, 'cancelled return delivers the metres');
});

done();
