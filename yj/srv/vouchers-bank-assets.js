/* YJ server area: vouchers-bank-assets
   Screens: Journal / Contra / Expense (finance/vouchers), Bank Import (finance/bank), Fixed Assets (finance/assets).
   API path prefixes owned by this file (under /api/yj/): vouchers, bank, assets
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'.

   Voucher posting: every voucher stores its lines (yj_voucher_lines) and posts the same lines to the ledger (yj_gl) in one batch.
   Journal  : any lines, debit = credit.
   Contra   : To (Dr) / From (Cr), both Bank or Cash accounts.
   Expense  : Dr expense ledger (taxable) + input GST; Cr paid-from bank/cash, or Cr Creditors + party (a payable bill), and Cr TDS Payable.
   Bank rows: Receipt / Payment (party, bills settled oldest first), Contra (bank or cash ledger), Expense / Journal (other ledger).
   Fixed assets: purchase = journal (Dr Fixed Assets, Cr bank/cash); depreciation = journal per FY (Dr Depreciation, Cr Fixed Assets);
   sale / scrap = journal (bank Dr, Fixed Assets Cr the written-down value, loss on L_LOSS_SALE, gain on L_GAIN_SALE; scrap writes off the whole value, so it is a loss too). Old entries are not moved. */
import { guard, raced, err, V, all, first, batch, ins, upd, audit, checkLock, need, withNo, takeNo, giveBack, post, unpost, uncost, costItem,
  bill, alloc, unalloc, cancelBill, outstanding, billPending, tdsFor, tdsEntry, untds, tdsInChallan, gstFor, party, rolesOf, ledgerBalance, allIn, mustGet, newId, LED, calc, stmt } from '../core.js';

const SCREEN_V = 'Journal / Contra / Expense', SCREEN_B = 'Bank Import', SCREEN_A = 'Fixed Assets';
const WRITE = ['owner', 'accountant'];
const PAY_ROLES = ['weaver', 'mill', 'jobber', 'broker', 'transport', 'supplier'];
const KEY = { journal: 'journal', contra: 'contra', expense: 'expense', receipt: 'receipt', payment: 'payment', depreciation: 'journal' };
const GLT = { journal: 'Journal', contra: 'Contra', expense: 'Expense', receipt: 'Receipt', payment: 'Payment', depreciation: 'Depreciation' };
const EDITABLE = ['journal', 'contra', 'expense'];
const sha256 = async s => { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''); };
// finance reads: owner, accountant and viewer only (godown and sales never see amounts here)
const R = fn => c => { need(c, 'owner', 'accountant', 'viewer'); return fn(c); };
const fyEnd = fy => calc.fyRange('20' + fy.slice(0, 2) + '-04-01')[1];

/* ---------- shared pieces ---------- */
async function ledgerOf(db, id, label) {
  if (!id) throw err(400, (label || 'Ledger') + ' is needed');
  const l = await first(db, 'SELECT id, name, kind FROM yj_ledgers WHERE id=? AND active=1', id);
  if (!l) throw err(400, (label || 'Ledger') + ' is not found');
  return l;
}
// lines as entered: [{ ledger_id, party_id, dr, cr, narration }], empty rows dropped; debit must equal credit
function parseLines(b) {
  const rows = V.arr(b, 'lines', { req: true, max: 60, label: 'Lines' }), out = [];
  rows.forEach((r, i) => {
    const dr = V.int(r, 'dr', { min: 0, max: 1e12, label: 'Debit' }), cr = V.int(r, 'cr', { min: 0, max: 1e12, label: 'Credit' });
    if (!dr && !cr) return;
    if (dr && cr) throw err(400, 'Line ' + (i + 1) + ': enter either debit or credit, not both');
    const ledger_id = V.id(r, 'ledger_id', { label: 'Ledger' });
    if (!ledger_id) throw err(400, 'Line ' + (i + 1) + ': pick a ledger');
    out.push({ ledger_id, party_id: V.id(r, 'party_id', { label: 'Party' }), dr, cr, narration: V.str(r, 'narration', { max: 200 }) || null });
  });
  if (out.length < 2) throw err(400, 'Add at least two lines with an amount');
  const sd = out.reduce((s, l) => s + l.dr, 0), sc = out.reduce((s, l) => s + l.cr, 0);
  if (sd !== sc) throw err(400, 'Debit and credit must be equal: Dr Rs ' + calc.fmtRs(sd) + ', Cr Rs ' + calc.fmtRs(sc));
  return out;
}
async function checkLines(db, lines) {
  for (const l of lines) { await ledgerOf(db, l.ledger_id, 'Ledger'); if (l.party_id && !(await party(db, l.party_id))) throw err(400, 'Party is not found'); }
}
// warn when a cash account would go below zero after the credits of this entry (back = credits of the entry being replaced)
async function cashWarn(c, credits, back) {
  const w = [], by = new Map();
  for (const x of credits) by.set(x.ledger, (by.get(x.ledger) || 0) + x.cr);
  for (const x of back || []) by.set(x.ledger, (by.get(x.ledger) || 0) - x.cr);
  for (const [id, cr] of by) {
    if (cr <= 0) continue;
    const l = await first(c.db, 'SELECT name, kind FROM yj_ledgers WHERE id=?', id);
    if (!l || l.kind !== 'cash') continue;
    const bal = (await ledgerBalance(c.db, id)).bal;
    if (bal - cr < 0) w.push(l.name + ' balance would go below zero (Rs ' + calc.fmtRs(bal - cr) + ')');
  }
  return w;
}
// the header and the lines of a voucher: rows + GL posting (no number is taken here)
function voucherBody(c, id, no, vtype, d, header, lines, extra) {
  return [
    ...lines.map(l => ins(c, 'yj_voucher_lines', { id: newId('vl'), voucher_id: id, ledger_id: l.ledger_id, party_id: l.party_id || null, dr: l.dr, cr: l.cr, narration: l.narration || null })),
    post(c, { date: d.date, vtype: GLT[vtype], vno: no, src_type: 'voucher', src_id: id, narration: d.narration || null,
      lines: lines.map(l => ({ ledger: l.ledger_id, party: l.party_id || null, dr: l.dr, cr: l.cr, narration: l.narration || null })) }),
    ...(extra || [])
  ].flat();
}
function voucherRow(id, no, vtype, d, header) {
  return { id, vtype, voucher_no: no, date: d.date, narration: d.narration || null, status: 'posted', ...header };
}
// reversal of everything a voucher posted (ledger, cost, TDS, bill, allocations); the rows stay (documents are never deleted)
async function reverseStmts(c, v) {
  await tdsInChallan(c.db, 'voucher', v.id); // F19-003: TDS already in a deposited challan
  const out = [unpost(c, 'voucher', v.id), uncost(c, 'voucher', v.id), untds(c, 'voucher', v.id), unalloc(c, 'voucher', v.id)];
  if (v.vtype === 'expense') {
    const b = await first(c.db, "SELECT id, amount FROM yj_bills WHERE doc_type='expense' AND doc_id=? AND cancelled=0", v.id);
    if (b) { if ((await billPending(c.db, b.id)) !== b.amount) throw err(409, 'This bill is already settled against a payment. Cancel that payment first.'); out.push(cancelBill(c, 'expense', v.id)); }
  }
  out.push(stmt(c.db, "UPDATE yj_bank_lines SET status='new', voucher_id=NULL, updated_by=?, updated_at=? WHERE voucher_id=?", c.u.id, c.now, v.id));
  return out;
}
const linkedAsset = (db, id) => first(db, 'SELECT asset_id, kind FROM yj_asset_links WHERE voucher_id=?', id);

/* ---------- vouchers: journal / contra / expense ---------- */
async function journalInput(c, b) {
  const date = V.date(b, 'date', { req: true, label: 'Date' }), narration = V.str(b, 'narration', { max: 300 });
  const lines = parseLines(b); await checkLock(c, date); await checkLines(c.db, lines);
  const total = lines.reduce((s, l) => s + l.dr, 0);
  return { d: { date, narration }, lines, header: { amount: total, mode: null }, warnings: await cashWarn(c, lines.map(l => ({ ledger: l.ledger_id, cr: l.cr }))) };
}
async function contraInput(c, b) {
  const date = V.date(b, 'date', { req: true, label: 'Date' }), narration = V.str(b, 'narration', { max: 300 });
  const amount = V.int(b, 'amount', { req: true, min: 1, label: 'Amount' }), mode = V.one(b, 'mode', ['cash', 'cheque', 'neft', 'rtgs', 'upi', 'other'], { def: 'other' });
  const from = await ledgerOf(c.db, V.id(b, 'from_ledger_id', { req: true, label: 'From account' }), 'From account');
  const to = await ledgerOf(c.db, V.id(b, 'to_ledger_id', { req: true, label: 'To account' }), 'To account');
  if (from.id === to.id) throw err(400, 'From and To must be different accounts');
  if (!['cash', 'bank'].includes(from.kind) || !['cash', 'bank'].includes(to.kind)) throw err(400, 'Contra is only between a Bank and a Cash account');
  await checkLock(c, date);
  const lines = [{ ledger_id: to.id, dr: amount, cr: 0, narration }, { ledger_id: from.id, dr: 0, cr: amount, narration }];
  return { d: { date, narration }, lines, header: { bank_ledger_id: from.id, to_ledger_id: to.id, mode, cheque_no: V.str(b, 'cheque_no', { max: 60 }) || null, amount },
    warnings: await cashWarn(c, [{ ledger: from.id, cr: amount }]) };
}
// expense: taxable amount + GST by company / party state; TDS if a section is given and the party is set; paid now or on credit to the party
async function expenseInput(c, b) {
  const db = c.db, date = V.date(b, 'date', { req: true, label: 'Date' }), narration = V.str(b, 'narration', { max: 300 });
  const exp = await ledgerOf(db, V.id(b, 'expense_ledger_id', { req: true, label: 'Expense ledger' }), 'Expense ledger');
  const party_id = V.id(b, 'party_id', { label: 'Party' }), p = party_id ? await party(db, party_id) : null;
  if (party_id && !p) throw err(400, 'Party is not found');
  const taxable = V.int(b, 'taxable', { req: true, min: 1, label: 'Amount' }), gst_bp = V.int(b, 'gst_bp', { min: 0, max: 3000, def: 0, label: 'GST %' });
  const bill_no = V.str(b, 'bill_no', { max: 60 }), paidOn = V.one(b, 'paid', ['paid', 'credit'], { def: 'paid' });
  let paidLed = null;
  if (paidOn === 'paid') { paidLed = await ledgerOf(db, V.id(b, 'paid_ledger_id', { req: true, label: 'Paid from' }), 'Paid from'); if (!['cash', 'bank'].includes(paidLed.kind)) throw err(400, 'Paid from must be a Cash or Bank account'); }
  else if (!p) throw err(400, 'Pick the party: a credit expense is owed to a party');
  await checkLock(c, date);
  const sets = await c.settings(), creditDays = p && p.credit_days > 0 ? p.credit_days : sets.default_credit_days;
  const g = await gstFor(c, party_id, taxable, gst_bp), tds_section = V.str(b, 'tds_section', { max: 20 }), warnings = [];
  if (tds_section && !p) throw err(400, 'Pick the party to deduct TDS from, or clear the TDS section'); // F09-004: no silent under-deduction
  let tds = 0, tdsInfo = null;
  if (tds_section && p) {
    tdsInfo = await tdsFor(c, { party_id, section: tds_section, base: taxable, date, exclude_src_id: (c.p && c.p.id) || '' });   // an edit does not count itself in the year base
    if (tdsInfo.applies) tds = tdsInfo.amount;
    if (tdsInfo.no_pan && tdsInfo.applies) warnings.push('This party has no PAN: TDS is deducted at ' + calc.fmtPct(tdsInfo.bp) + ' (Sec 206AA)');
    else if (tdsInfo.no_pan) warnings.push('PAN is not there for this party: check the TDS rate');
  }
  const total = taxable + g.tax, net = total - tds;
  const lines = [{ ledger_id: exp.id, dr: taxable, cr: 0, narration }];
  if (g.cgst) lines.push({ ledger_id: LED.CGST_IN, dr: g.cgst, cr: 0 });
  if (g.sgst) lines.push({ ledger_id: LED.SGST_IN, dr: g.sgst, cr: 0 });
  if (g.igst) lines.push({ ledger_id: LED.IGST_IN, dr: g.igst, cr: 0 });
  if (tds) lines.push({ ledger_id: LED.TDS_PAYABLE, party_id, dr: 0, cr: tds });
  lines.push(paidLed ? { ledger_id: paidLed.id, dr: 0, cr: net } : { ledger_id: LED.CREDITORS, party_id, dr: 0, cr: net });
  let cost_ref_type = V.one(b, 'cost_ref_type', ['', 'grey_lot', 'mill_challan', 'job_challan'], { def: '' }) || null, cost_ref_id = V.id(b, 'cost_ref_id', { label: 'Lot / challan' });
  if (cost_ref_type) {
    const T = { grey_lot: 'yj_grey_lots', mill_challan: 'yj_mill_challans', job_challan: 'yj_job_challans' }[cost_ref_type];
    await mustGet(db, T, cost_ref_id, 'Lot / challan');
  } else cost_ref_id = null;
  warnings.push(...(await cashWarn(c, paidLed ? [{ ledger: paidLed.id, cr: net }] : [])));
  return { d: { date, narration, party_id, tds_section, tdsInfo, p, exp, paidLed, bill_no, credit_days: creditDays, taxable, g, tds, net, total, cost_ref_type, cost_ref_id },
    lines, header: { party_id, to_ledger_id: exp.id, bank_ledger_id: paidLed ? paidLed.id : null, mode: null, amount: total, bill_no: bill_no || null,
      taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, tds, tds_section: tds_section || null, on_account: 0, cost_ref_type, cost_ref_id }, warnings };
}
// extra statements of an expense: its payable bill, TDS register row, cost on a lot / challan
function expenseExtra(c, id, no, x) {
  const out = [];
  if (!x.d.paidLed) out.push(bill(c, { side: 'P', party_id: x.d.party_id, doc_type: 'expense', doc_id: id, doc_no: no, doc_date: x.d.date, credit_days: x.d.credit_days, amount: x.d.net, itc: x.d.g.tax }).stmt);
  if (x.d.tds) out.push(tdsEntry(c, { date: x.d.date, direction: 'payable', section: x.d.tds_section, party_id: x.d.party_id, pan: x.d.tdsInfo.pan, base: x.d.taxable, rate_bp: x.d.tdsInfo.bp, amount: x.d.tds, src_type: 'voucher', src_id: id, doc_no: no }));
  if (x.d.cost_ref_type) out.push(costItem(c, { date: x.d.date, ref_type: x.d.cost_ref_type, ref_id: x.d.cost_ref_id, kind: 'expense', amount: x.d.taxable, src_type: 'voucher', src_id: id, note: x.d.exp.name + (x.d.bill_no ? ' ' + x.d.bill_no : '') }));
  return out;
}
const INPUT = { journal: journalInput, contra: contraInput, expense: expenseInput };

async function createVoucher(c, vtype) {
  need(c, ...WRITE);
  const x = await INPUT[vtype](c, c.body), id = newId('vc');
  const r = await withNo(c, KEY[vtype], x.d.date, async no => {
    return [ins(c, 'yj_vouchers', voucherRow(id, no, vtype, x.d, x.header)), voucherBody(c, id, no, vtype, x.d, x.header, x.lines,
      [...(vtype === 'expense' ? expenseExtra(c, id, no, x) : []), audit(c, { action: 'add', screen: SCREEN_V, tbl: 'yj_vouchers', row_id: id, doc_no: no, new: { vtype, date: x.d.date, amount: x.header.amount } })])];
  });
  return { id, voucher_no: r.no, warnings: x.warnings };
}
async function editVoucher(c) {
  need(c, ...WRITE);
  const old = await mustGet(c.db, 'yj_vouchers', c.p.id, 'Voucher');
  if (!EDITABLE.includes(old.vtype)) throw err(400, 'Only journal, contra and expense vouchers can be edited here');
  if (old.status !== 'posted') throw err(409, 'This voucher is cancelled');
  if (old.bank_line_id) throw err(409, 'This voucher came from Bank Import: change it there');
  if (await linkedAsset(c.db, old.id)) throw err(409, 'This voucher belongs to a fixed asset: change it in Fixed Assets');
  await checkLock(c, old.date);
  const x = await INPUT[old.vtype](c, c.body), id = old.id;
  const removal = [...(await reverseStmts(c, old)), stmt(c.db, 'DELETE FROM yj_voucher_lines WHERE voucher_id=?', id)];
  const hdr = voucherRow(id, old.voucher_no, old.vtype, x.d, x.header);
  delete hdr.id; delete hdr.vtype; delete hdr.voucher_no; delete hdr.status;
  await batch(c.db, [removal, upd(c, 'yj_vouchers', id, { ...hdr, status: 'posted' }), voucherBody(c, id, old.voucher_no, old.vtype, x.d, x.header, x.lines,
    [...(old.vtype === 'expense' ? expenseExtra(c, id, old.voucher_no, x) : []),
      audit(c, { action: 'edit', screen: SCREEN_V, tbl: 'yj_vouchers', row_id: id, doc_no: old.voucher_no, old: { date: old.date, amount: old.amount, narration: old.narration }, new: { date: x.d.date, amount: x.header.amount, narration: x.d.narration || null } })])]);
  return { id, voucher_no: old.voucher_no, warnings: x.warnings };
}
async function cancelVoucher(c) {
  need(c, ...WRITE);
  const v = await mustGet(c.db, 'yj_vouchers', c.p.id, 'Voucher');
  if (v.status === 'cancelled') throw err(409, 'Already cancelled');
  if (!EDITABLE.includes(v.vtype)) throw err(400, 'This voucher is cancelled from its own screen');
  if (v.bank_line_id) throw err(409, 'This voucher came from Bank Import: unpost the line there');
  if (await linkedAsset(c.db, v.id)) throw err(409, 'This voucher belongs to a fixed asset: cancel it from Fixed Assets');
  await checkLock(c, v.date);
  const reason = V.str(c.body, 'reason', { max: 200 });
  const st = [...(await reverseStmts(c, v)), upd(c, 'yj_vouchers', v.id, { status: 'cancelled' }),
    audit(c, { action: 'cancel', screen: SCREEN_V, tbl: 'yj_vouchers', row_id: v.id, doc_no: v.voucher_no, old: { amount: v.amount, date: v.date }, note: reason || null })];
  await batch(c.db, st);
  return { ok: true };
}
async function listVouchers(c) {
  const from = V.date(c.q, 'from', { req: true, label: 'From' }), to = V.date(c.q, 'to', { req: true, label: 'To' });
  if (from > to) throw err(400, 'The From date is after the To date');
  const today = c.today, mStart = today.slice(0, 8) + '01';
  // the list, the month figures and the cash / bank balances are asked for together (was one after the other)
  const balOf = async kind => { const ls = await all(c.db, `SELECT id FROM yj_ledgers WHERE kind='${kind}' AND active=1`); return (await Promise.all(ls.map(l => ledgerBalance(c.db, l.id)))).reduce((t, b) => t + b.bal, 0); };
  const [rows, k, cashBal, bankBal] = await Promise.all([all(c.db, `SELECT v.*, (SELECT GROUP_CONCAT(l.name, ', ') FROM yj_voucher_lines vl JOIN yj_ledgers l ON l.id=vl.ledger_id WHERE vl.voucher_id=v.id AND vl.dr>0) AS dr_ledgers,
      (SELECT GROUP_CONCAT(l.name, ', ') FROM yj_voucher_lines vl JOIN yj_ledgers l ON l.id=vl.ledger_id WHERE vl.voucher_id=v.id AND vl.cr>0) AS cr_ledgers,
      (SELECT a.by_name FROM yj_audit a WHERE a.row_id=v.id AND a.action='add' LIMIT 1) AS user_name, p.name AS party_name
    FROM yj_vouchers v LEFT JOIN yj_parties p ON p.id=v.party_id
    WHERE v.vtype IN ('journal','contra','expense','depreciation') AND v.date BETWEEN ? AND ? ORDER BY v.date DESC, v.voucher_no DESC`, from, to),
    first(c.db, `SELECT COALESCE(SUM(CASE WHEN vtype='expense' AND date>=? AND date<=? AND status='posted' THEN amount END),0) AS exp_month,
      COALESCE(SUM(CASE WHEN date=? AND status='posted' THEN 1 END),0) AS today_n FROM yj_vouchers WHERE vtype IN ('journal','contra','expense')`, mStart, today, today),
    balOf('cash'), balOf('bank')]);
  const kpi = { expense_month: k.exp_month, vouchers_today: k.today_n, cash: cashBal, bank: bankBal };
  return { rows, kpi };
}
async function getVoucher(c) {
  const v = await mustGet(c.db, 'yj_vouchers', c.p.id, 'Voucher');
  const lines = await all(c.db, 'SELECT vl.*, l.name AS ledger_name, p.name AS party_name FROM yj_voucher_lines vl LEFT JOIN yj_ledgers l ON l.id=vl.ledger_id LEFT JOIN yj_parties p ON p.id=vl.party_id WHERE vl.voucher_id=? ORDER BY vl.rowid', v.id);
  const asset = await linkedAsset(c.db, v.id);
  return { voucher: { ...v, party_name: v.party_id ? ((await party(c.db, v.party_id)) || {}).name : null, editable: EDITABLE.includes(v.vtype) && v.status === 'posted' && !v.bank_line_id && !asset ? 1 : 0, asset_kind: asset ? asset.kind : null }, lines };
}
async function costRefs(c) {
  const lots = await all(c.db, 'SELECT id, lot_no AS label, date FROM yj_grey_lots WHERE cancelled=0 ORDER BY date DESC, lot_no DESC LIMIT 200');
  const mill = await all(c.db, "SELECT id, challan_no AS label, date FROM yj_mill_challans WHERE cancelled=0 ORDER BY date DESC, challan_no DESC LIMIT 200");
  const job = await all(c.db, 'SELECT id, challan_no AS label, date FROM yj_job_challans WHERE cancelled=0 ORDER BY date DESC, challan_no DESC LIMIT 200');
  return { lots, mill_challans: mill, job_challans: job };
}

/* ---------- bank import ---------- */
async function bankLedgerOf(db, id) {
  if (!id) throw err(400, 'Bank account is needed');
  const b = await first(db, 'SELECT ledger_id, bank_name FROM yj_banks WHERE ledger_id=? AND active=1', id);
  if (!b) throw err(400, 'Bank account is not found');
  return b;
}
// candidate book entries on the bank ledger: one per document (src), net = debit - credit on that bank ledger
async function bookCandidates(db, bankLed, from, to) {
  const rows = await all(db, `SELECT g.src_type, g.src_id, MAX(g.date) AS date, MAX(g.party_id) AS party_id, SUM(g.dr) - SUM(g.cr) AS net FROM yj_gl g
    WHERE g.ledger_id=? AND g.date BETWEEN ? AND ? GROUP BY g.src_type, g.src_id`, bankLed, calc.addDays(from, -4), calc.addDays(to, 4));
  const vids = rows.filter(r => r.src_type === 'voucher').map(r => r.src_id);
  const vinfo = vids.length ? new Map((await allIn(db, 'SELECT id, cheque_no, narration FROM yj_vouchers WHERE id IN (??)', vids)).map(v => [v.id, v])) : new Map();
  const pnames = new Map((await all(db, 'SELECT id, name FROM yj_parties')).map(p => [p.id, String(p.name).toLowerCase()]));
  return rows.map(r => { const v = vinfo.get(r.src_id) || {}; return { key: r.src_type + '|' + r.src_id, src_id: r.src_id, date: r.date, net: r.net, party_id: r.party_id,
    party_name: r.party_id ? pnames.get(r.party_id) || '' : '', cheque: v.cheque_no ? String(v.cheque_no).trim().toLowerCase() : '' }; });
}
// amount + UTR / cheque no + party name. Returns the lines to set as cleared (line id -> { src_id, party_id })
function matchLines(lines, cands, linked) {
  const used = new Set(), out = new Map();
  for (const ln of lines) {
    if (ln.status !== 'new') continue;
    const amt = ln.withdrawal || ln.deposit, sign = ln.withdrawal ? -1 : 1;
    if (!amt) continue;
    const narr = String(ln.narration || '').toLowerCase(), ref = String(ln.ref_no || '').trim().toLowerCase();
    const pool = cands.filter(k => !used.has(k.key) && !linked.has(k.src_id) && k.net === sign * amt && Math.abs(calc.daysBetween(k.date, ln.date)) <= 3);
    if (!pool.length) continue;
    const scored = pool.map(k => ({ k, s: (ref && k.cheque && k.cheque === ref ? 2 : 0) + (k.party_name && k.party_name.length >= 3 && narr.includes(k.party_name) ? 1 : 0) }))
      .sort((a, b) => b.s - a.s);
    const best = scored[0];
    if (best.s < 1 && pool.length !== 1) continue;
    used.add(best.k.key); out.set(ln.id, { src_id: best.k.src_id, party_id: best.k.party_id || null });
  }
  return out;
}
// remembered narration keyword: the first word of 3+ letters without digits (UTR / NEFT words skipped)
const SKIP_WORDS = ['neft', 'rtgs', 'imps', 'upi', 'chq', 'cheque', 'trf', 'transfer', 'inward', 'outward', 'the', 'and', 'ref', 'utr', 'to', 'by', 'from'];
export function keywordOf(narr) { const w = String(narr || '').toLowerCase().split(/[^a-z]+/).find(x => x.length >= 3 && !SKIP_WORDS.includes(x)); return w || ''; }
async function ruleFor(db, narr) {
  const k = keywordOf(narr); if (!k) return null;
  const rules = await all(db, 'SELECT * FROM yj_bank_rules');
  return rules.find(r => r.keyword === k) || null;
}
async function uploadStatement(c) {
  need(c, ...WRITE);
  const b = c.body, bank = await bankLedgerOf(c.db, V.id(b, 'bank_ledger_id', { req: true, label: 'Bank account' }));
  const file_name = V.str(b, 'file_name', { max: 200 }), file_hash = V.str(b, 'file_hash', { req: true, max: 128, label: 'File' });
  if (!/^[A-Za-z0-9]{16,128}$/.test(file_hash)) throw err(400, 'File is not valid');
  const dup = await first(c.db, 'SELECT id, file_name, created_at FROM yj_bank_imports WHERE file_hash=?', file_hash);
  if (dup) throw err(409, 'This statement is already loaded (' + (dup.file_name || 'same file') + '). Nothing was added.');
  const raw = V.arr(b, 'lines', { req: true, max: 3000, label: 'Statement lines' });
  const closing = b.closing_balance == null || b.closing_balance === '' ? null : V.int(b, 'closing_balance', { min: -1e12, max: 1e12, label: 'Closing balance' });
  const parsed = raw.map((r, i) => {
    const date = V.date(r, 'date', { req: true, label: 'Line ' + (i + 1) + ' date' });
    const withdrawal = V.int(r, 'withdrawal', { min: 0, max: 1e12, label: 'Withdrawal' }), deposit = V.int(r, 'deposit', { min: 0, max: 1e12, label: 'Deposit' });
    if (withdrawal && deposit) throw err(400, 'Line ' + (i + 1) + ' has both withdrawal and deposit');
    if (!withdrawal && !deposit) throw err(400, 'Line ' + (i + 1) + ' has no amount');
    const balance = r.balance == null || r.balance === '' ? null : V.int(r, 'balance', { min: -1e12, max: 1e12, label: 'Balance' });
    return { date, narration: V.str(r, 'narration', { max: 300 }), ref_no: V.str(r, 'ref_no', { max: 60 }), withdrawal, deposit, balance, bank_ledger_id: bank.ledger_id };
  });
  // line hash: bank + date + ref + amounts + balance + narration + occurrence among identical lines of this file
  const occ = new Map(), hashes = [];
  for (const p of parsed) {
    const base = [p.bank_ledger_id, p.date, p.ref_no, p.withdrawal, p.deposit, p.balance == null ? '' : p.balance, p.narration].join('|');
    const n = occ.get(base) || 0; occ.set(base, n + 1);
    p.line_hash = await sha256(base + '#' + n);
  }
  const existing = parsed.length ? new Set((await allIn(c.db, 'SELECT line_hash FROM yj_bank_lines WHERE line_hash IN (??)', parsed.map(p => p.line_hash))).map(r => r.line_hash)) : new Set();
  const fresh = parsed.filter(p => !existing.has(p.line_hash)), skipped = parsed.length - fresh.length;
  const dates = parsed.map(p => p.date).sort();
  const id = newId('bi'), rules = await all(c.db, 'SELECT * FROM yj_bank_rules');
  const rowsIn = fresh.map(p => ({ id: newId('bln'), import_id: id, bank_ledger_id: bank.ledger_id, date: p.date, narration: p.narration || null, ref_no: p.ref_no || null,
    withdrawal: p.withdrawal, deposit: p.deposit, balance: p.balance, line_hash: p.line_hash, party_id: null, ledger_id: null, voucher_id: null, alloc_json: null, status: 'new' }));
  // suggestions from remembered narrations, then matching against books (amount + UTR / party)
  for (const r of rowsIn) { const k = keywordOf(r.narration); const rule = k && rules.find(x => x.keyword === k); if (rule) { r.ledger_id = rule.ledger_id || null; r.party_id = rule.party_id || null; } }
  let matched = 0;
  if (rowsIn.length) {
    const cands = await bookCandidates(c.db, bank.ledger_id, dates[0], dates[dates.length - 1]);
    const linked = new Set((await all(c.db, 'SELECT voucher_id FROM yj_bank_lines WHERE bank_ledger_id=? AND voucher_id IS NOT NULL', bank.ledger_id)).map(x => x.voucher_id));
    const m = matchLines(rowsIn, cands, linked);
    for (const r of rowsIn) { const h = m.get(r.id); if (h) { r.status = 'cleared'; r.voucher_id = h.src_id; r.party_id = h.party_id || r.party_id; matched++; } }
  }
  const stmts = [ins(c, 'yj_bank_imports', { id, bank_ledger_id: bank.ledger_id, file_name: file_name || null, file_hash, period_from: dates[0], period_to: dates[dates.length - 1], closing_balance: closing, line_count: parsed.length }),
    insMany(c, 'yj_bank_lines', rowsIn), audit(c, { action: 'add', screen: SCREEN_B, tbl: 'yj_bank_imports', row_id: id, doc_no: file_name || null, new: { lines: parsed.length, added: fresh.length, skipped, matched } })].flat();
  await batch(c.db, stmts);
  return { id, lines: fresh.length, skipped, matched, suggested: rowsIn.filter(r => r.status === 'new' && (r.ledger_id || r.party_id)).length };   // YJC-03: a matched line is not a suggestion
}
function insMany(c, table, rows) { return rows.map(r => ins(c, table, r)); }
async function importDetail(c) {
  const imp = await mustGet(c.db, 'yj_bank_imports', c.p.id, 'Statement');
  const bank = await first(c.db, 'SELECT bank_name FROM yj_banks WHERE ledger_id=?', imp.bank_ledger_id);
  const lines = await all(c.db, `SELECT ln.*, p.name AS party_name, l.name AS ledger_name, v.voucher_no, v.vtype FROM yj_bank_lines ln
    LEFT JOIN yj_parties p ON p.id=ln.party_id LEFT JOIN yj_ledgers l ON l.id=ln.ledger_id LEFT JOIN yj_vouchers v ON v.id=ln.voucher_id
    WHERE ln.import_id=? ORDER BY ln.date, ln.rowid`, imp.id);
  const inserted = lines.length, matched = lines.filter(l => l.status === 'cleared').length;
  const ledgerPending = lines.filter(l => l.status === 'new' && !l.ledger_id && !l.party_id).length;
  const last = [...lines].reverse().find(l => l.balance != null);
  const statement = imp.closing_balance != null ? imp.closing_balance : last ? last.balance : null;
  const book = (await ledgerBalance(c.db, imp.bank_ledger_id, { upto: imp.period_to })).bal;
  const kpi = { lines: imp.line_count, matched, ledger_pending: ledgerPending, already: imp.line_count - inserted + matched, posted: lines.filter(l => l.status === 'posted').length,
    statement, book, diff: statement == null ? null : statement - book };
  return { import: { ...imp, bank_name: bank ? bank.bank_name : '' }, lines, kpi };
}
async function listImports(c) {
  const rows = await all(c.db, `SELECT i.*, b.bank_name FROM yj_bank_imports i LEFT JOIN yj_banks b ON b.ledger_id=i.bank_ledger_id ORDER BY i.created_at DESC LIMIT 200`);
  return { rows };
}
async function postLines(c) {
  need(c, ...WRITE);
  const req = V.arr(c.body, 'lines', { req: true, max: 300, label: 'Lines' });
  const taken = [], stmts = [], outBal = new Map(), allocs = new Map(), seen = new Set();
  try {
    for (const rq of req) {
      const id = V.id(rq, 'id', { req: true, label: 'Line' }), ln = await mustGet(c.db, 'yj_bank_lines', id, 'Bank line');
      if (seen.has(id)) throw err(400, 'The line dated ' + calc.dmy(ln.date) + ' is listed twice. Post it once.');   // YM12
      seen.add(id);
      if (ln.status !== 'new') throw err(409, 'The line dated ' + calc.dmy(ln.date) + ' is already posted or ignored');
      const ledger_id = V.id(rq, 'ledger_id') || ln.ledger_id, party_id = V.id(rq, 'party_id') || ln.party_id;
      if (!ledger_id && !party_id) throw err(400, 'Pick a ledger or a party for the line dated ' + calc.dmy(ln.date));
      await checkLock(c, ln.date);
      const bankRow = await bankLedgerOf(c.db, ln.bank_ledger_id), bankL = bankRow.ledger_id;
      const deposit = ln.deposit > 0, amount = deposit ? ln.deposit : ln.withdrawal, vid = newId('vc');
      let vtype, lines, header = { bank_ledger_id: bankL, amount, cheque_no: ln.ref_no || null, bank_line_id: id }, allocRows = [];
      if (party_id) {
        const p = await party(c.db, party_id); if (!p) throw err(400, 'Party is not found');
        // YJC-04: the same party rules as Receipts and Payments (a receipt comes from a customer, a payment goes to a supplier-type party)
        if (!p.active) throw err(400, p.name + ' is not active');
        if (deposit && !p.is_customer) throw err(400, p.name + ' is not a customer: receipts come from customers');
        if (!deposit && !rolesOf(p).some(r => PAY_ROLES.includes(r))) throw err(400, p.name + ' is not a weaver, mill, jobber, broker, transporter or supplier');
        vtype = deposit ? 'receipt' : 'payment';
        lines = deposit ? [{ ledger_id: bankL, dr: amount, cr: 0 }, { ledger_id: LED.DEBTORS, party_id, dr: 0, cr: amount }]
          : [{ ledger_id: LED.CREDITORS, party_id, dr: amount, cr: 0 }, { ledger_id: bankL, dr: 0, cr: amount }];
        header.party_id = party_id;
        // settle the oldest open bills first; the rest stays on account
        let rest = amount;
        const open = await outstanding(c.db, { side: deposit ? 'R' : 'P', party_id, asOn: ln.date });
        for (const o of open) {
          if (rest <= 0) break;
          const left = (outBal.has(o.id) ? outBal.get(o.id) : o.pending);
          const take = Math.min(left, rest); if (take <= 0) continue;
          outBal.set(o.id, left - take); rest -= take; allocRows.push({ bill_id: o.id, amount: take });
        }
        header.on_account = rest > 0 ? 1 : 0;
      } else {
        const L = await ledgerOf(c.db, ledger_id, 'Ledger');
        // HUNT-YJF-03: a statement line cannot be posted to the bank account it came from (a contra to itself)
        if (L.id === bankL) throw err(400, 'The line dated ' + calc.dmy(ln.date) + ' cannot be posted to the same bank account it came from. Pick another ledger');
        if (['cash', 'bank'].includes(L.kind)) {
          vtype = 'contra';
          lines = deposit ? [{ ledger_id: bankL, dr: amount, cr: 0 }, { ledger_id: L.id, dr: 0, cr: amount }] : [{ ledger_id: L.id, dr: amount, cr: 0 }, { ledger_id: bankL, dr: 0, cr: amount }];
          header.bank_ledger_id = deposit ? L.id : bankL; header.to_ledger_id = deposit ? bankL : L.id; header.mode = 'other';
        } else if (deposit) {
          vtype = 'journal'; lines = [{ ledger_id: bankL, dr: amount, cr: 0 }, { ledger_id: L.id, dr: 0, cr: amount }]; header.to_ledger_id = L.id;
        } else {
          vtype = 'expense'; lines = [{ ledger_id: L.id, dr: amount, cr: 0 }, { ledger_id: bankL, dr: 0, cr: amount }]; header.to_ledger_id = L.id;
        }
      }
      const key = KEY[vtype], t = await takeNo(c.db, key, ln.date); taken.push(t);
      const no = t.no, d = { date: ln.date, narration: ln.narration || null };
      const drTotal = lines.reduce((s, l) => s + l.dr, 0);
      const stm = [ins(c, 'yj_vouchers', voucherRow(vid, no, vtype, d, { ...header, amount: drTotal })),
        voucherBody(c, vid, no, vtype, d, header, lines, [
          ...allocRows.map(a => alloc(c, { bill_id: a.bill_id, date: ln.date, kind: 'payment', amount: a.amount, src_type: 'voucher', src_id: vid, src_no: no })),
          audit(c, { action: 'add', screen: SCREEN_B, tbl: 'yj_bank_lines', row_id: id, doc_no: no, new: { vtype, amount: drTotal } })])];
      stmts.push(guard(c, 'yj_bank_lines', "id=? AND status<>'new'", id));   // YM12: stops the batch when another save posted this line a moment ago
      stmts.push(stm);
      stmts.push(upd(c, 'yj_bank_lines', id, { status: 'posted', voucher_id: vid, ledger_id: party_id ? null : ledger_id, party_id: party_id || null, alloc_json: allocRows.length ? JSON.stringify(allocRows.map(a => ({ bill_id: a.bill_id, amount: a.amount }))) : null }, "status='new'"));
      if (V.bool(rq, 'remember') && keywordOf(ln.narration)) stmts.push(rememberStmt(c, ln.narration, ledger_id, party_id));
      allocs.set(id, vid);
    }
    await batch(c.db, stmts);
    return { ok: true, posted: req.length, voucher_ids: [...allocs.values()] };
  } catch (e) { for (const t of [...taken].reverse()) await giveBack(c.db, t); if (raced(e)) throw err(409, 'A line was posted by someone else just now. Open the statement again and check.'); throw e; } // YJ6-003: last taken first, so every number goes back (no gap)
}
function rememberStmt(c, narr, ledger_id, party_id) {
  return c.db.prepare(`INSERT INTO yj_bank_rules (id, keyword, ledger_id, party_id, created_by, created_at, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(keyword) DO UPDATE SET ledger_id=excluded.ledger_id, party_id=excluded.party_id, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .bind(newId('br'), keywordOf(narr), ledger_id || null, party_id || null, c.u.id, c.now, c.u.id, c.now);
}
async function saveLine(c) {
  need(c, ...WRITE);
  const ln = await mustGet(c.db, 'yj_bank_lines', c.p.id, 'Bank line');
  if (ln.status !== 'new') throw err(409, 'This line is already posted or ignored');
  const ledger_id = V.id(c.body, 'ledger_id', { label: 'Ledger' }), party_id = V.id(c.body, 'party_id', { label: 'Party' });
  if (ledger_id) await ledgerOf(c.db, ledger_id, 'Ledger');
  if (party_id && !(await party(c.db, party_id))) throw err(400, 'Party is not found');
  const st = [upd(c, 'yj_bank_lines', ln.id, { ledger_id, party_id })];
  if (V.bool(c.body, 'remember') && (ledger_id || party_id) && keywordOf(ln.narration)) st.push(rememberStmt(c, ln.narration, ledger_id, party_id));
  await batch(c.db, st);
  return { ok: true };
}
async function ignoreLine(c) {
  need(c, ...WRITE);
  const ln = await mustGet(c.db, 'yj_bank_lines', c.p.id, 'Bank line');
  if (ln.status !== 'new') throw err(409, 'Only a line that is not posted can be ignored');
  await batch(c.db, [upd(c, 'yj_bank_lines', ln.id, { status: 'ignored' }, "status='new'"), audit(c, { action: 'edit', screen: SCREEN_B, tbl: 'yj_bank_lines', row_id: ln.id, old: { status: 'new' }, new: { status: 'ignored' } })]);
  return { ok: true };
}
async function unpostLine(c) {
  need(c, ...WRITE);
  const ln = await mustGet(c.db, 'yj_bank_lines', c.p.id, 'Bank line');
  if (ln.status === 'new' || ln.status === 'ignored') throw err(409, 'This line is not posted');
  const st = [];
  if (ln.status === 'posted' && ln.voucher_id) {
    const v = await mustGet(c.db, 'yj_vouchers', ln.voucher_id, 'Voucher');
    await checkLock(c, v.date);
    st.push(...(await reverseStmts(c, v)), upd(c, 'yj_vouchers', v.id, { status: 'cancelled' }));
  }
  st.push(upd(c, 'yj_bank_lines', ln.id, { status: 'new', voucher_id: null, party_id: null, ledger_id: null, alloc_json: null }));
  st.push(audit(c, { action: 'cancel', screen: SCREEN_B, tbl: 'yj_bank_lines', row_id: ln.id, old: { status: ln.status, voucher_id: ln.voucher_id } }));
  await batch(c.db, st);
  return { ok: true };
}
async function rematch(c) {
  need(c, ...WRITE);
  const imp = await mustGet(c.db, 'yj_bank_imports', V.id(c.body, 'import_id', { req: true, label: 'Statement' }), 'Statement');
  const lines = await all(c.db, "SELECT * FROM yj_bank_lines WHERE import_id=? AND status='new'", imp.id);
  const cands = await bookCandidates(c.db, imp.bank_ledger_id, imp.period_from, imp.period_to);
  const linked = new Set((await all(c.db, 'SELECT voucher_id FROM yj_bank_lines WHERE bank_ledger_id=? AND voucher_id IS NOT NULL', imp.bank_ledger_id)).map(x => x.voucher_id));
  const m = matchLines(lines, cands, linked);
  const st = [...m].map(([id, h]) => upd(c, 'yj_bank_lines', id, { status: 'cleared', voucher_id: h.src_id, party_id: h.party_id }, "status='new'"));
  await batch(c.db, st);
  return { ok: true, matched: m.size };
}
async function reconcile(c) {
  const bank = await bankLedgerOf(c.db, V.id(c.q, 'bank_ledger_id', { req: true, label: 'Bank account' }));
  const from = V.date(c.q, 'from', { req: true, label: 'From' }), to = V.date(c.q, 'to', { req: true, label: 'To' });
  const book = await all(c.db, `SELECT g.src_type, g.src_id, MAX(g.date) AS date, MAX(g.vtype) AS vtype, MAX(g.vno) AS vno, MAX(p.name) AS party_name, SUM(g.dr) - SUM(g.cr) AS net
    FROM yj_gl g LEFT JOIN yj_parties p ON p.id=g.party_id WHERE g.ledger_id=? AND g.date BETWEEN ? AND ? GROUP BY g.src_type, g.src_id ORDER BY MAX(g.date) DESC`, bank.ledger_id, from, to);
  const linked = new Set((await all(c.db, "SELECT voucher_id FROM yj_bank_lines WHERE bank_ledger_id=? AND voucher_id IS NOT NULL AND status IN ('posted','cleared')", bank.ledger_id)).map(x => x.voucher_id));
  const rows = book.filter(r => !linked.has(r.src_id) && r.net !== 0).map(r => ({ date: r.date, vtype: r.vtype, vno: r.vno, party_name: r.party_name || '', amount: Math.abs(r.net), side: r.net > 0 ? 'Deposit' : 'Withdrawal' }));
  return { rows, kpi: { count: rows.length, total: rows.reduce((s, r) => s + r.amount, 0) } };
}
async function listRules(c) {
  return { rows: await all(c.db, `SELECT r.*, l.name AS ledger_name, p.name AS party_name FROM yj_bank_rules r LEFT JOIN yj_ledgers l ON l.id=r.ledger_id LEFT JOIN yj_parties p ON p.id=r.party_id ORDER BY r.keyword`) };
}
async function deleteRule(c) {
  need(c, 'owner');
  const r = await mustGet(c.db, 'yj_bank_rules', c.p.id, 'Rule');
  await batch(c.db, [stmt(c.db, 'DELETE FROM yj_bank_rules WHERE id=?', r.id), audit(c, { action: 'delete', screen: SCREEN_B, tbl: 'yj_bank_rules', row_id: r.id, old: { keyword: r.keyword } })]);
  return { ok: true };
}

/* ---------- fixed assets ---------- */
const METHODS = ['wdv', 'slm'];
/* YM17: an asset put to use for less than 180 days in the year it was bought gets half the normal rate in that year
   (Income-tax Act, second proviso to Sec 32(1)). It applies to the written down value method (the income-tax block method);
   straight line assets are left as they were. Put to use = the purchase date. Days = purchase date to 31 March, both counted. */
const HALF_DAYS = 180;
function depFirstYear(a, fy) {
  const end = fyEnd(fy), start = calc.fyRange(end)[0], first = a.purchase_date >= start && a.purchase_date <= end;
  const days_used = first ? calc.daysBetween(a.purchase_date, end) + 1 : null;
  return { days_used, half: a.method !== 'slm' && first && days_used < HALF_DAYS };
}
async function listAssets(c) {
  const to = V.date(c.q, 'to', { def: c.today }), fy = calc.fyOf(to);
  const rows = await all(c.db, `SELECT a.*, COALESCE((SELECT SUM(d.amount) FROM yj_asset_dep d WHERE d.asset_id=a.id AND d.fy=?),0) AS dep_this_year FROM yj_assets a ORDER BY a.purchase_date, a.name`, fy);
  const out = rows.map(r => { const f = depFirstYear(r, fy); return { ...r, wdv: r.status === 'active' ? r.cost - r.dep_total : 0, days_used: f.days_used, half_year: f.half }; });
  const act = out.filter(r => r.status === 'active');
  const kpi = { total: act.reduce((s, r) => s + r.cost, 0), dep_year: out.reduce((s, r) => s + r.dep_this_year, 0), net: act.reduce((s, r) => s + r.wdv, 0), fy };
  return { rows: out, kpi };
}
async function ledgerKindCheck(db, id) { const L = await ledgerOf(db, id, 'Paid from'); if (!['cash', 'bank'].includes(L.kind)) throw err(400, 'Paid from must be a Cash or Bank account'); return L; }
async function createAsset(c) {
  need(c, ...WRITE);
  const b = c.body, name = V.str(b, 'name', { req: true, max: 120, label: 'Asset name' }), group_name = V.str(b, 'group_name', { max: 80 }), bill_no = V.str(b, 'bill_no', { max: 60 });
  const purchase_date = V.date(b, 'purchase_date', { req: true, label: 'Purchase date' }), cost = V.int(b, 'cost', { req: true, min: 1, max: 1e12, label: 'Cost' });
  const dep_bp = V.int(b, 'dep_bp', { min: 0, max: 10000, def: 0, label: 'Depreciation rate' }), method = V.one(b, 'method', METHODS, { def: 'wdv' });
  const paid = await ledgerKindCheck(c.db, V.id(b, 'paid_ledger_id', { req: true, label: 'Paid from' }));
  await checkLock(c, purchase_date);
  const id = newId('as'), vid = newId('vc'), d = { date: purchase_date, narration: 'Fixed asset purchase: ' + name };
  const r = await withNo(c, 'journal', purchase_date, async no => [
    ins(c, 'yj_assets', { id, name, group_name: group_name || null, purchase_date, bill_no: bill_no || null, cost, dep_bp, method, dep_total: 0, status: 'active' }),
    ins(c, 'yj_vouchers', voucherRow(vid, no, 'journal', d, { amount: cost, bank_ledger_id: paid.id, to_ledger_id: LED.FIXED_ASSETS, mode: 'other' })),
    voucherBody(c, vid, no, 'journal', d, {}, [{ ledger_id: LED.FIXED_ASSETS, dr: cost, cr: 0 }, { ledger_id: paid.id, dr: 0, cr: cost }], [
      ins(c, 'yj_asset_links', { id: newId('al2'), asset_id: id, voucher_id: vid, kind: 'purchase' }),
      audit(c, { action: 'add', screen: SCREEN_A, tbl: 'yj_assets', row_id: id, doc_no: name, new: { cost, dep_bp, method, purchase_date } })])
  ].flat());
  return { id, voucher_no: r.no };
}
async function editAsset(c) {
  need(c, ...WRITE);
  const a = await mustGet(c.db, 'yj_assets', c.p.id, 'Asset');
  const b = c.body, name = V.str(b, 'name', { req: true, max: 120, label: 'Asset name' }), group_name = V.str(b, 'group_name', { max: 80 }), bill_no = V.str(b, 'bill_no', { max: 60 });
  const set = { name, group_name: group_name || null, bill_no: bill_no || null };
  const hasDep = await first(c.db, 'SELECT COUNT(*) AS n FROM yj_asset_dep WHERE asset_id=?', a.id);
  if (!hasDep.n) { set.dep_bp = V.int(b, 'dep_bp', { min: 0, max: 10000, def: 0, label: 'Depreciation rate' }); set.method = V.one(b, 'method', METHODS, { def: 'wdv' }); }
  else if (V.int(b, 'dep_bp', { min: 0, max: 10000, def: a.dep_bp, label: 'Depreciation rate' }) !== a.dep_bp || V.one(b, 'method', METHODS, { def: a.method }) !== a.method) throw err(409, 'Depreciation is already run for this asset: only name, group and bill no can change');
  await checkLock(c, a.purchase_date);
  await batch(c.db, [upd(c, 'yj_assets', a.id, set), audit(c, { action: 'edit', screen: SCREEN_A, tbl: 'yj_assets', row_id: a.id, doc_no: name, old: { name: a.name, dep_bp: a.dep_bp, method: a.method }, new: set })]);
  return { ok: true };
}
async function runDepreciation(c) {
  need(c, ...WRITE);
  const fy = V.str(c.body, 'fy', { req: true, label: 'Financial year' });
  if (!/^\d{4}$/.test(fy)) throw err(400, 'Financial year must look like 2627');
  const end = fyEnd(fy);
  await checkLock(c, end);
  const assets = await all(c.db, "SELECT * FROM yj_assets WHERE status='active' AND purchase_date<=?", end);
  const done = new Set((await all(c.db, 'SELECT asset_id FROM yj_asset_dep WHERE fy=?', fy)).map(x => x.asset_id));
  const items = [];
  for (const a of assets) {
    if (done.has(a.id)) continue;
    const rem = a.cost - a.dep_total; if (rem <= 0 || a.dep_bp <= 0) continue;
    const half = depFirstYear(a, fy).half, bp = half ? Math.round(a.dep_bp / 2) : a.dep_bp;
    const amt = Math.min(rem, a.method === 'slm' ? calc.pctOf(a.cost, bp) : calc.pctOf(rem, bp));
    if (amt > 0) items.push({ a, amt, half });
  }
  if (!items.length) throw err(400, 'Nothing to depreciate for ' + fy + ': every asset is done or has no rate');
  const total = items.reduce((s, x) => s + x.amt, 0), vid = newId('vc'), d = { date: end, narration: 'Depreciation FY ' + fy };
  const r = await withNo(c, 'journal', end, async no => [
    ins(c, 'yj_vouchers', voucherRow(vid, no, 'depreciation', d, { amount: total, to_ledger_id: LED.FIXED_ASSETS })),
    voucherBody(c, vid, no, 'depreciation', d, {}, [{ ledger_id: LED.DEPRECIATION, dr: total, cr: 0 }, { ledger_id: LED.FIXED_ASSETS, dr: 0, cr: total }], [
      ...items.flatMap(({ a, amt }) => [ins(c, 'yj_asset_dep', { id: newId('ad'), asset_id: a.id, fy, amount: amt, voucher_id: vid }),
        upd(c, 'yj_assets', a.id, { dep_total: a.dep_total + amt }), ins(c, 'yj_asset_links', { id: newId('al2'), asset_id: a.id, voucher_id: vid, kind: 'depreciation' })]),
      audit(c, { action: 'add', screen: SCREEN_A, tbl: 'yj_asset_dep', row_id: vid, doc_no: no, new: { fy, total, assets: items.length, half_rate: items.filter(x => x.half).map(x => x.a.name) } })])
  ].flat());
  return { voucher_no: r.no, total, assets: items.length, half_rate: items.filter(x => x.half).length };
}
async function disposeAsset(c) {
  need(c, ...WRITE);
  const a = await mustGet(c.db, 'yj_assets', c.p.id, 'Asset');
  if (a.status !== 'active') throw err(409, 'This asset is already ' + a.status);
  const kind = V.one(c.body, 'kind', ['sold', 'scrapped'], { req: true, label: 'Kind' }), date = V.date(c.body, 'date', { req: true, label: 'Date' });
  if (date < a.purchase_date) throw err(400, 'Sale date is before the purchase date');
  await checkLock(c, date);
  const sold = kind === 'sold' ? V.int(c.body, 'sold_amount', { min: 0, max: 1e12, label: 'Sale amount' }) : 0;
  let bankL = null;
  if (kind === 'sold' && sold > 0) bankL = (await ledgerKindCheck(c.db, V.id(c.body, 'bank_ledger_id', { req: true, label: 'Received in' }))).id;
  // F09-007: the year of sale gets its depreciation pro rata (days from the start of that financial year, or the purchase date if later, to the sale date),
  // the same day count and rate as the year-end run, so the loss or profit on sale is on the right written down value. Not if the run already did that year.
  const saleFy = calc.fyOf(date), saleEnd = fyEnd(saleFy), saleStart = calc.fyRange(saleEnd)[0];
  let depAmt = 0;
  if (a.dep_bp > 0 && a.purchase_date <= date && !(await first(c.db, 'SELECT id FROM yj_asset_dep WHERE asset_id=? AND fy=?', a.id, saleFy))) {
    const rem = a.cost - a.dep_total, bp = depFirstYear(a, saleFy).half ? Math.round(a.dep_bp / 2) : a.dep_bp;
    const from = a.purchase_date > saleStart ? a.purchase_date : saleStart, days = calc.daysBetween(from, date) + 1, yearDays = calc.daysBetween(saleStart, saleEnd) + 1;
    const full = a.method === 'slm' ? calc.pctOf(a.cost, bp) : calc.pctOf(rem, bp);
    depAmt = Math.max(0, Math.min(rem, Math.round(full * days / yearDays)));
  }
  const wdv = a.cost - a.dep_total - depAmt;
  const lines = [];
  if (depAmt > 0) lines.push({ ledger_id: LED.DEPRECIATION, dr: depAmt, cr: 0 }, { ledger_id: LED.FIXED_ASSETS, dr: 0, cr: depAmt });
  if (sold > 0) lines.push({ ledger_id: bankL, dr: sold, cr: 0 });
  if (wdv > 0) lines.push({ ledger_id: LED.FIXED_ASSETS, dr: 0, cr: wdv });
  const diff = sold - wdv;
  if (diff < 0) lines.push({ ledger_id: LED.LOSS_SALE, dr: -diff, cr: 0 });
  if (diff > 0) lines.push({ ledger_id: LED.GAIN_SALE, dr: 0, cr: diff });
  const vid = newId('vc'), d = { date, narration: (kind === 'sold' ? 'Sale of asset: ' : 'Scrapped: ') + a.name };
  const extra = [upd(c, 'yj_assets', a.id, { status: kind, sold_date: date, sold_amount: sold, dep_total: a.dep_total + depAmt }),
    audit(c, { action: 'edit', screen: SCREEN_A, tbl: 'yj_assets', row_id: a.id, doc_no: a.name, old: { status: 'active' }, new: { status: kind, sold_amount: sold, wdv, depreciation: depAmt } })];
  if (depAmt > 0) extra.push(ins(c, 'yj_asset_dep', { id: newId('ad'), asset_id: a.id, fy: saleFy, amount: depAmt, voucher_id: vid }));
  if (lines.length) {
    const r = await withNo(c, 'journal', date, async no => [ins(c, 'yj_vouchers', voucherRow(vid, no, 'journal', d, { amount: depAmt + Math.max(sold, wdv), bank_ledger_id: bankL, to_ledger_id: LED.FIXED_ASSETS })),
      voucherBody(c, vid, no, 'journal', d, {}, lines, [ins(c, 'yj_asset_links', { id: newId('al2'), asset_id: a.id, voucher_id: vid, kind: kind === 'sold' ? 'sale' : 'scrap' }), ...(depAmt > 0 ? [ins(c, 'yj_asset_links', { id: newId('al2'), asset_id: a.id, voucher_id: vid, kind: 'depreciation' })] : []), ...extra])].flat());
    return { ok: true, voucher_no: r.no, depreciation: depAmt, wdv, gain_loss: diff };
  }
  await batch(c.db, extra);
  return { ok: true, depreciation: depAmt, wdv, gain_loss: diff };
}

/* ---------- routes ---------- */
export const routes = [
  // vouchers
  ['GET', 'vouchers', R(listVouchers)],
  ['GET', 'vouchers/cost-refs', R(costRefs)],
  ['GET', 'vouchers/:id', R(getVoucher)],
  ['POST', 'vouchers/journal', c => createVoucher(c, 'journal')],
  ['POST', 'vouchers/contra', c => createVoucher(c, 'contra')],
  ['POST', 'vouchers/expense', c => createVoucher(c, 'expense')],
  ['PUT', 'vouchers/:id', editVoucher],
  ['POST', 'vouchers/:id/cancel', cancelVoucher],
  // bank import
  ['GET', 'bank/imports', R(listImports)],
  ['GET', 'bank/imports/:id', R(importDetail)],
  ['POST', 'bank/imports', uploadStatement],
  ['POST', 'bank/match', rematch],
  ['POST', 'bank/lines/post', postLines],
  ['PUT', 'bank/lines/:id', saveLine],
  ['POST', 'bank/lines/:id/ignore', ignoreLine],
  ['POST', 'bank/lines/:id/unpost', unpostLine],
  ['GET', 'bank/reconcile', R(reconcile)],
  ['GET', 'bank/rules', R(listRules)],
  ['DELETE', 'bank/rules/:id', deleteRule],
  // fixed assets
  ['GET', 'assets', R(listAssets)],
  ['POST', 'assets', createAsset],
  ['PUT', 'assets/:id', editAsset],
  ['POST', 'assets/depreciate', runDepreciation],
  ['POST', 'assets/:id/dispose', disposeAsset]
];
