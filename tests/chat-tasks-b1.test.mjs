// Chat and Tasks, bug batch 1 (bugs 1 to 50): server-side checks of each fix. Made-up data only.
// Run: node --no-warnings tests/chat-tasks-b1.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done } from './harness.mjs';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TASKS_SQL = readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8');

const PIC = 'data:image/jpeg;base64,/9j/4AAA' + 'A'.repeat(392); // made-up picture that starts with the JPEG signature
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const WEBP = 'data:image/webp;base64,UklGRgAAAABXRUJQ'; // RIFF....WEBP
const b64 = s => Buffer.from(s, 'latin1').toString('base64');

async function chatApp() {
  const a = await makeApp();
  a.DB.raw.exec(TASKS_SQL);
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ue', { name: 'Esha Test', role: 'staff' });
  a.seed('ops', 'uf', { name: 'Fazal Test', role: 'admin', facs: ['Main'] });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const group = async (me, name, members) => (await P('group', { name, members }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const ver = c => a.DB.raw.prepare('SELECT ver FROM chat_rooms WHERE id = ?').get(c).ver;
  const poll = async (who, since = 0, c = '') => (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body.ev || [];
  return { ...a, P, G, open, group, say, ver, poll };
}

await test('CT2: a chat photo must really be a JPEG, PNG or WebP picture (the bytes are checked, not only the text)', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  eq((await a.P('send', { c, img: 'data:image/jpeg;base64,' + 'A'.repeat(400) }, 'ua')).status, 400, 'zeros, not a JPEG');
  eq((await a.P('send', { c, img: 'data:image/jpeg;base64,/9j/4AA' }, 'ua')).status, 400, 'not a whole number of 4-letter groups');
  eq((await a.P('send', { c, img: 'data:image/png;base64,' + b64('<html>not a picture</html>') }, 'ua')).status, 400, 'an HTML page labelled as PNG');
  eq((await a.P('send', { c, img: 'data:image/webp;base64,UklGRgAAAABXQVZFAAAA' }, 'ua')).status, 400, 'a WAVE file labelled as WebP');
  eq((await a.P('send', { c, img: PIC }, 'ua')).status, 200, 'a JPEG');
  eq((await a.P('send', { c, img: PNG }, 'ua')).status, 200, 'a PNG');
  eq((await a.P('send', { c, img: WEBP }, 'ua')).status, 200, 'a WebP');
});

await test('CT5: a user with active 0 (not only false) is not on chat: not listed, not opened', async () => {
  const a = await chatApp();
  a.DB.raw.prepare("UPDATE docs SET data = json_set(data, '$.active', 0) WHERE col = 'ops' AND id = 'uc'").run();
  const people = (await a.G('people', 'ua')).body.people.map(p => p.id);
  ok(!people.includes('uc'), 'not in the people list');
  eq((await a.P('open', { to: 'uc' }, 'ua')).status, 400, 'no direct chat with them');
});

await test('CT8: a chat task cannot be given to a deactivated user who is still in the chat', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub', 'ue']);
  eq((await a.P('task', { c: g, title: 'Count rack 4', to: 'ue' }, 'ua')).status, 200, 'an active member can be given a task');
  a.DB.raw.prepare("UPDATE docs SET data = json_set(data, '$.active', 0) WHERE col = 'ops' AND id = 'ue'").run();
  eq((await a.P('task', { c: g, title: 'Count rack 5', to: 'ue' }, 'ua')).status, 400, 'not after deactivation');
});

await test('CT9: a member who left cannot post a poll into the group any more (the check is in the save itself)', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub', 'uc']);
  eq((await a.P('leave', { c: g }, 'ub')).status, 200);
  eq((await a.P('pollnew', { c: g, q: 'Lunch?', opts: ['Yes', 'No'] }, 'ub')).status, 404, 'not a member: not found');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_msgs WHERE chat = ? AND uid = ?').get(g, 'ub').n, 0, 'no poll was saved for the one who left');
});

await test('CT10 + CT11: deleting the newest message moves the chat pointer back and clears what the message kept', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  const m1 = await a.say(d, 'ub', 'first');
  const m2 = await a.say(d, 'ua', 'second');
  eq((await a.P('react', { id: m2.id, e: '👍' }, 'ub')).status, 200);
  eq((await a.P('pin', { id: m2.id, on: true }, 'ua')).status, 200);
  eq((await a.P('del', { id: m2.id }, 'ua')).status, 200);
  eq(a.DB.raw.prepare('SELECT last FROM chat_rooms WHERE id = ?').get(d).last, m1.id, 'the newest pointer is the previous, not deleted, message');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_reacts WHERE msg = ?').get(m2.id).n, 0, 'reactions gone');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_pins WHERE msg = ?').get(m2.id).n, 0, 'pin gone');
  const cl = (await a.G('msgs?c=' + d, 'ua')).body.msgs;
  eq(cl.map(m => m.t), ['first', ''], 'the deleted one is still shown as deleted in the history');
});

await test('CT26: a refused pin and a no-op unpin do not change the chat version', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub']);
  const ids = []; for (let i = 0; i < 6; i++) ids.push((await a.say(g, 'ua', 'note ' + i)).id);
  for (let i = 0; i < 5; i++) eq((await a.P('pin', { id: ids[i], on: true }, 'ua')).status, 200);
  const v0 = a.ver(g);
  eq((await a.P('pin', { id: ids[5], on: true }, 'ua')).status, 400, 'sixth pin refused');
  eq(a.ver(g), v0, 'the refused pin did not bump the version');
  eq((await a.P('pin', { id: ids[5], on: false }, 'ua')).status, 200, 'unpin of a message that is not pinned');
  eq(a.ver(g), v0, 'the no-op unpin did not bump the version');
  eq((await a.P('pin', { id: ids[0], on: false }, 'ua')).status, 200);
  ok(a.ver(g) > v0, 'a real unpin does bump it');
});

await test('CT27: a HEAD request to the chat poll writes nothing (no presence row)', async () => {
  const a = await chatApp();
  const before = a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_e_pres').get().n;
  const req = new Request('http://localhost/api/chat/poll?since=0', { method: 'HEAD', headers: { 'x-dev-user': 'ua' } });
  const res = await a.mod.onRequest({ request: req, env: a.env, waitUntil: () => {} });
  eq(res.status, 405, 'HEAD is refused for the poll');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_e_pres').get().n, before, 'no presence row written');
  eq((await a.G('poll?since=0', 'ua')).status, 200, 'GET still works');
});

await test('CT30: a reply cannot point at a deleted message', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  const m = await a.say(d, 'ub', 'to be deleted');
  eq((await a.P('del', { id: m.id }, 'ub')).status, 200);
  eq((await a.P('send', { c: d, text: 'reply', re: m.id }, 'ua')).status, 400, 'refused');
  const live = await a.say(d, 'ub', 'still here');
  eq((await a.P('send', { c: d, text: 'reply', re: live.id }, 'ua')).status, 200, 'a reply to a live message is fine');
});

await test('CT31: a poll made as a reply keeps the message it answers', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub']);
  const src = await a.say(g, 'ub', 'shall we order?');
  const r = await a.P('pollnew', { c: g, q: 'How many?', opts: ['2', '3'], re: src.id }, 'ua');
  eq(r.status, 200); eq(r.body.msg.re && r.body.msg.re.id, src.id, 'the poll shows the message it answers');
});

await test('CT32: taking back a vote that is not there, or sending the same vote again, writes nothing', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub']);
  const p = (await a.P('pollnew', { c: g, q: 'Pick', opts: ['x', 'y'] }, 'ua')).body.msg;
  const v0 = a.ver(g), mv0 = a.DB.raw.prepare('SELECT ver FROM chat_msgs WHERE id = ?').get(p.id).ver;
  eq((await a.P('vote', { id: p.id, opts: [] }, 'ub')).status, 200, 'nothing to take back');
  eq(a.ver(g), v0, 'no room change'); eq(a.DB.raw.prepare('SELECT ver FROM chat_msgs WHERE id = ?').get(p.id).ver, mv0, 'no poll change');
  eq((await a.P('vote', { id: p.id, opts: [1] }, 'ub')).status, 200);
  const v1 = a.ver(g);
  eq((await a.P('vote', { id: p.id, opts: [1] }, 'ub')).status, 200, 'the same vote again');
  eq(a.ver(g), v1, 'the same vote changes nothing');
});

await test('CT28: a poll or task that holds a user id does not hide a mention from the muted-chat check', async () => {
  const a = await chatApp(), g = await a.group('ub', 'Desk', ['ua']);
  await a.P('emute', { c: g, for: 'on' }, 'ua');
  const mention = await a.say(g, 'ub', '@Asha Test, please check', { meta: { at: ['ua'] } }); // CT62: the text calls her by name
  for (let i = 0; i < 21; i++) { // newer polls that hold my id in their votes fill the 20-row window
    const p = (await a.P('pollnew', { c: g, q: 'Q' + i, opts: ['a', 'b'] }, 'ub')).body.msg;
    eq((await a.P('vote', { id: p.id, opts: [0] }, 'ua')).status, 200);
  }
  const ev = (await a.poll('ua', 0, '')).find(e => e.k === 'emute');
  ok(ev && ev.at && ev.at[g] === mention.id, 'the mention is still found (the poll answers are not text)');
});

await test('CT3: an ERP link to an order is made only for an order in the sender\'s facilities', async () => {
  const a = await chatApp(), d = await a.open('uf', 'ub');
  a.seed('so', 'so-second', { no: 'SO-2001', facs: ['Second'], party: 'Made Up Party' });
  a.seed('so', 'so-main', { no: 'SO-2002', facs: ['Main'], party: 'Made Up Party' });
  eq((await a.P('send', { c: d, kind: 'dlink', meta: { t: 'so', id: 'so-second' } }, 'uf')).status, 400, 'an order in another facility');
  eq((await a.P('send', { c: d, kind: 'dlink', meta: { t: 'so', id: 'so-main' } }, 'uf')).status, 200, 'an order in my facility');
});

await test('CT49: the reactions answer says when a range was cut at the 400-message cap', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  const first = await a.say(d, 'ua', 'start');
  const ins = a.DB.raw.prepare("INSERT INTO chat_msgs (chat, uid, at, body, img, ver, kind) VALUES (?, 'ua', ?, 'bulk', 0, 1, 'text')");
  for (let i = 0; i < 399; i++) ins.run(d, Date.now());
  eq((await a.G('rx?c=' + d + '&from=1&to=9999999', 'ua')).body.more, false, '400 messages in all: the range is not cut');
  ins.run(d, Date.now());
  eq((await a.G('rx?c=' + d + '&from=1&to=9999999', 'ua')).body.more, true, '401 messages: the answer says the range is cut');
  ok(first.id > 0);
});

await test('CT6: a file or voice note must be the right kind of file (WebP is RIFF+WEBP, an MP4 voice note has an audio brand)', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  const webpWave = b64('RIFF\x00\x00\x00\x00WAVEfmt ');
  eq((await a.P('send', { c: d, kind: 'file', meta: { name: 'clip.webp', data: webpWave } }, 'ua')).status, 400, 'a WAV file named .webp');
  const webpOk = b64('RIFF\x00\x00\x00\x00WEBPVP8 ');
  eq((await a.P('send', { c: d, kind: 'file', meta: { name: 'clip.webp', data: webpOk } }, 'ua')).status, 200, 'a real WebP');
  const mp4 = (brand) => b64('\x00\x00\x00\x20ftyp' + brand + '\x00\x00\x00\x00isom'); // 'ftyp' + major brand
  eq((await a.P('send', { c: d, kind: 'voice', meta: { mime: 'audio/mp4', dur: 3, data: mp4('qt  ') } }, 'ua')).status, 400, 'a QuickTime movie is not a voice note');
  eq((await a.P('send', { c: d, kind: 'voice', meta: { mime: 'audio/mp4', dur: 3, data: mp4('M4A ') } }, 'ua')).status, 200, 'an M4A voice note');
});

await test('CT22: "stopped typing" is always written, even when this instance wrote "stopped" before', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  eq((await a.P('etyping', { c: d, on: false }, 'ub')).status, 200);
  a.DB.raw.prepare("INSERT INTO chat_e_typing (chat, uid, at) VALUES (?, 'ub', ?) ON CONFLICT(chat, uid) DO UPDATE SET at = excluded.at").run(d, Date.now()); // another instance: typing now
  eq((await a.P('etyping', { c: d, on: false }, 'ub')).status, 200);
  eq(a.DB.raw.prepare('SELECT at FROM chat_e_typing WHERE chat = ? AND uid = ?').get(d, 'ub').at, 0, 'the stop is stored');
});

await test('CT15: a repeating task needs a due date; a task with no repeat does not', async () => {
  const a = await chatApp();
  const no = await a.call('POST', 'tasks/create', { title: 'Daily check', repeat: 'daily' }, 'ua');
  eq(no.status, 400, 'refused'); eq(no.body.error.message, 'Set a due date for repeating tasks');
  eq((await a.call('POST', 'tasks/create', { title: 'Daily check', repeat: 'daily', due: '2099-12-01' }, 'ua')).status, 200, 'with a date');
  eq((await a.call('POST', 'tasks/create', { title: 'One off' }, 'ua')).status, 200, 'no repeat, no date: fine');
});

await test('CT16: a repeat made as done starts open, and a client cannot claim it came from a chat', async () => {
  const a = await chatApp();
  const r = await a.call('POST', 'tasks/create', { title: 'Weekly count', repeat: 'weekly', due: '2099-12-01', status: 'done', source: 'voice' }, 'ua');
  eq(r.status, 200); eq(r.body.task.status, 'todo', 'open, so finishing it makes the next one'); eq(r.body.task.source, 'manual');
  const d = await a.call('POST', 'tasks/status', { id: r.body.task.id, status: 'done' }, 'ua');
  ok(d.body.next_task && d.body.next_task.title === 'Weekly count', 'CT46: finishing it returns the next one');
});

await test('CT17 (already fixed): removing a checklist item that also says done logs no "ticked" and changes no tick', async () => {
  const a = await chatApp();
  const t = await a.call('POST', 'tasks/create', { title: 'Count rack 4', assignees: ['ub'], items: ['Empty the bins'] }, 'ua');
  const got = await a.call('GET', 'tasks/get?id=' + t.body.task.id, null, 'ua');
  const item = got.body.task.items[0];
  const r = await a.call('POST', 'tasks/item', { id: t.body.task.id, item_id: item.id, remove: true, done: true }, 'ua');
  eq(r.status, 200); eq(r.body.task.items_total, 0, 'the item is gone');
  const acts = (await a.call('GET', 'tasks/get?id=' + t.body.task.id, null, 'ua')).body.activity.map(x => x.what);
  ok(acts.some(w => w.startsWith('checklist item removed')), 'the removal is logged');
  ok(!acts.some(w => /ticked/.test(w)), 'no false "ticked" line');
});

done();
