/* Store ERP API on Cloudflare Workers + D1.
   Sign-in: a user name and PIN (made in Admin Panel → Users & PIN). The server checks the PIN and gives a
   signed cookie; every request is then checked against that user's role.
   Routes:
     POST /api/login                {name, pin, keep}   sign in (no cookie needed); keep: true = "Keep me signed in on this device"
     POST /api/logout                             sign out (this sign-in stops working on the server too)
     GET  /api/me                   who am I, and what may I do (role rights live in the 'roles' records); ai: is the Claude key set
     GET  /api/sync?since=N         every change after change number N (that I may read)
     GET  /api/doc/:col/:id         one record
     POST /api/write                {ops:[{col,id,data} | {col,id,del:true}]}  save or delete, in one go
     POST /api/serial               {n, k}  reserve n new numbers (piece IDs, or an invoice series inv-YYYY) → {from, to}
     POST /api/lock                 {k, ms} / {k, free:true}  a short lock all devices see (Give IDs)
     GET  /api/att?after=ID         bill photos, 100 at a time (Admin backup)
     POST /api/ai                   {prompt, images:[{type,data}], tier}  ask Claude, streams text back
     GET  /api/chat/poll|msgs|img|people, POST /api/chat/send|read|del|open|group|edit|leave   team chat (see "Team chat" below)
     GET  /api/tasks/list|get|projects, POST /api/tasks/create|update|status|comment|item|delete|project   tasks (see "Tasks" below)
*/

const ADMIN_ONLY = new Set(['costs', 'txnprice', 'po', 'pay', 'log', 'seen', 'edp']); // read: admin (and roles that may)
// Staff may write only these collections, each checked again record by record in rightsClash.
const STAFF_COLS = new Set(['txns', 'products', 'costs', 'txnprice', 'so', 'po', 'pay', 'tags', 'store', 'storemv', 'att', 'log', 'inv', 'returns', 'repack', 'edp']);
// GST state codes (the first two digits of a GSTIN). Same list as the app (js/core.js GST_ST): keep both in step.
const GST_ST = { 'Jammu and Kashmir': '01', 'Himachal Pradesh': '02', 'Punjab': '03', 'Chandigarh': '04', 'Uttarakhand': '05', 'Haryana': '06', 'Delhi': '07', 'Rajasthan': '08', 'Uttar Pradesh': '09', 'Bihar': '10', 'Sikkim': '11', 'Arunachal Pradesh': '12', 'Nagaland': '13', 'Manipur': '14', 'Mizoram': '15', 'Tripura': '16', 'Meghalaya': '17', 'Assam': '18', 'West Bengal': '19', 'Jharkhand': '20', 'Odisha': '21', 'Chhattisgarh': '22', 'Madhya Pradesh': '23', 'Gujarat': '24', 'Dadra and Nagar Haveli and Daman and Diu': '26', 'Maharashtra': '27', 'Karnataka': '29', 'Goa': '30', 'Lakshadweep': '31', 'Kerala': '32', 'Tamil Nadu': '33', 'Puducherry': '34', 'Andaman and Nicobar Islands': '35', 'Telangana': '36', 'Andhra Pradesh': '37', 'Ladakh': '38' };
const DMG = 'Damaged', TXN_TYPES = new Set(['in', 'out', 'sret', 'pret', 'tr', 'dmg', 'adj', 'conv']), TXN_ST = new Set(['ok', 'pending', 'cancelled']);
const PBK = 10000; // PBKDF2 rounds on top of the PIN hash
const COL_RE = /^[a-z]{1,20}$/, ID_RE = /^[\w.@+\-~]{1,200}$/;
const MAX_DOC = 1_500_000, PAGE = 2000, USER_TTL = 5000;
const WRITE_MAX = 8_000_000, ATT_PAGE_BYTES = 8_000_000; // F19-004: one save (not a bulk restore) is at most 8 MB before it is parsed
const COOKIE = 'erp_s';
// Sessions: signed out after 1 hour without a request and after 12 hours at most; "Keep me signed in": 30 days.
// (SESSION_IDLE_S / SESSION_MAX_S / SESSION_KEEP_S, in seconds, may change these for testing.)
const limits = env => ({ idle: (+env.SESSION_IDLE_S || 3600) * 1000, max: (+env.SESSION_MAX_S || 43200) * 1000, keep: (+env.SESSION_KEEP_S || 2592000) * 1000 });
import { yjRoute, yjPreRead } from '../../yj/index.js'; // Yamuna Ji (YJ) company module
import { YJR } from '../../yj/perm.js'; // Yamuna Ji screen rights of a role
const RENEW = 60000; // the cookie is given again at most once a minute (sliding sign-in)
// Security headers on every answer (worker.js uses the same list for the app files).
// No script-src: the app uses inline handlers (onerror=...), which it would block.
// T2: the app has no inline scripts or inline event handlers (they are in js/cf-shim.js). 'unsafe-eval' is kept for the PDF, QR and ZIP libraries.
export const CSP = "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
export const SEC = { 'x-frame-options': 'SAMEORIGIN', 'content-security-policy': CSP,
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'permissions-policy': 'camera=(self), microphone=(self), geolocation=(), payment=()' }; // microphone: voice notes in team chat

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...SEC, ...headers } });
const fail = (status, code, msg, headers) => json({ error: { code, message: msg || code } }, status, headers);
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha = async t => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));
const b64u = s => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => atob(s.replace(/-/g, '+').replace(/_/g, '/'));
async function hmac(env, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)))));
}
const PBK3 = 100000; // p3: PBKDF2 rounds for new PIN hashes (p2 used 10,000)
async function pbk(text, salt, iters = PBK3, pref = 'p3$') {
  const k = await crypto.subtle.importKey('raw', enc.encode(text), 'PBKDF2', false, ['deriveBits']);
  return pref + hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('erp:' + salt), iterations: iters }, k, 256));
}
// PIN check: p3 = PBKDF2 (100,000) over the old SHA-256 hash; p2 (10,000) and the old plain hash still work and are upgraded on sign-in.
async function pinOk(o, pin) { const h = await sha(o.salt + ':' + pin), s = String(o.pin);
  if (s.startsWith('p3$')) return same(await pbk(h, o.salt), s);
  if (s.startsWith('p2$')) return same(await pbk(h, o.salt, PBK, 'p2$'), s);
  return same(h, s); }
// T6: a stored PIN that is not p3$ yet (plain SHA-256 or p2$). It is upgraded at the next sign-in; a plain hash also when the user is saved.
const oldPin = o => !!(o && o.pin) && !String(o.pin).startsWith('p3$');
const RAW_PIN = /^[0-9a-f]{64}$/;
// T6: a random session tag per PIN (was the first 12 characters of the stored PIN hash, which the cookie carried in clear).
// Accounts without a stored tag keep the old tag until their PIN is next set or upgraded.
const randTag = () => hex(crypto.getRandomValues(new Uint8Array(9)));
const tagOf = o => (o.ptag || String(o.pin || '').slice(0, 12)) + (o.sv ? ':' + o.sv : '');
const same = (a, b) => { if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; };

/* ---------- users: the "ops" records (name, role, PIN hash) ---------- */
async function opRow(env, id) {
  const r = await env.DB.prepare("SELECT data FROM docs WHERE col='ops' AND id=? AND deleted=0").bind(id).first();
  return r ? JSON.parse(r.data) : null;
}
const userCache = new Map(); // users are read from the database on every request; this stays so the old "forget this user" calls do not fail (it was missing: sign-in, sign-out and saving a user gave a server error)
const levelOf = o => o.role === 'admin' || o.role === 'super' ? 'admin' : o.role === 'viewer' ? 'view' : 'staff';
const opNum = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 2147483647; return h; }; // a number for the user who took a lock
// One trip for the user and their role's rights (was two, one after the other, on every request of a non-Admin): the role record is
// joined on the role name saved on the user. A user without a saved role name ('staff' by default) is read the old way.
async function opAndRole(env, id) {
  const r = await env.DB.prepare("SELECT o.data AS data, r.data AS rd FROM docs o LEFT JOIN docs r ON r.col='roles' AND r.deleted=0 AND r.id=json_extract(o.data,'$.role') WHERE o.col='ops' AND o.id=? AND o.deleted=0").bind(id).first();
  if (!r) return { o: null };
  const o = JSON.parse(r.data), joined = typeof o.role === 'string' && /^[\w-]{1,60}$/.test(o.role);
  return { o, joined, rd: joined && r.rd ? JSON.parse(r.rd) : null };
}
// F11-003/004: paused = active false or 0 (sign-in, the session check and the SQL count all treat 0 as paused).
const pausedAt = o => !!o && (o.active === false || o.active === 0);
async function userOf(env, opId) {
  const got = await opAndRole(env, opId), o = got.o;
  let v = null;
  if (o && !pausedAt(o)) { // F08-001: active 0 is paused too (as in the task code)
    v = { id: 'op:' + opId, op: opId, name: o.name, role: o.role || 'staff', level: levelOf(o), pinTag: tagOf(o), oldPin: oldPin(o), outs: o.outs || null, R: null, X: {}, facs: Array.isArray(o.facs) && o.facs.length ? o.facs.map(String) : null };
    if (v.level === 'admin') v.super = o.role === 'super'; // only the explicit Super Admin role (a regular Admin is never promoted)
    else { const rd = got.joined ? got.rd : await roleRow(env, v.role); const r = rightsOf(o, rd); v.R = r.R; v.X = r.X; v.level = r.write ? 'staff' : 'view'; v.yj = yjOf(rd, v.role); }
    v.co = cosOf(o, v.R, v.level); // companies (see cosOf)
  }
  return v;
}

/* ---------- roles: rights per screen (v = view, a = add, e = edit, d = delete / cancel) ---------- */
// Same lists as the app (js/core.js): keep both in step.
const TXN_SCR = ['in', 'out', 'sret', 'pret', 'tr', 'dmg', 'adj', 'conv'];
const STAFF_DEF = { dashboard: 'v', scan: 'va', overview: 'v', in: 'va', out: 'va', sret: 'va', tr: 'va', dmg: 'va', ledger: 'v', aging: 'v', catalog: 'v', so: 'vae', reports: 'v' };
const VIEW_DEF = { dashboard: 'v', scan: 'v', overview: 'v', in: 'v', out: 'v', sret: 'v', tr: 'v', dmg: 'v', ledger: 'v', aging: 'v', catalog: 'v', so: 'v', reports: 'v' };
async function roleRow(env, id) {
  if (!/^[\w-]{1,60}$/.test(id)) return null;
  const r = await env.DB.prepare("SELECT data FROM docs WHERE col='roles' AND id=? AND deleted=0").bind(id).first();
  return r ? JSON.parse(r.data) : null;
}
let superAt = 0, superV = false;
async function hasSuper(env, fresh) {
  if (!fresh && Date.now() - superAt < USER_TTL) return superV;
  const r = await env.DB.prepare("SELECT 1 AS x FROM docs WHERE col='ops' AND deleted=0 AND json_extract(data,'$.role')='super' AND COALESCE(json_extract(data,'$.active'),1) != 0 LIMIT 1").first();
  superAt = Date.now(); superV = !!r; return superV;
}
// Yamuna Ji screen ticks saved on the role (yj/perm.js): null = never set, the role works there as before. View only stays view only.
function yjOf(rd, role) {
  if (!rd || !rd.yj || typeof rd.yj !== 'object' || Array.isArray(rd.yj)) return null;
  const y = YJR.clean(rd.yj); if (role === 'viewer') Object.keys(y.s).forEach(k => { y.s[k] = y.s[k].replace(/[aed]/g, ''); });
  return y;
}
function rightsOf(o, rd) {
  const role = o.role || 'staff';
  let R, X;
  if (rd) { R = {}; const RR = rd.rights && typeof rd.rights === 'object' ? rd.rights : {}; Object.keys(RR).forEach(k => { if (typeof RR[k] === 'string') R[k] = RR[k]; }); X = { money: !!rd.money, export: rd.export !== false }; }
  else if (role === 'viewer') { R = { ...VIEW_DEF }; X = { export: true }; }
  else { R = { ...STAFF_DEF }; X = { export: true }; } // Staff, or a role that was deleted
  if (o.perms && typeof o.perms === 'object') { // older per-user extras for Staff
    if (o.perms.edit) TXN_SCR.forEach(k => { if (R[k] && !R[k].includes('e')) R[k] += 'e'; });
    if (o.perms.cancel) TXN_SCR.forEach(k => { if (R[k] && !R[k].includes('d')) R[k] += 'd'; });
    if (o.perms.export === false) X.export = false;
  }
  // Team chat: on for every role until the admin unticks it (a role saved before chat came has no entry for it). Batch 2 bug 96: that
  // default is full chat (view, add, edit, delete), not view only, so a role with no entry can still post; a role with chat 'v' cannot.
  const chatSet = R.chat != null;
  if (!chatSet) R.chat = 'vaed';
  if (role === 'viewer') Object.keys(R).forEach(k => R[k] = R[k].replace(/[aed]/g, ''));
  const write = Object.entries(R).some(([k, v]) => /[aed]/.test(v || '') && (k !== 'chat' || chatSet));
  return { R, X, write };
}
// Store and Returns became rights of their own later. A role (or built-in default) with no entry for them keeps what its users had
// before: see, add and edit when the role can enter anything at all, see only when it cannot. '' saved on a role = no access.
// The entry is not filled into R itself, so it does not change the "can write" and company rules. Same rule in js/core.js (freeRight).
const FREE_SCR = new Set(['store', 'returns']);
const freeCol = col => col === 'store' || col === 'storemv' ? 'store' : col === 'returns' || col === 'repack' /* repacking challans are part of the Returns screen */ ? 'returns' : '';
const has = (u, k, a) => u.level === 'admin' || !!(u.R && (u.R[k] ?? (FREE_SCR.has(k) ? (u.level === 'view' ? 'v' : 'vae') : '')).includes(a));
// ---- companies: EON, EDP, Chat, Tasks (Admin = the admin level). Same rule in js/core.js (coSet): keep both in step.
// A user's companies: the list saved on the user record (ops.cos) when there is one; else derived from the role's rights,
// so every user who exists today keeps today's access. New users are given ['chat','tasks'] by the app.
// A company is a gate on top of the role's rights: a screen needs both.
const COS = ['eon', 'edp', 'yamuna', 'fabtex', 'teaching', 'elite', 'etnowear', 'chat', 'tasks']; // the 5 new companies: placeholder screens only
// Admin company access (owner rule): Chat and Tasks are for every user of every company. They are always in the list and no
// user list can switch them off (the role's own Chat right in Roles & rights still decides what a role may do in chat).
const CO_ALWAYS = ['chat', 'tasks'], CO_PICK = COS.filter(c => !CO_ALWAYS.includes(c)); // CO_PICK: the companies an admin ticks per user
const CO_NAME = { eon: 'EON', edp: 'EDP', yamuna: 'Yamuna Ji', fabtex: 'Fabtex', teaching: 'Teaching', elite: 'Elite Edition', etnowear: 'Etnowear', chat: 'Chat', tasks: 'Tasks', admin: 'Admin' };
function cosOf(o, R, level) {
  if (level === 'admin') return new Set([...COS, 'admin']);
  if (Array.isArray(o.cos)) return new Set([...o.cos.filter(c => COS.includes(c)), ...CO_ALWAYS]);
  // F12-008: a user saved before company lists came gets EON only when the role has a screen of its own (a role with no screen ticked gets no EON).
  const R2 = R || {}, edp = !!R2.edp, eon = Object.keys(R2).some(k => k !== 'edp' && k !== 'chat' && !!R2[k]); // EDP-only = the old edpOnly rule
  return new Set([...(eon ? ['eon'] : []), ...(edp ? ['edp'] : []), ...CO_ALWAYS]);
}
// A saved list in one fixed shape: known companies only, each once, in the order of COS, Chat and Tasks always in it.
const cosNorm = list => COS.filter(c => CO_ALWAYS.includes(c) || list.includes(c));
// What is wrong with a company list sent by the app, or null.
const cosBad = v => !Array.isArray(v) ? 'Company access must be a list' : v.length > 40 ? 'Company access: too many entries' : (() => { const x = v.find(c => typeof c !== 'string' || !COS.includes(c)); return x === undefined ? null : 'Unknown company: ' + String(typeof x === 'string' ? x : typeof x).slice(0, 40); })();
// API addresses that belong to one company: asked by a user who is not in it, the answer is 403 before anything else runs
// (also for a company whose screens are not built yet, so a new module is closed to outsiders from its first day).
const CO_API = { edp: 'edp', yj: 'yamuna', yamuna: 'yamuna', fabtex: 'fabtex', teaching: 'teaching', elite: 'elite', etnowear: 'etnowear' };
const coOk = (u, c) => !c || u.level === 'admin' || (!!u.co && u.co.has(c));
// Records not in any company (shared lists the app needs to start); EDP reports and their photos are EDP; the rest is EON.
const SHARED_COLS = new Set(['settings', 'team', 'ops', 'roles', 'seen']);
const coOfRec = (col, id) => col === 'edp' || (col === 'att' && EDP_ATT.test(String(id || ''))) ? 'edp' : SHARED_COLS.has(col) ? '' : 'eon';
// The level string changes when what the user may read changes; the app reloads on a change.
const lvOf = u => u.level + (u.level === 'admin' ? (u.super ? '+s' : '') : (u.X.money ? '+m' : '') + (has(u, 'po', 'v') ? '+po' : '') + (has(u, 'finance', 'v') ? '+f' : '') + (has(u, 'edp', 'v') ? (edpOnly(u) ? '+eo' : '+e') : '') + '+c' + opNum([...(u.co || [])].sort().join('|')) + (u.facs ? '+L' + opNum(u.facs.slice().sort().join('|')) : '') + (has(u, 'store', 'v') ? '' : '-st') + (has(u, 'returns', 'v') ? '' : '-rt') + (u.yj ? '+y' + opNum(JSON.stringify(u.yj)) : '')); // -st / -rt: Store / Returns taken away: the device copy is loaded again. +L: the facility list (a change must reload the device copy, which holds only those facilities' challans)

/* ---------- sessions: signed cookie {o: user id, p: part of PIN hash, j: session id, i: signed in at, l: last seen, k: keep signed in} ---------- */
async function readSess(request, env) { // the cookie, if its signature is right
  const m = (request.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  if (!m || !env.SESSION_SECRET) return null;
  const [body, sig] = m[1].split('.'); if (!body || !sig) return null;
  if (!same(sig, await hmac(env, body))) return null;
  try { const s = JSON.parse(unb64u(body)); return s && typeof s === 'object' ? s : null; } catch (e) { return null; }
}
// Who the cookie (or the local test header) names, without the database: only to start the Yamuna Ji read early. Never a sign-in check.
async function yjPeek(request, env, url) {
  try {
    let op = '';
    if (env.DEV_USER && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) { const id = request.headers.get('x-dev-user') || env.DEV_USER; op = id === 'none' ? '' : id === 'admin' ? 'dev' : String(id); }
    else { const s = await readSess(request, env); op = s && s.o != null ? String(s.o) : ''; }
    if (!op) return null;
    return { op, read: yjPreRead(env.YJ_DB, op, request.method === 'GET' || request.method === 'HEAD').catch(() => null) };
  } catch (e) { return null; }
}
async function whoIs(request, env) {
  const url = new URL(request.url);
  // Local testing only: DEV_USER comes from .dev.vars (never uploaded), and only on localhost.
  if (env.DEV_USER && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
    const id = request.headers.get('x-dev-user') || env.DEV_USER;
    if (id === 'none') return null;
    if (id === 'admin') return { id: 'op:dev', op: 'dev', name: 'Dev admin', role: 'super', level: 'admin', super: true, X: { money: true } };
    return userOf(env, id);
  }
  const s = await readSess(request, env), now = Date.now(), L = limits(env);
  if (!s || !s.j || !(s.i > 0) || !(s.l >= s.i)) return null; // older cookies (without these) sign in again
  if (now - s.i > (s.k ? L.keep : L.max)) return null; // too old
  if (!s.k && now - s.l > L.idle) return null; // not used for too long
  const u = await userOf(env, s.o);
  if (!u || u.pinTag !== s.p || (u.outs && u.outs[s.j])) return null; // a new PIN, pausing the user or signing out ends the session
  if (u.oldPin) return null; // T6: a session made before the PIN upgrade existed (kept up to 30 days) never met the upgrade: sign in again with the same PIN
  return now - s.l > Math.min(RENEW, L.idle / 2) ? { ...u, renew: s } : u;
}
// s: the session being renewed (keeps its id, start and "keep"), or {k} for a new sign-in.
async function cookieFor(env, u, url, s) {
  const now = Date.now(), j = s.j || b64u(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))), i = s.i || now, k = s.k ? 1 : 0;
  const body = b64u(JSON.stringify({ o: u.op, p: u.pinTag, j, i, l: now, k }));
  const age = Math.max(1, Math.ceil((i + (k ? limits(env).keep : limits(env).max) - now) / 1000));
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${body}.${await hmac(env, body)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`;
}

async function login(env, request, url) {
  if (!env.SESSION_SECRET) return fail(500, 'unavailable', 'SESSION_SECRET is not set on the server');
  let b; try { b = await request.json(); } catch (e) { b = null; }
  if (!b || typeof b !== 'object') return fail(400, 'invalid_argument', 'Bad request: send JSON with name and PIN');
  const name = String(b.name || '').trim().toLowerCase(), pin = String(b.pin || '').trim();
  if (!name) return fail(400, 'invalid_argument', 'Enter your name and PIN');
  if (!/^\d{4,8}$/.test(pin)) return fail(400, 'invalid_argument', 'PIN must be 4 to 8 digits');
  // Slow down guessing: 5 wrong PINs for a name from one network, 20 from one network: wait 10 minutes.
  // F11-006: a name is not locked from every network any more. After each wrong PIN for the name (from any network) the next try
  // for that name waits 1 s, 2 s, 4 s ... up to 60 s; the count starts again after 10 quiet minutes. A right PIN works after the wait.
  // (A lock on the name alone let anyone lock someone else out with 5 tries.)
  const ip = request.headers.get('cf-connecting-ip') || 'x', now = Date.now(), win = 600000;
  const keys = ['n:' + name + '|' + ip, 'i:' + ip, 'a:' + name], lim = { n: 5, i: 20 };
  const pace = n => Math.min(60000, 1000 * 2 ** (Math.min(Math.max(n, 1), 11) - 1)); // the wait after n wrong PINs, in ms
  // A try that is already refused is not counted again and does not move the timer: otherwise one network could keep a
  // name or an office slowed down for everyone.
  { const { results: was } = await env.DB.prepare('SELECT k, n, t FROM fails WHERE k IN (?, ?)').bind(keys[0], keys[1]).all();
    for (const r of was || []) if (now - r.t <= win && r.n >= lim[r.k[0]]) return fail(429, 'rate_limited', 'Too many wrong PINs. Wait 10 minutes.'); }
  // The name's wait is checked and counted in one UPDATE: it changes the row only when the wait is over, so tries sent at the same
  // moment cannot all get through. Zero rows changed = refused (nothing is counted).
  await env.DB.prepare("INSERT INTO fails (k, n, t) VALUES (?, 0, 0) ON CONFLICT(k) DO NOTHING").bind(keys[2]).run();
  const paced = await env.DB.prepare(`UPDATE fails SET n = CASE WHEN ? - t > ${win} THEN 1 ELSE n + 1 END, t = ?
      WHERE k = ? AND (? - t > ${win} OR ? - t >= MIN(60000, 1000 << (MIN(MAX(n, 1), 11) - 1)))`).bind(now, now, keys[2], now, now).run();
  if (!paced.meta || !paced.meta.changes) {
    const row = await env.DB.prepare('SELECT n, t FROM fails WHERE k = ?').bind(keys[2]).first();
    const wait = row ? Math.max(1, Math.ceil((pace(row.n) - (now - row.t)) / 1000)) : 1;
    return fail(429, 'rate_limited', `Too many wrong PINs for this name. Wait ${wait} second${wait > 1 ? 's' : ''}.`);
  }
  // The try against one network ('n:') is counted before the PIN is checked, in one step. The office network ('i:') counts a WRONG PIN only (below):
  // a right PIN by someone else at the same office no longer uses up the office's tries.
  { const [c] = await env.DB.batch([env.DB.prepare(`INSERT INTO fails (k, n, t) VALUES (?, 1, ?)
      ON CONFLICT(k) DO UPDATE SET n = CASE WHEN ? - t > ${win} THEN 1 ELSE n + 1 END, t = ? RETURNING n`).bind(keys[0], now, now, now)]);
    if (((c.results && c.results[0]) || {}).n > lim.n) return fail(429, 'rate_limited', 'Too many wrong PINs. Wait 10 minutes.'); }
  // F11-011: the name is compared in JavaScript (lower-cases accented capitals too; SQLite lower() folds only ASCII letters).
  const { results: all } = await env.DB.prepare("SELECT id, data FROM docs WHERE col='ops' AND deleted=0").all();
  const results = (all || []).filter(r => String((JSON.parse(r.data) || {}).name || '').trim().toLowerCase() === name);
  let ran = false; // F11-012: every try does one PBKDF2, whether or not the name exists, so the timing does not tell which names exist
  for (const r of results) {
    const o = JSON.parse(r.data);
    ran = true;
    if (o.active === false || o.active === 0 || !o.pin || !o.salt) { await pbk(pin, 'erp-no-user'); continue; }
    if (await pinOk(o, pin)) {
      const st = [env.DB.prepare('DELETE FROM fails WHERE k IN (?, ?)').bind(keys[0], keys[2])]; // a right PIN clears this name's count
      if (!String(o.pin).startsWith('p3$')) { // upgrade the stored hash; the session tag stays the same
        const ptag = o.ptag || randTag(), np = await pbk(await sha(o.salt + ':' + pin), o.salt);
        st.push(env.DB.prepare("UPDATE docs SET data=json_set(data,'$.pin',?,'$.ptag',?) WHERE col='ops' AND id=?").bind(np, ptag, r.id));
      }
      st.push(env.DB.prepare("UPDATE docs SET data=json_set(data,'$.lastIn',?), seq=(SELECT COALESCE(MAX(seq),0)+1 FROM docs) WHERE col='ops' AND id=?").bind(now, r.id));
      await env.DB.batch(st);
      userCache.delete(r.id);
      const u = await userOf(env, r.id);
      return json({ ok: true, op: r.id, name: o.name, keep: b.keep === true }, 200, { 'set-cookie': await cookieFor(env, u, url, { k: b.keep === true }) });
    }
  }
  if (!ran) await pbk(pin, 'erp-no-user'); // F11-012: an unknown name costs the same PBKDF2 as a known one
  // A wrong PIN (or an unknown name) is counted against the network too, after the check.
  await env.DB.prepare(`INSERT INTO fails (k, n, t) VALUES (?, 1, ?)
      ON CONFLICT(k) DO UPDATE SET n = CASE WHEN ? - t > ${win} THEN 1 ELSE n + 1 END, t = ?`).bind(keys[1], now, now, now).run();
  await env.DB.prepare('DELETE FROM fails WHERE t < ?').bind(now - 86400000).run(); // old tries are cleared (prunes expired rows on each wrong PIN)
  await new Promise(ok => setTimeout(ok, 300 + Math.floor(Math.random() * 500))); // a wrong PIN waits a little: slower guessing
  return fail(401, 'wrong_pin', 'Wrong name or PIN');
}
// Sign out: this session's id goes on the user's "signed out" list (outs: {id: when it would end}), so the old cookie stops working.
// Other devices of the same user stay signed in. Ended entries are dropped. (DEV_USER has no cookie: nothing to end.)
async function logout(env, request, url) {
  const s = await readSess(request, env);
  if (s && s.o && s.j && s.i > 0) {
    const o = await opRow(env, String(s.o)), now = Date.now(), L = limits(env);
    if (o && tagOf(o) === s.p) {
      const patch = { [s.j]: s.i + (s.k ? L.keep : L.max) };
      Object.entries(o.outs || {}).forEach(([k, t]) => { if (!(t > now)) patch[k] = null; });
      await env.DB.prepare("UPDATE docs SET data=json_set(data,'$.outs',json_patch(COALESCE(json_extract(data,'$.outs'),'{}'),json(?))) WHERE col='ops' AND id=?").bind(JSON.stringify(patch), String(s.o)).run();
      userCache.delete(String(s.o));
    }
  }
  return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${url.protocol === 'https:' ? '; Secure' : ''}` });
}

/* ---------- what each role may do ---------- */
// A user whose role has the EDP right and nothing else: gets the EDP reports and what the app needs to start, no stock or sales data.
// (The chat right does not change this: chat has its own routes and tables, and gives no stock or sales data.)
const edpOnly = u => u.level !== 'admin' && !!u.co && u.co.has('edp') && !u.co.has('eon'); // EDP company and not EON (see cosOf)
const EDP_ONLY_READ = new Set(['settings', 'team', 'ops', 'roles', 'edp', 'att']), EDP_ONLY_WRITE = new Set(['edp', 'att']);
const canRead = (u, col, id) => coOk(u, coOfRec(col, id)) && (!freeCol(col) || has(u, freeCol(col), 'v')) && (edpOnly(u) ? EDP_ONLY_READ.has(col) && (col !== 'edp' || has(u, 'edp', 'v')) : u.level === 'admin' || !ADMIN_ONLY.has(col)
  || ((col === 'costs' || col === 'txnprice') && !!u.X.money) || (col === 'po' && has(u, 'po', 'v')) || (col === 'pay' && has(u, 'finance', 'v')) || (col === 'edp' && has(u, 'edp', 'v')));
// First check, by collection; write() then checks each record against the screen rights.
const RIGHT_COLS = new Set(['txns', 'products', 'costs', 'txnprice', 'so', 'po', 'pay', 'tags']);
const canWrite = (u, col, id) => u.level === 'admin' || (u.level === 'staff' && STAFF_COLS.has(col) && coOk(u, coOfRec(col, id)) && (!edpOnly(u) || EDP_ONLY_WRITE.has(col)));
// F11-002 / F11-009: a record is read only with the VIEW right of its screen (the role's rights, the same keys as the Roles screen).
// The screen of each collection, for reads (screenOk below; canRead is the company and collection check):
//   txns: its type (in, out, sret, pret, tr, dmg, adj, conv; adj also by count)     products, costs: catalog (costs also in)
//   tags: aging                                                                      so: so, and only orders in the user's facilities (chat CT3)
//   po: po, same facility rule                                                       pay: finance (canRead)
//   txnprice, inv: the challan they belong to (its type; the facility rule of the challan too)
//   store, storemv: store; returns, repack: returns (freeCol, canRead); edp, att: edp (canRead / getDoc); log, costs prices: admin (canRead)
const parseD = d => { try { return d == null ? null : JSON.parse(d); } catch (e) { return null; } };
const txnRead = (u, t) => !!t && (has(u, t.type, 'v') || (t.type === 'adj' && has(u, 'count', 'v')));
const ordFacOk = (u, o) => !u.facs || !Array.isArray(o.facs) || !o.facs.length || o.facs.some(f => u.facs.includes(String(f))); // CT3: an order in none of my facilities is not mine (no facility = all)
// d: the record's saved JSON (for txnprice and inv: the JSON of the challan they belong to). Admin: always.
const screenOk = (u, col, d) => {
  if (u.level === 'admin') return true;
  switch (col) {
    case 'txns': case 'txnprice': case 'inv': return txnRead(u, parseD(d));
    case 'products': return has(u, 'catalog', 'v');
    case 'costs': return has(u, 'catalog', 'v') || has(u, 'in', 'v');
    case 'tags': return has(u, 'aging', 'v');
    case 'so': case 'po': { const o = parseD(d); return has(u, col, 'v') && !!o && ordFacOk(u, o); }
  }
  return true;
};
// PIN hashes never leave the server; phone numbers and sign-in times only go to admins.
const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,/; // no SVG logos (SVG can carry script)
const logoLink = d => '/api/logo?v=' + (d.at || d.logo.length); // P15: the picture itself comes once from /api/logo (cached)
const hidePin = (col, data, u) => {
  if (col === 'settings' && data != null && data.includes('"logo":"data:image')) { const o = JSON.parse(data); if (LOGO_RE.test(o.logo || '')) o.logo = logoLink(o); return JSON.stringify(o); }
  if (col !== 'ops' || data == null) return data;
  const o = JSON.parse(data), old = oldPin(o); delete o.pin; delete o.salt; delete o.ptag; delete o.outs; delete o.oldPin;
  if (!u || u.level !== 'admin') { delete o.phone; delete o.lastIn; delete o.addedBy; }
  else if (old) o.oldPin = true; // T6: yes/no only, for Admin > Users; the hash itself never leaves the server
  return JSON.stringify(o);
};

// b1.2 / c1.0 / c1.6: a user without "see prices" was sent buy prices and amounts the screens only hid: PO line rates,
// the buy price of each old-stock piece (tags), store rates and return claim amounts. They are left out here.
const seesMoney = u => !!u && (u.level === 'admin' || !!(u.X && u.X.money));
const MONEY_HINT = { po: '"rate"', tags: '"r"', store: '"rate"', storemv: '"rate"', returns: '"amt"', txns: '"rate"', so: '"rate"', products: '"sale"' };
const hideMoney = (col, data, u) => {
  if (data == null || !MONEY_HINT[col] || seesMoney(u) || !(data.includes(MONEY_HINT[col]) || (col === 'products' && data.includes('"mrp"')))) return data; // a product with an MRP but no sale price was sent with its MRP
  const o = JSON.parse(data);
  if (col === 'po' || col === 'tags') { if (Array.isArray(o.lines)) o.lines.forEach(l => { if (l && typeof l === 'object') delete l[col === 'po' ? 'rate' : 'r']; }); }
  else if (col === 'products') { delete o.sale; delete o.mrp; }
  else if (col === 'txns') { if ((o.type === 'out' || o.type === 'tr' /* a transfer value is the item's cost */ || o.type === 'sret' /* F11-008: a sales return line carries the sale rate */) && Array.isArray(o.lines)) o.lines.forEach(l => { if (l && typeof l === 'object') delete l.rate; }); }
  else if (col === 'so') { if (Array.isArray(o.lines)) o.lines.forEach(l => { if (l && typeof l === 'object') delete l.rate; }); }
  else delete o[col === 'returns' ? 'amt' : 'rate'];
  return JSON.stringify(o);
};
const forUser = (col, data, u) => hideMoney(col, hidePin(col, data, u), u);
// A real calendar day (b1.14: 2026-02-31 and 0000-00-00 passed the old pattern check).
const dateOk = s => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s) || s < '1900') return false; const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; };

async function me(u, env) {
  return json({ id: u.id, op: u.op, name: u.name, level: u.level, lv: lvOf(u), role: u.role, super: !!u.super, admin: u.level === 'admin', co: [...(u.co || [])], write: u.level === 'admin' || u.level === 'staff', ai: !!env.ANTHROPIC_API_KEY });
}

// A challan is for a facility-restricted user only when one of its lines is at, or moves to, one of their facilities.
const facsTouch = (u, data) => { let t; try { t = JSON.parse(data); } catch (e) { return false; } const locs = (t.lines || []).flatMap(l => [l && l.loc, l && l.to, l && l.rf]).filter(f => f && f !== DMG); return !locs.length || locs.some(f => u.facs.includes(String(f))); }; // T118: rf = the facility a damaged sales return came back to (its line sits in Damaged)
// An invoice number is taken on the server in the same step as its record (one database batch: all or nothing).
// One number per challan and year; asking again gives the same number back.
async function invoiceNo(u, env, request) {
  if (!coOk(u, 'eon')) return fail(403, 'permission_denied', 'Not in the EON company');
  let j; try { j = await request.json(); } catch (e) { return fail(400, 'invalid_argument', 'Bad JSON'); }
  const id = String((j && j.id) || '');
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return fail(400, 'invalid_argument', 'Bad invoice request');
  // GST invoice numbers are used up for good: only Dispatch writers (or admins) may take one; a ledger viewer may not.
  if (u.level === 'view' || !(['a', 'e'].some(a => has(u, 'out', a)))) return fail(403, 'permission_denied', 'Not allowed');
  const read = () => env.DB.prepare("SELECT data FROM docs WHERE col='inv' AND id=? AND deleted=0").bind(id).first();
  const have = await read();
  if (have) { // EON-F19-001: the same facility and lock-date rules as for a new number, before the saved one is shown
    const hv = await env.DB.prepare("SELECT data FROM docs WHERE col='txns' AND id=? AND deleted=0").bind(id).first(), ht = hv ? (() => { try { return JSON.parse(hv.data); } catch (e) { return null; } })() : null;
    if (u.facs && (!hv || !facsTouch(u, hv.data))) return fail(403, 'permission_denied', 'Not allowed: this dispatch is at another facility');
    if (u.level !== 'admin' && ht) { const sr = await env.DB.prepare("SELECT json_extract(data,'$.lockDate') AS l FROM docs WHERE col='settings' AND id='main' AND deleted=0").first(), lockDate = String((sr && sr.l) || '');
      if (lockDate && ht.date <= lockDate) return fail(403, 'permission_denied', 'Entries up to ' + lockDate + ' are locked by the admin'); }
    return json(JSON.parse(have.data));
  }
  // The challan itself decides, not the request: it must be a saved dispatch that is live; its date gives the invoice date and the
  // series year (April to March), its number the challan number. (Any id, year or date was taken: numbers could be used up
  // for nothing, leaving gaps, or land in another year's series.)
  const tr = await env.DB.prepare("SELECT data FROM docs WHERE col='txns' AND id=? AND deleted=0").bind(id).first();
  let t = null; try { t = tr && JSON.parse(tr.data); } catch (e) {}
  if (!t || t.type !== 'out' || !liveT(t) || !dateOk(t.date)) return fail(400, 'invalid_argument', 'An invoice number is given only to a saved dispatch that is not cancelled or waiting for approval.');
  if (u.facs && !facsTouch(u, tr.data)) return fail(403, 'permission_denied', 'Not allowed: this dispatch is at another facility');
  if (u.level !== 'admin') { // the admin lock date holds here too (it did when the app saved the invoice record itself)
    const sr = await env.DB.prepare("SELECT json_extract(data,'$.lockDate') AS l FROM docs WHERE col='settings' AND id='main' AND deleted=0").first(), lockDate = String((sr && sr.l) || '');
    if (lockDate && t.date <= lockDate) return fail(403, 'permission_denied', 'Entries up to ' + lockDate + ' are locked by the admin');
  }
  const date = t.date, txn = String(t.no || '').slice(0, 40), fy = +date.slice(5, 7) >= 4 ? +date.slice(0, 4) : +date.slice(0, 4) - 1;
  const key = 'inv-' + fy, now = Date.now();
  try {
    await env.DB.batch([
      // someone else got the number in between: stop (nothing is saved, no number is used up) and give theirs back below
      env.DB.prepare("SELECT CASE WHEN EXISTS (SELECT 1 FROM docs WHERE col='inv' AND id=? AND deleted=0) THEN json('erp_guard') END").bind(id),
      env.DB.prepare("INSERT INTO counters (k, v) VALUES (?, 0) ON CONFLICT(k) DO NOTHING").bind(key),
      env.DB.prepare("UPDATE counters SET v = v + 1 WHERE k = ?").bind(key),
      // ON CONFLICT: an invoice record that was deleted left its row behind, and the insert then failed every time (server error)
      env.DB.prepare("INSERT INTO docs (col, id, data, deleted, at, seq) SELECT 'inv', ?, json_object('no', printf('INV/%02d-%02d/%04d', ? % 100, (? + 1) % 100, v), 'fy', ?, 'n', v, 'txn', ?, 'date', ?, 'at', ?), 0, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM docs) FROM counters WHERE k = ? ON CONFLICT(col, id) DO UPDATE SET data=excluded.data, deleted=0, at=excluded.at, seq=excluded.seq")
        .bind(id, fy, fy, fy, txn, date, now, now, key)
    ]);
  } catch (e) { const again = await read(); if (again) return json(JSON.parse(again.data)); throw e; }
  const row = await read(); return json(JSON.parse(row.data));
}
// F06-001: a facility-limited user's device has only the challans of its own facilities. For each purchase or sales order in this
// page (or with a challan in it), the server sends the quantities received or dispatched so far over ALL facilities, as an 'osum'
// record: piece by piece ("pid|size" -> qty), no challan ids, dates, parties or money. The device uses it for the pending figure.
async function orderSums(u, env, results) {
  const refs = new Map(); // 'po:ID' / 'so:ID'
  const add = (kind, id) => { if (id != null && id !== '' && canRead(u, kind, String(id))) refs.set(kind + ':' + String(id), [kind, String(id)]); };
  for (const r of results) {
    if (r.col === 'po' || r.col === 'so') { if (!r.deleted) add(r.col, r.id); continue; }
    if (r.col !== 'txns' || !r.data) continue;
    let t = null; try { t = JSON.parse(r.data); } catch (e) { continue; }
    if (t && t.po) add('po', t.po);
    if (t && t.so) add('so', t.so);
  }
  if (!refs.size) return [];
  const poIds = [...refs.values()].filter(x => x[0] === 'po').map(x => x[1]), soIds = [...refs.values()].filter(x => x[0] === 'so').map(x => x[1]);
  const { results: tx } = await env.DB.prepare("SELECT data FROM docs WHERE col='txns' AND deleted=0 AND (json_extract(data,'$.po') IN (SELECT value FROM json_each(?)) OR json_extract(data,'$.so') IN (SELECT value FROM json_each(?)))").bind(JSON.stringify(poIds), JSON.stringify(soIds)).all();
  const done = {}; // the same rule as the device (core.js doneBy): live challans only; a receipt counts on a purchase order, a dispatch on a sales order
  for (const r of tx || []) {
    let t = null; try { t = JSON.parse(r.data); } catch (e) { continue; }
    if (!liveT(t)) continue;
    const key = t.type === 'in' && t.po ? 'po:' + t.po : t.type === 'out' && t.so ? 'so:' + t.so : null;
    if (!key || !refs.has(key)) continue;
    const m = done[key] = done[key] || {};
    (t.lines || []).forEach(l => { const k = l.pid + '|' + l.size; m[k] = (m[k] || 0) + (+l.qty || 0); });
  }
  return [...refs.keys()].map(key => ['osum', key, JSON.stringify({ done: done[key] || {} }), 0]);
}

async function sync(u, env, url) {
  const since = Math.max(0, parseInt(url.searchParams.get('since') || '0', 10) || 0);
  // Bill photos (att) are not sent here: the app fetches one when it is opened (/doc/att/ID).
  // P51: the first full load leaves out the activity log (the app asks /api/logs when Activity log or a backup needs it).
  const { results } = await env.DB.prepare(since === 0 ? "SELECT col, id, data, seq, deleted, at FROM docs WHERE seq > ? AND col != 'att' AND col != 'log' AND deleted = 0 ORDER BY seq LIMIT ?" : "SELECT col, id, data, seq, deleted, at FROM docs WHERE seq > ? AND col != 'att' AND col != 'log' ORDER BY seq LIMIT ?").bind(since, PAGE).all();
  const docs = [];
  // R171: a price or invoice row follows its challan: a facility-restricted user gets it only when the challan is theirs.
  const sub = r => r.col === 'txnprice' || r.col === 'inv';
  const parents = new Map(); // the challan of each price and invoice (F11-002: its type decides the screen; R171: its facility)
  if (u.level !== 'admin') { const ids = [...new Set(results.filter(r => sub(r) && !r.deleted).map(r => r.id))];
    if (ids.length) { const { results: tr } = await env.DB.prepare("SELECT id, data FROM docs WHERE col='txns' AND deleted=0 AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).all(); (tr || []).forEach(t => parents.set(t.id, t.data)); } }
  for (const r of results) {
    if (r.col === 'osum') continue; // F06-001: order summaries are computed below, never read back from the table
    if (!canRead(u, r.col, r.id)) continue;
    if (r.deleted && since === 0) continue;
    // F11-002 / F11-009: a live record the role's screen rights (or the order's facilities) do not allow is not sent; a copy the device has is dropped
    if (!r.deleted && !screenOk(u, r.col, sub(r) ? (parents.get(r.id) ?? null) : r.data)) { if (since > 0) docs.push([r.col, r.id, null, r.at || 0]); continue; }
    if (r.col === 'txns' && u.facs && !r.deleted && !facsTouch(u, r.data)) { if (since > 0) docs.push([r.col, r.id, null, r.at || 0]); continue; } // it may have been at this user's facility before the change: the device drops its old copy (it kept counting that stock)
    if (u.facs && sub(r) && !r.deleted && !(parents.has(r.id) && facsTouch(u, parents.get(r.id)))) { if (since > 0) docs.push([r.col, r.id, null, r.at || 0]); continue; }
    docs.push([r.col, r.id, r.deleted ? null : forUser(r.col, r.data, u), r.at || 0]);
  }
  if (u.facs) docs.push(...await orderSums(u, env, results)); // F06-001
  // Nothing new: answer at once, no second trip to the database.
  const seq = results.length ? results[results.length - 1].seq : since;
  return json({ seq, level: u.level, lv: lvOf(u), more: results.length === PAGE, docs, now: Date.now() });
}

async function getDoc(u, env, col, id) {
  if (!COL_RE.test(col) || !ID_RE.test(id)) return fail(400, 'invalid_argument', 'Bad record name');
  if (!canRead(u, col, id)) return fail(403, 'permission_denied');
  if (col === 'att' && (EDP_ATT.test(id) ? !has(u, 'edp', 'v') : edpOnly(u))) return fail(403, 'permission_denied'); // a photo of an EDP report: only with the EDP right
  if (col === 'att' && !seesMoney(u)) { // c1.7: a vendor bill photo shows buy prices: without "see prices" only the user's own entry's photo opens
    const t = await env.DB.prepare("SELECT json_extract(data,'$.type') AS type, json_extract(data,'$.by') AS by FROM docs WHERE col='txns' AND id=? AND deleted=0").bind(id).first();
    if (t && (t.type === 'in' || t.type === 'pret') && t.by !== u.id) return fail(403, 'permission_denied');
  }
  if (col === 'att' && u.facs) { // the bill photo of a challan this user is not sent
    const t = await env.DB.prepare("SELECT data FROM docs WHERE col='txns' AND id=? AND deleted=0").bind(id).first();
    if (t && !facsTouch(u, t.data)) return fail(403, 'permission_denied');
  }
  const r = await env.DB.prepare('SELECT data, at FROM docs WHERE col=? AND id=? AND deleted=0').bind(col, id).first();
  if (r && col === 'txns' && u.facs && !facsTouch(u, r.data)) return json({ exists: false, data: null, at: 0 });
  if (r && (col === 'txnprice' || col === 'inv') && u.level !== 'admin') { // R171: a price or invoice follows its challan (its facility, F11-002 its screen)
    const p = await env.DB.prepare("SELECT data FROM docs WHERE col='txns' AND id=? AND deleted=0").bind(id).first();
    if ((u.facs && (!p || !facsTouch(u, p.data))) || !screenOk(u, col, p ? p.data : null)) return json({ exists: false, data: null, at: 0 });
  }
  if (r && col !== 'txnprice' && col !== 'inv' && !screenOk(u, col, r.data)) return json({ exists: false, data: null, at: 0 }); // F11-002 / F11-009: this screen's right, the order's facilities
  return json({ exists: !!r, data: r ? JSON.parse(forUser(col, r.data, u)) : null, at: r ? r.at || 0 : 0 });
}

// Admin backup: bill photos, a page at a time.
async function attPage(u, env, url) {
  if (u.level !== 'admin') return fail(403, 'permission_denied');
  const after = String(url.searchParams.get('after') || '');
  // F19-005: a page holds at most about 8 MB of photos (at least one), so the Worker never loads 70 MB at once
  const { results: meta } = await env.DB.prepare("SELECT id, length(data) AS n FROM docs WHERE col='att' AND deleted=0 AND id > ? ORDER BY id LIMIT 100").bind(after).all();
  let sum = 0, cut = 0; for (const r of meta || []) { if (cut && sum + (+r.n || 0) > ATT_PAGE_BYTES) break; sum += +r.n || 0; cut++; }
  if (!cut) return json({ docs: [], more: false });
  const last = meta[cut - 1].id;
  const { results } = await env.DB.prepare("SELECT id, data FROM docs WHERE col='att' AND deleted=0 AND id > ? AND id <= ? ORDER BY id").bind(after, last).all();
  return json({ docs: results.map(r => [r.id, JSON.parse(r.data)]), more: cut < meta.length || meta.length === 100 });
}

// Two products may not share an item code. A product that already has its code keeps
// working (old duplicates can still be edited until they are merged); a new product, or
// a code change, onto a code another product uses is refused.
const normCode = c => String(c == null ? '' : c).trim().toLowerCase();
async function codeClash(env, ops) {
  const ups = ops.filter(o => o.col === 'products' && !o.del && o.data && normCode(o.data.code));
  if (!ups.length) return null;
  const gone = new Set(ops.filter(o => o.col === 'products' && o.del).map(o => String(o.id)));
  const codes = [...new Set(ups.map(o => normCode(o.data.code)))], ids = [...new Set(ups.map(o => String(o.id)))];
  // both lookups in one trip to the database
  const [{ results: taken }, { results: mine }] = await env.DB.batch([env.DB.prepare(`SELECT id, lower(trim(json_extract(data,'$.code'))) AS c FROM docs WHERE col='products' AND deleted=0
    AND lower(trim(json_extract(data,'$.code'))) IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(codes)),
    env.DB.prepare(`SELECT id, lower(trim(json_extract(data,'$.code'))) AS c FROM docs WHERE col='products' AND deleted=0
    AND id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids))]);
  const was = Object.fromEntries(mine.map(r => [r.id, r.c])), claim = {};
  for (const o of ups) {
    const id = String(o.id), c = normCode(o.data.code);
    if (claim[c] && claim[c] !== id) return o.data.code;
    claim[c] = id;
    if (was[id] === c) continue;
    (ops.newCodes = ops.newCodes || []).push(c);
    if (taken.some(r => r.c === c && r.id !== id && !gone.has(r.id))) return o.data.code;
  }
  return null;
}

// T101: a return's AWB / tracking number is unique (case and spaces ignored), also against other returns saved in the same write.
// Returns the AWB that clashes, or null.
async function awbClash(env, ops) {
  const want = {}, mine = new Set(), gone = new Set();
  for (const o of ops) {
    if (o.col !== 'returns') continue;
    if (o.del) { gone.add(String(o.id)); continue; }
    if (!o.data || !o.data.awb) continue;
    const n = String(o.data.awb).trim().toLowerCase();
    mine.add(String(o.id));
    if (want[n] && want[n] !== String(o.id)) return o.data.awb;
    want[n] = String(o.id);
  }
  const nos = Object.keys(want); if (!nos.length) return null;
  const inList = nos.map(() => '?').join(',');
  const { results } = await env.DB.prepare(`SELECT id, lower(trim(json_extract(data,'$.awb'))) AS n FROM docs WHERE col='returns' AND deleted=0 AND lower(trim(json_extract(data,'$.awb'))) IN (${inList})`).bind(...nos).all();
  for (const r of results) {
    if (mine.has(String(r.id)) || gone.has(String(r.id))) continue; // the record itself, or deleted in this write
    if (want[r.n]) return r.n;
  }
  return null;
}

// Each record against the user's screen rights. Returns why not, or null. old = rows as they are now.
function rightsClash(u, ops, old, allOps) {
  const O = k => (old[k] && !old[k].deleted ? old[k].d : null);
  if (u.level === 'admin') { // Admin may do everything, except: only a Super Admin changes roles and Admin / Super Admin users
    if (u.super) return null; // "keep one Super Admin" is checked in write()
    for (const o of ops) {
      if (o.col === 'roles') return 'Only a Super Admin can change roles';
      if (o.col === 'ops') {
        const was = (O('ops|' + o.id) || {}).role, now = o.del ? null : o.data && o.data.role;
        if (['admin', 'super'].includes(was) && String(o.id) !== u.op) return 'Only a Super Admin can change an Admin';
        if (['admin', 'super'].includes(now) && was !== now) return 'Only a Super Admin can make someone Admin';
      }
    }
    return null;
  }
  const scrOf = (col, d) => col === 'txns' ? (d && d.type) : col === 'products' || col === 'costs' ? 'catalog' : col === 'pay' ? 'finance' : col === 'tags' ? 'aging' : col;
  for (const o of ops) {
    const col = String(o.col), was = O(col + '|' + o.id);
    if (freeCol(col) && !has(u, freeCol(col), 'v')) return 'Not allowed: ' + (freeCol(col) === 'store' ? 'Store' : 'Returns'); // no See right: nothing of it, not even an unchanged resend
    if (o.same) continue; // b1.3: the user's own record sent again unchanged (the first answer was lost): nothing changes
    if (col === 'txnprice') { if (!u.X.money) return 'Not allowed: prices'; const tw = O('txns|' + o.id), t = (allOps.find(x => x.col === 'txns' && String(x.id) === String(o.id) && !x.del) || {}).data || tw;
      // b1.5: "add" alone changed the buy prices of any existing challan: now only of a new one or the user's own (as for the bill photo).
      // b1.6: deleting a challan also deletes its prices: the delete right is enough for that.
      // R186: a price with no challan behind it could not be checked, so it was let through: only a delete of such a price is allowed
      if (!t && !o.del) return 'Not allowed: prices of a challan that does not exist';
      if (t && !(has(u, t.type, 'e') || (has(u, t.type, 'a') && (!tw || !tw.by || tw.by === u.id)) || (o.del && has(u, t.type, 'd')))) return 'Not allowed: prices of ' + t.type; continue; }
    if (col === 'costs') { if (o.id === '_holding') return 'Only an admin can change rent and bills'; if (!u.X.money || !['catalog', 'in'].some(k => has(u, k, 'a') || has(u, k, 'e'))) return 'Not allowed: buy prices'; continue; }
    if (col === 'tags') { if (!has(u, 'aging', 'e')) return 'Not allowed: Aging'; continue; }
    if (col === 'inv') return 'Not allowed: invoice numbers are given by the server'; // POST /api/invoice; a typed record could repeat a number
    if (col === 'log') { if (o.del || was) return 'Not allowed: ' + col + ' can only be added'; continue; } // T108: added only; its time and who are set by the server
    if (col === 'store') {
      if (o.del) return 'Only an admin can delete store items';
      if (o.data && pausedAt(o.data) && !pausedAt(was)) return 'Only an admin can remove store items'; // F11-005: active 0 removes an item too
      if (!has(u, 'store', was ? 'e' : 'a')) return 'Not allowed: Store (' + (was ? 'edit' : 'add') + ')';
      continue;
    }
    if (col === 'storemv') { if (o.del || was) return 'Only an admin can change or delete a store entry'; if (!has(u, 'store', 'a')) return 'Not allowed: Store (add)'; continue; }
    if (col === 'returns') { // add and correct by the role's rights, only an admin deletes
      if (o.del) return 'Only an admin can delete a return entry';
      // Scanning a piece back writes the return, then the stock entry, then the link between them: the link is part of adding
      // Repacking: the stock entry made when the piece comes back is linked from the receipt's save (the receiver is often not the one who scanned the parcel)
      const rpLink = () => allOps.some(x => x.col === 'repack' && !x.del && x.data && Array.isArray(x.data.lines) && Array.isArray(x.data.rcpts) && x.data.lines.some((l, i) => l && l.rid === o.id && x.data.rcpts.some(r => r && Array.isArray(r.tx) && r.tx[i] === o.data.txn)));
      const link = was && !was.txn && o.data && o.data.txn && sameRec(was, (({ txn, ...x }) => x)(o.data)) && (was.by === u.id || rpLink());
      if (!has(u, 'returns', was && !link ? 'e' : 'a') && !(link && was.by !== u.id && has(u, 'returns', 'e'))) return 'Not allowed: Returns (' + (was && !link ? 'edit' : 'add') + ')';
      continue;
    }
    if (col === 'repack') { // repacking challans: made with the Returns add right, received back with add or edit; only an admin cancels or deletes
      if (o.del) return 'Only an admin can delete a repacking challan';
      if (o.data && o.data.status === 'cancelled' && !(was && was.status === 'cancelled')) return 'Only an admin can cancel a repacking challan';
      if (!(has(u, 'returns', 'a') || (was && has(u, 'returns', 'e')))) return 'Not allowed: Returns (' + (was ? 'edit' : 'add') + ')';
      continue;
    }
    if (col === 'edp') { // EDP reports: add a new day, edit a saved one; only an admin deletes
      if (o.del) return 'Only an admin can delete an EDP report';
      if (!has(u, 'edp', was ? 'e' : 'a')) return 'Not allowed: EDP (' + (was ? 'edit' : 'add') + ')';
      if (was && was.kind === 'mc' && u.level !== 'admin' && !o.same) return EDP_MC_LOCKED; // a saved morning check is view-only (the same record sent again unchanged is not a change)
      continue;
    }
    if (col === 'att' && EDP_ATT.test(o.id)) { // a photo of an EDP report: with the edit right, or with add on a new report or the user's own
      const rid = edpOfAtt(o.id), rw = O('edp|' + rid), inOps = allOps.some(x => x.col === 'edp' && String(x.id) === rid && !x.del);
      if (rw && rw.kind === 'mc' && u.level !== 'admin') return EDP_MC_LOCKED; // photos of a saved morning check are fixed too
      if (!(has(u, 'edp', 'e') || (has(u, 'edp', 'a') && ((!rw && inOps) || (rw && (!rw.by || rw.by === u.id)))))) return 'Not allowed: EDP photo';
      if (!o.del && !o.same && O('att|' + o.id) && !has(u, 'edp', 'e')) return 'Not allowed: EDP photo (replacing a photo needs the edit right)'; // F14-005: add alone may fill an empty slot, not replace a photo that is there
      // a photo is removed from a report only together with the report save that takes it off (or by an admin)
      if (o.del && u.level !== 'admin') { const pr = allOps.find(x => x.col === 'edp' && String(x.id) === rid && !x.del); if (!(pr && Array.isArray(pr.data && pr.data.photos) && !pr.data.photos.map(String).includes(String(o.id).slice(('edp-' + rid + '-').length)))) return 'Only an admin can delete an EDP photo that is still on its report'; }
      continue;
    }
    if (col === 'att') { // a bill photo belongs to a challan the user may add or edit
      const t = (allOps.find(x => x.col === 'txns' && String(x.id) === String(o.id) && !x.del) || {}).data || O('txns|' + o.id);
      if (!t || !(has(u, t.type, 'e') || (has(u, t.type, 'a') && (!t.by || t.by === u.id)) || (o.del && has(u, t.type, 'd')))) return 'Not allowed: bill photo';
      continue;
    }
    if (!RIGHT_COLS.has(col)) return 'Not allowed: ' + col;
    const k = scrOf(col, o.del ? was : o.data), k0 = was && scrOf(col, was);
    const ok = (key, a) => has(u, key, a) || (key === 'adj' && a === 'a' && has(u, 'count', 'a'));
    let need;
    if (o.del) need = 'd';
    else if (!was) need = 'a';
    else if (o.data && o.data.status === 'cancelled' && was.status !== 'cancelled') need = 'd';
    else need = 'e';
    if (!k || !ok(k, need) || (k0 && k0 !== k && !ok(k0, 'e'))) return 'Not allowed: ' + (k || col) + ' (' + { a: 'add', e: 'edit', d: 'delete / cancel' }[need] + ')';
    // Restricted staff work only in their own facilities (Damaged is always allowed).
    if (col === 'txns' && u.facs) {
      const bad = [o.del ? null : o.data, was].filter(Boolean).flatMap(t => (t.lines || []).flatMap(l => [l.loc, l.to])).find(f => f && f !== DMG && !u.facs.includes(String(f)));
      if (bad) return 'You can only work in: ' + u.facs.join(', ') + ' (not ' + bad + ')';
    }
    // F11-009: an order in none of the user's facilities (as chat CT3 shows it) is not theirs to add, change or delete (before or after the save)
    if ((col === 'so' || col === 'po') && u.facs && [o.del ? null : o.data, was].some(d => d && !ordFacOk(u, d))) return 'You can only work in: ' + u.facs.join(', ') + ' (this order is in another facility)';
    if (col === 'txns' && o.data && was && was.status === 'pending' && liveT(o.data)) return 'Only an admin can approve'; // b1.13: no status also means live
    if (col === 'txns' && o.data && was && was.status === 'cancelled' && o.data.status !== 'cancelled') return 'Only an admin can bring back a cancelled entry'; // c1.8
  }
  return null;
}

// Same stock rule as the app (js/core.js eff): what one line does to the stock at each place.
const liveT = t => t && (!t.status || t.status === 'ok');
// R168: a damaged sales return is not sellable: it sits in Damaged, whatever loc was saved (js/core.js stockLoc; the guard SQL below has the same rule).
const stockLoc = (t, l) => t.type === 'sret' && l.cond === 'Damaged' ? DMG : l.loc;
function eff(t, l) {
  if (!liveT(t)) return []; const q = +l.qty || 0;
  switch (t.type) {
    case 'in': case 'sret': case 'adj': return [[stockLoc(t, l), q]];
    case 'out': case 'pret': return [[l.loc, -q]];
    case 'tr': case 'dmg': return [[l.loc, -q], [l.to || DMG, q]];
    case 'conv': return [[l.loc, -q], [l.loc, q, l.tpid + '|' + l.tsize]]; // SKU change: the same pieces leave one SKU and join another, same place
  } return [];
}
const lineKey = l => [l.pid, l.size, l.loc || '', l.to || '', +l.qty || 0, l.cond || '', l.tpid || '', l.tsize || ''].join('|');
const sameLines = (a, b) => !!a && !!b && a.type === b.type && JSON.stringify((a.lines || []).map(lineKey)) === JSON.stringify((b.lines || []).map(lineKey));

function txnBad(d, bulk) {
  if (!TXN_TYPES.has(d.type)) return 'Unknown entry type';
  if (d.status != null && !TXN_ST.has(d.status)) return 'Unknown status';
  if (!dateOk(d.date)) return 'Enter a date';
  if (!String(d.no || '').trim()) return 'Enter a challan number';
  if (String(d.no).trim() === '0') return 'Challan number 0 is not allowed'; // R327: "0" is a placeholder, not a challan number
  const lb = linesBad(d.lines, d.type === 'adj'); if (lb || bulk) return lb; // a backup being restored keeps its old lines as they were
  for (const l of d.lines) {
    if (!String(l.loc || '').trim()) return 'Choose the storage facility on every line';
    if (d.type === 'tr' && (!String(l.to || '').trim() || l.to === l.loc)) return 'A transfer needs a different facility to send to'; // without it the stock would go to Damaged
    if (d.type === 'dmg' && l.to != null && l.to !== '' && l.to !== DMG) return 'A damage entry cannot send stock to another facility'; // b1.15: it worked as a transfer
    if (d.type === 'conv' && (typeof l.tpid !== 'string' || !l.tpid || l.tsize == null || l.tsize === '' || (l.tpid === l.pid && String(l.tsize) === String(l.size)) || !(+l.qty > 0))) return 'An SKU change needs a different new SKU and a quantity on every line';
  }
  return null;
}
// Orders: a number and a date, like challans.
const orderBad = d => !String(d.no || '').trim() ? 'Enter an order number' : !dateOk(d.date) ? 'Enter a date' : null;
// Vendor payments and store entries: the numbers the balances are worked out from.
function payBad(d, was) { // was: the saved record; a date that is not changed is not checked again
  if (!String(d.party || '').trim()) return 'Choose the vendor';
  if (typeof d.amt !== 'number' || !isFinite(d.amt) || d.amt <= 0 || d.amt > 1e10) return 'Enter the amount';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.date || '')) || (!(was && was.date === d.date) && !dateOk(d.date))) return 'Enter the date';
  return null;
}
// A returned parcel (Returns tab): AWB, channel, RTO or customer return, condition, and its claim if any.
const RET_CH = new Set(['Myntra', 'Shopdeck', 'Flipkart', 'Meesho', 'Other']), RET_CLAIM = new Set(['', 'raise', 'wait', 'paid', 'rej']);
function orderFieldsBad(d, was, F0) { // purchase and sales orders: date, due date, party, status, facilities
  const same = k => !!was && String(was[k] ?? '') === String(d[k] ?? '');
  if (!same('date') && !dateOk(d.date)) return 'Enter the date';
  if (d.due != null && d.due !== '' && !same('due') && !dateOk(d.due)) return 'Enter a valid due date';
  if (d.due != null && d.due !== '' && dateOk(d.due) && dateOk(d.date) && String(d.due) < String(d.date) && (!same('due') || !same('date'))) return 'The due date cannot be before the order date';
  if (!same('party') && !String(d.party || '').trim()) return 'Choose the party';
  if (d.status != null && !['open', 'closed', 'cancelled', 'pending'].includes(d.status)) return 'Unknown status';
  if (d.facs != null && !Array.isArray(d.facs)) return 'Bad facilities';
  if (Array.isArray(d.facs) && Array.isArray(F0) && F0.length) { const bad = d.facs.find(f => !F0.includes(f)); if (bad != null) return 'Facility ' + bad + ' is not in your list. Choose one from the list.'; }
  return null;
}
// F04-006: c = { today (India's date), minDate (the back-date limit for staff, or ''), money (may see money) }. Checked when the date or claim changes.
function returnBad(d, was, c = {}) {
  const t = (v, n) => v == null || (typeof v === 'string' && v.length <= n);
  if (typeof d.awb !== 'string' || !/^[A-Za-z0-9_\-]{4,40}$/.test(d.awb)) return 'AWB / tracking number: 4 to 40 letters or digits';
  if (!RET_CH.has(d.ch)) return 'Choose the channel';
  if (d.type !== 'cr' && d.type !== 'rto' && d.type !== 'wrong') return 'Choose customer return, RTO or Wrong RTO';
  if (!['good', 'worn', 'dmg', 'wrong'].includes(d.cond)) return 'Choose the condition';
  if (typeof d.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.date) || (!(was && was.date === d.date) && !dateOk(d.date))) return 'Wrong date';
  if ((!was || was.date !== d.date) && c.today && d.date > c.today) return 'Choose a return date, not after today.';
  if ((!was || was.date !== d.date) && c.minDate && d.date < c.minDate) return 'You can enter dates up to ' + c.backDays + ' day(s) back only. Ask an admin for older entries.';
  if (!RET_CLAIM.has(d.claim || '')) return 'Unknown claim status';
  if (c.today && d.claim === 'paid' && (!was || was.claim !== 'paid') && (!c.money || !(d.amt > 0))) return 'Write the amount that was paid. Only a user who can see money can mark a claim as paid.';
  if (d.amt != null && (typeof d.amt !== 'number' || !isFinite(d.amt) || d.amt < 0 || d.amt > 1e7)) return 'Claim amount must be 0 or more';
  if (!t(d.order, 80) || !t(d.sku, 60) || !t(d.ticket, 40) || !t(d.note, 300) || !t(d.byName, 80) || !t(d.txn, 40)) return 'Text is too long';
  if (d.pc != null && !(Number.isInteger(d.pc) && d.pc > 0 && d.pc < 1e9)) return 'Wrong piece ID';
  return null;
}
// Repacking challan (col 'repack'): worn or tried return parcels sent out to be repacked, and what came back.
// { no: 'RP-YYMM-NNN', date, unit, status: open | part | closed | cancelled, lines: [{ rid, awb, ch, sku, pc, sent, back }],
//   rcpts: [{ date, fac, n: [pieces back per line], tx: [stock entry id per line, or ''], by, byName, at }] }
// After it is saved only three things may happen: a receipt is added, a receipt's stock entry is linked, or an admin cancels it
// (only while it has no receipt). The status and each line's "back" count are worked out here, not taken from the device.
// c: { today (India's date), facs, lockDate, admin, ret: id => the saved return, uid, now }
const RP_NO = /^RP-\d{4}-\d{3,6}$/, RP_AWB = /^[A-Za-z0-9_\-]{4,40}$/;
function repackBad(d, was, c) {
  const str = (v, n) => v == null || (typeof v === 'string' && v.length <= n), int = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
  if (was && was.status === 'cancelled') return 'This repacking challan is cancelled. It cannot be changed.';
  if (typeof d.no !== 'string' || !RP_NO.test(d.no)) return 'Wrong challan number: it is given as RP-YYMM-NNN';
  if (typeof d.date !== 'string' || !dateOk(d.date)) return 'Wrong date';
  if (d.no.slice(3, 7) !== d.date.slice(2, 4) + d.date.slice(5, 7)) return 'The challan number does not fit its date';
  if (typeof d.unit !== 'string' || !d.unit.trim() || d.unit.length > 40) return 'Enter the repacking unit (up to 40 letters)';
  if (!str(d.note, 300) || !str(d.byName, 80) || !str(d.cancelReason, 200)) return 'Text is too long';
  if (d.status != null && !['open', 'part', 'closed', 'cancelled'].includes(d.status)) return 'Unknown status';
  if (!Array.isArray(d.lines) || !d.lines.length || d.lines.length > 200) return 'Add 1 to 200 return parcels to the challan';
  const seen = new Set();
  for (const l of d.lines) {
    if (!l || typeof l !== 'object' || Array.isArray(l)) return 'Bad challan line';
    if (typeof l.rid !== 'string' || !ID_RE.test(l.rid) || l.rid.length > 60) return 'Bad challan line';
    if (seen.has(l.rid)) return 'A return parcel is on this challan twice'; seen.add(l.rid);
    if (typeof l.awb !== 'string' || !RP_AWB.test(l.awb)) return 'AWB / tracking number: 4 to 40 letters or digits';
    if (!RET_CH.has(l.ch)) return 'Choose the channel';
    if (!str(l.sku, 60)) return 'Text is too long';
    if (l.pc != null && !int(l.pc, 1, 1e9 - 1)) return 'Wrong piece ID';
    if (!int(l.sent, 1, 999)) return 'Pieces sent must be a whole number from 1 to 999';
    if (l.pc != null && l.sent !== 1) return 'A parcel with a piece ID is one piece';
    if (l.back != null && !int(l.back, 0, 999)) return 'Received back must be a whole number, 0 or more';
  }
  if (d.rcpts != null && (!Array.isArray(d.rcpts) || d.rcpts.length > 200)) return 'Bad receipts';
  const rc = d.rcpts || [], wr = (was && was.rcpts) || [];
  if (!was) { // a new challan
    if (d.date > c.today) return 'The date is in the future';
    if (rc.length || d.status === 'cancelled') return 'A new repacking challan has no receipt yet';
    for (const l of d.lines) {
      const r = c.ret(l.rid);
      if (!r || String(r.awb || '').toUpperCase() !== l.awb.toUpperCase()) return 'Return ' + l.awb + ' was not found. Refresh and try again.';
      if (r.cond !== 'worn') return 'Return ' + l.awb + ' is not marked “Worn or tried”: only those go to repacking';
      if (r.type === 'wrong') return 'Return ' + l.awb + ' is a Wrong RTO: it goes back to the courier, not to repacking';
      if (r.txn) return 'Return ' + l.awb + ' is already in stock';
      if (r.pc != null && l.sent !== 1) return 'A parcel with a piece ID is one piece';
      l.awb = r.awb; l.ch = RET_CH.has(r.ch) ? r.ch : l.ch; l.sku = typeof r.sku === 'string' ? r.sku : ''; if (r.pc != null) l.pc = r.pc; else delete l.pc; // what the parcel is comes from the saved return
      l.back = 0;
    }
    d.rcpts = []; d.status = 'open'; d.at = c.now;
    return null;
  }
  // a saved challan: its number, date, unit and lines stay as they are
  const head = x => JSON.stringify([x.no, x.date, x.unit, x.note || '', (x.lines || []).map(l => [l.rid, l.awb, l.ch, l.sku || '', l.pc ?? null, l.sent])]);
  if (head(was) !== head(d)) return 'A saved repacking challan cannot be changed: only pieces received back can be added. An admin can cancel it while nothing is received.';
  if (rc.length < wr.length) return 'A saved receipt cannot be removed. To take the pieces out of stock, cancel the stock entry in Stock → Sales returns.';
  d.at = was.at; if (was.byName != null) d.byName = was.byName; else delete d.byName; // who made it and when stay
  const n = d.lines.length;
  for (let i = 0; i < rc.length; i++) {
    const r = rc[i], w = wr[i];
    if (!r || typeof r !== 'object' || Array.isArray(r)) return 'Bad receipt';
    if (!Array.isArray(r.n) || r.n.length !== n || r.n.some(v => !int(v, 0, 999))) return 'Received back must be a whole number, 0 or more';
    if (r.tx != null && (!Array.isArray(r.tx) || r.tx.length !== n || r.tx.some((t, k) => typeof t !== 'string' || (t !== '' && (!ID_RE.test(t) || t.length > 40 || !r.n[k]))))) return 'Bad stock entry link';
    if (w) { // an older receipt: only its stock entry links may be filled in
      const k = x => JSON.stringify([x.date, x.fac, x.n, x.by ?? null, x.byName || '', x.at ?? null]);
      if (k(w) !== k(r)) return 'A saved receipt cannot be changed. To take the pieces out of stock, cancel the stock entry in Stock → Sales returns.';
      continue;
    }
    if (typeof r.date !== 'string' || !dateOk(r.date)) return 'Wrong receipt date';
    if (r.date > c.today) return 'The receipt date is in the future';
    if (r.date < d.date) return 'The receipt date cannot be before the challan date';
    if (c.lockDate && !c.admin && r.date <= c.lockDate) return 'Entries up to ' + c.lockDate + ' are locked by the admin';
    if (typeof r.fac !== 'string' || !r.fac.trim() || r.fac.length > 80) return 'Choose the facility the pieces go to';
    if (Array.isArray(c.facs) && c.facs.length && !c.facs.includes(r.fac)) return 'Facility ' + r.fac + ' is not in your list. Choose one from the list.';
    if (!str(r.byName, 80)) return 'Text is too long';
    if (!r.n.some(v => v > 0)) return 'Enter how many pieces came back';
    r.by = c.uid; r.at = c.now; if (!Array.isArray(r.tx)) r.tx = r.n.map(() => '');
  }
  let sent = 0, back = 0;
  for (let k = 0; k < n; k++) { const b = rc.reduce((a, r) => a + r.n[k], 0), l = d.lines[k];
    if (b > l.sent) return 'More pieces received back than were sent for ' + l.awb + ' (' + b + ' of ' + l.sent + ')';
    l.back = b; sent += l.sent; back += b; }
  if (d.status === 'cancelled') {
    if (!c.admin) return 'Only an admin can cancel a repacking challan';
    if (wr.length || rc.length) return 'This challan has pieces received back: it cannot be cancelled. Cancel the stock entries in Stock → Sales returns if the receipt was wrong.';
    d.cancelledBy = c.uid; d.cancelledAt = c.now;
    return null;
  }
  d.status = back >= sent ? 'closed' : back > 0 ? 'part' : 'open';
  return null;
}
// Two challans may not share a number, and a return parcel is on one challan only (a cancelled challan frees its parcels).
// Returns the text of the clash, or null. ops.rpNos / ops.rpRids: what the save checks again inside itself.
async function repackClash(env, ops, old) {
  const ups = ops.filter(o => o.col === 'repack' && !o.del && o.data && o.data.status !== 'cancelled'); if (!ups.length) return null;
  const mine = new Set(ops.filter(o => o.col === 'repack').map(o => String(o.id))), nos = {}, rids = {};
  for (const o of ups) {
    const was = old[o.col + '|' + o.id], isNew = !(was && !was.deleted);
    const n = String(o.data.no || '').trim().toLowerCase();
    if (isNew || String(was.d.no || '').trim().toLowerCase() !== n) { if (nos[n] && nos[n] !== o.id) return 'duplicate_no: number ' + o.data.no + ' is already used. Change the number and save again.'; nos[n] = o.id; }
    if (isNew) for (const l of o.data.lines || []) { if (rids[l.rid] && rids[l.rid] !== o.id) return 'on_challan: return ' + l.awb + ' is on two challans in this save.'; rids[l.rid] = o.id; }
  }
  ops.rpNos = Object.keys(nos); ops.rpRids = Object.keys(rids);
  if (ops.rpNos.length) {
    const { results } = await env.DB.prepare("SELECT id, json_extract(data,'$.no') AS no FROM docs WHERE col='repack' AND deleted=0 AND lower(trim(json_extract(data,'$.no'))) IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ops.rpNos)).all();
    const hit = (results || []).find(r => !mine.has(String(r.id))); if (hit) return 'duplicate_no: number ' + hit.no + ' is already used. Change the number and save again.';
  }
  if (ops.rpRids.length) {
    const { results } = await env.DB.prepare("SELECT d.id AS id, json_extract(d.data,'$.no') AS no, json_extract(j.value,'$.awb') AS awb FROM docs d, json_each(d.data,'$.lines') j WHERE d.col='repack' AND d.deleted=0 AND COALESCE(json_extract(d.data,'$.status'),'open') != 'cancelled' AND json_extract(j.value,'$.rid') IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ops.rpRids)).all();
    const hit = (results || []).find(r => !mine.has(String(r.id))); if (hit) return 'on_challan: return ' + hit.awb + ' is already on repacking challan ' + hit.no + '.';
  }
  return null;
}
function storeMvBad(d) {
  if (d.type !== 'add' && d.type !== 'use') return 'Unknown store entry';
  if (!String(d.item || '').trim()) return 'Choose the store item';
  if (!Number.isInteger(d.qty) || d.qty < 1 || d.qty > 1e6) return 'Quantity must be a whole number of 1 or more';
  if (d.rate != null && (typeof d.rate !== 'number' || !isFinite(d.rate) || d.rate < 0)) return 'Rate must be 0 or more';
  return null;
}
// b1.8: prices were not checked: a rate must be a number from 0 up (text counted as 0, negative and huge numbers were saved).
const rateBad = v => v != null && (typeof v !== 'number' || !isFinite(v) || v < 0 || v > 1e9);
const mapBad = (m, w) => !!m && typeof m === 'object' && Object.keys(m).some(k => !(w && typeof w === 'object' && w[k] === m[k]) && rateBad(m[k]));
// Only what this save changes is checked, so an old record is never refused on a re-save.
function priceBad(col, d, was) {
  const w = was || {};
  if (col === 'txnprice') {
    if (d.rates != null && !Array.isArray(d.rates)) return 'Rates must be a list';
    if ((d.rates || []).some((r, i) => !(Array.isArray(w.rates) && w.rates[i] === r) && rateBad(r))) return 'A rate must be a number, 0 or more';
    if (d.extra !== w.extra && rateBad(d.extra)) return 'Other charges must be a number, 0 or more';
  } else if (col === 'costs') {
    if (d.buy !== w.buy && (typeof d.buy === 'object' ? mapBad(d.buy, w.buy) : rateBad(d.buy))) return 'A buy price must be a number, 0 or more';
    if (mapBad(d.size, w.size)) return 'A buy price must be a number, 0 or more';
  } else if (Array.isArray(d.lines)) { // challans and orders: the rate on each line
    const wl = Array.isArray(w.lines) ? w.lines : [];
    if (d.lines.some((l, i) => l && !(wl[i] && wl[i].rate === l.rate) && rateBad(l.rate))) return 'A rate must be a number, 0 or more';
    if (col === 'txns' && d.type === 'tr' && d.lines.some((l, i) => l && !(wl[i] && wl[i].rate === l.rate) && l.rate > 1e7)) return 'The transfer value is too large. Check the number.'; // value per piece: optional, 0 to 1 crore
  }
  return null;
}
// b1.9: store items were not checked at all, and a store entry could name an item that does not exist or carry any text as its date.
// batch 2 bug 81: the same item name (spaces and capitals ignored) is not kept twice
const normItem = s => String(s == null ? '' : s).trim().replace(/\s+/g, ' ').toLowerCase();
function storeBad(d, was) {
  const w = was || {};
  if (d.name !== w.name && (typeof d.name !== 'string' || !d.name.trim() || d.name.length > 200)) return 'Enter the item name';
  if (d.rate !== w.rate && rateBad(d.rate)) return 'Rate must be 0 or more';
  if (d.min !== w.min && d.min != null && (typeof d.min !== 'number' || !isFinite(d.min) || d.min < 0)) return 'Alert level must be 0 or more';
  return null;
}
// b1.9: store stock may not go below zero either (two phones using the last pieces at once both got through).
// Looks at new "use" entries only; returns why not, or null. ops.sguard: the items the save checks again inside itself.
async function storeClash(env, ops, old) {
  // The net change this save makes per item: a new line, minus the old record of an edit or delete.
  const net = {}, items = new Set(), sg = (t, q) => (t === 'use' ? -q : q);
  for (const o of ops) {
    if (o.col !== 'storemv' || o.same) continue;
    const was = old['storemv|' + o.id];
    if (!o.del && o.data) { const it = String(o.data.item); net[it] = (net[it] || 0) + sg(o.data.type, +o.data.qty || 0); items.add(it); }
    if (was && !was.deleted && was.d) { const it = String(was.d.item); net[it] = (net[it] || 0) - sg(was.d.type, +was.d.qty || 0); items.add(it); }
  }
  if (!items.size) return null;
  const list = [...items];
  const { results } = await env.DB.prepare("SELECT json_extract(data,'$.item') AS i, SUM(CASE WHEN json_extract(data,'$.type')='use' THEN -1 ELSE 1 END * CAST(json_extract(data,'$.qty') AS INTEGER)) AS q FROM docs WHERE col='storemv' AND deleted=0 AND json_extract(data,'$.item') IN (SELECT value FROM json_each(?)) GROUP BY json_extract(data,'$.item')").bind(JSON.stringify(list)).all();
  const have = {}; (results || []).forEach(r => have[r.i] = +r.q || 0);
  ops.sguard = list.filter(it => net[it] < 0); // checked again inside the save itself: only items this save takes from (adding to an item already below zero was refused as a clash)
  for (const it of list) {
    if (net[it] < 0 && (have[it] || 0) + net[it] < 0) { const s = old['store|' + it]; return `Only ${Math.max(0, have[it] || 0)} of ${(s && s.d && s.d.name) || 'this item'} in store. Someone may have used it just now.`; }
  }
  return null;
}
// c1.3: with approval on, these also need approval again when staff change them (as lines and date already did).
const apprKey = x => JSON.stringify([String(x.no || ''), String(x.party || ''), String(x.ref || ''), (Array.isArray(x.lines) ? x.lines : []).map(l => +(l && l.rate) || 0)]);
// b1.3: is this the same record as the saved one? (who made it and, while it waits for approval, the status are the server's)
const sameRec = (w, d) => { const b = x => { const { by, op, editedBy, ...r } = x; if (w.status === 'pending' && (r.status == null || r.status === 'ok' || r.status === 'pending')) delete r.status; return JSON.stringify(r); }; return b(w) === b(d); };
function linesBad(lines, signed) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 3000) return 'Add 1 to 3000 lines';
  for (const l of lines) {
    if (!l || typeof l.pid !== 'string' || !l.pid || l.size == null || l.size === '') return 'A line has no item';
    const q = l.qty;
    if (!Number.isInteger(q) || q === 0 || Math.abs(q) > 1e6 || (!signed && q < 0)) return 'Quantity must be a whole number' + (signed ? '' : ' above 0');
    if (l.ser != null && (!Array.isArray(l.ser) || l.ser.some(n => !Number.isInteger(n) || n < 1))) return 'Bad piece IDs';
  }
  return null;
}

// A product must have an item code and a list of sizes: one broken product would stop the app on every device.
// F01-004: prices, GST % and re-order level are checked too (the same rules as the browser). Only what this save changes is checked.
const GST_SLABS = [0, 0.1, 0.25, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
const pPriceBad = v => v != null && (typeof v !== 'number' || !isFinite(v) || v < 0 || v > 1e7);
function prodBad(d, was) {
  if (!String(d.code == null ? '' : d.code).trim()) return 'A product needs an item code';
  if (/[\s_]/.test(String(d.code).trim())) return 'Item code cannot contain spaces or “_”';
  if (!Array.isArray(d.sizes) || !d.sizes.length || d.sizes.length > 60 || d.sizes.some(z => (typeof z !== 'string' && typeof z !== 'number') || !String(z).trim())) return 'A product needs 1 to 60 sizes';
  if (new Set(d.sizes.map(z => String(z).trim().toLowerCase())).size !== d.sizes.length) return 'A size is listed twice';
  const w = was && typeof was === 'object' ? was : {}, sale = d.sale && typeof d.sale === 'object' ? d.sale : {}, mrp = d.mrp && typeof d.mrp === 'object' ? d.mrp : {};
  const wsale = w.sale && typeof w.sale === 'object' ? w.sale : {}, wmrp = w.mrp && typeof w.mrp === 'object' ? w.mrp : {};
  for (const s of Object.keys(sale)) if (sale[s] !== wsale[s] && pPriceBad(sale[s])) return 'Size ' + s + ': a price cannot be below 0, and must be a number up to 10000000.';
  for (const s of Object.keys(mrp)) if (mrp[s] !== wmrp[s] && pPriceBad(mrp[s])) return 'Size ' + s + ': a price cannot be below 0, and must be a number up to 10000000.';
  for (const s of Object.keys(sale)) { const mr = mrp[s]; if ((sale[s] !== wsale[s] || mr !== wmrp[s]) && typeof mr === 'number' && mr > 0 && +sale[s] > mr) return 'Size ' + s + ': sale price is above MRP.'; }
  if (d.gst != null && d.gst !== '' && d.gst !== w.gst && !GST_SLABS.includes(+d.gst)) return 'GST % must be a GST slab: 0, 0.1, 0.25, 1.5, 3, 5, 6, 7.5, 12, 18, 28 or 40.';
  if (d.reorder != null && d.reorder !== '' && d.reorder !== w.reorder && !(Number.isInteger(+d.reorder) && +d.reorder >= 0 && +d.reorder <= 100000)) return 'Re-order level must be between 0 and 100000.';
  return null;
}

// Two entries may not share a number (challans, POs and SOs together).
async function noClash(env, ops, old) {
  const want = {}; const mine = new Set();
  for (const o of ops) {
    if (!['txns', 'po', 'so'].includes(o.col)) continue;
    mine.add(o.col + '|' + o.id);
    if (o.del || !o.data) continue;
    const n = String(o.data.no || '').trim().toLowerCase(), was = old[o.col + '|' + o.id];
    if (!n || (was && !was.deleted && String(was.d.no || '').trim().toLowerCase() === n)) continue;
    if (want[n] && want[n] !== o.col + '|' + o.id) return n;
    want[n] = o.col + '|' + o.id;
  }
  const nos = Object.keys(want); ops.newNos = nos; if (!nos.length) return null;
  // R2-09: a list of placeholders lets SQLite use the docs_no index (json_each made it scan every challan). Long lists keep the old query (bind limit).
  const few = nos.length <= 90;
  const inList = few ? nos.map(() => '?').join(',') : null;
  const sql = few ? `SELECT col, id, lower(trim(json_extract(data,'$.no'))) AS n FROM docs WHERE col IN ('txns','po','so') AND deleted=0 AND lower(trim(json_extract(data,'$.no'))) IN (${inList})`
    : `SELECT col, id, lower(trim(json_extract(data,'$.no'))) AS n FROM docs WHERE col IN ('txns','po','so') AND deleted=0 AND lower(trim(json_extract(data,'$.no'))) IN (SELECT value FROM json_each(?))`;
  const { results } = await env.DB.prepare(sql).bind(...(few ? nos : [JSON.stringify(nos)])).all();
  for (const r of results) if (!mine.has(r.col + '|' + r.id)) return r.n;
  return null;
}

// Stock may not go below zero. Checked on the server, so two phones selling the last piece at once cannot both win.
// EON-F01-001: a size cannot be removed from a product while it has stock (any place, Damaged included) or is on an open order.
// The app checks this too (js/views.js); the server check stops a second device from removing it.
async function sizeInUse(env, pid, sizes) {
  const { results } = await env.DB.prepare("SELECT data FROM docs WHERE col='txns' AND deleted=0 AND EXISTS (SELECT 1 FROM json_each(data,'$.lines') j WHERE json_extract(j.value,'$.pid') = ?1 OR json_extract(j.value,'$.tpid') = ?1)").bind(String(pid)).all();
  const tot = {};
  for (const r of results || []) { let t = null; try { t = JSON.parse(r.data); } catch (e) {} if (!t) continue; for (const l of t.lines || []) if (l) for (const [loc, q, sk] of eff(t, l)) if (loc) { const k = (sk || l.pid + '|' + l.size); tot[k] = (tot[k] || 0) + q; } }
  const onStock = sizes.filter(s => (tot[pid + '|' + s] || 0) !== 0);
  if (onStock.length) return 'Size ' + onStock.join(', ') + ' still has stock. Move or sell it first, then remove the size.';
  const { results: od } = await env.DB.prepare("SELECT data FROM docs WHERE col IN ('so','po') AND deleted=0 AND json_extract(data,'$.status')='open' AND EXISTS (SELECT 1 FROM json_each(data,'$.lines') j WHERE json_extract(j.value,'$.pid') = ?1)").bind(String(pid)).all();
  const onOrder = sizes.filter(s => (od || []).some(r => { let o = null; try { o = JSON.parse(r.data); } catch (e) {} return o && (o.lines || []).some(l => l && String(l.pid) === String(pid) && String(l.size) === String(s)); }));
  if (onOrder.length) return 'Size ' + onOrder.join(', ') + ' is on an open sales / purchase order. Close or cancel that order first.';
  return null;
}

async function stockClash(env, ops) {
  const tx = ops.filter(o => o.col === 'txns'); if (!tx.length) return null;
  const pids = new Set();
  tx.forEach(o => [o.del ? null : o.data, o.was].forEach(t => t && (t.lines || []).forEach(l => { pids.add(String(l.pid)); if (l.tpid) pids.add(String(l.tpid)); })));
  if (!pids.size) return null;
  const { results } = await env.DB.prepare(`SELECT id, data FROM docs WHERE col='txns' AND deleted=0 AND EXISTS (SELECT 1 FROM json_each(data,'$.lines') j WHERE json_extract(j.value,'$.pid') IN (SELECT value FROM json_each(?1)) OR json_extract(j.value,'$.tpid') IN (SELECT value FROM json_each(?1)))`).bind(JSON.stringify([...pids])).all();
  const cur = {}; results.forEach(r => cur[r.id] = JSON.parse(r.data));
  const bal = docs => { const b = {}; for (const t of Object.values(docs)) if (t) for (const l of t.lines || []) for (const [loc, q, sk] of eff(t, l)) if (loc) { const k = (sk || l.pid + '|' + l.size) + '|' + loc; b[k] = (b[k] || 0) + q; } return b; };
  const before = bal(cur), nx = { ...cur }, touched = new Set();
  for (const o of tx) {
    const id = String(o.id);
    [cur[id], o.del ? null : o.data].forEach(t => t && (t.lines || []).forEach(l => eff(t, l).forEach(([loc, , sk]) => loc && touched.add((sk || l.pid + '|' + l.size) + '|' + loc))));
    nx[id] = o.del ? null : o.data;
  }
  const after = bal(nx);
  ops.guard = [...touched].filter(k => (after[k] || 0) < 0 || (after[k] || 0) < (before[k] || 0)).map(k => { const i = k.indexOf('|'), j = k.lastIndexOf('|'); return [k.slice(0, i), k.slice(i + 1, j), k.slice(j + 1), before[k] || 0]; });
  for (const k of touched) {
    const a = after[k] || 0, b = before[k] || 0;
    if (a < 0 && a < b) {
      const [pid, size, loc] = k.split('|');
      const p = await env.DB.prepare("SELECT json_extract(data,'$.code') AS c FROM docs WHERE col='products' AND id=?").bind(pid).first();
      return `Not enough stock: ${(p && p.c) || pid}_${size} at ${loc} would go to ${a}. Someone may have used it just now. Not more than the stock on hand can go out.`;
    }
  }
  return null;
}

/* ---------- EDP reports: two daily forms (col 'edp'), one record per form and date ----------
   id = kind-date: mc-YYYY-MM-DD (Morning Check) or dr-YYYY-MM-DD (Daily Report). Photos are 'att' records edp-<id>-<1..6>. */
const EDP_ATT = /^edp-((?:mc|dr)-\d{4}-\d{2}-\d{2})-([1-6])$/, EDP_ROWS = 100, EDP_PHOTOS = 6;
const edpOfAtt = id => (String(id).match(EDP_ATT) || [])[1] || '';
const EDP_MC_LOCKED = 'A saved morning check cannot be changed. Only an admin can correct it.';
const EDP_IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
function edpBad(d, id) {
  const txt = (v, n) => v == null || (typeof v === 'string' && v.length <= n);
  const nn = v => v == null || v === '' || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e9); // a number box may be empty
  const list = (v, n) => v == null || (Array.isArray(v) && v.length <= n);
  if (d.kind !== 'mc' && d.kind !== 'dr') return 'Unknown EDP report type';
  if (!dateOk(d.date)) return 'Enter the report date';
  if (id !== d.kind + '-' + d.date) return 'The report name does not match its type and date';
  if (!txt(d.notes, 1000)) return 'Notes are too long (1,000 letters at most)';
  if (!list(d.ticks, 60) || (d.ticks || []).some(k => typeof k !== 'string' || !/^[a-z0-9_]{1,24}$/.test(k)) || new Set(d.ticks || []).size !== (d.ticks || []).length) return 'Bad tick list';
  if (!list(d.photos, EDP_PHOTOS) || (d.photos || []).some(n => !Number.isInteger(n) || n < 1 || n > EDP_PHOTOS) || new Set(d.photos || []).size !== (d.photos || []).length) return 'A report can have ' + EDP_PHOTOS + ' photos at most';
  if (d.kind === 'mc') {
    if (d.rows != null || d.purchase != null || d.times != null) return 'Bad morning check';
    const q = d.qty;
    if (q != null && (typeof q !== 'object' || Array.isArray(q) || Object.keys(q).length > 60 || Object.keys(q).some(k => !/^[a-z0-9_]{1,24}$/.test(k) || !nn(q[k]) || q[k] === ''))) return 'Stock numbers must be 0 or more';
    if (!list(d.extra, 20)) return 'Too many extra sizes (20 at most)';
    for (const x of d.extra || []) {
      if (!x || typeof x !== 'object' || Array.isArray(x)) return 'Bad extra size';
      if (x.item !== 'butter' && x.item !== 'white') return 'Bad extra size';
      if (typeof x.size !== 'string' || !x.size.trim() || x.size.length > 20) return 'Enter the size (20 letters at most)';
      if (!nn(x.qty)) return 'Stock numbers must be 0 or more';
    }
  } else {
    if (d.qty != null || d.extra != null) return 'Bad daily report';
    if (!list(d.rows, EDP_ROWS)) return 'Too many delivery challan rows (' + EDP_ROWS + ' at most)';
    for (const r of d.rows || []) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return 'Bad delivery challan row';
      if (!txt(r.ch, 40) || !txt(r.job, 40) || !txt(r.party, 80)) return 'Text in a delivery challan row is too long';
      if (!['fab', 'fus', 'prn', 'fresh', 'total'].every(k => nn(r[k]))) return 'Metres must be numbers, 0 or more';
      // F14-008: a missing total is NaN in the check below and passed it. A blank row (no metres) may go without one.
      if ((r.total === undefined || r.total === null) && [r.fab, r.fus, r.prn, r.fresh].some(v => Number(v) > 0)) return 'Row total is missing';
      if (Math.abs(Number(r.total) - (Number(r.fab) + Number(r.fus) + Number(r.prn) + Number(r.fresh))) > 0.0051) return 'Row total must equal the four metres added together'; // F14-004: the app rounds the total to 2 decimals, so a half-cent difference (0.005 plus float error) is allowed
    }
    if (!list(d.purchase, EDP_ROWS)) return 'Too many purchase rows (' + EDP_ROWS + ' at most)';
    for (const r of d.purchase || []) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return 'Bad purchase row';
      if (!txt(r.party, 80) || !txt(r.type, 60) || !txt(r.details, 200)) return 'Text in a purchase row is too long';
      if (!nn(r.qty)) return 'Purchase quantity must be a number, 0 or more';
    }
    const t = d.times;
    if (t != null && (typeof t !== 'object' || Array.isArray(t) || Object.keys(t).some(k => !['start', 'heat', 'end'].includes(k) || !(t[k] === '' || t[k] == null || (typeof t[k] === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t[k])))))) return 'Enter times as hours and minutes';
    if (t) { // start <= heat <= end, where each is given
      const mins = v => (v ? +v.slice(0, 2) * 60 + +v.slice(3, 5) : null), s = mins(t.start), h = mins(t.heat), e = mins(t.end);
      if (s !== null && h !== null && h < s) return 'Heat time is before the start time';
      if (s !== null && e !== null && e < s) return 'End time is before the start time';
      if (h !== null && e !== null && e < h) return 'End time is before the heat time';
    }
  }
  return null;
}

// T80: a PIN is set here (admin only), not through the general save queue. Body: {id: the user's id, or '' for a new user, data: the user's fields incl. pin}.
// The save itself is the same as the write queue's (same checks); only the route and the body are dedicated.
async function opsPin(u, env, request) {
  let b; try { b = await request.json(); } catch (e) { return fail(400, 'invalid_argument', 'Bad JSON'); }
  const sent = b && b.data && typeof b.data === 'object' && !Array.isArray(b.data) ? { ...b.data } : null;
  if (!sent) return fail(400, 'invalid_argument', 'Send the user and the PIN');
  if (u.level !== 'admin') return fail(403, 'permission_denied', 'Only an admin can set a PIN');
  const pin = String(sent.pin || '');
  if (!/^\d{4,8}$/.test(pin)) return fail(400, 'invalid_argument', 'PIN must be 4 to 8 digits');
  const id = typeof b.id === 'string' && b.id ? b.id : 'op' + hex(crypto.getRandomValues(new Uint8Array(8)));
  // F12-006: the save replaces the whole user record, so the fields not sent (role, active, facilities, companies, phone...) are kept from the saved record.
  const { results: saved } = await env.DB.prepare("SELECT data FROM docs WHERE col='ops' AND id=? AND deleted=0").bind(id).all();
  const d = saved && saved[0] ? { ...JSON.parse(saved[0].data), ...sent } : sent;
  // F12-005: the copy's saved time goes along, so a PIN saved from an old copy is refused when someone changed the user since (as a normal save is)
  const base = b.base; delete d._at;
  delete d.salt; delete d.ptag; delete d.outs; // the server makes the salt and keeps these
  const req = new Request(request.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ops: [{ col: 'ops', id, data: d, base: base == null ? undefined : base }] }) });
  return write(u, env, req);
}
// The records a save answers with (the server may have filled in who / status / rates): used by write() and its replay.
const SAVED_COLS = ['txns', 'po', 'so', 'pay', 'log', 'storemv', 'inv', 'returns', 'repack', 'edp'];
async function write(u, env, request) {
  // F19-004: the size is checked before parsing. An admin's bulk restore (rows of photos) is not capped; it is checked below if it is not bulk.
  const capped = u.level !== 'admin', cl = +request.headers.get('content-length') || 0;
  if (capped && cl > WRITE_MAX) return fail(413, 'too_large', 'The save is too large. Save fewer records at a time.');
  let text = ''; try { text = await request.text(); } catch (e) { return fail(400, 'invalid_argument', 'Bad JSON'); }
  if (capped && text.length > WRITE_MAX) return fail(413, 'too_large', 'The save is too large. Save fewer records at a time.');
  let body; try { body = JSON.parse(text); } catch (e) { return fail(400, 'invalid_argument', 'Bad JSON'); }
  const ops = Array.isArray(body && body.ops) ? body.ops : null;
  if (!ops || !ops.length || ops.length > 500) return fail(400, 'invalid_argument', 'Send 1 to 500 changes');
  const bulk = !!body.bulk && u.level === 'admin'; // restore / wipe: rows come in any order
  if (!bulk && text.length > WRITE_MAX) return fail(413, 'too_large', 'The save is too large. Save fewer records at a time.');
  const now = Date.now(), stmts = [], money = u.level === 'admin' || !!u.X.money;
  // T57: a save sent again with the same request id (the first answer was lost) is answered as saved, not saved twice.
  const rid = !bulk && typeof body.rid === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(body.rid) ? u.id + ':' + body.rid : null;
  // F19-003: a replay answers with the records as they are stored now (the same ones the first try returned), so the device does not keep its own copy.
  const replay = async at => {
    const saved = [];
    for (const o of ops) {
      if (!o || typeof o !== 'object' || o.del || !COL_RE.test(String(o.col || '')) || !ID_RE.test(String(o.id || '')) || !canWrite(u, o.col, o.id)) continue;
      if (!SAVED_COLS.includes(o.col) && !(o.col === 'txnprice' && money)) continue;
      const r = await env.DB.prepare('SELECT data FROM docs WHERE col = ? AND id = ? AND deleted = 0').bind(o.col, String(o.id)).first();
      if (r && r.data) saved.push([o.col, String(o.id), money ? JSON.parse(r.data) : JSON.parse(hideMoney(o.col, r.data, u))]);
    }
    return json({ ok: true, seq: ((await env.DB.prepare('SELECT COALESCE(MAX(seq),0) AS m FROM docs').first()) || {}).m || 0, at, saved });
  };
  // F07-001: "same" is set only by the server (below, for staff, after checking the record is unchanged). A value sent by the device is dropped, so it cannot skip the rights checks.
  for (const o of ops) if (o && typeof o === 'object') delete o.same;
  if (rid) { const w = await env.DB.prepare('SELECT at FROM write_ids WHERE id = ?').bind(rid).first(); if (w) return replay(w.at); }
  for (const o of ops) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return fail(400, 'invalid_argument', 'Bad change');
    o.col = String(o.col || ''); o.id = String(o.id || '');
    if (!COL_RE.test(o.col) || !ID_RE.test(o.id)) return fail(400, 'invalid_argument', 'Bad name: ' + o.col + '/' + o.id);
    if (!canWrite(u, o.col, o.id)) return fail(403, 'permission_denied', 'Not allowed: ' + o.col);
    if (EDP_ATT.test(o.id) && o.col !== 'att') return fail(400, 'invalid_argument', 'Bad name: ' + o.col + '/' + o.id); // these names are kept for EDP report photos
    // A bill photo (and an EDP photo) is stored only as a JPEG, PNG or WebP picture in base64. The app shows nothing else (core.js safeImg),
    // so a value of any other kind (text, HTML, SVG) would only sit in the database. Restore (bulk) keeps old rows as they are.
    if (!o.del && o.col === 'att' && !bulk && !(o.data && typeof o.data.img === 'string' && EDP_IMG.test(o.data.img))) return fail(400, 'invalid_argument', 'A bill photo must be a JPEG, PNG or WebP picture');
    if (!o.del && (!o.data || typeof o.data !== 'object' || Array.isArray(o.data))) return fail(400, 'invalid_argument', 'Data must be an object');
    if (!o.del && (o.col === 'txns' || o.col === 'po' || o.col === 'so') && o.data.lines != null && (!Array.isArray(o.data.lines) || o.data.lines.some(l => !l || typeof l !== 'object'))) return fail(400, 'invalid_argument', 'Add 1 to 3000 lines'); // text or empty lines gave a server error further down
    // every piece in a challan line has its own ID: the IDs listed must match the quantity (no line with fewer IDs than pieces)
    if (o.col === 'txns' && !o.del && Array.isArray(o.data.lines)) for (const l of o.data.lines) { const q = Math.abs(+(l && l.qty) || 0); if (l && Array.isArray(l.ser) && l.ser.length && l.ser.length !== q) return fail(400, 'invalid_argument', `Piece IDs (${l.ser.length}) do not match the quantity (${q}) on a line`);
      if (l && Array.isArray(l.ser) && new Set(l.ser).size !== l.ser.length) return fail(400, 'invalid_argument', 'A piece ID is listed twice on a line'); } // T9: one ID, one piece
  }
  // Everything the checks need, in one trip: the rows as they are now, the challans behind bill photos, prices, settings.
  const keys = new Set(ops.map(o => o.col + '|' + o.id));
  ops.forEach(o => { if (o.col === 'att' && EDP_ATT.test(o.id)) { keys.add('edp|' + edpOfAtt(o.id)); keys.add('settings|main'); } }); // EON-F14-001: the lock date is read for a report photo too
  ops.forEach(o => { if (o.col === 'att') keys.add('txns|' + o.id); if (o.col === 'txns') { keys.add('txnprice|' + o.id); keys.add('inv|' + o.id); /* the issued-invoice check below never saw the invoice: it was not read */ } if (o.col === 'txnprice') keys.add('txns|' + o.id); });
  if (ops.some(o => ['txns', 'txnprice', 'po', 'so', 'pay', 'storemv', 'returns', 'repack', 'inv', 'edp'].includes(o.col))) keys.add('settings|main'); // po/so: the facility list (T31)
  ops.forEach(o => { if (o.col === 'repack' && !o.del && Array.isArray(o.data.lines)) o.data.lines.slice(0, 200).forEach(l => { if (l && typeof l.rid === 'string' && ID_RE.test(l.rid)) keys.add('returns|' + l.rid); }); }); // the return parcels of a repacking challan
  ops.forEach(o => { if (o.col === 'storemv' && !o.del && typeof o.data.item === 'string' && ID_RE.test(o.data.item)) keys.add('store|' + o.data.item); }); // b1.9: the item of a store entry
  ops.forEach(o => { if (o.col === 'returns' && !o.del && o.data && typeof o.data.txn === 'string' && ID_RE.test(o.data.txn)) keys.add('txns|' + o.data.txn); }); // F04-002: the stock entry of a return
  if (!money) ops.forEach(o => { if ((o.col === 'txns' || o.col === 'so') && !o.del && Array.isArray(o.data.lines)) o.data.lines.forEach(l => { if (typeof l.pid === 'string' && ID_RE.test(l.pid)) keys.add('products|' + l.pid); }); }); // sale prices for the lines below
  const old = {};
  { const { results } = await env.DB.prepare("SELECT d.col, d.id, d.data, d.deleted, d.at FROM json_each(?) k JOIN docs d ON d.col = substr(k.value, 1, instr(k.value, '|') - 1) AND d.id = substr(k.value, instr(k.value, '|') + 1)").bind(JSON.stringify([...keys])).all();
    results.forEach(r => old[r.col + '|' + r.id] = { d: r.data ? JSON.parse(r.data) : null, deleted: !!r.deleted, at: r.at || 0 }); }
  const O = k => (old[k] && !old[k].deleted ? old[k].d : null);
  // A user without "see prices" is not sent sale prices (products, dispatch lines, sales orders) and may not set or change a
  // product's sale price or MRP (owner rule, R170 / R222): whatever the device sends, a saved product keeps the stored ones and a
  // new product gets none. A line keeps the rate it had (same item and size, in order); a new line takes the product's sale price.
  if (!money) for (const o of ops) {
    if (o.del) continue; const d = o.data, w = O(o.col + '|' + o.id);
    if (o.col === 'products') ['sale', 'mrp'].forEach(k => { if (w && w[k] != null) d[k] = w[k]; else if (w) delete d[k]; else d[k] = {}; });
    if (((o.col === 'txns' && (d.type === 'out' || d.type === 'sret')) || o.col === 'so') && Array.isArray(d.lines)) { // sret: this user's device has no sale rates, so its return was saved at rate 0 (sales value not reduced, profit too high)
      const q = {}; if (w && (o.col === 'so' || w.type === d.type)) (w.lines || []).forEach(l => { if (l) (q[l.pid + '|' + l.size] = q[l.pid + '|' + l.size] || []).push(l.rate); });
      d.lines.forEach(l => { const a = q[l.pid + '|' + l.size], had = a && a.length ? a.shift() : undefined;
        // R170: the rate is never taken from what this device sent (any positive number was accepted): the rate the line had, or the product's sale price
        { const p = O('products|' + l.pid), sp = p && p.sale; l.rate = had != null ? had : +(sp && typeof sp === 'object' ? sp[l.size] : sp) || 0; } });
    }
    // Transfer value (cost by default): a user without "see prices" never sets it. A line keeps the value it had (same item and size, in order); a new line gets none.
    if (o.col === 'txns' && d.type === 'tr' && Array.isArray(d.lines)) { const q = {}; if (w && w.type === 'tr') (w.lines || []).forEach(l => { if (l) (q[l.pid + '|' + l.size] = q[l.pid + '|' + l.size] || []).push(l.rate); });
      d.lines.forEach(l => { if (!l || typeof l !== 'object') return; const a = q[l.pid + '|' + l.size], had = a && a.length ? a.shift() : undefined; if (had != null) l.rate = had; else delete l.rate; }); }
  }
  // Someone else saved this record after this device read it: refuse, so their change is not lost.
  for (const o of ops) {
    const bare = d => { if (!d) return ''; const { by, op, editedBy, ...x } = d; return JSON.stringify(x); };
    if (o.base == null) continue;
    const r = old[o.col + '|' + o.id], at = r && !r.deleted ? r.at : 0;
    if (+o.base !== at && !(r && !o.del && (bare(r.d) === bare(o.data) || (u.level !== 'admin' && r.d && !r.deleted && (r.d.editedBy || r.d.by) === u.id && sameRec(r.d, o.data))))) return json({ error: { code: 'aborted', message: 'Someone else changed this record just now. Close it, open it again and redo your change.', key: o.col + '|' + o.id } }, 409); // (the user's own last save sent again, which the server had set to "pending", is not a clash)
  }
  // b1.3: a save whose answer was lost is sent again by the app. For add-only staff the second try was refused ("no edit right",
  // "can only be added") although the record was saved. The user's own record, sent again unchanged, is now simply kept as saved.
  // F11-010: a staff save that asks for approval on a pending record (a live status sent, and the base is the current one or absent) is not the same record: it reaches the approval check.
  // A save sent again after a lost answer carries the base from before the first save (stale), so it is still kept as saved.
  if (!bulk && u.level === 'staff') for (const o of ops) { const w = O(o.col + '|' + o.id), cur = old[o.col + '|' + o.id]; const apprTry = !!w && w.status === 'pending' && liveT(o.data) && (o.base == null || !cur || +o.base === +cur.at); if (!o.del && w && !apprTry && (w.by == null || w.by === u.id || w.editedBy === u.id) && sameRec(w, o.data)) { o.data = w; o.same = true; } }
  // b1.4: one challan, one GST invoice number. A second number for the same challan (two people pressing at once) replaced the first,
  // so an invoice already printed carried a number that belonged to nothing.
  if (!bulk) for (const o of ops) { const w = o.col === 'inv' && !o.del && !o.same ? O('inv|' + o.id) : null; if (w && w.no && String(w.no) !== String(o.data.no)) return fail(400, 'invalid_argument', 'This challan already has invoice number ' + w.no + '. Open the invoice again.'); }
  if (!bulk) for (const o of ops) { const w = o.col === 'txns' && !o.del && !o.same ? O('inv|' + o.id) : null; const tw = w ? O('txns|' + o.id) : null; if (w && w.no && tw && (String(tw.date || '') !== String(o.data.date || '') || String(tw.no || '') !== String(o.data.no || '')) /* only a save that changes them (a challan changed before this check worked can still be edited) */ && (String(w.date || '') !== String(o.data.date || '') || String(w.txn || '') !== String(o.data.no || '').slice(0, 40))) return fail(400, 'invalid_argument', 'This invoice is already issued: its date and number cannot be changed.'); }
  // R169: a challan that has an issued GST invoice cannot be deleted, cancelled, or changed in party, GST party details or lines
  // (the invoice shows them). Corrections need a credit note / cancellation workflow (owner decision, not built here).
  if (!bulk) for (const o of ops) {
    if (o.col !== 'txns' || o.same) continue;
    const inv = O('inv|' + o.id), was = O('txns|' + o.id);
    if (!inv || !inv.no || !was) continue;
    const key = x => JSON.stringify([String(x.party || ''), String(x.bgst || ''), String(x.bstate || ''), (x.lines || []).map(l => [String(l.pid), String(l.size), +l.qty || 0, +l.rate || 0])]);
    const changed = o.del || (o.data && ((o.data.status || 'ok') !== (was.status || 'ok') || key(o.data) !== key(was)));
    if (changed) return fail(400, 'invalid_argument', 'This challan has GST invoice ' + inv.no + ': it cannot be deleted, cancelled or changed here.');
  }
  // EON-F12-003: an invoice number is given only by POST /api/invoice, also for an Admin (a typed number could repeat another challan's).
  // A restore (bulk) writes the saved invoice records as they were; deleting a record is still allowed (as before).
  if (!bulk && ops.some(o => o.col === 'inv' && !o.del)) return fail(403, 'permission_denied', 'Not allowed: invoice numbers are given by the server');
  // F12-007: the activity log is add-only for every user, Admin included (T108). Restore (bulk) may write it back as before.
  // A client may not send an access line: those are written by the server (kind 'access', in the save that changes company access).
  if (!bulk && ops.some(o => o.col === 'log' && !o.same && (o.del || O('log|' + o.id) || (o.data && o.data.kind === 'access')))) return fail(403, 'permission_denied', 'The activity log can only be added to');
  // EON-F12-001: no active Super Admin in the database yet: the signed-in active Admin may make themselves Super Admin (this one step only).
  // Checked on a fresh read (not the cached one), so the rule cannot be used once a Super exists.
  const selfSuper = u.level === 'admin' && !u.super && ops.length === 1 && ops[0].col === 'ops' && String(ops[0].id) === u.op && !ops[0].del && ops[0].data && ops[0].data.role === 'super' && !(await hasSuper(env, true));
  const no = selfSuper ? null : rightsClash(u, ops, old, ops); if (no) return fail(403, 'permission_denied', no);
  // EON-F14-002: a daily report / morning check saved as a "new day" sends no base. If the day already has a report, that save
  // would replace it unseen: refuse, unless the very same content is sent again (a repeated save after a lost answer).
  for (const o of ops) { if (o.base != null || o.col !== 'edp' || o.del || !o.data) continue; const r0 = old['edp|' + o.id]; const bare = d => { if (!d) return ''; const { by, op, editedBy, ...x } = d; return JSON.stringify(x); };
    if (r0 && !r0.deleted && bare(r0.d) !== bare(o.data)) return json({ error: { code: 'aborted', message: 'Someone else changed this record just now. Close it, open it again and redo your change.', key: 'edp|' + o.id } }, 409); }
  if (u.level === 'admin' && u.super && ops.some(o => o.col === 'ops' && (O('ops|' + o.id) || {}).role === 'super')) { // keep at least one active Super Admin
    const ids = new Set(ops.filter(o => o.col === 'ops').map(o => o.id));
    const { results } = await env.DB.prepare("SELECT id FROM docs WHERE col='ops' AND deleted=0 AND json_extract(data,'$.role')='super' AND COALESCE(json_extract(data,'$.active'),1) != 0").all();
    const left = results.filter(r => !ids.has(r.id)).length + ops.filter(o => o.col === 'ops' && !o.del && o.data.role === 'super' && !pausedAt(o.data)).length;
    if (!left) return fail(403, 'permission_denied', 'Keep at least one active Super Admin');
  }
  // Admin company access: an admin cannot shut the door behind them by mistake.
  // 1. Nobody pauses or removes their own account. 2. At least one active Admin (or Super Admin) always stays.
  if (ops.some(o => o.col === 'ops')) { // EON-F12-002: a restore (bulk) keeps these checks too
    const actAdm = o => !!o && ['admin', 'super'].includes(o.role) && !pausedAt(o) && !o.removed;
    const mine = ops.find(o => o.col === 'ops' && o.id === u.op);
    if (mine && O('ops|' + u.op) && (mine.del || pausedAt(mine.data) || mine.data.removed)) return fail(403, 'permission_denied', 'You cannot pause or remove your own account. Ask another admin.');
    if (ops.some(o => o.col === 'ops' && actAdm(O('ops|' + o.id)) && (o.del || !actAdm(o.data)))) {
      const ids = new Set(ops.filter(o => o.col === 'ops').map(o => o.id));
      const { results } = await env.DB.prepare("SELECT id FROM docs WHERE col='ops' AND deleted=0 AND json_extract(data,'$.role') IN ('admin','super') AND COALESCE(json_extract(data,'$.active'),1) != 0 AND json_extract(data,'$.removed') IS NULL").all();
      const left = results.filter(r => !ids.has(r.id)).length + ops.filter(o => o.col === 'ops' && !o.del && actAdm(o.data)).length;
      if (!left) return fail(403, 'permission_denied', 'Keep at least one active Admin. Make someone else Admin first.');
    }
  }
  const approval = !!(O('settings|main') || {}).approval, lockDate = String((O('settings|main') || {}).lockDate || '');
  if (lockDate && u.level !== 'admin') for (const o of ops) {
    if (o.col === 'att' && EDP_ATT.test(o.id)) { const rd = edpOfAtt(o.id).slice(3); // EON-F14-001: a photo of a locked daily report is locked with it (the report's date is in its id)
      if (rd && rd <= lockDate) return fail(403, 'permission_denied', 'Entries up to ' + lockDate + ' are locked by the admin'); continue; }
    if (o.col === 'txnprice') { // buy prices of a locked challan are locked too
      const t = O('txns|' + o.id), wp = O('txnprice|' + o.id);
      if (t && t.date && t.date <= lockDate && (o.del || JSON.stringify([(wp || {}).rates || {}, +(wp || {}).extra || 0]) !== JSON.stringify([o.data.rates || {}, +o.data.extra || 0]))) return fail(403, 'permission_denied', 'Entries up to ' + lockDate + ' are locked by the admin');
      continue; }
    if (o.col === 'repack') { const w = O('repack|' + o.id); // a challan in a locked period can still take pieces back (the receipt has its own date, checked in repackBad); it cannot be made, cancelled or deleted
      if (!o.same && (!w || o.del || o.data.status === 'cancelled') && [w && w.date, !o.del && o.data.date].some(x => x && String(x) <= lockDate)) return fail(403, 'permission_denied', 'Entries up to ' + lockDate + ' are locked by the admin'); continue; }
    if (['pay', 'po', 'so', 'storemv', 'returns', 'inv', 'edp'].includes(o.col)) { const w = O(o.col + '|' + o.id), nd = o.del ? null : o.data; // other accounting records: locked by their date too
      if (!o.same && [w && w.date, nd && nd.date].some(x => x && String(x) <= lockDate)) return fail(403, 'permission_denied', 'Entries up to ' + lockDate + ' are locked by the admin'); continue; }
    if (o.col !== 'txns') continue; const was = O('txns|' + o.id), d = o.del ? null : o.data;
    const head = x => JSON.stringify([String(x.no || ''), String(x.party || ''), String(x.ref || ''), String(x.note || ''), (x.lines || []).map(l => +l.rate || 0)]); // number, party, bill no., note and sale rates are locked too
    const touches = o.del || !was || !sameLines(was, d) || was.date !== d.date || (was.status || 'ok') !== (d.status || 'ok') || head(was) !== head(d);
    if (touches && [was && was.date, d && d.date].some(x => x && x <= lockDate)) return fail(403, 'permission_denied', 'Entries up to ' + lockDate + ' are locked by the admin');
  }
  // T112: an entry approved after its size was removed from the product would post stock to a size that is not in the catalog.
  if (!bulk) {
    const appr = ops.filter(o => o.col === 'txns' && !o.del && !o.same && o.data && Array.isArray(o.data.lines) && (O('txns|' + o.id) || {}).status === 'pending' && o.data.status === 'ok');
    if (appr.length) {
      const pids = [...new Set(appr.flatMap(o => o.data.lines).flatMap(l => [l && l.pid, l && l.tpid]).filter(x => x != null && x !== '').map(String))];
      const { results: pr } = pids.length ? await env.DB.prepare("SELECT id, data FROM docs WHERE col='products' AND deleted=0 AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(pids)).all() : { results: [] };
      const PR = {}; (pr || []).forEach(r => { PR[r.id] = JSON.parse(r.data); });
      for (const o of appr) for (const l of o.data.lines) {
        if (!l) continue;
        for (const [pid, size] of [[l.pid, l.size], [l.tpid, l.tsize]]) {
          if (pid == null || pid === '') continue;
          const p = PR[String(pid)]; if (!p) return fail(400, 'invalid_argument', 'A product on this entry no longer exists. Reject the entry.');
          if (size != null && !(p.sizes || []).map(String).includes(String(size))) return fail(400, 'invalid_argument', 'Size ' + size + ' is no longer on ' + (p.code || pid) + '. Reject the entry or add the size back.');
        }
      }
    }
  }
  // A repacking challan is deleted only after it is cancelled (its parcels are free again then); the delete itself is for admins (rightsClash).
  if (!bulk) for (const o of ops) { if (o.col !== 'repack' || !o.del) continue; const w = O('repack|' + o.id); if (w && w.status !== 'cancelled') return fail(400, 'invalid_argument', 'Cancel this repacking challan first. A challan with pieces received back cannot be deleted.'); }
  // F06-003: a purchase / sales order with live challans against it cannot be deleted (the app checks this too; a second device or an API call must not remove it)
  if (!bulk) for (const o of ops) { if ((o.col !== 'po' && o.col !== 'so') || !o.del) continue; const { results: lk } = await env.DB.prepare(`SELECT data FROM docs WHERE col='txns' AND deleted=0 AND json_extract(data,'$.${o.col}') = ?`).bind(String(o.id)).all(); let n = 0; for (const r of lk || []) { let t = null; try { t = JSON.parse(r.data); } catch (e) {} if (t && t.status !== 'cancelled') n++; } if (n) return fail(400, 'invalid_argument', `This order has ${n} challan(s) against it. Close or cancel the order instead of deleting it.`); }
  const needCost = new Set(); // products whose buy price a staff entry without prices needs
  for (const o of ops) {
    if (o.del || o.same) continue;
    const col = o.col, d = o.data, was = O(col + '|' + o.id);
    if (col === 'settings' && o.id === 'brand' && typeof d.logo === 'string' && d.logo.startsWith('/api/logo')) d.logo = (was && was.logo) || ''; // P15: the app holds a link, not the picture
    // Who made it comes from the sign-in, not from the device. The time of an activity-log line is the server's time (not the device's).
    if (col === 'log' && !bulk) { if (typeof d.act !== 'string' || d.act.length > 300 || (d.qty != null && typeof d.qty !== 'number')) return fail(400, 'invalid_argument', 'Bad activity-log entry'); d.at = now; }
    if (['txns', 'po', 'so', 'pay', 'log', 'storemv', 'inv', 'returns', 'repack', 'edp'].includes(col) && !(bulk && d.by)) {
      if (was) { d.by = was.by || d.by || u.id; d.op = was.op ?? d.op ?? null; if (col !== 'log') d.editedBy = u.id; }
      else { d.by = u.id; d.op = u.op === 'dev' ? null : u.op; }
    }
    if (col === 'txns') {
      const ch = !was || !sameLines(was, d) || was.date !== d.date;
      if (ch || was.status !== d.status) { const bad = ch ? txnBad(d, bulk) : (d.status != null && !TXN_ST.has(d.status) ? 'Unknown status' : null); if (bad) return fail(400, 'invalid_argument', bad); }
      if (ch && u.level !== 'admin' && d.date > new Date(now + 19800000).toISOString().slice(0, 10)) return fail(400, 'invalid_argument', 'The date is in the future'); // India's date (IST): no later days for staff
      // b1.10: the back-date limit (Settings) was checked only in the app. Same rule here, by India's date, with one day of slack.
      { const bd = Math.floor(+(O('settings|main') || {}).backDays) || 0;
        if (bd > 0 && !bulk && u.level !== 'admin' && (!was || was.date !== d.date) && typeof d.date === 'string' && d.date < new Date(now + 19800000 - (bd + 1) * 86400000).toISOString().slice(0, 10)) return fail(400, 'invalid_argument', 'You can enter dates up to ' + bd + ' day(s) back only. Ask an admin for older entries.'); }
      if (!bulk && was) { // b1.7: these were checked only when the lines or the date changed
        if (!String(d.no || '').trim() && String(was.no || '').trim()) return fail(400, 'invalid_argument', 'Enter a challan number');
        if (!ch && Array.isArray(d.lines) && d.lines.some((l, i) => l && l.ser != null && JSON.stringify(l.ser) !== JSON.stringify(((was.lines || [])[i] || {}).ser) && (!Array.isArray(l.ser) || l.ser.some(n => !Number.isInteger(n) || n < 1)))) return fail(400, 'invalid_argument', 'Bad piece IDs');
      }
      if (!bulk && (!was || ch || (was.party || '') !== (d.party || '')) && ['in', 'out', 'sret', 'pret'].includes(d.type) && !String(d.party || '').trim()) return fail(400, 'invalid_argument', 'Choose the vendor / customer from the list.');
      if (ch && !bulk) { // facilities only from the admin's list (no typed names, no empty facility)
        const F0 = (O('settings|main') || {}).facs;
        if (Array.isArray(F0) && F0.length) {
          const K0 = new Set([...F0, DMG, ...((was && was.lines) || []).flatMap(l => [l.loc, l.to])]);
          let B0 = d.lines.flatMap(l => [l.loc, l.to]).find(f => f != null && f !== '' && !K0.has(f));
          if (B0 == null && d.lines.some(l => !l.loc)) B0 = '';
          if (B0 != null) return fail(400, 'invalid_argument', B0 ? 'Facility ' + B0 + ' is not in your list. Choose one from the list.' : 'Choose the storage facility.');
        }
      }
      // EON-F02-002: a change of the buy rates or the other charges (txnprice) is a change too
      const pNew = (ops.find(x => x.col === 'txnprice' && String(x.id) === String(o.id) && !x.del) || {}).data, pOld = O('txnprice|' + o.id);
      const pk = (p, n) => JSON.stringify(Array.from({ length: n }, (_, i) => +((p && p.rates) || [])[i] || 0)) + '|' + (+((p && p.extra) || 0));
      const priceChg = !!pNew && pk(pNew, (d.lines || []).length) !== pk(pOld, (d.lines || []).length);
      if (approval && u.level !== 'admin' && d.status !== 'cancelled' && (!was || ch || !liveT(was) || apprKey(was) !== apprKey(d) || priceChg)) d.status = 'pending'; // a changed entry needs approval again (c1.3: also a changed number, party, bill no. or sale rate)
      if (!money && (d.type === 'in' || d.type === 'pret') && ch) d.lines.forEach(l => needCost.add(String(l.pid)));
    }
    // R272: a customer GSTIN starts with the state code: it must fit the customer state (checked when either is changed, so old dispatches still save)
    if (col === 'txns' && !bulk && d.type === 'out' && d.bgst && d.bstate && (!was || String(was.bgst || '') !== String(d.bgst) || String(was.bstate || '') !== String(d.bstate))) {
      const st = Object.keys(GST_ST).find(k => k.toLowerCase() === String(d.bstate).trim().toLowerCase());
      if (st && /^\d{2}/.test(String(d.bgst)) && GST_ST[st] !== String(d.bgst).slice(0, 2)) return fail(400, 'invalid_argument', 'This GSTIN is for state code ' + String(d.bgst).slice(0, 2) + ', but the customer state is ' + st + ' (' + GST_ST[st] + '). Check the state or the GSTIN.');
    }
    // T116: an order cannot go below what is already received (PO) or dispatched (SO) against it
    if ((col === 'po' || col === 'so') && !bulk && was && Array.isArray(d.lines) && JSON.stringify(was.lines) !== JSON.stringify(d.lines)) {
      const { results: lk } = await env.DB.prepare(`SELECT data FROM docs WHERE col='txns' AND deleted=0 AND json_extract(data,'$.${col}') = ?`).bind(o.id).all();
      const done = {}, now2 = {};
      for (const r of lk || []) { let t = null; try { t = JSON.parse(r.data); } catch (e) {} if (!t || !liveT(t) || t.type !== (col === 'po' ? 'in' : 'out')) continue; (t.lines || []).forEach(l => { if (l) { const k = l.pid + '|' + l.size; done[k] = (done[k] || 0) + (+l.qty || 0); } }); }
      d.lines.forEach(l => { if (l) { const k = l.pid + '|' + l.size; now2[k] = (now2[k] || 0) + (+l.qty || 0); } });
      const wasQ = {}; (was.lines || []).forEach(l => { if (l) { const k = l.pid + '|' + l.size; wasQ[k] = (wasQ[k] || 0) + (+l.qty || 0); } });
      // only a line this save lowers is refused (an order that was already below stays editable)
      const low = Object.keys(done).find(k => done[k] > 0 && (now2[k] || 0) < done[k] && (now2[k] || 0) < (wasQ[k] || 0));
      if (low) return fail(400, 'invalid_argument', 'order_below_done: ' + done[low] + ' piece(s) of an item are already ' + (col === 'po' ? 'received' : 'dispatched') + ' on this order. The ordered quantity cannot be less than that.');
    }
    if (col === 'products') { const bad = prodBad(d, was); if (bad) return fail(400, 'invalid_argument', bad); }
    if (col === 'products' && !bulk && was) { const gone = (was.sizes || []).map(String).filter(x => !(d.sizes || []).map(String).includes(x)); if (gone.length) { const bad = await sizeInUse(env, o.id, gone); if (bad) return fail(400, 'invalid_argument', bad); } } // EON-F01-001
    if ((col === 'po' || col === 'so') && (!was || JSON.stringify(was.lines) !== JSON.stringify(d.lines))) { const bad = linesBad(d.lines, false); if (bad) return fail(400, 'invalid_argument', bad); }
    if ((col === 'po' || col === 'so') && (!was || was.no !== d.no || was.date !== d.date)) { const bad = orderBad(d); if (bad) return fail(400, 'invalid_argument', bad); }
    if (col === 'pay' && !bulk) { const bad = payBad(d, was); if (bad) return fail(400, 'invalid_argument', bad); }
    if (col === 'storemv' && !bulk) { let bad = storeMvBad(d);
      // F01-005: the item and the date are checked on an edit too, when either one changes (an unchanged value is not re-checked)
      const itemNew = !was || was.item !== d.item, dateNew = !was || was.date !== d.date;
      if (!bad && itemNew) bad = !(O('store|' + d.item) || ops.some(x => x.col === 'store' && !x.del && x.id === d.item)) ? 'Choose the store item' : null; // b1.9
      if (!bad && dateNew && !dateOk(d.date)) bad = 'Enter the date';
      // R187: no new movement on a store item that was removed (active false)
      if (!bad && itemNew) { const si = (ops.find(x => x.col === 'store' && !x.del && x.id === d.item) || {}).data || O('store|' + d.item) || {}; if (si.active === false) bad = 'This store item was removed. Choose another item.'; }
      if (bad) return fail(400, 'invalid_argument', bad); }
    if (col === 'store' && !bulk) { const bad = storeBad(d, was); if (bad) return fail(400, 'invalid_argument', bad); }
    if (col === 'store' && !bulk && d.active !== false && (!was || normItem(was.name) !== normItem(d.name))) { // batch 2 bug 81: checked on the server too, not only in the browser
      const { results: sr } = await env.DB.prepare("SELECT id, data FROM docs WHERE col = 'store' AND deleted = 0").all();
      const taken = (sr || []).some(r => { if (String(r.id) === String(o.id)) return false; const x = JSON.parse(r.data) || {}; return x.active !== false && normItem(x.name) === normItem(d.name); });
      if (taken) return fail(400, 'invalid_argument', 'A store item named ' + d.name + ' already exists');
    }
    if (!bulk && (col === 'po' || col === 'so')) { const bad = orderFieldsBad(d, was, (O('settings|main') || {}).facs); if (bad) return fail(400, 'invalid_argument', bad); }
    if (col === 'returns') { // F04-006: the same date and claim rules as the app (future date, back-date limit for staff, paid needs an amount); a restore (bulk) keeps old rows
      const S1 = O('settings|main') || {}, bd1 = Math.floor(+S1.backDays) || 0, today1 = new Date(now + 19800000).toISOString().slice(0, 10);
      const bad = returnBad(d, was, bulk ? {} : { today: today1, money, backDays: bd1, minDate: bd1 > 0 && u.level !== 'admin' ? new Date(now + 19800000 - (bd1 + 1) * 86400000).toISOString().slice(0, 10) : '' });
      if (bad) return fail(400, 'invalid_argument', bad); }
    // F04-002: a parcel that is already in stock keeps its type; Wrong RTO / RTO needs its stock entry cancelled first
    if (col === 'returns' && !bulk && was && was.type !== d.type && (d.type === 'wrong' || d.type === 'rto') && was.txn) { const tx = O('txns|' + was.txn);
      if (tx && tx.type === 'sret' && (liveT(tx) || tx.status === 'pending')) return fail(400, 'invalid_argument', 'This parcel is already in stock. Cancel its stock entry before you change the return type to ' + (d.type === 'wrong' ? 'Wrong RTO' : 'RTO') + '.'); }
    if (col === 'repack' && !bulk) { const S0 = O('settings|main') || {}; const bad = repackBad(d, was, { today: new Date(now + 19800000).toISOString().slice(0, 10), facs: S0.facs, lockDate: String(S0.lockDate || ''), admin: u.level === 'admin', ret: id => O('returns|' + id), uid: u.id, now }); if (bad) return fail(400, 'invalid_argument', bad); }
    if (col === 'edp' && !bulk) { const bad = edpBad(d, o.id) || (u.level !== 'admin' && (!was || was.date !== d.date) && d.date > new Date(now + 19800000).toISOString().slice(0, 10) ? 'The date is in the future' : null); if (bad) return fail(400, 'invalid_argument', bad); }
    if (col === 'att' && EDP_ATT.test(o.id) && !bulk) { // a photo of an EDP report: a small picture, and its report is saved (or is in this save) and lists it
      const rid = edpOfAtt(o.id), slot = +o.id.slice(-1), rep = (ops.find(x => x.col === 'edp' && x.id === rid && !x.del) || {}).data || O('edp|' + rid);
      if (typeof d.img !== 'string' || d.img.length > 700000 || !EDP_IMG.test(d.img) || Object.keys(d).some(k => k !== 'img' && k !== 'at')) return fail(400, 'invalid_argument', 'The photo was not accepted. Use a smaller photo.');
      if (!rep || !Array.isArray(rep.photos) || !rep.photos.includes(slot)) return fail(400, 'invalid_argument', 'Save the report together with its photo');
    }
    // R174: a bill / challan photo is a JPEG, PNG or WebP picture of the same size limit the app uses (700 KB), and nothing else is stored in it
    if (col === 'att' && !EDP_ATT.test(o.id) && !bulk && (d.img == null || typeof d.img !== 'string' || d.img.length > 700000 || !EDP_IMG.test(d.img) || Object.keys(d).some(k => k !== 'img' && k !== 'at'))) return fail(400, 'invalid_argument', 'The photo was not accepted. Use a smaller photo.');
    if (!bulk && ['txnprice', 'costs', 'txns', 'po', 'so'].includes(col)) { const bad = priceBad(col, d, was); if (bad) return fail(400, 'invalid_argument', bad); } // b1.8
    // c1.6 / c1.0: these amounts are not sent to a user without "see prices", so that user's save must not wipe them.
    if (!money && was) {
      if (col === 'store' && was.rate != null) d.rate = was.rate;
      if (col === 'returns' && was.amt != null) d.amt = was.amt;
      if (col === 'tags' && Array.isArray(d.lines) && (was.lines || []).some(l => l && Array.isArray(l.r))) {
        const R = {}; (was.lines || []).forEach(l => l && Array.isArray(l.ser) && Array.isArray(l.r) && l.ser.forEach((n, j) => { R[n] = l.r[j]; }));
        d.lines.forEach(l => { if (l && Array.isArray(l.ser)) l.r = l.ser.map((n, j) => R[n] ?? (Array.isArray(l.r) ? +l.r[j] || 0 : 0)); });
      }
    }
    if (col === 'po' && !money) (d.lines || []).forEach(l => needCost.add(String(l.pid)));
    if (col === 'roles' && !bulk) { // Yamuna Ji ticks: a save without them (an older app) keeps the saved ones; null = back to "not set"
      if (d.yj === undefined && was && was.yj) d.yj = was.yj;
      else if (d.yj == null) delete d.yj;
      else if (typeof d.yj !== 'object' || Array.isArray(d.yj)) return fail(400, 'invalid_argument', 'Yamuna Ji rights must be a list of screens');
      else d.yj = YJR.clean(d.yj);
      // F12-009: a role's name must be free (case ignored) and not be Admin or Super Admin, as the Roles screen checks. Built-in roles are not checked.
      const RNAME_BUILT = { super: 1, admin: 1, staff: 1, viewer: 1 };
      if (!RNAME_BUILT[o.id] && typeof d.name === 'string' && d.name.trim() && (!was || String(was.name || '').trim().toLowerCase() !== d.name.trim().toLowerCase())) {
        const key = d.name.trim().toLowerCase();
        const { results: rs } = await env.DB.prepare("SELECT data FROM docs WHERE col='roles' AND deleted=0 AND id != ?").bind(o.id).all();
        const taken = ['admin', 'super admin'].includes(key) || (rs || []).some(r => String((JSON.parse(r.data) || {}).name || '').trim().toLowerCase() === key) || ops.some(x => x !== o && x.col === 'roles' && !x.del && x.data && String(x.data.name || '').trim().toLowerCase() === key);
        if (taken) return fail(400, 'invalid_argument', 'A role with this name already exists.');
      }
    }
    if (col === 'ops' && !bulk) { // company access: a known list in one fixed shape; a save that carries no list keeps the saved one
      if (d.cos != null) { const bad = cosBad(d.cos); if (bad) return fail(400, 'invalid_argument', bad); d.cos = cosNorm(d.cos); }
      else { delete d.cos; if (was && Array.isArray(was.cos)) d.cos = cosNorm(was.cos); }
      if (typeof d.name !== 'string' || !d.name.trim() || d.name.length > 60 || /[<>]/.test(d.name)) { if (!was || was.name !== d.name) return fail(400, 'invalid_argument', 'Enter the user\'s name (up to 60 characters, without < or >)'); }
      // Two users with one name could not be told apart at sign-in (name + PIN): a new name, or a changed one, must be free.
      // (Names are compared as sign-in does: case and outer spaces ignored. A removed user's name is free again.)
      if (!d.removed && (!was || was.removed || String(was.name).trim().toLowerCase() !== d.name.trim().toLowerCase())) {
        const key = d.name.trim().toLowerCase();
        const twin = await env.DB.prepare("SELECT id FROM docs WHERE col='ops' AND deleted=0 AND id != ? AND lower(trim(json_extract(data,'$.name'))) = ? AND json_extract(data,'$.removed') IS NULL LIMIT 1").bind(o.id, key).first();
        if (twin || ops.some(x => x !== o && x.col === 'ops' && !x.del && x.data && !x.data.removed && String(x.data.name || '').trim().toLowerCase() === key)) return fail(400, 'invalid_argument', 'A user with this name already exists');
      }
    }
    if (col === 'ops') {
      // A new PIN may come as digits (checked and hashed here) or, from older apps, already hashed.
      // Admin / Super Admin: 6 to 8 digits, so it must come as digits. PINs already set keep working.
      const adm = ['admin', 'super'].includes(d.role || (was && was.role));
      delete d.oldPin; // T6: a flag the server works out, never stored
      if (d.pin && String(d.pin).startsWith('p2$')) { // T6: a p2$ hash cannot be upgraded without the PIN (it was wrapped again, and the PIN stopped working)
        if (!was || was.pin !== d.pin) return fail(400, 'invalid_argument', 'Set the PIN again as digits');
        delete d.pin; }
      if (d.pin && /^\d{1,12}$/.test(String(d.pin))) {
        const p = String(d.pin);
        if (!/^\d{4,8}$/.test(p)) return fail(400, 'invalid_argument', 'PIN must be 4 to 8 digits');
        if (adm && p.length < 6) return fail(400, 'invalid_argument', 'Admin PIN must be 6 to 8 digits');
        if (!d.salt) d.salt = 's' + hex(crypto.getRandomValues(new Uint8Array(8)));
        d.pin = await sha(d.salt + ':' + p);
      } else if (d.pin && !/^p[23]\$/.test(String(d.pin))) return fail(400, 'invalid_argument', adm ? 'Admin PIN must be 6 to 8 digits. Reload the app and set the PIN again.' : 'PIN must be 4 to 8 digits');
      if (d.pin) { if (!String(d.pin).startsWith('p3$')) { d.pin = await pbk(String(d.pin), String(d.salt || '')); }
        if (!was || was.pin !== d.pin) d.ptag = randTag(); else if (was.ptag) d.ptag = was.ptag; } // a new PIN ends the old sessions; the same PIN keeps them
      else { const w = was || {}; if (w.pin) { d.pin = w.pin; d.salt = w.salt; if (w.ptag) d.ptag = w.ptag;
        if (RAW_PIN.test(String(w.pin)) && w.salt) { d.pin = await pbk(String(w.pin), String(w.salt)); d.ptag = w.ptag || randTag(); } } } // T6: p3$ is made from the plain hash, so no PIN is needed
      if (was && was.lastIn && !d.lastIn) d.lastIn = was.lastIn;
      // Kept by the server: the signed-out list, and the sign-out-everywhere number only goes up (a lower one would wake old cookies).
      if (was && was.outs) d.outs = was.outs; else delete d.outs;
      if (was && was.tkDnd !== undefined) d.tkDnd = was.tkDnd; else delete d.tkDnd; // Tasks Do not disturb: set only by POST /api/tasks/dnd
      if (was && +was.sv > (+d.sv || 0)) d.sv = +was.sv;
      // F11-007: pausing a user ends their sessions for good (a new session tag), not only while the pause lasts: sessions made before stay dead after the user is made active again.
      if (was && pausedAt(d) && !pausedAt(was)) d.ptag = randTag();
    }
  }
  // Audit trail of access: every change of a user's companies (or of Admin on / off) is written to the Activity log by the
  // server, in the same save: who changed it, for whom, the list before and the list after, and when.
  const accLog = [];
  if (!bulk) for (const o of ops) {
    if (o.col !== 'ops' || o.del || o.same) continue;
    const was = O('ops|' + o.id), d = o.data;
    const eff = async x => { if (levelOf(x) === 'admin') return ['admin']; if (Array.isArray(x.cos)) return cosNorm(x.cos); const co = cosOf(x, rightsOf(x, await roleRow(env, x.role || 'staff')).R, 'staff'); return COS.filter(c => co.has(c)); };
    const after = await eff(d), before = was ? await eff(was) : null;
    if (before && before.join('|') === after.join('|')) continue;
    const txt = l => l[0] === 'admin' ? 'Admin (every company)' : l.map(c => CO_NAME[c]).join(', ');
    accLog.push({ id: 'lacc' + hex(crypto.getRandomValues(new Uint8Array(8))), data: { act: ('Company access of ' + String(d.name || o.id).slice(0, 60) + ': ' + (before ? txt(before) + ' → ' : 'set to ') + txt(after)).slice(0, 300), qty: 0, by: u.id, op: u.op === 'dev' ? null : u.op, at: now, kind: 'access', whom: o.id, before: before || [], after } });
  }
  if (!bulk && body.picks != null && u.level !== 'admin') return fail(403, 'permission_denied', 'Only an admin can choose a group owner');
  const owner = bulk ? { st: [] } : await chatOwnerSave(env, u, ops, O, body.picks); // owner decision: a user who owns a group is paused or removed only with a new owner chosen
  if (owner.err) return owner.err;
  if (!bulk) {
    const [dup, nd, aw, rpc] = await Promise.all([codeClash(env, ops), noClash(env, ops, old), awbClash(env, ops), repackClash(env, ops, old)]);
    if (rpc) return fail(400, 'invalid_argument', rpc);
    if (dup) return fail(400, 'invalid_argument', 'duplicate_code: item code “' + dup + '” is already used by another product');
    if (nd) return fail(400, 'invalid_argument', 'duplicate_no: number ' + nd + ' is already used. Change the number and save again.');
    if (aw) return fail(400, 'invalid_argument', 'duplicate_awb: AWB / tracking number ' + aw + ' is already used by another return.');
  }
  // Staff without prices: keep each rate with its own item (rates are stored by line), new lines take the buy price.
  if (needCost.size) {
    const { results } = await env.DB.prepare("SELECT id, data FROM docs WHERE col='costs' AND deleted=0 AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify([...needCost])).all();
    const C = {}; results.forEach(r => C[r.id] = JSON.parse(r.data));
    const buy = (pid, s) => { const c = C[pid]; if (!c) return 0; if (c.buy && typeof c.buy === 'object') return +c.buy[s] || 0; if (c.size && c.size[s] != null) return +c.size[s] || 0; return +c.buy || 0; };
    for (const o of ops) {
      if (o.del) continue; const d = o.data, was = O(o.col + '|' + o.id);
      if (o.col === 'txns' && (d.type === 'in' || d.type === 'pret') && !ops.some(x => x.col === 'txnprice' && x.id === o.id) && (!was || !sameLines(was, d) || was.date !== d.date)) {
        const tp = O('txnprice|' + o.id) || {}, q = {};
        if (was) (was.lines || []).forEach((l, i) => (q[l.pid + '|' + l.size] = q[l.pid + '|' + l.size] || []).push(+(tp.rates || [])[i] || 0));
        const rates = d.lines.map(l => { const a = q[l.pid + '|' + l.size]; return a && a.length ? a.shift() : buy(l.pid, l.size); });
        ops.push({ col: 'txnprice', id: o.id, data: { rates, extra: +tp.extra || 0 } });
      }
      if (o.col === 'po' && !money) {
        const r = {}; ((was || {}).lines || []).forEach(l => { if (l.rate != null) r[l.pid + '|' + l.size] = l.rate; });
        d.lines.forEach(l => { l.rate = r[l.pid + '|' + l.size] ?? buy(l.pid, l.size); }); // R170: a rate sent by a user without buy prices is not kept
      }
    }
  }
  if (!bulk) { ops.forEach(o => { if (o.col === 'txns') o.was = O('txns|' + o.id); }); const sc = await stockClash(env, ops); if (sc) return fail(400, 'invalid_argument', 'no_stock: ' + sc); }
  // R173: a delete too (it takes stock away when it removes an "add"): the net stock check runs for every store save
  if (!bulk && ops.some(o => o.col === 'storemv')) { const st = await storeClash(env, ops, old); if (st) return fail(400, 'invalid_argument', st); } // b1.9
  // The checks above read the database, then the save writes it. Another device may save in between, so the same
  // checks run again inside the save itself (one transaction): if one fails, nothing is saved. json('x') fails on purpose.
  const GUARD = "json('erp_guard')";
  // T35: every guard is also kept as a plain check (GUARD -> 1). When the save fails, the checks say whether a guard stopped it;
  // a failure with no guard fired is real damage, not a conflict.
  const GCHK = [];
  const guardStmt = (sql, binds) => { GCHK.push({ sql: sql.replace(GUARD, '1'), binds }); return env.DB.prepare(sql).bind(...binds); };
  if (!bulk) for (const o of ops) { // nobody changed these records since they were read
    const r = old[o.col + '|' + o.id];
    stmts.push(guardStmt(`SELECT CASE WHEN COALESCE((SELECT COALESCE(at,0) FROM docs WHERE col=? AND id=?),-1) != ? THEN ${GUARD} END`, [o.col, o.id, r ? r.at : -1]));
  }
  const post = [];
  if (!bulk && ops.guard && ops.guard.length) post.push(guardStmt(`WITH k(pid, size, loc, b) AS (SELECT json_extract(value,'$[0]'), CAST(json_extract(value,'$[1]') AS TEXT), json_extract(value,'$[2]'), json_extract(value,'$[3]') FROM json_each(?1)),
    l AS MATERIALIZED (SELECT json_extract(d.data,'$.type') AS t, json_extract(j.value,'$.pid') AS pid, CAST(json_extract(j.value,'$.size') AS TEXT) AS size, CASE WHEN json_extract(d.data,'$.type')='sret' AND json_extract(j.value,'$.cond')='Damaged' THEN '${DMG}' ELSE json_extract(j.value,'$.loc') END AS loc /* R168: stockLoc */, json_extract(j.value,'$.to') AS too, CAST(json_extract(j.value,'$.qty') AS INTEGER) AS q, json_extract(j.value,'$.tpid') AS tpid, CAST(json_extract(j.value,'$.tsize') AS TEXT) AS tsize
      FROM docs d, json_each(d.data,'$.lines') j WHERE d.col='txns' AND d.deleted=0 AND COALESCE(NULLIF(json_extract(d.data,'$.status'),''),'ok')='ok' AND (json_extract(j.value,'$.pid') IN (SELECT pid FROM k) OR json_extract(j.value,'$.tpid') IN (SELECT pid FROM k))),
    m AS (SELECT pid, size, loc, CASE WHEN t IN ('in','sret','adj') THEN q WHEN t IN ('out','pret','tr','dmg','conv') THEN -q ELSE 0 END AS v FROM l
      UNION ALL SELECT pid, size, COALESCE(NULLIF(too,''),'${DMG}'), q FROM l WHERE t IN ('tr','dmg')
      UNION ALL SELECT tpid, tsize, loc, q FROM l WHERE t = 'conv'),
    a AS (SELECT k.b AS b, (SELECT COALESCE(SUM(v),0) FROM m WHERE m.pid=k.pid AND m.size=k.size AND m.loc=k.loc) AS n FROM k)
    SELECT CASE WHEN EXISTS (SELECT 1 FROM a WHERE n < 0 AND n < b) THEN ${GUARD} END`, [JSON.stringify(ops.guard)]));
  if (!bulk && ops.sguard && ops.sguard.length) post.push(guardStmt(`SELECT CASE WHEN EXISTS (SELECT 1 FROM docs WHERE col='storemv' AND deleted=0 AND json_extract(data,'$.item') IN (SELECT value FROM json_each(?)) GROUP BY json_extract(data,'$.item') HAVING SUM(CASE WHEN json_extract(data,'$.type')='use' THEN -1 ELSE 1 END * CAST(json_extract(data,'$.qty') AS INTEGER)) < 0) THEN ${GUARD} END`, [JSON.stringify(ops.sguard)]));
  if (!bulk && ops.newNos && ops.newNos.length) post.push(guardStmt(`SELECT CASE WHEN EXISTS (SELECT 1 FROM docs WHERE col IN ('txns','po','so') AND deleted=0 AND lower(trim(json_extract(data,'$.no'))) IN (SELECT value FROM json_each(?)) GROUP BY lower(trim(json_extract(data,'$.no'))) HAVING count(*) > 1) THEN ${GUARD} END`, [JSON.stringify(ops.newNos)]));
  if (!bulk && ops.newCodes && ops.newCodes.length) post.push(guardStmt(`SELECT CASE WHEN EXISTS (SELECT 1 FROM docs WHERE col='products' AND deleted=0 AND lower(trim(json_extract(data,'$.code'))) IN (SELECT value FROM json_each(?)) GROUP BY lower(trim(json_extract(data,'$.code'))) HAVING count(*) > 1) THEN ${GUARD} END`, [JSON.stringify(ops.newCodes)]));
  if (!bulk && ops.rpNos && ops.rpNos.length) post.push(guardStmt(`SELECT CASE WHEN EXISTS (SELECT 1 FROM docs WHERE col='repack' AND deleted=0 AND lower(trim(json_extract(data,'$.no'))) IN (SELECT value FROM json_each(?)) GROUP BY lower(trim(json_extract(data,'$.no'))) HAVING count(*) > 1) THEN ${GUARD} END`, [JSON.stringify(ops.rpNos)]));
  if (!bulk && ops.rpRids && ops.rpRids.length) post.push(guardStmt(`SELECT CASE WHEN EXISTS (SELECT 1 FROM docs d, json_each(d.data,'$.lines') j WHERE d.col='repack' AND d.deleted=0 AND COALESCE(json_extract(d.data,'$.status'),'open') != 'cancelled' AND json_extract(j.value,'$.rid') IN (SELECT value FROM json_each(?)) GROUP BY json_extract(j.value,'$.rid') HAVING count(*) > 1) THEN ${GUARD} END`, [JSON.stringify(ops.rpRids)]));
  for (const o of ops) {
    const col = o.col, id = o.id;
    if (o.del) {
      stmts.push(env.DB.prepare("UPDATE docs SET data=NULL, deleted=1, by=?, at=?, seq=(SELECT COALESCE(MAX(seq),0)+1 FROM docs) WHERE col=? AND id=? AND deleted=0").bind(u.id, now, col, id));
      if (col === 'edp') for (let n = 1; n <= EDP_PHOTOS; n++) { const pid = 'edp-' + id + '-' + n; if (!ops.some(x => x.col === 'att' && x.id === pid)) stmts.push(env.DB.prepare("UPDATE docs SET data=NULL, deleted=1, by=?, at=?, seq=(SELECT COALESCE(MAX(seq),0)+1 FROM docs) WHERE col='att' AND id=? AND deleted=0").bind(u.id, now, pid)); } // a deleted report takes its photos with it
      if (col === 'products') stmts.push(env.DB.prepare("UPDATE docs SET data=NULL, deleted=1, by=?, at=?, seq=(SELECT COALESCE(MAX(seq),0)+1 FROM docs) WHERE col='costs' AND id=? AND deleted=0").bind(u.id, now, id)); // T73: a product's buy prices go with it
      if (col === 'txns') ['txnprice', 'att'].forEach(c => { if (!ops.some(x => x.col === c && x.id === id)) stmts.push(env.DB.prepare("UPDATE docs SET data=NULL, deleted=1, by=?, at=?, seq=(SELECT COALESCE(MAX(seq),0)+1 FROM docs) WHERE col=? AND id=? AND deleted=0").bind(u.id, now, c, id)); });
    } else {
      const s = JSON.stringify(o.data); if (s.length > MAX_DOC) return fail(413, 'too_large', 'Record too large (the photo or file is too big)');
      if (col === 'edp' && !bulk) { const w = O('edp|' + id), keep = Array.isArray(o.data.photos) ? o.data.photos : []; // a photo taken off the report is deleted with this save
        ((w && Array.isArray(w.photos) && w.photos) || []).filter(n => !keep.includes(n)).forEach(n => { const pid = 'edp-' + id + '-' + n; if (!ops.some(x => x.col === 'att' && x.id === pid)) stmts.push(env.DB.prepare("UPDATE docs SET data=NULL, deleted=1, by=?, at=?, seq=(SELECT COALESCE(MAX(seq),0)+1 FROM docs) WHERE col='att' AND id=? AND deleted=0").bind(u.id, now, pid)); }); }
      stmts.push(env.DB.prepare(`INSERT INTO docs (col, id, data, deleted, by, at, seq) VALUES (?, ?, ?, 0, ?, ?, (SELECT COALESCE(MAX(seq),0)+1 FROM docs))
        ON CONFLICT(col, id) DO UPDATE SET data=excluded.data, deleted=0, by=excluded.by, at=excluded.at, seq=excluded.seq`).bind(col, id, s, u.id, now));
    }
    if (col === 'ops' || col === 'roles') { userCache.clear(); superAt = 0; }
  }
  accLog.forEach(l => stmts.push(env.DB.prepare("INSERT INTO docs (col, id, data, deleted, by, at, seq) VALUES ('log', ?, ?, 0, ?, ?, (SELECT COALESCE(MAX(seq),0)+1 FROM docs))").bind(l.id, JSON.stringify(l.data), u.id, now)));
  stmts.push(...owner.st, ...post);
  if (rid) { // T57: the request id is kept with the save (same trip); old ones are dropped after two days
    stmts.push(env.DB.prepare('DELETE FROM write_ids WHERE at < ?').bind(now - 2 * 86400000));
    stmts.push(env.DB.prepare('INSERT INTO write_ids (id, at) VALUES (?, ?)').bind(rid, now));
  }
  stmts.push(env.DB.prepare('SELECT COALESCE(MAX(seq),0) AS m FROM docs')); // in the same trip as the save
  let res;
  try { res = await env.DB.batch(stmts); }
  catch (e) {
    const msg = String(e && (e.message || e));
    // T57: the same request id arrived twice at the same moment: the first one is saved, this one is answered as saved
    if (rid && /UNIQUE constraint/i.test(msg)) return replay(now);
    if (!/malformed JSON/i.test(msg)) throw e;
    // A guard stopped the save: say why, as the first checks would have.
    const [dup, nd] = await Promise.all([codeClash(env, ops), noClash(env, ops, old)]); // the saved records, as the first checks saw them
    if (dup) return fail(400, 'invalid_argument', 'duplicate_code: item code “' + dup + '” is already used by another product');
    if (nd) return fail(400, 'invalid_argument', 'duplicate_no: number ' + nd + ' is already used. Change the number and save again.');
    const rpc = await repackClash(env, ops, old); if (rpc) return fail(400, 'invalid_argument', rpc);
    const sc = await stockClash(env, ops); if (sc) return fail(400, 'invalid_argument', 'no_stock: ' + sc);
    const st = await storeClash(env, ops, old); if (st) return fail(400, 'invalid_argument', st);
    // T35: the guards are checked again on the saved data (nothing of the save was written): a guard that fires is a conflict, anything else is damage
    const fired = (await Promise.all(GCHK.map(c => env.DB.prepare(c.sql).bind(...c.binds).first().catch(() => null)))).some(r => r && Object.values(r)[0] === 1);
    if (!fired) return fail(500, 'data_corrupt', 'Could not save: stored data is damaged. Tell the admin.');
    return json({ error: { code: 'aborted', message: 'Someone else saved at the same moment. Close it, open it again and redo your change.' } }, 409);
  }
  // the records as saved (the server may have filled in who / status / rates), so the device shows the same
  const saved = ops.filter(o => !o.del && SAVED_COLS.concat(money ? ['txnprice'] : []).includes(o.col)).map(o => [o.col, o.id, money ? o.data : JSON.parse(hideMoney(o.col, JSON.stringify(o.data), u))]); // b1.2: no rates back to a user without "see prices"
  return json({ ok: true, seq: res[res.length - 1].results[0].m, at: now, saved });
}

/* ---------- Team chat: direct and group chats between the app's users ----------
   Its own tables (schema-chat.sql): chat_rooms, chat_members, chat_msgs, chat_imgs. Nothing of it goes through /api/sync:
   a device asks GET /api/chat/poll?since=V ("what changed for me after change number V") and loads a chat's messages a page at a time.
   Every change in a chat (message, delete, read mark, members, name) gives the chat the next change number (ver), in the same
   database batch as the change. Every route checks that the user is a member of the chat (a chat that is not yours answers
   "not found", the same as one that does not exist); an admin is no exception. Right: 'chat' in the role (on unless unticked).
   For more features: membership is checked in ONE place, chatRoom() (chatOfMsg() for a message id or attachment, which calls it);
   a new kind of message goes in CHAT_KINDS; something else the devices must hear about goes in CHAT_EVENTS; a new route in CHAT_GET / CHAT_POST. */
const CHAT_TEXT = 4000, CHAT_PAGE = 40, CHAT_NAME = 60, CHAT_GROUP = 100, CHAT_PER_MIN = 30, CHAT_IMG_PER_MIN = 20, CHAT_IMG = 700000;
const CHAT_ID = /^[A-Za-z0-9_-]{20}$/, CHAT_NEXT = '(SELECT COALESCE(MAX(ver), 0) + 1 FROM chat_rooms)';
const chatNew = () => b64u(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(15)))); // 120 random bits: a chat id cannot be guessed
const chatInt = v => { const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,15}$/.test(v) ? +v : NaN; return Number.isSafeInteger(n) && n >= 0 ? n : -1; };
const chatGone = () => fail(404, 'not_found', 'Chat not found');
// ---- chat h: earlier messages hidden from a person who is added to a group (again) ----
// Table chat_h_gap (schema-chat-h.sql): a row (chat, uid, a, b) = this user may not see the messages of this chat with a < id <= b, for good.
// A person who leaves or is removed gets an OPEN row (a = the chat's newest message then, b = CHAT_H_OPEN). When the person is added again,
// "Show them the earlier messages" not ticked: the row is closed at the chat's newest message of that moment; ticked: the person's rows are removed.
// A hidden message is, for that user, a message that does not exist: chatVis() is in chatOfMsg() (everything that starts from a message id),
// in CHAT_MSG() (the quote of a reply) and in every query that lists messages or something that hangs on one. An admin is no exception.
// A new query that reads chat_msgs for a user MUST have chatVis() in it.
const CHAT_H_OPEN = 9007199254740991;
// SQL: "message row <m> is not hidden from user <uid>" (m = the alias of a chat_msgs row, uid = a parameter such as '?1'). One index read per row.
const chatVis = (m, uid) => `NOT EXISTS (SELECT 1 FROM chat_h_gap hg WHERE hg.chat = ${m}.chat AND hg.uid = ${uid} AND hg.a < ${m}.id AND ${m}.id <= hg.b)`;
// The message b.re that a new message answers: its id when it is a message of this chat that the user can see, else 0. (notDel: a deleted one does not count.)
const chatReOk = async (env, u, c, re, notDel) => { const n = chatInt(re), q = n > 0 ? await env.DB.prepare(`SELECT m.id FROM chat_msgs m WHERE m.id = ?1 AND m.chat = ?2 AND ${chatVis('m', '?3')}` + (notDel ? ' AND m.del = 0' : '')).bind(n, c, u.op).first() : null; return q ? n : 0; };
// Statements for the batch in which the users `ids` (JSON list) stop being members of chat c; they must run BEFORE the members' rows are marked as gone.
const chatHLeft = (env, c, ids) => env.DB.prepare(`INSERT INTO chat_h_gap (chat, uid, a, b) SELECT m.chat, m.uid, (SELECT last FROM chat_rooms WHERE id = ?1), ${CHAT_H_OPEN} FROM chat_members m WHERE m.chat = ?1 AND m.gone = 0 AND m.uid IN (SELECT value FROM json_each(?2)) ON CONFLICT(chat, uid, a) DO UPDATE SET b = excluded.b`).bind(c, ids);
// Statements for the batch in which the users `ids` (JSON list) are added to chat c; they must run BEFORE the members' rows are written.
// Someone who is a member already is not touched. hist = true: "Show them the earlier messages" (nothing stays hidden from those added).
// Not ticked: a person who was never in the chat sees nothing up to now (a = 0); a person who left gets the row of the leaving closed. Someone who left
// before this feature has no such row: the last message they could see is then taken as the newest message that has not changed since they left
// (chat_msgs.ver <= chat_members.gone). That can only hide too much, never too little: when the LAST messages they saw were reacted to, edited, voted on
// or deleted after they left, those few are hidden with the rest.
const chatHAdd = (env, c, ids, hist) => { const notIn = 'uid NOT IN (SELECT uid FROM chat_members WHERE chat = ?1 AND gone = 0)', mine = `chat = ?1 AND uid IN (SELECT value FROM json_each(?2)) AND ${notIn}`;
  if (hist) return [env.DB.prepare(`DELETE FROM chat_h_gap WHERE ${mine}`).bind(c, ids)];
  return [env.DB.prepare(`INSERT INTO chat_h_gap (chat, uid, a, b) SELECT m.chat, m.uid, COALESCE((SELECT MAX(x.id) FROM chat_msgs x WHERE x.chat = m.chat AND x.ver <= m.gone), 0), ${CHAT_H_OPEN} FROM chat_members m
      WHERE m.chat = ?1 AND m.gone > 0 AND m.uid IN (SELECT value FROM json_each(?2)) AND NOT EXISTS (SELECT 1 FROM chat_h_gap g WHERE g.chat = m.chat AND g.uid = m.uid AND g.b = ${CHAT_H_OPEN}) ON CONFLICT(chat, uid, a) DO UPDATE SET b = excluded.b`).bind(c, ids),
    env.DB.prepare(`INSERT INTO chat_h_gap (chat, uid, a, b) SELECT ?1, value, 0, ${CHAT_H_OPEN} FROM json_each(?2) WHERE value NOT IN (SELECT uid FROM chat_members WHERE chat = ?1) ON CONFLICT(chat, uid, a) DO UPDATE SET b = excluded.b`).bind(c, ids),
    env.DB.prepare(`UPDATE chat_h_gap SET b = (SELECT last FROM chat_rooms WHERE id = ?1) WHERE b = ${CHAT_H_OPEN} AND ${mine}`).bind(c, ids),
    env.DB.prepare(`DELETE FROM chat_h_gap WHERE a >= b AND ${mine}`).bind(c, ids)]; }; // nothing was written while they were away: nothing to hide
// ---- end chat h (the rule itself; its use is marked "chat h" where it is not plain) ----
// THE membership check: the chat, only for a member of it (null otherwise). Every chat route and every attachment fetch goes through it.
async function chatRoom(env, u, c) {
  if (typeof c !== 'string' || !CHAT_ID.test(c)) return null;
  return await env.DB.prepare('SELECT r.id, r.kind, r.name, r.by, r.last, m.seen FROM chat_members m JOIN chat_rooms r ON r.id = m.chat WHERE m.chat = ? AND m.uid = ? AND m.gone = 0').bind(c, u.op).first();
}
// A message by its id, only for a member of its chat: { m: the message row, room } or null. (Photos, deletes and anything else that starts from a message id.)
async function chatOfMsg(env, u, id) {
  const n = chatInt(id), m = n > 0 ? await env.DB.prepare(`SELECT m.id, m.chat, m.uid, m.at, m.kind, m.img, m.del FROM chat_msgs m WHERE m.id = ?1 AND ${chatVis('m', '?2')}`).bind(n, u.op).first() : null; // chat h: a message hidden from this user is not found
  const room = m ? await chatRoom(env, u, m.chat) : null;
  return room ? { m, room } : null;
}
// Message kinds. 'text' (with an optional photo) is built in. A feature adds its own: CHAT_KINDS.file = async (u, env, room, b) => ({ text, meta }) to save
// (meta: a small object, kept as JSON), or ({ err: 'why not' }). The app draws a kind with TC_KIND in js/chat.js.
const CHAT_KINDS = { text: null }, CHAT_META = 20000, CHAT_GROUPS_PER_MIN = 10;
// More events for the poll answer: async (u, env, { since, v, open, live }) => [{ k: 'kind', ... }]. live = the user's chats that changed after `since`.
// Called only when something changed (a change must give its chat the next change number: chatBump); set f.always = true to be called on every poll.
const CHAT_EVENTS = [];
// Every active user whose role has the chat right: {id: name}.
async function chatPeople(env) {
  const [{ results: ops }, { results: roles }] = await env.DB.batch([env.DB.prepare("SELECT id, data FROM docs WHERE col='ops' AND deleted=0"), env.DB.prepare("SELECT id, data FROM docs WHERE col='roles' AND deleted=0")]);
  const RD = {}, out = {};
  for (const r of roles) try { RD[r.id] = JSON.parse(r.data); } catch (e) {}
  for (const r of ops) { let o; try { o = JSON.parse(r.data); } catch (e) { continue; }
    if (!o || o.active === false || o.active === 0 || o.active === 'false' || o.removed) continue; // CT5: active 0 (numeric, as the ops rows often hold it) is deactivated too; F04-003: a removed user, and the text 'false'
    const RO = rightsOf(o, RD[o.role || 'staff'] || null); if (levelOf(o) === 'admin' || ((RO.R.chat || '').includes('v') && cosOf(o, RO.R, levelOf(o)).has('chat'))) out[r.id] = String(o.name || ''); }
  return out;
}
// A message with the message it answers (its quote). uid = the parameter that holds the reading user, e.g. '?3': a quoted message that is hidden from that user is left out (chat h).
const CHAT_MSG = uid => 'SELECT m.id, m.chat, m.uid, m.at, m.body, m.img, m.del, m.re, m.kind, m.meta, m.cid, q.uid AS quid, substr(q.body, 1, 140) AS qbody, q.img AS qimg, q.del AS qdel, q.kind AS qkind, ' + chatPrevMeta('q') + ' AS qmeta FROM chat_msgs m LEFT JOIN chat_msgs q ON q.id = m.re AND q.chat = m.chat AND ' + chatVis('q', uid);
// CT112: what a preview line needs of a message's meta (a file's name, a voice note's length, a link's type and number), nothing else of it
const chatPrevMeta = a => `CASE WHEN ${a}.kind IN ('file', 'voice', 'dlink') AND ${a}.del = 0 AND json_valid(${a}.meta) THEN json_object('name', json_extract(${a}.meta, '$.name'), 'dur', json_extract(${a}.meta, '$.dur'), 't', json_extract(${a}.meta, '$.t'), 'ty', json_extract(${a}.meta, '$.ty'), 'n', json_extract(${a}.meta, '$.n')) END`;
const chatMeta = s => { if (!s) return null; try { return JSON.parse(s); } catch (e) { return null; } };
const chatMsg = r => ({ id: r.id, c: r.chat, u: r.uid, at: r.at, kind: r.kind || 'text', t: r.del ? '' : r.body || '', img: r.del ? 0 : r.img ? 1 : 0, del: r.del ? 1 : 0, meta: r.del ? null : chatMeta(r.meta), ...(r.cid ? { cid: r.cid } : {}), // cid: the sending device's own id for the message, so that device knows its own message when the answer to the send was lost
  re: !r.del && r.re && r.quid != null ? { id: r.re, u: r.quid, kind: r.qkind || 'text', t: r.qdel ? '' : r.qbody || '', img: r.qdel ? 0 : r.qimg ? 1 : 0, del: r.qdel ? 1 : 0, ...(!r.qdel && r.qmeta ? { meta: chatMeta(r.qmeta) } : {}) } : null });
const chatList = (v, max) => Array.isArray(v) && v.length <= max && v.every(x => typeof x === 'string' && ID_RE.test(x)) ? [...new Set(v)] : null;
const chatName = v => { const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''; return s && s.length <= CHAT_NAME && !/[<>]/.test(s) ? s : ''; };
// The creator has left or was removed: the member who has been in the group longest looks after it (one who can still sign in: not a deleted or paused user, if there is another).
// Rows that belong to one person in one chat (mute, seen mark, typing). Removed when the person leaves or is removed.
const chatEGone = (env, c, uids) => ['chat_e_mute', 'chat_e_seen', 'chat_e_typing'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE chat = ?1 AND uid IN (SELECT value FROM json_each(?2))`).bind(c, JSON.stringify(uids)));
const chatEGoneSafe = async (env, c, uids) => { try { await env.DB.batch(chatEGone(env, c, uids)); } catch (e) { console.error('chat gone rows', e && e.message); } };
// CT118: first someone who can write in chat (an admin, or a role whose chat right has "add"; a role with no chat entry has it), then someone who can
// only read, last someone who cannot sign in at all (deleted, paused; Chat is in every user's company list); among equals the longest member.
const CHAT_HEIR_RANK = `COALESCE((SELECT CASE WHEN json_extract(d.data, '$.role') IN ('admin', 'super') THEN 2
  WHEN json_extract(d.data, '$.role') = 'viewer' THEN 0
  WHEN COALESCE((SELECT json_extract(rl.data, '$.rights.chat') FROM docs rl WHERE rl.col = 'roles' AND rl.id = COALESCE(json_extract(d.data, '$.role'), 'staff') AND rl.deleted = 0), 'vaed') LIKE '%a%' THEN 2 ELSE 0 END
  FROM docs d WHERE d.col = 'ops' AND d.id = chat_members.uid AND d.deleted = 0 AND COALESCE(json_extract(d.data, '$.active'), 1) != 0 AND COALESCE(json_extract(d.data, '$.removed'), 0) = 0), -1)`; // F18-006: a removed user is last, like a deleted one
const chatHeir = (env, c) => env.DB.prepare('UPDATE chat_rooms SET by = COALESCE((SELECT uid FROM chat_members WHERE chat = ?1 AND gone = 0 ORDER BY ' + CHAT_HEIR_RANK + ' DESC, at, uid LIMIT 1), by) WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM chat_members WHERE chat = ?1 AND uid = chat_rooms.by AND gone = 0)').bind(c);
// The sender's id for a new message, or NULL (the save then fails) when the sender is over a per-minute limit: checked in the same step as the save,
// so many messages sent at the same moment cannot all pass. ?2 = user, ?3 = now, ?5 = 1 with a photo.
const CHAT_UID_OK = `(SELECT ?2 WHERE (SELECT COUNT(*) FROM chat_msgs WHERE uid = ?2 AND at > ?3 - 60000) + (SELECT COALESCE(SUM(n), 0) FROM chat_rate WHERE uid = ?2 AND k = 'edit' AND slot >= (?3 - 60000) / 60000) < ${CHAT_PER_MIN} AND (?5 = 0 OR (SELECT COALESCE(SUM(img), 0) FROM chat_msgs WHERE uid = ?2 AND at > ?3 - 60000) < ${CHAT_IMG_PER_MIN}))`;
// CT63: the votes of people who leave or are removed (ids: JSON list) come off the polls of the chat that are still open, in the same batch,
// after the members' rows are marked as gone. A closed poll keeps its final result.
const CHAT_POLL_OPEN = "kind = 'poll' AND del = 0 AND COALESCE(json_extract(meta, '$.closed'), 1) = 0";
const chatVotesGone = (env, c, ids) => [
  env.DB.prepare('DELETE FROM chat_reacts WHERE chat = ?1 AND uid IN (SELECT value FROM json_each(?2))').bind(c, ids), // F02-004: their reactions go too
  env.DB.prepare(`UPDATE chat_msgs SET meta = json_set(meta, '$.votes', json((SELECT COALESCE(json_group_object(v.uid, json(v.opts)), '{}') FROM chat_votes v WHERE v.msg = chat_msgs.id AND v.uid IN (SELECT uid FROM chat_members WHERE chat = ?1 AND gone = 0)))),
    ver = (SELECT ver FROM chat_rooms WHERE id = ?1) WHERE chat = ?1 AND ${CHAT_POLL_OPEN} AND id IN (SELECT msg FROM chat_votes WHERE chat = ?1 AND uid IN (SELECT value FROM json_each(?2)))`).bind(c, ids),
  env.DB.prepare(`DELETE FROM chat_votes WHERE chat = ?1 AND uid IN (SELECT value FROM json_each(?2)) AND msg IN (SELECT id FROM chat_msgs WHERE chat = ?1 AND ${CHAT_POLL_OPEN})`).bind(c, ids)];
const chatBump = (env, c) => env.DB.prepare(`UPDATE chat_rooms SET ver = ${CHAT_NEXT} WHERE id = ?`).bind(c);

// CT40: a member who cannot read chat any more (deleted, paused, or a role or company list without chat): the very rule of chatPeople, from the
// member's own record and role (a deleted role counts as Staff, a role with no chat entry has chat, a viewer reads)
const chatOff = r => { if (r.uid === 'dev') return false; if (r.od == null || !r.act) return true;
  let o, rd = null; try { o = JSON.parse(r.od); } catch (e) { return true; } try { rd = r.rd ? JSON.parse(r.rd) : null; } catch (e) {}
  if (!o || typeof o !== 'object') return true; const lv = levelOf(o); if (lv === 'admin') return false;
  const RO = rightsOf(o, rd); return !((RO.R.chat || '').includes('v') && cosOf(o, RO.R, lv).has('chat')); };
async function chatPoll(u, env, url) {
  const since = Math.max(0, chatInt(url.searchParams.get('since') || '0')), open = String(url.searchParams.get('c') || ''), bg = url.searchParams.get('bg') === '1'; // bg: the page is not in front (it asks only for pop-ups): event functions get it as x.bg
  const top = await env.DB.prepare('SELECT COALESCE(MAX(ver), 0) AS v FROM chat_rooms').first(), v = top.v;
  if (v < since) return json({ v, reset: true, me: u.op, ev: [] }); // the device is ahead of the database (it was restored): start again
  const more = async (ev, x) => { for (const f of CHAT_EVENTS) if (x.v !== x.since || f.always) ev.push(...(await f(u, env, x) || [])); return ev; };
  if (v === since) return json({ v, me: u.op, ev: await more([], { since, v, open, live: [], bg }) }); // nothing new anywhere: one small read
  // chat h: the newest message and the unread count are those of the messages this user can see
  const { results: rooms } = await env.DB.prepare(`SELECT r.id, r.kind, r.name, r.by, m.seen, m.gone,
    CASE WHEN EXISTS (SELECT 1 FROM chat_h_gap hg WHERE hg.chat = r.id AND hg.uid = ?1 AND hg.a < r.last AND r.last <= hg.b) THEN COALESCE((SELECT x.id FROM chat_msgs x WHERE x.chat = r.id AND ${chatVis('x', '?1')} ORDER BY x.id DESC LIMIT 1), 0) ELSE r.last END AS last,
    (SELECT COUNT(*) FROM chat_msgs x WHERE x.chat = r.id AND x.id > m.seen AND x.uid != ?1 AND x.del = 0 AND ${chatVis('x', '?1')}) AS unread
    FROM chat_members m JOIN chat_rooms r ON r.id = m.chat WHERE m.uid = ?1 AND ((m.gone = 0 AND r.ver > ?2) OR (?2 > 0 AND m.gone > ?2))`).bind(u.op, since).all();
  // The answer is a list of events, each { k: kind, ... }: 'gone' (you are no longer in chat c), 'chat' (a chat's line in the list: name, members with
  // how far each has read, newest message, my unread count), 'msg' (a new, changed or deleted message of the chat that is open on the device).
  const live = rooms.filter(r => !r.gone), ev = rooms.filter(r => r.gone).map(r => ({ k: 'gone', c: r.id }));
  let reset = false; const mine = live.some(r => r.id === open);
  if (live.length) {
    const ids = JSON.stringify(live.map(r => r.id)), st = [
      env.DB.prepare("SELECT m.chat, m.uid, m.seen, m.gone, json_extract(d.data,'$.name') AS n, COALESCE(json_extract(d.data,'$.active'), 1) AS act, d.data AS od, rl.data AS rd FROM chat_members m LEFT JOIN docs d ON d.col = 'ops' AND d.id = m.uid AND d.deleted = 0 LEFT JOIN docs rl ON rl.col = 'roles' AND rl.id = COALESCE(json_extract(d.data,'$.role'), 'staff') AND rl.deleted = 0 WHERE m.chat IN (SELECT value FROM json_each(?)) ORDER BY m.at, m.uid").bind(ids),
      env.DB.prepare('SELECT m.id, m.chat, m.uid, m.at, m.kind, substr(m.body, 1, 140) AS body, m.img, m.del, ' + chatPrevMeta('m') + ' AS pm FROM chat_msgs m WHERE m.id IN (SELECT value FROM json_each(?1)) AND ' + chatVis('m', '?2')).bind(JSON.stringify(live.map(r => r.last).filter(Boolean)), u.op)];
    if (mine) st.push(env.DB.prepare(CHAT_MSG('?3') + ` WHERE m.chat = ?1 AND m.ver > ?2 AND ${chatVis('m', '?3')} ORDER BY m.id LIMIT 101`).bind(open, since, u.op));
    const [mem, last, chg] = await env.DB.batch(st);
    const M = {}, L = {};
    mem.results.forEach(r => (M[r.chat] = M[r.chat] || []).push({ id: r.uid, name: r.n == null ? (r.uid === 'dev' ? 'Admin' : 'Former user') : String(r.n), ...(r.gone ? { gone: 1 } : { seen: r.seen, ...(chatOff(r) ? { off: 1 } : {}) }) })); // off: deleted, paused, or in a role without the chat right (the rule of chatPeople): cannot read any more ("read by everyone" does not wait for them) // those who left: the name only, for their old messages
    last.results.forEach(r => L[r.chat] = { id: r.id, u: r.uid, at: r.at, kind: r.kind || 'text', t: r.del ? '' : r.body || '', img: r.del ? 0 : r.img ? 1 : 0, del: r.del ? 1 : 0, ...(!r.del && r.pm ? { meta: chatMeta(r.pm) } : {}) });
    live.forEach(r => ev.push({ k: 'chat', chat: { id: r.id, kind: r.kind, name: r.kind === 'g' ? r.name || '' : '', by: r.by, seen: r.seen, unread: r.unread, last: L[r.id] || null, members: M[r.id] || [] } }));
    if (mine) { if (chg.results.length > 100) reset = true; else chg.results.forEach(r => ev.push({ k: 'msg', m: chatMsg(r) })); }
  }
  await more(ev, { since, v, open: mine ? open : '', live, bg });
  // c: the chat whose changed messages are in this answer; stale: too many changed, the device loads that chat again
  return json({ v, me: u.op, ev, c: mine ? open : '', stale: reset, now: Date.now() }); // now: the server clock, for the device to hide Delete after 60 minutes
}
// One page of a chat's messages, newest first in the database, sent oldest first.
async function chatMsgs(u, env, url) {
  const room = await chatRoom(env, u, String(url.searchParams.get('c') || '')); if (!room) return chatGone();
  const before = chatInt(url.searchParams.get('before') || '0');
  const { results } = await env.DB.prepare(CHAT_MSG('?4') + ` WHERE m.chat = ?1 AND (?2 <= 0 OR m.id < ?2) AND ${chatVis('m', '?4')} ORDER BY m.id DESC LIMIT ?3`).bind(room.id, before, CHAT_PAGE + 1, u.op).all();
  return json({ c: room.id, more: results.length > CHAT_PAGE, msgs: results.slice(0, CHAT_PAGE).reverse().map(chatMsg) });
}
// A message's photo: only for a member of its chat.
async function chatImg(u, env, id) {
  const x = await chatOfMsg(env, u, id), r = x && !x.m.del ? await env.DB.prepare('SELECT data FROM chat_imgs WHERE msg = ?').bind(x.m.id).first() : null;
  return r ? json({ img: r.data }) : fail(404, 'not_found', 'Photo not found');
}
// CT2: a chat photo must hold real image bytes: the base64 is well formed and the first bytes are the image's own signature (JPEG FF D8 FF, PNG 89 'PNG', WebP RIFF....WEBP).
const chatImgOk = s => { const i = s.indexOf(','), mime = s.slice(5, i).split(';')[0], b = s.slice(i + 1);
  if (i < 0 || b.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b)) return false;
  let h; try { h = atob(b.slice(0, 24)); } catch (e) { return false; }
  if (mime === 'image/jpeg') return h.startsWith('\xff\xd8\xff');
  if (mime === 'image/png') return h.startsWith('\x89PNG\r\n\x1a\n');
  if (mime === 'image/webp') return h.startsWith('RIFF') && h.slice(8, 12) === 'WEBP';
  return false; };
// F01-001 / F06-001 / F06-002: a sender's own message moves the sender's read mark up to it ONLY when nothing from others is unread
// (the same guard as the forward path). Otherwise the mark stays, so the sender does not read messages they never opened.
const CHAT_SENDER_SEEN = 'UPDATE chat_members SET seen = (SELECT last FROM chat_rooms WHERE id = ?1) WHERE chat = ?1 AND uid = ?2 AND NOT EXISTS (SELECT 1 FROM chat_msgs x WHERE x.chat = ?1 AND x.id > chat_members.seen AND x.uid != ?2 AND x.del = 0 AND ' + chatVis('x', '?2') + ')';
// F02-002: the bytes of a file or voice note are removed when its message is not saved, so a refused send uses no upload slot.
async function chatSend(u, env, b) {
  const track = {}; let res;
  try { res = await chatSendRun(u, env, b, track); }
  catch (e) { await chataDropOrphan(env, track.fid); throw e; }
  await chataDropOrphan(env, track.fid); // a file that is referenced by a saved message stays; any other piece goes
  return res;
}
const chataDropOrphan = (env, fid) => fid ? env.DB.prepare("DELETE FROM chat_files WHERE fid = ?1 AND NOT EXISTS (SELECT 1 FROM chat_msgs m WHERE m.kind IN ('file','voice') AND json_extract(m.meta,'$.fid') = ?1)").bind(fid).run() : null;
async function chatSendRun(u, env, b, track) {
  const room = await chatRoom(env, u, b.c); if (!room) return chatGone();
  let text = typeof b.text === 'string' ? b.text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
  if (b.text != null && typeof b.text !== 'string') return fail(400, 'invalid_argument', 'Bad message');
  if (text.length > CHAT_TEXT) return fail(400, 'invalid_argument', 'The message is too long (' + CHAT_TEXT.toLocaleString('en-IN') + ' letters at most)');
  const kind = b.kind == null ? 'text' : String(b.kind); let meta = null;
  if (!Object.prototype.hasOwnProperty.call(CHAT_KINDS, kind)) return fail(400, 'invalid_argument', 'Unknown kind of message');
  const img = kind !== 'text' || b.img == null || b.img === '' ? null : b.img;
  if (img != null && (typeof img !== 'string' || img.length > CHAT_IMG || !EDP_IMG.test(img) || !chatImgOk(img))) return fail(400, 'invalid_argument', 'The photo was not accepted. Use a smaller photo.');
  // the device's own id for this message: a retry of the same message answers with the saved one, before any file chunks are written (R59)
  const cid = typeof b.cid === 'string' && /^[\w-]{8,40}$/.test(b.cid) ? b.cid : null; // the device's own id for this message: sending it again (weak signal) does not post it twice
  const one = id => env.DB.prepare(CHAT_MSG('?2') + ' WHERE m.id = ?1').bind(id, u.op).first();
  if (cid) { const had = await env.DB.prepare('SELECT id FROM chat_msgs WHERE chat = ? AND uid = ? AND cid = ?').bind(room.id, u.op, cid).first(); if (had) return json({ ok: true, msg: chatMsg(await one(had.id)) }); }
  if (kind !== 'text') { const r = await CHAT_KINDS[kind](u, env, room, b); if (!r || r.err) return fail(400, 'invalid_argument', (r && r.err) || 'Bad message');
    if (r.meta && typeof r.meta.fid === 'string') track.fid = r.meta.fid;
    text = String(r.text || '').slice(0, CHAT_TEXT); meta = JSON.stringify(r.meta ?? null); if (meta.length > CHAT_META) return fail(413, 'too_large', 'The message is too large'); }
  else if (!text && !img) return fail(400, 'invalid_argument', 'Write a message');
  if (kind === 'text') for (const f of CHAT_TEXT_META) { const r = await f(u, env, room, b, text); if (r && r.err) return fail(400, 'invalid_argument', r.err); if (r && r.meta) meta = JSON.stringify({ ...(chatMeta(meta) || {}), ...r.meta }); } // chat b (base change): a text message may carry checked extras (mentions)
  if (meta && meta.length > CHAT_META) return fail(413, 'too_large', 'The message is too large'); // CT63: the size cap holds for text messages too
  let re = null;
  if (b.re != null) { re = await chatReOk(env, u, room.id, b.re, true); if (!re) return fail(400, 'invalid_argument', 'The message you reply to is not in this chat'); } // CT30: not a deleted one
  const now = Date.now(), slow = () => fail(429, 'rate_limited', 'Too many messages in a short time. Wait a minute and try again.');
  // F17-003: message edits count toward the same per-minute limit as sends (see chatMsgEdit)
  const over = async () => { const c = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(img), 0) AS p FROM chat_msgs WHERE uid = ? AND at > ?').bind(u.op, now - 60000).first(); const eds = await env.DB.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM chat_rate WHERE uid = ? AND k = 'edit' AND slot >= ?").bind(u.op, Math.floor((now - 60000) / 60000)).first(); return c.n + eds.n >= CHAT_PER_MIN || (!!img && c.p >= CHAT_IMG_PER_MIN); };
  if (await over()) return slow();
  const st = [chatBump(env, room.id),
    env.DB.prepare(`INSERT INTO chat_msgs (chat, uid, at, body, img, re, ver, cid, kind, meta) VALUES ((SELECT chat FROM chat_members WHERE chat = ?1 AND uid = ?2 AND gone = 0), ${CHAT_UID_OK}, ?3, ?4, ?5, ?6, (SELECT ver FROM chat_rooms WHERE id = ?1), ?7, ?8, ?9)`).bind(room.id, u.op, now, text, img ? 1 : 0, re, cid, kind, meta), // still a member and under the per-minute limits at the moment of saving, or the whole batch fails (chat and uid are NOT NULL)
    env.DB.prepare('UPDATE chat_rooms SET last = (SELECT MAX(id) FROM chat_msgs WHERE chat = ?1) WHERE id = ?1').bind(room.id),
    env.DB.prepare(CHAT_SENDER_SEEN).bind(room.id, u.op)]; // the sender has read up to their own message, only when nothing of others is unread (F01-001)
  if (img) st.push(env.DB.prepare('INSERT INTO chat_imgs (msg, chat, data) SELECT last, id, ?2 FROM chat_rooms WHERE id = ?1').bind(room.id, img));
  st.push(env.DB.prepare('SELECT last FROM chat_rooms WHERE id = ?').bind(room.id));
  let res; try { res = await env.DB.batch(st); }
  catch (e) { // nothing of the batch was saved. The same message arrived twice at the same moment (index chat_msgs_cid): answer with the one that was saved
    const had = cid ? await env.DB.prepare('SELECT id FROM chat_msgs WHERE chat = ? AND uid = ? AND cid = ?').bind(room.id, u.op, cid).first() : null;
    if (had) return json({ ok: true, msg: chatMsg(await one(had.id)) });
    if (!(await chatRoom(env, u, room.id))) return chatGone(); // removed from the chat while the message was on its way
    if (await over()) return slow(); // many messages at the same moment: the limit is checked again inside the save
    throw e; }
  return json({ ok: true, msg: chatMsg(await one(res[res.length - 1].results[0].last)) });
}
// Hooks run in the same batch as a read mark (after it): async-free statements (env, chat, uid, seen before, now) => statement. chat e: the read times.
const CHAT_READ_HOOKS = [];
async function chatRead(u, env, b) {
  const room = await chatRoom(env, u, b.c); if (!room) return chatGone();
  let last = room.last; // CT75: a message hidden from this user (chat h) cannot be the mark: the newest one this user can see is
  if (await env.DB.prepare('SELECT 1 AS y FROM chat_h_gap hg WHERE hg.chat = ?1 AND hg.uid = ?2 AND hg.a < ?3 AND ?3 <= hg.b').bind(room.id, u.op, last).first())
    last = (await env.DB.prepare(`SELECT COALESCE((SELECT x.id FROM chat_msgs x WHERE x.chat = ?1 AND ${chatVis('x', '?2')} ORDER BY x.id DESC LIMIT 1), 0) AS id`).bind(room.id, u.op).first()).id;
  const n = Math.min(chatInt(b.id), last), now = Date.now();
  if (n > room.seen) {
    const write = hooks => env.DB.batch([chatBump(env, room.id), env.DB.prepare('UPDATE chat_members SET seen = ?1 WHERE chat = ?2 AND uid = ?3 AND seen < ?1').bind(n, room.id, u.op), ...hooks]);
    // the read mark is always kept: if the read-time table is missing (its part is not installed), the mark is saved without it
    try { await write(CHAT_READ_HOOKS.map(h => h(env, room.id, u.op, room.seen, now))); }
    catch (e) { if (!CHAT_READ_HOOKS.length) throw e; await write([]); }
  }
  return json({ ok: true, seen: Math.max(n, room.seen) });
}
// Delete: the sender's own message only (its text and photo are removed; the others see "message deleted").
async function chatDel(u, env, b) {
  const x = await chatOfMsg(env, u, b.id), m = x && x.m, n = m && m.id;
  if (!m) return fail(404, 'not_found', 'Message not found');
  // an admin who is a member of a group may remove any message in it (moderation); the chat is kept as the group it is
  if (m.uid !== u.op && !(u.level === 'admin' && x.room && x.room.kind === 'g')) return fail(403, 'permission_denied', 'You can delete only your own messages');
  if (m.uid === u.op && !m.del && Date.now() - m.at > CHAT_OWN_MS) return fail(403, 'permission_denied', 'You can delete a message only within 60 minutes of sending it.'); // edit chat: the sender's own delete, server clock
  if (!m.del) await env.DB.batch([chatBump(env, m.chat), env.DB.prepare('UPDATE chat_msgs SET del = 1, body = NULL, meta = NULL, cid = NULL, ver = (SELECT ver FROM chat_rooms WHERE id = ?1) WHERE id = ?2') /* F17-009: the device id is freed, so a forward of the same message can post again (unique index chat_msgs_cid) */.bind(m.chat, n), env.DB.prepare('DELETE FROM chat_imgs WHERE msg = ?').bind(n),
    // CT11: the chat's newest pointer must not stay on the deleted message (the list would show "message deleted" for ever)
    env.DB.prepare('UPDATE chat_rooms SET last = COALESCE((SELECT MAX(id) FROM chat_msgs WHERE chat = ?1 AND del = 0), 0) WHERE id = ?1 AND last = ?2').bind(m.chat, n),
    // CT10: what the message kept (reactions, pin, task, poll votes) goes in the same batch as the delete, not after it
    env.DB.prepare('DELETE FROM chat_pins WHERE chat = ?1 AND msg = ?2').bind(m.chat, n), ...['chat_reacts', 'chat_tasks', 'chat_votes'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE msg = ?1`).bind(n))]);
  return json({ ok: true });
}
// ---- edit chat: the sender changes the text of their own text message (within CHAT_OWN_MS of sending, server clock) ----
// Only a plain text message (kind 'text', no photo, not deleted). The text limit and the empty check are those of a send. The edited time
// is kept in the message's meta as "ed" (no new column). The change gives the chat a new change number, so the poll carries it to the others.
// A refused edit writes nothing. Edits count toward the per-minute limit of messages (CHAT_PER_MIN): the sends of the minute plus the edits.
const CHAT_OWN_MS = 3600000;
async function chatMsgEdit(u, env, b) {
  const one = id => env.DB.prepare(CHAT_MSG('?2') + ' WHERE m.id = ?1').bind(id, u.op).first();
  const x = await chatOfMsg(env, u, b.id), m = x && x.m;
  if (!m) return fail(404, 'not_found', 'Message not found');
  if (m.uid !== u.op) return fail(403, 'permission_denied', 'You can edit only your own messages');
  if (typeof b.text !== 'string') return fail(400, 'invalid_argument', 'Bad message');
  const text = b.text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (m.del) return fail(400, 'invalid_argument', 'A deleted message cannot be edited.');
  if (m.kind !== 'text' || m.img) return fail(400, 'invalid_argument', 'Only a text message can be edited.');
  if (!text) return fail(400, 'invalid_argument', 'Write a message. To remove it, use Delete.');
  if (text.length > CHAT_TEXT) return fail(400, 'invalid_argument', 'The message is too long (' + CHAT_TEXT.toLocaleString('en-IN') + ' letters at most)');
  const now = Date.now();
  if (now - m.at > CHAT_OWN_MS) return fail(403, 'permission_denied', 'You can edit a message only within 60 minutes of sending it.');
  const cur = await env.DB.prepare('SELECT body, meta FROM chat_msgs WHERE id = ?').bind(m.id).first();
  if (cur && cur.body === text) return json({ ok: true, msg: chatMsg(await one(m.id)) }); // the same text: nothing changes
  const mk = await chatEditMeta(env, m.chat, cur && cur.meta, text); // F17-001/002: the mentions follow the new text
  // the per-minute limit: sends of the last minute plus the edits of the same window (chat_rate, k 'edit')
  const sent = await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_msgs WHERE uid = ? AND at > ?').bind(u.op, now - 60000).first();
  const eds = await env.DB.prepare("SELECT COALESCE(SUM(n), 0) AS n FROM chat_rate WHERE uid = ? AND k = 'edit' AND slot >= ?").bind(u.op, Math.floor((now - 60000) / 60000)).first();
  if (sent.n + eds.n >= CHAT_PER_MIN) return fail(429, 'rate_limited', 'Too many messages in a short time. Wait a minute and try again.');
  await env.DB.batch([chatBump(env, m.chat),
    env.DB.prepare("UPDATE chat_msgs SET body = ?1, meta = json_patch(json_set(json_remove(COALESCE(meta, '{}'), '$.at', '$.all'), '$.ed', ?2), ?6), ver = (SELECT ver FROM chat_rooms WHERE id = ?3) WHERE id = ?4 AND uid = ?5 AND del = 0 AND kind = 'text' AND img = 0").bind(text, now, m.chat, m.id, u.op, mk),
    env.DB.prepare("INSERT INTO chat_rate (uid, k, slot, n) VALUES (?1, 'edit', ?2, 1) ON CONFLICT(uid, k, slot) DO UPDATE SET n = n + 1").bind(u.op, Math.floor(now / 60000)),
    env.DB.prepare("DELETE FROM chat_rate WHERE uid = ?1 AND k = 'edit' AND slot < ?2").bind(u.op, Math.floor((now - 60000) / 60000))]);
  return json({ ok: true, msg: chatMsg(await one(m.id)) });
}
// A direct chat with one user: there is one per pair, whoever opens it first.
async function chatOpen(u, env, b) {
  if (!(await chatbRate(env, u, 'open', CHATB_OPEN_PER_MIN))) return chatbBusy(); // CT73
  const to = typeof b.to === 'string' ? b.to : '', people = await chatPeople(env);
  if (!to || to === u.op || !Object.prototype.hasOwnProperty.call(people, to)) return fail(400, 'invalid_argument', 'This user is not on chat');
  const key = [u.op, to].sort().join('|'), now = Date.now(), add = who => env.DB.prepare('INSERT OR IGNORE INTO chat_members (chat, uid, at) SELECT id, ?1, ?2 FROM chat_rooms WHERE dkey = ?3').bind(who, now, key);
  const res = await env.DB.batch([env.DB.prepare(`INSERT OR IGNORE INTO chat_rooms (id, kind, dkey, by, at, ver, last) VALUES (?, 'd', ?, ?, ?, ${CHAT_NEXT}, 0)`).bind(chatNew(), key, u.op, now), add(u.op), add(to),
    env.DB.prepare('SELECT id FROM chat_rooms WHERE dkey = ?').bind(key)]);
  return json({ ok: true, c: res[3].results[0].id });
}
async function chatGroup(u, env, b) {
  const name = chatName(b.name), list = chatList(b.members, CHAT_GROUP), people = await chatPeople(env);
  if (!name) return fail(400, 'invalid_argument', 'Enter a group name (' + CHAT_NAME + ' letters at most, no < or >)');
  const mem = list && list.filter(x => x !== u.op);
  if (!mem || !mem.length || mem.length > CHAT_GROUP - 1 || mem.some(x => !Object.prototype.hasOwnProperty.call(people, x))) return fail(400, 'invalid_argument', 'Choose 1 to ' + (CHAT_GROUP - 1) + ' members who are on chat');
  const id = chatNew(), now = Date.now();
  // a few new groups a minute: each one lands in every member's list, so it must not be a way to flood people
  // (the maker's member row has the group's own time, also after leaving; the group's "by" moves on when the maker leaves)
  // CT74: counted and checked in one step (the count goes up with the check, so two groups at the same moment cannot both pass)
  if (!(await chatbRate(env, u, 'group', CHAT_GROUPS_PER_MIN))) return fail(429, 'rate_limited', 'Too many new groups in a short time. Wait a minute and try again.');
  await env.DB.batch([env.DB.prepare(`INSERT INTO chat_rooms (id, kind, name, by, at, ver, last) VALUES (?, 'g', ?, ?, ?, ${CHAT_NEXT}, 0)`).bind(id, name, u.op, now),
    env.DB.prepare('INSERT INTO chat_members (chat, uid, at) VALUES (?, ?, ?)').bind(id, u.op, now),
    env.DB.prepare('INSERT INTO chat_members (chat, uid, at) SELECT ?1, value, ?2 FROM json_each(?3)').bind(id, now + 1, JSON.stringify(mem))]);
  return json({ ok: true, c: id });
}
// Rename, add or remove members: the group's creator, or an app admin who is a member of it.
// F04-002: a group whose owner is paused or deleted goes to the next eligible member (the same rule as chatHeir), before the owner check.
const chatHeirIdle = (env, c) => env.DB.prepare("UPDATE chat_rooms SET by = COALESCE((SELECT uid FROM chat_members WHERE chat = ?1 AND gone = 0 ORDER BY " + CHAT_HEIR_RANK + " DESC, at, uid LIMIT 1), by) WHERE id = ?1 AND EXISTS (SELECT 1 FROM docs d WHERE d.col = 'ops' AND d.id = chat_rooms.by AND (d.deleted = 1 OR COALESCE(json_extract(d.data, '$.removed'), 0) != 0 OR COALESCE(json_extract(d.data, '$.active'), 1) IN (0, 'false')))").bind(c); // F18-007: a removed owner too
async function chatEdit(u, env, b) {
  let room = await chatRoom(env, u, b.c); if (!room) return chatGone();
  await chatHeirIdle(env, room.id).run(); room = await chatRoom(env, u, b.c) || room; // F04-002
  if (!(await chatbRate(env, u, 'gedit', CHATB_EDIT_PER_MIN))) return chatbBusy(); // CT73 (F18-010: its own key, so group changes do not use up the message-edit limit)
  if (room.kind !== 'g') return fail(400, 'invalid_argument', 'Only a group can be changed');
  if (room.by !== u.op && u.level !== 'admin') return fail(403, 'permission_denied', 'Only the person who made the group, or an admin in it, can change it');
  const add = b.add == null ? [] : chatList(b.add, CHAT_GROUP), rem = b.remove == null ? [] : chatList(b.remove, CHAT_GROUP), now = Date.now();
  if (b.hist != null && typeof b.hist !== 'boolean') return fail(400, 'invalid_argument', 'Bad request'); // chat h: hist = true: "Show them the earlier messages"; left out = not shown
  if (!add || !rem) return fail(400, 'invalid_argument', 'Bad member list');
  if (rem.includes(u.op)) return fail(400, 'invalid_argument', 'To go out of the group yourself, use Leave group');
  let name = null; if (b.name != null) { name = chatName(b.name); if (!name) return fail(400, 'invalid_argument', 'Enter a group name (' + CHAT_NAME + ' letters at most, no < or >)'); }
  if (add.length) { const people = await chatPeople(env); if (add.some(x => !Object.prototype.hasOwnProperty.call(people, x))) return fail(400, 'invalid_argument', 'Choose members who are on chat');
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_members WHERE chat = ?1 AND gone = 0 AND uid NOT IN (SELECT value FROM json_each(?2))').bind(room.id, JSON.stringify([...add, ...rem])).first(); // CT72: the members who are removed in this change do not count
    if (n.n + add.length > CHAT_GROUP) return fail(400, 'invalid_argument', 'A group can have ' + CHAT_GROUP + ' members at most'); }
  if (!add.length && !rem.length && name == null) return json({ ok: true });
  const st = [chatBump(env, room.id)];
  if (name != null) st.push(env.DB.prepare('UPDATE chat_rooms SET name = ? WHERE id = ?').bind(name, room.id));
  // someone added (again) starts as "read up to now": the older messages are there to read, but are not counted as unread
  if (add.length) st.push(...chatHAdd(env, room.id, JSON.stringify(add), b.hist === true)); // chat h: which earlier messages stay hidden from them
  if (add.length) st.push(env.DB.prepare('INSERT INTO chat_members (chat, uid, at, seen, gone) SELECT ?1, value, ?2, (SELECT last FROM chat_rooms WHERE id = ?1), 0 FROM json_each(?3) WHERE true ON CONFLICT(chat, uid) DO UPDATE SET at = CASE WHEN gone > 0 THEN excluded.at ELSE at END, seen = CASE WHEN gone > 0 THEN excluded.seen ELSE seen END, gone = 0').bind(room.id, now, JSON.stringify(add)));
  if (rem.length) st.push(chatHLeft(env, room.id, JSON.stringify(rem.filter(x => !add.includes(x)))), env.DB.prepare('UPDATE chat_members SET gone = (SELECT ver FROM chat_rooms WHERE id = ?1) WHERE chat = ?1 AND gone = 0 AND uid IN (SELECT value FROM json_each(?2))').bind(room.id, JSON.stringify(rem.filter(x => !add.includes(x)))), chatHeir(env, room.id), ...chatVotesGone(env, room.id, JSON.stringify(rem.filter(x => !add.includes(x)))));
  await env.DB.batch(st);
  if (rem.length) await chatEGoneSafe(env, room.id, rem.filter(x => !add.includes(x)));
  return json({ ok: true });
}
async function chatLeave(u, env, b) {
  const room = await chatRoom(env, u, b.c); if (!room) return chatGone();
  if (room.kind !== 'g') return fail(400, 'invalid_argument', 'Only a group can be left');
  await env.DB.batch([chatBump(env, room.id), chatHLeft(env, room.id, JSON.stringify([u.op])), env.DB.prepare('UPDATE chat_members SET gone = (SELECT ver FROM chat_rooms WHERE id = ?1) WHERE chat = ?1 AND uid = ?2 AND gone = 0').bind(room.id, u.op), chatHeir(env, room.id), ...chatVotesGone(env, room.id, JSON.stringify([u.op]))]);
  await chatEGoneSafe(env, room.id, [u.op]);
  return json({ ok: true });
}
// Owner decision (admin chooses): an admin changes the owner of a group at any time, from Group info. The admin must be in the group.
async function chatOwner(u, env, b) {
  if (u.level !== 'admin') return fail(403, 'permission_denied', 'Only an admin can change the owner of a group');
  const room = await chatRoom(env, u, b.c); if (!room) return chatGone();
  if (room.kind !== 'g') return fail(400, 'invalid_argument', 'Only a group can have an owner');
  const to = typeof b.to === 'string' ? b.to : '';
  if (!to || !(await chatcMember(env, room.id, to))) return fail(400, 'invalid_argument', 'Choose someone who is in this group and can sign in');
  await env.DB.batch([chatBump(env, room.id), env.DB.prepare('UPDATE chat_rooms SET by = ? WHERE id = ?').bind(to, room.id)]);
  return json({ ok: true });
}
// Owner decision (admin chooses): an admin who pauses or removes a user who owns a group must choose the group's new owner in the same save.
// Refused (owner_needed, with the groups and their members to choose from) until each such group has an owner chosen from its members who can sign in.
// A group with no other member who can sign in needs no choice. Returns { err, st }: err = the answer to send, st = the statements to add to the save.
const chatOwnerGone = d => !d || !!d.removed || d.active === false || d.active === 0 || d.active === 'false';
async function chatOwnerSave(env, u, ops, O, picks) {
  const gone = ops.filter(o => o.col === 'ops' && !o.same && O('ops|' + o.id) && !chatOwnerGone(O('ops|' + o.id)) && (o.del || chatOwnerGone(o.data))).map(o => o.id);
  if (!gone.length) return { st: [] };
  const { results: groups } = await env.DB.prepare("SELECT id, name, by FROM chat_rooms WHERE kind = 'g' AND by IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(gone)).all();
  const st = [], need = [], ov = new Map(ops.filter(o => o.col === 'ops').map(o => [o.id, o]));
  for (const g of groups) {
    const { results: mem } = await env.DB.prepare("SELECT m.uid AS id, d.data AS data, d.deleted AS deleted FROM chat_members m LEFT JOIN docs d ON d.col = 'ops' AND d.id = m.uid WHERE m.chat = ?1 AND m.gone = 0 ORDER BY m.at, m.uid").bind(g.id).all();
    const cands = [];
    for (const m of mem) {
      if (gone.includes(m.id) || !ID_RE.test(m.id)) continue;
      let d = null; const o = ov.get(m.id);
      if (o) d = o.del ? null : o.data; else if (!m.deleted && m.data) { try { d = JSON.parse(m.data); } catch (e) { d = null; } }
      if (d && !chatOwnerGone(d)) cands.push({ id: m.id, name: String(d.name || '') });
    }
    if (!cands.length) continue;
    const pick = picks && typeof picks[g.id] === 'string' ? picks[g.id] : '';
    if (cands.some(c => c.id === pick)) st.push(chatBump(env, g.id), env.DB.prepare('UPDATE chat_rooms SET by = ? WHERE id = ?').bind(pick, g.id));
    else need.push({ id: g.id, name: g.name, members: cands });
  }
  if (need.length) return { err: json({ error: { code: 'owner_needed', message: 'Choose a new owner for each group this user looks after: from its members.', groups: need } }, 400), st: [] };
  return { st };
}
// More routes: CHAT_GET.name = async (u, env, url, parts) => Response for GET /api/chat/name[/...]; CHAT_POST.name = async (u, env, body) => Response.
// Each must call chatRoom() / chatOfMsg() itself before it reads or changes anything of a chat.
const CHAT_WRITE = new Set(['send', 'open', 'group', 'edit', 'msgedit', 'del', 'react', 'pin', 'fwd', 'task', 'taskset', 'pollnew', 'vote', 'pollclose', 'dann', 'owner']); // writes that need the chat 'a' (add) right; read, leave, emute and typing stay open to a view-only role
const CHAT_GET = {}, CHAT_POST = { send: chatSend, read: chatRead, del: chatDel, open: chatOpen, group: chatGroup, edit: chatEdit, msgedit: chatMsgEdit, leave: chatLeave, owner: chatOwner };
// ---- chat a: files and voice notes ----
// A file or a voice note is a message of kind 'file' / 'voice'. Its bytes are kept as base64 text in chat_files, cut into pieces of
// 1,000,000 letters (a D1 row holds 2 MB at most), under a random file id (fid) that only the message's meta knows.
// A device never asks by fid: GET /api/chat/file/<message id> checks membership of that message's chat (chatOfMsg) first.
// The answer is always "a file to save" (octet-stream, attachment, nosniff, sandbox): nothing uploaded is ever shown as a page by the browser.
const CHATA_MAX = 3_000_000, CHATA_VOICE_MAX = 1_000_000, CHATA_VOICE_S = 120, CHATA_PIECE = 1_000_000, CHATA_PER_MIN = 5, CHATA_PER_DAY = 100;
// file endings that are accepted, and how such a file must begin where that is known (P = zip, O = old Office, else the letters)
const CHATA_EXT = { pdf: '%PDF', xlsx: 'P', docx: 'P', pptx: 'P', odt: 'P', ods: 'P', odp: 'P', zip: 'P', xls: 'O', doc: 'O', ppt: 'O', csv: '', txt: '', rtf: '{\\rt', jpg: '\xff\xd8', jpeg: '\xff\xd8', png: '\x89PNG', webp: 'RIFF' };
// CT60: a text file has no NUL or other control bytes; an Office file (OOXML) holds its [Content_Types].xml entry, an OpenDocument file its mimetype entry
const CHATA_BODY = { csv: 'text', txt: 'text', xlsx: 'ooxml', docx: 'ooxml', pptx: 'ooxml', odt: 'odf', ods: 'odf', odp: 'odf' };
const chataBodyOk = (ext, data) => { const k = Object.prototype.hasOwnProperty.call(CHATA_BODY, ext) ? CHATA_BODY[ext] : null; if (!k) return true; const bin = atob(data);
  if (k === 'text') { // F17-005: a UTF-16 text file (Notepad 'Unicode') has a byte order mark and NUL bytes: check its characters instead
    if (bin.length >= 2 && ((bin.charCodeAt(0) === 0xff && bin.charCodeAt(1) === 0xfe) || (bin.charCodeAt(0) === 0xfe && bin.charCodeAt(1) === 0xff))) {
      const be = bin.charCodeAt(0) === 0xfe; if ((bin.length - 2) % 2) return false;
      for (let i = 2; i < bin.length; i += 2) { const c = be ? (bin.charCodeAt(i) << 8) | bin.charCodeAt(i + 1) : (bin.charCodeAt(i + 1) << 8) | bin.charCodeAt(i); if (c < 0x20 && c !== 9 && c !== 10 && c !== 13) return false; }
      return true; }
    return !/[\x00-\x08\x0b\x0e-\x1f]/.test(bin); }
  if (k === 'ooxml') return bin.includes('[Content_Types].xml');
  return bin.includes('mimetype') && bin.includes('application/vnd.oasis.opendocument.'); };
const CHATA_AUDIO = { 'audio/webm': '\x1a\x45\xdf\xa3', 'audio/ogg': 'OggS', 'audio/mp4': 'ftyp' };
// CT6: the major brands an MP4 voice note may have (audio, or the generic ones). Not QuickTime (qt  ), HEIF (heic, mif1) or AVIF: those are not voice notes.
const CHATA_MP4_AUDIO = ['M4A ', 'M4B ', 'mp41', 'mp42', 'isom', 'iso2'];
const chataName = v => { let s = typeof v === 'string' ? v.normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+/, '').trim() : ''; const ext = (s.match(/\.([A-Za-z0-9]{1,5})$/) || [])[1] || '';
  if (s.length > 120) s = ext ? s.slice(0, 120 - ext.length - 1).replace(/[\s.]+$/, '') + '.' + ext : s.slice(0, 120).replace(/[\s.]+$/, ''); // CT51: a cut name does not end in a dot (no 'name..pdf')
  return { name: s, ext: ext.toLowerCase() }; };
const chataHead = b64 => { try { return atob(b64.slice(0, 24)); } catch (e) { return ''; } };
async function chataStore(u, env, room, b, kind) {
  const f = b.meta && typeof b.meta === 'object' && !Array.isArray(b.meta) ? b.meta : null, data = f && f.data;
  if (typeof data !== 'string' || !data) return { err: 'No file was sent' };
  const max = kind === 'voice' ? CHATA_VOICE_MAX : CHATA_MAX, pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0, size = data.length / 4 * 3 - pad;
  if (data.length > Math.ceil(max / 3) * 4) return { err: kind === 'voice' ? 'The voice note is too long' : 'The file is too large (3 MB at most)' };
  if (data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || size < 1) return { err: 'The file was not accepted' };
  const head = chataHead(data); let meta, text;
  if (kind === 'voice') {
    const mime = String(f.mime || '').split(';')[0].trim().toLowerCase(), sig = CHATA_AUDIO[Object.prototype.hasOwnProperty.call(CHATA_AUDIO, mime) ? mime : ''], dur = Math.round(+f.dur);
    if (!sig || !(mime === 'audio/mp4' ? head.slice(4, 8) === sig && CHATA_MP4_AUDIO.includes(head.slice(8, 12)) : head.startsWith(sig))) return { err: 'This recording cannot be used' };
    if (!(dur >= 1 && dur <= CHATA_VOICE_S + 2)) return { err: 'A voice note can be ' + CHATA_VOICE_S / 60 + ' minutes at most' };
    meta = { size, dur: Math.min(dur, CHATA_VOICE_S), mime }; text = '';
  } else {
    const { name, ext } = chataName(f.name), sig = Object.prototype.hasOwnProperty.call(CHATA_EXT, ext) ? CHATA_EXT[ext] : null;
    if (!name || sig == null) return { err: 'This kind of file cannot be sent. Allowed: PDF, Excel, CSV, Word, PowerPoint, text, ZIP and photos.' };
    if (sig && !head.startsWith(sig === 'P' ? 'PK' : sig === 'O' ? '\xd0\xcf\x11\xe0' : sig)) return { err: 'The file is not a real .' + ext + ' file' };
    if (ext === 'webp' && head.slice(8, 12) !== 'WEBP') return { err: 'The file is not a real .webp file' }; // CT6: RIFF alone is also WAV or AVI
    if (!chataBodyOk(ext, data)) return { err: 'The file is not a real .' + ext + ' file' }; // CT60: a ZIP is not an Excel or Word file; a binary is not a text file
    meta = { name, ext, size }; text = typeof b.text === 'string' ? b.text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
    if (text.length > CHAT_TEXT) return { err: 'The message is too long' };
    text = text || name; // without a caption the name is the message's text (the chat list shows it)
  }
  // limits per user (checked before anything is stored): files in a minute and in a day, and the message limit of the chat itself
  const now = Date.now(), c = await env.DB.prepare("SELECT SUM(at > ?2) AS m, SUM(at > ?2 AND kind IN ('file','voice')) AS fm, SUM(kind IN ('file','voice')) AS fd FROM chat_msgs WHERE uid = ?1 AND at > ?3").bind(u.op, now - 60000, now - 86400000).first();
  if ((c.m || 0) >= CHAT_PER_MIN || (c.fm || 0) >= CHATA_PER_MIN) return { err: 'Too many files in a short time. Wait a minute and try again.' };
  if ((c.fd || 0) >= CHATA_PER_DAY) return { err: 'You have sent ' + CHATA_PER_DAY + ' files today. Try again tomorrow.' };
  if (b.re != null && !(await chatReOk(env, u, room.id, b.re, true))) return { err: 'The message you reply to is not in this chat' }; // F01-002: a deleted message cannot be answered, checked before any bytes are kept
  const fid = chatNew();
  // pieces that no message points to (a send that failed half way, a deleted message) are cleared, an hour old at least
  await env.DB.prepare("DELETE FROM chat_files WHERE at < ? AND NOT EXISTS (SELECT 1 FROM chat_msgs m WHERE m.kind IN ('file','voice') AND json_extract(m.meta,'$.fid') = chat_files.fid)").bind(now - 3600000).run();
  // CT59: all pieces go in one batch (all or nothing). The first piece is saved only while the upload limits hold, counted on the pieces themselves
  // (so two uploads at the same moment cannot both pass); the other pieces are saved only when the first one is there.
  const gate = `(SELECT COUNT(DISTINCT fid) FROM chat_files WHERE uid = ?3 AND n = 0 AND at > ?4 - 60000) < ${CHATA_PER_MIN} AND (SELECT COUNT(DISTINCT fid) FROM chat_files WHERE uid = ?3 AND n = 0 AND at > ?4 - 86400000) < ${CHATA_PER_DAY}`;
  const st = [env.DB.prepare(`INSERT INTO chat_files (fid, n, chat, uid, at, data) SELECT ?1, 0, ?2, ?3, ?4, ?5 WHERE ${gate}`).bind(fid, room.id, u.op, now, data.slice(0, CHATA_PIECE))];
  for (let n = 1; n * CHATA_PIECE < data.length; n++) st.push(env.DB.prepare('INSERT INTO chat_files (fid, n, chat, uid, at, data) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM chat_files WHERE fid = ?1 AND n = 0)').bind(fid, n, room.id, u.op, now, data.slice(n * CHATA_PIECE, (n + 1) * CHATA_PIECE)));
  await env.DB.batch(st);
  if (!(await env.DB.prepare('SELECT 1 AS y FROM chat_files WHERE fid = ? AND n = 0').bind(fid).first())) return { err: 'Too many files in a short time. Wait a minute and try again.' };
  return { text, meta: { fid, ...meta } };
}
CHAT_KINDS.file = (u, env, room, b) => chataStore(u, env, room, b, 'file');
CHAT_KINDS.voice = (u, env, room, b) => chataStore(u, env, room, b, 'voice');
// The bytes of a file or voice note, for a member of the message's chat only.
CHAT_GET.file = async (u, env, url, parts) => {
  const x = await chatOfMsg(env, u, parts[2]);
  if (!x || x.m.del || (x.m.kind !== 'file' && x.m.kind !== 'voice')) return fail(404, 'not_found', 'File not found');
  const row = await env.DB.prepare('SELECT meta FROM chat_msgs WHERE id = ?').bind(x.m.id).first(), meta = chatMeta(row && row.meta), fid = meta && typeof meta.fid === 'string' && CHAT_ID.test(meta.fid) ? meta.fid : '';
  const out = []; let len = 0;
  for (let n = 0; fid && n < 8; n++) { const p = await env.DB.prepare('SELECT data FROM chat_files WHERE fid = ? AND n = ?').bind(fid, n).first(); if (!p) break; // one piece at a time: each answer from the database stays small
    const bin = Uint8Array.from(atob(p.data), ch => ch.charCodeAt(0)); out.push(bin); len += bin.length; if (p.data.length < CHATA_PIECE) break; }
  if (!len) return fail(404, 'not_found', 'File not found');
  if (typeof meta.size === 'number' && len !== meta.size) return fail(404, 'not_found', 'The file is incomplete and cannot be opened'); // CT58: a piece is missing: never a cut-off file with 200
  const all = new Uint8Array(len); let at = 0; for (const b of out) { all.set(b, at); at += b.length; }
  const name = x.m.kind === 'voice' ? 'voice-note.' + ({ 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' }[meta.mime] || 'bin') : chataName(meta.name).name || 'file';
  // V1: a PDF asked for with ?view=1 is shown inline in the app's viewer, never saved (same members-only check as above).
  // Not sandboxed, so the browser's PDF viewer can show it inside the app's frame; no script of the app runs in it.
  if (meta.ext === 'pdf' && x.m.kind === 'file' && new URL(url).searchParams.get('view') === '1') {
    return new Response(all, { headers: { ...SEC, 'content-type': 'application/pdf', 'content-disposition': "inline; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase()),
      'content-length': String(len), 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; frame-ancestors 'self'" } });
  }
  return new Response(all, { headers: { ...SEC, 'content-type': 'application/octet-stream', 'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase()),
    'content-length': String(len), 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } });
};
// Deleting a file or voice message removes its bytes at once (when no other message points to them).
{ const baseDel = CHAT_POST.del;
  CHAT_POST.del = async (u, env, b) => {
    const x = await chatOfMsg(env, u, b.id), row = x && !x.m.del && (x.m.kind === 'file' || x.m.kind === 'voice') ? await env.DB.prepare('SELECT meta FROM chat_msgs WHERE id = ?').bind(x.m.id).first() : null, fid = ((row && chatMeta(row.meta)) || {}).fid;
    const res = await baseDel(u, env, b);
    if (res.status === 200 && typeof fid === 'string' && CHAT_ID.test(fid)) await env.DB.prepare("DELETE FROM chat_files WHERE fid = ?1 AND NOT EXISTS (SELECT 1 FROM chat_msgs m WHERE m.kind IN ('file','voice') AND json_extract(m.meta,'$.fid') = ?1)").bind(fid).run();
    return res;
  }; }
// ---- end chat a ----
// ---- chat b: mentions, reactions, forward, pins ----
// Its own tables (schema-chat-b.sql): chat_reacts, chat_pins, chat_rate. Mentions and the "forwarded" mark are in the message's meta:
//   meta.at = [user ids], meta.all = 1 (everyone in the group), meta.fwd = 1. The device sends { meta: { at, all } } with a text message;
//   only that is read from it, and only members of the chat can be mentioned.
// CHAT_TEXT_META: checks run on a text message before it is saved: async (u, env, room, body, text) => ({ meta: {…} }) to add to its meta, ({ err }) to refuse, or nothing.
const CHAT_TEXT_META = [], CHAT_AT_END = '(?![\\p{L}\\p{M}\\p{N}_])'; // CT87
// F17-001/002: the mentions of an edited text: those whose name (and @all) is still in the new text; the others are dropped (same test as a new message)
const chatAtName = (nm, text) => new RegExp('(^|[\\s(])@' + nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + CHAT_AT_END, 'iu').test(text);
const chatEditMeta = async (env, chat, oldMeta, text) => { const old = chatMeta(oldMeta) || {}, at = Array.isArray(old.at) ? old.at : [], keep = {};
  if (at.length) { const { results } = await env.DB.prepare("SELECT m.uid, COALESCE(json_extract(d.data, '$.name'), '') AS name FROM chat_members m LEFT JOIN docs d ON d.col = 'ops' AND d.id = m.uid AND d.deleted = 0 WHERE m.chat = ?1 AND m.gone = 0 AND m.uid IN (SELECT value FROM json_each(?2))").bind(chat, JSON.stringify(at)).all();
    const ids = results.filter(r => String(r.name).trim() && chatAtName(String(r.name).trim(), text)).map(r => r.uid); if (ids.length) keep.at = ids; }
  if (old.all && new RegExp('(^|[\\s(])@all' + CHAT_AT_END, 'iu').test(text)) keep.all = 1;
  return JSON.stringify(keep); };
const CHATB_EDIT_PER_MIN = 30, CHATB_OPEN_PER_MIN = 60, CHATB_DSEARCH_PER_MIN = 120; // CT73
const CHATB_EMOJI = ['👍', '✅', '❤️', '😂', '🙏', '❗'], CHATB_PINS = 5, CHATB_AT = 20, CHATB_REACT_PER_MIN = 40, CHATB_PIN_PER_MIN = 20, CHATB_FWD_TO = 5, CHATB_RX_SPAN = 400;
// At most `max` of action k per user per minute: true = allowed (and counted).
// F02-006: a sliding minute: this minute's count plus the part of the last minute that is still in the last 60 seconds (not a clock minute,
// which let twice the limit through around the minute boundary).
async function chatbRate(env, u, k, max) {
  const now = Date.now(), slot = Math.floor(now / 60000);
  const res = await env.DB.batch([env.DB.prepare('DELETE FROM chat_rate WHERE uid = ? AND slot < ?').bind(u.op, slot - 2),
    env.DB.prepare('INSERT INTO chat_rate (uid, k, slot, n) VALUES (?, ?, ?, 1) ON CONFLICT(uid, k, slot) DO UPDATE SET n = n + 1 RETURNING n').bind(u.op, k, slot),
    env.DB.prepare('SELECT n FROM chat_rate WHERE uid = ? AND k = ? AND slot = ?').bind(u.op, k, slot - 1)]);
  const cur = (res[1].results[0] || {}).n || 1, prev = (res[2].results[0] || {}).n || 0;
  return cur + prev * (1 - (now % 60000) / 60000) <= max;
}
const chatbBusy = () => fail(429, 'rate_limited', 'Too many in a short time. Wait a minute and try again.');
// Who may pin or unpin: in a group the person who looks after it or an app admin in it (the rule of chatEdit); in a chat of two, either person.
const chatbBoss = (u, room) => room.kind !== 'g' || room.by === u.op || u.level === 'admin';
// Mentions of a text message.
CHAT_TEXT_META.push(async (u, env, room, b, text) => {
  const x = b.meta; if (x == null) return null;
  if (typeof x !== 'object' || Array.isArray(x)) return { err: 'Bad mention list' };
  const list = x.at == null ? [] : chatList(x.at, CHATB_AT), all = x.all ? 1 : 0;
  if (!list) return { err: 'Bad mention list (' + CHATB_AT + ' people at most)' };
  if (all && room.kind !== 'g') return { err: '@all works in a group only' };
  const at = list.filter(id => id !== u.op);
  if (at.length) { const { results } = await env.DB.prepare("SELECT m.uid, COALESCE(json_extract(d.data, '$.name'), '') AS name FROM chat_members m LEFT JOIN docs d ON d.col = 'ops' AND d.id = m.uid AND d.deleted = 0 WHERE m.chat = ?1 AND m.gone = 0 AND m.uid IN (SELECT value FROM json_each(?2))").bind(room.id, JSON.stringify(at)).all();
    if (results.length !== at.length) return { err: 'Only people in this chat can be mentioned' };
    // CT62: a mention is real only when the text really calls that person by name (no ghost mentions on plain text)
    // (the same rule as the app: '@' and the name, then a space or the end, the name not running on into more letters)
    for (const r of results) { const nm = String(r.name).trim(); if (!nm || !new RegExp('(^|[\\s(])@' + nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + CHAT_AT_END, 'iu').test(text)) return { err: 'Write the name of each person you mention in the message' }; } }
  if (all && !new RegExp('(^|[\\s(])@all' + CHAT_AT_END, 'iu').test(text)) return { err: 'Write @all in the message to use it' };
  return at.length || all ? { meta: { ...(at.length ? { at } : {}), ...(all ? { all: 1 } : {}) } } : null;
});
const chatbRx = rows => { const r = {}; for (const x of rows) { r[x.id] = r[x.id] || []; if (x.e != null) r[x.id].push([x.e, x.uid]); } return r; };
// Events: 'bx' for a chat of mine that changed and has pinned messages or unread messages that mention me (the pins, and how many mentions),
// 'brx' for the open chat (the reactions of its messages that changed: { message id: [[reaction, user id], …] }).
CHAT_EVENTS.push(async (u, env, { since, open, live }) => {
  if (!live.length) return [];
  const ids = JSON.stringify(live.map(r => r.id)), st = [
    env.DB.prepare('SELECT p.chat, p.msg, p.by, p.at, m.uid, m.kind, substr(m.body, 1, 140) AS body, m.img, ' + chatPrevMeta('m') + ' AS pm FROM chat_pins p JOIN chat_msgs m ON m.id = p.msg AND m.chat = p.chat AND m.del = 0 WHERE p.chat IN (SELECT value FROM json_each(?1)) AND ' + chatVis('m', '?2') + ' ORDER BY p.at DESC, p.msg DESC').bind(ids, u.op),
    env.DB.prepare(`SELECT m.chat, COUNT(*) AS n FROM chat_msgs m JOIN chat_members me ON me.chat = m.chat AND me.uid = ?1 AND me.gone = 0
      WHERE m.chat IN (SELECT value FROM json_each(?2)) AND m.id > me.seen AND m.del = 0 AND m.uid != ?1 AND m.kind = 'text' AND m.meta IS NOT NULL AND ${chatVis('m', '?1')}
      AND CASE WHEN json_valid(m.meta) THEN json_extract(m.meta, '$.all') = 1 OR EXISTS (SELECT 1 FROM json_each(m.meta, '$.at') WHERE value = ?1) ELSE 0 END GROUP BY m.chat`).bind(u.op, ids)];
  if (open && since > 0) st.push(env.DB.prepare('SELECT m.id, r.e, r.uid FROM chat_msgs m LEFT JOIN chat_reacts r ON r.msg = m.id WHERE m.id IN (SELECT x.id FROM chat_msgs x WHERE x.chat = ?1 AND x.ver > ?2 AND ' + chatVis('x', '?3') + ' ORDER BY x.id LIMIT 101) ORDER BY m.id, r.at, r.uid').bind(open, since, u.op));
  const [pins, at, rx] = await env.DB.batch(st), P = {}, A = {};
  pins.results.forEach(r => (P[r.chat] = P[r.chat] || []).push({ id: r.msg, u: r.uid, kind: r.kind || 'text', t: r.body || '', img: r.img ? 1 : 0, by: r.by, at: r.at, ...(r.pm ? { meta: chatMeta(r.pm) } : {}) }));
  at.results.forEach(r => A[r.chat] = r.n);
  const ev = live.filter(r => P[r.id] || A[r.id]).map(r => ({ k: 'bx', c: r.id, pins: P[r.id] || [], at: A[r.id] || 0 })); // a changed chat without a 'bx' has no pins and no mention
  if (rx && rx.results.length) ev.push({ k: 'brx', c: open, r: chatbRx(rx.results) });
  return ev;
});
// GET /api/chat/rx?c=<chat>&from=<message id>&to=<message id>: the reactions of the messages in that range of the chat.
CHAT_GET.rx = async (u, env, url) => {
  const room = await chatRoom(env, u, String(url.searchParams.get('c') || '')); if (!room) return chatGone();
  const from = chatInt(url.searchParams.get('from') || '0'), to = chatInt(url.searchParams.get('to') || '0');
  if (from < 0 || to < from) return fail(400, 'invalid_argument', 'Bad range');
  const { results } = await env.DB.prepare('SELECT msg AS id, e, uid FROM chat_reacts WHERE chat = ?1 AND msg >= ?2 AND msg <= ?3 AND msg IN (SELECT x.id FROM chat_msgs x WHERE x.chat = ?1 AND x.id >= ?2 AND x.id <= ?3 AND x.del = 0 AND ' + chatVis('x', '?5') + ' ORDER BY x.id DESC LIMIT ?4) ORDER BY msg, at, uid').bind(room.id, from, to, CHATB_RX_SPAN, u.op).all();
  const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_msgs x WHERE x.chat = ?1 AND x.id >= ?2 AND x.id <= ?3 AND x.del = 0 AND ' + chatVis('x', '?4')).bind(room.id, from, to, u.op).first(); // CT49
  return json({ c: room.id, r: chatbRx(results), more: (cnt ? cnt.n : 0) > CHATB_RX_SPAN });
};
// POST /api/chat/react { id, e }: put my reaction e on the message, or take it off when it is there.
CHAT_POST.react = async (u, env, b) => {
  const x = await chatOfMsg(env, u, b.id); if (!x || x.m.del) return fail(404, 'not_found', 'Message not found');
  if (typeof b.e !== 'string' || !CHATB_EMOJI.includes(b.e)) return fail(400, 'invalid_argument', 'Unknown reaction');
  if (!(await chatbRate(env, u, 'react', CHATB_REACT_PER_MIN))) return chatbBusy();
  const m = x.m, had = await env.DB.prepare('SELECT 1 AS y FROM chat_reacts WHERE msg = ? AND uid = ? AND e = ?').bind(m.id, u.op, b.e).first();
  const MEM = 'EXISTS (SELECT 1 FROM chat_members WHERE chat = chat_msgs.chat AND uid = ?2 AND gone = 0)'; // CT64: still a member at the moment of the write
  const res = await env.DB.batch([chatBump(env, m.chat),
    had ? env.DB.prepare('DELETE FROM chat_reacts WHERE msg = ?1 AND uid = ?2 AND e = ?3 AND EXISTS (SELECT 1 FROM chat_members WHERE chat = chat_reacts.chat AND uid = ?2 AND gone = 0)').bind(m.id, u.op, b.e)
      : env.DB.prepare(`INSERT OR IGNORE INTO chat_reacts (msg, uid, e, chat, at) SELECT id, ?2, ?3, chat, ?4 FROM chat_msgs WHERE id = ?1 AND del = 0 AND ${MEM}`).bind(m.id, u.op, b.e, Date.now()),
    env.DB.prepare('UPDATE chat_msgs SET ver = (SELECT ver FROM chat_rooms WHERE id = ?1) WHERE id = ?2').bind(m.chat, m.id), // the message changed: the devices that have the chat open hear of it
    env.DB.prepare('SELECT msg AS id, e, uid FROM chat_reacts WHERE msg = ? ORDER BY at, uid').bind(m.id)]);
  return json({ ok: true, on: !had, r: chatbRx(res[3].results)[m.id] || [] });
};
// POST /api/chat/pin { id, on }: pin or unpin a message (CHATB_PINS per chat at most).
CHAT_POST.pin = async (u, env, b) => {
  const x = await chatOfMsg(env, u, b.id); if (!x) return fail(404, 'not_found', 'Message not found');
  const { m, room } = x; // F02-005: the flag is a real boolean (or 0 / 1); anything else is refused, not read as pin
  if (b.on !== undefined && b.on !== true && b.on !== false && b.on !== 0 && b.on !== 1) return fail(400, 'invalid_argument', 'Bad request');
  const on = b.on !== false && b.on !== 0;
  if (!chatbBoss(u, room)) return fail(403, 'permission_denied', 'Only the person who looks after the group, or an admin in it, can pin messages');
  if (on && m.del) return fail(404, 'not_found', 'Message not found');
  if (!(await chatbRate(env, u, 'pin', CHATB_PIN_PER_MIN))) return chatbBusy();
  const had = await env.DB.prepare('SELECT 1 AS y FROM chat_pins WHERE chat = ? AND msg = ?').bind(room.id, m.id).first(); // CT26: a change that changes nothing bumps nothing
  if (!on) { if (had) await env.DB.batch([chatBump(env, room.id), env.DB.prepare('DELETE FROM chat_pins WHERE chat = ? AND msg = ?').bind(room.id, m.id)]); return json({ ok: true, on: false }); }
  if (had) return json({ ok: true, on: true });
  const res = await env.DB.batch([
    env.DB.prepare('DELETE FROM chat_pins WHERE chat = ?1 AND msg IN (SELECT id FROM chat_msgs WHERE chat = ?1 AND del = 1)').bind(room.id), // pins of messages deleted since
    env.DB.prepare('INSERT OR IGNORE INTO chat_pins (chat, msg, by, at) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM chat_pins p JOIN chat_msgs x ON x.id = p.msg WHERE p.chat = ?1 AND ' + chatVis('x', '?3') + ') < ?5 AND EXISTS (SELECT 1 FROM chat_members WHERE chat = ?1 AND uid = ?3 AND gone = 0)').bind(room.id, m.id, u.op, Date.now(), CHATB_PINS), // CT64
    env.DB.prepare(`UPDATE chat_rooms SET ver = ${CHAT_NEXT} WHERE id = ?1 AND EXISTS (SELECT 1 FROM chat_pins WHERE chat = ?1 AND msg = ?2)`).bind(room.id, m.id), // the bump only when the pin is there (the cap may have refused it)
    env.DB.prepare('SELECT 1 AS y FROM chat_pins WHERE chat = ? AND msg = ?').bind(room.id, m.id)]);
  if (!res[3].results.length) return fail(400, 'invalid_argument', 'A chat can have ' + CHATB_PINS + ' pinned messages at most. Unpin one first.');
  return json({ ok: true, on: true });
};
// Forwarding. A kind of message can be forwarded when it is in CHAT_FWD:
//   CHAT_FWD.kind = async (u, env, from, to) => ({ text, meta, img, st }) or ({ err: 'why not' })
//   from = { m: the message row (id, chat, uid, kind, img), room } (the user is a member of it), to = the chat it goes to (the user is a member of it).
//   text, meta: what the new message holds (meta gets fwd: 1). img: 1 when it has a photo in chat_imgs.
//   st: statements to run in the same batch, after the new message is there, that copy what the kind keeps outside the message
//   (a file, a voice note); in them the new message's id is (SELECT last FROM chat_rooms WHERE id = <to.id>).
// 'text' (with or without a photo) is built in: the photo is copied inside the database; mentions are not carried over.
const CHAT_FWD = {
  text: async (u, env, from, to) => { const r = await env.DB.prepare('SELECT body, img FROM chat_msgs WHERE id = ?').bind(from.m.id).first();
    const img = r && r.img && await env.DB.prepare('SELECT 1 AS y FROM chat_imgs WHERE msg = ?').bind(from.m.id).first() ? 1 : 0;
    if (!r || (!r.body && !img)) return { err: 'This message cannot be forwarded' };
    return { text: r.body || '', meta: null, img, st: img ? [env.DB.prepare('INSERT INTO chat_imgs (msg, chat, data) SELECT r.last, r.id, i.data FROM chat_rooms r, chat_imgs i WHERE r.id = ?1 AND i.msg = ?2').bind(to.id, from.m.id)] : [] }; }
};
// POST /api/chat/fwd { id, to: [chat ids], cid }: copy the message into other chats of mine (the server checks that I am in the chat it comes from and in each it goes to).
CHAT_POST.fwd = async (u, env, b) => {
  const x = await chatOfMsg(env, u, b.id); if (!x || x.m.del) return fail(404, 'not_found', 'Message not found');
  const F = Object.prototype.hasOwnProperty.call(CHAT_FWD, x.m.kind || 'text') ? CHAT_FWD[x.m.kind || 'text'] : null;
  if (!F) return fail(400, 'invalid_argument', 'This kind of message cannot be forwarded');
  const to = Array.isArray(b.to) && b.to.length >= 1 && b.to.length <= CHATB_FWD_TO && b.to.every(c => typeof c === 'string' && CHAT_ID.test(c)) ? [...new Set(b.to)] : null;
  if (!to) return fail(400, 'invalid_argument', 'Choose 1 to ' + CHATB_FWD_TO + ' chats');
  const rooms = []; for (const c of to) { const r = await chatRoom(env, u, c); if (!r) return chatGone(); rooms.push(r); }
  const cid = typeof b.cid === 'string' && /^[\w-]{8,40}$/.test(b.cid) ? b.cid : null, now = Date.now(), sent = [], todo = [];
  for (const room of rooms) { // sent before (weak signal, pressed again): not posted twice
    const had = cid ? await env.DB.prepare('SELECT id FROM chat_msgs WHERE chat = ? AND uid = ? AND cid = ? AND del = 0').bind(room.id, u.op, cid).first() : null;
    if (had) sent.push({ c: room.id, id: had.id }); else todo.push(room); }
  if (todo.length) {
    const c = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(img), 0) AS p FROM chat_msgs WHERE uid = ? AND at > ?').bind(u.op, now - 60000).first();
    if (c.n + todo.length > CHAT_PER_MIN || (x.m.img && c.p + todo.length > CHAT_IMG_PER_MIN)) return fail(429, 'rate_limited', 'Too many messages in a short time. Wait a minute and try again.');
    const st = [], at = [];
    for (const room of todo) {
      const r = await F(u, env, x, room); if (!r || r.err) return fail(400, 'invalid_argument', (r && r.err) || 'This message cannot be forwarded');
      const meta = JSON.stringify(r.meta == null ? { fwd: 1 } : typeof r.meta === 'object' && !Array.isArray(r.meta) ? { ...r.meta, fwd: 1 } : r.meta);
      if (meta.length > CHAT_META) return fail(413, 'too_large', 'The message is too large');
      st.push(chatBump(env, room.id),
        env.DB.prepare('INSERT INTO chat_msgs (chat, uid, at, body, img, re, ver, cid, kind, meta) VALUES (?1, ?2, ?3, ?4, ?5, NULL, (SELECT ver FROM chat_rooms WHERE id = ?1), ?6, ?7, ?8)').bind(room.id, u.op, now, String(r.text || '').slice(0, CHAT_TEXT), r.img ? 1 : 0, cid, x.m.kind || 'text', meta),
        env.DB.prepare('UPDATE chat_rooms SET last = (SELECT MAX(id) FROM chat_msgs WHERE chat = ?1) WHERE id = ?1').bind(room.id),
        env.DB.prepare('UPDATE chat_members SET seen = (SELECT last FROM chat_rooms WHERE id = ?1) WHERE chat = ?1 AND uid = ?2 AND NOT EXISTS (SELECT 1 FROM chat_msgs x WHERE x.chat = ?1 AND x.id > chat_members.seen AND x.uid != ?2 AND x.del = 0 AND ' + chatVis('x', '?2') + ')').bind(room.id, u.op), // a forward goes into a chat that is not open: what the others wrote there and I have not read stays unread
        ...(r.st || []), env.DB.prepare('SELECT id, last FROM chat_rooms WHERE id = ?').bind(room.id));
      at.push(st.length - 1);
    }
    let res; try { res = await env.DB.batch(st); }
    catch (e) { // the same forward arrived twice at the same moment (index chat_msgs_cid): nothing of this batch was saved; answer with what the other one saved
      const got = []; for (const room of cid ? rooms : []) { const had = await env.DB.prepare('SELECT id FROM chat_msgs WHERE chat = ? AND uid = ? AND cid = ? AND del = 0').bind(room.id, u.op, cid).first(); if (had) got.push({ c: room.id, id: had.id }); }
      if (got.length && got.length === rooms.length) return json({ ok: true, sent: got }); throw e; }
    at.forEach(i => { const r = res[i].results[0]; sent.push({ c: r.id, id: r.last }); });
  }
  return json({ ok: true, sent });
};
// ---- end chat b ----
// ---- chat c: tasks and polls ----
/* Tables: schema-chat-c.sql (chat_tasks, chat_votes, chat_c_rate). A task and a poll are each ONE chat message (kind 'task' / 'poll') drawn as a card;
   the task's or poll's id is that message's id. The message's meta always holds the card's present state (task: title, to, due, st, db, da;
   poll: q, opts, multi, closed, votes {user: [option numbers]}), written in the same database batch as the change and with the chat's new change
   number, so the built-in 'msg' event carries it to everyone who has the chat open. These kinds are NOT in CHAT_KINDS: /api/chat/send cannot make or
   forge one; they are made only by the routes below. Membership: chatRoom() / chatOfMsg() on every route; the task list joins chat_members (gone = 0),
   so leaving or being removed from a chat takes its tasks away at once. A card whose message was deleted by its sender is gone for everyone. */
const CHATC = { TITLE: 200, OPEN: 200, Q: 300, OPT: 100, OPTS: 10, ACTS: 60, LIST: 300, DONE: 50 };
const chatcText = (v, max) => { const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : ''; return s && s.length <= max ? s : ''; };
// A due date: '' / null = none (null), a real YYYY-MM-DD date, or false = not accepted.
const chatcDue = v => { if (v == null || v === '') return null; if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v < '2020-01-01' || v > '2099-12-31') return false;
  const d = new Date(v + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === v ? v : false; };
// Changes to a card (done, reopen, edit, vote, close): at most CHATC.ACTS a minute per user. One row per user, so the table does not grow.
async function chatcBusy(env, u) {
  const r = await env.DB.prepare('INSERT INTO chat_c_rate (uid, win, n) VALUES (?1, ?2, 1) ON CONFLICT(uid) DO UPDATE SET n = CASE WHEN win = excluded.win THEN n + 1 ELSE 1 END, win = excluded.win RETURNING n').bind(u.op, Math.floor(Date.now() / 60000)).first();
  return r && r.n > CHATC.ACTS ? fail(429, 'rate_limited', 'Too many changes in a short time. Wait a minute and try again.') : null;
}
const chatcCardOver = async (env, u, now) => ((await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_msgs WHERE uid = ? AND at > ?').bind(u.op, now - 60000).first()).n >= CHAT_PER_MIN);
// CT7: who may put a card of someone else in order (cancel or change a task, close a poll): in a group, an app admin who is in it, or the person who
// looks after the group (in an announcement chat: admins only). The same people who may remove a message or a member there.
const chatcKeeper = async (env, u, room) => !!room && room.kind === 'g' && (u.level === 'admin' || (room.by === u.op && !(await chatdAnn(env, u, room.id))));
const chatcOne = (env, u, id) => env.DB.prepare(CHAT_MSG('?2') + ' WHERE m.id = ?1').bind(id, u.op).first();
// CT8: the person must also be a user who can sign in now (not deleted, not deactivated): the same test as the rest of the app (active != 0)
const chatcMember = (env, c, uid) => typeof uid === 'string' && ID_RE.test(uid) ? env.DB.prepare("SELECT 1 AS y FROM chat_members m JOIN docs d ON d.col = 'ops' AND d.id = m.uid AND d.deleted = 0 AND COALESCE(json_extract(d.data, '$.active'), 1) != 0 AND COALESCE(json_extract(d.data, '$.removed'), 0) = 0 WHERE m.chat = ? AND m.uid = ? AND m.gone = 0").bind(c, uid).first() : null;
// Post a card as a message of the chat (the same steps and the same per-minute limit as a normal message). more(now) = the statements that save
// the card's own row; in them the new message's id is (SELECT last FROM chat_rooms WHERE id = <chat>).
async function chatcCard(u, env, room, b, kind, text, meta, more, guard = '1', refused = 'Too many messages in a short time. Wait a minute and try again.') {
  const cid = typeof b.cid === 'string' && /^[\w-]{8,40}$/.test(b.cid) ? b.cid : null;
  if (cid) { const had = await env.DB.prepare('SELECT id FROM chat_msgs WHERE chat = ? AND uid = ? AND cid = ?').bind(room.id, u.op, cid).first(); if (had) return json({ ok: true, msg: chatMsg(await chatcOne(env, u, had.id)) }); }
  let re = null;
  if (b.re != null) { re = await chatReOk(env, u, room.id, b.re, true); if (!re) return fail(400, 'invalid_argument', 'That message is not in this chat'); }
  const now = Date.now(), c = await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_msgs WHERE uid = ? AND at > ?').bind(u.op, now - 60000).first();
  if (c.n >= CHAT_PER_MIN) return fail(429, 'rate_limited', 'Too many messages in a short time. Wait a minute and try again.');
  let res; try { res = await env.DB.batch([chatBump(env, room.id),
    env.DB.prepare('INSERT INTO chat_msgs (chat, uid, at, body, img, re, ver, cid, kind, meta) SELECT ?1, ?2, ?3, ?4, 0, ?5, (SELECT ver FROM chat_rooms WHERE id = ?1), ?6, ?7, ?8 WHERE EXISTS (SELECT 1 FROM chat_members WHERE chat = ?1 AND uid = ?2 AND gone = 0) AND (SELECT COUNT(*) FROM chat_msgs WHERE uid = ?2 AND at > ?9 - 60000) < ' + CHAT_PER_MIN + ' AND ' + guard).bind(room.id, u.op, now, text, re, cid, kind, JSON.stringify(meta), now), // CT9: membership and the per-minute limit are checked in the save itself
    env.DB.prepare('UPDATE chat_rooms SET last = (SELECT MAX(id) FROM chat_msgs WHERE chat = ?1) WHERE id = ?1').bind(room.id),
    env.DB.prepare(CHAT_SENDER_SEEN).bind(room.id, u.op),
    ...more(now), env.DB.prepare('SELECT last FROM chat_rooms WHERE id = ?').bind(room.id)]); }
  catch (e) { // the same card arrived twice at the same moment (index chat_msgs_cid): nothing of this batch was saved; answer with the one that was
    const had = cid ? await env.DB.prepare('SELECT id FROM chat_msgs WHERE chat = ? AND uid = ? AND cid = ?').bind(room.id, u.op, cid).first() : null;
    if (had) return json({ ok: true, msg: chatMsg(await chatcOne(env, u, had.id)) });
    if (!(await chatRoom(env, u, room.id))) return chatGone(); // removed from the chat while the card was on its way
    if (await chatcCardOver(env, u, now)) return fail(429, 'rate_limited', 'Too many messages in a short time. Wait a minute and try again.');
    throw e; }
  const got = await chatcOne(env, u, res[res.length - 1].results[0].last);
  if (!got || got.uid !== u.op || got.at !== now) { // the card was not saved (membership or limit changed at that moment): say so, do not answer with another message
    if (!(await chatRoom(env, u, room.id))) return chatGone();
    const again = await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_msgs WHERE uid = ? AND at > ?').bind(u.op, now - 60000).first();
    return fail(429, 'rate_limited', again.n >= CHAT_PER_MIN ? 'Too many messages in a short time. Wait a minute and try again.' : refused); } // F03-002: the cap text only when the cap is the cause
  return json({ ok: true, msg: chatMsg(got) });
}
// The card's message takes the task's present state (and the chat's new change number), in the same batch as the change.
const TASK_MEM = 'EXISTS (SELECT 1 FROM chat_members WHERE chat = chat_tasks.chat AND uid = ?3 AND gone = 0)'; // CT64
const chatcTaskSync = (env, c, id) => env.DB.prepare("UPDATE chat_msgs SET body = (SELECT title FROM chat_tasks WHERE msg = ?1), meta = (SELECT json_object('title', title, 'to', to_uid, 'due', due, 'st', st, 'db', done_by, 'da', done_at, 'tk', (SELECT id FROM tasks WHERE source = 'chat:' || CAST(?1 AS INTEGER))) FROM chat_tasks WHERE msg = ?1), ver = (SELECT ver FROM chat_rooms WHERE id = ?2) WHERE id = ?1 AND del = 0").bind(id, c);
// fix-chat-task-link: a card made here is also a Tasks item (the link is tasks.source 'chat:' + the card's message id, no table; the card's meta 'tk' is the Tasks id). Each statement below runs in the same
// batch as the change it follows, and the Tasks side is written only when the card really changed (the state tests in each), so they never differ.
const chatTkNew = (env, c, uid, to, title, due, now, id) => { const at = "FROM chat_rooms WHERE id = ?1 AND EXISTS (SELECT 1 FROM chat_msgs x WHERE x.id = chat_rooms.last AND x.kind = 'task' AND x.uid = ?2 AND x.at = ?6)", a = [c, uid, to, title, due, now, id];
  return [env.DB.prepare(`INSERT INTO tasks (id, title, status, priority, due, due_time, project_id, by_uid, created_at, updated_at, done_at, repeat, description, source) SELECT ?7, ?4, 'todo', 'normal', COALESCE(?5, ''), '', NULL, ?2, ?6, ?6, NULL, 'never', '', 'chat:' || CAST(last AS INTEGER) ${at}`).bind(...a),
    env.DB.prepare(`INSERT INTO task_assignees (task_id, uid) SELECT ?7, ?3 ${at}`).bind(...a),
    env.DB.prepare(`INSERT INTO task_activity (task_id, uid, what, at) SELECT ?7, ?2, 'created in chat', ?6 ${at}`).bind(...a)]; };
// Chat -> Tasks: a card done or reopened in the chat (act 'done' / 'open'): the Tasks item takes the same state.
const chatTkState = (env, msg, act, now, uid) => { const done = act === 'done', cond = `EXISTS (SELECT 1 FROM chat_tasks c WHERE c.msg = ?1 AND c.st = '${done ? 'done' : 'open'}')`, link = "SELECT id FROM tasks WHERE source = 'chat:' || CAST(?1 AS INTEGER)";
  return [env.DB.prepare(`UPDATE tasks SET status = ${done ? "'done'" : "CASE WHEN status = 'done' THEN 'todo' ELSE status END"}, done_at = ${done ? '?2' : 'NULL'}, updated_at = ?2 WHERE id IN (${link}) AND ${cond}`).bind(msg, now),
    env.DB.prepare(`INSERT INTO task_activity (task_id, uid, what, at) SELECT id, ?3, '${done ? 'moved to Done in chat' : 'reopened in chat'}', ?2 FROM tasks WHERE source = 'chat:' || CAST(?1 AS INTEGER) AND ${cond}`).bind(msg, now, uid)]; };
// Chat -> Tasks: a card changed in the chat (title, date, person): the Tasks item takes the card's present values. toChg: the person changed (the Tasks item then has the card's person only).
const chatTkEdit = (env, msg, now, uid, toChg) => { const cond = "EXISTS (SELECT 1 FROM chat_tasks c WHERE c.msg = ?1 AND c.st = 'open')", link = "SELECT id FROM tasks WHERE source = 'chat:' || CAST(?1 AS INTEGER)", to = '(SELECT to_uid FROM chat_tasks WHERE msg = ?1)';
  const out = [env.DB.prepare(`UPDATE tasks SET title = (SELECT title FROM chat_tasks WHERE msg = ?1), due = (SELECT COALESCE(due, '') FROM chat_tasks WHERE msg = ?1), due_time = CASE WHEN (SELECT COALESCE(due, '') FROM chat_tasks WHERE msg = ?1) = '' THEN '' ELSE due_time END, updated_at = ?2 WHERE id IN (${link}) AND ${cond}`).bind(msg, now),
    env.DB.prepare(`INSERT INTO task_activity (task_id, uid, what, at) SELECT id, ?3, 'changed in chat', ?2 FROM tasks WHERE source = 'chat:' || CAST(?1 AS INTEGER) AND ${cond}`).bind(msg, now, uid)];
  if (toChg) out.push(env.DB.prepare(`DELETE FROM task_assignees WHERE task_id IN (${link}) AND uid != ${to} AND ${cond}`).bind(msg),
    env.DB.prepare(`INSERT OR IGNORE INTO task_assignees (task_id, uid) SELECT id, ${to} FROM tasks WHERE source = 'chat:' || CAST(?1 AS INTEGER) AND ${cond}`).bind(msg));
  return out; };
// Removes the Tasks item of a card (and what it keeps) when cond holds: the card is cancelled, or its message is deleted. The Tasks row goes last.
const chatTkTrace = (env, msg, uid, now) => env.DB.prepare("INSERT INTO task_deleted (task_id, title, by_uid, uid, at) SELECT id, title, by_uid, ?2, ?3 FROM tasks WHERE source = 'chat:' || CAST(?1 AS INTEGER) AND EXISTS (SELECT 1 FROM chat_tasks c WHERE c.msg = ?1 AND c.st = 'x')").bind(msg, uid, now); // F18-005: the record of a cancelled card's Tasks item (before it goes)
const chatTkDrop = (env, msg, cond) => ['task_items', 'task_comments', 'task_activity', 'task_assignees'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE task_id IN (SELECT id FROM tasks WHERE source = 'chat:' || CAST(?1 AS INTEGER) AND ${cond})`).bind(msg))
  .concat([env.DB.prepare(`DELETE FROM tasks WHERE id IN (SELECT id FROM tasks WHERE source = 'chat:' || CAST(?1 AS INTEGER) AND ${cond})`).bind(msg)]);
// Tasks -> chat: the card of a Tasks item made from a chat card (null for any other item).
const taskCardOf = (env, taskId) => env.DB.prepare("SELECT t.msg, t.chat, t.st, t.title, t.due, t.to_uid FROM tasks k JOIN chat_msgs x ON x.id = CAST(SUBSTR(k.source, 6) AS INTEGER) AND json_extract(x.meta, '$.tk') = k.id JOIN chat_tasks t ON t.msg = x.id WHERE k.id = ?1 AND k.source LIKE 'chat:%'").bind(taskId).first(); // the link is the item's source 'chat:<msg>' and the card's meta 'tk' (both must agree)
// New task: any member; the assignee must be a member of the same chat (yourself is fine). b.re = the message it was made from (shown as a quote).
async function chatcTaskNew(u, env, b) {
  const room = await chatRoom(env, u, b.c); if (!room) return chatGone();
  const title = chatcText(b.title, CHATC.TITLE), due = chatcDue(b.due);
  if (!title) return fail(400, 'invalid_argument', 'Write what is to be done (' + CHATC.TITLE + ' letters at most)');
  if (due === false) return fail(400, 'invalid_argument', 'Choose a real due date, or leave it empty');
  if (!(await chatcMember(env, room.id, b.to))) return fail(400, 'invalid_argument', 'Choose who does the task: someone who is in this chat');
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM chat_tasks t JOIN chat_msgs x ON x.id = t.msg AND x.del = 0 WHERE t.chat = ? AND t.st = 'open'").bind(room.id).first();
  if (n.n >= CHATC.OPEN) return fail(400, 'invalid_argument', 'This chat already has ' + CHATC.OPEN + ' open tasks. Finish or cancel some first.');
  // CT82: the cap is counted in the same save as the card (a card that would make the chat go over it is not saved)
  const capOk = `(SELECT COUNT(*) FROM chat_tasks t JOIN chat_msgs x ON x.id = t.msg AND x.del = 0 WHERE t.chat = ?1 AND t.st = 'open') < ${CHATC.OPEN}`;
  const tkId = taskNew(); // fix-chat-task-link: the card's Tasks item, made in the same batch (a failure refuses the card)
  return await chatcCard(u, env, room, b, 'task', title, { title, to: b.to, due, st: 'open', db: null, da: null, tk: tkId }, now => [
    env.DB.prepare("INSERT INTO chat_tasks (msg, chat, by, to_uid, title, due, st, at, ver) SELECT last, id, ?2, ?3, ?4, ?5, 'open', ?6, ver FROM chat_rooms WHERE id = ?1 AND EXISTS (SELECT 1 FROM chat_msgs x WHERE x.id = chat_rooms.last AND x.kind = 'task' AND x.uid = ?2 AND x.at = ?6)").bind(room.id, u.op, b.to, title, due, now),
    ...chatTkNew(env, room.id, u.op, b.to, title, due, now, tkId)], capOk, // F03-001: only for the card that was saved just now
    'This chat already has ' + CHATC.OPEN + ' open tasks. Finish or cancel some first.');
}
// Change a task. do: 'done' / 'open' (the assignee or the creator), 'edit' (title, to, due) / 'cancel' (the creator only).
async function chatcTaskSet(u, env, b) {
  const x = await chatOfMsg(env, u, b.id), t = x && x.m.kind === 'task' && !x.m.del ? await env.DB.prepare('SELECT msg, chat, by, to_uid, title, due, st FROM chat_tasks WHERE msg = ?').bind(x.m.id).first() : null;
  if (!t || t.st === 'x') return fail(404, 'not_found', 'Task not found');
  const act = String(b.do || ''), mine = t.by === u.op || await chatcKeeper(env, u, x.room), now = Date.now(); let st, toChg = false; // CT7
  const ver = '(SELECT ver FROM chat_rooms WHERE id = ?1)';
  if (act === 'done' || act === 'open') {
    if (!mine && t.to_uid !== u.op) return fail(403, 'permission_denied', 'Only the person the task is for, the person who gave it, or the group admin can mark it');
    if (t.st === act) return json({ ok: true, msg: chatMsg(await chatcOne(env, u, t.msg)) });
  if (act === 'open') { const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM chat_tasks t JOIN chat_msgs x ON x.id = t.msg AND x.del = 0 WHERE t.chat = ? AND t.st = 'open'").bind(t.chat).first(); if (n.n >= CHATC.OPEN) return fail(400, 'invalid_argument', 'This chat already has ' + CHATC.OPEN + ' open tasks. Finish or cancel some first.'); }
    // CT64: the write itself checks that the person is still in the chat (?3 = me)
    st = act === 'done' ? env.DB.prepare(`UPDATE chat_tasks SET st = 'done', done_by = ?3, done_at = ?4, ver = ${ver} WHERE msg = ?2 AND st = 'open' AND ${TASK_MEM}`).bind(t.chat, t.msg, u.op, now)
      : env.DB.prepare(`UPDATE chat_tasks SET st = 'open', done_by = NULL, done_at = NULL, ver = ${ver} WHERE msg = ?2 AND st = 'done' AND ${TASK_MEM} AND (SELECT COUNT(*) FROM chat_tasks t2 JOIN chat_msgs x ON x.id = t2.msg AND x.del = 0 WHERE t2.chat = ?1 AND t2.st = 'open') < ${CHATC.OPEN}`).bind(t.chat, t.msg, u.op);
  } else if (act === 'cancel') {
    if (!mine) return fail(403, 'permission_denied', 'Only the person who gave the task, or the group admin, can cancel it');
    st = env.DB.prepare(`UPDATE chat_tasks SET st = 'x', ver = ${ver} WHERE msg = ?2 AND st != 'x' AND ${TASK_MEM}`).bind(t.chat, t.msg, u.op);
  } else if (act === 'edit') {
    if (!mine) return fail(403, 'permission_denied', 'Only the person who gave the task, or the group admin, can change it');
    if (t.st !== 'open') return fail(400, 'invalid_argument', 'A finished task cannot be changed. Open it again first.');
    const title = b.title == null ? t.title : chatcText(b.title, CHATC.TITLE), due = b.due === undefined ? t.due : chatcDue(b.due), to = b.to == null ? t.to_uid : b.to;
    if (!title) return fail(400, 'invalid_argument', 'Write what is to be done (' + CHATC.TITLE + ' letters at most)');
    if (due === false) return fail(400, 'invalid_argument', 'Choose a real due date, or leave it empty');
    if (to !== t.to_uid && !(await chatcMember(env, t.chat, to))) return fail(400, 'invalid_argument', 'Choose who does the task: someone who is in this chat');
    // chat h: the card must not be one that is hidden from the person who is to do the task
    if (to !== t.to_uid && await env.DB.prepare('SELECT 1 AS y FROM chat_h_gap WHERE chat = ?1 AND uid = ?2 AND a < ?3 AND ?3 <= b').bind(t.chat, to, t.msg).first()) return fail(400, 'invalid_argument', 'This person cannot see this task: it was written when they were not in the chat. Make a new task for them.');
    if (title === t.title && due === t.due && to === t.to_uid) return json({ ok: true, msg: chatMsg(await chatcOne(env, u, t.msg)) });
    toChg = to !== t.to_uid;
    st = env.DB.prepare(`UPDATE chat_tasks SET title = ?3, due = ?4, to_uid = ?5, ver = ${ver} WHERE msg = ?2 AND st = 'open' AND ${TASK_MEM.replace('?3', '?6')}`).bind(t.chat, t.msg, title, due, to, u.op);
  } else return fail(400, 'invalid_argument', 'Unknown change');
  const busy = await chatcBusy(env, u); if (busy) return busy;
  // fix-chat-task-link: the card's Tasks item takes the same change, in the same batch
  const tks = act === 'cancel' ? [chatTkTrace(env, t.msg, u.op, now), ...chatTkDrop(env, t.msg, "EXISTS (SELECT 1 FROM chat_tasks c WHERE c.msg = ?1 AND c.st = 'x')")] : act === 'edit' ? chatTkEdit(env, t.msg, now, u.op, toChg) : chatTkState(env, t.msg, act, now, u.op);
  await env.DB.batch([chatBump(env, t.chat), st, chatcTaskSync(env, t.chat, t.msg), ...tks]);
  return json({ ok: true, msg: chatMsg(await chatcOne(env, u, t.msg)) });
}
// What a user may see of tasks: those given to them or by them, in chats they are a member of NOW, whose card was not deleted, not cancelled.
const CHATC_MINE = "FROM chat_tasks t JOIN chat_members m ON m.chat = t.chat AND m.uid = ?1 AND m.gone = 0 JOIN chat_msgs x ON x.id = t.msg AND x.del = 0 AND " + chatVis('x', '?1') + " WHERE (t.to_uid = ?1 OR t.by = ?1) AND t.st != 'x'";
// GET /api/chat/tasks: my tasks across all my chats (open ones, and the newest finished ones).
async function chatcTasks(u, env) {
  const cols = 'SELECT t.msg AS id, t.chat AS c, t.by, t.to_uid AS "to", t.title, t.due, t.st, t.at, t.done_by AS db, t.done_at AS da ';
  const [a, d] = await env.DB.batch([env.DB.prepare(cols + CHATC_MINE + " AND t.st = 'open' ORDER BY t.msg DESC LIMIT ?2").bind(u.op, CHATC.LIST + 1),
    env.DB.prepare(cols + CHATC_MINE + " AND t.st = 'done' ORDER BY t.done_at DESC LIMIT ?2").bind(u.op, CHATC.DONE + 1)]); // CT82: one more than the list shows, so that the answer can say the list was cut
  return json({ tasks: [...a.results.slice(0, CHATC.LIST), ...d.results.slice(0, CHATC.DONE)], more: a.results.length > CHATC.LIST || d.results.length > CHATC.DONE });
}
// Poll events: 'tasks' = how many open tasks are for me (n) and a mark that changes when my task list does (sig: the app then loads the list again);
// sent to a user who has, or ever had, a task (no task ever: no event). 'cmsg' = a task or poll card that changed in one of my chats that is not the
// open one (the open chat's cards come as 'msg' events).
CHAT_EVENTS.push(async (u, env, x) => {
  const ids = x.live.map(c => c.id).filter(id => id !== x.open), st = [env.DB.prepare(`SELECT COUNT(*) AS a, COALESCE(SUM(v), 0) AS c, COALESCE(SUM(v AND st = 'open' AND to_uid = ?1), 0) AS n, COALESCE(MAX(CASE WHEN v THEN ver END), 0) AS tv, COALESCE(SUM(CASE WHEN v THEN msg END), 0) AS s
    FROM (SELECT t.msg, t.st, t.to_uid, t.ver, (m.uid IS NOT NULL AND x.id IS NOT NULL AND t.st != 'x') AS v FROM chat_tasks t LEFT JOIN chat_members m ON m.chat = t.chat AND m.uid = ?1 AND m.gone = 0
      LEFT JOIN chat_msgs x ON x.id = t.msg AND x.del = 0 AND ${chatVis('x', '?1')} WHERE t.to_uid = ?1 OR t.by = ?1)`).bind(u.op)];
  if (x.since > 0 && ids.length) st.push(env.DB.prepare(CHAT_MSG('?3') + " WHERE m.chat IN (SELECT value FROM json_each(?1)) AND m.ver > ?2 AND m.kind IN ('task', 'poll') AND " + chatVis('m', '?3') + " ORDER BY m.id LIMIT 60").bind(JSON.stringify(ids), x.since, u.op));
  const res = await env.DB.batch(st), r = res[0].results[0]; // one trip to the database for both
  const ev = r.a || x.since > 0 ? [{ k: 'tasks', n: r.n, sig: r.c + '.' + r.tv + '.' + r.s }] : []; // since > 0: also with no task (any more), so a count on the device can go back to 0
  if (res[1]) res[1].results.forEach(m => ev.push({ k: 'cmsg', m: chatMsg(m) }));
  return ev;
});
// New poll: a question and 2 to 10 different options; multi = more than one option may be ticked.
async function chatcPollNew(u, env, b) {
  const room = await chatRoom(env, u, b.c); if (!room) return chatGone();
  const q = chatcText(b.q, CHATC.Q), opts = Array.isArray(b.opts) && b.opts.length <= CHATC.OPTS ? b.opts.map(o => chatcText(o, CHATC.OPT)) : null;
  if (!q) return fail(400, 'invalid_argument', 'Write the question (' + CHATC.Q + ' letters at most)');
  if (!opts || opts.length < 2 || opts.some(o => !o) || new Set(opts.map(o => o.toLowerCase())).size !== opts.length) return fail(400, 'invalid_argument', 'Give 2 to ' + CHATC.OPTS + ' different options (' + CHATC.OPT + ' letters each at most)');
  return await chatcCard(u, env, room, { cid: b.cid, re: b.re }, 'poll', q, { q, opts, multi: b.multi ? 1 : 0, closed: 0, votes: {} }, () => []);
}
const chatcPoll = async (env, u, id) => { const x = await chatOfMsg(env, u, id); if (!x || x.m.kind !== 'poll' || x.m.del) return null;
  const r = await env.DB.prepare('SELECT meta FROM chat_msgs WHERE id = ?').bind(x.m.id).first(), meta = chatMeta(r && r.meta); return meta && Array.isArray(meta.opts) ? { m: x.m, meta, room: x.room } : null; };
// Vote: b.opts = the option numbers I tick now (it replaces my earlier vote; [] takes my vote back). Not after the poll is closed.
async function chatcVote(u, env, b) {
  const p = await chatcPoll(env, u, b.id); if (!p) return fail(404, 'not_found', 'Poll not found');
  if (p.meta.closed) return fail(400, 'invalid_argument', 'This poll is closed');
  const o = Array.isArray(b.opts) && b.opts.length <= CHATC.OPTS && b.opts.every(i => Number.isInteger(i) && i >= 0 && i < p.meta.opts.length) ? [...new Set(b.opts)].sort((a, c) => a - c) : null;
  if (!o || (!p.meta.multi && o.length > 1)) return fail(400, 'invalid_argument', p.meta.multi ? 'Choose from the options of this poll' : 'Choose one option');
  const prev = await env.DB.prepare('SELECT opts FROM chat_votes WHERE msg = ? AND uid = ?').bind(p.m.id, u.op).first();
  if ((!o.length && !prev) || (o.length && prev && prev.opts === JSON.stringify(o))) return json({ ok: true, msg: chatMsg(await chatcOne(env, u, p.m.id)) }); // CT32: nothing changes, nothing is written, nobody is told
  const busy = await chatcBusy(env, u); if (busy) return busy;
  const open = "COALESCE(json_extract((SELECT meta FROM chat_msgs WHERE id = ?1 AND del = 0), '$.closed'), 1) = 0"; // checked again inside the batch: a vote cannot slip in after the close
  await env.DB.batch([chatBump(env, p.m.chat),
    o.length ? env.DB.prepare(`INSERT INTO chat_votes (msg, chat, uid, opts, at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE ${open} AND EXISTS (SELECT 1 FROM chat_members WHERE chat = ?2 AND uid = ?3 AND gone = 0) ON CONFLICT(msg, uid) DO UPDATE SET opts = excluded.opts, at = excluded.at`).bind(p.m.id, p.m.chat, u.op, JSON.stringify(o), Date.now())
      : env.DB.prepare(`DELETE FROM chat_votes WHERE msg = ?1 AND uid = ?2 AND ${open} AND EXISTS (SELECT 1 FROM chat_members WHERE chat = ?3 AND uid = ?2 AND gone = 0)`).bind(p.m.id, u.op, p.m.chat),
    env.DB.prepare("UPDATE chat_msgs SET meta = json_set(meta, '$.votes', json((SELECT COALESCE(json_group_object(uid, json(opts)), '{}') FROM chat_votes WHERE msg = ?1 AND uid IN (SELECT uid FROM chat_members WHERE chat = (SELECT chat FROM chat_msgs WHERE id = ?1) AND gone = 0)))), ver = (SELECT ver FROM chat_rooms WHERE id = (SELECT chat FROM chat_msgs WHERE id = ?1)) WHERE id = ?1 AND del = 0").bind(p.m.id)]); // CT63: a member who left or was removed no longer counts in the votes
  return json({ ok: true, msg: chatMsg(await chatcOne(env, u, p.m.id)) });
}
// Close: the person who made the poll. The result stays as it is; a closed poll is not opened again.
async function chatcPollClose(u, env, b) {
  const p = await chatcPoll(env, u, b.id); if (!p) return fail(404, 'not_found', 'Poll not found');
  if (p.m.uid !== u.op && !(await chatcKeeper(env, u, p.room))) return fail(403, 'permission_denied', 'Only the person who made the poll, or the group admin, can close it'); // CT7
  if (!p.meta.closed) { const busy = await chatcBusy(env, u); if (busy) return busy; } // F03-003
  if (!p.meta.closed) await env.DB.batch([chatBump(env, p.m.chat), env.DB.prepare("UPDATE chat_msgs SET meta = json_set(meta, '$.closed', 1), ver = (SELECT ver FROM chat_rooms WHERE id = ?2) WHERE id = ?1 AND del = 0").bind(p.m.id, p.m.chat)]);
  return json({ ok: true, msg: chatMsg(await chatcOne(env, u, p.m.id)) });
}
CHAT_GET.tasks = chatcTasks;
Object.assign(CHAT_POST, { task: chatcTaskNew, taskset: chatcTaskSet, pollnew: chatcPollNew, vote: chatcVote, pollclose: chatcPollClose });
// ---- end chat c ----
// ---- chat d: ERP links, announcements, message search ----
/* 1. ERP links (kind 'dlink'): a card that points at a record of the app. It carries ONLY the record's type and its code / number
      (no party, price or quantity), read from the record on the server, and only when the SENDER may see that record.
      The receiver's own rights decide when it is opened (the app opens it from what that user's device holds).
   2. Announcements: a group (kind 'g') with a row in chat_ann. Only app admins and the chat's own admin (chat_rooms.by) post;
      the others read. evr = 1: for everyone, every user with the chat right is a member (also users made later) and no one can leave.
   3. Search: GET /api/chat/dsearch?q=…&before=… looks in the text of the messages of MY chats only (the membership test is in the query). */
const CHATD_TXN = { in: 'Inward', out: 'Dispatch', sret: 'Sales return', pret: 'Purchase return', tr: 'Transfer', dmg: 'Damage', conv: 'SKU change', adj: 'Adjustment' };
const CHATD_SKU_SCR = ['overview', 'scan', 'catalog', 'ledger'], CHATD_CODE = 40;
const chatdCode = v => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, CHATD_CODE);
CHAT_KINDS.dlink = async (u, env, room, b) => {
  const x = b.meta, no = { err: 'You do not have access to this record, or it does not exist' };
  if (!x || typeof x !== 'object' || Array.isArray(x)) return { err: 'Bad link' };
  const t = typeof x.t === 'string' ? x.t : '';
  if (!['txn', 'so', 'po', 'sku', 'pc'].includes(t)) return { err: 'Bad link' };
  if (edpOnly(u)) return no; // an EDP-only user has no stock data: no card can be made, so no code can be asked for through one
  const seeSku = CHATD_SKU_SCR.some(k => has(u, k, 'v'));
  if (t === 'pc') { // a piece: its number and the code printed on its label (both from the sender's device; pieces have no record of their own)
    const n = chatInt(x.id), code = typeof x.n === 'string' ? x.n.toUpperCase() : '', m = /^[A-Z]{1,8}0*(\d{1,9})$/.exec(code);
    if (!seeSku || !canRead(u, 'txns')) return no;
    if (!(n > 0 && n <= 999999999) || !m || +m[1] !== n || code.length > 20) return { err: 'Bad link' };
    // CT12: piece numbers come only from the server's counter, and labels start with the shop's letters (Stock settings; older letters still read)
    const [top, st] = await env.DB.batch([env.DB.prepare("SELECT v FROM counters WHERE k = 'piece'"), env.DB.prepare("SELECT json_extract(data, '$.aging.pre') AS pre, json_extract(data, '$.aging.oldPre') AS old FROM docs WHERE col = 'settings' AND id = 'main' AND deleted = 0")]);
    const sr = st.results[0] || {}, pre = String(sr.pre || 'EE').toUpperCase().replace(/[^A-Z]/g, '') || 'EE'; let old = []; try { old = JSON.parse(sr.old || '[]'); } catch (e) {}
    if (!top.results[0] || n > top.results[0].v || ![pre, ...(Array.isArray(old) ? old.map(String) : [])].includes(code.replace(/\d+$/, ''))) return no;
    return { text: 'Piece ' + code, meta: { t, id: n, n: code } };
  }
  const id = typeof x.id === 'string' ? x.id : '', col = t === 'txn' ? 'txns' : t === 'sku' ? 'products' : t;
  if (!ID_RE.test(id)) return { err: 'Bad link' };
  if (!canRead(u, col)) return no;
  const r = await env.DB.prepare('SELECT data FROM docs WHERE col = ? AND id = ? AND deleted = 0').bind(col, id).first();
  let o = null; try { o = r && JSON.parse(r.data); } catch (e) {}
  if (!o || typeof o !== 'object') return no;
  if (t === 'txn') {
    const ty = String(o.type || '');
    if (!Object.prototype.hasOwnProperty.call(CHATD_TXN, ty) || !has(u, ty, 'v') || (u.facs && !facsTouch(u, r.data))) return no;
    const n = chatdCode(o.no); if (!n) return no;
    return { text: CHATD_TXN[ty] + ' ' + n, meta: { t, id, ty, n } };
  }
  if (t === 'so' || t === 'po') {
    if (!has(u, t, 'v')) return no;
    const ofs = Array.isArray(o.facs) ? o.facs.map(String) : []; if (u.facs && ofs.length && !ofs.some(f => u.facs.includes(f))) return no; // CT3: an order in none of my facilities is not linked
    const n = chatdCode(o.no); if (!n) return no;
    return { text: (t === 'so' ? 'Sales order ' : 'Purchase order ') + n, meta: { t, id, n } };
  }
  // a SKU: a product and one of its sizes
  const s = typeof x.s === 'string' ? x.s : '';
  if (!seeSku || !s || s.length > 40 || !Array.isArray(o.sizes) || !o.sizes.map(String).includes(s)) return no;
  const n = chatdCode((o.skuS && typeof o.skuS === 'object' && o.skuS[s]) || String(o.code || '?') + '_' + s); if (!n) return no;
  return { text: 'SKU ' + n, meta: { t, id, s, n } };
};

// The announcement row of a chat, only for a member of it: { by, evr } or null (not an announcement chat, or not my chat).
const chatdAnn = (env, u, c) => typeof c === 'string' && CHAT_ID.test(c) ? env.DB.prepare('SELECT r.by, a.evr FROM chat_ann a JOIN chat_rooms r ON r.id = a.chat JOIN chat_members m ON m.chat = a.chat AND m.uid = ?2 AND m.gone = 0 WHERE a.chat = ?1').bind(c, u.op).first() : null;
// May this user post in this chat? (Any route that adds a message to a chat must ask this; 'send' does, below.)
const chatdMayPost = async (env, u, c) => { if (u.level === 'admin') return true; return !(await chatdAnn(env, u, c)); }; // CT105: admins only (the maker of the chat too, once no longer an admin)
{ const send = CHAT_POST.send, leave = CHAT_POST.leave, edit = CHAT_POST.edit;
  CHAT_POST.send = async (u, env, b) => (await chatdMayPost(env, u, b.c)) ? send(u, env, b) : fail(403, 'permission_denied', 'Only admins can post in this chat');
  CHAT_POST.leave = async (u, env, b) => { const a = await chatdAnn(env, u, b.c);
    if (a && a.evr) return fail(400, 'invalid_argument', 'This chat is for everyone: it cannot be left');
    if (a && a.by === u.op && u.level === 'admin') return fail(400, 'invalid_argument', 'You look after this announcement chat: you cannot leave it');
    return leave(u, env, b); };
  CHAT_POST.edit = async (u, env, b) => { const a = await chatdAnn(env, u, b.c);
    if (a && a.evr && ((Array.isArray(b.add) && b.add.length) || (Array.isArray(b.remove) && b.remove.length))) return fail(400, 'invalid_argument', 'This chat is for everyone: people are in it automatically');
    if (a && u.level !== 'admin') return fail(403, 'permission_denied', 'Only an admin can change an announcement chat'); // CT105
    const takeOver = a && Array.isArray(b.remove) && b.remove.includes(a.by);
    if (takeOver) { const o = a.by === 'dev' ? { role: 'super' } : await opRow(env, a.by);
      if (o && o.active !== false && o.active !== 0 && levelOf(o) === 'admin') return fail(400, 'invalid_argument', 'The person who looks after this announcement chat cannot be removed'); }
    const r = await edit(u, env, b); // F04-001: the owner moves only when the edit itself is accepted
    if (takeOver && r.status === 200) await env.DB.batch([chatBump(env, b.c), env.DB.prepare('UPDATE chat_rooms SET by = ?2 WHERE id = ?1').bind(b.c, u.op)]); // CT105: no longer an admin: the admin who removes them looks after the chat from now on
    return r; };
  const pin = CHAT_POST.pin;
  CHAT_POST.pin = async (u, env, b) => { if (u.level !== 'admin') { const x = await chatOfMsg(env, u, b.id); if (x && await chatdAnn(env, u, x.m.chat)) return fail(403, 'permission_denied', 'Only an admin can pin messages in an announcement chat'); } return pin(u, env, b); };
}
// New announcement chat: app admins only. everyone: true = all users with the chat right, now and later.
CHAT_POST.dann = async (u, env, b) => {
  if (u.level !== 'admin') return fail(403, 'permission_denied', 'Only an admin can make an announcement chat');
  const name = chatName(b.name), evr = b.everyone === true, people = await chatPeople(env);
  if (!name) return fail(400, 'invalid_argument', 'Enter a name (' + CHAT_NAME + ' letters at most, no < or >)');
  const list = evr ? Object.keys(people) : chatList(b.members, CHAT_GROUP), mem = list && list.filter(x => x !== u.op);
  if (!mem || (!evr && (!mem.length || mem.length > CHAT_GROUP - 1 || mem.some(x => !Object.prototype.hasOwnProperty.call(people, x))))) return fail(400, 'invalid_argument', 'Choose 1 to ' + (CHAT_GROUP - 1) + ' members who are on chat');
  if (evr && mem.length > CHAT_GROUP - 1) return fail(400, 'invalid_argument', 'A group can have ' + CHAT_GROUP + ' members at most'); // the same limit as a group, also for everyone
  if (!(await chatbRate(env, u, 'group', CHAT_GROUPS_PER_MIN))) return fail(429, 'rate_limited', 'Too many new groups in a short time. Wait a minute and try again.'); // R108: the limit of new groups
  const id = chatNew(), now = Date.now();
  await env.DB.batch([env.DB.prepare(`INSERT INTO chat_rooms (id, kind, name, by, at, ver, last) VALUES (?, 'g', ?, ?, ?, ${CHAT_NEXT}, 0)`).bind(id, name, u.op, now),
    env.DB.prepare('INSERT INTO chat_ann (chat, evr) VALUES (?, ?)').bind(id, evr ? 1 : 0),
    env.DB.prepare('INSERT INTO chat_members (chat, uid, at) VALUES (?, ?, ?)').bind(id, u.op, now),
    env.DB.prepare('INSERT INTO chat_members (chat, uid, at) SELECT ?1, value, ?2 FROM json_each(?3)').bind(id, now + 1, JSON.stringify(mem))]);
  return json({ ok: true, c: id });
};
CHAT_EVENTS.push(async (u, env, x) => {
  const ev = [];
  // A device's first ask (since 0: the page was opened, or the user just got the chat right): put the user into every "for everyone" chat
  // they are not in yet. This is how a user made later gets in. One small indexed read; a write only when something is missing.
  if (x.since === 0) {
    const { results } = await env.DB.prepare('SELECT a.chat FROM chat_ann a WHERE a.evr = 1 AND NOT EXISTS (SELECT 1 FROM chat_members m WHERE m.chat = a.chat AND m.uid = ?1 AND m.gone = 0)').bind(u.op).all();
    if (results.length) { const st = [], now = Date.now();
      for (const r of results) st.push(chatBump(env, r.chat), env.DB.prepare('INSERT INTO chat_members (chat, uid, at, seen, gone) SELECT id, ?2, ?3, last, 0 FROM chat_rooms WHERE id = ?1 AND (SELECT COUNT(*) FROM chat_members WHERE chat = ?1 AND gone = 0) < ' + CHAT_GROUP + ' ON CONFLICT(chat, uid) DO UPDATE SET at = excluded.at, seen = excluded.seen, gone = 0').bind(r.chat, u.op, now),
        env.DB.prepare('DELETE FROM chat_h_gap WHERE chat = ? AND uid = ?').bind(r.chat, u.op)); // chat h: a chat for everyone hides nothing
      await env.DB.batch(st); ev.push({ k: 'dagain' }); } // the device asks once more and gets these chats
  }
  // which of the chats in this answer are announcement chats (the device needs it to hide the message box from readers)
  if (x.live.length) { const { results } = await env.DB.prepare('SELECT chat, evr FROM chat_ann WHERE chat IN (SELECT value FROM json_each(?))').bind(JSON.stringify(x.live.map(r => r.id))).all();
    if (results.length) ev.push({ k: 'dann', a: Object.fromEntries(results.map(r => [r.chat, r.evr ? 1 : 0])) }); }
  return ev;
});

// Search in message text, my chats only. No text index: each ask reads a window of at most CHATD_WIN messages (by message id, newest first)
// and keeps those of chats I am a member of whose text holds the words; `next` is where the following ask goes on. So the work of
// one ask is bounded whatever the size of the table, and a rare word costs several asks instead of one long one.
const CHATD_WIN = 2000, CHATD_HITS = 30, CHATD_Q = 60;
// Search filters (CT-search): who = a sender's id; from / to = days in India time (YYYY-MM-DD, both days included). A bad value gives a message
// (string); no filter gives who '', from -1, to -1. A day starts at IST midnight (the app's usual +5:30), so the day of a message is its IST day.
const chatdDay = s => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null; const t = Date.parse(s + 'T00:00:00Z') - 19800000; return isNaN(t) || new Date(t + 19800000).toISOString().slice(0, 10) !== s ? null : t; };
function chatdFilters(url) {
  const who = String(url.searchParams.get('who') || '').trim(), fr = String(url.searchParams.get('from') || '').trim(), to = String(url.searchParams.get('to') || '').trim();
  if (who && !ID_RE.test(who)) return 'Choose a person from the list';
  const from = fr ? chatdDay(fr) : null, until = to ? chatdDay(to) : null;
  if ((fr && from === null) || (to && until === null)) return 'Use a date like 2026-12-27';
  if (from !== null && until !== null && from > until) return 'The from date is after the to date';
  return { who, from: from === null ? -1 : from, to: until === null ? -1 : until + 86400000 }; // to: the day after the to date (the end, not included)
}
CHAT_GET.dsearch = async (u, env, url) => {
  // F06-003 / F06-004: the words are matched in JavaScript on the window: runs of spaces are one space, and the case is folded for every letter (SQL lower() is A-Z only)
  const norm = v => String(v).replace(/\s+/g, ' ').toLowerCase();
  const q = norm(url.searchParams.get('q') || '').trim();
  const f = chatdFilters(url); // who / from / to (the person and the day filters): see chatdFilters
  if (typeof f === 'string') return fail(400, 'invalid_argument', f);
  if (q.length && q.length < 2 || (!q.length && !f.who && f.from < 0 && f.to < 0)) return fail(400, 'invalid_argument', 'Type at least 2 letters');
  if (q.length > CHATD_Q) return fail(400, 'invalid_argument', 'Search for ' + CHATD_Q + ' letters at most');
  let top = chatInt(url.searchParams.get('before') || '0');
  if (top <= 0) top = (await env.DB.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS n FROM chat_msgs').first()).n;
  if (!(await chatbRate(env, u, 'dsearch', CHATB_DSEARCH_PER_MIN))) return chatbBusy(); // CT73
  const lo = Math.max(1, top - CHATD_WIN);
  const { results: window } = await env.DB.prepare(`SELECT m.id, m.chat, m.uid, m.at, m.body, m.kind, m.meta FROM chat_msgs m JOIN chat_members mm ON mm.chat = m.chat AND mm.uid = ?1 AND mm.gone = 0
    WHERE m.id >= ?2 AND m.id < ?3 AND m.del = 0 AND ${chatVis('m', '?1')} AND (?4 = '' OR m.uid = ?4) AND (?5 < 0 OR m.at >= ?5) AND (?6 < 0 OR m.at < ?6) AND (m.body IS NOT NULL OR m.kind IN ('file', 'poll')) ORDER BY m.id DESC`).bind(u.op, lo, top, f.who, f.from, f.to).all();
  const hitsAll = window.filter(r => {
    if (r.body != null && norm(r.body).includes(q)) return true;
    const mt = chatMeta(r.meta);
    if (r.kind === 'file') return !!mt && typeof mt.name === 'string' && norm(mt.name).includes(q);
    if (r.kind === 'poll') return !!mt && Array.isArray(mt.opts) && mt.opts.some(o => norm(o).includes(q));
    return false; });
  const full = hitsAll.length > CHATD_HITS, rows = hitsAll.slice(0, CHATD_HITS);
  const half = (s, i) => i > 0 && i < s.length && /[\ud800-\udbff]/.test(s[i - 1]) && /[\udc00-\udfff]/.test(s[i]); // i would cut an emoji (two code units) in two
  const hits = rows.map(r => { const nb = String(r.body == null ? '' : r.body).replace(/\s+/g, ' '), i = Math.max(0, norm(nb).indexOf(q)); let a = Math.max(0, i - 40), z = Math.min(nb.length, i + q.length + 80); if (half(nb, a)) a--; if (half(nb, z)) z++;
    return { id: r.id, c: r.chat, u: r.uid, at: r.at, s: (a ? '…' : '') + nb.slice(a, z) + (z < nb.length ? '…' : '') }; });
  return json({ q, hits, next: full ? rows[rows.length - 1].id : lo > 1 ? lo : 0 });
};
// ---- end chat d ----

// ---- chat e: message info (who has read, and when), mute a chat, presence and "typing…" ----
// Tables: schema-chat-e.sql (chat_e_seen, chat_e_mute, chat_e_pres, chat_e_typing). Nothing here changes what the base routes answer.
// Presence and typing ride on the poll (one more event function, below): no extra request from the device, and a user hears
// only about people who are in a chat with them. Typing is one small row per member and chat, written at most every 2 s.
const CHAT_E = { PRES: 60000, DELTA: 70000, TYPE: 6000, TYPE_GAP: 2000, MUTE_PER_MIN: 12, MUTE: { '8h': 8 * 3600000, '1w': 7 * 86400000, on: 0, off: -1 },
  pres: new Map(), typ: new Map() }; // pres / typ: this server instance's memory of its last write, so most asks cost no write at all (the SQL has the same limit for the other instances)
// Read time: the base route moves the marker; this notes when it moved and from where (the messages in between were read then).
// CT79: the read time is written in the same batch as the read mark (chatRead's hooks), so it cannot be lost on its own.
CHAT_READ_HOOKS.push((env, c, uid, was, at) => env.DB.prepare(`INSERT INTO chat_e_seen (chat, uid, seen, prev, at) SELECT chat, uid, seen, ?3, ?4 FROM chat_members WHERE chat = ?1 AND uid = ?2 AND gone = 0 AND seen > ?3
  ON CONFLICT(chat, uid) DO UPDATE SET seen = excluded.seen, prev = excluded.prev, at = excluded.at WHERE excluded.seen > chat_e_seen.seen`).bind(c, uid, was, at));
// GET /api/chat/einfo/<message id>: who of the chat has read my message. Only the sender asks; { who: [{ id, read, at }] }, at = 0 when the time is not known.
CHAT_GET.einfo = async (u, env, url, parts) => {
  const x = await chatOfMsg(env, u, parts[2]);
  if (!x || x.m.del) return fail(404, 'not_found', 'Message not found');
  if (x.m.uid !== u.op && !(u.level === 'admin' && await chatdAnn(env, u, x.m.chat))) return fail(403, 'permission_denied', 'Only the sender can see who has read a message'); // CT80
  const id = x.m.id, { results } = await env.DB.prepare('SELECT m.uid, m.seen, s.seen AS s, s.prev, s.at FROM chat_members m LEFT JOIN chat_e_seen s ON s.chat = m.chat AND s.uid = m.uid WHERE m.chat = ?1 AND m.gone = 0 AND m.uid != ?2 AND NOT EXISTS (SELECT 1 FROM chat_h_gap g WHERE g.chat = m.chat AND g.uid = m.uid AND g.a < ?3 AND ?3 <= g.b) ORDER BY m.at, m.uid').bind(x.m.chat, x.m.uid, x.m.id).all(); // chat h: a member from whom this message is hidden is not listed (they cannot read it)
  return json({ id, c: x.m.chat, at: x.m.at, who: results.map(r => ({ id: r.uid, read: r.seen >= id ? 1 : 0, at: r.seen >= id && r.s != null && r.s >= id && r.prev < id ? r.at : 0 })) });
};
// POST /api/chat/emute { c, for: '8h' | '1w' | 'on' (until turned back on) | 'off' }: my own setting for a chat I am in.
CHAT_POST.emute = async (u, env, b) => {
  const room = await chatRoom(env, u, b.c); if (!room) return chatGone();
  if (typeof b.for !== 'string' || !Object.prototype.hasOwnProperty.call(CHAT_E.MUTE, b.for)) return fail(400, 'invalid_argument', 'Choose 8 hours, 1 week, or until you turn it back on');
  const now = Date.now(), d = CHAT_E.MUTE[b.for], until = d > 0 ? now + d : d;
  const cur = await env.DB.prepare('SELECT COALESCE(SUM(CASE WHEN at > ?1 THEN n ELSE 0 END), 0) AS n, MAX(CASE WHEN chat = ?2 THEN until END) AS until FROM chat_e_mute WHERE uid = ?3').bind(now - 60000, room.id, u.op).first();
  const muted = cur.until != null && (cur.until === 0 || cur.until > now);
  if (until === -1 && !muted) return json({ ok: true, until: -1 }); // already not muted: nothing to save, nobody to tell
  if (cur.n >= CHAT_E.MUTE_PER_MIN) return fail(429, 'rate_limited', 'Too many changes in a short time. Wait a minute and try again.');
  await env.DB.batch([chatBump(env, room.id), // so my other devices hear of it
    env.DB.prepare(`INSERT INTO chat_e_mute (chat, uid, until, at, n) VALUES (?1, ?2, ?3, ?4, 1) ON CONFLICT(chat, uid) DO UPDATE SET until = excluded.until,
      n = CASE WHEN ?4 - chat_e_mute.at > 60000 THEN 1 ELSE chat_e_mute.n + 1 END, at = CASE WHEN ?4 - chat_e_mute.at > 60000 THEN ?4 ELSE chat_e_mute.at END`).bind(room.id, u.op, until, now)]);
  return json({ ok: true, until });
};
// POST /api/chat/etyping { c, on: false to say "stopped" }: I am typing in this chat. The device sends it every 4 s at most while keys are pressed.
CHAT_POST.etyping = async (u, env, b) => {
  const room = await chatRoom(env, u, b.c); if (!room) return chatGone();
  const now = Date.now(), on = b.on !== false && b.on !== 0, k = room.id + '|' + u.op, last = CHAT_E.typ.get(k) || 0;
  if (on && !(await chatbRate(env, u, 'typ', 30))) return json({ ok: true }); // at most 30 typing notes a minute; "stopped" (F05-006) is never dropped by the limit
  if (on && now - last < CHAT_E.TYPE_GAP) return json({ ok: true }); // said a moment ago. CT22: "stopped" is always written: another instance may have started typing since this one last saw it
  if (CHAT_E.typ.size > 5000) CHAT_E.typ.clear(); CHAT_E.typ.set(k, on ? now : -1);
  await env.DB.prepare(`INSERT INTO chat_e_typing (chat, uid, at) VALUES (?1, ?2, ?3) ON CONFLICT(chat, uid) DO UPDATE SET at = excluded.at
    WHERE (excluded.at = 0 AND chat_e_typing.at > 0) OR excluded.at - chat_e_typing.at >= ?4`).bind(room.id, u.op, on ? now : 0, CHAT_E.TYPE_GAP).run();
  return json({ ok: true });
};
// Does a message's meta say it mentions this user? Looked for: meta.mentions (also meta.mention / meta.men / meta.ats) as a list of user ids
// (or of { id | u | uid }), or as an object with user ids as keys. No such field: no mention.
const chatEMention = (meta, me) => { if (!meta || typeof meta !== 'object') return false;
  if (meta.all === 1) return true; // chat b: meta.at = [user ids], meta.all = 1 (everyone in the group)
  for (const k of ['at', 'mentions', 'mention', 'men', 'ats']) { const v = meta[k]; if (!v || typeof v !== 'object') continue;
    if (Array.isArray(v) ? v.some(x => x === me || (x && typeof x === 'object' && (x.id === me || x.u === me || x.uid === me))) : Object.prototype.hasOwnProperty.call(v, me) && !!v[me]) return true; }
  return false; };
// Rides on every poll. Events: { k: 'epres', now, on: { user id: last active (ms) }, typ: [[chat, user id, at]] } (left out when there is nothing to say) and,
// when chats of mine changed, { k: 'emute', m: { chat id: until }, at: { chat id: id of the newest unread message that mentions me } } for those that are muted.
// A failure here (say, the tables are not there yet) never breaks the poll: the base events go out without these.
const chatEEvents = async (u, env, x) => {
  try {
    const now = Date.now(), me = u.op, st = [], ev = [], live = x.live || [];
    const presDue = !x.bg && now - (CHAT_E.pres.get(me) || 0) >= CHAT_E.PRES; // at most one presence write a minute per user; x.bg: a page that is not in front asks too (for pop-ups), and that is not "online"
    if (presDue) { // F05-010: the throttle is recorded after the batch below has saved it
      st.push(env.DB.prepare('INSERT INTO chat_e_pres (uid, at) VALUES (?1, ?2) ON CONFLICT(uid) DO UPDATE SET at = excluded.at WHERE excluded.at - chat_e_pres.at >= ?3').bind(me, now, CHAT_E.PRES - 5000)); }
    const i0 = st.length;
    // who is typing in a chat of mine (both of us members now)
    st.push(env.DB.prepare('SELECT t.chat, t.uid, t.at FROM chat_e_typing t JOIN chat_members a ON a.chat = t.chat AND a.uid = ?1 AND a.gone = 0 JOIN chat_members b ON b.chat = t.chat AND b.uid = t.uid AND b.gone = 0 WHERE t.at > ?2 AND t.uid != ?1').bind(me, now - CHAT_E.TYPE));
    // presence: those who share a chat with me and were noted in the last 70 s (every device asks at least every 30 s, so it sees each note) …
    st.push(env.DB.prepare('SELECT p.uid, p.at FROM chat_e_pres p WHERE p.at > ?2 AND p.uid != ?1 AND EXISTS (SELECT 1 FROM chat_members a JOIN chat_members b ON b.chat = a.chat AND b.uid = p.uid AND b.gone = 0 WHERE a.uid = ?1 AND a.gone = 0)').bind(me, now - CHAT_E.DELTA));
    if (live.length) { const ids = JSON.stringify(live.map(r => r.id));
      // … and, for the chats in this answer (all of them on a first ask), the last time of every member, for "last seen"
      st.push(env.DB.prepare('SELECT p.uid, p.at FROM chat_e_pres p WHERE p.uid != ?1 AND p.uid IN (SELECT m.uid FROM chat_members m WHERE m.gone = 0 AND m.chat IN (SELECT value FROM json_each(?2)))').bind(me, ids));
      st.push(env.DB.prepare('SELECT chat, until FROM chat_e_mute WHERE uid = ?1 AND chat IN (SELECT value FROM json_each(?2))').bind(me, ids)); }
    const res = await env.DB.batch(st), typ = res[i0].results.map(r => [r.chat, r.uid, r.at]), on = {};
    if (presDue) { if (CHAT_E.pres.size > 5000) CHAT_E.pres.clear(); CHAT_E.pres.set(me, now); }
    for (const r of res[i0 + 1].results.concat(live.length ? res[i0 + 2].results : [])) on[r.uid] = r.at;
    if (!x.bg || typ.length || Object.keys(on).length) ev.push({ k: 'epres', now, on, typ }); // CT81
    const m = {}; if (live.length) for (const r of res[i0 + 3].results) if (r.until === 0 || r.until > now) m[r.chat] = r.until;
    if (live.length) { const at = {}, n = {}, q = live.filter(r => Object.prototype.hasOwnProperty.call(m, r.id) && r.unread > 0);
      if (q.length) { const like = '%"' + me.replace(/[\\%_]/g, '\\$&') + '"%'; // a muted chat with unread messages: is one of them a mention of me?
        // CT28: one read for all muted chats (was: the first 10 only), newest first; text messages only, so votes and task cards do not fill it
        const { results } = await env.DB.prepare("SELECT m.chat, m.id, m.meta FROM chat_msgs m JOIN chat_members me ON me.chat = m.chat AND me.uid = ?1 AND me.gone = 0 WHERE m.chat IN (SELECT value FROM json_each(?2)) AND m.id > me.seen AND m.uid != ?1 AND m.del = 0 AND m.kind = 'text' AND " + chatVis('m', '?1') + " AND (m.meta LIKE ?3 ESCAPE '\\' OR m.meta LIKE '%\"all\":1%') ORDER BY m.id DESC LIMIT 1000").bind(me, JSON.stringify(q.map(r => r.id)), like).all();
        for (const y of results) if (chatEMention(chatMeta(y.meta), me)) { if (!at[y.chat]) at[y.chat] = y.id; n[y.chat] = (n[y.chat] || 0) + 1; } } // at: the newest one; n: how many unread messages call me by name
      ev.push({ k: 'emute', m, at, n }); } // CT116: sent for every answer that has chats, also with nothing muted: the app changes its mute list only when this arrives
    return ev;
  } catch (e) { console.error('chat poll extras', e && e.message); return []; }
};
chatEEvents.always = true; CHAT_EVENTS.push(chatEEvents);
// ---- end chat e ----
// ---- chat all: the five parts together ----
// What one part must know of another: who may post in an announcement chat (chat d) for every way of posting (forward of chat b, cards of chat c,
// "typing" of chat e); forwarding (chat b) of files and voice notes (chat a) and of links (chat d); what deleting a message clears in the other parts' tables.
// 1. Announcement chats. A reader may still react, vote in a poll, mark a task given to them as done, and mute; a reader may not add anything:
//    no forward into the chat, no task or poll, no "typing". (Pins already follow the same people who may post: chatbBoss.)
{ const fwd = CHAT_POST.fwd, task = CHAT_POST.task, pollnew = CHAT_POST.pollnew, typing = CHAT_POST.etyping;
  const no = () => fail(403, 'permission_denied', 'Only admins can post in this chat');
  CHAT_POST.fwd = async (u, env, b) => { // every chat it goes to; a chat that is not mine passes here and is answered "not found" by the route itself
    if (Array.isArray(b.to) && b.to.length <= CHATB_FWD_TO) for (const c of b.to) if (!(await chatdMayPost(env, u, c))) return no();
    return fwd(u, env, b); };
  CHAT_POST.task = async (u, env, b) => (await chatdMayPost(env, u, b.c)) ? task(u, env, b) : no();
  CHAT_POST.pollnew = async (u, env, b) => (await chatdMayPost(env, u, b.c)) ? pollnew(u, env, b) : no();
  CHAT_POST.etyping = async (u, env, b) => (await chatdMayPost(env, u, b.c)) ? typing(u, env, b) : json({ ok: true });
}
// 2. Forwarding. A file or voice note: the new message points at the same stored bytes (meta.fid); they are read through the new message's id, so
//    by the members of the chat it went to, and they stay until the last message that points at them is deleted (chat a's own rule).
//    A link: made again for the chat it goes to with the forwarder's own rights (the same check as sending one). Tasks and polls are not in CHAT_FWD:
//    they cannot be forwarded.
for (const k of ['file', 'voice']) CHAT_FWD[k] = async (u, env, from) => {
  const r = await env.DB.prepare('SELECT body, meta FROM chat_msgs WHERE id = ? AND del = 0').bind(from.m.id).first(), f = r && chatMeta(r.meta);
  if (!f || typeof f !== 'object' || typeof f.fid !== 'string' || !CHAT_ID.test(f.fid) || !(await env.DB.prepare('SELECT 1 AS y FROM chat_files WHERE fid = ? AND n = 0').bind(f.fid).first())) return { err: 'This file is no longer there' };
  const { fwd, ...meta } = f; return { text: r.body || '', meta };
};
CHAT_FWD.dlink = async (u, env, from, to) => {
  const r = await env.DB.prepare('SELECT meta FROM chat_msgs WHERE id = ? AND del = 0').bind(from.m.id).first(), f = r && chatMeta(r.meta);
  if (!f || typeof f !== 'object') return { err: 'This message cannot be forwarded' };
  const k = await CHAT_KINDS.dlink(u, env, to, { meta: f }); return !k || k.err ? { err: (k && k.err) || 'This message cannot be forwarded' } : { text: k.text, meta: k.meta };
};
// 3. Deleting a message also removes what the parts keep about it: its reactions, its pin, its task, its poll's votes. (Its file: chat a, above. Run
//    after the delete itself; a delete that is asked again clears again, so nothing is left behind when this step failed once.)
{ const del = CHAT_POST.del;
  CHAT_POST.del = async (u, env, b) => {
    const res = await del(u, env, b), n = chatInt(b && b.id);
    if (res.status === 200 && n > 0) await env.DB.batch([env.DB.prepare('DELETE FROM chat_pins WHERE chat IN (SELECT chat FROM chat_msgs WHERE id = ?1 AND del = 1) AND msg = ?1').bind(n), ...['chat_reacts', 'chat_tasks', 'chat_votes'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE msg = ?1 AND EXISTS (SELECT 1 FROM chat_msgs WHERE id = ?1 AND del = 1)`).bind(n)), ...chatTkDrop(env, n, 'EXISTS (SELECT 1 FROM chat_msgs WHERE id = ?1 AND del = 1)')]);
    return res; }; }
// ---- end chat all ----
const chatGetRoute = b => b === 'poll' || b === 'msgs' || b === 'img' || b === 'people' || Object.prototype.hasOwnProperty.call(CHAT_GET, b);
async function chat(u, env, request, url, parts) {
  if (!coOk(u, 'chat') || !has(u, 'chat', 'v')) return fail(403, 'permission_denied', 'Chat is not switched on for your role');
  const b = parts[1] || '', get = request.method === 'GET' || request.method === 'HEAD';
  if (get) {
    if (b === 'poll') return request.method === 'GET' ? await chatPoll(u, env, url) : fail(405, 'method_not_allowed', 'Use GET', { allow: 'GET' }); // CT27: the poll writes (presence, announcement joins): HEAD must not run it
    if (b === 'msgs') return await chatMsgs(u, env, url);
    if (b === 'img' && parts[2]) return await chatImg(u, env, parts[2]);
    if (Object.prototype.hasOwnProperty.call(CHAT_GET, b)) return await CHAT_GET[b](u, env, url, parts);
    if (b === 'people') { const p = await chatPeople(env); return json({ people: Object.keys(p).filter(id => id !== u.op).map(id => ({ id, name: p[id] })) }); }
    return fail(404, 'not_found', 'Unknown');
  }
  if (request.method !== 'POST') return chatGetRoute(b) ? fail(405, 'method_not_allowed', 'Use GET', { allow: 'GET, HEAD' }) : fail(405, 'method_not_allowed', 'Use POST', { allow: 'POST' });
  const F = Object.prototype.hasOwnProperty.call(CHAT_POST, b) ? CHAT_POST[b] : null; // only the routes in the table ('constructor', 'toString' are not routes)
  if (!F) return fail(404, 'not_found', 'Unknown');
  // Batch 2 (bug 96): a chat 'v' (view only) role may not write. Posting, editing, deleting, reacting, pinning, polls, tasks and forwards need 'a'.
  if (CHAT_WRITE.has(b) && !has(u, 'chat', 'a')) return fail(403, 'permission_denied', 'Your role can view chat, not write in it');
  let j; try { j = await request.json(); } catch (e) { return fail(400, 'invalid_argument', 'Bad JSON'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return fail(400, 'invalid_argument', 'Bad request');
  return await F(u, env, j);
}

async function ai(u, env, request, context) {
  if (u.level !== 'admin' && u.level !== 'staff') return fail(403, 'not_granted');
  if (!env.ANTHROPIC_API_KEY) return fail(503, 'not_granted', 'AI key is not set on the server');
  let b; try { b = await request.json(); } catch (e) { return fail(400, 'invalid_argument', 'Bad request: send JSON with a prompt'); }
  const prompt = String((b && b.prompt) || '').slice(0, 200000); if (!prompt) return fail(400, 'invalid_argument', 'Write what to ask');
  // F19-006: more than 8 photos or files is refused, not cut to 8 without a word
  if (Array.isArray(b.images) && b.images.length > 8) return fail(400, 'invalid_argument', 'Send at most 8 photos or files with one question (you sent ' + b.images.length + ').');
  const images = Array.isArray(b.images) ? b.images.slice(0, 8) : [];
  // Keep the Claude bill in check: photo size, and at most AI_PER_HOUR asks per user per hour.
  let total = 0; for (const im of images) { if (!im || typeof im !== 'object') return fail(400, 'invalid_argument', 'Bad photo or file'); const n = String(im.data || '').length; total += n; if (n > 7_000_000) return fail(413, 'too_large', 'A photo or PDF is too large (max 7,000,000 characters of encoded data, about 5 MB of file)'); }
  if (total > 20_000_000) return fail(413, 'too_large', 'Too many large photos in one go (max 20,000,000 characters of encoded data in all)');
  const lim = +env.AI_PER_HOUR || 60, hr = Math.floor(Date.now() / 3600000);
  // R190: an attachment type the model cannot read is refused now (it used to be dropped while the request still counted)
  for (const im of images) { const t = String(im.type || ''); if (!(t === 'application/pdf' || /^image\/(jpeg|png|webp|gif)$/.test(t))) return fail(400, 'invalid_argument', 'Use a JPEG, PNG, WebP, GIF or PDF file.'); }
  const aiKey = 'ai:' + hr + ':' + u.op;
  const c = await env.DB.prepare("INSERT INTO counters (k, v) VALUES (?, 1) ON CONFLICT(k) DO UPDATE SET v = v + 1 RETURNING v").bind(aiKey).first();
  if (c.v > lim) return fail(429, 'rate_limited', 'AI limit reached for this hour (' + lim + '). Try again later.');
  // R190: a question that the model could not answer (upstream error) does not use up one of the hour's asks
  const refund = () => env.DB.prepare("UPDATE counters SET v = MAX(v - 1, 0) WHERE k = ?").bind(aiKey).run().catch(() => {});
  if (c.v === 1) context.waitUntil(env.DB.prepare("DELETE FROM counters WHERE k LIKE 'ai:%' AND CAST(substr(k, 4) AS INTEGER) < ?").bind(hr - 48).run().catch(() => {}));
  const content = [];
  for (const im of images) {
    const t = String(im.type || '');
    if (t === 'application/pdf') content.push({ type: 'document', source: { type: 'base64', media_type: t, data: String(im.data) } });
    else if (/^image\/(jpeg|png|webp|gif)$/.test(t)) content.push({ type: 'image', source: { type: 'base64', media_type: t, data: String(im.data) } });
  }
  content.push({ type: 'text', text: prompt });
  const base = env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com';
  const params = { model: env.AI_MODEL || 'claude-opus-5-5', max_tokens: 16000, thinking: { type: 'adaptive' }, stream: true, messages: [{ role: 'user', content }] };
  let up; try { up = await fetch(base + '/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(params) }); } catch (e) { await refund(); return fail(502, 'unavailable', 'AI is not reachable right now'); }
  if (!up.ok) { const st = up.status; await refund(); return fail(st === 429 ? 429 : (st === 401 || st === 403) ? 403 : 502, st === 429 ? 'rate_limited' : (st === 401 || st === 403) ? 'not_granted' : 'unavailable', 'AI is not available right now'); }
  const { readable, writable } = new TransformStream(), w = writable.getWriter(), enc = new TextEncoder();
  const run = (async () => {
    try {
      const r = up;
      // Server-sent events: pass on only the answer text.
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { done, value } = await rd.read();
        buf += done ? '\n\n' : dec.decode(value, { stream: true });
        buf = buf.replace(/\r\n?/g, '\n');
        let i; while ((i = buf.indexOf('\n\n')) >= 0) {
          const ev = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = ev.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).replace(/^ /, '')).join('\n'); if (!data) continue;
          let d; try { d = JSON.parse(data); } catch (e) { continue; }
          if (d.type === 'content_block_delta' && d.delta && d.delta.type === 'text_delta') await w.write(enc.encode(d.delta.text));
          else if (d.type === 'error') throw { status: d.error && d.error.type === 'overloaded_error' ? 529 : 500 };
        }
        if (done) break;
      }
    } catch (e) {
      const code = e && e.status === 429 ? 'rate_limited' : e && (e.status === 401 || e.status === 403) ? 'not_granted' : 'unavailable';
      await w.write(enc.encode('\u0000ERR:' + code));
    } finally { try { await w.close(); } catch (e) {} }
  })();
  context.waitUntil(run);
  return new Response(readable, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

/* ---------- Tasks: to-dos the app's users give each other (own tables, schema-tasks.sql) ----------
   GET  /api/tasks/list?view=mine|given|overdue|done|all[&status=S][&project=ID][&before=UPDATED_AT&before_id=ID]
   GET  /api/tasks/get?id=ID                 the task, its comments (500 at most) and its activity (newest 300)
   GET  /api/tasks/projects                  the project names
   POST /api/tasks/create | update | status | comment | item | delete,  POST /api/tasks/project {name}
   Who may see a task: its creator, anyone assigned to it, and an admin. Anyone else gets "not found", the same answer as a
   task that does not exist (never 403). Tasks are for every user of every company (EDP-only too). A viewer reads, but does not change.
   Every change writes its task_activity rows in the same database batch as the change. */
const TASK_STATUS = new Set(['todo', 'doing', 'waiting', 'done']), TASK_PRI = new Set(['low', 'normal', 'high', 'urgent']);
const TASK_REP = new Set(['never', 'daily', 'weekly']), TASK_SRC = new Set(['manual', 'chat', 'voice']), TASK_VIEW = new Set(['mine', 'given', 'overdue', 'done', 'all']);
const TASK_LBL = { todo: 'To do', doing: 'In progress', waiting: 'Waiting', done: 'Done' };
const TASK_MAX = { title: 200, desc: 5000, items: 50, itemText: 200, assignees: 20, comments: 500, commentText: 2000, projects: 200, projectName: 60, page: 200, activity: 300 };
const TASK_ID = /^[A-Za-z0-9_-]{20}$/, TASK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/, TASK_CTRL = /[\u0000-\u001f\u007f]/, TASK_CTRL_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const taskNew = () => b64u(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(15)))); // 120 random bits
const TASK_PER_MIN = 30, taskBusy = () => fail(429, 'rate_limited', 'Too many in a short time. Wait a minute and try again.'); // R23
const TASK_MIN_DUE = '2020-01-01', TASK_MAX_DUE = '2099-12-31'; // CT21
const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const cpLen = s => [...String(s)].length; // F07-006: the limits count letters (code points), not UTF-16 units
const TASK_RID = /^[A-Za-z0-9_-]{8,64}$/;
// F10-003: the task id made from the app's request id and the person: the same request gives the same id (no second task)
const taskIdFor = async (op, rid) => b64u(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('task:' + op + ':' + rid))))).slice(0, 20);
// F07-007, F08-008, F09-008, F09-010: the rate rows are kept apart from the tasks, so a delete does not give the count back
const taskRateN = async (env, uid, kind, tid, now) => (await env.DB.prepare('SELECT COUNT(*) AS n FROM task_rate WHERE uid = ?1 AND kind = ?2 AND task_id = ?3 AND at > ?4').bind(uid, kind, tid, now - 60000).first()).n;
const taskRateQ = (env, uid, kind, tid, at) => env.DB.prepare('INSERT INTO task_rate (uid, kind, task_id, at) VALUES (?1, ?2, ?3, ?4)').bind(uid, kind, tid, at);
const taskRateTidy = (env, at) => env.DB.prepare('DELETE FROM task_rate WHERE at < ?1').bind(at - 600000);
const taskErr = msg => fail(400, 'invalid_argument', msg), taskGone = () => fail(404, 'not_found', 'Task not found');
const taskActQ = (env, task, uid, what, at) => env.DB.prepare('INSERT INTO task_activity (task_id, uid, what, at) VALUES (?1, ?2, ?3, ?4)').bind(task, uid, what, at);
// The task row, only if u may see it (creator, assignee, or admin). The one place that decides who sees a task.
// EON-F18-001: a task made from a chat card (source 'chat:<msg>') is seen only by a person who is still in that chat (or an admin).
const TASK_CHAT_SEE = (adm, uid) => `(t.source IS NULL OR t.source NOT LIKE 'chat:%' OR ${adm} = 1 OR EXISTS (SELECT 1 FROM chat_msgs m JOIN chat_members cm ON cm.chat = m.chat WHERE m.id = CAST(substr(t.source, 6) AS INTEGER) AND cm.uid = ${uid} AND cm.gone = 0))`;
async function taskOf(env, u, id) {
  if (typeof id !== 'string' || !TASK_ID.test(id)) return null;
  return (await env.DB.prepare('SELECT t.* FROM tasks t WHERE t.id = ?1 AND (?2 = 1 OR t.by_uid = ?3 OR EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = t.id AND a.uid = ?3)) AND ' + TASK_CHAT_SEE('?2', '?3')).bind(id, u.level === 'admin' ? 1 : 0, u.op).first()) || null;
}
// One task as a list row: the project name, the creator's name and the comment count come from the same statement.
const TASK_SELECT = `SELECT t.id, t.title, t.status, t.priority, t.due, t.due_time, t.project_id, p.name AS project_name, t.by_uid,
  COALESCE((SELECT json_extract(d.data, '$.name') FROM docs d WHERE d.col = 'ops' AND d.id = t.by_uid AND d.deleted = 0), CASE WHEN t.by_uid = 'dev' THEN 'Admin' ELSE 'Former user' END) AS by_name,
  t.created_at, t.updated_at, t.done_at, t.repeat, t.description, t.source, (SELECT COUNT(*) FROM task_comments c WHERE c.task_id = t.id) AS comment_count
  FROM tasks t LEFT JOIN task_projects p ON p.id = t.project_id`;
// People, checklist, comments and activity of tasks: names are read from the users' records here, nothing else of them is.
const taskPeopleQ = (env, ids) => env.DB.prepare(`SELECT a.task_id AS t, a.uid AS uid, COALESCE((SELECT json_extract(d.data, '$.name') FROM docs d WHERE d.col = 'ops' AND d.id = a.uid AND d.deleted = 0), 'Former user') AS name,
  COALESCE((SELECT json_extract(d.data, '$.active') = 0 FROM docs d WHERE d.col = 'ops' AND d.id = a.uid AND d.deleted = 0), 0) AS paused
  FROM task_assignees a WHERE a.task_id IN (SELECT value FROM json_each(?1)) ORDER BY a.uid`).bind(ids);
const taskItemsQ = (env, ids) => env.DB.prepare('SELECT task_id AS t, id, text, done FROM task_items WHERE task_id IN (SELECT value FROM json_each(?1)) ORDER BY task_id, pos, id').bind(ids);
const taskCommentsQ = (env, id) => env.DB.prepare(`SELECT c.id, c.uid, COALESCE((SELECT json_extract(d.data, '$.name') FROM docs d WHERE d.col = 'ops' AND d.id = c.uid AND d.deleted = 0), CASE WHEN c.uid = 'dev' THEN 'Admin' ELSE 'Former user' END) AS name, c.text, c.at
  FROM task_comments c WHERE c.task_id = ?1 ORDER BY c.at, c.id LIMIT ${TASK_MAX.comments}`).bind(id);
const taskActivityQ = (env, id) => env.DB.prepare(`SELECT x.uid, x.name, x.what, x.at FROM (SELECT a.id, a.uid, COALESCE((SELECT json_extract(d.data, '$.name') FROM docs d WHERE d.col = 'ops' AND d.id = a.uid AND d.deleted = 0), CASE WHEN a.uid = 'dev' THEN 'Admin' ELSE 'Former user' END) AS name, a.what, a.at
  FROM task_activity a WHERE a.task_id = ?1 ORDER BY a.id DESC LIMIT ${TASK_MAX.activity + 1}) x ORDER BY x.id`).bind(id); // one more than is shown: the answer can say that older lines exist
const taskJson = (r, people, items) => ({ id: r.id, title: r.title, status: r.status, priority: r.priority, due: r.due || '', due_time: r.due_time || '', project_id: r.project_id || null, project_name: r.project_name || null,
  by_uid: r.by_uid, by_name: r.by_name, assignees: people.map(p => ({ uid: p.uid, name: p.name, ...(p.paused ? { off: 1 } : {}) })) /* a switched-off person stays shown on the task, marked off; the picker and add-person list do not offer them */, items: items.map(i => ({ id: i.id, text: i.text, done: !!i.done })),
  done_count: items.filter(i => i.done).length, items_total: items.length, comment_count: r.comment_count || 0, created_at: r.created_at, updated_at: r.updated_at, done_at: r.done_at || null,
  repeat: r.repeat || 'never', description: r.description || '', source: /^chat/.test(r.source || '') ? 'chat' : (r.source || 'manual') });
// One task, as the app shows it (3 statements in one batch; full: + comments and activity, 2 more).
async function taskLoad(env, id, full) {
  const ids = JSON.stringify([id]);
  const st = [env.DB.prepare(TASK_SELECT + ' WHERE t.id = ?1').bind(id), taskPeopleQ(env, ids), taskItemsQ(env, ids)];
  if (full) st.push(taskCommentsQ(env, id), taskActivityQ(env, id));
  const out = await env.DB.batch(st), row = out[0].results[0];
  if (!row) return null;
  const task = taskJson(row, out[1].results, out[2].results);
  return full ? { task, comments: out[3].results.map(c => ({ id: c.id, uid: c.uid, name: c.name, text: c.text, at: c.at })), activity: out[4].results.slice(-TASK_MAX.activity).map(a => ({ uid: a.uid, name: a.name, what: String(a.what || '').replace(/^((?:reopened, )?moved to )Doing$/, '$1In progress'), at: a.at })), activity_more: out[4].results.length > TASK_MAX.activity } : { task };
}
// Checks the fields of a create (was = null) or an update (was = the saved row). Returns {v} with what to save, or {err}.
// Checked only when given (an update leaves the others as they are); the people must be active users; the project must exist.
async function taskVals(env, b, was) {
  const o = {}, given = k => b[k] !== undefined;
  if (!was || given('title')) { const t = typeof b.title === 'string' ? b.title.trim() : ''; if (!t || cpLen(t) > TASK_MAX.title || TASK_CTRL.test(t)) return { err: 'A task title is 1 to 200 letters' }; o.title = t; }
  if (!was || given('description')) { const d0 = b.description == null ? '' : b.description; if (typeof d0 !== 'string') return { err: 'The description must be text' };
    const d = d0.replace(/\r\n?/g, '\n').trim(); if (TASK_CTRL_TEXT.test(d)) return { err: 'The description has a hidden control character. Remove it and try again.' };
    if (cpLen(d) > TASK_MAX.desc) return { err: 'The description is too long (5,000 letters at most)' }; o.description = d; }
  if (!was) {
    o.status = b.status == null ? 'todo' : b.status; if (!TASK_STATUS.has(o.status)) return { err: 'Unknown status' };
    o.source = b.source == null ? 'manual' : b.source; if (!TASK_SRC.has(o.source)) return { err: 'Unknown source' };
    o.source = 'manual'; // CT16: a task made here is a manual one: "Open in chat" is only for tasks that really came from a chat (chat_tasks)
  }
  if (!was || given('priority')) { o.priority = b.priority == null ? 'normal' : b.priority; if (!TASK_PRI.has(o.priority)) return { err: 'Unknown priority' }; }
  if (!was || given('repeat')) { o.repeat = b.repeat == null ? 'never' : b.repeat; if (!TASK_REP.has(o.repeat)) return { err: 'Unknown repeat' }; }
  if (!was || given('due')) { const d = b.due == null ? '' : b.due; if (d !== '' && (typeof d !== 'string' || !dateOk(d))) return { err: 'Enter a real due date (YYYY-MM-DD)' };
    if (d !== '' && (d < TASK_MIN_DUE || d > TASK_MAX_DUE) && !(was && d === (was.due || ''))) return { err: 'Choose a due date between 2020 and 2099' }; o.due = d; if (was && d === '') o.due_time = ''; } // CT21 (a date saved before this rule may stay as it is); F07-009: no date, no time
  if (!was || given('due_time')) { const t = b.due_time == null ? '' : b.due_time; if (t !== '' && (typeof t !== 'string' || !TASK_TIME.test(t))) return { err: 'Enter the time as HH:MM' }; o.due_time = t; }
  if (((o.due !== undefined ? o.due : was.due) || '') === '' && (o.due_time !== undefined ? o.due_time : was.due_time)) return { err: 'Set a due date to go with the time' };
  if ((!was || given('repeat') || given('due')) && (o.repeat !== undefined ? o.repeat : was.repeat) !== 'never' && ((o.due !== undefined ? o.due : was.due) || '') === '') return { err: 'Set a due date for repeating tasks' }; // CT15: the next one is due a day or a week after this date
  if (!was || given('project_id')) {
    const p = b.project_id == null || b.project_id === '' ? null : b.project_id;
    if (p !== null && (typeof p !== 'string' || !TASK_ID.test(p) || !(await env.DB.prepare('SELECT id FROM task_projects WHERE id = ?1').bind(p).first()))) return { err: 'Choose a project from the list' };
    o.project_id = p;
  }
  if (!was || given('assignees')) {
    const list = b.assignees == null ? [] : b.assignees;
    if (!Array.isArray(list) || list.length > TASK_MAX.assignees || list.some(x => typeof x !== 'string' || !ID_RE.test(x))) return { err: 'Choose up to 20 people from the list' };
    const uids = [...new Set(list)];
    const { results } = uids.length ? await env.DB.prepare(`SELECT d.id, json_extract(d.data, '$.name') AS name FROM docs d WHERE d.col = 'ops' AND d.deleted = 0 AND COALESCE(json_extract(d.data, '$.active'), 1) != 0 AND d.id IN (SELECT value FROM json_each(?1))`).bind(JSON.stringify(uids)).all() : { results: [] };
    const names = new Map(results.map(r => [r.id, r.name]));
    const kept = new Map(was ? (await taskPeopleQ(env, JSON.stringify([was.id])).all()).results.filter(p => p.paused).map(p => [p.uid, p.name]) : []); // a switched-off person already on the task
    if (uids.some(uid => !names.has(uid) && !kept.has(uid))) return { err: 'Choose people who are on the list' };
    o.assignees = uids.map(uid => ({ uid, name: String(names.get(uid) || kept.get(uid) || uid) }));
  }
  if (!was) {
    const list = b.items == null ? [] : b.items;
    if (!Array.isArray(list) || list.length > TASK_MAX.items) return { err: 'A task can have 50 checklist items at most' };
    o.items = list.map(x => (typeof x === 'string' ? x.trim() : ''));
    if (o.items.some(t => !t || cpLen(t) > TASK_MAX.itemText || TASK_CTRL.test(t))) return { err: 'Checklist items are 1 to 200 letters' };
    if (o.repeat !== 'never' && o.status === 'done') o.status = 'todo'; // CT16: a repeat starts open, so that finishing it makes the next one
  }
  return { v: o };
}
async function taskCreate(u, env, b) {
  const r = await taskVals(env, b, null); if (r.err) return taskErr(r.err);
  const o = r.v, now = Date.now();
  // F10-003: a request id from the app makes the id of the task: a repeat of the same request answers the same task, once
  if (b.rid !== undefined && b.rid !== null && (typeof b.rid !== 'string' || !TASK_RID.test(b.rid))) return taskErr('Bad request id');
  const id = typeof b.rid === 'string' ? await taskIdFor(u.op, b.rid) : taskNew();
  const made = async () => json({ task: (await taskLoad(env, id, false)).task });
  if (typeof b.rid === 'string' && await env.DB.prepare('SELECT id FROM tasks WHERE id = ?1').bind(id).first()) return made();
  if (await taskRateN(env, u.op, 'create', '', now) >= TASK_PER_MIN) return taskBusy(); // R23
  const st = [env.DB.prepare(`INSERT INTO tasks (id, title, status, priority, due, due_time, project_id, by_uid, created_at, updated_at, done_at, repeat, description, source)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10, ?11, ?12, ?13)`).bind(id, o.title, o.status, o.priority, o.due, o.due_time, o.project_id, u.op, now, o.status === 'done' ? now : null, o.repeat, o.description, o.source), taskRateQ(env, u.op, 'create', '', now), taskRateTidy(env, now)];
  o.assignees.forEach(a => st.push(env.DB.prepare('INSERT OR IGNORE INTO task_assignees (task_id, uid) VALUES (?1, ?2)').bind(id, a.uid)));
  o.items.forEach((t, i) => st.push(env.DB.prepare('INSERT INTO task_items (task_id, text, done, pos) VALUES (?1, ?2, 0, ?3)').bind(id, t, i + 1)));
  st.push(taskActQ(env, id, u.op, 'created', now), ...o.assignees.map(a => taskActQ(env, id, u.op, 'assigned to ' + a.name, now)));
  try { await env.DB.batch(st); } catch (e) { if (typeof b.rid === 'string' && await env.DB.prepare('SELECT id FROM tasks WHERE id = ?1').bind(id).first()) return made(); throw e; } // the same request at the same moment: the one that won
  return made();
}
async function taskUpdate(u, env, b) {
  if (typeof b.id !== 'string' || !b.id) return taskErr('Bad task id');
  const was = await taskOf(env, u, b.id); if (!was) return taskGone();
  if (b.status !== undefined) return taskErr('Change the status with /api/tasks/status');
  const creatorOrAdmin = u.level === 'admin' || was.by_uid === u.op; // batch 2 bug 98: an assignee may not rename, re-date or unassign the others
  const r = await taskVals(env, b, was); if (r.err) return taskErr(r.err);
  const o = r.v, now = Date.now(), st = [], acts = [];
  const pname = async id => id ? String(((await env.DB.prepare('SELECT name FROM task_projects WHERE id = ?1').bind(id).first()) || {}).name || '') : '';
  const m = { title: o.title ?? was.title, description: o.description ?? (was.description || ''), priority: o.priority ?? was.priority, due: o.due ?? (was.due || ''),
    due_time: o.due_time ?? (was.due_time || ''), project_id: o.project_id !== undefined ? o.project_id : (was.project_id || null), repeat: o.repeat ?? was.repeat };
  if (m.title !== was.title) acts.push('renamed to ' + m.title);
  if (m.description !== (was.description || '')) acts.push('description changed');
  if (m.priority !== was.priority) acts.push('priority changed to ' + m.priority);
  if (m.due !== (was.due || '')) acts.push(m.due ? 'due changed to ' + m.due : 'due date removed');
  if (m.due_time !== (was.due_time || '')) acts.push(m.due_time ? 'time changed to ' + m.due_time : 'time removed');
  if (m.project_id !== (was.project_id || null)) acts.push(m.project_id ? 'project changed to ' + await pname(m.project_id) : 'removed from its project');
  if (m.repeat !== (was.repeat || 'never')) acts.push('repeat changed to ' + m.repeat);
  if (o.assignees) {
    const oldP = (await taskPeopleQ(env, JSON.stringify([was.id])).all()).results, oldIds = new Set(oldP.map(p => p.uid));
    const newIds = new Set([...o.assignees.map(a => a.uid), ...oldP.filter(p => p.paused).map(p => p.uid)]); // a switched-off person stays on the task
    o.assignees.filter(a => !oldIds.has(a.uid)).forEach(a => acts.push('assigned to ' + a.name));
    oldP.filter(p => !p.paused && !newIds.has(p.uid)).forEach(p => acts.push('unassigned ' + p.name));
    st.push(env.DB.prepare('DELETE FROM task_assignees WHERE task_id = ?1 AND uid NOT IN (SELECT value FROM json_each(?2))').bind(was.id, JSON.stringify([...newIds])));
    o.assignees.forEach(a => st.push(env.DB.prepare('INSERT OR IGNORE INTO task_assignees (task_id, uid) VALUES (?1, ?2)').bind(was.id, a.uid)));
  }
  if (!acts.length) return json({ task: (await taskLoad(env, was.id, false)).task }); // nothing changed: nothing is written
  if (!creatorOrAdmin) return fail(403, 'permission_denied', 'Only the task creator or an admin can change the task. Assignees can change the status, tick the checklist and comment.');
  const card = await taskCardOf(env, was.id); // fix-chat-task-link: an item made from a chat card takes the title, date and (a chat member's) person
  if (card) {
    if (!(await chatRoom(env, u, card.chat))) return fail(403, 'permission_denied', 'This task is in a chat you are not in any more. Ask someone in that chat to change it.');
    const first = o.assignees && o.assignees[0] ? o.assignees[0].uid : null;
    if (first && first !== card.to_uid && !(await chatcMember(env, card.chat, first))) return fail(400, 'invalid_argument', 'Choose who does the task: someone who is in this chat'); // F18-002: the card and the Tasks item must agree
    const to = first && first !== card.to_uid ? first : card.to_uid;
    if (card.st === 'open' && (m.title !== card.title || m.due !== (card.due || '') || to !== card.to_uid))
      st.push(chatBump(env, card.chat), env.DB.prepare("UPDATE chat_tasks SET title = ?2, due = NULLIF(?3, ''), to_uid = ?4, ver = (SELECT ver FROM chat_rooms WHERE id = chat_tasks.chat) WHERE msg = ?1 AND st = 'open'").bind(card.msg, m.title, m.due, to), chatcTaskSync(env, card.chat, card.msg));
  }
  // F09-001: only the fields that changed are written, so two updates to different fields at once both stay
  const chg = [['title', m.title !== was.title, m.title], ['description', m.description !== (was.description || ''), m.description], ['priority', m.priority !== was.priority, m.priority],
    ['due', m.due !== (was.due || ''), m.due], ['due_time', m.due_time !== (was.due_time || ''), m.due_time], ['project_id', m.project_id !== (was.project_id || null), m.project_id], ['repeat', m.repeat !== (was.repeat || 'never'), m.repeat]].filter(x => x[1]);
  const sets = chg.map((x, i) => `${x[0]} = ?${i + 1}`), vals = chg.map(x => x[2]);
  st.unshift(env.DB.prepare(`UPDATE tasks SET ${sets.concat([`updated_at = ?${vals.length + 1}`]).join(', ')} WHERE id = ?${vals.length + 2}`).bind(...vals, now, was.id));
  st.push(...acts.map(w => taskActQ(env, was.id, u.op, w, now)));
  await env.DB.batch(st);
  return json({ task: (await taskLoad(env, was.id, false)).task });
}
async function taskStatus(u, env, b) {
  if (typeof b.id !== 'string' || !b.id) return taskErr('Bad task id');
  const was = await taskOf(env, u, b.id); if (!was) return taskGone();
  if (typeof b.status !== 'string' || !TASK_STATUS.has(b.status)) return taskErr('Unknown status');
  if (b.status === was.status) return json({ task: (await taskLoad(env, was.id, false)).task });
  const now = Date.now(), done = b.status === 'done', st = []; let nid = null;
  const card = await taskCardOf(env, was.id); // fix-chat-task-link: an item made from a chat card
  if (card && !(await chatRoom(env, u, card.chat))) return fail(403, 'permission_denied', 'This task is in a chat you are not in any more. Ask someone in that chat to change it.');
  // the card takes the same state as the task, in the same batch (only a member of its chat may change it)
  const cardSt = card && card.st !== (done ? 'done' : 'open') ? [chatBump(env, card.chat), env.DB.prepare(`UPDATE chat_tasks SET st = ?2, done_by = CASE WHEN ?2 = 'done' THEN ?3 ELSE NULL END, done_at = CASE WHEN ?2 = 'done' THEN ?4 ELSE NULL END, ver = (SELECT ver FROM chat_rooms WHERE id = chat_tasks.chat) WHERE msg = ?1 AND st != ?2 AND EXISTS (SELECT 1 FROM chat_members WHERE chat = chat_tasks.chat AND uid = ?3 AND gone = 0)`).bind(card.msg, done ? 'done' : 'open', u.op, now), chatcTaskSync(env, card.chat, card.msg)] : [];
  if (done && was.repeat && was.repeat !== 'never') {
    // F10-001 / F09-003: the claim (open -> done), its activity and the next repeat are ONE batch: all or nothing, so a failed try leaves the task open and a retry works.
    // Every write after the claim is guarded by (SELECT changes()) = 1, which holds only when the claim changed a row (a skipped insert leaves it 0, so the rest is skipped too).
    // The next repeat is made once: it is skipped when this task already has a 'next repeat made' line.
    const gate = '(SELECT changes()) = 1';
    st.push(env.DB.prepare("UPDATE tasks SET status = 'done', done_at = ?1, updated_at = ?1 WHERE id = ?2 AND status != 'done'").bind(now, was.id));
    st.push(env.DB.prepare(`INSERT INTO task_activity (task_id, uid, what, at) SELECT ?1, ?2, 'moved to Done', ?3 WHERE ${gate}`).bind(was.id, u.op, now));
    // a repeating task: the next one is made now, due after the day (or week) of this one
    const ids = JSON.stringify([was.id]), items = (await taskItemsQ(env, ids).all()).results;
    // CT67: only people who can still sign in (not deleted, not deactivated) are copied onto the next one (the rule of taskVals)
    const people = (await env.DB.prepare(`SELECT a.uid FROM task_assignees a JOIN docs d ON d.col = 'ops' AND d.id = a.uid AND d.deleted = 0 AND COALESCE(json_extract(d.data, '$.active'), 1) != 0 WHERE a.task_id = ?1 ORDER BY a.uid`).bind(was.id).all()).results;
    // batch 2 bug 97: the next due date is counted from the later of the old due date and today, so an overdue repeat is not made overdue again; CT57: it stops at 9999-12-31
    const td = istToday(), base = was.due && dateOk(was.due) && was.due > td ? was.due : td, next = addDays(base, was.repeat === 'weekly' ? 7 : 1), due = /^\d{4}-\d{2}-\d{2}$/.test(next) && next <= TASK_MAX_DUE ? next : TASK_MAX_DUE; nid = taskNew();
    const maker = was.by_uid === 'dev' || await env.DB.prepare("SELECT 1 AS y FROM docs d WHERE d.col = 'ops' AND d.id = ?1 AND d.deleted = 0 AND COALESCE(json_extract(d.data, '$.active'), 1) != 0").bind(was.by_uid).first() ? was.by_uid : u.op; // CT46
    st.push(env.DB.prepare(`INSERT INTO tasks (id, title, status, priority, due, due_time, project_id, by_uid, created_at, updated_at, done_at, repeat, description, source)
      SELECT ?1, ?2, 'todo', ?3, ?4, ?5, ?6, ?7, ?8, ?8, NULL, ?9, ?10, ?11 WHERE ${gate} AND NOT EXISTS (SELECT 1 FROM task_activity WHERE task_id = ?12 AND what LIKE 'next repeat made%')`)
      .bind(nid, was.title, was.priority, due, was.due_time || '', was.project_id || null, maker, now, was.repeat, was.description || '', /^chat/.test(was.source || '') ? 'chat' : (was.source || 'manual'), was.id));
    people.forEach(p => st.push(env.DB.prepare(`INSERT OR IGNORE INTO task_assignees (task_id, uid) SELECT ?1, ?2 WHERE ${gate}`).bind(nid, p.uid)));
    items.forEach((it, i) => st.push(env.DB.prepare(`INSERT INTO task_items (task_id, text, done, pos) SELECT ?1, ?2, 0, ?3 WHERE ${gate}`).bind(nid, it.text, i + 1)));
    st.push(env.DB.prepare(`INSERT INTO task_activity (task_id, uid, what, at) SELECT ?1, ?2, ?3, ?4 WHERE ${gate}`).bind(nid, u.op, 'made as the next repeat, due ' + due, now));
    st.push(env.DB.prepare(`INSERT INTO task_activity (task_id, uid, what, at) SELECT ?1, ?2, ?3, ?4 WHERE ${gate}`).bind(was.id, u.op, 'next repeat made, due ' + due, now));
    st.push(...cardSt);
    await env.DB.batch(st);
    const spawned = await env.DB.prepare('SELECT 1 AS x FROM tasks WHERE id = ?1').bind(nid).first();
    return json({ task: (await taskLoad(env, was.id, false)).task, next_task: spawned ? (await taskLoad(env, nid, false)).task : null });
  }
  st.push(env.DB.prepare('UPDATE tasks SET status = ?1, done_at = ?2, updated_at = ?3 WHERE id = ?4').bind(b.status, done ? now : null, now, was.id));
  st.push(taskActQ(env, was.id, u.op, done ? 'moved to Done' : was.status === 'done' ? 'reopened, moved to ' + TASK_LBL[b.status] : 'moved to ' + TASK_LBL[b.status], now));
  st.push(...cardSt);
  await env.DB.batch(st);
  return json({ task: (await taskLoad(env, was.id, false)).task, next_task: null });
}
async function taskComment(u, env, b) {
  if (typeof b.id !== 'string' || !b.id) return taskErr('Bad task id');
  const was = await taskOf(env, u, b.id); if (!was) return taskGone();
  if (await taskRateN(env, u.op, 'comment', was.id, Date.now()) >= TASK_PER_MIN) return taskBusy(); // R23 (F09-008: the rate rows, not the comments that are still there)
  const text = typeof b.text === 'string' ? b.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!text || cpLen(text) > TASK_MAX.commentText || TASK_CTRL_TEXT.test(text)) return taskErr('Write a comment (2,000 letters at most)');
  const now = Date.now();
  // the limit is checked and the comment saved in one statement: two at once cannot both pass the 500th place
  // one batch: the comment, its 'comment added' line and the updated_at bump. The line and the bump run only when this comment was saved
  // (the insert is refused past 500), so a failed batch leaves neither the comment nor the line.
  const saved = `EXISTS (SELECT 1 FROM task_comments WHERE task_id = ?1 AND uid = ?2 AND at = ?4 AND text = ?3)`;
  const out = await env.DB.batch([
    env.DB.prepare(`INSERT INTO task_comments (task_id, uid, text, at) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM task_comments WHERE task_id = ?1) < ${TASK_MAX.comments} RETURNING id, uid, text, at`).bind(was.id, u.op, text, now),
    env.DB.prepare(`INSERT INTO task_activity (task_id, uid, what, at) SELECT ?1, ?2, 'comment added', ?4 WHERE ${saved}`).bind(was.id, u.op, text, now),
    env.DB.prepare(`UPDATE tasks SET updated_at = ?4 WHERE id = ?1 AND ${saved}`).bind(was.id, u.op, text, now)]);
  const c = out[0].results && out[0].results[0];
  if (!c) return taskErr('This task has 500 comments already. Start a new task.');
  await env.DB.batch([taskRateQ(env, u.op, 'comment', was.id, now), taskRateTidy(env, now)]); // the comment line and the bump are in the batch above
  const nm = await env.DB.prepare(`SELECT COALESCE((SELECT json_extract(d.data, '$.name') FROM docs d WHERE d.col = 'ops' AND d.id = ?1 AND d.deleted = 0), CASE WHEN ?1 = 'dev' THEN 'Admin' ELSE 'Former user' END) AS name`).bind(u.op).first();
  return json({ comment: { id: c.id, uid: c.uid, name: nm.name, text: c.text, at: c.at } });
}
async function taskCommentDel(u, env, b) {
  if (typeof b.id !== 'string' || !b.id) return taskErr('Bad task id');
  const was = await taskOf(env, u, b.id); if (!was) return taskGone();
  const cid = typeof b.comment_id === 'number' ? b.comment_id : /^\d{1,15}$/.test(String(b.comment_id)) ? Number(b.comment_id) : NaN;
  if (!Number.isSafeInteger(cid) || cid < 1) return taskErr('Bad comment');
  const c = await env.DB.prepare(`SELECT id, uid, (SELECT json_extract(d.data, '$.name') FROM docs d WHERE d.col = 'ops' AND d.id = task_comments.uid AND d.deleted = 0) AS author FROM task_comments WHERE id = ?1 AND task_id = ?2`).bind(cid, was.id).first();
  if (!c) return taskErr('This comment is not there any more');
  if (c.uid !== u.op && u.level !== 'admin') return fail(403, 'permission_denied', 'Only the person who wrote the comment, or an admin, can delete it');
  const now = Date.now();
  await env.DB.batch([env.DB.prepare('DELETE FROM task_comments WHERE id = ?1 AND task_id = ?2').bind(cid, was.id), taskActQ(env, was.id, u.op, 'comment by ' + (c.author || (c.uid === 'dev' ? 'Admin' : 'Former user')) + ' deleted', now), env.DB.prepare('UPDATE tasks SET updated_at = ?1 WHERE id = ?2').bind(now, was.id)]);
  return json({ ok: true, task: (await taskLoad(env, was.id, false)).task });
}
async function taskItemEdit(u, env, b) { // checklist: add (text), tick or untick (item_id, done), rename (item_id, text), remove (item_id, remove: true)
  if (typeof b.id !== 'string' || !b.id) return taskErr('Bad task id');
  const was = await taskOf(env, u, b.id); if (!was) return taskGone();
  const text = b.text === undefined ? undefined : typeof b.text === 'string' ? b.text.trim() : null;
  if (text === null || (text !== undefined && (!text || cpLen(text) > TASK_MAX.itemText || TASK_CTRL.test(text)))) return taskErr('Checklist items are 1 to 200 letters');
  if (b.done !== undefined && typeof b.done !== 'boolean') return taskErr('Bad tick');
  if (b.remove !== undefined && typeof b.remove !== 'boolean') return taskErr('Bad request');
  const now = Date.now(), st = [];
  if (await taskRateN(env, u.op, 'item', '', now) >= TASK_PER_MIN) return taskBusy(); // F09-010: ticks and renames are limited too
  if (b.item_id == null) { // add
    if (text === undefined || b.remove || b.done !== undefined) return taskErr('Write the checklist item');
    const ins = await env.DB.prepare(`INSERT INTO task_items (task_id, text, done, pos) SELECT ?1, ?2, 0, (SELECT COALESCE(MAX(pos), 0) + 1 FROM task_items WHERE task_id = ?1)
      WHERE (SELECT COUNT(*) FROM task_items WHERE task_id = ?1) < ${TASK_MAX.items} RETURNING id`).bind(was.id, text).first();
    if (!ins) return taskErr('A task can have 50 checklist items at most');
    st.push(taskActQ(env, was.id, u.op, 'checklist item added: ' + text, now));
  } else {
    const iid = typeof b.item_id === 'number' ? b.item_id : /^\d{1,15}$/.test(String(b.item_id)) ? Number(b.item_id) : NaN;
    if (!Number.isSafeInteger(iid) || iid < 1) return taskErr('Bad checklist item');
    const it = await env.DB.prepare('SELECT id, text, done FROM task_items WHERE id = ?1 AND task_id = ?2').bind(iid, was.id).first();
    if (!it) return taskErr('No such checklist item');
    if (b.remove === true) {
      st.push(env.DB.prepare('DELETE FROM task_items WHERE id = ?1 AND task_id = ?2').bind(iid, was.id), taskActQ(env, was.id, u.op, 'checklist item removed: ' + it.text, now));
    } else {
      if (text !== undefined && text !== it.text) { st.push(env.DB.prepare('UPDATE task_items SET text = ?1 WHERE id = ?2').bind(text, iid), taskActQ(env, was.id, u.op, 'checklist item renamed: ' + it.text + ' -> ' + text, now)); }
      if (b.done !== undefined && !!it.done !== b.done) { st.push(env.DB.prepare('UPDATE task_items SET done = ?1 WHERE id = ?2').bind(b.done ? 1 : 0, iid), taskActQ(env, was.id, u.op, (b.done ? 'checklist item ticked: ' : 'checklist item unticked: ') + it.text, now)); }
      if (!st.length) return json({ task: (await taskLoad(env, was.id, false)).task });
    }
  }
  st.push(env.DB.prepare('UPDATE tasks SET updated_at = ?1 WHERE id = ?2').bind(now, was.id), taskRateQ(env, u.op, 'item', '', now), taskRateTidy(env, now));
  await env.DB.batch(st);
  return json({ task: (await taskLoad(env, was.id, false)).task });
}
async function taskDelete(u, env, b) {
  if (typeof b.id !== 'string' || !b.id) return taskErr('Bad task id');
  const was = await taskOf(env, u, b.id); if (!was) return taskGone();
  if (was.by_uid !== u.op && u.level !== 'admin') return fail(403, 'permission_denied', 'Only the person who made the task, or an admin, can delete it');
  if (await taskCardOf(env, was.id)) return fail(400, 'invalid_argument', 'This task was made from a chat card. Cancel the card in the chat to remove it.'); // F18-004: the card would stay open
  await env.DB.batch([env.DB.prepare('INSERT INTO task_deleted (task_id, title, by_uid, uid, at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(was.id, was.title, was.by_uid, u.op, Date.now())].concat(['task_items', 'task_comments', 'task_activity', 'task_assignees'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE task_id = ?1`).bind(was.id)), [env.DB.prepare('DELETE FROM tasks WHERE id = ?1').bind(was.id)])); // the chat card (if any) stays
  return json({ ok: true });
}
async function taskProjectNew(u, env, b) {
  const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim() : '';
  if (!name || cpLen(name) > TASK_MAX.projectName || TASK_CTRL.test(name)) return taskErr('A project name is 1 to 60 letters');
  // F07-002: the same name in any capitals, non-ASCII too (SQLite lower() folds ASCII only): the names are compared here, at most 200 of them
  const key = name.normalize('NFC').toLowerCase();
  const find = async () => { const { results } = await env.DB.prepare('SELECT id, name, created_by, created_at FROM task_projects').all(); return results.find(r => String(r.name).normalize('NFC').toLowerCase() === key) || null; };
  const have = await find(); if (have) return json({ project: have, existed: true }); // the same name (any capitals) is the same project
  // CT91: the 200 cap and the "not there yet" test are checked in the same insert (two people at the same moment cannot both pass)
  const ts = Date.now();
  await env.DB.prepare('INSERT INTO task_projects (id, name, created_by, created_at) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM task_projects) < ?5 AND NOT EXISTS (SELECT 1 FROM task_projects WHERE lower(name) = lower(?2))').bind(taskNew(), name, u.op, ts, TASK_MAX.projects).run();
  const made = await find(); if (!made) return taskErr('There are 200 projects already, or this name was just added by someone else');
  return json({ project: made, existed: made.created_at !== ts }); // existed: another call added it first, so the app must not say "Project added" 
}
// The EDP-only role (EDP reports and chat, no Tasks) for a saved operator record; admins are never EDP-only.
// R81: GET /api/tasks/people: everyone a task can be given to, the asker included: every active user, of every company (the rule of taskVals).
async function taskPeople(u, env) {
  const { results } = await env.DB.prepare("SELECT id, data FROM docs WHERE col='ops' AND deleted=0").all(), out = [];
  for (const r of results) { let o; try { o = JSON.parse(r.data); } catch (e) { continue; }
    if (!o || typeof o !== 'object' || o.active === false || o.active === 0) continue;
    out.push({ id: r.id, name: String(o.name || '') }); }
  return json({ people: out });
}
async function taskProjects(env) {
  const { results } = await env.DB.prepare('SELECT id, name, created_by, created_at FROM task_projects ORDER BY name COLLATE NOCASE LIMIT ?1').bind(TASK_MAX.projects).all();
  return json({ projects: results });
}
async function taskGet(u, env, url) {
  const id = url.searchParams.get('id') || ''; if (!id) return taskErr('Bad task id');
  const was = await taskOf(env, u, id); if (!was) return taskGone();
  return json(await taskLoad(env, was.id, true));
}
// The list: the tasks the user may see, in one view, a page at a time (newest change first). Statements: the page, then the people
// and the checklist of those tasks in one batch (3 in all; 1 when the page is empty).
async function taskList(u, env, url) {
  const q = k => url.searchParams.get(k) || '', view = q('view') || 'mine', status = q('status'), project = q('project'), bef = q('before'), befId = q('before_id');
  if (!TASK_VIEW.has(view)) return taskErr('Unknown view');
  if (status && !TASK_STATUS.has(status)) return taskErr('Unknown status');
  if (project && !TASK_ID.test(project)) return taskErr('Unknown project');
  if (bef && !/^\d{1,15}$/.test(bef)) return taskErr('Bad paging');
  if (!!bef !== !!befId || (befId && !TASK_ID.test(befId))) return taskErr('Bad paging');
  const args = [], P = v => { args.push(v); return '?' + args.length; };
  const uid = P(u.op), sees = `(${P(u.level === 'admin' ? 1 : 0)} = 1 OR t.by_uid = ${uid} OR EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = t.id AND a.uid = ${uid}))`;
  const conds = [];
  if (view === 'mine') conds.push(`EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = t.id AND a.uid = ${uid})`, "t.status != 'done'");
  else if (view === 'given') conds.push(`t.by_uid = ${uid}`, "t.status != 'done'");
  else {
    conds.push(sees);
    if (view === 'overdue') { // a task due today at a time (IST HH:MM) that has passed is overdue too
      const today = istToday(), nowHm = new Date(Date.now() + 19800000).toISOString().slice(11, 16);
      conds.push(`t.due != '' AND (t.due < ${P(today)} OR (t.due = ${P(today)} AND t.due_time != '' AND t.due_time < ${P(nowHm)})) AND t.status != 'done'`);
    }
    else if (view === 'done') conds.push("t.status = 'done'");
  }
  conds.push(TASK_CHAT_SEE(P(u.level === 'admin' ? 1 : 0), uid)); // EON-F18-001: chat-linked tasks only for people still in that chat
  if (status) conds.push('t.status = ' + P(status));
  if (project) conds.push('t.project_id = ' + P(project));
  if (bef) { const bt = P(+bef), bi = P(befId); conds.push(`(t.updated_at < ${bt} OR (t.updated_at = ${bt} AND t.id < ${bi}))`); }
  const lim = P(TASK_MAX.page + 1);
  const { results } = await env.DB.prepare(`${TASK_SELECT} WHERE ${conds.join(' AND ')} ORDER BY t.updated_at DESC, t.id DESC LIMIT ${lim}`).bind(...args).all();
  const more = results.length > TASK_MAX.page, rows = results.slice(0, TASK_MAX.page);
  let people = [], items = [];
  if (rows.length) { const ids = JSON.stringify(rows.map(r => r.id)), out = await env.DB.batch([taskPeopleQ(env, ids), taskItemsQ(env, ids)]); people = out[0].results; items = out[1].results; }
  const PE = new Map(), IT = new Map();
  people.forEach(p => { if (!PE.has(p.t)) PE.set(p.t, []); PE.get(p.t).push(p); });
  items.forEach(i => { if (!IT.has(i.t)) IT.set(i.t, []); IT.get(i.t).push(i); });
  const last = rows[rows.length - 1];
  return json({ tasks: rows.map(r => taskJson(r, PE.get(r.id) || [], IT.get(r.id) || [])), more, next: more && last ? { before: last.updated_at, before_id: last.id } : null });
}
// Do not disturb (26 Dec 2026): my own switch for Tasks alerts. Kept on my user record (the ops doc, field tkDnd), so no new table.
async function taskDnd(u, env, b) {
  if (typeof b.on !== 'boolean') return taskErr('Bad switch value');
  await env.DB.prepare("UPDATE docs SET data=json_set(data,'$.tkDnd',json(?)), seq=(SELECT COALESCE(MAX(seq),0)+1 FROM docs) WHERE col='ops' AND id=? AND deleted=0").bind(b.on ? 'true' : 'false', String(u.op)).run();
  return json({ ok: true, on: b.on });
}
const TASK_POST = { create: taskCreate, update: taskUpdate, status: taskStatus, comment: taskComment, item: taskItemEdit, delete: taskDelete, project: taskProjectNew, 'comment-del': taskCommentDel, dnd: taskDnd };
// The tasks routes: signed in already (onRequest); every company has Tasks; a viewer only reads.
async function tasksRoute(u, env, request, url, parts) {
  if (!coOk(u, 'tasks')) return fail(403, 'permission_denied', 'Tasks are not on for your role');
  const b = parts[1] || '';
  if (request.method === 'HEAD' && ['list', 'get', 'projects', 'people'].includes(b)) return new Response(null, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } }); // a HEAD costs no query
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (b === 'list') return await taskList(u, env, url);
    if (b === 'get') return await taskGet(u, env, url);
    if (b === 'projects') return await taskProjects(env);
    if (b === 'people') return await taskPeople(u, env);
    return fail(404, 'not_found', 'Unknown');
  }
  if (request.method !== 'POST') return fail(405, 'method_not_allowed', 'Use GET or POST', { allow: 'GET, POST' });
  if (u.level === 'view') return fail(403, 'permission_denied', 'Your role can read tasks, not change them');
  const F = Object.prototype.hasOwnProperty.call(TASK_POST, b) ? TASK_POST[b] : null;
  if (!F) return fail(404, 'not_found', 'Unknown');
  let j; try { j = await request.json(); } catch (e) { return taskErr('Bad JSON'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return taskErr('Bad request');
  return await F(u, env, j);
}

const POST_ONLY = new Set(['login', 'logout', 'write', 'serial', 'invoice', 'lock', 'ai']), GET_ONLY = new Set(['me', 'sync', 'doc', 'att', 'brand', 'logo', 'logs']);
export async function onRequest(context) {
  const { request, env } = context;
  let yjPre = null;
  try {
    const url = new URL(request.url);
    let parts; try { parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent); } catch (e) { return fail(400, 'invalid_argument', 'Bad address'); }
    if (!env.DB) return fail(500, 'unavailable', 'D1 database is not connected (binding DB)');
    // Wrong method: say which one is right.
    if (POST_ONLY.has(parts[0]) && request.method !== 'POST') return fail(405, 'method_not_allowed', 'Use POST', { allow: 'POST' });
    const rm = request.method === 'HEAD' ? 'GET' : request.method;
    if (GET_ONLY.has(parts[0]) && rm !== 'GET') return fail(405, 'method_not_allowed', 'Use GET', { allow: 'GET, HEAD' });
    // Same-site only: blocks other websites from posting with someone's sign-in.
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const o = request.headers.get('origin');
      if (o && o !== url.origin) return fail(403, 'permission_denied', 'Wrong origin');
      if (!o) { // no Origin header: the browser's Fetch-Metadata or Referer must say same-site
        const sfs = request.headers.get('sec-fetch-site'), ref = request.headers.get('referer');
        let refOk = false; try { refOk = !!ref && new URL(ref).origin === url.origin; } catch (e) {}
        if (sfs ? !['same-origin', 'none'].includes(sfs) : !refOk) return fail(403, 'permission_denied', 'Wrong origin');
      }
      if ((request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() !== 'application/json') return fail(415, 'invalid_argument', 'Send JSON (content-type: application/json)');
    }
    const a = parts[0], m = rm;
    if (m === 'POST' && a === 'login') return await login(env, request, url);
    if (m === 'POST' && a === 'logout') return await logout(env, request, url);
    if (m === 'GET' && a === 'brand') { // logo and name for the sign-in page (nothing private)
      const g = async id => { const r = await env.DB.prepare("SELECT data FROM docs WHERE col='settings' AND id=? AND deleted=0").bind(id).first(); return r ? JSON.parse(r.data) : {}; };
      const [br, mn] = await Promise.all([g('brand'), g('main')]);
      return json({ logo: LOGO_RE.test(br.logo || '') ? logoLink(br) : '', company: String(mn.company || '') }, 200, { 'cache-control': 'public, max-age=300' });
    }
    if (m === 'GET' && a === 'logo') { // P15: the company logo as a picture file, cached by the browser (the link changes with the logo)
      const r = await env.DB.prepare("SELECT data FROM docs WHERE col='settings' AND id='brand' AND deleted=0").first(); const br = r ? JSON.parse(r.data) : {};
      const mt = LOGO_RE.exec(br.logo || ''); if (!mt) return fail(404, 'not_found', 'No logo');
      let bin; try { bin = Uint8Array.from(atob(br.logo.slice(mt[0].length)), c => c.charCodeAt(0)); } catch (e) { return fail(404, 'not_found', 'No logo'); } // R189: a damaged logo is "no logo", not a server error
      return new Response(bin, { headers: { 'content-type': 'image/' + mt[1], 'cache-control': url.searchParams.get('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=300', 'x-content-type-options': 'nosniff', ...SEC, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });
    }
    // Yamuna Ji: the person's Yamuna Ji row and the settings are asked from the Yamuna Ji database while the sign-in is checked in
    // the main one (two trips together instead of one after the other). The answer is used only for the same signed-in person.
    yjPre = parts[0] === 'yj' && env.YJ_DB ? yjPeek(request, env, url) : null;
    const u = await whoIs(request, env);
    if (!u) return fail(401, 'unauthenticated', 'Sign in with your name and PIN');
    const res = await route(u, url, parts);
    if (u.renew && res.status < 400 && !(parts[0] === 'yj' && parts[1] === 'ping')) res.headers.append('set-cookie', await cookieFor(env, u, url, u.renew)); // still in use: the sign-in moves on (the Yamuna Ji ping is the page asking by itself, not the person: it does not count as use)
    return res;
  } catch (e) {
    console.error('api error', request.method, new URL(request.url).pathname, e && (e.stack || e.message || e));
    return fail(500, 'unavailable', 'Server error');
  }
  async function route(u, url, parts) { // signed-in requests
    const [a, b, c] = parts, m = request.method === 'HEAD' ? 'GET' : request.method; // R188: a HEAD is routed as the GET it stands for (it was 404 on every signed-in route)
    if (m === 'GET' && a === 'me') return await me(u, env);
    if (Object.prototype.hasOwnProperty.call(CO_API, a) && !coOk(u, CO_API[a])) return fail(403, 'permission_denied', 'Not in the ' + CO_NAME[CO_API[a]] + ' company');
    if (m === 'GET' && a === 'sync') return await sync(u, env, url);
    if (m === 'GET' && a === 'doc' && b && c) return await getDoc(u, env, b, c);
    if (m === 'GET' && a === 'logs') { // P51: the whole activity log, only for those who may read it, only when asked
      if (!canRead(u, 'log')) return fail(403, 'permission_denied');
      const lim = Math.min(1000, Math.max(1, parseInt(url.searchParams.get('limit') || '500', 10) || 500)), bef = Math.max(0, parseInt(url.searchParams.get('before') || '0', 10) || 0);
      // bid: the id of the last row of the page before. Rows saved in the same moment (one save, a restore) share one time; "older than
      // that time" alone skipped the rest of them at a page edge. Without bid it works as before.
      const bid = String(url.searchParams.get('bid') || ''), paged = url.searchParams.get('before') != null && (bef > 0 || bid) ? 1 : 0;
      const { results } = await env.DB.prepare("SELECT id, data, at FROM docs WHERE col='log' AND deleted=0 AND (?1 = 0 OR COALESCE(at,0) < ?2 OR (?3 != '' AND COALESCE(at,0) = ?2 AND id < ?3)) ORDER BY COALESCE(at,0) DESC, id DESC LIMIT ?4").bind(paged, bef, bid, lim + 1).all();
      return json({ docs: results.slice(0, lim).map(r => [r.id, r.data, r.at || 0]), more: results.length > lim });
    }
    if (m === 'GET' && a === 'att') return await attPage(u, env, url);
    if (a === 'chat') return await chat(u, env, request, url, parts);
    if (a === 'tasks') return await tasksRoute(u, env, request, url, parts);
    if (a === 'yj') return await yjRoute(u, env, request, url, parts, coOk(u, 'yamuna'), yjPre ? await yjPre : null); // Yamuna Ji company module (yj/): own database (YJ_DB), own router
    if (m === 'POST' && a === 'write') return await write(u, env, request);
    if (m === 'POST' && a === 'ops' && b === 'pin') return await opsPin(u, env, request);
    if (m === 'POST' && a === 'invoice') return await invoiceNo(u, env, request);
    if (m === 'POST' && a === 'serial') { // unique numbers: one counter each, never handed out twice
      if (!canWrite(u, 'txns')) return fail(403, 'permission_denied', 'Not allowed');
      let n = 0, k = 'piece'; try { const j = await request.json(); n = Math.floor(Number(j.n)); if (j.k) k = String(j.k); } catch (e) {}
      if (k !== 'piece') return fail(400, 'invalid_argument', 'Unknown counter'); // invoice numbers come only from POST /api/invoice (this route let any dispatch user skip numbers in the series)
      // c1.9: any staff user could use up numbers, whatever the role: piece IDs need a right to enter stock (or Aging),
      // invoice numbers a right on Dispatch (or the ledger, where dispatch challans are opened too).
      if (!(k === 'piece' ? has(u, 'aging', 'e') || [...TXN_SCR, 'count'].some(s => has(u, s, 'a') || has(u, s, 'e')) : ['a', 'e'].some(a => has(u, 'out', a)) || has(u, 'ledger', 'v'))) return fail(403, 'permission_denied', 'Not allowed');
      if (!(n >= 1 && n <= (k === 'piece' ? 5000 : 10))) return fail(400, 'invalid_argument', 'n is out of range');
      const r = await env.DB.prepare("INSERT INTO counters (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = v + excluded.v RETURNING v").bind(k, n).first();
      return json({ from: r.v - n + 1, to: r.v });
    }
    // T79: the number counters (piece IDs, GST invoice numbers) go into the backup, and a restore never sets one lower than it is.
    const CTR_RE = /^(piece|inv-[0-9-]{1,12})$/;
    if (m === 'GET' && a === 'counters') {
      if (u.level !== 'admin') return fail(403, 'permission_denied', 'Only an admin can read the counters');
      const { results } = await env.DB.prepare("SELECT k, v FROM counters WHERE k = 'piece' OR k LIKE 'inv-%'").all();
      return json({ counters: Object.fromEntries(results.filter(r => CTR_RE.test(r.k)).map(r => [r.k, +r.v || 0])) });
    }
    if (m === 'POST' && a === 'counters') {
      if (u.level !== 'admin') return fail(403, 'permission_denied', 'Only an admin can restore the counters');
      let j = {}; try { j = (await request.json()) || {}; } catch (e) {}
      const list = Object.entries(j.counters && typeof j.counters === 'object' ? j.counters : {}).filter(([k, v]) => CTR_RE.test(k) && Number.isSafeInteger(+v) && +v >= 0 && +v < 1e12);
      if (list.length > 100) return fail(400, 'invalid_argument', 'Too many counters');
      await env.DB.batch(list.map(([k, v]) => env.DB.prepare("INSERT INTO counters (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = MAX(counters.v, excluded.v)").bind(k, +v)));
      return json({ ok: true, n: list.length });
    }
    if (m === 'POST' && a === 'lock') { // a short lock every device sees, e.g. while "Give IDs" runs
      let j = {}; try { j = (await request.json()) || {}; } catch (e) {}
      const k = String(j.k || ''); if (!/^[a-z]{1,20}$/.test(k)) return fail(400, 'invalid_argument', 'Bad lock name');
      // only the lock names the app uses, each behind its own module right; the EDP-only role never takes an ERP lock
      const LOCK_RIGHT = { tags: ['aging', 'e'] };
      if (!LOCK_RIGHT[k] || u.level === 'view' || edpOnly(u) || !coOk(u, 'eon') || !has(u, ...LOCK_RIGHT[k])) return fail(403, 'permission_denied', 'Not allowed');
      const now = Date.now(), who = opNum(u.op);
      if (j.free) { // only the one who took the lock may give it back, while it is still held
        const own = await env.DB.prepare("SELECT v FROM counters WHERE k=?").bind('lockop:' + k).first(), held = await env.DB.prepare("SELECT v FROM counters WHERE k=?").bind('lock:' + k).first();
        if (own && own.v !== who && held && held.v > now) return fail(403, 'permission_denied', 'Another person holds this lock');
        await env.DB.prepare("UPDATE counters SET v=0 WHERE k=?").bind('lock:' + k).run(); return json({ ok: true }); }
      const ms = Math.min(600000, Math.max(5000, +j.ms || 120000));
      // one batch: take the lock if it is free, and record the owner only if this call holds it (its expiry is the token)
      const expiry = now + ms;
      const [, owner] = await env.DB.batch([
        // F19-002: the same person asking again (lockop = who) extends the lock it holds
        env.DB.prepare("INSERT INTO counters (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE counters.v < ?3 OR (SELECT v FROM counters WHERE k = ?4) = ?5").bind('lock:' + k, expiry, now, 'lockop:' + k, who),
        env.DB.prepare("INSERT INTO counters (k, v) SELECT 'lockop:' || ?1, ?2 WHERE (SELECT v FROM counters WHERE k = 'lock:' || ?1) = ?3 ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, who, expiry)]);
      const held = (await env.DB.prepare("SELECT v FROM counters WHERE k = ?").bind('lock:' + k).first());
      return json({ ok: !!held && held.v === expiry });
    }
    // F11-013: the assistant is for users with at least one screen right (chat alone does not count), so a chat-only role cannot spend the Claude budget.
    if (m === 'POST' && a === 'ai') return !coOk(u, 'eon') ? fail(403, 'permission_denied', 'Not in the EON company') : (u.level === 'admin' || Object.keys(u.R || {}).some(k => k !== 'chat' && has(u, k, 'v')) || ['store', 'returns'].some(k => has(u, k, 'v'))) ? await ai(u, env, request, context) : fail(403, 'permission_denied', 'Your role has no screen right for the assistant');
    return fail(404, 'not_found', 'Unknown address');
  }
}
