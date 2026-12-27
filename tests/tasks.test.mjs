// Tasks: the server side of the to-do list. Made-up data only (Asha Demo, Bala Demo, Chitra Demo; "Count rack 4").
// Run: node --no-warnings tests/tasks.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCHEMA = readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8');
const NOWHERE = 'AAAAAAAAAAAAAAAAAAAA'; // a well-formed id that no task has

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
  // a request with a body that is not JSON
  const rawPost = async (p, text, who) => { const r = await a.mod.onRequest({ request: new Request('http://localhost/api/tasks/' + p, { method: 'POST', headers: { 'x-dev-user': who, 'content-type': 'application/json', origin: 'http://localhost' }, body: text }), env: a.env, waitUntil() {} }); return { status: r.status, body: JSON.parse(await r.text()) }; };
  const make = async (who, b) => (await T(who, 'create', b)).body.task;
  const titles = async (view, who) => (await G('list?view=' + view, who)).body.tasks.map(t => t.title).sort();
  const acts = async (id, who = 'ux') => (await G('get?id=' + id, who)).body.activity.map(x => x.what);
  return { ...a, T, G, rawPost, make, titles, acts };
}

await test('create: a task with people, a checklist, and its first activity rows', async () => {
  const a = await app();
  const r = await a.T('ua', 'create', { title: 'Count rack 4', assignees: ['ub', 'uc'], due: '2099-12-31', due_time: '10:30', priority: 'high', items: ['Empty the bins', 'Photo of the shelves'], description: 'Made-up test task', repeat: 'never' });
  eq(r.status, 200); const t = r.body.task;
  eq(Object.keys(t).sort(), ['assignees', 'by_name', 'by_uid', 'comment_count', 'created_at', 'description', 'done_at', 'done_count', 'due', 'due_time', 'id', 'items', 'items_total', 'priority', 'project_id', 'project_name', 'repeat', 'source', 'status', 'title', 'updated_at']);
  eq(t.title, 'Count rack 4'); eq(t.status, 'todo'); eq(t.priority, 'high'); eq(t.due, '2099-12-31'); eq(t.due_time, '10:30');
  eq(t.by_uid, 'ua'); eq(t.by_name, 'Asha Demo'); eq(t.source, 'manual'); eq(t.repeat, 'never'); eq(t.done_at, null); eq(t.project_id, null);
  eq(t.assignees, [{ uid: 'ub', name: 'Bala Demo' }, { uid: 'uc', name: 'Chitra Demo' }]);
  eq(t.items.map(i => i.text), ['Empty the bins', 'Photo of the shelves']); eq(t.items_total, 2); eq(t.done_count, 0); eq(t.comment_count, 0);
  eq(await a.acts(t.id), ['created', 'assigned to Bala Demo', 'assigned to Chitra Demo'], 'the activity of a new task');
  const c = await a.make('ub', { title: 'Chat note', source: 'chat' }); eq(c.source, 'manual', 'CT16: the server sets the source; a client cannot make a task look as if it came from a chat');
  eq((await a.T('ua', 'create', { title: 'Plain', assignees: [] })).body.task.assignees, [], 'nobody given is fine');
});

await test('list views: mine, given, overdue, done, all (the same rules for every user)', async () => {
  const a = await app();
  await a.make('ua', { title: 'Count rack 4', assignees: ['ub'], due: '2099-12-31' });
  const vendor = await a.make('ub', { title: 'Call the vendor', assignees: ['ua'], due: '2020-01-01' });
  await a.make('uc', { title: 'Clean the bench', assignees: ['uc'] });
  eq(await a.titles('mine', 'ub'), ['Count rack 4'], 'mine: given to me, not done');
  eq(await a.titles('given', 'ua'), ['Count rack 4'], 'given: made by me, not done');
  eq(await a.titles('given', 'ub'), ['Call the vendor']);
  eq(await a.titles('overdue', 'ua'), ['Call the vendor'], 'overdue: a due date before today, not done, and mine to see');
  eq(await a.titles('overdue', 'uc'), [], 'a task with no date is never overdue');
  eq(await a.titles('all', 'ua'), ['Call the vendor', 'Count rack 4']);
  eq(await a.titles('all', 'uc'), ['Clean the bench'], 'a user sees only the tasks made by or given to them');
  eq(await a.titles('all', 'ux'), ['Call the vendor', 'Clean the bench', 'Count rack 4'], 'an admin sees all');
  eq(await a.titles('done', 'ua'), []);
  await a.T('ua', 'status', { id: vendor.id, status: 'done' });
  eq(await a.titles('done', 'ua'), ['Call the vendor']); eq(await a.titles('overdue', 'ua'), [], 'a done task is not overdue');
  eq(await a.titles('mine', 'ua'), [], 'a done task leaves mine');
  eq(await a.titles('done', 'ux'), ['Call the vendor']);
  eq((await a.G('list?view=mine&status=done', 'ua')).body.tasks.length, 0, 'status filter');
  eq((await a.G('list?view=all&status=done', 'ua')).body.tasks.map(t => t.title), ['Call the vendor'], 'status filter with all');
  const p = (await a.T('ua', 'project', { name: 'Stores' })).body.project;
  await a.T('ub', 'update', { id: vendor.id, project_id: p.id }); // the creator (ub) moves it; an assignee may not
  eq((await a.G('list?view=all&project=' + p.id, 'ua')).body.tasks.map(t => t.project_name), ['Stores'], 'project filter');
});

await test('get: the task, comments and activity; a non-member and a missing id get the same answer', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 4', assignees: ['ub'] });
  await a.T('ub', 'comment', { id: t.id, text: 'Started on shelf A' });
  const g = (await a.G('get?id=' + t.id, 'ub')).body;
  eq(Object.keys(g).sort(), ['activity', 'activity_more', 'comments', 'task']);
  eq(g.comments.map(c => [c.uid, c.name, c.text]), [['ub', 'Bala Demo', 'Started on shelf A']]);
  eq(g.task.comment_count, 1);
  const nm = await a.G('get?id=' + t.id, 'uc'), missing = await a.G('get?id=' + NOWHERE, 'uc'), junk = await a.G('get?id=nope', 'uc');
  eq(nm.status, 404); eq(nm.body, missing.body, 'non-member = missing'); eq(junk.body, missing.body, 'junk id = missing');
  eq((await a.T('uc', 'update', { id: t.id, title: 'x' })).body, (await a.T('uc', 'update', { id: NOWHERE, title: 'x' })).body, 'an update by a non-member = missing');
  eq((await a.T('uc', 'status', { id: t.id, status: 'done' })).body, (await a.T('uc', 'status', { id: NOWHERE, status: 'done' })).body);
  eq((await a.T('uc', 'delete', { id: t.id })).body, (await a.T('uc', 'delete', { id: NOWHERE })).body);
  eq((await a.T('uc', 'comment', { id: t.id, text: 'hi' })).body, (await a.T('uc', 'comment', { id: NOWHERE, text: 'hi' })).body);
  eq(nm.status, 404); eq((await a.G('get?id=' + NOWHERE, 'uc')).status, 404);
  eq((await a.G('get?id=' + t.id, 'ux')).status, 200, 'an admin may see it');
  eq((await a.G('get?id=' + t.id, 'none')).status, 401, 'not signed in');
  eq(a.DB.raw.prepare("SELECT COUNT(*) AS n FROM task_comments WHERE task_id = ?").get(t.id).n, 1, 'the refused comment was not saved');
});

await test('update: fields change, each change is an activity row, nothing changes when nothing is different', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 4', assignees: ['ub', 'uc'], due: '2099-12-31' });
  const r = await a.T('ua', 'update', { id: t.id, title: 'Count rack 5', due: '2099-11-30', assignees: ['uc'], priority: 'urgent', description: 'Shelf B too', due_time: '09:15' });
  eq(r.status, 200); eq(r.body.task.title, 'Count rack 5'); eq(r.body.task.due, '2099-11-30'); eq(r.body.task.due_time, '09:15'); eq(r.body.task.priority, 'urgent');
  eq(r.body.task.assignees, [{ uid: 'uc', name: 'Chitra Demo' }]);
  const what = await a.acts(t.id);
  for (const w of ['renamed to Count rack 5', 'due changed to 2099-11-30', 'time changed to 09:15', 'priority changed to urgent', 'description changed', 'unassigned Bala Demo']) ok(what.includes(w), 'activity: ' + w);
  eq(what.slice(-1), ['unassigned Bala Demo'], 'the removal is the last change');
  const before = what.length, same = await a.T('ua', 'update', { id: t.id, title: 'Count rack 5', due: '2099-11-30', assignees: ['uc'] });
  eq(same.status, 200); eq((await a.acts(t.id)).length, before, 'an unchanged save writes no activity row');
  eq((await a.T('ua', 'update', { id: t.id, due: '', due_time: '' })).body.task.due, '', 'a date (and its time) can be removed');
  eq((await a.T('ua', 'update', { id: t.id, due: '' })).status, 200, 'a date with no time left: fine');
  eq((await a.T('ua', 'update', { id: t.id, due: '2026-02-31' })).status, 400, 'a date that is not real');
  eq((await a.T('ua', 'update', { id: t.id, status: 'done' })).status, 400, 'the status is changed by /status');
  eq((await a.T('ub', 'update', { id: t.id, title: 'x' })).status, 404, 'a person taken off the task cannot see it');
  eq((await a.T('uc', 'update', { id: t.id, project_id: NOWHERE })).status, 400, 'no such project');
});

await test('status: done sets done_at, reopening clears it, every move is in the activity', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 4', assignees: ['ub'] });
  const d = await a.T('ub', 'status', { id: t.id, status: 'done' });
  eq(d.status, 200); eq(d.body.task.status, 'done'); ok(d.body.task.done_at > 0, 'done_at is set');
  const o = await a.T('ub', 'status', { id: t.id, status: 'doing' });
  eq(o.body.task.status, 'doing'); eq(o.body.task.done_at, null, 'reopening clears done_at');
  await a.T('ub', 'status', { id: t.id, status: 'waiting' });
  eq((await a.acts(t.id)).slice(2), ['moved to Done', 'reopened, moved to In progress', 'moved to Waiting']);
  eq((await a.T('ub', 'status', { id: t.id, status: 'finished' })).status, 400, 'unknown status');
  eq((await a.T('ub', 'status', { id: t.id })).status, 400, 'no status');
});

await test('repeat: a weekly task makes its next occurrence when done; a daily one with no date uses today', async () => {
  const a = await app();
  const w = await a.make('ua', { title: 'Weekly stock count', assignees: ['ub'], due: '2099-12-01', repeat: 'weekly', items: ['Count shelf A'] });
  await a.T('ua', 'item', { id: w.id, item_id: w.items[0].id, done: true });
  const d = await a.T('ub', 'status', { id: w.id, status: 'done' });
  eq(d.body.task.status, 'done');
  const next = (await a.G('list?view=mine', 'ub')).body.tasks.find(t => t.title === 'Weekly stock count');
  eq(next.due, '2099-12-08', 'the next one, a week after'); eq(next.status, 'todo'); eq(next.repeat, 'weekly');
  eq(next.assignees, [{ uid: 'ub', name: 'Bala Demo' }]); eq(next.items.map(i => [i.text, i.done]), [['Count shelf A', false]], 'the checklist starts again, unticked');
  eq(next.done_at, null);
  eq((await a.T('ub', 'status', { id: w.id, status: 'done' })).body.task.status, 'done', 'done again changes nothing');
  eq((await a.G('list?view=all', 'ua')).body.tasks.filter(t => t.title === 'Weekly stock count').length, 2, 'still two: no extra one');
  const dl = await a.make('ua', { title: 'Daily check', assignees: ['ub'], due: '2099-12-01', repeat: 'daily' });
  const dd = await a.T('ub', 'status', { id: dl.id, status: 'done' });
  eq(dd.body.next_task && dd.body.next_task.due, '2099-12-02', 'CT46: the next one is returned, due the day after');
  const dn = (await a.G('list?view=mine', 'ub')).body.tasks.find(t => t.title === 'Daily check');
  eq(dn.due, '2099-12-02', 'a daily task: the next day');
  const nr = await a.make('ua', { title: 'Once only', assignees: ['ub'], due: '2099-12-01' });
  await a.T('ub', 'status', { id: nr.id, status: 'done' });
  eq((await a.G('list?view=mine', 'ub')).body.tasks.filter(t => t.title === 'Once only').length, 0, 'a task that does not repeat makes no next one');
});

await test('checklist: add, tick, untick, rename, remove; 50 items at most', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 4', assignees: ['ub'], items: ['Empty the bins'] });
  const add = await a.T('ub', 'item', { id: t.id, text: 'Label the bins' });
  eq(add.status, 200); eq(add.body.task.items_total, 2); eq(add.body.task.items.map(i => i.text), ['Empty the bins', 'Label the bins']);
  const id1 = add.body.task.items[0].id, id2 = add.body.task.items[1].id;
  eq((await a.T('ub', 'item', { id: t.id, item_id: id1, done: true })).body.task.done_count, 1, 'ticked');
  eq((await a.T('ub', 'item', { id: t.id, item_id: id1, done: false })).body.task.done_count, 0, 'unticked');
  eq((await a.T('ub', 'item', { id: t.id, item_id: id2, text: 'Label every bin' })).body.task.items[1].text, 'Label every bin', 'renamed');
  const rm = await a.T('ub', 'item', { id: t.id, item_id: id2, remove: true });
  eq(rm.body.task.items_total, 1, 'removed'); eq(rm.body.task.items_total, rm.body.task.items.length);
  const what = await a.acts(t.id);
  ok(what.includes('checklist item added: Label the bins') && what.includes('checklist item ticked: Empty the bins') && what.includes('checklist item unticked: Empty the bins') && what.includes('checklist item removed: Label every bin'), 'activity of the checklist');
  eq((await a.T('ub', 'item', { id: t.id })).status, 400, 'add needs text');
  eq((await a.T('ub', 'item', { id: t.id, item_id: 987654, done: true })).status, 400, 'an item of another task / none');
  eq((await a.T('ub', 'item', { id: t.id, item_id: 'abc', done: true })).status, 400, 'a bad item id');
  eq((await a.T('ub', 'item', { id: t.id, text: 'x'.repeat(201) })).status, 400, 'item text too long');
  const full = await a.make('ua', { title: 'Full list', assignees: ['ub'], items: Array.from({ length: 50 }, (_, i) => 'Step ' + (i + 1)) });
  eq(full.items_total, 50);
  eq((await a.T('ub', 'item', { id: full.id, text: 'Step 51' })).status, 400, 'the 51st item is refused');
  eq((await a.T('ua', 'create', { title: 'Too many', items: Array.from({ length: 51 }, (_, i) => 'S' + i) })).status, 400);
});

await test('comments: plain text, 500 per task at most, each one an activity row', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 4', assignees: ['ub'] });
  const c = await a.T('ub', 'comment', { id: t.id, text: '  <b>Shelf A done</b>  ' });
  eq(c.status, 200); eq(c.body.comment.text, '<b>Shelf A done</b>', 'stored as sent (plain text), trimmed'); eq(c.body.comment.name, 'Bala Demo');
  eq((await a.T('ub', 'comment', { id: t.id, text: '   ' })).status, 400, 'empty');
  eq((await a.T('ub', 'comment', { id: t.id, text: 'x'.repeat(2001) })).status, 400, 'too long');
  eq((await a.T('ub', 'comment', { id: t.id, text: 42 })).status, 400, 'not text');
  const ins = a.DB.raw.prepare('INSERT INTO task_comments (task_id, uid, text, at) VALUES (?, ?, ?, ?)');
  for (let i = 1; i < 499; i++) ins.run(t.id, 'ua', 'Comment ' + i, Date.now() - 3600000); // with the one above: 499 comments (written an hour ago: the per-minute limit of R23 is not what is tested here)
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM task_comments WHERE task_id = ?').get(t.id).n, 499);
  const last = await a.T('ua', 'comment', { id: t.id, text: 'The 500th' });
  eq(last.status, 200, 'the 500th is fine');
  const over = await a.T('ua', 'comment', { id: t.id, text: 'The 501st' });
  eq(over.status, 400, 'the 501st is refused'); eq(over.body.error.code, 'invalid_argument');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM task_comments WHERE task_id = ?').get(t.id).n, 500, 'still 500');
  eq((await a.G('list?view=all', 'ua')).body.tasks[0].comment_count, 500);
  ok((await a.acts(t.id)).includes('comment added'), 'activity');
  const g = (await a.G('get?id=' + t.id, 'ua')).body;
  eq(g.comments.length, 500, 'get returns the 500 comments');
});

await test('projects: create, list, the same name again is the same project, bad names and unknown projects refused', async () => {
  const a = await app();
  const p = await a.T('ua', 'project', { name: '  Stores   Team ' });
  eq(p.status, 200); eq(p.body.project.name, 'Stores Team');
  const again = await a.T('ub', 'project', { name: 'stores team' });
  eq(again.body.project.id, p.body.project.id, 'any capitals: the same project');
  eq((await a.G('projects', 'uc')).body.projects.map(x => x.name), ['Stores Team']);
  eq((await a.T('ua', 'project', { name: '' })).status, 400); eq((await a.T('ua', 'project', { name: 'x'.repeat(61) })).status, 400);
  eq((await a.T('ua', 'project', { name: 'bad\u0007name' })).status, 400);
  const t = await a.make('ua', { title: 'Count rack 4', project_id: p.body.project.id });
  eq(t.project_name, 'Stores Team');
  eq((await a.T('ua', 'create', { title: 'x', project_id: 'NOPE' })).status, 400, 'unknown project');
  eq((await a.T('ua', 'create', { title: 'x', project_id: NOWHERE })).status, 400, 'no such project');
  eq((await a.T('ua', 'update', { id: t.id, project_id: null })).body.task.project_id, null, 'a task can leave its project');
});

await test('delete: the maker or an admin; an assignee is refused; the task and its rows go', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 4', assignees: ['ub'], items: ['One'] });
  await a.T('ub', 'comment', { id: t.id, text: 'Hello' });
  eq((await a.T('ub', 'delete', { id: t.id })).status, 403, 'an assignee is not the maker');
  eq((await a.T('uc', 'delete', { id: t.id })).status, 404, 'a non-member: not found');
  eq((await a.T('ua', 'delete', { id: t.id })).status, 200);
  eq((await a.G('get?id=' + t.id, 'ua')).status, 404, 'gone');
  for (const tb of ['tasks', 'task_assignees', 'task_items', 'task_comments', 'task_activity']) eq(a.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${tb} WHERE ${tb === 'tasks' ? 'id' : 'task_id'} = ?`).get(t.id).n, 0, tb + ' is empty');
  const t2 = await a.make('ub', { title: 'Made by Bala', assignees: ['uc'] });
  eq((await a.T('ux', 'delete', { id: t2.id })).status, 200, 'an admin may delete');
  eq((await a.T('ub', 'delete', { id: NOWHERE })).status, 404);
});

await test('roles: the EDP-only role has Tasks too (its own tasks only); a viewer reads but does not change', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 4', assignees: ['ve'] });
  eq((await a.G('list?view=mine', 've')).body.tasks.map(x => x.title), ['Count rack 4'], 'a viewer sees the task given to them');
  eq((await a.G('get?id=' + t.id, 've')).status, 200);
  eq((await a.T('ve', 'create', { title: 'x' })).status, 403, 'a viewer cannot create');
  eq((await a.T('ve', 'comment', { id: t.id, text: 'x' })).status, 403);
  eq((await a.T('ve', 'status', { id: t.id, status: 'done' })).status, 403);
  // Owner rule (Admin company access): Tasks are on for every user of every company, the EDP-only role too.
  // That user still sees only their own tasks: a task of other people is "not found" for them.
  eq((await a.G('list?view=all', 'ue')).status, 200, 'EDP-only: the list opens');
  eq((await a.G('list?view=all', 'ue')).body.tasks.length, 0, 'EDP-only: no task of other people in it');
  ok((await a.G('get?id=' + t.id, 'ue')).status >= 400, 'EDP-only: a task of other people does not open');
  eq((await a.G('projects', 'ue')).status, 200);
  eq((await a.G('list', 'none')).status, 401, 'not signed in');
  eq((await a.G('nope', 'ua')).status, 404);
  eq((await a.call('PUT', 'tasks/list', {}, 'ua')).status, 405, 'PUT is refused');
});

await test('bad input is refused with 400 (never 500), and says what is wrong', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 4', assignees: ['ub'], due: '2099-12-31' });
  const bad = [
    ['create', {}], ['create', { title: '' }], ['create', { title: 'x'.repeat(201) }], ['create', { title: 'two\nlines' }], ['create', { title: 42 }],
    ['create', { title: 'x', due: '2026-02-31' }], ['create', { title: 'x', due: 'tomorrow' }], ['create', { title: 'x', due: '2026-1-1' }],
    ['create', { title: 'x', due_time: '10:00' }], ['create', { title: 'x', due: '2099-01-01', due_time: '25:00' }],
    ['create', { title: 'x', priority: 'urgentish' }], ['create', { title: 'x', status: 'finished' }], ['create', { title: 'x', repeat: 'monthly' }],
    ['create', { title: 'x', source: 'email' }], ['create', { title: 'x', assignees: 'ub' }], ['create', { title: 'x', assignees: ['nobody'] }],
    ['create', { title: 'x', assignees: ['uz'] }], ['create', { title: 'x', assignees: Array.from({ length: 21 }, (_, i) => 'p' + i) }],
    ['create', { title: 'x', assignees: [{ uid: 'ub' }] }], ['create', { title: 'x', items: ['x'.repeat(201)] }], ['create', { title: 'x', items: 'one' }],
    ['create', { title: 'x', description: 'x'.repeat(5001) }], ['create', { title: 'x', description: { a: 1 } }],
    ['update', { id: t.id, title: '' }], ['update', { id: t.id, due: 'soon' }], ['update', { id: t.id, due: '' , due_time: '10:00' }],
    ['update', { id: t.id, priority: 'x' }], ['update', { id: t.id, repeat: 'x' }], ['update', { id: t.id, status: 'done' }],
    ['update', { id: t.id, assignees: ['nobody'] }], ['update', { id: t.id, project_id: 'x' }], ['update', {}],
    ['status', { id: t.id }], ['status', { id: t.id, status: 'x' }], ['status', {}],
    ['comment', { id: t.id }], ['comment', { id: t.id, text: '' }], ['comment', {}],
    ['item', { id: t.id, item_id: 'abc', done: true }], ['item', { id: t.id, done: 'yes', text: 'x' }], ['item', { id: t.id, text: '' }], ['item', {}],
    ['delete', {}], ['project', {}], ['project', { name: 5 }],
  ];
  for (const [p, b] of bad) {
    const r = await a.T('ua', p, b);
    ok(r.status === 400 || r.status === 404, p + ' ' + JSON.stringify(b).slice(0, 60) + ' gave ' + r.status);
    ok(r.status !== 500, p + ' gave a server error');
  }
  eq((await a.rawPost('create', '{not json', 'ua')).status, 400, 'a body that is not JSON');
  eq((await a.rawPost('create', '[1,2]', 'ua')).status, 400, 'a list, not an object');
  for (const q of ['view=everything', 'status=x', 'project=bad', 'before=5', 'before=abc&before_id=' + t.id, 'before_id=x']) eq((await a.G('list?' + q, 'ua')).status, 400, 'list ' + q);
  eq((await a.G('get', 'ua')).status, 400, 'get without an id');
  eq((await a.T('ua', 'nope', {})).status, 404);
  eq((await a.call('GET', 'tasks/get?id=' + t.id, null, 'ua')).body.task.due, '2099-12-31', 'the task was not changed by the refused tries');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 1, 'and no task was made');
});

await test('list paging: 200 a page, newest change first, the next page picks up from where it stopped', async () => {
  const a = await app();
  const base = Date.now();
  const ins = a.DB.raw.prepare('INSERT INTO tasks (id, title, status, priority, due, due_time, project_id, by_uid, created_at, updated_at, done_at, repeat, description, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const ids = [];
  for (let i = 0; i < 205; i++) { const id = 'tsk' + String(i).padStart(17, '0'); ids.push(id); ins.run(id, 'Count rack ' + i, 'todo', 'normal', '', '', null, 'ua', base, base - i * 1000, null, 'never', '', 'manual'); }
  const p1 = (await a.G('list?view=all', 'ua')).body;
  eq(p1.tasks.length, 200); eq(p1.more, true); ok(p1.next && p1.next.before && p1.next.before_id, 'a next page is named');
  eq(p1.tasks[0].id, ids[0], 'newest change first');
  const p2 = (await a.G('list?view=all&before=' + p1.next.before + '&before_id=' + p1.next.before_id, 'ua')).body;
  eq(p2.tasks.length, 5); eq(p2.more, false); eq(p2.next, null);
  eq(new Set([...p1.tasks, ...p2.tasks].map(t => t.id)).size, 205, 'no task twice, none missed');
  // statements for a full page of 200: the signed-in user (2), the page (1), then the people and the checklist of the page in one batch (2)
  let n = 0; const p0 = a.DB.prepare; // every statement is prepared once, batched or not
  a.DB.prepare = s => { n++; return p0(s); };
  const small = await a.G('list?view=all', 'ua'); a.DB.prepare = p0;
  ok(small.status === 200 && small.body.tasks.length === 200); ok(n <= 5, 'a list request takes ' + n + ' statements (at most 5)');
  console.log('       statements for one list request (sign-in included): ' + n);
});

await test('schema-tasks.sql: additive only, runs again without a change, touches no chat table', async () => {
  const one = new DatabaseSync(':memory:'); one.exec(readFileSync(path.join(root, 'schema.sql'), 'utf8'));
  const strip = s => s.split('\n').map(l => l.replace(/--.*$/, '').trimEnd()).filter(l => l.trim()).join('\n');
  const stmts = strip(SCHEMA).split(';').map(s => s.trim()).filter(Boolean);
  ok(stmts.every(s => /^CREATE (TABLE|INDEX|UNIQUE INDEX) IF NOT EXISTS /.test(s)), 'only CREATE ... IF NOT EXISTS statements');
  ok(!/chat_/i.test(strip(SCHEMA)), 'no chat table is named');
  one.exec(SCHEMA); const list = () => one.prepare("SELECT type, name FROM sqlite_master WHERE name LIKE 'task%' OR name = 'tasks' ORDER BY name").all().map(r => r.name).join(',');
  const first = list(); one.exec(SCHEMA); eq(list(), first, 'a second run changes nothing');
  eq(first, 'task_activity,task_activity_task,task_assignees,task_assignees_uid,task_comments,task_comments_task,task_deleted,task_deleted_task,task_items,task_items_task,task_projects,task_projects_name,task_rate,task_rate_uid,tasks,tasks_by_uid,tasks_proj_updated,tasks_status_due,tasks_updated');
});

done();
