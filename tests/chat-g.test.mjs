// Team chat, bug hunt g: what the hunt found and fixed on the server side. Made-up data only.
// Run: node --no-warnings tests/chat-g.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
const b64 = s => Buffer.from(s, 'latin1').toString('base64');
const PDF = b64('%PDF-1.4\nmade-up test file\n%%EOF\n');
async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', in: 'va', chat: '' } });
  a.seed('roles', 'desk', { name: 'Desk', rights: { dashboard: 'v', in: 'va' } }); // saved before chat came: no entry for it, so chat is on
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'viewer' });
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'desk' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const group = async (me, name, members) => (await P('group', { name, members }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body, ev = b.ev || [];
    return { ...b, ev, chats: ev.filter(e => e.k === 'chat').map(e => e.chat), msgs: ev.filter(e => e.k === 'msg').map(e => e.m) }; };
  const chatOf = async (who, c) => (await poll(who)).chats.find(x => x.id === c);
  const setRole = (id, role) => a.DB.raw.prepare("UPDATE docs SET data = json_set(data, '$.role', ?) WHERE col = 'ops' AND id = ?").run(role, id);
  return { ...a, P, G, open, group, say, poll, chatOf, setRole };
}

await test('forward into a chat that has unread messages: they stay unread, and their sender does not see them as read', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub'), g = await a.group('ua', 'Desk', ['ub', 'uc']);
  const src = await a.say(g, 'ub', 'the list is ready');
  const m1 = await a.say(d, 'ua', 'unread one'), m2 = await a.say(d, 'ua', 'unread two');
  eq((await a.chatOf('ub', d)).unread, 2);
  const f = await a.P('fwd', { id: src.id, to: [d] }, 'ub'); eq(f.status, 200);
  const mine = await a.chatOf('ub', d);
  eq(mine.unread, 2, 'my unread count is as before the forward'); eq(mine.seen, 0, 'my read marker did not move');
  eq((await a.chatOf('ua', d)).members.find(x => x.id === 'ub').seen, 0, 'the other side does not see "read"');
  eq(mine.last.id, f.body.sent[0].id, 'the forwarded copy is the newest message');
  // reading for real still works, and a forward into a chat where everything is read moves the marker past my own copy (as a normal send does)
  eq((await a.P('read', { c: d, id: f.body.sent[0].id }, 'ub')).status, 200); eq((await a.chatOf('ub', d)).unread, 0);
  const f2 = await a.P('fwd', { id: src.id, to: [d] }, 'ub'); eq((await a.chatOf('ub', d)).seen, f2.body.sent[0].id, 'nothing unread: the marker follows my own message');
  // a deleted unread message does not hold the marker back
  const m3 = await a.say(d, 'ua', 'soon deleted'); await a.P('del', { id: m3.id }, 'ua');
  const f3 = await a.P('fwd', { id: src.id, to: [d] }, 'ub'); eq((await a.chatOf('ub', d)).seen, f3.body.sent[0].id);
  ok(m1.id < m2.id);
});

await test('a message carries the sending device’s own id (cid), so a device knows its own message when the answer to the send was lost', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  const v0 = (await a.poll('ua')).v;
  const r = await a.P('send', { c: d, text: 'weak signal', cid: 'mabcdefgh123' }, 'ua'); eq(r.body.msg.cid, 'mabcdefgh123', 'in the answer to the send');
  const plain = await a.say(d, 'ua', 'no device id'); eq('cid' in plain, false, 'a message sent without one has none');
  eq((await a.G('msgs?c=' + d, 'ua')).body.msgs.map(m => m.cid || ''), ['mabcdefgh123', ''], 'in a page of messages');
  eq((await a.poll('ua', v0, d)).msgs.map(m => m.cid || ''), ['mabcdefgh123', ''], 'in the news of the open chat');
  const again = await a.P('send', { c: d, text: 'weak signal', cid: 'mabcdefgh123' }, 'ua'); eq(again.body.msg.id, r.body.msg.id, 'sent again: the same message, not a second one');
  // a card (task) keeps its device id too
  const t = await a.P('task', { c: d, title: 'Count rack 4', to: 'ub', cid: 'mtask0000001' }, 'ua'); eq(t.body.msg.cid, 'mtask0000001');
  // a deleted message shows nothing but the fact
  await a.P('del', { id: r.body.msg.id }, 'ua'); const gone = (await a.G('msgs?c=' + d, 'ub')).body.msgs[0]; eq([gone.del, gone.t, gone.meta], [1, '', null]);
});

await test('search in messages: words on two lines are found as typed; the cut-out never splits an emoji', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  await a.say(d, 'ua', 'gate pass\nfor the truck\ttoday');
  const find = async q => (await a.G('dsearch?q=' + encodeURIComponent(q), 'ub')).body.hits;
  eq((await find('pass for')).length, 1, 'a line break between the words'); eq((await find('truck today')).length, 1, 'a tab between the words');
  eq((await find('Pass For The')).length, 1, 'capital letters as before'); eq((await find('pass  for')).length, 1, 'two spaces typed: looked for as one');
  eq((await find('passfor')).length, 0, 'no space typed: not found');
  eq((await find('gate pass'))[0].s, 'gate pass for the truck today', 'the cut-out is on one line');
  const lone = s => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);
  await a.say(d, 'ua', 'x😀' + 'y'.repeat(39) + 'needle one'); // the cut-out would start in the middle of the emoji
  await a.say(d, 'ua', 'needle two' + 'y'.repeat(75) + '😀 and more words after it'); // … and here it would end in the middle of it
  const hits = await find('needle'); eq(hits.length, 2);
  for (const h of hits) ok(!lone(h.s), 'half an emoji in ' + JSON.stringify(h.s));
  ok(hits.find(h => /needle one/.test(h.s)).s.startsWith('…😀y'), 'the whole emoji is kept at the start'); ok(/y😀…$/.test(hits.find(h => /needle two/.test(h.s)).s), 'the whole emoji is kept at the end');
  // special characters are looked for as they are (no pattern signs)
  await a.say(d, 'ua', '100% sure_thing <b>bold</b>');
  eq([(await find('100%')).length, (await find('%%')).length, (await find('e_t')).length, (await find('__')).length, (await find('<b>')).length], [1, 0, 1, 0, 1]);
});

await test('a member whose role lost the chat right is marked "off": "read by everyone" and message info do not wait for them', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub', 'uc', 'ud', 'ux']);
  const m = await a.say(g, 'ua', 'please read');
  const mem = async () => Object.fromEntries((await a.chatOf('ua', g)).members.map(x => [x.id, x]));
  let M = await mem(); eq(['ub', 'uc', 'ud', 'ux'].map(id => M[id].off), [undefined, undefined, undefined, undefined], 'all can read (a role without an entry for chat has it)');
  a.setRole('uc', 'nochat'); await a.say(g, 'ua', 'again'); // (the next change of the chat carries the members again)
  M = await mem(); eq(M.uc.off, 1, 'the member without the chat right'); eq([M.ub.off, M.ud.off, M.ux.off], [undefined, undefined, undefined]);
  eq((await a.G('poll?since=0', 'uc')).status, 403, 'that user cannot open chat at all');
  for (const id of ['ub', 'ud', 'ux']) await a.P('read', { c: g, id: m.id + 1 }, id);
  M = await mem(); ok(Object.values(M).filter(x => x.id !== 'ua' && !x.off).every(x => x.seen > m.id), 'everyone who can still read has read it');
  // an admin always has chat, whatever a role sheet says; a deleted role falls back to Staff (chat on); the right given back: not off
  a.setRole('uc', 'viewer'); a.DB.raw.prepare("UPDATE docs SET deleted = 1 WHERE col = 'roles' AND id = 'nochat'").run(); a.setRole('ub', 'nochat');
  await a.say(g, 'ua', 'third'); M = await mem(); eq([M.uc.off, M.ub.off, M.ux.off], [undefined, undefined, undefined]);
  eq((await a.G('poll?since=0', 'ub')).status, 200, 'the server agrees: that user has chat');
});

await test('no chat route answers with a server error (500) for wrong types, odd ids or an odd address', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub']), src = await a.say(g, 'ub', 'hello');
  const bad = [];
  for (const [path, body] of [['send', { c: g, text: 5 }], ['send', { c: {}, text: 'x' }], ['send', { c: g, kind: 'file', meta: 'x' }], ['send', { c: g, kind: 'file', meta: { name: {}, data: PDF } }], ['send', { c: g, kind: 'voice', meta: { data: PDF, dur: {}, mime: {} } }],
    ['send', { c: g, text: 'x', meta: { at: 'x' } }], ['send', { c: g, text: 'x', meta: { at: [5] } }], ['send', { c: g, text: 'x', re: {} }], ['send', { c: g, text: 'x', img: {} }], ['send', { c: g, kind: 'dlink', meta: { t: 'txn', id: {} } }], ['send', { c: g, kind: 'dlink', meta: { t: 'pc', id: {}, n: {} } }],
    ['send', { c: g, kind: 'dlink', meta: { t: 'sku', id: 'p1', s: {} } }], ['send', { c: g, kind: '__proto__' }], ['read', { c: g, id: {} }], ['read', { c: g }], ['del', { id: {} }], ['del', {}], ['open', { to: {} }], ['group', { name: {}, members: {} }], ['group', { name: 'x', members: [{}] }],
    ['edit', { c: g, add: 'x' }], ['edit', { c: g, name: {} }], ['edit', { c: g, remove: [null] }], ['leave', {}], ['react', { id: src.id, e: {} }], ['react', { id: [] }], ['pin', { id: {} }], ['pin', { id: src.id, on: {} }], ['fwd', { id: src.id, to: {} }], ['fwd', { id: src.id, to: [g], cid: {} }],
    ['task', { c: g, title: {}, to: {} }], ['task', { c: g, title: 'x', to: 'ub', due: {} }], ['task', { c: g, title: 'x', to: 'ub', re: {} }], ['taskset', { id: {}, do: {} }], ['pollnew', { c: g, q: {}, opts: {} }], ['pollnew', { c: g, q: 'q', opts: [{}, []] }], ['vote', { id: {}, opts: {} }], ['pollclose', {}],
    ['dann', { name: {}, members: {} }], ['dann', { name: 'n', everyone: 'yes', members: 'x' }], ['emute', { c: g, for: {} }], ['etyping', { c: [] }], ['etyping', {}], ['send', { c: g, text: 'x'.repeat(300000) }], ['toString', {}], ['constructor', {}]])
    for (const who of ['ux', 'ua', 'uc']) { const r = await a.P(path, body, who).catch(e => ({ status: 'threw ' + e.message })); if (!(r.status >= 200 && r.status < 500)) bad.push(who + ' POST ' + path + ' ' + JSON.stringify(body).slice(0, 60) + ' → ' + r.status); }
  for (const path of ['poll?since=-1', 'poll?since=1e9', 'poll?since=abc&c=%00', 'poll?since=99999999999999999999', 'msgs', 'msgs?c=' + g + '&before=-5', 'msgs?c=' + g + '&before=1.5', 'img/abc', 'img/0', 'img/99999999999999999999', 'file/', 'file/x', 'einfo', 'einfo/x', 'rx', 'rx?c=' + g + '&from=5&to=1',
    'rx?c=' + g + '&from=x', 'tasks?x=1', 'dsearch', 'dsearch?q=%25%25', 'dsearch?q=ab&before=x', 'people/x', 'nothing', '__proto__', 'constructor'])
    for (const who of ['ua', 'uc']) { const r = await a.G(path, who).catch(e => ({ status: 'threw ' + e.message })); if (!(r.status >= 200 && r.status < 500)) bad.push(who + ' GET ' + path + ' → ' + r.status); }
  eq(bad, [], 'answers that were not 2xx or 4xx');
  eq((await a.G('msgs?c=' + g, 'uc')).status, 404, 'not a member: not found'); eq((await a.G('msgs?c=' + g, 'ux')).status, 404, 'an admin who is not in the chat: not found');
});

done();
