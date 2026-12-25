// Chat and Tasks, the pending list of 25 Dec 2026 (client side). The functions are read from public/js and run alone (no browser).
// Made-up data only. Run: node --no-warnings tests/pending-chat-tasks-client.test.mjs   (the screens themselves: tests/tasks-ui.browser.mjs, part 10)
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, eq, ok, done } from './harness.mjs';

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = f => fs.readFileSync(path.join(PUB, 'js', f), 'utf8');
const line = (file, start) => { const l = read(file).split('\n').find(x => x.trimStart().startsWith(start)); if (!l) throw new Error(start + ' not found in ' + file); return l.trim(); };
const run = (src, names, ctx = {}) => vm.runInNewContext(src + '\n({' + names.join(',') + '})', ctx);

await test('CT7: the card actions of someone else are offered to the group admin and to an app admin, not in a chat of two', () => {
  const f = (admin, c) => run(line('chat-c.js', 'const tccBoss'), ['tccBoss'], { admin, TC: { me: 'ua' } }).tccBoss(c);
  eq(f(false, { kind: 'g', by: 'ua' }), true, 'I look after the group'); eq(f(false, { kind: 'g', by: 'ub' }), false); eq(f(true, { kind: 'g', by: 'ub' }), true, 'an app admin');
  eq(f(true, { kind: 'd', by: 'ub' }), false, 'a chat of two has no third person with a say'); eq(f(false, { kind: 'g', by: 'ua', ann: 1 }), false, 'an announcement chat: admins only');
  const src = read('chat-c.js'); for (const id of ['cted', 'ctx', 'cpx']) ok(new RegExp("id: '" + id + "'[^\\n]*tccBoss\\(c\\)").test(src), id + ' uses the rule');
});

await test('CT105: an announcement chat is read-only for everyone but admins, its maker too; only admins pin there', () => {
  const ro = (admin, c) => run(line('chat-d.js', 'const tcdRO'), ['tcdRO'], { admin, TC: { me: 'ua' } }).tcdRO(c);
  eq(ro(false, { ann: 1, by: 'ua' }), true, 'the maker who is no longer an admin only reads'); eq(ro(true, { ann: 1, by: 'ub' }), false); eq(ro(false, { by: 'ub' }), false, 'a normal group is not read-only');
  const pin = (admin, c) => run(line('chat-b.js', 'const canPin'), ['canPin'], { admin, TC: { me: 'ua' } }).canPin(c);
  eq(pin(false, { kind: 'g', by: 'ua', ann: 1 }), false); eq(pin(true, { kind: 'g', by: 'ub', ann: 1 }), true); eq(pin(false, { kind: 'g', by: 'ua' }), true, 'my own group: as before'); eq(pin(false, { kind: 'd' }), true);
  ok(/const boss = admin \|\| \(c\.by === TC\.me && !c\.ann\)/.test(read('chat.js')), 'the group window follows the same rule');
});

await test('CT87: a mention ends where the word ends, in Hindi and Gujarati too (the same pattern on the device and the server)', () => {
  const m = line('chat-b.js', 'const AT_END').match(/const AT_END = '([^']+)'/); ok(m, 'the pattern is there');
  const END = m[1].replace(/\\\\/g, '\\'), re = n => new RegExp('(^|[\\s(])@' + n + END, 'u');
  ok(re('राम').test('@राम कल आना')); ok(!re('राम').test('@रामायण')); ok(!re('राम').test('@रामा आओ'), 'a vowel sign continues the word');
  ok(re('મીના').test('@મીના, જુઓ')); ok(!re('મીના').test('@મીનાબેન')); ok(re('q').test('@q please')); ok(!re('q').test('@queue'));
  ok(fs.readFileSync(path.join(PUB, '..', 'functions', 'api', '[[path]].js'), 'utf8').includes("CHAT_AT_END = '" + m[1] + "'"), 'the server has the very same pattern');
  ok(!/\(\?!\[\\\\w\]\)/.test(read('chat-b.js')), 'the old ASCII-only rule is gone');
});

await test('CT66 and CT36: a refused photo is marked and not asked for again; the photo cache is bounded and keeps what is on screen', () => {
  const src = read('chat.js');
  ok(src.includes("if (TC.imgs[id] === '') return im.closest('.tcpic').classList.add('gone');"), 'a refused photo is not fetched again');
  ok(src.includes("class=\"tcpic${TC.imgs[m.id] === '' ? ' gone' : ''}\""), 'and is drawn as not available on every redraw');
  ok(/else TC\.imgs\[id\] = '';/.test(src), 'a refusal by the server is remembered too');
  const TC = { imgs: {} }; for (let i = 1; i <= 100; i++) TC.imgs[i] = 'data:image/png;base64,AAAA'; TC.imgs[101] = Promise.resolve('');
  const fn = src.slice(src.indexOf('const TC_IMG_KEEP'), src.indexOf('\n', src.indexOf('function tcImgTrim')) + 1) + src.split('\n')[src.split('\n').findIndex(l => l.startsWith('function tcImgTrim')) + 1];
  run(fn, ['tcImgTrim'], { TC, $: () => ({ querySelector: q => (q === '[data-pic="3"]' ? {} : null) }) }).tcImgTrim();
  eq(Object.keys(TC.imgs).length, 60, '60 are kept'); ok(3 in TC.imgs, 'the photo on screen stays'); ok(!(1 in TC.imgs) && 100 in TC.imgs, 'the oldest go'); ok(101 in TC.imgs, 'one still loading is not dropped');
  ok(/function tcaUrlTrim/.test(read('chat-a.js')) && /URL\.revokeObjectURL\(TCA\.urls\[k\]\)/.test(read('chat-a.js')), 'voice notes kept ready are bounded and let go');
});

await test('CT112: the preview of a quote and of the list line keeps the file name, the voice length and the link number, nothing else', () => {
  const { tcPrevMeta } = run(line('chat.js', 'const tcPrevMeta'), ['tcPrevMeta']);
  eq(tcPrevMeta({ name: 'Price list.pdf', fid: 'secretfileid', size: 5 }), { name: 'Price list.pdf', dur: null, t: null, ty: null, n: null });
  eq(tcPrevMeta({ dur: 12, data: 'AAAA' }).dur, 12); ok(!('data' in tcPrevMeta({ dur: 12, data: 'AAAA' })));
});

await test('CT116: the mute state of a chat changes only with the mute note of the same answer', () => {
  const src = read('chat-e.js');
  ok(!/b0\(e, x\);[\s\S]{0,200}delete TCE\.mute\[id\]; delete TCE\.men\[id\]; delete TCE\.menN\[id\]; \/\/ the 'emute'/.test(src), 'a chat note alone no longer clears it');
  ok(src.includes("for (const id of x.echats || []) { delete TCE.mute[id]; delete TCE.men[id]; delete TCE.menN[id]; }"), 'the mute note clears and then sets the chats of its answer');
});

await test('CT80: Info is offered to an admin on any announcement; the list leaves out the sender', () => {
  const src = read('chat-e.js'); ok(src.includes("(m.u === TC.me || (admin && !!c.ann)) && !m.pend && !m.del")); ok(src.includes("c.members.filter(x => x.id !== I.m.u)"));
});

await test('CT54: the board shows the columns that can hold a task of the chosen chip', () => {
  const TK = { chip: 'all' }, TKS = { todo: 1, doing: 1, waiting: 1, done: 1 }, f = c => { TK.chip = c; return run(line('tasks.js', 'const tkCols'), ['tkCols'], { TK, TKS }).tkCols(); };
  eq(f('all'), ['todo', 'doing', 'waiting', 'done']); eq(f('done'), ['done']); eq(f('waiting'), ['waiting']); for (const c of ['mine', 'given', 'overdue']) eq(f(c), ['todo', 'doing', 'waiting'], c);
});

await test('CT129: Hindi and Gujarati for the task activity lines and the labels that were English', () => {
  const src = read('i18n.js'), rows = src.split('\n').map(l => l.trim()).filter(l => l.startsWith('"') && l.split('|').length === 3).map(l => l.replace(/^"|",?$/g, '').split('|'));
  const has = en => rows.find(r => r[0] === en);
  for (const en of ['assigned to {0}', 'unassigned {0}', 'renamed to {0}', 'priority changed to {0}', 'repeat changed to {0}', 'due changed to {0}', 'time changed to {0}', 'project changed to {0}', 'checklist item added: {0}', 'checklist item removed: {0}',
    'checklist item renamed: {0}', 'checklist item ticked: {0}', 'checklist item unticked: {0}', 'made as the next repeat, due {0}', 'next repeat made, due {0}', 'reopened, moved to {0}', 'moved to {0}', 'created', 'description changed', 'due date removed', 'time removed',
    'removed from its project', 'comment added', 'comment deleted', 'Former user', 'Loading task…', 'Rename item', 'That project is already there', 'Overdue', 'No project', 'Voice note', '+ Add people', '+ Add person']) {
    const r = has(en); ok(r, 'there is a line for: ' + en); if (!r) continue;
    ok(/[\u0900-\u097F]/.test(r[1]), 'Hindi for: ' + en); ok(/[\u0A80-\u0AFF]/.test(r[2]), 'Gujarati for: ' + en);
    if (en.includes('{0}')) ok(r[1].includes('{0}') && r[2].includes('{0}'), 'the changing part is kept in: ' + en);
  }
  ok(/<span>\$\{esc\(a\.what\)\}<\/span>/.test(read('tasks.js')), 'the activity text is in its own element, so the translator sees the whole phrase');
});

await test('CT137, CT140, CT126, CT82: dead code gone; the subtitle has no stray dot; cut lists say so', () => {
  ok(!/tcxmore|tcxhide|data-xmore/.test(read('chat-all.js')), 'no More-button code in chat-all.js'); ok(!/tcxmore|tcxhide/.test(fs.readFileSync(path.join(PUB, 'css', 'app.css'), 'utf8')), 'nor its CSS');
  const t = read('tasks.js'); ok(t.includes(".filter(Boolean).join(' · ')") && !t.includes("' · by ' + esc(t.by_name)"), 'project and maker are joined only when both are there');
  ok(t.includes('d.activity_more ?'), 'the activity list says when older lines are left out'); ok(read('chat-c.js').includes('TCC.more ?'), 'the chat task list too');
});

done();
