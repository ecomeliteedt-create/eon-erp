// YJ masters round 3 bug fixes (party master, Excel round trip). Made-up data only. Run: node tests/yj-bugs-masters-r3-party.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const S = yj.S;

await test('YJM3-001 an exported party whose default broker is now switched off can be re-imported unchanged', async () => {
  const br = await yj.api('POST', 'parties', { name: 'Sample Broker RT', roles: ['broker'] }, 'acc');
  eq(br.status, 200);
  const cu = await yj.api('POST', 'parties', { name: 'Sample Customer RT', roles: ['customer'], state_code: '24', broker_id: br.body.id }, 'acc');
  eq(cu.status, 200);
  eq((await yj.api('POST', 'parties/' + br.body.id + '/active', { active: 0 }, 'acc')).status, 200);
  const ex = await yj.api('GET', 'parties/export', null, 'acc');
  const head = ex.body.head;
  const rows = ex.body.body.filter(r => r[0] === 'Sample Customer RT').map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  eq(rows.length, 1);
  const r = await yj.api('POST', 'parties/import', { rows, dry: 1 }, 'acc');
  eq(r.body.errors.length, 0, 'the unchanged line is not refused: ' + JSON.stringify(r.body.errors));
});

await test('YJM3-001 an Excel line that names a switched-off broker as a NEW default is still refused', async () => {
  const r = await yj.api('POST', 'parties/import', { rows: [{ 'Party Name': 'Sample New Off Broker', Roles: 'Customer', 'Default Broker': 'Sample Broker RT' }], dry: 1 }, 'acc');
  eq(r.body.errors.length, 1);
});

done();
