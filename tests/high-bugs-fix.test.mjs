// High bugs fixed from the round-2 find (F19-003 TDS in a deposited challan). Made-up data only.
// Run: node --no-warnings tests/high-bugs-fix.test.mjs
import { test, eq, ok, done } from './yj-harness.mjs';
import { tdsInChallan } from '../yj/core.js';

// a stand-in for the D1 prepare/bind/first chain: answers the count from a fixed value
const dbWithCount = n => ({ prepare: () => ({ bind: () => ({ first: async () => ({ n }) }) }) });

await test('F19-003 a TDS entry already in a deposited challan blocks cancel/edit (409)', async () => {
  let threw = null;
  try { await tdsInChallan(dbWithCount(1), 'voucher', 'v1'); } catch (e) { threw = e; }
  ok(threw, 'the guard throws');
  eq(threw && threw.status, 409, 'status 409');
});

await test('F19-003 an entry with no challan behind it can still be cancelled or edited', async () => {
  let threw = null;
  try { await tdsInChallan(dbWithCount(0), 'voucher', 'v2'); } catch (e) { threw = e; }
  eq(threw, null, 'no error when no TDS is in a challan');
});

done();
