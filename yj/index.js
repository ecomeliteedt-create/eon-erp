/* YJ router: everything under /api/yj/*. Called by the EON API (functions/api/[[path]].js) after it has checked the sign-in.
   Needs: the Yamuna Ji company on the user (admins always), and the YJ database (binding YJ_DB).
   Without YJ_DB every route answers a clean 503 and the rest of EON is not touched. */
import { AREAS } from './areas.js';
import { YjError, failJson, json, err, all, first, batch, ensureSeed, getSettings, peekNo, saveFile, mustGet, calc, ROLES, rolesOf, V, upd, audit } from './core.js';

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
    const money = c.u.role !== 'godown';
    return { user: { id: c.u.id, name: c.u.name, role: c.u.role, money, write: c.u.role !== 'viewer' }, today: c.today, fy: calc.fyOf(c.today), company,
      parties: parties.map(p => ({ ...p, roles: rolesOf(p), credit_limit: money ? p.credit_limit : undefined })), qualities, colours, designs, processes: money ? processes : processes.map(p => ({ ...p, rate: undefined })),
      godowns, racks, banks, ledgers, groups, settings };
  }],
  ['GET', 'next-no', async c => ({ no: await peekNo(c.db, V.str(c.q, 'key', { req: true }), V.date(c.q, 'date') || c.today) })],
  // files: POST { name, mime, data (base64 or data: URL), ref_type, ref_id } -> { id } ; GET files/:id -> the file itself
  ['POST', 'files', async c => { const f = saveFile(c, c.body); await batch(c.db, [f.stmt]); return { id: f.id }; }],
  ['GET', 'files/:id', async c => {
    const f = await mustGet(c.db, 'yj_files', c.p.id, 'File');
    const bin = Uint8Array.from(atob(f.data.replace(/\s/g, '')), ch => ch.charCodeAt(0));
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

// The YJ role of the signed-in EON user: yj_users row, else EON admin = owner, EON viewer = viewer, any other = accountant.
async function yjUser(db, u) {
  const row = await first(db, 'SELECT role, active FROM yj_users WHERE op=?', u.op || '');
  if (row && !row.active && u.level !== 'admin') return null;
  const role = u.level === 'admin' ? 'owner' : row && ROLES.includes(row.role) ? row.role : u.level === 'view' ? 'viewer' : 'accountant';
  return { id: u.id, op: u.op, name: u.name, level: u.level, role };
}

/* u: the signed-in EON user ({ id, op, name, level, co }); inCompany: the EON company rule already worked out by the caller. */
export async function yjRoute(u, env, request, url, parts, inCompany) {
  try {
    if (!inCompany) return failJson(403, 'Not in the Yamuna Ji company');
    const method = request.method === 'HEAD' ? 'GET' : request.method, sub = parts.slice(1);
    const hit = match(method, sub);
    if (!hit.r) return hit.pathHit ? failJson(405, 'Wrong method for this address') : failJson(404, 'Unknown Yamuna Ji address');
    const db = env.YJ_DB;
    if (!db) return failJson(503, 'Yamuna Ji database is not connected yet (binding YJ_DB)');
    try { await ensureSeed(db); } catch (e) { if (/no such table/i.test(String(e && e.message))) return failJson(503, 'Yamuna Ji database is not set up yet (run yj/schema.sql)'); throw e; }
    const yu = await yjUser(db, u);
    if (!yu) return failJson(403, 'Your Yamuna Ji access is switched off');
    const o = hit.r.o;
    if (o.roles && !o.roles.includes(yu.role)) return failJson(403, 'Your role (' + yu.role + ') cannot do this');
    if (method !== 'GET' && yu.role === 'viewer') return failJson(403, 'Your role can only view');
    let body = null;
    if (method !== 'GET') { try { body = await request.json(); } catch (e) { return failJson(400, 'Bad JSON'); } if (!body || typeof body !== 'object' || Array.isArray(body)) return failJson(400, 'Send a JSON object'); }
    let st = null;
    const c = { env, db, u: yu, request, url, q: Object.fromEntries(url.searchParams), p: hit.p, body, now: Date.now(), today: calc.todayIST(), area: hit.r.area,
      settings: () => st || (st = getSettings(db)) };
    const out = await hit.r.h(c);
    return out instanceof Response ? out : json(out == null ? { ok: true } : out);
  } catch (e) {
    if (e instanceof YjError) return failJson(e.status, e.message, e.extra);
    const msg = String(e && e.message || e);
    if (/UNIQUE constraint failed/i.test(msg)) return failJson(409, 'This number or name is already used (' + (msg.split(':').pop() || '').trim() + ')');
    if (/no such table/i.test(msg)) return failJson(503, 'Yamuna Ji database is not set up yet (run yj/schema.sql and yj/schema-*.sql)');
    console.error('yj error', request.method, url.pathname, e && (e.stack || e.message || e));
    return failJson(500, 'Server error');
  }
}
