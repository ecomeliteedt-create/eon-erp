/* YJ server area: jobwork
   Screens: Job Out, Job Receive, Jobber Bills.
   API path prefixes owned by this file (under /api/yj/): job
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   Stock:   Job Out      roll  finish -> jobber   (doc_type job_challan, doc_id = challan)
            Job Receive  roll  jobber -> finish   (doc_type job_receipt, doc_id = receipt)
            Close        ONE move, item_id = the challan id:  jobber -> shortage  (short metres), or  null -> jobber  (a gain)
                         doc_type job_receipt, doc_id = the closing receipt, or 'close_<challan id>' when closed without a receipt
   Ledger:  Jobber bill  Dr JOB, Dr input GST (+/- ROUND_OFF)  Cr CREDITORS+jobber (net of TDS), Cr TDS_PAYABLE      (src_type purchase_bill)
   Cost:    roll cost per metre = (value sent + its share of job charges - its share of debit notes) / metres received (calc.finishCostRate) */
import { err, V, all, first, batch, ins, upd, audit, checkLock, need, calc, withNo, peekNo, post, unpost, move, unmove, bill, alloc, cancelBill,
  costItem, uncost, tdsFor, tdsEntry, untds, gstFor, jobSummary, allIn, newId, mustGet, LED, canMoney, stripMoney, suffixOf, party } from '../core.js';

const STOCK = ['owner', 'accountant', 'godown'], MONEY = ['owner', 'accountant'];
const MONEY_KEYS = ['rate', 'sent_value', 'dn_amount', 'cost_rate'];
const raw = (c, sql, ...a) => c.db.prepare(sql).bind(...a.map(v => (v === undefined ? null : v)));
const sum = (list, f) => list.reduce((t, x) => t + (f(x) || 0), 0);
const uniq = list => Array.from(new Set(list));
// refuse the whole batch when the condition is false at the moment of saving (see yj/schema-jobwork.sql)
const guard = (c, cond, ...a) => raw(c, `INSERT INTO yj_job_guard (ok) SELECT NULL WHERE NOT (${cond})`, ...a);
const guardIds = (c, ids, sqlWithMark, ...after) => { const out = []; for (let i = 0; i < ids.length; i += 80) { const part = ids.slice(i, i + 80); out.push(guard(c, sqlWithMark.replace('(??)', '(' + part.map(() => '?').join(',') + ')') + ' = ?', ...part, ...after, part.length)); } return out; };
async function guarded(fn) { try { return await fn(); } catch (e) { if (/yj_job_guard/.test(String((e && e.message) || e))) throw err(409, 'This was changed by someone else just now. Open the list again and retry.'); if (/UNIQUE constraint failed: yj_purchase_bills/.test(String((e && e.message) || e))) throw err(409, 'This bill no is already entered for this jobber'); throw e; } }
const signedShare = (extra, part, total) => { if (!total || !extra) return 0; const s = calc.mulDiv(Math.abs(extra), part, total); return extra < 0 ? -s : s; };

async function oneSummary(c, id) { const r = (await jobSummary(c.db, { id }))[0]; if (!r) { const x = await first(c.db, 'SELECT cancelled FROM yj_job_challans WHERE id=?', id); throw err(x ? 409 : 404, x ? 'This job challan is cancelled' : 'Job challan not found'); } return r; }
const itemsOf = (db, id) => all(db, `SELECT i.id, i.roll_id, i.mtr, i.rate, r.roll_no, r.barcode, r.quality_id, r.colour_id, r.colour_text, r.design_id, r.grade, r.status, r.mtr AS roll_mtr, r.cost_rate, r.job_challan_id
  FROM yj_job_challan_items i LEFT JOIN yj_rolls r ON r.id=i.roll_id WHERE i.challan_id=? ORDER BY r.roll_no`, id);
const recItemsOf = (db, challanId) => all(db, `SELECT x.id, x.receipt_id, x.roll_id, x.sent_mtr, x.mtr, x.shortage_mtr, x.design_id, x.recheck, r.receipt_no, r.suffix, r.date
  FROM yj_job_receipt_items x JOIN yj_job_receipts r ON r.id=x.receipt_id WHERE r.challan_id=? AND r.cancelled=0`, challanId);

/* ---------- cost of the rolls that came back ----------
   extra = job charges (plus) and debit notes (minus) booked on the challan in yj_cost_items, shared by metres received.
   Gives UPDATE statements for the rolls of the challan that are back in stock. Callers pass the state as it WILL be after their batch. */
async function extraOf(c, challanId, exceptSrcId) { const r = await first(c.db, "SELECT COALESCE(SUM(amount),0) AS a FROM yj_cost_items WHERE ref_type='job_challan' AND ref_id=? AND COALESCE(src_id,'')<>?", challanId, exceptSrcId || ''); return r.a; }
function costRates(items, recItems, extra) {
  const byRoll = new Map(items.map(i => [i.roll_id, i])), total = sum(recItems, r => r.mtr), out = [];
  for (const r of recItems) { const it = byRoll.get(r.roll_id); if (!it || r.mtr <= 0) continue; const share = signedShare(extra, r.mtr, total);
    out.push({ roll_id: r.roll_id, rate: Math.max(0, calc.finishCostRate({ greyValue: calc.amt(it.mtr, it.rate), charges: share > 0 ? share : 0, debitNotes: share < 0 ? -share : 0, goodMtr: r.mtr })) }); }
  return out;
}
const costStmts = (c, challanId, items, recItems, extra) => costRates(items, recItems, extra).map(x =>
  raw(c, "UPDATE yj_rolls SET cost_rate=?, updated_by=?, updated_at=? WHERE id=? AND job_challan_id=? AND status NOT IN ('job','sold','gone')", x.rate, c.u.id, c.now, x.roll_id, challanId));

/* ====================== Job Out ====================== */
async function decorate(c, rows) {
  const s = await c.settings(), bills = rows.filter(r => r.bill_id).length ? await allIn(c.db, 'SELECT id, bill_no FROM yj_purchase_bills WHERE id IN (??)', uniq(rows.filter(r => r.bill_id).map(r => r.bill_id))) : [];
  const bn = new Map(bills.map(b => [b.id, b.bill_no]));
  return rows.map(r => ({ ...r, roll_count: r.item_count, bill_no: r.bill_id ? bn.get(r.bill_id) || '' : '',
    eway_needed: r.sent_value > s.eway_limit && !r.eway_no ? 1 : 0,
    expected_over: r.status !== 'closed' && r.expected_date && r.expected_date < c.today ? 1 : 0,
    alert: r.status !== 'closed' && r.days >= s.jobwork_alert_days ? 1 : 0, over_limit: r.status !== 'closed' && r.days >= s.jobwork_limit_days ? 1 : 0 }));
}
async function challanList(c) {
  const from = V.date(c.q, 'from'), to = V.date(c.q, 'to');
  const [s, sums] = await Promise.all([c.settings(), jobSummary(c.db, {})]);
  const every = await decorate(c, sums), open = every.filter(r => r.status !== 'closed');
  const rows = every.filter(r => r.status !== 'closed' || ((!from || r.date >= from) && (!to || r.date <= to)));
  const kpi = { open: open.length, at_jobber_mtr: sum(open, r => r.balance_mtr), expected_over: open.filter(r => r.expected_over).length, alert: open.filter(r => r.alert).length, alert_days: s.jobwork_alert_days, limit_days: s.jobwork_limit_days, eway_limit: s.eway_limit };
  return { rows: stripMoney(c, rows, MONEY_KEYS), kpi };
}
async function challanGet(c) {
  const ch0 = await mustGet(c.db, 'yj_job_challans', c.p.id, 'Job challan');
  let ch; if (ch0.cancelled) { const p = await party(c.db, ch0.jobber_id); ch = { ...ch0, jobber_name: p ? p.name : '', received_mtr: 0, balance_mtr: 0, short_mtr: null, short_bp: null, dn_amount: 0, days: 0, receipts: 0, roll_count: ch0.item_count }; }
  else ch = (await decorate(c, [await oneSummary(c, c.p.id)]))[0];
  const items = await itemsOf(c.db, ch.id), rec = await recItemsOf(c.db, ch.id), by = new Map(rec.map(r => [r.roll_id, r]));
  const receipts = await all(c.db, 'SELECT * FROM yj_job_receipts WHERE challan_id=? ORDER BY created_at', ch.id);
  const jobber = await party(c.db, ch.jobber_id);
  const dn = await first(c.db, "SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS t FROM yj_debit_notes WHERE ref_type='job_challan' AND ref_id=? AND cancelled=0", ch.id);
  return { challan: stripMoney(c, ch, MONEY_KEYS), jobber: jobber ? { id: jobber.id, name: jobber.name, address: jobber.address, city: jobber.city, state: jobber.state, gstin: jobber.gstin, phone: jobber.phone } : null,
    items: stripMoney(c, items.map(i => { const r = by.get(i.roll_id); return { ...i, received: r ? 1 : 0, received_mtr: r ? r.mtr : null, receipt_no: r ? r.receipt_no : null, receipt_date: r ? r.date : null, new_design_id: r ? r.design_id : null }; }), MONEY_KEYS),
    receipts, debit_notes: { count: dn.n, total: canMoney(c.u) ? dn.t : 0 } };
}
async function freeRolls(c) {
  const rows = await all(c.db, "SELECT id, roll_no, barcode, quality_id, colour_id, colour_text, design_id, grade, mtr, cost_rate, godown_id, rack_id, rfd_lot_no FROM yj_rolls WHERE status='free' AND mtr>0 ORDER BY roll_no LIMIT 3000");
  return { rows: stripMoney(c, rows, MONEY_KEYS) };
}
// what the form shows before the user types: next number, allowed shortage % and rate of the jobber
async function defaultsFor(c, jobberId, processId) {
  const s = await c.settings(), p = jobberId ? await party(c.db, jobberId) : null;
  let rate = 0, basis = 'grey';
  if (processId) { const pr = jobberId ? await first(c.db, 'SELECT rate, basis FROM yj_party_rates WHERE party_id=? AND process_id=?', jobberId, processId) : null;
    if (pr) { rate = pr.rate; basis = pr.basis === 'finish' ? 'finish' : 'grey'; } else { const x = await first(c.db, 'SELECT rate FROM yj_processes WHERE id=?', processId); rate = x ? x.rate : 0; } }
  return { allowed_shortage_bp: p && p.allowed_shortage_bp != null ? p.allowed_shortage_bp : s.default_allowed_shortage_bp, rate, rate_basis: basis };
}
async function defaults(c) {
  const date = V.date(c.q, 'date') || c.today, d = await defaultsFor(c, V.id(c.q, 'jobber_id'), V.id(c.q, 'process_id'));
  if (!canMoney(c.u)) delete d.rate;
  return { ...d, no: await peekNo(c.db, 'job_challan', date), eway_limit: (await c.settings()).eway_limit };
}
async function readHeader(c, b, old) {
  const date = V.date(b, 'date', { req: true }), jobber_id = V.id(b, 'jobber_id', { req: true, label: 'Jobber' });
  const jb = await party(c.db, jobber_id); if (!jb || !jb.is_jobber) throw err(400, 'Choose a party that is a jobber');
  if (!jb.active && !(old && old.jobber_id === jobber_id)) throw err(400, 'This jobber is not active');
  const process_id = V.id(b, 'process_id', { label: 'Process' }), design_id = V.id(b, 'design_id', { label: 'Design' });
  if (process_id && !(await first(c.db, 'SELECT id FROM yj_processes WHERE id=?', process_id))) throw err(400, 'Process not found');
  if (design_id && !(await first(c.db, 'SELECT id FROM yj_designs WHERE id=?', design_id))) throw err(400, 'Design not found');
  const d = await defaultsFor(c, jobber_id, process_id), money = canMoney(c.u);
  const rate = money && b.rate != null && b.rate !== '' ? V.int(b, 'rate', { max: 100000000, label: 'Rate' }) : old ? old.rate : d.rate;
  const rate_basis = money && b.rate_basis ? V.one(b, 'rate_basis', ['grey', 'finish'], { label: 'Rate basis' }) : old ? old.rate_basis : d.rate_basis;
  const allowed_shortage_bp = b.allowed_shortage_bp != null && b.allowed_shortage_bp !== '' ? V.int(b, 'allowed_shortage_bp', { max: 10000, label: 'Allowed Shortage %' }) : old ? old.allowed_shortage_bp : d.allowed_shortage_bp;
  const expected_date = V.date(b, 'expected_date', { label: 'Expected Date' }) || null;
  if (expected_date && expected_date < date) throw err(400, 'Expected Date cannot be before the challan date');
  return { date, jobber_id, process_id, design_id, design_text: V.str(b, 'design_text', { max: 120 }) || null, rate, rate_basis, expected_date, eway_no: V.str(b, 'eway_no', { max: 30, label: 'E-way Bill' }) || null,
    allowed_shortage_bp, vehicle: V.str(b, 'vehicle', { max: 40 }) || null, remarks: V.str(b, 'remarks', { max: 500 }) || null };
}
async function pickRolls(c, b, keepChallanId) {
  const ids = uniq(V.arr(b, 'roll_ids', { req: true, max: 400, label: 'Rolls' }).map(x => V.id({ x }, 'x', { req: true, label: 'Roll' })));
  const rolls = await allIn(c.db, 'SELECT * FROM yj_rolls WHERE id IN (??)', ids), by = new Map(rolls.map(r => [r.id, r]));
  for (const id of ids) { const r = by.get(id); if (!r) throw err(400, 'A roll was not found');
    const mine = keepChallanId && r.status === 'job' && r.job_challan_id === keepChallanId;
    if (!mine && r.status !== 'free') throw err(400, 'Roll ' + r.roll_no + ' is not Free (' + r.status + '). Only Free rolls can go to a jobber.');
    if (r.mtr <= 0) throw err(400, 'Roll ' + r.roll_no + ' has no metres'); }
  return ids.map(id => by.get(id));
}
const ewayWarn = async (c, value, eway) => { const s = await c.settings(); return value > s.eway_limit && !eway ? ['Goods value is above Rs ' + calc.fmtRs(s.eway_limit) + ': E-way Bill No is needed before the goods move.'] : []; };
const rollOut = (c, h, id, no, r, rate) => [
  ins(c, 'yj_job_challan_items', { id: newId('jci'), challan_id: id, roll_id: r.id, mtr: r.mtr, rate }),
  raw(c, "UPDATE yj_rolls SET status='job', job_challan_id=?, booked_order_id=NULL, booked_party_id=NULL, updated_by=?, updated_at=? WHERE id=? AND status='free'", id, c.u.id, c.now, r.id),
  move(c, { date: h.date, item_type: 'roll', item_id: r.id, from: 'finish', to: 'jobber', mtr: r.mtr, quality_id: r.quality_id, party_id: h.jobber_id, ref_type: 'job_challan', ref_id: id, doc_type: 'job_challan', doc_id: id, doc_no: no })];

async function challanCreate(c) {
  need(c, ...STOCK);
  const b = c.body, h = await readHeader(c, b, null); await checkLock(c, h.date);
  const rolls = await pickRolls(c, b, null), id = newId('jc'), sent_mtr = sum(rolls, r => r.mtr), sent_value = sum(rolls, r => calc.amt(r.mtr, r.cost_rate));
  const r = await guarded(() => withNo(c, 'job_challan', h.date, async no => [
    guardIds(c, rolls.map(x => x.id), "(SELECT COUNT(*) FROM yj_rolls WHERE id IN (??) AND status='free')"),
    ins(c, 'yj_job_challans', { id, challan_no: no, ...h, item_count: rolls.length, sent_mtr, sent_value, status: 'open' }),
    rolls.map(x => rollOut(c, h, id, no, x, x.cost_rate)),
    audit(c, { action: 'add', screen: 'Job Out', tbl: 'yj_job_challans', row_id: id, doc_no: no, new: { ...h, rolls: rolls.length, sent_mtr } })]));
  return { id, challan_no: r.no, sent_mtr, roll_count: rolls.length, warnings: await ewayWarn(c, sent_value, h.eway_no) };
}
async function challanEdit(c) {
  need(c, ...STOCK);
  const old = await mustGet(c.db, 'yj_job_challans', c.p.id, 'Job challan'); if (old.cancelled) throw err(409, 'This job challan is cancelled');
  const b = { ...c.body }; if (b.date == null) b.date = old.date; if (b.jobber_id == null) b.jobber_id = old.jobber_id;
  for (const k of ['process_id', 'design_id', 'design_text', 'expected_date', 'eway_no', 'vehicle', 'remarks']) if (b[k] === undefined) b[k] = old[k];
  const h = await readHeader(c, b, old); await checkLock(c, old.date); await checkLock(c, h.date);
  const recN = (await first(c.db, 'SELECT COUNT(*) AS n FROM yj_job_receipts WHERE challan_id=? AND cancelled=0', old.id)).n;
  const items = await itemsOf(c.db, old.id), oldIds = items.map(i => i.roll_id);
  const newRolls = Array.isArray(b.roll_ids) ? await pickRolls(c, b, old.id) : null, newIds = newRolls ? newRolls.map(r => r.id) : oldIds;
  const rollsChanged = newRolls && (newIds.length !== oldIds.length || newIds.some(x => !oldIds.includes(x)));
  const stockChanged = rollsChanged || h.date !== old.date || h.jobber_id !== old.jobber_id;
  if (stockChanged && (recN || old.status !== 'open')) throw err(409, 'Goods have already come back on this challan: date, jobber and rolls cannot be changed');
  if (old.bill_id && (h.rate !== old.rate || h.rate_basis !== old.rate_basis || h.jobber_id !== old.jobber_id)) throw err(409, 'The jobber bill is already entered: rate cannot be changed here');
  const st = []; let sent_mtr = old.sent_mtr, sent_value = old.sent_value, count = old.item_count;
  if (stockChanged) {
    const rolls = newRolls || await allIn(c.db, 'SELECT * FROM yj_rolls WHERE id IN (??)', oldIds), keep = new Map(items.map(i => [i.roll_id, i]));
    const gone = oldIds.filter(x => !newIds.includes(x)), fresh = rolls.filter(r => !keep.has(r.id));
    sent_mtr = sum(rolls, r => r.mtr); sent_value = sum(rolls, r => calc.amt(r.mtr, keep.has(r.id) ? keep.get(r.id).rate : r.cost_rate)); count = rolls.length;
    st.push(guard(c, "(SELECT COUNT(*) FROM yj_job_receipts WHERE challan_id=? AND cancelled=0) = 0 AND (SELECT COUNT(*) FROM yj_job_challans WHERE id=? AND cancelled=0 AND status='open') = 1", old.id, old.id),
      fresh.length ? guardIds(c, fresh.map(x => x.id), "(SELECT COUNT(*) FROM yj_rolls WHERE id IN (??) AND status='free')") : null,
      unmove(c, 'job_challan', old.id), raw(c, 'DELETE FROM yj_job_challan_items WHERE challan_id=?', old.id),
      gone.map(rid => raw(c, "UPDATE yj_rolls SET status='free', job_challan_id=NULL, updated_by=?, updated_at=? WHERE id=? AND status='job' AND job_challan_id=?", c.u.id, c.now, rid, old.id)),
      rolls.map(r => keep.has(r.id)
        ? [ins(c, 'yj_job_challan_items', { id: newId('jci'), challan_id: old.id, roll_id: r.id, mtr: r.mtr, rate: keep.get(r.id).rate }),
          move(c, { date: h.date, item_type: 'roll', item_id: r.id, from: 'finish', to: 'jobber', mtr: r.mtr, quality_id: r.quality_id, party_id: h.jobber_id, ref_type: 'job_challan', ref_id: old.id, doc_type: 'job_challan', doc_id: old.id, doc_no: old.challan_no })]
        : rollOut(c, h, old.id, old.challan_no, r, r.cost_rate)));
  }
  st.push(upd(c, 'yj_job_challans', old.id, { ...h, item_count: count, sent_mtr, sent_value }, 'cancelled = 0'),
    audit(c, { action: 'edit', screen: 'Job Out', tbl: 'yj_job_challans', row_id: old.id, doc_no: old.challan_no, old: { date: old.date, jobber_id: old.jobber_id, rate: old.rate, eway_no: old.eway_no, expected_date: old.expected_date, rolls: old.item_count }, new: { ...h, rolls: count } }));
  await guarded(() => batch(c.db, st));
  return { id: old.id, challan_no: old.challan_no, warnings: await ewayWarn(c, sent_value, h.eway_no) };
}
async function challanCancel(c) {
  need(c, ...STOCK);
  const ch = await mustGet(c.db, 'yj_job_challans', c.p.id, 'Job challan'); if (ch.cancelled) throw err(409, 'This job challan is already cancelled');
  await checkLock(c, ch.date);
  if (ch.bill_id) throw err(409, 'The jobber bill is entered on this challan. Cancel the bill first.');
  if ((await first(c.db, 'SELECT COUNT(*) AS n FROM yj_job_receipts WHERE challan_id=? AND cancelled=0', ch.id)).n || ch.status !== 'open') throw err(409, 'Goods have come back on this challan. Cancel the job receipts first (and reopen it if it is closed).');
  const reason = V.str(c.body, 'reason', { max: 300 });
  await guarded(() => batch(c.db, [
    guard(c, "(SELECT COUNT(*) FROM yj_job_receipts WHERE challan_id=? AND cancelled=0) = 0 AND (SELECT COUNT(*) FROM yj_job_challans WHERE id=? AND cancelled=0 AND status='open' AND bill_id IS NULL) = 1", ch.id, ch.id),
    upd(c, 'yj_job_challans', ch.id, { cancelled: 1 }),
    raw(c, "UPDATE yj_rolls SET status='free', job_challan_id=NULL, updated_by=?, updated_at=? WHERE job_challan_id=? AND status='job'", c.u.id, c.now, ch.id),
    unmove(c, 'job_challan', ch.id),
    audit(c, { action: 'cancel', screen: 'Job Out', tbl: 'yj_job_challans', row_id: ch.id, doc_no: ch.challan_no, old: { sent_mtr: ch.sent_mtr, rolls: ch.item_count }, note: reason })]));
  return { ok: true };
}
async function challanEway(c) {
  need(c, ...STOCK);
  const ch = await mustGet(c.db, 'yj_job_challans', c.p.id, 'Job challan'); if (ch.cancelled) throw err(409, 'This job challan is cancelled');
  const eway_no = V.str(c.body, 'eway_no', { max: 30, label: 'E-way Bill No' }) || null;
  await batch(c.db, [upd(c, 'yj_job_challans', ch.id, { eway_no }), audit(c, { action: 'edit', screen: 'Job Out', tbl: 'yj_job_challans', row_id: ch.id, doc_no: ch.challan_no, old: { eway_no: ch.eway_no }, new: { eway_no }, note: 'E-way Bill' })]);
  return { ok: true, eway_no };
}
// the one stock move that takes a closed challan's balance at the jobber to zero
function closeMove(c, ch, date, sent, received, docId, docNo) {
  const d = sent - received; if (!d) return null;
  const o = { date, item_type: 'roll', item_id: ch.id, mtr: Math.abs(d), party_id: ch.jobber_id, ref_type: 'job_challan', ref_id: ch.id, doc_type: 'job_receipt', doc_id: docId, doc_no: docNo };
  return d > 0 ? move(c, { ...o, from: 'jobber', to: 'shortage' }) : move(c, { ...o, from: null, to: 'jobber' });
}
const lostRolls = (c, ch) => raw(c, "UPDATE yj_rolls SET status='gone', updated_by=?, updated_at=? WHERE job_challan_id=? AND status='job'", c.u.id, c.now, ch.id);
const dnHint = s => (s.dn_amount > 0 ? { amount: s.dn_amount, mtr: s.excess_mtr, short_bp: s.short_bp, allowed_bp: s.allowed_shortage_bp } : null);
async function challanClose(c) {
  need(c, ...STOCK);
  const s = await oneSummary(c, c.p.id); if (s.status === 'closed') throw err(409, 'This job challan is already closed');
  const last = await first(c.db, 'SELECT MAX(date) AS d FROM yj_job_receipts WHERE challan_id=? AND cancelled=0', s.id);
  const date = V.date(c.body, 'date') || c.today; if (date < s.date || (last.d && date < last.d)) throw err(400, 'Close date cannot be before the challan or its last receipt');
  await checkLock(c, date);
  await guarded(() => batch(c.db, [
    guard(c, "(SELECT COUNT(*) FROM yj_job_challans WHERE id=? AND cancelled=0 AND status<>'closed') = 1 AND (SELECT COALESCE(SUM(received_mtr),0) FROM yj_job_receipts WHERE challan_id=? AND cancelled=0) = ?", s.id, s.id, s.received_mtr),
    upd(c, 'yj_job_challans', s.id, { status: 'closed', closed_date: date }), lostRolls(c, s),
    closeMove(c, s, date, s.sent_mtr, s.received_mtr, 'close_' + s.id, s.challan_no),
    audit(c, { action: 'edit', screen: 'Job Receive', tbl: 'yj_job_challans', row_id: s.id, doc_no: s.challan_no, note: 'Closed', new: { closed_date: date, sent_mtr: s.sent_mtr, received_mtr: s.received_mtr } })]));
  const after = await oneSummary(c, s.id);
  return { ok: true, short_mtr: after.short_mtr, short_bp: after.short_bp, over: after.over, debit_note: canMoney(c.u) ? dnHint(after) : null };
}
async function challanReopen(c) {
  need(c, ...STOCK);
  const s = await oneSummary(c, c.p.id); if (s.status !== 'closed') throw err(409, 'This job challan is not closed');
  if (s.bill_id) throw err(409, 'The jobber bill is entered on this challan. Cancel the bill first.');
  if ((await first(c.db, "SELECT COUNT(*) AS n FROM yj_debit_notes WHERE ref_type='job_challan' AND ref_id=? AND cancelled=0", s.id)).n) throw err(409, 'A debit note is raised on this challan. Cancel the debit note first.');
  await checkLock(c, s.closed_date || s.date);
  await batch(c.db, [
    raw(c, "DELETE FROM yj_stock_moves WHERE ref_type='job_challan' AND ref_id=? AND item_id=?", s.id, s.id),
    raw(c, "UPDATE yj_rolls SET status='job', updated_by=?, updated_at=? WHERE job_challan_id=? AND status='gone'", c.u.id, c.now, s.id),
    raw(c, "UPDATE yj_job_receipts SET mode='part', updated_by=?, updated_at=? WHERE challan_id=? AND cancelled=0 AND mode='close'", c.u.id, c.now, s.id),
    upd(c, 'yj_job_challans', s.id, { status: s.receipts ? 'part' : 'open', closed_date: null }),
    audit(c, { action: 'edit', screen: 'Job Receive', tbl: 'yj_job_challans', row_id: s.id, doc_no: s.challan_no, note: 'Reopened' })]);
  return { ok: true };
}
// rolls still lying with jobbers, with days
async function pending(c) {
  const [s, rows] = await Promise.all([c.settings(), all(c.db, `SELECT r.id, r.roll_no, r.quality_id, r.colour_id, r.design_id, i.mtr, i.rate, ch.id AS challan_id, ch.challan_no, ch.date, ch.expected_date, ch.jobber_id, p.name AS jobber_name, pr.name AS process_name
    FROM yj_job_challan_items i JOIN yj_job_challans ch ON ch.id=i.challan_id JOIN yj_rolls r ON r.id=i.roll_id LEFT JOIN yj_parties p ON p.id=ch.jobber_id LEFT JOIN yj_processes pr ON pr.id=ch.process_id
    WHERE ch.cancelled=0 AND ch.status<>'closed' AND r.status='job' AND r.job_challan_id=ch.id ORDER BY ch.date, ch.challan_no, r.roll_no`)]);
  const out = rows.map(r => { const days = calc.daysBetween(r.date, c.today); return { ...r, value: calc.amt(r.mtr, r.rate), days, alert: days >= s.jobwork_alert_days ? 1 : 0, over_limit: days >= s.jobwork_limit_days ? 1 : 0, expected_over: r.expected_date && r.expected_date < c.today ? 1 : 0 }; });
  return { rows: stripMoney(c, out, ['rate', 'value']), alert_days: s.jobwork_alert_days, limit_days: s.jobwork_limit_days };
}

/* ====================== Job Receive ====================== */
async function receiptList(c) {
  const from = V.date(c.q, 'from', { req: true }), to = V.date(c.q, 'to', { req: true });
  // the receipts, the challan figures, the last receipt of each challan and the re-check count are asked for together (one trip)
  const [rows, sums, lastRows, rechk] = await Promise.all([all(c.db, `SELECT r.*, ch.challan_no, ch.jobber_id, ch.status AS challan_status, ch.design_id AS out_design_id, ch.design_text, p.name AS jobber_name,
      (SELECT COALESCE(SUM(x.sent_mtr),0) FROM yj_job_receipt_items x WHERE x.receipt_id=r.id) AS sent_mtr,
      (SELECT GROUP_CONCAT(DISTINCT d.design_no) FROM yj_job_receipt_items x JOIN yj_designs d ON d.id=x.design_id WHERE x.receipt_id=r.id) AS design_nos,
      (SELECT COUNT(*) FROM yj_job_receipt_items x JOIN yj_rolls rl ON rl.id=x.roll_id WHERE x.receipt_id=r.id AND x.recheck=1 AND rl.status='checking') AS recheck_pending
    FROM yj_job_receipts r JOIN yj_job_challans ch ON ch.id=r.challan_id LEFT JOIN yj_parties p ON p.id=ch.jobber_id
    WHERE r.date BETWEEN ? AND ? ORDER BY r.date DESC, r.receipt_no DESC`, from, to),
    jobSummary(c.db, {}),
    all(c.db, 'SELECT challan_id, MAX(created_at) AS t FROM yj_job_receipts WHERE cancelled=0 GROUP BY challan_id'),
    first(c.db, "SELECT COUNT(*) AS n FROM yj_job_receipt_items x JOIN yj_job_receipts r ON r.id=x.receipt_id JOIN yj_rolls rl ON rl.id=x.roll_id WHERE r.cancelled=0 AND x.recheck=1 AND rl.status='checking' AND rl.job_challan_id=r.challan_id")]);
  const sm = new Map(sums.map(s => [s.id, s]));
  const lastOf = new Map(lastRows.map(x => [x.challan_id, x.t]));
  const out = rows.map(r => { const s = sm.get(r.challan_id) || {}; return { ...r, diff_mtr: r.sent_mtr - r.received_mtr, challan_sent_mtr: s.sent_mtr || 0, challan_received_mtr: s.received_mtr || 0, balance_mtr: s.balance_mtr || 0,
    short_mtr: s.short_mtr == null ? null : s.short_mtr, short_bp: s.short_bp == null ? null : s.short_bp, allowed_bp: s.allowed_shortage_bp || 0, over: s.over || 0, is_last: !r.cancelled && lastOf.get(r.challan_id) === r.created_at ? 1 : 0, billed: s.bill_id ? 1 : 0 }; });
  const every = Array.from(sm.values()), closed = every.filter(s => s.status === 'closed' && s.closed_date >= from && s.closed_date <= to), live = out.filter(r => !r.cancelled);
  const kpi = { received_mtr: sum(live, r => r.received_mtr), receipts: live.length, pending_mtr: sum(every.filter(s => s.status !== 'closed'), s => s.balance_mtr), pending_challans: every.filter(s => s.status !== 'closed').length,
    avg_short_bp: closed.length ? Math.round(sum(closed, s => s.short_bp) / closed.length) : null, closed: closed.length, over: closed.filter(s => s.over).length,
    recheck_rolls: rechk.n };
  return { rows: out, kpi };
}
async function receiptGet(c) {
  const r = await mustGet(c.db, 'yj_job_receipts', c.p.id, 'Job receipt'), ch = await mustGet(c.db, 'yj_job_challans', r.challan_id, 'Job challan'), jobber = await party(c.db, ch.jobber_id);
  const items = await all(c.db, `SELECT x.*, rl.roll_no, rl.quality_id, rl.colour_id, rl.status, rl.grade FROM yj_job_receipt_items x LEFT JOIN yj_rolls rl ON rl.id=x.roll_id WHERE x.receipt_id=? ORDER BY rl.roll_no`, r.id);
  const s = ch.cancelled ? null : (await jobSummary(c.db, { id: ch.id }))[0];
  return { receipt: r, challan: stripMoney(c, s || ch, MONEY_KEYS), jobber: jobber ? { id: jobber.id, name: jobber.name, address: jobber.address, city: jobber.city, state: jobber.state, gstin: jobber.gstin, phone: jobber.phone } : null, items };
}
// challans that can still receive goods, with the rolls that are still at the jobber
async function receiptOpen(c) {
  const rows = await jobSummary(c.db, { open: 1 }), id = V.id(c.q, 'challan_id');
  const out = { challans: rows.map(r => ({ id: r.id, challan_no: r.challan_no, date: r.date, jobber_id: r.jobber_id, jobber_name: r.jobber_name, process_name: r.process_name, design_id: r.design_id, design_text: r.design_text, sent_mtr: r.sent_mtr, received_mtr: r.received_mtr, balance_mtr: r.balance_mtr, allowed_shortage_bp: r.allowed_shortage_bp, receipts: r.receipts })) };
  if (id) { const ch = rows.find(r => r.id === id); if (!ch) throw err(409, 'This job challan is closed or cancelled');
    out.rolls = (await itemsOf(c.db, id)).filter(i => i.status === 'job' && i.job_challan_id === id).map(i => ({ roll_id: i.roll_id, roll_no: i.roll_no, quality_id: i.quality_id, colour_id: i.colour_id, design_id: i.design_id, sent_mtr: i.mtr }));
    out.suffix = suffixOf(ch.receipts); out.no = await peekNo(c.db, 'job_receipt', V.date(c.q, 'date') || c.today); }
  return out;
}
async function receiptCreate(c) {
  need(c, ...STOCK);
  const b = c.body, s = await oneSummary(c, V.id(b, 'challan_id', { req: true, label: 'Job Challan' }));
  if (s.status === 'closed') throw err(409, 'This job challan is closed');
  const date = V.date(b, 'date', { req: true }), mode = V.one(b, 'mode', ['part', 'close'], { def: 'part', label: 'Part Receive or Close' });
  if (date < s.date) throw err(400, 'Receive date cannot be before the job challan date (' + calc.dmy(s.date) + ')');
  await checkLock(c, date);
  const godown_id = V.id(b, 'godown_id', { label: 'Godown' }), rack_id = V.id(b, 'rack_id', { label: 'Rack' });
  if (godown_id && !(await first(c.db, 'SELECT id FROM yj_godowns WHERE id=?', godown_id))) throw err(400, 'Godown not found');
  if (rack_id && !(await first(c.db, 'SELECT id FROM yj_racks WHERE id=?', rack_id))) throw err(400, 'Rack not found');
  const lines = V.arr(b, 'lines', { req: true, max: 400, label: 'Rolls' }), items = await itemsOf(c.db, s.id), by = new Map(items.map(i => [i.roll_id, i])), seen = new Set(), warnings = [], rows = [];
  const designs = new Set((await all(c.db, 'SELECT id FROM yj_designs')).map(d => d.id));
  for (const l of lines) {
    const rid = V.id(l, 'roll_id', { req: true, label: 'Roll' }), it = by.get(rid); if (!it) throw err(400, 'A roll is not on this job challan');
    if (seen.has(rid)) throw err(400, 'Roll ' + it.roll_no + ' is entered twice'); seen.add(rid);
    if (it.status !== 'job' || it.job_challan_id !== s.id) throw err(409, 'Roll ' + it.roll_no + ' has already come back');
    const mtr = V.int(l, 'mtr', { req: true, min: 1, max: 100000000, label: 'Mtr of roll ' + it.roll_no }), design_id = V.id(l, 'design_id', { label: 'Design' }) || s.design_id || it.design_id || null;
    if (design_id && !designs.has(design_id)) throw err(400, 'Design not found');
    if (mtr > it.mtr) warnings.push('Roll ' + it.roll_no + ': received ' + calc.fmtMtr(mtr) + ' is more than sent ' + calc.fmtMtr(it.mtr));
    rows.push({ it, mtr, design_id, recheck: V.bool(l, 'recheck') });
  }
  const id = newId('jr'), received = sum(rows, r => r.mtr), total = s.received_mtr + received, suffix = suffixOf(s.receipts), full = s.sent_mtr - total;
  if (mode === 'part' && rows.length === items.filter(i => i.status === 'job').length) warnings.push('Every roll has come back: close the challan so that shortage is counted.');
  const before = await recItemsOf(c.db, s.id), extra = await extraOf(c, s.id), full_rolls = await allIn(c.db, 'SELECT id, design_id, cost_rate, godown_id, rack_id, finish_date, mtr FROM yj_rolls WHERE id IN (??)', rows.map(r => r.it.roll_id)), rb = new Map(full_rolls.map(r => [r.id, r]));
  const r = await guarded(() => withNo(c, 'job_receipt', date, async no => [
    guard(c, "(SELECT COUNT(*) FROM yj_job_challans WHERE id=? AND cancelled=0 AND status<>'closed') = 1 AND (SELECT COUNT(*) FROM yj_job_receipts WHERE challan_id=? AND cancelled=0) = ?", s.id, s.id, s.receipts),
    guardIds(c, rows.map(x => x.it.roll_id), "(SELECT COUNT(*) FROM yj_rolls WHERE id IN (??) AND status='job' AND job_challan_id=?)", s.id),
    ins(c, 'yj_job_receipts', { id, receipt_no: no, challan_id: s.id, suffix, date, jobber_challan_no: V.str(b, 'jobber_challan_no', { max: 40 }) || null, mode, godown_id, rack_id, roll_count: rows.length, received_mtr: received,
      recheck: rows.some(x => x.recheck) ? 1 : 0, checked: 0, remarks: V.str(b, 'remarks', { max: 500 }) || null }),
    rows.map(x => { const p = rb.get(x.it.roll_id); return [
      ins(c, 'yj_job_receipt_items', { id: newId('jri'), receipt_id: id, roll_id: x.it.roll_id, sent_mtr: x.it.mtr, mtr: x.mtr, shortage_mtr: Math.max(0, x.it.mtr - x.mtr), design_id: x.design_id, recheck: x.recheck }),
      ins(c, 'yj_job_roll_prev', { id: newId('jrp'), receipt_id: id, roll_id: p.id, mtr: p.mtr, design_id: p.design_id, cost_rate: p.cost_rate, godown_id: p.godown_id, rack_id: p.rack_id, finish_date: p.finish_date }),
      raw(c, "UPDATE yj_rolls SET status=?, mtr=?, design_id=?, godown_id=COALESCE(?, godown_id), rack_id=CASE WHEN ? IS NULL THEN rack_id ELSE ? END, finish_date=?, updated_by=?, updated_at=? WHERE id=? AND status='job' AND job_challan_id=?",
        x.recheck ? 'checking' : 'free', x.mtr, x.design_id, godown_id, godown_id || rack_id, rack_id, date, c.u.id, c.now, p.id, s.id),
      move(c, { date, item_type: 'roll', item_id: p.id, from: 'jobber', to: 'finish', mtr: x.mtr, quality_id: x.it.quality_id, party_id: s.jobber_id, ref_type: 'job_challan', ref_id: s.id, doc_type: 'job_receipt', doc_id: id, doc_no: no })]; }),
    costStmts(c, s.id, items, before.concat(rows.map(x => ({ roll_id: x.it.roll_id, mtr: x.mtr }))), extra),
    mode === 'close' ? [lostRolls(c, s), closeMove(c, s, date, s.sent_mtr, total, id, no)] : null,
    upd(c, 'yj_job_challans', s.id, mode === 'close' ? { status: 'closed', closed_date: date } : { status: 'part' }),
    audit(c, { action: 'add', screen: 'Job Receive', tbl: 'yj_job_receipts', row_id: id, doc_no: no, new: { challan_no: s.challan_no, mode, rolls: rows.length, received_mtr: received } })]));
  const after = await oneSummary(c, s.id);
  return { id, receipt_no: r.no, suffix, received_mtr: received, total_received_mtr: total, balance_mtr: mode === 'close' ? 0 : full, status: after.status, short_mtr: after.short_mtr, short_bp: after.short_bp, over: after.over,
    debit_note: canMoney(c.u) ? dnHint(after) : null, recheck: rows.some(x => x.recheck) ? 1 : 0, warnings };
}
async function receiptEdit(c) {
  need(c, ...STOCK);
  const r = await mustGet(c.db, 'yj_job_receipts', c.p.id, 'Job receipt'); if (r.cancelled) throw err(409, 'This job receipt is cancelled');
  await checkLock(c, r.date);
  const set = { jobber_challan_no: c.body.jobber_challan_no === undefined ? r.jobber_challan_no : V.str(c.body, 'jobber_challan_no', { max: 40 }) || null, remarks: c.body.remarks === undefined ? r.remarks : V.str(c.body, 'remarks', { max: 500 }) || null };
  await batch(c.db, [upd(c, 'yj_job_receipts', r.id, set), audit(c, { action: 'edit', screen: 'Job Receive', tbl: 'yj_job_receipts', row_id: r.id, doc_no: r.receipt_no, old: { jobber_challan_no: r.jobber_challan_no, remarks: r.remarks }, new: set })]);
  return { ok: true };
}
async function receiptCancel(c) {
  need(c, ...STOCK);
  const r = await mustGet(c.db, 'yj_job_receipts', c.p.id, 'Job receipt'); if (r.cancelled) throw err(409, 'This job receipt is already cancelled');
  const ch = await mustGet(c.db, 'yj_job_challans', r.challan_id, 'Job challan'); await checkLock(c, r.date);
  if (ch.bill_id) throw err(409, 'The jobber bill is entered on this challan. Cancel the bill first.');
  if (r.checked) throw err(409, 'These rolls are already re-checked. The receipt cannot be cancelled.');
  const last = await first(c.db, 'SELECT id FROM yj_job_receipts WHERE challan_id=? AND cancelled=0 ORDER BY created_at DESC, receipt_no DESC LIMIT 1', ch.id);
  if (!last || last.id !== r.id) throw err(409, 'Only the last receipt of a challan can be cancelled. Cancel the later one first.');
  if (ch.status === 'closed' && r.mode !== 'close') throw err(409, 'The challan was closed after this receipt. Reopen the challan first.');
  if ((await first(c.db, "SELECT COUNT(*) AS n FROM yj_debit_notes WHERE ref_type='job_challan' AND ref_id=? AND cancelled=0", ch.id)).n) throw err(409, 'A debit note is raised on this challan. Cancel the debit note first.');
  const lines = await all(c.db, 'SELECT x.roll_id, rl.roll_no, rl.status, rl.job_challan_id FROM yj_job_receipt_items x JOIN yj_rolls rl ON rl.id=x.roll_id WHERE x.receipt_id=?', r.id);
  for (const l of lines) if (!['free', 'checking'].includes(l.status) || l.job_challan_id !== ch.id) throw err(409, 'Roll ' + l.roll_no + ' has moved on (' + l.status + '). The receipt cannot be cancelled.');
  if ((await allIn(c.db, 'SELECT l.id FROM yj_checking_lines l JOIN yj_checkings k ON k.id=l.checking_id WHERE k.cancelled=0 AND k.job_receipt_id=? AND l.roll_id IN (??)', lines.map(l => l.roll_id), r.id)).length) throw err(409, 'These rolls are already re-checked. The receipt cannot be cancelled.');
  const prev = await all(c.db, 'SELECT * FROM yj_job_roll_prev WHERE receipt_id=?', r.id), items = await itemsOf(c.db, ch.id), left = (await recItemsOf(c.db, ch.id)).filter(x => x.receipt_id !== r.id), reason = V.str(c.body, 'reason', { max: 300 });
  const remaining = (await first(c.db, 'SELECT COUNT(*) AS n FROM yj_job_receipts WHERE challan_id=? AND cancelled=0 AND id<>?', ch.id, r.id)).n, extra = await extraOf(c, ch.id);
  await guarded(() => batch(c.db, [
    guardIds(c, lines.map(l => l.roll_id), "(SELECT COUNT(*) FROM yj_rolls WHERE id IN (??) AND status IN ('free','checking') AND job_challan_id=?)", ch.id),
    guard(c, '(SELECT COUNT(*) FROM yj_job_challans WHERE id=? AND bill_id IS NULL) = 1', ch.id),
    upd(c, 'yj_job_receipts', r.id, { cancelled: 1 }, 'cancelled = 0'),
    prev.map(p => raw(c, "UPDATE yj_rolls SET status='job', mtr=?, design_id=?, cost_rate=?, godown_id=?, rack_id=?, finish_date=?, updated_by=?, updated_at=? WHERE id=? AND job_challan_id=?", p.mtr, p.design_id, p.cost_rate, p.godown_id, p.rack_id, p.finish_date, c.u.id, c.now, p.roll_id, ch.id)),
    raw(c, 'DELETE FROM yj_job_roll_prev WHERE receipt_id=?', r.id),
    unmove(c, 'job_receipt', r.id),
    ch.status === 'closed' ? raw(c, "UPDATE yj_rolls SET status='job', updated_by=?, updated_at=? WHERE job_challan_id=? AND status='gone'", c.u.id, c.now, ch.id) : null,
    upd(c, 'yj_job_challans', ch.id, { status: remaining ? 'part' : 'open', closed_date: null }),
    costStmts(c, ch.id, items, left, extra),
    audit(c, { action: 'cancel', screen: 'Job Receive', tbl: 'yj_job_receipts', row_id: r.id, doc_no: r.receipt_no, old: { received_mtr: r.received_mtr, rolls: r.roll_count, mode: r.mode }, note: reason })]));
  return { ok: true };
}
// Send to Re-check: the rolls of a receipt that are still Free wait for checking again
async function receiptRecheck(c) {
  need(c, ...STOCK);
  const r = await mustGet(c.db, 'yj_job_receipts', c.p.id, 'Job receipt'); if (r.cancelled) throw err(409, 'This job receipt is cancelled');
  const want = Array.isArray(c.body.roll_ids) ? c.body.roll_ids.map(String) : null;
  const lines = (await all(c.db, 'SELECT x.id, x.roll_id, rl.status, rl.job_challan_id FROM yj_job_receipt_items x JOIN yj_rolls rl ON rl.id=x.roll_id WHERE x.receipt_id=?', r.id)).filter(l => l.status === 'free' && l.job_challan_id === r.challan_id && (!want || want.includes(l.roll_id)));
  if (!lines.length) throw err(409, 'No Free roll of this receipt is left to send for re-check');
  await batch(c.db, [lines.map(l => [raw(c, "UPDATE yj_rolls SET status='checking', updated_by=?, updated_at=? WHERE id=? AND status='free' AND job_challan_id=?", c.u.id, c.now, l.roll_id, r.challan_id), upd(c, 'yj_job_receipt_items', l.id, { recheck: 1 })]),
    upd(c, 'yj_job_receipts', r.id, { recheck: 1, checked: 0 }), audit(c, { action: 'edit', screen: 'Job Receive', tbl: 'yj_job_receipts', row_id: r.id, doc_no: r.receipt_no, note: 'Sent to re-check: ' + lines.length + ' rolls' })]);
  return { ok: true, rolls: lines.length };
}

/* ====================== Jobber Bills ====================== */
const BILL_READ = ['owner', 'accountant', 'sales', 'viewer'];
const billRows = (db, where, ...a) => all(db, `SELECT b.*, p.name AS jobber_name, p.phone AS jobber_phone, p.msme AS msme, ob.id AS open_bill_id, ob.amount AS payable,
    COALESCE((SELECT SUM(a.amount) FROM yj_allocs a WHERE a.bill_id=ob.id AND a.kind<>'debit_note'),0) AS paid,
    COALESCE((SELECT SUM(a.amount) FROM yj_allocs a WHERE a.bill_id=ob.id),0) AS adjusted,
    (SELECT GROUP_CONCAT(ch.challan_no, ', ') FROM yj_purchase_bill_links l JOIN yj_job_challans ch ON ch.id=l.ref_id WHERE l.bill_id=b.id AND l.ref_type='job_challan') AS challan_nos
  FROM yj_purchase_bills b LEFT JOIN yj_parties p ON p.id=b.party_id LEFT JOIN yj_bills ob ON ob.doc_type='jobber_bill' AND ob.doc_id=b.id
  WHERE b.type='jobber' AND ${where} ORDER BY b.bill_date DESC, b.created_at DESC`, ...a);
const payState = r => { const pend = (r.payable || 0) - (r.adjusted || 0); return { ...r, pending: r.cancelled ? 0 : Math.max(0, pend), pay_status: r.cancelled ? 'Cancelled' : pend <= 0 ? 'Paid' : r.paid > 0 ? 'Part Paid' : 'Unpaid' }; };
async function billList(c) {
  need(c, ...BILL_READ);
  const from = V.date(c.q, 'from', { req: true }), to = V.date(c.q, 'to', { req: true });
  // the bills, the challan figures, what is still to pay and the debit notes already made are asked for together (one trip)
  const [bills, sumsAll, pay, sumsClosed, dnRows] = await Promise.all([billRows(c.db, 'b.bill_date BETWEEN ? AND ?', from, to), jobSummary(c.db, {}),
    first(c.db, "SELECT COALESCE(SUM(b.amount - COALESCE((SELECT SUM(a.amount) FROM yj_allocs a WHERE a.bill_id=b.id),0)),0) AS p FROM yj_bills b WHERE b.doc_type='jobber_bill' AND b.cancelled=0"),
    jobSummary(c.db, { status: 'closed' }),
    all(c.db, "SELECT DISTINCT ref_id FROM yj_debit_notes WHERE ref_type='job_challan' AND cancelled=0")]);
  const rows = bills.map(payState), live = rows.filter(r => !r.cancelled);
  const unbilled = sumsAll.filter(s => !s.bill_id);
  const hints = unbilled.concat(sumsClosed.filter(s => s.bill_id)).filter(s => s.dn_amount > 0);
  const dnDone = new Set(dnRows.map(x => x.ref_id));
  return { rows, kpi: { total: sum(live, r => r.total), count: live.length, unbilled: unbilled.length, unbilled_mtr: sum(unbilled, s => s.sent_mtr), tds: sum(live, r => r.tds), dn: sum(live, r => r.dn_amount), payable: pay.p },
    suggestions: hints.filter(s => !dnDone.has(s.id)).map(s => ({ challan_id: s.id, challan_no: s.challan_no, jobber_id: s.jobber_id, jobber_name: s.jobber_name, short_mtr: s.short_mtr, short_bp: s.short_bp, allowed_bp: s.allowed_shortage_bp, excess_mtr: s.excess_mtr, amount: s.dn_amount })) };
}
async function billGet(c) {
  need(c, ...BILL_READ);
  const row = (await billRows(c.db, 'b.id=?', c.p.id)).map(payState)[0]; if (!row) throw err(404, 'Jobber bill not found');
  const links = await all(c.db, `SELECT l.*, ch.challan_no, ch.date AS challan_date, ch.sent_mtr, ch.status FROM yj_purchase_bill_links l LEFT JOIN yj_job_challans ch ON ch.id=l.ref_id WHERE l.bill_id=? AND l.ref_type='job_challan' ORDER BY ch.challan_no`, row.id);
  const dns = await all(c.db, 'SELECT id, dn_no, date, kind, total, status FROM yj_debit_notes WHERE bill_id=? AND cancelled=0 ORDER BY date', row.id);
  const payments = row.open_bill_id ? await all(c.db, 'SELECT date, kind, amount, src_no FROM yj_allocs WHERE bill_id=? ORDER BY date', row.open_bill_id) : [];
  const gl = await all(c.db, "SELECT g.ledger_id, l.name AS ledger_name, g.party_id, g.dr, g.cr FROM yj_gl g LEFT JOIN yj_ledgers l ON l.id=g.ledger_id WHERE g.src_type='purchase_bill' AND g.src_id=? ORDER BY g.cr, g.dr DESC", row.id);
  const jobber = await party(c.db, row.party_id);
  return { bill: row, links, debit_notes: dns, payments, gl, jobber: jobber ? { id: jobber.id, name: jobber.name, address: jobber.address, city: jobber.city, state: jobber.state, gstin: jobber.gstin, pan: jobber.pan, phone: jobber.phone } : null };
}
// challans of a jobber that have no bill yet, and the open debit notes that can be taken off a bill
async function billUnbilled(c) {
  need(c, ...BILL_READ);
  const jobber_id = V.id(c.q, 'jobber_id'), keep = V.id(c.q, 'bill_id');
  const rows = (await jobSummary(c.db, jobber_id ? { jobber_id } : {})).filter(s => !s.bill_id || (keep && s.bill_id === keep));
  const dnDone = new Set((await all(c.db, "SELECT DISTINCT ref_id FROM yj_debit_notes WHERE ref_type='job_challan' AND cancelled=0")).map(x => x.ref_id));
  const dns = jobber_id ? await all(c.db, "SELECT id, dn_no, date, kind, reason, ref_type, ref_id, total, bill_id FROM yj_debit_notes WHERE party_id=? AND cancelled=0 AND ((bill_id IS NULL AND status='open') OR bill_id=?) ORDER BY date", jobber_id, keep || '') : [];
  const p = jobber_id ? await party(c.db, jobber_id) : null, s = await c.settings();
  return { challans: rows.map(r => ({ id: r.id, challan_no: r.challan_no, date: r.date, jobber_id: r.jobber_id, jobber_name: r.jobber_name, process_id: r.process_id, process_name: r.process_name, status: r.status, sent_mtr: r.sent_mtr, received_mtr: r.received_mtr, rate: r.rate, rate_basis: r.rate_basis,
      short_mtr: r.short_mtr, short_bp: r.short_bp, dn_suggest: r.dn_amount > 0 && !dnDone.has(r.id) ? r.dn_amount : 0, excess_mtr: r.excess_mtr })),
    debit_notes: dns, jobber: p ? { id: p.id, credit_days: p.credit_days || 0, msme: p.msme || 0, tds_section: p.tds_section || s.tds_job_section, state_code: p.state_code } : null };
}
/* every number of a jobber bill, from what the user typed. Used by the preview and by save, so the popup and the books agree. */
async function billCalc(c, b, old) {
  const party_id = V.id(b, 'jobber_id', { req: true, label: 'Jobber' }), jb = await party(c.db, party_id); if (!jb || !jb.is_jobber) throw err(400, 'Choose a party that is a jobber');
  const bill_date = V.date(b, 'bill_date', { req: true, label: 'Bill Date' }), basis = V.one(b, 'basis', ['grey', 'finish'], { def: 'grey', label: 'Basis' });
  const rate = V.int(b, 'rate', { req: true, min: 1, max: 100000000, label: 'Rate' }), gst_bp = V.int(b, 'gst_bp', { def: 500, max: 2800, label: 'GST %' });
  const round_off = V.int(b, 'round_off', { min: -99, max: 99, def: 0, label: 'Round off' });
  const want = V.arr(b, 'links', { req: true, max: 100, label: 'Job Challans' }), sm = new Map((await jobSummary(c.db, { jobber_id: party_id })).map(s => [s.id, s])), seen = new Set(), links = [];
  for (const l of want) {
    const cid = V.id(l, 'challan_id', { req: true, label: 'Job Challan' }), s = sm.get(cid); if (!s) throw err(400, 'A job challan was not found for this jobber');
    if (seen.has(cid)) throw err(400, 'Challan ' + s.challan_no + ' is linked twice'); seen.add(cid);
    if (s.bill_id && !(old && s.bill_id === old.id)) throw err(409, 'Challan ' + s.challan_no + ' is already billed. A challan cannot be billed twice.');
    const max = basis === 'grey' ? s.sent_mtr : s.received_mtr; if (max <= 0) throw err(400, 'Challan ' + s.challan_no + ': nothing has been received yet, so it cannot be billed on received metres');
    const mtr = l.mtr == null || l.mtr === '' ? max : V.int(l, 'mtr', { min: 1, label: 'Mtr of ' + s.challan_no });
    if (mtr > max) throw err(400, 'Challan ' + s.challan_no + ': billed ' + calc.fmtMtr(mtr) + ' mtr is more than the ' + (basis === 'grey' ? 'sent' : 'received') + ' ' + calc.fmtMtr(max) + ' mtr');
    if (bill_date < s.date) throw err(400, 'Bill Date is before the date of challan ' + s.challan_no);
    links.push({ challan_id: cid, challan_no: s.challan_no, max_mtr: max, mtr, rate, amount: calc.amt(mtr, rate) });
  }
  const mtr = sum(links, l => l.mtr), taxable = sum(links, l => l.amount), g = await gstFor(c, party_id, taxable, gst_bp), total = taxable + g.tax + round_off, s = await c.settings();
  let t = { applies: false, section: '', bp: 0, amount: 0, pan: '' };
  if (!V.bool(b, 'no_tds')) t = await tdsFor(c, { party_id, section: jb.tds_section || s.tds_job_section, base: taxable, date: bill_date, exclude_src_id: old ? old.id : '' });
  const tds = t.applies ? t.amount : 0;
  const dnIds = uniq(V.arr(b, 'dn_ids', { max: 50, label: 'Debit notes' }).map(x => V.id({ x }, 'x', { req: true, label: 'Debit note' })));
  const dns = dnIds.length ? await allIn(c.db, 'SELECT * FROM yj_debit_notes WHERE id IN (??)', dnIds) : [];
  if (dns.length !== dnIds.length) throw err(400, 'A debit note was not found');
  for (const d of dns) { if (d.party_id !== party_id || d.cancelled) throw err(400, 'Debit note ' + d.dn_no + ' is not of this jobber');
    if (d.bill_id && !(old && d.bill_id === old.id)) throw err(409, 'Debit note ' + d.dn_no + ' is already adjusted in another bill'); if (d.total <= 0) throw err(400, 'Debit note ' + d.dn_no + ' has no amount'); }
  const dn_amount = sum(dns, d => d.total), net_payable = total - tds - dn_amount;
  if (net_payable < 0) throw err(400, 'Debit notes (Rs ' + calc.fmtRs(dn_amount) + ') are more than the bill. Take off fewer debit notes.');
  let credit_days = b.credit_days == null || b.credit_days === '' ? (jb.credit_days || 0) : V.int(b, 'credit_days', { max: 720, label: 'Credit days' }); const warnings = [];
  if (jb.msme) { const cap = jb.msme_agreement ? s.msme_days : s.msme_days_no_agreement; if (credit_days > cap) { credit_days = cap; } warnings.push('MSME jobber: this bill must be paid within ' + cap + ' days (by ' + calc.dmy(calc.dueDate(bill_date, cap)) + ').'); }
  if (!t.applies && !V.bool(b, 'no_tds') && t.section) warnings.push('TDS ' + t.section + ' is not cut: the bill and the year total are below the limit.');
  if (t.applies && !t.pan) warnings.push('PAN of this jobber is missing: check the TDS rate.');
  return { party_id, jobber_name: jb.name, bill_date, basis, rate, gst_bp, hsn: V.str(b, 'hsn', { max: 12 }) || null, links, mtr, taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, tax: g.tax, inter: g.inter ? 1 : 0, round_off, total,
    tds_section: tds ? t.section : null, tds_bp: tds ? t.bp : 0, tds, tds_pan: t.pan || '', tds_base: taxable, dns: dns.map(d => ({ id: d.id, dn_no: d.dn_no, total: d.total })), dn_amount, net_payable, credit_days, due_date: calc.dueDate(bill_date, credit_days), warnings };
}
async function billPreview(c) { need(c, ...MONEY); const old = c.body.id ? await first(c.db, "SELECT * FROM yj_purchase_bills WHERE id=? AND type='jobber'", String(c.body.id)) : null; return { calc: await billCalc(c, c.body, old) }; }
const billRow = (k, b, file) => ({ type: 'jobber', party_id: k.party_id, bill_no: V.str(b, 'bill_no', { req: true, max: 40, label: 'Bill No' }), bill_date: k.bill_date, basis: k.basis, mtr: k.mtr, rate: k.rate, hsn: k.hsn, gst_bp: k.gst_bp, taxable: k.taxable, cgst: k.cgst, sgst: k.sgst, igst: k.igst,
  round_off: k.round_off, total: k.total, tds_section: k.tds_section, tds_bp: k.tds_bp, tds: k.tds, dn_amount: k.dn_amount, net_payable: k.net_payable, credit_days: k.credit_days, due_date: k.due_date, scan_file: file, remarks: V.str(b, 'remarks', { max: 500 }) || null });
// the postings of a jobber bill (everything except the yj_purchase_bills / yj_bills rows themselves)
function billPostings(c, id, row, k, openBillId) {
  return [
    k.links.map(l => [ins(c, 'yj_purchase_bill_links', { id: newId('pbl'), bill_id: id, ref_type: 'job_challan', ref_id: l.challan_id, mtr: l.mtr, rate: l.rate, amount: l.amount }),
      raw(c, 'UPDATE yj_job_challans SET bill_id=?, updated_by=?, updated_at=? WHERE id=? AND (bill_id IS NULL OR bill_id=?)', id, c.u.id, c.now, l.challan_id, id),
      costItem(c, { date: row.bill_date, ref_type: 'job_challan', ref_id: l.challan_id, kind: 'job', amount: l.amount, src_type: 'purchase_bill', src_id: id, note: 'Jobber bill ' + row.bill_no })]),
    post(c, { date: row.bill_date, vtype: 'Job Bill', vno: row.bill_no, src_type: 'purchase_bill', src_id: id, narration: 'Job charges: ' + k.links.map(l => l.challan_no).join(', '), lines: [
      { ledger: LED.JOB, dr: k.taxable }, { ledger: LED.CGST_IN, dr: k.cgst }, { ledger: LED.SGST_IN, dr: k.sgst }, { ledger: LED.IGST_IN, dr: k.igst },
      { ledger: LED.ROUND_OFF, dr: k.round_off > 0 ? k.round_off : 0, cr: k.round_off < 0 ? -k.round_off : 0 },
      { ledger: LED.CREDITORS, party: k.party_id, cr: k.total - k.tds }, { ledger: LED.TDS_PAYABLE, cr: k.tds, narration: k.tds ? 'TDS ' + k.tds_section + ' on ' + row.bill_no : null }] }),
    k.tds > 0 ? tdsEntry(c, { date: row.bill_date, direction: 'payable', section: k.tds_section, party_id: k.party_id, pan: k.tds_pan, base: k.tds_base, rate_bp: k.tds_bp, amount: k.tds, src_type: 'purchase_bill', src_id: id, doc_no: row.bill_no }) : null,
    k.dns.map(d => [raw(c, "UPDATE yj_debit_notes SET bill_id=?, status='adjusted', updated_by=?, updated_at=? WHERE id=? AND cancelled=0 AND (bill_id IS NULL OR bill_id=?)", id, c.u.id, c.now, d.id, id),
      alloc(c, { bill_id: openBillId, date: row.bill_date, kind: 'debit_note', amount: d.total, src_type: 'debit_note', src_id: d.id, src_no: d.dn_no })])];
}
const billUnpost = (c, id, openBillId) => [
  unpost(c, 'purchase_bill', id), untds(c, 'purchase_bill', id), uncost(c, 'purchase_bill', id),
  raw(c, "DELETE FROM yj_purchase_bill_links WHERE bill_id=?", id),
  raw(c, 'UPDATE yj_job_challans SET bill_id=NULL, updated_by=?, updated_at=? WHERE bill_id=?', c.u.id, c.now, id),
  raw(c, "UPDATE yj_debit_notes SET bill_id=NULL, status='open', updated_by=?, updated_at=? WHERE bill_id=?", c.u.id, c.now, id),
  openBillId ? raw(c, "DELETE FROM yj_allocs WHERE bill_id=? AND kind='debit_note'", openBillId) : null];
// cost of the rolls of every touched challan, as it will be once this batch is through. add: Map(challan id -> job charge of this bill)
async function recostAll(c, challanIds, billId, add) {
  const out = [];
  for (const cid of uniq(challanIds)) out.push(costStmts(c, cid, await itemsOf(c.db, cid), await recItemsOf(c.db, cid), (await extraOf(c, cid, billId)) + ((add && add.get(cid)) || 0)));
  return out;
}
async function scanOf(c, b, old) { const f = b.scan_file === undefined ? (old ? old.scan_file : null) : V.id(b, 'scan_file', { label: 'Scan' }); if (f && !(await first(c.db, 'SELECT id FROM yj_files WHERE id=?', f))) throw err(400, 'Scan file not found'); return f || null; }
async function billCreate(c) {
  need(c, ...MONEY);
  const b = c.body, k = await billCalc(c, b, null); await checkLock(c, k.bill_date);
  const id = newId('pb'), row = billRow(k, b, await scanOf(c, b, null));
  if (await first(c.db, "SELECT id FROM yj_purchase_bills WHERE party_id=? AND LOWER(bill_no)=LOWER(?) AND type='jobber' AND cancelled=0", k.party_id, row.bill_no)) throw err(409, 'Bill no ' + row.bill_no + ' is already entered for this jobber');
  const ob = bill(c, { side: 'P', party_id: k.party_id, doc_type: 'jobber_bill', doc_id: id, doc_no: row.bill_no, doc_date: k.bill_date, credit_days: k.credit_days, amount: k.total - k.tds, itc: k.tax });
  await guarded(async () => batch(c.db, [
    guardIds(c, k.links.map(l => l.challan_id), '(SELECT COUNT(*) FROM yj_job_challans WHERE id IN (??) AND cancelled=0 AND bill_id IS NULL)'),
    k.dns.length ? guardIds(c, k.dns.map(d => d.id), '(SELECT COUNT(*) FROM yj_debit_notes WHERE id IN (??) AND cancelled=0 AND bill_id IS NULL)') : null,
    ins(c, 'yj_purchase_bills', { id, ...row }), ob.stmt, billPostings(c, id, row, k, ob.id),
    await recostAll(c, k.links.map(l => l.challan_id), id, new Map(k.links.map(l => [l.challan_id, l.amount]))),
    audit(c, { action: 'add', screen: 'Jobber Bills', tbl: 'yj_purchase_bills', row_id: id, doc_no: row.bill_no, new: { jobber: k.jobber_name, mtr: k.mtr, rate: k.rate, taxable: k.taxable, total: k.total, tds: k.tds, dn_amount: k.dn_amount, net_payable: k.net_payable, challans: k.links.map(l => l.challan_no) } })]));
  return { id, bill_no: row.bill_no, open_bill_id: ob.id, total: k.total, tds: k.tds, net_payable: k.net_payable, due_date: k.due_date, warnings: k.warnings };
}
async function billLoad(c) {
  const old = await first(c.db, "SELECT * FROM yj_purchase_bills WHERE id=? AND type='jobber'", c.p.id); if (!old) throw err(404, 'Jobber bill not found');
  if (old.cancelled) throw err(409, 'This jobber bill is cancelled');
  const ob = await first(c.db, "SELECT * FROM yj_bills WHERE doc_type='jobber_bill' AND doc_id=?", old.id);
  if (ob && (await first(c.db, "SELECT COUNT(*) AS n FROM yj_allocs WHERE bill_id=? AND kind<>'debit_note'", ob.id)).n) throw err(409, 'A payment is already adjusted against this bill. Cancel the payment first.');
  const oldLinks = await all(c.db, "SELECT ref_id FROM yj_purchase_bill_links WHERE bill_id=? AND ref_type='job_challan'", old.id);
  return { old, ob, oldChallans: oldLinks.map(l => l.ref_id) };
}
async function billEdit(c) {
  need(c, ...MONEY);
  const { old, ob, oldChallans } = await billLoad(c), b = c.body; await checkLock(c, old.bill_date);
  const k = await billCalc(c, b, old); await checkLock(c, k.bill_date);
  const row = billRow(k, b, await scanOf(c, b, old));
  if (await first(c.db, "SELECT id FROM yj_purchase_bills WHERE party_id=? AND LOWER(bill_no)=LOWER(?) AND type='jobber' AND cancelled=0 AND id<>?", k.party_id, row.bill_no, old.id)) throw err(409, 'Bill no ' + row.bill_no + ' is already entered for this jobber');
  const nb = ob ? null : bill(c, { side: 'P', party_id: k.party_id, doc_type: 'jobber_bill', doc_id: old.id, doc_no: row.bill_no, doc_date: k.bill_date, credit_days: k.credit_days, amount: k.total - k.tds, itc: k.tax }), obId = ob ? ob.id : nb.id;
  await guarded(async () => batch(c.db, [
    ob ? guard(c, "(SELECT COUNT(*) FROM yj_allocs WHERE bill_id=? AND kind<>'debit_note') = 0", ob.id) : null,
    billUnpost(c, old.id, ob && ob.id),
    guardIds(c, k.links.map(l => l.challan_id), '(SELECT COUNT(*) FROM yj_job_challans WHERE id IN (??) AND cancelled=0 AND bill_id IS NULL)'),
    upd(c, 'yj_purchase_bills', old.id, row, 'cancelled = 0'),
    ob ? upd(c, 'yj_bills', ob.id, { party_id: k.party_id, doc_no: row.bill_no, doc_date: k.bill_date, credit_days: k.credit_days, due_date: k.due_date, amount: k.total - k.tds, itc: k.tax }) : nb.stmt,
    billPostings(c, old.id, row, k, obId),
    await recostAll(c, oldChallans.concat(k.links.map(l => l.challan_id)), old.id, new Map(k.links.map(l => [l.challan_id, l.amount]))),
    audit(c, { action: 'edit', screen: 'Jobber Bills', tbl: 'yj_purchase_bills', row_id: old.id, doc_no: row.bill_no, old: { bill_no: old.bill_no, bill_date: old.bill_date, mtr: old.mtr, rate: old.rate, total: old.total, tds: old.tds, net_payable: old.net_payable }, new: { mtr: k.mtr, rate: k.rate, total: k.total, tds: k.tds, net_payable: k.net_payable } })]));
  return { id: old.id, bill_no: row.bill_no, open_bill_id: obId, total: k.total, tds: k.tds, net_payable: k.net_payable, due_date: k.due_date, warnings: k.warnings };
}
async function billCancelRoute(c) {
  need(c, ...MONEY);
  const { old, ob, oldChallans } = await billLoad(c); await checkLock(c, old.bill_date);
  const reason = V.str(c.body, 'reason', { max: 300 });
  await guarded(async () => batch(c.db, [
    ob ? guard(c, "(SELECT COUNT(*) FROM yj_allocs WHERE bill_id=? AND kind<>'debit_note') = 0", ob.id) : null,
    billUnpost(c, old.id, ob && ob.id), upd(c, 'yj_purchase_bills', old.id, { cancelled: 1 }), cancelBill(c, 'jobber_bill', old.id),
    await recostAll(c, oldChallans, old.id, null),
    audit(c, { action: 'cancel', screen: 'Jobber Bills', tbl: 'yj_purchase_bills', row_id: old.id, doc_no: old.bill_no, old: { total: old.total, tds: old.tds, net_payable: old.net_payable }, note: reason })]));
  return { ok: true };
}

// Each route: [METHOD, 'path/:param', handler, { roles: [...] }?]. A handler gets c (see CONTRACT.md) and returns a plain object.
export const routes = [
  ['GET', 'job/challans', challanList],
  ['GET', 'job/challans/defaults', defaults],
  ['GET', 'job/challans/free-rolls', freeRolls],
  ['GET', 'job/challans/:id', challanGet],
  ['POST', 'job/challans', challanCreate],
  ['PUT', 'job/challans/:id', challanEdit],
  ['POST', 'job/challans/:id/cancel', challanCancel],
  ['POST', 'job/challans/:id/eway', challanEway],
  ['POST', 'job/challans/:id/close', challanClose],
  ['POST', 'job/challans/:id/reopen', challanReopen],
  ['GET', 'job/pending', pending],
  ['GET', 'job/receipts', receiptList],
  ['GET', 'job/receipts/open', receiptOpen],
  ['GET', 'job/receipts/:id', receiptGet],
  ['POST', 'job/receipts', receiptCreate],
  ['PUT', 'job/receipts/:id', receiptEdit],
  ['POST', 'job/receipts/:id/cancel', receiptCancel],
  ['POST', 'job/receipts/:id/recheck', receiptRecheck],
  ['GET', 'job/bills', billList],
  ['GET', 'job/bills/unbilled', billUnbilled],
  ['GET', 'job/bills/:id', billGet],
  ['POST', 'job/bills/preview', billPreview],
  ['POST', 'job/bills', billCreate],
  ['PUT', 'job/bills/:id', billEdit],
  ['POST', 'job/bills/:id/cancel', billCancelRoute]
];
