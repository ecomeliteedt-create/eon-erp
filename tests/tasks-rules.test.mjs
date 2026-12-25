// Two owner rules (25 Dec 2026): Tasks can be given to EDP-only people (old rule R82 gone), and every task counter counts
// unfinished work only. Made-up data only. Run: node --no-warnings tests/tasks-rules.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function app() {
  const a = await makeApp();
  a.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8'));
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'edprole', { name: 'Edp Report', rights: { edp: 'vae' } });
  a.seed('roles', 'edpread', { name: 'Edp Read', rights: { edp: 'v' } });
  a.seed('ops', 'ua', { name: 'Asha Demo', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Demo', role: 'staff' });
  a.seed('ops', 'ed', { name: 'Edp Demo', role: 'edprole' });
  a.seed('ops', 'el', { name: 'Edp Listed', role: 'staff', cos: ['edp'] }); // EDP only by the saved company list
  a.seed('ops', 'er', { name: 'Edp Reader', role: 'edpread' });
  a.seed('ops', 'ep', { name: 'Edp Paused', role: 'edprole', active: false });
  a.seed('ops', 'ex', { name: 'Edp Removed', role: 'edprole', active: false, removed: 5 });
  const T = (who, p, b) => a.call('POST', 'tasks/' + p, b, who), G = (p, who) => a.call('GET', 'tasks/' + p, null, who);
  return { ...a, T, G };
}

await test('the people picker lists EDP-only people; paused and removed people are not on it', async () => {
  const a = await app();
  for (const who of ['ua', 'ed', 'er']) eq((await a.G('people', who)).body.people.map(p => p.id).sort(), ['ed', 'el', 'er', 'ua', 'ub'], 'asked by ' + who);
});

await test('create and update: EDP-only people can be assigned; paused, removed and unknown ones cannot', async () => {
  const a = await app();
  const r = await a.T('ua', 'create', { title: 'Send the report', assignees: ['ed', 'el', 'er'] });
  eq(r.status, 200, JSON.stringify(r.body));
  eq(r.body.task.assignees.map(x => x.uid), ['ed', 'el', 'er']);
  const t = (await a.T('ua', 'create', { title: 'Another' })).body.task;
  eq((await a.T('ua', 'update', { id: t.id, assignees: ['ed'] })).body.task.assignees.map(x => x.uid), ['ed']);
  for (const who of ['ep', 'ex', 'nobody']) {
    eq((await a.T('ua', 'create', { title: 'No', assignees: [who] })).status, 400, 'create ' + who);
    eq((await a.T('ua', 'update', { id: t.id, assignees: [who] })).status, 400, 'update ' + who);
  }
});

await test('an EDP-only assignee sees his own tasks only, and works on them like any assignee', async () => {
  const a = await app();
  const mine = (await a.T('ua', 'create', { title: 'For EDP', assignees: ['ed'], items: ['Step one'] })).body.task;
  const other = (await a.T('ua', 'create', { title: 'Not for EDP', assignees: ['ub'] })).body.task;
  for (const view of ['mine', 'all']) eq((await a.G('list?view=' + view, 'ed')).body.tasks.map(t => t.title), ['For EDP'], view);
  eq((await a.G('get?id=' + mine.id, 'ed')).status, 200);
  eq((await a.G('get?id=' + other.id, 'ed')).status, 404, 'another task is "not there"');
  eq((await a.T('ed', 'status', { id: other.id, status: 'done' })).status, 404);
  eq((await a.T('ed', 'comment', { id: other.id, text: 'x' })).status, 404);
  eq((await a.T('ed', 'status', { id: mine.id, status: 'doing' })).status, 200);
  eq((await a.T('ed', 'item', { id: mine.id, item_id: mine.items[0].id, done: true })).status, 200);
  eq((await a.T('ed', 'comment', { id: mine.id, text: 'Sent' })).status, 200);
  eq((await a.T('ed', 'update', { id: mine.id, title: 'Changed' })).status, 403, 'only the creator or an admin changes the task');
  eq((await a.T('ed', 'delete', { id: mine.id })).status, 403);
  eq((await a.T('ed', 'status', { id: mine.id, status: 'done' })).status, 200);
  eq((await a.G('list?view=done', 'ed')).body.tasks.map(t => t.title), ['For EDP']);
});

await test('a read-only EDP assignee reads and does not change (the viewer rule)', async () => {
  const a = await app();
  const t = (await a.T('ua', 'create', { title: 'Read this', assignees: ['er'] })).body.task;
  eq((await a.G('list?view=mine', 'er')).body.tasks.length, 1);
  eq((await a.T('er', 'status', { id: t.id, status: 'done' })).status, 403);
});

await test('being given a task opens no ERP data to an EDP-only user', async () => {
  const a = await app();
  a.seed('products', 'p1', { code: 'T1', name: 'Test item', sizes: ['M'] });
  a.seed('txns', 'x1', { type: 'in' });
  const before = (await a.call('GET', 'sync?since=0', null, 'ed')).body;
  await a.T('ua', 'create', { title: 'For EDP', assignees: ['ed'] });
  const after = (await a.call('GET', 'sync?since=0', null, 'ed')).body;
  ok(!/Test item/.test(JSON.stringify(after)), 'no stock records');
  eq(JSON.stringify(after.docs && after.docs.products || null), JSON.stringify(before.docs && before.docs.products || null));
  const r = await a.call('GET', 'doc?col=products&id=p1', null, 'ed');
  ok(r.status !== 200 && !/Test item/.test(JSON.stringify(r.body)), 'the record itself is refused: ' + r.status);
});

await test('counters: every number on the chips and the rail leaves finished tasks out; only Done counts them', async () => {
  const src = readFileSync(path.join(root, 'public/js/tasks.js'), 'utf8');
  const fn = src.slice(src.indexOf('function tkCounts()'), src.indexOf('/* the tasks on screen'));
  const me = 'u1', A = [{ uid: me }];
  const all = [{ status: 'todo', by_uid: me, assignees: A }, { status: 'waiting', by_uid: me, assignees: A }, { status: 'doing', by_uid: 'u2', assignees: [] },
    { status: 'done', by_uid: me, assignees: A }, { status: 'done', by_uid: me, assignees: A, due: '2020-01-01' }];
  const C = vm.runInNewContext(fn + ';tkCounts()', { TK: { all }, tkMe: () => me, tkMine: t => t.assignees.some(a => a.uid === me), tkOver: t => !!t.due && t.status !== 'done' });
  eq({ ...C }, { all: 3, mine: 2, given: 2, overdue: 0, waiting: 1, done: 2 });
});

done();
