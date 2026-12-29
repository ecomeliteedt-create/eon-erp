// Team chat bug hunt: browser checks for what the hunt found (each line names the bug it guards). Made-up data only (state2d-clean + seed-hunt.sql). Port 8811.
// asha = laptop 1366, bala = phone 390, admin = laptop; chitra and the seeded users are driven through the API.
const { chromium, P, phone, open, W, say, openChat, back, api, sel, fit } = require('./lib.js');
let bad = 0; const ok = (n, c, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + (typeof x === 'string' ? x : JSON.stringify(x)) : '')); if (!c) bad++; };
const srv = async (who, path, body) => { const r = await fetch(`http://localhost:${P}/api/chat/${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-dev-user': who, 'content-type': 'application/json', origin: `http://localhost:${P}` }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch (e) {} return { status: r.status, body: j }; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC', 'base64');
const vis = (p, q) => p.evaluate(q => [...document.querySelectorAll(q)].filter(e => e.getBoundingClientRect().width > 0).map(e => e.dataset.ma || e.id || e.textContent), q);
const now = async (...ps) => { for (const p of ps) await p.evaluate(() => tcNow()); await ps[0].waitForTimeout(350); };
const PHRASES = ['You are no longer in Dispatch desk.', 'No connection. Messages will load when it is back.', 'Photo is too large. Try a smaller photo.', 'This file is not a photo the app can read.', 'That message is further up. Show older messages to see it.', 'Copied', 'Could not copy.', 'Delete this message?',
  'It is removed for everyone in the chat. They will see “Message deleted”.', 'Create group', 'Create group (2)', 'Enter a group name.', 'The group name cannot contain < or >.', 'Tick at least one person.', 'You can rename this group and add or remove people.', 'Group renamed', 'Tick who to add.', 'Added to the group',
  'They will no longer see this group or its messages.', 'You will no longer see this group or its messages. Someone in the group can add you again.', 'Leave group', 'You left Dispatch desk', 'Enter a group name (no < or >).', 'This file is no longer there.', 'No connection. Try again.', 'This voice note is no longer there.',
  'This device cannot play this voice note.', 'This kind of file cannot be sent. Allowed: PDF, Excel, CSV, Word, PowerPoint, text, ZIP and photos.', 'This file is empty.', 'The file could not be read.', 'The microphone is not allowed. Allow it for this site in the browser settings, then try again.', 'No microphone was found.',
  'This browser cannot record a voice note.', 'The recording was too short.', 'The voice note is too long to send.', 'The recording could not be read.', '2 minutes reached: the voice note was sent.', 'The file is too large (3 MB at most). This one is 3.01 MB.', 'The message is too long (4,000 letters at most).', 'Looking for the message…',
  'Only the group admin or an app admin in the group can pin and unpin.', 'A chat can have 5 pinned messages at most.', 'A chat can have 5 pinned messages at most. Unpin one first.', 'Message pinned', 'Message unpinned', 'Choose 5 chats at most.', 'No connection. Try again when it is back.', 'You were mentioned', 'Forwarded',
  'That message cannot be shown.', 'That message is too far back to show here.', 'That message is no longer in this chat.', 'Cancel this task?', 'It stays in the chat, marked as cancelled, and goes off everyone’s task list.', 'Cancel task', 'Close this poll?', 'No one can vote or change their vote after this. The result stays in the chat.', 'Close poll',
  'Change task', 'New task', 'New poll', 'Create task', 'Create poll', 'Save', 'Write what is to be done.', 'Choose who does the task.', 'The date to finish by cannot be before today.', 'Write the question.', 'Give at least two options.', 'Two options are the same. Make each one different.', 'Task changed', 'Task created', 'Poll created',
  'No connection. Tasks will load when it is back.', 'You do not have access to this.', 'You do not have access to this, or it was deleted.', 'Enter a name.', 'The name cannot contain < or >.', 'Tick at least one person, or tick “For everyone”.', 'This chat is no longer in your list.', 'The chat could not be loaded. Try again.',
  'That message is too far back to jump to. Show older messages to reach it.', 'That message is no longer there.', 'No connection: the times will show when it is back.', 'A muted chat gives no pop-ups and is not counted on the Chat button. Its unread count still shows in the chat list. A message that mentions you still notifies you.',
  'This chat is muted until you turn it back on.', '🔔 Chat unmuted', '🔕 Chat muted', 'Add photo', 'Record a voice note', 'Muted. Press to change.', 'Mute this chat', 'Not sent · tap to try again', 'Try again', 'Remove', 'Message deleted', 'New messages', 'Loading messages…', 'No messages yet. Say hello.', 'typing…', 'online',
  '3 people are typing…', 'Read by everyone', 'Read', 'Sent', 'Sending', 'Not sent', 'Only Asha Demo (who looks after this group) or an admin in it can change it.', 'Bala Demo removed from the group', 'Remove Bala Demo from Dispatch desk?', 'Leave Dispatch desk?', 'This chat is muted until 26 Dec 2026 04:10 am.', 'last seen today at 04:10 am', 'last seen yesterday at 04:10 am', 'last seen 20 Dec 2026', 'Asha is typing…'];

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const A = await open(b, 'asha'), B = await open(b, 'bala', phone), X = await open(b, 'admin');
  const G = (await srv('asha', 'group', { name: 'Hunt group', members: ['bala', 'chitra', 'bal', 'emo'] })).body.c, D = (await srv('asha', 'open', { to: 'bala' })).body.c;
  await srv('asha', 'send', { c: D, text: 'direct hello' }); await srv('bala', 'read', { c: D, id: 999999 });
  await now(A, B); await openChat(A, 'Hunt group'); await say(A, 'first message here'); await now(B); await openChat(B, 'Hunt group');

  /* 1. a chat I can only read, on a phone: no Reply in the menu list (it did nothing) */
  const N = (await srv('admin', 'dann', { name: 'Notices', members: ['bala'] })).body.c; await srv('admin', 'send', { c: N, text: 'The store is closed on Sunday' });
  await back(B); await now(B); await openChat(B, 'Notices'); await sel(B, 'closed on Sunday'); await B.waitForTimeout(200);
  let a = await vis(B, '#tcMsgs .tcb.sel .tca button'); ok('01 reader of an announcement chat (phone): the menu list has Copy and Forward, no Reply', a.includes('copy') && a.includes('x:bfwd') && !a.includes('reply'), a.join());
  await B.evaluate(() => { TC.sel = 0; tcDraw(); }); await back(B); await openChat(B, 'Hunt group');

  /* 2. the message whose menu is open is deleted by its sender: nothing stays faded */
  const mid = await sel(B, 'first message'); await B.waitForTimeout(150);
  const dim0 = await B.evaluate(() => document.getElementById('tcMsgs').classList.contains('tcxsel'));
  await srv('asha', 'del', { id: mid }); await now(B); await B.waitForTimeout(300);
  let s = await B.evaluate(() => ({ dim: document.getElementById('tcMsgs').classList.contains('tcxsel'), sel: TC.sel, del: !!document.querySelector('#tcMsgs .tcdel') }));
  ok('02 the held message was deleted by its sender: the menu closes and the other messages are not left faded', dim0 && !s.dim && !s.sel && s.del, s);

  /* 3. the answer to a send is lost (weak signal): one bubble, not "sent" and "not sent" side by side */
  await A.route('**/api/chat/send', async r => { await r.fetch(); await r.abort(); });
  await say(A, 'lost answer message'); await A.waitForTimeout(800); await A.unroute('**/api/chat/send');
  s = await A.evaluate(() => ({ fail: document.querySelectorAll('#tcMsgs .tcb.fail').length })); const failed = s.fail === 1;
  await now(A); await A.waitForTimeout(500);
  s = await A.evaluate(() => ({ bubbles: [...document.querySelectorAll('#tcMsgs .tcb')].filter(x => /lost answer message/.test(x.textContent)).length, fail: document.querySelectorAll('#tcMsgs .tcb.fail').length, tick: (document.querySelector('#tcMsgs .tcb:last-child .tck') || {}).title }));
  ok('03 the answer to a send was lost: after the next news the message shows once, as sent', failed && s.bubbles === 1 && s.fail === 0 && s.tick === 'Sent', s);
  // … and "Try again" pressed before the news came does not post it twice
  await A.route('**/api/chat/send', async r => { await r.fetch(); await r.abort(); }); await A.route('**/api/chat/poll*', r => r.abort());
  await say(A, 'lost answer two'); await A.waitForTimeout(600); await A.unroute('**/api/chat/send'); await A.unroute('**/api/chat/poll*');
  await A.click('#tcMsgs .tcb.fail .tct'); await A.click('#tcMsgs .tcb.sel [data-ma="retry"]'); await A.waitForTimeout(700); await now(A);
  ok('03b "Try again" on it: still one message on the server', (await srv('asha', 'msgs?c=' + G)).body.msgs.filter(m => m.t === 'lost answer two').length === 1 && await A.evaluate(() => TC.M[TC.open].list.filter(m => m.t === 'lost answer two').length === 1));

  /* 4. a mention of "Bala Demo" must not also mention the member called "Bala" */
  const meta = async text => A.evaluate(text => { const l = TC.M[TC.open].list, m = [...l].reverse().find(x => x.t.includes(text)); return m ? JSON.stringify(m.meta) : 'none'; }, text);
  await A.click('#tcIn'); await A.keyboard.type('@Bala D'); await A.waitForSelector('#tcbAt [data-at]'); await A.keyboard.press('Enter'); await A.keyboard.type('please look'); await A.keyboard.press('Enter'); await A.waitForTimeout(600);
  ok('04 "@Bala Demo" chosen from the list mentions Bala Demo only (not the member named "Bala")', await meta('please look') === '{"at":["bala"]}', await meta('please look'));
  await say(A, '@Bala are you there'); await A.waitForTimeout(400); ok('04b "@Bala" typed by hand mentions the member named Bala', await meta('are you there') === '{"at":["bal"]}', await meta('are you there'));
  await say(A, 'both: @Bala Demo and (@bala) today'); await A.waitForTimeout(400); s = await meta('both:'); ok('04c both names in one message mention both', s === '{"at":["bala","bal"]}', s);
  await say(A, 'mail bala@bala demo.example and @Balance'); await A.waitForTimeout(400); s = await meta('mail bala'); ok('04d "@" inside a word, or a longer word, is no mention', s === 'null', s);
  await now(B); ok('04e B (Bala Demo): the message that mentions only "Bala" is not highlighted for me', await B.evaluate(() => { const r = [...document.querySelectorAll('#tcMsgs .tcb')]; const x = r.find(e => /are you there/.test(e.textContent)), y = r.find(e => /please look/.test(e.textContent)); return !!x && !!y && !x.classList.contains('tcbme') && y.classList.contains('tcbme'); }));

  /* 5. a name that begins with an emoji: whole signs in the round name mark */
  s = await A.evaluate(() => ({ a: tcIni('😀 Smile Demo'), b: tcIni('Asha Demo'), c: tcIni('asha'), d: tcIni(''), e: tcIni('Asha 😀') }));
  ok('05 initials of a name with an emoji are whole signs', s.a === '😀D' && s.b === 'AD' && s.c === 'A' && s.d === '?' && s.e === 'A😀', s);
  await A.click('#tcInfo'); await A.waitForTimeout(300); ok('05b group info shows that member without a broken sign', await A.evaluate(() => { const t = document.getElementById('tcIMem').textContent; return /😀D/.test(t) && !/\ufffd/.test(t) && ![...t].some(ch => ch.length === 1 && /[\ud800-\udfff]/.test(ch)); })); await A.click('#tcIX');

  /* 6. keyboard only: reach a message, open its options, close them */
  await A.click('#tcIn'); s = await A.evaluate(() => ({ stops: document.querySelectorAll('#tcMsgs .tcbb[tabindex="0"]').length, all: document.querySelectorAll('#tcMsgs .tcbb[tabindex]').length, n: document.querySelectorAll('#tcMsgs .tcbb').length }));
  ok('06 one message is a Tab stop, the others are reached with the arrow keys', s.stops === 1 && s.all === s.n && s.n > 3, s);
  await A.evaluate(() => { const e = document.querySelector('#tcMsgs .tcbb[tabindex="0"]'); if (e) e.focus(); }); await A.keyboard.press('ArrowUp'); await A.keyboard.press('ArrowUp'); await A.keyboard.press('ArrowDown');
  const fm = await A.evaluate(() => { const r = document.activeElement.closest('.tcb') || document.body, all = [...document.querySelectorAll('#tcMsgs .tcb[data-m]')]; return { fromEnd: all.length - 1 - all.indexOf(r), id: r && r.dataset.m }; });
  await A.keyboard.press('Enter'); await A.waitForTimeout(150);
  s = await A.evaluate(() => ({ sel: String(TC.sel), onBtn: !!document.activeElement.closest('#tcMsgs .tcb.sel') && document.activeElement.tagName === 'BUTTON', n: document.querySelectorAll('#tcMsgs .tcb.sel .tca button').length }));
  ok('06b Up / Down move between messages; Enter opens the options with the keyboard on the first of them', fm.fromEnd === 1 && s.sel === fm.id && s.onBtn && s.n >= 3, { fm, s });
  await A.keyboard.press('Escape'); await A.waitForTimeout(150); s = await A.evaluate(() => ({ sel: TC.sel, back: document.activeElement.classList.contains('tcbb') && document.activeElement.closest('.tcb').dataset.m }));
  ok('06c Esc closes them and the keyboard is back on the message', !s.sel && s.back === fm.id, s);
  await A.keyboard.press(' '); await A.waitForTimeout(100); const viaSpace = await A.evaluate(() => !!TC.sel); await A.keyboard.press('Escape');
  await srv('bala', 'send', { c: G, text: 'arrives while the keyboard is on a message' }); await now(A); await A.waitForTimeout(300);
  s = await A.evaluate(() => ({ still: document.activeElement.classList.contains('tcbb') && document.activeElement.closest('.tcb').dataset.m, got: /arrives while/.test(document.getElementById('tcMsgs').textContent) }));
  ok('06d Space opens too; a new message does not take the keyboard off the message', viaSpace && s.got && s.still === fm.id, s);
  await A.click('#tcMsgs .tcb:has-text("please look") .tctx', { button: 'right' }); await A.waitForTimeout(150); const rc = await A.evaluate(() => !!TC.sel); await A.click('#tcIn'); await A.keyboard.press('Escape'); await A.waitForTimeout(150);
  ok('07 right click opens the options; Esc closes them from the message box as well', rc && await A.evaluate(() => !TC.sel));

  /* 8. a right-to-left line starts at the right */
  await say(A, 'Stock list for tomorrow morning shift is ready now\nשלום עולם'); await A.waitForTimeout(500);
  s = await A.evaluate(() => { const e = [...document.querySelectorAll('#tcMsgs .tctx')].find(x => /שלום/.test(x.textContent)), n = [...e.childNodes].find(x => x.nodeType === 3), i = n.nodeValue.indexOf('שלום'), r = document.createRange(); r.setStart(n, i); r.setEnd(n, n.nodeValue.length); const a = r.getBoundingClientRect(), bx = e.getBoundingClientRect();
    return { bidi: getComputedStyle(e).unicodeBidi, gapRight: Math.round(bx.right - a.right), gapLeft: Math.round(a.left - bx.left) }; });
  ok('08 a Hebrew / Urdu line in a message is set from the right', s.bidi === 'plaintext' && s.gapRight <= 2 && s.gapLeft > 40, s);

  /* 9. a file just over the limit: the size named is not below the limit */
  await A.setInputFiles('#tcaFile', { name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(3000015, 65)]) }); await A.waitForTimeout(400);
  s = await A.evaluate(() => document.getElementById('toast').textContent); ok('09 too-large file: "3 MB at most. This one is 3.01 MB."', /3 MB at most\). This one is 3\.01 MB\./.test(s), s);
  await A.setInputFiles('#tcaFile', { name: 'ok size.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1499991, 65)]) });
  ok('09b a 1.5 MB file goes, and its card says 1.5 MB', await W(A, () => { const m = TC.M[TC.open].list.find(x => x.kind === 'file' && !x.pend); return m && /1\.5 MB/.test(document.querySelector('#tcMsgs .tca_file small').textContent); }, null, 30000));

  /* 10. a chat that changes while its first page is on its way is loaded again */
  const rt = (await srv('asha', 'send', { c: G, text: 'race target line' })).body.msg; await back(B); await now(B);
  let hold; const gate = new Promise(r => hold = r);
  await B.route('**/api/chat/msgs*', async r => { const res = await r.fetch(); await gate; await r.fulfill({ response: res }); });
  await B.click('#tcList .tcli:has-text("Hunt group")'); await B.waitForTimeout(700); // the server has read the page; the answer is still on its way
  await srv('asha', 'del', { id: rt.id }); await now(B); hold();
  await W(B, () => TC.M[TC.open] && TC.M[TC.open].loaded && !TC.M[TC.open].busy); await B.waitForTimeout(900); await B.unroute('**/api/chat/msgs*');
  ok('10 a message deleted while the chat was loading is not left on screen', await B.evaluate(() => !/race target line/.test(document.getElementById('tcMsgs').textContent) && TC.M[TC.open].loaded));

  /* 11. a photo still being made small when I go to another chat does not land there */
  await B.evaluate(() => { const f0 = imgToData; window.__f0 = f0; imgToData = (...x) => new Promise(r => setTimeout(r, 1200)).then(() => f0(...x)); });
  await B.setInputFiles('#tcFile', { name: 'p.png', mimeType: 'image/png', buffer: PNG }); await B.waitForTimeout(200); await back(B); await openChat(B, 'Asha Demo'); await B.waitForTimeout(1500);
  s = await B.evaluate(() => ({ ph: !!TC.ph, strip: !document.getElementById('tcPh').hidden, send: document.getElementById('tcSend').getBoundingClientRect().width > 0 })); ok('11 the photo chosen in one chat does not appear in the chat opened meanwhile', !s.ph && !s.strip && !s.send, s);
  await B.setInputFiles('#tcFile', { name: 'p.png', mimeType: 'image/png', buffer: PNG }); ok('11b staying in the chat: the photo is attached, Send takes the place of the microphone', await W(B, () => !!TC.ph && !document.getElementById('tcPh').hidden && document.getElementById('tcSend').getBoundingClientRect().width > 0 && !document.getElementById('tcxMic').getBoundingClientRect().width));
  await B.click('#tcPhRow [data-phx="0"]'); await B.evaluate(() => { imgToData = window.__f0; });

  /* 12. the first messages of a new chat: the "New messages" line, and the chat opens there */
  const G2 = (await srv('asha', 'group', { name: 'Second group', members: ['bala'] })).body.c; for (let i = 1; i <= 14; i++) await srv('asha', 'send', { c: G2, text: 'new chat line ' + i + '\nsecond row\nthird row' });
  await back(B); await now(B); await openChat(B, 'Second group'); await B.waitForTimeout(400);
  s = await B.evaluate(() => { const box = document.getElementById('tcMsgs'), nm = box.querySelector('.tcnew'), r = nm && nm.getBoundingClientRect(), bx = box.getBoundingClientRect(); return { marker: !!nm, inView: !!r && r.top >= bx.top && r.bottom <= bx.bottom, next: nm && nm.nextElementSibling.textContent.slice(0, 40) }; });
  ok('12 a new chat with unread messages opens at a "New messages" line above the first of them', s.marker && s.inView && /new chat line 1/.test(s.next), s);
  await say(B, 'thanks, read them'); ok('12b the line goes when I write', await B.evaluate(() => !document.querySelector('#tcMsgs .tcnew')));

  /* 13. two messages written one after the other arrive in that order, also when the first one is slow */
  await openChat(A, 'Second group'); let first = true;
  await A.route('**/api/chat/send', async r => { if (first) { first = false; await new Promise(x => setTimeout(x, 1500)); } await r.continue(); });
  await say(A, 'order one'); await say(A, 'order two'); await W(A, () => TC.M[TC.open].list.filter(m => /^order/.test(m.t) && !m.pend).length === 2, null, 8000); await A.unroute('**/api/chat/send');
  s = (await srv('asha', 'msgs?c=' + G2)).body.msgs.filter(m => /^order/.test(m.t)).map(m => m.t); ok('13 "order one" then "order two": saved in that order', s.join() === 'order one,order two', s.join());
  await A.ctx.setOffline(true); await say(A, 'while offline'); await A.waitForTimeout(500); await A.ctx.setOffline(false); await say(A, 'after it'); 
  ok('13b a message that failed does not hold up the next one', await W(A, () => TC.M[TC.open].list.some(m => m.t === 'after it' && !m.pend) && TC.M[TC.open].list.some(m => m.t === 'while offline' && m.fail), null, 8000));
  await A.click('#tcMsgs .tcb.fail .tct'); await A.click('#tcMsgs .tcb.sel [data-ma="retry"]'); ok('13c "Try again" sends it', await W(A, () => TC.M[TC.open].list.every(m => !m.pend)));

  /* 14. a voice note stops when its chat is left */
  await B.click('#tcxMic'); await B.waitForTimeout(8000); await B.click('#tcaRecGo'); await W(B, () => TC.M[TC.open].list.some(m => m.kind === 'voice' && !m.pend), null, 15000);
  await B.click('#tcMsgs .tca_play'); await B.waitForTimeout(600); const playing = await B.evaluate(() => !!TCA.playing && !TCA.audio.paused);
  await back(B); ok('14 a voice note that is playing stops when the chat is left', playing && await W(B, () => !TCA.playing && TCA.audio.paused, null, 1500).catch(() => false), { playing });
  await openChat(B, 'Second group'); await B.click('#tcMsgs .tca_play'); await B.waitForTimeout(900); ok('14b inside its chat it plays on', await B.evaluate(() => !!TCA.playing && !TCA.audio.paused)); await B.click('#tcMsgs .tca_play');

  /* 15. Group info follows the group while it is open */
  await back(B); await openChat(B, 'Hunt group'); await B.click('#tcInfo'); await B.waitForTimeout(300);
  await srv('asha', 'edit', { c: G, name: 'Hunt group two', remove: ['chitra'] }); await now(B); await B.waitForTimeout(300);
  s = await B.evaluate(() => ({ open: document.getElementById('tcInfoDlg').open, name: document.getElementById('tcIName').value, mem: document.getElementById('tcIMem').textContent })); ok('15 Group info open on B while A renames the group and removes someone: the window shows it', s.open && s.name === 'Hunt group two' && /^4 members/.test(s.mem) && !/Chitra/.test(s.mem), { name: s.name, mem: s.mem.slice(0, 40) });
  await B.click('#tcIX');

  /* 16. forward into a chat that has unread messages: they stay unread */
  await srv('asha', 'send', { c: D, text: 'unread before the forward' }); await now(B);
  await sel(B, 'please look'); await B.click('#tcMsgs .tcb.sel [data-ma="x:bfwd"]'); await B.waitForSelector('#tcbFwList [data-fk]'); await B.check(`#tcbFwList [data-fk="${D}"]`); await B.click('#tcbFwGo'); await W(B, () => !document.getElementById('tcbFwDlg').open); await now(B);
  await back(B); await now(B); s = await B.evaluate(D => ({ unread: TC.chats[D].unread, row: [...document.querySelectorAll('#tcList .tcli')].find(r => /Asha Demo/.test(r.textContent)).querySelector('.tcn') ? 1 : 0 }), D); ok('16 after forwarding into the chat with Asha, her unread message is still counted', s.unread === 1 && s.row === 1, s);

  /* 17. more than a hundred changes at once: also the older pages are loaded again (a message deleted there does not stay) */
  { const who = ['chitra', 'gita', 'esha', 'bal', 'emo'], G3 = (await srv('asha', 'group', { name: 'Busy group', members: ['bala', ...who] })).body.c, ids = [];
    for (let i = 0; i < 150; i++) { const r = await srv(who[i % 5], 'send', { c: G3, text: 'busy ' + i }); if (r.status === 200) ids.push(r.body.msg.id); }
    await now(B); await openChat(B, 'Busy group'); for (let i = 0; i < 4; i++) { await B.evaluate(c => tcLoad(c, true), G3); await B.waitForTimeout(250); }
    const loaded = await B.evaluate(() => TC.M[TC.open].list.length);
    let free; const wait = new Promise(r => free = r); await B.route('**/api/chat/poll*', async r => { await wait; await r.continue(); });
    const del = await srv('chitra', 'del', { id: ids[0] }); let rx = 0; for (let i = 1; i <= 104; i++) { const r = await srv(['chitra', 'gita', 'esha'][i % 3], 'react', { id: ids[i], e: '👍' }); if (r.status === 200) rx++; }
    free(); await B.waitForTimeout(900); await B.unroute('**/api/chat/poll*'); await now(B); await B.waitForTimeout(600);
    for (let i = 0; i < 4; i++) { await B.evaluate(c => tcLoad(c, true), G3); await B.waitForTimeout(250); }
    s = await B.evaluate(() => { const l = TC.M[TC.open].list; return { n: l.length, first: l[0] && { t: l[0].t, del: l[0].del } }; });
    ok('17 over 100 changes at once in the open chat: the deleted old message does not stay on screen', ids.length === 150 && loaded === 150 && del.status === 200 && rx >= 101 && s.n === 150 && s.first.del === 1 && s.first.t === '', { made: ids.length, loaded, del: del.status, rx, s }); }

  /* 18. Hindi: every fixed sentence the chat can show has its words */
  const Hn = await open(b, 'asha', { lang: 'hi' });
  s = await Hn.evaluate(list => list.filter(t => { const x = window.i18nText(t, 'hi'); return !x || x === t || !/[\u0900-\u097F]/.test(x); }), PHRASES);
  ok('18 Hindi: no sentence of the chat is left in English (' + PHRASES.length + ' checked)', s.length === 0, s);

  /* 19. widths: nothing sticks out at 360, 820, 1366 after all of the above */
  await B.setViewportSize({ width: 360, height: 740 }); await B.waitForTimeout(300); const f360 = await fit(B, '.tcc,.tch,#tcForm', 44); await sel(B, 'busy 149'); await B.waitForTimeout(200); const f360b = await fit(B, '#tcMsgs .tcb.sel', 44); await B.evaluate(() => { TC.sel = 0; tcDraw(); });
  await A.setViewportSize({ width: 820, height: 900 }); await A.waitForTimeout(300); const f820 = await fit(A, '#tc', 0); await A.setViewportSize({ width: 1366, height: 800 }); await A.waitForTimeout(300); const f1366 = await fit(A, '#tc', 0);
  ok('19 fits at 360 (44px targets), 820 and 1366', !f360 && !f360b && !f820 && !f1366, [f360, f360b, f820, f1366].join(' | '));

  for (const [n, p] of Object.entries({ A, B, X, Hn })) ok(n + ': no JS errors', !p.errs.length, p.errs.join(' | '));
  await b.close(); console.log(bad ? bad + ' FAILED' : 'ALL PASS'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
