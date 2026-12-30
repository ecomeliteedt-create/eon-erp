/* YJ server area: inventory
   Screens: Raw Material, Finish Stock, Sample / Approval, Physical Stock Check.
   API path prefixes owned by this file (under /api/yj/): rm, finish, samples, stock-checks
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file. */
import { err, V, all, first, batch, ins, insMany, upd, audit, checkLock, need, calc, newId, mustGet, withNo, move, unmove, post, bill, gstFor, party, LED, allIn, stripMoney } from '../core.js';

const IN_FINISH = ['free', 'booked', 'job', 'sample'];         // roll statuses that are in our finish stock
const IN_GODOWN = ['free', 'booked'];                          // roll statuses that sit in a godown rack
const STATUS_LABEL = { free: 'Free', booked: 'Booked', job: 'At Job', sample: 'Sample', sold: 'Sold', checking: 'Checking', reprocess: 'Re-process', gone: 'Written off' };
const GRADE_LABEL = { fresh: 'Fresh', second: 'Second', damage: 'Damage', cut: 'Cut' };
const STATE_LABEL = { ok: 'Counted OK', short: 'Short', excess: 'Excess', missing: 'Not found', moved: 'In finish stock, not in book', extra: 'Extra, not in books' };
const SAMPLE_LABEL = { out: 'Out', returned: 'Returned', sold: 'Sold', part: 'Part' };
const RM_TYPE_LABEL = { in: 'Inward', out: 'Issue', adjust: 'Adjustment' };
const money = (c) => c.u.role !== 'godown';                    // godown users never get rates, values or amounts
const monthStart = today => today.slice(0, 8) + '01';
const daysOld = (from, today) => (from ? calc.daysBetween(from, today) : 0);

/* ---------- roll helpers ---------- */
const ROLL_SQL = `SELECT r.id, r.roll_no, r.barcode, r.src_type, r.quality_id, r.colour_id, r.colour_text, r.design_id, r.grade, r.mtr, r.received_mtr,
  r.cost_rate, r.godown_id, r.rack_id, r.status, r.booked_party_id, r.booked_order_id, r.job_challan_id, r.sample_id, r.sale_challan_id, r.finish_date,
  r.receipt_id, r.mill_challan_id, r.rfd_lot_no AS roll_lot,
  q.name AS quality_name, cl.name AS colour_name, d.design_no AS design_no, g.name AS godown_name, k.name AS rack_name,
  rc.rfd_lot_no AS receipt_lot, p.name AS booked_party_name
  FROM yj_rolls r
  LEFT JOIN yj_qualities q ON q.id = r.quality_id
  LEFT JOIN yj_colours cl ON cl.id = r.colour_id
  LEFT JOIN yj_designs d ON d.id = r.design_id
  LEFT JOIN yj_godowns g ON g.id = r.godown_id
  LEFT JOIN yj_racks k ON k.id = r.rack_id
  LEFT JOIN yj_rfd_receipts rc ON rc.id = r.receipt_id
  LEFT JOIN yj_parties p ON p.id = r.booked_party_id`;

const shapeRoll = (r, today) => ({
  id: r.id, roll_no: r.roll_no, barcode: r.barcode || r.roll_no,
  quality_id: r.quality_id, quality_name: r.quality_name || '', colour_id: r.colour_id, colour: r.colour_name || r.colour_text || '',
  design_no: r.design_no || '', grade: r.grade || '', grade_label: GRADE_LABEL[r.grade] || r.grade || '',
  mtr: r.mtr, cost_rate: r.cost_rate, value: calc.amt(r.mtr, r.cost_rate),
  godown_id: r.godown_id, godown_name: r.godown_name || '', rack_id: r.rack_id, rack_name: r.rack_name || '',
  status: r.status, status_label: STATUS_LABEL[r.status] || r.status,
  finish_date: r.finish_date, age: daysOld(r.finish_date, today),
  lot: r.receipt_lot || r.roll_lot || '', booked_party_name: r.booked_party_name || '', booked_order_id: r.booked_order_id || null,
  job_challan_id: r.job_challan_id || null, sample_id: r.sample_id || null
});

async function rollsOf(db, ids) {
  const list = [...new Set(ids)];
  const rows = await allIn(db, 'SELECT * FROM yj_rolls WHERE id IN (??)', list);
  if (rows.length !== list.length) throw err(404, 'One of the rolls was not found');
  return list.map(id => rows.find(r => r.id === id));
}

// roll ids from the body: a list of 1 to 300 ids (the roll ids the screen holds)
function idList(b, key, label) {
  const arr = V.arr(b, key, { req: true, max: 300, label });
  const ids = arr.map(x => String(x == null ? '' : x).trim()).filter(Boolean);
  if (!ids.length) throw err(400, label + ' is needed: tick at least one roll');
  if (ids.some(id => !/^[A-Za-z0-9_-]{1,60}$/.test(id))) throw err(400, 'A roll id is not valid');
  return [...new Set(ids)];
}

function needStatus(r, ok, what) {
  if (!ok.includes(r.status)) throw err(409, `Roll ${r.roll_no} is ${STATUS_LABEL[r.status] || r.status}: ${what}`);
}

/* roll history: every document the roll went through, oldest first (weaver -> mill -> checking -> job -> sample -> sale) */
async function rollHistory(db, r, withRates = true) {
  const h = [];
  const rt = (x) => withRates ? x : '';   // a godown user never sees a rate or a value
  if (r.mill_challan_id) {
    const lots = await all(db, `SELECT DISTINCT g.lot_no, g.date, g.rate, g.challan_no, w.name AS party FROM yj_mill_challan_items mi
      JOIN yj_grey_lots g ON g.id = mi.lot_id LEFT JOIN yj_parties w ON w.id = g.weaver_id WHERE mi.challan_id = ?`, r.mill_challan_id);
    for (const l of lots) h.push({ date: l.date, stage: 'Weaver', doc_no: l.lot_no, party: l.party || '', detail: `Grey inward, weaver challan ${l.challan_no || '—'}${rt(`, grey rate Rs ${calc.fmtRs(l.rate)} per mtr`)}` });
    const mc = await first(db, 'SELECT mc.challan_no, mc.date, mc.rate, p.name AS mill FROM yj_mill_challans mc LEFT JOIN yj_parties p ON p.id = mc.mill_id WHERE mc.id = ?', r.mill_challan_id);
    if (mc) h.push({ date: mc.date, stage: 'Mill', doc_no: mc.challan_no, party: mc.mill || '', detail: 'Sent to mill' + rt(`, mill rate Rs ${calc.fmtRs(mc.rate)} per mtr`) });
  }
  if (r.receipt_id) {
    const rc = await first(db, 'SELECT rc.rfd_lot_no, rc.date, rc.suffix, p.name AS mill FROM yj_rfd_receipts rc LEFT JOIN yj_mill_challans mc ON mc.id = rc.challan_id LEFT JOIN yj_parties p ON p.id = mc.mill_id WHERE rc.id = ?', r.receipt_id);
    if (rc) h.push({ date: rc.date, stage: 'Mill receive', doc_no: rc.rfd_lot_no, party: rc.mill || '', detail: 'Received from mill as RFD lot' });
  }
  const ck = await all(db, `SELECT c.check_no, c.date, c.checker, cl.grade, cl.checked_mtr, cl.defect FROM yj_checking_lines cl
    JOIN yj_checkings c ON c.id = cl.checking_id WHERE cl.roll_id = ? AND c.cancelled = 0`, r.id);
  for (const x of ck) h.push({ date: x.date, stage: 'Checking', doc_no: x.check_no, party: x.checker || '', detail: `Checked ${calc.fmtMtr(x.checked_mtr)} mtr, grade ${GRADE_LABEL[x.grade] || x.grade || '—'}${x.defect ? ' (defect: ' + x.defect + ')' : ''}` });
  const jo = await all(db, `SELECT jc.challan_no, jc.date, p.name AS jobber FROM yj_job_challan_items ji JOIN yj_job_challans jc ON jc.id = ji.challan_id
    LEFT JOIN yj_parties p ON p.id = jc.jobber_id WHERE ji.roll_id = ? AND jc.cancelled = 0`, r.id);
  for (const x of jo) h.push({ date: x.date, stage: 'Job Out', doc_no: x.challan_no, party: x.jobber || '', detail: 'Sent to jobber' });
  const jr = await all(db, `SELECT jr.receipt_no, jr.date, p.name AS jobber FROM yj_job_receipt_items ri JOIN yj_job_receipts jr ON jr.id = ri.receipt_id
    JOIN yj_job_challans jc ON jc.id = jr.challan_id LEFT JOIN yj_parties p ON p.id = jc.jobber_id WHERE ri.roll_id = ? AND jr.cancelled = 0`, r.id);
  for (const x of jr) h.push({ date: x.date, stage: 'Job Receive', doc_no: x.receipt_no, party: x.jobber || '', detail: 'Back from jobber, re-checked' });
  const sm = await all(db, `SELECT s.sample_no, s.date, si.status, si.closed_date, p.name AS customer FROM yj_sample_items si JOIN yj_samples s ON s.id = si.sample_id
    LEFT JOIN yj_parties p ON p.id = s.customer_id WHERE si.roll_id = ? AND s.cancelled = 0`, r.id);
  for (const x of sm) {
    h.push({ date: x.date, stage: 'Sample', doc_no: x.sample_no, party: x.customer || '', detail: 'Given on approval' });
    if (x.status === 'returned') h.push({ date: x.closed_date, stage: 'Sample back', doc_no: x.sample_no, party: x.customer || '', detail: 'Returned to finish stock' });
  }
  const sc = await all(db, `SELECT sc.challan_no, sc.date, p.name AS customer FROM yj_sale_challan_items si JOIN yj_sale_challans sc ON sc.id = si.challan_id
    LEFT JOIN yj_parties p ON p.id = sc.customer_id WHERE si.roll_id = ? AND sc.cancelled = 0`, r.id);
  for (const x of sc) h.push({ date: x.date, stage: 'Sale Challan', doc_no: x.challan_no, party: x.customer || '', detail: 'Sold on sale challan' });
  const tr = await all(db, `SELECT t.date, t.note, fg.name AS fg, fk.name AS fk, tg.name AS tg, tk.name AS tk FROM yj_roll_transfers t
    LEFT JOIN yj_godowns fg ON fg.id = t.from_godown_id LEFT JOIN yj_racks fk ON fk.id = t.from_rack_id
    LEFT JOIN yj_godowns tg ON tg.id = t.to_godown_id LEFT JOIN yj_racks tk ON tk.id = t.to_rack_id WHERE t.roll_id = ?`, r.id);
  for (const x of tr) h.push({ date: x.date, stage: 'Transfer', doc_no: '', party: '', detail: `${x.fg || '—'} / ${x.fk || '—'} to ${x.tg || '—'} / ${x.tk || '—'}${x.note ? ' · ' + x.note : ''}` });
  if (r.status === 'booked') h.push({ date: null, stage: 'Booked', doc_no: r.booked_order_id || '', party: r.booked_party_name || '', detail: 'Booked on a sales order: only this customer\'s challan can take it' });
  return h.sort((a, b) => (a.date || '9999') < (b.date || '9999') ? -1 : (a.date || '9999') > (b.date || '9999') ? 1 : 0);
}

/* ---------- finish stock: rolls ---------- */
async function finishList(c) {
  const rows = await all(c.db, ROLL_SQL + ` WHERE r.status IN (${IN_FINISH.map(() => '?').join(',')}) ORDER BY r.roll_no`, ...IN_FINISH);
  return { rows: stripMoney(c, rows.map(r => shapeRoll(r, c.today)), ['cost_rate', 'value']), today: c.today };
}
async function finishView(c) {
  const r = await first(c.db, ROLL_SQL + ' WHERE r.id = ?', c.p.id);
  if (!r) throw err(404, 'Roll not found');
  const roll = stripMoney(c, shapeRoll(r, c.today), ['cost_rate', 'value']);
  return { roll, history: await rollHistory(c.db, r, money(c)), today: c.today };
}

// Transfer roll(s) to another godown / rack. No stage change: only the location moves (logged in yj_roll_transfers).
async function finishTransfer(c) {
  need(c, 'owner', 'accountant', 'godown');
  const b = c.body, ids = idList(b, 'roll_ids', 'Roll(s)');
  const toGd = V.id(b, 'to_godown_id', { req: true, label: 'To godown' }), toRk = V.id(b, 'to_rack_id', { req: true, label: 'To rack' });
  const date = V.date(b, 'date', { def: c.today }), note = V.str(b, 'note', { max: 200 });
  await checkLock(c, date);
  const rack = await first(c.db, 'SELECT * FROM yj_racks WHERE id = ?', toRk);
  if (!rack || rack.godown_id !== toGd) throw err(400, 'That rack is not in the chosen godown');
  if (!rack.active) throw err(409, 'Rack ' + rack.name + ' is switched off. Choose another rack.');
  const gd = await first(c.db, 'SELECT name, active FROM yj_godowns WHERE id = ?', toGd);
  if (gd && !gd.active) throw err(409, 'Godown ' + gd.name + ' is switched off. Choose another godown.');
  const rolls = await rollsOf(c.db, ids);
  const stmts = [];
  for (const r of rolls) {
    needStatus(r, IN_GODOWN, 'only Free or Booked rolls can be transferred');
    if (r.godown_id === toGd && r.rack_id === toRk) throw err(400, `Roll ${r.roll_no} is already in that rack`);
    // EON-F15-001: while a physical stock check of either godown is open, the book is frozen: a roll moved now would be posted as missing
    const openCk = await first(c.db, "SELECT check_no FROM yj_stock_checks WHERE status = 'open' AND godown_id IN (?, ?) LIMIT 1", r.godown_id, toGd);
    if (openCk) throw err(409, `Roll ${r.roll_no} cannot be moved: stock check ${openCk.check_no} is open for this godown. Finish or cancel that check first.`);
    if (r.finish_date && date < r.finish_date) throw err(400, `Roll ${r.roll_no} came into finish stock on ${r.finish_date}: the transfer cannot be dated before that`);
    // HUNT-YJM-02: the guard row refuses the whole save when the roll is no longer Free or Booked (checked inside the batch, not after it)
    stmts.push(c.db.prepare("INSERT INTO yj_job_guard (ok) SELECT NULL WHERE NOT EXISTS (SELECT 1 FROM yj_rolls WHERE id = ? AND status IN ('free','booked'))").bind(r.id));
    stmts.push(upd(c, 'yj_rolls', r.id, { godown_id: toGd, rack_id: toRk }, `status IN ('free','booked')`));
    stmts.push(ins(c, 'yj_roll_transfers', { id: newId('rt'), date, roll_id: r.id, from_godown_id: r.godown_id, from_rack_id: r.rack_id, to_godown_id: toGd, to_rack_id: toRk, note: note || null }));
    stmts.push(audit(c, { action: 'edit', screen: 'Finish Stock', tbl: 'yj_rolls', row_id: r.id, doc_no: r.roll_no, old: { godown_id: r.godown_id, rack_id: r.rack_id }, new: { godown_id: toGd, rack_id: toRk }, note: 'Transfer' }));
  }
  try { await batch(c.db, stmts); }
  catch (e) { if (!/yj_job_guard/.test(String((e && e.message) || e))) throw e; throw err(409, 'A roll changed while saving. Look at the rolls again and retry'); }
  return { ok: true, count: rolls.length };
}

// Change grade (owner and accountant only; not while at the jobber)
async function finishGrade(c) {
  need(c, 'owner', 'accountant');
  const b = c.body, ids = idList(b, 'roll_ids', 'Roll(s)'), grade = V.one(b, 'grade', ['fresh', 'second', 'damage'], { req: true, label: 'Grade' });
  const rolls = await rollsOf(c.db, ids), stmts = [];
  for (const r of rolls) {
    needStatus(r, ['free', 'booked', 'sample'], 'its grade cannot be changed while it is at the jobber');
    const cost_rate = calc.rollCostFor(grade, r.cost_rate); // F15-008: a piece changed to damage is valued 0, the same rule as a cut damage piece
    stmts.push(upd(c, 'yj_rolls', r.id, { grade, cost_rate }, `status <> 'job'`));
    stmts.push(audit(c, { action: 'edit', screen: 'Finish Stock', tbl: 'yj_rolls', row_id: r.id, doc_no: r.roll_no, old: { grade: r.grade }, new: { grade }, note: 'Change grade' }));
  }
  await batch(c.db, stmts);
  return { ok: true, count: rolls.length };
}

/* ---------- sample / approval ---------- */
function sampleStatus(items) {
  const out = items.filter(i => i.status === 'out').length, sold = items.filter(i => i.status === 'sold').length, back = items.filter(i => i.status === 'returned').length;
  if (!out) return sold && back ? 'part' : sold ? 'sold' : 'returned';
  return sold || back ? 'part' : 'out';
}

async function samplesList(c) {
  const [head, items] = await Promise.all([all(c.db, `SELECT s.*, p.name AS customer_name, b.name AS broker_name FROM yj_samples s
    LEFT JOIN yj_parties p ON p.id = s.customer_id LEFT JOIN yj_parties b ON b.id = s.broker_id WHERE s.cancelled = 0 ORDER BY s.date DESC, s.sample_no DESC`),
    all(c.db, `SELECT si.sample_id, si.status, si.mtr, si.closed_date FROM yj_sample_items si JOIN yj_samples s ON s.id = si.sample_id WHERE s.cancelled = 0`)]);
  const by = new Map();
  for (const it of items) { const a = by.get(it.sample_id) || []; a.push(it); by.set(it.sample_id, a); }
  const rows = head.map(s => {
    const its = by.get(s.id) || [], outs = its.filter(i => i.status === 'out');
    return { id: s.id, sample_no: s.sample_no, date: s.date, customer_id: s.customer_id, customer_name: s.customer_name || '', broker_name: s.broker_name || '',
      expected_date: s.expected_date || null, remarks: s.remarks || '', roll_count: its.length, mtr: its.reduce((a, i) => a + i.mtr, 0),
      out_rolls: outs.length, out_mtr: outs.reduce((a, i) => a + i.mtr, 0), status: s.status, status_label: SAMPLE_LABEL[s.status] || s.status,
      days: daysOld(s.date, c.today), overdue: !!outs.length && !!s.expected_date && s.expected_date < c.today };
  });
  const m0 = monthStart(c.today), outItems = items.filter(i => i.status === 'out');
  const kpi = {
    out_rolls: outItems.length, out_mtr: outItems.reduce((a, i) => a + i.mtr, 0),
    over15: rows.filter(r => r.out_rolls && r.days > 15).reduce((a, r) => a + r.out_rolls, 0),
    sold_month: items.filter(i => i.status === 'sold' && (i.closed_date || '') >= m0).length,
    returned: items.filter(i => i.status === 'returned').length
  };
  return { rows, kpi };
}

async function sampleView(c) {
  const s = await first(c.db, `SELECT s.*, p.name AS customer_name, b.name AS broker_name FROM yj_samples s
    LEFT JOIN yj_parties p ON p.id = s.customer_id LEFT JOIN yj_parties b ON b.id = s.broker_id WHERE s.id = ?`, c.p.id);
  if (!s) throw err(404, 'Sample not found');
  const items = await all(c.db, `SELECT si.id, si.roll_id, si.mtr, si.status, si.closed_date, si.sale_challan_id, r.roll_no, r.barcode, r.status AS roll_status,
    q.name AS quality_name, cl.name AS colour_name, d.design_no, r.grade
    FROM yj_sample_items si LEFT JOIN yj_rolls r ON r.id = si.roll_id LEFT JOIN yj_qualities q ON q.id = r.quality_id
    LEFT JOIN yj_colours cl ON cl.id = r.colour_id LEFT JOIN yj_designs d ON d.id = r.design_id WHERE si.sample_id = ? ORDER BY r.roll_no`, s.id);
  return { sample: { id: s.id, sample_no: s.sample_no, date: s.date, customer_id: s.customer_id, customer_name: s.customer_name || '', broker_id: s.broker_id, broker_name: s.broker_name || '',
    expected_date: s.expected_date || null, remarks: s.remarks || '', status: s.status, status_label: SAMPLE_LABEL[s.status] || s.status, cancelled: s.cancelled, days: daysOld(s.date, c.today) },
    items: items.map(i => ({ id: i.id, roll_id: i.roll_id, roll_no: i.roll_no || '', barcode: i.barcode || i.roll_no || '', quality_name: i.quality_name || '', colour: i.colour_name || '', design_no: i.design_no || '',
      grade_label: GRADE_LABEL[i.grade] || i.grade || '', mtr: i.mtr, status: i.status, status_label: SAMPLE_LABEL[i.status] || i.status, closed_date: i.closed_date || null, sale_challan_id: i.sale_challan_id || null })) };
}

// Give sample: rolls leave finish stock (status Sample); the value stays in stock, not in Free.
async function sampleNew(c) {
  need(c, 'owner', 'accountant', 'godown', 'sales');
  const b = c.body, date = V.date(b, 'date', { def: c.today }), customer_id = V.id(b, 'customer_id', { req: true, label: 'Customer' });
  const cust = await party(c.db, customer_id);
  if (!cust || !cust.is_customer) throw err(400, 'Choose a party with the customer role');
  if (!cust.active) throw err(400, cust.name + ' is switched off in Party Master');
  const broker_id = V.id(b, 'broker_id', { label: 'Broker' }), expected = V.date(b, 'expected_date', { label: 'Expected return date' }), remarks = V.str(b, 'remarks', { max: 300 });
  if (broker_id) { const br = await party(c.db, broker_id); if (!br || !br.is_broker) throw err(400, 'Broker must be a party with the Broker role'); if (!br.active) throw err(400, br.name + ' is switched off in Party Master'); }
  if (expected && expected < date) throw err(400, 'Expected return date is before the sample date');
  const ids = idList(b, 'roll_ids', 'Roll(s)');
  await checkLock(c, date);
  const rolls = await rollsOf(c.db, ids);
  for (const r of rolls) { needStatus(r, ['free'], 'only Free rolls can go on sample'); if (!(r.mtr > 0)) throw err(409, `Roll ${r.roll_no} has no metres`); }
  const mtr = rolls.reduce((a, r) => a + r.mtr, 0), value = rolls.reduce((a, r) => a + calc.amt(r.mtr, r.cost_rate), 0);
  const sid = newId('smp'), limit = (await c.settings()).eway_limit;
  const res = await withNo(c, 'sample', date, async no => {
    const st = [ins(c, 'yj_samples', { id: sid, sample_no: no, date, customer_id, broker_id, expected_date: expected || null, remarks: remarks || null, roll_count: rolls.length, mtr, status: 'out', cancelled: 0 })];
    for (const r of rolls) {
      st.push(ins(c, 'yj_sample_items', { id: newId('si'), sample_id: sid, roll_id: r.id, mtr: r.mtr, status: 'out' }));
      st.push(upd(c, 'yj_rolls', r.id, { status: 'sample', sample_id: sid }, `status = 'free'`));
      st.push(move(c, { date, item_type: 'roll', item_id: r.id, from: 'finish', to: 'sample', mtr: r.mtr, quality_id: r.quality_id, party_id: customer_id, ref_type: 'sample', ref_id: sid, doc_type: 'sample', doc_id: sid, doc_no: no }));
    }
    st.push(audit(c, { action: 'add', screen: 'Sample / Approval', tbl: 'yj_samples', row_id: sid, doc_no: no, new: { rolls: rolls.length, mtr } }));
    return st;
  });
  const warnings = value > limit ? ['Value is above the e-way bill limit: make an e-way bill for this sample if it moves by road'] : [];
  return { id: sid, sample_no: res.no, warnings };
}

// Return rolls from sample back to finish stock (Free again)
async function sampleReturn(c) {
  need(c, 'owner', 'accountant', 'godown', 'sales');
  const s = await mustGet(c.db, 'yj_samples', c.p.id, 'Sample');
  if (s.cancelled) throw err(409, 'This sample is cancelled');
  const b = c.body, date = V.date(b, 'date', { def: c.today }), ids = idList(b, 'roll_ids', 'Roll(s)');
  if (date < s.date) throw err(400, 'The return date is before the date the sample went out');
  await checkLock(c, date);
  const items = await all(c.db, 'SELECT * FROM yj_sample_items WHERE sample_id = ?', s.id);
  const stmts = [];
  for (const rid of ids) {
    const it = items.find(i => i.roll_id === rid);
    if (!it || it.status !== 'out') throw err(409, 'This roll is not out on this sample');
    const r = (await rollsOf(c.db, [rid]))[0];
    needStatus(r, ['sample'], 'it is not on sample any more');
    stmts.push(upd(c, 'yj_sample_items', it.id, { status: 'returned', closed_date: date }, `status = 'out'`));
    stmts.push(upd(c, 'yj_rolls', rid, { status: 'free', sample_id: null }, `status = 'sample'`));
    stmts.push(move(c, { date, item_type: 'roll', item_id: rid, from: 'sample', to: 'finish', mtr: it.mtr, quality_id: r.quality_id, party_id: s.customer_id, ref_type: 'sample', ref_id: s.id, doc_type: 'sample', doc_id: s.id, doc_no: s.sample_no }));
    items.forEach(x => { if (x.id === it.id) x.status = 'returned'; });
  }
  const status = sampleStatus(items);
  stmts.push(upd(c, 'yj_samples', s.id, { status }));
  stmts.push(audit(c, { action: 'edit', screen: 'Sample / Approval', tbl: 'yj_samples', row_id: s.id, doc_no: s.sample_no, note: 'Return ' + ids.length + ' roll(s)' }));
  await batch(c.db, stmts);
  return { ok: true, status };
}

// Cancel a sample that nothing has come back from or been sold from (the document stays, with the flag)
async function sampleCancel(c) {
  need(c, 'owner', 'accountant');
  const s = await mustGet(c.db, 'yj_samples', c.p.id, 'Sample');
  if (s.cancelled) throw err(409, 'This sample is already cancelled');
  await checkLock(c, s.date);
  const items = await all(c.db, 'SELECT * FROM yj_sample_items WHERE sample_id = ?', s.id);
  if (items.some(i => i.status !== 'out')) throw err(409, 'Some rolls are already back or sold: return them first, then cancel');
  const stmts = [unmove(c, 'sample', s.id)];
  for (const i of items) stmts.push(upd(c, 'yj_rolls', i.roll_id, { status: 'free', sample_id: null }, `status = 'sample'`));
  stmts.push(upd(c, 'yj_samples', s.id, { cancelled: 1 }));
  stmts.push(audit(c, { action: 'cancel', screen: 'Sample / Approval', tbl: 'yj_samples', row_id: s.id, doc_no: s.sample_no, old: { cancelled: 0 }, new: { cancelled: 1 } }));
  await batch(c.db, stmts);
  return { ok: true };
}

/* ---------- physical stock check (finish stock, one godown) ---------- */
const CHECK_ITEM_SQL = `SELECT i.*, r.status AS roll_status, r.godown_id AS roll_godown_id, r.rack_id AS roll_rack_id, r.mtr AS roll_mtr, r.cost_rate, r.quality_id AS roll_quality_id,
  q.name AS quality_name, cl.name AS colour_name, d.design_no AS design_no, k.name AS book_rack_name, fk.name AS found_rack_name, rk.name AS roll_rack_name
  FROM yj_stock_check_items i
  LEFT JOIN yj_rolls r ON r.id = i.item_id
  LEFT JOIN yj_qualities q ON q.id = i.quality_id
  LEFT JOIN yj_colours cl ON cl.id = i.colour_id
  LEFT JOIN yj_designs d ON d.id = r.design_id
  LEFT JOIN yj_racks k ON k.id = i.book_rack_id
  LEFT JOIN yj_racks fk ON fk.id = i.found_rack_id
  LEFT JOIN yj_racks rk ON rk.id = r.rack_id`;

// one item's state and metre difference. book_mtr > 0 = it was in the godown book at the start.
function itemState(i) {
  const inBook = i.book_mtr > 0;
  if (inBook) {
    if (!i.scanned) return { state: 'missing', found: 0, diff: -i.book_mtr };
    const found = i.found_mtr == null ? i.book_mtr : i.found_mtr;
    if (found === 0) return { state: 'missing', found: 0, diff: -i.book_mtr };
    const diff = found - i.book_mtr;
    return { state: diff === 0 ? 'ok' : diff < 0 ? 'short' : 'excess', found, diff };
  }
  // EON-F15-003: a roll in this godown's stock but not in its book: the metres typed at the scan are compared with the roll's metres
  if (['free', 'booked'].includes(i.roll_status)) { const found = i.found_mtr ?? i.roll_mtr ?? 0; return { state: 'moved', found, diff: found - (i.roll_mtr ?? found) }; }
  return { state: 'extra', found: i.found_mtr || 0, diff: i.found_mtr || 0 };
}
const withState = (i) => { const s = itemState(i), value = calc.amt(Math.abs(s.diff), i.cost_rate || 0) * Math.sign(s.diff); return { ...s, value }; };

function summarize(rows) {
  const s = { book: 0, scanned: 0, missing: 0, extra: 0, diff_mtr: 0, diff_value: 0 };
  for (const x of rows) {
    if (x.book) s.book++;
    if (x.scanned) s.scanned++;
    if (x.state === 'missing') s.missing++;
    if (x.state === 'extra' || x.state === 'moved') s.extra++;
    s.diff_mtr += x.diff; s.diff_value += x.diff_value;
  }
  return s;
}

async function checkDetail(db, id) {
  const ck = await first(db, `SELECT c.*, g.name AS godown_name FROM yj_stock_checks c LEFT JOIN yj_godowns g ON g.id = c.godown_id WHERE c.id = ?`, id);
  if (!ck) throw err(404, 'Stock check not found');
  const raw = await all(db, CHECK_ITEM_SQL + ' WHERE i.check_id = ? ORDER BY i.item_no', id);
  const items = raw.map(i => {
    const s = withState(i);
    return { id: i.id, item_no: i.item_no, quality_name: i.quality_name || '', colour: i.colour_name || '', design_no: i.design_no || '',
      book: i.book_mtr > 0, book_mtr: i.book_mtr, book_rack_name: i.book_rack_name || '', scanned: !!i.scanned, found_rack_id: i.found_rack_id || null, found_rack_name: i.found_rack_name || '',
      found_mtr: i.found_mtr, scanned_at: i.scanned_at || null, state: s.state, state_label: STATE_LABEL[s.state], found: s.found, diff: s.diff, diff_value: s.value,
      cost_rate: i.cost_rate || 0, roll_status: i.roll_status || '', roll_id: i.item_id || null, quality_id: i.roll_quality_id || i.quality_id || null,
      roll_mtr: i.roll_mtr == null ? null : i.roll_mtr, roll_godown_id: i.roll_godown_id || null, roll_rack_id: i.roll_rack_id || null };
  });
  return { check: ck, items, summary: summarize(items) };
}

async function checkStart(c) {
  need(c, 'owner', 'accountant', 'godown');
  const b = c.body, date = V.date(b, 'date', { def: c.today }), godown_id = V.id(b, 'godown_id', { req: true, label: 'Godown' });
  const checked_by = V.str(b, 'checked_by', { max: 80 }), remarks = V.str(b, 'remarks', { max: 300 });
  const gd = await first(c.db, 'SELECT id FROM yj_godowns WHERE id = ?', godown_id);
  if (!gd) throw err(400, 'Godown not found');
  const open = await first(c.db, `SELECT check_no FROM yj_stock_checks WHERE godown_id = ? AND status = 'open'`, godown_id);
  if (open) throw err(409, 'A check is already open for this godown (' + open.check_no + '). Finish or post it first');
  await checkLock(c, date);
  const rolls = await all(c.db, `SELECT * FROM yj_rolls WHERE godown_id = ? AND status IN ('free','booked') ORDER BY roll_no`, godown_id);
  const id = newId('sc');
  const res = await withNo(c, 'stock_check', date, async no => {
    const st = [ins(c, 'yj_stock_checks', { id, check_no: no, date, godown_id, stock_type: 'finish', checked_by: checked_by || null, status: 'open', remarks: remarks || null })];
    for (const r of rolls) st.push(ins(c, 'yj_stock_check_items', { id: newId('sci'), check_id: id, item_id: r.id, item_no: r.roll_no, quality_id: r.quality_id, colour_id: r.colour_id,
      book_mtr: r.mtr, book_rack_id: r.rack_id, scanned: 0 }));
    st.push(audit(c, { action: 'add', screen: 'Physical Stock Check', tbl: 'yj_stock_checks', row_id: id, doc_no: no, new: { rolls: rolls.length } }));
    return st;
  });
  return { id, check_no: res.no, book_rolls: rolls.length };
}

// a rack found in a stock check must be a rack of the godown being checked
async function rackInGodown(db, rackId, godownId) {
  if (!rackId) return;
  const r = await first(db, 'SELECT godown_id, name, active FROM yj_racks WHERE id = ?', rackId);
  if (!r || r.godown_id !== godownId) throw err(400, 'That rack is not in the godown being checked');
  if (!r.active) throw err(409, 'Rack ' + r.name + ' is switched off. Choose another rack.');
}
// scan a roll number or barcode: counts it in this godown
async function checkScan(c) {
  need(c, 'owner', 'accountant', 'godown');
  const ck = await mustGet(c.db, 'yj_stock_checks', c.p.id, 'Stock check');
  if (ck.status !== 'open') throw err(409, 'This check is finished: it cannot take more scans');
  const b = c.body, code = V.str(b, 'code', { req: true, max: 60, label: 'Roll number or barcode' });
  const foundMtr = b.found_mtr == null || b.found_mtr === '' ? null : V.int(b, 'found_mtr', { min: 0, max: 1e10, label: 'Metres found' });
  const foundRack = V.id(b, 'found_rack_id', { label: 'Found rack' });
  await rackInGodown(c.db, foundRack, ck.godown_id);
  const roll = await first(c.db, 'SELECT * FROM yj_rolls WHERE roll_no = ? OR barcode = ? LIMIT 1', code, code);
  if (!roll) throw err(404, 'No roll with this number or barcode');
  const item = await first(c.db, 'SELECT * FROM yj_stock_check_items WHERE check_id = ? AND item_id = ?', ck.id, roll.id);
  if (item && item.scanned) throw err(409, `Roll ${roll.roll_no} is already counted`);
  const stmts = [];
  if (item) {
    stmts.push(upd(c, 'yj_stock_check_items', item.id, { scanned: 1, found_rack_id: foundRack || item.book_rack_id || roll.rack_id || null, found_mtr: foundMtr, scanned_at: c.now }));
    return batch(c.db, stmts).then(() => ({ ok: true, roll_no: roll.roll_no, state: itemState({ ...item, scanned: 1, found_mtr: foundMtr, roll_status: roll.status }).state }));
  }
  if (IN_GODOWN.includes(roll.status)) {
    // a roll in finish stock that is not in this godown's book (arrived or moved after the check started).
    // A roll that is in ANOTHER godown is not counted here: posting would move it into this godown.
    if (roll.godown_id && roll.godown_id !== ck.godown_id) {
      const g = await first(c.db, 'SELECT name FROM yj_godowns WHERE id = ?', roll.godown_id);
      throw err(409, `Roll ${roll.roll_no} is in ${g ? g.name : 'another godown'}. Count it in that godown's check, or transfer it here first.`);
    }
  } else if (roll.status === 'gone') {
    if (!foundMtr) throw err(400, 'Enter the metres found for this roll');
  } else {
    throw err(409, `Roll ${roll.roll_no} is ${STATUS_LABEL[roll.status] || roll.status}: it is not in the godown and cannot be counted here`);
  }
  stmts.push(ins(c, 'yj_stock_check_items', { id: newId('sci'), check_id: ck.id, item_id: roll.id, item_no: roll.roll_no, quality_id: roll.quality_id, colour_id: roll.colour_id,
    book_mtr: 0, book_rack_id: null, scanned: 1, found_rack_id: foundRack || roll.rack_id || null, found_mtr: foundMtr, scanned_at: c.now }));
  await batch(c.db, stmts);
  return { ok: true, roll_no: roll.roll_no, state: IN_GODOWN.includes(roll.status) ? 'moved' : 'extra' };
}

// fix the metres or rack of a counted item before posting
async function checkFound(c) {
  need(c, 'owner', 'accountant', 'godown');
  const ck = await mustGet(c.db, 'yj_stock_checks', c.p.id, 'Stock check');
  if (ck.status !== 'open') throw err(409, 'This check is finished');
  const b = c.body, itemId = V.str(b, 'item_id', { req: true, max: 60, label: 'Item' });
  const item = await first(c.db, 'SELECT * FROM yj_stock_check_items WHERE id = ? AND check_id = ?', itemId, ck.id);
  if (!item) throw err(404, 'Item not found in this check');
  if (!item.scanned) throw err(409, 'Scan the roll first');
  const set = {};
  if (b.found_mtr != null && b.found_mtr !== '') set.found_mtr = V.int(b, 'found_mtr', { min: 0, max: 1e10, label: 'Metres found' });
  if (b.found_rack_id != null && b.found_rack_id !== '') { set.found_rack_id = V.id(b, 'found_rack_id', { req: true, label: 'Found rack' }); await rackInGodown(c.db, set.found_rack_id, ck.godown_id); }
  if (!Object.keys(set).length) throw err(400, 'Nothing to change');
  await batch(c.db, [upd(c, 'yj_stock_check_items', item.id, set), audit(c, { action: 'edit', screen: 'Physical Stock Check', tbl: 'yj_stock_check_items', row_id: item.id, doc_no: item.item_no, new: set })]);
  return { ok: true };
}

async function checkFinish(c) {
  need(c, 'owner', 'accountant', 'godown');
  const ck = await mustGet(c.db, 'yj_stock_checks', c.p.id, 'Stock check');
  if (ck.status !== 'open') throw err(409, 'This check is already finished');
  await batch(c.db, [upd(c, 'yj_stock_checks', ck.id, { status: 'finished' }, `status = 'open'`), audit(c, { action: 'edit', screen: 'Physical Stock Check', tbl: 'yj_stock_checks', row_id: ck.id, doc_no: ck.check_no, old: { status: 'open' }, new: { status: 'finished' } })]);
  return { ok: true };
}

// Owner only: write the differences as stock movements and one Stock Adj voucher, then the check is posted
async function checkPost(c) {
  need(c, "owner");
  const ck = await mustGet(c.db, "yj_stock_checks", c.p.id, "Stock check");
  if (ck.status !== "finished") throw err(409, ck.status === "posted" ? "This check is already posted" : "Finish the check before posting the adjustment");
  await checkLock(c, ck.date);
  const items = (await checkDetail(c.db, ck.id)).items;
  const stmts = [];
  let loss = 0, gain = 0;
  for (const it of items) {
    if (!it.roll_id) continue;
    const cost = it.cost_rate || 0, set = {}, mv = [], live = it.roll_status || "";
    const booked = ["missing", "short", "excess", "ok"].includes(it.state);
    if (booked && (!IN_GODOWN.includes(live) || it.roll_mtr !== it.book_mtr)) throw err(409, "Roll " + it.item_no + " changed after the check started. Finish a new check");
    if (it.state === "moved" && !IN_GODOWN.includes(live)) throw err(409, "Roll " + it.item_no + " changed after the check started. Finish a new check");
    if (it.state === "extra" && live !== "gone") throw err(409, "Roll " + it.item_no + " is in the books again. Finish a new check");
    const guard = it.state === "extra" ? "status = 'gone'" : "status IN ('free','booked')";
    if (it.state === "missing") {
      set.status = "gone"; set.mtr = 0; set.booked_order_id = null; set.booked_party_id = null;
      mv.push(move(c, { date: ck.date, item_type: "roll", item_id: it.roll_id, from: "finish", to: "adjust", mtr: it.book_mtr, quality_id: it.quality_id, doc_type: "stock_check", doc_id: ck.id, doc_no: ck.check_no, ref_type: "stock_check", ref_id: ck.id }));
      loss += calc.amt(it.book_mtr, cost);
    } else if (it.state === "short" || it.state === "excess" || (it.state === "moved" && it.diff !== 0)) { // EON-F15-003: a moved roll with other metres is adjusted like a short or excess one
      set.mtr = it.found;
      if (it.diff < 0) { mv.push(move(c, { date: ck.date, item_type: "roll", item_id: it.roll_id, from: "finish", to: "adjust", mtr: -it.diff, quality_id: it.quality_id, doc_type: "stock_check", doc_id: ck.id, doc_no: ck.check_no, ref_type: "stock_check", ref_id: ck.id })); loss += calc.amt(-it.diff, cost); }
      else { mv.push(move(c, { date: ck.date, item_type: "roll", item_id: it.roll_id, from: null, to: "finish", mtr: it.diff, quality_id: it.quality_id, doc_type: "stock_check", doc_id: ck.id, doc_no: ck.check_no, ref_type: "stock_check", ref_id: ck.id })); gain += calc.amt(it.diff, cost); }
    } else if (it.state === "extra") {
      set.status = "free"; set.mtr = it.found; set.finish_date = ck.date; set.godown_id = ck.godown_id; set.rack_id = it.found_rack_id || null;
      mv.push(move(c, { date: ck.date, item_type: "roll", item_id: it.roll_id, from: null, to: "finish", mtr: it.found, quality_id: it.quality_id, doc_type: "stock_check", doc_id: ck.id, doc_no: ck.check_no, ref_type: "stock_check", ref_id: ck.id }));
      gain += calc.amt(it.found, cost);
    }
    // location: a roll found in this godown moves into its book (no stock change, logged in the transfer register)
    if (["ok", "short", "excess", "moved"].includes(it.state)) {
      const rack = it.found_rack_id || it.roll_rack_id || null;
      if (it.roll_godown_id !== ck.godown_id || rack !== (it.roll_rack_id || null)) {
        set.godown_id = ck.godown_id; set.rack_id = rack;
        stmts.push(ins(c, "yj_roll_transfers", { id: newId("rt"), date: ck.date, roll_id: it.roll_id, from_godown_id: it.roll_godown_id, from_rack_id: it.roll_rack_id, to_godown_id: ck.godown_id, to_rack_id: rack, note: "Physical stock check " + ck.check_no }));
      }
    }
    if (Object.keys(set).length) stmts.push(upd(c, "yj_rolls", it.roll_id, set, guard));
    stmts.push(...mv);
  }
  stmts.push(post(c, { date: ck.date, vtype: "Stock Adj", vno: ck.check_no, src_type: "stock_check", src_id: ck.id, narration: "Physical stock check adjustment",
    lines: [{ ledger: LED.STOCK_ADJ, dr: loss }, { ledger: LED.SUSPENSE, cr: loss }, { ledger: LED.SUSPENSE, dr: gain }, { ledger: LED.STOCK_ADJ, cr: gain }] }));
  stmts.push(upd(c, "yj_stock_checks", ck.id, { status: "posted", approved_by: c.u.id, posted_at: c.now }, "status = 'finished'"));
  stmts.push(audit(c, { action: "edit", screen: "Physical Stock Check", tbl: "yj_stock_checks", row_id: ck.id, doc_no: ck.check_no, old: { status: "finished" }, new: { status: "posted", loss, gain } }));
  await batch(c.db, stmts);
  return { ok: true, loss, gain };
}

/* ---------- raw material ---------- */
async function rmList(c) {
  const m0 = monthStart(c.today);
  const [items, mo] = await Promise.all([all(c.db, `SELECT i.*,
    COALESCE((SELECT SUM(m.qty) FROM yj_rm_moves m WHERE m.item_id = i.id), 0) AS balance,
    COALESCE((SELECT SUM(m.qty) FROM yj_rm_moves m WHERE m.item_id = i.id AND m.type = 'in'), 0) AS inward,
    COALESCE((SELECT -SUM(m.qty) FROM yj_rm_moves m WHERE m.item_id = i.id AND m.type = 'out'), 0) AS issued,
    (SELECT MAX(m.date) FROM yj_rm_moves m WHERE m.item_id = i.id) AS last_date
    FROM yj_rm_items i ORDER BY i.name`),
    all(c.db, 'SELECT type, COUNT(*) AS n FROM yj_rm_moves WHERE date >= ? GROUP BY type', m0)]);
  const rows = items.map(i => ({ id: i.id, name: i.name, unit: i.unit, hsn: i.hsn || '', gst_bp: i.gst_bp, min_qty: i.min_qty, active: i.active,
    balance: i.balance, inward: i.inward, issued: i.issued, last_date: i.last_date || null, low: i.min_qty > 0 && i.balance < i.min_qty }));
  const cnt = t => (mo.find(x => x.type === t) || { n: 0 }).n;
  return { rows, kpi: { items: rows.filter(r => r.active).length, low: rows.filter(r => r.low && r.active).length, inward_month: cnt('in'), issued_month: cnt('out') } };
}

async function rmView(c) {
  const item = await first(c.db, `SELECT i.*, COALESCE((SELECT SUM(qty) FROM yj_rm_moves m WHERE m.item_id = i.id), 0) AS balance FROM yj_rm_items i WHERE i.id = ?`, c.p.id);
  if (!item) throw err(404, 'Item not found');
  const moves = await all(c.db, `SELECT m.*, p.name AS party_name FROM yj_rm_moves m LEFT JOIN yj_parties p ON p.id = m.party_id WHERE m.item_id = ? ORDER BY m.date, m.created_at`, item.id);
  let run = 0;
  const list = moves.map(m => { run += m.qty; return { id: m.id, date: m.date, type: m.type, type_label: RM_TYPE_LABEL[m.type] || m.type, qty: m.qty, rate: m.rate, amount: m.amount,
    party_name: m.party_name || '', bill_no: m.bill_no || '', remarks: m.remarks || '', running: run }; });
  return { item: { id: item.id, name: item.name, unit: item.unit, hsn: item.hsn || '', gst_bp: item.gst_bp, min_qty: item.min_qty, active: item.active, balance: item.balance },
    moves: stripMoney(c, list, ['rate', 'amount']) };
}

// one raw material name, one row (capital and small letters count as the same); HSN as in the masters: 4, 6 or 8 digits
async function rmUnique(db, name, exceptId) {
  const r = await first(db, 'SELECT id FROM yj_rm_items WHERE lower(name) = lower(?)', name);
  if (r && r.id !== exceptId) throw err(409, 'Item "' + name + '" is already there');
}
function rmHsn(b) {
  const h = V.str(b, 'hsn', { max: 8, label: 'HSN' });
  if (h && !/^\d{4}(\d{2})?(\d{2})?$/.test(h)) throw err(400, 'HSN must be 4, 6 or 8 digits');
  return h;
}
async function rmNew(c) {
  need(c, 'owner', 'accountant');
  const b = c.body, name = V.str(b, 'name', { req: true, max: 80, label: 'Item name' }), unit = V.str(b, 'unit', { max: 12, label: 'Unit' }) || 'KG';
  const hsn = rmHsn(b), gst_bp = V.int(b, 'gst_bp', { max: 3000, label: 'GST' }), min_qty = V.int(b, 'min_qty', { max: 1e10, label: 'Minimum quantity' });
  const opening = V.int(b, 'opening_qty', { max: 1e10, label: 'Opening quantity' }), date = V.date(b, 'date', { def: c.today });
  await rmUnique(c.db, name, null);
  await checkLock(c, date);
  const id = newId('rm'), st = [ins(c, 'yj_rm_items', { id, name, unit, hsn: hsn || null, gst_bp, min_qty, active: 1 })];
  if (opening > 0) st.push(ins(c, 'yj_rm_moves', { id: newId('rmm'), date, item_id: id, type: 'in', qty: opening, rate: 0, amount: 0, remarks: 'Opening stock' }));
  st.push(audit(c, { action: 'add', screen: 'Raw Material', tbl: 'yj_rm_items', row_id: id, doc_no: name, new: { unit, min_qty } }));
  await batch(c.db, st);
  return { id };
}

async function rmEdit(c) {
  need(c, 'owner', 'accountant');
  const item = await mustGet(c.db, 'yj_rm_items', c.p.id, 'Item');
  const b = c.body, set = {};
  if (b.name != null) { set.name = V.str(b, 'name', { req: true, max: 80, label: 'Item name' }); await rmUnique(c.db, set.name, item.id); }
  if (b.unit != null) set.unit = V.str(b, 'unit', { req: true, max: 12, label: 'Unit' });
  if (b.hsn != null) set.hsn = rmHsn(b) || null;
  if (b.gst_bp != null) set.gst_bp = V.int(b, 'gst_bp', { max: 3000, label: 'GST' });
  if (b.min_qty != null) set.min_qty = V.int(b, 'min_qty', { max: 1e10, label: 'Minimum quantity' });
  if (b.active != null) set.active = V.bool(b, 'active');
  if (!Object.keys(set).length) throw err(400, 'Nothing to change');
  await batch(c.db, [upd(c, 'yj_rm_items', item.id, set), audit(c, { action: 'edit', screen: 'Raw Material', tbl: 'yj_rm_items', row_id: item.id, doc_no: item.name, old: item, new: set })]);
  return { ok: true };
}

// stock in (with a bill for the supplier), stock out (issue), adjustment (owner only, signed)
async function rmMove(c) {
  const b = c.body, type = V.one(b, 'type', ['in', 'out', 'adjust'], { req: true, label: 'Type' });
  need(c, ...(type === 'adjust' ? ['owner'] : ['owner', 'accountant', 'godown']));
  const item = await mustGet(c.db, 'yj_rm_items', c.p.id, 'Item');
  if (!item.active && type !== 'adjust') throw err(409, 'Raw material ' + item.name + ' is switched off. Switch it on in the masters first');
  const date = V.date(b, 'date', { def: c.today });
  await checkLock(c, date);
  const qty = V.int(b, 'qty', { req: true, min: type === 'adjust' ? -1e10 : 1, max: 1e10, label: 'Quantity' });
  if (qty === 0) throw err(400, 'Quantity cannot be zero');
  const rate = V.int(b, 'rate', { max: 1e10, label: 'Rate' }), remarks = V.str(b, 'remarks', { max: 200 });
  if (type === 'in' && rate > 0 && !money(c)) throw err(403, 'A godown user records the quantity only. The rate and the supplier bill are entered by the owner or accountant.');
  const bal = (await first(c.db, 'SELECT COALESCE(SUM(qty), 0) AS b FROM yj_rm_moves WHERE item_id = ?', item.id)).b;
  const signed = type === 'out' ? -qty : qty;
  if (type === 'out' && qty > bal) throw err(400, `Only ${calc.fmtMtr(bal)} ${item.unit} in stock`);
  if (type === 'adjust' && bal + qty < 0) throw err(400, `The balance cannot go below zero (now ${calc.fmtMtr(bal)} ${item.unit})`);
  const id = newId('rmm');
  let amount = 0, party_id = null, bill_no = null, billId = null, st = [];
  if (type === 'in' && rate > 0) {
    party_id = V.id(b, 'party_id', { req: true, label: 'Supplier' });
    bill_no = V.str(b, 'bill_no', { req: true, max: 40, label: 'Bill number' });
    const p = await party(c.db, party_id);
    if (!p) throw err(400, 'Supplier not found');
    if (!p.active) throw err(400, p.name + ' is switched off in Party Master');
    if (await first(c.db, "SELECT id FROM yj_rm_moves WHERE party_id = ? AND lower(bill_no) = lower(?) AND type = 'in'", party_id, bill_no)) throw err(409, 'Bill ' + bill_no + ' is already entered for ' + p.name);
    amount = calc.amt(qty, rate);
    const g = await gstFor(c, party_id, amount, item.gst_bp || 0);
    const total = amount + g.tax;
    const bl = bill(c, { side: 'P', party_id, doc_type: 'expense', doc_id: id, doc_no: bill_no, doc_date: date, credit_days: p.credit_days || 0, amount: total, itc: g.tax });
    billId = bl.id;
    st.push(bl.stmt);
    st.push(post(c, { date, vtype: 'Purchase', vno: bill_no, src_type: 'purchase_bill', src_id: id, narration: 'Raw material: ' + item.name, lines: [
      { ledger: LED.RM_PURCHASE, dr: amount }, { ledger: LED.CGST_IN, dr: g.cgst }, { ledger: LED.SGST_IN, dr: g.sgst }, { ledger: LED.IGST_IN, dr: g.igst },
      { ledger: LED.CREDITORS, party: party_id, cr: total }] }));
  } else if (type === 'in' && rate === 0 && b.party_id) {
    party_id = V.id(b, 'party_id', { label: 'Supplier' });
    const sp = party_id ? await party(c.db, party_id) : null;
    if (party_id && (!sp || !sp.active)) throw err(400, sp ? sp.name + ' is switched off in Party Master' : 'Supplier not found');
  }
  st.push(ins(c, 'yj_rm_moves', { id, date, item_id: item.id, type, qty: signed, rate, amount, party_id, bill_no, bill_id: billId, remarks: remarks || null }));
  st.push(audit(c, { action: 'add', screen: 'Raw Material', tbl: 'yj_rm_moves', row_id: id, doc_no: item.name, new: { type, qty: signed, rate } }));
  // F15-010: the balance is checked again inside the save: two issues read at the same time could both pass the check above.
  // The guard row (yj_job_guard, see schema-jobwork.sql) refuses the whole batch when the balance is no longer enough.
  const take = type === 'out' ? qty : type === 'adjust' && qty < 0 ? -qty : 0;
  const rmGuard = take > 0 ? c.db.prepare('INSERT INTO yj_job_guard (ok) SELECT NULL WHERE NOT ((SELECT COALESCE(SUM(qty), 0) FROM yj_rm_moves WHERE item_id = ?) >= ?)').bind(item.id, take) : null;
  try { await batch(c.db, [rmGuard, st]); }
  catch (e) {
    if (!/yj_job_guard/.test(String((e && e.message) || e))) throw e;
    const now = (await first(c.db, 'SELECT COALESCE(SUM(qty), 0) AS b FROM yj_rm_moves WHERE item_id = ?', item.id)).b;
    throw type === 'out' ? err(409, `Only ${calc.fmtMtr(now)} ${item.unit} in stock. Someone may have used it just now.`) : err(409, `The balance cannot go below zero (now ${calc.fmtMtr(now)} ${item.unit})`);
  }
  return { id, balance: bal + signed };
}

/* ---------- routes ---------- */
export const routes = [
  ['GET', 'finish', finishList],
  ['GET', 'finish/:id', finishView],
  ['POST', 'finish/transfer', finishTransfer, { roles: ['owner', 'accountant', 'godown'] }],
  ['POST', 'finish/grade', finishGrade, { roles: ['owner', 'accountant'] }],

  ['GET', 'samples', samplesList],
  ['GET', 'samples/:id', sampleView],
  ['POST', 'samples', sampleNew, { roles: ['owner', 'accountant', 'godown', 'sales'] }],
  ['POST', 'samples/:id/return', sampleReturn, { roles: ['owner', 'accountant', 'godown', 'sales'] }],
  ['POST', 'samples/:id/cancel', sampleCancel, { roles: ['owner', 'accountant'] }],

  ['GET', 'stock-checks', async c => {
    const rows = await all(c.db, `SELECT c.*, g.name AS godown_name,
      (SELECT COUNT(*) FROM yj_stock_check_items i WHERE i.check_id = c.id AND i.book_mtr > 0) AS book_rolls,
      (SELECT COUNT(*) FROM yj_stock_check_items i WHERE i.check_id = c.id AND i.scanned = 1) AS scanned,
      (SELECT COUNT(*) FROM yj_stock_check_items i WHERE i.check_id = c.id AND i.book_mtr > 0 AND i.scanned = 0) AS not_found
      FROM yj_stock_checks c LEFT JOIN yj_godowns g ON g.id = c.godown_id ORDER BY c.date DESC, c.check_no DESC`);
    return { rows: rows.map(r => ({ id: r.id, check_no: r.check_no, date: r.date, godown_id: r.godown_id, godown_name: r.godown_name || '', checked_by: r.checked_by || '', status: r.status,
      book_rolls: r.book_rolls, scanned: r.scanned, not_found: r.not_found })) };
  }],
  ['GET', 'stock-checks/:id', async c => {
    const d = await checkDetail(c.db, c.p.id);
    const items = stripMoney(c, d.items, ['diff_value', 'cost_rate']);
    const summary = c.u.role === 'godown' ? { ...d.summary, diff_value: undefined } : d.summary;
    return { check: { id: d.check.id, check_no: d.check.check_no, date: d.check.date, godown_id: d.check.godown_id, godown_name: d.check.godown_name || '', checked_by: d.check.checked_by || '',
      status: d.check.status, remarks: d.check.remarks || '', approved_by: d.check.approved_by || null }, items, summary };
  }],
  ['POST', 'stock-checks', checkStart, { roles: ['owner', 'accountant', 'godown'] }],
  ['POST', 'stock-checks/:id/scan', checkScan, { roles: ['owner', 'accountant', 'godown'] }],
  ['POST', 'stock-checks/:id/found', checkFound, { roles: ['owner', 'accountant', 'godown'] }],
  ['POST', 'stock-checks/:id/finish', checkFinish, { roles: ['owner', 'accountant', 'godown'] }],
  ['POST', 'stock-checks/:id/post', checkPost, { roles: ['owner'] }],

  ['GET', 'rm', rmList],
  ['GET', 'rm/:id', rmView],
  ['POST', 'rm', rmNew, { roles: ['owner', 'accountant'] }],
  ['PUT', 'rm/:id', rmEdit, { roles: ['owner', 'accountant'] }],
  ['POST', 'rm/:id/moves', rmMove, { roles: ['owner', 'accountant', 'godown'] }]
];
