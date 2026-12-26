// YJ round-5 bug regression tests (Tax & Rules: blank numbers are not zero). Made-up data only.
// Run: node tests/yj-bugs-r5-tax.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const setting = k => (yj.q1('SELECT v FROM yj_settings WHERE k=?', k) || {}).v;

// ---- YJ5-003: a blank Tax & Rules number is refused, not saved as 0 ----
await test('YJ5-003 a blank number in Tax & Rules is refused (not saved as 0: interest and dhara would be switched off)', async () => {
  const before = setting('default_interest_bp');
  const r = await yj.api('PUT', 'rules/settings', { default_interest_bp: '' }, 'owner');
  eq(r.status, 400, 'blank interest must be refused: ' + JSON.stringify(r.body));
  eq(setting('default_interest_bp'), before, 'the stored interest is unchanged');
  const dhara = setting('default_credit_days');
  const d = await yj.api('PUT', 'rules/settings', { default_credit_days: '   ' }, 'owner');
  eq(d.status, 400, 'blank default dhara must be refused: ' + JSON.stringify(d.body));
  eq(setting('default_credit_days'), dhara, 'the stored dhara is unchanged');
});

// ---- YJ5-004: a TDS rate row with a blank rate is refused, not saved as 0% ----
await test('YJ5-004 a TDS rate with a blank rate is refused (a blank rate would switch TDS off for the section)', async () => {
  const r = await yj.api('POST', 'rules/tds', { code: '194R', from_date: '2026-04-01', rate_ind_bp: '', rate_other_bp: '' }, 'owner');
  eq(r.status, 400, 'blank rates must be refused: ' + JSON.stringify(r.body));
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_tax_rules WHERE code='194R'").n, 0, 'no 194R row saved');
  const half = await yj.api('POST', 'rules/tds', { code: '194R', from_date: '2026-04-01', rate_ind_bp: 100, rate_other_bp: '' }, 'owner');
  eq(half.status, 400, 'a blank rate for others is refused too: ' + JSON.stringify(half.body));
});

// ---- YJ5-005: the period lock cannot be moved back before a closed year ----
const yj2 = await makeYj();
const setS = async (k, v) => (await import('/home/user/eon-yjs-r5/tests/yj-harness.mjs')).core.batch(yj2.db, [(await import('/home/user/eon-yjs-r5/yj/core.js')).setSetting(yj2.c(), k, v)]);
await test('YJ5-005 a closed year stays locked: the period lock cannot be moved back before its end', async () => {
  await setS('books_start', '2025-04-01');
  const close = await yj2.api('POST', 'admin/years/close', { fy: '2526', note: 'Sample close' }, 'owner');
  eq(close.status, 200, JSON.stringify(close.body));
  eq(JSON.parse(yj2.q1("SELECT v FROM yj_settings WHERE k='lock_date'").v), '2026-03-31', 'closing the year locks it to its end');
  const back = await yj2.api('POST', 'admin/lock', { date: '2026-01-01' }, 'owner');
  eq(back.status, 409, 'moving the lock back into the closed year must be refused: ' + JSON.stringify(back.body));
  const unlock = await yj2.api('POST', 'admin/lock', { date: '' }, 'owner');
  eq(unlock.status, 409, 'unlocking must be refused while a year is closed: ' + JSON.stringify(unlock.body));
  eq(JSON.parse(yj2.q1("SELECT v FROM yj_settings WHERE k='lock_date'").v), '2026-03-31', 'the lock is unchanged');
  const later = await yj2.api('POST', 'admin/lock', { date: '2026-06-30' }, 'owner');
  eq(later.status, 200, 'moving the lock forward is allowed: ' + JSON.stringify(later.body));
});
done();
