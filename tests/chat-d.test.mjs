// Team chat, part d: ERP link cards, announcement chats, search in messages. Made-up data only.
// Run: node --no-warnings tests/chat-d.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'], aging: { pre: 'P' } }); a.DB.raw.prepare("INSERT INTO counters (k, v) VALUES ('piece', 500)").run(); // CT12: piece labels start with P here, and 500 piece numbers were given out
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', in: 'va', chat: '' } });
  a.seed('roles', 'edponly', { name: 'EDP Only', rights: { edp: 'vae' } });
  a.seed('roles', 'outonly', { name: 'Dispatch desk', rights: { out: 'va' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' }); // batch 2: chat fixtures use staff (a view-only role has no chat write right, see batch2-server.test.mjs)
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'nochat' });
  a.seed('ops', 'ue', { name: 'Esha Test', role: 'edponly' });
  a.seed('ops', 'uo', { name: 'Omar Test', role: 'outonly' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  a.seed('ops', 'uy', { name: 'Second Admin', role: 'admin' });
  a.seed('ops', 'uz', { name: 'Gone Test', role: 'staff', active: false });
  // records to link to
  a.seed('products', 'p1', { name: 'Test Shirt', code: 'TS100', sizes: ['M', 'L'], skuS: { L: 'TS100-LARGE' }, sale: 499 });
  a.seed('txns', 't1', { type: 'in', no: 'CH-0007', date: '2026-12-01', party: 'Made Up Vendor', status: 'ok', lines: [{ pid: 'p1', size: 'M', qty: 12, loc: 'Main', rate: 250 }] });
  a.seed('txns', 't2', { type: 'out', no: 'DISP-0003', date: '2026-12-02', party: 'Made Up Buyer', status: 'ok', lines: [{ pid: 'p1', size: 'M', qty: 2, loc: 'Main', rate: 499 }] });
  a.seed('so', 's1', { no: 'SO-0001', party: 'Made Up Buyer', status: 'open', lines: [] });
  a.seed('po', 'o1', { no: 'PO-0001', party: 'Made Up Vendor', status: 'open', lines: [] });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const link = (c, who, meta) => P('send', { c, kind: 'dlink', meta }, who);
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body, ev = b.ev || [];
    return { ...b, chats: ev.filter(e => e.k === 'chat').map(e => e.chat), ann: Object.assign({}, ...ev.filter(e => e.k === 'dann').map(e => e.a)), again: ev.some(e => e.k === 'dagain') }; };
  const find = async (who, q, before = 0) => G('dsearch?q=' + encodeURIComponent(q) + (before ? '&before=' + before : ''), who);
  return { ...a, P, G, open, say, link, poll, find };
}

/* ---------- ERP links ---------- */
await test('link: a card holds the record type and its number only, read on the server', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  const r = await a.link(c, 'ua', { t: 'txn', id: 't1', n: 'FAKE-999', party: 'x', qty: 5 });
  eq(r.status, 200); eq(r.body.msg.kind, 'dlink');
  eq(r.body.msg.meta, { t: 'txn', id: 't1', ty: 'in', n: 'CH-0007' }, 'the number comes from the record, nothing else is kept');
  eq(r.body.msg.t, 'Inward CH-0007');
  ok(!/Vendor|250|12/.test(JSON.stringify([r.body.msg.meta, r.body.msg.t])), 'no party, rate or quantity');
  eq((await a.link(c, 'ua', { t: 'so', id: 's1' })).body.msg.meta, { t: 'so', id: 's1', n: 'SO-0001' });
  eq((await a.link(c, 'ua', { t: 'sku', id: 'p1', s: 'M' })).body.msg.meta, { t: 'sku', id: 'p1', s: 'M', n: 'TS100_M' });
  eq((await a.link(c, 'ua', { t: 'sku', id: 'p1', s: 'L' })).body.msg.meta.n, 'TS100-LARGE', 'a SKU code of its own');
  eq((await a.link(c, 'ua', { t: 'pc', id: 42, n: 'p000042' })).body.msg.meta, { t: 'pc', id: 42, n: 'P000042' });
  const got = (await a.G('msgs?c=' + c, 'ub')).body.msgs; eq(got.length, 5); eq(got[0].meta.n, 'CH-0007', 'the other person gets the card');
  eq((await a.poll('ub')).chats[0].last.t, 'Piece P000042', 'the list line is type and code');
});
await test('link: bad or unknown records are refused', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  for (const m of [null, 'x', [], {}, { t: 'pay', id: 't1' }, { t: 'txn' }, { t: 'txn', id: 'nope' }, { t: 'txn', id: 'a b' }, { t: 'sku', id: 'p1' }, { t: 'sku', id: 'p1', s: 'XXL' }, { t: 'sku', id: 't1', s: 'M' },
    { t: 'pc', id: 42, n: 'P000043' }, { t: 'pc', id: 0, n: 'P000000' }, { t: 'pc', id: 42, n: '<b>42' }, { t: 'pc', id: '42x', n: 'P000042' }, { t: 'so', id: 't1' }])
    eq((await a.link(c, 'ua', m)).status, 400, JSON.stringify(m));
  a.DB.raw.prepare("UPDATE docs SET deleted = 1 WHERE col = 'txns' AND id = 't1'").run();
  eq((await a.link(c, 'ua', { t: 'txn', id: 't1' })).status, 400, 'a deleted record');
  eq((await a.link(c, 'uc', { t: 'txn', id: 't2' })).status, 404, 'not in this chat: not found');
  eq((await a.G('msgs?c=' + c, 'ua')).body.msgs.length, 0, 'nothing was posted');
});
await test('link: the sender needs the right to see the record; an EDP-only user gets nothing through a card', async () => {
  const a = await chatApp(), ce = await a.open('ue', 'ua'), co = await a.open('uo', 'ua');
  // EDP-only: no card of any type, and the answer for a real record is the same as for one that does not exist (no way to test ids)
  const real = await a.link(ce, 'ue', { t: 'txn', id: 't1' }), none = await a.link(ce, 'ue', { t: 'txn', id: 'nope' });
  eq(real.status, 400); eq(real.body.error.message, none.body.error.message, 'same answer');
  ok(!/CH-0007/.test(JSON.stringify(real.body)), 'no number in the refusal');
  for (const m of [{ t: 'so', id: 's1' }, { t: 'po', id: 'o1' }, { t: 'sku', id: 'p1', s: 'M' }, { t: 'pc', id: 42, n: 'P000042' }]) eq((await a.link(ce, 'ue', m)).status, 400, m.t);
  // a dispatch-only role: dispatch yes, inward, orders and SKUs no
  eq((await a.link(co, 'uo', { t: 'txn', id: 't2' })).status, 200, 'own screen');
  for (const m of [{ t: 'txn', id: 't1' }, { t: 'so', id: 's1' }, { t: 'po', id: 'o1' }, { t: 'sku', id: 'p1', s: 'M' }, { t: 'pc', id: 42, n: 'P000042' }]) eq((await a.link(co, 'uo', m)).status, 400, 'no right: ' + m.t);
  eq((await a.link(co, 'ua', { t: 'po', id: 'o1' })).status, 400, 'staff without the purchase order right');
  eq((await a.link(await a.open('ux', 'ua'), 'ux', { t: 'po', id: 'o1' })).body.msg.meta, { t: 'po', id: 'o1', n: 'PO-0001' }, 'admin');
  // what the EDP-only receiver is sent: type, id and number, nothing of the record
  await a.link(ce, 'ua', { t: 'txn', id: 't1' });
  const m = (await a.G('msgs?c=' + ce, 'ue')).body.msgs.pop();
  eq(Object.keys(m.meta).sort(), ['id', 'n', 't', 'ty']); eq(m.t, 'Inward CH-0007');
  eq((await a.call('GET', 'doc/txns/t1', null, 'ue')).status, 403, 'and the record itself stays closed for them');
});
await test('link: a user limited to one facility cannot link a challan of another', async () => {
  const a = await chatApp();
  a.seed('ops', 'uf', { name: 'Fac Test', role: 'staff', facs: ['Other'] });
  const c = await a.open('uf', 'ua');
  eq((await a.link(c, 'uf', { t: 'txn', id: 't1' })).status, 400);
});

/* ---------- announcements ---------- */
await test('announcements: only an admin makes one; only admins and its own admin post; the others read', async () => {
  const a = await chatApp();
  eq((await a.P('dann', { name: 'Notices', members: ['ub'] }, 'ua')).status, 403, 'staff cannot make one');
  eq((await a.P('dann', { name: '', members: ['ub'] }, 'ux')).status, 400);
  eq((await a.P('dann', { name: 'Notices', members: [] }, 'ux')).status, 400);
  eq((await a.P('dann', { name: 'Notices', members: ['ud'] }, 'ux')).status, 400, 'a user without chat');
  const c = (await a.P('dann', { name: 'Notices', members: ['ua', 'ub', 'uy'] }, 'ux')).body.c; ok(c);
  const m1 = await a.say(c, 'ux', 'Shop closed on Friday'); ok(m1.id);
  eq((await a.P('send', { c, text: 'ok' }, 'ua')).status, 403, 'a reader cannot post');
  eq((await a.P('send', { c, kind: 'dlink', meta: { t: 'txn', id: 't1' } }, 'ua')).status, 403, 'nor a card');
  eq((await a.P('send', { c, text: 'From the second admin' }, 'uy')).status, 200, 'another app admin in the chat posts');
  eq((await a.P('send', { c, text: 'x' }, 'uc')).status, 404, 'not a member: not found');
  const outside = (await a.P('dann', { name: 'Private notices', members: ['ua'] }, 'uy')).body.c;
  eq((await a.P('send', { c: outside, text: 'x' }, 'ux')).status, 404, 'an admin who is not in it stays out');
  eq((await a.G('msgs?c=' + outside, 'ux')).status, 404);
  // read marks and unread counts as in any chat
  const pa = await a.poll('ua'), ch = pa.chats.find(x => x.id === c);
  eq(ch.unread, 2); eq(pa.ann[c], 0, 'marked as an announcement chat, not for everyone'); eq(ch.kind, 'g');
  eq((await a.P('read', { c, id: ch.last.id }, 'ua')).body.seen, ch.last.id);
  const px = await a.poll('ux'); eq(px.chats.find(x => x.id === c).members.find(x => x.id === 'ua').seen, ch.last.id, 'the admin sees how far the reader has read');
  eq((await a.poll('ua')).chats.find(x => x.id === c).unread, 0);
  // a normal group is not marked
  const g = (await a.P('group', { name: 'Team', members: ['ub'] }, 'ua')).body.c;
  eq((await a.poll('ua')).ann[g], undefined); eq((await a.P('send', { c: g, text: 'hi' }, 'ub')).status, 200);
});
await test('announcements: a reader may leave; the one who looks after it cannot leave or be removed (no reader inherits the right to post)', async () => {
  const a = await chatApp(), c = (await a.P('dann', { name: 'Notices', members: ['ua', 'ub', 'uy'] }, 'ux')).body.c;
  eq((await a.P('leave', { c }, 'ux')).status, 400); eq((await a.P('edit', { c, remove: ['ux'] }, 'uy')).status, 400);
  eq((await a.P('leave', { c }, 'ua')).status, 200); eq((await a.G('msgs?c=' + c, 'ua')).status, 404);
  eq((await a.P('edit', { c, remove: ['ub'] }, 'ux')).status, 200); eq((await a.P('edit', { c, add: ['ua'], name: 'Notices 2' }, 'ux')).status, 200);
  eq((await a.P('edit', { c, name: 'Mine' }, 'ua')).status, 403, 'a reader cannot change it');
  eq(a.DB.raw.prepare('SELECT by FROM chat_rooms WHERE id = ?').get(c).by, 'ux');
});
await test('announcements for everyone: all users with chat are in, users made later too, and no one can leave', async () => {
  const a = await chatApp(), c = (await a.P('dann', { name: 'All staff', everyone: true }, 'ux')).body.c;
  const mem = () => a.DB.raw.prepare('SELECT uid FROM chat_members WHERE chat = ? AND gone = 0 ORDER BY uid').all(c).map(r => r.uid);
  eq(mem(), ['ua', 'ub', 'uc', 'ue', 'uo', 'ux', 'uy'], 'not the user without chat, not the paused one');
  await a.say(c, 'ux', 'Welcome all');
  eq((await a.P('leave', { c }, 'ua')).status, 400); eq((await a.P('edit', { c, remove: ['ua'] }, 'ux')).status, 400); eq((await a.P('edit', { c, add: ['ua'] }, 'ux')).status, 400);
  eq((await a.P('edit', { c, name: 'Everyone' }, 'ux')).status, 200, 'the name can still change');
  eq((await a.P('send', { c, text: 'hi' }, 'ue')).status, 403);
  eq((await a.poll('ue')).ann[c], 1);
  // a user made later: the first ask of their device puts them in
  a.seed('ops', 'un', { name: 'Nina New', role: 'staff' });
  eq((await a.G('msgs?c=' + c, 'un')).status, 404, 'not yet');
  const p1 = await a.poll('un'); ok(p1.again, 'told to ask again'); eq(p1.chats.length, 0);
  const p2 = await a.poll('un', p1.v); eq(p2.chats.map(x => x.id), [c]); eq(p2.chats[0].unread, 0, 'old announcements are there to read, not counted as unread'); eq(p2.ann[c], 1);
  eq((await a.G('msgs?c=' + c, 'un')).body.msgs.length, 1);
  ok(!(await a.poll('un')).again, 'nothing more to join');
  await a.say(c, 'ux', 'Second notice'); eq((await a.poll('un')).chats[0].unread, 1);
  // a user without the chat right is never put in (the chat routes refuse them before anything runs)
  eq((await a.G('poll?since=0', 'ud')).status, 403); ok(!mem().includes('ud'));
});

/* ---------- search ---------- */
await test('search: my chats only, 2 letters at least, deleted messages left out', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub'), g = (await a.P('group', { name: 'Team', members: ['ub', 'uc'] }, 'ua')).body.c, other = await a.open('ub', 'uc');
  const m1 = await a.say(c, 'ua', 'The Blue Shirt box is on rack 4'); await a.say(g, 'ub', 'who has the blue shirt labels?'); const m3 = await a.say(other, 'ub', 'secret blue shirt plan');
  const del = await a.say(c, 'ua', 'blue shirt wrong message'); await a.P('del', { id: del.id }, 'ua');
  eq((await a.find('ua', 'b')).status, 400); eq((await a.find('ua', ' ')).status, 400); eq((await a.find('ua', 'x'.repeat(61))).status, 400);
  const r = (await a.find('ua', 'BLUE shirt')).body;
  eq(r.hits.map(h => h.c), [g, c], 'newest first, both my chats, not the chat I am not in, not the deleted one'); eq(r.next, 0);
  eq(r.hits[1].id, m1.id); eq(r.hits[1].u, 'ua'); ok(/Blue Shirt box/.test(r.hits[1].s));
  eq((await a.find('uc', 'blue shirt')).body.hits.map(h => h.c).sort(), [g, other].sort());
  eq((await a.find('ue', 'blue shirt')).body.hits.length, 0, 'someone in none of these chats');
  eq((await a.find('ud', 'blue shirt')).status, 403, 'no chat right');
  await a.P('leave', { c: g }, 'uc');
  eq((await a.find('uc', 'blue shirt')).body.hits.map(h => h.id), [m3.id], 'after leaving a group its messages are not found');
  eq((await a.find('ua', '%_')).body.hits.length, 0, 'signs are plain text, not patterns'); eq((await a.find('ua', 'b_ue')).body.hits.length, 0);
  // a long message: a short piece around the words
  await a.say(c, 'ub', 'x'.repeat(300) + ' needle here ' + 'y'.repeat(300));
  const s = (await a.find('ua', 'needle')).body.hits[0].s; ok(s.length < 150 && s.startsWith('…') && s.endsWith('…') && s.includes('needle here'), s);
});
await test('search: pages of 30, and a bounded window of messages per ask', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub'), other = await a.open('ub', 'uc');
  const ins = a.DB.raw.prepare("INSERT INTO chat_msgs (chat, uid, at, body, ver) VALUES (?, ?, ?, ?, 1)");
  for (let i = 0; i < 35; i++) ins.run(c, 'ua', 1000 + i, 'pallet count ' + i);
  const r1 = (await a.find('ub', 'pallet')).body; eq(r1.hits.length, 30); ok(r1.next > 0);
  const r2 = (await a.find('ub', 'pallet', r1.next)).body; eq(r2.hits.length, 5); eq(r2.next, 0);
  eq(new Set([...r1.hits, ...r2.hits].map(h => h.id)).size, 35, 'every match once');
  // 2,100 newer messages in a chat that is not mine: the first ask finds nothing in its window and says where to go on
  for (let i = 0; i < 2100; i++) ins.run(other, 'ub', 5000 + i, 'filler pallet ' + i);
  const w1 = (await a.find('ua', 'pallet')).body; eq(w1.hits.length, 0); ok(w1.next > 0, 'more to look at');
  const w2 = (await a.find('ua', 'pallet', w1.next)).body; eq(w2.hits.length, 30); ok(w2.hits.every(h => h.c === c));
});
done();
