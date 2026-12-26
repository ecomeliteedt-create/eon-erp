/* YJ server area: grey-inward
   Screen: Fabric Process > Weaver Inward & Gray Stock. This is the DIRECT purchase entry (no purchase order):
   goods come in on the weaver's challan, TP-wise; the weaver bill is posted with it (auto-post) or later (Pending Weaver Bills).
   API path prefix owned by this file (under /api/yj/): grey
   Units: money paise, metres x 100, percent basis points. Helpers only from '../core.js'. */
import { err, V, all, first, batch, ins, upd, stmt, audit, checkLock, need, withNo, peekNo, post, unpost, bill, cancelBill, move, unmove,
  tdsFor, tdsEntry, untds, gstFor, LED, calc, newId, mustGet, canMoney, allIn, chunk } from '../core.js';

const SCREEN = 'Weaver Inward & Gray Stock';
const MAX_TPS = 400;
const MONEY_KEYS = ['rate', 'stock_value', 'taxable', 'gst', 'bill_amount', 'bill_total', 'bill_net'];
const WHERE_WORD = { mill: 'has gone to the mill', returned: 'was returned to the weaver', adjust: 'was adjusted in a stock check', cancelled: 'is cancelled' };

/* ---------- reads ---------- */
const LOT_SQL = `SELECT l.id, l.lot_no, l.date, l.weaver_id, l.challan_no, l.quality_id, l.rate, l.godown_id, l.rack_id, l.broker_id, l.transport_id,
    l.lr_no, l.vehicle, l.remarks, l.hsn, l.gst_bp, l.purchase_type, l.payment_terms, l.bill_status, l.bill_id, l.tp_count, l.total_mtr, l.cancelled, l.created_at,
    w.name AS weaver_name, q.name AS quality_name, r.name AS rack_name, g.name AS godown_name, br.name AS broker_name, t.name AS transport_name,
    pb.bill_no AS bill_no, pb.bill_date AS bill_date, pb.total AS bill_total, pb.net_payable AS bill_net, pb.due_date AS bill_due,
    n.bill_no AS note_bill_no, n.bill_date AS note_bill_date, n.credit_days AS note_credit_days, n.round_off AS note_round_off,
    COALESCE(s.bal_mtr, 0) AS balance_mtr, COALESCE(s.bal_tp, 0) AS balance_tp
  FROM yj_grey_lots l
  LEFT JOIN yj_parties w ON w.id = l.weaver_id
  LEFT JOIN yj_qualities q ON q.id = l.quality_id
  LEFT JOIN yj_racks r ON r.id = l.rack_id
  LEFT JOIN yj_godowns g ON g.id = l.godown_id
  LEFT JOIN yj_parties br ON br.id = l.broker_id
  LEFT JOIN yj_parties t ON t.id = l.transport_id
  LEFT JOIN yj_purchase_bills pb ON pb.id = l.bill_id
  LEFT JOIN yj_grey_bill_notes n ON n.lot_id = l.id
  LEFT JOIN (SELECT lot_id, SUM(CASE WHEN stage = 'grey' THEN mtr ELSE 0 END) AS bal_mtr, SUM(CASE WHEN stage = 'grey' THEN 1 ELSE 0 END) AS bal_tp FROM yj_grey_tps GROUP BY lot_id) s ON s.lot_id = l.id`;

const shape = l => ({ ...l, stock_value: calc.amt(l.balance_mtr, l.rate), bill_no: l.bill_no || l.note_bill_no || '', bill_date: l.bill_date || l.note_bill_date || '', bill_posted: l.bill_id ? 1 : 0 });
const hideMoney = (c, x) => { if (canMoney(c.u)) return x; const one = r => { const o = { ...r }; for (const k of MONEY_KEYS) delete o[k]; return o; }; return Array.isArray(x) ? x.map(one) : one(x); };

/* GET grey?from=&to=   (all=1: every lot)
   rows: lots of the period + every lot that still has grey stock or a pending bill (stock and pending bills are "now" lists).
   kpi : ONE count used by the cards and the filter (the old screen showed 5 on the card and 10 in the tab). */
async function list(c) {
  const from = V.date(c.q, 'from'), to = V.date(c.q, 'to'), every = V.bool(c.q, 'all') || !from || !to;
  const lots = (await all(c.db, LOT_SQL + ' ORDER BY l.date DESC, l.created_at DESC, l.lot_no DESC')).map(shape);
  const live = lots.filter(l => !l.cancelled);
  const kpi = { grey_mtr: 0, grey_tp: 0, lots_in_stock: 0, bill_pending: 0, bill_received: 0, stock_value: 0, lots: live.length, pending_mtr: 0, pending_value: 0 };
  for (const l of live) {
    kpi.grey_mtr += l.balance_mtr; kpi.grey_tp += l.balance_tp; kpi.stock_value += l.stock_value;
    if (l.balance_mtr > 0) kpi.lots_in_stock++;
    if (l.bill_status === 'pending') { kpi.bill_pending++; kpi.pending_mtr += l.total_mtr; kpi.pending_value += calc.amt(l.total_mtr, l.rate); } else kpi.bill_received++;
  }
  const rows = lots.filter(l => every || (l.date >= from && l.date <= to) || (!l.cancelled && (l.balance_mtr > 0 || l.bill_status === 'pending')));
  if (!canMoney(c.u)) { delete kpi.stock_value; delete kpi.pending_value; }
  return { rows: hideMoney(c, rows), kpi };
}

// GET grey/tps?lot_id=   every TP that is in the grey godown now (the TP list / grey stock TP-wise)
async function tpList(c) {
  const lot = V.id(c.q, 'lot_id');
  const rows = await all(c.db, `SELECT t.id, t.tp_no, t.mtr, t.rack_id, COALESCE(rk.name, lr.name) AS rack_name, l.id AS lot_id, l.lot_no, l.date, l.weaver_id, w.name AS weaver_name, l.challan_no,
      l.quality_id, q.name AS quality_name, l.rate
    FROM yj_grey_tps t JOIN yj_grey_lots l ON l.id = t.lot_id
    LEFT JOIN yj_parties w ON w.id = l.weaver_id LEFT JOIN yj_qualities q ON q.id = l.quality_id
    LEFT JOIN yj_racks rk ON rk.id = t.rack_id LEFT JOIN yj_racks lr ON lr.id = l.rack_id
    WHERE t.stage = 'grey' AND l.cancelled = 0${lot ? ' AND l.id = ?' : ''}
    ORDER BY l.date, l.lot_no, CAST(t.tp_no AS INTEGER), t.tp_no`, ...(lot ? [lot] : []));
  return { rows: hideMoney(c, rows) };
}

async function readLot(c, id) {
  const l = await first(c.db, LOT_SQL + ' WHERE l.id = ?', id);
  if (!l) throw err(404, 'Lot not found');
  return shape(l);
}
// GET grey/:id   the lot, its TPs with where each one is now, its bill and what may still be changed
async function view(c) {
  const lot = await readLot(c, c.p.id);
  const tps = await all(c.db, `SELECT t.id, t.tp_no, t.mtr, t.stage, t.mill_challan_id, t.rack_id, m.challan_no AS mill_challan_no, m.date AS mill_date, mp.name AS mill_name, rk.name AS rack_name
    FROM yj_grey_tps t LEFT JOIN yj_mill_challans m ON m.id = t.mill_challan_id LEFT JOIN yj_parties mp ON mp.id = m.mill_id LEFT JOIN yj_racks rk ON rk.id = t.rack_id
    WHERE t.lot_id = ? ORDER BY CAST(t.tp_no AS INTEGER), t.tp_no`, lot.id);
  const w = await first(c.db, 'SELECT name, gstin, city, phone, credit_days FROM yj_parties WHERE id = ?', lot.weaver_id);
  const out = { lot: { ...lot, weaver_gstin: (w && w.gstin) || '', weaver_city: (w && w.city) || '', weaver_phone: (w && w.phone) || '', weaver_credit_days: (w && w.credit_days) || 0 }, tps };
  const sent = tps.filter(t => t.stage !== 'grey').length;
  out.lock = { cancelled: lot.cancelled ? 1 : 0, sent_tp: sent, has_bill: lot.bill_id ? 1 : 0 };
  if (canMoney(c.u)) {
    const taxable = calc.amt(lot.total_mtr, lot.rate), g = await gstFor(c, lot.weaver_id, taxable, lot.gst_bp);
    out.lot.taxable = taxable; out.lot.gst = g.tax; out.lot.bill_amount = taxable + g.tax;
    out.bill = lot.bill_id ? await first(c.db, 'SELECT id, bill_no, bill_date, mtr, rate, taxable, cgst, sgst, igst, round_off, total, tds_section, tds_bp, tds, dn_amount, net_payable, credit_days, due_date, cancelled FROM yj_purchase_bills WHERE id = ?', lot.bill_id) : null;
  }
  out.lot = hideMoney(c, out.lot);
  return out;
}

// GET grey/form?date=&weaver_id=&quality_id=   what a new form shows: the next lot number, the weaver's last rate for the quality, his dhara
async function form(c) {
  const date = V.date(c.q, 'date') || c.today, weaver_id = V.id(c.q, 'weaver_id'), quality_id = V.id(c.q, 'quality_id');
  const out = { lot_no: await peekNo(c.db, 'grey_lot', date), last_rate: 0, credit_days: (await c.settings()).default_credit_days };
  if (weaver_id) {
    const w = await first(c.db, 'SELECT credit_days FROM yj_parties WHERE id = ?', weaver_id); if (w && w.credit_days) out.credit_days = w.credit_days;
    if (canMoney(c.u)) {
      const r = await first(c.db, `SELECT rate FROM yj_grey_lots WHERE weaver_id = ? AND cancelled = 0 AND rate > 0${quality_id ? ' AND quality_id = ?' : ''} ORDER BY date DESC, created_at DESC LIMIT 1`, ...(quality_id ? [weaver_id, quality_id] : [weaver_id]));
      out.last_rate = r ? r.rate : 0;
    }
  }
  return out;
}

/* ---------- input ---------- */
async function readInput(c, b, old) {
  const money = canMoney(c.u), s = await c.settings();
  const date = V.date(b, 'date', { req: true, label: 'Inward Date' });
  if (date > c.today) throw err(400, 'Inward Date cannot be after today');
  const weaver_id = V.id(b, 'weaver_id', { req: true, label: 'Weaver' });
  const w = await first(c.db, 'SELECT id, name, is_weaver, active, credit_days, tds_section FROM yj_parties WHERE id = ?', weaver_id);
  if (!w || !w.is_weaver) throw err(400, 'Weaver is not in the party master');
  if (!w.active && !(old && old.weaver_id === weaver_id)) throw err(400, 'Weaver ' + w.name + ' is not active');
  const challan_no = V.str(b, 'challan_no', { req: true, max: 40, label: 'Weaver Challan No' });
  const quality_id = V.id(b, 'quality_id', { req: true, label: 'Quality' });
  const q = await first(c.db, 'SELECT id, name, hsn, gst_bp FROM yj_qualities WHERE id = ?', quality_id);
  if (!q) throw err(400, 'Quality is not in the item master');
  const rate = money ? V.int(b, 'rate', { max: 100000000, label: 'Rate / Mtr' }) : (old ? old.rate : 0);
  if (money && rate <= 0) throw err(400, 'Rate / Mtr is needed');
  let rack_id = V.id(b, 'rack_id', { label: 'Rack' }), godown_id = V.id(b, 'godown_id', { label: 'Godown' });
  if (rack_id) { const r = await first(c.db, 'SELECT id, godown_id, name, active FROM yj_racks WHERE id = ?', rack_id); if (!r) throw err(400, 'Rack is not in the master'); if (!r.active && !(old && old.rack_id === rack_id)) throw err(409, 'Rack ' + r.name + ' is switched off. Choose another rack.'); godown_id = r.godown_id; }
  if (!godown_id) { const g = await first(c.db, 'SELECT id FROM yj_godowns WHERE active = 1 ORDER BY created_at, id LIMIT 1'); godown_id = g ? g.id : null; }
  else if (!(await first(c.db, 'SELECT id FROM yj_godowns WHERE id = ?', godown_id))) throw err(400, 'Godown is not in the master');
  const partyOf = async (key, col, label) => { const id = V.id(b, key, { label }); if (!id) return null; const p = await first(c.db, `SELECT id, ${col} AS ok FROM yj_parties WHERE id = ?`, id); if (!p || !p.ok) throw err(400, label + ' is not in the party master'); return id; };
  const broker_id = await partyOf('broker_id', 'is_broker', 'Broker'), transport_id = await partyOf('transport_id', 'is_transport', 'Transport');
  const lr_no = V.str(b, 'lr_no', { max: 40, label: 'LR No' }), vehicle = V.str(b, 'vehicle', { max: 30, label: 'Vehicle' }).toUpperCase(), remarks = V.str(b, 'remarks', { max: 300, label: 'Remarks' });
  const purchase_type = V.str(b, 'purchase_type', { max: 40, label: 'Purchase Type' }) || 'Grey Purchase';

  // TP grid: one taka per line, a TP number once per lot, metres more than zero
  const raw = V.arr(b, 'tps', { req: true, max: MAX_TPS, label: 'TP grid' }), seen = new Set(), tps = [];
  for (const [i, x] of raw.entries()) {
    if (!x || typeof x !== 'object') throw err(400, 'TP grid line ' + (i + 1) + ' is not valid');
    const tp_no = V.str(x, 'tp_no', { req: true, max: 20, label: 'TP No on line ' + (i + 1) });
    const mtr = V.int(x, 'mtr', { req: true, min: 1, max: 100000000, label: 'Meter of TP ' + tp_no });
    const key = tp_no.toUpperCase();
    if (seen.has(key)) throw err(400, 'TP No ' + tp_no + ' is repeated in this lot. Each TP number can be used once per lot.');
    seen.add(key); tps.push({ id: V.id(x, 'id') || null, tp_no, mtr });
  }
  const total_mtr = tps.reduce((a, t) => a + t.mtr, 0);

  // bill (never from the godown role: it has no rates or amounts)
  const bill_status = money ? V.one(b, 'bill_status', ['received', 'pending'], { def: 'pending', label: 'Bill Status' }) : 'pending';
  const credit_days = V.int(b, 'credit_days', { max: 730, def: w.credit_days || s.default_credit_days || 0, label: 'Payment Terms (dhara days)' });
  const inp = { date, weaver_id, weaver_name: w.name, weaver_tds: w.tds_section || '', challan_no, quality_id, hsn: q.hsn || '', gst_bp: q.gst_bp == null ? 500 : q.gst_bp, rate, godown_id, rack_id, broker_id, transport_id,
    lr_no, vehicle, remarks, purchase_type, tps, total_mtr, bill_status, credit_days, auto_post: 0, bill_no: '', bill_date: '', round_off: 0 };
  if (bill_status === 'received') {
    inp.bill_no = V.str(b, 'bill_no', { req: true, max: 40, label: 'Invoice No' });
    inp.bill_date = V.date(b, 'bill_date', { label: 'Invoice Date' }) || date;
    if (inp.bill_date > c.today) throw err(400, 'Invoice Date cannot be after today');
    inp.auto_post = V.bool(b, 'auto_post');
    inp.round_off = V.int(b, 'round_off', { min: -10000, max: 10000, label: 'Round Off' });
  }
  return inp;
}

const lotRow = inp => ({ date: inp.date, weaver_id: inp.weaver_id, challan_no: inp.challan_no, quality_id: inp.quality_id, rate: inp.rate, godown_id: inp.godown_id, rack_id: inp.rack_id,
  broker_id: inp.broker_id, transport_id: inp.transport_id, lr_no: inp.lr_no || null, vehicle: inp.vehicle || null, remarks: inp.remarks || null, hsn: inp.hsn, gst_bp: inp.gst_bp,
  purchase_type: inp.purchase_type, payment_terms: String(inp.credit_days), tp_count: inp.tps.length, total_mtr: inp.total_mtr });

const inwardMove = (c, lot, tp) => move(c, { date: lot.date, item_type: 'tp', item_id: tp.id, from: null, to: 'grey', mtr: tp.mtr, quality_id: lot.quality_id, party_id: lot.weaver_id,
  ref_type: 'grey_lot', ref_id: lot.id, doc_type: 'grey_lot', doc_id: lot.id, doc_no: lot.lot_no });

async function challanFree(c, weaver_id, challan_no, exceptId) {
  const d = await first(c.db, 'SELECT lot_no FROM yj_grey_lots WHERE weaver_id = ? AND challan_no = ? COLLATE NOCASE AND cancelled = 0 AND id <> ?', weaver_id, challan_no, exceptId || '');
  if (d) throw err(409, 'Challan ' + challan_no + ' of this weaver is already entered as ' + d.lot_no + '. The same challan cannot be entered twice.');
}

/* The purchase entry of a lot (auto-post): yj_purchase_bills (type grey) + its link to the lot + the payable bill + the ledger entry
   Dr Grey Purchase, Dr input GST (CGST + SGST, or IGST for a weaver of another state), Dr / Cr Round Off -> Cr weaver (net of TDS), Cr TDS Payable (194Q when it applies).
   Reads first; gives { id, stmts, ... } for the caller's ONE batch. */
async function purchasePlan(c, lot, inp) {
  await checkLock(c, inp.bill_date);
  const dup = await first(c.db, "SELECT id FROM yj_purchase_bills WHERE party_id = ? AND bill_no = ? COLLATE NOCASE AND type = 'grey' AND cancelled = 0", lot.weaver_id, inp.bill_no);
  if (dup) throw err(409, 'Invoice No ' + inp.bill_no + ' of this weaver is already entered.');
  const s = await c.settings();
  const taxable = calc.amt(lot.total_mtr, lot.rate), g = await gstFor(c, lot.weaver_id, taxable, lot.gst_bp);
  const section = inp.weaver_tds || s.tds_purchase_section || '';
  const t = section ? await tdsFor(c, { party_id: lot.weaver_id, section, base: taxable, date: inp.bill_date }) : { applies: false };
  const tds = t.applies ? t.amount : 0, total = taxable + g.tax + inp.round_off, net = total - tds;
  if (net <= 0) throw err(400, 'Bill amount must be more than zero');
  const id = newId('pb'), due_date = calc.dueDate(inp.bill_date, inp.credit_days);
  const bl = bill(c, { side: 'P', party_id: lot.weaver_id, doc_type: 'weaver_bill', doc_id: id, doc_no: inp.bill_no, doc_date: inp.bill_date, credit_days: inp.credit_days, amount: net, broker_id: lot.broker_id || null, itc: g.tax });
  const stmts = [
    ins(c, 'yj_purchase_bills', { id, type: 'grey', party_id: lot.weaver_id, bill_no: inp.bill_no, bill_date: inp.bill_date, mtr: lot.total_mtr, rate: lot.rate, hsn: lot.hsn, gst_bp: lot.gst_bp,
      taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, round_off: inp.round_off, total, tds_section: tds ? t.section : null, tds_bp: tds ? t.bp : 0, tds, dn_amount: 0, net_payable: net,
      credit_days: inp.credit_days, due_date, remarks: 'Auto-posted from ' + lot.lot_no }),
    ins(c, 'yj_purchase_bill_links', { id: newId('pbl'), bill_id: id, ref_type: 'grey_lot', ref_id: lot.id, mtr: lot.total_mtr, rate: lot.rate, amount: taxable }),
    bl.stmt,
    post(c, { date: inp.bill_date, vtype: 'Purchase', vno: inp.bill_no, src_type: 'purchase_bill', src_id: id, narration: 'Grey purchase ' + lot.lot_no + ', challan ' + lot.challan_no + ', ' + calc.fmtMtr(lot.total_mtr) + ' mtr @ ' + calc.fmtRate(lot.rate),
      lines: [{ ledger: LED.GREY_PURCHASE, dr: taxable }, { ledger: LED.CGST_IN, dr: g.cgst }, { ledger: LED.SGST_IN, dr: g.sgst }, { ledger: LED.IGST_IN, dr: g.igst },
        inp.round_off >= 0 ? { ledger: LED.ROUND_OFF, dr: inp.round_off } : { ledger: LED.ROUND_OFF, cr: -inp.round_off },
        { ledger: LED.CREDITORS, party: lot.weaver_id, cr: net }, { ledger: LED.TDS_PAYABLE, cr: tds }] }),
    tds ? tdsEntry(c, { date: inp.bill_date, direction: 'payable', section: t.section, party_id: lot.weaver_id, pan: t.pan, base: t.on || taxable, rate_bp: t.bp, amount: tds, src_type: 'purchase_bill', src_id: id, doc_no: inp.bill_no }) : null
  ];
  return { id, stmts, taxable, gst: g.tax, total, tds, net, due_date };
}
const noteUpsert = (c, lotId, inp) => stmt(c.db, `INSERT INTO yj_grey_bill_notes (lot_id, bill_no, bill_date, credit_days, round_off, created_by, created_at, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?)
  ON CONFLICT(lot_id) DO UPDATE SET bill_no = excluded.bill_no, bill_date = excluded.bill_date, credit_days = excluded.credit_days, round_off = excluded.round_off, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  lotId, inp.bill_no, inp.bill_date, inp.credit_days, inp.round_off, c.u.id, c.now, c.u.id, c.now);
const noteDel = (c, lotId) => stmt(c.db, 'DELETE FROM yj_grey_bill_notes WHERE lot_id = ?', lotId);

/* A statement that stops the whole batch when a TP of the lot is no longer in the grey godown (another user sent it to a mill
   between our read and our save): it tries to insert the row again, which the primary key refuses. */
const guardGrey = (c, lotId, ids) => ids
  ? chunk(ids, 80).map(part => stmt(c.db, `INSERT INTO yj_grey_tps (id, lot_id, tp_no, mtr) SELECT id, lot_id, tp_no, mtr FROM yj_grey_tps WHERE lot_id = ? AND stage <> 'grey' AND id IN (${part.map(() => '?').join(',')}) LIMIT 1`, lotId, ...part))
  : [stmt(c.db, "INSERT INTO yj_grey_tps (id, lot_id, tp_no, mtr) SELECT id, lot_id, tp_no, mtr FROM yj_grey_tps WHERE lot_id = ? AND stage <> 'grey' LIMIT 1", lotId)];
const raced = e => /UNIQUE|PRIMARY|constraint/i.test(String(e && e.message)) && !(e && e.status);

/* ---------- POST grey : new grey inward ---------- */
async function create(c) {
  need(c, 'owner', 'accountant', 'godown');
  const inp = await readInput(c, c.body, null);
  await checkLock(c, inp.date);
  await challanFree(c, inp.weaver_id, inp.challan_no);
  const id = newId('lot'), posting = inp.bill_status === 'received' && inp.auto_post;
  inp.tps.forEach(t => { t.id = newId('tp'); });
  let plan = null;
  const r = await withNo(c, 'grey_lot', inp.date, async no => {
    const lot = { id, lot_no: no, ...lotRow(inp) };
    plan = posting ? await purchasePlan(c, lot, inp) : null;
    return [
      ins(c, 'yj_grey_lots', { ...lot, bill_status: plan ? 'received' : 'pending', bill_id: plan ? plan.id : null, cancelled: 0 }),
      inp.tps.map(t => [ins(c, 'yj_grey_tps', { id: t.id, lot_id: id, tp_no: t.tp_no, mtr: t.mtr, stage: 'grey', rack_id: inp.rack_id }), inwardMove(c, lot, t)]),
      plan ? plan.stmts : null,
      inp.bill_status === 'received' && !plan ? noteUpsert(c, id, inp) : null,
      audit(c, { action: 'add', screen: SCREEN, tbl: 'yj_grey_lots', row_id: id, doc_no: no, new: { ...lotRow(inp), bill_status: plan ? 'received' : 'pending', bill_no: inp.bill_no || undefined, posted: plan ? 1 : 0 } })
    ];
  }).catch(e => { if (raced(e)) throw err(409, 'This challan or lot number was saved by someone else just now. Open the list and check.'); throw e; });
  return { id, lot_no: r.no, tp_count: inp.tps.length, total_mtr: inp.total_mtr, bill_status: plan ? 'received' : 'pending', bill_id: plan ? plan.id : null,
    ...(canMoney(c.u) && plan ? { taxable: plan.taxable, gst: plan.gst, bill_amount: plan.total, tds: plan.tds, net_payable: plan.net, due_date: plan.due_date } : {}) };
}

/* ---------- PUT grey/:id : edit ----------
   Always open: rack, broker, transport, LR, vehicle, remarks.
   A TP that left the grey godown (mill / returned / adjusted): its number and metre are closed, it cannot be removed; weaver and quality are closed too.
   A posted weaver bill: weaver, quality, rate and the TP metres are closed (remove the bill first).
   A pending lot can get its bill here (Bill Received + auto-post), the same entry as in a new inward. */
async function edit(c) {
  need(c, 'owner', 'accountant', 'godown');
  const old = await mustGet(c.db, 'yj_grey_lots', c.p.id, 'Lot');
  if (old.cancelled) throw err(409, old.lot_no + ' is cancelled and cannot be changed');
  const oldTps = await all(c.db, 'SELECT * FROM yj_grey_tps WHERE lot_id = ?', old.id), byId = new Map(oldTps.map(t => [t.id, t]));
  const inp = await readInput(c, c.body, old);
  await checkLock(c, old.date); await checkLock(c, inp.date);
  const hasBill = !!old.bill_id || old.bill_status === 'received';
  for (const t of inp.tps) if (t.id && !byId.has(t.id)) throw err(400, 'TP ' + t.tp_no + ' does not belong to this lot');
  const keep = new Set(inp.tps.filter(t => t.id).map(t => t.id));
  const removed = oldTps.filter(t => !keep.has(t.id)), added = inp.tps.filter(t => !t.id);
  const changed = inp.tps.filter(t => t.id && (byId.get(t.id).mtr !== t.mtr || byId.get(t.id).tp_no !== t.tp_no));
  const sent = oldTps.filter(t => t.stage !== 'grey');

  for (const t of removed) if (t.stage !== 'grey') throw err(409, 'TP ' + t.tp_no + ' ' + (WHERE_WORD[t.stage] || 'has left the grey godown') + ': it cannot be removed.');
  for (const t of changed) { const o = byId.get(t.id); if (o.stage !== 'grey') throw err(409, 'TP ' + o.tp_no + ' ' + (WHERE_WORD[o.stage] || 'has left the grey godown') + ': its number and metre cannot be changed.'); }
  if (sent.length && (inp.weaver_id !== old.weaver_id || inp.quality_id !== old.quality_id)) throw err(409, 'TPs of this lot have left the grey godown: weaver and quality cannot be changed.');
  const mtrChanged = added.length || removed.length || changed.some(t => byId.get(t.id).mtr !== t.mtr);
  if (hasBill && (inp.weaver_id !== old.weaver_id || inp.quality_id !== old.quality_id || inp.rate !== old.rate || mtrChanged))
    throw err(409, 'The weaver bill of this lot is posted. Remove the bill first to change weaver, quality, rate or metres.');
  if (inp.weaver_id !== old.weaver_id || inp.challan_no.toUpperCase() !== String(old.challan_no).toUpperCase()) await challanFree(c, inp.weaver_id, inp.challan_no, old.id);
  if (inp.date !== old.date && sent.length) {
    const m = (await allIn(c.db, "SELECT MIN(date) AS d FROM yj_stock_moves WHERE item_type = 'tp' AND doc_type <> 'grey_lot' AND item_id IN (??)", sent.map(t => t.id))).map(x => x.d).filter(Boolean).sort()[0];
    if (m && inp.date > m) throw err(409, 'Inward Date cannot be after ' + calc.dmy(m) + ': TPs of this lot moved out on that day.');
  }
  added.forEach(t => { t.id = newId('tp'); });
  const lot = { id: old.id, lot_no: old.lot_no, ...lotRow(inp) };
  const posting = !hasBill && inp.bill_status === 'received' && inp.auto_post;
  const plan = posting ? await purchasePlan(c, lot, inp) : null;
  const reMove = inp.date !== old.date || inp.weaver_id !== old.weaver_id || inp.quality_id !== old.quality_id || added.length || removed.length || changed.length;
  const renamed = changed.filter(t => byId.get(t.id).tp_no !== t.tp_no);
  const rackMoved = inp.rack_id !== old.rack_id;
  const rateMoved = inp.rate !== old.rate && sent.length > 0;

  const touched = removed.map(t => t.id).concat(changed.map(t => t.id));
  const st = [
    touched.length ? guardGrey(c, old.id, touched) : null,
    upd(c, 'yj_grey_lots', old.id, { ...lotRow(inp), ...(plan ? { bill_status: 'received', bill_id: plan.id } : {}) }, 'cancelled = 0'),
    removed.map(t => stmt(c.db, "DELETE FROM yj_grey_tps WHERE id = ? AND stage = 'grey'", t.id)),
    renamed.map(t => upd(c, 'yj_grey_tps', t.id, { tp_no: '~' + t.id }, "stage = 'grey'")),      // two steps: numbers may be swapped between lines
    changed.map(t => upd(c, 'yj_grey_tps', t.id, { tp_no: t.tp_no, mtr: t.mtr }, "stage = 'grey'")),
    added.map(t => ins(c, 'yj_grey_tps', { id: t.id, lot_id: old.id, tp_no: t.tp_no, mtr: t.mtr, stage: 'grey', rack_id: inp.rack_id })),
    // the lot's rack is the rack of its TPs still in the godown (a TP moved alone to another rack keeps its own)
    rackMoved ? stmt(c.db, "UPDATE yj_grey_tps SET rack_id = ?, updated_by = ?, updated_at = ? WHERE lot_id = ? AND stage = 'grey' AND (rack_id IS ? OR rack_id IS NULL)", inp.rack_id, c.u.id, c.now, old.id, old.rack_id) : null,
    reMove ? [unmove(c, 'grey_lot', old.id), inp.tps.map(t => inwardMove(c, lot, t))] : null,
    // rate corrected after TPs went to a mill: the grey value carried by those challans follows (finish cost uses it)
    rateMoved ? [stmt(c.db, 'UPDATE yj_mill_challan_items SET rate = ?, updated_by = ?, updated_at = ? WHERE lot_id = ? AND tp_id IS NOT NULL', inp.rate, c.u.id, c.now, old.id),
      stmt(c.db, `UPDATE yj_mill_challans SET grey_value = (SELECT COALESCE(SUM((i.mtr * i.rate + 50) / 100), 0) FROM yj_mill_challan_items i WHERE i.challan_id = yj_mill_challans.id), updated_by = ?, updated_at = ?
        WHERE id IN (SELECT DISTINCT challan_id FROM yj_mill_challan_items WHERE lot_id = ?)`, c.u.id, c.now, old.id)] : null,
    plan ? [plan.stmts, noteDel(c, old.id)] : null,
    !hasBill && !plan && canMoney(c.u) ? (inp.bill_status === 'received' ? noteUpsert(c, old.id, inp) : noteDel(c, old.id)) : null,
    audit(c, { action: 'edit', screen: SCREEN, tbl: 'yj_grey_lots', row_id: old.id, doc_no: old.lot_no,
      old: { date: old.date, weaver_id: old.weaver_id, challan_no: old.challan_no, quality_id: old.quality_id, rate: old.rate, rack_id: old.rack_id, tp_count: old.tp_count, total_mtr: old.total_mtr, bill_status: old.bill_status },
      new: { ...lotRow(inp), bill_status: plan ? 'received' : old.bill_status, posted: plan ? 1 : 0 }, note: [added.length ? added.length + ' TP added' : '', removed.length ? removed.length + ' TP removed' : '', changed.length ? changed.length + ' TP changed' : ''].filter(Boolean).join(', ') || null })
  ];
  try { await batch(c.db, st); }
  catch (e) { if (raced(e)) throw err(409, 'This lot was changed by someone else just now (a TP left the grey godown, or the challan number is taken). Open it again.'); throw e; }
  return { id: old.id, lot_no: old.lot_no, tp_count: inp.tps.length, total_mtr: inp.total_mtr, bill_status: plan ? 'received' : old.bill_status, bill_id: plan ? plan.id : old.bill_id };
}

/* ---------- POST grey/:id/cancel { reason } ----------
   Only while every TP is still in the grey godown and no bill is posted. The lot stays (cancelled = 1), its stock movements go,
   its TPs are marked 'cancelled' so no list of grey TPs shows them, the challan number becomes free again. */
async function cancel(c) {
  need(c, 'owner', 'accountant');
  const lot = await mustGet(c.db, 'yj_grey_lots', c.p.id, 'Lot');
  if (lot.cancelled) throw err(409, lot.lot_no + ' is already cancelled');
  const reason = V.str(c.body, 'reason', { req: true, max: 200, label: 'Reason' });
  await checkLock(c, lot.date);
  if (lot.bill_id || lot.bill_status === 'received') throw err(409, 'The weaver bill of ' + lot.lot_no + ' is posted. Remove the bill first, then cancel the lot.');
  const out = await first(c.db, "SELECT tp_no, stage FROM yj_grey_tps WHERE lot_id = ? AND stage <> 'grey' LIMIT 1", lot.id);
  if (out) throw err(409, 'TP ' + out.tp_no + ' ' + (WHERE_WORD[out.stage] || 'has left the grey godown') + ': ' + lot.lot_no + ' cannot be cancelled.');
  const dn = await first(c.db, 'SELECT dn_no FROM yj_debit_notes WHERE lot_id = ? AND cancelled = 0 LIMIT 1', lot.id);
  if (dn) throw err(409, 'Debit note ' + dn.dn_no + ' is made on ' + lot.lot_no + ': cancel the debit note first.');
  const link = await first(c.db, "SELECT b.bill_no FROM yj_purchase_bill_links k JOIN yj_purchase_bills b ON b.id = k.bill_id WHERE k.ref_type = 'grey_lot' AND k.ref_id = ? AND b.cancelled = 0 LIMIT 1", lot.id);
  if (link) throw err(409, 'Weaver bill ' + link.bill_no + ' is linked to ' + lot.lot_no + ': cancel the bill first.');
  try {
    await batch(c.db, [
      guardGrey(c, lot.id, null),
      upd(c, 'yj_grey_lots', lot.id, { cancelled: 1 }, 'cancelled = 0'),
      stmt(c.db, "UPDATE yj_grey_tps SET stage = 'cancelled', updated_by = ?, updated_at = ? WHERE lot_id = ?", c.u.id, c.now, lot.id),
      unmove(c, 'grey_lot', lot.id),
      noteDel(c, lot.id),
      audit(c, { action: 'cancel', screen: SCREEN, tbl: 'yj_grey_lots', row_id: lot.id, doc_no: lot.lot_no, old: { tp_count: lot.tp_count, total_mtr: lot.total_mtr, rate: lot.rate, weaver_id: lot.weaver_id, challan_no: lot.challan_no }, note: reason })
    ]);
  } catch (e) { if (raced(e)) throw err(409, 'A TP of this lot left the grey godown just now. Open the lot again.'); throw e; }
  return { id: lot.id, lot_no: lot.lot_no, cancelled: 1 };
}

/* ---------- POST grey/:id/bill-remove { reason } ----------
   Takes back the purchase entry of ONE lot (so the lot can be corrected or cancelled): only a bill that covers this lot alone and has
   nothing adjusted against it (no payment, no debit note). The lot goes back to Bill Pending. */
async function billRemove(c) {
  need(c, 'owner', 'accountant');
  const lot = await mustGet(c.db, 'yj_grey_lots', c.p.id, 'Lot');
  if (lot.cancelled) throw err(409, lot.lot_no + ' is cancelled');
  if (!lot.bill_id) throw err(409, lot.lot_no + ' has no posted bill');
  const reason = V.str(c.body, 'reason', { req: true, max: 200, label: 'Reason' });
  const pb = await mustGet(c.db, 'yj_purchase_bills', lot.bill_id, 'Weaver bill');
  await checkLock(c, pb.bill_date);
  const links = await all(c.db, 'SELECT ref_type, ref_id FROM yj_purchase_bill_links WHERE bill_id = ?', pb.id);
  if (links.some(k => k.ref_type !== 'grey_lot' || k.ref_id !== lot.id)) throw err(409, 'Bill ' + pb.bill_no + ' covers more than this lot: cancel it from Purchase > Pending Weaver Bills.');
  const adj = await first(c.db, "SELECT a.src_no FROM yj_allocs a JOIN yj_bills b ON b.id = a.bill_id WHERE b.doc_type = 'weaver_bill' AND b.doc_id = ? LIMIT 1", pb.id);
  if (adj) throw err(409, 'Bill ' + pb.bill_no + ' has a payment or note adjusted against it (' + (adj.src_no || 'entry') + '): remove that first.');
  const dn = await first(c.db, 'SELECT dn_no FROM yj_debit_notes WHERE bill_id = ? AND cancelled = 0 LIMIT 1', pb.id);
  if (dn) throw err(409, 'Debit note ' + dn.dn_no + ' is made on bill ' + pb.bill_no + ': cancel the debit note first.');
  // the bill may have set a rate other than the inward rate: take the inward rate back (and the grey value of the mill challans that carry it)
  const wbl = await first(c.db, 'SELECT inward_rate FROM yj_weaver_bill_lots WHERE bill_id = ? AND lot_id = ?', pb.id, lot.id);
  const back = wbl && wbl.inward_rate != null && wbl.inward_rate !== lot.rate ? wbl.inward_rate : null;
  const rateStmts = back == null ? [] : [
    stmt(c.db, 'UPDATE yj_mill_challan_items SET rate = ?, updated_by = ?, updated_at = ? WHERE lot_id = ? AND tp_id IS NOT NULL', back, c.u.id, c.now, lot.id),
    stmt(c.db, `UPDATE yj_mill_challans SET grey_value = (SELECT COALESCE(SUM((i.mtr * i.rate + 50) / 100), 0) FROM yj_mill_challan_items i WHERE i.challan_id = yj_mill_challans.id), updated_by = ?, updated_at = ?
      WHERE id IN (SELECT DISTINCT challan_id FROM yj_mill_challan_items WHERE lot_id = ?)`, c.u.id, c.now, lot.id)];
  await batch(c.db, [
    upd(c, 'yj_purchase_bills', pb.id, { cancelled: 1 }, 'cancelled = 0'),
    unpost(c, 'purchase_bill', pb.id), cancelBill(c, 'weaver_bill', pb.id), untds(c, 'purchase_bill', pb.id),
    upd(c, 'yj_grey_lots', lot.id, { bill_status: 'pending', bill_id: null, ...(back == null ? {} : { rate: back }) }),
    rateStmts,
    audit(c, { action: 'cancel', screen: SCREEN, tbl: 'yj_purchase_bills', row_id: pb.id, doc_no: pb.bill_no, old: { lot_no: lot.lot_no, taxable: pb.taxable, total: pb.total, tds: pb.tds, net_payable: pb.net_payable }, note: 'Bill removed from ' + lot.lot_no + ': ' + reason })
  ]);
  return { id: lot.id, lot_no: lot.lot_no, bill_status: 'pending' };
}

/* ---------- POST grey/:id/rack { rack_id, tp_ids? } : put the lot (or some of its TPs) on another rack ---------- */
async function rack(c) {
  need(c, 'owner', 'accountant', 'godown');
  const lot = await mustGet(c.db, 'yj_grey_lots', c.p.id, 'Lot');
  if (lot.cancelled) throw err(409, lot.lot_no + ' is cancelled');
  const rack_id = V.id(c.body, 'rack_id', { req: true, label: 'Rack' }), r = await first(c.db, 'SELECT id, godown_id, name, active FROM yj_racks WHERE id = ?', rack_id);
  if (!r) throw err(400, 'Rack is not in the master');
  if (!r.active) throw err(409, 'Rack ' + r.name + ' is switched off. Choose another rack.');
  const ids = V.arr(c.body, 'tp_ids', { max: MAX_TPS }).map(String);
  const tps = await all(c.db, "SELECT id FROM yj_grey_tps WHERE lot_id = ? AND stage = 'grey'", lot.id), mine = new Set(tps.map(t => t.id));
  const pick = ids.length ? ids.filter(i => mine.has(i)) : tps.map(t => t.id);
  if (!pick.length) throw err(409, 'No TP of this lot is in the grey godown');
  await batch(c.db, [
    pick.map(i => upd(c, 'yj_grey_tps', i, { rack_id }, "stage = 'grey'")),
    ids.length ? null : upd(c, 'yj_grey_lots', lot.id, { rack_id, godown_id: r.godown_id }),
    audit(c, { action: 'edit', screen: SCREEN, tbl: 'yj_grey_lots', row_id: lot.id, doc_no: lot.lot_no, note: pick.length + ' TP moved to rack ' + r.name })
  ]);
  return { id: lot.id, moved: pick.length };
}

export const routes = [
  ['GET', 'grey', list],
  ['GET', 'grey/tps', tpList],
  ['GET', 'grey/form', form],
  ['GET', 'grey/:id', view],
  ['POST', 'grey', create],
  ['PUT', 'grey/:id', edit],
  ['POST', 'grey/:id/cancel', cancel],
  ['POST', 'grey/:id/bill-remove', billRemove],
  ['POST', 'grey/:id/rack', rack]
];
