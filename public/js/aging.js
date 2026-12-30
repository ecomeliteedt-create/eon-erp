/* ---------- Aging: every piece has an ID; days in stock and interest per day ---------- */
let agSeg = lsGet('erpAgSeg', 'sum'), agLim = 200, agSt = 'in', agPer = 'month';
const agOpen = new Set(), agSel = new Set();
const AG_SEGS = [['sum', '▦ Summary'], ['sku', '☰ Stock by age'], ['grid', '▤ Size grid'], ['pcs', '🏷 Pieces'], ['sold', '✓ Sold & cleared'], ['day', '📅 Daily ledger'], ['mon', '🗓 Monthly ledger'], ['set', '⚙ Settings']];
const agBand = d => { const [a, b, c] = agBands(); return d <= a ? 0 : d <= b ? 1 : d <= c ? 2 : 3; };
const agCls = d => 'ag' + agBand(d);
const agBandName = i => { const [a, b, c] = agBands(); return [`0–${a} days`, `${a + 1}–${b} days`, `${b + 1}–${c} days`, `${c + 1}+ days`][i]; };
const agChip = d => `<span class="agc ${agCls(d)}">${num(d)} days</span>`;
const pcStTxt = p => p.st === 'in' ? `In stock · ${p.loc}` : p.st === 'dmg' ? 'Damaged stock' : p.st === 'sold' ? 'Sold' : p.st === 'pret' ? 'Returned to vendor' : p.st === 'dup' ? 'Duplicate ID (not counted)' : 'Written off';
const pcInt = p => (+p.buy || 0) * intFac(dayNo(p.since), dayNo(p.out || srvToday())); // F10-001: each day at the rate of that day
const pcSku = p => D.products[p.pid] ? skuCode(D.products[p.pid], p.size) : '(deleted)_' + p.size; // a deleted product has no code any more
const pcName = p => (D.products[p.pid] || {}).name || '(deleted product)';
const inr2 = v => inr(v);

// a piece shows when it is at the chosen facility; staff limited to some facilities see only theirs (and Damaged)
const agFacOk = (p, f) => f ? p.loc === f : !myFacs || myFacs.includes(p.loc) || p.loc === DMG;
/* pieces lying in stock, after the toolbar filters */
function agStock() {
  const f = $('agFac').value, a = $('agAge').value, q = $('agQ').value.trim().toLowerCase();
  return Object.values(V.pc || {}).filter(p => (p.st === 'in' || p.st === 'dmg') && D.products[p.pid] && agFacOk(p, f) && (a === '' || agBand(pcDays(p)) === +a)
    && (!q || pcCode(p.n).toLowerCase().includes(q) || (pcSku(p) + ' ' + pcName(p) + ' ' + ((D.products[p.pid] || {}).brand || '')).toLowerCase().includes(q)));
}
function agUntracked() { let u = 0; const by = {}; Object.entries(V.stock).forEach(([kl, q]) => { if (q <= 0) return; if (myFacs && !myFacs.includes(kl.split('|')[2])) return; /* R278: only the facilities this user may see */ const t = ((V.pcPool || {})[kl] || []).length; if (q > t) { u += q - t; by[kl] = q - t; } }); return { u, by }; }
function agGroups(list) {
  const m = {}; list.forEach(p => { const k = p.pid + '|' + p.size, g = m[k] = m[k] || { k, pid: p.pid, size: p.size, ps: [], facs: new Set(), val: 0, pd: 0, it: 0, old: 0, sum: 0, since: p.since };
    g.ps.push(p); g.facs.add(p.loc); const d = pcDays(p); g.val += +p.buy || 0; g.pd += ipd(p.buy); g.it += pcInt(p); g.sum += d; if (d >= g.old) { g.old = d; g.since = p.since; } });
  return Object.values(m).map(g => ({ ...g, avg: Math.round(g.sum / g.ps.length) })).sort((a, b) => b.old - a.old || b.it - a.it);
}

VIEWS.aging = () => {
  $('agSeg').innerHTML = AG_SEGS.filter(([k]) => seeMoney || (k !== 'day' && k !== 'mon')).map(([k, l]) => `<button data-ag="${k}" class="${agSeg === k ? 'on' : ''}">${l}</button>`).join('');
  fillSel('agFac', [...(myFacs || V.fac), DMG], 'All facilities');
  if (!$('agAge').options.length || $('agAge').dataset.b !== agBands().join()) { const c = $('agAge').value; $('agAge').innerHTML = '<option value="">All ages</option>' + [0, 1, 2, 3].map(i => `<option value="${i}">${agBandName(i)}</option>`).join(''); $('agAge').value = c; $('agAge').dataset.b = agBands().join(); }
  $('agRateC').textContent = `Interest ${agRate()}% / month`;
  const un = agUntracked();
  const dn = (V.pcDup || []).length, dupHtml = dn ? `<div class="card agnote agdup"><b>⚠ ${num(dn)} duplicate piece ID${dn > 1 ? 's' : ''} found</b><span>The same stock got IDs twice (extra IDs: ${esc(pcRanges(V.pcDup))}). Aging already counts these pieces only once. ${canS('aging', 'e') ? 'Remove the extra IDs to clean it up.' : 'Ask the admin to remove them.'}</span>${canS('aging', 'e') ? `<button class="b-red" id="agDupFix">Remove ${num(dn)} duplicate IDs</button>` : ''}</div>` : '';
  $('agNote').innerHTML = dupHtml + (un.u ? `<div class="card agnote"><b>${num(un.u)} piece(s) in stock have no ID yet</b><span>Stock entered before piece IDs started. ${canS('aging', 'e') ? 'Give them IDs once and print labels; their age is taken from the old purchase dates.' : 'Ask the admin to give them IDs.'}</span>${canS('aging', 'e') ? `<button class="b-ind" id="agTag">🏷 Give IDs to ${num(un.u)} ${un.u === 1 ? 'piece' : 'pieces'}</button>` : ''}</div>` : '');
  const B = $('agBody');
  ({ sum: agSum, sku: agSku, grid: agGrid, pcs: agPcs, sold: agSold, day: agDay, mon: agMon, set: agSet }[agSeg] || agSum)(B);
};

function agTile(t, v, s, cls = '') { return `<div class="card agt ${cls}"><small>${t}</small><b>${v}</b><span>${s}</span></div>`; }
function agSum(B) {
  const L = agStock(), G = agGroups(L), val = L.reduce((a, p) => a + (+p.buy || 0), 0), pdv = L.reduce((a, p) => a + ipd(p.buy), 0), it = L.reduce((a, p) => a + pcInt(p), 0);
  const avg = L.length ? Math.round(L.reduce((a, p) => a + pcDays(p), 0) / L.length) : 0, old = L.reduce((a, p) => Math.max(a, pcDays(p)), 0);
  const bk = [0, 1, 2, 3].map(i => { const ps = L.filter(p => agBand(pcDays(p)) === i); return { i, n: ps.length, v: ps.reduce((a, p) => a + (+p.buy || 0), 0), d: ps.reduce((a, p) => a + ipd(p.buy), 0) }; });
  const mx = Math.max(1, ...bk.map(b => seeMoney ? b.v : b.n));
  const top = G.slice().sort((a, b) => seeMoney ? b.it - a.it : b.old - a.old).slice(0, 8);
  B.innerHTML = `<div class="agtiles">${agTile('PIECES IN STOCK', num(L.length), 'each with its own ID')}${seeMoney ? agTile('STOCK VALUE (PIECE COST)', inr0(val), 'each piece at its own buy price; Stock Overview uses ' + { last: 'the last buy rate', wavg: 'the average cost', fifo: 'FIFO cost' }[valMethod()] + ', so the two can differ a little') + agTile('INTEREST PER DAY', inr2(pdv), `@ ${agRate()}% per month`, 'ag1') + agTile('INTEREST SO FAR', inr0(it), 'on stock lying now', 'ag3') : agTile('AVERAGE AGE', num(avg) + ' days', 'per piece') + agTile('OLDEST PIECE', num(old) + ' days', 'still in stock', 'ag3')}</div>
  <div class="agbk">${bk.map(b => `<button class="card agb ag${b.i}" data-band="${b.i}"><b class="t">${agBandName(b.i)}</b><div><b class="n">${num(b.n)}</b> pieces</div><div class="bar"><i style="width:${Math.max(4, Math.round((seeMoney ? b.v : b.n) * 100 / mx))}%"></i></div>${seeMoney ? `<div class="r"><span>Value</span><b>${inr0(b.v)}</b></div><div class="r"><span>Interest / day</span><b>${inr2(b.d)}</b></div>` : ''}</button>`).join('')}</div>
  <div class="agrow"><div class="card agtop"><div class="h"><b>${seeMoney ? '💸 Costing you the most' : '⏳ Lying the longest'}</b><span class="note">${seeMoney ? 'interest so far' : 'days'}</span></div>
    ${top.length ? top.map(g => { const p = D.products[g.pid]; return `<div class="ti" data-gk="${esc(g.k)}">${thumb(p, 's')}<div><b>${esc(p.name)} · ${esc(g.size)}</b><small class="small">${esc(skuCode(p, g.size))} · ${num(g.ps.length)} pcs · since ${esc(fD(g.since))}</small></div>${agChip(g.old)}${seeMoney ? `<b class="v ${agCls(g.old)}">${inr0(g.it)}</b>` : ''}</div>`; }).join('') : '<p class="empty">No pieces with an ID in stock yet.</p>'}
    ${top.length ? `<div class="acts"><button data-ag="sku">See all by age →</button><button class="b-pdf" id="agClear">Clearance list (${agBandName(3)})</button></div>` : ''}</div>
  ${seeMoney ? `<div class="card aghold"><b>Total holding cost</b><div class="r"><span>Stock value</span><b>${inr0(val)}</b></div><div class="r"><span>Interest rate</span><b>${agRate()}% per month</b></div><div class="r"><span>Interest every day</span><b class="ag1">${inr2(pdv)}</b></div><div class="r"><span>Interest every month</span><b class="ag1">${inr0(pdv * 30)}</b></div><div class="r big"><span>Interest already spent on stock lying now</span><b class="ag3">${inr0(it)}</b></div>${(() => { const C = hcCalc(), o = C.days[C.N - 1] || { rent: 0, elec: 0, n: 0 }, st = o.rent + o.elec, all = L.reduce((a, p) => a + pcCost(p).hold, 0); return `<div class="r"><span>Rent + electricity today</span><b>${inr(st)}</b></div><div class="r"><span>Per piece today</span><b class="ag1">${o.n ? '₹' + (st / o.n).toFixed(3) : '—'}</b></div><div class="r big"><span>All holding cost on stock lying now</span><b class="ag3">${inr0(all)}</b></div>`; })()}<button data-ag="set">⚙ Change interest, rent and bills</button></div>` : ''}</div>`;
}

function agSku(B) {
  const G = agGroups(agStock()), sh = G.slice(0, agLim);
  B.innerHTML = `<div class="card"><div class="scroll" tabindex="0"><table class="agtbl"><thead><tr><th>Item / SKU</th><th>Facility</th><th class="n">Pieces</th><th>Oldest</th><th class="n">Avg days</th><th>In since</th>${seeMoney ? '<th class="n">Value</th><th class="n">Per day</th><th class="n">Interest so far</th>' : ''}<th><span class="sr">Actions</span></th></tr></thead><tbody>
  ${sh.map(g => { const p = D.products[g.pid], open = agOpen.has(g.k); return `<tr class="agr${open ? ' open' : ''}" data-gk="${esc(g.k)}"><td><div class="it">${thumb(p, 's')}<span><b>${esc(p.name)}</b><small class="small">${esc(skuCode(p, g.size))} · Size ${esc(g.size)}</small></span></div></td><td>${esc([...g.facs].join(', '))}</td><td class="n"><b>${num(g.ps.length)}</b></td><td>${agChip(g.old)}</td><td class="n">${num(g.avg)}</td><td>${esc(fD(g.since))}</td>${seeMoney ? `<td class="n">${inr0(g.val)}</td><td class="n">${inr2(g.pd)}</td><td class="n"><b class="${agCls(g.old)}">${inr2(g.it)}</b></td>` : ''}<td><button class="xs">${open ? '▴' : '▾'} ${num(g.ps.length)} IDs</button></td></tr>
    ${open ? `<tr class="agx"><td colspan="${seeMoney ? 10 : 7}"><div class="pcs">${g.ps.slice().sort((a, b) => pcDays(b) - pcDays(a)).map(x => `<button class="pcb ${agCls(pcDays(x))}" data-pc="${x.n}"><b>${esc(pcCode(x.n))}</b><small>${num(pcDays(x))} d · ${esc(x.loc)}${seeMoney ? ' · ' + inr2(pcInt(x)) : ''}</small></button>`).join('')}</div><div class="acts"><button data-lblk="${esc(g.k)}">🖨 Print ${num(g.ps.length)} labels</button></div></td></tr>` : ''}`; }).join('') || `<tr><td colspan="10" class="empty">No pieces match.</td></tr>`}
  </tbody></table></div>${G.length > agLim ? `<div class="more"><button id="agMore">Show more (${num(G.length - agLim)} left)</button></div>` : ''}</div>`;
}

function agGrid(B) {
  const L = agStock(), byP = {}; L.forEach(p => { (byP[p.pid] = byP[p.pid] || []).push(p); });
  const all = Object.entries(byP).map(([pid, ps]) => ({ pid, ps, old: ps.reduce((m, p) => Math.max(m, pcDays(p)), 0), it: ps.reduce((a, p) => a + pcInt(p), 0), pd: ps.reduce((a, p) => a + ipd(p.buy), 0) })).sort((a, b) => b.old - a.old), rows = all.slice(0, agLim);
  const leg = [0, 1, 2, 3].map(i => `<span><i class="sw ag${i}"></i>${agBandName(i)}</span>`).join('');
  B.innerHTML = `<div class="card aglegend">${leg}<span class="note">Box = pieces of that size · colour = age of the oldest piece · tap a box to see its IDs</span></div>
  ${rows.map(r => { const p = D.products[r.pid]; return `<div class="card aggrid">${thumb(p)}<div class="gi"><b>${esc(p.name)}</b><small class="small">${esc(p.code)} · ${num(r.ps.length)} pcs</small>${seeMoney ? `<small class="small"><span class="ag1">${inr2(r.pd)} / day</span> · <b class="ag3">${inr0(r.it)} so far</b></small>` : ''}</div><div class="gc">${(p.sizes || []).slice().sort(sizeSort).map(s => { const ps = r.ps.filter(x => x.size === s); if (!ps.length) return `<div class="gx none"><b>${esc(s)}</b><span>—</span></div>`; const d = Math.max(...ps.map(pcDays)); return `<button class="gx ${agCls(d)}" data-gk="${esc(r.pid + '|' + s)}"><b>${esc(s)}</b><span class="q">${num(ps.length)} pcs</span><span>${num(d)} days</span></button>`; }).join('')}</div></div>`; }).join('') || '<div class="card"><p class="empty">No pieces with an ID in stock yet.</p></div>'}
  ${all.length > agLim ? `<div class="card more"><button id="agMore">Show more (${num(all.length - agLim)} products left)</button></div>` : '' /* the grid stopped at 200 products with no button */}`;
}

function agPcList() {
  const q = $('agQ').value.trim().toLowerCase(), f = $('agFac').value, a = $('agAge').value;
  return Object.values(V.pc || {}).filter(p => (D.products[p.pid] || (p.st !== 'in' && p.st !== 'dmg')) /* pieces that went out stay listed after their product is deleted */ && (agSt === 'all' || (agSt === 'in' ? (p.st === 'in' || p.st === 'dmg') : p.st === agSt)) && agFacOk(p, f) && (a === '' || agBand(pcDays(p)) === +a)
    && (!q || pcCode(p.n).toLowerCase().includes(q) || (pcSku(p) + ' ' + pcName(p)).toLowerCase().includes(q))).sort((x, y) => pcDays(y) - pcDays(x) || x.n - y.n);
}
function agPcs(B) {
  const L = agPcList(), sh = L.slice(0, agLim * 2);
  B.innerHTML = `${seeMoney ? hcChips() : ''}<div class="card"><div class="agbar"><div class="seg" id="agStSeg">${[['in', 'In stock'], ['sold', 'Sold'], ['pret', 'Returned to vendor'], ['lost', 'Written off'], ['all', 'All']].map(([k, l]) => `<button data-st="${k}" class="${agSt === k ? 'on' : ''}">${l}</button>`).join('')}</div><span class="note">${num(L.length)} piece(s)</span><span class="sp"><button id="agSelAll">Select shown</button><button id="agSelX"${agSel.size ? '' : ' hidden'}>Clear</button><button class="b-ind" id="agLbl"${agSel.size ? '' : ' disabled'}>🖨 Labels (${num(agSel.size)})</button></span></div>
  <div class="scroll" tabindex="0"><table class="agtbl"><thead><tr><th><span class="sr">Select</span></th><th>Piece ID</th><th>Item / SKU</th><th>Status</th><th>In since</th><th>Days</th>${seeMoney ? '<th class="n">Buy</th>' + HC_K.filter(([k]) => hcOn[k]).map(([, l]) => `<th class="n">${l}</th>`).join('') + '<th class="n">Real cost</th>' : ''}</tr></thead><tbody>
  ${sh.map(p => { const pr = D.products[p.pid], d = pcDays(p), c = seeMoney ? pcCost(p) : null; return `<tr><td><input type="checkbox" data-sel="${p.n}"${agSel.has(p.n) ? ' checked' : ''} aria-label="Select ${esc(pcCode(p.n))}"></td><td><button class="lnk mono" data-pc="${p.n}">${esc(pcCode(p.n))}</button></td><td><div class="it">${thumb(pr, 's')}<span>${esc(pcName(p))}<small class="small">${esc(pcSku(p))}</small></span></div></td><td>${esc(pcStTxt(p))}</td><td>${esc(fD(p.since))}${p.out ? ' → ' + esc(fD(p.out)) : ''}</td><td>${agChip(d)}</td>${seeMoney ? `<td class="n">${inr0(p.buy)}</td>${HC_K.filter(([k]) => hcOn[k]).map(([k]) => `<td class="n">${inr2(c[k])}</td>`).join('')}<td class="n"><b class="${agCls(d)}">${inr2(c.real)}</b></td>` : ''}</tr>`; }).join('') || '<tr><td colspan="14" class="empty">No pieces.</td></tr>'}
  </tbody></table></div>${L.length > sh.length ? `<div class="more"><button id="agMore">Show more (${num(L.length - sh.length)} left)</button></div>` : ''}</div>`;
}

function agPeriod() { const t = srvToday(), m = t.slice(0, 7);
  // batch 2 bug 69: day counts are calendar days (setDate), not 24-hour blocks, so a DST change cannot shift the date
  const back = (s, n) => { const x = pd(s); x.setDate(x.getDate() - n); return ymd(x); };
  if (agPer === 'month') return [m + '-01', t]; if (agPer === '30') return [back(t, 29), t];
  if (agPer === 'last') { const lm = back(m + '-01', 1).slice(0, 7); return [lm + '-01', back(m + '-01', 1)]; }
  if (agPer === 'year') return [t.slice(0, 4) + '-01-01', t];
  if (agPer === 'fy') { const yy = +t.slice(0, 4), y = +t.slice(5, 7) >= 4 ? yy : yy - 1; return [y + '-04-01', t]; } // F10-006: financial year starts 1 April
  return ['0000', '9999']; }
/* a piece returned to the vendor gets its buy price back: only the interest is lost */
const pcGot = p => p.st === 'pret' ? (+p.buy || 0) : (+p.sale || 0);
function agSoldList() { const [a, b] = agPeriod(), q = $('agQ').value.trim().toLowerCase(), f = $('agFac').value;
  return Object.values(V.pc || {}).filter(p => (p.st === 'sold' || p.st === 'pret' || p.st === 'lost') /* also of a product deleted later: it was sold all the same */ && p.out >= a && p.out <= b && agFacOk(p, f)
    && (!q || pcCode(p.n).toLowerCase().includes(q) || (pcSku(p) + ' ' + pcName(p)).toLowerCase().includes(q))).sort((x, y) => cmp(y.out, x.out) || y.n - x.n); }
function agSold(B) {
  const L = agSoldList(), sh = L.slice(0, agLim * 2); let ti = 0, ts = 0, tp = 0, td = 0;
  L.forEach(p => { const it = seeMoney ? pcCost(p).hold : 0; ti += it; ts += p.sale; tp += pcGot(p) - (+p.buy || 0) - it; td += pcDays(p); });
  B.innerHTML = `<div class="agtiles">${agTile('PIECES OUT', num(L.length), 'sold, returned or written off')}${agTile('AVERAGE DAYS HELD', num(L.length ? Math.round(td / L.length) : 0), 'from coming in to going out')}${seeMoney ? agTile('HOLDING COST', inr0(ti), 'interest, rent, electricity, salary, other', 'ag3') + agTile('REAL PROFIT', inr0(tp), 'sale − buy − holding cost', 'ag0') : ''}</div>
  ${seeMoney ? hcChips() : ''}<div class="card"><div class="agbar"><select class="auto" id="agPer" aria-label="Period">${[['month', 'This month'], ['30', 'Last 30 days'], ['last', 'Last month'], ['year', 'This calendar year'], ['fy', 'This financial year'], ['all', 'All time']].map(([k, l]) => `<option value="${k}"${agPer === k ? ' selected' : ''}>${l}</option>`).join('')}</select><span class="note">Every piece that went out: how long it lay and what it really earned.</span></div>
  <div class="scroll" tabindex="0"><table class="agtbl"><thead><tr><th>Piece ID</th><th>Item / SKU</th><th>In → Out</th><th>Days</th><th>How it went</th>${seeMoney ? '<th class="n">Buy</th><th class="n">Holding cost</th><th class="n">Real cost</th><th class="n">Sale</th><th class="n">Real profit</th>' : ''}</tr></thead><tbody>
  ${sh.map(p => { const d = pcDays(p), c = seeMoney ? pcCost(p) : { hold: 0, real: 0 }, it = c.hold, pr = pcGot(p) - (+p.buy || 0) - it, t = D.txns[p.outT]; return `<tr><td><button class="lnk mono" data-pc="${p.n}">${esc(pcCode(p.n))}</button></td><td>${esc(pcName(p))}<small class="small">${esc(pcSku(p))}</small></td><td>${esc(fD(p.since))} → ${esc(fD(p.out))}</td><td>${agChip(d)}</td><td>${esc(pcStTxt(p))}${t ? ` <button class="lnk" data-view="${esc(t.id)}">${esc(t.no)}</button>` : ''}${t && t.party ? '<small class="small">' + esc(t.party) + '</small>' : ''}</td>${seeMoney ? `<td class="n">${inr0(p.buy)}</td><td class="n ag3" title="${esc(HC_K.filter(([k]) => hcOn[k]).map(([k, l]) => l + ' ' + inr2(c[k])).join(' · '))}">${inr2(it)}</td><td class="n">${inr2(c.real)}</td><td class="n">${p.sale ? inr0(p.sale) : '—'}</td><td class="n"><b class="${pr >= 0 ? 'pos' : 'neg'}">${inr2(pr)}</b></td>` : ''}</tr>`; }).join('') || `<tr><td colspan="${seeMoney ? 10 : 5}" class="empty">Nothing went out in this period.</td></tr>`}
  ${seeMoney && L.length ? `<tr class="tot"><td colspan="5"><b>Total · ${num(L.length)} ${L.length === 1 ? 'piece' : 'pieces'}</b></td><td></td><td class="n ag3"><b>${inr2(ti)}</b></td><td></td><td class="n"><b>${inr0(ts)}</b></td><td class="n"><b class="${tp >= 0 ? 'pos' : 'neg'}">${inr2(tp)}</b></td></tr>` : ''}
  </tbody></table></div>${L.length > sh.length ? `<div class="more"><button id="agMore">Show more (${num(L.length - sh.length)} left)</button></div>` : ''}</div>`;
}

function agSet(B) {
  const g = AG(), [b1, b2, b3] = agBands(), un = agUntracked(), dis = admin ? '' : ' disabled'; // only the admin can save these
  // a redraw (sync from another device) keeps what is typed but not saved yet, and the cursor
  const ids = ['agRate', 'agB1', 'agB2', 'agB3', 'agPre'], kept = $('agSetF') ? ids.map(i => $(i).value) : null, kAsk = kept && $('agAsk').checked, kAct = kept && document.activeElement && document.activeElement.id;
  const hi = ['hcSq', 'hcRt', 'hcFrom', 'hcM', 'hcEl', 'hcSa', 'hcOt', 'hcNote', 'hcBy'], hk = $('hcSetF') ? hi.map(i => $(i).value) : null, hAct = hk && document.activeElement && hi.includes(document.activeElement.id) && document.activeElement.id;
  B.innerHTML = `<div class="agrow"><form class="card agset" id="agSetF"><b class="h">⚙ Aging settings</b>
  <label>Interest per month (%)<input type="number" id="agRate" min="0" max="20" step="0.01" value="${esc(agRate())}"${dis}></label>
  <p class="agex" id="agEx"></p>
  <label>Age colours (days)<span class="agbands"><span class="agc ag0">0 –</span><input type="number" id="agB1" min="1" value="${b1}"${dis} aria-label="Green up to days"><span class="agc ag1">–</span><input type="number" id="agB2" min="2" value="${b2}"${dis} aria-label="Amber up to days"><span class="agc ag2">–</span><input type="number" id="agB3" min="3" value="${b3}"${dis} aria-label="Orange up to days"><span class="agc ag3">+ red</span></span></label>
  <label>Piece ID starts with<input id="agPre" maxlength="4" value="${esc(pcPre())}"${dis} style="text-transform:uppercase"><small class="small">Example: <b class="mono" id="agPreEx">${esc(pcCode(1))}</b>. Labels printed with an old start (${esc([...(g.oldPre || [])].join(', ') || 'none')}) still scan.</small></label>
  <label class="ck"><input type="checkbox" id="agAsk"${g.askLbl === false ? '' : ' checked'}${dis}> After an inward, ask to print one label per piece</label>
  ${admin ? '<button class="b-ind">Save settings</button>' : '<p class="note">Only the admin can change these.</p>'}<p class="err" id="agErr"></p></form>
  <div class="card agset"><b class="h">How it works</b>
  <ol class="aghow"><li><b>Inward</b>: every piece gets its own ID (e.g. 5 M + 8 L + 6 XL = 19 IDs). Print and stick the labels.</li><li><b>Dispatch</b>: scan the label to send that exact piece, or type the SKU and the <b>oldest piece goes first</b>.</li><li><b>Days</b> run from the day a piece came in. Returns start again from the return date.</li><li><b>Interest</b> = buy price × ${agRate()}% ÷ 30 for every day it lies. It shows on stock, on each dispatch line and in <i>Sold & cleared</i>.</li></ol>
  <p>Next piece ID: <b class="mono">${esc(pcCode((V.pcMax || 0) + 1))}</b>${typeof window.cfSerial === 'function' ? ' (given by the server, never repeats)' : ''}</p>
  ${un.u ? `<p class="neg">${num(un.u)} piece(s) in stock have no ID yet.</p>${canS('aging', 'e') ? `<button class="b-ind" id="agTag2">🏷 Give IDs to ${num(un.u)} ${un.u === 1 ? 'piece' : 'pieces'}</button>` : ''}` : '<p class="pos">✓ Every piece in stock has an ID.</p>'}</div>${seeMoney ? hcSetHtml() : ''}</div>`;
  if (hk) { hi.forEach((i, j) => { if ($(i)) $(i).value = hk[j]; }); if (hAct && $(hAct)) $(hAct).focus({ preventScroll: true }); } hcEx();
  if (kept) { ids.forEach((i, j) => { $(i).value = kept[j]; }); $('agAsk').checked = kAsk; if ($('agPreEx')) $('agPreEx').textContent = (kept[4].toUpperCase().replace(/[^A-Z]/g, '') || 'EE') + '000001'; if (kAct && $(kAct) && $(kAct).closest('#agSetF')) $(kAct).focus({ preventScroll: true }); }
  agEx();
}
function agEx() { const r = +($('agRate') || {}).value || 0; if ($('agEx')) $('agEx').innerHTML = `= ${r2(r / 30)}% per day. A ₹1,000 piece costs <b>${inr(1000 * r / 100 / 30)}</b> a day, <b>${inr0(1000 * r / 100)}</b> a month.`; }

/* piece passport */
// the sale rate of one "Sold" line of the history: from that challan, not the piece's value now (0 after a return, the newest price after a second sale)
const pcSaleAt = (t, p) => { const ls = t.lines || [], l = ls.find(x => (x.ser || []).includes(p.n)) || ls.find(x => x.pid === p.pid && x.size === p.size); return l ? +l.rate || 0 : null; };
const PC_EV = { in: ['↘', 'Inward', 'ag0'], tag: ['🏷', 'ID given (old stock)', 'ag0'], sret: ['↩', 'Sales return', 'ag1'], adj: ['±', 'Adjustment', 'ag1'], tr: ['⇄', 'Transfer', ''], dmg: ['✕', 'Marked damaged', 'ag3'], out: ['↗', 'Sold', 'ag2'], pret: ['↪', 'Returned to vendor', 'ag2'], conv: ['⇆', 'SKU changed', 'ag1'] };
function pcPassport(p) {
  const pr = D.products[p.pid] || {}, d = pcDays(p), c = seeMoney ? pcCost(p) : { hold: 0, real: 0 }, it = c.hold, sold = p.st === 'sold';
  const ev = p.ev.map(([dt, ty, id, loc, to, ok]) => { if (ty === 'conv') { const t0 = D.txns[id], l0 = t0 && (t0.lines || []).find(x => x.pid + '|' + x.size === ok), op = ok && D.products[ok.split('|')[0]]; to = (op ? skuCode(op, ok.split('|')[1]) : ok || '') + ' → ' + (l0 && D.products[l0.tpid] ? skuCode(D.products[l0.tpid], l0.tsize) : ''); loc = loc ? loc + ' · ' : ''; return `<li><i class="ag1">⇆</i><div><b>SKU changed</b> <span class="note">${esc(fD(dt))}</span><small class="small">${t0 ? `<button class="lnk" data-view="${esc(id)}">${esc(t0.no)}</button> · ` : ''}${esc(loc)}${esc(to)}</small></div></li>`; } const [ic, nm, c] = PC_EV[ty] || ['•', ty, ''], t = D.txns[id];
    return `<li><i class="${c}">${ic}</i><div><b>${nm}</b> <span class="note">${esc(fD(dt))}</span><small class="small">${t ? `<button class="lnk" data-view="${esc(id)}">${esc(t.no)}</button>${t.party ? ' · ' + esc(t.party) : ''} · ` : ''}${esc(loc || '')}${to ? ' → ' + esc(to) : ''}${ty === 'in' && seeMoney && p.buy ? ' · buy ' + inr0(p.buy) : ''}${ty === 'out' && seeMoney && t && pcSaleAt(t, p) != null ? ' · sale ' + inr0(pcSaleAt(t, p)) : ''}</small></div></li>`; }).join('');
  return `<div class="pcp"><div class="ph">${thumb(pr)}<div><div class="mono big">${esc(pcCode(p.n))}</div><span>${esc(pr.name || '')} · Size ${esc(p.size)} · ${esc(pcSku(p))}</span></div><span class="chip ${p.st === 'in' ? 'ch-in' : 'ch-cout'}">${esc(pcStTxt(p))}</span></div>
  <div class="agtiles">${agTile(p.out ? 'DAYS HELD' : 'DAYS IN STOCK', num(d), `${fD(p.since)} → ${p.out ? fD(p.out) : 'today'}`, agCls(d))}${seeMoney ? agTile('BUY PRICE', inr0(p.buy), 'per piece') + agTile('HOLDING COST', inr2(it), d ? `${inr2(it / d)} a day on average` : 'interest, rent, electricity, salary, other', 'ag3') + (sold ? agTile('REAL PROFIT', inr2(p.sale - c.real), `sale ${inr0(p.sale)} − real cost ${inr2(c.real)}`, 'ag0') : agTile(p.out ? 'REAL COST' : 'REAL COST TODAY', inr2(c.real), 'buy price + holding cost')) : ''}</div>
  ${seeMoney ? pcBook(p) : ''}
  <b class="small">HISTORY</b><ol class="pctl">${ev}</ol></div>`;
}
let pcCur = 0;
function openPiece(n) { pcCur = n || 0; $('pcIn').value = n ? pcCode(n) : ''; drawPiece(); if (!$('pcDlg').open) $('pcDlg').showModal(); if (!n) $('pcIn').focus(); }
function drawPiece() { const p = pcCur && V.pc[pcCur]; $('pcBody').innerHTML = p ? pcPassport(p) : pcCur ? `<p class="neg">Piece ${esc(pcCode(pcCur))} not found.</p>` : '<p class="note">Scan the label or type the piece ID and press Enter.</p>'; $('pcLbl').hidden = !p || !D.products[p.pid]; }
$('pcIn').addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.preventDefault(); const n = pcNum($('pcIn').value) || (/^\d+$/.test($('pcIn').value.trim()) ? +$('pcIn').value.trim() : 0); pcCur = n; drawPiece(); if (n) beep(); $('pcIn').select(); });
$('pcClose').onclick = () => $('pcDlg').close();
$('pcLbl').onclick = () => { const p = V.pc[pcCur]; if (p) openCodes([p.pid + '|' + p.size + '|' + p.n]); };
$('pcDlg').addEventListener('click', e => { const v = e.target.closest('[data-view]'); if (v) { $('pcDlg').close(); openView(v.dataset.view); } });

/* print labels after stock comes in */
async function askPcLabels(keys) {
  if (!keys || !keys.length || AG().askLbl === false) return;
  if (await confirm2(`Print ${num(keys.length)} piece label${keys.length > 1 ? 's' : ''}?`, `Every piece got its own ID (${pcCode(+keys[0].split('|')[2])}${keys.length > 1 ? ' … ' + pcCode(+keys[keys.length - 1].split('|')[2]) : ''}). Stick one label on each piece; scan it when you dispatch.`, 'Print labels')) openCodes(keys);
}

/* ID ranges for messages: 878–982, 1001 */
function pcRanges(ns) { const r = []; [...ns].sort((a, b) => a - b).forEach(n => { const l = r[r.length - 1]; if (l && n === l[1] + 1) l[1] = n; else r.push([n, n]); });
  return r.map(([a, b]) => a === b ? pcCode(a) : pcCode(a) + '–' + pcCode(b)).join(', '); }
let agBusy = false;
/* remove the second set of IDs (the IDs given last) from the entries that hold them; stock does not change */
async function agDupFix() {
  if (!(admin || (canWrite && canS('aging', 'e')))) return toast('Only an admin, or a user who may edit aging, can remove duplicate piece IDs.'); /* R270 */
  if (agBusy) return; const dup = new Set(V.pcDup || []); if (!dup.size) return;
  const docs = [], has = d => (d.lines || []).some(l => (l.ser || []).some(n => dup.has(n)));
  Object.values(D.txns).forEach(t => { if (has(t)) docs.push(['txns', t]); });
  Object.values(D.tags || {}).forEach(g => { if (has(g)) docs.push(['tags', g]); });
  const names = docs.map(([c, d]) => c === 'txns' ? (d.no || d.id) : 'Give IDs (' + (d.date || '') + ')').join(', ');
  if (!(await confirm2(`Remove ${num(dup.size)} duplicate piece IDs?`, `IDs ${pcRanges(dup)} are a second set for stock that already had IDs. They are taken out of: ${names}. Stock quantities do not change, and the first IDs and their labels stay. Throw away any label printed with these IDs.`, 'Remove duplicates'))) return;
  agBusy = true;
  try {
    const ops = docs.map(([c, d]) => { const lines = d.lines.map(l => { if (!l.ser) return l; const o = { ...l, ser: l.ser.filter(n => !dup.has(n)) };
        if (c === 'tags') ['d', 'r'].forEach(f => { if (Array.isArray(l[f])) o[f] = l[f].filter((_, j) => !dup.has(l.ser[j])); });
        if (!o.ser.length) delete o.ser; return o; });
      return [c, d.id, { ...strip(d), lines }]; });
    await putMany(ops); // all together
    logIt(`Removed ${num(dup.size)} duplicate piece IDs (${pcRanges(dup)})`, dup.size); toast(`${num(dup.size)} duplicate IDs removed`);
  } catch (x) { toast(failMsg(x)); } finally { agBusy = false; }
}
/* give IDs to stock that came in before piece IDs started; age comes from the old purchase dates (FIFO) */
async function agTagOld() {
  if (agBusy) return;
  let un = agUntracked(); if (!un.u) return;
  // T88: a user who cannot see buy prices would tag every piece with a buy price of 0 (and so value stock at 0). Only a user who sees money may do this.
  if (!seeMoney) return toast('Only a user who can see buy prices can give IDs to old stock: otherwise the buy price of each piece is saved as 0. Ask an admin.');
  if (!(await confirm2(`Give IDs to ${num(un.u)} pieces?`, 'Each piece in stock without an ID gets one. Its age and buy price are taken from the oldest purchases still in stock (FIFO). You can print the labels next.', 'Give IDs'))) return;
  if (agBusy) return;
  // One device at a time, everywhere: a lock on the server, then the newest data, then count again.
  let locked = false;
  if (typeof window.cfLock === 'function') { try { locked = await window.cfLock('tags'); } catch (x) { return toast(failMsg(x)); } if (!locked) return toast('Piece IDs are being given on another device right now. Try again in a few minutes.'); }
  agBusy = true;
  try { if (window.cfPull) { await window.cfPull(); await window.cfPull(); } refresh(); } catch (x) {}
  un = agUntracked(); if (!un.u) { agBusy = false; if (locked) window.cfLock('tags', true).catch(() => {}); return toast('These pieces already have IDs.'); } // pressed twice, or done on another device meanwhile
  const bySku = {}; Object.entries(un.by).forEach(([kl, q]) => { const [pid, s, loc] = kl.split('|'); (bySku[pid + '|' + s] = bySku[pid + '|' + s] || []).push([loc, q]); });
  try {
    const ser = await pcAlloc(un.u); let j = 0; const lines = [], keys = [];
    Object.entries(bySku).forEach(([k, locs]) => { const [pid, s] = k.split('|'), lay = [];
      (V.layers[k] || []).forEach(x => { for (let i = 0; i < x.q && lay.length < 100000; i++) lay.push([x.d, x.r]); });
      let li = 0; locs.sort((a, b) => (a[0] === DMG) - (b[0] === DMG)) /* the purchase layers are sellable stock only: sellable pieces take them first, Damaged last */.forEach(([loc, q]) => { const l = { pid, size: s, loc, ser: [], d: [], r: [] };
        for (let i = 0; i < q; i++) { const n = ser[j++], y = lay[li++] || [srvToday(), buyOf(pid, s)]; l.ser.push(n); l.d.push(y[0]); l.r.push(seeMoney ? r2(+y[1] || buyOf(pid, s)) : 0); keys.push(pid + '|' + s + '|' + n); }
        lines.push(l); }); });
    for (let i = 0; i < lines.length; i += 300) await put('tags', uid('g'), { date: srvToday(), at: Date.now() + i, by: me, lines: lines.slice(i, i + 300) });
    logIt(`Gave piece IDs to ${num(un.u)} pieces of old stock`, un.u); toast(un.u === 1 ? '1 piece now has an ID' : `${num(un.u)} pieces now have IDs`); /* singular for one piece */
    agBusy = false; if (locked) { locked = false; window.cfLock('tags', true).catch(() => {}); }
    if (await confirm2(`Print ${num(keys.length)} labels now?`, 'You can also print them later from Aging → Pieces.', 'Print labels')) openCodes(keys);
  } catch (x) { toast(failMsg(x)); } finally { agBusy = false; if (locked) window.cfLock('tags', true).catch(() => {}); }
}

/* events */
$('agSeg').onclick = e => { const b = e.target.closest('[data-ag]'); if (b) { agSeg = b.dataset.ag; lsSet('erpAgSeg', agSeg); agLim = 200; renderTab(); } };
['agFac', 'agAge'].forEach(i => $(i).addEventListener('change', () => { agLim = 200; renderTab(); }));
$('agQ').addEventListener('input', () => { agLim = 200; renderTab(); });
$('agQ').addEventListener('keydown', e => { if (e.key !== 'Enter') return; const n = pcNum($('agQ').value); if (n) { e.preventDefault(); $('agQ').value = ''; renderTab(); openPiece(n); } });
$('agFind').onclick = () => openPiece(0);
$('v-aging').addEventListener('click', e => {
  const t = e.target;
  if (t.id === 'agTag' || t.id === 'agTag2') return agTagOld();
  if (t.id === 'agDupFix') return agDupFix();
  if (t.id === 'agMore') { agLim += 200; return renderTab(); }
  if (t.id === 'agClear') { $('agAge').value = '3'; agSeg = 'sku'; lsSet('erpAgSeg', agSeg); return renderTab(); }
  if (t.id === 'agSelAll') { agPcList().slice(0, agLim * 2).forEach(p => agSel.add(p.n)); return renderTab(); }
  if (t.id === 'agSelX') { agSel.clear(); return renderTab(); }
  if (t.id === 'agLbl') { const keys = [...agSel].map(n => V.pc[n]).filter(p => p && D.products[p.pid] /* no label for a deleted product */).map(p => p.pid + '|' + p.size + '|' + p.n); return openCodes(keys); }
  const sel = t.closest('[data-sel]'); if (sel) { const n = +sel.dataset.sel; sel.checked ? agSel.add(n) : agSel.delete(n); return renderTab(); }
  const go = t.closest('[data-ag]'); if (go && !go.closest('#agSeg')) { agSeg = go.dataset.ag; lsSet('erpAgSeg', agSeg); return renderTab(); }
  const st = t.closest('[data-st]'); if (st) { agSt = st.dataset.st; agLim = 200; return renderTab(); }
  const band = t.closest('[data-band]'); if (band) { $('agAge').value = band.dataset.band; agSeg = 'sku'; lsSet('erpAgSeg', agSeg); return renderTab(); }
  const pc = t.closest('[data-pc]'); if (pc) return openPiece(+pc.dataset.pc);
  const vw = t.closest('[data-view]'); if (vw) return openView(vw.dataset.view);
  const lb = t.closest('[data-lblk]'); if (lb) { const k = lb.dataset.lblk; return openCodes(agStock().filter(p => p.pid + '|' + p.size === k).map(p => k + '|' + p.n)); }
  const gk = t.closest('[data-gk]'); if (gk) { const k = gk.dataset.gk;
    if (agSeg === 'sku') { agOpen.has(k) ? agOpen.delete(k) : agOpen.add(k); return renderTab(); }
    agOpen.add(k); const [pid, s] = k.split('|'); $('agQ').value = skuCode(D.products[pid], s); agSeg = 'sku'; lsSet('erpAgSeg', agSeg); return renderTab(); }
});
$('v-aging').addEventListener('change', e => { if (e.target.id === 'agPer') { agPer = e.target.value; renderTab(); } });
$('v-aging').addEventListener('input', e => { if (e.target.id === 'agRate') agEx(); if (e.target.id === 'agPre' && $('agPreEx')) $('agPreEx').textContent = (e.target.value.toUpperCase().replace(/[^A-Z]/g, '') || 'EE') + '000001'; });
$('v-aging').addEventListener('submit', async e => { if (e.target.id !== 'agSetF') return; e.preventDefault(); if (!admin) return;
  const r = +$('agRate').value, b = [+$('agB1').value, +$('agB2').value, +$('agB3').value], pre = $('agPre').value.toUpperCase().replace(/[^A-Z]/g, '');
  // F10-001: a changed rate is dated from today; the days before keep the rate they had (the first entry is the rate before any change)
  let rates = AG().rates || null; if (r !== agRate()) rates = (rates || [{ from: '0001-01-01', rate: agRate() }]).filter(x => x.from !== srvToday()).concat([{ from: srvToday(), rate: r }]).sort((x, y) => (x.from < y.from ? -1 : x.from > y.from ? 1 : 0));
  if (!(r >= 0 && r <= 20)) return $('agErr').textContent = 'Interest must be between 0 and 20% per month.';
  if (!(b[0] > 0 && b[1] > b[0] && b[2] > b[1])) return $('agErr').textContent = 'Age colours must go up: e.g. 30, 60, 90.';
  if (!pre) return $('agErr').textContent = 'Piece ID needs at least one letter.';
  // a new start letter: the old one is kept, so labels already printed still scan
  const was = pcPre(), oldPre = [...new Set([...(AG().oldPre || []), ...(was !== pre ? [was] : [])])].filter(x => x !== pre);
  try { await put('settings', 'aging', { ...AG(), rate: r, ...(rates ? { rates } : {}), bands: b, pre, oldPre, askLbl: $('agAsk').checked }); logIt(`Aging settings: interest ${r}% / month`); toast('Aging settings saved'); } catch (x) { $('agErr').textContent = failMsg(x); } });

EXPORTS.aging = () => {
  const m = seeMoney;
  if (agSeg === 'pcs') return { title: 'Pieces', h: ['Piece ID', 'SKU', 'Item', 'Status', 'Facility', 'In since', 'Out', 'Days'].concat(m ? ['Buy', 'Interest', 'Rent', 'Electricity', 'Salary', 'Other', 'Holding cost', 'Real cost'] : []), rows: agPcList().map(p => { const c = m ? pcCost(p) : null; return [pcCode(p.n), pcSku(p), pcName(p), pcStTxt(p), p.loc, p.since, p.out || '', pcDays(p)].concat(m ? [r2(p.buy), r2(c.int), r2(c.rent), r2(c.elec), r2(c.sal), r2(c.oth), r2(c.hold), r2(c.real)] : []); }) };
  if (agSeg === 'day' && m) return { title: 'Holding cost: daily ledger ' + hcMonSel, h: ['Date', 'Pieces in stock', 'Rent', 'Electricity', 'Storage cost', 'Per piece per day', 'Pieces handled', 'Salary', 'Other'], rows: hcDayRows().map(o => [o.d, o.n, r2(o.rent), r2(o.elec), r2(o.rent + o.elec), o.n ? Math.round((o.rent + o.elec) / o.n * 1000) / 1000 : 0, o.hand, r2(o.sal), r2(o.oth)]) };
  if (agSeg === 'mon' && m) return { title: 'Holding cost: monthly ledger', h: ['Month', 'Sq ft', 'Rate', 'Rent', 'Electricity', 'Salary', 'Other', 'Total', 'Avg pieces', 'Storage per piece', 'Pieces handled', 'Salary per piece', 'Not on any piece'], rows: hcMonths().map(M => [M.m, M.sqft, M.rate, r2(M.rent), r2(M.elec), r2(M.sal), r2(M.oth), r2(M.rent + M.elec + M.sal + M.oth), Math.round(M.pd / M.days), M.pd ? r2((M.rent + M.elec) / (M.pd / M.days)) : 0, M.hand, r2(M.salPc), r2(M.unal)]) };
  if (agSeg === 'sold') return { title: 'Sold & cleared pieces', h: ['Piece ID', 'SKU', 'Item', 'In', 'Out', 'Days', 'How'].concat(m ? ['Buy', 'Interest', 'Rent', 'Electricity', 'Salary', 'Other', 'Holding cost', 'Sale', 'Real profit'] : []), rows: agSoldList().map(p => { const c = m ? pcCost(p) : { hold: 0 }; return [pcCode(p.n), pcSku(p), pcName(p), p.since, p.out, pcDays(p), pcStTxt(p)].concat(m ? [r2(p.buy), r2(c.int), r2(c.rent), r2(c.elec), r2(c.sal), r2(c.oth), r2(c.hold), r2(p.sale), r2(pcGot(p) - (+p.buy || 0) - c.hold) /* as on the screen: a piece returned to the vendor loses only its holding cost */] : []); }) };
  return { title: 'Stock aging', h: ['SKU', 'Item', 'Size', 'Facility', 'Pieces', 'Oldest days', 'Avg days', 'In since', 'Piece IDs'].concat(m ? ['Value', 'Interest per day', 'Interest so far'] : []),
    rows: agGroups(agStock()).map(g => [skuCode(D.products[g.pid], g.size), D.products[g.pid].name, g.size, [...g.facs].join(', '), g.ps.length, g.old, g.avg, g.since, g.ps.map(p => pcCode(p.n)).join(' ')].concat(m ? [r2(g.val), r2(g.pd), r2(g.it)] : [])) };
};
$('vBody').addEventListener('click', e => { const b = e.target.closest('[data-pcv]'); if (b) { $('vDlg').close(); openPiece(+b.dataset.pcv); } });

/* ---------- Holding cost: rent, electricity, salary and other expenses on every piece ---------- */
// Kept in costs/_holding (only the admin and roles that may see money get it). Rent is dated; bills are by month.
const HC = () => ((D.costs || {})._holding || {}).hold || {};
const HC_K = [['int', 'Interest'], ['rent', 'Rent'], ['elec', 'Electricity'], ['sal', 'Salary'], ['oth', 'Other']];
let hcOn = lsGet('erpHcOn', { int: 1, rent: 1, elec: 1, sal: 1, oth: 1 }), hcMonSel = '';
const hcDay = n => new Date(n * 864e5).toISOString().slice(0, 10);
const mDays = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo, 0).getDate(); };
const HC_MOVE = { in: 1, sret: 1, out: 1, pret: 1 }; // a piece is "handled" when it comes in, goes out or comes back
// the bill of a month; a month with no bill yet uses the last bill before it
const hcBill = (h, m, f) => { const M = h.m || {}; if (M[m] && M[m][f] != null && M[m][f] !== '') return +M[m][f] || 0; let b = ''; Object.keys(M).forEach(k => { if (k < m && k > b && M[k][f] != null && M[k][f] !== '') b = k; }); return b ? +M[b][f] || 0 : 0; };
const hcRent = (h, d) => { let r = null; (h.rents || []).forEach(x => { if (x.from <= d && (!r || x.from >= r.from)) r = x; }); return r; };
let hcC = null;
// pieces that have no IDs yet and are in stock (sellable), for the holding-cost day count
function hcUntracked() { const vt = Object.values(V.vt || {}).reduce((a, q) => a + (+q || 0), 0), pooled = Object.values(V.pcPool || {}).reduce((a, x) => a + x.length, 0); return Math.max(0, vt - pooled); }
function hcCalc() {
  const t = srvToday(), h = HC(), key = JSON.stringify(h) + '|' + agRate() + '|' + JSON.stringify(AG().rates || null);
  if (hcC && hcC.pc === V.pc && hcC.t === t && hcC.key === key) return hcC;
  const T = dayNo(t), stays = [], hand = {}; let min = T;
  Object.values(V.pc || {}).forEach(p => { if (p.st === 'dup') return; let s = null; const mine = [];
    (p.ev || []).forEach(([dt, ty], i) => { if (dt > t) return;
      if (HC_MOVE[ty]) hand[dt] = (hand[dt] || 0) + 1;
      const add = ty === 'in' || ty === 'tag' || ty === 'sret' || (ty === 'adj' && s == null), rem = ty === 'out' || ty === 'pret' || (ty === 'adj' && s != null);
      if (add) { if (s == null) s = dayNo(ty === 'tag' && i === 0 ? p.first || dt : dt); } else if (rem && s != null) { mine.push([s, dayNo(dt)]); s = null; } });
    const live = p.st === 'in' || p.st === 'dmg';
    if (live) mine.push([dayNo(p.since), T]); else if (mine.length) mine[mine.length - 1][0] = dayNo(p.since); else if (p.out) mine.push([dayNo(p.since), dayNo(p.out)]);
    mine.forEach(x => { if (x[1] > x[0] && isFinite(x[0])) { stays.push(x); if (x[0] < min) min = x[0]; } }); });
  (h.rents || []).forEach(x => { const n = dayNo(x.from); if (isFinite(n) && n < min) min = n; });
  min = Math.max(min, T - 3660); const N = T - min + 1, cnt = new Int32Array(N + 1);
  stays.forEach(([a, b]) => { a = Math.max(a, min); b = Math.min(b, T + 1); if (b > a) { cnt[a - min]++; cnt[b - min]--; } });
  for (let i = 1; i <= N; i++) cnt[i] += cnt[i - 1];
  cnt[N - 1] = Object.values(V.pc || {}).filter(p => p.st === 'in' || p.st === 'dmg').length + hcUntracked(); // today: what lies in stock right now, with IDs and without
  const byStock = h.salBy === 'stock', days = [], P = { rent: new Float64Array(N + 1), elec: new Float64Array(N + 1), sal: new Float64Array(N + 1), oth: new Float64Array(N + 1) }, mon = {}, tm = t.slice(0, 7);
  for (let i = 0; i < N; i++) { const d = hcDay(min + i), m = d.slice(0, 7), md = mDays(m), r = hcRent(h, d);
    const o = { d, n: cnt[i], rent: r ? (+r.sqft || 0) * (+r.rate || 0) / md : 0, elec: hcBill(h, m, 'elec') / md, sal: hcBill(h, m, 'sal') / md, oth: hcBill(h, m, 'oth') / md, hand: hand[d] || 0 }; days.push(o);
    const M = mon[m] = mon[m] || { m, days: 0, pd: 0, rent: 0, elec: 0, sal: 0, oth: 0, hand: 0, sqft: 0, rate: 0 };
    M.days++; M.pd += o.n; M.rent += o.rent; M.elec += o.elec; M.sal += o.sal; M.oth += o.oth; M.hand += o.hand; if (r) { M.sqft = +r.sqft || 0; M.rate = +r.rate || 0; }
    ['rent', 'elec', 'sal', 'oth'].forEach(f => { P[f][i + 1] = P[f][i] + (o.n > 0 && (byStock || f === 'rent' || f === 'elec') ? o[f] / o.n : 0); }); }
  // by pieces handled: the salary run up in the month so far, over the pieces moved in it
  Object.values(mon).forEach(M => { M.salPc = M.hand ? M.sal / M.hand : 0; M.othPc = M.hand ? M.oth / M.hand : 0; M.spd = 0; M.unal = 0; });
  // R195: a month in which no piece was handled: its salary and other expenses go over the pieces lying in stock that month, by
  // piece-days (the days a piece is charged for: today is not yet one). No stock either: not shared with any piece, shown as such.
  for (let i = 0; i < N - 1; i++) mon[days[i].d.slice(0, 7)].spd += days[i].n;
  Object.values(mon).forEach(M => { M.idle = !byStock && !M.hand && M.spd > 0; if (!M.spd && (byStock || !M.hand)) M.unal = M.sal + M.oth; });
  if (!byStock) for (let i = 0; i < N; i++) { const M = mon[days[i].d.slice(0, 7)]; ['sal', 'oth'].forEach(f => { P[f][i + 1] = P[f][i] + (M.idle && days[i].n > 0 && i < N - 1 ? M[f] / M.spd : 0); }); }
  return hcC = { pc: V.pc, t, key, min, T, N, days, P, mon, byStock, h, memo: new Map(), tm };
}
// the costs of one piece between two days (default: its whole stay)
function hcPart(p, a, b) {
  const C = hcCalc(), i0 = Math.min(C.N, Math.max(0, a - C.min)), i1 = Math.min(C.N, Math.max(0, b - C.min)), o = { int: (+p.buy || 0) * intFac(a, b), rent: 0, elec: 0, sal: 0, oth: 0 };
  ['rent', 'elec', 'sal', 'oth'].forEach(f => { o[f] = C.P[f][i1] - C.P[f][i0]; });
  if (!C.byStock) { const end = p.out || C.t, last = b >= (p.out ? dayNo(p.out) : C.T); (p.ev || []).forEach(([dt, ty]) => { if (!HC_MOVE[ty] || dt < p.since || dt > end) return; const n = dayNo(dt); if (n < a || (n >= b && !(last && n === b))) return; const M = C.mon[dt.slice(0, 7)]; if (M) { o.sal += M.salPc; o.oth += M.othPc; } }); }
  return o;
}
const hcSum = o => HC_K.reduce((a, [k]) => a + (hcOn[k] ? o[k] : 0), 0);
function pcCost(p) { const C = hcCalc(); let o = C.memo.get(p.n);
  if (!o) { o = hcPart(p, dayNo(p.since), p.out ? dayNo(p.out) : C.T); C.memo.set(p.n, o); }
  const hold = hcSum(o); return { ...o, hold, real: (+p.buy || 0) + hold }; }
const hcHas = () => { const h = HC(); return !!((h.rents || []).length || Object.keys(h.m || {}).length); };
const hcChips = () => `<div class="card hcchips" role="group" aria-label="Costs counted"><span class="note">Costs counted</span>${HC_K.map(([k, l]) => `<button class="hcc${hcOn[k] ? ' on' : ''}" data-hc="${k}" aria-pressed="${hcOn[k] ? 'true' : 'false'}">${hcOn[k] ? '✓ ' : ''}${l}</button>`).join('')}${hcHas() ? '' : `<span class="note">Rent, electricity and salary are not entered yet. ${admin ? '<button class="lnk" data-ag="set">Enter them in Settings</button>' : 'Ask the admin to enter them.'}</span>`}</div>`;

function hcMonths() { const C = hcCalc(); return Object.values(C.mon).filter(M => M.rent + M.elec + M.sal + M.oth > 0).sort((a, b) => cmp(b.m, a.m)); }
const hcMName = m => MON[+m.slice(5) - 1] + ' ' + m.slice(0, 4);
function hcDayRows() { const C = hcCalc(), ms = hcMonths(); if (!ms.some(M => M.m === hcMonSel)) hcMonSel = (ms[0] || {}).m || ''; return C.days.filter(o => o.d.slice(0, 7) === hcMonSel).reverse(); }
function agDay(B) {
  if (!seeMoney) return B.innerHTML = '<div class="card"><p class="empty">Only for roles that may see money.</p></div>';
  const ms = hcMonths(); if (!ms.length) return B.innerHTML = `<div class="card"><p class="empty">No rent, electricity or salary entered yet. ${admin ? '<button class="lnk" data-ag="set">Enter them in Settings</button>' : ''}</p></div>`;
  const L = hcDayRows(), C = hcCalc(), M = C.mon[hcMonSel], st = M.rent + M.elec;
  B.innerHTML = `<div class="agtiles">${agTile('DAYS', num(L.length), hcMName(hcMonSel) + (hcMonSel === C.tm ? ', up to today' : ''))}${agTile('STORAGE COST', inr0(st), `rent ${inr0(M.rent)} + electricity ${inr0(M.elec)}`)}${agTile('AVERAGE PER PIECE / DAY', M.pd ? inr(st / M.pd) : '—', `${inr0(st)} ÷ ${num(M.pd)} piece-days`, 'ag1')}${agTile('SALARY PER PIECE HANDLED', M.hand ? inr(M.salPc) : '—', M.idle ? `no piece handled: ${inr0(M.sal + M.oth)} (salary + other) is shared over the pieces in stock` : M.unal > 0 ? `no piece handled, none in stock: ${inr0(M.unal)} is not on any piece` : `${inr0(M.sal)} ÷ ${num(M.hand)} pieces`)}</div>
  <div class="card"><div class="agbar"><select class="auto" id="hcMon" aria-label="Month">${ms.map(x => `<option value="${x.m}"${x.m === hcMonSel ? ' selected' : ''}>${hcMName(x.m)}</option>`).join('')}</select><span class="note">Pieces in stock = pieces with an ID lying at the end of that day.</span></div>
  <div class="scroll" tabindex="0"><table class="agtbl"><thead><tr><th>Date</th><th class="n">Pieces in stock</th><th class="n">Rent</th><th class="n">Electricity</th><th class="n">Storage cost</th><th class="n">Per piece / day</th><th class="n">Pieces handled</th><th class="n">Salary</th><th class="n">Other</th></tr></thead><tbody>
  ${L.map(o => `<tr><td>${esc(fD(o.d))}${o.d === C.t ? ' <span class="note">today</span>' : ''}</td><td class="n">${num(o.n)}</td><td class="n">${inr(o.rent)}</td><td class="n">${inr(o.elec)}</td><td class="n"><b>${inr(o.rent + o.elec)}</b></td><td class="n ag1">${o.n ? '₹' + ((o.rent + o.elec) / o.n).toFixed(3) : '—'}</td><td class="n">${num(o.hand)}</td><td class="n">${inr(o.sal)}</td><td class="n">${inr(o.oth)}</td></tr>`).join('')}
  <tr class="tot"><td><b>${num(L.length)} days</b></td><td class="n"><b>${num(M.pd)} piece-days</b></td><td class="n"><b>${inr0(M.rent)}</b></td><td class="n"><b>${inr0(M.elec)}</b></td><td class="n"><b>${inr0(st)}</b></td><td class="n"><b>${M.pd ? '₹' + (st / M.pd).toFixed(3) : '—'}</b></td><td class="n"><b>${num(M.hand)}</b></td><td class="n"><b>${inr0(M.sal)}</b></td><td class="n"><b>${inr0(M.oth)}</b></td></tr>
  </tbody></table></div></div>`;
}
function agMon(B) {
  if (!seeMoney) return B.innerHTML = '<div class="card"><p class="empty">Only for roles that may see money.</p></div>';
  const ms = hcMonths(), C = hcCalc(); if (!ms.length) return B.innerHTML = `<div class="card"><p class="empty">No rent, electricity or salary entered yet. ${admin ? '<button class="lnk" data-ag="set">Enter them in Settings</button>' : ''}</p></div>`;
  const S = k => ms.reduce((a, M) => a + M[k], 0), tot = S('rent') + S('elec') + S('sal') + S('oth');
  B.innerHTML = `<div class="agtiles">${agTile(num(ms.length) + (ms.length === 1 ? ' MONTH' : ' MONTHS') + ' TOTAL', inr0(tot), 'rent + electricity + salary + other')}${agTile('RENT', inr0(S('rent')), 'area × rate, day by day')}${agTile('ELECTRICITY', inr0(S('elec')), 'from the bills entered')}${agTile('SALARY', inr0(S('sal')), S('hand') ? inr(S('sal') / S('hand')) + ' per piece handled' : 'no piece handled')}${S('unal') > 0 ? agTile('NOT ON ANY PIECE', inr0(S('unal')), 'salary and other expenses of months with no movement and no stock') : ''}</div>
  ${ms.some(M => M.idle) ? '<p class="note">A month marked * had no piece handled: its salary and other expenses are shared over the pieces lying in stock that month.</p>' : ''}
  <div class="card"><div class="agbar"><span class="note">Storage / piece = (rent + electricity) ÷ average pieces in stock. The running month counts up to today.</span></div>
  <div class="scroll" tabindex="0"><table class="agtbl"><thead><tr><th>Month</th><th class="n">Sq ft</th><th class="n">Rate</th><th class="n">Rent</th><th class="n">Electricity</th><th class="n">Salary</th><th class="n">Other</th><th class="n">Total</th><th class="n">Avg pieces</th><th class="n">Storage / piece</th><th class="n">Handled</th><th class="n">Salary / piece</th></tr></thead><tbody>
  ${ms.map(M => { const avg = M.pd / M.days; return `<tr><td><b>${hcMName(M.m)}</b>${M.m === C.tm ? ' <span class="note">so far</span>' : ''}</td><td class="n">${num(M.sqft)}</td><td class="n">${inr(M.rate)}</td><td class="n">${inr0(M.rent)}</td><td class="n">${inr0(M.elec)}</td><td class="n">${inr0(M.sal)}</td><td class="n">${inr0(M.oth)}</td><td class="n"><b>${inr0(M.rent + M.elec + M.sal + M.oth)}</b></td><td class="n">${num(Math.round(avg))}</td><td class="n ag1">${avg ? inr((M.rent + M.elec) / avg) : '—'}</td><td class="n">${num(M.hand)}</td><td class="n">${M.hand ? inr(M.salPc) : M.idle ? 'in stock *' : M.unal > 0 ? `<span class="neg">${inr0(M.unal)} not shared</span>` : '—'}</td></tr>`; }).join('')}
  <tr class="tot"><td><b>Total</b></td><td></td><td></td><td class="n"><b>${inr0(S('rent'))}</b></td><td class="n"><b>${inr0(S('elec'))}</b></td><td class="n"><b>${inr0(S('sal'))}</b></td><td class="n"><b>${inr0(S('oth'))}</b></td><td class="n"><b>${inr0(tot)}</b></td><td></td><td></td><td class="n"><b>${num(S('hand'))}</b></td><td class="n"><b>${S('hand') ? inr(S('sal') / S('hand')) : '—'}</b></td></tr>
  </tbody></table></div></div>`;
}
/* settings card: area and rate from a date, bills by month */
function hcSetHtml() {
  const h = HC(), t = srvToday(), m = ($('hcM') || {}).value || t.slice(0, 7), M = (h.m || {})[m] || {}, last = hcRent(h, '9999') || {}, dis = admin ? '' : ' disabled', v = x => x == null ? '' : esc(x);
  return `<form class="card agset hcset" id="hcSetF"><b class="h">Rent, electricity, salary</b>
  <p class="note">These are shared over the pieces in stock and show on every piece ID. Old months keep their old numbers.</p>
  <div class="hcg"><label>Area (sq ft)<input type="number" id="hcSq" min="0" step="1" value="${v(last.sqft)}"${dis}></label><label>Rate per sq ft / month (₹)<input type="number" id="hcRt" min="0" step="0.01" value="${v(last.rate)}"${dis}></label><label>From date<input type="date" id="hcFrom" value="${esc(t.slice(0, 8) + '01')}"${dis}></label></div>
  <p class="agex" id="hcEx"></p>
  <div class="hcg"><label>Month<input type="month" id="hcM" value="${esc(m)}"${dis}></label><label>Electricity bill (₹)<input type="number" id="hcEl" min="0" step="0.01" value="${v(M.elec)}"${dis}></label><label>Salary (₹)<input type="number" id="hcSa" min="0" step="0.01" value="${v(M.sal)}"${dis}></label><label>Other expenses (₹)<input type="number" id="hcOt" min="0" step="0.01" value="${v(M.oth)}"${dis}></label></div>
  <label>What the other expenses are<input id="hcNote" maxlength="80" value="${v(M.note)}" placeholder="Packing, freight, repairs…"${dis}></label>
  <p class="note">A month left empty uses the last bill before it.</p>
  <label>Share salary and other expenses by<select id="hcBy"${dis}><option value="handled"${h.salBy === 'stock' ? '' : ' selected'}>Pieces handled (in, out, return)</option><option value="stock"${h.salBy === 'stock' ? ' selected' : ''}>Pieces in stock per day (like rent)</option></select></label>
  ${admin ? '<button class="b-ind">Save rent and bills</button>' : '<p class="note">Only the admin can change these.</p>'}<p class="err" id="hcErr"></p>
  ${(h.rents || []).length ? `<b class="small">RENT HISTORY</b><div class="scroll" tabindex="0"><table class="agtbl"><thead><tr><th>From</th><th class="n">Sq ft</th><th class="n">Rate</th><th class="n">Rent / month</th><th><span class="sr">Remove</span></th></tr></thead><tbody>${h.rents.slice().sort((a, b) => cmp(b.from, a.from)).map(x => `<tr><td>${esc(fD(x.from))}</td><td class="n">${num(x.sqft)}</td><td class="n">${inr(x.rate)}</td><td class="n"><b>${inr0(x.sqft * x.rate)}</b></td><td>${admin ? `<button type="button" class="xs" data-hcdel="${esc(x.from)}" aria-label="Remove rent from ${esc(fD(x.from))}">✕</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}</form>`;
}
function hcEx() { const s = +($('hcSq') || {}).value || 0, r = +($('hcRt') || {}).value || 0, n = Object.values(V.pc || {}).filter(p => p.st === 'in' || p.st === 'dmg').length, d = s * r / mDays(srvToday().slice(0, 7));
  if ($('hcEx')) $('hcEx').innerHTML = s && r ? `= <b>${inr0(s * r)}</b> a month, <b>${inr(d)}</b> a day this month.${n ? ` With ${num(n)} pieces in stock today: <b>₹${(d / n).toFixed(3)}</b> a piece a day.` : ''}` : 'Enter the area and the rate.'; }
let hcSaving = false;
async function hcSave() {
  if (!admin || hcSaving) return; /* R279: only the admin, one save at a time */
  const h = HC(), N = id => $(id).value.trim(), sq = N('hcSq'), rt = N('hcRt'), from = N('hcFrom'), m = N('hcM'), E = s => { $('hcErr').textContent = s; };
  const bad = x => x !== '' && !(+x >= 0 && isFinite(+x));
  if ([sq, rt, N('hcEl'), N('hcSa'), N('hcOt')].some(bad)) return E('Every amount must be a number, 0 or more.');
  if ((sq !== '') !== (rt !== '')) return E('Enter both the area and the rate.');
  const realDay = s => { const [y, mo, d] = s.split('-').map(Number), x = new Date(Date.UTC(y, mo - 1, d)); return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d; }; // batch 2 bug 75: 2026-02-31 is not a date
  if (sq !== '' && !(/^\d{4}-\d{2}-\d{2}$/.test(from) && realDay(from))) return E('Choose the date the rent starts from.');
  if (!/^\d{4}-\d{2}$/.test(m)) return E('Choose the month of the bills.');
  let rents = (h.rents || []).slice(); const lastR = hcRent(h, '9999');
  if (sq !== '' && !(lastR && +lastR.sqft === +sq && +lastR.rate === +rt && lastR.from <= from)) rents = rents.filter(x => x.from !== from).concat([{ from, sqft: +sq, rate: +rt }]).sort((a, b) => cmp(a.from, b.from));
  const mm = { ...(h.m || {}) }, row = {}; [['elec', 'hcEl'], ['sal', 'hcSa'], ['oth', 'hcOt']].forEach(([f, id]) => { if (N(id) !== '') row[f] = +N(id); }); if (N('hcNote')) row.note = N('hcNote');
  if (Object.keys(row).length) mm[m] = row; else delete mm[m];
  hcSaving = true;
  try { await put('costs', '_holding', { ...strip((D.costs || {})._holding || {}), hold: { rents, m: mm, salBy: $('hcBy').value } }); logIt('Holding cost: rent and bills saved'); toast('Rent and bills saved'); } catch (x) { E(failMsg(x)); } finally { hcSaving = false; }
}
async function hcDel(from) { const h = HC(); if (!admin || !(await confirm2('Remove this rent line?', `The rent from ${fD(from)} is removed. Days after it use the line before it.`, 'Remove'))) return;
  try { await put('costs', '_holding', { ...strip((D.costs || {})._holding || {}), hold: { ...h, rents: (h.rents || []).filter(x => x.from !== from) } }); toast('Rent line removed'); logIt('Holding cost: removed rent line from ' + fD(from)); } catch (x) { toast(failMsg(x)); } }
/* passbook of one piece: month by month, what was added */
function pcBook(p) {
  let a0; try { a0 = dayNo(p.since); } catch (e) { return ''; } if (!isFinite(a0)) return ''; // batch 2 bug 76: a piece with no or a bad 'since' date shows no passbook (no crash)
  const C = hcCalc(), b0 = p.out ? dayNo(p.out) : C.T, rows = []; let run = +p.buy || 0, a = a0;
  do { const d = hcDay(a), m = d.slice(0, 7), [y, mo] = m.split('-').map(Number), nx = Date.UTC(y, mo, 1) / 864e5, b = Math.min(b0, nx), o = hcPart(p, a, b), add = hcSum(o); run += add; rows.push({ m, days: b - a, o, add, run }); a = b; } while (a < b0 && rows.length < 240);
  const c = pcCost(p), col = { int: '#312e81', rent: '#4f46e5', elec: '#0891b2', sal: '#d97706', oth: '#94a3b8' }, on = HC_K.filter(([k]) => hcOn[k]);
  return `<b class="small">WHERE THE ${esc(inr(c.hold))} WENT</b>${c.hold > 0 ? `<div class="hcbar" role="img" aria-label="${esc(on.map(([k, l]) => l + ' ' + inr(c[k])).join(', '))}">${on.map(([k]) => c[k] > 0 ? `<i style="width:${(c[k] * 100 / c.hold).toFixed(2)}%;background:${col[k]}"></i>` : '').join('')}</div>` : ''}
  <div class="hcleg">${on.map(([k, l]) => `<span><i style="background:${col[k]}"></i>${l} <b>${inr(c[k])}</b></span>`).join('')}</div>
  <b class="small">PASSBOOK</b><div class="scroll" tabindex="0"><table class="agtbl hcbook"><thead><tr><th>Month</th><th class="n">Days</th>${on.map(([, l]) => `<th class="n">${l}</th>`).join('')}<th class="n">Added</th><th class="n">Cost so far</th></tr></thead><tbody>
  <tr><td>Bought · ${esc(fD(p.since))}</td><td class="n"></td>${on.map(() => '<td class="n"></td>').join('')}<td class="n"></td><td class="n">${inr(p.buy)}</td></tr>
  ${rows.map(r => `<tr><td>${hcMName(r.m)}</td><td class="n">${num(r.days)}</td>${on.map(([k]) => `<td class="n">${inr(r.o[k])}</td>`).join('')}<td class="n">${inr(r.add)}</td><td class="n"><b>${inr(r.run)}</b></td></tr>`).join('')}
  <tr class="tot"><td><b>Total</b></td><td class="n"><b>${num(b0 - a0)}</b></td>${on.map(([k]) => `<td class="n"><b>${inr(c[k])}</b></td>`).join('')}<td class="n"><b>${inr(c.hold)}</b></td><td class="n"><b>${inr(c.real)}</b></td></tr></tbody></table></div>`;
}
$('v-aging').addEventListener('click', e => { const c = e.target.closest('[data-hc]'); if (c) { hcOn = { ...hcOn, [c.dataset.hc]: hcOn[c.dataset.hc] ? 0 : 1 }; lsSet('erpHcOn', hcOn); return renderTab(); }
  const d = e.target.closest('[data-hcdel]'); if (d) hcDel(d.dataset.hcdel); });
$('v-aging').addEventListener('change', e => { if (e.target.id === 'hcMon') { hcMonSel = e.target.value; renderTab(); }
  if (e.target.id === 'hcM') { const M = (HC().m || {})[e.target.value] || {}; [['hcEl', 'elec'], ['hcSa', 'sal'], ['hcOt', 'oth'], ['hcNote', 'note']].forEach(([i, f]) => { $(i).value = M[f] == null ? '' : M[f]; }); } });
$('v-aging').addEventListener('input', e => { if (e.target.id === 'hcSq' || e.target.id === 'hcRt') hcEx(); });
$('v-aging').addEventListener('submit', e => { if (e.target.id !== 'hcSetF') return; e.preventDefault(); if (admin) hcSave(); });
