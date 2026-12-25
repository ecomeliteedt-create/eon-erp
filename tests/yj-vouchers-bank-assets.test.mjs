// YJ tests: vouchers-bank-assets. Made-up data only. Run: node tests/yj-vouchers-bank-assets.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();

await test('vouchers-bank-assets: the YJ API answers for this area\'s user', async () => {
  const r = await yj.api('GET', 'boot');
  eq(r.status, 200);
});

done();
