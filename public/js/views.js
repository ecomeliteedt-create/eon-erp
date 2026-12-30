/* Views: overview, inward/outward, stock ops, orders, catalog, ledger, export and labels. */
const EXPORTS = {};

/* ---------- overview ---------- */
const OVF = lsGet('erpOvF', { seg: 'all', fac: '', size: '', arch: false, hide: ['res', 'dmg', 'tin', 'tout'], v2: 1 });
if (!OVF.v2) { OVF.v2 = 1; OVF.hide = [...new Set([...(OVF.hide || []), 'tin', 'tout'])]; } /* minimal Overview: Total in / out (old Stock Ledger) start hidden */
const saveOvF = () => lsSet('erpOvF', OVF);
let ovSeg = 'all'; const selOv = new Set(); /* N15: Overview opens on All; the chip filter is not kept across visits */
const OVC = [['brand', 'Vendor / brand'], ['fac', 'Facility'], ['bin', 'Rack'], ['res', 'Reserved · free'], ['dmg', 'Damaged'], ['buy', 'Buy price'], ['tin', 'Total in'], ['tout', 'Total out'], ['val', 'Value']];
// Staff limited to some facilities see only those (Overview, Aging, filters).
const myFacList = () => myFacs ? V.fac.filter(f => myFacs.includes(f)) : V.fac;
// First inward date of each SKU: the "created" date for products saved without one.
let firstInDV = -1, firstIn = {};
const firstInOf = k => { if (firstInDV !== DV) { firstInDV = DV; firstIn = {}; V.txns.forEach(t => { if (t.type !== 'in' || !live(t)) return; (t.lines || []).forEach(l => { const x = l.pid + '|' + l.size; if (!firstIn[x] || t.date < firstIn[x]) firstIn[x] = t.date; }); }); } return firstIn[k] || ''; };
function ovRows(all) { /* all: every SKU, no screen filters (full Excel export, N51) */
  const q = all ? '' : srchNorm($('ovQ').value), qw = q.split(' ').filter(Boolean), f = all ? '' : $('ovFac').value, sz = all ? '' : $('ovSize').value, FL = myFacList();
  return V.skus.filter(o => (V.active.has(o.k) || (V.dmg[o.k] || 0) > 0) && (OVF.arch || o.on)).map(o => {
    const facs = FL.filter(l => (V.stock[o.k + '|' + l] || 0) !== 0), had = facs.length ? facs : FL.filter(l => (o.k + '|' + l) in V.stock); /* B21: sold out still shows where it was kept */
    const qty = f ? (V.stock[o.k + '|' + f] || 0) : myFacs ? FL.reduce((a, l) => a + (V.stock[o.k + '|' + l] || 0), 0) : (V.vt[o.k] || 0);
    // with a facility chosen (or limited staff), Low / Out is worked out from the quantity shown
    const st = f || myFacs ? (qty <= 0 ? 'out' : Math.min(freeQty(o.k), qty) <= reorderOf(o.p) ? 'low' : 'ok') : status(o); /* R239: stock kept for orders is taken off here too, as without a facility filter */
    return { ...o, name: o.p.name, brand: o.p.brand || '', fac: f || had.join(', ') || o.p.loc || '', facs, had, qty, res: V.reserved[o.k] || 0, tin: (f ? [f] : FL).reduce((a, l) => a + (V.tin[o.k + '|' + l] || 0), 0), tout: (f ? [f] : FL).reduce((a, l) => a + (V.tout[o.k + '|' + l] || 0), 0), free: f || myFacs ? Math.min(freeQty(o.k), qty) : freeQty(o.k), dmg: V.dmg[o.k] || 0, buy: unitCost(o.pid, o.s), st, created: o.p.created || firstInOf(o.k) };
  }).filter(r => (!q || srchHit(srchNorm([r.code, r.name, r.brand, r.p.cat, r.p.color, r.fac, rackOf(r.p, r.s), r.p.mkt, r.s].join(' ')), q, qw)) && (!f || r.had.includes(f) || r.p.loc === f)
    && (!myFacs || r.had.length > 0 || FL.includes(r.p.loc)) /* limited staff: not the SKUs that were only ever in other facilities (they showed as Out of Stock) */
    && (!sz || r.s === sz) && (all || inRange('ov', r.created)));
}
const hid = k => OVF.hide.includes(k);
const stTxt = st => ({ ok: 'Posted', pending: 'Waiting for approval', cancelled: 'Cancelled', rejected: 'Rejected' })[st || 'ok'] || st; /* N69 */
/* B22: "266 l" finds 266_L: _ - / count as spaces, and all the words must be there in any order */
const srchNorm = x => String(x || '').toLowerCase().replace(/[_\-\/]+/g, ' ').replace(/\s+/g, ' ').trim();
const srchHit = (hay, q, qw) => hay.includes(q) || (qw.length > 1 && qw.every(w => (' ' + hay + ' ').includes(' ' + w) ));
// search boxes: wait for a short pause, so a fast typist does not wait for a full redraw per letter (SP)
const srchDebounce = f => { let t; return () => { clearTimeout(t); t = setTimeout(f, 150); }; };
VIEWS.overview = function rOverview() {
  fillSel('ovFac', myFacList(), myFacs ? 'My facilities' : 'All Facilities'); fillSel('ovSize', V.sizes, 'All Sizes');
  const base = ovRows(), cnt = { all: base.length, in: 0, low: 0, out: 0 };
  base.forEach(r => { if (r.st !== 'out') cnt.in++; if (r.st === 'low') cnt.low++; if (r.st === 'out') cnt.out++; });
  $('ovSeg').hidden = true; /* the Low / Out filter is now in the Stock alerts box */
  $('ovSeg').innerHTML = [['all', T('all')], ['in', T('instock')], ['low', T('lowstock')], ['out', T('outstock')]].map(([k, l]) => `<button data-seg="${k}" class="${ovSeg === k ? 'on' : ''}">${l} (${num(cnt[k])})</button>`).join('');
  const rows = base.filter(r => ovSeg === 'all' || (ovSeg === 'in' ? r.st !== 'out' : r.st === ovSeg));
  table('tOv', [
    { head: `<input type="checkbox" id="ovAll" aria-label="Select all">`, h: r => `<input type="checkbox" data-sel="${esc(r.k)}"${selOv.has(r.k) ? ' checked' : ''} aria-label="Select ${esc(r.code)}">` },
    { k: 'code', l: 'Item details', s: 1, h: r => `<div class="it">${thumb(r.p)}<div><b>${esc(r.code)}</b><small>${esc(r.name)}${r.p.color ? ' · ' + esc(r.p.color) : ''}${r.created ? ' · Created: ' + esc(fD(r.created)) : ''}${r.on ? '' : ' · <i>archived</i>'}</small></div></div>` },
    { k: 'fac', l: 'Facility', s: 1, show: !hid('fac'), h: r => r.fac ? r.fac.split(', ').map(f => `<span class="chip ch-fac" title="${esc(facLab(f))}">${esc(f)}</span>`).join(' ') : '—' },
    { k: 'bin', l: 'Rack', s: 1, show: !hid('bin'), v: r => rackOf(r.p, r.s), h: r => rackOf(r.p, r.s) ? `<span class="rack">${esc(rackOf(r.p, r.s))}</span>` : '<span class="note">—</span>' },
    { k: 'brand', l: 'Vendor / brand', s: 1, show: !hid('brand'), h: r => esc(r.brand || '—') },
    { k: 's', l: 'Size', s: 1, c: 1, v: r => sizeKey(r.s), h: r => `<span class="chip ch-size">${esc(r.s)}</span>` },
    { k: 'buy', l: 'Buy price', s: 1, n: 1, show: seeMoney && !hid('buy'), h: r => inr(r.buy) },
    { k: 'qty', l: 'Available stock', s: 1, c: 1, h: r => r.qty <= 0 ? '<span class="st st-out">Out of Stock</span>' : r.st === 'low' ? `<span class="st st-low">${num(r.qty)} ${r.qty === 1 ? 'pc' : 'pcs'} (low)</span>` : `<span class="st st-ok">${num(r.qty)} pcs</span>` },
    { k: 'res', l: 'Reserved · free', s: 1, n: 1, show: !hid('res'), h: r => r.res ? `${num(r.res)} · <b>${num(r.free)}</b>` : `<span class="note">— · ${num(r.free)}</span>` },
    { k: 'tin', l: 'Total in', s: 1, n: 1, show: !hid('tin'), h: r => r.tin ? `<span class="pos">+${num(r.tin)}</span>` : '<span class="note">—</span>', f: rs => num(rs.reduce((a, r) => a + r.tin, 0)) },
    { k: 'tout', l: 'Total out', s: 1, n: 1, show: !hid('tout'), h: r => r.tout ? num(r.tout) : '<span class="note">—</span>', f: rs => num(rs.reduce((a, r) => a + r.tout, 0)) },
    { k: 'dmg', l: 'Damaged', s: 1, n: 1, show: !hid('dmg'), h: r => r.dmg ? `<span class="neg">${num(r.dmg)}</span>` : '<span class="note">—</span>' },
    { k: 'val', l: 'Value', s: 1, n: 1, show: seeMoney && !hid('val'), v: r => r.qty * r.buy, h: r => inr(Math.max(0, r.qty) * r.buy), f: rs => `<b>${inr0(rs.reduce((a, r) => a + Math.max(0, r.qty) * r.buy, 0))}</b>` }
  ], rows, { attr: r => `class="click" data-led="${esc(r.k)}"`, foot: seeMoney, empty: V.skus.length ? 'No SKU matches these filters.' : 'No stock yet. Add products in Product Catalog, then add an inward challan.' });
  selBar('ovSel', selOv); drawKpis();
};
$('ovSeg').onclick = e => { const b = e.target.closest('[data-seg]'); if (b) { ovSeg = OVF.seg = b.dataset.seg; saveOvF(); renderTab(); } };
const ovSearch = srchDebounce(() => { LIM.tOv = 100; renderTab(); }); $('ovQ').addEventListener('input', ovSearch);
['ovFac', 'ovSize'].forEach(i => $(i).addEventListener('change', () => { OVF[i === 'ovFac' ? 'fac' : 'size'] = $(i).value; saveOvF(); LIM.tOv = 100; renderTab(); }));
$('ovCols').onclick = () => { $('colBox').hidden = !$('colBox').hidden; $('colBox').innerHTML = OVC.filter(c => seeMoney || !['buy', 'val'].includes(c[0])).map(([k, l]) => `<label class="ck"><input type="checkbox" data-col="${k}"${hid(k) ? '' : ' checked'}> ${l}</label>`).join('') + `<label class="ck"><input type="checkbox" id="ovArch"${OVF.arch ? ' checked' : ''}> Show archived</label>`; };
$('colBox').onchange = e => { const c = e.target.dataset.col; if (c) OVF.hide = e.target.checked ? OVF.hide.filter(x => x !== c) : [...OVF.hide, c]; if (e.target.id === 'ovArch') OVF.arch = e.target.checked; saveOvF(); renderTab(); };
HOOKS.push(() => { if (!$('ovFac').dataset.init && V.fac.length) { $('ovFac').dataset.init = 1; fillSel('ovFac', myFacList(), myFacs ? 'My facilities' : 'All Facilities'); $('ovFac').value = OVF.fac; fillSel('ovSize', V.sizes, 'All Sizes'); $('ovSize').value = OVF.size; } });
$('tOv').addEventListener('click', e => {
  if (e.target.id === 'ovAll') { const on = e.target.checked; ovRows().filter(r => ovSeg === 'all' || (ovSeg === 'in' ? r.st !== 'out' : r.st === ovSeg)).forEach(r => on ? selOv.add(r.k) : selOv.delete(r.k)); renderTab(); return; }
  const c = e.target.closest('[data-sel]'); if (c) { c.checked ? selOv.add(c.dataset.sel) : selOv.delete(c.dataset.sel); selBar('ovSel', selOv); return; }
  const tr = e.target.closest('tr[data-led]'); if (tr) { const [pid, s] = tr.dataset.led.split('|'); openHist(pid, s, $('ovFac').value); }
});
EXPORTS.overview = all => ({ title: all ? 'Stock Overview' : 'Stock Overview' + (ovSeg !== 'all' ? ' ' + { in: 'In stock', low: 'Low stock', out: 'Out of stock' }[ovSeg] : '') + ($('ovFac').value ? ' ' + $('ovFac').value : ''), /* N14: the file name says which list */ h: ['Item', 'SKU code', 'Facility', 'Rack', 'Brand', 'Size'].concat(seeMoney ? ['Buy price'] : [], ['Available', 'Reserved', 'Free', 'Damaged', 'Total in', 'Total out'], seeMoney ? ['Value'] : []),
  rows: ovRows(all).filter(r => all || ovSeg === 'all' || (ovSeg === 'in' ? r.st !== 'out' : r.st === ovSeg)).map(r => [r.name, r.code, r.fac, rackOf(r.p, r.s), r.brand, r.s].concat(seeMoney ? [r2(r.buy)] : [], [r.qty, r.res, r.free, r.dmg, r.tin, r.tout], seeMoney ? [r2(Math.max(0, r.qty) * r.buy)] : [])) });
function selBar(id, set) {
  // the "Select all" box in the header shows the real state (it was redrawn un-ticked, so a second click selected all again)
  { const all = document.getElementById(id === 'ovSel' ? 'ovAll' : id === 'catSel' ? 'catAll' : '_'); if (all) { const bx = [...document.querySelectorAll(id === 'ovSel' ? '#tOv [data-sel]' : '#tCat [data-csel]')]; all.checked = bx.length > 0 && bx.every(x => x.checked); } }
  const b = $(id); b.hidden = !set.size; if (!set.size) return;
  const np = new Set([...set].map(k => k.split('|')[0])).size;
  b.innerHTML = `<b>${num(set.size)} SKU${set.size > 1 ? 's' : ''} selected${np > 1 || np !== set.size ? ` · ${num(np)} product${np > 1 ? 's' : ''}` : ''}</b><button class="b-ind" data-lbl="${id}">🏷 Print labels</button>${(id === 'catSel' || id === 'ovSel') && canS('catalog', 'e') ? '<button data-rackset="' + id + '">▤ Set rack…</button>' : ''}${id === 'catSel' && canS('catalog', 'e') ? '<button id="catArchSel">Archive / unarchive</button>' : ''}${id === 'catSel' && canS('catalog', 'd') ? '<button class="b-red" id="catDelSel">Delete selected</button>' : ''}<button data-clr="${id}">Clear</button>`;
}
document.addEventListener('click', e => {
  const c = e.target.closest('[data-clr]'); if (c) { (c.dataset.clr === 'ovSel' ? selOv : selCat).clear(); renderTab(); }
  const l = e.target.closest('[data-lbl]'); if (l) openCodes([...(l.dataset.lbl === 'ovSel' ? selOv : selCat)]);
  const rs = e.target.closest('[data-rackset]'); if (rs) openRack([...(rs.dataset.rackset === 'ovSel' ? selOv : selCat)]);
});

/* ---------- inward / outward ---------- */
const segM = { in: 'challan', out: 'challan' }, openRows = new Set();
// "0" filter on Inward: entries where a line's buy price is 0 (price forgotten). Shows all dates while on.
let inZero = false;
const zeroRate = t => t.type === 'in' && live(t) && lineRates(t).some(r => !(r > 0));
let zeroC = { dv: -1, n: 0 }; // the 0-price count only changes with the data (DV), not with each key or filter (SP)
const zeroCount = () => { if (zeroC.dv !== DV) zeroC = { dv: DV, n: V.txns.filter(zeroRate).length }; return zeroC.n; };
function moves(type) {
  const p = type, q = $(p + 'Q').value.trim().toLowerCase(), f = $(p + 'Fac').value, st = $(p + 'St').value, z = type === 'in' && inZero && seeMoney;
  const lf = l => (l.loc === DMG && l.rf ? l.rf : l.loc); // batch 2 bug 60: a damaged sales return belongs to the facility it came from (rf)
  return V.txns.filter(t => t.type === type && (z ? zeroRate(t) : inRange(p, t.date)) && (!f || (t.lines || []).some(l => lf(l) === f)) && (!myFacs || (t.lines || []).some(l => myFacs.includes(lf(l)))) /* v1211v: staff see their facilities only */ && (st === 'all' || (st === 'ok' ? live(t) : t.status === st))
    && (!q || [t.no, t.party, t.ref, t.note, ...(t.lines || []).map(l => { const pr = D.products[l.pid]; return pr ? skuCode(pr, l.size) + ' ' + pr.name : ''; })].join(' ').toLowerCase().includes(q)));
}
function lineRows(list, fac) { const r = []; list.forEach(t => { const rates = t.type === 'in' || t.type === 'pret' ? lineRates(t) : null; (t.lines || []).forEach((l, i) => { if (fac && l.loc !== fac) return; if (myFacs && !myFacs.includes(l.loc)) return; const p = D.products[l.pid] || { name: '(deleted)', code: '?' };
  const rate = rates ? rates[i] || 0 : +l.rate || 0; r.push({ t, l, p, i, at: t.at || 0, date: t.date, no: t.no, party: t.party || '', code: skuCode(p, l.size), name: p.name, s: l.size, loc: l.loc, qty: +l.qty || 0, rate, amt: rate * Math.abs(+l.qty || 0) }); }); }); return r; }
function chal(t) {
  const lines = t.lines || [], qty = lines.reduce((a, l) => a + Math.abs(+l.qty || 0), 0), skus = new Set(lines.map(l => l.pid + '|' + l.size)).size;
  let value = 0, profit = 0; const rates = t.type === 'in' || t.type === 'pret' ? lineRates(t) : null;
  lines.forEach((l, i) => { const q = Math.abs(+l.qty || 0); if (rates) value += (rates[i] || 0) * q; else { const s = (+l.rate || 0) * q, b = saleCost(t, i, l); value += s; if (s && b) profit += s - b * q; } });
  return { t, at: t.at || 0, date: t.date, no: t.no || '', party: t.party || '', skus, qty, value, profit };
}
function preview(t) {
  const ls = t.lines || [], p0 = D.products[(ls[0] || {}).pid];
  return `<div class="it">${thumb(p0, 's')}<span>${ls.slice(0, 2).map(l => { const p = D.products[l.pid]; return `<span class="chip ch-mini">${esc(p ? skuCode(p, l.size) : '?')}</span>`; }).join(' ')}${ls.length > 2 ? `<span class="small" style="display:inline">+${ls.length - 2} more</span>` : ''}</span></div>`;
}
const noChip = (t, cls) => `<button class="chip ${cls}" data-view="${esc(t.id)}">▤ ${esc(t.no)}</button>${t.status && t.status !== 'ok' ? ' ' + stBadge(t) : ''}${t.att ? ' <span title="Bill photo attached">📎</span>' : ''}`;
/* Inward header: Today / This week (Mon–Sun) / This month — pieces and amount, all facilities */
function inCards() {
  inRangeLabels();
  const mine = l => !myFacs || myFacs.includes(l.loc); /* v1211v: staff count their facilities only */
  const all = V.txns.filter(t => t.type === 'in' && live(t) && (t.lines || []).some(mine));
  const box = (title, v) => { const r = rangeOf(v), ts = all.filter(t => t.date >= r[0] && t.date <= r[1]), c = ts.map(chal);
    const q = ts.reduce((a, t) => a + (t.lines || []).filter(mine).reduce((x, l) => x + Math.abs(+l.qty || 0), 0), 0), val = myFacs ? ts.reduce((a, t) => { const rt = lineRates(t); return a + (t.lines || []).reduce((x, l, i) => x + (mine(l) ? (rt[i] || 0) * Math.abs(+l.qty || 0) : 0), 0); }, 0) /* limited staff: the amount of their lines only, like the pieces (was: whole challans) */ : c.reduce((a, x) => a + x.value, 0);
    return `<div class="incard card"><span class="ih"><b>${title}</b><span>${esc(v === 'today' ? fD(r[0]) : v === 'week' ? 'Mon ' + shortD(r[0]) + ' – Sun ' + shortD(r[1]) : pd(r[0]).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }))}</span></span>
      <span class="iq"><b>${num(q)}</b> pcs received</span><span class="ia">${seeMoney ? `<b>${inr0(val)}</b>` : '<b></b>'}<span>${num(ts.length)} challan${ts.length === 1 ? '' : 's'}</span></span></div>`; };
  return `<div class="incards">${box('TODAY', 'today')}${box('THIS WEEK', 'week')}${box('THIS MONTH', 'month')}</div>`;
}
// Dispatch totals less the sales returns in the same dates and facility (the same as Reports).
function outNet(liveL) {
  const f = $('outFac').value; let v = 0, p = 0, r = 0;
  const mine = l => (!f || l.loc === f) && (!myFacs || myFacs.includes(l.loc)); /* the same lines as "units dispatched": the chosen facility, and for limited staff their own (was: whole challans) */
  liveL.forEach(t => (t.lines || []).forEach((l, i) => { if (!mine(l)) return; const q = Math.abs(+l.qty || 0), s = (+l.rate || 0) * q, b = saleCost(t, i, l); v += s; if (s && b) p += s - b * q; }));
  const st = $('outSt').value, q = $('outQ').value.trim().toLowerCase(); if (st !== 'all' && st !== 'ok') return { v, p, r };
  V.txns.forEach(t => { if (t.type !== 'sret' || !live(t) || !inRange('out', t.date)) return;
    if (q && ![t.no, t.party, t.ref, t.note, ...(t.lines || []).map(l => { const pr = D.products[l.pid]; return pr ? skuCode(pr, l.size) + ' ' + pr.name : ''; })].join(' ').toLowerCase().includes(q)) return;
    (t.lines || []).forEach((l, i) => { if (!mine(l)) return; const q = Math.abs(+l.qty || 0), s = (+l.rate || 0) * q, b = saleCost(t, i, l); r += s; v -= s; if (s && b) p -= s - b * q; /* no cost: no profit, the same as the dispatch line (was: the whole sale value came off the profit) */ }); });
  return { v, p, r };
}
function rMoves(type) {
  const p = type, isIn = type === 'in', list = moves(type), liveL = list.filter(live), lr = lineRows(liveL, $(p + 'Fac').value);
  fillSel(p + 'Fac', myFacList(), myFacs ? 'My facilities' : 'All facilities');
  if (isIn) { const zb = $('inZero'), zn = seeMoney ? zeroCount() : 0; if (!seeMoney) inZero = false;
    zb.hidden = !seeMoney; zb.classList.toggle('on', inZero); zb.classList.toggle('has', zn > 0); zb.innerHTML = `0${zn ? `<i>${num(zn)}</i>` : ''}`;
    zb.title = inZero ? 'Showing entries with price 0 (all dates). Click again to show all.' : zn ? `${num(zn)} inward entr${zn === 1 ? 'y has' : 'ies have'} buy price 0. Click to show them.` : 'No inward entry with price 0.'; $('inDate').disabled = inZero; }
  const qty = lr.reduce((a, r) => a + r.qty, 0), skus = new Set(lr.map(r => r.l.pid + '|' + r.s)).size, pend = list.filter(t => t.status === 'pending').length, fac0 = $(p + 'Fac').value, scoped = fac0 ? liveL.filter(t => (t.lines || []).some(l => l.loc === fac0 || l.to === fac0)) : liveL; /* R237 */
  $(p + 'Sub').innerHTML = isIn
    ? inCards()
    : `<div class="kpi card c-org"><span class="ico">≋</span><div><small>DISPATCH TRANSACTIONS</small><b>${num(scoped.length)} <span>challans (${num(lr.length)} ${lr.length === 1 ? 'item' : 'items'})${pend ? ` · ${pend} pending` : ''}</span></b></div></div><div class="kpi card c-red"><span class="ico">↗</span><div><small>TOTAL UNITS DISPATCHED</small><b>${num(qty)} <span>units</span></b></div></div>${seeMoney ? `<div class="kpi card c-grn"><span class="ico">₹</span><div><small>SALE VALUE · PROFIT (NET OF RETURNS)</small><b>${inr0(outNet(scoped).v)} <span>· ${inr0(outNet(scoped).p)} profit${outNet(scoped).r ? ' · returns ' + inr0(outNet(scoped).r) : ''}</span></b></div></div>` : ''}`;
  $(p + 'Seg').innerHTML = `<button data-m="challan" class="${segM[type] === 'challan' ? 'on' : ''}" title="Challan wise">Challans <i>${num(list.length)}</i></button><button data-m="sku" class="${segM[type] === 'sku' ? 'on' : ''}" title="Individual SKUs">SKU lines <i>${num(lr.length)}</i></button>`;
  const id = isIn ? 'tIn' : 'tOut', srch = $(p + 'Q').value.trim() || $(p + 'Fac').value || $(p + 'St').value !== 'all', emp = isIn ? (inZero ? 'No inward entry with price 0. 👍' : srch ? 'No challan matches your search / filters.' : 'No inward challans yet. Click “+ Add”.') : srch ? 'No dispatch matches your search / filters.' : 'No dispatch yet. Click “+ Add”.', sv = seeMoney; /* R220: rate and value columns only with the money right */
  if (segM[type] === 'challan') {
    table(id, [
      { l: '#', h: (r, i) => i + 1 },
      { k: 'at', l: 'Date & time', s: 1, v: r => r.date + pad(r.at), h: r => `<b>${esc(fD(r.date))}</b><small class="small">${esc(fT(r.at))}</small>` },
      { k: 'no', l: 'Challan no', s: 1, h: r => noChip(r.t, isIn ? 'ch-cin' : 'ch-cout') },
      { k: 'party', l: isIn ? 'Vendor / supplier' : 'Customer / party', s: 1, h: r => esc(r.party || '—') + (r.t.po && D.po[r.t.po] ? `<small class="small">PO ${esc(D.po[r.t.po].no)}</small>` : r.t.so && D.so[r.t.so] ? `<small class="small">SO ${esc(D.so[r.t.so].no)}</small>` : '') },
      { k: 'skus', l: 'Total SKUs', s: 1, c: 1, h: r => `<span class="chip ch-in">${r.skus} SKU${r.skus === 1 ? '' : 's'}</span>` },
      { k: 'qty', l: isIn ? 'Total pieces (qty)' : 'Units out', s: 1, c: 1, h: r => isIn ? `<span class="st st-ok">+${num(r.qty)} pcs</span>` : `<span class="st st-out">${num(r.qty)} pcs</span>` },
      { l: 'Items preview', h: r => preview(r.t) },
      { k: 'by', l: 'Entered by', s: 1, v: r => whoTxt(r.t), h: r => r.t.op && D.ops[r.t.op] || !r.t.by ? esc(whoTxt(r.t)) : `<span data-nm="${esc(r.t.by)}">…</span>` },
      { k: 'value', l: isIn ? 'Total value' : 'Sale value', s: 1, n: 1, show: sv, h: r => `<span class="val">${inr(r.value)}</span>` },
      { k: 'profit', l: 'Profit', s: 1, n: 1, show: seeMoney && !isIn, h: r => `<span class="prof">${inr(r.profit)}</span>` },
      { l: 'Actions', stick: 1, h: r => `<div class="acts"><button data-view="${esc(r.t.id)}">View</button><button data-print="${esc(r.t.id)}">Print</button><button data-items="${esc(r.t.id)}" aria-expanded="${openRows.has(r.t.id)}">Items ${openRows.has(r.t.id) ? '▴' : '▾'}</button></div>` }
    ], list.map(chal), { empty: emp, attr: r => live(r.t) ? '' : 'class="dim"', after: (r, n) => openRows.has(r.t.id) ? `<tr class="sublines"><td colspan="${n}">${lineTable(r.t)}</td></tr>` : '' });
  } else {
    table(id, [
      { k: 'at', l: 'Date & time', s: 1, v: r => r.date + pad(r.at), h: r => `<b>${esc(fD(r.date))}</b><small class="small">${esc(fT(r.at))}</small>` },
      { k: 'no', l: 'Challan no', s: 1, h: r => `<button class="chip ${isIn ? 'ch-cin' : 'ch-cout'}" data-view="${esc(r.t.id)}">${esc(r.no)}</button>` },
      { k: 'party', l: isIn ? 'Vendor' : 'Customer', s: 1 },
      { k: 'name', l: 'Item', s: 1, h: r => `<div class="it">${thumb(r.p, 's')}<span>${esc(r.name)}</span></div>` },
      { k: 'code', l: 'SKU code', s: 1, h: r => `<span class="chip ch-sku">${esc(r.code)}</span>` },
      { k: 's', l: 'Size', s: 1, c: 1, v: r => sizeKey(r.s), h: r => `<span class="chip ch-size">${esc(r.s)}</span>` },
      { k: 'loc', l: 'Facility', s: 1 },
      { k: 'lot', l: 'Lot', show: isIn, v: r => r.l.lot || '', h: r => esc(r.l.lot || '') },
      { k: 'qty', l: 'Qty', s: 1, n: 1, h: r => isIn ? `<span class="pos">+${num(r.qty)}</span>` : `<span class="neg">-${num(r.qty)}</span>`, f: rs => `<b>${num(rs.reduce((a, r) => a + r.qty, 0))}</b>` },
      { k: 'rate', l: isIn ? 'Buy rate' : 'Sale rate', s: 1, n: 1, show: sv, h: r => inr(r.rate) },
      { k: 'amt', l: 'Amount', s: 1, n: 1, show: sv, h: r => `<span class="val">${inr(r.amt)}</span>`, f: rs => `<b>${inr0(rs.reduce((a, r) => a + r.amt, 0))}</b>` }
    ], isIn && inZero && seeMoney ? lr.filter(r => !(r.rate > 0)) : lr, { empty: emp, foot: true });
  }
}
VIEWS.inward = () => rMoves('in'); VIEWS.outward = () => rMoves('out');
['in', 'out'].forEach(p => {
  $(p + 'Seg').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { segM[p] = b.dataset.m; renderTab(); } };
  const opsDraw = srchDebounce(renderTab); [p + 'Q', p + 'Fac', p + 'St'].forEach(i => $(i).addEventListener('input', opsDraw));
  $(p + 'New').onclick = () => openEntry(p);
  if (p === 'in') $('inZero').onclick = () => { inZero = !inZero; renderTab(); };
  $(p + 'Ret').onclick = () => { const t = p === 'in' ? 'pret' : 'sret'; location.hash = 'ops/' + t; setTimeout(() => openEntry(t), 60); }; /* P73: open the new return form at once */
  const mk = isIn => () => { const type = p, list = moves(type), sv = seeMoney; /* R220: the export too */
    if (segM[type] === 'challan') return { title: isIn ? 'Inward Stock - Challan Wise' : 'Outward Stock - Challan Wise', h: ['Date', 'Challan no', 'Status', isIn ? 'Vendor' : 'Customer', 'Ref', 'Total SKUs', isIn ? 'Pieces' : 'Units out', 'Entered by'].concat(sv ? [isIn ? 'Total value' : 'Sale value'] : [], seeMoney && !isIn ? ['Profit'] : []),
      rows: list.map(chal).sort((a, b) => dcmp(b.date, a.date) || b.at - a.at).map(c => [fD(c.date), c.no, stTxt(c.t.status), c.party, c.t.ref || '', c.skus, c.qty, whoTxt(c.t)].concat(sv ? [r2(c.value)] : [], seeMoney && !isIn ? [r2(c.profit)] : [])) };
    return { title: isIn ? 'Inward Stock - SKU Wise' : 'Outward Stock - SKU Wise', h: ['Date', 'Challan no', isIn ? 'Vendor' : 'Customer', 'Item', 'SKU code', 'Size', 'Facility', 'Lot', 'Qty'].concat(sv ? [isIn ? 'Buy rate' : 'Sale rate', 'Amount'] : []),
      rows: lineRows(list.filter(live), $(type + 'Fac').value).filter(r => !(isIn && inZero && seeMoney) || !(r.rate > 0)).sort((a, b) => dcmp(b.date, a.date) || b.at - a.at).map(r => [fD(r.date), r.no, r.party, r.name, r.code, r.s, r.loc, r.l.lot || '', r.qty].concat(sv ? [r2(r.rate), r2(r.amt)] : [])) }; };
  EXPORTS[p === 'in' ? 'inward' : 'outward'] = mk(p === 'in');
});
document.addEventListener('click', e => {
  const it = e.target.closest('[data-items]'); if (it) { openRows.has(it.dataset.items) ? openRows.delete(it.dataset.items) : openRows.add(it.dataset.items); renderTab(); return; }
  const v = e.target.closest('[data-view]'); if (v) return openView(v.dataset.view, v.dataset.kind || undefined);
  const pr = e.target.closest('[data-print]'); if (pr && D.txns[pr.dataset.print]) printDoc(D.txns[pr.dataset.print]);
});

/* ---------- stock operations ---------- */
let opsSeg = 'sret';
const OPS_SEGS = { sret: 'Sales returns', pret: 'Purchase returns', tr: 'Transfers', dmg: 'Damage', adj: 'Adjustments', conv: 'SKU changes (style to style)', count: 'Physical counts', pending: 'Waiting for approval', all: 'All stock operations' };
function setOpsSeg(s) { if (OPS_SEGS[s]) opsSeg = s; }
function opsRows() {
  const q = $('opsQ').value.trim().toLowerCase();
  return V.txns.filter(t => (opsSeg === 'all' ? OPS.includes(t.type) : opsSeg === 'pending' ? t.status === 'pending' : opsSeg === 'count' ? t.type === 'adj' && t.reason === 'Physical count' : t.type === opsSeg) && inRange('ops', t.date)
    && (!myFacs || (t.lines || []).some(l => myFacs.includes(l.loc) || myFacs.includes(l.to))) /* staff see their facilities only, as in Inward / Outward (was: every facility) */
    && (!q || [t.no, t.party, t.reason, t.note, ...(t.lines || []).map(l => { const p = D.products[l.pid], tp = l.tpid && D.products[l.tpid]; return (p ? skuCode(p, l.size) : '') + (tp ? ' ' + skuCode(tp, l.tsize) : ''); })].join(' ').toLowerCase().includes(q)));
}
VIEWS.ops = () => {
  const all = V.txns.filter(t => OPS.includes(t.type)), c = t => all.filter(x => x.type === t && live(x)).reduce((a, x) => a + (x.lines || []).reduce((s, l) => s + Math.abs(+l.qty || 0), 0), 0);
  const pend = V.txns.filter(t => t.status === 'pending').length, dmgU = Object.values(V.dmg).reduce((a, q) => a + Math.max(0, q), 0);
  $('opsSub').innerHTML = `<div class="kpi card c-ind"><span class="ico">↩</span><div><small>SALES RETURNS</small><b>${num(c('sret'))} <span>pcs back</span></b></div></div><div class="kpi card c-org"><span class="ico">⇄</span><div><small>TRANSFERS</small><b>${num(c('tr'))} <span>${c('tr') === 1 ? 'pc' : 'pcs'} moved</span></b></div></div><div class="kpi card c-red"><span class="ico">✕</span><div><small>DAMAGED STOCK NOW</small><b>${num(dmgU)} <span>pcs</span></b></div></div><div class="kpi card c-amb"><span class="ico">⏳</span><div><small>WAITING FOR APPROVAL</small><b>${num(pend)} <span>entries</span></b></div></div>`;
  if (opsSeg === 'pending' ? !admin : !canS(opsSeg)) opsSeg = ['sret', 'tr', 'dmg', 'pret', 'adj', 'count', 'conv'].find(k => canS(k)) || 'sret';
  $('opsTitle').textContent = OPS_SEGS[opsSeg]; $('opsBtns').querySelectorAll('[data-op]').forEach(b => b.hidden = !(opsSeg === 'all' || opsSeg === 'pending' || b.dataset.op === opsSeg));
  $('opsSeg').innerHTML = pend && admin && opsSeg !== 'pending' ? `<button data-seg="pending">⏳ ${num(pend)} waiting for approval</button>` : opsSeg === 'pending' ? '<button data-seg="sret">← Back</button>' : '';
  { const k = { sret: 'outward', pret: 'inward' }[opsSeg] || opsSeg; document.querySelectorAll('#stkNav a').forEach(a => a.classList.toggle('on', a.dataset.s === k)); }
  table('tOps', [
    { k: 'at', l: 'Date & time', s: 1, v: r => r.date + pad(r.at || 0), h: r => `<b>${esc(fD(r.date))}</b><small class="small">${esc(fT(r.at))}</small>` },
    { k: 'type', l: 'Type', s: 1, v: r => TYPE[r.type].n, h: r => `<span class="chip ch-in">${esc(TYPE[r.type].n)}</span>` },
    { k: 'no', l: 'No.', s: 1, h: r => noChip(r, 'ch-cin') },
    { k: 'party', l: 'Party / route', s: 1, v: r => r.party || '', h: r => esc(r.party || (r.type === 'tr' ? [...new Set((r.lines || []).map(l => l.loc + ' → ' + l.to))].join(', ') : r.type === 'dmg' ? [...new Set((r.lines || []).map(l => l.loc))].join(', ') + ' → Damaged' : r.type === 'conv' ? [...new Set((r.lines || []).map(l => { const a = D.products[l.pid], b = D.products[l.tpid]; return (a ? a.code : '?') + ' → ' + (b ? b.code : '?'); }))].join(', ') : '—')) },
    { k: 'reason', l: 'Reason', s: 1, h: r => esc(r.reason || '—') },
    { k: 'q', l: 'Qty', n: 1, s: 1, v: r => (r.lines || []).reduce((a, l) => a + (+l.qty || 0), 0), h: r => { const q = (r.lines || []).reduce((a, l) => a + (+l.qty || 0), 0); return r.type === 'adj' ? `<span class="${q < 0 ? 'neg' : 'pos'}">${q > 0 ? '+' : ''}${num(q)}</span>` : num(q); } },
    { l: 'Items preview', h: r => preview(r) },
    { k: 'by', l: 'Entered by', s: 1, v: r => whoTxt(r), h: r => r.op && D.ops[r.op] || !r.by ? esc(whoTxt(r)) : `<span data-nm="${esc(r.by)}">…</span>` },
    { l: '', h: r => `<div class="acts"><button data-view="${esc(r.id)}">View</button></div>` }
  ], opsRows(), { empty: $('opsQ').value.trim() ? 'Nothing matches your search.' : typeof opsSeg === 'string' && opsSeg === 'count' ? 'No physical counts yet. Start one with the button above.' : 'No stock operations yet. Use the buttons above for returns, transfers, damaged stock and adjustments.', /* N104 */ attr: r => live(r) ? '' : 'class="dim"' });
};
$('opsSeg').onclick = e => { const b = e.target.closest('[data-seg]'); if (b) { opsSeg = b.dataset.seg; location.hash = 'ops/' + opsSeg; } };
$('opsQ').addEventListener('input', srchDebounce(renderTab));
$('opsBtns').onclick = e => { const b = e.target.closest('[data-op]'); if (!b) return; if (b.dataset.op === 'count') openCount(); else openEntry(b.dataset.op); };
EXPORTS.ops = () => ({ title: OPS_SEGS[opsSeg] || 'Stock Operations', h: ['Date', 'Type', 'No', 'Status', 'Party', 'Reason', 'SKU code', 'From', 'To', 'Qty', 'Entered by'],
  rows: opsRows().flatMap(t => (t.lines || []).map(l => [fD(t.date), TYPE[t.type].n, t.no, stTxt(t.status), t.party || '', t.reason || '', skuCode(D.products[l.pid], l.size), l.loc || '', t.type === 'conv' ? skuCode(D.products[l.tpid], l.tsize) : l.to || '', +l.qty || 0, whoTxt(t)])) });

/* physical count: compare counted with system, post one adjustment */
let CNT = { fac: '', got: {} }, cLim = 400;
function openCount() {
  if (!canS('count', 'a')) return toast('You do not have permission to post a physical count.');
  CNT = { fac: facList()[0] || '', got: {}, ids: {} }; cLim = 100; /* P54 */ fillSel('cFac', facList()); $('cGo').disabled = false; $('cFac').value = CNT.fac; $('cQ').value = ''; $('cScan').value = ''; $('cOnly').checked = false; $('cErr').textContent = '';
  drawCount(); $('cDlg').showModal(); setTimeout(() => $('cScan').focus(), 30);
}
function countRows() { const f = $('cFac').value, q = $('cQ').value.trim().toLowerCase();
  return V.skus.filter(o => o.on || (V.stock[o.k + '|' + f] || 0) || CNT.got[o.k] != null /* a counted archived SKU is listed too (it was posted without being shown) */).map(o => ({ ...o, sys: V.stock[o.k + '|' + f] || 0, got: CNT.got[o.k] })).filter(r => (r.sys !== 0 || r.got != null) && (!q || (r.code + ' ' + r.p.name).toLowerCase().includes(q)) && (!$('cOnly').checked || (r.got != null && r.got !== r.sys))); }
function cSumUpdate() { const diff = Object.entries(CNT.got).reduce((a, [k, g]) => a + (g - (V.stock[k + '|' + $('cFac').value] || 0)), 0);
  $('cSum').textContent = `${Object.keys(CNT.got).length} SKU(s) counted · net difference ${diff > 0 ? '+' : ''}${num(diff)} pcs. Blank boxes mean “not counted” and are not changed.`; }
// update only the changed row's difference cell (a full redraw removed the next box, so Tab lost focus)
function cRowUpdate(inp, k) { const td = inp.closest('tr').lastElementChild, sys = V.stock[k + '|' + $('cFac').value] || 0, got = CNT.got[k];
  td.className = 'n ' + (got != null && got !== sys ? (got > sys ? 'pos' : 'neg') : ''); td.textContent = got != null ? (got - sys > 0 ? '+' : '') + num(got - sys) : ''; }
function drawCount() {
  const rows = countRows();
  $('cBody').innerHTML = rows.slice(0, cLim).map(r => `<tr><td><span class="chip ch-sku">${esc(r.code)}</span></td><td>${esc(r.p.name)}</td><td class="n">${num(r.sys)}</td><td style="width:110px"><input type="number" min="0" inputmode="numeric" data-ck="${esc(r.k)}" value="${r.got ?? ''}" placeholder="${r.sys}" aria-label="Counted ${esc(r.code)}"></td><td class="n ${r.got != null && r.got !== r.sys ? (r.got > r.sys ? 'pos' : 'neg') : ''}">${r.got != null ? (r.got - r.sys > 0 ? '+' : '') + num(r.got - r.sys) : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No stock at this facility. Scan codes to count anything found.</td></tr>';
  if (rows.length > cLim) $('cBody').insertAdjacentHTML('beforeend', `<tr><td colspan="5" class="c"><span class="note">Showing ${num(cLim)} of ${num(rows.length)}</span> <button type="button" id="cMore">Show more</button></td></tr>`);
  cSumUpdate();
}
$('cBody').addEventListener('click', e => { if (e.target.id === 'cMore') { cLim += 200; drawCount(); } });
// F07-005: changing the facility drops the counted numbers, so it asks first (as Close does); a cancel puts the old facility back
$('cFac').onfocus = () => { $('cFac').dataset.prev = $('cFac').value; };
$('cFac').onchange = async () => { const prev = $('cFac').dataset.prev || ''; if (Object.keys(CNT.got).length && !(await confirm2('Change facility?', 'The counted numbers and piece IDs will be lost.', 'Change facility'))) { $('cFac').value = prev; return; } CNT.got = {}; CNT.ids = {}; $('cFac').dataset.prev = $('cFac').value; drawCount(); }; $('cQ').oninput = drawCount; $('cOnly').onchange = drawCount;
$('cBody').addEventListener('change', e => { const k = e.target.dataset.ck; if (!k) return; const typed = String(e.target.value).trim(); if (typed !== '' && !/^\d+$/.test(typed)) { /* F07-006: only a whole number, 0 or more; the box goes back to the count it had */ toast('Enter a whole number, 0 or more.'); e.target.value = CNT.got[k] ?? ''; return; } if (typed === '') { delete CNT.got[k]; Object.keys(CNT.ids || {}).forEach(n => { if (CNT.ids[n] === k) delete CNT.ids[n]; }); } else { CNT.got[k] = +typed; // T72: a typed count keeps only as many scanned IDs as it has pieces
    const ids = Object.keys(CNT.ids || {}).filter(n => CNT.ids[n] === k); ids.slice(CNT.got[k]).forEach(n => delete CNT.ids[n]); } cRowUpdate(e.target, k); cSumUpdate(); });
// A scanned SKU barcode or piece-ID label counts one piece of that SKU.
const skuOfScan = v => { v = String(v || '').trim(); const o = V.skuBy[v.toLowerCase()]; if (o) return o; const n = pcNum(v), pc = n && V.pc[n]; return pc && D.products[pc.pid] ? V.skuBy[skuCode(D.products[pc.pid], pc.size).toLowerCase()] || null : null; };
function countScan(v) { const o = skuOfScan(v); if (!o) { toast('SKU not found.'); return false; }
  // the same piece-ID label scanned twice is one piece (was: counted twice)
  const pn = V.skuBy[String(v || '').trim().toLowerCase()] ? 0 : pcNum(v);
  if (pn) { CNT.ids = CNT.ids || {}; if (CNT.ids[pn]) { toast(`${pcCode(pn)} is already scanned.`); return true; }
    // T72: a piece that is sold, returned, written off or damaged, or that is in another facility, is not counted here (the count would undo that)
    const p = V.pc && V.pc[pn];
    if (p && p.st !== 'in') { toast(`${pcCode(pn)} is ${({ sold: 'sold', pret: 'returned to the vendor', lost: 'written off', dmg: 'damaged', dup: 'a duplicate ID' }[p.st] || 'not in stock')}. Not counted.`); return false; }
    if (p && p.loc !== CNT.fac) { toast(`${pcCode(pn)} is at ${p.loc}, not at ${CNT.fac}. Not counted.`); return false; }
    CNT.ids[pn] = o.k; }
  CNT.got[o.k] = (CNT.got[o.k] || 0) + 1; beep(); drawCount(); return true; }
// T102: the piece IDs that go with a count line. A shortage writes off the pieces that were NOT scanned (oldest first);
// an overage sends the scanned pieces that are not in stock yet (the rest get new IDs).
function countIds(l, f) { if (!V.pc) return {}; const kl = l.pid + '|' + l.size + '|' + f, sc = new Set(Object.entries(CNT.ids || {}).filter(([, k]) => k === l.pid + '|' + l.size).map(([n]) => +n));
  if (l.qty < 0) return { ser: ((V.pcPool || {})[kl] || []).filter(n => !sc.has(n)) };
  const ser = [...sc].filter(n => { const p = V.pc && V.pc[n]; return !(p && (p.st === 'in' || p.st === 'dmg') && p.loc === f); });
  return ser.length ? { ser } : {}; }
$('cScan').addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.preventDefault(); if (countScan($('cScan').value)) $('cScan').value = ''; else $('cScan').select(); /* wrong scan: select it so the next scan replaces it */ });
// Esc / Cancel with counted numbers: ask first (was: closed and lost every count)
const cTryClose = async () => { if (!Object.keys(CNT.got).length || await confirm2('Close without posting?', 'The counted numbers will be lost.', 'Close')) $('cDlg').close(); };
$('cCancel').onclick = cTryClose;
$('cDlg').addEventListener('cancel', e => { if (Object.keys(CNT.got).length) { e.preventDefault(); cTryClose(); } });
$('cGo').onclick = async () => {
  if ($('cGo').disabled) return; // pressed twice: post only once
  const f = $('cFac').value, lines = Object.entries(CNT.got).map(([k, g]) => { const [pid, size] = k.split('|'); return { pid, size, qty: g - (V.stock[k + '|' + f] || 0), loc: f }; }).filter(l => l.qty).map(l => ({ ...l, ...countIds(l, f) }));
  if (!lines.length) return $('cErr').textContent = 'No differences to post.';
  // F07-004: the server takes at most 3000 lines in one entry; say so here instead of refusing after the save
  if (lines.length > 3000) return $('cErr').textContent = `Count is too large: ${num(lines.length)} SKUs differ, and one count can post at most 3000. Post it in parts: count some shelves, post, then count the rest.`;
  $('cGo').disabled = true;
  const r = await saveEntry({ type: 'adj', lines: lines.map(l => ({ ...l, code: skuCode(D.products[l.pid], l.size) })), no: nextNo('adj', srvToday()), date: srvToday(), reason: 'Physical count', note: `Physical count at ${f}` }).catch(x => failMsg(x));
  if (typeof r === 'string') { $('cGo').disabled = false; return $('cErr').textContent = r; }
  if (r && r.pending) { logIt(`Sent physical count at ${f} for approval: ${lines.length} SKU(s)`); $('cDlg').close(); return toast('Count sent for approval. Stock changes when the admin approves it.'); } /* was: said "corrected" while it still waits */
  logIt(`Posted physical count at ${f}: ${lines.length} SKU(s) corrected`); $('cDlg').close(); toast('Stock corrected from physical count');
};

/* ---------- orders ---------- */
let ordSeg = 'so';
VIEWS.orders = () => {
  { const sub = location.hash.split('/')[1]; if (sub === 'po' || sub === 'so') ordSeg = sub; }
  if (!canS(ordSeg)) ordSeg = canS('so') ? 'so' : 'po';
  const col = D[ordSeg], list = Object.values(col).filter(o => inRange('ord', o.date) && ($('ordSt').value === 'all' || o.status === $('ordSt').value)
    && (!myFacs || !Array.isArray(o.facs) || !o.facs.length || o.facs.some(f => myFacs.includes(f)))), q = $('ordQ').value.trim().toLowerCase(); /* F11-009: a limited user's list holds only orders in their facilities (as chat), same as the server */
  const rows = list.filter(o => !q || [o.no, o.party, o.ref].join(' ').toLowerCase().includes(q)).map(o => { const s = V.orderState[o.id] || { want: 0, got: 0 }, shut = o.status !== 'open'; /* F06-005: a cancelled or closed order has nothing left to receive or dispatch */ return { o, at: o.at || 0, date: o.date, no: o.no, party: o.party || '', want: s.want, got: s.got, left: shut ? 0 : s.want - s.got, shut, val: (o.lines || []).reduce((a, l) => a + (+l.rate || 0) * l.qty, 0), late: o.status === 'open' && o.due && o.due < srvToday() && s.want - s.got > 0 /* server date; nothing pending is not late */ }; });
  const open = Object.values(col).filter(o => o.status === 'open'), late = open.filter(o => { const s = V.orderState[o.id] || { want: 0, got: 0 }; return o.due && o.due < srvToday() && s.want - s.got > 0; }).length, pq = open.reduce((a, o) => { const s = V.orderState[o.id] || { want: 0, got: 0 }; return a + Math.max(0, s.want - s.got); }, 0); /* R273: an order with no state yet does not stop the screen; more received than ordered is not minus pending */
  $('ordSub').innerHTML = `<div class="kpi card c-ind"><span class="ico">▤</span><div><small>OPEN ${ordSeg === 'po' ? 'PURCHASE' : 'SALES'} ORDERS</small><b>${num(open.length)}</b></div></div><div class="kpi card c-amb"><span class="ico">⏳</span><div><small>PENDING PIECES</small><b>${num(pq)} <span>${ordSeg === 'po' ? 'to receive' : 'to dispatch'}</span></b></div></div><div class="kpi card c-red"><span class="ico">!</span><div><small>OVERDUE</small><b>${num(late)} <span>orders past due date</span></b></div></div>`;
  $('ordSeg').innerHTML = [['po', 'Purchase orders'], ['so', 'Sales orders']].filter(([k]) => canS(k)).map(([k, l]) => `<button data-seg="${k}" class="${ordSeg === k ? 'on' : ''}">${l} <i>${num(Object.values(D[k]).filter(o => o.status === 'open').length)}</i></button>`).join('');
  $('ordNew').textContent = ordSeg === 'po' ? '+ New purchase order' : '+ New sales order';
  table('tOrd', [
    { k: 'at', l: 'Date', s: 1, v: r => r.date + pad(r.at), h: r => `<b>${esc(fD(r.date))}</b>` },
    { k: 'no', l: 'Order no', s: 1, h: r => `<button class="chip ch-cin" data-view="${esc(r.o.id)}" data-kind="${ordSeg}">▤ ${esc(r.no)}</button> ${stBadge(r.o)}` },
    { k: 'party', l: ordSeg === 'po' ? 'Vendor' : 'Customer', s: 1, h: r => esc(r.party || '—') + (r.o.ref ? `<small class="small">${esc(r.o.ref)}</small>` : '') },
    { k: 'due', l: 'Due', s: 1, v: r => r.o.due || '', h: r => r.o.due ? `<span class="${r.late ? 'neg' : ''}">${esc(fD(r.o.due))}${r.late ? ' · late' : ''}</span>` : '—' },
    { k: 'want', l: 'Ordered', n: 1, s: 1, h: r => num(r.want) },
    { k: 'got', l: ordSeg === 'po' ? 'Received' : 'Dispatched', n: 1, s: 1, h: r => num(r.got) },
    { k: 'left', l: 'Pending', n: 1, s: 1, h: r => r.left > 0 ? `<b>${num(r.left)}</b>` : '<span class="pos">0</span>' },
    { l: 'Progress', h: r => `<div class="bar" title="${pct(r.got, r.want)}"><i style="width:${r.shut ? 100 : r.want ? Math.min(100, r.got / r.want * 100) : 0}%"></i></div>` }, /* F06-005: a closed or cancelled order shows a full bar, as nothing is pending */
    { k: 'val', l: 'Value', n: 1, s: 1, show: seeMoney, h: r => inr(r.val) }, /* R273: order value only with the money right */
    { l: '', h: r => `<div class="acts"><button data-view="${esc(r.o.id)}" data-kind="${ordSeg}">Open</button></div>` }
  ], rows, { empty: list.length && !rows.length ? 'No orders match your search.' : ordSeg === 'po' ? 'No purchase orders. Create one to track what you ordered from a vendor and what has arrived.' : 'No sales orders. Create one to reserve stock for a customer before dispatch.' });
};
$('ordSeg').onclick = e => { const b = e.target.closest('[data-seg]'); if (b) { ordSeg = b.dataset.seg; history.replaceState(null, '', '#orders/' + ordSeg); renderTab(); } }; /* N62 */
['ordQ', 'ordSt'].forEach(i => $(i).addEventListener('input', renderTab));
$('ordNew').onclick = () => { if (!canWrite || !canS(ordSeg, 'a')) return toast('You do not have permission to add ' + (ordSeg === 'po' ? 'a purchase order.' : 'a sales order.')); openEntry(ordSeg); }; /* R273 */
EXPORTS.orders = () => ({ title: ordSeg === 'po' ? 'Purchase Orders' : 'Sales Orders', h: ['Date', 'Order no', 'Status', ordSeg === 'po' ? 'Vendor' : 'Customer', 'Due', 'SKU code', 'Ordered', ordSeg === 'po' ? 'Received' : 'Dispatched', 'Pending'].concat(seeMoney ? ['Rate', 'Value'] : []), /* N60: same names as the screen */
  rows: Object.values(D[ordSeg]).filter(o => inRange('ord', o.date) && ($('ordSt').value === 'all' || o.status === $('ordSt').value) && (!$('ordQ').value.trim() || [o.no, o.party, o.ref].join(' ').toLowerCase().includes($('ordQ').value.trim().toLowerCase()))).flatMap(o => { const s = V.orderState[o.id] || { done: {}, pend: {} }, dL = { ...s.done }, pL = { ...s.pend }; return (o.lines || []).map(l => { const k = l.pid + '|' + l.size, dn = Math.max(0, Math.min(+l.qty || 0, dL[k] || 0)), pn = Math.max(0, Math.min((+l.qty || 0) - dn, pL[k] || 0)); dL[k] = (dL[k] || 0) - dn; pL[k] = (pL[k] || 0) - pn; return [o.date, o.no, o.status, o.party || '', o.due || '', skuCode(D.products[l.pid], l.size), l.qty, dn, pn].concat(seeMoney ? [r2(l.rate), r2((+l.rate || 0) * l.qty)] : []); }); }) });

/* ---------- catalog ---------- */
const selCat = new Set();
function catRows() {
  const q = srchNorm($('catQ').value), qw = q.split(' ').filter(Boolean), c = $('catCat').value, b = $('catBrand').value, a = $('catAct').value, ph = $('catPh').value, rk = $('catRack').value;
  return V.skus.map(o => ({ ...o, name: o.p.name, cat: o.p.cat || '', color: o.p.color || '', brand: o.p.brand || '', buy: buyOf(o.pid, o.s), sale: saleOf(o.pid, o.s), mrp: (o.p.mrp || {})[o.s] || 0, qty: V.vt[o.k] || 0 }))
    .filter(r => (!ph || (ph === 'yes') === hasPhoto(r.p)) && (!rk || (rk === 'yes') === !!rackOf(r.p, r.s)) && (!catChV || chOf(r.p) === catChV) && (!q || srchHit(srchNorm([r.code, r.name, r.cat, r.color, r.brand, r.p.hsn, r.p.season, r.p.fabric, r.p.mkt, rackOf(r.p, r.s), r.s].join(' ')), q, qw)) && (!c || r.cat === c) && (!b || r.brand === b) && (a === 'all' || (a === 'on' ? r.on : !r.on)));
}
const hasPhoto = p => !!(p && (safeImg(p.img) || webImg(p.imgUrl)));
let catView = lsGet('erpCatView', 'list'), galLim = 120;
// one selection for both views (list ticks SKUs, photo ticks whole products = all their SKUs)
const skusOf = pid => V.skus.filter(o => o.pid === pid).map(o => o.k);
const pSel = pid => { const ks = skusOf(pid), n = ks.filter(k => selCat.has(k)).length; return n && n === ks.length ? 'all' : n ? 'some' : ''; };
const selPids = () => [...new Set([...selCat].map(k => k.split('|')[0]))].filter(id => D.products[id]);
function galProds() { const seen = new Set(), out = []; catRows().forEach(r => { if (!seen.has(r.pid)) { seen.add(r.pid); out.push(r.p); } }); return out; }
function drawGallery() {
  const ps = galProds(), miss = ps.filter(p => !hasPhoto(p)).length, nSel = selPids().length;
  $('galBar').innerHTML = `<div class="galinfo"><b>${num(ps.length)} designs</b> · <span class="${miss ? 'neg' : 'prof'}">${num(miss)} without photo</span></div>
    <div class="galacts"><button data-g="all">Select all shown</button><button data-g="miss">Select missing (${num(miss)})</button><button data-g="dl">⬇ Excel ${nSel ? '(' + num(nSel) + ' selected)' : '(list)'}</button>${canS('catalog', 'e') ? '<button class="b-grn" data-g="up">⬆ Upload links</button>' : ''}</div>`;
  $('galGrid').innerHTML = ps.slice(0, galLim).map(p => { const ok = hasPhoto(p), u = safeImg(p.img) || webImg(p.imgUrl), st = (p.sizes || []).reduce((a, s) => a + (V.vt[p.id + '|' + s] || 0), 0);
    const sl = pSel(p.id);
    return `<div class="gtile${sl ? ' on' : ''}${ok ? '' : ' miss'}" data-gp="${esc(p.id)}"><input type="checkbox" data-gsel="${esc(p.id)}"${sl === 'all' ? ' checked' : ''}${sl === 'some' ? ' data-part="1"' : ''} aria-label="Select ${esc(p.code)}">
      ${ok ? `<img src="${esc(u)}" alt="${esc(p.name)}" loading="lazy" referrerpolicy="no-referrer" data-fb="gph">` : `<div class="gph">📷<br>No photo${canS('catalog', 'e') ? '<small>tap to add</small>' : ''}</div>`}
      <b title="${esc(p.name)}">${esc(p.name)}</b><small>Code ${esc(p.code)} · ${num(st)} pcs</small>
      <div class="gacts"><button type="button" data-glbl="${esc(p.id)}" title="Labels for all sizes">🏷 Labels</button>${canS('catalog', 'e') ? `<button type="button" data-pedit="${esc(p.id)}">Edit</button>` : ''}${canS('catalog', 'a') /* copy needs the Add right */ ? `<button type="button" data-pcopy="${esc(p.id)}" title="New colour or style from this one">Copy</button>` : ''}</div></div>`; }).join('') || '<p class="note" style="padding:20px">No products match.</p>';
  $('galGrid').querySelectorAll('[data-part]').forEach(c => c.indeterminate = true);
  selBar('catSel', selCat);
  $('galMore').innerHTML = ps.length > galLim ? `<button data-g="more">Show more (${num(ps.length - galLim)} left)</button>` : '';
}
function setCatView(v) { catView = v; lsSet('erpCatView', v); const sb = $('catSel'), host = v === 'photo' ? $('catGal') : $('catTbl'); if (sb.parentNode !== host) host.prepend(sb); $('catGal').hidden = v !== 'photo'; $('catTbl').hidden = v === 'photo'; $('catView').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.cv === v)); }
$('catView').onclick = e => { const b = e.target.closest('[data-cv]'); if (b) { setCatView(b.dataset.cv); renderTab(); } };
$('catPh').addEventListener('change', () => { LIM.tCat = 100; galLim = 120; renderTab(); });
$('catRack').addEventListener('change', () => { LIM.tCat = 100; galLim = 120; renderTab(); });
let catChV = '';
$('catCh').addEventListener('click', e => { const b = e.target.closest('[data-cch]'); if (!b) return; catChV = b.dataset.cch; LIM.tCat = 100; galLim = 120; renderTab(); });
async function galDownload() {
  try { await load('xlsx'); } catch (e) { return toast('Could not load the Excel tool.'); }
  const sel = selPids().map(id => D.products[id]).filter(Boolean), ps = sel.length ? sel : galProds(); /* R301: a product deleted on another device is skipped */
  const rows = [['Code', 'Item', 'Category', 'Brand', 'Colour', 'Image Link'], ...ps.map(p => [p.code || '', p.name || '', p.cat || '', p.brand || '', p.color || '', p.imgUrl || ''])];
  const ws = XLSX.utils.aoa_to_sheet(rows); ws['!cols'] = [{ wch: 14 }, { wch: 40 }, { wch: 16 }, { wch: 16 }, { wch: 12 }, { wch: 60 }];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Photo links');
  await save('photo-links-' + srvToday() + '.xlsx', XLSX.write(wb, { bookType: 'xlsx', type: 'array' })); /* R301: the server (IST) date */
  toast('Paste the photo link (https://…) in the “Image Link” column, then use ⬆ Upload links.');
}
$('galFile').onchange = async () => { const f = $('galFile').files[0]; $('galFile').value = ''; if (!f) return;
  if (!canS('catalog', 'e')) return toast('You cannot change product photos.'); /* R196: the same right as the single photo link */
  try { await load('xlsx'); } catch (e) { return toast('Could not load the Excel tool.'); }
  let rows; try { const wb = XLSX.read(await f.arrayBuffer()); rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' }); } catch (e) { return toast('Could not read this file.'); }
  if (!rows.length) return toast('The file is empty.');
  const keys = Object.keys(rows[0]), kc = keys.find(k => /^(code|item ?code|style ?code|sku ?code|product ?code)$/i.test(k.trim())) || keys.find(k => /code/i.test(k)),
    kl = keys.find(k => /image ?link|photo ?link|image ?url|photo ?url/i.test(k)) || keys.find(k => /link|url|image|photo/i.test(k));
  if (!kc || !kl) return toast('The file needs a “Code” column and an “Image Link” column.');
  const byCode = {}; V.prods.forEach(p => { byCode[String(p.code || '').trim().toLowerCase()] = p; });
  const ch = [], bad = [], nf = []; let empty = 0, same = 0;
  rows.forEach(r => { const c = String(r[kc]).trim(), l = String(r[kl]).trim(); if (!c) return; if (!l) { empty++; return; }
    const p = byCode[c.toLowerCase()]; if (!p) { nf.push(c); return; } if (!webImg(l)) { bad.push(c); return; } if (p.imgUrl === l) { same++; return; } const prev = ch.findIndex(x => x[0] === p); if (prev >= 0) ch.splice(prev, 1); ch.push([p, l]); }); /* R196: one link per product, the last row wins */
  const msg = `${num(ch.length)} photo links will be saved.` + (same ? ` ${num(same)} already the same.` : '') + (empty ? ` ${num(empty)} rows left empty (skipped).` : '') + (bad.length ? ` ${num(bad.length)} bad links, must start with https:// (${bad.slice(0, 5).join(', ')}${bad.length > 5 ? '…' : ''}).` : '') + (nf.length ? ` ${num(nf.length)} codes not found (${nf.slice(0, 5).join(', ')}${nf.length > 5 ? '…' : ''}).` : '');
  if (!ch.length) return confirm2('Nothing to save', msg, 'OK');
  if (!(await confirm2('Save photo links?', msg, 'Save ' + num(ch.length)))) return;
  let done = 0; try { for (let i = 0; i < ch.length; i += 200) { const part = ch.slice(i, i + 200); await Promise.all(part.map(([p, l]) => put('products', p.id, { ...strip(p), imgUrl: l, updated: Date.now() }))); done += part.length; }
    logIt(`Added ${done} photo links in bulk`); toast(`Saved ${done} photo links`); } catch (x) { toast(`${done} saved, then stopped: ` + failMsg(x)); } };
$('catGal').addEventListener('click', e => {
  const cb = e.target.closest('[data-gsel]'); if (cb) { const ks = skusOf(cb.dataset.gsel), on = pSel(cb.dataset.gsel) !== 'all'; ks.forEach(k => on ? selCat.add(k) : selCat.delete(k)); drawGallery(); return; }
  const g = e.target.closest('[data-g]');
  if (g) { const k = g.dataset.g, ps = galProds();
    if (k === 'all') ps.forEach(p => skusOf(p.id).forEach(x => selCat.add(x))); else if (k === 'miss') { selCat.clear(); ps.filter(p => !hasPhoto(p)).forEach(p => skusOf(p.id).forEach(x => selCat.add(x))); }
    else if (k === 'more') galLim += 120; else if (k === 'dl') return galDownload(); else if (k === 'up') return $('galFile').click();
    drawGallery(); return; }
  const gl = e.target.closest('[data-glbl]'); if (gl) return openCodes(skusOf(gl.dataset.glbl));
  const glv = e.target.closest('[data-glive]'); if (glv) return openGoLive(glv.dataset.glive);
  const ed = e.target.closest('[data-pedit]'); if (ed) return openProduct(ed.dataset.pedit);
  const cp = e.target.closest('[data-pcopy]'); if (cp) return openProduct(null, cp.dataset.pcopy);
  if (e.target.closest('.selbar')) return;
  const t = e.target.closest('[data-gp]'); if (t && canS('catalog', 'e')) openProduct(t.dataset.gp);
});
VIEWS.catalog = () => {
  fillSel('catCat', V.cats, 'Category'); fillSel('catBrand', V.brands, 'Brand');
  { const n = k => V.prods.filter(p => !k || chOf(p) === k).length;
    $('catCh').innerHTML = [['', 'All'], ['live', '🟢 Live'], ['nl', '🟡 Not live'], ['off', '🔵 Offline']].map(([k, l]) => `<button type="button" data-cch="${k}" class="${catChV === k ? 'on' : ''}">${l}<i>${num(n(k))}</i></button>`).join(''); }
  setCatView(catView); if (catView === 'photo') { drawGallery(); return; } // drawGallery shows the selection bar too
  table('tCat', [
    { head: `<input type="checkbox" id="catAll" aria-label="Select all">`, h: r => `<input type="checkbox" data-csel="${esc(r.k)}"${selCat.has(r.k) ? ' checked' : ''} aria-label="Select ${esc(r.code)}">` },
    { k: 'name', l: 'Item', s: 1, h: r => `<div class="it">${thumb(r.p)}<div><b>${esc(r.name)}</b>${r.on ? '' : ' <span class="st st-out" style="padding:1px 8px">Archived</span>'}<small>Category: ${esc(r.cat || 'N/A')} · Color: ${esc(r.color || 'N/A')}${r.p.fabric ? ' · ' + esc(r.p.fabric) : ''}${r.p.season ? ' · ' + esc(r.p.season) : ''}${/^https?:\/\//i.test(r.p.imgUrl || '') ? ` · <a href="${esc(r.p.imgUrl)}" target="_blank" rel="noopener noreferrer">Photo ↗</a>` : ''}</small></div></div>` },
    { k: 'code', l: 'SKU code', s: 1, h: r => esc(r.code) + ((r.p.codeHist || []).length ? `<span class="oldc">old: ${esc(r.p.codeHist[r.p.codeHist.length - 1].code)}_${esc(r.s)}</span>` : '') + (r.p.mkt ? `<small class="small">Style ID ${esc(r.p.mkt)}</small>` : '') },
    { k: 'ch', l: 'Channel', s: 1, v: r => chOf(r.p), h: r => chBadge(r.p) },
    { k: 'rack', l: 'Rack', s: 1, v: r => rackOf(r.p, r.s), h: r => { const v = rackOf(r.p, r.s); return canS('catalog', 'e') ? `<button class="rack${v ? '' : ' rk0'}" data-rack="${esc(r.k)}" title="Change rack">${v ? esc(v) : '+ Rack'}</button>` : v ? `<span class="rack">${esc(v)}</span>` : '<span class="note">—</span>'; } },
    { k: 'brand', l: 'Vendor / brand', s: 1 },
    { k: 's', l: 'Size', s: 1, c: 1, v: r => sizeKey(r.s), h: r => `<span class="chip ch-size">${esc(r.s)}</span>` },
    { k: 'hsn', l: 'HSN · GST', s: 1, v: r => r.p.hsn || '', h: r => r.p.hsn ? `${esc(r.p.hsn)} · ${esc(SET().gstSlab !== false ? gstOf(r.p, r.sale, SET().incl !== false) /* slab rule on: the % the invoice will use at this sale price (was: the product's own %, which is not used) */ : r.p.gst ?? SET().gst ?? 5)}%` : '<span class="note">—</span>' },
    { k: 'buy', l: 'Buy price', s: 1, n: 1, show: seeMoney, h: r => inr(r.buy) } /* N98 */,
    { k: 'sale', l: 'Sale price', s: 1, n: 1, h: r => (r.sale ? '<b>' + inr(r.sale) + '</b>' : '<span class="neg" title="Set the sale price in the product">not set</span>') + /* N97 */ (r.mrp ? `<small class="small">MRP ${r2(r.mrp)}</small>` : '') },
    { k: 'margin', l: 'Margin', s: 1, n: 1, show: seeMoney, v: r => r.sale ? (r.sale - r.buy) / r.sale : -1, h: r => r.sale && r.buy ? `<span class="${r.sale > r.buy ? 'prof' : 'neg'}">${pct(r.sale - r.buy, r.sale)}</span>` : '—' },
    { k: 'qty', l: 'Stock', s: 1, n: 1, h: r => num(r.qty) },
    { l: '', stick: 1, h: r => `<div class="acts"><button data-lbl1="${esc(r.k)}" title="Barcode / QR">▦ Code</button>${canS('catalog', 'e') && chOf(r.p) !== 'live' ? `<button class="b-grn" data-glive="${esc(r.pid)}" title="Put this product live with its Myntra / Uniware code">🚀 Go live</button>` : ''}${canS('catalog', 'e') ? `<button data-pedit="${esc(r.pid)}">Edit</button>` : ''}${canS('catalog', 'a') /* a copy is a new product: Add right (was Edit) */ ? `<button data-pcopy="${esc(r.pid)}" title="New colour or style from this one">Copy</button>` : ''}${canS('catalog', 'd') /* Delete right (was Edit) */ ? `<button class="b-red" data-sdel="${esc(r.k)}">Delete</button>` : ''}</div>` }
  ], catRows(), { empty: V.skus.length ? 'No SKU matches.' : 'No products yet.' + (canS('catalog', 'a') ? ' Click “+ Add” or use Bulk upload.' : '') });
  selBar('catSel', selCat);
};
$('catQ').addEventListener('input', srchDebounce(() => { LIM.tCat = 100; renderTab(); }));
['catCat', 'catBrand', 'catAct'].forEach(i => $(i).addEventListener('change', () => { LIM.tCat = 100; renderTab(); }));
$('tCat').addEventListener('click', e => {
  if (e.target.id === 'catAll') { const on = e.target.checked; catRows().forEach(r => on ? selCat.add(r.k) : selCat.delete(r.k)); renderTab(); return; }
  const c = e.target.closest('[data-csel]'); if (c) { c.checked ? selCat.add(c.dataset.csel) : selCat.delete(c.dataset.csel); selBar('catSel', selCat); return; }
  const rk = e.target.closest('[data-rack]'); if (rk) return openRack([rk.dataset.rack]);
  const l = e.target.closest('[data-lbl1]'); if (l) return openCodes([l.dataset.lbl1]);
  const glv = e.target.closest('[data-glive]'); if (glv) return openGoLive(glv.dataset.glive);
  const ed = e.target.closest('[data-pedit]'); if (ed) return openProduct(ed.dataset.pedit);
  const cp = e.target.closest('[data-pcopy]'); if (cp) return openProduct(null, cp.dataset.pcopy);
  const d = e.target.closest('[data-sdel]'); if (d) delSkus([d.dataset.sdel]);
});
const strip = t => { const { id, ...r } = t; return r; };
document.addEventListener('click', async e => {
  if (e.target.id === 'catDelSel') delSkus([...selCat]);
  if (e.target.id === 'catArchSel') { const pids = [...new Set([...selCat].map(k => k.split('|')[0]))]; const on = pids.some(p => D.products[p] && D.products[p].active === false);
    try { await Promise.all(pids.filter(p => D.products[p]).map(p => put('products', p, { ...strip(D.products[p]), active: on }))); logIt(`${on ? 'Unarchived' : 'Archived'} ${pids.length} product(s)`); toast(on ? 'Products active again' : 'Products archived: hidden from entry and stock lists'); selCat.clear(); } catch (x) { toast(failMsg(x)); } }
});
// SKUs (and conversion targets) on an entry waiting for approval
function pendingSkuKeys() { const pk = new Set(); Object.values(D.txns).forEach(t => { if (t.status === 'pending') (t.lines || []).forEach(l => { pk.add(l.pid + '|' + l.size); if (l.tpid) pk.add(l.tpid + '|' + l.tsize); }); }); return pk; }
async function delSkus(keys) {
  // Delete needs the Delete right; removing only some sizes of a product is saved as an edit. Checked first, so a refusal cannot leave half of the selection deleted.
  if (!canS('catalog', 'd')) return toast('You do not have permission to delete products.');
  { const cnt = {}; keys.forEach(k => { const p = k.split('|')[0]; cnt[p] = (cnt[p] || 0) + 1; }); if (!canS('catalog', 'e') && Object.entries(cnt).some(([p, n]) => D.products[p] && n < (D.products[p].sizes || []).length)) return toast('Removing only some sizes of a product needs the Products: Edit right. Select all its sizes to delete the product.'); }
  const used = keys.filter(k => V.fac.some(f => (V.stock[k + '|' + f] || 0) !== 0) || (V.vt[k] || 0) !== 0 || (V.dmg[k] || 0) !== 0); /* R227: every facility counts, so +5 and -5 in two places do not cancel */
  if (used.length) return toast(`${used.length} SKU(s) still have stock. Dispatch or adjust it first, or Archive instead.`);
  const inOrd = keys.filter(k => (V.reserved[k] || 0) > 0 || (V.poPend[k] || 0) > 0);
  if (inOrd.length) return toast(`${inOrd.length} SKU(s) are on an open sales / purchase order. Close or change the order first, or Archive instead.`);
  // an entry waiting for approval would post stock to a product that is gone
  { const pk = pendingSkuKeys();
    const wait = keys.filter(k => pk.has(k)); if (wait.length) return toast(`${wait.length} SKU(s) are on an entry waiting for approval. Approve or reject it first, or Archive instead.`); }
  if (!(await confirm2(`Delete ${keys.length} SKU(s)?`, 'They will be removed from the catalog. Past challans stay in the ledger. Tip: Archive keeps history cleaner.', 'Delete'))) return;
  const byP = {}; keys.forEach(k => { const [pid, s] = k.split('|'); (byP[pid] = byP[pid] || []).push(s); });
  // T73: all the SKU changes go in one save (one request, saved together or not at all). A deleted product's costs record is removed
  // by the server with it (also for a user who cannot see prices), so no costs row is left behind.
  try { const ops = []; for (const [pid, ss] of Object.entries(byP)) { const p = D.products[pid]; if (!p) continue; const left = p.sizes.filter(s => !ss.includes(s));
      if (!left.length) ops.push(['products', pid, null]);
      else { const np = { ...strip(p), sizes: left }; dropSizeData(np, ss); ops.push(['products', pid, np]); if (seeMoney && D.costs[pid]) ops.push(['costs', pid, dropSizeCost(D.costs[pid], ss)]); } }
    if (ops.length) await putMany(ops);
    logIt('Deleted ' + keys.length + ' SKU(s) from catalog'); keys.forEach(k => selCat.delete(k)); toast(`Deleted ${keys.length} ${keys.length === 1 ? 'SKU' : 'SKUs'}`); /* count, same wording as the other deletes */ } catch (x) { toast(failMsg(x)); }
}

// Sizes removed from a product: their prices, rack, marketplace SKU and old codes go too (no leftover data).
function dropSizeData(np, gone) { ['sale', 'mrp', 'binS', 'skuS'].forEach(f => { if (np[f]) { np[f] = { ...np[f] }; gone.forEach(s => delete np[f][s]); } }); if (np.alias) np.alias = Object.fromEntries(Object.entries(np.alias).filter(([, s]) => !gone.includes(s))); return np; }
function dropSizeCost(c, gone) { const n = strip(c); if (n.buy && typeof n.buy === 'object') { n.buy = { ...n.buy }; gone.forEach(s => delete n.buy[s]); } if (n.size) { n.size = { ...n.size }; gone.forEach(s => delete n.size[s]); } return n; }
/* product dialog */
let pid = null, pImg = '';
const pSizes = () => ($('pSet').value === 'custom' ? $('pCust').value : $('pSet').value).split(',').map(s => s.trim()).filter((s, i, a) => s && a.findIndex(x => x.toLowerCase() === s.toLowerCase()) === i); /* M and m are one size */
let pFrom = null;
function drawPSizes() {
  $('pCustL').classList.toggle('hide', $('pSet').value !== 'custom');
  const cur = {}; $('pSizes').querySelectorAll('tr').forEach(tr => { const s = tr.dataset.s; cur[s] = {}; tr.querySelectorAll('input').forEach(i => cur[s][i.dataset.f] = i.value); });
  const src = pid || pFrom, p = D.products[src], code = $('pCode').value.trim() || 'CODE';
  $('pHead').innerHTML = `<tr><th>Size</th><th>SKU code</th>${seeMoney ? '<th class="n">Buy price ₹</th>' : ''}<th class="n">Sale price ₹</th><th class="n">MRP ₹</th><th>Rack</th><th class="n">${pid ? 'Stock' : 'Opening stock'}</th></tr>`;
  $('pSizes').innerHTML = pSizes().map(s => { const c = cur[s] || { buy: p ? buyOf(src, s) || '' : '', sale: p ? saleOf(src, s) || '' : '', mrp: p && p.mrp ? p.mrp[s] || '' : '', rack: p && p.binS ? p.binS[s] || '' : '', open: '' };
    return `<tr data-s="${esc(s)}"><td><span class="chip ch-size">${esc(s)}</span></td><td class="code">${esc((pid && p && p.skuS && p.skuS[s]) /* a copy gets NEWCODE_size, not the source's marketplace SKU */ || code + '_' + s)}</td>${seeMoney ? `<td><input type="number" min="0" step="0.01" data-f="buy" value="${esc(c.buy)}" aria-label="Buy price ${esc(s)}"></td>` : ''}<td><input type="number" min="0" step="0.01" data-f="sale" value="${esc(c.sale)}"${seeMoney ? '' : ' disabled placeholder="hidden"'} aria-label="Sale price ${esc(s)}"></td><td><input type="number" min="0" step="0.01" data-f="mrp" value="${esc(c.mrp)}"${seeMoney ? '' : ' disabled placeholder="hidden"'} aria-label="MRP ${esc(s)}"></td><td><input data-f="rack" value="${esc(c.rack || '')}" placeholder="${esc($('pBin').value.trim() || 'Same')}" maxlength="24" aria-label="Rack ${esc(s)}" style="max-width:90px"></td>
      <td class="n">${pid && p && (p.sizes || []).includes(s) ? num(V.vt[pid + '|' + s] || 0) : `<input type="number" min="0" data-f="open" value="${esc(c.open)}" aria-label="Opening stock ${esc(s)}" style="max-width:90px">`}</td></tr>`; }).join('');
}
function drawPImg() { const u = safeImg(pImg) || webImg($('pImgUrl').value.trim()); $('pImgP').hidden = !u; if (u) { $('pImgP').referrerPolicy = 'no-referrer'; $('pImgP').src = u; } }
const PF = { pName: 'name', pCode: 'code', pCat: 'cat', pColor: 'color', pBrand: 'brand', pFac: 'loc', pHsn: 'hsn', pSeason: 'season', pFabric: 'fabric', pMkt: 'mkt', pBin: 'bin', pImgUrl: 'imgUrl' };
function openProduct(id, from) {
  if (!canS('catalog', id ? 'e' : 'a')) return toast('You do not have permission for this.'); pid = id || null; pFrom = from || null; const p = D.products[pid || from];
  $('pTitle').textContent = pid ? 'Edit product' : from ? 'Copy product (new style / colour)' : 'New product'; $('pErr').textContent = '';
  $('pFac').innerHTML = facOpts(p ? p.loc || '' : '', '—'); fillPick('pBrand', 'brand', p ? p.brand || '' : ''); fillPick('pCat', 'cat', p ? p.cat || '' : '');
  Object.entries(PF).forEach(([el, k]) => { if (el !== 'pBrand' && el !== 'pCat') $(el).value = p ? p[k] || '' : ''; });
  if (from) { $('pCode').value = ''; $('pColor').value = ''; $('pMkt').value = ''; }
  if (!p) $('pFac').value = facList()[0] || '';
  $('pGst').value = p && p.gst != null ? p.gst : ''; $('pGst').placeholder = String(SET().gst ?? 5);
  $('pRe').value = p ? p.reorder ?? '' : ''; $('pActive').checked = !p || p.active !== false;
  $('pImg').value = ''; pImg = p && !from ? p.img || '' : ''; drawPImg();
  $('pAllBuy').value = ''; $('pAllSale').value = ''; $('pAllMrp').value = ''; $('pNoPrice').hidden = seeMoney;
  const set = p ? p.sizes.join(',') : 'M,L,XL,XXL', has = [...$('pSet').options].some(o => o.value === set);
  $('pSet').value = has ? set : 'custom'; $('pCust').value = has ? '' : p.sizes.join(', ');
  pChV = p ? chOf(p) : 'live'; drawPCh();
  $('pSizes').innerHTML = ''; drawPSizes(); $('pDlg').showModal(); (from ? $('pCode') : $('pName')).focus();
}
$('catNew').onclick = () => openProduct(null);
/* ---------- channel + code series (EEN-0001 …) + Go live ---------- */
const SER_DEF = { nl: { pre: 'EEN-', dig: 4, next: 1 }, off: { pre: 'EEO-', dig: 4, next: 1 } };
const serOf = c => ({ ...SER_DEF[c], ...((SET().series || {})[c] || {}) });
const serFmt = (s, n) => s.pre + String(n).padStart(+s.dig || 4, '0');
// next free number: never below the saved "next number", never one any product used (also old and merged codes)
function serNext(c) { const s = serOf(c), pre = String(s.pre || '').toLowerCase(); let max = 0;
  const see = x => { x = String(x || '').toLowerCase(); if (pre && x.startsWith(pre)) { const m = x.slice(pre.length).match(/^(\d+)$/); if (m) max = Math.max(max, +m[1]); } };
  V.prods.forEach(p => { see(p.code); (p.mergedFrom || []).forEach(see); (p.codeHist || []).forEach(h => see(h.code)); Object.keys(p.alias || {}).forEach(a => see(a.replace(/_[^_]*$/, ''))); });
  const n = Math.max(+s.next || 1, max + 1); return { n, code: serFmt(s, n) }; }
let pChV = 'live';
function drawPCh() {
  $('pCh').querySelectorAll('[data-ch]').forEach(b => { b.classList.toggle('on', b.dataset.ch === pChV); b.setAttribute('aria-checked', b.dataset.ch === pChV); });
  const live = pChV === 'live'; $('pNext').disabled = live;
  if (live) { $('pSerN').textContent = 'Live: type the Myntra / Uniware code as it is.'; return; }
  const s = serOf(pChV), nx = serNext(pChV).code;
  $('pSerN').innerHTML = `Series for “${esc(CH[pChV])}”: <b class="mono">${esc(s.pre)}</b> · next free code <b class="mono">${esc(nx)}</b>. SKU per size: <span class="mono">${esc(nx)}_M, ${esc(nx)}_L …</span> Press “#️⃣ Next no.” to use it.`; }
$('pCh').addEventListener('click', e => { const b = e.target.closest('[data-ch]'); if (!b) return; pChV = b.dataset.ch; if (!pid && pChV !== 'live' && !$('pCode').value.trim()) { $('pCode').value = serNext(pChV).code; drawPSizes(); } drawPCh(); });
$('pNext').onclick = () => { if (pChV === 'live') return; $('pCode').value = serNext(pChV).code; drawPSizes(); drawPCh(); };
let glPid = null;
function openGoLive(id) { const p = D.products[id]; if (!p) return; if (!canS('catalog', 'e')) return toast('You do not have permission for this.');
  glPid = id; $('glT').textContent = `🚀 Go live: ${p.name}${p.color ? ' · ' + p.color : ''}`; $('glOld').value = p.code; $('glOldB').textContent = p.code;
  $('glNew').value = ''; $('glMkt').value = p.mkt || ''; $('glErr').textContent = ''; $('glPrint').checked = true; glDraw(); $('glDlg').showModal(); $('glNew').focus(); }
function glDraw() { const p = D.products[glPid]; if (!p) return; const n = $('glNew').value.trim() || '…'; let pcs = 0;
  $('glMap').innerHTML = p.sizes.slice().sort(sizeSort).map(s => { const q = Math.max(0, vtOf(p.id + '|' + s) || 0); /* R250: own facilities only for staff */ pcs += q;
    return `<tr><td class="mono">${esc(skuCode(p, s))}</td><td class="ar">→</td><td class="mono"><b>${esc(n)}_${esc(s)}</b></td><td class="n">${num(q)}</td><td class="ok">still scans ✔</td></tr>`; }).join('');
  $('glPcs').textContent = `(${num(pcs)} pcs in stock)`; }
$('glNew').oninput = glDraw; $('glCancel').onclick = () => $('glDlg').close();
$('glForm').onsubmit = async e => {
  e.preventDefault(); const p = D.products[glPid], code = $('glNew').value.trim(), err = $('glErr'); err.textContent = ''; if (!p) return;
  if (!canS('catalog', 'e')) return err.textContent = 'You do not have permission to change product codes.'; /* R226 */
  if (!code) return err.textContent = 'Type the new Myntra / Uniware code.';
  if (/[_\s]/.test(code)) return err.textContent = 'The code cannot contain spaces or “_” (the size is added after “_”).';
  if (code.toLowerCase() === String(p.code).toLowerCase()) return err.textContent = 'This is the current code. Type the new Myntra / Uniware code.';
  if (V.prods.some(x => x.id !== p.id && String(x.code).trim().toLowerCase() === code.toLowerCase())) return err.textContent = 'This code is already used by another product. If it is the same maal, merge them: Products → ⧉ Duplicates.';
  { const al = V.styleBy[code.toLowerCase()]; if (al && al.id !== p.id) return err.textContent = `This code belongs to ${al.code} (an old or merged code). Use another code.`; }
  { const c = p.sizes.find(s => { const o = V.skuBy[(code + '_' + s).toLowerCase()]; return o && o.pid !== p.id; }); if (c) return err.textContent = `${code}_${c} is already the SKU of another product.`; }
  const prod = strip(p), alias = { ...(p.alias || {}) };
  p.sizes.forEach(s => { alias[skuCode(p, s)] = s; alias[p.code + '_' + s] = s; }); // the old labels keep scanning
  Object.assign(prod, { code, alias, skuS: {}, ch: 'live', chAt: srvToday(), mkt: $('glMkt').value.trim() || p.mkt || '', updated: Date.now(),
    codeHist: [...(p.codeHist || []), { code: p.code, ch: chOf(p), from: p.chAt || p.created || '', to: srvToday(), by: me }] });
  $('glGo').disabled = true;
  try { await putMany([['products', p.id, prod]]); logIt(`Go live: ${p.code} → ${code}`); $('glDlg').close(); toast(`🚀 ${code} is live. Old code ${p.code} still scans.`);
    if ($('glPrint').checked) setTimeout(() => openCodes(skusOf(p.id)), 300);
  } catch (x) { err.textContent = failMsg(x); } finally { $('glGo').disabled = false; }
};
$('pSet').onchange = drawPSizes; $('pCust').oninput = drawPSizes; $('pCode').oninput = drawPSizes; $('pBin').oninput = () => $('pSizes').querySelectorAll('[data-f=rack]').forEach(i => i.placeholder = $('pBin').value.trim() || 'Same');
['Buy', 'Sale', 'Mrp'].forEach(x => $('pAll' + x).oninput = () => $('pSizes').querySelectorAll(`[data-f=${x.toLowerCase()}]`).forEach(i => i.value = $('pAll' + x).value));
$('pCancel').onclick = () => $('pDlg').close();
$('pImgUrl').addEventListener('input', drawPImg);
$('pImg').onchange = async () => { const f = $('pImg').files[0]; if (!f) return; try { pImg = await toThumb(f); $('pImgP').src = pImg; $('pImgP').hidden = false; } catch (e) { toast('Could not read this image.'); } };
let pBusy = false; // F20-009: a second tap or Enter while the save runs does not start another save (as glForm, coForm)
$('pForm').onsubmit = async e => {
  e.preventDefault(); if (pBusy) return; const err = $('pErr'), sizes = pSizes(), code = $('pCode').value.trim(), sb = e.target.querySelector('button:not([type=button])');
  if (!sizes.length) return err.textContent = 'Add at least one size.';
  if (!$('pBrand').value) return err.textContent = 'Choose the vendor / brand from the list.';
  if (!$('pCat').value) return err.textContent = 'Choose the category from the list.';
  if (/[_\s]/.test(code)) return err.textContent = 'Item code cannot contain spaces or “_” (the size is added after “_”).';
  { const nmv = $('pName').value; if (!nmv.trim()) return err.textContent = 'Enter the item name.'; if (nmv.length > 120) return err.textContent = 'Item name is too long (max 120 characters).'; if (/[<>]/.test(nmv + $('pColor').value)) return err.textContent = 'Name and colour cannot contain < or >.'; } /* P148/P151 */
  { const oc = pid && D.products[pid] ? String(D.products[pid].code) : null; if (code !== oc && (code.length > 40 || !/^[A-Za-z0-9][A-Za-z0-9\-./#&+()]*$/.test(code))) return err.textContent = 'Item code: max 40 characters, letters / numbers and - . / only.'; } /* P42/P157 */
  { const h = $('pHsn').value.trim(); if (h && !/^(\d{4}|\d{6}|\d{8})$/.test(h)) return err.textContent = 'HSN code must be 4, 6 or 8 digits (or leave it empty).'; } /* P41 */
  { const g = $('pGst').value; if (g !== '' && ![0, 0.1, 0.25, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40].includes(+g)) return err.textContent = 'GST % must be a GST slab: 0, 0.1, 0.25, 1.5, 3, 5, 6, 7.5, 12, 18, 28 or 40.'; } /* P40 */
  { const r = $('pRe').value; if (r !== '' && !(+r >= 0 && +r <= 100000)) return err.textContent = 'Re-order level must be between 0 and 100000.'; } /* P158 */
  if ($('pBin').value.trim() && !/^[A-Za-z0-9][A-Za-z0-9\- /.]{0,19}$/.test($('pBin').value.trim())) return err.textContent = 'Rack / bin: max 20 characters, letters / numbers and - / . only.'; /* P155 */
  if (V.prods.some(p => p.id !== pid && String(p.code).trim().toLowerCase() === code.toLowerCase())) return err.textContent = 'This item code is already used by another product.' + (pid ? ' Merge them first: Products → ⧉ Duplicates.' : '');
  { const al = V.styleBy[code.toLowerCase()]; if (al && al.id !== pid) return err.textContent = `This code was merged into ${al.code}. Use that product.`; }
  { const c = sizes.find(s => { const o = V.skuBy[(code + '_' + s).toLowerCase()]; return o && o.pid !== pid; }); if (c) return err.textContent = `${code}_${c} is already the SKU of another product (its own or an old code). Use another item code.`; }
  if (!pid) { const nm = dupNorm($('pName').value), cl = dupNorm($('pColor').value), sim = nm.length > 2 && V.prods.find(p => dupNorm(p.name) === nm && dupNorm(p.color) === cl);
    if (sim && !(await confirm2('Similar product already exists', `${sim.code} · ${sim.name}${sim.color ? ' · ' + sim.color : ''} has the same name${cl ? ' and colour' : ''}. Add a new product anyway?`, 'Add anyway'))) return; }
  if (pid && !D.products[pid]) return err.textContent = 'This product was deleted or merged by another user. Close this window.'; /* was: Save did nothing, no message */
  if (pid) { const wait = pendingSkuKeys(), wt = D.products[pid].sizes.filter(s => !sizes.includes(s) && wait.has(pid + '|' + s)); if (wt.length) return err.textContent = `Size ${wt.join(', ')} is on an entry waiting for approval. Approve or reject that entry first.`; } // T112
    if (pid) { const gone = D.products[pid].sizes.filter(s => !sizes.includes(s) && ((V.vt[pid + '|' + s] || 0) !== 0 || (V.dmg[pid + '|' + s] || 0) !== 0)); if (gone.length) return err.textContent = `Size ${gone.join(', ')} still has stock.`;
    const ord = D.products[pid].sizes.filter(s => !sizes.includes(s) && ((V.reserved[pid + '|' + s] || 0) > 0 || (V.poPend[pid + '|' + s] || 0) > 0)); if (ord.length) return err.textContent = `Size ${ord.join(', ')} is on an open sales / purchase order.`; }
  const sale = {}, buy = {}, mrp = {}, open = [], binS = {};
  $('pSizes').querySelectorAll('tr').forEach(tr => { const s = tr.dataset.s, g = f => tr.querySelector(`[data-f=${f}]`); sale[s] = +(g('sale') || {}).value || 0; mrp[s] = +(g('mrp') || {}).value || 0; const rv = ((g('rack') || {}).value || '').trim(); if (rv) binS[s] = rv; else if (pid && (D.products[pid].binS || {})[s] === '') binS[s] = ''; /* a rack cleared with "Set rack" stays cleared (was: back to the default rack) */ if (g('buy')) buy[s] = +g('buy').value || 0; const o = g('open'); if (o && parseInt(o.value) > 0) open.push({ s, q: parseInt(o.value) }); });
  { const neg = sizes.find(z => sale[z] < 0 || mrp[z] < 0 || (buy[z] || 0) < 0); if (neg) return err.textContent = `Size ${neg}: a price cannot be below 0.`; } /* R274: a negative price is not saved */
  { const bad = sizes.find(z => sale[z] > 1e7 || mrp[z] > 1e7 || (buy[z] || 0) > 1e7); if (bad) return err.textContent = `Size ${bad}: price is too large. Check the number.`; /* P146 */
    const om = sizes.find(z => mrp[z] > 0 && sale[z] > mrp[z]); if (om) return err.textContent = `Size ${om}: sale price is above MRP.`; /* P38 */
    const ob = open.find(o => o.q > 1e6); if (ob) return err.textContent = `Size ${ob.s}: opening stock is too large (max 1000000).`; /* P147 */
    const rk = Object.entries(binS).find(([, v]) => v && !/^[A-Za-z0-9][A-Za-z0-9\- /.]{0,19}$/.test(v)); if (rk) return err.textContent = `Size ${rk[0]}: rack must be max 20 characters, letters / numbers and - / . only.`;
    const lo = sizes.find(z => buy[z] > 0 && sale[z] > 0 && sale[z] < buy[z]); if (lo && !(await confirm2('Sale below buy price', `Size ${lo}: sale price ${inr(sale[lo])} is below the buy price ${inr(buy[lo])}. Save anyway?`, 'Save anyway'))) return; } /* P145 */
  // Start from the saved product, so fields this form does not show (old merged codes, merge history ...) are kept.
  const id = pid || uid('p'), old = D.products[pid] || {}, prod = pid ? strip(old) : {};
  Object.entries(PF).forEach(([el, k]) => prod[k] = $(el).value.trim());
  // T105 / T121: opening stock is not put in the first facility without a word: with more than one facility the user chooses it (also when the saved one was removed or archived)
  { const lc = facAll().find(f => f.toLowerCase() === String(prod.loc || '').trim().toLowerCase()); if (open.length && facList().length > 1 && !(lc && facList().includes(lc))) return err.textContent = 'Choose the storage facility for the opening stock.'; }
  prod.ch = pChV; if (!pid || chOf(old) !== pChV) prod.chAt = srvToday();
  // A new item code: the old SKU codes keep scanning (old labels and marketplace SKUs).
  if (pid && old.code && String(old.code).toLowerCase() !== code.toLowerCase()) { prod.codeHist = [...(old.codeHist || []), { code: old.code, ch: chOf(old), from: old.chAt || old.created || '', to: srvToday(), by: me }]; prod.alias = { ...(old.alias || {}) }; (old.sizes || []).forEach(s => { if (sizes.includes(s)) prod.alias[String(old.code) + '_' + s] = s; }); }
  if (pid) dropSizeData(prod, (old.sizes || []).filter(s => !sizes.includes(s)));
  if (prod.imgUrl && !webImg(prod.imgUrl)) return err.textContent = 'Image link must start with https:// (http links are not shown).';
  Object.assign(prod, { gst: $('pGst').value === '' ? null : +$('pGst').value, reorder: $('pRe').value === '' ? null : Math.max(0, parseInt($('pRe').value) || 0), active: $('pActive').checked, sizes, sale, mrp, binS: Object.fromEntries(Object.entries(binS).filter(([, v]) => v !== $('pBin').value.trim())), skuS: Object.fromEntries(Object.entries(old.skuS || {}).filter(([s]) => sizes.includes(s))), img: safeImg(pImg), created: old.created || srvToday() /* server date, not the device clock */, updated: Date.now() });
  pBusy = true; sb.disabled = true;
  try {
    // the buy price is saved only by users who may see prices (others would be refused by the server)
    await putMany([['products', id, prod]].concat(seeMoney ? [['costs', id, { ...(D.costs[id] && D.costs[id]._at ? { _at: D.costs[id]._at } : {}), buy }]] : [])); // one request
    let oe = '';
    if (open.length) { // opening stock: a normal inward entry (lock date, approval, piece IDs), with its own OPN- numbers
      const d = srvToday(), r = await saveEntry({ type: 'in', lines: open.map(o => ({ code: code + '_' + o.s, pid: id, size: o.s, qty: o.q, loc: facOf(prod.loc), rate: buy[o.s] || '' })), no: nextNo('in', d, 'OPN-'), date: d, party: 'Opening stock', note: 'Opening stock', fac: facOf(prod.loc) }).catch(x => failMsg(x)); // refused / no network: the product is saved, so say so and close (was: an error with the window open, then "code already used")
      if (typeof r === 'string') oe = r; }
    logIt(`${pid ? 'Edited' : 'Added'} product ${code}`); $('pDlg').close(); toast((pid ? 'Product updated' : `Product added · ${sizes.length} ${sizes.length === 1 ? 'SKU' : 'SKUs'}`) + (oe ? ' · opening stock NOT saved: ' + oe : ''));
  } catch (x) { err.textContent = failMsg(x); } finally { pBusy = false; sb.disabled = false; }
};
EXPORTS.catalog = () => ({ title: 'Product Catalog', h: ['Item', 'SKU code', 'Category', 'Color', 'Brand', 'Size', 'HSN', 'GST %', 'Season', 'Fabric', 'Style ID', 'Rack', 'Image Link', 'Active'].concat(seeMoney ? ['Buy price'] : [], ['Sale price', 'MRP', 'Stock']),
  rows: catRows().map(r => [r.name, r.code, r.cat, r.color, r.brand, r.s, r.p.hsn || '', r.p.gst ?? '', r.p.season || '', r.p.fabric || '', r.p.mkt || '', rackOf(r.p, r.s), r.p.imgUrl || '', r.on ? 'Yes' : 'No'].concat(seeMoney ? [r2(r.buy)] : [], [r2(r.sale), r2(r.mrp), r.qty])) });

/* bulk upload: template, Excel/CSV, photos (files or ZIP) matched by item code, image links, create or update */
let bulk = [], bRows = null, bFileName = '', bPics = new Map();
const pick = (row, ...keys) => { for (const k of Object.keys(row)) if (keys.includes(k.toLowerCase().replace(/[^a-z]/g, ''))) { const v = String(row[k] ?? '').trim(); if (v) return v; } return ''; }; /* two columns that mean the same (Qty + Opening Stock): the first filled one is read (was: the first one, even when blank) */
const TPL = ['Item Name', 'Item Code', 'Size', 'Category', 'Color', 'Brand', 'Buy Price', 'Sale Price', 'MRP', 'Opening Stock', 'Facility', 'Rack', 'HSN', 'GST %', 'Season', 'Fabric', 'Style ID', 'Re-order Level', 'Image Link', 'Image File'];
const TPL_HELP = [
  ['Item Name', 'Yes', 'Product name shown everywhere.', 'Kurta set 433'],
  ['Item Code', 'Yes', 'SKU prefix. No spaces and no “_”. The size is added after “_”, so A-433 + XL = A-433_XL.', 'A-433'],
  ['Size', 'Yes', 'One size per row (best: each size can have its own price, stock and rack). Or several sizes in one cell: M,L,XL (same price for all; opening stock is then ignored).', 'XL'],
  ['Category', 'No', 'Product group.', 'KURTA SET'],
  ['Color', 'No', 'Colour name.', 'GREEN'],
  ['Brand', 'No', 'Vendor or brand.', 'ANOUK'],
  ['Buy Price', 'No', 'Purchase rate per piece, without ₹. Seen by admin only.', '1150'],
  ['Sale Price', 'No', 'Selling rate per piece.', '1599'],
  ['MRP', 'No', 'Printed on labels.', '2499'],
  ['Opening Stock', 'No', 'Pieces in hand today for this size. Posted as an “Opening stock” inward entry. New products and new sizes only.', '6'],
  ['Facility', 'No', 'Store / warehouse that holds the opening stock.', 'Pankhudi'],
  ['Rack', 'No', 'Rack or bin number. Shown in the catalog and printed under the barcode and QR.', 'R1-B2'],
  ['HSN', 'No', 'HSN code for GST invoices.', '6204'],
  ['GST %', 'No', 'GST rate. Empty = default from settings.', '5'],
  ['Season', 'No', '', 'Summer 26'],
  ['Fabric', 'No', '', 'Cotton'],
  ['Style ID', 'No', 'Myntra / Ajio / marketplace style id.', '24681357'],
  ['Re-order Level', 'No', 'Low-stock alert level for this product. Empty = default.', '5'],
  ['Image Link', 'No', 'Web link of the photo (https://…). The photo is shown in the app straight from this link. Or add the photo file instead (next column, or name the file with the item code).', 'https://…/a433.jpg'],
  ['Image File', 'No', 'File name of the photo you will choose in step 3 (or inside the ZIP). Leave empty if the photo is named with the item code, e.g. A-433.jpg or A-433_XL.jpg.', 'a433-green.jpg']];
async function downloadTpl() {
  try { await load('xlsx'); } catch (e) { return toast('Could not load the Excel tool.'); }
  const fac = facAll()[0] || 'Godown 1', rows = [TPL,
    ['Kurta set 433', 'A-433', 'M', 'KURTA SET', 'GREEN', 'ANOUK', 1150, 1599, 2499, 6, fac, 'R1-B2', '6204', 5, 'Summer 26', 'Cotton', '', 5, 'https://example.com/photos/a433.jpg', 'A-433.jpg'],
    ['Kurta set 433', 'A-433', 'L', 'KURTA SET', 'GREEN', 'ANOUK', 1150, 1599, 2499, 8, fac, 'R1-B2', '6204', 5, 'Summer 26', 'Cotton', '', 5, '', ''],
    ['Kurta set 433', 'A-433', 'XL', 'KURTA SET', 'GREEN', 'ANOUK', 1150, 1599, 2499, 4, fac, 'R1-B3', '6204', 5, 'Summer 26', 'Cotton', '', 5, '', ''],
    ['Co-ord set 302', 'K-302', 'M,L,XL,XXL', 'CO-ORD SET', 'BLACK', 'KALINI', 1324, 1999, 2999, '', fac, 'R2-B1', '6211', 12, '', 'Rayon', '', '', '', 'k302.png']];
  const ws = XLSX.utils.aoa_to_sheet(rows); ws['!cols'] = TPL.map(h => ({ wch: Math.max(12, h.length + 4) })); ws['!cols'][0].wch = 18; ws['!cols'][18].wch = 36;
  const hs = XLSX.utils.aoa_to_sheet([['Column', 'Required', 'What to write', 'Example'], ...TPL_HELP, [], ['HOW TO IMPORT'],
    ['1', '', 'Delete the sample rows on the Products sheet and type your products. One row per size is best.'],
    ['2', '', 'Product Catalog → Bulk upload → choose this file.'],
    ['3', '', 'Photos (optional): choose the photo files, or one ZIP of photos. Name each photo with the item code (A-433.jpg) or write its file name in “Image File”.'],
    ['4', '', 'Tick “Update products that already exist” to change prices, rack, photos or details of products you already have. Stock is never changed by an update.'],
    ['5', '', 'Check the preview and press Import.'], [],
    ['YOUR LISTS (copy exactly)'], ['Facilities', '', V.fac.join(', ') || '—'], ['Categories', '', V.cats.join(', ') || '—'], ['Brands', '', V.brands.join(', ') || '—']]);
  hs['!cols'] = [{ wch: 16 }, { wch: 10 }, { wch: 90 }, { wch: 26 }];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Products'); XLSX.utils.book_append_sheet(wb, hs, 'How to fill');
  await save('product-import-template.xlsx', XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
}
/* photo → small JPEG data URL (same size as the product form) */
function toThumb(blob) { return new Promise((ok, no) => { const img = new Image(), u = URL.createObjectURL(blob); img.onload = () => {
  const W = 96, H = 112, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), sc = Math.max(W / img.width, H / img.height);
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(img, (W - img.width * sc) / 2, (H - img.height * sc) / 2, img.width * sc, img.height * sc); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', .72)); };
  img.onerror = () => { URL.revokeObjectURL(u); no(new Error('bad image')); }; img.src = u; }); }
const picKey = n => String(n).split(/[\\/]/).pop().toLowerCase();
const picBase = n => picKey(n).replace(/\.[a-z0-9]+$/, '');
// one preview link per photo (a new link on every redraw kept every photo in memory)
const picUrls = new Map(), picUrl = b => { let u = picUrls.get(b); if (!u) picUrls.set(b, u = URL.createObjectURL(b)); return u; }; const picRelease = () => { picUrls.forEach(u => URL.revokeObjectURL(u)); picUrls.clear(); }; /* photo previews: freed when the bulk dialog opens again */
function picFor(g) { if (!bPics.size) return null; const c = g.code.toLowerCase();
  if (g.imgFile) { const k = picKey(g.imgFile); if (bPics.has(k)) return bPics.get(k); for (const [n, b] of bPics) if (picBase(n) === picBase(k)) return b; }
  for (const [n, b] of bPics) { const s = picBase(n); if (s === c || s.startsWith(c + '_') || s.startsWith(c + ' ') || s.startsWith(c + '-front') || s.startsWith(c + '(')) return b; }
  return null; }
/* Unicommerce item-type export (also Myntra / Flipkart SKUs that come through it) → template rows.
   SKU A-481_M / S-5_344-M → item code A-481 / S-5-344, size M; the real SKU is kept so barcodes and orders still match. */
const numS = v => String(v ?? '').replace(/[,₹%\s]|Rs\.?|INR/gi, '');
const MK_SIZE = /^(XXS|XS|S|M|L|XL|XXL|XXXL|[2-9]XL|FS|FREE|FREESIZE|\d{2})$/i;
function fromMarket(rows) {
  if (!rows.length) return null;
  const keys = [...new Set(rows.slice(0, 5).flatMap(r => Object.keys(r)))].map(k => k.toLowerCase().replace(/[^a-z]/g, '')); /* R248: headers from the first rows, not only row 1 */
  if (keys.includes('itemcode') || !['skucode', 'sellersku', 'sellerskuid', 'sku'].some(k => keys.includes(k))) return null;
  const src = keys.includes('skutype') || keys.includes('batchgroup') ? 'Unicommerce' : keys.includes('fsn') || keys.includes('listingid') ? 'Flipkart' : keys.includes('styleid') ? 'Myntra' : 'Marketplace';
  const cap = s => String(s || '').toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
  let skipped = 0; const out = [];
  rows.forEach(r => {
    const sku = pick(r, 'skucode', 'sellersku', 'sellerskuid', 'sku'); if (!sku) return;
    let size = pick(r, 'size', 'brandsize', 'standardsize').toUpperCase().replace(/\s+/g, ''); if (!MK_SIZE.test(size)) size = '';
    const m = sku.match(/^(.+?)[_\-]([A-Za-z0-9]+)$/);
    if (!size && m && MK_SIZE.test(m[2])) size = m[2].toUpperCase();
    if (!size) { skipped++; return; }
    let base = sku; const sizeRe = size.split('').map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s_-]*'); const sfx = new RegExp('[_\\-\\s]' + sizeRe + '$', 'i'); /* R248: “FREE SIZE” matches FREESIZE too */ if (sfx.test(sku)) base = sku.replace(sfx, '');
    const code = base.replace(/[_\s]+/g, '-');
    const nm = pick(r, 'itemname', 'productname', 'name', 'title'), plain = !/\d/.test(nm) && nm.split(/\s+/).length <= 4 && nm.toLowerCase() !== 'default';
    let cat = pick(r, 'category', 'articletype', 'producttype'); if (cat.toLowerCase() === 'default') cat = '';
    if (!cat) cat = plain && nm ? nm : /co-?ord/i.test(nm) ? 'CO-ORD SET' : /tunic/i.test(nm) ? 'TUNIC' : /kurta/i.test(nm) ? 'KURTA SET' : /scarf|stole|dupatta$/i.test(nm) ? 'SCARF' : '';
    const name = !nm || /^\d+$/.test(nm) || nm.toLowerCase() === 'default' ? `${cap(cat || 'Item')} ${code}` : plain ? `${cap(nm)} ${code}` : nm;
    const page = pick(r, 'pageurl', 'producturl'), sid = pick(r, 'styleid') || ((page.match(/myntra\.com\/(?:.*\/)?(\d{5,})/) || [])[1] || '');
    const img = pick(r, 'image', 'imageurl', 'imagelink', 'mainimage', 'image1');
    out.push({ 'Item Name': name, 'Item Code': code, Size: size, SKU: sku, Category: cat.toUpperCase(), Color: cap(pick(r, 'color', 'colour', 'basecolour')),
      Brand: pick(r, 'brand').toUpperCase(), 'Buy Price': numS(pick(r, 'costprice', 'cost')), MRP: numS(pick(r, 'mrp')), 'Sale Price': numS(pick(r, 'sellingprice', 'saleprice', 'sp')), HSN: pick(r, 'hsncode', 'hsn'),
      'Style ID': sid, 'Image Link': /^https:\/\/\S+$/i.test(img) ? img : '' });
  });
  return { rows: out, src, skipped };
}
function parseBulk(rows) {
  const G = {}, errs = [], warns = [];
  const canonFac = s => (V.fac || []).find(f => f.toLowerCase() === String(s || '').trim().toLowerCase()) || String(s || '').trim(); // R223: the saved spelling of a facility
  rows.forEach((r, i) => { const code = pick(r, 'itemcode', 'code', 'skuprefix'), name = pick(r, 'itemname', 'name', 'item') || code; if (!code && !name) return;
    let sizes = pick(r, 'size', 'sizes', 'sizevariants').split(/[,|]/).map(s => s.trim()).filter(Boolean); // "S/M" or "L/XL" is one size: only , and | separate sizes (was: / too, which made two sizes and dropped the opening stock)
    if (!code || !sizes.length) return errs.push(`Row ${i + 2}: item code and size are needed.`);
    { const neg = [['buyprice', 'buyrate', 'cost'], ['saleprice', 'sellingprice'], ['mrp']].map(k => [k[0], numS(pick(r, ...k))]).find(([, v]) => v !== '' && !isNaN(+v) && +v < 0); if (neg) return errs.push(`Row ${i + 2}: a price cannot be negative (${neg[0]}).`); } // was: accepted
    { const gv = numS(pick(r, 'gst', 'gstrate')); if (gv !== '' && ![0, 0.1, 0.25, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40].includes(+gv)) return errs.push(`Row ${i + 2}: GST “${gv}” must be a GST slab: 0, 0.1, 0.25, 1.5, 3, 5, 6, 7.5, 12, 18, 28 or 40.`); } // F01-006: the same slab list as the product form (40 is a slab too)
    { const rv = numS(pick(r, 'reorderlevel', 'reorder', 'minstock')); if (rv !== '' && !/^\d+$/.test(rv)) return errs.push(`Row ${i + 2}: re-order level “${rv}” must be a whole number, 0 or more.`); } // F07-008: was read with parseInt (5.5 saved as 5, abc as 0)
    if (/[_\s]/.test(code)) return errs.push(`Row ${i + 2}: item code “${code}” has a space or “_”.`);
    { const lc = String(pick(r, 'facility', 'location', 'storagefacility') || '').trim(); if (lc && !myFacList().some(f => f.toLowerCase() === lc.toLowerCase())) return errs.push(`Row ${i + 2}: facility “${lc}” is not in your facility list.`); } // was: stock went to the first facility without a word
    { const lc = String(pick(r, 'facility', 'location', 'storagefacility') || '').trim(); if (!lc && facList().length > 1 && parseInt(numS(pick(r, 'openingstock', 'opening', 'qty'))) > 0 && !(V.styleBy[code.toLowerCase()] && facList().includes((V.styleBy[code.toLowerCase()] || {}).loc))) warns.push(`Row ${i + 2}: no facility is given, so the opening stock goes to ${facList()[0]}. Fill the Facility column to choose another.`); } // T105 / T121: said, not silent
    if (sizes.length > 1 && parseInt(numS(pick(r, 'openingstock', 'opening', 'qty'))) > 0) warns.push(`Row ${i + 2}: opening stock is not added on a row with several sizes. Put one size on each row to add it.`); // was: dropped without a word
    // EON-F07-001: the facility of a product is one for all its sizes: a later size row that names another facility is refused (was: ignored)
    { const lcRow = canonFac(pick(r, 'facility', 'location', 'storagefacility')); if (lcRow && G[code.toLowerCase()] && G[code.toLowerCase()].loc && G[code.toLowerCase()].row !== i + 2 && G[code.toLowerCase()].loc !== lcRow) return errs.push(`Row ${i + 2}: ${code} is on facility ${G[code.toLowerCase()].loc} (row ${G[code.toLowerCase()].row}). All sizes of one item go to one facility: use the same facility on every row.`); }
    // EON-F07-002: opening stock is a whole number, 0 or more: anything else is an error row, not dropped without a word
    { const ov = numS(pick(r, 'openingstock', 'opening', 'qty')); if (ov !== '' && !/^\d+$/.test(ov)) return errs.push(`Row ${i + 2}: opening stock must be a whole number (0 or more), not “${pick(r, 'openingstock', 'opening', 'qty')}”.`); }
    const key = code.toLowerCase(), link = pick(r, 'imagelink', 'imageurl', 'image', 'photolink', 'photourl', 'photo', 'img');
    const g = G[key] = G[key] || { name, code, cat: pick(r, 'category'), color: pick(r, 'color', 'colour'), brand: pick(r, 'brand', 'vendor', 'vendorbrand'), loc: canonFac(pick(r, 'facility', 'location', 'storagefacility')),
      hsn: pick(r, 'hsn', 'hsncode'), gst: numS(pick(r, 'gst', 'gstrate')) === '' ? null : +numS(pick(r, 'gst', 'gstrate')), season: pick(r, 'season'), fabric: pick(r, 'fabric'), mkt: pick(r, 'styleid', 'mktstyleid', 'marketplacestyleid'), bin: pick(r, 'rack', 'bin', 'rackbin'),
      reorder: pick(r, 'reorderlevel', 'reorder', 'minstock') === '' ? null : Math.max(0, parseInt(pick(r, 'reorderlevel', 'reorder', 'minstock')) || 0),
      imgUrl: '', imgFile: pick(r, 'imagefile', 'photofile', 'imagename', 'filename'), sizes: [], buy: {}, sale: {}, mrp: {}, open: {}, binS: {}, rk: {}, skuS: {}, row: i + 2 };
    { const fill = (f, v) => { if ((g[f] === '' || g[f] == null || (Array.isArray(g[f]) && !g[f].length)) && v) g[f] = v; }; /* R247: a later row fills blanks, the first row's values stay */ fill('cat', pick(r, 'category')); fill('color', pick(r, 'color', 'colour')); fill('brand', pick(r, 'brand', 'vendor', 'vendorbrand')); fill('hsn', pick(r, 'hsn', 'hsncode')); fill('season', pick(r, 'season')); fill('fabric', pick(r, 'fabric')); fill('mkt', pick(r, 'styleid', 'mktstyleid', 'marketplacestyleid')); if (g.gst == null && numS(pick(r, 'gst', 'gstrate')) !== '') g.gst = +numS(pick(r, 'gst', 'gstrate')); }
    if (!g.loc && canonFac(pick(r, 'facility', 'location', 'storagefacility'))) g.loc = canonFac(pick(r, 'facility', 'location', 'storagefacility')); // EON-F07-001: a later row can give the facility
    sizes = sizes.map(s => g.sizes.find(x => x.toLowerCase() === s.toLowerCase()) || s).filter((s, n, a) => a.findIndex(x => x.toLowerCase() === s.toLowerCase()) === n); // "m" after "M" is the same size (the server refuses a size listed twice)
    if (/^https:\/\/\S+$/i.test(link) && !g.imgUrl) g.imgUrl = link; else if (/^http:\/\//i.test(link) && !g.imgUrl) warns.push(`Row ${i + 2}: the photo link is http://, not https://. It was not imported: use the https:// link.`); // was: silently rewritten to https
    if (!g.imgFile) g.imgFile = pick(r, 'imagefile', 'photofile', 'imagename', 'filename');
    // "₹1,150", "1,150", "Rs. 1150" all read as 1150; a price that still is not a number is reported
    const nb = k => { const v = numS(pick(r, ...k)); if (v !== '' && isNaN(+v)) errs.push(`Row ${i + 2}: “${pick(r, ...k)}” is not a price.`); return +v || 0; };
    const b = nb(['buyprice', 'buyrate', 'cost']), sp = nb(['saleprice', 'sellingprice']), m = nb(['mrp']), op = numS(pick(r, 'openingstock', 'opening', 'qty')), rk = pick(r, 'rack', 'bin', 'rackbin');
    const msku = sizes.length === 1 ? pick(r, 'sku', 'skucode', 'sellersku', 'marketplacesku') : ''; if (msku && msku.toLowerCase() !== (code + '_' + sizes[0]).toLowerCase()) g.skuS[sizes[0]] = msku;
    sizes.forEach(s => { if (!g.sizes.includes(s)) g.sizes.push(s); if (b) g.buy[s] = b; if (sp) g.sale[s] = sp; if (m) g.mrp[s] = m; if (rk) g.rk[s] = rk; if (rk && rk !== g.bin) g.binS[s] = rk; if (sizes.length === 1 && parseInt(op) > 0) { if (g.open[s]) warns.push(`Row ${i + 2}: size ${s} of ${code} is listed twice with opening stock. Both quantities are added: check the file.`); g.open[s] = (g.open[s] || 0) + parseInt(op); } }); });
  return { groups: Object.values(G), errs, warns };
}
// A size typed in another case ("xl" for the saved "XL") is that size: use the saved spelling (was: added as a second size, and the server stopped the whole batch).
function sizeCase(g, have) { const m = {}; (g.sizes || []).forEach(s => { const z = have.find(x => String(x).toLowerCase() === String(s).toLowerCase()); if (z && z !== s) m[s] = z; }); if (!Object.keys(m).length) return g;
  const mv = o => { const n = {}; Object.entries(o || {}).forEach(([s, v]) => { n[m[s] || s] = v; }); return n; };
  return { ...g, sizes: g.sizes.map(s => m[s] || s).filter((s, n, a) => a.indexOf(s) === n), buy: mv(g.buy), sale: mv(g.sale), mrp: mv(g.mrp), open: mv(g.open), binS: mv(g.binS), rk: mv(g.rk), skuS: mv(g.skuS) }; }
function planBulk() {
  const upd = $('bUpd').checked, byCode = new Map(V.prods.map(p => [String(p.code).toLowerCase(), p])), errs = [];
  let groups = [], warns = [];
  if (bRows) { const r = parseBulk(bRows); groups = r.groups; errs.push(...r.errs); warns = r.warns; }
  else if (bPics.size) groups = V.prods.map(p => ({ code: p.code, name: p.name, sizes: [], photoOnly: true })).filter(g => picFor(g));
  bulk = groups.map(g => { const ex = byCode.get(g.code.toLowerCase()); if (ex && !g.photoOnly) g = sizeCase(g, ex.sizes || []); return { ...g, pic: picFor(g), ex, act: ex ? (upd || g.photoOnly ? 'update' : 'skip') : 'new' }; });
  const nNew = bulk.filter(g => g.act === 'new').length, nUp = bulk.filter(g => g.act === 'update').length, nSkip = bulk.filter(g => g.act === 'skip').length, nPic = bulk.filter(g => g.pic && g.act !== 'skip').length;
  $('bTxt').textContent = !bRows && !bPics.size ? '' : !bulk.length ? (bRows ? 'No products found in this file. Use the template columns.' : 'No photo name matches an item code. Name photos like A-433.jpg.') :
    [nNew && `${nNew} new product${nNew > 1 ? 's' : ''} (${bulk.filter(g => g.act === 'new').reduce((a, g) => a + g.sizes.length, 0)} SKUs)`, nUp && `${nUp} to update`, nSkip && `${nSkip} already exist (tick “Update” to change them)`, bPics.size && `${nPic} of ${bPics.size} photos matched`].filter(Boolean).join(' · ');
  $('bPrev').innerHTML = bulk.slice(0, 60).map(g => `<tr class="${g.act === 'skip' ? 'dim' : ''}"><td>${g.pic ? `<img class="th s" src="${picUrl(g.pic)}" alt="">` : g.ex ? thumb(g.ex, 's') : '<span class="th s">—</span>'}</td><td><b>${esc(g.name || '')}</b>${g.imgUrl ? `<small class="small">🔗 link</small>` : ''}</td><td class="code">${esc(g.code)}</td><td>${esc((g.sizes || []).join(', ') || (g.photoOnly ? 'photo only' : ''))}</td><td>${esc(g.bin || '')}</td><td><span class="chip ${g.act === 'new' ? 'ch-in' : g.act === 'update' ? 'ch-cin' : ''}">${{ new: 'New', update: 'Update', skip: 'Exists · skip' }[g.act]}</span></td></tr>`).join('') + (bulk.length > 60 ? `<tr><td colspan="6" class="note">and ${bulk.length - 60} more</td></tr>` : '');
  $('bHead').hidden = !bulk.length;
  $('bErr').textContent = [errs.length ? `${errs.length} row(s) skipped: ` + errs.slice(0, 4).join(' ') : '', warns.length ? warns.slice(0, 4).join(' ') : ''].filter(Boolean).join(' ');
  const go = bulk.filter(g => g.act !== 'skip').length; $('bGo').disabled = !go; $('bGo').textContent = go ? `Import ${go} product${go > 1 ? 's' : ''}` : 'Import';
}
function openBulk() { $('bNoPrice').hidden = seeMoney; picRelease(); bRows = null; bFileName = ''; bPics = new Map(); $('bFileN').textContent = ''; $('bPhN').textContent = ''; $('bUpd').checked = false; bulk = []; planBulk(); $('bDlg').showModal(); }
$('catTpl').onclick = downloadTpl; $('bTpl').onclick = downloadTpl;
$('catBulk').onclick = openBulk;
$('catUni').onclick = () => { openBulk(); $('bUpd').checked = V.prods.length > 0; planBulk(); $('catFile').click(); }; $('bPick').onclick = () => $('catFile').click(); $('bPhotos').onclick = () => $('bImgs').click();
$('bUpd').onchange = planBulk;
$('catFile').onchange = async () => {
  const f = $('catFile').files[0]; $('catFile').value = ''; if (!f) return; if (!$('bDlg').open) openBulk();
  try { await load('xlsx'); } catch (e) { return toast('Could not load the Excel tool.'); }
  try { const wb = XLSX.read(await f.arrayBuffer()); const sh = wb.SheetNames.find(n => /product/i.test(n)) || wb.SheetNames[0]; bRows = XLSX.utils.sheet_to_json(wb.Sheets[sh], { defval: '' }); bFileName = f.name; const mk = fromMarket(bRows); if (mk) bRows = mk.rows;
    $('bFileN').textContent = `✓ ${f.name} · ${bRows.length} ${bRows.length === 1 ? 'row' : 'rows'}` + (mk ? ` · ${mk.src} file: columns matched automatically` + (mk.skipped ? ` (${mk.skipped} rows without size skipped)` : '') : ''); }
  catch (e) { bRows = null; $('bFileN').textContent = ''; return toast('Could not read this file.'); }
  planBulk(); };
$('bImgs').onchange = async () => {
  const fs = [...$('bImgs').files]; $('bImgs').value = ''; if (!fs.length) return; $('bPhN').textContent = 'Reading photos…';
  for (const f of fs) {
    if (/\.zip$/i.test(f.name) || f.type === 'application/zip') { try { await load('zip'); const z = await JSZip.loadAsync(f);
        for (const e of Object.values(z.files)) if (!e.dir && /\.(jpe?g|png|webp|gif)$/i.test(e.name) && !/(^|\/)(__macosx|\.)/i.test(e.name)) bPics.set(picKey(e.name), await e.async('blob')); } catch (x) { toast('Could not open ' + f.name); } }
    else if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|gif)$/i.test(f.name)) bPics.set(picKey(f.name), f); }
  $('bPhN').textContent = `✓ ${bPics.size} photo${bPics.size === 1 ? '' : 's'}`; planBulk(); };
$('bCancel').onclick = () => $('bDlg').close();
$('bGo').onclick = async () => { let n = 0, dupSkip = 0, lastOk = ''; /* F07-003: the last item code saved, named when the import stops */ const todo = bulk.filter(g => g.act !== 'skip'), d = srvToday(), usedNo = new Set();
  // rights are checked before anything is sent (was: the server refused a whole part of up to 40 products)
  if (todo.some(g => g.act === 'new') && !canS('catalog', 'a')) return $('bErr').textContent = 'You do not have permission to add products.';
  if (todo.some(g => g.act === 'update') && !canS('catalog', 'e')) return $('bErr').textContent = 'Changing products that already exist needs the Products: Edit right. Untick “Update”, or ask the admin.';
  if (!canS('in', 'a') && todo.some(g => !g.photoOnly && Object.keys(g.open || {}).some(z => g.act === 'new' || !(g.ex.sizes || []).includes(z)))) return $('bErr').textContent = 'This file has opening stock, which needs the Inward: Add right. Empty the Opening Stock column, or ask the admin.';
  $('bGo').disabled = true;
  const opnNo = () => { const no = nextNo('in', d, 'OPN-', usedNo); usedNo.add(no); return no; };
  // Many products go in one request (up to 200 records each), not one request per product.
  try { for (let c = 0; c < todo.length; c += 40) {
      const part = todo.slice(c, c + 40), grps = [], opn = []; // one group per product: the product, its prices and its opening stock
      for (const g of part) { const ops = []; grps.push(ops); let img = ''; if (g.pic) img = await toThumb(g.pic).catch(() => '');
        const { buy, open, ex, act, pic, row, imgFile, photoOnly, rk, ...rest } = g;
        if (!seeMoney) { rest.sale = {}; rest.mrp = {}; } // only users who see prices set them (the server enforces it)
        if (act === 'new') { const id = uid('p');
          if (V.styleBy[String(rest.code).trim().toLowerCase()]) { dupSkip++; n++; continue; } // added meanwhile (other tab / device)
          ops.push(['products', id, { ...rest, binS: rest.binS || {}, active: true, img, created: d, updated: Date.now() }]);
          if (seeMoney) ops.push(['costs', id, { buy }]);
          const lines = Object.entries(open).map(([size, qty]) => ({ pid: id, size, qty, loc: facOf(rest.loc) }));
          if (lines.length) opn.push([lines, lines.map(l => buy[l.size] || 0), ops]);
        } else { const p = strip(ex), np = { ...p, updated: Date.now() };
          if (!photoOnly) { ['name', 'cat', 'color', 'brand', 'loc', 'hsn', 'season', 'fabric', 'mkt', 'imgUrl'].forEach(k => { if (rest[k]) np[k] = rest[k]; }); if (rest.gst != null && !isNaN(rest.gst)) np.gst = rest.gst; if (rest.reorder != null) np.reorder = rest.reorder;
            np.sizes = [...p.sizes, ...rest.sizes.filter(s => !p.sizes.includes(s))]; if (seeMoney) { np.sale = { ...(p.sale || {}), ...rest.sale }; np.mrp = { ...(p.mrp || {}), ...rest.mrp }; } /* R222: selling price and MRP need money rights */ if (Object.keys(rest.skuS || {}).length) np.skuS = { ...(p.skuS || {}), ...rest.skuS }; np.binS = { ...(p.binS || {}) }; if (!np.bin && rest.bin) np.bin = rest.bin; Object.entries(rk || {}).forEach(([sz, v]) => { if (v === np.bin) delete np.binS[sz]; else np.binS[sz] = v; });
            if (Object.keys(buy).length && seeMoney) ops.push(['costs', ex.id, { ...(D.costs[ex.id] ? strip(D.costs[ex.id]) : {}), buy: { ...buyMap(ex.id), ...buy } }]);
            const newS = Object.entries(open).filter(([s]) => !p.sizes.includes(s));
            if (newS.length) { const lines = newS.map(([size, qty]) => ({ pid: ex.id, size, qty, loc: facOf(np.loc) })); opn.push([lines, lines.map(l => buy[l.size] || buyOf(ex.id, l.size) || 0), ops]); } }
          if (img) np.img = img;
          ops.push(['products', ex.id, np]); }
        n++; }
      // opening stock of this part: piece IDs in one go, OPN- numbers counted here (the list is not saved yet)
      if (opn.length) { await pcFill(opn.flatMap(x => x[0]));
        opn.forEach(([lines, rates, ops]) => { const tid = uid('t'); ops.push(['txns', tid, { type: 'in', status: SET().approval && !admin ? 'pending' : 'ok', no: opnNo(), date: d, party: 'Opening stock', ref: 'Bulk upload', note: '', lines, by: me, op: opNow() ? sess.id : null, at: Date.now() }]);
          if (seeMoney) ops.push(['txnprice', tid, { rates, extra: 0 }]); }); }
      const ops = grps.flat();
      try { await putMany(ops); part.forEach((g, i) => { if (grps[i].length) lastOk = String(g.code || ''); }); }
      catch (x) { if (/duplicate_code/.test(String(x && x.message || x)) && grps.length > 1) { for (let i = 0; i < grps.length; i++) { const o = grps[i]; if (!o.length) continue; try { await putMany(o); lastOk = String(part[i].code || ''); } catch (y) { if (/duplicate_code/.test(String(y && y.message || y))) dupSkip++; else { n -= part.length - i; /* the groups from this one on are not saved */ throw y; } } } } else { n -= part.length; throw x; } }
      $('bTxt').textContent = `Importing… ${n} of ${todo.length}`; }
    logIt(`Bulk import: ${n} products${bFileName ? ' from ' + bFileName : ''}`); $('bDlg').close(); toast(`${n - dupSkip} ${n - dupSkip === 1 ? 'product' : 'products'} imported` + (dupSkip ? ` · ${dupSkip} skipped: item code already exists` : ''));
  } catch (e) { $('bErr').textContent = `${n} done, then stopped: ` + failMsg(e) + (lastOk ? ` Last item saved: ${lastOk}. Re-run the same file to finish: new items already saved are skipped.` : ''); $('bGo').disabled = false; } };
$('wipe').onclick = async () => { if (!(await confirm2('Delete ALL data?', 'Every product, price, challan, order, piece ID, bill photo, payment, store record and EDP report with its photos will be removed for everyone. Download a backup first (Admin Panel). This cannot be undone.', 'Delete everything'))) return;
  // in big batches (200 per request), piece IDs and bill photos too
  window.cfBulk = true;
  try { if (window.cfLoadLogs) await window.cfLoadLogs(); /* R182: the activity log is read before it is wiped (it was empty if not opened) */
    const ops = []; for (const col of ['txnprice', 'txns', 'costs', 'products', 'po', 'so', 'pay', 'tags', 'inv', 'store', 'storemv', 'repack', 'returns', 'edp', 'log']) Object.keys(D[col] || {}).forEach(id => ops.push([col, id, null]));
    Object.values(D.txns).forEach(t => { if (t.att) ops.push(['att', t.id, null]); });
    Object.entries(D.edp || {}).forEach(([k, d]) => (d && Array.isArray(d.photos) ? d.photos : []).forEach(n => ops.push(['att', 'edp-' + k + '-' + n, null]))); /* R182: EDP report photos too */
    for (let i = 0; i < ops.length; i += 400) { await putMany(ops.slice(i, i + 400)); toast(`Deleting… ${Math.min(i + 400, ops.length)} of ${ops.length}`); }
    logIt('Deleted all data'); toast('All data deleted'); } catch (e) { toast(failMsg(e)); } finally { window.cfBulk = false; } };

/* ---------- ledger and SKU history ---------- */
function ledRows() {
  const q = srchNorm($('ledQ').value), qw = q.split(' ').filter(Boolean), f = $('ledFac').value, r = [];
  V.skus.forEach(o => [...myFacList(), DMG].forEach(l => { const k = o.k + '|' + l, i = V.tin[k] || 0, x = V.tout[k] || 0; if (!i && !x) return; if (f && l !== f) return;
    const bal = i - x, buy = unitCost(o.pid, o.s); r.push({ ...o, name: o.p.name, loc: l, tin: i, tout: x, bal, buy, val: l === DMG ? 0 : Math.max(0, bal) * buy }); }));
  // SKUs deleted from the catalog keep their movements here, so the totals still match the Inward / Outward registers (was: the rows were lost)
  { const known = new Set(V.skus.map(o => o.k)), locs = [...myFacList(), DMG];
    new Set([...Object.keys(V.tin), ...Object.keys(V.tout)]).forEach(kl => { const [pid, s, ...lp] = kl.split('|'), l = lp.join('|'), k = pid + '|' + s; if (known.has(k) || !locs.includes(l) || (f && l !== f)) return;
      const i = V.tin[kl] || 0, x = V.tout[kl] || 0; if (!i && !x) return; const p = D.products[pid] || { name: '(deleted)', code: '?' }, bal = i - x, buy = unitCost(pid, s);
      r.push({ k, pid, s, p, code: skuCode(p, s), on: false, name: p.name + (D.products[pid] ? ' (deleted size)' : ''), loc: l, tin: i, tout: x, bal, buy, val: l === DMG ? 0 : Math.max(0, bal) * buy }); }); }
  return r.filter(x => !q || srchHit(srchNorm(x.code + ' ' + x.name + ' ' + (x.p.cat || '') + ' ' + x.s), q, qw));
}
VIEWS.ledger = () => {
  fillSel('ledFac', [...myFacList(), DMG], 'All Facilities');
  const rows = ledRows(), s = $('ledSort').value;
  const ti = rows.reduce((a, r) => a + r.tin, 0), to = rows.reduce((a, r) => a + r.tout, 0), cu = rows.filter(r => r.loc !== DMG).reduce((a, r) => a + r.bal, 0) /* the sum of the rows, negative balances too (was: counted as 0) */, cv = rows.reduce((a, r) => a + r.val, 0);
  $('ledSub').innerHTML = `<div class="kpi card"><div><small>SKU LEDGER ACCOUNTS</small><b>${num(rows.length)}</b><span>${esc($('ledFac').value || 'All Facilities')}</span></div></div><div class="kpi card c-grn"><div><small>TOTAL INWARD</small><b>+${num(ti)}</b><span>Receipts, returns, transfers in</span></div></div><div class="kpi card"><div><small>TOTAL OUTWARD</small><b>${num(to)}</b><span>Dispatch, returns, transfers, SKU changes out</span></div></div>${seeMoney ? `<div class="kpi card c-blu"><div><small>CLOSING VALUATION</small><b>${inr(cv)}</b><span>${num(cu)} closing units · ${{ last: 'last rate', wavg: 'weighted avg', fifo: 'FIFO' }[valMethod()]}</span></div></div>` : `<div class="kpi card c-blu"><div><small>CLOSING UNITS</small><b>${num(cu)}</b><span>All listed SKUs</span></div></div>`}`;
  $('ledNote').textContent = `Inward, Outward, Closing Balance${seeMoney ? ' & Cost Valuation' : ''} (${num(rows.length)} accounts). Click a row for date-wise history.`;
  const sf = { valD: (a, b) => b.val - a.val, valA: (a, b) => a.val - b.val, balD: (a, b) => b.bal - a.bal, outD: (a, b) => b.tout - a.tout, inD: (a, b) => b.tin - a.tin, code: (a, b) => cmp(a.code, b.code) }[s];
  table('tLed', [
    { l: 'SKU code', h: r => `<b>${esc(r.code)}</b>` }, { l: 'Item name', h: r => `<div class="it">${thumb(r.p, 's')}${esc(r.name)}</div>` }, { k: 'loc', l: 'Facility', h: r => r.loc === DMG ? `<span class="neg">${DMG}</span>` : esc(r.loc) },
    { l: 'Total in', n: 1, h: r => `<span class="pos">+${num(r.tin)}</span>`, f: rs => num(rs.reduce((a, r) => a + r.tin, 0)) }, { l: 'Total out', n: 1, h: r => num(r.tout), f: rs => num(rs.reduce((a, r) => a + r.tout, 0)) },
    { l: 'Closing balance', n: 1, h: r => `<b class="val">${num(r.bal)}</b>`, f: rs => `<b>${num(rs.filter(r => r.loc !== DMG).reduce((a, r) => a + r.bal, 0))}</b>${rs.some(r => r.loc === DMG) ? '<small class="small">sellable, without Damaged</small>' : ''}` }, { l: 'Unit cost', n: 1, show: seeMoney, h: r => inr(r.buy) }, { l: 'Valuation', n: 1, show: seeMoney, h: r => `<b class="prof">${inr0(r.val)}</b>`, f: rs => `<b>${inr0(rs.reduce((a, r) => a + r.val, 0))}</b>` }
  ], rows.sort(sf), { attr: r => `class="click" data-h="${esc(r.k)}|${esc(r.loc)}"`, foot: true, empty: $('ledQ').value.trim() ? 'No SKU matches your search.' : 'No stock movements yet.' });
};
const ledDraw = srchDebounce(() => { LIM.tLed = 100; renderTab(); }); ['ledQ', 'ledFac', 'ledSort'].forEach(i => $(i).addEventListener('input', ledDraw));
$('tLed').addEventListener('click', e => { const tr = e.target.closest('tr[data-h]'); if (!tr) return; const [p, s, ...l] = tr.dataset.h.split('|'); openHist(p, s, l.join('|')); });
EXPORTS.ledger = () => ({ title: 'Item-Wise SKU Stock Ledger', h: ['SKU code', 'Item', 'Facility', 'Total in', 'Total out', 'Closing'].concat(seeMoney ? ['Unit cost', 'Valuation'] : []),
  rows: ledRows().map(r => [r.code, r.name, r.loc, r.tin, r.tout, r.bal].concat(seeMoney ? [r2(r.buy), r2(r.val)] : [])) });
let H = {};
function histRows() {
  let bal = 0; const r = [], all = $('hAll').checked;
  V.txns.forEach(t => { if (!live(t)) return; const rates = t.type === 'in' || t.type === 'pret' ? lineRates(t) : null; (t.lines || []).forEach((l, i) => { const mine = l.pid === H.pid && l.size === H.s, into = t.type === 'conv' && l.tpid === H.pid && l.tsize === H.s; if (!mine && !into) return;
    eff(t, l).forEach(([loc, q, sk]) => { if (sk ? !into : !mine) return; if (!all && loc !== H.loc) return; /* R245: all facilities includes Damaged */ if (myFacs && loc !== DMG && !myFacs.includes(loc)) return; /* limited staff: their facilities only, as in the ledger list */ bal += q; r.push({ t, l, loc, q, bal, rate: rates ? rates[i] || 0 : +l.rate || 0 }); }); }); });
  return r;
}
function openHist(p, s, loc) { if (!D.products[p]) return toast('This SKU was deleted from the catalog. Its challans are in Inward / Outward.'); H = { pid: p, s, loc: loc || '' }; $('hAll').checked = !loc; drawHist(); if (!$('hDlg').open) $('hDlg').showModal(); }
function drawHist() {
  const p = D.products[H.pid]; if (!p) return; const rows = histRows(), k = H.pid + '|' + H.s;
  $('hHead').innerHTML = `<div class="it">${thumb(p)}<div><h2>${esc(skuCode(p, H.s))} · Stock ledger ${chBadge(p)}</h2>${(p.codeHist || []).length ? `<p class="note">Old codes: ${p.codeHist.map(h => `<b class="mono">${esc(h.code)}_${esc(H.s)}</b> (${esc(CH[h.ch] || '')}${h.from ? ', ' + fD(h.from) : ''} → ${fD(h.to)}${h.by ? ', by ' + esc(nameOf(h.by)) : ''})`).join(' · ')}</p>` : ''}<p class="note">${esc(p.name)} · ${esc(p.brand || '')} · Size ${esc(H.s)} · ${$('hAll').checked ? (myFacs ? 'My facilities' : 'All sellable facilities') : esc(H.loc)} · Balance <b>${num(rows.length ? rows[rows.length - 1].bal : 0)}</b>${V.reserved[k] ? ` · Reserved <b>${num(V.reserved[k])}</b>` : ''}${V.dmg[k] ? ` · Damaged <b>${num(V.dmg[k])}</b>` : ''}${seeMoney ? ` · Unit cost <b>${inr(unitCost(H.pid, H.s))}</b>` : ''}</p></div></div>`;
  const tb = $('tHist'); tb.tHead.innerHTML = `<tr><th>Date & time</th><th>Type</th><th>Challan</th><th>Party</th><th>Facility</th><th class="n">In</th><th class="n">Out</th><th class="n">Balance</th>${seeMoney ? '<th class="n">Rate</th>' : ''}<th>By</th></tr>`;
  tb.tBodies[0].innerHTML = rows.length ? rows.map(r => `<tr><td><b>${esc(fD(r.t.date))}</b><small class="small">${esc(fT(r.t.at))}</small></td><td>${r.q > 0 ? `<span class="pos">${esc(TYPE[r.t.type].n)}</span>` : r.q < 0 ? `<span class="neg">${esc(TYPE[r.t.type].n)}</span>` : esc(TYPE[r.t.type].n)}</td><td><button class="chip ${r.q >= 0 ? 'ch-cin' : 'ch-cout'}" data-view="${esc(r.t.id)}">${esc(r.t.no || '—')}</button></td><td>${esc(r.t.party || r.t.reason || '—')}</td><td>${esc(r.loc)}</td><td class="n pos">${r.q > 0 ? num(r.q) : ''}</td><td class="n neg">${r.q < 0 ? num(-r.q) : ''}</td><td class="n"><b>${num(r.bal)}</b></td>${seeMoney ? `<td class="n">${r.rate ? inr(r.rate) : ''}</td>` : ''}<td>${esc(whoTxt(r.t))}</td></tr>`).join('')
    : `<tr><td colspan="${seeMoney ? 10 : 9}" class="empty">No entries for this SKU yet.</td></tr>`;
}
$('hAll').onchange = drawHist; $('hClose').onclick = () => $('hDlg').close();
$('hPdf').onclick = () => { if (!can('export')) return toast('You do not have permission to download.'); /* this button was not covered by the export right */ const p = D.products[H.pid]; if (!p) return; doPdf({ title: 'Stock Ledger ' + skuCode(p, H.s) + ($('hAll').checked ? '' : ' at ' + H.loc), h: ['Date', 'Type', 'Challan', 'Party', 'Facility', 'In', 'Out', 'Balance'].concat(seeMoney ? ['Rate'] : []),
  rows: histRows().map(r => [fD(r.t.date), TYPE[r.t.type].n, r.t.no || '', r.t.party || '', r.loc, r.q > 0 ? r.q : '', r.q < 0 ? -r.q : '', r.bal].concat(seeMoney ? [r.rate ? r2(r.rate) : ''] : [])) }); };

/* ---------- export, pdf, labels ---------- */
const LIBS = { xlsx: 'vendor/xlsx.full.min.js', pdf: 'vendor/jspdf.umd.min.js', at: 'vendor/jspdf.plugin.autotable.min.js', bc: 'vendor/JsBarcode.all.min.js', qr: 'vendor/qrcode.js', zip: 'vendor/jszip.min.js', scan: 'vendor/html5-qrcode.min.js', pdfjs: 'vendor/pdf.min.js' };
const L$ = {}; const load = k => L$[k] = L$[k] || new Promise((res, rej) => { const s = document.createElement('script'); s.src = LIBS[k]; s.onload = res; s.onerror = () => { delete L$[k]; rej(new Error('load')); }; document.head.append(s); });
async function save(filename, data) {
  let d = null; try { d = await claude.use('downloads'); } catch (e) {}
  if (!d) return toast('Download is not available in this browser.');
  try { await d.save({ filename, data }); logIt('Downloaded ' + filename); } catch (e) { if (e && e.code !== 'declined') toast('Could not download the file.'); }
}
const fname = t => { const b = t.replace(/[^\w\- ]+/g, ' ').trim().replace(/\s+/g, '-').replace(/-+/g, '-'); return /\b20\d\d\b/.test(t) ? b : b + '-' + srvToday(); }; /* N3/N69: the date once, no --- */
const pdfTxt = v => String(v ?? '').replace(/₹/g, 'Rs.').replace(/[–—−]/g, '-').replace(/…/g, '...').replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/✓/g, 'Yes').replace(/[^\x00-\xFF]/g, ''); /* N64: dashes and quotes are kept, not dropped */
// Hindi / Gujarati (any non-Latin letters) cannot be drawn by the PDF tool's font: such pages open as a print page
// instead (Print → Save as PDF), so names are not lost.
const nonLatin = v => /[^\x00-\xFF₹–—…’‘“”•·×÷−]/.test(String(v ?? ''));
// A column that has paise in any row shows two decimals in every row (was: 23.5 beside 999 in the same money column). Whole-number columns (pieces) stay as they are.
const pdfDec = x => x.h.map((_, c) => [...x.rows, x.foot || []].some(r => typeof r[c] === 'number' && !Number.isInteger(r[c])));
function printHtml(x, head, o = {}) {
  const dec = pdfDec(x), cell = (v, c) => esc(typeof v === 'number' ? (dec[c] ? NF2 : NF0).format(v) : v ?? '');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(x.title)}</title><style>@page{size:${o.portrait ? 'A4 portrait' : 'A4 landscape'};margin:12mm}body{font:12px 'Noto Sans','Noto Sans Devanagari','Noto Sans Gujarati',system-ui,sans-serif;color:#111}h1{font-size:18px;margin:0 0 6px}p{margin:2px 0}table{border-collapse:collapse;width:100%;margin-top:8px}th,td{border:1px solid #bbb;padding:4px 6px;text-align:left}th{background:#4f46e5;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}tr.tot td{background:#eef0ff;font-weight:700;-webkit-print-color-adjust:exact;print-color-adjust:exact}.sg{display:flex;justify-content:space-between;margin-top:50px}.sg span{border-top:1px solid #333;padding-top:4px;width:40%}</style></head><body>
    <h1>${esc(x.title)}</h1>${(head || [`${SET().company || ''}  Generated ${fD(srvToday())}`]).map(l => `<p>${esc(l)}</p>`).join('')}
    <table><thead><tr>${x.h.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${x.rows.map(r => `<tr>${r.map((v, c) => `<td>${cell(v, c)}</td>`).join('')}</tr>`).join('')}${x.foot ? /* the total is the last row, printed once (a tfoot repeats on every page); headings keep their colour in print */ `<tr class="tot">${x.foot.map((v, c) => `<td>${cell(v, c)}</td>`).join('')}</tr>` : ''}</tbody></table>
    ${(o.tail || []).map(l => `<p>${esc(l)}</p>`).join('')}${o.sign ? '<div class="sg"><span>Prepared by</span><span>Received / authorised signatory</span></div>' : ''}</body></html>`;
  const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups for this site to print.');
  w.document.open(); w.document.write(html); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch (e) {} }, 400);
}
async function doPdf(x, head, o = {}) {
  if ([x.title, ...(head || []), ...(o.tail || []), ...x.h, ...x.rows.flat(), ...(x.foot || [])].some(nonLatin)) { toast('Hindi / Gujarati text: opening a print page (choose “Save as PDF”).'); return printHtml(x, head, o); }
  try { await load('pdf'); await load('at'); } catch (e) { return toast('Could not load the PDF tool. Check the connection.'); }
  const doc = new window.jspdf.jsPDF({ orientation: o.portrait ? 'portrait' : 'landscape' }), W = doc.internal.pageSize.getWidth();
  doc.setFontSize(14); doc.setFont(undefined, 'bold'); doc.text(pdfTxt(x.title), 14, 14); doc.setFont(undefined, 'normal'); doc.setFontSize(9); let y = 20;
  (head || [`${SET().company || ''}  Generated ${fD(srvToday())}${seeMoney ? '' : ' (cost hidden)'}. Amounts in Rs.`]).forEach(l => { doc.text(pdfTxt(l), 14, y); y += 5; });
  const dec = pdfDec(x), pc = (v, c) => typeof v === 'number' ? (dec[c] ? NF2 : NF0).format(v) : pdfTxt(v);
  const body = x.rows.length ? x.rows.map(r => r.map(pc)) : [[{ content: pdfTxt(x.empty || 'Nothing to show.'), colSpan: x.h.length }]]; /* N66 */
  doc.autoTable({ head: [x.h.map(pdfTxt)], body, showFoot: 'lastPage', /* N63: total once, at the end */ didDrawPage: () => { doc.setFontSize(8); doc.text('Page ' + doc.internal.getNumberOfPages() + ' of {pages}', W - 14, doc.internal.pageSize.getHeight() - 6, { align: 'right' }); }, /* N67 */ foot: x.foot && x.rows.length ? [x.foot.map(pc)] : undefined, /* R256: no total row under 'Nothing to show.' */ startY: y + 1, styles: { fontSize: 8 }, headStyles: { fillColor: [79, 70, 229] }, footStyles: { fillColor: [238, 240, 255], textColor: 20 } });
  if (typeof doc.putTotalPages === 'function') doc.putTotalPages('{pages}');
  y = doc.lastAutoTable.finalY + 8;
  (o.tail || []).forEach(l => { if (y > doc.internal.pageSize.getHeight() - 16) { doc.addPage(); y = 20; } doc.text(pdfTxt(l), 14, y); y += 5; });
  if (o.sign) { if (y > doc.internal.pageSize.getHeight() - 30) { doc.addPage(); y = 20; } y += 14; doc.line(14, y, 70, y); doc.line(W - 70, y, W - 14, y); doc.text('Prepared by', 14, y + 5); doc.text('Received / authorised signatory', W - 70, y + 5); }
  await save(fname(x.title) + '.pdf', doc.output('arraybuffer'));
}
async function doXlsx(x) {
  try { await load('xlsx'); } catch (e) { return toast('Could not load the Excel tool. Check the connection.'); }
  const rows = x.rows.length ? x.rows : [[x.empty || 'Nothing to show.']]; /* N6 */
  const safe = r => r; // R246: cells are stored as text, so no apostrophe is needed (it showed in Excel)
  const ws = XLSX.utils.aoa_to_sheet([x.h, ...rows.map(safe)].concat(x.foot && x.rows.length ? [x.foot] : [])); ws['!cols'] = x.h.map((h, i) => ({ wch: Math.min(50, Math.max(10, String(h).length + 2, ...rows.slice(0, 300).map(r => String(r[i] ?? '').length + 2))) })); /* N5: columns as wide as their text */
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, String(x.sheet || x.title).replace(/[\\/?*[\]:]/g, '-').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet1'); /* N4; T85: no leading or trailing apostrophe, never empty */ await save(fname(x.title) + '.xlsx', XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
}
document.addEventListener('click', async e => { const b = e.target.closest('[data-x]'); if (!b || !EXPORTS[tab]) return; b.disabled = true; try { const x = EXPORTS[tab](); if (x) await (b.dataset.x === 'pdf' ? doPdf(x) : doXlsx(x)); } finally { b.disabled = false; } });
const LBL = { a4: { page: 'a4', W: 63.5, H: 33.9, cols: 3, per: 24, mx: 7.25, my: 12.9, gap: 2.5 } /* B44: 24-up A4 sheets (63.5 × 33.9) have a 2.5 mm gap between columns */, t50: { page: [50, 25], W: 50, H: 25, cols: 1, per: 1, mx: 0, my: 0 }, t38: { page: [38, 25], W: 38, H: 25, cols: 1, per: 1, mx: 0, my: 0 }, t50x2: { page: [102, 25], W: 50, H: 25, cols: 2, per: 2, mx: 0, my: 0, gap: 2 } };
// custom roll: label size, labels across and the gap between them (saved on this device)
const lblCus = () => { const c = lsGet('erpLblC', { W: 50, H: 25, cols: 2, gap: 2 }); const W = Math.min(200, Math.max(15, +c.W || 50)), H = Math.min(200, Math.max(10, +c.H || 25)), cols = Math.min(4, Math.max(1, Math.round(+c.cols) || 1)), gap = Math.min(20, Math.max(0, +c.gap || 0));
  return { page: [r2(cols * W + (cols - 1) * gap), H], W, H, cols, per: cols, mx: 0, my: 0, gap }; };
const lblOf = fmt => fmt === 'custom' ? lblCus() : LBL[fmt] || LBL.a4;
/* rack per SKU: product default (bin) + per-size override (binS) */
let RK = [];
function openRack(keys) {
  if (!canS('catalog', 'e')) return; RK = [...new Set(keys)].filter(k => D.products[k.split('|')[0]]); if (!RK.length) return toast('Choose at least one SKU.');
  const vals = [...new Set(RK.map(k => rackOf(D.products[k.split('|')[0]], k.split('|')[1])))];
  $('rkInfo').textContent = RK.length === 1 ? `${skuCode(D.products[RK[0].split('|')[0]], RK[0].split('|')[1])} · ${D.products[RK[0].split('|')[0]].name}` : `${RK.length} ${RK.length === 1 ? 'SKU' : 'SKUs'} selected`;
  $('rkIn').value = vals.length === 1 ? vals[0] : ''; $('rkIn').placeholder = vals.length > 1 ? 'Different racks now' : 'e.g. R1-B2';
  $('rkAll').checked = false; $('rkAllL').hidden = false; $('rkDlg').showModal(); $('rkIn').select();
}
$('rkCancel').onclick = () => $('rkDlg').close();
$('rkForm').onsubmit = async e => { e.preventDefault(); const v = $('rkIn').value.trim(), all = $('rkAll').checked, by = {};
  if (v && !/^[A-Za-z0-9][A-Za-z0-9\- /.]{0,19}$/.test(v)) return $('rkErr') ? $('rkErr').textContent = 'Rack: max 20 characters, letters / numbers and - / . only.' : toast('Rack: max 20 characters, letters / numbers and - / . only.'); /* P151/P155 */
  RK.forEach(k => { const [p, s] = k.split('|'); (by[p] = by[p] || []).push(s); });
  $('rkGo').disabled = true;
  try { for (const [pid2, ss] of Object.entries(by)) { const p = D.products[pid2], binS = { ...(p.binS || {}) }; let bin = p.bin || '';
      if (all || ss.length === p.sizes.length) { bin = v; p.sizes.forEach(s => delete binS[s]); } else ss.forEach(s => { if (v === bin) delete binS[s]; else binS[s] = v; });
      await put('products', pid2, { ...strip(p), bin, binS, updated: Date.now() }); }
    logIt(`Rack set to “${v || 'none'}” for ${RK.length} SKU(s)`); $('rkDlg').close(); toast(v ? `Rack ${v} saved` : 'Rack cleared'); renderTab();
  } catch (x) { toast(failMsg(x)); } finally { $('rkGo').disabled = false; } };
/* code images: Code128 barcode (scanner guns and phones) and QR (phones, 2D scanners) */
function barCanvas(code) { const c = document.createElement('canvas'); if (!/^[\x20-\x7e]+$/.test(String(code))) throw new Error('barcode'); try { JsBarcode(c, code, { format: 'CODE128', width: 3, height: 90, fontSize: 22, margin: 6 }); } catch (e) { throw new Error('barcode'); } return c; } /* ASCII printable only: anything else is a graceful error, not an exception */
function qrCanvas(code, px = 8) { const q = qrcode(0, 'M'); q.addData(code); q.make(); const n = q.getModuleCount(), m = 4, c = document.createElement('canvas'); c.width = c.height = (n + m * 2) * px; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + m) * px, (r + m) * px, px, px); return c; }
/* QR with caption under it: SIZE (big) and SKU code, so the sticker is readable without scanning */
function qrLabel(code, size, px = 8, rack = '') { const q = qrCanvas(code, px), W = q.width, m = 4 * px, top = q.height - Math.round(m * 0.6), f1 = Math.round(W * 0.15), f2 = Math.round(W * 0.095), f3 = rack ? Math.round(W * 0.115) : 0, H = top + f1 + f2 + (rack ? f3 * 1.25 : 0) + Math.round(W * 0.09);
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(q, 0, 0); x.fillStyle = '#000'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  const fit = (t, f, b) => { let z = f; do { x.font = `${b ? 'bold ' : ''}${z}px sans-serif`; } while (x.measureText(t).width > W - m && --z > 6); };
  const t1 = size ? 'SIZE ' + size : ''; if (t1) { fit(t1, f1, 1); x.fillText(t1, W / 2, top + f1 * 0.95); }
  fit(code, f2, 1); x.fillText(code, W / 2, top + (t1 ? f1 : 0) + f2 * 1.15);
  if (rack) { const t3 = 'RACK ' + rack; fit(t3, f3, 1); x.fillText(t3, W / 2, top + (t1 ? f1 : 0) + f2 * 1.15 + f3 * 1.25); } return c; }
/* barcode with the rack printed under it (PNG and preview) */
function barLabel(code, rack = '') { const b = barCanvas(code); if (!rack) return b; const f = 30, c = document.createElement('canvas'); c.width = b.width; c.height = b.height + f + 12; const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0); x.fillStyle = '#000'; x.textAlign = 'center'; let rf = f; x.font = `bold ${rf}px sans-serif`; while (rf > 8 && x.measureText('RACK ' + rack).width > c.width - 12) { rf--; x.font = `bold ${rf}px sans-serif`; } /* R211: a long rack name fits the sticker */ x.fillText('RACK ' + rack, c.width / 2, b.height + f); return c; }
async function codeLibs(kind) { await load(kind === 'qr' ? 'qr' : 'bc'); if (kind === 'both') await load('qr'); }
/* ---------- labels: pick one of 6 designs, set how many of each chosen SKU, then print or download ---------- */
const LBL_MAX = 1000;
const LT = [
  { id: 'dual', n: 'Barcode + QR', d: 'QR on the right side', kind: 'both' },
  { id: 'price', n: 'Price tag', d: 'Big price in the middle', kind: 'bar' },
  { id: 'qr', n: 'QR card', d: 'QR with details beside', kind: 'qr' }];
const LF = [['name', 'Item name'], ['size', 'Size'], ['code', 'SKU code'], ['brand', 'Brand'], ['color', 'Colour'], ['mrp', 'MRP'], ['price', 'Sale price'], ['rack', 'Rack'], ['co', 'Company name']];
const LDEF = { t: 'dual', out: 't50', F: { name: 1, size: 1, code: 1, brand: 0, color: 0, mrp: 0, price: 0, rack: 0, co: 0 }, extra: '' };
const lblLoad = () => { const s = lsGet('erpLbl3', {}), o = { ...LDEF, ...s, F: { ...LDEF.F, ...(s.F || {}) } }; if (!LT.some(x => x.id === o.t)) o.t = LDEF.t; return o; };
let LS = lblLoad();
const lblSave = () => lsSet('erpLbl3', LS);
const kindOf = t => (LT.find(x => x.id === t) || LT[0]).kind;
const lblImg = {};
function lblCodes(code, kind) {
  const key = kind + '|' + code; if (lblImg[key]) return lblImg[key];
  if (Object.keys(lblImg).length > 200) Object.keys(lblImg).forEach(k => { delete lblImg[k]; }); // bounded: the picture cache is cleared past 200 labels
  let bar = null, qr = null;
  if (kind !== 'qr') { try { const c = document.createElement('canvas'); if (!/^[\x20-\x7e]+$/.test(String(code))) throw new Error('barcode'); JsBarcode(c, code, { format: 'CODE128', width: 3, height: 100, displayValue: false, margin: 0 }); bar = c.toDataURL('image/png'); } catch (e) { bar = null; toast('This code has characters a bar code cannot hold (use plain letters, digits and - _ . /). Its label shows no bar code.'); } }
  // EON-F13-001: the vendored QR encoder keeps only the low byte of each character, so a non-ASCII code would print a different SKU. Such a code gets no QR (the same rule as the bar code).
  if (kind !== 'bar') { if (/^[\x20-\x7e]+$/.test(String(code))) qr = qrCanvas(code, 6).toDataURL('image/png'); else if (kind === 'qr') toast('This code has characters a QR code cannot hold safely (use plain letters, digits and - _ . /). Its label shows no QR code.'); }
  return lblImg[key] = { bar, qr };
}
const lblCtx = document.createElement('canvas').getContext('2d');
// shrink the font until the text fits the width (same size in preview, print and PDF)
function fitPt(s, pt, w, b) { lblCtx.font = `${b ? 'bold ' : ''}20px Arial, Helvetica, sans-serif`; const mm = lblCtx.measureText(s).width / 20 * pt * .3528; return mm > w * .97 ? Math.max(3.5, pt * w * .97 / mm) : pt; }
function lblData(k) { const [pid, s] = k.split('|'), p = D.products[pid]; if (!p) return null;
  return { p, s, code: kCode(k), name: p.name || '', brand: p.brand || '', color: p.color || '', mrp: seeMoney ? (p.mrp || {})[s] || 0 : 0, sale: seeMoney ? saleOf(pid, s) : 0, rack: rackOf(p, s), co: (SET().company || '') }; }
// One label as drawing steps in mm: shared by the design cards, preview, print and PDF
function lblOps(k, L, F, t, extra) {
  const d = lblData(k); if (!d) return [];
  const W = L.W, H = L.H, sc = Math.max(.6, Math.min(2.2, Math.min(W / 50, H / 25))), pad = Math.max(1.2, 1.6 * Math.min(1.3, sc)), ops = [], im = lblCodes(d.code, kindOf(t));
  const LH = 1.15, hOf = pt => pt * .3528 * LH;
  const T = (s, x, y, w, pt, b, al, c) => { if (!s) return 0; const p2 = fitPt(String(s), pt, w, b); ops.push({ t: 'tx', s: String(s), x, y, w, pt: p2, b: b ? 1 : 0, al: al || 'l', c }); return hOf(pt); };
  const stack = (lines, x, y, w, maxH) => { let ls = lines.filter(l => l && l.s); while (ls.length && ls.reduce((a, l) => a + hOf(l.pt), 0) > maxH) ls.pop(); let yy = y; ls.forEach(l => { yy += T(l.s, x, yy, w, l.pt, l.b, l.al, l.c); }); return yy; };
  const bar = (x, y, w, h) => { if (h < 3 || !im.bar) return; const ch = F.code ? Math.min(h * .3, 3.3 * sc) : 0;
    ops.push({ t: 'img', src: im.bar, x, y, w, h: h - ch - (ch ? .2 : 0) }); if (ch) T(d.code, x, y + h - ch, w, ch / (.3528 * LH), 1, 'c'); };
  const money = v => inr(v); // labels show paise like the screens (was NF0: 999.5, 1234.49 -> 1,234)
  const sub = [F.brand && d.brand, F.color && d.color].filter(Boolean).join(' · ');
  const meta = [F.rack && d.rack && 'Rack ' + d.rack, F.co && d.co, extra].filter(Boolean).join(' · ');
  const price = [F.mrp && d.mrp && 'MRP ' + money(d.mrp), F.price && d.sale && (F.mrp && d.mrp ? 'Offer ' : '') + money(d.sale)].filter(Boolean).join('   ');
  const sizeT = F.size && d.s ? 'Size ' + d.s : '';
  const nm = F.name ? d.name : '';
  if (t === 'qr') {
    const qs = Math.min(H - 2 * pad, W * .45), x0 = pad * 1.5 + qs, tw = W - x0 - pad;
    if (im.qr) ops.push({ t: 'img', src: im.qr, x: pad * .5, y: (H - qs) / 2, w: qs, h: qs });
    stack([{ s: nm, pt: 8 * sc, b: 1 }, { s: sizeT, pt: 9.5 * sc, b: 1 }, { s: F.code ? d.code : '', pt: 7 * sc, b: 1 }, { s: sub, pt: 6.5 * sc }, { s: price, pt: 7.5 * sc, b: 1 }, { s: meta, pt: 6 * sc }], x0, pad, tw, H - 2 * pad);
    return ops;
  }
  if (t === 'price') {
    const minBar = H * .34, tw = W - 2 * pad;
    const y = stack([{ s: nm, pt: 7.5 * sc, b: 1, al: 'c' }, { s: [sizeT, sub].filter(Boolean).join(' · '), pt: 6.5 * sc, al: 'c' }, { s: price, pt: 12 * sc, b: 1, al: 'c' }, { s: meta, pt: 5.8 * sc, al: 'c' }], pad, pad, tw, H - 2 * pad - minBar);
    bar(pad * 2.5, y + .4, W - pad * 5, H - pad - y - .4); return ops;
  }
  // dual: text and barcode on the left, QR on the right
  const qs = Math.min(H - 2 * pad, W * .36), tw = W - 2 * pad - (qs ? qs + pad : 0), minBar = H * .38;
  const y = stack([{ s: nm, pt: 8.5 * sc, b: 1 }, { s: [sizeT, sub].filter(Boolean).join(' · '), pt: 7.5 * sc, b: !sub }, { s: price, pt: 7.5 * sc, b: 1 }, { s: meta, pt: 6 * sc }], pad, pad, tw, H - 2 * pad - minBar);
  bar(pad, y + .4, tw, H - pad - y - .4);
  if (qs && im.qr) ops.push({ t: 'img', src: im.qr, x: W - pad * .5 - qs, y: (H - qs) / 2, w: qs, h: qs });
  return ops;
}
const lblHtml = (ops, L) => `<div class="lb" style="width:${L.W}mm;height:${L.H}mm">${ops.map(o => o.t === 'img' ? `<img src="${o.src}" alt="" style="left:${r2(o.x)}mm;top:${r2(o.y)}mm;width:${r2(o.w)}mm;height:${r2(o.h)}mm">`
  : o.t === 'box' ? `<i style="left:${r2(o.x)}mm;top:${r2(o.y)}mm;width:${r2(o.w)}mm;height:${r2(o.h)}mm;background:${o.c};border-radius:${o.r || 0}mm"></i>`
  : `<div style="left:${r2(o.x)}mm;top:${r2(o.y)}mm;width:${r2(o.w)}mm;font-size:${r2(o.pt)}pt;font-weight:${o.b ? 700 : 400};text-align:${o.al === 'c' ? 'center' : o.al === 'r' ? 'right' : 'left'};color:${o.c || '#000'}">${esc(o.s)}</div>`).join('')}</div>`;
const LB_CSS = '.lb{position:relative;overflow:hidden;background:#fff;color:#000;font-family:Arial,Helvetica,sans-serif;box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}.lb>*{position:absolute;margin:0;display:block}.lb>div{white-space:nowrap;overflow:hidden;line-height:1.15}.lb img{image-rendering:pixelated}';
const lblPages = (list, L) => { const pages = []; for (let i = 0; i < list.length; i += L.per) pages.push(list.slice(i, i + L.per)); return pages; };
const cellXY = (L, i) => [L.mx + (i % L.cols) * (L.W + (L.gap || 0)), L.my + Math.floor(i / L.cols) * L.H];
async function lblPrint(list, fmt, t, F, extra) {
  const L = lblOf(fmt), pw = fmt === 'a4' ? 210 : L.page[0], ph = fmt === 'a4' ? 297 : L.page[1];
  const body = lblPages(list, L).map(pg => `<div class="pg">${pg.map((k, i) => { const [x, y] = cellXY(L, i); return `<div class="cell" style="left:${r2(x)}mm;top:${r2(y)}mm">${lblHtml(lblOps(k, L, F, t, extra), L)}</div>`; }).join('')}</div>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Labels</title><style>@page{size:${pw}mm ${ph}mm;margin:0}html,body{margin:0;padding:0}${LB_CSS}.pg{position:relative;width:${pw}mm;height:${ph}mm;overflow:hidden;page-break-after:always;break-after:page}.pg:last-child{page-break-after:auto;break-after:auto}.cell{position:absolute}</style></head><body>${body}</body></html>`;
  if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) { const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print.'); w.document.write(html); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch (e) {} }, 400); return; } /* T2: no script is written into the page (the CSP would block it) */
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(f);
  f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
  await new Promise(r => { const imgs = [...f.contentDocument.images]; let n = imgs.length; if (!n) return r(); imgs.forEach(im => im.complete ? --n || r() : (im.onload = im.onerror = () => --n || r())); setTimeout(r, 3000); });
  f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.parentNode && f.parentNode.removeChild(f), 600000); /* R255: time to pick the printer and paper */
}
async function labels(list, fmt, t, F, extra) {
  if (!list.length) return;
  // Hindi / Gujarati names cannot be drawn by the PDF font (the line came out blank): such labels open as a print page, like the report PDFs
  { const L0 = lblOf(fmt); if ([...new Map(list.map(k => [k.split('|').slice(0, 2).join('|'), k])).values()].some(k => lblOps(k, L0, F, t, extra).some(o => o.s != null && nonLatin(o.s)))) { toast('Hindi / Gujarati text: opening a print page (choose “Save as PDF”).'); return lblPrint(list, fmt, t, F, extra); } }
  await load('pdf');
  const L = lblOf(fmt), ori = fmt === 'a4' ? 'portrait' : L.page[0] >= L.page[1] ? 'landscape' : 'portrait', doc = new window.jspdf.jsPDF({ unit: 'mm', format: L.page, orientation: ori });
  lblPages(list, L).forEach((pg, pi) => { if (pi) doc.addPage(L.page, ori);
    pg.forEach((k, i) => { const [x0, y0] = cellXY(L, i);
      lblOps(k, L, F, t, extra).forEach(o => {
        if (o.t === 'img') return doc.addImage(o.src, 'PNG', x0 + o.x, y0 + o.y, o.w, o.h, undefined, 'FAST');
        if (o.t === 'box') { doc.setFillColor(o.c === '#fff' ? 255 : 0); return o.r ? doc.roundedRect(x0 + o.x, y0 + o.y, o.w, o.h, o.r, o.r, 'F') : doc.rect(x0 + o.x, y0 + o.y, o.w, o.h, 'F'); }
        doc.setFontSize(o.pt); doc.setFont('helvetica', o.b ? 'bold' : 'normal'); doc.setTextColor(o.c === '#fff' ? 255 : 0);
        const s = pdfTxt(o.s), yb = y0 + o.y + o.pt * .3528 * (.075 + .8);
        if (o.al === 'c') doc.text(s, x0 + o.x + o.w / 2, yb, { align: 'center' }); else if (o.al === 'r') doc.text(s, x0 + o.x + o.w, yb, { align: 'right' }); else doc.text(s, x0 + o.x, yb); }); }); });
  doc.setTextColor(0);
  await save(`labels-${fmt}-${srvToday()}.pdf`, doc.output('arraybuffer'));
}
/* ---------- the label window ---------- */
let QK = [], QQ = {};
const kCode = k => { const [pid, s, n] = k.split('|'); return n ? pcCode(+n) : skuCode(D.products[pid], s); };
const lblList = () => QK.flatMap(k => Array(Math.max(0, Math.min(LBL_MAX, Math.floor(+QQ[k] || 0)))).fill(k)).slice(0, LBL_MAX);
const isPcK = () => QK.length && QK[0].split('|').length > 2;
async function openCodes(keys) {
  const ks = [...new Set(keys.filter(k => D.products[k.split('|')[0]]))]; if (!ks.length) return toast('Tick the products first, then press Print labels.');
  if (ks.length > 50 && ks[0].split('|').length < 3 && !await confirm2(`${num(ks.length)} ${ks.length === 1 ? 'SKU is' : 'SKUs are'} ticked`, `Labels will be made for all ${num(ks.length)} ticked SKUs. To print only a few, press Cancel, clear the ticks and tick only those.`, `Yes, all ${num(ks.length)}`)) return;
  QK = ks; LS = lblLoad(); QQ = {}; QK.forEach(k => QQ[k] = 1);
  $('qkOut').value = LS.out; $('qkTxt').value = LS.extra || '';
  $('qkF').innerHTML = LF.filter(([k]) => seeMoney || (k !== 'mrp' && k !== 'price')).map(([k, l]) => /* R229: prices only for money staff */ `<label class="ck"><input type="checkbox" data-lf="${k}"${LS.F[k] ? ' checked' : ''}> ${esc(l)}</label>`).join('');
  lblMode(false); $('qkPrev').innerHTML = '<span class="note">Preview…</span>';
  drawQty(); drawLay(); $('qkDlg').showModal();
  try { await load('bc'); await load('qr'); } catch (e) { $('qkPrev').innerHTML = '<span class="neg">Could not load the barcode tool. Check the connection.</span>'; return; }
  drawPrev();
}
// main view (ticked SKUs + how many) or the settings panel
function lblMode(set) { $('qkSetP').hidden = !set; $('qkMain').hidden = $('qkFoot').hidden = set; $('qkSetB').setAttribute('aria-expanded', set); $('qkSetB').textContent = set ? '← Back' : '⚙ Settings';
  if (set && window.JsBarcode && window.qrcode) drawTpl(); }
$('qkSetB').onclick = () => { const set = $('qkSetP').hidden; lblMode(set); if (!set) drawPrev(); };
$('qkSetDone').onclick = () => { lblSave(); lblMode(false); drawPrev(); toast('Label settings saved'); };
function drawLay() { const out = $('qkOut').value; $('qkCus').hidden = out !== 'custom';
  if (out === 'custom') { const c = lsGet('erpLblC', { W: 50, H: 25, cols: 2, gap: 2 }); ['W', 'H', 'G'].forEach(k => { const el = $('qk' + k); if (document.activeElement !== el) el.value = k === 'G' ? c.gap : c[k]; }); if (document.activeElement !== $('qkC')) $('qkC').value = c.cols; }
  const L = lblOf(out); $('qkLay').innerHTML = out === 'a4' ? 'A4 sheet: 3 across × 8 down (24 labels a page), each 63.5 × 33.9 mm.'
    : `Each label <b>${L.W} × ${L.H} mm</b>${L.cols > 1 ? ` · <b>${L.cols}</b> side by side · gap ${L.gap} mm` : ''}. Printer paper: <b>${L.page[0]} × ${L.page[1]} mm</b>, scale 100%, margins None.`; }
function drawTpl() {
  const L = lblOf($('qkOut').value), k = QK[0], cw = Math.min(150, ($('qkTpl').clientWidth || 480) / LT.length - 22), z = Math.min(cw / (L.W * 3.78), (innerWidth < 820 ? 56 : 78) / (L.H * 3.78));
  $('qkTpl').innerHTML = LT.map((t, i) => `<button type="button" class="ltc${LS.t === t.id ? ' on' : ''}" data-lt="${t.id}" aria-pressed="${LS.t === t.id}">
    <span class="ltp"><span class="lbz" style="width:${r2(L.W * 3.78 * z)}px;height:${r2(L.H * 3.78 * z)}px"><span style="display:block;transform:scale(${z});transform-origin:0 0">${lblHtml(lblOps(k, L, LS.F, t.id, LS.extra), L)}</span></span></span>
    <b>${i + 1}. ${esc(t.n)}</b><small>${esc(t.d)}</small></button>`).join('');
}
function drawPrev() {
  const L = lblOf($('qkOut').value), list = lblList(), show = list.length ? list.slice(0, L.cols > 1 && $('qkOut').value !== 'a4' ? L.cols : 1) : [QK[0]];
  const pw = $('qkOut').value === 'a4' ? L.W : show.length * L.W + (show.length - 1) * (L.gap || 0), z = Math.min(3, 300 / (pw * 3.78), 170 / (L.H * 3.78));
  $('qkPrev').innerHTML = `<div class="lbz" style="width:${r2(pw * 3.78 * z)}px;height:${r2(L.H * 3.78 * z)}px"><div style="position:relative;transform:scale(${z});transform-origin:0 0;width:${pw}mm;height:${L.H}mm">${show.map((k, i) => `<div style="position:absolute;left:${r2(i * (L.W + (L.gap || 0)))}mm;top:0">${lblHtml(lblOps(k, L, LS.F, LS.t, LS.extra), L)}</div>`).join('')}</div></div>`;
  const tp = LT.find(x => x.id === LS.t) || LT[0], o = $('qkOut'); $('qkSum').innerHTML = `Design: <b>${esc(tp.n)}</b> · ${esc(o.options[o.selectedIndex]?.text || '')}. To change, press ⚙ Settings.`;
  lblTot();
}
function drawQty() {
  const pc = isPcK();
  $('qkQB').hidden = pc;
  $('qkT').innerHTML = `<thead><tr><th>${pc ? 'Piece' : 'SKU'}</th><th>Item · size</th>${pc ? '' : '<th class="n stk">In stock</th>'}<th class="n">Labels</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${QK.slice(0, 500).map(k => { const [pid, s] = k.split('|'), p = D.products[pid];
    return `<tr><td class="mono">${esc(kCode(k))}</td><td>${esc(p.name)} · <b>${esc(s)}</b>${pc ? '' : `<small class="qkstk">In stock ${num(V.vt[k] || 0)}</small>`}</td>${pc ? '' : `<td class="n stk">${num(V.vt[k] || 0)}</td>`}<td class="n"><span class="qst"><button type="button" data-qd="${esc(k)}" aria-label="One less">−</button><input type="number" min="0" max="${LBL_MAX}" inputmode="numeric" data-qq="${esc(k)}" value="${QQ[k]}" aria-label="Labels for ${esc(kCode(k))}"><button type="button" data-qi="${esc(k)}" aria-label="One more">+</button></span></td><td>${QK.length > 1 ? `<button type="button" class="x" data-qx="${esc(k)}" title="Remove from this print" aria-label="Remove">✕</button>` : ''}</td></tr>`; }).join('')}${QK.length > 500 ? `<tr><td colspan="5" class="note">+ ${num(QK.length - 500)} more (use the buttons above)</td></tr>` : ''}</tbody>`;
  lblTot();
}
function lblTot() { const n = QK.reduce((a, k) => a + Math.max(0, Math.floor(+QQ[k] || 0)), 0), out = $('qkOut').value, L = lblOf(out), m = Math.min(n, LBL_MAX);
  $('qkInfo').textContent = `${num(QK.length)} ${isPcK() ? 'piece' : 'SKU'}${QK.length > 1 ? 's' : ''} selected`;
  $('qkTot').innerHTML = `<b>${num(m)}</b> label${m === 1 ? '' : 's'} will print${L.per > 1 ? ` · <b>${num(Math.ceil(m / L.per))}</b> ${out === 'a4' ? 'A4 page' : 'row'}${Math.ceil(m / L.per) === 1 ? '' : 's'}` : ''}${n > LBL_MAX ? ` <span class="neg">Only the first ${num(LBL_MAX)} will print in this run. Print the rest in another run.</span>` : ''}`;
  $('qkGo').disabled = $('qkDl').disabled = !m; }
const lblRedraw = () => { drawLay(); if (window.JsBarcode && window.qrcode) { if (!$('qkSetP').hidden) drawTpl(); drawPrev(); } };
$('qkOut').addEventListener('change', () => { LS.out = $('qkOut').value; lblSave(); lblRedraw(); });
['qkW', 'qkH', 'qkC', 'qkG'].forEach(i => $(i).addEventListener('input', () => { lsSet('erpLblC', { W: +$('qkW').value, H: +$('qkH').value, cols: +$('qkC').value, gap: +$('qkG').value }); lblRedraw(); }));
$('qkF').addEventListener('change', e => { const c = e.target.closest('[data-lf]'); if (!c) return; LS.F[c.dataset.lf] = c.checked ? 1 : 0; lblSave(); lblRedraw(); });
$('qkTxt').addEventListener('input', () => { LS.extra = $('qkTxt').value.trim(); lblSave(); lblRedraw(); });
$('qkTpl').addEventListener('click', e => { const b = e.target.closest('[data-lt]'); if (!b) return; LS.t = b.dataset.lt; lblSave(); drawTpl(); drawPrev(); });
$('qkT').addEventListener('input', e => { const i = e.target.closest('[data-qq]'); if (i) { QQ[i.dataset.qq] = Math.max(0, Math.min(LBL_MAX, Math.floor(+i.value || 0))); drawPrev(); } });
$('qkT').addEventListener('click', e => { const b = e.target.closest('[data-qd],[data-qi],[data-qx]'); if (!b) return;
  if (b.dataset.qx) { QK = QK.filter(k => k !== b.dataset.qx); delete QQ[b.dataset.qx]; drawQty(); return lblRedraw(); }
  const k = b.dataset.qd || b.dataset.qi; QQ[k] = Math.max(0, Math.min(LBL_MAX, Math.floor(+QQ[k] || 0) + (b.dataset.qi ? 1 : -1)));
  const i = $('qkT').querySelector(`[data-qq="${CSS.escape(k)}"]`); if (i) i.value = QQ[k]; drawPrev(); });
$('qkQB').addEventListener('click', e => { const b = e.target.closest('[data-qall]'); if (!b) return; const m = b.dataset.qall, n = Math.max(0, Math.floor(+$('qkN').value || 0));
  if (m === 'n' && !n) return $('qkN').focus();
  QK.forEach(k => QQ[k] = m === 'stock' ? Math.max(0, V.vt[k] || 0) : m === 'n' ? n : 1); drawQty(); drawPrev(); });
$('qkCancel').onclick = () => $('qkDlg').close();
async function lblRun(print) {
  const list = lblList(); if (!list.length) return toast('Set how many labels to print.');
  $('qkGo').disabled = $('qkDl').disabled = true;
  try { await codeLibs(kindOf(LS.t)); if (print) await lblPrint(list, LS.out, LS.t, LS.F, LS.extra); else await labels(list, LS.out, LS.t, LS.F, LS.extra); }
  catch (e) { toast('Could not make the labels.'); } finally { $('qkGo').disabled = $('qkDl').disabled = false; }
}
$('qkGo').onclick = () => lblRun(true);
$('qkDl').onclick = () => lblRun(false);
// toolbar button: only the ticked products, never the whole list
$('catCodes').onclick = () => selCat.size ? openCodes([...selCat]) : toast('Tick ✓ the products you want labels for, then press Print labels.');

/* ---------- duplicate products: find + merge ---------- */
const dupNorm = x => String(x == null ? '' : x).toLowerCase().replace(/[^a-z0-9ऀ-૿]/g, '');
// Item codes: dashes, dots and spaces are ignored (A-12 = A12), but not between two digits: S-5-344 and S-53-44 are different codes (they were listed, and merged, as the same code).
const dupCode = x => String(x == null ? '' : x).toLowerCase().replace(/[^a-z0-9ऀ-૿]+/g, '-').replace(/-/g, (m, i, s) => /\d/.test(s[i - 1] || '') && /\d/.test(s[i + 1] || '') ? '-' : '');
let dupKind = 'all', dupBusy = false; const dupKeep = {};
function dupIgnored() { return new Set(((D.settings.dup || {}).ignore) || []); }
function dupGroups() {
  const byC = {}, byN = {}, ign = dupIgnored();
  V.prods.forEach(p => { const c = dupCode(p.code); if (c) (byC[c] = byC[c] || []).push(p); const n = dupNorm(p.name); if (n.length > 2) (byN[n + '|' + dupNorm(p.color)] = byN[n + '|' + dupNorm(p.color)] || []).push(p); });
  const out = [], seen = new Set();
  Object.values(byC).filter(a => a.length > 1).forEach(a => { const key = 'c:' + a.map(p => p.id).sort().join(','); seen.add(a.map(p => p.id).sort().join(',')); out.push({ key, kind: 'code', ps: a }); });
  Object.values(byN).filter(a => a.length > 1).forEach(a => { const ids = a.map(p => p.id).sort().join(','); if (seen.has(ids)) return; const key = 'n:' + ids; if (!ign.has(key)) out.push({ key, kind: 'name', ps: a }); });
  return out;
}
function dupUse() { const n = {}; [...Object.values(D.txns), ...Object.values(D.po || {}), ...Object.values(D.so || {})].forEach(t => (t.lines || []).forEach(l => { n[l.pid] = (n[l.pid] || 0) + 1; })); return n; }
const pStock = p => (p.sizes || []).reduce((a, s) => a + (V.vt[p.id + '|' + s] || 0), 0);
function dupPick(g, use) { // default keeper: most challans, then stock, then photo, then oldest
  const sc = p => [use[p.id] || 0, pStock(p), (p.img || p.imgUrl) ? 1 : 0, -(p.created ? Date.parse(p.created) || 0 : 0), -(p.updated || 0)];
  return g.ps.slice().sort((a, b) => { const x = sc(a), y = sc(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; })[0].id;
}
function dupBadge() { if (!admin || !$('catDupN')) return; const n = dupGroups().length; $('catDupN').hidden = !n; $('catDupN').textContent = n; }
function drawDup() {
  if (!$('dupDlg').open) return;
  const use = dupUse(), q = $('dupQ').value.trim().toLowerCase(), all = dupGroups();
  const gs = all.filter(g => (dupKind === 'all' || g.kind === dupKind) && (!q || g.ps.some(p => (p.code + ' ' + p.name).toLowerCase().includes(q))));
  $('dupSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.dk === dupKind));
  const nc = all.filter(g => g.kind === 'code').length; $('dupAll').hidden = !nc; $('dupAll').textContent = `Merge all same-code (${num(nc)})`;
  $('dupTxt').textContent = all.length ? `${num(all.length)} group(s) found · ${num(nc)} with the same item code · ${num(all.length - nc)} with the same name` : '';
  $('dupList').innerHTML = gs.length ? gs.slice(0, 80).map(g => { const k = dupKeep[g.key] && g.ps.some(p => p.id === dupKeep[g.key]) ? dupKeep[g.key] : dupPick(g, use), both = g.ps.filter(p => pStock(p) > 0).length > 1;
    return `<div class="dupg" data-g="${esc(g.key)}"><div class="dh"><span><span class="chip ${g.kind === 'code' ? 'ch-cout' : 'ch-cin'}">${g.kind === 'code' ? 'Same code' : 'Same name'}</span> <b>${esc(g.kind === 'code' ? g.ps[0].code : g.ps[0].name)}</b> · ${g.ps.length} ${g.ps.length === 1 ? 'product' : 'products'}</span><span>${g.kind === 'name' ? `<button class="xs" data-dign="${esc(g.key)}" title="These are different products: stop showing them here">Not same</button> ` : ''}<button class="b-ind xs" data-dmerge="${esc(g.key)}">Merge →</button></span></div>
      <div class="dm">${g.ps.map(p => `<div class="dupm${p.id === k ? ' keep' : ''}" data-pk="${esc(p.id)}" role="radio" aria-checked="${p.id === k}" tabindex="0"><span class="rd"></span>${thumb(p, 's')}<div><div class="tag">${p.id === k ? '✓ KEEP' : '✕ merge into kept'}</div><b>${esc(p.name || '')}</b><div class="dinf">Code <b>${esc(p.code)}</b>${p.color ? ' · ' + esc(p.color) : ''}<br>Sizes ${esc((p.sizes || []).join(', '))}<br>Stock ${num(pStock(p))} · ${num(use[p.id] || 0)} challan/order line(s)${p.active === false ? ' · archived' : ''}<br>${p.created ? 'Added ' + esc(fD(p.created)) : ''}${(p.img || p.imgUrl) ? ' · 📷' : ''}</div></div></div>`).join('')}</div>
      ${both ? `<div class="dupw">⚠ More than one has stock: after merge it adds up to ${num(g.ps.reduce((a, p) => a + pStock(p), 0))}. If opening stock was entered twice, fix it with Physical count.</div>` : ''}</div>`; }).join('') + (gs.length > 80 ? `<p class="note">and ${gs.length - 80} more: merge these first, or search.</p>` : '')
    : `<p class="empty">${all.length ? 'Nothing matches the search.' : '✓ No duplicate products. Every item code is used once.'}</p>`;
}
// T16: a SKU change (conv line) from one style to another that is merged into it would become a change from a style to itself. Such a merge is refused.
function convSelfBad(txns, ids) {
  return Object.values(txns || {}).some(t => (t.lines || []).some(l => l && l.tpid != null && ids.has(String(l.pid)) && ids.has(String(l.tpid))));
}
async function mergeProds(keepId, dropIds) {
  dropIds = dropIds.filter(id => id !== keepId); // never merged into itself
  const K = D.products[keepId]; if (!K) throw new Error('missing');
  const drops = dropIds.map(id => D.products[id]).filter(Boolean), dropSet = new Set(drops.map(p => p.id));
  if (convSelfBad(D.txns, new Set([keepId, ...dropSet]))) throw new Error('This merge would make a SKU change (style to style) into the same style. Nothing was changed. Change or cancel that SKU change first, then merge.');
  const np = { ...strip(K) }, alias = { ...(K.alias || {}) }, buy = buyMap(keepId);
  np.sizes = [...(K.sizes || [])]; np.sale = { ...(K.sale || {}) }; np.mrp = { ...(K.mrp || {}) }; np.binS = { ...(K.binS || {}) }; np.skuS = { ...(K.skuS || {}) };
  const empty = v => v == null || v === '';
  for (const P of drops) {
    ['name', 'cat', 'color', 'brand', 'loc', 'hsn', 'season', 'fabric', 'mkt', 'bin', 'imgUrl', 'img', 'gst', 'reorder'].forEach(f => { if (empty(np[f]) && !empty(P[f])) np[f] = P[f]; });
    (P.sizes || []).forEach(s => { if (!np.sizes.includes(s)) { np.sizes.push(s); if (P.skuS && P.skuS[s]) np.skuS[s] = P.skuS[s]; }
      if (!+np.sale[s] && +(P.sale || {})[s]) np.sale[s] = P.sale[s]; if (!+np.mrp[s] && +(P.mrp || {})[s]) np.mrp[s] = P.mrp[s]; if (empty(np.binS[s]) && P.binS && P.binS[s]) np.binS[s] = P.binS[s];
      const b = buyOf(P.id, s); if (!+buy[s] && b) buy[s] = b; });
    if (P.active !== false) np.active = true; if (P.created && (!np.created || P.created < np.created)) np.created = P.created;
    Object.entries(P.alias || {}).forEach(([c, s]) => { alias[c] = s; });
  }
  for (const P of drops) (P.sizes || []).forEach(s => { const c = skuCode(P, s); if (c.toLowerCase() !== skuCode(np, s).toLowerCase()) alias[c] = s; });
  np.alias = alias; np.mergedFrom = [...(K.mergedFrom || []), ...drops.map(p => p.code)].filter((c, i, a) => a.indexOf(c) === i); np.updated = Date.now();
  // 1. every challan / order line, and every piece ID (Aging), points to the kept product
  const ops = []; let moved = 0;
  [['txns', D.txns], ['po', D.po || {}], ['so', D.so || {}], ['tags', D.tags || {}]].forEach(([col, m]) => Object.values(m).forEach(t => { if ((t.lines || []).some(l => dropSet.has(l.pid) || dropSet.has(l.tpid))) { ops.push([col, t.id, { ...strip(t), lines: t.lines.map(l => { let x = dropSet.has(l.pid) ? { ...l, pid: keepId } : l; if (dropSet.has(l.tpid)) x = { ...x, tpid: keepId }; return x; }) }]); if (col !== 'tags') moved++; } }));
  // R251: Returns Tracker records that point at a merged-away product now point at the kept one
  Object.entries(D.returns || {}).forEach(([rid, r]) => { if (r && dropSet.has(r.pid) && canS('returns', 'e')) ops.push(['returns', rid, { ...strip(r), pid: keepId }]); });
  // 2. prices, the extra products removed, the kept one saved: all in one request (all of it is saved, or none of it)
  if (seeMoney) ops.push(['costs', keepId, { ...(D.costs[keepId] ? strip(D.costs[keepId]) : {}), buy }]);
  drops.forEach(P => { ops.push(['products', P.id, null]); if (seeMoney && D.costs[P.id]) ops.push(['costs', P.id, null]); });
  ops.push(['products', keepId, np]);
  if (ops.length > 500) throw new Error(`The merge is too big for one save (${ops.length} records). Nothing was changed; merge in smaller steps.`); // one save: all or nothing
  window.cfBulk = admin; // admin: old negative stock on a duplicate does not block the merge
  try { await putMany(ops); } finally { window.cfBulk = false; }
  return moved;
}
function dupKeepOf(key) { const r = $('dupList').querySelector(`.dupg[data-g="${CSS.escape(key)}"] .dupm.keep`); return r ? r.dataset.pk : null; }
$('catDup').onclick = () => { $('dupErr').textContent = ''; $('dupQ').value = ''; $('dupDlg').showModal(); drawDup(); };
$('dupClose').onclick = () => $('dupDlg').close();
$('dupQ').oninput = drawDup;
$('dupSeg').onclick = e => { const b = e.target.closest('[data-dk]'); if (b) { dupKind = b.dataset.dk; drawDup(); } };
$('dupList').addEventListener('click', e => { const r = e.target.closest('[data-pk]'); if (!r) return; dupKeep[r.closest('.dupg').dataset.g] = r.dataset.pk; drawDup(); });
$('dupList').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-pk]')) { e.preventDefault(); e.target.click(); } });
$('dupList').addEventListener('click', async e => {
  const ig = e.target.closest('[data-dign]'); if (ig) { const s = dupIgnored(); s.add(ig.dataset.dign); try { await put('settings', 'dup', { ignore: [...s] }); toast('Hidden: marked as different products'); } catch (x) { toast(failMsg(x)); } return; }
  const b = e.target.closest('[data-dmerge]'); if (!b || dupBusy) return;
  const g = dupGroups().find(x => x.key === b.dataset.dmerge); if (!g) return;
  const keep = dupKeepOf(g.key) || dupPick(g, dupUse()), K = D.products[keep], drops = g.ps.filter(p => p.id !== keep);
  if (!(await confirm2(`Merge ${drops.length + 1} products into ${K.code}?`, `Keep: ${K.code} · ${K.name}\nMerge & remove: ${drops.map(p => p.code + ' · ' + p.name).join(', ')}\n\nTheir sizes, prices, photo, stock and every challan / order move into the kept product. Old SKU codes keep scanning.`, 'Merge'))) return;
  dupBusy = true; b.disabled = true; $('dupErr').textContent = '';
  try { const n = await mergeProds(keep, drops.map(p => p.id)); logIt(`Merged ${drops.map(p => p.code).join(', ')} into ${K.code}`); toast(`Merged into ${K.code}` + (n ? ` · ${n} challan/order updated` : '')); }
  catch (x) { $('dupErr').textContent = failMsg(x); } finally { dupBusy = false; drawDup(); dupBadge(); }
});
$('dupAll').onclick = async () => {
  if (dupBusy) return; const use = dupUse(), gs = dupGroups().filter(g => g.kind === 'code'); if (!gs.length) return;
  if (!(await confirm2(`Merge ${gs.length} same-code group(s)?`, 'In each group the product with the most challans / stock / photo (or the one you ticked) is kept; the copy is merged into it and removed. Same-name groups are not touched.', 'Merge all'))) return;
  dupBusy = true; $('dupAll').disabled = true; $('dupErr').textContent = ''; let n = 0;
  try { for (const g of gs) { const keep = (dupKeep[g.key] && g.ps.some(p => p.id === dupKeep[g.key])) ? dupKeep[g.key] : dupPick(g, use); await mergeProds(keep, g.ps.filter(p => p.id !== keep).map(p => p.id)); n++; $('dupTxt').textContent = `Merging… ${n} of ${gs.length}`; }
    logIt(`Merged ${n} duplicate product group(s)`); toast(`${n} group(s) merged`); }
  catch (x) { $('dupErr').textContent = `${n} merged, then stopped: ` + failMsg(x); }
  finally { dupBusy = false; $('dupAll').disabled = false; drawDup(); dupBadge(); }
};
{ const _cat = VIEWS.catalog; VIEWS.catalog = (...a) => { const r = _cat(...a); dupBadge(); if (!dupBusy) drawDup(); return r; }; }
/* ---------- merge one style into another (old style number → new style number, same maal) ---------- */
const mgFind = v => { v = String(v || '').trim().toLowerCase(); if (!v) return null; return V.styleBy[v] || (V.skuBy[v] || {}).p || null; };
function mgDraw() {
  const A = mgFind($('mgOld').value), B = mgFind($('mgNew').value), I = $('mgInfo'); let ok = false, html = '';
  if ($('mgOld').value.trim() && !A) html = `<p class="err">Old style “${esc($('mgOld').value.trim())}” is not in the catalog.</p>`;
  else if ($('mgNew').value.trim() && !B) html = `<p class="err">New style “${esc($('mgNew').value.trim())}” is not in the catalog. Add it in Products first.</p>`;
  else if (A && B && A.id === B.id) html = '<p class="err">Old and new style are the same product.</p>';
  else if (A && B) {
    ok = true; const sz = [...new Set([...(A.sizes || []), ...(B.sizes || [])])].sort(sizeSort), pcs = Object.values(V.pc || {}).filter(p => p.pid === A.id && (p.st === 'in' || p.st === 'dmg')).length;
    const row = s => { const a = V.vt[A.id + '|' + s] || 0, b = V.vt[B.id + '|' + s] || 0; return `<tr><td>${esc(s)}${(B.sizes || []).includes(s) ? '' : ' <small class="note">(new size for ' + esc(B.code) + ')</small>'}</td><td class="n">${num(a)}</td><td class="n${b < 0 ? ' neg' : ''}">${num(b)}</td><td class="n${a + b < 0 ? ' neg' : ''}"><b>${num(a + b)}</b></td></tr>`; };
    const card = (P, t) => `<div class="mgc"><div class="mgt">${t}</div>${thumb(P, 'mgph')}<div><b>${esc(P.code)}</b><br>${esc(P.name || '')}${P.color ? '<br>' + esc(P.color) : ''}<br><small class="note">Stock ${num(pStock(P))}</small></div></div>`;
    html = `<div class="mgcards">${card(A, 'Old · removed')}<span class="mgar" aria-hidden="true">→</span>${card(B, 'New · kept')}</div>
      <table><thead><tr><th>Size</th><th class="n">${esc(A.code)} now</th><th class="n">${esc(B.code)} now</th><th class="n">${esc(B.code)} after</th></tr></thead><tbody>${sz.map(row).join('')}</tbody></table>
      <p class="note">${num(pcs)} piece ID(s) of ${esc(A.code)} keep their old inward date and cost in Aging. ${esc(B.code)} keeps its own name, photo and prices.</p>`;
  }
  if (!html && (A || B)) { const P = A || B; html = `<div class="mgcards"><div class="mgc">${thumb(P, 'mgph')}<div><b>${esc(P.code)}</b><br>${esc(P.name || '')}${P.color ? '<br>' + esc(P.color) : ''}<br><small class="note">Stock ${num(pStock(P))}</small></div></div></div>`; }
  I.innerHTML = html; $('mgGo').disabled = !ok || dupBusy;
}
$('mgOld').oninput = mgDraw; $('mgNew').oninput = mgDraw;
$('catDup').addEventListener('click', () => { $('mgOld').value = ''; $('mgNew').value = ''; $('mgInfo').innerHTML = ''; $('mgGo').disabled = true;
  $('dlStyle').innerHTML = V.prods.map(p => `<option value="${esc(p.code)}">${esc([p.name, p.color].filter(Boolean).join(' · '))}</option>`).join(''); });
$('mgGo').onclick = async () => {
  if (!(admin || (canWrite && canS('catalog', 'd')))) return toast('Only an admin, or a user who may delete products, can merge styles.'); /* R267: merging removes a product */
  const A = mgFind($('mgOld').value), B = mgFind($('mgNew').value); if (!A || !B || A.id === B.id || dupBusy) return;
  if (!(await confirm2(`Merge ${A.code} into ${B.code}?`, `${A.code} · ${A.name || ''}\n→ ${B.code} · ${B.name || ''}\n\nAll stock, challans, orders, piece IDs and aging of ${A.code} move to ${B.code}. ${A.code} is removed. Old ${A.code} labels keep scanning as ${B.code}. This cannot be undone.`, 'Merge'))) return;
  dupBusy = true; $('mgGo').disabled = true; $('dupErr').textContent = '';
  try { const n = await mergeProds(B.id, [A.id]); logIt(`Merged style ${A.code} into ${B.code} (same maal, new style number)`); toast(`${A.code} merged into ${B.code}` + (n ? ` · ${n} challan/order updated` : ''));
    $('mgOld').value = ''; $('mgNew').value = ''; $('mgInfo').innerHTML = ''; }
  catch (x) { $('dupErr').textContent = failMsg(x); } finally { dupBusy = false; mgDraw(); drawDup(); dupBadge(); }
};
/* v1211q: one Download button on Overview (PDF / Excel inside) */
$('ovDl').onclick = () => { $('ovDlBox').hidden = !$('ovDlBox').hidden; };
document.addEventListener('click', e => { if (!e.target.closest('#ovDl')) $('ovDlBox').hidden = true; });
