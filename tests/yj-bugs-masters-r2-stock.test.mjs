// YJ finish stock round 2 bug fixes (what a godown user can see). Made-up data only. Run: node tests/yj-bugs-masters-r2-stock.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();

await test('YJM2-017 a godown user sees no rate in the history of a finish roll', async () => {
  const lot = await yj.fx.lot({ tpCount: 1, tpMtr: 10000, rate: 3200 });
  const mc = await yj.fx.millChallan({ lot, rate: 800 });
  const [r] = await yj.fx.rolls({ count: 1, mtr: 10000 });
  await core.batch(yj.db, [yj.db.prepare('UPDATE yj_rolls SET mill_challan_id=? WHERE id=?').bind(mc.id, r.id)]);
  const g = await yj.api('GET', 'finish/' + r.id, null, 'godown');
  eq(g.status, 200);
  ok(g.body.history.length >= 2, 'the history has the weaver and mill steps');
  ok(g.body.history.every(h => !/Rs|rate/i.test(h.detail)), 'no rate text for the godown: ' + JSON.stringify(g.body.history));
  const a = await yj.api('GET', 'finish/' + r.id, null, 'acc');
  ok(a.body.history.some(h => /mill rate Rs 8\.00/.test(h.detail)), 'the accountant still sees the mill rate');
});

done();
