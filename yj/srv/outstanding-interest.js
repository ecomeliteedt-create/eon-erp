/* YJ server area: outstanding-interest
   Screens: Outstanding (उघराणी), Interest.
   API path prefixes owned by this file (under /api/yj/): outstanding, interest, followups
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   Rules implemented here (formulas come from calc / core, never recomputed by hand):
   - Pending and bill-wise payments: core outstanding() (bill amount - allocations up to the as-on date).
   - Due date = bill date + credit days (core bill()).
   - Interest = overdue amount x (monthly % / 30) x days after the due date, recalculated on each part payment (calc.billInterest).
   - Ageing buckets count days from the BILL DATE (calc.ageBucket). Interest debit notes are receivables but never overdue bills.
   - Interest already charged (posted notes) or waived is not charged again: unbilled = interest till date - posted - waived. */
import { err, V, all, first, batch, ins, upd, audit, checkLock, need, withNo, post, bill, LED, calc, newId, mustGet, outstanding, allIn, cancelBill, unpost, gstFor, company, party as partyRow, getSettings, interestGstPlan, interestNoteTax } from '../core.js';

const SEE = ['owner', 'accountant', 'sales', 'viewer'];   // Finance money: godown never sees it
const WRITE = ['owner', 'accountant'];

const RS = p => 'Rs ' + calc.fmtRs(p);
const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
const bucketIndex = d => d <= 30 ? 0 : d <= 60 ? 1 : d <= 90 ? 2 : 3;
const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;

/* ---------- on-account: receipts (R) or payments (P) not yet adjusted against any bill ---------- */
async function onAccount(db, asOn, partyId) {
  const args = [asOn, asOn]; let w = '';
  if (partyId) { w = ' AND v.party_id=?'; args.push(partyId); }
  // debit notes on a supplier (grey return, mill / jobber shortage) not yet adjusted against any bill also stand on account
  const dargs = [asOn, asOn]; if (partyId) dargs.push(partyId);
  const [rows, dns] = await Promise.all([all(db, `SELECT v.id, v.vtype, v.voucher_no, v.date, v.party_id, v.mode, v.cheque_no, v.amount, p.name AS party_name,
      (SELECT COALESCE(SUM(a.amount),0) FROM yj_allocs a WHERE a.src_type='voucher' AND a.src_id=v.id AND a.kind='payment' AND a.date<=?) AS adj
    FROM yj_vouchers v LEFT JOIN yj_parties p ON p.id=v.party_id
    WHERE v.vtype IN ('receipt','payment') AND v.status IN ('posted','pdc') AND v.date<=?${w} ORDER BY v.date, v.voucher_no`, ...args),
    all(db, `SELECT d.id, d.dn_no, d.date, d.total, d.party_id, p.name AS party_name,
      (SELECT COALESCE(SUM(a.amount),0) FROM yj_allocs a WHERE a.kind='debit_note' AND a.src_no=d.dn_no AND a.date<=?) AS adj
    FROM yj_debit_notes d LEFT JOIN yj_parties p ON p.id=d.party_id WHERE d.cancelled=0 AND d.date<=?${partyId ? ' AND d.party_id=?' : ''} ORDER BY d.date, d.dn_no`, ...dargs)]);
  const notes = dns.map(d => ({ id: d.id, side: 'P', party_id: d.party_id, party_name: d.party_name || '', voucher_no: d.dn_no, date: d.date, mode: 'Debit Note', ref: '', amount: d.total, on_account: Math.max(0, d.total - d.adj) }));
  return rows.map(v => ({ id: v.id, side: v.vtype === 'receipt' ? 'R' : 'P', party_id: v.party_id, party_name: v.party_name || '', voucher_no: v.voucher_no,
    date: v.date, mode: v.mode || '', ref: v.cheque_no || '', amount: v.amount, on_account: Math.max(0, v.amount - v.adj) }))
    .concat(notes).filter(x => x.on_account > 0);
}

/* one bill row as the screens need it (the same fields for the list, the statements and the reminders) */
function shape(r, asOn, s) {
  const isNote = r.doc_type === 'interest_note' ? 1 : 0;
  const over = calc.daysBetween(r.due_date, asOn);            // days after the due date (minus = not due yet)
  const days = r.days;                                         // days from the bill date (core)
  const overdue = !isNote && r.pending > 0 && over > 0 ? 1 : 0; // interest debit notes are not overdue bills
  let msme_limit = 0, msme_left = null, msme_near = 0;
  if (r.side === 'P' && r.msme && r.pending > 0) {
    msme_limit = r.msme_agreement ? s.msme_days : s.msme_days_no_agreement;
    msme_left = msme_limit - days;
    msme_near = msme_left <= s.msme_alert_before ? 1 : 0;
  }
  const itc = r.side === 'P' && r.pending > 0 && days >= s.itc_reversal_days ? 1 : 0;
  return { id: r.id, side: r.side, party_id: r.party_id, party_name: r.party_name || '', city: r.city || '', phone: r.phone || '',
    broker_id: r.broker_id || null, broker_name: r.broker_name || '', doc_type: r.doc_type, doc_id: r.doc_id, doc_no: r.doc_no,
    doc_date: r.doc_date, credit_days: r.credit_days, due_date: r.due_date, amount: r.amount, settled: r.paid, pending: r.pending,
    over, over_days: overdue ? over : 0, overdue, days, bi: bucketIndex(days), bucket: calc.ageBucket(days),
    interest: isNote ? 0 : (r.interest || 0), interest_bp: r.interest_bp || 0,
    msme: r.msme ? 1 : 0, msme_limit, msme_left, msme_near, itc, is_note: isNote };
}

// interest on each bill net of the interest already billed on posted or waived interest debit notes (up to asOn): the same rule as the Interest screen
async function netBilled(db, rows, asOn) {
  const ids = rows.filter(r => !r.is_note && r.interest > 0).map(r => r.id);
  if (!ids.length) return rows;
  const billed = await allIn(db, `SELECT l.bill_id, SUM(l.interest) AS t FROM yj_interest_note_lines l JOIN yj_interest_notes n ON n.id=l.note_id
    WHERE n.status IN ('posted','waived') AND n.date<=? AND l.bill_id IN (??) GROUP BY l.bill_id`, ids, asOn);
  const m = new Map(billed.map(x => [x.bill_id, x.t || 0]));
  for (const r of rows) { const ch = m.get(r.id) || 0; r.charged = ch; r.interest = Math.max(0, r.interest - ch); }
  return rows;
}

function totalsOf(rows, onacc = 0) {
  const t = { n: rows.length, bill: sum(rows, r => r.amount), settled: sum(rows, r => r.settled), pending: sum(rows, r => r.pending),
    overdue: sum(rows.filter(r => r.overdue), r => r.pending), n_over: rows.filter(r => r.overdue).length,
    oldest: Math.max(0, ...rows.map(r => r.overdue ? r.over : 0)), interest: sum(rows, r => r.interest),
    age: [0, 1, 2, 3].map(i => sum(rows.filter(r => r.bi === i), r => r.pending)) };
  t.onacc = onacc;
  t.payable = t.pending + t.interest - onacc;                 // total with interest, less money on account
  return t;
}

const kpiOf = (rows, onacc) => {
  const R = rows.filter(r => r.side === 'R'), P = rows.filter(r => r.side === 'P');
  const od = R.filter(r => r.overdue), wk = R.filter(r => !r.is_note && r.pending > 0 && r.over <= 0 && r.over >= -7);
  const parties = a => new Set(a.map(x => x.party_id)).size;
  return { rec: sum(R, r => r.pending), rec_n: R.length, rec_parties: parties(R),
    overdue: sum(od, r => r.pending), overdue_n: od.length, overdue_parties: parties(od),
    week: sum(wk, r => r.pending), week_n: wk.length,
    pay: sum(P, r => r.pending), pay_n: P.length, pay_parties: parties(P), msme_near: P.filter(r => r.msme_near).length,
    interest: sum(R, r => r.interest),
    onacc_rec: sum(onacc.filter(x => x.side === 'R'), x => x.on_account), onacc_pay: sum(onacc.filter(x => x.side === 'P'), x => x.on_account) };
};

const partyInfo = p => p ? { id: p.id, name: p.name, address: p.address || '', city: p.city || '', pin: p.pin || '', gstin: p.gstin || '', phone: p.phone || '', state: p.state || '' } : null;

async function bankOf(db) {
  const b = await first(db, 'SELECT bank_name, ac_no, ifsc, branch FROM yj_banks WHERE on_invoice=1 AND active=1 ORDER BY bank_name LIMIT 1');
  return b ? { name: b.bank_name, ac: b.ac_no || '', ifsc: b.ifsc || '', branch: b.branch || '' } : null;
}

/* ---------- Outstanding: list, statements, reminders ---------- */
async function list(c) {
  const asOn = V.date(c.q, 'asOn', { def: c.today });
  // the settings, the open bills and the money on account are asked for together
  const [s, open, onacc] = await Promise.all([c.settings(), outstanding(c.db, { asOn }), onAccount(c.db, asOn)]);
  const rows = await netBilled(c.db, open.map(r => shape(r, asOn, s)), asOn);
  return { asOn, rows, onacc, kpi: kpiOf(rows, onacc), settings: { msme_days: s.msme_days, msme_days_no_agreement: s.msme_days_no_agreement, msme_alert_before: s.msme_alert_before, itc_reversal_days: s.itc_reversal_days, default_interest_bp: s.default_interest_bp } };
}

async function statementOf(c, partyId, side, asOn) {
  const p = await mustGet(c.db, 'yj_parties', partyId, 'Party');
  const s = await c.settings();
  const rows = await netBilled(c.db, (await outstanding(c.db, { side, party_id: partyId, asOn })).map(r => shape(r, asOn, s)), asOn);
  const oa = (await onAccount(c.db, asOn, partyId)).filter(v => v.side === side);
  const onacc = sum(oa, v => v.on_account);
  const brokerId = rows.find(r => r.broker_id)?.broker_id || null;
  const broker = brokerId ? await first(c.db, 'SELECT id, name, city, phone FROM yj_parties WHERE id=?', brokerId) : null;
  const rate_bp = rows.find(r => r.interest_bp)?.interest_bp || 0;
  return { asOn, side, party: partyInfo(p), broker: broker ? { id: broker.id, name: broker.name, city: broker.city || '', phone: broker.phone || '' } : null,
    bills: rows, totals: totalsOf(rows, onacc), rate_bp, bank: await bankOf(c.db), company: await company(c.db) };
}

async function statement(c) {
  const asOn = V.date(c.q, 'asOn', { def: c.today }), pid = V.id(c.q, 'party_id', { req: true, label: 'Party' });
  const p = await mustGet(c.db, 'yj_parties', pid, 'Party');
  const side = V.one(c.q, 'side', ['R', 'P'], { def: p.is_customer ? 'R' : 'P' });
  return statementOf(c, pid, side, asOn);
}

// broker-wise: every party whose bills were sold through the broker (direct = no broker)
async function brokerStatement(c) {
  const asOn = V.date(c.q, 'asOn', { def: c.today }), bid = V.id(c.q, 'broker_id'), direct = !bid;
  const s = await c.settings();
  const rows = (await netBilled(c.db, (await outstanding(c.db, { side: 'R', asOn })).map(r => shape(r, asOn, s)), asOn)).filter(r => (r.broker_id || '') === (bid || ''));
  const pids = [...new Set(rows.map(r => r.party_id))];
  const prow = pids.length ? await allIn(c.db, 'SELECT id, name, address, city, pin, gstin, phone FROM yj_parties WHERE id IN (??)', pids) : [];
  const pmap = new Map(prow.map(p => [p.id, p]));
  const onacc = await onAccount(c.db, asOn);
  const parties = pids.map(pid => {
    const pr = rows.filter(r => r.party_id === pid), oa = sum(onacc.filter(x => x.side === 'R' && x.party_id === pid), x => x.on_account);
    return { party: partyInfo(pmap.get(pid)), rows: pr, totals: totalsOf(pr, oa) };
  }).sort((a, b) => b.totals.overdue - a.totals.overdue || b.totals.pending - a.totals.pending);
  const oa = sum(onacc.filter(x => x.side === 'R' && pids.includes(x.party_id)), x => x.on_account);
  const b = direct ? null : await mustGet(c.db, 'yj_parties', bid, 'Broker');
  return { asOn, direct, broker: b ? { id: b.id, name: b.name, city: b.city || '', phone: b.phone || '' } : null, parties,
    totals: totalsOf(rows, oa), bank: await bankOf(c.db), company: await company(c.db) };
}

/* WhatsApp texts (no API: the text goes into wa.me). Same wording in Hindi and English as the approved mockup.
   *bold* is WhatsApp's own bold mark. */
const TONE_HI = { soft: n => `*${n}* की तरफ़ से आपके खाते का हिसाब भेज रहे हैं`, due: n => `*${n}* की तरफ़ से याद दिला रहे हैं — आपके कुछ बिल की धारा पूरी हो चुकी है`, final: n => `*${n}* की तरफ़ से *आख़िरी reminder* — आपके बिल धारा से बहुत ऊपर हो गए हैं` };
const TONE_EN = { soft: (n, d) => `Sharing your account statement from *${n}* (as on ${d}).`, due: (n, d) => `A reminder from *${n}*: some of your bills have crossed the credit period (as on ${d}).`, final: (n, d) => `*Final reminder* from *${n}*: your bills are long past the credit period (as on ${d}).` };

function partyText(st, tone, lang) {
  const t = st.totals, hi = lang === 'hi', co = st.company ? st.company.name : '', d = calc.dmy(st.asOn), name = st.party.name;
  const bank = st.bank;
  const noteAmt = sum(st.bills.filter(r => r.is_note), r => r.amount); // F10-005: interest already on a debit note; t.interest is only what is not billed yet
  const lines = st.bills.filter(r => r.pending > 0).map((r, i) => {
    // F10-004: an interest debit note is not an overdue bill, so its tail is not "days left" (that was a negative number past the date)
    const tail = r.overdue ? (hi ? `*${r.over} दिन ऊपर*` : `*${r.over} days over*`) : r.is_note ? 'interest note, payable' : (hi ? `धारा बाकी (${-r.over} दिन)` : `not due (${-r.over} days left)`);
    return `${i + 1}) ${r.doc_no} · ${calc.dmy(r.doc_date)} · ${hi ? 'बाकी' : 'pending'} ${RS(r.pending)} · ${tail}`;
  });
  const L = [];
  if (hi) {
    L.push('नमस्ते,', `*${name}* जी,`, '', `${TONE_HI[tone](co)} (${d} तक)।`, '');
    L.push(`कुल बाकी: *${RS(t.pending)}*`);
    if (t.overdue) L.push(`धारा के ऊपर (overdue): *${RS(t.overdue)}*`, `सबसे पुराना बिल: *${t.oldest} दिन* ऊपर`);
    if (t.onacc) L.push(`On account जमा (बिल से नहीं जुड़ा): ${RS(t.onacc)}`);
    L.push('', 'बिल की सूची:', ...lines, '');
    if (tone === 'soft') L.push('समय मिलने पर payment भेजने की कृपा करें। अगर payment हो चुका है तो UTR / cheque की जानकारी भेज दें।');
    if (tone === 'due') { if (t.overdue > 0) L.push(`कृपया overdue रकम ${RS(t.overdue)} इसी हफ़्ते भेज दें।`); else if (noteAmt > 0) L.push(`Byaj ka debit note ${RS(noteAmt)} payable hai.`); // F10-003: the "send this week" line only for an overdue amount
      if (noteAmt > 0) L.push(`Byaj ${RS(noteAmt)} ka debit note ban chuka hai; abhi bina bill ka byaj ${RS(t.interest)} hai.`); else L.push(`ब्याज ${calc.fmtPct(st.rate_bp || 0)} महीना के हिसाब से आज तक ${RS(t.interest)} बनता है।`); }
    if (tone === 'final') L.push(`कृपया ${RS(t.overdue)} *3 दिन में* जमा कर दें।`, `ब्याज ${RS(t.interest)} का debit note बनेगा और payment आने तक नया माल नहीं भेज पाएँगे।`);
    if (bank) L.push('', 'बैंक की जानकारी:', bank.name, `A/c नं: ${bank.ac}`, `IFSC: ${bank.ifsc}`);
    L.push('', 'Statement PDF साथ में भेजा है।', '', 'धन्यवाद,', `${co}, Surat`);
  } else {
    L.push('Namaste,', `*${name}*`, '', TONE_EN[tone](co, d), '');
    L.push(`Total pending: *${RS(t.pending)}*`);
    if (t.overdue) L.push(`Overdue beyond credit days: *${RS(t.overdue)}*`, `Oldest bill: *${t.oldest} days* over`);
    if (t.onacc) L.push(`On account (not adjusted against a bill): ${RS(t.onacc)}`);
    L.push('', 'Bill list:', ...lines, '');
    if (tone === 'soft') L.push('Kindly arrange the payment at your convenience. If it is already paid, please share the UTR / cheque details.');
    if (tone === 'due') { if (t.overdue > 0) L.push(`Please send the overdue amount of ${RS(t.overdue)} this week.`); else if (noteAmt > 0) L.push(`The interest debit note of ${RS(noteAmt)} is payable.`); // F10-003: the "send this week" line only for an overdue amount
      if (noteAmt > 0) L.push(`Interest of ${RS(noteAmt)} is on the debit note; interest not yet billed: ${RS(t.interest)}.`); else L.push(`Interest at the agreed rate comes to ${RS(t.interest)} till today.`); }
    if (tone === 'final') L.push(`Please pay ${RS(t.overdue)} *within 3 days*.`, `An interest debit note of ${RS(t.interest)} will be raised and new goods will be on hold until payment.`);
    if (bank) L.push('', 'Bank details:', bank.name, `A/c no: ${bank.ac}`, `IFSC: ${bank.ifsc}`);
    L.push('', 'Statement PDF is attached.', '', 'Thank you,', `${co}, Surat`);
  }
  return L.join('\n');
}

function brokerText(bs, lang) {
  const hi = lang === 'hi', t = bs.totals, co = bs.company ? bs.company.name : '', d = calc.dmy(bs.asOn);
  const who = bs.broker ? bs.broker.name : 'Direct';
  const L = [hi ? 'नमस्ते,' : 'Namaste,', `*${who}*`, ''];
  L.push(hi ? `*${co}* की तरफ़ से आपकी parties के उघराणी का हिसाब (${d} तक):` : `Outstanding of your parties from *${co}* (as on ${d}):`, '');
  bs.parties.forEach((p, i) => L.push(`${i + 1}) ${p.party.name} · ${hi ? 'बाकी' : 'pending'} ${RS(p.totals.pending)}${p.totals.overdue ? ` · ${hi ? 'धारा के ऊपर' : 'overdue'} ${RS(p.totals.overdue)}` : ''}`));
  L.push('', hi ? `कुल बाकी: *${RS(t.pending)}*` : `Total pending: *${RS(t.pending)}*`);
  L.push(hi ? `धारा के ऊपर: *${RS(t.overdue)}*` : `Overdue beyond credit days: *${RS(t.overdue)}*`, '');
  L.push(hi ? 'इन parties से overdue बिल की payment जल्दी दिलवाने की कृपा करें। धन्यवाद।' : 'Kindly follow up with these parties for the overdue bills. Thank you.');
  return L.join('\n');
}

async function reminder(c) {
  const asOn = V.date(c.q, 'asOn', { def: c.today }), pid = V.id(c.q, 'party_id', { req: true, label: 'Party' });
  const tone = V.one(c.q, 'tone', ['soft', 'due', 'final'], { def: 'due' }), lang = V.one(c.q, 'lang', ['hi', 'en'], { def: 'hi' });
  const st = await statementOf(c, pid, 'R', asOn);
  return { text: partyText(st, tone, lang), phone: st.party.phone, name: st.party.name, file_name: 'Outstanding-' + st.party.name.replace(/\s+/g, '-') + '-' + calc.dmy(asOn) + '.pdf' };
}

async function brokerReminder(c) {
  const asOn = V.date(c.q, 'asOn', { def: c.today }), lang = V.one(c.q, 'lang', ['hi', 'en'], { def: 'hi' });
  const bs = await brokerStatement(c);
  return { text: brokerText(bs, lang), phone: bs.broker ? bs.broker.phone : '', name: bs.broker ? bs.broker.name : 'Direct' };
}

/* ---------- Interest: bill-wise calculation (shared by the screen, the preview and the note) ---------- */
// o: { asOn, party_id, bill_ids, rate_bp }  -> { all: [calculated bills], rows: [those shown on the screen] }
async function interestCalc(c, o) {
  const db = c.db;
  const bills = await outstanding(db, { side: 'R', all: true, asOn: o.asOn, party_id: o.party_id || undefined, bill_ids: o.bill_ids || undefined, withAllocs: true });
  const cand = bills.filter(b => b.doc_type !== 'interest_note');   // interest debit notes never earn interest
  const ids = cand.map(b => b.id);
  const notes = ids.length ? await allIn(db, `SELECT l.bill_id, l.interest, n.status, n.note_no, n.date
      FROM yj_interest_note_lines l JOIN yj_interest_notes n ON n.id=l.note_id
      WHERE n.date<=? AND n.status IN ('posted','waived') AND l.bill_id IN (??)`, ids, o.asOn) : [];
  const by = new Map();
  for (const n of notes) {
    const x = by.get(n.bill_id) || { posted: 0, waived: 0, note_no: null, nd: '' };
    if (n.status === 'posted') { x.posted += n.interest; if (!x.nd || n.date >= x.nd) { x.nd = n.date; x.note_no = n.note_no; } }
    else x.waived += n.interest;
    by.set(n.bill_id, x);
  }
  const calcRows = cand.map(b => {
    // a party with interest switched off never pays interest; a rate typed on the screen replaces the bill's rate
    const rate = !b.interest_on ? 0 : o.rate_bp > 0 ? o.rate_bp : (b.interest_bp | 0);
    const pays = b.allocs || [];
    const bi = rate > 0 ? calc.billInterest({ amount: b.amount, dueDate: b.due_date, monthlyBp: rate, payments: pays, asOn: o.asOn }) : { interest: 0, daysLate: 0 };
    const x = by.get(b.id) || { posted: 0, waived: 0, note_no: null };
    const pending = b.amount - b.paid, over = calc.daysBetween(b.due_date, o.asOn);
    const unbilled = Math.max(0, bi.interest - x.posted - x.waived);
    const paidOn = pending <= 0 && pays.length ? pays.reduce((m, p) => (p.date > m ? p.date : m), '') : '';
    const overdueAmt = over > 0 ? (pending > 0 ? pending : b.amount) : 0;
    let status;
    if (rate <= 0) status = 'Interest off';
    else if (unbilled > 0) status = 'To bill';
    else if (x.posted > 0) status = 'Debit note made';
    else if (x.waived > 0) status = 'Waived';
    else if (pending > 0 && over <= 0) status = 'Not due';
    else status = bi.interest > 0 ? 'Paid' : 'Paid on time';
    return { bill_id: b.id, party_id: b.party_id, party_name: b.party_name || '', broker_name: b.broker_name || '', doc_no: b.doc_no, doc_date: b.doc_date,
      due_date: b.due_date, amount: b.amount, pending, paid_on: paidOn, overdue_amount: overdueAmt, days: bi.daysLate, rate_bp: rate,
      interest: bi.interest, charged: x.posted, waived: x.waived, unbilled, note_no: x.note_no || '', status, over };
  });
  const rows = calcRows.filter(r => r.overdue_amount > 0 || r.interest > 0 || r.charged > 0 || r.waived > 0);
  return { all: calcRows, rows };
}

async function interestScreen(c) {
  const asOn = V.date(c.q, 'asOn', { def: c.today }), party_id = V.id(c.q, 'party_id');
  const rate_bp = V.int(c.q, 'rate_bp', { min: 0, max: 10000 });
  const bills = c.q.bills ? [...new Set(String(c.q.bills).split(',').filter(x => ID_RE.test(x)))].slice(0, 300) : null;
  const pf = party_id ? ' AND n.party_id=?' : '', pa = party_id ? [party_id] : [];
  // the interest working and the figures of the notes are asked for together (was five reads, one after the other)
  const [{ all: calcRows, rows }, notes, waived, received, list] = await Promise.all([interestCalc(c, { asOn, party_id, rate_bp, bill_ids: bills }),
    first(c.db, `SELECT COUNT(*) AS n, COALESCE(SUM(n.total),0) AS t FROM yj_interest_notes n WHERE n.status='posted' AND n.date<=?${pf}`, asOn, ...pa),
    first(c.db, `SELECT COALESCE(SUM(n.amount),0) AS t FROM yj_interest_notes n WHERE n.status='waived' AND n.date<=?${pf}`, asOn, ...pa),
    first(c.db, `SELECT COALESCE(SUM(a.amount),0) AS t FROM yj_allocs a JOIN yj_bills b ON b.id=a.bill_id
      WHERE b.doc_type='interest_note' AND b.cancelled=0 AND a.date<=?${party_id ? ' AND b.party_id=?' : ''}`, asOn, ...pa),
    all(c.db, `SELECT n.id, n.note_no, n.date, n.party_id, n.amount, n.gst, n.total, n.status, n.remarks, n.waive_reason, n.period_from, n.period_to,
      p.name AS party_name, (SELECT COUNT(*) FROM yj_interest_note_lines l WHERE l.note_id=n.id) AS bill_count
    FROM yj_interest_notes n LEFT JOIN yj_parties p ON p.id=n.party_id WHERE 1=1${pf} ORDER BY n.date DESC, n.note_no DESC LIMIT 200`, ...pa)]);
  const due = sum(calcRows, r => r.unbilled);
  return { asOn, rate_bp: rate_bp || null, rows, notes: list,
    kpi: { due, due_n: rows.filter(r => r.unbilled > 0).length, notes_n: notes.n, notes_total: notes.t, received: received.t, waived: waived.t } };
}

// the note to be made: same numbers as the save, nothing written
async function notePreview(c, o) {
  const s = await c.settings();
  const { all: calcRows } = await interestCalc(c, { asOn: o.date, party_id: o.party_id, bill_ids: o.bill_ids, rate_bp: o.rate_bp });
  if (calcRows.length !== o.bill_ids.length) throw err(400, 'Some selected bills are not open receivables of this party');
  const pick = calcRows.filter(r => r.unbilled > 0);
  const amount = sum(pick, r => r.unbilled);
  // GST: the rate of the invoice each bill is for (per rate, pro rata to taxable value); the setting only when a bill has no invoice
  const g = await interestGstPlan(c, o.party_id, pick.map(r => ({ bill_id: r.bill_id, interest: r.unbilled })));
  return { pick, amount, cgst: g.cgst, sgst: g.sgst, igst: g.igst, gst: g.gst, total: amount + g.gst, gst_bp: g.gst_bp, rates: g.rates };
}

async function previewRoute(c) {
  const party_id = V.id(c.q, 'party_id', { req: true, label: 'Party' }), date = V.date(c.q, 'asOn', { def: c.today });
  const bills = [...new Set(String(c.q.bills || '').split(',').filter(x => ID_RE.test(x)))].slice(0, 300);
  if (!bills.length) return { rows: [], amount: 0, gst: 0, total: 0, gst_bp: 0, not_applicable: 0 };
  const rate_bp = V.int(c.q, 'rate_bp', { min: 0, max: 10000 });
  const p = await mustGet(c.db, 'yj_parties', party_id, 'Party');
  if (!p.interest_on) return { rows: [], amount: 0, gst: 0, total: 0, gst_bp: 0, not_applicable: 1, party_name: p.name };
  const pv = await notePreview(c, { date, party_id, bill_ids: bills, rate_bp });
  return { rows: pv.pick, amount: pv.amount, gst: pv.gst, total: pv.total, gst_bp: pv.gst_bp, rates: pv.rates, not_applicable: 0 };
}

async function createNote(c) {
  const b = c.body;
  const party_id = V.id(b, 'party_id', { req: true, label: 'Party' }), date = V.date(b, 'date', { req: true, label: 'Date' });
  const ids = V.arr(b, 'bill_ids', { req: true, max: 300, label: 'Bills' });
  for (const x of ids) if (typeof x !== 'string' || !ID_RE.test(x)) throw err(400, 'A bill id is not valid');
  const rate_bp = V.int(b, 'rate_bp', { min: 0, max: 10000, label: 'Rate' });
  const remarks = V.str(b, 'remarks', { max: 300, label: 'Remarks' });
  await checkLock(c, date);
  const p = await mustGet(c.db, 'yj_parties', party_id, 'Party');
  if (!p.interest_on) throw err(400, p.name + ': interest is not applicable (switched off in the party master)');
  const pv = await notePreview(c, { date, party_id, bill_ids: [...new Set(ids)], rate_bp });
  if (!pv.pick.length || pv.amount <= 0) throw err(400, 'No interest is due on the selected bills as on ' + calc.dmy(date));
  const id = newId('in'), minDue = pv.pick.map(r => r.due_date).sort()[0];
  const built = await withNo(c, 'interest_note', date, async no => [
    ins(c, 'yj_interest_notes', { id, note_no: no, date, party_id, period_from: minDue, period_to: date, amount: pv.amount, gst: pv.gst, total: pv.total, remarks: remarks || null, status: 'posted' }),
    pv.pick.map(r => ins(c, 'yj_interest_note_lines', { id: newId('inl'), note_id: id, bill_id: r.bill_id, bill_no: r.doc_no, due_date: r.due_date, upto_date: date, overdue_amount: r.overdue_amount, days: r.days, rate_bp: r.rate_bp, interest: r.unbilled })),
    // YM10: the tax of the note is stored with it, one row per rate; later screens and returns read these rows, never today's setting
    (pv.rates.length ? pv.rates : [{ gst_bp: 0, taxable: pv.amount, cgst: 0, sgst: 0, igst: 0 }]).map(r => ins(c, 'yj_interest_note_tax', { id: newId('int'), note_id: id, gst_bp: r.gst_bp, taxable: r.taxable, cgst: r.cgst, sgst: r.sgst, igst: r.igst })),
    bill(c, { side: 'R', party_id, doc_type: 'interest_note', doc_id: id, doc_no: no, doc_date: date, credit_days: 0, amount: pv.total, interest_bp: 0 }).stmt,
    post(c, { date, vtype: 'Interest', vno: no, src_type: 'interest_note', src_id: id, narration: remarks || 'Interest on overdue bills', lines: [
      { ledger: LED.DEBTORS, party: party_id, dr: pv.total },
      { ledger: LED.INTEREST_INCOME, cr: pv.amount },
      { ledger: LED.CGST_OUT, cr: pv.cgst }, { ledger: LED.SGST_OUT, cr: pv.sgst }, { ledger: LED.IGST_OUT, cr: pv.igst }] }),
    audit(c, { action: 'add', screen: 'Interest', tbl: 'yj_interest_notes', row_id: id, doc_no: no, new: { amount: pv.amount, gst: pv.gst, total: pv.total, bills: pv.pick.length, party_id } })
  ]);
  return { id, note_no: built.no, amount: pv.amount, gst: pv.gst, total: pv.total };
}

async function noteView(c) {
  const n = await mustGet(c.db, 'yj_interest_notes', c.p.id, 'Interest debit note');
  const lines = await all(c.db, 'SELECT * FROM yj_interest_note_lines WHERE note_id=? ORDER BY due_date, bill_no', n.id);
  const bl = await first(c.db, "SELECT id FROM yj_bills WHERE doc_type='interest_note' AND doc_id=?", n.id);
  const received = bl ? await first(c.db, 'SELECT COALESCE(SUM(amount),0) AS t FROM yj_allocs WHERE bill_id=?', bl.id) : { t: 0 };
  const tax = (await interestNoteTax(c.db, [n])).get(n.id);
  return { note: { ...n, received: received.t, cgst: tax.cgst, sgst: tax.sgst, igst: tax.igst }, tax: tax.rates, lines, party: partyInfo(await partyRow(c.db, n.party_id)), company: await company(c.db), bank: await bankOf(c.db) };
}

// waive (owner, with a reason) or cancel: removes the note's postings and its receivable bill; the interest is charged again only if the note is cancelled
async function reverseNote(c, status) {
  const n = await mustGet(c.db, 'yj_interest_notes', c.p.id, 'Interest debit note');
  if (n.status !== 'posted') throw err(409, 'This note is already ' + n.status);
  await checkLock(c, n.date);
  const reason = V.str(c.body, 'reason', { req: status === 'waived', max: 200, label: 'Reason' });
  const bl = await first(c.db, "SELECT id FROM yj_bills WHERE doc_type='interest_note' AND doc_id=? AND cancelled=0", n.id);
  if (bl) { const r = await first(c.db, 'SELECT COUNT(*) AS k FROM yj_allocs WHERE bill_id=?', bl.id); if (r.k > 0) throw err(409, 'Money is already received against this note. Remove that receipt first.'); }
  const stmts = [
    upd(c, 'yj_interest_notes', n.id, { status, waive_reason: reason || null, waived_by: status === 'waived' ? c.u.id : null }, "status='posted'"),
    unpost(c, 'interest_note', n.id), cancelBill(c, 'interest_note', n.id),
    audit(c, { action: status === 'waived' ? 'waive' : 'cancel', screen: 'Interest', tbl: 'yj_interest_notes', row_id: n.id, doc_no: n.note_no, old: { status: n.status, total: n.total }, new: { status, reason: reason || null }, note: reason || null })
  ];
  await batch(c.db, stmts);
  return { ok: true, status };
}

/* ---------- follow-up notes (Outstanding > Follow-up note) ---------- */
async function followList(c) {
  const pid = V.id(c.q, 'party_id');
  const rows = await all(c.db, `SELECT f.id, f.party_id, f.date, f.note, f.next_date, f.promise_amount, p.name AS party_name,
      (SELECT a.by_name FROM yj_audit a WHERE a.tbl='yj_followups' AND a.row_id=f.id AND a.action='add' LIMIT 1) AS by_name
    FROM yj_followups f LEFT JOIN yj_parties p ON p.id=f.party_id ${pid ? 'WHERE f.party_id=?' : ''} ORDER BY f.date DESC, f.created_at DESC LIMIT 200`, ...(pid ? [pid] : []));
  return { rows };
}

async function followAdd(c) {
  const b = c.body;
  const party_id = V.id(b, 'party_id', { req: true, label: 'Party' });
  const date = V.date(b, 'date', { req: true, label: 'Date' });
  const note = V.str(b, 'note', { req: true, max: 1000, label: 'What was said' });
  const next_date = V.date(b, 'next_date', { label: 'Next date' });
  const promise_amount = V.int(b, 'promise_amount', { min: 0, max: 1e12, label: 'Promised amount' });
  await mustGet(c.db, 'yj_parties', party_id, 'Party');
  const id = newId('fu');
  await batch(c.db, [ins(c, 'yj_followups', { id, party_id, date, note, next_date: next_date || null, promise_amount, done: 0 }),
    audit(c, { action: 'add', screen: 'Follow-up', tbl: 'yj_followups', row_id: id, new: { party_id, next_date: next_date || null, promise_amount } })]);
  return { id };
}

export const routes = [
  // Outstanding
  ['GET', 'outstanding', list, { roles: SEE }],
  ['GET', 'outstanding/statement', statement, { roles: SEE }],
  ['GET', 'outstanding/broker', brokerStatement, { roles: SEE }],
  ['GET', 'outstanding/reminder', reminder, { roles: SEE }],
  ['GET', 'outstanding/broker-reminder', brokerReminder, { roles: SEE }],
  // Interest
  ['GET', 'interest', interestScreen, { roles: SEE }],
  ['GET', 'interest/preview', previewRoute, { roles: SEE }],
  ['POST', 'interest/notes', createNote, { roles: WRITE }],
  ['GET', 'interest/notes/:id', noteView, { roles: SEE }],
  ['POST', 'interest/notes/:id/waive', c => reverseNote(c, 'waived'), { roles: ['owner'] }],
  ['POST', 'interest/notes/:id/cancel', c => reverseNote(c, 'cancelled'), { roles: WRITE }],
  // Follow-ups
  ['GET', 'followups', followList, { roles: SEE }],
  ['POST', 'followups', followAdd, { roles: ['owner', 'accountant', 'sales'] }]
];
