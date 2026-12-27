// Client-side chat fixes (bug list f01-f06, client rows): checks run on the functions read from public/js, in a vm.
// Made-up data only. Run: node --no-warnings tests/fix-chat-client.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, eq, ok, done } from './harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JS = path.join(ROOT, 'public', 'js');
const read = f => fs.readFileSync(path.isAbsolute(f) ? f : path.join(JS, f), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// One top-level function or const: from the line that starts with `start` to the line where its braces close.
function block(file, start) {
  const lines = read(file).split('\n'), i = lines.findIndex(l => l.startsWith(start));
  if (i < 0) throw new Error(start + ' not found in ' + file);
  let depth = 0, seen = false;
  for (let j = i; j < lines.length; j++) {
    for (const ch of lines[j].replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '')) {
      if (ch === '{') { depth++; seen = true; } else if (ch === '}') depth--;
    }
    if (seen && depth === 0) return lines.slice(i, j + 1).join('\n');
    if (!seen && lines[j].trim().endsWith(';')) return lines.slice(i, j + 1).join('\n');
  }
  throw new Error('no end for ' + start);
}
const has = (file, text) => read(file).includes(text);
const sig = (file) => read(file);
const build = (ctx, names, extra = '') => vm.runInNewContext([...names].join('\n') + '\n' + extra, ctx);

// ---- F01-005: previews and captions cut by code point, not by code unit ----
const hiSurr = s => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(s);
await test('F01-005: a chat preview cut at 90 characters keeps an emoji whole', () => {
  const { tcPrev, tcCut } = build({ TC_KIND: {} }, [block('chat.js', 'function tcCut'), block('chat.js', 'const tcPrev')], '({ tcPrev, tcCut })');
  const txt = 'a'.repeat(89) + '😀b';
  const out = tcPrev({}, { t: txt });
  ok(!hiSurr(out), 'no lone high surrogate');
  eq(out, 'a'.repeat(89) + '😀', 'cut after the emoji');
  eq(tcCut('ab😀', 3), 'ab😀', 'code points');
});
await test('F01-005: the pin preview and the file caption use the same cut', () => {
  ok(has('chat-b.js', 'tcCut(String(m.t || \'\'), 140)'), 'pin preview uses tcCut');
  ok(!has('chat-b.js', '.slice(0, 140)'), 'no code-unit slice left in pin preview');
  ok(has('chat-a.js', 'tcCut(') && !has('chat-a.js', '.slice(0, 4000)'), 'caption uses tcCut');
});

// ---- F01-006: a failed message holds back later messages of the same chat ----
await test('F01-006: a later message waits while an earlier one has failed on the network', async () => {
  const log = [];
  let failA = true;
  const ctx = {
    TC: { me: 'A', M: {} }, TC_Q: {}, navigator: { onLine: true },
    tcShown: () => false, tcDraw: () => {}, toast: () => {}, failMsg: () => '', tcPoll: () => {},
    uid: () => 'x', tcApi: async (p, body) => {
      log.push(body.text);
      if (body.text === 'A' && failA) { const e = new Error('x'); e.code = 'unavailable'; throw e; }
      return { msg: { id: 100 + log.length, u: 'A', at: 1, t: body.text, img: 0 } };
    },
  };
  const { tcPost, tcResend, tcPost1 } = build(ctx, [block('chat.js', 'const TC_Q'), block('chat.js', 'function tcPost('), block('chat.js', 'async function tcPost1'), block('chat.js', 'function tcResend')], '({ tcPost, tcResend, tcPost1 })');
  const A = { id: 'pa', cid: 'ca', pend: true, c: 'c1', at: 1, t: 'A', img: 0, local: '' };
  const B = { id: 'pb', cid: 'cb', pend: true, c: 'c1', at: 2, t: 'B', img: 0, local: '' };
  ctx.TC.M.c1 = { list: [A, B] };
  tcPost('c1', A); await sleep(20);
  eq(A.fail, true, 'A failed');
  tcPost('c1', B); await sleep(20);
  eq(log.filter(t => t === 'B').length, 0, 'B is not sent while A is still failed');
  failA = false; tcResend(); await sleep(40);
  eq(log.join(','), 'A,A,B', 'A is sent before B');
});

// ---- F05-001: a user change (or a late answer after a reset) keeps the cursor at 0 ----
const takeCtx = (over = {}) => ({
  TC: { me: 'A', v: 50, chats: {}, M: {}, open: '', sel: 0, re: null, ph: '', imgs: {}, first: false, draft: {}, people: [], fails: 0, mark: -1, asap: false, ...over },
  TCA: { urls: {}, playing: 0 }, TCC: { tasks: null, vid: 0 }, TCE: { on: {}, typ: {}, men: {}, mute: {}, menN: {}, pend: null, tChat: '', tSent: 0 },
  TC_DR: { re: {}, ph: {} }, TC_EV: {}, URL: { revokeObjectURL() {} }, tcShown: () => false, tcBadge: () => {}, renderTab: () => {}, tcDraw: () => {}, tcMerge: () => {}, tcUserChanged: undefined,
});
await test('F05-001: after a user change the next poll asks from 0, not from the new answer version', () => {
  const ctx = takeCtx();
  const { tcTake, tcUserChanged } = build(ctx, [block('chat.js', 'function tcUserChanged'), block('chat.js', 'function tcTake')], '({ tcTake, tcUserChanged })');
  ctx.tcUserChanged = tcUserChanged;
  tcTake({ me: 'B', v: 60, ev: [] }, 50);
  eq(ctx.TC.v, 0, 'cursor reset');
  eq(ctx.TC.asap, true, 'poll again at once');
});
await test('F05-001: a late answer after a reset does not write its version back', () => {
  const ctx = takeCtx({ v: 0 });
  const { tcTake } = build(ctx, [block('chat.js', 'function tcTake')], '({ tcTake })');
  tcTake({ me: 'A', v: 60, ev: [] }, 50);
  eq(ctx.TC.v, 0, 'version not overwritten');
});
await test('F05-001: the same user with no reset still takes the new version', () => {
  const ctx = takeCtx();
  const { tcTake } = build(ctx, [block('chat.js', 'function tcTake')], '({ tcTake })');
  tcTake({ me: 'A', v: 60, ev: [] }, 50);
  eq(ctx.TC.v, 60, 'normal poll');
});

// ---- F05-002: a failed load does not start again at once ----
await test('F05-002: a failed page load of an open loaded chat waits before it asks again', async () => {
  let calls = 0; const timers = [];
  const ctx = {
    TC: { open: 'c1', M: {}, chats: { c1: { id: 'c1', last: { id: 10 } } }, keep: false },
    tcApi: async () => { calls++; if (calls > 5) return new Promise(() => {}); const e = new Error('x'); e.code = 'unavailable'; throw e; },
    tcMerge: () => {}, failMsg: () => 'fail', tcDraw: () => {}, tcShown: () => true, setTimeout: f => { timers.push(f); return 1; },
  };
  const { tcLoad } = build(ctx, [block('chat.js', 'function tcMerge'), block('chat.js', 'async function tcLoad')], '({ tcLoad })');
  ctx.TC.M.c1 = { list: [{ id: 5, at: 1, u: 'B', t: 'x' }], more: false, loaded: true, busy: false };
  await Promise.race([tcLoad('c1'), sleep(50)]);
  eq(calls, 1, 'one request, no tight loop');
  eq(timers.length, 1, 'a delayed retry is scheduled');
});

// ---- F05-003: a fresh poll is not held by a dead one (online, visible, own change) ----
const pollCtx = (over = {}) => {
  const calls = []; const ctx = {
    TC: { on: true, p: null, t: 0, v: 0, fails: 0, me: 'A', M: {}, open: '', idleN: 0, ...over },
    document: { hidden: false }, tcOn: () => true, tcShown: () => true, clearTimeout() {}, tcLoop: () => {}, TC_FAST: 4000, TC_SLOW: 30000,
    tcTake: () => {}, tcResend: () => { ctx.resent = (ctx.resent || 0) + 1; }, resent: 0, failMsg: () => '',
    tcApi: (p) => { calls.push(p); return calls.length === 1 ? new Promise(() => {}) : Promise.resolve({ v: 1, ev: [] }); },
  };
  return { ctx, calls };
};
await test('F05-003: a poll asked while one is in flight shares it, unless it is forced', () => {
  const { ctx, calls } = pollCtx();
  const { tcPoll } = build(ctx, [block('chat.js', 'function tcPoll')], '({ tcPoll })');
  const p1 = tcPoll(); const p2 = tcPoll();
  eq(p1 === p2, true, 'same promise');
  eq(calls.length, 1, 'one request');
});
await test('F05-003: a forced poll (online, visible, own change) starts at once', async () => {
  const { ctx, calls } = pollCtx();
  const { tcPoll } = build(ctx, [block('chat.js', 'function tcPoll')], '({ tcPoll })');
  tcPoll(); await Promise.race([tcPoll(true), sleep(50)]);
  eq(calls.length, 2, 'a second request went out at once');
});

// ---- F05-004: resend only when a connection comes back, not after every good poll ----
await test('F05-004: successful polls do not use up the resend tries', async () => {
  const { ctx } = pollCtx();
  ctx.tcApi = () => Promise.resolve({ v: 1, ev: [] });
  const { tcPoll } = build(ctx, [block('chat.js', 'function tcPoll')], '({ tcPoll })');
  for (let i = 0; i < 6; i++) await tcPoll(true);
  eq(ctx.resent, 0, 'no resend after plain successful polls');
});
await test('F05-004: resend runs once when the first poll after an outage succeeds', async () => {
  const { ctx } = pollCtx();
  let fail = true; ctx.tcApi = () => fail ? Promise.reject(Object.assign(new Error('x'), { code: 'unavailable' })) : Promise.resolve({ v: 1, ev: [] });
  const { tcPoll } = build(ctx, [block('chat.js', 'function tcPoll')], '({ tcPoll })');
  await tcPoll(true); fail = false; await tcPoll(true); await tcPoll(true);
  eq(ctx.resent, 1, 'one resend on recovery');
});

// ---- F05-005: a user change resets the mute and pop-up hold of the last person ----
await test('F05-005: tcUserChanged clears the mute state and the pop-up hold', () => {
  const ctx = takeCtx({ me: 'A' });
  ctx.TCE = { on: { x: 1 }, typ: { x: { u: 1 } }, men: { x: 1 }, mute: { c1: 0 }, menN: { c1: 2 }, pend: 'c1', tChat: 'c1', tSent: 5, pop: () => {} };
  const { tcUserChanged } = build(ctx, [block('chat.js', 'function tcUserChanged')], '({ tcUserChanged })');
  tcUserChanged();
  eq(Object.keys(ctx.TCE.mute).length, 0, 'mute cleared');
  eq(Object.keys(ctx.TCE.menN).length, 0, 'mention counts cleared');
  eq(ctx.TCE.pend, null, 'pop-up hold cleared');
  eq(ctx.TCE.tChat, '', 'typing note cleared');
});

// ---- F05-008: an idle Chat screen polls less often ----
await test('F05-008: after 10 quiet polls the Chat screen polls every 12 s, and 4 s when something happened', async () => {
  const delays = [];
  const { ctx } = pollCtx({ idleN: 10 });
  ctx.setTimeout = (f, d) => { delays.push(d); return 1; };
  ctx.tcPoll = () => {};
  const { tcLoop } = build(ctx, [block('chat.js', 'function tcLoop')], '({ tcLoop })');
  tcLoop(); eq(delays[0], 12000, 'idle back-off');
  ctx.TC.idleN = 0; tcLoop(); eq(delays[1], 4000, 'busy again');
});
await test('F05-008: an empty poll counts as quiet, a poll with events resets the count', async () => {
  const { ctx } = pollCtx();
  ctx.tcApi = () => Promise.resolve({ v: 1, ev: [] });
  const { tcPoll } = build(ctx, [block('chat.js', 'function tcPoll')], '({ tcPoll })');
  await tcPoll(true); await tcPoll(true);
  eq(ctx.TC.idleN, 2, 'two quiet polls');
  ctx.tcApi = () => Promise.resolve({ v: 2, ev: [{ k: 'msg' }] });
  await tcPoll(true);
  eq(ctx.TC.idleN, 0, 'reset by events');
});

// ---- F05-009: the 1-second timer in chat-e.js runs only while the chat is open and someone is typing ----
await test('F05-009: chat-e.js does not start a timer when the file loads', () => {
  ok(!/^setInterval\(/m.test(sig('chat-e.js')), 'no unconditional setInterval');
  ok(has('chat-e.js', 'function tceKick'), 'the timer is started by tceKick');
});
await test('F05-009: the typing timer stops itself when the chat is not on screen', () => {
  let cleared = 0;
  const ctx = { TC: { on: true }, TCE: { tmr: 7, n: 0, typ: {} }, tcShown: () => false, document: { hidden: false }, clearInterval: () => { cleared++; }, setInterval: () => 9, tceDecor: () => {} };
  const { tceKick, tceTick } = build(ctx, [block('chat-e.js', 'function tceTick'), block('chat-e.js', 'function tceKick')], '({ tceKick, tceTick })');
  tceTick();
  eq(cleared, 1, 'stopped');
  eq(ctx.TCE.tmr, 0, 'timer cleared');
});

// ---- F06-005: the app icon badge counts chat unread too ----
await test('F06-005: the desktop badge counts chat unread messages', () => {
  const log = [];
  const ctx = { ntOn: () => true, NN: [], DESK: { app: { dock: { setBadge: s => { log.push(s); return Promise.resolve(); } } } }, tcOn: () => true, tcUnread: () => 3 };
  const { ntBadge } = build(ctx, [block('extras.js', 'function ntBadge')], '({ ntBadge })');
  ntBadge();
  eq(log[0], '3', 'badge shows the chat count');
});
await test('F06-005: the chat counters refresh the desktop badge and the bell', () => {
  ok(has('chat.js', 'window.ntRefresh'), 'tcBadge calls the bell and badge refresh');
  ok(has('extras.js', 'window.ntRefresh = ntRefresh'), 'the refresh is exported');
});

// ---- F06-006: the bell lists chats with a new mention ----
await test('F06-006: the bell gets an entry for each chat with an unread mention', () => {
  const ctx = { TC: { chats: { c1: { id: 'c1', name: 'Team', unread: 2, seen: 3 }, c2: { id: 'c2', name: 'Other', unread: 1, seen: 0 } } }, TCE: { men: { c1: 5, c2: 0 } }, tcOn: () => true, tcTitle: c => c.name, location: { hash: '' } };
  const { tcNotes } = build(ctx, [block('chat.js', 'function tcNotes')], '({ tcNotes })');
  const N = tcNotes();
  eq(N.length, 1, 'one chat with a mention');
  ok(/Team/.test(N[0].t), 'names the chat');
  N[0].go(); eq(ctx.location.hash, 'chat/c1', 'opens the chat');
});
await test('F06-006: the bell list includes the chat entries', () => {
  ok(has('extras.js', 'tcNotes'), 'notes() adds the chat entries');
});

// ---- F06-007: the mute text says what the badge really counts ----
await test('F06-007: the mute text matches the badge (a mention of a muted chat still counts)', () => {
  ok(!has('chat-e.js', 'is not counted on the Chat button'), 'old text gone');
  ok(has('chat-e.js', 'still counts on the Chat button'), 'new text says mentions count');
});

// ---- F06-008: Show more uses the cursor of the query that is shown ----
await test('F06-008: Show more after a changed query starts the new query from the newest', async () => {
  const calls = [];
  const ctx = {
    TCD: { hits: [], sq: 'xyz', sres: [{ c: 'c1', id: 1 }], snext: 99, sbusy: false, sseq: 0, st: 0, sqFor: 'abc', serr: '' },
    tcApi: async p => { calls.push(p); return { hits: [], next: 0 }; }, tcdDrawRes: () => {}, tcdLow: s => s, TC: { chats: {} },
  };
  const { tcdSearch } = build(ctx, [block('chat-d.js', 'async function tcdSearch')], '({ tcdSearch })');
  await tcdSearch(true);
  ok(calls.length >= 1 && !calls[0].includes('before='), 'no old cursor sent: ' + calls[0]);
});

// ---- F03-005: one task's busy state does not drop another task's tap ----
await test('F03-005: two different tasks can be changed at the same time', async () => {
  const calls = [];
  const ctx = {
    TCC: { busy: false, busySet: new Set() }, tccPut: () => {}, tccFail: () => {},
    tcApi: (p, body) => { calls.push(body.id); return new Promise(r => setTimeout(() => r({ msg: {} }), 10)); },
  };
  const { tccSet } = build(ctx, [block('chat-c.js', 'async function tccSet')], '({ tccSet })');
  const a = tccSet(1, { do: 'done' }), b = tccSet(2, { do: 'done' });
  eq(await b, true, 'second task sent');
  await a;
  eq(calls.join(','), '1,2', 'both requests went out');
});

// ---- F03-006: a second vote tap on the same poll is sent after the first one ----
await test('F03-006: two quick option taps on a multi-choice poll both reach the server', async () => {
  const sent = [];
  const ctx = {
    TC: { me: 'A' }, TCC: { voting: new Set(), queued: new Map() }, tcDraw: () => {}, tccPut: () => {}, tccFail: () => {},
    tcApi: (p, body) => { sent.push(body.opts.join('+')); return new Promise(r => setTimeout(() => r({ msg: {} }), 15)); },
  };
  const { tccVote, tccCount } = build(ctx, [block('chat-c.js', 'const tccCount'), block('chat-c.js', 'async function tccVote'), block('chat-c.js', 'async function tccSend')], '({ tccVote, tccCount })');
  const m = { id: 'mp', meta: { opts: ['x', 'y', 'z'], multi: true, votes: {} } }, c = {};
  const p1 = tccVote(c, m, 0); const p2 = tccVote(c, m, 1);
  await Promise.all([p1, p2]); await sleep(40);
  eq(sent.join(' then '), '0 then 0+1', 'the second tap is sent after the first');
  eq((m.meta.votes.A || []).join('+'), '0+1', 'the card shows both');
});

// ---- F03-007: readers of an announcement chat do not see the task and poll buttons ----
await test('F03-007: the new task/poll button and "Make a task" are hidden in an announcement chat for readers', () => {
  ok(has('chat-c.js', "id: 'cnew', icon: '☑', title: 'New task or poll', show: c => !tcdRO(c)"), 'cnew hidden for readers');
  ok(/id: 'cmk'[^\n]*show: \(c, m\) => !tcdRO\(c\) &&/.test(sig('chat-c.js')), 'cmk hidden for readers');
});

// ---- F01-007: a file that finishes after the chat was left says so ----
await test('F01-007: a file that is read after the chat was left shows a message', () => {
  ok(/if \(TC\.open !== c\.id\) return toast\(/.test(sig('chat-a.js')), 'toast when the chat was left');
});

done();
