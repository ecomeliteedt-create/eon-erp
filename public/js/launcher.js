/* Desktop launcher (screens 1000 px and up): a round button at the bottom-right of every screen.
   Its menu has two rows: Chat (unread count) and Tasks (due today or overdue). Chat opens the existing Chat box:
   while the panel is open, the chat card (#tc, chat.js) is moved into the panel, and tcShown() in chat.js says it is on screen.
   Tasks opens "My tasks" from the Tasks data (tasks.js: TK.all, tkLoad, tkDue, tkNewOpen, tkOpen).
   Minimise shrinks the open panel to a bar ("Chat · N", "Tasks · N"). Esc closes the open panel. Phones: nothing here.
   Loaded after tasks.js. Every user text is escaped with esc(). Texts are in i18n.js. */
(function () {
  'use strict';
  const WIDE = matchMedia('(min-width:1000px)');
  const L = { st: 'closed', inChat: false, canChat: false, canTasks: false, at: 0, on: false };
  window.LN = L;
  const g = id => document.getElementById(id);
  const signed = () => typeof window.cfApi === 'function' && !local && !document.body.classList.contains('gated') && !document.body.classList.contains('locked');
  const safe = (f, d) => { try { return f(); } catch (e) { return d; } };
  const chatN = () => (signed() && safe(() => tcOn(), false)) ? safe(() => tcUnread(), 0) : 0;
  const mineOpen = () => (safe(() => TK.every || TK.all, []) || []).filter(t => t.status !== 'done' && safe(() => tkMine(t), false));
  const dueN = () => mineOpen().filter(t => t.due && t.due <= tkToday()).length;
  const cnt = n => n > 99 ? '99+' : String(n);
  const ICON_CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>';
  const ICON_TASK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12l3 3 5-6"/></svg>';
  const ICON_X = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  const ICON_MIN = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 12h10"/></svg>';

  function build() {
    document.body.insertAdjacentHTML('beforeend', `<div id="ln" hidden>
  <button type="button" class="ln-fab" id="lnFab" aria-label="Open chat and tasks" aria-haspopup="menu" aria-expanded="false" aria-controls="lnMenu">
    <svg class="ln-hb" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg>
    <svg class="ln-xi" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
    <span class="ln-bd" id="lnBd" hidden></span>
  </button>
  <div class="ln-menu" id="lnMenu" role="menu" aria-label="Quick access" hidden>
    <div class="ln-mh"><span>Quick access</span><button type="button" class="ln-ib" data-ln="close" aria-label="Close" title="Close">${ICON_X}</button></div>
    <button type="button" class="ln-mrow" role="menuitem" data-ln="chat" id="lnRowChat"><span class="ln-ic">${ICON_CHAT}</span><span class="ln-tx"><b>Chat</b><small>Unread messages</small></span><span class="ln-cnt" id="lnMChat" hidden></span></button>
    <button type="button" class="ln-mrow" role="menuitem" data-ln="tasks" id="lnRowTasks"><span class="ln-ic">${ICON_TASK}</span><span class="ln-tx"><b>Tasks</b><small>Due today or overdue</small></span><span class="ln-cnt" id="lnMTasks" hidden></span></button>
  </div>
  <section class="ln-panel" id="lnPChat" role="dialog" aria-label="Chat" hidden>
    <div class="ln-ph"><b>Chat</b><button type="button" class="ln-ib" data-ln="min" aria-label="Minimise" title="Minimise">${ICON_MIN}</button><button type="button" class="ln-ib" data-ln="close" aria-label="Close" title="Close">${ICON_X}</button></div>
    <div class="ln-pb">
      <div id="lnChatHost"></div>
      <div class="ln-note" id="lnChatNote" hidden><p>Chat is open on the Chat tab.</p><a href="#chat" class="ln-lnk" data-ln="close">Open full Chat</a></div>
    </div>
  </section>
  <section class="ln-panel" id="lnPTasks" role="dialog" aria-label="Tasks" hidden>
    <div class="ln-ph"><b>Tasks</b><button type="button" class="ln-ib" data-ln="min" aria-label="Minimise" title="Minimise">${ICON_MIN}</button><button type="button" class="ln-ib" data-ln="close" aria-label="Close" title="Close">${ICON_X}</button></div>
    <div class="ln-pb">
      <div class="ln-tact"><span class="ln-sp"></span><button type="button" class="ln-btn" id="lnTNew">+ New task</button></div>
      <div class="ln-sec">My tasks</div>
      <div id="lnTList"></div>
    </div>
    <div class="ln-pf"><a href="#tasks" class="ln-lnk" id="lnTFull">Open full Tasks</a></div>
  </section>
  <div class="ln-bar" id="lnBar" hidden>
    <button type="button" class="ln-bb" data-ln="chat"><span>Chat</span> <span aria-hidden="true">·</span> <b id="lnBChat">0</b></button>
    <button type="button" class="ln-bb" data-ln="tasks"><span>Tasks</span> <span aria-hidden="true">·</span> <b id="lnBTasks">0</b></button>
  </div>
</div>`);
  }

  /* ---------- counts and the drawing (also called by chat.js and tasks.js when their data changes) ---------- */
  function lnDraw() {
    if (!g('ln')) return;
    const chat = chatN(), due = dueN();
    const bd = g('lnBd'), tot = chat + due; bd.textContent = cnt(tot); bd.hidden = !tot; // CT98: the button's badge counts the tasks due or overdue too
    const pill = (id, n) => { const el = g(id); el.textContent = cnt(n); el.hidden = !n; };
    pill('lnMChat', chat); pill('lnMTasks', due);
    g('lnBChat').textContent = cnt(chat); g('lnBTasks').textContent = cnt(due);
    if (L.st === 'tasks') drawTasks();
    g('lnChatNote').hidden = !(L.st === 'chat' && tab === 'chat');
    g('lnChatHost').hidden = L.st === 'chat' && tab === 'chat';
  }
  function drawTasks() {
    const box = g('lnTList');
    if (!safe(() => TK.ready, false)) { box.innerHTML = '<p class="ln-note">Loading tasks…</p>'; return; }
    if (safe(() => TK.err, '') && !safe(() => TK.all.length, 0)) { box.innerHTML = `<p class="ln-note ln-err">${esc(TK.err)}</p>`; return; }
    const PRI_W = { urgent: 0, high: 1, normal: 2, low: 3 }, cmp = (x, y) => x < y ? -1 : x > y ? 1 : 0;
    const L2 = mineOpen().sort((a, b) => cmp(a.due || '9999', b.due || '9999') || cmp(a.due_time || '99:99', b.due_time || '99:99') || ((PRI_W[a.priority] ?? 2) - (PRI_W[b.priority] ?? 2)));
    const more = L2.length - 60; // the list shows 60; the rest is said, not hidden silently
    box.innerHTML = L2.length ? L2.slice(0, 60).map(t => {
      const od = tkOver(t);
      return `<button type="button" class="ln-trow" data-tid="${esc(t.id)}"><b>${esc(t.title)}</b><small class="${od ? 'od' : ''}">${esc(tkDue(t))}</small></button>`;
    }).join('') + (more > 0 ? `<p class="ln-note">+${more} more: open Tasks for the full list</p>` : '') : '<p class="ln-note">No open tasks for you.</p>';
  }

  /* ---------- the Chat box: moved into the panel while the panel is open ---------- */
  function enterChat() {
    const tc = g('tc');
    if (tab === 'chat' || !tc) return; // on the Chat tab the box stays where it is
    L.inChat = true; g('lnChatHost').appendChild(tc);
    if (safe(() => TC.on, false)) tcPoll();
    tcDraw();
  }
  function leaveChat() {
    if (!L.inChat) return;
    L.inChat = false; if (typeof tceStop === 'function') tceStop(); const tc = g('tc'), home = g('v-chat');
    if (tc && home) home.appendChild(tc);
    if (tc) tc.style.height = '';
    if (tab === 'chat') tcDraw();
  }

  /* ---------- states: closed | menu | chat | tasks | bar ---------- */
  function setState(s) {
    const prev = L.st;
    if (prev === 'chat' && s !== 'chat') leaveChat();
    L.st = s;
    g('lnMenu').hidden = s !== 'menu';
    g('lnPChat').hidden = s !== 'chat';
    g('lnPTasks').hidden = s !== 'tasks';
    g('lnBar').hidden = s !== 'bar';
    const fab = g('lnFab');
    fab.hidden = s === 'bar';
    fab.classList.toggle('open', s !== 'closed' && s !== 'bar');
    fab.setAttribute('aria-expanded', String(s === 'menu' || s === 'chat' || s === 'tasks'));
    if (s === 'chat') enterChat();
    if (s === 'tasks') lnLoadTasks();
    if (s === 'menu') { const f = g(L.canChat ? 'lnRowChat' : 'lnRowTasks'); f && f.focus(); }
    lnDraw();
  }
  L.close = () => setState('closed'); // used by the chat before an ERP record opens over the screen
  function lnLoadTasks() {
    if (!signed() || !L.canTasks || typeof tkLoad !== 'function' || TK.busy) return;
    L.at = Date.now(); tkLoad(true);
  }
  /* run fn after the app has shown the screen at this hash */
  function go(hash, fn) {
    if (location.hash === hash) return setTimeout(fn, 0);
    const once = () => { removeEventListener('hashchange', once); setTimeout(fn, 0); };
    addEventListener('hashchange', once); location.hash = hash;
  }

  /* ---------- showing the launcher: signed in, 1000 px and up, and at least one of Chat / Tasks allowed ---------- */
  function lnSync() {
    if (!g('ln')) return;
    const sg = signed();
    L.canChat = sg && safe(() => tabOK('chat'), false); L.canTasks = sg && safe(() => tabOK('tasks'), false);
    const on = sg && WIDE.matches && (L.canChat || L.canTasks);
    g('lnRowChat').hidden = !L.canChat; g('lnRowTasks').hidden = !L.canTasks;
    g('lnTNew').hidden = !L.canTasks || !canWrite; /* CT98: a viewer cannot make a task */ g('lnTFull').hidden = !L.canTasks;
    g('lnBar').querySelector('[data-ln=chat]').hidden = !L.canChat; g('lnBar').querySelector('[data-ln=tasks]').hidden = !L.canTasks;
    if (!on && L.st !== 'closed') setState('closed');
    if (on !== L.on) { L.on = on; g('ln').hidden = !on; document.body.classList.toggle('ln-on', on); if (on) lnLoadTasks(); }
    if (on && !document.hidden && Date.now() - L.at > 60000) lnLoadTasks(); // CT93: not while the tab is in the background
    if (on) lnDraw();
  }

  function lnNewTask() {
    setState('closed');
    if (tab === 'tasks') return tkNewOpen();
    go('#tasks', () => tkNewOpen());
  }
  function lnOpenTask(id) {
    setState('closed');
    go('#tasks', () => tkOpen(id));
  }

  function wire() {
    const ln = g('ln');
    g('lnFab').addEventListener('click', () => setState(L.st === 'closed' || L.st === 'bar' ? 'menu' : 'closed'));
    ln.addEventListener('click', e => {
      const b = e.target.closest('[data-ln],[data-tid],#lnTNew');
      if (!b) return;
      if (b.id === 'lnTNew') return lnNewTask();
      if (b.dataset.tid) return lnOpenTask(b.dataset.tid);
      const a = b.dataset.ln;
      if (a === 'close') return setState('closed');
      if (a === 'min') return setState('bar');
      if (a === 'chat' || a === 'tasks') return setState(a);
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || L.st === 'closed' || document.querySelector('dialog[open]')) return;
      setState('closed'); const f = g('lnFab'); if (!f.hidden) f.focus();
    });
    addEventListener('hashchange', () => {
      const h = location.hash;
      if (/^#chat/.test(h) && (L.st === 'chat' || L.inChat)) setState('closed');
      if (/^#tasks/.test(h) && L.st === 'tasks') setState('closed');
      lnDraw();
    });
    document.addEventListener('click', e => { if (L.st === 'menu' && !e.target.closest('#ln')) setState('closed'); }); // a tap outside the menu closes it
    WIDE.addEventListener('change', lnSync);
    setInterval(lnSync, 2000);
    lnSync();
  }

  build();
  window.lnDraw = lnDraw;
  wire();
})();
