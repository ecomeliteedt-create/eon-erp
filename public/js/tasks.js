/* Tasks screen: board, list and calendar; task detail; new task; add people.
   Talks only to the /api/tasks/* contract (through cfApi, the app's signed-in fetch wrapper) and to chat/people for the names.
   Loaded after chat-all.js. Entry: the "Tasks" top tab (phone: More menu), route #tasks. */
const TK = { chip: 'all', v: 'board', proj: '', q: '', all: [], list: [], projects: [], people: null, pplList: [], pplCb: null, pplSel: [],
  open: '', det: null, calM: '', calDay: '', ready: false, busy: false, again: false, err: '', nw: null };
const TKS = { todo: 'To do', doing: 'In progress', waiting: 'Waiting', done: 'Done' };
const TKP = { low: 'Low', normal: 'Medium', high: 'High', urgent: 'Urgent' };
const TKR = { never: 'Never', daily: 'Daily', weekly: 'Weekly' };
const TKCHIP = [['all', 'All'], ['mine', 'Mine'], ['given', 'Given by me'], ['overdue', 'Overdue'], ['waiting', 'Waiting'], ['done', 'Done']];
const TKVIEW = [['board', 'Board'], ['list', 'List'], ['cal', 'Calendar']];
const TKVICO = { board: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4" width="4.6" height="16" rx="1.4"/><rect x="9.7" y="4" width="4.6" height="10.5" rx="1.4"/><rect x="15.9" y="4" width="4.6" height="13.5" rx="1.4"/></svg>',
  list: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.6" cy="6.5" r="1"/><circle cx="4.6" cy="12" r="1"/><circle cx="4.6" cy="17.5" r="1"/></svg>',
  cal: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>' };
const TKWD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const tkMe = () => (window.TC && TC.me) || (typeof opNow === 'function' && opNow() ? opNow().id : '') || '';
const tkToday = () => srvToday();
const tkNowHM = () => new Date(Date.now() - (window.cfClockOff || 0) + 19800000).toISOString().slice(11, 16); // the IST clock, HH:MM, corrected to the server clock (F10-007)
const tkOver = t => !!t.due && t.status !== 'done' && (t.due < tkToday() || (t.due === tkToday() && !!t.due_time && t.due_time < tkNowHM())); // due earlier today by its time is overdue too
const tkMine = t => (t.assignees || []).some(a => a.uid === tkMe());
const tkIni = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => (Array.from(w)[0] || '')).join('').toUpperCase() || '?'; // CT100: a letter outside the basic plane (an emoji, some Indic letters) is one letter, not two halves
const tkCls = u => ['', 'b', 'c', 'd'][[...String(u || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % 4];
const tkAv = p => `<span class="av ${tkCls(p.uid)}" title="${esc(p.name)}">${esc(tkIni(p.name))}</span>`;
const tkAvs = list => { const L = list || []; return L.slice(0, 3).map(tkAv).join('') + (L.length > 3 ? `<span class="av" title="${L.length - 3} more">+${L.length - 3}</span>` : ''); }; // at most 3 faces and a +N badge
if (typeof MN_IC === 'object') MN_IC.tasks = '☑'; // the More menu's icon for Tasks
const tkTime = hm => { if (!hm) return ''; const [h, m] = hm.split(':').map(Number); return ((h % 12) || 12) + ':' + pad(m) + ' ' + (h < 12 ? 'am' : 'pm'); };
const tkDue = t => { if (!t.due) return ''; const d = daysBetween(tkToday(), t.due); const day = d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d === -1 ? 'Yesterday' : fD(t.due); return day + (t.due_time ? ', ' + tkTime(t.due_time) : ''); };
const tkPc = p => p === 'high' || p === 'urgent' ? 'p-late' : p === 'normal' ? 'p-amb' : 'p-soft';
const tkGone = e => /not_found|missing|gone/i.test(String(e && e.code || '')) || /not there/i.test(String(e && e.message || ''));
const tkErr = e => tkGone(e) ? 'This task is not there any more.' : e && e.code === 'unavailable' ? 'No connection. Tasks will load when it is back.' : failMsg(e);
// F10-002: a change that did not reach the server is not saved, and the text says so (the typed text stays on the screen)
const tkSaveErr = e => e && e.code === 'unavailable' ? 'Not saved: no connection. Your change is still here. Try again when you are back online.' : tkErr(e);
const tkGet = p => cfApi('tasks/' + p).then(r => r.json()).then(j => { if (j && typeof j === 'object' && /^list\?/.test(p) && !/[?&]before=/.test(p)) Object.defineProperty(j, '_path', { value: p }); return j; });
const tkPost = (p, b) => cfApi('tasks/' + p, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
const tkShiftM = (m, n) => { let [y, mo] = m.split('-').map(Number); mo += n; while (mo < 1) { mo += 12; y--; } while (mo > 12) { mo -= 12; y++; } return y + '-' + pad(mo); };

/* what the chips and rail count, from the whole list of this project: unfinished work only; finished tasks are counted under "Done" alone */
function tkCounts() { const a = TK.all, me = tkMe(); return { all: a.filter(t => t.status !== 'done').length, mine: a.filter(t => tkMine(t) && t.status !== 'done').length, given: a.filter(t => me && t.by_uid === me && t.status !== 'done').length,
  overdue: a.filter(tkOver).length, waiting: a.filter(t => t.status === 'waiting').length, done: a.filter(t => t.status === 'done').length }; }
/* the tasks on screen: the chip's list (server view), searched, and the waiting chip filtered here */
function tkVis() { let L = TK.chip === 'waiting' ? TK.all.filter(t => t.status === 'waiting') : TK.list; const q = TK.q.trim().toLowerCase();
  if (q) L = L.filter(t => [t.title, t.project_name, t.description, t.due, TKP[t.priority], ...(t.items || []).map(i => i.text), ...(t.assignees || []).map(a => a.name)].some(x => String(x || '').toLowerCase().includes(q))); // CT44
  return L; }

/* ---------- loading ---------- */
async function tkLoad(silent) {
  if (TK.busy) { TK.again = true; return; } TK.busy = true; TK.who = tkMe(); TK.at = Date.now(); // F20-015: when the list was last asked for
  const q = TK.proj ? '&project=' + encodeURIComponent(TK.proj) : '', cv = { mine: 'mine', given: 'given', overdue: 'overdue', done: 'done' }[TK.chip];
  try {
    const reqs = [tkGet('list?view=all' + q), tkGet('projects')]; if (cv) reqs.push(tkGet('list?view=' + cv + q));
    // CT68: with a project picked, the tasks of every project are asked for too: the Quick Access badge counts those, not the picked project
    const ev = TK.proj ? reqs.push(tkGet('list?view=all')) - 1 : -1;
    const got = await Promise.all(reqs), [a, pr, c] = got;
    TK.cut = false; for (const g of got) if (g && Array.isArray(g.tasks)) await tkRest(g); // R111: the pages after the first 200
    TK.all = a.tasks || []; TK.projects = pr.projects || []; TK.list = c ? c.tasks || [] : TK.all; TK.every = ev >= 0 ? (got[ev].tasks || []) : null; TK.err = '';
  } catch (e) { TK.err = tkErr(e); }
  TK.ready = true;
  if (TK.open) { const oid = TK.open; try { const d = await tkGet('get?id=' + encodeURIComponent(oid)); if (TK.open === oid) TK.det = d; } catch (e) { if (TK.open === oid) { if (tkGone(e)) { TK.open = ''; TK.det = null; toast(tkErr(e)); } else TK.err = tkErr(e); } } } // F07-004: an answer for a task that is no longer open is dropped
  TK.busy = false; if (TK.again) { TK.again = false; tkLoad(true); }
  tkDraw();
  if (window.lnDraw) lnDraw(); // the desktop launcher's Tasks count and panel (launcher.js)
}
// R111: a list answer holds 200 tasks; the next pages are read too (10 pages at most), so the counts and the board are whole. Past that, the screen says so.
async function tkRest(g, path) { let nx = g.more && g.next, n = 0; path = path || g._path;
  while (nx && path && n++ < 9) { const j = await tkGet(path + '&before=' + encodeURIComponent(nx.before) + '&before_id=' + encodeURIComponent(nx.before_id)); g.tasks.push(...(j.tasks || [])); nx = j.more && j.next; }
  if (nx) TK.cut = true; }
async function tkOpen(id) { TK.open = id; TK.det = null; tkDraw(); try { const d = await tkGet('get?id=' + encodeURIComponent(id)); if (TK.open !== id) return; TK.det = d; } catch (e) { if (TK.open !== id) return; TK.open = ''; toast(tkErr(e)); } tkDraw(); } // CT19
function tkMerge(t) { if (!t) return; const i = TK.all.findIndex(x => x.id === t.id); if (i >= 0) TK.all[i] = t; else TK.all.push(t); if (TK.det && TK.det.task && TK.det.task.id === t.id) TK.det.task = t; }
/* one change: send it, show the server's task, then reload the lists quietly */
// CT71: one change of a kind at a time: a second click (or a double tap) while the first is on its way is not sent again
const TK_BUSY = {};
async function tkOnce(key, fn) { if (TK_BUSY[key]) return; TK_BUSY[key] = 1; try { return await fn(); } finally { delete TK_BUSY[key]; } }
async function tkMut(p, body, ok) {
  return tkOnce('mut:' + p + ':' + JSON.stringify(body || {}), async () => { // the same change twice at once is sent once
    try { const j = await tkPost(p, body); if (j && j.task) tkMerge(j.task); if (ok) ok(j); await tkLoad(true); }
    catch (e) { if (tkGone(e)) { TK.open = ''; TK.det = null; await tkLoad(true); } toast(tkSaveErr(e)); tkDraw(); }
  });
}

/* ---------- drawing ---------- */
function tkCard(t) { const pr = t.priority;
  return `<button type="button" class="tk-card${TK.open === t.id ? ' sel' : ''}" data-id="${esc(t.id)}">
  <span class="tk-top"><span class="pill ${tkPc(pr)}">${esc(TKP[pr] || pr)}</span><span class="tk-due${tkOver(t) ? ' late' : ''}">${esc(tkDue(t))}</span></span>
  <span class="tk-t" data-noi18n>${esc(t.title)}</span>
  <span class="muted ell">${esc(t.project_name || '')}</span>
  ${t.items_total ? `<span class="tk-bar2"><i style="width:${Math.round(t.done_count / t.items_total * 100)}%"></i></span>` : ''}
  <span class="tk-f">${tkAvs(t.assignees)}<span class="tk-sp"></span>${t.items_total ? `<span class="muted">${esc(t.done_count)} of ${esc(t.items_total)} subtasks</span>` : ''}${t.comment_count ? `<span class="muted">${esc(t.comment_count)} ${t.comment_count === 1 ? 'comment' : 'comments'}</span>` : ''}</span>
  </button>`; }
const tkCols = () => TK.chip === 'done' ? ['done'] : TK.chip === 'waiting' ? ['waiting'] : ['mine', 'given', 'overdue'].includes(TK.chip) ? Object.keys(TKS).filter(s => s !== 'done') : Object.keys(TKS); // CT54
function tkBoard(L) { const cols = tkCols(); return `<div class="tk-board">` + cols.map(s => { const C = L.filter(t => t.status === s);
  return `<section class="tk-col"><h3><span>${esc(TKS[s])}</span><b>${C.length}</b></h3><div class="tk-cards">${C.map(tkCard).join('') || '<p class="muted tk-none">No tasks here</p>'}</div></section>`; }).join('') + `</div>`; }
function tkRows(L) { return L.length ? `<div class="tk-rows">` + L.map(t => `<button type="button" class="tk-row${TK.open === t.id ? ' sel' : ''}" data-id="${esc(t.id)}">
  <span class="pill ${tkPc(t.priority)}">${esc(TKP[t.priority] || t.priority)}</span><span class="tk-t ell" data-noi18n>${esc(t.title)}</span>
  <span class="muted ell">${esc(t.project_name || '')}</span><span class="pill p-ind">${esc(TKS[t.status] || t.status)}</span>
  <span class="tk-due${tkOver(t) ? ' late' : ''}">${esc(tkDue(t))}</span><span class="tk-f">${tkAvs(t.assignees)}</span></button>`).join('') + `</div>` : '<p class="muted tk-none">No tasks in this view.</p>'; }
function tkCal(L) { const m = TK.calM || tkToday().slice(0, 7), [y, mo] = m.split('-').map(Number), n = new Date(y, mo, 0).getDate(), lead = (new Date(y, mo - 1, 1).getDay() + 6) % 7;
  const by = {}; L.forEach(t => { if (t.due) (by[t.due] = by[t.due] || []).push(t); });
  let cells = ''; for (let i = 0; i < lead; i++) cells += '<span class="tk-day blank"></span>';
  for (let d = 1; d <= n; d++) { const k = y + '-' + pad(mo) + '-' + pad(d), c = (by[k] || []).length;
    cells += `<button type="button" class="tk-day${k === tkToday() ? ' today' : ''}${k === TK.calDay ? ' sel' : ''}" data-cal="${k}" aria-label="${esc(fD(k))}, ${c} tasks"><b>${d}</b><span class="tk-dots">${'<i></i>'.repeat(Math.min(3, c))}</span></button>`; }
  const day = TK.calDay ? by[TK.calDay] || [] : [], undated = L.filter(t => !t.due).length; // CT99: the calendar says how many tasks it cannot place
  return `<div class="tk-cal"><div class="tk-calh"><button type="button" data-cm="-1" aria-label="Previous month">‹</button><b>${esc(MON[mo - 1])} ${y}</b><button type="button" data-cm="1" aria-label="Next month">›</button></div>
  <div class="tk-grid">${TKWD.map(w => `<span class="tk-wd">${esc(w)}</span>`).join('')}${cells}</div>
  <div class="tk-dayl"><h4>${TK.calDay ? esc(fD(TK.calDay)) : 'Tap a day to see its tasks'}</h4>${day.length ? tkRows(day) : (TK.calDay ? '<p class="muted tk-none">No tasks on this day.</p>' : '')}</div>${undated ? `<p class="muted tk-none">${undated} task${undated > 1 ? 's' : ''} without a due date ${undated > 1 ? 'are' : 'is'} not on the calendar. See the List view.</p>` : ''}</div>`; }
function tkRail(C) {
  $('tkRail').innerHTML = `<h4>My views</h4>` +
    [['mine', 'My tasks', C.mine], ['given', 'Given by me', C.given], ['overdue', 'Overdue', C.overdue], ['done', 'Done', C.done]].map(([k, n, c]) =>
      `<button type="button" class="tk-it${TK.chip === k ? ' on' : ''}" data-ch="${k}"><span>${esc(n)}</span><b class="${k === 'overdue' && c ? 'neg' : ''}">${c}</b></button>`).join('') +
    `<h4>Projects</h4><button type="button" class="tk-it${!TK.proj ? ' on' : ''}" data-pj=""><span>All projects</span><b>${C.all}</b></button>` +
    TK.projects.map(p => `<button type="button" class="tk-it${TK.proj === p.id ? ' on' : ''}" data-pj="${esc(p.id)}"><span data-noi18n>${esc(p.name)}</span><b>${(TK.every || TK.all).filter(t => t.project_id === p.id && t.status !== 'done').length}</b></button>`).join('') +
    (canWrite ? `<button type="button" class="tk-add" id="tkNewProj">+ New project</button>` : '');
  $('tkProjSel').innerHTML = `<option value="">All projects</option>` + TK.projects.map(p => `<option value="${esc(p.id)}"${TK.proj === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('') + (canWrite ? '<option value="__new">+ New project…</option>' : '');
}
/* Do not disturb (owner, 26 Dec 2026): a per-person switch. It is kept on the person's own user record (ops field tkDnd, set
   only by POST tasks/dnd). While it is on, that person gets no Tasks pop-up or bell alert; the list and the overdue count still work.
   tkAlertOn(uid) is the check every Tasks alert must pass before it is shown or queued for that person. */
const tkDndOn = uid => { const o = typeof D === 'object' && D && D.ops && uid ? D.ops[uid] : null; return !!o && o.tkDnd === true; };
const tkAlertOn = uid => !!uid && !tkDndOn(uid);
function tkDndDraw() {
  const b = $('tkDnd'); if (!b) return;
  const on = tkDndOn(tkMe()); b.setAttribute('aria-checked', String(on)); b.classList.toggle('on', on);
}
async function tkDndSet(on) {
  const me = tkMe(); if (!me || !D.ops || !D.ops[me]) return;
  const prev = !!D.ops[me].tkDnd;
  D.ops[me] = { ...D.ops[me], tkDnd: on }; tkDndDraw(); // shown at once; put back if the server refuses
  try { await tkPost('dnd', { on }); toast(on ? 'Do not disturb is on for Tasks' : 'Do not disturb is off'); }
  catch (e) { D.ops[me] = { ...D.ops[me], tkDnd: prev }; tkDndDraw(); toast(tkErr(e)); }
}
function tkDraw() {
  if (TK.who && tkMe() && TK.who !== tkMe()) { // CT1: another person is signed in on this tab: the last person's tasks are not shown to them
    TK.all = []; TK.every = null; TK.list = []; TK.projects = []; TK.people = null; TK.peopleAt = 0; TK.det = null; TK.open = ''; TK.ready = false; TK.err = ''; TK.nw = null; TK.who = ''; TK.shown = ''; tkLoad(true); }
  if (tab !== 'tasks') return;
  const C = tkCounts(); tkRail(C);
  $('tkChips').innerHTML = TKCHIP.map(([k, n]) => `<button type="button" class="chip${TK.chip === k ? ' on' : ''}" data-ch="${k}" aria-pressed="${TK.chip === k}">${esc(n)}<span class="c">${C[k]}</span></button>`).join('');
  $('tkChips').classList.toggle('more', $('tkChips').scrollWidth > $('tkChips').clientWidth + 1); // the fade at the right edge when the filters scroll (phone and narrow desktop)
  $('tkSeg').innerHTML = TKVIEW.map(([k, n]) => `<button type="button" class="${TK.v === k ? 'on' : ''}" data-vw="${k}" aria-pressed="${TK.v === k}">${esc(n)}</button>`).join('');
  const vn = (TKVIEW.find(([k]) => k === TK.v) || [0, ''])[1]; // phone: the view button shows the current view and opens the view menu
  $('tkVBtn').innerHTML = TKVICO[TK.v] || TKVICO.board;
  $('tkVBtn').setAttribute('aria-label', 'View: ' + vn + '. Change view'); $('tkVBtn').setAttribute('aria-expanded', String(!!TK.vOpen));
  $('tkSBtn').setAttribute('aria-expanded', String(!!TK.sOpen));
  const bar = $('v-tasks').querySelector('.tk-bar'); bar.classList.toggle('s-open', !!TK.sOpen); bar.classList.toggle('v-open', !!TK.vOpen);
  const L = tkVis(), body = $('tkBody');
  if ($('tkNew')) $('tkNew').hidden = !canWrite; // CT98: a viewer does not see the new task button
  if (!TK.ready) body.innerHTML = '<p class="muted tk-none">Loading tasks…</p>';
  else if (TK.err && !TK.all.length) body.innerHTML = `<p class="err">${esc(TK.err)}</p>`;
  else if (!TK.all.length && TK.proj) body.innerHTML = `<p class="muted tk-none">No tasks in this project yet.</p>`; // CT99: a project with no task is not the first-run screen
  else if (!TK.all.length) body.innerHTML = `<div class="tk-empty card"><h3>No tasks yet</h3><p class="muted">${canWrite ? 'Make a task for someone with a title, a date and a person. It shows here on the board.' : 'No tasks have been made yet.'}</p>${canWrite ? '<button type="button" class="b-ind" data-new="1">+ New task</button>' : ''}</div>`;
  else body.innerHTML = (TK.cut ? '<p class="note">There are more than 2,000 tasks: the oldest are not shown or counted here. Choose a project, or delete finished tasks.</p>' : '') + (TK.err ? `<p class="err">${esc(TK.err)}</p>` + (TK.v === 'board' ? tkBoard(L) : TK.v === 'list' ? tkRows(L) : tkCal(L)) : TK.v === 'board' ? tkBoard(L) : TK.v === 'list' ? tkRows(L) : tkCal(L));
  const root = $('v-tasks'), open = !!TK.open;
  root.querySelector('.tk').classList.toggle('has-det', open);
  $('tkDet').hidden = !open;
  if (open && !TK.det) $('tkDet').innerHTML = '<p class="muted tk-none" role="status">Loading task…</p>'; // shown at once, the task comes after
  else if (open) { const keep = tkKeepDraft(); tkDetail(); tkRestoreDraft(keep); }
}
// CT41: the draft comment, the new checklist item and the focus are kept over a redraw of the same task
function tkKeepDraft() { const same = TK.shown === TK.det.task.id; return { id: TK.det.task.id, cm: same && $('tkCmT') ? $('tkCmT').value : '', it: same && $('tkNewItem') ? $('tkNewItem').value : '', focus: same && document.activeElement ? document.activeElement.id : '',
    dt: same && $('tkDT') ? $('tkDT').value : null, ds: same && $('tkDDesc') ? $('tkDDesc').value : null, dtm: same && $('tkDTm') ? $('tkDTm').value : null }; } // F07-005: the title, description and due time typed but not yet saved stay
const tkCmGrow = () => { const el = $('tkCmT'); if (!el) return; el.style.height = 'auto'; el.style.height = Math.min(160, el.scrollHeight + 2) + 'px'; };
function tkRestoreDraft(k) { TK.shown = k.id; if (k.cm && $('tkCmT')) { $('tkCmT').value = k.cm; tkCmGrow(); } if (k.it && $('tkNewItem')) $('tkNewItem').value = k.it;
  if (k.dt !== null && $('tkDT') && !$('tkDT').readOnly) $('tkDT').value = k.dt; if (k.ds !== null && $('tkDDesc') && !$('tkDDesc').readOnly) $('tkDDesc').value = k.ds; if (k.dtm !== null && $('tkDTm')) $('tkDTm').value = k.dtm; if (k.focus && $(k.focus) && $('tkDet').contains($(k.focus))) $(k.focus).focus(); }
function tkDetail() {
  const d = TK.det, t = d.task, me = tkMe(), ro = !canWrite, can = !ro && (admin || (t.by_uid && t.by_uid === me)), dis = can ? '' : ' disabled', done = // R114: a viewer reads only; a person the task is for changes the status, the checklist and comments (the server's rule)
    t.items_total ? Math.round(t.done_count / t.items_total * 100) : 0;
  const items = t.items || [];
  $('tkDet').innerHTML = `<div class="tk-dh"><button type="button" class="tk-back" id="tkBack">← Back</button><span class="tk-sp"></span><button type="button" class="tk-x" id="tkClose" aria-label="Close">✕</button></div>
  <input class="tk-title" id="tkDT" maxlength="200" value="${esc(t.title)}" aria-label="Title"${can ? '' : ' readonly'}>
  <p class="muted">${[t.project_name ? `<span data-noi18n>${esc(t.project_name)}</span>` : '', t.by_name ? `<span>by</span> <span data-noi18n>${esc(t.by_name)}</span>` : ''].filter(Boolean).join(' · ')}</p>${!ro && !can ? '<p class="note">Only the person who made this task, or an admin, can change it. You can change the status, tick the checklist and comment.</p>' : ''}
  <div class="sec">Status</div><div class="seg tk-seg" role="group" aria-label="Status">${Object.keys(TKS).map(s => `<button type="button" class="${t.status === s ? 'on' : ''}" data-st="${s}" aria-pressed="${t.status === s}"${ro ? ' disabled' : ''}>${esc(TKS[s])}</button>`).join('')}</div>
  <div class="sec">Assignees</div><div class="tk-fr">${(t.assignees || []).map(a => `<span class="tk-who">${tkAv(a)}<span data-noi18n>${esc(a.name)}</span>${can ? `<button type="button" data-rma="${esc(a.uid)}" aria-label="Remove ${esc(a.name)}">✕</button>` : ''}</span>`).join('')}${can ? '<button type="button" class="tk-btn" id="tkAddP">+ Add person</button>' : ''}</div>
  <div class="sec">Due</div><div class="tk-fr"><input type="date" id="tkDD" value="${esc(t.due || '')}" min="2020-01-01" max="2099-12-31" aria-label="Due date"${dis}><input type="time" id="tkDTm" value="${esc(t.due_time || '')}" aria-label="Due time"${dis}></div>
  <div class="sec">Priority</div><div class="seg tk-seg" role="group" aria-label="Priority">${Object.keys(TKP).map(p => `<button type="button" class="${t.priority === p ? 'on' : ''}" data-pr="${p}" aria-pressed="${t.priority === p}"${dis}>${esc(TKP[p])}</button>`).join('')}</div>
  <div class="sec">Project</div><select id="tkDP" aria-label="Project"${dis}><option value=""${!t.project_id ? ' selected' : ''}>No project</option>${TK.projects.map(p => `<option value="${esc(p.id)}"${p.id === t.project_id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}${t.project_id && !TK.projects.some(p => p.id === t.project_id) ? `<option value="${esc(t.project_id)}" selected>${esc(t.project_name || '')}</option>` : ''}</select>
  <div class="sec">Repeat</div><select id="tkDR" aria-label="Repeat"${dis}>${Object.keys(TKR).map(r => `<option value="${r}"${(t.repeat || 'never') === r ? ' selected' : ''}>${esc(TKR[r])}</option>`).join('')}</select>
  <div class="sec">Description</div><textarea id="tkDDesc" rows="3" maxlength="5000" aria-label="Description"${can ? '' : ' readonly'}>${esc(t.description || '')}</textarea>
  <div class="sec">Checklist <span class="muted">${esc(t.done_count || 0)} / ${esc(t.items_total || 0)}${t.items_total ? ' · ' + done + '%' : ''}</span></div>
  <ul class="tk-items">${items.map(i => `<li><label class="tk-cb"><input type="checkbox" data-it="${esc(i.id)}"${i.done ? ' checked' : ''}${ro ? ' disabled' : ''}><span class="${i.done ? 'done' : ''}" data-noi18n>${esc(i.text)}</span></label>${ro ? '' : `<button type="button" class="tk-x" data-ren="${esc(i.id)}" aria-label="Rename item">✎</button><button type="button" class="tk-x" data-rmi="${esc(i.id)}" aria-label="Remove item">✕</button>`}</li>`).join('')}</ul>
  ${ro ? '' : '<div class="tk-fr"><input id="tkNewItem" maxlength="200" placeholder="Add an item" aria-label="New checklist item"><button type="button" class="tk-btn" id="tkAddI">Add</button></div>'}
  <div class="sec">Comments</div><div class="tk-cm">${(d.comments || []).map(c => `<div class="tk-c"><b data-noi18n>${esc(c.name)}</b> <span class="muted">${esc(fDT(c.at))}</span>${!ro && (admin || c.uid === me) ? ` <button type="button" class="tk-cx" data-rmc="${esc(c.id)}">Delete</button>` : ''}<p data-noi18n>${esc(c.text)}</p></div>`).join('') || '<p class="muted">No comments yet.</p>'}</div>
  ${ro ? '' : `<div class="tk-fr"><textarea id="tkCmT" rows="1" maxlength="2000" placeholder="Write a comment" aria-label="Write a comment" title="Enter sends. Shift+Enter makes a new line."></textarea><button type="button" class="tk-btn" id="tkCmS">Send</button></div>`}
  <div class="sec">Activity</div>${d.activity_more ? '<p class="muted">Older activity is not shown: these are the newest 300 lines.</p>' : ''}<ul class="tk-act">${(d.activity || []).map(a => `<li><span data-noi18n>${esc(a.name)}</span> <span>${esc(a.what)}</span> <span class="muted">${esc(fDT(a.at))}</span></li>`).join('')}</ul>
  <div class="tk-foot">${t.source === 'chat' ? '<a href="#chat" class="tk-link">Open in chat</a>' : ''}<span class="tk-sp"></span>${can ? '<button type="button" class="b-red" id="tkDel">Delete</button>' : ''}</div>`;
}

/* ---------- people sheet (checkboxes, 44 px rows) ---------- */
async function tkPeople() { if (!TK.people || Date.now() - (TK.peopleAt || 0) > 60000) { const j = await tkGet('people'), me = tkMe(); TK.people = (j.people || []).map(p => ({ uid: p.id, name: p.name })).sort((a, b) => (b.uid === me) - (a.uid === me) || cmp(a.name, b.name)); /* R81: from Tasks itself, myself first */ TK.peopleAt = Date.now(); } return TK.people; } // CT42: read again after a minute
async function tkPplSheet(sel, cb) { let list; try { list = await tkPeople(); } catch (e) { return toast(tkErr(e)); }
  TK.pplList = list; TK.pplCb = cb; const on = new Set(sel.map(s => s.uid));
  $('tkPplList').innerHTML = list.length ? list.map(p => `<label class="tk-pr"><input type="checkbox" value="${esc(p.uid)}"${on.has(p.uid) ? ' checked' : ''}><span data-noi18n>${esc(p.name)}</span>${p.uid === tkMe() ? ' <span class="muted">(you)</span>' : ''}</label>`).join('')
    : '<p class="note">No users yet. An admin adds users in Admin Panel → Users & PIN.</p>';
  $('tkPplDlg').showModal(); }

/* ---------- speak to type (New task): the browser's own speech recognition; the button is hidden where the browser has none ---------- */
const TKM = { rec: null, el: null, btn: null };
const TKMLANG = ['gu-IN', 'hi-IN', 'en-IN'];
const tkMicApi = () => window.SpeechRecognition || window.webkitSpeechRecognition || null;
function tkMicLang() { let v = ''; try { v = localStorage.getItem('tkMicLang') || ''; } catch (e) { /* no storage: the default */ }
  if (TKMLANG.includes(v)) return v;
  let app = ''; try { app = JSON.parse(localStorage.getItem('erpLang') || '""') || ''; } catch (e) { app = ''; } // the app's language, when one was chosen on this device
  return app === 'hi' ? 'hi-IN' : app === 'en' ? 'en-IN' : 'gu-IN'; }
const tkMicMsg = m => { const e = $('tkNErr'); e.textContent = m; if (m && e.scrollIntoView) e.scrollIntoView({ block: 'center' }); }; // the form's own error line, brought into view on a phone
function tkMicUi(on) { const b = TKM.btn, el = TKM.el; if (b) { b.setAttribute('aria-pressed', on ? 'true' : 'false'); const l = on ? 'Stop listening' : b.dataset.lb || ''; b.setAttribute('aria-label', l); b.title = l; } if (el) el.classList.toggle('tk-lis', !!on); }
function tkMicDrop(rec) { rec.onresult = rec.onerror = rec.onend = null; if (TKM.rec === rec) { tkMicUi(false); if (TKM.el && TKM.onType) TKM.el.removeEventListener('input', TKM.onType); TKM.rec = TKM.el = TKM.btn = TKM.onType = null; } }
function tkMicStop(now) { const r = TKM.rec; if (!r) return; // now: at once, what is being heard is dropped; else the last words still arrive
  if (now) { tkMicDrop(r); try { r.abort(); } catch (e) { /* already stopped */ } } else { tkMicUi(false); try { r.stop(); } catch (e) { tkMicDrop(r); } } }
const TKMERR = { 'not-allowed': 'The microphone is not allowed. Allow it for this site in the browser settings, then try again.', 'service-not-allowed': 'The microphone is not allowed. Allow it for this site in the browser settings, then try again.',
  'audio-capture': 'No microphone was found.', network: 'Speaking needs the internet. Check the connection and try again.', 'no-speech': 'Nothing was heard. Press the microphone and speak again.',
  'language-not-supported': 'This browser cannot listen in this language. Choose another language.' };
function tkMicStart(btn) { const Api = tkMicApi(), el = $(btn.dataset.mic); if (!Api || !el) return;
  if (TKM.rec && TKM.btn === btn && btn.getAttribute('aria-pressed') === 'true') return tkMicStop(false); // the same button again stops it
  tkMicStop(true); tkMicMsg('');
  const rec = new Api(), max = el.maxLength > 0 ? el.maxLength : 5000;
  rec.lang = TKMLANG.includes($('tkMicLang').value) ? $('tkMicLang').value : tkMicLang(); rec.interimResults = true; rec.maxAlternatives = 1;
  rec.continuous = el.id === 'tkNDesc' && !/Android/i.test(navigator.userAgent); // long text keeps listening; Android Chrome repeats words in that mode, so it listens one sentence at a time there
  const a = el.selectionStart == null ? el.value.length : el.selectionStart, z = el.selectionEnd == null ? a : el.selectionEnd, v0 = el.value; // the spoken words go where the cursor is
  const head = v0.slice(0, a), tail = v0.slice(z); let mine = '';
  const put = txt => { txt = String(txt || '').replace(/\s+/g, ' ').trim(); const sp1 = txt && head && !/\s$/.test(head) ? ' ' : '', sp2 = txt && tail && !/^\s/.test(tail) ? ' ' : '';
    const room = Math.max(0, max - head.length - tail.length - sp1.length - sp2.length), full = txt.length > room; if (full) txt = txt.slice(0, room); // the field's length limit holds for spoken text too
    mine = head + (txt ? sp1 + txt + sp2 : '') + tail; el.value = mine; const c = head.length + (txt ? sp1.length + txt.length : 0); try { el.setSelectionRange(c, c); } catch (e) { /* not focused */ }
    el.dispatchEvent(new Event('input', { bubbles: true })); return full; };
  rec.onresult = ev => { let fin = '', mid = ''; for (let i = 0; i < ev.results.length; i++) { const r = ev.results[i], t = r[0] ? r[0].transcript : ''; if (r.isFinal) fin += (fin ? ' ' : '') + t; else mid += t; }
    if (put(fin + (fin && mid ? ' ' : '') + mid)) { tkMicMsg('This box is full: no more text fits.'); tkMicStop(false); } };
  rec.onerror = ev => { const c = ev && ev.error; if (c === 'aborted') return; tkMicMsg(TKMERR[c] || 'Speaking did not work. Try again, or type the text.'); };
  rec.onend = () => tkMicDrop(rec);
  const onType = () => { if (TKM.rec === rec && el.value !== mine) tkMicStop(true); }; // typing in the box ends listening and keeps what was typed
  TKM.rec = rec; TKM.el = el; TKM.btn = btn; TKM.onType = onType; el.addEventListener('input', onType); mine = v0;
  try { rec.start(); tkMicUi(true); } catch (e) { tkMicDrop(rec); tkMicMsg('Speaking did not work. Try again, or type the text.'); } }
function tkMicInit() { const has = !!tkMicApi(); for (const b of $('tkNewDlg').querySelectorAll('.tk-mic')) { b.hidden = !has; if (!b.dataset.lb) b.dataset.lb = b.getAttribute('aria-label'); } $('tkMicLangBox').hidden = !has; if (has) $('tkMicLang').value = tkMicLang(); }

/* ---------- new task ---------- */
const tkRid = () => 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12); // F10-003: the id of one save (a retry sends the same one)
function tkNewOpen() { TK.nw = { ass: [], items: [], pri: 'normal', rep: 'never', st: 'todo', rid: tkRid() }; $('tkNewForm').reset(); $('tkNErr').textContent = ''; tkMicInit(); tkNewDraw(); $('tkNewDlg').showModal(); $('tkNT').focus(); }
function tkNewDraw() { const n = TK.nw; if (!n) return;
  if ($('tkNRep') && $('tkNRep').value) n.rep = $('tkNRep').value; // CT69: a repeat chosen in the form is kept when the form is drawn again
  $('tkNAss').innerHTML = n.ass.map(a => `<span class="tk-chip">${tkAv(a)} ${esc(a.name)} <button type="button" data-nrma="${esc(a.uid)}" aria-label="Remove ${esc(a.name)}">✕</button></span>`).join('') || '<span class="muted">No one yet</span>';
  $('tkNPri').innerHTML = Object.keys(TKP).map(p => `<button type="button" class="${n.pri === p ? 'on' : ''}" data-npr="${p}" aria-pressed="${n.pri === p}">${esc(TKP[p])}</button>`).join('');
  $('tkNItems').innerHTML = n.items.map((x, i) => `<li><span>${esc(x)}</span><button type="button" class="tk-x" data-nrmi="${i}" aria-label="Remove item">✕</button></li>`).join('');
  $('tkNPj').innerHTML = `<option value="">No project</option>` + TK.projects.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join(''); $('tkNPj').value = n.proj || ''; // CT18: kept in the form's state
  $('tkNRep').innerHTML = Object.keys(TKR).map(r => `<option value="${r}">${esc(TKR[r])}</option>`).join(''); $('tkNRep').value = n.rep; }
async function tkNewSave(e) { e.preventDefault(); tkMicStop(true); const n = TK.nw, title = $('tkNT').value.trim();
  if (!title) { $('tkNErr').textContent = 'Enter a title for the task.'; return $('tkNT').focus(); }
  if (!$('tkND').value && $('tkNTm').value) { $('tkNErr').textContent = 'Set a due date to go with the time.'; return $('tkND').focus(); } // F07-008: the date is the field to fix
  const b = { title, assignees: n.ass.map(a => a.uid), due: $('tkND').value || '', due_time: $('tkNTm').value || '', priority: n.pri, status: n.st,
    project_id: $('tkNPj').value || '', repeat: $('tkNRep').value || 'never', description: $('tkNDesc').value.trim(), items: n.items.slice(), source: 'manual', rid: n.rid };
  const btn = $('tkNSave'); btn.disabled = true;
  try { const j = await tkPost('create', b); if (j && j.task) tkMerge(j.task); $('tkNewDlg').close(); toast('Task saved'); TK.nw = null; await tkLoad(true); }
  catch (x) { $('tkNErr').textContent = tkSaveErr(x); } finally { btn.disabled = false; } }

/* ---------- entry points and handlers ---------- */
VIEWS.tasks = () => { tkDndDraw(); if (!TK.ready && !TK.busy) tkLoad(); else tkDraw(); tkOpenHash(); };
// fix-chat-task-link: #tasks/<id> (the "Open in Tasks" button of a chat card) opens that item; the address is then made plain #tasks again
function tkOpenHash() { const h = /^#tasks\/([A-Za-z0-9_-]{20})$/.exec(location.hash); if (!h || tab !== 'tasks') return; history.replaceState(null, '', '#tasks'); if (TK.open !== h[1]) tkOpen(h[1]); }
function tkNewProject() { askName('New project name').then(async n => { n = String(n || '').replace(/\s+/g, ' ').trim(); if (!n) return;
  try { const j = await tkPost('project', { name: n }); if (j && j.project) { TK.proj = j.project.id; } toast(j && j.existed ? 'That project is already there' : 'Project added'); /* CT91: the same name made before is not called added again */ await tkLoad(true); } catch (e) { toast(tkErr(e)); } }); }
function tkDetOp(el) { /* detail changes: a single field each */
  const id = TK.open, t = TK.det && TK.det.task; if (!id || !t) return;
  if (el.id === 'tkDD') { const body = el.value ? { id, due: el.value } : { id, due: '', due_time: '' }; if (el.value && TK.pendTm && TK.pendTm.id === id) { body.due_time = TK.pendTm.tm; TK.pendTm = null; } return tkMut('update', body); } // CT55: a time typed before the date goes with the date of the same task only
  if (el.id === 'tkDTm') { if (!t.due && el.value) { TK.pendTm = { id, tm: el.value }; return toast('Set the due date: the time is kept until you do.'); } return tkMut('update', { id, due_time: el.value }); }
  if (el.dataset.ritem) { const v = el.value.trim(); if (!v) return tkDraw(); return tkMut('item', { id, item_id: el.dataset.ritem, text: v }); } // CT52: a checklist item renamed
  if (el.id === 'tkDP') return tkMut('update', { id, project_id: el.value });
  if (el.id === 'tkDR') return tkMut('update', { id, repeat: el.value });
  if (el.id === 'tkDT') { const v = el.value.trim(); if (!v) { el.value = t.title; return toast('Enter a title for the task.'); } if (v !== t.title) return tkMut('update', { id, title: v }); }
  if (el.id === 'tkDDesc') { if (el.value !== (t.description || '')) return tkMut('update', { id, description: el.value }); }
  if (el.dataset.it) return tkMut('item', { id, item_id: el.dataset.it, done: el.checked });
}
(function tkInit() {
  const root = $('v-tasks'); if (!root) return;
  root.addEventListener('click', e => {
    const t = e.target.closest('button,[data-id]'); if (!t) return;
    if (t.dataset.ch) { TK.chip = t.dataset.ch; tkDraw(); return tkLoad(true); } // the choice shows at once
    if (t.hasAttribute('data-pj')) { TK.proj = t.dataset.pj; tkDraw(); return tkLoad(true); }
    if (t.dataset.vw) { TK.v = t.dataset.vw; TK.vOpen = false; return tkDraw(); } // a view picked from the phone menu closes it
    if (t.id === 'tkVBtn') { TK.vOpen = !TK.vOpen; return tkDraw(); } // phone: the view menu
    if (t.id === 'tkSBtn') { TK.sOpen = true; tkDraw(); return $('tkQ').focus(); } // phone: search opens over the line
    if (t.id === 'tkSBack') { TK.sOpen = false; TK.q = ''; $('tkQ').value = ''; return tkDraw(); }
    if (t.id === 'tkSClr') { TK.q = ''; $('tkQ').value = ''; tkDraw(); return $('tkQ').focus(); }
    if (t.dataset.cm) { TK.calM = tkShiftM(TK.calM || tkToday().slice(0, 7), +t.dataset.cm); TK.calDay = ''; return tkDraw(); } // CT43
    if (t.dataset.cal) { TK.calDay = t.dataset.cal; return tkDraw(); }
    if (t.dataset.new) return tkNewOpen();
    if (t.id === 'tkNew') return tkNewOpen();
    if (t.id === 'tkNewProj') return tkNewProject();
    if (t.id === 'tkMenu') return openMenu();
    if (t.id === 'tkClose' || t.id === 'tkBack') { TK.open = ''; TK.det = null; return tkDraw(); }
    if (t.dataset.id) return tkOpen(t.dataset.id);
    if (t.dataset.st) return tkMut('status', { id: TK.open, status: t.dataset.st });
    if (t.dataset.pr) return tkMut('update', { id: TK.open, priority: t.dataset.pr });
    if (t.dataset.rma) { const T0 = TK.det.task; return tkMut('update', { id: TK.open, assignees: (T0.assignees || []).filter(a => a.uid !== t.dataset.rma).map(a => a.uid) }); }
    if (t.dataset.rmi) return tkMut('item', { id: TK.open, item_id: t.dataset.rmi, remove: true });
    if (t.dataset.ren) { const li = t.closest('li'), lb = li && li.querySelector('label'); if (!lb) return; const inp = document.createElement('input'); inp.type = 'text'; inp.maxLength = 200; inp.value = (lb.querySelector('span') || {}).textContent || ''; inp.dataset.ritem = t.dataset.ren; inp.setAttribute('aria-label', 'Item text'); lb.replaceWith(inp); inp.focus(); return; }
    if (t.id === 'tkAddP') { const cur = (TK.det.task.assignees || []).slice(); return tkPplSheet(cur, objs => tkMut('update', { id: TK.open, assignees: objs.map(o => o.uid) })); }
    if (t.id === 'tkAddI') { const v = $('tkNewItem').value.trim(); if (!v) return; return tkMut('item', { id: TK.open, text: v }, () => { const el = $('tkNewItem'); if (el && el.value.trim() === v) el.value = ''; }); }
    if (t.id === 'tkCmS') { const v = $('tkCmT').value.trim(); if (!v) return; return tkMut('comment', { id: TK.open, text: v }, () => { const el = $('tkCmT'); if (el && el.value.trim() === v) el.value = ''; }); }
    if (t.dataset.rmc) { if (!t.dataset.armed) { t.dataset.armed = '1'; t.textContent = 'Tap again to delete'; setTimeout(() => { if (t.isConnected) { delete t.dataset.armed; t.textContent = 'Delete'; } }, 4000); return; } return tkMut('comment-del', { id: TK.open, comment_id: t.dataset.rmc }); } // CT45
    if (t.id === 'tkDel') { if (!t.dataset.armed) { t.dataset.armed = '1'; t.textContent = 'Tap again to delete'; setTimeout(() => { if (t.isConnected) { delete t.dataset.armed; t.textContent = 'Delete'; } }, 4000); return; } // CT71: armed for 4 seconds only
      const id = TK.open; return tkOnce('del:' + id, () => tkPost('delete', { id }).then(async () => { TK.open = ''; TK.det = null; toast('Task deleted'); await tkLoad(true); }).catch(x => toast(tkErr(x)))); }
    /* new task form */
    if (t.dataset.mic) return tkMicStart(t);
    if (t.dataset.npr) { TK.nw.pri = t.dataset.npr; return tkNewDraw(); }
    if (t.dataset.nrma) { TK.nw.ass = TK.nw.ass.filter(a => a.uid !== t.dataset.nrma); return tkNewDraw(); }
    if (t.dataset.nrmi) { TK.nw.items.splice(+t.dataset.nrmi, 1); return tkNewDraw(); }
    if (t.id === 'tkNAddP') return tkPplSheet(TK.nw.ass, objs => { TK.nw.ass = objs; tkNewDraw(); });
    if (t.id === 'tkNAddI') { const v = $('tkNIt').value.trim(); if (v && TK.nw.items.length >= 50) { $('tkNErr').textContent = 'A task can have 50 checklist items at most.'; return; } if (v) { TK.nw.items.push(v); $('tkNIt').value = ''; tkNewDraw(); } return; }
  });
  root.addEventListener('change', e => { const el = e.target;
    if (el.id === 'tkProjSel') { if (el.value === '__new') { el.value = TK.proj || ''; return tkNewProject(); } TK.proj = el.value; return tkLoad(true); } // __new: the mobile way to make a project
    if (el.closest('#tkDet')) tkDetOp(el); });
  root.addEventListener('keydown', e => { if (e.key !== 'Enter' || e.isComposing) return; if (e.target.id === 'tkCmT') { if (e.shiftKey) return; e.preventDefault(); $('tkCmS').click(); } if (e.target.id === 'tkNewItem') { e.preventDefault(); $('tkAddI').click(); } if (e.target.id === 'tkNIt') { e.preventDefault(); $('tkNAddI').click(); } });
  root.addEventListener('input', e => { if (e.target.id === 'tkQ') { TK.q = e.target.value; tkDraw(); } if (e.target.id === 'tkCmT') tkCmGrow(); });
  root.addEventListener('keydown', e => { if (e.key !== 'Escape' || !(TK.vOpen || TK.sOpen)) return; e.preventDefault(); TK.vOpen = false; if (TK.sOpen) { TK.sOpen = false; TK.q = ''; } tkDraw(); }); // Escape closes the phone menu or search
  $('tkNewForm').addEventListener('submit', tkNewSave);
  $('tkNewDlg').addEventListener('change', e => { if (e.target.id === 'tkNPj' && TK.nw) TK.nw.proj = e.target.value; }); // CT18
  for (const id of ['tkNCancel', 'tkNCancelX']) $(id).onclick = () => { $('tkNewDlg').close(); TK.nw = null; };
  $('tkPplOk').onclick = () => { const uids = [...$('tkPplList').querySelectorAll('input:checked')].map(i => i.value); const objs = uids.map(u => TK.pplList.find(p => p.uid === u)).filter(Boolean); $('tkPplDlg').close(); if (TK.pplCb) TK.pplCb(objs); };
  $('tkPplCancel').onclick = () => $('tkPplDlg').close();
  { const L = $('tkPplList'), q = document.createElement('input'); q.type = 'search'; q.id = 'tkPplQ'; q.placeholder = 'Search people'; q.setAttribute('aria-label', 'Search people'); q.autocomplete = 'off'; L.before(q);  // CT102: a search box above the people
    q.addEventListener('input', () => { const s = q.value.trim().toLowerCase(); [...L.children].forEach(l => { l.hidden = !!s && !(l.textContent || '').toLowerCase().includes(s); }); });
    L.addEventListener('change', e => { if (e.target.checked && L.querySelectorAll('input:checked').length > 20) { e.target.checked = false; toast('A task can have 20 people at most.'); } }); } // CT102: the same 20 as the server
  $('tkDnd').addEventListener('click', () => tkDndSet(!tkDndOn(tkMe())));
  $('tkNewDlg').addEventListener('click', e => { if (e.target === $('tkNewDlg')) { $('tkNewDlg').close(); TK.nw = null; } });
  $('tkNewDlg').addEventListener('close', () => { tkMicStop(true); TK.nw = null; });
  $('tkNewDlg').addEventListener('change', e => { if (e.target.id !== 'tkMicLang') return; try { localStorage.setItem('tkMicLang', e.target.value); } catch (x) { /* kept for this visit only */ } tkMicStop(true); }); // the speaking language is remembered on this device // Escape closes it too: the draft is not kept
  $('tkPplDlg').addEventListener('click', e => { if (e.target === $('tkPplDlg')) $('tkPplDlg').close(); });
  addEventListener('hashchange', () => { if (tab === 'tasks' && TK.ready && Date.now() - (TK.at || 0) > 5000) tkLoad(true); tkOpenHash(); }); // F20-015: a visit within 5 seconds of the last load does not read everything again // CT93: the first visit is loaded by VIEWS.tasks, not twice
  setInterval(() => { if (tab === 'tasks' && !document.hidden && TK.ready && !TK.busy) tkLoad(true); }, 60000);
})();
