// YJ tests: rfd (Mill Receive). Made-up data only. Run: node tests/yj-rfd.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const stage = async () => core.stockByStage(yj.db);
const rolls = (n, mtr, x = {}) => Array.from({ length: n }, () => ({ mtr, colour_text: 'Sample Blue', ...x }));
// 5,000 m of grey at Rs 32 sent to Sample Mill M1 at Rs 8 / m, allowed shortage 6%
async function challan(o = {}) {
  const lot = await yj.fx.lot({ tps: Array.from({ length: o.tps || 10 }, () => o.tpMtr || 50000), rate: o.greyRate == null ? 3200 : o.greyRate });
  return yj.fx.millChallan({ lot, rate: 800, allowed_bp: o.allowed_bp == null ? 600 : o.allowed_bp, mill_id: o.mill_id });
}
const glOf = id => yj.q1("SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr, COUNT(*) AS n FROM yj_gl WHERE src_type='debit_note' AND src_id=?", id);

let A, rA, rB;   // the main challan of the spec example and its two receipts

await test('rfd: empty list answers with zero KPI figures', async () => {
  const r = await api('GET', 'rfd', null);
  eq(r.status, 200); eq(r.body.rows.length, 0); eq(r.body.kpi.pending_mill_mtr, 0); eq(r.body.kpi.avg_short_bp, null); eq(r.body.kpi.above_allowed, 0);
});

await test('rfd: open challans list shows balance and the next lot number -A', async () => {
  A = await challan();
  const r = await api('GET', 'rfd/open-challans');
  eq(r.status, 200); const row = r.body.rows.find(x => x.id === A.id);
  eq(row.sent_mtr, 500000); eq(row.balance_mtr, 500000); eq(row.next_lot_no, 'YJ-RFD-' + A.challan_no.replace(/-/g, '') + '-A'); eq(row.grey_value, 16000000);
  eq((await stage()).mill, 500000);
});

await test('rfd: validation failures (no challan, no rolls, zero metres, bad date, repeated roll number)', async () => {
  eq((await api('POST', 'rfd', { date: TODAY, rolls: rolls(1, 5000) })).status, 400);
  eq((await api('POST', 'rfd', { challan_id: 'mc_nope', date: TODAY, rolls: rolls(1, 5000) })).status, 404);
  eq((await api('POST', 'rfd', { challan_id: A.id, date: TODAY, rolls: [] })).status, 400);
  eq((await api('POST', 'rfd', { challan_id: A.id, date: TODAY, rolls: [{ mtr: 0 }] })).status, 400);
  eq((await api('POST', 'rfd', { challan_id: A.id, date: TODAY, rolls: [{ mtr: 50.5 }] })).status, 400);
  eq((await api('POST', 'rfd', { challan_id: A.id, date: 'x', rolls: rolls(1, 5000) })).status, 400);
  eq((await api('POST', 'rfd', { challan_id: A.id, date: calc.addDays(TODAY, -3), rolls: rolls(1, 5000) })).status, 400);   // before the challan date
  eq((await api('POST', 'rfd', { challan_id: A.id, date: calc.addDays(TODAY, 2), rolls: rolls(1, 5000) })).status, 400);    // future
  eq((await api('POST', 'rfd', { challan_id: A.id, date: TODAY, mode: 'half', rolls: rolls(1, 5000) })).status, 400);
  eq((await api('POST', 'rfd', { challan_id: A.id, date: TODAY, rolls: [{ roll_no: 'X-1', mtr: 5000 }, { roll_no: 'x-1', mtr: 5000 }] })).status, 400);
  eq((await api('POST', 'rfd', { challan_id: A.id, date: TODAY, rack_id: 'RK_none', rolls: rolls(1, 5000) })).status, 400);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_rfd_receipts').n, 0); eq(yj.q1("SELECT COUNT(*) AS n FROM yj_rolls WHERE src_type='rfd'").n, 0);
  eq((await stage()).mill, 500000);
});

await test('rfd: viewer and outsider cannot save; sales cannot receive', async () => {
  const body = { challan_id: A.id, date: TODAY, rolls: rolls(1, 5000) };
  eq((await api('POST', 'rfd', body, 'viewer')).status, 403);
  eq((await api('POST', 'rfd', body, 'sales')).status, 403);
  ok((await api('POST', 'rfd', body, 'outsider')).status >= 400);
});

await test('rfd: part receive A = 2,000 m: lot -A, rolls in checking, stock mill -> rfd, challan part, no shortage yet', async () => {
  const r = await api('POST', 'rfd', { challan_id: A.id, date: TODAY, mode: 'part', mill_challan_no: 'MC-778', godown_id: S.godown, rack_id: S.rackA1, remarks: 'Sample remark', rolls: rolls(40, 5000) }, 'godown');
  eq(r.status, 200); rA = r.body;
  eq(rA.rfd_lot_no, 'YJ-RFD-' + A.challan_no.replace(/-/g, '') + '-A'); eq(rA.received_mtr, 200000); eq(rA.total_mtr, 200000); eq(rA.balance_mtr, 300000); eq(rA.closed, 0); eq(rA.short_mtr, null);
  eq(rA.dn_amount, undefined); eq(rA.cost_rate, undefined);                                   // godown: no money
  eq(rA.roll_nos.length, 40); ok(/^R-\d{5}$/.test(rA.roll_nos[0])); eq(new Set(rA.roll_nos).size, 40);
  const rc = yj.q1('SELECT * FROM yj_rfd_receipts WHERE id=?', rA.id);
  eq(rc.suffix, 'A'); eq(rc.roll_count, 40); eq(rc.received_mtr, 200000); eq(rc.mode, 'part'); eq(rc.mill_challan_no, 'MC-778'); eq(rc.rack_id, S.rackA1);
  const rl = yj.q('SELECT * FROM yj_rolls WHERE receipt_id=?', rA.id);
  eq(rl.length, 40); ok(rl.every(x => x.status === 'checking' && x.src_type === 'rfd' && x.mtr === 5000 && x.received_mtr === 5000 && x.mill_challan_id === A.id && x.rfd_lot_no === rA.rfd_lot_no && x.colour_id === S.colBlue && x.quality_id === S.q1 && x.grade == null));
  // estimated cost while open: (grey 1,60,000 + expected mill charge 5,000 x 8) / 5,000 m sent = Rs 40.00
  ok(rl.every(x => x.cost_rate === 4000));
  const st = await stage(); eq(st.mill, 300000); eq(st.rfd, 200000); eq(st.shortage, 0);
  eq(yj.q1('SELECT status FROM yj_mill_challans WHERE id=?', A.id).status, 'part');
  const mv = yj.q("SELECT * FROM yj_stock_moves WHERE doc_type='rfd_receipt' AND doc_id=?", rA.id);
  eq(mv.length, 40); ok(mv.every(m => m.from_stage === 'mill' && m.to_stage === 'rfd' && m.item_type === 'roll' && m.ref_type === 'mill_challan' && m.ref_id === A.id && m.party_id === S.millM1));
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_audit WHERE tbl='yj_rfd_receipts' AND row_id=? AND action='add'", rA.id).n, 1);
  const sum = (await core.millSummary(yj.db, { id: A.id }))[0]; eq(sum.received_mtr, 200000); eq(sum.balance_mtr, 300000); eq(sum.short_bp, null);
});

await test('rfd: list row of an open challan shows balance, not shortage', async () => {
  const r = await api('GET', 'rfd', null); const row = r.body.rows.find(x => x.id === rA.id);
  eq(row.status, 'part'); eq(row.sent_mtr, 500000); eq(row.received_mtr, 200000); eq(row.total_mtr, 200000); eq(row.balance_mtr, 300000); eq(row.short_bp, null); eq(row.check_pending, 40);
  eq(r.body.kpi.pending_mill_mtr, 300000); eq(r.body.kpi.month_mtr, 200000); eq(r.body.kpi.checking_rolls, 40); eq(r.body.kpi.avg_short_bp, null);
  const g = await api('GET', 'rfd', null, 'godown'); eq(g.body.rows[0].dn_amount, undefined);
  const out = await api('GET', 'rfd?from=2020-01-01&to=2020-01-31'); eq(out.body.rows.length, 0);
});

await test('rfd: second receive B = 2,500 m with Close: lot -B (never repeats), shortage 10%, excess 200 m, debit note suggestion Rs 6,400', async () => {
  const r = await api('POST', 'rfd', { challan_id: A.id, date: TODAY, mode: 'close', rolls: rolls(50, 5000) }, 'acc');
  eq(r.status, 200); rB = r.body;
  eq(rB.rfd_lot_no, 'YJ-RFD-' + A.challan_no.replace(/-/g, '') + '-B'); eq(rB.total_mtr, 450000); eq(rB.closed, 1);
  eq(rB.short_mtr, 50000); eq(rB.short_bp, 1000); eq(rB.excess_mtr, 20000); eq(rB.over, 1); eq(rB.dn_amount, 640000);
  const ch = yj.q1('SELECT * FROM yj_mill_challans WHERE id=?', A.id); eq(ch.status, 'closed'); eq(ch.closed_date, TODAY);
  const st = await stage(); eq(st.mill, 0); eq(st.rfd, 450000); eq(st.shortage, 50000);
  const sm = yj.q("SELECT * FROM yj_stock_moves WHERE doc_type='rfd_receipt' AND doc_id=?", A.id); eq(sm.length, 1); eq(sm[0].from_stage, 'mill'); eq(sm[0].to_stage, 'shortage'); eq(sm[0].mtr, 50000);
  // the same figures from the one shared summary (challan screen, RFD screen and reports all read this)
  const sum = (await core.millSummary(yj.db, { id: A.id }))[0]; eq(sum.short_bp, 1000); eq(sum.short_mtr, 50000); eq(sum.allowed_mtr, 30000); eq(sum.excess_mtr, 20000); eq(sum.dn_amount, 640000); eq(sum.over, 1);
  // finish cost per metre: (1,60,000 + 40,000) / 4,500 = Rs 44.44
  ok(yj.q("SELECT cost_rate FROM yj_rolls WHERE mill_challan_id=? AND status='checking'", A.id).every(x => x.cost_rate === 4444));
  eq(rB.cost_rate, 4444);
});

await test('rfd: list after close: row A stays Part, row B is the closing row in red; KPI average and above-allowed', async () => {
  const r = await api('GET', 'rfd', { }); const a = r.body.rows.find(x => x.id === rA.id), b = r.body.rows.find(x => x.id === rB.id);
  eq(a.status, 'part'); eq(a.balance_mtr, 300000); eq(a.short_bp, null);
  eq(b.status, 'closed'); eq(b.total_mtr, 450000); eq(b.balance_mtr, 0); eq(b.short_bp, 1000); eq(b.short_mtr, 50000); eq(b.over, 1); eq(b.dn_amount, 640000); eq(b.allowed_bp, 600);
  eq(r.body.kpi.avg_short_bp, 1000); eq(r.body.kpi.above_allowed, 1); eq(r.body.kpi.pending_mill_mtr, 0); eq(r.body.kpi.month_mtr, 450000); eq(r.body.kpi.checking_rolls, 90);
});

await test('rfd: a closed challan takes no more receives', async () => {
  const r = await api('POST', 'rfd', { challan_id: A.id, date: TODAY, rolls: rolls(1, 5000) });
  eq(r.status, 409); eq((await stage()).rfd, 450000);
  eq((await api('POST', `rfd/challan/${A.id}/close`, {})).status, 409);
});

await test('rfd: receipt view and challan cost sheet', async () => {
  const v = await api('GET', 'rfd/' + rB.id); eq(v.status, 200);
  eq(v.body.rolls.length, 50); eq(v.body.receipt.total_mtr, 450000); eq(v.body.receipt.closing, 1); eq(v.body.receipt.editable, 1); eq(v.body.challan.short_bp, 1000); eq(v.body.debit_note, null);
  const va = await api('GET', 'rfd/' + rA.id); eq(va.body.receipt.total_mtr, 200000); eq(va.body.receipt.closing, 0);
  const s = await api('GET', 'rfd/challan/' + A.id); eq(s.status, 200);
  eq(s.body.receipts.length, 2); eq(s.body.cost.grey_value, 16000000); eq(s.body.cost.charges, 0); eq(s.body.cost.expected_charges, 4000000); eq(s.body.cost.good_mtr, 450000); eq(s.body.cost.est_rate, 4444);
  eq(s.body.cost.rate, calc.finishCostRate({ greyValue: 16000000, charges: 0, debitNotes: 0, goodMtr: 450000 })); eq(s.body.cost.rate, 3556);
  eq(s.body.cost.booked_rate, (await core.millCost(yj.db, A.id)).rate);
  eq(s.body.lots.length, 1); eq(s.body.lots[0].mtr, 500000); eq(s.body.lots[0].rate, 3200);
  const g = await api('GET', 'rfd/challan/' + A.id, null, 'godown'); eq(g.body.cost, undefined); eq(g.body.challan.grey_value, undefined); eq(g.body.challan.short_bp, 1000);
  const gv = await api('GET', 'rfd/' + rB.id, null, 'godown'); eq(gv.body.rolls[0].cost_rate, undefined);
  eq((await api('GET', 'rfd/rfd_nope')).status, 404); eq((await api('GET', 'rfd/challan/mc_nope')).status, 404);
});

let DN;
await test('rfd: shortage debit note: Rs 6,400, balanced posting Dr mill / Cr Shortage Recovery, cost comes down', async () => {
  eq((await api('POST', `rfd/challan/${A.id}/debit-note`, { date: TODAY }, 'godown')).status, 403);
  eq((await api('POST', `rfd/challan/${A.id}/debit-note`, {})).status, 400);                       // date needed
  eq((await api('POST', `rfd/challan/${A.id}/debit-note`, { date: TODAY, amount: 0 })).status, 400);
  const r = await api('POST', `rfd/challan/${A.id}/debit-note`, { date: TODAY }, 'acc');
  eq(r.status, 200); DN = r.body; ok(/^YJ-DN-\d{4}-0001$/.test(DN.dn_no)); eq(DN.taxable, 640000); eq(DN.total, 640000); eq(DN.mtr, 20000);
  const d = yj.q1('SELECT * FROM yj_debit_notes WHERE id=?', DN.id);
  eq(d.kind, 'mill_shortage'); eq(d.party_id, S.millM1); eq(d.ref_type, 'mill_challan'); eq(d.ref_id, A.id); eq(d.mtr, 20000); eq(d.rate, 3200); eq(d.taxable, 640000); eq(d.total, 640000); eq(d.status, 'open'); eq(d.cancelled, 0);
  const t = glOf(DN.id); eq(t.dr, 640000); eq(t.cr, 640000); eq(t.n, 2);
  eq(yj.q1("SELECT dr FROM yj_gl WHERE src_id=? AND ledger_id=? AND party_id=?", DN.id, core.LED.CREDITORS, S.millM1).dr, 640000);
  eq(yj.q1("SELECT cr FROM yj_gl WHERE src_id=? AND ledger_id=?", DN.id, core.LED.SHORTAGE_REC).cr, 640000);
  eq(await core.partyBalance(yj.db, S.millM1), 640000);
  eq(yj.q1("SELECT amount FROM yj_cost_items WHERE src_type='debit_note' AND src_id=?", DN.id).amount, -640000);
  // (1,60,000 + 40,000 - 6,400) / 4,500 = Rs 43.02
  eq(DN.cost_rate, calc.finishCostRate({ greyValue: 16000000, charges: 4000000, debitNotes: 640000, goodMtr: 450000 })); eq(DN.cost_rate, 4302);
  ok(yj.q("SELECT cost_rate FROM yj_rolls WHERE mill_challan_id=?", A.id).every(x => x.cost_rate === 4302));
  eq((await core.millCost(yj.db, A.id)).debitNotes, 640000);
  eq((await api('POST', `rfd/challan/${A.id}/debit-note`, { date: TODAY })).status, 409);         // only one
  const l = await api('GET', 'rfd'); eq(l.body.rows.find(x => x.id === rB.id).dn_no, DN.dn_no);
});

await test('rfd: with a debit note the challan cannot be reopened and receipts cannot change', async () => {
  eq((await api('POST', `rfd/challan/${A.id}/reopen`, {})).status, 409);
  eq((await api('POST', `rfd/${rB.id}/cancel`, {})).status, 409);
  eq((await api('PUT', 'rfd/' + rB.id, { date: TODAY, rolls: rolls(1, 5000) })).status, 409);
});

await test('rfd: cancel the debit note: ledger, cost item and cost rate go back', async () => {
  eq((await api('POST', `rfd/debit-note/${DN.id}/cancel`, {}, 'sales')).status, 403);
  const r = await api('POST', `rfd/debit-note/${DN.id}/cancel`, { reason: 'Sample reason' }); eq(r.status, 200);
  eq(glOf(DN.id).n, 0); eq(await core.partyBalance(yj.db, S.millM1), 0);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_cost_items WHERE src_id=?", DN.id).n, 0); eq(yj.q1('SELECT cancelled FROM yj_debit_notes WHERE id=?', DN.id).cancelled, 1);
  ok(yj.q("SELECT cost_rate FROM yj_rolls WHERE mill_challan_id=?", A.id).every(x => x.cost_rate === 4444));
  eq((await api('POST', `rfd/debit-note/${DN.id}/cancel`, {})).status, 409);
});

await test('rfd: debit note with GST and a typed amount: split CGST/SGST for a Gujarat mill, entry balances', async () => {
  const r = await api('POST', `rfd/challan/${A.id}/debit-note`, { date: TODAY, amount: 600000, gst_bp: 500 }); eq(r.status, 200);
  eq(r.body.taxable, 600000); eq(r.body.cgst, 15000); eq(r.body.sgst, 15000); eq(r.body.igst, 0); eq(r.body.total, 630000);
  const t = glOf(r.body.id); eq(t.dr, 630000); eq(t.cr, 630000); eq(t.n, 4);
  eq(yj.q1('SELECT rate FROM yj_debit_notes WHERE id=?', r.body.id).rate, 3000);
  eq((await api('POST', `rfd/debit-note/${r.body.id}/cancel`, {})).status, 200); eq(await core.partyBalance(yj.db, S.millM1), 0);
});

await test('rfd: reopen the challan: shortage move removed, status part, lot letters never reused', async () => {
  eq((await api('POST', `rfd/challan/${A.id}/reopen`, {}, 'godown')).status, 403);
  const r = await api('POST', `rfd/challan/${A.id}/reopen`, {}); eq(r.status, 200);
  const st = await stage(); eq(st.mill, 50000); eq(st.shortage, 0); eq(st.rfd, 450000);
  const ch = yj.q1('SELECT status, closed_date FROM yj_mill_challans WHERE id=?', A.id); eq(ch.status, 'part'); eq(ch.closed_date, null);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_rfd_receipts WHERE challan_id=? AND mode='close'", A.id).n, 0);
  ok(yj.q("SELECT cost_rate FROM yj_rolls WHERE mill_challan_id=?", A.id).every(x => x.cost_rate === 4000));
  eq((await api('POST', `rfd/challan/${A.id}/reopen`, {})).status, 409);
  eq((await api('POST', `rfd/challan/${A.id}/debit-note`, { date: TODAY })).status, 409);        // open: no shortage yet
});

await test('rfd: edit receipt B: one roll changed, one removed, one added; stock and totals follow', async () => {
  const v = await api('GET', 'rfd/' + rB.id), list = v.body.rolls.map(x => ({ id: x.id, roll_no: x.roll_no, mtr: x.mtr, colour_text: x.colour_text }));
  const removed = list.pop(); list[0].mtr = 4000; list.push({ mtr: 2500, colour_text: 'Sample Red' });
  eq((await api('PUT', 'rfd/' + rB.id, { date: TODAY, rolls: [{ id: 'rl_other', mtr: 100 }] })).status, 400);
  eq((await api('PUT', 'rfd/' + rB.id, { date: TODAY, rolls: [{ ...list[1], roll_no: list[2].roll_no }, list[2]] })).status, 400);  // number written twice
  const r = await api('PUT', 'rfd/' + rB.id, { date: TODAY, mill_challan_no: 'MC-779', rack_id: S.rackA2, rolls: list }, 'godown'); eq(r.status, 200);
  eq(r.body.received_mtr, 250000 - 5000 - 1000 + 2500); eq(r.body.total_mtr, 446500);
  const rc = yj.q1('SELECT * FROM yj_rfd_receipts WHERE id=?', rB.id); eq(rc.roll_count, 50); eq(rc.received_mtr, 246500); eq(rc.mill_challan_no, 'MC-779'); eq(rc.rack_id, S.rackA2); eq(rc.godown_id, S.godown);
  eq(yj.q1('SELECT status FROM yj_rolls WHERE id=?', removed.id).status, 'gone');
  const live = yj.q("SELECT * FROM yj_rolls WHERE receipt_id=? AND status<>'gone'", rB.id); eq(live.length, 50); eq(live.reduce((a, x) => a + x.mtr, 0), 246500); ok(live.every(x => x.rack_id === S.rackA2));
  eq(live.filter(x => x.colour_id === S.colRed).length, 1);
  eq(yj.q1("SELECT COUNT(*) AS n, SUM(mtr) AS m FROM yj_stock_moves WHERE doc_type='rfd_receipt' AND doc_id=?", rB.id).m, 246500);
  const st = await stage(); eq(st.rfd, 446500); eq(st.mill, 53500);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_audit WHERE row_id=? AND action='edit'", rB.id).n, 1);
});

await test('rfd: close by button with what has come: shortage 10.70%, excess 235 m, DN Rs 7,520', async () => {
  eq((await api('POST', `rfd/challan/${A.id}/close`, { date: calc.addDays(TODAY, -1) })).status, 400);
  const r = await api('POST', `rfd/challan/${A.id}/close`, { date: TODAY }, 'godown'); eq(r.status, 200);
  const e = calc.shortage({ sentMtr: 500000, receivedMtr: 446500, allowedBp: 600, sentValue: 16000000, closed: true });
  eq(r.body.short_mtr, 53500); eq(r.body.short_bp, 1070); eq(r.body.excess_mtr, 23500); eq(e.dnAmount, 752000); eq(r.body.dn_amount, undefined);
  const sum = (await core.millSummary(yj.db, { id: A.id }))[0]; eq(sum.dn_amount, 752000); eq(sum.short_bp, 1070);
  const st = await stage(); eq(st.mill, 0); eq(st.shortage, 53500);
  eq(yj.q1('SELECT mode FROM yj_rfd_receipts WHERE id=?', rB.id).mode, 'close');
  const l = await api('GET', 'rfd'); eq(l.body.rows.find(x => x.id === rB.id).status, 'closed'); eq(l.body.rows.find(x => x.id === rB.id).short_bp, 1070);
});

await test('rfd: edit a receipt of a closed challan: the shortage move is made again with the new figure', async () => {
  const v = await api('GET', 'rfd/' + rA.id), list = v.body.rolls.map(x => ({ id: x.id, mtr: x.mtr, colour_text: x.colour_text })); list[0].mtr = 8500;   // +35 m
  const r = await api('PUT', 'rfd/' + rA.id, { date: TODAY, rolls: list }); eq(r.status, 200); eq(r.body.total_mtr, 450000);
  const st = await stage(); eq(st.mill, 0); eq(st.shortage, 50000); eq(st.rfd, 450000);
  eq((await core.millSummary(yj.db, { id: A.id }))[0].short_bp, 1000);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_stock_moves WHERE doc_type='rfd_receipt' AND doc_id=?", A.id).n, 1);
  ok(yj.q("SELECT cost_rate FROM yj_rolls WHERE mill_challan_id=? AND status='checking'", A.id).every(x => x.cost_rate === 4444));
});

await test('rfd: cancel a receipt: closed challan refuses; after reopen the rolls go and stock returns to the mill', async () => {
  eq((await api('POST', `rfd/${rB.id}/cancel`, {})).status, 409);
  eq((await api('POST', `rfd/challan/${A.id}/reopen`, {})).status, 200);
  eq((await api('POST', `rfd/${rB.id}/cancel`, {}, 'godown')).status, 403);
  const r = await api('POST', `rfd/${rB.id}/cancel`, { reason: 'Sample wrong entry' }); eq(r.status, 200);
  eq(yj.q1('SELECT cancelled FROM yj_rfd_receipts WHERE id=?', rB.id).cancelled, 1);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_rolls WHERE receipt_id=? AND status<>'gone'", rB.id).n, 0);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_stock_moves WHERE doc_type='rfd_receipt' AND doc_id=?", rB.id).n, 0);
  const st = await stage(); eq(st.rfd, 203500); eq(st.mill, 296500); eq(st.shortage, 0);
  eq(yj.q1('SELECT status FROM yj_mill_challans WHERE id=?', A.id).status, 'part');
  eq((await api('POST', `rfd/${rB.id}/cancel`, {})).status, 409);
  eq((await api('PUT', 'rfd/' + rB.id, { date: TODAY, rolls: rolls(1, 100) })).status, 409);
  const sum = (await core.millSummary(yj.db, { id: A.id }))[0]; eq(sum.received_mtr, 203500); eq(sum.receipts, 1);
  const l = await api('GET', 'rfd'); eq(l.body.rows.find(x => x.id === rB.id).status, 'cancelled'); eq(l.body.rows.find(x => x.id === rA.id).total_mtr, 203500);
  // the next receive is -C: the letter of a cancelled receipt is never used again
  const oc = await api('GET', 'rfd/open-challans'); ok(oc.body.rows.find(x => x.id === A.id).next_lot_no.endsWith('-C'));
  const n = await api('POST', 'rfd', { challan_id: A.id, date: TODAY, rolls: rolls(2, 5000) }); eq(n.status, 200); ok(n.body.rfd_lot_no.endsWith('-C'));
  eq((await api('POST', `rfd/${rA.id}/cancel`, {})).status, 200); eq((await api('POST', `rfd/${n.body.id}/cancel`, {})).status, 200);
  eq(yj.q1('SELECT status FROM yj_mill_challans WHERE id=?', A.id).status, 'open'); eq((await stage()).rfd, 0); eq((await stage()).mill, 500000);
});

await test('rfd: gain (more received than sent) asks to confirm; on close mill stock ends at zero', async () => {
  const B = await challan({ tps: 2, tpMtr: 50000 });                                   // 1,000 m
  const before = await stage();
  const r = await api('POST', 'rfd', { challan_id: B.id, date: TODAY, mode: 'close', rolls: rolls(21, 5000) });
  eq(r.status, 409); eq(r.body.error.confirm, 'gain');
  const r2 = await api('POST', 'rfd', { challan_id: B.id, date: TODAY, mode: 'close', confirm_gain: 1, rolls: rolls(21, 5000) }); eq(r2.status, 200);
  eq(r2.body.short_mtr, -5000); eq(r2.body.short_bp, -500); eq(r2.body.excess_mtr, 0); eq(r2.body.over, 0); eq(r2.body.dn_amount, 0);
  const st = await stage(); eq(st.mill, before.mill - 100000); eq(st.rfd, before.rfd + 105000); eq(st.shortage, before.shortage);
  eq((await api('POST', `rfd/challan/${B.id}/debit-note`, { date: TODAY })).status, 400);
  eq((await api('POST', `rfd/challan/${B.id}/reopen`, {})).status, 200); eq((await stage()).mill, before.mill - 105000);
});

await test('rfd: shortage inside the allowed % gives no debit note', async () => {
  const C = await challan({ tps: 2, tpMtr: 50000 });
  const r = await api('POST', 'rfd', { challan_id: C.id, date: TODAY, mode: 'close', rolls: rolls(19, 5000) }); eq(r.status, 200);   // 950 of 1,000 = 5%
  eq(r.body.short_bp, 500); eq(r.body.over, 0); eq(r.body.excess_mtr, 0); eq(r.body.dn_amount, 0);
  eq((await api('POST', `rfd/challan/${C.id}/debit-note`, { date: TODAY })).status, 400);
  const l = await api('GET', 'rfd'); eq(l.body.rows.find(x => x.id === r.body.id).over, 0);
});

await test('rfd: typed roll numbers are kept, a number already in use is refused, nothing half-saved', async () => {
  const D = await challan({ tps: 2, tpMtr: 50000 });
  const r = await api('POST', 'rfd', { challan_id: D.id, date: TODAY, rolls: [{ roll_no: 'MR-501', mtr: 4800, colour_text: 'Sample Shade 9' }, { mtr: 5200 }] }); eq(r.status, 200);
  eq(r.body.roll_nos[0], 'MR-501'); ok(/^R-\d{5}$/.test(r.body.roll_nos[1]));
  const x = yj.q1("SELECT * FROM yj_rolls WHERE roll_no='MR-501'"); eq(x.colour_id, null); eq(x.colour_text, 'Sample Shade 9'); eq(x.barcode, 'MR-501');
  const next = (await api('GET', 'next-no?key=roll')).body.no, before = await stage();
  const bad = await api('POST', 'rfd', { challan_id: D.id, date: TODAY, rolls: [{ roll_no: 'MR-501', mtr: 100 }, { mtr: 100 }] }); eq(bad.status, 409);
  eq((await api('GET', 'next-no?key=roll')).body.no, next); eq((await stage()).rfd, before.rfd);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_rfd_receipts WHERE challan_id=?', D.id).n, 1);
  // a number that the series would give next is typed by hand: the auto number must not clash
  const r3 = await api('POST', 'rfd', { challan_id: D.id, date: TODAY, rolls: [{ roll_no: next, mtr: 100 }, { mtr: 100 }] }); eq(r3.status, 409);
  eq((await api('GET', 'next-no?key=roll')).body.no, next);
});

await test('rfd: once a roll is checked the receipt is locked (edit and cancel refuse)', async () => {
  const E = await challan({ tps: 2, tpMtr: 50000 });
  const r = await api('POST', 'rfd', { challan_id: E.id, date: TODAY, rolls: rolls(2, 5000) }); eq(r.status, 200);
  const one = yj.q1('SELECT id FROM yj_rolls WHERE receipt_id=? LIMIT 1', r.body.id);
  yj.db.raw.prepare("UPDATE yj_rolls SET status='free', grade='fresh' WHERE id=?").run(one.id);                 // as Checking would do
  eq((await api('POST', `rfd/${r.body.id}/cancel`, {})).status, 409);
  eq((await api('PUT', 'rfd/' + r.body.id, { date: TODAY, rolls: rolls(1, 100) })).status, 409);
  eq((await api('GET', 'rfd/' + r.body.id)).body.receipt.editable, 0);
  yj.db.raw.prepare('UPDATE yj_rfd_receipts SET checked=1 WHERE id=?').run(r.body.id);
  eq((await api('POST', `rfd/${r.body.id}/cancel`, {})).status, 409);
});

await test('rfd: a booked mill bill locks reopen; a billed challan uses the booked charges for cost', async () => {
  const F = await challan({ tps: 2, tpMtr: 50000 });                                                             // 1,000 m, grey Rs 32,000
  const r = await api('POST', 'rfd', { challan_id: F.id, date: TODAY, mode: 'close', rolls: rolls(18, 5000) }); eq(r.status, 200);   // 900 m
  eq(r.body.cost_rate, calc.finishCostRate({ greyValue: 3200000, charges: 800000, debitNotes: 0, goodMtr: 90000 }));
  const c = yj.c(); await core.batch(yj.db, [core.costItem(c, { date: TODAY, ref_type: 'mill_challan', ref_id: F.id, kind: 'mill', amount: 900000, src_type: 'purchase_bill', src_id: 'pb_sample' })]);
  const s = await api('GET', 'rfd/challan/' + F.id); eq(s.body.cost.charges, 900000); eq(s.body.cost.expected_charges, 0); eq(s.body.cost.rate, s.body.cost.est_rate);
  eq(s.body.cost.rate, (await core.millCost(yj.db, F.id)).rate); eq(s.body.cost.rate, calc.finishCostRate({ greyValue: 3200000, charges: 900000, debitNotes: 0, goodMtr: 90000 }));
  const dn = await api('POST', `rfd/challan/${F.id}/debit-note`, { date: TODAY }); eq(dn.status, 200);         // 10% - 6% = 40 m x Rs 32 = 1,280
  eq(dn.body.taxable, 128000); eq(dn.body.cost_rate, calc.finishCostRate({ greyValue: 3200000, charges: 900000, debitNotes: 128000, goodMtr: 90000 }));
  eq(dn.body.cost_rate, (await core.millCost(yj.db, F.id)).rate);
  yj.db.raw.prepare("UPDATE yj_debit_notes SET status='adjusted', bill_id='pb_sample' WHERE id=?").run(dn.body.id);
  eq((await api('POST', `rfd/debit-note/${dn.body.id}/cancel`, {})).status, 409);
  yj.db.raw.prepare("UPDATE yj_mill_challans SET bill_id='pb_sample' WHERE id=?").run(F.id);
  eq((await api('POST', `rfd/challan/${F.id}/reopen`, {})).status, 409);
});

await test('rfd: period lock stops receive, close and cancel', async () => {
  const G = await challan({ tps: 2, tpMtr: 50000 });
  const ok1 = await api('POST', 'rfd', { challan_id: G.id, date: TODAY, rolls: rolls(2, 5000) }); eq(ok1.status, 200);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', TODAY)]);
  eq((await api('POST', 'rfd', { challan_id: G.id, date: TODAY, rolls: rolls(2, 5000) })).status, 423);
  eq((await api('POST', `rfd/challan/${G.id}/close`, { date: TODAY })).status, 423);
  eq((await api('POST', `rfd/${ok1.body.id}/cancel`, {})).status, 423);
  eq((await api('PUT', 'rfd/' + ok1.body.id, { date: TODAY, rolls: rolls(2, 5000) })).status, 423);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '')]);
  eq((await api('POST', `rfd/challan/${G.id}/close`, { date: TODAY })).status, 200);
});

await test('rfd: every metre is in one stage: moves of all documents add up, and every ledger entry balances', async () => {
  const st = await stage(), total = yj.q1('SELECT COALESCE(SUM(mtr),0) AS m FROM yj_stock_moves WHERE from_stage IS NULL').m;
  eq(Object.values(st).reduce((a, b) => a + b, 0), total); ok(Object.values(st).every(v => v >= 0));
  const open = await core.millSummary(yj.db, { open: true }); eq(st.mill, open.reduce((a, s) => a + s.balance_mtr, 0));
  const bad = yj.q('SELECT entry_id, SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl GROUP BY entry_id HAVING SUM(dr)<>SUM(cr)'); eq(bad.length, 0);
});

done();
