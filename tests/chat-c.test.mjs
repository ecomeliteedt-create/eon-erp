// Team chat, group c: tasks and polls. Made-up data only. Run: node --no-warnings tests/chat-c.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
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
  const group = async (me, members, name = 'Packing Team') => (await P('group', { name, members }, me)).body.c;
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body; return { ...b, ev: b.ev || [], tasks: (b.ev || []).find(e => e.k === 'tasks'), msgs: (b.ev || []).filter(e => e.k === 'msg').map(e => e.m), cmsg: (b.ev || []).filter(e => e.k === 'cmsg').map(e => e.m) }; };
  const tasks = async who => (await G('tasks', who)).body.tasks;
  return { ...a, P, G, group, poll, tasks };
}

await test('tasks: create, the card, who may mark done / reopen / edit / cancel', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub', 'uc']);
  const r = await a.P('task', { c, title: '  Count the  <b>blue</b> shelf ', to: 'ub', due: '2030-01-15' }, 'ua');
  eq(r.status, 200); const m = r.body.msg, id = m.id;
  eq(m.kind, 'task'); eq(m.t, 'Count the <b>blue</b> shelf'); const noTk = x => { const { tk, ...rest } = x; return rest; }; ok(m.meta.tk, 'the card names its Tasks item (fix-chat-task-link)'); eq(noTk(m.meta), { title: 'Count the <b>blue</b> shelf', to: 'ub', due: '2030-01-15', st: 'open', db: null, da: null });
  eq((await a.G('msgs?c=' + c, 'uc')).body.msgs.pop().meta.st, 'open', 'the card is a message of the chat');
  // the assignee marks it done; a third member cannot
  eq((await a.P('taskset', { id, do: 'done' }, 'uc')).status, 403, 'not the assignee, not the creator');
  eq((await a.P('taskset', { id, do: 'edit', title: 'x' }, 'ub')).status, 403, 'the assignee cannot edit');
  eq((await a.P('taskset', { id, do: 'cancel' }, 'ub')).status, 403, 'the assignee cannot cancel');
  const before = (await a.poll('uc')).v;
  const d = await a.P('taskset', { id, do: 'done' }, 'ub'); eq(d.status, 200); eq(d.body.msg.meta.st, 'done'); eq(d.body.msg.meta.db, 'ub'); ok(d.body.msg.meta.da > 0);
  const live = await a.poll('uc', before, c); eq(live.msgs.length, 1, 'the open chat hears of the change'); eq(live.msgs[0].id, id); eq(live.msgs[0].meta.st, 'done');
  eq((await a.P('taskset', { id, do: 'edit', title: 'New' }, 'ua')).status, 400, 'a finished task is not edited');
  eq(noTk((await a.P('taskset', { id, do: 'open' }, 'ua')).body.msg.meta), { title: 'Count the <b>blue</b> shelf', to: 'ub', due: '2030-01-15', st: 'open', db: null, da: null }, 'the creator reopens');
  // edit: title, assignee (a member only), due
  eq((await a.P('taskset', { id, do: 'edit', to: 'ux' }, 'ua')).status, 400, 'the assignee must be in the chat');
  eq((await a.P('taskset', { id, do: 'edit', to: 'ud' }, 'ua')).status, 400);
  eq((await a.P('taskset', { id, do: 'edit', due: '2030-02-30' }, 'ua')).status, 400, 'not a real date');
  eq((await a.P('taskset', { id, do: 'edit', title: 'x'.repeat(201) }, 'ua')).status, 400);
  const e = await a.P('taskset', { id, do: 'edit', title: 'Count both shelves', to: 'uc', due: '' }, 'ua'); eq(e.status, 200);
  eq(noTk(e.body.msg.meta), { title: 'Count both shelves', to: 'uc', due: null, st: 'open', db: null, da: null }); eq(e.body.msg.t, 'Count both shelves');
  eq((await a.P('taskset', { id, do: 'done' }, 'ub')).status, 403, 'the old assignee can no longer mark it');
  eq((await a.P('taskset', { id, do: 'done' }, 'uc')).status, 200, 'the new assignee can');
  eq((await a.P('taskset', { id, do: 'nonsense' }, 'ua')).status, 400);
  // cancel
  const x = await a.P('taskset', { id, do: 'cancel' }, 'ua'); eq(x.body.msg.meta.st, 'x');
  eq((await a.P('taskset', { id, do: 'open' }, 'ua')).status, 404, 'a cancelled task is over');
  eq((await a.tasks('ua')).length, 0); eq((await a.tasks('uc')).length, 0);
});

await test('tasks: input rules, made from a message, no forging through send', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub']), c2 = await a.group('ub', ['uc'], 'Other');
  eq((await a.P('task', { c, title: '', to: 'ub' }, 'ua')).status, 400);
  eq((await a.P('task', { c, title: 'x'.repeat(201), to: 'ub' }, 'ua')).status, 400);
  eq((await a.P('task', { c, title: 'T', to: 'uc' }, 'ua')).status, 400, 'the assignee must be a member of that chat');
  eq((await a.P('task', { c, title: 'T', to: { a: 1 } }, 'ua')).status, 400);
  eq((await a.P('task', { c, title: 'T' }, 'ua')).status, 400);
  eq((await a.P('task', { c, title: 'T', to: 'ub', due: '15-01-2030' }, 'ua')).status, 400);
  eq((await a.P('task', { c, title: 'T', to: 'ub', due: 20300115 }, 'ua')).status, 400);
  eq((await a.P('send', { c, kind: 'task', text: 'T', meta: { title: 'T', to: 'ub', st: 'done' } }, 'ua')).status, 400, 'a task card cannot be made through send');
  eq((await a.P('send', { c, kind: 'poll', text: 'Q', meta: { q: 'Q', opts: ['a', 'b'], votes: { ub: [0] } } }, 'ua')).status, 400, 'a poll card cannot be made through send');
  // from a message: the card quotes it; the message must be in the same chat
  const src = (await a.P('send', { c, text: 'Please recount rack 4' }, 'ub')).body.msg, far = (await a.P('send', { c: c2, text: 'elsewhere' }, 'ub')).body.msg;
  eq((await a.P('task', { c, title: 'Recount rack 4', to: 'ub', re: far.id }, 'ua')).status, 400, 'a message of another chat is not accepted');
  const r = await a.P('task', { c, title: 'Recount rack 4', to: 'ua', re: src.id, cid: 'cid-12345678' }, 'ua'); eq(r.status, 200); eq(r.body.msg.re.id, src.id); eq(r.body.msg.re.t, 'Please recount rack 4'); eq(r.body.msg.meta.to, 'ua', 'a task for yourself');
  const again = await a.P('task', { c, title: 'Recount rack 4', to: 'ua', re: src.id, cid: 'cid-12345678' }, 'ua'); eq(again.body.msg.id, r.body.msg.id, 'sent twice (weak signal): one task');
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_tasks').get().n, 1);
  // a task id that is not a task
  eq((await a.P('taskset', { id: src.id, do: 'done' }, 'ub')).status, 404);
  eq((await a.P('taskset', { id: 999999, do: 'done' }, 'ub')).status, 404);
  eq((await a.P('taskset', { id: 'x', do: 'done' }, 'ub')).status, 404);
  // in a chat of two
  const d = (await a.P('open', { to: 'ub' }, 'ua')).body.c;
  eq((await a.P('task', { c: d, title: 'Call the courier', to: 'ub' }, 'ua')).status, 200);
  eq((await a.P('task', { c: d, title: 'T', to: 'uc' }, 'ua')).status, 400);
});

await test('tasks: only members see or change; leaving and removal take access away; an admin is no exception', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub', 'uc']);
  const id = (await a.P('task', { c, title: 'Pack the red boxes', to: 'ub', due: '2030-03-01' }, 'ua')).body.msg.id;
  const id2 = (await a.P('task', { c, title: 'Sweep the bay', to: 'uc' }, 'ub')).body.msg.id;
  for (const who of ['ux', 'ud']) { // an admin who is not in the chat; a user without the chat right
    const want = who === 'ud' ? 403 : 404;
    eq((await a.P('task', { c, title: 'T', to: 'ub' }, who)).status, want, who + ' create');
    eq((await a.P('taskset', { id, do: 'done' }, who)).status, want, who + ' done');
    eq((await a.P('taskset', { id, do: 'cancel' }, who)).status, want, who + ' cancel');
    if (who === 'ux') eq((await a.tasks(who)).length, 0, 'nothing in the list'); else eq((await a.G('tasks', who)).status, 403);
  }
  eq((await a.tasks('ua')).map(t => t.id), [id], 'the creator sees what they gave');
  eq((await a.tasks('ub')).map(t => t.id).sort(), [id, id2].sort(), 'given to me and given by me');
  eq((await a.tasks('uc')).map(t => t.id), [id2]);
  const t = (await a.tasks('ub')).find(x => x.id === id); eq([t.c, t.by, t.to, t.title, t.due, t.st], [c, 'ua', 'ub', 'Pack the red boxes', '2030-03-01', 'open']);
  // the count on the button comes with the poll answer
  eq((await a.poll('ub')).tasks.n, 1); eq((await a.poll('uc')).tasks.n, 1); eq((await a.poll('ua')).tasks.n, 0);
  const s1 = (await a.poll('ub')).tasks.sig; await a.P('taskset', { id, do: 'done' }, 'ub');
  const p2 = await a.poll('ub'); eq(p2.tasks.n, 0); ok(p2.tasks.sig !== s1, 'the mark changes when the list does'); await a.P('taskset', { id, do: 'open' }, 'ub');
  // ub is removed: no list, no change, no count; the creator still sees the task
  eq((await a.P('edit', { c, remove: ['ub'] }, 'ua')).status, 200);
  eq((await a.tasks('ub')).length, 0, 'removed: the tasks are gone from the list'); eq((await a.poll('ub')).tasks.n, 0);
  eq((await a.P('taskset', { id, do: 'done' }, 'ub')).status, 404, 'removed: cannot mark');
  eq((await a.P('taskset', { id: id2, do: 'cancel' }, 'ub')).status, 404, 'removed: cannot cancel their own');
  eq((await a.tasks('ua')).map(x => x.id), [id]);
  eq((await a.P('taskset', { id, do: 'edit', to: 'ub' }, 'ua')).status, 200, 'unchanged assignee who left: nothing to do');
  eq((await a.P('taskset', { id, do: 'edit', to: 'uc' }, 'ua')).body.msg.meta.to, 'uc', 'given to someone still in the chat');
  // uc leaves
  eq((await a.P('leave', { c }, 'uc')).status, 200);
  eq((await a.tasks('uc')).length, 0); eq((await a.P('taskset', { id, do: 'done' }, 'uc')).status, 404);
  // added again: access is back
  await a.P('edit', { c, add: ['ub'] }, 'ua'); eq((await a.tasks('ub')).map(x => x.id), [id2]);
  // the card deleted by its sender: the task is gone for everyone
  eq((await a.P('del', { id }, 'ua')).status, 200);
  eq((await a.tasks('ua')).length, 0); eq((await a.P('taskset', { id, do: 'done' }, 'ua')).status, 404);
});

await test('tasks and polls: a card that changes in a chat that is not open reaches the device', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub']), c2 = await a.group('ua', ['uc'], 'Second');
  const id = (await a.P('task', { c, title: 'One', to: 'ub' }, 'ua')).body.msg.id;
  const v = (await a.poll('ua')).v; await a.P('taskset', { id, do: 'done' }, 'ub');
  const p = await a.poll('ua', v, c2); eq(p.msgs.length, 0); eq(p.cmsg.map(m => [m.id, m.meta.st]), [[id, 'done']]);
  const q = await a.poll('uc', v); eq(q.cmsg.length, 0, 'not for someone outside that chat'); eq(JSON.stringify(q.ev).includes('One'), false);
  const o = await a.poll('ua', v, c); eq(o.cmsg.length, 0, 'the open chat gets it as a normal message event'); eq(o.msgs.length, 1);
});

await test('tasks: limits', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub']);
  const id = (await a.P('task', { c, title: 'Flip', to: 'ub' }, 'ua')).body.msg.id;
  let last; for (let i = 0; i < 61; i++) last = await a.P('taskset', { id, do: i % 2 ? 'open' : 'done' }, 'ub');
  eq(last.status, 429, 'at most 60 card changes a minute');
  eq((await a.P('taskset', { id, do: 'cancel' }, 'ua')).status, 200, 'another user is not held back');
  let r; for (let i = 0; i < 31; i++) r = await a.P('task', { c, title: 'T' + i, to: 'ub' }, 'ua');
  eq(r.status, 429, 'new cards count as messages: 30 a minute');
});

await test('polls: create, vote, change the vote, close', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub', 'uc']);
  const bad = [{ q: '', opts: ['a', 'b'] }, { q: 'Q', opts: ['a'] }, { q: 'Q', opts: ['a', 'A '] }, { q: 'Q', opts: ['a', ''] }, { q: 'Q', opts: Array.from({ length: 11 }, (_, i) => 'o' + i) }, { q: 'Q', opts: 'ab' }, { q: 'Q', opts: ['a', 5] }, { q: 'x'.repeat(301), opts: ['a', 'b'] }, { q: 'Q', opts: ['a', 'x'.repeat(101)] }];
  for (const b of bad) eq((await a.P('pollnew', { c, ...b }, 'ua')).status, 400, JSON.stringify(b).slice(0, 40));
  const r = await a.P('pollnew', { c, q: 'Lunch <i>when</i>?', opts: ['12:30', '1:00', '1:30'] }, 'ua'); eq(r.status, 200);
  const id = r.body.msg.id; eq(r.body.msg.kind, 'poll'); eq(r.body.msg.t, 'Lunch <i>when</i>?'); eq(r.body.msg.meta, { q: 'Lunch <i>when</i>?', opts: ['12:30', '1:00', '1:30'], multi: 0, closed: 0, votes: {} });
  eq((await a.P('vote', { id, opts: [0, 1] }, 'ub')).status, 400, 'one option only');
  eq((await a.P('vote', { id, opts: [3] }, 'ub')).status, 400); eq((await a.P('vote', { id, opts: [-1] }, 'ub')).status, 400); eq((await a.P('vote', { id, opts: ['0'] }, 'ub')).status, 400); eq((await a.P('vote', { id, opts: 0 }, 'ub')).status, 400);
  eq((await a.P('vote', { id, opts: [1] }, 'ub')).body.msg.meta.votes, { ub: [1] });
  const before = (await a.poll('ua')).v;
  eq((await a.P('vote', { id, opts: [2] }, 'uc')).body.msg.meta.votes, { ub: [1], uc: [2] }, 'who voted for what is visible');
  const live = await a.poll('ua', before, c); eq(live.msgs.map(m => m.meta.votes), [{ ub: [1], uc: [2] }], 'live for the open chat');
  eq((await a.P('vote', { id, opts: [0] }, 'ub')).body.msg.meta.votes, { ub: [0], uc: [2] }, 'the vote is changed, not added');
  eq((await a.P('vote', { id, opts: [] }, 'uc')).body.msg.meta.votes, { ub: [0] }, 'a vote can be taken back');
  eq((await a.P('pollclose', { id }, 'ub')).status, 403, 'only the creator closes');
  const cl = await a.P('pollclose', { id }, 'ua'); eq(cl.body.msg.meta.closed, 1); eq(cl.body.msg.meta.votes, { ub: [0] });
  eq((await a.P('vote', { id, opts: [1] }, 'ub')).status, 400, 'closed: no more votes'); eq((await a.P('vote', { id, opts: [] }, 'ub')).status, 400);
  eq((await a.G('msgs?c=' + c, 'uc')).body.msgs.pop().meta, { q: 'Lunch <i>when</i>?', opts: ['12:30', '1:00', '1:30'], multi: 0, closed: 1, votes: { ub: [0] } }, 'the final result stays');
  // more than one choice
  const m = (await a.P('pollnew', { c, q: 'Which days?', opts: ['Mon', 'Tue', 'Wed'], multi: true }, 'ub')).body.msg; eq(m.meta.multi, 1);
  eq((await a.P('vote', { id: m.id, opts: [2, 0, 2] }, 'ua')).body.msg.meta.votes, { ua: [0, 2] });
  eq((await a.P('vote', { id: m.id, opts: [1] }, 'ua')).body.msg.meta.votes, { ua: [1] });
});

await test('polls: only members vote or see; leaving takes access away; a deleted poll is gone', async () => {
  const a = await chatApp(), c = await a.group('ua', ['ub', 'uc']);
  const id = (await a.P('pollnew', { c, q: 'Tea or coffee?', opts: ['Tea', 'Coffee'] }, 'ua')).body.msg.id;
  const task = (await a.P('task', { c, title: 'T', to: 'ub' }, 'ua')).body.msg.id;
  eq((await a.P('vote', { id, opts: [0] }, 'ux')).status, 404, 'an admin who is not in the chat');
  eq((await a.P('pollclose', { id }, 'ux')).status, 404);
  eq((await a.P('pollnew', { c, q: 'Q', opts: ['a', 'b'] }, 'ux')).status, 404);
  eq((await a.P('vote', { id, opts: [0] }, 'ud')).status, 403, 'no chat right');
  eq((await a.P('vote', { id: task, opts: [0] }, 'ub')).status, 404, 'a task is not a poll'); eq((await a.P('pollclose', { id: task }, 'ua')).status, 404);
  eq((await a.P('vote', { id, opts: [1] }, 'ub')).status, 200);
  await a.P('edit', { c, remove: ['ub'] }, 'ua');
  eq((await a.P('vote', { id, opts: [0] }, 'ub')).status, 404, 'removed: cannot vote'); eq((await a.G('msgs?c=' + c, 'ub')).status, 404);
  eq((await a.G('msgs?c=' + c, 'uc')).body.msgs.find(m => m.id === id).meta.votes, {}, 'CT63: the vote of the person who was removed comes off the open poll at once');
  await a.P('leave', { c }, 'ua'); eq((await a.P('pollclose', { id }, 'ua')).status, 404, 'the creator who left cannot close');
  await a.P('edit', { c, add: ['ua'] }, 'uc'); eq((await a.P('del', { id }, 'ua')).status, 200);
  eq((await a.P('vote', { id, opts: [0] }, 'uc')).status, 404, 'deleted'); eq((await a.P('pollclose', { id }, 'ua')).status, 404);
  eq((await a.G('msgs?c=' + c, 'uc')).body.msgs.find(m => m.id === id).meta, null);
});
done();
