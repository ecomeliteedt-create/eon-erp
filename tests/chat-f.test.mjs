// Team chat: tests for the bugs found and fixed on the base (group f). Made-up data only. Run: node --no-warnings tests/chat-f.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
const PIC = 'data:image/jpeg;base64,/9j/4AAA' + 'A'.repeat(392); // made-up picture that starts with the JPEG signature (CT2)
async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', in: 'va', chat: '' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' }); // batch 2: chat fixtures use staff (a view-only role has no chat write right, see batch2-server.test.mjs)
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'nochat' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body, ev = b.ev || [];
    return { ...b, chats: ev.filter(e => e.k === 'chat' || e.k === 'gone').map(e => e.k === 'gone' ? { id: e.c, gone: true } : e.chat), msgs: ev.filter(e => e.k === 'msg').map(e => e.m) }; };
  return { ...a, P, G, open, say, poll };
}
const n = (a, sql, ...args) => a.DB.raw.prepare(sql).get(...args).n;


await test('chat f: an address that is a built-in object name answers "not found", not a server error', async () => {
  const a = await chatApp();
  for (const p of ['constructor', 'toString', 'valueOf', '__proto__', 'hasOwnProperty']) {
    eq((await a.P(p, { c: 'x' }, 'ua')).status, 404, 'POST chat/' + p);
    eq((await a.G(p, 'ua')).status, 404, 'GET chat/' + p);
  }
});

await test('chat f: the same message sent twice at the same moment is posted once', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  const r = await Promise.all([1, 2, 3].map(() => a.P('send', { c, text: 'once only', cid: 'cid-same-0001' }, 'ua')));
  eq(r.map(x => x.status), [200, 200, 200], 'every try gets an answer');
  eq(n(a, "SELECT COUNT(*) AS n FROM chat_msgs WHERE chat = ?", c), 1, 'one message in the chat');
  eq(new Set(r.map(x => x.body.msg.id)).size, 1, 'and every try is told the same message');
  eq((await a.poll('ub')).chats[0].unread, 1, 'one unread for the other person');
  // with a photo: one photo, on the right message
  const p = await Promise.all([1, 2].map(() => a.P('send', { c, text: 'pic', img: PIC, cid: 'cid-same-0002' }, 'ua')));
  eq(p.map(x => x.status), [200, 200]); eq(n(a, 'SELECT COUNT(*) AS n FROM chat_imgs'), 1, 'one photo');
  eq((await a.G('img/' + p[0].body.msg.id, 'ub')).body.img, PIC);
  // another user with the same device id is another message
  eq((await a.P('send', { c, text: 'mine', cid: 'cid-same-0001' }, 'ub')).body.msg.u, 'ub');
  eq(n(a, "SELECT COUNT(*) AS n FROM chat_msgs WHERE chat = ?", c), 3);
});

await test('chat f: a member removed while their message is on its way does not post into the group', async () => {
  const a = await chatApp();
  const g = (await a.P('group', { name: 'Race Team', members: ['ub', 'uc'] }, 'ua')).body.c;
  await a.say(g, 'ub', 'before');
  // the removal lands between the membership check and the save of ub's message
  const batch = a.DB.batch.bind(a.DB); let hit = 0;
  a.DB.batch = async list => { if (!hit && list.some(s => /INSERT INTO chat_msgs/.test(s.sql))) { hit = 1; a.DB.raw.prepare("UPDATE chat_members SET gone = 99 WHERE chat = ? AND uid = 'ub'").run(g); } return batch(list); };
  const r = await a.P('send', { c: g, text: 'after I was removed', img: PIC }, 'ub');
  a.DB.batch = batch;
  eq(hit, 1); eq(r.status, 404, 'the removed member is told the chat is not there');
  eq(n(a, "SELECT COUNT(*) AS n FROM chat_msgs WHERE chat = ?", g), 1, 'nothing was posted');
  eq(n(a, 'SELECT COUNT(*) AS n FROM chat_imgs'), 0, 'and no photo was kept');
  eq((await a.poll('ua')).chats[0].last.t, 'before');
});

await test('chat f: the per-minute limits hold when many messages are sent at the same moment', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  const r = await Promise.all(Array.from({ length: 45 }, (_, i) => a.P('send', { c, text: 'burst ' + i }, 'ua')));
  eq(r.filter(x => x.status === 200).length, 30, '30 messages a minute, not more');
  eq(r.filter(x => x.status === 429).length, 15, 'the rest are told to wait');
  eq(n(a, "SELECT COUNT(*) AS n FROM chat_msgs WHERE uid = 'ua'"), 30);
  const p = await Promise.all(Array.from({ length: 24 }, () => a.P('send', { c, img: PIC }, 'ub'))); // med-d F17-004: 20 photos a minute (a 10-photo batch and a second one fit)
  eq(p.filter(x => x.status === 200).length, 20, '20 photos a minute'); eq(p.filter(x => x.status === 429).length, 4);
  eq(n(a, 'SELECT COUNT(*) AS n FROM chat_imgs'), 20);
  eq((await a.P('send', { c, text: 'text still goes' }, 'ub')).status, 200, 'the photo limit does not stop a text');
  a.DB.raw.prepare("UPDATE chat_msgs SET at = at - 61000").run();
  eq((await a.P('send', { c, text: 'a minute later' }, 'ua')).status, 200);
});

await test('chat f: making groups is rate limited', async () => {
  const a = await chatApp(), st = [];
  for (let i = 0; i < 13; i++) st.push((await a.P('group', { name: 'Flood ' + i, members: ['ub', 'uc'] }, 'ua')).status);
  eq(st.join(), [...Array(10).fill(200), 429, 429, 429].join(), '10 new groups a minute');
  eq((await a.poll('ub')).chats.length, 10, 'the others are not flooded');
  eq((await a.P('group', { name: 'Mine', members: ['ua'] }, 'ub')).status, 200, 'another user is not held back');
  for (const g of (await a.poll('ua')).chats) await a.P('leave', { c: g.id }, 'ua');
  eq((await a.P('group', { name: 'Again', members: ['ub'] }, 'ua')).status, 429, 'leaving the groups does not reset the limit');
  a.DB.raw.prepare("UPDATE chat_rate SET slot = slot - 2").run(); // a minute later: the per-minute counter moves on (CT74)
  eq((await a.P('group', { name: 'Later', members: ['ub'] }, 'ua')).status, 200, 'a minute later it works again');
});

await test('chat f: when the group\'s maker leaves, a user who was deleted or paused does not become its keeper', async () => {
  const a = await chatApp();
  a.seed('ops', 'up', { name: 'Paused Test', role: 'staff' }); a.seed('ops', 'uq', { name: 'Deleted Test', role: 'staff' });
  const g = (await a.P('group', { name: 'Heir Team', members: ['up', 'uq'] }, 'ua')).body.c;
  a.DB.raw.prepare("UPDATE chat_members SET at = at - 5 WHERE chat = ? AND uid IN ('up', 'uq')").run(g); // the two oldest members after the maker
  eq((await a.P('edit', { c: g, add: ['ub', 'uc'] }, 'ua')).status, 200);
  a.DB.raw.prepare("UPDATE docs SET data = json_set(data, '$.active', json('false')) WHERE col = 'ops' AND id = 'up'").run();
  a.DB.raw.prepare("UPDATE docs SET deleted = 1 WHERE col = 'ops' AND id = 'uq'").run();
  eq((await a.P('leave', { c: g }, 'ua')).status, 200);
  const by = (await a.poll('ub')).chats[0].by;
  ok(by === 'ub' || by === 'uc', 'a user who can still sign in looks after the group, got ' + by);
  eq((await a.P('edit', { c: g, name: 'Heir Team 2' }, by)).status, 200, 'and can change it');
  // only paused or deleted users are left besides the one leaving: the group keeps a keeper all the same
  const h = (await a.P('group', { name: 'Old Team', members: ['ub'] }, 'uc')).body.c;
  a.DB.raw.prepare("UPDATE docs SET deleted = 1 WHERE col = 'ops' AND id = 'ub'").run();
  eq((await a.P('leave', { c: h }, 'uc')).status, 200);
  eq(a.DB.raw.prepare('SELECT by FROM chat_rooms WHERE id = ?').get(h).by, 'ub');
});

await test('chat f: a deleted or paused member is marked, so "read by everyone" does not wait for them', async () => {
  const a = await chatApp();
  a.seed('ops', 'up', { name: 'Paused Test', role: 'staff' }); a.seed('ops', 'uq', { name: 'Deleted Test', role: 'staff' });
  const g = (await a.P('group', { name: 'Tick Team', members: ['ub', 'up', 'uq'] }, 'ua')).body.c;
  a.DB.raw.prepare("UPDATE docs SET data = json_set(data, '$.active', json('false')) WHERE col = 'ops' AND id = 'up'").run();
  a.DB.raw.prepare("UPDATE docs SET deleted = 1 WHERE col = 'ops' AND id = 'uq'").run();
  const m = await a.say(g, 'ua', 'did you all see this?');
  await a.P('read', { c: g, id: m.id }, 'ub');
  const mem = (await a.poll('ua')).chats[0].members, by = id => mem.find(x => x.id === id);
  eq([by('ub').off, by('ua').off], [undefined, undefined], 'active members are not marked');
  eq([by('up').off, by('uq').off], [1, 1], 'the paused and the deleted user are marked');
  eq(by('up').name, 'Paused Test'); eq(by('uq').name, 'Former user');
  ok(mem.filter(x => x.id !== 'ua' && !x.off).every(x => x.seen >= m.id), 'everyone who can still read has read it');
});
done();
