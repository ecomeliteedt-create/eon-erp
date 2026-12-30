/* YJ server area: tax
   Screens: GST (GSTR-1, GSTR-3B, HSN, 2B reconciliation, e-invoice / e-way register, ITC-04, 180-day reversal),
   TDS (deducted, payable + challan, quarterly return data, receivable vs 26AS), MSME (45 / 15 day list).
   API path prefixes owned by this file (under /api/yj/): gst, tds, msme
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.
   Amounts: paise. Quantities: mtr x 100. Percent: basis points. The writes are the tax registers themselves (2B lines, 26AS lines,
   TDS challans). One ledger entry is made here: a TDS challan posts its payment (Dr TDS Payable, Cr the cash or bank account). */
import { allIn, err, V, all, first, batch, ins, upd, audit, checkLock, need, calc, company, outstanding, millSummary, jobSummary, newId, interestNoteTax, post, unpost, LED, mustGet, guard, raced } from '../core.js';

const READ = ['owner', 'accountant', 'viewer'];
const WRITE = ['owner', 'accountant'];

/* ---------- small helpers ---------- */
// period from the query: from / to (YYYY-MM-DD). Defaults: this financial year up to today.
function range(c) {
  const [a] = calc.fyRange(c.today);
  const from = c.q.from || a, to = c.q.to || c.today;
  if (!calc.isDate(from) || !calc.isDate(to)) throw err(400, 'Date is not valid');
  if (from > to) throw err(400, 'From date is after To date');
  return { from, to };
}
// financial year '2627' -> [first day, last day]
function fyBounds(fy) {
  if (!/^\d{4}$/.test(String(fy || ''))) throw err(400, 'Financial year is not valid (example 2627)');
  const y = 2000 + +fy.slice(0, 2);
  return [y + '-04-01', (y + 1) + '-03-31'];
}
function fyParam(c) { const f = c.q.fy || calc.fyOf(c.today); fyBounds(f); return f; }
// the 12 months of a financial year as YYYY-MM, April first
function fyMonths(fy) { const y = 2000 + +fy.slice(0, 2), out = []; for (let i = 0; i < 12; i++) { const m = ((3 + i) % 12) + 1, yy = m >= 4 ? y : y + 1; out.push(yy + '-' + String(m).padStart(2, '0')); } return out; }
const normNo = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// largest-remainder split of a total by weights (keeps the sum exact)
function allocate(total, weights) {
  const W = weights.reduce((s, x) => s + x, 0);
  if (!W) return weights.map((_, i) => (i === 0 ? total : 0));
  let used = 0; const out = weights.map((w, i) => { if (i === weights.length - 1) return total - used; const v = calc.mulDiv(total, w, W); used += v; return v; });
  return out;
}
// YM7: the tax of a document by GST rate. groups: [{ gst_bp, w (taxable weight) }], head: { taxable, cgst, sgst, igst } of the document.
// Taxable is shared by the weights, each tax by weight x rate (largest remainder), so the rate lines always add up to the document.
const blendedBp = d => (d.taxable ? Math.round(((d.cgst + d.sgst + d.igst) * 10000) / d.taxable) : 0);
function rateLines(groups, head) {
  const m = new Map(); for (const g of groups) m.set(g.gst_bp | 0, (m.get(g.gst_bp | 0) || 0) + (g.w || 0));
  const bps = [...m.keys()].sort((a, b) => a - b);
  if (!bps.length || !bps.some(bp => m.get(bp))) return [{ gst_bp: blendedBp(head), taxable: head.taxable, cgst: head.cgst, sgst: head.sgst, igst: head.igst }];
  const w = bps.map(bp => m.get(bp)), wt = bps.map((bp, i) => w[i] * bp), taxW = wt.some(x => x) ? wt : w;
  const tx = allocate(head.taxable, w), cg = allocate(head.cgst, taxW), sg = allocate(head.sgst, taxW), ig = allocate(head.igst, taxW);
  return bps.map((bp, i) => ({ gst_bp: bp, taxable: tx[i], cgst: cg[i], sgst: sg[i], igst: ig[i] })).filter(r => r.taxable || r.cgst || r.sgst || r.igst);
}
async function partyMap(db) {
  const rows = await all(db, 'SELECT id, name, gstin, pan, state_code, msme, msme_agreement, udyam_no FROM yj_parties');
  return new Map(rows.map(p => [p.id, p]));
}
const stateOf = p => (p && (p.state_code || calc.stateOfGstin(p.gstin))) || '';

/* ---------- sales documents of a period: invoices, credit notes, interest debit notes ----------
   Each document: { kind, sign, no, date, party_id, party_name, gstin, hsn, taxable, cgst, sgst, igst, gst, total, irn, irn_status, ref, reason } */
async function salesDocs(c, from, to) {
  const db = c.db;
  // the settings, the company, the parties and the documents are asked for together (one trip; the first three were one after the other)
  const [s, co0, pm, invs, ilines, cns, clines, notes, nlines] = await Promise.all([c.settings(), company(db), partyMap(db),
    all(db, `SELECT i.id, i.invoice_no, i.date, i.customer_id, i.pos_state_code, i.taxable, i.cgst, i.sgst, i.igst, i.round_off, i.total, i.irn, i.irn_status, i.ack_date, i.eway_no, i.eway_valid
      FROM yj_invoices i WHERE i.status<>'cancelled' AND i.date>=? AND i.date<=? ORDER BY i.date, i.invoice_no`, from, to),
    all(db, `SELECT l.invoice_id, l.hsn, l.gst_bp, l.mtr, l.amount, l.cgst, l.sgst, l.igst FROM yj_invoice_lines l JOIN yj_invoices i ON i.id=l.invoice_id
      WHERE i.status<>'cancelled' AND i.date>=? AND i.date<=?`, from, to),
    all(db, `SELECT cn.id, cn.invoice_id, cn.cn_no, cn.date, cn.kind, cn.reason, cn.customer_id, cn.taxable, cn.cgst, cn.sgst, cn.igst, cn.round_off, cn.total, cn.irn, cn.irn_status, cn.ack_date, i.invoice_no AS ref_no
      FROM yj_credit_notes cn LEFT JOIN yj_invoices i ON i.id=cn.invoice_id WHERE cn.cancelled=0 AND cn.date>=? AND cn.date<=? ORDER BY cn.date, cn.cn_no`, from, to),
    all(db, `SELECT l.cn_id, l.hsn, l.amount, l.gst_bp, l.mtr FROM yj_credit_note_lines l JOIN yj_credit_notes cn ON cn.id=l.cn_id WHERE cn.cancelled=0 AND cn.date>=? AND cn.date<=?`, from, to),
    all(db, `SELECT n.id, n.note_no, n.date, n.party_id, n.amount, n.gst, n.total, n.remarks FROM yj_interest_notes n WHERE n.status='posted' AND n.date>=? AND n.date<=? ORDER BY n.date, n.note_no`, from, to),
    all(db, `SELECT l.note_id, l.bill_no FROM yj_interest_note_lines l JOIN yj_interest_notes n ON n.id=l.note_id WHERE n.status='posted' AND n.date>=? AND n.date<=? ORDER BY l.due_date, l.bill_no`, from, to)
  ]);
  const co = co0 || {};
  const hsnOf = new Map();
  for (const l of ilines) { if (!hsnOf.has(l.invoice_id)) hsnOf.set(l.invoice_id, new Set()); hsnOf.get(l.invoice_id).add(l.hsn || ''); }
  const docs = [], hsnLines = [];   // hsnLines: { hsn, gst_bp, mtr, taxable, cgst, sgst, igst, sign }
  const invLines = new Map(); for (const l of ilines) { if (!invLines.has(l.invoice_id)) invLines.set(l.invoice_id, []); invLines.get(l.invoice_id).push(l); }
  // a credit note with no lines of its own (old rate-difference notes) takes the rate mix of its invoice
  const cnNoLine = cns.filter(n => n.invoice_id && !clines.some(l => l.cn_id === n.id)).map(n => n.invoice_id).filter(id => !invLines.has(id));
  const refLines = new Map(invLines);
  if (cnNoLine.length) for (const l of await allIn(db, 'SELECT invoice_id, hsn, gst_bp, amount FROM yj_invoice_lines WHERE invoice_id IN (??)', cnNoLine)) { if (!refLines.has(l.invoice_id)) refLines.set(l.invoice_id, []); refLines.get(l.invoice_id).push(l); }
  for (const i of invs) {
    const p = pm.get(i.customer_id) || {};
    i.rates = rateLines((invLines.get(i.id) || []).map(l => ({ gst_bp: l.gst_bp, w: l.amount })), i);
    docs.push({ kind: 'Invoice', sign: 1, no: i.invoice_no, date: i.date, party_id: i.customer_id, party_name: p.name || '', gstin: p.gstin || '', state: stateOf(p),
      hsn: [...(hsnOf.get(i.id) || [])].filter(Boolean).join(', '), taxable: i.taxable, cgst: i.cgst, sgst: i.sgst, igst: i.igst, gst: i.cgst + i.sgst + i.igst,
      total: i.total, irn: i.irn || '', irn_status: i.irn_status || '', ack_date: i.ack_date || '', eway: i.eway_no || '', valid: i.eway_valid || '', ref: '', reason: '', id: i.id, rates: i.rates });
  }
  for (const l of ilines) hsnLines.push({ hsn: l.hsn || '', gst_bp: l.gst_bp, mtr: l.mtr, taxable: l.amount, cgst: l.cgst, sgst: l.sgst, igst: l.igst, sign: 1 });
  // credit notes: tax of the document, allocated to its lines by amount (so the HSN table adds up to the note)
  const cnLines = new Map(); for (const l of clines) { if (!cnLines.has(l.cn_id)) cnLines.set(l.cn_id, []); cnLines.get(l.cn_id).push(l); }
  for (const n of cns) {
    const p = pm.get(n.customer_id) || {};
    const own = cnLines.get(n.id) || [];
    n.rates = rateLines((own.length ? own : refLines.get(n.invoice_id) || []).map(l => ({ gst_bp: l.gst_bp, w: l.amount })), n);
    docs.push({ kind: 'Credit Note', sign: -1, no: n.cn_no, date: n.date, party_id: n.customer_id, party_name: p.name || '', gstin: p.gstin || '', state: stateOf(p),
      hsn: [...new Set((cnLines.get(n.id) || []).map(l => l.hsn || ''))].filter(Boolean).join(', '), taxable: n.taxable, cgst: n.cgst, sgst: n.sgst, igst: n.igst, gst: n.cgst + n.sgst + n.igst,
      total: n.total, irn: n.irn || '', irn_status: n.irn_status || '', ack_date: n.ack_date || '', eway: '', valid: '', ref: n.ref_no || '', reason: n.reason || n.kind || '', id: n.id, rates: n.rates });
    const ls = cnLines.get(n.id) || [], w = ls.map(l => l.amount), wr = ls.map(l => l.amount * (l.gst_bp | 0)), tw = wr.some(x => x) ? wr : w;   // tax follows amount x rate
    const cg = allocate(n.cgst, tw), sg = allocate(n.sgst, tw), ig = allocate(n.igst, tw), tx = allocate(n.taxable, w);
    ls.forEach((l, k) => hsnLines.push({ hsn: l.hsn || '', gst_bp: l.gst_bp, mtr: l.mtr, taxable: tx[k], cgst: cg[k], sgst: sg[k], igst: ig[k], sign: -1 }));
    // F03-003: a note with no lines of its own (old rate-difference note) takes one HSN line per rate of its invoice, so the HSN table adds up to the GSTR-1 totals
    if (!ls.length) for (const r of n.rates) { const hsn = ((refLines.get(n.invoice_id) || []).find(l => l.hsn && (l.gst_bp | 0) === (r.gst_bp | 0)) || {}).hsn || '';
      hsnLines.push({ hsn, gst_bp: r.gst_bp, mtr: 0, taxable: r.taxable, cgst: r.cgst, sgst: r.sgst, igst: r.igst, sign: -1 }); }
  }
  // interest debit notes: no HSN (not in the HSN table)
  const noteTax = await interestNoteTax(db, notes);
  const noteInv = new Map(); for (const l of nlines) if (l.bill_no && !noteInv.has(l.note_id)) noteInv.set(l.note_id, l.bill_no); // F03-006: the invoice the note is raised on (the first one, by due date, when a note covers several)
  for (const n of notes) {
    const p = pm.get(n.party_id) || {};
    const t = noteTax.get(n.id);   // YM10: the tax the note was made with (stored rows, or its ledger lines for an old note), never today's setting
    docs.push({ kind: 'Interest Debit Note', sign: 1, no: n.note_no, date: n.date, party_id: n.party_id, party_name: p.name || '', gstin: p.gstin || '', state: stateOf(p),
      hsn: '', taxable: n.amount, cgst: t.cgst, sgst: t.sgst, igst: t.igst, gst: t.gst, total: n.amount + t.gst, rates: t.rates, irn: '', irn_status: 'na', ack_date: '', eway: '', valid: '', ref: noteInv.get(n.id) || '', reason: 'Interest', id: n.id });
  }
  return { docs, hsnLines, s, co, pm };
}
const irnMissing = (d, s) => !!s.einvoice_on && !d.irn && d.irn_status !== 'na' && d.irn_status !== 'cancelled';
const sumBy = (rows, f) => rows.reduce((t, r) => t + f(r), 0);
function outTotals(docs) {
  const t = { taxable: 0, cgst: 0, sgst: 0, igst: 0 };
  for (const d of docs) { t.taxable += d.sign * d.taxable; t.cgst += d.sign * d.cgst; t.sgst += d.sign * d.sgst; t.igst += d.sign * d.igst; }
  t.gst = t.cgst + t.sgst + t.igst; return t;
}

/* ---------- purchase bills in the books (input GST) and the 2B match ---------- */
async function purchaseBooks(db, from, to) {
  return all(db, `SELECT b.id, b.type, b.party_id, b.bill_no, b.bill_date, b.taxable, b.cgst, b.sgst, b.igst, b.total, b.hsn, p.name AS party_name, p.gstin AS gstin
    FROM yj_purchase_bills b LEFT JOIN yj_parties p ON p.id=b.party_id WHERE b.cancelled=0 AND b.bill_date>=? AND b.bill_date<=? ORDER BY b.bill_date, b.bill_no`, from, to);
}
// GST paid on expense vouchers (freight, transport, ...) is input tax credit too
async function expenseBooks(db, from, to) {
  return all(db, "SELECT taxable, cgst, sgst, igst FROM yj_vouchers WHERE vtype='expense' AND status='posted' AND date>=? AND date<=?", from, to);
}
// matches books against 2B rows of the same period: key = supplier GSTIN + invoice no (letters and digits only)
async function twoBCompare(db, from, to) {
  const [books, rows] = await Promise.all([
    purchaseBooks(db, from, to),
    all(db, 'SELECT * FROM yj_gst_2b WHERE invoice_date>=? AND invoice_date<=? ORDER BY invoice_date, invoice_no', from, to)]);
  const idx = new Map();
  for (const r of rows) { const k = String(r.supplier_gstin || '').toUpperCase() + '|' + normNo(r.invoice_no); if (!idx.has(k)) idx.set(k, []); idx.get(k).push(r); }
  const used = new Set(), out = [];
  for (const b of books) {
    const k = String(b.gstin || '').toUpperCase() + '|' + normNo(b.bill_no), cand = (idx.get(k) || []).find(r => !used.has(r.id));
    const bg = b.cgst + b.sgst + b.igst;
    const row = { key: b.id, books_id: b.id, twob_id: cand ? cand.id : null, party_name: b.party_name || '', gstin: b.gstin || '', inv: b.bill_no, date: b.bill_date, type: b.type,
      b_taxable: b.taxable, b_gst: bg, t_taxable: cand ? cand.taxable : null, t_gst: cand ? cand.cgst + cand.sgst + cand.igst : null, bill_id: b.id };
    if (!cand) row.result = 'not_in_2b';
    else { used.add(cand.id); row.result = cand.taxable === b.taxable && row.t_gst === bg ? 'matched' : 'mismatch'; }
    row.diff = cand ? bg - row.t_gst : bg;
    out.push(row);
  }
  for (const r of rows) {
    if (used.has(r.id)) continue;
    out.push({ key: r.id, books_id: null, twob_id: r.id, party_name: r.supplier_name || '', gstin: r.supplier_gstin || '', inv: r.invoice_no, date: r.invoice_date, type: '',
      b_taxable: null, b_gst: null, t_taxable: r.taxable, t_gst: r.cgst + r.sgst + r.igst, bill_id: null, result: 'not_in_books', diff: -(r.cgst + r.sgst + r.igst) });
  }
  return out;
}
const RESULT_LABEL = { matched: 'Matched', mismatch: 'Amount mismatch', not_in_2b: 'In books not in 2B', not_in_books: 'In 2B not in books' };

/* ---------- ITC-04 and 180-day reversal ---------- */
async function itc04Rows(c, from, to) {
  const [s, pm, mill, job] = await Promise.all([c.settings(), partyMap(c.db), millSummary(c.db, { from, to }), jobSummary(c.db, { from, to })]);
  const pick = (r, type, party, name) => {
    const closed = r.status === 'closed', days = r.days;
    const st = closed ? 'Returned' : days > s.jobwork_limit_days ? 'Past 1 year' : days >= s.jobwork_alert_days ? '300+ days' : 'In limit';
    const p = pm.get(party) || {};
    return { id: r.id, no: r.challan_no, date: r.date, type, party_id: party, party_name: name || p.name || '', gstin: p.gstin || '', process: r.process_name || '',
      sent_mtr: r.sent_mtr, back_mtr: r.received_mtr, short_mtr: closed ? r.short_mtr : null, balance_mtr: closed ? 0 : r.balance_mtr, days, limit_date: calc.addDays(r.date, s.jobwork_limit_days), status: st, closed_date: r.closed_date || '' };
  };
  return mill.map(r => pick(r, 'Mill', r.mill_id, r.mill_name)).concat(job.map(r => pick(r, 'Jobber', r.jobber_id, r.jobber_name)));
}
async function reversalRows(c, asOn) {
  const [s, pm, rows] = await Promise.all([c.settings(), partyMap(c.db), outstanding(c.db, { side: 'P', asOn })]);
  const ids = rows.map(r => r.doc_id).filter(Boolean);
  const pb = new Map(); if (ids.length) for (const x of await all(c.db, 'SELECT id, cgst, sgst, igst FROM yj_purchase_bills WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids))) pb.set(x.id, x);
  return rows.filter(r => r.pending > 0 && r.days >= s.itc_reversal_days && r.doc_id && (pb.has(r.doc_id) || r.doc_type === 'expense')).map(r => {
    const g = pb.get(r.doc_id) || {}, gst = r.doc_type === 'expense' ? (r.itc || 0) : (g.cgst || 0) + (g.sgst || 0) + (g.igst || 0), p = pm.get(r.party_id) || {};
    const itc = r.amount > 0 ? calc.mulDiv(gst, r.pending, r.amount) : 0;
    return { id: r.id, bill_id: r.id, party_id: r.party_id, party_name: r.party_name || p.name || '', gstin: p.gstin || '', bill_no: r.doc_no, bill_date: r.doc_date, amount: r.amount, pending: r.pending, days: r.days, itc, doc_type: r.doc_type };
  });
}

/* ================= GST ================= */
async function gstSummary(c) {
  const { from, to } = range(c);
  // every part of the summary is asked for together (was one after the other: about ten trips)
  const [{ docs, s }, pBooks, eBooks, cmp, rev] = await Promise.all([salesDocs(c, from, to), purchaseBooks(c.db, from, to), expenseBooks(c.db, from, to), twoBCompare(c.db, from, to), reversalRows(c, to)]);   // YJX: as on the period end, like the 180-day tab
  const out = outTotals(docs), books = pBooks.concat(eBooks);
  const itc = { taxable: sumBy(books, r => r.taxable), cgst: sumBy(books, r => r.cgst), sgst: sumBy(books, r => r.sgst), igst: sumBy(books, r => r.igst) };
  itc.gst = itc.cgst + itc.sgst + itc.igst;
  return {
    from, to, out_gst: out.gst, out_taxable: out.taxable, itc_gst: itc.gst, net_payable: out.gst - itc.gst,
    irn_pending: docs.filter(d => irnMissing(d, s)).length, twob_mismatch: cmp.filter(r => r.result !== 'matched').length,
    twob_diff: cmp.filter(r => r.result !== 'matched').reduce((t, r) => t + Math.abs(r.diff), 0),
    reversal_itc: rev.reduce((t, r) => t + r.itc, 0), reversal_count: rev.length
  };
}
async function gstr1(c) {
  const { from, to } = range(c);
  const [{ docs, hsnLines, s }, hd] = await Promise.all([salesDocs(c, from, to), all(c.db, 'SELECT hsn, description FROM yj_hsn')]);
  const rows = docs.map(d => ({ ...d, irn_missing: irnMissing(d, s) ? 1 : 0 }));
  const hsnMap = new Map();
  for (const l of hsnLines) {
    const k = l.hsn + '|' + l.gst_bp; const h = hsnMap.get(k) || { hsn: l.hsn, gst_bp: l.gst_bp, mtr: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    h.mtr += l.sign * l.mtr; h.taxable += l.sign * l.taxable; h.cgst += l.sign * l.cgst; h.sgst += l.sign * l.sgst; h.igst += l.sign * l.igst; hsnMap.set(k, h);
  }
  const hsn = [...hsnMap.values()].map(h => ({ ...h, gst: h.cgst + h.sgst + h.igst })).sort((a, b) => (a.hsn > b.hsn ? 1 : a.hsn < b.hsn ? -1 : a.gst_bp - b.gst_bp));
  const hdesc = Object.fromEntries(hd.map(x => [x.hsn, x.description]));
  hsn.forEach(h => { h.description = hdesc[h.hsn] || ''; });
  const co = { totals: outTotals(docs) };
  return {
    from, to, rows,
    b2b: rows.filter(r => r.kind === 'Invoice' && r.gstin), b2c: rows.filter(r => r.kind === 'Invoice' && !r.gstin),
    notes: rows.filter(r => r.kind !== 'Invoice'), hsn,
    totals: co.totals, irn_missing: rows.filter(r => r.irn_missing).length,
    hsn_note: 'Interest debit notes have no HSN and are not in the HSN table; they are in the GSTR-1 totals.'
  };
}
// the government layout for a manual upload (rupees as numbers, dates DD-MM-YYYY). Check it on the portal before you file.
async function gstr1Json(c) {
  const g = await gstr1(c), co = await company(c.db) || {};
  const rup = p => Number(calc.plain2(p || 0)), dmy = d => calc.dmy(d);
  // YM7: one item line per GST rate of the document (the portal refuses a blended rate). num = rate x 100 + 1 (501, 1201, 1801), the offline tool's way.
  const det = r => ({ rt: r.gst_bp / 100, txval: rup(r.taxable), iamt: rup(r.igst), camt: rup(r.cgst), samt: rup(r.sgst), csamt: 0 });
  const itmsOf = d => d.rates.map(r => ({ num: r.gst_bp + 1, itm_det: det(r) }));
  const posOf = d => d.state || co.state_code || '24';
  const byCtin = new Map();
  for (const d of g.b2b) { if (!byCtin.has(d.gstin)) byCtin.set(d.gstin, []); byCtin.get(d.gstin).push({ inum: d.no, idt: dmy(d.date), val: rup(d.total), pos: posOf(d), rchrg: 'N', inv_typ: 'R', itms: itmsOf(d) }); }
  // credit notes and interest debit notes (Sec 34: in the month the note is issued). Registered buyers: cdnr; no GSTIN: cdnur.
  const isNote = x => x.kind === 'Credit Note' || x.kind === 'Interest Debit Note', ntty = d => (d.kind === 'Credit Note' ? 'C' : 'D');
  const cdn = new Map();
  for (const d of g.notes.filter(x => isNote(x) && x.gstin)) { if (!cdn.has(d.gstin)) cdn.set(d.gstin, []); cdn.get(d.gstin).push({ nt_num: d.no, nt_dt: dmy(d.date), ntty: ntty(d), val: rup(d.total), pos: posOf(d), rchrg: 'N', inv_typ: 'R', inum: d.ref || '', itms: itmsOf(d) }); }
  // B2C (no GSTIN): invoices summed by place of supply and rate; notes to B2C listed one by one
  // F03-001: a B2C invoice over Rs 2,50,000 (value with GST) to another state is B2CL: one entry per invoice, IGST only
  const b2clOk = d => posOf(d) !== String(co.state_code || '24') && d.total > 25000000;
  const b2clMap = new Map();
  for (const d of g.b2c.filter(b2clOk)) { const pos = posOf(d); if (!b2clMap.has(pos)) b2clMap.set(pos, []);
    b2clMap.get(pos).push({ inum: d.no, idt: dmy(d.date), val: rup(d.total), itms: d.rates.map(r => ({ num: r.gst_bp + 1, itm_det: { rt: r.gst_bp / 100, txval: rup(r.taxable), iamt: rup(r.igst), csamt: 0 } })) }); }
  const b2cl = [...b2clMap].map(([pos, inv]) => ({ pos, inv }));
  const b2csMap = new Map();
  for (const d of g.b2c) if (!b2clOk(d)) for (const r of d.rates) {
    const pos = posOf(d), rt = r.gst_bp / 100, k = pos + '|' + rt;
    const e = b2csMap.get(k) || { sply_ty: pos === (co.state_code || '24') ? 'INTRA' : 'INTER', typ: 'OE', pos, rt, txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 };
    e.txval += r.taxable; e.iamt += r.igst; e.camt += r.cgst; e.samt += r.sgst; b2csMap.set(k, e);
  }
  const b2cs = [...b2csMap.values()].map(e => ({ ...e, txval: rup(e.txval), iamt: rup(e.iamt), camt: rup(e.camt), samt: rup(e.samt) }));
  // CDNUR (owner decision, GSTR-1): typ B2CL when the note relates to an inter-state supply AND the ORIGINAL invoice value is over Rs 2,50,000 (25000000 paise); otherwise B2CS.
  // The ORIGINAL invoice decides (its place of supply and its invoice value), not the note's own value. If the original invoice is not found
  // (not in this period and not in the database), the note's own place of supply and value are used.
  const origs = new Map(g.rows.filter(r => r.kind === 'Invoice').map(r => [r.no, { pos: posOf(r), total: r.total }]));
  const cdnurNotes = g.notes.filter(x => isNote(x) && !x.gstin);
  const missing = [...new Set(cdnurNotes.map(d => d.ref).filter(n => n && !origs.has(n)))];
  if (missing.length) for (const r of await allIn(c.db, 'SELECT i.invoice_no, i.total, p.state_code, p.gstin FROM yj_invoices i LEFT JOIN yj_parties p ON p.id = i.customer_id WHERE i.invoice_no IN (??)', missing))
    origs.set(r.invoice_no, { pos: stateOf(r) || co.state_code || '24', total: r.total });
  const cdnurB2cl = d => { const o = d.ref ? origs.get(d.ref) : null; const pos = o ? o.pos : posOf(d), val = o ? o.total : d.total; return pos !== String(co.state_code || '24') && val > 25000000; };
  const cdnur = cdnurNotes.map(d => ({ typ: cdnurB2cl(d) ? 'B2CL' : 'B2CS', ntty: ntty(d), nt_num: d.no, nt_dt: dmy(d.date), val: rup(d.total), pos: posOf(d), itms: itmsOf(d) }));
  return {
    gstin: co.gstin || '', period: g.to.slice(5, 7) + g.to.slice(0, 4), note: 'Upload layout for manual filing. Check on the GST portal before you file.',
    gstr1: {
      b2b: [...byCtin].map(([ctin, inv]) => ({ ctin, inv })),
      b2cl,
      b2cs,
      cdnr: [...cdn].map(([ctin, nt]) => ({ ctin, nt })),
      cdnur,
      hsn: { data: g.hsn.map((h, i) => ({ num: i + 1, hsn_sc: h.hsn, desc: h.description, uqc: 'MTRS', qty: Number(calc.plain2(h.mtr)), rt: h.gst_bp / 100, txval: rup(h.taxable), iamt: rup(h.igst), camt: rup(h.cgst), samt: rup(h.sgst) })) }
    }
  };
}
async function gstr3b(c) {
  const { from, to } = range(c);
  const [{ docs }, pBooks, eBooks] = await Promise.all([salesDocs(c, from, to), purchaseBooks(c.db, from, to), expenseBooks(c.db, from, to)]);
  const out = outTotals(docs), books = pBooks.concat(eBooks);
  const itc = { taxable: sumBy(books, r => r.taxable), cgst: sumBy(books, r => r.cgst), sgst: sumBy(books, r => r.sgst), igst: sumBy(books, r => r.igst) };
  itc.gst = itc.cgst + itc.sgst + itc.igst;
  return { from, to, out, itc, payable: { cgst: out.cgst - itc.cgst, sgst: out.sgst - itc.sgst, igst: out.igst - itc.igst, gst: out.gst - itc.gst } };
}
async function twoB(c) {
  const { from, to } = range(c);
  const [rows, imp] = await Promise.all([twoBCompare(c.db, from, to), first(c.db, 'SELECT COUNT(*) AS n FROM yj_gst_2b WHERE invoice_date>=? AND invoice_date<=?', from, to)]);
  const counts = {}; for (const k of Object.keys(RESULT_LABEL)) counts[k] = rows.filter(r => r.result === k).length;
  return { from, to, rows: rows.map(r => ({ ...r, result_label: RESULT_LABEL[r.result] })), counts, imported: imp.n };
}
async function twoBImport(c) {
  need(c, ...WRITE);
  const b = c.body, period = String(b.period || '');
  if (!/^\d{4}-\d{2}$/.test(period)) throw err(400, 'Period is not valid (YYYY-MM)');
  const rows = V.arr(b, 'rows', { req: true, max: 500, label: 'GSTR-2B lines' });
  const clean = rows.map((r, i) => {
    const no = String(r.invoice_no || '').trim(), gstin = String(r.supplier_gstin || '').trim().toUpperCase(), date = String(r.invoice_date || '');
    const n = i + 1;
    if (!calc.validGstin(gstin)) throw err(400, 'Row ' + n + ': supplier GSTIN is not valid');
    if (!no) throw err(400, 'Row ' + n + ': invoice no is needed');
    if (!calc.isDate(date)) throw err(400, 'Row ' + n + ': invoice date is not valid');
    const v = k => { const x = Number(r[k] == null ? 0 : r[k]); if (!Number.isSafeInteger(x) || x < 0) throw err(400, 'Row ' + n + ': ' + k + ' must be whole paise'); return x; };
    return { supplier_gstin: gstin, supplier_name: String(r.supplier_name || '').slice(0, 120), invoice_no: no.slice(0, 40), invoice_date: date, taxable: v('taxable'), cgst: v('cgst'), sgst: v('sgst'), igst: v('igst'), total: v('total') || v('taxable') + v('cgst') + v('sgst') + v('igst') };
  });
  const upload = newId('up');
  const stmts = [c.db.prepare('DELETE FROM yj_gst_2b WHERE period=?').bind(period)];
  clean.forEach(r => stmts.push(ins(c, 'yj_gst_2b', { id: newId('g2'), period, ...r, result: null, bill_id: null, upload_id: upload })));
  stmts.push(audit(c, { action: 'add', screen: 'GST', tbl: 'yj_gst_2b', row_id: upload, doc_no: period, note: 'GSTR-2B import: ' + clean.length + ' lines' }));
  await batch(c.db, stmts);
  return { period, upload_id: upload, lines: clean.length };
}
async function twoBMatch(c) {
  need(c, ...WRITE);
  const { from, to } = range(c);
  const rows = await twoBCompare(c.db, from, to);
  const stmts = [];
  for (const r of rows) {
    if (r.twob_id) stmts.push(upd(c, 'yj_gst_2b', r.twob_id, { result: r.result, bill_id: r.bill_id || null }));
  }
  const counts = {}; for (const r of rows) counts[r.result] = (counts[r.result] || 0) + 1;
  stmts.push(audit(c, { action: 'edit', screen: 'GST', tbl: 'yj_gst_2b', row_id: null, doc_no: from + ' to ' + to, note: 'GSTR-2B match: ' + JSON.stringify(counts) }));
  await batch(c.db, stmts);
  return { matched: counts.matched || 0, mismatch: counts.mismatch || 0, not_in_2b: counts.not_in_2b || 0, not_in_books: counts.not_in_books || 0 };
}
async function einvoice(c) {
  const { from, to } = range(c);
  // the sales documents and the three kinds of challans are asked for together
  const [{ docs, s }, sc, mc, jc] = await Promise.all([salesDocs(c, from, to),
    all(c.db, `SELECT sc.id, sc.challan_no, sc.date, sc.amount, sc.eway_no, p.name AS party_name FROM yj_sale_challans sc LEFT JOIN yj_parties p ON p.id=sc.customer_id
    WHERE sc.cancelled=0 AND sc.date>=? AND sc.date<=? ORDER BY sc.date, sc.challan_no`, from, to),
    all(c.db, `SELECT m.id, m.challan_no, m.date, m.grey_value, m.eway_no, p.name AS party_name FROM yj_mill_challans m LEFT JOIN yj_parties p ON p.id=m.mill_id
    WHERE m.cancelled=0 AND m.date>=? AND m.date<=? ORDER BY m.date, m.challan_no`, from, to),
    all(c.db, `SELECT j.id, j.challan_no, j.date, j.sent_value, j.eway_no, p.name AS party_name FROM yj_job_challans j LEFT JOIN yj_parties p ON p.id=j.jobber_id
    WHERE j.cancelled=0 AND j.date>=? AND j.date<=? ORDER BY j.date, j.challan_no`, from, to)]);
  const rows = docs.map(d => ({ no: d.no, kind: d.kind, date: d.date, party_name: d.party_name, value: d.total, irn: d.irn, ack_date: d.ack_date, eway: d.eway, valid: d.valid,
    irn_missing: irnMissing(d, s) ? 1 : 0, eway_missing: d.kind === 'Invoice' && !d.eway && d.total > s.eway_limit ? 1 : 0, id: d.id }));
  const ch = (r, kind, value) => ({ no: r.challan_no, kind, date: r.date, party_name: r.party_name || '', value, irn: '', ack_date: '', eway: r.eway_no || '', valid: '', irn_missing: 0, eway_missing: !r.eway_no && value > s.eway_limit ? 1 : 0, id: r.id });
  return { from, to, eway_limit: s.eway_limit, rows: rows.concat(sc.map(r => ch(r, 'Sale Challan', r.amount)), mc.map(r => ch(r, 'Mill Challan', r.grey_value)), jc.map(r => ch(r, 'Job Challan', r.sent_value))) };
}
async function itc04(c) {
  const { from, to } = range(c);
  return { from, to, rows: await itc04Rows(c, from, to) };
}
async function reversal(c) {
  const asOn = V.date(c.q, 'asOn') || c.today;
  const rows = await reversalRows(c, asOn);
  return { as_on: asOn, rows, total_itc: rows.reduce((t, r) => t + r.itc, 0), total_pending: rows.reduce((t, r) => t + r.pending, 0) };
}

/* ================= TDS ================= */
async function tdsSummary(c) {
  // YJX: the financial year follows the period (the screen sends no fy); it was always the year of today, so a past period showed 0 payable
  const { from, to } = range(c), fy = c.q.fy ? fyParam(c) : calc.fyOf(to), [a, b] = fyBounds(fy);
  // (the four sums are asked for together: one trip)
  const [ded, dedFy, paid, rec] = await Promise.all([
    first(c.db, "SELECT COALESCE(SUM(amount),0) AS v FROM yj_tds_entries WHERE direction='payable' AND date>=? AND date<=?", from, to),
    first(c.db, "SELECT COALESCE(SUM(amount),0) AS v FROM yj_tds_entries WHERE direction='payable' AND fy=? AND date<=?", fy, to),
    first(c.db, 'SELECT COALESCE(SUM(amount),0) AS v FROM yj_tds_challans WHERE month>=? AND month<=? AND date<=? AND id NOT IN (SELECT challan_id FROM yj_tds_challan_cancel)', a.slice(0, 7), b.slice(0, 7), to),
    first(c.db, "SELECT COALESCE(SUM(amount),0) AS v FROM yj_tds_entries WHERE direction='receivable' AND date>=? AND date<=?", from, to)]);
  return { fy, from, to, deducted: ded.v, payable: dedFy.v - paid.v, deposited: paid.v, receivable: rec.v };
}
async function tdsDeducted(c) {
  const { from, to } = range(c), section = c.q.section || '';
  const [pm, rows, secs] = await Promise.all([partyMap(c.db), all(c.db, `SELECT e.id, e.date, e.section, e.party_id, e.pan, e.base, e.rate_bp, e.amount, e.doc_no, e.src_type, e.tds_challan_id
    FROM yj_tds_entries e WHERE e.direction='payable' AND e.date>=? AND e.date<=? ${section ? 'AND e.section=?' : ''} ORDER BY e.date, e.doc_no`, from, to, ...(section ? [section] : [])),
    all(c.db, "SELECT DISTINCT section FROM yj_tds_entries WHERE direction='payable' AND fy=?", calc.fyOf(from))]);
  return { from, to, rows: rows.map(r => { const p = pm.get(r.party_id) || {}; return { ...r, party_name: p.name || '', pan: r.pan || p.pan || calc.panOfGstin(p.gstin) || '' }; }),
    sections: [...new Set(secs.map(x => x.section))] };
}
async function tdsPayable(c) {
  const fy = fyParam(c), months = fyMonths(fy), [a, b] = fyBounds(fy);
  const [ded, chAll] = await Promise.all([
    all(c.db, `SELECT substr(date,1,7) AS month, section, SUM(amount) AS deducted FROM yj_tds_entries WHERE direction='payable' AND date>=? AND date<=? GROUP BY month, section`, a, b),
    all(c.db, 'SELECT t.*, CASE WHEN x.challan_id IS NULL THEN 0 ELSE 1 END AS cancelled, x.reason AS cancel_reason, l.name AS paid_from FROM yj_tds_challans t LEFT JOIN yj_tds_challan_cancel x ON x.challan_id=t.id LEFT JOIN yj_gl g ON g.src_type=\'tds_challan\' AND g.src_id=t.id AND g.cr>0 LEFT JOIN yj_ledgers l ON l.id=g.ledger_id WHERE t.month>=? AND t.month<=? ORDER BY t.month, t.date, t.challan_no', months[0], months[11])]);
  const ch = chAll.filter(x => !x.cancelled);   // a cancelled challan pays nothing (it stays in the list, marked)
  const k = (m, s) => m + '|' + s; const map = new Map();
  for (const d of ded) map.set(k(d.month, d.section), { month: d.month, section: d.section, deducted: d.deducted, paid: 0 });
  for (const x of ch) { const kk = k(x.month, x.section); if (!map.has(kk)) map.set(kk, { month: x.month, section: x.section, deducted: 0, paid: 0 }); map.get(kk).paid += x.amount; }
  const rows = [...map.values()].map(r => ({ ...r, balance: r.deducted - r.paid })).sort((x, y) => (x.month > y.month ? 1 : x.month < y.month ? -1 : x.section > y.section ? 1 : -1));
  return { fy, rows, challans: chAll, totals: { deducted: sumBy(rows, r => r.deducted), paid: sumBy(rows, r => r.paid), balance: sumBy(rows, r => r.balance) } };
}
async function tdsChallan(c) {
  need(c, ...WRITE);
  const b = c.body;
  const month = String(b.month || ''); if (!/^\d{4}-\d{2}$/.test(month)) throw err(400, 'Month is not valid (YYYY-MM)');
  const section = V.str(b, 'section', { req: true, max: 20, label: 'Section' });
  const amount = V.int(b, 'amount', { req: true, min: 1, label: 'Challan amount' });
  const date = V.date(b, 'date', { req: true });
  const challan_no = V.str(b, 'challan_no', { max: 40, label: 'Challan no' }), bsr = V.str(b, 'bsr_code', { max: 20, label: 'BSR code' }), bank = V.str(b, 'bank', { max: 80, label: 'Bank' });
  if (date.slice(0, 7) < month) throw err(400, 'Challan date cannot be before its month');
  // YM14: the payment is posted. The cash or bank account the money left from is needed.
  const paid = await first(c.db, "SELECT id, name, kind, active FROM yj_ledgers WHERE id=?", V.id(b, 'bank_ledger_id', { req: true, label: 'Bank account (paid from)' }));
  if (!paid || !['cash', 'bank'].includes(paid.kind)) throw err(400, 'Paid from must be a Cash or Bank account');
  if (!paid.active) throw err(400, paid.name + ' is switched off');
  if (date > c.today) throw err(400, 'Challan date cannot be in the future');
  await checkLock(c, date);
  // outstanding of that month and section before this challan
  const d = await first(c.db, "SELECT COALESCE(SUM(amount),0) AS v FROM yj_tds_entries WHERE direction='payable' AND section=? AND substr(date,1,7)=?", section, month);
  const p = await first(c.db, 'SELECT COALESCE(SUM(amount),0) AS v FROM yj_tds_challans WHERE section=? AND month=? AND id NOT IN (SELECT challan_id FROM yj_tds_challan_cancel)', section, month);
  const outstanding_before = d.v - p.v;
  const id = newId('tc'), stmts = [ins(c, 'yj_tds_challans', { id, month, section, amount, challan_no: challan_no || null, bsr_code: bsr || null, date, bank: bank || paid.name, voucher_id: null })];
  stmts.push(post(c, { date, vtype: 'Payment', vno: challan_no || 'TDS-' + month + '-' + section, src_type: 'tds_challan', src_id: id, narration: 'TDS ' + section + ' for ' + month + ' paid to the government' + (challan_no ? ', challan ' + challan_no : ''),
    lines: [{ ledger: LED.TDS_PAYABLE, dr: amount }, { ledger: paid.id, cr: amount }] }));
  if (outstanding_before > 0 && amount >= outstanding_before) {
    stmts.push(c.db.prepare("UPDATE yj_tds_entries SET tds_challan_id=?, updated_by=?, updated_at=? WHERE direction='payable' AND section=? AND substr(date,1,7)=? AND tds_challan_id IS NULL").bind(id, c.u.id, c.now, section, month));
  }
  stmts.push(audit(c, { action: 'add', screen: 'TDS', tbl: 'yj_tds_challans', row_id: id, doc_no: challan_no || month, new: { section, amount, month } }));
  await batch(c.db, stmts);
  const warnings = [];
  if (outstanding_before <= 0) warnings.push('No TDS was deducted for ' + section + ' in ' + month + ' (challan saved as entered)');
  else if (amount !== outstanding_before) warnings.push('Challan amount differs from the TDS due for ' + section + ' in ' + month + ' (' + calc.fmtRs(outstanding_before) + ')');
  return { id, warnings };
}
// POST tds/challans/:id/cancel { reason }: takes the payment entry out (TDS Payable and the bank are as before) and the month is due again.
// The challan row stays, marked cancelled (yj_tds_challan_cancel).
async function tdsChallanCancel(c) {
  need(c, ...WRITE);
  const ch = await mustGet(c.db, 'yj_tds_challans', c.p.id, 'TDS challan');
  if (await first(c.db, 'SELECT challan_id FROM yj_tds_challan_cancel WHERE challan_id=?', ch.id)) throw err(409, 'This challan is already cancelled');
  const reason = V.str(c.body, 'reason', { req: true, max: 200, label: 'Reason' });
  await checkLock(c, ch.date);
  try {
    await batch(c.db, [
      ins(c, 'yj_tds_challan_cancel', { challan_id: ch.id, reason }),   // primary key: a challan is cancelled once, also for two calls at once
      unpost(c, 'tds_challan', ch.id),
      c.db.prepare('UPDATE yj_tds_entries SET tds_challan_id=NULL, updated_by=?, updated_at=? WHERE tds_challan_id=?').bind(c.u.id, c.now, ch.id),
      audit(c, { action: 'cancel', screen: 'TDS', tbl: 'yj_tds_challans', row_id: ch.id, doc_no: ch.challan_no || ch.month, old: { section: ch.section, amount: ch.amount, month: ch.month, date: ch.date }, note: reason })]);
  } catch (e) { if (raced(e)) throw err(409, 'This challan is already cancelled'); throw e; }
  return { ok: true };
}
async function tdsQuarterly(c) {
  const fy = fyParam(c), q = String(c.q.quarter || 'Q1').toUpperCase();
  if (!['Q1', 'Q2', 'Q3', 'Q4'].includes(q)) throw err(400, 'Quarter is not valid (Q1 to Q4)');
  const [a, b] = fyBounds(fy);
  const [pm, entAll] = await Promise.all([partyMap(c.db), all(c.db, "SELECT date, section, party_id, pan, base, amount, doc_no FROM yj_tds_entries WHERE direction='payable' AND date>=? AND date<=?", a, b)]);
  const ents = entAll.filter(e => calc.quarterOf(e.date) === q);
  const g = new Map();
  for (const e of ents) {
    const kk = e.party_id + '|' + e.section, p = pm.get(e.party_id) || {};
    if (!g.has(kk)) g.set(kk, { party_id: e.party_id, party_name: p.name || '', pan: e.pan || p.pan || calc.panOfGstin(p.gstin) || '', section: e.section, count: 0, base: 0, amount: 0 });
    const r = g.get(kk); r.count++; r.base += e.base; r.amount += e.amount;
  }
  const rows = [...g.values()].sort((x, y) => (x.party_name > y.party_name ? 1 : -1));
  return { fy, quarter: q, rows, totals: { base: sumBy(rows, r => r.base), amount: sumBy(rows, r => r.amount) }, no_pan: rows.filter(r => !r.pan).length };
}
async function tdsReceivable(c) {
  const fy = fyParam(c), [a, b] = fyBounds(fy);
  const [pm, books, as] = await Promise.all([partyMap(c.db),
    all(c.db, "SELECT party_id, SUM(base) AS base, SUM(amount) AS tds, COUNT(*) AS n FROM yj_tds_entries WHERE direction='receivable' AND fy=? GROUP BY party_id", fy),
    all(c.db, 'SELECT party_id, deductor_name, deductor_tan, section, SUM(amount_paid) AS paid, SUM(tds) AS tds FROM yj_tds_26as WHERE fy=? GROUP BY party_id, deductor_name, deductor_tan', fy)]);
  const map = new Map();
  for (const x of books) map.set(x.party_id, { key: x.party_id, party_id: x.party_id, party_name: (pm.get(x.party_id) || {}).name || '', books_base: x.base, books_tds: x.tds, as_paid: 0, as_tds: 0 });
  for (const x of as) {
    const kk = x.party_id || ('name:' + (x.deductor_name || '')); const r = map.get(kk) || { key: kk, party_id: x.party_id || null, party_name: x.party_id ? ((pm.get(x.party_id) || {}).name || '') : (x.deductor_name || ''), books_base: 0, books_tds: 0, as_paid: 0, as_tds: 0 };
    r.as_paid += x.paid; r.as_tds += x.tds; map.set(kk, r);
  }
  const rows = [...map.values()].map(r => ({ ...r, diff: r.books_tds - r.as_tds, status: !r.books_tds ? 'Not in books' : !r.as_tds ? 'Not in 26AS' : r.books_tds === r.as_tds ? 'Matched' : 'Differs' }));
  void b;
  return { fy, rows, totals: { books_tds: sumBy(rows, r => r.books_tds), as_tds: sumBy(rows, r => r.as_tds), diff: sumBy(rows, r => r.diff) }, has_26as: as.length > 0 };
}
async function tds26as(c) {
  need(c, ...WRITE);
  const fy = V.str(c.body, 'fy', { req: true, max: 4, label: 'Financial year' }); fyBounds(fy);
  const rows = V.arr(c.body, 'rows', { req: true, max: 1000, label: '26AS lines' });
  const parties = await all(c.db, "SELECT id, pan FROM yj_parties WHERE pan IS NOT NULL AND pan<>''");
  const byPan = new Map(parties.map(p => [String(p.pan).toUpperCase(), p.id]));
  const upload = newId('up');
  const clean = rows.map((r, i) => {
    const n = i + 1;
    const pan = String(r.deductor_pan || '').toUpperCase().trim();
    let pid = r.party_id ? String(r.party_id) : (pan && byPan.get(pan)) || null;
    if (r.party_id && !parties.some(p => p.id === pid)) throw err(400, 'Row ' + n + ': party not found');
    const num = k => { const x = Number(r[k] == null ? 0 : r[k]); if (!Number.isSafeInteger(x) || x < 0) throw err(400, 'Row ' + n + ': ' + k + ' must be whole paise'); return x; };
    return { fy, party_id: pid, deductor_tan: String(r.deductor_tan || '').slice(0, 20) || null, deductor_name: String(r.deductor_name || '').slice(0, 120) || null, section: String(r.section || '').slice(0, 20) || null,
      amount_paid: num('amount_paid'), tds: num('tds'), date: calc.isDate(r.date) ? r.date : null, upload_id: upload };
  });
  const stmts = [c.db.prepare('DELETE FROM yj_tds_26as WHERE fy=?').bind(fy)];
  clean.forEach(r => stmts.push(ins(c, 'yj_tds_26as', { id: newId('t26'), ...r })));
  stmts.push(audit(c, { action: 'add', screen: 'TDS', tbl: 'yj_tds_26as', row_id: upload, doc_no: fy, note: '26AS import: ' + clean.length + ' lines' }));
  await batch(c.db, stmts);
  return { fy, upload_id: upload, lines: clean.length, unmatched: clean.filter(r => !r.party_id).length };
}

/* ================= MSME ================= */
async function msme(c) {
  const asOn = V.date(c.q, 'asOn') || c.today;
  if (!calc.isDate(asOn)) throw err(400, 'Date is not valid');
  // the settings, the parties and the open bills are asked for together; the open bills are read once (were read twice)
  const [s, pm, all_] = await Promise.all([c.settings(), partyMap(c.db), outstanding(c.db, { side: 'P', asOn })]);
  const status = c.q.status || 'all', party = c.q.party || '';
  const rows = all_.filter(r => r.msme === 1 && (!party || r.party_id === party)).map(r => {
    const p = pm.get(r.party_id) || {};
    const limit = r.msme_agreement ? s.msme_days : s.msme_days_no_agreement;
    const left = limit - r.days;
    const st = left < 0 ? 'Crossed' : left <= s.msme_alert_before ? 'Near' : 'In time';
    return { id: r.id, party_id: r.party_id, party_name: r.party_name || p.name || '', udyam_no: p.udyam_no || '', bill_no: r.doc_no, bill_date: r.doc_date, amount: r.amount, pending: r.pending,
      days: r.days, agreement: r.msme_agreement ? 1 : 0, limit, left, status: st, doc_type: r.doc_type, due_date: r.due_date };
  }).filter(r => r.pending > 0 && (status === 'all' || (status === 'near' && r.status === 'Near') || (status === 'crossed' && r.status === 'Crossed')));
  const msmeAll = all_.filter(r => r.msme === 1 && r.pending > 0);
  const kpi = {
    unpaid: msmeAll.length, unpaid_amount: sumBy(msmeAll, r => r.pending),
    near: msmeAll.filter(r => { const l = (r.msme_agreement ? s.msme_days : s.msme_days_no_agreement) - r.days; return l >= 0 && l <= s.msme_alert_before; }).length,
    crossed: msmeAll.filter(r => (r.msme_agreement ? s.msme_days : s.msme_days_no_agreement) - r.days < 0).length
  };
  rows.sort((x, y) => x.left - y.left);
  return { as_on: asOn, rows, kpi, msme_days: s.msme_days, msme_days_no_agreement: s.msme_days_no_agreement, alert_before: s.msme_alert_before };
}

/* ---------- routes ---------- */
export const routes = [
  // GST
  ['GET', 'gst/summary', async c => gstSummary(c), { roles: READ }],
  ['GET', 'gst/gstr1', async c => gstr1(c), { roles: READ }],
  ['GET', 'gst/gstr1-json', async c => gstr1Json(c), { roles: WRITE }],
  ['GET', 'gst/gstr3b', async c => gstr3b(c), { roles: READ }],
  ['GET', 'gst/2b', async c => twoB(c), { roles: READ }],
  ['POST', 'gst/2b/import', async c => twoBImport(c), { roles: WRITE }],
  ['POST', 'gst/2b/match', async c => twoBMatch(c), { roles: WRITE }],
  ['GET', 'gst/einvoice', async c => einvoice(c), { roles: READ }],
  ['GET', 'gst/itc04', async c => itc04(c), { roles: READ }],
  ['GET', 'gst/reversal', async c => reversal(c), { roles: READ }],
  // TDS
  ['GET', 'tds/summary', async c => tdsSummary(c), { roles: READ }],
  ['GET', 'tds/deducted', async c => tdsDeducted(c), { roles: READ }],
  ['GET', 'tds/payable', async c => tdsPayable(c), { roles: READ }],
  ['POST', 'tds/challans', async c => tdsChallan(c), { roles: WRITE }],
  ['POST', 'tds/challans/:id/cancel', async c => tdsChallanCancel(c), { roles: WRITE }],
  ['GET', 'tds/quarterly', async c => tdsQuarterly(c), { roles: READ }],
  ['GET', 'tds/receivable', async c => tdsReceivable(c), { roles: READ }],
  ['POST', 'tds/26as', async c => tds26as(c), { roles: WRITE }],
  // MSME
  ['GET', 'msme', async c => msme(c), { roles: READ }]
];
