// YJ godown / rack / transfer bug fixes. Made-up data only. Run: node tests/yj-bugs-masters-stock.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();

await test('YJM-011 no new rack and no stock transfer into a godown that is switched off', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 1000 });
  const gB = (await yj.api('POST', 'godowns', { name: 'Sample Old Store' }, 'acc')).body.id;
  const rB = (await yj.api('POST', 'racks', { name: 'Old-1', godown_id: gB }, 'acc')).body.id;
  eq((await yj.api('POST', 'godowns/' + gB + '/active', { active: false }, 'owner')).status, 200);
  eq((await yj.api('POST', 'racks', { name: 'Old-2', godown_id: gB }, 'acc')).status, 409);
  const tr = await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: gB, to_rack_id: rB }, 'owner');
  eq(tr.status, 409);
  eq(yj.q1('SELECT godown_id FROM yj_rolls WHERE id=?', r.id).godown_id, 'GD_MAIN');
  // switched back on: the transfer works again
  eq((await yj.api('POST', 'godowns/' + gB + '/active', { active: true }, 'owner')).status, 200);
  eq((await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: gB, to_rack_id: rB }, 'owner')).status, 200);
});

done();
