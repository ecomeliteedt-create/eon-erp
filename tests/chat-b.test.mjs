// Team chat, part b: mentions, reactions, forward, pins. Made-up data only. Run: node --no-warnings tests/chat-b.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

const PIC = 'data:image/jpeg;base64,/9j/4AAA' + 'A'.repeat(392); // made-up picture that starts with the JPEG signature (CT2)
async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', chat: '' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' }); // batch 2: chat fixtures use staff (a view-only role has no chat write right, see batch2-server.test.mjs)
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'nochat' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const group = async (me, name, members) => (await P('group', { name, members }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body, ev = b.ev || [];
    return { ...b, chats: ev.filter(e => e.k === 'chat').map(e => e.chat), msgs: ev.filter(e => e.k === 'msg').map(e => e.m), bx: Object.fromEntries(ev.filter(e => e.k === 'bx').map(e => [e.c, e])), brx: ev.filter(e => e.k === 'brx')[0] || null }; };
  const msgs = async (c, who) => (await G('msgs?c=' + c, who)).body.msgs;
  return { ...a, P, G, open, group, say, poll, msgs };
}

await test('mentions: stored by user id, members only, @all in groups only, marker until read', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Packing', ['ub', 'uc']), d = await a.open('ua', 'ub');
  const m1 = await a.say(g, 'ua', 'hello @Bala Test and @Nobody', { meta: { at: ['ub'], fwd: 1, junk: 'x' } });
  eq(m1.meta, { at: ['ub'] }, 'only the checked mention list is kept (no fwd, no other keys)');
  eq(m1.kind, 'text'); eq(m1.t, 'hello @Bala Test and @Nobody', 'the text is kept as typed');
  eq((await a.say(g, 'ua', 'plain @Bala Test')).meta, null, 'a name in the text alone is not a mention');
  eq((await a.P('send', { c: g, text: 'x', meta: { at: ['ux'] } }, 'ua')).status, 400, 'someone who is not in the chat cannot be mentioned');
  eq((await a.P('send', { c: g, text: 'x', meta: { at: ['ud'] } }, 'ua')).status, 400, 'nor a user without chat');
  eq((await a.P('send', { c: g, text: 'x', meta: { at: 'ub' } }, 'ua')).status, 400, 'a bad list is refused');
  eq((await a.P('send', { c: g, text: 'x', meta: 'at' }, 'ua')).status, 400);
  eq((await a.P('send', { c: g, text: 'x', meta: { at: Array.from({ length: 21 }, (_, i) => 'u' + i) } }, 'ua')).status, 400, '20 mentions at most');
  eq((await a.P('send', { c: d, text: 'x', meta: { all: 1 } }, 'ua')).status, 400, '@all only in a group');
  eq((await a.say(d, 'ua', 'hi @Bala Test', { meta: { at: ['ub'] } })).meta, { at: ['ub'] }, 'a mention in a chat of two');
  eq((await a.say(g, 'ua', 'me', { meta: { at: ['ua'] } })).meta, null, 'mentioning yourself is dropped');
  const m2 = await a.say(g, 'uc', 'meeting @all', { meta: { all: true } }); eq(m2.meta, { all: 1 });
  // the mentioned user: a count of unread mentions per chat
  let pb = await a.poll('ub'); eq(pb.bx[g].at, 2, 'one by name and one @all'); eq(pb.bx[d].at, 1);
  let pc = await a.poll('uc'); eq(pc.bx[g], undefined, 'not mentioned (own @all does not count): no event');
  let pa = await a.poll('ua'); eq(pa.bx[g].at, 1, '@all reaches the others'); eq(pa.bx[d], undefined);
  eq((await a.msgs(g, 'ub')).find(m => m.id === m1.id).meta, { at: ['ub'] }, 'the message carries the mention for everyone');
  // reading clears it
  await a.P('read', { c: g, id: m2.id }, 'ub');
  pb = await a.poll('ub', pb.v); eq(pb.chats.map(c => c.id), [g]); eq(pb.bx[g], undefined, 'read: the chat event comes without a mention');
  // a deleted message no longer mentions; a removed member cannot be mentioned
  const m3 = await a.say(g, 'ua', '@Chitra Test look', { meta: { at: ['uc'] } }); eq((await a.poll('uc')).bx[g].at, 1);
  await a.P('del', { id: m3.id }, 'ua'); eq((await a.poll('uc')).bx[g], undefined, 'deleted: no mention left');
  await a.P('edit', { c: g, remove: ['uc'] }, 'ua');
  eq((await a.P('send', { c: g, text: 'x', meta: { at: ['uc'] } }, 'ua')).status, 400, 'a removed member cannot be mentioned');
  eq((await a.P('send', { c: g, text: 'x', meta: { at: ['ub'] } }, 'uc')).status, 404, 'and cannot post');
});

const srt = r => [...r].map(x => x.join(' ')).sort();
await test('reactions: fixed set, toggle, counts for members, nothing for others', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Packing', ['ub']), m = await a.say(g, 'ua', 'done?');
  let r = await a.P('react', { id: m.id, e: '👍' }, 'ub'); eq(r.status, 200); eq(r.body.on, true); eq(r.body.r, [['👍', 'ub']]);
  r = await a.P('react', { id: m.id, e: '👍' }, 'ua'); eq(r.body.r.map(x => x[1]).sort(), ['ua', 'ub']);
  r = await a.P('react', { id: m.id, e: '✅' }, 'ua'); eq(r.body.r.length, 3, 'more than one kind of reaction per person');
  eq((await a.P('react', { id: m.id, e: '💩' }, 'ua')).status, 400, 'only the fixed set');
  eq((await a.P('react', { id: m.id, e: '<b>' }, 'ua')).status, 400);
  eq((await a.P('react', { id: m.id }, 'ua')).status, 400);
  for (const who of ['uc', 'ux']) { // not in the group; ux is an app admin
    eq((await a.P('react', { id: m.id, e: '👍' }, who)).status, 404, who + ' cannot react');
    eq((await a.G('rx?c=' + g + '&from=0&to=999', who)).status, 404, who + ' cannot read reactions'); }
  eq((await a.P('react', { id: m.id, e: '👍' }, 'ud')).status, 403, 'no chat right');
  eq((await a.P('react', { id: 99999, e: '👍' }, 'ua')).status, 404);
  eq(srt((await a.G('rx?c=' + g + '&from=' + m.id + '&to=' + m.id, 'ub')).body.r[m.id]), ['✅ ua', '👍 ua', '👍 ub']);
  eq((await a.G('rx?c=' + g + '&from=5&to=2', 'ub')).status, 400);
  // the open chat hears of a change; another chat's reactions never come along
  const v = (await a.poll('ub')).v;
  r = await a.P('react', { id: m.id, e: '👍' }, 'ub'); eq(r.body.on, false, 'second tap takes it off'); eq(srt(r.body.r), ['✅ ua', '👍 ua']);
  let pa = await a.poll('ua', v, g); eq(pa.brx.c, g); eq(srt(pa.brx.r[m.id]), ['✅ ua', '👍 ua']); eq(pa.chats[0].unread, 0, 'a reaction is not an unread message');
  eq((await a.poll('ua', v)).brx, null, 'chat not open: no reaction event');
  await a.P('react', { id: m.id, e: '👍' }, 'ua'); await a.P('react', { id: m.id, e: '✅' }, 'ua');
  pa = await a.poll('ub', pa.v, g); eq(pa.brx.r[m.id], [], 'the last reaction taken off: an empty list');
  // a deleted message: reactions are gone from the answers and no new ones
  await a.P('react', { id: m.id, e: '🙏' }, 'ub'); await a.P('del', { id: m.id }, 'ua');
  eq((await a.P('react', { id: m.id, e: '👍' }, 'ub')).status, 404, 'no reaction on a deleted message');
  eq((await a.G('rx?c=' + g + '&from=0&to=999', 'ub')).body.r, {}, 'none shown for a deleted message');
  // someone who left
  const m2 = await a.say(g, 'ua', 'two'); await a.P('leave', { c: g }, 'ub');
  eq((await a.P('react', { id: m2.id, e: '👍' }, 'ub')).status, 404, 'left the group: cannot react');
});

await test('reactions and pins are rate limited', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub'), m = await a.say(d, 'ua', 'x'); let last;
  for (let i = 0; i < 41; i++) last = await a.P('react', { id: m.id, e: '👍' }, 'ua');
  eq(last.status, 429, 'the 41st reaction in a minute'); eq((await a.P('react', { id: m.id, e: '👍' }, 'ub')).status, 200, 'the other person is not held up');
  for (let i = 0; i < 21; i++) last = await a.P('pin', { id: m.id, on: i % 2 === 0 }, 'ua');
  eq(last.status, 429, 'the 21st pin in a minute');
});

await test('forward: text and photo, membership of both chats checked, marked as forwarded', async () => {
  const a = await chatApp(), src = await a.group('ua', 'Source', ['ub']), dst = await a.open('ua', 'uc'), other = await a.open('ub', 'uc');
  const m = await a.say(src, 'ub', 'rate list @Asha Test', { img: PIC, meta: { at: ['ua'] } });
  let r = await a.P('fwd', { id: m.id, to: [dst] }, 'ua'); eq(r.status, 200); eq(r.body.sent.length, 1); eq(r.body.sent[0].c, dst);
  const f = (await a.msgs(dst, 'uc')).pop();
  eq(f.id, r.body.sent[0].id); eq(f.u, 'ua', 'sent by the one who forwards'); eq(f.t, 'rate list @Asha Test'); eq(f.img, 1); eq(f.meta, { fwd: 1 }, 'marked forwarded; the mention is not carried over'); eq(f.re, null);
  eq((await a.G('img/' + f.id, 'uc')).body.img, PIC, 'the photo was copied for the new chat');
  eq((await a.G('img/' + f.id, 'ub')).status, 404, 'the copy belongs to the new chat only');
  await a.P('del', { id: m.id }, 'ub'); eq((await a.G('img/' + f.id, 'uc')).body.img, PIC, 'deleting the first message leaves the forwarded copy');
  const pc = await a.poll('uc'); eq(pc.chats.find(c => c.id === dst).unread, 1, 'the receiver gets it as a new message'); eq(pc.chats.find(c => c.id === dst).last.id, f.id);
  eq((await a.P('fwd', { id: m.id, to: [dst] }, 'ua')).status, 404, 'a deleted message cannot be forwarded');
  // membership
  const m2 = await a.say(src, 'ub', 'second'), secret = await a.say(other, 'ub', 'not for asha');
  eq((await a.P('fwd', { id: secret.id, to: [dst] }, 'ua')).status, 404, 'not from a chat I am not in');
  eq((await a.P('fwd', { id: secret.id, to: [dst] }, 'ux')).status, 404, 'an admin is no exception');
  eq((await a.P('fwd', { id: m2.id, to: [other] }, 'ua')).status, 404, 'not into a chat I am not in');
  eq((await a.P('fwd', { id: m2.id, to: [dst, other] }, 'ua')).status, 404, 'one wrong target: nothing is sent');
  eq((await a.msgs(dst, 'uc')).length, 1, 'nothing was posted by the refused requests');
  eq((await a.msgs(other, 'uc')).length, 1);
  eq((await a.P('fwd', { id: m2.id, to: [] }, 'ua')).status, 400); eq((await a.P('fwd', { id: m2.id, to: 'x' }, 'ua')).status, 400);
  eq((await a.P('fwd', { id: m2.id, to: ['a', 'b', 'c', 'd', 'e', 'f'].map(x => x.repeat(20)) }, 'ua')).status, 400, '5 chats at most');
  eq((await a.P('fwd', { id: m2.id, to: [dst] }, 'ud')).status, 403, 'no chat right');
  // several chats at once, the same chat too; a repeat with the same device id is not posted twice
  r = await a.P('fwd', { id: m2.id, to: [dst, src, dst], cid: 'fwd-test-0001' }, 'ua'); eq(r.body.sent.map(x => x.c), [dst, src]);
  const again = await a.P('fwd', { id: m2.id, to: [dst, src], cid: 'fwd-test-0001' }, 'ua'); eq(again.body.sent, r.body.sent, 'the repeat answers with the same messages');
  eq((await a.msgs(dst, 'uc')).filter(x => x.t === 'second').length, 1); eq((await a.msgs(src, 'ub')).filter(x => x.t === 'second').length, 2);
  // after leaving the source chat
  await a.P('leave', { c: src }, 'ua'); eq((await a.P('fwd', { id: m2.id, to: [dst] }, 'ua')).status, 404, 'left the chat: its messages cannot be forwarded');
});

await test('forward counts as sending (rate limit) and an unknown kind is refused', async () => {
  const a = await chatApp(), d = await a.open('ua', 'ub'), m = await a.say(d, 'ua', 'x');
  for (let i = 0; i < 28; i++) await a.say(d, 'ua', 'n' + i);
  eq((await a.P('fwd', { id: m.id, to: [d] }, 'ua')).status, 200, 'the 30th message of the minute');
  eq((await a.P('fwd', { id: m.id, to: [d] }, 'ua')).status, 429, 'the 31st is held back');
  a.DB.raw.prepare("UPDATE chat_msgs SET at = at - 120000").run();
  a.DB.raw.prepare("UPDATE chat_msgs SET kind = 'mystery', meta = '{\"k\":1}' WHERE id = ?").run(m.id);
  eq((await a.P('fwd', { id: m.id, to: [d] }, 'ua')).status, 400, 'a kind without a forward rule is not forwarded');
});

await test('pins: group admin or app admin in the group; either person in a chat of two; cap; unpin', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Packing', ['ub', 'ux']), d = await a.open('ub', 'uc');
  const ms = []; for (let i = 0; i < 7; i++) ms.push(await a.say(g, 'ub', 'note ' + i, i === 0 ? { img: PIC } : {}));
  eq((await a.P('pin', { id: ms[0].id }, 'ub')).status, 403, 'a plain member of a group cannot pin');
  eq((await a.P('pin', { id: ms[0].id }, 'uc')).status, 404, 'not in the group: not found');
  eq((await a.P('pin', { id: ms[0].id }, 'ud')).status, 403, 'no chat right');
  eq((await a.P('pin', { id: ms[0].id }, 'ua')).status, 200, 'the group admin pins');
  eq((await a.P('pin', { id: ms[0].id }, 'ua')).status, 200, 'pinning again changes nothing');
  eq((await a.P('pin', { id: ms[1].id }, 'ux')).status, 200, 'an app admin who is in the group pins');
  let pb = await a.poll('ub'); eq(pb.bx[g].pins.map(p => p.id), [ms[1].id, ms[0].id], 'newest pin first, for every member');
  eq(pb.bx[g].pins[1], { id: ms[0].id, u: 'ub', kind: 'text', t: 'note 0', img: 1, by: 'ua', at: pb.bx[g].pins[1].at });
  eq((await a.poll('uc')).bx[g], undefined, 'nothing of it for someone outside');
  for (const i of [2, 3, 4]) eq((await a.P('pin', { id: ms[i].id }, 'ua')).status, 200);
  const full = await a.P('pin', { id: ms[5].id }, 'ua'); eq(full.status, 400, '5 pins at most'); ok(/Unpin one first/.test(full.body.error.message || full.body.message || JSON.stringify(full.body)));
  eq((await a.P('pin', { id: ms[2].id, on: false }, 'ub')).status, 403, 'a plain member cannot unpin');
  eq((await a.P('pin', { id: ms[2].id, on: false }, 'ua')).status, 200);
  eq((await a.P('pin', { id: ms[5].id }, 'ua')).status, 200, 'room again after an unpin');
  // a deleted pinned message leaves the bar and frees its place
  await a.P('del', { id: ms[0].id }, 'ub');
  pb = await a.poll('ub'); eq(pb.bx[g].pins.map(p => p.id), [ms[5].id, ms[4].id, ms[3].id, ms[1].id]);
  eq((await a.P('pin', { id: ms[0].id }, 'ua')).status, 404, 'a deleted message cannot be pinned');
  eq((await a.P('pin', { id: ms[6].id }, 'ua')).status, 200);
  eq((await a.P('pin', { id: ms[2].id }, 'ua')).status, 400, 'full again');
  // the device hears of an unpin: the chat event comes, with the pins that are left
  const v = (await a.poll('ub')).v; await a.P('pin', { id: ms[6].id, on: false }, 'ux');
  pb = await a.poll('ub', v); eq(pb.chats.map(c => c.id), [g]); eq(pb.bx[g].pins.length, 4);
  // when the admin role moves on, so does the right to pin
  await a.P('leave', { c: g }, 'ua'); eq((await a.P('pin', { id: ms[2].id }, 'ua')).status, 404, 'left: not found');
  // chat of two: either person
  const x = await a.say(d, 'ub', 'address'), y = await a.say(d, 'uc', 'time');
  eq((await a.P('pin', { id: x.id }, 'uc')).status, 200); eq((await a.P('pin', { id: y.id }, 'ub')).status, 200);
  eq((await a.P('pin', { id: x.id, on: false }, 'ub')).status, 200, 'either person unpins');
  eq((await a.poll('uc')).bx[d].pins.map(p => p.id), [y.id]);
  eq((await a.P('pin', { id: x.id }, 'ux')).status, 404, 'an app admin outside the chat: not found');
  await a.P('pin', { id: y.id, on: false }, 'uc'); eq((await a.poll('uc')).bx[d], undefined, 'no pins left: no event');
});

done();
