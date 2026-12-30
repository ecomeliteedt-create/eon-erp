// Chat task cards and the Tasks module are one task (fix-chat-task-link): made together, kept in step both ways, and
// announcement chats keep the 100-member limit. Made-up data only.
// Run: node --no-warnings tests/fix-chat-task-link.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done } from './harness.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TASKS_SQL = readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8');

async function app() {
  const a = await makeApp();
  a.DB.raw.exec(TASKS_SQL);
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'uo', { name: 'Omar Test', role: 'staff' }); // not in the chat
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const T = (p, b, who) => a.call('POST', 'tasks/' + p, b, who), TG = (p, who) => a.call('GET', 'tasks/' + p, null, who);
  const row = id => a.DB.raw.prepare('SELECT * FROM tasks WHERE id = ?').get(id) || null;
  const link = msg => { const r = a.DB.raw.prepare('SELECT id FROM tasks WHERE source = ?').get('chat:' + msg); return r ? r.id : null; }; // the link: the Tasks item's source is 'chat:<card message id>'
  const assignees = id => a.DB.raw.prepare('SELECT uid FROM task_assignees WHERE task_id = ? ORDER BY uid').all(id).map(r => r.uid);
  const card = async (msg, who, c) => (await G('msgs?c=' + c, who)).body.msgs.find(m => m.id === msg);
  const group = async () => (await P('group', { name: 'Team', members: ['ub', 'uc'] }, 'ua')).body.c;
  const make = async (c, who, to, due, title = 'Send the bill') => (await P('task', { c, title, to, due }, who));
  return { ...a, P, G, T, TG, row, link, assignees, card, group, make };
}

await test('a chat task card also makes a Tasks item: source chat, the assignee, the due date, the link to the card', async () => {
  const a = await app(), c = await a.group();
  const r = await a.make(c, 'ua', 'ub', '2027-01-05'); eq(r.status, 200);
  const msg = r.body.msg.id, tk = r.body.msg.meta.tk;
  ok(typeof tk === 'string' && tk.length === 20, 'the card says which Tasks item it is');
  eq(a.link(msg), tk, 'the link: the Tasks item is source chat:<card message id>');
  const t = a.row(tk); eq(t.source, 'chat:' + msg, 'the source holds the card message id'); eq(t.status, 'todo'); eq(t.due, '2027-01-05'); eq(t.title, 'Send the bill'); eq(t.by_uid, 'ua');
  eq(a.assignees(tk), ['ub']);
  const got = (await a.TG('get?id=' + tk, 'ub')).body.task;
  eq(got.source, 'chat', 'the API says chat, not the id'); eq(got.assignees.map(x => x.uid), ['ub']); eq(got.due, '2027-01-05');
});

await test('a card that cannot make its Tasks item is refused: nothing of it is saved (no half state)', async () => {
  const a = await app(), c = await a.group();
  a.DB.raw.exec("CREATE TRIGGER fail_task BEFORE INSERT ON tasks BEGIN SELECT RAISE(ABORT, 'forced'); END");
  const before = a.DB.raw.prepare("SELECT COUNT(*) AS n FROM chat_msgs WHERE kind = 'task'").get().n;
  const r = await a.make(c, 'ua', 'ub', '');
  ok(r.status >= 400, 'refused: ' + r.status);
  eq(a.DB.raw.prepare("SELECT COUNT(*) AS n FROM chat_msgs WHERE kind = 'task'").get().n, before, 'no card saved');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_tasks').get().n, 0, 'no chat task saved');
  eq(a.DB.raw.prepare("SELECT COUNT(*) AS n FROM tasks WHERE source LIKE 'chat:%'").get().n, 0, 'no link saved');
});

await test('done in the chat marks the Tasks item done, and done in Tasks marks the card done; both reopen', async () => {
  const a = await app(), c = await a.group();
  const msg = (await a.make(c, 'ua', 'ub', '2027-01-05')).body.msg.id, tk = a.link(msg);
  eq((await a.P('taskset', { id: msg, do: 'done' }, 'ub')).status, 200);
  eq(a.row(tk).status, 'done'); ok(a.row(tk).done_at > 0, 'done time set');
  eq((await a.card(msg, 'ua', c)).meta.st, 'done');
  eq((await a.P('taskset', { id: msg, do: 'open' }, 'ub')).status, 200);
  eq(a.row(tk).status, 'todo'); eq(a.row(tk).done_at, null);
  eq((await a.T('status', { id: tk, status: 'done' }, 'ua')).status, 200);
  const m = await a.card(msg, 'ua', c); eq(m.meta.st, 'done', 'the card follows Tasks'); eq(m.meta.db, 'ua', 'done by the one who did it in Tasks');
  eq((await a.T('status', { id: tk, status: 'waiting' }, 'ua')).status, 200);
  eq((await a.card(msg, 'ua', c)).meta.st, 'open', 'reopened from Tasks, the card is open');
});

await test('a change of title, due date or person in the chat is in Tasks; the other way round too', async () => {
  const a = await app(), c = await a.group();
  const msg = (await a.make(c, 'ua', 'ub', '2027-01-05')).body.msg.id, tk = a.link(msg);
  eq((await a.P('taskset', { id: msg, do: 'edit', title: 'Send the bill today', due: '2027-01-09', to: 'uc' }, 'ua')).status, 200);
  eq(a.row(tk).title, 'Send the bill today'); eq(a.row(tk).due, '2027-01-09'); eq(a.assignees(tk), ['uc'], 'the person is the one in the chat');
  eq((await a.T('update', { id: tk, title: 'Send the bill', due: '2027-01-12' }, 'ua')).status, 200);
  const m = await a.card(msg, 'ua', c); eq(m.meta.title, 'Send the bill', 'the card has the new title'); eq(m.meta.due, '2027-01-12');
  eq((await a.T('update', { id: tk, assignees: ['ub'] }, 'ua')).status, 200);
  eq((await a.card(msg, 'ua', c)).meta.to, 'ub', 'a chat member given in Tasks is the person of the card');
});

await test('cancel in the chat takes the Tasks item away; the card says cancelled', async () => {
  const a = await app(), c = await a.group();
  const msg = (await a.make(c, 'ua', 'ub', '')).body.msg.id, tk = a.link(msg);
  ok(tk, 'linked'); await a.T('comment', { id: tk, text: 'a note' }, 'ub');
  eq((await a.P('taskset', { id: msg, do: 'cancel' }, 'ua')).status, 200);
  eq(a.row(tk), null, 'the Tasks item is gone'); eq(a.link(msg), null, 'the link is gone');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM task_comments WHERE task_id = ?').get(tk).n, 0, 'its comments too');
  eq((await a.card(msg, 'ua', c)).meta.st, 'x');
});

await test('deleting the card message takes its Tasks item away too', async () => {
  const a = await app(), c = await a.group();
  const msg = (await a.make(c, 'ua', 'ub', '')).body.msg.id, tk = a.link(msg);
  ok(tk, 'linked'); eq((await a.P('del', { id: msg }, 'ua')).status, 200);
  eq(a.row(tk), null, 'the Tasks item is gone'); eq(a.link(msg), null);
});

await test('a person who left the chat cannot change the Tasks item: refused, and nothing changes on either side', async () => {
  const a = await app(), c = await a.group();
  const msg = (await a.make(c, 'ua', 'ub', '')).body.msg.id, tk = a.link(msg);
  eq((await a.P('leave', { c }, 'ub')).status, 200);
  const r = await a.T('status', { id: tk, status: 'done' }, 'ub');
  eq(r.status, 404, 'refused: the task is no longer visible to a person who left the chat (EON-F18-001), so it answers as not found'); eq(a.row(tk).status, 'todo', 'Tasks unchanged'); eq((await a.card(msg, 'ua', c)).meta.st, 'open', 'card unchanged');
});

await test('an earlier card (made before the link) keeps working and gets no Tasks item', async () => {
  const a = await app(), c = await a.group();
  a.DB.raw.prepare("INSERT INTO chat_msgs (chat, uid, at, body, img, ver, kind, meta) VALUES (?, 'ua', ?, 'Old task', 0, 1, 'task', ?)").run(c, Date.now() - 5000, JSON.stringify({ title: 'Old task', to: 'ub', due: '', st: 'open', db: null, da: null }));
  const msg = a.DB.raw.prepare("SELECT id FROM chat_msgs WHERE body = 'Old task'").get().id;
  a.DB.raw.prepare("INSERT INTO chat_tasks (msg, chat, by, to_uid, title, due, st, at, ver) VALUES (?, ?, 'ua', 'ub', 'Old task', '', 'open', ?, 1)").run(msg, c, Date.now() - 5000);
  eq((await a.P('taskset', { id: msg, do: 'done' }, 'ub')).status, 200);
  eq((await a.card(msg, 'ua', c)).meta.st, 'done'); ok(!(await a.card(msg, 'ua', c)).meta.tk, 'no Tasks item shown');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 0);
});

await test('a repeat of a linked Tasks item is not linked to the card (no second item for the card)', async () => {
  const a = await app(), c = await a.group();
  const msg = (await a.make(c, 'ua', 'ub', '2027-01-05')).body.msg.id, tk = a.link(msg);
  eq((await a.T('update', { id: tk, title: 'Send the bill', due: '2027-01-05', repeat: 'daily' }, 'ua')).status, 200);
  eq((await a.T('status', { id: tk, status: 'done' }, 'ub')).status, 200);
  const reps = a.DB.raw.prepare("SELECT id, source FROM tasks WHERE id != ?").all(tk);
  eq(reps.length, 1, 'one repeat made'); eq(reps[0].source, 'chat', 'the repeat keeps only the chat origin');
  eq(a.link(msg), tk, 'the card still points to its own item');
  eq((await a.T('status', { id: tk, status: 'waiting' }, 'ua')).status, 200);
  eq(a.row(tk).status, 'waiting', 'the original moves on its own'); eq((await a.card(msg, 'ua', c)).meta.st, 'open', 'the card follows the original');
});

await test('Tasks create still makes a manual item, even when the request says chat', async () => {
  const a = await app();
  const r = await a.T('create', { title: 'Plain', source: 'chat', assignees: ['ub'] }, 'ua');
  eq(r.status, 200); eq(r.body.task.source, 'manual');
});

await test('announcement chat for everyone: more than 100 people are refused, in English', async () => {
  const a = await app();
  for (let i = 1; i <= 121; i++) a.seed('ops', 'v' + i, { name: 'Staff ' + i, role: 'staff' });
  const r = await a.P('dann', { name: 'All staff', everyone: true }, 'ux');
  eq(r.status, 400); ok(/100 members at most/.test(r.body.error.message || JSON.stringify(r.body)), 'the limit is said: ' + JSON.stringify(r.body));
  eq(a.DB.raw.prepare("SELECT COUNT(*) AS n FROM chat_rooms WHERE name = 'All staff'").get().n, 0, 'no chat made');
});

await test('announcement chat for everyone: a person made later is not added past 100', async () => {
  const a = await app();
  for (let i = 1; i <= 95; i++) a.seed('ops', 'v' + i, { name: 'Staff ' + i, role: 'staff' }); // with ua, ub, uc, uo and ux: exactly 100 people with the chat right
  const c = (await a.P('dann', { name: 'Notices 2', everyone: true }, 'ux')).body.c;
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_members WHERE chat = ? AND gone = 0').get(c).n, 100, 'exactly 100 in it');
  a.seed('ops', 'vlate', { name: 'Late Staff', role: 'staff' });
  await a.call('GET', 'chat/poll?since=0', null, 'vlate');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_members WHERE chat = ? AND gone = 0').get(c).n, 100, 'still 100: the late person is not added');
});

await test('announcement chat (not for everyone): adding a member past 100 is refused, as in a group', async () => {
  const a = await app();
  for (let i = 1; i <= 95; i++) a.seed('ops', 'w' + i, { name: 'Staff ' + i, role: 'staff' });
  const ids = Array.from({ length: 95 }, (_, i) => 'w' + (i + 1)).concat(['ua', 'ub', 'uc', 'uo']); // 99 besides the admin who makes it
  const c = (await a.P('dann', { name: 'Team notes', members: ids }, 'ux')).body.c;
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_members WHERE chat = ? AND gone = 0').get(c).n, 100);
  a.seed('ops', 'wx', { name: 'Extra', role: 'staff' });
  const r = await a.P('edit', { c, add: ['wx'] }, 'ux');
  eq(r.status, 400); ok(/100 members at most/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
});

done();
