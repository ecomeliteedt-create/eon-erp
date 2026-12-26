// YJ round-6 bug regression tests (number series in Settings). Made-up data only. Run: node tests/yj-bugs-r6-series.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();

// ---- YJ6-002: changing the prefix of a series cannot move the next number onto a number already used under the new prefix ----
await test('YJ6-002 new prefix with a lower next number is refused when a higher number of that prefix is already on a document', async () => {
  const d = '2026-11-12';
  const up = await yj.api('PUT', 'series/invoice', { template: 'YJ-{FY}-', next: 10, date: d });
  eq(up.status, 200, 'counter moved to 10 under the old prefix: ' + up.status);
  await yj.fx.invoice({ invoice_no: 'YJNEW-2627-0003', date: d, customer_id: yj.S.custX });
  const r = await yj.api('PUT', 'series/invoice', { template: 'YJNEW-{FY}-', next: 2, date: d });
  eq(r.status, 409, 'the next invoice would be YJNEW-2627-0002, then 0003 is taken: must be refused, got ' + r.status + ' ' + JSON.stringify(r.body));
  eq(yj.q1("SELECT template FROM yj_series_def WHERE key='invoice'")?.template ?? 'YJ-{FY}-', 'YJ-{FY}-', 'the prefix was not changed');
});

// ---- YJ6-004: a prefix that makes the same numbers as another series in the same year is refused, even across tables ----
await test('YJ6-004 debit note prefix YJ-2627- is refused: it would make YJ-2627-0001 like the invoice series in 2627', async () => {
  const d = '2026-11-12';
  const r = await yj.api('PUT', 'series/debit_note', { template: 'YJ-2627-', next: 1, date: d });
  eq(r.status, 409, 'same numbers as the invoice series in 2627 must be refused: ' + r.status + ' ' + JSON.stringify(r.body));
  eq(yj.q1("SELECT template FROM yj_series_def WHERE key='debit_note'")?.template ?? 'YJ-DN-{FY}-', 'YJ-DN-{FY}-', 'prefix unchanged');
  const ok2 = await yj.api('PUT', 'series/debit_note', { template: 'YJ-DNX-', next: 1, date: d });
  eq(ok2.status, 200, 'a prefix that makes other numbers is still allowed: ' + ok2.status);
});

done();
