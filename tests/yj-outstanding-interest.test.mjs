// YJ tests: outstanding-interest. Made-up data only. Run: node tests/yj-outstanding-interest.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();

await test('outstanding-interest: the YJ API answers for this area\'s user', async () => {
  const r = await yj.api('GET', 'boot');
  eq(r.status, 200);
});

done();
