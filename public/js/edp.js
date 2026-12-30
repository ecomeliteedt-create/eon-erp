/* ---------- EDP: Reporting ----------
   Two daily paper forms, filled on screen. One record per form and date in the 'edp' collection:
     mc-YYYY-MM-DD  Morning Check   { kind:'mc', date, ticks:[keys], qty:{key:number}, extra:[{item,size,qty}], notes, photos:[1..6] }
     dr-YYYY-MM-DD  Daily Report    { kind:'dr', date, rows:[{ch,job,party,fab,fus,prn,fresh,total}], purchase:[{party,type,details,qty}],
                                      ticks:[keys], times:{start,heat,end}, notes, photos:[1..6] }
   Photos are 'att' records named edp-<record id>-<1..6> (fetched when shown, like a challan's bill photo).
   Right: 'edp' (v = view, a = add a new day, e = change a saved day); an admin deletes. The server checks the same.
   A saved morning check (mc) is view-only for everyone but an admin, who can correct it; the server refuses a change from anyone but an admin.
   Loaded after returns.js. */
const EDP_MC = [
  ['c1', 'Check the printing room is clean. If not, clean the room.'],
  ['c2', 'Check the fusing room is clean. If not, clean the room.'],
  ['c3', 'What will be printed today? Put the job card photo in the group line by line and explain it to the operator.'],
  ['c4', 'What will be in fusing today? Put the job card photo in the group line by line and explain it to the operator.'],
  ['c5', 'Inventory check'],
  ['c6', 'If the inventory is low, place an order.'],
  ['c7', 'Which fabric is used in today\'s program? If it is not available, order the fabric.'],
  ['c8', 'Send the job card photo for the whole day\'s fusing planning in the group and explain it to the fusing operator.'],
  ['c9', 'Clear the previous day\'s pending deliveries and make the delivery challan.'],
  ['c10', 'If any delivery challan is pending, make it.'],
  ['c11', 'If any bill is pending, make it.'],
  ['c12', 'Share every delivery challan in the party\'s group.'],
  ['c13', 'Talk with the designer at 11 o\'clock to submit their samples by 12 o\'clock. Then print the samples, do the fusing and deliver them to the designer.']];
// Inventory check (inside point 5): [tick key, name, number boxes [key, label], extra sizes allowed under this name]
const EDP_INV = [
  ['i_butter', 'Butter paper', [['butter_60', '60"'], ['butter_40', '40"'], ['butter_5', '5"']], 'butter'],
  ['i_ptape', 'Paper tape'], ['i_tissue', 'Tissue'], ['i_btape', 'Brown tape'],
  ['i_white', 'White paper', [['white_58', '58"'], ['white_54', '54"'], ['white_38', '38"']], 'white'],
  ['i_grando', 'Ink GRANDO', [['grando_c', 'C'], ['grando_m', 'M'], ['grando_y', 'Y'], ['grando_k', 'K']]],
  ['i_printdot', 'Ink PRINTDOT', [['printdot_c', 'C'], ['printdot_m', 'M'], ['printdot_y', 'Y'], ['printdot_k', 'K']]]];
const EDP_CL = [
  ['k1', 'Fusing report submitted in the group'], ['k2', 'Fabric inward report sent in the group'], ['k3', 'Machine production report in the group'],
  ['k4', 'Planning taken for next day delivery'], ['k5', 'Planning taken for next day fusing'], ['k6', 'Planning taken for next day printing'],
  ['k7', 'Dustbin cleaned'], ['k8', 'Entry photo added in the group']];
const EDP_ROW = [['ch', 'Ch. no.', 40], ['job', 'Job card no.', 40], ['party', 'Party', 80], ['fab', 'Fabric wastage'], ['fus', 'Fusing wastage'], ['prn', 'Printing wastage'], ['tw', 'Total wastage'], ['fresh', 'Fresh mtr'], ['total', 'Total mtr']];
const EDP_PUR = [['party', 'Party', 80], ['type', 'Type', 60], ['details', 'Details', 200], ['qty', 'Qty']];
const EDP_NUM = ['fab', 'fus', 'prn', 'fresh', 'total'], EDP_TIMES = [['start', 'Fusing start time'], ['heat', 'Heating time'], ['end', 'Fusing end time']];
const EDP_KIND = { mc: 'Morning Check', dr: 'Daily Report' }, EDP_MAXROWS = 100, EDP_MAXPH = 6, EDP_MAXX = 20;
const EDP_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const EDP = { seg: 'mc', date: '', W: null, sig: '', ph: {}, lim: 60 };

const edpDayOf = d => EDP_DAYS[pd(d).getDay()] || '';
const edpWho = id => { const s = String(id || ''); return !s ? '' : s === 'op:dev' ? 'Admin' : /^op:/.test(s) ? ((D.ops[s.slice(3)] || {}).name || 'User') : nameOf(s); };
const edpTicks = (d, list) => { const t = new Set((d && d.ticks) || []); return list.filter(([k]) => t.has(k)).length; };
const edpProg = d => d.kind === 'mc' ? [edpTicks(d, EDP_MC), EDP_MC.length] : [edpTicks(d, EDP_CL), EDP_CL.length];
// A number box: '' = empty (null), a number 0 or more, or NaN when the text is not a number.
const edpN = v => { const s = String(v ?? '').trim().replace(/,/g, ''); if (!s) return null; const n = Number(s); return Number.isFinite(n) && n >= 0 && n <= 1e9 ? n : NaN; };
const edpF = n => String(Math.round((+n || 0) * 100) / 100);
const edpRowEmpty = (r, keys) => keys.every(k => String(r[k] ?? '').trim() === '');
const edpBlank = kind => kind === 'mc' ? { ticks: [], qty: {}, extra: [], notes: '', photos: [] } : { rows: [{}], purchase: [{}], ticks: [], times: {}, notes: '', photos: [] };

/* ----- unsaved changes are kept on this device (a weak signal or a closed tab does not lose the typing) ----- */
const edpDrafts = () => lsGet('erpEdpDraft', {});
function edpDraftSave(W) { const m = edpDrafts(); m[W.key] = { base: W.base, d: W.d, t: Date.now() }; Object.keys(m).sort((a, b) => m[b].t - m[a].t).slice(8).forEach(k => delete m[k]); lsSet('erpEdpDraft', m); }
function edpDraftDrop(key) { const m = edpDrafts(); if (m[key]) { delete m[key]; lsSet('erpEdpDraft', m); } }
let edpDT; const edpTouch = () => { const W = EDP.W; if (!W) return; W.dirty = true; clearTimeout(edpDT); edpDT = setTimeout(() => { if (EDP.W === W && W.dirty) edpDraftSave(W); }, 300); const b = $('edpSave'); if (b && !W.saving) b.textContent = 'Save'; const s = $('edpState'); if (s) s.textContent = 'Not saved yet: press Save'; };

// The working copy of one form: the saved record (or a blank form), or the unsaved changes kept on this device.
function edpLoad(kind, date, saved) {
  const key = kind + '-' + date, base = saved ? saved._at || 0 : 0, W = { key, kind, date, base, isNew: !saved, dirty: false, saving: false, restored: false, add: {} };
  const d = saved ? JSON.parse(JSON.stringify(saved)) : edpBlank(kind);
  W.d = { ...edpBlank(kind), ...d };
  const dr = edpDrafts()[key];
  if (dr && dr.d && (dr.base || 0) === base && !(saved && kind === 'mc')) { const kept = W.d.photos || []; W.lostPh = (dr.d.photos || []).filter(n => !kept.includes(n)).length; /* F14-007: photos added but never saved are not in the draft: say how many */ W.d = { ...edpBlank(kind), ...dr.d, photos: (dr.d.photos || []).filter(n => kept.includes(n)) }; W.dirty = true; W.restored = true; }
  else if (dr) edpDraftDrop(key);
  if (kind === 'dr') { if (!Array.isArray(W.d.rows) || !W.d.rows.length) W.d.rows = [{}]; if (!Array.isArray(W.d.purchase) || !W.d.purchase.length) W.d.purchase = [{}]; W.d.times = W.d.times || {}; }
  else { W.d.qty = W.d.qty || {}; W.d.extra = Array.isArray(W.d.extra) ? W.d.extra : []; }
  W.d.ticks = Array.isArray(W.d.ticks) ? W.d.ticks : []; W.d.photos = Array.isArray(W.d.photos) ? W.d.photos : [];
  return W;
}
// The record to save, from the working copy: empty rows left out, number boxes as numbers. Returns { doc } or { err }.
function edpClean(W) {
  const d = W.d, doc = { kind: W.kind, date: W.date, ticks: [...new Set(d.ticks)], notes: String(d.notes || '').trim(), photos: d.photos.slice().sort((a, b) => a - b) };
  if (doc.notes.length > 1000) return { err: 'Notes are too long (1,000 letters at most).' };
  if (W.kind === 'mc') {
    doc.qty = {}; for (const [k, v] of Object.entries(d.qty)) { const n = edpN(v); if (Number.isNaN(n)) return { err: 'Stock numbers must be numbers, 0 or more.' }; if (n != null) doc.qty[k] = n; }
    doc.extra = [];
    for (const x of d.extra) { const size = String(x.size || '').trim(), n = edpN(x.qty); if (!size && n == null) continue;
      if (!size) return { err: 'Enter the size for the extra size you added.' }; if (Number.isNaN(n)) return { err: 'Stock numbers must be numbers, 0 or more.' };
      doc.extra.push({ item: x.item === 'butter' ? 'butter' : 'white', size, qty: n }); }
    if (doc.extra.length > EDP_MAXX) return { err: `${EDP_MAXX} extra sizes at most.` }; /* R281: the same cap as the Add button */
  } else {
    doc.rows = [];
    for (const r of d.rows) { edpRowTotal(r); if (edpRowEmpty(r, ['ch', 'job', 'party', ...EDP_NUM])) continue; const o = { ch: String(r.ch || '').trim(), job: String(r.job || '').trim(), party: String(r.party || '').trim() };
      for (const k of EDP_NUM) { const n = edpN(r[k]); if (Number.isNaN(n)) return { err: `Delivery challan row ${doc.rows.length + 1}: metres must be numbers, 0 or more.` }; o[k] = n; }
      doc.rows.push(o); }
    doc.purchase = [];
    for (const r of d.purchase) { if (edpRowEmpty(r, ['party', 'type', 'details', 'qty'])) continue; const n = edpN(r.qty); if (Number.isNaN(n)) return { err: `Purchase row ${doc.purchase.length + 1}: quantity must be a number, 0 or more.` };
      doc.purchase.push({ party: String(r.party || '').trim(), type: String(r.type || '').trim(), details: String(r.details || '').trim(), qty: n }); }
    doc.times = {}; for (const [k, l] of EDP_TIMES) { const tv = String(d.times[k] || ''); if (tv && !/^([01]\d|2[0-3]):[0-5]\d$/.test(tv)) return { err: `${l}: enter a time from 00:00 to 23:59.` }; /* R281: 99:99 is not a time */ if (tv) doc.times[k] = tv; }
  }
  return { doc };
}

/* ----- photos ----- */
const edpPhId = (key, n) => 'edp-' + key + '-' + n;
function edpPhoto(W, n) { // the saved photo in place n (asked once, then remembered until the report is saved again)
  if (W.add[n]) return Promise.resolve(W.add[n]);
  const ck = edpPhId(W.key, n) + '@' + W.base;
  return EDP.ph[ck] || (EDP.ph[ck] = getDoc('att', edpPhId(W.key, n)).then(a => (a && safeImg(a.img)) || '').catch(() => { delete EDP.ph[ck]; return ''; }));
}
function edpDrawPhotos() {
  const W = EDP.W, box = $('edpPhotos'); if (!W || !box) return; const ed = edpCanEdit(W), list = W.d.photos.slice().sort((a, b) => a - b);
  box.innerHTML = list.map(n => `<span class="edpth" data-ph="${n}"><button type="button" class="edpthb" data-phv="${n}" aria-label="Open photo ${n}">…</button>${ed ? `<button type="button" class="edpthx" data-phx="${n}" aria-label="Remove photo ${n}">×</button>` : ''}</span>`).join('')
    + (ed && list.length < EDP_MAXPH ? `<label class="edpadd"><span>+ Add photo</span><input type="file" id="edpFile" accept="image/*" multiple></label>` : '')
    + (!list.length && !ed ? '<p class="note">No photos.</p>' : '');
  list.forEach(n => edpPhoto(W, n).then(img => { const b = box.querySelector(`[data-phv="${n}"]`); if (!b || EDP.W !== W) return; if (img) b.innerHTML = `<img src="${img}" alt="Photo ${n}">`; else b.textContent = 'No photo'; }));
  $('edpPhN').textContent = `${list.length} of ${EDP_MAXPH}`;
}
async function edpAddPhotos(files) {
  const W = EDP.W; if (!W) return; let skipped = 0;
  for (const f of files) {
    const free = Array.from({ length: EDP_MAXPH }, (_, i) => i + 1).find(n => !W.d.photos.includes(n)); if (!free) { skipped++; continue; }
    try { const d = await imgToData(f, 1400, 1400, .7); if (EDP.W !== W) return; if (d.length > 700000 || !safeImg(d)) { toast('Photo is too large. Try a smaller photo.'); continue; } W.add[free] = d; W.d.photos.push(free); }
    catch (e) { toast('Could not read this photo.'); }
  }
  if (skipped) toast(`A report can have ${EDP_MAXPH} photos at most.`);
  edpTouch(); edpDrawPhotos();
}

/* ----- the forms ----- */
const edpCanEdit = W => canWrite && canS('edp', W.isNew ? 'a' : 'e') && !(W.kind === 'mc' && !W.isNew && !admin); // a saved morning check is view-only for everyone but an admin, who may correct it (the server rule: EDP_MC_LOCKED)
const edpDis = W => edpCanEdit(W) ? '' : ' disabled';
const edpTick = (W, k, html, cls = '') => `<label class="edpck ${cls}"><input type="checkbox" data-tick="${k}"${W.d.ticks.includes(k) ? ' checked' : ''}${edpDis(W)}><span>${html}</span></label>`;
const edpNumIn = (attr, v, label, W) => `<input ${attr} inputmode="decimal" autocomplete="off" maxlength="12" value="${esc(v ?? '')}" aria-label="${esc(label)}"${edpDis(W)}>`;
function edpExtraHtml(W, x, i) { return `<span class="edpx" data-xi="${i}"><input data-xf="size" maxlength="20" autocomplete="off" placeholder="Size" value="${esc(x.size ?? '')}" aria-label="Extra size"${edpDis(W)}>${edpNumIn('data-xf="qty" placeholder="Qty"', x.qty, 'Extra size quantity', W)}${edpCanEdit(W) ? '<button type="button" class="xs" data-xdel aria-label="Remove this size">×</button>' : ''}</span>`; }
function edpMcHtml(W) {
  const inv = EDP_INV.map(([k, name, nums, xk]) => `<div class="edpsub">${edpTick(W, k, esc(name), 'sm')}${nums ? `<div class="edpnums" ${xk ? `data-xbox="${xk}"` : ''}>${nums.map(([q, l]) => `<label class="edpnum"><span>${esc(l)}</span>${edpNumIn(`data-qty="${q}"`, W.d.qty[q], name + ' ' + l, W)}</label>`).join('')}${xk ? W.d.extra.map((x, i) => x.item === xk ? edpExtraHtml(W, x, i) : '').join('') + (edpCanEdit(W) ? `<button type="button" class="xs" data-xadd="${xk}">+ Size</button>` : '') : ''}</div>` : ''}</div>`).join('');
  return `<div class="edplist">${EDP_MC.map(([k, t], i) => `<div class="edpitem">${edpTick(W, k, `<b class="edpno">${i + 1}</b>${esc(t)}`)}${k === 'c5' ? `<div class="edpinv">${inv}</div>` : ''}</div>`).join('')}</div>`;
}
function edpRowHtml(W, r, i) { const ed = edpCanEdit(W);
  return `<div class="edprow" data-ri="${i}"><b class="edpsr">${i + 1}</b>${EDP_ROW.map(([k, l, max]) => k === 'tw' || k === 'total' ? `<label><span>${l}</span><output data-${k === 'tw' ? 'tw' : 'tot'}>0</output></label>`
    : `<label${k === 'party' ? ' class="w"' : ''}><span>${l}</span>${max ? `<input data-rf="${k}"${k === 'party' ? ' data-pkind="cus" aria-autocomplete="list"' : ''} maxlength="${max}" autocomplete="off" value="${esc(r[k] ?? '')}" aria-label="${l}"${edpDis(W)}>` : edpNumIn(`data-rf="${k}"`, r[k], l, W)}</label>`).join('')}${ed ? '<button type="button" class="xs edpdel" data-rdel aria-label="Remove this row">×</button>' : '<i></i>'}</div>`; }
function edpPurHtml(W, r, i) { const ed = edpCanEdit(W);
  return `<div class="edprow pur" data-pi="${i}"><b class="edpsr">${i + 1}</b>${EDP_PUR.map(([k, l, max]) => `<label${k === 'details' ? ' class="w"' : ''}><span>${l}</span>${max ? `<input data-pf="${k}"${k === 'party' ? ' data-pkind="ven" aria-autocomplete="list"' : ''} maxlength="${max}" autocomplete="off" value="${esc(r[k] ?? '')}" aria-label="${l}"${edpDis(W)}>` : edpNumIn(`data-pf="${k}"`, r[k], l, W)}</label>`).join('')}${ed ? '<button type="button" class="xs edpdel" data-pdel aria-label="Remove this row">×</button>' : '<i></i>'}</div>`; }
function edpDrHtml(W) { const ed = edpCanEdit(W);
  return `<h4 class="edph">Delivery challan</h4>
    <div class="edprows" id="edpRows"><div class="edprow edphead"><b>Sr</b>${EDP_ROW.map(([, l]) => `<b>${l}</b>`).join('')}<i></i></div>${W.d.rows.map((r, i) => edpRowHtml(W, r, i)).join('')}
    <div class="edprow edptot" id="edpTot"></div></div>
    ${ed ? '<button type="button" id="edpRowAdd">+ Add row</button>' : ''}
    <h4 class="edph">Purchase</h4>
    <div class="edprows" id="edpPur"><div class="edprow pur edphead"><b>Sr</b>${EDP_PUR.map(([, l]) => `<b>${l}</b>`).join('')}<i></i></div>${W.d.purchase.map((r, i) => edpPurHtml(W, r, i)).join('')}</div>
    ${ed ? '<button type="button" id="edpPurAdd">+ Add row</button>' : ''}
    <h4 class="edph">Closing check list</h4>
    <div class="edplist two">${EDP_CL.map(([k, t]) => `<div class="edpitem">${edpTick(W, k, esc(t))}</div>`).join('')}</div>
    <h4 class="edph">Fusing times</h4>
    <div class="edptimes">${EDP_TIMES.map(([k, l]) => `<label>${l}<input type="time" data-tm="${k}" value="${esc(W.d.times[k] || '')}"${edpDis(W)}></label>`).join('')}</div>`;
}
// Total mtr of a row = fresh + the three wastages (worked out, never typed). Empty while the row has no metres.
function edpRowTotal(r) { const v = k => { const n = edpN(r[k]); return n && !Number.isNaN(n) ? n : 0; }; r.total = ['fab', 'fus', 'prn', 'fresh'].some(k => String(r[k] ?? '').trim() !== '') ? edpF(v('fab') + v('fus') + v('prn') + v('fresh')) : ''; }
// Row totals and the TOTAL line of the delivery challan table (worked out, never typed).
function edpSums() {
  const W = EDP.W; if (!W || W.kind !== 'dr' || !$('edpRows')) return; const T = { fab: 0, fus: 0, prn: 0, tw: 0, fresh: 0, total: 0 };
  W.d.rows.forEach((r, i) => { edpRowTotal(r); const v = k => { const n = edpN(r[k]); return n && !Number.isNaN(n) ? n : 0; }, tw = v('fab') + v('fus') + v('prn');
    EDP_NUM.forEach(k => T[k] += v(k)); T.tw += tw; const o = $('edpRows').querySelector(`[data-ri="${i}"] [data-tw]`); if (o) o.textContent = edpF(tw); const ot = $('edpRows').querySelector(`[data-ri="${i}"] [data-tot]`); if (ot) ot.textContent = edpF(v('total')); });
  $('edpTot').innerHTML = `<b class="edpsr"></b><b class="edptl">TOTAL</b>${EDP_ROW.slice(3).map(([k, l]) => `<label><span>${l}</span><output>${edpF(T[k])}</output></label>`).join('')}<i></i>`;
}
function edpProgDraw() { const W = EDP.W, el = $('edpProg'); if (!W || !el) return; const [a, b] = edpProg({ kind: W.kind, ticks: W.d.ticks }); el.textContent = `${a}/${b} ticked`; el.className = 'chip ' + (a === b ? 'edpdone' : 'edppart'); }
function edpDraw() {
  const W = EDP.W, ed = edpCanEdit(W), saved = D.edp[W.key], body = $('edpBody'); ptHide(); // the party suggestions belong to the form on screen
  const st = W.dirty ? 'Not saved yet: press Save' : saved ? `Saved by ${esc(edpWho(saved.editedBy || saved.by))}${saved._at ? ' · ' + esc(fDT(saved._at)) : ''}` : 'Not filled yet';
  if (W.isNew && !ed) { body.dataset.k = W.key; body.innerHTML = `<div class="card pad"><h3>${EDP_KIND[W.kind]} · ${esc(fD(W.date))}</h3><p class="note">No ${EDP_KIND[W.kind].toLowerCase()} is saved for this date.</p></div>`; return; }
  body.dataset.k = W.key;
  body.innerHTML = `<div class="card pad edpform">
    <div class="head2"><div><h3>${EDP_KIND[W.kind]} · ${esc(fD(W.date))} <small class="note">${edpDayOf(W.date)}</small></h3><p class="note" id="edpState">${st}</p></div><span class="chip" id="edpProg"></span></div>
    <p class="edpwarn" id="edpWarn" hidden></p>
    <p class="edpwarn" id="edpLost"${W.lostPh ? '' : ' hidden'}>${W.lostPh ? esc(W.lostPh + ' photo(s) not saved: attach them again.') : ''}</p>
    ${!ed ? `<p class="edpwarn ro">${W.kind === 'mc' && !W.isNew ? 'This morning check is saved. It can only be viewed.' : 'You can see this report but you cannot change it.'}</p>` : ''}
    ${W.kind === 'mc' ? edpMcHtml(W) : edpDrHtml(W)}
    <h4 class="edph">Notes</h4>
    <textarea id="edpNotes" rows="3" maxlength="1000" placeholder="Anything else to note (optional)" aria-label="Notes"${edpDis(W)}>${esc(W.d.notes || '')}</textarea>
    <h4 class="edph">Photos <small class="note" id="edpPhN"></small></h4>
    <p class="note">Photo of the paper sheet, the entry or the job card (optional).</p>
    <div class="edpphotos" id="edpPhotos"></div>
    <div class="edpbar"><button type="button" id="edpPrint">Print</button>${admin && !W.isNew ? '<button type="button" id="edpDel" class="edpdanger">Delete</button>' : ''}${ed ? `<button type="button" class="b-ind big" id="edpSave">${W.dirty || W.isNew ? 'Save' : 'Saved ✓'}</button>` : ''}</div>
  </div>`;
  if (W.restored) { W.restored = false; edpWarn('Changes you did not save were put back. Press Save to keep them.', true); }
  edpSums(); edpProgDraw(); edpDrawPhotos();
}
function edpWarn(msg, drop) { const el = $('edpWarn'); if (!el) return; el.hidden = !msg; el.innerHTML = msg ? esc(msg) + (drop ? ' <button type="button" class="xs" id="edpDrop">Drop my changes</button>' : '') : ''; }

/* ----- history: every saved day, newest first ----- */
function edpHist() {
  const by = {}; Object.values(D.edp || {}).forEach(d => { if (d && EDP_KIND[d.kind] && d.date) (by[d.date] = by[d.date] || {})[d.kind] = d; });
  const dates = Object.keys(by).sort().reverse(), cell = (d, kind, date) => { if (!d) return `<button type="button" class="edphb none" data-open="${kind}|${date}">Not filled</button>`;
    const [a, b] = edpProg(d), extra = kind === 'dr' ? ` · ${(d.rows || []).length} challan${(d.rows || []).length === 1 ? '' : 's'}` : '', ph = (d.photos || []).length;
    return `<button type="button" class="edphb" data-open="${kind}|${date}"><span class="chip ${a === b ? 'edpdone' : 'edppart'}">${a}/${b}</span><small>${esc(edpWho(d.editedBy || d.by))}${extra}${ph ? ` · ${ph} photo${ph === 1 ? '' : 's'}` : ''}</small></button>`; };
  $('edpBody').dataset.k = 'hist';
  $('edpBody').innerHTML = `<div class="card pad"><div class="head2"><div><h3>History</h3><p class="note">${num(dates.length)} day${dates.length === 1 ? '' : 's'} with a report. Tap a report to open it.</p></div></div>
    ${dates.length ? `<div class="edphist"><div class="edphr edphead"><b>Date</b><b>Morning Check</b><b>Daily Report</b></div>${dates.slice(0, EDP.lim).map(dt => `<div class="edphr"><div><b>${esc(fD(dt))}</b><small>${edpDayOf(dt)}</small></div>${cell(by[dt].mc, 'mc', dt)}${cell(by[dt].dr, 'dr', dt)}</div>`).join('')}</div>${dates.length > EDP.lim ? '<button type="button" id="edpMore">Show older days</button>' : ''}` : '<p class="note">No reports saved yet.</p>'}</div>`;
}

VIEWS.edp = () => {
  if (!EDP.date) EDP.date = srvToday();
  $('edpSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.edp === EDP.seg));
  $('edpDateBox').hidden = EDP.seg === 'hist';
  if (EDP.seg === 'hist') { EDP.W = null; EDP.sig = ''; return edpHist(); }
  if ($('edpDate').value !== EDP.date) $('edpDate').value = EDP.date; $('edpDay').textContent = edpDayOf(EDP.date);
  const key = EDP.seg + '-' + EDP.date, saved = D.edp[key], at = saved ? saved._at || 0 : 0, W = EDP.W;
  const sig = key + '|' + (saved ? at || 'x' : 'new') + '|' + (canWrite ? 1 : 0) + (canS('edp', 'a') ? 'a' : '') + (canS('edp', 'e') ? 'e' : '') + (admin ? 'A' : '');
  if (W && W.key === key && $('edpBody').dataset.k === key) {
    if (EDP.sig === sig) return; // nothing new: the form on screen stays as it is (typing is not lost)
    if (W.dirty || W.saving) { EDP.sig = sig; if (!W.saving && at !== W.base) edpWarn('This report was changed on another device. Your save may be refused.', true); return; }
  }
  EDP.W = edpLoad(EDP.seg, EDP.date, saved); EDP.sig = sig; edpDraw();
};

async function edpSave() {
  const W = EDP.W; if (!W || W.saving || !edpCanEdit(W)) return;
  const c = edpClean(W); if (c.err) return toast(c.err);
  if (W.kind === 'dr' && c.doc.rows.length > EDP_MAXROWS) return toast(`A report can have ${EDP_MAXROWS} delivery challan rows at most.`);
  const b = $('edpSave'); W.saving = true; if (b) { b.disabled = true; b.textContent = 'Saving…'; }
  const doc = W.base ? { ...c.doc, _at: W.base } : c.doc, adds = Object.entries(W.add).filter(([n]) => c.doc.photos.includes(+n));
  try {
    if (local) { for (const [n, img] of adds) await putAtt(edpPhId(W.key, n), { img, at: Date.now() }); await put('edp', W.key, c.doc); } /* R281: the photos first, then the report that points to them */
    else await putMany([...adds.map(([n, img]) => ['att', edpPhId(W.key, n), { img, at: Date.now() }]), ['edp', W.key, doc]]); // the report and its new photos go together: all saved, or none
  } catch (e) { W.saving = false; if (b && b.isConnected) { b.disabled = false; b.textContent = 'Save'; } return toast(failMsg(e)); }
  edpDraftDrop(W.key); clearTimeout(edpDT); W.dirty = false; W.saving = false;
  if (W.kind === 'mc' && !(D.edp || {})[W.key]) (D.edp = D.edp || {})[W.key] = { ...c.doc, _at: Date.now() }; // shown view-only at once, even before the saved copy comes back
  { const at = (D.edp[W.key] || {})._at || 0; adds.forEach(([n, img]) => { EDP.ph[edpPhId(W.key, n) + '@' + at] = Promise.resolve(img); }); } // photos just sent are shown without asking the server again
  logIt(`Saved EDP ${EDP_KIND[W.kind].toLowerCase()} for ${fD(W.date)}`);
  toast(`${EDP_KIND[W.kind]} saved`);
  if (EDP.W === W) { EDP.sig = ''; EDP.W = null; renderTab(); }
}
async function edpDelete() {
  const W = EDP.W; if (!W || !admin || W.isNew) return;
  if (!(await confirm2(`Delete the ${EDP_KIND[W.kind].toLowerCase()} of ${fD(W.date)}?`, 'Its photos and their copies are deleted too. This cannot be undone.', 'Delete'))) return; /* R290/R287: the app's own dialog, not the browser's */
  try { if (local) { await del('edp', W.key); W.d.photos.forEach(n => putAtt(edpPhId(W.key, n), null).catch(() => {})); }
    else await putMany([['edp', W.key, null]].concat([1, 2, 3, 4, 5, 6].map(n => ['att', edpPhId(W.key, n), null]))); /* R191: the photos in the cloud are deleted with the report */ } catch (e) { return toast(failMsg(e)); }
  edpDraftDrop(W.key); logIt(`Deleted EDP ${EDP_KIND[W.kind].toLowerCase()} for ${fD(W.date)}`); toast('Deleted'); EDP.W = null; EDP.sig = ''; renderTab();
}

/* ----- print: the form as a plain page (Print or Save as PDF) ----- */
function edpPrint() {
  const W = EDP.W; if (!W) return; const c = edpClean(W); if (c.err) return toast(c.err); const d = c.doc, t = new Set(d.ticks), box = k => `<span class="bx">${t.has(k) ? '&#10003;' : ''}</span>`, nv = v => v == null ? '' : edpF(v);
  let body;
  if (W.kind === 'mc') {
    const inv = EDP_INV.map(([k, name, nums, xk]) => `<div class="sub">${box(k)} ${esc(name)}${nums ? ': ' + nums.map(([q, l]) => `${esc(l)} <u>${nv(d.qty[q])}</u>`).join(' &nbsp; ') : ''}${xk ? d.extra.filter(x => x.item === xk).map(x => ` &nbsp; ${esc(x.size)} <u>${nv(x.qty)}</u>`).join('') : ''}</div>`).join('');
    body = EDP_MC.map(([k, tx], i) => `<div class="it">${box(k)} <span>${i + 1}. ${esc(tx)}${k === 'c5' ? inv : ''}</span></div>`).join('');
  } else {
    const sum = k => d.rows.reduce((a, r) => a + (k === 'tw' ? (r.fab || 0) + (r.fus || 0) + (r.prn || 0) : r[k] || 0), 0);
    body = `<h2>Delivery challan</h2><table><thead><tr><th>Sr</th>${EDP_ROW.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>${d.rows.map((r, i) => `<tr><td>${i + 1}</td>${EDP_ROW.map(([k]) => `<td>${k === 'tw' ? edpF((r.fab || 0) + (r.fus || 0) + (r.prn || 0)) : typeof r[k] === 'number' ? nv(r[k]) : esc(r[k] ?? '')}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${EDP_ROW.length + 1}">No rows</td></tr>`}
      <tr class="tot"><td colspan="4">TOTAL</td>${EDP_ROW.slice(3).map(([k]) => `<td>${edpF(sum(k))}</td>`).join('')}</tr></tbody></table>
      <h2>Purchase</h2><table><thead><tr><th>Sr</th>${EDP_PUR.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>${d.purchase.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.party)}</td><td>${esc(r.type)}</td><td>${esc(r.details)}</td><td>${nv(r.qty)}</td></tr>`).join('') || '<tr><td colspan="5">No rows</td></tr>'}</tbody></table>
      <h2>Closing check list</h2>${EDP_CL.map(([k, tx]) => `<div class="it">${box(k)} <span>${esc(tx)}</span></div>`).join('')}
      <p class="tm">${EDP_TIMES.map(([k, l]) => `${l}: <u>${esc(d.times[k] || '')}</u>`).join(' &nbsp;&nbsp; ')}</p>`;
  }
  const saved = D.edp[W.key], title = `${EDP_KIND[W.kind]} ${W.date}`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:A4 portrait;margin:12mm}body{font:13px system-ui,sans-serif;color:#111}h1{font-size:19px;margin:0 0 4px}h2{font-size:14px;margin:14px 0 4px}p{margin:3px 0}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{overflow-wrap:anywhere}th,td{border:1px solid #999;padding:4px 6px;text-align:left;font-size:12px}th{background:#eee;-webkit-print-color-adjust:exact;print-color-adjust:exact}tr.tot td{font-weight:700}.it{display:flex;gap:8px;margin:7px 0;align-items:flex-start}.sub{margin:5px 0 5px 4px}.bx{display:inline-grid;place-items:center;width:16px;height:16px;border:1.5px solid #333;font-size:13px;line-height:1;flex:none;vertical-align:middle}u{display:inline-block;min-width:34px;text-align:center}.tm{margin-top:12px;font-weight:600}</style></head><body>
    <h1>${EDP_KIND[W.kind]}</h1><p>Date: <b>${esc(fD(W.date))}</b> &nbsp; Day: <b>${edpDayOf(W.date)}</b>${saved ? ` &nbsp; Saved by: ${esc(edpWho(saved.editedBy || saved.by))}` : ''}</p>
    ${body}${d.notes ? `<h2>Notes</h2><p>${esc(d.notes).replace(/\n/g, '<br>')}</p>` : ''}</body></html>`;
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups for this site to print.');
  w.document.open(); w.document.write(html); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch (e) {} }, 400);
}

/* ----- typing and taps ----- */
function edpGo(seg, date) { if (EDP.W && EDP.W.dirty) { clearTimeout(edpDT); edpDraftSave(EDP.W); } if (seg) EDP.seg = seg; if (date) EDP.date = date; EDP.W = null; EDP.sig = ''; renderTab(); window.scrollTo(0, 0); }
$('edpSeg').onclick = e => { const b = e.target.closest('[data-edp]'); if (b && b.dataset.edp !== EDP.seg) edpGo(b.dataset.edp); };
$('edpDate').onchange = () => { const v = $('edpDate').value; if (/^\d{4}-\d\d-\d\d$/.test(v) && v !== EDP.date) edpGo(null, v); else $('edpDate').value = EDP.date; };
$('edpPrev').onclick = () => edpGo(null, addDays(EDP.date, -1));
$('edpNext').onclick = () => edpGo(null, addDays(EDP.date, 1));
$('edpPhX').onclick = () => $('edpPhDlg').close();
$('edpPhDlg').addEventListener('click', e => { if (e.target === $('edpPhDlg')) $('edpPhDlg').close(); });
$('edpBody').addEventListener('input', e => {
  const W = EDP.W, el = e.target; if (!W || !edpCanEdit(W) || el.type === 'file') return; const ds = el.dataset;
  if (el.type === 'checkbox' && ds.tick) { const s = new Set(W.d.ticks); el.checked ? s.add(ds.tick) : s.delete(ds.tick); W.d.ticks = [...s]; edpProgDraw(); }
  else if (ds.qty) W.d.qty[ds.qty] = el.value;
  else if (ds.xf) { const x = W.d.extra[+el.closest('[data-xi]').dataset.xi]; if (x) x[ds.xf] = el.value; }
  else if (ds.rf) { const i = +el.closest('[data-ri]').dataset.ri; (W.d.rows[i] = W.d.rows[i] || {})[ds.rf] = el.value; if (EDP_NUM.includes(ds.rf)) edpSums(); }
  else if (ds.pf) { const i = +el.closest('[data-pi]').dataset.pi; (W.d.purchase[i] = W.d.purchase[i] || {})[ds.pf] = el.value; }
  else if (ds.tm) W.d.times[ds.tm] = el.value;
  else if (el.id === 'edpNotes') W.d.notes = el.value;
  else return;
  if (el.inputMode === 'decimal') el.setAttribute('aria-invalid', Number.isNaN(edpN(el.value)) ? 'true' : 'false');
  edpTouch();
});
$('edpBody').addEventListener('change', e => { if (e.target.id === 'edpFile') { const f = [...e.target.files]; e.target.value = ''; if (f.length) edpAddPhotos(f); } });
// After a row or an extra size is added or removed the list is drawn again from the working copy (what was typed is in it).
function edpRedraw(focusSel) { const y = window.scrollY; edpDraw(); window.scrollTo(0, y); if (EDP.W.dirty) { const b = $('edpSave'); if (b) b.textContent = 'Save'; } if (focusSel) { const el = $('edpBody').querySelector(focusSel); if (el) el.focus({ preventScroll: false }); } }
$('edpBody').addEventListener('click', async e => {
  const t = e.target, W = EDP.W;
  const op = t.closest('[data-open]'); if (op) { const [k, d] = op.dataset.open.split('|'); return edpGo(k, d); }
  if (t.id === 'edpMore') { EDP.lim += 60; return edpHist(); }
  if (!W) return;
  if (t.id === 'edpSave') return edpSave();
  if (t.id === 'edpPrint') return edpPrint();
  if (t.id === 'edpDel') return edpDelete();
  if (t.id === 'edpDrop') { edpDraftDrop(W.key); EDP.W = null; EDP.sig = ''; return renderTab(); }
  const pv = t.closest('[data-phv]'); if (pv) { const img = await edpPhoto(W, +pv.dataset.phv); if (img) { $('edpPhImg').src = img; $('edpPhDlg').showModal(); } return; }
  if (!edpCanEdit(W)) return;
  const px = t.closest('[data-phx]'); if (px) { const n = +px.dataset.phx; W.d.photos = W.d.photos.filter(x => x !== n); delete W.add[n]; edpTouch(); return edpDrawPhotos(); }
  if (t.id === 'edpRowAdd') { if (W.d.rows.length >= EDP_MAXROWS) return toast(`${EDP_MAXROWS} rows at most.`); W.d.rows.push({}); edpTouch(); return edpRedraw(`#edpRows [data-ri="${W.d.rows.length - 1}"] input`); }
  if (t.id === 'edpPurAdd') { if (W.d.purchase.length >= EDP_MAXROWS) return toast(`${EDP_MAXROWS} rows at most.`); W.d.purchase.push({}); edpTouch(); return edpRedraw(`#edpPur [data-pi="${W.d.purchase.length - 1}"] input`); }
  const rd = t.closest('[data-rdel]'); if (rd) { const i = +rd.closest('[data-ri]').dataset.ri; if (!edpRowEmpty(W.d.rows[i] || {}, ['ch', 'job', 'party', ...EDP_NUM]) && !confirm(`Remove row ${i + 1}?`)) return; W.d.rows.splice(i, 1); if (!W.d.rows.length) W.d.rows.push({}); edpTouch(); return edpRedraw(); }
  const pdl = t.closest('[data-pdel]'); if (pdl) { const i = +pdl.closest('[data-pi]').dataset.pi; if (!edpRowEmpty(W.d.purchase[i] || {}, ['party', 'type', 'details', 'qty']) && !confirm(`Remove row ${i + 1}?`)) return; W.d.purchase.splice(i, 1); if (!W.d.purchase.length) W.d.purchase.push({}); edpTouch(); return edpRedraw(); }
  const xa = t.closest('[data-xadd]'); if (xa) { if (W.d.extra.length >= EDP_MAXX) return toast(`${EDP_MAXX} extra sizes at most.`); W.d.extra.push({ item: xa.dataset.xadd, size: '', qty: '' }); edpTouch(); return edpRedraw(`[data-xi="${W.d.extra.length - 1}"] input`); }
  const xd = t.closest('[data-xdel]'); if (xd) { W.d.extra.splice(+xd.closest('[data-xi]').dataset.xi, 1); edpTouch(); return edpRedraw(); }
});
// Leaving the page with changes that are not saved: they are kept on this device first.
addEventListener('pagehide', () => { if (EDP.W && EDP.W.dirty) edpDraftSave(EDP.W); });
/* phone: the EDP link sits in the bottom bar only for a user with few other screens there (an EDP-only user); everyone else uses More */
if (typeof MN_IC === 'object') MN_IC.edp = '📝';
// phone: which bottom bar buttons show (EDP and Yamuna Ji included) is decided in mobile.js
