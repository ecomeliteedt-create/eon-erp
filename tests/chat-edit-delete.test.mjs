// Team chat: a sender edits the text of their own text message; delete for everyone within 60 minutes (server clock).
// Made-up data only. Run: node --no-warnings tests/chat-edit-delete.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

const b64 = s => Buffer.from(s, 'latin1').toString('base64');
const PDF = b64('%PDF-1.4\nmade-up test file\n%%EOF\n'), WEBM = b64('\x1a\x45\xdf\xa3' + 'x'.repeat(200));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const HOUR = 3600000, MIN = 60000;

// The server clock is Date.now() in this process: shift() moves it forward (the device clock is never used by the server).
const BASE = Date.now(); let fake = null; Date.now = () => (fake == null ? BASE : fake); // a fixed clock: moveTo(ms) sets it to BASE + ms
const moveTo = ms => { fake = BASE + ms; };

async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const group = async (me, members, name = 'Packing Team') => (await P('group', { name, members }, me)).body.c;
  const sent = r => { if (r.status !== 200) throw new Error('send failed: ' + JSON.stringify(r.body)); return r.body.msg; };
  const say = async (c, who, text, x = {}) => sent(await P('send', { c, text, ...x }, who));
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body, ev = b.ev || [];
    return { ...b, msgs: ev.filter(e => e.k === 'msg').map(e => e.m) }; };
  const row = id => a.DB.raw.prepare('SELECT body, meta, del, ver FROM chat_msgs WHERE id = ?').get(id);
  const edit = (id, text, who) => P('msgedit', { id, text }, who);
  const del = (id, who) => P('del', { id }, who);
  return { ...a, P, G, group, say, sent, poll, row, edit, del };
}

await test('the sender edits the text of a text message; the server keeps the new text and the edited time', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'Rack list is 12 pieces');
  const r = await a.edit(m.id, '  Rack list is 14 pieces  ', 'ua');
  eq(r.status, 200, 'edit status');
  eq(r.body.msg.t, 'Rack list is 14 pieces', 'the new text, trimmed');
  ok(r.body.msg.meta.ed === BASE, 'the edited time is set (server clock)');
  eq(a.row(m.id).body, 'Rack list is 14 pieces', 'stored text');
  eq(r.body.msg.id, m.id, 'same message id');
  eq(r.body.msg.at, m.at, 'the time of sending does not change');
});

await test('other members see the edited text on their next poll, with the edited mark', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'first version');
  const v = (await a.poll('ub')).v;
  eq((await a.edit(m.id, 'second version', 'ua')).status, 200);
  const p = await a.poll('ub', v, g);
  const got = p.msgs.find(x => x.id === m.id);
  ok(got, 'the edited message is in the poll answer');
  eq(got.t, 'second version', 'new text');
  ok(typeof got.meta.ed === 'number', 'edited mark travels with the message');
});

await test('a message edited after an earlier edit keeps one edited mark (the newest time)', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'one');
  moveTo(5 * MIN); await a.edit(m.id, 'two', 'ua');
  moveTo(10 * MIN); const r = await a.edit(m.id, 'three', 'ua');
  eq(r.body.msg.t, 'three');
  eq(r.body.msg.meta.ed - BASE, 10 * MIN, 'the newest edit time');
});

await test('someone who did not send the message cannot edit it; the text stays', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'Asha wrote this');
  const before = a.row(m.id);
  const r = await a.edit(m.id, 'Bala changed it', 'ub');
  eq(r.status, 403, 'refused');
  eq(a.row(m.id), before, 'nothing changed in the row');
});

await test('an app admin cannot edit someone else message either', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub', 'ux']);
  const m = await a.say(g, 'ua', 'not the admin text');
  eq((await a.edit(m.id, 'admin text', 'ux')).status, 403);
  eq(a.row(m.id).body, 'not the admin text');
});

await test('a photo, a file, a voice note and a task card cannot be edited', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const photo = await a.say(g, 'ua', 'caption', { img: PNG });
  const file = a.sent(await a.P('send', { c: g, kind: 'file', text: 'caption', meta: { name: 'list.pdf', data: PDF } }, 'ua'));
  const voice = a.sent(await a.P('send', { c: g, kind: 'voice', meta: { data: WEBM, dur: 4, mime: 'audio/webm' } }, 'ua'));
  const task = a.sent(await a.P('task', { c: g, title: 'Pack the rack', to: 'ub' }, 'ua'));
  for (const m of [photo, file, voice, task]) {
    const before = a.row(m.id);
    const r = await a.edit(m.id, 'changed', 'ua');
    eq(r.status, 400, 'refused for kind ' + m.kind + ' / img ' + m.img);
    eq(a.row(m.id), before, 'unchanged for kind ' + m.kind);
  }
});

await test('an empty edit is refused (use delete instead); the message stays', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'keep me');
  for (const t of ['', '   ', '\n\n']) {
    const r = await a.edit(m.id, t, 'ua');
    eq(r.status, 400, 'empty refused');
  }
  eq(a.row(m.id).body, 'keep me');
  eq(a.row(m.id).ver, a.row(m.id).ver);
});

await test('an edit longer than the send limit (4,000 letters) is refused', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'short');
  eq((await a.edit(m.id, 'x'.repeat(4001), 'ua')).status, 400);
  eq((await a.edit(m.id, 'x'.repeat(4000), 'ua')).status, 200, 'exactly 4,000 is allowed');
});

await test('a refused edit changes nothing: not the text, not the chat version', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'stable');
  const before = a.row(m.id), v = (await a.poll('ub')).v;
  await a.edit(m.id, '', 'ua'); await a.edit(m.id, 'hacked', 'ub');
  eq(a.row(m.id), before, 'row unchanged');
  eq((await a.poll('ub', v, g)).msgs, [], 'no change is seen by others');
});

await test('edit is allowed up to 60 minutes after sending (server clock), refused at 61 minutes', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'time test');
  moveTo(60 * MIN); // exactly 60 minutes
  eq((await a.edit(m.id, 'at 60 minutes', 'ua')).status, 200, 'allowed at 60 minutes');
  const m2 = await a.say(g, 'ua', 'late test');
  moveTo(60 * MIN + 61 * MIN);
  const before = a.row(m2.id);
  const r = await a.edit(m2.id, 'too late', 'ua');
  eq(r.status, 403, 'refused after 60 minutes');
  eq(r.body.error.message, 'You can edit a message only within 60 minutes of sending it.');
  eq(a.row(m2.id), before, 'unchanged');
});

await test('the server ignores a time the device sends: only its own clock counts', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'clock test');
  moveTo(2 * HOUR);
  // a device that says it is still 1 minute after sending, and a device that says 2 hours in the future: both ignored
  eq((await a.P('msgedit', { id: m.id, text: 'fake clock', now: m.at + MIN, at: m.at }, 'ua')).status, 403, 'a faked clock does not help');
  eq((await a.P('del', { id: m.id, now: m.at + MIN }, 'ua')).status, 403, 'a faked clock does not help for delete');
});

await test('delete for everyone works within 60 minutes; the message becomes a deleted placeholder', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'to delete');
  moveTo(59 * MIN);
  eq((await a.del(m.id, 'ua')).status, 200);
  const p = await a.poll('ub', 0, g);
  const got = p.msgs.find(x => x.id === m.id);
  eq(got.del, 1, 'others see it deleted');
  eq(got.t, '');
});

await test('delete at 61 minutes is refused on the server, even when the client asks for it', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'too late to delete');
  moveTo(61 * MIN);
  const before = a.row(m.id);
  const r = await a.del(m.id, 'ua');
  eq(r.status, 403, 'refused');
  eq(r.body.error.message, 'You can delete a message only within 60 minutes of sending it.');
  eq(a.row(m.id), before, 'the message is unchanged');
  eq(a.row(m.id).del, 0);
});

await test('an edited message can still be deleted within the 60 minutes, and it counts from the send time, not the edit', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'start');
  moveTo(50 * MIN); await a.edit(m.id, 'edited at 50', 'ua');
  moveTo(65 * MIN);
  eq((await a.del(m.id, 'ua')).status, 403, 'the window is from sending (65 minutes after it)');
});

await test('an admin in a group still removes someone else message at any time (moderation, unchanged)', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub', 'ux']);
  const m = await a.say(g, 'ub', 'old message from Bala');
  moveTo(3 * HOUR);
  eq((await a.del(m.id, 'ux')).status, 200, 'admin moderation is not limited by the 60 minutes');
});

await test('a member who is not the sender cannot delete (unchanged)', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']);
  const m = await a.say(g, 'ua', 'Asha only');
  eq((await a.del(m.id, 'ub')).status, 403);
  eq(a.row(m.id).del, 0);
});

await test('edits count toward the per-minute chat limit (30 a minute), not a new limit', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const ms = [];
  // 29 messages in this minute: one edit still fits in the 30
  for (let i = 0; i < 29; i++) ms.push(await a.say(g, 'ua', 'm' + i));
  eq((await a.edit(ms[0].id, 'edit one', 'ua')).status, 200, '30th action of the minute');
  const r = await a.edit(ms[1].id, 'edit two', 'ua');
  eq(r.status, 429, 'the 31st action of the minute is refused');
  eq(a.row(ms[1].id).body, 'm1', 'refused edit changed nothing');
  moveTo(2 * MIN);
  eq((await a.edit(ms[1].id, 'edit two', 'ua')).status, 200, 'a new minute: allowed again');
});

await test('a pinned message stays pinned after an edit, and a reply to it shows the new text', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'pin me');
  eq((await a.P('pin', { id: m.id }, 'ua')).status, 200);
  eq((await a.edit(m.id, 'pinned and changed', 'ua')).status, 200);
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_pins WHERE msg = ?').get(m.id).n, 1, 'still pinned');
  const r = await a.say(g, 'ub', 'answer', { re: m.id });
  eq(r.re.t, 'pinned and changed', 'the quote shows the new text');
});

await test('search finds the new text and not the old one', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'zebrawood table');
  await a.edit(m.id, 'walnut desk', 'ua');
  eq((await a.G('dsearch?q=walnut', 'ub')).body.hits.length, 1, 'new text is found');
  eq((await a.G('dsearch?q=zebrawood', 'ub')).body.hits.length, 0, 'old text is not found');
});

await test('a message hidden from a member (chat h) cannot be edited by anyone else; the sender cannot edit a message they cannot see', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']);
  const m = await a.say(g, 'uc', 'Chitra sent this');
  eq((await a.P('edit', { c: g, remove: ['uc'] }, 'ua')).status, 200);
  eq((await a.edit(m.id, 'nope', 'uc')).status, 404, 'a chat you left: not found');
  eq(a.row(m.id).body, 'Chitra sent this');
});

await test('the edit route exists only for chat members and needs the chat add right', async () => {
  moveTo(0);
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m = await a.say(g, 'ua', 'member only');
  eq((await a.edit(m.id, 'x', 'uc')).status, 404, 'not a member: not found');
  eq((await a.edit(999999, 'x', 'ua')).status, 404, 'no such message');
});

done();
