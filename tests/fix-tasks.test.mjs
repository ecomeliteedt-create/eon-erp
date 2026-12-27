// Tasks fixes (round of finder bugs F07/F08/F09/F10): the server side. Made-up data only (Asha Demo, Bala Demo, Chitra Demo).
// Run: node --no-warnings tests/fix-tasks.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCHEMA = readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8');
const NOWHERE = 'AAAAAAAAAAAAAAAAAAAA';

async function app() {
  const a = await makeApp();
  a.DB.raw.exec(SCHEMA);
  a.seed('roles', 'edponly', { name: 'EDP Only', rights: { edp: 'vae' } });
  a.seed('ops', 'ua', { name: 'Asha Demo', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Demo', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Demo', role: 'staff' });
  a.seed('ops', 've', { name: 'Vino Demo', role: 'viewer' });
  a.seed('ops', 'ue', { name: 'Esha Demo', role: 'edponly' });
  a.seed('ops', 'ux', { name: 'Admin Demo', role: 'admin' });
  a.seed('ops', 'uz', { name: 'Gone Demo', role: 'staff', active: false });
  const T = (who, p, b) => a.call('POST', 'tasks/' + p, b, who), G = (p, who) => a.call('GET', 'tasks/' + p, null, who);
  const make = async (who, b) => (await T(who, 'create', b)).body.task;
  const acts = async (id, who = 'ux') => (await G('get?id=' + id, who)).body.activity.map(x => x.what);
  const count = (sql, ...args) => a.DB.raw.prepare(sql).get(...args).n;
  return { ...a, T, G, make, acts, count };
}
// A wrapper over the test DB: the batch can be made to fail once, or to run something first (a second request in between).
function wrapBatch(a, hook) {
  const real = a.env.DB;
  a.env.DB = { prepare: s => real.prepare(s), batch: async list => { const r = await hook(list, real); return r || real.batch(list); } };
}
const EMO = '\u{1F600}';

await test('F10-001/F09-003: a repeat that fails in its write batch leaves the task open; the retry makes the next repeat once', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Daily count', assignees: ['ub'], due: '2099-06-01', repeat: 'daily' });
  let fail = true;
  wrapBatch(a, async list => { if (fail && list.some(s => /INSERT INTO tasks/.test(s.sql))) { fail = false; throw new Error('D1 down'); } });
  const bad = await a.T('ua', 'status', { id: t.id, status: 'done' });
  ok(bad.status >= 500, 'the failed write is an error, not a success');
  eq((await a.G('get?id=' + t.id, 'ua')).body.task.status, 'todo', 'the claim was rolled back with the batch');
  eq(a.count("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Daily count'"), 1, 'no next repeat from the failed try');
  const ok1 = await a.T('ua', 'status', { id: t.id, status: 'done' });
  eq(ok1.status, 200);
  ok(ok1.body.next_task && ok1.body.next_task.status === 'todo', 'the retry makes the next repeat');
  eq(a.count("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Daily count'"), 2, 'exactly one next repeat');
  await a.T('ua', 'status', { id: t.id, status: 'todo' });
  const again = await a.T('ua', 'status', { id: t.id, status: 'done' });
  eq(again.body.next_task, null, 'done again after a reopen makes no second next repeat');
  eq(a.count("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Daily count'"), 2, 'still two tasks');
});

await test('F10-001: two requests that both move a repeat to done: one next repeat', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Weekly check', assignees: ['ub'], due: '2099-06-01', repeat: 'weekly' });
  const [x, y] = await Promise.all([a.T('ua', 'status', { id: t.id, status: 'done' }), a.T('ub', 'status', { id: t.id, status: 'done' })]);
  eq([x.status, y.status].sort(), [200, 200]);
  eq(a.count("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Weekly check'"), 2, 'one next repeat only');
});

await test('F10-003: a create sent again with the same request id gives the same task, once', async () => {
  const a = await app();
  const b = { title: 'Count rack 4', assignees: ['ub'], rid: 'req-20260101-abcdef' };
  const r1 = await a.T('ua', 'create', b), r2 = await a.T('ua', 'create', b);
  eq(r1.status, 200); eq(r2.status, 200);
  eq(r2.body.task.id, r1.body.task.id, 'the same task');
  eq(a.count("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Count rack 4'"), 1, 'one row');
  eq(a.count("SELECT COUNT(*) AS n FROM task_activity WHERE what = 'created'"), 1, 'one created line');
  const other = await a.T('ub', 'create', b);
  ok(other.body.task.id !== r1.body.task.id, 'another person with the same id makes their own task');
});

await test('F07-007/F08-008: deleting tasks does not reset the create limit', async () => {
  const a = await app();
  const ids = [];
  for (let i = 0; i < 30; i++) ids.push((await a.make('ua', { title: 'T' + i })).id);
  eq((await a.T('ua', 'create', { title: 'over' })).status, 429, 'the 31st in a minute is refused');
  for (const id of ids) await a.T('ua', 'delete', { id });
  eq((await a.T('ua', 'create', { title: 'after delete' })).status, 429, 'still refused after the deletes');
});

await test('F09-008: deleting comments does not reset the comment limit', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Chatty' });
  const ids = [];
  for (let i = 0; i < 30; i++) ids.push((await a.T('ua', 'comment', { id: t.id, text: 'c' + i })).body.comment.id);
  for (const cid of ids) await a.T('ua', 'comment-del', { id: t.id, comment_id: cid });
  eq((await a.T('ua', 'comment', { id: t.id, text: 'more' })).status, 429, 'refused after the deletes');
});

await test('F09-010: ticking a checklist item over and over is limited per minute', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Ticker', items: ['one'] });
  const iid = t.items[0].id;
  let last = null;
  for (let i = 0; i < 40; i++) { last = await a.T('ua', 'item', { id: t.id, item_id: iid, done: i % 2 === 0 }); if (last.status === 429) break; }
  eq(last.status, 429, 'the limit stops it');
  ok(a.count("SELECT COUNT(*) AS n FROM task_activity WHERE task_id = ?", t.id) < 60, 'not a row for every tick');
});

await test('F07-002: a project name that differs only by a non-ASCII capital is the same project', async () => {
  const a = await app();
  const p1 = await a.T('ua', 'project', { name: '\u00D1andu' }), p2 = await a.T('ua', 'project', { name: '\u00F1andu' });
  eq(p1.body.existed, false); eq(p2.body.existed, true, 'found as the same');
  eq(p2.body.project.id, p1.body.project.id);
  eq(a.count('SELECT COUNT(*) AS n FROM task_projects'), 1);
  const p3 = await a.T('ua', 'project', { name: '\u0130stanbul' }), p4 = await a.T('ua', 'project', { name: 'i\u0307stanbul' });
  eq(p4.body.existed, true, 'a dotted capital I folds the same way');
  ok(p3.status === 200);
});

await test('F07-006: the limits count letters (code points), not UTF-16 units', async () => {
  const a = await app();
  eq((await a.T('ua', 'create', { title: EMO.repeat(120) })).status, 200, '120 emoji = 120 letters, allowed');
  eq((await a.T('ua', 'create', { title: EMO.repeat(201) })).status, 400, '201 letters refused');
  eq((await a.T('ua', 'create', { title: 'x'.repeat(200) })).status, 200, '200 plain letters allowed');
  const t = await a.make('ua', { title: 'L' });
  eq((await a.T('ua', 'item', { id: t.id, text: EMO.repeat(200) })).status, 200, 'a checklist item of 200 letters');
  eq((await a.T('ua', 'item', { id: t.id, text: EMO.repeat(201) })).status, 400);
  eq((await a.T('ua', 'project', { name: EMO.repeat(60) })).status, 200, 'a project name of 60 letters');
  eq((await a.T('ua', 'project', { name: EMO.repeat(61) })).status, 400);
  eq((await a.T('ua', 'comment', { id: t.id, text: EMO.repeat(2000) })).status, 200, 'a comment of 2000 letters');
  eq((await a.T('ua', 'comment', { id: t.id, text: EMO.repeat(2001) })).status, 400);
});

await test('F09-001: two updates to different fields at once both stay', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Lost update', assignees: ['ub'] });
  let once = true;
  wrapBatch(a, async (list, real) => { if (once) { once = false; await a.T('ua', 'update', { id: t.id, due: '2099-02-01' }); } return real.batch(list); });
  const r = await a.T('ua', 'update', { id: t.id, priority: 'high' });
  eq(r.status, 200);
  const got = (await a.G('get?id=' + t.id, 'ua')).body.task;
  eq(got.priority, 'high', 'the priority change stays');
  eq(got.due, '2099-02-01', 'the due change stays');
});

await test('F09-005: a deleted task leaves a short record of the deletion', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Gone soon', assignees: ['ub'] });
  eq((await a.T('ua', 'delete', { id: t.id })).status, 200);
  eq(a.count('SELECT COUNT(*) AS n FROM task_deleted WHERE task_id = ?', t.id), 1, 'one record');
  const rec = a.DB.raw.prepare('SELECT title, by_uid, uid FROM task_deleted WHERE task_id = ?').get(t.id);
  eq([rec.title, rec.by_uid, rec.uid], ['Gone soon', 'ua', 'ua']);
});

await test('F09-007: a renamed checklist item shows the old and the new text', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Bins', items: ['Empty bins'] });
  await a.T('ua', 'item', { id: t.id, item_id: t.items[0].id, text: 'Empty the bins' });
  ok((await a.acts(t.id)).includes('checklist item renamed: Empty bins -> Empty the bins'));
});

await test('F09-002: a checklist item typed as "moved to Doing" is shown as typed', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Tea' });
  await a.T('ua', 'item', { id: t.id, text: 'Buy tea, moved to Doing' });
  ok((await a.acts(t.id)).includes('checklist item added: Buy tea, moved to Doing'));
});

await test('F09-006: a new comment is named as it is when read again', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Name' });
  const c = (await a.T('ua', 'comment', { id: t.id, text: 'hi' })).body.comment;
  const got = (await a.G('get?id=' + t.id, 'ua')).body.comments.find(x => x.id === c.id);
  eq(c.name, 'Asha Demo', 'the name of the person who wrote it');
  eq(c.name, got.name, 'the same name in both answers');
});

await test('F07-009: clearing the due date also clears the time', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Timed', due: '2099-03-03', due_time: '10:00' });
  const r = await a.T('ua', 'update', { id: t.id, due: '' });
  eq(r.status, 200);
  eq([r.body.task.due, r.body.task.due_time], ['', '']);
});

await test('F08-001: a user with active 0 cannot sign in or use Tasks (as active false)', async () => {
  const a = await app();
  a.seed('ops', 'ur', { name: 'Zero Demo', role: 'staff', active: 0 });
  eq((await a.G('list?view=mine', 'ur')).status, (await a.G('list?view=mine', 'uz')).status, 'the same answer as a paused user');
  ok((await a.G('list?view=mine', 'ur')).status !== 200);
});

await test('F08-002: removing an assignee works when a deactivated assignee stays on the task', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Two people', assignees: ['ub', 'uc'] });
  a.DB.raw.prepare("UPDATE docs SET data = json_set(data, '$.active', 0) WHERE col = 'ops' AND id = 'uc'").run();
  const r = await a.T('ua', 'update', { id: t.id, assignees: ['uc'] });
  eq(r.status, 200, 'the remove is not refused');
  eq(r.body.task.assignees.map(x => x.uid), ['uc']);
  const add = await a.T('ua', 'update', { id: t.id, assignees: ['uc', 'uz'] });
  eq(add.status, 400, 'a new deactivated person is still refused');
});

await test('picker: tasks can be given to users of every company (no company filter)', async () => {
  const a = await app();
  a.seed('ops', 'uy', { name: 'Yamuna Demo', role: 'staff', co: ['yamuna'] });
  const people = (await a.G('people', 'ua')).body.people.map(p => p.id).sort();
  for (const id of ['ua', 'ub', 'uc', 'ue', 'uy', 've', 'ux']) ok(people.includes(id), id + ' is in the picker');
  ok(!people.includes('uz'), 'a deactivated user is not');
  const made = await a.T('ua', 'create', { title: 'Cross company', assignees: ['uy', 'ue', 've'] });
  eq(made.status, 200, 'assigned across companies, viewer included');
});

done();
