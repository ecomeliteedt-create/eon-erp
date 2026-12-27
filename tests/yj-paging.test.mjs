// YJ tests: paging of the long lists (server side is unchanged; the API answers for the three list routes stay as they were). Made-up data only.
// Run: node tests/yj-paging.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api } = yj;
for (let i = 0; i < 12; i++) await yj.fx.lot({ tpCount: 1, tpMtr: 1000 + i });
await yj.fx.rolls({ count: 15 });
for (let i = 0; i < 8; i++) await yj.fx.invoice({ taxable: 500000 + i });

await test('the three list routes refuse a user without the right (outsider)', async () => {
  for (const p of ['outstanding', 'finish', 'grey']) {
    const r = await api('GET', p, {}, 'outsider');
    ok(r.status >= 400, p + ' refused for an outsider: ' + r.status);
  }
});

await test('list answers keep their shape and every row (no page parameter sent)', async () => {
  const g = await api('GET', 'grey', {}, 'acc');
  eq(g.status, 200); eq(g.body.rows.length, 12, 'every grey lot');
  const f = await api('GET', 'finish', {}, 'acc');
  eq(f.status, 200); eq(f.body.rows.length, 15, 'every roll');
  const o = await api('GET', 'outstanding', {}, 'acc');
  eq(o.status, 200); eq(o.body.rows.length, 8, 'every bill');
  ok(Object.keys(o.body).includes('kpi') && Object.keys(o.body).includes('onacc') && Object.keys(o.body).includes('settings'), 'outstanding keeps kpi, onacc, settings');
});

await test('empty lists: no rows, no error', async () => {
  const e = await makeYj({ seed: true });
  const g = await e.api('GET', 'grey', {}, 'acc'), f = await e.api('GET', 'finish', {}, 'acc'), o = await e.api('GET', 'outstanding', {}, 'acc');
  eq(g.status, 200); eq(g.body.rows.length, 0, 'no grey lots');
  eq(f.status, 200); eq(f.body.rows.length, 0, 'no rolls');
  eq(o.status, 200); eq(o.body.rows.length, 0, 'no bills');
});

done();
