// YM7: GSTR-1 upload gives one line per GST rate of an invoice. YM10: an interest debit note keeps the GST it was made with.
// Interest takes the GST rate of the invoice it is for (CGST Sec 15(2)(d)); interest debit notes are debit notes in the upload.
// Made-up data only. Run: node tests/yj-ym-7-10.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
yj.db.raw.exec("UPDATE yj_qualities SET gst_bp=1200 WHERE id='Q_q2'; UPDATE yj_parties SET interest_on=1, interest_bp=150, credit_days=30 WHERE id='P_custZ'");
const call = async (m, p, b, who) => { const r = await api(m, p, b, who); if (r.status !== 200) throw new Error(m + ' ' + p + ' -> ' + r.status + ' ' + JSON.stringify(r.body)); return r.body; };
const r2 = n => Math.round(n * 100);   // rupees in the upload -> paise

// one invoice with two rates: 100 m at Rs 100 (5%) and 100 m at Rs 200 (12%)
async function mixedInvoice(customer_id, date) {
  const a = await yj.fx.rolls({ count: 1, mtr: 10000, quality_id: S.q1 }), b = await yj.fx.rolls({ count: 1, mtr: 10000, quality_id: S.q2 });
  const ch = await call('POST', 'sale-challans', { date, customer_id, items: [{ roll_id: a[0].id, rate: 10000 }, { roll_id: b[0].id, rate: 20000 }] });
  const inv = await call('POST', 'invoices', { challan_ids: [ch.id], date });
  return { ...yj.q1('SELECT * FROM yj_invoices WHERE id=?', inv.id), rolls: [a[0], b[0]] };
}
const invX = await mixedInvoice(S.custX, '2026-08-10');    // registered, Gujarat: CGST + SGST
const invZ = await mixedInvoice(S.custZ, '2026-08-12');    // no GSTIN
const invY = await mixedInvoice(S.custY, '2026-08-14');    // registered, Maharashtra: IGST
const AUG = '?from=2026-08-01&to=2026-08-31';

await test('YM7 an invoice with 5% and 12% goods has two rate lines in the upload, never a blended rate', async () => {
  eq(invX.taxable, 3000000); eq(invX.cgst + invX.sgst, 50000 + 240000);
  const j = (await call('GET', 'gst/gstr1-json' + AUG)).gstr1;
  const inv = j.b2b.find(x => x.ctin === '24AAAAA0007A1Z5').inv.find(i => i.inum === invX.invoice_no);
  eq(inv.itms.length, 2, JSON.stringify(inv.itms));
  const by = Object.fromEntries(inv.itms.map(i => [i.itm_det.rt, i.itm_det]));
  eq(Object.keys(by).sort(), ['12', '5']);
  eq([by[5].txval, by[5].camt, by[5].samt, by[5].iamt], [10000, 250, 250, 0]);
  eq([by[12].txval, by[12].camt, by[12].samt, by[12].iamt], [20000, 1200, 1200, 0]);
  eq(new Set(inv.itms.map(i => i.num)).size, 2, 'each rate line has its own number');
  const igst = j.b2b.find(x => x.ctin === '27AAAAA0008A1Z5').inv[0];
  eq(igst.itms.map(i => [i.itm_det.rt, i.itm_det.iamt]).sort((a, b) => a[0] - b[0]), [[5, 500], [12, 2400]]);
  for (const x of j.b2b) for (const i of x.inv) for (const t of i.itms) ok([0, 5, 12, 18, 28].includes(t.itm_det.rt), 'slab rate only: ' + t.itm_det.rt);
});

await test('YM7 B2C sales are summed by place of supply and real rate; the upload totals equal the GSTR-1 screen', async () => {
  const j = (await call('GET', 'gst/gstr1-json' + AUG)).gstr1, scr = await call('GET', 'gst/gstr1' + AUG);
  eq(j.b2cs.map(e => [e.rt, e.txval, e.camt]).sort((a, b) => a[0] - b[0]), [[5, 10000, 250], [12, 20000, 1200]]);
  let tx = 0, tax = 0;
  for (const x of j.b2b) for (const i of x.inv) for (const t of i.itms) { tx += r2(t.itm_det.txval); tax += r2(t.itm_det.iamt + t.itm_det.camt + t.itm_det.samt); }
  for (const e of j.b2cs) { tx += r2(e.txval); tax += r2(e.iamt + e.camt + e.samt); }
  eq(tx, scr.totals.taxable, 'taxable: upload = screen'); eq(tax, scr.totals.gst, 'tax: upload = screen');
  eq(tx, 9000000); eq(tax, 3 * 290000);
});

await test('YM7 a credit note for the 12% roll shows the 12% line only', async () => {
  const items = yj.q('SELECT * FROM yj_invoice_items WHERE invoice_id=?', invX.id), it = items.find(i => i.gst_bp === 1200);
  const cn = await api('POST', 'credit-notes', { invoice_id: invX.id, kind: 'return', date: '2026-09-05', reason: 'Sample return', lines: [{ roll_id: it.roll_id, invoice_item_id: it.id, godown_id: S.godown }] });
  eq(cn.status, 200, JSON.stringify(cn.body));
  const j = (await call('GET', 'gst/gstr1-json?from=2026-09-01&to=2026-09-30')).gstr1;
  const nt = j.cdnr[0].nt[0]; eq(nt.ntty, 'C');
  eq(nt.itms.map(i => [i.itm_det.rt, i.itm_det.txval, i.itm_det.camt]), [[12, 20000, 1200]]);
});

let note, noteZ;
await test('interest debit note takes the GST rates of its invoice, pro rata to taxable value, and stores them', async () => {
  const bill = yj.q1("SELECT id FROM yj_bills WHERE doc_type='invoice' AND doc_id=?", invY.id);
  const pv = await call('GET', `interest/preview?party_id=${S.custY}&asOn=2026-12-20&bills=${bill.id}`);
  ok(pv.amount > 0, 'interest is due'); ok(pv.gst > 0, 'GST is charged on interest of taxed goods: ' + JSON.stringify(pv).slice(0, 300));
  const r = await call('POST', 'interest/notes', { party_id: S.custY, date: '2026-12-20', bill_ids: [bill.id] });
  note = yj.q1('SELECT * FROM yj_interest_notes WHERE id=?', r.id);
  const tax = yj.q('SELECT * FROM yj_interest_note_tax WHERE note_id=? ORDER BY gst_bp', note.id);
  eq(tax.map(t => t.gst_bp), [500, 1200]);
  eq(tax[0].taxable + tax[1].taxable, note.amount, 'the interest is split over the rates');
  ok(Math.abs(tax[1].taxable - 2 * tax[0].taxable) <= 2, 'pro rata to taxable 1 : 2 -> ' + tax[0].taxable + ' / ' + tax[1].taxable);
  eq(tax[0].igst, calc5(tax[0].taxable)); eq(tax[1].igst, Math.round(tax[1].taxable * 12 / 100)); eq(tax[0].cgst + tax[1].cgst, 0, 'other state: IGST');
  eq(note.gst, tax[0].igst + tax[1].igst); eq(note.total, note.amount + note.gst); eq(pv.gst, note.gst, 'preview = saved');
  const gl = yj.q("SELECT ledger_id, SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type='interest_note' AND src_id=? GROUP BY ledger_id", note.id);
  eq(gl.reduce((s, l) => s + l.dr, 0), gl.reduce((s, l) => s + l.cr, 0)); eq(gl.find(l => l.ledger_id === core.LED.IGST_OUT).cr, note.gst);
  // a customer without GSTIN in the same state: CGST + SGST
  const bz = yj.q1("SELECT id FROM yj_bills WHERE doc_type='invoice' AND doc_id=?", invZ.id);
  const rz = await call('POST', 'interest/notes', { party_id: S.custZ, date: '2026-12-21', bill_ids: [bz.id] });
  noteZ = yj.q1('SELECT * FROM yj_interest_notes WHERE id=?', rz.id); ok(noteZ.gst > 0);
});
function calc5(t) { return Math.round(t * 5 / 100); }

await test('YM10 changing the GST-on-interest setting later does not change a posted note in GSTR-1, GSTR-3B or the reports', async () => {
  const DEC = '?from=2026-12-01&to=2026-12-31';
  const before = [await call('GET', 'gst/gstr1' + DEC), await call('GET', 'gst/gstr3b' + DEC), await call('GET', 'reports/gstr1' + DEC), await call('GET', 'reports/gstr3b' + DEC)];
  eq((await api('PUT', 'rules/settings', { interest_gst_bp: 1800 })).status, 200);
  const after = [await call('GET', 'gst/gstr1' + DEC), await call('GET', 'gst/gstr3b' + DEC), await call('GET', 'reports/gstr1' + DEC), await call('GET', 'reports/gstr3b' + DEC)];
  eq(JSON.stringify(after[0].totals), JSON.stringify(before[0].totals)); eq(JSON.stringify(after[1].out), JSON.stringify(before[1].out));
  eq(JSON.stringify(after[2].rows), JSON.stringify(before[2].rows)); eq(JSON.stringify(after[3].rows), JSON.stringify(before[3].rows));
  const d = after[0].notes.find(n => n.no === note.note_no); eq(d.gst, note.gst); eq(d.igst, note.gst); eq(d.total, note.total);
  eq(after[0].totals.gst, note.gst + noteZ.gst, 'screen total = the stored tax of the two notes');
  eq(after[1].out.gst, note.gst + noteZ.gst, 'GSTR-3B output = the same');
  const rep = after[2].rows.find(r => r.section === 'Interest debit notes'); eq(rep.tax, note.gst + noteZ.gst, 'report = screen'); eq(rep.taxable, note.amount + noteZ.amount);
  eq(after[3].rows[0].igst + after[3].rows[0].cgst + after[3].rows[0].sgst, note.gst + noteZ.gst, 'GSTR-3B report = screen');
});

await test('YM10 a note made before this rule (no stored tax) shows the tax of its ledger lines, whatever the setting is now', async () => {
  // made the old way: Rs 1,000.00 interest, 18% CGST + SGST in the ledger, nothing stored on the note; the setting is then changed to 5%
  const id = 'in_old1';
  await core.batch(yj.db, [core.ins(c, 'yj_interest_notes', { id, note_no: 'YJ-INT-OLD-1', date: '2026-10-15', party_id: S.custX, amount: 100000, gst: 18000, total: 118000, status: 'posted' }),
    core.post(c, { date: '2026-10-15', vtype: 'Interest', vno: 'YJ-INT-OLD-1', src_type: 'interest_note', src_id: id, lines: [{ ledger: core.LED.DEBTORS, party: S.custX, dr: 118000 }, { ledger: core.LED.INTEREST_INCOME, cr: 100000 }, { ledger: core.LED.CGST_OUT, cr: 9000 }, { ledger: core.LED.SGST_OUT, cr: 9000 }] })]);
  eq((await api('PUT', 'rules/settings', { interest_gst_bp: 500 })).status, 200);
  const OCT = '?from=2026-10-01&to=2026-10-31';
  const g = await call('GET', 'gst/gstr1' + OCT), d = g.notes.find(n => n.no === 'YJ-INT-OLD-1');
  eq([d.taxable, d.cgst, d.sgst, d.igst, d.gst, d.total], [100000, 9000, 9000, 0, 18000, 118000]);
  eq((await call('GET', 'gst/gstr3b' + OCT)).out.gst, 18000);
  eq((await call('GET', 'reports/gstr1' + OCT)).rows.find(r => r.section === 'Interest debit notes').tax, 18000);
  const j = (await call('GET', 'gst/gstr1-json' + OCT)).gstr1;
  eq(j.cdnr[0].nt[0].itms.map(i => [i.itm_det.rt, i.itm_det.txval, i.itm_det.camt, i.itm_det.samt]), [[18, 1000, 90, 90]]);
});

await test('a bill that is not an invoice (opening bill) uses the GST-on-interest setting as the fallback rate', async () => {
  const b = core.bill(c, { side: 'R', party_id: S.custX, doc_type: 'opening', doc_no: 'OP-SAMPLE-1', doc_date: '2026-04-01', credit_days: 30, amount: 5000000, interest_bp: 150 });
  await core.batch(yj.db, [b.stmt]);
  const r = await call('POST', 'interest/notes', { party_id: S.custX, date: '2026-11-25', bill_ids: [b.id] });
  const tax = yj.q('SELECT * FROM yj_interest_note_tax WHERE note_id=?', r.id);
  eq(tax.length, 1); eq(tax[0].gst_bp, 500, 'the setting (5% now)'); eq(tax[0].taxable, r.amount); eq(tax[0].cgst + tax[0].sgst, r.gst);
});

await test('GSTR-1 upload: interest debit notes are debit notes (registered in cdnr, unregistered in cdnur); upload, screen and report agree', async () => {
  const DEC = '?from=2026-12-01&to=2026-12-31';
  const j = (await call('GET', 'gst/gstr1-json' + DEC)).gstr1, scr = await call('GET', 'gst/gstr1' + DEC), rep = await call('GET', 'reports/gstr1' + DEC);
  const reg = j.cdnr.find(x => x.ctin === '27AAAAA0008A1Z5').nt.find(n => n.nt_num === note.note_no);
  ok(reg, 'the note is in cdnr'); eq(reg.ntty, 'D'); eq(reg.itms.length, 2); eq(reg.nt_dt, '20-12-2026'); eq(r2(reg.val), note.total);
  const cz = j.cdnur.find(n => n.nt_num === noteZ.note_no);
  ok(cz, 'an unregistered note of this state is in cdnur (owner rule: B2CS typ, not netted)'); eq(cz.typ, 'B2CS', 'typ B2CS');
  let tx = 0, tax = 0;
  const add = (itms, sign) => { for (const t of itms) { tx += sign * r2(t.itm_det.txval); tax += sign * r2(t.itm_det.iamt + t.itm_det.camt + t.itm_det.samt); } };
  for (const x of j.b2b) for (const i of x.inv) add(i.itms, 1);
  for (const e of j.b2cs) { tx += r2(e.txval); tax += r2(e.iamt + e.camt + e.samt); }
  for (const x of j.cdnr) for (const n of x.nt) add(n.itms, n.ntty === 'D' ? 1 : -1);
  for (const n of j.cdnur) add(n.itms, n.ntty === 'D' ? 1 : -1);
  eq(tx, scr.totals.taxable, 'taxable: upload = screen'); eq(tax, scr.totals.gst, 'tax: upload = screen');
  eq(rep.rows.reduce((s, r) => s + r.taxable, 0), scr.totals.taxable, 'taxable: report = screen'); eq(rep.rows.reduce((s, r) => s + r.tax, 0), scr.totals.gst, 'tax: report = screen');
});

await test('cancelling a new note removes its ledger lines; it leaves GSTR-1', async () => {
  eq((await api('POST', `interest/notes/${noteZ.id}/cancel`, {})).status, 200);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_type='interest_note' AND src_id=?", noteZ.id).n, 0);
  const scr = await call('GET', 'gst/gstr1?from=2026-12-01&to=2026-12-31'); eq(scr.totals.gst, note.gst);
});

done();
