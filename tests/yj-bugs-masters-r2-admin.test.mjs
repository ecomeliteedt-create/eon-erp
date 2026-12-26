// YJ admin panel round 2 bug fixes (year closing, Tax & Rules alert days). Made-up data only. Run: node tests/yj-bugs-masters-r2-admin.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const setS = async (k, v) => core.batch(yj.db, [core.setSetting(yj.c(), k, v)]);

await test('YJM2-023 a year that has ended can be closed (the year-close record is saved, no server error)', async () => {
  await setS('books_start', '2025-04-01');                       // the books begin with FY 2526, which ended on 31 Mar 2026
  const r = await yj.api('POST', 'admin/years/close', { fy: '2526', note: 'Sample close' }, 'owner');
  eq(r.status, 200, 'close: ' + JSON.stringify(r.body));
  const rec = yj.q1("SELECT fy, closed_by, note FROM yj_year_close WHERE fy='2526'");
  ok(rec, 'the record is there');
  eq(rec.note, 'Sample close');
  eq(await yj.api('GET', 'admin/lock', null, 'owner').then(x => x.body.lock_date), '2026-03-31', 'the period is locked to the year end');
  const y = await yj.api('GET', 'admin/years', null, 'acc');
  eq(y.body.rows.find(x => x.fy === '2526').closed, 1);
  eq((await yj.api('POST', 'admin/years/close', { fy: '2526' }, 'owner')).status, 409, 'closed twice is refused');
  await setS('books_start', '2026-04-01');
});

await test('YJM2-024 an alert day after the limit (job work, MSME) is refused: the alert would never show', async () => {
  const jobBad = await yj.api('PUT', 'rules/settings', { jobwork_limit_days: 100, jobwork_alert_days: 300 }, 'owner');
  eq(jobBad.status, 400);
  const msmeBad = await yj.api('PUT', 'rules/settings', { msme_days: 3, msme_alert_before: 7 }, 'owner');
  eq(msmeBad.status, 400);
});

done();
