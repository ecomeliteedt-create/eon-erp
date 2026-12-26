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

done();
