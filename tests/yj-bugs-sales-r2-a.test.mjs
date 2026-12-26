// YJ round-2 bug regression tests: sales returns, sales orders (area sales-invoices-returns, sales-orders-challans). Made-up data only.
// Run: node tests/yj-bugs-sales-r2-a.test.mjs
import { makeYj, core, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
let chN = 0;

// a sale challan of one roll for the customer; returns the challan id and the roll id
async function challanOf(customer_id, rate = 8400, mtr = 10000) {
  const n = ++chN, id = core.newId('sc'), challan_no = 'YJSC-R2A' + String(n).padStart(4, '0');
  const [roll] = await yj.fx.rolls({ count: 1, mtr, cost_rate: 4444 });
  const item = { id: core.newId('sci'), challan_id: id, roll_id: roll.id, quality_id: S.q1, colour_id: S.colBlue, design_id: null, mtr, rate, cost_rate: 4444 };
  await core.batch(yj.db, [core.ins(c, 'yj_sale_challans', { id, challan_no, date: TODAY, customer_id, broker_id: null, roll_count: 1, mtr, amount: core.calc.amt(mtr, rate), status: 'unbilled' }),
    core.ins(c, 'yj_sale_challan_items', item),
    core.upd(c, 'yj_rolls', roll.id, { status: 'sold', sale_challan_id: id }),
    core.move(c, { date: TODAY, item_type: 'roll', item_id: roll.id, from: 'finish', to: 'sold', mtr: roll.mtr, quality_id: S.q1, party_id: customer_id, ref_type: 'sale_challan', ref_id: id, doc_type: 'sale_challan', doc_id: id, doc_no: challan_no })]);
  return { challan: id, roll: roll.id };
}
async function invoiceOf(customer_id) {
  const ch = await challanOf(customer_id);
  const r = await api('POST', 'invoices', { challan_ids: [ch.challan], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  return { inv: r.body.id, roll: ch.roll };
}

// ---- YJS2-001: a returned roll goes to another godown: the rack it had is in the old godown and must be dropped ----
await test('YJS2-001 a return to another godown without a rack is saved (old rack is not carried over)', async () => {
  const g2 = 'GD_R2A_' + chN, rk = 'RK_R2A_' + chN;
  await core.batch(yj.db, [core.ins(c, 'yj_godowns', { id: g2, name: 'Godown R2A ' + chN, active: 1 })]);
  const { inv, roll } = await invoiceOf(S.custX);
  // the roll sits in godown GD_MAIN, rack RK_A1 (set by the fixture)
  const r = await api('POST', 'credit-notes', { invoice_id: inv, date: TODAY, kind: 'return', reason: 'godown change', lines: [{ roll_id: roll, grade: 'fresh', godown_id: g2 }] }, 'acc');
  eq(r.status, 200, 'a return to godown ' + g2 + ' must not fail on the old rack: ' + JSON.stringify(r.body));
  const row = yj.q1('SELECT godown_id, rack_id FROM yj_rolls WHERE id=?', roll);
  eq(row.godown_id, g2); eq(row.rack_id, null, 'the old rack is in the old godown and must be cleared');
  void rk;
});

// ---- YJS2-002: a rate-difference credit note with no amount names the amount, not the rolls ----
await test('YJS2-002 a rate-difference credit note with no amount says Amount is needed', async () => {
  const { inv } = await invoiceOf(S.custX);
  const r = await api('POST', 'credit-notes/preview', { invoice_id: inv, date: TODAY, kind: 'rate_diff', reason: 'rate', lines: [] }, 'acc');
  eq(r.status, 400);
  ok(/Amount/.test(JSON.stringify(r.body)), 'the message must name the amount: ' + JSON.stringify(r.body));
  ok(!/Rolls/.test(JSON.stringify(r.body)), 'the message must not talk about rolls for a rate difference: ' + JSON.stringify(r.body));
});

// ---- YJS2-003: the customer of a sales order can not be changed on edit (the save ignored it) ----
await test('YJS2-003 editing a sales order refuses a different customer', async () => {
  const o = await api('POST', 'sales-orders', { customer_id: S.custX, date: TODAY, lines: [{ quality_id: S.q1, qty_mtr: 10000, rate: 100 }] }, 'acc');
  eq(o.status, 200, JSON.stringify(o.body));
  const r = await api('PUT', 'sales-orders/' + o.body.id, { customer_id: S.custY, remarks: 'x', lines: null }, 'acc');
  eq(r.status, 400, 'a changed customer must be refused, not silently ignored: ' + JSON.stringify(r.body));
  eq(yj.q1('SELECT customer_id FROM yj_sales_orders WHERE id=?', o.body.id).customer_id, S.custX);
  const same = await api('PUT', 'sales-orders/' + o.body.id, { customer_id: S.custX, remarks: 'same customer' }, 'acc');
  eq(same.status, 200, 'the same customer is still accepted: ' + JSON.stringify(same.body));
});

// ---- YJS2-004: booked metres per line count only the rolls of that line (colour / design), not the whole quality ----
await test('YJS2-004 order detail: booked metres of a line do not include rolls of another colour line', async () => {
  const blue = await yj.fx.rolls({ count: 1, mtr: 5000, cost_rate: 4444 });
  const o = await api('POST', 'sales-orders', { customer_id: S.custX, date: TODAY, lines: [
    { quality_id: S.q1, colour_id: S.colBlue, qty_mtr: 10000, rate: 100 },
    { quality_id: S.q1, colour_id: S.colRed, qty_mtr: 10000, rate: 100 }] }, 'acc');
  eq(o.status, 200, JSON.stringify(o.body));
  const b = await api('POST', 'sales-orders/' + o.body.id + '/book', { roll_ids: [blue[0].id] }, 'acc');
  eq(b.status, 200, JSON.stringify(b.body));
  const d = await api('GET', 'sales-orders/' + o.body.id, null, 'acc');
  eq(d.status, 200, JSON.stringify(d.body));
  const blueLine = d.body.lines.find(l => l.colour_id === S.colBlue), redLine = d.body.lines.find(l => l.colour_id === S.colRed);
  eq(blueLine.booked_mtr, 5000, 'blue line has the blue roll');
  eq(redLine.booked_mtr, 0, 'red line has no roll booked: it must not show the blue roll');
});

// ---- YJS2-005: a godown user (no money on screen) can edit a challan it made: the rates it can not see are kept ----
await test('YJS2-005 a godown user edits its own challan without re-typing the rate', async () => {
  const [r1] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444 });
  const made = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, items: [{ roll_id: r1.id, rate: 8400 }] }, 'godown');
  eq(made.status, 200, JSON.stringify(made.body));
  // the godown screen does not show the rate, so the edit sends the roll with no rate
  const ed = await api('PUT', 'sale-challans/' + made.body.id, { customer_id: S.custX, date: TODAY, items: [{ roll_id: r1.id }] }, 'godown');
  eq(ed.status, 200, 'the edit must keep the saved rate: ' + JSON.stringify(ed.body));
  eq(yj.q1('SELECT rate FROM yj_sale_challan_items WHERE challan_id=?', made.body.id).rate, 8400, 'the rate must still be 8400');
});

// ---- YJS2-007: a godown user gets no rate or amount from a sales order (the lines and the order header) ----
await test('YJS2-007 godown user sees no rate or amount on a sales order', async () => {
  const o = await api('POST', 'sales-orders', { customer_id: S.custX, date: TODAY, lines: [{ quality_id: S.q1, colour_id: S.colBlue, qty_mtr: 10000, rate: 123 }] }, 'acc');
  eq(o.status, 200, JSON.stringify(o.body));
  const g = await api('GET', 'sales-orders/' + o.body.id, null, 'godown');
  eq(g.status, 200, JSON.stringify(g.body));
  ok(g.body.lines.every(l => l.rate === undefined && l.line_amount === undefined), 'godown must not get line rates: ' + JSON.stringify(g.body.lines));
  ok(g.body.order.amount === undefined && g.body.order.rate === undefined, 'godown must not get the order amount');
  ok(!JSON.stringify(g.body).includes('123'), 'the rate 123 must not appear anywhere in the godown reply');
});

// ---- YJS2-008: a godown user gets no money in the challan list figures ----
await test('YJS2-008 godown user gets no unbilled amount in the challan list', async () => {
  const g = await api('GET', 'sale-challans', null, 'godown');
  eq(g.status, 200, JSON.stringify(g.body));
  ok(g.body.kpi.unbilled_amount === undefined, 'the unbilled Rs total must not reach a godown user: ' + g.body.kpi.unbilled_amount);
  ok(g.body.rows.every(r => r.amount === undefined && r.rate === undefined), 'challan rows must not carry money for godown');
});

// ---- YJS2-009: a sales user does not get the roll cost in the returnable rolls of an invoice ----
await test('YJS2-009 sales user gets no roll cost in the returnable rolls of an invoice', async () => {
  const { inv } = await invoiceOf(S.custX);
  const acc = await api('GET', 'credit-notes/returnable?invoice_id=' + inv, null, 'acc');
  eq(acc.status, 200, JSON.stringify(acc.body));
  ok(acc.body.rows.length > 0 && acc.body.rows.some(r => r.cost != null), 'the accountant still sees the cost');
  const sales = await api('GET', 'credit-notes/returnable?invoice_id=' + inv, null, 'sales');
  eq(sales.status, 200, JSON.stringify(sales.body));
  ok(sales.body.rows.length > 0, 'the sales user gets the rolls');
  ok(sales.body.rows.every(r => r.cost === undefined && r.cost_rate === undefined), 'the sales user must not get the roll cost: ' + JSON.stringify(sales.body.rows[0]));
});

done();
