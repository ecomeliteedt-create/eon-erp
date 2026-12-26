// YJ item masters round 3 bug fixes (qualities). Made-up data only. Run: node tests/yj-bugs-masters-r3-items.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const S = yj.S;

await test('YJM3-005 a quality that is already used (rolls, lots or orders) cannot change its unit', async () => {
  await yj.fx.rolls({ count: 1, mtr: 10000, quality_id: S.q1 });
  const q = yj.q1('SELECT name, unit FROM yj_qualities WHERE id=?', S.q1);
  const next = q.unit === 'YARD' ? 'MTR' : 'YARD';
  const r = await yj.api('PUT', 'qualities/' + S.q1, { name: q.name, unit: next }, 'acc');
  eq(r.status, 409, 'a used quality keeps its unit: ' + r.status);
  eq(yj.q1('SELECT unit FROM yj_qualities WHERE id=?', S.q1).unit, q.unit);
});

await test('YJM3-005 an unused quality can still change its unit', async () => {
  const made = await yj.api('POST', 'qualities', { name: 'Sample Unit Free', unit: 'MTR' }, 'acc');
  eq(made.status, 200);
  const r = await yj.api('PUT', 'qualities/' + made.body.id, { name: 'Sample Unit Free', unit: 'YARD' }, 'acc');
  eq(r.status, 200);
});

await test('YJM3-006 a quality width with a control character (tab, bell) is stored as a clean text', async () => {
  const r = await yj.api('POST', 'qualities', { name: 'Sample Width Clean', width: '44\t"\x07', unit: 'MTR' }, 'acc');
  eq(r.status, 200);
  const row = yj.q1('SELECT width FROM yj_qualities WHERE id=?', r.body.id);
  ok(!/[\x00-\x1F\x7F]/.test(row.width), 'no control character in width: ' + JSON.stringify(row.width));
});

done();
