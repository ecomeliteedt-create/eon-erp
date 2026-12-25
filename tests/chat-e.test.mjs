// Team chat, part e: message info (who has read), mute, presence and typing. Made-up data only.
// Run: node --no-warnings tests/chat-e.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
const realNow = Date.now; let skew = 0; Date.now = () => realNow() + skew; // the tests move the clock forward
const later = ms => { skew += ms; };
async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', in: 'va', chat: '' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'viewer' });
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'nochat' });
  a.seed('ops', 'ue', { name: 'Esha Test', role: 'staff' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const group = async (me, name, members) => (await P('group', { name, members }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body, ev = b.ev || [];
    return { ...b, chats: ev.filter(e => e.k === 'chat').map(e => e.chat), pres: ev.find(e => e.k === 'epres' && (e.typ.length || Object.keys(e.on).length)) || null, mute: ev.find(e => e.k === 'emute' && Object.keys(e.m).length) || null, presRaw: ev.find(e => e.k === 'epres') || null, muteRaw: ev.find(e => e.k === 'emute') || null }; }; // CT81 / CT116: the server now sends these notes empty too
  const n = sql => a.DB.raw.prepare(sql).get().n;
  return { ...a, P, G, open, group, say, poll, n };
}

await test('info: who has read my message, with the time, only for the sender', async () => {
  const a = await chatApp();
  const g = await a.group('ua', 'Packing', ['ub', 'uc']);
  const m1 = await a.say(g, 'ua', 'one'), m2 = await a.say(g, 'ua', 'two');
  let i = (await a.G('einfo/' + m1.id, 'ua')).body;
  eq(i.who, [{ id: 'ub', read: 0, at: 0 }, { id: 'uc', read: 0, at: 0 }], 'nobody has read it yet; the sender is not in the list');
  const t1 = Date.now(); eq((await a.P('read', { c: g, id: m1.id }, 'ub')).body.seen, m1.id, 'the read route answers as before');
  i = (await a.G('einfo/' + m1.id, 'ua')).body;
  eq(i.who.map(x => [x.id, x.read]), [['ub', 1], ['uc', 0]]); ok(i.who[0].at >= t1 && i.who[0].at <= Date.now(), 'read time of the member who read');
  eq((await a.G('einfo/' + m2.id, 'ua')).body.who.map(x => x.read), [0, 0], 'the second message is not read by that');
  later(5000); const t2 = Date.now(); await a.P('read', { c: g, id: m2.id }, 'ub');
  const w1 = (await a.G('einfo/' + m1.id, 'ua')).body.who[0], w2 = (await a.G('einfo/' + m2.id, 'ua')).body.who[0];
  eq([w1.read, w1.at], [1, 0], 'a message read before the last move: read, time not known (only the last move is kept)');
  ok(w2.read === 1 && w2.at >= t2, 'the newer message has the new time');
  await a.P('read', { c: g, id: m2.id }, 'ub'); eq((await a.G('einfo/' + m2.id, 'ua')).body.who[0].at, w2.at, 'reading again does not change the time');
  eq(a.n('SELECT COUNT(*) AS n FROM chat_e_seen'), 1, 'one small row per member and chat');
  // permissions
  eq((await a.G('einfo/' + m1.id, 'ub')).status, 403, 'a member who is not the sender');
  eq((await a.G('einfo/' + m1.id, 'ue')).status, 404, 'not in the chat: not found');
  eq((await a.G('einfo/' + m1.id, 'ux')).status, 404, 'an admin who is not in the chat: not found');
  eq((await a.G('einfo/' + m1.id, 'ud')).status, 403, 'no chat right');
  eq((await a.G('einfo/999999', 'ua')).status, 404); eq((await a.G('einfo/abc', 'ua')).status, 404); eq((await a.G('einfo', 'ua')).status, 404);
  await a.P('del', { id: m1.id }, 'ua'); eq((await a.G('einfo/' + m1.id, 'ua')).status, 404, 'a deleted message has no info');
  // someone who left is not listed; a read mark by a non-member writes nothing
  await a.P('leave', { c: g }, 'uc'); eq((await a.G('einfo/' + m2.id, 'ua')).body.who.map(x => x.id), ['ub']);
  eq((await a.P('read', { c: g, id: m2.id }, 'ue')).status, 404); eq((await a.P('read', { c: 'nope', id: 1 }, 'ue')).status, 404); eq(a.n('SELECT COUNT(*) AS n FROM chat_e_seen'), 1);
  // direct chat
  const d = await a.open('ua', 'ub'), m3 = await a.say(d, 'ua', 'hello');
  eq((await a.G('einfo/' + m3.id, 'ua')).body.who, [{ id: 'ub', read: 0, at: 0 }]);
  await a.P('read', { c: d, id: m3.id }, 'ub'); ok((await a.G('einfo/' + m3.id, 'ua')).body.who[0].at > 0, 'direct chat: read with time');
});

await test('mute: my own setting per chat, three lengths, expiry, limits', async () => {
  const a = await chatApp();
  const d = await a.open('ua', 'ub'); await a.say(d, 'ua', 'hi');
  eq((await a.poll('ub')).mute, null, 'nothing muted: no mute event');
  const t = Date.now(), r = await a.P('emute', { c: d, for: '8h' }, 'ub'); eq(r.status, 200);
  ok(Math.abs(r.body.until - (t + 8 * 3600000)) < 2000, '8 hours from now');
  let pb = await a.poll('ub'); eq(pb.mute.m, { [d]: r.body.until }, 'my devices hear of it'); eq(pb.chats[0].unread, 1, 'the unread count is still there');
  eq((await a.poll('ua')).mute, null, 'the other person does not see my mute');
  const w = await a.P('emute', { c: d, for: '1w' }, 'ub'); ok(Math.abs(w.body.until - (Date.now() + 7 * 86400000)) < 2000, '1 week');
  eq((await a.P('emute', { c: d, for: 'on' }, 'ub')).body.until, 0, 'until turned back on'); eq((await a.poll('ub')).mute.m, { [d]: 0 });
  const v = (await a.poll('ub')).v;
  eq((await a.P('emute', { c: d, for: 'off' }, 'ub')).body.until, -1); const off = await a.poll('ub', v);
  eq(off.chats.length, 1, 'the change reaches the device'); eq(off.mute, null, 'and the chat is no longer muted');
  eq((await a.P('emute', { c: d, for: 'off' }, 'ub')).body.until, -1); eq((await a.poll('ub', off.v)).chats.length, 0, 'turning off what is not muted changes nothing');
  // expiry
  await a.P('emute', { c: d, for: '8h' }, 'ub'); later(8 * 3600000 + 1000); eq((await a.poll('ub')).mute, null, 'after 8 hours it is over');
  // bad input, permissions
  for (const f of ['2h', '', null, 5, { a: 1 }, '__proto__']) eq((await a.P('emute', { c: d, for: f }, 'ub')).status, 400, 'bad length ' + JSON.stringify(f));
  eq((await a.P('emute', { c: d, for: '8h' }, 'uc')).status, 404, 'not in the chat');
  eq((await a.P('emute', { c: d, for: '8h' }, 'ux')).status, 404, 'an admin who is not in the chat');
  eq((await a.P('emute', { c: d, for: '8h' }, 'ud')).status, 403, 'no chat right');
  eq((await a.P('emute', { c: 'x', for: '8h' }, 'ub')).status, 404);
  // rate limit: 12 changes a minute
  later(61000); let last = 0; for (let i = 0; i < 14; i++) last = (await a.P('emute', { c: d, for: i % 2 ? 'on' : '8h' }, 'ub')).status;
  eq(last, 429, 'too many changes in a minute'); later(61000); eq((await a.P('emute', { c: d, for: 'on' }, 'ub')).status, 200, 'and fine again a minute later');
});

await test('mute: a message that mentions me is flagged (when the message carries mention data)', async () => {
  const a = await chatApp();
  const g = await a.group('ua', 'Team', ['ub', 'uc']); await a.P('emute', { c: g, for: 'on' }, 'ub');
  await a.say(g, 'ua', 'plain');
  eq((await a.poll('ub')).mute, { k: 'emute', m: { [g]: 0 }, at: {}, n: {} }, 'no mention data: nothing flagged'); // n: how many unread mentions (CT90)
  // a message as another feature would save it: user ids in meta.mentions
  const put = meta => { a.DB.raw.prepare("INSERT INTO chat_msgs (chat, uid, at, body, ver, kind, meta) VALUES (?, 'ua', ?, 'hey', (SELECT MAX(ver) + 1 FROM chat_rooms), 'text', ?)").run(g, Date.now(), JSON.stringify(meta));
    a.DB.raw.prepare('UPDATE chat_rooms SET ver = (SELECT MAX(ver) + 1 FROM chat_rooms), last = (SELECT MAX(id) FROM chat_msgs WHERE chat = ?1) WHERE id = ?1').run(g); return a.n('SELECT MAX(id) AS n FROM chat_msgs'); };
  put({ mentions: ['uc'] }); put({ note: 'ub' }); put({ mentions: 'ub' });
  eq((await a.poll('ub')).mute.at, {}, 'a mention of someone else, or my id elsewhere in meta, is not a mention of me');
  const id = put({ mentions: ['uc', 'ub'] });
  eq((await a.poll('ub')).mute.at, { [g]: id }, 'flagged with the message id');
  const id2 = put({ mentions: [{ id: 'ub' }] }); eq((await a.poll('ub')).mute.at, { [g]: id2 }, 'also as a list of { id }');
  eq((await a.poll('uc')).mute, null, 'a member who has not muted gets no mute event');
  await a.P('read', { c: g, id: id2 }, 'ub'); eq((await a.poll('ub')).mute.at, {}, 'read: no longer flagged');
});

await test('presence: online and last seen, only for people who share a chat, one write a minute', async () => {
  const a = await chatApp();
  const d = await a.open('ua', 'ub');
  const pa0 = await a.poll('ua'); eq(pa0.pres, null, 'nobody else has been here yet: nothing to say');
  eq(a.n('SELECT COUNT(*) AS n FROM chat_e_pres'), 1);
  const t = Date.now(); await a.poll('ub'); await a.poll('uc'); await a.poll('ue');
  let pa = await a.poll('ua', pa0.v);
  ok(pa.pres && Math.abs(pa.pres.now - Date.now()) < 2000, 'the server time comes along'); eq(Object.keys(pa.pres.on), ['ub'], 'only the person I share a chat with');
  ok(pa.pres.on.ub >= t, 'with the time they were last active');
  eq((await a.poll('uc')).pres, null, 'a user who shares no chat sees nobody'); eq((await a.poll('ue')).pres, null);
  const pb = await a.poll('ub'); eq(Object.keys(pb.pres.on), ['ua'], 'and the other way round');
  // one write a minute
  const at0 = a.n("SELECT at AS n FROM chat_e_pres WHERE uid = 'ub'");
  for (let i = 0; i < 5; i++) { later(4000); await a.poll('ub', pb.v); }
  eq(a.n("SELECT at AS n FROM chat_e_pres WHERE uid = 'ub'"), at0, 'asking every 4 s does not write again');
  later(45000); await a.poll('ub', pb.v); ok(a.n("SELECT at AS n FROM chat_e_pres WHERE uid = 'ub'") > at0, 'after a minute it does');
  // a user who stops asking drops out of the "recent" list, and a first ask still gets the last time (for "last seen")
  later(200000); const idle = await a.poll('ua', pa.v); eq(idle.pres, null, 'nothing recent: no event');
  const first = await a.poll('ua'); ok(first.pres.on.ub > 0 && first.pres.now - first.pres.on.ub > 120000, 'last seen time on a first ask');
  // no chat right: no presence is written for them, and they get nothing
  eq((await a.G('poll', 'ud')).status, 403); eq(a.n("SELECT COUNT(*) AS n FROM chat_e_pres WHERE uid = 'ud'"), 0, 'never noted, so never online');
  // the chat right is taken away from someone who was online: no new note, so they age out
  a.seed('roles', 'staff', { name: 'Staff', rights: { dashboard: 'v', chat: '' } });
  eq((await a.G('poll', 'ub')).status, 403);
  // someone who left a group is no longer told about its members
  const b = await chatApp(), g = await b.group('ua', 'Team', ['ub', 'uc']);
  await b.poll('ua'); await b.poll('ub'); eq(Object.keys((await b.poll('uc')).pres.on).sort(), ['ua', 'ub']);
  await b.P('leave', { c: g }, 'uc'); later(61000); await b.poll('ua'); await b.poll('ub');
  eq((await b.poll('uc')).pres, null, 'after leaving: nothing about them'); ok(!Object.keys(((await b.poll('ua')).pres || { on: {} }).on).includes('uc'), 'and they are not shown to the group');
});

await test('typing: shown to the other members of that chat only, expires by itself', async () => {
  const a = await chatApp();
  const d = await a.open('ua', 'ub'), g = await a.group('ua', 'Team', ['ub', 'uc']), v = (await a.poll('ub')).v;
  eq((await a.P('etyping', { c: d }, 'ua')).status, 200);
  let pb = await a.poll('ub', v); eq(pb.pres.typ.map(x => [x[0], x[1]]), [[d, 'ua']], 'the other person sees it, on a poll with nothing else new');
  eq(((await a.poll('uc')).pres || { typ: [] }).typ, [], 'a member of another chat with the typist does not');
  eq(((await a.poll('ua')).pres || { typ: [] }).typ, [], 'the typist is not told about themselves');
  eq((await a.poll('ue')).pres, null, 'someone who shares no chat gets nothing');
  // not written on every call
  const at0 = a.n("SELECT at AS n FROM chat_e_typing WHERE uid = 'ua'"); later(500); await a.P('etyping', { c: d }, 'ua'); await a.P('etyping', { c: d }, 'ua');
  eq(a.n("SELECT at AS n FROM chat_e_typing WHERE uid = 'ua'"), at0, 'again within 2 s: no write');
  later(2500); await a.P('etyping', { c: d }, 'ua'); ok(a.n("SELECT at AS n FROM chat_e_typing WHERE uid = 'ua'") > at0, 'later: one write'); eq(a.n('SELECT COUNT(*) AS n FROM chat_e_typing'), 1, 'one row per member and chat');
  // expires by itself
  later(7000); eq(((await a.poll('ub', v)).pres || { typ: [] }).typ, [], 'gone 6 s after the last key');
  // "stopped" clears it at once
  await a.P('etyping', { c: g }, 'ua'); eq((await a.poll('uc')).pres.typ.map(x => x[1]), ['ua']); eq((await a.poll('ub')).pres.typ.map(x => x[0]), [g]);
  await a.P('etyping', { c: g, on: false }, 'ua'); eq(((await a.poll('uc')).pres || { typ: [] }).typ, []);
  // permissions; typing gives the chat no new change number (nobody reloads anything for it)
  const top = a.n('SELECT MAX(ver) AS n FROM chat_rooms');
  eq((await a.P('etyping', { c: d }, 'uc')).status, 404, 'not in the chat'); eq((await a.P('etyping', { c: d }, 'ux')).status, 404, 'an admin who is not in the chat');
  eq((await a.P('etyping', { c: d }, 'ud')).status, 403, 'no chat right'); eq((await a.P('etyping', { c: 'zz' }, 'ua')).status, 404); eq((await a.P('etyping', {}, 'ua')).status, 404);
  later(3000); await a.P('etyping', { c: g }, 'uc'); eq(a.n('SELECT MAX(ver) AS n FROM chat_rooms'), top);
  // a typist who then leaves the group is not shown
  eq((await a.poll('ua')).pres.typ.map(x => x[1]), ['uc']); await a.P('leave', { c: g }, 'uc'); eq(((await a.poll('ua')).pres || { typ: [] }).typ, []);
});

await test('the poll still works when the part-e tables are missing', async () => {
  const a = await chatApp();
  const d = await a.open('ua', 'ub'), m = await a.say(d, 'ua', 'hi');
  for (const t of ['chat_e_seen', 'chat_e_mute', 'chat_e_pres', 'chat_e_typing']) a.DB.raw.exec('DROP TABLE ' + t);
  const pb = await a.poll('ub'); eq(pb.chats.length, 1); eq(pb.chats[0].unread, 1);
  eq((await a.P('read', { c: d, id: m.id }, 'ub')).body.seen, m.id, 'the read mark is still saved');
});
done();
