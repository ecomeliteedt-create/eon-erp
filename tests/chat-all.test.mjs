// Team chat, all parts together: what one part must respect of another. Made-up data only.
// Run: node --no-warnings tests/chat-all.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const realNow = Date.now; let skew = 0; Date.now = () => realNow() + skew; const later = ms => { skew += ms; };
const b64 = s => Buffer.from(s, 'latin1').toString('base64');
const PDF = b64('%PDF-1.4\nmade-up test file\n%%EOF\n'), WEBM = b64('\x1a\x45\xdf\xa3' + 'x'.repeat(200));
async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', in: 'va', chat: '' } });
  a.seed('roles', 'edponly', { name: 'EDP Only', rights: { edp: 'vae' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' }); // batch 2: chat fixtures use staff (a view-only role has no chat write right, see batch2-server.test.mjs)
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'nochat' });
  a.seed('ops', 'ue', { name: 'Esha Test', role: 'edponly' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  a.seed('ops', 'uy', { name: 'Second Admin', role: 'admin' });
  a.seed('products', 'p1', { name: 'Test Shirt', code: 'TS100', sizes: ['M', 'L'], sale: 499 });
  a.seed('txns', 't1', { type: 'in', no: 'CH-0007', date: '2026-12-01', party: 'Made Up Vendor', status: 'ok', lines: [{ pid: 'p1', size: 'M', qty: 12, loc: 'Main', rate: 250 }] });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const group = async (me, name, members) => (await P('group', { name, members }, me)).body.c;
  const ann = async (me, name, members) => (await P('dann', { name, members }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const file = (c, who, name = 'List.pdf', x = {}) => P('send', { c, kind: 'file', meta: { name, data: PDF }, ...x }, who);
  const voice = (c, who) => P('send', { c, kind: 'voice', meta: { data: WEBM, dur: 5, mime: 'audio/webm' } }, who);
  const raw = async (id, who) => { const r = await a.mod.onRequest({ request: new Request('http://localhost/api/chat/file/' + id, { headers: { 'x-dev-user': who } }), env: a.env, waitUntil() {} }); return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()) }; };
  const poll = async (who, since = 0, c = '', more = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : '') + more, who)).body, ev = b.ev || [], one = k => ev.find(e => e.k === k) || null;
    return { ...b, ev, chats: ev.filter(e => e.k === 'chat').map(e => e.chat), msgs: ev.filter(e => e.k === 'msg').map(e => e.m), bx: Object.fromEntries(ev.filter(e => e.k === 'bx').map(e => [e.c, e])), brx: one('brx'), tasks: one('tasks'), pres: one('epres'), mute: ev.find(e => e.k === 'emute' && Object.keys(e.m).length) || null }; }; // CT116: an empty mute note counts as none
  const msgs = async (c, who) => (await G('msgs?c=' + c, who)).body.msgs;
  const n = (sql, ...x) => a.DB.raw.prepare(sql).get(...x).n;
  return { ...a, P, G, open, group, ann, say, file, voice, raw, poll, msgs, n };
}

await test('announcement chat: a reader cannot add anything by any route; what readers may do still works', async () => {
  const a = await chatApp(), c = await a.ann('ux', 'Notices', ['ua', 'ub']), d = await a.open('ua', 'ub');
  const no = async (p, body, who = 'ua') => { const r = await a.P(p, body, who); eq(r.status, 403, p + ' by a reader'); eq(r.body.error.code, 'permission_denied'); };
  const before = a.n('SELECT COUNT(*) AS n FROM chat_msgs WHERE chat = ?', c);
  await no('send', { c, text: 'hello' });
  await no('send', { c, kind: 'file', meta: { name: 'List.pdf', data: PDF } }); eq(a.n('SELECT COUNT(*) AS n FROM chat_files'), 0, 'no bytes were stored for the refused file');
  await no('send', { c, kind: 'voice', meta: { data: WEBM, dur: 5, mime: 'audio/webm' } });
  await no('send', { c, kind: 'dlink', meta: { t: 'txn', id: 't1' } });
  await no('task', { c, title: 'Count the shelf', to: 'ua' });
  await no('pollnew', { c, q: 'Lunch?', opts: ['Yes', 'No'] });
  const mine = await a.say(d, 'ua', 'to forward');
  await no('fwd', { id: mine.id, to: [c] }); await no('fwd', { id: mine.id, to: [d, c] });
  eq(a.n('SELECT COUNT(*) AS n FROM chat_msgs WHERE chat = ?', d), 1, 'a forward to several chats is all or nothing');
  eq(a.n('SELECT COUNT(*) AS n FROM chat_msgs WHERE chat = ?', c), before, 'nothing was added to the announcement chat');
  eq((await a.P('etyping', { c }, 'ua')).status, 200); eq(a.n('SELECT COUNT(*) AS n FROM chat_e_typing WHERE chat = ?', c), 0, 'a reader is never shown as typing');
  // the admin posts: text, file, task for a reader, poll, forward
  const m = await a.say(c, 'ux', 'Stock count on Friday');
  eq((await a.file(c, 'ux')).status, 200);
  const t = (await a.P('task', { c, title: 'Count rack 4', to: 'ua' }, 'ux')).body.msg, p = (await a.P('pollnew', { c, q: 'Which day?', opts: ['Friday', 'Saturday'] }, 'ux')).body.msg;
  eq(t.kind, 'task'); eq(p.kind, 'poll');
  const xm = await a.say(await a.open('ux', 'ua'), 'ux', 'for all'); eq((await a.P('fwd', { id: xm.id, to: [c] }, 'ux')).status, 200, 'an admin forwards into it');
  // readers: react, vote, mark their task done, mute, read
  eq((await a.P('react', { id: m.id, e: '👍' }, 'ua')).status, 200, 'a reader reacts');
  eq((await a.P('vote', { id: p.id, opts: [0] }, 'ub')).body.msg.meta.votes, { ub: [0] }, 'a reader votes');
  eq((await a.P('taskset', { id: t.id, do: 'done' }, 'ua')).body.msg.meta.st, 'done', 'the reader the task is for marks it done');
  eq((await a.P('taskset', { id: t.id, do: 'open' }, 'ub')).status, 403, 'another reader cannot');
  eq((await a.P('taskset', { id: t.id, do: 'edit', title: 'x' }, 'ua')).status, 403, 'nor change it');
  eq((await a.P('pollclose', { id: p.id }, 'ua')).status, 403);
  eq((await a.P('pin', { id: m.id }, 'ua')).status, 403, 'a reader cannot pin');
  eq((await a.P('pin', { id: m.id }, 'ux')).status, 200);
  eq((await a.P('emute', { c, for: '8h' }, 'ua')).status, 200, 'a reader mutes it for themselves');
  eq((await a.P('read', { c, id: m.id }, 'ua')).status, 200);
  // a reader forwards an announcement out to a chat where they may write
  eq((await a.P('fwd', { id: m.id, to: [d] }, 'ua')).status, 200, 'out of the announcement chat is fine');
  // someone who is not in it learns nothing: the same answer as for a chat that does not exist
  for (const [p, body] of [['send', { c, text: 'x' }], ['task', { c, title: 'x', to: 'uc' }], ['pollnew', { c, q: 'x', opts: ['a', 'b'] }], ['etyping', { c }]]) eq((await a.P(p, body, 'uc')).status, 404, p + ' by a non-member');
  const cm = await a.say(await a.open('uc', 'ua'), 'uc', 'mine'); eq((await a.P('fwd', { id: cm.id, to: [c] }, 'uc')).status, 404, 'forward into a chat that is not mine');
  // the chat's own admin (not an app admin) posts cards too
  const c2 = await a.ann('ux', 'Shift notes', ['ua', 'ub']); a.DB.raw.prepare("UPDATE chat_rooms SET by = 'ub' WHERE id = ?").run(c2);
  eq((await a.P('pollnew', { c: c2, q: 'Ok?', opts: ['Yes', 'No'] }, 'ub')).status, 403, 'CT105: admins only'); eq((await a.P('task', { c: c2, title: 'x', to: 'ua' }, 'ua')).status, 403);
});

await test('mention in a muted chat: found from the real mention fields of a real message (meta.at, meta.all)', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Packing', ['ub', 'uc']);
  eq((await a.P('emute', { c: g, for: 'on' }, 'ub')).status, 200);
  let v = (await a.poll('ub')).v;
  await a.say(g, 'ua', 'plain words, the name Bala Test without a mention');
  let p = await a.poll('ub', v); eq(p.mute.m, { [g]: 0 }); eq(p.mute.at, {}, 'no mention: nothing to notify'); v = p.v;
  await a.say(g, 'ua', 'for @Chitra Test', { meta: { at: ['uc'] } });
  p = await a.poll('ub', v); eq(p.mute.at, {}, 'a mention of someone else'); v = p.v;
  const m1 = await a.say(g, 'ua', 'hello @Bala Test', { meta: { at: ['ub'] } }); eq(m1.meta, { at: ['ub'] });
  p = await a.poll('ub', v); eq(p.mute.at, { [g]: m1.id }, 'a mention by name is flagged though the chat is muted'); eq(p.bx[g].at, 1); v = p.v;
  const m2 = await a.say(g, 'uc', 'meeting @all', { meta: { all: 1 } });
  p = await a.poll('ub', v); eq(p.mute.at, { [g]: m2.id }, '@all too'); eq(p.bx[g].at, 2);
  eq((await a.poll('uc', 0)).mute, null, 'the others are not muted');
  await a.P('emute', { c: g, for: 'on' }, 'uc'); ok(Object.keys((await a.poll('uc', 0)).mute.at).length === 1, 'an unread mention from ua is still flagged (a send no longer marks others as read)');
  await a.P('read', { c: g, id: m2.id }, 'uc'); eq((await a.poll('uc', 0)).mute.at, {}, 'after I read up to the @all: no flag');
  await a.P('read', { c: g, id: m2.id }, 'ub'); eq((await a.poll('ub', 0)).mute.at, {}, 'read: no flag');
  const m3 = await a.say(g, 'ua', '@Bala Test again', { meta: { at: ['ub'] } }); await a.P('del', { id: m3.id }, 'ua');
  eq((await a.poll('ub', 0)).mute.at, {}, 'a deleted mention does not flag');
});

await test('forward: files, voice notes and links go; the copy is read by the target chat only; tasks and polls do not go', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub'), g = await a.group('ua', 'Packing', ['uc']);
  const f = (await a.file(d, 'ua', 'Price list.pdf', { text: 'new prices' })).body.msg, vo = (await a.voice(d, 'ub')).body.msg;
  eq((await a.P('fwd', { id: f.id, to: [g] }, 'ub')).status, 404, 'only into a chat of mine');
  const r = await a.P('fwd', { id: f.id, to: [g] }, 'ua'); eq(r.status, 200); const nid = r.body.sent[0].id;
  const copy = (await a.msgs(g, 'uc')).find(m => m.id === nid);
  eq(copy.kind, 'file'); eq(copy.u, 'ua'); eq(copy.t, 'new prices'); eq(copy.meta.name, 'Price list.pdf'); eq(copy.meta.fwd, 1); eq(copy.meta.fid, f.meta.fid, 'the same stored bytes');
  eq(a.n('SELECT COUNT(*) AS n FROM chat_files'), 2, 'nothing was stored twice (one file, one voice note)');
  eq((await a.raw(nid, 'uc')).bytes.toString('latin1'), '%PDF-1.4\nmade-up test file\n%%EOF\n', 'a member of the target chat downloads the copy');
  eq((await a.raw(f.id, 'uc')).status, 404, 'but not through the first message: that chat is not theirs');
  eq((await a.raw(nid, 'ub')).status, 404, 'and a member of the first chat only cannot read the copy');
  eq((await a.raw(nid, 'ux')).status, 404, 'an admin who is in neither chat gets nothing');
  // a voice note sent by the other person, forwarded by me
  const rv = await a.P('fwd', { id: vo.id, to: [g] }, 'ua'); eq(rv.status, 200);
  const vcopy = (await a.msgs(g, 'uc')).find(m => m.id === rv.body.sent[0].id); eq(vcopy.kind, 'voice'); eq(vcopy.meta.dur, 5); eq(vcopy.meta.fwd, 1); eq((await a.raw(vcopy.id, 'uc')).status, 200);
  // the bytes stay until the last message that points at them is deleted
  eq((await a.P('del', { id: f.id }, 'ua')).status, 200); eq((await a.raw(f.id, 'ub')).status, 404); eq((await a.raw(nid, 'uc')).status, 200, 'the copy still downloads after the first message was deleted');
  eq((await a.P('fwd', { id: nid, to: [d] }, 'ua')).status, 200, 'a forwarded file can be forwarded again');
  const back = (await a.msgs(d, 'ub')).pop(); eq(back.meta.fid, f.meta.fid);
  await a.P('del', { id: nid }, 'ua'); eq(a.n('SELECT COUNT(*) AS n FROM chat_files WHERE fid = ?', f.meta.fid), 1, 'one message still points at it');
  await a.P('del', { id: back.id }, 'ua'); eq(a.n('SELECT COUNT(*) AS n FROM chat_files WHERE fid = ?', f.meta.fid), 0, 'the last one deleted: the bytes are gone');
  eq(a.n('SELECT COUNT(*) AS n FROM chat_files'), 1, 'the voice note is still there');
  // a link: made again with the forwarder's rights
  const l = (await a.P('send', { c: d, kind: 'dlink', meta: { t: 'txn', id: 't1' } }, 'ua')).body.msg; eq(l.kind, 'dlink');
  const rl = await a.P('fwd', { id: l.id, to: [g] }, 'ua'); eq(rl.status, 200);
  const lcopy = (await a.msgs(g, 'uc')).pop(); eq(lcopy.kind, 'dlink'); eq(lcopy.meta, { t: 'txn', id: 't1', ty: 'in', n: 'CH-0007', fwd: 1 }); eq(lcopy.t, 'Inward CH-0007');
  const ge = await a.group('ue', 'EDP desk', ['ua']), l2 = (await a.P('send', { c: ge, kind: 'dlink', meta: { t: 'txn', id: 't1' } }, 'ua')).body.msg, de = await a.open('ue', 'ub');
  eq((await a.P('fwd', { id: l2.id, to: [de] }, 'ue')).status, 400, 'a user who may not see the record cannot pass its card on');
  // tasks and polls stay where they are
  const t = (await a.P('task', { c: d, title: 'Count rack 4', to: 'ub' }, 'ua')).body.msg, p = (await a.P('pollnew', { c: d, q: 'Which day?', opts: ['Fri', 'Sat'] }, 'ua')).body.msg;
  for (const m of [t, p]) { const x = await a.P('fwd', { id: m.id, to: [g] }, 'ua'); eq(x.status, 400, m.kind + ' cannot be forwarded'); }
  eq(a.n("SELECT COUNT(*) AS n FROM chat_msgs WHERE chat = ? AND kind IN ('task', 'poll')", g), 0);
});

await test('delete: the message takes its reactions, pin, task, votes and file with it', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Packing', ['ub', 'uc']);
  const m = await a.say(g, 'ua', 'pin me'), t = (await a.P('task', { c: g, title: 'Count rack 4', to: 'ub' }, 'ua')).body.msg, p = (await a.P('pollnew', { c: g, q: 'Which day?', opts: ['Fri', 'Sat'] }, 'ua')).body.msg, f = (await a.file(g, 'ua')).body.msg;
  for (const x of [m, t, p, f]) { eq((await a.P('react', { id: x.id, e: '👍' }, 'ub')).status, 200); eq((await a.P('pin', { id: x.id }, 'ua')).status, 200); }
  await a.P('vote', { id: p.id, opts: [1] }, 'ub'); await a.P('vote', { id: p.id, opts: [0] }, 'uc');
  const count = () => ['chat_reacts', 'chat_pins', 'chat_tasks', 'chat_votes', 'chat_files'].map(tb => a.n('SELECT COUNT(*) AS n FROM ' + tb));
  eq(count(), [4, 4, 1, 2, 1]);
  let pb = await a.poll('ub'); eq(pb.tasks.n, 1); eq(pb.bx[g].pins.length, 4); const v = pb.v;
  eq((await a.P('del', { id: t.id }, 'ub')).status, 403, 'only the sender deletes');
  eq(count(), [4, 4, 1, 2, 1], 'a refused delete clears nothing');
  await a.P('del', { id: t.id }, 'ua'); eq(count(), [3, 3, 0, 2, 1], 'the task card: its task, reaction and pin');
  pb = await a.poll('ub', v, g); eq(pb.tasks.n, 0, 'the count on the device goes back to 0'); eq(pb.bx[g].pins.length, 3); eq(pb.msgs.find(x => x.id === t.id).del, 1);
  eq((await a.G('tasks', 'ub')).body.tasks, []); eq((await a.P('taskset', { id: t.id, do: 'done' }, 'ub')).status, 404);
  await a.P('del', { id: p.id }, 'ua'); eq(count(), [2, 2, 0, 0, 1], 'the poll: its votes'); eq((await a.P('vote', { id: p.id, opts: [0] }, 'ub')).status, 404);
  await a.P('del', { id: f.id }, 'ua'); eq(count(), [1, 1, 0, 0, 0], 'the file: its bytes');
  await a.P('del', { id: m.id }, 'ua'); eq(count(), [0, 0, 0, 0, 0]);
  eq((await a.P('react', { id: m.id, e: '👍' }, 'ub')).status, 404); eq((await a.P('pin', { id: m.id }, 'ua')).status, 404);
  eq((await a.G('rx?c=' + g + '&from=0&to=999', 'ub')).body.r, {}); eq((await a.poll('ub', 0)).bx[g], undefined, 'no pins left');
  eq((await a.P('del', { id: m.id }, 'ua')).status, 200, 'asking again is fine');
});

await test('leaving or being removed cuts access to everything of the chat, in every part', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Packing', ['ub', 'uc']);
  const m = await a.say(g, 'ub', 'hello @Chitra Test', { meta: { at: ['uc'] } }), f = (await a.file(g, 'ub')).body.msg;
  const t = (await a.P('task', { c: g, title: 'Count rack 4', to: 'ub' }, 'ua')).body.msg, p = (await a.P('pollnew', { c: g, q: 'Which day?', opts: ['Fri', 'Sat'] }, 'ua')).body.msg;
  await a.P('react', { id: m.id, e: '👍' }, 'ua'); await a.P('pin', { id: m.id }, 'ua'); await a.P('etyping', { c: g }, 'ua'); await a.poll('ua');
  const mine = await a.open('ub', 'uc'), own = await a.say(mine, 'ub', 'my own chat');
  eq((await a.G('tasks', 'ub')).body.tasks.length, 1);
  const cut = async who => {
    const get = { ['msgs?c=' + g]: 404, ['rx?c=' + g + '&from=0&to=999']: 404, ['einfo/' + m.id]: 404, ['img/' + m.id]: 404 };
    for (const k in get) eq((await a.G(k, who)).status, get[k], 'GET ' + k + ' as ' + who);
    eq((await a.raw(f.id, who)).status, 404, 'the file as ' + who);
    const post = { send: { c: g, text: 'x' }, read: { c: g, id: m.id }, del: { id: m.id }, react: { id: m.id, e: '👍' }, pin: { id: m.id }, fwd: { id: m.id, to: [mine] }, task: { c: g, title: 'x', to: who }, taskset: { id: t.id, do: 'done' },
      pollnew: { c: g, q: 'x', opts: ['a', 'b'] }, vote: { id: p.id, opts: [0] }, pollclose: { id: p.id }, emute: { c: g, for: '8h' }, etyping: { c: g }, edit: { c: g, name: 'x' }, leave: { c: g } };
    for (const k in post) eq((await a.P(k, post[k], who)).status, 404, 'POST ' + k + ' as ' + who);
    eq((await a.P('fwd', { id: own.id, to: [g] }, who)).status, who === 'ub' ? 404 : 404, 'forward into it as ' + who);
    eq((await a.G('tasks', who)).body.tasks, [], 'no task of that chat in the list of ' + who);
    eq((await a.G('dsearch?q=hello', who)).body.hits, [], 'search finds nothing of it for ' + who);
    const pl = await a.poll(who); ok(!pl.chats.some(c => c.id === g) && !pl.bx[g] && !pl.msgs.length, 'the poll says nothing of it to ' + who);
    ok(!pl.pres || !(pl.pres.typ || []).some(x => x[0] === g), 'no typing of that chat');
    eq(pl.tasks ? pl.tasks.n : 0, 0);
  };
  const vb = (await a.poll('ub')).v;
  eq((await a.P('leave', { c: g }, 'ub')).status, 200); await cut('ub');
  const pg = await a.poll('ub', vb, g); ok(pg.ev.some(e => e.k === 'gone' && e.c === g) && !pg.msgs.length && !pg.brx && !pg.c, 'the device that had it open is told it is gone, and gets no messages');
  eq((await a.P('edit', { c: g, remove: ['uc'] }, 'ua')).status, 200); await cut('uc');
  await cut('ux'); // an admin who was never in it
  ok(!((await a.poll('uc')).pres || { on: {} }).on.ua, 'presence of someone I no longer share a chat with is not sent');
});

await test('who is not in a chat gets the same "not found" from every route of every part (admins, the EDP-only user); no chat right: nothing', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub');
  const m = await a.say(d, 'ua', 'secret words'), f = (await a.file(d, 'ua')).body.msg, t = (await a.P('task', { c: d, title: 'Private task', to: 'ub' }, 'ua')).body.msg, p = (await a.P('pollnew', { c: d, q: 'Private?', opts: ['a', 'b'] }, 'ua')).body.msg;
  await a.P('react', { id: m.id, e: '👍' }, 'ub'); await a.P('pin', { id: m.id }, 'ua'); await a.P('vote', { id: p.id, opts: [0] }, 'ub');
  const routes = who => [['GET', 'msgs?c=' + d], ['GET', 'rx?c=' + d + '&from=0&to=999'], ['GET', 'einfo/' + m.id], ['GET', 'file/' + f.id], ['GET', 'img/' + m.id],
    ['POST', 'send', { c: d, text: 'x' }], ['POST', 'read', { c: d, id: m.id }], ['POST', 'del', { id: m.id }], ['POST', 'react', { id: m.id, e: '👍' }], ['POST', 'pin', { id: m.id }], ['POST', 'pin', { id: m.id, on: false }],
    ['POST', 'task', { c: d, title: 'x', to: who }], ['POST', 'task', { c: d, title: 'x', to: 'ua' }], ['POST', 'taskset', { id: t.id, do: 'done' }], ['POST', 'taskset', { id: t.id, do: 'cancel' }], ['POST', 'pollnew', { c: d, q: 'x', opts: ['a', 'b'] }],
    ['POST', 'vote', { id: p.id, opts: [0] }], ['POST', 'pollclose', { id: p.id }], ['POST', 'emute', { c: d, for: '8h' }], ['POST', 'etyping', { c: d }], ['POST', 'fwd', { id: m.id, to: [d] }], ['POST', 'fwd', { id: f.id, to: [d] }], ['POST', 'edit', { c: d, name: 'x' }], ['POST', 'leave', { c: d }]];
  const snap = () => JSON.stringify(['chat_msgs', 'chat_reacts', 'chat_pins', 'chat_tasks', 'chat_votes', 'chat_e_mute', 'chat_e_typing', 'chat_e_seen'].map(tb => a.DB.raw.prepare('SELECT * FROM ' + tb + ' WHERE chat = ? ORDER BY 1, 2').all(d))), was = snap();
  for (const who of ['ux', 'uc', 'ue']) { // an admin, a viewer and the EDP-only user, none of them in the chat
    await a.open(who, 'ua');
    for (const [me, pth, body] of routes(who)) eq((await a.call(me, 'chat/' + pth, body, who)).status, 404, me + ' ' + pth + ' as ' + who);
    const own = await a.say(await a.open(who, 'ua'), who, 'mine'); eq((await a.P('fwd', { id: own.id, to: [d] }, who)).status, 404, 'forward into it as ' + who);
    const pl = await a.poll(who, 0, d); eq(pl.c, '', 'asking the poll for that chat gives no messages'); ok(!pl.msgs.length && !pl.brx && !pl.bx[d] && !pl.chats.some(c => c.id === d));
    eq((await a.G('tasks', who)).body.tasks, []); eq((await a.G('dsearch?q=secret', who)).body.hits, []); eq((await a.G('dsearch?q=private', who)).body.hits, []);
  }
  eq(snap(), was, 'none of it changed anything in the chat');
  for (const [me, pth, body] of [...routes('ud'), ['GET', 'poll'], ['GET', 'tasks'], ['GET', 'dsearch?q=secret'], ['GET', 'people'], ['POST', 'dann', { name: 'x', everyone: true }]]) eq((await a.call(me, 'chat/' + pth, body, 'ud')).status, 403, me + ' ' + pth + ' without the chat right');
  // ids of another chat inside a chat of mine: a reply, a task from a message
  const mine = await a.open('uc', 'ua');
  eq((await a.P('send', { c: mine, text: 'x', re: m.id }, 'uc')).status, 400); eq((await a.P('task', { c: mine, title: 'x', to: 'uc', re: m.id }, 'uc')).status, 400);
  eq((await a.P('send', { c: mine, kind: 'file', meta: { name: 'a.pdf', fid: f.meta.fid } }, 'uc')).status, 400, 'a file id of another chat cannot be attached to a message of mine');
  eq((await a.P('send', { c: mine, kind: 'task', text: 'x', meta: { title: 'x' } }, 'uc')).status, 400, 'a task card cannot be forged through send'); eq((await a.P('send', { c: mine, kind: 'poll', text: 'x' }, 'uc')).status, 400);
  eq((await a.say(mine, 'uc', 'x', { meta: { fid: f.meta.fid, fwd: 1, at: [] } })).meta, null, 'nor through the extras of a text message');
});

await test('presence: a page in the background (bg=1) still gets news but does not count as online', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub'); await a.say(d, 'ua', 'hi');
  let p = await a.poll('ub', 0, '', '&bg=1'); eq(p.chats.length, 1, 'the background page still hears of the message (for its pop-up)');
  eq(a.n("SELECT COUNT(*) AS n FROM chat_e_pres WHERE uid = 'ub'"), 0, 'but it is not noted as active');
  ok(!((await a.poll('ua')).pres || { on: {} }).on.ub, 'the other person does not see them online');
  later(61000); p = await a.poll('ub', p.v, '', '&bg=1'); eq(a.n("SELECT COUNT(*) AS n FROM chat_e_pres WHERE uid = 'ub'"), 0, 'however long it goes on');
  const t0 = Date.now(); await a.poll('ub', p.v); eq(a.n("SELECT COUNT(*) AS n FROM chat_e_pres WHERE uid = 'ub'"), 1, 'in front again: active');
  eq((await a.poll('ua', 0)).pres.on.ub >= t0, true);
  later(61000); await a.poll('ub', p.v, '', '&bg=1'); later(61000);
  ok(((await a.poll('ua', 0)).pres.on.ub) < Date.now() - 120000, 'in the background since: the time stays where it was ("last seen"), no longer online');
});

await test('poll cost: database trips for an idle ask and for an ask with news stay small; reactions and votes do not trip "stale"', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Packing', ['ub', 'uc']), d = await a.open('ua', 'ub');
  const ids = []; for (let i = 0; i < 12; i++) ids.push((await a.say(g, i % 2 ? 'ua' : 'uc', i === 3 ? '@Bala Test message 3' : 'message ' + i, i === 3 ? { meta: { at: ['ub'] } } : {})).id);
  const p = (await a.P('pollnew', { c: g, q: 'Which day?', opts: ['Fri', 'Sat'] }, 'ua')).body.msg; await a.P('task', { c: g, title: 'Count rack 4', to: 'ub' }, 'ua'); await a.P('pin', { id: ids[0] }, 'ua'); await a.P('emute', { c: g, for: 'on' }, 'ub');
  const cost = async f => { const DB = a.DB, b0 = DB.batch, p0 = DB.prepare; let trips = 0, sts = 0; const wrap = s => new Proxy(s, { get(t, k) { if (k === 'bind') return (...x) => wrap(t.bind(...x)); if (k === 'all' || k === 'first' || k === 'run') return (...x) => { trips++; sts++; return t[k](...x); }; return t[k]; } });
    DB.prepare = sql => wrap(p0(sql)); DB.batch = list => { trips++; sts += list.length; return b0(list); };
    try { return { r: await f(), trips, sts }; } finally { DB.batch = b0; DB.prepare = p0; } };
  await a.G('people', 'ub'); const pe = await cost(() => a.G('people', 'ub')), base = pe.trips - 1, bs = pe.sts - 2; // what signing in costs on every request (people itself is one batch of two)
  let v = (await a.poll('ub', 0, g)).v;
  const idle = await cost(() => a.poll('ub', v, g)); eq(idle.r.v, v);
  later(61000); const idleMin = await cost(() => a.poll('ub', v, g));
  for (const id of ids) await a.P('react', { id, e: '👍' }, 'ua'); await a.P('vote', { id: p.id, opts: [0] }, 'uc'); await a.P('vote', { id: p.id, opts: [1] }, 'uc'); await a.say(g, 'ua', 'news'); await a.say(d, 'ua', 'more news');
  const act = await cost(() => a.poll('ub', v, g));
  ok(!act.r.stale, 'a round of reactions on a page of messages and a few votes is far from the limit'); eq(act.r.msgs.length, 14); eq(Object.keys(act.r.brx.r).length, 14);
  const first = await cost(() => a.poll('ub', 0));
  console.log(`       database trips (statements) per poll, sign-in (${base}) left out:  idle ${idle.trips - base} (${idle.sts - bs})   idle, once a minute ${idleMin.trips - base} (${idleMin.sts - bs})   with news, chat open ${act.trips - base} (${act.sts - bs})   first ask ${first.trips - base} (${first.sts - bs})`);
  ok(idle.trips - base <= 2, 'idle: the change number and one small batch'); ok(idleMin.sts === idle.sts + 1, 'once a minute one presence write more');
  ok(act.trips - base <= 8, 'with news: ' + (act.trips - base));
});

await test('schema-chat-all.sql is the eight schema files in order, and can be run again', async () => {
  const parts = ['schema-chat.sql', 'schema-chat-a.sql', 'schema-chat-b.sql', 'schema-chat-c.sql', 'schema-chat-d.sql', 'schema-chat-e.sql', 'schema-chat-f.sql', 'schema-chat-h.sql'].map(f => readFileSync(path.join(root, f), 'utf8'));
  const all = readFileSync(path.join(root, 'schema-chat-all.sql'), 'utf8'), strip = s => s.split('\n').map(l => l.replace(/--.*$/, '').trimEnd()).filter(l => l.trim()).join('\n');
  eq(strip(all), strip(parts.join('\n')), 'the same statements in the same order');
  ok(!/\b(DROP|DELETE|UPDATE|INSERT)\b/i.test(strip(all)) && strip(all).split(';').every(st => !st.trim() || /^(CREATE (TABLE|INDEX|UNIQUE INDEX) IF NOT EXISTS|ALTER TABLE chat_\w+ ADD COLUMN)/.test(st.trim())), 'additive only');
  const tables = db => db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'chat_%' ORDER BY name").all().map(r => ({ ...r }));
  const one = new DatabaseSync(':memory:'); one.exec(readFileSync(path.join(root, 'schema.sql'), 'utf8')); one.exec(all); const t1 = tables(one); one.exec(all); eq(tables(one), t1, 'a second run changes nothing');
  const six = new DatabaseSync(':memory:'); six.exec(readFileSync(path.join(root, 'schema.sql'), 'utf8')); parts.forEach(s => six.exec(s)); eq(tables(six), t1, 'the same tables as the eight files give');
  eq(t1.filter(r => r.type === 'table').map(r => r.name), ['chat_ann', 'chat_c_rate', 'chat_e_mute', 'chat_e_pres', 'chat_e_seen', 'chat_e_typing', 'chat_files', 'chat_h_gap', 'chat_imgs', 'chat_members', 'chat_msgs', 'chat_pins', 'chat_rate', 'chat_reacts', 'chat_rooms', 'chat_tasks', 'chat_votes']);
});
done();
