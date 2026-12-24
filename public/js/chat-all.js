/* ---------- Team chat: the parts together (loaded last, after chat.js and chat-a … chat-e) ----------
   What no single part can do alone:
   - On a narrow screen (phone, small tablet) the message box keeps one "+" button; photo, file, voice note, task / poll and link open from it
     as a small menu with names. On a wide screen the buttons stay in a row as before.
   - On a narrow screen the row under a tapped message shows the two most used actions and "⋯ More"; More opens the rest.
   - The chat list's second row holds "Tasks" and "Search in messages" side by side.
   - Forwarding: files, voice notes and links can be forwarded (server: CHAT_FWD in the "chat all" block); a chat I can only read
     (announcements) is not offered as a place to forward to, and "Make a task" is not offered in it. */
{
  const X = { all: 0 };
  const narrow = () => matchMedia('(max-width:1000px)').matches;
  const ro = c => typeof tcdRO === 'function' && tcdRO(c);

  /* ----- forwarding of the other parts' kinds; nothing is offered where the server would refuse ----- */
  Object.assign(TC_FWD, { file: true, voice: true, dlink: true });
  { const f = TC_ACT.find(a => a.id === 'bfwd'); if (f) { const s0 = f.show; f.show = (c, m) => s0(c, m) && (m.kind !== 'dlink' || (typeof tcdCanLink === 'function' && tcdCanLink())); }
    const t = TC_ACT.find(a => a.id === 'cmk'); if (t) { const s0 = t.show; t.show = (c, m) => s0(c, m) && !ro(c); }
    const list = $('tcbFwList'); // the list of chats to forward to is drawn by chat-b.js: chats I can only read are taken out of it
    if (list) new MutationObserver(() => list.querySelectorAll('[data-fk]').forEach(i => { if (ro(TC.chats[i.dataset.fk])) i.closest('.tcp').remove(); })).observe(list, { childList: true }); }

  /* ----- the chat list: Tasks beside "Search in messages" ----- */
  { const row = document.querySelector('#tc .tcdsr'), t = $('tccTasks'); if (row && t) row.prepend(t); }

  /* ----- the message box: one "+" on a narrow screen ----- */
  const form = $('tcForm'), plus = document.createElement('button'), menu = document.createElement('div');
  plus.type = 'button'; plus.className = 'tcatt tcxplus'; plus.id = 'tcxPlus'; plus.textContent = '＋'; plus.title = 'Attach'; plus.setAttribute('aria-label', 'Attach'); plus.setAttribute('aria-haspopup', 'true'); plus.setAttribute('aria-expanded', 'false');
  menu.className = 'tcxmenu'; menu.id = 'tcxMenu'; menu.setAttribute('role', 'group'); menu.setAttribute('aria-label', 'Attach');
  { const photo = $('tcFile').closest('label'), btns = $('tcBtns'); form.prepend(plus, menu); menu.append(photo, btns); }
  const shut = () => { if (form.classList.contains('tcxopen')) { form.classList.remove('tcxopen'); plus.setAttribute('aria-expanded', 'false'); } };
  plus.onclick = () => { const on = !form.classList.contains('tcxopen'); form.classList.toggle('tcxopen', on); plus.setAttribute('aria-expanded', String(on)); };
  menu.addEventListener('click', () => setTimeout(shut, 0)); // after the button did its work (the photo button opens the file window by itself)
  document.addEventListener('click', e => { if (!e.target.closest('#tcxMenu,#tcxPlus')) shut(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && form.classList.contains('tcxopen')) { shut(); plus.focus(); } });
  $('tcIn').addEventListener('focus', shut);

  /* ----- the row under a tapped message: two actions and "More" on a narrow screen ----- */
  const KEEP = ['reply', 'x:bfwd', 'x:cted', 'x:cpx', 'copy', 'x:einfo', 'del'];
  function fold() {
    if (X.all && X.all !== TC.sel) X.all = 0;
    const row = $('tcMsgs').querySelector('.tcb.sel .tca'); if (!row) return;
    if (X.all === TC.sel) return; // opened with More: all of them, and no More button
    if (!row.querySelector('.tcxmore')) {
      const bs = [...row.querySelectorAll('button[data-ma]')]; if (bs.length <= 3) return;
      const keep = new Set(KEEP.filter(k => bs.some(b => b.dataset.ma === k)).slice(0, 2));
      bs.forEach(b => { if (!keep.has(b.dataset.ma)) b.classList.add('tcxhide'); });
      row.insertAdjacentHTML('beforeend', '<button type="button" class="tcxmore" data-xmore aria-expanded="false">⋯ More</button>');
    }
  }
  $('tcMsgs').addEventListener('click', e => { // before chat.js: a tap on More must not close the row
    const b = e.target.closest('[data-xmore]'); if (!b) return; e.stopPropagation();
    X.all = TC.sel; const row = b.closest('.tca'), hid = [...row.querySelectorAll('.tcxhide')]; b.remove(); hid.forEach(h => h.classList.remove('tcxhide')); if (hid[0]) hid[0].focus({ preventScroll: true });
    row.closest('.tcb').scrollIntoView({ block: 'nearest' });
  }, true);
  { const d0 = tcDrawConv; tcDrawConv = function () { d0(); fold(); if (!TC.chats[TC.open] || ro(TC.chats[TC.open])) shut(); }; }
  addEventListener('resize', () => { if (!narrow()) shut(); });
}
