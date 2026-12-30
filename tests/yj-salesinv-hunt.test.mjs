// YJ sales invoices / sales orders / challans bug-hunt regression tests (made-up data only).
// Run: node tests/yj-salesinv-hunt.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
let chN = 0;

// one unbilled sale challan (made by another area) for one roll
async function challan(customer_id, rate = 8400) {
  const n = ++chN, id = core.newId('sc'), challan_no = 'YJSH-' + String(n).padStart(4, '0');
  const [roll] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444 });
  const item = { id: core.newId('sci'), challan_id: id, roll_id: roll.id, quality_id: S.q1, colour_id: S.colBlue, design_id: null, mtr: 10000, rate, cost_rate: 4444 };
  await core.batch(yj.db, [core.ins(c, 'yj_sale_challans', { id, challan_no, date: TODAY, customer_id, broker_id: null, roll_count: 1, mtr: 10000, amount: calc.amt(10000, rate), status: 'unbilled' }),
    core.ins(c, 'yj_sale_challan_items', item),
    core.upd(c, 'yj_rolls', roll.id, { status: 'sold', sale_challan_id: id }),
    core.move(c, { date: TODAY, item_type: 'roll', item_id: roll.id, from: 'finish', to: 'sold', mtr: roll.mtr, quality_id: S.q1, party_id: customer_id, ref_type: 'sale_challan', ref_id: id, doc_type: 'sale_challan', doc_id: id, doc_no: challan_no })]);
  return id;
}

// ---- YJI-01: a customer's default broker that is no longer marked as a broker is dropped, not refused ----
// (the customer's broker is only a default: the challan and the sales order save without a broker)
await test('YJI-01 a stale default broker (no longer a broker) does not block a challan or an order', async () => {
  yj.db.raw.prepare('UPDATE yj_parties SET is_broker=0 WHERE id=?').run(S.brokerP);
  try {
    const [roll] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444 });
    const ch = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, items: [{ roll_id: roll.id, rate: 8400 }] }, 'acc');
    eq(ch.status, 200, 'challan with a stale default broker: ' + JSON.stringify(ch.body));
    eq(yj.q1('SELECT broker_id FROM yj_sale_challans WHERE id=?', ch.body.id).broker_id, null, 'the stale default is not stored');
    const o = await api('POST', 'sales-orders', { customer_id: S.custX, date: TODAY, lines: [{ quality_id: S.q1, qty_mtr: 1000, rate: 8400 }] }, 'acc');
    eq(o.status, 200, 'order with a stale default broker: ' + JSON.stringify(o.body));
  } finally {
    yj.db.raw.prepare('UPDATE yj_parties SET is_broker=1 WHERE id=?').run(S.brokerP);
  }
});
await test('YJI-01 an explicitly typed broker that is not a broker is still refused', async () => {
  const [roll] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444 });
  const ch = await api('POST', 'sale-challans', { customer_id: S.custX, date: TODAY, broker_id: S.custZ, items: [{ roll_id: roll.id, rate: 8400 }] }, 'acc');
  eq(ch.status, 400, 'a typed non-broker must still be refused: ' + JSON.stringify(ch.body));
});

done();
