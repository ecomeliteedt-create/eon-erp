// Bug-fix F12 (decided by the owner): EON-F12-001, no Super Admin in the database.
// Rule: when no active Super Admin exists, the signed-in active Admin may make THEMSELVES Super Admin (one step, server-checked).
// Once a Super exists the rule is closed; ordinary Admins and staff still cannot change roles or other Admins.
// Made-up users and data only. Run: node --no-warnings tests/bugfix-f12.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

const selfSuper = (id, name) => [{ col: 'ops', id, data: { name, role: 'super', cos: ['eon', 'chat', 'tasks'] } }];
const roleOf = (a, id) => (a.doc('ops', id) || {}).role;

async function noSuperBase() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('ops', 'adm1', { name: 'Admin One Demo', role: 'admin', cos: ['eon', 'chat', 'tasks'] });
  a.seed('ops', 'adm2', { name: 'Admin Two Demo', role: 'admin', cos: ['eon', 'chat', 'tasks'] });
  a.seed('ops', 'st1', { name: 'Staff One Demo', role: 'staff', cos: ['eon', 'chat', 'tasks'] });
  a.seed('roles', 'stock', { name: 'Stock', rights: { in: 'vaed', dashboard: 'v' }, money: false });
  return a;
}

await test('EON-F12-001: no Super Admin in the database -> the signed-in Admin makes themself Super Admin', async () => {
  const a = await noSuperBase();
  const r = await a.write(selfSuper('adm1', 'Admin One Demo'), 'adm1');
  eq(r.status, 200, 'self-promotion status');
  eq(roleOf(a, 'adm1'), 'super', 'stored role');
  eq((await a.call('GET', 'me', null, 'adm1')).body.super, true, '/api/me says Super Admin');
});

await test('EON-F12-001: after the promotion the rule is closed (a second Admin cannot self-promote)', async () => {
  const a = await noSuperBase();
  eq((await a.write(selfSuper('adm1', 'Admin One Demo'), 'adm1')).status, 200, 'first Admin promoted');
  const r = await a.write(selfSuper('adm2', 'Admin Two Demo'), 'adm2');
  eq(r.status, 403, 'second Admin refused once a Super exists');
  eq(roleOf(a, 'adm2'), 'admin', 'stored role stays Admin');
});

await test('EON-F12-001: a Super Admin exists -> an Admin cannot make themself Super Admin', async () => {
  const a = await noSuperBase();
  a.seed('ops', 'sup1', { name: 'Super One Demo', role: 'super', cos: ['eon', 'chat', 'tasks'] });
  const r = await a.write(selfSuper('adm1', 'Admin One Demo'), 'adm1');
  eq(r.status, 403, 'refused while a Super exists');
  eq(roleOf(a, 'adm1'), 'admin', 'stored role stays Admin');
});

await test('EON-F12-001: a paused Super Admin does not count, so the rule opens again', async () => {
  const a = await noSuperBase();
  a.seed('ops', 'sup1', { name: 'Super One Demo', role: 'super', active: false, cos: ['eon', 'chat', 'tasks'] });
  eq((await a.write(selfSuper('adm1', 'Admin One Demo'), 'adm1')).status, 200, 'Admin promoted when the only Super is paused');
});

await test('EON-F12-001: staff cannot make themself Super Admin, even with no Super in the database', async () => {
  const a = await noSuperBase();
  const r = await a.write(selfSuper('st1', 'Staff One Demo'), 'st1');
  eq(r.status, 403, 'staff refused');
  eq(roleOf(a, 'st1'), 'staff', 'stored role stays staff');
});

await test('EON-F12-001: no Super, an Admin cannot make another user Super Admin', async () => {
  const a = await noSuperBase();
  const r = await a.write([{ col: 'ops', id: 'st1', data: { name: 'Staff One Demo', role: 'super', cos: ['eon', 'chat', 'tasks'] } }], 'adm1');
  eq(r.status, 403, 'Admin cannot promote someone else');
  eq(roleOf(a, 'st1'), 'staff', 'stored role of the other user stays staff');
});

await test('EON-F12-001: no Super, an Admin still cannot change roles or another Admin', async () => {
  const a = await noSuperBase();
  eq((await a.write([{ col: 'roles', id: 'stock', data: { name: 'Stock', rights: { in: 'v' }, money: false } }], 'adm1')).status, 403, 'role save refused');
  eq((await a.write([{ col: 'ops', id: 'adm2', data: { name: 'Admin Two Demo', role: 'staff', cos: ['eon', 'chat', 'tasks'] } }], 'adm1')).status, 403, 'demoting another Admin refused');
  eq(roleOf(a, 'adm2'), 'admin', 'other Admin unchanged');
});

await test('EON-F12-001: self-promotion together with another change in the same save is refused', async () => {
  const a = await noSuperBase();
  const r = await a.write([
    { col: 'ops', id: 'adm1', data: { name: 'Admin One Demo', role: 'super', cos: ['eon', 'chat', 'tasks'] } },
    { col: 'ops', id: 'st1', data: { name: 'Staff One Demo', role: 'staff', cos: ['eon', 'chat', 'tasks'], facs: ['Main'] } },
  ], 'adm1');
  eq(r.status, 403, 'mixed save refused');
  eq(roleOf(a, 'adm1'), 'admin', 'own role unchanged');
});

done();
