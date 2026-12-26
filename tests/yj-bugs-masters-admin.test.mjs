// YJ admin panel bug fixes (opening balance import). Made-up data only. Run: node tests/yj-bugs-masters-admin.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();

await test('YJM-009 an opening bill dated inside a locked period is refused, even when the import date is open', async () => {
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '2026-06-30')]);
  const before = yj.q1("SELECT COUNT(*) AS n FROM yj_bills WHERE doc_no='OLD-LOCK-1'").n;
  const r = await yj.api('POST', 'admin/opening/bills', { date: '2026-12-26', rows: [{ side: 'R', party_id: yj.S.custX, doc_no: 'OLD-LOCK-1', doc_date: '2026-05-01', amount: 100000, credit_days: 30 }] }, 'owner');
  eq(r.status, 423);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_bills WHERE doc_no='OLD-LOCK-1'").n, before);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE narration='Opening bill' AND vno='OLD-LOCK-1'").n, 0);
  // a bill dated after the lock is still fine
  const ok2 = await yj.api('POST', 'admin/opening/bills', { date: '2026-12-26', rows: [{ side: 'R', party_id: yj.S.custX, doc_no: 'OLD-OPEN-1', doc_date: '2026-07-02', amount: 100000, credit_days: 30 }] }, 'owner');
  eq(ok2.status, 200);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '')]);
});

done();
