// YJ masters round 4 bug fixes (item masters). Made-up data only. Run: node tests/yj-bugs-masters-r4-items.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const S = yj.S;

await test('YJM4-018 a process used by a mill rate cannot change from Mill to Job', async () => {
  const r = await yj.api('PUT', 'processes/' + S.procRfd, { name: 'RFD', for_type: 'job', rate: 800, hsn: '9988', gst_bp: 500 }, 'owner');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  ok(/in use/i.test(r.body.error.message), 'message says in use: ' + r.body.error.message);
  eq(yj.q1('SELECT for_type FROM yj_processes WHERE id=?', S.procRfd).for_type, 'mill', 'type unchanged');
});

await test('YJM4-018 an unused process can still change its type', async () => {
  const p = await yj.api('POST', 'processes', { name: 'Sample Unused Proc', for_type: 'mill', rate: 0, hsn: '9988', gst_bp: 500 }, 'owner');
  eq(p.status, 200);
  const r = await yj.api('PUT', 'processes/' + p.body.id, { name: 'Sample Unused Proc', for_type: 'job', rate: 0, hsn: '9988', gst_bp: 500 }, 'owner');
  eq(r.status, 200, JSON.stringify(r.body));
});

done();
