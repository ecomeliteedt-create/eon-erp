// Chat and Tasks, bug batch 1: client-side checks. The functions are read from public/js and run alone (no browser).
// Made-up data only. Run: node --no-warnings tests/chat-tasks-b1-client.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, eq, ok, done } from './harness.mjs';

const JS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'js');
const read = f => fs.readFileSync(path.join(JS, f), 'utf8');
// One top-level function or const (from the line that starts with `start` to the line where its braces close).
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
const run = (files, names, ctx = {}) => vm.runInNewContext(files.map(([f, n]) => block(f, n)).join('\n') + '\n({' + names.join(',') + '})', ctx);
const defer = () => { let res, rej; const p = new Promise((a, b) => { res = a; rej = b; }); return { p, res, rej }; };
const tick = () => new Promise(r => setTimeout(r, 0));

await test('CT33 + CT34: a read is asked per chat; a newer one asked meanwhile is asked next; the count is cleared only when all is read', async () => {
  const calls = [], pend = [];
  const ctx = { TC_READ: {}, TC: { chats: { c1: { seen: 0, unread: 2, last: { id: 9 } } } }, tcBadge() {}, tcDrawList() {},
    tcApi: (name, body) => { calls.push(body); const d = defer(); pend.push(d); return d.p; } };
  const api = run([['chat.js', 'async function tcRead(']], ['tcRead'], ctx);
  const first = api.tcRead('c1', 5); await tick();
  api.tcRead('c1', 9); await tick(); // while the first is in flight: queued, not sent
  eq(calls.length, 1, 'the second ask waits for the first');
  pend[0].res({ seen: 5 }); await tick(); await tick();
  eq(calls.length, 2, 'the newer message is asked next, not dropped');
  eq(calls[1].id, 9, 'asked for the newest');
  eq(ctx.TC.chats.c1.unread, 2, 'still unread while the newest is not yet read');
  pend[1].res({ seen: 9 }); await first; await tick();
  eq(ctx.TC.chats.c1.unread, 0, 'cleared once read up to the newest');
  // a read that moves the marker up to some message, but a newer one has come since: the count stays
  ctx.TC.chats.c2 = { seen: 0, unread: 3, last: { id: 20 } };
  const p = api.tcRead('c2', 10); await tick(); pend[2].res({ seen: 10 }); await p; await tick();
  eq(ctx.TC.chats.c2.unread, 3, 'a message that came meanwhile stays counted');
});

await test('CT38: the day of a chat message is the server (Indian) day, whatever the device clock', () => {
  const line = block('chat.js', 'const tcDayOf');
  const tcDayOf = vm.runInNewContext(line.replace(/^const tcDayOf = /, '').replace(/;$/, '') , { window: { cfClockOff: 0 } });
  eq(tcDayOf(Date.UTC(2026, 11, 24, 20, 0)), '2026-12-25', '20:00 UTC on 24 Dec is 01:30 IST on 25 Dec');
  eq(tcDayOf(Date.UTC(2026, 11, 25, 5, 0)), '2026-12-25', '05:00 UTC is 10:30 IST');
  const off = vm.runInNewContext(line.replace(/^const tcDayOf = /, '').replace(/;$/, ''), { window: { cfClockOff: 3600000 } });
  eq(off(Date.UTC(2026, 11, 24, 20, 0)), '2026-12-25', 'a device an hour fast gets the same day from the server clock offset');
});

await test('CT1: a different person on the same tab gets none of the last person\'s chat or photos', () => {
  const revoked = []; const TCA = { urls: { v1: 'blob:1' }, playing: 3, audio: null };
  const ctx = { TC: { chats: { a: 1 }, M: { a: 2 }, open: 'a', v: 5, first: false, imgs: { m1: 'data' }, draft: { a: 'hi' }, people: [1], re: { id: 1 }, ph: 'p' },
    TC_DR: { re: { a: 1 }, ph: { a: 'p' } }, TCA, URL: { revokeObjectURL: u => revoked.push(u) }, TCC: { tasks: [1], vid: 3 }, TCE: { on: { a: 1 }, typ: { a: 1 }, men: { a: 1 } } };
  const api = run([['chat.js', 'function tcUserChanged']], ['tcUserChanged'], ctx);
  api.tcUserChanged();
  eq(ctx.TC.chats, {}, 'chat list cleared'); eq(ctx.TC.imgs, {}, 'photos cleared'); eq(ctx.TC.draft, {}, 'drafts cleared');
  eq(ctx.TC.open, '', 'no chat open'); eq(revoked, ['blob:1'], 'voice links released'); eq(ctx.TCC.tasks, null, 'chat tasks cleared');
  eq(ctx.TCE.on, {}, 'presence cleared'); eq(ctx.TC_DR.re, {}, 'reply quotes cleared');
});

await test('CT39: a failed vote gives back only my own choice; the others\' votes that came meanwhile stay', async () => {
  const d = defer(); const m = { id: 7, meta: { q: 'Pick', opts: ['x', 'y', 'z'], votes: { me: [0], other: [1] } } };
  const ctx = { TC: { me: 'me' }, TCC: { voting: new Set(), queued: new Map() }, tcApi: () => d.p, tcDraw() {}, tccPut() {}, tccFail() {},
    tccCount: p => ({ mine: ((p.votes || {}).me || []) }) };
  const api = run([['chat-c.js', 'async function tccVote('], ['chat-c.js', 'async function tccSend(']], ['tccVote'], ctx);
  const p = api.tccVote('c', m, 2); await tick();
  m.meta = { ...m.meta, votes: { ...m.meta.votes, third: [0] } }; // another person's vote arrives while the request is out
  d.rej(Object.assign(new Error('nope'), { code: 'unavailable' })); await p;
  eq(m.meta.votes, { me: [0], other: [1], third: [0] }, 'my vote is back as it was; the others are kept');
});

await test('CT19: an answer for a task tapped earlier does not replace the task shown now', async () => {
  const pend = {}; const TK = { open: '', det: null };
  const ctx = { TK, tkDraw() {}, toast() {}, tkErr: () => '', tkGet: p => (pend[p] = defer()).p };
  const api = run([['tasks.js', 'async function tkOpen(']], ['tkOpen'], ctx);
  const a = api.tkOpen('A'); const b = api.tkOpen('B'); await tick();
  pend['get?id=B'].res({ task: { id: 'B' } }); await b; await tick();
  pend['get?id=A'].res({ task: { id: 'A' } }); await a; await tick();
  eq(TK.det && TK.det.task.id, 'B', 'the task shown is the one tapped last');
  eq(TK.open, 'B', 'and it is the open one');
});

await test('CT42: the people for the assignee picker are read again after a minute', async () => {
  let calls = 0; const TK = { people: null, peopleAt: 0 };
  const ctx = { TK, tkMe: () => 'ua', tkGet: async p => { calls++; eq(p, 'people', 'R81: read from tasks/people'); return { people: [{ id: 'ua', name: 'Asha Test' }] }; }, cmp: (a, b) => (a < b ? -1 : a > b ? 1 : 0), Date };
  const api = run([['tasks.js', 'async function tkPeople(']], ['tkPeople'], ctx);
  await api.tkPeople(); await api.tkPeople(); eq(calls, 1, 'a second ask within the minute uses the list');
  TK.peopleAt = Date.now() - 61000; await api.tkPeople(); eq(calls, 2, 'after a minute it is read again');
});

await test('CT44: the task search also finds words in the description, the checklist, the due date and the priority', () => {
  const TKP = { low: 'Low', normal: 'Medium', high: 'High', urgent: 'Urgent' };
  const TK = { q: '', chip: 'all', list: [{ title: 'Count rack', description: 'Shelf SKU-77 pallet', items: [{ text: 'Check the box' }], due: '2026-12-30', priority: 'high', assignees: [] }] };
  const api = run([['tasks.js', 'function tkVis()']], ['tkVis'], { TK, TKP });
  const find = q => { TK.q = q; return api.tkVis().length; };
  eq(find('sku-77'), 1, 'description'); eq(find('check the box'), 1, 'checklist item');
  eq(find('2026-12-30'), 1, 'due date'); eq(find('high'), 1, 'priority'); eq(find('nothing like this'), 0, 'no match');
});

await test('CT18: the project chosen in the new-task form stays chosen when the form is drawn again', () => {
  const els = {}; const el = id => (els[id] = els[id] || { id, innerHTML: '', value: '' });
  const TK = { projects: [{ id: 'p1', name: 'North' }], nw: { ass: [], items: [], pri: 'normal', rep: 'never', proj: 'p1' } };
  const TKP = { low: 'Low', normal: 'Medium' }, TKR = { never: 'Never' };
  const ctx = { TK, TKP, TKR, $: id => el(id), esc: s => String(s), tkAv: () => '' };
  const api = run([['tasks.js', 'function tkNewDraw()']], ['tkNewDraw'], ctx);
  api.tkNewDraw();
  eq(els.tkNPj.value, 'p1', 'the project is still the one chosen');
});

await test('CT41: a draft comment, a new checklist item and the focus survive a redraw of the same task', () => {
  const els = {}; const el = id => (els[id] = els[id] || { id, value: '' });
  const keep = { cm: '', it: '' };
  const ctx = { TK: { shown: 't1', det: { task: { id: 't1' } } }, $: id => (els[id] || null), document: { activeElement: { id: 'tkCmT' } }, toast() {}, tkCmGrow() {} };
  Object.assign(els, { tkCmT: { id: 'tkCmT', value: 'half written' }, tkNewItem: { id: 'tkNewItem', value: 'Label' }, tkDet: { contains: () => true } });
  const api = run([['tasks.js', 'function tkKeepDraft()'], ['tasks.js', 'function tkRestoreDraft(']], ['tkKeepDraft', 'tkRestoreDraft'], ctx);
  const k = api.tkKeepDraft();
  eq(k.cm, 'half written'); eq(k.it, 'Label'); eq(k.focus, 'tkCmT');
  // the detail is redrawn: the new elements are empty
  els.tkCmT = { id: 'tkCmT', value: '', focus() { this.focused = true; } }; els.tkNewItem = { id: 'tkNewItem', value: '' };
  api.tkRestoreDraft(k);
  eq(els.tkCmT.value, 'half written', 'comment back'); eq(els.tkNewItem.value, 'Label', 'item back'); ok(els.tkCmT.focused, 'focus back');
});

await test('CT43: a new month has no day chosen (the calendar handler resets it)', () => {
  const src = read('tasks.js');
  ok(/TK\.calM = tkShiftM\([^\n]*TK\.calDay = ''; return tkDraw\(\);/.test(src), 'the month handler clears the chosen day');
});

await test('CT37: a paused voice note resumes from where it stopped (its source is not set again)', () => {
  const src = read('chat-a.js');
  ok(src.includes('if (TCA.cur !== id) { a.src = TCA.urls[id]; TCA.cur = id; }'), 'the source is set only for another note');
  ok(!/a\.src = TCA\.urls\[id\]; TCA\.playing = id; await a\.play\(\);/.test(src), 'no unconditional reload on resume');
});

await test('CT50 + CT23 guard: the chat task date has the same range on the input and in the check', () => {
  const src = read('chat-c.js');
  ok(src.includes('id="tccDue" min="2020-01-01" max="2099-12-31"'), 'the date input has the range');
  ok(src.includes("due > '2099-12-31'") && src.includes('Choose a date between 2020 and 2099'), 'the form refuses a date out of range');
});

await test('CT1 (tasks side): a new person on the tab gets the tasks loaded for them, not the old list', () => {
  const TK = { who: 'ua', all: [{ id: 'x' }], list: [{ id: 'x' }], projects: [1], people: [1], peopleAt: 5, det: null, open: '', ready: true, err: '', nw: {}, shown: 'x' };
  let reloaded = 0;
  const ctx = { TK, canWrite: true, tkMe: () => 'ub', tab: 'tasks', tkCounts: () => ({}), tkRail() {}, TKCHIP: [], TKVIEW: [], tkVis: () => [], tkBoard: () => '', tkRows: () => '', tkCal: () => '', tkDetail() {}, tkLoad: () => { reloaded++; }, $: () => ({ innerHTML: '', hidden: false, scrollWidth: 0, clientWidth: 0, classList: { toggle() {} }, setAttribute() {}, querySelector: () => ({ classList: { toggle() {} } }) }), esc: s => s, TK_CHIP: null };
  ctx.TKCHIP = []; ctx.TKVIEW = []; ctx.TKVICO = {};
  const api = run([['tasks.js', 'function tkDraw()']], ['tkDraw'], ctx);
  api.tkDraw();
  eq(TK.all, [], 'the old list is dropped'); eq(TK.projects, [], 'projects dropped'); eq(reloaded, 1, 'and loaded again for the new person');
});

await test('CT35: each chat keeps its own draft: the text, the reply quote and the photo come back when I return to it', () => {
  const els = { tcIn: { value: 'half a note' }, tcDown: { hidden: false } };
  const TC = { open: 'a', chats: { a: { id: 'a', unread: 0 }, b: { id: 'b', unread: 0 } }, M: {}, draft: {}, re: { id: 'm9' }, ph: 'data:image/png;base64,AAAA', phx: ['data:image/png;base64,BBBB'], sigM: '', sel: 0 };
  const ctx = { TC, TC_DR: { re: {}, ph: {}, phx: {} }, $: id => els[id], tcGrow() {}, tcLoad() {}, Object: globalThis.Object };
  const api = run([['chat.js', 'function tcOpen(']], ['tcOpen'], ctx);
  api.tcOpen('b');
  eq(TC.re, null, 'the other chat has no quote'); eq(TC.ph, '', 'and no photo'); eq(TC.phx, [], 'and no more photos');
  els.tcIn.value = 'other chat text'; TC.re = { id: 'm3' };
  api.tcOpen('a');
  eq(TC.re, { id: 'm9' }, 'chat a gets its quote back'); eq(TC.ph, 'data:image/png;base64,AAAA', 'and its photo'); eq(TC.phx, ['data:image/png;base64,BBBB'], 'and its other photos of the batch');
  eq(els.tcIn.value, 'half a note', 'and its text');
  eq(TC.draft.b, 'other chat text', 'chat b kept its text');
});

await test('CT47: a quote of a message further up loads the older messages to show it', () => {
  const src = read('chat.js');
  ok(src.includes('} else return tcdJump(c.id, +q.dataset.q); return; } // CT47'), 'the quote click asks for the older page');
  ok(!src.includes('That message is further up. Show older messages to see it.'), 'the dead-end message is gone');
});

await test('CT23 (already fixed): switching chat while a voice note is recorded drops the clip, it is not sent to the old chat', () => {
  const src = read('chat-a.js');
  ok(src.includes('else if (TC.open !== R.c || !tcShown()) stop(false);'), 'the recording is stopped without sending when the chat changes');
  ok(src.includes('R.send = send;'), 'and only a send that was asked for is sent');
});

await test('CT20 (already fixed): the task list is re-read every minute while the tasks screen is open and visible', () => {
  const src = read('tasks.js');
  ok(/setInterval\(\(\) => \{ if \(tab === 'tasks' && !document\.hidden && TK\.ready && !TK\.busy\) tkLoad\(true\); \}, 60000\);/.test(src), 'a visibility-aware poll exists');
});

done();
