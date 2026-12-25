// YJ tests: dashboard-admin. Made-up data only. Run: node tests/yj-dashboard-admin.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();

await test('dashboard-admin: the YJ API answers for this area\'s user', async () => {
  const r = await yj.api('GET', 'boot');
  eq(r.status, 200);
});

done();
