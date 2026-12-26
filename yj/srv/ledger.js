/* YJ server area: ledger
   Screens: Ledger (finance/ledger).
   API path prefixes owned by this file (under /api/yj/): ledger
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   GET ledger?party_id=X | ledger_id=Y&from=&to=     one account for a period: opening, every entry with running balance,
                                                       totals, closing, and (for a party) the bill-wise view and on-account part
   POST ledger/letters {party_id, from, to}            balance confirmation letter: takes the next BC number and keeps the
                                                       closing balance it was printed with (table yj_ledger_letters)
   Nothing here writes to the ledger or to stock: the ledger is only read (yj_gl, yj_bills, yj_allocs). */
import { err, V, all, first, batch, ins, audit, mustGet, allIn, rolesOf, newId, calc } from '../core.js';

const VIEW_ROLES = ['owner', 'accountant', 'sales', 'viewer'];          // godown never sees money
const LETTER_ROLES = ['owner', 'accountant', 'sales'];

// voucher type words shown in the ledger (contract: yj_gl.vtype names)
const DOC_VTYPE = { invoice: 'Sales', credit_note: 'Credit Note', debit_note: 'Debit Note', interest_note: 'Interest', weaver_bill: 'Purchase', purchase_bill: 'Purchase',
  mill_bill: 'Mill Bill', jobber_bill: 'Job Bill', expense: 'Expense', brokerage: 'Brokerage', cheque_return: 'Cheque Return', opening: 'Opening' };
const KIND_LABEL = { payment: 'Payment', discount: 'Discount', rate_diff: 'Rate Difference', tds: 'TDS', credit_note: 'Credit Note', debit_note: 'Debit Note', write_off: 'Write Off' };

async function partyAccount(db, id) {
  const p = await mustGet(db, 'yj_parties', id, 'Party');
  const br = p.broker_id ? await first(db, 'SELECT name FROM yj_parties WHERE id=?', p.broker_id) : null;
  return { type: 'party', id: p.id, name: p.name, roles: rolesOf(p), gstin: p.gstin || '', address: p.address || '', city: p.city || '', pin: p.pin || '',
    state: p.state || '', phone: p.phone || '', credit_days: p.credit_days || 0, interest_bp: p.interest_bp || 0, interest_on: p.interest_on === 0 ? 0 : 1,
    broker_id: p.broker_id || null, broker_name: br ? br.name : '', msme: p.msme ? 1 : 0 };
}
async function ledgerAccount(db, id) {
  const l = await mustGet(db, 'yj_ledgers', id, 'Ledger');
  const g = l.group_id ? await first(db, 'SELECT name, nature FROM yj_ledger_groups WHERE id=?', l.group_id) : null;
  return { type: 'ledger', id: l.id, name: l.name, group: g ? g.name : '', nature: g ? g.nature : '', opening_fixed: (l.opening_dr || 0) - (l.opening_cr || 0) };
}

/* compute(c, { party_id | ledger_id, from, to }) -> the whole answer. Used by the screen and by the letter, so one number everywhere.
   Balances are signed paise: plus = Dr (the party owes us / the ledger has a debit balance). */
async function compute(c, q) {
  const db = c.db, from = q.from, to = q.to, isParty = !!q.party_id;
  if (!isParty && !q.ledger_id) throw err(400, 'Choose a party or a ledger');
  if (from > to) throw err(400, 'From date must not be after To date');
  // the account, its opening figures, its lines and (for a party) its bills are asked for together: one trip (was four to six, one
  // after the other). The id asked for is the account's id (mustGet finds it by that id or answers "not found").
  const col = isParty ? 'party_id' : 'ledger_id', id = isParty ? q.party_id : q.ledger_id;
  const [acc, ob, lines, bl] = await Promise.all([isParty ? partyAccount(db, q.party_id) : ledgerAccount(db, q.ledger_id),
    first(db, `SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl WHERE ${col}=? AND date<?`, id, from),
  // one line per ledger line of this account in the period; particulars = the other side(s) of the same entry
    all(db, `SELECT g.id, g.entry_id, g.date, g.vtype, g.vno, g.narration, g.dr, g.cr, g.src_type, g.src_id,
      (SELECT GROUP_CONCAT(x.nm, ', ') FROM (SELECT COALESCE(op.name, ol.name) AS nm FROM yj_gl o
         LEFT JOIN yj_ledgers ol ON ol.id=o.ledger_id LEFT JOIN yj_parties op ON op.id=o.party_id
         WHERE o.entry_id=g.entry_id AND o.id<>g.id) x) AS particulars
    FROM yj_gl g WHERE g.${col}=? AND g.date>=? AND g.date<=? ORDER BY g.date, g.rowid`, id, from, to),
    isParty ? all(db, 'SELECT * FROM yj_bills WHERE party_id=? AND cancelled=0 AND doc_date<=? ORDER BY due_date, doc_date, doc_no', id, to) : null]);
  const opening = (isParty ? 0 : acc.opening_fixed) + ob.dr - ob.cr;
  let run = opening, dr = 0, cr = 0, nDr = 0, nCr = 0;
  const rows = lines.map(r => {
    run += r.dr - r.cr; dr += r.dr; cr += r.cr; if (r.dr) nDr++; if (r.cr) nCr++;
    return { id: r.id, date: r.date, vtype: r.vtype, vno: r.vno || '', particulars: r.particulars || '', narration: r.narration || '',
      dr: r.dr, cr: r.cr, bal: run, src_type: r.src_type, src_id: r.src_id };
  });
  const closing = opening + dr - cr;
  if (run !== closing) throw new Error('ledger: running balance does not match the closing balance');

  // bill-wise view (parties only): every bill still open or dated in the period, with the adjustments made up to "to"
  let bills = [], billsPending = 0;
  if (isParty) {
    const al = bl.length ? await allIn(db, 'SELECT * FROM yj_allocs WHERE date<=? AND bill_id IN (??) ORDER BY date, created_at, rowid', bl.map(b => b.id), to) : [];
    const by = new Map(); for (const a of al) { if (!by.has(a.bill_id)) by.set(a.bill_id, []); by.get(a.bill_id).push(a); }
    for (const b of bl) {
      const adj = by.get(b.id) || [], paid = adj.reduce((s, a) => s + a.amount, 0), pending = b.amount - paid;
      if (!(b.doc_date >= from || adj.some(a => a.date >= from) || pending !== 0)) continue;
      const sign = b.side === 'R' ? 1 : -1, over = pending > 0 ? Math.max(0, calc.daysBetween(b.due_date, to)) : 0;
      billsPending += sign * pending;
      bills.push({ id: b.id, side: b.side, doc_type: b.doc_type, doc_id: b.doc_id, doc_no: b.doc_no, doc_date: b.doc_date, due_date: b.due_date,
        credit_days: b.credit_days, amount: b.amount, dr: b.side === 'R' ? b.amount : 0, cr: b.side === 'P' ? b.amount : 0,
        vtype: (b.doc_type === 'opening' ? 'Opening' : DOC_VTYPE[b.doc_type]) || b.doc_type, paid, pending, over_days: over,
        adjustments: adj.map(a => ({ id: a.id, date: a.date, kind: a.kind, kind_label: KIND_LABEL[a.kind] || a.kind, amount: a.amount,
          src_type: a.src_type, src_id: a.src_id, src_no: a.src_no || '',
          vtype: a.src_type === 'voucher' ? (b.side === 'R' ? 'Receipt' : 'Payment') : (DOC_VTYPE[a.src_type] || KIND_LABEL[a.kind] || a.kind),
          dr: b.side === 'P' ? a.amount : 0, cr: b.side === 'R' ? a.amount : 0 })) });
    }
  }
  return { account: acc, from, to, opening, dr, cr, closing, n_dr: nDr, n_cr: nCr, rows, bills,
    on_account: isParty ? closing - billsPending : null };
}

async function show(c) {
  const q = c.q, party_id = V.id(q, 'party_id'), ledger_id = V.id(q, 'ledger_id');
  if (!party_id && !ledger_id) throw err(400, 'Choose a party or a ledger');
  const from = V.date(q, 'from', { req: true, label: 'From date' }), to = V.date(q, 'to', { req: true, label: 'To date' });
  // the number the next balance letter will get (shown on the letter; taken only when the letter is saved): asked together with the ledger
  const fy = calc.fyOf(c.today);
  const [r, nx] = await Promise.all([compute(c, { party_id, ledger_id, from, to }), first(c.db, 'SELECT next FROM yj_ledger_letter_seq WHERE fy=?', fy)]);
  return { ...r, letter_next: letterNo(fy, nx ? nx.next : 1) };
}

const letterNo = (fy, n) => 'BC/' + fy + '/' + String(n).padStart(4, '0');

async function issueLetter(c) {
  const b = c.body, party_id = V.id(b, 'party_id', { req: true, label: 'Party' }), from = V.date(b, 'from', { req: true, label: 'From date' }), to = V.date(b, 'to', { req: true, label: 'To date' });
  if (from > to) throw err(400, 'From date must not be after To date');
  const r = await compute(c, { party_id, from, to });
  const fy = calc.fyOf(c.today), id = newId('lt');
  const t = await first(c.db, 'INSERT INTO yj_ledger_letter_seq (fy, next) VALUES (?, 2) ON CONFLICT(fy) DO UPDATE SET next = next + 1 RETURNING next', fy);
  const n = t.next - 1, letter_no = letterNo(fy, n);
  try {
    await batch(c.db, [ins(c, 'yj_ledger_letters', { id, letter_no, fy, party_id, letter_date: c.today, date_from: from, date_to: to, closing: r.closing }),
      audit(c, { action: 'add', screen: 'Ledger', tbl: 'yj_ledger_letters', row_id: id, doc_no: letter_no, new: { party_id, from, to, closing: r.closing }, note: 'Balance confirmation letter' })]);
  } catch (e) {
    // the save failed: hand the number back when nobody took a later one (no gap in the series)
    await c.db.prepare('UPDATE yj_ledger_letter_seq SET next=? WHERE fy=? AND next=?').bind(n, fy, n + 1).run().catch(() => {});
    throw e;
  }
  return { id, letter_no, letter_date: c.today, closing: r.closing, from, to, party_name: r.account.name };
}

export const routes = [
  ['GET', 'ledger', show, { roles: VIEW_ROLES }],
  ['POST', 'ledger/letters', issueLetter, { roles: LETTER_ROLES }]
];
