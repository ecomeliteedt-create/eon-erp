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

done();
