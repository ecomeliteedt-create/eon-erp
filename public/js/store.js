/* ---------- Store: packaging material, tape, stationery and other things the shop uses ----------
   Kept apart from product stock. store = items, storemv = movements (add = bought, use = issued). */
const STG = ['Packaging', 'Tape & labels', 'Stationery', 'Cleaning', 'Other'];
const STF = { q: '', g: '', loc: '' };
// The rate a use was worth: the last purchase of that item on or before that day (not today's rate).
function stRateAt(m, L) { let best = null; Object.values(D.storemv || {}).forEach(x => { if (x.item !== m.item || x.type !== 'add' || !(+x.rate > 0)) return; /* by the date on the entry, not by when it was typed in: a bill entered later with an older date counts */ if ((x.date || '') <= (m.date || '') && (!best || (x.date || '') > (best.date || '') || ((x.date || '') === (best.date || '') && (x.at || 0) > (best.at || 0)))) best = x; }); return best ? +best.rate : stRate(D.store[m.item] || {}, L); }
function stLevels() {
  const L = {}, d30 = addDays(srvToday(), -30); // the server date: movements are dated with it
  Object.values(D.storemv || {}).forEach(m => { const o = L[m.item] || (L[m.item] = { qty: 0, last: null, used30: 0 });
    const q = +m.qty || 0; o.qty += m.type === 'use' ? -q : q;
    // batch 2 bug 62: the last purchase is the latest by its date (a back-dated one does not become the rate); the same day goes by entry time
    if (m.type === 'add' && (!o.last || String(m.date || '') > String(o.last.date || '') || (String(m.date || '') === String(o.last.date || '') && (m.at || 0) > (o.last.at || 0)))) o.last = m;
    // R194: the fallback rate is the latest priced buy, by its date and then the time it was entered; a zero rate is not a rate
    if (m.type === 'add' && +m.rate > 0 && (!o.priced || (m.date || '') > (o.priced.date || '') || ((m.date || '') === (o.priced.date || '') && (m.at || 0) > (o.priced.at || 0)))) o.priced = m;
    if (m.type === 'use' && (m.date || '') >= d30) o.used30 += q; });
  return L;
}
// The lowest end-of-day balance of an item at the end of a day and of every day after it (skip = a movement left out).
// A use dated in the past, or deleting an "Added" entry, must not push any of those days below 0.
function stLowFrom(item, date, skip) { const by = {}; let bal = 0, low = null;
  Object.values(D.storemv || {}).forEach(m => { if (m.item !== item || m.id === skip) return; const d = m.date || ''; by[d] = (by[d] || 0) + (m.type === 'use' ? -1 : 1) * (+m.qty || 0); });
  Object.keys(by).sort().forEach(d => { if (d > date && low === null) low = bal; bal += by[d]; if (d > date) low = Math.min(low, bal); });
  return low === null ? bal : low; }
const stRate = (it, L) => +((L[it.id] || {}).priced || {}).rate || +it.rate || 0;
VIEWS.store = () => {
  const L = stLevels(), items = Object.values(D.store || {}).filter(i => i.active !== false).sort((a, b) => cmp(a.name, b.name));
  const low = items.filter(i => (+i.min || 0) > 0 && (L[i.id] || { qty: 0 }).qty <= (+i.min || 0)); /* R194: an item with no alert level is not 'running low' at 0 */
  const m0 = srvToday().slice(0, 7), usedVal = Object.values(D.storemv || {}).filter(m => m.type === 'use' && (m.date || '').startsWith(m0)).reduce((a, m) => a + (+m.qty || 0) * stRateAt(m, L), 0);
  $('stKpi').innerHTML = `<div class="kpi card c-blu"><small>Items in store</small><b>${num(items.length)}</b><span>Packaging, tape, stationery…</span></div>
    <div class="kpi card c-amb"><small>Running low</small><b>${num(low.length)}</b><span>At or below alert level</span></div>
    <div class="kpi card c-grn"><small>Used this month</small><b>${seeMoney ? inr0(usedVal) : '—'}</b><span>At the rate bought before each use</span></div>`;
  const grps = [...new Set([...STG, ...items.map(i => i.grp).filter(Boolean)])];
  const locs = [...new Set(items.map(i => i.loc).filter(Boolean))].sort(cmp); if (STF.loc && !locs.includes(STF.loc)) STF.loc = '';
  $('stChips').innerHTML = ['', ...grps].map(g => `<button type="button" class="chip${STF.g === g ? ' on' : ''}" data-stg="${esc(g)}">${g ? esc(g) : 'All'}</button>`).join('')
    + (locs.length > 1 ? ` <select id="stLocF" class="auto" aria-label="Kept at"><option value="">All places</option>${locs.map(l => `<option value="${esc(l)}"${l === STF.loc ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>` : '');
  $('stGrpL').innerHTML = grps.map(g => `<option value="${esc(g)}">`).join('');
  const q = STF.q.trim().toLowerCase();
  const rows = items.filter(i => (!STF.g || i.grp === STF.g) && (!STF.loc || i.loc === STF.loc) && (!q || (i.name + ' ' + (i.grp || '') + ' ' + (i.loc || '')).toLowerCase().includes(q)));
  const mayAdd = canWrite && canS('store', 'a'), mayEdit = canWrite && canS('store', 'e');
  $('stAdd').hidden = $('stUse').hidden = $('stNew').hidden = !mayAdd;
  $('tStore').querySelector('thead').innerHTML = `<tr><th>Item</th><th>Group</th><th>Kept at</th><th class="n">In store</th><th class="n">Alert below</th><th class="n">Used (30 days)</th><th>Last bought</th><th><span class="sr">Actions</span></th></tr>`;
  $('tStore').querySelector('tbody').innerHTML = rows.map(i => { const o = L[i.id] || { qty: 0, used30: 0 }, isLow = o.qty <= (+i.min || 0), u = esc(i.unit || 'pcs');
    return `<tr${isLow ? ' class="stlow"' : ''}><td><b>${esc(i.name)}</b>${isLow ? ' <span class="stbad">LOW</span>' : ''}${i.note ? `<small class="small">${esc(i.note)}</small>` : ''}</td><td>${esc(i.grp || '')}</td><td>${esc(i.loc || '')}</td>
      <td class="n"><b>${num(o.qty)}</b> ${u}</td><td class="n">${num(i.min || 0)}</td><td class="n">${num(o.used30)}</td>
      <td>${o.last ? `${esc(fD(o.last.date)) /* dates as on the other screens */}${seeMoney && o.last.rate ? ' · ' + inr(o.last.rate) : ''}` : '<span class="note">—</span>'}</td>
      <td class="nowrap">${mayAdd ? `<button class="xs" data-stuse="${esc(i.id)}">− Use</button> <button class="xs" data-stadd="${esc(i.id)}">+ Add</button> ` : ''}${mayEdit ? `<button class="xs" data-stedit="${esc(i.id)}">Edit</button>` : ''} <button class="xs" data-sthis="${esc(i.id)}">History</button></td></tr>`; }).join('')
    || `<tr><td colspan="8" class="note">${items.length ? 'Nothing matches.' : 'No store items yet. Press “+ New item” to add packaging boxes, cello tape, pens, pencils…'}</td></tr>`;
  const mv = Object.values(D.storemv || {}).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 30);
  $('tStoreMv').querySelector('thead').innerHTML = `<tr><th>Date</th><th>Item</th><th>Type</th><th class="n">Qty</th><th>Note</th><th>By</th>${admin ? '<th><span class="sr">Actions</span></th>' : ''}</tr>`;
  $('tStoreMv').querySelector('tbody').innerHTML = mv.map(m => { const it = D.store[m.item] || { name: '(deleted item)' };
    return `<tr><td>${esc(fD(m.date))}</td><td>${esc(it.name)}</td><td>${m.type === 'use' ? '<span class="neg">Used / issued</span>' : '<span class="pos">Added / bought</span>'}</td><td class="n">${m.type === 'use' ? '−' : '+'}${num(m.qty)} ${esc(it.unit || 'pcs')}</td><td>${esc(m.note || '')}</td><td>${esc(stBy(m))}</td>${admin ? `<td><button class="xs b-red" data-stmvdel="${esc(m.id)}" title="Delete this wrong entry">✕</button></td>` : ''}</tr>`; }).join('')
    || '<tr><td colspan="6" class="note">No movements yet.</td></tr>';
  cardify($('tStore')); cardify($('tStoreMv')); /* v1211v */
};
function stItemDlg(id) {
  if (!canS('store', id ? 'e' : 'a')) return toast('You do not have permission for this.');
  const it = id ? D.store[id] : {}; $('stDlgT').textContent = id ? 'Edit store item' : 'New store item';
  $('stBody').innerHTML = `<div class="g2"><label>Item name<input id="stN" required maxlength="120" value="${esc(it.name || '')}" placeholder="Cello tape 2 inch"></label>
    <label>Group<input id="stG" list="stGrpL" maxlength="40" value="${esc(it.grp || '')}" placeholder="Packaging"></label>
    <label>Unit<input id="stU" list="stUnitL" maxlength="20" value="${esc(it.unit || 'pcs')}"></label>
    <label>Alert when stock is at or below<input id="stMin" type="number" min="0" max="1000000" inputmode="numeric" value="${esc(it.min ?? '')}" placeholder="10"></label>
    <label>Kept at (branch / rack)<input id="stL" list="dlFac" maxlength="40" value="${esc(it.loc || '')}" placeholder="EON"></label>
    ${seeMoney ? `<label>Usual rate ₹<input id="stR" type="number" min="0" step="0.01" value="${esc(it.rate ?? '')}"></label>` : ''}
    ${id ? '' : '<label>Opening stock<input id="stOpen" type="number" min="0" inputmode="numeric" placeholder="0"></label>'}
    <label>Note<input id="stNote" maxlength="200" value="${esc(it.note || '')}"></label></div>`;
  $('stDel').hidden = !(id && admin);
  $('stDlg').dataset.mode = 'item'; $('stDlg').dataset.id = id || ''; $('stErr').textContent = ''; $('stDlg').showModal(); $('stN').focus();
}
function stMvDlg(type, id) {
  if (!canS('store', 'a')) return toast('You do not have permission for this.');
  const items = Object.values(D.store || {}).filter(i => i.active !== false).sort((a, b) => cmp(a.name, b.name));
  if (!items.length) return toast('Add a store item first: click “+ New item”.');
  const L = stLevels();
  $('stDlgT').textContent = type === 'use' ? 'Use / issue from store' : 'Add stock to store (bought)';
  $('stBody').innerHTML = `<div class="g2"><label>Item<select id="stI">${items.map(i => `<option value="${esc(i.id)}"${i.id === id ? ' selected' : ''}>${esc(i.name)} — ${num((L[i.id] || { qty: 0 }).qty)} ${esc(i.unit || 'pcs')} in store</option>`).join('')}</select></label>
    <label>Quantity<input id="stQ" type="number" min="1" max="1000000" inputmode="numeric" required></label>
    <label>Date<input id="stD" type="date" value="${srvToday()}"></label>
    ${type === 'add' && seeMoney ? '<label>Rate ₹ (per unit)<input id="stR" type="number" min="0" step="0.01"></label>' : ''}
    <label class="full">${type === 'use' ? 'Used for / given to' : 'Bought from / bill no.'}<input id="stNote" maxlength="200"></label></div>`;
  const setRate = () => { const r = $('stR'); if (r && !r.value) { const it = D.store[$('stI').value]; r.value = stRate(it, L) || ''; } };
  $('stI').onchange = () => { if ($('stR')) $('stR').value = ''; setRate(); }; setRate();
  $('stDel').hidden = true; $('stDlg').dataset.mode = type; $('stDlg').dataset.id = ''; $('stErr').textContent = ''; $('stDlg').showModal(); $('stQ').focus();
}
function stHistory(id) {
  const it = D.store[id]; if (!it) return; let bal = 0;
  const mv = Object.values(D.storemv || {}).filter(m => m.item === id).sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.at || 0) - (b.at || 0))
    .map(m => { bal += (m.type === 'use' ? -1 : 1) * (+m.qty || 0); return { ...m, bal }; }).reverse();
  $('stDlgT').textContent = 'History — ' + it.name;
  $('stBody').innerHTML = `<div class="scroll" style="max-height:60vh" tabindex="0"><table><thead><tr><th>Date</th><th>Type</th><th class="n">Qty</th><th class="n">Balance</th><th>Note</th><th>By</th>${admin ? '<th><span class="sr">Actions</span></th>' : ''}</tr></thead><tbody>${mv.map(m => `<tr><td>${esc(fD(m.date))}</td><td>${m.type === 'use' ? 'Used' : 'Added'}</td><td class="n">${m.type === 'use' ? '−' : '+'}${num(m.qty)}</td><td class="n">${num(m.bal)}</td><td>${esc(m.note || '')}</td><td>${esc(stBy(m))}</td>${admin ? `<td><button type="button" class="xs b-red" data-stmvdel="${esc(m.id)}">✕</button></td>` : ''}</tr>`).join('') || `<tr><td colspan="${admin ? 7 : 6}" class="note">No movements yet.</td></tr>`}</tbody></table></div>${admin ? '<p class="note">Admin: ✕ deletes a wrong entry (the balance changes with it).</p>' : ''}`;
  $('stDel').hidden = true; $('stDlg').dataset.mode = 'view'; $('stErr').textContent = ''; $('stDlg').showModal();
}
let stBusy = false;
async function stSave() {
  const mode = $('stDlg').dataset.mode; if (mode === 'view') return $('stDlg').close();
  if (stBusy) return; const err = m => { $('stErr').textContent = m; };
  const who = (opNow() || {}).name || (typeof PROF !== 'undefined' && PROF[me] && PROF[me].name) || '';
  try {
    stBusy = true;
    if (mode === 'item') {
      const name = $('stN').value.trim(); { const nb = nameBad(name, 'Item name'); if (nb) return err(nb); }
      for (const [i, l, mx] of [['stG', 'Group', 40], ['stU', 'Unit', 20], ['stL', 'Kept at', 40]]) { const v = $(i).value; if (v.length > mx) return err(`${l} is too long (max ${mx} characters).`); if (/[<>]/.test(v)) return err(`${l} cannot contain < or >.`); } /* P149 */
      for (const [i, l, mx] of [['stMin', 'Alert level', 1e6], ['stR', 'Usual rate', 1e7], ['stOpen', 'Opening stock', 1e6]]) if ($(i) && +$(i).value > mx) return err(`${l} is too large (max ${mx}).`); /* P150 */
      const id = $('stDlg').dataset.id || uid('st'), old = D.store[id] || {};
      if (Object.values(D.store || {}).some(i => i.id !== id && i.active !== false && i.name.trim().toLowerCase() === name.toLowerCase())) return err('An item with this name already exists.');
      for (const [i, l] of [['stMin', 'Alert level'], ['stR', 'Usual rate'], ['stOpen', 'Opening stock']]) if ($(i) && $(i).value !== '' && !(+$(i).value >= 0)) return err(l + ' cannot be below 0.'); /* B52 */
      if ($('stOpen') && $('stOpen').value !== '' && !Number.isInteger(+$('stOpen').value)) return err('Opening stock must be a whole number (no decimals).'); /* T84: was rounded down silently */
      const doc = { ...strip(old), name, grp: $('stG').value.trim(), unit: $('stU').value.trim() || 'pcs', min: +$('stMin').value || 0, loc: $('stL').value.trim(), note: $('stNote').value.trim(), active: true, at: old.at || Date.now() };
      if ($('stR')) doc.rate = +$('stR').value || 0;
      const ops = [['store', id, doc]], op = $('stOpen') ? Math.floor(+$('stOpen').value || 0) : 0;
      if (op > 0) ops.push(['storemv', uid('sm'), { item: id, type: 'add', qty: op, rate: doc.rate || 0, date: srvToday(), note: 'Opening stock', by: me, byName: who, at: Date.now() }]);
      await putMany(ops); /* the item and its opening stock together */ logIt((old.name ? 'Store item changed: ' : 'Store item added: ') + name + (op > 0 ? ` (opening stock ${op})` : '')); /* R285: store changes reach the Activity Log */ toast(old.name ? 'Item updated.' : 'Item added to store.');
    } else {
      const rawQ = +$('stQ').value; if (!Number.isInteger(rawQ)) return err('Quantity must be a whole number (no decimals).'); /* T84: was rounded down silently */ const id = $('stI').value, qty = rawQ; if (!(qty > 0)) return err('Enter a quantity of 1 or more.'); if (qty > 1e6) return err('Quantity is too large (max 1000000).');
      const date = $('stD').value || srvToday();
      if (date > srvToday()) return err('The date cannot be in the future.'); if (SET().lockDate && date <= SET().lockDate) return err(`Entries up to ${fD(SET().lockDate)} are locked by the admin.`); if (!admin && +SET().backDays > 0 && date < addDays(srvToday(), -(+SET().backDays))) return err(`You can enter dates up to ${SET().backDays} day(s) back only.`); // T84
      if (mode === 'add' && $('stR') && +$('stR').value < 0) return err('Rate cannot be below 0.');
      if (mode === 'use') { const have = (stLevels()[id] || { qty: 0 }).qty; if (qty > have) return err(`Only ${num(have)} in store. Add the stock that was bought first, then record the use.`); // store stock never goes below 0
        const then = stLowFrom(id, date); if (qty > then) return err(`Only ${num(Math.max(0, then))} in store on ${fD(date)}. Choose a later date, or add the stock that was bought first.`); } // a use dated before the stock came
      const doc = { item: id, type: mode, qty, date, note: $('stNote').value.trim(), by: me, byName: who, at: Date.now() };
      if (mode === 'add') doc.rate = $('stR') ? +$('stR').value || 0 : 0;
      await put('storemv', uid('sm'), doc); logIt(`Store: ${mode === 'use' ? 'used' : 'added'} ${num(qty)} ${(D.store[id] || {}).name || 'item'}`); /* R285 */ toast(mode === 'use' ? 'Use recorded.' : 'Stock added.');
    }
    $('stDlg').close();
  } catch (e) { err(failMsg(e)); } finally { stBusy = false; }
}
$('stForm').addEventListener('submit', e => { e.preventDefault(); stSave(); });
$('stCancel').onclick = () => $('stDlg').close();
$('stDel').onclick = async () => { if (!admin) return toast('Only an admin can delete a store item.'); /* R285: not left to the hidden button */ const id = $('stDlg').dataset.id, it = D.store[id]; if (!it || !(await confirm2(`Delete “${it.name}” from the store?`, 'Its history is kept.', 'Delete'))) return;
  try { await put('store', id, { ...strip(it), active: false }); $('stDlg').close(); toast('Deleted store item'); } catch (e) { $('stErr').textContent = 'Could not delete: ' + (e.message || e); } };
$('stNew').onclick = () => stItemDlg(); $('stAdd').onclick = () => stMvDlg('add'); $('stUse').onclick = () => stMvDlg('use');
$('stQ0').oninput = e => { STF.q = e.target.value; VIEWS.store(); };
// Admin: delete a wrong store entry (from the list or from an item's history)
async function stMvDel(id) { const m = D.storemv[id]; if (!m || !admin) return; const it = D.store[m.item] || {};
  if (m.type !== 'use' && stLowFrom(m.item, m.date || '', id) < 0) return toast(`Cannot delete: stock from this entry is already used (${it.name || 'item'} would go below 0). Delete the use entries first.`); // was not checked
  if (!(await confirm2('Delete this store entry?', `${m.type === 'use' ? 'Used' : 'Added'} ${num(m.qty)} ${it.unit || 'pcs'} of ${it.name || 'item'} on ${fD(m.date)}. The store balance changes with it.`, 'Delete'))) return;
  try { await del('storemv', id); logIt(`Deleted a store entry: ${it.name || ''} ${m.type} ${m.qty}`); toast('Deleted store entry'); if ($('stDlg').open && $('stDlg').dataset.mode === 'view') stHistory(m.item); } catch (x) { toast(failMsg(x)); } }
document.addEventListener('click', e => { const b = e.target.closest('[data-stmvdel]'); if (b) stMvDel(b.dataset.stmvdel); });
$('v-store').addEventListener('change', e => { if (e.target.id === 'stLocF') { STF.loc = e.target.value; VIEWS.store(); } });
$('v-store').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.stg !== undefined) { STF.g = d.stg; VIEWS.store(); } else if (d.stuse) stMvDlg('use', d.stuse); else if (d.stadd) stMvDlg('add', d.stadd); else if (d.stedit) stItemDlg(d.stedit); else if (d.sthis) stHistory(d.sthis); });
/* v1211v: who made a store movement (older ones have no saved name) */
function stBy(m) { if (m.byName) return m.byName; const b = String(m.by || ''); return /^op:/.test(b) ? ((D.ops[b.slice(3)] || {}).name || (b === 'op:dev' ? 'Admin' : '—') /* was after the op: test, so it never ran */) : b ? (/@/.test(b) ? 'Owner' : b) : '—'; }
