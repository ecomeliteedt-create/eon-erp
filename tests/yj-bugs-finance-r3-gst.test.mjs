// YJ finance round 3 regressions: HSN and GSTR-1 reports must agree with the GST screens (credit notes and interest debit notes).
// Made-up data only. Run: node tests/yj-bugs-finance-r3-gst.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;

async function creditNote({ no, date, taxable, cgst, sgst, igst, invoice, customer }) {
  const id = core.newId('cn'), total = taxable + cgst + sgst + igst;
  await core.batch(yj.db, [core.ins(yj.c(), 'yj_credit_notes', { id, cn_no: no, date, customer_id: customer, invoice_id: invoice, kind: 'return', reason: 'Sample return',
    roll_count: 0, mtr: 0, taxable, cgst, sgst, igst, round_off: 0, total, irn_status: 'na', cancelled: 0 })]);
  return id;
}

await test('YJF3-007 HSN summary: credit notes take their taxable value off the HSN line (same as the GST screen HSN table)', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 1000000, gst_bp: 500, date: '2026-11-05', credit_days: 30 });
  yj.db.raw.prepare("UPDATE yj_invoice_lines SET hsn='5208' WHERE invoice_id=?").run(inv.id);
  const invLines = yj.q('SELECT COUNT(*) AS n FROM yj_invoice_lines WHERE invoice_id=?', inv.id)[0].n;
  if (!invLines) { // the fixture writes no lines: add one so the HSN report has a row
    yj.db.raw.prepare("INSERT INTO yj_invoice_lines (id, invoice_id, hsn, gst_bp, mtr, rate, amount, cgst, sgst, igst) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(core.newId('il'), inv.id, '5208', 500, 10000, 1000, 1000000, 25000, 25000, 0);
  }
  const cn = await creditNote({ no: 'CN-R3-7', date: '2026-11-20', taxable: 200000, cgst: 5000, sgst: 5000, igst: 0, invoice: inv.id, customer: S.custX });
  yj.db.raw.prepare("INSERT INTO yj_credit_note_lines (id, cn_id, hsn, mtr, rate, amount, gst_bp) VALUES (?,?,?,?,?,?,?)").run(core.newId('cnl'), cn, '5208', 2000, 100, 200000, 500);
  const h = await api('GET', 'reports/hsn?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(h.status, 200, 'HSN report opens');
  const line = h.body.rows.find(r => r.hsn === '5208' && r.rate === 500);
  ok(line, 'HSN 5208 at 5% is listed');
  const g = await api('GET', 'gst/gstr1?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  const tax = g.body.hsn.find(r => r.hsn === '5208' && r.gst_bp === 500);
  eq(line.taxable, tax.taxable, 'HSN report taxable equals the GST screen HSN table');
  eq(line.cgst, tax.cgst, 'HSN report CGST equals the GST screen HSN table');
});

await test('YJF3-008 GSTR-1 report: interest debit notes are in the report, so its total equals the GST screen output', async () => {
  // invoice Rs 10,000 due 30 days after 01-01-2026: overdue; interest note raised on 01-12-2026
  await yj.fx.invoice({ customer_id: S.custX, taxable: 1000000, gst_bp: 0, date: '2026-01-01', credit_days: 30, interest_bp: 150 });
  const bills = yj.q("SELECT id FROM yj_bills WHERE party_id=? AND doc_type='invoice' AND doc_date='2026-01-01'", S.custX).map(b => b.id);
  const n = await api('POST', 'interest/notes', { party_id: S.custX, date: '2026-12-01', bill_ids: bills, rate_bp: 150 }, 'acc');
  eq(n.status, 200, 'interest note saved');
  const g = await api('GET', 'gst/gstr1?from=2026-12-01&to=2026-12-31', undefined, 'owner');
  const r = await api('GET', 'reports/gstr1?from=2026-12-01&to=2026-12-31', undefined, 'owner');
  eq(r.status, 200, 'GSTR-1 report opens');
  const tot = r.body.rows.reduce((s, x) => s + x.taxable, 0);
  eq(tot, g.body.totals.taxable, 'GSTR-1 report taxable equals the GST screen output taxable (interest note included)');
});

done();
