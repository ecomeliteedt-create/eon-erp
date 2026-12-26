// YJ admin / tax & rules round 3 bug fixes. Made-up data only. Run: node tests/yj-bugs-masters-r3-admin.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();

await test('YJM3-007 the Tax & Rules screen gets a text label for each TDS section setting (not a number)', async () => {
  const r = await yj.api('GET', 'rules', null, 'owner');
  eq(r.status, 200);
  for (const k of ['tds_brokerage_section', 'tds_job_section', 'tds_purchase_section']) {
    const row = r.body.settings.find(s => s.k === k);
    ok(row, 'setting ' + k + ' is listed');
    eq(typeof row.label, 'string', k + ' label is text: ' + JSON.stringify(row.label));
  }
});

await test('YJM3-007 a blank TDS section setting is refused with its name, not with a number', async () => {
  const r = await yj.api('PUT', 'rules/settings', { tds_job_section: null }, 'owner');
  eq(r.status, 400);
  ok(/TDS section/.test(r.body.error.message), 'message names the setting: ' + r.body.error.message);
});

await test('YJM3-008 the owner cannot change their own role (would lock themselves out of owner work)', async () => {
  const me = (await yj.api('GET', 'admin/users', null, 'owner')).body.me;
  const r = await yj.api('POST', 'admin/users', { op: me, name: 'Sample Owner', role: 'viewer', active: true }, 'owner');
  eq(r.status, 400, 'a self role change is refused: ' + r.status);
});

await test('YJM3-008 another user can still get a role change from the owner', async () => {
  const r = await yj.api('POST', 'admin/users', { op: 'yjacc', name: 'Sample acc', role: 'godown', active: true }, 'owner');
  eq(r.status, 200);
});

done();
