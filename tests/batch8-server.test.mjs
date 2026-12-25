// Chat and Tasks bug batch 8 (server side): CT101, CT104, CT107, CT114, CT115, CT117, CT118, CT119, CT142 and the HEAD / Allow fixes. Made-up data only.
// Run: node --no-warnings tests/batch8-server.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const withTasks = a => { a.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8')); return a; };

async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const sent = r => { if (r.status !== 200) throw new Error('send failed: ' + JSON.stringify(r.body)); return r.body.msg; };
  const group = async (me, members, name = 'Packing Team') => (await P('group', { name, members }, me)).body.c;
  const reset = () => a.DB.raw.exec('DELETE FROM chat_rate; DELETE FROM chat_c_rate; UPDATE chat_msgs SET at = at - 200000'); // the per-minute limits are not what is tested here
  const msgs = async (c, who) => (await G('msgs?c=' + c, who)).body.msgs;
  return { ...a, P, G, group, sent, reset, msgs };
}

// CT104: a deleted message has no reply quote, not even the stored one.
await test('CT104: a deleted reply shows no reply quote (server)', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub']);
  const first = a.sent(await a.P('send', { c, text: 'first note' }, 'ua'));
  const reply = a.sent(await a.P('send', { c, text: 'reply note', re: first.id }, 'ub'));
  eq((await a.msgs(c, 'ua')).find(m => m.id === reply.id).re.id, first.id, 'before the delete the quote is there');
  eq((await a.P('del', { id: reply.id }, 'ub')).status, 200);
  const gone = (await a.msgs(c, 'ua')).find(m => m.id === reply.id);
  eq([gone.del, gone.t, gone.re], [1, '', null], 'deleted: no text and no reply quote');
});

// CT107: a done task cannot be opened again past the 200 open tasks of a chat.
await test('CT107: reopening a done task obeys the 200 open-task cap (server)', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub']);
  const ids = [];
  for (let i = 0; i < 200; i++) { a.reset(); ids.push(a.sent(await a.P('task', { c, title: 'Made-up task ' + i, to: 'ub' }, 'ua')).id); }
  a.reset();
  eq((await a.P('task', { c, title: 'One too many', to: 'ub' }, 'ua')).status, 400, 'creation is refused at 200');
  eq((await a.P('taskset', { id: ids[0], do: 'done' }, 'ub')).status, 200, 'finish one');
  a.reset();
  eq((await a.P('task', { c, title: 'Replacement', to: 'ub' }, 'ua')).status, 200, 'a slot is free again');
  a.reset();
  eq((await a.P('taskset', { id: ids[0], do: 'open' }, 'ub')).status, 400, 'reopening is refused at 200');
  const n = a.DB.raw.prepare("SELECT COUNT(*) AS n FROM chat_tasks WHERE chat = ? AND st = 'open'").get(c).n;
  eq(n, 200, 'still 200 open');
});

// CT114: a person who leaves takes their mute, seen and typing rows with them.
await test('CT114: leaving a group removes the leaver\'s mute, seen and typing rows (server)', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub', 'uc']);
  a.DB.raw.prepare('INSERT INTO chat_e_mute (chat, uid, until, at, n) VALUES (?, ?, 0, 1, 1)').run(c, 'ub');
  a.DB.raw.prepare('INSERT INTO chat_e_typing (chat, uid, at) VALUES (?, ?, 5)').run(c, 'ub');
  a.DB.raw.prepare('INSERT INTO chat_e_seen (chat, uid, seen, prev, at) VALUES (?, ?, 1, 0, 1)').run(c, 'ub');
  eq((await a.P('leave', { c }, 'ub')).status, 200);
  const left = t => a.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE chat = ? AND uid = ?`).get(c, 'ub').n;
  eq([left('chat_e_mute'), left('chat_e_typing'), left('chat_e_seen')], [0, 0, 0], 'no rows left for ub');
});

// CT115: at most 30 typing notes a minute per person: after that nothing is written.
await test('CT115: typing notes are rate limited, on and off alike (server)', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub']);
  a.reset();
  for (let i = 0; i < 29; i++) await a.P('etyping', { c, on: i % 2 === 0 }, 'ua');
  await a.P('etyping', { c, on: false }, 'ua'); // the 30th: stopped
  eq((await a.P('etyping', { c, on: true }, 'ua')).status, 200, 'the 31st is answered, not an error');
  const at = a.DB.raw.prepare('SELECT at FROM chat_e_typing WHERE chat = ? AND uid = ?').get(c, 'ua');
  eq(at ? at.at : 0, 0, 'the 31st note was not written');
});

// CT117 (plus CT119 regression): pins of a deleted message go; a removed member's vote is not kept.
await test('CT117: deleting a pinned message removes its pin (server)', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub']);
  const m = a.sent(await a.P('send', { c, text: 'pin me' }, 'ua'));
  eq((await a.P('pin', { id: m.id, on: true }, 'ua')).status, 200);
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_pins WHERE chat = ? AND msg = ?').get(c, m.id).n, 1, 'pinned');
  eq((await a.P('del', { id: m.id }, 'ua')).status, 200);
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_pins WHERE chat = ? AND msg = ?').get(c, m.id).n, 0, 'pin gone');
});

await test('CT119: a vote from someone no longer in the chat is not recorded (server)', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub', 'uc']);
  const poll = a.sent(await a.P('pollnew', { c, q: 'Made-up question?', opts: ['Yes', 'No'] }, 'ua'));
  eq((await a.P('vote', { id: poll.id, opts: [0] }, 'ub')).status, 200, 'a member votes');
  eq((await a.P('edit', { c, remove: ['uc'] }, 'ua')).status, 200);
  const r = await a.P('vote', { id: poll.id, opts: [1] }, 'uc');
  ok(r.status !== 200, 'the removed member is refused');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_votes WHERE msg = ? AND uid = ?').get(poll.id, 'uc').n, 0, 'no vote row for uc');
  eq((await a.P('vote', { id: poll.id, opts: [] }, 'ub')).status, 200, 'a member can still take a vote back');
});

// CT118: the next owner of a group is never a deactivated person.
await test('CT118: group ownership passes to an active person, not a deactivated one (server)', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub', 'uc']);
  a.DB.raw.prepare("UPDATE docs SET data = json_set(data, '$.active', 0) WHERE col = 'ops' AND id = 'ub'").run();
  eq((await a.P('leave', { c }, 'ua')).status, 200);
  eq(a.DB.raw.prepare('SELECT by FROM chat_rooms WHERE id = ?').get(c).by, 'uc', 'uc takes the group');
});

// CT101: description checks: line endings are normalised, the length is counted after trim, control characters have their own message.
await test('CT101: task description: control characters are named, CRLF is normalised (server)', async () => {
  const a = withTasks(await makeApp());
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  const bad = await a.call('POST', 'tasks/create', { title: 'Made-up task', description: 'ab\u0001c' }, 'ua');
  eq(bad.status, 400, 'refused');
  ok(JSON.stringify(bad.body).includes('control character'), 'the message names the control character');
  const good = await a.call('POST', 'tasks/create', { title: 'Made-up task', description: '  one\r\ntwo  ' }, 'ua');
  eq(good.status, 200, 'accepted');
  eq((await a.call('GET', 'tasks/get?id=' + good.body.task.id, null, 'ua')).body.task.description, 'one\ntwo', 'stored with \\n');
  const long = await a.call('POST', 'tasks/create', { title: 'Made-up task', description: 'x'.repeat(5001) }, 'ua');
  eq(long.status, 400, 'too long is still refused');
  ok(JSON.stringify(long.body).includes('too long'), 'and says so');
});

// CT102: a HEAD on the task reads answers at once; the Allow header names the right method.
await test('CT102: HEAD on task reads answers without a body; Allow names GET for chat reads (server)', async () => {
  const a = await chatApp();
  const raw = (method, path, who) => a.mod.onRequest({ request: new Request('http://localhost/api/' + path, { method, headers: { 'x-dev-user': who, origin: 'http://localhost', 'content-type': 'application/json' }, body: method === 'PUT' ? '{}' : undefined }), env: a.env, waitUntil() {} });
  const head = await raw('HEAD', 'tasks/list?view=all', 'ua');
  eq(head.status, 200, 'HEAD list is 200');
  eq(await head.text(), '', 'and has no body');
  const put = await raw('PUT', 'chat/poll', 'ua');
  eq(put.status, 405, 'PUT on a read is refused');
  eq(put.headers.get('allow'), 'GET, HEAD', 'the Allow header names GET for a read route');
  const post = await raw('PUT', 'chat/send', 'ua');
  eq(post.headers.get('allow'), 'POST', 'a write route still says POST');
});

// CT142: a new task activity row says 'In progress' (the app's label).
await test('CT142: the activity row for "doing" says In progress (server)', async () => {
  const a = withTasks(await makeApp());
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  const t = (await a.call('POST', 'tasks/create', { title: 'Made-up task' }, 'ua')).body.task;
  await a.call('POST', 'tasks/status', { id: t.id, status: 'doing' }, 'ua');
  const acts = (await a.call('GET', 'tasks/get?id=' + t.id, null, 'ua')).body.activity.map(x => x.what);
  ok(acts.includes('moved to In progress'), 'activity: ' + JSON.stringify(acts));
});

done();
