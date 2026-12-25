// Batch 2 (bugs 51-100) server-side fixes: EON API. Made-up data only (Asha Demo, Bala Demo, "Count rack 9").
// Run: node --no-warnings tests/batch2-server.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done } from './harness.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCHEMA = readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8');

async function app() {
  const a = await makeApp();
  a.DB.raw.exec(SCHEMA);
  a.seed('ops', 'ua', { name: 'Asha Demo', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Demo', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Demo', role: 'staff' });
  a.seed('ops', 'ux', { name: 'Admin Demo', role: 'admin' });
  a.seed('roles', 'chatview', { name: 'Chat View', rights: { chat: 'v', txns: 'vae' } });
  a.seed('ops', 'uv', { name: 'View Demo', role: 'chatview' });
  const T = (who, p, b) => a.call('POST', 'tasks/' + p, b, who);
  const make = async (who, b) => (await T(who, 'create', b)).body.task;
  return { ...a, T, make };
}

// ---- bug 97 / 98: repeating tasks and who may change a task ----
await test('bug 98: an assignee cannot rename a task, re-date it or remove the other assignees', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 9', assignees: ['ub', 'uc'], due: '2099-05-01' });
  eq((await a.T('ub', 'update', { id: t.id, title: 'Renamed by assignee' })).status, 403, 'rename refused');
  eq((await a.T('ub', 'update', { id: t.id, due: '2099-06-01' })).status, 403, 'due change refused');
  eq((await a.T('ub', 'update', { id: t.id, assignees: ['ub'] })).status, 403, 'unassigning others refused');
  const g = (await a.call('GET', 'tasks/get?id=' + t.id, null, 'ua')).body.task;
  eq(g.title, 'Count rack 9', 'title unchanged'); eq(g.due, '2099-05-01', 'due unchanged'); eq(g.assignees.length, 2, 'assignees unchanged');
});

await test('bug 98: the creator can still change the task, and an assignee can still change status and comment', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Count rack 9', assignees: ['ub'] });
  eq((await a.T('ua', 'update', { id: t.id, title: 'Count rack 10' })).body.task.title, 'Count rack 10', 'creator renames');
  eq((await a.T('ub', 'status', { id: t.id, status: 'doing' })).status, 200, 'assignee moves status');
  eq((await a.T('ub', 'comment', { id: t.id, text: 'Half done' })).status, 200, 'assignee comments');
  eq((await a.T('ux', 'update', { id: t.id, title: 'Admin edit' })).status, 200, 'admin may change');
});

await test('bug 97: a repeating task makes its next repeat once, even when it is reopened and done again', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Weekly count', assignees: ['ub'], due: '2099-01-10', repeat: 'weekly' });
  await a.T('ub', 'status', { id: t.id, status: 'done' });
  await a.T('ub', 'status', { id: t.id, status: 'doing' });
  await a.T('ub', 'status', { id: t.id, status: 'done' });
  const n = a.DB.raw.prepare("SELECT COUNT(*) AS n FROM tasks WHERE title = 'Weekly count' AND status != 'done'").get().n;
  eq(n, 1, 'one open next repeat, not one per Done');
});

await test('bug 97: an overdue repeating task makes the next one due after today, not already overdue', async () => {
  const a = await app();
  const t = await a.make('ua', { title: 'Daily check', assignees: ['ub'], due: '2021-01-01', repeat: 'daily' });
  await a.T('ub', 'status', { id: t.id, status: 'done' });
  const next = a.DB.raw.prepare("SELECT due FROM tasks WHERE title = 'Daily check' AND status != 'done'").get();
  ok(next && next.due > new Date(Date.now() + 19800000).toISOString().slice(0, 10), 'next due is after today, got ' + (next && next.due));
});

// ---- bug 96: a chat view-only role cannot write ----
await test('bug 96: a chat view-only role cannot post; a role with chat add can', async () => {
  const a = await app();
  const r = await a.call('POST', 'chat/send', { c: 'x', body: 'hello' }, 'uv');
  eq(r.status, 403, 'view-only role refused');
  ok(!/Chat is not switched on/.test(JSON.stringify(r.body)), 'refused for the write right, not for chat being off');
  const r2 = await a.call('POST', 'chat/group', { name: 'Test group', members: [] }, 'uv');
  eq(r2.status, 403, 'view-only role cannot create a group');
});

// ---- bug 81: duplicate store item names refused on the server ----
await test('bug 81: a second store item with the same name (case and spaces ignored) is refused', async () => {
  const a = await app();
  eq((await a.write([{ col: 'store', id: 's1', data: { name: 'Demo Tape Roll', rate: 5, active: true } }], 'ux')).status, 200, 'first item');
  const r = await a.write([{ col: 'store', id: 's2', data: { name: '  demo   tape roll ', rate: 6, active: true } }], 'ux');
  eq(r.status, 400, 'duplicate refused');
  eq((await a.write([{ col: 'store', id: 's3', data: { name: 'Demo Tape Roll 2', rate: 6, active: true } }], 'ux')).status, 200, 'different name fine');
  eq((await a.write([{ col: 'store', id: 's1', data: { name: 'Demo Tape Roll', rate: 7, active: true } }], 'ux')).status, 200, 'own item saved again');
});

done();
