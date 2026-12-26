/* YJ server area: mill-bills-checking
   Screens: Mill Bills, Checking / Grading.
   API path prefixes owned by this file (under /api/yj/): mill-bills, checking
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   Mill bill = a row of yj_purchase_bills (type 'mill') + yj_purchase_bill_links (ref_type 'mill_challan').
     Ledger: Dr Process Charges, Dr input GST (+/- round off) -> Cr Mill (total - TDS), Cr TDS Payable.
     Shortage debit note (yj_debit_notes, kind 'mill_shortage'): its own voucher Dr Mill -> Cr Shortage Recovery, adjusted on the bill.
     Cost: process charge = yj_cost_items (+) on the challan; debit note = (-).
   Checking = yj_checkings + yj_checking_lines. Each roll: rfd -> finish (gain: null -> finish; loss: rfd -> shortage), grade, cost per metre. */
import { err, V, all, first, batch, ins, upd, stmt, audit, checkLock, need, withNo, post, unpost, bill, alloc, cancelBill, LED, calc, newId, mustGet,
  allIn, move, unmove, costItem, uncost, millSummary, millCost, tdsFor, tdsEntry, untds, gstFor, canMoney, party as getParty } from '../core.js';

const SCREEN_B = 'Mill Bills', SCREEN_C = 'Checking / Grading';
const GRADES = ['fresh', 'second', 'damage', 'cut'];
const sum = (list, f) => list.reduce((s, x) => s + (f(x) || 0), 0);

/* =====================================================================================================================
   Cost per metre of a mill challan's rolls.
   millCost() (core) = (grey value + charges - debit notes) / good metres. Until the mill's bill is entered there is no charge on the
   challan, so the expected charge (challan rate x basis metres) is used: finish stock does not sit at grey cost while the bill is awaited.
   ===================================================================================================================== */
async function challanCostRate(db, challanId) {
  const mc = await millCost(db, challanId);
  let charges = mc.charges, provisional = 0;
  const billed = await first(db, "SELECT COUNT(*) AS n FROM yj_cost_items WHERE ref_type='mill_challan' AND ref_id=? AND kind='mill'", challanId);
  if (!billed.n) {
    const ch = await first(db, `SELECT c.rate, c.rate_basis, (SELECT COALESCE(SUM(i.mtr),0) FROM yj_mill_challan_items i WHERE i.challan_id=c.id) AS sent,
      (SELECT COALESCE(SUM(r.received_mtr),0) FROM yj_rfd_receipts r WHERE r.challan_id=c.id AND r.cancelled=0) AS rec FROM yj_mill_challans c WHERE c.id=?`, challanId);
    if (ch) { provisional = calc.amt(ch.rate_basis === 'finish' ? ch.rec : ch.sent, ch.rate); charges += provisional; }
  }
  return { ...mc, charges, provisional, rate: calc.finishCostRate({ greyValue: mc.greyValue, charges, debitNotes: mc.debitNotes, goodMtr: mc.goodMtr }) };
}
// Writes the cost per metre on the challan's rolls that are still ours and never went to a jobber (a job adds its own charge: jobwork owns that).
async function refreshCost(c, challanIds) {
  const out = {};
  for (const id of [...new Set(challanIds.filter(Boolean))]) {
    const k = await challanCostRate(c.db, id); out[id] = k.rate;
    await batch(c.db, [stmt(c.db, `UPDATE yj_rolls SET cost_rate = ?, updated_by=?, updated_at=?
      WHERE mill_challan_id=? AND src_type='rfd' AND status NOT IN ('sold','gone')
        AND NOT EXISTS (SELECT 1 FROM yj_job_challan_items j WHERE j.roll_id=yj_rolls.id)`, k.rate, c.u.id, c.now, id)]);
  }
  return out;
}

/* =====================================================================================================================
   MILL BILLS
   ===================================================================================================================== */
const payOf = r => { const st = r.cancelled ? 'Cancelled' : r.pending <= 0 ? 'Paid' : r.paid > 0 ? 'Part Paid' : 'Unpaid'; return st; };

async function billRows(c, where, args) {
  const [rows, s] = await Promise.all([all(c.db, `SELECT b.*, p.name AS mill_name, p.msme AS msme, p.msme_agreement AS msme_agreement, p.phone AS phone,
      (SELECT GROUP_CONCAT(ch.challan_no, ', ') FROM yj_purchase_bill_links l JOIN yj_mill_challans ch ON ch.id=l.ref_id WHERE l.bill_id=b.id AND l.ref_type='mill_challan') AS challans,
      (SELECT COUNT(*) FROM yj_purchase_bill_links l WHERE l.bill_id=b.id AND l.ref_type='mill_challan') AS challan_count,
      (SELECT y.id FROM yj_bills y WHERE y.doc_type='mill_bill' AND y.doc_id=b.id LIMIT 1) AS open_bill_id,
      (SELECT COALESCE(SUM(a.amount),0) FROM yj_allocs a JOIN yj_bills y ON y.id=a.bill_id WHERE y.doc_type='mill_bill' AND y.doc_id=b.id AND a.kind<>'debit_note') AS paid,
      (SELECT COALESCE(SUM(a.amount),0) FROM yj_allocs a JOIN yj_bills y ON y.id=a.bill_id WHERE y.doc_type='mill_bill' AND y.doc_id=b.id) AS adjusted,
      (SELECT COALESCE(SUM(y.amount),0) FROM yj_bills y WHERE y.doc_type='mill_bill' AND y.doc_id=b.id) AS open_amount
    FROM yj_purchase_bills b LEFT JOIN yj_parties p ON p.id=b.party_id WHERE b.type='mill' AND ${where} ORDER BY b.bill_date DESC, b.created_at DESC`, ...args), c.settings()]);
  return rows.map(r => { const pending = r.cancelled ? 0 : r.open_amount - r.adjusted, x = { ...r, gst: r.cgst + r.sgst + r.igst, pending };
    x.pay_status = payOf(x);
    x.msme_due = r.msme ? calc.addDays(r.bill_date, r.msme_agreement ? s.msme_days : s.msme_days_no_agreement) : null;
    return x; });
}

async function listBills(c) {
  if (!canMoney(c.u)) throw err(403, 'Your role (' + c.u.role + ') cannot see bills');
  const from = V.date(c.q, 'from', { req: true }), to = V.date(c.q, 'to', { req: true });
  const m0 = c.today.slice(0, 8) + '01';
  // the bills, the month figure, the challans without a bill, the debit notes and what is still to pay: asked for together (one trip)
  const [rows, month, sums, dn, pay] = await Promise.all([billRows(c, 'b.bill_date BETWEEN ? AND ?', [from, to]),
    first(c.db, "SELECT COALESCE(SUM(total),0) AS t, COUNT(*) AS n FROM yj_purchase_bills WHERE type='mill' AND cancelled=0 AND bill_date BETWEEN ? AND ?", m0, c.today),
    millSummary(c.db, {}),
    first(c.db, "SELECT COALESCE(SUM(total),0) AS t, COUNT(*) AS n FROM yj_debit_notes WHERE kind='mill_shortage' AND cancelled=0 AND date BETWEEN ? AND ?", from, to),
    first(c.db, `SELECT COALESCE(SUM(y.amount - (SELECT COALESCE(SUM(a.amount),0) FROM yj_allocs a WHERE a.bill_id=y.id)),0) AS t,
      COUNT(*) AS n FROM yj_bills y WHERE y.doc_type='mill_bill' AND y.cancelled=0 AND y.amount > (SELECT COALESCE(SUM(a.amount),0) FROM yj_allocs a WHERE a.bill_id=y.id)`)]);
  const live = rows.filter(r => !r.cancelled), unbilled = sums.filter(r => !r.bill_id);
  return { rows, unbilled: unbilled.map(r => ({ id: r.id, challan_no: r.challan_no, date: r.date, mill_id: r.mill_id, mill_name: r.mill_name, quality_name: r.quality_name, process_name: r.process_name, status: r.status,
      sent_mtr: r.sent_mtr, received_mtr: r.received_mtr, balance_mtr: r.balance_mtr, short_mtr: r.short_mtr, short_bp: r.short_bp, allowed_shortage_bp: r.allowed_shortage_bp, over: r.over, dn_amount: r.dn_amount, rate: r.rate, rate_basis: r.rate_basis, days: r.days,
      expected: calc.amt(r.rate_basis === 'finish' ? r.received_mtr : r.sent_mtr, r.rate) })),
    kpi: { month_total: month.t, month_count: month.n, unbilled: unbilled.length, unbilled_mtr: sum(unbilled, r => r.sent_mtr), tds: sum(live, r => r.tds), tds_count: live.filter(r => r.tds > 0).length,
      dn_total: dn.t, dn_count: dn.n, payable: pay.t, payable_count: pay.n, period_total: sum(live, r => r.total), period_count: live.length } };
}

// challans of one mill with no bill yet + the mill's open debit notes: what the New Mill Bill popup lists
async function unbilledOf(c) {
  if (!canMoney(c.u)) throw err(403, 'Your role (' + c.u.role + ') cannot see bills');
  const mill_id = V.id(c.q, 'mill_id', { req: true, label: 'Mill' }), keep = V.id(c.q, 'bill_id');
  const mill = await getParty(c.db, mill_id); if (!mill || !mill.is_mill) throw err(400, 'Choose a mill');
  const rows = (await millSummary(c.db, { mill_id })).filter(r => !r.bill_id || r.bill_id === keep);
  const procs = await all(c.db, 'SELECT id, gst_bp, hsn FROM yj_processes');
  const dns = await all(c.db, "SELECT id, dn_no, date, kind, ref_type, ref_id, bill_id, mtr, total, status FROM yj_debit_notes WHERE party_id=? AND cancelled=0 AND kind IN ('mill_shortage','quality') ORDER BY date, dn_no", mill_id);
  const s = await c.settings();
  return { mill: { id: mill.id, name: mill.name, credit_days: mill.credit_days, tds_section: mill.tds_section || s.tds_job_section, tds_kind: mill.tds_kind, msme: mill.msme, state_code: mill.state_code },
    challans: rows.map(r => { const pr = procs.find(p => p.id === r.process_id) || {};
      return { id: r.id, challan_no: r.challan_no, date: r.date, status: r.status, quality_name: r.quality_name, process_name: r.process_name, sent_mtr: r.sent_mtr, received_mtr: r.received_mtr, balance_mtr: r.balance_mtr,
        short_mtr: r.short_mtr, short_bp: r.short_bp, allowed_shortage_bp: r.allowed_shortage_bp, excess_mtr: r.excess_mtr, over: r.over, dn_amount: r.dn_amount, rate: r.rate, rate_basis: r.rate_basis, gst_bp: pr.gst_bp == null ? 500 : pr.gst_bp, hsn: pr.hsn || '',
        has_dn: dns.some(d => d.kind === 'mill_shortage' && d.ref_type === 'mill_challan' && d.ref_id === r.id) ? 1 : 0 }; }),
    open_dns: dns.filter(d => !d.bill_id && d.status !== 'adjusted') };
}

/* Reads and checks a bill from the request body. old = the bill being edited (or null). Returns everything the save needs; writes nothing. */
async function readBill(c, b, old) {
  const mill_id = V.id(b, 'mill_id', { req: true, label: 'Mill' });
  const mill = await getParty(c.db, mill_id); if (!mill || !mill.is_mill) throw err(400, 'Choose a mill');
  if (old && old.party_id !== mill_id) throw err(400, 'The mill of a saved bill cannot be changed. Cancel the bill and enter it again.');
  const bill_no = V.str(b, 'bill_no', { req: true, max: 40, label: 'Bill No' }), bill_date = V.date(b, 'bill_date', { req: true, label: 'Bill Date' });
  if (bill_date > c.today) throw err(400, 'Bill Date cannot be after today');
  const basis = V.one(b, 'basis', ['grey', 'finish'], { def: 'grey', label: 'Basis' });
  const dupe = await first(c.db, "SELECT id FROM yj_purchase_bills WHERE party_id=? AND LOWER(bill_no)=LOWER(?) AND type='mill' AND cancelled=0 AND id<>?", mill_id, bill_no, old ? old.id : '');
  if (dupe) throw err(409, 'Bill No ' + bill_no + ' of this mill is already entered');
  const inLines = V.arr(b, 'lines', { req: true, max: 60, label: 'Linked Challans' });
  const sums = await millSummary(c.db, { mill_id }), procs = await all(c.db, 'SELECT id, gst_bp, hsn FROM yj_processes');
  const seen = new Set(), lines = [];
  for (const x of inLines) {
    const cid = V.id(x, 'challan_id', { req: true, label: 'Challan' }), ch = sums.find(r => r.id === cid);
    if (!ch) throw err(400, 'A challan on this bill is not a challan of this mill (or it is cancelled)');
    if (seen.has(cid)) throw err(400, 'Challan ' + ch.challan_no + ' is on the bill twice'); seen.add(cid);
    if (ch.bill_id && (!old || ch.bill_id !== old.id)) throw err(409, 'Challan ' + ch.challan_no + ' already has a bill. One challan cannot be billed twice.');
    if (ch.date > bill_date) throw err(400, 'Bill Date is before the date of challan ' + ch.challan_no);
    const max = basis === 'finish' ? ch.received_mtr : ch.sent_mtr;
    if (max <= 0) throw err(400, 'Challan ' + ch.challan_no + ': nothing is received yet, so it cannot be billed on Finish Mtr');
    const mtr = V.int(x, 'mtr', { def: max, min: 1, label: 'Bill Mtr' }), rate = V.int(x, 'rate', { def: ch.rate, min: 1, label: 'Rate' });
    if (mtr > max) throw err(400, 'Challan ' + ch.challan_no + ': bill metres ' + calc.fmtMtr(mtr) + ' are more than the challan metres ' + calc.fmtMtr(max) + ' (' + (basis === 'finish' ? 'Finish' : 'Grey') + ' Mtr)');
    if (rate <= 0) throw err(400, 'Challan ' + ch.challan_no + ': Rate is needed');
    lines.push({ ch, challan_id: cid, mtr, rate, amount: calc.amt(mtr, rate) });
  }
  const taxable = sum(lines, l => l.amount), mtr = sum(lines, l => l.mtr);
  if (taxable <= 0) throw err(400, 'Bill amount must be more than zero');
  const pr0 = procs.find(p => p.id === lines[0].ch.process_id) || {};
  const gst_bp = V.int(b, 'gst_bp', { def: pr0.gst_bp == null ? 500 : pr0.gst_bp, max: 2800, label: 'GST %' });
  const g = await gstFor(c, mill_id, taxable, gst_bp);
  const round_off = V.int(b, 'round_off', { min: -500, max: 500, label: 'Round Off' });
  const total = taxable + g.tax + round_off;
  // TDS 194C (section and rate from Tax & Rules; the party's own section wins)
  const s = await c.settings(), tds_mode = V.one(b, 'tds_mode', ['auto', 'none'], { def: 'auto', label: 'TDS' });
  const t = await tdsFor(c, { party_id: mill_id, section: mill.tds_section || s.tds_job_section, base: taxable, date: bill_date, exclude_src_id: old ? old.id : '' });
  const tdsOn = tds_mode === 'auto' && t.applies && t.amount > 0, tds = tdsOn ? t.amount : 0;
  // shortage debit notes: new ones (one per closed challan on this bill) and open ones already raised on this mill
  const dnNew = [], dnOld = [];
  if (!old) {
    const allDn = await all(c.db, "SELECT * FROM yj_debit_notes WHERE party_id=? AND cancelled=0", mill_id);
    const dseen = new Set();
    for (const x of V.arr(b, 'dn_new', { max: 60, label: 'Debit notes' })) {
      const cid = V.id(x, 'challan_id', { req: true, label: 'Challan' }), l = lines.find(y => y.challan_id === cid);
      if (!l) throw err(400, 'A debit note is for a challan that is not on this bill');
      if (dseen.has(cid)) throw err(400, 'Two debit notes for challan ' + l.ch.challan_no); dseen.add(cid);
      if (l.ch.status !== 'closed') throw err(400, 'Challan ' + l.ch.challan_no + ' is still open. Shortage is counted only after the challan is closed.');
      if (allDn.some(d => d.kind === 'mill_shortage' && d.ref_type === 'mill_challan' && d.ref_id === cid)) throw err(409, 'Challan ' + l.ch.challan_no + ' already has a shortage debit note');
      const amount = V.int(x, 'amount', { req: true, label: 'Debit note amount' });
      if (amount <= 0) throw err(400, 'Debit note amount must be more than zero');
      if (amount > l.ch.grey_value) throw err(400, 'Debit note for challan ' + l.ch.challan_no + ' is more than the grey value sent');
      dnNew.push({ id: newId('dn'), challan: l.ch, amount, mtr: l.ch.excess_mtr > 0 ? l.ch.excess_mtr : (l.ch.short_mtr > 0 ? l.ch.short_mtr : 0), suggested: l.ch.dn_amount });
    }
    for (const id of V.arr(b, 'dn_ids', { max: 60, label: 'Debit notes' })) {
      const d = allDn.find(y => y.id === String(id));
      if (!d) throw err(400, 'A debit note on this bill is not a debit note of this mill');
      if (d.bill_id || d.status === 'adjusted') throw err(409, 'Debit note ' + d.dn_no + ' is already adjusted on another bill');
      if (dnOld.includes(d)) throw err(400, 'Debit note ' + d.dn_no + ' is ticked twice');
      dnOld.push(d);
    }
  }
  const dn_amount = old ? old.dn_amount : sum(dnNew, d => d.amount) + sum(dnOld, d => d.total);
  const net_payable = total - tds - dn_amount;
  if (net_payable < 0) throw err(400, 'Debit notes and TDS are more than the bill. Net payable cannot be below zero.');
  const credit_days = V.int(b, 'credit_days', { def: mill.credit_days || 0, max: 3650, label: 'Credit days' });
  const due_date = V.date(b, 'due_date', { label: 'Due Date' }) || calc.dueDate(bill_date, credit_days);
  if (due_date < bill_date) throw err(400, 'Due Date is before the Bill Date');
  const scan_file = V.id(b, 'scan_file', { label: 'Scan' }), remarks = V.str(b, 'remarks', { max: 500 });
  return { mill, mill_id, bill_no, bill_date, basis, lines, mtr, rate: calc.rateOf(taxable, mtr), taxable, gst_bp, g, round_off, total, t, tds, tds_section: tdsOn ? t.section : null, tds_bp: tdsOn ? t.bp : 0,
    dnNew, dnOld, dn_amount, net_payable, credit_days, due_date, scan_file, remarks, hsn: pr0.hsn || '',
    msme_due: mill.msme ? calc.addDays(bill_date, mill.msme_agreement ? s.msme_days : s.msme_days_no_agreement) : null };
}
const billAnswer = d => ({ mtr: d.mtr, rate: d.rate, taxable: d.taxable, gst_bp: d.gst_bp, cgst: d.g.cgst, sgst: d.g.sgst, igst: d.g.igst, gst: d.g.tax, inter: d.g.inter ? 1 : 0, round_off: d.round_off, total: d.total,
  tds: d.tds, tds_section: d.t.section || '', tds_bp: d.t.bp || 0, tds_applies: d.t.applies ? 1 : 0, tds_kind: d.t.kind || '', tds_year_before: d.t.year_before || 0, tds_pan: d.t.pan ? 1 : 0,
  dn_amount: d.dn_amount, net_payable: d.net_payable, due_date: d.due_date, credit_days: d.credit_days, msme_due: d.msme_due, lines: d.lines.map(l => ({ challan_id: l.challan_id, mtr: l.mtr, rate: l.rate, amount: l.amount })) });

// the statements that write the bill's own postings (ledger, open item, TDS, cost, links, challan marks)
function billStmts(c, id, d, openBillId) {
  const narration = 'Mill bill ' + d.bill_no + ' · ' + d.lines.map(l => l.ch.challan_no).join(', ');
  const st = [];
  for (const l of d.lines) st.push(
    ins(c, 'yj_purchase_bill_links', { id: newId('pbl'), bill_id: id, ref_type: 'mill_challan', ref_id: l.challan_id, mtr: l.mtr, rate: l.rate, amount: l.amount }),
    ins(c, 'yj_mill_bill_locks', { id: l.challan_id, bill_id: id }),
    upd(c, 'yj_mill_challans', l.challan_id, { bill_id: id }, 'bill_id IS NULL AND cancelled=0'),
    costItem(c, { date: d.bill_date, ref_type: 'mill_challan', ref_id: l.challan_id, kind: 'mill', amount: l.amount, src_type: 'purchase_bill', src_id: id, note: 'Mill bill ' + d.bill_no }));
  st.push(post(c, { date: d.bill_date, vtype: 'Mill Bill', vno: d.bill_no, src_type: 'purchase_bill', src_id: id, narration, lines: [
    { ledger: LED.PROCESS, dr: d.taxable }, { ledger: LED.CGST_IN, dr: d.g.cgst }, { ledger: LED.SGST_IN, dr: d.g.sgst }, { ledger: LED.IGST_IN, dr: d.g.igst },
    d.round_off > 0 ? { ledger: LED.ROUND_OFF, dr: d.round_off } : { ledger: LED.ROUND_OFF, cr: -d.round_off },
    { ledger: LED.CREDITORS, party: d.mill_id, cr: d.total - d.tds }, { ledger: LED.TDS_PAYABLE, cr: d.tds, narration: 'TDS ' + (d.tds_section || '') + ' on ' + d.bill_no }] }));
  if (d.tds > 0) st.push(tdsEntry(c, { date: d.bill_date, direction: 'payable', section: d.tds_section, party_id: d.mill_id, pan: d.t.pan, base: d.taxable, rate_bp: d.tds_bp, amount: d.tds, src_type: 'purchase_bill', src_id: id, doc_no: d.bill_no }));
  if (openBillId) st.push(upd(c, 'yj_bills', openBillId, { doc_no: d.bill_no, doc_date: d.bill_date, credit_days: d.credit_days, due_date: d.due_date, amount: d.total - d.tds, itc: d.g.tax }));
  return st;
}
const billRow = (d) => ({ type: 'mill', party_id: d.mill_id, bill_no: d.bill_no, bill_date: d.bill_date, basis: d.basis, mtr: d.mtr, rate: d.rate, hsn: d.hsn, gst_bp: d.gst_bp, taxable: d.taxable, cgst: d.g.cgst, sgst: d.g.sgst, igst: d.g.igst,
  round_off: d.round_off, total: d.total, tds_section: d.tds_section, tds_bp: d.tds_bp, tds: d.tds, dn_amount: d.dn_amount, net_payable: d.net_payable, credit_days: d.credit_days, due_date: d.due_date, scan_file: d.scan_file, remarks: d.remarks });

async function createBill(c) {
  need(c, 'owner', 'accountant');
  const d = await readBill(c, c.body, null);
  await checkLock(c, d.bill_date);
  const id = newId('pb');
  const ob = bill(c, { side: 'P', party_id: d.mill_id, doc_type: 'mill_bill', doc_id: id, doc_no: d.bill_no, doc_date: d.bill_date, credit_days: d.credit_days, due_date: d.due_date, amount: d.total - d.tds, itc: d.g.tax });
  const build = nos => {
    const st = [ins(c, 'yj_purchase_bills', { id, ...billRow(d), cancelled: 0 }), ob.stmt, billStmts(c, id, d, null)];
    d.dnNew.forEach((n, i) => { n.dn_no = nos[i];
      st.push(ins(c, 'yj_debit_notes', { id: n.id, dn_no: n.dn_no, date: d.bill_date, party_id: d.mill_id, kind: 'mill_shortage', reason: 'Shortage above allowed ' + calc.fmtPct(n.challan.allowed_shortage_bp) + ' on challan ' + n.challan.challan_no,
          ref_type: 'mill_challan', ref_id: n.challan.id, bill_id: id, mtr: n.mtr, rate: calc.rateOf(n.amount, n.mtr), gst_bp: 0, taxable: n.amount, cgst: 0, sgst: 0, igst: 0, total: n.amount, status: 'adjusted', remarks: 'Raised with mill bill ' + d.bill_no, cancelled: 0 }),
        post(c, { date: d.bill_date, vtype: 'Debit Note', vno: n.dn_no, src_type: 'debit_note', src_id: n.id, narration: 'Shortage debit note · challan ' + n.challan.challan_no + ' · bill ' + d.bill_no,
          lines: [{ ledger: LED.CREDITORS, party: d.mill_id, dr: n.amount }, { ledger: LED.SHORTAGE_REC, cr: n.amount }] }),
        costItem(c, { date: d.bill_date, ref_type: 'mill_challan', ref_id: n.challan.id, kind: 'debit_note', amount: -n.amount, src_type: 'debit_note', src_id: n.id, note: 'Shortage debit note ' + n.dn_no }),
        alloc(c, { bill_id: ob.id, date: d.bill_date, kind: 'debit_note', amount: n.amount, src_type: 'debit_note', src_id: n.id, src_no: n.dn_no }),
        audit(c, { action: 'add', screen: SCREEN_B, tbl: 'yj_debit_notes', row_id: n.id, doc_no: n.dn_no, new: { amount: n.amount, challan: n.challan.challan_no, bill_no: d.bill_no } })); });
    for (const o of d.dnOld) st.push(upd(c, 'yj_debit_notes', o.id, { status: 'adjusted', bill_id: id }, "bill_id IS NULL AND cancelled=0"),
      alloc(c, { bill_id: ob.id, date: d.bill_date, kind: 'debit_note', amount: o.total, src_type: 'debit_note', src_id: o.id, src_no: o.dn_no }));
    st.push(audit(c, { action: 'add', screen: SCREEN_B, tbl: 'yj_purchase_bills', row_id: id, doc_no: d.bill_no, new: { ...billRow(d), challans: d.lines.map(l => l.ch.challan_no) } }));
    return st;
  };
  try {
    if (d.dnNew.length) await withNo(c, 'debit_note', d.bill_date, async nos => build([].concat(nos)), d.dnNew.length);
    else await batch(c.db, build([]));
  } catch (e) { if (/UNIQUE|constraint/i.test(String(e && e.message))) throw err(409, 'This bill or one of its challans was saved a moment ago by someone else. Open the list again.'); throw e; }
  const cost = await refreshCost(c, d.lines.map(l => l.challan_id));
  return { id, bill_no: d.bill_no, ...billAnswer(d), debit_notes: d.dnNew.map(n => ({ id: n.id, dn_no: n.dn_no, amount: n.amount })), cost_rates: cost,
    warnings: d.msme_due ? ['MSME mill: pay by ' + calc.dmy(d.msme_due)] : [] };
}

async function getBill(c, id) {
  const [b] = await billRows(c, 'b.id=?', [id]); if (!b) throw err(404, 'Mill bill not found');
  return b;
}
async function viewBill(c) {
  if (!canMoney(c.u)) throw err(403, 'Your role (' + c.u.role + ') cannot see bills');
  const b = await getBill(c, c.p.id);
  const links = await all(c.db, `SELECT l.*, ch.challan_no, ch.date AS challan_date, ch.status AS challan_status FROM yj_purchase_bill_links l JOIN yj_mill_challans ch ON ch.id=l.ref_id WHERE l.bill_id=? AND l.ref_type='mill_challan' ORDER BY ch.date, ch.challan_no`, b.id);
  const sums = links.length ? (await millSummary(c.db, { mill_id: b.party_id })) : [];
  for (const l of links) { const s = sums.find(x => x.id === l.ref_id) || {}; Object.assign(l, { sent_mtr: s.sent_mtr, received_mtr: s.received_mtr, short_mtr: s.short_mtr, short_bp: s.short_bp, allowed_shortage_bp: s.allowed_shortage_bp, quality_name: s.quality_name, process_name: s.process_name, over: s.over });
    l.cost = links.length <= 12 ? (await challanCostRate(c.db, l.ref_id)) : null; }
  const dns = await all(c.db, 'SELECT d.*, ch.challan_no FROM yj_debit_notes d LEFT JOIN yj_mill_challans ch ON ch.id=d.ref_id WHERE d.bill_id=? ORDER BY d.dn_no', b.id);
  const gl = await all(c.db, `SELECT g.date, g.vtype, g.vno, g.ledger_id, l.name AS ledger_name, g.party_id, p.name AS party_name, g.dr, g.cr, g.narration, g.src_type FROM yj_gl g LEFT JOIN yj_ledgers l ON l.id=g.ledger_id LEFT JOIN yj_parties p ON p.id=g.party_id
    WHERE (g.src_type='purchase_bill' AND g.src_id=?) OR (g.src_type='debit_note' AND g.src_id IN (SELECT id FROM yj_debit_notes WHERE bill_id=? AND kind='mill_shortage')) ORDER BY g.src_type DESC, g.dr DESC`, b.id, b.id);
  const allocs = b.open_bill_id ? await all(c.db, 'SELECT date, kind, amount, src_type, src_id, src_no FROM yj_allocs WHERE bill_id=? ORDER BY date', b.open_bill_id) : [];
  const mill = await getParty(c.db, b.party_id);
  return { bill: b, mill: mill ? { id: mill.id, name: mill.name, gstin: mill.gstin, pan: mill.pan, address: mill.address, city: mill.city, state: mill.state, phone: mill.phone, msme: mill.msme } : null, links, debit_notes: dns, gl, allocs };
}

async function paidOn(c, b) { return b.paid > 0; }

async function editBill(c) {
  need(c, 'owner', 'accountant');
  const old = await getBill(c, c.p.id);
  if (old.cancelled) throw err(409, 'This bill is cancelled');
  if (await paidOn(c, old)) throw err(409, 'A payment is already adjusted against this bill. Cancel the payment first, then edit the bill.');
  await checkLock(c, old.bill_date);
  const d = await readBill(c, c.body, old);
  await checkLock(c, d.bill_date);
  const dnChallans = await all(c.db, "SELECT ref_id, dn_no FROM yj_debit_notes WHERE bill_id=? AND cancelled=0 AND kind='mill_shortage' AND ref_type='mill_challan'", old.id);
  for (const x of dnChallans) if (!d.lines.some(l => l.challan_id === x.ref_id)) throw err(400, 'Debit note ' + x.dn_no + ' belongs to a challan you removed. Cancel the bill and enter it again to change its debit notes.');
  const oldLinks = await all(c.db, "SELECT ref_id FROM yj_purchase_bill_links WHERE bill_id=? AND ref_type='mill_challan'", old.id);
  try {
    await batch(c.db, [
      stmt(c.db, 'UPDATE yj_mill_challans SET bill_id=NULL, updated_by=?, updated_at=? WHERE bill_id=?', c.u.id, c.now, old.id),
      stmt(c.db, 'DELETE FROM yj_mill_bill_locks WHERE bill_id=?', old.id),
      stmt(c.db, "DELETE FROM yj_purchase_bill_links WHERE bill_id=? AND ref_type='mill_challan'", old.id),
      unpost(c, 'purchase_bill', old.id), untds(c, 'purchase_bill', old.id), uncost(c, 'purchase_bill', old.id),
      upd(c, 'yj_purchase_bills', old.id, billRow(d)),
      billStmts(c, old.id, d, old.open_bill_id),
      audit(c, { action: 'edit', screen: SCREEN_B, tbl: 'yj_purchase_bills', row_id: old.id, doc_no: d.bill_no, old: { bill_no: old.bill_no, bill_date: old.bill_date, basis: old.basis, mtr: old.mtr, rate: old.rate, taxable: old.taxable, total: old.total, tds: old.tds, net_payable: old.net_payable, due_date: old.due_date },
        new: { ...billRow(d), challans: d.lines.map(l => l.ch.challan_no) } })]);
  } catch (e) { if (/UNIQUE|constraint/i.test(String(e && e.message))) throw err(409, 'One of the challans got a bill a moment ago. Open the list again.'); throw e; }
  const cost = await refreshCost(c, [...oldLinks.map(l => l.ref_id), ...d.lines.map(l => l.challan_id)]);
  return { id: old.id, bill_no: d.bill_no, ...billAnswer(d), cost_rates: cost };
}

async function cancelBillRoute(c) {
  need(c, 'owner', 'accountant');
  const old = await getBill(c, c.p.id);
  if (old.cancelled) throw err(409, 'This bill is already cancelled');
  if (await paidOn(c, old)) throw err(409, 'A payment is already adjusted against this bill. Cancel the payment first.');
  await checkLock(c, old.bill_date);
  const reason = V.str(c.body, 'reason', { req: true, max: 200, label: 'Reason' });
  const dns = await all(c.db, 'SELECT * FROM yj_debit_notes WHERE bill_id=? AND cancelled=0', old.id);
  const links = await all(c.db, "SELECT ref_id FROM yj_purchase_bill_links WHERE bill_id=? AND ref_type='mill_challan'", old.id);
  const st = [
    upd(c, 'yj_purchase_bills', old.id, { cancelled: 1, remarks: ((old.remarks ? old.remarks + ' · ' : '') + 'Cancelled: ' + reason).slice(0, 500) }, 'cancelled=0'),
    stmt(c.db, 'UPDATE yj_mill_challans SET bill_id=NULL, updated_by=?, updated_at=? WHERE bill_id=?', c.u.id, c.now, old.id),
    stmt(c.db, 'DELETE FROM yj_mill_bill_locks WHERE bill_id=?', old.id),
    unpost(c, 'purchase_bill', old.id), untds(c, 'purchase_bill', old.id), uncost(c, 'purchase_bill', old.id), cancelBill(c, 'mill_bill', old.id)];
  if (old.open_bill_id) st.push(stmt(c.db, "DELETE FROM yj_allocs WHERE bill_id=? AND kind='debit_note'", old.open_bill_id));
  for (const d of dns) {
    // a shortage note raised with this bill goes with it; a note that existed before is only set free again
    if (d.kind === 'mill_shortage' && /^Raised with mill bill /.test(d.remarks || '')) st.push(upd(c, 'yj_debit_notes', d.id, { cancelled: 1, status: 'open', bill_id: null }), unpost(c, 'debit_note', d.id), uncost(c, 'debit_note', d.id),
      audit(c, { action: 'cancel', screen: SCREEN_B, tbl: 'yj_debit_notes', row_id: d.id, doc_no: d.dn_no, note: 'Mill bill ' + old.bill_no + ' cancelled' }));
    else st.push(upd(c, 'yj_debit_notes', d.id, { status: 'open', bill_id: null }));
  }
  st.push(audit(c, { action: 'cancel', screen: SCREEN_B, tbl: 'yj_purchase_bills', row_id: old.id, doc_no: old.bill_no, old: { total: old.total, tds: old.tds, dn_amount: old.dn_amount, net_payable: old.net_payable }, note: reason }));
  const res = await batch(c.db, st);
  if (!res[0].meta.changes) throw err(409, 'This bill is already cancelled');
  await refreshCost(c, links.map(l => l.ref_id));
  return { ok: true };
}

/* =====================================================================================================================
   CHECKING / GRADING
   ===================================================================================================================== */
const lockId = (type, rollId, jobReceiptId) => type === 'job' ? rollId + ':' + jobReceiptId : rollId;

async function pendingLots(db) {
  const [mill, job] = await Promise.all([all(db, `SELECT 'mill' AS type, r.id AS receipt_id, r.rfd_lot_no AS lot_no, r.date, r.godown_id, r.rack_id, ch.id AS challan_id, ch.challan_no, ch.mill_id AS party_id, p.name AS party_name,
      COALESCE(MIN(ro.quality_id), ch.quality_id) AS quality_id, COUNT(*) AS rolls, SUM(ro.received_mtr) AS received_mtr
    FROM yj_rolls ro JOIN yj_rfd_receipts r ON r.id=ro.receipt_id JOIN yj_mill_challans ch ON ch.id=r.challan_id LEFT JOIN yj_parties p ON p.id=ch.mill_id
    WHERE ro.status='checking' AND ro.grade IS NULL AND r.cancelled=0 GROUP BY r.id ORDER BY r.date, r.rfd_lot_no`),
    all(db, `SELECT 'job' AS type, jr.id AS receipt_id, jr.receipt_no AS lot_no, jr.date, jr.godown_id, jr.rack_id, jc.id AS challan_id, jc.challan_no, jc.jobber_id AS party_id, p.name AS party_name,
      MIN(ro.quality_id) AS quality_id, COUNT(*) AS rolls, SUM(ro.mtr) AS received_mtr
    FROM yj_job_receipt_items i JOIN yj_job_receipts jr ON jr.id=i.receipt_id JOIN yj_rolls ro ON ro.id=i.roll_id JOIN yj_job_challans jc ON jc.id=jr.challan_id LEFT JOIN yj_parties p ON p.id=jc.jobber_id
    WHERE ro.status='checking' AND ro.grade IS NOT NULL AND jr.cancelled=0 AND jr.checked=0 GROUP BY jr.id ORDER BY jr.date, jr.receipt_no`)]);
  return [...mill, ...job];
}

async function listChecking(c) {
  const from = V.date(c.q, 'from', { req: true }), to = V.date(c.q, 'to', { req: true });
  // the quality names, the lots waiting and the checkings of the period are asked for together (one trip)
  const [qs, lots, done] = await Promise.all([all(c.db, 'SELECT id, name FROM yj_qualities'), pendingLots(c.db), all(c.db, `SELECT k.id, k.check_no, k.date, k.type, k.receipt_id, k.job_receipt_id, k.checker, k.roll_count AS rolls, k.received_mtr, k.checked_mtr, k.cancelled, k.remarks,
      COALESCE(r.rfd_lot_no, jr.receipt_no) AS lot_no, COALESCE(ch.challan_no, jc.challan_no) AS challan_no, COALESCE(ch.mill_id, jc.jobber_id) AS party_id, COALESCE(pm.name, pj.name) AS party_name,
      (SELECT MIN(ro.quality_id) FROM yj_checking_lines l JOIN yj_rolls ro ON ro.id=l.roll_id WHERE l.checking_id=k.id) AS quality_id,
      (SELECT COALESCE(SUM(CASE WHEN l.grade='fresh' THEN l.checked_mtr ELSE 0 END),0) FROM yj_checking_lines l WHERE l.checking_id=k.id) AS fresh_mtr,
      (SELECT COALESCE(SUM(CASE WHEN l.grade='second' THEN l.checked_mtr ELSE 0 END),0) FROM yj_checking_lines l WHERE l.checking_id=k.id) AS second_mtr,
      (SELECT COALESCE(SUM(CASE WHEN l.grade='damage' THEN l.checked_mtr ELSE 0 END),0) FROM yj_checking_lines l WHERE l.checking_id=k.id) AS damage_mtr,
      (SELECT COALESCE(SUM(CASE WHEN l.grade='cut' THEN l.checked_mtr ELSE 0 END),0) FROM yj_checking_lines l WHERE l.checking_id=k.id) AS cut_mtr
    FROM yj_checkings k LEFT JOIN yj_rfd_receipts r ON r.id=k.receipt_id LEFT JOIN yj_mill_challans ch ON ch.id=r.challan_id LEFT JOIN yj_parties pm ON pm.id=ch.mill_id
      LEFT JOIN yj_job_receipts jr ON jr.id=k.job_receipt_id LEFT JOIN yj_job_challans jc ON jc.id=jr.challan_id LEFT JOIN yj_parties pj ON pj.id=jc.jobber_id
    WHERE k.date BETWEEN ? AND ? ORDER BY k.date DESC, k.check_no DESC`, from, to)]);
  const qn = Object.fromEntries(qs.map(q => [q.id, q.name]));
  const pending = lots.map(p => ({ ...p, id: 'P:' + p.type + ':' + p.receipt_id, status: 'Pending', quality_name: qn[p.quality_id] || '', days: calc.daysBetween(p.date, c.today) }));
  const rows = done.map(k => ({ ...k, status: k.cancelled ? 'Cancelled' : 'Checked', quality_name: qn[k.quality_id] || '', diff_mtr: k.checked_mtr - k.received_mtr }));
  const live = rows.filter(r => !r.cancelled), chk = sum(live, r => r.checked_mtr), today = live.filter(r => r.date === c.today);
  const fresh = sum(live, r => r.fresh_mtr), bad = sum(live, r => r.second_mtr + r.damage_mtr);
  return { rows, pending, kpi: { pending_rolls: sum(pending, p => p.rolls), pending_mtr: sum(pending, p => p.received_mtr), pending_lots: pending.length,
    today_rolls: sum(today, r => r.rolls), today_mtr: sum(today, r => r.checked_mtr), checked_mtr: chk, fresh_bp: chk ? calc.mulDiv(fresh, 10000, chk) : null, bad_bp: chk ? calc.mulDiv(bad, 10000, chk) : null,
    diff_mtr: sum(live, r => r.diff_mtr), gain_mtr: sum(live, r => Math.max(0, r.diff_mtr)), loss_mtr: sum(live, r => Math.max(0, -r.diff_mtr)) } };
}

// the source of a checking: an RFD receipt (mill) or a job receipt (re-check), with its rolls
async function sourceOf(c, type, receiptId) {
  if (type === 'mill') {
    const r = await mustGet(c.db, 'yj_rfd_receipts', receiptId, 'RFD lot'); if (r.cancelled) throw err(409, 'This mill receive is cancelled');
    const ch = await mustGet(c.db, 'yj_mill_challans', r.challan_id, 'Mill challan');
    const rolls = await all(c.db, 'SELECT * FROM yj_rolls WHERE receipt_id=? ORDER BY roll_no', r.id);
    return { type, receipt: r, lot_no: r.rfd_lot_no, date: r.date, challan: ch, challan_no: ch.challan_no, party_id: ch.mill_id, rolls, godown_id: r.godown_id, rack_id: r.rack_id };
  }
  const r = await mustGet(c.db, 'yj_job_receipts', receiptId, 'Job receive'); if (r.cancelled) throw err(409, 'This job receive is cancelled');
  const ch = await mustGet(c.db, 'yj_job_challans', r.challan_id, 'Job challan');
  const rolls = await all(c.db, 'SELECT ro.* FROM yj_job_receipt_items i JOIN yj_rolls ro ON ro.id=i.roll_id WHERE i.receipt_id=? ORDER BY ro.roll_no', r.id);
  return { type, receipt: r, lot_no: r.receipt_no, date: r.date, challan: ch, challan_no: ch.challan_no, party_id: ch.jobber_id, rolls, godown_id: r.godown_id, rack_id: r.rack_id };
}
const rollLite = (c, r) => ({ id: r.id, roll_no: r.roll_no, barcode: r.barcode, quality_id: r.quality_id, colour_id: r.colour_id, colour_text: r.colour_text, design_id: r.design_id, grade: r.grade, received_mtr: r.received_mtr, mtr: r.mtr,
  status: r.status, godown_id: r.godown_id, rack_id: r.rack_id, rfd_lot_no: r.rfd_lot_no, parent_roll_id: r.parent_roll_id, finish_date: r.finish_date, ...(canMoney(c.u) ? { cost_rate: r.cost_rate } : {}) });

async function rollsFor(c) {
  const jr = V.id(c.q, 'job_receipt_id'), rid = V.id(c.q, 'receipt_id'), keep = V.id(c.q, 'checking_id');
  if (!jr && !rid) return { lots: (await pendingLots(c.db)) };
  const type = jr ? 'job' : 'mill', src = await sourceOf(c, type, jr || rid);
  const kept = keep ? await all(c.db, 'SELECT roll_id FROM yj_checking_lines WHERE checking_id=?', keep) : [];
  const rolls = src.rolls.filter(r => (r.status === 'checking' && (type === 'mill' ? r.grade == null : r.grade != null)) || kept.some(k => k.roll_id === r.id));
  const s = await c.settings(), party = await getParty(c.db, src.party_id);
  return { type, receipt_id: src.receipt.id, lot_no: src.lot_no, date: src.date, challan_id: src.challan.id, challan_no: src.challan_no, party_id: src.party_id, party_name: party ? party.name : '', godown_id: src.godown_id, rack_id: src.rack_id,
    check_diff_bp: s.check_diff_bp, total_rolls: src.rolls.length,
    rolls: rolls.map(r => ({ ...rollLite(c, r), received_mtr: type === 'mill' ? r.received_mtr : r.mtr })) };
}

/* Reads and checks a checking from the body. old = { k (header), lines } when editing. */
async function readChecking(c, b, old) {
  const type = old ? old.k.type : V.one(b, 'type', ['mill', 'job'], { def: b && b.job_receipt_id ? 'job' : 'mill', label: 'Type' });
  const receiptId = old ? (type === 'job' ? old.k.job_receipt_id : old.k.receipt_id) : V.id(b, type === 'job' ? 'job_receipt_id' : 'receipt_id', { req: true, label: type === 'job' ? 'Job receive' : 'RFD Lot' });
  const src = await sourceOf(c, type, receiptId);
  const date = V.date(b, 'date', { req: true, label: 'Date' });
  if (date > c.today) throw err(400, 'Date cannot be after today');
  if (date < src.date) throw err(400, 'Checking date is before the receive date ' + calc.dmy(src.date));
  const checker = V.str(b, 'checker', { req: true, max: 80, label: 'Checker' });
  const godown_id = V.id(b, 'godown_id', { label: 'Godown' }) || src.godown_id || null, rack_id = V.id(b, 'rack_id', { label: 'Rack' }) || null;
  if (godown_id && !(await first(c.db, 'SELECT id FROM yj_godowns WHERE id=?', godown_id))) throw err(400, 'Godown not found');
  if (rack_id && !(await first(c.db, 'SELECT id FROM yj_racks WHERE id=?', rack_id))) throw err(400, 'Rack not found');
  const remarks = V.str(b, 'remarks', { max: 500 }), s = await c.settings();
  const inLines = V.arr(b, 'lines', { req: true, max: 400, label: 'Rolls' }), seen = new Set(), lines = [];
  for (const x of inLines) {
    const rid = V.id(x, 'roll_id', { req: true, label: 'Roll' }), roll = src.rolls.find(r => r.id === rid);
    if (!roll) throw err(400, 'A roll in the list is not a roll of ' + src.lot_no);
    if (seen.has(rid)) throw err(400, 'Roll ' + roll.roll_no + ' is in the list twice'); seen.add(rid);
    const oldLine = old ? old.lines.find(l => l.roll_id === rid) : null;
    if (!oldLine && !(roll.status === 'checking' && (type === 'mill' ? roll.grade == null : roll.grade != null))) throw err(409, 'Roll ' + roll.roll_no + ' is already checked');
    const received = oldLine ? oldLine.received_mtr : type === 'mill' ? roll.received_mtr : roll.mtr;
    const checked = V.int(x, 'checked_mtr', { req: true, label: 'Checked Mtr of roll ' + roll.roll_no });
    if (checked <= 0) throw err(400, 'Roll ' + roll.roll_no + ': Checked Mtr must be more than zero');
    const grade = V.one(x, 'grade', GRADES, { req: true, label: 'Grade of roll ' + roll.roll_no });
    const defect = V.str(x, 'defect', { max: 200, label: 'Defect Reason' }), responsible = V.one(x, 'responsible', ['', 'weaver', 'mill', 'jobber'], { def: '', label: 'Responsible' });
    if ((grade === 'second' || grade === 'damage') && !defect) throw err(400, 'Roll ' + roll.roll_no + ': Defect Reason is needed for ' + (grade === 'second' ? 'Second' : 'Damage'));
    const diff = checked - received, diffBp = received ? calc.mulDiv(Math.abs(diff), 10000, received) : 0;
    if (diffBp > s.check_diff_bp && !defect) throw err(400, 'Roll ' + roll.roll_no + ': checked ' + calc.fmtMtr(checked) + ' against received ' + calc.fmtMtr(received) + ' is a difference of ' + calc.fmtPct(diffBp) + ' (limit ' + calc.fmtPct(s.check_diff_bp) + '). Write the reason in Defect Reason.');
    const colour_id = V.id(x, 'colour_id') || roll.colour_id || null, design_id = V.id(x, 'design_id') || roll.design_id || null, lrack = V.id(x, 'rack_id') || rack_id || roll.rack_id || src.rack_id || null;
    lines.push({ roll, roll_id: rid, received, checked, grade, defect, responsible, diff, colour_id, design_id, rack_id: lrack });
  }
  return { type, src, date, checker, godown_id, rack_id, remarks, lines, received_mtr: sum(lines, l => l.received), checked_mtr: sum(lines, l => l.checked) };
}
// statements that apply a checking (rolls into finish stock)
function checkingStmts(c, id, no, d) {
  const st = [], { src } = d;
  for (const l of d.lines) {
    st.push(ins(c, 'yj_checking_lines', { id: newId('ckl'), checking_id: id, roll_id: l.roll_id, received_mtr: l.received, checked_mtr: l.checked, grade: l.grade, defect: l.defect || null, responsible: l.responsible || null }),
      ins(c, 'yj_checking_locks', { id: lockId(d.type, l.roll_id, src.receipt.id), checking_id: id }),
      upd(c, 'yj_rolls', l.roll_id, { grade: l.grade, mtr: l.checked, status: 'free', godown_id: d.godown_id || l.roll.godown_id, rack_id: l.rack_id, finish_date: d.date, barcode: l.roll.barcode || l.roll.roll_no, colour_id: l.colour_id, design_id: l.design_id }, "status='checking'"));
    const m = { date: d.date, item_type: 'roll', item_id: l.roll_id, quality_id: l.roll.quality_id, party_id: src.party_id, ref_type: d.type === 'mill' ? 'mill_challan' : 'job_challan', ref_id: src.challan.id, doc_type: 'checking', doc_id: id, doc_no: no };
    if (d.type === 'mill') {
      if (Math.min(l.received, l.checked) > 0) st.push(move(c, { ...m, from: 'rfd', to: 'finish', mtr: Math.min(l.received, l.checked) }));
      if (l.diff > 0) st.push(move(c, { ...m, from: null, to: 'finish', mtr: l.diff }));
      if (l.diff < 0) st.push(move(c, { ...m, from: 'rfd', to: 'shortage', mtr: -l.diff }));
    } else {   // job re-check: the roll is already in finish stock (job receive put it there); only the difference moves
      if (l.diff > 0) st.push(move(c, { ...m, from: null, to: 'finish', mtr: l.diff }));
      if (l.diff < 0) st.push(move(c, { ...m, from: 'finish', to: 'shortage', mtr: -l.diff }));
    }
  }
  // the receipt is fully checked when none of its rolls is left in checking
  const left = src.rolls.filter(r => r.status === 'checking' && !d.lines.some(l => l.roll_id === r.id)).length;
  st.push(upd(c, d.type === 'mill' ? 'yj_rfd_receipts' : 'yj_job_receipts', src.receipt.id, { checked: left ? 0 : 1 }));
  return st;
}
const headRow = d => ({ date: d.date, type: d.type, receipt_id: d.type === 'mill' ? d.src.receipt.id : null, job_receipt_id: d.type === 'job' ? d.src.receipt.id : null, checker: d.checker, godown_id: d.godown_id, rack_id: d.rack_id,
  roll_count: d.lines.length, received_mtr: d.received_mtr, checked_mtr: d.checked_mtr, remarks: d.remarks });
const lineSnap = d => d.lines.map(l => ({ roll: l.roll.roll_no, received: l.received, checked: l.checked, grade: l.grade, defect: l.defect, responsible: l.responsible }));
const claimsOf = d => d.lines.filter(l => l.responsible).map(l => ({ roll_id: l.roll_id, roll_no: l.roll.roll_no, responsible: l.responsible, grade: l.grade, defect: l.defect, mtr: l.checked, diff: l.diff }));

async function createChecking(c) {
  need(c, 'owner', 'accountant', 'godown');
  const d = await readChecking(c, c.body, null);
  await checkLock(c, d.date);
  const id = newId('chk');
  let r;
  try {
    r = await withNo(c, 'checking', d.date, async no => [ins(c, 'yj_checkings', { id, check_no: no, ...headRow(d), cancelled: 0 }), checkingStmts(c, id, no, d),
      audit(c, { action: 'add', screen: SCREEN_C, tbl: 'yj_checkings', row_id: id, doc_no: no, new: { ...headRow(d), lot: d.src.lot_no, lines: lineSnap(d) } })]);
  } catch (e) { if (/UNIQUE|constraint/i.test(String(e && e.message))) throw err(409, 'One of these rolls was checked a moment ago by someone else. Open the list again.'); throw e; }
  const cost = d.type === 'mill' ? await refreshCost(c, [d.src.challan.id]) : {};
  return { id, check_no: r.no, rolls: d.lines.length, received_mtr: d.received_mtr, checked_mtr: d.checked_mtr, diff_mtr: d.checked_mtr - d.received_mtr,
    ...(canMoney(c.u) && d.type === 'mill' ? { cost_rate: cost[d.src.challan.id] } : {}), claims: claimsOf(d), party_id: d.src.party_id, challan_id: d.src.challan.id };
}

async function loadChecking(c, id) {
  const k = await mustGet(c.db, 'yj_checkings', id, 'Checking');
  const lines = await all(c.db, 'SELECT * FROM yj_checking_lines WHERE checking_id=? ORDER BY created_at, id', id);
  const rolls = await allIn(c.db, 'SELECT * FROM yj_rolls WHERE id IN (??)', lines.map(l => l.roll_id));
  return { k, lines, rolls };
}
async function viewChecking(c) {
  const { k, lines, rolls } = await loadChecking(c, c.p.id);
  const src = await sourceOf(c, k.type, k.type === 'job' ? k.job_receipt_id : k.receipt_id).catch(() => null);
  const party = src ? await getParty(c.db, src.party_id) : null;
  const kids = lines.length ? await allIn(c.db, 'SELECT * FROM yj_rolls WHERE parent_roll_id IN (??)', lines.map(l => l.roll_id)) : [];
  const cost = canMoney(c.u) && k.type === 'mill' && src ? await challanCostRate(c.db, src.challan.id) : null;
  return { checking: { ...k, lot_no: src ? src.lot_no : '', challan_no: src ? src.challan_no : '', challan_id: src ? src.challan.id : null, party_id: src ? src.party_id : null, party_name: party ? party.name : '', diff_mtr: k.checked_mtr - k.received_mtr },
    lines: lines.map(l => { const r = rolls.find(x => x.id === l.roll_id) || {}; return { ...l, diff_mtr: l.checked_mtr - l.received_mtr, roll: rollLite(c, r) }; }),
    cut_rolls: kids.map(r => rollLite(c, r)),
    cost: cost ? { grey_value: cost.greyValue, charges: cost.charges, provisional: cost.provisional, debit_notes: cost.debitNotes, good_mtr: cost.goodMtr, rate: cost.rate } : null };
}
// a checking can be changed or cancelled only while its rolls sit untouched in finish stock
function mustBeUntouched(old) {
  for (const l of old.lines) { const r = old.rolls.find(x => x.id === l.roll_id);
    if (!r || r.status !== 'free' || r.mtr !== l.checked_mtr || r.booked_order_id) throw err(409, 'Roll ' + (r ? r.roll_no : '') + ' has moved on (booked, cut, sent to job, sample or sold). This checking cannot be changed now.'); }
}
function reverseStmts(c, old) {
  const st = [unmove(c, 'checking', old.k.id), stmt(c.db, 'DELETE FROM yj_checking_lines WHERE checking_id=?', old.k.id), stmt(c.db, 'DELETE FROM yj_checking_locks WHERE checking_id=?', old.k.id)];
  for (const l of old.lines) st.push(upd(c, 'yj_rolls', l.roll_id, old.k.type === 'mill' ? { status: 'checking', grade: null, mtr: l.received_mtr, finish_date: null, cost_rate: 0 } : { status: 'checking', mtr: l.received_mtr }, "status='free'"));
  st.push(upd(c, old.k.type === 'mill' ? 'yj_rfd_receipts' : 'yj_job_receipts', old.k.type === 'mill' ? old.k.receipt_id : old.k.job_receipt_id, { checked: 0 }));
  return st;
}
async function editChecking(c) {
  need(c, 'owner', 'accountant', 'godown');
  const old = await loadChecking(c, c.p.id);
  if (old.k.cancelled) throw err(409, 'This checking is cancelled');
  await checkLock(c, old.k.date);
  mustBeUntouched(old);
  const kids = await allIn(c.db, 'SELECT id FROM yj_rolls WHERE parent_roll_id IN (??)', old.lines.map(l => l.roll_id));
  if (kids.length) throw err(409, 'A roll of this checking was cut. This checking cannot be changed now.');
  const d = await readChecking(c, c.body, old);
  await checkLock(c, d.date);
  // rolls dropped from the list go back to "checking pending"; the rest are written again
  for (const l of d.lines) { l.roll = { ...l.roll, status: 'checking' }; }
  d.src.rolls = d.src.rolls.map(r => old.lines.some(l => l.roll_id === r.id) ? { ...r, status: 'checking' } : r);
  await batch(c.db, [reverseStmts(c, old), upd(c, 'yj_checkings', old.k.id, headRow(d)), checkingStmts(c, old.k.id, old.k.check_no, d),
    audit(c, { action: 'edit', screen: SCREEN_C, tbl: 'yj_checkings', row_id: old.k.id, doc_no: old.k.check_no,
      old: { date: old.k.date, checker: old.k.checker, checked_mtr: old.k.checked_mtr, lines: old.lines.map(l => ({ roll_id: l.roll_id, checked: l.checked_mtr, grade: l.grade })) }, new: { ...headRow(d), lines: lineSnap(d) } })]);
  const cost = d.type === 'mill' ? await refreshCost(c, [d.src.challan.id]) : {};
  return { id: old.k.id, check_no: old.k.check_no, rolls: d.lines.length, received_mtr: d.received_mtr, checked_mtr: d.checked_mtr, diff_mtr: d.checked_mtr - d.received_mtr,
    ...(canMoney(c.u) && d.type === 'mill' ? { cost_rate: cost[d.src.challan.id] } : {}), claims: claimsOf(d), party_id: d.src.party_id, challan_id: d.src.challan.id };
}
async function cancelChecking(c) {
  need(c, 'owner', 'accountant');
  const old = await loadChecking(c, c.p.id);
  if (old.k.cancelled) throw err(409, 'This checking is already cancelled');
  await checkLock(c, old.k.date);
  mustBeUntouched(old);
  const kids = await allIn(c.db, 'SELECT id FROM yj_rolls WHERE parent_roll_id IN (??)', old.lines.map(l => l.roll_id));
  if (kids.length) throw err(409, 'A roll of this checking was cut. This checking cannot be cancelled now.');
  const reason = V.str(c.body, 'reason', { req: true, max: 200, label: 'Reason' });
  // the lines are kept on a cancelled checking (history); only the stock, the locks and the rolls go back
  const st = reverseStmts(c, old).filter((x, i) => i !== 1);
  const res = await batch(c.db, [upd(c, 'yj_checkings', old.k.id, { cancelled: 1, remarks: ((old.k.remarks ? old.k.remarks + ' · ' : '') + 'Cancelled: ' + reason).slice(0, 500) }, 'cancelled=0'), st,
    audit(c, { action: 'cancel', screen: SCREEN_C, tbl: 'yj_checkings', row_id: old.k.id, doc_no: old.k.check_no, old: { checked_mtr: old.k.checked_mtr, rolls: old.k.roll_count }, note: reason })]);
  if (!res[0].meta.changes) throw err(409, 'This checking is already cancelled');
  if (old.k.type === 'mill') { const r = await first(c.db, 'SELECT challan_id FROM yj_rfd_receipts WHERE id=?', old.k.receipt_id); if (r) await refreshCost(c, [r.challan_id]); }
  return { ok: true };
}

/* Cut Roll: one roll in finish stock becomes two. The first piece keeps the roll number, the second gets a new one.
   The new piece keeps src_type 'rfd' (with parent_roll_id) so that the cost per metre of the challan still counts its metres. */
async function cutRoll(c) {
  need(c, 'owner', 'accountant', 'godown');
  const roll = await mustGet(c.db, 'yj_rolls', V.id(c.body, 'roll_id', { req: true, label: 'Roll' }), 'Roll');
  if (roll.status !== 'free') throw err(409, 'Only a roll that is free in finish stock can be cut');
  const keep = V.int(c.body, 'keep_mtr', { req: true, label: 'First piece Mtr' }), date = V.date(c.body, 'date', { label: 'Date' }) || c.today;
  if (keep <= 0 || keep >= roll.mtr) throw err(400, 'First piece must be more than zero and less than the roll (' + calc.fmtMtr(roll.mtr) + ' mtr)');
  if (date > c.today) throw err(400, 'Date cannot be after today');
  await checkLock(c, date);
  const grade = V.one(c.body, 'grade', GRADES, { def: roll.grade || 'fresh', label: 'Grade of the second piece' }), rest = roll.mtr - keep, id = newId('rl');
  const r = await withNo(c, 'roll', date, async no => [
    upd(c, 'yj_rolls', roll.id, { mtr: keep }, "status='free' AND mtr=" + roll.mtr),
    ins(c, 'yj_rolls', { id, roll_no: no, barcode: no, src_type: roll.src_type === 'rfd' ? 'rfd' : 'cut', receipt_id: roll.receipt_id, mill_challan_id: roll.mill_challan_id, rfd_lot_no: roll.rfd_lot_no, parent_roll_id: roll.id,
      quality_id: roll.quality_id, colour_id: roll.colour_id, colour_text: roll.colour_text, design_id: roll.design_id, grade, received_mtr: rest, mtr: rest, cost_rate: grade === 'damage' ? 0 : roll.cost_rate,
      godown_id: roll.godown_id, rack_id: roll.rack_id, status: 'free', finish_date: roll.finish_date || date }),
    move(c, { date, item_type: 'roll', item_id: roll.id, from: 'finish', to: 'adjust', mtr: rest, quality_id: roll.quality_id, ref_type: 'roll', ref_id: id, doc_type: 'checking', doc_id: id, doc_no: no }),
    move(c, { date, item_type: 'roll', item_id: id, from: 'adjust', to: 'finish', mtr: rest, quality_id: roll.quality_id, ref_type: 'roll', ref_id: roll.id, doc_type: 'checking', doc_id: id, doc_no: no }),
    audit(c, { action: 'add', screen: SCREEN_C, tbl: 'yj_rolls', row_id: id, doc_no: no, note: 'Cut from roll ' + roll.roll_no, old: { roll: roll.roll_no, mtr: roll.mtr }, new: { first: keep, second: rest, grade } })]);
  if (!r.result[0].meta.changes) { // the roll changed between the read and the save: take the new piece back
    await batch(c.db, [stmt(c.db, 'DELETE FROM yj_rolls WHERE id=?', id), unmove(c, 'checking', id)]);
    throw err(409, 'This roll was changed a moment ago. Open it again.');
  }
  if (roll.mill_challan_id && roll.src_type === 'rfd') await refreshCost(c, [roll.mill_challan_id]);
  return { id, roll_no: r.no, mtr: rest, parent: { id: roll.id, roll_no: roll.roll_no, mtr: keep } };
}

// rolls for label printing: ?ids=a,b,c  or  ?checking_id=
async function labels(c) {
  let ids = String(c.q.ids || '').split(',').map(s => s.trim()).filter(s => /^[A-Za-z0-9_-]{1,60}$/.test(s)).slice(0, 400);
  const k = V.id(c.q, 'checking_id');
  if (k) { const ls = await all(c.db, 'SELECT roll_id FROM yj_checking_lines WHERE checking_id=?', k); ids = ls.map(l => l.roll_id);
    const kids = ids.length ? await allIn(c.db, 'SELECT id FROM yj_rolls WHERE parent_roll_id IN (??)', ids) : []; ids = ids.concat(kids.map(x => x.id)); }
  if (!ids.length) throw err(400, 'Choose at least one roll');
  const rolls = await allIn(c.db, `SELECT ro.id, ro.roll_no, ro.barcode, ro.grade, ro.mtr, ro.rfd_lot_no, ro.finish_date, q.name AS quality_name, q.width AS width, co.name AS colour_name, ro.colour_text, d.design_no, g.name AS godown_name, rk.name AS rack_name
    FROM yj_rolls ro LEFT JOIN yj_qualities q ON q.id=ro.quality_id LEFT JOIN yj_colours co ON co.id=ro.colour_id LEFT JOIN yj_designs d ON d.id=ro.design_id LEFT JOIN yj_godowns g ON g.id=ro.godown_id LEFT JOIN yj_racks rk ON rk.id=ro.rack_id
    WHERE ro.id IN (??) ORDER BY ro.roll_no`, ids);
  return { rolls: rolls.map(r => ({ ...r, barcode: r.barcode || r.roll_no })) };
}

// Each route: [METHOD, 'path/:param', handler, { roles: [...] }?]. A handler gets c (see CONTRACT.md) and returns a plain object.
export const routes = [
  ['GET', 'mill-bills', listBills],
  ['GET', 'mill-bills/unbilled', unbilledOf],
  ['POST', 'mill-bills/calc', async c => { need(c, 'owner', 'accountant'); const old = c.body.id ? await getBill(c, String(c.body.id)) : null; return billAnswer(await readBill(c, c.body, old)); }],
  ['POST', 'mill-bills', createBill],
  ['GET', 'mill-bills/:id', viewBill],
  ['PUT', 'mill-bills/:id', editBill],
  ['POST', 'mill-bills/:id/cancel', cancelBillRoute],
  ['GET', 'checking', listChecking],
  ['GET', 'checking/rolls', rollsFor],
  ['GET', 'checking/labels', labels],
  ['POST', 'checking/cut', cutRoll],
  ['POST', 'checking', createChecking],
  ['GET', 'checking/:id', viewChecking],
  ['PUT', 'checking/:id', editChecking],
  ['POST', 'checking/:id/cancel', cancelChecking]
];
