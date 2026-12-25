/* ---------- Team chat, part b: @mentions, reactions, forward, pinned messages ----------
   Loaded after chat.js and built on its plug-in places (TC_ACT, TC_EV, tcApi, tcPush …). Server side: the "chat b" block of the API file.
   - Mentions: type @ in the message box and choose a member (or @all in a group). The chosen people go to the server as user ids
     (meta.at / meta.all of the text message); the server checks that they are in the chat.
   - Reactions: a fixed set; tap a message to get the row of reactions, tap a reaction under a message to add or take off your own,
     tap its number to see who reacted.
   - Forward: copy a message to other chats of mine. TC_FWD[kind] = true says a kind can be forwarded (the server needs CHAT_FWD[kind] too).
   - Pinned messages: a bar above the messages; tap it to go to the message.
   What chat.js has no plug-in place for is done by wrapping its functions (tcMsgHtml, tcDrawList, tcDrawConv, tcLoad, tcPush):
   each wrapper calls the original and adds to its result, and leaves the result as it is when it does not find its place. */
const TC_FWD = { text: true };
{
  const B = { R: {}, st: {}, seq: 0, pins: {}, at: {}, pick: {}, pi: {}, top: {}, ap: null, fw: null, sigP: null };
  const EMO = ['👍', '✅', '❤️', '😂', '🙏', '❗'], EMO_NAME = { '👍': 'Thumbs up', '✅': 'Done', '❤️': 'Heart', '😂': 'Laugh', '🙏': 'Thanks', '❗': 'Important' };
  const PIN_MAX = 5, AT_MAX = 20, FWD_MAX = 5, RX_SPAN = 400;
  const metaOf = m => m && m.meta && typeof m.meta === 'object' && !Array.isArray(m.meta) ? m.meta : null;
  const isText = m => !m.kind || m.kind === 'text';
  const canPin = c => c.kind !== 'g' || admin || (c.by === TC.me && !c.ann); // CT105: in an announcement chat only an admin pins
  const AT_END = '(?![\\p{L}\\p{M}\\p{N}_])'; // CT87: a mention ends where the word ends, in Hindi and Gujarati too (the same rule as the server)
  const pinsOf = c => B.pins[c.id] || [];
  const atMe = m => { const x = metaOf(m); return !!x && m.u !== TC.me && isText(m) && (x.all === 1 || (Array.isArray(x.at) && x.at.includes(TC.me))); };
  const reEsc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const dlg = (id, html) => { const d = document.createElement('dialog'); d.id = id; d.className = 'sm'; d.innerHTML = `<div class="dlg">${html}</div>`; document.body.appendChild(d); d.addEventListener('click', e => { if (e.target === d) d.close(); }); return d; };

  /* ----- what the server tells ----- */
  const setRx = (id, list) => { if (list && list.length) B.R[id] = list; else delete B.R[id]; B.st[id] = ++B.seq; };
  const chat0 = TC_EV.chat;
  TC_EV.chat = (e, x) => { const id = e.chat && e.chat.id; if (id) { B.pins[id] = []; B.at[id] = 0; // a 'bx' event follows when the chat has pins or mentions
    const S = TC.M[id]; if (S && id !== x.c) S.bold = true; } // this answer has no reactions of the chat: they are asked for when it is shown
    return chat0(e, x); };
  TC_EV.bx = e => { B.pins[e.c] = Array.isArray(e.pins) ? e.pins : []; B.at[e.c] = e.at || 0; };
  TC_EV.brx = e => { for (const id in e.r || {}) setRx(+id, e.r[id]); };
  // The reactions of the loaded messages (all of them, or only the older page that was just added).
  async function rxLoad(c, older) {
    const S = TC.M[c]; if (!S || !S.loaded) return;
    if (S.bbusy) { S.bagain = true; return; }
    const ids = S.list.filter(m => !m.pend).map(m => m.id); if (!ids.length) { S.bold = false; return; }
    let lo = ids.length > RX_SPAN ? ids[ids.length - RX_SPAN] : ids[0], hi = ids[ids.length - 1];
    if (older && S.blo && !S.bold) { if (ids[0] >= S.blo) return; hi = S.blo - 1; lo = ids[0]; }
    S.bbusy = true; S.bold = false; const seq = B.seq;
    try {
      const j = await tcApi('rx?c=' + encodeURIComponent(c) + '&from=' + lo + '&to=' + hi);
      for (const id of ids) if (id >= lo && id <= hi && !(B.st[id] > seq)) { const r = j.r && j.r[id]; if (r && r.length) B.R[id] = r; else delete B.R[id]; }
      S.blo = Math.min(S.blo || lo, lo);
    } catch (e) { S.bfail = Date.now(); S.bold = true; }
    S.bbusy = false;
    if (S.bagain) { S.bagain = false; return rxLoad(c); }
    if (TC.M[c] === S && TC.open === c && tcShown()) tcDraw();
  }
  const load0 = tcLoad;
  tcLoad = async function (c, older) { await load0(c, older); rxLoad(c, older); };

  /* ----- a message: mention colours, "Forwarded", "Pinned", reactions ----- */
  // The text with the mentioned names marked. Everything is escaped the same way as tcText does it; links stay links.
  function atHtml(c, m) {
    const x = metaOf(m), names = (Array.isArray(x.at) ? x.at : []).map(id => ((c.all || c.members || []).find(p => p.id === id) || {}).name).filter(Boolean).map(String);
    if (m.u !== TC.me && Array.isArray(x.at) && x.at.includes(TC.me)) { const me = (c.all || c.members || []).find(p => p.id === TC.me); if (me && me.name) names.push(String(me.name)); }
    const alts = [...new Set(names)].sort((a, b) => b.length - a.length).map(reEsc); if (x.all === 1) alts.push('all');
    if (!alts.length) return tcText(m.t);
    const re = new RegExp('(@(?:' + alts.join('|') + '))' + AT_END, 'giu'); // CT87
    return String(m.t || '').split(/(https?:\/\/[^\s<>"']+)/g).map((p, i) => i % 2 ? tcText(p) : p.split(re).map((s, k, a) => k % 2 && (k === 1 && a[0] === '' || /[\s(]$/.test(a[k - 1])) ? `<span class="tcbat">${esc(s)}</span>` : esc(s)).join('')).join('');
  }
  const msg0 = tcMsgHtml;
  tcMsgHtml = function (c, m, showWho, by) {
    let h = msg0(c, m, showWho, by);
    if (m.del || typeof h !== 'string') return h;
    const x = metaOf(m), cls = [], put = (at, s) => { if (at >= 0 && s) h = h.slice(0, at) + s + h.slice(at); };
    if (x && isText(m) && m.t && (x.at || x.all)) { const a = `<div class="tctx" data-noi18n>${tcText(m.t)}</div>`, i = h.indexOf(a); if (i >= 0) h = h.slice(0, i) + `<div class="tctx" data-noi18n>${atHtml(c, m)}</div>` + h.slice(i + a.length); }
    if (atMe(m)) cls.push('tcbme');
    if (B.flash === m.id) cls.push('flash');
    const pinned = !m.pend && pinsOf(c).some(p => p.id === m.id);
    const top = (x && x.fwd ? '<small class="tcbtag">↪ Forwarded</small>' : '') + (pinned ? '<small class="tcbtag">📌 Pinned</small>' : '');
    if (top) { let i = h.indexOf('<div class="tcbb">'); if (i >= 0) { i += 18; if (h.startsWith('<b class="tcwho"', i)) { const e = h.indexOf('</b>', i); i = e >= 0 ? e + 4 : i; } put(i, top); } }
    const R = !m.pend && B.R[m.id];
    if (R && R.length) {
      const chips = EMO.map(e => { const who = R.filter(r => r[0] === e).map(r => r[1]); if (!who.length) return ''; const mine = who.includes(TC.me);
        return `<span class="tcbr${mine ? ' on' : ''}"><button type="button" data-bre="${esc(e)}" aria-pressed="${mine}" aria-label="${esc(EMO_NAME[e])}" title="${esc(EMO_NAME[e])}">${e}</button><button type="button" data-brw="${esc(e)}" aria-label="Who reacted" title="Who reacted">${who.length}</button></span>`; }).join('');
      if (chips) put(h.lastIndexOf('<small class="tct">'), `<div class="tcbrs">${chips}</div>`);
    }
    if (TC.sel === m.id && !m.pend) { const mine = new Set((R || []).filter(r => r[1] === TC.me).map(r => r[0]));
      put(h.lastIndexOf('<div class="tca">'), `<div class="tcbbar" role="group" aria-label="React">${EMO.map(e => `<button type="button" data-bre="${esc(e)}" class="${mine.has(e) ? 'on' : ''}" aria-pressed="${mine.has(e)}" aria-label="${esc(EMO_NAME[e])}" title="${esc(EMO_NAME[e])}">${e}</button>`).join('')}</div>`); }
    if (cls.length && h.startsWith('<div class="tcb ')) h = '<div class="tcb ' + cls.join(' ') + ' ' + h.slice(16);
    return h;
  };
  // Toggles of one message run one after the other: each starts from the state the one before it left.
  function react(c, m, e) { if (!EMO.includes(e)) return; B.rq = B.rq || {}; const job = (B.rq[m.id] || Promise.resolve()).then(() => reactNow(c, m, e)); B.rq[m.id] = job.catch(() => {}); return job; }
  async function reactNow(c, m, e) {
    const old = (B.R[m.id] || []).slice(), i = old.findIndex(r => r[0] === e && r[1] === TC.me), now = old.slice();
    if (i >= 0) now.splice(i, 1); else now.push([e, TC.me]);
    setRx(m.id, now); TC.sel = 0; tcDraw();
    try { const j = await tcApi('react', { id: m.id, e }); setRx(m.id, j.r || []); }
    catch (x) { const cur = (B.R[m.id] || []).filter(r => !(r[0] === e && r[1] === TC.me)); setRx(m.id, i >= 0 ? cur.concat([[e, TC.me]]) : cur); toast(failMsg(x)); } // only my own toggle is undone; the others' reactions stay
    tcDraw();
  }
  const whoDlg = dlg('tcbWhoDlg', '<h2>Reactions</h2><div class="tcpl" id="tcbWhoList"></div><div class="foot"><button type="button" id="tcbWhoX">Close</button></div>');
  $('tcbWhoX').onclick = () => whoDlg.close();
  function who(c, m, first) {
    const R = B.R[m.id] || [], order = [first, ...EMO.filter(e => e !== first)];
    $('tcbWhoList').innerHTML = order.map(e => R.filter(r => r[0] === e).map(r => { const n = r[1] === TC.me ? 'You' : tcWho(c, r[1]);
      return `<div class="tcp"><span class="tcbwe" aria-hidden="true">${esc(e)}</span><span class="tcav" style="--h:${tcHue(n)}" aria-hidden="true" data-noi18n>${esc(tcIni(n))}</span><b${r[1] === TC.me ? '' : ' data-noi18n'}>${esc(n)}</b></div>`; }).join('')).join('') || '<p class="note">No reactions.</p>';
    whoDlg.showModal();
  }
  // Taps on a reaction are handled here, before chat.js sees them (it would select the message).
  $('tcMsgs').addEventListener('click', e => {
    const t = e.target, re = t.closest('[data-bre]'), rw = t.closest('[data-brw]'); if (!re && !rw) return;
    e.stopPropagation();
    const row = t.closest('[data-m]'), c = TC.chats[TC.open], S = c && TC.M[c.id], m = row && S && S.list.find(x => String(x.id) === row.dataset.m);
    if (!m || m.pend || m.del) return;
    if (rw) who(c, m, rw.dataset.brw); else react(c, m, re.dataset.bre);
  }, true);

  /* a draft's @ picks: forgotten when the chat changes, and dropped when the @name is typed away */
  { const o0 = tcOpen; tcOpen = function (id) { const prev = TC.open; if (prev && prev !== id && B.pick) delete B.pick[prev]; return o0(id); }; }
  $('tcIn').addEventListener('input', () => { const c = TC.chats[TC.open], P = c && B.pick[c.id]; if (!P) return; const v = $('tcIn').value.toLowerCase(); for (const [k, n] of [...P]) if (!v.includes('@' + String(n).toLowerCase())) P.delete(k); });

  /* ----- going to a message that may not be loaded yet ----- */
  async function jump(c, id) {
    const S = TC.M[c.id]; if (!S || !S.loaded) return false;
    const has = () => S.list.some(m => m.id === id), old = () => { const f = S.list.find(m => !m.pend); return !f || f.id > id; };
    let n = 0, told = false;
    while (!has() && S.more && old() && n < 50) {
      if (!told) { told = true; toast('Looking for the message…'); }
      if (S.busy) await new Promise(r => setTimeout(r, 120)); else { n++; const before = S.list.length; await load0(c.id, true); if (S.list.length === before && !has()) break; } // no progress (an error, or nothing more): stop
      if (TC.open !== c.id || TC.M[c.id] !== S || !tcShown()) return false;
    }
    if (n) rxLoad(c.id, true);
    tcDraw();
    const el = [...$('tcMsgs').querySelectorAll('[data-m]')].find(x => x.dataset.m === String(id));
    if (!el) { toast(has() ? 'That message cannot be shown.' : S.more && old() ? 'That message is too far back to show here.' : 'That message is no longer in this chat.'); return false; }
    el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); B.flash = id; // kept in the drawing too: the messages may be drawn again while it shows
    clearTimeout(B.flashT); B.flashT = setTimeout(() => { B.flash = 0; if (tcShown()) tcDraw(); }, 1600); return true;
  }

  /* ----- pinned messages ----- */
  const pinBar = document.createElement('div'); pinBar.className = 'tcbpin'; pinBar.id = 'tcbPin'; pinBar.hidden = true;
  $('tcV').querySelector('.tcmw').before(pinBar);
  const pinDlg = dlg('tcbPinDlg', '<h2>Pinned messages</h2><p class="note" id="tcbPinNote"></p><div class="tcpl" id="tcbPinList"></div><div class="foot"><button type="button" id="tcbPinX">Close</button></div>');
  $('tcbPinX').onclick = () => pinDlg.close();
  const pinLine = (c, p) => `<b data-noi18n>${esc(tcWho(c, p.u))}</b><small data-noi18n>${esc(tcPrev(c, { ...p, del: 0 }) || 'Message')}</small>`;
  function drawPins() {
    const c = TC.chats[TC.open], P = c ? pinsOf(c) : [];
    if (!P.length) { if (!pinBar.hidden) { pinBar.hidden = true; pinBar.innerHTML = ''; B.sigP = null; } if (pinDlg.open) pinDlg.close(); return; }
    const i = B.pi[c.id] = Math.min(B.pi[c.id] || 0, P.length - 1), p = P[i];
    const h = `<button type="button" class="tcbpg" id="tcbPinGo" title="Go to the pinned message"><span class="tcbpi" aria-hidden="true">📌</span><span class="tcbpt"><span class="tcbph"><span>Pinned message</span>${P.length > 1 ? `<i>${i + 1}/${P.length}</i>` : ''}</span><span class="tcbpl">${pinLine(c, p)}</span></span></button><button type="button" class="ib" id="tcbPinAll" aria-label="Pinned messages">List</button>`;
    if (B.sigP !== h) { B.sigP = h; pinBar.innerHTML = h; } pinBar.hidden = false;
    if (pinDlg.open) drawPinDlg();
  }
  function drawPinDlg() {
    const c = TC.chats[TC.open]; if (!c) return; const P = pinsOf(c), can = canPin(c);
    $('tcbPinNote').textContent = c.kind === 'g' && !can ? 'Only the group admin or an app admin in the group can pin and unpin.' : 'A chat can have 5 pinned messages at most.';
    $('tcbPinList').innerHTML = P.map(p => `<div class="tcp tcbprow"><button type="button" class="tcbpgo" data-pg="${esc(p.id)}" title="Go to the pinned message">${pinLine(c, p)}</button>${can ? `<button type="button" class="xs tcdanger" data-pu="${esc(p.id)}">Unpin</button>` : ''}</div>`).join('');
  }
  async function setPin(c, id, on, m) {
    if (on && pinsOf(c).length >= PIN_MAX) return toast('A chat can have 5 pinned messages at most. Unpin one first.');
    try { await tcApi('pin', { id, on });
      B.pins[c.id] = on ? [{ id, u: m.u, kind: m.kind || 'text', t: String(m.t || '').slice(0, 140), img: m.img ? 1 : 0, by: TC.me, at: Date.now() }, ...pinsOf(c).filter(p => p.id !== id)] : pinsOf(c).filter(p => p.id !== id);
      if (on) B.pi[c.id] = 0; toast(on ? 'Message pinned' : 'Message unpinned'); tcDraw(); tcNow(); }
    catch (x) { toast(failMsg(x)); tcNow(); }
  }
  pinBar.addEventListener('click', e => {
    const c = TC.chats[TC.open]; if (!c) return; const P = pinsOf(c); if (!P.length) return;
    if (e.target.closest('#tcbPinAll')) { drawPinDlg(); return pinDlg.showModal(); }
    if (e.target.closest('#tcbPinGo')) { const i = Math.min(B.pi[c.id] || 0, P.length - 1), p = P[i]; B.pi[c.id] = (i + 1) % P.length; jump(c, p.id).then(() => drawPins()); }
  });
  $('tcbPinList').addEventListener('click', async e => {
    const c = TC.chats[TC.open]; if (!c) return; const g = e.target.closest('[data-pg]'), u = e.target.closest('[data-pu]');
    if (g) { pinDlg.close(); return jump(c, +g.dataset.pg); }
    if (u && !u.disabled) { u.disabled = true; await setPin(c, +u.dataset.pu, false); }
  });
  TC_ACT.push({ id: 'bpin', label: (c, m) => pinsOf(c).some(p => p.id === m.id) ? 'Unpin' : '📌 Pin', show: (c, m) => !m.pend && !m.del && canPin(c), run: (c, m) => setPin(c, m.id, !pinsOf(c).some(p => p.id === m.id), m) });

  /* ----- forward ----- */
  const fwDlg = dlg('tcbFwDlg', '<h2>Forward message</h2><div class="tcbfwp" id="tcbFwPrev" data-noi18n></div><input type="search" id="tcbFwQ" placeholder="Search chats" aria-label="Search chats" autocomplete="off"><div class="tcpl" id="tcbFwList"></div><p class="err" id="tcbFwErr"></p><div class="foot"><button type="button" id="tcbFwX">Cancel</button><button type="button" class="b-ind" id="tcbFwGo">Forward</button></div>');
  function drawFw() {
    const F = B.fw; if (!F) return; const q = F.q.trim().toLowerCase();
    const list = Object.values(TC.chats).filter(c => (!q || tcTitle(c).toLowerCase().includes(q)) && !(typeof tcdRO === 'function' && tcdRO(c))).sort(  // CT86: an announcement chat I can only read is not a place to forward to
(a, b) => ((b.last && b.last.at) || 0) - ((a.last && a.last.at) || 0) || cmp(tcTitle(a), tcTitle(b)));
    $('tcbFwList').innerHTML = list.map(c => `<label class="tcp"><input type="checkbox" data-fk="${esc(c.id)}"${F.pick.has(c.id) ? ' checked' : ''}>${tcAv(c)}<b data-noi18n>${esc(tcTitle(c))}</b></label>`).join('') || '<p class="note">No chat with this name.</p>';
    $('tcbFwGo').disabled = !F.pick.size || F.busy;
  }
  TC_ACT.push({ id: 'bfwd', label: () => '↪ Forward', show: (c, m) => !m.pend && !m.del && TC_FWD[m.kind || 'text'] === true, run: (c, m) => {
    B.fw = { id: m.id, q: '', pick: new Set(), busy: false, cid: uid('f') }; $('tcbFwQ').value = ''; $('tcbFwErr').textContent = '';
    $('tcbFwPrev').textContent = tcPrev(c, m) || 'Message'; drawFw(); fwDlg.showModal(); } });
  $('tcbFwX').onclick = () => fwDlg.close();
  $('tcbFwQ').oninput = () => { if (B.fw) { B.fw.q = $('tcbFwQ').value; drawFw(); } };
  $('tcbFwList').addEventListener('change', e => { const k = e.target.dataset && e.target.dataset.fk, F = B.fw; if (!k || !F) return; $('tcbFwErr').textContent = '';
    if (e.target.checked && F.pick.size >= FWD_MAX) { e.target.checked = false; $('tcbFwErr').textContent = 'Choose 5 chats at most.'; return; }
    if (F.failed) { F.cid = uid('f'); F.failed = false; } /* a changed choice after a failed try is a new forward */ e.target.checked ? F.pick.add(k) : F.pick.delete(k); $('tcbFwGo').disabled = !F.pick.size || F.busy; });
  $('tcbFwGo').onclick = async () => {
    const F = B.fw; if (!F || !F.pick.size || F.busy) return; F.busy = true; $('tcbFwGo').disabled = true; $('tcbFwErr').textContent = '';
    try { await tcApi('fwd', { id: F.id, to: [...F.pick], cid: F.cid }); fwDlg.close(); B.fw = null; toast('Forwarded'); if (F.pick.has(TC.open)) TC.jump = true; tcNow(); }
    catch (x) { F.busy = false; F.failed = true; $('tcbFwErr').textContent = x && x.code === 'unavailable' ? 'No connection. Try again when it is back.' : failMsg(x); drawFw(); if (x && x.code === 'not_found') tcNow(); }
  };

  /* ----- mentions: the list that opens on @ in the message box ----- */
  const atBox = document.createElement('div'); atBox.className = 'tcbatp'; atBox.id = 'tcbAt'; atBox.hidden = true; atBox.setAttribute('role', 'listbox'); atBox.setAttribute('aria-label', 'Mention someone');
  $('tcForm').before(atBox);
  function atTok() {
    const t = $('tcIn'); if (t.selectionStart !== t.selectionEnd) return null;
    const pre = t.value.slice(0, t.selectionStart), m = pre.match(/(^|[\s(])@([^@\n]{0,30})$/); if (!m) return null;
    return { q: m[2].toLowerCase(), start: pre.length - m[2].length - 1, end: pre.length };
  }
  const atClose = () => { if (B.ap) { B.ap = null; atBox.hidden = true; atBox.innerHTML = ''; } };
  function atDraw() {
    const c = TC.chats[TC.open], k = c && document.activeElement === $('tcIn') ? atTok() : null; if (!k) return atClose();
    const list = tcOthers(c).filter(p => !p.off && (() => { const n = String(p.name).toLowerCase(); return n.startsWith(k.q) || n.split(/\s+/).some(w => w.startsWith(k.q)); })()).sort((a, b) => cmp(a.name, b.name)).slice(0, 40).map(p => ({ id: p.id, name: String(p.name) }));
    if (c.kind === 'g' && 'all'.startsWith(k.q)) list.unshift({ id: '*', name: 'all' });
    if (!list.length) return atClose();
    const was = B.ap && B.ap.c === c.id ? B.ap.list[B.ap.i] : null, i = Math.max(0, was ? list.findIndex(o => o.id === was.id) : 0);
    B.ap = { c: c.id, k, list, i };
    atBox.innerHTML = list.map((o, n) => `<button type="button" class="tcp${n === i ? ' on' : ''}" role="option" aria-selected="${n === i}" data-at="${n}">${o.id === '*' ? '<span class="tcav g" aria-hidden="true">👥</span><b data-noi18n>@all</b><small>Everyone in this group</small>' : `<span class="tcav" style="--h:${tcHue(o.name)}" aria-hidden="true" data-noi18n>${esc(tcIni(o.name))}</span><b data-noi18n>${esc(o.name)}</b>`}</button>`).join('');
    atBox.hidden = false; const on = atBox.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function atPick(n) {
    const A = B.ap, o = A && A.list[n], t = $('tcIn'), k = atTok(); if (!o || !k) return atClose();
    t.setRangeText('@' + o.name + ' ', k.start, k.end, 'end');
    if (o.id !== '*') (B.pick[A.c] = B.pick[A.c] || new Map()).set(o.id, o.name);
    atClose(); t.focus(); t.dispatchEvent(new Event('input', { bubbles: true }));
  }
  ['input', 'click', 'keyup', 'focus'].forEach(ev => $('tcIn').addEventListener(ev, e => { if (ev === 'keyup' && ['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key)) return; atDraw(); }));
  $('tcIn').addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== $('tcIn')) atClose(); }, 200));
  $('tcIn').addEventListener('keydown', e => { // before chat.js: Enter chooses from the list and does not send
    const A = B.ap; if (!A || e.isComposing) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { stop(); A.i = (A.i + (e.key === 'ArrowDown' ? 1 : A.list.length - 1)) % A.list.length; atBox.querySelectorAll('.tcp').forEach((b, n) => { b.classList.toggle('on', n === A.i); b.setAttribute('aria-selected', n === A.i); if (n === A.i) b.scrollIntoView({ block: 'nearest' }); }); }
    else if (e.key === 'Enter' || e.key === 'Tab') { stop(); atPick(A.i); }
    else if (e.key === 'Escape') { stop(); atClose(); }
  }, true);
  atBox.addEventListener('pointerdown', e => e.preventDefault()); // the message box keeps the cursor (and the phone its keyboard)
  atBox.addEventListener('mousedown', e => e.preventDefault());
  atBox.addEventListener('click', e => { const b = e.target.closest('[data-at]'); if (b) atPick(+b.dataset.at); });
  // The mentions of a text about to be sent: the people chosen from the list whose @name is still in the text (or a member's full name typed
  // after @ when only one member has that name), and @all in a group.
  function atOf(c, text) {
    const others = tcOthers(c), at = new Set(), P = B.pick[c.id], N = new Map(), low = s => String(s || '').trim().toLowerCase();
    // names to look for, each with the people it stands for: those chosen from the list, and a member's full name when only one member has it
    if (P) for (const [id, name] of P) if (others.some(p => p.id === id)) { const n = low(name); if (n) N.set(n, [...(N.get(n) || []), id]); }
    for (const p of others) { const n = low(p.name); if (n.length > 0 && !N.has(n) && others.filter(o => low(o.name) === n).length === 1) N.set(n, [p.id]); }
    // the longest name first, and what it matched is taken out of the text: "@Bala Demo" is not also a mention of the member called "Bala"
    let rest = text.toLowerCase();
    if (rest.includes('@')) for (const n of [...N.keys()].sort((a, b) => b.length - a.length)) { const re = new RegExp('(^|[\\s(])@' + reEsc(n) + AT_END, 'gu'); if (!re.test(rest)) continue; re.lastIndex = 0;
      N.get(n).forEach(id => at.add(id)); rest = rest.replace(re, (m, p) => p + ' '.repeat(m.length - p.length)); }
    const all = c.kind === 'g' && new RegExp('(^|[\\s(])@all' + AT_END, 'iu').test(text), ids = [...at].slice(0, AT_MAX);
    return ids.length || all ? { ...(ids.length ? { at: ids } : {}), ...(all ? { all: 1 } : {}) } : null;
  }
  const push0 = tcPush;
  tcPush = function (cid0, f) {
    const c = TC.chats[cid0];
    if (c && f && (!f.kind || f.kind === 'text')) { if (f.meta == null && f.text) { const meta = atOf(c, String(f.text)); if (meta) f = { ...f, meta }; } delete B.pick[c.id]; atClose(); }
    return push0(cid0, f);
  };

  /* ----- the list of chats: a mark on a chat where an unread message mentions me ----- */
  const list0 = tcDrawList;
  tcDrawList = function () {
    list0();
    $('tcList').querySelectorAll('.tcli[data-c]').forEach(b => { const c = TC.chats[b.dataset.c], want = !!c && c.unread > 0 && B.at[c.id] > 0, has = b.querySelector('.tcbm');
      if (want && !has) { const r = b.querySelector('.tclr'), n = r && r.querySelector('.tcn'); if (r) { const i = document.createElement('i'); i.className = 'tcbm'; i.textContent = '@'; i.title = 'You were mentioned'; i.setAttribute('aria-label', 'You were mentioned'); const w = document.createElement('span'); w.className = 'tcbmw'; r.insertBefore(w, n || null); w.appendChild(i); if (n) w.appendChild(n); } }
      else if (!want && has) { const w = has.parentNode, n = w.querySelector('.tcn'); if (n) w.parentNode.insertBefore(n, w); w.remove(); } });
  };
  /* ----- the open chat: the pinned bar; reactions that may be out of date; no "new messages" button for a reaction ----- */
  const conv0 = tcDrawConv;
  tcDrawConv = function () {
    const c = TC.chats[TC.open], S = c && TC.M[c.id], downWas = $('tcDown').hidden, top = S && S.loaded ? (S.list[S.list.length - 1] || {}).id || 0 : 0;
    const box = $('tcMsgs'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 90, barWas = pinBar.hidden;
    conv0(); drawPins();
    if (barWas !== pinBar.hidden && near) box.scrollTop = box.scrollHeight; // the bar took room from the messages: the newest stays in view
    if (!c) return atClose();
    if (B.ap && B.ap.c !== c.id) atClose();
    if (downWas && !$('tcDown').hidden && B.top[c.id] === top) $('tcDown').hidden = true; // the page grew, but not by a new message
    B.top[c.id] = top;
    if (S && S.loaded && S.bold && !S.bbusy && !(S.bfail > Date.now() - 15000)) rxLoad(c.id);
  };
}
