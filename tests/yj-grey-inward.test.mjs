// YJ tests: grey-inward (Weaver Inward & Gray Stock = the direct purchase entry). Made-up data only.
// Run: node tests/yj-grey-inward.test.mjs
import { makeYj, core, calc, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const D1 = '2026-10-05', D2 = '2026-10-12', D3 = '2026-11-02';
const tps = (n, mtr = 5000, from = 1) => Array.from({ length: n }, (_, i) => ({ tp_no: String(from + i), mtr }));
const base = (x = {}) => ({ date: D1, weaver_id: S.weaverA, challan_no: 'SWA-0001', quality_id: S.q1, rate: 3200, rack_id: S.rackA1, tps: tps(4), ...x });
const gl = id => yj.q("SELECT ledger_id, party_id, dr, cr FROM yj_gl WHERE src_type='purchase_bill' AND src_id=?", id);
const sum = (rows, k) => rows.reduce((a, r) => a + r[k], 0);
const led = (rows, l) => rows.filter(r => r.ledger_id === l).reduce((a, r) => a + r.dr - r.cr, 0);
const stage = async () => (await core.stockByStage(yj.db)).grey;
const moves = id => yj.q("SELECT * FROM yj_stock_moves WHERE doc_type='grey_lot' AND doc_id=?", id);

let lotA, lotB, lotC;

await test('new inward, bill pending: lot, TPs and stock movements; no ledger entry', async () => {
  const before = await stage();
  const r = await api('POST', 'grey', base({ broker_id: S.brokerP, transport_id: S.transT, lr_no: 'LR-1', vehicle: 'gj-05-sa-0009', remarks: 'Sample lot' }), 'acc');
  eq(r.status, 200); lotA = r.body;
  ok(/^LOTGRAY-\d+$/.test(lotA.lot_no), 'lot number from the series'); eq(lotA.tp_count, 4); eq(lotA.total_mtr, 20000); eq(lotA.bill_status, 'pending');
  const l = yj.q1('SELECT * FROM yj_grey_lots WHERE id=?', lotA.id);
  eq(l.weaver_id, S.weaverA); eq(l.rate, 3200); eq(l.hsn, '5208'); eq(l.gst_bp, 500); eq(l.tp_count, 4); eq(l.total_mtr, 20000); eq(l.bill_status, 'pending'); eq(l.bill_id, null);
  eq(l.vehicle, 'GJ-05-SA-0009'); eq(l.godown_id, S.godown); eq(l.broker_id, S.brokerP); eq(l.purchase_type, 'Grey Purchase');
  const t = yj.q('SELECT * FROM yj_grey_tps WHERE lot_id=?', lotA.id);
  eq(t.length, 4); ok(t.every(x => x.stage === 'grey' && x.mtr === 5000 && x.rack_id === S.rackA1));
  const m = moves(lotA.id);
  eq(m.length, 4); ok(m.every(x => x.from_stage === null && x.to_stage === 'grey' && x.item_type === 'tp' && x.date === D1 && x.party_id === S.weaverA && x.quality_id === S.q1 && x.doc_no === lotA.lot_no));
  eq(sum(m, 'mtr'), 20000); eq(await stage(), before + 20000);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_gl').n, 0);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_audit WHERE tbl='yj_grey_lots' AND row_id=? AND action='add'", lotA.id).n, 1);
});

await test('bill received + auto-post: purchase bill, balanced entry, payable bill with due date', async () => {
  // 100 TP x 50 m = 5000 m at Rs 32 = Rs 1,60,000; GST 5% = Rs 8,000 (CGST 4,000 + SGST 4,000); bill Rs 1,68,000
  const r = await api('POST', 'grey', base({ challan_no: 'SWA-0002', date: D2, tps: tps(100), bill_status: 'received', bill_no: 'WA/1268', bill_date: D2, credit_days: 90, auto_post: 1 }), 'acc');
  eq(r.status, 200); lotB = r.body;
  eq(lotB.total_mtr, 500000); eq(lotB.taxable, 16000000); eq(lotB.gst, 800000); eq(lotB.bill_amount, 16800000); eq(lotB.tds, 0); eq(lotB.net_payable, 16800000);
  eq(lotB.due_date, calc.dueDate(D2, 90)); eq(lotB.due_date, '2027-01-10'); eq(lotB.bill_status, 'received');
  const pb = yj.q1('SELECT * FROM yj_purchase_bills WHERE id=?', lotB.bill_id);
  eq(pb.type, 'grey'); eq(pb.party_id, S.weaverA); eq(pb.bill_no, 'WA/1268'); eq(pb.mtr, 500000); eq(pb.rate, 3200); eq(pb.taxable, 16000000);
  eq(pb.cgst, 400000); eq(pb.sgst, 400000); eq(pb.igst, 0); eq(pb.total, 16800000); eq(pb.net_payable, 16800000); eq(pb.credit_days, 90); eq(pb.due_date, '2027-01-10');
  const k = yj.q('SELECT * FROM yj_purchase_bill_links WHERE bill_id=?', pb.id);
  eq(k.length, 1); eq(k[0].ref_type, 'grey_lot'); eq(k[0].ref_id, lotB.id); eq(k[0].amount, 16000000);
  const g = gl(pb.id);
  eq(sum(g, 'dr'), sum(g, 'cr')); eq(sum(g, 'dr'), 16800000);
  eq(led(g, core.LED.GREY_PURCHASE), 16000000); eq(led(g, core.LED.CGST_IN), 400000); eq(led(g, core.LED.SGST_IN), 400000); eq(led(g, core.LED.IGST_IN), 0);
  const cr = g.filter(x => x.ledger_id === core.LED.CREDITORS); eq(cr.length, 1); eq(cr[0].party_id, S.weaverA); eq(cr[0].cr, 16800000);
  eq(await core.partyBalance(yj.db, S.weaverA), -16800000);
  const b = yj.q1("SELECT * FROM yj_bills WHERE doc_type='weaver_bill' AND doc_id=?", pb.id);
  eq(b.side, 'P'); eq(b.amount, 16800000); eq(b.due_date, '2027-01-10'); eq(b.itc, 800000); eq(b.cancelled, 0);
  const l = yj.q1('SELECT * FROM yj_grey_lots WHERE id=?', lotB.id); eq(l.bill_status, 'received'); eq(l.bill_id, pb.id);
  const o = await core.outstanding(yj.db, { side: 'P', party_id: S.weaverA }); eq(o.length, 1); eq(o[0].pending, 16800000);
});

await test('weaver of another state: IGST; round off goes to the Round Off ledger', async () => {
  await core.batch(yj.db, [core.ins(yj.c(), 'yj_parties', { id: 'P_weaverMH', name: 'Sample Weaver MH', is_weaver: 1, state_code: '27', state: 'Maharashtra', gstin: '27AAAAA0009A1Z5', credit_days: 15, active: 1 })]);
  // 3 TP: 33.33 + 41.27 + 25.40 = 100.00 m at Rs 31.57 = Rs 3,157.00; IGST 5% = 157.85; round off +0.15 -> 3,315.00
  const r = await api('POST', 'grey', { date: D2, weaver_id: 'P_weaverMH', challan_no: 'MH-1', quality_id: S.q1, rate: 3157, tps: [{ tp_no: 'A1', mtr: 3333 }, { tp_no: 'A2', mtr: 4127 }, { tp_no: 'A3', mtr: 2540 }],
    bill_status: 'received', bill_no: 'MH/77', bill_date: D2, auto_post: 1, round_off: 15 });
  eq(r.status, 200); lotC = r.body;
  eq(r.body.total_mtr, 10000); eq(r.body.taxable, 315700); eq(r.body.gst, 15785); eq(r.body.bill_amount, 331500);
  eq(r.body.due_date, calc.dueDate(D2, 15));           // dhara from the weaver master when not typed
  const pb = yj.q1('SELECT * FROM yj_purchase_bills WHERE id=?', r.body.bill_id);
  eq(pb.igst, 15785); eq(pb.cgst, 0); eq(pb.sgst, 0); eq(pb.round_off, 15); eq(pb.total, 331500);
  const g = gl(pb.id);
  eq(sum(g, 'dr'), sum(g, 'cr')); eq(led(g, core.LED.IGST_IN), 15785); eq(led(g, core.LED.ROUND_OFF), 15); eq(led(g, core.LED.CREDITORS), -331500);
  // a negative round off is a credit
  const r2 = await api('POST', 'grey', { date: D2, weaver_id: 'P_weaverMH', challan_no: 'MH-2', quality_id: S.q1, rate: 3157, tps: [{ tp_no: '1', mtr: 10000 }], bill_status: 'received', bill_no: 'MH/78', auto_post: 1, round_off: -85 });
  eq(r2.status, 200); eq(r2.body.bill_amount, 331400);
  const g2 = gl(r2.body.bill_id); eq(sum(g2, 'dr'), sum(g2, 'cr')); eq(led(g2, core.LED.ROUND_OFF), -85);
});

await test('194Q: TDS only on the part of the year above Rs 50 lakh, weaver credited net', async () => {
  // Weaver B: Rs 49,00,000 earlier this year (fixture bill), now 5000 m at Rs 40 = Rs 2,00,000 -> Rs 1,00,000 above the limit -> TDS 0.1% = Rs 100
  await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverB, taxable: 490000000, date: '2026-09-01' });
  const r = await api('POST', 'grey', base({ weaver_id: S.weaverB, challan_no: 'SWB-1', date: D2, rate: 4000, tps: tps(100), bill_status: 'received', bill_no: 'WB/9', bill_date: D2, auto_post: 1 }));
  eq(r.status, 200); eq(r.body.taxable, 20000000); eq(r.body.gst, 1000000); eq(r.body.tds, 10000); eq(r.body.net_payable, 20990000);
  const pb = yj.q1('SELECT * FROM yj_purchase_bills WHERE id=?', r.body.bill_id);
  eq(pb.tds, 10000); eq(pb.tds_section, '194Q'); eq(pb.tds_bp, 10); eq(pb.total, 21000000); eq(pb.net_payable, 20990000);
  const g = gl(pb.id); eq(sum(g, 'dr'), sum(g, 'cr')); eq(led(g, core.LED.TDS_PAYABLE), -10000); eq(led(g, core.LED.CREDITORS), -20990000);
  const t = yj.q1("SELECT * FROM yj_tds_entries WHERE src_type='purchase_bill' AND src_id=?", pb.id);
  eq(t.amount, 10000); eq(t.base, 10000000); eq(t.section, '194Q'); eq(t.party_id, S.weaverB);
  eq(yj.q1("SELECT amount FROM yj_bills WHERE doc_type='weaver_bill' AND doc_id=?", pb.id).amount, 20990000);
  eq(r.body.due_date, calc.dueDate(D2, 45));
});

await test('bill received without auto-post: no purchase entry, the lot stays in Pending Weaver Bills, the invoice no is kept', async () => {
  const n = yj.q1('SELECT COUNT(*) AS n FROM yj_purchase_bills').n;
  const r = await api('POST', 'grey', base({ challan_no: 'SWA-0003', date: D3, bill_status: 'received', bill_no: 'WA/1300', bill_date: D3, auto_post: 0 }));
  eq(r.status, 200); eq(r.body.bill_status, 'pending'); eq(r.body.bill_id, null);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_purchase_bills').n, n);
  const l = (await api('GET', 'grey', null)).body.rows.find(x => x.id === r.body.id);
  eq(l.bill_status, 'pending'); eq(l.bill_no, 'WA/1300'); eq(l.bill_posted, 0);
});

await test('validation: what is refused', async () => {
  const bad = async (x, st, re) => { const r = await api('POST', 'grey', base({ challan_no: 'V-' + Math.random(), ...x })); eq(r.status, st, JSON.stringify(r.body)); if (re) ok(re.test(r.body.error.message), r.body.error.message); };
  await bad({ weaver_id: '' }, 400, /Weaver/);
  await bad({ weaver_id: S.custX }, 400, /Weaver/);
  await bad({ challan_no: '' }, 400, /Challan/);
  await bad({ quality_id: 'Q_nope' }, 400, /Quality/);
  await bad({ rate: 0 }, 400, /Rate/);
  await bad({ rate: 32.5 }, 400, /whole number/);
  await bad({ date: '2026-13-01' }, 400, /date/);
  await bad({ date: '2099-01-01' }, 400, /after today/);
  await bad({ tps: [] }, 400, /TP grid/);
  await bad({ tps: [{ tp_no: '1', mtr: 0 }] }, 400, /Meter/);
  await bad({ tps: [{ tp_no: '', mtr: 100 }] }, 400, /TP No/);
  await bad({ tps: [{ tp_no: '7', mtr: 100 }, { tp_no: '7', mtr: 200 }] }, 400, /repeated/);
  await bad({ tps: [{ tp_no: 'a1', mtr: 100 }, { tp_no: 'A1', mtr: 200 }] }, 400, /repeated/);
  await bad({ tps: tps(401, 100) }, 400, /TP grid/);
  await bad({ rack_id: 'RK_nope' }, 400, /Rack/);
  await bad({ broker_id: S.custX }, 400, /Broker/);
  await bad({ transport_id: S.weaverB }, 400, /Transport/);
  await bad({ bill_status: 'received', bill_no: '', auto_post: 1 }, 400, /Invoice No/);
  await bad({ bill_status: 'half' }, 400, /Bill Status/);
  await bad({ bill_status: 'received', bill_no: 'X1', bill_date: '2099-01-01', auto_post: 1 }, 400, /after today/);
  await bad({ bill_status: 'received', bill_no: 'X1', auto_post: 1, round_off: 20000 }, 400, /Round Off/);
  // the same challan of the same weaver twice; the same number of another weaver is fine
  await bad({ challan_no: 'swa-0001' }, 409, /already entered/);
  const other = await api('POST', 'grey', base({ weaver_id: S.weaverB, challan_no: 'SWA-0001' })); eq(other.status, 200);
  // the same invoice no of the weaver twice
  await bad({ bill_status: 'received', bill_no: 'wa/1268', auto_post: 1 }, 409, /Invoice No/);
});

await test('a refused save writes nothing and gives the lot number back', async () => {
  const lots = yj.q1('SELECT COUNT(*) AS n FROM yj_grey_lots').n, tp = yj.q1('SELECT COUNT(*) AS n FROM yj_grey_tps').n, mv = yj.q1('SELECT COUNT(*) AS n FROM yj_stock_moves').n, g = yj.q1('SELECT COUNT(*) AS n FROM yj_gl').n;
  const next = (await api('GET', 'grey/form', null)).body.lot_no;
  const r = await api('POST', 'grey', base({ challan_no: 'NEW-1', bill_status: 'received', bill_no: 'WA/1268', auto_post: 1 })); eq(r.status, 409);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_grey_lots').n, lots); eq(yj.q1('SELECT COUNT(*) AS n FROM yj_grey_tps').n, tp); eq(yj.q1('SELECT COUNT(*) AS n FROM yj_stock_moves').n, mv); eq(yj.q1('SELECT COUNT(*) AS n FROM yj_gl').n, g);
  eq((await api('GET', 'grey/form', null)).body.lot_no, next);
});

await test('roles: viewer and sales cannot save; godown saves without rate or bill and never sees money', async () => {
  eq((await api('POST', 'grey', base({ challan_no: 'R-1' }), 'viewer')).status, 403);
  eq((await api('POST', 'grey', base({ challan_no: 'R-1' }), 'sales')).status, 403);
  eq((await api('POST', 'grey', base({ challan_no: 'R-1' }), 'outsider')).status, 403);
  const r = await api('POST', 'grey', base({ challan_no: 'GD-1', rate: 9999, bill_status: 'received', bill_no: 'GD/1', auto_post: 1 }), 'godown');
  eq(r.status, 200); eq(r.body.bill_status, 'pending'); ok(!('taxable' in r.body));
  const l = yj.q1('SELECT * FROM yj_grey_lots WHERE id=?', r.body.id); eq(l.rate, 0); eq(l.bill_id, null);
  const li = await api('GET', 'grey', null, 'godown');
  eq(li.status, 200); ok(li.body.rows.length > 0); ok(li.body.rows.every(x => !('rate' in x) && !('stock_value' in x) && !('bill_total' in x))); ok(!('stock_value' in li.body.kpi));
  const v = await api('GET', 'grey/' + lotB.id, null, 'godown'); eq(v.status, 200); ok(!('rate' in v.body.lot) && !('taxable' in v.body.lot) && !v.body.bill);
  const tl = await api('GET', 'grey/tps', null, 'godown'); ok(tl.body.rows.every(x => !('rate' in x)));
  // the accountant then puts the rate
  const tpsNow = (await api('GET', 'grey/' + r.body.id, null)).body.tps.map(t => ({ id: t.id, tp_no: t.tp_no, mtr: t.mtr }));
  const e = await api('PUT', 'grey/' + r.body.id, base({ challan_no: 'GD-1', rate: 3100, tps: tpsNow }), 'acc'); eq(e.status, 200);
  eq(yj.q1('SELECT rate FROM yj_grey_lots WHERE id=?', r.body.id).rate, 3100);
  // godown edits the rack: the rate stays
  const e2 = await api('PUT', 'grey/' + r.body.id, base({ challan_no: 'GD-1', rate: 1, rack_id: S.rackA2, tps: tpsNow }), 'godown'); eq(e2.status, 200);
  const l2 = yj.q1('SELECT rate, rack_id FROM yj_grey_lots WHERE id=?', r.body.id); eq(l2.rate, 3100); eq(l2.rack_id, S.rackA2);
  ok(yj.q('SELECT rack_id FROM yj_grey_tps WHERE lot_id=?', r.body.id).every(t => t.rack_id === S.rackA2));
});

await test('list and KPI: one count for the card and the filter; stock value = balance mtr x rate', async () => {
  const r = await api('GET', 'grey', null); eq(r.status, 200);
  const live = r.body.rows.filter(x => !x.cancelled);
  eq(r.body.kpi.bill_pending, live.filter(x => x.bill_status === 'pending').length);
  eq(r.body.kpi.bill_pending, yj.q1("SELECT COUNT(*) AS n FROM yj_grey_lots WHERE bill_status='pending' AND cancelled=0").n);
  eq(r.body.kpi.grey_mtr, sum(live, 'balance_mtr')); eq(r.body.kpi.grey_mtr, await stage());
  eq(r.body.kpi.grey_tp, yj.q1("SELECT COUNT(*) AS n FROM yj_grey_tps WHERE stage='grey'").n);
  eq(r.body.kpi.stock_value, live.reduce((a, x) => a + calc.amt(x.balance_mtr, x.rate), 0));
  eq(r.body.kpi.lots_in_stock, live.filter(x => x.balance_mtr > 0).length);
  const b = r.body.rows.find(x => x.id === lotB.id);
  eq(b.weaver_name, 'Sample Weaver A'); eq(b.quality_name, 'Sample Cotton 60x60'); eq(b.rack_name, 'A-1'); eq(b.bill_no, 'WA/1268'); eq(b.balance_mtr, 500000); eq(b.balance_tp, 100); eq(b.stock_value, 16000000);
  // a period with no inward still shows lots that are in stock or wait for a bill
  const p = await api('GET', 'grey?from=2026-04-01&to=2026-04-30', null); ok(p.body.rows.some(x => x.id === lotA.id)); eq(p.body.kpi.bill_pending, r.body.kpi.bill_pending);
});

await test('view: TPs with where they are, the bill, the totals', async () => {
  const v = await api('GET', 'grey/' + lotB.id, null); eq(v.status, 200);
  eq(v.body.tps.length, 100); eq(v.body.tps[0].tp_no, '1'); eq(v.body.tps[99].tp_no, '100'); eq(v.body.lot.taxable, 16000000); eq(v.body.lot.gst, 800000); eq(v.body.lot.bill_amount, 16800000);
  eq(v.body.bill.bill_no, 'WA/1268'); eq(v.body.bill.net_payable, 16800000); eq(v.body.lock.has_bill, 1); eq(v.body.lock.sent_tp, 0);
  eq((await api('GET', 'grey/lot_nope', null)).status, 404);
  const f = await api('GET', 'grey/form?weaver_id=' + S.weaverA + '&quality_id=' + S.q1, null); eq(f.body.last_rate, 3200); eq(f.body.credit_days, 30); ok(/^LOTGRAY-/.test(f.body.lot_no));
  const t = await api('GET', 'grey/tps?lot_id=' + lotA.id, null); eq(t.body.rows.length, 4); eq(t.body.rows[0].lot_no, lotA.lot_no);
});

await test('edit a pending lot: change, add and remove TPs; stock follows; numbers may be swapped', async () => {
  const before = await stage();
  const cur = (await api('GET', 'grey/' + lotA.id, null)).body.tps;
  // TP1 <-> TP2 numbers swapped, TP3 metre 50 -> 62.5, TP4 removed, TP 9 added with 30 m
  const body = base({ date: D1, rate: 3250, remarks: 'Edited', tps: [{ id: cur[0].id, tp_no: '2', mtr: 5000 }, { id: cur[1].id, tp_no: '1', mtr: 5000 }, { id: cur[2].id, tp_no: '3', mtr: 6250 }, { tp_no: '9', mtr: 3000 }] });
  const r = await api('PUT', 'grey/' + lotA.id, body, 'acc'); eq(r.status, 200, JSON.stringify(r.body)); eq(r.body.total_mtr, 19250); eq(r.body.tp_count, 4);
  const l = yj.q1('SELECT * FROM yj_grey_lots WHERE id=?', lotA.id); eq(l.total_mtr, 19250); eq(l.tp_count, 4); eq(l.rate, 3250); eq(l.remarks, 'Edited');
  const t = yj.q('SELECT * FROM yj_grey_tps WHERE lot_id=? ORDER BY tp_no', lotA.id);
  eq(t.map(x => x.tp_no).join(','), '1,2,3,9'); eq(t.find(x => x.id === cur[0].id).tp_no, '2'); eq(sum(t, 'mtr'), 19250); ok(!t.some(x => x.id === cur[3].id));
  const m = moves(lotA.id); eq(m.length, 4); eq(sum(m, 'mtr'), 19250); eq(await stage(), before - 750);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_stock_moves WHERE item_id=?", cur[3].id).n, 0);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_audit WHERE row_id=? AND action='edit'", lotA.id).n, 1);
  // date change moves the stock date
  const cur2 = (await api('GET', 'grey/' + lotA.id, null)).body.tps.map(x => ({ id: x.id, tp_no: x.tp_no, mtr: x.mtr }));
  eq((await api('PUT', 'grey/' + lotA.id, base({ date: '2026-10-03', rate: 3250, tps: cur2 }))).status, 200);
  ok(moves(lotA.id).every(x => x.date === '2026-10-03')); eq((await core.stockByStage(yj.db, '2026-10-02')).grey, 0);
  // refused edits
  eq((await api('PUT', 'grey/' + lotA.id, base({ rate: 3250, tps: [{ id: 'tp_other', tp_no: '1', mtr: 100 }] }))).status, 400);
  eq((await api('PUT', 'grey/' + lotA.id, base({ rate: 3250, challan_no: 'SWA-0002', tps: cur2 }))).status, 409);
  eq((await api('PUT', 'grey/' + lotA.id, base({ rate: 3250, tps: cur2 }), 'viewer')).status, 403);
  eq((await api('PUT', 'grey/' + lotA.id, base({ rate: 3250, tps: cur2 }), 'sales')).status, 403);
});

await test('edit after TPs went to the mill: their metre is closed; a rate correction reaches the mill challan', async () => {
  const f = await yj.fx.lot({ tps: [5000, 5000, 4000], rate: 3200, date: D1, challan_no: 'FX-1' });
  const all3 = yj.q('SELECT id, tp_no, mtr FROM yj_grey_tps WHERE lot_id=? ORDER BY tp_no', f.id);
  // TP 1 and 2 go to the mill (written like the mill outward area does), TP 3 stays
  const c = yj.c(), mc = core.newId('mc');
  await core.batch(yj.db, [core.ins(c, 'yj_mill_challans', { id: mc, challan_no: 'YJMC-T99', date: D2, mill_id: S.millM1, process_id: S.procRfd, quality_id: S.q1, allowed_shortage_bp: 600, rate: 800, rate_basis: 'grey', item_count: 2, sent_mtr: 10000, grey_value: 320000 }),
    all3.slice(0, 2).map(t => [core.ins(c, 'yj_mill_challan_items', { id: core.newId('mci'), challan_id: mc, tp_id: t.id, lot_id: f.id, mtr: t.mtr, rate: 3200 }), core.upd(c, 'yj_grey_tps', t.id, { stage: 'mill', mill_challan_id: mc }),
      core.move(c, { date: D2, item_type: 'tp', item_id: t.id, from: 'grey', to: 'mill', mtr: t.mtr, quality_id: S.q1, party_id: S.millM1, ref_type: 'mill_challan', ref_id: mc, doc_type: 'mill_challan', doc_id: mc, doc_no: 'YJMC-T99' })])]);
  const body = x => ({ date: D1, weaver_id: S.weaverA, challan_no: 'FX-1', quality_id: S.q1, rate: 3200, rack_id: S.rackA1, tps: all3.map(t => ({ ...t })), ...x });
  const v = await api('GET', 'grey/' + f.id, null); eq(v.body.lock.sent_tp, 2); eq(v.body.tps[0].stage, 'mill'); eq(v.body.tps[0].mill_challan_no, 'YJMC-T99'); eq(v.body.lot.balance_mtr, 4000);
  let r = await api('PUT', 'grey/' + f.id, body({ tps: [{ ...all3[0], mtr: 4900 }, all3[1], all3[2]] })); eq(r.status, 409); ok(/gone to the mill/.test(r.body.error.message));
  r = await api('PUT', 'grey/' + f.id, body({ tps: [{ ...all3[0], tp_no: '11' }, all3[1], all3[2]] })); eq(r.status, 409);
  r = await api('PUT', 'grey/' + f.id, body({ tps: [all3[1], all3[2]] })); eq(r.status, 409); ok(/cannot be removed/.test(r.body.error.message));
  r = await api('PUT', 'grey/' + f.id, body({ weaver_id: S.weaverB })); eq(r.status, 409);
  r = await api('PUT', 'grey/' + f.id, body({ quality_id: S.q2 })); eq(r.status, 409);
  r = await api('PUT', 'grey/' + f.id, body({ date: '2026-10-20' })); eq(r.status, 409); ok(/Inward Date/.test(r.body.error.message));
  r = await api('POST', 'grey/' + f.id + '/cancel', { reason: 'Sample' }); eq(r.status, 409);
  // allowed: the TP still in the godown, and the rate
  r = await api('PUT', 'grey/' + f.id, body({ rate: 3300, tps: [all3[0], all3[1], { ...all3[2], mtr: 4100 }] })); eq(r.status, 200, JSON.stringify(r.body));
  eq(yj.q1('SELECT mtr FROM yj_grey_tps WHERE id=?', all3[2].id).mtr, 4100); eq(yj.q1('SELECT total_mtr FROM yj_grey_lots WHERE id=?', f.id).total_mtr, 14100);
  ok(yj.q('SELECT rate FROM yj_mill_challan_items WHERE challan_id=?', mc).every(x => x.rate === 3300)); eq(yj.q1('SELECT grey_value FROM yj_mill_challans WHERE id=?', mc).grey_value, calc.amt(5000, 3300) * 2);
  const s = await core.stockByStage(yj.db); eq(s.mill, 10000);
  // every metre of the lot is in exactly one stage: inward moves 14100 = grey 4100 + mill 10000
  eq(sum(moves(f.id), 'mtr'), 14100);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_stock_moves WHERE doc_type='mill_challan' AND doc_id=?", mc).n, 2);
});

await test('a posted bill closes weaver, rate and metres; other fields stay open', async () => {
  const cur = (await api('GET', 'grey/' + lotB.id, null)).body.tps.map(x => ({ id: x.id, tp_no: x.tp_no, mtr: x.mtr }));
  const body = x => base({ challan_no: 'SWA-0002', date: D2, tps: cur, ...x });
  let r = await api('PUT', 'grey/' + lotB.id, body({ rate: 3300 })); eq(r.status, 409); ok(/bill/.test(r.body.error.message));
  r = await api('PUT', 'grey/' + lotB.id, body({ tps: cur.slice(1) })); eq(r.status, 409);
  r = await api('PUT', 'grey/' + lotB.id, body({ tps: [{ ...cur[0], mtr: 5100 }, ...cur.slice(1)] })); eq(r.status, 409);
  r = await api('PUT', 'grey/' + lotB.id, body({ weaver_id: S.weaverB })); eq(r.status, 409);
  r = await api('PUT', 'grey/' + lotB.id, body({ remarks: 'Rack changed', rack_id: S.rackA2, lr_no: 'LR-9' })); eq(r.status, 200);
  const l = yj.q1('SELECT * FROM yj_grey_lots WHERE id=?', lotB.id); eq(l.rack_id, S.rackA2); eq(l.lr_no, 'LR-9'); eq(l.bill_status, 'received');
  eq(sum(gl(lotB.bill_id), 'dr'), 16800000);                       // the entry is untouched
  r = await api('POST', 'grey/' + lotB.id + '/cancel', { reason: 'Sample' }); eq(r.status, 409); ok(/Remove the bill first/.test(r.body.error.message));
});

await test('remove bill: entry, payable bill and TDS go; the lot is pending again; then the bill can be put in Edit', async () => {
  eq((await api('POST', 'grey/' + lotB.id + '/bill-remove', { reason: 'x' }, 'godown')).status, 403);
  eq((await api('POST', 'grey/' + lotB.id + '/bill-remove', {})).status, 400);
  const pbId = lotB.bill_id, bal = await core.partyBalance(yj.db, S.weaverA);
  const r = await api('POST', 'grey/' + lotB.id + '/bill-remove', { reason: 'Wrong rate on the bill' }, 'acc'); eq(r.status, 200); eq(r.body.bill_status, 'pending');
  eq(gl(pbId).length, 0); eq(yj.q1('SELECT cancelled FROM yj_purchase_bills WHERE id=?', pbId).cancelled, 1);
  eq(yj.q1("SELECT cancelled FROM yj_bills WHERE doc_type='weaver_bill' AND doc_id=?", pbId).cancelled, 1);
  eq(await core.partyBalance(yj.db, S.weaverA), bal + 16800000);
  const l = yj.q1('SELECT * FROM yj_grey_lots WHERE id=?', lotB.id); eq(l.bill_status, 'pending'); eq(l.bill_id, null);
  eq((await core.outstanding(yj.db, { side: 'P', party_id: S.weaverA })).length, 0);
  eq((await api('POST', 'grey/' + lotB.id + '/bill-remove', { reason: 'again' })).status, 409);
  // now the rate is corrected and the bill is posted from the Edit popup (same invoice no is free again)
  const cur = (await api('GET', 'grey/' + lotB.id, null)).body.tps.map(x => ({ id: x.id, tp_no: x.tp_no, mtr: x.mtr }));
  const e = await api('PUT', 'grey/' + lotB.id, base({ challan_no: 'SWA-0002', date: D2, rate: 3150, tps: cur, bill_status: 'received', bill_no: 'WA/1268', bill_date: D3, credit_days: 60, auto_post: 1 }), 'acc');
  eq(e.status, 200, JSON.stringify(e.body)); eq(e.body.bill_status, 'received'); lotB.bill_id = e.body.bill_id;
  const pb = yj.q1('SELECT * FROM yj_purchase_bills WHERE id=?', e.body.bill_id);
  eq(pb.taxable, 15750000); eq(pb.cgst + pb.sgst, 787500); eq(pb.total, 16537500); eq(pb.due_date, calc.dueDate(D3, 60));
  const g = gl(pb.id); eq(sum(g, 'dr'), sum(g, 'cr')); eq(sum(g, 'dr'), 16537500);
  eq(yj.q1('SELECT bill_id FROM yj_grey_lots WHERE id=?', lotB.id).bill_id, pb.id);
});

await test('remove bill is refused when a payment is adjusted, or the bill covers more lots', async () => {
  const bl = yj.q1("SELECT id FROM yj_bills WHERE doc_type='weaver_bill' AND doc_id=?", lotB.bill_id);
  await yj.fx.settle({ bill_id: bl.id, amount: 100000, date: D3 });
  const r = await api('POST', 'grey/' + lotB.id + '/bill-remove', { reason: 'x' }); eq(r.status, 409); ok(/payment/.test(r.body.error.message));
  ok(gl(lotB.bill_id).length > 0);
  // a bill made by Pending Weaver Bills for two lots
  const a = await yj.fx.lot({ challan_no: 'FX-2', date: D1 }), b = await yj.fx.lot({ challan_no: 'FX-3', date: D1 }), p = await yj.fx.purchaseBill({ type: 'grey', taxable: 1000000, date: D2 });
  const c = yj.c();
  await core.batch(yj.db, [a, b].map(x => [core.ins(c, 'yj_purchase_bill_links', { id: core.newId('pbl'), bill_id: p.id, ref_type: 'grey_lot', ref_id: x.id, mtr: x.total_mtr, rate: 3200, amount: 500000 }), core.upd(c, 'yj_grey_lots', x.id, { bill_status: 'received', bill_id: p.id })]));
  const r2 = await api('POST', 'grey/' + a.id + '/bill-remove', { reason: 'x' }); eq(r2.status, 409); ok(/more than this lot/.test(r2.body.error.message));
  const li = (await api('GET', 'grey', null)).body.rows.find(x => x.id === a.id); eq(li.bill_no, p.bill_no); eq(li.bill_posted, 1);
});

await test('cancel: stock movements go, TPs leave the grey list, the challan number is free again', async () => {
  const before = await stage();
  const n = await api('POST', 'grey', base({ challan_no: 'CAN-1', date: D3, tps: tps(3, 4000), bill_status: 'received', bill_no: 'CAN/1', auto_post: 0 })); eq(n.status, 200);
  eq(await stage(), before + 12000);
  eq((await api('POST', 'grey/' + n.body.id + '/cancel', { reason: 'x' }, 'godown')).status, 403);
  eq((await api('POST', 'grey/' + n.body.id + '/cancel', {})).status, 400);
  const r = await api('POST', 'grey/' + n.body.id + '/cancel', { reason: 'Entered twice' }, 'acc'); eq(r.status, 200);
  eq(await stage(), before); eq(moves(n.body.id).length, 0);
  eq(yj.q1('SELECT cancelled FROM yj_grey_lots WHERE id=?', n.body.id).cancelled, 1);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_grey_tps WHERE lot_id=? AND stage='grey'", n.body.id).n, 0);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_grey_bill_notes WHERE lot_id=?', n.body.id).n, 0);
  eq(yj.q1("SELECT note FROM yj_audit WHERE row_id=? AND action='cancel'", n.body.id).note, 'Entered twice');
  eq((await api('POST', 'grey/' + n.body.id + '/cancel', { reason: 'again' })).status, 409);
  eq((await api('PUT', 'grey/' + n.body.id, base({ challan_no: 'CAN-1', tps: tps(1) }))).status, 409);
  const li = await api('GET', 'grey?all=1', null), row = li.body.rows.find(x => x.id === n.body.id); eq(row.cancelled, 1); eq(row.balance_mtr, 0);
  ok(!(await api('GET', 'grey/tps', null)).body.rows.some(x => x.lot_id === n.body.id));
  eq((await api('POST', 'grey', base({ challan_no: 'CAN-1', date: D3 }))).status, 200);   // same challan again
});

await test('period lock: no inward, edit or cancel inside a locked period', async () => {
  const c = yj.c();
  await core.batch(yj.db, [core.setSetting(c, 'lock_date', '2026-10-31')]);
  eq((await api('POST', 'grey', base({ challan_no: 'LK-1', date: D1 }))).status, 423);
  eq((await api('POST', 'grey', base({ challan_no: 'LK-2', date: D3, bill_status: 'received', bill_no: 'LK/2', bill_date: D1, auto_post: 1 }))).status, 423);
  const cur = (await api('GET', 'grey/' + lotA.id, null)).body.tps.map(x => ({ id: x.id, tp_no: x.tp_no, mtr: x.mtr }));
  eq((await api('PUT', 'grey/' + lotA.id, base({ date: '2026-10-03', rate: 3250, tps: cur }))).status, 423);
  eq((await api('POST', 'grey/' + lotA.id + '/cancel', { reason: 'x' })).status, 423);
  eq((await api('POST', 'grey', base({ challan_no: 'LK-3', date: D3 }))).status, 200);
  await core.batch(yj.db, [core.setSetting(c, 'lock_date', '')]);
});

await test('rack: the whole lot or chosen TPs to another rack', async () => {
  const f = await yj.fx.lot({ tps: [5000, 5000], challan_no: 'FX-RK', date: D1 });
  let r = await api('POST', 'grey/' + f.id + '/rack', { rack_id: S.rackA2, tp_ids: [f.tp_ids[0]] }, 'godown'); eq(r.status, 200); eq(r.body.moved, 1);
  eq(yj.q1('SELECT rack_id FROM yj_grey_tps WHERE id=?', f.tp_ids[0]).rack_id, S.rackA2); eq(yj.q1('SELECT rack_id FROM yj_grey_tps WHERE id=?', f.tp_ids[1]).rack_id, S.rackA1);
  eq(yj.q1('SELECT rack_id FROM yj_grey_lots WHERE id=?', f.id).rack_id, S.rackA1);
  r = await api('POST', 'grey/' + f.id + '/rack', { rack_id: S.rackA2 }); eq(r.body.moved, 2); eq(yj.q1('SELECT rack_id FROM yj_grey_lots WHERE id=?', f.id).rack_id, S.rackA2);
  eq((await api('POST', 'grey/' + f.id + '/rack', { rack_id: 'RK_nope' })).status, 400);
  eq((await api('POST', 'grey/' + f.id + '/rack', { rack_id: S.rackA1 }, 'viewer')).status, 403);
});

await test('the books stay whole: every entry balances, grey stock = TPs in the godown, lot totals = their TPs', async () => {
  const bad = yj.q('SELECT entry_id, SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl GROUP BY entry_id HAVING SUM(dr) <> SUM(cr)'); eq(bad.length, 0);
  eq(await stage(), yj.q1("SELECT COALESCE(SUM(t.mtr),0) AS m FROM yj_grey_tps t JOIN yj_grey_lots l ON l.id=t.lot_id WHERE t.stage='grey' AND l.cancelled=0").m);
  const off = yj.q("SELECT l.lot_no FROM yj_grey_lots l WHERE l.cancelled=0 AND (l.total_mtr <> (SELECT SUM(mtr) FROM yj_grey_tps t WHERE t.lot_id=l.id) OR l.tp_count <> (SELECT COUNT(*) FROM yj_grey_tps t WHERE t.lot_id=l.id))"); eq(off.length, 0);
  const posted = yj.q("SELECT l.lot_no FROM yj_grey_lots l WHERE l.bill_status='received' AND (l.bill_id IS NULL OR NOT EXISTS (SELECT 1 FROM yj_purchase_bills b WHERE b.id=l.bill_id AND b.cancelled=0))"); eq(posted.length, 0);
});

done();
