/* YJ server area: receipts-payments
   Screens: Receipts, Payments, PDC / Cheque Register.
   API path prefixes owned by this file (under /api/yj/): receipts, payments, cheques
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file. */
import { err, V, all, first, batch, ins, upd, audit, checkLock, need, withNo, post, unpost, alloc, unalloc, billPending, outstanding, tdsFor, tdsEntry, untds, rolesOf, getSettings, mustGet, newId, LED, calc, company as companyRow } from '../core.js';

const WRITE = ['owner', 'accountant'];
const READ = ['owner', 'accountant', 'sales', 'viewer'];
const MODES = ['cash', 'cheque', 'neft', 'rtgs', 'upi', 'other'];
const PAY_ROLES = ['weaver', 'mill', 'jobber', 'broker', 'transport', 'supplier'];
const ROLE_WORD = { customer: 'Customer', weaver: 'Weaver', mill: 'Mill', jobber: 'Jobber', broker: 'Broker', transport: 'Transport', supplier: 'Supplier' };
const RCPT_KINDS = [['payment', 'adj'], ['discount', 'disc'], ['rate_diff', 'rdiff'], ['tds', 'tds']];
const PAY_KINDS = [['payment', 'pay'], ['tds', 'tds'], ['debit_note', 'dn'], ['discount', 'disc']];
const LIVE = ['posted', 'pdc'];
const LABEL = { receipt: 'Receipt', payment: 'Payment' };
const fmt = calc.fmtRs;
const sumKey = (rows, k) => rows.reduce((t, r) => t + (r.amt[k] || 0), 0);

/* ---------- input ---------- */
// bills: [{ bill_id, adj|pay, tds, dn, disc, rdiff }] -> only rows with some amount, each bill listed once
function parseRows(b, kinds) {
  const list = V.arr(b, 'bills', { max: 300, label: 'Bills' }), seen = new Set(), out = [];
  for (const r of list) {
    const bill_id = V.id(r, 'bill_id', { req: true, label: 'Bill' });
    if (seen.has(bill_id)) throw err(400, 'A bill is listed twice');
    seen.add(bill_id);
    const amt = {};
    for (const [, key] of kinds) amt[key] = V.int(r, key, { label: 'Amount', min: 0, def: 0 });
    const total = Object.values(amt).reduce((t, x) => t + x, 0);
    if (total > 0) out.push({ bill_id, amt, total });
  }
  return out;
}

// every bill must be open, of the right side and party, and the amount must fit its pending balance
async function checkRows(c, rows, side, party_id, ownVid) {
  const out = [];
  for (const r of rows) {
    const bl = await mustGet(c.db, 'yj_bills', r.bill_id, 'Bill');
    if (bl.cancelled) throw err(400, 'Bill ' + bl.doc_no + ' is cancelled');
    if (bl.side !== side) throw err(400, 'Bill ' + bl.doc_no + (side === 'R' ? ' is not a sales bill' : ' is not a purchase bill'));
    if (bl.party_id !== party_id) throw err(400, 'Bill ' + bl.doc_no + ' belongs to another party');
    let pend = await billPending(c.db, bl.id);
    if (ownVid) pend += (await first(c.db, "SELECT COALESCE(SUM(amount),0) AS s FROM yj_allocs WHERE bill_id=? AND src_type='voucher' AND src_id=?", bl.id, ownVid)).s;
    if (r.total > pend) throw err(400, 'Bill ' + bl.doc_no + ': Rs ' + fmt(r.total) + ' is more than its pending Rs ' + fmt(pend));
    out.push({ ...r, bl });
  }
  return out;
}

// TDS cut on a payment: the rate comes from the TDS rule; the amount must be the rate on the gross (paid + deductions + TDS)
async function checkTds(c, rows, party, section, date) {
  for (const r of rows) {
    const t = r.amt.tds;
    if (!t) continue;
    const bl = r.bl;
    if (bl.doc_id) {
      const pb = await first(c.db, 'SELECT tds FROM yj_purchase_bills WHERE id=?', bl.doc_id);
      if (pb && pb.tds > 0) throw err(400, 'TDS was already deducted on bill ' + bl.doc_no + ' when it was entered. Enter 0 here');
      // EON-F09-002 / F09-003 / F16-003 / F16-004: an expense voucher (src voucher) or a brokerage bill (src invoice) is posted net of
      // the TDS it deducted at entry; that TDS entry is the proof, whatever the bill's table
      const te = await first(c.db, "SELECT COUNT(*) AS n FROM yj_tds_entries WHERE direction='payable' AND amount > 0 AND src_type IN ('voucher','invoice') AND src_id=?", bl.doc_id);
      if (te && te.n > 0) throw err(400, 'TDS was already deducted on bill ' + bl.doc_no + ' when it was entered. Enter 0 here');
    }
    const base0 = (r.amt.pay || 0) + (r.amt.dn || 0) + (r.amt.disc || 0);
    // the year base is the other bills of the party: the bill being paid is not counted twice
    const tr = await tdsFor(c, { party_id: party.id, section, base: base0 + t, date, exclude_src_id: bl.doc_id || '' });
    if (!tr.applies) throw err(400, 'TDS section ' + section + ' does not apply to this party for bill ' + bl.doc_no + '. Enter 0');
    // EON-F09-001 / F16-002: 194Q (excess mode) is cut on the part of the year above the threshold, so the amount is tdsFor's on the gross;
    // the gross-up of the whole bill (bill mode) does not apply to it
    const excess = String((tr.rule && tr.rule.code) || section).toUpperCase().includes('194Q');
    const exp = excess ? Math.round(tr.amount) : Math.round(base0 * tr.bp / (10000 - tr.bp));
    if (Math.abs(exp - t) > 1) throw err(400, 'TDS on bill ' + bl.doc_no + ' should be Rs ' + fmt(exp) + ' at ' + calc.fmtPct(tr.bp) + ' (on the amount paid plus deductions)');
    r.tds_bp = tr.bp;
  }
}

async function checkDn(c, dnId, party_id, need_, vid) {
  if (!need_) return null;
  if (!dnId) throw err(400, 'Choose the debit note for the debit note adjustment');
  const dn = await mustGet(c.db, 'yj_debit_notes', dnId, 'Debit note');
  if (dn.cancelled) throw err(400, 'Debit note ' + dn.dn_no + ' is cancelled');
  if (dn.party_id !== party_id) throw err(400, 'Debit note ' + dn.dn_no + ' belongs to another party');
  const used = await first(c.db, "SELECT COALESCE(SUM(amount),0) AS s FROM yj_allocs WHERE kind='debit_note' AND src_no=? AND NOT (src_type='voucher' AND src_id=?)", dn.dn_no, vid || '');
  const left = dn.total - used.s;
  if (need_ > left) throw err(400, 'Debit note ' + dn.dn_no + ' has Rs ' + fmt(left) + ' left to adjust');
  return dn;
}

async function bankOf(c, b, mode) {
  if (mode === 'cash') return { ledger: LED.CASH, name: 'Cash in hand' };
  const bk = await mustGet(c.db, 'yj_banks', V.id(b, 'bank_id', { req: true, label: 'Bank account' }), 'Bank account');
  if (!bk.active) throw err(400, bk.bank_name + ' is not active');
  return { ledger: bk.ledger_id, name: bk.bank_name, id: bk.id };
}

async function loadV(c, vt) {
  const v = await mustGet(c.db, 'yj_vouchers', c.p.id, LABEL[vt]);
  if (v.vtype !== vt) throw err(404, LABEL[vt] + ' not found');
  return v;
}

// money of a receipt / payment that is not yet adjusted to any bill (live entries only)
async function onAccountOf(db, v) {
  if (!LIVE.includes(v.status)) return 0;
  const r = await first(db, "SELECT COALESCE(SUM(amount),0) AS s FROM yj_allocs WHERE src_type='voucher' AND src_id=? AND kind='payment'", v.id);
  return Math.max(0, v.amount - r.s);
}

/* ---------- save (create and edit share one planner and one builder) ---------- */
async function plan(c, vt, b, ex) {
  const isRec = vt === 'receipt';
  const date = V.date(b, 'date', { req: true });
  const party = await mustGet(c.db, 'yj_parties', V.id(b, 'party_id', { req: true, label: 'Party' }), 'Party');
  if (!party.active) throw err(400, party.name + ' is not active');
  const roles = rolesOf(party);
  if (isRec && !party.is_customer) throw err(400, party.name + ' is not a customer: receipts come from customers');
  if (!isRec && !roles.some(r => PAY_ROLES.includes(r))) throw err(400, party.name + ' is not a weaver, mill, jobber, broker, transporter or supplier');
  const mode = V.one(b, 'mode', MODES, { req: true, label: 'Mode' });
  const amount = V.int(b, 'amount', { req: true, min: 1, label: 'Amount' });
  const bank = await bankOf(c, b, mode);
  const cheque_no = V.str(b, 'cheque_no', { max: 60, label: 'Cheque / UTR no' });
  if (mode === 'cheque' && !cheque_no) throw err(400, 'Cheque number is needed');
  const cheque_date = V.date(b, 'cheque_date', { label: 'Cheque date' }) || '';
  if (!isRec && cheque_date && mode !== 'cheque') throw err(400, 'A cheque date is only for cheque payments');
  const is_pdc = isRec && mode === 'cheque' && cheque_date > date ? 1 : 0;
  const narration = V.str(b, 'narration', { max: 200 }), bank_name = V.str(b, 'bank_name', { max: 80 });
  const tds_section = V.str(b, 'tds_section', { max: 20 }).toUpperCase();
  const vid = ex ? ex.id : newId('vc');
  const rows = await checkRows(c, parseRows(b, isRec ? RCPT_KINDS : PAY_KINDS), isRec ? 'R' : 'P', party.id, ex ? ex.id : null);
  const main = sumKey(rows, isRec ? 'adj' : 'pay'), tdsT = sumKey(rows, 'tds'), discT = sumKey(rows, 'disc'), rdT = sumKey(rows, 'rdiff'), dnT = sumKey(rows, 'dn');
  if (main > amount) throw err(400, 'Bills ' + (isRec ? 'adjusted' : 'paid') + ' Rs ' + fmt(main) + ' are more than the ' + LABEL[vt].toLowerCase() + ' amount by Rs ' + fmt(main - amount));
  if (isRec) {
    if (tdsT && !tds_section) throw err(400, 'Choose the TDS section for the TDS cut by the customer');
    for (const r of rows) if (r.amt.tds) r.tds_bp = Math.round(r.amt.tds * 10000 / (r.amt.adj + r.amt.disc + r.amt.rdiff + r.amt.tds));
  } else {
    const section = tds_section || party.tds_section || '';
    if (tdsT && !section) throw err(400, 'Choose the TDS section for the TDS deducted');
    await checkTds(c, rows, party, section, date);
  }
  const dn = await checkDn(c, V.id(b, 'debit_note_id'), party.id, dnT, ex ? ex.id : null);
  let oldCheque = null;
  if (ex) {
    if (!LIVE.includes(ex.status)) throw err(409, 'This ' + LABEL[vt].toLowerCase() + ' is ' + ex.status + ' and cannot be changed');
    // money adjusted later from the on-account part (Adjust) is dated on the day it was made: an edit would wipe it, so refuse
    // EON-F16-001: an Adjust made on the same day is dated like the entry, so it is counted by the amount: the payment allocations
    // beyond what the entry itself allocated (its amount less its on-account part) are money adjusted later
    const alloced = await first(c.db, "SELECT COALESCE(SUM(amount),0) AS s FROM yj_allocs WHERE src_type='voucher' AND src_id=? AND kind='payment'", ex.id);
    const later = { s: alloced.s - Math.max(0, (+ex.amount || 0) - (+ex.on_account || 0)) };
    if (later.s > 0) throw err(409, 'Rs ' + fmt(later.s) + ' of this ' + LABEL[vt].toLowerCase() + ' was adjusted to bills later. It cannot be edited: enter a new ' + LABEL[vt].toLowerCase() + ' instead');
    oldCheque = await first(c.db, 'SELECT * FROM yj_cheques WHERE voucher_id=?', ex.id);
    if ((ex.mode === 'cheque') !== (mode === 'cheque')) throw err(400, 'The mode cannot change to or from cheque. Cancel this entry and enter a new one');
    if (oldCheque && !(oldCheque.status === 'in_hand' || (oldCheque.status === 'deposited' && oldCheque.deposit_date === ex.date)))
      throw err(409, 'The cheque is already deposited or cleared and cannot be changed. Cancel or return it instead');
  }
  await checkLock(c, date);
  if (ex) await checkLock(c, ex.date);
  return { isRec, vt, date, party, mode, amount, bank, cheque_no, cheque_date, is_pdc, bank_name, narration, tds_section, vid, rows, main, onacc: amount - main, tdsT, discT, rdT, dnT, dn, ex, oldCheque };
}

// one batch: voucher row, cheque row, ledger lines, bill allocations, TDS register, audit. An edit first reverses the old ones.
function build(c, p, no) {
  const { isRec, vt, date, party, mode, amount, bank, vid, rows, tdsT, discT, rdT, dnT, dn, ex, oldCheque } = p;
  const st = [];
  const cstatus = isRec ? (p.is_pdc ? 'in_hand' : 'deposited') : (p.cheque_date > date ? 'in_hand' : 'deposited');
  const dep = cstatus === 'deposited';
  const cid = mode === 'cheque' ? (oldCheque ? oldCheque.id : newId('ck')) : null;
  const vrow = { vtype: vt, voucher_no: no, date, party_id: party.id, broker_id: party.broker_id || null, bank_ledger_id: bank.ledger, to_ledger_id: null, mode, amount,
    cheque_no: p.cheque_no || null, cheque_date: p.cheque_date || null, is_pdc: p.is_pdc, discount: discT, rate_diff: rdT, tds: tdsT, tds_section: p.tds_section || null,
    on_account: p.onacc, narration: p.narration || null, status: p.is_pdc ? 'pdc' : 'posted' };
  if (ex) {
    st.push(unpost(c, 'voucher', vid), unpost(c, 'cheque', oldCheque ? oldCheque.id : ''), unalloc(c, 'voucher', vid), untds(c, 'voucher', vid));
    st.push(upd(c, 'yj_vouchers', vid, vrow));
  } else st.push(ins(c, 'yj_vouchers', { id: vid, ...vrow }));
  if (cid) {
    const crow = { direction: isRec ? 'received' : 'issued', voucher_id: vid, party_id: party.id, cheque_no: p.cheque_no, bank_name: p.bank_name || null,
      cheque_date: p.cheque_date || date, amount, status: cstatus, deposit_ledger_id: dep ? bank.ledger : null, deposit_date: dep ? date : null,
      clear_date: null, return_date: null, return_reason: null, bank_charges: 0 };
    st.push(oldCheque ? upd(c, 'yj_cheques', cid, crow) : ins(c, 'yj_cheques', { id: cid, ...crow }));
  }
  const lines = isRec ? [
    { ledger: p.is_pdc ? LED.PDC_IN_HAND : bank.ledger, dr: amount },
    { ledger: LED.DISCOUNT, dr: discT }, { ledger: LED.RATE_DIFF, dr: rdT }, { ledger: LED.TDS_RECEIVABLE, dr: tdsT },
    { ledger: LED.DEBTORS, party: party.id, cr: amount + discT + rdT + tdsT }
  ] : [
    { ledger: LED.CREDITORS, party: party.id, dr: amount + tdsT + discT },
    { ledger: bank.ledger, cr: amount }, { ledger: LED.TDS_PAYABLE, cr: tdsT }, { ledger: LED.DISCOUNT, cr: discT }
  ];
  st.push(post(c, { date, vtype: LABEL[vt], vno: no, src_type: 'voucher', src_id: vid, narration: p.narration || (isRec ? 'Receipt from ' : 'Payment to ') + party.name, lines }));
  const kinds = isRec ? RCPT_KINDS : PAY_KINDS;
  for (const r of rows) for (const [kind, key] of kinds) {
    const a = r.amt[key];
    if (!a) continue;
    st.push(alloc(c, { bill_id: r.bill_id, date, kind, amount: a, src_type: 'voucher', src_id: vid, src_no: kind === 'debit_note' ? dn.dn_no : no }));
  }
  for (const r of rows) {
    const t = r.amt.tds;
    if (!t) continue;
    const base = isRec ? r.amt.adj + r.amt.disc + r.amt.rdiff + t : r.amt.pay + r.amt.dn + r.amt.disc + t;
    st.push(tdsEntry(c, { date, direction: isRec ? 'receivable' : 'payable', section: p.tds_section || party.tds_section || '', party_id: party.id, pan: party.pan || null,
      base, rate_bp: r.tds_bp || 0, amount: t, src_type: 'voucher', src_id: vid, doc_no: no }));
  }
  st.push(audit(c, { action: ex ? 'edit' : 'add', screen: isRec ? 'Receipts' : 'Payments', tbl: 'yj_vouchers', row_id: vid, doc_no: no,
    old: ex ? { date: ex.date, amount: ex.amount, mode: ex.mode, status: ex.status } : null, new: { date, amount, mode, party: party.name, bills: rows.length } }));
  return st;
}

async function create(c, vt) {
  need(c, ...WRITE);
  const p = await plan(c, vt, c.body, null);
  const r = await withNo(c, vt, p.date, async no => build(c, p, no));
  return { id: p.vid, voucher_no: r.no };
}

async function edit(c, vt) {
  need(c, ...WRITE);
  const ex = await loadV(c, vt);
  // YJC-01: a receipt / payment made from a Bank Import line is changed there (its bank line would no longer match)
  if (ex.bank_line_id) throw err(409, 'This entry came from Bank Import: change it there');
  const p = await plan(c, vt, c.body, ex);
  await batch(c.db, build(c, p, ex.voucher_no));
  return { id: ex.id, voucher_no: ex.voucher_no };
}

// reverses the ledger, the bill allocations and the TDS register of one voucher (and its cheque deposit entry)
function reverse(c, v, ch) {
  const s = [unpost(c, 'voucher', v.id), unalloc(c, 'voucher', v.id), untds(c, 'voucher', v.id)];
  if (ch) s.push(unpost(c, 'cheque', ch.id));
  return s;
}

async function cancel(c, vt) {
  need(c, ...WRITE);
  const v = await loadV(c, vt);
  if (!LIVE.includes(v.status)) throw err(409, LABEL[vt] + ' is already ' + v.status);
  if (v.bank_line_id) throw err(409, 'This entry came from Bank Import: unpost the line there');   // YJC-01
  await checkLock(c, v.date);
  const reason = V.str(c.body, 'reason', { req: true, max: 200, label: 'Reason' });
  const ch = await first(c.db, 'SELECT * FROM yj_cheques WHERE voucher_id=?', v.id);
  if (ch && ch.status === 'cleared') throw err(409, 'The cheque is already cleared. Use Cheque Return instead');
  if (ch && ch.deposit_date) await checkLock(c, ch.deposit_date);
  const st = reverse(c, v, ch);
  st.push(upd(c, 'yj_vouchers', v.id, { status: 'cancelled', on_account: 0 }));
  if (ch) st.push(upd(c, 'yj_cheques', ch.id, { status: 'returned', return_date: c.today, return_reason: 'Voucher cancelled: ' + reason }));
  st.push(audit(c, { action: 'cancel', screen: LABEL[vt] + 's', tbl: 'yj_vouchers', row_id: v.id, doc_no: v.voucher_no, old: { status: v.status, amount: v.amount }, new: { status: 'cancelled' }, note: reason }));
  await batch(c.db, st);
  return { ok: true };
}

// part of a receipt / payment that is on account: adjusted now against open bills of the same party
async function adjust(c, vt) {
  need(c, ...WRITE);
  const v = await loadV(c, vt);
  if (!LIVE.includes(v.status)) throw err(409, LABEL[vt] + ' is ' + v.status);
  const rem = await onAccountOf(c.db, v);
  const date = V.date(c.body, 'date', { def: c.today });
  if (date < v.date) throw err(400, 'The adjustment cannot be dated before the ' + LABEL[vt].toLowerCase() + ' of ' + calc.dmy(v.date));
  await checkLock(c, date);
  const req = V.arr(c.body, 'bills', { req: true, max: 300, label: 'Bills' }).map(r => ({ bill_id: V.id(r, 'bill_id', { req: true, label: 'Bill' }), amount: V.int(r, 'amount', { req: true, min: 1, label: 'Amount' }) }));
  const total = req.reduce((t, r) => t + r.amount, 0);
  if (total > rem) throw err(400, 'Only Rs ' + fmt(rem) + ' is on account. Adjust no more than that');
  // each bill once: two rows for one bill would each pass the pending check and over-allocate it
  if (new Set(req.map(r => r.bill_id)).size !== req.length) throw err(400, 'A bill is listed twice');
  const rows = await checkRows(c, req.map(r => ({ bill_id: r.bill_id, amt: { adj: r.amount }, total: r.amount })), v.vtype === 'receipt' ? 'R' : 'P', v.party_id, null);
  const st = rows.map(r => alloc(c, { bill_id: r.bill_id, date, kind: 'payment', amount: r.total, src_type: 'voucher', src_id: v.id, src_no: v.voucher_no }));
  st.push(audit(c, { action: 'adjust', screen: LABEL[vt] + 's', tbl: 'yj_allocs', row_id: v.id, doc_no: v.voucher_no, new: { adjusted: total, bills: rows.length } }));
  await batch(c.db, st);
  return { ok: true, on_account: rem - total };
}

/* ---------- cheques (PDC register) ---------- */
async function chequeOf(c) { return mustGet(c.db, 'yj_cheques', c.p.id, 'Cheque'); }

// PDC in hand -> bank on its date (or later)
async function deposit(c) {
  need(c, ...WRITE);
  const ch = await chequeOf(c);
  if (ch.direction !== 'received' || ch.status !== 'in_hand') throw err(409, 'Only a PDC in hand can be deposited');
  const b = c.body, date = V.date(b, 'date', { def: c.today });
  const bank = await mustGet(c.db, 'yj_banks', V.id(b, 'bank_id', { req: true, label: 'Bank account' }), 'Bank account');
  if (!bank.active) throw err(400, bank.bank_name + ' is not active');
  if (date < ch.cheque_date) throw err(400, 'The cheque is dated ' + calc.dmy(ch.cheque_date) + '. Deposit it on or after that date');
  await checkLock(c, date);
  const v = await mustGet(c.db, 'yj_vouchers', ch.voucher_id, 'Receipt');
  await batch(c.db, [
    post(c, { date, vtype: 'Receipt', vno: v.voucher_no, src_type: 'cheque', src_id: ch.id, narration: 'PDC deposited: ' + ch.cheque_no,
      lines: [{ ledger: bank.ledger_id, dr: ch.amount }, { ledger: LED.PDC_IN_HAND, cr: ch.amount }] }),
    upd(c, 'yj_cheques', ch.id, { status: 'deposited', deposit_date: date, deposit_ledger_id: bank.ledger_id }),
    upd(c, 'yj_vouchers', v.id, { status: 'posted', bank_ledger_id: bank.ledger_id }),
    audit(c, { action: 'deposit', screen: 'PDC / Cheque Register', tbl: 'yj_cheques', row_id: ch.id, doc_no: ch.cheque_no, new: { deposit_date: date, bank: bank.bank_name } })
  ]);
  return { ok: true };
}

async function clearCheque(c) {
  need(c, ...WRITE);
  const ch = await chequeOf(c);
  const ok = ch.direction === 'received' ? ch.status === 'deposited' : ['in_hand', 'deposited'].includes(ch.status);
  if (!ok) throw err(409, ch.status === 'cleared' ? 'The cheque is already cleared' : 'This cheque cannot be marked cleared now');
  const date = V.date(c.body, 'date', { def: c.today });
  if (ch.deposit_date && date < ch.deposit_date) throw err(400, 'The cheque was deposited on ' + calc.dmy(ch.deposit_date) + '. It cannot clear before that day');
  await batch(c.db, [upd(c, 'yj_cheques', ch.id, { status: 'cleared', clear_date: date }),
    audit(c, { action: 'clear', screen: 'PDC / Cheque Register', tbl: 'yj_cheques', row_id: ch.id, doc_no: ch.cheque_no, new: { clear_date: date } })]);
  return { ok: true };
}

// a bounced cheque: the receipt (or payment) is reversed, the bills open again, bank charges are booked
async function returnCheque(c) {
  need(c, ...WRITE);
  const ch = await chequeOf(c);
  if (!ch.voucher_id) throw err(400, 'This cheque has no receipt or payment');
  if (ch.status === 'returned') throw err(409, 'This cheque is already returned');
  const v = await mustGet(c.db, 'yj_vouchers', ch.voucher_id, 'Voucher');
  if (!LIVE.includes(v.status)) throw err(409, 'This entry is ' + v.status);
  const b = c.body, date = V.date(b, 'return_date', { req: true, label: 'Return date' });
  if (ch.deposit_date && date < ch.deposit_date) throw err(400, 'The cheque was deposited on ' + calc.dmy(ch.deposit_date) + '. It cannot be returned before that day');
  await checkLock(c, date);
  // the reversal takes the receipt's own postings back: its date and the deposit date must be open too
  await checkLock(c, v.date);
  if (ch.deposit_date) await checkLock(c, ch.deposit_date);
  const reason = V.str(b, 'reason', { req: true, max: 200, label: 'Reason' });
  const charges = V.int(b, 'bank_charges', { min: 0, label: 'Bank charges' });
  // HUNT-YJF-02 (EON-F09-006): a received PDC returned before it was deposited never reached the bank, so the bank charges
  // were not incurred: they are not posted to the bank ledger
  if (charges > 0 && ch.direction === 'received' && !ch.deposit_date) throw err(400, 'The cheque was not deposited, so no bank charges arise. Enter 0 bank charges');
  const st = reverse(c, v, ch);
  st.push(upd(c, 'yj_vouchers', v.id, { status: 'returned', on_account: 0 }));
  st.push(upd(c, 'yj_cheques', ch.id, { status: 'returned', return_date: date, return_reason: reason, bank_charges: charges }));
  if (charges > 0) {
    // F09-006: a cheque never deposited never reached the bank, so the bank is not credited: the charges go to the Bank Charges expense
    // ledger and the other side to Suspense (for the accountant to clear). A deposited cheque keeps the bank credit.
    const bc = await first(c.db, 'SELECT l.id, g.nature FROM yj_ledgers l LEFT JOIN yj_ledger_groups g ON g.id=l.group_id WHERE l.id=?', LED.BANK_CHARGES);
    if (!ch.deposit_date && (!bc || bc.nature !== 'expense')) throw err(409, 'No Bank Charges expense ledger found. Create it in Ledger & Groups, then record the charges again.');
    const other = ch.deposit_date ? v.bank_ledger_id : LED.SUSPENSE;
    st.push(post(c, { date, vtype: 'Expense', vno: v.voucher_no, src_type: 'cheque', src_id: ch.id, narration: 'Bank charges on returned cheque ' + ch.cheque_no,
      lines: [{ ledger: LED.BANK_CHARGES, dr: charges }, { ledger: other, cr: charges }] }));
  }
  st.push(audit(c, { action: 'return', screen: 'PDC / Cheque Register', tbl: 'yj_cheques', row_id: ch.id, doc_no: ch.cheque_no, old: { status: ch.status }, new: { status: 'returned', bank_charges: charges }, note: reason }));
  await batch(c.db, st);
  return { ok: true };
}

async function cheqList(c) {
  const direction = V.one(c.q, 'direction', ['received', 'issued'], { def: 'received' });
  const rows = await all(c.db, `SELECT ch.*, p.name AS party_name, v.voucher_no, v.vtype, v.status AS voucher_status, bk.bank_name AS deposit_bank,
      (SELECT group_concat(bl.doc_no, ', ') FROM yj_allocs a JOIN yj_bills bl ON bl.id=a.bill_id WHERE a.src_type='voucher' AND a.src_id=ch.voucher_id AND a.kind='payment') AS bill_nos
    FROM yj_cheques ch LEFT JOIN yj_vouchers v ON v.id=ch.voucher_id LEFT JOIN yj_parties p ON p.id=ch.party_id LEFT JOIN yj_banks bk ON bk.ledger_id=ch.deposit_ledger_id
    WHERE ch.direction=? ORDER BY ch.cheque_date, ch.created_at`, direction);
  const t = c.today, week = calc.addDays(t, 6);
  // a cancelled entry also parks its cheque as 'returned' (reason 'Voucher cancelled'): that is not a bounced cheque
  const bounced = rows.filter(r => r.status === 'returned' && !String(r.return_reason || '').startsWith('Voucher cancelled'));
  const inHand = rows.filter(r => r.status === 'in_hand');
  const kpi = {
    in_hand: inHand.reduce((s, r) => s + r.amount, 0), in_hand_n: inHand.length,
    due_today: inHand.filter(r => r.cheque_date === t).reduce((s, r) => s + r.amount, 0), due_today_n: inHand.filter(r => r.cheque_date === t).length,
    due_week: inHand.filter(r => r.cheque_date >= t && r.cheque_date <= week).reduce((s, r) => s + r.amount, 0), due_week_n: inHand.filter(r => r.cheque_date >= t && r.cheque_date <= week).length,
    returned_n: bounced.length, returned: bounced.reduce((s, r) => s + r.amount, 0)
  };
  return { rows, kpi };
}

/* ---------- lists, views, lookups ---------- */
const ROLE_SQL = 'p.is_customer AS p_customer, p.is_weaver AS p_weaver, p.is_mill AS p_mill, p.is_jobber AS p_jobber, p.is_broker AS p_broker, p.is_transport AS p_transport, p.is_supplier AS p_supplier';
function roleText(r) { return Object.keys(ROLE_WORD).filter(k => r['p_' + k]).map(k => ROLE_WORD[k]).join(', '); }

async function listV(c, vt) {
  need(c, ...READ);
  const from = V.date(c.q, 'from', { req: true }), to = V.date(c.q, 'to', { req: true });
  if (from > to) throw err(400, 'The From date is after the To date');
  const party = V.id(c.q, 'party_id');
  const args = [vt, from, to]; if (party) args.push(party);
  // the list and every figure of the cards are asked for together (was one after the other)
  const rowsP = all(c.db, `SELECT v.*, p.name AS party_name, ${ROLE_SQL}, br.name AS broker_name, bk.bank_name AS bank_name,
      ch.id AS cheque_id, ch.status AS cheque_status, ch.cheque_date AS cheque_due, ch.bank_name AS drawee_bank,
      (SELECT COALESCE(SUM(a.amount),0) FROM yj_allocs a WHERE a.src_type='voucher' AND a.src_id=v.id AND a.kind='payment') AS adjusted,
      (SELECT COUNT(DISTINCT a.bill_id) FROM yj_allocs a WHERE a.src_type='voucher' AND a.src_id=v.id AND a.kind='payment') AS bill_count,
      (SELECT group_concat(bl.doc_no, ', ') FROM yj_allocs a JOIN yj_bills bl ON bl.id=a.bill_id WHERE a.src_type='voucher' AND a.src_id=v.id AND a.kind='payment') AS bill_nos
    FROM yj_vouchers v LEFT JOIN yj_parties p ON p.id=v.party_id LEFT JOIN yj_parties br ON br.id=v.broker_id
      LEFT JOIN yj_banks bk ON bk.ledger_id=v.bank_ledger_id LEFT JOIN yj_cheques ch ON ch.voucher_id=v.id
    WHERE v.vtype=? AND v.date BETWEEN ? AND ?${party ? ' AND v.party_id=?' : ''} ORDER BY v.date DESC, v.voucher_no DESC`, ...args);
  const kP = first(c.db, "SELECT COALESCE(SUM(CASE WHEN date=? THEN amount ELSE 0 END),0) AS today, COALESCE(SUM(CASE WHEN date BETWEEN ? AND ? THEN amount ELSE 0 END),0) AS month FROM yj_vouchers WHERE vtype=? AND status IN ('posted','pdc')",
    c.today, c.today.slice(0, 8) + '01', c.today, vt);
  const accP = all(c.db, `SELECT v.amount - COALESCE((SELECT SUM(a.amount) FROM yj_allocs a WHERE a.src_type='voucher' AND a.src_id=v.id AND a.kind='payment'),0) AS rem FROM yj_vouchers v WHERE v.vtype=? AND v.status IN ('posted','pdc')`, vt);
  const extraP = vt === 'receipt'
    ? Promise.all([first(c.db, "SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS n FROM yj_cheques WHERE direction='received' AND status='in_hand'"),
      first(c.db, "SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS n FROM yj_cheques WHERE direction='received' AND status='returned' AND return_date BETWEEN ? AND ? AND NOT (return_reason LIKE 'Voucher cancelled%')", from, to)])
    : Promise.all([outstanding(c.db, { side: 'P', asOn: c.today }), c.settings(), first(c.db, "SELECT COALESCE(SUM(amount),0) AS s FROM yj_tds_entries WHERE direction='payable' AND tds_challan_id IS NULL")]);
  const [rows, k, acc, extra] = await Promise.all([rowsP, kP, accP, extraP]);
  const out = rows.map(r => {
    const on_account = LIVE.includes(r.status) ? Math.max(0, r.amount - r.adjusted) : 0;
    const { p_customer, p_weaver, p_mill, p_jobber, p_broker, p_transport, p_supplier, ...rest } = r;
    return { ...rest, role: roleText(r), on_account, bank_name: r.bank_name || (r.bank_ledger_id === LED.CASH ? 'Cash' : '') };
  });
  const kpi = { today: k.today, month: k.month, on_account: acc.reduce((s, x) => s + Math.max(0, x.rem), 0) };
  if (vt === 'receipt') {
    const [pdc, ret] = extra;
    Object.assign(kpi, { pdc_in_hand: pdc.s, pdc_n: pdc.n, returned: ret.s, returned_n: ret.n });
  } else {
    const [open, s, tds] = extra, week = calc.addDays(c.today, 6);
    let due_week = 0, overdue = 0, msme_n = 0, msme_amt = 0;
    for (const r of open) {
      if (r.due_date < c.today) overdue += r.pending;
      else if (r.due_date <= week) due_week += r.pending;
      if (r.msme) { const lim = r.msme_agreement ? s.msme_days : s.msme_days_no_agreement; if (r.days >= lim - s.msme_alert_before) { msme_n++; msme_amt += r.pending; } }
    }
    Object.assign(kpi, { due_week, overdue, msme_n, msme_amt, tds_to_deposit: tds.s });
  }
  return { rows: out, kpi };
}

const billRow = r => ({ id: r.id, doc_no: r.doc_no, doc_type: r.doc_type, doc_date: r.doc_date, due_date: r.due_date, days: r.days, over_days: r.over_days,
  amount: r.amount, paid: r.paid, pending: r.pending, interest: r.interest, interest_bp: r.interest_bp, broker_id: r.broker_id || null, broker_name: r.broker_name || '', msme: r.msme || 0 });

async function openBills(c, side) {
  need(c, ...READ);
  const party_id = V.id(c.q, 'party_id', { req: true, label: 'Party' });
  const asOn = V.date(c.q, 'as_on', { def: c.today });
  const rows = await outstanding(c.db, { side, party_id, asOn });
  // editing an entry: its own uses of each bill (payment, discount, TDS, debit note, rate difference) go back to the bill
  const own = V.id(c.q, 'voucher_id');
  if (own) {
    const mine = await all(c.db, "SELECT bill_id, SUM(amount) AS s FROM yj_allocs WHERE src_type='voucher' AND src_id=? GROUP BY bill_id", own);
    const m = new Map(mine.map(x => [x.bill_id, x.s]));
    for (const r of rows) r.pending += m.get(r.id) || 0;
  }
  return { rows: rows.map(billRow) };
}

async function debitNotes(c) {
  need(c, ...READ);
  const party_id = V.id(c.q, 'party_id', { req: true, label: 'Party' });
  // the payment being edited gives back its own use of a note, so that note can be picked again
  const own = V.id(c.q, 'voucher_id') || '';
  const rows = await all(c.db, `SELECT d.id, d.dn_no, d.date, d.total, d.total - COALESCE((SELECT SUM(a.amount) FROM yj_allocs a WHERE a.kind='debit_note' AND a.src_no=d.dn_no AND NOT (a.src_type='voucher' AND a.src_id=?)),0) AS left
    FROM yj_debit_notes d WHERE d.party_id=? AND d.cancelled=0 ORDER BY d.date DESC, d.dn_no DESC`, own, party_id);
  return { rows: rows.filter(r => r.left > 0) };
}

async function viewV(c, vt) {
  need(c, ...READ);
  const v = await loadV(c, vt);
  const party = await first(c.db, 'SELECT id, name, gstin, pan, address, city, pin, state, phone FROM yj_parties WHERE id=?', v.party_id);
  const bank = await first(c.db, 'SELECT bank_name, ac_no, ifsc FROM yj_banks WHERE ledger_id=?', v.bank_ledger_id);
  const cheque = await first(c.db, 'SELECT * FROM yj_cheques WHERE voucher_id=?', v.id);
  const bills = await all(c.db, `SELECT a.kind, a.amount, a.src_no, bl.id AS bill_id, bl.doc_no, bl.doc_date, bl.due_date, bl.amount AS bill_amount
    FROM yj_allocs a JOIN yj_bills bl ON bl.id=a.bill_id WHERE a.src_type='voucher' AND a.src_id=? ORDER BY bl.due_date, bl.doc_no, a.kind`, v.id);
  const gl = await all(c.db, `SELECT g.src_type, g.date, g.dr, g.cr, g.narration, l.name AS ledger_name, p.name AS party_name
    FROM yj_gl g LEFT JOIN yj_ledgers l ON l.id=g.ledger_id LEFT JOIN yj_parties p ON p.id=g.party_id
    WHERE (g.src_type='voucher' AND g.src_id=?) OR (g.src_type='cheque' AND g.src_id=?) ORDER BY g.src_type, g.dr DESC, g.created_at`, v.id, cheque ? cheque.id : '');
  return { voucher: { ...v, on_account: await onAccountOf(c.db, v) }, party: party || null, bank: bank || null, cheque: cheque || null, bills, gl, company: await companyRow(c.db) };
}

export const routes = [
  ['GET', 'receipts', c => listV(c, 'receipt'), { roles: READ }],
  ['GET', 'receipts/bills', c => openBills(c, 'R'), { roles: READ }],
  ['POST', 'receipts', c => create(c, 'receipt'), { roles: WRITE }],
  ['GET', 'receipts/:id', c => viewV(c, 'receipt'), { roles: READ }],
  ['PUT', 'receipts/:id', c => edit(c, 'receipt'), { roles: WRITE }],
  ['POST', 'receipts/:id/cancel', c => cancel(c, 'receipt'), { roles: WRITE }],
  ['POST', 'receipts/:id/adjust', c => adjust(c, 'receipt'), { roles: WRITE }],
  ['GET', 'payments', c => listV(c, 'payment'), { roles: READ }],
  ['GET', 'payments/bills', c => openBills(c, 'P'), { roles: READ }],
  ['GET', 'payments/debit-notes', debitNotes, { roles: READ }],
  ['POST', 'payments', c => create(c, 'payment'), { roles: WRITE }],
  ['GET', 'payments/:id', c => viewV(c, 'payment'), { roles: READ }],
  ['PUT', 'payments/:id', c => edit(c, 'payment'), { roles: WRITE }],
  ['POST', 'payments/:id/cancel', c => cancel(c, 'payment'), { roles: WRITE }],
  ['POST', 'payments/:id/adjust', c => adjust(c, 'payment'), { roles: WRITE }],
  ['GET', 'cheques', cheqList, { roles: READ }],
  ['POST', 'cheques/:id/deposit', deposit, { roles: WRITE }],
  ['POST', 'cheques/:id/clear', clearCheque, { roles: WRITE }],
  ['POST', 'cheques/:id/return', returnCheque, { roles: WRITE }]
];
