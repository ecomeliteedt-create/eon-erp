/* ---------- Team chat ----------
   Direct chats between two users and group chats, for the staff of this app only.
   Nothing here goes through the app's data sync: the server keeps chats in their own tables and this file asks
   GET /api/chat/poll?since=V ("what changed for me after change number V") every 4 s while the Chat screen is open and
   the page is in front, every 30 s otherwise (for the unread badge and pop-ups), and loads a chat's messages a page at a time.
   Photos use the same small-JPEG rules as the app's other photos (imgToData, 700,000 letters at most) and are fetched when shown.
   Right: 'chat' (Roles & rights; on unless unticked). The server checks membership on every request. Loaded after edp.js. */
const TC = { on: false, v: 0, me: '', chats: {}, M: {}, open: '', sel: 0, re: null, ph: '', imgs: {}, t: 0, p: null, fails: 0, mark: -1, first: true, q: '', draft: {}, sigL: null, sigM: null, sigH: null, reading: false, people: [], nd: { mode: 'one', q: '', pick: new Set() }, info: { add: false, pick: new Set() } };
/* ----- places where another feature plugs in (each from its own file, loaded after this one) -----
   TC_KIND[kind] = { html(c, m) → HTML of the message's body (escape what you show: esc()), prev(m) → one line of text for the chat list and quotes }
       how a message of that kind is drawn (m.kind, m.meta come from the server: CHAT_KINDS in the API file). 'text' is built in.
   TC_ACT.push({ id, label(c, m) → text, show(c, m) → true/false, run(c, m) })   one more button in the row under a tapped message
   TC_BTN.push({ id, icon, title, show(c) → true/false, run(c) })                one more button beside the photo button of the message box
   TC_HEAD.push({ id, label(c) → text, show(c) → true/false, run(c) })           one more button in the open chat's header
   TC_EV[k] = (e, x) => …        what to do with a poll event { k, … }; x = { since, c: the chat the 'msg' events are for, msgs: [] };
       return false when nothing on screen changes. Built in: 'chat', 'gone', 'msg'.
   Helpers for them: tcApi(path, body) (GET without body, POST with), tcPush(chatId, { text, kind, meta, img, re }) sends a message,
   tcDraw() draws the screen again, tcNow() asks the server at once, TC.chats[id] / TC.M[id].list / TC.me / TC.open hold the state. */
const TC_KIND = {}, TC_ACT = [], TC_BTN = [], TC_HEAD = [], TC_EV = {};
const CHAT_GROUP_MAX = 100; // people in a group, the creator included (the server's limit)
const TC_FAST = 4000, TC_SLOW = 30000, TC_MAX = 4000, TC_IMG = 700000;
const tcApi = async (p, body) => (await window.cfApi('chat/' + p, body ? { method: 'POST', body: JSON.stringify(body) } : undefined)).json();
/* the Chat box is on screen: the Chat tab, or the launcher's Chat panel (launcher.js moves the box there) */
function tcShown() { return tab === 'chat' || !!(window.LN && LN.inChat); }
const tcOn = () => typeof window.cfApi === 'function' && !local && ready && tabOK('chat') && !document.body.classList.contains('gated') && !document.body.classList.contains('locked');
const tcPhone = () => matchMedia('(max-width:700px)').matches;
const tcOthers = c => (c.members || []).filter(m => m.id !== TC.me);
const tcTitle = c => c.kind === 'g' ? c.name || 'Group' : (tcOthers(c)[0] || {}).name || 'User';
const tcWho = (c, id) => id === TC.me ? 'You' : ((c.all || c.members || []).find(m => m.id === id) || {}).name || 'Former member'; // all: with those who left, so their old messages keep their name
const tcIni = n => { const w = String(n || '?').trim().split(/\s+/), f = x => [...(x || '?')][0] || '?'; return (f(w[0]) + (w.length > 1 ? f(w[w.length - 1]) : '')).toUpperCase(); }; // [...x][0]: a whole sign, also an emoji (two code units)
const tcHue = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const tcAv = (c, cls = '') => c.kind === 'g' ? `<span class="tcav g ${cls}" aria-hidden="true">👥</span>` : `<span class="tcav ${cls}" style="--h:${tcHue(tcTitle(c))}" aria-hidden="true" data-noi18n>${esc(tcIni(tcTitle(c)))}</span>`;
const tcDayOf = t => new Date(t - (window.cfClockOff || 0) + 19800000).toISOString().slice(0, 10); // CT38: the same day as the server (IST), whatever the device clock says
const tcDayName = d => d === srvToday() ? 'Today' : d === addDays(srvToday(), -1) ? 'Yesterday' : fD(d);
const tcWhen = t => { const d = tcDayOf(t); return d === srvToday() ? fT(t) : d === addDays(srvToday(), -1) ? 'Yesterday' : fD(d).slice(0, 6); };
// Message text: everything is escaped; only http(s) links become links.
// CT94: the text after a link that is not part of it: closing marks, and a ')' only when the link has no '(' to match it
function tcUrlTail(p) { let u = p, t = ''; for (;;) { const c = u.slice(-1); if (!/[.,;:!?)\]]/.test(c)) break; if (c === ')' && (u.split('(').length - 1) >= (u.split(')').length - 1)) break; t = c + t; u = u.slice(0, -1); } return [u, t]; }
function tcText(s) {
  return String(s || '').split(/(https?:\/\/[^\s<>"']+)/g).map((p, i) => { if (!(i % 2)) return esc(p);
    const [u, tail] = tcUrlTail(p); return /^https?:\/\/[^\s/.]+\.[^\s/.]/.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer nofollow">${esc(u)}</a>${esc(tail)}` : esc(p); }).join(''); // a host needs a dot: http://localhost is not linked
}
function tcCut(s, n) { return Array.from(String(s)).slice(0, n).join(''); } // n characters (code points): an emoji is not cut in half
const tcPrev = (c, m) => !m ? '' : m.del ? 'Message deleted' : m.kind && m.kind !== 'text' ? tcCut(TC_KIND[m.kind] && TC_KIND[m.kind].prev ? String(TC_KIND[m.kind].prev(m, c) || '') : String(m.t || 'Message'), 90) : (m.img ? '📷 ' + (m.t ? '' : 'Photo') : '') + tcCut(String(m.t || '').replace(/\s+/g, ' '), 90);
const tcUnread = () => Object.values(TC.chats).reduce((a, c) => a + (TC.quiet && TC.quiet(c) ? (TC.quietN ? TC.quietN(c) : 0) : c.unread || 0), 0); // TC.quiet(c): a muted chat is not counted (chat-e.js)
function tcBadge() {
  const n = tcOn() ? tcUnread() : 0, txt = n > 99 ? '99+' : String(n);
  ['tcTabN', 'tcBnN', 'tcMoreN'].forEach(id => { const el = $(id); if (!el) return; el.textContent = txt; el.hidden = !n || (id === 'tcMoreN' && !!$('bnChat') && !$('bnChat').classList.contains('hide')); });
  if (window.lnDraw) lnDraw(); // the desktop launcher's badge (launcher.js)
  if (window.ntRefresh) ntRefresh(); // the bell list and the app icon badge (extras.js) count the chats too
}
// the bell (extras.js): a chat where someone called me by name and I have not read it yet (a muted chat too: its mentions still count)
function tcNotes() { if (!tcOn()) return []; return Object.values(TC.chats).filter(c => c.unread > 0 && (TCE.men[c.id] || 0) > (c.seen || 0)).map(c => ({ c: 'st-low', chat: true, t: 'New mention in ' + tcTitle(c), go: () => { location.hash = 'chat/' + c.id; } })); }

/* ----- asking the server ----- */
function tcLoop() {
  clearTimeout(TC.t); if (!TC.on) return;
  // in the background the app asks only when a pop-up could be shown (notifications on and allowed); otherwise it waits until the page is in front again
  if (document.hidden && !(ntOn() && ((typeof DESK === 'object' && DESK && DESK.notification) || ('Notification' in window && Notification.permission === 'granted')))) return;
  // F05-008: after 10 polls in a row with nothing new the Chat screen asks every 12 s (back to 4 s on a touch, a change, a return)
  const base = !document.hidden && tcShown() ? (TC.idleN >= 10 ? 12000 : TC_FAST) : TC_SLOW;
  TC.t = setTimeout(tcPoll, TC.fails ? Math.min(60000, base * 2 ** TC.fails) : base);
}
// one request at a time: whoever asks while one is running gets that one. force (the connection is back, the page is in front,
// my own change went through): the running one is left behind (its answer is ignored) and a new one goes out at once
function tcPoll(force) {
  clearTimeout(TC.t);
  if (!tcOn()) { TC.on = false; return Promise.resolve(); }
  if (TC.p && !force) return TC.p;
  const open = tcShown() && TC.M[TC.open] && TC.M[TC.open].loaded ? TC.open : '', since = TC.v, gen = TC.gen = (TC.gen || 0) + 1;
  return TC.p = tcApi('poll?since=' + since + (open ? '&c=' + encodeURIComponent(open) : '') + (document.hidden ? '&bg=1' : '')).then(j => { if (gen !== TC.gen) return;
      const was = TC.fails; TC.fails = 0; tcTake(j, since); TC.idleN = j.ev && j.ev.length ? 0 : (TC.idleN || 0) + 1;
      if (was) tcResend(); // F05-004: messages that failed are sent again when the connection is back, not after every good poll
    },
    e => { if (gen !== TC.gen) return; TC.fails++; if (e && (e.code === 'permission_denied' || e.code === 'unauthenticated')) { TC.on = false; tcBadge(); } })
    .finally(() => { if (gen !== TC.gen) return; TC.p = null; if (TC.asap) { TC.asap = false; tcPoll(); } else tcLoop(); });
}
const tcNow = async () => { await tcPoll(true); }; // after a change of my own: ask again at once (the server has it now; a request that was on its way is left behind)
TC_EV.gone = e => { const was = TC.chats[e.c]; delete TC.chats[e.c]; delete TC.M[e.c]; if (TC.open === e.c) { TC.open = ''; if (tcShown()) { tcGoto(''); if (was) toast('You are no longer in ' + tcTitle(was) + '.'); } } };
TC_EV.chat = (e, x) => { const c = e.chat, prev = TC.chats[c.id]; c.all = c.members || []; c.members = c.all.filter(m => !m.gone); TC.chats[c.id] = c;
  if (x.since > 0 && c.last && !c.last.del && c.last.u !== TC.me && c.unread > 0 && (!prev || !prev.last || c.last.id > prev.last.id)) tcNotify(c);
  // this answer has no messages for the chat: what is loaded of it is out of date
  // (any change counts, not only a new newest message: an older message may have been deleted, and this device would go on showing it)
  if (c.id !== x.c && TC.M[c.id] && TC.M[c.id].loaded) { if (c.id === TC.open && tcShown()) tcLoad(c.id); else { const S = TC.M[c.id]; S.loaded = false; S.more = false; S.list = S.list.filter(m => m.pend); if (S.busy) S.again = true; } }
  else if (c.id !== x.c && x.since > 0 && TC.M[c.id] && TC.M[c.id].busy) TC.M[c.id].again = true; }; // its first page is on its way and may have been read before this change (a delete, a card): load once more // loaded again when it is opened; messages still to be sent (or not sent) stay
TC_EV.msg = (e, x) => { x.msgs.push(e.m); };
// CT1: another person is signed in on this tab (no reload): nothing of the last person stays in memory for the next one
function tcUserChanged() {
  TC.chats = {}; TC.M = {}; TC.open = ''; TC.v = 0; TC.first = true; TC.imgs = {}; TC.draft = {}; TC.people = []; TC.re = null; TC.ph = ''; TC.phx = []; TC.ed = null; TC.edKeep = ''; TC_DR.re = {}; TC_DR.ph = {}; TC_DR.phx = {};
  Object.values(TCA.urls).forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} }); TCA.urls = {}; TCA.playing = 0;
  TCC.tasks = null; TCC.vid = 0; TCE.on = {}; TCE.typ = {}; TCE.men = {};
  TCE.mute = {}; TCE.menN = {}; TCE.pend = null; TCE.tChat = ''; TCE.tSent = 0; // F05-005: the mute of the last person is not the next one's (TCE.pop stays: it is the saved pop-up function)
}
function tcTake(j, since) {
  if (j.reset) { TC.v = 0; TC.chats = {}; TC.M = {}; TC.first = true; TC.fails = 0; TC.open = ''; TC.sel = 0; TC.mark = -1; TC.sigL = ''; TC.sigM = null; TC.re = null; TC.ph = ''; TC.phx = []; TC.ed = null; TC.edKeep = ''; TC_DR.re = {}; TC_DR.ph = {}; if (tcShown()) tcDraw(); return; } // the server's numbers started again: load everything again on the next ask (CT84: the open chat, the selection and the caches go too; no back-off delay)
  if (j.now) TC.skew = j.now - Date.now(); // the server's clock: a device clock that is wrong does not change what Delete offers
  const userChg = !!(j.me && TC.me && j.me !== TC.me); // F05-001: another person is signed in on this tab
  if (userChg) tcUserChanged();
  if (j.me) TC.me = j.me;
  const x = { since, c: j.c || '', msgs: [] }; let chg = false;
  for (const e of j.ev || []) { const f = TC_EV[e.k]; if (f) try { if (f(e, x) !== false) chg = true; } catch (err) { console.error(err); } }
  if (x.c && TC.M[x.c] && TC.M[x.c].loaded) { if (j.stale) { const S = TC.M[x.c]; S.loaded = false; S.more = false; S.list = S.list.filter(m => m.pend); TC.sigM = null; tcLoad(x.c); } // the older pages too: a message deleted there would stay on screen
    else if (x.msgs.length) tcMerge(TC.M[x.c], x.msgs); }
  // the version of this answer is taken only when nothing reset the cursor while it was on its way (a user change, a sign-out):
  // otherwise the next poll asks from 0 at once, so no chat of the new person is skipped
  if (userChg || TC.v !== since) { TC.v = 0; TC.asap = true; } else TC.v = j.v;
  if (chg || TC.first) { TC.first = false; tcBadge(); if (tcShown()) renderTab(); }
}
function tcMerge(S, msgs) {
  const mine = new Set(msgs.filter(m => m.cid && m.u === TC.me).map(m => m.cid)); // my own messages as the server has them: the copy that still says "sending" or "not sent" (the answer to the send was lost) goes
  const by = new Map(S.list.filter(m => !(m.pend && mine.has(m.cid))).map(m => [m.id, m]));
  msgs.forEach(m => by.set(m.id, m));
  S.list = [...by.values()].sort((a, b) => (a.pend ? 1 : 0) - (b.pend ? 1 : 0) || (a.pend ? a.at - b.at : a.id - b.id));
}
async function tcLoad(c, older) {
  const S = TC.M[c] = TC.M[c] || { list: [], more: false, loaded: false, busy: false };
  if (S.busy) { if (!older) S.again = true; return; }
  S.busy = true; let failed = false;
  try {
    const first = older ? (S.list.find(m => !m.pend) || {}).id || 0 : 0, j = await tcApi('msgs?c=' + encodeURIComponent(c) + (first ? '&before=' + first : ''));
    if (TC.M[c] !== S) return;
    if (older) { TC.keep = true; tcMerge(S, j.msgs); S.more = j.more; }
    else { const have = S.list.filter(m => !m.pend), joins = S.loaded && have.length && j.msgs.length && j.msgs[0].id <= have[have.length - 1].id; // the new page reaches what is already shown: the older pages stay
      if (!joins) { S.list = S.list.filter(m => m.pend); S.more = j.more; } tcMerge(S, j.msgs); S.loaded = true; S.err = ''; }
  } catch (e) { failed = true; if (TC.M[c] === S) { S.err = e && e.code === 'unavailable' ? 'No connection. Messages will load when it is back.' : failMsg(e);
    // F05-002: a failed load is tried again after 5 s, never at once (the same for a page that was already loaded)
    if (!older) setTimeout(() => { if (TC.open === c && tcShown() && TC.M[c] === S && !S.busy && (!S.loaded || (TC.chats[c] && TC.chats[c].last && TC.chats[c].last.id > ((S.list.filter(m => !m.pend).pop() || {}).id || 0)))) tcLoad(c); }, 5000); } }
  finally { S.busy = false; }
  if (TC.M[c] !== S) return;
  const sum = TC.chats[c], top = (S.list.filter(m => !m.pend).pop() || {}).id || 0;
  if (!failed && (S.again || (S.loaded && !older && sum && sum.last && sum.last.id > top))) { S.again = false; return tcLoad(c); } // a message came while this page was on its way (not after a failed one: that waits for the timer above)
  if (tcShown() && TC.open === c) tcDraw();
}
function tcNotify(c) {
  if (!ntOn() || !document.hidden || typeof ntPop !== 'function') return;
  const who = tcWho(c, c.last.u); ntPop('💬 ' + (c.kind === 'g' ? tcTitle(c) + ' · ' + who : who) + ': ' + tcPrev(c, c.last));
}
const TC_READ = {}; // CT33: per chat, the read in flight and the newest message asked for while it was in flight
async function tcRead(c, id) {
  const R = TC_READ[c]; if (R) { R.next = Math.max(R.next || 0, id); return; }
  const S = TC_READ[c] = { next: 0 }; let want = id;
  try { while (want) { S.next = 0;
      try { const j = await tcApi('read', { c, id: want }); const s = TC.chats[c]; if (s) { s.seen = Math.max(s.seen || 0, j.seen || 0); if (!s.last || s.seen >= s.last.id) s.unread = 0; /* CT34: a message that came meanwhile stays counted */ tcBadge(); tcDrawList(); } } catch (e) {}
      want = S.next > want ? S.next : 0; } }
  finally { delete TC_READ[c]; }
}

/* ----- drawing ----- */
function tcDrawList() {
  const q = TC.q.trim().toLowerCase();
  const list = Object.values(TC.chats).filter(c => (c.last || c.kind === 'g' || c.id === TC.open || c.by === TC.me) && (!q || tcTitle(c).toLowerCase().includes(q) || (c.kind === 'g' && tcOthers(c).some(m => String(m.name).toLowerCase().includes(q)))))
    .sort((a, b) => ((b.last && b.last.at) || 0) - ((a.last && a.last.at) || 0) || cmp(tcTitle(a), tcTitle(b)));
  const h = list.map(c => { const m = c.last, pre = !m ? 'No messages yet' : (m.u === TC.me ? 'You: ' : c.kind === 'g' ? tcWho(c, m.u).split(' ')[0] + ': ' : '') + tcPrev(c, m);
    return `<button type="button" class="tcli${c.id === TC.open ? ' on' : ''}" data-c="${esc(c.id)}">${tcAv(c)}<span class="tclt"><b data-noi18n>${esc(tcTitle(c))}</b><small data-noi18n>${esc(pre)}</small></span><span class="tclr"><small>${m ? esc(tcWhen(m.at)) : ''}</small>${c.unread ? `<i class="tcn" aria-label="${c.unread} unread">${c.unread > 99 ? '99+' : c.unread}</i>` : ''}</span></button>`; }).join('')
    || `<p class="empty">${q ? 'No chat with this name.' : TC.first ? 'Loading…' : 'No chats yet. Press “New chat” to message someone.'}</p>`;
  if (TC.sigL !== h) { TC.sigL = h; $('tcList').innerHTML = h; }
}
const tcTick = (c, m) => { if (m.pend) return m.fail ? '<i class="tck bad" title="Not sent">⚠</i>' : '<i class="tck" title="Sending">🕓</i>'; const o = tcOthers(c).filter(x => !x.off || c.kind !== 'g'); return o.length && o.every(x => x.seen >= m.id) ? `<i class="tck rd" title="${c.kind === 'g' ? 'Read by everyone' : 'Read'}">✓✓</i>` : '<i class="tck" title="Sent">✓</i>'; };
// Edit chat: Delete and Edit are offered to the sender only. The clock is the server's (TC.skew, from the poll answer); the server checks again.
const tcNowS = () => Date.now() + (TC.skew || 0), TC_OWN_MS = 3600000;
const tcCanDel = m => m.u === TC.me && !m.pend && !m.del && tcNowS() - m.at <= TC_OWN_MS;
const tcCanEdit = (c, m) => m.u === TC.me && !m.pend && !m.del && !m.img && (!m.kind || m.kind === 'text') && tcNowS() - m.at <= TC_OWN_MS;
function tcMsgHtml(c, m, showWho, by) {
  const mine = m.u === TC.me, sel = TC.sel === m.id, re = m.re && by && by.get(m.re.id) && by.get(m.re.id).del ? { ...m.re, del: 1, t: '', img: 0 } : m.re; // a quoted message that was deleted since shows as deleted
  const q = re && !m.del ? `<button type="button" class="tcq" data-q="${re.id}" data-noi18n><b>${esc(tcWho(c, re.u))}</b><span>${esc(tcPrev(c, re))}</span></button>` : '';
  const src = m.img ? (m.local || TC.imgs[m.id] || '') : '', pic = m.img ? `<button type="button" class="tcpic${TC.imgs[m.id] === '' ? ' gone' : ''}" data-pic="${esc(m.id)}" aria-label="Open photo"><img alt="Photo"${typeof src === 'string' && src ? ` src="${esc(src)}"` : ''}></button>` : '';
  const K = m.kind && m.kind !== 'text' ? TC_KIND[m.kind] : null;
  const body = m.del ? '<div class="tctx tcdel">🚫 Message deleted</div>' : K && K.html ? K.html(c, m) : m.kind && m.kind !== 'text' && !m.t ? '<div class="tctx tcdel">This kind of message needs the newest version of the app. Reload the page.</div>' : (m.t ? `<div class="tctx" data-noi18n>${tcText(m.t)}</div>` : '');
  const acts = sel && !m.del ? `<div class="tca">${m.pend ? (m.fail ? '<button type="button" data-ma="retry">Try again</button><button type="button" data-ma="drop">Remove</button>' : '') : `<button type="button" data-ma="reply">↩ Reply</button>${m.t ? '<button type="button" data-ma="copy">Copy</button>' : ''}${TC_ACT.filter(a => a.show(c, m)).map(a => `<button type="button" data-ma="x:${esc(a.id)}">${esc(a.label(c, m))}</button>`).join('')}${tcCanEdit(c, m) ? '<button type="button" data-ma="edit">Edit</button>' : ''}${mine && tcCanDel(m) ? '<button type="button" data-ma="del" class="tcdanger">Delete</button>' : ''}`}</div>` : '';
  return `<div class="tcb ${mine ? 'me' : 'ot'}${sel ? ' sel' : ''}${m.fail ? ' fail' : ''}" data-m="${esc(m.id)}"><div class="tcbb">${showWho ? `<b class="tcwho" data-noi18n style="--h:${tcHue(tcWho(c, m.u))}">${esc(tcWho(c, m.u))}</b>` : ''}${q}${pic}${body}<small class="tct">${m.fail ? 'Not sent · tap to try again ' : ''}${esc(fT(m.at))}${m.meta && m.meta.ed ? ' <i class="tced">edited</i>' : ''}${mine && !m.del ? ' ' + tcTick(c, m) : ''}</small></div>${acts}</div>`;
}
function tcDrawConv() {
  const c = TC.chats[TC.open], box = $('tcMsgs');
  $('tc').classList.toggle('open', !!c); $('tcEmpty').hidden = !!c; $('tcV').hidden = !c;
  if (!c) { TC.sigM = TC.sigH = null; return; }
  const sub = c.kind === 'g' ? (() => { const o = tcOthers(c).map(m => String(m.name).split(' ')[0]); return ['You', ...o.slice(0, 4)].join(', ') + (o.length > 4 ? ' +' + (o.length - 4) : ''); })() : '';
  const hh = tcAv(c) + `<div class="tcht"><b data-noi18n>${esc(tcTitle(c))}</b><small data-noi18n>${esc(sub)}</small></div>`;
  if (TC.sigH !== hh) { TC.sigH = hh; $('tcHead').innerHTML = hh; } $('tcInfo').hidden = c.kind !== 'g';
  { const hb = TC_HEAD.filter(a => a.show(c)).map(a => `<button type="button" class="ib" data-ha="${esc(a.id)}">${esc(a.label(c))}</button>`).join(''), cb = TC_BTN.filter(a => a.show(c)).map(a => `<button type="button" class="tcatt" data-ba="${esc(a.id)}" title="${esc(a.title)}" aria-label="${esc(a.title)}">${esc(a.icon)}</button>`).join('');
    if (TC.sigX !== hb + '|' + cb) { TC.sigX = hb + '|' + cb; $('tcHeadBtns').innerHTML = hb; $('tcBtns').innerHTML = cb; } }
  const S = TC.M[c.id]; let h = '';
  if (!S || !S.loaded) h = `<p class="empty">${S && S.err ? esc(S.err) : 'Loading messages…'}</p>`;
  else {
    if (S.more) h += '<div class="tcmore"><button type="button" id="tcOlder" class="xs">Show older messages</button></div>';
    let day = '', lastU = '', marked = false; const by = new Map(S.list.map(m => [m.id, m]));
    for (const m of S.list) {
      const d = tcDayOf(m.at); if (d !== day) { day = d; lastU = ''; h += `<div class="tcd"><span>${esc(tcDayName(d))}</span></div>`; }
      if (!marked && TC.mark >= 0 && !m.pend && m.id > TC.mark && m.u !== TC.me) { marked = true; lastU = ''; h += '<div class="tcd tcnew"><span>New messages</span></div>'; }
      h += tcMsgHtml(c, m, c.kind === 'g' && m.u !== TC.me && m.u !== lastU, by); lastU = m.u;
    }
    if (!S.list.length) h = '<p class="empty">No messages yet. Say hello.</p>';
  }
  if (TC.sigM !== h) {
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 90, oldH = box.scrollHeight, oldT = box.scrollTop, fresh = TC.sigM === null || TC.jump;
    TC.sigM = h; box.innerHTML = h;
    if (fresh) { TC.jump = false; const nm = box.querySelector('.tcnew'); if (nm) nm.scrollIntoView({ block: 'center' }); else box.scrollTop = box.scrollHeight; }
    else if (TC.keep) { TC.keep = false; box.scrollTop = oldT + (box.scrollHeight - oldH); } // older messages were added above: what was on screen stays where it is
    else if (near) box.scrollTop = box.scrollHeight;
    else if (box.scrollHeight > oldH) $('tcDown').hidden = false;
    tcPics();
  }
  if (box.scrollHeight - box.scrollTop - box.clientHeight < 90) $('tcDown').hidden = true;
  // the reply and photo strips above the message box
  $('tcEd').hidden = !TC.ed; if (TC.ed) $('tcEdTx').textContent = TC.ed.t || '';
  $('tcRe').hidden = !TC.re; if (TC.re) { $('tcReWho').textContent = tcWho(c, TC.re.u); $('tcReTx').textContent = tcPrev(c, TC.re); }
  tcPhDraw();
  if (!S || !S.loaded) TC.jump = true; // still loading: the first drawing of the messages themselves goes to the "New messages" line (or to the end), not this placeholder
  // read mark: the chat is open and in front, so everything loaded counts as read
  // CT83: read only when the newest message is on screen (scrolled up to older messages, it waits for the scroll back down: see the scroll handler)
  const bx = $('tcMsgs'), away = !TC.jump && bx && bx.scrollHeight - bx.scrollTop - bx.clientHeight >= 90;
  if (S && S.loaded && tcShown() && !document.hidden && !away) { const top = S.list.filter(m => !m.pend && m.u !== TC.me).pop(); if (top && top.id > (c.seen || 0)) tcRead(c.id, top.id); }
}
function tcDraw() { if (!tcShown()) return; tcDrawList(); tcDrawConv(); tcSize(); }
// The composer's photo strip: a thumbnail with its own remove (x) for each photo waiting, and the count. Redrawn only when the photos change.
function tcPhDraw() {
  const phs = tcPhs(), row = $('tcPhRow'); $('tcPh').hidden = !phs.length; if (!phs.length) { row.textContent = ''; row._phs = []; return; }
  const old = row._phs || []; if (old.length !== phs.length || phs.some((s, i) => s !== old[i])) {
    row._phs = phs; row.textContent = '';
    phs.forEach((s, i) => { const w = document.createElement('div'), im = document.createElement('img'), x = document.createElement('button');
      w.className = 'tcphi'; im.alt = 'Photo ' + (i + 1); im.src = s; x.type = 'button'; x.dataset.phx = String(i); x.textContent = '✕'; x.setAttribute('aria-label', 'Remove photo');
      w.append(im, x); row.append(w); }); }
  $('tcPhCount').textContent = phs.length === 1 ? '1 photo selected' : phs.length + ' photos selected';
}
$('tcPhRow').onclick = e => { const b = e.target.closest('[data-phx]'); if (!b) return; const l = tcPhs(); l.splice(+b.dataset.phx, 1); tcPhSet(l); tcDraw(); $('tcIn').focus(); };
// Photos are fetched when their message is on screen, and kept for as long as the page is open.
function tcPics() {
  // CT66: a photo that is refused is marked 'gone' (and so not asked for again on every redraw). CT95: a network error is asked again in a few seconds, not left broken until reload
  $('tcMsgs').querySelectorAll('.tcpic:not(.gone) img:not([src])').forEach(async im => {
    const id = +im.closest('[data-pic]').dataset.pic; if (!id) return;
    if (TC.imgs[id] === '') return im.closest('.tcpic').classList.add('gone'); // '' = asked before and refused: not asked again (CT66)
    try { const p = TC.imgs[id] && typeof TC.imgs[id] !== 'string' ? TC.imgs[id] : (TC.imgs[id] = tcApi('img/' + id).then(j => safeImg(j.img) || '')); const src = await p; TC.imgs[id] = src; tcImgTrim();
      const el = $('tcMsgs').querySelector(`[data-pic="${id}"] img`); if (el && src) el.src = src; else if (el) el.closest('.tcpic').classList.add('gone'); }
    catch (e) { const again = e && (e.code === 'unavailable' || e.code === 'rate_limited'); if (again) delete TC.imgs[id]; else TC.imgs[id] = ''; // a photo the server will not give stays "not available" until the page is loaded again
      if (again) setTimeout(() => { if (TC.open && $('tcMsgs')) tcPics(); }, e.code === 'unavailable' ? 4000 : 15000); else im.closest('.tcpic').classList.add('gone'); }
  });
}
// CT36: the photos kept in memory are those on screen and the newest 60 besides (was: every photo ever shown, until the page was loaded again)
const TC_IMG_KEEP = 60;
function tcImgTrim() { const ks = Object.keys(TC.imgs); if (ks.length <= TC_IMG_KEEP) return; let over = ks.length - TC_IMG_KEEP;
  for (const k of ks) { if (over <= 0) break; if (typeof TC.imgs[k] !== 'string' || $('tcMsgs').querySelector(`[data-pic="${k}"]`)) continue; delete TC.imgs[k]; over--; } }
// The chat box fills the screen under the menu; on a phone an open chat takes the whole visible screen (above the keyboard).
function tcSize() {
  document.body.classList.toggle('tcfull', tcShown() && !!TC.chats[TC.open] && tcPhone());
  if (!tcShown()) return; const el = $('tc'), vv = window.visualViewport;
  if (window.LN && LN.inChat) { el.style.height = ''; return; } // in the launcher's panel the panel sets the height
  if (tcPhone()) { el.style.height = ''; const h = vv ? vv.height : innerHeight; el.style.setProperty('--tcvh', h + 'px'); el.style.setProperty('--tcvt', (vv ? vv.offsetTop : 0) + 'px'); el.classList.toggle('kb', h < innerHeight - 120); }
  else el.style.height = Math.max(380, innerHeight - (el.getBoundingClientRect().top + scrollY) - 62) + 'px';
}
addEventListener('resize', tcSize);
if (window.visualViewport) { visualViewport.addEventListener('resize', tcSize); visualViewport.addEventListener('scroll', tcSize); }

/* ----- opening a chat, sending ----- */
const tcPrevMeta = x => ({ name: x.name ?? null, dur: x.dur ?? null, t: x.t ?? null, ty: x.ty ?? null, n: x.n ?? null }); // CT112: what a one-line preview needs of a message's meta (the same five the server sends)
const TC_DR = { re: {}, ph: {}, phx: {} }; // CT35: the reply quote and the photo of each chat's draft (phx: the 2nd to 10th photo of a batch; ph is the first)
const TC_PH_MAX = 10; // photos per send: the most the composer holds
// The photos waiting in the composer, in the order picked: TC.ph is the first, TC.phx the rest (only while TC.ph is set)
const tcPhs = () => TC.ph ? [TC.ph, ...(TC.phx || [])] : [];
const tcPhSet = list => { TC.ph = list[0] || ''; TC.phx = list.slice(1); };
function tcOpen(id) {
  if (TC.ed) { TC.ed = null; $('tcIn').value = TC.edKeep || ''; TC.edKeep = ''; TC.re = TC.edRe || null; TC.edRe = null; }
  if (TC.open && $('tcIn')) { TC.draft[TC.open] = $('tcIn').value; TC_DR.re[TC.open] = TC.re; TC_DR.ph[TC.open] = TC.ph; TC_DR.phx[TC.open] = TC.phx || []; }
  TC.open = Object.prototype.hasOwnProperty.call(TC.chats, id) ? id : ''; TC.sel = 0; TC.re = TC_DR.re[TC.open] || null; TC.ph = TC_DR.ph[TC.open] || ''; TC.phx = TC_DR.phx[TC.open] || []; TC.sigM = null; $('tcDown').hidden = true;
  const c = TC.chats[TC.open]; TC.mark = c && c.unread ? c.seen || 0 : -1; // -1: no "New messages" line (0 = nothing of this chat was read yet: the line goes above its first message)
  $('tcIn').value = (c && TC.draft[c.id]) || ''; tcGrow();
  if (c && !(TC.M[c.id] && TC.M[c.id].loaded)) tcLoad(c.id);
}
// Go to a chat, or back to the list (id ''). In the Quick Access drawer the chat changes in place: the hash keeps the ERP screen the user is on, so the drawer does not close.
function tcGoto(id) { if (window.LN && LN.inChat) { tcOpen(id); tcDraw(); return; } location.hash = id ? 'chat/' + id : 'chat'; }
function tcGrow() { const t = $('tcIn'); t.style.height = 'auto'; t.style.height = Math.min(132, Math.max(44, t.scrollHeight + 2)) + 'px'; }
const TC_Q = {}; // per chat: the send that is on its way. The next one waits for it, so messages arrive in the order they were written
function tcPost(c, m) {
  m.fail = false; if (tcShown() && TC.open === c) tcDraw();
  const go = () => tcPost1(c, m), p = TC_Q[c] = (TC_Q[c] || Promise.resolve()).then(go, go);
  p.then(() => { if (TC_Q[c] === p) delete TC_Q[c]; }); return p;
}
async function tcPost1(c, m) {
  { const S = TC.M[c]; if (S && !S.list.includes(m)) return; } // it was sent meanwhile (the server's copy came with the news) or removed
  // F01-006: an earlier message of this chat that is still not sent (no connection) holds this one back, so the order written is kept; the resend goes in order
  { const S = TC.M[c], i = S ? S.list.indexOf(m) : -1; if (S && S.list.some((x, k) => k < i && x !== m && x.pend && x.fail && x.net)) { m.fail = true; m.net = true; if (tcShown()) tcDraw(); return; } }
  try {
    const j = await tcApi('send', { c, text: m.t, img: m.local || null, re: m.re ? m.re.id : null, cid: m.cid, ...(m.kind && m.kind !== 'text' ? { kind: m.kind, meta: m.meta } : m.meta ? { meta: m.meta } : {}) });
    const S = TC.M[c]; if (j.msg.img && m.local) TC.imgs[j.msg.id] = m.local;
    if (S) { S.list = S.list.filter(x => x !== m && x.id !== m.id); tcMerge(S, [j.msg]); }
    const s = TC.chats[c]; if (s && (!s.last || s.last.id < j.msg.id)) s.last = { id: j.msg.id, u: j.msg.u, at: j.msg.at, kind: j.msg.kind, t: j.msg.t, img: j.msg.img, del: 0, ...(j.msg.meta && typeof j.msg.meta === 'object' ? { meta: tcPrevMeta(j.msg.meta) } : {}) };
  } catch (e) { m.fail = true; m.net = !!(e && e.code === 'unavailable');
    if (e && e.code === 'invalid_argument' && m.re && /reply to is not in this chat/.test(e.message || '')) { m.re = null; toast('The message you replied to was deleted. Tap Try again to send it without the quote.'); } // F17-010: the quote goes; Try again sends the text
    else if (e && e.code !== 'unavailable') { toast(failMsg(e)); if (e.code === 'not_found') tcPoll(); } }
  if (tcShown()) tcDraw();
}
// Messages that could not go out because there was no connection are sent again by themselves once the connection is back
// (the "online" event, or a refresh that got through). At most 6 own tries each; after that "tap to try again" stays. The server
// knows each message by its device id (cid), so a message that did arrive the first time is not posted twice.
function tcResend() {
  if (navigator.onLine === false) return;
  for (const c in TC.M) for (const m of TC.M[c].list) if (m.pend && m.fail && m.net && (m.tries = (m.tries || 0) + 1) <= 6) tcPost(c, m);
}
addEventListener('online', () => { tcResend(); }); // the poll that follows (bottom of this file) is the one that asks
// Edit chat: the composer holds the text of the message being edited; Send saves it (the server checks the rules). Cancel restores the draft.
function tcEdEnd() { TC.ed = null; $('tcIn').value = TC.edKeep || ''; TC.edKeep = ''; TC.re = TC.edRe || null; TC.edRe = null; tcGrow(); tcDraw(); } // F17-007: the draft and the reply the user had before editing come back
async function tcEditSend(c) {
  const m = TC.ed, text = $('tcIn').value.replace(/\r\n?/g, '\n').trim();
  if (!text) return toast('Write a message. To remove it, use Delete.');
  if (text.length > TC_MAX) return toast('The message is too long (4,000 letters at most).');
  if (text === m.t) return tcEdEnd();
  try { const j = await tcApi('msgedit', { id: m.id, text }); Object.assign(m, j.msg); tcEdEnd(); }
  catch (x) { toast(failMsg(x)); }
}
$('tcEdX').onclick = () => { tcEdEnd(); $('tcIn').focus(); };
// Send a message into a chat: it shows at once as "sending" and goes to the server. f = { text, img (data URL), re (a message), kind, meta }.
function tcPush(cid0, f) {
  const c = TC.chats[cid0]; if (!c) return null; TC.idleN = 0; // my own message: back to the quick poll
  const S = TC.M[c.id] = TC.M[c.id] || { list: [], more: false, loaded: false, busy: false }; // may be sent while the older messages are still loading
  const cid = uid('m'), r = f.re, m = { id: 'p' + cid, cid, pend: true, c: c.id, u: TC.me, at: Date.now(), kind: f.kind || 'text', meta: f.meta ?? null, t: f.text || '', img: f.img ? 1 : 0, local: f.img || '', re: r ? { id: r.id, u: r.u, kind: r.kind, t: r.t, img: r.img, del: r.del, ...(r.meta && typeof r.meta === 'object' ? { meta: tcPrevMeta(r.meta) } : {}) } : null, del: 0 };
  S.list.push(m); if (c.id === TC.open) { TC.sel = 0; TC.mark = -1; TC.jump = true; }
  m.sent = tcPost(c.id, m); return m;
}
function tcSend() {
  const c = TC.chats[TC.open]; if (!c) return;
  if (TC.ed) return tcEditSend(c);
  const text = $('tcIn').value.replace(/\r\n?/g, '\n').trim(), phs = tcPhs(); if (!text && !phs.length) return;
  if (text.length > TC_MAX) return toast('The message is too long (4,000 letters at most).');
  const re = TC.re; $('tcIn').value = ''; delete TC.draft[c.id]; TC.re = null; TC.ph = ''; TC.phx = []; tcGrow();
  if (!phs.length) return void tcPush(c.id, { text, re });
  tcSendPhotos(c.id, phs, text, re);
}
// Each photo is its own photo message, in the order picked (the sends queue in order: tcPush). The text and the reply go with the first one.
// A photo that fails does not stop the others; when some fail the user is told how many.
async function tcSendPhotos(cid, phs, text, re) {
  const ms = phs.map((img, i) => tcPush(cid, { text: i ? '' : text, img, re: i ? null : re })).filter(Boolean);
  await Promise.all(ms.map(m => m.sent));
  const bad = ms.filter(m => m.fail).length;
  if (bad && ms.length > 1) toast(bad + ' of ' + ms.length + ' photos could not be sent. Tap each one that failed to try again.');
}
$('tcForm').onsubmit = e => { e.preventDefault(); tcSend(); $('tcIn').focus(); };
$('tcIn').addEventListener('input', tcGrow);
$('tcIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !tcPhone()) { e.preventDefault(); tcSend(); } });
// Several photos can be picked at once: they are made small one after another, in the order picked, and added to the strip (at most TC_PH_MAX)
$('tcFile').onchange = async () => {
  const files = Array.from($('tcFile').files || []), c0 = TC.open; $('tcFile').value = ''; if (!files.length) return;
  const room = TC_PH_MAX - tcPhs().length; if (room <= 0) return toast('Up to ' + TC_PH_MAX + ' photos can go in one send. Send them first.');
  const take = files.slice(0, room), left = files.length - take.length, got = []; let skip = 0, why = '';
  for (const f of take) {
    let d = ''; try { d = await imgToData(f, 1400, 1400, .7); if (d.length > TC_IMG) d = await imgToData(f, 1000, 1000, .6); } catch (e) { d = ''; why = 'This file is not a photo the app can read.'; }
    if (TC.open !== c0) return toast('The photos were not added: you left the chat while they were read. Open that chat and add them again.'); // F17-008: say so, do not drop them silently; none of them goes into another chat
    if (!d) { skip++; continue; }
    if (d.length > TC_IMG || !safeImg(d)) { skip++; why = 'Photo is too large. Try a smaller photo.'; continue; }
    got.push(d);
  }
  if (got.length) { tcPhSet([...tcPhs(), ...got].slice(0, TC_PH_MAX)); tcDraw(); $('tcIn').focus(); }
  if (skip) toast(take.length === 1 ? why : skip + ' of ' + take.length + ' photos could not be read. ' + why);
  if (left) toast('Up to ' + TC_PH_MAX + ' photos can go in one send. ' + left + ' not added.');
};
$('tcReX').onclick = () => { TC.re = null; tcDraw(); };
$('tcDown').onclick = () => { const b = $('tcMsgs'); b.scrollTop = b.scrollHeight; $('tcDown').hidden = true; };
$('tcMsgs').addEventListener('scroll', () => { const b = $('tcMsgs'); if (b.scrollHeight - b.scrollTop - b.clientHeight < 90) { $('tcDown').hidden = true; const c = TC.chats[TC.open], S = TC.M[TC.open]; /* CT83: back at the newest message: it counts as read now */ if (c && S && S.loaded && !document.hidden) { const top = S.list.filter(m => !m.pend && m.u !== TC.me).pop(); if (top && top.id > (c.seen || 0)) tcRead(c.id, top.id); } }
  const S = TC.M[TC.open]; if (b.scrollTop < 60 && S && S.loaded && S.more && !S.busy) tcLoad(TC.open, true); }, { passive: true });
$('tcMsgs').addEventListener('click', async e => {
  const t = e.target, c = TC.chats[TC.open], S = c && TC.M[c.id]; if (!c || !S) return;
  if (t.closest('a')) return;
  if (t.closest('#tcOlder')) return tcLoad(c.id, true);
  const row = t.closest('[data-m]'), m = row && S.list.find(x => String(x.id) === row.dataset.m);
  const pic = t.closest('[data-pic]'); if (pic && m) { const src = m.local || (typeof TC.imgs[m.id] === 'string' ? TC.imgs[m.id] : ''); if (src) { $('tcBigImg').src = src; $('tcBigDlg').showModal(); } return; }
  const q = t.closest('[data-q]'); if (q) { const el = $('tcMsgs').querySelector(`[data-m="${q.dataset.q}"]`); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1200); } else return tcdJump(c.id, +q.dataset.q); return; } // CT47: older messages are loaded until it is there
  const a = t.closest('[data-ma]');
  if (a && m) { const k = a.dataset.ma; TC.sel = 0;
    if (k.startsWith('x:')) { const x = TC_ACT.find(y => y.id === k.slice(2)); tcDraw(); return x && x.run(c, m); }
    if (k === 'reply') { if (TC.ed) tcEdEnd(); TC.re = m; tcDraw(); return $('tcIn').focus(); } // F17-006: Reply leaves Edit mode
    if (k === 'copy') { try { await navigator.clipboard.writeText(m.t); toast('Copied'); } catch (x) { toast('Could not copy.'); } return tcDraw(); }
    if (k === 'edit') { if (!TC.ed) { TC.edKeep = $('tcIn').value; TC.edRe = TC.re; } /* F17-007: a second Edit keeps the first draft */ TC.ed = m; TC.re = null; $('tcIn').value = m.t || ''; tcGrow(); tcDraw(); $('tcIn').focus(); return; }
    if (k === 'retry') return tcPost(c.id, m);
    if (k === 'drop') { S.list = S.list.filter(x => x !== m); return tcDraw(); }
    if (k === 'del') { if (!(await confirm2('Delete this message?', 'It is removed for everyone in the chat. They will see “Message deleted”.', 'Delete'))) return tcDraw();
      try { await tcApi('del', { id: m.id }); m.del = 1; m.t = ''; m.img = 0; m.re = null; delete TC.imgs[m.id]; const s = TC.chats[c.id]; if (s && s.last && s.last.id === m.id) s.last = { ...s.last, del: 1, t: '', img: 0 }; } catch (x) { toast(failMsg(x)); } return tcDraw(); }
  }
  if (!row || !m || m.del || !t.closest('.tcbb')) { if (TC.sel) { TC.sel = 0; tcDraw(); } return; }
  if (m.pend && !m.fail) return;
  TC.sel = TC.sel === m.id ? 0 : m.id; tcDraw();
  if (TC.sel) { const el = $('tcMsgs').querySelector('.tcb.sel'); if (el) el.scrollIntoView({ block: 'nearest' }); }
});
$('tcBigX').onclick = () => $('tcBigDlg').close();
$('tcBigDlg').addEventListener('click', e => { if (e.target === $('tcBigDlg') || e.target === $('tcBigImg')) $('tcBigDlg').close(); });
$('tcList').onclick = e => { const b = e.target.closest('[data-c]'); if (b) tcGoto(b.dataset.c); };
$('tcQ').oninput = () => { TC.q = $('tcQ').value; tcDrawList(); };
$('tcBack').onclick = () => { tcGoto(''); };
$('tcHeadBtns').onclick = e => { const b = e.target.closest('[data-ha]'), c = TC.chats[TC.open], a = b && TC_HEAD.find(y => y.id === b.dataset.ha); if (a && c) a.run(c); };
$('tcBtns').onclick = e => { const b = e.target.closest('[data-ba]'), c = TC.chats[TC.open], a = b && TC_BTN.find(y => y.id === b.dataset.ba); if (a && c) a.run(c); };

/* ----- new chat / new group ----- */
const tcPeople = async () => { try { TC.people = (await tcApi('people')).people.sort((a, b) => cmp(a.name, b.name)); } catch (e) { toast(failMsg(e)); } };
function tcDrawNew() {
  const N = TC.nd, q = N.q.trim().toLowerCase(), list = TC.people.filter(p => !q || String(p.name).toLowerCase().includes(q)), grp = N.mode === 'grp';
  $('tcNewSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.nm === N.mode));
  $('tcGName').hidden = !grp; $('tcNewGo').hidden = !grp; $('tcNewGo').textContent = 'Create group' + (N.pick.size ? ' (' + N.pick.size + ')' : '');
  $('tcNewList').innerHTML = list.map(p => grp ? `<label class="tcp"><input type="checkbox" data-pk="${esc(p.id)}"${N.pick.has(p.id) ? ' checked' : ''}><span class="tcav" style="--h:${tcHue(p.name)}" aria-hidden="true" data-noi18n>${esc(tcIni(p.name))}</span><b data-noi18n>${esc(p.name)}</b></label>`
    : `<button type="button" class="tcp" data-to="${esc(p.id)}"><span class="tcav" style="--h:${tcHue(p.name)}" aria-hidden="true" data-noi18n>${esc(tcIni(p.name))}</span><b data-noi18n>${esc(p.name)}</b></button>`).join('')
    || `<p class="note">${TC.people.length ? 'No one with this name.' : 'No other users have chat yet. An admin adds users in Admin Panel → Users & PIN.'}</p>`;
}
$('tcNew').onclick = async () => { TC.nd = { mode: 'one', q: '', pick: new Set() }; $('tcNewQ').value = ''; $('tcGName').value = ''; $('tcNewErr').textContent = ''; $('tcNewList').innerHTML = '<p class="note">Loading…</p>'; $('tcNewDlg').showModal(); await tcPeople(); tcDrawNew(); };
$('tcNewQ').oninput = () => { TC.nd.q = $('tcNewQ').value; tcDrawNew(); };
$('tcNewSeg').onclick = e => { const b = e.target.closest('[data-nm]'); if (!b) return; TC.nd.mode = b.dataset.nm; $('tcNewErr').textContent = ''; tcDrawNew(); if (TC.nd.mode === 'grp') $('tcGName').focus(); };
$('tcNewX').onclick = () => $('tcNewDlg').close();
async function tcGo(p, body) { // make or open a chat, then show it
  const j = await tcApi(p, body); await tcNow(); $('tcNewDlg').close(); tcGoto(j.c);
}
$('tcNewList').addEventListener('click', async e => { const b = e.target.closest('[data-to]'); if (!b || b.disabled) return; b.disabled = true; try { await tcGo('open', { to: b.dataset.to }); } catch (x) { $('tcNewErr').textContent = failMsg(x); b.disabled = false; } });
$('tcNewList').addEventListener('change', e => { const k = e.target.dataset && e.target.dataset.pk; if (!k) return; if (e.target.checked && TC.nd.pick.size >= CHAT_GROUP_MAX - 1) { e.target.checked = false; toast('A group can have 100 people at most.'); return; } e.target.checked ? TC.nd.pick.add(k) : TC.nd.pick.delete(k); $('tcNewGo').textContent = 'Create group' + (TC.nd.pick.size ? ' (' + TC.nd.pick.size + ')' : ''); });
$('tcNewGo').onclick = async () => {
  const name = $('tcGName').value.replace(/\s+/g, ' ').trim(), er = $('tcNewErr'); er.textContent = '';
  if (!name) { er.textContent = 'Enter a group name.'; return $('tcGName').focus(); }
  if (/[<>]/.test(name)) return er.textContent = 'The group name cannot contain < or >.';
  if (!TC.nd.pick.size) return er.textContent = 'Tick at least one person.';
  $('tcNewGo').disabled = true; try { await tcGo('group', { name, members: [...TC.nd.pick] }); } catch (x) { er.textContent = failMsg(x); } $('tcNewGo').disabled = false;
};

/* ----- group info: name, members, leave ----- */
function tcDrawInfo() {
  const c = TC.chats[TC.open]; if (!c || c.kind !== 'g') { if ($('tcInfoDlg').open) $('tcInfoDlg').close(); return; }
  const boss = admin || (c.by === TC.me && !c.ann), I = TC.info, // CT105: an announcement chat is changed by admins only
    here = new Set(c.members.map(m => m.id));
  $('tcIName').value = document.activeElement === $('tcIName') ? $('tcIName').value : c.name; $('tcIName').readOnly = !boss; $('tcISave').hidden = !boss; $('tcIAdd').hidden = !boss || I.add;
  $('tcINote').textContent = boss ? 'You can rename this group and add or remove people.' : c.ann ? 'Only an admin can change an announcement chat.' : 'Only ' + tcWho(c, c.by) + ' (who looks after this group) or an admin in it can change it.';
  $('tcIMem').innerHTML = `<b>${c.members.length} member${c.members.length === 1 ? '' : 's'}</b>` + c.members.map(m => `<div class="tcp"><span class="tcav" style="--h:${tcHue(m.name)}" aria-hidden="true" data-noi18n>${esc(tcIni(m.name))}</span><b data-noi18n>${esc(m.id === TC.me ? m.name + ' (you)' : m.name)}</b>${m.id === c.by ? '<span class="chip rt-ch">Group admin</span>' : admin ? `<button type="button" class="xs" data-own="${esc(m.id)}">Make group admin</button>` : ''}${boss && m.id !== TC.me ? `<button type="button" class="xs tcdanger" data-rm="${esc(m.id)}" aria-label="Remove ${esc(m.name)}">Remove</button>` : ''}</div>`).join('');
  const can = TC.people.filter(p => !here.has(p.id));
  $('tcIHist').checked = !!I.hist; // "Show them the earlier messages": not ticked unless the person adding ticks it (one choice for everyone added in this step)
  $('tcIAddBox').hidden = !I.add; if (I.add) $('tcIAddList').innerHTML = can.map(p => `<label class="tcp"><input type="checkbox" data-ak="${esc(p.id)}"${I.pick.has(p.id) ? ' checked' : ''}><span class="tcav" style="--h:${tcHue(p.name)}" aria-hidden="true" data-noi18n>${esc(tcIni(p.name))}</span><b data-noi18n>${esc(p.name)}</b></label>`).join('') || '<p class="note">Everyone who has chat is already in this group.</p>';
}
const tcEdit = async body => { const er = $('tcIErr'); er.textContent = ''; try { await tcApi('edit', { c: TC.open, ...body }); await tcNow(); tcDrawInfo(); return true; } catch (x) { er.textContent = failMsg(x); return false; } };
$('tcInfo').onclick = () => { TC.info = { add: false, pick: new Set() }; $('tcIErr').textContent = ''; tcDrawInfo(); $('tcInfoDlg').showModal(); };
$('tcIX').onclick = () => $('tcInfoDlg').close();
$('tcISave').onclick = async () => { const name = $('tcIName').value.replace(/\s+/g, ' ').trim(); if (!name || /[<>]/.test(name)) return $('tcIErr').textContent = 'Enter a group name (no < or >).'; const b = $('tcISave'); if (b.disabled) return; b.disabled = true; try { $('tcIName').blur(); if (await tcEdit({ name })) toast('Group renamed'); } finally { b.disabled = false; } };
$('tcIAdd').onclick = async () => { TC.info.add = true; TC.info.pick = new Set(); await tcPeople(); tcDrawInfo(); };
{ const box = $('tcIAddBox'), list = $('tcIAddList'); if (box && list && !$('tcIAddQ')) { const q = document.createElement('input'); q.type = 'search'; q.id = 'tcIAddQ'; q.placeholder = 'Search people'; q.setAttribute('aria-label', 'Search people'); q.autocomplete = 'off'; list.before(q);
    q.addEventListener('input', () => { const s = q.value.trim().toLowerCase(); [...list.children].forEach(l => { l.hidden = !!s && !(l.textContent || '').toLowerCase().includes(s); }); }); } } // the people who can be added: a search box above them
$('tcIAddList').addEventListener('change', e => { const k = e.target.dataset && e.target.dataset.ak; if (k) { const cc = TC.chats[TC.open]; if (e.target.checked && cc && cc.members.length + TC.info.pick.size >= CHAT_GROUP_MAX) { e.target.checked = false; toast('A group can have 100 people at most.'); return; } e.target.checked ? TC.info.pick.add(k) : TC.info.pick.delete(k); } });
$('tcIHist').addEventListener('change', e => { TC.info.hist = e.target.checked; });
$('tcIAddGo').onclick = async () => { if (!TC.info.pick.size) return $('tcIErr').textContent = 'Tick who to add.'; const ab = $('tcIAddGo'), cc = TC.chats[TC.open]; if (ab.disabled) return; if (cc && cc.members.length + TC.info.pick.size > CHAT_GROUP_MAX) return $('tcIErr').textContent = 'A group can have 100 people at most.';
  ab.disabled = true; try { if (await tcEdit({ add: [...TC.info.pick], hist: !!TC.info.hist })) { TC.info = { add: false, pick: new Set() }; tcDrawInfo(); toast('Added to the group'); } } finally { ab.disabled = false; } };
$('tcIMem').addEventListener('click', async e => { const ow = e.target.closest('[data-own]'); if (ow) { const c = TC.chats[TC.open], m = c && c.members.find(x => x.id === ow.dataset.own); if (!m) return; // admin: the group's owner, changed at any time
  try { await tcApi('owner', { c: c.id, to: m.id }); await tcNow(); tcDrawInfo(); toast('Group admin changed'); } catch (x) { $('tcIErr').textContent = failMsg(x); } return; }
  const b = e.target.closest('[data-rm]'); if (!b) return; const c = TC.chats[TC.open], m = c && c.members.find(x => x.id === b.dataset.rm); if (!m) return;
  $('tcInfoDlg').close(); const yes = await confirm2('Remove ' + m.name + ' from ' + c.name + '?', 'They will no longer see this group or its messages.', 'Remove'); if (TC.open === c.id && TC.chats[c.id]) $('tcInfoDlg').showModal(); /* not if the chat was left meanwhile */ if (yes && TC.open === c.id && TC.chats[c.id] && await tcEdit({ remove: [m.id] })) toast(m.name + ' removed from the group'); });
$('tcILeave').onclick = async () => { const c = TC.chats[TC.open]; if (!c) return; $('tcInfoDlg').close();
  if (!(await confirm2('Leave ' + c.name + '?', 'You will no longer see this group or its messages. Someone in the group can add you again.', 'Leave group'))) return $('tcInfoDlg').showModal();
  try { await tcApi('leave', { c: c.id }); delete TC.chats[c.id]; delete TC.M[c.id]; TC.open = ''; tcGoto(''); tcBadge(); toast('You left ' + c.name); } catch (x) { toast(failMsg(x)); } };

/* ----- the screen, the badge, starting and stopping ----- */
VIEWS.chat = () => {
  const sub = location.hash.slice(1).split('/')[1] || '';
  const own = Object.prototype.hasOwnProperty.call(TC.chats, sub); // #chat/constructor and the like are not chats
  if (sub !== TC.open) { if (sub && !own && TC.first) { /* the list is still on its way: tcTake draws again */ } else if (sub && !own) { location.replace('#chat'); return; } else tcOpen(sub); }
  else if (own && !(TC.M[sub] && (TC.M[sub].loaded || TC.M[sub].busy))) tcLoad(sub); // back on Chat: the open chat's messages were dropped meanwhile (it changed while another screen was shown)
  tcDraw();
};
if (typeof MN_IC === 'object') MN_IC.chat = '💬';
{ const m = $('bnMore'); if (m && !$('tcMoreN')) { const b = document.createElement('b'); b.className = 'tcn'; b.id = 'tcMoreN'; b.hidden = true; m.appendChild(b); }
  // the More menu shows the unread count on its Chat button
  if (m) m.addEventListener('click', () => setTimeout(() => { const b = document.querySelector('#mnGrid [data-mt="chat"]'), n = tcUnread(); if (b && n && !b.querySelector('.tcn')) b.insertAdjacentHTML('beforeend', `<b class="tcn">${n > 99 ? '99+' : n}</b>`); }, 0)); }
HOOKS.push(() => {
  // phone: the bottom bar's rule (which buttons show) is in mobile.js; Chat and Tasks are always in it when the user may open them
  const on = tcOn();
  if (on && !TC.on) { TC.on = true; TC.fails = 0; tcPoll(); }
  else if (!on && TC.on) { TC.on = false; clearTimeout(TC.t); TC.v = 0; TC.chats = {}; TC.M = {}; TC.open = ''; TC.first = true; }
  if (!tcShown()) document.body.classList.remove('tcfull');
  tcBadge();
});
addEventListener('hashchange', () => { if (!tcShown()) document.body.classList.remove('tcfull'); TC.idleN = 0; if (TC.on && !TC.p) { clearTimeout(TC.t); tcShown() ? tcPoll() : tcLoop(); } });
document.addEventListener('visibilitychange', () => { if (!TC.on) return; if (document.hidden) tcLoop(); else { TC.fails = 0; TC.idleN = 0; tcPoll(true); if (tcShown()) tcDraw(); } }); // F05-003: a request that hung in the background does not hold this one back
addEventListener('online', () => { if (TC.on) { TC.fails = 0; tcPoll(true); } });
addEventListener('pointerdown', () => { TC.idleN = 0; }, { capture: true, passive: true }); // a touch: the Chat screen polls at the quick rate again
