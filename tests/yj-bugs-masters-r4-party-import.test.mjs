// YJ masters round 4 bug fixes (party Excel import). Made-up data only. Run: node tests/yj-bugs-masters-r4-party-import.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const GST = '24BBBBB1111B1Z5';

await test('YJM4-016 a later line with the same GSTIN but another party name is refused, not merged into the first party', async () => {
  const r = await yj.api('POST', 'parties/import', { rows: [
    { 'Party Name': 'Sample Gst Alpha', Roles: 'Customer', GSTIN: GST, 'State Code': '24' },
    { 'Party Name': 'Sample Gst Beta', Roles: 'Customer', GSTIN: GST, 'State Code': '24', 'Opening Bill No': 'OB-BETA', 'Opening Date': '01-04-2026', 'Opening Amount': '1000', 'Opening Dr/Cr': 'Dr' },
  ] }, 'owner');
  eq(r.status, 200);
  eq(r.body.errors.length, 1, 'the second line is refused: ' + JSON.stringify(r.body.errors));
  ok(/Sample Gst Alpha/.test(r.body.errors[0].message), 'message names the first line: ' + r.body.errors[0].message);
  eq(yj.q('SELECT name FROM yj_parties WHERE gstin=?', GST).length, 1, 'one party only');
  eq(yj.q("SELECT id FROM yj_bills WHERE doc_no='OB-BETA'").length, 0, 'the opening bill of the second name is not posted to the first party');
});

await test('YJM4-016 a later line with the same GSTIN and the same name (other spacing or capitals) is still fine', async () => {
  const r = await yj.api('POST', 'parties/import', { rows: [
    { 'Party Name': 'Sample Gst Alpha', Roles: 'Customer', GSTIN: GST, 'State Code': '24' },
    { 'Party Name': '  sample   GST alpha ', Roles: 'Customer', GSTIN: GST, 'State Code': '24', 'Opening Bill No': 'OB-ALPHA', 'Opening Date': '01-04-2026', 'Opening Amount': '500', 'Opening Dr/Cr': 'Dr' },
  ] }, 'owner');
  eq(r.body.errors.length, 0, JSON.stringify(r.body.errors));
  eq(yj.q("SELECT id FROM yj_bills WHERE doc_no='OB-ALPHA'").length, 1, 'its opening bill is posted');
});

done();
