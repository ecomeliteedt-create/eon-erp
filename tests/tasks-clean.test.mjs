// Tasks, clean round: the server side of the owner's decisions (made-up data only: Asha Demo, Bala Demo, Chitra Demo, Vino Demo, Gone Demo).
//  1. a switched-off person is not offered in the people list or the add-person list; on a task they stay shown (marked off) and an edit does not drop them silently
//  2. a viewer-role person can be given a task and is in the people picker
//  3. a comment and its activity line are written in one batch (a failed batch leaves neither)
//  4. the "comment deleted" activity line says whose comment it was
// Run: node --no-warnings tests/tasks-clean.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCHEMA = readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8');

async function app() {
  const a = await makeApp();
  a.DB.raw.exec(SCHEMA);
  a.seed('ops', 'ua', { name: 'Asha Demo', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Demo', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Demo', role: 'staff' });
  a.seed('ops', 've', { name: 'Vino Demo', role: 'viewer' });
  a.seed('ops', 'uz', { name: 'Gone Demo', role: 'staff', active: false });
  const T = (who, p, b) => a.call('POST', 'tasks/' + p, b, who), G = (p, who) => a.call('GET', 'tasks/' + p, null, who);
  const make = async (who, b) => (await T(who, 'create', b)).body.task;
  const onTask = id => a.DB.raw.prepare('SELECT uid FROM task_assignees WHERE task_id = ? ORDER BY uid').all(id).map(r => r.uid);
  const acts = async (id, who = 'ua') => (await G('get?id=' + id, who)).body.activity.map(x => x.what);
  return { ...a, T, G, make, onTask, acts };
}

await test('a switched-off person is not on the people list; on the task they stay shown, marked off; an edit keeps them on the task', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 4', assignees: ['ub'] });
  a.DB.raw.prepare('INSERT INTO task_assignees (task_id, uid) VALUES (?, ?)').run(t.id, 'uz'); // made-up: a task given to Gone Demo before they were switched off
  const got = (await a.G('get?id=' + t.id, 'ua')).body.task;
  eq(got.assignees.map(x => x.uid), ['ub', 'uz'], 'the detail lists the switched-off assignee too');
  eq(got.assignees.find(x => x.uid === 'uz').off, 1, 'and marks them off');
  const people = (await a.G('people', 'ua')).body.people.map(p => p.id);
  ok(!people.includes('uz'), 'the people list has no switched-off person');
  ok(people.includes('ve'), 'the people list has the viewer');

  let r = await a.T('ua', 'update', { id: t.id, assignees: ['ub', 'uc'] });
  eq(r.status, 200, 'adding a person works while a switched-off one is on the task');
  eq(a.onTask(t.id), ['ub', 'uc', 'uz'], 'the switched-off person is still on the task');
  eq((await a.G('get?id=' + t.id, 'ua')).body.task.assignees.map(x => x.uid), ['ub', 'uc', 'uz'], 'and is still shown, marked off');

  r = await a.T('ua', 'update', { id: t.id, assignees: [] });
  eq(r.status, 200, 'removing the active people works');
  eq(a.onTask(t.id), ['uz'], 'only the switched-off person stays, and nothing is logged as unassigned for them');
  const acts = (await a.G('get?id=' + t.id, 'ua')).body.activity.map(x => x.what);
  ok(!acts.some(w => w.includes('Gone Demo')), 'the activity does not name the switched-off person');
  ok(acts.includes('unassigned Bala Demo') && acts.includes('unassigned Chitra Demo'), 'the removals of active people are logged');
});

await test('a viewer-role person can be given a task and is on the people picker (the owner allows it)', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Check the viewer copy', assignees: ['ve'] });
  eq(t.assignees.map(x => x.uid), ['ve'], 'the viewer is assigned');
  const people = (await a.G('people', 'ua')).body.people.map(p => p.id);
  ok(people.includes('ve'), 'the viewer is in the picker');
  const seen = await a.G('get?id=' + t.id, 've');
  eq(seen.status, 200, 'the viewer can open the task they were given');
});

await test('a comment and its activity line are one batch: when the batch fails, neither is written', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Batch check', assignees: ['ub'] });
  const real = a.env.DB.batch.bind(a.env.DB);
  a.env.DB.batch = async () => { throw new Error('injected batch failure'); };
  let r;
  try { r = await a.T('ua', 'comment', { id: t.id, text: 'Half written?' }); } finally { a.env.DB.batch = real; }
  ok(r.status >= 500, 'the request fails: ' + r.status);
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM task_comments WHERE task_id = ?').get(t.id).n, 0, 'no comment was saved');
  ok(!(await a.acts(t.id)).includes('comment added'), 'no comment line in the activity');
  r = await a.T('ua', 'comment', { id: t.id, text: 'Written now' });
  eq(r.status, 200, 'the next try works');
  ok(r.body.comment && r.body.comment.id > 0, 'the answer has the id of the new comment');
  ok((await a.acts(t.id)).includes('comment added'), 'and its activity line is there');
});

await test('a staff creator cannot delete another person comment (403), and nothing is logged', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Comment owner check', assignees: ['ub'] });
  const c = (await a.T('ub', 'comment', { id: t.id, text: 'Bala wrote this' })).body.comment;
  const del = await a.T('ua', 'comment-del', { id: t.id, comment_id: c.id });
  eq(del.status, 403, 'refused');
  ok(!(await a.acts(t.id)).includes('comment deleted'), 'no deletion line');
});

await test('an admin deleting another person comment: the activity says whose comment it was', async () => {
  const a = await app();
  a.seed('ops', 'adm', { name: 'Admin Demo', role: 'admin' });
  const t = await a.make('ua', { title: 'Comment owner check', assignees: ['ub'] });
  const c = (await a.T('ub', 'comment', { id: t.id, text: 'Bala wrote this' })).body.comment;
  const del = await a.T('adm', 'comment-del', { id: t.id, comment_id: c.id });
  eq(del.status, 200, 'an admin can delete it');
  const line = (await a.G('get?id=' + t.id, 'ua')).body.activity.map(x => x.what).filter(w => w.startsWith('comment'));
  eq(line, ['comment added', 'comment by Bala Demo deleted'], 'the line names the author');
});

done();
