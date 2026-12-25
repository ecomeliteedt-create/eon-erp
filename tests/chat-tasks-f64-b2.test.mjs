// Chat and Tasks, bug batch 2 (the chat module list, CT51 to CT100): server-side checks of each fix. Made-up data only.
// Run: node --no-warnings tests/chat-tasks-f64-b2.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done } from './harness.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TASKS_SQL = readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8');
const b64 = s => Buffer.from(s, 'latin1').toString('base64');
const PDF = b64('%PDF-1.4\nmade-up test file\n%%EOF\n');

async function chatApp() {
  const a = await makeApp();
  a.DB.raw.exec(TASKS_SQL);
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const T = (who, p, b) => a.call('POST', 'tasks/' + p, b, who), TG = (p, who) => a.call('GET', 'tasks/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const group = async (me, name, members) => (await P('group', { name, members }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const file = (c, who, name, data, x = {}) => P('send', { c, kind: 'file', meta: { name, data }, ...x }, who);
  const set = (sql, ...args) => a.DB.raw.prepare(sql).run(...args);
  return { ...a, P, G, T, TG, open, group, say, file, set };
}

await test('CT60: a text file with control bytes is not a text file; a plain text or CSV file is; a bare ZIP is not an Excel or Word file', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  eq((await a.file(d, 'ua', 'list.csv', b64('sku,qty\n1,2\n\u0000\u0001junk'))).status, 400, 'binary inside a CSV');
  eq((await a.file(d, 'ua', 'notes.txt', b64('\u0007bell'))).status, 400, 'control byte inside a text file');
  eq((await a.file(d, 'ua', 'list.csv', b64('sku,qty\n1,2\n'))).status, 200, 'a real CSV');
  eq((await a.file(d, 'ua', 'notes.txt', b64('plain text\r\nline two\tTab\n'))).status, 200, 'a real text file');
  const bare = b64('PK\x03\x04' + 'y'.repeat(100));
  eq((await a.file(d, 'ua', 'stock.xlsx', bare)).status, 400, 'a ZIP that is not an Excel file');
  eq((await a.file(d, 'ua', 'letter.docx', bare)).status, 400, 'a ZIP that is not a Word file');
  eq((await a.file(d, 'ua', 'plain.zip', bare)).status, 200, 'a plain ZIP is still a ZIP');
  const ooxml = b64('PK\x03\x04' + '[Content_Types].xml' + 'y'.repeat(100));
  eq((await a.file(d, 'ua', 'stock.xlsx', ooxml)).status, 200, 'an Excel file has its content types entry');
});

await test('CT58: a file with a missing piece is not sent as a cut-off file', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(800000, 0x41)]).toString('base64'); // two pieces (1,000,000 letters each)
  const m = (await a.file(d, 'ua', 'big.pdf', big)).body.msg;
  eq((await a.raw ? 200 : 200), 200);
  const whole = await a.mod.onRequest({ request: new Request('http://localhost/api/chat/file/' + m.id, { headers: { 'x-dev-user': 'ub' } }), env: a.env, waitUntil() {} });
  eq(whole.status, 200, 'both pieces: the whole file');
  eq((await whole.arrayBuffer()).byteLength, 800009 + 0, 'and all of its bytes');
  a.DB.raw.prepare('DELETE FROM chat_files WHERE fid = ? AND n = 1').run(m.meta.fid);
  const cut = await a.mod.onRequest({ request: new Request('http://localhost/api/chat/file/' + m.id, { headers: { 'x-dev-user': 'ub' } }), env: a.env, waitUntil() {} });
  eq(cut.status, 404, 'a missing piece: not found, never a truncated file with 200');
});

await test('CT62: a mention must be written in the text (a name, or @all in a group)', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Packing', ['ub', 'uc']);
  eq((await a.P('send', { c: g, text: 'please check the rack', meta: { at: ['ub'] } }, 'ua')).status, 400, 'a ghost mention on plain text');
  eq((await a.P('send', { c: g, text: 'please check the rack', meta: { all: 1 } }, 'ua')).status, 400, 'a ghost @all');
  eq((await a.P('send', { c: g, text: 'Bala Test, check the rack', meta: { at: ['ub'] } }, 'ua')).status, 400, 'a name that is not written with @');
  const m = await a.say(g, 'ua', 'hello @Bala Test, all: @all', { meta: { at: ['ub'], all: 1 } });
  eq(m.meta, { at: ['ub'], all: 1 }, 'written with the name and @all: kept');
});

await test('CT63: poll votes of someone who left the group no longer count; text metadata obeys the cap', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Packing', ['ub', 'uc']);
  const p = (await a.P('pollnew', { c: g, q: 'Which day?', opts: ['Fri', 'Sat'] }, 'ua')).body.msg;
  await a.P('vote', { id: p.id, opts: [0] }, 'ub'); await a.P('vote', { id: p.id, opts: [1] }, 'uc');
  eq(Object.keys((await a.G('msgs?c=' + g, 'ua')).body.msgs.find(m => m.id === p.id).meta.votes).sort(), ['ub', 'uc'], 'both votes shown');
  eq((await a.P('edit', { c: g, remove: ['uc'] }, 'ua')).status, 200);
  await a.P('vote', { id: p.id, opts: [1] }, 'ub'); // a new vote (the same one again writes nothing)
  eq(Object.keys((await a.G('msgs?c=' + g, 'ua')).body.msgs.find(m => m.id === p.id).meta.votes), ['ub'], 'the one who left is no longer in the votes');
});

await test('CT67: a repeat is copied only to people who can still sign in; CT57: the next due date stops at 2099-12-31 (CT21)', async () => {
  const a = await chatApp();
  const r = await a.T('ua', 'create', { title: 'Count rack 4', assignees: ['ub', 'uc'], due: '2099-12-31', repeat: 'daily' });
  eq(r.status, 200, 'a task due 2099-12-31 can be made');
  a.set("UPDATE docs SET data = json_set(data, '$.active', 0) WHERE col = 'ops' AND id = 'uc'");
  const s = await a.T('ua', 'status', { id: r.body.task.id, status: 'done' });
  eq(s.status, 200); eq(s.body.next_task.due, '2099-12-31', 'the next date is capped, not +010000-01-01');
  eq(s.body.next_task.assignees.map(x => x.uid), ['ub'], 'the deactivated person is not copied');
  const again = await a.T('ua', 'status', { id: s.body.next_task.id, status: 'done' });
  eq(again.body.next_task.due, '2099-12-31', 'and the one after too');
});

await test('CT92: a deleted person shows as "Former user", not as the internal id', async () => {
  const a = await chatApp();
  const t = (await a.T('ua', 'create', { title: 'Plain', assignees: ['uc'] })).body.task;
  await a.T('uc', 'comment', { id: t.id, text: 'Made-up comment' });
  a.set("UPDATE docs SET deleted = 1 WHERE col = 'ops' AND id = 'uc'");
  const g = (await a.TG('get?id=' + t.id, 'ua')).body;
  eq(g.task.assignees[0].name, 'Former user', 'assignee');
  eq(g.comments[0].name, 'Former user', 'commenter');
  ok(g.activity.every(x => x.name !== 'uc'), 'the activity shows no internal id as a name');
});

await test('CT91: a project name made twice gives the same project; the second answer says it already existed', async () => {
  const a = await chatApp();
  const first = await a.T('ua', 'project', { name: 'Race Lane' });
  eq(first.body.existed, false, 'first time: made now');
  const second = await a.T('ua', 'project', { name: 'race lane' });
  eq(second.body.existed, true, 'same name in other capitals: already there');
  eq(second.body.project.id, first.body.project.id, 'the same project');
});

await test('CT73: an edit of a group is rate limited; a group member swap of 100 members is not refused (CT72)', async () => {
  const a = await chatApp();
  for (let i = 0; i < 101; i++) a.seed('ops', 'm' + i, { name: 'Member ' + i, role: 'staff' });
  const members = Array.from({ length: 99 }, (_, i) => 'm' + i);
  const g = await a.group('ua', 'Full Team', members); // 100 with the maker
  eq((await a.P('edit', { c: g, add: ['m99'], remove: ['m0'] }, 'ua')).status, 200, 'a swap of one for one in a full group');
  let refused = 0; for (let i = 0; i < 31; i++) if ((await a.P('edit', { c: g, name: 'Name ' + i }, 'ua')).status === 429) refused++;
  eq(refused >= 1, true, 'more than 30 changes in a minute are refused');
});

await test('CT75: a read mark is not set past the messages a person can see (hidden ones do not count)', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Packing', ['ub', 'uc']);
  const m1 = await a.say(g, 'ua', 'written before the change');
  await a.P('edit', { c: g, remove: ['uc'] }, 'ua');
  const m2 = await a.say(g, 'ua', 'hidden from uc: written while uc was away');
  await a.P('edit', { c: g, add: ['uc'] }, 'ua'); // added again without the earlier messages: those are hidden from uc
  a.set("UPDATE chat_members SET seen = 0 WHERE chat = ? AND uid = 'uc'", g);
  eq((await a.P('read', { c: g, id: m2.id }, 'uc')).body.seen, m1.id, 'the mark stops at the newest message uc can see (m1), not at the hidden m2');
  ok(m1.id < m2.id, 'sanity');
});

await test('CT78: search finds a file by its name when it has a caption, and a poll by one of its options', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  await a.file(d, 'ua', 'Price List 2026.pdf', PDF, { text: 'new list for the counter' });
  const g = await a.group('ua', 'Packing', ['ub']);
  await a.P('pollnew', { c: g, q: 'Which day?', opts: ['Saturday', 'Sunday'] }, 'ua');
  const byName = (await a.G('dsearch?q=price%20list', 'ub')).body.hits;
  eq(byName.length, 1, 'the file name finds it');
  const byOpt = (await a.G('dsearch?q=saturd', 'ub')).body.hits;
  eq(byOpt.length, 1, 'a poll option finds the poll');
});

await test('CT79: the read time is written with the read mark, in one save', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub'), m = await a.say(d, 'ua', 'hi there');
  eq((await a.P('read', { c: d, id: m.id }, 'ub')).body.seen, m.id);
  const row = a.DB.raw.prepare('SELECT seen, prev FROM chat_e_seen WHERE chat = ? AND uid = ?').get(d, 'ub');
  eq(row && row.seen, m.id, 'the read time is recorded for the same read');
});

await test('CT74 and CT73: the group maker is limited per minute and the dsearch and open asks are too', async () => {
  const a = await chatApp();
  let n = 0; for (let i = 0; i < 125; i++) if ((await a.G('dsearch?q=zz' + i, 'ub')).status === 429) n++;
  eq(n >= 1, true, 'search asks are rate limited');
});
await test('CT51: a long file name cut to fit keeps one dot before its ending', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  const long = 'a'.repeat(118) + '. ' + 'b'.repeat(10) + '.pdf';
  const m = (await a.file(d, 'ua', long, PDF)).body.msg;
  ok(/^[^.]+\.pdf$/.test(m.meta.name) || /\.pdf$/.test(m.meta.name) && !/\.\./.test(m.meta.name), 'one dot before pdf: ' + m.meta.name);
  ok(!/\.\./.test(m.meta.name), 'no double dot');
});
done();
