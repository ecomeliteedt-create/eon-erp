/* ---------- Returns: parcels that come back from the selling channels ----------
   One record per parcel (returns): AWB, channel, RTO or customer return, condition, and its claim if the piece is damaged or wrong.
   With a piece ID or SKU, a good piece goes back into stock and a damaged one into Damaged, through a normal sales-return entry (r.txn). */
const RT_CH = ['Myntra', 'Shopdeck', 'Flipkart', 'Meesho', 'Other'];
const RT_TYPE = { cr: 'Customer return', rto: 'RTO', wrong: 'Wrong RTO' }, RT_COND = { good: 'Good', worn: 'Worn or tried', dmg: 'Damaged', wrong: 'Wrong item' };
const RT_CLAIM = { raise: 'To raise', wait: 'Waiting', paid: 'Paid', rej: 'Rejected' };
const RT = { seg: 'scan', type: 'cr', ch: '', cond: 'good', rf: '', rt: '', q: '', fch: '', ftype: '', fcond: '', from: '', to: '', claim: 'open', lim: 200, pk: {}, rb: {}, rpf: 'all', rpq: '', rpl: 20 };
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
const rtTxn = r => { const t = (r.txn && D.txns[r.txn]) || (!r.txn && r.awb && rtByNote()['Return parcel ' + r.awb]); if (t && t.type === 'sret' && (live(t) || t.status === 'pending')) return t; const p = rpOf(r); return (p && rpLineTxn(p.c, p.i)) || null; /* a piece that came back from repacking: the entry of its receipt */ };
function rtStockTxt(r) { const p = rpOf(r); if (p && (p.l.back || 0) < p.l.sent) return 'At repacking · ' + p.c.no + (p.l.back ? ` · ${p.l.back} of ${p.l.sent} back` : ''); /* not in stock while it is out */
  const t = rtTxn(r); if (!t && p) return 'Back from repacking · not added to stock'; if (!t && r.type === 'wrong') return 'Held · send back to courier'; if (!t && r.cond === 'worn') return 'Waiting for repacking'; if (!t) return r.cond === 'wrong' ? 'Not added' : r.cond === 'dmg' ? 'Not added · claim due' : 'Not added';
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
async function rtStock(r, item, fac, fromRp) {
  if (!canS('sret', 'a')) return { err: 'you do not have the right to add sales returns' };
  if (r.cond === 'worn' && !fromRp) return { err: 'a worn or tried piece goes to Repacking first' }; // it is in no stock until it is received back from repacking (Repacking tab)
  if (r.type === 'wrong') return { err: 'a Wrong RTO goes back to the courier' };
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
    <div class="kpi card"><small>Today's returns back in stock</small><b class="pos">${num(back.length)}</b><span>${back.length ? 'added to ' + esc(Object.keys(fl).join(', ')) : 'scan the piece ID or SKU to add'}</span></div>
    ${rtPendKpi(all)}
    <div class="kpi card"><small>At repacking</small><b class="rtamb">${num(rpAtPcs())}</b><span>pieces out · ${num(rpAll().filter(c => c.status === 'open' || c.status === 'part').length)} open ${rpAll().filter(c => c.status === 'open' || c.status === 'part').length === 1 ? 'challan' : 'challans'} · ${num(rpWaiting(all).length)} waiting to send</span></div>
    <div class="kpi card"><small>Claims to raise</small><b class="neg">${num(n('raise'))}</b><span>damaged or wrong item</span></div>
    <div class="kpi card"><small>Claims waiting</small><b class="rtamb">${num(n('wait'))}</b><span>ticket open with channel</span></div>
    <div class="kpi card"><small>Claims paid</small><b>${seeMoney ? inr0(paid) : '—'}</b><span>${num(n('paid'))} ${n('paid') === 1 ? 'claim' : 'claims'} · ${num(all.length)} returns in all</span></div>`;
  $('rtKpi').classList.add('rt6', 'rt7'); /* seven cards: Pending stock and At repacking */ if (RT.kf) { RT.kf = 0; if ($('rtKpiP')) $('rtKpiP').focus({ preventScroll: true }); }
  $('rtSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.rt === RT.seg));
  ({ scan: rtScanPane, all: rtAllPane, claims: rtClaimPane, rep: rtRepPane, pack: rtPackPane, pend: rtPendPane })[RT.seg](all, t);
};
const rtMay = a => canWrite && canS('returns', a);
const rtAct = r => !rtMay('e') ? '' : r.claim === 'raise' ? `<button class="xs" data-rtedit="${esc(r.id)}">Raise claim</button>` : `<button class="xs" data-rtedit="${esc(r.id)}">Edit</button>`;
const rtSku = r => r.sku ? esc(r.sku) : '<span class="neg">Not matched</span>';
const rtTypeChip = r => rtChip(RT_TYPE[r.type] || r.type, r.type === 'rto' ? 'mut' : r.type === 'wrong' ? 'red' : 'ch');
const rtHintTxt = (type, cond) => type === 'wrong' ? 'Wrong RTO: the courier sent this by mistake. It is held apart from RTO and is not added to stock; it goes back to the courier.' : cond === 'worn' ? 'Worn or tried on: this goes to Repacking, not to the warehouse. Repacking is in the Repacking tab.' : 'Scan the AWB: the channel is found from it. Scan the piece ID too and the SKU and order number fill in; a good piece goes back into stock, a damaged one goes to Damaged, and a claim is listed to raise for damaged or wrong pieces.';
const rtNoStk = (cond, type) => cond === 'wrong' || cond === 'worn' || type === 'wrong'; // these never go straight into stock: wrong item, worn or tried (Repacking first), Wrong RTO (back to the courier)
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
  const Z = () => ({ n: 0, rto: 0, cr: 0, wr: 0, good: 0, worn: 0, dmg: 0, wrong: 0, back: 0, atrp: 0, bkrp: 0, open: 0, paid: 0 }), T = Z();
  rows.forEach(r => { const o = by[r.ch] = by[r.ch] || Z(), x = rtTxn(r), bk = x && live(x) && ((x.lines || [])[0] || {}).loc !== DMG ? 1 : 0, rp = rpOf(r), at = rp && (rp.l.back || 0) < rp.l.sent ? 1 : 0, br = rp && !at ? 1 : 0; // on a challan: still out, or all back
    [o, T].forEach(m => { m.n++; m[r.type === 'wrong' ? 'wr' : r.type]++; m[r.cond]++; m.back += bk; m.atrp += at; m.bkrp += br; if (r.claim === 'raise' || r.claim === 'wait') m.open++; if (r.claim === 'paid') m.paid += +r.amt || 0; }); });
  const tr = (c, o, b) => `<tr><td>${b ? '<b>' + c + '</b>' : c}</td>${[o.n, o.cr, o.rto, o.wr, o.good, o.worn, o.dmg, o.wrong, o.back, o.atrp, o.bkrp, o.open].map(v => `<td class="n">${num(v)}</td>`).join('')}<td class="n">${seeMoney ? inr(o.paid) : '—'}</td></tr>`;
  const panel = lsGet(rtPanelKey(), {});
  $('rtBody').innerHTML = `<div class="card pad"><h3>Returns by channel</h3>
    <div class="rtfil"><label>From<input id="rtRf" type="date" value="${esc(RT.rf)}" max="${esc(td)}"></label><label>To<input id="rtRt" type="date" value="${esc(RT.rt)}" max="${esc(td)}"></label></div>
    <div class="scroll" tabindex="0"><table id="tRtRep"><thead><tr><th>Channel</th><th class="n">Returns</th><th class="n">Customer</th><th class="n">RTO</th><th class="n">Wrong RTO</th><th class="n">Good</th><th class="n">Worn or tried</th><th class="n">Damaged</th><th class="n">Wrong item</th><th class="n">Back in stock</th><th class="n">At repacking</th><th class="n">Back from repacking</th><th class="n">Claims open</th><th class="n">Claims paid ₹</th></tr></thead>
    <tbody>${[...RT_CH, ...Object.keys(by).filter(c => !RT_CH.includes(c))].filter(c => by[c]).map(c => tr(c, by[c])).join('') || '<tr><td colspan="14" class="note">No returns in these dates.</td></tr>'}</tbody>${rows.length ? `<tfoot>${tr('Total', T, 1)}</tfoot>` : ''}</table></div></div>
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
// F04-001: a worn or tried parcel back from repacking in full, with no SKU and no piece ID, is listed here so its SKU can be chosen (the worn rule is kept for all others)
const rtRpBack = r => { const p = rpOf(r); return !!p && (p.l.back || 0) >= p.l.sent; };
const rtWornNoSku = r => r.cond === 'worn' && !r.sku && !r.pc && rtRpBack(r);
function rtPend(all) {
  const nm = [], rd = [];
  all.forEach(r => { if (r.type === 'wrong' || ((r.cond !== 'good' && r.cond !== 'dmg') && !rtWornNoSku(r)) || rtTxn(r)) return;
    const p = r.pc && V.pc && V.pc[r.pc]; if (p && (p.st === 'in' || p.st === 'dmg')) return; // this piece is in stock already, by another entry
    const it = rtItem(rtPendVal(r)); (it && !it.err ? rd : nm).push(r); });
  const by = (a, b) => cmp(b.date, a.date) || (b.at || 0) - (a.at || 0);
  return { nm: nm.sort(by), rd: rd.sort(by) };
}
function rtPendKpi(all) {
  const p = rtPend(all), n = p.nm.length + p.rd.length;
  return `<button type="button" class="kpi card" id="rtKpiP"><small>Pending stock</small><b class="${n ? 'rtamb' : 'pos'}">${num(n)}</b><span>${num(p.nm.length)} SKU not matched · ${num(p.rd.length)} ready to add</span></button>`;
}
// F04-003: the search box in Pending stock: the rows it leaves visible (Add all acts on these only)
const rtPendHit = r => { const q = RT.pq.trim().toLowerCase(); return !q || (r.awb + ' ' + (r.order || '') + ' ' + (r.sku || '')).toLowerCase().includes(q); };
function rtPendPane(all) {
  const ae = document.activeElement, aKey = ae && $('rtBody').contains(ae) && ae.dataset.pvin ? ae.dataset.pvin : ''; // the box being typed in keeps its place across a redraw
  const p = rtPend(all), hit = rtPendHit;
  const nm = p.nm.filter(hit), rd = p.rd.filter(hit), may = rtMay('e');
  Object.keys(RT.pt).forEach(k => { if (!p.rd.some(r => r.id === k)) delete RT.pt[k]; }); Object.keys(RT.pv).forEach(k => { if (!p.nm.some(r => r.id === k)) delete RT.pv[k]; });
  if (!$('rtPq')) { $('rtBody').innerHTML = `<div class="card pad"><div class="head2"><div><h3>Pending stock</h3><p class="note">Good or damaged returns that are not in stock yet. Wrong RTO and wrong item parcels are not listed here. A worn or tried parcel is listed once it is back from repacking, if it has no SKU.</p></div></div>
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
  const res = await rtStock(doc, item, fac, rtRpBack(r));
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
  if (rtBusy) return; const ids = rtPend(rtAll()).rd.filter(r => rtPendHit(r) && RT.pt[r.id]).map(r => r.id); if (!ids.length) return;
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

// ---------- Repacking: worn or tried parcels go out on a challan and come back ----------
// One record per challan (repack): { no: RP-YYMM-NNN, date, unit, status, lines: [{ rid, awb, ch, sku, pc, sent, back }], rcpts: [{ date, fac, n: [], tx: [], by, byName, at }] }.
// A worn piece is not in stock while it waits or is at repacking. When pieces come back, a receipt is saved on the challan and each
// received line with a SKU or piece ID goes into the chosen facility through a normal sales-return entry (linked in rcpts[k].tx and on the return, r.txn).
const RP_ST = { open: ['Open', 'amb'], part: ['Partly back', 'ch'], closed: ['Closed', 'grn'], cancelled: ['Cancelled', 'mut'] };
const rpAll = () => Object.values(D.repack || {});
const rpSt = c => RP_ST[c.status] ? c.status : 'open';
const rpTot = c => (c.lines || []).reduce((a, l) => { a.sent += +l.sent || 0; a.back += +l.back || 0; return a; }, { sent: 0, back: 0 });
// Which challan a return is on (a cancelled challan frees it): { c, i, l }. Built once for a redraw.
let rpIx = null;
const rpIdx = () => { if (!rpIx) { rpIx = {}; rpAll().forEach(c => { if (c.status !== 'cancelled') (c.lines || []).forEach((l, i) => { rpIx[l.rid] = { c, i, l }; }); }); Promise.resolve().then(() => { rpIx = null; }); } return rpIx; };
const rpOf = r => (r && r.id && rpIdx()[r.id]) || null;
// The stock entry of one received line: by its link, else by its note (when the link was not saved), so a piece is never added twice.
const rpTxNote = (c, k, l) => 'Return parcel ' + l.awb + ' · ' + c.no + ' #' + (k + 1);
const rpOkTxn = t => t && t.type === 'sret' && (live(t) || t.status === 'pending') ? t : null;
const rpTxnOf = (c, k, i) => { const rc = (c.rcpts || [])[k], id = rc && rc.tx && rc.tx[i]; return rpOkTxn(id && D.txns[id]) || rpOkTxn(rtByNote()[rpTxNote(c, k, c.lines[i])]); };
const rpLineTxn = (c, i) => { for (let k = 0; k < (c.rcpts || []).length; k++) { const t = c.rcpts[k].n[i] > 0 && rpTxnOf(c, k, i); if (t) return t; } return null; };
const rpNextNo = (date, tried) => { const pre = 'RP-' + date.slice(2, 4) + date.slice(5, 7) + '-'; let n = 0; rpAll().forEach(c => { if (String(c.no || '').startsWith(pre)) n = Math.max(n, parseInt(String(c.no).slice(pre.length), 10) || 0); });
  let no; do { n++; no = pre + String(n).padStart(3, '0'); } while (tried && tried.has(no)); return no; };
const rpUnits = () => [...new Set([lsGet('erpRpUnit', ''), ...rpAll().sort((a, b) => (b.at || 0) - (a.at || 0)).map(c => c.unit)].map(u => String(u || '').trim()).filter(Boolean))].slice(0, 30);
const rpByName = () => (opNow() || {}).name || (typeof PROF !== 'undefined' && PROF[me] && PROF[me].name) || '';
const rpWho = x => x.byName || (/^op:/.test(String(x.by || '')) ? ((D.ops[String(x.by).slice(3)] || {}).name || '') : '');
const rpErr = x => { const m = String(x && x.message || ''); return /on_challan: /.test(m) ? m.replace(/^.*on_challan: /, '').replace(/^r/, 'R') : failMsg(x); };
const rpWaiting = all => all.filter(r => r.cond === 'worn' && r.type !== 'wrong' && !rtTxn(r) && !rpOf(r)).sort((a, b) => cmp(b.date, a.date) || (b.at || 0) - (a.at || 0));
const rpAtPcs = () => rpAll().reduce((a, c) => c.status === 'cancelled' ? a : a + Math.max(0, rpTot(c).sent - rpTot(c).back), 0);
function rpRows() { const q = String(RT.rpq || '').trim().toLowerCase(), f = RT.rpf || 'all', ord = { open: 0, part: 0, closed: 1, cancelled: 2 };
  return rpAll().filter(c => (f === 'all' || rpSt(c) === f) && (!q || (c.no + ' ' + (c.unit || '') + ' ' + (c.lines || []).map(l => l.awb + ' ' + (l.sku || '')).join(' ')).toLowerCase().includes(q)))
    .sort((a, b) => ord[rpSt(a)] - ord[rpSt(b)] || cmp(b.date, a.date) || (b.at || 0) - (a.at || 0)); }
// What the stock column says for one line of a challan (each receipt that brought pieces of it).
function rpStockCell(c, i) { const l = c.lines[i], out = [];
  if (!l.sku && !l.pc) return '<span class="note">No SKU or piece ID: received as text only, not added to stock</span>';
  (c.rcpts || []).forEach((rc, k) => { if (!(rc.n[i] > 0)) return; const t = rpTxnOf(c, k, i);
    out.push(t ? `<span class="${t.status === 'pending' ? 'rtamb' : 'pos'}">${t.status === 'pending' ? 'Waiting for approval' : esc('Back in ' + ((t.lines || [])[0] || {}).loc)}</span> <span class="note mono">${esc(t.no)}</span>`
      : `<span class="neg">Not added to stock</span>${rtMay('a') || rtMay('e') ? ` <button type="button" class="xs" data-rbadd="${esc(c.id)}|${k}|${i}">Add to stock</button>` : ''}`); });
  return out.join('<br>') || '<span class="note">—</span>'; }

function rpCard(c) {
  const st = rpSt(c), T = rpTot(c), tid = 'tRb' + c.id.replace(/\W/g, ''), live2 = st === 'open' || st === 'part', may = live2 && (rtMay('a') || rtMay('e')), openIt = live2 || RT.rpx === c.id;
  const now = i => Math.max(0, Math.min(c.lines[i].sent - (c.lines[i].back || 0), +RT.rb[c.id + '|' + i] || 0)), nowT = c.lines.reduce((a, l, i) => a + now(i), 0);
  const head = `<div class="head2"><div><h3 class="mono" style="margin:0">${esc(c.no)}</h3><p class="note">${esc(c.unit || '')} · ${esc(fD(c.date))}${rpWho(c) ? ' · ' + esc(rpWho(c)) : ''} · ${num(c.lines.length)} ${c.lines.length === 1 ? 'AWB' : 'AWBs'} · ${num(T.sent)} sent · ${num(T.back)} back</p></div>
    <div class="sp">${rtChip(RP_ST[st][0], RP_ST[st][1])} <button type="button" class="xs" data-rpprint="${esc(c.id)}">Print challan</button>${live2 ? '' : ` <button type="button" class="xs" data-rpview="${esc(c.id)}">${openIt ? 'Hide lines' : 'Show lines'}</button>`}${admin && st === 'open' && !(c.rcpts || []).length ? ` <button type="button" class="xs b-red" data-rpcancel="${esc(c.id)}">Cancel challan</button>` : ''}</div></div>`;
  if (!openIt) return `<div class="card pad rpcard" data-rpc="${esc(c.id)}" style="margin-top:12px">${head}</div>`;
  return `<div class="card pad rpcard" data-rpc="${esc(c.id)}" style="margin-top:12px">${head}
    <div class="scroll" tabindex="0"><table id="${tid}"><thead><tr><th>AWB / tracking</th><th>SKU</th><th class="n">Sent</th><th class="n">Back so far</th>${may ? '<th>Received now</th>' : ''}<th class="n">Still with repacking</th><th>Stock</th></tr></thead>
    <tbody>${c.lines.map((l, i) => { const left = l.sent - (l.back || 0);
      return `<tr><td class="mono">${esc(l.awb)}</td><td>${l.sku ? esc(l.sku) : '<span class="neg">Not matched</span>'}</td><td class="n">${num(l.sent)}</td><td class="n">${num(l.back || 0)}</td>${may ? `<td>${left > 0 ? `<input class="rtpan" type="number" min="0" max="${left}" step="1" inputmode="numeric" data-rbin="${esc(c.id)}|${i}" value="${now(i) || ''}" placeholder="0" aria-label="Received now for ${esc(l.awb)}"> <button type="button" class="xs" data-rbq="${esc(c.id)}|${i}" data-n="all">All</button> <button type="button" class="xs" data-rbq="${esc(c.id)}|${i}" data-n="0">0</button>` : '<span class="pos">All back</span>'}</td>` : ''}<td class="n">${num(left - now(i))}</td><td>${rpStockCell(c, i)}</td></tr>`; }).join('')}</tbody>
    <tfoot><tr><td><b>Total</b></td><td></td><td class="n"><b>${num(T.sent)}</b></td><td class="n"><b>${num(T.back)}</b></td>${may ? `<td><b>${num(nowT)}</b></td>` : ''}<td class="n"><b>${num(T.sent - T.back - nowT)}</b></td><td></td></tr></tfoot></table></div>
    ${(c.rcpts || []).length ? `<p class="note" style="margin-top:8px">${c.rcpts.map((rc, k) => esc(`Receipt ${k + 1} · ${fD(rc.date)} · ${num(rc.n.reduce((a, v) => a + v, 0))} pieces · ${rc.fac}${rpWho(rc) ? ' · ' + rpWho(rc) : ''}`)).join('<br>')}</p>` : ''}
    ${st === 'cancelled' ? '<p class="note" style="margin-top:8px">Cancelled. Its parcels are back in “Waiting for repacking”.</p>' : ''}
    ${may ? `<div style="margin-top:10px"><button class="b-ind" data-rbgo="${esc(c.id)}"${nowT ? '' : ' disabled'}>Save receipt${nowT ? ' · ' + num(nowT) + ' pieces' : ''}</button></div>` : ''}</div>`;
}

function rtPackPane(all) {
  const ae = document.activeElement, inB = ae && $('rtBody').contains(ae), aKey = inB ? (ae.dataset.pkn ? 'n:' + ae.dataset.pkn : ae.dataset.rbin ? 'b:' + ae.dataset.rbin : ae.id === 'rpQ' ? '#rpQ' : '') : ''; // a typed count keeps its place across a redraw
  const td = srvToday(), rpd = RT.rpd || td, rbd = RT.rbd || td, keepFac = $('rbFac') ? $('rbFac').value : null, keepUnit = $('rpUnit') ? $('rpUnit').value : RT.rpu ?? lsGet('erpRpUnit', '');
  const waiting = rpWaiting(all), one = r => r.pc != null;
  Object.keys(RT.pk).forEach(a => { if (!waiting.some(r => r.awb === a)) delete RT.pk[a]; }); // a parcel that went onto a challan (here or on another device) leaves the selection
  const lines = waiting.filter(r => (+RT.pk[r.awb] || 0) > 0).map(r => ({ r, n: one(r) ? 1 : +RT.pk[r.awb] })), pcs = lines.reduce((a, l) => a + l.n, 0);
  const q = (r, n) => `<button type="button" class="xs${(+RT.pk[r.awb] || 0) === n ? ' on' : ''}" data-pkq="${esc(r.awb)}" data-n="${n}" aria-label="${n} pieces for ${esc(r.awb)}">${n}</button>`;
  const cs = rpAll(), counts = { open: 0, part: 0, closed: 0, all: 0 }; cs.forEach(c => { const s = rpSt(c); if (s !== 'cancelled') { counts[s]++; } counts.all++; });
  const rows = rpRows(), lim = RT.rpl || 20, mayAdd = rtMay('a');
  $('rtBody').innerHTML = `<div class="card pad"><div class="head2"><div><h3>Send out to repacking</h3><p class="note">Worn or tried pieces from “Today · scan”. Tick the AWBs, then give the pieces in each parcel: type a number or pick 2, 5 or 10.</p></div></div>
    ${waiting.length ? `<div class="scroll" tabindex="0"><table id="tPkOut"><thead><tr><th>Send</th><th>AWB / tracking</th><th>Channel</th><th>SKU</th><th class="n">Pieces</th><th>Quick pick</th></tr></thead>
      <tbody>${waiting.map(r => `<tr><td><input type="checkbox" data-pkchk="${esc(r.awb)}"${RT.pk[r.awb] != null ? ' checked' : ''}${mayAdd ? '' : ' disabled'} aria-label="Send ${esc(r.awb)}"></td><td class="mono">${esc(r.awb)}</td><td>${esc(r.ch)}</td><td>${rtSku(r)}</td>${one(r) ? `<td class="n">1</td><td class="quick"><span class="note">Piece ${esc(pcCode(r.pc))}: one piece</span></td>`
        : `<td class="n"><input class="rtpan" type="number" min="1" max="999" step="1" inputmode="numeric" data-pkn="${esc(r.awb)}" value="${(+RT.pk[r.awb] || 0) || ''}"${mayAdd ? '' : ' disabled'} aria-label="Pieces for ${esc(r.awb)}"></td><td class="quick">${mayAdd ? [2, 5, 10].map(n => q(r, n)).join(' ') : ''}</td>`}</tr>`).join('')}</tbody></table></div>`
      : '<p class="note">No worn or tried parcel is waiting. Scan one in “Today · scan” with condition “Worn or tried”.</p>'}
    ${mayAdd ? `<h3 style="margin-top:14px">Challan preview</h3>
    <div class="rtfil"><label>Challan no. · given on save<input class="mono" value="${esc(rpNextNo(rpd))}" readonly aria-readonly="true"></label>
      <label>Repacking unit<input id="rpUnit" maxlength="40" list="dlRpUnit" autocomplete="off" value="${esc(keepUnit || '')}" placeholder="Unit name, e.g. Repack bench 1"><datalist id="dlRpUnit">${rpUnits().map(u => `<option value="${esc(u)}"></option>`).join('')}</datalist></label>
      <label>Date<input id="rpDate" type="date" value="${esc(rpd)}" max="${esc(td)}"></label></div>
    ${lines.length ? `<div class="scroll" tabindex="0" style="margin-top:8px"><table id="tPkPrev"><thead><tr><th>AWB / tracking</th><th>SKU</th><th class="n">Pieces sent</th></tr></thead>
      <tbody>${lines.map(l => `<tr><td class="mono">${esc(l.r.awb)}</td><td>${rtSku(l.r)}</td><td class="n">${num(l.n)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td><b>${num(lines.length)} ${lines.length === 1 ? 'AWB' : 'AWBs'}</b></td><td></td><td class="n"><b>${num(pcs)} pieces</b></td></tr></tfoot></table></div>` : '<p class="note" style="margin-top:8px">Pick pieces above. The AWBs with pieces show here.</p>'}
    <p class="rtinfo" style="margin-top:10px">Selected: ${num(lines.length)} AWB · ${num(pcs)} pieces</p>
    <div style="margin-top:10px"><button class="b-ind" id="rpGo" data-pkgo="1"${lines.length ? '' : ' disabled'}>Create repacking challan</button></div>
    <p class="note" style="margin-top:10px">A worn piece is not in stock while it waits or is at repacking. It goes into stock when it is received back below. A parcel is on one challan only.</p>` : '<p class="note" style="margin-top:10px">You can see repacking but not make a challan.</p>'}</div>
    <div class="card pad" style="margin-top:12px"><div class="head2"><div><h3>Back from repacking</h3>
      <p class="note">Enter what came back against its challan and save a receipt. A challan can be received in parts: short pieces stay open on it. Each received piece with a SKU or piece ID goes into the stock picked here, through a sales-return entry.</p></div><div class="sp"><button data-x="xlsx"${can('export') ? '' : ' class="hide"'}>Excel</button></div></div>
      <div class="rtfil"><label>Received pieces go to${rtFacSel('rbFac')}</label><label>Receipt date<input id="rbDate" type="date" value="${esc(rbd)}" max="${esc(td)}"></label>
        <label>Search<input id="rpQ" type="search" placeholder="Challan no. or AWB" value="${esc(RT.rpq || '')}"></label></div>
      <div class="stchips" style="margin-top:8px">${[['open', 'Open'], ['part', 'Partly back'], ['closed', 'Closed'], ['all', 'All']].map(([k, l]) => `<button type="button" class="chip${(RT.rpf || 'all') === k ? ' on' : ''}" data-rpf="${k}">${l} · ${num(counts[k])}</button>`).join('')}</div>
      <div id="rpCards">${rows.slice(0, lim).map(rpCard).join('') || `<p class="note" style="margin-top:10px">${cs.length ? 'Nothing matches.' : 'No repacking challan is saved yet. Once one is saved it shows here with its lines, so you can enter what comes back.'}</p>`}</div>
      ${rows.length > lim ? `<div style="margin-top:10px"><button id="rpMoreB">Show ${num(Math.min(20, rows.length - lim))} more</button></div>` : ''}
      <p class="note" style="margin-top:12px">Corrections: an admin can cancel a challan while nothing is received on it; its parcels then go back to “Waiting for repacking”. A saved receipt cannot be changed here: to take the pieces out of stock again, cancel the stock entry in Stock → Sales returns.</p></div>`;
  ['tPkOut', 'tPkPrev', ...rows.slice(0, lim).map(c => 'tRb' + c.id.replace(/\W/g, ''))].forEach(id => { if ($(id)) cardify($(id)); });
  if (keepFac != null && $('rbFac') && [...$('rbFac').options].some(o => o.value === keepFac)) $('rbFac').value = keepFac;
  if (aKey) { const el = aKey === '#rpQ' ? $('rpQ') : $('rtBody').querySelector(aKey.startsWith('n:') ? `[data-pkn="${CSS.escape(aKey.slice(2))}"]` : `[data-rbin="${CSS.escape(aKey.slice(2))}"]`); if (el) { el.focus({ preventScroll: true }); if (aKey === '#rpQ') try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) {} } }
}
const rpDateBad = d => !d || d > srvToday() ? 'Choose a date, not after today.' : locked(d) ? `Entries up to ${fD(SET().lockDate)} are locked by the admin.` : !admin && +SET().backDays > 0 && d < addDays(srvToday(), -(+SET().backDays)) ? `You can enter dates up to ${SET().backDays} day(s) back only. Ask an admin.` : '';
// Save the challan. Its number is the next of the month; if another device took it in the same moment, the next one is tried.
async function rpCreate() {
  if (rtBusy || !rtMay('a')) return; const all = rtAll(), waiting = rpWaiting(all), unit = ($('rpUnit') ? $('rpUnit').value : '').trim().replace(/\s+/g, ' '), date = RT.rpd || srvToday();
  const lines = waiting.filter(r => (+RT.pk[r.awb] || 0) > 0).map(r => ({ rid: r.id, awb: r.awb, ch: r.ch, sku: r.sku || '', ...(r.pc != null ? { pc: r.pc } : {}), sent: r.pc != null ? 1 : Math.floor(+RT.pk[r.awb]), back: 0 }));
  if (!lines.length) return toast('Tick at least one AWB and give its pieces.');
  if (lines.some(l => !(l.sent >= 1 && l.sent <= 999))) return toast('Pieces must be a whole number from 1 to 999.');
  if (lines.length > 200) return toast('A challan takes up to 200 AWBs. Make a second challan for the rest.');
  if (!unit) { $('rpUnit').focus(); return toast('Write the repacking unit the pieces go to.'); }
  const bad = rpDateBad(date); if (bad) return toast(bad);
  rtBusy = true; const b = $('rpGo'); if (b) b.disabled = true; const id = uid('rp'), tried = new Set();
  try {
    let no; for (let n = 0; ; n++) { no = rpNextNo(date, tried);
      try { await put('repack', id, { no, date, unit, status: 'open', lines, rcpts: [], by: me, byName: rpByName(), at: Date.now() }); break; }
      catch (x) { if (n < 5 && /duplicate_no/.test(String(x && x.message || ''))) { tried.add(no); continue; } throw x; } }
    lsSet('erpRpUnit', unit); RT.rpu = unit; RT.pk = {}; RT.rpd = ''; RT.rpf = 'all'; RT.rpq = ''; RT.rpNew = id;
    logIt(`Repacking challan ${no}: ${lines.length} AWB to ${unit}`, lines.reduce((a, l) => a + l.sent, 0));
    toast(`Challan ${no} saved. Print it to send with the goods.`);
  } catch (x) { toast(rpErr(x)); } finally { rtBusy = false; refresh(); if (RT.rpNew) { const el = $('rtBody').querySelector(`[data-rpc="${CSS.escape(RT.rpNew)}"]`); RT.rpNew = ''; if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); } }
}
// One received line into stock: a sales-return entry of the pieces that came back in that receipt. Returns { id, pending } or { err } or { skip }.
async function rpStock1(c, k, i) {
  const l = c.lines[i], rc = c.rcpts[k], r = D.returns[l.rid] || {}; if (!l.sku && !l.pc) return { skip: 1 };
  const have = rpTxnOf(c, k, i); if (have) return { id: have.id, pending: have.status === 'pending' };
  if (!canS('sret', 'a')) return { err: 'you do not have the right to add sales returns' };
  const item = rtItem(l.pc ? pcCode(l.pc) : l.sku); if (!item || item.err) return { err: item ? item.err : 'no SKU' };
  const mk = no => saveEntry({ type: 'sret', no, date: rc.date, party: item.party || l.ch, ref: r.order || item.order || l.awb, reason: r.type === 'rto' ? 'RTO (not delivered)' : 'Other', note: rpTxNote(c, k, l), fac: rc.fac,
    lines: [{ code: item.code, pid: item.pid, size: item.size, qty: item.n ? 1 : rc.n[i], cond: 'Good', loc: rc.fac, rate: item.n ? item.rate || 0 : rtRate(item.pid, item.size, r.order || item.order), ser: item.n ? [item.n] : [] }] });
  let res; const tried = new Set(); for (let n = 0; ; n++) { const no = nextNo('sret', rc.date, null, tried); try { res = await mk(no); break; } catch (x) { if (n < 3 && /duplicate_no/.test(String(x && x.message || ''))) { tried.add(no); continue; } return { err: failMsg(x) }; } }
  return typeof res === 'string' ? { err: res } : res;
}
// Stock entries for the lines of receipt k (all, or one line), then their links on the challan and on the returns in one save.
async function rpStockRcpt(cid, k, only) {
  const c = D.repack[cid], out = { added: 0, pending: 0, errs: [] }, links = {}; if (!c || !c.rcpts[k]) return out;
  for (let i = 0; i < c.lines.length; i++) { if (!(c.rcpts[k].n[i] > 0) || (only != null && only !== i)) continue;
    const res = await rpStock1(c, k, i); if (res.skip) continue; if (res.err) { out.errs.push(c.lines[i].awb + ' · ' + res.err); continue; }
    links[i] = res.id; if (res.pending) out.pending++; else out.added++; }
  const cur = D.repack[cid]; if (!cur || !Object.keys(links).length) return out;
  const doc = strip(cur); doc.rcpts = doc.rcpts.map((rc, j) => j === k ? { ...rc, tx: c.lines.map((_, i) => links[i] || (rc.tx || [])[i] || '') } : rc);
  if (JSON.stringify(doc.rcpts) === JSON.stringify(cur.rcpts)) return out;
  const ops = [['repack', cid, doc]]; Object.entries(links).forEach(([i, id]) => { const r = D.returns[c.lines[i].rid]; if (r && !r.txn) ops.push(['returns', r.id, { ...strip(r), txn: id }]); });
  try { await putMany(ops); } catch (x) { console.warn('repacking: stock link not saved', x); } // the entry is still found by its note, so it is not added twice
  return out;
}
async function rpReceive(cid) {
  const c = D.repack[cid]; if (rtBusy || !c || !(rtMay('a') || rtMay('e'))) return;
  const n = c.lines.map((l, i) => Math.max(0, Math.min(l.sent - (l.back || 0), Math.floor(+RT.rb[cid + '|' + i] || 0)))), tot = n.reduce((a, v) => a + v, 0);
  if (!tot) return toast('Enter how many pieces came back.');
  const fac = $('rbFac') ? $('rbFac').value : '', date = RT.rbd || srvToday();
  if (!fac) { $('rbFac').focus(); return toast('Choose the facility the pieces go to.'); }
  const bad = rpDateBad(date) || (date < c.date ? 'The receipt date cannot be before the challan date.' : ''); if (bad) return toast(bad);
  rtBusy = true; let msg = '';
  try {
    const k = (c.rcpts || []).length, doc = strip(c); doc.rcpts = [...(c.rcpts || []), { date, fac, n, tx: n.map(() => ''), by: me, byName: rpByName(), at: Date.now() }]; doc.lines = c.lines.map((l, i) => ({ ...l, back: (l.back || 0) + n[i] }));
    await put('repack', cid, doc); lsSet('erpRtFac', fac); c.lines.forEach((_, i) => delete RT.rb[cid + '|' + i]);
    logIt(`Repacking challan ${c.no}: received back`, tot);
    const res = await rpStockRcpt(cid, k), text = c.lines.filter((l, i) => n[i] > 0 && !l.sku && !l.pc).length;
    msg = 'Receipt saved.' + (res.added ? ' Pieces are back in ' + fac + '.' : '') + (res.pending ? ' The stock entry waits for approval.' : '') + (text ? ` ${text} without SKU: received as text only.` : '');
    if (res.errs.length) msg = 'Receipt saved, but the piece was not added to stock: ' + res.errs[0] + (res.errs.length > 1 ? ` · +${res.errs.length - 1}` : '');
  } catch (x) { msg = rpErr(x); } finally { rtBusy = false; refresh(); }
  toast(msg);
}
async function rpAddStock(key) { const [cid, k, i] = key.split('|'), c = D.repack[cid]; if (rtBusy || !c) return;
  if (!canS('sret', 'a')) return toast('Adding a piece back into stock needs the Sales return: Add right.');
  rtBusy = true; let msg = '';
  try { const res = await rpStockRcpt(cid, +k, +i); msg = res.errs.length ? 'The piece was not added to stock: ' + res.errs[0] : res.pending ? 'Saved. The stock entry waits for approval.' : 'Saved. Piece is back in ' + c.rcpts[+k].fac + '.'; }
  catch (x) { msg = failMsg(x); } finally { rtBusy = false; refresh(); }
  toast(msg);
}
async function rpCancel(cid) { const c = D.repack[cid]; if (!c || !admin || rtBusy) return;
  if ((c.rcpts || []).length) return toast('This challan has pieces received back: it cannot be cancelled.');
  if (!(await confirm2('Cancel challan ' + c.no + '?', `Its ${c.lines.length} ${c.lines.length === 1 ? 'parcel goes' : 'parcels go'} back to “Waiting for repacking”. The number ${c.no} is not used again.`, 'Cancel challan'))) return;
  rtBusy = true;
  try { await put('repack', cid, { ...strip(D.repack[cid] || c), status: 'cancelled', cancelledBy: me, cancelledAt: Date.now() }); logIt(`Cancelled repacking challan ${c.no}`); toast('Challan ' + c.no + ' cancelled.'); }
  catch (x) { toast(rpErr(x)); } finally { rtBusy = false; refresh(); }
}
// The challan on paper, to send with the goods (the app's own PDF / print page).
function rpPrint(cid) { const c = D.repack[cid]; if (!c) return; const T = rpTot(c), st = rpSt(c);
  return doPdf({ title: 'Repacking challan ' + c.no, h: ['#', 'AWB / tracking', 'Channel', 'SKU', 'Piece ID', 'Pieces sent', 'Received back'],
    rows: c.lines.map((l, i) => [i + 1, l.awb, l.ch, l.sku || '', l.pc ? pcCode(l.pc) : '', l.sent, l.back || 0]), foot: ['', 'Total', '', '', '', T.sent, T.back] },
    [`${SET().company || ''}`, `Challan no.: ${c.no}    Date: ${fD(c.date)}    Status: ${RP_ST[st][0]}`, `Repacking unit: ${c.unit || ''}`, `Parcels: ${c.lines.length}    Pieces sent: ${T.sent}${rpWho(c) ? '    Made by: ' + rpWho(c) : ''}`], { portrait: true, sign: true, tail: (c.rcpts || []).map((rc, k) => `Receipt ${k + 1}: ${fD(rc.date)}, ${rc.n.reduce((a, v) => a + v, 0)} pieces, into ${rc.fac}`) });
}
const rpExport = () => ({ title: 'Repacking challans', sheet: 'Repacking', h: ['Challan no.', 'Date', 'Repacking unit', 'Status', 'AWB / tracking', 'Channel', 'SKU', 'Piece ID', 'Pieces sent', 'Received back', 'Still with repacking', 'Last receipt', 'Stock', 'Made by'],
  rows: rpRows().flatMap(c => c.lines.map((l, i) => { const lr = (c.rcpts || []).filter(rc => rc.n[i] > 0).pop(), t = rpLineTxn(c, i);
    return [c.no, c.date, c.unit || '', RP_ST[rpSt(c)][0], l.awb, l.ch, l.sku || '', l.pc ? pcCode(l.pc) : '', l.sent, l.back || 0, c.status === 'cancelled' ? 0 : l.sent - (l.back || 0), lr ? lr.date : '', t ? (t.status === 'pending' ? 'Waiting for approval' : 'Back in ' + ((t.lines || [])[0] || {}).loc) : (l.back || 0) > 0 ? (l.sku || l.pc ? 'Not added to stock' : 'Received as text only') : '', rpWho(c)]; })) });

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
  const r = D.returns[id]; if (!r) return; if (!rtMay('e')) return toast('You do not have permission for this.'); const t = rtTxn(r), rp = rpOf(r), fix = t || rp; /* on a repacking challan: what the parcel is stays as the challan has it */
  $('rtDlgT').textContent = 'Return ' + r.awb;
  $('rtDlgB').innerHTML = `<div class="g2"><label>Channel<select id="rtEch">${RT_CH.map(c => `<option${r.ch === c ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
    <label>Return date<input id="rtEdate" type="date" required value="${esc(r.date)}" max="${esc(srvToday())}"${fix ? ' disabled' : ''}></label>
    <label>Return type<select id="rtEtype"${fix ? ' disabled' : ''}>${rtOpt(RT_TYPE, r.type)}</select></label>
    <label>Condition<select id="rtEcond"${fix ? ' disabled' : ''}>${rtOpt(RT_COND, r.cond)}</select></label>
    <label>Order ID<input id="rtEorder" maxlength="80" value="${esc(r.order || '')}"></label>
    <label>${t ? 'SKU' : 'SKU or piece ID'}<input id="rtEsku" maxlength="60" list="dlSku" value="${esc(r.sku || '')}" placeholder="368_L"${fix ? ' disabled' : ''}></label>
    ${fix ? '' : `<label>Stock goes to${rtFacSel('rtEfac')}</label><label class="chk"><input type="checkbox" id="rtEstk"${canS('sret', 'a') && !rtNoStk(r.cond, r.type) ? '' : ' disabled'}> Add this piece back to stock</label>`}
    <label>Claim<select id="rtEclaim"><option value="">No claim</option>${rtOpt(RT_CLAIM, r.claim || '')}</select></label>
    <label>Ticket ID<input id="rtEticket" maxlength="40" value="${esc(r.ticket || '')}"></label>
    ${seeMoney ? `<label>Claim amount ₹<input id="rtEamt" type="number" min="0" step="0.01" value="${esc(r.amt ?? '')}"></label>` : ''}
    <label>Note<input id="rtEnote" maxlength="300" value="${esc(r.note || '')}"></label></div>
    ${fix ? '' : `<p class="note" id="rtEstkN"${r.cond === 'worn' ? '' : ' hidden'}>Worn or tried: this piece is not added to stock here. It goes to Repacking and comes into stock when it is received back.</p>`}
    ${t ? `<p class="note">Stock entry ${esc(t.no)}: ${esc(rtStockTxt(r))}. To change the condition, SKU or date, change or cancel that entry in Stock → Sales returns.</p>` : ''}${rp ? `<p class="note">On repacking challan ${esc(rp.c.no)}: ${esc(rtStockTxt(r))}. Its condition, SKU and date cannot be changed here. The piece goes into stock when it is received back in the Repacking tab.</p>` : ''}`;
  // F04-005: a Good return changed to Damaged or Wrong item gets "To raise" on screen; an explicit "No claim" is kept as chosen
  if ($('rtEcond')) $('rtEcond').onchange = () => { const c = $('rtEcond').value; if (c !== 'good' && c !== 'worn' && r.cond === 'good' && !$('rtEclaim').value) $('rtEclaim').value = 'raise'; };
  $('rtDel').hidden = !admin; $('rtDlg').dataset.id = id; $('rtErr').textContent = ''; $('rtDlg').showModal();
}
$('rtForm').onsubmit = async e => {
  e.preventDefault(); const id = $('rtDlg').dataset.id, r = D.returns[id]; if (!r || rtBusy) return;
  if (!rtMay('e')) return $('rtErr').textContent = 'You have view-only access.'; /* R271 */
  const v = i => $(i).value.trim(), cond = v('rtEcond'), had = rtTxn(r); let claim = v('rtEclaim');
  if (cond === 'good' && r.cond !== 'good' && claim === 'raise' && r.claim === 'raise' && !v('rtEticket')) claim = ''; // back to Good: the claim that was listed by itself goes away
  const doc = { ...strip(r), ch: v('rtEch'), date: v('rtEdate'), type: v('rtEtype'), cond, order: v('rtEorder'), sku: v('rtEsku'), claim, ticket: v('rtEticket'), note: v('rtEnote') };
  if ($('rtEamt')) { const a = $('rtEamt').value; if (a === '') delete doc.amt; else if (!(+a >= 0) || +a > 1e7) return $('rtErr').textContent = 'The amount must be a number from 0 to 10000000.'; else doc.amt = Math.round(+a * 100) / 100; } /* R271: no negative or unbounded claim amount */
  if (!doc.date || doc.date > srvToday()) return $('rtErr').textContent = 'Choose a return date, not after today.';
  if (locked(doc.date) || (had && locked(r.date))) return $('rtErr').textContent = `Entries up to ${fD(SET().lockDate)} are locked by the admin.`; /* R271: the same lock date as the challans */
  if (!admin && +SET().backDays > 0 && doc.date < addDays(srvToday(), -(+SET().backDays))) return $('rtErr').textContent = `You can enter dates up to ${SET().backDays} day(s) back only. Ask an admin.`;
  if (claim === 'paid' && r.claim !== 'paid' && (!seeMoney || !(doc.amt > 0))) return $('rtErr').textContent = 'Write the amount that was paid. Only a user who can see money can mark a claim as paid.'; /* R271: no paid claim with 0 */
  const onRp = rpOf(r); if (onRp && (doc.cond !== r.cond || doc.date !== r.date || doc.sku !== (r.sku || ''))) return $('rtErr').textContent = `This return is on repacking challan ${onRp.c.no}. Its condition, SKU and date cannot be changed here.`;
  let item = null; const want = !had && !onRp && $('rtEstk') && $('rtEstk').checked && !rtNoStk(cond, doc.type) && doc.sku, fac = $('rtEfac') ? $('rtEfac').value : '';
  if (!had && !onRp && doc.sku) { const it = rtItem(r.pc && doc.sku === (r.sku || '') ? pcCode(r.pc) : doc.sku); /* the scanned piece ID is kept on the record: use it, not only the SKU text */ if (it && !it.err) { item = it; doc.sku = it.code; if (it.n) doc.pc = it.n; else delete doc.pc; if (it.order && !doc.order) doc.order = String(it.order).slice(0, 80); } else if (want) return $('rtErr').textContent = it.err + ' Untick “Add this piece back to stock” to save it as text only.'; }
  if (want && !fac) return $('rtErr').textContent = 'Choose the facility the piece goes back to.';
  if (!had) delete doc.txn; else if (!doc.txn) doc.txn = had.id; // found by its note: write the missing link now
  rtBusy = true; $('rtSave').disabled = true;
  try { await put('returns', id, doc); let msg = 'Return saved.';
    if (want && item) { const res = await rtStock(doc, item, fac);
      if (res.err) msg = 'Return saved, but the piece was not added to stock: ' + res.err;
      else { lsSet('erpRtFac', fac); await put('returns', id, { ...strip(D.returns[id] || doc), txn: res.id }); msg = res.pending ? 'Saved. The stock entry waits for approval.' : cond === 'dmg' ? 'Saved. Piece is in Damaged.' : 'Saved. Piece is back in ' + fac + '.'; } }
    $('rtDlg').close(); toast(msg); } catch (x) { $('rtErr').textContent = failMsg(x); } finally { rtBusy = false; $('rtSave').disabled = false; refresh(); }
};
$('rtDlgB').addEventListener('change', e => { if (e.target.id !== 'rtEcond' && e.target.id !== 'rtEtype') return; const b = $('rtEstk'); if (!b) return; // the tick box follows the condition and type
  const no = rtNoStk($('rtEcond').value, $('rtEtype').value); const was = b.disabled; b.disabled = no || !canS('sret', 'a'); if (b.disabled) b.checked = false; else if (was) b.checked = true; if ($('rtEstkN')) $('rtEstkN').hidden = $('rtEcond').value !== 'worn'; });
$('rtCancel').onclick = () => $('rtDlg').close();
$('rtDel').onclick = async () => { const id = $('rtDlg').dataset.id, r = D.returns[id]; if (!r || !admin) return;
  if (rpOf(r)) return toast(`This return is on repacking challan ${rpOf(r).c.no}. It cannot be deleted while it is on a challan.`);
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
  if (g('[data-pkq]')) { const b = g('[data-pkq]'); if (!rtMay('a')) return; RT.pk[b.dataset.pkq] = +b.dataset.n; return refresh(); }
  if (g('[data-pkgo]')) return rpCreate();
  if (g('[data-rbq]')) { const b = g('[data-rbq]'), [cid, i] = b.dataset.rbq.split('|'), l = ((D.repack[cid] || {}).lines || [])[+i]; if (l) RT.rb[b.dataset.rbq] = b.dataset.n === 'all' ? l.sent - (l.back || 0) : 0; return refresh(); }
  if (g('[data-rbgo]')) return rpReceive(g('[data-rbgo]').dataset.rbgo);
  if (g('[data-rbadd]')) return rpAddStock(g('[data-rbadd]').dataset.rbadd);
  if (g('[data-rpprint]')) return rpPrint(g('[data-rpprint]').dataset.rpprint);
  if (g('[data-rpcancel]')) return rpCancel(g('[data-rpcancel]').dataset.rpcancel);
  if (g('[data-rpview]')) { const id = g('[data-rpview]').dataset.rpview; RT.rpx = RT.rpx === id ? '' : id; return refresh(); }
  if (g('[data-rpf]')) { RT.rpf = g('[data-rpf]').dataset.rpf; RT.rpl = 20; return refresh(); }
  if (g('#rpMoreB')) { RT.rpl = (RT.rpl || 20) + 20; return refresh(); }
  if (g('#rtMoreB')) { RT.lim += 200; return refresh(); }
});
// Enter after the AWB goes to the piece box; Enter there (even empty) saves. A scanner sends Enter by itself.
$('rtBody').addEventListener('keydown', e => { if (e.key !== 'Enter') return; if (e.target.id === 'rtAwb') { e.preventDefault(); if (e.target.value.trim()) $('rtPc').focus(); } else if (e.target.id === 'rtPc') { e.preventDefault(); rtSaveScan(); } });
$('rtBody').addEventListener('change', e => { const t = e.target;
  if (t.dataset.pkn) { const a = t.dataset.pkn, v = Math.min(999, Math.floor(+t.value || 0)); if (+t.value > 999) toast('Pieces must be a whole number from 1 to 999.'); if (v > 0) RT.pk[a] = v; else delete RT.pk[a]; return refresh(); }
  if (t.dataset.rbin) { const [cid, i] = t.dataset.rbin.split('|'), l = ((D.repack[cid] || {}).lines || [])[+i]; if (l) { const left = l.sent - (l.back || 0), v = Math.floor(+t.value || 0); if (v > left) toast(`Only ${left} ${left === 1 ? 'piece is' : 'pieces are'} still with repacking for ${l.awb}.`); RT.rb[t.dataset.rbin] = Math.max(0, Math.min(left, v)); } return refresh(); }
  if (t.id === 'rpUnit') { RT.rpu = t.value.trim(); return; }
  if (t.id === 'rpDate') { RT.rpd = t.value && t.value <= srvToday() ? t.value : srvToday(); return refresh(); }
  if (t.id === 'rbDate') { RT.rbd = t.value && t.value <= srvToday() ? t.value : srvToday(); return refresh(); }
  if (t.id === 'rbFac') return;
  if (t.dataset.pkchk) { const a = t.dataset.pkchk; if (t.checked) RT.pk[a] = RT.pk[a] || 1; else delete RT.pk[a]; return refresh(); }
  if (t.id === 'rtType') RT.type = t.value; else if (t.id === 'rtCh') RT.ch = t.value; else if (t.id === 'rtCond') RT.cond = t.value;
  if ((t.id === 'rtType' || t.id === 'rtCond') && $('rtHint')) $('rtHint').textContent = rtHintTxt(RT.type, RT.cond);
  else if (t.id === 'rtRf' || t.id === 'rtRt') { fixSwap('rtRf', 'rtRt'); /* From after To: swapped and said, as on the other screens */ RT.rf = $('rtRf').value || RT.rf; RT.rt = $('rtRt').value || RT.rt; refresh(); }
  else if (t.dataset.rtpan) { const p = lsGet(rtPanelKey(), {}); p[t.dataset.rtpan] = t.value; lsSet(rtPanelKey(), p); refresh(); }
  else if (['rtFch', 'rtFtype', 'rtFcond', 'rtFrom', 'rtTo'].includes(t.id)) { RT.fch = $('rtFch').value; RT.ftype = $('rtFtype').value; RT.fcond = $('rtFcond').value; RT.from = $('rtFrom').value; RT.to = $('rtTo').value; RT.lim = 200; refresh(); } });
$('rtBody').addEventListener('input', e => { if (e.target.id === 'rtQ') { RT.q = e.target.value; RT.lim = 200; renderTab(); } else if (e.target.id === 'rpQ') { RT.rpq = e.target.value; RT.rpl = 20; renderTab(); } }); // only the list is redrawn, not the whole screen
EXPORTS.returns = () => !can('export') || !canS('returns') /* no download without the export right */ ? null : RT.seg === 'pack' ? rpExport() : RT.seg !== 'all' ? null : { title: 'Returns register', sheet: 'Returns', h: ['Date', 'AWB / tracking', 'Channel', 'Order ID', 'SKU', 'Type', 'Condition', 'Stock', 'Claim', 'Ticket ID', 'Claim amount', 'Note', 'By'],
  rows: rtFilterRows(rtAll()).map(r => [r.date, r.awb, r.ch, r.order || '', r.sku || '', RT_TYPE[r.type], RT_COND[r.cond], rtStockTxt(r), RT_CLAIM[r.claim] || '', r.ticket || '', seeMoney && r.amt != null ? r.amt : '', r.note || '', rtBy(r)]) };
