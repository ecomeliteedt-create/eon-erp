// YJ tests: purchase-bills (Pending Weaver Bills, Grey Return / Debit Note). Made-up data only. Run: node tests/yj-purchase-bills.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const D20 = calc.addDays(TODAY, -20), D5 = calc.addDays(TODAY, -5);
const glSum = (type, id) => yj.q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr, COUNT(*) AS n FROM yj_gl WHERE src_type=? AND src_id=?', type, id);
const glOf = (type, id, ledger) => yj.q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl WHERE src_type=? AND src_id=? AND ledger_id=?', type, id, ledger);
const lotRow = id => yj.q1('SELECT * FROM yj_grey_lots WHERE id=?', id);
let n = 0; const inv = () => 'SW/' + String(++n).padStart(4, '0');
const billBody = (lot, x = {}) => ({ weaver_id: S.weaverA, bill_no: inv(), bill_date: TODAY, rate: lot.rate, gst_bp: 500, round_off: 0, tds_on: 0, lines: [{ lot_id: lot.id, mtr: lot.total_mtr }], ...x });

await test('pending list: lot without a bill is listed with estimate, days and KPI', async () => {
  const lot = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  const r = await api('GET', 'weaver-bills'); eq(r.status, 200);
  const row = r.body.rows.find(x => x.id === lot.id); ok(row, 'lot is pending');
  eq(row.est, 640000); eq(row.days, 20); eq(row.weaver_name, 'Sample Weaver A'); eq(row.total_mtr, 20000);
  eq(r.body.kpi.lots, r.body.rows.length); eq(r.body.kpi.over15, r.body.rows.filter(x => x.days > 15).length);
  eq(r.body.kpi.est, r.body.rows.reduce((s, x) => s + x.est, 0));
  ok(r.body.weavers[S.weaverA].tds_rule, '194Q rule comes with the weaver'); eq(r.body.weavers[S.weaverA].credit_days, 30);
});

await test('attach bill: amounts, balanced purchase entry, open item, lot leaves the list', async () => {
  const lot = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  const body = billBody(lot), r = await api('POST', 'weaver-bills', body, 'acc');
  eq(r.status, 200); eq(r.body.taxable, 640000); eq(r.body.gst, 32000); eq(r.body.total, 672000); eq(r.body.tds, 0); eq(r.body.net_payable, 672000);
  eq(r.body.due_date, calc.addDays(TODAY, 30)); eq(r.body.msme, 0);
  const b = yj.q1('SELECT * FROM yj_purchase_bills WHERE id=?', r.body.id);
  eq(b.type, 'grey'); eq(b.cgst, 16000); eq(b.sgst, 16000); eq(b.igst, 0); eq(b.mtr, 20000); eq(b.rate, 3200); eq(b.credit_days, 30);
  const t = glSum('purchase_bill', b.id); eq(t.dr, t.cr); eq(t.dr, 672000);
  eq(glOf('purchase_bill', b.id, core.LED.GREY_PURCHASE).dr, 640000); eq(glOf('purchase_bill', b.id, core.LED.CGST_IN).dr, 16000); eq(glOf('purchase_bill', b.id, core.LED.SGST_IN).dr, 16000);
  const cr = yj.q1("SELECT cr, party_id, vtype FROM yj_gl WHERE src_type='purchase_bill' AND src_id=? AND ledger_id=?", b.id, core.LED.CREDITORS); eq(cr.cr, 672000); eq(cr.party_id, S.weaverA); eq(cr.vtype, 'Purchase');
  const reg = yj.q1("SELECT * FROM yj_bills WHERE doc_type='weaver_bill' AND doc_id=?", b.id); eq(reg.side, 'P'); eq(reg.amount, 672000); eq(reg.due_date, calc.addDays(TODAY, 30)); eq(reg.itc, 32000);
  const l = lotRow(lot.id); eq(l.bill_status, 'received'); eq(l.bill_id, b.id);
  const link = yj.q1('SELECT * FROM yj_purchase_bill_links WHERE bill_id=?', b.id); eq(link.ref_type, 'grey_lot'); eq(link.amount, 640000);
  ok(!(await api('GET', 'weaver-bills')).body.rows.some(x => x.id === lot.id), 'lot left the pending list');
  ok(yj.q1("SELECT id FROM yj_audit WHERE tbl='yj_purchase_bills' AND row_id=? AND action='add'", b.id), 'audit row');
  const v = await api('GET', 'weaver-bills/' + b.id); eq(v.status, 200); eq(v.body.lots.length, 1); eq(v.body.bill.pending, 672000); eq(v.body.gl.reduce((s, g) => s + g.dr - g.cr, 0), 0);
  const e = await api('GET', 'weaver-bills/entered?from=' + TODAY + '&to=' + TODAY); ok(e.body.rows.some(x => x.id === b.id && x.pay_status === 'Unpaid' && x.lots === lot.lot_no));
});

await test('attach bill: checks (role, fields, other weaver, repeat invoice no, metres differ, future date, lock)', async () => {
  const lot = await yj.fx.lot({ tps: [10000, 10000], rate: 3000, date: D20 });
  eq((await api('POST', 'weaver-bills', billBody(lot), 'godown')).status, 403);
  eq((await api('POST', 'weaver-bills', billBody(lot), 'sales')).status, 403);
  eq((await api('POST', 'weaver-bills', billBody(lot), 'viewer')).status, 403);
  eq((await api('POST', 'weaver-bills', billBody(lot, { bill_no: '' }))).status, 400);
  eq((await api('POST', 'weaver-bills', billBody(lot, { lines: [] }))).status, 400);
  eq((await api('POST', 'weaver-bills', billBody(lot, { rate: 0 }))).status, 400);
  eq((await api('POST', 'weaver-bills', billBody(lot, { rate: 31.5 }))).status, 400);
  eq((await api('POST', 'weaver-bills', billBody(lot, { weaver_id: S.weaverB }))).status, 400);
  eq((await api('POST', 'weaver-bills', billBody(lot, { weaver_id: S.custX }))).status, 400);
  eq((await api('POST', 'weaver-bills', billBody(lot, { bill_date: calc.addDays(TODAY, 1) }))).status, 400);
  eq((await api('POST', 'weaver-bills', billBody(lot, { lines: [{ lot_id: lot.id, mtr: 20000 }, { lot_id: lot.id, mtr: 20000 }] }))).status, 400);
  const used = yj.q1("SELECT bill_no FROM yj_purchase_bills WHERE party_id=? AND type='grey' AND cancelled=0", S.weaverA).bill_no;
  const dup = await api('POST', 'weaver-bills', billBody(lot, { bill_no: used.toLowerCase() })); eq(dup.status, 409); ok(/दोबारा नहीं/.test(dup.body.error.message));
  const diff = await api('POST', 'weaver-bills', billBody(lot, { lines: [{ lot_id: lot.id, mtr: 19900 }] })); eq(diff.status, 409); eq(diff.body.error.need, 'mtr_ok'); eq(diff.body.error.inward_mtr, 20000);
  eq(lotRow(lot.id).bill_status, 'pending');
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', TODAY)]);
  eq((await api('POST', 'weaver-bills', billBody(lot))).status, 423);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '')]);
  const okr = await api('POST', 'weaver-bills', billBody(lot, { mtr_ok: 1, lines: [{ lot_id: lot.id, mtr: 19900 }] })); eq(okr.status, 200); eq(okr.body.taxable, 597000);
  eq((await api('POST', 'weaver-bills', billBody(lot))).status, 409); // the lot has a bill now
});

await test('round-off goes to the Round Off ledger and the entry still balances', async () => {
  const lot = await yj.fx.lot({ tps: [299000], rate: 3150, date: D5 }); // 2,990 m x 31.50 = 94,185.00; GST 4,709.25
  const r = await api('POST', 'weaver-bills', billBody(lot, { round_off: -25 })); eq(r.status, 200);
  eq(r.body.taxable, 9418500); eq(r.body.gst, 470926); // CGST = SGST = 2,354.63 each (half-up to the paisa)
  eq(r.body.total, 9418500 + 470926 - 25);
  const t = glSum('purchase_bill', r.body.id); eq(t.dr, t.cr); eq(glOf('purchase_bill', r.body.id, core.LED.ROUND_OFF).cr, 25);
  const lot2 = await yj.fx.lot({ tps: [10000], rate: 3333, date: D5 });
  const r2 = await api('POST', 'weaver-bills', billBody(lot2, { round_off: 35 })); eq(r2.status, 200);
  eq(glOf('purchase_bill', r2.body.id, core.LED.ROUND_OFF).dr, 35); const t2 = glSum('purchase_bill', r2.body.id); eq(t2.dr, t2.cr); eq(t2.cr, r2.body.total);
  eq((await api('POST', 'weaver-bills', billBody(await yj.fx.lot({ tps: [10000] }), { round_off: 20000 }))).status, 400);
});

await test('bill rate other than the inward rate corrects the lot cost and the mill challan grey value; cancel puts it back', async () => {
  const lot = await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: D20 }), ch = await yj.fx.millChallan({ lot, date: D5 });
  eq(yj.q1('SELECT grey_value FROM yj_mill_challans WHERE id=?', ch.id).grey_value, 320000);
  const r = await api('POST', 'weaver-bills', billBody(lot, { rate: 3300 })); eq(r.status, 200); eq(r.body.taxable, 330000);
  eq(lotRow(lot.id).rate, 3300); eq(yj.q1('SELECT grey_value FROM yj_mill_challans WHERE id=?', ch.id).grey_value, 330000);
  eq(yj.q1('SELECT MIN(rate) AS a, MAX(rate) AS b FROM yj_mill_challan_items WHERE challan_id=?', ch.id).a, 3300);
  eq(yj.q1('SELECT inward_rate FROM yj_weaver_bill_lots WHERE bill_id=?', r.body.id).inward_rate, 3200);
  const c = await api('POST', 'weaver-bills/' + r.body.id + '/cancel', { reason: 'wrong bill' }, 'acc'); eq(c.status, 200);
  const l = lotRow(lot.id); eq(l.rate, 3200); eq(l.bill_status, 'pending'); eq(l.bill_id, null);
  eq(yj.q1('SELECT grey_value FROM yj_mill_challans WHERE id=?', ch.id).grey_value, 320000);
  eq(glSum('purchase_bill', r.body.id).n, 0); eq(yj.q1("SELECT cancelled FROM yj_bills WHERE doc_id=?", r.body.id).cancelled, 1); eq(yj.q1('SELECT cancelled FROM yj_purchase_bills WHERE id=?', r.body.id).cancelled, 1);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_purchase_bill_links WHERE bill_id=?', r.body.id).n, 0);
  ok((await api('GET', 'weaver-bills')).body.rows.some(x => x.id === lot.id), 'lot is pending again');
  eq((await api('POST', 'weaver-bills/' + r.body.id + '/cancel', {})).status, 409);
  const again = await api('POST', 'weaver-bills', billBody(lot, { bill_no: yj.q1('SELECT bill_no FROM yj_purchase_bills WHERE id=?', r.body.id).bill_no })); eq(again.status, 200); // a cancelled bill frees its number
});

await test('several lots on one bill: link amounts add up to the taxable amount', async () => {
  const a = await yj.fx.lot({ tps: [3333], rate: 3131, date: D5 }), b = await yj.fx.lot({ tps: [6667], rate: 3131, date: D5 }), c2 = await yj.fx.lot({ tps: [1111], rate: 3131, date: D5 });
  const r = await api('POST', 'weaver-bills', billBody(a, { rate: 3137, lines: [a, b, c2].map(l => ({ lot_id: l.id, mtr: l.total_mtr })) })); eq(r.status, 200);
  eq(r.body.taxable, calc.amt(11111, 3137));
  eq(yj.q1('SELECT SUM(amount) AS s, COUNT(*) AS n FROM yj_purchase_bill_links WHERE bill_id=?', r.body.id).s, r.body.taxable);
  for (const l of [a, b, c2]) eq(lotRow(l.id).bill_id, r.body.id);
  const t = glSum('purchase_bill', r.body.id); eq(t.dr, t.cr);
});

await test('194Q: TDS only on the part of the year above Rs 50 lakh, posted to TDS Payable, in the TDS register', async () => {
  const w = 'P_weaverQ';
  await core.batch(yj.db, [core.ins(yj.c(), 'yj_parties', { id: w, name: 'Sample Weaver Q', is_weaver: 1, gstin: '24AAACQ0009A1Z5', state_code: '24', state: 'Gujarat', credit_days: 60 })]);
  await yj.fx.purchaseBill({ type: 'grey', party_id: w, taxable: 499000000, date: TODAY }); // Rs 49,90,000 so far this year
  const chk = await api('GET', 'weaver-bills/tds-check?weaver_id=' + w + '&date=' + TODAY + '&taxable=3000000'); eq(chk.body.applies, true); eq(chk.body.on, 2000000); eq(chk.body.amount, 2000); eq(chk.body.year_before, 499000000);
  const lot1 = await yj.fx.lot({ weaver_id: w, tps: [100000], rate: 3000, date: TODAY }); // Rs 30,000: Rs 20,000 is above the limit
  const off = await api('POST', 'weaver-bills', billBody(lot1, { weaver_id: w, tds_on: 0 })); eq(off.status, 200); eq(off.body.tds, 0);
  await api('POST', 'weaver-bills/' + off.body.id + '/cancel', {});
  const r = await api('POST', 'weaver-bills', billBody(lot1, { weaver_id: w, tds_on: 1 })); eq(r.status, 200);
  eq(r.body.taxable, 3000000); eq(r.body.gst, 150000); eq(r.body.total, 3150000); eq(r.body.tds, 2000); eq(r.body.net_payable, 3148000); eq(r.body.due_date, calc.addDays(TODAY, 60));
  const t = glSum('purchase_bill', r.body.id); eq(t.dr, t.cr); eq(glOf('purchase_bill', r.body.id, core.LED.TDS_PAYABLE).cr, 2000); eq(glOf('purchase_bill', r.body.id, core.LED.CREDITORS).cr, 3148000);
  const te = yj.q1("SELECT * FROM yj_tds_entries WHERE src_type='purchase_bill' AND src_id=?", r.body.id); eq(te.section, '194Q'); eq(te.base, 2000000); eq(te.rate_bp, 10); eq(te.amount, 2000); eq(te.party_id, w);
  eq(yj.q1("SELECT amount FROM yj_bills WHERE doc_id=?", r.body.id).amount, 3148000);
  const b = yj.q1('SELECT tds_section, tds_bp, tds FROM yj_purchase_bills WHERE id=?', r.body.id); eq(b.tds_section, '194Q'); eq(b.tds_bp, 10);
  // next bill: the whole bill is above the limit
  const lot2 = await yj.fx.lot({ weaver_id: w, tps: [100000], rate: 3000, date: TODAY });
  const r2 = await api('POST', 'weaver-bills', billBody(lot2, { weaver_id: w, tds_on: 1 })); eq(r2.body.tds, 3000);
  // a weaver far below the limit: ticked or not, no TDS
  const lot3 = await yj.fx.lot({ weaver_id: S.weaverB, tps: [100000], rate: 3000, date: TODAY });
  const r3 = await api('POST', 'weaver-bills', billBody(lot3, { weaver_id: S.weaverB, tds_on: 1 })); eq(r3.status, 200); eq(r3.body.tds, 0); eq(yj.q1("SELECT COUNT(*) AS n FROM yj_tds_entries WHERE src_id=?", r3.body.id).n, 0);
  // MSME weaver (no written agreement): the 15-day clock starts at the invoice date; dhara 45
  eq(r3.body.msme, 1); eq(r3.body.msme_days, 45); eq(r3.body.msme_pay_by, calc.addDays(TODAY, 45)); eq(r3.body.due_date, calc.addDays(TODAY, 45));
  const e = await api('GET', 'weaver-bills/entered?from=' + TODAY + '&to=' + TODAY); eq(e.body.rows.find(x => x.id === r3.body.id).msme_pay_by, calc.addDays(TODAY, 45));
  await core.batch(yj.db, [core.upd(yj.c(), 'yj_parties', S.weaverB, { msme_agreement: 0 })]);
  const r4 = await api('POST', 'weaver-bills', billBody(await yj.fx.lot({ weaver_id: S.weaverB, tps: [10000], rate: 3000, date: TODAY }), { weaver_id: S.weaverB })); eq(r4.body.msme_days, 15); eq(r4.body.msme_pay_by, calc.addDays(TODAY, 15));
  // cancel removes the TDS row too
  await api('POST', 'weaver-bills/' + r2.body.id + '/cancel', {}); eq(yj.q1("SELECT COUNT(*) AS n FROM yj_tds_entries WHERE src_id=?", r2.body.id).n, 0);
});

await test('weaver of another state: IGST', async () => {
  const w = 'P_weaverM';
  await core.batch(yj.db, [core.ins(yj.c(), 'yj_parties', { id: w, name: 'Sample Weaver M', is_weaver: 1, gstin: '27AAACM0010A1Z5', state_code: '27', state: 'Maharashtra', credit_days: 0 })]);
  const lot = await yj.fx.lot({ weaver_id: w, tps: [10000], rate: 4000, date: D5 });
  const r = await api('POST', 'weaver-bills', billBody(lot, { weaver_id: w, gst_bp: 1200, bill_date: D5 })); eq(r.status, 200);
  const b = yj.q1('SELECT * FROM yj_purchase_bills WHERE id=?', r.body.id); eq(b.igst, 48000); eq(b.cgst, 0); eq(b.total, 448000);
  eq(glOf('purchase_bill', b.id, core.LED.IGST_IN).dr, 48000); eq(b.credit_days, 90); eq(b.due_date, calc.addDays(D5, 90)); // no dhara on the party: the default
});

await test('edit bill: old entry is replaced, lots that leave the bill are pending again; paid bill cannot be edited or cancelled', async () => {
  const a = await yj.fx.lot({ tps: [10000], rate: 3000, date: D20 }), b = await yj.fx.lot({ tps: [20000], rate: 3000, date: D20 });
  const r = await api('POST', 'weaver-bills', billBody(a, { rate: 3100, lines: [{ lot_id: a.id, mtr: 10000 }, { lot_id: b.id, mtr: 20000 }] })); eq(r.status, 200); eq(r.body.taxable, 930000);
  const id = r.body.id;
  const e = await api('PUT', 'weaver-bills/' + id, { bill_no: 'SW/EDIT-1', bill_date: D5, rate: 3050, gst_bp: 500, round_off: 0, tds_on: 0, lines: [{ lot_id: a.id, mtr: 10000 }] }, 'acc'); eq(e.status, 200);
  eq(e.body.taxable, 305000); eq(e.body.total, 320250); eq(e.body.due_date, calc.addDays(D5, 30));
  const t = glSum('purchase_bill', id); eq(t.dr, t.cr); eq(t.dr, 320250);
  eq(yj.q1("SELECT date FROM yj_gl WHERE src_id=? LIMIT 1", id).date, D5);
  const reg = yj.q1("SELECT * FROM yj_bills WHERE doc_id=? AND cancelled=0", id); eq(reg.amount, 320250); eq(reg.doc_no, 'SW/EDIT-1'); eq(reg.doc_date, D5);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_bills WHERE doc_id=?", id).n, 1);
  eq(lotRow(a.id).rate, 3050); eq(lotRow(a.id).bill_id, id);
  const lb = lotRow(b.id); eq(lb.bill_status, 'pending'); eq(lb.bill_id, null); eq(lb.rate, 3000);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_purchase_bill_links WHERE bill_id=?', id).n, 1); eq(yj.q1('SELECT inward_rate FROM yj_weaver_bill_lots WHERE bill_id=?', id).inward_rate, 3000);
  eq((await api('PUT', 'weaver-bills/' + id, { bill_no: 'SW/EDIT-1', bill_date: D5, rate: 3050, lines: [{ lot_id: a.id, mtr: 10000 }] }, 'sales')).status, 403);
  await yj.fx.settle({ bill_id: reg.id, amount: 100000, date: TODAY });
  eq((await api('PUT', 'weaver-bills/' + id, { bill_no: 'SW/EDIT-2', bill_date: D5, rate: 3050, lines: [{ lot_id: a.id, mtr: 10000 }] })).status, 409);
  eq((await api('POST', 'weaver-bills/' + id + '/cancel', {})).status, 409);
  const v = await api('GET', 'weaver-bills/' + id); eq(v.body.bill.paid, 100000); eq(v.body.bill.pending, 220250);
  eq((await api('GET', 'weaver-bills/entered?from=' + D5 + '&to=' + D5)).body.rows.find(x => x.id === id).pay_status, 'Part Paid');
});

await test('godown user sees the lists without rates or amounts', async () => {
  const r = await api('GET', 'weaver-bills', null, 'godown'); eq(r.status, 200);
  ok(r.body.rows.length > 0); ok(r.body.rows.every(x => x.rate === undefined && x.est === undefined)); eq(r.body.kpi.est, undefined);
  const e = await api('GET', 'weaver-bills/entered?from=' + D20 + '&to=' + TODAY, null, 'godown'); ok(e.body.rows.every(x => x.total === undefined && x.taxable === undefined)); eq(e.body.kpi.total, undefined);
  const d = await api('GET', 'grey-returns?from=' + D20 + '&to=' + TODAY, null, 'godown'); eq(d.status, 200);
});

/* ---------------- Grey Return / Debit Note ---------------- */
const stock = () => core.stockByStage(yj.db);

await test('grey return after the bill: TPs leave grey stock, weaver debited, purchase and input GST reduced, bill adjusted', async () => {
  const lot = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  const bl = await api('POST', 'weaver-bills', billBody(lot, { bill_date: D5 })); eq(bl.status, 200);
  const s0 = await stock();
  const r = await api('POST', 'grey-returns', { date: TODAY, kind: 'grey_return', party_id: S.weaverA, lot_id: lot.id, lines: [{ tp_id: lot.tp_ids[0] }, { tp_id: lot.tp_ids[1] }], remarks: 'Sample damage' }, 'acc');
  eq(r.status, 200); ok(/^YJ-DN-/.test(r.body.dn_no)); eq(r.body.taxable, 320000); eq(r.body.gst, 16000); eq(r.body.total, 336000); eq(r.body.adjusted, 336000); eq(r.body.status, 'adjusted');
  const s1 = await stock(); eq(s1.grey, s0.grey - 10000); eq(s1.weaver_return, s0.weaver_return + 10000);
  eq(yj.q("SELECT stage FROM yj_grey_tps WHERE lot_id=? AND stage='returned'", lot.id).length, 2);
  const t = glSum('debit_note', r.body.id); eq(t.dr, t.cr); eq(t.dr, 336000);
  const dr = yj.q1("SELECT dr, party_id, vtype FROM yj_gl WHERE src_type='debit_note' AND src_id=? AND ledger_id=?", r.body.id, core.LED.CREDITORS); eq(dr.dr, 336000); eq(dr.party_id, S.weaverA); eq(dr.vtype, 'Debit Note');
  eq(glOf('debit_note', r.body.id, core.LED.PURCHASE_RETURN).cr, 320000); eq(glOf('debit_note', r.body.id, core.LED.CGST_IN).cr, 8000); eq(glOf('debit_note', r.body.id, core.LED.SGST_IN).cr, 8000);
  const reg = yj.q1("SELECT id FROM yj_bills WHERE doc_id=?", bl.body.id); eq(await core.billPending(yj.db, reg.id), 672000 - 336000);
  const d = yj.q1('SELECT * FROM yj_debit_notes WHERE id=?', r.body.id); eq(d.bill_id, bl.body.id); eq(d.lot_id, lot.id); eq(d.mtr, 10000); eq(d.rate, 3200); eq(d.reason, 'Damage');
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_cost_items WHERE src_id=?', r.body.id).n, 0); // a return is not a cost change: the TPs are simply gone
  // the same TP cannot go back twice; a bill with a debit note on it cannot be cancelled
  eq((await api('POST', 'grey-returns', { date: TODAY, kind: 'grey_return', party_id: S.weaverA, lot_id: lot.id, lines: [{ tp_id: lot.tp_ids[0] }] })).status, 409);
  eq((await api('POST', 'weaver-bills/' + bl.body.id + '/cancel', {})).status, 409);
  const v = await api('GET', 'grey-returns/' + r.body.id); eq(v.status, 200); eq(v.body.lines.length, 2); eq(v.body.dn.adjusted, 336000); eq(v.body.lot.lot_no, lot.lot_no); eq(v.body.bill.id, bl.body.id);
  const li = await api('GET', 'grey-returns?from=' + TODAY + '&to=' + TODAY); const row = li.body.rows.find(x => x.id === r.body.id); eq(row.tp_count, 2); eq(row.lot_no, lot.lot_no); ok(li.body.kpi.return_mtr >= 10000);
  // cancel: stock, ledger and the bill adjustment all come back
  const c = await api('POST', 'grey-returns/' + r.body.id + '/cancel', { reason: 'entered twice' }); eq(c.status, 200);
  const s2 = await stock(); eq(s2.grey, s0.grey); eq(s2.weaver_return, s0.weaver_return);
  eq(yj.q("SELECT stage FROM yj_grey_tps WHERE lot_id=? AND stage='grey'", lot.id).length, 4);
  eq(glSum('debit_note', r.body.id).n, 0); eq(await core.billPending(yj.db, reg.id), 672000); eq(yj.q1('SELECT cancelled FROM yj_debit_notes WHERE id=?', r.body.id).cancelled, 1);
  eq((await api('POST', 'grey-returns/' + r.body.id + '/cancel', {})).status, 409);
});

await test('grey return: checks (TP at mill, other weaver, amount above the bill, e-way limit, role, lock)', async () => {
  const lot = await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: D20 });
  const base = { date: TODAY, kind: 'grey_return', party_id: S.weaverA, lot_id: lot.id, lines: [{ tp_id: lot.tp_ids[0] }] };
  eq((await api('POST', 'grey-returns', base, 'godown')).status, 403);
  eq((await api('POST', 'grey-returns', { ...base, party_id: S.weaverB })).status, 400);
  eq((await api('POST', 'grey-returns', { ...base, lines: [] })).status, 400);
  eq((await api('POST', 'grey-returns', { ...base, lines: [{ tp_id: 'tp_nope' }] })).status, 400);
  eq((await api('POST', 'grey-returns', { ...base, kind: 'nonsense' })).status, 400);
  eq((await api('POST', 'grey-returns', { ...base, date: calc.addDays(D20, -1) })).status, 400);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', TODAY)]);
  eq((await api('POST', 'grey-returns', base)).status, 423);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '')]);
  // the rate cannot make the note bigger than the lot
  eq((await api('POST', 'grey-returns', { ...base, rate: 9000 })).status, 400);
  // e-way: goods above the limit need the e-way bill number
  await core.batch(yj.db, [core.setSetting(yj.c(), 'eway_limit', 100000)]);
  const ew = await api('POST', 'grey-returns', base); eq(ew.status, 400); eq(ew.body.error.field, 'eway_no');
  const ok1 = await api('POST', 'grey-returns', { ...base, eway_no: '000000000000' }); eq(ok1.status, 200); eq(ok1.body.status, 'open'); eq(ok1.body.adjusted, 0);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'eway_limit', 5000000)]);
  // a TP that went to the mill cannot go back
  const lot2 = await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: D20 }); await yj.fx.millChallan({ lot: lot2, date: D5 });
  const m = await api('POST', 'grey-returns', { date: TODAY, kind: 'grey_return', party_id: S.weaverA, lot_id: lot2.id, lines: [{ tp_id: lot2.tp_ids[0] }] }); eq(m.status, 409); ok(/mill/.test(m.body.error.message));
  // but a rate difference on it is fine
  eq((await api('POST', 'grey-returns', { date: TODAY, kind: 'rate_diff', party_id: S.weaverA, lot_id: lot2.id, rate: 100, lines: [{ tp_id: lot2.tp_ids[0] }] })).status, 200);
});

await test('rate difference: no stock movement, lot cost reduced, open until the weaver accepts', async () => {
  const lot = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  const s0 = await stock();
  eq((await api('POST', 'grey-returns', { date: TODAY, kind: 'rate_diff', party_id: S.weaverA, lot_id: lot.id })).status, 400); // rate difference is needed
  const r = await api('POST', 'grey-returns', { date: TODAY, kind: 'rate_diff', party_id: S.weaverA, lot_id: lot.id, rate: 150, mtr: 20000 }); eq(r.status, 200);
  eq(r.body.taxable, 30000); eq(r.body.gst, 1500); eq(r.body.total, 31500); eq(r.body.status, 'open'); eq(r.body.adjusted, 0);
  const s1 = await stock(); eq(s1.grey, s0.grey); eq(s1.weaver_return, s0.weaver_return);
  const ci = yj.q1("SELECT * FROM yj_cost_items WHERE src_type='debit_note' AND src_id=?", r.body.id); eq(ci.ref_type, 'grey_lot'); eq(ci.ref_id, lot.id); eq(ci.amount, -30000);
  const t = glSum('debit_note', r.body.id); eq(t.dr, t.cr); eq(glOf('debit_note', r.body.id, core.LED.PURCHASE_RETURN).cr, 30000);
  eq((await api('POST', 'grey-returns/' + r.body.id + '/accept', {}, 'viewer')).status, 403);
  const a = await api('POST', 'grey-returns/' + r.body.id + '/accept', {}); eq(a.body.status, 'accepted');
  eq((await api('POST', 'grey-returns/' + r.body.id + '/accept', { undo: 1 })).body.status, 'open');
  // short metres on chosen TPs
  const sh = await api('POST', 'grey-returns', { date: TODAY, kind: 'short', party_id: S.weaverA, lot_id: lot.id, lines: [{ tp_id: lot.tp_ids[0], mtr: 250 }, { tp_id: lot.tp_ids[1], mtr: 125 }] }); eq(sh.status, 200);
  eq(sh.body.taxable, calc.amt(250, 3200) + calc.amt(125, 3200)); eq(yj.q1('SELECT mtr, reason FROM yj_debit_notes WHERE id=?', sh.body.id).mtr, 375);
  eq((await api('POST', 'grey-returns', { date: TODAY, kind: 'short', party_id: S.weaverA, lot_id: lot.id, lines: [{ tp_id: lot.tp_ids[0], mtr: 5001 }] })).status, 400);
  // cancel removes the cost line
  await api('POST', 'grey-returns/' + r.body.id + '/cancel', {}); eq(yj.q1("SELECT COUNT(*) AS n FROM yj_cost_items WHERE src_id=?", r.body.id).n, 0);
  // debit notes cannot add up to more than the bill
  const bl = await api('POST', 'weaver-bills', billBody(lot)); eq(bl.status, 200);
  const big = await api('POST', 'grey-returns', { date: TODAY, kind: 'rate_diff', party_id: S.weaverA, lot_id: lot.id, rate: 3190, mtr: 20000 }); eq(big.status, 400); ok(/ज़्यादा नहीं/.test(big.body.error.message));
});

await test('mill shortage debit note (from the mill screens): Shortage Recovery, challan cost reduced, bill adjusted', async () => {
  const lot = await yj.fx.lot({ tps: [250000, 250000], rate: 3200, date: D20 }), ch = await yj.fx.millChallan({ lot, date: D5 });
  const mb = await yj.fx.purchaseBill({ type: 'mill', party_id: S.millM1, taxable: 4000000, date: D5 });
  const r = await api('POST', 'grey-returns', { date: TODAY, kind: 'mill_shortage', party_id: S.millM1, ref_type: 'mill_challan', ref_id: ch.id, bill_id: mb.id, mtr: 20000, amount: 640000 }); eq(r.status, 200);
  eq(r.body.taxable, 640000); eq(r.body.gst, 0); eq(r.body.total, 640000); eq(r.body.adjusted, 640000);
  const t = glSum('debit_note', r.body.id); eq(t.dr, t.cr); eq(glOf('debit_note', r.body.id, core.LED.SHORTAGE_REC).cr, 640000); eq(glOf('debit_note', r.body.id, core.LED.PURCHASE_RETURN).cr, 0);
  const ci = yj.q1("SELECT * FROM yj_cost_items WHERE src_id=?", r.body.id); eq(ci.ref_type, 'mill_challan'); eq(ci.ref_id, ch.id); eq(ci.amount, -640000);
  eq((await core.millCost(yj.db, ch.id)).debitNotes, 640000);
  eq(await core.billPending(yj.db, mb.bill_id), mb.net - 640000); eq(yj.q1('SELECT rate FROM yj_debit_notes WHERE id=?', r.body.id).rate, 3200);
  eq((await api('POST', 'grey-returns', { date: TODAY, kind: 'mill_shortage', party_id: S.millM2, ref_type: 'mill_challan', ref_id: ch.id, amount: 100 })).status, 400); // another mill's challan
  eq((await api('POST', 'grey-returns', { date: TODAY, kind: 'job_shortage', party_id: S.jobberJ1, amount: 0 })).status, 400);
  const j = await api('POST', 'grey-returns', { date: TODAY, kind: 'quality', party_id: S.jobberJ1, amount: 50000, gst_bp: 500 }); eq(j.status, 200); eq(j.body.total, 52500);
  const tj = glSum('debit_note', j.body.id); eq(tj.dr, tj.cr); eq(glOf('debit_note', j.body.id, core.LED.CGST_IN).cr, 1250);
  const refs = await api('GET', 'grey-returns/refs?party_id=' + S.millM1); ok(refs.body.challans.some(x => x.id === ch.id)); ok(refs.body.bills.some(x => x.id === mb.id));
  const lots = await api('GET', 'grey-returns/lots?party_id=' + S.weaverA); ok(lots.body.rows.some(x => x.id === lot.id));
  const tps = await api('GET', 'grey-returns/lot-tps?lot_id=' + lot.id); eq(tps.body.tps.length, 2); eq(tps.body.tps[0].stage, 'mill');
});

await test('every ledger entry of this area balances, and stock adds up', async () => {
  const bad = yj.q("SELECT entry_id, SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type IN ('purchase_bill','debit_note') GROUP BY entry_id HAVING SUM(dr)<>SUM(cr)"); eq(bad.length, 0);
  const s = await stock(), tp = yj.q1("SELECT COALESCE(SUM(mtr),0) AS m FROM yj_grey_tps WHERE stage='returned'"); eq(s.weaver_return, tp.m);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_grey_lots WHERE bill_status='received' AND bill_id IS NULL").n, 0);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_grey_lots l WHERE bill_status='pending' AND EXISTS (SELECT 1 FROM yj_purchase_bill_links k JOIN yj_purchase_bills b ON b.id=k.bill_id WHERE k.ref_id=l.id AND b.cancelled=0)").n, 0);
});

done();
