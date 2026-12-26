// YJ round-4 bug regression tests (sales): two users editing the same record, and dates. Made-up data only.
// Run: node tests/yj-bugs-sales-r4-b.test.mjs
import { makeYj, core, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const rolls = (n, o = {}) => yj.fx.rolls({ count: n, mtr: 10000, cost_rate: 4444, ...o });
const orderLine = [{ quality_id: S.q1, qty_mtr: 10000, rate: 8400 }];

// ---- YJS4-003: an order edit made on an old copy is refused (the other user's change is not overwritten) ----
await test('YJS4-003 a stale sales order edit is refused', async () => {
  const o = await api('POST', 'sales-orders', { customer_id: S.custX, date: TODAY, lines: orderLine }, 'acc');
  eq(o.status, 200, JSON.stringify(o.body));
  const seen = yj.q1('SELECT updated_at FROM yj_sales_orders WHERE id=?', o.body.id).updated_at;
  // user B saves a remark after user A opened the order
  await new Promise(r => setTimeout(r, 5));
  const b = await api('PUT', 'sales-orders/' + o.body.id, { remarks: 'from user B', updated_at: seen }, 'acc');
  eq(b.status, 200, JSON.stringify(b.body));
  // user A (still on the old copy) saves the order with new lines
  const a = await api('PUT', 'sales-orders/' + o.body.id, { remarks: 'from user A', updated_at: seen, lines: [{ quality_id: S.q1, qty_mtr: 5000, rate: 8000 }] }, 'acc');
  eq(a.status, 409, 'an edit on an old copy must be refused: ' + JSON.stringify(a.body));
  eq(yj.q1('SELECT remarks, qty_mtr FROM yj_sales_orders WHERE id=?', o.body.id).remarks, 'from user B', 'user B remark must stay');
  eq(yj.q1('SELECT qty_mtr FROM yj_sales_orders WHERE id=?', o.body.id).qty_mtr, 10000, 'user A lines must not be saved');
});

// ---- YJS4-004: a challan edit made on an old copy is refused ----
await test('YJS4-004 a stale sale challan edit is refused', async () => {
  const [r1, r2] = await rolls(2);
  const ch = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, items: [{ roll_id: r1.id, rate: 8400 }] }, 'acc');
  eq(ch.status, 200, JSON.stringify(ch.body));
  const seen = yj.q1('SELECT updated_at FROM yj_sale_challans WHERE id=?', ch.body.id).updated_at;
  await new Promise(r => setTimeout(r, 5));
  const b = await api('PUT', 'sale-challans/' + ch.body.id, { customer_id: S.custX, date: TODAY, remarks: 'from user B', updated_at: seen, items: [{ roll_id: r1.id, rate: 8400 }] }, 'acc');
  eq(b.status, 200, JSON.stringify(b.body));
  const a = await api('PUT', 'sale-challans/' + ch.body.id, { customer_id: S.custX, date: TODAY, remarks: 'from user A', updated_at: seen, items: [{ roll_id: r1.id, rate: 8400 }, { roll_id: r2.id, rate: 8400 }] }, 'acc');
  eq(a.status, 409, 'an edit on an old copy must be refused: ' + JSON.stringify(a.body));
  eq(yj.q1('SELECT remarks, roll_count FROM yj_sale_challans WHERE id=?', ch.body.id).roll_count, 1, 'user A rolls must not be saved');
});

// ---- YJS4-002: a challan can not be dated before the sales order it is made on ----
await test('YJS4-002 a challan dated before its sales order is refused', async () => {
  const o = await api('POST', 'sales-orders', { customer_id: S.custX, date: TODAY, lines: orderLine }, 'acc');
  const [r] = await rolls(1);
  const ch = await api('POST', 'sale-challans', { customer_id: S.custX, date: '2026-12-01', order_id: o.body.id, items: [{ roll_id: r.id }] }, 'acc');
  eq(ch.status, 400, 'a challan before the order date must be refused: ' + JSON.stringify(ch.body));
});

done();
