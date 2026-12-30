// Team chat server fixes (batch from the bug finders, group 'chat server'). Made-up data only. Run: node --no-warnings tests/fix-chat-server.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
const PIC = 'data:image/jpeg;base64,/9j/4AAA' + 'A'.repeat(392); // made-up picture that starts with the JPEG signature
const B64 = s => Buffer.from(s).toString('base64');
const REACT_A = '\u{1F44D}', REACT_B = '\u2705'; // two of the allowed reactions
async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', in: 'va', chat: '' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body, ev = b.ev || [];
    return { ...b, chats: ev.filter(e => e.k === 'chat').map(e => e.chat), msgs: ev.filter(e => e.k === 'msg').map(e => e.m) }; };
  return { ...a, P, G, open, say, poll };
}
const n = (a, sql, ...args) => a.DB.raw.prepare(sql).get(...args).n;
const seenOf = (a, c, uid) => a.DB.raw.prepare('SELECT seen FROM chat_members WHERE chat = ? AND uid = ?').get(c, uid).seen;
const fileSend = (a, c, who, re) => a.P('send', { c, kind: 'file', re, text: '', meta: { data: B64('hello'), name: 'a.txt' } }, who);

// ---- F01-001, F06-001, F06-002: a send must not mark other people's unread messages as read ----
await test('fix: a text send does not mark the messages of others as read for the sender', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  await a.say(c, 'ub', 'first from B');
  await a.say(c, 'ub', 'second from B');
  eq((await a.poll('ua')).chats[0].unread, 2, 'two unread before the send');
  await a.say(c, 'ua', 'my text');
  eq((await a.poll('ua')).chats[0].unread, 2, 'still two unread after the send');
  eq(seenOf(a, c, 'ua'), 0, 'seen did not move past the unread messages');
  // once the sender has read everything, the next send moves seen to the sender's own message
  const last = (await a.G('msgs?c=' + c, 'ua')).body.msgs.at(-1);
  eq((await a.P('read', { c, id: last.id }, 'ua')).status, 200);
  const mine = await a.say(c, 'ua', 'after reading');
  eq(seenOf(a, c, 'ua'), mine.id, 'seen is now the own message');
  eq((await a.poll('ua')).chats[0].unread, 0);
});

// ---- F01-002, F02-001: a file that answers a deleted message stores no bytes and is refused ----
await test('fix: a file reply to a deleted message is refused before any bytes are stored', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  const m = await a.say(c, 'ub', 'will be deleted');
  eq((await a.P('del', { id: m.id }, 'ub')).status, 200);
  const r = await fileSend(a, c, 'ua', m.id);
  eq(r.status, 400, 'refused');
  eq(n(a, 'SELECT COUNT(*) AS n FROM chat_files'), 0, 'no bytes were kept');
});

// ---- F02-002: refused uploads do not use up the file limit ----
await test('fix: refused file uploads do not use up the per-minute file limit', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  const m = await a.say(c, 'ub', 'gone');
  await a.P('del', { id: m.id }, 'ub');
  for (let i = 0; i < 6; i++) eq((await fileSend(a, c, 'ua', m.id)).status, 400, 'refused try ' + i);
  eq((await fileSend(a, c, 'ua')).status, 200, 'a valid file still goes');
  eq(n(a, 'SELECT COUNT(*) AS n FROM chat_msgs WHERE kind = ?', 'file'), 1, 'one file message');
});

// ---- F01-003: a deleted photo still counts toward the per-minute photo limit ----
await test('fix: photos that were deleted still count toward the per-minute photo limit', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  for (let i = 0; i < 20; i++) { // med-d F17-004: the allowance is 20 a minute now (was 10)
    const r = await a.P('send', { c, text: 'pic ' + i, img: PIC }, 'ua');
    eq(r.status, 200, 'photo ' + i);
    eq((await a.P('del', { id: r.body.msg.id }, 'ua')).status, 200);
  }
  eq((await a.P('send', { c, text: 'pic 21', img: PIC }, 'ua')).status, 429, 'the 21st photo in the minute is refused');
  eq((await a.P('send', { c, text: 'text is still allowed' }, 'ua')).status, 200, 'a text message is not a photo');
});

// ---- F03-001: a refused task card leaves no task row ----
await test('fix: a task card that is refused leaves no task row behind', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  const batch = a.DB.batch.bind(a.DB); let hit = 0;
  a.DB.batch = async list => { if (!hit && list.some(s => /INSERT INTO chat_msgs/.test(s.sql)) && list.some(s => /INSERT INTO chat_tasks/.test(s.sql))) {
    hit = 1; a.DB.raw.prepare("UPDATE chat_members SET gone = 99 WHERE chat = ? AND uid = 'ua'").run(c); } return batch(list); };
  const r = await a.P('task', { c, title: 'Write the report', to: 'ub' }, 'ua');
  a.DB.batch = batch;
  eq(hit, 1, 'the removal landed between the check and the save');
  eq(r.status, 404, 'the removed member is told the chat is not there');
  eq(n(a, 'SELECT COUNT(*) AS n FROM chat_tasks'), 0, 'no task row');
});

// ---- F03-002: the refusal text tells the cause ----
await test('fix: a task card refused for the per-minute limit does not say the chat has 200 open tasks', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub'), other = await a.open('ua', 'uc');
  for (let i = 0; i < 29; i++) eq((await a.P('send', { c, text: 'msg ' + i }, 'ua')).status, 200);
  const batch = a.DB.batch.bind(a.DB); let hit = 0;
  a.DB.batch = async list => { if (!hit && list.some(s => /INSERT INTO chat_tasks/.test(s.sql))) { hit = 1; await a.say(other, 'ua', 'filler that uses the last slot'); } return batch(list); };
  const r = await a.P('task', { c, title: 'Late card', to: 'ub' }, 'ua');
  a.DB.batch = batch;
  eq(hit, 1); eq(r.status, 429, 'refused');
  ok(/Too many messages/.test(r.body.error.message), 'the message names the per-minute limit: ' + r.body.error.message);
  eq(n(a, 'SELECT COUNT(*) AS n FROM chat_tasks'), 0, 'no task row');
});

// ---- F03-003: closing a poll counts toward the card change limit ----
await test('fix: closing a poll is limited like the other card changes', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  const p = await a.P('pollnew', { c, q: 'Lunch?', opts: ['Rice', 'Bread'] }, 'ua');
  eq(p.status, 200);
  a.DB.raw.prepare("INSERT INTO chat_c_rate (uid, win, n) VALUES ('ua', ?, 60)").run(Math.floor(Date.now() / 60000));
  eq((await a.P('pollclose', { id: p.body.msg.id }, 'ua')).status, 429, 'the minute is used up');
});

// ---- F02-003: the pin cap counts only the pins the pinner can see ----
await test('fix: pins of messages hidden from the pinner do not use up the pin cap', async () => {
  const a = await chatApp(), g = (await a.P('group', { name: 'Pins Team', members: ['ub', 'ux'] }, 'ua')).body.c;
  eq((await a.P('edit', { c: g, remove: ['ux'] }, 'ua')).status, 200);
  const old = []; for (let i = 1; i <= 5; i++) old.push(await a.say(g, 'ua', 'old ' + i)); // written while ux is away: hidden from ux once added again
  eq((await a.P('edit', { c: g, add: ['ux'] }, 'ua')).status, 200, 'added again without the earlier messages');
  for (const m of old) eq((await a.P('pin', { id: m.id, on: true }, 'ua')).status, 200, 'five pins by the creator');
  const fresh = await a.say(g, 'ua', 'new one');
  eq((await a.P('pin', { id: fresh.id, on: true }, 'ux')).status, 200, 'the admin who was added again can pin the visible message');
});

// ---- F02-004: a person who leaves takes their reactions with them ----
await test('fix: reactions of a person who leaves the group are removed', async () => {
  const a = await chatApp(), g = (await a.P('group', { name: 'React Team', members: ['ub'] }, 'ua')).body.c;
  const m = await a.say(g, 'ua', 'react to this');
  eq((await a.P('react', { id: m.id, e: REACT_A }, 'ub')).status, 200);
  eq((await a.P('leave', { c: g }, 'ub')).status, 200);
  eq(n(a, 'SELECT COUNT(*) AS n FROM chat_reacts WHERE uid = ?', 'ub'), 0, 'no reaction rows left for them');
  const rx = (await a.G('rx?c=' + g + '&from=' + m.id + '&to=' + m.id, 'ua')).body;
  eq((rx.r[m.id] || []).filter(x => x[1] === 'ub').length, 0, 'the rx answer does not show them');
});

// ---- F02-005: the pin flag must be a real boolean (or 0 / 1) ----
await test('fix: a pin flag given as text is refused and pins nothing', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub'), m = await a.say(c, 'ub', 'pin me?');
  for (const on of ['false', 'no', '0']) eq((await a.P('pin', { id: m.id, on }, 'ua')).status, 400, 'on=' + on);
  eq(n(a, 'SELECT COUNT(*) AS n FROM chat_pins'), 0, 'nothing pinned');
});

// ---- F02-006: the reaction limit is a sliding minute, not a clock minute ----
await test('fix: reactions just before and just after a minute boundary share one minute of limit', async () => {
  const realNow = Date.now, base = Math.floor(realNow() / 60000) * 60000 + 7200000;
  const a = await chatApp(), c = await a.open('ua', 'ub');
  try {
    Date.now = () => base + 1000;
    const m = await a.say(c, 'ub', 'react here');
    Date.now = () => base + 59000;
    for (let i = 0; i < 40; i++) eq((await a.P('react', { id: m.id, e: i % 2 ? REACT_A : REACT_B }, 'ua')).status, 200, 'reaction ' + i);
    Date.now = () => base + 61000;
    eq((await a.P('react', { id: m.id, e: REACT_A }, 'ua')).status, 429, 'the 41st within two seconds is refused');
  } finally { Date.now = realNow; }
});

// ---- F04-001: a refused edit does not change the owner of an announcement chat ----
await test('fix: an announcement edit that is refused leaves the owner as it was', async () => {
  const a = await chatApp(), c = (await a.P('dann', { name: 'News', members: ['ub', 'uc'] }, 'ux')).body.c;
  a.DB.raw.prepare("UPDATE chat_rooms SET by = 'ub' WHERE id = ?").run(c);
  const r = await a.P('edit', { c, remove: ['ub'], name: '<>' }, 'ux');
  eq(r.status, 400, 'the name is not accepted');
  eq(n(a, 'SELECT COUNT(*) AS n FROM chat_rooms WHERE id = ? AND by = ?', c, 'ub'), 1, 'the owner did not move');
});

// ---- F04-002: when the owner is paused, the group is looked after by someone else ----
await test('fix: a paused owner does not keep the only right to change the group', async () => {
  const a = await chatApp(), g = (await a.P('group', { name: 'Owner Team', members: ['ub', 'uc'] }, 'ua')).body.c;
  a.DB.raw.prepare("UPDATE docs SET data = json_set(data, '$.active', 0) WHERE col = 'ops' AND id = 'ua'").run();
  const r = await a.P('edit', { c: g, name: 'Renamed' }, 'ub');
  eq(r.status, 200, 'the next member can rename the group');
  ok(n(a, 'SELECT COUNT(*) AS n FROM chat_rooms WHERE id = ? AND by = ?', g, 'ua') === 0, 'the owner moved on');
});

// ---- F04-003: a removed person or a text "false" is not someone who can be chatted with ----
await test('fix: people who are removed or whose active flag is the text false cannot be chatted with', async () => {
  const a = await chatApp();
  a.seed('ops', 'ue', { name: 'Eshan Test', role: 'staff', active: 'false' });
  a.seed('ops', 'uf', { name: 'Farah Test', role: 'staff', removed: true });
  eq((await a.P('open', { to: 'ue' }, 'ua')).status, 400, 'text false');
  eq((await a.P('open', { to: 'uf' }, 'ua')).status, 400, 'removed');
});

// ---- F05-006: "stopped typing" is written even when the typing limit is used up ----
await test('fix: the stopped-typing note is written even when the typing limit is used up', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  for (let i = 0; i < 30; i++) await a.P('etyping', { c, on: true }, 'ua');
  await a.P('etyping', { c, on: false }, 'ua');
  eq(n(a, "SELECT COUNT(*) AS n FROM chat_e_typing WHERE chat = ? AND uid = 'ua' AND at = 0", c), 1, 'the stop is stored');
});

// ---- F05-010: a failed presence write is tried again on the next poll ----
await test('fix: a presence write that failed is tried again on the next poll', async () => {
  const a = await chatApp(); await a.open('ua', 'ub');
  const batch = a.DB.batch.bind(a.DB); let hit = 0;
  a.DB.batch = async list => { if (!hit && list.some(s => /INSERT INTO chat_e_pres/.test(s.sql))) { hit = 1; throw new Error('made-up failure'); } return batch(list); };
  await a.G('poll?since=0', 'ua');
  a.DB.batch = batch;
  eq(hit, 1);
  eq(n(a, "SELECT COUNT(*) AS n FROM chat_e_pres WHERE uid = 'ua'"), 0, 'not written by the failed poll');
  await a.G('poll?since=0', 'ua');
  eq(n(a, "SELECT COUNT(*) AS n FROM chat_e_pres WHERE uid = 'ua'"), 1, 'written by the next poll');
});

// ---- F06-003, F06-004: search ignores the number of spaces and the case of accented letters ----
await test('fix: message search finds text with extra spaces and accented capitals', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  await a.say(c, 'ub', 'Hello   big  world');
  await a.say(c, 'ub', 'CAFÉ NOIR tonight');
  const s1 = (await a.G('dsearch?q=' + encodeURIComponent('hello big world'), 'ua')).body;
  eq(s1.hits.length, 1, 'two spaces in the text, one in the query');
  const s2 = (await a.G('dsearch?q=' + encodeURIComponent('café noir'), 'ua')).body;
  eq(s2.hits.length, 1, 'accented capital in the text, small letter in the query');
  const s3 = (await a.G('dsearch?q=' + encodeURIComponent('CAFÉ NOIR'), 'ua')).body;
  eq(s3.hits.length, 1, 'accented capital in the query');
});

done();
