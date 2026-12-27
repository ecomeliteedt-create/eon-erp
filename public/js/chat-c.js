/* ---------- Team chat, group c: tasks and polls ----------
   A task and a poll are each one chat message drawn as a card (kinds 'task' and 'poll'); the message's meta holds the card's present state and the
   server sends the message again whenever it changes, so cards update by themselves for everyone in the chat.
   Server: the "chat c" block in functions/api/[[path]].js (routes task, taskset, tasks, pollnew, vote, pollclose; events 'tasks' and 'cmsg').
   Everything plugs into js/chat.js through TC_KIND, TC_ACT, TC_BTN and TC_EV; no polling of its own. Loaded after chat.js. */
const TCC = { n: 0, sig: '', tasks: null, err: '', busy: false, busySet: new Set(), queued: new Map(), doneOpen: false, vid: 0, voting: new Set(), f: { k: 'task', c: '', edit: 0, re: null, cid: '', opts: ['', ''] } };
const TCC_TITLE = 200, TCC_Q = 300, TCC_OPT = 100, TCC_OPTS = 10;
const tccOne = s => String(s || '').replace(/\s+/g, ' ').trim();
const tccName = (c, id) => id === TC.me ? '<b>You</b>' : `<b data-noi18n>${esc(c ? tcWho(c, id) : '')}</b>`;
// A changed or new card came back from the server: into the loaded list of its chat, and onto the screen.
function tccPut(msg, fresh) {
  const S = TC.M[msg.c], c = TC.chats[msg.c];
  if (S && (fresh || S.list.some(m => m.id === msg.id))) tcMerge(S, [msg]);
  if (fresh && c) { if (!c.last || c.last.id < msg.id) c.last = { id: msg.id, u: msg.u, at: msg.at, kind: msg.kind, t: msg.t, img: 0, del: 0 }; if (c.id === TC.open) { TC.sel = 0; TC.mark = -1; TC.jump = true; } }
  if (tcShown()) tcDraw();
  tcNow();
}
// CT7: who may put someone else's card in order (the server's rule): in a group, an admin, or the person who looks after it (announcement chat: admins only)
const tccBoss = c => !!c && c.kind === 'g' && (admin || (c.by === TC.me && !c.ann));
const tccFail = e => { toast(failMsg(e)); if (e && e.code === 'not_found') tcNow(); };

/* ----- the cards ----- */
const tccLate = t => t.st === 'open' && !!t.due && t.due < srvToday(); // CT38
const tccDue = t => t.due ? `<span class="tccdue${tccLate(t) ? ' late' : ''}"><span>${tccLate(t) ? 'Overdue' : 'Finish by'}</span> ${esc(fD(t.due))}</span>` : '';
const tccChk = (done, can, id) => can ? `<button type="button" class="tccchk${done ? ' on' : ''}" data-tcc="${done ? 'open' : 'done'}"${id ? ` data-id="${esc(id)}"` : ''} aria-pressed="${done}" aria-label="${done ? 'Mark as not done' : 'Mark as done'}" title="${done ? 'Mark as not done' : 'Mark as done'}"></button>` : `<span class="tccchk ro${done ? ' on' : ''}" aria-hidden="true"></span>`;
TC_KIND.task = {
  prev: m => '☑ ' + (m.t || 'Task'),
  html(c, m) {
    const t = m.meta || {}, done = t.st === 'done', x = t.st === 'x';
    return `<div class="tccard tcct${done ? ' done' : ''}${x ? ' x' : ''}">${tccChk(done, !x && !m.pend && (m.u === TC.me || t.to === TC.me || tccBoss(c)))}<div class="tccb"><small class="tcck">${x ? 'Task cancelled' : done ? 'Task done' : 'Task'}</small><b class="tcctt" data-noi18n>${esc(t.title || m.t)}</b>`
      + `<small class="tccm"><span>For</span> ${tccName(c, t.to)}${t.due && !x ? ' · ' + tccDue(t) : ''}</small>${done && t.db ? `<small class="tccm"><span>Done by</span> ${tccName(c, t.db)}</small>` : ''}${t.tk && !m.pend && (m.u === TC.me || t.to === TC.me) ? `<button type="button" class="tccvw" data-tcc="tk" data-id="${esc(t.tk)}">Open in Tasks</button>` : ''}</div></div>`; // fix-chat-task-link: the task's item in Tasks (its creator and its assignee see it there)
  }
};
const tccCount = p => { const v = p.votes || {}, who = Object.keys(v); return { who, n: (p.opts || []).map((_, i) => who.filter(u => Array.isArray(v[u]) && v[u].includes(i)).length), mine: Array.isArray(v[TC.me]) ? v[TC.me] : [] }; };
TC_KIND.poll = {
  prev: m => '📊 ' + (m.t || 'Poll'),
  html(c, m) {
    const p = m.meta || {}, k = tccCount(p), tot = k.who.length, max = Math.max(0, ...k.n);
    if (TCC.vid === m.id && $('tccVotesDlg').open) queueMicrotask(() => tccDrawVotes(c, m)); // the open "who voted" window follows the card
    return `<div class="tccard tccp${p.closed ? ' closed' : ''}${p.multi ? ' multi' : ''}"><small class="tcck">${p.closed ? 'Poll closed · final result' : p.multi ? 'Poll · choose one or more' : 'Poll · choose one'}</small><b class="tcctt" data-noi18n>${esc(p.q || m.t)}</b><div class="tccos">`
      + (p.opts || []).map((o, i) => { const on = k.mine.includes(i), inner = `<i aria-hidden="true">${on ? '✓' : ''}</i><span data-noi18n>${esc(o)}</span><b>${k.n[i]}</b>`, st = ` style="--p:${tot ? Math.round(k.n[i] / tot * 100) : 0}%"`;
        return p.closed ? `<div class="tcco${on ? ' on' : ''}${max > 0 && k.n[i] === max ? ' win' : ''}"${st}>${inner}</div>` : `<button type="button" class="tcco${on ? ' on' : ''}" data-tcc="vote" data-i="${i}" aria-pressed="${on}"${st}>${inner}</button>`; }).join('')
      + `</div>${tot ? `<button type="button" class="tccvw" data-tcc="votes">${tot === 1 ? '1 person voted · see who' : tot + ' people voted · see who'}</button>` : '<small class="tccm">No votes yet</small>'}</div>`;
  }
};
async function tccSet(id, what) { // done / open / cancel / edit of a task. F03-005: one request per task at a time (another task is not held back)
  if (TCC.busySet.has(id)) { toast('Wait a moment. That task is still being saved.'); return false; } TCC.busySet.add(id);
  try { tccPut((await tcApi('taskset', { id, ...what })).msg); return true; } catch (e) { tccFail(e); return false; } finally { TCC.busySet.delete(id); }
}
async function tccVote(c, m, i) {
  const p = m.meta || {}; if (p.closed) return;
  let mine = tccCount(p).mine.slice(); mine = p.multi ? (mine.includes(i) ? mine.filter(x => x !== i) : [...mine, i]) : mine.includes(i) ? [] : [i];
  const old = p.votes || {}, now = { ...old }; if (mine.length) now[TC.me] = mine; else delete now[TC.me];
  m.meta = { ...p, votes: now }; tcDraw(); // shown at once; the server's answer puts the true state
  // F03-006: a tap while the last one is still on its way is not dropped: it is sent when that one is answered (the latest state wins)
  if (TCC.voting.has(m.id)) { TCC.queued.set(m.id, { c, mine, old }); return; }
  TCC.voting.add(m.id); return tccSend(c, m, mine, old);
}
async function tccSend(c, m, mine, old) {
  try { tccPut((await tcApi('vote', { id: m.id, opts: mine })).msg); }
  catch (e) { TCC.queued.delete(m.id); const back = { ...((m.meta && m.meta.votes) || {}) }; if (old[TC.me]) back[TC.me] = old[TC.me]; else delete back[TC.me]; m.meta = { ...m.meta, votes: back }; tcDraw(); tccFail(e); } // CT39: only my own vote is put back
  finally { TCC.voting.delete(m.id); const q = TCC.queued.get(m.id); if (q) { TCC.queued.delete(m.id); TCC.voting.add(m.id); tccSend(q.c, m, q.mine, q.old); } }
}
function tccDrawVotes(c, m) {
  const p = m.meta; if (!p || m.del) { TCC.vid = 0; return $('tccVotesDlg').close(); }
  const k = tccCount(p), v = p.votes || {};
  const h = `<p class="note">${p.closed ? 'This poll is closed.' : 'Everyone in this chat can see who voted for what.'}</p><b class="tcctt" data-noi18n>${esc(p.q)}</b>` + (p.opts || []).map((o, i) => { const who = k.who.filter(u => v[u].includes(i));
    return `<div class="tccvo"><div class="tccvh"><b data-noi18n>${esc(o)}</b><span class="chip rt-ch">${k.n[i]}</span></div>${who.map(u => `<div class="tcp"><span class="tcav" style="--h:${tcHue(tcWho(c, u))}" aria-hidden="true" data-noi18n>${esc(tcIni(tcWho(c, u)))}</span>${tccName(c, u)}</div>`).join('') || '<p class="note">No one</p>'}</div>`; }).join('');
  if ($('tccVotesBody').innerHTML !== h) $('tccVotesBody').innerHTML = h;
}
// Buttons on a card. (Capture: a tap on them must not also select the message, which is what a tap on a bubble does in chat.js.)
$('tcMsgs').addEventListener('click', e => {
  const b = e.target.closest('[data-tcc]'); if (!b) return; e.stopPropagation(); e.preventDefault();
  const row = b.closest('[data-m]'), c = TC.chats[TC.open], S = c && TC.M[c.id], m = row && S && S.list.find(x => String(x.id) === row.dataset.m); if (!m || m.del || m.pend) return;
  const k = b.dataset.tcc;
  if (k === 'done' || k === 'open') tccSet(m.id, { do: k });
  else if (k === 'vote') tccVote(c, m, +b.dataset.i);
  else if (k === 'tk') location.hash = 'tasks/' + b.dataset.id; // the Tasks item of this card (the Tasks screen opens it)
  else if (k === 'votes') { TCC.vid = m.id; $('tccVotesBody').innerHTML = ''; tccDrawVotes(c, m); $('tccVotesDlg').showModal(); }
}, true);
TC_ACT.push({ id: 'cmk', label: () => '☑ Make a task', show: (c, m) => !tcdRO(c) && !m.pend && !m.del && (m.kind || 'text') === 'text' && !!(m.t || m.img), run: (c, m) => tccForm({ k: 'task', c: c.id, re: m, title: tccOne(m.t).slice(0, TCC_TITLE) }) });
TC_ACT.push({ id: 'cted', label: () => 'Change task', show: (c, m) => m.kind === 'task' && (m.u === TC.me || tccBoss(c)) && !m.pend && !!m.meta && m.meta.st === 'open', run: (c, m) => tccForm({ k: 'task', c: c.id, edit: m.id, title: m.meta.title, to: m.meta.to, due: m.meta.due || '' }) });
TC_ACT.push({ id: 'ctx', label: () => 'Cancel task', show: (c, m) => m.kind === 'task' && (m.u === TC.me || tccBoss(c)) && !m.pend && !!m.meta && m.meta.st !== 'x', run: async (c, m) => { if (await confirm2('Cancel this task?', 'It stays in the chat, marked as cancelled, and goes off everyone’s task list.', 'Cancel task')) tccSet(m.id, { do: 'cancel' }); } });
TC_ACT.push({ id: 'cpx', label: () => 'Close poll', show: (c, m) => m.kind === 'poll' && (m.u === TC.me || tccBoss(c)) && !m.pend && !!m.meta && !m.meta.closed, run: async (c, m) => { if (!(await confirm2('Close this poll?', 'No one can vote or change their vote after this. The result stays in the chat.', 'Close poll'))) return;
  try { tccPut((await tcApi('pollclose', { id: m.id })).msg); } catch (e) { tccFail(e); } } });

/* ----- the window that makes a task or a poll (and changes a task) ----- */
$('v-chat').insertAdjacentHTML('beforeend', `<dialog id="tccDlg" class="sm"><div class="dlg"><h2 id="tccH">New task</h2><div class="seg" id="tccSeg"><button type="button" data-k="task">☑ Task</button><button type="button" data-k="poll">📊 Poll</button></div>
<div class="tccform" id="tccTaskBox"><label>What is to be done<input id="tccTitle" maxlength="${TCC_TITLE}" autocomplete="off" enterkeyhint="done"></label><p class="note tccsrc" id="tccSrc" hidden></p><label>Who does it<select id="tccTo"></select></label><label>Finish by (optional)<input type="date" id="tccDue" min="2020-01-01" max="2099-12-31"></label></div>
<div class="tccform" id="tccPollBox" hidden><label>Question<input id="tccQ" maxlength="${TCC_Q}" autocomplete="off"></label><div class="tccform" id="tccOpts"></div><button type="button" id="tccOptAdd">+ Add option</button><label class="tccmul"><input type="checkbox" id="tccMulti"><span>People can choose more than one</span></label></div>
<p class="err" id="tccErr" role="alert"></p><div class="foot"><button type="button" id="tccX">Cancel</button><button type="button" class="b-ind" id="tccGo">Create task</button></div></div></dialog>
<dialog id="tccVotesDlg" class="sm"><div class="dlg"><h2>Who voted</h2><div class="tcctl" id="tccVotesBody"></div><div class="foot"><button type="button" id="tccVotesX">Close</button></div></div></dialog>
<dialog id="tccTasksDlg" class="sm"><div class="dlg"><h2>Tasks</h2><div class="tcctl" id="tccTL"></div><div class="foot"><button type="button" id="tccTX">Close</button></div></div></dialog>`);
function tccDrawOpts() {
  const F = TCC.f; $('tccOpts').innerHTML = F.opts.map((o, i) => `<div class="tccor"><input data-oi="${i}" maxlength="${TCC_OPT}" placeholder="Option ${i + 1}" aria-label="Option ${i + 1}" autocomplete="off" value="${esc(o)}">${F.opts.length > 2 ? `<button type="button" data-ox="${i}" aria-label="Remove option ${i + 1}">✕</button>` : ''}</div>`).join('');
  $('tccOptAdd').hidden = F.opts.length >= TCC_OPTS;
}
function tccDrawForm() {
  const F = TCC.f, task = F.k === 'task';
  $('tccSeg').hidden = !!(F.edit || F.re); $('tccSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === F.k));
  $('tccH').textContent = F.edit ? 'Change task' : task ? 'New task' : 'New poll'; $('tccGo').textContent = F.edit ? 'Save' : task ? 'Create task' : 'Create poll';
  $('tccTaskBox').hidden = !task; $('tccPollBox').hidden = task; $('tccErr').textContent = '';
}
function tccForm(o) {
  const c = TC.chats[o.c]; if (!c) return;
  TCC.f = { k: o.k, c: c.id, edit: o.edit || 0, re: o.re || null, cid: uid('m'), opts: ['', ''] };
  $('tccTitle').value = o.title || ''; $('tccDue').value = o.due || ''; $('tccDue').min = o.due && o.due < srvToday() ? o.due : srvToday(); $('tccQ').value = ''; $('tccMulti').checked = false;
  const others = tcOthers(c), pick = o.to || (c.kind === 'g' ? '' : (others[0] || {}).id || '');
  $('tccTo').innerHTML = (c.kind === 'g' && !o.to ? '<option value="">Choose a person</option>' : '') + `<option value="${esc(TC.me)}">Me</option>` + others.slice().sort((a, b) => cmp(a.name, b.name)).map(m => `<option value="${esc(m.id)}" data-noi18n>${esc(m.name)}</option>`).join('')
    + (o.to && o.to !== TC.me && !others.some(m => m.id === o.to) ? `<option value="${esc(o.to)}" data-noi18n>${esc(tcWho(c, o.to))}</option>` : ''); // the present assignee who has left the chat stays shown until changed
  $('tccTo').value = pick;
  const src = $('tccSrc'); src.hidden = !o.re; if (o.re) src.innerHTML = `<span>From the message of</span> ${tccName(c, o.re.u)}`;
  tccDrawOpts(); tccDrawForm(); $('tccDlg').showModal(); (o.k === 'task' ? $('tccTitle') : $('tccQ')).focus();
}
$('tccSeg').onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; TCC.f.k = b.dataset.k; tccDrawForm(); (TCC.f.k === 'task' ? $('tccTitle') : $('tccQ')).focus(); };
$('tccOpts').addEventListener('input', e => { const i = e.target.dataset.oi; if (i != null) TCC.f.opts[+i] = e.target.value; });
$('tccOpts').addEventListener('click', e => { const b = e.target.closest('[data-ox]'); if (!b) return; TCC.f.opts.splice(+b.dataset.ox, 1); tccDrawOpts(); });
$('tccOptAdd').onclick = () => { if (TCC.f.opts.length >= TCC_OPTS) return; TCC.f.opts.push(''); tccDrawOpts(); const all = $('tccOpts').querySelectorAll('input'); all[all.length - 1].focus(); };
$('tccX').onclick = () => $('tccDlg').close();
$('tccVotesX').onclick = () => $('tccVotesDlg').close();
$('tccVotesDlg').addEventListener('close', () => { TCC.vid = 0; });
$('tccTitle').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('tccGo').click(); } });
$('tccGo').onclick = async () => {
  const F = TCC.f, er = $('tccErr'), say = (t, el) => { er.textContent = t; if (el) el.focus(); }; er.textContent = '';
  let path, body;
  if (F.k === 'task') {
    const title = tccOne($('tccTitle').value), to = $('tccTo').value, due = $('tccDue').value;
    if (!title) return say('Write what is to be done.', $('tccTitle'));
    if (!to) return say('Choose who does the task.', $('tccTo'));
    if (!F.edit && due && due < srvToday()) return say('The date to finish by cannot be before today.', $('tccDue'));
    if (due && (due < '2020-01-01' || due > '2099-12-31')) return say('Choose a date between 2020 and 2099.', $('tccDue')); // CT50: the same range the server accepts
    path = F.edit ? 'taskset' : 'task'; body = F.edit ? { id: F.edit, do: 'edit', title, to, due } : { c: F.c, title, to, due, re: F.re ? F.re.id : null, cid: F.cid };
  } else {
    const q = tccOne($('tccQ').value), opts = F.opts.map(tccOne).filter(Boolean);
    if (!q) return say('Write the question.', $('tccQ'));
    if (opts.length < 2) return say('Give at least two options.', $('tccOpts').querySelector('input'));
    if (new Set(opts.map(o => o.toLowerCase())).size !== opts.length) return say('Two options are the same. Make each one different.');
    path = 'pollnew'; body = { c: F.c, q, opts, multi: $('tccMulti').checked, cid: F.cid };
  }
  $('tccGo').disabled = true;
  try { const j = await tcApi(path, body); $('tccDlg').close(); tccPut(j.msg, !F.edit); toast(F.edit ? 'Task changed' : F.k === 'task' ? 'Task created' : 'Poll created'); }
  catch (e) { er.textContent = e && e.code === 'unavailable' ? 'No connection. Try again when it is back.' : failMsg(e); if (e && e.code === 'not_found') tcNow(); }
  $('tccGo').disabled = false;
};
// F03-007: readers of an announcement chat cannot post tasks or polls there
TC_BTN.push({ id: 'cnew', icon: '☑', title: 'New task or poll', show: c => !tcdRO(c), run: c => tccForm({ k: 'task', c: c.id }) });

/* ----- the Tasks view: my open tasks in all my chats, what I gave to others, and the finished ones ----- */
$('tcNew').insertAdjacentHTML('afterend', '<button type="button" id="tccTasks">Tasks<b class="tcn" id="tccN" hidden></b></button>');
function tccBadge() { const el = $('tccN'), n = tcOn() ? TCC.n : 0; el.textContent = n > 99 ? '99+' : String(n); el.hidden = !n; $('tccTasks').setAttribute('aria-label', n ? 'Tasks, ' + n + ' open' : 'Tasks'); }
async function tccLoad() {
  try { const j = await tcApi('tasks'); TCC.tasks = j.tasks; TCC.more = !!j.more; TCC.err = ''; } catch (e) { TCC.err = e && e.code === 'unavailable' ? 'No connection. Tasks will load when it is back.' : failMsg(e); }
  tccDrawTasks();
}
function tccDrawTasks() {
  if (!$('tccTasksDlg').open) return;
  const L = TCC.tasks, box = $('tccTL'); let h;
  if (!L) h = `<p class="note">${TCC.err ? esc(TCC.err) : 'Loading…'}</p>`;
  else {
    const row = t => { const c = TC.chats[t.c], done = t.st === 'done';
      return `<div class="tcctr${done ? ' done' : ''}">${tccChk(done, true, t.id)}<button type="button" class="tcctg" data-tgo="${esc(t.id)}"><b data-noi18n>${esc(t.title)}</b><small>${t.to === TC.me ? (t.by === TC.me ? '<span>My own task</span>' : `<span>From</span> ${tccName(c, t.by)}`) : `<span>For</span> ${tccName(c, t.to)}`} · <span data-noi18n>${esc(c ? tcTitle(c) : '')}</span>${t.due && !done ? ' · ' + tccDue(t) : ''}</small></button></div>`; };
    const ord = (a, b) => (tccLate(b) ? 1 : 0) - (tccLate(a) ? 1 : 0) || cmp(a.due || '9999', b.due || '9999') || b.id - a.id;
    const mine = L.filter(t => t.st === 'open' && t.to === TC.me).sort(ord), gave = L.filter(t => t.st === 'open' && t.to !== TC.me).sort(ord), done = L.filter(t => t.st === 'done'), late = mine.filter(tccLate).length;
    h = `<h3>For me <span class="chip rt-ch">${mine.length}</span>${late ? ` <span class="chip st-out">${late} overdue</span>` : ''}</h3>${mine.map(row).join('') || '<p class="note">No open tasks for you.</p>'}`
      + `<h3>Given to others <span class="chip rt-ch">${gave.length}</span></h3>${gave.map(row).join('') || '<p class="note">No open tasks given to others.</p>'}`
      + (done.length ? `<details class="tccdn"${TCC.doneOpen ? ' open' : ''}><summary>Done <span class="chip rt-ch">${done.length}</span></summary>${done.map(row).join('')}</details>` : '')
      + (TCC.more ? '<p class="note">This list is long: the oldest tasks are not shown here. Finish or cancel some, or find them in their chat.</p>' : '')
      + (!L.length ? '<p class="note">To give a task, open a chat and press ☑ beside the message box, or tap a message and choose “Make a task”.</p>' : '');
  }
  if (TCC.sigT !== h) { TCC.sigT = h; const top = box.scrollTop; box.innerHTML = h; box.scrollTop = top; }
}
// Go to a task's card in its chat (older messages are loaded until it is found, a few pages at most).
async function tccGoto(t) {
  tcGoto(t.c);
  for (let i = 0, pages = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 150)); if (TC.open !== t.c || !tcShown()) return;
    const S = TC.M[t.c]; if (!S || !S.loaded || S.busy) continue;
    const el = $('tcMsgs').querySelector(`[data-m="${t.id}"]`);
    if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); return setTimeout(() => el.classList.remove('flash'), 1600); }
    if (!S.more || pages++ >= 5) { if (TC.open === t.c && tcShown()) toast('That message is too far back to jump to. Search for it instead.'); return; } tcLoad(t.c, true); // CT97: said, not silent
  }
  if (TC.open === t.c && tcShown()) toast('That message is too far back to jump to. Search for it instead.');
}
$('tccTasks').onclick = () => { TCC.sigT = null; $('tccTasksDlg').showModal(); tccDrawTasks(); tccLoad(); };
$('tccTX').onclick = () => $('tccTasksDlg').close();
$('tccTL').addEventListener('toggle', e => { if (e.target.matches && e.target.matches('.tccdn')) TCC.doneOpen = e.target.open; }, true);
$('tccTL').addEventListener('click', async e => {
  const k = e.target.closest('[data-tcc]'), g = e.target.closest('[data-tgo]'), L = TCC.tasks || [];
  if (k) { const id = +k.dataset.id; if (await tccSet(id, { do: k.dataset.tcc })) tccLoad(); return; }
  if (g) { const t = L.find(x => x.id === +g.dataset.tgo); if (!t) return; $('tccTasksDlg').close(); tccGoto(t); }
});
TC_EV.tasks = e => { TCC.n = +e.n || 0; tccBadge(); if (TCC.sig !== e.sig) { TCC.sig = e.sig; if ($('tccTasksDlg').open) tccLoad(); else TCC.tasks = null; } return false; };
// a card that changed in a chat that is loaded but not open: its copy there takes the change
TC_EV.cmsg = e => { const S = TC.M[e.m.c]; if (S && S.loaded && e.m.c !== TC.open && S.list.some(m => m.id === e.m.id)) tcMerge(S, [e.m]);
  const c = TC.chats[e.m.c]; // CT97: the chat list's line of this chat shows the card's new text (an edit, a done, a vote) when it is the newest message
  if (c && c.last && c.last.id === e.m.id) { c.last = { ...c.last, t: e.m.t, del: e.m.del, kind: e.m.kind, img: e.m.img }; return true; }
  return false; };
HOOKS.push(() => { if (!tcOn()) { TCC.n = 0; TCC.sig = ''; TCC.tasks = null; ['tccDlg', 'tccVotesDlg', 'tccTasksDlg'].forEach(id => { if ($(id).open) $(id).close(); }); } tccBadge(); });
