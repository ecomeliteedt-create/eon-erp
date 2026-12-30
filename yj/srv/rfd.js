/* YJ server area: rfd
   Screens: RFD Fabric & Processing (Mill Receive).
   API path prefixes owned by this file (under /api/yj/): rfd
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   What is here:
     GET  rfd?from&to                    list of mill receives (one row per part receipt) + KPI figures
     GET  rfd/open-challans              challans that can still receive (for the + Mill Receive popup)
     GET  rfd/:id                        one receipt with its rolls and the challan summary
     GET  rfd/challan/:id                challan summary, all receipts, lot cost sheet, debit notes
     POST rfd                            new mill receive (part or close)
     PUT  rfd/:id                        edit a receipt (until its rolls are checked)
     POST rfd/:id/cancel                 cancel a receipt (stock goes back to the mill)
     POST rfd/challan/:id/close          close the challan with what has come (shortage is fixed here)
     POST rfd/challan/:id/reopen         open a closed challan again (no mill bill / debit note yet)
     POST rfd/challan/:id/debit-note     shortage debit note on the mill for the metres above the allowed %
     POST rfd/debit-note/:id/cancel      cancel that debit note (only while it is open)
   Shortage always comes from calc.shortage through millSummary: one formula on every screen. */
import { err, V, all, first, stmt, batch, ins, upd, audit, checkLock, need, canMoney, withNo, takeNo, giveBack, suffixOf, post, unpost, move, unmove,
  costItem, uncost, millSummary, millCost, gstFor, allIn, newId, mustGet, LED, calc } from '../core.js';

const SCREEN = 'RFD Fabric & Processing';
const MONEY_KEYS = ['grey_value', 'dn_amount', 'rate', 'cost_rate', 'cost', 'est_rate', 'expected_charges'];
const lotNo = (challanNo, i) => 'YJ-RFD-' + String(challanNo).replace(/[^A-Za-z0-9]/g, '') + '-' + suffixOf(i);
const noMoney = (c, o) => { if (canMoney(c.u)) return o; const x = { ...o }; for (const k of MONEY_KEYS) delete x[k]; return x; };
const isUnique = e => /unique/i.test(String(e && e.message));

async function challanOr404(db, id) {
  const r = (await millSummary(db, { id }))[0];
  if (!r) throw err(404, 'Mill challan not found');
  return r;
}
// the shortage debit note of a challan that is not cancelled (or null)
const liveDn = (db, challanId) => first(db, "SELECT * FROM yj_debit_notes WHERE ref_type='mill_challan' AND ref_id=? AND kind='mill_shortage' AND cancelled=0 ORDER BY date LIMIT 1", challanId);

/* Finish cost per metre of a challan as it will be after this save.
   goodMtr: closed challan = the metres that came (damage rolls left out once checked); open challan = sent metres (no shortage is known yet).
   charges: what is booked on the challan (yj_cost_items); while no mill bill is booked, the challan rate x metres is used as an estimate. */
async function costFigures(db, ch, o = {}) {
  const ci = await first(db, "SELECT COALESCE(SUM(CASE WHEN amount>0 THEN amount ELSE 0 END),0) AS plus, COALESCE(SUM(CASE WHEN amount<0 THEN -amount ELSE 0 END),0) AS minus, COALESCE(SUM(CASE WHEN amount>0 AND kind='mill' THEN 1 ELSE 0 END),0) AS bills FROM yj_cost_items WHERE ref_type='mill_challan' AND ref_id=?", ch.id);
  const closed = o.closed === undefined ? ch.status === 'closed' : o.closed;
  const came = o.goodMtr === undefined ? (await first(db, "SELECT COALESCE(SUM(CASE WHEN grade='damage' THEN 0 ELSE mtr END),0) AS m FROM yj_rolls WHERE mill_challan_id=? AND src_type='rfd' AND status<>'gone'", ch.id)).m : o.goodMtr;
  const goodMtr = closed ? came : Math.max(ch.sent_mtr, came);
  const expected = ci.bills ? 0 : calc.amt(ch.rate_basis === 'finish' ? goodMtr : ch.sent_mtr, ch.rate);
  const debitNotes = ci.minus + (o.dnAdd || 0);
  return { greyValue: ch.grey_value, charges: ci.plus, expected_charges: expected, debitNotes, goodMtr, billed: ci.bills > 0,
    rate: calc.finishCostRate({ greyValue: ch.grey_value, charges: ci.plus, debitNotes, goodMtr }),
    est_rate: calc.finishCostRate({ greyValue: ch.grey_value, charges: ci.plus + expected, debitNotes, goodMtr }) };
}
// statement: put the cost per metre on the rolls of the challan that are still with us and not yet sold / sent on
// EON-F15-005: the same roll set as the mill-bill refresh (mill-bills-checking.js refreshCost): sample rolls are in stock and re-costed too;
// rolls that went to a jobber (or came back with a job charge) keep the charge the job owns.
const costStmt = (c, challanId, rate) => stmt(c.db, "UPDATE yj_rolls SET cost_rate=?, updated_by=?, updated_at=? WHERE mill_challan_id=? AND src_type='rfd' AND status IN ('checking','free','booked','sample') AND NOT EXISTS (SELECT 1 FROM yj_job_challan_items j WHERE j.roll_id=yj_rolls.id)", rate, c.u.id, c.now, challanId);

/* statements that close a challan: the metres that did not come go mill -> shortage (a gain comes in first), status closed.
   The moves carry doc_id = the challan id, so a reopen removes exactly these. */
function closeStmts(c, ch, receivedTotal, date) {
  const short = ch.sent_mtr - receivedTotal, base = { date, item_type: 'roll', item_id: ch.id, quality_id: ch.quality_id, party_id: ch.mill_id, ref_type: 'mill_challan', ref_id: ch.id, doc_type: 'rfd_receipt', doc_id: ch.id, doc_no: ch.challan_no };
  return [
    short > 0 ? move(c, { ...base, from: 'mill', to: 'shortage', mtr: short }) : null,
    short < 0 ? move(c, { ...base, from: null, to: 'mill', mtr: -short }) : null,
    upd(c, 'yj_mill_challans', ch.id, { status: 'closed', closed_date: date }, 'cancelled=0'),
    // re-process challan: the old rolls that went to the mill are replaced by the new ones
    stmt(c.db, "UPDATE yj_rolls SET status='gone', updated_by=?, updated_at=? WHERE status='reprocess' AND id IN (SELECT roll_id FROM yj_mill_challan_items WHERE challan_id=? AND roll_id IS NOT NULL)", c.u.id, c.now, ch.id)
  ];
}
const rollMove = (c, ch, rc, roll) => move(c, { date: rc.date, item_type: 'roll', item_id: roll.id, from: 'mill', to: 'rfd', mtr: roll.mtr, quality_id: ch.quality_id, party_id: ch.mill_id, ref_type: 'mill_challan', ref_id: ch.id, doc_type: 'rfd_receipt', doc_id: rc.id, doc_no: rc.rfd_lot_no });

// read and check the rolls grid: [{ id?, roll_no, mtr, colour_text }]
async function readRolls(c, list, keepIds) {
  const colours = await all(c.db, 'SELECT id, name FROM yj_colours'), byName = new Map(colours.map(x => [x.name.trim().toLowerCase(), x.id]));
  const seen = new Set(), rows = [];
  list.forEach((r, i) => {
    const n = 'Roll ' + (i + 1);
    const roll_no = V.str(r, 'roll_no', { max: 30, label: n + ' number' }), mtr = V.int(r, 'mtr', { req: true, min: 1, max: 100000000, label: n + ' metres' });
    const colour_text = V.str(r, 'colour_text', { max: 60, label: n + ' colour' }), id = V.id(r, 'id');
    if (roll_no) { const k = roll_no.toLowerCase(); if (seen.has(k)) throw err(400, 'Roll number ' + roll_no + ' is written twice'); seen.add(k); }
    rows.push({ id, roll_no, mtr, colour_text, colour_id: (colour_text && byName.get(colour_text.toLowerCase())) || null });
  });
  const typed = rows.filter(r => r.roll_no).map(r => r.roll_no);
  if (typed.length) {
    const hit = await allIn(c.db, 'SELECT id, roll_no FROM yj_rolls WHERE roll_no IN (??)', typed);
    const bad = hit.find(h => !(keepIds && keepIds.has(h.id) && rows.some(r => r.id === h.id && r.roll_no === h.roll_no)));
    if (bad) throw err(409, 'Roll number ' + bad.roll_no + ' is already in use');
  }
  return rows;
}
async function placeOf(c, b) {
  const godown_id = V.id(b, 'godown_id', { label: 'Godown' }), rack_id = V.id(b, 'rack_id', { label: 'Rack' });
  let g = godown_id;
  if (rack_id) { const rk = await first(c.db, 'SELECT godown_id FROM yj_racks WHERE id=?', rack_id); if (!rk) throw err(400, 'Rack is not in the master'); if (g && rk.godown_id !== g) throw err(400, 'This rack is not in the chosen godown'); g = g || rk.godown_id; }
  if (g && !(await first(c.db, 'SELECT id FROM yj_godowns WHERE id=?', g))) throw err(400, 'Godown is not in the master');
  return { godown_id: g || null, rack_id: rack_id || null };
}

/* ---------- reads ---------- */
async function list(c) {
  const from = V.date(c.q, 'from'), to = V.date(c.q, 'to');
  // everything the list needs is asked for together (one trip; was five, one after the other)
  const [sums, recs, pendRows, dnRows, chk] = await Promise.all([millSummary(c.db),
    all(c.db, 'SELECT r.*, g.name AS godown_name, k.name AS rack_name FROM yj_rfd_receipts r LEFT JOIN yj_godowns g ON g.id=r.godown_id LEFT JOIN yj_racks k ON k.id=r.rack_id ORDER BY r.date, r.created_at, r.rfd_lot_no'),
    all(c.db, "SELECT receipt_id, COUNT(*) AS n FROM yj_rolls WHERE status='checking' AND receipt_id IS NOT NULL GROUP BY receipt_id"),
    all(c.db, "SELECT id, dn_no, ref_id, total FROM yj_debit_notes WHERE ref_type='mill_challan' AND kind='mill_shortage' AND cancelled=0"),
    first(c.db, "SELECT COUNT(*) AS n, COUNT(DISTINCT receipt_id) AS lots, MIN(rfd_lot_no) AS lot FROM yj_rolls WHERE status='checking' AND src_type='rfd'")]);
  const ch = new Map(sums.map(s => [s.id, s])), pend = new Map(pendRows.map(x => [x.receipt_id, x.n])), dns = new Map(dnRows.map(x => [x.ref_id, x]));
  const cum = new Map(), last = new Map(), rows = [];
  for (const r of recs) if (!r.cancelled) last.set(r.challan_id, r.id);
  for (const r of recs) {
    const s = ch.get(r.challan_id); if (!s) continue;                    // challan cancelled
    const tot = r.cancelled ? (cum.get(r.challan_id) || 0) : (cum.get(r.challan_id) || 0) + r.received_mtr;
    if (!r.cancelled) cum.set(r.challan_id, tot);
    if ((from && r.date < from) || (to && r.date > to)) continue;
    const closing = !r.cancelled && s.status === 'closed' && last.get(r.challan_id) === r.id, dn = dns.get(s.id);
    rows.push(noMoney(c, { id: r.id, rfd_lot_no: r.rfd_lot_no, suffix: r.suffix, date: r.date, challan_id: s.id, challan_no: s.challan_no, challan_date: s.date, challan_status: s.status, mill_id: s.mill_id, mill_name: s.mill_name,
      mill_challan_no: r.mill_challan_no, quality_id: s.quality_id, quality_name: s.quality_name, process_name: s.process_name, sent_mtr: s.sent_mtr, received_mtr: r.received_mtr, total_mtr: tot,
      balance_mtr: closing ? 0 : s.sent_mtr - tot, closing: closing ? 1 : 0, short_mtr: closing ? s.short_mtr : null, short_bp: closing ? s.short_bp : null, allowed_bp: s.allowed_shortage_bp,
      excess_mtr: closing ? s.excess_mtr : 0, dn_amount: closing ? s.dn_amount : 0, over: closing ? s.over : 0, status: r.cancelled ? 'cancelled' : closing ? 'closed' : 'part',
      roll_count: r.roll_count, checked: r.checked, check_pending: r.cancelled ? 0 : pend.get(r.id) || 0, godown_name: r.godown_name, rack_name: r.rack_name, remarks: r.remarks,
      billed: s.bill_id ? 1 : 0, dn_id: closing && dn ? dn.id : null, dn_no: closing && dn ? dn.dn_no : null }));
  }
  rows.reverse();
  const closed = sums.filter(s => s.status === 'closed'), open = sums.filter(s => s.status !== 'closed'), m0 = c.today.slice(0, 8) + '01';
  const kpi = { month_mtr: recs.filter(r => !r.cancelled && ch.has(r.challan_id) && r.date >= m0 && r.date <= c.today).reduce((a, r) => a + r.received_mtr, 0), month: c.today.slice(0, 7),
    pending_mill_mtr: open.reduce((a, s) => a + s.balance_mtr, 0), open_challans: open.length,
    avg_short_bp: closed.length ? Math.round(closed.reduce((a, s) => a + s.short_bp, 0) / closed.length) : null, closed_challans: closed.length,
    above_allowed: closed.filter(s => s.over).length, checking_rolls: chk.n, checking_lots: chk.lots, checking_lot: chk.lot || '' };
  return { rows, kpi };
}
async function openChallans(c) {
  const sums = await millSummary(c.db, { open: true });
  const n = new Map((await all(c.db, 'SELECT challan_id, COUNT(*) AS n FROM yj_rfd_receipts GROUP BY challan_id')).map(x => [x.challan_id, x.n]));
  return { rows: sums.map(s => noMoney(c, { id: s.id, challan_no: s.challan_no, date: s.date, type: s.type, mill_id: s.mill_id, mill_name: s.mill_name, quality_id: s.quality_id, quality_name: s.quality_name, process_name: s.process_name,
    sent_mtr: s.sent_mtr, received_mtr: s.received_mtr, balance_mtr: s.balance_mtr, allowed_shortage_bp: s.allowed_shortage_bp, grey_value: s.grey_value, receipts: s.receipts, status: s.status,
    next_lot_no: lotNo(s.challan_no, n.get(s.id) || 0) })).reverse() };
}
const cleanChallan = (c, s) => noMoney(c, { id: s.id, challan_no: s.challan_no, date: s.date, type: s.type, status: s.status, closed_date: s.closed_date, mill_id: s.mill_id, mill_name: s.mill_name, quality_id: s.quality_id, quality_name: s.quality_name,
  process_name: s.process_name, rate: s.rate, rate_basis: s.rate_basis, allowed_shortage_bp: s.allowed_shortage_bp, sent_mtr: s.sent_mtr, received_mtr: s.received_mtr, balance_mtr: s.balance_mtr, short_mtr: s.short_mtr, short_bp: s.short_bp,
  allowed_mtr: s.allowed_mtr, excess_mtr: s.excess_mtr, dn_amount: s.dn_amount, over: s.over, grey_value: s.grey_value, receipts: s.receipts, days: s.days, billed: s.bill_id ? 1 : 0, vehicle: s.vehicle, eway_no: s.eway_no, expected_date: s.expected_date });
async function getOne(c) {
  const r = await mustGet(c.db, 'yj_rfd_receipts', c.p.id, 'Mill receive');
  const s = (await millSummary(c.db, { id: r.challan_id }))[0] || null;
  let rolls = await all(c.db, "SELECT r.id, r.roll_no, r.barcode, r.received_mtr, r.mtr, r.colour_id, r.colour_text, r.grade, r.status, r.cost_rate, c.name AS colour_name FROM yj_rolls r LEFT JOIN yj_colours c ON c.id=r.colour_id WHERE r.receipt_id=?" + (r.cancelled ? '' : " AND r.status<>'gone'") + ' ORDER BY r.roll_no', r.id);
  if (!canMoney(c.u)) rolls = rolls.map(x => ({ ...x, cost_rate: undefined }));
  const g = r.godown_id ? await first(c.db, 'SELECT name FROM yj_godowns WHERE id=?', r.godown_id) : null, k = r.rack_id ? await first(c.db, 'SELECT name FROM yj_racks WHERE id=?', r.rack_id) : null;
  const before = s ? (await first(c.db, 'SELECT COALESCE(SUM(received_mtr),0) AS m FROM yj_rfd_receipts WHERE challan_id=? AND cancelled=0 AND (date<? OR (date=? AND created_at<?))', r.challan_id, r.date, r.date, r.created_at)).m : 0;
  const lastId = s ? (await first(c.db, 'SELECT id FROM yj_rfd_receipts WHERE challan_id=? AND cancelled=0 ORDER BY date DESC, created_at DESC, rfd_lot_no DESC LIMIT 1', r.challan_id) || {}).id : null;
  const editable = !r.cancelled && !r.checked && !!s && rolls.every(x => x.status === 'checking');
  return { receipt: { ...r, godown_name: g ? g.name : '', rack_name: k ? k.name : '', total_mtr: before + (r.cancelled ? 0 : r.received_mtr), closing: s && s.status === 'closed' && lastId === r.id ? 1 : 0, editable: editable ? 1 : 0 },
    rolls, challan: s ? cleanChallan(c, s) : null, debit_note: s ? await liveDn(c.db, s.id).then(d => d && canMoney(c.u) ? { id: d.id, dn_no: d.dn_no, date: d.date, total: d.total, taxable: d.taxable, status: d.status } : d ? { id: d.id, dn_no: d.dn_no, date: d.date } : null) : null };
}
async function challanSheet(c) {
  const s = await challanOr404(c.db, c.p.id);
  const receipts = await all(c.db, 'SELECT id, rfd_lot_no, suffix, date, mill_challan_no, mode, roll_count, received_mtr, checked, cancelled FROM yj_rfd_receipts WHERE challan_id=? ORDER BY date, created_at, rfd_lot_no', s.id);
  const out = { challan: cleanChallan(c, s), receipts };
  if (canMoney(c.u)) {
    const f = await costFigures(c.db, s), mc = await millCost(c.db, s.id);
    out.cost = { grey_value: f.greyValue, charges: f.charges, expected_charges: f.expected_charges, debit_notes: f.debitNotes, good_mtr: f.goodMtr, rate: f.rate, est_rate: f.est_rate, billed: f.billed ? 1 : 0, closed: s.status === 'closed' ? 1 : 0, booked_rate: mc.rate, booked_good_mtr: mc.goodMtr };
    out.cost_items = await all(c.db, "SELECT id, date, kind, amount, src_type, src_id, note FROM yj_cost_items WHERE ref_type='mill_challan' AND ref_id=? ORDER BY date, created_at", s.id);
    out.lots = await all(c.db, 'SELECT l.id, l.lot_no, p.name AS weaver_name, COUNT(i.id) AS tps, SUM(i.mtr) AS mtr, i.rate AS rate FROM yj_mill_challan_items i LEFT JOIN yj_grey_lots l ON l.id=i.lot_id LEFT JOIN yj_parties p ON p.id=l.weaver_id WHERE i.challan_id=? GROUP BY i.lot_id, i.rate ORDER BY l.lot_no', s.id);
    out.debit_notes = await all(c.db, "SELECT id, dn_no, date, kind, mtr, rate, taxable, total, status, cancelled FROM yj_debit_notes WHERE ref_type='mill_challan' AND ref_id=? ORDER BY date", s.id);
  }
  return out;
}

/* ---------- new mill receive ---------- */
async function create(c) {
  need(c, 'owner', 'accountant', 'godown');
  const b = c.body, challan_id = V.id(b, 'challan_id', { req: true, label: 'Against Challan' }), date = V.date(b, 'date', { req: true, label: 'Receive Date' });
  const mode = V.one(b, 'mode', ['part', 'close'], { def: 'part', label: 'Part Receive or Close' }), mill_challan_no = V.str(b, 'mill_challan_no', { max: 40, label: 'Mill Challan No' }), remarks = V.str(b, 'remarks', { max: 300, label: 'Remarks' });
  const ch = await challanOr404(c.db, challan_id);
  if (ch.status === 'closed') throw err(409, 'Challan ' + ch.challan_no + ' is closed. Open it again before a new receive.');
  if (date < ch.date) throw err(400, 'Receive date cannot be before the challan date ' + calc.dmy(ch.date));
  if (date > c.today) throw err(400, 'Receive date cannot be in the future');
  await checkLock(c, date);
  const place = await placeOf(c, b), rolls = await readRolls(c, V.arr(b, 'rolls', { req: true, max: 400, label: 'Rolls' }));
  const got = rolls.reduce((a, r) => a + r.mtr, 0), total = ch.received_mtr + got;
  if (total > ch.sent_mtr && !V.bool(b, 'confirm_gain')) throw err(409, 'Received ' + calc.fmtMtr(total) + ' mtr is more than sent ' + calc.fmtMtr(ch.sent_mtr) + ' mtr. This is a gain: confirm to save.', { confirm: 'gain' });
  const idx = (await first(c.db, 'SELECT COUNT(*) AS n FROM yj_rfd_receipts WHERE challan_id=?', ch.id)).n, id = newId('rfd'), rfd_lot_no = lotNo(ch.challan_no, idx);
  const closed = mode === 'close', cost = await costFigures(c.db, ch, { closed, goodMtr: (await first(c.db, "SELECT COALESCE(SUM(CASE WHEN grade='damage' THEN 0 ELSE mtr END),0) AS m FROM yj_rolls WHERE mill_challan_id=? AND src_type='rfd' AND status<>'gone'", ch.id)).m + got });
  const blank = rolls.filter(r => !r.roll_no), taken = blank.length ? await takeNo(c.db, 'roll', date, blank.length) : null;
  blank.forEach((r, i) => { r.roll_no = taken.nos[i]; });
  const rc = { id, rfd_lot_no, date };
  try {
    if (taken) { const clash = await allIn(c.db, 'SELECT roll_no FROM yj_rolls WHERE roll_no IN (??)', taken.nos); if (clash.length || rolls.filter(r => taken.nos.includes(r.roll_no)).length !== blank.length) throw err(409, 'Roll number ' + (clash[0] ? clash[0].roll_no : taken.nos[0]) + ' is already in use. Leave the roll number empty or type another one.'); }
    for (const r of rolls) r.id = newId('rl');
    await batch(c.db, [
      ins(c, 'yj_rfd_receipts', { id, rfd_lot_no, challan_id: ch.id, suffix: suffixOf(idx), date, mill_challan_no, mode, godown_id: place.godown_id, rack_id: place.rack_id, roll_count: rolls.length, received_mtr: got, checked: 0, remarks, cancelled: 0 }),
      rolls.map(r => [ins(c, 'yj_rolls', { id: r.id, roll_no: r.roll_no, barcode: r.roll_no, src_type: 'rfd', receipt_id: id, mill_challan_id: ch.id, rfd_lot_no, quality_id: ch.quality_id, colour_id: r.colour_id, colour_text: r.colour_text || null,
        received_mtr: r.mtr, mtr: r.mtr, cost_rate: 0, godown_id: place.godown_id, rack_id: place.rack_id, status: 'checking' }), rollMove(c, ch, rc, r)]),
      closed ? closeStmts(c, ch, total, date) : upd(c, 'yj_mill_challans', ch.id, { status: 'part' }, "cancelled=0 AND status<>'closed'"),
      costStmt(c, ch.id, cost.est_rate),
      audit(c, { action: 'add', screen: SCREEN, tbl: 'yj_rfd_receipts', row_id: id, doc_no: rfd_lot_no, new: { challan: ch.challan_no, date, mode, rolls: rolls.length, received_mtr: got }, note: closed ? 'Challan ' + ch.challan_no + ' closed' : null })
    ]);
  } catch (e) { if (taken) await giveBack(c.db, taken); if (isUnique(e)) throw err(409, 'Another receive was saved for this challan (or a roll number is taken) just now. Open the popup again.'); throw e; }
  const s = calc.shortage({ sentMtr: ch.sent_mtr, receivedMtr: total, allowedBp: ch.allowed_shortage_bp, sentValue: ch.grey_value, closed });
  return noMoney(c, { id, rfd_lot_no, challan_no: ch.challan_no, received_mtr: got, total_mtr: total, balance_mtr: s.balanceMtr, closed: closed ? 1 : 0, short_mtr: s.shortMtr, short_bp: s.shortBp, excess_mtr: s.excessMtr, over: s.over ? 1 : 0, dn_amount: s.dnAmount,
    roll_nos: rolls.map(r => r.roll_no), cost_rate: cost.est_rate });
}

// what must be true before a receipt is changed or cancelled
async function lockedReason(c, r, ch) {
  if (r.cancelled) return 'This mill receive is cancelled';
  if (!ch) return 'The mill challan of this receive is cancelled';
  if (r.checked) return 'This lot is already checked. Cancel the checking first.';
  const used = await first(c.db, "SELECT roll_no FROM yj_rolls WHERE receipt_id=? AND status NOT IN ('checking','gone') LIMIT 1", r.id);
  if (used) return 'Roll ' + used.roll_no + ' of this lot is already checked or used. It cannot be changed here.';
  if (ch.status === 'closed') { if (ch.bill_id) return 'The mill bill of challan ' + ch.challan_no + ' is booked. Cancel the mill bill first.'; const d = await liveDn(c.db, ch.id); if (d) return 'Debit note ' + d.dn_no + ' is made on this shortage. Cancel the debit note first.'; }
  return '';
}

async function edit(c) {
  need(c, 'owner', 'accountant', 'godown');
  const r = await mustGet(c.db, 'yj_rfd_receipts', c.p.id, 'Mill receive'), ch = (await millSummary(c.db, { id: r.challan_id }))[0];
  const why = await lockedReason(c, r, ch); if (why) throw err(409, why);
  const b = c.body, date = V.date(b, 'date', { req: true, label: 'Receive Date' }), mill_challan_no = V.str(b, 'mill_challan_no', { max: 40, label: 'Mill Challan No' }), remarks = V.str(b, 'remarks', { max: 300, label: 'Remarks' });
  if (date < ch.date) throw err(400, 'Receive date cannot be before the challan date ' + calc.dmy(ch.date));
  if (date > c.today) throw err(400, 'Receive date cannot be in the future');
  await checkLock(c, r.date); await checkLock(c, date);
  const old = await all(c.db, "SELECT * FROM yj_rolls WHERE receipt_id=? AND status<>'gone'", r.id), oldById = new Map(old.map(x => [x.id, x]));
  const place = await placeOf(c, b), rolls = await readRolls(c, V.arr(b, 'rolls', { req: true, max: 400, label: 'Rolls' }), new Set(old.map(x => x.id)));
  for (const x of rolls) if (x.id && !oldById.has(x.id)) throw err(400, 'A roll in the list does not belong to this receive');
  // a typed number that belongs to another roll of the same receipt (swap) is not allowed either
  for (const x of rolls) if (x.roll_no) { const o = old.find(y => y.roll_no === x.roll_no); if (o && o.id !== x.id) throw err(409, 'Roll number ' + x.roll_no + ' is already in use'); }
  const got = rolls.reduce((a, x) => a + x.mtr, 0), total = ch.received_mtr - r.received_mtr + got;
  if (total > ch.sent_mtr && !V.bool(b, 'confirm_gain')) throw err(409, 'Received ' + calc.fmtMtr(total) + ' mtr is more than sent ' + calc.fmtMtr(ch.sent_mtr) + ' mtr. This is a gain: confirm to save.', { confirm: 'gain' });
  const closed = ch.status === 'closed';
  if (closed && ch.closed_date && date > ch.closed_date) throw err(400, 'Receive date cannot be after the day the challan was closed (' + calc.dmy(ch.closed_date) + ')');
  const others = (await first(c.db, "SELECT COALESCE(SUM(CASE WHEN grade='damage' THEN 0 ELSE mtr END),0) AS m FROM yj_rolls WHERE mill_challan_id=? AND src_type='rfd' AND status<>'gone' AND (receipt_id IS NULL OR receipt_id<>?)", ch.id, r.id)).m;
  const cost = await costFigures(c.db, ch, { closed, goodMtr: others + got });
  const fresh = rolls.filter(x => !x.id), blank = fresh.filter(x => !x.roll_no), taken = blank.length ? await takeNo(c.db, 'roll', date, blank.length) : null;
  blank.forEach((x, i) => { x.roll_no = taken.nos[i]; });
  for (const x of rolls) if (x.id && !x.roll_no) x.roll_no = oldById.get(x.id).roll_no;
  const keep = new Set(rolls.filter(x => x.id).map(x => x.id)), gone = old.filter(x => !keep.has(x.id)), rc = { id: r.id, rfd_lot_no: r.rfd_lot_no, date };
  try {
    if (taken) { const clash = await allIn(c.db, 'SELECT roll_no FROM yj_rolls WHERE roll_no IN (??)', taken.nos); if (clash.length) throw err(409, 'Roll number ' + clash[0].roll_no + ' is already in use. Type another one.'); }
    for (const x of fresh) x.id = newId('rl');
    const freshIds = new Set(fresh.map(x => x.id));
    await batch(c.db, [
      upd(c, 'yj_rfd_receipts', r.id, { date, mill_challan_no, remarks, godown_id: place.godown_id, rack_id: place.rack_id, roll_count: rolls.length, received_mtr: got }, 'cancelled=0 AND checked=0'),
      gone.map(x => upd(c, 'yj_rolls', x.id, { status: 'gone' }, "status='checking'")),
      unmove(c, 'rfd_receipt', r.id),
      rolls.map(x => [freshIds.has(x.id)
        ? ins(c, 'yj_rolls', { id: x.id, roll_no: x.roll_no, barcode: x.roll_no, src_type: 'rfd', receipt_id: r.id, mill_challan_id: ch.id, rfd_lot_no: r.rfd_lot_no, quality_id: ch.quality_id, colour_id: x.colour_id, colour_text: x.colour_text || null, received_mtr: x.mtr, mtr: x.mtr, cost_rate: 0, godown_id: place.godown_id, rack_id: place.rack_id, status: 'checking' })
        : upd(c, 'yj_rolls', x.id, { roll_no: x.roll_no, barcode: x.roll_no, colour_id: x.colour_id, colour_text: x.colour_text || null, received_mtr: x.mtr, mtr: x.mtr, godown_id: place.godown_id, rack_id: place.rack_id }, "status='checking'"),
        rollMove(c, ch, rc, x)]),
      closed ? [unmove(c, 'rfd_receipt', ch.id), closeStmts(c, ch, total, ch.closed_date || date)] : null,
      costStmt(c, ch.id, cost.est_rate),
      audit(c, { action: 'edit', screen: SCREEN, tbl: 'yj_rfd_receipts', row_id: r.id, doc_no: r.rfd_lot_no, old: { date: r.date, rolls: r.roll_count, received_mtr: r.received_mtr, mill_challan_no: r.mill_challan_no }, new: { date, rolls: rolls.length, received_mtr: got, mill_challan_no } })
    ]);
  } catch (e) { if (taken) await giveBack(c.db, taken); if (isUnique(e)) throw err(409, 'A roll number is already in use. Type another one.'); throw e; }
  return { id: r.id, rfd_lot_no: r.rfd_lot_no, received_mtr: got, total_mtr: total };
}

async function cancel(c) {
  need(c, 'owner', 'accountant');
  const r = await mustGet(c.db, 'yj_rfd_receipts', c.p.id, 'Mill receive'), ch = (await millSummary(c.db, { id: r.challan_id }))[0];
  if (r.cancelled) throw err(409, 'This mill receive is already cancelled');
  if (ch && ch.status === 'closed') throw err(409, 'Challan ' + ch.challan_no + ' is closed. Open it again, then cancel this receive.');
  const why = await lockedReason(c, r, ch || { status: 'open' }); if (why && ch) throw err(409, why);
  if (!ch) { const used = await first(c.db, "SELECT roll_no FROM yj_rolls WHERE receipt_id=? AND status NOT IN ('checking','gone') LIMIT 1", r.id); if (r.checked || used) throw err(409, 'This lot is already checked or used'); }
  await checkLock(c, r.date);
  const reason = V.str(c.body, 'reason', { max: 200, label: 'Reason' }), left = ch ? ch.received_mtr - r.received_mtr : 0;
  const others = ch ? (await first(c.db, "SELECT COALESCE(SUM(CASE WHEN grade='damage' THEN 0 ELSE mtr END),0) AS m FROM yj_rolls WHERE mill_challan_id=? AND src_type='rfd' AND status<>'gone' AND (receipt_id IS NULL OR receipt_id<>?)", ch.id, r.id)).m : 0;
  const cost = ch ? await costFigures(c.db, ch, { closed: false, goodMtr: others }) : null;
  const res = await batch(c.db, [
    upd(c, 'yj_rfd_receipts', r.id, { cancelled: 1 }, 'cancelled=0 AND checked=0'),
    stmt(c.db, "UPDATE yj_rolls SET status='gone', updated_by=?, updated_at=? WHERE receipt_id=? AND status='checking'", c.u.id, c.now, r.id),
    unmove(c, 'rfd_receipt', r.id),
    ch ? upd(c, 'yj_mill_challans', ch.id, { status: left > 0 ? 'part' : 'open' }, "cancelled=0 AND status<>'closed'") : null,
    ch ? costStmt(c, ch.id, cost.est_rate) : null,
    audit(c, { action: 'cancel', screen: SCREEN, tbl: 'yj_rfd_receipts', row_id: r.id, doc_no: r.rfd_lot_no, old: { date: r.date, rolls: r.roll_count, received_mtr: r.received_mtr }, note: reason || null })
  ]);
  if (!res[0].meta.changes) throw err(409, 'This mill receive was changed by someone else. Open it again.');
  return { id: r.id, rfd_lot_no: r.rfd_lot_no, cancelled: 1 };
}

/* ---------- close / reopen a challan ---------- */
async function closeChallan(c) {
  need(c, 'owner', 'accountant', 'godown');
  const ch = await challanOr404(c.db, c.p.id);
  if (ch.status === 'closed') throw err(409, 'Challan ' + ch.challan_no + ' is already closed');
  if (!ch.receipts) throw err(400, 'Nothing has come back on challan ' + ch.challan_no + ' yet. Enter a mill receive first.');
  const lastRc = await first(c.db, 'SELECT id, date, rfd_lot_no FROM yj_rfd_receipts WHERE challan_id=? AND cancelled=0 ORDER BY date DESC, created_at DESC, rfd_lot_no DESC LIMIT 1', ch.id);
  const date = V.date(c.body, 'date', { label: 'Close date' }) || (lastRc.date > c.today ? lastRc.date : c.today);
  if (date < lastRc.date) throw err(400, 'Close date cannot be before the last receive (' + calc.dmy(lastRc.date) + ')');
  if (date > c.today) throw err(400, 'Close date cannot be in the future');
  await checkLock(c, date);
  const cost = await costFigures(c.db, ch, { closed: true });
  await batch(c.db, [
    closeStmts(c, ch, ch.received_mtr, date),
    upd(c, 'yj_rfd_receipts', lastRc.id, { mode: 'close' }),
    costStmt(c, ch.id, cost.est_rate),
    audit(c, { action: 'edit', screen: SCREEN, tbl: 'yj_mill_challans', row_id: ch.id, doc_no: ch.challan_no, old: { status: ch.status }, new: { status: 'closed', closed_date: date, received_mtr: ch.received_mtr }, note: 'Challan closed' })
  ]);
  const s = calc.shortage({ sentMtr: ch.sent_mtr, receivedMtr: ch.received_mtr, allowedBp: ch.allowed_shortage_bp, sentValue: ch.grey_value, closed: true });
  return noMoney(c, { id: ch.id, challan_no: ch.challan_no, closed: 1, closed_date: date, short_mtr: s.shortMtr, short_bp: s.shortBp, allowed_mtr: s.allowedMtr, excess_mtr: s.excessMtr, over: s.over ? 1 : 0, dn_amount: s.dnAmount, cost_rate: cost.est_rate });
}
async function reopen(c) {
  need(c, 'owner', 'accountant');
  const ch = await challanOr404(c.db, c.p.id);
  if (ch.status !== 'closed') throw err(409, 'Challan ' + ch.challan_no + ' is not closed');
  if (ch.bill_id) throw err(409, 'The mill bill of challan ' + ch.challan_no + ' is booked. Cancel the mill bill first.');
  const d = await liveDn(c.db, ch.id); if (d) throw err(409, 'Debit note ' + d.dn_no + ' is made on this shortage. Cancel the debit note first.');
  await checkLock(c, ch.closed_date || ch.date);
  const cost = await costFigures(c.db, ch, { closed: false });
  const res = await batch(c.db, [
    upd(c, 'yj_mill_challans', ch.id, { status: ch.received_mtr > 0 ? 'part' : 'open', closed_date: null }, "cancelled=0 AND status='closed' AND bill_id IS NULL"),
    unmove(c, 'rfd_receipt', ch.id),
    stmt(c.db, "UPDATE yj_rfd_receipts SET mode='part', updated_by=?, updated_at=? WHERE challan_id=? AND mode='close'", c.u.id, c.now, ch.id),
    stmt(c.db, "UPDATE yj_rolls SET status='reprocess', updated_by=?, updated_at=? WHERE status='gone' AND id IN (SELECT roll_id FROM yj_mill_challan_items WHERE challan_id=? AND roll_id IS NOT NULL)", c.u.id, c.now, ch.id),
    costStmt(c, ch.id, cost.est_rate),
    audit(c, { action: 'edit', screen: SCREEN, tbl: 'yj_mill_challans', row_id: ch.id, doc_no: ch.challan_no, old: { status: 'closed', closed_date: ch.closed_date }, new: { status: 'part' }, note: 'Challan opened again' })
  ]);
  if (!res[0].meta.changes) throw err(409, 'Challan ' + ch.challan_no + ' was changed by someone else. Open it again.');
  return { id: ch.id, challan_no: ch.challan_no, closed: 0 };
}

/* ---------- shortage debit note on the mill (metres above the allowed %) ----------
   Dr Creditors + mill, Cr Shortage Recovery (+ input GST if charged). The amount comes off the cost of the challan. */
async function debitNote(c) {
  need(c, 'owner', 'accountant');
  const ch = await challanOr404(c.db, c.p.id), b = c.body;
  if (ch.status !== 'closed') throw err(409, 'Shortage is counted only after the challan is closed. Close challan ' + ch.challan_no + ' first.');
  if (!(ch.excess_mtr > 0)) throw err(400, 'Shortage ' + calc.fmtPct(ch.short_bp) + ' is within the allowed ' + calc.fmtPct(ch.allowed_shortage_bp) + '. No debit note.');
  const had = await liveDn(c.db, ch.id); if (had) throw err(409, 'Debit note ' + had.dn_no + ' is already made for this shortage');
  const date = V.date(b, 'date', { req: true, label: 'Date' });
  if (ch.closed_date && date < ch.closed_date) throw err(400, 'Date cannot be before the day the challan was closed (' + calc.dmy(ch.closed_date) + ')');
  if (date > c.today) throw err(400, 'Date cannot be in the future');
  await checkLock(c, date);
  const amount = V.int(b, 'amount', { def: ch.dn_amount, min: 1, max: Math.max(ch.grey_value, ch.dn_amount), label: 'Amount' }), gst_bp = V.int(b, 'gst_bp', { max: 2800, label: 'GST %' });
  const remarks = V.str(b, 'remarks', { max: 300, label: 'Remarks' }), g = await gstFor(c, ch.mill_id, amount, gst_bp), total = amount + g.tax, id = newId('dn');
  const reason = 'Shortage ' + calc.fmtPct(ch.short_bp) + ' on ' + ch.challan_no + ' (allowed ' + calc.fmtPct(ch.allowed_shortage_bp) + '): excess ' + calc.fmtMtr(ch.excess_mtr) + ' mtr';
  const cost = await costFigures(c.db, ch, { closed: true, dnAdd: amount });
  const r = await withNo(c, 'debit_note', date, async no => [
    ins(c, 'yj_debit_notes', { id, dn_no: no, date, party_id: ch.mill_id, kind: 'mill_shortage', reason, lot_id: null, ref_type: 'mill_challan', ref_id: ch.id, bill_id: null, mtr: ch.excess_mtr, rate: calc.rateOf(amount, ch.excess_mtr),
      gst_bp, taxable: amount, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total, status: 'open', remarks, cancelled: 0 }),
    post(c, { date, vtype: 'Debit Note', vno: no, src_type: 'debit_note', src_id: id, narration: reason, lines: [{ ledger: LED.CREDITORS, party: ch.mill_id, dr: total }, { ledger: LED.SHORTAGE_REC, cr: amount },
      { ledger: LED.CGST_IN, cr: g.cgst }, { ledger: LED.SGST_IN, cr: g.sgst }, { ledger: LED.IGST_IN, cr: g.igst }] }),
    costItem(c, { date, ref_type: 'mill_challan', ref_id: ch.id, kind: 'debit_note', amount: -amount, src_type: 'debit_note', src_id: id, note: no }),
    costStmt(c, ch.id, cost.est_rate),
    audit(c, { action: 'add', screen: SCREEN, tbl: 'yj_debit_notes', row_id: id, doc_no: no, new: { challan: ch.challan_no, mill: ch.mill_name, mtr: ch.excess_mtr, taxable: amount, total } })
  ]);
  return { id, dn_no: r.no, taxable: amount, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total, mtr: ch.excess_mtr, suggested: ch.dn_amount, cost_rate: cost.est_rate };
}
async function cancelDebitNote(c) {
  need(c, 'owner', 'accountant');
  const d = await mustGet(c.db, 'yj_debit_notes', c.p.id, 'Debit note');
  if (d.kind !== 'mill_shortage' || d.ref_type !== 'mill_challan') throw err(400, 'This debit note is not a mill shortage note. Cancel it from Purchase.');
  if (d.cancelled) throw err(409, 'Debit note ' + d.dn_no + ' is already cancelled');
  if (d.status !== 'open' || d.bill_id) throw err(409, 'Debit note ' + d.dn_no + ' is already adjusted in a mill bill. Cancel the mill bill first.');
  await checkLock(c, d.date);
  const ch = (await millSummary(c.db, { id: d.ref_id }))[0], cost = ch ? await costFigures(c.db, ch, { dnAdd: -d.taxable }) : null;
  const res = await batch(c.db, [
    upd(c, 'yj_debit_notes', d.id, { cancelled: 1 }, "cancelled=0 AND status='open'"),
    unpost(c, 'debit_note', d.id), uncost(c, 'debit_note', d.id),
    ch ? costStmt(c, ch.id, cost.est_rate) : null,
    audit(c, { action: 'cancel', screen: SCREEN, tbl: 'yj_debit_notes', row_id: d.id, doc_no: d.dn_no, old: { total: d.total, taxable: d.taxable }, note: V.str(c.body, 'reason', { max: 200 }) || null })
  ]);
  if (!res[0].meta.changes) throw err(409, 'Debit note ' + d.dn_no + ' was changed by someone else');
  return { id: d.id, dn_no: d.dn_no, cancelled: 1 };
}

// Each route: [METHOD, 'path/:param', handler, { roles: [...] }?]. A handler gets c (see CONTRACT.md) and returns a plain object.
export const routes = [
  ['GET', 'rfd', list],
  ['GET', 'rfd/open-challans', openChallans],
  ['GET', 'rfd/:id', getOne],
  ['GET', 'rfd/challan/:id', challanSheet],
  ['POST', 'rfd', create],
  ['PUT', 'rfd/:id', edit],
  ['POST', 'rfd/:id/cancel', cancel],
  ['POST', 'rfd/challan/:id/close', closeChallan],
  ['POST', 'rfd/challan/:id/reopen', reopen],
  ['POST', 'rfd/challan/:id/debit-note', debitNote],
  ['POST', 'rfd/debit-note/:id/cancel', cancelDebitNote]
];
