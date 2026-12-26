/* YJ server area: mill-outward
   Screens: Mill Outward Challans.
   API path prefixes owned by this file (under /api/yj/): mill-challans
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   What a challan does:
     fresh      : picked grey TPs   grey -> mill   (yj_grey_tps.stage = 'mill', mill_challan_id = challan)
     reprocess  : picked rolls      rfd | finish -> mill   (yj_rolls.status = 'reprocess')
   Sent Mtr is ALWAYS the sum of the challan's lines (yj_mill_challan_items). Received / balance / shortage come from core.millSummary.
   No ledger entry: goods sent for job work are not a sale or a purchase (the mill bill posts the charges). */
import { err, V, all, first, batch, ins, upd, audit, checkLock, need, calc, withNo, peekNo, move, unmove, millSummary, millCost, newId, allIn, canMoney, stripMoney, company } from '../core.js';

const SCREEN = 'Mill Outward Challans';
const MONEY = ['rate', 'grey_value', 'dn_amount'];
const WRITE = ['owner', 'accountant', 'godown'];
const stmt = (c, sql, ...a) => c.db.prepare(sql).bind(...a);
const uniq = list => [...new Set(list)];

/* ---------- reads ---------- */
// one row for the list: status words, alerts and the e-way flag (the flag is not money: godown users see it too)
function shape(r, s, today) {
  const open = !r.cancelled && r.status !== 'closed';
  return { ...r,
    status_label: r.cancelled ? 'Cancelled' : r.status === 'closed' ? 'Closed' : r.status === 'part' ? 'Part' : 'Open',
    past_expected: open && r.expected_date && r.expected_date < today ? 1 : 0,
    days_over_expected: open && r.expected_date && r.expected_date < today ? calc.daysBetween(r.expected_date, today) : 0,
    alert_300: open && r.days >= s.jobwork_alert_days ? 1 : 0,
    limit_crossed: open && r.days >= s.jobwork_limit_days ? 1 : 0,
    eway_needed: !r.cancelled && r.grey_value > s.eway_limit && !r.eway_no ? 1 : 0,
    billed: r.bill_id ? 1 : 0 };
}
async function cancelledRows(db, where, ...args) {
  const rows = await all(db, `SELECT c.*, p.name AS mill_name, q.name AS quality_name, pr.name AS process_name FROM yj_mill_challans c
    LEFT JOIN yj_parties p ON p.id=c.mill_id LEFT JOIN yj_qualities q ON q.id=c.quality_id LEFT JOIN yj_processes pr ON pr.id=c.process_id
    WHERE c.cancelled=1 AND ${where} ORDER BY c.date DESC, c.challan_no DESC`, ...args);
  return rows.map(r => ({ ...r, received_mtr: 0, balance_mtr: 0, short_mtr: 0, short_bp: 0, allowed_mtr: 0, excess_mtr: 0, dn_amount: 0, over: 0, receipts: 0, days: 0 }));
}
// GET mill-challans?from=&to=  -> challans dated in the period, PLUS every challan still at the mill from before it (pending never hides)
async function list(c) {
  const from = V.date(c.q, 'from'), to = V.date(c.q, 'to');
  // the open challans, the period's challans and the cancelled ones are asked for together (one trip)
  const [s, openAll, inPeriod, canc] = await Promise.all([c.settings(), millSummary(c.db, { open: true }), millSummary(c.db, { from: from || undefined, to: to || undefined }),
    cancelledRows(c.db, 'c.date>=? AND c.date<=?', from || '0000-00-00', to || '9999-99-99')]);
  const seen = new Set(inPeriod.map(r => r.id));
  const carried = from || to ? openAll.filter(r => !seen.has(r.id)).map(r => ({ ...r, carried: 1 })) : [];
  const rows = [...inPeriod, ...carried, ...canc].map(r => shape(r, s, c.today)).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : a.challan_no < b.challan_no ? 1 : -1);
  const op = openAll.map(r => shape(r, s, c.today));
  const kpi = { open: op.length, mill_mtr: op.reduce((a, r) => a + r.balance_mtr, 0), over30: op.filter(r => r.days >= 30).length,
    past_expected: op.filter(r => r.past_expected).length, alert_300: op.filter(r => r.alert_300).length, eway_missing: op.filter(r => r.eway_needed).length,
    alert_days: s.jobwork_alert_days, limit_days: s.jobwork_limit_days };
  return { rows: stripMoney(c, rows, MONEY), kpi };
}
// GET mill-challans/pending?mill_id=  -> what is at the mills now, oldest first (pending-at-mill list with days)
async function pending(c) {
  const mill_id = V.id(c.q, 'mill_id');
  const [s, sums] = await Promise.all([c.settings(), millSummary(c.db, { open: true, mill_id: mill_id || undefined })]);
  const rows = sums.map(r => shape(r, s, c.today)).sort((a, b) => b.days - a.days);
  const mills = {};
  for (const r of rows) { const m = mills[r.mill_id] = mills[r.mill_id] || { mill_id: r.mill_id, mill_name: r.mill_name, challans: 0, sent_mtr: 0, received_mtr: 0, balance_mtr: 0, max_days: 0 };
    m.challans++; m.sent_mtr += r.sent_mtr; m.received_mtr += r.received_mtr; m.balance_mtr += r.balance_mtr; m.max_days = Math.max(m.max_days, r.days); }
  return { rows: stripMoney(c, rows, MONEY), mills: Object.values(mills), total_mtr: rows.reduce((a, r) => a + r.balance_mtr, 0) };
}
/* GET mill-challans/itc04?from=&to=  -> job-work delivery details per challan, as ITC-04 needs them
   (goods sent to the job worker: GSTIN, challan no / date, description, HSN, UQC, quantity, taxable value, nature of job work; and what came back). */
async function itc04(c) {
  need(c, 'owner', 'accountant');
  const from = V.date(c.q, 'from', { req: true }), to = V.date(c.q, 'to', { req: true }), s = await c.settings();
  const sum = await millSummary(c.db, { from, to });
  const extra = await all(c.db, `SELECT c.id, p.gstin AS mill_gstin, p.state AS mill_state, p.state_code AS mill_state_code, q.hsn AS hsn, q.unit AS unit FROM yj_mill_challans c
    LEFT JOIN yj_parties p ON p.id=c.mill_id LEFT JOIN yj_qualities q ON q.id=c.quality_id WHERE c.cancelled=0 AND c.date>=? AND c.date<=?`, from, to);
  const ex = Object.fromEntries(extra.map(x => [x.id, x]));
  const rows = sum.map(r => { const x = ex[r.id] || {}, sh = shape(r, s, c.today);
    return { id: r.id, challan_no: r.challan_no, date: r.date, type: r.type, mill_id: r.mill_id, mill_name: r.mill_name, mill_gstin: x.mill_gstin || '', mill_state: x.mill_state || '', mill_state_code: x.mill_state_code || '',
      description: r.quality_name || '', hsn: x.hsn || '', uqc: x.unit || 'MTR', qty: r.sent_mtr, taxable: r.grey_value, job_work: r.process_name || '',
      received_mtr: r.received_mtr, balance_mtr: r.balance_mtr, short_mtr: r.short_mtr, status: r.status, closed_date: r.closed_date, days: r.days, alert_300: sh.alert_300, limit_crossed: sh.limit_crossed, eway_no: r.eway_no || '' }; });
  // the taxable value is the grey value: not for a user without the money right (YM3)
  if (!canMoney(c.u)) return { rows: stripMoney(c, rows, ['taxable']), total: { qty: rows.reduce((a, r) => a + r.qty, 0), received_mtr: rows.reduce((a, r) => a + r.received_mtr, 0), balance_mtr: rows.reduce((a, r) => a + r.balance_mtr, 0) } };
  return { rows, total: { qty: rows.reduce((a, r) => a + r.qty, 0), taxable: rows.reduce((a, r) => a + r.taxable, 0), received_mtr: rows.reduce((a, r) => a + r.received_mtr, 0), balance_mtr: rows.reduce((a, r) => a + r.balance_mtr, 0) } };
}
// what the New / Edit popup needs: next number, grey TPs free to send, rolls that can go back, mill rates, the e-way limit
async function form(c) {
  const date = V.date(c.q, 'date') || c.today, id = V.id(c.q, 'id'), s = await c.settings(), money = canMoney(c.u);
  const tpSql = `SELECT t.id, t.tp_no, t.mtr, t.lot_id, t.rack_id, l.lot_no, l.date AS lot_date, l.weaver_id, l.quality_id, l.rate, w.name AS weaver_name, q.name AS quality_name, rk.name AS rack_name
    FROM yj_grey_tps t JOIN yj_grey_lots l ON l.id=t.lot_id LEFT JOIN yj_parties w ON w.id=l.weaver_id LEFT JOIN yj_qualities q ON q.id=l.quality_id LEFT JOIN yj_racks rk ON rk.id=COALESCE(t.rack_id, l.rack_id)`;
  const tps = await all(c.db, `${tpSql} WHERE (t.stage='grey' AND l.cancelled=0)${id ? ' OR t.mill_challan_id=?' : ''} ORDER BY l.date, l.lot_no, CAST(t.tp_no AS INTEGER), t.tp_no`, ...(id ? [id] : []));
  const rollSql = `SELECT r.id, r.roll_no, r.mtr, r.status, r.grade, r.quality_id, r.cost_rate AS rate, r.rfd_lot_no, r.mill_challan_id, q.name AS quality_name, rk.name AS rack_name, mc.mill_id AS from_mill_id, mc.challan_no AS from_challan_no
    FROM yj_rolls r LEFT JOIN yj_qualities q ON q.id=r.quality_id LEFT JOIN yj_racks rk ON rk.id=r.rack_id LEFT JOIN yj_mill_challans mc ON mc.id=r.mill_challan_id`;
  const rolls = await all(c.db, `${rollSql} WHERE (r.status IN ('checking','free') AND r.mtr>0)${id ? ' OR r.id IN (SELECT roll_id FROM yj_mill_challan_items WHERE challan_id=? AND roll_id IS NOT NULL)' : ''} ORDER BY r.roll_no LIMIT 2000`, ...(id ? [id] : []));
  const rates = await all(c.db, `SELECT pr.party_id, pr.process_id, pr.rate, pr.basis FROM yj_party_rates pr JOIN yj_parties p ON p.id=pr.party_id WHERE p.is_mill=1`);
  const mills = await all(c.db, 'SELECT id, allowed_shortage_bp FROM yj_parties WHERE is_mill=1');
  return { no: id ? null : await peekNo(c.db, 'mill_challan', date), tps: stripMoney(c, tps, ['rate']), rolls: stripMoney(c, rolls, ['rate']),
    rates: money ? rates : rates.map(r => ({ party_id: r.party_id, process_id: r.process_id, basis: r.basis })), mills,
    eway_limit: s.eway_limit, default_allowed_bp: s.default_allowed_shortage_bp };
}
async function loadItems(db, ch) {
  const tbl = ch.cancelled ? 'yj_mill_challan_void_items' : 'yj_mill_challan_items';
  return all(db, `SELECT i.id, i.tp_id, i.roll_id, i.lot_id, i.mtr, i.rate, t.tp_no, l.lot_no, w.name AS weaver_name, r.roll_no, r.rfd_lot_no
    FROM ${tbl} i LEFT JOIN yj_grey_tps t ON t.id=i.tp_id LEFT JOIN yj_grey_lots l ON l.id=COALESCE(i.lot_id, t.lot_id) LEFT JOIN yj_parties w ON w.id=l.weaver_id LEFT JOIN yj_rolls r ON r.id=i.roll_id
    WHERE i.challan_id=? ORDER BY l.lot_no, CAST(t.tp_no AS INTEGER), t.tp_no, r.roll_no`, ch.id);
}
// what stops a change: { receipts, billed, costs, notes }
async function ties(db, id) {
  const r = await first(db, `SELECT (SELECT COUNT(*) FROM yj_rfd_receipts WHERE challan_id=?1 AND cancelled=0) AS receipts,
      (SELECT COUNT(*) FROM yj_purchase_bill_links k JOIN yj_purchase_bills b ON b.id=k.bill_id WHERE k.ref_type='mill_challan' AND k.ref_id=?1 AND b.cancelled=0) AS bills,
      (SELECT COUNT(*) FROM yj_cost_items WHERE ref_type='mill_challan' AND ref_id=?1) AS costs,
      (SELECT COUNT(*) FROM yj_debit_notes WHERE ref_type='mill_challan' AND ref_id=?1 AND cancelled=0) AS notes`, id);
  return r;
}
async function getRow(c, id) {
  const raw = await first(c.db, 'SELECT * FROM yj_mill_challans WHERE id=? OR challan_no=?', id, id);
  if (!raw) throw err(404, 'Mill challan not found');
  const s = await c.settings();
  const row = raw.cancelled ? (await cancelledRows(c.db, 'c.id=?', raw.id))[0] : (await millSummary(c.db, { id: raw.id }))[0];
  return { raw, row: shape(row, s, c.today) };
}
async function view(c) {
  const { raw, row } = await getRow(c, c.p.id), money = canMoney(c.u);
  const items = await loadItems(c.db, raw), t = await ties(c.db, raw.id);
  const receipts = await all(c.db, 'SELECT id, rfd_lot_no, suffix, date, mill_challan_no, mode, roll_count, received_mtr, checked FROM yj_rfd_receipts WHERE challan_id=? AND cancelled=0 ORDER BY date, suffix', raw.id);
  const m = await first(c.db, 'SELECT id, name, gstin, pan, address, city, pin, state, state_code, phone, contact FROM yj_parties WHERE id=?', raw.mill_id);
  const q = raw.quality_id ? await first(c.db, 'SELECT hsn, unit, width FROM yj_qualities WHERE id=?', raw.quality_id) : null;
  const who = await first(c.db, 'SELECT by_name, note FROM yj_audit WHERE tbl=? AND row_id=? AND action=? ORDER BY at DESC LIMIT 1', 'yj_mill_challans', raw.id, 'cancel');
  const locked = !!(raw.cancelled || t.receipts || t.bills || raw.bill_id || raw.status !== 'open');
  return { eway_limit: (await c.settings()).eway_limit, challan: stripMoney(c, { ...row, hsn: (q && q.hsn) || '', unit: (q && q.unit) || 'MTR', width: (q && q.width) || '', cancel_note: who ? who.note : '', cancelled_by: who ? who.by_name : '' }, MONEY),
    items: stripMoney(c, items, ['rate']), receipts, mill: m || null,
    cost: money && !raw.cancelled ? await millCost(c.db, raw.id) : null,
    process_est: money ? calc.amt(row.sent_mtr, raw.rate) : undefined,
    can: { edit: !raw.cancelled && WRITE.includes(c.u.role) ? 1 : 0, edit_items: locked ? 0 : 1, cancel: !raw.cancelled && !locked && !t.costs && !t.notes && ['owner', 'accountant'].includes(c.u.role) ? 1 : 0 },
    ties: t };
}

/* ---------- writes ---------- */
// header fields that never touch stock (free to change until the challan is cancelled)
function softFields(b) {
  return { vehicle: V.str(b, 'vehicle', { max: 40 }) || null, driver: V.str(b, 'driver', { max: 80 }) || null, eway_no: V.str(b, 'eway_no', { max: 40, label: 'E-way Bill No' }) || null,
    colour_instr: V.str(b, 'colour_instr', { max: 200, label: 'Colour / Design Instruction' }) || null, instructions: V.str(b, 'instructions', { max: 1000, label: 'Process Instructions' }) || null,
    remarks: V.str(b, 'remarks', { max: 500 }) || null };
}
// read + check the whole document. cur = the challan being edited (its own TPs / rolls count as free)
async function prepare(c, b, cur) {
  const date = V.date(b, 'date', { req: true }), type = V.one(b, 'type', ['fresh', 'reprocess'], { def: 'fresh' });
  if (date > calc.addDays(c.today, 1)) throw err(400, 'Date cannot be in the future');
  const mill_id = V.id(b, 'mill_id', { req: true, label: 'Mill' }), process_id = V.id(b, 'process_id', { req: true, label: 'Process Type' });
  const mill = await first(c.db, 'SELECT * FROM yj_parties WHERE id=?', mill_id);
  if (!mill || !mill.is_mill) throw err(400, 'Mill is not in the Party Master as a mill');
  if (!mill.active && !(cur && cur.mill_id === mill_id)) throw err(400, 'This mill is switched off in the Party Master');
  const proc = await first(c.db, 'SELECT * FROM yj_processes WHERE id=?', process_id);
  if (!proc) throw err(400, 'Process Type is not in the masters');
  const expected_date = V.date(b, 'expected_date', { label: 'Expected Return Date' }) || null;
  if (expected_date && expected_date < date) throw err(400, 'Expected Return Date cannot be before the challan date');
  const s = await c.settings(), money = canMoney(c.u);
  const pr = await first(c.db, 'SELECT rate, basis FROM yj_party_rates WHERE party_id=? AND process_id=?', mill_id, process_id);
  const masterRate = pr ? pr.rate : proc.rate || 0, masterBp = mill.allowed_shortage_bp || s.default_allowed_shortage_bp || 0;
  // godown users never send money: their rate comes from the master (or stays as it was on an edit)
  const rate = money && b.rate != null && b.rate !== '' ? V.int(b, 'rate', { max: 100000000, label: 'Process Rate per Mtr' }) : cur && cur.mill_id === mill_id && cur.process_id === process_id ? cur.rate : masterRate;
  const allowed_shortage_bp = b.allowed_shortage_bp != null && b.allowed_shortage_bp !== '' ? V.int(b, 'allowed_shortage_bp', { max: 10000, label: 'Allowed Shortage %' }) : cur ? cur.allowed_shortage_bp : masterBp;
  const rate_basis = V.one(b, 'rate_basis', ['grey', 'finish'], { def: cur ? cur.rate_basis : (pr && pr.basis) || 'grey', label: 'Rate basis' });
  const head = { date, type, mill_id, process_id, expected_date, allowed_shortage_bp, rate, rate_basis, ...softFields(b) };

  const key = type === 'fresh' ? 'tp_ids' : 'roll_ids', label = type === 'fresh' ? 'TP list' : 'Roll list';
  const ids = V.arr(b, key, { req: true, max: 1500, label }).map(x => String(x));
  if (ids.some(x => !/^[A-Za-z0-9_-]{1,60}$/.test(x))) throw err(400, label + ' is not valid');
  if (uniq(ids).length !== ids.length) throw err(400, type === 'fresh' ? 'A TP is picked twice' : 'A roll is picked twice');
  let lines = [], quality_id = null;
  if (type === 'fresh') {
    const tps = await allIn(c.db, 'SELECT t.*, l.lot_no, l.date AS lot_date, l.rate AS lot_rate, l.quality_id AS lot_quality, l.cancelled AS lot_cancelled FROM yj_grey_tps t JOIN yj_grey_lots l ON l.id=t.lot_id WHERE t.id IN (??)', ids);
    const by = Object.fromEntries(tps.map(t => [t.id, t]));
    for (const id of ids) { const t = by[id];
      if (!t) throw err(400, 'A picked TP was not found. Open the popup again.');
      const mine = cur && t.mill_challan_id === cur.id;
      if (t.lot_cancelled) throw err(409, `Lot ${t.lot_no} is cancelled`);
      if (!mine && (t.stage !== 'grey' || t.mill_challan_id)) throw err(409, `TP ${t.tp_no} of ${t.lot_no} is not in grey stock any more (a TP goes on one mill challan only)`);
      if (!(t.mtr > 0)) throw err(400, `TP ${t.tp_no} of ${t.lot_no} has no metres`);
      if (t.lot_date > date) throw err(400, `Lot ${t.lot_no} came in on ${calc.dmy(t.lot_date)}: the challan date cannot be before that`);
      lines.push({ tp_id: t.id, roll_id: null, lot_id: t.lot_id, mtr: t.mtr, rate: t.lot_rate || 0, quality_id: t.lot_quality, from: 'grey', label: `TP ${t.tp_no} of ${t.lot_no}` }); }
  } else {
    const rolls = await allIn(c.db, 'SELECT r.*, mc.mill_id AS from_mill_id FROM yj_rolls r LEFT JOIN yj_mill_challans mc ON mc.id=r.mill_challan_id WHERE r.id IN (??)', ids);
    const by = Object.fromEntries(rolls.map(r => [r.id, r]));
    const mineIds = cur ? new Map((await all(c.db, "SELECT m.item_id, m.from_stage FROM yj_stock_moves m WHERE m.doc_type='mill_challan' AND m.doc_id=? AND m.item_type='roll'", cur.id)).map(m => [m.item_id, m.from_stage])) : new Map();
    for (const id of ids) { const r = by[id];
      if (!r) throw err(400, 'A picked roll was not found. Open the popup again.');
      const mine = mineIds.has(r.id);
      if (!mine && !['checking', 'free'].includes(r.status)) throw err(409, `Roll ${r.roll_no} is not free to send (${r.status})`);
      if (!(r.mtr > 0)) throw err(400, `Roll ${r.roll_no} has no metres`);
      if (r.from_mill_id && r.from_mill_id !== mill_id) throw err(400, `Roll ${r.roll_no} came from another mill: re-process goes back to the same mill`);
      lines.push({ tp_id: null, roll_id: r.id, lot_id: null, mtr: r.mtr, rate: r.cost_rate || 0, quality_id: r.quality_id, from: mine ? mineIds.get(r.id) : r.status === 'checking' ? 'rfd' : 'finish', label: `Roll ${r.roll_no}` }); }
  }
  const qs = uniq(lines.map(l => l.quality_id || ''));
  if (qs.length > 1) throw err(400, 'One challan carries one quality. Make a separate challan for each quality.');
  quality_id = qs[0] || null;
  const want = V.id(b, 'quality_id', { label: 'Quality' });
  if (want && quality_id && want !== quality_id) throw err(400, 'The picked ' + (type === 'fresh' ? 'TPs' : 'rolls') + ' are not of the chosen quality');
  const sent_mtr = lines.reduce((a, l) => a + l.mtr, 0), grey_value = lines.reduce((a, l) => a + calc.amt(l.mtr, l.rate), 0);
  const warnings = [];
  if (grey_value > s.eway_limit && !head.eway_no) warnings.push(`Grey value is above Rs ${calc.fmtRs(s.eway_limit)}: E-way Bill No is needed before print.`);
  return { head: { ...head, quality_id, item_count: lines.length, sent_mtr, grey_value }, lines, warnings };
}
// statements that put the lines on the challan and move the stock
function lineStmts(c, id, no, p) {
  const h = p.head, out = [];
  for (const l of p.lines) {
    out.push(ins(c, 'yj_mill_challan_items', { id: newId('mci'), challan_id: id, tp_id: l.tp_id, roll_id: l.roll_id, lot_id: l.lot_id, mtr: l.mtr, rate: l.rate }));
    if (l.tp_id) out.push(upd(c, 'yj_grey_tps', l.tp_id, { stage: 'mill', mill_challan_id: id }, "stage='grey' AND mill_challan_id IS NULL"));
    else out.push(stmt(c, "DELETE FROM yj_mill_roll_locks WHERE roll_id=? AND NOT EXISTS (SELECT 1 FROM yj_rolls r WHERE r.id=yj_mill_roll_locks.roll_id AND r.status='reprocess')", l.roll_id),
      ins(c, 'yj_mill_roll_locks', { roll_id: l.roll_id, challan_id: id }), upd(c, 'yj_rolls', l.roll_id, { status: 'reprocess' }, "status IN ('checking','free')"));
    out.push(move(c, { date: h.date, item_type: l.tp_id ? 'tp' : 'roll', item_id: l.tp_id || l.roll_id, from: l.from, to: 'mill', mtr: l.mtr, quality_id: h.quality_id, party_id: h.mill_id,
      ref_type: 'mill_challan', ref_id: id, doc_type: 'mill_challan', doc_id: id, doc_no: no }));
  }
  return out;
}
// statements that take the lines off again (edit / cancel): TPs back to grey, rolls back to where they came from, moves removed
async function releaseStmts(c, ch, keepVoid) {
  const back = await all(c.db, "SELECT item_id, from_stage FROM yj_stock_moves WHERE doc_type='mill_challan' AND doc_id=? AND item_type='roll'", ch.id);
  const out = [stmt(c, "UPDATE yj_grey_tps SET stage='grey', mill_challan_id=NULL, updated_by=?, updated_at=? WHERE mill_challan_id=?", c.u.id, c.now, ch.id)];
  for (const m of back) out.push(upd(c, 'yj_rolls', m.item_id, { status: m.from_stage === 'rfd' ? 'checking' : 'free' }, "status='reprocess'"));
  if (keepVoid) out.push(stmt(c, 'INSERT INTO yj_mill_challan_void_items (id, challan_id, tp_id, roll_id, lot_id, mtr, rate, created_by, created_at, updated_by, updated_at) SELECT id, challan_id, tp_id, roll_id, lot_id, mtr, rate, created_by, created_at, ?, ? FROM yj_mill_challan_items WHERE challan_id=?', c.u.id, c.now, ch.id));
  out.push(stmt(c, 'DELETE FROM yj_mill_challan_items WHERE challan_id=?', ch.id), stmt(c, 'DELETE FROM yj_mill_roll_locks WHERE challan_id=?', ch.id), unmove(c, 'mill_challan', ch.id));
  return out;
}
const clash = e => { const m = String(e && e.message);
  return /NOT NULL/i.test(m) ? err(409, 'Mill receive started on this challan just now (or it was cancelled). Open the challan again.')
    : /UNIQUE|constraint/i.test(m) ? err(409, 'One of the picked TPs or rolls was just sent on another challan. Open the popup again.') : e; };
/* A statement that FAILS (NOT NULL) when the challan is no longer plain open: a mill receive came in, or it was closed / cancelled, after we
   read it. Put first in an edit / cancel batch, it rolls the whole save back, so stock can never be released under a receipt. */
const guard = (c, id) => stmt(c, `INSERT INTO yj_mill_roll_locks (roll_id, challan_id) SELECT 'guard', NULL WHERE EXISTS (SELECT 1 FROM yj_rfd_receipts WHERE challan_id=?1 AND cancelled=0)
  OR EXISTS (SELECT 1 FROM yj_mill_challans WHERE id=?1 AND (cancelled=1 OR status<>'open' OR bill_id IS NOT NULL))`, id);
const snap = (h, lines) => ({ ...h, lines: lines.length });

async function create(c) {
  need(c, ...WRITE);
  const p = await prepare(c, c.body, null), h = p.head;
  await checkLock(c, h.date);
  const id = newId('mc');
  let r;
  try {
    r = await withNo(c, 'mill_challan', h.date, async no => [
      ins(c, 'yj_mill_challans', { id, challan_no: no, ...h, status: 'open' }),
      lineStmts(c, id, no, p),
      audit(c, { action: 'add', screen: SCREEN, tbl: 'yj_mill_challans', row_id: id, doc_no: no, new: snap(h, p.lines) })
    ]);
  } catch (e) { throw clash(e); }
  return { id, challan_no: r.no, sent_mtr: h.sent_mtr, item_count: h.item_count, grey_value: canMoney(c.u) ? h.grey_value : undefined, warnings: p.warnings };
}
async function edit(c) {
  need(c, ...WRITE);
  const ch = await first(c.db, 'SELECT * FROM yj_mill_challans WHERE id=?', c.p.id);
  if (!ch) throw err(404, 'Mill challan not found');
  if (ch.cancelled) throw err(409, 'A cancelled challan cannot be changed');
  await checkLock(c, ch.date);
  const b = c.body, t = await ties(c.db, ch.id), locked = !!(t.receipts || t.bills || ch.bill_id || ch.status !== 'open');
  if (locked) {
    // receive has started (or the mill bill is in): the TP list, date, mill, type and process are fixed
    const cur = (await all(c.db, 'SELECT tp_id, roll_id FROM yj_mill_challan_items WHERE challan_id=?', ch.id)).map(i => i.tp_id || i.roll_id).sort();
    const sent = Array.isArray(b.tp_ids) && ch.type === 'fresh' ? b.tp_ids : Array.isArray(b.roll_ids) && ch.type === 'reprocess' ? b.roll_ids : null;
    const why = t.receipts || ch.status !== 'open' ? 'Mill receive has started' : 'The mill bill is entered';
    if (sent && JSON.stringify(sent.map(String).sort()) !== JSON.stringify(cur)) throw err(409, why + ': TPs cannot be added or removed');
    for (const k of ['date', 'mill_id', 'process_id', 'type']) if (b[k] != null && b[k] !== '' && String(b[k]) !== String(ch[k])) throw err(409, why + ': ' + ({ date: 'the date', mill_id: 'the mill', process_id: 'the process', type: 'the type' })[k] + ' cannot be changed');
    const set = softFields(b);
    const expected_date = V.date(b, 'expected_date', { label: 'Expected Return Date' }) || null;
    if (expected_date && expected_date < ch.date) throw err(400, 'Expected Return Date cannot be before the challan date');
    set.expected_date = expected_date;
    const fixed = ch.status === 'closed' || t.bills || ch.bill_id;
    if (b.allowed_shortage_bp != null && b.allowed_shortage_bp !== '') { const v = V.int(b, 'allowed_shortage_bp', { max: 10000, label: 'Allowed Shortage %' });
      if (v !== ch.allowed_shortage_bp) { if (fixed) throw err(409, 'The challan is closed or billed: Allowed Shortage % cannot be changed'); need(c, 'owner', 'accountant'); set.allowed_shortage_bp = v; } }
    if (canMoney(c.u) && b.rate != null && b.rate !== '') { const v = V.int(b, 'rate', { max: 100000000, label: 'Process Rate per Mtr' });
      if (v !== ch.rate) { if (fixed) throw err(409, 'The challan is closed or billed: the process rate cannot be changed'); set.rate = v; } }
    await batch(c.db, [upd(c, 'yj_mill_challans', ch.id, set, 'cancelled=0'),
      audit(c, { action: 'edit', screen: SCREEN, tbl: 'yj_mill_challans', row_id: ch.id, doc_no: ch.challan_no, old: Object.fromEntries(Object.keys(set).map(k => [k, ch[k]])), new: set, note: 'header only' })]);
    return { id: ch.id, challan_no: ch.challan_no, locked: 1, warnings: ch.grey_value > (await c.settings()).eway_limit && !set.eway_no ? ['E-way Bill No is still missing.'] : [] };
  }
  const p = await prepare(c, { ...b, type: b.type || ch.type }, ch), h = p.head;
  if (h.date !== ch.date) await checkLock(c, h.date);
  const rel = await releaseStmts(c, ch, false);
  try {
    await batch(c.db, [
      guard(c, ch.id),
      upd(c, 'yj_mill_challans', ch.id, h, 'cancelled=0'),
      rel, lineStmts(c, ch.id, ch.challan_no, p),
      audit(c, { action: 'edit', screen: SCREEN, tbl: 'yj_mill_challans', row_id: ch.id, doc_no: ch.challan_no, old: snap({ date: ch.date, mill_id: ch.mill_id, process_id: ch.process_id, sent_mtr: ch.sent_mtr, grey_value: ch.grey_value, rate: ch.rate, allowed_shortage_bp: ch.allowed_shortage_bp, eway_no: ch.eway_no, expected_date: ch.expected_date }, { length: ch.item_count }), new: snap(h, p.lines) })
    ]);
  } catch (e) { throw clash(e); }
  return { id: ch.id, challan_no: ch.challan_no, sent_mtr: h.sent_mtr, item_count: h.item_count, warnings: p.warnings };
}
// POST mill-challans/:id/eway { eway_no } : type the e-way bill number later (no portal call)
async function setEway(c) {
  need(c, ...WRITE);
  const ch = await first(c.db, 'SELECT * FROM yj_mill_challans WHERE id=?', c.p.id);
  if (!ch) throw err(404, 'Mill challan not found');
  if (ch.cancelled) throw err(409, 'A cancelled challan cannot be changed');
  const eway_no = V.str(c.body, 'eway_no', { max: 40, label: 'E-way Bill No' }) || null;
  if (eway_no && !/^[A-Za-z0-9\-\/ ]{4,40}$/.test(eway_no)) throw err(400, 'E-way Bill No has letters, numbers and dashes only');
  await batch(c.db, [upd(c, 'yj_mill_challans', ch.id, { eway_no }, 'cancelled=0'),
    audit(c, { action: 'edit', screen: SCREEN, tbl: 'yj_mill_challans', row_id: ch.id, doc_no: ch.challan_no, old: { eway_no: ch.eway_no }, new: { eway_no }, note: 'E-way Bill No' })]);
  return { id: ch.id, eway_no };
}
async function cancel(c) {
  need(c, 'owner', 'accountant');
  const ch = await first(c.db, 'SELECT * FROM yj_mill_challans WHERE id=?', c.p.id);
  if (!ch) throw err(404, 'Mill challan not found');
  if (ch.cancelled) throw err(409, 'This challan is already cancelled');
  const reason = V.str(c.body, 'reason', { req: true, max: 300, label: 'Reason' });
  await checkLock(c, ch.date);
  const t = await ties(c.db, ch.id);
  if (t.receipts || ch.status !== 'open') throw err(409, 'Mill receive has started on this challan: it cannot be cancelled. Cancel the mill receive first.');
  if (t.bills || ch.bill_id) throw err(409, 'A mill bill is entered against this challan: cancel the bill first.');
  if (t.notes) throw err(409, 'A debit note is raised against this challan: cancel the debit note first.');
  if (t.costs) throw err(409, 'Charges are booked on this challan: remove them first.');
  const rel = await releaseStmts(c, ch, true);
  try {
    await batch(c.db, [
      guard(c, ch.id),
      upd(c, 'yj_mill_challans', ch.id, { cancelled: 1 }, 'cancelled=0'),
      rel,
      audit(c, { action: 'cancel', screen: SCREEN, tbl: 'yj_mill_challans', row_id: ch.id, doc_no: ch.challan_no, old: { sent_mtr: ch.sent_mtr, item_count: ch.item_count, mill_id: ch.mill_id, date: ch.date }, note: reason })
    ]);
  } catch (e) { throw clash(e); }
  return { id: ch.id, challan_no: ch.challan_no, cancelled: 1 };
}

// Each route: [METHOD, 'path/:param', handler, { roles: [...] }?]. A handler gets c (see CONTRACT.md) and returns a plain object.
export const routes = [
  ['GET', 'mill-challans', list],
  ['GET', 'mill-challans/form', form],
  ['GET', 'mill-challans/pending', pending],
  ['GET', 'mill-challans/itc04', itc04],
  ['GET', 'mill-challans/:id', view],
  ['POST', 'mill-challans', create],
  ['PUT', 'mill-challans/:id', edit],
  ['POST', 'mill-challans/:id/eway', setEway],
  ['POST', 'mill-challans/:id/cancel', cancel]
];
