// Chat and Tasks, bug batch 2: client-side checks. The functions are read from public/js and run alone (no browser).
// Made-up data only. Run: node --no-warnings tests/chat-tasks-f64-b2-client.test.mjs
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
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tick = () => new Promise(r => setTimeout(r, 0));

const TEXT = vm.runInNewContext(block('chat.js', 'function tcUrlTail') + '\n' + block('chat.js', 'function tcText') + '\n({ tcText, tcUrlTail })', { esc });

await test('CT94: a host with no dot is not a link; a closing bracket after a link stays outside it', () => {
  ok(!/<a /.test(TEXT.tcText('open http://localhost:8080 now')), 'localhost is not linked');
  ok(/<a href="https:\/\/example\.com\/x"/.test(TEXT.tcText('go https://example.com/x. ok')), 'a real link is linked');
  eq(TEXT.tcText('go https://example.com/x).'), 'go <a href="https://example.com/x" target="_blank" rel="noopener noreferrer nofollow">https://example.com/x</a>).', 'the ) and . stay outside');
  const wiki = TEXT.tcText('(https://en.wikipedia.org/wiki/Foo_(bar))');
  ok(/href="https:\/\/en\.wikipedia\.org\/wiki\/Foo_\(bar\)"/.test(wiki), 'a balanced ( ) stays in the link: ' + wiki);
});

await test('CT90: a muted chat counts its unread messages that call me by name (the server count), not 1 for any', () => {
  const line = read('chat-e.js').split('\n').find(l => l.startsWith('TC.quietN = '));
  const expr = line.replace(/^TC\.quietN = /, '').replace(/;\s*\/\/.*$/, '');
  const quietN = vm.runInNewContext('(' + expr + ')', { TCE: { men: {}, menN: {} } });
  const ctx = { TCE: { men: { c1: 5 }, menN: { c1: 3 } } };
  const q = vm.runInNewContext('(' + expr + ')', ctx);
  eq(q({ id: 'c1', unread: 4, seen: 2 }), 3, 'three mentions: three');
  eq(q({ id: 'c1', unread: 4, seen: 5 }), 0, 'read past the newest mention: none');
  const q2 = vm.runInNewContext('(' + expr + ')', { TCE: { men: { c2: 5 }, menN: {} } });
  eq(q2({ id: 'c2', unread: 4, seen: 2 }), 1, 'count not known: 1');
  eq(typeof quietN, 'function');
});

await test('CT71: the same task change sent twice at once is sent once; a different one is not held back', async () => {
  const src = [block('tasks.js', 'const TK_BUSY'), block('tasks.js', 'async function tkOnce')].join('\n') + '\n({ tkOnce })';
  const { tkOnce } = vm.runInNewContext(src, {});
  let calls = 0; const rs = []; const pending = () => new Promise(r => { rs.push(r); });
  const first = tkOnce('mut:x', () => { calls++; return pending(); });
  const second = tkOnce('mut:x', () => { calls++; return pending(); });
  const other = tkOnce('mut:y', () => { calls++; return pending(); });
  await tick();
  eq(calls, 2, 'the duplicate is not run; the other change runs');
  rs.forEach(r => r()); await first; await second; await other;
  let again = 0; await tkOnce('mut:x', () => { again++; }); eq(again, 1, 'once it is back, the same change can be made again');
});

await test('CT56: the chat dialogs are moved out of the chat section (source)', () => {
  ok(/document\.querySelectorAll\('#v-chat dialog'\)\)\.forEach\(d => document\.body\.appendChild\(d\)\)/.test(read('chat-all.js')), 'chat-all.js moves them to the body');
});

await test('CT91 / CT68 / CT98 / CT69 / CT55 / CT52 / CT93: task and launcher fixes are in the source', () => {
  ok(read('tasks.js').includes("toast(j && j.existed ? 'That project is already there' : 'Project added')"), 'CT91 project toast');
  ok(read('tasks.js').includes('TK.every = ev >= 0'), 'CT68 all-project tasks for the badge');
  ok(read('launcher.js').includes('const bd = g(\'lnBd\'), tot = chat + due;'), 'CT98 badge counts tasks');
  ok(read('launcher.js').includes('!L.canTasks || !canWrite'), 'CT98 viewer has no new task button');
  ok(read('launcher.js').includes('!document.hidden && Date.now() - L.at > 60000'), 'CT93 no task load in background');
  ok(read('tasks.js').includes("if ($('tkNRep') && $('tkNRep').value) n.rep = $('tkNRep').value;"), 'CT69 repeat kept');
  ok(read('tasks.js').includes('TK.pendTm = { id, tm: el.value }'), 'CT55 due time kept until the date (for its own task, F10-008)');
  ok(read('tasks.js').includes('data-ren='), 'CT52 rename control');
});

done();
