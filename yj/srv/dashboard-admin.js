/* YJ server area: dashboard-admin
   Screens: Dashboard, Tax & Rules, Admin Panel.
   API path prefixes owned by this file (under /api/yj/): dashboard, rules, admin
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file. */
import { raced, err, V, all, first, batch, ins, upd, audit, checkLock, need, calc, post, LED, newId, mustGet, bill, move, unmove, stockByStage,
  outstanding, ledgerBalance, jobSummary, millSummary, takeNo, giveBack, setSetting, getSettings, cancelBill, unpost, DEFAULT_SETTINGS, ROLES, canMoney, company } from '../core.js';

/* ---------- helpers ---------- */
const monthStart = t => t.slice(0, 8) + '01';
function periodOf(c) {
  const from = V.date(c.q, 'from') || monthStart(c.today), to = V.date(c.q, 'to') || c.today;
  if (from > to) throw err(400, 'From date is after To date');
  return { from, to };
}
// stock that is still in a stage on a date, per item (same rule as stockByStage: in minus out)
const stageBalances = (db, item_type, stage, asOn) => all(db,
  `SELECT item_id, SUM(CASE WHEN to_stage=? THEN mtr ELSE 0 END) - SUM(CASE WHEN from_stage=? THEN mtr ELSE 0 END) AS bal
   FROM yj_stock_moves WHERE item_type=? AND date<=? AND (to_stage=? OR from_stage=?) GROUP BY item_id HAVING bal > 0`,
  stage, stage, item_type, asOn, stage, stage);
const addDays = (d, n) => calc.addDays(d, n);
const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);

// the screen each dashboard figure belongs to (any one of them is enough)
const FIGURE_OF = { sales: 'sales/invoices', purchase: 'purchase/bills', grey: 'fabric/grey', mill: 'fabric/mill', jobber: 'job/out', finish: 'inventory/finish', receivable: 'finance/outstanding', payable: 'finance/outstanding',
  overdue: 'finance/outstanding', pendingBills: 'purchase/bills', unbilled: 'sales/challans', cash: 'finance/ledger finance/bank', cashflow: 'finance/outstanding' };
/* ---------- DASHBOARD (13 cards, one source per figure: the same queries the screens use) ---------- */
async function dashboard(c) {
  const db = c.db, { from, to } = periodOf(c), t = c.today, money = canMoney(c.u), s = await c.settings(), end30 = addDays(t, 30);
  const [sales, cnSales, purch, lotsIn, stock, tpRows, finRows, millOpen, jobOpen, recAll, payAll, recToday, payToday, pendLots, unb, cashLeds, pdcOut, pdcIn] = await Promise.all([
    first(db, "SELECT COALESCE(SUM(taxable),0) AS s, COUNT(*) AS n FROM yj_invoices WHERE status='posted' AND date BETWEEN ? AND ?", from, to),
    first(db, 'SELECT COALESCE(SUM(taxable),0) AS s FROM yj_credit_notes WHERE cancelled=0 AND date BETWEEN ? AND ?', from, to),
    first(db, "SELECT COALESCE(SUM(taxable),0) AS s FROM yj_purchase_bills WHERE type='grey' AND cancelled=0 AND bill_date BETWEEN ? AND ?", from, to),
    all(db, 'SELECT total_mtr, rate FROM yj_grey_lots WHERE cancelled=0 AND date BETWEEN ? AND ?', from, to),
    stockByStage(db, to),
    stageBalances(db, 'tp', 'grey', to),
    // EON-F15-002: finish stock = the Finish Stock screen's roll set (finish, sample and jobber stages)
    Promise.all(['finish', 'sample', 'jobber'].map(st => stageBalances(db, 'roll', st, to))).then(x => x.flat()),
    first(db, "SELECT COUNT(*) AS n FROM yj_mill_challans WHERE cancelled=0 AND status<>'closed' AND date<=?", to),
    first(db, "SELECT COUNT(*) AS n FROM yj_job_challans WHERE cancelled=0 AND status<>'closed' AND date<=?", to),
    outstanding(db, { side: 'R', asOn: to }),
    outstanding(db, { side: 'P', asOn: to }),
    outstanding(db, { side: 'R', asOn: t }),
    outstanding(db, { side: 'P', asOn: t }),
    all(db, "SELECT total_mtr, rate FROM yj_grey_lots WHERE cancelled=0 AND bill_status='pending'"),
    first(db, "SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS a FROM yj_sale_challans WHERE cancelled=0 AND status='unbilled' AND date<=?", to),
    all(db, "SELECT id FROM yj_ledgers WHERE kind IN ('cash','bank') AND active=1"),
    first(db, "SELECT COALESCE(SUM(amount),0) AS a FROM yj_cheques WHERE direction='issued' AND status='in_hand' AND cheque_date<=?", end30),
    first(db, "SELECT COALESCE(SUM(amount),0) AS a FROM yj_cheques WHERE direction='received' AND status='in_hand' AND cheque_date<=?", end30)
  ]);
  // the reads that depend on the first set, and the alert lists, all together (one trip to the database, not one each)
  const [rolls, cashBank, pendLotRows, mills, closedAll, jobs, pdcDue, unbOld, lim] = await Promise.all([
    finRows.length ? all(db, 'SELECT id, cost_rate FROM yj_rolls WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(finRows.map(r => r.item_id))) : [],
    Promise.all(cashLeds.map(l => ledgerBalance(db, l.id, { upto: to }))),
    all(db, "SELECT g.lot_no, g.date, g.total_mtr, p.name AS weaver FROM yj_grey_lots g LEFT JOIN yj_parties p ON p.id=g.weaver_id WHERE g.cancelled=0 AND g.bill_status='pending' AND g.date<=? ORDER BY g.date LIMIT 10", to),
    millSummary(db, { open: true }),
    millSummary(db, { status: 'closed', from, to }),
    jobSummary(db, { open: true }),
    all(db, "SELECT q.cheque_no, q.cheque_date, q.amount, q.party_id, p.name AS party_name FROM yj_cheques q LEFT JOIN yj_parties p ON p.id=q.party_id WHERE q.direction='received' AND q.status='in_hand' AND q.cheque_date<=? ORDER BY q.cheque_date LIMIT 10", t),
    all(db, "SELECT challan_no, date, amount, customer_id FROM yj_sale_challans WHERE cancelled=0 AND status='unbilled' AND date<=? ORDER BY date LIMIT 10", addDays(t, -s.unbilled_alert_days)),
    all(db, 'SELECT id, name, credit_limit FROM yj_parties WHERE credit_limit > 0 AND active=1')
  ]);
  // finish stock value: balance metres x the roll's cost per metre (paise)
  let finVal = 0;
  { const cr = new Map(rolls.map(r => [r.id, r.cost_rate])); for (const r of finRows) finVal += calc.amt(r.bal, cr.get(r.item_id) || 0); }
  const cashTotal = sum(cashBank, x => x.bal);
  const recDue30 = sum(recToday.filter(r => r.due_date <= end30), r => r.pending);
  const payDue30 = sum(payToday.filter(r => r.due_date <= end30), r => r.pending);
  const recPend = sum(recAll, r => r.pending), payPend = sum(payAll, r => r.pending);
  const overdueRows = recAll.filter(r => r.over_days > 0 && r.pending > 0 && r.doc_type !== 'interest_note');   // a note is never an overdue bill (YJE-01)
  const overdueParties = new Set(overdueRows.map(r => r.party_id)).size;
  const lotsMtr = sum(lotsIn, r => r.total_mtr);
  const pendEst = sum(pendLots, r => calc.amt(r.total_mtr, r.rate));
  const M = (v, extra) => ({ v: money ? v : null, ...extra });
  const f = {
    sales: M(sales.s - cnSales.s, { n: sales.n, s: sales.n + ' invoices' + (cnSales.s ? ' · less credit notes' : '') }),
    purchase: M(purch.s, { s: lotsIn.length + ' lots · ' + calc.fmtMtr(lotsMtr) + ' mtr inwarded' }),
    grey: { v: stock.grey, s: tpRows.length + ' TP' },
    mill: { v: stock.mill, s: millOpen.n + ' challans open' },
    jobber: { v: stock.jobber, s: jobOpen.n + ' job challans open' },
    finish: { v: ['finish', 'sample', 'jobber'].reduce((a, st) => a + (stock[st] || 0), 0), s: finRows.length + ' rolls', val: money ? finVal : null },
    receivable: M(recPend, { s: 'Bill-wise, see Outstanding' }),
    payable: M(payPend, { s: 'Mill, weaver, jobber' }),
    overdue: M(sum(overdueRows, r => r.pending), { s: overdueParties + (overdueParties === 1 ? ' party' : ' parties') }),
    pendingBills: { v: pendLots.length, s: 'est. ' + (money ? 'Rs ' + calc.fmtRs(pendEst) : 'count only'), val: money ? pendEst : null },
    unbilled: { v: unb.n, s: 'Sale challans', val: money ? unb.a : null },
    cash: M(cashTotal, { s: cashLeds.length + ' cash / bank ledgers' }),
    cashflow: M(recDue30 - payDue30 - pdcOut.a, { s: 'Receivable due by ' + calc.dmy(end30) + ' − payable − PDC issued', ...(money ? { recDue30, payDue30, pdcOut: pdcOut.a, pdcIn: pdcIn.a } : {}) })
  };
  // Top overdue parties (bill-wise overdue receivable, grouped)
  const byParty = new Map();
  for (const r of overdueRows) { const p = byParty.get(r.party_id) || { party_id: r.party_id, party: r.party_name, broker: r.broker_name || '', amount: 0, days: 0 }; p.amount += r.pending; p.days = Math.max(p.days, r.over_days); byParty.set(r.party_id, p); }
  const top = [...byParty.values()].sort((a, b) => b.amount - a.amount).slice(0, 10).map(p => ({ ...p, amount: money ? p.amount : null }));
  // Alerts
  const alerts = [];
  for (const r of pendLotRows) alerts.push({ t: 'Bill pending', p: r.lot_no + ' · ' + (r.weaver || ''), a: calc.fmtMtr(r.total_mtr) + ' mtr', d: calc.daysBetween(r.date, t) + ' days', go: 'purchase/bills', sort: calc.daysBetween(r.date, t) });
  for (const m of mills) {
    if (m.expected_date && m.expected_date < t) alerts.push({ t: 'Challan past expected date', p: m.challan_no + ' · ' + (m.mill_name || ''), a: calc.fmtMtr(m.balance_mtr) + ' mtr', d: calc.daysBetween(m.expected_date, t) + ' days over', go: 'fabric/mill', sort: 999 });
    else if (m.balance_mtr > 0) alerts.push({ t: 'Balance at mill', p: m.challan_no + ' · ' + (m.mill_name || '') + (m.status === 'part' ? ' (part)' : ''), a: calc.fmtMtr(m.balance_mtr) + ' mtr', d: m.days + ' days', go: 'fabric/mill', sort: m.days });
  }
  const closed = closedAll.filter(m => m.over);
  for (const m of closed.slice(0, 10)) alerts.push({ t: 'Shortage above allowed', p: m.challan_no + ' · ' + (m.mill_name || '') + ' (closed)', a: calc.fmtMtr(m.short_mtr) + ' mtr · ' + calc.fmtPct(m.short_bp), d: money ? 'DN Rs ' + calc.fmtRs(m.dn_amount) : 'DN raised', go: 'fabric/rfd', sort: 0 });
  for (const j of jobs.filter(j => j.days >= s.jobwork_alert_days)) alerts.push({ t: 'Job work ' + s.jobwork_alert_days + ' days', p: j.challan_no + ' · ' + (j.jobber_name || ''), a: calc.fmtMtr(j.balance_mtr) + ' mtr', d: j.days + ' days', go: 'job/out', sort: j.days });
  const msmeAll = payAll.filter(r => r.msme && r.pending > 0 && r.days >= (r.msme_agreement ? s.msme_days : s.msme_days_no_agreement) - s.msme_alert_before);
  for (const r of msmeAll.slice(0, 15)) alerts.push({ t: 'MSME ' + (r.msme_agreement ? s.msme_days : s.msme_days_no_agreement) + ' days', p: r.doc_no + ' · ' + (r.party_name || ''), a: money ? 'Rs ' + calc.fmtRs(r.pending) : 'pending', d: r.days + ' days', go: 'finance/msme', sort: r.days });
  for (const q of pdcDue) alerts.push({ t: 'PDC to deposit', p: 'Cheque ' + (q.cheque_no || '') + ' · ' + (q.party_name || ''), a: money ? 'Rs ' + calc.fmtRs(q.amount) : 'cheque', d: calc.daysBetween(q.cheque_date, t) + ' days', go: 'finance/cheques', sort: 0 });
  for (const u of unbOld) alerts.push({ t: 'Unbilled challan', p: u.challan_no, a: money ? 'Rs ' + calc.fmtRs(u.amount) : 'challan', d: calc.daysBetween(u.date, t) + ' days', go: 'sales/challans', sort: calc.daysBetween(u.date, t) });
  for (const p of lim) { const used = sum(recAll.filter(r => r.party_id === p.id), r => r.pending); if (used > p.credit_limit) alerts.push({ t: 'Credit limit crossed', p: p.name, a: money ? 'Rs ' + calc.fmtRs(used) : 'over limit', d: money ? 'limit Rs ' + calc.fmtRs(p.credit_limit) : 'limit crossed', go: 'finance/outstanding', sort: 0 }); }
  if (s.lock_date) alerts.push({ t: 'Period lock', p: 'Entries locked up to ' + calc.dmy(s.lock_date), a: '', d: '', go: 'settings/admin', sort: 0 });
  let shown = alerts, tops = top;
  if (c.u.perm) { // screen ticks: each figure, the overdue list and each alert only with View on the screen it comes from
    const see = k => String(k).split(' ').some(x => (c.u.perm.s[x] || '').includes('v'));
    Object.keys(f).forEach(k => { if (!see(FIGURE_OF[k])) delete f[k]; });
    shown = alerts.filter(a => see(a.go)); if (!see('finance/outstanding')) tops = [];
  }
  return { period: { from, to, today: t }, money, f, top: tops, alerts: shown.slice(0, 80), cashflowWindow: { from: t, to: end30 } };
}

/* ---------- TAX & RULES (owner changes; every change in the edit log; a new rate applies from its date, old bills keep theirs) ---------- */
const RULE_KEYS = {
  eway_limit: ['int', 0, 1e10, 'E-way bill limit (paise)'], einvoice_on: ['bool', 'E-invoice switched on (1 = yes)'],
  default_interest_bp: ['int', 0, 5000, 'Default interest % per month (bp)'], default_credit_days: ['int', 0, 999, 'Default dhara (days)'],
  default_allowed_shortage_bp: ['int', 0, 5000, 'Default allowed shortage (bp)'], check_diff_bp: ['int', 0, 10000, 'Checking difference ask-reason (bp)'],
  msme_days: ['int', 1, 365, 'MSME days (agreement)'], msme_days_no_agreement: ['int', 1, 365, 'MSME days (no agreement)'], msme_alert_before: ['int', 0, 60, 'MSME alert days before'],
  jobwork_limit_days: ['int', 1, 3650, 'Job-work limit (days)'], jobwork_alert_days: ['int', 1, 3650, 'Job-work alert from (days)'],
  credit_limit_mode: ['one', ['warn', 'block'], 'Credit limit or dhara crossed: warn or block'], interest_gst_bp: ['int', 0, 2800, 'GST on interest (bp)'], itc_reversal_days: ['int', 1, 365, 'ITC reversal days'],
  sample_alert_days: ['int', 0, 365, 'Sample alert (days)'], unbilled_alert_days: ['int', 0, 365, 'Unbilled challan alert (days)'],
  tds_no_pan_bp: ['int', 0, 10000, 'TDS rate when the party has no PAN (bp)'], tds_no_pan_194q_bp: ['int', 0, 10000, 'TDS rate with no PAN on purchase of goods 194Q (bp)'],
  tds_brokerage_section: ['str', 10, 'TDS section for brokerage'], tds_job_section: ['str', 10, 'TDS section for job work'], tds_purchase_section: ['str', 10, 'TDS section for purchase']
};
const TDS_SECTION_KEYS = ['tds_brokerage_section', 'tds_job_section', 'tds_purchase_section'];
// the value of one key as the settings object stores it, or throws 400
function checkSetting(k, raw) {
  const d = RULE_KEYS[k];
  if (d[0] === 'bool') return raw === true || raw === 1 || raw === '1' ? 1 : 0;
  if (d[0] === 'one') { if (!d[1].includes(String(raw))) throw err(400, d[2] + ': choose ' + d[1].join(' or ')); return String(raw); }
  if (d[0] === 'str') { const v = String(raw == null ? '' : raw).trim().toUpperCase(); if (!/^[0-9A-Z]{1,10}$/.test(v)) throw err(400, 'Section must be letters and digits (e.g. 194C)'); return v; }
  if (raw === '' || (typeof raw === 'string' && !raw.trim())) throw err(400, d[3] + ' is needed'); // a blank box is not 0
  const v = Number(raw); if (!Number.isSafeInteger(v) || v < d[1] || v > d[2]) throw err(400, d[3] + ' is out of range (' + d[1] + ' to ' + d[2] + ')'); return v;
}
async function rulesGet(c) {
  const [s, tds, hsn, quals, co, setRows] = await Promise.all([
    c.settings(),
    all(c.db, "SELECT * FROM yj_tax_rules WHERE kind='tds' ORDER BY code, from_date DESC"),
    all(c.db, 'SELECT hsn, description, gst_bp, from_date FROM yj_hsn ORDER BY hsn'),
    all(c.db, 'SELECT id, name, hsn, gst_bp, active FROM yj_qualities ORDER BY name'),
    company(c.db),
    all(c.db, 'SELECT k, updated_by, updated_at FROM yj_settings')
  ]);
  const by = Object.fromEntries(setRows.map(r => [r.k, r]));
  const settings = Object.keys(RULE_KEYS).map(k => ({ k, v: s[k], label: RULE_KEYS[k][RULE_KEYS[k].length - 1], kind: RULE_KEYS[k][0], by_name: by[k] ? by[k].updated_by : null, at: by[k] ? by[k].updated_at : null }));
  return { rules_write: c.u.role === 'owner', settings, defaults: Object.fromEntries(Object.keys(RULE_KEYS).map(k => [k, DEFAULT_SETTINGS[k]])), tds: tds, hsn, qualities: quals, lock_date: s.lock_date, company: co && co.state_code };
}
async function rulesSetSettings(c) {
  need(c, 'owner');
  const b = c.body, s = await c.settings(), set = [], oldv = {}, newv = {};
  for (const k of Object.keys(b)) {
    if (!RULE_KEYS[k]) throw err(400, 'Unknown setting ' + k);
    if (b[k] === null || b[k] === undefined) throw err(400, (RULE_KEYS[k][RULE_KEYS[k].length - 1] || k) + ' is needed');
    const v = checkSetting(k, b[k]);
    if (JSON.stringify(s[k]) !== JSON.stringify(v)) { set.push(setSetting(c, k, v)); oldv[k] = s[k]; newv[k] = v; }
  }
  // the alert days must fit inside their limits (checked with the values the settings will have after this save)
  const eff = k => (k in newv ? newv[k] : s[k]);
  if (eff('jobwork_alert_days') > eff('jobwork_limit_days')) throw err(400, 'Job-work alert from day cannot be after the job-work limit (' + eff('jobwork_limit_days') + ' days)');
  if (eff('msme_alert_before') >= Math.min(eff('msme_days'), eff('msme_days_no_agreement'))) throw err(400, 'MSME alert days before must be less than both MSME day counts');
  if (!set.length) return { ok: true, changed: 0 };
  await batch(c.db, [set, audit(c, { action: 'setting', screen: 'Tax & Rules', tbl: 'yj_settings', row_id: Object.keys(newv).join(','), old: oldv, new: newv, note: 'Tax & Rules changed' })]);
  return { ok: true, changed: set.length };
}
async function rulesAddTds(c) {
  need(c, 'owner');
  const b = c.body, code = V.str(b, 'code', { req: true, max: 10, label: 'Section' }).toUpperCase();
  if (!/^[0-9A-Z]{1,10}$/.test(code)) throw err(400, 'Section must be letters and digits (e.g. 194C)');
  const row = { id: newId('tr'), kind: 'tds', code, name: V.str(b, 'name', { max: 120 }) || null,
    rate_ind_bp: V.int(b, 'rate_ind_bp', { req: true, max: 10000, label: 'Rate for individual / HUF' }), rate_other_bp: V.int(b, 'rate_other_bp', { req: true, max: 10000, label: 'Rate for others' }),
    threshold_single: V.int(b, 'threshold_single', { max: 1e12, label: 'Single bill threshold' }), threshold_year: V.int(b, 'threshold_year', { max: 1e12, label: 'Yearly threshold' }),
    from_date: V.date(b, 'from_date', { req: true, label: 'Applies from' }), active: 1 };
  // one rate per section per start date (two rates from the same day would be ambiguous)
  if (await first(c.db, "SELECT id FROM yj_tax_rules WHERE kind='tds' AND code=? AND from_date=?", code, row.from_date)) throw err(409, 'A ' + code + ' rate already starts on ' + calc.dmy(row.from_date) + '. Use another date.');
  const stmt = ins(c, 'yj_tax_rules', row);
  await checkLock(c, row.from_date);
  await batch(c.db, [stmt, audit(c, { action: 'add', screen: 'Tax & Rules', tbl: 'yj_tax_rules', row_id: row.id, doc_no: code, new: row, note: 'New TDS rate from ' + row.from_date })]);
  return { id: row.id };
}
async function rulesSetTds(c) {
  need(c, 'owner');
  const r = await mustGet(c.db, 'yj_tax_rules', c.p.id, 'Tax rule');
  const set = {}; if (c.body.name !== undefined) set.name = V.str(c.body, 'name', { max: 120 }) || null; if (c.body.active !== undefined) set.active = V.bool(c.body, 'active');
  if (!Object.keys(set).length) throw err(400, 'Nothing to change');
  await batch(c.db, [upd(c, 'yj_tax_rules', r.id, set), audit(c, { action: 'edit', screen: 'Tax & Rules', tbl: 'yj_tax_rules', row_id: r.id, doc_no: r.code, old: { name: r.name, active: r.active }, new: set, note: 'Rate rows keep their values: change a rate by adding a new row' })]);
  return { ok: true };
}

/* ---------- ADMIN PANEL ---------- */
// the fixed permissions built into the screens (shown, not edited here). Enforced by need() / roles on each route.
const ROLE_MATRIX = [
  ['Dashboard', 'View; all figures', 'View; all figures', 'View; no money figures', 'View; sales figures', 'View'],
  ['Sales (orders, challans, invoices, returns)', 'View, Add, Edit, Cancel', 'View, Add, Edit, Cancel', 'No access to money', 'View, Add, Edit', 'View'],
  ['Purchase, Fabric Process, Job Work, Inventory', 'View, Add, Edit, Cancel', 'View, Add, Edit, Cancel', 'View, Add, Edit (no rates or amounts)', 'View', 'View'],
  ['Finance (receipts, payments, vouchers, bank, ledger, PDC, assets)', 'View, Add, Edit, Cancel', 'View, Add, Edit, Cancel', 'Hidden', 'Hidden', 'View'],
  ['Tax (GST, TDS, MSME), Reports', 'View, Add, Edit', 'View, Add, Edit', 'Hidden', 'Hidden', 'View'],
  ['Settings: masters, party, company', 'View, Add, Edit', 'View, Add, Edit', 'Hidden', 'Hidden', 'View'],
  ['Tax & Rules; period lock; year closing; restore backup', 'Yes', 'View only', 'Hidden', 'Hidden', 'Hidden'],
  ['Admin Panel: users, edit log, opening balances', 'Yes', 'Users view; opening balances; edit log', 'Hidden', 'Hidden', 'Hidden'],
  ['Period unlock, year closing, interest waiver, stock adjustment', 'Owner only', 'Not allowed', 'Not allowed', 'Not allowed', 'Not allowed']
];
async function adminUsers(c) { return { rows: await all(c.db, 'SELECT op, name, role, active, last_seen, updated_at FROM yj_users ORDER BY name, op'), roles: ROLES, me: c.u.op }; }
async function adminUserSave(c) {
  need(c, 'owner');
  const b = c.body, op = V.str(b, 'op', { req: true, max: 60, label: 'EON user id' });
  if (!/^[A-Za-z0-9_.@-]{1,60}$/.test(op)) throw err(400, 'EON user id is not valid');
  const name = V.str(b, 'name', { req: true, max: 80, label: 'Name' }), role = V.one(b, 'role', ROLES, { req: true, label: 'Role' }), active = V.bool(b, 'active');
  const old = await first(c.db, 'SELECT * FROM yj_users WHERE op=?', op);
  if (op === c.u.op && !active) throw err(400, 'You cannot switch off your own access');
  if (op === c.u.op && c.u.role === 'owner' && role !== 'owner') throw err(400, 'You cannot take the owner role off your own access');
  const row = { op, name, role, active };
  const stmt = old ? c.db.prepare('UPDATE yj_users SET name=?, role=?, active=?, updated_by=?, updated_at=? WHERE op=?').bind(name, role, active, c.u.id, c.now, op) : ins(c, 'yj_users', { ...row, last_seen: null });
  await batch(c.db, [stmt, audit(c, { action: old ? 'edit' : 'add', screen: 'Admin Panel', tbl: 'yj_users', row_id: op, doc_no: name, old: old ? { name: old.name, role: old.role, active: old.active } : null, new: { name, role, active }, note: 'User role' })]);
  return { ok: true };
}
async function lockGet(c) { const s = await c.settings(); return { lock_date: s.lock_date || '', books_start: s.books_start, today: c.today, write: c.u.role === 'owner' }; }
async function lockSet(c) {
  need(c, 'owner');
  const s = await c.settings(), date = V.date(c.body, 'date', { def: '' });
  if (date && date > c.today) throw err(400, 'Lock date cannot be in the future');
  if (date && date < s.books_start) throw err(400, 'Lock date cannot be before the books start (' + calc.dmy(s.books_start) + ')');
  // a closed year stays closed: the lock cannot go back before its end (or be taken off) while it is closed
  const lastClosed = await first(c.db, 'SELECT fy FROM yj_year_close ORDER BY fy DESC LIMIT 1');
  if (lastClosed) { const end = fyEnd(lastClosed.fy).end; if (date < end) throw err(409, 'Year ' + lastClosed.fy + ' is closed: the period lock cannot go back before ' + calc.dmy(end)); }
  if (date === (s.lock_date || '')) return { ok: true, lock_date: date };
  await batch(c.db, [setSetting(c, 'lock_date', date), audit(c, { action: 'lock', screen: 'Admin Panel', tbl: 'yj_settings', row_id: 'lock_date', old: { lock_date: s.lock_date || '' }, new: { lock_date: date }, note: date ? 'Period locked up to ' + date : 'Period unlocked' })]);
  return { ok: true, lock_date: date };
}
const fyEnd = fy => { const y = 2000 + +fy.slice(0, 2); return { start: y + '-04-01', end: (y + 1) + '-03-31' }; };
async function yearsGet(c) {
  const s = await c.settings(), closed = await all(c.db, 'SELECT * FROM yj_year_close ORDER BY fy'), cl = new Map(closed.map(r => [r.fy, r]));
  const out = [], first0 = 2000 + +calc.fyOf(s.books_start).slice(0, 2), cur = calc.fyOf(c.today), curY = 2000 + +cur.slice(0, 2);   // the year the books start in (may begin in Jan-Mar)
  for (let y = first0; y <= curY; y++) {
    const fy = String(y % 100).padStart(2, '0') + String((y + 1) % 100).padStart(2, '0'), r = fyEnd(fy);
    const pl = await all(c.db, `SELECT g.nature AS nature, COALESCE(SUM(gl.dr),0) AS dr, COALESCE(SUM(gl.cr),0) AS cr FROM yj_gl gl JOIN yj_ledgers l ON l.id=gl.ledger_id JOIN yj_ledger_groups g ON g.id=l.group_id WHERE gl.date BETWEEN ? AND ? AND g.nature IN ('income','expense') AND gl.src_type<>'year_close' GROUP BY g.nature`, r.start, r.end);
    const inc = pl.find(x => x.nature === 'income'), exp = pl.find(x => x.nature === 'expense');
    const income = inc ? inc.cr - inc.dr : 0, expense = exp ? exp.dr - exp.cr : 0;
    out.push({ fy, label: calc.dmy(r.start) + ' to ' + calc.dmy(r.end), start: r.start, end: r.end, closed: cl.has(fy) ? 1 : 0, closed_at: cl.has(fy) ? cl.get(fy).closed_at : null, closed_by: cl.has(fy) ? cl.get(fy).closed_by : null, note: cl.has(fy) ? cl.get(fy).note : null, income, expense, profit: income - expense, current: fy === cur ? 1 : 0, ended: r.end < c.today ? 1 : 0 });
  }
  return { rows: out, lock_date: s.lock_date || '', write: c.u.role === 'owner' };
}
async function yearClose(c) {
  need(c, 'owner');
  const fy = V.str(c.body, 'fy', { req: true, max: 4, label: 'Year' });
  if (!/^\d{4}$/.test(fy)) throw err(400, 'Year must look like 2627');
  const r = fyEnd(fy), s = await c.settings();
  if (r.end >= c.today) throw err(400, 'The year ' + calc.dmy(r.start) + ' to ' + calc.dmy(r.end) + ' has not ended yet');
  if (await first(c.db, 'SELECT fy FROM yj_year_close WHERE fy=?', fy)) throw err(409, 'This year is already closed');
  const prev = String((2000 + +fy.slice(0, 2) - 1) % 100).padStart(2, '0') + fy.slice(0, 2);
  if (r.start > fyEnd(calc.fyOf(s.books_start)).start && !(await first(c.db, 'SELECT fy FROM yj_year_close WHERE fy=?', prev))) throw err(409, 'Close the earlier year first');
  const note = V.str(c.body, 'note', { max: 200 });
  const lock = r.end > (s.lock_date || '') ? r.end : s.lock_date || '';
  // (the year-close table has no audit columns: its row is written as it is)
  const stmts = [c.db.prepare('INSERT INTO yj_year_close (fy, closed_at, closed_by, note) VALUES (?,?,?,?)').bind(fy, c.now, c.u.name || c.u.id, note || null)];
  /* YM5: the closing entry. Every income and expense ledger is brought to zero as on the last day of the year and the difference
     (profit: credit, loss: debit) goes to Capital. One balanced entry, src year_close / the year; the primary key of yj_year_close
     in the same batch makes it once per year. Balances up to the year end are taken, so an earlier year that was closed before
     this rule existed (no entry then) is carried along. Reports of the year leave this entry out (it is not income or expense). */
  const nom = await all(c.db, `SELECT gl.ledger_id AS id, COALESCE(SUM(gl.dr),0) - COALESCE(SUM(gl.cr),0) AS b FROM yj_gl gl JOIN yj_ledgers l ON l.id=gl.ledger_id JOIN yj_ledger_groups g ON g.id=l.group_id
    WHERE g.nature IN ('income','expense') AND gl.date<=? GROUP BY gl.ledger_id HAVING b<>0`, r.end);
  const net = nom.reduce((t, x) => t + x.b, 0), profit = -net;   // net debit of the nominal ledgers = loss
  if (nom.length) stmts.push(post(c, { date: r.end, vtype: 'Closing', vno: 'YC-' + fy, src_type: 'year_close', src_id: fy, narration: 'Year closing ' + fy + ': profit or loss moved to Capital',
    lines: [...nom.map(x => ({ ledger: x.id, dr: x.b < 0 ? -x.b : 0, cr: x.b > 0 ? x.b : 0 })), { ledger: LED.CAPITAL, dr: net > 0 ? net : 0, cr: net < 0 ? -net : 0 }] }));
  if (lock !== (s.lock_date || '')) stmts.push(setSetting(c, 'lock_date', lock));
  stmts.push(audit(c, { action: 'lock', screen: 'Admin Panel', tbl: 'yj_year_close', row_id: fy, doc_no: fy, old: { lock_date: s.lock_date || '' }, new: { lock_date: lock }, note: 'Year closed ' + calc.dmy(r.start) + ' to ' + calc.dmy(r.end) + '. ' + (profit >= 0 ? 'Profit' : 'Loss') + ' Rs ' + calc.fmtRs(Math.abs(profit)) + ' moved to Capital' + (note ? '. ' + note : '') }));
  try { await batch(c.db, stmts); } catch (e) { if (raced(e)) throw err(409, 'This year is already closed'); throw e; }
  return { ok: true, fy, lock_date: lock, profit, closing_lines: nom.length };
}
async function auditList(c) {
  const from = V.date(c.q, 'from'), to = V.date(c.q, 'to'), q = V.str(c.q, 'q', { max: 80 }), screen = V.str(c.q, 'screen', { max: 60 }), action = V.str(c.q, 'action', { max: 20 });
  const w = [], a = [];
  if (from) { w.push('at >= ?'); a.push(Date.parse(from + 'T00:00:00+05:30')); }
  if (to) { w.push('at < ?'); a.push(Date.parse(calc.addDays(to, 1) + 'T00:00:00+05:30')); }
  if (screen) { w.push('screen = ?'); a.push(screen); }
  if (action) { w.push('action = ?'); a.push(action); }
  if (q) { w.push("(doc_no LIKE ? ESCAPE '\\' OR by_name LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\' OR row_id LIKE ? ESCAPE '\\')"); const like = '%' + q.replace(/[\\%_]/g, x => '\\' + x) + '%'; a.push(like, like, like, like); }
  const rows = await all(c.db, `SELECT id, at, by_name, action, screen, tbl, row_id, doc_no, old_json, new_json, note FROM yj_audit ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY at DESC LIMIT 500`, ...a);
  const screens = await all(c.db, 'SELECT DISTINCT screen FROM yj_audit WHERE screen IS NOT NULL ORDER BY screen');
  return { rows, screens: screens.map(x => x.screen) };
}
// Opening balances: one batch per import (kind = ledgers | bills | grey | finish). Reversal = DELETE admin/opening/:batch (owner).
async function openingList(c) {
  const rows = await all(c.db, "SELECT row_id AS batch, at, by_name, doc_no, new_json, note FROM yj_audit WHERE screen='Opening balances' AND action='add' ORDER BY at DESC LIMIT 200");
  const rev = new Set((await all(c.db, "SELECT row_id FROM yj_audit WHERE screen='Opening balances' AND action='delete'")).map(r => r.row_id));
  return { rows: rows.filter(r => !rev.has(r.batch)).map(r => ({ ...r, ...JSON.parse(r.new_json || '{}') })), write: ['owner', 'accountant'].includes(c.u.role) };
}
const batchId = () => newId('ob');
async function openingImport(c) {
  need(c, 'owner', 'accountant');
  const kind = c.p.kind, s = await c.settings(), b = c.body, id = batchId(), date = V.date(b, 'date', { def: s.books_start });
  if (date > c.today) throw err(400, 'Opening date cannot be in the future');
  await checkLock(c, date);
  const rows = V.arr(b, 'rows', { req: true, max: 1500, label: 'Rows' });
  let stmts = [], count = 0, amount = 0;
  if (kind === 'ledgers') {
    const ids = new Set((await all(c.db, 'SELECT id FROM yj_ledgers WHERE active=1')).map(r => r.id));
    for (const [i, r] of rows.entries()) {
      const lid = V.id(r, 'ledger_id', { req: true, label: 'Ledger (row ' + (i + 1) + ')' });
      if (!ids.has(lid) || lid === LED.CAPITAL || lid === LED.DEBTORS || lid === LED.CREDITORS) throw err(400, 'Row ' + (i + 1) + ': use a plain ledger (not parties, not Capital)');
      const dr = V.int(r, 'dr', { max: 1e12, label: 'Debit' }), cr = V.int(r, 'cr', { max: 1e12, label: 'Credit' });
      if (dr && cr) throw err(400, 'Row ' + (i + 1) + ': enter debit or credit, not both');
      if (!dr && !cr) continue;
      stmts.push(post(c, { date, vtype: 'Opening', vno: 'OPENING', src_type: 'opening', src_id: id, narration: 'Opening balance', lines: dr ? [{ ledger: lid, dr }, { ledger: LED.CAPITAL, cr: dr }] : [{ ledger: lid, cr }, { ledger: LED.CAPITAL, dr: cr }] }));
      count++; amount += dr || cr;
    }
  } else if (kind === 'bills') {
    const seen = new Set();
    for (const [i, r] of rows.entries()) {
      const side = V.one(r, 'side', ['R', 'P'], { req: true, label: 'Side (row ' + (i + 1) + ')' }), party_id = V.id(r, 'party_id', { req: true, label: 'Party (row ' + (i + 1) + ')' });
      const p = await first(c.db, 'SELECT id, name, credit_days, active FROM yj_parties WHERE id=?', party_id); if (!p) throw err(400, 'Row ' + (i + 1) + ': party not found');
      if (!p.active) throw err(400, 'Row ' + (i + 1) + ': ' + p.name + ' is switched off in Party Master');
      const doc_no = V.str(r, 'doc_no', { req: true, max: 40, label: 'Bill no (row ' + (i + 1) + ')' }), doc_date = V.date(r, 'doc_date', { req: true, label: 'Bill date' });
      if (doc_date > date) throw err(400, 'Row ' + (i + 1) + ': bill date is after the opening date');
      await checkLock(c, doc_date);   // each bill posts on its own date: that date must be open too
      const amountP = V.int(r, 'amount', { req: true, min: 1, max: 1e12, label: 'Amount' }), credit_days = V.int(r, 'credit_days', { max: 999, def: p.credit_days | 0, label: 'Credit days' });
      // interest is charged on what the party owes us only (same rule as the party opening bills)
      const interest_bp = side === 'R' ? V.int(r, 'interest_bp', { max: 5000, label: 'Interest % per month' }) : 0;
      const key = party_id + '|' + doc_no.toLowerCase(); if (seen.has(key)) throw err(400, 'Row ' + (i + 1) + ': same bill no twice for this party'); seen.add(key);
      if (await first(c.db, 'SELECT id FROM yj_bills WHERE party_id=? AND lower(doc_no)=lower(?) AND cancelled=0', party_id, doc_no)) throw err(409, 'Row ' + (i + 1) + ': bill ' + doc_no + ' already exists for ' + p.name);
      const bl = bill(c, { side, party_id, doc_type: 'opening', doc_id: id, doc_no, doc_date, credit_days, amount: amountP, interest_bp });
      stmts.push(bl.stmt);
      stmts.push(side === 'R'
        ? post(c, { date: doc_date, vtype: 'Opening', vno: doc_no, src_type: 'opening', src_id: id, narration: 'Opening bill', lines: [{ ledger: LED.DEBTORS, party: party_id, dr: amountP }, { ledger: LED.CAPITAL, cr: amountP }] })
        : post(c, { date: doc_date, vtype: 'Opening', vno: doc_no, src_type: 'opening', src_id: id, narration: 'Opening bill', lines: [{ ledger: LED.CAPITAL, dr: amountP }, { ledger: LED.CREDITORS, party: party_id, cr: amountP }] }));
      count++; amount += amountP;
    }
  } else if (kind === 'grey') {
    const quals = new Set((await all(c.db, 'SELECT id FROM yj_qualities WHERE active=1')).map(r => r.id)), weav = new Map((await all(c.db, 'SELECT id, name, active FROM yj_parties WHERE is_weaver=1')).map(r => [r.id, r]));
    const lots = rows.map((r, i) => {
      const weaver_id = V.id(r, 'weaver_id', { req: true, label: 'Weaver (row ' + (i + 1) + ')' }), quality_id = V.id(r, 'quality_id', { req: true, label: 'Quality (row ' + (i + 1) + ')' });
      const wv = weav.get(weaver_id); if (!wv) throw err(400, 'Row ' + (i + 1) + ': weaver not found'); if (!wv.active) throw err(400, 'Row ' + (i + 1) + ': ' + wv.name + ' is switched off in Party Master'); if (!quals.has(quality_id)) throw err(400, 'Row ' + (i + 1) + ': quality not found');
      const rate = V.int(r, 'rate', { req: true, min: 0, max: 1e9, label: 'Rate (paise per metre)' }), tps = V.arr(r, 'tps', { req: true, max: 500, label: 'TP metres' });
      const tpm = tps.map((m, j) => { const v = Number(m); if (!Number.isSafeInteger(v) || v <= 0) throw err(400, 'Row ' + (i + 1) + ', TP ' + (j + 1) + ': metres must be more than zero'); return v; });
      return { weaver_id, quality_id, rate, tpm };
    });
    if (!lots.length) throw err(400, 'Add at least one lot');
    const t = await takeNo(c.db, 'grey_lot', date, lots.length);
    try {
      lots.forEach((L, i) => {
        const lid = newId('lot'), lot_no = t.nos[i], total = L.tpm.reduce((x, y) => x + y, 0);
        stmts.push(ins(c, 'yj_grey_lots', { id: lid, lot_no, date, weaver_id: L.weaver_id, challan_no: 'OPEN-' + id.slice(-8) + '-' + (i + 1), quality_id: L.quality_id, rate: L.rate, godown_id: 'GD_MAIN', hsn: '5208', gst_bp: 500, purchase_type: 'opening', bill_status: 'received', tp_count: L.tpm.length, total_mtr: total, remarks: id, cancelled: 0 }));
        L.tpm.forEach((m, j) => { const tid = newId('tp'); stmts.push(ins(c, 'yj_grey_tps', { id: tid, lot_id: lid, tp_no: String(j + 1), mtr: m, stage: 'grey' })); stmts.push(move(c, { date, item_type: 'tp', item_id: tid, from: null, to: 'grey', mtr: m, quality_id: L.quality_id, party_id: L.weaver_id, ref_type: 'grey_lot', ref_id: lid, doc_type: 'opening', doc_id: id, doc_no: lot_no })); });
        count++; amount += calc.amt(total, L.rate);
      });
      await batch(c.db, [stmts, audit(c, { action: 'add', screen: 'Opening balances', tbl: 'yj_grey_lots', row_id: id, doc_no: t.nos.join(','), new: { kind, date, count, amount }, note: 'Opening grey stock' })]);
    } catch (e) { await giveBack(c.db, t); throw e; }
    return { batch: id, count, amount, nos: t.nos };
  } else if (kind === 'finish') {
    const main = await first(c.db, 'SELECT name, active FROM yj_godowns WHERE id = ?', 'GD_MAIN');
    if (!main || !main.active) throw err(409, (main ? main.name : 'Main Godown') + ' is switched off. Switch it on before importing opening finish stock.');
    const quals = new Set((await all(c.db, 'SELECT id FROM yj_qualities WHERE active=1')).map(r => r.id)), cols = new Set((await all(c.db, 'SELECT id FROM yj_colours WHERE active=1')).map(r => r.id)), dess = new Set((await all(c.db, 'SELECT id FROM yj_designs WHERE active=1')).map(r => r.id));
    const items = rows.map((r, i) => {
      const quality_id = V.id(r, 'quality_id', { req: true, label: 'Quality (row ' + (i + 1) + ')' }), colour_id = V.id(r, 'colour_id', { label: 'Colour' }), design_id = V.id(r, 'design_id', { label: 'Design' });
      if (!quals.has(quality_id)) throw err(400, 'Row ' + (i + 1) + ': quality not found'); if (colour_id && !cols.has(colour_id)) throw err(400, 'Row ' + (i + 1) + ': colour not found'); if (design_id && !dess.has(design_id)) throw err(400, 'Row ' + (i + 1) + ': design not found');
      return { quality_id, colour_id, design_id, mtr: V.int(r, 'mtr', { req: true, min: 1, max: 1e9, label: 'Metres' }), cost_rate: V.int(r, 'cost_rate', { req: true, min: 0, max: 1e9, label: 'Cost per metre (paise)' }), grade: V.one(r, 'grade', ['fresh', 'second'], { def: 'fresh' }) };
    });
    if (!items.length) throw err(400, 'Add at least one roll');
    const t = await takeNo(c.db, 'roll', date, items.length);
    try {
      items.forEach((I, i) => {
        const rid = newId('rl'), roll_no = t.nos[i];
        stmts.push(ins(c, 'yj_rolls', { id: rid, roll_no, barcode: roll_no, src_type: 'opening', quality_id: I.quality_id, colour_id: I.colour_id || null, design_id: I.design_id || null, grade: I.grade, received_mtr: I.mtr, mtr: I.mtr, cost_rate: I.cost_rate, godown_id: 'GD_MAIN', status: 'free', finish_date: date, rfd_lot_no: id }));
        stmts.push(move(c, { date, item_type: 'roll', item_id: rid, from: null, to: 'finish', mtr: I.mtr, quality_id: I.quality_id, doc_type: 'opening', doc_id: id, doc_no: roll_no }));
        count++; amount += calc.amt(I.mtr, I.cost_rate);
      });
      await batch(c.db, [stmts, audit(c, { action: 'add', screen: 'Opening balances', tbl: 'yj_rolls', row_id: id, doc_no: t.nos.join(',').slice(0, 200), new: { kind, date, count, amount }, note: 'Opening finish stock' })]);
    } catch (e) { await giveBack(c.db, t); throw e; }
    return { batch: id, count, amount };
  } else throw err(404, 'Unknown opening kind');
  if (!stmts.length) throw err(400, 'Nothing to import');
  await batch(c.db, [stmts, audit(c, { action: 'add', screen: 'Opening balances', tbl: kind === 'bills' ? 'yj_bills' : 'yj_gl', row_id: id, doc_no: kind, new: { kind, date, count, amount }, note: 'Opening ' + kind })]);
  return { batch: id, count, amount };
}
async function openingReverse(c) {
  need(c, 'owner');
  const id = c.p.batch, a = await first(c.db, "SELECT * FROM yj_audit WHERE screen='Opening balances' AND action='add' AND row_id=?", id);
  if (!a) throw err(404, 'Opening import not found');
  if (await first(c.db, "SELECT id FROM yj_audit WHERE screen='Opening balances' AND action='delete' AND row_id=?", id)) throw err(409, 'Already reversed');
  const nj = JSON.parse(a.new_json || '{}');
  await checkLock(c, nj.date || c.today);
  // the stock of this import must still be where the import put it: a roll that went on sample, was booked or sold, or a grey lot that went to a mill, cannot be taken back
  const gone = await first(c.db, "SELECT COUNT(*) AS n FROM yj_rolls WHERE rfd_lot_no = ? AND src_type = 'opening' AND status NOT IN ('free', 'gone')", id);
  if (gone && gone.n) throw err(409, gone.n + ' roll(s) of this opening stock have already gone on sample, been booked or sold. Reverse those first.');
  const moved = await first(c.db, "SELECT COUNT(*) AS n FROM yj_grey_tps WHERE stage <> 'grey' AND stage <> 'adjust' AND lot_id IN (SELECT id FROM yj_grey_lots WHERE remarks = ?)", id);
  if (moved && moved.n) throw err(409, moved.n + ' TP(s) of this opening grey stock have already moved on (mill, job or sale). Reverse those first.');
  const paid = await first(c.db, 'SELECT COUNT(*) AS n FROM yj_allocs WHERE bill_id IN (SELECT id FROM yj_bills WHERE doc_id = ? AND doc_type = \'opening\')', id);
  if (paid && paid.n) throw err(409, 'An opening bill of this import is already adjusted against a receipt or payment. Remove that first.');
  const stmts = [unpost(c, 'opening', id), cancelBill(c, 'opening', id), unmove(c, 'opening', id),
    c.db.prepare("UPDATE yj_grey_lots SET cancelled=1, updated_by=?, updated_at=? WHERE remarks=? AND cancelled=0").bind(c.u.id, c.now, id),
    c.db.prepare("UPDATE yj_grey_tps SET stage='adjust', updated_by=?, updated_at=? WHERE lot_id IN (SELECT id FROM yj_grey_lots WHERE remarks=?)").bind(c.u.id, c.now, id),
    c.db.prepare("UPDATE yj_rolls SET status='gone', updated_by=?, updated_at=? WHERE rfd_lot_no=? AND src_type='opening' AND status<>'gone'").bind(c.u.id, c.now, id),
    audit(c, { action: 'delete', screen: 'Opening balances', tbl: 'yj_audit', row_id: id, doc_no: nj.kind, old: nj, note: 'Opening import reversed' })];
  await batch(c.db, stmts);
  return { ok: true };
}
// Backup: every YJ table, owner only. Files: metadata only (the scans stay in the database).
async function backupTables(c) {
  need(c, 'owner');
  const names = (await all(c.db, "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'yj\\_%' ESCAPE '\\' ORDER BY name")).map(r => r.name);
  return { tables: names };
}
async function backupTable(c) {
  need(c, 'owner');
  const name = c.p.table;
  const names = (await all(c.db, "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'yj\\_%' ESCAPE '\\'")).map(r => r.name);
  if (!names.includes(name)) throw err(404, 'Unknown table');
  const sql = name === 'yj_files' ? 'SELECT id, name, mime, size, ref_type, ref_id, created_at FROM yj_files' : `SELECT * FROM ${name}`;
  // YJR-03: a table can be bigger than one page: rows come in pages of 200000 (in insertion order); `more` = ask again with ?offset=
  const PAGE = 200000, offset = V.int(c.q, 'offset', { max: 1e12 });
  const rows = await all(c.db, sql + ' ORDER BY rowid LIMIT ? OFFSET ?', PAGE + 1, offset);
  return { table: name, rows: rows.slice(0, PAGE), more: rows.length > PAGE ? 1 : 0 };
}

/* ---------- routes ---------- */
export const routes = [
  ['GET', 'dashboard', dashboard],
  ['GET', 'rules', rulesGet, { roles: ['owner', 'accountant'] }],
  ['PUT', 'rules/settings', rulesSetSettings],
  ['POST', 'rules/tds', rulesAddTds],
  ['PUT', 'rules/tds/:id', rulesSetTds],
  ['GET', 'admin/users', adminUsers, { roles: ['owner', 'accountant'] }],
  ['POST', 'admin/users', adminUserSave],
  ['GET', 'admin/roles', async () => ({ rows: ROLE_MATRIX, roles: ROLES }), { roles: ['owner', 'accountant'] }],
  ['GET', 'admin/lock', lockGet, { roles: ['owner', 'accountant'] }],
  ['POST', 'admin/lock', lockSet],
  ['GET', 'admin/years', yearsGet, { roles: ['owner', 'accountant'] }],
  ['POST', 'admin/years/close', yearClose],
  ['GET', 'admin/audit', auditList, { roles: ['owner', 'accountant'] }],
  ['GET', 'admin/opening', openingList, { roles: ['owner', 'accountant'] }],
  ['POST', 'admin/opening/:kind', openingImport, { roles: ['owner', 'accountant'] }],
  ['DELETE', 'admin/opening/:batch', openingReverse],
  ['GET', 'admin/backup', backupTables],
  ['GET', 'admin/backup/:table', backupTable]
];
