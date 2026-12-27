/* ---------- Team chat, part e: message info (who has read), mute a chat, online / last seen, typing… ----------
   Loaded after chat.js and uses its hooks. The server part is the block "chat e" in the API file; tables: schema-chat-e.sql.
   - Message info: "Info" under my own message. Who has read comes from the read markers the chat list already carries
     (members[].seen); the time comes from GET /api/chat/einfo/<id> (known for what was read at the marker's last move).
   - Mute: my own setting for a chat (8 hours, 1 week, until turned back on). A muted chat gives no pop-up and its unread count is not in the Chat badge,
     except messages that call me by name (TC.quiet, TC.quietN, asked by tcUnread in chat.js); its own count stays in the list, grey, with 🔕.
     A message that mentions me still gives a pop-up when the server finds my user id in the message's meta.mentions.
   - Presence and typing arrive with the normal poll as the event 'epres' (no extra request): { now, on: { user: last active }, typ: [[chat, user, at]] }.
     "online" = the user's app asked for chat news in the last 2 minutes. While keys are pressed this file tells the server
     every 4 s at most (POST etyping); a typing note is dropped 5.5 s after it was last confirmed. */
const TCE = { mute: {}, men: {}, menN: {}, pend: null, pop: null, on: {}, off: 0, typ: {}, tSent: 0, tChat: '', info: null, mc: '', mt: 0, n: 0, tmr: 0 };
const TCE_ONLINE = 120000, TCE_TYP = 5500, TCE_SEND = 4000;
const tceNow = () => Date.now() + TCE.off; // the server's clock (presence and mute times are the server's)
const tceMuted = c => { const u = c ? TCE.mute[c.id] : null; return u != null && (u === 0 || u > tceNow()); };
TC.quiet = tceMuted;
TC.quietN = c => c.unread > 0 && (TCE.men[c.id] || 0) > (c.seen || 0) ? (TCE.menN[c.id] || 1) : 0; // CT90: a muted chat counts its unread messages that call me by name (the server's count; 1 when it is not known)
const tceOnline = id => (TCE.on[id] || 0) > tceNow() - TCE_ONLINE;
const tceLast = id => { const t = TCE.on[id]; if (!t) return ''; if (tceOnline(id)) return 'online';
  const at = t - TCE.off, d = tcDayOf(at); return d === srvToday() ? 'last seen today at ' + fT(at) : d === addDays(srvToday(), -1) ? 'last seen yesterday at ' + fT(at) : 'last seen ' + fD(d); };
const tceTypers = c => { const t = TCE.typ[c.id]; if (!t) return []; const now = Date.now(); return tcOthers(c).filter(m => t[m.id] && now - t[m.id] < TCE_TYP); };
const tceFirst = n => String(n || '').split(' ')[0];
const tceTypTx = (c, full) => { const w = tceTypers(c); return !w.length ? '' : c.kind !== 'g' && !full ? 'typing…' : w.length === 1 ? tceFirst(w[0].name) + ' is typing…' : w.length + ' people are typing…'; };
const tceSet = (el, tx) => { if (el.dataset.t !== tx) { el.dataset.t = tx; el.textContent = tx; } }; // the page translator may change the words shown: what was set is kept beside them
const tceWhen = t => { const d = tcDayOf(t); return d === srvToday() ? `<span data-noi18n>${esc(fT(t))}</span>` : d === addDays(srvToday(), -1) ? `<span>Yesterday</span> <span data-noi18n>${esc(fT(t))}</span>` : `<span>${esc(fD(d))}</span> <span data-noi18n>${esc(fT(t))}</span>`; };

/* ----- what this file adds to the page (so the page file needs only the script tag) ----- */
document.body.insertAdjacentHTML('beforeend', `<dialog id="tceInfoDlg" class="sm"><div class="dlg"><h2>Message info</h2><div class="tceq"><span id="tceInfoMsg" data-noi18n></span><small id="tceInfoAt"></small></div><div class="tcpl" id="tceInfoList"></div><p class="err" id="tceInfoErr"></p><div class="foot"><button type="button" id="tceInfoX">Close</button></div></div></dialog>
<dialog id="tceMuteDlg" class="sm"><div class="dlg"><h2>Mute this chat</h2><p class="note" id="tceMuteNote"></p><div class="tcemo" id="tceMuteFor"><button type="button" data-ef="8h">8 hours</button><button type="button" data-ef="1w">1 week</button><button type="button" data-ef="on">Until I turn it back on</button></div><p class="err" id="tceMuteErr"></p><div class="foot"><button type="button" class="l" id="tceMuteOff">🔔 Unmute</button><button type="button" id="tceMuteX">Cancel</button></div></div></dialog>`);
$('tcRe').insertAdjacentHTML('beforebegin', '<div class="tcetyp" id="tceTyp" hidden><span class="tcedots" aria-hidden="true"><i></i><i></i><i></i></span><span id="tceTypTx" aria-live="polite"></span></div>');

/* ----- drawing: marks added to what chat.js has drawn (it draws again only when its own content changes, so these are put back after each draw) ----- */
function tceList() {
  $('tcList').querySelectorAll('.tcli[data-c]').forEach(row => {
    const c = TC.chats[row.dataset.c], lt = row.querySelector('.tclt'), tm = row.querySelector('.tclr small'), av = row.querySelector('.tcav'); if (!c || !lt || !tm) return;
    const mu = tceMuted(c), at = mu && c.unread > 0 && (TCE.men[c.id] || 0) > (c.seen || 0);
    row.classList.toggle('tcemu', mu);
    let el = tm.querySelector('.tcemi'); if (mu && !el) tm.insertAdjacentHTML('afterbegin', '<span class="tcemi" role="img" title="Muted" aria-label="Muted">🔕</span>'); else if (!mu && el) el.remove();
    el = tm.querySelector('.tceat'); if (at && !el) tm.insertAdjacentHTML('afterbegin', '<span class="tceat" role="img" title="You were mentioned" aria-label="You were mentioned">@</span>'); else if (!at && el) el.remove();
    if (av && c.kind !== 'g') { const o = tcOthers(c)[0]; av.classList.toggle('tceon', !!o && tceOnline(o.id)); }
    const tx = tceTypTx(c); el = lt.querySelector('.tcety');
    if (tx) { if (!el) { el = document.createElement('small'); el.className = 'tcety'; lt.appendChild(el); } tceSet(el, tx); } else if (el) el.remove();
    row.classList.toggle('tcetp', !!tx);
  });
}
function tceHead() {
  const c = TC.chats[TC.open], ht = document.querySelector('#tcHead .tcht'), strip = $('tceTyp');
  if (!c || !ht) { strip.hidden = true; return; }
  const typ = tceTypTx(c), o = c.kind !== 'g' ? tcOthers(c)[0] : null, tx = typ || (o ? tceLast(o.id) : '');
  let el = ht.querySelector('.tcest');
  if (tx) { if (!el) { el = document.createElement('small'); el.className = 'tcest'; ht.appendChild(el); } tceSet(el, tx); el.classList.toggle('on', !!typ || tx === 'online'); } else if (el) el.remove();
  ht.classList.toggle('tcehas', !!tx);
  const av = document.querySelector('#tcHead .tcav'); if (av) av.classList.toggle('tceon', !!o && tceOnline(o.id));
  // the line above the message box
  const box = $('tcMsgs'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 90, was = strip.hidden;
  if (typ) tceSet($('tceTypTx'), tceTypTx(c, true)); strip.hidden = !typ;
  if (was && typ && near) box.scrollTop = box.scrollHeight;
  const b = $('tcHeadBtns').querySelector('[data-ha="emute"]');
  if (b) { const t = tceMuted(c) ? 'Muted. Press to change.' : 'Mute this chat'; if (b.dataset.t !== t) { b.dataset.t = t; b.title = t; b.setAttribute('aria-label', t); } }
}
function tceMembers() { // group info: online / last seen under each name (the rows are in the order of c.members)
  const c = TC.chats[TC.open], box = $('tcIMem'); if (!c || c.kind !== 'g' || !$('tcInfoDlg').open) return;
  const ty = new Set(tceTypers(c).map(m => m.id));
  [...box.children].filter(r => r.classList.contains('tcp')).forEach((row, i) => { const m = c.members[i], b = row.querySelector('b'); if (!m || !b) return;
    const tx = m.id === TC.me ? '' : ty.has(m.id) ? 'typing…' : tceLast(m.id); let el = row.querySelector('.tcepr');
    if (tx) { if (!el) { const w = document.createElement('span'); w.className = 'tcepn'; b.replaceWith(w); el = document.createElement('small'); el.className = 'tcepr'; w.append(b, el); } tceSet(el, tx); el.classList.toggle('on', tx !== '' && !tx.startsWith('last')); }
    else if (el) el.remove(); });
}
function tceDecor() { if (!tcShown()) return; tceList(); tceHead(); tceMembers(); if (TCE.info && $('tceInfoDlg').open) tceInfoDraw(); }
{ const b0 = tcDrawList; tcDrawList = function () { b0(); tceList(); }; }
{ const b0 = tcDrawConv; tcDrawConv = function () { b0(); tceHead(); tceKick(); }; }
{ const b0 = tcDrawInfo; tcDrawInfo = function () { b0(); tceMembers(); }; }
// time passes: a typing note runs out, "online" turns into "last seen". F05-009: the 1-second timer runs only while the chat is on
// screen (tceKick, from tcDrawConv) and stops itself as soon as it is not; no timer runs on the other ERP screens
function tceTick() {
  if (!TC.on || !tcShown() || document.hidden) { clearInterval(TCE.tmr); TCE.tmr = 0; return; }
  TCE.n++;
  const now = Date.now(); let any = false, cut = false;
  for (const c in TCE.typ) { for (const u in TCE.typ[c]) { if (now - TCE.typ[c][u] >= TCE_TYP) { delete TCE.typ[c][u]; cut = true; } else any = true; } }
  if (cut || any || TCE.n % 15 === 0) tceDecor();
}
function tceKick() { if (!TCE.tmr) TCE.tmr = setInterval(tceTick, 1000); }
function tceExpiry() { // when the next timed mute ends, the badge counts that chat again
  clearTimeout(TCE.mt); const now = tceNow(), next = Math.min(...Object.values(TCE.mute).filter(u => u > now));
  if (isFinite(next)) TCE.mt = setTimeout(() => { tcBadge(); if (tcShown()) tcDraw(); tceExpiry(); }, Math.min(next - now + 500, 2147000000));
}

/* ----- what the server says ----- */
{ const b0 = TC_EV.chat; TC_EV.chat = (e, x) => {
    const id = e.chat.id, prev = TC.chats[id], pl = prev && prev.last ? prev.last.id : 0;
    TCE.pend = null; const r = b0(e, x);
    if (TCE.pend === id) (x.epend = x.epend || {})[id] = pl; TCE.pend = null; // a pop-up was held back because the chat is muted
    (x.echats = x.echats || []).push(id); // CT116: its mute state is put again by the 'emute' note of the same answer, and only by that (an answer without one changes nothing)
    const l = e.chat.last, t = TCE.typ[id]; if (l && t && l.id !== pl) delete t[l.u]; // their message is here: they are no longer typing it
    return r; }; }
{ const b0 = tcNotify; TCE.pop = b0; tcNotify = function (c) { if (tceMuted(c)) { TCE.pend = c.id; return; } return b0(c); }; }
TC_EV.emute = (e, x) => {
  for (const id of x.echats || []) { delete TCE.mute[id]; delete TCE.men[id]; delete TCE.menN[id]; }
  for (const id in e.m || {}) if (TC.chats[id]) TCE.mute[id] = e.m[id];
  for (const id in e.at || {}) TCE.men[id] = e.at[id];
  for (const id in e.n || {}) TCE.menN[id] = e.n[id];
  for (const id in x.epend || {}) if (TC.chats[id] && (TCE.men[id] || 0) > x.epend[id]) TCE.pop(TC.chats[id]); // muted, but a new message mentions me
  tceExpiry();
};
TC_EV.epres = e => {
  TCE.off = (+e.now || Date.now()) - Date.now();
  for (const id in e.on || {}) TCE.on[id] = Math.max(TCE.on[id] || 0, +e.on[id] || 0);
  const now = Date.now(), T = {};
  for (const [c, u, at] of e.typ || []) { const ch = TC.chats[c]; if (!ch || (ch.last && ch.last.u === u && ch.last.at >= at)) continue; (T[c] = T[c] || {})[u] = now; }
  TCE.typ = T; tceDecor(); return false;
};

/* ----- typing: tell the server while keys are pressed, every 4 s at most; say "stopped" when the message goes or the box is emptied ----- */
function tceStop() { const c = TCE.tChat; if (!c) return; const fresh = Date.now() - TCE.tSent < 7000; TCE.tChat = ''; TCE.tSent = 0; if (fresh && TC.on && TC.chats[c]) tcApi('etyping', { c, on: false }).catch(() => {}); }
$('tcIn').addEventListener('input', () => {
  const c = TC.open, now = Date.now(); if (!c || !TC.chats[c] || !TC.on) return;
  if (!$('tcIn').value.trim()) return tceStop();
  if (TCE.tChat === c && now - TCE.tSent < TCE_SEND) return;
  if (TCE.tChat && TCE.tChat !== c) tceStop();
  TCE.tChat = c; TCE.tSent = now; tcApi('etyping', { c }).catch(() => {});
});
{ const b0 = tcPush; tcPush = function (c, f) { if (TCE.tChat === c) tceStop(); return b0(c, f); }; }
{ const b0 = tcOpen; tcOpen = function (id) { if (TCE.tChat && TCE.tChat !== id) tceStop(); return b0(id); }; }
// the typing note ends when the page is left or hidden (peers would see 'typing' until the timeout)
addEventListener('pagehide', () => tceStop());
document.addEventListener('visibilitychange', () => { if (document.hidden) tceStop(); });

/* ----- message info ----- */
TC_ACT.push({ id: 'einfo', label: () => 'ⓘ Info', show: (c, m) => (m.u === TC.me || (admin && !!c.ann)) && !m.pend && !m.del, // CT80: an admin sees who has read any announcement
  run: (c, m) => { TCE.info = { c: c.id, m, at: {}, sig: null }; $('tceInfoErr').textContent = ''; tceInfoDraw(); $('tceInfoDlg').showModal(); } });
function tceInfoDraw() {
  const I = TCE.info, c = I && TC.chats[I.c]; if (!c) { if ($('tceInfoDlg').open) $('tceInfoDlg').close(); return; }
  const o = (I.m.u === TC.me ? tcOthers(c) : c.members.filter(x => x.id !== I.m.u)).filter(x => !x.off || x.seen >= I.m.id), // CT80: of another admin's announcement: everyone but its sender
    rd = o.filter(x => x.seen >= I.m.id), no = o.filter(x => !(x.seen >= I.m.id)), sig = rd.map(x => x.id).join('|');
  if (sig !== I.sig) { I.sig = sig; // someone new has read it (or the window has just opened): ask for the times
    tcApi('einfo/' + I.m.id).then(j => { if (TCE.info !== I) return; I.at = {}; (j.who || []).forEach(w => { if (w.at) I.at[w.id] = w.at; }); $('tceInfoErr').textContent = ''; tceInfoDraw(); },
      e => { if (TCE.info === I) $('tceInfoErr').textContent = e && e.code === 'unavailable' ? 'No connection: the times will show when it is back.' : failMsg(e); }); }
  $('tceInfoMsg').textContent = tcPrev(c, I.m);
  const at = `<span>Sent</span> ${tceWhen(I.m.at)}`; if ($('tceInfoAt').dataset.t !== at) { $('tceInfoAt').dataset.t = at; $('tceInfoAt').innerHTML = at; }
  const row = (x, r) => `<div class="tcp"><span class="tcav" style="--h:${tcHue(x.name)}" aria-hidden="true" data-noi18n>${esc(tcIni(x.name))}</span><b data-noi18n>${esc(x.name)}</b><small class="tcetm">${r}</small></div>`, g = c.kind === 'g';
  const h = (rd.length ? `<b class="tceh rd"><i class="tck rd" aria-hidden="true">✓✓</i> <span>${g ? 'Read by ' + rd.length : 'Read'}</span></b>` + rd.map(x => row(x, I.at[x.id] ? tceWhen(I.at[x.id]) : '')).join('') : '')
    + (no.length ? `<b class="tceh"><i class="tck" aria-hidden="true">✓</i> <span>${g ? 'Not read yet (' + no.length + ')' : 'Not read yet'}</span></b>` + no.map(x => row(x, '')).join('') : '')
    || '<p class="note">There is no one else in this chat.</p>';
  if (I.h !== h) { I.h = h; $('tceInfoList').innerHTML = h; }
}
$('tceInfoX').onclick = () => $('tceInfoDlg').close();
$('tceInfoDlg').addEventListener('close', () => { TCE.info = null; });

/* ----- mute ----- */
TC_HEAD.push({ id: 'emute', label: c => tceMuted(c) ? '🔕' : '🔔', show: () => true, run: c => {
  const u = TCE.mute[c.id], mu = tceMuted(c); TCE.mc = c.id; $('tceMuteErr').textContent = '';
  $('tceMuteNote').textContent = !mu ? 'A muted chat gives no pop-ups. Its unread count still shows in the chat list. A message that mentions you still notifies you and still counts on the Chat button.'
    : u === 0 ? 'This chat is muted until you turn it back on.' : 'This chat is muted until ' + fDT(u - TCE.off) + '.';
  $('tceMuteOff').hidden = !mu; $('tceMuteDlg').showModal(); } });
async function tceMuteSet(f) {
  const c = TCE.mc, er = $('tceMuteErr'); er.textContent = ''; if (!TC.chats[c] || TCE.busy) return; TCE.busy = true;
  try { const j = await tcApi('emute', { c, for: f }); if (j.until === -1) delete TCE.mute[c]; else TCE.mute[c] = j.until;
    $('tceMuteDlg').close(); tceExpiry(); tcBadge(); tcDraw(); toast(f === 'off' ? '🔔 Chat unmuted' : '🔕 Chat muted'); tcNow(); }
  catch (x) { er.textContent = failMsg(x); }
  TCE.busy = false;
}
$('tceMuteFor').onclick = e => { const b = e.target.closest('[data-ef]'); if (b) tceMuteSet(b.dataset.ef); };
$('tceMuteOff').onclick = () => tceMuteSet('off');
$('tceMuteX').onclick = () => $('tceMuteDlg').close();
