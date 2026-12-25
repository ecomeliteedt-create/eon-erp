/* ---------- Party picker: the party box in EDP challan and purchase rows, and the Parties screen (Settings menu) ----------
   The box shows at most 6 names that start with what is typed (a letter, a first word, a name). When the typed text is not in the list,
   the first line of the dropdown adds it: the admin adds it to the list of that row (sale for a challan, purchase for a purchase row).
   Anyone else is told to ask the admin. Typed text is still kept as typed, so nothing is refused.
   Loaded after party-core.js and before edp.js. */
const PTY = { el: null, kind: '', items: [], hi: 0, pop: null, edit: null, quiet: false };
// The names offered for a row: the list of its kind (sale or purchase, as the entry forms use it) and the general list.
const ptOptions = kind => partyNames([...(PICK[kind] ? [pickOpts(kind)] : []), SET().generalParties || []]);

function ptHide() { PTY.el = null; PTY.items = []; if (PTY.pop) PTY.pop.hidden = true; }
function ptPopInit() {
  const p = PTY.pop = document.createElement('div');
  p.id = 'ptPop'; p.className = 'ptpop'; p.setAttribute('role', 'listbox'); p.setAttribute('aria-label', 'Party suggestions'); p.hidden = true;
  // mousedown (not click) and no focus change: the box keeps its focus while a name is picked
  p.addEventListener('mousedown', e => { e.preventDefault(); const o = e.target.closest('[data-pi]'); if (o) ptPick(+o.dataset.pi); });
  document.body.appendChild(p);
}
function ptPlace() { // under the box, or above it when there is no room below
  const r = PTY.el.getBoundingClientRect(), p = PTY.pop, h = p.offsetHeight, w = Math.max(r.width, 240);
  p.style.minWidth = w + 'px';
  p.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  p.style.top = (r.bottom + h + 4 > innerHeight && r.top - h - 4 > 0 ? r.top - h - 4 : r.bottom + 2) + 'px';
}
function ptMark() { PTY.pop.querySelectorAll('[data-pi]').forEach(o => { const on = +o.dataset.pi === PTY.hi; o.classList.toggle('on', on); o.setAttribute('aria-selected', on); }); }
function ptDraw() {
  const el = PTY.el; if (!el || !el.isConnected) return ptHide();
  const L = PARTY_LISTS[PTY.kind], names = ptOptions(PTY.kind), typed = partyClean(el.value);
  const items = partySuggest(names, el.value).map(v => ({ v, add: false }));
  if (typed && !partyHas(names, typed)) items.push({ v: typed, add: true });
  if (!items.length) return ptHide();
  PTY.items = items; PTY.hi = Math.min(PTY.hi, items.length - 1);
  if (!PTY.pop) ptPopInit();
  PTY.pop.innerHTML = items.map((it, i) => `<div class="ptopt${it.add ? ' ptadd' : ''}${i === PTY.hi ? ' on' : ''}" role="option" aria-selected="${i === PTY.hi}" data-pi="${i}">${it.add ? esc(admin ? `＋ Add “${it.v}” as a ${L.label}` : `Ask the admin to add “${it.v}”`) : esc(it.v)}</div>`).join('');
  PTY.pop.hidden = false; ptPlace();
}
// A name picked from the list, or the typed name added to the list (admin only).
async function ptPick(i) {
  const it = PTY.items[i], el = PTY.el; if (!it || !el) return;
  if (!it.add) { el.value = it.v; ptHide(); PTY.quiet = true; el.dispatchEvent(new Event('input', { bubbles: true })); PTY.quiet = false; return; }
  const kind = PTY.kind, L = PARTY_LISTS[kind];
  if (!admin) return toast(`Ask the admin to add “${partyClean(it.v)}”.`);
  const r = partyAddTo(SET(), kind, it.v); if (r.err) return toast(r.err);
  try { await put('settings', 'main', r.data); logIt(`Added ${L.label.toLowerCase()} “${r.name}”`); } catch (x) { return toast(failMsg(x)); }
  toast(`“${r.name}” added to the ${L.plural} list`);
  if (el.isConnected) { el.value = r.name; ptHide(); PTY.quiet = true; el.dispatchEvent(new Event('input', { bubbles: true })); PTY.quiet = false; }
}

document.addEventListener('focusin', e => { const t = e.target; if (t && t.dataset && t.dataset.pkind) { PTY.el = t; PTY.kind = t.dataset.pkind; PTY.hi = 0; ptDraw(); } });
document.addEventListener('input', e => { const t = e.target; if (PTY.quiet || !t || !t.dataset || !t.dataset.pkind) return; PTY.el = t; PTY.kind = t.dataset.pkind; PTY.hi = 0; ptDraw(); });
document.addEventListener('focusout', e => { if (e.target === PTY.el) ptHide(); });
document.addEventListener('keydown', e => {
  if (!PTY.el || !PTY.pop || PTY.pop.hidden) return; const n = PTY.items.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); PTY.hi = (PTY.hi + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; ptMark(); }
  else if (e.key === 'Enter') { e.preventDefault(); ptPick(PTY.hi); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ptHide(); }
  else if (e.key === 'Tab') ptHide();
});
addEventListener('resize', () => { if (PTY.el) ptPlace(); });
addEventListener('scroll', () => { if (PTY.el && PTY.pop && !PTY.pop.hidden) ptPlace(); }, { passive: true });

/* ----- the Parties screen (Settings menu): add and rename; nothing is deleted here ----- */
const ptErr = m => { const el = $('ptErr'); if (el) el.textContent = m || ''; };
function ptDrawDlg() {
  const S = SET(), ed = !!admin;
  $('ptBody').innerHTML = `<h2>👥 Parties</h2>
    <p class="note">The names here are suggested in the EDP challan and purchase rows and in the entry forms. Pick a name from the list each time, so it is typed once. Renaming changes only this list: old entries keep the name they were saved with.</p>
    ${Object.keys(PARTY_LISTS).map(kind => { const L = PARTY_LISTS[kind], names = Array.isArray(S[L.key]) ? S[L.key] : [], lab = esc(L.label.toLowerCase());
      return `<section class="ptsec"><h3>${esc(L.plural)}</h3>
        <ul class="ptlist">${names.length ? names.map((n, i) => PTY.edit && PTY.edit.kind === kind && PTY.edit.i === i
          ? `<li><input data-pte maxlength="${PARTY_MAXLEN}" value="${esc(n)}" aria-label="New name for ${esc(n)}"><button type="button" class="xs b-ind" data-ptsave="${kind}|${i}">Save</button><button type="button" class="xs" data-ptcancel="1">Cancel</button></li>`
          : `<li><span>${esc(n)}</span>${ed ? `<button type="button" class="xs" data-ptren="${kind}|${i}" aria-label="Rename ${esc(n)}">Rename</button>` : ''}</li>`).join('') : '<li class="note">No names yet.</li>'}</ul>
        ${ed ? `<div class="row2 ptnew"><input data-ptnew="${kind}" maxlength="${PARTY_MAXLEN}" placeholder="New ${lab} name" aria-label="New ${lab} name"><button type="button" data-ptadd="${kind}">+ Add</button></div>` : ''}</section>`; }).join('')}
    ${ed ? '' : '<p class="note">Only the admin can add or change parties.</p>'}
    <p class="err" id="ptErr"></p>
    <div class="foot"><button type="button" id="ptClose">Close</button></div>`;
}
function ptOpen() { openSet(false); ptHide(); PTY.edit = null; ptDrawDlg(); $('ptDlg').showModal(); }
async function ptAddFromDlg(kind) {
  if (!admin) return ptErr('Only the admin can add parties.');
  const inp = $('ptBody').querySelector(`[data-ptnew="${kind}"]`), r = partyAddTo(SET(), kind, inp ? inp.value : '');
  if (r.err) return ptErr(r.err);
  try { await put('settings', 'main', r.data); logIt(`Added ${PARTY_LISTS[kind].label.toLowerCase()} “${r.name}”`); } catch (x) { return ptErr(failMsg(x)); }
  ptDrawDlg(); toast(`“${r.name}” added`);
  const again = $('ptBody').querySelector(`[data-ptnew="${kind}"]`); if (again) again.focus();
}
async function ptRenameSave(kind, i, raw) {
  if (!admin) return ptErr('Only the admin can change parties.');
  const r = partyRenameIn(SET(), kind, i, raw); if (r.err) return ptErr(r.err);
  try { await put('settings', 'main', r.data); logIt(`Renamed ${PARTY_LISTS[kind].label.toLowerCase()} to “${r.name}”`); } catch (x) { return ptErr(failMsg(x)); }
  PTY.edit = null; ptDrawDlg(); toast('Saved');
}
$('ptBtn').addEventListener('click', ptOpen);
$('ptDlg').addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.id === 'ptClose') return $('ptDlg').close();
  if (t.dataset.ptadd) return ptAddFromDlg(t.dataset.ptadd);
  if (t.dataset.ptren) { const [k, i] = t.dataset.ptren.split('|'); if (!admin) return ptErr('Only the admin can change parties.'); PTY.edit = { kind: k, i: +i }; return ptDrawDlg(); }
  if (t.hasAttribute('data-ptcancel')) { PTY.edit = null; return ptDrawDlg(); }
  if (t.dataset.ptsave) { const [k, i] = t.dataset.ptsave.split('|'); const inp = $('ptBody').querySelector('[data-pte]'); return ptRenameSave(k, +i, inp ? inp.value : ''); }
});
