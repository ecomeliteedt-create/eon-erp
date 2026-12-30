/* Dashboard, reports and AI insights. */
const PERS = RANGES.filter(r => r[0] !== 'all' && r[0] !== 'today' && r[0] !== 'yest');
const prevOf = rg => { const [a, b] = rg; if (a.slice(8) === '01' && a.slice(0, 7) === b.slice(0, 7) && (rg.mon || addDays(b, 1).slice(8) === '01')) { /* only "This month" / "Last month" or a whole month: "Last 7 days" that starts on the 1st is compared with the 7 days before */ const pe = addDays(a, -1), ps = pe.slice(0, 8) + '01', e2 = ps.slice(0, 8) + b.slice(8); return [ps, addDays(b, 1).slice(8) === '01' || e2 > pe ? pe : e2]; } /* a month (or month to date) is compared with the same days of the month before */
  const n = daysBetween(a, b) + 1; return [addDays(a, -n), addDays(a, -1)]; };
function perRange(sel, from, to) { const v = $(sel).value, S = srvToday(); /* the server date, as entries are saved with it (the device date can be a day off) */ if (v === 'all') { const f = V.txns[0]; return [f && f.date < S ? f.date : S, S]; } if (v === 'today') return [S, S]; const r = rangeOf(v, from && $(from).value, to && $(to).value);
  let a = r[0] < '1000' ? (V.txns[0] || { date: S }).date : r[0], b = (v !== 'custom' && r[1] === srvToday()) || r[1] > S ? S : r[1]; if (a > b && v !== 'custom') a = b; const o = [a, b]; o.mon = v === 'month' || v === 'lmonth'; return o; }
/* every live line in a range, signed for sales (out = +, sret = −) */
function linesIn([a, b], fac, types) {
  const out = [];
  V.txns.forEach(t => { if (!live(t) || t.date < a || t.date > b || !types.includes(t.type)) return; const rates = t.type === 'in' || t.type === 'pret' ? lineRates(t) : null;
    const gl = t.type === 'sret' ? ((t.lines || []).find(x => x.loc && x.loc !== DMG) || {}).loc || (facAll().length === 1 ? facAll()[0] : '') : ''; // a damaged sales return sits in Damaged: it belongs to the facility it came back to
    (t.lines || []).forEach((l, i) => { const lf = t.type === 'sret' && l.loc === DMG ? l.rf || gl : l.loc; if (fac && lf !== fac && l.to !== fac) return; if (!fac && myFacs && (!lf || !myFacs.includes(lf)) && !myFacs.includes(l.to)) return; /* v1211v: staff: their facilities */ out.push({ t, l, i, k: l.pid + '|' + l.size, p: D.products[l.pid] || { name: '(deleted)', code: '?' }, q: Math.abs(+l.qty || 0), rate: rates ? rates[i] || 0 : +l.rate || 0 }); }); });
  return out;
}
function salesOf(rg, fac) {
  const L = linesIn(rg, fac, ['out', 'sret']); let units = 0, value = 0, cost = 0, ret = 0, retV = 0, n = new Set(); const by = {};
  L.forEach(x => { const s = x.t.type === 'out' ? 1 : -1, c = x.c = saleCost(x.t, x.i, x.l); // buy cost as it was on the day of the sale / return
    const tr = taxRateOf(x);
    if (s > 0) { units += x.q; n.add(x.t.id); } else { ret += x.q; retV += x.q * tr; }
    value += s * x.q * tr; cost += s * x.q * c; const o = by[x.k] = by[x.k] || { k: x.k, p: x.p, s: x.l.size, q: 0, v: 0, c: 0, r: 0 }; o.q += s * x.q; o.v += s * x.q * tr; o.c += s * x.q * c; if (s < 0) o.r += x.q; });
  return { L, units, value, cost, profit: value - cost, ret, retV, net: units - ret, n: n.size, by };
}
const sgnOf = x => x.t.type === 'pret' ? -1 : 1; // a purchase return is taken off the purchases
const buysOf = (rg, fac) => { const L = linesIn(rg, fac, ['in', 'pret']).filter(x => !isOpening(x.t.party)); /* P18: opening stock is not a purchase */ return { L, units: L.reduce((a, x) => a + sgnOf(x) * x.q, 0), value: L.reduce((a, x) => a + sgnOf(x) * x.q * x.rate, 0), n: new Set(L.map(x => x.t.id)).size }; };
// the sale rate without GST (when rates include GST), so profit is on the taxable value
const taxRateOf = x => { const S = SET(); if (S.incl === false) return x.rate; return x.rate / (1 + gstOf(x.p, x.rate, true) / 100); };
/* v1211v: a SKU's stock: all facilities, or only a staff member's own */
const vtOf = k => myFacs ? myFacs.reduce((a, f) => a + (V.stock[k + '|' + f] || 0), 0) : V.vt[k] || 0;
const sumStock = fac => { let u = 0, v = 0; V.skus.forEach(o => { const q = fac ? V.stock[o.k + '|' + fac] || 0 : myFacs ? myFacs.reduce((x, f) => x + (V.stock[o.k + '|' + f] || 0), 0) : V.vt[o.k] || 0; if (q > 0) { u += q; v += q * unitCost(o.pid, o.s); } }); return { u, v }; };
// Ages are worked out once per data change and day (the dashboard asks for every SKU each time it is drawn).
function ageOf(k) { const T = srvToday(); if (!V._ageM || V._ageT !== T) { V._ageM = new Map(); V._ageT = T; } let r = V._ageM.get(k); if (!r) { r = ageOf0(k); V._ageM.set(k, r); } return r; }
function ageOf0(k) { // the same age as the Aging tab: pieces with IDs by their date, the rest from the oldest purchases still in stock (FIFO)
  const T = srvToday(), out = []; let tracked = 0;
  V.fac.forEach(f => ((V.pcPool || {})[k + '|' + f] || []).forEach(n => { const p = V.pc[n]; if (!p) return; tracked++; out.push({ d: p.since, q: 1, age: Math.max(0, daysBetween(p.since, T)), f }); }));
  let u = Math.max(0, (V.vt[k] || 0) - tracked);
  let skip = tracked; for (const x of V.layers[k] || []) { if (u <= 0) break; const sk = Math.min(x.q, skip); skip -= sk; const q = Math.min(u, x.q - sk); if (q > 0) { out.push({ d: x.d, q, age: Math.max(0, daysBetween(x.d, T)) }); u -= q; } }
  if (u > 0) out.push({ d: T, q: u, age: 0 });
  return out;
}
// The same ages for some facilities only (facs = null: all). Pieces with IDs are counted where they are;
// stock without IDs has no facility in the purchase layers, so it takes its share of every layer.
function ageAt(k, facs) { if (!facs) return ageOf(k); const all = ageOf(k), out = all.filter(x => x.f && facs.includes(x.f)), rest = all.filter(x => !x.f), U = rest.reduce((a, x) => a + x.q, 0);
  const u = Math.min(U, facs.reduce((a, f) => a + Math.max(0, (V.stock[k + '|' + f] || 0) - ((V.pcPool || {})[k + '|' + f] || []).filter(n => V.pc[n]).length), 0));
  if (u > 0) { let c = 0, g = 0; rest.forEach(x => { c += x.q; const q = Math.round(c * u / U) - g; g += q; if (q > 0) out.push({ ...x, q }); }); }
  return out; }

/* ---------- small chart kit (HTML/SVG, theme colours, hover tooltips) ---------- */
const tipEl = () => $('tip');
const tipAt = e => { const t = tipEl(), x = Math.max(8, Math.min(innerWidth - t.offsetWidth - 8, e.clientX + 14)), y = Math.max(8, e.clientY - t.offsetHeight - 10); t.style.left = x + 'px'; t.style.top = y + 'px'; };
document.addEventListener('pointerover', e => { const m = e.target.closest('[data-tip]'); if (!m) return; const t = tipEl(); t.innerHTML = m.dataset.tip; t.hidden = false; tipAt(e); });
document.addEventListener('pointermove', e => { if (!tipEl().hidden) tipAt(e); });
/* Touch: a tap on a bar shows its numbers and they stay until the next tap elsewhere or a scroll (with a finger there is no hover, so they closed at once). */
document.addEventListener('pointerout', e => { if (e.pointerType !== 'touch' && e.target.closest('[data-tip]')) tipEl().hidden = true; });
document.addEventListener('pointerdown', e => { if (!tipEl().hidden && !e.target.closest('[data-tip]')) tipEl().hidden = true; });
document.addEventListener('scroll', () => { const t = tipEl(); if (t && !t.hidden && matchMedia('(hover:none)').matches) t.hidden = true; }, true);
const fmtV = (v, money) => money ? inr0(v) : num(Math.round(v));
const nice = m => { if (m <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(m))), f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
/* vertical columns over time; series = [{n, cls, vals}] (max 2, grouped) */
function colChart(labels, series, money, W) {
  const ph = innerWidth < 700; W = W || (ph ? 380 : 640); /* phone: a narrower chart so the numbers stay readable */
  const H = 220, L = 46, B = 26, T = 10, max = nice(Math.max(1, ...series.flatMap(s => s.vals))), n = labels.length, gw = (W - L - 6) / Math.max(1, n), bw = Math.max(2, Math.min(28, (gw - 4) / series.length - 2));
  const y = v => T + (H - T - B) * (1 - v / max), ticks = [0, max / 2, max];
  let g = ticks.map(t => `<line x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${L - 6}" y="${y(t) + 4}" class="ax" text-anchor="end">${fmtV(t, money).replace('₹', '')}</text>`).join('');
  const step = Math.ceil(n / (ph ? 5 : 8));
  labels.forEach((lb, i) => { const x0 = L + i * gw + (gw - series.length * (bw + 2)) / 2;
    series.forEach((s, j) => { const v = s.vals[i] || 0, h = v > 0 ? Math.max(4, y(0) - y(v)) : 0; /* B3: a small value still shows */ if (h > 0) g += `<path d="M${x0 + j * (bw + 2)},${y(0)}v${-Math.max(0, h - 3)}q0,-3 3,-3h${bw - 6}q3,0 3,3v${Math.max(0, h - 3)}z" class="${s.cls}"/>`; });
    g += `<rect x="${L + i * gw}" y="${T}" width="${gw}" height="${H - T - B}" fill="transparent" data-tip="<b>${esc(esc(lb))}</b>${series.map(s => `<br><i class='sw ${s.cls}'></i>${esc(esc(s.n))}: ${fmtV(s.vals[i] || 0, money)}`).join('')}"/>`;
    if (i % step === 0) g += `<text x="${L + i * gw + gw / 2}" y="${H - 8}" class="ax" text-anchor="middle">${esc(lb)}</text>`; });
  const leg = series.length > 1 ? `<div class="leg">${series.map(s => `<span><i class="sw ${s.cls}"></i>${esc(s.n)} <b>${fmtV(s.vals.reduce((a, v) => a + v, 0), money)}</b></span>`).join('')}</div>` : '';
  return `${leg}<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(series.map(s => s.n).join(' and '))} chart">${g}<line x1="${L}" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="base"/></svg>`;
}
/* ranked horizontal bars as HTML rows */
function barList(rows, money, cls = 's1') {
  const max = Math.max(1, ...rows.map(r => r.v));
  return rows.length ? `<div class="hb">${rows.map(r => `<div class="hbr" data-tip="<b>${esc(esc(r.l))}</b><br>${fmtV(r.v, money)}${r.x ? '<br>' + esc(esc(r.x)) : ''}"${r.go ? ` data-go2="${esc(r.go)}" tabindex="0" role="button"` : ''}><span class="hbl">${esc(r.l).replace(/(\S*-\S*)/g, '<span style="white-space:nowrap">$1</span>') /* a style code is not split at its hyphen */}</span><span class="hbt"><i class="${cls}" style="width:${Math.max(1, r.v / max * 100)}%"></i></span><b>${fmtV(r.v, money)}</b></div>`).join('')}</div>` : '<p class="empty">No data in this period.</p>';
}
function dayBuckets([a, b]) { if (!/^\d{4}-\d{2}-\d{2}$/.test(a || '') || !/^\d{4}-\d{2}-\d{2}$/.test(b || '') || b < a) return { keys: [], key: () => '', lab: () => '' }; /* R236: a blank or reversed range made the monthly loop run forever */ const n = daysBetween(a, b) + 1; if (n <= 45) { const L = []; for (let i = 0; i < n; i++) L.push(addDays(a, i)); return { keys: L, key: d => d, lab: d => a.slice(0, 4) !== b.slice(0, 4) ? fD(d) : shortD(d) /* "22 Nov", with the year across a year-end; was 22/11 */ }; }
  const mon = d => addDays(d, -((pd(d).getDay() + 6) % 7)); /* N73: weeks run Monday to Sunday, like the Inward page */
  if (n <= 200) { const L = []; let d = mon(a); while (d <= b) { L.push(d); d = addDays(d, 7); } return { keys: L, key: d => mon(d), lab: d => shortD(d) + ' – ' + shortD(addDays(d, 6)) }; } /* N20: a clear week, not "wk 06/12" */
  const L = []; let d = a.slice(0, 7); while (d <= b.slice(0, 7)) { L.push(d); const [y, m] = d.split('-').map(Number); d = m === 12 ? (y + 1) + '-01' : y + '-' + pad(m + 1); } return { keys: L, key: x => x.slice(0, 7), lab: x => MON[+x.slice(5, 7) - 1] + ' ' + x.slice(0, 4) }; } /* N20: "Dec 2026", not "Dec 26" */

/* ---------- dashboard ---------- */
VIEWS.dashboard = () => {
  if (!$('dbPer').options.length) { $('dbPer').innerHTML = PERS.map(([v, l]) => `<option value="${v}">${l}</option>`).join(''); $('dbPer').value = lsGet('erpDbPer', '30'); }
  fillSel('dbFac', myFacs ? V.fac.filter(f => myFacs.includes(f)) : V.fac, myFacs ? 'My facilities' : 'All Facilities');
  if (!$('dbFac').dataset.rest) { /* facility and custom dates were lost on reload (only the preset was kept) */ $('dbFac').dataset.rest = 1; const f = lsGet('erpDbFac', ''); if ([...$('dbFac').options].some(o => o.value === f)) $('dbFac').value = f; $('dbFrom').value = lsGet('erpDbFrom', ''); $('dbTo').value = lsGet('erpDbTo', ''); }
  $('dbCust').classList.toggle('hide', $('dbPer').value !== 'custom');
  if ($('dbPer').value === 'custom') fixSwap('dbFrom', 'dbTo'); // F08-005: a From after the To date showed zeros with no word; swap and say so, as the other screens do
  const rg = perRange('dbPer', 'dbFrom', 'dbTo'), pv = prevOf(rg), fac = $('dbFac').value, S = salesOf(rg, fac), P = salesOf(pv, fac), B = buysOf(rg, fac), PB = buysOf(pv, fac), st = sumStock(fac);
  const dl = (a, b, inv) => { if (!b) return a ? '<span class="dl up">new</span>' : ''; const c = (a - b) / Math.abs(b) * 100, good = inv ? c <= 0 : c >= 0; return `<span class="dl ${good ? 'up' : 'dn'}">${c >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(c))}%</span>`; };
  const stockOf = k => fac ? V.stock[k + '|' + fac] || 0 : vtOf(k) || 0; /* the chosen facility's stock (reserved stock is not kept per facility) */ const stFacOf = o => { const q = stockOf(o.k); if (q <= 0) return 'out'; return (fac ? q : myFacs ? Math.min(freeQty(o.k), q) : freeQty(o.k)) <= reorderOf(o.p) ? 'low' : 'ok'; }; /* F08-003: a staff member's own stock, as ovRows does */
  const act = V.skus.filter(o => o.on && V.active.has(o.k)), low = act.filter(o => stFacOf(o) === 'low'), out = act.filter(o => stFacOf(o) === 'out');
  // go = the report or screen behind the number (opens on tap, keeps the period and facility)
  const k = (lab, val, sub, cls = '', go = '') => `<div class="kpi card ${cls}"${go ? ` data-kgo="${go}" tabindex="0" role="button"` : ''}><small>${lab}</small><b>${val}</b><span>${[].concat(sub).filter(Boolean).join(' · ')}</span></div>`;
  const vs = (a, b, inv) => !b ? (a ? 'previous period was zero' : '') : dl(a, b, inv) + ' vs previous'; /* B2: no stray "new vs previous" or trailing dot */
  $('dbKpis').innerHTML = [
    k('UNITS SOLD', num(S.units), [vs(S.units, P.units),`${num(S.n)} ${S.n === 1 ? 'dispatch' : 'dispatches'}`], 'c-org', 'reports/sales'),
    seeMoney ? k('SALES VALUE', inr0(S.value), [vs(S.value, P.value)], 'c-blu', 'reports/sales') : k('NET UNITS', num(S.net), [vs(S.net, P.net)], 'c-blu', 'reports/sales'), /* R269: no sale value without the money right (the device has no sale rates, so it showed ₹0) */
    seeMoney ? k('GROSS PROFIT', inr0(S.profit), [S.value ? pct(S.profit, S.value) + ' margin' : '', vs(S.profit, P.profit)], 'c-grn', 'reports/sales') : k('PIECES RECEIVED', num(B.units), [vs(B.units, PB.units)], 'c-grn', 'reports/inout'),
    k('RETURNS', num(S.ret), [S.units ? `${pct(S.ret, S.units)} of units sold` : '', vs(S.ret, P.ret, 1)], 'c-red', 'reports/returns'),
    seeMoney ? k('STOCK VALUE NOW', inr0(st.v), `${num(st.u)} units in stock`, 'c-ind', 'overview') : k('STOCK UNITS NOW', num(st.u), `${num(act.length)} active SKUs`, 'c-ind', 'overview')
  ].join('');
  // trend
  const bk = dayBuckets(rg), m = {}, inM = {}; bk.keys.forEach(x => { m[x] = 0; inM[x] = 0; });
  // R8-99: the chart shows units sold (gross); returns are shown in their own card, so a day's returns no longer cut the chart
  S.L.forEach(x => { const kk = bk.key(x.t.date); if (kk in m && x.t.type === 'out') m[kk] += x.q; });
  B.L.forEach(x => { const kk = bk.key(x.t.date); if (kk in inM) inM[kk] += sgnOf(x) * x.q; }); /* F08-001: a purchase return comes off the day's receipts, as the card does */
  $('dbTrend').innerHTML = colChart(bk.keys.map(bk.lab), [{ n: 'Received (in)', cls: 's1', vals: bk.keys.map(x => Math.max(0, inM[x])) }, { n: 'Sold (out)', cls: 's2', vals: bk.keys.map(x => Math.max(0, m[x])) }]);
  // top styles
  const sty = {}; Object.values(S.by).forEach(o => { const sk = o.k.slice(0, o.k.indexOf('|')) /* by product, so deleted styles do not add up in one "?" bar */, s = sty[sk] = sty[sk] || { l: o.p.code + ' · ' + o.p.name, v: 0, go: o.p.code }; s.v += o.q; });
  $('dbTop').innerHTML = barList(Object.values(sty).filter(s => s.v > 0).sort((a, b) => b.v - a.v).slice(0, 8));
  // size curve: sold vs stock, share in %
  const sz = {}; V.sizes.forEach(s => sz[s] = { sold: 0, stock: 0 }); Object.values(S.by).forEach(o => { if (sz[o.s]) sz[o.s].sold += Math.max(0, o.q); });
  V.skus.forEach(o => { if (sz[o.s]) sz[o.s].stock += Math.max(0, fac ? V.stock[o.k + '|' + fac] || 0 : vtOf(o.k) || 0); });
  const ts = Object.values(sz).reduce((a, x) => a + x.sold, 0) || 1, tk = Object.values(sz).reduce((a, x) => a + x.stock, 0) || 1, szs = V.sizes.filter(s => sz[s].sold || sz[s].stock);
  $('dbSize').innerHTML = szs.length ? colChart(szs, [{ n: '% of sales', cls: 's2', vals: szs.map(s => sz[s].sold / ts * 100) }, { n: '% of stock', cls: 's1', vals: szs.map(s => sz[s].stock / tk * 100) }], false, 420).replace(/ <b>\d+<\/b><\/span>/g, '</span>') /* only the legend totals: the tooltip keeps its size name, also for sizes like 38 */ + '<p class="note">If a size has a bigger share of stock than of sales, you are overstocked in it.</p>' : '<p class="empty">No data yet.</p>';
  // ageing
  const ag = [['0–30 days', 0, 30], ['31–60 days', 31, 60], ['61–90 days', 61, 90], ['91–180 days', 91, 180], ['180+ days', 181, 1e9]].map(([l, a, b]) => ({ l, a, b, v: 0 }));
  const agF = fac ? [fac] : myFacs || null; /* the chosen facility (or a staff member's own), like the other charts */
  V.skus.forEach(o => ageAt(o.k, agF).forEach(x => { const g = ag.find(g => x.age >= g.a && x.age <= g.b); if (g) g.v += seeMoney ? x.q * unitCost(o.pid, o.s) : x.q; }));
  $('dbAge').innerHTML = barList(ag, seeMoney) + `<p class="note">${seeMoney ? 'Stock value' : 'Units'} by how long it has been in stock (oldest stock sells first).</p>`;
  // category
  const cat = {}; V.skus.forEach(o => { const q = Math.max(0, fac ? V.stock[o.k + '|' + fac] || 0 : vtOf(o.k) || 0); if (!q) return; const c = o.p.cat || 'No category'; cat[c] = (cat[c] || 0) + (seeMoney ? q * unitCost(o.pid, o.s) : q); });
  $('dbCat').innerHTML = barList(Object.entries(cat).map(([l, v]) => ({ l, v })).sort((a, b) => b.v - a.v).slice(0, 8), seeMoney);
  // attention
  const pend = V.txns.filter(t => t.status === 'pending').length, lateSO = Object.values(D.so).filter(o => o.status === 'open' && o.due && o.due < srvToday()).length, latePO = Object.values(D.po).filter(o => o.status === 'open' && o.due && o.due < srvToday()).length;
  const lastSale = {}, saleAf = fac ? [fac] : myFacs || null; /* F08-002: the last sale of the same facilities the Dead stock report uses */ V.txns.forEach(t => { if (t.type === 'out' && live(t)) (t.lines || []).forEach(l => { if (saleAf && !saleAf.includes(l.loc)) return; if (!lastSale[l.pid + '|' + l.size] || t.date > lastSale[l.pid + '|' + l.size]) lastSale[l.pid + '|' + l.size] = t.date; }); });
  const dead = act.filter(o => stockOf(o.k) > 0 && (!lastSale[o.k] || daysBetween(lastSale[o.k], srvToday()) > 90) && ageAt(o.k, fac ? [fac] : myFacs || null).some(x => x.age > 90)).length;
  const broken = V.prods.filter(p => p.active !== false && (p.sizes || []).length > 1).filter(p => { const q = p.sizes.map(s => stockOf(p.id + '|' + s)); return q.some(x => x > 0) && q.some(x => x <= 0); }).length;
  const item = (n, l, go, cls) => n ? `<li><span class="st ${cls}">${num(n)}</span> <a href="${go}">${n === 1 ? l.replace(/^SKUs are/, 'SKU is').replace(/^SKUs had/, 'SKU had').replace(/^entries wait/, 'entry waits').replace(/^sales orders are/, 'sales order is').replace(/^purchase orders are/, 'purchase order is').replace(/^styles have broken size sets/, 'style has a broken size set') : l}</a></li>` : ''; /* B1 */
  $('dbAtt').innerHTML = (item(out.length, 'SKUs are out of stock', '#overview', 'st-out') + item(low.length, 'SKUs are low (at or below re-order level)', '#overview', 'st-low') + item(pend, admin ? 'entries wait for your approval' : 'entries wait for admin approval', '#ops', 'st-low') + item(lateSO, 'sales orders are overdue', '#orders', 'st-out') + (canS('po') ? item(latePO, 'purchase orders are overdue', '#orders', 'st-low') : '') + item(dead, 'SKUs had no sale in 90+ days (dead stock)', '#reports/dead', 'st-low') + item(broken, 'styles have broken size sets', '#reports/broken', 'st-low')) || '<li class="note">Nothing needs attention right now.</li>';
  $('dbLow').innerHTML = out.concat(low).slice(0, 8) /* B38: out of stock first */.map(o => `<li><button type="button" class="lirow click" data-led="${esc(o.k)}"><span class="chip ch-sku">${esc(o.code)}</span> ${esc(o.p.name)} <b class="${stockOf(o.k) <= 0 ? 'neg' : ''}">${stockOf(o.k) <= 0 ? 'out of stock' : num(stockOf(o.k)) + ' in stock'}</b>${V.poPend[o.k] ? ` <span class="note">· ${num(V.poPend[o.k])} on order</span>` : ''}</button></li>`).join('') || '<li class="note">All stock is above re-order levels.</li>';
  $('dbAiBtn').hidden = !aiOk(); if (!aiOk() && !$('dbAi').innerHTML) $('dbAi').innerHTML = '<p class="note">AI insights are not available for your user.</p>';
};
['dbPer', 'dbFac', 'dbFrom', 'dbTo'].forEach(i => $(i).addEventListener('change', () => { if (i === 'dbFrom' || i === 'dbTo') fixSwap('dbFrom', 'dbTo'); if (i === 'dbPer') lsSet('erpDbPer', $('dbPer').value); else lsSet('erpDb' + i.slice(2), $(i).value); if (i !== 'dbFac') { aiSeq++; $('dbAi').innerHTML = ''; } /* the AI text was for the old period */ renderTab(); }));
document.addEventListener('click', e => { const kg = e.target.closest('[data-kgo]'); if (kg) { /* KPI card: carry the dashboard period and facility over to the report */
    if ($('rpPer') && $('rpPer').options.length) { $('rpPer').value = $('dbPer').value; $('rpFrom').value = $('dbFrom').value; $('rpTo').value = $('dbTo').value; if ($('dbFac').value && [...$('rpFac').options].some(o => o.value === $('dbFac').value)) $('rpFac').value = $('dbFac').value; }
    location.hash = kg.dataset.kgo; return; }
  const g = e.target.closest('[data-go2]'); if (g) { location.hash = 'overview'; $('ovQ').value = g.dataset.go2; renderTab(); }
  const l = e.target.closest('#dbLow [data-led]'); if (l) { const [p, s] = l.dataset.led.split('|'); openHist(p, s, ''); } });

/* ---------- AI insights ---------- */
let aiCap = undefined, aiSeq = 0;
const aiOk = () => !local && aiCap !== null && window.cfAi !== false; /* P4: no AI key on the server = no button */
function aiFacts() {
  const aiF = ($('dbFac') || {}).value || '', rg = perRange('dbPer', 'dbFrom', 'dbTo'), S = salesOf(rg, aiF), P = salesOf(prevOf(rg), aiF), st = sumStock(aiF); /* batch 2 bug 82: the Dashboard facility */
  const top = Object.values(S.by).sort((a, b) => b.q - a.q).slice(0, 10).map(o => `${skuCode(o.p, o.s)} ${o.p.name}: ${o.q} sold${seeMoney ? ', profit ' + Math.round(o.v - o.c) : ''}`);
  const act = V.skus.filter(o => o.on && V.active.has(o.k)), low = act.filter(o => status(o) !== 'ok').slice(0, 15).map(o => `${o.code}: stock ${vtOf(o.k) || 0}, reorder ${reorderOf(o.p)}, on order ${V.poPend[o.k] || 0}`);
  const lastSale = {}; V.txns.forEach(t => { if (t.type === 'out' && live(t)) (t.lines || []).forEach(l => lastSale[l.pid + '|' + l.size] = t.date); });
  const dead = act.filter(o => (vtOf(o.k) || 0) > 0 && (!lastSale[o.k] || daysBetween(lastSale[o.k], srvToday()) > 90)).slice(0, 10).map(o => `${o.code}: ${vtOf(o.k)} pcs, last sale ${lastSale[o.k] || 'never'}`);
  const rr = {}; linesIn(rg, '', ['sret']).forEach(x => rr[x.t.reason || 'Other'] = (rr[x.t.reason || 'Other'] || 0) + x.q);
  return [`Period ${rg[0]} to ${rg[1]} (previous period ${prevOf(rg).join(' to ')}).`, `Units sold net: ${S.net} (previous ${P.net}). Returns: ${S.ret} units. ${seeMoney ? `Sales value Rs ${Math.round(S.value)}, gross profit Rs ${Math.round(S.profit)}. Previous sales Rs ${Math.round(P.value)}.` : ''}`,
    `Stock now: ${st.u} units across ${act.length} active SKUs${seeMoney ? ', value Rs ' + Math.round(st.v) : ''}.`, 'Top sellers: ' + (top.join('; ') || 'none'), 'Low or out of stock: ' + (low.join('; ') || 'none'), 'Slow / dead stock: ' + (dead.join('; ') || 'none'), 'Return reasons: ' + (Object.entries(rr).map(([a, b]) => a + ' ' + b).join(', ') || 'none')].join('\n');
}
$('dbAiBtn').onclick = async () => {
  const out = $('dbAi'), b = $('dbAiBtn'), seq = aiSeq; b.disabled = true; out.innerHTML = '<p class="note">Reading your stock and sales…</p>';
  try {
    const sample = aiCap || (aiCap = await claude.use('sample'));
    const lang = { hi: 'Hindi', gu: 'Gujarati' }[LANG] || 'simple English';
    const prompt = `You are an inventory advisor for an Indian garment (ethnic wear) seller. Using ONLY the facts below, write 5 to 7 short, practical bullet points in ${lang}: what is selling, what to re-order (with quantities where you can), what to discount or stop buying, size or return problems, and one risk to watch. No preamble, no headings, each bullet starts with "- ".\n\n${aiFacts()}`;
    let txt = ''; const r = await sample(prompt, { onText: t => { txt = t; if (seq === aiSeq) out.innerHTML = fmtAi(t); } });
    txt = (r && r.text) || txt; if (seq === aiSeq) out.innerHTML = fmtAi(txt) + '<p class="note">AI suggestions from your own numbers. Check before acting.</p>';
  } catch (e) { if (aiCap === undefined) aiCap = null; if (seq === aiSeq) out.innerHTML = `<p class="note">${e && e.code === 'declined' ? 'AI insights were not allowed.' : 'AI insights are not available right now.'}</p>`; }
  b.disabled = false;
};
const fmtAi = t => '<ul class="ai">' + String(t).split('\n').map(l => l.replace(/^\s*[-*•]\s*/, '').trim()).filter(Boolean).map(l => `<li>${esc(l).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')}</li>`).join('') + '</ul>';

/* ---------- reports ---------- */
const money = v => r2(v);
const pidOf = k => k.slice(0, k.indexOf('|')); // style rows are per product: two products with one code, or several deleted ones ("?"), stay apart
const REPORTS = [
  { id: 'sales', g: 'Sales', n: 'Sales summary (day / week / month)', run(rg, f) { const S = salesOf(rg, f), bk = dayBuckets(rg), m = {}; bk.keys.forEach(k => m[k] = { n: new Set(), u: 0, r: 0, v: 0, p: 0 });
      S.L.forEach(x => { const o = m[bk.key(x.t.date)]; if (!o) return; const s = x.t.type === 'out' ? 1 : -1; if (s > 0) { o.n.add(x.t.id); o.u += x.q; } else o.r += x.q; { const tr = taxRateOf(x); o.v += s * x.q * tr; o.p += s * x.q * (tr - x.c); } /* R219: sale value and profit both on the value before GST */ /* profit on the taxable value, as the dashboard (was: GST counted as profit) */ });
      const rows = bk.keys.map(k => [bk.lab(k), m[k].n.size, m[k].u, m[k].r, m[k].u - m[k].r].concat(seeMoney ? [money(m[k].v), money(m[k].p)] : []));
      return { h: ['Period', 'Dispatches', 'Units out', 'Returned', 'Net units'].concat(seeMoney ? ['Sale value', 'Gross profit'] : []), rows, sum: seeMoney ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4], note: seeMoney && SET().incl !== false ? 'Sale value is before GST (the taxable value), the same as on the Dashboard.' : '', chart: { labels: rows.map(r => r[0]), series: [{ n: 'Net units', cls: 's2', vals: rows.map(r => Math.max(0, r[4])) }] } }; } },
  { id: 'inout', g: 'Stock', n: 'Inward vs outward', run(rg, f) { const bk = dayBuckets(rg), m = {}; bk.keys.forEach(k => m[k] = { i: 0, o: 0 });
      V.txns.forEach(t => { if (!live(t) || t.date < rg[0] || t.date > rg[1]) return; const o = m[bk.key(t.date)]; if (!o) return; (t.lines || []).forEach(l => eff(t, l).forEach(([loc, q]) => { if (loc === DMG || (f && loc !== f) || (!f && t.type === 'tr' && (!myFacs || (myFacs.includes(l.loc) && myFacs.includes(l.to)))) || t.type === 'conv') return; if (!f && myFacs && !myFacs.includes(loc)) return; /* staff: only their facilities, like the sales reports */ q > 0 ? o.i += q : o.o -= q; })); });
      const rows = bk.keys.map(k => [bk.lab(k), m[k].i, m[k].o, m[k].i - m[k].o]);
      return { h: ['Period', 'In (pcs)', 'Out (pcs)', 'Net change'], rows, sum: [1, 2, 3], chart: { labels: rows.map(r => r[0]), series: [{ n: 'In', cls: 's1', vals: rows.map(r => r[1]) }, { n: 'Out', cls: 's2', vals: rows.map(r => r[2]) }] } }; } },
  { id: 'topsku', g: 'Sales', n: 'Top selling SKUs', run(rg, f) { const S = salesOf(rg, f), rows = Object.values(S.by).filter(o => o.q > 0).sort((a, b) => b.q - a.q).map((o, i) => [i + 1, skuCode(o.p, o.s), o.p.name, o.s, o.q, f ? V.stock[o.k + '|' + f] || 0 : vtOf(o.k) || 0].concat(seeMoney ? [money(o.v), money(o.v - o.c), o.v ? pct(o.v - o.c, o.v) : ''] : []));
      return { h: ['#', 'SKU code', 'Item', 'Size', 'Net sold', 'Stock now'].concat(seeMoney ? ['Sale value', 'Profit', 'Margin'] : []), rows, sum: seeMoney ? [4, 6, 7] : [4], /* T76: no money column to add up without the money right */ drill: 1, chart: { bars: rows.slice(0, 12).map(r => ({ l: r[1], v: r[4] })) } }; } },
  { id: 'topstyle', g: 'Sales', n: 'Top styles (all sizes together)', run(rg, f) { const S = salesOf(rg, f), m = {}; Object.values(S.by).forEach(o => { const sk = pidOf(o.k), s = m[sk] = m[sk] || { p: o.p, q: 0, v: 0, c: 0, r: 0 }; s.q += o.q; s.v += o.v; s.c += o.c; s.r += o.r; });
      const rows = Object.values(m).filter(s => s.q > 0).sort((a, b) => b.q - a.q).map((s, i) => [i + 1, s.p.code, s.p.name, s.p.cat || '', s.q, s.r, (s.p.sizes || []).reduce((a, z) => a + ((f ? V.stock[s.p.id + '|' + z + '|' + f] : vtOf(s.p.id + '|' + z)) || 0), 0)].concat(seeMoney ? [money(s.v), money(s.v - s.c)] : [])); /* R233: sale value only with the money right */
      return { h: ['#', 'Style', 'Item', 'Category', 'Net sold', 'Returned', 'Stock now'].concat(seeMoney ? ['Sale value', 'Profit'] : []), rows, sum: seeMoney ? [4, 5, 6, 7, 8] : [4, 5, 6], chart: { bars: rows.slice(0, 12).map(r => ({ l: r[1] + ' ' + r[2], v: r[4] })) } }; } },
  { id: 'dead', g: 'Stock', n: 'Dead / slow stock (no sale in 90 days)', noPer: 1, run(rg, f) { const last = {}, af = f ? [f] : myFacs || null; /* last sale and age of the chosen facility too, not only the quantity */ V.txns.forEach(t => { if (t.type === 'out' && live(t)) (t.lines || []).forEach(l => { if ((!af || af.includes(l.loc)) && (!last[l.pid + '|' + l.size] || t.date > last[l.pid + '|' + l.size])) last[l.pid + '|' + l.size] = t.date; }); });
      const rows = V.skus.filter(o => o.on).map(o => ({ o, q: f ? V.stock[o.k + '|' + f] || 0 : vtOf(o.k) || 0, ls: last[o.k], age: ageAt(o.k, af).reduce((m, x) => Math.max(m, x.age), 0) })).filter(x => x.q > 0 && (!x.ls || daysBetween(x.ls, srvToday()) > 90) && x.age > 90)
        .sort((a, b) => b.age - a.age).map(x => [x.o.code, x.o.p.name, x.o.s, x.q, x.ls ? fD(x.ls) : 'Never sold', x.ls ? daysBetween(x.ls, srvToday()) : '', x.age].concat(seeMoney ? [money(x.q * unitCost(x.o.pid, x.o.s))] : []));
      return { h: ['SKU code', 'Item', 'Size', 'Stock', 'Last sale', 'Days since sale', 'Oldest piece (days)'].concat(seeMoney ? ['Value stuck'] : []), rows, sum: seeMoney ? [3, 7] : [3], drill: 0 }; } },
  { id: 'ageing', g: 'Stock', n: 'Stock ageing (FIFO)', noPer: 1, run(rg, f) { const B = [[0, 30], [31, 60], [61, 90], [91, 180], [181, 1e9]], af = f ? [f] : myFacs || null; /* the chosen facility, or a staff member's own */
      const rows = V.skus.map(o => { const b = B.map(() => 0); ageAt(o.k, af).forEach(x => b[B.findIndex(([a, c]) => Math.max(0, x.age) >= a && Math.max(0, x.age) <= c)] += x.q); return [o.code, o.p.name, o.s, ...b, b.reduce((a, v) => a + v, 0)].concat(seeMoney ? [money(b.reduce((a, v) => a + v, 0) * unitCost(o.pid, o.s))] : []); }).filter(r => r[8] > 0);
      return { h: ['SKU code', 'Item', 'Size', '0–30 d', '31–60 d', '61–90 d', '91–180 d', '180+ d', 'Total'].concat(seeMoney ? ['Value'] : []), rows, sum: seeMoney ? [3, 4, 5, 6, 7, 8, 9] : [3, 4, 5, 6, 7, 8], drill: 0 }; } },
  { id: 'size', g: 'Sales', n: 'Size curve (sales vs stock by size)', run(rg, f) { const S = salesOf(rg, f), m = {}; V.sizes.forEach(s => m[s] = { s: 0, k: 0 }); Object.values(S.by).forEach(o => m[o.s] && (m[o.s].s += Math.max(0, o.q))); V.skus.forEach(o => m[o.s] && (m[o.s].k += Math.max(0, (f ? V.stock[o.k + '|' + f] : vtOf(o.k)) || 0)));
      const ts = Object.values(m).reduce((a, x) => a + x.s, 0), tk = Object.values(m).reduce((a, x) => a + x.k, 0), rows = V.sizes.filter(s => m[s].s || m[s].k).map(s => [s, m[s].s, pct(m[s].s, ts), m[s].k, pct(m[s].k, tk), ts && tk ? (m[s].k / tk > m[s].s / ts * 1.3 ? 'Overstocked' : m[s].k / tk < m[s].s / ts * .7 ? 'Understocked' : 'Balanced') : '']);
      return { h: ['Size', 'Sold', '% of sales', 'Stock', '% of stock', 'Signal'], rows, sum: [1, 3], chart: { labels: rows.map(r => r[0]), series: [{ n: 'Sold', cls: 's2', vals: rows.map(r => r[1]) }, { n: 'Stock', cls: 's1', vals: rows.map(r => r[3]) }] } }; } },
  { id: 'broken', g: 'Stock', n: 'Broken size sets', noPer: 1, run(rg, f) { const sq = k => (f ? V.stock[k + '|' + f] : vtOf(k)) || 0; /* the chosen facility */ const rows = V.prods.filter(p => p.active !== false && (p.sizes || []).length > 1).map(p => { const s = p.sizes.slice().sort(sizeSort), have = s.filter(z => sq(p.id + '|' + z) > 0), miss = s.filter(z => sq(p.id + '|' + z) <= 0); return [p.code, p.name, have.map(z => `${z}(${sq(p.id + '|' + z)})`).join(', '), miss.join(', '), have.length + ' / ' + s.length, miss.map(z => V.poPend[p.id + '|' + z] ? z + ': ' + V.poPend[p.id + '|' + z] : '').filter(Boolean).join(', ')]; }).filter(r => r[2] && r[3]);
      return { h: ['Style', 'Item', 'Sizes in stock', 'Sizes missing', 'Available', 'Missing sizes on order'], rows }; } },
  { id: 'cat', g: 'Stock', n: 'Category-wise stock and sales', run(rg, f) { return groupRep(rg, f, o => o.p.cat || 'No category', 'Category'); } },
  { id: 'brand', g: 'Stock', n: 'Brand / vendor-wise stock and sales', run(rg, f) { return groupRep(rg, f, o => o.p.brand || 'No brand', 'Brand'); } },
  { id: 'vendor', g: 'Purchase', admin: 1, n: 'Vendor-wise purchases', run(rg, f) { const m = {}; linesIn(rg, f, ['in', 'pret']).filter(x => !isOpening(x.t.party)).forEach(x => { const vk = venKey(x.t.party) /* one row per vendor, like Vendor outstanding: capitals and extra spaces do not split it */, v = m[vk] = m[vk] || { nm: String(x.t.party || '').trim().replace(/\s+/g, ' ') || '(none)', n: new Set(), q: 0, v: 0, r: 0, rv: 0 }; if (x.t.type === 'in') { v.n.add(x.t.id); v.q += x.q; v.v += x.q * x.rate; } else { v.r += x.q; v.rv += x.q * x.rate; } });
      const rows = Object.entries(m).sort((a, b) => b[1].v - a[1].v).map(([k, v]) => [v.nm, v.n.size, v.q, money(v.v), v.r, money(v.rv), money(v.v - v.rv), v.q ? money(v.v / v.q) : 0]);
      return { h: ['Vendor', 'Challans', 'Pieces bought', 'Purchase value', 'Returned pcs', 'Return value', 'Net purchase', 'Avg rate'], rows, sum: [1, 2, 3, 4, 5, 6], empty: 'No purchases from vendors in this period. Opening stock entries are not counted as vendor purchases.', chart: { bars: rows.slice(0, 10).map(r => ({ l: r[0], v: r[6] })), money: 1 } }; } },
  { id: 'customer', g: 'Sales', n: 'Customer-wise sales and returns', run(rg, f) { const m = {}; salesOf(rg, f).L.forEach(x => { const ck = venKey(x.t.party || 'Walk-in / no customer name'), c = m[ck] = m[ck] || /* N45 */ { nm: String(x.t.party || 'Walk-in / no customer name').trim().replace(/\s+/g, ' '), n: new Set(), q: 0, v: 0, r: 0 }; const tr = taxRateOf(x); /* R233: value before GST, as the other sales reports */ if (x.t.type === 'out') { c.n.add(x.t.id); c.q += x.q; c.v += x.q * tr; } else { c.r += x.q; c.v -= x.q * tr; } });
      const rows = Object.entries(m).sort((a, b) => b[1].v - a[1].v).map(([k, c]) => [c.nm, c.n.size, c.q, c.r, pct(c.r, c.q)].concat(seeMoney ? [money(c.v)] : []));
      return { h: ['Customer', 'Dispatches', 'Units out', 'Returned', 'Return %'].concat(seeMoney ? ['Net sale value'] : []), rows, sum: seeMoney ? [1, 2, 3, 5] : [1, 2, 3], chart: { bars: rows.slice(0, 10).map(r => ({ l: r[0], v: seeMoney ? r[5] : r[2] })), money: seeMoney ? 1 : 0 } }; } }, /* F08-004: without the money right the bars show units out */
  { id: 'fac', g: 'Stock', n: 'Facility-wise stock', noPer: 1, noFac: 1, run() { const rows = [...(myFacs ? V.fac.filter(f => myFacs.includes(f)) : V.fac), ...(myFacs ? [] : [DMG])].map(f => { let s = 0, u = 0, v = 0; V.skus.forEach(o => { const q = V.stock[o.k + '|' + f] || 0; if (q > 0) { s++; u += q; v += q * unitCost(o.pid, o.s); } }); const i = facInfo(f); return [f, f === DMG ? 'Damaged stock' : FAC_TYPE[i.type || 'own'] + (i.type === 'mkt' && i.wh ? ' · WH ' + i.wh : '') + (i.archived ? ' · archived' : ''), i.state || '', i.gstin || '', s, u].concat(seeMoney ? [money(f === DMG ? 0 : v)] : []); }).filter(r => r[4]);
      return { h: ['Facility', 'Type', 'State', 'GSTIN', 'SKUs with stock', 'Units'].concat(seeMoney ? ['Value'] : []), rows, sum: seeMoney ? [4, 5, 6] : [4, 5], chart: { bars: rows.map(r => ({ l: r[0], v: r[5] })) } }; } },
  { id: 'profit', g: 'Sales', admin: 1, n: 'Profit & margin by style', run(rg, f) { const S = salesOf(rg, f), m = {}; Object.values(S.by).forEach(o => { const sk = pidOf(o.k), s = m[sk] = m[sk] || { p: o.p, q: 0, v: 0, c: 0 }; s.q += o.q; s.v += o.v; s.c += o.c; });
      const rows = Object.values(m).filter(s => s.q).sort((a, b) => (b.v - b.c) - (a.v - a.c)).map(s => [s.p.code, s.p.name, s.q, money(s.v), money(s.c), money(s.v - s.c), s.v ? pct(s.v - s.c, s.v) : '']);
      return { h: ['Style', 'Item', 'Net units', 'Sales', 'Cost', 'Gross profit', 'Margin'], rows, sum: [2, 3, 4, 5], chart: { bars: rows.slice(0, 10).map(r => ({ l: r[0], v: r[5] })), money: 1 } }; } },
  { id: 'reorder', g: 'Purchase', n: 'Re-order suggestions (days of cover)', run(rg, f) { const S = salesOf(rg, f), days = Math.max(1, Math.max(1, daysBetween(rg[0], rg[1]) + 1)), cover = +SET().cover || 30;
      const rows = V.skus.filter(o => o.on && V.active.has(o.k)).map(o => { const sold = Math.max(0, (S.by[o.k] || {}).q || 0) /* N1: only SKUs that were ever stocked or sold */, avg = sold / days, st = f ? V.stock[o.k + '|' + f] || 0 : vtOf(o.k) || 0, free = f ? st : st - (V.reserved[o.k] || 0) /* T104: a restricted user's own facilities, not the whole company */, dc = avg ? Math.floor(free / avg) : null, need = Math.max(0, Math.ceil(avg * cover) + reorderOf(o.p) - free - (V.poPend[o.k] || 0)); return { o, sold, avg, st, free, dc, need }; })
        .filter(x => x.need > 0 && (x.sold > 0 || x.free <= reorderOf(x.o.p))).sort((a, b) => (a.dc ?? 1e9) - (b.dc ?? 1e9)).map(x => [x.o.code, x.o.p.name, x.o.s, x.o.p.brand || '', x.st, x.free, x.sold, r2(x.avg), x.dc == null ? '—' : x.dc, reorderOf(x.o.p), V.poPend[x.o.k] || 0, x.need]);
      return { h: ['SKU code', 'Item', 'Size', 'Brand', 'Stock', 'Free', 'Sold in period', 'Avg / day', 'Days of cover', 'Re-order level', 'On order', 'Suggested order'], rows, sum: [4, 5, 6, 10, 11], drill: 0, note: `Totals are for the SKUs in this list only. Suggested order = sales for ${cover} days + re-order level − free stock − already on order. Change the cover days in Stock → ⚙ Stock settings.`, act: seeMoney ? 'po' : null }; } },
  { id: 'abc', g: 'Sales', admin: 1, n: 'ABC analysis (by sale value)', run(rg, f) { const S = salesOf(rg, f), L = Object.values(S.by).filter(o => o.v > 0).sort((a, b) => b.v - a.v), tot = L.reduce((a, o) => a + o.v, 0); let c = 0;
      const rows = L.map(o => { const before = c / tot * 100; c += o.v; const cp = c / tot * 100; return [skuCode(o.p, o.s), o.p.name, o.q, money(o.v), pct(o.v, tot), Math.round(cp * 10) / 10 + '%', before < 80 ? 'A' : before < 95 ? 'B' : 'C']; });
      const cnt = g => rows.filter(r => r[6] === g).length;
      return { h: ['SKU code', 'Item', 'Units', 'Sale value', 'Share', 'Cumulative', 'Class'], rows, sum: [2, 3], note: `A = top 80% of sales (${cnt('A')} SKU${cnt('A') === 1 ? '' : 's'}, never let these run out) · B = next 15% (${cnt('B')}) · C = last 5% (${cnt('C')}, candidates to stop buying).`, drill: 0 }; } },
  { id: 'turn', g: 'Stock', n: 'Sell-through and turnover by style', run(rg, f) { const S = salesOf(rg, f), B = buysOf(rg, f), m = {};
      const g = (p, k) => m[pidOf(k)] = m[pidOf(k)] || { p, rec: 0, sold: 0, stock: (p.sizes || []).reduce((a, z) => a + Math.max(0, (f ? V.stock[p.id + '|' + z + '|' + f] : vtOf(p.id + '|' + z)) || 0), 0) };
      B.L.forEach(x => g(x.p, x.k).rec += x.q); Object.values(S.by).forEach(o => g(o.p, o.k).sold += o.q);
      const span = V.txns.reduce((a, t) => { if (t.date) { if (!a[0] || t.date < a[0]) a[0] = t.date; if (!a[1] || t.date > a[1]) a[1] = t.date; } return a; }, []), from = span[0] && span[0] > rg[0] ? span[0] : rg[0], to = span[1] && span[1] < rg[1] ? span[1] : rg[1], days = Math.max(1, Math.max(1, daysBetween(from, to) + 1)), rows = Object.values(m).filter(x => x.rec || x.sold).map(x => { const sold = Math.max(0, x.sold); /* R244: more returned than sold in the period is 0%, not a minus */ return [x.p.code, x.p.name, x.rec, x.sold, x.stock, pct(sold, sold + x.stock), x.stock ? r2(sold / x.stock * 365 / days) : '—']; }).sort((a, b) => b[3] - a[3]);
      return { h: ['Style', 'Item', 'Received in period', 'Sold in period', 'Stock now', 'Sell-through', 'Turns / year'], rows, sum: [2, 3, 4], note: 'Sell-through = sold ÷ (sold + stock left). Turns per year = how many times the current stock would sell in a year at this pace.' }; } },
  { id: 'compare', g: 'Sales', n: 'This period vs previous period', run(rg, f) { const pv = prevOf(rg), a = salesOf(rg, f), b = salesOf(pv, f), x = buysOf(rg, f), y = buysOf(pv, f);
      const line = (n, u, v, m) => [n, m ? money(u) : u, m ? money(v) : v, m ? money(u - v) : u - v, v ? Math.round((u - v) / Math.abs(v) * 1000) / 10 + '%' : '—'];
      const rows = [line('Dispatches', a.n, b.n), line('Units sold', a.units, b.units), line('Units returned', a.ret, b.ret), line('Net units', a.net, b.net), line('Pieces received', x.units, y.units)].concat(seeMoney ? [line('Sale value', a.value, b.value, 1), line('Gross profit', a.profit, b.profit, 1), line('Purchase value', x.value, y.value, 1)] : []);
      return { h: ['Measure', `${fD(rg[0])} – ${fD(rg[1])}`, `${fD(pv[0])} – ${fD(pv[1])}`, 'Change', 'Change %'], rows }; } },
  { id: 'price', g: 'Purchase', admin: 1, n: 'Buy price history', run(rg, f) { const rows = linesIn(rg, f, ['in']).filter(x => x.rate > 0).sort((a, b) => cmp(a.p.code, b.p.code) || cmp(a.l.size, b.l.size) || cmp(a.t.date, b.t.date)).map(x => [skuCode(x.p, x.l.size), x.p.name, fD(x.t.date), x.t.no, x.t.party || '', x.q, money(x.rate)]);
      return { h: ['SKU code', 'Item', 'Date', 'Challan', 'Vendor', 'Qty', 'Landed rate'], rows, drill: 0 }; } },
  { id: 'outstanding', g: 'Purchase', admin: 1, n: 'Vendor outstanding (purchases vs payments)', noPer: 1, noFac: 1, run() { return vendorBal(); } },
  { id: 'damaged', g: 'Stock', n: 'Damaged stock', noPer: 1, noFac: 1, run() { const why = {}; V.txns.forEach(t => { if (!live(t)) return; (t.lines || []).forEach(l => { if ((t.type === 'dmg') || (t.type === 'sret' && l.cond === 'Damaged')) { const k = l.pid + '|' + l.size; (why[k] = why[k] || new Set()).add(t.reason || TYPE[t.type].n); } }); });
      const rows = V.skus.filter(o => (V.dmg[o.k] || 0) > 0).map(o => [o.code, o.p.name, o.s, V.dmg[o.k], [...(why[o.k] || [])].join(', ')].concat(seeMoney ? [money(V.dmg[o.k] * unitCost(o.pid, o.s))] : []));
      return { h: ['SKU code', 'Item', 'Size', 'Damaged qty', 'Reasons'].concat(seeMoney ? ['Cost value'] : []), rows, sum: seeMoney ? [3, 5] : [3], drill: 0, note: 'Damaged stock is not counted as sellable. Send it back with a Purchase return or write it off with an Adjustment.' }; } },
  { id: 'returns', g: 'Sales', n: 'Returns analysis (by reason)', run(rg, f) { const R = linesIn(rg, f, ['sret']), tot = R.reduce((a, x) => a + x.q, 0), sold = linesIn(rg, f, ['out']).reduce((a, x) => a + x.q, 0), m = {}; R.forEach(x => { const r = m[x.t.reason || 'Other'] = m[x.t.reason || 'Other'] || { n: new Set(), q: 0, d: 0 }; r.n.add(x.t.id); r.q += x.q; if (x.l.cond === 'Damaged') r.d += x.q; });
      const rows = Object.entries(m).sort((a, b) => b[1].q - a[1].q).map(([k, r]) => [k, r.n.size, r.q, pct(r.q, tot), r.d]);
      return { h: ['Reason', 'Returns', 'Units', 'Share', 'Came back damaged'], rows, sum: [1, 2, 4], note: `Return rate in this period: ${pct(tot, sold)} of units dispatched.`, chart: { bars: rows.map(r => ({ l: r[0], v: r[2] })) } }; } },
  { id: 'pending', g: 'Orders', n: 'Pending order lines', noPer: 1, noFac: 1, run() { const rows = []; [...(canS('so') ? [['so', 'Sales']] : []), ...(canS('po') ? [['po', 'Purchase']] : [])].forEach(([k, n]) => Object.values(D[k]).filter(o => o.status === 'open').forEach(o => { const s = V.orderState[o.id]; if (!s || !s.pend) return; Object.entries(s.pend).forEach(([kk, q]) => { if (q <= 0) return; const [pid, z] = kk.split('|'), p = D.products[pid] || { code: '?', name: '?' }; rows.push([n, o.no, o.party || '', o.due ? fD(o.due) : '', o.due && o.due < srvToday() ? 'LATE' : '', skuCode(p, z), p.name, q, vtOf(kk) || 0]); }); }));
      return { h: ['Order type', 'Order', 'Party', 'Due', 'Late', 'SKU code', 'Item', 'Pending qty', 'Stock now'], rows, sum: [7] }; } },
  { id: 'lot', g: 'Purchase', n: 'Lot-wise receipts', run(rg, f) { const rows = linesIn(rg, f, ['in']).filter(x => x.l.lot).map(x => [x.l.lot, fD(x.t.date), x.t.no, x.t.party || '', skuCode(x.p, x.l.size), x.p.name, x.l.loc, x.q]);
      return { h: ['Lot', 'Date', 'Challan', 'Vendor', 'SKU code', 'Item', 'Facility', 'Qty'], rows, sum: [7], note: 'Only inward lines with a lot number are listed.' }; } },
  { id: 'tally', g: 'Accounts', admin: 1, n: 'Tally-ready voucher export', run(rg, f) { const map = { in: 'Purchase', out: 'Sales', sret: 'Credit Note', pret: 'Debit Note' }, rows = [], S0 = SET(), pst = {}; V.txns.forEach(t => { if (live(t) && t.type === 'out' && t.bstate && t.party) pst[venKey(t.party)] = t.bstate; }); /* R218: customer state of a return = the state on that customer's dispatches, as in the GST summary */
      let opN = 0, noH = 0; linesIn(rg, f, ['in', 'out', 'sret', 'pret']).forEach(x => { if (isOpening(x.t.party)) { opN++; return; } /* B14: opening stock is not a purchase voucher */ const p = x.p, sale = x.t.type === 'out' || x.t.type === 'sret', incl = sale ? SET().incl !== false : false /* purchase rates are before GST: the Settings flag for buy rates has no screen, so it is never set */, g = gstOf(p, x.rate, incl), amt = x.q * x.rate, tx = incl ? amt / (1 + g / 100) : amt, tR = money(tx), gR = money(tx * g / 100);
        // R218: a dispatch with a GST invoice goes under its invoice number (the challan number stays in its own column); sales carry the CGST / SGST / IGST split
        const vno = x.t.type === 'out' && D.inv[x.t.id] && D.inv[x.t.id].no ? D.inv[x.t.id].no : x.t.no, bst = sale ? x.t.bstate || (x.t.type === 'sret' && pst[venKey(x.t.party || '')]) || '' : '', sst = sale ? facInfo(x.t.type === 'sret' && x.l.loc === DMG ? x.l.rf || '' : x.l.loc).state || S0.state || '' : '', intra = !bst || !sst || bst.trim().toLowerCase() === sst.trim().toLowerCase(), cg = sale && intra ? r2(gR / 2) : '', sg = sale && intra ? r2(gR - cg) : '', ig = sale && !intra ? gR : '';
        if (!p.hsn) noH++; rows.push([x.t.date.split('-').reverse().join('-'), map[x.t.type], vno, x.t.no, x.t.ref || '', x.t.party || (sale ? 'Cash Sales' : 'Cash Purchase'), p.name + ' ' + skuCode(p, x.l.size), p.hsn || '', x.q, 'Pcs', money(x.q ? tx / x.q : 0), tR, g, gR, cg, sg, ig, r2(tR + gR), x.l.loc] /* total = taxable + GST, both rounded, so the row adds up */); }); /* N8: no blank party; N9: rate before GST so Qty × Rate = Taxable */
      return { h: ['Date', 'Voucher type', 'Voucher no', 'Challan no', 'Reference', 'Party ledger', 'Stock item', 'HSN', 'Qty', 'Unit', 'Rate', 'Taxable value', 'GST %', 'GST amount', 'CGST', 'SGST', 'IGST', 'Total', 'Godown'], rows, note: 'Voucher no is the GST invoice number when the dispatch has one, else the challan number. CGST / SGST / IGST are filled for sales and sales returns (by customer state); for purchases split the GST amount in Tally by the vendor state. A purchase rate already has its share of freight and other charges. ' + (noH ? `⚠ ${num(noH)} line(s) have no HSN code: add it in Products before filing. ` : '') + 'Rate is before GST. No grand total, because purchases and sales must not be added together. Import this sheet into Tally (or send it to your accountant). Ledger and stock item names must match your Tally masters.' + (opN ? ` Opening stock (${num(opN)} lines) is left out: enter it as opening balance of the stock items in Tally, not as a purchase.` : '') }; } },
  { id: 'gst', g: 'Accounts', admin: 1, n: 'GST summary by HSN (outward)', run(rg, f) { const m = {}, S = SET(), pst = {}, noSt = new Set(); V.txns.forEach(t => { if (live(t) && t.type === 'out' && t.bstate && t.party) pst[venKey(t.party)] = t.bstate; }); linesIn(rg, f, ['out', 'sret']).forEach(x => { const bst = x.t.bstate || (x.t.type === 'sret' && pst[venKey(x.t.party || '')]) || '', sst = facInfo(x.t.type === 'sret' && x.l.loc === DMG ? x.l.rf || '' : x.l.loc /* a damaged return: the facility it came back to, not "Damaged" */).state || S.state || ''; if (!bst) noSt.add(x.t.no || x.t.id); const g = gstOf(x.p, x.rate, S.incl !== false), sg = x.t.type === 'out' ? 1 : -1, amt = x.q * x.rate * sg, tx = S.incl !== false ? amt / (1 + g / 100) : amt, intra = !bst || !sst || bst.trim().toLowerCase() === sst.trim().toLowerCase(), k = (x.p.hsn || 'No HSN') + '|' + g;
        const o = m[k] = m[k] || { q: 0, tx: 0, c: 0, i: 0 }; o.q += sg * x.q; o.tx += tx; if (intra) o.c += tx * g / 200; else o.i += tx * g / 100; });
      /* R217: a transfer between facilities in different states (or under different GSTINs) is a supply between distinct persons: outward at the sending facility, IGST across states. Same state and same GSTIN: not a supply. Only a value stored on the line is used; none is made up. The value on a transfer line is before tax, whatever the sales "rates include GST" setting says. */
      let trIn = 0; const trNo = new Set();
      linesIn(rg, f, ['tr']).forEach(x => { if (f && x.l.loc !== f) return; const sk = trSupply(x.l.loc, x.l.to, x.l), inter = sk === 'i'; if (!sk) return;
        if (!(x.rate > 0)) { trNo.add(x.t.no || x.t.id); return; } const g = gstOf(x.p, x.rate, false), tx = x.q * x.rate, k = (x.p.hsn || 'No HSN') + '|' + g, o = m[k] = m[k] || { q: 0, tx: 0, c: 0, i: 0 }; trIn++; o.q += x.q; o.tx += tx; if (inter) o.i += tx * g / 100; else o.c += tx * g / 200; });
      const rows = Object.entries(m).map(([k, o]) => { const [h, g] = k.split('|'); return [h, g + '%', o.q, money(o.tx), money(o.c), money(o.c), money(o.i), money(o.tx + 2 * o.c + o.i)]; });
      return { h: ['HSN', 'GST rate', 'Net qty', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Total'], rows, sum: [2, 3, 4, 5, 6, 7], note: (noSt.size ? `⚠ ${noSt.size} entr${noSt.size === 1 ? 'y has' : 'ies have'} no customer state (${[...noSt].slice(0, 5).join(', ')}${noSt.size > 5 ? '…' : ''}): counted as same state (CGST+SGST). Add the customer state on those dispatches for correct IGST. ` : '') + 'Sales returns are subtracted. Customer state decides CGST+SGST (same state) or IGST. Clothing GST by price (5% / 18%) is set in Admin → Settings.' + (trIn ? ' Transfers between facilities in different states (or with different GSTINs) are counted as outward at the sending facility.' : '') + (trNo.size ? ` Transfers between facilities without tax value (inter-state and same-state): ${trNo.size} (${[...trNo].slice(0, 5).join(', ')}${trNo.size > 5 ? '…' : ''}): not in the figures above.` : '') }; } }
];
function groupRep(rg, f, key, lab) { const S = salesOf(rg, f), m = {}; V.skus.forEach(o => { const g = m[key(o)] = m[key(o)] || { s: 0, u: 0, v: 0, q: 0, sv: 0 }; const st = Math.max(0, f ? V.stock[o.k + '|' + f] || 0 : vtOf(o.k) || 0); if (st) g.s++; g.u += st; g.v += st * unitCost(o.pid, o.s); const b = S.by[o.k]; if (b) { g.q += b.q; g.sv += b.v; } });
  const have = new Set(V.skus.map(o => o.k)); Object.values(S.by).forEach(b => { if (have.has(b.k)) return; /* sold, then the SKU was deleted: its sales still count */ const gk = D.products[pidOf(b.k)] ? key(b) : '(deleted products)', g = m[gk] = m[gk] || { s: 0, u: 0, v: 0, q: 0, sv: 0 }; g.q += b.q; g.sv += b.v; });
  const rows = Object.entries(m).filter(([, g]) => g.u || g.q).sort((a, b) => b[1].u - a[1].u).map(([k, g]) => [k, g.s, g.u].concat(seeMoney ? [money(g.v)] : [], [g.q], seeMoney ? [money(g.sv)] : [], [g.u ? Math.round(g.q / g.u * 10000) / 100 : 0])); /* R233: sale value for money staff only */
  return { h: [lab, 'SKUs in stock', 'Stock units'].concat(seeMoney ? ['Stock value'] : [], ['Sold in period'], seeMoney ? ['Sale value'] : [], ['Sold as % of stock']), rows, sum: seeMoney ? [1, 2, 3, 4, 5] : [1, 2, 3, 4], pctCol: { col: seeMoney ? 6 : 4, num: seeMoney ? 4 : 3, den: 2 }, chart: { bars: rows.slice(0, 10).map(r => ({ l: r[0], v: r[2] })) } };
}
// Vendor names are matched without capitals or extra spaces ("Ravi Traders" = "ravi  traders ").
const venKey = n => String(n || '(none)').trim().replace(/\s+/g, ' ').toLowerCase();
function vendorBal() { const m = {}, nm = {}; const row = n => { const k = venKey(n); nm[k] = nm[k] || String(n || '(none)').trim() || '(none)'; return m[k] = m[k] || { b: 0, r: 0, p: 0, last: '' }; };
  V.txns.forEach(t => { if (!live(t) || !['in', 'pret'].includes(t.type) || isOpening(t.party)) return; const v = row(t.party); const val = lineRates(t).reduce((a, r, i) => a + r * Math.abs(+t.lines[i].qty || 0), 0); t.type === 'in' ? v.b += val : v.r += val; });
  Object.values(D.pay).forEach(p => { const v = row(p.party); v.p += +p.amt || 0; if (p.date > v.last) v.last = p.date; });
  const rows = Object.entries(m).map(([k, v]) => [nm[k], money(v.b), money(v.r), money(v.p), money(v.b - v.r - v.p), v.last ? fD(v.last) : '']).sort((a, b) => b[4] - a[4]);
  return { h: ['Vendor', 'Purchases', 'Returns', 'Paid', 'Balance due', 'Last payment'], rows, sum: [1, 2, 3, 4], empty: 'No purchases from vendors. Opening stock entries are not counted as vendor purchases.' };
}
let rpId = 'sales', rpLast = null;
const visReps = () => REPORTS.filter(r => seeMoney || !r.admin);
VIEWS.reports = () => {
  const h = location.hash.split('/')[1]; if (h && REPORTS.some(r => r.id === h)) rpId = h;
  if (!visReps().some(r => r.id === rpId)) rpId = 'sales';
  const gs = [...new Set(visReps().map(r => r.g))];
  $('rpList').innerHTML = gs.map(g => `<p class="rpg">${esc(g)}</p>` + visReps().filter(r => r.g === g).map(r => `<button data-rp="${r.id}" class="${r.id === rpId ? 'on' : ''}">${esc(r.n)}</button>`).join('')).join('');
  if (!$('rpPer').options.length) { $('rpPer').innerHTML = RANGES.map(([v, l]) => `<option value="${v}">${l}</option>`).join(''); $('rpPer').value = '30'; }
  fillSel('rpFac', myFacs ? V.fac.filter(f => myFacs.includes(f)) : V.fac, myFacs ? 'My facilities' : 'All Facilities');
  const R = REPORTS.find(r => r.id === rpId), rg = perRange('rpPer', 'rpFrom', 'rpTo');
  $('rpPerW').classList.toggle('hide', !!R.noPer); $('rpCust').classList.toggle('hide', $('rpPer').value !== 'custom' || !!R.noPer);
  $('rpFac').classList.toggle('hide', !!R.noFac); /* no facility box on reports that are not per facility */
  $('rpTitle').textContent = R.n; $('rpRange').textContent = (R.noPer ? 'As of today' : `${fD(rg[0])} – ${fD(rg[1])}`) + ($('rpFac').value && !R.noFac ? ' · ' + $('rpFac').value : '');
  const cu = !R.noPer && $('rpPer').value === 'custom', cf = $('rpFrom').value, ct = $('rpTo').value, bad = cu && cf && ct && cf > ct; /* B11/B12 */
  let x; if (bad) x = { h: ['Date range'], rows: [], empty: 'The From date is after the To date. Change the dates.' }; else try { x = R.run(rg, R.noFac ? '' : $('rpFac').value); if (cu && (!cf || !ct)) x.note = 'Pick both the From and To dates. ' + (!cf && !ct ? 'Showing all time for now.' : !cf ? 'No From date: showing from the first entry.' : 'No To date: showing up to today.') + (x.note ? ' ' + x.note : ''); } catch (e) { console.error(e); x = { h: ['Error'], rows: [['Could not build this report.']] }; }
  rpLast = { ...x, sheet: R.n, title: R.n + (R.noPer ? '' : ` ${fD(rg[0])} - ${fD(rg[1])}`) + ($('rpFac').value && !R.noFac ? ' · ' + $('rpFac').value : '') /* the facility is in the title and the file name too */ }; /* N12: same dates as the screen */ if (!x.empty && R.noPer) rpLast.empty = x.empty = 'No records.'; /* N44 */
  if (x.sum && x.rows.length) rpLast.foot = x.h.map((_, i) => i === 0 ? 'Total' : x.sum.includes(i) && x.rows.every(r => typeof r[i] === 'number') ? r2(x.rows.reduce((a, r) => a + r[i], 0)) : '');
  if (rpLast.foot && x.pctCol) { const P = x.pctCol, n = rpLast.foot[P.num], d = rpLast.foot[P.den]; rpLast.foot[P.col] = d ? Math.round(n / d * 10000) / 100 : 0; } /* B19: overall %, not a sum */
  const c = x.chart; $('rpChart').innerHTML = !c ? '' : c.bars ? barList(c.bars, c.money) : colChart(c.labels, c.series, c.money); $('rpChart').hidden = !c || !x.rows.length;
  $('rpNote').textContent = x.note || ''; $('rpAct').innerHTML = x.act === 'po' && x.rows.length && canWrite && canS('po', 'a') /* only who may add purchase orders */ ? '<button class="b-ind" id="rpToPo">Create purchase order from suggestions</button>' : '';
  const el = $('tRep'), lim = LIM.tRep || 200; el.classList.add('cardt');
  el.tHead.innerHTML = '<tr>' + x.h.map((hh, i) => `<th class="${typeof (x.rows[0] || [])[i] === 'number' ? 'n' : ''}">${esc(hh)}</th>`).join('') + '</tr>';
  el.tBodies[0].innerHTML = x.rows.length ? x.rows.slice(0, lim).map(r => `<tr${x.drill != null ? ` class="click" data-drill="${esc(r[x.drill])}"` : ''}>${r.map((v, ci) => `<td class="${typeof v === 'number' ? 'n' : ''}"${typeof v === 'string' && /^\d{2}[-\/ ]/.test(v) && v.length <= 12 ? ' style="white-space:nowrap"' : ''} data-l="${esc(colL(x.h[ci] || ''))}">${typeof v === 'number' ? (Number.isInteger(v) ? num(v) : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) : esc(v)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${x.h.length}" class="empty">${esc(x.empty || 'Nothing to show for this period.')}</td></tr>`;
  el.tFoot.innerHTML = rpLast.foot ? '<tr>' + rpLast.foot.map((v, ci) => `<td class="${typeof v === 'number' ? 'n' : ''}" data-l="${esc(colL(x.h[ci] || ''))}"><b>${typeof v === 'number' ? (Number.isInteger(v) ? num(v) : NF2.format(v)) : esc(v)}</b></td>`).join('') + '</tr>' : ''; /* B15: totals use the same 2 decimals as the rows */
  $('tRepMore').innerHTML = x.rows.length > lim ? `<span class="note">Showing ${num(lim)} of ${num(x.rows.length)} (export has all)</span> <button data-more="tRep">Show more</button>` : x.rows.length ? `<span class="note">${num(x.rows.length)} ${x.rows.length === 1 ? 'row' : 'rows'}</span>` : '';
};
EXPORTS.reports = () => rpLast;
$('rpList').onclick = e => { const b = e.target.closest('[data-rp]'); if (b) { rpId = b.dataset.rp; LIM.tRep = 200; history.pushState(null, '', '#reports/' + rpId); renderTab(); setTitle(); } }; /* P76: Back returns to the Reports menu */
['rpPer', 'rpFac', 'rpFrom', 'rpTo'].forEach(i => $(i).addEventListener('change', renderTab));
$('tRep').addEventListener('click', e => { const r = e.target.closest('[data-drill]'); if (!r) return; const o = V.skuBy[r.dataset.drill.toLowerCase()]; if (o) openHist(o.pid, o.s, ''); });
document.addEventListener('click', e => { if (e.target.id !== 'rpToPo') return; const R = REPORTS.find(r => r.id === 'reorder'), x = R.run(perRange('rpPer', 'rpFrom', 'rpTo'), $('rpFac').value);
  const lines = x.rows.map(r => { const o = V.skuBy[String(r[0]).toLowerCase()]; return o ? { code: o.code, pid: o.pid, size: o.s, qty: r[11], rate: buyOf(o.pid, o.s) || r2(V.last[o.k]) || '' /* the plain buy price first: V.last has the freight share mixed in */ } : null; }).filter(Boolean);
  if (!lines.length) return toast('No SKU in this report needs an order. Change the period or the facility.'); // batch 2 bug 74
  openEntry('po', null, { lines }); });
