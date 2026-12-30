/* YJ server area: purchase-bills
   Screens: Pending Weaver Bills, Grey Return / Debit Note.
   API path prefixes owned by this file (under /api/yj/): weaver-bills, grey-returns
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   Weaver bill = the purchase entry: Dr Grey Purchase, Dr input GST, Dr/Cr Round Off; Cr weaver (net of TDS), Cr TDS Payable.
   Debit note  = Dr party; Cr Purchase Return (weaver) or Shortage Recovery (mill / jobber), Cr input GST. */
import { err, V, all, first, stmt, batch, ins, upd, del, audit, checkLock, need, canMoney, stripMoney, withNo, post, unpost, move, unmove,
  costItem, uncost, bill, alloc, unalloc, cancelBill, outstanding, billPending, tdsFor, tdsEntry, untds, gstFor, party, allIn, mustGet, newId, LED, calc } from '../core.js';

const SCREEN_B = 'Pending Weaver Bills', SCREEN_D = 'Grey Return / Debit Note';
const MONEY_LOT = ['rate', 'est'];
const MONEY_BILL = ['rate', 'taxable', 'cgst', 'sgst', 'igst', 'round_off', 'total', 'tds', 'net_payable', 'dn_amount', 'paid', 'pending', 'amount'];
const MONEY_DN = ['rate', 'taxable', 'cgst', 'sgst', 'igst', 'total', 'amount'];
const tdsSection = async c => (await c.settings()).tds_purchase_section || '194Q';
// the weaver's own TDS section wins (as the inward entry and the mill / jobber bills do); the purchase section of Tax & Rules is the fallback
const weaverSection = async (c, w) => (w && w.tds_section) || tdsSection(c);
const creditDaysOf = async (c, p) => (p && p.credit_days > 0 ? p.credit_days : (await c.settings()).default_credit_days) | 0;
async function msmeOf(c, p, billDate) {
  if (!p || !p.msme) return { msme: 0, msme_days: 0, msme_pay_by: null };
  const s = await c.settings(), days = p.msme_agreement ? s.msme_days : s.msme_days_no_agreement;
  return { msme: 1, msme_days: days, msme_pay_by: billDate ? calc.addDays(billDate, days) : null };
}

/* ================= Pending Weaver Bills ================= */

// lots whose goods came in but the weaver bill did not (same question the dashboard card and the Bill Pending tab ask)
async function pendingLots(c) {
  const rows = await all(c.db, `SELECT l.id, l.lot_no, l.date, l.weaver_id, l.broker_id, l.challan_no, l.quality_id, l.rate, l.gst_bp, l.hsn, l.tp_count, l.total_mtr,
      w.name AS weaver_name, w.phone AS weaver_phone, w.tds_section AS weaver_tds, b.name AS broker_name, b.phone AS broker_phone, q.name AS quality_name
    FROM yj_grey_lots l LEFT JOIN yj_parties w ON w.id=l.weaver_id LEFT JOIN yj_parties b ON b.id=l.broker_id LEFT JOIN yj_qualities q ON q.id=l.quality_id
    WHERE l.cancelled=0 AND l.bill_status='pending' ORDER BY l.date, l.lot_no`);
  return rows.map(r => ({ ...r, est: calc.amt(r.total_mtr, r.rate), days: Math.max(0, calc.daysBetween(r.date, c.today)) }));
}
// what the Attach Bill popup needs to know about one weaver (dhara, MSME, 194Q so far this year, bill numbers already used)
async function weaverInfo(c, id, date, excludeBillId, listSec) {
  // the party, its TDS figures and its bill numbers are asked for together (was five reads, one after the other, for every weaver).
  // listSec = the weaver's TDS section when the caller already has it (the list does): then the TDS reading does not wait for the party
  const tdsOf = section => tdsFor(c, { party_id: id, section, base: 0, date: date || c.today, exclude_src_id: excludeBillId || '' });
  const [p, nos, t0] = await Promise.all([party(c.db, id),
    all(c.db, "SELECT bill_no FROM yj_purchase_bills WHERE party_id=? AND type='grey' AND cancelled=0 AND id<>?", id, excludeBillId || ''), listSec ? tdsOf(listSec) : null]);
  if (!p) return null;
  const t = t0 || await tdsOf(await weaverSection(c, p));
  const m = await msmeOf(c, p, null);
  return { id, name: p.name, phone: p.phone || '', credit_days: await creditDaysOf(c, p), msme: m.msme, msme_days: m.msme_days, tds_section: t.section, tds_kind: t.kind || 'other',
    tds_rule: t.rule ? { code: t.rule.code, rate_ind_bp: t.rule.rate_ind_bp, rate_other_bp: t.rule.rate_other_bp, threshold_single: t.rule.threshold_single, threshold_year: t.rule.threshold_year } : null,
    ytd: t.year_before || 0, bill_nos: nos.map(r => r.bill_no) };
}
async function listPending(c) {
  const [rows, n, purchaseSec] = await Promise.all([pendingLots(c), first(c.db, "SELECT COUNT(*) AS n FROM yj_purchase_bills WHERE type='grey' AND cancelled=0"), tdsSection(c)]), weavers = {};
  const secOf = new Map(rows.map(r => [r.weaver_id, r.weaver_tds || purchaseSec]));
  // every weaver's details are asked for together (one trip for all of them; was five trips for each weaver)
  if (canMoney(c.u)) { const ids = [...new Set(rows.map(r => r.weaver_id))], got = await Promise.all(ids.map(id => weaverInfo(c, id, c.today, '', secOf.get(id)))); ids.forEach((id, i) => { weavers[id] = got[i]; }); }
  const kpi = { lots: rows.length, mtr: rows.reduce((s, r) => s + r.total_mtr, 0), est: rows.reduce((s, r) => s + r.est, 0), over15: rows.filter(r => r.days > 15).length, over30: rows.filter(r => r.days > 30).length };
  return { rows: stripMoney(c, rows, MONEY_LOT), kpi: stripMoney(c, kpi, ['est']), weavers, entered: n.n };
}
// weaver bills already entered (period list)
async function listEntered(c) {
  const from = V.date(c.q, 'from', { req: true }), to = V.date(c.q, 'to', { req: true });
  const rows = await all(c.db, `SELECT b.*, p.name AS party_name, p.msme AS msme, p.msme_agreement AS msme_agreement,
      (SELECT GROUP_CONCAT(l.lot_no, ', ') FROM yj_purchase_bill_links k JOIN yj_grey_lots l ON l.id=k.ref_id WHERE k.bill_id=b.id AND k.ref_type='grey_lot') AS lots
    FROM yj_purchase_bills b LEFT JOIN yj_parties p ON p.id=b.party_id WHERE b.type='grey' AND b.bill_date BETWEEN ? AND ? ORDER BY b.bill_date DESC, b.created_at DESC`, from, to);
  const os = await outstanding(c.db, { side: 'P', all: true, asOn: c.today > to ? c.today : to }), by = new Map(os.filter(o => o.doc_type === 'weaver_bill').map(o => [o.doc_id, o]));
  const s = await c.settings();
  const out = rows.map(r => { const o = by.get(r.id), paid = o ? o.paid : 0, pending = r.cancelled ? 0 : o ? o.pending : r.net_payable;
    return { ...r, reg_id: o ? o.id : null, paid, pending, pay_status: r.cancelled ? 'Cancelled' : pending <= 0 ? 'Paid' : paid > 0 ? 'Part Paid' : 'Unpaid',
      msme_pay_by: r.msme ? calc.addDays(r.bill_date, r.msme_agreement ? s.msme_days : s.msme_days_no_agreement) : null }; });
  const live = out.filter(r => !r.cancelled);
  const kpi = { bills: live.length, mtr: live.reduce((a, r) => a + r.mtr, 0), total: live.reduce((a, r) => a + r.total, 0), tds: live.reduce((a, r) => a + r.tds, 0), pending: live.reduce((a, r) => a + r.pending, 0) };
  return { rows: stripMoney(c, out, MONEY_BILL), kpi: canMoney(c.u) ? kpi : { bills: kpi.bills, mtr: kpi.mtr } };
}

// mill challans that already carry TPs of a lot hold the lot's grey rate: when the bill corrects the rate, their grey value follows
async function millRateStmts(c, rateByLot) {
  const lotIds = [...rateByLot.keys()]; if (!lotIds.length) return [];
  const items = await allIn(c.db, 'SELECT challan_id, lot_id, rate FROM yj_mill_challan_items WHERE tp_id IS NOT NULL AND lot_id IN (??)', lotIds);
  const changed = items.filter(i => i.rate !== rateByLot.get(i.lot_id)); if (!changed.length) return [];
  const chIds = [...new Set(changed.map(i => i.challan_id))], lots = [...new Set(changed.map(i => i.lot_id))];
  const allItems = await allIn(c.db, 'SELECT challan_id, lot_id, tp_id, mtr, rate FROM yj_mill_challan_items WHERE challan_id IN (??)', chIds);
  const out = lots.map(l => stmt(c.db, 'UPDATE yj_mill_challan_items SET rate=?, updated_by=?, updated_at=? WHERE lot_id=? AND tp_id IS NOT NULL', rateByLot.get(l), c.u.id, c.now, l));
  for (const id of chIds) out.push(upd(c, 'yj_mill_challans', id, { grey_value: allItems.filter(i => i.challan_id === id).reduce((s, i) => s + calc.amt(i.mtr, i.tp_id && rateByLot.has(i.lot_id) ? rateByLot.get(i.lot_id) : i.rate), 0) }));
  return out;
}

// reads and checks a bill form; old = the bill being edited (or null)
async function readBill(c, old) {
  const b = c.body;
  const weaver_id = old ? old.party_id : V.id(b, 'weaver_id', { req: true, label: 'Weaver' });
  const bill_no = V.str(b, 'bill_no', { req: true, max: 40, label: 'Invoice No' }), bill_date = V.date(b, 'bill_date', { req: true, label: 'Invoice Date' });
  const rate = V.int(b, 'rate', { req: true, min: 1, max: 100000000, label: 'Rate' }), gst_bp = V.int(b, 'gst_bp', { max: 2800, def: 500, label: 'GST %' });
  const round_off = V.int(b, 'round_off', { min: -10000, max: 10000, label: 'Round-off' }), tds_on = V.bool(b, 'tds_on'), mtr_ok = V.bool(b, 'mtr_ok');
  const remarks = V.str(b, 'remarks', { max: 500 }), scan_file = V.id(b, 'scan_file') || (old ? old.scan_file : null);
  const raw = V.arr(b, 'lines', { req: true, max: 60, label: 'Lot(s)' });
  const w = await party(c.db, weaver_id); if (!w || !w.is_weaver) throw err(400, 'Weaver is not valid');
  if (bill_date > c.today) throw err(400, 'Invoice Date cannot be after today');
  await checkLock(c, bill_date);
  const lines = raw.map(x => ({ lot_id: V.id(x, 'lot_id', { req: true, label: 'Lot' }), mtr: V.int(x, 'mtr', { req: true, min: 1, label: 'Bill Mtr' }) }));
  if (new Set(lines.map(x => x.lot_id)).size !== lines.length) throw err(400, 'A lot is picked twice');
  const lots = await allIn(c.db, 'SELECT * FROM yj_grey_lots WHERE id IN (??)', lines.map(x => x.lot_id)), byId = new Map(lots.map(l => [l.id, l]));
  for (const x of lines) { const l = byId.get(x.lot_id);
    if (!l || l.cancelled) throw err(400, 'A picked lot was not found');
    if (l.weaver_id !== weaver_id) throw err(400, 'Lot ' + l.lot_no + ' is of another weaver. One bill = one weaver.');
    if (!(l.bill_status === 'pending' || (old && l.bill_id === old.id))) throw err(409, 'Lot ' + l.lot_no + ' already has a bill');
    x.lot = l; }
  // one bill = one broker: the picked lots may not carry two different brokers (lots with no broker are fine)
  const brokers = [...new Set(lines.map(x => x.lot.broker_id).filter(Boolean))];
  if (brokers.length > 1) throw err(400, 'The picked lots carry different brokers. One bill = one broker. Pick lots of one broker only.');
  const broker_id = brokers[0] || null;
  const dup = await first(c.db, "SELECT id FROM yj_purchase_bills WHERE party_id=? AND type='grey' AND cancelled=0 AND LOWER(bill_no)=LOWER(?) AND id<>?", weaver_id, bill_no, old ? old.id : '');
  if (dup) throw err(409, 'Invoice No ' + bill_no + ' इस weaver का पहले चढ़ चुका है। एक weaver का वही Invoice No दोबारा नहीं।', { field: 'bill_no' });
  const mtr = lines.reduce((s, x) => s + x.mtr, 0), inward_mtr = lines.reduce((s, x) => s + x.lot.total_mtr, 0);
  if (mtr !== inward_mtr && !mtr_ok) throw err(409, 'Bill के meter ' + calc.fmtMtr(mtr) + ' और inward के meter ' + calc.fmtMtr(inward_mtr) + ' अलग हैं। Bill के meter सही हों तो tick करके दोबारा Save करो।', { need: 'mtr_ok', bill_mtr: mtr, inward_mtr });
  const taxable = calc.amt(mtr, rate); let left = taxable;
  lines.forEach((x, i) => { x.amount = i === lines.length - 1 ? left : calc.amt(x.mtr, rate); left -= x.amount; });
  const g = await gstFor(c, weaver_id, taxable, gst_bp), total = taxable + g.tax + round_off;
  if (total <= 0) throw err(400, 'Bill amount must be more than zero');
  let tds = 0, t = null;
  if (tds_on) { t = await tdsFor(c, { party_id: weaver_id, section: await weaverSection(c, w), base: taxable, date: bill_date, exclude_src_id: old ? old.id : '' }); tds = t.applies ? t.amount : 0; }
  const credit_days = await creditDaysOf(c, w);
  return { weaver: w, weaver_id, bill_no, bill_date, rate, gst_bp, round_off, remarks, scan_file, lines, mtr, inward_mtr, taxable, g, total, tds, t, net: total - tds, credit_days, due_date: calc.dueDate(bill_date, credit_days), hsn: lines[0].lot.hsn || null, broker_id };
}
const billRow = d => ({ type: 'grey', party_id: d.weaver_id, bill_no: d.bill_no, bill_date: d.bill_date, mtr: d.mtr, rate: d.rate, hsn: d.hsn, gst_bp: d.gst_bp, taxable: d.taxable, cgst: d.g.cgst, sgst: d.g.sgst, igst: d.g.igst,
  round_off: d.round_off, total: d.total, tds_section: d.tds ? d.t.section : null, tds_bp: d.tds ? d.t.bp : 0, tds: d.tds, dn_amount: 0, net_payable: d.net, credit_days: d.credit_days, due_date: d.due_date, scan_file: d.scan_file, remarks: d.remarks || null });
// links, ledger entry, TDS register row (everything of a bill except the bill row, the open-item row and the lots)
function billPostings(c, id, d) {
  const out = [];
  for (const x of d.lines) { const lid = newId('pbl');
    out.push(ins(c, 'yj_purchase_bill_links', { id: lid, bill_id: id, ref_type: 'grey_lot', ref_id: x.lot_id, mtr: x.mtr, rate: d.rate, amount: x.amount }),
      ins(c, 'yj_weaver_bill_lots', { id: lid, bill_id: id, lot_id: x.lot_id, inward_mtr: x.lot.total_mtr, inward_rate: x.inward_rate })); }
  out.push(post(c, { date: d.bill_date, vtype: 'Purchase', vno: d.bill_no, src_type: 'purchase_bill', src_id: id, narration: 'Grey purchase: ' + d.lines.map(x => x.lot.lot_no).join(', '), lines: [
    { ledger: LED.GREY_PURCHASE, dr: d.taxable }, { ledger: LED.CGST_IN, dr: d.g.cgst }, { ledger: LED.SGST_IN, dr: d.g.sgst }, { ledger: LED.IGST_IN, dr: d.g.igst },
    { ledger: LED.ROUND_OFF, dr: d.round_off > 0 ? d.round_off : 0, cr: d.round_off < 0 ? -d.round_off : 0 },
    { ledger: LED.CREDITORS, party: d.weaver_id, cr: d.net }, { ledger: LED.TDS_PAYABLE, cr: d.tds, narration: d.tds ? 'TDS ' + d.t.section + ' on ' + d.bill_no : null }] }));
  if (d.tds) out.push(tdsEntry(c, { date: d.bill_date, direction: 'payable', section: d.t.section, party_id: d.weaver_id, pan: d.t.pan, base: d.t.on, rate_bp: d.t.bp, amount: d.tds, src_type: 'purchase_bill', src_id: id, doc_no: d.bill_no }));
  return out;
}
const billAnswer = async (c, id, d) => ({ id, bill_no: d.bill_no, taxable: d.taxable, gst: d.g.tax, round_off: d.round_off, total: d.total, tds: d.tds, net_payable: d.net, due_date: d.due_date, ...(await msmeOf(c, d.weaver, d.bill_date)) });

async function createBill(c) {
  need(c, 'owner', 'accountant');
  const d = await readBill(c, null), id = newId('pb');
  d.lines.forEach(x => { x.inward_rate = x.lot.rate; });
  const reg = bill(c, { side: 'P', party_id: d.weaver_id, doc_type: 'weaver_bill', doc_id: id, doc_no: d.bill_no, doc_date: d.bill_date, credit_days: d.credit_days, amount: d.net, broker_id: d.broker_id, itc: d.g.tax });
  const lotStmts = d.lines.map(x => upd(c, 'yj_grey_lots', x.lot_id, { bill_status: 'received', bill_id: id, rate: d.rate }, "bill_status='pending' AND cancelled=0"));
  let res;
  try {
    res = await batch(c.db, [lotStmts, ins(c, 'yj_purchase_bills', { id, ...billRow(d) }), reg.stmt, billPostings(c, id, d), await millRateStmts(c, new Map(d.lines.map(x => [x.lot_id, d.rate]))),
      audit(c, { action: 'add', screen: SCREEN_B, tbl: 'yj_purchase_bills', row_id: id, doc_no: d.bill_no, new: { ...billRow(d), lots: d.lines.map(x => ({ lot: x.lot.lot_no, mtr: x.mtr, inward_rate: x.inward_rate })) } })]);
  } catch (e) { if (/UNIQUE/i.test(String(e && e.message))) throw err(409, 'Invoice No ' + d.bill_no + ' इस weaver का पहले चढ़ चुका है।'); throw e; }
  if (d.lines.some((x, i) => !res[i].meta.changes)) { // somebody attached a bill to one of the lots at the same moment: take this one back
    await batch(c.db, await undoBill(c, id, true)); throw err(409, 'One of the lots just got another bill. Open the list again.'); }
  return billAnswer(c, id, d);
}
// statements that take a bill's effects back. full = also mark the bill cancelled and free the lots (cancel); else only the postings (edit)
async function undoBill(c, id, full) {
  const prev = await all(c.db, 'SELECT * FROM yj_weaver_bill_lots WHERE bill_id=?', id);
  const out = [unpost(c, 'purchase_bill', id), untds(c, 'purchase_bill', id), stmt(c.db, 'DELETE FROM yj_purchase_bill_links WHERE bill_id=?', id), stmt(c.db, 'DELETE FROM yj_weaver_bill_lots WHERE bill_id=?', id)];
  if (full) { out.push(upd(c, 'yj_purchase_bills', id, { cancelled: 1 }), cancelBill(c, 'weaver_bill', id));
    for (const p of prev) out.push(upd(c, 'yj_grey_lots', p.lot_id, { bill_status: 'pending', bill_id: null, rate: p.inward_rate }));
    out.push(await millRateStmts(c, new Map(prev.map(p => [p.lot_id, p.inward_rate])))); }
  return out;
}
async function billGuard(c, id) {
  const b = await mustGet(c.db, 'yj_purchase_bills', id, 'Bill');
  if (b.type !== 'grey') throw err(404, 'Bill not found');
  if (b.cancelled) throw err(409, 'This bill is cancelled');
  const reg = await first(c.db, "SELECT * FROM yj_bills WHERE doc_type='weaver_bill' AND doc_id=? AND cancelled=0", id);
  const used = reg ? await first(c.db, 'SELECT COUNT(*) AS n FROM yj_allocs WHERE bill_id=?', reg.id) : { n: 0 };
  if (used.n) throw err(409, 'A payment or debit note is already adjusted against this bill. Cancel that first.');
  return { b, reg };
}
async function editBill(c) {
  need(c, 'owner', 'accountant');
  const { b: old, reg } = await billGuard(c, c.p.id), id = old.id;
  await checkLock(c, old.bill_date);
  const d = await readBill(c, old);
  const prev = await all(c.db, 'SELECT * FROM yj_weaver_bill_lots WHERE bill_id=?', id), prevBy = new Map(prev.map(p => [p.lot_id, p]));
  d.lines.forEach(x => { x.inward_rate = prevBy.has(x.lot_id) ? prevBy.get(x.lot_id).inward_rate : x.lot.rate; });
  const now = new Set(d.lines.map(x => x.lot_id)), gone = prev.filter(p => !now.has(p.lot_id));
  const rates = new Map([...gone.map(p => [p.lot_id, p.inward_rate]), ...d.lines.map(x => [x.lot_id, d.rate])]);
  const regSet = { doc_no: d.bill_no, doc_date: d.bill_date, credit_days: d.credit_days, due_date: d.due_date, amount: d.net, itc: d.g.tax, broker_id: d.broker_id };
  const regNew = reg ? null : bill(c, { side: 'P', party_id: d.weaver_id, doc_type: 'weaver_bill', doc_id: id, doc_no: d.bill_no, doc_date: d.bill_date, credit_days: d.credit_days, amount: d.net, broker_id: d.broker_id, itc: d.g.tax });
  try {
    await batch(c.db, [await undoBill(c, id, false),
      gone.map(p => upd(c, 'yj_grey_lots', p.lot_id, { bill_status: 'pending', bill_id: null, rate: p.inward_rate })),
      d.lines.map(x => upd(c, 'yj_grey_lots', x.lot_id, { bill_status: 'received', bill_id: id, rate: d.rate })),
      upd(c, 'yj_purchase_bills', id, billRow(d)), reg ? upd(c, 'yj_bills', reg.id, regSet) : regNew.stmt, billPostings(c, id, d), await millRateStmts(c, rates),
      audit(c, { action: 'edit', screen: SCREEN_B, tbl: 'yj_purchase_bills', row_id: id, doc_no: d.bill_no, old, new: { ...billRow(d), lots: d.lines.map(x => ({ lot: x.lot.lot_no, mtr: x.mtr })) } })]);
  } catch (e) { if (/UNIQUE/i.test(String(e && e.message))) throw err(409, 'Invoice No ' + d.bill_no + ' इस weaver का पहले चढ़ चुका है।'); throw e; }
  return billAnswer(c, id, d);
}
async function cancelBillRoute(c) {
  need(c, 'owner', 'accountant');
  const { b } = await billGuard(c, c.p.id), reason = V.str(c.body, 'reason', { max: 300 });
  await checkLock(c, b.bill_date);
  await batch(c.db, [await undoBill(c, b.id, true), audit(c, { action: 'cancel', screen: SCREEN_B, tbl: 'yj_purchase_bills', row_id: b.id, doc_no: b.bill_no, old: b, note: reason || null })]);
  return { ok: true };
}
async function getBill(c) {
  const b = await mustGet(c.db, 'yj_purchase_bills', c.p.id, 'Bill'); if (b.type !== 'grey') throw err(404, 'Bill not found');
  const p = await party(c.db, b.party_id);
  const lots = await all(c.db, `SELECT k.ref_id AS lot_id, k.mtr, k.rate, k.amount, l.lot_no, l.date, l.challan_no, l.total_mtr, l.tp_count, w.inward_mtr, w.inward_rate, q.name AS quality_name
    FROM yj_purchase_bill_links k JOIN yj_grey_lots l ON l.id=k.ref_id LEFT JOIN yj_weaver_bill_lots w ON w.id=k.id LEFT JOIN yj_qualities q ON q.id=l.quality_id WHERE k.bill_id=? AND k.ref_type='grey_lot' ORDER BY l.date, l.lot_no`, b.id);
  const gl = await all(c.db, "SELECT g.ledger_id, g.party_id, g.dr, g.cr, l.name AS ledger_name FROM yj_gl g LEFT JOIN yj_ledgers l ON l.id=g.ledger_id WHERE g.src_type='purchase_bill' AND g.src_id=? ORDER BY g.cr, g.rowid", b.id);
  const reg = await first(c.db, "SELECT id FROM yj_bills WHERE doc_type='weaver_bill' AND doc_id=? AND cancelled=0", b.id), pending = reg ? await billPending(c.db, reg.id) : 0;
  const allocs = reg ? await all(c.db, 'SELECT date, kind, amount, src_no FROM yj_allocs WHERE bill_id=? ORDER BY date', reg.id) : [];
  const dns = await all(c.db, 'SELECT id, dn_no, date, kind, total, status FROM yj_debit_notes WHERE bill_id=? AND cancelled=0 ORDER BY date', b.id);
  const out = { bill: { ...b, party_name: p ? p.name : '', party_phone: p ? p.phone : '', reg_id: reg ? reg.id : null, pending, paid: b.cancelled ? 0 : b.net_payable - pending, ...(await msmeOf(c, p, b.bill_date)) }, lots, gl, allocs, dns };
  if (canMoney(c.u)) out.weaver = await weaverInfo(c, b.party_id, b.bill_date, b.id);
  else { out.bill = stripMoney(c, out.bill, MONEY_BILL); out.lots = stripMoney(c, lots, ['rate', 'amount', 'inward_rate']); out.gl = []; out.allocs = []; out.dns = stripMoney(c, dns, ['total']); }
  return out;
}
// the 194Q answer for a bill being typed (the popup shows the same figure the save will use)
async function tdsCheck(c) {
  const weaver_id = V.id(c.q, 'weaver_id', { req: true, label: 'Weaver' }), date = V.date(c.q, 'date', { def: c.today }), base = V.int(c.q, 'taxable', { def: 0 });
  const t = await tdsFor(c, { party_id: weaver_id, section: await weaverSection(c, await party(c.db, weaver_id)), base, date, exclude_src_id: V.id(c.q, 'exclude') || '' });
  return { applies: !!t.applies, section: t.section, bp: t.bp || 0, amount: t.amount || 0, on: t.on || 0, year_before: t.year_before || 0, threshold: t.rule ? t.rule.threshold_year : 0 };
}

/* ================= Grey Return / Debit Note ================= */

const WEAVER_KINDS = ['grey_return', 'rate_diff', 'short'], CLAIM_KINDS = ['mill_shortage', 'job_shortage', 'quality'];
const REASON = { grey_return: 'Damage', rate_diff: 'Rate difference', short: 'Short', mill_shortage: 'Mill shortage', job_shortage: 'Jobber shortage', quality: 'Quality claim' };

async function listDn(c) {
  const from = V.date(c.q, 'from', { req: true }), to = V.date(c.q, 'to', { req: true });
  const rows = await all(c.db, `SELECT d.*, p.name AS party_name, p.phone AS party_phone, l.lot_no AS lot_no, pb.bill_no AS bill_no,
      (SELECT COUNT(*) FROM yj_debit_note_lines x WHERE x.dn_id=d.id AND x.tp_id IS NOT NULL) AS tp_count
    FROM yj_debit_notes d LEFT JOIN yj_parties p ON p.id=d.party_id LEFT JOIN yj_grey_lots l ON l.id=d.lot_id LEFT JOIN yj_purchase_bills pb ON pb.id=d.bill_id
    WHERE d.date BETWEEN ? AND ? ORDER BY d.date DESC, d.dn_no DESC`, from, to);
  const live = rows.filter(r => !r.cancelled);
  const kpi = { returns: live.filter(r => r.kind === 'grey_return').length, notes: live.length, return_mtr: live.filter(r => r.kind === 'grey_return').reduce((s, r) => s + r.mtr, 0),
    total: live.reduce((s, r) => s + r.total, 0), accepted: live.filter(r => r.status !== 'open').length, open: live.filter(r => r.status === 'open').length };
  return { rows: stripMoney(c, rows, MONEY_DN), kpi: stripMoney(c, kpi, ['total']) };
}
// lots of a weaver to pick from (newest first), with the bill each one sits on
async function dnLots(c) {
  const pid = V.id(c.q, 'party_id', { req: true, label: 'Weaver' });
  const rows = await all(c.db, `SELECT l.id, l.lot_no, l.date, l.challan_no, l.total_mtr, l.tp_count, l.rate, l.gst_bp, l.bill_status, l.bill_id, q.name AS quality_name, b.bill_no, b.total AS bill_total
    FROM yj_grey_lots l LEFT JOIN yj_qualities q ON q.id=l.quality_id LEFT JOIN yj_purchase_bills b ON b.id=l.bill_id WHERE l.weaver_id=? AND l.cancelled=0 ORDER BY l.date DESC, l.lot_no DESC LIMIT 300`, pid);
  return { rows: stripMoney(c, rows, ['rate', 'bill_total']) };
}
async function dnLotTps(c) {
  const lot = await mustGet(c.db, 'yj_grey_lots', V.id(c.q, 'lot_id', { req: true, label: 'Lot' }), 'Lot');
  const tps = await all(c.db, 'SELECT id, tp_no, mtr, stage FROM yj_grey_tps WHERE lot_id=? ORDER BY CAST(tp_no AS INTEGER), tp_no', lot.id);
  const before = await first(c.db, 'SELECT COALESCE(SUM(taxable),0) AS t FROM yj_debit_notes WHERE lot_id=? AND cancelled=0', lot.id);
  return { lot: stripMoney(c, { id: lot.id, lot_no: lot.lot_no, rate: lot.rate, gst_bp: lot.gst_bp, total_mtr: lot.total_mtr, bill_id: lot.bill_id, dn_before: before.t }, ['rate', 'dn_before']), tps };
}
// challans and bills of a mill / jobber that a shortage or quality note can point at
async function dnRefs(c) {
  const pid = V.id(c.q, 'party_id', { req: true, label: 'Party' });
  const mc = await all(c.db, "SELECT id, challan_no AS no, date, sent_mtr AS mtr, 'mill_challan' AS ref_type FROM yj_mill_challans WHERE mill_id=? AND cancelled=0 ORDER BY date DESC LIMIT 200", pid);
  const jc = await all(c.db, "SELECT id, challan_no AS no, date, sent_mtr AS mtr, 'job_challan' AS ref_type FROM yj_job_challans WHERE jobber_id=? AND cancelled=0 ORDER BY date DESC LIMIT 200", pid);
  const bills = await all(c.db, 'SELECT id, bill_no, bill_date, type, total FROM yj_purchase_bills WHERE party_id=? AND cancelled=0 ORDER BY bill_date DESC LIMIT 200', pid);
  return { challans: [...mc, ...jc], bills: stripMoney(c, bills, ['total']) };
}

async function createDn(c) {
  need(c, 'owner', 'accountant');
  const b = c.body, date = V.date(b, 'date', { req: true, label: 'Date' }), kind = V.one(b, 'kind', [...WEAVER_KINDS, ...CLAIM_KINDS], { req: true, label: 'Reason' });
  const party_id = V.id(b, 'party_id', { req: true, label: 'Party' }), remarks = V.str(b, 'remarks', { max: 500 }), eway_no = V.str(b, 'eway_no', { max: 30 });
  if (date > c.today) throw err(400, 'Date cannot be after today');
  await checkLock(c, date);
  const p = await party(c.db, party_id); if (!p) throw err(400, 'Party is not valid');
  const id = newId('dn'), s = await c.settings();
  let lot = null, lines = [], mtr = 0, rate = 0, taxable = 0, gst_bp = 0, ref_type = null, ref_id = null, pb = null, tpMoves = [];
  if (WEAVER_KINDS.includes(kind)) {
    lot = await first(c.db, 'SELECT * FROM yj_grey_lots WHERE id=?', V.id(b, 'lot_id', { req: true, label: 'Lot' }));
    if (!lot || lot.cancelled) throw err(400, 'Lot not found');
    if (lot.weaver_id !== party_id) throw err(400, 'Lot ' + lot.lot_no + ' is not of this weaver');
    if (date < lot.date) throw err(400, 'Date cannot be before the inward date of the lot');
    ref_type = 'grey_lot'; ref_id = lot.id; gst_bp = b.gst_bp == null || b.gst_bp === '' ? lot.gst_bp : V.int(b, 'gst_bp', { max: 2800, label: 'GST %' });
    rate = V.int(b, 'rate', { min: 0, max: 100000000, label: kind === 'rate_diff' ? 'Rate difference' : 'Rate' }) || (kind === 'rate_diff' ? 0 : lot.rate);
    if (rate <= 0) throw err(400, kind === 'rate_diff' ? 'Rate का फ़र्क भरो' : 'Rate is needed');
    const raw = V.arr(b, 'lines', { max: 500, req: kind === 'grey_return', label: 'TPs' });
    const tps = await all(c.db, 'SELECT * FROM yj_grey_tps WHERE lot_id=?', lot.id), tpBy = new Map(tps.map(t => [t.id, t]));
    const seen = new Set();
    for (const x of raw) { const tp = tpBy.get(V.id(x, 'tp_id', { req: true, label: 'TP' }));
      if (!tp) throw err(400, 'A picked TP is not of lot ' + lot.lot_no);
      if (seen.has(tp.id)) throw err(400, 'TP ' + tp.tp_no + ' is picked twice'); seen.add(tp.id);
      if (tp.stage === 'returned') throw err(409, 'TP ' + tp.tp_no + ' पहले ही weaver को वापस जा चुका है');
      let m = tp.mtr;
      if (kind === 'grey_return') { if (tp.stage !== 'grey') throw err(409, 'TP ' + tp.tp_no + ' mill जा चुका है, वापस नहीं जा सकता (सिर्फ़ rate difference / claim)'); }
      else if (kind === 'short') { m = V.int(x, 'mtr', { req: true, min: 1, label: 'Short Mtr' }); if (m > tp.mtr) throw err(400, 'Short metres of TP ' + tp.tp_no + ' are more than the TP'); }
      lines.push({ id: newId('dnl'), dn_id: id, tp_id: tp.id, mtr: m, rate, amount: calc.amt(m, rate), tp }); }
    if (lines.length) { mtr = lines.reduce((a, x) => a + x.mtr, 0); taxable = lines.reduce((a, x) => a + x.amount, 0); }
    else { mtr = V.int(b, 'mtr', { req: true, min: 1, label: 'Mtr' }); if (mtr > lot.total_mtr) throw err(400, 'Metres are more than the lot'); taxable = calc.amt(mtr, rate); lines.push({ id: newId('dnl'), dn_id: id, tp_id: null, mtr, rate, amount: taxable }); }
    const before = await first(c.db, 'SELECT COALESCE(SUM(taxable),0) AS t FROM yj_debit_notes WHERE lot_id=? AND cancelled=0', lot.id);
    if (before.t + taxable > calc.amt(lot.total_mtr, lot.rate)) throw err(400, 'Debit note की रकम lot की रकम (Rs ' + calc.fmtRs(calc.amt(lot.total_mtr, lot.rate)) + ') से ज़्यादा नहीं हो सकती' + (before.t ? ' (पहले के debit note Rs ' + calc.fmtRs(before.t) + ')' : ''));
    if (lot.bill_id) pb = await first(c.db, 'SELECT * FROM yj_purchase_bills WHERE id=? AND cancelled=0', lot.bill_id);
    if (kind === 'grey_return') tpMoves = lines;
  } else {
    taxable = V.int(b, 'amount', { req: true, min: 1, label: 'Amount' }); mtr = V.int(b, 'mtr', { label: 'Mtr' }); rate = mtr ? calc.rateOf(taxable, mtr) : 0;
    gst_bp = V.int(b, 'gst_bp', { max: 2800, def: 0, label: 'GST %' });
    ref_type = b.ref_type ? V.one(b, 'ref_type', ['mill_challan', 'job_challan', 'grey_lot', 'purchase_bill'], { label: 'Reference' }) : null; ref_id = ref_type ? V.id(b, 'ref_id', { req: true, label: 'Reference' }) : null;
    if (ref_type) { const tbl = { mill_challan: ['yj_mill_challans', 'mill_id'], job_challan: ['yj_job_challans', 'jobber_id'], grey_lot: ['yj_grey_lots', 'weaver_id'], purchase_bill: ['yj_purchase_bills', 'party_id'] }[ref_type];
      const r = await first(c.db, `SELECT * FROM ${tbl[0]} WHERE id=?`, ref_id);
      if (!r || r.cancelled) throw err(400, 'The challan / bill of this note was not found');
      if (r[tbl[1]] !== party_id) throw err(400, 'The challan / bill is of another party');
      if (ref_type === 'grey_lot') lot = r; if (ref_type === 'purchase_bill') pb = r; }
    const bid = V.id(b, 'bill_id');
    if (bid) { pb = await first(c.db, 'SELECT * FROM yj_purchase_bills WHERE id=? AND cancelled=0', bid); if (!pb || pb.party_id !== party_id) throw err(400, 'Bill is not of this party'); }
    lines.push({ id: newId('dnl'), dn_id: id, tp_id: null, mtr, rate, amount: taxable });
  }
  const g = await gstFor(c, party_id, taxable, gst_bp), total = taxable + g.tax;
  let adj = 0, reg = null;
  if (pb) {
    const prior = await first(c.db, 'SELECT COALESCE(SUM(total),0) AS t FROM yj_debit_notes WHERE bill_id=? AND cancelled=0', pb.id);
    if (prior.t + total > pb.total) throw err(400, 'Debit note की रकम bill (' + pb.bill_no + ', Rs ' + calc.fmtRs(pb.total) + ') से ज़्यादा नहीं हो सकती' + (prior.t ? ' (पहले के debit note Rs ' + calc.fmtRs(prior.t) + ')' : ''));
    reg = await first(c.db, "SELECT id FROM yj_bills WHERE doc_id=? AND side='P' AND cancelled=0", pb.id);
    if (reg) adj = Math.min(total, Math.max(0, await billPending(c.db, reg.id)));
  }
  if (kind === 'grey_return' && total > s.eway_limit && !eway_no) throw err(400, 'माल की रकम Rs ' + calc.fmtRs(s.eway_limit) + ' से ऊपर है: e-way bill no भरो', { field: 'eway_no' });
  const status = adj >= total ? 'adjusted' : 'open', weaverSide = WEAVER_KINDS.includes(kind) || ref_type === 'grey_lot';
  const reason = V.str(b, 'reason', { max: 120 }) || REASON[kind];
  const costRef = kind === 'grey_return' ? null : lot ? ['grey_lot', lot.id] : ['mill_challan', 'job_challan'].includes(ref_type) ? [ref_type, ref_id] : null;
  const r = await withNo(c, 'debit_note', date, async no => [
    tpMoves.map(x => upd(c, 'yj_grey_tps', x.tp_id, { stage: 'returned' }, "stage='grey'")),
    ins(c, 'yj_debit_notes', { id, dn_no: no, date, party_id, kind, reason, lot_id: lot ? lot.id : null, ref_type, ref_id, bill_id: pb ? pb.id : null, mtr, rate, gst_bp, taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total, eway_no: eway_no || null, status, remarks: remarks || null }),
    lines.map(x => ins(c, 'yj_debit_note_lines', { id: x.id, dn_id: id, tp_id: x.tp_id, roll_id: null, mtr: x.mtr, rate: x.rate, amount: x.amount })),
    tpMoves.map(x => move(c, { date, item_type: 'tp', item_id: x.tp_id, from: 'grey', to: 'weaver_return', mtr: x.mtr, quality_id: lot.quality_id, party_id, ref_type: 'grey_lot', ref_id: lot.id, doc_type: 'debit_note', doc_id: id, doc_no: no })),
    post(c, { date, vtype: 'Debit Note', vno: no, src_type: 'debit_note', src_id: id, narration: reason + (lot ? ' · ' + lot.lot_no : ''), lines: [{ ledger: LED.CREDITORS, party: party_id, dr: total },
      { ledger: weaverSide ? LED.PURCHASE_RETURN : LED.SHORTAGE_REC, cr: taxable }, { ledger: LED.CGST_IN, cr: g.cgst }, { ledger: LED.SGST_IN, cr: g.sgst }, { ledger: LED.IGST_IN, cr: g.igst }] }),
    adj > 0 ? alloc(c, { bill_id: reg.id, date, kind: 'debit_note', amount: adj, src_type: 'debit_note', src_id: id, src_no: no }) : null,
    costRef ? costItem(c, { date, ref_type: costRef[0], ref_id: costRef[1], kind: 'debit_note', amount: -taxable, src_type: 'debit_note', src_id: id, note: reason + ' ' + no }) : null,
    audit(c, { action: 'add', screen: SCREEN_D, tbl: 'yj_debit_notes', row_id: id, doc_no: no, new: { kind, party_id, lot: lot ? lot.lot_no : null, mtr, rate, taxable, total, adjusted: adj } })
  ]);
  if (tpMoves.some((x, i) => !r.result[i].meta.changes)) { // a TP went to the mill at the same moment: take the note back
    await batch(c.db, [undoDn(c, id, tpMoves.map(x => x.tp_id)), audit(c, { action: 'cancel', screen: SCREEN_D, tbl: 'yj_debit_notes', row_id: id, doc_no: r.no, note: 'TP left grey stock while saving' })]);
    throw err(409, 'A picked TP just left grey stock. Open the lot again.'); }
  return { id, dn_no: r.no, taxable, gst: g.tax, total, adjusted: adj, status };
}
const undoDn = (c, id, tpIds) => [unpost(c, 'debit_note', id), unmove(c, 'debit_note', id), unalloc(c, 'debit_note', id), uncost(c, 'debit_note', id),
  tpIds.map(t => upd(c, 'yj_grey_tps', t, { stage: 'grey' }, "stage='returned'")), upd(c, 'yj_debit_notes', id, { cancelled: 1 })];
async function cancelDn(c) {
  need(c, 'owner', 'accountant');
  const d = await mustGet(c.db, 'yj_debit_notes', c.p.id, 'Debit note'); if (d.cancelled) throw err(409, 'This debit note is already cancelled');
  await checkLock(c, d.date);
  // EON-F16-005: a payment that adjusted this note still counts it; cancelling would leave that bill settled by nothing
  const used = await first(c.db, "SELECT COUNT(*) AS n FROM yj_allocs WHERE kind='debit_note' AND src_no=? AND NOT (src_type='debit_note' AND src_id=?)", d.dn_no, d.id);
  if (used && used.n > 0) throw err(409, 'Debit note ' + d.dn_no + ' is used by a payment. Cancel or change that payment first.');
  const tps = d.kind === 'grey_return' ? await all(c.db, 'SELECT tp_id FROM yj_debit_note_lines WHERE dn_id=? AND tp_id IS NOT NULL', d.id) : [];
  await batch(c.db, [undoDn(c, d.id, tps.map(t => t.tp_id)), audit(c, { action: 'cancel', screen: SCREEN_D, tbl: 'yj_debit_notes', row_id: d.id, doc_no: d.dn_no, old: d, note: V.str(c.body, 'reason', { max: 300 }) || null })]);
  return { ok: true };
}
// the weaver / mill agreed to the note (status open -> accepted, and back)
async function acceptDn(c) {
  need(c, 'owner', 'accountant');
  const d = await mustGet(c.db, 'yj_debit_notes', c.p.id, 'Debit note'); if (d.cancelled) throw err(409, 'This debit note is cancelled');
  const to = V.bool(c.body, 'undo') ? 'open' : 'accepted';
  if (d.status === 'adjusted') throw err(409, 'This debit note is already adjusted against the bill');
  await batch(c.db, [upd(c, 'yj_debit_notes', d.id, { status: to }), audit(c, { action: 'edit', screen: SCREEN_D, tbl: 'yj_debit_notes', row_id: d.id, doc_no: d.dn_no, old: { status: d.status }, new: { status: to } })]);
  return { ok: true, status: to };
}
async function getDn(c) {
  const d = await mustGet(c.db, 'yj_debit_notes', c.p.id, 'Debit note'), p = await party(c.db, d.party_id);
  const lines = await all(c.db, 'SELECT x.*, t.tp_no, t.stage FROM yj_debit_note_lines x LEFT JOIN yj_grey_tps t ON t.id=x.tp_id WHERE x.dn_id=? ORDER BY CAST(t.tp_no AS INTEGER), t.tp_no', d.id);
  const lot = d.lot_id ? await first(c.db, 'SELECT l.id, l.lot_no, l.date, l.challan_no, l.hsn, q.name AS quality_name FROM yj_grey_lots l LEFT JOIN yj_qualities q ON q.id=l.quality_id WHERE l.id=?', d.lot_id) : null;
  const pb = d.bill_id ? await first(c.db, 'SELECT id, bill_no, bill_date FROM yj_purchase_bills WHERE id=?', d.bill_id) : null;
  let ref_no = lot ? lot.lot_no : '';
  if (d.ref_type === 'mill_challan') ref_no = ((await first(c.db, 'SELECT challan_no FROM yj_mill_challans WHERE id=?', d.ref_id)) || {}).challan_no || '';
  if (d.ref_type === 'job_challan') ref_no = ((await first(c.db, 'SELECT challan_no FROM yj_job_challans WHERE id=?', d.ref_id)) || {}).challan_no || '';
  if (d.ref_type === 'purchase_bill') ref_no = ((await first(c.db, 'SELECT bill_no FROM yj_purchase_bills WHERE id=?', d.ref_id)) || {}).bill_no || '';
  const adj = await first(c.db, "SELECT COALESCE(SUM(amount),0) AS a FROM yj_allocs WHERE src_type='debit_note' AND src_id=?", d.id);
  const gl = canMoney(c.u) ? await all(c.db, "SELECT g.ledger_id, g.party_id, g.dr, g.cr, l.name AS ledger_name FROM yj_gl g LEFT JOIN yj_ledgers l ON l.id=g.ledger_id WHERE g.src_type='debit_note' AND g.src_id=? ORDER BY g.cr, g.rowid", d.id) : [];
  return { dn: stripMoney(c, { ...d, ref_no, adjusted: adj.a }, [...MONEY_DN, 'adjusted']), lines: stripMoney(c, lines, ['rate', 'amount']), lot, bill: pb, gl,
    party: p ? { id: p.id, name: p.name, address: p.address, city: p.city, state: p.state, state_code: p.state_code, gstin: p.gstin, phone: p.phone } : null };
}

// Each route: [METHOD, 'path/:param', handler, { roles: [...] }?]. A handler gets c (see CONTRACT.md) and returns a plain object.
export const routes = [
  ['GET', 'weaver-bills', listPending],
  ['GET', 'weaver-bills/entered', listEntered],
  ['GET', 'weaver-bills/tds-check', tdsCheck, { roles: ['owner', 'accountant'] }],
  ['POST', 'weaver-bills', createBill],
  ['GET', 'weaver-bills/:id', getBill],
  ['PUT', 'weaver-bills/:id', editBill],
  ['POST', 'weaver-bills/:id/cancel', cancelBillRoute],
  ['GET', 'grey-returns', listDn],
  ['GET', 'grey-returns/lots', dnLots],
  ['GET', 'grey-returns/lot-tps', dnLotTps],
  ['GET', 'grey-returns/refs', dnRefs],
  ['POST', 'grey-returns', createDn],
  ['GET', 'grey-returns/:id', getDn],
  ['POST', 'grey-returns/:id/cancel', cancelDn],
  ['POST', 'grey-returns/:id/accept', acceptDn]
];
