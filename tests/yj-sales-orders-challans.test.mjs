// YJ tests: sales-orders-challans. Made-up data only. Run: node tests/yj-sales-orders-challans.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const D = calc.addDays(TODAY, -3);
const stock = () => core.stockByStage(yj.db);
const rollRow = id => yj.q1('SELECT * FROM yj_rolls WHERE id=?', id);
const sumDr = (src, id) => yj.q1("SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr, COUNT(*) AS n FROM yj_gl WHERE src_type=? AND src_id=?", src, id);
const RATE = 5000, COST = 4444;                                   // Rs 50 per mtr sale, Rs 44.44 cost
const orderBody = (more = {}) => ({ date: D, customer_id: S.custX, delivery_date: calc.addDays(D, 10), lines: [{ quality_id: S.q1, colour_id: S.colBlue, qty_mtr: 30000, rate: RATE }], ...more });

// ---------- sales orders ----------
let order;
await test('order: saved with number, customer terms from the master, amount = mtr x rate', async () => {
  const r = await api('POST', 'sales-orders', orderBody({ remarks: 'Sample remarks' }), 'sales');
  eq(r.status, 200, JSON.stringify(r.body)); ok(/^YJ-SO-/.test(r.body.order_no), 'order number ' + r.body.order_no);
  order = r.body;
  const row = yj.q1('SELECT * FROM yj_sales_orders WHERE id=?', order.id);
  eq(row.amount, calc.amt(30000, RATE)); eq(row.qty_mtr, 30000); eq(row.status, 'open');
  eq(row.credit_days, 90); eq(row.interest_bp, 150); eq(row.broker_id, S.brokerP);
  eq(yj.q('SELECT COUNT(*) AS n FROM yj_sales_order_lines WHERE order_id=?', order.id)[0].n, 1);
});
await test('order: a weaver cannot be the customer; a blank or zero order is refused', async () => {
  eq((await api('POST', 'sales-orders', orderBody({ customer_id: S.weaverA }), 'sales')).status, 400);
  eq((await api('POST', 'sales-orders', orderBody({ customer_id: '' }), 'sales')).status, 400);
  eq((await api('POST', 'sales-orders', orderBody({ lines: [] }), 'sales')).status, 400);
  eq((await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q1, qty_mtr: 0, rate: RATE }] }), 'sales')).status, 400);
  eq((await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q1, qty_mtr: 100, rate: 0 }] }), 'sales')).status, 400);
});
await test('order: viewer and outsider cannot create; accountant can', async () => {
  eq((await api('POST', 'sales-orders', orderBody(), 'viewer')).status, 403);
  eq((await api('POST', 'sales-orders', orderBody(), 'outsider')).status, 403);
  eq((await api('POST', 'sales-orders', orderBody(), 'acc')).status, 200);
});
await test('order: a rate below the stock cost gives an owner warning, the order is still saved', async () => {
  await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: COST });
  const r = await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q1, qty_mtr: 1000, rate: 3000 }] }), 'sales');
  eq(r.status, 200); ok(r.body.warnings.length === 1, 'one warning');
});

// ---------- booking ----------
let rA, rB, rC, rD;
await test('book: free rolls are booked to the order (stock stays in finish)', async () => {
  const rolls = await yj.fx.rolls({ count: 3, mtr: 10000, cost_rate: COST, date: D });
  [rA, rB, rC] = rolls;
  const before = (await stock()).finish;
  const r = await api('POST', 'sales-orders/' + order.id + '/book', { roll_ids: [rA.id, rB.id] }, 'sales');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(rollRow(rA.id).status, 'booked'); eq(rollRow(rA.id).booked_order_id, order.id); eq(rollRow(rA.id).booked_party_id, S.custX);
  eq((await stock()).finish, before, 'booking moves no stock');
});
await test('book: a roll that is not free, or more than the order quantity, is refused', async () => {
  eq((await api('POST', 'sales-orders/' + order.id + '/book', { roll_ids: [rA.id] }, 'sales')).status, 200, 'same roll again is a no-op');
  const r = await api('POST', 'sales-orders/' + order.id + '/book', { roll_ids: ['nope_roll'] }, 'sales');
  eq(r.status, 400);
  const small = await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q1, qty_mtr: 10000, rate: RATE }] }), 'sales');
  const extra = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: COST, date: D });
  eq((await api('POST', 'sales-orders/' + small.body.id + '/book', { roll_ids: [rC.id, extra[0].id] }, 'sales')).status, 400, 'over quantity');
  eq((await api('POST', 'sales-orders/' + small.body.id + '/book', { roll_ids: [rB.id] }, 'sales')).status, 409, 'booked to another order is not free');
});
await test('order detail: lines with balance, booked rolls listed', async () => {
  const r = await api('GET', 'sales-orders/' + order.id, null, 'acc');
  eq(r.status, 200); eq(r.body.order.balance_mtr, 30000); eq(r.body.booked_rolls.length, 2);
  eq(r.body.lines[0].booked_mtr, 20000);
});

// ---------- challans from an order ----------
let ch1;
await test('challan from order: rate and line from the order, rolls leave finish stock, order delivered', async () => {
  const before = await stock();
  const r = await api('POST', 'sale-challans', { date: D, customer_id: S.custX, order_id: order.id, transport_id: S.transT, lr_no: 'LR-SAMPLE-1', vehicle: 'GJ-00-SAMPLE',
    items: [{ roll_id: rA.id }, { roll_id: rB.id }] }, 'sales');
  eq(r.status, 200, JSON.stringify(r.body)); ch1 = r.body;
  ok(/^YJ/.test(ch1.challan_no), 'challan number ' + ch1.challan_no);
  const row = yj.q1('SELECT * FROM yj_sale_challans WHERE id=?', ch1.id);
  eq(row.mtr, 20000); eq(row.roll_count, 2); eq(row.amount, 2 * calc.amt(10000, RATE)); eq(row.status, 'unbilled'); eq(row.broker_id, S.brokerP);
  eq(rollRow(rA.id).status, 'sold'); eq(rollRow(rA.id).sale_challan_id, ch1.id);
  const after = await stock();
  eq(after.finish, before.finish - 20000, 'finish down by sold mtr'); eq(after.sold, before.sold + 20000, 'sold up');
  const lineRow = yj.q1('SELECT delivered_mtr FROM yj_sales_order_lines WHERE order_id=?', order.id);
  eq(lineRow.delivered_mtr, 20000);
  eq(yj.q1('SELECT status, delivered_mtr FROM yj_sales_orders WHERE id=?', order.id).status, 'part');
  eq(sumDr('sale_challan', ch1.id).n, 0, 'a challan posts no ledger entry');
});
await test('challan from order: rolls already sold, or not in the order, are refused', async () => {
  eq((await api('POST', 'sale-challans', { date: D, customer_id: S.custX, order_id: order.id, items: [{ roll_id: rA.id }] }, 'sales')).status, 409);
  const other = await yj.fx.rolls({ count: 1, mtr: 10000, quality_id: S.q2, cost_rate: COST, date: D });
  eq((await api('POST', 'sale-challans', { date: D, customer_id: S.custX, order_id: order.id, items: [{ roll_id: other[0].id }] }, 'sales')).status, 400);
});
await test('challan: a roll booked for another customer is not sold to this one', async () => {
  const other = await api('POST', 'sales-orders', orderBody({ customer_id: S.custY }), 'sales');
  const [rz] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: COST, date: D });
  eq((await api('POST', 'sales-orders/' + other.body.id + '/book', { roll_ids: [rz.id] }, 'sales')).status, 200);
  const r = await api('POST', 'sale-challans', { date: D, customer_id: S.custX, items: [{ roll_id: rz.id, rate: RATE }] }, 'sales');
  eq(r.status, 409, 'booked for Y, sent to X');
  eq((await api('POST', 'sales-orders/' + other.body.id + '/cancel', {}, 'sales')).status, 200);
  eq(rollRow(rz.id).status, 'free', 'cancelling the order frees its booked rolls');
});

// ---------- challans without an order ----------
let ch2;
await test('challan without order: rate per roll, amounts, roll count and metres', async () => {
  const r = await api('POST', 'sale-challans', { date: D, customer_id: S.custZ, ship_to: 'Sample godown, Sample City', items: [{ roll_id: rC.id, rate: RATE }] }, 'sales');
  eq(r.status, 200, JSON.stringify(r.body)); ch2 = r.body;
  eq(yj.q1('SELECT amount, mtr FROM yj_sale_challans WHERE id=?', ch2.id).amount, calc.amt(10000, RATE));
});
await test('challan: a roll with no rate is refused; a duplicate roll is refused', async () => {
  const [rq] = await yj.fx.rolls({ count: 1, mtr: 5000, cost_rate: COST, date: D });
  eq((await api('POST', 'sale-challans', { date: D, customer_id: S.custZ, items: [{ roll_id: rq.id }] }, 'sales')).status, 400);
  eq((await api('POST', 'sale-challans', { date: D, customer_id: S.custZ, items: [{ roll_id: rq.id, rate: RATE }, { roll_id: rq.id, rate: RATE }] }, 'sales')).status, 400);
  eq((await api('POST', 'sale-challans', { date: D, customer_id: S.weaverA, items: [{ roll_id: rq.id, rate: RATE }] }, 'sales')).status, 400, 'not a customer');
});
await test('challan: a roll already on a challan cannot go on a second one', async () => {
  eq((await api('POST', 'sale-challans', { date: D, customer_id: S.custZ, items: [{ roll_id: rC.id, rate: RATE }] }, 'sales')).status, 409);
});
await test('challan: rate below cost gives a warning; above the e-way limit without e-way gives a warning', async () => {
  const big = await yj.fx.rolls({ count: 1, mtr: 200000, cost_rate: COST, date: D });
  const r = await api('POST', 'sale-challans', { date: D, customer_id: S.custZ, items: [{ roll_id: big[0].id, rate: 3000 }] }, 'sales');
  eq(r.status, 200, JSON.stringify(r.body));
  ok(r.body.warnings.some(w => /below cost/.test(w)), 'cost warning');
  ok(r.body.warnings.some(w => /E-way/.test(w)), 'e-way warning');
});
await test('credit limit: warned when crossed (default setting), refused when the setting is block', async () => {
  const big = await yj.fx.rolls({ count: 1, mtr: 1000000, cost_rate: COST, date: D });   // 10,000 m: far above Rs 2,50,000
  const r = await api('POST', 'sale-challans', { date: D, customer_id: S.custX, items: [{ roll_id: big[0].id, rate: RATE }] }, 'sales');
  eq(r.status, 200, 'warn mode saves'); ok(r.body.warnings.some(w => /Credit limit/.test(w)), 'credit warning');
  await core.batch(yj.db, [core.setSetting(yj.c(), 'credit_limit_mode', 'block')]);
  const [again] = await yj.fx.rolls({ count: 1, mtr: 1000000, cost_rate: COST, date: D });
  const b = await api('POST', 'sale-challans', { date: D, customer_id: S.custX, items: [{ roll_id: again.id, rate: RATE }] }, 'sales');
  eq(b.status, 409, 'block mode refuses'); ok(/Credit limit/.test(b.body.error.message), 'message');
  eq(rollRow(again.id).status, 'free', 'nothing moved on refusal');
  await core.batch(yj.db, [core.setSetting(yj.c(), 'credit_limit_mode', 'warn')]);
});

// ---------- list, detail, cancel, edit ----------
await test('challan list: unbilled filter and KPI', async () => {
  const r = await api('GET', 'sale-challans?status=unbilled', null, 'acc');
  eq(r.status, 200); ok(r.body.rows.every(x => x.status === 'unbilled' && !x.cancelled), 'only unbilled rows');
  ok(r.body.kpi.unbilled >= 2, 'kpi counts');
  ok(r.body.rows.every(x => x.status_label === 'Unbilled'), 'label');
});
await test('challan detail: items with roll numbers; godown user sees no rates', async () => {
  const r = await api('GET', 'sale-challans/' + ch1.id, null, 'acc');
  eq(r.body.items.length, 2); ok(r.body.items[0].roll_no, 'roll number');
  eq(r.body.items[0].rate, RATE);
  const g = await api('GET', 'sale-challans/' + ch1.id, null, 'godown');
  eq(g.body.items[0].rate, undefined, 'rate hidden'); eq(g.body.challan.amount, undefined, 'amount hidden');
  const pr = await api('GET', 'sale-challans/rolls?customer_id=' + S.custX, null, 'godown');
  eq(pr.body.rows.every(x => x.cost_rate === undefined), true, 'cost hidden');
});
await test('edit challan: old rolls go back, new rolls go out, amounts and order follow', async () => {
  rD = (await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: COST, date: D }))[0];
  const r = await api('PUT', 'sale-challans/' + ch1.id, { date: D, customer_id: S.custX, order_id: order.id, items: [{ roll_id: rA.id }, { roll_id: rB.id }, { roll_id: rD.id }] }, 'sales');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(yj.q1('SELECT amount, mtr FROM yj_sale_challans WHERE id=?', ch1.id).amount, 3 * calc.amt(10000, RATE));
  eq(rollRow(rD.id).status, 'sold'); eq(rollRow(rA.id).status, 'sold');
  eq(yj.q1('SELECT delivered_mtr, status FROM yj_sales_orders WHERE id=?', order.id).status, 'closed');
  eq(yj.q1('SELECT delivered_mtr FROM yj_sales_orders WHERE id=?', order.id).delivered_mtr, 30000);
  eq((await api('PUT', 'sale-challans/' + ch1.id, { date: D, customer_id: S.custX, order_id: order.id, items: [{ roll_id: rC.id }] }, 'sales')).status, 409, 'rC sold to ch2 is not free');
});
await test('edit challan: the same challan is in the books once (3 item rows), stock balances', async () => {
  const items = yj.q('SELECT roll_id FROM yj_sale_challan_items WHERE challan_id=?', ch1.id);
  eq(items.length, 3);
  const moves = yj.q("SELECT item_id, to_stage FROM yj_stock_moves WHERE doc_type='sale_challan' AND doc_id=? AND to_stage='sold'", ch1.id);
  eq(moves.length, 3, 'three sold moves for the live rows');
});
await test('cancel challan: rolls back to their state, stock and order back, cancelled once only', async () => {
  const before = await stock();
  const r = await api('POST', 'sale-challans/' + ch1.id + '/cancel', {}, 'sales');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(yj.q1('SELECT cancelled FROM yj_sale_challans WHERE id=?', ch1.id).cancelled, 1);
  eq(rollRow(rA.id).status, 'booked', 'booked roll back to booked'); eq(rollRow(rA.id).sale_challan_id, null);
  eq(rollRow(rD.id).status, 'free', 'free roll back to free');
  eq(rollRow(rA.id).booked_order_id, order.id);
  const after = await stock();
  eq(after.finish, before.finish + 30000, 'finish back'); eq(after.sold, before.sold - 30000, 'sold back');
  eq(yj.q1('SELECT delivered_mtr FROM yj_sales_orders WHERE id=?', order.id).delivered_mtr, 0);
  eq((await api('POST', 'sale-challans/' + ch1.id + '/cancel', {}, 'sales')).status, 409);
});
await test('a billed challan cannot be cancelled or changed', async () => {
  await core.batch(yj.db, [core.upd(yj.c(), 'yj_sale_challans', ch2.id, { status: 'billed' })]);
  eq((await api('POST', 'sale-challans/' + ch2.id + '/cancel', {}, 'sales')).status, 409);
  eq((await api('PUT', 'sale-challans/' + ch2.id, { date: D, customer_id: S.custZ, items: [{ roll_id: rC.id, rate: RATE }] }, 'sales')).status, 409);
  await core.batch(yj.db, [core.upd(yj.c(), 'yj_sale_challans', ch2.id, { status: 'unbilled' })]);
});
await test('cancel order: refused once delivered; once cancelled the challan is gone the order is cancelled and frees rolls', async () => {
  const o2 = await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q1, qty_mtr: 20000, rate: RATE }] }), 'sales');
  const [rz] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: COST, date: D });
  eq((await api('POST', 'sales-orders/' + o2.body.id + '/book', { roll_ids: [rz.id] }, 'sales')).status, 200);
  const ch = await api('POST', 'sale-challans', { date: D, customer_id: S.custX, order_id: o2.body.id, items: [{ roll_id: rz.id }] }, 'sales');
  eq(ch.status, 200, JSON.stringify(ch.body));
  eq((await api('POST', 'sales-orders/' + o2.body.id + '/cancel', {}, 'sales')).status, 409, 'delivered: refused');
  eq((await api('POST', 'sale-challans/' + ch.body.id + '/cancel', {}, 'sales')).status, 200);
  const [rw] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: COST, date: D });
  eq((await api('POST', 'sales-orders/' + o2.body.id + '/book', { roll_ids: [rw.id] }, 'sales')).status, 200);
  const r = await api('POST', 'sales-orders/' + o2.body.id + '/cancel', {}, 'sales');
  eq(r.status, 200, JSON.stringify(r.body)); eq(r.body.released, 2, 'rw and rz (back to booked after the cancelled challan)');
  eq(rollRow(rw.id).status, 'free'); eq(rollRow(rw.id).booked_order_id, null); eq(rollRow(rz.id).status, 'free');
  eq(yj.q1('SELECT status FROM yj_sales_orders WHERE id=?', o2.body.id).status, 'cancelled');
});

// ---------- samples and stock conservation ----------
await test('sample roll: sold from a sample, the sample item and header follow', async () => {
  const c = yj.c();
  const [rs] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: COST, date: D, status: 'sample' });
  const sid = core.newId('smp');
  await core.batch(yj.db, [core.ins(c, 'yj_samples', { id: sid, sample_no: 'YJ-SMP-T1', date: D, customer_id: S.custZ, roll_count: 1, mtr: 10000, status: 'out' }),
    core.ins(c, 'yj_sample_items', { id: core.newId('si'), sample_id: sid, roll_id: rs.id, mtr: 10000, status: 'out' })]);
  // the roll's stock: fixtures wrote it to finish; move it to sample for the test
  await core.batch(yj.db, [core.move(c, { date: D, item_type: 'roll', item_id: rs.id, from: 'finish', to: 'sample', mtr: 10000, doc_type: 'sample', doc_id: sid, doc_no: 'YJ-SMP-T1' })]);
  const before = await stock();
  const r = await api('POST', 'sale-challans', { date: D, customer_id: S.custZ, sample_id: sid, items: [{ roll_id: rs.id, rate: RATE }] }, 'sales');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(yj.q1('SELECT status FROM yj_samples WHERE id=?', sid).status, 'sold');
  eq(yj.q1('SELECT status FROM yj_sample_items WHERE roll_id=?', rs.id).status, 'sold');
  const after = await stock();
  eq(after.sample, before.sample - 10000, 'left the sample stage');
});
await test('stock is conserved: every metre is in exactly one stage (fixtures + challans)', async () => {
  const s = await stock();
  const total = Object.values(s).reduce((a, b) => a + b, 0);
  const made = yj.q1("SELECT COALESCE(SUM(mtr),0) AS m FROM yj_stock_moves WHERE from_stage IS NULL")?.m || 0;
  const out = yj.q1("SELECT COALESCE(SUM(mtr),0) AS m FROM yj_stock_moves WHERE to_stage IS NULL")?.m || 0;
  eq(total, made - out, 'stages add up to what came in');
});
await test('every challan posts balanced entries (none here) and no order has delivered more than its quantity', async () => {
  const bad = yj.q('SELECT id FROM yj_sales_orders WHERE delivered_mtr > qty_mtr');
  eq(bad.length, 0);
});

done();
