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

  /* ----- the message box on a narrow screen, like a phone messenger: one round box holding "+", the text and a camera button;
     beside it one round button: the microphone while the box is empty, Send as soon as there is text or a photo.
     On a wide screen the microphone sits beside Send and the buttons stay in a row. ----- */
  { const pill = document.createElement('div'), cam = document.createElement('button'), inp = $('tcIn'), v = TC_BTN.find(a => a.id === 'avoice');
    pill.className = 'tcxpill'; inp.before(pill); pill.append(plus, inp, cam);
    cam.type = 'button'; cam.className = 'tcatt tcxcam'; cam.id = 'tcxCam'; cam.textContent = '📷'; cam.title = 'Add photo'; cam.setAttribute('aria-label', 'Add photo');
    cam.onclick = () => { shut(); $('tcFile').click(); }; // the phone itself asks: take a photo or pick one from the gallery
    let can = false;
    if (v) { const show = v.show, mic = document.createElement('button'); v.show = () => false; can = !!show();
      mic.type = 'button'; mic.className = 'tcatt tcxmic'; mic.id = 'tcxMic'; mic.textContent = '🎤'; mic.title = 'Record a voice note'; mic.setAttribute('aria-label', 'Record a voice note');
      mic.hidden = !can; $('tcSend').before(mic);
      mic.onclick = () => { const c = TC.chats[TC.open]; shut(); if (c) v.run(c); }; }
    form.classList.toggle('tcxnomic', !can);
    const upd = () => form.classList.toggle('tcxtyped', !!(inp.value.trim() || TC.ph));
    inp.addEventListener('input', upd);
    { const g0 = tcGrow; tcGrow = function () { g0.apply(this, arguments); upd(); }; }
    X.upd = upd; upd(); }

  /* ----- the row under a tapped message: two actions and "More" on a narrow screen ----- */
  const KEEP = ['reply', 'x:bfwd', 'x:cted', 'x:cpx', 'copy', 'x:einfo', 'del'];
  function fold() {
    $('tcMsgs').classList.toggle('tcxsel', !!TC.sel && narrow()); // narrow: the actions are a menu list under the message, the other messages fade
    { const r = TC.sel && narrow() && $('tcMsgs').querySelector('.tcb.sel .tca'); if (r && X.seen !== TC.sel) { X.seen = TC.sel; r.scrollIntoView({ block: 'nearest' }); r.closest('.tcb').scrollIntoView({ block: 'nearest' }); } if (!TC.sel) X.seen = 0; }
    return; // (the two-buttons-and-More row is no longer used)
    if (X.all && X.all !== TC.sel) X.all = 0;
    const row = $('tcMsgs').querySelector('.tcb.sel .tca'); if (!row) return;
    if (X.all === TC.sel) return; // opened with More: all of them, and no More button
    if (!row.querySelector('.tcxmore')) {
      const bs = [...row.querySelectorAll('button[data-ma]')]; if (bs.length <= 3 || bs.every(b => b.dataset.ma === 'del' || KEEP.indexOf(b.dataset.ma) > -1 && KEEP.indexOf(b.dataset.ma) < 2) ) return;
      const keep = new Set(KEEP.filter(k => bs.some(b => b.dataset.ma === k)).slice(0, 2)); keep.add('del'); // Delete (my own message) is always in sight
      bs.forEach(b => { if (!keep.has(b.dataset.ma)) b.classList.add('tcxhide'); });
      row.insertAdjacentHTML('beforeend', '<button type="button" class="tcxmore" data-xmore aria-expanded="false">⋯ More</button>');
    }
  }
  $('tcMsgs').addEventListener('click', e => { // before chat.js: a tap on More must not close the row
    const b = e.target.closest('[data-xmore]'); if (!b) return; e.stopPropagation();
    X.all = TC.sel; const row = b.closest('.tca'), hid = [...row.querySelectorAll('.tcxhide')]; b.remove(); hid.forEach(h => h.classList.remove('tcxhide')); if (hid[0]) hid[0].focus({ preventScroll: true });
    row.closest('.tcb').scrollIntoView({ block: 'nearest' });
  }, true);
  /* ----- press and hold a message (a photo too) to open its actions, as in phone messengers; right click does the same on a computer.
     A short tap still works as before (on a photo: opens the photo). ----- */
  { const box = $('tcMsgs'); let tm = 0, x0 = 0, y0 = 0, held = 0;
    const pick = row => { const c = TC.chats[TC.open], S = c && TC.M[c.id], m = S && S.list.find(x => String(x.id) === row.dataset.m); if (!m || m.del || m.pend) return false; TC.sel = m.id; X.all = 0; tcDraw(); if (navigator.vibrate) try { navigator.vibrate(12); } catch (e) {} return true; };
    const stop = () => { clearTimeout(tm); tm = 0; };
    box.addEventListener('pointerdown', e => { stop(); held = 0; if (e.pointerType === 'mouse' || e.target.closest('.tca,a,audio,input,textarea')) return; const row = e.target.closest('.tcb[data-m]'); if (!row) return;
      x0 = e.clientX; y0 = e.clientY; tm = setTimeout(() => { tm = 0; if (pick(row)) held = Date.now(); }, 480); });
    box.addEventListener('pointermove', e => { if (tm && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) stop(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(k => box.addEventListener(k, stop)); box.addEventListener('scroll', stop, { passive: true });
    box.addEventListener('click', e => { if (held && Date.now() - held < 1200) { held = 0; e.stopPropagation(); e.preventDefault(); } }, true); // the finger lifting after a hold is not a tap
    box.addEventListener('contextmenu', e => { const row = e.target.closest('.tcb[data-m]'); if (!row || e.target.closest('a,input,textarea')) return; e.preventDefault(); stop(); if (String(TC.sel) !== row.dataset.m && pick(row)) held = e.pointerType === 'mouse' || e.button === 2 ? 0 : Date.now(); }); }

  { const d0 = tcDrawConv; tcDrawConv = function () { d0(); fold(); X.upd(); if (!TC.chats[TC.open] || ro(TC.chats[TC.open])) shut(); }; }
  addEventListener('resize', () => { if (!narrow()) shut(); });
}
