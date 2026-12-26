// YJ bug YJP-001: a purchase (weaver) bill has ONE broker. Made-up data only. Run: node tests/yj-bugs-purchase-broker.test.mjs
import { makeYj, core, test, eq, ok, done, TODAY, calc } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const D20 = calc.addDays(TODAY, -20);
const c = yj.c();
const lotRow = id => yj.q1('SELECT * FROM yj_grey_lots WHERE id=?', id);
const regOf = id => yj.q1("SELECT * FROM yj_bills WHERE doc_type='weaver_bill' AND doc_id=? AND cancelled=0", id);
let n = 0; const inv = () => 'BR/' + String(++n).padStart(4, '0');
const setBroker = (lot, broker_id) => core.batch(yj.db, [core.upd(c, 'yj_grey_lots', lot.id, { broker_id })]);
const body = (lots, x = {}) => ({ weaver_id: S.weaverA, bill_no: inv(), bill_date: TODAY, rate: 3200, gst_bp: 500, round_off: 0, tds_on: 0,
  lines: lots.map(l => ({ lot_id: l.id, mtr: l.total_mtr })), ...x });

// a second broker (made-up party), so two different brokers can be tried
await core.batch(yj.db, [core.ins(c, 'yj_parties', { id: 'P_brokerQ', name: 'Sample Broker Q', is_broker: 1, pan: 'AAAPQ0009A', tds_section: '194H', brokerage_bp: 100, city: 'Sample City', state_code: '24', state: 'Gujarat', phone: '0000000000' })]);

await test('YJP-001 two lots with the same broker: bill is saved and the broker is stored on the bill', async () => {
  const l1 = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 }), l2 = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  await setBroker(l1, S.brokerP); await setBroker(l2, S.brokerP);
  const r = await api('POST', 'weaver-bills', body([l1, l2]), 'acc');
  eq(r.status, 200);
  eq(regOf(r.body.id).broker_id, S.brokerP, 'broker stored on the bill register row');
  eq(lotRow(l1.id).bill_status, 'received'); eq(lotRow(l2.id).bill_status, 'received');
});

await test('YJP-001 lots with two different brokers: bill refused with 400 and nothing saved', async () => {
  const l1 = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 }), l2 = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  await setBroker(l1, S.brokerP); await setBroker(l2, 'P_brokerQ');
  const count = () => yj.q1("SELECT COUNT(*) AS n FROM yj_purchase_bills WHERE type='grey'").n;
  const before = count(), regBefore = yj.q1("SELECT COUNT(*) AS n FROM yj_bills WHERE doc_type='weaver_bill'").n;
  const r = await api('POST', 'weaver-bills', body([l1, l2]), 'acc');
  eq(r.status, 400); ok(/one bill = one broker/i.test(r.body.error.message), 'clear message');
  eq(count(), before, 'no bill row written');
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_bills WHERE doc_type='weaver_bill'").n, regBefore, 'no register row written');
  eq(lotRow(l1.id).bill_status, 'pending'); eq(lotRow(l2.id).bill_status, 'pending');
});

await test('YJP-001 one lot with a broker and one lot with no broker: bill saved, broker is the one named', async () => {
  const l1 = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 }), l2 = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  await setBroker(l1, null); await setBroker(l2, S.brokerP);
  const r = await api('POST', 'weaver-bills', body([l1, l2]), 'acc');
  eq(r.status, 200); eq(regOf(r.body.id).broker_id, S.brokerP);
});

await test('YJP-001 no lot with a broker: bill saved as before, no broker on the bill', async () => {
  const l1 = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  await setBroker(l1, null);
  const r = await api('POST', 'weaver-bills', body([l1]), 'acc');
  eq(r.status, 200); eq(regOf(r.body.id).broker_id, null);
});

await test('YJP-001 edit: a change that would give the bill two brokers is refused; a change of the one broker is stored', async () => {
  const l1 = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 }), l2 = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  await setBroker(l1, S.brokerP); await setBroker(l2, S.brokerP);
  const made = await api('POST', 'weaver-bills', body([l1]), 'acc'); eq(made.status, 200);
  const same = await api('PUT', 'weaver-bills/' + made.body.id, body([l1, l2]), 'acc');
  eq(same.status, 200, 'adding a lot with the same broker is fine'); eq(regOf(made.body.id).broker_id, S.brokerP);
  await setBroker(l2, 'P_brokerQ');
  const bad2 = await api('PUT', 'weaver-bills/' + made.body.id, body([l1, l2]), 'acc');
  eq(bad2.status, 400, 'adding a lot of a different broker is refused'); eq(regOf(made.body.id).broker_id, S.brokerP, 'bill keeps its broker');
  // the same bill, now with only lot 1 and a different broker on that lot: the stored broker follows the bill
  await setBroker(l1, 'P_brokerQ');
  const ok2 = await api('PUT', 'weaver-bills/' + made.body.id, body([l1]), 'acc');
  eq(ok2.status, 200); eq(regOf(made.body.id).broker_id, 'P_brokerQ', 'edit stores the broker on the register row');
});

done();
