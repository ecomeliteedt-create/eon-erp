// Admin company access: which companies a user may open is saved per user (cos), checked by the server on every request,
// guarded against lock-outs, and written to the Activity log. Made-up users and data only.
// Run: node --no-warnings tests/admin-cos.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done } from './harness.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function base() {
  const a = await makeApp();
  a.DB.raw.exec(readFileSync(path.join(ROOT, 'schema-tasks.sql'), 'utf8'));
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('products', 'p1', { code: 'T100', name: 'Test T100', sizes: ['M'] });
  a.seed('edp', 'mc-2026-12-24', { kind: 'mc', date: '2026-12-24' });
  a.seed('roles', 'stock', { name: 'Stock', rights: { in: 'vaed', out: 'vaed', overview: 'v', catalog: 'vae', dashboard: 'v', aging: 've', edp: 'vae' }, money: false });
  a.seed('roles', 'nochat', { name: 'No chat', rights: { dashboard: 'v', chat: '' }, money: false });
  a.seed('ops', 'yj1', { name: 'Yamuna Lead Demo', role: 'stock', cos: ['yamuna', 'chat', 'tasks'] }); // the owner's case: one company only
  a.seed('ops', 'eon1', { name: 'Eon Demo', role: 'stock', cos: ['eon', 'chat', 'tasks'] });
  a.seed('ops', 'leg1', { name: 'Legacy Demo', role: 'stock' }); // made before lists came: no cos, derived from the role
  a.seed('ops', 'adm1', { name: 'Admin One Demo', role: 'admin' });
  a.seed('ops', 'sup1', { name: 'Super One Demo', role: 'super' });
  return a;
}
const docsOf = r => (r.body && r.body.docs ? r.body.docs : []).filter(d => d[2] !== null).map(d => d[0]);
const op = (id, data) => [{ col: 'ops', id, data }];
const logs = a => a.DB.raw.prepare("SELECT data FROM docs WHERE col='log' AND deleted=0 ORDER BY seq").all().map(r => JSON.parse(r.data)).filter(l => l.kind === 'access');

await test('Yamuna Ji + Chat + Tasks: /api/me lists exactly those three', async () => {
  const a = await base();
  const m = await a.call('GET', 'me', null, 'yj1');
  eq(m.status, 200); eq(m.body.co.slice().sort(), ['chat', 'tasks', 'yamuna']); eq(m.body.admin, false);
});

await test('Yamuna Ji only: 403 from every EON and EDP API, typed by hand', async () => {
  const a = await base();
  await a.write([{ col: 'txns', id: 't1', data: { type: 'in', no: 'CH-1', date: '2026-12-25', party: 'Demo Vendor', lines: [{ pid: 'p1', size: 'M', qty: 2, loc: 'Main' }] } }]);
  const s = await a.call('GET', 'sync?since=0', null, 'yj1');
  eq(s.status, 200, 'sync answers (shared lists only)');
  eq(docsOf(s).filter(c => !['settings', 'ops', 'roles', 'team', 'seen'].includes(c)), [], 'no EON or EDP record in sync');
  for (const p of ['doc/products/p1', 'doc/txns/t1', 'doc/edp/mc-2026-12-24', 'doc/costs/p1', 'doc/log/x', 'logs', 'att', 'counters'])
    eq((await a.call('GET', p, null, 'yj1')).status, 403, 'GET ' + p);
  eq((await a.write([{ col: 'txns', id: 't2', data: { type: 'in', no: 'CH-2', date: '2026-12-25', lines: [] } }], 'yj1')).status, 403, 'EON write');
  eq((await a.write([{ col: 'products', id: 'p2', data: { code: 'X1', name: 'X', sizes: ['M'] } }], 'yj1')).status, 403, 'EON product write');
  eq((await a.write([{ col: 'edp', id: 'mc-2026-12-25', data: { kind: 'mc', date: '2026-12-25' } }], 'yj1')).status, 403, 'EDP write');
  eq((await a.write([{ col: 'log', id: 'l1', data: { act: 'x' } }], 'yj1')).status, 403, 'activity log write');
  for (const [p, b] of [['invoice', { id: 't1' }], ['serial', { n: 1 }], ['lock', { k: 'tags' }], ['ai', { q: 'stock?' }], ['counters', { counters: {} }]])
    eq((await a.call('POST', p, b, 'yj1')).status, 403, 'POST ' + p);
  eq((await a.call('POST', 'ops/pin', { id: 'yj1', data: { name: 'Yamuna Lead Demo', pin: '123456', cos: ['eon'] } }, 'yj1')).status, 403, 'cannot set a PIN or a list for anyone');
});

await test('Yamuna Ji only: Chat and Tasks open; Yamuna Ji addresses are not refused, other companies\' are', async () => {
  const a = await base();
  eq((await a.call('GET', 'chat/poll?since=0', null, 'yj1')).status, 200, 'chat');
  eq((await a.call('GET', 'tasks/list?view=mine', null, 'yj1')).status, 200, 'tasks');
  eq((await a.call('GET', 'yj/anything', null, 'yj1')).status, 404, 'own company: passes the gate (nothing built at this address here)');
  eq((await a.call('GET', 'yamuna/anything', null, 'yj1')).status, 404, 'own company, long name');
  for (const c of ['edp', 'fabtex', 'teaching', 'elite', 'etnowear'])
    eq((await a.call('GET', c + '/anything', null, 'yj1')).status, 403, 'other company: ' + c);
  for (const c of ['yj', 'yamuna', 'fabtex', 'teaching', 'elite', 'etnowear']) {
    eq((await a.call('GET', c + '/anything', null, 'eon1')).status, 403, 'an EON user at ' + c);
    eq((await a.call('POST', c + '/save', { x: 1 }, 'eon1')).status, 403, 'an EON user posting to ' + c);
  }
  eq((await a.call('GET', 'yj/anything', null, 'none')).status, 401, 'not signed in: 401 first');
  eq((await a.call('GET', 'fabtex/anything', null, 'adm1')).status, 404, 'an Admin is in every company');
});

await test('the list is checked and saved in one fixed shape', async () => {
  const a = await base();
  const base1 = { name: 'Eon Demo', role: 'stock' };
  eq((await a.write(op('eon1', { ...base1, cos: ['eon', 'moon'] }))).status, 400, 'unknown company');
  eq((await a.write(op('eon1', { ...base1, cos: ['admin'] }))).status, 400, 'admin is not a company to tick');
  eq((await a.write(op('eon1', { ...base1, cos: 'eon' }))).status, 400, 'not a list');
  eq((await a.write(op('eon1', { ...base1, cos: { eon: true } }))).status, 400, 'an object');
  eq((await a.write(op('eon1', { ...base1, cos: [1, null] }))).status, 400, 'not words');
  eq((await a.write(op('eon1', { ...base1, cos: Array(41).fill('eon') }))).status, 400, 'too long');
  eq(a.doc('ops', 'eon1').cos, ['eon', 'chat', 'tasks'], 'nothing was saved by the refused tries');
  eq((await a.write(op('eon1', { ...base1, cos: ['yamuna', 'eon', 'eon', 'edp'] }))).status, 200, 'saved');
  eq(a.doc('ops', 'eon1').cos, ['eon', 'edp', 'yamuna', 'chat', 'tasks'], 'each once, fixed order, Chat and Tasks added');
  eq((await a.write(op('eon1', { ...base1, cos: [] }))).status, 200, 'an empty list is allowed');
  eq(a.doc('ops', 'eon1').cos, ['chat', 'tasks'], 'empty = Chat and Tasks only');
  eq((await a.call('GET', 'doc/products/p1', null, 'eon1')).status, 403, 'and EON is closed at once');
  eq((await a.call('GET', 'chat/poll?since=0', null, 'eon1')).status, 200, 'chat stays');
});

await test('Chat and Tasks cannot be switched off for a user', async () => {
  const a = await base();
  a.seed('ops', 'bare', { name: 'Bare Demo', role: 'stock', cos: ['eon'] }); // a list saved without them
  eq((await a.call('GET', 'me', null, 'bare')).body.co.slice().sort(), ['chat', 'eon', 'tasks']);
  eq((await a.call('GET', 'tasks/list?view=mine', null, 'bare')).status, 200);
  eq((await a.call('GET', 'chat/poll?since=0', null, 'bare')).status, 200);
  a.seed('ops', 'nc', { name: 'Role Without Chat Demo', role: 'nochat', cos: ['eon'] });
  eq((await a.call('GET', 'chat/poll?since=0', null, 'nc')).status, 403, 'the ROLE\'s chat right (Roles & rights) still decides for a role');
});

await test('a save that carries no list keeps the saved one (PIN reset, role change, an older app copy)', async () => {
  const a = await base();
  eq((await a.write(op('yj1', { name: 'Yamuna Lead Demo', role: 'stock', phone: '9000000001' }))).status, 200);
  eq(a.doc('ops', 'yj1').cos, ['yamuna', 'chat', 'tasks'], 'kept');
  eq((await a.call('POST', 'ops/pin', { id: 'yj1', data: { name: 'Yamuna Lead Demo', role: 'stock', pin: '4321' } })).status, 200, 'PIN reset');
  eq(a.doc('ops', 'yj1').cos, ['yamuna', 'chat', 'tasks'], 'kept after a PIN reset');
  eq((await a.call('GET', 'doc/products/p1', null, 'yj1')).status, 403, 'still no EON');
  eq((await a.write(op('leg1', { name: 'Legacy Demo', role: 'stock', phone: '9000000002' }))).status, 200);
  eq(a.doc('ops', 'leg1').cos, undefined, 'a user from before lists stays as they were: no list is made up');
  eq((await a.call('GET', 'doc/products/p1', null, 'leg1')).status, 200, 'and keeps EON');
});

await test('a change takes effect on the user\'s next request, and the app is told to load again', async () => {
  const a = await base();
  eq((await a.call('GET', 'doc/products/p1', null, 'eon1')).status, 200, 'EON open before');
  const lv0 = (await a.call('GET', 'me', null, 'eon1')).body.lv;
  eq((await a.write(op('eon1', { name: 'Eon Demo', role: 'stock', cos: ['yamuna'] }))).status, 200);
  eq((await a.call('GET', 'doc/products/p1', null, 'eon1')).status, 403, 'EON closed on the very next request');
  eq((await a.call('GET', 'yj/x', null, 'eon1')).status, 404, 'Yamuna Ji open');
  const s = await a.call('GET', 'sync?since=1', null, 'eon1');
  ok(s.body.lv && s.body.lv !== lv0, 'the level mark changed: the app reloads with the new companies');
});

await test('a signed-in session (cookie) loses a company without signing out', async () => {
  const a = await base();
  eq((await a.call('POST', 'ops/pin', { id: '', data: { name: 'Cookie Demo', role: 'stock', pin: '2468', cos: ['eon'] } })).status, 200);
  const id = a.DB.raw.prepare("SELECT id FROM docs WHERE col='ops' AND json_extract(data,'$.name')='Cookie Demo'").get().id;
  a.env.DEV_USER = ''; // from here on: real sign-in with name and PIN
  const li = await a.call('POST', 'login', { name: 'cookie demo', pin: '2468' });
  eq(li.status, 200, 'signed in');
  const cookie = li.headers.get('set-cookie').split(';')[0];
  eq((await a.call('GET', 'doc/products/p1', null, null, { cookie })).status, 200, 'EON open');
  a.env.DEV_USER = 'admin';
  eq((await a.write(op(id, { ...a.doc('ops', id), cos: ['yamuna'] }))).status, 200, 'admin changes the list');
  a.env.DEV_USER = '';
  eq((await a.call('GET', 'doc/products/p1', null, null, { cookie })).status, 403, 'same cookie: EON closed');
  eq((await a.call('GET', 'me', null, null, { cookie })).body.co.slice().sort(), ['chat', 'tasks', 'yamuna'], 'same cookie: new companies');
  a.env.DEV_USER = 'admin';
  eq((await a.write(op(id, { ...a.doc('ops', id), active: false }))).status, 200, 'paused');
  a.env.DEV_USER = '';
  eq((await a.call('GET', 'me', null, null, { cookie })).status, 401, 'a paused user is signed out at once');
});

await test('only admins change access; a regular Admin cannot change another Admin', async () => {
  const a = await base();
  eq((await a.write(op('yj1', { name: 'Yamuna Lead Demo', role: 'stock', cos: ['eon', 'yamuna'] }), 'yj1')).status, 403, 'a user cannot widen their own list');
  eq((await a.write(op('yj1', { name: 'Yamuna Lead Demo', role: 'admin' }), 'yj1')).status, 403, 'nor make themself Admin');
  eq((await a.write(op('eon1', { name: 'Eon Demo', role: 'stock', cos: ['eon', 'edp'] }), 'adm1')).status, 200, 'an Admin changes a staff user');
  eq((await a.write(op('sup1', { name: 'Super One Demo', role: 'staff', cos: [] }), 'adm1')).status, 403, 'an Admin cannot take a Super Admin down');
  eq((await a.write(op('eon1', { name: 'Eon Demo', role: 'admin', cos: [] }), 'adm1')).status, 403, 'an Admin cannot make an Admin');
  eq((await a.write(op('eon1', { name: 'Eon Demo', role: 'admin', pin: '123456' }), 'sup1')).status, 200, 'a Super Admin can');
  eq((await a.call('GET', 'me', null, 'eon1')).body.co.includes('admin'), true, 'an Admin has every company and Admin');
});

await test('lock-out guard: the last active Admin stays, and nobody pauses or removes themself', async () => {
  const a = await makeApp();
  a.seed('ops', 'a1', { name: 'Only Admin Demo', role: 'admin' });
  a.seed('ops', 's1', { name: 'Staff Demo', role: 'staff', cos: ['eon'] });
  eq((await a.write(op('a1', { name: 'Only Admin Demo', role: 'staff' }), 'a1')).status, 403, 'the only Admin cannot switch off their own Admin');
  eq((await a.write(op('a1', { name: 'Only Admin Demo', role: 'admin', active: false }), 'a1')).status, 403, 'nor pause themself');
  eq((await a.write(op('a1', { name: 'Only Admin Demo', role: 'admin', active: false, removed: 1 }), 'a1')).status, 403, 'nor remove themself');
  eq((await a.write([{ col: 'ops', id: 'a1', del: true }], 'a1')).status, 403, 'nor delete themself');
  eq((await a.write(op('a1', { name: 'Only Admin Demo', role: 'staff' }))).status, 403, 'another admin cannot take the last Admin down either');
  eq((await a.write(op('a1', { name: 'Only Admin Demo', role: 'admin', active: false }))).status, 403, 'or pause the last Admin');
  eq(a.doc('ops', 'a1').role, 'admin', 'still Admin'); ok(a.doc('ops', 'a1').active !== false, 'still active');
  a.seed('ops', 'a2', { name: 'Second Admin Demo', role: 'admin' });
  eq((await a.write(op('a2', { name: 'Second Admin Demo', role: 'admin', active: false }), 'a2')).status, 403, 'with two Admins: still not your own pause');
  eq((await a.write(op('a1', { name: 'Only Admin Demo', role: 'staff', cos: ['eon'] }), 'a1')).status, 200, 'with two Admins: your own Admin can go (the app asks first)');
  eq((await a.write(op('a2', { name: 'Second Admin Demo', role: 'staff' }), 'a2')).status, 403, 'and now a2 is the last one');
  a.seed('ops', 'a3', { name: 'Paused Admin Demo', role: 'admin', active: false });
  eq((await a.write(op('a2', { name: 'Second Admin Demo', role: 'staff' }), 'a2')).status, 403, 'a paused Admin does not count');
  a.seed('ops', 'a4', { name: 'Removed Admin Demo', role: 'admin', removed: 5 });
  eq((await a.write(op('a2', { name: 'Second Admin Demo', role: 'staff' }), 'a2')).status, 403, 'a removed Admin does not count');
  eq((await a.write(op('s1', { name: 'Staff Demo', role: 'staff', cos: [], active: false }), 'a2')).status, 200, 'pausing a staff user is fine');
});

await test('every access change is in the Activity log: who, whom, before, after, when', async () => {
  const a = await base();
  const t0 = Date.now();
  eq((await a.write(op('eon1', { name: 'Eon Demo', role: 'stock', cos: ['yamuna'] }), 'adm1')).status, 200);
  let L = logs(a); eq(L.length, 1, 'one line');
  eq([L[0].whom, L[0].by, L[0].op, L[0].before, L[0].after], ['eon1', 'op:adm1', 'adm1', ['eon', 'chat', 'tasks'], ['yamuna', 'chat', 'tasks']]);
  ok(L[0].at >= t0 && L[0].at <= Date.now() + 5, 'server time');
  eq(L[0].act, 'Company access of Eon Demo: EON, Chat, Tasks → Yamuna Ji, Chat, Tasks');
  eq((await a.write(op('eon1', { name: 'Eon Demo', role: 'stock', cos: ['yamuna'], phone: '9000000003' }), 'adm1')).status, 200);
  eq(logs(a).length, 1, 'a save that changes no access writes no line');
  eq((await a.write(op('leg1', { name: 'Legacy Demo', role: 'stock', cos: ['eon', 'edp'] }), 'adm1')).status, 200, 'legacy user saved with the companies the role gave');
  eq(logs(a).length, 1, 'same access as before: no line');
  eq((await a.write(op('leg1', { name: 'Legacy Demo', role: 'stock', cos: [] }), 'adm1')).status, 200);
  L = logs(a); eq(L.length, 2); eq([L[1].before, L[1].after], [['eon', 'edp', 'chat', 'tasks'], ['chat', 'tasks']]);
  eq((await a.call('POST', 'ops/pin', { id: '', data: { name: 'Fresh Demo', role: 'stock', pin: '1357', cos: ['fabtex'] } }, 'adm1')).status, 200);
  L = logs(a); eq(L.length, 3); eq(L[2].act, 'Company access of Fresh Demo: set to Fabtex, Chat, Tasks');
  eq((await a.write(op('eon1', { name: 'Eon Demo', role: 'admin', pin: '123456' }), 'sup1')).status, 200);
  L = logs(a); eq(L.length, 4); eq([L[3].after, L[3].by], [['admin'], 'op:sup1']); ok(/→ Admin \(every company\)$/.test(L[3].act), L[3].act);
  eq((await a.call('GET', 'logs', null, 'yj1')).status, 403, 'only admins read the log');
  const r = await a.call('GET', 'logs?limit=50', null, 'adm1');
  eq(r.body.docs.filter(d => JSON.parse(d[1]).kind === 'access').length, 4, 'the admin sees all four lines');
});

await test('an access line cannot be changed or deleted by staff', async () => {
  const a = await base();
  await a.write(op('eon1', { name: 'Eon Demo', role: 'stock', cos: ['yamuna'] }), 'adm1');
  const id = a.DB.raw.prepare("SELECT id FROM docs WHERE col='log'").get().id;
  eq((await a.write([{ col: 'log', id, data: { act: 'changed' } }], 'leg1')).status, 403, 'edit refused');
  eq((await a.write([{ col: 'log', id, del: true }], 'leg1')).status, 403, 'delete refused');
});

await test('user names: one name once, sensible length and characters', async () => {
  const a = await base();
  const add = (name, extra = {}) => a.call('POST', 'ops/pin', { id: '', data: { name, role: 'stock', pin: '1357', cos: [], ...extra } });
  eq((await add('eon demo')).status, 400, 'same name in another case');
  eq((await add('  Eon Demo ')).status, 400, 'same name with spaces around');
  eq((await add('')).status, 400, 'empty'); eq((await add('   ')).status, 400, 'spaces only');
  eq((await add('x'.repeat(61))).status, 400, 'too long');
  eq((await add('Bad <b>Demo</b>')).status, 400, 'no < or >');
  eq((await add('x'.repeat(60))).status, 200, '60 characters fit');
  eq((await add("Asha O'Demo & Co. (2)")).status, 200, 'apostrophe, ampersand, brackets');
  eq((await add('आशा डेमो')).status, 200, 'a Hindi name');
  eq((await add('આશા ડેમો')).status, 200, 'a Gujarati name');
  eq((await a.write(op('yj1', { name: 'Eon Demo', role: 'stock' }))).status, 400, 'renaming onto a taken name');
  eq((await a.write(op('eon1', { ...a.doc('ops', 'eon1'), active: false, removed: 7 }))).status, 200, 'remove Eon Demo');
  eq((await add('Eon Demo')).status, 200, 'a removed user\'s name is free again');
  eq((await a.write([{ col: 'ops', id: 'n1', data: { name: 'Twin Demo', role: 'stock' } }, { col: 'ops', id: 'n2', data: { name: 'twin demo', role: 'stock' } }])).status, 400, 'two new users with one name in one save');
});

await test('a paused user is refused everywhere; turned on again they keep their list', async () => {
  const a = await base();
  eq((await a.write(op('yj1', { ...a.doc('ops', 'yj1'), active: false }))).status, 200);
  for (const p of ['me', 'sync?since=0', 'chat/poll?since=0', 'tasks/list?view=mine', 'yj/x'])
    eq((await a.call('GET', p, null, 'yj1')).status, 401, p);
  eq((await a.write(op('yj1', { ...a.doc('ops', 'yj1'), active: true }))).status, 200);
  eq((await a.call('GET', 'me', null, 'yj1')).body.co.slice().sort(), ['chat', 'tasks', 'yamuna']);
});

await test('users from before lists keep today\'s companies; an Admin ignores any list', async () => {
  const a = await base();
  eq((await a.call('GET', 'me', null, 'leg1')).body.co.slice().sort(), ['chat', 'edp', 'eon', 'tasks'], 'role with EON screens and EDP: both, as before');
  eq((await a.call('GET', 'doc/edp/mc-2026-12-24', null, 'leg1')).status, 200);
  a.seed('ops', 'adm2', { name: 'Admin With List Demo', role: 'admin', cos: [] });
  eq((await a.call('GET', 'doc/products/p1', null, 'adm2')).status, 200, 'an Admin with an empty list still opens EON');
  eq((await a.call('GET', 'counters', null, 'adm2')).status, 200, 'and the admin routes');
});

await test('EDP sees EON stock only by grant', async () => {
  const a = await base();
  a.seed('ops', 'e1', { name: 'Edp Demo', role: 'stock', cos: ['edp'] });
  eq((await a.call('GET', 'doc/edp/mc-2026-12-24', null, 'e1')).status, 200, 'EDP report');
  eq((await a.call('GET', 'doc/products/p1', null, 'e1')).status, 403, 'no EON stock');
  eq((await a.write(op('e1', { name: 'Edp Demo', role: 'stock', cos: ['edp', 'eon'] }))).status, 200, 'EON granted');
  eq((await a.call('GET', 'doc/products/p1', null, 'e1')).status, 200, 'now EON stock opens');
});

await test('restore (bulk) keeps user rows as they are', async () => {
  const a = await base();
  eq((await a.write(op('old1', { name: 'Old Backup Demo', role: 'stock', cos: ['eon', 'gone-company'] }), null, { bulk: true })).status, 200);
  eq(a.doc('ops', 'old1').cos, ['eon', 'gone-company'], 'row kept');
  eq((await a.call('GET', 'me', null, 'old1')).body.co.slice().sort(), ['chat', 'eon', 'tasks'], 'an unknown word gives nothing');
  eq(logs(a).length, 0, 'a restore writes no access lines');
});

await test('the same lists on server and app (core.js)', async () => {
  const srv = readFileSync(path.join(ROOT, 'functions/api/[[path]].js'), 'utf8'), app = readFileSync(path.join(ROOT, 'public/js/core.js'), 'utf8');
  const pick = (s, re) => (s.match(re) || [])[1];
  ok(pick(srv, /const COS = (\[[^\]]+\])/), 'found');
  eq(pick(srv, /const COS = (\[[^\]]+\])/), pick(app, /const COS = (\[[^\]]+\])/), 'COS');
  eq(pick(srv, /const CO_ALWAYS = (\[[^\]]+\])/), pick(app, /const CO_ALWAYS = (\[[^\]]+\])/), 'CO_ALWAYS');
  eq(pick(srv, /const CO_NAME = (\{[^}]+\})/), pick(app, /const CO_NAME = (\{[^}]+\})/), 'CO_NAME');
});

done();
