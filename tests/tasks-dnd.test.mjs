// Tasks "Do not disturb" (owner, 26 Dec 2026): a per-user switch kept on the user's own record (ops doc, field tkDnd).
// Made-up data only. Run: node --no-warnings tests/tasks-dnd.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function app() {
  const a = await makeApp();
  a.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'viewrole', { name: 'Viewer', rights: { tasks: 'v' } });
  a.seed('ops', 'ua', { name: 'Asha Demo', role: 'staff' });
  return a;
}

// the switch is stored on the user's own record: the person's tkDnd field
const tkDndOf = (a, id) => (a.doc('ops', id) || {}).tkDnd;

await test('a person can switch Do not disturb on and off, and it is saved on their own record', async () => {
  const a = await app();
  a.seed('ops', 'ub', { name: 'Bala Demo', role: 'staff' });
  let r = await a.call('POST', 'tasks/dnd', { on: true }, 'ua');
  eq(r.status, 200, 'on: status'); eq(r.body.on, true, 'on: answer');
  eq(tkDndOf(a, 'ua'), true, 'saved for ua');
  eq(tkDndOf(a, 'ub'), undefined, 'ub has no switch set: nothing changed for another person');
  r = await a.call('POST', 'tasks/dnd', { on: false }, 'ua');
  eq(r.status, 200, 'off: status'); eq(tkDndOf(a, 'ua'), false, 'saved off for ua');
});

await test('the switch needs a true or false value', async () => {
  const a = await app();
  const r = await a.call('POST', 'tasks/dnd', { on: 'yes' }, 'ua');
  eq(r.status, 400, 'a text value is refused');
  eq(tkDndOf(a, 'ua'), undefined, 'nothing saved');
});

await test('a viewer role cannot change the switch', async () => {
  const a = await app();
  a.seed('ops', 'uv', { name: 'View Demo', role: 'viewrole' });
  const r = await a.call('POST', 'tasks/dnd', { on: true }, 'uv');
  eq(r.status, 403, 'a viewer is refused');
  eq(tkDndOf(a, 'uv'), undefined, 'nothing saved for a viewer');
});

await test('an admin save of the user record does not clear or change the switch', async () => {
  const a = await app();
  await a.call('POST', 'tasks/dnd', { on: true }, 'ua');
  await a.write([{ col: 'ops', id: 'ua', data: { name: 'Asha Demo', role: 'staff', tkDnd: false } }], 'admin');
  eq(tkDndOf(a, 'ua'), true, 'the field sent by a save is ignored; the stored value stays');
  await a.write([{ col: 'ops', id: 'ua', data: { name: 'Asha Renamed', role: 'staff' } }], 'admin');
  eq(tkDndOf(a, 'ua'), true, 'a save without the field keeps it');
  eq(a.doc('ops', 'ua').name, 'Asha Renamed', 'the rest of the save is kept');
});

await test('the switch is per person: another person is not affected', async () => {
  const a = await app();
  a.seed('ops', 'ub', { name: 'Bala Demo', role: 'staff' });
  await a.call('POST', 'tasks/dnd', { on: true }, 'ua');
  eq(tkDndOf(a, 'ub'), undefined, 'ub is not switched on');
});

await test('Tasks lists and counts still answer while the switch is on', async () => {
  const a = await app();
  await a.call('POST', 'tasks/dnd', { on: true }, 'ua');
  const r = await a.call('GET', 'tasks/list?view=mine', null, 'ua');
  eq(r.status, 200, 'the list still answers');
});

done();
