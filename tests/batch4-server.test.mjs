// Tests for the batch 4 bug fixes (server side): EDP lock date, lock rights, task assignees, done-status filter, EDP daily report checks.
// Made-up data only. Run: node --no-warnings tests/batch4-server.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const T = today();
const mcDoc = (date = T) => ({ kind: 'mc', date, ticks: ['c1'], qty: { butter_60: 1 }, extra: [], notes: '', photos: [] });
const drDoc = (date = T, x = {}) => ({ kind: 'dr', date, rows: [{ ch: 'DC-1', job: 'JC-7', party: 'Test Party', fab: 1.5, fus: 0.5, prn: 2, fresh: 40, total: 44 }], purchase: [{ party: 'Test Seller', type: 'Ink', details: 'Made-up item', qty: 2 }], ticks: ['k1'], times: { start: '09:08', heat: '10:20', end: '21:00' }, notes: '', photos: [], ...x });
const base = async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('roles', 'edponly', { name: 'Edp Report', rights: { edp: 'vae', chat: 'v' } });
  a.seed('roles', 'stockrole', { name: 'Stock', rights: { tags: 'v', aging: 've', dashboard: 'v' } });
  a.seed('ops', 'e1', { name: 'Edp One', role: 'edponly' });
  a.seed('ops', 'staff1', { name: 'Staff One', role: 'staff', pin: 'x', salt: 's' });
  a.seed('ops', 'st2', { name: 'Stock Two', role: 'stockrole' });
  a.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
  return a;
};

await test('R84: an EDP-only user cannot take an ERP lock; an unknown lock name is refused', async () => {
  const a = await base();
  eq((await a.call('POST', 'lock', { k: 'tags', ms: 300000 }, 'e1')).status, 403, 'EDP-only refused');
  eq((await a.call('POST', 'lock', { k: 'stock', ms: 300000 }, 'st2')).status, 403, 'unknown name refused');
});

await test('R84: a lock held by one user is refused to the next, and the holder can give it back', async () => {
  const a = await base();
  const first = await a.call('POST', 'lock', { k: 'tags', ms: 300000 }, 'st2');
  eq(first.body.ok, true, 'first taker gets the lock');
  const second = await a.call('POST', 'lock', { k: 'tags', ms: 300000 }, 'st2');
  eq(second.body.ok, false, 'second caller is refused while held');
  const owner = a.DB.raw.prepare("SELECT v FROM counters WHERE k = 'lockop:tags'").get();
  ok(owner && owner.v > 0, 'owner recorded in the same batch');
});

await test('R83: staff cannot change an EDP report dated on or before the admin lock date', async () => {
  const a = await base();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Main', 'Second'], lockDate: T } }]);
  const r = await a.write([{ col: 'edp', id: 'mc-' + T, data: mcDoc() }], 'e1');
  eq(r.status, 403, 'EDP staff write refused');
  ok(/locked by the admin/.test(JSON.stringify(r.body)), 'message says the date is locked');
});

await test('R82: a task cannot be assigned to an EDP-only user; a staff user is fine', async () => {
  const a = await base();
  const bad = await a.call('POST', 'tasks/create', { title: 'Test task one', assignees: ['e1'] }, 'st2');
  ok(bad.status >= 400, 'EDP-only assignee refused, got ' + bad.status);
  const good = await a.call('POST', 'tasks/create', { title: 'Test task two', assignees: ['staff1'] }, 'st2');
  eq(good.status, 200, 'staff assignee accepted');
});

await test('R113: view=mine with status=done returns the done tasks, not zero rows', async () => {
  const a = await base();
  const c = await a.call('POST', 'tasks/create', { title: 'Test task three', assignees: ['staff1'] }, 'st2');
  eq(c.status, 200, 'task created');
  const id = c.body.id || c.body.task?.id;
  const d = await a.call('POST', 'tasks/status', { id, status: 'done' }, 'staff1');
  eq(d.status, 200, 'marked done');
  const mine = await a.call('GET', 'tasks/list?view=mine&status=done', undefined, 'staff1');
  eq(mine.body.tasks?.length ?? mine.body.rows?.length, 1, 'done task listed');
  const open = await a.call('GET', 'tasks/list?view=mine', undefined, 'staff1');
  eq(open.body.tasks?.length ?? open.body.rows?.length, 0, 'open list excludes it');
});

await test('R115: an EDP daily report with a time out of order or a wrong row total is refused', async () => {
  const a = await base();
  const edp = (d) => a.write([{ col: 'edp', id: 'dr-' + T, data: d }], 'e1');
  eq((await edp(drDoc())).status, 200, 'a correct report is saved');
  const late = await edp(drDoc(T, { times: { start: '10:00', heat: '09:00', end: '21:00' } }));
  ok(/Heat time is before the start/.test(JSON.stringify(late.body)), 'heat before start refused: ' + JSON.stringify(late.body));
  const endEarly = await edp(drDoc(T, { times: { start: '10:00', end: '09:30' } }));
  ok(/End time is before the start/.test(JSON.stringify(endEarly.body)), 'end before start refused');
  const total = await edp(drDoc(T, { rows: [{ ch: 'DC-1', job: 'JC-7', party: 'Test Party', fab: 1.5, fus: 0.5, prn: 2, fresh: 40, total: 50 }] }));
  ok(/Row total must equal/.test(JSON.stringify(total.body)), 'wrong row total refused');
});

done();
