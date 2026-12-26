// YJ masters round 4 bug fixes (opening balances of switched-off parties). Made-up data only. Run: node tests/yj-bugs-masters-r4-openings.test.mjs
import { makeYj, TODAY, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const S = yj.S;
const D = '2026-04-01';

await test('YJM4-003 an opening bill of Admin > Opening balances is not posted to a switched-off party', async () => {
  eq((await yj.api('POST', 'parties/' + S.custZ + '/active', { active: 0 }, 'owner')).status, 200);
  const r = await yj.api('POST', 'admin/opening/bills', { rows: [{ side: 'R', party_id: S.custZ, doc_no: 'OB-OFF-1', doc_date: D, amount: 100000 }] }, 'owner');
  eq(r.status, 400, 'refused: ' + JSON.stringify(r.body));
  ok(/switched off/i.test(r.body.error.message), 'message says switched off: ' + r.body.error.message);
  eq(yj.q('SELECT id FROM yj_bills WHERE doc_no=?', 'OB-OFF-1').length, 0, 'no bill written');
});

await test('YJM4-004 an opening grey lot of Admin > Opening balances is not booked to a switched-off weaver', async () => {
  eq((await yj.api('POST', 'parties/' + S.weaverB + '/active', { active: 0 }, 'owner')).status, 200);
  const r = await yj.api('POST', 'admin/opening/grey', { date: D, rows: [{ weaver_id: S.weaverB, quality_id: S.q1, rate: 3000, tps: [100] }] }, 'owner');
  eq(r.status, 400, 'refused: ' + JSON.stringify(r.body));
  ok(/switched off/i.test(r.body.error.message), 'message says switched off: ' + r.body.error.message);
  eq(yj.q('SELECT id FROM yj_grey_lots WHERE weaver_id=?', S.weaverB).length, 0, 'no lot written');
  await yj.api('POST', 'parties/' + S.weaverB + '/active', { active: 1 }, 'owner');
});

await test('YJM4-005 a new opening bill typed on a switched-off party is refused (party screen)', async () => {
  const r = await yj.api('PUT', 'parties/' + S.custZ, { name: 'Sample Customer Z', roles: ['customer'], active: 0, openings: [{ bill_no: 'OP-OFF-1', date: D, amount: 50000, side: 'R' }] }, 'owner');
  eq(r.status, 400, 'refused: ' + JSON.stringify(r.body));
  ok(/switched off/i.test(r.body.error.message), 'message says switched off: ' + r.body.error.message);
  eq(yj.q("SELECT id FROM yj_bills WHERE doc_no='OP-OFF-1'").length, 0, 'no bill written');
});

await test('YJM4-005 the same party can still be saved without a new opening bill when switched off', async () => {
  const r = await yj.api('PUT', 'parties/' + S.custZ, { name: 'Sample Customer Z', roles: ['customer'], active: 0, notes: 'off' }, 'owner');
  eq(r.status, 200, JSON.stringify(r.body));
});

done();
