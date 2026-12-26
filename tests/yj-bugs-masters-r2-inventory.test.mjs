// YJ inventory and raw material round 2 bug fixes. Made-up data only. Run: node tests/yj-bugs-masters-r2-inventory.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const S = yj.S;
const roll = id => yj.q1('SELECT roll_no, godown_id, rack_id, status FROM yj_rolls WHERE id=?', id);
const qid = () => yj.q1('SELECT id FROM yj_qualities LIMIT 1').id;

await test('YJM2-003 a finish roll cannot be transferred into a rack that is switched off', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 2000 });
  const rk = await yj.api('POST', 'racks', { name: 'Sample Off Rack', godown_id: 'GD_MAIN' }, 'acc');
  eq(rk.status, 200);
  eq((await yj.api('POST', 'racks/' + rk.body.id + '/active', { active: 0 }, 'acc')).status, 200);
  const t = await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: 'GD_MAIN', to_rack_id: rk.body.id }, 'acc');
  eq(t.status, 409);
  eq(roll(r.id).rack_id !== rk.body.id, true, 'the roll did not move');
});

await test('YJM2-004 a godown user cannot post a raw material inward with a rate (no supplier bill is made)', async () => {
  const rm = await yj.api('POST', 'rm', { name: 'Sample Yarn Godown', unit: 'KG' }, 'acc');
  const before = yj.q('SELECT COUNT(*) AS n FROM yj_bills')[0].n;
  const r = await yj.api('POST', 'rm/' + rm.body.id + '/moves', { type: 'in', qty: 10, rate: 100, party_id: S.millM1, bill_no: 'GD-BILL-1' }, 'godown');
  eq(r.status, 403, 'refused for the godown role');
  eq(yj.q('SELECT COUNT(*) AS n FROM yj_bills')[0].n, before, 'no bill');
  eq(yj.q('SELECT COUNT(*) AS n FROM yj_rm_moves WHERE bill_no=?', 'GD-BILL-1')[0].n, 0, 'no stock move either');
});

await test('YJM2-004 a godown user can still record a raw material inward without a rate', async () => {
  const rm = await yj.api('POST', 'rm', { name: 'Sample Yarn Godown Two', unit: 'KG' }, 'acc');
  const r = await yj.api('POST', 'rm/' + rm.body.id + '/moves', { type: 'in', qty: 4, rate: 0 }, 'godown');
  eq(r.status, 200);
});

await test('YJM2-014 the same raw material supplier bill no cannot be entered twice for one supplier', async () => {
  const rm = await yj.api('POST', 'rm', { name: 'Sample Yarn Dup', unit: 'KG' }, 'acc');
  const a = await yj.api('POST', 'rm/' + rm.body.id + '/moves', { type: 'in', qty: 10, rate: 100, party_id: S.millM1, bill_no: 'RM-BILL-5' }, 'acc');
  eq(a.status, 200);
  const b = await yj.api('POST', 'rm/' + rm.body.id + '/moves', { type: 'in', qty: 5, rate: 100, party_id: S.millM1, bill_no: 'rm-bill-5' }, 'acc');
  eq(b.status, 409);
  eq(yj.q('SELECT COUNT(*) AS n FROM yj_rm_moves WHERE item_id=?', rm.body.id)[0].n, 1, 'only one move');
});

await test('YJM2-005 a sample broker must be a party with the Broker role', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 1000 });
  const bad = await yj.api('POST', 'samples', { customer_id: S.custY, broker_id: S.custX, roll_ids: [r.id] }, 'owner');
  eq(bad.status, 400);
  const nobody = await yj.api('POST', 'samples', { customer_id: S.custY, broker_id: 'P_NOBODY', roll_ids: [r.id] }, 'owner');
  eq(nobody.status, 400);
  eq(roll(r.id).status, 'free', 'the roll did not go on sample');
});

await test('YJM2-011b the expected return date of a sample cannot be before the sample date', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 1000 });
  const bad = await yj.api('POST', 'samples', { customer_id: S.custY, date: '2026-12-20', expected_date: '2026-12-01', roll_ids: [r.id] }, 'owner');
  eq(bad.status, 400);
});

await test('YJM2-006 opening finish stock is refused while the Main Godown is switched off', async () => {
  const y2 = await makeYj();                                       // a books with no rolls in Main Godown yet (it cannot be switched off with rolls in it)
  eq((await y2.api('POST', 'godowns', { name: 'Sample Spare Godown' }, 'owner')).status, 200);
  eq((await y2.api('POST', 'godowns/GD_MAIN/active', { active: 0 }, 'owner')).status, 200);
  const q2 = y2.q1('SELECT id FROM yj_qualities LIMIT 1').id;
  const r = await y2.api('POST', 'admin/opening/finish', { rows: [{ quality_id: q2, mtr: 10, cost_rate: 10 }] }, 'owner');
  eq(r.status, 409);
  eq(y2.q("SELECT COUNT(*) AS n FROM yj_rolls WHERE src_type='opening' AND godown_id='GD_MAIN'")[0].n, 0, 'no opening roll went into the switched-off godown');
});

await test('YJM2-007 reversing an opening finish import is refused when its rolls have left the stock (sample, sold, booked)', async () => {
  const op = await yj.api('POST', 'admin/opening/finish', { rows: [{ quality_id: qid(), mtr: 300, cost_rate: 50 }] }, 'owner');
  eq(op.status, 200);
  const rid = yj.q1("SELECT id FROM yj_rolls WHERE rfd_lot_no=? AND src_type='opening'", op.body.batch).id;
  eq((await yj.api('POST', 'samples', { customer_id: S.custY, roll_ids: [rid] }, 'owner')).status, 200);
  const rev = await yj.api('DELETE', 'admin/opening/' + op.body.batch, {}, 'owner');
  eq(rev.status, 409);
  eq(roll(rid).status, 'sample', 'the roll is still on sample, not written off');
});

await test('YJM2-007 reversing an opening finish import that is still untouched works', async () => {
  const op = await yj.api('POST', 'admin/opening/finish', { rows: [{ quality_id: qid(), mtr: 120, cost_rate: 50 }] }, 'owner');
  const rid = yj.q1("SELECT id FROM yj_rolls WHERE rfd_lot_no=? AND src_type='opening'", op.body.batch).id;
  eq((await yj.api('DELETE', 'admin/opening/' + op.body.batch, {}, 'owner')).status, 200);
  eq(roll(rid).status, 'gone');
});

await test('YJM2-011 the raw material low-stock count leaves out switched-off items', async () => {
  const rm = await yj.api('POST', 'rm', { name: 'Sample Yarn Low Off', unit: 'KG', min_qty: 50 }, 'acc');
  await yj.api('PUT', 'rm/' + rm.body.id, { active: false }, 'acc');
  const list = await yj.api('GET', 'rm', null, 'acc');
  ok(list.body.rows.find(x => x.id === rm.body.id).low, 'the row is low (balance 0 below 50)');
  eq(list.body.kpi.low, 0, 'but the switched-off item is not counted in the low figure');
});

await test('YJM2-019 a sample cannot come back on a date before it went out', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 1000 });
  const s1 = await yj.api('POST', 'samples', { customer_id: S.custY, date: '2026-12-20', roll_ids: [r.id] }, 'owner');
  eq(s1.status, 200);
  const back = await yj.api('POST', 'samples/' + s1.body.id + '/return', { date: '2026-12-01', roll_ids: [r.id] }, 'owner');
  eq(back.status, 400);
  eq(roll(r.id).status, 'sample', 'the roll is still out');
});

done();
