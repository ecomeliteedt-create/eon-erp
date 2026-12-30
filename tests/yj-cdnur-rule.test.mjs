// CDNUR type rule (owner decision, GSTR-1): typ B2CL when the note relates to an inter-state supply AND the ORIGINAL invoice
// value is over Rs 2,50,000; otherwise B2CS. The original invoice decides, not the note's own value. Made-up data only.
// Run: node --no-warnings tests/yj-cdnur-rule.test.mjs
import { makeYj, core, calc, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const c = yj.c();
const FROM = '2026-04-01', TO = '2026-12-31';

await core.batch(yj.db, [
  core.ins(c, 'yj_parties', { id: 'P_R_MH', name: 'Sample Walkin MH A', phone: '0000000000', city: 'Sample City', state_code: '27', state: 'Maharashtra', [core.ROLE_COL.customer]: 1 }),
  core.ins(c, 'yj_parties', { id: 'P_R_MH2', name: 'Sample Walkin MH B', phone: '0000000000', city: 'Sample City', state_code: '27', state: 'Maharashtra', [core.ROLE_COL.customer]: 1 }),
  core.ins(c, 'yj_parties', { id: 'P_R_MH3', name: 'Sample Walkin MH C', phone: '0000000000', city: 'Sample City', state_code: '27', state: 'Maharashtra', [core.ROLE_COL.customer]: 1 }),
  core.ins(c, 'yj_parties', { id: 'P_R_GJ', name: 'Sample Walkin GJ', phone: '0000000000', city: 'Sample City', state_code: '24', state: 'Gujarat', [core.ROLE_COL.customer]: 1 })]);

// a credit note against an invoice (its tax follows the invoice's rate; the note's own value is what is passed in)
async function creditNote({ no, date, cust, taxable, gst_bp = 500, invoice_id = null }) {
  const party = yj.q1('SELECT * FROM yj_parties WHERE id=?', cust), co = yj.q1("SELECT state_code FROM yj_company WHERE id='YJ'");
  const g = calc.gstSplit({ taxable, gstBp: gst_bp, fromState: co.state_code, toState: party.state_code || calc.stateOfGstin(party.gstin) || co.state_code });
  const id = core.newId('cn');
  await core.batch(yj.db, [core.ins(c, 'yj_credit_notes', { id, cn_no: no, date, customer_id: cust, invoice_id, kind: 'return', reason: 'Sample return', roll_count: 1, mtr: 200, taxable,
    cgst: g.cgst, sgst: g.sgst, igst: g.igst, round_off: 0, total: taxable + g.tax, irn_status: 'na', cancelled: 0 }),
    core.ins(c, 'yj_credit_note_lines', { id: core.newId('cnl'), cn_id: id, hsn: '5208', mtr: 200, rate: 0, amount: taxable, gst_bp })]);
  return { id, ...g };
}
const cdnurOf = async () => (await yj.api('GET', 'gst/gstr1-json?from=' + FROM + '&to=' + TO)).body.gstr1.cdnur;

// A: inter-state, original invoice Rs 3,15,000 with IGST (over Rs 2.5 lakh); the note is Rs 50,000 -> B2CL
await test('CDNUR-RULE-A: inter-state note whose original invoice is over Rs 2.5 lakh is typ B2CL', async () => {
  const inv = await yj.fx.invoice({ customer_id: 'P_R_MH', taxable: 30000000, gst_bp: 500, date: '2026-10-01' });
  await creditNote({ no: 'RULE-A-1', date: '2026-10-05', cust: 'P_R_MH', taxable: 5000000, invoice_id: inv.id });
  const n = (await cdnurOf()).find(x => x.nt_num === 'RULE-A-1');
  ok(n, 'the note is in cdnur');
  eq(n.typ, 'B2CL', 'typ B2CL: inter-state and the original invoice is over the limit');
  eq(n.pos, '27', 'place of supply');
});

// B: inter-state, original invoice Rs 2,41,500 with IGST (at or below the limit); the note itself is Rs 2,62,500 (over) -> B2CS
await test('CDNUR-RULE-B: inter-state note whose original invoice is at or below Rs 2.5 lakh is typ B2CS, even if the note itself is over the limit', async () => {
  const inv = await yj.fx.invoice({ customer_id: 'P_R_MH2', taxable: 23000000, gst_bp: 500, date: '2026-10-02' });
  await creditNote({ no: 'RULE-B-1', date: '2026-10-06', cust: 'P_R_MH2', taxable: 25000000, invoice_id: inv.id });
  const n = (await cdnurOf()).find(x => x.nt_num === 'RULE-B-1');
  ok(n, 'the note is in cdnur');
  eq(n.typ, 'B2CS', 'typ B2CS: the original invoice decides, and it is under the limit');
  eq(n.val, 262500, 'the note keeps its own value (Rs 2,62,500)');
});

// C: intra-state, original invoice Rs 3,15,000 (over the limit, but same state); the note is Rs 50,000 -> B2CS
await test('CDNUR-RULE-C: intra-state note is typ B2CS, even when the original invoice is over Rs 2.5 lakh', async () => {
  const inv = await yj.fx.invoice({ customer_id: 'P_R_GJ', taxable: 30000000, gst_bp: 500, date: '2026-10-03' });
  await creditNote({ no: 'RULE-C-1', date: '2026-10-07', cust: 'P_R_GJ', taxable: 5000000, invoice_id: inv.id });
  const n = (await cdnurOf()).find(x => x.nt_num === 'RULE-C-1');
  ok(n, 'the note is in cdnur');
  eq(n.typ, 'B2CS', 'typ B2CS: not an inter-state supply');
});

// D: no original invoice found (no link): the note's own place of supply and value are used -> B2CL here
await test('CDNUR-RULE-D: note with no original invoice found uses its own inter-state flag and value (over the limit: B2CL)', async () => {
  await creditNote({ no: 'RULE-D-1', date: '2026-10-08', cust: 'P_R_MH3', taxable: 30000000, invoice_id: null });
  const n = (await cdnurOf()).find(x => x.nt_num === 'RULE-D-1');
  ok(n, 'the note is in cdnur');
  eq(n.typ, 'B2CL', 'original invoice not found: the note itself is inter-state and over the limit');
});

done();
