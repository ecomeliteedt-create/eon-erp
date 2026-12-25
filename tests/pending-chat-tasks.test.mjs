// Chat and Tasks, the pending list of 25 Dec 2026 (server side): one test per fix. Made-up users and messages only.
// Run: node --no-warnings tests/pending-chat-tasks.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TASKS_SQL = readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8');
const b64 = s => Buffer.from(s, 'latin1').toString('base64');
const PDF = b64('%PDF-1.4\nmade-up test file\n%%EOF\n');

async function app() {
  const a = await makeApp();
  a.DB.raw.exec(TASKS_SQL);
  a.seed('settings', 'main', { facs: ['Main'], aging: { pre: 'TP', oldPre: ['OL'] } });
  a.DB.raw.prepare("INSERT INTO counters (k, v) VALUES ('piece', 300)").run();
  a.seed('roles', 'reader', { name: 'Reader desk', rights: { chat: 'v', dashboard: 'v' } });
  a.seed('roles', 'nochat', { name: 'No chat desk', rights: { chat: '', dashboard: 'v', scan: 'va' } });
  a.seed('roles', 'plain', { name: 'Old desk', rights: { dashboard: 'v', scan: 'va' } }); // saved before chat came: no chat entry
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ur', { name: 'Ravi Reader', role: 'reader' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  a.seed('ops', 'uy', { name: 'Second Admin', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const T = (who, p, b) => a.call('POST', 'tasks/' + p, b, who), TG = (p, who) => a.call('GET', 'tasks/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const group = async (me, members, name = 'Packing Team') => (await P('group', { name, members }, me)).body.c;
  const ann = async (me, members, name = 'Notices') => (await P('dann', { name, members }, me)).body.c;
  const say = async (c, who, text, x = {}) => { const r = await P('send', { c, text, ...x }, who); if (r.status !== 200) throw new Error('send failed: ' + JSON.stringify(r.body)); return r.body.msg; };
  const set = (sql, ...args) => a.DB.raw.prepare(sql).run(...args), one = (sql, ...args) => a.DB.raw.prepare(sql).get(...args);
  const reset = () => a.DB.raw.exec('DELETE FROM chat_rate; DELETE FROM chat_c_rate; UPDATE chat_msgs SET at = at - 200000'); // the per-minute limits are not what is tested here
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body; return { ...b, ev: b.ev || [], chats: (b.ev || []).filter(e => e.k === 'chat').map(e => e.chat), one: k => (b.ev || []).find(e => e.k === k) || null }; };
  const msgs = async (c, who) => (await G('msgs?c=' + c, who)).body.msgs;
  return { ...a, P, G, T, TG, open, group, ann, say, set, one, reset, poll, msgs };
}

await test('CT7: the group admin or an app admin in the group can finish, reopen, change and cancel a task of someone else, and close a poll', async () => {
  const a = await app(), c = await a.group('ua', ['ub', 'uc', 'ux']); // ua looks after the group; ux is an app admin in it
  const t1 = (await a.P('task', { c, title: 'Count rack 4', to: 'uc' }, 'ub')).body.msg, p1 = (await a.P('pollnew', { c, q: 'Which day?', opts: ['Friday', 'Saturday'] }, 'ub')).body.msg;
  eq((await a.P('taskset', { id: t1.id, do: 'cancel' }, 'uc')).status, 403, 'the person the task is for cannot cancel it');
  eq((await a.P('pollclose', { id: p1.id }, 'uc')).status, 403, 'another member cannot close the poll');
  eq((await a.P('taskset', { id: t1.id, do: 'done' }, 'ux')).body.msg.meta.st, 'done', 'an app admin in the group marks it done');
  eq((await a.P('taskset', { id: t1.id, do: 'open' }, 'ua')).body.msg.meta.st, 'open', 'the group admin opens it again');
  eq((await a.P('taskset', { id: t1.id, do: 'edit', title: 'Count rack 5' }, 'ux')).body.msg.meta.title, 'Count rack 5', 'an admin changes it');
  eq((await a.P('taskset', { id: t1.id, do: 'cancel' }, 'ua')).body.msg.meta.st, 'x', 'the group admin cancels it');
  eq((await a.P('pollclose', { id: p1.id }, 'ux')).body.msg.meta.closed, 1, 'an admin closes the poll');
  // an admin who is not in the chat stays outside; in a chat of two there is no third person with a say
  const c2 = await a.group('ua', ['ub']), t2 = (await a.P('task', { c: c2, title: 'Private job', to: 'ua' }, 'ub')).body.msg;
  eq((await a.P('taskset', { id: t2.id, do: 'cancel' }, 'ux')).status, 404, 'an admin outside the chat learns nothing');
  const d = await a.open('ua', 'ux'), t3 = (await a.P('task', { c: d, title: 'Call the courier', to: 'ua' }, 'ua')).body.msg;
  eq((await a.P('taskset', { id: t3.id, do: 'cancel' }, 'ux')).status, 403, 'in a chat of two, only the giver cancels');
});

await test('CT12: a piece link needs a piece number that was given out and the label letters of the shop', async () => {
  const a = await app(), c = await a.open('ua', 'ub'), link = meta => a.P('send', { c, kind: 'dlink', meta }, 'ua');
  eq((await link({ t: 'pc', id: 42, n: 'TP000042' })).status, 200, 'a piece that exists');
  eq((await link({ t: 'pc', id: 300, n: 'OL000300' })).status, 200, 'labels with the older letters still link');
  eq((await link({ t: 'pc', id: 301, n: 'TP000301' })).status, 400, 'a number that was never given out');
  eq((await link({ t: 'pc', id: 999999, n: 'FAKE999999' })).status, 400, 'made-up letters and number');
  eq((await link({ t: 'pc', id: 42, n: 'FAKE000042' })).status, 400, 'made-up letters on a real number');
  eq(a.one("SELECT COUNT(*) AS n FROM chat_msgs WHERE kind = 'dlink'").n, 2, 'nothing was posted for the refused ones');
});

await test('CT21: a task due date is between 2020 and 2099; a date saved before the rule can stay', async () => {
  const a = await app();
  for (const due of ['1900-01-01', '2019-12-31', '2100-01-01', '9999-12-31']) eq((await a.T('ua', 'create', { title: 'Made-up task', due })).status, 400, due + ' is refused');
  const r = await a.T('ua', 'create', { title: 'Made-up task', due: '2099-12-31', repeat: 'daily' }); eq(r.status, 200, 'the last day of the range');
  eq((await a.T('ua', 'update', { id: r.body.task.id, due: '2101-05-05' })).status, 400, 'a change to a date out of range is refused');
  const s = await a.T('ua', 'status', { id: r.body.task.id, status: 'done' }); eq(s.body.next_task.due, '2099-12-31', 'the next repeat stops at the last day');
  const old = (await a.T('ua', 'create', { title: 'Old task', due: '2030-01-01' })).body.task; a.set("UPDATE tasks SET due = '1950-06-01' WHERE id = ?", old.id);
  eq((await a.T('ua', 'update', { id: old.id, title: 'Old task, renamed', due: '1950-06-01' })).status, 200, 'the old date itself is not refused when something else changes');
});

await test('CT28: mentions in muted chats are found in every muted chat (more than 10), and only real mentions count', async () => {
  const a = await app(), ids = [];
  for (let i = 0; i < 12; i++) { a.reset(); const c = await a.group('ua', ['ub'], 'Team ' + i); ids.push(c); eq((await a.P('emute', { c, for: 'on' }, 'ub')).status, 200); a.set('DELETE FROM chat_e_mute WHERE 0'); a.set('UPDATE chat_e_mute SET n = 0'); }
  for (const c of ids) { a.reset(); await a.say(c, 'ua', 'plain words'); await a.say(c, 'ua', '@Bala Test please look', { meta: { at: ['ub'] } }); }
  a.reset(); const pl = (await a.P('pollnew', { c: ids[0], q: 'Ok?', opts: ['Yes', 'No'] }, 'ua')).body.msg; ok(pl.id > 0);
  const m = (await a.poll('ub')).one('emute');
  eq(Object.keys(m.m).length, 12, 'all 12 chats are muted'); eq(Object.keys(m.at).length, 12, 'the mention is found in each of them, not only in 10');
  eq(m.n[ids[0]], 1, 'one message calls me by name there (the poll and the plain message do not count)');
});

await test('CT40: the "off" mark of a member follows the rule of who has chat', async () => {
  const a = await app();
  a.seed('ops', 'u1', { name: 'Old Role', role: 'plain' });      // a role with no chat entry has chat
  a.seed('ops', 'u2', { name: 'Gone Role', role: 'wasdeleted' }); // a role that was deleted counts as Staff
  a.seed('ops', 'u3', { name: 'Co Person', role: 'staff' });
  a.seed('ops', 'u4', { name: 'Desk Person', role: 'staff' });
  const c = await a.group('ua', ['u1', 'u2', 'u3', 'u4', 'ur', 'ux']);
  const off = async () => Object.fromEntries((await a.poll('ua')).chats.find(x => x.id === c).members.map(m => [m.id, m.off || 0]));
  eq(await off(), { ua: 0, u1: 0, u2: 0, u3: 0, u4: 0, ur: 0, ux: 0 }, 'everyone can read');
  a.set("UPDATE docs SET data = json_set(data, '$.cos', json('[\"eon\"]')) WHERE col = 'ops' AND id = 'u3'");   // a company list without chat
  a.set("UPDATE docs SET data = json_set(data, '$.role', 'nochat') WHERE col = 'ops' AND id = 'u4'");            // a role with chat unticked
  a.set("UPDATE docs SET data = json_set(data, '$.active', json('false')) WHERE col = 'ops' AND id = 'u1'");     // paused
  a.set("UPDATE docs SET deleted = 1 WHERE col = 'ops' AND id = 'u2'");                                          // removed
  eq(await off(), { ua: 0, u1: 1, u2: 1, u3: 1, u4: 1, ur: 0, ux: 0 }, 'paused, removed, no chat company, no chat right: off; the reader and the admin are not');
});

await test('CT45: a task comment can be deleted by the person who wrote it or by an admin, and the 500 limit frees up', async () => {
  const a = await app(), t = (await a.T('ua', 'create', { title: 'Made-up task', assignees: ['ub', 'uc'] })).body.task;
  const c1 = (await a.T('ub', 'comment', { id: t.id, text: 'typed in a hurry' })).body.comment;
  eq((await a.T('uc', 'comment-del', { id: t.id, comment_id: c1.id })).status, 403, 'another person on the task cannot');
  eq((await a.T('ua', 'comment-del', { id: t.id, comment_id: c1.id })).status, 403, 'nor the maker of the task');
  eq((await a.T('ub', 'comment-del', { id: t.id, comment_id: 'x' })).status, 400);
  eq((await a.T('ub', 'comment-del', { id: t.id, comment_id: c1.id })).status, 200, 'the writer deletes it');
  eq((await a.T('ub', 'comment-del', { id: t.id, comment_id: c1.id })).status, 400, 'gone: a second ask says so');
  const c2 = (await a.T('uc', 'comment', { id: t.id, text: 'second note' })).body.comment;
  eq((await a.T('ux', 'comment-del', { id: t.id, comment_id: c2.id })).status, 200, 'an admin deletes any comment');
  const g = (await a.TG('get?id=' + t.id, 'ua')).body; eq(g.comments.length, 0); eq(g.task.comment_count, 0);
  eq(g.activity.filter(x => x.what === 'comment deleted').length, 2, 'the activity says a comment was deleted');
  const other = (await a.T('ua', 'create', { title: 'Another task' })).body.task;
  eq((await a.T('ub', 'comment-del', { id: other.id, comment_id: c2.id })).status, 404, 'a task that is not mine is not found');
  for (let i = 0; i < 500; i++) a.set('INSERT INTO task_comments (task_id, uid, text, at) VALUES (?, ?, ?, ?)', t.id, 'ub', 'note ' + i, Date.now() - 3600000);
  eq((await a.T('ub', 'comment', { id: t.id, text: 'one too many' })).status, 400, 'full at 500');
  const first = a.one('SELECT id FROM task_comments WHERE task_id = ? ORDER BY id LIMIT 1', t.id).id;
  eq((await a.T('ub', 'comment-del', { id: t.id, comment_id: first })).status, 200); eq((await a.T('ub', 'comment', { id: t.id, text: 'room again' })).status, 200, 'after a delete there is room again');
});

await test('CT46: the next repeat belongs to its maker while that person can sign in, else to the person who finished it', async () => {
  const a = await app();
  const t = (await a.T('ua', 'create', { title: 'Daily check', assignees: ['ub'], due: today(), repeat: 'daily' })).body.task;
  const n1 = (await a.T('ub', 'status', { id: t.id, status: 'done' })).body.next_task; eq(n1.by_uid, 'ua', 'the maker is still here: the next one is theirs');
  a.set("UPDATE docs SET data = json_set(data, '$.active', json('false')) WHERE col = 'ops' AND id = 'ua'");
  const n2 = (await a.T('ub', 'status', { id: n1.id, status: 'done' })).body.next_task; eq(n2.by_uid, 'ub', 'the maker was paused: the next one belongs to the person who finished this one');
  eq(n2.by_name, 'Bala Test');
});

await test('CT63: the votes of people who leave or are removed come off the open polls at once; a closed poll keeps its result', async () => {
  const a = await app(), c = await a.group('ua', ['ub', 'uc']);
  const open = (await a.P('pollnew', { c, q: 'Which day?', opts: ['Friday', 'Saturday'] }, 'ua')).body.msg, shut = (await a.P('pollnew', { c, q: 'Lunch?', opts: ['Yes', 'No'] }, 'ua')).body.msg;
  for (const id of [open.id, shut.id]) { await a.P('vote', { id, opts: [0] }, 'ub'); await a.P('vote', { id, opts: [1] }, 'uc'); }
  await a.P('pollclose', { id: shut.id }, 'ua');
  const v0 = (await a.poll('ua')).v;
  eq((await a.P('edit', { c, remove: ['ub'] }, 'ua')).status, 200);
  const votes = async id => (await a.msgs(c, 'ua')).find(m => m.id === id).meta.votes;
  eq(await votes(open.id), { uc: [1] }, 'removed: the vote is off the open poll');
  eq(await votes(shut.id), { ub: [0], uc: [1] }, 'the closed poll keeps its final result');
  ok((await a.poll('ua', v0, c)).ev.some(e => e.k === 'msg' && e.m.id === open.id), 'the open chat hears of the changed card');
  eq((await a.P('leave', { c }, 'uc')).status, 200); eq(await votes(open.id), {}, 'left: the vote is off too');
  eq(a.one('SELECT COUNT(*) AS n FROM chat_votes WHERE msg = ?', open.id).n, 0, 'their vote rows of the open poll are gone');
  eq(a.one('SELECT COUNT(*) AS n FROM chat_votes WHERE msg = ?', shut.id).n, 2);
  await a.P('edit', { c, add: ['ub'], hist: true }, 'ua'); eq(await votes(open.id), {}, 'added again: the old vote does not come back');
});

await test('CT80: an admin sees who has read an announcement posted by another admin; in other chats only the sender', async () => {
  const a = await app(), c = await a.ann('ux', ['ua', 'ub', 'uy']);
  const m = await a.say(c, 'ux', 'Stock count on Friday'); await a.P('read', { c, id: m.id }, 'ua');
  const r = await a.G('einfo/' + m.id, 'uy'); eq(r.status, 200, 'the second admin may ask');
  eq(r.body.who.map(w => [w.id, w.read]).sort(), [['ua', 1], ['ub', 0], ['uy', 0]], 'everyone but the sender, with who has read');
  eq((await a.G('einfo/' + m.id, 'ua')).status, 403, 'a reader may not');
  const g = await a.group('ua', ['ub', 'ux']), gm = await a.say(g, 'ua', 'a group message');
  eq((await a.G('einfo/' + gm.id, 'ux')).status, 403, 'in a normal group an admin is not the sender');
});

await test('CT81 and CT116: the presence note and the mute list are sent also when they are empty', async () => {
  const a = await app(), c = await a.group('ua', ['ub']);
  const p = await a.poll('ua'); eq(p.one('epres').typ, [], 'a presence note with nobody typing clears "typing…" on the device');
  eq(p.one('emute').m, {}, 'the mute list of the chats in the answer, empty: nothing is muted');
  await a.P('emute', { c, for: 'on' }, 'ua'); eq((await a.poll('ua')).one('emute').m, { [c]: 0 });
  const idle = await a.poll('ua', (await a.poll('ua')).v); eq(idle.one('emute'), null, 'no chat in the answer: no mute list (the device keeps what it has)'); ok(idle.one('epres'), 'the presence note is there on every ask of a page in front');
  eq((await a.G('poll?since=' + idle.v + '&bg=1', 'ua')).body.ev.filter(e => e.k === 'epres').length, 0, 'a page in the background gets none when there is nothing to say');
});

await test('CT87: a mention ends where the name ends, in Hindi and Gujarati too; a name of one letter works', async () => {
  const a = await app();
  a.seed('ops', 'uh', { name: 'राम', role: 'staff' }); a.seed('ops', 'ug', { name: 'મીના', role: 'staff' }); a.seed('ops', 'uq', { name: 'Q', role: 'staff' });
  const c = await a.group('ua', ['uh', 'ug', 'uq']), at = (text, ids) => a.P('send', { c, text, meta: { at: ids } }, 'ua');
  eq((await at('@राम कल आना', ['uh'])).status, 200, 'the name, then a space');
  eq((await at('@રામ', ['uh'])).status, 400, 'another name is not this person');
  eq((await at('@रामायण पढ़ो', ['uh'])).status, 400, 'the name running on into a longer word is not a mention');
  eq((await at('@रामा आओ', ['uh'])).status, 400, 'a vowel sign after the name makes it another word');
  eq((await at('@મીના, જુઓ', ['ug'])).status, 200, 'a comma after the name is fine');
  eq((await at('@મીનાબેન જુઓ', ['ug'])).status, 400);
  eq((await at('@Q please', ['uq'])).status, 200, 'a name of one letter');
  eq((await at('@Queue', ['uq'])).status, 400);
  eq((await a.P('send', { c, text: '@allसब', meta: { all: 1 } }, 'ua')).status, 400, '@all too ends at a word end');
  eq((await a.P('send', { c, text: '@all सब', meta: { all: 1 } }, 'ua')).status, 200);
});

await test('CT92: the built-in admin reads "Admin" in tasks, a removed user "Former user"', async () => {
  const a = await app();
  const t = (await a.T('admin', 'create', { title: 'Made by the built-in admin', assignees: ['ua'] })).body.task; eq(t.by_name, 'Admin');
  await a.T('admin', 'comment', { id: t.id, text: 'a note' });
  const g = (await a.TG('get?id=' + t.id, 'ua')).body; eq(g.comments[0].name, 'Admin'); eq(g.activity[0].name, 'Admin');
  const t2 = (await a.T('ub', 'create', { title: 'By someone who left', assignees: ['ua'] })).body.task; a.set("UPDATE docs SET deleted = 1 WHERE col = 'ops' AND id = 'ub'");
  const g2 = (await a.TG('get?id=' + t2.id, 'ua')).body; eq(g2.task.by_name, 'Former user'); ok(!JSON.stringify(g2).replace(/"(uid|by_uid)":"ub"/g, '').includes('"ub"'), 'no raw user id as a name');
});

await test('CT105: an announcement chat is written in and changed by admins only; a maker who is no longer an admin keeps nothing', async () => {
  const a = await app(), c = await a.ann('ux', ['ua', 'ub', 'uy']);
  const m = await a.say(c, 'ux', 'Stock count on Friday');
  a.set("UPDATE docs SET data = json_set(data, '$.role', 'staff') WHERE col = 'ops' AND id = 'ux'"); // the maker is made Staff
  eq((await a.P('send', { c, text: 'still me' }, 'ux')).status, 403, 'no longer an admin: cannot post');
  eq((await a.P('pollnew', { c, q: 'Ok?', opts: ['Yes', 'No'] }, 'ux')).status, 403);
  eq((await a.P('edit', { c, name: 'My notices' }, 'ux')).status, 403, 'cannot rename');
  eq((await a.P('edit', { c, remove: ['ua'] }, 'ux')).status, 403, 'cannot remove people');
  eq((await a.P('pin', { id: m.id }, 'ux')).status, 403, 'cannot pin');
  eq((await a.P('pin', { id: m.id }, 'uy')).status, 200, 'an admin pins');
  eq((await a.P('send', { c, text: 'From the second admin' }, 'uy')).status, 200, 'an admin posts');
  eq((await a.P('edit', { c, remove: ['ux'] }, 'uy')).status, 200, 'an admin removes the former maker');
  eq(a.one('SELECT by FROM chat_rooms WHERE id = ?', c).by, 'uy', 'the admin who removed them looks after the chat now');
  eq((await a.G('msgs?c=' + c, 'ux')).status, 404, 'the former maker is out');
  // a maker who is still an admin cannot be removed or leave, as before
  const c2 = await a.ann('uy', ['ua', 'ub']);
  a.set("UPDATE docs SET data = json_set(data, '$.role', 'admin') WHERE col = 'ops' AND id = 'ux'"); await a.P('edit', { c: c2, add: ['ux'] }, 'uy');
  eq((await a.P('edit', { c: c2, remove: ['uy'] }, 'ux')).status, 400, 'an admin maker cannot be removed'); eq((await a.P('leave', { c: c2 }, 'uy')).status, 400);
  // a normal group is as before: the person who looks after it pins and changes it
  const g = await a.group('ua', ['ub']), gm = await a.say(g, 'ub', 'hello'); eq((await a.P('pin', { id: gm.id }, 'ua')).status, 200); eq((await a.P('edit', { c: g, name: 'Renamed' }, 'ua')).status, 200);
});

await test('CT112: quotes, the chat list line and the pin bar carry the file name, the voice length and the link number', async () => {
  const a = await app(), c = await a.group('ua', ['ub']);
  const f = (await a.P('send', { c, kind: 'file', text: 'the price list you asked for', meta: { name: 'Price list.pdf', data: PDF } }, 'ua')).body.msg;
  eq((await a.poll('ub')).chats[0].last.meta.name, 'Price list.pdf', 'the list line knows the file name though the text is the caption');
  ok(!('fid' in (await a.poll('ub')).chats[0].last.meta), 'nothing else of the meta is in a preview');
  const r = await a.say(c, 'ub', 'thanks', { re: f.id }); eq(r.re.meta.name, 'Price list.pdf', 'the quote of a reply too');
  eq((await a.msgs(c, 'ua')).find(m => m.id === r.id).re.meta.name, 'Price list.pdf');
  await a.P('pin', { id: f.id }, 'ua'); eq((await a.poll('ub')).one('bx').pins[0].meta.name, 'Price list.pdf', 'and the pinned bar');
  a.seed('txns', 't1', { type: 'in', no: 'CH-0007', date: '2026-12-01', status: 'ok', lines: [{ pid: 'p1', size: 'M', qty: 1, loc: 'Main' }] });
  const l = (await a.P('send', { c, kind: 'dlink', meta: { t: 'txn', id: 't1' } }, 'ux')); eq(l.status, 404, 'an admin outside the chat cannot post');
  const l2 = (await a.P('send', { c, kind: 'dlink', meta: { t: 'pc', id: 7, n: 'TP000007' } }, 'ua')).body.msg; eq((await a.poll('ub')).chats[0].last.meta, { name: null, dur: null, t: 'pc', ty: null, n: 'TP000007' });
  eq((await a.say(c, 'ub', 'plain')).re, null); const q = await a.say(c, 'ub', 'about that piece', { re: l2.id }); eq(q.re.meta.n, 'TP000007');
  await a.P('del', { id: f.id }, 'ua'); eq((await a.msgs(c, 'ua')).find(m => m.id === r.id).re.meta, undefined, 'a deleted message gives no preview meta');
});

await test('CT117: deleting a pinned message removes its pin (found by chat and message)', async () => {
  const a = await app(), c = await a.group('ua', ['ub']), m = await a.say(c, 'ua', 'to pin'), o = await a.say(c, 'ua', 'stays pinned');
  await a.P('pin', { id: m.id }, 'ua'); await a.P('pin', { id: o.id }, 'ua');
  eq((await a.P('del', { id: m.id }, 'ua')).status, 200); eq(a.DB.raw.prepare('SELECT msg FROM chat_pins WHERE chat = ?').all(c).map(r => r.msg), [o.id]);
});

await test('CT118: when the person who looks after a group leaves, the next one is someone who can write in chat', async () => {
  const a = await app(); a.seed('ops', 'u1', { name: 'No Chat Co', role: 'staff', cos: ['eon'] }); a.seed('ops', 'u2', { name: 'Old Role', role: 'plain' });
  const c = await a.group('ua', ['ur']); // the reader is the longest member after the maker
  a.set('INSERT INTO chat_members (chat, uid, at) VALUES (?, ?, ?)', c, 'u1', Date.now() + 5); // (a person whose company list lost chat since)
  await a.P('edit', { c, add: ['ub'] }, 'ua');
  eq((await a.P('leave', { c }, 'ua')).status, 200);
  eq(a.one('SELECT by FROM chat_rooms WHERE id = ?', c).by, 'ub', 'a writer, not the reader who joined first nor the person without chat');
  eq((await a.P('leave', { c }, 'ub')).status, 200); eq(a.one('SELECT by FROM chat_rooms WHERE id = ?', c).by, 'ur', 'only a reader is left: the reader');
  const c2 = await a.group('ua', ['u2', 'ub']); await a.P('leave', { c: c2 }, 'ua');
  eq(a.one('SELECT by FROM chat_rooms WHERE id = ?', c2).by, 'u2', 'a role with no chat entry writes too: the longest member of the writers');
});

await test('CT126 and CT142: the activity list says when older lines are not shown; an old "Doing" line reads "In progress"', async () => {
  const a = await app(), t = (await a.T('ua', 'create', { title: 'Busy task' })).body.task;
  a.set("INSERT INTO task_activity (task_id, uid, what, at) VALUES (?, 'ua', 'moved to Doing', ?)", t.id, Date.now());
  let g = (await a.TG('get?id=' + t.id, 'ua')).body; eq(g.activity_more, false); eq(g.activity[g.activity.length - 1].what, 'moved to In progress');
  eq(a.one("SELECT COUNT(*) AS n FROM task_activity WHERE what = 'moved to Doing'").n, 1, 'nothing saved was changed');
  for (let i = 0; i < 305; i++) a.set("INSERT INTO task_activity (task_id, uid, what, at) VALUES (?, 'ua', ?, ?)", t.id, 'line ' + i, Date.now());
  g = (await a.TG('get?id=' + t.id, 'ua')).body; eq(g.activity.length, 300); eq(g.activity_more, true, 'older lines exist'); eq(g.activity[299].what, 'line 304', 'the newest 300, oldest first');
  eq((await a.T('ua', 'status', { id: t.id, status: 'doing' })).status, 200); g = (await a.TG('get?id=' + t.id, 'ua')).body; eq(g.activity[299].what, 'moved to In progress');
});

await test('CT109 and CT77: the list of tasks and the file clean-up read through their indexes', async () => {
  const a = await app(), plan = sql => a.DB.raw.prepare('EXPLAIN QUERY PLAN ' + sql).all().map(r => r.detail).join(' | ');
  const names = a.DB.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(r => r.name);
  for (const n of ['tasks_updated', 'tasks_proj_updated', 'chat_msgs_fid']) ok(names.includes(n), n + ' is in the schema files');
  const p1 = plan("SELECT t.id FROM tasks t WHERE (1 = 1 OR t.by_uid = 'ua') ORDER BY t.updated_at DESC, t.id DESC LIMIT 201");
  ok(/tasks_updated/.test(p1) && !/TEMP B-TREE/.test(p1), 'the list is read in order from the index: ' + p1);
  const p2 = plan("SELECT t.id FROM tasks t WHERE t.project_id = 'p' ORDER BY t.updated_at DESC, t.id DESC LIMIT 201"); ok(/tasks_proj_updated/.test(p2) && !/TEMP B-TREE/.test(p2), p2);
  const p3 = plan("DELETE FROM chat_files WHERE fid = 'x' AND NOT EXISTS (SELECT 1 FROM chat_msgs m WHERE m.kind IN ('file','voice') AND json_extract(m.meta,'$.fid') = 'x')"); ok(/chat_msgs_fid/.test(p3), p3);
  for (const f of ['schema-tasks.sql', 'schema-chat-a.sql']) for (const l of readFileSync(path.join(root, f), 'utf8').split('\n').filter(x => /^CREATE (UNIQUE )?INDEX/.test(x))) ok(/IF NOT EXISTS/.test(l), 'safe to run twice: ' + l);
});

/* ---------- rows handed over by the EON agent (their list, our files) ---------- */
await test('R81: the people a task can be given to come from Tasks itself: me too, a person without chat too, not an EDP-only person', async () => {
  const a = await app();
  a.seed('roles', 'edponly', { name: 'EDP desk', rights: { edp: 'va' } });
  a.seed('ops', 'ud', { name: 'Dina NoChat', role: 'nochat' }); a.seed('ops', 'ue', { name: 'Esha Edp', role: 'edponly' }); a.seed('ops', 'uz', { name: 'Zed Paused', role: 'staff', active: false });
  const r = await a.TG('people', 'ud'); eq(r.status, 200, 'a person without the chat right can open the list');
  const ids = r.body.people.map(p => p.id).sort(); ok(ids.includes('ud'), 'the asker is in it (a task for myself)'); ok(ids.includes('ua') && ids.includes('ux'));
  ok(!ids.includes('ue'), 'an EDP-only person is not'); ok(!ids.includes('uz'), 'nor a paused one');
  eq(Object.keys(r.body.people[0]).sort(), ['id', 'name'], 'id and name, nothing else');
  eq((await a.T('ud', 'create', { title: 'For myself', assignees: ['ud'] })).status, 200, 'and the server takes each of them');
  eq((await a.TG('people', 'ue')).status, 403, 'an EDP-only person has no Tasks');
});

await test('R23: one person makes 30 tasks, or writes 30 comments on a task, in a minute at most', async () => {
  const a = await app();
  for (let i = 0; i < 30; i++) a.set("INSERT INTO tasks (id, title, status, priority, due, due_time, by_uid, created_at, updated_at, repeat, description, source) VALUES (?, 'Made-up', 'todo', 'normal', '', '', 'ua', ?, ?, 'never', '', 'manual')", 'tk_made_up_' + String(i).padStart(4, '0'), Date.now(), Date.now());
  eq((await a.T('ua', 'create', { title: 'One more' })).status, 429, 'the 31st in a minute waits'); eq((await a.T('ub', 'create', { title: 'Another person' })).status, 200, 'another person is not held up');
  a.set('UPDATE tasks SET created_at = created_at - 61000'); const t = await a.T('ua', 'create', { title: 'A minute later' }); eq(t.status, 200);
  for (let i = 0; i < 30; i++) a.set('INSERT INTO task_comments (task_id, uid, text, at) VALUES (?, ?, ?, ?)', t.body.task.id, 'ua', 'note ' + i, Date.now());
  eq((await a.T('ua', 'comment', { id: t.body.task.id, text: 'too fast' })).status, 429);
});

await test('R79: the last pin taken off, the last mute turned off: the device hears of it', async () => {
  const a = await app(), c = await a.group('ua', ['ub']), m = await a.say(c, 'ua', 'to pin');
  await a.P('pin', { id: m.id }, 'ua'); const v1 = (await a.poll('ub')).v;
  await a.P('pin', { id: m.id, on: false }, 'ua'); const p = await a.poll('ub', v1);
  eq(p.chats.map(x => x.id), [c], 'the chat is in the answer'); eq(p.one('bx'), null, 'with no pin note: the app reads that as "no pins" (chat-b.js)');
  await a.P('emute', { c, for: 'on' }, 'ub'); const v2 = (await a.poll('ub')).v; await a.P('emute', { c, for: 'off' }, 'ub');
  eq((await a.poll('ub', v2)).one('emute').m, {}, 'an empty mute list arrives, and clears the mute on the other device');
});

await test('R108: new announcement chats are limited like new groups', async () => {
  const a = await app(); let last;
  for (let i = 0; i < 11; i++) last = await a.P('dann', { name: 'Notices ' + i, members: ['ua'] }, 'ux');
  eq(last.status, 429);
});

done();
