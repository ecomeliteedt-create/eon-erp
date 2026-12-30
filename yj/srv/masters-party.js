/* YJ server area: masters-party
   Screens: Company Profile, Party Master.
   API path prefixes owned by this file (under /api/yj/): company, parties, party-rates
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   Opening balances of a party are bill-wise. One opening bill = one yj_bills row (doc_type 'opening', doc_id = its own id)
   plus one balanced ledger entry (src_type 'opening', src_id = the bill id, vtype 'Opening'):
     party owes us (side R):  Dr Sundry Debtors + party   Cr Suspense (opening balance difference)
     we owe the party (side P): Dr Suspense               Cr Sundry Creditors + party */
import { err, V, all, first, batch, ins, upd, stmt, audit, checkLock, need, canMoney, calc, newId, mustGet, post, unpost, bill, cancelBill, LED, ROLE_COL, rolesOf, setSetting, peekNo } from '../core.js';

const ROLES = Object.keys(ROLE_COL);
const WRITE = ['owner', 'accountant'];
const up = s => String(s || '').toUpperCase().replace(/\s+/g, '');
const MONEY_KEYS = ['credit_limit', 'balance', 'brokerage_bp', 'interest_bp', 'bank_name', 'bank_ac', 'bank_ifsc', 'opening'];

/* ================= company profile ================= */
const CO_SET = ['einvoice_user', 'eway_user'];   // portal user names only; passwords are never stored

async function companyGet(c) {
  const [company, banks, terms, s, next_invoice_no] = await Promise.all([
    first(c.db, "SELECT * FROM yj_company WHERE id='YJ'"),
    all(c.db, 'SELECT id, bank_name, ac_no, ifsc, branch, on_invoice, active FROM yj_banks ORDER BY on_invoice DESC, bank_name'),
    all(c.db, 'SELECT id, doc_type, body FROM yj_terms ORDER BY doc_type'),
    c.settings(), peekNo(c.db, 'invoice', c.today).catch(() => '')]);
  return { company, banks: canMoney(c.u) ? banks : [], terms, next_invoice_no, settings: { einvoice_user: s.einvoice_user || '', eway_user: s.eway_user || '', einvoice_on: s.einvoice_on ? 1 : 0 } };
}

function cleanCompany(b) {
  const r = {
    name: V.str(b, 'name', { req: true, max: 120, label: 'Company name' }), code: V.str(b, 'code', { max: 8, label: 'Company code' }).toUpperCase() || 'YJ',
    address: V.str(b, 'address', { max: 300, label: 'Address' }), city: V.str(b, 'city', { max: 60, label: 'City' }), pin: V.str(b, 'pin', { max: 6, label: 'PIN' }),
    state_code: V.str(b, 'state_code', { max: 2, label: 'State' }), gstin: up(V.str(b, 'gstin', { max: 20, label: 'GSTIN' })), pan: up(V.str(b, 'pan', { max: 12, label: 'PAN' })),
    tan: up(V.str(b, 'tan', { max: 12, label: 'TAN' })), phone: V.str(b, 'phone', { max: 40, label: 'Phone' }), email: V.str(b, 'email', { max: 120, label: 'Email' }),
    udyam_no: up(V.str(b, 'udyam_no', { max: 24, label: 'Udyam no' })), logo_file: V.id(b, 'logo_file', { label: 'Logo' }),
    invoice_terms: V.str(b, 'invoice_terms', { max: 2000, label: 'Terms' }), jurisdiction: V.str(b, 'jurisdiction', { max: 80, label: 'Jurisdiction' })
  };
  if (r.gstin) {
    if (!calc.validGstin(r.gstin)) throw err(400, 'GSTIN is not in the right format (15 characters, like 24AAAAA0000A1Z5)');
    r.state_code = calc.stateOfGstin(r.gstin);
    if (!calc.STATES[r.state_code]) throw err(400, 'GSTIN starts with an unknown state code');
    if (!r.pan) r.pan = calc.panOfGstin(r.gstin);
  }
  if (r.pan && !calc.validPan(r.pan)) throw err(400, 'PAN is not in the right format (10 characters, like AAAAA0000A)');
  if (r.gstin && r.pan !== calc.panOfGstin(r.gstin)) throw err(400, 'PAN does not match the GSTIN (characters 3 to 12 of the GSTIN are the PAN)');
  if (r.tan && !/^[A-Z]{4}\d{5}[A-Z]$/.test(r.tan)) throw err(400, 'TAN is not in the right format (10 characters, like SRTA00000A)');
  if (!r.state_code) r.state_code = '24';
  if (!calc.STATES[r.state_code]) throw err(400, 'State is not valid');
  r.state = calc.STATES[r.state_code];
  if (r.pin && !/^\d{6}$/.test(r.pin)) throw err(400, 'PIN must be 6 digits');
  if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) throw err(400, 'Email is not valid');
  if (r.udyam_no && !/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(r.udyam_no)) throw err(400, 'Udyam no must look like UDYAM-GJ-00-0000000');
  return r;
}
async function companyPut(c) {
  need(c, ...WRITE);
  const b = c.body, r = cleanCompany(b), old = await first(c.db, "SELECT * FROM yj_company WHERE id='YJ'");
  if (!old) throw err(404, 'Company not found');
  if (r.logo_file && !(await first(c.db, 'SELECT id FROM yj_files WHERE id=?', r.logo_file))) throw err(400, 'Logo file not found. Upload it again.');
  const st = [upd(c, 'yj_company', 'YJ', r)], set = {};
  for (const k of CO_SET) if (b[k] !== undefined) { set[k] = V.str(b, k, { max: 80, label: 'Portal user name' }); st.push(setSetting(c, k, set[k])); }
  const changed = {}; for (const k of Object.keys(r)) if ((old[k] || '') !== (r[k] || '')) changed[k] = r[k];
  st.push(audit(c, { action: 'edit', screen: 'Company Profile', tbl: 'yj_company', row_id: 'YJ', doc_no: r.name, old: Object.fromEntries(Object.keys(changed).map(k => [k, old[k]])), new: { ...changed, ...set } }));
  await batch(c.db, st);
  return { company: await first(c.db, "SELECT * FROM yj_company WHERE id='YJ'") };
}

/* ================= parties ================= */
const shape = (c, p) => { const o = { ...p, roles: rolesOf(p) }; if (!canMoney(c.u)) for (const k of MONEY_KEYS) delete o[k]; return o; };
const likeArg = q => '%' + String(q).replace(/[\\%_]/g, x => '\\' + x) + '%';

async function partyList(c) {
  // the parties, their balances and their opening bills are asked for together (one trip; was three, one after the other)
  const [rows, balRows, opRows] = await Promise.all([
    all(c.db, `SELECT p.*, b.name AS broker_name, t.name AS transporter_name FROM yj_parties p LEFT JOIN yj_parties b ON b.id=p.broker_id LEFT JOIN yj_parties t ON t.id=p.transporter_id ORDER BY p.name COLLATE NOCASE`),
    all(c.db, 'SELECT party_id, COALESCE(SUM(dr),0) - COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE party_id IS NOT NULL GROUP BY party_id'),
    all(c.db, "SELECT party_id, SUM(CASE WHEN side='R' THEN amount ELSE -amount END) AS a FROM yj_bills WHERE doc_type='opening' AND cancelled=0 GROUP BY party_id")]);
  const bal = new Map(balRows.map(x => [x.party_id, x.b])), op = new Map(opRows.map(x => [x.party_id, x.a]));
  const out = rows.map(p => shape(c, { ...p, balance: bal.get(p.id) || 0, opening: op.get(p.id) || 0 }));
  const act = rows.filter(p => p.active);
  const kpi = { total: act.length, inactive: rows.length - act.length, customers: act.filter(p => p.is_customer).length, weavers: act.filter(p => p.is_weaver).length, mills: act.filter(p => p.is_mill).length,
    jobbers: act.filter(p => p.is_jobber).length, brokers: act.filter(p => p.is_broker).length, transports: act.filter(p => p.is_transport).length, suppliers: act.filter(p => p.is_supplier).length, msme: act.filter(p => p.msme).length,
    gstin_missing: act.filter(p => !p.gstin && !(p.is_broker && !p.is_customer && !p.is_weaver && !p.is_mill && !p.is_jobber) && !(p.is_transport && rolesOf(p).length === 1)).length };
  return { rows: out, kpi };
}

/* party search used by pickers: GET parties/search?q=&role=customer,broker&limit=20&all=1&id=
   Matches name, GSTIN, phone and city. Names that start with the text come first. Inactive parties only with all=1. */
async function partySearch(c) {
  const q = V.str(c.q, 'q', { max: 80 }), limit = Math.min(100, Math.max(1, Number(c.q.limit) || 20)), w = [], a = [];
  const roles = V.str(c.q, 'role', { max: 80 }).split(',').map(s => s.trim()).filter(Boolean);
  for (const r of roles) if (!ROLE_COL[r]) throw err(400, 'Role must be one of: ' + ROLES.join(', '));
  if (c.q.id) { w.push('p.id=?'); a.push(V.id(c.q, 'id')); }
  else {
    if (roles.length) w.push('(' + roles.map(r => 'p.' + ROLE_COL[r] + '=1').join(' OR ') + ')');
    if (!V.bool(c.q, 'all')) w.push('p.active=1');
    if (q) { w.push("(p.name LIKE ? ESCAPE '\\' OR p.gstin LIKE ? ESCAPE '\\' OR p.phone LIKE ? ESCAPE '\\' OR p.city LIKE ? ESCAPE '\\')"); const l = likeArg(q); a.push(l, l, l, l); }
  }
  const pre = String(q).replace(/[\\%_]/g, x => '\\' + x) + '%';
  const rows = await all(c.db, `SELECT p.id, p.name, p.is_customer, p.is_weaver, p.is_mill, p.is_jobber, p.is_broker, p.is_transport, p.is_supplier, p.gstin, p.pan, p.city, p.state_code, p.state, p.phone,
      p.credit_days, p.interest_on, p.interest_bp, p.credit_limit, p.broker_id, p.brokerage_bp, p.msme, p.tds_section, p.tds_kind, p.allowed_shortage_bp, p.transporter_id, p.active
    FROM yj_parties p ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY CASE WHEN p.name LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, p.name COLLATE NOCASE LIMIT ?`, ...a, pre, limit);
  return { rows: rows.map(p => shape(c, p)) };
}

const openingsOf = db => id => all(db, `SELECT b.id, b.doc_id, b.side, b.doc_no AS bill_no, b.doc_date AS date, b.due_date, b.credit_days, b.amount, COALESCE((SELECT SUM(a.amount) FROM yj_allocs a WHERE a.bill_id=b.id),0) AS paid
  FROM yj_bills b WHERE b.party_id=? AND b.doc_type='opening' AND b.cancelled=0 ORDER BY b.doc_date, b.doc_no`, id);
const ratesOf = (db, id) => all(db, 'SELECT r.id, r.party_id, r.process_id, r.rate, r.basis, p.name AS process_name, p.for_type, p.rate AS default_rate FROM yj_party_rates r LEFT JOIN yj_processes p ON p.id=r.process_id WHERE r.party_id=? ORDER BY p.name', id);

/* is the party used anywhere? (then it can only be deactivated, never deleted) */
const USES = [['yj_gl', 'party_id'], ['yj_bills', 'party_id'], ['yj_bills', 'broker_id'], ['yj_grey_lots', 'weaver_id'], ['yj_grey_lots', 'broker_id'], ['yj_grey_lots', 'transport_id'], ['yj_purchase_bills', 'party_id'],
  ['yj_debit_notes', 'party_id'], ['yj_mill_challans', 'mill_id'], ['yj_job_challans', 'jobber_id'], ['yj_samples', 'customer_id'], ['yj_samples', 'broker_id'], ['yj_sales_orders', 'customer_id'], ['yj_sales_orders', 'broker_id'],
  ['yj_sale_challans', 'customer_id'], ['yj_sale_challans', 'broker_id'], ['yj_sale_challans', 'transport_id'], ['yj_invoices', 'customer_id'], ['yj_invoices', 'broker_id'], ['yj_invoices', 'transport_id'], ['yj_credit_notes', 'customer_id'],
  ['yj_vouchers', 'party_id'], ['yj_vouchers', 'broker_id'], ['yj_cheques', 'party_id'], ['yj_interest_notes', 'party_id'], ['yj_followups', 'party_id'], ['yj_rm_moves', 'party_id'], ['yj_stock_moves', 'party_id'],
  ['yj_tds_entries', 'party_id'], ['yj_parties', 'broker_id'], ['yj_parties', 'transporter_id'],
  ['yj_ledger_letters', 'party_id'], ['yj_voucher_lines', 'party_id'], ['yj_bank_rules', 'party_id'], ['yj_bank_lines', 'party_id'],
  ['yj_tds_26as', 'party_id'], ['yj_rolls', 'booked_party_id']];   // HUNT-YJM-01: 26AS tax rows and rolls booked for a customer also count as use
async function usedIn(db, id) {
  const r = await first(db, 'SELECT ' + USES.map(([t, k], i) => `EXISTS(SELECT 1 FROM ${t} WHERE ${k}=?${i + 1}) AS u${i}`).join(', '), ...USES.map(() => id)).catch(() => null);
  if (!r) { // a table is missing in an old database: check one by one
    for (const [t, k] of USES) { try { if (await first(db, `SELECT 1 AS x FROM ${t} WHERE ${k}=? LIMIT 1`, id)) return true; } catch (e) {} } return false;
  }
  return Object.values(r).some(Boolean);
}

async function partyGet(c) {
  const p = await mustGet(c.db, 'yj_parties', c.p.id, 'Party'), money = canMoney(c.u);
  const [rates, openings, bal, used, br, tr] = await Promise.all([ratesOf(c.db, p.id), money ? openingsOf(c.db)(p.id) : [], first(c.db, 'SELECT COALESCE(SUM(dr),0) - COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE party_id=?', p.id), usedIn(c.db, p.id),
    p.broker_id ? first(c.db, 'SELECT name FROM yj_parties WHERE id=?', p.broker_id) : null, p.transporter_id ? first(c.db, 'SELECT name FROM yj_parties WHERE id=?', p.transporter_id) : null]);
  return { party: shape(c, { ...p, balance: bal.b, broker_name: br ? br.name : '', transporter_name: tr ? tr.name : '' }), rates: money ? rates : rates.map(r => ({ ...r, rate: undefined, default_rate: undefined })), openings, used };
}

/* cleanParty(c, b, old, ctx): the checked row for yj_parties, or throws 400 / 409.
   ctx: { list: every party { id, name, gstin, is_broker, is_transport }, sections: Set of TDS codes, settings } */
function cleanParty(c, b, old, ctx) {
  const id = old ? old.id : null;
  const r = { name: V.str(b, 'name', { req: true, max: 120, label: 'Party name' }).replace(/\s+/g, ' ') };
  let roles = Array.isArray(b.roles) ? b.roles.map(String) : ROLES.filter(k => V.bool(b, ROLE_COL[k]));
  roles = [...new Set(roles)];
  for (const k of roles) if (!ROLE_COL[k]) throw err(400, 'Role must be one of: ' + ROLES.join(', '));
  if (!roles.length) throw err(400, 'Choose at least one role (Customer, Weaver, Mill, Jobber, Broker, Transport or Supplier)');
  for (const k of ROLES) r[ROLE_COL[k]] = roles.includes(k) ? 1 : 0;
  // a party that is the default broker / transport of another party keeps that role until the other parties change
  if (old && old.is_broker && !r.is_broker) { const dep = ctx.list.find(p => p.id !== id && p.broker_id === id); if (dep) throw err(409, 'The Broker role cannot be taken off: ' + dep.name + ' has ' + old.name + ' as default broker. Change its default broker first'); }
  if (old && old.is_transport && !r.is_transport) { const dep = ctx.list.find(p => p.id !== id && p.transporter_id === id); if (dep) throw err(409, 'The Transport role cannot be taken off: ' + dep.name + ' has ' + old.name + ' as default transport. Change its default transport first'); }
  r.gstin = up(V.str(b, 'gstin', { max: 20, label: 'GSTIN' })); r.pan = up(V.str(b, 'pan', { max: 12, label: 'PAN' }));
  r.state_code = V.str(b, 'state_code', { max: 2, label: 'State' });
  if (r.gstin) {
    if (!calc.validGstin(r.gstin)) throw err(400, 'GSTIN is not in the right format (15 characters, like 24AAAAA0000A1Z5)');
    const sc = calc.stateOfGstin(r.gstin);
    if (!calc.STATES[sc]) throw err(400, 'GSTIN starts with an unknown state code (' + sc + ')');
    if (r.state_code && r.state_code !== sc && b.state_from_gstin === false) throw err(400, 'State does not match the GSTIN (GSTIN says ' + calc.STATES[sc] + ')');
    r.state_code = sc;                                     // the first two digits of the GSTIN decide the state
    if (!r.pan) r.pan = calc.panOfGstin(r.gstin);
    else if (r.pan !== calc.panOfGstin(r.gstin)) throw err(400, 'PAN does not match the GSTIN (characters 3 to 12 of the GSTIN are the PAN)');
    const dup = ctx.list.find(p => p.id !== id && up(p.gstin) === r.gstin);
    if (dup) throw err(409, 'This GSTIN is already on party "' + dup.name + '"');
  }
  if (r.pan && !calc.validPan(r.pan)) throw err(400, 'PAN is not in the right format (10 characters, like AAAAA0000A)');
  if (!r.state_code) r.state_code = (ctx.company && ctx.company.state_code) || '24';
  if (!calc.STATES[r.state_code]) throw err(400, 'State code is not valid');
  r.state = calc.STATES[r.state_code];
  const same = ctx.list.find(p => p.id !== id && p.name.trim().toLowerCase() === r.name.toLowerCase() && (!r.gstin || !p.gstin));
  if (same) throw err(409, 'A party named "' + same.name + '" is already there');
  r.address = V.str(b, 'address', { max: 300, label: 'Address' }); r.city = V.str(b, 'city', { max: 60, label: 'City' }); r.pin = V.str(b, 'pin', { max: 6, label: 'PIN' });
  if (r.pin && !/^\d{6}$/.test(r.pin)) throw err(400, 'PIN must be 6 digits');
  r.phone = V.str(b, 'phone', { max: 40, label: 'Phone' });
  if (r.phone) { const d = r.phone.replace(/\D/g, ''); if (d.length < 10 || d.length > 13) throw err(400, 'Phone must have 10 to 13 digits'); }
  r.email = V.str(b, 'email', { max: 120, label: 'Email' });
  if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) throw err(400, 'Email is not valid');
  r.contact = V.str(b, 'contact', { max: 80, label: 'Contact person' });
  // credit
  r.credit_days = V.int(b, 'credit_days', { max: 365, def: old ? old.credit_days : (roles.includes('customer') ? ctx.settings.default_credit_days | 0 : 0), label: 'Dhara days' });
  r.interest_on = V.bool(b, 'interest_on');
  r.interest_bp = V.int(b, 'interest_bp', { max: 1000, label: 'Interest % per month' });
  if (r.interest_on && !r.interest_bp) r.interest_bp = ctx.settings.default_interest_bp | 0;
  if (r.interest_on && !r.interest_bp) throw err(400, 'Interest % per month is needed when interest is on');
  r.credit_limit = V.int(b, 'credit_limit', { max: 1e13, label: 'Credit limit' });
  r.broker_id = V.id(b, 'broker_id', { label: 'Default broker' });
  if (r.broker_id) { const br = ctx.list.find(p => p.id === r.broker_id); if (!br || !br.is_broker) throw err(400, 'Default broker must be a party with the Broker role'); if (!br.active && r.broker_id !== (old && old.broker_id)) throw err(400, 'Default broker ' + br.name + ' is switched off. Choose an active broker'); if (r.broker_id === id) throw err(400, 'A party cannot be its own broker'); }
  r.brokerage_bp = V.int(b, 'brokerage_bp', { max: 2000, label: 'Brokerage %' });
  // tax
  r.msme = V.bool(b, 'msme'); r.udyam_no = up(V.str(b, 'udyam_no', { max: 24, label: 'Udyam no' }));
  if (r.udyam_no && !/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(r.udyam_no)) throw err(400, 'Udyam no must look like UDYAM-GJ-00-0000000');
  if (r.udyam_no) r.msme = 1;
  r.msme_agreement = b.msme_agreement === undefined || b.msme_agreement === null || b.msme_agreement === '' ? (old ? old.msme_agreement : 1) : V.bool(b, 'msme_agreement');
  r.tds_section = V.str(b, 'tds_section', { max: 10, label: 'TDS section' }).toUpperCase();
  if (r.tds_section && !ctx.sections.has(r.tds_section)) throw err(400, 'TDS section ' + r.tds_section + ' is not in Tax & Rules');
  r.tds_kind = b.tds_kind ? V.one(b, 'tds_kind', ['individual', 'other'], { label: 'TDS type' }) : calc.tdsKindOfPan(r.pan);
  // mill / jobber
  r.allowed_shortage_bp = b.allowed_shortage_bp === undefined || b.allowed_shortage_bp === null || b.allowed_shortage_bp === '' ? null : V.int(b, 'allowed_shortage_bp', { max: 5000, label: 'Allowed shortage %' });
  // bank
  r.bank_name = V.str(b, 'bank_name', { max: 80, label: 'Bank name' }); r.bank_ac = V.str(b, 'bank_ac', { max: 30, label: 'Bank A/c no' }).replace(/\s+/g, '');
  if (r.bank_ac && !/^[0-9A-Za-z-]{5,30}$/.test(r.bank_ac)) throw err(400, 'Bank A/c no is not valid');
  r.bank_ifsc = up(V.str(b, 'bank_ifsc', { max: 11, label: 'IFSC' }));
  if (r.bank_ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(r.bank_ifsc)) throw err(400, 'IFSC is not in the right format (11 characters, like SAMP0000000)');
  r.transporter_id = V.id(b, 'transporter_id', { label: 'Default transport' });
  if (r.transporter_id) { const t = ctx.list.find(p => p.id === r.transporter_id); if (!t || !t.is_transport) throw err(400, 'Default transport must be a party with the Transport role'); if (!t.active && r.transporter_id !== (old && old.transporter_id)) throw err(400, 'Default transport ' + t.name + ' is switched off. Choose an active transport'); if (r.transporter_id === id) throw err(400, 'A party cannot be its own transport'); }
  r.notes = V.str(b, 'notes', { max: 500, label: 'Notes' });
  r.active = b.active === undefined || b.active === null || b.active === '' ? (old ? old.active : 1) : V.bool(b, 'active');
  for (const k of ['gstin', 'pan', 'udyam_no', 'tds_section']) if (!r[k]) r[k] = null;   // empty GSTIN must be NULL (unique index)
  return r;
}
async function saveCtx(c) {
  const [list, rules, company, settings] = await Promise.all([all(c.db, 'SELECT id, name, gstin, is_broker, is_transport, active, broker_id, transporter_id FROM yj_parties'), all(c.db, "SELECT code FROM yj_tax_rules WHERE kind='tds'"), first(c.db, "SELECT state_code FROM yj_company WHERE id='YJ'"), c.settings()]);
  return { list, sections: new Set(rules.map(r => String(r.code).toUpperCase())), company, settings };
}

/* process rates of a mill / jobber: the whole set is replaced */
async function rateStmts(c, partyId, list, row) {
  if (!Array.isArray(list)) throw err(400, 'Process rates must be a list');
  if (list.length && !(row.is_mill || row.is_jobber)) throw err(400, 'Process rates are only for a Mill or a Jobber');
  const procs = new Map((await all(c.db, 'SELECT id, name, active FROM yj_processes')).map(p => [p.id, p])), seen = new Set(), rows = [];
  const had = new Set((await all(c.db, 'SELECT process_id FROM yj_party_rates WHERE party_id=?', partyId)).map(x => x.process_id));
  for (const x of list) {
    const process_id = V.id(x, 'process_id', { req: true, label: 'Process' });
    if (!procs.has(process_id)) throw err(400, 'Process not found');
    if (!procs.get(process_id).active && !had.has(process_id)) throw err(400, 'Process ' + procs.get(process_id).name + ' is switched off. Choose an active process');
    if (seen.has(process_id)) throw err(400, 'Process ' + procs.get(process_id).name + ' is twice in the rates');
    seen.add(process_id);
    const rate = V.int(x, 'rate', { req: true, max: 100000000, label: 'Rate of ' + procs.get(process_id).name });
    if (rate <= 0) throw err(400, 'Rate of ' + procs.get(process_id).name + ' must be more than zero');
    rows.push({ id: newId('rt'), party_id: partyId, process_id, rate, basis: V.one(x, 'basis', ['grey', 'finish'], { def: 'grey', label: 'Rate basis' }) });
  }
  return [stmt(c.db, 'DELETE FROM yj_party_rates WHERE party_id=?', partyId), ...rows.map(r => ins(c, 'yj_party_rates', r))];
}

/* bill-wise opening balance: the list sent is the full list. New rows are added, changed rows are re-posted, missing rows are cancelled. */
function openingEntry(c, p, o, src) {
  const contra = (src && src.contra) || LED.SUSPENSE;
  const lines = o.side === 'R' ? [{ ledger: LED.DEBTORS, party: p.id, dr: o.amount }, { ledger: contra, cr: o.amount }] : [{ ledger: contra, dr: o.amount }, { ledger: LED.CREDITORS, party: p.id, cr: o.amount }];
  return post(c, { date: o.date, vtype: 'Opening', vno: o.bill_no, src_type: 'opening', src_id: (src && src.id) || o.id, narration: 'Opening balance: bill ' + o.bill_no, lines });
}
/* YM15: where the ledger entry of an existing opening bill is. A bill made here has its own entry (src_id = the bill id, against
   Suspense). A bill imported in the Admin Panel shares the src_id of its import batch (yj_bills.doc_id) with the other bills of the
   batch, against Capital: its entry is the one with this party and this bill number. An edit re-posts in the same place, against the
   same account, so the import can still be reversed as a whole and nothing is left behind or counted twice. */
async function openingSrc(c, p, old) {
  const own = !old.doc_id || old.doc_id === old.id, id = own ? old.id : old.doc_id;
  const lines = own ? await all(c.db, "SELECT entry_id, ledger_id, party_id FROM yj_gl WHERE src_type='opening' AND src_id=?", id)
    : await all(c.db, "SELECT entry_id, ledger_id, party_id FROM yj_gl WHERE src_type='opening' AND src_id=? AND entry_id IN (SELECT entry_id FROM yj_gl WHERE src_type='opening' AND src_id=? AND party_id=? AND vno=?)", id, id, p.id, old.bill_no);
  const entries = [...new Set(lines.map(l => l.entry_id))], other = lines.find(l => !l.party_id);
  return { id, contra: other ? other.ledger_id : LED.SUSPENSE,
    unpost: own ? unpost(c, 'opening', id) : entries.map(e => c.db.prepare("DELETE FROM yj_gl WHERE src_type='opening' AND src_id=? AND entry_id=?").bind(id, e)),
    cancel: c.db.prepare("UPDATE yj_bills SET cancelled=1, updated_by=?, updated_at=? WHERE id=? AND doc_type='opening'").bind(c.u.id, c.now, old.id) };
}
async function openingStmts(c, p, list, isNew) {
  if (!Array.isArray(list)) throw err(400, 'Opening balance must be a list of bills');
  if (list.length > 300) throw err(400, 'Too many opening bills (max 300 for one party)');
  const have = isNew ? [] : await openingsOf(c.db)(p.id), byId = new Map(have.map(x => [x.id, x])), keep = new Set(), st = [], seen = new Set(), locks = new Set();
  let added = 0, changed = 0, removed = 0;
  for (const x of list) {
    const o = { bill_no: V.str(x, 'bill_no', { req: true, max: 40, label: 'Opening bill no' }), date: V.date(x, 'date', { req: true, label: 'Opening bill date' }), amount: V.int(x, 'amount', { req: true, max: 1e13, label: 'Opening amount' }),
      side: V.one(x, 'side', ['R', 'P'], { def: p.is_customer ? 'R' : 'P', label: 'Opening Dr / Cr' }) };
    if (o.amount <= 0) throw err(400, 'Opening amount of bill ' + o.bill_no + ' must be more than zero');
    if (o.date > c.today) throw err(400, 'Opening bill ' + o.bill_no + ': date cannot be after today');
    o.due_date = V.date(x, 'due_date', { label: 'Due date' }) || calc.dueDate(o.date, p.credit_days | 0);
    if (o.due_date < o.date) throw err(400, 'Opening bill ' + o.bill_no + ': due date is before the bill date');
    o.credit_days = calc.daysBetween(o.date, o.due_date);
    const key = o.side + '|' + o.bill_no.toLowerCase(); if (seen.has(key)) throw err(400, 'Opening bill ' + o.bill_no + ' is twice in the list'); seen.add(key);
    const interest_bp = o.side === 'R' && p.interest_on ? p.interest_bp | 0 : 0;
    const old = x.id ? byId.get(String(x.id)) : null;
    if (x.id && !old) throw err(409, 'Opening bill ' + o.bill_no + ' was changed by someone else. Open the party again.');
    if (!old) {
      if (!p.active) throw err(400, 'Party ' + p.name + ' is switched off. Switch it on before adding an opening bill');
      o.id = newId('ob'); locks.add(o.date); added++;
      st.push(bill(c, { id: o.id, side: o.side, party_id: p.id, doc_type: 'opening', doc_id: o.id, doc_no: o.bill_no, doc_date: o.date, credit_days: o.credit_days, due_date: o.due_date, amount: o.amount, interest_bp, broker_id: o.side === 'R' ? p.broker_id : null }).stmt, openingEntry(c, p, o));
      continue;
    }
    keep.add(old.id); o.id = old.id;
    if (old.bill_no === o.bill_no && old.date === o.date && old.amount === o.amount && old.side === o.side && old.due_date === o.due_date) continue;
    if (old.paid > 0 && old.side !== o.side) throw err(409, 'Opening bill ' + old.bill_no + ' is already adjusted (Rs ' + calc.fmtRs(old.paid) + '). Dr / Cr cannot be changed.');
    if (old.paid > o.amount) throw err(409, 'Opening bill ' + old.bill_no + ': Rs ' + calc.fmtRs(old.paid) + ' is already adjusted. The amount cannot be less than that.');
    locks.add(o.date); locks.add(old.date); changed++;
    const src = await openingSrc(c, p, old);
    st.push(upd(c, 'yj_bills', old.id, { side: o.side, doc_no: o.bill_no, doc_date: o.date, credit_days: o.credit_days, due_date: o.due_date, amount: o.amount, interest_bp }, "doc_type='opening' AND cancelled=0"), src.unpost, openingEntry(c, p, o, src));
  }
  for (const old of have) if (!keep.has(old.id)) {
    if (old.paid > 0) throw err(409, 'Opening bill ' + old.bill_no + ' is already adjusted (Rs ' + calc.fmtRs(old.paid) + '). Remove that receipt / payment first.');
    locks.add(old.date); removed++;
    const src = await openingSrc(c, p, old);
    st.push(src.cancel, src.unpost);
  }
  for (const d of locks) await checkLock(c, d);
  return { st, added, changed, removed };
}

async function partySave(c) {
  need(c, ...WRITE);
  const b = c.body, old = c.p.id ? await mustGet(c.db, 'yj_parties', c.p.id, 'Party') : null, ctx = await saveCtx(c);
  const r = cleanParty(c, b, old, ctx), id = old ? old.id : newId('pt'), st = [], row = { ...r, id };
  if (old && b.updated_at != null && Number(b.updated_at) !== old.updated_at) throw err(409, 'This party was changed by someone else. Open it again.');
  st.push(old ? upd(c, 'yj_parties', id, r) : ins(c, 'yj_parties', row));
  // process rates are only kept for a Mill or a Jobber: when that role goes, the rates go too, and the edit log keeps them
  const priorRates = old ? await ratesOf(c.db, id) : [], dropsRates = !!old && priorRates.length > 0 && !(row.is_mill || row.is_jobber);
  if (b.rates !== undefined) st.push(await rateStmts(c, id, b.rates || [], row));
  else if (old && !(row.is_mill || row.is_jobber)) st.push(stmt(c.db, 'DELETE FROM yj_party_rates WHERE party_id=?', id));
  let op = null;
  if (b.openings !== undefined) { op = await openingStmts(c, row, b.openings || [], !old); st.push(op.st); }
  const diff = {}, was = {}; if (old) for (const k of Object.keys(r)) if ((old[k] == null ? '' : old[k]) !== (r[k] == null ? '' : r[k])) { diff[k] = r[k]; was[k] = old[k]; }
  if (dropsRates) was.process_rates = priorRates.map(x => ({ process_name: x.process_name, rate: x.rate, basis: x.basis }));
  st.push(audit(c, { action: old ? 'edit' : 'add', screen: 'Party Master', tbl: 'yj_parties', row_id: id, doc_no: r.name, old: old ? was : null, new: old ? diff : r,
    note: op && (op.added || op.changed || op.removed) ? `Opening bills: ${op.added} added, ${op.changed} changed, ${op.removed} removed` : null }));
  try { await batch(c.db, st); }
  catch (e) { if (/UNIQUE/i.test(String(e && e.message))) throw err(409, 'This GSTIN is already on another party'); throw e; }
  return { id, party: shape(c, await first(c.db, 'SELECT * FROM yj_parties WHERE id=?', id)) };
}

async function partyActive(c) {
  need(c, ...WRITE);
  const p = await mustGet(c.db, 'yj_parties', c.p.id, 'Party'), active = V.bool(c.body, 'active');
  if (p.active === active) return { id: p.id, active };
  await batch(c.db, [upd(c, 'yj_parties', p.id, { active }), audit(c, { action: 'edit', screen: 'Party Master', tbl: 'yj_parties', row_id: p.id, doc_no: p.name, old: { active: p.active }, new: { active }, note: active ? 'Activated' : 'Deactivated' })]);
  return { id: p.id, active };
}
async function partyDelete(c) {
  need(c, ...WRITE);
  const p = await mustGet(c.db, 'yj_parties', c.p.id, 'Party');
  if (await usedIn(c.db, p.id)) throw err(409, 'Entries are there in the name of ' + p.name + '. It cannot be deleted, only deactivated.');
  await batch(c.db, [stmt(c.db, 'DELETE FROM yj_party_rates WHERE party_id=?', p.id), stmt(c.db, 'DELETE FROM yj_parties WHERE id=?', p.id),
    audit(c, { action: 'delete', screen: 'Party Master', tbl: 'yj_parties', row_id: p.id, doc_no: p.name, old: p })]);
  return { ok: true };
}

/* ================= process rates ================= */
async function ratesGet(c) {
  const w = [], a = [], pid = V.id(c.q, 'party_id'), prid = V.id(c.q, 'process_id');
  if (pid) { w.push('r.party_id=?'); a.push(pid); } if (prid) { w.push('r.process_id=?'); a.push(prid); }
  const rows = await all(c.db, `SELECT r.id, r.party_id, r.process_id, r.rate, r.basis, p.name AS process_name, p.for_type, p.rate AS default_rate, pa.name AS party_name
    FROM yj_party_rates r LEFT JOIN yj_processes p ON p.id=r.process_id LEFT JOIN yj_parties pa ON pa.id=r.party_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY pa.name, p.name`, ...a);
  return { rows: canMoney(c.u) ? rows : rows.map(r => ({ ...r, rate: undefined, default_rate: undefined })) };
}
async function ratesPut(c) {
  need(c, ...WRITE);
  const p = await mustGet(c.db, 'yj_parties', c.p.party_id, 'Party'), list = V.arr(c.body, 'rates', { max: 100, label: 'Process rates' });
  const before = await ratesOf(c.db, p.id);
  await batch(c.db, [await rateStmts(c, p.id, list, p), audit(c, { action: 'edit', screen: 'Party Master', tbl: 'yj_party_rates', row_id: p.id, doc_no: p.name, old: before.map(r => ({ process_id: r.process_id, rate: r.rate, basis: r.basis })), new: list, note: 'Process rates' })]);
  return { rows: await ratesOf(c.db, p.id) };
}

/* ================= Excel: export rows and import ================= */
const yn = v => v ? 'Y' : 'N';
const ROLE_WORD = { customer: 'Customer', weaver: 'Weaver', mill: 'Mill', jobber: 'Jobber', broker: 'Broker', transport: 'Transport', supplier: 'Supplier' };
export const IMPORT_HEAD = ['Name', 'Roles', 'GSTIN', 'PAN', 'Address', 'City', 'PIN', 'State Code', 'Phone', 'Email', 'Contact Person', 'Dhara Days', 'Interest', 'Interest % per Month', 'Credit Limit', 'Default Broker', 'Brokerage %',
  'MSME', 'Udyam No', 'MSME Agreement', 'TDS Section', 'Allowed Shortage %', 'Bank Name', 'Bank A/c No', 'IFSC', 'Notes', 'Active', 'Opening Bill No', 'Opening Date', 'Opening Amount', 'Opening Dr/Cr', 'Opening Due Date'];
const bpText = bp => bp == null ? '' : calc.plain2(bp);
async function partyExport(c) {
  need(c, 'owner', 'accountant', 'sales');
  const rows = await all(c.db, 'SELECT p.*, b.name AS broker_name FROM yj_parties p LEFT JOIN yj_parties b ON b.id=p.broker_id ORDER BY p.name COLLATE NOCASE');
  const ops = await all(c.db, "SELECT party_id, side, doc_no, doc_date, due_date, amount FROM yj_bills WHERE doc_type='opening' AND cancelled=0 ORDER BY doc_date, doc_no");
  const by = new Map(); for (const o of ops) { if (!by.has(o.party_id)) by.set(o.party_id, []); by.get(o.party_id).push(o); }
  const body = [];
  for (const p of rows) {
    const base = [p.name, rolesOf(p).map(r => ROLE_WORD[r]).join(', '), p.gstin || '', p.pan || '', p.address || '', p.city || '', p.pin || '', p.state_code || '', p.phone || '', p.email || '', p.contact || '', p.credit_days, yn(p.interest_on),
      bpText(p.interest_bp), calc.plain2(p.credit_limit), p.broker_name || '', bpText(p.brokerage_bp), yn(p.msme), p.udyam_no || '', yn(p.msme_agreement), p.tds_section || '', bpText(p.allowed_shortage_bp), p.bank_name || '', p.bank_ac || '', p.bank_ifsc || '', p.notes || '', yn(p.active)];
    const list = by.get(p.id) || [null];
    list.forEach(o => body.push(base.concat(o ? [o.doc_no, o.doc_date, calc.plain2(o.amount), o.side === 'R' ? 'Dr' : 'Cr', o.due_date] : ['', '', '', '', ''])));
  }
  return { head: IMPORT_HEAD, body };
}

const HKEY = s => String(s || '').toLowerCase().replace(/[^a-z0-9%]+/g, '');
const HMAP = { name: 'name', partyname: 'name', roles: 'roles', role: 'roles', gstin: 'gstin', gstno: 'gstin', pan: 'pan', address: 'address', city: 'city', pin: 'pin', pincode: 'pin', statecode: 'state_code', state: 'state', phone: 'phone', mobile: 'phone',
  email: 'email', contactperson: 'contact', contact: 'contact', dharadays: 'credit_days', creditdays: 'credit_days', dhara: 'credit_days', interest: 'interest_on', 'interest%permonth': 'interest', 'interest%': 'interest', creditlimit: 'credit_limit',
  defaultbroker: 'broker', broker: 'broker', 'brokerage%': 'brokerage', msme: 'msme', udyamno: 'udyam_no', udyam: 'udyam_no', msmeagreement: 'msme_agreement', tdssection: 'tds_section', 'allowedshortage%': 'shortage', bankname: 'bank_name',
  bankacno: 'bank_ac', bankac: 'bank_ac', ifsc: 'bank_ifsc', notes: 'notes', active: 'active', openingbillno: 'op_no', openingdate: 'op_date', openingamount: 'op_amount', openingdrcr: 'op_side', openingduedate: 'op_due' };
const cell = v => v == null ? '' : String(v).trim();
const isY = v => /^(y|yes|1|true|हाँ)$/i.test(cell(v));
// a date cell: 2026-12-25, 25-12-2026, 25/12/2026 or an Excel serial number
function dateCell(v, label) {
  const s = cell(v); if (!s) return '';
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m && calc.isDate(m[0].slice(0, 10))) return m[0].slice(0, 10);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (m) { const d = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; if (calc.isDate(d)) return d; }
  if (/^\d{5}$/.test(s)) { const d = calc.addDays('1899-12-30', Number(s)); if (calc.isDate(d)) return d; }
  throw err(400, label + ' is not a date (use DD-MM-YYYY)');
}
function numCell(v, fn, label) { const s = cell(v).replace(/[₹%\s]/g, '').replace(/^rs\.?/i, ''); if (!s) return null; const n = fn(s); if (!Number.isSafeInteger(n) || n < 0) throw err(400, label + ' is not a number'); return n; }
function rolesCell(v) {
  const out = [];
  for (const w of cell(v).split(/[,/;+&]|\band\b/i).map(s => s.trim().toLowerCase()).filter(Boolean)) {
    const k = ROLES.find(r => r === w || ROLE_WORD[r].toLowerCase() === w) || (/^transport/.test(w) ? 'transport' : /^(debtor|buyer)/.test(w) ? 'customer' : null);
    if (!k) throw err(400, 'Role "' + w + '" is not known (use Customer, Weaver, Mill, Jobber, Broker, Transport, Supplier)');
    if (!out.includes(k)) out.push(k);
  }
  return out;
}
async function partyImport(c) {
  need(c, ...WRITE);
  const rows = V.arr(c.body, 'rows', { req: true, max: 2000, label: 'Rows' }), dry = V.bool(c.body, 'dry');
  const ctx = await saveCtx(c), full = new Map((await all(c.db, 'SELECT * FROM yj_parties')).map(p => [p.id, p]));
  const haveOp = new Set((await all(c.db, "SELECT party_id, side, doc_no FROM yj_bills WHERE doc_type='opening' AND cancelled=0")).map(o => o.party_id + '|' + o.side + '|' + String(o.doc_no).toLowerCase()));
  const errors = [], work = [], touched = new Map(), fileOps = new Set(), firstLine = new Map(); let added = 0, updated = 0, openings = 0;
  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i], x = {}, rowNo = i + 2;
    if (!raw || typeof raw !== 'object') continue;
    for (const [k, v] of Object.entries(raw)) { const f = HMAP[HKEY(k)]; if (f && cell(v) !== '') x[f] = v; }
    if (!Object.keys(x).length) continue;
    // a line is all or nothing: its party row and its opening bills stand or fall together
    const snap = { list: ctx.list.slice(), full: new Map(full), touched: new Map(touched), nWork: work.length, added, updated, openings };
    try {
      const name = cell(x.name).replace(/\s+/g, ' '); if (!name) throw err(400, 'Name is needed');
      const gst = up(x.gstin);
      let old = (gst && ctx.list.find(p => up(p.gstin) === gst)) || ctx.list.find(p => p.name.trim().toLowerCase() === name.toLowerCase() && (!gst || !p.gstin)) || null;
      const again = old && touched.has(old.id);                         // same party on a later line: only its opening bill is read
      const prev = old ? full.get(old.id) || null : null;
      let row = again ? touched.get(old.id) : null, id = old ? old.id : newId('pt');
      if (again) {
        // the details come from the party's first line: a later line may repeat them (an export does) but not change them
        const f1 = firstLine.get(old.id) || {};
        if (cell(f1.name).replace(/\s+/g, ' ').toLowerCase() !== name.toLowerCase()) throw err(400, 'GSTIN ' + gst + ' is on an earlier line as ' + cell(f1.name) + ' (another name here): one GSTIN is one party');
        const differs = Object.keys(x).some(k => !k.startsWith('op_') && k !== 'name' && cell(x[k]).toUpperCase() !== cell(f1[k]).toUpperCase());
        if (differs) throw err(400, 'Party ' + name + ' is on an earlier line of this file. Its details are taken from that line: only the opening bill can be given here');
      }
      if (!again) {
        firstLine.set(id, x);
        const b = prev ? { ...prev, roles: rolesOf(prev) } : {};
        b.name = name;
        if (x.roles !== undefined) b.roles = rolesCell(x.roles);
        for (const k of ['gstin', 'pan', 'address', 'city', 'pin', 'phone', 'email', 'contact', 'udyam_no', 'tds_section', 'bank_name', 'bank_ac', 'bank_ifsc', 'notes']) if (x[k] !== undefined) b[k] = cell(x[k]);
        if (x.state_code !== undefined) b.state_code = cell(x.state_code).padStart(2, '0');
        else if (x.state !== undefined && !gst) { const sc = Object.keys(calc.STATES).find(k => calc.STATES[k].toLowerCase() === cell(x.state).toLowerCase()); if (!sc) throw err(400, 'State "' + cell(x.state) + '" is not known'); b.state_code = sc; }
        if (gst) delete b.state_code;                                    // the GSTIN decides the state
        if (gst && x.pan === undefined) b.pan = '';
        if (x.credit_days !== undefined) b.credit_days = numCell(x.credit_days, s => /^\d+$/.test(s) ? Number(s) : NaN, 'Dhara days');
        if (x.interest !== undefined) b.interest_bp = numCell(x.interest, calc.toBp, 'Interest %');
        if (x.interest_on !== undefined) b.interest_on = isY(x.interest_on) ? 1 : 0; else if (x.interest !== undefined) b.interest_on = b.interest_bp > 0 ? 1 : 0;
        if (x.credit_limit !== undefined) b.credit_limit = numCell(x.credit_limit, calc.toPaise, 'Credit limit');
        if (x.brokerage !== undefined) b.brokerage_bp = numCell(x.brokerage, calc.toBp, 'Brokerage %');
        if (x.shortage !== undefined) b.allowed_shortage_bp = numCell(x.shortage, calc.toBp, 'Allowed shortage %');
        if (x.msme !== undefined) b.msme = isY(x.msme) ? 1 : 0;
        if (x.msme_agreement !== undefined) b.msme_agreement = isY(x.msme_agreement) ? 1 : 0;
        if (x.active !== undefined) b.active = isY(x.active) ? 1 : 0;
        if (x.broker !== undefined) { const bn = cell(x.broker).toLowerCase(), br = ctx.list.find(p => p.is_broker && (p.active || (prev && prev.broker_id === p.id)) && p.name.trim().toLowerCase() === bn); if (!br) throw err(400, 'Default broker "' + cell(x.broker) + '" is not in the party master as a Broker (put the broker above this line)'); b.broker_id = br.id; }
        if (x.pan !== undefined || gst) delete b.tds_kind;
        const r = cleanParty(c, b, prev, ctx);
        row = { ...r, id };
        work.push({ kind: prev ? 'upd' : 'ins', id, r, name, rowNo, st: [prev ? upd(c, 'yj_parties', id, r) : ins(c, 'yj_parties', row)] });
        if (prev) updated++; else added++;
        // later lines of the same file see this party (broker names, repeated GSTIN / name)
        const lite = { id, name: r.name, gstin: r.gstin, is_broker: r.is_broker, is_transport: r.is_transport, active: r.active, broker_id: r.broker_id, transporter_id: r.transporter_id };
        const at = ctx.list.findIndex(p => p.id === id); if (at >= 0) ctx.list[at] = lite; else ctx.list.push(lite);
        touched.set(id, row); full.set(id, { ...(prev || {}), ...row });
      }
      if (x.op_amount !== undefined) {
        const amount = numCell(x.op_amount, calc.toPaise, 'Opening amount');
        if (amount > 0) {
          const sideTxt = cell(x.op_side).toLowerCase();
          if (sideTxt && !/^(cr|p|payable|credit|dr|r|receivable|debit)/.test(sideTxt)) throw err(400, 'Opening Dr/Cr must be Dr or Cr (or left empty for the party\'s usual side)');
          const side = /^(cr|p|payable|credit)/.test(sideTxt) ? 'P' : /^(dr|r|receivable|debit)/.test(sideTxt) ? 'R' : row.is_customer ? 'R' : 'P';
          const o = { bill_no: cell(x.op_no) || 'OPENING', date: dateCell(x.op_date, 'Opening date') || (ctx.settings.books_start && calc.isDate(ctx.settings.books_start) ? calc.addDays(ctx.settings.books_start, -1) : c.today), amount, side, due_date: dateCell(x.op_due, 'Opening due date') };
          const key = id + '|' + side + '|' + o.bill_no.toLowerCase();
          if (fileOps.has(key)) throw err(400, 'Opening bill ' + o.bill_no + ' is twice in the file for this party');
          if (haveOp.has(key)) { /* already in the books (an earlier import or an export of this file): left as it is */ }
          else {
            const op = await openingStmts(c, row, [o], true);
            haveOp.add(key); fileOps.add(key); openings++;
            work.push({ kind: 'op', id, name, rowNo, st: op.st });
          }
        }
      }
    } catch (e) {
      if (!e || !e.status) throw e;
      ctx.list = snap.list; full.clear(); snap.full.forEach((v, k) => full.set(k, v)); touched.clear(); snap.touched.forEach((v, k) => touched.set(k, v));
      work.length = snap.nWork; added = snap.added; updated = snap.updated; openings = snap.openings;
      errors.push({ row: rowNo, name: cell(x.name), message: e.message });
    }
  }
  // a party whose own line failed must not get opening bills from other lines; cleanParty already stopped those (no `touched` row)
  if (!dry && work.length) {
    const groups = []; let cur = [];
    for (const w of work) { cur.push(w.st); if (cur.flat(Infinity).length >= 60) { groups.push(cur); cur = []; } }
    if (cur.length) groups.push(cur);
    groups[groups.length - 1].push(audit(c, { action: 'add', screen: 'Party Master', tbl: 'yj_parties', doc_no: 'Excel import', note: `Import from Excel: ${added} new, ${updated} updated, ${openings} opening bills, ${errors.length} lines with errors` }));
    for (const g of groups) await batch(c.db, g);
  }
  return { dry: !!dry, added, updated, openings, errors, total: rows.length };
}

// Each route: [METHOD, 'path/:param', handler, { roles: [...] }?]. A handler gets c (see CONTRACT.md) and returns a plain object.
export const routes = [
  ['GET', 'company', companyGet],
  ['PUT', 'company', companyPut],
  ['GET', 'parties', partyList],
  ['GET', 'parties/search', partySearch],
  ['GET', 'parties/export', partyExport],
  ['POST', 'parties/import', partyImport],
  ['POST', 'parties', partySave],
  ['GET', 'parties/:id', partyGet],
  ['PUT', 'parties/:id', partySave],
  ['POST', 'parties/:id/active', partyActive],
  ['DELETE', 'parties/:id', partyDelete],
  ['GET', 'party-rates', ratesGet],
  ['PUT', 'party-rates/:party_id', ratesPut]
];
