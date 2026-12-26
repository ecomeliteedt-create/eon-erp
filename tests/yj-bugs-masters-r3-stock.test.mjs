// YJ masters / inventory round 3 bug fixes (finish transfer, stock check, raw material). Made-up data only. Run: node tests/yj-bugs-masters-r3-stock.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const S = yj.S;

await test('YJM3-002 a finish roll cannot be transferred on a date before its finish date', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 10000, date: '2026-12-10' });
  const bad = await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: S.godown, to_rack_id: S.rackA2, date: '2026-12-01' }, 'godown');
  eq(bad.status, 400, 'a transfer before the roll came in is refused');
  const same = await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: S.godown, to_rack_id: S.rackA2, date: '2026-12-10' }, 'godown');
  eq(same.status, 200, 'a transfer on the finish date is accepted');
});

await test('YJM3-003 a booked roll that is not found in a stock check is written off with its order link cleared', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 10000 });
  await core.batch(yj.db, [yj.db.prepare("UPDATE yj_rolls SET status='booked', booked_order_id='SO_SAMPLE_R3', booked_party_id=? WHERE id=?").bind(S.P_customer || S.custX || Object.values(S).find(v => typeof v === 'string' && v.startsWith('P_')), r.id)]);
  const st = await yj.api('POST', 'stock-checks', { godown_id: S.godown, date: '2026-12-26' }, 'owner');
  eq(st.status, 200);
  eq((await yj.api('POST', 'stock-checks/' + st.body.id + '/finish', {}, 'owner')).status, 200);
  const post = await yj.api('POST', 'stock-checks/' + st.body.id + '/post', {}, 'owner');
  eq(post.status, 200);
  const row = yj.q1('SELECT status, booked_order_id, booked_party_id FROM yj_rolls WHERE id=?', r.id);
  eq(row.status, 'gone');
  eq(row.booked_order_id, null, 'the written-off roll keeps no order link');
  eq(row.booked_party_id, null, 'nor a party link');
});

await test('YJM3-004 a switched-off raw material item cannot take a new inward or issue', async () => {
  const it = await yj.api('POST', 'rm', { name: 'Sample Dye Off', unit: 'KG', opening_qty: 0 }, 'acc');
  eq(it.status, 200);
  eq((await yj.api('PUT', 'rm/' + it.body.id, { active: 0 }, 'acc')).status, 200);
  const inward = await yj.api('POST', 'rm/' + it.body.id + '/moves', { type: 'in', qty: 5 }, 'acc');
  eq(inward.status, 409, 'an inward to a switched-off item is refused');
  const issue = await yj.api('POST', 'rm/' + it.body.id + '/moves', { type: 'out', qty: 1 }, 'acc');
  eq(issue.status, 409, 'an issue of a switched-off item is refused');
});

// ---- switched-off parties in samples and raw material (appended) ----
const yj3 = await makeYj();
await test('YJM3-010 a sample cannot go to a switched-off customer or broker', async () => {
  const [r] = await yj3.fx.rolls({ count: 1, mtr: 10000 });
  const cu = await yj3.api('POST', 'parties', { name: 'Sample Sample Off Cust', roles: ['customer'] }, 'acc');
  const br = await yj3.api('POST', 'parties', { name: 'Sample Sample Off Broker', roles: ['broker'] }, 'acc');
  await yj3.api('POST', 'parties/' + cu.body.id + '/active', { active: 0 }, 'acc');
  const a = await yj3.api('POST', 'samples', { customer_id: cu.body.id, roll_ids: [r.id] }, 'acc');
  eq(a.status, 400, 'switched-off customer refused');
  await yj3.api('POST', 'parties/' + cu.body.id + '/active', { active: 1 }, 'acc');
  await yj3.api('POST', 'parties/' + br.body.id + '/active', { active: 0 }, 'acc');
  const b = await yj3.api('POST', 'samples', { customer_id: cu.body.id, broker_id: br.body.id, roll_ids: [r.id] }, 'acc');
  eq(b.status, 400, 'switched-off broker refused');
});

await test('YJM3-010 a raw material inward with a switched-off supplier is refused', async () => {
  const it = await yj3.api('POST', 'rm', { name: 'Sample Yarn Sup Off', unit: 'KG', opening_qty: 0 }, 'acc');
  const sp = await yj3.api('POST', 'parties', { name: 'Sample Supplier Off', roles: ['supplier'] }, 'acc');
  await yj3.api('POST', 'parties/' + sp.body.id + '/active', { active: 0 }, 'acc');
  const r = await yj3.api('POST', 'rm/' + it.body.id + '/moves', { type: 'in', qty: 5, rate: 100, bill_no: 'SB-1', party_id: sp.body.id }, 'acc');
  eq(r.status, 400);
});
done();
