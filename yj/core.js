/* YJ server core: everything a feature file needs. Feature files import from here and never from each other.
   The full description with examples is in yj/CONTRACT.md. Money = paise, metres = mtr x 100, percent = basis points. */
import * as calc from './calc.js';
export { calc };

/* ---------- answers and errors ---------- */
const HEAD = { 'content-type': 'application/json', 'cache-control': 'no-store' };
export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: HEAD });
export class YjError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra || null; } }
// throw err(400, 'Party is needed')  ->  { error: { code, message, ...extra } } with that status
export const err = (status, message, extra) => new YjError(status, message, extra);
const CODES = { 400: 'invalid_argument', 403: 'permission_denied', 404: 'not_found', 409: 'aborted', 423: 'locked', 503: 'unavailable' };
export const failJson = (status, message, extra) => json({ error: { code: CODES[status] || 'error', message, ...(extra || {}) } }, status);

/* ---------- ids, time ---------- */
const ALPHA = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function newId(prefix = 'x') { const b = crypto.getRandomValues(new Uint8Array(14)); let s = ''; for (const x of b) s += ALPHA[x % 36]; return prefix + '_' + s; }
export const today = () => calc.todayIST();

/* ---------- input checks: each returns the clean value or throws err(400) ---------- */
const lbl = (k, o) => (o && o.label) || k;
export const V = {
  // text: trimmed; { req, max = 200, label }
  str(b, k, o = {}) { let v = b == null ? undefined : b[k]; v = v == null ? '' : String(v).trim(); if (!v && o.req) throw err(400, lbl(k, o) + ' is needed'); if (v.length > (o.max || 200)) throw err(400, lbl(k, o) + ' is too long'); return v; },
  // whole number (paise, mtr x 100, bp, days): { req, min = 0, max, def = 0, label }
  int(b, k, o = {}) { let raw = b == null ? undefined : b[k]; if (typeof raw === 'string') raw = raw.trim(); if (raw == null || raw === '') { if (o.req) throw err(400, lbl(k, o) + ' is needed'); return o.def === undefined ? 0 : o.def; } const v = typeof raw === 'number' ? raw : typeof raw === 'string' && /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN; if (!Number.isSafeInteger(v)) throw err(400, lbl(k, o) + ' must be a whole number'); const min = o.min === undefined ? 0 : o.min; if (v < min || (o.max !== undefined && v > o.max)) throw err(400, lbl(k, o) + ' is out of range'); return v; },
  date(b, k, o = {}) { const v = b == null || b[k] == null ? '' : String(b[k]); if (!v) { if (o.req) throw err(400, lbl(k, o) + ' is needed'); return o.def || ''; } if (!calc.isDate(v)) throw err(400, lbl(k, o) + ' is not a date'); return v; },
  one(b, k, list, o = {}) { const v = b == null || b[k] == null ? '' : String(b[k]); if (!v && !o.req && o.def !== undefined) return o.def; if (!list.includes(v)) throw err(400, lbl(k, o) + ' must be one of: ' + list.join(', ')); return v; },
  bool(b, k) { const v = b == null ? 0 : b[k]; return v === true || v === 1 || v === '1' ? 1 : 0; },
  id(b, k, o = {}) { const v = b == null || b[k] == null ? '' : String(b[k]); if (!v) { if (o.req) throw err(400, lbl(k, o) + ' is needed'); return null; } if (!/^[A-Za-z0-9_-]{1,60}$/.test(v)) throw err(400, lbl(k, o) + ' is not valid'); return v; },
  arr(b, k, o = {}) { const v = b == null ? undefined : b[k]; if (v == null) { if (o.req) throw err(400, lbl(k, o) + ' is needed'); return []; } if (!Array.isArray(v) || v.length > (o.max || 2000)) throw err(400, lbl(k, o) + ' must be a list'); if (o.req && !v.length) throw err(400, lbl(k, o) + ': add at least one row'); return v; }
};

/* ---------- database (D1). Reads: all / first. Writes: build statements, then ONE batch() = all or nothing. ---------- */
export const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
export const first = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
export const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
// batch(db, [stmt, [stmt, stmt], null, ...]): nested lists are flattened, empty entries dropped. One transaction.
export async function batch(db, list) { const flat = list.flat(Infinity).filter(Boolean); if (!flat.length) return []; return db.batch(flat); }
const colsOk = o => { for (const k of Object.keys(o)) if (!/^[a-z_][a-z0-9_]*$/.test(k)) throw new Error('bad column ' + k); };
const TBL = t => { if (!/^yj_[a-z0-9_]+$/.test(t)) throw new Error('bad table ' + t); return t; };
// ins(c, 'yj_parties', { id, name, ... }) -> statement; adds created_by / created_at / updated_by / updated_at
export function ins(c, table, row) { const r = { ...row, created_by: c.u.id, created_at: c.now, updated_by: c.u.id, updated_at: c.now }; colsOk(r); const k = Object.keys(r); return c.db.prepare(`INSERT INTO ${TBL(table)} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).bind(...k.map(x => r[x] === undefined ? null : r[x])); }
// insMany(c, table, rows) -> list of statements (one row each; keeps under D1's 100 bound values per statement)
export const insMany = (c, table, rows) => rows.map(r => ins(c, table, r));
// upd(c, 'yj_parties', id, { name }) -> statement; adds updated_by / updated_at. where: extra SQL condition text, e.g. "cancelled = 0"
export function upd(c, table, id, set, where) { const r = { ...set, updated_by: c.u.id, updated_at: c.now }; colsOk(r); const k = Object.keys(r); return c.db.prepare(`UPDATE ${TBL(table)} SET ${k.map(x => x + '=?').join(',')} WHERE id=?${where ? ' AND (' + where + ')' : ''}`).bind(...k.map(x => r[x] === undefined ? null : r[x]), id); }
/* guard(c, 'yj_sale_challans', "id=? AND status<>'unbilled'", id) -> a statement that stops the WHOLE batch when a row matches
   (it copies the row onto itself, which the primary key refuses). Put it before the writes: two saves that arrive together cannot
   both pass, because the second batch runs after the first is stored. raced(e) tells such a stop from other errors. */
export const guard = (c, table, where, ...args) => c.db.prepare(`INSERT INTO ${TBL(table)} SELECT * FROM ${TBL(table)} WHERE ${where} LIMIT 1`).bind(...args);
export const raced = e => !(e instanceof YjError) && /UNIQUE|PRIMARY|constraint/i.test(String(e && e.message));
export const del = (c, table, id) => c.db.prepare(`DELETE FROM ${TBL(table)} WHERE id=?`).bind(id);
// row by id or 404
export async function mustGet(db, table, id, label) { const r = id ? await first(db, `SELECT * FROM ${TBL(table)} WHERE id=?`, id) : null; if (!r) throw err(404, (label || 'Record') + ' not found'); return r; }
// IN (...) helper: const { sql, args } = inList(ids)  ->  `WHERE id IN (${sql})`, ...args   (max 90 ids per query: chunk with chunk())
export const inList = ids => ({ sql: ids.map(() => '?').join(',') || 'NULL', args: ids });
export const chunk = (list, n = 90) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
export async function allIn(db, sqlWithMark, ids, ...before) { // sqlWithMark has one '(??)' where the id list goes
  // the parts are asked for together (one trip with the request's database, see fastdb.js) and joined in the same order as before
  const parts = await Promise.all(chunk([...new Set(ids)]).map(part => all(db, sqlWithMark.replace('(??)', '(' + part.map(() => '?').join(',') + ')'), ...before, ...part)));
  return parts.flat(); }

/* ---------- settings ---------- */
export const DEFAULT_SETTINGS = {
  eway_limit: 5000000,             // Rs 50,000: e-way bill needed above this
  einvoice_on: 1,                  // 1 = an invoice cannot be printed as final without an IRN
  default_interest_bp: 150,        // 1.5% per month
  default_credit_days: 90,         // dhara
  default_allowed_shortage_bp: 600,// 6%
  check_diff_bp: 300,              // checked vs received metres: ask a reason above this %
  msme_days: 45, msme_days_no_agreement: 15, msme_alert_before: 7,
  jobwork_limit_days: 365, jobwork_alert_days: 300,
  credit_limit_mode: 'warn',       // warn | block  (credit limit or dhara crossed)
  interest_gst_bp: 0,              // GST on interest debit notes (CA to confirm); 0 = none
  itc_reversal_days: 180,
  sample_alert_days: 15, unbilled_alert_days: 7,
  lock_date: '',                   // period lock: no entry on or before this date
  brokerage_default_bp: 0, tds_brokerage_section: '194H', tds_job_section: '194C', tds_purchase_section: '194Q',
  tds_no_pan_bp: 2000,             // TDS rate when the party has no PAN (Sec 206AA): the higher of the section rate and this (20%)
  tds_no_pan_194q_bp: 500,         // the same for purchase of goods (194Q) and 194-O: 5%
  books_start: '2026-04-01'
};
export const settingsOf = rows => { const s = { ...DEFAULT_SETTINGS }; for (const r of rows) { try { s[r.k] = JSON.parse(r.v); } catch (e) {} } return s; };
export async function getSettings(db) { return settingsOf(await all(db, 'SELECT k, v FROM yj_settings')); }
export const setSetting = (c, k, v) => c.db.prepare('INSERT INTO yj_settings (k, v, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_by=excluded.updated_by, updated_at=excluded.updated_at').bind(k, JSON.stringify(v), c.u.id, c.now);
// Period lock: throws err(423) when the date is on or before the lock date. Call before every write of a dated document.
export async function checkLock(c, date) { const s = await c.settings(); if (s.lock_date && date <= s.lock_date) throw err(423, 'Period is locked up to ' + calc.dmy(s.lock_date) + '. This entry cannot be saved or changed.'); }

/* ---------- roles ---------- */
export const ROLES = ['owner', 'accountant', 'godown', 'sales', 'viewer'];
export const canMoney = u => u.role !== 'godown';                 // godown users never get rates or amounts
export const canWrite = u => u.role !== 'viewer';
export const isOwner = u => u.role === 'owner';
// need(c, 'owner', 'accountant') -> throws 403 when the user's YJ role is not in the list
// With screen ticks (c.u.perm) the router has already checked the screen and action (yj/perm.js): only owner-only stays closed.
export function need(c, ...roles) { if (c.u.perm && !(roles.length === 1 && roles[0] === 'owner')) return; if (!roles.includes(c.u.role)) throw err(403, 'Your role (' + c.u.role + ') cannot do this'); }
// stripMoney(c, rows, ['rate','amount']) -> same rows with those keys removed for godown users
export function stripMoney(c, rows, keys) { if (canMoney(c.u)) return rows; const one = r => { const o = { ...r }; for (const k of keys) delete o[k]; return o; }; return Array.isArray(rows) ? rows.map(one) : one(rows); }

/* ---------- audit ---------- */
// audit(c, { action: 'add'|'edit'|'cancel'|'delete'|'post'|'setting'|'lock', screen, tbl, row_id, doc_no, old, new, note }) -> statement
export function audit(c, a) { const j = v => { if (v == null) return null; const s = JSON.stringify(v); return s.length <= 8000 ? s : JSON.stringify({ truncated: s.slice(0, 7900) }); }; return c.db.prepare('INSERT INTO yj_audit (id, at, by, by_name, action, screen, tbl, row_id, doc_no, old_json, new_json, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(newId('au'), c.now, c.u.id, c.u.name || '', a.action, a.screen || null, a.tbl || null, a.row_id || null, a.doc_no || null, j(a.old), j(a.new), a.note || null); }

/* ---------- number series ----------
   Template per key in yj_series_def ('{FY}' -> 2627; with {FY} the count restarts each April). Defaults: SERIES below. */
export const SERIES = {
  grey_lot: ['Grey lot', 'LOTGRAY-', 2], mill_challan: ['Mill challan', 'YJMC-', 2], checking: ['Checking', 'YJ-CHK-{FY}-', 4],
  job_challan: ['Job challan', 'YJJC-{FY}-', 4], job_receipt: ['Job receive', 'YJJR-{FY}-', 4],
  sample: ['Sample', 'YJ-SMP-{FY}-', 4], stock_check: ['Stock check', 'YJ-PSC-{FY}-', 4],
  sales_order: ['Sales order', 'YJ-SO-{FY}-', 4], sale_challan: ['Sale challan', 'YJ-DC-{FY}-', 4], invoice: ['Tax invoice', 'YJ-{FY}-', 4],
  credit_note: ['Credit note', 'YJ-CN-{FY}-', 4], debit_note: ['Debit note', 'YJ-DN-{FY}-', 4], interest_note: ['Interest debit note', 'YJ-INT-{FY}-', 4],
  receipt: ['Receipt', 'YJ-RC-{FY}-', 4], payment: ['Payment', 'YJ-PY-{FY}-', 4], journal: ['Journal', 'YJ-JV-{FY}-', 4], contra: ['Contra', 'YJ-CT-{FY}-', 4], expense: ['Expense', 'YJ-EX-{FY}-', 4],
  roll: ['Roll', 'R-', 5]
};
async function seriesDef(db, key) { const r = await first(db, 'SELECT template, width FROM yj_series_def WHERE key=?', key); if (r) return r; const d = SERIES[key]; if (!d) throw new Error('unknown series ' + key); return { template: d[1], width: d[2] }; }
const fmtNo = (def, fy, n) => def.template.replace('{FY}', fy) + String(n).padStart(def.width, '0');
// peekNo(db, 'invoice', date) -> the number the next document would get (for showing in a new form; not reserved)
export async function peekNo(db, key, date) { const def = await seriesDef(db, key), fy = calc.fyOf(date || today()), k = def.template.includes('{FY}') ? fy : ''; const r = await first(db, 'SELECT next FROM yj_series WHERE key=? AND fy=?', key, k); return fmtNo(def, fy, r ? r.next : 1); }
// takeNo(db, 'invoice', date, count = 1) -> { no, n, key, fy, nos[] } : atomic, never the same number twice
export async function takeNo(db, key, date, count = 1) {
  const def = await seriesDef(db, key), fy = calc.fyOf(date || today()), k = def.template.includes('{FY}') ? fy : '';
  const r = await first(db, 'INSERT INTO yj_series (key, fy, next) VALUES (?,?,?) ON CONFLICT(key, fy) DO UPDATE SET next = next + ? RETURNING next', key, k, 1 + count, count);
  const n = r.next - count, nos = []; for (let i = 0; i < count; i++) nos.push(fmtNo(def, fy, n + i));
  return { no: nos[0], nos, n, count, key, fy: k };
}
// giveBack(db, taken): hands the number(s) back when the save failed and nobody took a later one (keeps the series without a gap)
export const giveBack = (db, t) => db.prepare('UPDATE yj_series SET next = ? WHERE key=? AND fy=? AND next = ?').bind(t.n, t.key, t.fy, t.n + t.count).run().catch(() => {});
/* withNo(c, 'invoice', date, async no => [statements]) : takes the number, runs the batch, gives the number back if the batch fails.
   Returns { no, result } where result is what batch() gave. The usual way to save a numbered document. */
export async function withNo(c, key, date, build, count = 1) {
  const t = await takeNo(c.db, key, date, count);
  try { const stmts = await build(count === 1 ? t.no : t.nos); return { no: t.no, nos: t.nos, result: await batch(c.db, stmts) }; }
  catch (e) { await giveBack(c.db, t); throw e; }
}
// part receipts: 0 -> 'A', 1 -> 'B', ... 26 -> 'AA'
export const suffixOf = i => { let s = ''; i++; while (i > 0) { i--; s = String.fromCharCode(65 + (i % 26)) + s; i = Math.floor(i / 26); } return s; };

/* ---------- ledgers ----------
   System ledgers have fixed ids. A party is posted to L_DEBTORS (customer side) or L_CREDITORS (supplier side) with party_id. */
export const LED = {
  CASH: 'L_CASH', BANK: 'L_BANK', DEBTORS: 'L_DEBTORS', CREDITORS: 'L_CREDITORS',
  SALES: 'L_SALES', SALES_RETURN: 'L_SALES_RETURN', GREY_PURCHASE: 'L_GREY_PURCHASE', PURCHASE_RETURN: 'L_PURCHASE_RETURN', RM_PURCHASE: 'L_RM_PURCHASE',
  PROCESS: 'L_PROCESS', JOB: 'L_JOB', FREIGHT: 'L_FREIGHT', SHORTAGE_REC: 'L_SHORTAGE_REC',
  CGST_IN: 'L_CGST_IN', SGST_IN: 'L_SGST_IN', IGST_IN: 'L_IGST_IN', CGST_OUT: 'L_CGST_OUT', SGST_OUT: 'L_SGST_OUT', IGST_OUT: 'L_IGST_OUT',
  TDS_PAYABLE: 'L_TDS_PAYABLE', TDS_RECEIVABLE: 'L_TDS_RECEIVABLE',
  INTEREST_INCOME: 'L_INTEREST_INCOME', BROKERAGE: 'L_BROKERAGE', DISCOUNT: 'L_DISCOUNT', RATE_DIFF: 'L_RATE_DIFF', ROUND_OFF: 'L_ROUND_OFF',
  BANK_CHARGES: 'L_BANK_CHARGES', DEPRECIATION: 'L_DEPRECIATION', FIXED_ASSETS: 'L_FIXED_ASSETS', STOCK_ADJ: 'L_STOCK_ADJ', CAPITAL: 'L_CAPITAL', SUSPENSE: 'L_SUSPENSE', PDC_IN_HAND: 'L_PDC_IN_HAND', GAIN_SALE: 'L_GAIN_SALE', LOSS_SALE: 'L_LOSS_SALE'
};
const GROUPS = [ // [id, name, parent, nature]
  ['G_ASSETS', 'Assets', null, 'asset'], ['G_LIAB', 'Liabilities', null, 'liability'], ['G_INCOME', 'Income', null, 'income'], ['G_EXPENSE', 'Expenses', null, 'expense'],
  ['G_CASH', 'Cash-in-hand', 'G_ASSETS', 'asset'], ['G_BANK', 'Bank Accounts', 'G_ASSETS', 'asset'], ['G_DEBTORS', 'Sundry Debtors', 'G_ASSETS', 'asset'], ['G_FIXED', 'Fixed Assets', 'G_ASSETS', 'asset'],
  ['G_CUR_ASSETS', 'Current Assets', 'G_ASSETS', 'asset'], ['G_STOCK', 'Stock-in-hand', 'G_ASSETS', 'asset'],
  ['G_CAPITAL', 'Capital Account', 'G_LIAB', 'liability'], ['G_CREDITORS', 'Sundry Creditors', 'G_LIAB', 'liability'], ['G_DUTIES', 'Duties & Taxes', 'G_LIAB', 'liability'], ['G_LOANS', 'Loans (Liability)', 'G_LIAB', 'liability'], ['G_CUR_LIAB', 'Current Liabilities', 'G_LIAB', 'liability'],
  ['G_SALES', 'Sales Accounts', 'G_INCOME', 'income'], ['G_IND_INCOME', 'Indirect Incomes', 'G_INCOME', 'income'],
  ['G_PURCHASE', 'Purchase Accounts', 'G_EXPENSE', 'expense'], ['G_DIRECT_EXP', 'Direct Expenses', 'G_EXPENSE', 'expense'], ['G_IND_EXP', 'Indirect Expenses', 'G_EXPENSE', 'expense']];
const LEDGERS = [ // [id, name, group, kind]
  [LED.CASH, 'Cash', 'G_CASH', 'cash'], [LED.BANK, 'Bank Account', 'G_BANK', 'bank'], [LED.DEBTORS, 'Sundry Debtors (parties)', 'G_DEBTORS', 'debtors'], [LED.CREDITORS, 'Sundry Creditors (parties)', 'G_CREDITORS', 'creditors'],
  [LED.SALES, 'Sales', 'G_SALES'], [LED.SALES_RETURN, 'Sales Return', 'G_SALES'], [LED.GREY_PURCHASE, 'Grey Purchase', 'G_PURCHASE'], [LED.PURCHASE_RETURN, 'Purchase Return', 'G_PURCHASE'], [LED.RM_PURCHASE, 'Raw Material Purchase', 'G_PURCHASE'],
  [LED.PROCESS, 'Processing Charges (Mill)', 'G_DIRECT_EXP'], [LED.JOB, 'Job Charges', 'G_DIRECT_EXP'], [LED.FREIGHT, 'Freight', 'G_DIRECT_EXP'], [LED.SHORTAGE_REC, 'Shortage Recovery', 'G_IND_INCOME'],
  [LED.CGST_IN, 'Input CGST', 'G_DUTIES'], [LED.SGST_IN, 'Input SGST', 'G_DUTIES'], [LED.IGST_IN, 'Input IGST', 'G_DUTIES'], [LED.CGST_OUT, 'Output CGST', 'G_DUTIES'], [LED.SGST_OUT, 'Output SGST', 'G_DUTIES'], [LED.IGST_OUT, 'Output IGST', 'G_DUTIES'],
  [LED.TDS_PAYABLE, 'TDS Payable', 'G_DUTIES'], [LED.TDS_RECEIVABLE, 'TDS Receivable', 'G_CUR_ASSETS'],
  [LED.INTEREST_INCOME, 'Interest Income', 'G_IND_INCOME'], [LED.BROKERAGE, 'Brokerage', 'G_IND_EXP'], [LED.DISCOUNT, 'Discount', 'G_IND_EXP'], [LED.RATE_DIFF, 'Rate Difference', 'G_IND_EXP'], [LED.ROUND_OFF, 'Round Off', 'G_IND_EXP'],
  [LED.BANK_CHARGES, 'Bank Charges', 'G_IND_EXP'], [LED.GAIN_SALE, 'Profit on Sale of Assets', 'G_IND_INCOME'], [LED.LOSS_SALE, 'Loss on Sale of Assets', 'G_IND_EXP'], [LED.DEPRECIATION, 'Depreciation', 'G_IND_EXP'], [LED.FIXED_ASSETS, 'Fixed Assets', 'G_FIXED'], [LED.STOCK_ADJ, 'Stock Adjustment', 'G_DIRECT_EXP'], [LED.CAPITAL, 'Capital', 'G_CAPITAL'], [LED.SUSPENSE, 'Suspense', 'G_CUR_LIAB'], [LED.PDC_IN_HAND, 'Cheques in Hand (PDC)', 'G_CUR_ASSETS']];
const TAX_RULES = [ // TDS defaults (CA to confirm; editable in Settings > Tax & Rules)
  ['TR_194C', 'tds', '194C', 'Job work / contract', 100, 200, 3000000, 10000000], ['TR_194Q', 'tds', '194Q', 'Purchase of goods', 10, 10, 0, 500000000], ['TR_194H', 'tds', '194H', 'Brokerage / commission', 200, 200, 0, 2000000]];   // 194H: 2%, yearly limit Rs 20,000 (from 1-Apr-2025)
// A database seeded before 26-Dec-2026 has 194H with no yearly limit. It gets one more default row from that date (old bills keep the old row);
// not when the owner has already set a 194H row of their own.
const H194_NEW = ['TR_194H_20K', 'tds', '194H', 'Brokerage / commission', 200, 200, 0, 2000000], H194_FROM = '2026-12-26';
/* ensureSeed(db): first use of an empty database fills the fixed rows (company YJ, groups, system ledgers, series, TDS rules, one godown).
   Idempotent (INSERT OR IGNORE). The router calls it once per server instance. */
const seeded = new WeakSet();
export async function ensureSeed(db) {
  if (seeded.has(db)) return;
  const n = await first(db, "SELECT (SELECT COUNT(*) FROM yj_company) AS c, (SELECT COUNT(*) FROM yj_ledgers WHERE system=1) AS l, (SELECT COUNT(*) FROM yj_series_def) AS s, (SELECT COUNT(*) FROM yj_tax_rules WHERE kind='tds' AND code='194H' AND (threshold_year>0 OR id<>'TR_194H')) AS h, (SELECT COUNT(*) FROM yj_tax_rules WHERE id='TR_194H') AS h0");
  if (!(n.c >= 1 && n.l >= LEDGERS.length && n.s >= Object.keys(SERIES).length && (n.h >= 1 || !n.h0))) {
    const now = Date.now(), S = [];
    S.push(db.prepare("INSERT OR IGNORE INTO yj_company (id, name, code, city, state_code, state, created_by, created_at) VALUES ('YJ','YAMUNAJI CREATION','YJ','Surat','24','Gujarat','system',?)").bind(now));
    GROUPS.forEach((g, i) => S.push(db.prepare('INSERT OR IGNORE INTO yj_ledger_groups (id, name, parent_id, nature, system, sort, created_by, created_at) VALUES (?,?,?,?,1,?,?,?)').bind(g[0], g[1], g[2], g[3], i, 'system', now)));
    LEDGERS.forEach(l => S.push(db.prepare('INSERT OR IGNORE INTO yj_ledgers (id, name, group_id, kind, system, created_by, created_at) VALUES (?,?,?,?,1,?,?)').bind(l[0], l[1], l[2], l[3] || null, 'system', now)));
    Object.entries(SERIES).forEach(([k, d]) => S.push(db.prepare('INSERT OR IGNORE INTO yj_series_def (key, label, template, width, created_by, created_at) VALUES (?,?,?,?,?,?)').bind(k, d[0], d[1], d[2], 'system', now)));
    TAX_RULES.forEach(t => S.push(db.prepare("INSERT OR IGNORE INTO yj_tax_rules (id, kind, code, name, rate_ind_bp, rate_other_bp, threshold_single, threshold_year, from_date, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,'2026-04-01','system',?)").bind(...t, now)));
    if (n.h0 && !n.h) S.push(db.prepare("INSERT OR IGNORE INTO yj_tax_rules (id, kind, code, name, rate_ind_bp, rate_other_bp, threshold_single, threshold_year, from_date, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,'system',?)").bind(...H194_NEW, H194_FROM, now));
    S.push(db.prepare("INSERT OR IGNORE INTO yj_godowns (id, name, created_by, created_at) VALUES ('GD_MAIN','Main Godown','system',?)").bind(now));
    S.push(db.prepare("INSERT OR IGNORE INTO yj_hsn (hsn, description, gst_bp, from_date, created_by, created_at) VALUES ('5208','Woven fabrics of cotton',500,'2026-04-01','system',?)").bind(now));
    await db.batch(S);
  }
  seeded.add(db);
}

/* ---------- general ledger posting ----------
   post(c, { date, vtype, vno, src_type, src_id, narration, lines: [{ ledger, party, dr, cr, narration }] }) -> list of statements.
   Debit total must equal credit total (throws otherwise). Zero lines are dropped. A line with a party and no ledger is not allowed.
   Put the statements in the same batch() as the document. */
export function post(c, e) {
  if (!calc.isDate(e.date)) throw err(400, 'Posting date is not valid');
  if (!e.src_type || !e.src_id || !e.vtype) throw new Error('post(): vtype, src_type and src_id are needed');
  const lines = (e.lines || []).filter(l => (l.dr || 0) !== 0 || (l.cr || 0) !== 0);
  let dr = 0, cr = 0;
  for (const l of lines) {
    if (!l.ledger) throw new Error('post(): a line has no ledger');
    if (!Number.isSafeInteger(l.dr || 0) || !Number.isSafeInteger(l.cr || 0) || (l.dr || 0) < 0 || (l.cr || 0) < 0) throw new Error('post(): amounts must be whole paise, not negative');
    dr += l.dr || 0; cr += l.cr || 0;
  }
  if (dr !== cr) throw err(400, 'Entry does not balance: debit ' + calc.fmtRs(dr) + ', credit ' + calc.fmtRs(cr));
  const entry = newId('en'), fy = calc.fyOf(e.date);
  return lines.map(l => c.db.prepare('INSERT INTO yj_gl (id, entry_id, date, fy, vtype, vno, ledger_id, party_id, dr, cr, narration, src_type, src_id, created_by, created_at, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(newId('gl'), entry, e.date, fy, e.vtype, e.vno || null, l.ledger, l.party || null, l.dr || 0, l.cr || 0, l.narration || e.narration || null, e.src_type, e.src_id, c.u.id, c.now, c.u.id, c.now));
}
// unpost(c, src_type, src_id) -> statement removing every ledger line of that document (edit = unpost + post; cancel = unpost)
export const unpost = (c, src_type, src_id) => c.db.prepare('DELETE FROM yj_gl WHERE src_type=? AND src_id=?').bind(src_type, src_id);
// ledgerBalance(db, ledgerId, { party, upto, from }) -> { dr, cr, bal } ; bal = opening + dr - cr (positive = debit balance)
export async function ledgerBalance(db, ledgerId, o = {}) {
  const a = [ledgerId]; let w = 'ledger_id=?';
  if (o.party) { w += ' AND party_id=?'; a.push(o.party); } if (o.upto) { w += ' AND date<=?'; a.push(o.upto); } if (o.from) { w += ' AND date>=?'; a.push(o.from); }
  // the movement and the opening balance are asked for together (one trip)
  const [r, l] = await Promise.all([first(db, `SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl WHERE ${w}`, ...a),
    !o.party && !o.from ? first(db, 'SELECT opening_dr, opening_cr FROM yj_ledgers WHERE id=?', ledgerId) : null]);
  let op = 0; if (l) op = l.opening_dr - l.opening_cr;
  return { dr: r.dr, cr: r.cr, bal: op + r.dr - r.cr };
}
// partyBalance(db, partyId, upto?) -> paise, positive = the party owes us (debit), negative = we owe the party
export async function partyBalance(db, partyId, upto) { const r = await first(db, `SELECT COALESCE(SUM(dr),0) - COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE party_id=?${upto ? ' AND date<=?' : ''}`, ...(upto ? [partyId, upto] : [partyId])); return r.b; }

/* ---------- stock movements ----------
   move(c, { date, item_type: 'tp'|'roll', item_id, from, to, mtr, quality_id, party_id, ref_type, ref_id, doc_type, doc_id, doc_no }) -> statement
   Stages: grey | mill | rfd | finish | jobber | sample | sold | weaver_return | shortage | adjust.  from: null = comes into the books. */
export const STAGES = ['grey', 'mill', 'rfd', 'finish', 'jobber', 'sample', 'sold', 'weaver_return', 'shortage', 'adjust'];
export const IN_HAND = ['grey', 'mill', 'rfd', 'finish', 'jobber', 'sample']; // stages that are our stock
export function move(c, m) {
  if (m.from != null && !STAGES.includes(m.from)) throw new Error('move(): bad from stage ' + m.from);
  if (!STAGES.includes(m.to)) throw new Error('move(): bad to stage ' + m.to);
  if (!Number.isSafeInteger(m.mtr) || m.mtr <= 0) throw err(400, 'Metres must be more than zero');
  if (!['tp', 'roll'].includes(m.item_type) || !m.item_id || !m.doc_type || !m.doc_id || !calc.isDate(m.date)) throw new Error('move(): item_type, item_id, doc_type, doc_id and date are needed');
  return ins(c, 'yj_stock_moves', { id: newId('sm'), date: m.date, item_type: m.item_type, item_id: m.item_id, from_stage: m.from == null ? null : m.from, to_stage: m.to, mtr: m.mtr,
    quality_id: m.quality_id || null, party_id: m.party_id || null, ref_type: m.ref_type || null, ref_id: m.ref_id || null, doc_type: m.doc_type, doc_id: m.doc_id, doc_no: m.doc_no || null });
}
export const unmove = (c, doc_type, doc_id) => c.db.prepare('DELETE FROM yj_stock_moves WHERE doc_type=? AND doc_id=?').bind(doc_type, doc_id);
// stockByStage(db, upto?) -> { grey, mill, rfd, finish, jobber, sample, sold, weaver_return, shortage, adjust } in mtr x 100 (in minus out of each stage)
export async function stockByStage(db, upto) {
  const a = upto ? [upto] : [], w = upto ? ' WHERE date<=?' : '';
  const rows = await all(db, `SELECT stage, SUM(m) AS m FROM (SELECT to_stage AS stage, mtr AS m FROM yj_stock_moves${w} UNION ALL SELECT from_stage, -mtr FROM yj_stock_moves WHERE from_stage IS NOT NULL${upto ? ' AND date<=?' : ''}) GROUP BY stage`, ...a, ...a);
  const out = Object.fromEntries(STAGES.map(s => [s, 0])); for (const r of rows) out[r.stage] = r.m; return out;
}
// costItem(c, { date, ref_type, ref_id, kind, amount, src_type, src_id, note }) -> statement (amount negative for a debit note)
export const costItem = (c, x) => ins(c, 'yj_cost_items', { id: newId('ci'), date: x.date, ref_type: x.ref_type, ref_id: x.ref_id, kind: x.kind, amount: x.amount, src_type: x.src_type || null, src_id: x.src_id || null, note: x.note || null });
export const uncost = (c, src_type, src_id) => c.db.prepare('DELETE FROM yj_cost_items WHERE src_type=? AND src_id=?').bind(src_type, src_id);

/* ---------- mill / job challans: ONE summary used by every screen and report ----------
   millSummary(db, { id, status, mill_id, from, to }) -> rows of yj_mill_challans (not cancelled) plus:
     mill_name, quality_name, process_name, received_mtr, receipts, balance_mtr, short_mtr, short_bp, allowed_mtr, excess_mtr, dn_amount, over, days
   sent_mtr is the sum of the challan's items. Shortage figures are null until the challan is closed. */
export async function millSummary(db, o = {}) {
  const w = ['c.cancelled=0'], a = [];
  if (o.id) { w.push('c.id=?'); a.push(o.id); } if (o.status) { w.push('c.status=?'); a.push(o.status); } if (o.mill_id) { w.push('c.mill_id=?'); a.push(o.mill_id); }
  if (o.from) { w.push('c.date>=?'); a.push(o.from); } if (o.to) { w.push('c.date<=?'); a.push(o.to); } if (o.open) w.push("c.status<>'closed'");
  const rows = await all(db, `SELECT c.*, p.name AS mill_name, q.name AS quality_name, pr.name AS process_name,
      (SELECT COALESCE(SUM(i.mtr),0) FROM yj_mill_challan_items i WHERE i.challan_id=c.id) AS items_mtr,
      (SELECT COALESCE(SUM(r.received_mtr),0) FROM yj_rfd_receipts r WHERE r.challan_id=c.id AND r.cancelled=0) AS received_mtr,
      (SELECT COUNT(*) FROM yj_rfd_receipts r WHERE r.challan_id=c.id AND r.cancelled=0) AS receipts
    FROM yj_mill_challans c LEFT JOIN yj_parties p ON p.id=c.mill_id LEFT JOIN yj_qualities q ON q.id=c.quality_id LEFT JOIN yj_processes pr ON pr.id=c.process_id
    WHERE ${w.join(' AND ')} ORDER BY c.date DESC, c.challan_no DESC`, ...a);
  const t = today();
  return rows.map(r => { const sent = r.items_mtr, s = calc.shortage({ sentMtr: sent, receivedMtr: r.received_mtr, allowedBp: r.allowed_shortage_bp, sentValue: r.grey_value, closed: r.status === 'closed' });
    return { ...r, sent_mtr: sent, balance_mtr: s.balanceMtr, short_mtr: s.shortMtr, short_bp: s.shortBp, allowed_mtr: s.allowedMtr, excess_mtr: s.excessMtr, dn_amount: s.dnAmount, over: s.over ? 1 : 0, days: calc.daysBetween(r.date, r.closed_date || t) }; });
}
// jobSummary(db, { id, status, jobber_id, from, to, open }) -> same idea for yj_job_challans (jobber_name, process_name, received_mtr, balance_mtr, short_*, dn_amount, days)
export async function jobSummary(db, o = {}) {
  const w = ['c.cancelled=0'], a = [];
  if (o.id) { w.push('c.id=?'); a.push(o.id); } if (o.status) { w.push('c.status=?'); a.push(o.status); } if (o.jobber_id) { w.push('c.jobber_id=?'); a.push(o.jobber_id); }
  if (o.from) { w.push('c.date>=?'); a.push(o.from); } if (o.to) { w.push('c.date<=?'); a.push(o.to); } if (o.open) w.push("c.status<>'closed'");
  const rows = await all(db, `SELECT c.*, p.name AS jobber_name, pr.name AS process_name, d.design_no AS design_no,
      (SELECT COALESCE(SUM(i.mtr),0) FROM yj_job_challan_items i WHERE i.challan_id=c.id) AS items_mtr,
      (SELECT COALESCE(SUM(r.received_mtr),0) FROM yj_job_receipts r WHERE r.challan_id=c.id AND r.cancelled=0) AS received_mtr,
      (SELECT COUNT(*) FROM yj_job_receipts r WHERE r.challan_id=c.id AND r.cancelled=0) AS receipts
    FROM yj_job_challans c LEFT JOIN yj_parties p ON p.id=c.jobber_id LEFT JOIN yj_processes pr ON pr.id=c.process_id LEFT JOIN yj_designs d ON d.id=c.design_id
    WHERE ${w.join(' AND ')} ORDER BY c.date DESC, c.challan_no DESC`, ...a);
  const t = today();
  return rows.map(r => { const sent = r.items_mtr, s = calc.shortage({ sentMtr: sent, receivedMtr: r.received_mtr, allowedBp: r.allowed_shortage_bp, sentValue: r.sent_value, closed: r.status === 'closed' });
    return { ...r, sent_mtr: sent, balance_mtr: s.balanceMtr, short_mtr: s.shortMtr, short_bp: s.shortBp, allowed_mtr: s.allowedMtr, excess_mtr: s.excessMtr, dn_amount: s.dnAmount, over: s.over ? 1 : 0, days: calc.daysBetween(r.date, r.closed_date || t) }; });
}
/* millCost(db, challanId) -> { greyValue, charges, debitNotes, goodMtr, rate } : finish cost per metre of a mill challan.
   charges / debitNotes come from yj_cost_items (ref mill_challan + its grey lots); goodMtr = received metres, or checked metres of the
   rolls once they are checked (grades fresh / second / cut count as good, damage does not). */
export async function millCost(db, challanId) {
  const ch = await first(db, 'SELECT grey_value FROM yj_mill_challans WHERE id=?', challanId); if (!ch) return { greyValue: 0, charges: 0, debitNotes: 0, goodMtr: 0, rate: 0 };
  const ci = await first(db, "SELECT COALESCE(SUM(CASE WHEN amount>0 THEN amount ELSE 0 END),0) AS plus, COALESCE(SUM(CASE WHEN amount<0 THEN -amount ELSE 0 END),0) AS minus FROM yj_cost_items WHERE ref_type='mill_challan' AND ref_id=?", challanId);
  const g = await first(db, "SELECT COALESCE(SUM(CASE WHEN grade='damage' THEN 0 ELSE mtr END),0) AS good FROM yj_rolls WHERE mill_challan_id=? AND src_type='rfd' AND status<>'gone'", challanId);
  const o = { greyValue: ch.grey_value, charges: ci.plus, debitNotes: ci.minus, goodMtr: g.good };
  return { ...o, rate: calc.finishCostRate(o) };
}

/* ---------- bills (open items) and allocations ----------
   bill(c, { side: 'R'|'P', party_id, doc_type, doc_id, doc_no, doc_date, credit_days, amount, interest_bp, broker_id, itc, due_date? }) -> { id, stmt }
   alloc(c, { bill_id, date, kind, amount, src_type, src_id, src_no }) -> statement   (kind: payment | discount | rate_diff | tds | credit_note | debit_note | write_off)
   unalloc(c, src_type, src_id) -> statement (removes what that voucher / note adjusted)     cancelBill(c, doc_type, doc_id) -> statement */
export function bill(c, b) {
  if (!['R', 'P'].includes(b.side) || !b.party_id || !b.doc_type || !b.doc_no || !calc.isDate(b.doc_date)) throw new Error('bill(): side, party_id, doc_type, doc_no, doc_date are needed');
  if (!Number.isSafeInteger(b.amount)) throw new Error('bill(): amount must be whole paise');
  const id = b.id || newId('bl'), cd = b.credit_days | 0;
  return { id, stmt: ins(c, 'yj_bills', { id, side: b.side, party_id: b.party_id, doc_type: b.doc_type, doc_id: b.doc_id || null, doc_no: b.doc_no, doc_date: b.doc_date, credit_days: cd, due_date: b.due_date || calc.dueDate(b.doc_date, cd), amount: b.amount, interest_bp: b.interest_bp | 0, broker_id: b.broker_id || null, itc: b.itc | 0 }) };
}
export function alloc(c, a) {
  if (!a.bill_id || !calc.isDate(a.date) || !a.kind || !a.src_type || !a.src_id) throw new Error('alloc(): bill_id, date, kind, src_type, src_id are needed');
  if (!Number.isSafeInteger(a.amount) || a.amount <= 0) throw err(400, 'Adjusted amount must be more than zero');
  return ins(c, 'yj_allocs', { id: newId('al'), bill_id: a.bill_id, date: a.date, kind: a.kind, amount: a.amount, src_type: a.src_type, src_id: a.src_id, src_no: a.src_no || null });
}
export const unalloc = (c, src_type, src_id) => c.db.prepare('DELETE FROM yj_allocs WHERE src_type=? AND src_id=?').bind(src_type, src_id);
export const cancelBill = (c, doc_type, doc_id) => c.db.prepare('UPDATE yj_bills SET cancelled=1, updated_by=?, updated_at=? WHERE doc_type=? AND doc_id=?').bind(c.u.id, c.now, doc_type, doc_id);
/* outstanding(db, { side, party_id, broker_id, asOn, overdueOnly, all, bill_ids }) -> bill rows, each with:
     party_name, broker_name, city, phone, paid (sum of allocations up to asOn), pending, days (since bill date), over_days (days after due date; 0 if not due),
     interest (till asOn, with part payments), bucket ('0-30' | '31-60' | '61-90' | '90+' by days over due), msme, msme_agreement
   Only bills with pending > 0 unless all: true. The ONE source for Outstanding, Dashboard, Interest, MSME, reminders, cash-flow. */
export async function outstanding(db, o = {}) {
  const asOn = o.asOn || today(), w = ['b.cancelled=0', 'b.doc_date<=?'], a = [asOn];
  if (o.side) { w.push('b.side=?'); a.push(o.side); } if (o.party_id) { w.push('b.party_id=?'); a.push(o.party_id); } if (o.broker_id) { w.push('b.broker_id=?'); a.push(o.broker_id); }
  if (o.bill_ids) { w.push('b.id IN (SELECT value FROM json_each(?))'); a.push(JSON.stringify(o.bill_ids)); }
  // the whole-company list reads the bills and every allocation together (one trip); for one party or chosen bills the allocations
  // are read for those bills only, after the bills are known
  const whole = !(o.party_id || o.bill_ids);
  const [bills, every] = await Promise.all([all(db, `SELECT b.*, p.name AS party_name, p.city AS city, p.phone AS phone, p.msme AS msme, p.msme_agreement AS msme_agreement, p.interest_on AS interest_on, br.name AS broker_name
    FROM yj_bills b LEFT JOIN yj_parties p ON p.id=b.party_id LEFT JOIN yj_parties br ON br.id=b.broker_id WHERE ${w.join(' AND ')} ORDER BY b.due_date, b.doc_date, b.doc_no`, ...a),
    whole ? all(db, 'SELECT bill_id, date, amount, kind FROM yj_allocs WHERE date<=?', asOn) : null]);
  if (!bills.length) return [];
  const al = whole ? every : await allIn(db, 'SELECT bill_id, date, amount, kind FROM yj_allocs WHERE date<=? AND bill_id IN (??)', bills.map(b => b.id), asOn);
  const by = new Map(); for (const x of al) { if (!by.has(x.bill_id)) by.set(x.bill_id, []); by.get(x.bill_id).push(x); }
  const out = [];
  for (const b of bills) {
    const pays = by.get(b.id) || [], paid = pays.reduce((s, x) => s + x.amount, 0), pending = b.amount - paid;
    if (!o.all && pending <= 0) continue;
    const over = Math.max(0, calc.daysBetween(b.due_date, asOn));
    if (o.overdueOnly && !(over > 0 && pending > 0)) continue;
    const bi = b.side === 'R' && b.interest_bp > 0 && b.interest_on !== 0 ? calc.billInterest({ amount: b.amount, dueDate: b.due_date, monthlyBp: b.interest_bp, payments: pays, asOn }) : { interest: 0 };
    out.push({ ...b, paid, pending, days: calc.daysBetween(b.doc_date, asOn), over_days: pending > 0 ? over : 0, interest: bi.interest, bucket: calc.ageBucket(pending > 0 ? over : 0), allocs: o.withAllocs ? pays : undefined });
  }
  return out;
}
// billPending(db, billId) -> pending paise of one bill today (0 when missing / cancelled)
export async function billPending(db, billId) { const r = await first(db, 'SELECT b.amount - COALESCE((SELECT SUM(amount) FROM yj_allocs a WHERE a.bill_id=b.id),0) AS p FROM yj_bills b WHERE b.id=? AND b.cancelled=0', billId); return r ? r.p : 0; }
/* creditCheck(c, partyId, addAmount = 0, date) -> { ok, mode: 'warn'|'block', limit, used, over_limit, overdue, reasons: [text] }
   ok is false when the credit limit would be crossed or a bill is beyond dhara. mode comes from the setting credit_limit_mode:
   'block' -> the caller must refuse to save; 'warn' -> save, and show the reasons. */
export async function creditCheck(c, partyId, addAmount = 0, date) {
  const s = await c.settings(), p = await first(c.db, 'SELECT credit_limit, name FROM yj_parties WHERE id=?', partyId);
  const rows = await outstanding(c.db, { side: 'R', party_id: partyId, asOn: date || today() });
  const used = rows.reduce((t, r) => t + r.pending, 0), overdue = rows.filter(r => r.over_days > 0 && r.doc_type !== 'interest_note').reduce((t, r) => t + r.pending, 0), reasons = [];   // an interest debit note is never an overdue bill
  const limit = p ? p.credit_limit : 0, over_limit = limit > 0 && used + addAmount > limit;
  if (over_limit) reasons.push('Credit limit Rs ' + calc.fmtRs(limit) + ' is crossed: outstanding Rs ' + calc.fmtRs(used) + (addAmount ? ' + this Rs ' + calc.fmtRs(addAmount) : ''));
  if (overdue > 0) reasons.push('Rs ' + calc.fmtRs(overdue) + ' is overdue beyond dhara');
  return { ok: !reasons.length, mode: s.credit_limit_mode === 'block' ? 'block' : 'warn', limit, used, over_limit, overdue, reasons };
}

/* ---------- TDS ----------
   tdsFor(c, { party_id, section, base, date, exclude_src_id }) -> { applies, section, bp, amount, rule, kind, year_before, pan }
   Looks up the rule (yj_tax_rules, latest from_date <= date), the party's kind (individual / other) and this year's earlier base.
   tdsEntry(c, { date, direction, section, party_id, pan, base, rate_bp, amount, src_type, src_id, doc_no }) -> statement */
export async function tdsFor(c, o) {
  // speed: the same readings as before, sent together where one does not need the other (party + rule of a given section; then
  // the rule of the party's own section + the year's earlier base). Nothing is worked out differently.
  const ruleOf = sec => first(c.db, "SELECT * FROM yj_tax_rules WHERE kind='tds' AND code=? AND active=1 AND (from_date IS NULL OR from_date<=?) ORDER BY from_date DESC LIMIT 1", sec, o.date);
  const [p, given] = await Promise.all([first(c.db, 'SELECT pan, gstin, tds_kind, tds_section FROM yj_parties WHERE id=?', o.party_id), o.section ? ruleOf(o.section) : null]);
  const section = o.section || (p && p.tds_section) || '';
  if (!section) return { applies: false, section: '', bp: 0, amount: 0, rule: null };
  if (o.section && !given) return { applies: false, section, bp: 0, amount: 0, rule: null };
  const [rule, ybv] = await Promise.all([o.section ? given : ruleOf(section), tdsYearBase(c, o.party_id, section, o.date, o.exclude_src_id || '', p)]);
  if (!rule) return { applies: false, section, bp: 0, amount: 0, rule: null };
  const pan = (p && (p.pan || calc.panOfGstin(p.gstin))) || '', kind = (p && p.tds_kind) || calc.tdsKindOfPan(pan);
  const yb = { b: ybv };
  const t = calc.tds({ base: o.base, rule, kind, yearBefore: yb.b });
  // YM13, Sec 206AA: no PAN (or one that is not a PAN) -> the higher of the section rate and the no-PAN rate (20%; 5% for 194Q / 194-O)
  const no_pan = !calc.validPan(pan);
  if (no_pan && t.applies) { const s = await c.settings(), floor = (/194-?[QO]/i.test(String(rule.code)) ? s.tds_no_pan_194q_bp : s.tds_no_pan_bp) | 0; if (floor > t.bp) { t.bp = floor; t.amount = calc.pctOf(t.on, floor); } }
  return { ...t, section, rule, kind, year_before: yb.b, pan, no_pan };
}
/* The base of earlier bills of the party in this financial year FOR THIS SECTION, up to the date (YM13): never the other sections,
   never a bill dated later. Purchase bills by their type (grey / raw material = the purchase section; mill / jobber = the party's
   section or the job section; a bill that stored its own section keeps it), expense vouchers entered with this section, and for
   the brokerage section the commission on the broker's invoices (less what sales returns took back). Debit notes are NOT taken
   off (the safe side: TDS is never under-deducted because of a note). exclude = the document being saved or edited. */
async function tdsYearBase(c, partyId, section, date, exclude, p) {
  const s = await c.settings(), [fa, fb] = calc.fyRange(date), upto = date < fb ? date : fb;
  const secOf = b => b.tds_section || (['grey', 'rm'].includes(b.type) ? s.tds_purchase_section : ['mill', 'jobber'].includes(b.type) ? ((p && p.tds_section) || s.tds_job_section) : '');
  const brk = section === s.tds_brokerage_section;   // (the readings go together: one trip)
  const [bills, exp, bro, rev] = await Promise.all([
    all(c.db, 'SELECT type, tds_section, taxable FROM yj_purchase_bills WHERE party_id=? AND cancelled=0 AND bill_date>=? AND bill_date<=? AND id<>?', partyId, fa, upto, exclude),
    first(c.db, "SELECT COALESCE(SUM(taxable),0) AS v FROM yj_vouchers WHERE vtype='expense' AND status='posted' AND party_id=? AND tds_section=? AND date>=? AND date<=? AND id<>?", partyId, section, fa, upto, exclude),
    brk ? first(c.db, "SELECT COALESCE(SUM(brokerage),0) AS v FROM yj_invoices WHERE broker_id=? AND status<>'cancelled' AND date>=? AND date<=? AND id<>?", partyId, fa, upto, exclude) : null,
    brk ? first(c.db, 'SELECT COALESCE(SUM(r.brokerage_rev),0) AS v FROM yj_credit_note_broker r JOIN yj_credit_notes n ON n.id=r.cn_id WHERE r.broker_id=? AND n.cancelled=0 AND n.date>=? AND n.date<=? AND r.invoice_id<>?', partyId, fa, upto, exclude) : null]);
  let base = bills.filter(b => secOf(b) === section).reduce((t, b) => t + b.taxable, 0);
  base += exp.v;
  if (brk) { base += bro.v; base -= rev.v; }
  return Math.max(0, base);
}
export const tdsEntry = (c, t) => ins(c, 'yj_tds_entries', { id: newId('td'), date: t.date, fy: calc.fyOf(t.date), direction: t.direction || 'payable', section: t.section, party_id: t.party_id, pan: t.pan || null, base: t.base, rate_bp: t.rate_bp, amount: t.amount, src_type: t.src_type, src_id: t.src_id, doc_no: t.doc_no || null });
export const untds = (c, src_type, src_id) => c.db.prepare('DELETE FROM yj_tds_entries WHERE src_type=? AND src_id=?').bind(src_type, src_id);
// F19-003: TDS already paid in a deposited challan cannot be removed by cancelling or editing the entry (the challan would no longer match the register).
export const tdsInChallan = async (db, src_type, src_id) => {
  const r = await first(db, 'SELECT COUNT(*) AS n FROM yj_tds_entries WHERE src_type=? AND src_id=? AND tds_challan_id IS NOT NULL', src_type, src_id);
  if (r && r.n > 0) throw err(409, 'The TDS on this entry is already in a deposited TDS challan. Cancel that challan first');
};

/* ---------- GST of interest debit notes ----------
   Interest on late payment is part of the value of supply (CGST Act Sec 15(2)(d)): it is taxed at the rate of the goods it is for.
   interestGstPlan(c, partyId, picks): picks = [{ bill_id, interest }] -> { rates: [{ gst_bp, taxable, cgst, sgst, igst }], cgst, sgst, igst, gst, gst_bp }
     Each bill's interest is split over the GST rates of its invoice, pro rata to the taxable value of each rate. A bill that is not
     an invoice (opening bill, returned cheque ...) or an invoice with no lines uses the setting interest_gst_bp (the fallback).
     gst_bp = the one rate, or null when there is more than one.
   interestNoteTax(db, notes): notes = rows of yj_interest_notes -> Map id -> { rates, cgst, sgst, igst, gst }: the tax the note was made
     with (yj_interest_note_tax). A note made before 26-Dec-2026 has no rows there: its tax is what its ledger lines say. Never the setting. */
export async function interestGstPlan(c, partyId, picks) {
  const s = await c.settings(), fallback = s.interest_gst_bp | 0, by = new Map();
  const add = (bp, v) => { if (v) by.set(bp, (by.get(bp) || 0) + v); };
  const bills = picks.length ? await allIn(c.db, "SELECT id, doc_type, doc_id FROM yj_bills WHERE id IN (??)", picks.map(x => x.bill_id)) : [];
  const invOf = new Map(bills.filter(b => b.doc_type === 'invoice' && b.doc_id).map(b => [b.id, b.doc_id]));
  const lines = invOf.size ? await allIn(c.db, 'SELECT invoice_id, gst_bp, SUM(amount) AS taxable FROM yj_invoice_lines WHERE invoice_id IN (??) GROUP BY invoice_id, gst_bp ORDER BY invoice_id, gst_bp', [...invOf.values()]) : [];
  const mix = new Map(); for (const l of lines) { if (!(l.taxable > 0)) continue; if (!mix.has(l.invoice_id)) mix.set(l.invoice_id, []); mix.get(l.invoice_id).push(l); }
  for (const x of picks) {
    const m = mix.get(invOf.get(x.bill_id));
    if (!m) { add(fallback, x.interest); continue; }
    const W = m.reduce((t, l) => t + l.taxable, 0); let used = 0;
    m.forEach((l, i) => { const v = i === m.length - 1 ? x.interest - used : calc.mulDiv(x.interest, l.taxable, W); used += v; add(l.gst_bp, v); });
  }
  const rates = [];
  for (const bp of [...by.keys()].sort((a, b) => a - b)) { const g = await gstFor(c, partyId, by.get(bp), bp); rates.push({ gst_bp: bp, taxable: by.get(bp), cgst: g.cgst, sgst: g.sgst, igst: g.igst }); }
  const t = k => rates.reduce((q, r) => q + r[k], 0), cgst = t('cgst'), sgst = t('sgst'), igst = t('igst');
  return { rates, cgst, sgst, igst, gst: cgst + sgst + igst, gst_bp: rates.length === 1 ? rates[0].gst_bp : rates.length ? null : fallback };
}
export async function interestNoteTax(db, notes) {
  const out = new Map(), ids = notes.map(n => n.id);
  if (!ids.length) return out;
  const stored = await allIn(db, 'SELECT note_id, gst_bp, taxable, cgst, sgst, igst FROM yj_interest_note_tax WHERE note_id IN (??) ORDER BY gst_bp', ids);
  const st = new Map(); for (const r of stored) { if (!st.has(r.note_id)) st.set(r.note_id, []); st.get(r.note_id).push({ gst_bp: r.gst_bp, taxable: r.taxable, cgst: r.cgst, sgst: r.sgst, igst: r.igst }); }
  const old = ids.filter(id => !st.has(id));
  const gl = old.length ? await allIn(db, `SELECT src_id, ledger_id, COALESCE(SUM(cr),0) - COALESCE(SUM(dr),0) AS v FROM yj_gl WHERE src_type='interest_note' AND ledger_id IN ('${LED.CGST_OUT}','${LED.SGST_OUT}','${LED.IGST_OUT}') AND src_id IN (??) GROUP BY src_id, ledger_id`, old) : [];
  const g = new Map(); for (const r of gl) { const x = g.get(r.src_id) || { cgst: 0, sgst: 0, igst: 0 }; x[r.ledger_id === LED.CGST_OUT ? 'cgst' : r.ledger_id === LED.SGST_OUT ? 'sgst' : 'igst'] += r.v; g.set(r.src_id, x); }
  for (const n of notes) {
    let rates = st.get(n.id);
    if (!rates) { const x = g.get(n.id) || { cgst: 0, sgst: 0, igst: 0 }, tax = x.cgst + x.sgst + x.igst; rates = [{ gst_bp: n.amount > 0 ? Math.round((tax * 10000) / n.amount) : 0, taxable: n.amount, ...x }]; }
    const t = k => rates.reduce((q, r) => q + r[k], 0), cgst = t('cgst'), sgst = t('sgst'), igst = t('igst');
    out.set(n.id, { rates, cgst, sgst, igst, gst: cgst + sgst + igst });
  }
  return out;
}

/* ---------- small shared reads ---------- */
// F03-005: the seller's state decides IGST or CGST+SGST. An empty company state is refused, not taken as Gujarat ('24').
export const sellerState = co => { if (!co || !co.state_code) throw err(400, 'Set the company state in Settings before you make a bill, invoice or credit note (the GST split needs it).'); return co.state_code; };
export const company = db => first(db, "SELECT * FROM yj_company WHERE id='YJ'");
export const party = (db, id) => first(db, 'SELECT * FROM yj_parties WHERE id=?', id);
export const ROLE_COL = { customer: 'is_customer', weaver: 'is_weaver', mill: 'is_mill', jobber: 'is_jobber', broker: 'is_broker', transport: 'is_transport', supplier: 'is_supplier' };
export const rolesOf = p => Object.keys(ROLE_COL).filter(r => p[ROLE_COL[r]]);
// gstFor(c, partyId, taxable, gstBp) -> { cgst, sgst, igst, tax, inter } using the company state and the party state
export async function gstFor(c, partyId, taxable, gstBp) { const [co, p] = await Promise.all([company(c.db), party(c.db, partyId)]); return calc.gstSplit({ taxable, gstBp, fromState: sellerState(co), toState: (p && (p.state_code || calc.stateOfGstin(p.gstin))) || sellerState(co) }); }
// saveFile(c, { name, mime, data (base64 or data: URL), ref_type, ref_id }) -> { id, stmt }
export function saveFile(c, f) { let d = String(f.data || ''), mime = f.mime || ''; const m = /^data:([^;,]+);base64,/.exec(d); if (m) { mime = mime || m[1]; d = d.slice(m[0].length); } if (!d) throw err(400, 'File is empty'); if (d.length > 1900000) throw err(400, 'File is too big (max about 1.4 MB). Take a smaller photo or scan.'); if (!/^[A-Za-z0-9+/=\s]+$/.test(d)) throw err(400, 'File is not valid'); { const clean = d.replace(/\s/g, ''); let ok = clean.length % 4 !== 1; if (ok) try { atob(clean); } catch (e) { ok = false; } if (!ok) throw err(400, 'File is not valid'); } const id = newId('f'); return { id, stmt: ins(c, 'yj_files', { id, name: String(f.name || 'file').slice(0, 120), mime: mime.slice(0, 80), size: Math.floor(d.length * 3 / 4), data: d, ref_type: f.ref_type || null, ref_id: f.ref_id || null }) }; }
