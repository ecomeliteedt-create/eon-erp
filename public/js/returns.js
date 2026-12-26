/* ---------- Returns: parcels that come back from the selling channels ----------
   One record per parcel (returns): AWB, channel, RTO or customer return, condition, and its claim if the piece is damaged or wrong.
   With a piece ID or SKU, a good piece goes back into stock and a damaged one into Damaged, through a normal sales-return entry (r.txn). */
const RT_CH = ['Myntra', 'Shopdeck', 'Flipkart', 'Meesho', 'Other'];
const RT_TYPE = { cr: 'Customer return', rto: 'RTO', wrong: 'Wrong RTO' }, RT_COND = { good: 'Good', worn: 'Worn or tried', dmg: 'Damaged', wrong: 'Wrong item' };
const RT_CLAIM = { raise: 'To raise', wait: 'Waiting', paid: 'Paid', rej: 'Rejected' };
const RT = { seg: 'scan', type: 'cr', ch: '', cond: 'good', rf: '', rt: '', q: '', fch: '', ftype: '', fcond: '', from: '', to: '', claim: 'open', lim: 200, pk: {}, rb: {} };
// Which channel an AWB belongs to, from how it starts (Myntra MYS…, Flipkart FMP…, Meesho couriers VL… / SF…; plain numbers are Shopdeck couriers).
function rtChOf(awb) { const a = String(awb).toUpperCase(); return /^MYS/.test(a) ? 'Myntra' : /^FMP/.test(a) ? 'Flipkart' : /^(VL|SF|R\d+FPL)/.test(a) || /FPL$/.test(a) ? 'Meesho' : /^\d{8,}$/.test(a) ? 'Shopdeck' : ''; }
const rtAll = () => Object.values(D.returns || {});
const rtChip = (t, c) => `<span class="chip rt-${c}">${esc(t)}</span>`;
const rtCondChip = r => rtChip(RT_COND[r.cond] || r.cond, r.cond === 'good' ? 'grn' : r.cond === 'worn' ? 'amb' : 'red');
const rtClaimChip = r => r.claim ? rtChip(RT_CLAIM[r.claim] || r.claim, r.claim === 'paid' ? 'grn' : r.claim === 'rej' ? 'mut' : r.claim === 'wait' ? 'amb' : 'red') : '<span class="note">—</span>';
const rtBy = r => r.byName || (/^op:/.test(String(r.by || '')) ? ((D.ops[String(r.by).slice(3)] || {}).name || '') : '');
const rtPanelKey = () => 'erpRtPanel:' + srvToday();

// The stock entry (sales return) that put this parcel's piece back, if it is still there.
// If the link (r.txn) was not saved (connection lost after the stock entry), the entry is found by its note, so the piece is not added twice.
const rtByNote = () => { if (!V._rtN) { V._rtN = {}; V.txns.forEach(t => { if (t.type === 'sret' && (live(t) || t.status === 'pending') && /^Return parcel /.test(t.note || '')) V._rtN[t.note] = t; }); } return V._rtN; };
const rtTxn = r => { const t = (r.txn && D.txns[r.txn]) || (!r.txn && r.awb && rtByNote()['Return parcel ' + r.awb]); return t && t.type === 'sret' && (live(t) || t.status === 'pending') ? t : null; };
function rtStockTxt(r) { const t = rtTxn(r); if (!t && r.type === 'wrong') return 'Held · send back to courier'; if (!t && r.cond === 'worn') return 'Waiting for repacking'; if (!t) return r.cond === 'wrong' ? 'Not added' : r.cond === 'dmg' ? 'Not added · claim due' : 'Not added';
  if (t.status === 'pending') return 'Waiting for approval'; const l = (t.lines || [])[0] || {}; return l.loc === DMG ? 'In Damaged' + (r.claim === 'raise' ? ' · claim due' : '') : 'Back in ' + l.loc; }
const rtFacs = () => facAll().filter(f => !myFacs || myFacs.includes(f));
const rtFacSel = id => { const fs = rtFacs(), cur = lsGet('erpRtFac', ''); return `<select id="${id}">${fs.length === 1 ? '' : '<option value="">Choose…</option>'}${fs.map(f => `<option${f === cur ? ' selected' : ''}>${esc(f)}</option>`).join('')}</select>`; };
// What the scanned piece ID or SKU code is. A piece ID also brings the order number and customer of its sale.
function rtItem(v) {
  v = String(v || '').trim(); if (!v) return null;
  const n = pcNum(v);
  if (n) { const p = V.pc && V.pc[n]; if (!p || !D.products[p.pid]) return { err: `Piece ${v.toUpperCase()} is not known.` };
    if (p.st === 'in' || p.st === 'dmg') return { err: `Piece ${pcCode(n)} is already in stock at ${p.loc}.` };
    // batch 2 bug 56: a piece that went back to the vendor, or was written off, is not a customer return
    if (p.st === 'pret') return { err: `Piece ${pcCode(n)} was returned to the vendor. It cannot come back as a customer return.` };
    if (p.st === 'lost') return { err: `Piece ${pcCode(n)} was written off as lost. It cannot come back as a customer return.` };
    const t = D.txns[p.outT] || {}; return { n, pid: p.pid, size: p.size, code: skuCode(D.products[p.pid], p.size), order: t.ref || '', party: t.party || '', rate: +p.sale || 0 }; }
  const o = V.skuBy[v.toLowerCase()]; if (!o) return { err: `“${v}” is not a piece ID or a SKU in the catalog.` };
  return { pid: o.pid, size: o.s, code: o.code };
}
// A return scanned by SKU has no piece to take the sale rate from: the rate of its order's dispatch, else the last sale of that SKU, else the list price.
// (Rate 0 left the sales value as it was and pushed the profit up by the piece's cost.)
function rtRate(pid, size, order) { let last = 0, hit = 0; const ord = String(order || '').trim();
  V.txns.forEach(t => { if (t.type !== 'out' || !live(t)) return; (t.lines || []).forEach(l => { if (l.pid !== pid || l.size !== size || !(+l.rate > 0)) return; last = +l.rate; if (ord && (t.ref === ord || t.no === ord)) hit = +l.rate; }); });
  return hit || last || saleOf(pid, size) || 0; }
// Put the piece back into stock: one sales-return entry of 1 piece. Returns its id, or { err }.
async function rtStock(r, item, fac) {
  if (!canS('sret', 'a')) return { err: 'you do not have the right to add sales returns' };
  if (!fac) return { err: 'no facility was chosen' };
  // the number can be taken by another device in the same moment: try the next one (as Quick Scan does)
  let res; const tried = new Set(); for (let n = 0; ; n++) { const no = nextNo('sret', r.date, null, tried); try { res = await rtSave1(r, item, fac, no); break; } catch (x) { if (n < 3 && /duplicate_no/.test(String(x && x.message || ''))) { tried.add(no); continue; } throw x; } }
  return typeof res === 'string' ? { err: res } : res;
}
function rtSave1(r, item, fac, no) {
  return saveEntry({ type: 'sret', no, date: r.date, party: item.party || r.ch, ref: r.order || item.order || r.awb, reason: r.type === 'rto' ? 'RTO (not delivered)' : r.cond === 'dmg' ? 'Damaged / defect' : 'Other', note: 'Return parcel ' + r.awb, fac,
    lines: [{ code: item.code, pid: item.pid, size: item.size, qty: 1, cond: r.cond === 'dmg' ? 'Damaged' : 'Good', loc: r.cond === 'dmg' ? DMG : fac, ...(r.cond === 'dmg' ? { rf: fac } : {}) /* R168: a damaged return sits in Damaged (as the piece tracking and entry screen put it), its facility kept in rf */, rate: item.n ? item.rate || 0 : rtRate(item.pid, item.size, r.order || item.order), ser: item.n ? [item.n] : [] }] });
}

VIEWS.returns = () => {
  const all = rtAll(), td = srvToday() /* returns are saved with the server date */, t = all.filter(r => r.date === td), n = k => all.filter(r => r.claim === k).length;
  const back = t.filter(r => { const x = rtTxn(r); return x && live(x) && ((x.lines || [])[0] || {}).loc !== DMG; }), paid = all.filter(r => r.claim === 'paid').reduce((a, r) => a + (+r.amt || 0), 0);
  const worn = t.filter(r => r.cond === 'worn').length, bad = t.filter(r => r.cond === 'dmg' || r.cond === 'wrong').length;
  const fl = {}; back.forEach(r => fl[rtTxn(r).lines[0].loc] = 1);
  $('rtKpi').innerHTML = `<div class="kpi card"><small>Returns today</small><b>${num(t.length)}</b><span>${num(t.filter(r => r.cond === 'good').length)} good · ${num(worn)} worn or tried · ${num(bad)} damaged or wrong</span></div>
    <div class="kpi card"><small>Back in stock today</small><b class="pos">${num(back.length)}</b><span>${back.length ? 'added to ' + esc(Object.keys(fl).join(', ')) : 'scan the piece ID or SKU to add'}</span></div>
    ${rtPendKpi(all)}
    <div class="kpi card"><small>Claims to raise</small><b class="neg">${num(n('raise'))}</b><span>damaged or wrong item</span></div>
    <div class="kpi card"><small>Claims waiting</small><b class="rtamb">${num(n('wait'))}</b><span>ticket open with channel</span></div>
    <div class="kpi card"><small>Claims paid</small><b>${seeMoney ? inr0(paid) : '—'}</b><span>${num(n('paid'))} ${n('paid') === 1 ? 'claim' : 'claims'} · ${num(all.length)} returns in all</span></div>`;
  $('rtKpi').classList.add('rt6'); if (RT.kf) { RT.kf = 0; if ($('rtKpiP')) $('rtKpiP').focus({ preventScroll: true }); }
  $('rtSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.rt === RT.seg));
  ({ scan: rtScanPane, all: rtAllPane, claims: rtClaimPane, rep: rtRepPane, pack: rtPackPane, pend: rtPendPane })[RT.seg](all, t);
};
const rtMay = a => canWrite && canS('returns', a);
const rtAct = r => !rtMay('e') ? '' : r.claim === 'raise' ? `<button class="xs" data-rtedit="${esc(r.id)}">Raise claim</button>` : `<button class="xs" data-rtedit="${esc(r.id)}">Edit</button>`;
const rtSku = r => r.sku ? esc(r.sku) : '<span class="neg">Not matched</span>';
const rtTypeChip = r => rtChip(RT_TYPE[r.type] || r.type, r.type === 'rto' ? 'mut' : r.type === 'wrong' ? 'red' : 'ch');
const rtHintTxt = (type, cond) => type === 'wrong' ? 'Wrong RTO: the courier sent this by mistake. It is held apart from RTO and is not added to stock; it goes back to the courier.' : cond === 'worn' ? 'Worn or tried on: this goes to Repacking, not to the warehouse. Repacking is in the Repacking tab.' : 'Scan the AWB: the channel is found from it. Scan the piece ID too and the SKU and order number fill in; a good piece goes back into stock, a damaged one goes to Damaged, and a claim is listed to raise for damaged or wrong pieces.';
const rtOpt = (o, v) => Object.entries(o).map(([k, n]) => `<option value="${k}"${v === k ? ' selected' : ''}>${n}</option>`).join('');

function rtScanPane(all, t) {
  const act = document.activeElement && document.activeElement.id, keep = id => $(id) ? $(id).value : '', kA = keep('rtAwb'), kP = keep('rtPc'), kF = $('rtFac') ? $('rtFac').value : null;
  const list = t.slice().sort((a, b) => (b.at || 0) - (a.at || 0)), g = kA ? rtChOf(kA.trim()) : '';
  $('rtBody').innerHTML = `<div class="card pad"><h3>Scan a return parcel</h3>
    ${rtMay('a') ? `<div class="rtform"><label>AWB / tracking number<input id="rtAwb" class="mono" autocomplete="off" autocapitalize="characters" maxlength="40" placeholder="Scan AWB"></label>
      <label>Channel<select id="rtCh"><option value="">Find from AWB</option>${RT_CH.map(c => `<option${RT.ch === c ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
      <label>Return type<select id="rtType">${rtOpt(RT_TYPE, RT.type)}</select></label>
      <label>Condition<select id="rtCond">${rtOpt(RT_COND, RT.cond)}</select></label>
      <label>Piece ID or SKU (optional)<input id="rtPc" class="mono" autocomplete="off" maxlength="60" list="dlSku" placeholder="${esc(pcCode(0))}"></label>
      <label>Stock goes to${rtFacSel('rtFac')}</label>
      <button class="b-ind big" id="rtGo">Save return</button></div>
    <p class="rtinfo" id="rtHint">${esc(rtHintTxt(RT.type, RT.cond))}</p>` : '<p class="note">You can see returns but not add them.</p>'}
    <h3 style="margin-top:14px">Scanned today · ${esc(fD(srvToday()))}</h3><div class="scroll" tabindex="0"><table id="tRtToday"><thead><tr><th>#</th><th>AWB / tracking</th><th>Channel</th><th>Order ID</th><th>SKU</th><th>Type</th><th>Condition</th><th>Stock</th><th>Action</th></tr></thead>
      <tbody>${list.map((r, i) => `<tr><td>${list.length - i}</td><td class="mono">${esc(r.awb)}</td><td>${rtChip(r.ch, 'c' + RT_CH.indexOf(r.ch))}</td><td class="mono">${esc(r.order || '')}</td><td>${rtSku(r)}</td><td>${rtTypeChip(r)}</td><td>${rtCondChip(r)}</td><td>${esc(rtStockTxt(r))}</td><td>${rtAct(r)}</td></tr>`).join('') || '<tr><td colspan="9" class="note">No parcel scanned today.</td></tr>'}</tbody></table></div></div>`;
  cardify($('tRtToday'));
  if ($('rtAwb')) { $('rtAwb').value = kA; $('rtPc').value = kP; if (kF != null && [...$('rtFac').options].some(o => o.value === kF)) $('rtFac').value = kF; /* a redraw keeps the facility the user chose */ if (g && !RT.ch) $('rtCh').options[0].textContent = g + ' (found by AWB)';
    if (act === 'rtPc') $('rtPc').focus({ preventScroll: true }); else if (['rtCh', 'rtType', 'rtCond', 'rtFac'].includes(act)) $(act).focus({ preventScroll: true }); /* stay in the box the user is in */ else if (act === 'rtAwb' || !('ontouchstart' in window)) $('rtAwb').focus({ preventScroll: true }); }
}

function rtRepPane(all) {
  const ae = document.activeElement, aKey = ae && $('rtBody').contains(ae) ? (ae.dataset.rtpan ? 'p:' + ae.dataset.rtpan : ae.id) : '', aVal = aKey ? ae.value : ''; // what is being typed survives a redraw
  const td = srvToday(); if (RT.rd !== td) { /* a new day: dates that were still the automatic ones move with it */ if (!RT.rf || RT.rf === String(RT.rd || '').slice(0, 8) + '01') RT.rf = td.slice(0, 8) + '01'; if (!RT.rt || RT.rt === RT.rd) RT.rt = td; RT.rd = td; }
  const rows = all.filter(r => r.date >= RT.rf && r.date <= RT.rt), by = {}, tday = {}; RT_CH.forEach(c => tday[c] = 0); all.forEach(r => { if (r.date === td) tday[r.ch] = (tday[r.ch] || 0) + 1; });
  const Z = () => ({ n: 0, rto: 0, cr: 0, wr: 0, good: 0, worn: 0, dmg: 0, wrong: 0, back: 0, open: 0, paid: 0 }), T = Z();
  rows.forEach(r => { const o = by[r.ch] = by[r.ch] || Z(), x = rtTxn(r), bk = x && live(x) && ((x.lines || [])[0] || {}).loc !== DMG ? 1 : 0;
    [o, T].forEach(m => { m.n++; m[r.type === 'wrong' ? 'wr' : r.type]++; m[r.cond]++; m.back += bk; if (r.claim === 'raise' || r.claim === 'wait') m.open++; if (r.claim === 'paid') m.paid += +r.amt || 0; }); });
  const tr = (c, o, b) => `<tr><td>${b ? '<b>' + c + '</b>' : c}</td>${[o.n, o.cr, o.rto, o.wr, o.good, o.worn, o.dmg, o.wrong, o.back, o.open].map(v => `<td class="n">${num(v)}</td>`).join('')}<td class="n">${seeMoney ? inr(o.paid) : '—'}</td></tr>`;
  const panel = lsGet(rtPanelKey(), {});
  $('rtBody').innerHTML = `<div class="card pad"><h3>Returns by channel</h3>
    <div class="rtfil"><label>From<input id="rtRf" type="date" value="${esc(RT.rf)}" max="${esc(td)}"></label><label>To<input id="rtRt" type="date" value="${esc(RT.rt)}" max="${esc(td)}"></label></div>
    <div class="scroll" tabindex="0"><table id="tRtRep"><thead><tr><th>Channel</th><th class="n">Returns</th><th class="n">Customer</th><th class="n">RTO</th><th class="n">Wrong RTO</th><th class="n">Good</th><th class="n">Worn or tried</th><th class="n">Damaged</th><th class="n">Wrong item</th><th class="n">Back in stock</th><th class="n">Claims open</th><th class="n">Claims paid ₹</th></tr></thead>
    <tbody>${[...RT_CH, ...Object.keys(by).filter(c => !RT_CH.includes(c))].filter(c => by[c]).map(c => tr(c, by[c])).join('') || '<tr><td colspan="12" class="note">No returns in these dates.</td></tr>'}</tbody>${rows.length ? `<tfoot>${tr('Total', T, 1)}</tfoot>` : ''}</table></div></div>
    <div class="card pad"><h3>Panel check · today</h3><p class="note">Type how many returns each channel's panel shows for today. The difference is the parcels that have not reached you. These counts stay on this device for today.</p>
      <div class="scroll" tabindex="0"><table id="tRtPanel"><thead><tr><th>Channel</th><th class="n">Panel shows</th><th class="n">Scanned</th><th class="n">Difference</th></tr></thead>
      <tbody>${RT_CH.filter(c => c !== 'Other').map(c => { const p = panel[c], d = p === '' || p == null ? null : (+p || 0) - tday[c];
        return `<tr><td>${c}</td><td class="n"><input class="rtpan" data-rtpan="${c}" type="number" min="0" max="100000" inputmode="numeric" value="${esc(p ?? '')}" aria-label="${c} panel count"></td><td class="n">${num(tday[c])}</td><td class="n">${d == null ? '<span class="note">—</span>' : d === 0 ? '<span class="pos">Matched</span>' : d > 0 ? `<span class="neg">${num(d)} not received</span>` : `<span class="neg">${num(-d)} extra</span>`}</td></tr>`; }).join('')}</tbody></table></div></div>`;
  cardify($('tRtRep')); cardify($('tRtPanel'));
  if (aKey) { const el = aKey.startsWith('p:') ? [...$('rtBody').querySelectorAll('[data-rtpan]')].find(x => x.dataset.rtpan === aKey.slice(2)) : (aKey === 'rtRf' || aKey === 'rtRt') && $(aKey); if (el) { if (aKey.startsWith('p:')) el.value = aVal; el.focus({ preventScroll: true }); } }
}

/* ---------- Pending stock: returns that should be in stock and are not yet ----------
   Good or Damaged parcels (not Wrong RTO, not Wrong item, not Worn or tried) with no stock entry.
   "SKU not matched": no piece ID or SKU on the return that the catalog knows. "Ready to add": it is known, only the stock entry is missing.
   Adding uses the same steps as the scan form and the edit window: rtItem, rtStock, then the entry's id on the return. */
RT.pq = ''; RT.pv = {}; RT.pt = {}; RT.pfac = null;
const rtPendVal = r => r.pc ? pcCode(r.pc) : r.sku || '';
function rtPend(all) {
  const nm = [], rd = [];
  all.forEach(r => { if (r.type === 'wrong' || (r.cond !== 'good' && r.cond !== 'dmg') || rtTxn(r)) return;
    const p = r.pc && V.pc && V.pc[r.pc]; if (p && (p.st === 'in' || p.st === 'dmg')) return; // this piece is in stock already, by another entry
    const it = rtItem(rtPendVal(r)); (it && !it.err ? rd : nm).push(r); });
  const by = (a, b) => cmp(b.date, a.date) || (b.at || 0) - (a.at || 0);
  return { nm: nm.sort(by), rd: rd.sort(by) };
}
function rtPendKpi(all) {
  const p = rtPend(all), n = p.nm.length + p.rd.length;
  return `<button type="button" class="kpi card" id="rtKpiP"><small>Pending stock</small><b class="${n ? 'rtamb' : 'pos'}">${num(n)}</b><span>${num(p.nm.length)} SKU not matched · ${num(p.rd.length)} ready to add</span></button>`;
}
function rtPendPane(all) {
  const ae = document.activeElement, aKey = ae && $('rtBody').contains(ae) && ae.dataset.pvin ? ae.dataset.pvin : ''; // the box being typed in keeps its place across a redraw
  const p = rtPend(all), q = RT.pq.trim().toLowerCase(), hit = r => !q || (r.awb + ' ' + (r.order || '') + ' ' + (r.sku || '')).toLowerCase().includes(q);
  const nm = p.nm.filter(hit), rd = p.rd.filter(hit), may = rtMay('e');
  Object.keys(RT.pt).forEach(k => { if (!p.rd.some(r => r.id === k)) delete RT.pt[k]; }); Object.keys(RT.pv).forEach(k => { if (!p.nm.some(r => r.id === k)) delete RT.pv[k]; });
  if (!$('rtPq')) { $('rtBody').innerHTML = `<div class="card pad"><div class="head2"><div><h3>Pending stock</h3><p class="note">Good or damaged returns that are not in stock yet. Wrong RTO, wrong item and worn or tried parcels are not listed here.</p></div></div>
    <div class="rtfil"><label>Search<input id="rtPq" type="search" placeholder="AWB, order ID, SKU" value="${esc(RT.pq)}"></label>${may ? `<label>Stock goes to${rtFacSel('rtPfac')}</label>` : ''}</div>
    ${may ? '' : '<p class="note">You can see returns but not add them.</p>'}
    <h3 style="margin-top:14px" id="rtPnmH"></h3><p class="note">The SKU of these parcels is not known. Type the piece ID or SKU, then add the piece to stock.</p>
    <div class="scroll" tabindex="0"><table id="tRtPnm"><thead><tr><th>Date</th><th>AWB / tracking</th><th>Channel</th><th>Type</th><th>Condition</th><th>Piece ID or SKU</th><th><span class="sr">Actions</span></th></tr></thead><tbody></tbody></table></div></div>
    <div class="card pad" style="margin-top:12px"><div class="head2"><div><h3 id="rtPrdH"></h3><p class="note">The SKU is known; only the stock entry is missing. Tick the parcels, then press Add all.</p></div>${may ? '<div class="sp"><button type="button" id="rtPselB">Select all</button> <button type="button" class="b-ind" id="rtPall">Add all</button></div>' : ''}</div>
    <div class="scroll" tabindex="0"><table id="tRtPrd"><thead><tr><th>${may ? '<input type="checkbox" id="rtPsel" aria-label="Select all">' : '<span class="sr">Select</span>'}</th><th>Date</th><th>AWB / tracking</th><th>Channel</th><th>SKU</th><th>Type</th><th>Condition</th><th><span class="sr">Actions</span></th></tr></thead><tbody></tbody></table></div></div>`;
    if ($('rtPfac') && RT.pfac != null && [...$('rtPfac').options].some(o => o.value === RT.pfac)) $('rtPfac').value = RT.pfac; }
  const ch = r => rtChip(r.ch, 'c' + RT_CH.indexOf(r.ch)), head = r => `<td>${esc(fD(r.date))}</td><td class="mono">${esc(r.awb)}</td><td>${ch(r)}</td>`;
  $('rtPnmH').textContent = `SKU not matched · ${num(p.nm.length)}`; $('rtPrdH').textContent = `Ready to add · ${num(p.rd.length)}`;
  $('tRtPnm').querySelector('tbody').innerHTML = nm.map(r => `<tr>${head(r)}<td>${rtTypeChip(r)}</td><td>${rtCondChip(r)}</td><td>${may ? `<input class="mono" data-pvin="${esc(r.id)}" autocomplete="off" maxlength="60" list="dlSku" placeholder="${esc(pcCode(0))}" value="${esc(RT.pv[r.id] != null ? RT.pv[r.id] : r.sku || '')}" aria-label="Piece ID or SKU for ${esc(r.awb)}">` : rtSku(r)}</td><td>${may ? `<button type="button" class="xs" data-padd="${esc(r.id)}">Add to stock</button>` : ''}</td></tr>`).join('')
    || `<tr><td colspan="7" class="note">${p.nm.length ? 'Nothing matches.' : 'No parcel is waiting for a SKU.'}</td></tr>`;
  $('tRtPrd').querySelector('tbody').innerHTML = rd.map(r => `<tr><td>${may ? `<input type="checkbox" data-ptk="${esc(r.id)}"${RT.pt[r.id] ? ' checked' : ''} aria-label="Add ${esc(r.awb)} to stock">` : ''}</td>${head(r)}<td>${esc(r.sku || rtPendVal(r))}</td><td>${rtTypeChip(r)}</td><td>${rtCondChip(r)}</td><td>${may ? `<button type="button" class="xs" data-padd="${esc(r.id)}">Add to stock</button>` : ''}</td></tr>`).join('')
    || `<tr><td colspan="8" class="note">${p.rd.length ? 'Nothing matches.' : 'No parcel is ready to add.'}</td></tr>`;
  const tk = rd.filter(r => RT.pt[r.id]).length;
  if ($('rtPsel')) { $('rtPsel').checked = !!rd.length && tk === rd.length; $('rtPsel').disabled = !rd.length; }
  if ($('rtPselB')) $('rtPselB').disabled = !rd.length;
  if ($('rtPall')) $('rtPall').disabled = !tk || rtBusy;
  cardify($('tRtPnm')); cardify($('tRtPrd'));
  if (aKey) { const el = $('rtBody').querySelector(`[data-pvin="${CSS.escape(aKey)}"]`); if (el) el.focus({ preventScroll: true }); }
}
// One parcel into stock. { ok, msg } when the entry is made, { stop } when nothing can be added now, { err } for this parcel only.
async function rtPendAdd(id, val, fac) {
  const r = D.returns[id]; if (!r || rtTxn(r)) return { skip: 1 };
  if (!rtMay('e')) return { stop: 'You do not have permission for this.' };
  if (!canS('sret', 'a')) return { stop: 'Scanning a piece back into stock needs the Sales return: Add right. Nothing was saved.' };
  const item = rtItem(val); if (!item) return { empty: 1 }; if (item.err) return { err: item.err, bad: 1 };
  if (!fac) return { stop: 'Choose the facility the piece goes back to.', fac: 1 };
  const doc = { ...strip(r), sku: item.code }; delete doc.txn; if (item.n) doc.pc = item.n; else delete doc.pc; if (item.order && !doc.order) doc.order = String(item.order).slice(0, 80);
  if (doc.sku !== r.sku || doc.pc !== r.pc || doc.order !== r.order) await put('returns', id, doc); // the SKU that was typed is kept on the return first, as the edit window does
  const res = await rtStock(doc, item, fac);
  if (res.err) return { err: 'Return saved, but the piece was not added to stock: ' + res.err };
  lsSet('erpRtFac', fac); await put('returns', id, { ...strip(D.returns[id] || doc), txn: res.id });
  return { ok: 1, pending: !!res.pending, msg: res.pending ? 'Saved. The stock entry waits for approval.' : r.cond === 'dmg' ? 'Saved. Piece is in Damaged.' : 'Saved. Piece is back in ' + fac + '.' };
}
const rtPendFac = () => $('rtPfac') ? $('rtPfac').value : '';
async function rtPendOne(id) {
  if (rtBusy) return; const r = D.returns[id]; if (!r) return;
  const box = $('rtBody').querySelector(`[data-pvin="${CSS.escape(id)}"]`), val = box ? box.value : rtPendVal(r);
  rtBusy = true;
  try { const res = await rtPendAdd(id, val, rtPendFac());
    if (res.empty) { if (box) box.focus(); } else if (res.stop) { if (res.fac && $('rtPfac')) $('rtPfac').focus(); toast(res.stop); } else if (res.err) { if (res.bad && box) box.select(); toast(res.err); }
    else if (res.ok) { delete RT.pv[id]; delete RT.pt[id]; toast(res.msg); }
  } catch (x) { toast(failMsg(x)); } finally { rtBusy = false; refresh(); }
}
async function rtPendAll() {
  if (rtBusy) return; const ids = rtPend(rtAll()).rd.filter(r => RT.pt[r.id]).map(r => r.id); if (!ids.length) return;
  const fac = rtPendFac(); let ok = 0, wait = 0, fail = 0, why = '';
  rtBusy = true; $('rtPall').disabled = true;
  try { for (const id of ids) { const r = D.returns[id], res = await rtPendAdd(id, r ? rtPendVal(r) : '', fac);
      if (res.stop) { if (res.fac && $('rtPfac')) $('rtPfac').focus(); if (!ok && !wait) { toast(res.stop); return; } fail += 1; why = why || res.stop; break; }
      if (res.ok) { delete RT.pt[id]; if (res.pending) wait++; else ok++; } else if (res.err) { fail++; why = why || res.err; } }
    toast([ok || !(wait || fail) ? `${num(ok)} added to stock` : '', wait ? `${num(wait)} wait for approval` : '', fail ? `${num(fail)} not added: ${why}` : ''].filter(Boolean).join(' · '));
  } catch (x) { toast(failMsg(x)); } finally { rtBusy = false; refresh(); }
}
$('rtKpi').addEventListener('click', e => { if (!e.target.closest('#rtKpiP')) return; RT.seg = 'pend'; RT.kf = 1; $('rtBody').innerHTML = ''; refresh(); });
$('rtBody').addEventListener('click', e => { const g = s => e.target.closest(s);
  if (g('[data-padd]')) return rtPendOne(g('[data-padd]').dataset.padd);
  if (g('#rtPall')) return rtPendAll();
  if (g('#rtPselB')) { const rows = [...$('rtBody').querySelectorAll('[data-ptk]')], all = rows.length && rows.every(x => RT.pt[x.dataset.ptk]); rows.forEach(x => { if (all) delete RT.pt[x.dataset.ptk]; else RT.pt[x.dataset.ptk] = 1; }); return refresh(); } });
$('rtBody').addEventListener('change', e => { const t = e.target;
  if (t.dataset.ptk) { if (t.checked) RT.pt[t.dataset.ptk] = 1; else delete RT.pt[t.dataset.ptk]; return refresh(); }
  if (t.id === 'rtPsel') { $('rtBody').querySelectorAll('[data-ptk]').forEach(x => { if (t.checked) RT.pt[x.dataset.ptk] = 1; else delete RT.pt[x.dataset.ptk]; }); return refresh(); }
  if (t.id === 'rtPfac') RT.pfac = t.value; });
$('rtBody').addEventListener('input', e => { const t = e.target; if (t.id === 'rtPq') { RT.pq = t.value; renderTab(); } else if (t.dataset.pvin) RT.pv[t.dataset.pvin] = t.value; });
$('rtBody').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.pvin) { e.preventDefault(); rtPendOne(e.target.dataset.pvin); } });

function rtFilterRows(all) {
  const q = RT.q.trim().toLowerCase();
  return all.filter(r => (!RT.fch || r.ch === RT.fch) && (!RT.ftype || r.type === RT.ftype) && (!RT.fcond || r.cond === RT.fcond) && (!RT.from || r.date >= RT.from) && (!RT.to || r.date <= RT.to)
    && (!q || (r.awb + ' ' + (r.order || '') + ' ' + (r.sku || '') + ' ' + (r.ticket || '') + ' ' + (r.note || '')).toLowerCase().includes(q)))
    .sort((a, b) => cmp(b.date, a.date) || (b.at || 0) - (a.at || 0));
}
function rtAllPane(all) {
  const rows = rtFilterRows(all), opt = (o, v) => Object.entries(o).map(([k, n]) => `<option value="${k}"${v === k ? ' selected' : ''}>${n}</option>`).join('');
  if (!$('rtQ')) $('rtBody').innerHTML = `<div class="card pad"><div class="head2"><div><h3>All returns</h3><p class="note">Every return parcel recorded here.</p></div><div class="sp"><button data-x="xlsx"${can('export') ? '' : ' class="hide"'}>Excel</button></div></div>
    <div class="rtfil"><label>Search<input id="rtQ" type="search" placeholder="AWB, order ID, SKU, ticket" value="${esc(RT.q)}"></label>
      <label>Channel<select id="rtFch"><option value="">All channels</option>${RT_CH.map(c => `<option${RT.fch === c ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
      <label>Type<select id="rtFtype"><option value="">All types</option>${opt(RT_TYPE, RT.ftype)}</select></label>
      <label>Condition<select id="rtFcond"><option value="">All</option>${opt(RT_COND, RT.fcond)}</select></label>
      <label>From<input id="rtFrom" type="date" value="${esc(RT.from)}"></label><label>To<input id="rtTo" type="date" value="${esc(RT.to)}"></label></div>
    <p class="note" id="rtN"></p><div class="scroll" tabindex="0"><table id="tRtAll"><thead><tr><th>Date</th><th>AWB / tracking</th><th>Channel</th><th>Order ID</th><th>SKU</th><th>Type</th><th>Condition</th><th>Stock</th><th>Claim</th><th><span class="sr">Actions</span></th></tr></thead><tbody></tbody></table></div><div id="rtMore"></div></div>`;
  $('rtN').textContent = `${num(rows.length)} of ${num(all.length)} returns`;
  $('tRtAll').querySelector('tbody').innerHTML = rows.slice(0, RT.lim).map(r => `<tr><td>${esc(fD(r.date))}</td><td class="mono">${esc(r.awb)}</td><td>${esc(r.ch)}</td><td class="mono">${esc(r.order || '')}</td><td>${esc(r.sku || '')}</td><td>${esc(RT_TYPE[r.type])}</td><td>${rtCondChip(r)}</td><td>${esc(rtStockTxt(r))}</td><td>${rtClaimChip(r)}</td><td>${rtMay('e') ? `<button class="xs" data-rtedit="${esc(r.id)}">Edit</button>` : ''}</td></tr>`).join('')
    || `<tr><td colspan="10" class="note">${all.length ? 'Nothing matches.' : 'No returns yet. Scan the first parcel in “Today · scan”.'}</td></tr>`;
  $('rtMore').innerHTML = rows.length > RT.lim ? `<button id="rtMoreB">Show ${num(Math.min(200, rows.length - RT.lim))} more</button>` : '';
  cardify($('tRtAll'));
}
function rtClaimPane(all) {
  const cl = all.filter(r => r.claim), n = k => cl.filter(r => r.claim === k).length;
  const rows = cl.filter(r => RT.claim === 'open' ? r.claim === 'raise' || r.claim === 'wait' : r.claim === RT.claim).sort((a, b) => cmp(b.date, a.date) || (b.at || 0) - (a.at || 0));
  const total = rows.reduce((a, r) => a + (+r.amt || 0), 0);
  $('rtBody').innerHTML = `<div class="card pad"><div class="head2"><div><h3>Claims</h3><p class="note">A damaged or wrong parcel is listed here to raise a claim with the channel. Add the ticket ID, then mark it paid with the amount, or rejected.</p></div></div>
    <div class="stchips">${[['open', 'Open', n('raise') + n('wait')], ['raise', 'To raise', n('raise')], ['wait', 'Waiting', n('wait')], ['paid', 'Paid', n('paid')], ['rej', 'Rejected', n('rej')]].map(([k, l, c]) => `<button type="button" class="chip${RT.claim === k ? ' on' : ''}" data-rtcl="${k}">${l} · ${num(c)}</button>`).join('')}</div>
    <div class="scroll" tabindex="0" style="margin-top:10px"><table id="tRtCl"><thead><tr><th>Return date</th><th>AWB / tracking</th><th>Channel</th><th>Reason</th><th>Ticket ID</th><th>Status</th><th class="n">Amount ₹</th><th><span class="sr">Actions</span></th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${esc(fD(r.date))}</td><td class="mono">${esc(r.awb)}</td><td>${esc(r.ch)}</td><td>${esc(RT_COND[r.cond] || '')}</td><td class="mono">${esc(r.ticket || '')}</td><td>${rtClaimChip(r)}</td><td class="n">${r.amt != null && seeMoney ? inr(r.amt) : '<span class="note">—</span>'}</td><td>${rtMay('e') ? `<button class="xs" data-rtedit="${esc(r.id)}">Update</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="note">No claims here.</td></tr>'}</tbody>
    ${rows.length && seeMoney ? `<tfoot><tr><td colspan="6"><b>Total</b></td><td class="n"><b>${inr(total)}</b></td><td></td></tr></tfoot>` : ''}</table></div></div>`;
  cardify($('tRtCl'));
}

// Repacking: worn or tried parcels go out in a challan and come back. Saving is not built yet: nothing here writes a challan or changes stock.
const RP_SAMPLE = { no: 'RP-SAMPLE', lines: [{ k: 'S1a', awb: 'SAMPLE-0001', sku: 'SKU-205', sent: 2 }, { k: 'S1b', awb: 'SAMPLE-0002', sku: 'SKU-101', sent: 5 }] };
const rpStatus = (sent, back) => back >= sent ? 'closed' : back > 0 ? 'part' : 'open';
const RP_ST = { open: ['Open', 'amb'], part: ['Partly back', 'ch'], closed: ['Closed', 'grn'] };

function rtPackPane(all) {
  const ae = document.activeElement, aKey = ae && $('rtBody').contains(ae) ? (ae.dataset.pkn ? 'n:' + ae.dataset.pkn : ae.dataset.rbin ? 'b:' + ae.dataset.rbin : '') : ''; // a typed count keeps its place across a redraw
  const td = srvToday(), rpd = RT.rpd || td;
  const waiting = all.filter(r => r.cond === 'worn' && !rtTxn(r)).sort((a, b) => cmp(b.date, a.date) || (b.at || 0) - (a.at || 0));
  const lines = waiting.filter(r => (+RT.pk[r.awb] || 0) > 0).map(r => ({ r, n: +RT.pk[r.awb] })), pcs = lines.reduce((a, l) => a + l.n, 0);
  const q = (r, n) => `<button type="button" class="xs${(+RT.pk[r.awb] || 0) === n ? ' on' : ''}" data-pkq="${esc(r.awb)}" data-n="${n}" aria-label="${n} pieces for ${esc(r.awb)}">${n}</button>`;
  const rpNo = 'RP-' + td.slice(2, 4) + td.slice(5, 7) + '-NNN';
  // Receive back: no challan is saved yet, so the made-up sample shows, with a clear empty note above it.
  const savedChallans = [], shown = savedChallans.length ? savedChallans : [RP_SAMPLE];
  const got = l => Math.max(0, Math.min(l.sent, RT.rb[l.k] || 0));
  const counts = { open: 0, part: 0, closed: 0 };
  const rbCards = shown.map(c => { const sent = c.lines.reduce((a, l) => a + l.sent, 0), back = c.lines.reduce((a, l) => a + got(l), 0), st = rpStatus(sent, back); counts[st]++;
    const tid = 'tRb' + c.no.replace(/\W/g, '');
    return `<div class="card pad" style="margin-top:12px"><div class="head2"><div><h3 class="mono" style="margin:0">${esc(c.no)}</h3><p class="note">${savedChallans.length ? '' : 'Sample · made-up · not saved'}</p></div><div class="sp">${rtChip(RP_ST[st][0], RP_ST[st][1])}</div></div>
      <div class="scroll" tabindex="0"><table id="${tid}"><thead><tr><th>AWB / tracking</th><th>SKU</th><th class="n">Sent</th><th>Received back</th><th class="n">Still with repacking</th></tr></thead>
      <tbody>${c.lines.map(l => `<tr><td class="mono">${esc(l.awb)}</td><td>${esc(l.sku)}</td><td class="n">${num(l.sent)}</td><td><input class="rtpan" type="number" min="0" max="${l.sent}" inputmode="numeric" data-rbin="${l.k}" value="${got(l)}" aria-label="Received back for ${esc(l.awb)}"> <button type="button" class="xs" data-rbq="${l.k}" data-n="all">All</button> <button type="button" class="xs" data-rbq="${l.k}" data-n="0">0</button></td><td class="n">${num(l.sent - got(l))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td><b>Total</b></td><td></td><td class="n"><b>${num(sent)}</b></td><td class="n"><b>${num(back)}</b></td><td class="n"><b>${num(sent - back)}</b></td></tr></tfoot></table></div>
      <p class="rtinfo" style="margin-top:10px">Still with repacking: ${num(sent - back)} · Received back: ${num(back)}. A short piece stays open on this challan. When nothing is left, the challan is closed.</p>
      <div style="margin-top:10px"><button class="b-ind" disabled>Save receipt</button></div>
      <p class="note" style="margin-top:10px">Not saved yet. A received piece goes to the stock picked above; that stock change is the next step.</p></div>`; });
  const ch = Object.entries(RP_ST).map(([k, [l, c]]) => rtChip(`${l} · ${num(counts[k] || 0)}`, c)).join(' ');

  $('rtBody').innerHTML = `<div class="card pad"><div class="head2"><div><h3>Send out to repacking</h3><p class="note">Worn or tried pieces from “Today · scan”. Tick the AWBs, then give the pieces: type a number or pick 2, 5 or 10.</p></div></div>
    ${waiting.length ? `<div class="scroll" tabindex="0"><table id="tPkOut"><thead><tr><th>Send</th><th>AWB / tracking</th><th>Channel</th><th>SKU</th><th class="n">Pieces</th><th>Quick pick</th></tr></thead>
      <tbody>${waiting.map(r => `<tr><td><input type="checkbox" data-pkchk="${esc(r.awb)}"${RT.pk[r.awb] != null ? ' checked' : ''} aria-label="Send ${esc(r.awb)}"></td><td class="mono">${esc(r.awb)}</td><td>${esc(r.ch)}</td><td>${rtSku(r)}</td><td class="n"><input class="rtpan" type="number" min="0" max="10000" inputmode="numeric" data-pkn="${esc(r.awb)}" value="${(+RT.pk[r.awb] || 0) || ''}" aria-label="Pieces for ${esc(r.awb)}"></td><td class="quick">${[2, 5, 10].map(n => q(r, n)).join(' ')}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="note">No worn or tried parcel is waiting. Scan one in “Today · scan” with condition “Worn or tried”.</p>'}
    <h3 style="margin-top:14px">Challan preview</h3>
    <div class="rtfil"><label>Challan no. · given on save<input class="mono" value="${esc(rpNo)}" readonly></label>
      <label>Repacking unit<input id="rpUnit" maxlength="40" value="${esc(RT.rpu || '')}" placeholder="Unit name, e.g. Repack bench 1"></label>
      <label>Date<input id="rpDate" type="date" value="${esc(rpd)}" max="${esc(td)}"></label></div>
    <div class="scroll" tabindex="0" style="margin-top:8px"><table id="tPkPrev"><thead><tr><th>AWB / tracking</th><th>SKU</th><th class="n">Pieces sent</th></tr></thead>
      <tbody>${lines.map(l => `<tr><td class="mono">${esc(l.r.awb)}</td><td>${rtSku(l.r)}</td><td class="n">${num(l.n)}</td></tr>`).join('') || '<tr><td colspan="3" class="note">Pick pieces above. The AWBs with pieces show here.</td></tr>'}</tbody>
      ${lines.length ? `<tfoot><tr><td><b>${num(lines.length)} ${lines.length === 1 ? 'AWB' : 'AWBs'}</b></td><td></td><td class="n"><b>${num(pcs)} pieces</b></td></tr></tfoot>` : ''}</table></div>
    <p class="rtinfo" style="margin-top:10px">Selected: ${num(lines.length)} AWB · ${num(pcs)} pieces</p>
    <div style="margin-top:10px"><button class="b-ind" data-pkgo="1"${lines.length ? '' : ' disabled'}>Create repacking challan</button></div>
    <p class="note" style="margin-top:10px">Not saved yet. Worn pieces leave the warehouse count only when the challan is saved; until then the count does not change.</p></div>
    <div class="card pad" style="margin-top:12px"><h3>Back from repacking</h3>
      <p class="note">Pieces come back against their challan. A received piece goes to the stock picked here (Warehouse or a facility). Short pieces stay open on the challan.</p>
      <div class="rtfil"><label>Received pieces go to${rtFacSel('rbFac')}</label></div>
      ${savedChallans.length ? '' : '<p class="note">No repacking challan is saved yet. Once one is saved it shows here with its lines, so you can enter what comes back.</p>'}
      <div class="stchips" style="margin-top:8px">${ch}</div>
      ${rbCards.join('')}
      <p class="note" style="margin-top:10px">Not saved yet. Received counts are kept only on this screen until saving is built.</p></div>`;
  ['tPkOut', 'tPkPrev', ...shown.map(c => 'tRb' + c.no.replace(/\W/g, ''))].forEach(id => { if ($(id)) cardify($(id)); });
  if (aKey) { const el = $('rtBody').querySelector(aKey.startsWith('n:') ? `[data-pkn="${CSS.escape(aKey.slice(2))}"]` : `[data-rbin="${CSS.escape(aKey.slice(2))}"]`); if (el) el.focus({ preventScroll: true }); }
}

let rtBusy = false;
async function rtSaveScan() {
  if (rtBusy || !rtMay('a')) return; const el = $('rtAwb'), awb = el.value.trim().toUpperCase().replace(/\s+/g, '');
  if (!awb) return el.focus();
  if (!/^[A-Z0-9_\-]{4,40}$/.test(awb)) return toast('This does not look like an AWB: use 4 to 40 letters or digits.');
  const dup = rtAll().find(r => r.awb === awb);
  if (dup) { el.select(); return toast(`${awb} was already scanned on ${fD(dup.date)}.`); }
  const ch = RT.ch || rtChOf(awb);
  if (!ch) { $('rtCh').focus(); return toast('Could not tell the channel from this AWB. Choose the channel, then press Save return.'); }
  const cond = RT.cond, item = rtItem($('rtPc').value), fac = $('rtFac').value, toStock = item && cond !== 'wrong' && cond !== 'worn' && RT.type !== 'wrong';
  if (item && item.err) { $('rtPc').select(); return toast(item.err); }
  if (toStock && !canS('sret', 'a')) return toast('Scanning a piece back into stock needs the Sales return: Add right. Nothing was saved.'); /* R228: refused before the return is written, so no orphan record */
  if (toStock && !fac) { $('rtFac').focus(); return toast('Choose the facility the piece goes back to.'); }
  rtBusy = true; $('rtGo').disabled = true; const id = uid('rt');
  const doc = { awb, ch, type: RT.type, cond, claim: cond === 'good' || cond === 'worn' || RT.type === 'wrong' ? '' : 'raise', date: srvToday(), by: me, byName: (opNow() || {}).name || (typeof PROF !== 'undefined' && PROF[me] && PROF[me].name) || '', at: Date.now() };
  if (item) { doc.sku = item.code; if (item.order) doc.order = String(item.order).slice(0, 80); if (item.n) doc.pc = item.n; }
  try {
    await put('returns', id, doc); el.value = ''; $('rtPc').value = ''; RT.cond = 'good'; if (typeof beep === 'function') beep();
    RT.ch = ''; /* the channel chosen by hand is for this parcel only: the next AWB finds its own */
    if (!('ontouchstart' in window)) el.focus({ preventScroll: true }); /* the next AWB goes to the AWB box, not to the piece box */
    if (toStock) { const res = await rtStock(doc, item, fac);
      if (res.err) toast('Return saved, but the piece was not added to stock: ' + res.err);
      else { lsSet('erpRtFac', fac); await put('returns', id, { ...strip(D.returns[id] || doc), txn: res.id }); toast(res.pending ? 'Saved. The stock entry waits for approval.' : cond === 'dmg' ? 'Saved. Piece is in Damaged; a claim is listed to raise.' : 'Saved. Piece is back in ' + fac + '.'); } }
    else toast(cond === 'worn' ? 'Return saved. It waits for repacking.' : RT.type === 'wrong' ? 'Return saved. Wrong RTO: hold it for the courier.' : cond === 'good' ? 'Return saved.' : 'Return saved. A claim is listed to raise.');
  } catch (x) { toast(failMsg(x)); } finally { rtBusy = false; refresh(); }
}
function rtEdit(id) {
  const r = D.returns[id]; if (!r) return; if (!rtMay('e')) return toast('You do not have permission for this.'); const t = rtTxn(r);
  $('rtDlgT').textContent = 'Return ' + r.awb;
  $('rtDlgB').innerHTML = `<div class="g2"><label>Channel<select id="rtEch">${RT_CH.map(c => `<option${r.ch === c ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
    <label>Return date<input id="rtEdate" type="date" required value="${esc(r.date)}" max="${esc(srvToday())}"${t ? ' disabled' : ''}></label>
    <label>Return type<select id="rtEtype">${rtOpt(RT_TYPE, r.type)}</select></label>
    <label>Condition<select id="rtEcond"${t ? ' disabled' : ''}>${rtOpt(RT_COND, r.cond)}</select></label>
    <label>Order ID<input id="rtEorder" maxlength="80" value="${esc(r.order || '')}"></label>
    <label>${t ? 'SKU' : 'SKU or piece ID'}<input id="rtEsku" maxlength="60" list="dlSku" value="${esc(r.sku || '')}" placeholder="368_L"${t ? ' disabled' : ''}></label>
    ${t ? '' : `<label>Stock goes to${rtFacSel('rtEfac')}</label><label class="chk"><input type="checkbox" id="rtEstk"${r.cond !== 'wrong' && canS('sret', 'a') ? ' checked' : ''}${canS('sret', 'a') ? '' : ' disabled'}> Add this piece back to stock</label>`}
    <label>Claim<select id="rtEclaim"><option value="">No claim</option>${rtOpt(RT_CLAIM, r.claim || '')}</select></label>
    <label>Ticket ID<input id="rtEticket" maxlength="40" value="${esc(r.ticket || '')}"></label>
    ${seeMoney ? `<label>Claim amount ₹<input id="rtEamt" type="number" min="0" step="0.01" value="${esc(r.amt ?? '')}"></label>` : ''}
    <label>Note<input id="rtEnote" maxlength="300" value="${esc(r.note || '')}"></label></div>
    ${t ? `<p class="note">Stock entry ${esc(t.no)}: ${esc(rtStockTxt(r))}. To change the condition, SKU or date, change or cancel that entry in Stock → Sales returns.</p>` : ''}`;
  $('rtDel').hidden = !admin; $('rtDlg').dataset.id = id; $('rtErr').textContent = ''; $('rtDlg').showModal();
}
$('rtForm').onsubmit = async e => {
  e.preventDefault(); const id = $('rtDlg').dataset.id, r = D.returns[id]; if (!r || rtBusy) return;
  if (!rtMay('e')) return $('rtErr').textContent = 'You have view-only access.'; /* R271 */
  const v = i => $(i).value.trim(), cond = v('rtEcond'), had = rtTxn(r); let claim = v('rtEclaim');
  if (cond !== 'good' && cond !== 'worn' && !claim && r.cond === 'good') claim = 'raise';
  if (cond === 'good' && r.cond !== 'good' && claim === 'raise' && r.claim === 'raise' && !v('rtEticket')) claim = ''; // back to Good: the claim that was listed by itself goes away
  const doc = { ...strip(r), ch: v('rtEch'), date: v('rtEdate'), type: v('rtEtype'), cond, order: v('rtEorder'), sku: v('rtEsku'), claim, ticket: v('rtEticket'), note: v('rtEnote') };
  if ($('rtEamt')) { const a = $('rtEamt').value; if (a === '') delete doc.amt; else if (!(+a >= 0) || +a > 1e7) return $('rtErr').textContent = 'The amount must be a number from 0 to 10000000.'; else doc.amt = Math.round(+a * 100) / 100; } /* R271: no negative or unbounded claim amount */
  if (!doc.date || doc.date > srvToday()) return $('rtErr').textContent = 'Choose a return date, not after today.';
  if (locked(doc.date) || (had && locked(r.date))) return $('rtErr').textContent = `Entries up to ${fD(SET().lockDate)} are locked by the admin.`; /* R271: the same lock date as the challans */
  if (!admin && +SET().backDays > 0 && doc.date < addDays(srvToday(), -(+SET().backDays))) return $('rtErr').textContent = `You can enter dates up to ${SET().backDays} day(s) back only. Ask an admin.`;
  if (claim === 'paid' && r.claim !== 'paid' && (!seeMoney || !(doc.amt > 0))) return $('rtErr').textContent = 'Write the amount that was paid. Only a user who can see money can mark a claim as paid.'; /* R271: no paid claim with 0 */
  let item = null; const want = !had && $('rtEstk') && $('rtEstk').checked && cond !== 'wrong' && doc.sku, fac = $('rtEfac') ? $('rtEfac').value : '';
  if (!had && doc.sku) { const it = rtItem(r.pc && doc.sku === (r.sku || '') ? pcCode(r.pc) : doc.sku); /* the scanned piece ID is kept on the record: use it, not only the SKU text */ if (it && !it.err) { item = it; doc.sku = it.code; if (it.n) doc.pc = it.n; else delete doc.pc; if (it.order && !doc.order) doc.order = String(it.order).slice(0, 80); } else if (want) return $('rtErr').textContent = it.err + ' Untick “Add this piece back to stock” to save it as text only.'; }
  if (want && !fac) return $('rtErr').textContent = 'Choose the facility the piece goes back to.';
  if (!had) delete doc.txn; else if (!doc.txn) doc.txn = had.id; // found by its note: write the missing link now
  rtBusy = true; $('rtSave').disabled = true;
  try { await put('returns', id, doc); let msg = 'Return saved.';
    if (want && item) { const res = await rtStock(doc, item, fac);
      if (res.err) msg = 'Return saved, but the piece was not added to stock: ' + res.err;
      else { lsSet('erpRtFac', fac); await put('returns', id, { ...strip(D.returns[id] || doc), txn: res.id }); msg = res.pending ? 'Saved. The stock entry waits for approval.' : cond === 'dmg' ? 'Saved. Piece is in Damaged.' : 'Saved. Piece is back in ' + fac + '.'; } }
    $('rtDlg').close(); toast(msg); } catch (x) { $('rtErr').textContent = failMsg(x); } finally { rtBusy = false; $('rtSave').disabled = false; refresh(); }
};
$('rtCancel').onclick = () => $('rtDlg').close();
$('rtDel').onclick = async () => { const id = $('rtDlg').dataset.id, r = D.returns[id]; if (!r || !admin) return;
  if (!(await confirm2('Delete this return?', `${r.awb} (${r.ch}, ${fD(r.date)}) is removed from the register.` + (rtTxn(r) ? ` Its stock entry ${rtTxn(r).no} can be cancelled too: you will be asked next.` : ''), 'Delete'))) return;
  // T83: the stock entry made from this return can be cancelled with it (its own confirmation; cancelled first, so a failure keeps the return)
  const lt = rtTxn(r);
  if (lt && live(lt) && (await confirm2('Also cancel the stock entry ' + lt.no + '?', 'The piece goes out of stock again, as a cancelled entry. Choose No to keep the stock entry.', 'Cancel it'))) {
    const m = checkStock(lt, null); if (m) return toast('Cannot cancel the stock entry: ' + m);
    try { await put('txns', lt.id, { ...strip(lt), status: 'cancelled', cancelReason: 'Return ' + r.awb + ' deleted', cancelledBy: me, cancelledAt: Date.now() }); } catch (x) { return toast(failMsg(x)); }
  }
  try { await del('returns', id); logIt(`Deleted return ${r.awb}`); $('rtDlg').close(); toast('Return deleted: ' + r.awb); } catch (x) { toast(failMsg(x)); } refresh(); };

$('rtSeg').onclick = e => { const b = e.target.closest('[data-rt]'); if (!b) return; RT.seg = b.dataset.rt; RT.lim = 200; $('rtBody').innerHTML = ''; refresh(); };
$('rtBody').addEventListener('click', e => {
  const t = e.target, g = s => t.closest(s);
  if (g('#rtGo')) return rtSaveScan();
  if (g('[data-rtedit]')) return rtEdit(g('[data-rtedit]').dataset.rtedit);
  if (g('[data-rtcl]')) { RT.claim = g('[data-rtcl]').dataset.rtcl; return refresh(); }
  if (g('[data-pkq]')) { const b = g('[data-pkq]'); RT.pk[b.dataset.pkq] = +b.dataset.n; return refresh(); }
  if (g('[data-pkgo]')) return toast('Saving the repacking challan is the next step. Nothing is saved yet.');
  if (g('[data-rbq]')) { const b = g('[data-rbq]'), l = RP_SAMPLE.lines.find(x => x.k === b.dataset.rbq); if (l) RT.rb[l.k] = b.dataset.n === 'all' ? l.sent : 0; return refresh(); }
  if (g('#rtMoreB')) { RT.lim += 200; return refresh(); }
});
// Enter after the AWB goes to the piece box; Enter there (even empty) saves. A scanner sends Enter by itself.
$('rtBody').addEventListener('keydown', e => { if (e.key !== 'Enter') return; if (e.target.id === 'rtAwb') { e.preventDefault(); if (e.target.value.trim()) $('rtPc').focus(); } else if (e.target.id === 'rtPc') { e.preventDefault(); rtSaveScan(); } });
$('rtBody').addEventListener('change', e => { const t = e.target;
  if (t.dataset.pkn) { const a = t.dataset.pkn, v = Math.min(10000, Math.floor(+t.value || 0)); if (v > 0) RT.pk[a] = v; else delete RT.pk[a]; return refresh(); }
  if (t.dataset.rbin) { const l = RP_SAMPLE.lines.find(x => x.k === t.dataset.rbin); if (l) RT.rb[l.k] = Math.max(0, Math.min(l.sent, Math.floor(+t.value || 0))); return refresh(); }
  if (t.id === 'rpUnit') { RT.rpu = t.value.trim(); return; }
  if (t.id === 'rpDate') { RT.rpd = t.value && t.value <= srvToday() ? t.value : srvToday(); return refresh(); }
  if (t.dataset.pkchk) { const a = t.dataset.pkchk; if (t.checked) RT.pk[a] = RT.pk[a] || 2; else delete RT.pk[a]; return refresh(); }
  if (t.id === 'rtType') RT.type = t.value; else if (t.id === 'rtCh') RT.ch = t.value; else if (t.id === 'rtCond') RT.cond = t.value;
  if ((t.id === 'rtType' || t.id === 'rtCond') && $('rtHint')) $('rtHint').textContent = rtHintTxt(RT.type, RT.cond);
  else if (t.id === 'rtRf' || t.id === 'rtRt') { fixSwap('rtRf', 'rtRt'); /* From after To: swapped and said, as on the other screens */ RT.rf = $('rtRf').value || RT.rf; RT.rt = $('rtRt').value || RT.rt; refresh(); }
  else if (t.dataset.rtpan) { const p = lsGet(rtPanelKey(), {}); p[t.dataset.rtpan] = t.value; lsSet(rtPanelKey(), p); refresh(); }
  else if (['rtFch', 'rtFtype', 'rtFcond', 'rtFrom', 'rtTo'].includes(t.id)) { RT.fch = $('rtFch').value; RT.ftype = $('rtFtype').value; RT.fcond = $('rtFcond').value; RT.from = $('rtFrom').value; RT.to = $('rtTo').value; RT.lim = 200; refresh(); } });
$('rtBody').addEventListener('input', e => { if (e.target.id === 'rtQ') { RT.q = e.target.value; RT.lim = 200; renderTab(); } }); // only the list is redrawn, not the whole screen
EXPORTS.returns = () => RT.seg !== 'all' || !can('export') || !canS('returns') /* no download without the export right */ ? null : { title: 'Returns register', sheet: 'Returns', h: ['Date', 'AWB / tracking', 'Channel', 'Order ID', 'SKU', 'Type', 'Condition', 'Stock', 'Claim', 'Ticket ID', 'Claim amount', 'Note', 'By'],
  rows: rtFilterRows(rtAll()).map(r => [r.date, r.awb, r.ch, r.order || '', r.sku || '', RT_TYPE[r.type], RT_COND[r.cond], rtStockTxt(r), RT_CLAIM[r.claim] || '', r.ticket || '', seeMoney && r.amt != null ? r.amt : '', r.note || '', rtBy(r)]) };
