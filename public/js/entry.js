/* Entries: one dialog for every challan type and for purchase / sales orders. */
let E = { type: 'in', id: null, lines: [], link: null, att: undefined };
const eOpen = () => $('eDlg').open;
const isOrder = t => t === 'po' || t === 'so';
const blankLine = () => ({ code: '', pid: '', size: '', loc: '', to: '', qty: '', rate: '', lot: '', cond: 'Good', tcode: '', tpid: '', tsize: '' });
// the numbers in use: rebuilt only when the data changed (nextNo used to rebuild it on every window open)
let usedSet = null, usedDV = -1;
const normNo = s => String(s ?? '').trim().toLowerCase(); // numbers match whatever the case or the spaces around them
function usedNos() { if (!usedSet || usedDV !== DV || dirty) { usedDV = DV; usedSet = new Set([...Object.values(D.txns), ...Object.values(D.po), ...Object.values(D.so)].map(t => normNo(t.no))); } return usedSet; }
function nextNo(type, date, pre0, more) {
  const pre = (pre0 || TYPE[type].pre()) + date.slice(8, 10) + date.slice(5, 7) + date.slice(2, 4) + '-'; // day, month and year: CH-091226-01
  const used = usedNos(); let n = 1;
  while (used.has(normNo(pre + pad(n))) || (more && [...more].some(x => normNo(x) === normNo(pre + pad(n))))) n++; return pre + pad(n);
}
const rateKind = type => TYPE[type].rate;
const showRate = type => rateKind(type) === 'sale' || ((rateKind(type) === 'buy' || rateKind(type) === 'value') && seeMoney); // value: the transfer value is cost, so only for users who may see prices
const facMode = type => TYPE[type].fac;
const stockFacs = (k, type) => [...V.fac, ...(type === 'pret' || type === 'adj' ? [DMG] : [])].map(f => [f, V.stock[k + '|' + f] || 0]).filter(x => (type === 'adj' || x[1] > 0) && (!myFacs || myFacs.includes(x[0]) || x[0] === DMG));

// batch 2 bug 77: the label's text is set in its first text node; if there is none, one is made (no crash on another layout)
const setLbl = (el, txt) => { const n = el.firstChild; if (n && n.nodeType === 3) n.textContent = txt; else el.insertBefore(document.createTextNode(txt), n || null); };
function openEntry(type, id, pre) {
  if (!canWrite) return toast('You have view-only access.');
  if (!canS(type, id ? 'e' : 'a')) return toast(id ? 'You do not have permission to edit this.' : 'You do not have permission to add this.');
  const cfg = TYPE[type], col = isOrder(type) ? D[type] : D.txns, t = id ? col[id] : null;
  E = { type, id: id || null, lines: [], link: t ? (t.po || t.so || null) : null, att: undefined };
  $('eTitle').textContent = t ? `Edit ${cfg.n.toLowerCase()} ${t.no}` : cfg.n === 'Inward' ? 'Add Inward Stock' : cfg.n === 'Dispatch' ? 'Dispatch Stock Out' : cfg.n;
  const sh = (id, on) => $(id).classList.toggle('hide', !on);
  { const L = $('eImpL'); if (L) L.textContent = 'Lines from Excel (SKU, Qty' + (rateKind(type) || isOrder(type) ? ', Rate)' : ')'); } /* N87 */ sh('ePartyL', !!cfg.party); sh('eRefL', !!cfg.ref); sh('eDueL', isOrder(type)); sh('eFacL', !isOrder(type)); { const L = $('eFacL'); if (L && L.firstChild && L.firstChild.nodeType === 3) L.firstChild.textContent = facMode(type) === 'input' ? 'Storage facility (all lines)' : type === 'adj' || type === 'conv' ? 'Facility (all lines)' : 'From facility (all lines)'; }
  sh('eToL', type === 'tr'); sh('eTStyleL', type === 'conv'); $('eTStyle').value = ''; if (type === 'conv') $('dlStyle').innerHTML = V.prods.filter(p => p.active !== false).map(p => `<option value="${esc(p.code)}">${esc([p.name, p.color].filter(Boolean).join(' · '))}</option>`).join(''); sh('eReasonL', !!cfg.reason); sh('eChgL', type === 'in' && seeMoney); sh('eGstL', type === 'out'); sh('eGstL2', type === 'out');
  sh('eLinkL', (type === 'in' && canS('po')) || (type === 'out' && canS('so'))); sh('eAttL', !isOrder(type)); sh('eStyleL', true); sh('eScanL', true);
  if (cfg.party) setLbl($('ePartyL'), cfg.party);
  if (cfg.ref) setLbl($('eRefL'), cfg.ref);
  if (cfg.reason) $('eReason').innerHTML = cfg.reason.map(r => `<option>${esc(r)}</option>`).join('');
  $('eSave').className = cfg.btn; $('eSave').textContent = isOrder(type) ? 'Save order' : type === 'in' ? 'Save inward challan' : type === 'out' ? 'Save dispatch' : 'Save ' + (type === 'conv' ? 'SKU change' : cfg.n.toLowerCase());
  $('eDate').value = t ? t.date : (pre && pre.date) || srvToday(); $('eNo').value = t ? t.no : nextNo(type, $('eDate').value); E.autoNo = t ? null : $('eNo').value; /* the number the app chose: a date change may replace only this one, never a typed number */
  fillPick('eParty', ['in', 'pret', 'po'].includes(type) ? 'ven' : 'cus', t ? t.party || '' : (pre && pre.party) || ''); $('eRef').value = t ? t.ref || '' : ''; $('eNote').value = t ? t.note || '' : '';
  $('eDue').value = t ? t.due || '' : ''; { const fl = facList(), to0 = t && t.lines && t.lines[0] ? t.lines[0].to || '' : ''; $('eFac').innerHTML = facOpts('', 'Choose facility…'); $('eFac').value = t ? '' : (fl.length === 1 ? fl[0] : fl.includes(lsGet('erpEFac', '')) ? lsGet('erpEFac', '') : ''); /* a new entry starts on the facility used last time */ $('eTo').innerHTML = facOpts(to0, 'Choose facility…'); $('eTo').value = to0; }
  if (cfg.reason) $('eReason').value = t && t.reason ? t.reason : cfg.reason[0];
  $('eChg').value = t && type === 'in' ? (D.txnprice[t.id] || {}).extra || '' : '';
  $('eBGst').value = t ? t.bgst || '' : ''; $('eBState').value = t ? t.bstate || '' : '';
  $('eAtt').value = ''; $('eAttP').innerHTML = ''; $('eScan').value = ''; $('eStyle').value = '';
  fillLink();
  if (t) { const rates = type === 'in' || type === 'pret' ? ((D.txnprice[t.id] || {}).rates || []) : null;
    E.lines = (t.lines || []).map((l, i) => { const p = D.products[l.pid]; return { code: p ? skuCode(p, l.size) : '', pid: l.pid, size: l.size, loc: l.loc || '', to: l.to || '', qty: l.qty, rate: rates ? (rates[i] ?? '') : l.rate ?? '', lot: l.lot || '', cond: l.cond || 'Good', ser: [...(l.ser || [])], tpid: l.tpid || '', tsize: l.tsize || '', tcode: l.tpid && D.products[l.tpid] ? skuCode(D.products[l.tpid], l.tsize) : '' }; });
    if (t.att) { const e0 = E; getDoc('att', t.id).then(a => { if (E === e0 && e0.att === undefined && a && safeImg(a.img)) { E.att = a.img; drawAtt(); } }).catch(() => {}); } }
  else if (pre && pre.lines) E.lines = pre.lines.map(l => ({ ...blankLine(), ...l }));
  if (pre && pre.link) { E.link = pre.link; $('eLink').value = pre.link; }
  if (!E.lines.length) E.lines.push(blankLine());
  $('eErr').textContent = ''; drawLines(); E.snap = t ? eSnap() : undefined; $('eDlg').showModal();
  // phone: no focus on open, or the form scrolls down to the scan box, under the Save bar
  setTimeout(() => { if (pre && pre.lines) $('eSave').focus(); else if (innerWidth > 700) $('eScan').focus(); }, 30);
}
function fillLink() {
  const type = E.type, kind = type === 'in' ? 'po' : type === 'out' ? 'so' : null; if (!kind) return;
  { const L = $('eLinkL'), tx = kind === 'po' ? 'Against purchase order' : 'Against sales order'; if (L && L.firstChild && L.firstChild.nodeType === 3) L.firstChild.textContent = tx; } /* T98: only when the label starts with its text */
  const open = Object.values(D[kind]).filter(o => o.status === 'open' || o.id === E.link).sort((a, b) => dcmp(b.date, a.date));
  $('eLink').innerHTML = '<option value="">— none —</option>' + open.map(o => { const s = V.orderState[o.id] || {}; return `<option value="${esc(o.id)}"${o.id === E.link ? ' selected' : ''}>${esc(o.no)} · ${esc(o.party || '')} · ${num((s.want || 0) - (s.got || 0))} pending</option>`; }).join('');
}
$('eLinkFill').onclick = () => {
  const id = $('eLink').value, kind = E.type === 'in' ? 'po' : 'so', o = D[kind][id]; if (!o) return toast('Choose an order first.');
  const st = V.orderState[id]; E.link = id; fillPick('eParty', $('eParty').dataset.pick || 'ven', o.party || '');
  const lines = [], short = []; (o.lines || []).forEach(l => { const k = l.pid + '|' + l.size, q = st.pend[k] || 0; if (q <= 0 || lines.some(x => x.pid + '|' + x.size === k)) return; const p = D.products[l.pid]; if (!p) return;
    const ln = { ...blankLine(), code: skuCode(p, l.size), pid: l.pid, size: l.size, qty: q, rate: l.rate || '' };
    if (kind === 'so') { // R193: the pending qty is taken from every facility that has stock (largest first), not only the largest one
      const av = stockFacs(k, 'out').sort((a, b) => b[1] - a[1]); let left = q;
      if (!av.length) { short.push(`${p.name || l.pid} ${l.size}: ${q}`); return; } // F06-007: no stock anywhere: left out and said, not added with no facility
      av.forEach(([fac, n]) => { const take = Math.min(left, n); if (take > 0) { lines.push({ ...ln, loc: fac, qty: take }); left -= take; } });
      if (left > 0) short.push(`${p.name || l.pid} ${l.size}: ${left}`); return; }
    lines.push(ln); });
  if (short.length) toast('Not in stock, not added to the dispatch: ' + short.join(', ')); /* R193: say what is left out */
  if (!lines.length) return toast('Nothing pending on this order.');
  E.lines = lines; drawLines(); toast(`${lines.length} pending line(s) filled from ${o.no}`);
};
$('eLink').onchange = () => { E.link = $('eLink').value || null; };

let drawing = false, redraw = false;
function drawLines() { if (drawing) { redraw = true; return; } drawing = true; try { drawLines0(); } finally { drawing = false; } if (redraw) { redraw = false; drawLines(); } }
function drawLines0() {
  const type = E.type, fm = facMode(type), sr = showRate(type), ord = isOrder(type);
  if (type === 'conv') { const ts = V.styleBy[$('eTStyle').value.trim().toLowerCase()]; if (ts) E.lines.forEach(l => { if (l.pid && !l.tcode) { const o = V.skuBy[skuCode(ts, l.size).toLowerCase()]; if (o && o.pid === ts.id) { l.tpid = o.pid; l.tsize = o.s; l.tcode = o.code; } } }); }
  $('eHead').innerHTML = `<tr><th>SKU code</th><th>Item</th>${ord ? '' : `<th>${fm === 'input' ? 'Facility' : type === 'adj' || type === 'conv' ? 'Facility' : 'From facility'}</th>`}${type === 'tr' ? '<th>To facility</th>' : ''}${type === 'conv' ? '<th>New SKU code</th><th>New item</th>' : ''}${type === 'sret' ? '<th>Condition</th>' : ''}${type === 'in' ? '<th>Lot no.</th>' : ''}<th class="n">${type === 'adj' ? 'Qty (+/−)' : 'Qty'}</th>${sr ? `<th class="n">${rateKind(type) === 'value' ? 'Value per piece ₹' : rateKind(type) === 'buy' ? 'Buy rate ₹' : 'Sale rate ₹'}</th><th class="n">Amount</th>` : ''}<th><span class="sr">Actions</span></th></tr>`;
  $('eLines').innerHTML = E.lines.map((l, i) => {
    const p = D.products[l.pid], k = l.pid + '|' + l.size; let fac = '';
    if (!ord) {
      if (fm === 'input') fac = type === 'sret' && l.cond === 'Damaged' ? `<span class="note">${DMG}</span>` : `<select data-i="${i}" data-f="loc" aria-label="Facility">${facOpts(l.loc, $('eFac').value ? '= ' + $('eFac').value : 'Choose…')}</select>`;
      else { /* all facilities are listed (with this SKU's stock), so the list is never empty; save still checks stock */
        const hf = $('eFac').value, fl = [...new Set([...facAll(), ...V.fac, ...(l.loc ? [l.loc] : []), ...(fm === 'any' || type === 'pret' || type === 'adj' ? [DMG] : [])])].filter(f => (!myFacs || myFacs.includes(f) || f === DMG || f === l.loc) && (f === l.loc || f === DMG || !facInfo(f).archived || (l.pid && (V.stock[k + '|' + f] || 0) > 0)));
        const av = fl.map(f => [f, l.pid ? V.stock[k + '|' + f] || 0 : null]).sort((x, y) => (y[1] > 0) - (x[1] > 0));
        const hq = hf && l.pid ? ' (' + num(V.stock[k + '|' + hf] || 0) + ')' : '';
        fac = `<select data-i="${i}" data-f="loc" aria-label="From facility"><option value="">${hf ? '= ' + esc(hf) + hq : 'Choose…'}</option>${av.map(([f, q]) => `<option value="${esc(f)}"${f === l.loc ? ' selected' : ''}>${esc(f)}${q === null ? '' : q > 0 || type === 'adj' ? ' (' + num(q) + ')' : ' (0 · no stock)'}</option>`).join('')}</select>`; }
    }
    return `<tr><td style="min-width:140px"><input list="dlSku" data-i="${i}" data-f="code" value="${esc(l.code)}" placeholder="A-433_XL" aria-label="SKU code">${pcLineInfo(l, type)}</td>
      <td style="min-width:160px">${p ? `<div class="it">${thumb(p)}<span>${esc(p.name)} · <b>${esc(l.size)}</b><small class="small">${esc([p.brand, p.color].filter(Boolean).join(' · '))} · free ${num(freeQty(k))}${rackOf(p, l.size) ? ' · rack <b>' + esc(rackOf(p, l.size)) + '</b>' : ''}</small></span></div>` : l.code ? '<span class="neg">Unknown SKU</span>' : '<span class="note">—</span>'}</td>
      ${ord ? '' : `<td style="min-width:140px">${fac}</td>`}
      ${type === 'tr' ? `<td style="min-width:130px"><select data-i="${i}" data-f="to" aria-label="To facility">${facOpts(l.to, $('eTo').value ? '= ' + $('eTo').value : 'Choose…')}</select></td>` : ''}
      ${type === 'conv' ? (() => { const tp = D.products[l.tpid]; return `<td style="min-width:140px"><input list="dlSku" data-i="${i}" data-f="tcode" value="${esc(l.tcode || '')}" placeholder="500_M" aria-label="New SKU code"></td><td style="min-width:150px">${tp ? `<div class="it">${thumb(tp)}<span>${esc(tp.name)} · <b>${esc(l.tsize)}</b><small class="small">stock ${num(V.vt[l.tpid + '|' + l.tsize] || 0)}</small></span></div>` : l.tcode ? '<span class="neg">Unknown SKU</span>' : (l.pid ? '<span class="note">same size of new style</span>' : '<span class="note">—</span>')}</td>`; })() : ''}
      ${type === 'sret' ? `<td><select data-i="${i}" data-f="cond" aria-label="Condition"><option${l.cond === 'Good' ? ' selected' : ''}>Good</option><option${l.cond === 'Damaged' ? ' selected' : ''}>Damaged</option></select></td>` : ''}
      ${type === 'in' ? `<td style="min-width:90px"><input data-i="${i}" data-f="lot" value="${esc(l.lot)}" aria-label="Lot number" maxlength="30"></td>` : ''}
      <td style="min-width:76px"><input type="number" ${type === 'adj' ? '' : 'min="1"'} max="1000000" step="1" inputmode="numeric" data-i="${i}" data-f="qty" value="${esc(l.qty)}" aria-label="Quantity"></td>
      ${sr ? `<td style="min-width:96px"><input type="number" min="0" max="10000000" step="0.01" inputmode="decimal" data-i="${i}" data-f="rate" value="${esc(l.rate)}" aria-label="Rate"></td><td class="n amt">${inr((+l.rate || 0) * Math.abs(+l.qty || 0))}</td>` : ''}
      <td><button type="button" data-rm="${i}" aria-label="Remove line" class="xs">✕</button></td></tr>`; }).join('');
  { const hs = [...$('eHead').querySelectorAll('th')].map(t => t.textContent.trim()); /* phone: each line shows as a labelled card */
    $('eLines').querySelectorAll('tr').forEach(r => [...r.children].forEach((td, j) => { if (hs[j]) td.dataset.l = typeof colL === 'function' ? colL(hs[j]) : hs[j]; })); }
  sumLines();
}
function sumLines() { const q = E.lines.reduce((a, l) => a + (parseInt(l.qty, 10) || 0), 0), amt = E.lines.reduce((a, l) => a + Math.abs(parseInt(l.qty, 10) || 0) * (+l.rate || 0), 0);
  $('eSum').textContent = `${E.lines.filter(l => l.pid).length} SKU line(s) · ${num(q)} pcs` + (showRate(E.type) ? ` · ${inr(amt)}` : '');
  const tx = $('eTax'); if (tx) { const on = E.type === 'tr' && seeMoney, L = on ? E.lines.filter(l => l.pid).map(l => ({ ...l, loc: l.loc || $('eFac').value, to: l.to || $('eTo').value })).filter(l => l.loc && l.to) : []; /* GST on a transfer: only for users who may see prices */
    tx.hidden = !L.length; tx.innerHTML = L.length ? trTaxHtml(L) + (L.some(l => String(l.rate ?? '').trim() === '') ? '<br><span>No cost known for a line: type a value, or leave it empty.</span>' : '') : ''; if (L.length && typeof i18nApply === 'function') i18nApply(tx); } }
// Transfer: taxable value, tax and total under the lines (form, view). Labels are separate pieces of text so they translate.
function trTaxHtml(lines) { const t = trTax(lines), g = [...t.g].join('% / ') + '%'; if (!t.sup) return '<span>Same state: no GST on this transfer</span>'; if (!t.tx) return '<span>Transfer to another state or GSTIN: enter the value to see the GST</span>';
  return `<span>Taxable value</span> <b>${inr(t.tx)}</b>` + (t.i ? ` · <span>IGST</span> ${g} <b>${inr(t.i)}</b>` : '') + (t.c ? ` · <span>CGST</span> <b>${inr(t.c)}</b> · <span>SGST</span> <b>${inr(t.c)}</b>` : '') + ` · <span>Total</span> <b>${inr(t.total)}</b>`; }
function defaults(l, o) {
  l.code = o.code; l.pid = o.pid; l.size = o.s; const type = E.type;
  if (rateKind(type) === 'buy') l.rate = buyOf(o.pid, o.s) || r2(V.last[o.k]) || l.rate || ''; /* the plain buy price first: V.last has freight (Other charges) mixed in, with long decimals */ else if (rateKind(type) === 'sale') l.rate = saleOf(o.pid, o.s) || l.rate || ''; else if (rateKind(type) === 'value') l.rate = seeMoney ? r2(unitCost(o.pid, o.s)) || l.rate || '' : ''; /* transfer: the item's cost (the stock valuation in use), the user may type another value */
  if (['stock'].includes(facMode(type))) { const av = stockFacs(o.k, type); const hf = $('eFac').value; l.loc = hf && av.some(a => a[0] === hf) && !l.loc ? '' : av.length === 1 ? av[0][0] : (av.some(a => a[0] === l.loc) ? l.loc : ''); }
}
function setSku(i, val) { const l = E.lines[i], o = V.skuBy[String(val).trim().toLowerCase()]; l.code = val; if (!o) { l.pid = ''; l.size = ''; l.ser = []; return; } if (o.pid !== l.pid || o.s !== l.size) { if (l.pid) l.rate = ''; /* the rate of the SKU that was here before is not the new SKU's rate */ l.ser = []; if (E.type === 'conv') { l.tcode = ''; l.tpid = ''; l.tsize = ''; } } defaults(l, o); }
$('eLines').addEventListener('change', e => { const t = e.target, i = +t.dataset.i, f = t.dataset.f; if (!f) return;
  if (f === 'code' && !V.skuBy[t.value.trim().toLowerCase()] && pcNum(t.value)) { const v = t.value, l = E.lines[i]; if ((l.ser || []).includes(pcNum(v))) return drawLines(); l.code = ''; l.pid = ''; l.size = ''; l.ser = []; if (!addScan(v)) { l.code = v; drawLines(); } else beep(); return; } // a piece ID typed in the SKU box
  if (f === 'tcode') { const l = E.lines[i], o = V.skuBy[t.value.trim().toLowerCase()] || (V.styleBy[t.value.trim().toLowerCase()] && l.size && V.skuBy[skuCode(V.styleBy[t.value.trim().toLowerCase()], l.size).toLowerCase()]); l.tcode = o ? o.code : t.value; l.tpid = o ? o.pid : ''; l.tsize = o ? o.s : ''; drawLines(); return; } /* style only (500) = same size of that style */
  if (f === 'code') { setSku(i, t.value); drawLines(); const row = $('eLines').querySelectorAll('tr')[i], qi = row && row.querySelector('[data-f=qty]'); if (E.lines[i].pid && qi) qi.focus(); }
  else { E.lines[i][f] = t.value; if (f === 'loc') E.lines[i].ser = []; if (f === 'cond' && t.value !== 'Damaged' && E.lines[i].loc === DMG) E.lines[i].loc = ''; if (f === 'cond' || f === 'loc') { drawLines(); /* the row was rebuilt: keep the keyboard on the same box, so Tab goes on */ const again = $('eLines').querySelector(`[data-i="${i}"][data-f="${f}"]`); if (again) again.focus({ preventScroll: true }); } else sumLines(); } });
$('eLines').addEventListener('input', e => { const t = e.target, f = t.dataset.f; if (f !== 'qty' && f !== 'rate' && f !== 'lot') return; const i = +t.dataset.i; E.lines[i][f] = t.value;
  const td = t.closest('tr').querySelector('td.amt'); if (td) td.textContent = inr((+E.lines[i].rate || 0) * Math.abs(+E.lines[i].qty || 0)); sumLines(); });
$('eLines').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (!b) return; E.lines.splice(+b.dataset.rm, 1); if (!E.lines.length) E.lines.push(blankLine()); drawLines(); if (!('ontouchstart' in window)) $('eScan').focus({ preventScroll: true }); /* the row was rebuilt: the next scan goes to the scan box */ });
$('eAdd').onclick = () => { E.lines.push(blankLine()); drawLines(); const a = $('eLines').querySelectorAll('[data-f=code]'); a[a.length - 1].focus(); };
$('eFac').oninput = () => drawLines(); $('eTo').oninput = () => drawLines();
$('eTStyle').onchange = () => { const v = $('eTStyle').value.trim(), ts = V.styleBy[v.toLowerCase()]; $('eErr').textContent = v && !ts ? `New style “${v}” is not in the catalog.` : ''; if (ts) E.lines.forEach(l => { if (l.tpid && l.tpid !== ts.id) { l.tcode = ''; l.tpid = ''; l.tsize = ''; } }); drawLines(); if (ts) { const miss = E.lines.filter(l => l.pid && !l.tpid).map(l => l.size); if (miss.length) $('eErr').textContent = `${ts.code} has no size ${[...new Set(miss)].join(', ')}. Add the size to ${ts.code} in Products, or type another new SKU on that line.`; } };
/* N29: Esc or Cancel with typed lines asks first, so work is not lost by one key */
// an edit is asked about only when it changed since it was opened (a snapshot taken on open)
const eSnap = () => JSON.stringify([E.lines, $('eNo').value, $('eDate').value, $('eParty').value, $('eRef').value, $('eNote').value, $('eFac').value, $('eTo').value, $('eDue').value]);
const eHasWork = () => E.id ? E.snap != null && eSnap() !== E.snap : E.lines.some(l => l.code || l.qty);
const eAskClose = async () => { if (!eHasWork() || await confirm2('Close without saving?', 'The lines you typed will be lost.', 'Close')) $('eDlg').close(); };
$('eCancel').onclick = eAskClose;
$('eDlg').addEventListener('cancel', e => { if (eHasWork()) { e.preventDefault(); eAskClose(); } });
// Chrome lets a page stop the Esc-close only once in a row (the 3rd Esc closed the entry without asking): take the Esc key itself, so no close is asked for
$('eDlg').addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && eHasWork()) { e.preventDefault(); eAskClose(); } });
function addScan(code, n = 1) {
  let o = V.skuBy[String(code).trim().toLowerCase()], pn = 0, warn = false;
  { const on = o && oldCodeNote(code); if (on) { toast('ℹ ' + on); warn = true; } }
  // a good scan: show the line that was added (on a phone it is below the screen) and the running count; a warning toast stays
  const done = (l, label) => { drawLines(); const r = $('eLines').querySelectorAll('tr')[E.lines.indexOf(l)]; if (r) r.scrollIntoView({ block: 'nearest' });
    if (!warn) toast(`+1 ${label} · ${num(E.lines.reduce((a, x) => a + (parseInt(x.qty) || 0), 0))} ${E.lines.reduce((a, x) => a + (parseInt(x.qty) || 0), 0) === 1 ? 'pc' : 'pcs'}`); return true; };
  if (!o && (pn = pcNum(code))) { const pc = V.pc[pn]; if (!pc || !D.products[pc.pid]) { toast(`Piece ${pcCode(pn)} not found.`); return false; }
    if (E.lines.some(l => (l.ser || []).includes(pn))) { toast(`${pcCode(pn)} is already scanned.`); return false; }
    o = V.skuBy[skuCode(D.products[pc.pid], pc.size).toLowerCase()]; if (!o) { toast(`${pcCode(pn)}: size ${pc.size} is no longer on ${D.products[pc.pid].code}.`); return false; } const k = pcKind(E.type, 1);
    if (k !== 'add' && pc.st !== 'in' && pc.st !== 'dmg') { toast(`${pcCode(pn)} is already ${pc.st === 'sold' ? 'sold' : 'out of stock'}.`); return false; }
    if (k !== 'add' && pc.st === 'dmg' && E.type !== 'pret') { toast(`${pcCode(pn)} is damaged stock. It cannot go into a ${TYPE[E.type].n.toLowerCase()}.`); return false; } // only a purchase return takes pieces from Damaged
    // a piece already in stock cannot be added again (refused at once, as Quick Scan does; not at Save); this entry's own pieces are allowed
    if (k === 'add' && (pc.st === 'in' || pc.st === 'dmg') && !((E.id && D.txns[E.id] && D.txns[E.id].lines) || []).some(x => (x.ser || []).includes(pn))) { toast(`${pcCode(pn)} is already in stock at ${pc.loc}.`); return false; }
    // T113: an inward does not take back a piece that was sold, returned to the vendor or written off (a sold piece is a Sales return)
    if (k === 'add' && E.type === 'in' && ['sold', 'pret', 'lost'].includes(pc.st) && !((E.id && D.txns[E.id] && D.txns[E.id].lines) || []).some(x => (x.ser || []).includes(pn))) { toast(pc.st === 'sold' ? `${pcCode(pn)} was sold. A piece coming back from a customer is a Sales return, not an inward.` : `${pcCode(pn)} is ${pc.st === 'pret' ? 'returned to the vendor' : 'written off'}. Not an inward.`); return false; }
    let ex = E.lines.find(l => l.pid === o.pid && l.size === o.s && (k === 'add' || !l.loc || l.loc === pc.loc));
    if (!ex) { ex = E.lines.find(x => !x.pid && !x.code); if (!ex) { ex = blankLine(); E.lines.push(ex); } defaults(ex, o); ex.qty = 0; }
    if (k !== 'add' && !ex.loc) ex.loc = pc.loc;
    ex.ser = [...(ex.ser || []), pn]; ex.qty = Math.max(parseInt(ex.qty) || 0, ex.ser.length);
    return done(ex, pcCode(pn)); }
  if (!o) { toast(`SKU “${code}” is not in the catalog.`); return false; }
  if (V.twin[String(code).trim().toLowerCase()]) warn = true;
  if (V.twin[String(code).trim().toLowerCase()]) toast(`⚠ “${code}” is used by ${V.twin[String(code).trim().toLowerCase()].length} products. Added to ${o.p.name}${o.p.color ? ' · ' + o.p.color : ''}. Merge them: Products → ⧉ Duplicates.`);
  const ex = E.lines.find(l => l.pid === o.pid && l.size === o.s);
  if (ex) ex.qty = (parseInt(ex.qty) || 0) + n;
  else { let l = E.lines.find(x => !x.pid && !x.code); if (!l) { l = blankLine(); E.lines.push(l); } defaults(l, o); l.qty = n; }
  return done(E.lines.find(x => x.pid === o.pid && x.size === o.s), o.code);
}
$('eScan').addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.preventDefault(); const v = $('eScan').value.trim(); if (!v) return; if (addScan(v)) { $('eScan').value = ''; beep(); } else $('eScan').select(); /* a code not found: the next scan replaces it */ });
$('eStyle').addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.preventDefault(); const p = V.styleBy[$('eStyle').value.trim().toLowerCase()];
  if (!p) return toast('Style code not found.'); E.lines = E.lines.filter(l => l.pid || l.code);
  (p.sizes || []).slice().sort(sizeSort).forEach(s => { if (!E.lines.some(l => l.pid === p.id && l.size === s)) {
    // F02-005: the size is this style's own product (a code shared with another product, a twin, must not take its line)
    const o = (V.skus || []).find(x => x.pid === p.id && x.s === s); if (!o) return;
    const l = blankLine(); defaults(l, o); l.sty = 1; /* added by style: left out on save while its qty is empty */ E.lines.push(l); } });
  $('eStyle').value = ''; drawLines(); const q = $('eLines').querySelector('[data-f=qty]'); q && q.focus(); });
let actx; function beep() { try { actx = actx || new AudioContext(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 880; g.gain.value = .05; o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + .06); } catch (e) {} }
$('eImp').onclick = () => $('eImpF').click();
$('eImpF').onchange = async () => {
  const f = $('eImpF').files[0]; $('eImpF').value = ''; if (!f) return;
  let rows; try { await load('xlsx'); const wb = XLSX.read(await f.arrayBuffer()); rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' }); } catch (e) { return toast('Could not read this file.'); }
  const pick = (r, ...ks) => { for (const k of Object.keys(r)) if (ks.includes(k.toLowerCase().replace(/[^a-z]/g, ''))) { const v = String(r[k] ?? '').trim(); if (v) return v; } return ''; }; // F07-007: a blank column does not hide a filled one with the same meaning (as views.js pick)
  let n = 0, bad = [], badR = 0; E.lines = E.lines.filter(l => l.pid || l.code); const type = E.type; // F02-003: a minus is only for an adjustment
  const fl = [...facAll(), ...V.fac, DMG], fkey = x => String(x).trim().toLowerCase().replace(/\s+/g, ' ');
  rows.forEach((r, i) => { const code = pick(r, 'sku', 'skucode', 'code'), qs = pick(r, 'qty', 'quantity', 'pcs').replace(/,/g, '').replace(/\.0+$/, ''), q = /^-?\d+$/.test(qs) ? +qs : 0; if (!code) return; const o = V.skuBy[code.toLowerCase()]; // qty: whole numbers only ("1,000" is 1000; 2.5 or "12 pcs" is skipped, not cut)
    if (!o || !q || (q < 0 && type !== 'adj')) return bad.push(i + 2); const l = blankLine(); defaults(l, o); l.qty = q; const rt = pick(r, 'rate', 'price', 'buyrate', 'salerate'); if (rt) { const rv = +rt.replace(/[,₹\s]|rs\.?|inr/gi, ''); if (rv >= 0) l.rate = rv; else badR++; } // "1,200" or "₹500" is a rate too; text that is no number is left out
    const fc = pick(r, 'facility', 'location'); if (fc) l.loc = fl.find(f => fkey(f) === fkey(fc)) || fc; /* "main" = "Main" */ const lot = pick(r, 'lot', 'lotno'); if (lot) l.lot = lot; E.lines.push(l); n++; });
  if (!E.lines.length) E.lines.push(blankLine()); drawLines(); toast(`${n} line(s) imported` + (bad.length ? `, ${bad.length} row(s) skipped (unknown SKU, qty is not a whole number, or a minus on this entry type)` : '') + (badR ? `, ${badR} rate(s) could not be read: check them` : ''));
};
$('eAtt').onchange = async () => { const f = $('eAtt').files[0]; if (!f) return; try { const d = await imgToData(f, 1400, 1400, .7); if (d.length > 700000) return toast('Photo is too large. Try a smaller photo.'); E.att = d; drawAtt(); } catch (e) { toast('Could not read this photo.'); } };
function drawAtt() { $('eAttP').innerHTML = safeImg(E.att) ? `<img src="${E.att}" alt="Bill photo" class="attp"> <button type="button" class="xs" id="eAttX">Remove</button>` : ''; }
document.addEventListener('click', e => { if (e.target.id === 'eAttX') { E.att = null; drawAtt(); } });
$('eForm').addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.target.tagName === 'BUTTON' || e.ctrlKey || e.target.id === 'eScan' || e.target.id === 'eStyle') return; e.preventDefault();
  if (e.target.dataset.f === 'code') { const i = +e.target.dataset.i; if (E.lines[i].code !== e.target.value || !E.lines[i].pid) { e.target.dispatchEvent(new Event('change', { bubbles: true })); return; } }
  // after "all sizes of a style" the next line already has its SKU: Enter goes to its quantity, not through SKU and facility
  if (e.target.dataset.f === 'qty' || e.target.dataset.f === 'rate') { const ci = +e.target.dataset.i, nl = E.lines[ci + 1], rb = e.target.closest('tr').querySelector('[data-f=rate]');
    if (nl && nl.pid && (nl.loc || facMode(E.type) === 'input') && !(e.target.dataset.f === 'qty' && rb && !rb.value)) { const q = $('eLines').querySelector(`[data-i="${ci + 1}"][data-f="qty"]`); if (q) { q.focus(); return; } } }
  const f = [...$('eForm').querySelectorAll('input:not([type=file]),select')].filter(x => x.offsetParent !== null), i = f.indexOf(e.target);
  if (e.target.closest('#eLines tr') === $('eLines').lastElementChild && !f.slice(i + 1).some(x => x.closest('#eLines'))) { $('eAdd').click(); return; }
  if (f[i + 1]) f[i + 1].focus();
});

/* ---------- validation and save (also used by Quick Scan) ---------- */
function checkStock(oldT, newT) {
  const bal = { ...V.stock }, touched = new Set();
  const apply = (t, sign) => (t.lines || []).forEach(l => eff({ ...t, status: 'ok' }, l).forEach(([loc, q, sk]) => { const kl = (sk || l.pid + '|' + l.size) + '|' + loc; bal[kl] = (bal[kl] || 0) + sign * q; touched.add(kl); }));
  if (oldT && live(oldT)) apply(oldT, -1); if (newT) apply(newT, 1);
  for (const kl of touched) if (bal[kl] < 0 && bal[kl] < (V.stock[kl] || 0)) { const [pid, s, f] = kl.split('|'); return `Not enough stock: ${skuCode(D.products[pid], s)} at ${f} would go to ${num(bal[kl])}. Not more than the stock on hand can go out.`; }
  return '';
}
const locked = d => SET().lockDate && d && d <= SET().lockDate;
async function saveEntry(src) {
  const type = src.type, cfg = TYPE[type], ord = isOrder(type), old = src.id ? (ord ? D[type][src.id] : D.txns[src.id]) : null;
  if (src.id && !old) return 'This entry was deleted on another device. Close this window. Make a new entry if it is still needed.'; // an edit must not bring a deleted record back
  const lines = src.lines.filter(l => (l.code || l.qty) && !(l.sty && String(l.qty ?? '').trim() === '')); // sizes added by "all sizes of a style" and left empty are not lines
  if (!lines.length) return 'Add at least one SKU line.';
  for (const [n, l] of lines.entries()) {
    if (!l.pid) return `Line ${n + 1}: SKU “${l.code}” is not in the catalog.`;
    const qs = String(l.qty ?? '').trim(), q = +qs; if (!qs) return `Line ${n + 1}: enter a quantity${type === 'adj' ? ' (use minus for less)' : ''}.`; if (!/^-?\d+$/.test(qs)) return `Line ${n + 1}: quantity must be a whole number (no decimals).`;
    if (!q || (type !== 'adj' && q < 0)) return `Line ${n + 1}: enter a quantity${type === 'adj' ? ' (use minus for less)' : ''}.`;
    if (Math.abs(q) > 1e6) return `Line ${n + 1}: quantity is too large.`;
    if (l.rate !== undefined && l.rate !== '' && l.rate != null) { const r = +l.rate; if (!(r >= 0)) return `Line ${n + 1}: the rate cannot be below 0.`; if (r > 1e7) return `Line ${n + 1}: the rate is too large. Check the number.`; } /* N25/N61 */
    if (!ord && facMode(type) !== 'input' && !(l.loc || src.fac)) return `Line ${n + 1}: choose the facility.`;
    if (type === 'tr' && !(l.to || src.to)) return `Line ${n + 1}: enter the facility to transfer to.`;
    if (type === 'tr' && (l.to || src.to) === (l.loc || src.fac)) return `Line ${n + 1}: from and to facility are the same.`;
    if (type === 'conv' && !l.tpid) return `Line ${n + 1}: enter the new SKU code${l.tcode ? ` (“${l.tcode}” is not in the catalog)` : ''}.`;
    if (type === 'conv' && l.tpid === l.pid && l.tsize === l.size) return `Line ${n + 1}: the new SKU is the same as the old one.`;
  }
  src.no = String(src.no || '').trim(); if (!src.no) return 'Enter a challan number.'; if (/^0+$/.test(src.no)) return 'The challan number cannot be 0. Enter the real number.';
  if (locked(src.date) && !ord) return `Entries up to ${fD(SET().lockDate)} are locked by the admin.`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(src.date || ''))) return 'Enter the date.';
  if (!ord && src.date > srvToday()) return 'The date is in the future. Check the date (and the device clock).';
  if (src.date < '2020-01-01') return 'The date is too old. Check the date.'; /* P29-P36 */
  if (ord && src.date > addDays(srvToday(), 366)) return 'The order date is more than a year ahead. Check the date.'; /* P141 */
  if (ord && src.due && src.due > addDays(src.date, 730)) return 'The due date is too far ahead. Check the date.'; /* P142 */
  if (src.extra !== undefined && src.extra !== '' && src.extra != null) { const x = +src.extra; if (!(x >= 0)) return 'Other charges cannot be below 0.'; if (x > 1e7) return 'Other charges are too large. Check the number.'; } /* P37 */
  if (String(src.note || '').length > 200) return 'The note is too long (max 200 characters).'; /* P143 */
  if (ord && src.due && src.due < src.date) return 'The due date cannot be before the order date.'; /* N27 */
  if (src.bstate && !stateOk(src.bstate)) return 'Choose the customer state from the list.';
  if (src.bgst) { src.bgst = String(src.bgst).toUpperCase().replace(/\s+/g, ''); if (!gstinOk(src.bgst)) return 'The customer GSTIN is not valid. It has 15 characters, like 24ABCDE1234F1Z5.';
    // R272: the first two digits of a GSTIN are the state code: they must fit the customer state (a wrong state gives the wrong CGST+SGST / IGST split)
    if (!old || String(old.bgst || '') !== src.bgst || String(old.bstate || '') !== String(src.bstate || '')) { const st = Object.keys(GST_ST).find(k => k.toLowerCase() === String(src.bstate || '').trim().toLowerCase()), byCode = Object.keys(GST_ST).find(k => GST_ST[k] === src.bgst.slice(0, 2));
      if (!String(src.bstate || '').trim()) return `Choose the customer state${byCode ? ' (this GSTIN is for ' + byCode + ')' : ''}.`;
      if (st && GST_ST[st] !== src.bgst.slice(0, 2)) return `This GSTIN is for state code ${src.bgst.slice(0, 2)}${byCode ? ' (' + byCode + ')' : ''}, but the customer state is ${st} (${GST_ST[st]}). Check the state or the GSTIN.`; } } /* N93 */
  { const bd = +SET().backDays || 0; if (!ord && !admin && bd > 0 && src.date < addDays(srvToday(), -bd) && (!old || old.date !== src.date)) return `You can enter dates up to ${bd} day(s) back only. Ask an admin for older entries.`; }
  // T69: the same number in another case or with stray spaces is the same number (the server checks the same way)
  const noKey = x => String(x || '').trim().toLowerCase();
  if ([...Object.values(D.txns), ...Object.values(D.po), ...Object.values(D.so)].some(t => noKey(t.no) === noKey(src.no) && t.id !== src.id)) return 'This number is already used.';
  const out = lines.map(l => { const o = { pid: l.pid, size: l.size, qty: +String(l.qty).trim() };
    if (!ord) o.loc = (type === 'sret' && l.cond === 'Damaged') ? DMG : String(l.loc || (facMode(type) === 'input' ? src.fac || (facAll().includes((D.products[l.pid] || {}).loc) ? D.products[l.pid].loc : '') : src.fac || '')).trim();
    if (type === 'tr') { o.to = (l.to || src.to).trim(); const A = trStateOf(o.loc), B = trStateOf(o.to); o.trs = { fs: A.s, fg: A.g, ts: B.s, tg: B.g }; } // EON-F05-002: the facilities' state and GSTIN as they are now
    if (type === 'tr') {} if (type === 'dmg') o.to = DMG; if (type === 'conv') { o.tpid = l.tpid; o.tsize = l.tsize; }
    if (type === 'in' && l.lot) o.lot = String(l.lot).trim().slice(0, 30); if (type === 'sret') { o.cond = l.cond; if (o.loc === DMG) { const rf = l.loc && l.loc !== DMG ? l.loc : src.fac || l.rf || ''; if (rf) o.rf = String(rf).trim(); } } // rf: the facility a damaged return came back to (for facility-wise reports)
    if (rateKind(type) === 'sale' || ord) o.rate = +l.rate || 0;
    if (rateKind(type) === 'value' && seeMoney && String(l.rate ?? '').trim() !== '') o.rate = +l.rate || 0; // transfer value: optional, before tax. Without the "see prices" right nothing is sent: the server keeps what the line had
    return o; });
  if (TYPE[type] && TYPE[type].party && !String(src.party || '').trim()) return `Choose the ${['in', 'pret', 'po'].includes(type) ? 'vendor / supplier' : 'customer'} from the list.` + (!admin && $('eParty').options.length < 2 ? ' The list is empty: ask the admin to add one.' : '');
  if (!ord) { // facility must come from the admin's list (no typing, no silent default)
    if (out.some(l => !l.loc) || (type === 'tr' && out.some(l => !l.to))) return 'Choose the storage facility (top box or on each line).';
    const known = new Set([...(SET().facs || []), ...facAll(), DMG, ...((old && old.lines) || []).flatMap(l => [l.loc, l.to])]), unk = out.flatMap(l => [l.loc, l.to]).find(f => f && !known.has(f));
    if (unk) return `“${unk}” is not a storage facility. Choose one from the list (admin can add facilities in Stock ⚙).`; 
    // EON-F05-001: a transfer between facilities with a GSTIN needs the state of each (the GST split depends on it); without it the split was guessed
    if (type === 'tr') { const gf = [...new Set(out.flatMap(l => [l.loc, l.to]))].find(f => f && facInfo(f).gstin && !facInfo(f).state); if (gf) return `Set the state of ${gf} in Stock settings first (it has a GSTIN).`; } }
  if (myFacs && !ord) { const bad = out.flatMap(l => [l.loc, l.to]).filter(f => f && f !== DMG && !myFacs.includes(f)); if (bad.length) return `You can only work in: ${myFacs.join(', ')}. “${bad[0]}” is not allowed.`; }
  const nowS = Date.now() - (window.cfClockOff || 0); // the server-corrected clock, as for the date: entries of one day are ordered by this time
  const id = src.id || uid(ord ? 'o' : 't'), base = { ...(old && old._at ? { _at: old._at } : {}), no: src.no, date: src.date || srvToday(), party: src.party || '', ref: src.ref || '', note: src.note || '', lines: out, by: old ? old.by || me : me, op: old ? old.op || null : (opNow() ? sess.id : null), at: old ? old.at : nowS, ...(old ? { editedBy: me, editedAt: nowS } : {}) };
  if (ord) {
    // T116: an order cannot go below what is already received / dispatched against it (the server checks the same)
    if (old) { const dn = (V.orderState[old.id] || {}).done || {}, now = {}; out.forEach(l => { const k = l.pid + '|' + l.size; now[k] = (now[k] || 0) + l.qty; });
      const oldQ = {}; (old.lines || []).forEach(l => { if (l) { const k = l.pid + '|' + l.size; oldQ[k] = (oldQ[k] || 0) + (+l.qty || 0); } }); // only a line this save lowers (as the server does)
      const low = Object.keys(dn).find(k => dn[k] > 0 && (now[k] || 0) < dn[k] && (now[k] || 0) < (oldQ[k] || 0)); if (low) { const [pid, sz] = low.split('|'); return `${skuCode(D.products[pid], sz)}: ${num(dn[low])} ${type === 'po' ? 'already received' : 'already dispatched'} on this order. The ordered quantity cannot be less than that.`; } }
    if (type === 'po' && !seeMoney) out.forEach(l => { delete l.rate; });
    await put(type, id, { ...base, due: src.due || '', status: old ? old.status : 'open', ...(old && old.facs !== undefined ? { facs: old.facs } : {}) }); // F06-008: an edit keeps the facs list the order already has
    if (old) logIt(`Edited ${cfg.n.toLowerCase()} ${src.no}`);
    return { id };
  }
  // With approval on, a staff change to the lines or date needs approval again (the server checks this too).
  const same = old && old.type === type && old.date === base.date && JSON.stringify((old.lines || []).map(l => [l.pid, l.size, l.loc || '', l.to || '', +l.qty, l.cond || '', l.tpid || '', l.tsize || ''])) === JSON.stringify(out.map(l => [l.pid, l.size, l.loc || '', l.to || '', +l.qty, l.cond || '', l.tpid || '', l.tsize || ''])) /* the server also sends a change of number, party, bill no. or sale rate back for approval */ && String(old.no || '') === String(base.no || '') && String(old.party || '') === String(base.party || '') && String(old.ref || '') === String(base.ref || '') && JSON.stringify((old.lines || []).map(l => +l.rate || 0)) === JSON.stringify(out.map(l => +l.rate || 0)) && (!seeMoney || (() => { const op = D.txnprice[id] || {}, n = lines.length; const pk = (rs, x) => JSON.stringify(Array.from({ length: n }, (_, i) => +(rs || [])[i] || 0)) + '|' + (+x || 0); return pk(op.rates, op.extra) === pk(lines.map(l => +l.rate || 0), type === 'in' ? src.extra : 0); })()); /* EON-F02-002: the buy rates and other charges too */
  const doc = { ...base, type, status: SET().approval && !admin && (!old || !same) ? 'pending' : old ? old.status || 'ok' : 'ok' };
  if (cfg.reason) doc.reason = src.reason || ''; if (src.link) doc[type === 'in' ? 'po' : 'so'] = src.link;
  if (type === 'out') { doc.bgst = src.bgst || ''; doc.bstate = src.bstate || ''; }
  if (src.att !== undefined) doc.att = !!src.att; else if (old) doc.att = !!old.att;
  if (old && old.approvedBy && doc.status !== 'pending') { doc.approvedBy = old.approvedBy; if (old.approvedAt) doc.approvedAt = old.approvedAt; } // an edit keeps who approved it
  const err = checkStock(old, doc); if (err) return err;
  // a posted entry that goes back to "pending" loses its stock until it is approved again: check that too
  if (old && live(old) && doc.status === 'pending') { const e2 = checkStock(old, null); if (e2) return 'This change needs approval again, and until then the stock of this entry is taken out. ' + e2; }
  const pe = await pcAssign(type, out, old, lines); if (pe) return pe;
  // Everything of one save goes to the server together, in one request: the bill photo, the challan, its prices and
  // the buy prices. All of it is saved, or none of it (no challan with 📎 but no photo).
  const ops = [];
  if (src.att !== undefined && !local) ops.push(['att', id, src.att ? { img: src.att, at: Date.now() } : null]);
  ops.push(['txns', id, doc]);
  if (seeMoney && (type === 'in' || type === 'pret')) {
    const rates = lines.map(l => +l.rate || 0); ops.push(['txnprice', id, { ...(D.txnprice[id] && D.txnprice[id]._at ? { _at: D.txnprice[id]._at } : {}), rates, extra: type === 'in' ? +src.extra || 0 : 0 }]);
    if (type === 'in' && live(doc)) ops.push(...buyOps(id, base.date, old ? old.at || 0 : nowS, lines)); // not while it waits for approval: a rejected entry must not set the buy price
  }
  // a number the app chose can be taken by another device a moment ago: then the next free number is used (up to 3 times)
  for (let tries = 0, tried = new Set([doc.no]); ; tries++) { try { await putMany(ops); break; } catch (x) { if (!src.autoNo || tries >= 3 || !/duplicate_no/.test(String(x && x.message || ''))) throw x; doc.no = base.no = nextNo(type, base.date, null, tried); tried.add(doc.no); } }
  if (local && src.att !== undefined) { try { await putAtt(id, src.att ? { img: src.att, at: Date.now() } : null); } catch (e) { toast('Saved, but the bill photo could not be stored.'); } }
  if (old) logIt(`Edited ${cfg.n.toLowerCase()} ${src.no}`, out.reduce((a, l) => a + Math.abs(l.qty), 0));
  return { id, no: doc.no, pending: doc.status === 'pending', ser: out.flatMap(l => pcKind(type, l.qty) === 'add' ? (l.ser || []).filter(n => !old || !(old.lines || []).some(o => (o.ser || []).includes(n))).map(n => l.pid + '|' + l.size + '|' + n) : []) };
}
// The product's buy price follows the newest inward only: editing an old inward does not take it back.
// lines: [{ pid, size, rate }]. A product that was deleted in the meantime is left out (it made the whole save fail).
function buyOps(id, date, at, lines) { const byP = {};
  const newer = (pid, sz) => V.txns.some(t => t.id !== id && t.type === 'in' && live(t) && (t.date > date || (t.date === date && (t.at || 0) > at)) && (t.lines || []).some(x => x.pid === pid && x.size === sz));
  lines.forEach(l => { if (+l.rate > 0 && D.products[l.pid] && !newer(l.pid, l.size)) (byP[l.pid] = byP[l.pid] || {})[l.size] = +l.rate; });
  // T69: the costs record keeps its other fields, and its _at (the save is refused if someone else saved it since)
  return Object.entries(byP).map(([pid, m]) => { const b = {}, c = D.costs[pid] || {}; (D.products[pid].sizes || []).forEach(s => b[s] = buyOf(pid, s)); return ['costs', pid, { ...(({ id, ...r }) => r)(c), ...(c._at ? { _at: c._at } : {}), buy: { ...b, ...m } }]; }); }
/* piece IDs shown under each line: scanned ones, or the oldest that will go (with days and interest) */
function pcLineInfo(l, type) {
  if (!l.pid || isOrder(type) || !V.pc) return '';
  const q = parseInt(l.qty, 10) || 0, kind = pcKind(type, q), sc = (l.ser || []);
  if (kind === 'add') return sc.length ? `<small class="pcl">🏷 ${sc.slice(0, 4).map(pcCode).join(' ')}${sc.length > 4 ? ' +' + (sc.length - 4) : ''}${q > sc.length ? ` · ${q - sc.length} new ID(s) on save` : ''}</small>` : (q > 0 ? `<small class="pcl">🏷 ${q} new piece ID(s) on save</small>` : '');
  if (!l.loc || !q) return '';
  const r = pcPick({}, l.pid + '|' + l.size + '|' + l.loc, Math.abs(q), sc.length ? sc : ((E.id && D.txns[E.id] && D.txns[E.id].lines) || []).flatMap(x => x.pid === l.pid && x.size === l.size ? x.ser || [] : []));
  if (r.err) return `<small class="pcl neg">${esc(r.err)}</small>`;
  const g = r.got.map(n => V.pc[n]).filter(Boolean); if (!g.length) return '';
  const d = g.reduce((m, p) => Math.max(m, pcDays(p)), 0), it = g.reduce((a, p) => a + pcInt(p), 0); /* F10-001: each day at its own rate */
  return `<small class="pcl">🏷 ${g.slice(0, 3).map(p => pcCode(p.n)).join(' ')}${g.length > 3 ? ' +' + (g.length - 3) : ''} · <span class="${agCls(d)}">${d} days</span>${seeMoney && it ? ' · interest ' + inr(it) : ''}</small>`;
}
let eBusy = false;
// a save error takes the cursor to the box that is wrong (the message alone was far above the Save bar on a phone)
function eErrFocus(m) { const n = /^Line (\d+):/.exec(m), row = n ? $('eLines').querySelectorAll('tr')[+n[1] - 1] : null; let el = null;
  if (row) el = /quantity/.test(m) ? row.querySelector('[data-f=qty]') : /facility/.test(m) ? ([...row.querySelectorAll('select')].find(s => !s.value) || row.querySelector('select')) : row.querySelector('[data-f=qty]');
  else if (/^Choose the (vendor|customer)/.test(m)) el = $('eParty');
  else if (/challan number/.test(m)) el = $('eNo');
  else if (/^Choose the storage facility/.test(m)) el = $('eFac');
  if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } }
$('eForm').onsubmit = async e => {
  e.preventDefault(); if (eBusy) return; eBusy = true; // Ctrl+S goes around the disabled button: one save at a time
  // a sale line with no rate would be saved at 0 with no question: ask first
  if (E.type === 'out' || E.type === 'so') { const zl = E.lines.findIndex(l => l.pid && String(l.qty ?? '').trim() !== '' && String(l.rate ?? '').trim() === ''); if (zl >= 0 && !(await confirm2(`Line ${zl + 1} has no sale rate. Save at ₹0?`, 'Cancel and type the rate, or save this line at zero.', 'Save at ₹0'))) { eBusy = false; return; } }
  const err = $('eErr'); err.textContent = ''; $('eSave').disabled = true;
  try {
    const r = await saveEntry({ type: E.type, id: E.id, autoNo: !E.id && E.autoNo === $('eNo').value.trim(), lines: E.lines, no: $('eNo').value.trim(), date: $('eDate').value, party: $('eParty').value.trim(), ref: $('eRef').value.trim(), note: $('eNote').value.trim(),
      due: $('eDue').value, fac: $('eFac').value.trim(), to: $('eTo').value.trim(), reason: $('eReason').value, extra: $('eChg').value, bgst: $('eBGst').value.trim(), bstate: $('eBState').value.trim(), link: E.link, att: E.att });
    if (typeof r === 'string') { err.textContent = r; eErrFocus(r); }
    else { if (r.no) $('eNo').value = r.no; /* a number taken meanwhile was changed on save */ $('eDlg').close(); if (!isOrder(E.type) && $('eFac').value) lsSet('erpEFac', $('eFac').value); /* remembered for the next entry */ const q = E.lines.reduce((a, l) => a + Math.abs(parseInt(l.qty, 10) || 0), 0); toast(`${TYPE[E.type].n} ${$('eNo').value} saved · ${num(q)} ${q === 1 ? 'pc' : 'pcs'}${r.pending ? ' · waiting for admin approval' : ''}`); if (r.ser && r.ser.length) askPcLabels(r.ser); }
  } catch (x) { err.textContent = failMsg(x); }
  $('eSave').disabled = false; eBusy = false;
};

/* ---------- view, cancel, approve, delete, print ---------- */
let vRef = null, apBusy = false;
function lineTable(t, kind) {
  const isIn = t.type === 'in' || t.type === 'pret' || kind === 'po', rates = t.type === 'in' || t.type === 'pret' ? lineRates(t) : null, sr = !TYPE[kind || t.type].rate ? false : isIn ? seeMoney : t.type === 'tr' ? seeMoney && (t.lines || []).some(l => +l.rate > 0) : kind === 'so' ? seeMoney /* F06-006: a sales order's rate is money, as a purchase order's is */ : true /* damage, adjustment, SKU change have no rate; a transfer value is cost */, st = kind ? V.orderState[t.id] || {} : null, left = kind ? { ...(st.done || {}) } : null; /* done qty is shared out line by line, so the same SKU on two lines is not counted twice */
  return `<table><thead><tr><th>Item</th><th>SKU</th><th>Size</th>${kind ? '<th class="n">Ordered</th><th class="n">Done</th><th class="n">Pending</th>' : `<th>Facility</th>${t.type === 'tr' || t.type === 'dmg' ? '<th>To</th>' : ''}${t.type === 'conv' ? '<th>New SKU</th>' : ''}${t.type === 'in' ? '<th>Lot</th>' : ''}<th class="n">Qty</th>`}${sr ? '<th class="n">Rate</th><th class="n">Amount</th>' : ''}</tr></thead><tbody>${(t.lines || []).map((l, i) => {
    const p = D.products[l.pid] || { name: '(deleted)', code: '?' }, r = rates ? rates[i] : +l.rate || 0, k = l.pid + '|' + l.size, dn = kind ? Math.min(+l.qty || 0, Math.max(0, left[k] || 0)) : 0; if (kind) left[k] = (left[k] || 0) - dn;
    return `<tr><td><div class="it">${thumb(p, 's')}${esc(p.name)}</div></td><td><span class="chip ch-sku">${esc(skuCode(p, l.size))}</span></td><td>${esc(l.size)}</td>${kind ? `<td class="n">${num(l.qty)}</td><td class="n">${num(dn)}</td><td class="n">${num(t.status === 'open' || !t.status ? Math.max(0, (+l.qty || 0) - dn) : 0)}</td>` : `<td>${esc(l.loc)}${l.cond === 'Damaged' ? ' <span class="note">(damaged)</span>' : ''}</td>${t.type === 'conv' ? `<td><span class="chip ch-sku">${esc(D.products[l.tpid] ? skuCode(D.products[l.tpid], l.tsize) : '(deleted)')}</span></td>` : ''}${t.type === 'tr' || t.type === 'dmg' ? `<td>${esc(l.to)}</td>` : ''}${t.type === 'in' ? `<td>${esc(l.lot || '')}</td>` : ''}<td class="n">${num(l.qty)}</td>`}${sr ? t.type === 'tr' && !(r > 0) ? '<td class="n">—</td><td class="n">—</td>' /* a transfer line saved without a value */ : `<td class="n">${inr(r)}</td><td class="n">${inr(r * Math.abs(l.qty))}</td>` : ''}</tr>`; }).join('')}</tbody></table>`;
}
const stBadge = t => t.status === 'pending' ? '<span class="st st-low">Pending approval</span>' : t.status === 'cancelled' ? '<span class="st st-out">Cancelled</span>' : t.status === 'closed' ? '<span class="st st-ok">Closed</span>' : t.status === 'open' ? '<span class="st st-low">Open</span>' : '<span class="st st-ok">Posted</span>';
function openView(id, kind) {
  const t = kind ? D[kind][id] : D.txns[id]; if (!t) return; vRef = { id, kind }; const cfg = TYPE[kind || t.type];
  const qty = (t.lines || []).reduce((a, l) => a + (t.type === 'adj' ? +l.qty || 0 : Math.abs(+l.qty || 0)), 0) /* adjustment: net of minus and plus lines */, skus = new Set((t.lines || []).map(l => l.pid + '|' + l.size)).size;
  const rates = t.type === 'in' || t.type === 'pret' ? lineRates(t) : (t.lines || []).map(l => +l.rate || 0), value = (t.lines || []).reduce((a, l, i) => a + (rates[i] || 0) * Math.abs(+l.qty || 0), 0);
  const sv = seeMoney && (t.type === 'in' || t.type === 'pret' || kind === 'po' || (!!cfg.rate && (t.type !== 'tr' || rates.some(r => r > 0)))); // R220: rates and values are for money staff only; no "Value ₹0.00" on types without a rate (or on a transfer saved without a value)
  $('vBody').innerHTML = `<h2>${esc(cfg.n)} ${esc(t.no)} ${stBadge(t)}</h2>
    <div class="g4"><div><small class="small">Date</small><b>${esc(fD(t.date))}</b> <span class="note">${esc(fT(t.at))}</span></div>${cfg.party ? `<div><small class="small">${esc(cfg.party)}</small><b>${esc(t.party || '—')}</b></div>` : ''}${cfg.ref ? `<div><small class="small">${esc(cfg.ref)}</small><b>${esc(t.ref || '—')}</b></div>` : ''}<div><small class="small">Entered by</small><b>${esc(whoTxt(t))}</b></div>
    ${t.reason ? `<div><small class="small">Reason</small><b>${esc(t.reason)}</b></div>` : ''}${t.due ? `<div><small class="small">Due</small><b>${esc(fD(t.due))}</b></div>` : ''}${t.po && D.po[t.po] ? `<div><small class="small">Against PO</small><b>${esc(D.po[t.po].no)}</b></div>` : ''}${t.so && D.so[t.so] ? `<div><small class="small">Against SO</small><b>${esc(D.so[t.so].no)}</b></div>` : ''}</div>
    ${t.note ? `<p class="note">Note: ${esc(t.note)}</p>` : ''}${t.cancelReason ? `<p class="neg">Cancelled: ${esc(t.cancelReason)}</p>` : ''}${t.editedAt ? `<p class="note">Last edited ${esc(fDT(t.editedAt))} by ${esc(nameOf(t.editedBy))}</p>` : ''}
    <div class="scroll bordered" tabindex="0">${lineTable(t, kind)}</div>${(t.lines || []).some(l => (l.ser || []).length) ? `<details class="pcdet"><summary>🏷 Piece IDs in this challan (${num((t.lines || []).reduce((a, l) => a + (l.ser || []).length, 0))})</summary>${(t.lines || []).filter(l => (l.ser || []).length).map(l => `<p><b>${esc(skuCode(D.products[l.pid], l.size))}</b>: ${l.ser.map(n => `<button class="lnk mono" data-pcv="${n}">${esc(pcCode(n))}</button>`).join(' ')}</p>`).join('')}</details>` : ''}
    <p><b>${skus} SKU${skus === 1 ? '' : 's'} · ${num(qty)} ${qty === 1 ? 'pc' : 'pcs'}</b>${sv ? ` · Value <b class="val">${inr(value)}</b>` : ''}</p>${sv && t.type === 'tr' ? `<p class="note">${trTaxHtml(t.lines)}</p>` : ''}<div id="vAtt"></div>`;
  if (t.att) getDoc('att', id).then(a => { if (a && safeImg(a.img) && vRef && vRef.id === id) $('vAtt').innerHTML = `<p class="small">Bill / challan photo</p><img src="${a.img}" alt="Bill photo" class="attv">`; }).catch(() => {});
  const A = [];
  if (kind) {
    if (t.status === 'open' && canWrite && canS(kind, 'e') && canS(kind === 'po' ? 'in' : 'out', 'a')) A.push(['recv', kind === 'po' ? 'Receive stock (inward)' : 'Dispatch from order', kind === 'po' ? 'b-grn' : 'b-org']);
    if (kind === 'so' && t.status === 'open') A.push(['pick', 'Pick list PDF', 'b-pdf']); // F06-004: no pick list for a cancelled or closed order
    if (t.status === 'open' && canWrite && canS(kind, 'e')) A.push(['oedit', 'Edit', ''], ['oclose', 'Close order', '']); if (t.status === 'open' && canWrite && canS(kind, 'd')) A.push(['ocancel', 'Cancel order', 'b-red']);
    if (admin || (canWrite && canS(kind, 'd'))) A.push(['odel', 'Delete', 'b-red']);
  } else {
    if (t.status === 'pending' && admin) A.push(['appr', 'Approve', 'b-grn'], ['rej', 'Reject', 'b-red']);
    if (live(t) && canS(t.type, 'e') && canWrite && !locked(t.date) && t.type !== 'adj') A.push(['edit', 'Edit', '']);
    if (t.status !== 'cancelled' && canS(t.type, 'd') && canWrite && !locked(t.date)) A.push(['cancel', 'Cancel challan', 'b-red']);
    if (admin || (canWrite && canS(t.type, 'd') && !locked(t.date))) A.push(['del', 'Delete', 'b-red']);
    if (t.type === 'out' && live(t)) A.push(['inv', 'GST tax invoice', 'b-pdf']);
    if ((t.lines || []).some(l => (l.ser || []).length)) A.push(['pclbl', '🏷 Piece labels', '']);
  }
  A.push(['print', 'Print / PDF', 'b-pdf']);
  $('vActs').innerHTML = A.map(([a, l, c]) => `<button data-va="${a}" class="${c}">${l}</button>`).join('') + '<button data-va="close">Close</button>';
  $('vErr').textContent = ''; if (!$('vDlg').open) $('vDlg').showModal(); fillNames();
}
function askReason(title, hint) { return new Promise(res => { $('rsT').textContent = title; $('rsX').textContent = hint || ''; $('rsIn').value = ''; $('rsDlg').returnValue = ''; $('rsDlg').onclose = () => res($('rsDlg').returnValue === 'ok' ? $('rsIn').value.trim() || 'No reason given' : null); $('rsDlg').showModal(); $('rsIn').focus(); }); }
function confirm2(t, x, yes) { return new Promise(res => { $('cfT').textContent = t; $('cfX').textContent = x; $('cfY').textContent = yes; $('cfDlg').returnValue = ''; $('cfDlg').onclose = () => res($('cfDlg').returnValue === 'yes'); $('cfDlg').showModal();
  // Enter answers the question: Cancel for a delete or clear, Yes for the rest (the close button no longer takes the focus)
  const risky = /delete|remove|clear|discard|close without|cancel|reject/i.test(yes); (risky ? $('cfDlg').querySelector('button[value=no]') : $('cfY')).focus(); }); }
$('vActs').addEventListener('click', async e => {
  const b = e.target.closest('[data-va]'); if (!b) return; const a = b.dataset.va, { id, kind } = vRef, t = kind ? D[kind][id] : D.txns[id], err = $('vErr'); err.textContent = '';
  if (a === 'pclbl') return openCodes((t.lines || []).flatMap(l => (l.ser || []).map(n => l.pid + '|' + l.size + '|' + n)));
  const strip = x => { const { id, ...r } = x; return r; };
  try {
    if (a === 'close') return $('vDlg').close();
    if (a === 'print') return printDoc(t, kind);
    if (a === 'inv') return taxInvoice(t);
    if (a === 'pick') return pickList(t);
    if (a === 'edit') { $('vDlg').close(); return openEntry(t.type, id); }
    if (a === 'oedit') { $('vDlg').close(); return openEntry(kind, id); }
    if (a === 'recv') { $('vDlg').close(); openEntry(kind === 'po' ? 'in' : 'out', null, { party: t.party, link: id }); if ($('eDlg').open && E.link === id) $('eLinkFill').click(); return; } // only when the entry really opened
    if (a === 'oclose' || a === 'ocancel') {
      if (!(await confirm2((a === 'oclose' ? 'Close order ' : 'Cancel order ') + t.no + '?', a === 'oclose' ? 'Pending quantities will no longer be reserved or expected.' : 'The order will be marked cancelled. Linked challans stay as they are.', a === 'oclose' ? 'Close order' : 'Cancel order'))) return;
      await put(kind, id, { ...strip(t), status: a === 'oclose' ? 'closed' : 'cancelled' }); logIt(`${a === 'oclose' ? 'Closed' : 'Cancelled'} ${TYPE[kind].n.toLowerCase()} ${t.no}`); return openView(id, kind); }
    if (a === 'odel') { const linked = V.txns.filter(x => x[kind] === id && x.status !== 'cancelled');
      if (linked.length) return err.textContent = `This order has ${linked.length} challan(s) against it (${linked.slice(0, 3).map(x => x.no).join(', ')}${linked.length > 3 ? '…' : ''}). Close or cancel the order instead of deleting it.`;
      if (!(await confirm2('Delete order ' + t.no + '?', 'It will be removed completely.', 'Delete'))) return; await del(kind, id); logIt(`Deleted ${TYPE[kind].n.toLowerCase()} ${t.no}`); return $('vDlg').close(); }
    if (a === 'appr') { if (apBusy) return; apBusy = true; try { /* a second tap while the first is saving: nothing more */
      if (locked(t.date)) return err.textContent = `Entries up to ${fD(SET().lockDate)} are locked. Change the lock date in Settings first, or reject this entry.`;
      const m = checkStock(null, { ...t, status: 'ok' }); if (m) return err.textContent = m; { const ops = [['txns', id, { ...strip(t), status: 'ok', approvedBy: me, approvedAt: Date.now() }]]; if (t.type === 'in' && seeMoney) { const rt = (D.txnprice[id] || {}).rates || []; ops.push(...buyOps(id, t.date, t.at || 0, (t.lines || []).map((l, i) => ({ pid: l.pid, size: l.size, rate: rt[i] })))); } /* the buy price is set now, not when the entry was still waiting */ await putMany(ops); } logIt(`Approved ${TYPE[t.type].n.toLowerCase()} ${t.no}`); toast('Approved'); return openView(id); } finally { apBusy = false; } }
    if (a === 'rej' || a === 'cancel') {
      if (a === 'cancel' && live(t)) { const m = checkStock(t, null); if (m) return err.textContent = 'Cannot cancel: stock from this challan is already used. ' + m; }
      const r = await askReason(a === 'rej' ? 'Reject ' + t.no : 'Cancel ' + t.no, 'Write the reason. The challan stays in the records as cancelled.'); if (r == null) return;
      await put('txns', id, { ...strip(t), status: 'cancelled', cancelReason: (a === 'rej' ? 'Rejected: ' : '') + r, cancelledBy: me, cancelledAt: Date.now() });
      logIt(`${a === 'rej' ? 'Rejected' : 'Cancelled'} ${TYPE[t.type].n.toLowerCase()} ${t.no}: ${r}`, (t.lines || []).reduce((s, l) => s + Math.abs(l.qty), 0)); toast(a === 'rej' ? 'Rejected.' : 'Cancelled.'); return openView(id);
    }
    if (a === 'del') { const m = live(t) ? checkStock(t, null) : ''; if (m) return err.textContent = 'Cannot delete: ' + m;
      if (!(await confirm2('Delete ' + t.no + '?', 'It will be removed completely. Prefer Cancel to keep an audit trail.', 'Delete'))) return;
      // the challan, its prices and its photo go together, in one request
      await putMany([['txns', id, null]].concat(seeMoney && D.txnprice[id] ? [['txnprice', id, null]] : [], t.att && !local ? [['att', id, null]] : [])); if (t.att && local) putAtt(id, null).catch(() => {}); logIt(`Deleted ${TYPE[t.type].n.toLowerCase()} ${t.no}`); $('vDlg').close(); toast('Deleted ' + t.no); }
  } catch (x) { err.textContent = failMsg(x); }
});

function printDoc(t, kind) {
  const cfg = TYPE[kind || t.type], rates = t.type === 'in' || t.type === 'pret' ? lineRates(t) : (t.lines || []).map(l => +l.rate || 0);
  const sv = seeMoney && (t.type === 'in' || t.type === 'pret' || kind === 'po' || (!!cfg.rate && (t.type !== 'tr' || rates.some(r => r > 0)))); // R220
  const tt = sv && t.type === 'tr' ? trTax(t.lines) : null, f2 = n => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), tail = !tt ? [] : !tt.sup ? ['Same state: no GST on this transfer'] : !tt.tx ? [] : [`Taxable value: ${f2(tt.tx)}` + (tt.i ? `    IGST ${[...tt.g].join('% / ')}%: ${f2(tt.i)}` : '') + (tt.c ? `    CGST: ${f2(tt.c)}    SGST: ${f2(tt.c)}` : '') + `    Total: ${f2(tt.total)}`, 'Value is before GST.']; // transfer to another state (or GSTIN): the tax lines
  const rows = (t.lines || []).map((l, i) => { const p = D.products[l.pid] || { name: '?', code: '?' }; return [i + 1, skuCode(p, l.size), p.name, l.size].concat(kind ? [] : [l.loc + (l.to ? ' > ' + l.to : '')], [l.qty], sv ? [r2(rates[i]), r2(rates[i] * Math.abs(l.qty))] : []); });
  const q = (t.lines || []).reduce((a, l) => a + (t.type === 'adj' ? +l.qty || 0 : Math.abs(l.qty)), 0) /* adjustment: net total */, v = (t.lines || []).reduce((a, l, i) => a + rates[i] * Math.abs(l.qty), 0);
  doPdf({ title: `${cfg.n} ${t.no}`, h: ['#', 'SKU code', 'Item', 'Size'].concat(kind ? [] : ['Facility'], ['Qty'], sv ? ['Rate', 'Amount'] : []), rows, foot: ['', '', 'Total', ''].concat(kind ? [] : [''], [q], sv ? ['', r2(v)] : []) },
    [`${SET().company || ''}`, `Date: ${fD(t.date)} ${fT(t.at)}${t.status && t.status !== 'ok' ? '   Status: ' + t.status.toUpperCase() : ''}`, `${cfg.party ? cfg.party + ': ' + (t.party || '—') + '    ' : ''}${cfg.ref ? cfg.ref + ': ' + (t.ref || '—') : ''}${t.reason ? '    Reason: ' + t.reason : ''}`].concat(t.note ? ['Note: ' + t.note] : []), { portrait: true, sign: true, ...(tail.length ? { tail } : {}) });
}
function pickList(o) {
  if (o.status !== 'open') return toast('Only an open order has a pick list. This order is ' + (o.status || 'not open') + '.'); // F06-004
  const st = V.orderState[o.id], rows = [], seen = new Set();
  (o.lines || []).forEach(l => { const k = l.pid + '|' + l.size, q = (st.pend || {})[k] || 0; if (q <= 0 || seen.has(k)) return; seen.add(k); /* pend is the whole SKU: one row for it, even when it is on two order lines */ const p = D.products[l.pid] || {}; const facs = myFacList().map(f => [f, V.stock[k + '|' + f] || 0]).filter(x => x[1] > 0).map(x => `${x[0]} (${x[1]})`).join(', ');
    rows.push([skuCode(p, l.size), p.name || '', l.size, rackOf(p, l.size), facs || 'NO STOCK', q, '']); });
  doPdf({ title: 'Pick list ' + o.no, h: ['SKU code', 'Item', 'Size', 'Rack', 'Available at', 'Pick qty', 'Picked'], rows }, (SET().company ? [SET().company] : []).concat([`Customer: ${o.party || '-'}   Order date: ${fD(o.date)}${o.due ? '   Due: ' + fD(o.due) : ''}`, `Generated: ${fD(srvToday())}`]), { portrait: true });
}
function words(n) {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'], b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = x => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : ''), three = x => (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 ? two(x % 100) : '');
  n = Math.round(n); if (n < 0) return 'Minus ' + words(-n); // batch 2 bug 71: a negative amount reads as Minus ...
  if (!n) return 'Zero'; let s = ''; const cr = Math.floor(n / 1e7), la = Math.floor(n / 1e5) % 100, th = Math.floor(n / 1e3) % 100, rest = n % 1000;
  if (cr) s += (cr >= 1000 ? words(cr) : three(cr)) + ' Crore '; if (la) s += two(la) + ' Lakh '; if (th) s += two(th) + ' Thousand '; if (rest) s += three(rest); return s.trim();
}
// Rupees and paise in words: 1234.5 → "Rupees One Thousand Two Hundred Thirty Four and Fifty Paise only"
const rupeesWords = v => { const p = Math.round(Math.abs(v) * 100), r = Math.floor(p / 100), ps = p % 100; return 'Rupees ' + words(r) + (ps ? ' and ' + words(ps) + ' Paise' : '') + ' only'; };
const fyOf = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7); return m >= 4 ? y : y - 1; };
// A GST invoice number: its own series for each financial year (April–March), with no gaps or repeats,
// handed out by the server and kept in 'inv' (the same number every time the invoice is printed again).
const invBusy = {}, invSer = {};
async function invNoOf(t) {
  const have = D.inv[t.id]; if (have && have.no) return have.no;
  // F03-007: no made-up number here. 'INV-' + challan no is not in the INV/yy-yy/nnnn series and is not saved, so a tax invoice is not printed without the server's number.
  if (local || typeof window.cfInvoice !== 'function') throw Object.assign(new Error('The tax invoice number comes from the server. Connect to the server and print again. No number was used.'), { userMsg: 'The tax invoice number comes from the server. Connect to the server and print again. No number was used.' }); /* R210: the check is for the function that is called */
  if (!canWrite) throw Object.assign(new Error('An admin or staff member must make this invoice first.'), { code: 'permission_denied' });
  // a second click while the first is still running (or before the saved number has come back) gets the same number, not a new one
  return invBusy[t.id] || (invBusy[t.id] = invNoNew(t).finally(() => { delete invBusy[t.id]; })); // batch 2 bug 71: the entry is dropped once the number is back (or failed)
}
async function invNoNew(t) {
  const r = await window.cfInvoice(t.id, fyOf(t.date), t.no, t.date); if (!r || !r.no) throw new Error('invoice number'); return r.no;
}
async function taxInvoice(t) {
  const S = SET(), incl = S.incl !== false;
  // Seller state = the state of the facility the line left from, else the company state: the same rule as the GST summary report.
  const sst = l => facInfo(l.loc).state || S.state || '', sameOf = l => !t.bstate || !sst(l) || t.bstate.trim().toLowerCase() === sst(l).trim().toLowerCase();
  const locs = [...new Set((t.lines || []).map(l => l.loc))], F = locs.length === 1 ? facInfo(locs[0]) : {}, selSt = F.state || S.state || '', ownG = !!(F.state && F.gstin); // all lines from one facility with its own GSTIN: print that one
  // R177: one invoice has one seller GSTIN and one tax split. Lines sent from facilities in different states cannot be on one invoice.
  { const sts = [...new Set((t.lines || []).map(l => sst(l).trim().toLowerCase()))]; if (sts.length > 1) return toast('This dispatch has lines from facilities in different states. One GST invoice cannot mix them: make one dispatch per state. No invoice number was used.'); }
  if (!seeMoney) return toast('The GST invoice needs the “see prices” right: sale rates are not on this device.'); // was: every line printed at Rs. 0 and an invoice number was used up
  let no; try { no = await invNoOf(t); } catch (e) { return toast(e.code ? failMsg(e) : e.userMsg || 'Could not make the invoice number. Try again.'); }
  let tot = { tx: 0, c: 0, s: 0, i: 0, amt: 0 }; const rows = (t.lines || []).map((l, i) => { const same = sameOf(l), p = D.products[l.pid] || {}, g = gstOf(p, +l.rate || 0, incl), amt = (+l.rate || 0) * l.qty, tx0 = incl ? amt / (1 + g / 100) : amt, tax0 = tx0 * g / 100;
    const tx = r2(tx0), tax = r2(tax0), cg = same ? r2(tax / 2) : 0, sg = same ? r2(tax - cg) : 0, ig = same ? 0 : tax, lt = r2(tx + tax); // paise: each line rounded once, the footer adds the rounded lines
    tot.tx = r2(tot.tx + tx); tot.c = r2(tot.c + cg); tot.s = r2(tot.s + sg); tot.i = r2(tot.i + ig); tot.amt = r2(tot.amt + lt);
    return [i + 1, (p.name || '') + ' (' + skuCode(p, l.size) + ')', p.hsn || '', l.qty, r2(incl ? (+l.rate || 0) / (1 + g / 100) : +l.rate || 0), tx, g + '%', cg, sg, ig, lt]; });
  const extra = r2(Math.max(0, +t.extra || 0)), payable = r2(tot.amt + extra), grand = Math.round(payable), ro = r2(grand - payable);
  const sellerMissing = !S.company || !(ownG ? F.gstin : S.gstin); // the printed seller name / GSTIN was a placeholder when Settings were empty
  if (sellerMissing || !t.bstate) toast((sellerMissing ? 'Company name or GSTIN is empty in Settings: fill them in before you give this invoice. ' : '') + (!t.bstate ? 'Customer state is empty: CGST + SGST is used. Edit the dispatch and fill the customer state for an IGST sale.' : ''));
  doPdf({ title: 'TAX INVOICE  ' + no, h: ['#', 'Item', 'HSN', 'Qty', 'Rate', 'Taxable', 'GST', 'CGST', 'SGST', 'IGST', 'Total'], rows,
    foot: ['', 'Total', '', (t.lines || []).reduce((a, l) => a + l.qty, 0), '', r2(tot.tx), '', r2(tot.c), r2(tot.s), r2(tot.i), r2(tot.amt)] },
    [`${S.company || ''}   GSTIN: ${(ownG ? F.gstin : S.gstin) || '-'}`, `${(ownG && F.addr ? F.addr : S.addr) || ''}${selSt ? '   State: ' + selSt : ''}`, `Bill to: ${t.party || '-'}   GSTIN: ${t.bgst || '-'}   Place of supply: ${t.bstate || ((selSt || '-') + ' (not entered, same state assumed)')}`, `Invoice no: ${no}   Invoice date: ${fD(t.date)}   Order ref: ${t.ref || '-'}   Challan: ${t.no}`],
    { tail: [...(extra ? [`Other charges (not taxed): ${extra.toFixed(2)}`] : []), `Round off: ${ro >= 0 ? '+' : ''}${ro.toFixed(2)}    Invoice total: ${grand.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, `Amount in words: ${rupeesWords(grand)}`, incl ? 'Rates include GST.' : 'Rates exclude GST.', 'This is a computer-generated invoice.'], sign: true, portrait: false });
}
HOOKS.push(() => { if ($('vDlg').open && vRef) { const e = $('vErr').textContent, t = vRef.kind ? D[vRef.kind][vRef.id] : D.txns[vRef.id]; if (!t) return $('vDlg').close();
  // a sync redraw keeps the opened Piece IDs list and the action button that had the focus
  const det = $('vBody').querySelector('details'), wasOpen = !!(det && det.open), ae = document.activeElement, fa = ae && ae.dataset && ae.dataset.va && $('vActs').contains(ae) ? ae.dataset.va : '';
  openView(vRef.id, vRef.kind); $('vErr').textContent = e;
  if (wasOpen) { const d2 = $('vBody').querySelector('details'); if (d2) d2.open = true; }
  if (fa) { const b = $('vActs').querySelector(`[data-va="${fa}"]`); if (b) b.focus({ preventScroll: true }); } } });
