// YJ party master round 2 bug fixes (Excel import, phone). Made-up data only. Run: node tests/yj-bugs-masters-r2-party.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const S = yj.S;

await test('YJM2-002 an Excel opening line with an unknown Dr / Cr is refused, not posted on a guessed side', async () => {
  const r = await yj.api('POST', 'parties/import', { rows: [{ 'Party Name': 'Sample Side Check', Roles: 'Weaver', 'Opening Bill No': 'SC-1', 'Opening Date': '01-01-2026', 'Opening Amount': '300', 'Opening Dr/Cr': 'xyz' }], dry: 1 }, 'acc');
  eq(r.status, 200);
  eq(r.body.errors.length, 1, 'the line is reported');
  ok(/Dr|Cr/.test(r.body.errors[0].message), 'the message says Dr or Cr');
  eq(r.body.openings, 0, 'no opening bill is counted');
});

await test('YJM2-002 an Excel opening line with Dr or Cr written in full is accepted', async () => {
  const r = await yj.api('POST', 'parties/import', { rows: [{ 'Party Name': 'Sample Side Full', Roles: 'Weaver', 'Opening Bill No': 'SF-1', 'Opening Date': '01-01-2026', 'Opening Amount': '300', 'Opening Dr/Cr': 'Credit' }] }, 'acc');
  eq(r.status, 200);
  eq(r.body.errors.length, 0);
  eq(yj.q1("SELECT side FROM yj_bills WHERE doc_no='SF-1'").side, 'P');
});

await test('YJM2-012 a party phone of 12 digits is accepted and the message gives the real range', async () => {
  const bad = await yj.api('POST', 'parties', { name: 'Sample Phone Short', roles: ['customer'], phone: '123456789' }, 'acc');
  eq(bad.status, 400);
  ok(/10 to 13/.test(bad.body.error.message), 'message says 10 to 13 digits: ' + bad.body.error.message);
  const ok12 = await yj.api('POST', 'parties', { name: 'Sample Phone Twelve', roles: ['customer'], phone: '919876543210' }, 'acc');
  eq(ok12.status, 200);
});

await test('YJM2-013 a party that appears on two lines of one Excel file takes its details from the first line only (a later line with other details is refused)', async () => {
  const r = await yj.api('POST', 'parties/import', { rows: [
    { 'Party Name': 'Sample Twice Party', Roles: 'Customer', 'Dhara Days': '30' },
    { 'Party Name': 'Sample Twice Party', Roles: 'Weaver', 'Dhara Days': '60' }], dry: 1 }, 'acc');
  eq(r.status, 200);
  eq(r.body.errors.length, 1, 'the second line is reported, not silently dropped');
  eq(r.body.errors[0].row, 3);
});

await test('YJM2-013 a later line of the same party that only adds an opening bill is still accepted', async () => {
  const r = await yj.api('POST', 'parties/import', { rows: [
    { 'Party Name': 'Sample Twice Opening', Roles: 'Customer', 'Dhara Days': '30' },
    { 'Party Name': 'Sample Twice Opening', 'Opening Bill No': 'TO-1', 'Opening Date': '01-01-2026', 'Opening Amount': '100', 'Opening Dr/Cr': 'Dr' }], dry: 1 }, 'acc');
  eq(r.body.errors.length, 0);
  eq(r.body.openings, 1);
});


// ---- switched-off masters (added after the first batch) ----
const T = (await import('./yj-harness.mjs'));
const yj2 = await makeYj();
const S2 = yj2.S;

await T.test('YJM2-020 a switched-off broker cannot be set as a party default broker', async () => {
  eq((await yj2.api('POST', 'parties/' + S2.brokerP + '/active', { active: 0 }, 'acc')).status, 200);
  const made = await yj2.api('POST', 'parties', { name: 'Sample Cust IB', roles: ['customer'], broker_id: S2.brokerP }, 'acc');
  eq(made.status, 400, 'a new party cannot take a switched-off broker');
  const edit = await yj2.api('PUT', 'parties/' + S2.custY, { name: 'Sample Customer Y', roles: ['customer'], state_code: '27', broker_id: S2.brokerP }, 'acc');
  eq(edit.status, 400, 'an edit cannot take it either');
});

await T.test('YJM2-020 a party that already has a broker, now switched off, can still be saved without changing the broker', async () => {
  const ok2 = await yj2.api('PUT', 'parties/' + S2.custX, { name: 'Sample Customer X', roles: ['customer'], state_code: '24', gstin: '24AAAAA0007A1Z5', credit_days: 90, interest_on: true, interest_bp: 150, credit_limit: 25000000, broker_id: S2.brokerP }, 'acc');
  eq(ok2.status, 200);
});

await T.test('YJM2-020 an Excel line with a switched-off broker name is refused', async () => {
  const r = await yj2.api('POST', 'parties/import', { rows: [{ 'Party Name': 'Sample Imp Off Broker', Roles: 'Customer', 'Default Broker': 'Sample Broker P' }], dry: 1 }, 'acc');
  eq(r.body.errors.length, 1);
});

await T.test('YJM2-021 a switched-off process cannot get a new party rate', async () => {
  const pr = await yj2.api('POST', 'processes', { name: 'Sample Proc Off', for_type: 'mill', rate: 100 }, 'acc');
  eq((await yj2.api('POST', 'processes/' + pr.body.id + '/active', { active: 0 }, 'acc')).status, 200);
  const r = await yj2.api('PUT', 'party-rates/' + S2.millM1, { rates: [{ process_id: pr.body.id, rate: 500 }] }, 'acc');
  eq(r.status, 400);
});

await T.test('YJM2-022 opening balances do not take a switched-off quality or colour', async () => {
  const q = await yj2.api('POST', 'qualities', { name: 'Sample Quality Off' }, 'acc');
  await yj2.api('POST', 'qualities/' + q.body.id + '/active', { active: 0 }, 'acc');
  const g = await yj2.api('POST', 'admin/opening/grey', { rows: [{ weaver_id: S2.weaverA, quality_id: q.body.id, rate: 1000, tps: [100] }] }, 'owner');
  eq(g.status, 400);
  const col = await yj2.api('POST', 'colours', { name: 'Sample Colour Off' }, 'acc');
  await yj2.api('POST', 'colours/' + col.body.id + '/active', { active: 0 }, 'acc');
  const f = await yj2.api('POST', 'admin/opening/finish', { rows: [{ quality_id: S2.q1, colour_id: col.body.id, mtr: 100, cost_rate: 10 }] }, 'owner');
  eq(f.status, 400);
});

done();
