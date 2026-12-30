/* YJ server area: sales-invoices-returns
   Screens: Sales Invoices (Tax Invoice), Sale Returns / Credit Note.
   API path prefixes owned by this file (under /api/yj/): invoices, credit-notes
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   Invoice: one or more UNBILLED sale challans of one customer. Each challan item (roll) becomes one invoice line per
   challan + design + rate; the rate and discount can be changed per line. Amounts, GST split (CGST+SGST or IGST by state),
   round-off, brokerage and its TDS are worked out here with the shared calc / core helpers.
   Posting: Dr Debtors (customer) = Cr Sales, Cr output GST, round-off; brokerage Dr Brokerage = Cr Broker (net), Cr TDS payable.
   Stock does NOT move here: the sale challan already moved the rolls to 'sold'. The challans become 'billed'.

   Credit note: whole rolls of an invoice come back. Stock: sold -> finish (roll status 'free') with the grade chosen.
   Posting: Dr Sales Return, Dr output GST = Cr Debtors. The credit is taken from the invoice's receivable bill (bill-wise).
   Cancel of a credit note puts the rolls back to 'sold' and reverses the ledger. Cancel of an invoice puts its challans back to
   'unbilled' and reverses the ledger; both refuse when money has been adjusted against them.
   Broker commission: a sales return (kind return) from the release on takes back its share of the invoice's commission and TDS
   (yj_credit_note_broker; posted Dr Creditors+broker, Dr TDS payable = Cr Brokerage; the broker bill is reduced). Old notes are not changed.
   A rate-difference note (kind rate_diff) on an invoice with a broker takes back its pro-rata share the same way (owner decision, 26-Dec-2026).
   IRN and e-way bill are manual number fields with a status: no external call is made. */
import { err, V, all, first, batch, ins, upd, insMany, audit, checkLock, need, calc, withNo, move, unmove, post, unpost, bill, alloc, unalloc, cancelBill, tdsFor, tdsEntry, untds, company, sellerState, party, creditCheck, billPending, newId, allIn, mustGet, LED, guard, raced } from '../core.js';

const READ = ['owner', 'accountant', 'sales', 'viewer'];
const WRITE = ['owner', 'accountant', 'sales'];
const ACCT = ['owner', 'accountant'];
const SCREEN_INV = 'Sales Invoices', SCREEN_CN = 'Sale Returns / Credit Note';
const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
// an e-way Bill number is the 12-digit number from the portal (same check as the e-way save)
const ewayNo = b => { const v = V.str(b, 'eway_no', { max: 20, label: 'E-way Bill no' }); if (v && !/^[0-9]{12}$/.test(v)) throw err(400, 'E-way Bill no must be 12 digits'); return v; };

/* ---------- shared reads ---------- */
// challans with their items (rolls). Only unbilled, not cancelled challans unless all: true
async function loadChallans(db, ids, opts = {}) {
  const chs = await allIn(db, `SELECT c.*, p.name AS customer_name FROM yj_sale_challans c LEFT JOIN yj_parties p ON p.id=c.customer_id
    WHERE c.id IN (??) AND c.cancelled=0${opts.all ? '' : " AND c.status='unbilled'"}`, ids);
  const got = new Set(chs.map(x => x.id));
  const items = chs.length ? await allIn(db, `SELECT i.*, q.name AS quality_name, q.hsn AS hsn, q.gst_bp AS gst_bp, col.name AS colour_name, d.design_no AS design_no
    FROM yj_sale_challan_items i LEFT JOIN yj_qualities q ON q.id=i.quality_id LEFT JOIN yj_colours col ON col.id=i.colour_id LEFT JOIN yj_designs d ON d.id=i.design_id
    WHERE i.challan_id IN (??) ORDER BY i.rowid`, [...got]) : [];
  return { chs, items, missing: ids.filter(x => !got.has(x)) };
}
// groups: one per challan + quality + colour + design + rate. The key is what the screen sends back to change a line.
function buildGroups(items, chById) {
  const map = new Map();
  for (const it of items) {
    const key = [it.challan_id, it.quality_id || '', it.colour_id || '', it.design_id || '', it.rate].join('|');
    let g = map.get(key);
    if (!g) {
      const ch = chById.get(it.challan_id);
      g = { key, challan_id: it.challan_id, challan_no: ch ? ch.challan_no : '', quality_id: it.quality_id || null, colour_id: it.colour_id || null, design_id: it.design_id || null,
        rate: it.rate, hsn: it.hsn || '', gst_bp: it.gst_bp || 0, description: [it.quality_name, it.colour_name, it.design_no].filter(Boolean).join(' / '),
        mtr: 0, rolls: 0, cost: 0, items: [] };
      map.set(key, g);
    }
    g.mtr += it.mtr; g.rolls += 1; g.cost += calc.amt(it.mtr, it.cost_rate); g.items.push(it);
  }
  return [...map.values()];
}
const stateOf = (p, fallback) => (p && (p.state_code || (p.gstin ? calc.stateOfGstin(p.gstin) : ''))) || fallback;

/* priceInvoice: the ONE pricing function (preview and save both use it).
   groups: from buildGroups; overrides: Map key -> { rate?, discount? }; co, cu: company and customer rows; toState: place of supply. */
function priceLines(groups, overrides, co, toState) {
  const fromState = sellerState(co), lines = [], tot = { mtr: 0, rolls: 0, gross: 0, discount: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, cost: 0 };
  for (const g of groups) {
    const o = overrides.get(g.key) || {}, rate = o.rate == null ? g.rate : o.rate, discount = o.discount || 0;
    const gross = calc.amt(g.mtr, rate);
    if (discount > gross) throw err(400, 'Discount is more than the amount of ' + (g.description || 'this line') + ' (' + g.challan_no + ')');
    const taxable = gross - discount, sp = calc.gstSplit({ taxable, gstBp: g.gst_bp, fromState, toState });
    let left = taxable; const items = g.items.map((it, i) => {
      const share = i === g.items.length - 1 ? left : calc.mulDiv(taxable, it.mtr, g.mtr); left -= share;
      return { it, amount: share, cost: calc.amt(it.mtr, it.cost_rate), rate };
    });
    lines.push({ key: g.key, challan_id: g.challan_id, challan_no: g.challan_no, quality_id: g.quality_id, colour_id: g.colour_id, design_id: g.design_id,
      description: g.description, hsn: g.hsn, rolls: g.rolls, mtr: g.mtr, rate, gross, discount, taxable, gst_bp: g.gst_bp,
      cgst: sp.cgst, sgst: sp.sgst, igst: sp.igst, cost: g.cost, items, inter: sp.inter });
    tot.mtr += g.mtr; tot.rolls += g.rolls; tot.gross += gross; tot.discount += discount; tot.taxable += taxable;
    tot.cgst += sp.cgst; tot.sgst += sp.sgst; tot.igst += sp.igst; tot.cost += g.cost;
  }
  if (!lines.length) throw err(400, 'Add at least one roll: pick a challan');
  const tax = tot.cgst + tot.sgst + tot.igst, sub = tot.taxable + tax, ro = calc.roundOff(sub);
  return { lines, ...tot, tax, round_off: ro.diff, total: ro.rounded };
}
// stripping: a sales user never sees the cost or the profit of an invoice
const noCost = c => c.u.role === 'sales';

/* ---------- invoice: preparation shared by preview and save ---------- */
async function prepareInvoice(c, b) {
  const ids = V.arr(b, 'challan_ids', { req: true, max: 60, label: 'Challans' }).map(x => String(x));
  if (ids.some(x => !ID_RE.test(x))) throw err(400, 'Challan is not valid');
  const uniq = [...new Set(ids)], date = V.date(b, 'date', { req: true, label: 'Invoice date' });
  const s = await c.settings();
  const { chs, items, missing } = await loadChallans(c.db, uniq);
  if (missing.length) throw err(409, 'Some challan is already billed or cancelled: reload the list');
  const custs = new Set(chs.map(x => x.customer_id));
  if (custs.size !== 1) throw err(400, 'All challans of one invoice must be for the same customer');
  // YJS-017: an invoice can not be dated before any challan it covers (same day is fine)
  const early = chs.find(ch => date < ch.date);
  if (early) throw err(400, 'Invoice date can not be before challan ' + early.challan_no + ' (' + calc.dmy(early.date) + ')');
  if (date > c.today) throw err(400, 'Invoice date cannot be after today'); // F16-007: a future invoice is not posted to a future month (as purchase bills)
  const cu = await party(c.db, chs[0].customer_id);
  if (!cu) throw err(404, 'Customer not found');
  const co = await company(c.db), chById = new Map(chs.map(x => [x.id, x]));
  sellerState(co); // F03-005: no invoice is priced without the company state
  const groups = buildGroups(items, chById), keys = new Set(groups.map(g => g.key));
  const overrides = new Map();
  for (const x of V.arr(b, 'groups', { max: 500, label: 'Item lines' })) {
    const key = String(x && x.key || '');
    if (!keys.has(key)) throw err(400, 'An item line was not found: reload the challans');
    const o = {};
    if (x.rate != null && x.rate !== '') {
      o.rate = V.int(x, 'rate', { min: 0, max: 100000000, label: 'Rate' });
      // a zero rate would bill the rolls at no value (a challan refuses a zero rate too)
      if (o.rate === 0) { const g = groups.find(gr => gr.key === key); throw err(400, 'Rate must be more than zero for ' + (g ? g.description + ' (' + g.challan_no + ')' : 'this item line')); }
    }
    if (x.discount != null && x.discount !== '') o.discount = V.int(x, 'discount', { min: 0, max: 1000000000, label: 'Discount' });
    overrides.set(key, o);
  }
  const credit_days = V.int(b, 'credit_days', { def: cu.credit_days != null ? cu.credit_days : s.default_credit_days, max: 3650, label: 'Credit days' });
  // interest is only for a customer whose master says interest applies (the bill and the invoice show none otherwise)
  const interest_bp = V.int(b, 'interest_bp', { def: cu.interest_on ? cu.interest_bp || 0 : 0, max: 10000, label: 'Interest' });
  const broker_id = V.id(b, 'broker_id'), brokerRow = broker_id ? await party(c.db, broker_id) : null;
  if (broker_id && !brokerRow) throw err(400, 'Broker not found');
  if (broker_id && !brokerRow.is_broker) throw err(400, brokerRow.name + ' is not marked as a broker (mark it in Party Master first)');
  if (broker_id && !brokerRow.active) throw err(400, brokerRow.name + ' is switched off in Party Master');
  const brokerage_bp = V.int(b, 'brokerage_bp', { def: brokerRow ? brokerRow.brokerage_bp || 0 : 0, max: 10000, label: 'Brokerage %' });
  // a brokerage % typed with no broker would be dropped without a word
  if (!broker_id && brokerage_bp > 0) throw err(400, 'Choose the broker for the brokerage %');
  const bank_id = V.id(b, 'bank_id'), transport_id = V.id(b, 'transport_id');
  if (transport_id) { const tr = await party(c.db, transport_id); if (!tr || !tr.is_transport) throw err(400, 'Transport is not valid (mark it in Party Master first)'); if (!tr.active) throw err(400, tr.name + ' is switched off in Party Master'); }
  if (bank_id) { const bk = await first(c.db, 'SELECT id, active FROM yj_banks WHERE id=?', bank_id); if (!bk) throw err(400, 'Bank not found'); if (!bk.active) throw err(400, 'This bank account is switched off'); }
  const toState = stateOf(cu, sellerState(co));
  const p = priceLines(groups, overrides, co, toState);
  if (p.taxable <= 0) throw err(400, 'Invoice amount must be more than zero');
  const brokerage = broker_id ? calc.pctOf(p.taxable, brokerage_bp) : 0;
  const tds = broker_id && brokerage > 0 ? await tdsFor(c, { party_id: broker_id, section: s.tds_brokerage_section, base: brokerage, date }) : { applies: false, amount: 0, bp: 0 };
  const cr = await creditCheck(c, cu.id, p.total, date);
  return {
    s, date, uniq, chs, cu, co, brokerRow, broker_id, bank_id, transport_id, toState, p, groups, credit_days, interest_bp,
    due_date: calc.dueDate(date, credit_days), brokerage_bp, brokerage, tds,
    lr_no: V.str(b, 'lr_no', { max: 40, label: 'LR no' }), vehicle: V.str(b, 'vehicle', { max: 40, label: 'Vehicle' }),
    terms: V.str(b, 'terms', { max: 2000, label: 'Terms' }), remarks: V.str(b, 'remarks', { max: 500, label: 'Remarks' }),
    eway_no: ewayNo(b),
    credit: cr,
    warnings: cr.ok ? [] : cr.reasons
  };
}
function invoiceView(c, pr) {
  const p = pr.p, out = {
    lines: p.lines.map(l => ({ key: l.key, challan_no: l.challan_no, description: l.description, hsn: l.hsn, rolls: l.rolls, mtr: l.mtr, rate: l.rate, gross: l.gross,
      discount: l.discount, taxable: l.taxable, gst_bp: l.gst_bp, cgst: l.cgst, sgst: l.sgst, igst: l.igst, amount: l.taxable, cost: noCost(c) ? undefined : l.cost })),
    mtr: p.mtr, rolls: p.rolls, gross: p.gross, discount: p.discount, taxable: p.taxable, cgst: p.cgst, sgst: p.sgst, igst: p.igst, tax: p.tax,
    round_off: p.round_off, total: p.total, inter: p.lines.length ? p.lines[0].inter : false,
    due_date: pr.due_date, credit_days: pr.credit_days, interest_bp: pr.interest_bp, brokerage_bp: pr.brokerage_bp, broker_id: pr.broker_id, brokerage: pr.brokerage, brokerage_tds: pr.tds.amount || 0, brokerage_net: pr.brokerage - (pr.tds.amount || 0),
    eway_needed: p.total > pr.s.eway_limit ? 1 : 0, irn_required: pr.s.einvoice_on ? 1 : 0, warnings: pr.warnings
  };
  if (!noCost(c)) { out.cost_total = p.cost; out.profit = p.taxable - p.cost; }
  return out;
}
// POST invoices/preview : the numbers the popup shows (nothing is saved)
async function preview(c) { need(c, ...WRITE); const pr = await prepareInvoice(c, c.body); return invoiceView(c, pr); }

// GET invoices/unbilled-challans?customer_id= : the challans the New Invoice popup can pick
async function unbilled(c) {
  need(c, ...WRITE);
  const cust = V.id(c.q, 'customer_id');
  const chs = await all(c.db, `SELECT c.*, p.name AS customer_name FROM yj_sale_challans c LEFT JOIN yj_parties p ON p.id=c.customer_id
    WHERE c.cancelled=0 AND c.status='unbilled'${cust ? ' AND c.customer_id=?' : ''} ORDER BY c.date, c.challan_no`, ...(cust ? [cust] : []));
  const ids = chs.map(x => x.id), items = ids.length ? await allIn(c.db, `SELECT i.*, q.name AS quality_name, q.hsn AS hsn, q.gst_bp AS gst_bp, col.name AS colour_name, d.design_no AS design_no
    FROM yj_sale_challan_items i LEFT JOIN yj_qualities q ON q.id=i.quality_id LEFT JOIN yj_colours col ON col.id=i.colour_id LEFT JOIN yj_designs d ON d.id=i.design_id
    WHERE i.challan_id IN (??) ORDER BY i.rowid`, ids) : [];
  const chById = new Map(chs.map(x => [x.id, x])), groups = buildGroups(items, chById);
  const rows = chs.map(ch => ({ id: ch.id, challan_no: ch.challan_no, date: ch.date, customer_id: ch.customer_id, customer_name: ch.customer_name, broker_id: ch.broker_id,
    roll_count: ch.roll_count, mtr: ch.mtr, groups: groups.filter(g => g.challan_id === ch.id).map(g => ({ key: g.key, challan_id: g.challan_id, quality_id: g.quality_id,
      colour_id: g.colour_id, design_id: g.design_id, description: g.description, hsn: g.hsn, gst_bp: g.gst_bp, rolls: g.rolls, mtr: g.mtr, rate: g.rate,
      cost: noCost(c) ? undefined : g.cost })) }));
  return { rows };
}

// the invoice row with names, pending amount and credit note count
const INV_SELECT = `SELECT i.*, cu.name AS customer_name, cu.gstin AS customer_gstin, cu.state AS customer_state, cu.city AS customer_city, br.name AS broker_name,
  (SELECT GROUP_CONCAT(x, ', ') FROM (SELECT DISTINCT cc.challan_no AS x FROM yj_invoice_lines l JOIN yj_sale_challans cc ON cc.id=l.challan_id WHERE l.invoice_id=i.id ORDER BY cc.challan_no)) AS challans,
  (SELECT COALESCE(SUM(b.amount),0) - COALESCE((SELECT SUM(a.amount) FROM yj_allocs a WHERE a.bill_id IN (SELECT b2.id FROM yj_bills b2 WHERE b2.doc_type='invoice' AND b2.doc_id=i.id AND b2.cancelled=0)),0)
     FROM yj_bills b WHERE b.doc_type='invoice' AND b.doc_id=i.id AND b.cancelled=0) AS pending,
  (SELECT COALESCE(SUM(a.amount),0) FROM yj_allocs a WHERE a.kind<>'credit_note' AND a.bill_id IN (SELECT b3.id FROM yj_bills b3 WHERE b3.doc_type='invoice' AND b3.doc_id=i.id AND b3.cancelled=0)) AS received,
  (SELECT COUNT(*) FROM yj_credit_notes n WHERE n.invoice_id=i.id AND n.cancelled=0) AS cn_count
  FROM yj_invoices i LEFT JOIN yj_parties cu ON cu.id=i.customer_id LEFT JOIN yj_parties br ON br.id=i.broker_id`;
function shapeInv(r, c) {
  const cancelled = r.status === 'cancelled', pending = cancelled ? 0 : r.pending, received = cancelled ? 0 : r.received;
  const o = { ...r, cancelled: cancelled ? 1 : 0, paid: received, pending,
    // Paid / Part / Unpaid by money received; a credit note alone only reduces the bill (Credited when nothing was received)
    pay_status: cancelled ? 'Cancelled' : pending <= 0 ? (received > 0 ? 'Paid' : 'Credited') : received > 0 ? 'Part' : 'Unpaid',
    overdue: !cancelled && pending > 0 && r.due_date < c.today ? 1 : 0,
    irn_pending: !cancelled && r.irn_status === 'pending' ? 1 : 0, eway_pending: !cancelled && r.eway_status === 'pending' ? 1 : 0,
    profit: r.taxable - r.cost_total };
  if (noCost(c)) { delete o.cost_total; delete o.profit; }
  return o;
}

// GET invoices?from=&to= : invoices dated in the period (default: this financial year), plus the KPI cards
async function listInvoices(c) {
  need(c, ...READ);
  const fy = calc.fyRange(c.today), from = V.date(c.q, 'from', { def: fy[0] }), to = V.date(c.q, 'to', { def: fy[1] });
  if (from > to) throw err(400, 'From date is after the To date');
  const ms = c.today.slice(0, 8) + '01';
  // the list and the figures of the cards are asked for together (one trip; was six, one after the other)
  const [rows, m, fyc, ip, ep, st] = await Promise.all([
    all(c.db, INV_SELECT + ' WHERE i.date BETWEEN ? AND ? ORDER BY i.date DESC, i.invoice_no DESC', from, to),
    first(c.db, "SELECT COALESCE(SUM(taxable),0) AS tx, COUNT(*) AS n, COALESCE(SUM(mtr),0) AS mtr FROM yj_invoices WHERE status='posted' AND date>=? AND date<=?", ms, c.today),
    first(c.db, "SELECT COUNT(*) AS n FROM yj_invoices WHERE status='posted' AND date BETWEEN ? AND ?", fy[0], fy[1]),
    first(c.db, "SELECT COUNT(*) AS n FROM yj_invoices WHERE status='posted' AND irn_status='pending'"),
    first(c.db, "SELECT COUNT(*) AS n FROM yj_invoices WHERE status='posted' AND eway_status='pending'"),
    c.settings()]);
  const kpi = { month_taxable: m.tx, month_count: m.n, month_mtr: m.mtr, fy_count: fyc.n, irn_pending: ip.n, eway_pending: ep.n,
    avg_rate: calc.rateOf(m.tx, m.mtr), eway_limit: st.eway_limit, fy_label: calc.fyOf(c.today) };
  return { rows: rows.map(r => shapeInv(r, c)), kpi, from, to };
}

// GET invoices/:id : header, lines, challans, credit notes and receipts of one invoice
async function viewInvoice(c) {
  need(c, ...READ);
  const row = await first(c.db, INV_SELECT + ' WHERE i.id=?', c.p.id);
  if (!row) throw err(404, 'Invoice not found');
  const lines = await all(c.db, 'SELECT l.*, cc.challan_no AS challan_no FROM yj_invoice_lines l LEFT JOIN yj_sale_challans cc ON cc.id=l.challan_id WHERE l.invoice_id=? ORDER BY l.rowid', row.id);
  const challans = await all(c.db, 'SELECT DISTINCT cc.id, cc.challan_no, cc.date, cc.roll_count, cc.mtr FROM yj_sale_challans cc JOIN yj_invoice_lines l ON l.challan_id=cc.id WHERE l.invoice_id=? ORDER BY cc.challan_no', row.id);
  const credit_notes = await all(c.db, 'SELECT id, cn_no, date, kind, total, cancelled FROM yj_credit_notes WHERE invoice_id=? ORDER BY date, cn_no', row.id);
  const receipts = await all(c.db, "SELECT a.date, a.amount, a.kind, a.src_no FROM yj_allocs a JOIN yj_bills b ON b.id=a.bill_id WHERE b.doc_type='invoice' AND b.doc_id=? ORDER BY a.date, a.created_at", row.id);
  const customer = await party(c.db, row.customer_id), broker = row.broker_id ? await party(c.db, row.broker_id) : null;
  const bank = row.bank_id ? await first(c.db, 'SELECT * FROM yj_banks WHERE id=?', row.bank_id) : null;
  const co = await company(c.db);
  const inv = shapeInv(row, c);
  if (!noCost(c)) inv.cost_total = row.cost_total;
  const st = await c.settings();
  return { invoice: inv, irn_required: st.einvoice_on ? 1 : 0, lines: noCost(c) ? lines.map(({ cost: _x, ...l }) => l) : lines, challans, credit_notes, receipts, customer, broker, bank, company: co };
}

// POST invoices : save. Numbers come from the server (same pricing as the preview). One batch: all or nothing.
async function createInvoice(c) {
  need(c, ...WRITE);
  const pr = await prepareInvoice(c, c.body), p = pr.p;
  await checkLock(c, pr.date);
  if (!pr.credit.ok && pr.credit.mode === 'block') throw err(409, pr.credit.reasons.join('. '));
  if (pr.eway_no) await ewayFree(c, pr.eway_no, '');
  const id = newId('inv'), billId = newId('bl');
  const irnStatus = pr.s.einvoice_on ? 'pending' : 'na';
  const ewayStatus = pr.eway_no ? 'done' : p.total > pr.s.eway_limit ? 'pending' : 'na';
  const res = await withNo(c, 'invoice', pr.date, async no => {
    const stm = [];
    if (pr.eway_no) stm.push(guard(c, 'yj_invoices', EWAY_LIVE, pr.eway_no, id));   // two saves at once with one e-way number: the second batch stops
    const lineRows = p.lines.map(l => ({ id: newId('il'), ...l }));
    stm.push(ins(c, 'yj_invoices', { id, invoice_no: no, date: pr.date, customer_id: pr.cu.id, broker_id: pr.broker_id, brokerage_bp: pr.brokerage_bp, brokerage: pr.brokerage,
      credit_days: pr.credit_days, due_date: pr.due_date, interest_bp: pr.interest_bp, bank_id: pr.bank_id, terms: pr.terms || null, pos_state_code: pr.toState,
      transport_id: pr.transport_id, lr_no: pr.lr_no || null, vehicle: pr.vehicle || null, roll_count: p.rolls, mtr: p.mtr, gross: p.gross, discount: p.discount,
      taxable: p.taxable, cgst: p.cgst, sgst: p.sgst, igst: p.igst, round_off: p.round_off, total: p.total, cost_total: p.cost,
      irn_status: irnStatus, eway_no: pr.eway_no || null, eway_date: null, eway_status: ewayStatus, remarks: pr.remarks || null, status: 'posted' }));
    for (const l of lineRows) {
      stm.push(ins(c, 'yj_invoice_lines', { id: l.id, invoice_id: id, challan_id: l.challan_id, quality_id: l.quality_id, colour_id: l.colour_id, design_id: l.design_id,
        description: l.description, hsn: l.hsn, rolls: l.rolls, mtr: l.mtr, rate: l.rate, discount: l.discount, amount: l.taxable, gst_bp: l.gst_bp,
        cgst: l.cgst, sgst: l.sgst, igst: l.igst, cost: l.cost }));
      for (const x of l.items) stm.push(ins(c, 'yj_invoice_items', { id: newId('ii'), invoice_id: id, line_id: l.id, challan_id: x.it.challan_id, challan_item_id: x.it.id,
        roll_id: x.it.roll_id, hsn: l.hsn, mtr: x.it.mtr, rate: x.rate, amount: x.amount, gst_bp: l.gst_bp, cost: x.cost }));
    }
    // YM11: stop the whole save when any of these challans was billed or cancelled by another save a moment ago
    for (const ch of pr.chs) stm.push(guard(c, 'yj_sale_challans', "id=? AND (status<>'unbilled' OR cancelled<>0)", ch.id));
    for (const ch of pr.chs) stm.push(upd(c, 'yj_sale_challans', ch.id, { status: 'billed', invoice_id: id }, "status='unbilled' AND cancelled=0"));
    // ledger: customer debited with the bill, sales and output GST credited, round-off on the side it falls
    const ro = p.round_off, lines = [
      { ledger: LED.DEBTORS, party: pr.cu.id, dr: p.total },
      { ledger: LED.SALES, cr: p.taxable }, { ledger: LED.CGST_OUT, cr: p.cgst }, { ledger: LED.SGST_OUT, cr: p.sgst }, { ledger: LED.IGST_OUT, cr: p.igst },
      { ledger: LED.ROUND_OFF, cr: ro > 0 ? ro : 0, dr: ro < 0 ? -ro : 0 }];
    stm.push(post(c, { date: pr.date, vtype: 'Sales', vno: no, src_type: 'invoice', src_id: id, narration: 'Tax invoice ' + no, lines }));
    stm.push(bill(c, { id: billId, side: 'R', party_id: pr.cu.id, doc_type: 'invoice', doc_id: id, doc_no: no, doc_date: pr.date, credit_days: pr.credit_days,
      amount: p.total, interest_bp: pr.interest_bp, broker_id: pr.broker_id }).stmt);
    if (pr.broker_id && pr.brokerage > 0) {
      const net = pr.brokerage - pr.tds.amount;
      stm.push(post(c, { date: pr.date, vtype: 'Brokerage', vno: no, src_type: 'invoice', src_id: id, narration: 'Brokerage on ' + no, lines: [
        { ledger: LED.BROKERAGE, dr: pr.brokerage }, { ledger: LED.CREDITORS, party: pr.broker_id, cr: net }, { ledger: LED.TDS_PAYABLE, cr: pr.tds.amount }] }));
      stm.push(bill(c, { side: 'P', party_id: pr.broker_id, doc_type: 'brokerage', doc_id: id, doc_no: no, doc_date: pr.date, credit_days: 0, amount: net }).stmt);
      if (pr.tds.applies) stm.push(tdsEntry(c, { date: pr.date, direction: 'payable', section: pr.tds.section, party_id: pr.broker_id, pan: pr.tds.pan, base: pr.brokerage,
        rate_bp: pr.tds.bp, amount: pr.tds.amount, src_type: 'invoice', src_id: id, doc_no: no }));
    }
    stm.push(audit(c, { action: 'add', screen: SCREEN_INV, tbl: 'yj_invoices', row_id: id, doc_no: no, new: { total: p.total, taxable: p.taxable, challans: pr.chs.map(x => x.challan_no) } }));
    return stm;
  }).catch(async e => { if (raced(e) && pr.eway_no) await ewayFree(c, pr.eway_no, id); if (raced(e)) throw err(409, 'A challan on this invoice is already billed (or was cancelled) just now. Open the list and check.'); throw e; });
  return { id, invoice_no: res.no, total: p.total, warnings: pr.warnings };
}

// One e-way bill belongs to one invoice: a number that is on another live (not cancelled) invoice is refused. The invoice itself may keep its number.
const EWAY_LIVE = "eway_no=? AND status<>'cancelled' AND id<>?";
async function ewayFree(c, eway_no, exceptId) {
  const o = await first(c.db, `SELECT invoice_no FROM yj_invoices WHERE ${EWAY_LIVE}`, eway_no, exceptId || '');
  if (o) throw err(400, 'E-way Bill no ' + eway_no + ' is already on invoice ' + o.invoice_no + '. One e-way bill is for one invoice: check the number.');
}
// an IRN belongs to one invoice or credit note: the same number can not be typed on a second one
async function irnOwner(db, irn, exceptId) {
  const inv = await first(db, 'SELECT invoice_no FROM yj_invoices WHERE irn=? AND id<>?', irn, exceptId);
  if (inv) return 'invoice ' + inv.invoice_no;
  const cn = await first(db, 'SELECT cn_no FROM yj_credit_notes WHERE irn=? AND id<>?', irn, exceptId);
  return cn ? 'credit note ' + cn.cn_no : null;
}

// POST invoices/:id/irn : IRN and acknowledgement typed in by the user (no call to the portal)
async function setIrn(c) {
  need(c, ...WRITE);
  const inv = await mustGet(c.db, 'yj_invoices', c.p.id, 'Invoice');
  if (inv.status !== 'posted') throw err(409, 'Invoice is cancelled');
  const irn = V.str(c.body, 'irn', { req: true, max: 100, label: 'IRN' });
  if (!/^[A-Za-z0-9-]{8,100}$/.test(irn)) throw err(400, 'IRN is not valid: use the number from the e-invoice portal');
  const other = await irnOwner(c.db, irn, inv.id);
  if (other) throw err(409, 'This IRN is already on ' + other);
  const ack_no = V.str(c.body, 'ack_no', { max: 40, label: 'Ack no' }), ack_date = V.date(c.body, 'ack_date', {});
  await batch(c.db, [upd(c, 'yj_invoices', inv.id, { irn, ack_no: ack_no || null, ack_date: ack_date || null, irn_status: 'done' }),
    audit(c, { action: 'edit', screen: SCREEN_INV, tbl: 'yj_invoices', row_id: inv.id, doc_no: inv.invoice_no, old: { irn_status: inv.irn_status }, new: { irn, irn_status: 'done' } })]);
  return { ok: 1 };
}
// POST invoices/:id/eway : e-way bill number typed in by the user (no call to the portal)
async function setEway(c) {
  need(c, ...WRITE);
  const inv = await mustGet(c.db, 'yj_invoices', c.p.id, 'Invoice');
  if (inv.status !== 'posted') throw err(409, 'Invoice is cancelled');
  const eway_no = V.str(c.body, 'eway_no', { req: true, max: 20, label: 'E-way Bill no' });
  if (!/^[0-9]{12}$/.test(eway_no)) throw err(400, 'E-way Bill no must be 12 digits');
  const eway_date = V.date(c.body, 'eway_date', {}), eway_valid = V.date(c.body, 'eway_valid', {});
  if (eway_date && eway_valid && eway_valid < eway_date) throw err(400, 'E-way Bill valid till is before the e-way date');
  await ewayFree(c, eway_no, inv.id);
  // the guard stops the batch when another invoice took this number in the meantime (two saves at once)
  await batch(c.db, [guard(c, 'yj_invoices', EWAY_LIVE, eway_no, inv.id), upd(c, 'yj_invoices', inv.id, { eway_no, eway_date: eway_date || null, eway_valid: eway_valid || null, eway_status: 'done' }),
    audit(c, { action: 'edit', screen: SCREEN_INV, tbl: 'yj_invoices', row_id: inv.id, doc_no: inv.invoice_no, old: { eway_no: inv.eway_no }, new: { eway_no } })]).catch(async e => { if (raced(e)) await ewayFree(c, eway_no, inv.id); throw e; });
  return { ok: 1 };
}

// POST invoices/:id/cancel {reason}: refused when a credit note or any receipt / adjustment is on it
async function cancelInvoice(c) {
  need(c, ...ACCT);
  const inv = await mustGet(c.db, 'yj_invoices', c.p.id, 'Invoice');
  if (inv.status === 'cancelled') throw err(409, 'Invoice is already cancelled');
  const reason = V.str(c.body, 'reason', { req: true, max: 200, label: 'Reason for cancel' });
  await checkLock(c, inv.date);
  const cn = await first(c.db, 'SELECT COUNT(*) AS n FROM yj_credit_notes WHERE invoice_id=? AND cancelled=0', inv.id);
  if (cn.n) throw err(409, 'A credit note is made on this invoice: cancel the credit note first');
  const adj = await first(c.db, "SELECT COUNT(*) AS n FROM yj_allocs a JOIN yj_bills b ON b.id=a.bill_id WHERE b.doc_type IN ('invoice','brokerage') AND b.doc_id=?", inv.id);
  if (adj.n) throw err(409, 'Payment or adjustment is recorded against this invoice: remove it first');
  const stm = [
    upd(c, 'yj_invoices', inv.id, { status: 'cancelled', cancel_reason: reason, irn_status: inv.irn_status === 'done' ? 'cancelled' : inv.irn_status }),
    unpost(c, 'invoice', inv.id), untds(c, 'invoice', inv.id), cancelBill(c, 'invoice', inv.id), cancelBill(c, 'brokerage', inv.id),
    c.db.prepare("UPDATE yj_sale_challans SET status='unbilled', invoice_id=NULL, updated_by=?, updated_at=? WHERE invoice_id=? AND cancelled=0").bind(c.u.id, c.now, inv.id),
    audit(c, { action: 'cancel', screen: SCREEN_INV, tbl: 'yj_invoices', row_id: inv.id, doc_no: inv.invoice_no, old: { status: 'posted', total: inv.total }, new: { status: 'cancelled' }, note: reason })
  ];
  await batch(c.db, stm);
  return { ok: 1 };
}

/* ---------- credit notes ---------- */
// GET credit-notes/returnable?invoice_id= : rolls of that invoice still with the customer
async function returnable(c) {
  need(c, ...WRITE);
  const inv = await mustGet(c.db, 'yj_invoices', V.id(c.q, 'invoice_id', { req: true, label: 'Invoice' }), 'Invoice');
  const rows = await all(c.db, `SELECT ii.*, r.roll_no AS roll_no, r.status AS roll_status, r.grade AS grade, r.godown_id AS godown_id, r.rack_id AS rack_id, q.name AS quality_name, col.name AS colour_name, d.design_no AS design_no, cc.challan_no AS challan_no
    FROM yj_invoice_items ii JOIN yj_rolls r ON r.id=ii.roll_id LEFT JOIN yj_qualities q ON q.id=r.quality_id LEFT JOIN yj_colours col ON col.id=r.colour_id LEFT JOIN yj_designs d ON d.id=r.design_id
    LEFT JOIN yj_sale_challans cc ON cc.id=ii.challan_id
    WHERE ii.invoice_id=? AND NOT EXISTS (SELECT 1 FROM yj_credit_note_lines l JOIN yj_credit_notes n ON n.id=l.cn_id WHERE l.roll_id=ii.roll_id AND n.cancelled=0)
    ORDER BY cc.challan_no, r.roll_no`, inv.id);
  // the roll cost (cost of the invoice line) is not for a sales user
  return { rows: rows.filter(r => r.roll_status === 'sold').map(r => (noCost(c) ? { ...r, cost: undefined } : r)), invoice_no: inv.invoice_no };
}
// the rack a returned roll goes to: the one given, else its old rack, but only while it stays in the same godown
const rackFor = (x, roll) => { const g = V.id(x, 'godown_id') || roll.godown_id || null; return V.id(x, 'rack_id') || (g === (roll.godown_id || null) ? roll.rack_id : null) || null; };
// brokerReversal: the broker commission a credit note takes back (owner decision, from the release on).
// Kind 'return' and 'rate_diff' (owner decision 26-Dec-2026) on an invoice that has a broker and commission. Share = credit taxable /
// invoice taxable x commission, taken cumulatively over the credit notes made from the release on (so a full return gives back exactly
// all of it), capped at what is left. The TDS on that commission is taken back in the same proportion. Old credit notes (no row in
// yj_credit_note_broker) are never changed. 'quality' is not covered.
async function brokerReversal(c, inv, taxable, kind) {
  if ((kind !== 'return' && kind !== 'rate_diff') || !inv.broker_id || !(inv.brokerage > 0) || !(inv.taxable > 0)) return null;
  const B = inv.brokerage, T = inv.taxable;
  const prior = await first(c.db, `SELECT COALESCE(SUM(r.taxable),0) AS t, COALESCE(SUM(r.brokerage_rev),0) AS b, COALESCE(SUM(r.tds_rev),0) AS d
    FROM yj_credit_note_broker r JOIN yj_credit_notes n ON n.id=r.cn_id WHERE r.invoice_id=? AND n.cancelled=0`, inv.id);
  const te = await first(c.db, "SELECT section, pan, rate_bp, amount FROM yj_tds_entries WHERE src_type='invoice' AND src_id=? AND direction='payable' ORDER BY rowid LIMIT 1", inv.id);
  const TD = te ? te.amount : 0;
  const rev = Math.min(Math.max(0, calc.mulDiv(B, prior.t + taxable, T) - prior.b), B - prior.b);
  const tds_rev = TD ? Math.min(Math.max(0, calc.mulDiv(TD, prior.b + rev, B) - prior.d), TD - prior.d) : 0;
  const net = rev - tds_rev;
  const bl = net > 0 ? await first(c.db, "SELECT id FROM yj_bills WHERE doc_type='brokerage' AND doc_id=? AND side='P' AND cancelled=0", inv.id) : null;
  const pending = bl ? await billPending(c.db, bl.id) : 0;
  return { broker_id: inv.broker_id, rev, tds_rev, net, bill_id: bl ? bl.id : null, applied: Math.max(0, Math.min(net, pending)),
    tds: te && tds_rev > 0 ? { section: te.section, pan: te.pan, rate_bp: te.rate_bp } : null };
}
// prepareCredit: shared by preview and save. kind return = whole rolls back; rate_diff / quality = amount only, no stock.
async function prepareCredit(c, b) {
  const inv = await mustGet(c.db, 'yj_invoices', V.id(b, 'invoice_id', { req: true, label: 'Invoice' }), 'Invoice');
  if (inv.status !== 'posted') throw err(409, 'Invoice is cancelled: no credit note can be made on it');
  const date = V.date(b, 'date', { req: true, label: 'Date' });
  if (date < inv.date) throw err(400, 'Credit note date is before the invoice date (' + calc.dmy(inv.date) + ')');
  if (date > c.today) throw err(400, 'Credit note date cannot be after today'); // F16-006: as the purchase debit note
  const kind = V.one(b, 'kind', ['return', 'rate_diff', 'quality'], { def: 'return', label: 'Kind' });
  const reason = V.str(b, 'reason', { req: !c.preview, max: 200, label: 'Reason' }); // the totals show before the reason is chosen
  const remarks = V.str(b, 'remarks', { max: 500, label: 'Remarks' });
  const lines = V.arr(b, 'lines', { req: true, max: 200, label: kind === 'return' ? 'Rolls' : 'Amount' });
  const co = await company(c.db), cu = await party(c.db, inv.customer_id);
  const fromState = sellerState(co), toState = inv.pos_state_code || stateOf(cu, fromState);
  const invLines = await all(c.db, 'SELECT * FROM yj_invoice_lines WHERE invoice_id=? ORDER BY rowid', inv.id);
  const out = [];
  if (kind === 'return') {
    const rollIds = lines.map(x => V.id(x, 'roll_id', { req: true, label: 'Roll' })); // throws when missing
    if (new Set(rollIds).size !== rollIds.length) throw err(400, 'The same roll is in the return twice');
    const items = await allIn(c.db, 'SELECT * FROM yj_invoice_items WHERE invoice_id=? AND roll_id IN (??)', rollIds, inv.id);
    const byRoll = new Map(items.map(x => [x.roll_id, x]));
    const rolls = await allIn(c.db, 'SELECT * FROM yj_rolls WHERE id IN (??)', rollIds), rollBy = new Map(rolls.map(x => [x.id, x]));
    const used = await allIn(c.db, 'SELECT l.roll_id AS roll_id FROM yj_credit_note_lines l JOIN yj_credit_notes n ON n.id=l.cn_id WHERE n.cancelled=0 AND l.roll_id IN (??)', rollIds);
    if (used.length) { const r = rollBy.get(used[0].roll_id); throw err(409, 'Roll ' + (r ? r.roll_no : '') + ' is already returned on a credit note') }
    lines.forEach((x, i) => {
      const rid = rollIds[i], it = byRoll.get(rid), roll = rollBy.get(rid);
      if (!it || !roll) throw err(400, 'A roll is not on this invoice');
      if (roll.status !== 'sold') throw err(409, 'Roll ' + roll.roll_no + ' is not with the customer any more (' + roll.status + ')');
      if (x.mtr != null && x.mtr !== '' && V.int(x, 'mtr', { min: 1, label: 'Mtr' }) !== it.mtr) throw err(400, 'Return is for the whole roll only: roll ' + roll.roll_no + ' is ' + calc.fmtMtr(it.mtr) + ' mtr');
      const grade = V.one(x, 'grade', ['fresh', 'second', 'damage', 'cut'], { def: 'fresh', label: 'Grade' });
      out.push({ roll_id: rid, roll, it, invoice_line_id: it.line_id, challan_id: it.challan_id, challan_item_id: it.challan_item_id, hsn: it.hsn,
        mtr: it.mtr, rate: it.rate, amount: it.amount, gst_bp: it.gst_bp, grade,
        godown_id: V.id(x, 'godown_id') || roll.godown_id || null, rack_id: rackFor(x, roll) });
    });
    // where the roll goes back: the godown and rack must exist, and the rack must be in that godown
    for (const l of out) {
      if (l.godown_id && !(await first(c.db, 'SELECT id FROM yj_godowns WHERE id=?', l.godown_id))) throw err(400, 'Godown not found for roll ' + l.roll.roll_no);
      if (l.rack_id) {
        const rk = await first(c.db, 'SELECT godown_id FROM yj_racks WHERE id=?', l.rack_id);
        if (!rk) throw err(400, 'Rack not found for roll ' + l.roll.roll_no);
        if (l.godown_id && rk.godown_id !== l.godown_id) throw err(400, 'Rack is not in the godown chosen for roll ' + l.roll.roll_no);
      }
    }
  } else {
    for (const x of lines) {
      const amount = V.int(x, 'amount', { req: true, min: 1, label: 'Amount' });
      const lid = V.id(x, 'invoice_line_id');
      if (lid && !invLines.some(l => l.id === lid)) throw err(400, 'That invoice line is not on this invoice');
      // no line picked and the invoice has more than one GST rate: the amount is shared over the lines by their value, each at its own rate
      const tot = invLines.reduce((s, l) => s + l.amount, 0);
      if (!lid && tot > 0 && new Set(invLines.map(l => l.gst_bp)).size > 1) {
        let left = amount;
        invLines.forEach((il, i) => { const share = i === invLines.length - 1 ? left : calc.mulDiv(amount, il.amount, tot); left -= share;
          if (share) out.push({ roll_id: null, roll: null, it: null, invoice_line_id: il.id, challan_id: null, challan_item_id: null, hsn: il.hsn || '', mtr: 0, rate: 0, amount: share, gst_bp: il.gst_bp, grade: null, godown_id: null, rack_id: null }); });
        continue;
      }
      const il = (lid && invLines.find(l => l.id === lid)) || invLines[0];
      if (!il) throw err(400, 'The invoice has no lines');
      out.push({ roll_id: null, roll: null, it: null, invoice_line_id: il.id, challan_id: null, challan_item_id: null, hsn: il.hsn || '', mtr: 0, rate: 0, amount, gst_bp: il.gst_bp, grade: null, godown_id: null, rack_id: null });
    }
  }
  const soldMtr = out.reduce((s, l) => s + l.mtr, 0);
  if (soldMtr > inv.mtr) throw err(400, 'Returned metres are more than the invoice metres');
  let taxable = 0, cgst = 0, sgst = 0, igst = 0;
  for (const l of out) { const sp = calc.gstSplit({ taxable: l.amount, gstBp: l.gst_bp, fromState, toState }); l.cgst = sp.cgst; l.sgst = sp.sgst; l.igst = sp.igst; taxable += l.amount; cgst += sp.cgst; sgst += sp.sgst; igst += sp.igst; }
  const tax = cgst + sgst + igst, ro = calc.roundOff(taxable + tax), total = ro.rounded;
  // all credit notes on this invoice together can not pass the invoice total (Rs 1 allowed for round-off between the lines)
  const prior = await first(c.db, 'SELECT COALESCE(SUM(total),0) AS t FROM yj_credit_notes WHERE invoice_id=? AND cancelled=0', inv.id);
  if (prior.t + total > inv.total + 100) throw err(400, 'Credit notes on this invoice would be more than the invoice total: Rs ' + calc.fmtRs(Math.max(0, inv.total - prior.t)) + ' is left to credit');
  const bal = await first(c.db, "SELECT b.id AS id FROM yj_bills b WHERE b.doc_type='invoice' AND b.doc_id=? AND b.cancelled=0", inv.id);
  const pending = bal ? await billPending(c.db, bal.id) : 0;
  const brk = await brokerReversal(c, inv, taxable, kind);
  return { inv, cu, co, date, kind, reason, remarks, lines: out, roll_count: out.filter(l => l.roll_id).length, mtr: soldMtr,
    taxable, cgst, sgst, igst, tax, round_off: ro.diff, total, bal_id: bal ? bal.id : null, pending, applied: bal ? Math.min(total, pending) : 0, brk };
}
function creditView(p) {
  return { lines: p.lines.map(l => ({ roll_no: l.roll ? l.roll.roll_no : '', mtr: l.mtr, rate: l.rate, amount: l.amount, gst_bp: l.gst_bp, grade: l.grade })),
    roll_count: p.roll_count, mtr: p.mtr, taxable: p.taxable, cgst: p.cgst, sgst: p.sgst, igst: p.igst, round_off: p.round_off, total: p.total,
    on_account: p.total - p.applied, applied: p.applied,
    broker_commission_rev: p.brk ? p.brk.rev : 0, broker_tds_rev: p.brk ? p.brk.tds_rev : 0 };
}
// POST credit-notes/preview
async function previewCn(c) { need(c, ...WRITE); c.preview = true; const p = await prepareCredit(c, c.body); return creditView(p); }

// GET credit-notes?from=&to=
async function listCn(c) {
  need(c, ...READ);
  const fy = calc.fyRange(c.today), from = V.date(c.q, 'from', { def: fy[0] }), to = V.date(c.q, 'to', { def: fy[1] });
  if (from > to) throw err(400, 'From date is after the To date');
  const ms = c.today.slice(0, 8) + '01';
  const [rows, m, ip] = await Promise.all([all(c.db, `SELECT n.*, cu.name AS customer_name, i.invoice_no AS invoice_no, i.date AS invoice_date
    FROM yj_credit_notes n LEFT JOIN yj_parties cu ON cu.id=n.customer_id LEFT JOIN yj_invoices i ON i.id=n.invoice_id
    WHERE n.date BETWEEN ? AND ? ORDER BY n.date DESC, n.cn_no DESC`, from, to),
    first(c.db, "SELECT COALESCE(SUM(total),0) AS total, COALESCE(SUM(mtr),0) AS mtr, COALESCE(SUM(CASE WHEN kind='rate_diff' THEN total ELSE 0 END),0) AS rd FROM yj_credit_notes WHERE cancelled=0 AND date>=? AND date<=?", ms, c.today),
    first(c.db, 'SELECT COUNT(*) AS n FROM yj_credit_notes WHERE cancelled=0 AND irn_status=\'pending\'')]);
  const kpi = { month_total: m.total, month_mtr: m.mtr, month_rate_diff: m.rd, irn_pending: ip.n };
  return { rows, kpi, from, to };
}

// GET credit-notes/:id
async function viewCn(c) {
  need(c, ...READ);
  const cn = await first(c.db, `SELECT n.*, cu.name AS customer_name, cu.gstin AS customer_gstin, cu.state AS customer_state, i.invoice_no AS invoice_no, i.date AS invoice_date
    FROM yj_credit_notes n LEFT JOIN yj_parties cu ON cu.id=n.customer_id LEFT JOIN yj_invoices i ON i.id=n.invoice_id WHERE n.id=?`, c.p.id);
  if (!cn) throw err(404, 'Credit note not found');
  const lines = await all(c.db, `SELECT l.*, r.roll_no AS roll_no, q.name AS quality_name, col.name AS colour_name, d.design_no AS design_no
    FROM yj_credit_note_lines l LEFT JOIN yj_rolls r ON r.id=l.roll_id LEFT JOIN yj_qualities q ON q.id=r.quality_id LEFT JOIN yj_colours col ON col.id=r.colour_id
    LEFT JOIN yj_designs d ON d.id=r.design_id WHERE l.cn_id=? ORDER BY l.rowid`, cn.id);
  const customer = await party(c.db, cn.customer_id), co = await company(c.db);
  return { credit_note: cn, lines, customer, company: co };
}

// Sales order metres: a return takes the returned metres off the order line and order they were delivered on (sign -1);
// cancelling the return delivers them again (sign +1). Challan items without an order line are skipped.
async function orderMtrStatements(c, challanItemIds, sign) {
  if (!challanItemIds.length) return [];
  const items = await allIn(c.db, `SELECT i.id, i.order_line_id, i.mtr, ch.order_id AS order_id FROM yj_sale_challan_items i
    JOIN yj_sale_challans ch ON ch.id=i.challan_id WHERE i.id IN (??)`, challanItemIds);
  const per = items.filter(i => i.order_id);
  if (!per.length) return [];
  const lineIds = [...new Set(per.map(i => i.order_line_id).filter(Boolean))];
  const lines = lineIds.length ? await allIn(c.db, 'SELECT id, order_id, delivered_mtr FROM yj_sales_order_lines WHERE id IN (??)', lineIds) : [];
  const lineBy = new Map(lines.map(l => [l.id, l]));
  const lineDelta = new Map(), orderDelta = new Map();
  for (const i of per) {
    // the order line was changed after the challan (only possible while nothing is delivered): the metres can not be placed
    if (!lineBy.has(i.order_line_id)) throw err(409, 'The sales order was changed after this challan: its line is no longer there. Make a new challan on the order instead');
    const l = lineBy.get(i.order_line_id);
    lineDelta.set(l.id, (lineDelta.get(l.id) || 0) + sign * i.mtr);
    orderDelta.set(i.order_id, (orderDelta.get(i.order_id) || 0) + sign * i.mtr);
  }
  const orders = await allIn(c.db, 'SELECT id, qty_mtr, delivered_mtr, status FROM yj_sales_orders WHERE id IN (??)', [...orderDelta.keys()]);
  const stm = [];
  for (const l of lines) if (lineDelta.get(l.id)) stm.push(upd(c, 'yj_sales_order_lines', l.id, { delivered_mtr: l.delivered_mtr + lineDelta.get(l.id) }));
  for (const o of orders) {
    const tot = o.delivered_mtr + orderDelta.get(o.id);
    if (tot > o.qty_mtr) throw err(409, 'The order quantity is less than the metres this would deliver again: change the order first');
    const status = o.status === 'cancelled' ? 'cancelled' : tot <= 0 ? 'open' : tot >= o.qty_mtr ? 'closed' : 'part';
    stm.push(upd(c, 'yj_sales_orders', o.id, { delivered_mtr: tot, status }));
  }
  return stm;
}

// POST credit-notes : save. Rolls go back to finish stock with the grade given; posting and the bill credit in one batch.
async function createCn(c) {
  need(c, ...WRITE);
  const p = await prepareCredit(c, c.body);
  await checkLock(c, p.date);
  const s = await c.settings(), id = newId('cn');
  const ordFx = p.kind === 'return' ? await orderMtrStatements(c, p.lines.filter(l => l.challan_item_id).map(l => l.challan_item_id), -1) : [];
  const res = await withNo(c, 'credit_note', p.date, async no => {
    const stm = [...ordFx];
    stm.push(ins(c, 'yj_credit_notes', { id, cn_no: no, date: p.date, customer_id: p.inv.customer_id, invoice_id: p.inv.id, kind: p.kind, reason: p.reason, remarks: p.remarks || null,
      roll_count: p.roll_count, mtr: p.mtr, taxable: p.taxable, cgst: p.cgst, sgst: p.sgst, igst: p.igst, round_off: p.round_off, total: p.total,
      irn_status: s.einvoice_on ? 'pending' : 'na', cancelled: 0 }));
    for (const l of p.lines) {
      stm.push(ins(c, 'yj_credit_note_lines', { id: newId('cnl'), cn_id: id, invoice_line_id: l.invoice_line_id, roll_id: l.roll_id, hsn: l.hsn || null, mtr: l.mtr,
        rate: l.rate, amount: l.amount, gst_bp: l.gst_bp, grade: l.grade, godown_id: l.godown_id, rack_id: l.rack_id }));
      if (p.kind === 'return') {
        // two saves of the same roll at once: the second batch stops here (the roll already left 'sold')
        stm.push(guard(c, 'yj_rolls', "id=? AND status<>'sold'", l.roll_id));
        stm.push(ins(c, 'yj_credit_note_prev', { id: newId('cnp'), cn_id: id, roll_id: l.roll_id, grade: l.roll.grade, godown_id: l.roll.godown_id, rack_id: l.roll.rack_id, finish_date: l.roll.finish_date }));
        // back in finish stock with no booking: the old customer's (or order's) booking must not hide it from others
        stm.push(upd(c, 'yj_rolls', l.roll_id, { status: 'free', grade: l.grade, godown_id: l.godown_id, rack_id: l.rack_id, sale_challan_id: null, booked_order_id: null, booked_party_id: null, finish_date: p.date }, "status='sold'"));
        stm.push(move(c, { date: p.date, item_type: 'roll', item_id: l.roll_id, from: 'sold', to: 'finish', mtr: l.mtr, quality_id: l.roll.quality_id, party_id: p.inv.customer_id,
          ref_type: 'credit_note', ref_id: id, doc_type: 'credit_note', doc_id: id, doc_no: no }));
        stm.push(upd(c, 'yj_sale_challan_items', l.challan_item_id, { returned_mtr: l.mtr }));
      }
    }
    const ro = p.round_off;
    stm.push(post(c, { date: p.date, vtype: 'Credit Note', vno: no, src_type: 'credit_note', src_id: id, narration: p.reason, lines: [
      { ledger: LED.SALES_RETURN, dr: p.taxable }, { ledger: LED.CGST_OUT, dr: p.cgst }, { ledger: LED.SGST_OUT, dr: p.sgst }, { ledger: LED.IGST_OUT, dr: p.igst },
      { ledger: LED.ROUND_OFF, dr: ro > 0 ? ro : 0, cr: ro < 0 ? -ro : 0 },
      { ledger: LED.DEBTORS, party: p.inv.customer_id, cr: p.total }] }));
    if (p.bal_id && p.applied > 0) stm.push(alloc(c, { bill_id: p.bal_id, date: p.date, kind: 'credit_note', amount: p.applied, src_type: 'credit_note', src_id: id, src_no: no }));
    // broker commission taken back: broker ledger, TDS payable, broker bill, TDS entry (all with src credit_note, so cancel removes them)
    if (p.brk) {
      const b = p.brk;
      stm.push(ins(c, 'yj_credit_note_broker', { id: newId('cnb'), cn_id: id, invoice_id: p.inv.id, broker_id: b.broker_id, taxable: p.taxable, brokerage_rev: b.rev, tds_rev: b.tds_rev }));
      if (b.rev > 0) {
        stm.push(post(c, { date: p.date, vtype: 'Brokerage', vno: no, src_type: 'credit_note', src_id: id, narration: 'Brokerage taken back on credit note ' + no, lines: [
          { ledger: LED.CREDITORS, party: b.broker_id, dr: b.net }, { ledger: LED.TDS_PAYABLE, dr: b.tds_rev }, { ledger: LED.BROKERAGE, cr: b.rev }] }));
        if (b.applied > 0) stm.push(alloc(c, { bill_id: b.bill_id, date: p.date, kind: 'credit_note', amount: b.applied, src_type: 'credit_note', src_id: id, src_no: no }));
        if (b.tds) stm.push(tdsEntry(c, { date: p.date, direction: 'payable', section: b.tds.section, party_id: b.broker_id, pan: b.tds.pan, base: -b.rev, rate_bp: b.tds.rate_bp,
          amount: -b.tds_rev, src_type: 'credit_note', src_id: id, doc_no: no }));
      }
    }
    stm.push(audit(c, { action: 'add', screen: SCREEN_CN, tbl: 'yj_credit_notes', row_id: id, doc_no: no, new: { total: p.total, kind: p.kind, invoice: p.inv.invoice_no } }));
    return stm;
  }).catch(e => { if (raced(e)) throw err(409, 'A roll on this credit note was just returned by another save. Open the invoice and check.'); throw e; });
  return { id, cn_no: res.no, total: p.total, on_account: p.total - p.applied };
}

// POST credit-notes/:id/irn
async function setCnIrn(c) {
  need(c, ...WRITE);
  const cn = await mustGet(c.db, 'yj_credit_notes', c.p.id, 'Credit note');
  if (cn.cancelled) throw err(409, 'Credit note is cancelled');
  const irn = V.str(c.body, 'irn', { req: true, max: 100, label: 'IRN' });
  if (!/^[A-Za-z0-9-]{8,100}$/.test(irn)) throw err(400, 'IRN is not valid: use the number from the e-invoice portal');
  const other = await irnOwner(c.db, irn, cn.id);
  if (other) throw err(409, 'This IRN is already on ' + other);
  const ack_no = V.str(c.body, 'ack_no', { max: 40, label: 'Ack no' }), ack_date = V.date(c.body, 'ack_date', {});
  await batch(c.db, [upd(c, 'yj_credit_notes', cn.id, { irn, ack_no: ack_no || null, ack_date: ack_date || null, irn_status: 'done' }),
    audit(c, { action: 'edit', screen: SCREEN_CN, tbl: 'yj_credit_notes', row_id: cn.id, doc_no: cn.cn_no, old: { irn_status: cn.irn_status }, new: { irn, irn_status: 'done' } })]);
  return { ok: 1 };
}

// POST credit-notes/:id/cancel {reason}: rolls go back to 'sold' (only while they are still in finish stock)
async function cancelCn(c) {
  need(c, ...ACCT);
  const cn = await mustGet(c.db, 'yj_credit_notes', c.p.id, 'Credit note');
  if (cn.cancelled) throw err(409, 'Credit note is already cancelled');
  const reason = V.str(c.body, 'reason', { req: true, max: 200, label: 'Reason for cancel' });
  await checkLock(c, cn.date);
  const lines = await all(c.db, 'SELECT * FROM yj_credit_note_lines WHERE cn_id=? AND roll_id IS NOT NULL', cn.id);
  const rolls = await allIn(c.db, 'SELECT * FROM yj_rolls WHERE id IN (??)', lines.map(l => l.roll_id));
  for (const r of rolls) if (r.status !== 'free' || r.sale_challan_id) throw err(409, 'Roll ' + r.roll_no + ' has moved on (' + r.status + '): cancel is not possible');
  const back = await allIn(c.db, 'SELECT id, roll_id, challan_id, challan_item_id FROM yj_invoice_items WHERE invoice_id=? AND roll_id IN (??)', lines.map(l => l.roll_id), cn.invoice_id);
  const backBy = new Map(back.map(x => [x.roll_id, x]));
  const stm = [
    upd(c, 'yj_credit_notes', cn.id, { cancelled: 1 }),
    unpost(c, 'credit_note', cn.id), unalloc(c, 'credit_note', cn.id), unmove(c, 'credit_note', cn.id), untds(c, 'credit_note', cn.id),
    ...(await orderMtrStatements(c, back.filter(b => b.challan_item_id).map(b => b.challan_item_id), 1))
  ];
  const prevBy = new Map((await all(c.db, 'SELECT * FROM yj_credit_note_prev WHERE cn_id=?', cn.id)).map(x => [x.roll_id, x]));
  for (const l of lines) {
    const b = backBy.get(l.roll_id), was = prevBy.get(l.roll_id);
    stm.push(upd(c, 'yj_rolls', l.roll_id, { status: 'sold', sale_challan_id: b ? b.challan_id : null, ...(was ? { grade: was.grade, godown_id: was.godown_id, rack_id: was.rack_id, finish_date: was.finish_date } : {}) }));
    if (b && b.challan_item_id) stm.push(upd(c, 'yj_sale_challan_items', b.challan_item_id, { returned_mtr: 0 }));
  }
  stm.push(audit(c, { action: 'cancel', screen: SCREEN_CN, tbl: 'yj_credit_notes', row_id: cn.id, doc_no: cn.cn_no, old: { total: cn.total }, new: { cancelled: 1 }, note: reason }));
  await batch(c.db, stm);
  return { ok: 1 };
}

export const routes = [
  ['GET', 'invoices', listInvoices, { roles: READ }],
  ['GET', 'invoices/unbilled-challans', unbilled, { roles: WRITE }],
  ['POST', 'invoices/preview', preview, { roles: WRITE }],
  ['POST', 'invoices', createInvoice, { roles: WRITE }],
  ['GET', 'invoices/:id', viewInvoice, { roles: READ }],
  ['POST', 'invoices/:id/irn', setIrn, { roles: WRITE }],
  ['POST', 'invoices/:id/eway', setEway, { roles: WRITE }],
  ['POST', 'invoices/:id/cancel', cancelInvoice, { roles: ACCT }],
  ['GET', 'credit-notes', listCn, { roles: READ }],
  ['GET', 'credit-notes/returnable', returnable, { roles: WRITE }],
  ['POST', 'credit-notes/preview', previewCn, { roles: WRITE }],
  ['POST', 'credit-notes', createCn, { roles: WRITE }],
  ['GET', 'credit-notes/:id', viewCn, { roles: READ }],
  ['POST', 'credit-notes/:id/irn', setCnIrn, { roles: WRITE }],
  ['POST', 'credit-notes/:id/cancel', cancelCn, { roles: ACCT }]
];
