// YJ tests: mill-outward. Made-up data only. Run: node tests/yj-mill-outward.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const D = calc.addDays(TODAY, -40), D2 = calc.addDays(TODAY, -35);
const stage = async () => core.stockByStage(yj.db);
const tpRows = ids => yj.q(`SELECT id, stage, mill_challan_id FROM yj_grey_tps WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
const body = (lot, more = {}) => ({ date: D2, mill_id: S.millM1, process_id: S.procRfd, tp_ids: lot.tp_ids, vehicle: 'GJ-05-SA-0009', driver: 'Sample Driver 9', expected_date: calc.addDays(D2, 20), ...more });
// a mill receive written the way the rfd area will write it (its own tables; only what this area reads)
async function receive(ch, mtr, mode = 'part') {
  const c = yj.c(), id = core.newId('rr');
  await core.batch(yj.db, [core.ins(c, 'yj_rfd_receipts', { id, rfd_lot_no: 'YJ-RFD-T-' + id, challan_id: ch, suffix: 'A', date: TODAY, mode, roll_count: 1, received_mtr: mtr }),
    core.upd(c, 'yj_mill_challans', ch, mode === 'close' ? { status: 'closed', closed_date: TODAY } : { status: 'part' })]);
  return id;
}

let lotA, chA;
await test('new challan: number YJMC-nn, sent mtr = sum of its TPs, grey value from the lot rate', async () => {
  lotA = await yj.fx.lot({ tps: [5025, 4975, 6000, 4000], rate: 3200, date: D });       // 200.00 m at Rs 32
  const before = await stage();
  const peek = await api('GET', 'mill-challans/form', null); eq(peek.status, 200);
  ok(/^YJMC-\d{2,}$/.test(peek.body.no), 'peeked number ' + peek.body.no);
  eq(peek.body.tps.filter(t => t.lot_id === lotA.id).length, 4);
  const r = await api('POST', 'mill-challans', body(lotA, { tp_ids: lotA.tp_ids.slice(0, 3), eway_no: 'EWB-SAMPLE-0001', colour_instr: 'Sample shade card 15', instructions: 'Sample instruction' }));
  eq(r.status, 200, JSON.stringify(r.body));
  eq(r.body.challan_no, peek.body.no);
  eq(r.body.sent_mtr, 16000); eq(r.body.item_count, 3);
  eq(r.body.grey_value, calc.amt(5025, 3200) + calc.amt(4975, 3200) + calc.amt(6000, 3200)); eq(r.body.grey_value, 512000);
  chA = r.body;
  const row = yj.q1('SELECT * FROM yj_mill_challans WHERE id=?', chA.id);
  eq(row.status, 'open'); eq(row.type, 'fresh'); eq(row.quality_id, S.q1); eq(row.sent_mtr, 16000); eq(row.item_count, 3);
  eq(row.allowed_shortage_bp, 600, 'allowed % from the mill master'); eq(row.rate, 800, 'process rate from the mill master'); eq(row.rate_basis, 'grey');
  eq(yj.q1('SELECT COALESCE(SUM(mtr),0) AS m FROM yj_mill_challan_items WHERE challan_id=?', chA.id).m, 16000);
  const after = await stage();
  eq(after.grey, before.grey - 16000); eq(after.mill, before.mill + 16000);
  const tps = tpRows(lotA.tp_ids);
  eq(tps.filter(t => t.stage === 'mill' && t.mill_challan_id === chA.id).length, 3); eq(tps.filter(t => t.stage === 'grey').length, 1);
  const mv = yj.q("SELECT * FROM yj_stock_moves WHERE doc_type='mill_challan' AND doc_id=?", chA.id);
  eq(mv.length, 3); ok(mv.every(m => m.from_stage === 'grey' && m.to_stage === 'mill' && m.item_type === 'tp' && m.party_id === S.millM1 && m.doc_no === chA.challan_no && m.date === D2));
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_audit WHERE tbl='yj_mill_challans' AND row_id=? AND action='add'", chA.id).n, 1);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_id=?", chA.id).n, 0, 'a job-work challan posts nothing to the ledger');
});

await test('a TP goes on one mill challan only; the failed save gives its number back', async () => {
  const next = (await api('GET', 'mill-challans/form')).body.no;
  const r = await api('POST', 'mill-challans', body(lotA, { tp_ids: [lotA.tp_ids[0]] }));
  eq(r.status, 409); ok(/one mill challan only/.test(r.body.error.message || r.body.error), JSON.stringify(r.body));
  eq((await api('GET', 'mill-challans/form')).body.no, next, 'number not burnt');
  // raced save (statement level): the unique index stops it and the whole batch is undone
  const c = yj.c(), before = await stage();
  let threw = false;
  try { await core.batch(yj.db, [core.ins(c, 'yj_mill_challans', { id: 'mc_race', challan_no: 'YJMC-RACE', date: D2, mill_id: S.millM1 }), core.ins(c, 'yj_mill_challan_items', { id: 'mci_race', challan_id: 'mc_race', tp_id: lotA.tp_ids[0], mtr: 5025 })]); } catch (_) { threw = true; }
  ok(threw, 'unique index on tp_id'); eq(yj.q1("SELECT COUNT(*) AS n FROM yj_mill_challans WHERE id='mc_race'").n, 0);
  eq((await stage()).mill, before.mill);
});

await test('validation: mill, process, TPs, dates, quality, roles', async () => {
  const lot = await yj.fx.lot({ tps: [1000, 1000], date: D });
  const bad = async (more, st, re, who) => { const r = await api('POST', 'mill-challans', body(lot, more), who); eq(r.status, st, JSON.stringify(r.body)); if (re) ok(re.test(JSON.stringify(r.body)), JSON.stringify(r.body)); };
  await bad({ mill_id: '' }, 400, /Mill is needed/);
  await bad({ mill_id: S.weaverA }, 400, /not in the Party Master as a mill/);
  await bad({ process_id: '' }, 400, /Process Type is needed/);
  await bad({ process_id: 'nope' }, 400, /Process Type/);
  await bad({ tp_ids: [] }, 400, /TP list/);
  await bad({ tp_ids: ['tp_missing'] }, 400, /not found/);
  await bad({ tp_ids: [lot.tp_ids[0], lot.tp_ids[0]] }, 400, /twice/);
  await bad({ date: '' }, 400, /Date is needed/i);
  await bad({ date: calc.addDays(D, -1), expected_date: '' }, 400, /cannot be before/);
  await bad({ expected_date: calc.addDays(D2, -1) }, 400, /Expected Return Date/);
  await bad({ date: calc.addDays(TODAY, 5), expected_date: '' }, 400, /future/);
  await bad({ allowed_shortage_bp: 10001 }, 400, /Allowed Shortage/);
  await bad({ rate: -5 }, 400, /Process Rate/);
  await bad({ type: 'other' }, 400);
  await bad({}, 403, null, 'viewer');
  await bad({}, 403, null, 'sales');
  const lot2 = await yj.fx.lot({ tps: [1000], date: D, quality_id: S.q2 });
  await bad({ tp_ids: [lot.tp_ids[0], lot2.tp_ids[0]] }, 400, /one quality/);
  await bad({ quality_id: S.q2 }, 400, /not of the chosen quality/);
  eq(tpRows(lot.tp_ids).filter(t => t.stage === 'grey').length, 2, 'nothing moved by refused saves');
});

await test('period lock stops create, edit and cancel', async () => {
  const lot = await yj.fx.lot({ tps: [1000], date: D });
  const ok1 = await api('POST', 'mill-challans', body(lot)); eq(ok1.status, 200);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', D2)]);
  const lot2 = await yj.fx.lot({ tps: [1000], date: D });
  eq((await api('POST', 'mill-challans', body(lot2))).status, 423);
  eq((await api('PUT', 'mill-challans/' + ok1.body.id, body(lot, { vehicle: 'X' }))).status, 423);
  eq((await api('POST', 'mill-challans/' + ok1.body.id + '/cancel', { reason: 'test' })).status, 423);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '')]);
  eq((await api('POST', 'mill-challans/' + ok1.body.id + '/cancel', { reason: 'test' })).status, 200);
});

await test('e-way: warning above Rs 50,000 without a number, flag on the list, number typed later', async () => {
  const lot = await yj.fx.lot({ tps: [100000, 100000], rate: 3200, date: D });          // 2000 m x 32 = Rs 64,000
  const r = await api('POST', 'mill-challans', body(lot)); eq(r.status, 200);
  eq(r.body.grey_value, 6400000); eq(r.body.warnings.length, 1); ok(/E-way Bill No is needed/.test(r.body.warnings[0]));
  let row = (await api('GET', 'mill-challans', null)).body.rows.find(x => x.id === r.body.id); eq(row.eway_needed, 1);
  eq((await api('POST', `mill-challans/${r.body.id}/eway`, { eway_no: 'bad!!' })).status, 400);
  eq((await api('POST', `mill-challans/${r.body.id}/eway`, { eway_no: 'EWB-SAMPLE-0015' }, 'godown')).status, 200);
  row = (await api('GET', 'mill-challans', null)).body.rows.find(x => x.id === r.body.id); eq(row.eway_needed, 0); eq(row.eway_no, 'EWB-SAMPLE-0015');
  // below the limit: no warning
  eq(chA.warnings === undefined || chA.warnings.length, 0);
  const small = (await api('GET', 'mill-challans', null)).body.rows.find(x => x.id === chA.id); eq(small.eway_needed, 0);
});

await test('rate and allowed % can be typed; a mill without a rate row takes the process rate; godown never sets or sees money', async () => {
  const lot = await yj.fx.lot({ tps: [10000], date: D });
  const r = await api('POST', 'mill-challans', body(lot, { mill_id: S.millM2, rate: 750, allowed_shortage_bp: 450, rate_basis: 'finish' })); eq(r.status, 200);
  let row = yj.q1('SELECT * FROM yj_mill_challans WHERE id=?', r.body.id); eq(row.rate, 750); eq(row.allowed_shortage_bp, 450); eq(row.rate_basis, 'finish');
  const lot2 = await yj.fx.lot({ tps: [10000], date: D });
  const g = await api('POST', 'mill-challans', body(lot2, { mill_id: S.millM2, rate: 1 }), 'godown'); eq(g.status, 200, JSON.stringify(g.body));
  eq(g.body.grey_value, undefined);
  row = yj.q1('SELECT * FROM yj_mill_challans WHERE id=?', g.body.id); eq(row.rate, 800, 'process master rate, not the typed one'); eq(row.allowed_shortage_bp, 500, 'mill M2 master');
  const l = await api('GET', 'mill-challans', null, 'godown'); eq(l.status, 200);
  ok(l.body.rows.length > 0 && l.body.rows.every(x => !('rate' in x) && !('grey_value' in x) && !('dn_amount' in x)), 'no money for godown');
  const v = await api('GET', 'mill-challans/' + g.body.id, null, 'godown'); eq(v.status, 200);
  ok(!('rate' in v.body.challan) && !('grey_value' in v.body.challan) && v.body.cost === null && v.body.items.every(i => !('rate' in i)));
  const f = await api('GET', 'mill-challans/form', null, 'godown'); ok(f.body.tps.every(t => !('rate' in t)) && f.body.rates.every(x => !('rate' in x)));
  eq((await api('GET', `mill-challans/itc04?from=${D}&to=${TODAY}`, null, 'godown')).status, 403);
});

await test('view: lines, mill, process estimate, finish cost block', async () => {
  const v = await api('GET', 'mill-challans/' + chA.id); eq(v.status, 200);
  eq(v.body.challan.challan_no, chA.challan_no); eq(v.body.challan.sent_mtr, 16000); eq(v.body.challan.received_mtr, 0); eq(v.body.challan.balance_mtr, 16000);
  eq(v.body.challan.status_label, 'Open'); eq(v.body.challan.days, calc.daysBetween(D2, TODAY));
  eq(v.body.items.length, 3); eq(v.body.items.reduce((a, i) => a + i.mtr, 0), 16000); ok(v.body.items.every(i => i.lot_no === lotA.lot_no && i.rate === 3200));
  eq(v.body.mill.name, 'Sample Mill M1'); eq(v.body.process_est, calc.amt(16000, 800)); eq(v.body.process_est, 128000);
  eq(v.body.cost.greyValue, 512000); eq(v.body.can.edit_items, 1); eq(v.body.can.cancel, 1);
  eq((await api('GET', 'mill-challans/' + chA.challan_no)).body.challan.id, chA.id, 'also by challan number');
  eq((await api('GET', 'mill-challans/nope')).status, 404);
});

await test('edit before receive: TPs swapped, stock and totals follow, old TP back in grey', async () => {
  const before = await stage();
  const ids = [lotA.tp_ids[0], lotA.tp_ids[3]];                                         // 50.25 + 40.00 = 90.25 m
  const r = await api('PUT', 'mill-challans/' + chA.id, body(lotA, { tp_ids: ids, date: calc.addDays(D2, 1), eway_no: 'EWB-SAMPLE-0001', rate: 900 }));
  eq(r.status, 200, JSON.stringify(r.body)); eq(r.body.sent_mtr, 9025); eq(r.body.challan_no, chA.challan_no);
  const row = yj.q1('SELECT * FROM yj_mill_challans WHERE id=?', chA.id);
  eq(row.sent_mtr, 9025); eq(row.item_count, 2); eq(row.grey_value, calc.amt(5025, 3200) + calc.amt(4000, 3200)); eq(row.rate, 900); eq(row.date, calc.addDays(D2, 1));
  const after = await stage(); eq(after.mill, before.mill - 16000 + 9025); eq(after.grey, before.grey + 16000 - 9025);
  const tps = tpRows(lotA.tp_ids); eq(tps.filter(t => t.stage === 'mill' && t.mill_challan_id === chA.id).map(t => t.id).sort().join(), ids.slice().sort().join());
  ok(tps.filter(t => t.stage === 'grey').every(t => t.mill_challan_id === null));
  const mv = yj.q("SELECT * FROM yj_stock_moves WHERE doc_type='mill_challan' AND doc_id=?", chA.id); eq(mv.length, 2); ok(mv.every(m => m.date === calc.addDays(D2, 1)));
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_mill_challan_items WHERE challan_id=?', chA.id).n, 2);
  eq((await millSum(chA.id)).sent_mtr, 9025);
  // a TP that sits on another challan cannot be pulled in
  const lot = await yj.fx.lot({ tps: [1000], date: D }); const other = await api('POST', 'mill-challans', body(lot)); eq(other.status, 200);
  const clash = await api('PUT', 'mill-challans/' + chA.id, body(lotA, { tp_ids: [...ids, lot.tp_ids[0]] })); eq(clash.status, 409);
  eq(yj.q1('SELECT sent_mtr FROM yj_mill_challans WHERE id=?', chA.id).sent_mtr, 9025, 'refused edit changed nothing');
  eq((await stage()).mill, after.mill + 1000);
});
async function millSum(id) { return (await core.millSummary(yj.db, { id }))[0]; }

await test('after a mill receive: TPs, date and mill are fixed; header fields still change; cancel refused', async () => {
  await receive(chA.id, 4000);
  const before = await stage();
  let r = await api('PUT', 'mill-challans/' + chA.id, body(lotA, { tp_ids: [lotA.tp_ids[0]], date: calc.addDays(D2, 1) }));
  eq(r.status, 409); ok(/TPs cannot be added or removed/.test(JSON.stringify(r.body)));
  r = await api('PUT', 'mill-challans/' + chA.id, body(lotA, { tp_ids: [lotA.tp_ids[0], lotA.tp_ids[3]], date: D })); eq(r.status, 409); ok(/the date cannot be changed/.test(JSON.stringify(r.body)));
  r = await api('PUT', 'mill-challans/' + chA.id, body(lotA, { tp_ids: undefined, date: calc.addDays(D2, 1), mill_id: S.millM2 })); eq(r.status, 409);
  r = await api('PUT', 'mill-challans/' + chA.id, { vehicle: 'GJ-05-SA-0010', driver: 'Sample Driver 10', eway_no: 'EWB-SAMPLE-0002', expected_date: calc.addDays(TODAY, 5), allowed_shortage_bp: 500, rate: 850, instructions: 'Sample changed' });
  eq(r.status, 200, JSON.stringify(r.body)); eq(r.body.locked, 1);
  const row = yj.q1('SELECT * FROM yj_mill_challans WHERE id=?', chA.id);
  eq(row.vehicle, 'GJ-05-SA-0010'); eq(row.eway_no, 'EWB-SAMPLE-0002'); eq(row.allowed_shortage_bp, 500); eq(row.rate, 850); eq(row.sent_mtr, 9025); eq(row.status, 'part');
  eq((await api('PUT', 'mill-challans/' + chA.id, { allowed_shortage_bp: 400 }, 'godown')).status, 403, 'godown cannot change the allowed %');
  r = await api('POST', `mill-challans/${chA.id}/cancel`, { reason: 'Sample reason' }); eq(r.status, 409); ok(/Mill receive has started/.test(JSON.stringify(r.body)));
  const after = await stage(); eq(after.mill, before.mill); eq(after.grey, before.grey);
  const v = (await api('GET', 'mill-challans/' + chA.id)).body;
  eq(v.challan.status_label, 'Part'); eq(v.challan.received_mtr, 4000); eq(v.challan.balance_mtr, 5025); eq(v.receipts.length, 1); eq(v.can.edit_items, 0); eq(v.can.cancel, 0);
});

await test('the guard statement undoes an edit / cancel when a receive slips in after the check', async () => {
  const lot = await yj.fx.lot({ tps: [3000, 2000], date: D }); const r = await api('POST', 'mill-challans', body(lot)); eq(r.status, 200);
  const c = yj.c(), before = await stage();
  // the same batch the cancel route runs, with a receipt already there: the first statement must fail and nothing may change
  await core.batch(yj.db, [core.ins(c, 'yj_rfd_receipts', { id: 'rr_slip', rfd_lot_no: 'YJ-RFD-T-SLIP', challan_id: r.body.id, suffix: 'A', date: TODAY, mode: 'part', roll_count: 1, received_mtr: 100 })]);
  yj.db.raw.prepare("UPDATE yj_mill_challans SET status='open' WHERE id=?").run(r.body.id);      // status not yet touched by the racing receive
  const x = await api('POST', `mill-challans/${r.body.id}/cancel`, { reason: 'Sample' }); eq(x.status, 409);
  const y = await api('PUT', 'mill-challans/' + r.body.id, body(lot, { tp_ids: [lot.tp_ids[0]] })); eq(y.status, 409);
  let threw = '';
  try { await core.batch(yj.db, [yj.db.prepare("INSERT INTO yj_mill_roll_locks (roll_id, challan_id) SELECT 'guard', NULL WHERE EXISTS (SELECT 1 FROM yj_rfd_receipts WHERE challan_id=?1 AND cancelled=0)").bind(r.body.id), core.upd(c, 'yj_mill_challans', r.body.id, { cancelled: 1 })]); } catch (e) { threw = String(e.message); }
  ok(/NOT NULL/i.test(threw), 'guard fails: ' + threw);
  eq(yj.q1('SELECT cancelled FROM yj_mill_challans WHERE id=?', r.body.id).cancelled, 0, 'batch rolled back');
  eq((await stage()).mill, before.mill); eq(tpRows(lot.tp_ids).filter(t => t.stage === 'mill').length, 2);
});

await test('cancel: needs a reason and the right role; stock and TPs go back; number is not reused; challan stays readable', async () => {
  const lot = await yj.fx.lot({ tps: [5000, 5000, 2500], rate: 3000, date: D });
  const r = await api('POST', 'mill-challans', body(lot)); eq(r.status, 200);
  const before = await stage();
  eq((await api('POST', `mill-challans/${r.body.id}/cancel`, {})).status, 400);
  eq((await api('POST', `mill-challans/${r.body.id}/cancel`, { reason: 'Sample' }, 'godown')).status, 403);
  const x = await api('POST', `mill-challans/${r.body.id}/cancel`, { reason: 'Sample: wrong mill picked' }, 'acc'); eq(x.status, 200, JSON.stringify(x.body));
  const after = await stage(); eq(after.mill, before.mill - 12500); eq(after.grey, before.grey + 12500);
  ok(tpRows(lot.tp_ids).every(t => t.stage === 'grey' && t.mill_challan_id === null));
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_stock_moves WHERE doc_type='mill_challan' AND doc_id=?", r.body.id).n, 0);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_mill_challan_items WHERE challan_id=?', r.body.id).n, 0);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_mill_challan_void_items WHERE challan_id=?', r.body.id).n, 3);
  const a = yj.q1("SELECT * FROM yj_audit WHERE row_id=? AND action='cancel'", r.body.id); eq(a.note, 'Sample: wrong mill picked');
  eq((await api('POST', `mill-challans/${r.body.id}/cancel`, { reason: 'again' })).status, 409);
  eq((await api('PUT', 'mill-challans/' + r.body.id, body(lot))).status, 409);
  eq((await core.millSummary(yj.db, { id: r.body.id })).length, 0, 'gone from the shared summary');
  const v = (await api('GET', 'mill-challans/' + r.body.id)).body; eq(v.challan.status_label, 'Cancelled'); eq(v.items.length, 3); eq(v.challan.cancel_note, 'Sample: wrong mill picked'); eq(v.can.cancel, 0);
  // the freed TPs go on a new challan with the NEXT number
  const n = await api('POST', 'mill-challans', body(lot)); eq(n.status, 200); ok(n.body.challan_no !== r.body.challan_no);
  eq(Number(n.body.challan_no.split('-')[1]), Number(r.body.challan_no.split('-')[1]) + 1);
  const l = (await api('GET', 'mill-challans', null)).body.rows; eq(l.find(z => z.id === r.body.id).status_label, 'Cancelled');
});

await test('cancel is refused when a mill bill or a charge is tied to the challan', async () => {
  const lot = await yj.fx.lot({ tps: [5000], date: D }); const r = await api('POST', 'mill-challans', body(lot)); eq(r.status, 200);
  const c = yj.c();
  await core.batch(yj.db, [core.costItem(c, { date: TODAY, ref_type: 'mill_challan', ref_id: r.body.id, kind: 'freight', amount: 50000, src_type: 'voucher', src_id: 'v_t1', note: 'Sample freight' })]);
  let x = await api('POST', `mill-challans/${r.body.id}/cancel`, { reason: 'Sample' }); eq(x.status, 409); ok(/Charges are booked/.test(JSON.stringify(x.body)));
  await core.batch(yj.db, [core.uncost(c, 'voucher', 'v_t1'), core.upd(c, 'yj_mill_challans', r.body.id, { bill_id: 'pb_t1' })]);
  x = await api('POST', `mill-challans/${r.body.id}/cancel`, { reason: 'Sample' }); eq(x.status, 409); ok(/mill bill/.test(JSON.stringify(x.body)));
  x = await api('PUT', 'mill-challans/' + r.body.id, body(lot, { tp_ids: lot.tp_ids, rate: 999 })); eq(x.status, 409, 'rate is fixed once billed');
  eq(tpRows(lot.tp_ids)[0].stage, 'mill');
});

await test('re-process: rolls go rfd / finish -> mill, a roll cannot go twice, cancel puts them back', async () => {
  const free = await yj.fx.rolls({ count: 2, mtr: 5000, cost_rate: 4444 }), chk = await yj.fx.rolls({ count: 1, mtr: 3000, cost_rate: 4000, status: 'checking' });
  const ids = [...free, ...chk].map(r => r.id), before = await stage();
  const f = await api('GET', 'mill-challans/form'); ok(ids.every(id => f.body.rolls.some(r => r.id === id)));
  const r = await api('POST', 'mill-challans', { date: TODAY, type: 'reprocess', mill_id: S.millM1, process_id: S.procRfd, roll_ids: ids }); eq(r.status, 200, JSON.stringify(r.body));
  eq(r.body.sent_mtr, 13000); eq(r.body.grey_value, 2 * calc.amt(5000, 4444) + calc.amt(3000, 4000));
  let after = await stage(); eq(after.finish, before.finish - 10000); eq(after.rfd, before.rfd - 3000); eq(after.mill, before.mill + 13000);
  ok(yj.q(`SELECT status FROM yj_rolls WHERE id IN (?,?,?)`, ...ids).every(x => x.status === 'reprocess'));
  eq(yj.q1('SELECT type FROM yj_mill_challans WHERE id=?', r.body.id).type, 'reprocess');
  const again = await api('POST', 'mill-challans', { date: TODAY, type: 'reprocess', mill_id: S.millM1, process_id: S.procRfd, roll_ids: [ids[0]] }); eq(again.status, 409);
  // statement-level race: the lock row stops a second challan even if the status check was passed
  let threw = false; try { await core.batch(yj.db, [core.ins(yj.c(), 'yj_mill_roll_locks', { roll_id: ids[0], challan_id: 'mc_other' })]); } catch (_) { threw = true; } ok(threw, 'roll lock');
  eq((await api('POST', 'mill-challans', { date: TODAY, type: 'reprocess', mill_id: S.millM1, process_id: S.procRfd, roll_ids: [] })).status, 400);
  eq((await api('POST', 'mill-challans', { date: TODAY, type: 'reprocess', mill_id: S.millM1, process_id: S.procRfd, roll_ids: ['rl_none'] })).status, 400);
  // edit: drop one free roll
  const e = await api('PUT', 'mill-challans/' + r.body.id, { date: TODAY, type: 'reprocess', mill_id: S.millM1, process_id: S.procRfd, roll_ids: [ids[0], ids[2]] }); eq(e.status, 200, JSON.stringify(e.body)); eq(e.body.sent_mtr, 8000);
  eq(yj.q1('SELECT status FROM yj_rolls WHERE id=?', ids[1]).status, 'free');
  after = await stage(); eq(after.mill, before.mill + 8000); eq(after.finish, before.finish - 5000); eq(after.rfd, before.rfd - 3000);
  const x = await api('POST', `mill-challans/${r.body.id}/cancel`, { reason: 'Sample' }); eq(x.status, 200);
  after = await stage(); eq(after.mill, before.mill); eq(after.finish, before.finish); eq(after.rfd, before.rfd);
  eq(yj.q1('SELECT status FROM yj_rolls WHERE id=?', ids[0]).status, 'free'); eq(yj.q1('SELECT status FROM yj_rolls WHERE id=?', ids[2]).status, 'checking');
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_mill_roll_locks WHERE challan_id=?', r.body.id).n, 0);
  // a roll that came from mill M1 cannot be re-processed at mill M2
  const lot = await yj.fx.lot({ tps: [1000], date: D }), ch = await yj.fx.millChallan({ lot, date: D2 });
  yj.db.raw.prepare('UPDATE yj_rolls SET mill_challan_id=? WHERE id=?').run(ch.id, ids[0]);
  const w = await api('POST', 'mill-challans', { date: TODAY, type: 'reprocess', mill_id: S.millM2, process_id: S.procRfd, roll_ids: [ids[0]] }); eq(w.status, 400); ok(/same mill/.test(JSON.stringify(w.body)));
});

await test('list, KPIs and the pending-at-mill list: days, past expected date, 300+ days alert, shortage only after close', async () => {
  const y = await makeYj(), A = y.api, old = calc.addDays(TODAY, -310), mid = calc.addDays(TODAY, -45);
  const l1 = await y.fx.lot({ tps: [100000, 100000], date: old }), l2 = await y.fx.lot({ tps: [50000, 50000, 50000], date: mid }), l3 = await y.fx.lot({ tps: [40000], date: calc.addDays(TODAY, -3) }), l4 = await y.fx.lot({ tps: [250000, 250000], rate: 3200, date: mid });
  const mk = async (lot, date, more = {}) => { const r = await A('POST', 'mill-challans', { date, mill_id: y.S.millM1, process_id: y.S.procRfd, tp_ids: lot.tp_ids, ...more }); eq(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const c1 = await mk(l1, old, { expected_date: calc.addDays(old, 30) });                       // 2000 m, 310 days, past expected
  const c2 = await mk(l2, mid, { mill_id: y.S.millM2, expected_date: calc.addDays(TODAY, 10) }); // 1500 m, 45 days
  const c3 = await mk(l3, calc.addDays(TODAY, -3));                                              // 400 m, 3 days
  const c4 = await mk(l4, mid);                                                                  // 5000 m, will be closed short
  const cx = y.c(), rc = async (ch, mtr, mode, sfx) => core.batch(y.db, [core.ins(cx, 'yj_rfd_receipts', { id: core.newId('rr'), rfd_lot_no: 'YJ-RFD-T-' + ch + sfx, challan_id: ch, suffix: sfx, date: TODAY, mode, roll_count: 1, received_mtr: mtr }), core.upd(cx, 'yj_mill_challans', ch, mode === 'close' ? { status: 'closed', closed_date: TODAY } : { status: 'part' })]);
  await rc(c2.id, 60000, 'part', 'A'); await rc(c4.id, 200000, 'part', 'A'); await rc(c4.id, 250000, 'close', 'B');
  const r = await A('GET', `mill-challans?from=${calc.addDays(TODAY, -60)}&to=${TODAY}`); eq(r.status, 200);
  const k = r.body.kpi; eq(k.open, 3); eq(k.mill_mtr, 200000 + 90000 + 40000); eq(k.over30, 2); eq(k.past_expected, 1); eq(k.alert_300, 1);
  // fixtures write receives straight to the register, not stock moves (the rfd area moves stock): stock at mill = every live line sent
  eq((await core.stockByStage(y.db)).mill, y.q1("SELECT COALESCE(SUM(i.mtr),0) AS m FROM yj_mill_challan_items i JOIN yj_mill_challans c ON c.id=i.challan_id WHERE c.cancelled=0").m);
  eq(y.q1("SELECT COALESCE(SUM(i.mtr),0) AS m FROM yj_mill_challan_items i JOIN yj_mill_challans c ON c.id=i.challan_id WHERE c.cancelled=0").m, 890000);
  const by = Object.fromEntries(r.body.rows.map(x => [x.id, x]));
  eq(r.body.rows.length, 4, 'the old open challan is carried into the period'); eq(by[c1.id].carried, 1); eq(by[c1.id].days, 310); eq(by[c1.id].alert_300, 1); eq(by[c1.id].past_expected, 1); eq(by[c1.id].days_over_expected, 280);
  eq(by[c2.id].status_label, 'Part'); eq(by[c2.id].received_mtr, 60000); eq(by[c2.id].balance_mtr, 90000); ok(!by[c2.id].short_mtr, 'no shortage on an open challan'); eq(by[c2.id].past_expected, 0);
  eq(by[c3.id].status_label, 'Open'); eq(by[c3.id].item_count, 1);
  // closed: 5000 sent, 4500 received, 6% allowed, value Rs 1,60,000 -> 10%, excess 200 m, debit note Rs 6,400 (spec example)
  eq(by[c4.id].status_label, 'Closed'); eq(by[c4.id].balance_mtr, 0); eq(by[c4.id].short_mtr, 50000); eq(by[c4.id].short_bp, 1000); eq(by[c4.id].excess_mtr, 20000); eq(by[c4.id].dn_amount, 640000); eq(by[c4.id].grey_value, 16000000);
  const p = await A('GET', 'mill-challans/pending'); eq(p.status, 200); eq(p.body.rows.length, 3); eq(p.body.rows[0].id, c1.id, 'oldest first'); eq(p.body.total_mtr, 330000);
  eq(p.body.mills.length, 2); const m1 = p.body.mills.find(m => m.mill_id === y.S.millM1); eq(m1.challans, 2); eq(m1.balance_mtr, 240000); eq(m1.max_days, 310);
  eq((await A('GET', 'mill-challans/pending?mill_id=' + y.S.millM2)).body.rows.length, 1);
  // job-work delivery details for ITC-04
  const i = await A('GET', `mill-challans/itc04?from=${calc.addDays(TODAY, -400)}&to=${TODAY}`, null, 'acc'); eq(i.status, 200); eq(i.body.rows.length, 4);
  const r4 = i.body.rows.find(x => x.id === c4.id); eq(r4.mill_gstin, '24AAACA0003A1Z5'); eq(r4.qty, 500000); eq(r4.taxable, 16000000); eq(r4.uqc, 'MTR'); eq(r4.job_work, 'RFD'); eq(r4.received_mtr, 450000); eq(r4.short_mtr, 50000);
  ok(r4.hsn, 'HSN of the quality'); eq(i.body.total.qty, 200000 + 150000 + 40000 + 500000); eq(i.body.total.balance_mtr, 330000);
  eq((await A('GET', 'mill-challans/itc04')).status, 400);
  // viewer may read, not write
  eq((await A('GET', 'mill-challans', null, 'viewer')).status, 200); eq((await A('POST', `mill-challans/${c3.id}/eway`, { eway_no: 'EWB-1234' }, 'viewer')).status, 403);
  eq((await A('GET', 'mill-challans', null, 'outsider')).status, 403);
});

await test('stock adds up: every metre is in exactly one stage after all of the above', async () => {
  const s = await stage(), tot = Object.values(s).reduce((a, b) => a + b, 0);
  const inw = yj.q1('SELECT COALESCE(SUM(mtr),0) AS m FROM yj_stock_moves WHERE from_stage IS NULL').m;
  eq(tot, inw);
  const mill = yj.q1("SELECT COALESCE(SUM(i.mtr),0) AS m FROM yj_mill_challan_items i JOIN yj_mill_challans c ON c.id=i.challan_id WHERE c.cancelled=0").m;
  eq(s.mill, mill, 'stock at mill = lines of live challans (no receive has moved stock in these tests)');
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_grey_tps WHERE stage='mill' AND mill_challan_id IS NULL").n, 0);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_grey_tps t WHERE stage='mill' AND NOT EXISTS (SELECT 1 FROM yj_mill_challan_items i WHERE i.tp_id=t.id)").n, 0);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_mill_challans c WHERE cancelled=0 AND sent_mtr<>(SELECT COALESCE(SUM(mtr),0) FROM yj_mill_challan_items i WHERE i.challan_id=c.id)').n, 0, 'sent_mtr always = sum of lines');
});

done();
