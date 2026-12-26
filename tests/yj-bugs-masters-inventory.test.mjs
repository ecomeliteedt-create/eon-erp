// YJ inventory bug fixes (physical stock check). Made-up data only. Run: node tests/yj-bugs-masters-inventory.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const roll = id => yj.q1('SELECT roll_no, godown_id, rack_id, status FROM yj_rolls WHERE id=?', id);

await test('YJM-006 a roll that is in another godown is not counted by a stock check of this godown', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 5000 });            // in Main Godown
  const gB = (await yj.api('POST', 'godowns', { name: 'Sample Second Store' }, 'acc')).body.id;
  const ck = await yj.api('POST', 'stock-checks', { godown_id: gB, checked_by: 'Sample Checker' }, 'acc');
  eq(ck.status, 200);
  const sc = await yj.api('POST', `stock-checks/${ck.body.id}/scan`, { code: r.roll_no }, 'acc');
  eq(sc.status, 409);
  ok(/Main Godown/.test(sc.body.error.message), 'the message names the godown the roll is in');
  eq(await yj.api('POST', `stock-checks/${ck.body.id}/finish`, {}, 'acc').then(x => x.status), 200);
  eq((await yj.api('POST', `stock-checks/${ck.body.id}/post`, {}, 'owner')).status, 200);
  const after = roll(r.id);
  eq(after.godown_id, 'GD_MAIN');                                    // the roll did not move
});

await test('YJM-006 a roll that arrived in the checked godown after the check started is still counted', async () => {
  const ck = await yj.api('POST', 'stock-checks', { godown_id: 'GD_MAIN', checked_by: 'Sample Checker' }, 'acc');
  eq(ck.status, 200);
  const [r] = await yj.fx.rolls({ count: 1, mtr: 3000 });            // made after the check started: not in its book
  const sc = await yj.api('POST', `stock-checks/${ck.body.id}/scan`, { code: r.roll_no }, 'acc');
  eq(sc.status, 200);
  eq(sc.body.state, 'moved');
  await yj.api('POST', `stock-checks/${ck.body.id}/finish`, {}, 'acc');
  await yj.api('POST', `stock-checks/${ck.body.id}/post`, {}, 'owner');
});

await test('YJM-007 a rack from another godown cannot be given as the found rack of a stock check', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 2000 });
  const gB = (await yj.api('POST', 'godowns', { name: 'Sample Third Store' }, 'acc')).body.id;
  const rackB = (await yj.api('POST', 'racks', { name: 'Third-1', godown_id: gB }, 'acc')).body.id;
  const ck = await yj.api('POST', 'stock-checks', { godown_id: 'GD_MAIN', checked_by: 'Sample Checker' }, 'acc');
  eq(ck.status, 200);
  const bad = await yj.api('POST', `stock-checks/${ck.body.id}/scan`, { code: r.roll_no, found_rack_id: rackB }, 'acc');
  eq(bad.status, 400);
  const good = await yj.api('POST', `stock-checks/${ck.body.id}/scan`, { code: r.roll_no, found_rack_id: 'RK_A1' }, 'acc');
  eq(good.status, 200);
  await yj.api('POST', `stock-checks/${ck.body.id}/finish`, {}, 'acc');
  await yj.api('POST', `stock-checks/${ck.body.id}/post`, {}, 'owner');
});

done();
