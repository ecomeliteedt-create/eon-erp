/* YJ router: everything under /api/yj/*. Called by the EON API (functions/api/[[path]].js) after it has checked the sign-in.
   Needs: the Yamuna Ji company on the user (admins always), and the YJ database (binding YJ_DB).
   Without YJ_DB every route answers a clean 503 and the rest of EON is not touched. */
import { AREAS } from './areas.js';
import { YJR, RULES, refuse, has, fileScreens } from './perm.js';
import { fastDb } from './fastdb.js';
import { YjError, failJson, json, err, all, first, batch, ensureSeed, getSettings, settingsOf, peekNo, saveFile, mustGet, calc, ROLES, rolesOf, V, upd, audit, canMoney } from './core.js';

/* ---- what Search looks in. roles: the same people who may open that list (none = everyone in the company) ---- */
const NOT_GODOWN = ['owner', 'accountant', 'sales', 'viewer'], BOOKS = ['owner', 'accountant', 'viewer'], LIVE = 't.cancelled=0';
const SEARCH = [
  { type: 'Sales order', route: 'sales/orders', table: 'yj_sales_orders', no: 'order_no', party: 'customer_id', where: "t.status<>'cancelled'" },
  { type: 'Sale challan', route: 'sales/challans', table: 'yj_sale_challans', no: 'challan_no', party: 'customer_id', where: LIVE },
  { type: 'Invoice', route: 'sales/invoices', table: 'yj_invoices', no: 'invoice_no', party: 'customer_id', where: "t.status<>'cancelled'", roles: NOT_GODOWN },
  { type: 'Credit note', route: 'sales/returns', table: 'yj_credit_notes', no: 'cn_no', party: 'customer_id', where: LIVE, roles: NOT_GODOWN },
  { type: 'Grey lot', route: 'fabric/grey', table: 'yj_grey_lots', no: 'lot_no', also: ['challan_no'], party: 'weaver_id', where: LIVE },
  { type: 'Mill challan', route: 'fabric/mill', table: 'yj_mill_challans', no: 'challan_no', party: 'mill_id', where: LIVE },
  { type: 'Job challan', route: 'job/out', table: 'yj_job_challans', no: 'challan_no', party: 'jobber_id', where: LIVE },
  { type: 'Grey return', route: 'purchase/returns', table: 'yj_debit_notes', no: 'dn_no', party: 'party_id', where: "t.cancelled=0 AND t.kind='grey_return'" },
  { type: 'Weaver bill', route: 'purchase/bills', tab: 'entered', table: 'yj_purchase_bills', no: 'bill_no', date: 'bill_date', party: 'party_id', where: "t.cancelled=0 AND t.type='grey'", roles: NOT_GODOWN },
  { type: 'Mill bill', route: 'fabric/mill-bills', table: 'yj_purchase_bills', no: 'bill_no', date: 'bill_date', party: 'party_id', where: "t.cancelled=0 AND t.type='mill'", roles: NOT_GODOWN },
  { type: 'Jobber bill', route: 'job/bills', table: 'yj_purchase_bills', no: 'bill_no', date: 'bill_date', party: 'party_id', where: "t.cancelled=0 AND t.type='jobber'", roles: NOT_GODOWN },
  { type: 'Receipt', route: 'finance/receipts', table: 'yj_vouchers', no: 'voucher_no', party: 'party_id', where: "t.status<>'cancelled' AND t.vtype='receipt'", roles: NOT_GODOWN },
  { type: 'Payment', route: 'finance/payments', table: 'yj_vouchers', no: 'voucher_no', party: 'party_id', where: "t.status<>'cancelled' AND t.vtype='payment'", roles: NOT_GODOWN },
  { type: 'Voucher', route: 'finance/vouchers', table: 'yj_vouchers', no: 'voucher_no', party: 'party_id', where: "t.status<>'cancelled' AND t.vtype IN ('journal','contra','expense')", roles: BOOKS }
];

/* ---- core routes (owned by the foundation) ---- */
const lite = (db, t, cols, order) => all(db, `SELECT ${cols} FROM ${t} ORDER BY ${order}`);
const coreRoutes = [
  // boot: who am I + the small lists every screen needs for its pickers (one call when the company opens; YJ.boot on the client)
  ['GET', 'boot', async c => {
    const db = c.db;
    const [company, parties, qualities, colours, designs, processes, godowns, racks, banks, ledgers, groups, settings] = await Promise.all([
      first(db, "SELECT * FROM yj_company WHERE id='YJ'"),
      lite(db, 'yj_parties', 'id, name, is_customer, is_weaver, is_mill, is_jobber, is_broker, is_transport, is_supplier, gstin, city, state_code, phone, credit_days, interest_on, interest_bp, credit_limit, broker_id, brokerage_bp, msme, tds_section, allowed_shortage_bp, active', 'name'),
      lite(db, 'yj_qualities', 'id, name, width, hsn, gst_bp, unit, active', 'name'),
      lite(db, 'yj_colours', 'id, name, active', 'name'),
      lite(db, 'yj_designs', 'id, design_no, name, active', 'design_no'),
      lite(db, 'yj_processes', 'id, name, for_type, rate, hsn, gst_bp, active', 'name'),
      lite(db, 'yj_godowns', 'id, name, active', 'name'),
      lite(db, 'yj_racks', 'id, godown_id, name, active', 'name'),
      lite(db, 'yj_banks', 'id, bank_name, ac_no, ifsc, branch, on_invoice, ledger_id, active', 'bank_name'),
      lite(db, 'yj_ledgers', 'id, name, group_id, kind, system, active', 'name'),
      lite(db, 'yj_ledger_groups', 'id, name, parent_id, nature', 'sort, name'),
      c.settings()]);
    // YJR-04: Admin Panel shows when each person was last seen: stamped when the app opens (at most every 5 minutes)
    await db.prepare('UPDATE yj_users SET last_seen=? WHERE op=? AND (last_seen IS NULL OR last_seen < ?)').bind(c.now, c.u.op || '', c.now - 300000).run();
    const money = c.u.role !== 'godown', perm = c.u.perm;
    // with screen rights: the pickers' lists stay, but bank accounts and ledger heads only reach the screens that use them
    const books = !perm || (perm.money && has(perm, Object.keys(perm.s).filter(k => /^(finance|sales|settings|reports)\//.test(k))));
    const none = perm && !Object.keys(perm.s).length;
    return { user: { id: c.u.id, name: c.u.name, role: c.u.role, money, write: perm ? Object.values(perm.s).some(v => /[aed]/.test(v)) : c.u.role !== 'viewer', ...(perm ? { perm: perm.s } : {}) }, today: c.today, fy: calc.fyOf(c.today), company,
      parties: parties.map(p => ({ ...p, roles: rolesOf(p), ...(money ? {} : { credit_limit: undefined, interest_bp: undefined, brokerage_bp: undefined }) })), qualities, colours, designs, processes: money ? processes : processes.map(p => ({ ...p, rate: undefined })),
      godowns, racks, banks: books && money ? banks : [], ledgers: books ? ledgers : [], groups: books ? groups : [], settings,
      ...(none ? { company: company && { name: company.name, code: company.code, city: company.city }, parties: [], qualities: [], colours: [], designs: [], processes: [], godowns: [], racks: [], banks: [], ledgers: [], groups: [], settings: {} } : {}) };
  }],
  // search: documents by their number (never amounts); parties and screens are matched in the client from boot
  ['GET', 'search', async c => {
    const q = V.str(c.q, 'q', { max: 60 }).trim();
    if (q.length < 2) return { rows: [] };
    const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%', role = c.u.role, rows = [];
    for (const d of SEARCH) {
      if (c.u.perm ? !has(c.u.perm, [d.route]) : d.roles && !d.roles.includes(role)) continue;
      const cols = [d.no, ...(d.also || [])];
      const found = await all(c.db, `SELECT t.${d.no} AS no, t.${d.date || 'date'} AS date, p.name AS party FROM ${d.table} t LEFT JOIN yj_parties p ON p.id=t.${d.party}
        WHERE ${d.where} AND (${cols.map(k => `t.${k} LIKE ? ESCAPE '\\'`).join(' OR ')}) ORDER BY t.${d.date || 'date'} DESC LIMIT 5`, ...cols.map(() => like));
      for (const r of found) rows.push({ type: d.type, route: d.route, tab: d.tab, no: r.no, date: r.date, party: r.party || '' });
    }
    return { rows: rows.slice(0, 30) };
  }],
  // ping: nothing but the stamp every answer carries (who and what rights). The open screen asks it now and then, so that a change of
  // rights is seen soon and screens seen before may be shown at once (public/js/yj/ui.js). No table is read by the handler.
  ['GET', 'ping', async () => ({ ok: true })],
  ['GET', 'next-no', async c => ({ no: await peekNo(c.db, V.str(c.q, 'key', { req: true }), V.date(c.q, 'date') || c.today) })],
  // files: POST { name, mime, data (base64 or data: URL), ref_type, ref_id } -> { id } ; GET files/:id -> the file itself
  ['POST', 'files', async c => { const f = saveFile(c, c.body); await batch(c.db, [f.stmt]); return { id: f.id }; }],
  ['GET', 'files/:id', async c => {
    const f = await mustGet(c.db, 'yj_files', c.p.id, 'File');
    if (c.u.perm && !has(c.u.perm, fileScreens(f.ref_type))) throw err(403, 'Your role has no right to see this file');
    // YJR-02: a scan of a bill shows its amounts: only with the money right (same as the bill itself)
    if (['purchase_bill', 'mill_bill'].includes(f.ref_type) && !canMoney(c.u)) throw err(403, 'Your role cannot see amounts: this scan shows them');
    let bin; try { bin = Uint8Array.from(atob(String(f.data || '').replace(/\s/g, '')), ch => ch.charCodeAt(0)); } catch (e) { return failJson(422, 'This file is damaged and cannot be shown'); }
    const safe = /^(image\/(png|jpeg|webp|gif)|application\/pdf)$/.test(f.mime || '') ? f.mime : 'application/octet-stream';
    return new Response(bin, { headers: { 'content-type': safe, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-disposition': (safe === 'application/octet-stream' ? 'attachment' : 'inline') + '; filename="file"', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });
  }]
];

/* ---- route table: built once; a pattern claimed twice is a bug (tests/yj-core.test.mjs checks ROUTE_CLASHES is empty) ---- */
const compile = (area, r) => { const [m, p, h, o] = r; if (typeof m !== 'string' || typeof p !== 'string' || typeof h !== 'function') throw new Error('YJ area ' + area + ': a route must be [METHOD, path, handler, options?]'); const parts = p.split('/').filter(Boolean); return { area, m: m.toUpperCase(), p, parts, h, o: o || {}, shape: m.toUpperCase() + ' ' + parts.map(x => x[0] === ':' ? ':' : x).join('/') }; };
export const ROUTES = [...coreRoutes.map(r => compile('core', r)), ...AREAS.flatMap(([area, rs]) => (rs || []).map(r => compile(area, r)))];
export const ROUTE_CLASHES = (() => { const seen = new Map(), bad = []; for (const r of ROUTES) { if (seen.has(r.shape)) bad.push(r.shape + ' (' + seen.get(r.shape) + ' and ' + r.area + ')'); else seen.set(r.shape, r.area); } return bad; })();
function match(method, parts) {
  let pathHit = false;
  // exact words win over :params (so 'parties/import' beats 'parties/:id')
  const cands = ROUTES.filter(r => r.parts.length === parts.length && r.parts.every((x, i) => x[0] === ':' || x === parts[i])).sort((a, b) => a.parts.filter(x => x[0] === ':').length - b.parts.filter(x => x[0] === ':').length);
  for (const r of cands) { pathHit = true; if (r.m !== method) continue; const p = {}; r.parts.forEach((x, i) => { if (x[0] === ':') p[x.slice(1)] = parts[i]; }); return { r, p }; }
  return { pathHit };
}

// The YJ role of the signed-in EON user: yj_users row, else EON admin = owner, EON viewer = viewer, any other = viewer (YJ6-001: never accountant by default, accountant can write money).
// A role that has saved Yamuna Ji screen ticks (u.yj, Admin > Roles & rights) goes by those ticks instead (not Admins: they keep
// everything). perm = what the ticks give; role is then only used by the screens to leave rates out ('godown') or show them.
/* yjPreRead(db, op, withSettings): the person's Yamuna Ji row (and, for a GET, the settings) in ONE trip. The EON API starts it while it
   checks the sign-in in its own database, so the two trips run together. Nothing is decided here: yjRoute uses the answer only when
   it is for the same signed-in person, and does every check as before. */
export async function yjPreRead(db, op, withSettings) {
  const list = [db.prepare('SELECT role, active FROM yj_users WHERE op=?').bind(op)];
  if (withSettings) list.push(db.prepare('SELECT k, v FROM yj_settings'));
  const out = await db.batch(list);
  return { row: (out[0].results || [])[0] || null, settings: withSettings ? settingsOf(out[1].results || []) : null };
}
async function yjUser(db, u, pre) {
  const row = pre ? pre.row : await first(db, 'SELECT role, active FROM yj_users WHERE op=?', u.op || '');
  if (row && !row.active && u.level !== 'admin') return null;
  if (u.level !== 'admin' && u.yj) { const perm = YJR.effective(u.yj); return { id: u.id, op: u.op, name: u.name, level: u.level, role: perm.money ? 'accountant' : 'godown', perm }; }
  const role = u.level === 'admin' ? 'owner' : row && ROLES.includes(row.role) ? row.role : 'viewer';
  return { id: u.id, op: u.op, name: u.name, level: u.level, role };
}

const stampOf = y => { const t = [y.op, y.role, y.level, y.perm ? JSON.stringify(y.perm) : ''].join('|'); let h = 7; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) % 2147483647; return h.toString(36); };

/* u: the signed-in EON user ({ id, op, name, level, co }); inCompany: the EON company rule already worked out by the caller. */
export async function yjRoute(u, env, request, url, parts, inCompany, early) {
  try {
    if (!inCompany) return failJson(403, 'Not in the Yamuna Ji company');
    const method = request.method === 'HEAD' ? 'GET' : request.method, sub = parts.slice(1);
    const hit = match(method, sub);
    if (!hit.r) return hit.pathHit ? failJson(405, 'Wrong method for this address') : failJson(404, 'Unknown Yamuna Ji address');
    const db = env.YJ_DB;
    if (!db) return failJson(503, 'Yamuna Ji database is not connected yet (binding YJ_DB)');
    try { await ensureSeed(db); } catch (e) { if (/no such table/i.test(String(e && e.message))) return failJson(503, 'Yamuna Ji database is not set up yet (run yj/schema.sql)'); throw e; }
    const fdb = fastDb(db);
    // the early read is taken only when it was made for this very person (and it worked); otherwise the row is read now, as before
    const pre = early && early.op === (u.op || '') ? await early.read : null;
    const yu = await yjUser(fdb, u, pre);
    if (!yu) return failJson(403, 'Your Yamuna Ji access is switched off');
    const o = hit.r.o;
    if (yu.perm) { const why = refuse(yu.perm, method, hit.r.p); if (why) return failJson(403, why); }
    else {
      if (o.roles && !o.roles.includes(yu.role)) return failJson(403, 'Your role (' + yu.role + ') cannot do this');
      if (method !== 'GET' && yu.role === 'viewer') return failJson(403, 'Your role can only view');
    }
    let body = null;
    if (method !== 'GET') { try { body = await request.json(); } catch (e) { return failJson(400, 'Bad JSON'); } if (!body || typeof body !== 'object' || Array.isArray(body)) return failJson(400, 'Send a JSON object'); }
    let st = pre && pre.settings ? Promise.resolve(pre.settings) : null;
    const c = { env, db: fdb, u: yu, request, url, q: Object.fromEntries(url.searchParams), p: hit.p, body, now: Date.now(), today: calc.todayIST(), area: hit.r.area,
      settings: () => st || (st = getSettings(fdb)) };
    const out = await hit.r.h(c);
    const res = out instanceof Response ? out : json(out == null ? { ok: true } : out);
    res.headers.set('x-yj-stamp', stampOf(yu)); // who and what rights this answer was made for: the client drops saved screens when it changes
    return res;
  } catch (e) {
    if (e instanceof YjError) return failJson(e.status, e.message, e.extra);
    const msg = String(e && e.message || e);
    if (/UNIQUE constraint failed/i.test(msg)) return failJson(409, 'This number or name is already used (' + (msg.split(':').pop() || '').trim() + ')');
    if (/no such table/i.test(msg)) return failJson(503, 'Yamuna Ji database is not set up yet (run yj/schema.sql and yj/schema-*.sql)');
    console.error('yj error', request.method, url.pathname, e && (e.stack || e.message || e));
    return failJson(500, 'Server error');
  }
}
