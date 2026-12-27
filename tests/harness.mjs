// Test harness: runs the API (functions/api/[[path]].js) against an in-memory SQLite that stands in for D1.
// Made-up data only. Run: node tests/server.test.mjs
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const apiUrl = pathToFileURL(path.join(root, 'functions/api/[[path]].js')).href;

class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...a) { return new Stmt(this.db, this.sql, a.map(v => (v === undefined ? null : typeof v === 'boolean' ? +v : v))); }
  _all() { const s = this.db.prepare(this.sql); if (/^\s*(select|with|pragma)/i.test(this.sql) || /returning/i.test(this.sql)) return s.all(...this.args); this.changes = s.run(...this.args).changes; return []; }
  async all() { return { results: this._all().map(r => ({ ...r })) }; }
  async first() { const r = this._all()[0]; return r ? { ...r } : null; }
  async run() { this._all(); return { success: true, meta: { changes: this.changes || 0 } }; } // meta.changes as D1 gives it
}
export function makeDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(path.join(root, 'schema.sql'), 'utf8'));
  db.exec(readFileSync(path.join(root, 'schema-chat.sql'), 'utf8')); // team chat tables
  db.exec(readFileSync(path.join(root, 'schema-chat-a.sql'), 'utf8')); // chat a: files and voice notes
  db.exec(readFileSync(path.join(root, 'schema-chat-b.sql'), 'utf8')); // team chat b: reactions, pins
  db.exec(readFileSync(path.join(root, 'schema-chat-c.sql'), 'utf8')); // chat c: tasks and polls
  db.exec(readFileSync(path.join(root, 'schema-chat-d.sql'), 'utf8')); // chat d: announcement chats
  db.exec(readFileSync(path.join(root, 'schema-chat-e.sql'), 'utf8')); // chat e: read times, mute, presence, typing
  db.exec(readFileSync(path.join(root, 'schema-chat-f.sql'), 'utf8')); // team chat: one message per device message id
  db.exec(readFileSync(path.join(root, 'schema-chat-h.sql'), 'utf8')); // chat h: earlier messages hidden from a person added (again)
  db.exec(readFileSync(path.join(root, 'schema-writeids.sql'), 'utf8')); // T57: request ids of saves
  db.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8')); // Tasks, and the link to chat task cards (a chat card makes a Tasks item)
  return {
    raw: db,
    prepare: sql => new Stmt(db, sql),
    async batch(list) {
      db.exec('BEGIN');
      try { const out = list.map(s => ({ results: s._all().map(r => ({ ...r })) })); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  };
}
export async function makeApp(extraEnv = {}) {
  const mod = await import(apiUrl + '?t=' + Math.random());
  const DB = makeDb();
  const env = { DB, DEV_USER: 'admin', SESSION_SECRET: 'test-secret-not-real', ...extraEnv };
  const waits = [];
  const call = async (method, p, body, who, headers = {}) => {
    const h = { ...headers }; if (who) h['x-dev-user'] = who;
    if (method !== 'GET') { h['content-type'] = 'application/json'; h.origin = 'http://localhost'; }
    const req = new Request('http://localhost/api/' + p, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const res = await mod.onRequest({ request: req, env, waitUntil: x => waits.push(x) });
    let j = null; const txt = await res.text(); try { j = JSON.parse(txt); } catch (e) { j = txt; }
    return { status: res.status, body: j, headers: res.headers };
  };
  const seed = (col, id, data) => DB.raw.prepare("INSERT INTO docs (col,id,data,deleted,by,at,seq) VALUES (?,?,?,0,'seed',?,(SELECT COALESCE(MAX(seq),0)+1 FROM docs))").run(col, id, JSON.stringify(data), Date.now() - 100000);
  const doc = (col, id) => { const r = DB.raw.prepare('SELECT data, deleted FROM docs WHERE col=? AND id=?').get(col, id); return r && !r.deleted ? JSON.parse(r.data) : null; };
  const write = (ops, who, extra = {}) => call('POST', 'write', { ops, ...extra }, who);
  return { env, DB, call, seed, doc, write, mod };
}
let pass = 0, failN = 0; const fails = [];
export async function test(name, fn) {
  try { await fn(); pass++; console.log('ok   - ' + name); }
  catch (e) { failN++; fails.push(name); console.log('FAIL - ' + name + '\n       ' + String(e && e.message || e).split('\n')[0]); }
}
export function eq(a, b, msg) { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error((msg || 'not equal') + ': got ' + A + ', want ' + B); }
export function ok(v, msg) { if (!v) throw new Error(msg || 'not true'); }
export function done() { console.log(`\n${pass} passed, ${failN} failed`); if (failN) { console.log('failed: ' + fails.join(' | ')); process.exitCode = 1; } }
export const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
