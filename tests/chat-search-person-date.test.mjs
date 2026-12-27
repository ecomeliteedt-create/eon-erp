// Team chat search: by word, by person and by day (India time), and the combinations. Made-up users and messages only.
// Run: node --no-warnings tests/chat-search-person-date.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'], aging: { pre: 'P' } });
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', in: 'va', chat: '' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'nochat' });
  a.seed('ops', 'ue', { name: 'Esha Test', role: 'staff' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const say = async (c, who, text) => (await P('send', { c, text }, who)).body.msg;
  // a search: words (q), a sender (who), days (from, to) in India time; empty values are left out
  const find = (caller, p = {}, as) => {
    const s = new URLSearchParams({ q: p.q || '', ...(p.who ? { who: p.who } : {}), ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}), ...(p.before ? { before: String(p.before) } : {}) });
    return G('dsearch?' + s.toString(), as || caller); // the caller: the third argument if given, else the first
  };
  const ins = a.DB.raw.prepare('INSERT INTO chat_msgs (chat, uid, at, body, ver) VALUES (?, ?, ?, ?, 1)');
  const ist = s => Date.parse(s + '+05:30'); // a moment in India time
  return { ...a, P, G, open, say, find, ins, ist };
}

/* ---------- by word (as before) ---------- */
await test('word search still works and is the same without filters', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  await a.say(c, 'ua', 'The Blue Shirt box is on rack 4'); await a.say(c, 'ub', 'no match here');
  const r = (await a.find('ub', { q: 'BLUE shirt' }, 'ub')).body;
  eq(r.hits.length, 1); eq(r.hits[0].u, 'ua'); eq(r.next, 0);
  eq((await a.find('ub', { q: 'b' }, 'ub')).status, 400, 'one letter is still too short');
  eq((await a.find('ub', {}, 'ub')).status, 400, 'nothing to search for is refused');
});

/* ---------- by person ---------- */
await test('person: only that sender, with or without words; still only my chats', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub'), g = (await a.P('group', { name: 'Team', members: ['ub', 'uc'] }, 'ua')).body.c;
  await a.say(c, 'ua', 'shirt from Asha'); await a.say(c, 'ub', 'shirt from Bala'); await a.say(g, 'ua', 'box from Asha'); await a.say(g, 'uc', 'box from Chitra');
  const r = (await a.find('ua', { who: 'ua' })).body;
  eq(r.hits.map(h => h.u), ['ua', 'ua'], 'only Asha, in two chats');
  eq(r.hits.map(h => h.c).sort(), [c, g].sort());
  eq((await a.find('ua', { who: 'ua', q: 'shirt' })).body.hits.map(h => h.u), ['ua'], 'words and a person together');
  eq((await a.find('ua', { who: 'uc' })).body.hits.map(h => h.u), ['uc'], 'Chitra is in the group, which I am in');
  eq((await a.find('ua', { who: 'ue' })).body.hits.length, 0, 'someone in none of my chats');
  eq((await a.find('uc', { who: 'ua' })).body.hits.map(h => h.c), [g], 'a person I do not share a chat with gives nothing more');
  eq((await a.find('ud', { who: 'ua' })).status, 403, 'no chat right');
  eq((await a.find('ua', { who: 'bad id with space' })).status, 400, 'a bad person id is refused');
});

/* ---------- by day (India time: a day starts at IST midnight) ---------- */
await test('date: a single day and a range, IST day boundaries, both days included', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  a.ins.run(c, 'ua', a.ist('2026-12-26T23:59:59'), 'late on the 26th shirt');   // IST 26th
  a.ins.run(c, 'ub', a.ist('2026-12-27T00:00:00'), 'first minute of the 27th shirt');
  a.ins.run(c, 'ua', a.ist('2026-12-27T23:59:59'), 'last second of the 27th shirt');
  a.ins.run(c, 'ub', a.ist('2026-12-28T00:00:00'), 'first minute of the 28th shirt');
  a.ins.run(c, 'ub', a.ist('2026-12-25T12:00:00'), 'old shirt');
  const txt = r => r.hits.map(h => h.s.replace('…', '')).sort();
  eq(txt((await a.find('ua', { q: 'shirt', from: '2026-12-27', to: '2026-12-27' })).body), ['first minute of the 27th shirt', 'last second of the 27th shirt']);
  eq(txt((await a.find('ua', { q: 'shirt', from: '2026-12-26', to: '2026-12-26' })).body), ['late on the 26th shirt']);
  eq((await a.find('ua', { q: 'shirt', from: '2026-12-26', to: '2026-12-28' })).body.hits.length, 4, 'a range, both ends included');
  eq((await a.find('ua', { q: 'shirt', from: '2026-12-28' })).body.hits.length, 1, 'from only: that day on');
  eq((await a.find('ua', { q: 'shirt', to: '2026-12-25' })).body.hits.length, 1, 'to only: up to that day');
  eq((await a.find('ua', { from: '2026-12-28', to: '2026-12-28' })).body.hits.length, 1, 'a day alone, with no words');
  eq((await a.find('ua', { from: '2026-12-27', to: '2026-12-26' })).status, 400, 'from after to is refused');
  eq((await a.find('ua', { from: '2026-02-30', to: '2026-12-26' })).status, 400, 'a date that does not exist');
  eq((await a.find('ua', { from: '27-12-2026' })).status, 400, 'a date in another shape');
});

/* ---------- combined ---------- */
await test('words, person and day together', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub'), other = await a.open('uc', 'ua');
  a.ins.run(c, 'ua', a.ist('2026-12-27T10:00:00'), 'pallet count from Asha');
  a.ins.run(c, 'ub', a.ist('2026-12-27T11:00:00'), 'pallet count from Bala');
  a.ins.run(c, 'ua', a.ist('2026-12-26T10:00:00'), 'pallet count from Asha on the 26th');
  a.ins.run(other, 'ua', a.ist('2026-12-27T12:00:00'), 'pallet count in a chat Bala is not in');
  const r = (await a.find('ub', { q: 'pallet', who: 'ua', from: '2026-12-27', to: '2026-12-27' }, 'ub')).body;
  eq(r.hits.length, 1, 'only the one that matches all three'); eq(r.hits[0].c, c); eq(r.hits[0].u, 'ua');
  eq((await a.find('ub', { q: 'pallet', who: 'ub', from: '2026-12-27', to: '2026-12-27' }, 'ub')).body.hits.map(h => h.u), ['ub']);
  eq((await a.find('ub', { q: 'pallet', from: '2026-12-26', to: '2026-12-27' }, 'ub')).body.hits.length, 3, 'no person: all in my chats');
});

/* ---------- what must not change ---------- */
await test('deleted messages are not found by person or day', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  const m = await a.say(c, 'ua', 'gone box');
  eq((await a.find('ub', { who: 'ua' }, 'ub')).body.hits.length, 1);
  await a.P('del', { id: m.id }, 'ua');
  eq((await a.find('ub', { who: 'ua' }, 'ub')).body.hits.length, 0, 'deleted: not found by person');
  eq((await a.find('ub', { q: 'gone', from: '2000-01-01', to: '2999-12-31' }, 'ub')).body.hits.length, 0, 'deleted: not found by word or day');
});
await test('a user cannot see messages from a chat they are not in, with any filter', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub');
  a.ins.run(c, 'ua', a.ist('2026-12-27T10:00:00'), 'private pallet');
  for (const p of [{ q: 'pallet' }, { who: 'ua' }, { from: '2026-12-27', to: '2026-12-27' }, { q: 'pallet', who: 'ua', from: '2026-12-27', to: '2026-12-27' }])
    eq((await a.find('uc', p, 'uc')).body.hits.length, 0, JSON.stringify(p));
});
await test('paging still works with a person and a day', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub'), other = await a.open('ub', 'uc');
  for (let i = 0; i < 35; i++) a.ins.run(c, 'ua', a.ist('2026-12-27T10:00:00') + i, 'pallet count ' + i);
  for (let i = 0; i < 5; i++) a.ins.run(c, 'ub', a.ist('2026-12-27T10:00:00') + i, 'pallet from Bala ' + i);
  const r1 = (await a.find('ub', { q: 'pallet', who: 'ua', from: '2026-12-27', to: '2026-12-27' }, 'ub')).body;
  eq(r1.hits.length, 30); ok(r1.next > 0, 'more to read');
  const r2 = (await a.find('ub', { q: 'pallet', who: 'ua', from: '2026-12-27', to: '2026-12-27', before: r1.next }, 'ub')).body;
  eq(r2.hits.length, 5); eq(r2.next, 0);
  eq(new Set([...r1.hits, ...r2.hits].map(h => h.id)).size, 35, 'every match once');
  ok(r2.hits.every(h => h.u === 'ua'));
  // 2,100 newer messages in a chat that is not mine: an ask with a filter finds nothing in its window and says where to go on
  for (let i = 0; i < 2100; i++) a.ins.run(other, 'ub', a.ist('2026-12-27T10:00:00') + i, 'filler pallet ' + i);
  const w1 = (await a.find('ua', { q: 'pallet', who: 'ub', from: '2026-12-27', to: '2026-12-27' })).body;
  eq(w1.hits.length, 0); ok(w1.next > 0, 'more to look at');
});
await test('the search limit per minute still applies with filters', async () => {
  const a = await chatApp(), c = await a.open('ua', 'ub'); await a.say(c, 'ua', 'limit test');
  let busy = 0; for (let i = 0; i < 125; i++) { const r = await a.find('ua', { who: 'ua' }); if (r.status === 429) busy++; }
  ok(busy > 0, 'some asks are refused in one minute: ' + busy);
});
done();
