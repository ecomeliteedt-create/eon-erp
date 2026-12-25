// Team chat, part h: earlier messages hidden from a person who is added to a group (again). Made-up data only.
// Run: node --no-warnings tests/chat-h.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

const b64 = s => Buffer.from(s, 'latin1').toString('base64');
const PDF = b64('%PDF-1.4\nmade-up test file\n%%EOF\n'), WEBM = b64('\x1a\x45\xdf\xa3' + 'x'.repeat(200)), PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const NOID = 987654; // a message id that does not exist

async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ue', { name: 'Esha Test', role: 'staff' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  a.seed('products', 'p1', { name: 'Test Shirt', code: 'TS100', sizes: ['M', 'L'], sale: 499 });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const group = async (me, members, name = 'Packing Team') => (await P('group', { name, members }, me)).body.c;
  const sent = r => { if (r.status !== 200) throw new Error('send failed: ' + JSON.stringify(r.body)); return r.body.msg; };
  const say = async (c, who, text, x = {}) => sent(await P('send', { c, text, ...x }, who));
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body, ev = b.ev || [];
    return { ...b, ev, chats: ev.filter(e => e.k === 'chat').map(e => e.chat), msgs: ev.filter(e => e.k === 'msg').map(e => e.m), cmsg: ev.filter(e => e.k === 'cmsg').map(e => e.m), bx: ev.filter(e => e.k === 'bx'), brx: ev.find(e => e.k === 'brx') || null, tasks: ev.find(e => e.k === 'tasks') || null, mute: ev.find(e => e.k === 'emute' && Object.keys(e.m).length) || null }; };
  const all = async (c, who) => { const out = []; let before = 0; for (let i = 0; i < 50; i++) { const r = await G('msgs?c=' + c + (before ? '&before=' + before : ''), who); if (r.status !== 200) return null; out.unshift(...r.body.msgs); if (!r.body.more || !r.body.msgs.length) break; before = r.body.msgs[0].id; } return out; };
  const raw = async (id, who) => { const r = await a.mod.onRequest({ request: new Request('http://localhost/api/chat/file/' + id, { headers: { 'x-dev-user': who } }), env: a.env, waitUntil() {} }); return { status: r.status, body: r.status === 200 ? Buffer.from(await r.arrayBuffer()).toString('latin1') : await r.json() }; };
  const age = () => { a.DB.raw.exec('UPDATE chat_msgs SET at = at - 200000; DELETE FROM chat_rate; DELETE FROM chat_c_rate'); }; // the per-minute limits are not what is tested here
  const gaps = (c, uid) => a.DB.raw.prepare('SELECT a, b FROM chat_h_gap WHERE chat = ? AND uid = ? ORDER BY a').all(c, uid).map(r => [r.a, r.b]);
  return { ...a, P, G, group, say, sent, poll, all, raw, age, gaps };
}
const OPEN = 9007199254740991;
// The same answer, status and body, as a message id that does not exist gets.
const same = (got, want, what) => { eq(got.status, want.status, what + ': status'); eq(got.body, want.body, what + ': body'); };

/* A group of Asha (who made it), Bala and Chitra. Chitra goes out (how = 'leave': herself; 'remove': Asha removes her), one message of every kind
   is written while she is away, and Asha adds her again (hist = the tick box). Returns the ids: before (visible), gap, after. */
async function world(how, hist) {
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']), g2 = await a.group('uc', ['ub'], 'Side Room');
  const B = {}, H = {}, A = {};
  B.text = (await a.say(g, 'ua', 'old one: the rack list')).id;
  B.mine = (await a.say(g, 'uc', 'old two: written by Chitra')).id;
  B.photo = (await a.say(g, 'ub', 'old photo', { img: PNG })).id;
  B.task = a.sent(await a.P('task', { c: g, title: 'Old task for Chitra', to: 'uc' }, 'ua')).id;
  B.poll = a.sent(await a.P('pollnew', { c: g, q: 'Old question?', opts: ['Yes', 'No'] }, 'ua')).id;
  await a.P('read', { c: g, id: B.poll }, 'uc'); a.age();
  eq((how === 'leave' ? await a.P('leave', { c: g }, 'uc') : await a.P('edit', { c: g, remove: ['uc'] }, 'ua')).status, 200);
  eq(a.gaps(g, 'uc'), [[B.poll, OPEN]], 'leaving notes the newest message of that moment');
  // ---- while Chitra is away ----
  H.text = (await a.say(g, 'ua', 'SECRET alpha plain text')).id;
  H.photo = (await a.say(g, 'ub', 'SECRET photo caption', { img: PNG })).id;
  H.file = a.sent(await a.P('send', { c: g, kind: 'file', text: 'SECRET file caption', meta: { name: 'SECRET-prices.pdf', data: PDF } }, 'ua')).id;
  H.voice = a.sent(await a.P('send', { c: g, kind: 'voice', meta: { data: WEBM, dur: 4, mime: 'audio/webm' } }, 'ub')).id;
  H.task = a.sent(await a.P('task', { c: g, title: 'SECRET task count rack', to: 'ub' }, 'ua')).id;
  H.poll = a.sent(await a.P('pollnew', { c: g, q: 'SECRET question?', opts: ['SECRET-opt-1', 'SECRET-opt-2'] }, 'ua')).id;
  eq((await a.P('vote', { id: H.poll, opts: [1] }, 'ub')).status, 200);
  H.link = a.sent(await a.P('send', { c: g, kind: 'dlink', meta: { t: 'sku', id: 'p1', s: 'M' } }, 'ua')).id; // its text is 'SKU TS100_M'
  H.pin = (await a.say(g, 'ua', 'SECRET pinned notice')).id; eq((await a.P('pin', { id: H.pin }, 'ua')).status, 200);
  eq((await a.P('react', { id: H.text, e: '👍' }, 'ub')).status, 200);
  H.reply = (await a.say(g, 'ub', 'SECRET reply to an old message', { re: B.text })).id;
  H.all = (await a.say(g, 'ua', 'SECRET for @all', { meta: { all: 1 } })).id;
  eq((await a.P('send', { c: g, text: 'x', meta: { at: ['uc'] } }, 'ua')).status, 400, 'someone who is away cannot be mentioned');
  H.at = (await a.say(g, 'ub', 'SECRET for @Chitra Test')).id; // a mention of her that the API would not make: written straight into the table
  a.DB.raw.prepare('UPDATE chat_msgs SET meta = ? WHERE id = ?').run(JSON.stringify({ at: ['uc'] }), H.at);
  H.fwd = a.sent(await a.P('pollnew', { c: g, q: 'SECRET last card?', opts: ['a', 'b'] }, 'ub')).id; // the chat's newest message when she is added again
  a.age();
  eq(await a.all(g, 'uc'), null, 'away: nothing can be read');
  // ---- added again ----
  eq((await a.P('edit', { c: g, add: ['uc'], ...(hist == null ? {} : { hist }) }, 'ua')).status, 200);
  return { a, g, g2, B, H, A, hid: Object.values(H) };
}
async function after(w) {
  const { a, g, A, B, H } = w;
  A.text = (await a.say(g, 'ua', 'new one: welcome back')).id;
  A.onHidden = (await a.say(g, 'ub', 'new two: an answer', { re: H.text })).id; // a visible message that answers a hidden one
  A.onOld = (await a.say(g, 'ub', 'new three: about the rack list', { re: B.text })).id;
  a.age();
}

for (const how of ['leave', 'remove']) await test(`added again, box not ticked (${how}): the messages written while away do not exist for her, on any route`, async () => {
  const w = await world(how, undefined), { a, g, g2, B, H, A, hid } = w, last = H.fwd;
  eq(a.gaps(g, 'uc'), [[B.poll, last]], 'the row is closed at the newest message of the moment she is added');
  const leak = (x, what) => { const s = JSON.stringify(x); ok(!/SECRET|TS100/.test(s), what + ': no text of a hidden message'); return s; };
  const noIds = (ids, what) => ok(!ids.some(i => hid.includes(+i)), what + ': no id of a hidden message');
  // right after being added: the list line shows the last message she can see, nothing unread
  let p = await a.poll('uc'); let line = p.chats.find(c => c.id === g);
  eq(line.last.id, B.poll, 'list preview: the newest message she can see'); eq(line.unread, 0, 'nothing unread'); leak(p, 'first poll');
  eq((await a.all(g, 'uc')).map(m => m.id), Object.values(B), 'messages: only those from before she left');
  await after(w);
  // 1. message list, all pages
  const mine = await a.all(g, 'uc'); eq(mine.map(m => m.id), [...Object.values(B), A.text, A.onHidden, A.onOld], 'before + after, in order'); leak(mine, 'message list');
  eq((await a.G('msgs?c=' + g + '&before=' + H.pin, 'uc')).body.msgs.map(m => m.id), Object.values(B), 'an older page asked from inside the gap');
  // a visible message that answers a hidden one carries no quote; one that answers an old one does
  eq(mine.find(m => m.id === A.onHidden).re, null, 'reply to a hidden message: no quote'); eq(mine.find(m => m.id === A.onOld).re.id, B.text, 'reply to a visible message: quoted');
  const bala = await a.all(g, 'ub'); eq(bala.length, Object.values(B).length + hid.length + 3, 'another member still sees everything');
  eq(bala.find(m => m.id === A.onHidden).re.t, 'SECRET alpha plain text', 'and the quote'); eq((await a.all(g, 'ua')).length, bala.length);
  // 2. the poll: list preview, unread count, pins, mentions, reactions, tasks
  p = await a.poll('uc'); line = p.chats.find(c => c.id === g); leak(p, 'poll from zero');
  eq(line.last.id, A.onOld); eq(line.unread, 3, 'unread: only the messages after she was added');
  eq(p.bx.filter(e => e.c === g), [], 'no pin and no mention of the hidden messages'); eq(p.tasks.n, 1, 'her open tasks: the old one only');
  const pb = await a.poll('ub'); eq(pb.bx.find(e => e.c === g).pins.map(x => x.id), [H.pin], 'the others still have the pin');
  // 3. everything that starts from a message id answers as for an id that does not exist
  for (const [k, id] of Object.entries(H)) {
    same(await a.G('img/' + id, 'uc'), await a.G('img/' + NOID, 'uc'), 'photo of ' + k);
    same(await a.raw(id, 'uc'), await a.raw(NOID, 'uc'), 'file of ' + k);
    same(await a.G('einfo/' + id, 'uc'), await a.G('einfo/' + NOID, 'uc'), 'info of ' + k);
    same(await a.P('react', { id, e: '👍' }, 'uc'), await a.P('react', { id: NOID, e: '👍' }, 'uc'), 'react to ' + k);
    same(await a.P('pin', { id }, 'uc'), await a.P('pin', { id: NOID }, 'uc'), 'pin ' + k);
    same(await a.P('pin', { id, on: false }, 'uc'), await a.P('pin', { id: NOID, on: false }, 'uc'), 'unpin ' + k);
    same(await a.P('fwd', { id, to: [g2] }, 'uc'), await a.P('fwd', { id: NOID, to: [g2] }, 'uc'), 'forward ' + k);
    same(await a.P('del', { id }, 'uc'), await a.P('del', { id: NOID }, 'uc'), 'delete ' + k);
    same(await a.P('taskset', { id, do: 'done' }, 'uc'), await a.P('taskset', { id: NOID, do: 'done' }, 'uc'), 'task change on ' + k);
    same(await a.P('vote', { id, opts: [0] }, 'uc'), await a.P('vote', { id: NOID, opts: [0] }, 'uc'), 'vote on ' + k);
    same(await a.P('pollclose', { id }, 'uc'), await a.P('pollclose', { id: NOID }, 'uc'), 'close poll ' + k);
    same(await a.P('send', { c: g, text: 'answer', re: id }, 'uc'), await a.P('send', { c: g, text: 'answer', re: NOID }, 'uc'), 'reply to ' + k);
    same(await a.P('task', { c: g, title: 'From a message', to: 'uc', re: id }, 'uc'), await a.P('task', { c: g, title: 'From a message', to: 'uc', re: NOID }, 'uc'), 'make a task from ' + k);
    same(await a.P('send', { c: g, kind: 'file', meta: { name: 'a.pdf', data: PDF }, re: id }, 'uc'), await a.P('send', { c: g, kind: 'file', meta: { name: 'a.pdf', data: PDF }, re: NOID }, 'uc'), 'file in reply to ' + k);
  }
  eq((await a.G('img/' + NOID, 'uc')).status, 404); eq((await a.P('react', { id: NOID, e: '👍' }, 'uc')).status, 404); eq((await a.P('fwd', { id: NOID, to: [g2] }, 'uc')).status, 404);
  eq((await a.all(g2, 'uc')).length, 0, 'nothing was forwarded'); eq((await a.all(g, 'uc')).length, mine.length, 'nothing was posted by the refused replies');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_reacts WHERE uid = ?').get('uc').n, 0, 'no reaction was saved');
  // the same routes work on what she can see, and for the others on the hidden ones
  eq((await a.G('img/' + B.photo, 'uc')).status, 200); eq((await a.G('img/' + H.photo, 'ub')).status, 200); eq((await a.raw(H.file, 'ub')).status, 200); eq((await a.raw(H.voice, 'ua')).status, 200);
  eq((await a.P('react', { id: B.text, e: '👍' }, 'uc')).status, 200); eq((await a.P('vote', { id: B.poll, opts: [0] }, 'uc')).status, 200); eq((await a.P('taskset', { id: B.task, do: 'done' }, 'uc')).status, 200);
  eq((await a.P('fwd', { id: A.text, to: [g2] }, 'uc')).status, 200); eq((await a.P('send', { c: g, text: 'answer', re: A.text }, 'uc')).status, 200);
  // 4. reactions of a range, the task list, search, who has read
  const rx = (await a.G('rx?c=' + g + '&from=0&to=' + (A.onOld + 50), 'uc')).body.r; noIds(Object.keys(rx), 'reactions'); eq(Object.keys(rx), [String(B.text)]);
  ok(Object.keys((await a.G('rx?c=' + g + '&from=0&to=' + (A.onOld + 50), 'ub')).body.r).includes(String(H.text)), 'the others get the reaction');
  const tl = (await a.G('tasks', 'uc')).body.tasks; leak(tl, 'task list'); eq(tl.map(t => t.id), [B.task]);
  a.DB.raw.prepare("UPDATE chat_tasks SET to_uid = 'uc' WHERE msg = ?").run(H.task); // a hidden card that is for her all the same (the API refuses to make this, below)
  eq((await a.G('tasks', 'uc')).body.tasks.map(t => t.id), [B.task], 'task list: a task whose card is hidden is not there'); eq((await a.poll('uc')).tasks.n, 0, 'and is not counted');
  a.DB.raw.prepare("UPDATE chat_tasks SET to_uid = 'ub' WHERE msg = ?").run(H.task);
  for (const q of ['secret', 'ts100', 'prices', 'question']) eq((await a.G('dsearch?q=' + q, 'uc')).body.hits.filter(h => h.c === g && !/^Old/.test(h.s)).length, 0, 'search "' + q + '"');
  ok((await a.G('dsearch?q=secret', 'ub')).body.hits.length >= 8, 'the others find them'); eq((await a.G('dsearch?q=welcome', 'uc')).body.hits.filter(h => h.c === g).map(h => h.id), [A.text], 'she finds a new one');
  eq((await a.G('einfo/' + H.text, 'ua')).body.who.map(x => x.id), ['ub'], 'who has read a hidden message: she is not listed (she cannot read it)');
  eq((await a.G('einfo/' + A.text, 'ua')).body.who.map(x => x.id), ['ub', 'uc'], 'for a new message she is');
  // a task whose card is hidden from her cannot be given to her (it would be a task she cannot see)
  eq((await a.P('taskset', { id: H.task, do: 'edit', to: 'uc' }, 'ua')).status, 400); eq((await a.P('taskset', { id: B.task, do: 'open' }, 'ua')).status, 200);
  // 5. a muted chat: the "you were mentioned" mark does not come from a hidden message
  await a.P('emute', { c: g, for: 'on' }, 'uc'); a.DB.raw.prepare('UPDATE chat_members SET seen = ? WHERE chat = ? AND uid = ?').run(B.poll, g, 'uc'); // as if her read marker were still where she left
  p = await a.poll('uc'); line = p.chats.find(c => c.id === g); leak(p, 'poll, muted'); eq(p.mute.at, {}, 'no mention mark'); eq(p.bx.filter(e => e.c === g && e.at), [], 'no mention count');
  eq(line.unread, 3, 'unread counts only what she can see, wherever her marker stands'); // the three written by the others after she was added (the hidden ones would make it 16)
  await a.P('emute', { c: g, for: 'off' }, 'uc'); await a.P('read', { c: g, id: A.onOld + 100 }, 'uc');
  // 6. later changes to hidden messages: no event about them, the list line stays as it was
  const v = (await a.poll('uc', 0, g)).v, was = (await a.poll('uc')).chats.find(c => c.id === g);
  eq((await a.P('react', { id: H.text, e: '✅' }, 'ua')).status, 200); eq((await a.P('vote', { id: H.poll, opts: [0] }, 'ub')).status, 200); eq((await a.P('taskset', { id: H.task, do: 'done' }, 'ub')).status, 200);
  eq((await a.P('pollclose', { id: H.poll }, 'ua')).status, 200); eq((await a.P('pin', { id: H.all }, 'ua')).status, 200); eq((await a.P('del', { id: H.photo }, 'ub')).status, 200); eq((await a.P('del', { id: H.fwd }, 'ub')).status, 200);
  for (const open of [g, g2, '']) { const n = await a.poll('uc', v, open); leak(n, 'news, open chat "' + open + '"');
    eq(n.msgs, [], 'no message event'); eq(n.cmsg, [], 'no card event'); eq(n.brx, null, 'no reaction event'); eq(n.bx.filter(e => e.c === g), [], 'no pin event'); eq(n.stale, false);
    const now = n.chats.find(c => c.id === g); eq([now.last, now.unread], [was.last, was.unread], 'the list line is unchanged'); }
  const nb = await a.poll('ub', v, g); ok(nb.msgs.length >= 5 && nb.brx, 'the others hear of every change');
  eq((await a.all(g, 'uc')).filter(m => hid.includes(m.id)), [], 'still nothing of the gap in her list');
});

await test('added again, box ticked: everything is shown, as before this feature', async () => {
  const w = await world('leave', true), { a, g, g2, B, H, hid } = w; await after(w);
  eq(a.gaps(g, 'uc'), [], 'no row is kept');
  const mine = await a.all(g, 'uc'); eq(mine.length, Object.values(B).length + hid.length + 3); eq(mine.length, (await a.all(g, 'ub')).length);
  eq(mine.find(m => m.id === w.A.onHidden).re.t, 'SECRET alpha plain text', 'the quote is there');
  eq((await a.G('img/' + H.photo, 'uc')).status, 200); eq((await a.raw(H.file, 'uc')).status, 200); eq((await a.raw(H.voice, 'uc')).status, 200);
  eq((await a.P('react', { id: H.text, e: '👍' }, 'uc')).status, 200); eq((await a.P('vote', { id: H.poll, opts: [0] }, 'uc')).status, 200); eq((await a.P('fwd', { id: H.text, to: [g2] }, 'uc')).status, 200);
  const p = await a.poll('uc'), line = p.chats.find(c => c.id === g); eq(line.unread, 3, 'older messages are there to read but not counted as unread'); eq(p.bx.find(e => e.c === g).pins.map(x => x.id), [H.pin]);
  ok((await a.G('dsearch?q=secret', 'uc')).body.hits.length >= 8); eq((await a.G('einfo/' + H.text, 'ua')).body.who.map(x => x.id), ['ub', 'uc']);
  eq((await a.P('taskset', { id: H.task, do: 'edit', to: 'uc' }, 'ua')).status, 200, 'a task from that time can be given to her');
});

await test('a person who was never in the group: not ticked = from now on only; ticked = the whole history', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const m1 = await a.say(g, 'ua', 'SECRET first'), m2 = await a.say(g, 'ub', 'SECRET second', { re: m1.id });
  eq((await a.P('edit', { c: g, add: ['ue', 'ub'] }, 'ua')).status, 200); // Bala is in the group already: nothing changes for him
  eq(a.gaps(g, 'ue'), [[0, m2.id]]); eq(a.gaps(g, 'ub'), [], 'a member who is "added" is not touched'); eq((await a.all(g, 'ub')).length, 2);
  eq(await a.all(g, 'ue'), [], 'nothing to read yet'); let p = await a.poll('ue'), line = p.chats.find(c => c.id === g);
  eq([line.last, line.unread, line.name], [null, 0, 'Packing Team'], 'the group is in the list, with no preview'); ok(!/SECRET/.test(JSON.stringify(p)));
  same(await a.P('send', { c: g, text: 'hello', re: m1.id }, 'ue'), await a.P('send', { c: g, text: 'hello', re: NOID }, 'ue'), 'reply to a hidden message');
  const m3 = await a.say(g, 'ua', 'welcome Esha', { re: m2.id }); eq((await a.all(g, 'ue')).map(m => [m.id, m.re]), [[m3.id, null]], 'she sees what is written from now on');
  eq((await a.poll('ue')).chats.find(c => c.id === g).unread, 1);
  // ticked
  const g2 = await a.group('ua', ['ub'], 'Second'); const n1 = await a.say(g2, 'ua', 'history one');
  eq((await a.P('edit', { c: g2, add: ['ue'], hist: true }, 'ua')).status, 200); eq(a.gaps(g2, 'ue'), []); eq((await a.all(g2, 'ue')).map(m => m.id), [n1.id]);
  // an empty group: nothing to hide, no row
  const g3 = await a.group('ua', ['ub'], 'Third'); await a.P('edit', { c: g3, add: ['ue'] }, 'ua'); eq(a.gaps(g3, 'ue'), []);
  // the choice is a plain yes / no, and only those who may add people can make it
  eq((await a.P('edit', { c: g3, add: ['uc'], hist: 'yes' }, 'ua')).status, 400); eq((await a.P('edit', { c: g3, add: ['uc'], hist: 1 }, 'ua')).status, 400);
  eq((await a.P('edit', { c: g3, add: ['uc'], hist: true }, 'ub')).status, 403); eq((await a.all(g3, 'uc')), null);
  eq((await a.P('edit', { c: g3, add: ['uc'], hist: false }, 'ua')).status, 200);
});

await test('leaving and being added twice: two gaps; a later "ticked" add shows everything again', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']);
  const b1 = await a.say(g, 'ua', 'before'); await a.P('leave', { c: g }, 'uc');
  const h1 = await a.say(g, 'ua', 'SECRET one'), h2 = await a.say(g, 'ub', 'SECRET two');
  await a.P('edit', { c: g, add: ['uc'] }, 'ua'); const m1 = await a.say(g, 'uc', 'between, by Chitra'), m2 = await a.say(g, 'ub', 'between, by Bala', { re: h2.id });
  await a.P('edit', { c: g, remove: ['uc'] }, 'ua'); eq(a.gaps(g, 'uc'), [[b1.id, h2.id], [m2.id, OPEN]]);
  eq(await a.all(g, 'uc'), null); eq((await a.G('img/' + b1.id, 'uc')).body, (await a.G('img/' + NOID, 'uc')).body, 'away: also an old message is not found');
  const h3 = await a.say(g, 'ua', 'SECRET three', { re: m1.id });
  await a.P('edit', { c: g, add: ['uc'] }, 'ua'); const z = await a.say(g, 'ua', 'after');
  eq(a.gaps(g, 'uc'), [[b1.id, h2.id], [m2.id, h3.id]]);
  eq((await a.all(g, 'uc')).map(m => m.id), [b1.id, m1.id, m2.id, z.id], 'before, between, after'); ok(!/SECRET/.test(JSON.stringify([await a.all(g, 'uc'), await a.poll('uc', 0, g)])));
  eq((await a.all(g, 'ub')).length, 7, 'Bala, who stayed, has all seven'); eq((await a.poll('uc')).chats.find(c => c.id === g).unread, 1);
  for (const h of [h1, h2, h3]) same(await a.P('react', { id: h.id, e: '👍' }, 'uc'), await a.P('react', { id: NOID, e: '👍' }, 'uc'), 'react');
  // out and in again with nothing written in between: no new gap
  await a.P('leave', { c: g }, 'uc'); await a.P('edit', { c: g, add: ['uc'] }, 'ua'); eq(a.gaps(g, 'uc').length, 2);
  // the group's admin ticks the box at a later add: nothing stays hidden (this is also how a wrong "not ticked" is put right)
  await a.P('edit', { c: g, add: ['uc'], hist: true }, 'ua'); eq(a.gaps(g, 'uc').length, 2, 'ticking it for someone who is in the group changes nothing');
  await a.P('edit', { c: g, remove: ['uc'] }, 'ua'); await a.P('edit', { c: g, add: ['uc'], hist: true }, 'ua'); eq(a.gaps(g, 'uc'), []);
  eq((await a.all(g, 'uc')).length, 7);
});

await test('a person who left before this feature (no row of the leaving): the time away is hidden; at most too much, never too little', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']);
  const b1 = await a.say(g, 'ua', 'before one'), b2 = await a.say(g, 'ub', 'before two'), b3 = await a.say(g, 'ua', 'before three');
  await a.P('leave', { c: g }, 'uc'); a.DB.raw.exec('DELETE FROM chat_h_gap'); // as it was before the table existed
  const h1 = await a.say(g, 'ua', 'SECRET later'); await a.P('react', { id: b1.id, e: '👍' }, 'ua'); await a.P('react', { id: b3.id, e: '👍' }, 'ua'); // old messages change after she left: an early one, and the last one she saw
  const h2 = await a.say(g, 'ub', 'SECRET latest');
  await a.P('edit', { c: g, add: ['uc'] }, 'ua');
  eq(a.gaps(g, 'uc'), [[b2.id, h2.id]], 'hidden after the newest message that has not changed since she left');
  eq((await a.all(g, 'uc')).map(m => m.id), [b1.id, b2.id], 'safe side: "before three" (the last one she saw, reacted to later) is hidden too; the early one that changed is not'); ok(!/SECRET/.test(JSON.stringify(await a.poll('uc', 0, g))));
  // with nothing changed after leaving, exactly the time away is hidden
  const g2 = await a.group('ua', ['ub', 'uc'], 'Second'); const c1 = await a.say(g2, 'ua', 'before'); await a.P('edit', { c: g2, remove: ['uc'] }, 'ua'); a.DB.raw.exec("DELETE FROM chat_h_gap WHERE b = " + OPEN);
  const c2 = await a.say(g2, 'ua', 'SECRET away'); await a.P('edit', { c: g2, add: ['uc'] }, 'ua'); eq(a.gaps(g2, 'uc'), [[c1.id, c2.id]]); eq((await a.all(g2, 'uc')).map(m => m.id), [c1.id]);
  // ticked: everything, also for such a person
  const g3 = await a.group('ua', ['ub', 'uc'], 'Third'); await a.say(g3, 'ua', 'one'); await a.P('leave', { c: g3 }, 'uc'); a.DB.raw.exec("DELETE FROM chat_h_gap WHERE b = " + OPEN); await a.say(g3, 'ua', 'two');
  await a.P('edit', { c: g3, add: ['uc'], hist: true }, 'ua'); eq(a.gaps(g3, 'uc'), []); eq((await a.all(g3, 'uc')).length, 2);
});

await test('an admin has no special right; direct chats are not touched; a group "for everyone" hides nothing', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub', 'ux']);
  await a.say(g, 'ua', 'before'); await a.P('leave', { c: g }, 'ux'); const h = await a.say(g, 'ua', 'SECRET for staff');
  eq((await a.G('img/' + h.id, 'ux')).status, 404); eq((await a.P('edit', { c: g, add: ['ux'], hist: true }, 'ux')).status, 404, 'an admin outside the group cannot add themselves, ticked or not');
  await a.P('edit', { c: g, add: ['ux'] }, 'ua'); eq((await a.all(g, 'ux')).map(m => m.t), ['before'], 'an admin who is added again without the tick sees no more than anyone');
  same(await a.P('react', { id: h.id, e: '👍' }, 'ux'), await a.P('react', { id: NOID, e: '👍' }, 'ux'), 'react'); same(await a.P('pin', { id: h.id }, 'ux'), await a.P('pin', { id: NOID }, 'ux'), 'pin');
  eq((await a.P('edit', { c: g, add: ['ux'], hist: true }, 'ux')).status, 200); eq((await a.all(g, 'ux')).length, 1, 'ticking the box for yourself while you are in the group changes nothing');
  const d = (await a.P('open', { to: 'ub' }, 'ua')).body.c; await a.say(d, 'ua', 'hello'); await a.say(d, 'ub', 'hello back');
  eq((await a.P('edit', { c: d, add: ['uc'], hist: false }, 'ua')).status, 400); eq((await a.P('leave', { c: d }, 'ua')).status, 400);
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_h_gap WHERE chat = ?').get(d).n, 0); eq((await a.all(d, 'ub')).length, 2);
  const e = (await a.P('dann', { name: 'Notices', everyone: true }, 'ux')).body.c; await a.say(e, 'ux', 'notice one');
  a.seed('ops', 'un', { name: 'New Test', role: 'staff' }); await a.poll('un'); eq((await a.all(e, 'un')).length, 1, 'a user made later reads the whole "for everyone" chat');
});

await test('poll cost: the same number of database trips and statements with and without hidden messages', async () => {
  const w = await world('leave', undefined), { a, g } = w; await after(w);
  const cost = async f => { const DB = a.DB, b0 = DB.batch, p0 = DB.prepare; let trips = 0, sts = 0; const wrap = s => new Proxy(s, { get(t, k) { if (k === 'bind') return (...x) => wrap(t.bind(...x)); if (k === 'all' || k === 'first' || k === 'run') return (...x) => { trips++; sts++; return t[k](...x); }; return t[k]; } });
    DB.prepare = sql => wrap(p0(sql)); DB.batch = list => { trips++; sts += list.length; return b0(list); };
    try { await f(); return [trips, sts]; } finally { DB.batch = b0; DB.prepare = p0; } };
  for (const who of ['ub', 'uc']) await a.poll(who, 0, g); // the once-a-minute presence write is done
  const v = (await a.poll('ub', 0, g)).v, idle = {}, news = {}, first = {};
  for (const who of ['ub', 'uc']) idle[who] = await cost(() => a.poll(who, v, g));
  await a.say(g, 'ua', 'news'); await a.P('react', { id: w.B.text, e: '✅' }, 'ua');
  for (const who of ['ub', 'uc']) { news[who] = await cost(() => a.poll(who, v, g)); first[who] = await cost(() => a.poll(who, 0)); }
  console.log(`       trips (statements) per poll, sign-in included: idle ${idle.ub[0]} (${idle.ub[1]})   with news, chat open ${news.ub[0]} (${news.ub[1]})   first ask ${first.ub[0]} (${first.ub[1]})`);
  eq(idle.uc, idle.ub, 'idle'); eq(news.uc, news.ub, 'with news and the chat open'); eq(first.uc, first.ub, 'first ask');
});
done();
