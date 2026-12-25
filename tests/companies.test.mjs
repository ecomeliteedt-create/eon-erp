// Companies: membership enforcement on the API (EON, EDP, Chat, Tasks, Admin). Made-up users and data only.
// Run: node --no-warnings tests/companies.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done } from './harness.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function base() {
  const a = await makeApp();
  a.DB.raw.exec(readFileSync(path.join(ROOT, 'schema-tasks.sql'), 'utf8')); // the Tasks tables (empty)
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('products', 'p1', { code: 'T100', name: 'Test T100', sizes: ['M'] });
  a.seed('roles', 'stock', { name: 'Stock', rights: { in: 'vaed', out: 'vaed', overview: 'v', catalog: 'vae', dashboard: 'v' }, money: false });
  a.seed('roles', 'edpr', { name: 'EDP', rights: { edp: 'vae', chat: 'v' }, money: false });
  a.seed('roles', 'bothr', { name: 'Both', rights: { edp: 'vae', chat: 'v', overview: 'v', catalog: 'v' }, money: false });
  a.seed('ops', 'legacy', { name: 'Legacy Staff', role: 'stock' });                 // no cos field: derived from role (today's access)
  a.seed('ops', 'legedp', { name: 'Legacy EDP', role: 'edpr' });                     // no cos field: EDP only (today's edpOnly rule)
  a.seed('ops', 'newu', { name: 'New User', role: 'stock', cos: ['chat', 'tasks'] }); // new-user default: Chat and Tasks only
  a.seed('ops', 'eonu', { name: 'EON User', role: 'stock', cos: ['eon'] });
  a.seed('ops', 'edpo', { name: 'EDP Only', role: 'edpr', cos: ['edp', 'chat'] });
  a.seed('ops', 'both', { name: 'Both Companies', role: 'bothr', cos: ['eon', 'edp', 'chat', 'tasks'] });
  a.seed('ops', 'nothing', { name: 'No Company', role: 'stock', cos: [] });
  a.seed('ops', 'adm', { name: 'Admin Role', role: 'admin' });
  return a;
}
const docsOf = r => (r.body && r.body.docs ? r.body.docs : []).filter(d => d[2] !== null).map(d => d[0]);
const EON_COLS = ['products', 'txns'];

await test('no sign-in: every company route answers 401', async () => {
  const a = await base();
  for (const p of ['sync?since=0', 'chat/poll?since=0', 'tasks/list?view=mine', 'counters']) {
    const r = await a.call('GET', p, null, 'none');
    eq(r.status, 401, p);
  }
});

await test('new user (Chat and Tasks only): no EON data, no EON writes, chat and tasks open', async () => {
  const a = await base();
  await a.write([{ col: 'txns', id: 't1', data: { type: 'in', no: 'CH-1', date: '2026-12-25', lines: [{ pid: 'p1', size: 'M', qty: 2, loc: 'Main' }] } }]);
  const s = await a.call('GET', 'sync?since=0', null, 'newu');
  eq(s.status, 200, 'sync');
  ok(!docsOf(s).some(c => EON_COLS.includes(c)), 'no EON records in sync');
  const w = await a.write([{ col: 'txns', id: 't2', data: { type: 'in', no: 'CH-2', date: '2026-12-25', lines: [] } }], 'newu');
  eq(w.status, 403, 'EON write refused');
  const d = await a.call('GET', 'doc/products/p1', null, 'newu');
  eq(d.status, 403, 'EON doc refused');
  const c = await a.call('GET', 'chat/poll?since=0', null, 'newu');
  eq(c.status, 200, 'chat open');
  const t = await a.call('GET', 'tasks/list?view=mine', null, 'newu');
  ok(t.status !== 401 && t.status !== 403, 'tasks open (status ' + t.status + ')');
  const l = await a.call('POST', 'lock', { k: 'giveid' }, 'newu');
  eq(l.status, 403, 'lock (an EON action) refused');
  const iv = await a.call('POST', 'invoice', { id: 'x1' }, 'newu');
  eq(iv.status, 403, 'invoice number (EON) refused');
});

await test('EDP only: EDP reads and writes allowed, EON refused; Chat and Tasks are always on', async () => {
  const a = await base();
  await a.write([{ col: 'txns', id: 't1', data: { type: 'in', no: 'CH-1', date: '2026-12-25', lines: [] } }]);
  const s = await a.call('GET', 'sync?since=0', null, 'edpo');
  ok(!docsOf(s).some(c => EON_COLS.includes(c)), 'no stock in sync');
  const w = await a.write([{ col: 'txns', id: 't2', data: { type: 'in', no: 'CH-2', date: '2026-12-25', lines: [] } }], 'edpo');
  eq(w.status, 403, 'EON write refused');
  const e = await a.write([{ col: 'edp', id: 'mc-2026-12-25', data: { kind: 'mc', date: '2026-12-25' } }], 'edpo');
  ok(e.status !== 403, 'EDP write allowed (status ' + e.status + ')');
  eq((await a.call('GET', 'tasks/list?view=mine', null, 'edpo')).status, 200, 'tasks open (always on for every user)');
  eq((await a.call('GET', 'chat/poll?since=0', null, 'edpo')).status, 200, 'chat open');
});

await test('a user with both EON and EDP sees both', async () => {
  const a = await base();
  a.seed('edp', 'mc-2026-12-24', { kind: 'mc', date: '2026-12-24' });
  const s = await a.call('GET', 'sync?since=0', null, 'both');
  ok(docsOf(s).includes('products'), 'EON product in sync');
  ok(docsOf(s).includes('edp'), 'EDP report in sync');
  eq((await a.call('GET', 'tasks/list?view=mine', null, 'both')).status === 403, false, 'tasks open');
});

await test('EON-only user (no EDP): EDP reports are not sent and EDP writes refused', async () => {
  const a = await base();
  a.seed('edp', 'mc-2026-12-24', { kind: 'mc', date: '2026-12-24' });
  const s = await a.call('GET', 'sync?since=0', null, 'eonu');
  ok(docsOf(s).includes('products'), 'EON product in sync');
  ok(!docsOf(s).includes('edp'), 'no EDP report in sync');
  const w = await a.write([{ col: 'edp', id: 'mc-2026-12-25', data: { kind: 'mc', date: '2026-12-25' } }], 'eonu');
  eq(w.status, 403, 'EDP write refused');
  eq((await a.call('GET', 'chat/poll?since=0', null, 'eonu')).status, 200, 'chat open (always on for every user)');
});

await test('no company at all: Chat and Tasks only, nothing of any company', async () => {
  const a = await base();
  eq((await a.call('GET', 'chat/poll?since=0', null, 'nothing')).status, 200, 'chat');
  eq((await a.call('GET', 'tasks/list?view=mine', null, 'nothing')).status, 200, 'tasks');
  eq((await a.call('GET', 'doc/products/p1', null, 'nothing')).status, 403, 'EON record');
  eq((await a.write([{ col: 'edp', id: 'mc-2026-12-25', data: { kind: 'mc', date: '2026-12-25' } }], 'nothing')).status, 403, 'EDP write');
  const s = await a.call('GET', 'sync?since=0', null, 'nothing');
  ok(!docsOf(s).some(c => EON_COLS.includes(c)), 'no EON records');
});

await test('admin company: only the admin role reaches admin routes', async () => {
  const a = await base();
  a.seed('ops', 'staffadm', { name: 'Staff With Admin Company', role: 'stock', cos: ['eon', 'admin'] });
  eq((await a.call('GET', 'counters', null, 'staffadm')).status, 403, 'staff with the admin company word: refused');
  eq((await a.call('GET', 'counters', null, 'adm')).status, 200, 'admin role: allowed');
  eq((await a.call('GET', 'counters', null, 'admin')).status, 200, 'dev admin: allowed');
});

await test('existing users keep today\'s access (no cos field, derived from role)', async () => {
  const a = await base();
  const s = await a.call('GET', 'sync?since=0', null, 'legacy');
  ok(docsOf(s).includes('products'), 'legacy staff reads EON');
  eq((await a.call('GET', 'tasks/list?view=mine', null, 'legacy')).status === 403, false, 'legacy staff: tasks open');
  eq((await a.call('GET', 'chat/poll?since=0', null, 'legacy')).status, 200, 'legacy staff: chat open');
  const le = await a.call('GET', 'sync?since=0', null, 'legedp');
  ok(!docsOf(le).some(c => EON_COLS.includes(c)), 'legacy EDP-only: no stock');
  eq((await a.call('GET', 'tasks/list?view=mine', null, 'legedp')).status, 200, 'legacy EDP-only: Tasks are on for every user now (owner rule), still no stock');
});

done();
