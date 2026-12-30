// YJ tax hunt tests (GST, TDS): made-up data only. Run: node tests/yj-tax-hunt.test.mjs
import { makeYj, core, calc, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const c = yj.c();
const FROM = '2026-04-01', TO = '2026-12-31';

// two walk-in buyers without GSTIN: one in Maharashtra (inter-state), one in Gujarat (same state)
await core.batch(yj.db, [
  core.ins(c, 'yj_parties', { id: 'P_W_MH', name: 'Sample Walkin MH', phone: '0000000000', city: 'Sample City', state_code: '27', state: 'Maharashtra', [core.ROLE_COL.customer]: 1 }),
  core.ins(c, 'yj_parties', { id: 'P_W_GJ', name: 'Sample Walkin GJ', phone: '0000000000', city: 'Sample City', state_code: '24', state: 'Gujarat', [core.ROLE_COL.customer]: 1 })]);

// a credit note against an invoice (no lines of its own: its tax follows the invoice's rate)
async function creditNote({ no, date, cust, taxable, gst_bp = 500, invoice_id = null }) {
  const party = yj.q1('SELECT * FROM yj_parties WHERE id=?', cust), co = yj.q1("SELECT state_code FROM yj_company WHERE id='YJ'");
  const g = calc.gstSplit({ taxable, gstBp: gst_bp, fromState: co.state_code, toState: party.state_code || calc.stateOfGstin(party.gstin) || co.state_code });
  const id = core.newId('cn');
  await core.batch(yj.db, [core.ins(c, 'yj_credit_notes', { id, cn_no: no, date, customer_id: cust, invoice_id, kind: 'return', reason: 'Sample return', roll_count: 1, mtr: 200, taxable,
    cgst: g.cgst, sgst: g.sgst, igst: g.igst, round_off: 0, total: taxable + g.tax, irn_status: 'na', cancelled: 0 }),
    core.ins(c, 'yj_credit_note_lines', { id: core.newId('cnl'), cn_id: id, hsn: '5208', mtr: 200, rate: 0, amount: taxable, gst_bp })]);
  return { id, ...g };
}

// ---- YJX-01 (EON-F03-002, owner rule): CDNUR lists every note to an unregistered buyer; typ B2CL when inter-state over the limit (by the original invoice), else B2CS. B2CS notes are not netted into the B2CS line ----
await test('YJX-01 CDNUR: the inter-state note of an invoice over the limit is B2CL; the small same-state note is listed as B2CS and does not reduce the B2CS line', async () => {
  const big = await yj.fx.invoice({ customer_id: 'P_W_MH', taxable: 30000000, gst_bp: 500, date: '2026-10-01' });   // Rs 3 lakh + IGST: over Rs 2.5 lakh, inter-state
  await creditNote({ no: 'YJ-CN-T-1', date: '2026-10-05', cust: 'P_W_MH', taxable: 5000000, invoice_id: big.id });  // Rs 50,000
  const small = await yj.fx.invoice({ customer_id: 'P_W_GJ', taxable: 1000000, gst_bp: 500, date: '2026-10-02' }); // Rs 10,000, same state
  await creditNote({ no: 'YJ-CN-T-2', date: '2026-10-06', cust: 'P_W_GJ', taxable: 200000, invoice_id: small.id });  // Rs 2,000
  const r = (await yj.api('GET', 'gst/gstr1-json?from=' + FROM + '&to=' + TO)).body.gstr1;
  const cd = r.cdnur.find(n => n.nt_num === 'YJ-CN-T-1');
  ok(cd, 'the inter-state note of an invoice over the B2CL limit is in cdnur');
  eq(cd.typ, 'B2CL', 'its typ is B2CL');
  eq(cd.pos, '27', 'place of supply');
  eq(cd.val, 5250000 / 100, 'value with IGST, in rupees: 52,500');
  const sm = r.cdnur.find(n => n.nt_num === 'YJ-CN-T-2');
  ok(sm, 'the small same-state note is listed in cdnur');
  eq(sm.typ, 'B2CS', 'its typ is B2CS (same state)');
  const e = r.b2cs.find(x => x.pos === '24' && x.rt === 5);
  ok(e, 'the Gujarat B2CS line exists');
  eq(e.txval, 10000, 'B2CS taxable is the invoice (Rs 10,000); the note is not netted into B2CS');
  eq(e.camt, 250, 'CGST is the invoice (Rs 250)');
  eq(e.samt, 250, 'SGST is the invoice (Rs 250)');
  ok(!r.b2cs.some(x => x.pos === '27'), 'the B2CL note is not netted in B2CS');
});

// ---- YJX-02: the TDS summary reads the financial year of the period (a past period showed 0 payable) ----
await test('YJX-02 TDS summary of a past period uses that period\'s financial year (payable and deposited)', async () => {
  await core.batch(yj.db, [core.tdsEntry(c, { date: '2025-06-10', direction: 'payable', section: '194C', party_id: yj.S.millM1, pan: 'AAACA0003A', base: 5000000, rate_bp: 200,
    amount: 100000, src_type: 'purchase_bill', src_id: 'T-OLD-1', doc_no: 'MB-OLD-1' })]);
  const s = (await yj.api('GET', 'tds/summary?from=2025-04-01&to=2025-07-31')).body;
  eq(s.fy, '2526', 'the financial year of the period');
  eq(s.deducted, 100000, 'deducted in the period');
  eq(s.payable, 100000, 'payable to deposit in that year (not the year of today)');
  eq(s.deposited, 0, 'nothing deposited');
});

// ---- YJX-03: the GST summary 180-day reversal is as on the period end (the tab and the KPI agree) ----
await test('YJX-03 GST summary 180-day reversal KPI is as on the period end, like the 180-day tab', async () => {
  const old = await yj.fx.purchaseBill({ type: 'grey', taxable: 10000000, date: '2026-03-01', bill_no: 'SB-OLD-T1' });
  await yj.fx.settle({ bill_id: old.bill_id, amount: old.net, date: '2026-11-15' });   // paid after the period below
  const sum = (await yj.api('GET', 'gst/summary?from=2026-04-01&to=2026-10-31')).body;
  const tab = (await yj.api('GET', 'gst/reversal?asOn=2026-10-31')).body;
  eq(tab.rows.length, 1, 'the 180-day tab lists the bill unpaid on 31 Oct');
  eq(sum.reversal_count, tab.rows.length, 'the KPI count is the tab count');
  eq(sum.reversal_itc, tab.total_itc, 'the KPI ITC is the tab ITC');
  ok(sum.reversal_itc > 0, 'the ITC to reverse is positive');
});

done();
