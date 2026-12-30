/* Language, theme, search palette, notifications, quick scan, keyboard, boot. Loaded last. */

/* ---------- language ---------- */
const I18N = {
  en: { t_dashboard: 'Dashboard', t_overview: 'Stock Overview', t_inward: 'Inward Stock', t_outward: 'Outward Stock', t_ops: 'Returns & Transfers', t_orders: 'Orders', t_catalog: 'Products', t_reports: 'Reports', t_ledger: 'Stock Ledger', t_finance: 'Finance', t_admin: 'Admin Panel', t_scan: 'Quick Scan', t_aging: 'Aging & cost', t_store: 'Store', t_returns: 'Returns', t_chat: 'Chat', settings: 'Settings',
    k_sku: 'TOTAL SKUS', k_sku2: 'Active products × sizes', k_stock: 'TOTAL AVAILABLE STOCK', k_stock2: 'Units across all facilities', k_low: 'LOW STOCK ALERT', k_low2: 'Click to see the list', k_out: 'OUT OF STOCK', k_out2: 'Click to see the list', k_val: 'TOTAL STOCK VALUE',
    all: 'All', instock: 'In Stock', lowstock: 'Low Stock', outstock: 'Out of Stock', lock: 'Lock', signout: 'Sign out', search: 'Search' },
  hi: { t_dashboard: 'डैशबोर्ड', t_overview: 'स्टॉक ओवरव्यू', t_inward: 'आवक स्टॉक', t_outward: 'जावक स्टॉक', t_ops: 'रिटर्न और ट्रांसफर', t_orders: 'ऑर्डर', t_catalog: 'प्रोडक्ट्स', t_reports: 'रिपोर्ट', t_ledger: 'स्टॉक लेजर', t_finance: 'फाइनेंस', t_admin: 'एडमिन पैनल', t_scan: 'क्विक स्कैन', t_aging: 'एजिंग और लागत', t_store: 'स्टोर', t_returns: 'रिटर्न', t_chat: 'चैट', settings: 'सेटिंग्स',
    k_sku: 'कुल SKU', k_sku2: 'चालू प्रोडक्ट × साइज़', k_stock: 'कुल उपलब्ध स्टॉक', k_stock2: 'सभी गोदामों में यूनिट', k_low: 'कम स्टॉक अलर्ट', k_low2: 'लिस्ट देखने के लिए क्लिक करें', k_out: 'स्टॉक खत्म', k_out2: 'लिस्ट देखने के लिए क्लिक करें', k_val: 'कुल स्टॉक वैल्यू',
    all: 'सभी', instock: 'स्टॉक में', lowstock: 'कम स्टॉक', outstock: 'स्टॉक खत्म', lock: 'लॉक', signout: 'साइन आउट', search: 'खोजें' },
  gu: { t_dashboard: 'ડેશબોર્ડ', t_overview: 'સ્ટોક ઓવરવ્યૂ', t_inward: 'આવક સ્ટોક', t_outward: 'જાવક સ્ટોક', t_ops: 'રિટર્ન અને ટ્રાન્સફર', t_orders: 'ઓર્ડર', t_catalog: 'પ્રોડક્ટ્સ', t_reports: 'રિપોર્ટ', t_ledger: 'સ્ટોક લેજર', t_finance: 'ફાઇનાન્સ', t_admin: 'એડમિન પેનલ', t_scan: 'ક્વિક સ્કેન', t_aging: 'એજિંગ અને ખર્ચ', t_store: 'સ્ટોર', t_returns: 'રિટર્ન', t_chat: 'ચેટ', settings: 'સેટિંગ્સ',
    k_sku: 'કુલ SKU', k_sku2: 'ચાલુ પ્રોડક્ટ × સાઇઝ', k_stock: 'કુલ ઉપલબ્ધ સ્ટોક', k_stock2: 'બધા ગોડાઉનમાં યુનિટ', k_low: 'ઓછો સ્ટોક એલર્ટ', k_low2: 'યાદી જોવા ક્લિક કરો', k_out: 'સ્ટોક પૂરો', k_out2: 'યાદી જોવા ક્લિક કરો', k_val: 'કુલ સ્ટોક વેલ્યુ',
    all: 'બધા', instock: 'સ્ટોકમાં', lowstock: 'ઓછો સ્ટોક', outstock: 'સ્ટોક પૂરો', lock: 'લોક', signout: 'સાઇન આઉટ', search: 'શોધો' }
};
let LANG = lsGet('erpLang', 'en'); if (!I18N[LANG]) LANG = 'en';
function T(k) { return (I18N[LANG] || I18N.en)[k] || I18N.en[k] || k; }
function applyLang() { document.documentElement.lang = LANG; document.querySelectorAll('[data-i18n]').forEach(el => el.textContent = T(el.dataset.i18n)); $('lang').value = LANG; if (typeof setTitle === 'function') setTitle(); /* the browser tab title follows the language */ }
/* P121-P140: full Hindi / Gujarati screen text lives in js/i18n.js (big), loaded only when that language is chosen. */
const loadI18n = () => { if (LANG === 'en' || window.i18nApply || document.getElementById('i18nJs')) return; const me = document.querySelector('script[src*="js/app.js"],script[src*="js/core.js"]'), v = me ? (me.src.split('v=')[1] || '') : ''; const sc = document.createElement('script'); sc.id = 'i18nJs'; sc.src = 'js/i18n.js?v=' + v; sc.onerror = () => { sc.remove(); toast('Could not load the language file. Check the connection and choose the language again.'); }; /* a failed load is taken out, so the next choice tries again */ document.head.appendChild(sc); };
$('lang').onchange = () => { LANG = $('lang').value; lsSet('erpLang', LANG); applyLang(); refresh(); loadI18n(); };
loadI18n();
HOOKS.push(applyLang);

/* ---------- theme: light / dark / auto ---------- */
const root = document.documentElement; let theme = 'auto', viewerTh = root.dataset.theme || '';
try { theme = localStorage.getItem('erpTheme') || 'auto'; } catch (e) {}
function applyTheme() {
  if (theme === 'auto') { if (viewerTh) root.dataset.theme = viewerTh; else delete root.dataset.theme; } else root.dataset.theme = theme;
  $('thm').querySelectorAll('button').forEach(b => { const on = b.dataset.th === theme; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}
new MutationObserver(() => { const v = root.dataset.theme || ''; if (theme === 'auto') viewerTh = v; else if (v !== theme) { viewerTh = v; applyTheme(); } }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
$('thm').onclick = e => { const b = e.target.closest('[data-th]'); if (!b) return; theme = b.dataset.th; try { localStorage.setItem('erpTheme', theme); } catch (x) {} applyTheme(); };
applyTheme();

/* ---------- KPI shortcuts ---------- */
document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (!g || g.closest('#v-yamuna,#yjbar,dialog.yjdlg')) return; /* Yamuna Ji's own links */ ovSeg = OVF.seg = g.dataset.go; saveOvF(); if (tab !== 'overview') location.hash = 'overview'; else renderTab(); });

/* ---------- global search (Ctrl+K) ---------- */
const EON_ACTIONS = () => [['New inward challan', () => openEntry('in'), canWrite && canS('in', 'a')], ['New dispatch', () => openEntry('out'), canWrite && canS('out', 'a')], ['New sales return', () => openEntry('sret'), canWrite && canS('sret', 'a')], ['New transfer', () => openEntry('tr'), canWrite && canS('tr', 'a')],
  ['New sales order', () => openEntry('so'), canWrite && canS('so', 'a')], ['New purchase order', () => openEntry('po'), canWrite && canS('po', 'a')], ['New product', () => openProduct(null), canWrite && canS('catalog', 'a')], ['Physical stock count', () => openCount(), canWrite && canS('count', 'a')], ['New purchase return', () => openEntry('pret'), canWrite && canS('pret', 'a')], ['New damage entry', () => openEntry('dmg'), canWrite && canS('dmg', 'a')], ['New adjustment', () => openEntry('adj'), canWrite && canS('adj', 'a')], ['New SKU change', () => openEntry('conv'), canWrite && canS('conv', 'a')]];
/* EON actions and reports only for people of the EON company (another company's user must not be offered them) */
const ACTIONS = () => [...(coOK('eon') ? EON_ACTIONS() : []), ['Lock screen', () => lockNow(), true],
  ...TABS.filter(t => admin || tabOK(t)).map(t => ['Go to ' + (I18N.en['t_' + t] ? T('t_' + t) : CO_NAME[t] || t), () => location.hash = t, true]), ...(coOK('eon') && canS('reports') ? REPORTS : []).filter(r => seeMoney || !r.admin).map(r => ['Report: ' + r.n, () => location.hash = 'reports/' + r.id, true])].filter(a => a[2]);
/* the company whose own search is used: the open one; a user outside EON always gets their own company's */
const palCo = () => PAL_CO[tab] && coOK(tab) ? tab : !coOK('eon') ? Object.keys(PAL_CO).find(coOK) || '' : '';
let palSeq = 0;
async function drawCoPal(co) {
  const my = ++palSeq, q = $('palQ').value.trim(); palHits = []; palI = 0;
  let H, err = '';
  try { H = await PAL_CO[co](q); } catch (e) { H = []; err = (e && e.message) || 'Search did not work. Try again.'; }
  if (my !== palSeq) return; // a newer letter was typed
  palHits = H; paintPal(); if (err) $('palList').innerHTML = `<li class="note" style="padding:12px">${esc(err)}</li>`;
}
let palHits = [], palI = 0;
function openPal() { $('palQ').value = ''; { const el = $('palQ'), co = palCo(); el.dataset.ph = el.dataset.ph || el.placeholder; el.placeholder = co ? 'Search ' + CO_NAME[co] + ' screens, parties, document numbers…' : el.dataset.ph; } drawPal(); $('palDlg').showModal(); $('palQ').focus(); }
function drawPal() {
  const co = palCo(); if (co) return drawCoPal(co);
  palSeq++;
  const q = $('palQ').value.trim().toLowerCase(), H = [];
  if (q) {
    const seeSku = admin || ['overview', 'scan', 'catalog', 'ledger'].some(k => canS(k)); // search shows only what the role may view (it showed every challan, order and SKU)
    if (seeSku) { const pn = pcNum(q), pc = pn && V.pc[pn]; if (pc) H.push({ ic: '🏷', t: pcCode(pn), s: `${(D.products[pc.pid] || {}).name || ''} · ${pc.size} · ${pcStTxt(pc)}`, go: () => openPiece(pn) }); }
    const SK = !seeSku ? [] : V.skus.filter(o => (o.code + ' ' + o.p.name + ' ' + (o.p.color || '') + ' ' + (o.p.mkt || '') + ' ' + (o.p.brand || '') + ' ' + (o.p.cat || '') + ' ' + ((o.p.skuS || {})[o.s] || '') + ' ' + Object.keys(o.p.alias || {}).filter(c => (o.p.alias || {})[c] === o.s).join(' ')).toLowerCase().includes(q)); /* R221: brand, custom marketplace SKU and old codes too */ if (SK.length > 8) H.push({ ic: '⋯', t: `${num(SK.length)} SKUs match: showing 8`, s: 'Open them all in Stock Overview', go: () => { location.hash = 'overview'; setTimeout(() => { $('ovQ').value = $('palQ').value; renderTab(); }, 0); } }); /* N36 */ SK.slice(0, 8).forEach(o => H.push({ ic: '▦', t: o.code, s: `${o.p.name} · stock ${num(vtOf(o.k) || 0)}${o.on ? '' : ' · archived'}`, go: () => openHist(o.pid, o.s, '') }));
    V.txns.filter(t => canS(t.type) && (!myFacs || (t.lines || []).some(l => myFacs.includes(l.loc) || myFacs.includes(l.to))) && [t.no, t.party, t.ref].join(' ').toLowerCase().includes(q)).slice(-8).reverse().forEach(t => H.push({ ic: '▤', t: `${TYPE[t.type].n} ${t.no}`, s: `${fD(t.date)} · ${t.party || ''}${t.status && t.status !== 'ok' ? ' · ' + t.status : ''}`, go: () => openView(t.id) }));
    ['so', 'po'].filter(k => canS(k)).forEach(k => Object.values(D[k]).filter(o => [o.no, o.party].join(' ').toLowerCase().includes(q)).slice(0, 4).forEach(o => H.push({ ic: '◫', t: `${TYPE[k].n} ${o.no}`, s: `${o.party || ''} · ${o.status}`, go: () => openView(o.id, k) })));
    V.parties.filter(p => p.toLowerCase().includes(q) && tabOK(V.vendors.includes(p) ? 'inward' : 'outward')).slice(0, 4).forEach(p => H.push({ ic: '☺', t: p, s: 'Show challans for this party', go: () => { const isV = V.vendors.includes(p); location.hash = isV ? 'inward' : 'outward'; setTimeout(() => { $(isV ? 'inQ' : 'outQ').value = p; renderTab(); }, 0); } }));
  }
  ACTIONS().filter(a => !q || a[0].toLowerCase().includes(q)).slice(0, q ? 6 : 12).forEach(a => H.push({ ic: '→', t: a[0], s: '', go: a[1] }));
  palHits = H; palI = 0; paintPal();
}
function paintPal() { $('palList').innerHTML = palHits.map((h, i) => `<li><button data-pi="${i}" class="${i === palI ? 'on' : ''}"><span class="pi">${h.ic}</span><span><b>${esc(h.t)}</b>${h.s ? `<small class="small">${esc(h.s)}</small>` : ''}</span></button></li>`).join('') || '<li class="note" style="padding:12px">Nothing found.</li>'; }
const palGo = i => { const h = palHits[i]; if (!h) return; $('palDlg').close(); setTimeout(h.go, 0); };
$('palQ').oninput = drawPal;
$('palQ').onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); $('palDlg').close(); return; } if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); palI = (palI + (e.key === 'ArrowDown' ? 1 : -1) + palHits.length) % Math.max(1, palHits.length); paintPal(); $('palList').querySelector('.on')?.scrollIntoView({ block: 'nearest' }); } else if (e.key === 'Enter') { e.preventDefault(); palGo(palI); } };
$('palList').onclick = e => { const b = e.target.closest('[data-pi]'); if (b) palGo(+b.dataset.pi); };
$('searchBtn').onclick = openPal;

/* ---------- notifications ---------- */
function notes() {
  const N = [], act = V.skus.filter(o => o.on && V.active.has(o.k)), stOf = o => myFacs ? ((vtOf(o.k) || 0) <= 0 ? 'out' : Math.min(freeQty(o.k), vtOf(o.k) || 0) <= reorderOf(o.p) ? 'low' : 'ok') : status(o) /* F13-003: stock kept for orders is taken off, as on the Overview (views.js) */, low = tabOK('overview') ? act.filter(o => stOf(o) === 'low').length : 0, out = tabOK('overview') ? act.filter(o => stOf(o) === 'out').length : 0; /* R336: stock alerts only for overview viewers, on the staff member's own facilities */
  if (admin) { const p = V.txns.filter(t => t.status === 'pending'); if (p.length) N.push({ c: 'st-low', t: `${p.length} entr${p.length > 1 ? 'ies' : 'y'} waiting for your approval`, go: () => { location.hash = 'ops/pending'; } });
    const r = typeof window.cfSerial === 'function' ? 0 : Object.keys(D.seen).filter(i => !D.team[i]).length; if (r) N.push({ c: 'st-low', t: `${r} access request${r > 1 ? 's' : ''}`, go: () => { location.hash = 'admin'; } }); }
  else { const mine = V.txns.filter(t => t.by === me && t.status === 'cancelled' && t.cancelledBy !== me && (t.cancelledAt || 0) > Date.now() - 7 * 864e5); mine.forEach(t => N.push({ c: 'st-out', t: `${TYPE[t.type].n} ${t.no} was ${/^Rejected/.test(t.cancelReason || '') ? 'rejected' : 'cancelled'}: ${t.cancelReason || ''}`, go: () => openView(t.id) })); }
  if (out) N.push({ c: 'st-out', t: `${out} SKU${out > 1 ? 's are' : ' is'} out of stock`, go: () => { ovSeg = OVF.seg = 'out'; location.hash = 'overview'; renderTab(); } });
  if (low) N.push({ c: 'st-low', t: `${low} SKU${low > 1 ? 's are' : ' is'} low on stock`, go: () => { ovSeg = OVF.seg = 'low'; location.hash = 'overview'; renderTab(); } });
  const ordLate = o => { const s = V.orderState[o.id] || { want: 0, got: 0 }; return o.status === 'open' && o.due && o.due < srvToday() && s.want - s.got > 0; }; /* same test as the Orders screen: server date, and nothing pending is not late */
  const lateSO = !canS('so') ? 0 /* not for a role that may not open sales orders */ : Object.values(D.so).filter(ordLate).length; if (lateSO) N.push({ c: 'st-out', t: `${lateSO} sales order${lateSO > 1 ? 's are' : ' is'} overdue`, go: () => { ordSeg = 'so'; location.hash = 'orders'; } });
  if (admin) { const lp = Object.values(D.po).filter(ordLate).length; if (lp) N.push({ c: 'st-low', t: `${lp} purchase order${lp > 1 ? 's' : ''} past due date`, go: () => { ordSeg = 'po'; location.hash = 'orders'; } }); }
  const seen = lsGet('erpSeenAt', 0), fresh = V.txns.filter(t => (t.at || 0) > seen && t.by !== me && !(sess && sess.k === 'op' && t.op === sess.id) && live(t) && canS(t.type) && (!myFacs || (t.lines || []).some(l => myFacs.includes(l.loc) || myFacs.includes(l.to)))); /* R337: live entries in the staff member's facilities only */
  if (seen && fresh.length) N.push({ c: 'st-ok', t: `${fresh.length} new entr${fresh.length > 1 ? 'ies' : 'y'} by your team since you last looked`, go: () => { if (admin) { location.hash = 'admin/act'; } else location.hash = fresh.some(t => t.type === 'in') && tabOK('inward') ? 'inward' : fresh.some(t => t.type === 'out') && tabOK('outward') ? 'outward' : tabOK('ops') ? 'ops' : 'dashboard'; } }); // staff cannot open the admin page
  if (typeof TK !== 'undefined' && TK.ready && Array.isArray(TK.all)) { const od = (TK.every || TK.all).filter(tkOver).length; if (od) N.push({ c: 'st-low', t: `${od} task${od > 1 ? 's are' : ' is'} overdue`, go: () => { TK.chip = 'overdue'; location.hash = 'tasks'; tkDraw(); tkLoad(true); } }); } // F10-005: the Tasks module's overdue work reaches the bell
  if (typeof tcNotes === 'function') N.push(...tcNotes()); // F06-006: the chats where someone called me by name (chat.js)
  return N;
}
let NN = [];
function ntRefresh() { NN = notes(); $('bellN').textContent = NN.length; $('bellN').hidden = !NN.length || !ntOn(); if (!$('bellBox').hidden) drawBell(); ntAlert(); ntBadge(); }
window.ntRefresh = ntRefresh; // chat.js calls it when the chat counters change
HOOKS.push(ntRefresh);
function drawBell() { $('bellBox').innerHTML = `<div class="bh"><span>Notifications</span><button class="ntsw ${ntOn() ? 'on' : ''}" data-ntsw aria-label="Turn notifications ${ntOn() ? 'off' : 'on'}">${ntOn() ? 'On' : 'Off'}</button></div>` + (ntOn() ? '' : '<p class="note" style="padding:4px 14px">Notifications are off: no count on the bell and no pop-ups.</p>') + (NN.map((n, i) => `<button data-ni="${i}"><span class="st ${n.c}" style="padding:2px 8px">●</span> ${esc(n.t)}</button>`).join('') || '<p class="note" style="padding:10px 14px">All clear. Nothing needs attention.</p>'); }
$('bell').onclick = e => { e.stopPropagation(); const b = $('bellBox'); b.hidden = !b.hidden; if (!b.hidden) { drawBell(); lsSet('erpSeenAt', Date.now()); } };
$('bellBox').onclick = e => { if (e.target.closest('[data-ntsw]')) { e.stopPropagation(); ntSet(!ntOn()); return; } const b = e.target.closest('[data-ni]'); if (!b) return; $('bellBox').hidden = true; NN[+b.dataset.ni].go(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') ['bellBox', 'colBox', 'ovDlBox'].forEach(i => { const b = $(i); if (b && !b.hidden) b.hidden = true; }); }); /* P72 */
document.addEventListener('click', e => { if (!e.target.closest('#bellBox,#bell')) $('bellBox').hidden = true; if (!e.target.closest('#colBox,#ovCols')) $('colBox').hidden = true; });
if (!lsGet('erpSeenAt', 0)) lsSet('erpSeenAt', Date.now());

/* ---------- quick scan (warehouse) ---------- */
let QS = { mode: 'out', lines: [] };
VIEWS.scan = () => {
  const qm = [['out', '↗ Dispatch'], ['in', '↘ Inward'], ['look', '⌕ Look up']].filter(([k]) => k === 'look' || (canWrite && canS('scan', 'a') && canS(k, 'a'))); if (!qm.some(([k]) => k === QS.mode)) QS.mode = qm[0][0];
  $('qsMode').innerHTML = qm.map(([k, l]) => `<button data-qm="${k}" class="${QS.mode === k ? 'on' : ''}">${l}</button>`).join('');
  fillSel('qsFac', facList()); if (!$('qsFac').dataset.init && facList().includes(lsGet('erpQsFac', ''))) { $('qsFac').value = lsGet('erpQsFac', ''); } $('qsFac').dataset.init = 1; $('qsPartyL').hidden = QS.mode === 'look'; $('qsFacL').hidden = QS.mode === 'look'; $('qsSave').hidden = QS.mode === 'look'; $('qsClear').hidden = QS.mode === 'look';
  { const pk = QS.mode === 'in' ? 'ven' : 'cus', el = $('qsParty'); if (el.dataset.pick !== pk || el.options.length !== pickOpts(pk).length + 1 + (admin ? 1 : 0)) fillPick(el, pk, el.dataset.pick === pk ? el.value : ''); } $('qsPartyL').firstChild.textContent = QS.mode === 'in' ? 'Vendor' : 'Customer'; /* the box is a customer list (no order ref box) */
  $('qsSave').className = QS.mode === 'in' ? 'b-grn big' : 'b-org big'; $('qsSave').textContent = QS.mode === 'in' ? 'Save inward' : 'Save dispatch'; $('qsSave').disabled = !QS.lines.length; /* N102 */
  if (QS.mode === 'look') { $('qsList').innerHTML = ''; $('qsSum').textContent = ''; return; } /* look-up: the scanned list and its total are not shown */
  qsGone();
  const f = $('qsFac').value, tot = QS.lines.reduce((a, l) => a + l.qty, 0);
  $('qsList').innerHTML = QS.lines.length ? `<table><thead><tr><th>SKU</th><th>Item</th><th class="n">Stock here</th><th class="n">Qty</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${QS.lines.map((l, i) => { const p = D.products[l.pid], st = V.stock[l.pid + '|' + l.size + '|' + f] || 0, bad = QS.mode === 'out' && l.qty > st; return `<tr${bad ? ' class="badrow"' : ''}><td><span class="chip ch-sku">${esc(skuCode(p, l.size))}</span></td><td><div class="it">${thumb(p, 's')}${esc(p.name)}</div></td><td class="n ${bad ? 'neg' : ''}">${num(st)}</td><td class="n"><button class="xs" data-qd="${i}" aria-label="Less">−</button> <b class="qn">${num(l.qty)}</b> <button class="xs" data-qu="${i}" aria-label="More">+</button></td><td><button class="xs" data-qx="${i}" aria-label="Remove">✕</button></td></tr>`; }).join('')}</tbody></table>` : '<p class="empty">Scan a barcode or type a SKU code and press Enter. Each scan adds one piece.</p>'; cardify($('qsList').querySelector('table')); /* phone: the lines become cards, the + and ✕ fit */
  $('qsSum').textContent = QS.lines.length ? `${QS.lines.length} SKU(s) · ${num(tot)} pcs` : '';
};
// a scanned product that someone deleted, merged or took the size off: the line is removed and the user is told (the list stopped drawing, Save said "check the connection")
function qsGone() { const ok = l => D.products[l.pid] && V.skuBy[skuCode(D.products[l.pid], l.size).toLowerCase()], n = QS.lines.filter(l => !ok(l)).length; if (!n) return 0;
  QS.lines = QS.lines.filter(ok); $('qsMsg').textContent = `${n} scanned line(s) removed: the product was deleted or changed by someone else. Check the list.`; $('qsMsg').className = 'qsmsg neg'; return n; }
$('qsMode').onclick = async e => { const b = e.target.closest('[data-qm]'); if (!b) return; const nm = b.dataset.qm;
  // Dispatch <-> Inward: the scanned lines of one are not carried into the other (they could be saved as the wrong kind)
  if (nm !== QS.mode && nm !== 'look' && QS.mode !== 'look' && QS.lines.length) { if (!(await confirm2('Switch and clear the scanned list?', 'Nothing has been saved yet.', 'Clear'))) return; QS.lines = []; }
  QS.mode = nm; if (QS.mode !== 'look') $('qsLook').innerHTML = ''; renderTab(); $('qsIn').focus(); };
$('qsFac').onchange = () => { lsSet('erpQsFac', $('qsFac').value); renderTab(); if (!('ontouchstart' in window)) $('qsIn').focus({ preventScroll: true }); /* the list was redrawn: keep the scan box ready */ };
$('qsIn').addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.preventDefault(); const v = $('qsIn').value.trim(); if (v && !qsAdd(v)) $('qsIn').select(); /* refused: the next scan replaces the code, not added to it */ });
function qsAdd(v) { let o = V.skuBy[String(v).trim().toLowerCase()]; { const on = o && oldCodeNote(v); if (on) toast('ℹ ' + on); } const pn = !o && pcNum(v), pc = pn && V.pc[pn];
  if (pn && QS.mode === 'look') { $('qsIn').value = ''; beep(); $('qsLook').innerHTML = pc ? pcPassport(pc) : `<p class="neg">Piece ${esc(pcCode(pn))} not found.</p>`; $('qsMsg').textContent = ''; return !!pc; }
  if (pc && D.products[pc.pid]) { if (QS.lines.some(l => (l.ser || []).includes(pn))) { $('qsMsg').textContent = `${pcCode(pn)} is already scanned.`; $('qsMsg').className = 'qsmsg neg'; return false; }
    if (QS.mode === 'out' && pc.st !== 'in') { $('qsMsg').textContent = `${pcCode(pn)} is ${pc.st === 'sold' ? 'already sold' : 'not in stock'}.`; $('qsMsg').className = 'qsmsg neg'; return false; }
    // T82: a dispatch takes the piece from the facility chosen on the screen, not from another one
    if (QS.mode === 'out' && pc.st === 'in' && pc.loc !== $('qsFac').value) { $('qsMsg').textContent = `${pcCode(pn)} is at ${pc.loc}, not at ${$('qsFac').value}.`; $('qsMsg').className = 'qsmsg neg'; return false; }
    if (QS.mode === 'in' && (pc.st === 'in' || pc.st === 'dmg')) { $('qsMsg').textContent = `${pcCode(pn)} is already in stock at ${pc.loc}.`; $('qsMsg').className = 'qsmsg neg'; return false; }
    if (QS.mode === 'in' && pc.st === 'sold') { $('qsMsg').textContent = `${pcCode(pn)} was sold (${fD(pc.out)}). A piece coming back from a customer is a Sales return, not an inward.`; $('qsMsg').className = 'qsmsg neg'; return false; }
    o = V.skuBy[skuCode(D.products[pc.pid], pc.size).toLowerCase()]; }
  if (!o) { $('qsMsg').textContent = `“${v}” is not in the catalog.`; $('qsMsg').className = 'qsmsg neg'; return false; }
  $('qsIn').value = ''; beep();
  if (QS.mode === 'look') { $('qsLook').innerHTML = `<div class="it big">${thumb(o.p)}<div><h2>${esc(o.code)}</h2>${rackOf(o.p, o.s) ? `<div class="rack big">▤ Rack ${esc(rackOf(o.p, o.s))}</div>` : ''}<p>${[o.p.name, o.p.brand, o.p.color].filter(Boolean).map(esc).join(' · ')} · Size <b>${esc(o.s)}</b></p>${seeMoney && saleOf(o.pid, o.s) ? `<p>Sale price <b>${inr(saleOf(o.pid, o.s))}</b></p>` : ''}</div></div><table><tbody>${[...myFacList(), DMG].map(f => [f, V.stock[o.k + '|' + f] || 0]).filter(x => x[1]).map(([f, q]) => `<tr><td>${esc(f)}</td><td class="n"><b>${num(q)}</b></td></tr>`).join('') || '<tr><td>No stock anywhere</td></tr>'}<tr><td>Reserved for orders</td><td class="n">${num(V.reserved[o.k] || 0)}</td></tr><tr><td><b>Free to sell</b></td><td class="n"><b>${num(freeQty(o.k))}</b></td></tr></tbody></table>`; $('qsMsg').textContent = ''; return true; }
  const ex = QS.lines.find(l => l.pid === o.pid && l.size === o.s); if (ex) { ex.qty++; if (pc) ex.ser = [...(ex.ser || []), pn]; } else QS.lines.push({ pid: o.pid, size: o.s, qty: 1, ser: pc ? [pn] : [] });
  $('qsMsg').textContent = `+1 ${pc ? pcCode(pn) + ' · ' : ''}${o.code}`; $('qsMsg').className = 'qsmsg pos'; renderTab(); return true; }
$('qsList').onclick = e => { const u = e.target.closest('[data-qu]'), d = e.target.closest('[data-qd]'), x = e.target.closest('[data-qx]');
  if (u) QS.lines[+u.dataset.qu].qty++; else if (d) { const l = QS.lines[+d.dataset.qd]; if (--l.qty <= 0) QS.lines.splice(+d.dataset.qd, 1); else if ((l.ser || []).length > l.qty) l.ser = l.ser.slice(0, l.qty); /* one piece less: its scanned ID goes too */ } else if (x) QS.lines.splice(+x.dataset.qx, 1); else return; renderTab(); if (!('ontouchstart' in window)) $('qsIn').focus({ preventScroll: true }); /* the list was redrawn: keep the scan box ready for the next scan */ };
$('qsClear').onclick = async () => { if (QS.lines.length && !(await confirm2('Clear the scanned list?', 'Nothing has been saved yet.', 'Clear'))) return; QS.lines = []; renderTab(); $('qsIn').focus(); };
$('qsSave').onclick = async () => { if (!canWrite || !canS(QS.mode, 'a')) return toast('You do not have permission for this.'); if (!QS.lines.length) return toast('Scan something first.'); const f = $('qsFac').value; if (!f) return toast('Choose the facility.'); if (!$('qsParty').value) { $('qsParty').focus(); return toast(QS.mode === 'in' ? 'Choose the vendor.' : 'Choose the customer.'); }
  if (qsGone()) return renderTab();
  $('qsSave').disabled = true; const type = QS.mode, tried = new Set(); let no;
  try { let r; for (let n = 0; ; n++) { no = nextNo(type, srvToday(), null, tried); // another device took this number just now: there is no number box here, so try the next number
    try { r = await saveEntry({ type, lines: QS.lines.map(l => { const o = V.skuBy[skuCode(D.products[l.pid], l.size).toLowerCase()], x = blankLine(); E.type = type; defaults(x, o); return { ...x, qty: l.qty, loc: f, ser: l.ser || [] }; }), no, date: srvToday(), party: $('qsParty').value.trim(), ref: '', note: 'Quick scan', fac: f }); break; } catch (x) { if (n < 3 && /duplicate_no/.test(String(x && x.message || ''))) { tried.add(no); continue; } throw x; } }
    if (typeof r === 'string') { $('qsMsg').textContent = r; $('qsMsg').className = 'qsmsg neg'; }
    else { const qn = QS.lines.reduce((a, l) => a + l.qty, 0); toast(`${TYPE[type].n} ${no} saved · ${num(qn)} ${qn === 1 ? 'pc' : 'pcs'}${r.pending ? ' · waiting for approval' : ''}`); if (r.ser && r.ser.length) askPcLabels(r.ser); QS.lines = []; /* the customer / vendor stays for the next save (as the facility does) */ $('qsMsg').textContent = ''; renderTab(); }
  } catch (x) { toast(failMsg(x)); }
  $('qsSave').disabled = !QS.lines.length; $('qsIn').focus(); };

/* ---------- keyboard ---------- */
const TABKEYS = ['dashboard', 'overview', 'orders', 'reports', 'store', 'finance', 'admin', 'inward', 'outward']; /* P74: Alt+1…7 = top menu in order, Alt+8 Inward, Alt+9 Outward */
document.addEventListener('keydown', e => {
  if (!$('login').hidden || document.getElementById('cfWall') || document.body.classList.contains('locked')) return; // no shortcuts behind the sign-in wall
  const anyOpen = document.querySelector('dialog[open]'), k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 's') { if (anyOpen) { e.preventDefault(); if (e.repeat) return; const f = anyOpen.querySelector('form:not([method=dialog])'), sb = f && f.querySelector('button:not([type=button]):not([value=cancel])'); if (f && !(sb && sb.disabled)) f.requestSubmit(); /* a disabled Save (saving now, or a wrong field) stops Ctrl+S too */ } return; }
  if ((e.ctrlKey || e.metaKey) && k === 'k') { e.preventDefault(); if (!anyOpen) openPal(); return; }
  if (!e.altKey || anyOpen) return;
  if (/^[1-9]$/.test(k)) { e.preventDefault(); location.hash = TABKEYS[+k - 1]; }
  else if (k === 'n') { e.preventDefault(); if (tab === 'chat') return $('tcNew').click(); if (!canWrite) return; if (tab === 'tasks') return tkNewOpen(); if (tab === 'outward') openEntry('out'); else if (tab === 'catalog') openProduct(null); else if (tab === 'orders') openEntry(ordSeg); else if (tab === 'ops') { if (opsSeg === 'count') openCount(); else openEntry(OPS.includes(opsSeg) ? opsSeg : 'sret'); /* the kind of the open screen, not always a sales return */ } else openEntry('in'); }
  else if (k === 'e') { e.preventDefault(); if (EXPORTS[tab] && can('export')) { const x = EXPORTS[tab](); if (x) doPdf(x); /* some screens have nothing to export */ } }
  else if (k === 'l') { e.preventDefault(); lockNow(); }
  else if (k === 'q') { e.preventDefault(); location.hash = 'scan'; setTimeout(() => $('qsIn').focus(), 50); }
});
$('eDate').onchange = () => { if (E.id) return; const el = $('eNo'); if (el.value.trim() && el.value !== E.autoNo) return; /* a number the user typed stays */ el.value = E.autoNo = nextNo(E.type, $('eDate').value); };

/* ---------- boot ---------- */
$('rsNo').onclick = () => $('rsDlg').close();
['ov', 'in', 'out', 'ops', 'ord'].forEach(setupDate);
applyLang(); derive(); route(); refresh(); start();


/* ---------- settings panel (language, light/dark, theme, account, phone app, lock) ---------- */
function placeSet() { const r = $('setBtn').getBoundingClientRect(), w = Math.min(340, innerWidth - 16), b = $('setBox');
  b.style.width = w + 'px'; b.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px'; b.style.top = (r.bottom + 8) + 'px'; b.style.maxHeight = (innerHeight - r.bottom - 20) + 'px'; }
function openSet(on) { $('setBox').hidden = !on; $('setBtn').setAttribute('aria-expanded', on); $('setBtn').classList.toggle('on', on); if (on) placeSet(); }
$('setBtn').onclick = e => { e.stopPropagation(); openSet($('setBox').hidden); };
$('setX').onclick = () => openSet(false);
document.addEventListener('click', e => { if ($('setBox').hidden) return; const p = e.composedPath(); if (!p.includes($('setBox')) && !p.includes($('setBtn'))) openSet(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('setBox').hidden) openSet(false); });
addEventListener('resize', () => { if (!$('setBox').hidden) placeSet(); });
addEventListener('scroll', () => { if (!$('setBox').hidden) placeSet(); }, { passive: true });
['appBtn', 'lockBtn'].forEach(i => $(i).addEventListener('click', () => openSet(false)));

// ---------- ✕ close button on every window (no need for Esc) ----------
function closeDlg(d) {
  const b = [...d.querySelectorAll('button')].find(x => !x.classList.contains('dx') && /^(cancel|close|back|done)$/i.test(x.textContent.trim()) && x.offsetParent !== null);
  if (b) b.click(); else d.close();
}
document.querySelectorAll('dialog').forEach(d => {
  if (d.querySelector(':scope > .dxw') || d.matches('.tk-dlg, .tk-sheet')) return; /* Tasks dialogs bring their own ✕ / Cancel: no second close button */
  const w = document.createElement('div'); w.className = 'dxw';
  w.innerHTML = '<button type="button" class="dx" aria-label="Close" title="Close (Esc)">✕</button>'; /* not the first stop: Enter in a dialog must not close it */
  w.firstChild.onclick = e => { e.preventDefault(); e.stopPropagation(); closeDlg(d); };
  d.prepend(w);
});


// ---------- notifications on/off + pop-ups on Windows / Mac / phone ----------
function ntOn() { return lsGet('erpNotif', true) !== false; }
var DESK = null;
function ntSet(on) {
  lsSet('erpNotif', !!on); if (on) lsSet('erpNotified', NN.map(n => n.t));
  $('bellN').hidden = !NN.length || !on; if (!$('bellBox').hidden) drawBell(); drawNt(); ntBadge();
  toast(on ? '🔔 Notifications on' : '🔕 Notifications off');
}
function ntBadge() { const cn = typeof tcOn === 'function' && tcOn() && typeof tcUnread === 'function' ? tcUnread() : 0, n = NN.length + cn; // F06-005: the chat unread count is on the app icon too
  DESK?.app?.dock?.setBadge(ntOn() && n ? String(n) : '').catch(() => {}); }
// Android Chrome refuses new Notification() in a page: there the service worker shows it
function webPop(o) { try { new Notification('Store ERP', o); } catch (e) { try { navigator.serviceWorker.getRegistration().then(r => r && r.showNotification('Store ERP', o)).catch(() => {}); } catch (x) {} } }
function ntPop(text) {
  if (DESK?.notification) DESK.notification.show({ body: text.slice(0, 300) }).catch(() => {});
  else if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') webPop({ body: text, tag: text });
}
function ntAlert() {
  ntBadge();
  if (booting) return; // the data is not here yet: an empty list now would make every notification look new after each refresh
  const now = NN.filter(n => !n.chat).map(n => n.t), had = lsGet('erpNotified', null); // chat entries (chat.js) have their own pop-ups
  lsSet('erpNotified', now);
  if (!ntOn() || had === null) return;           // first run: remember, don't alert
  const fresh = now.filter(t => !had.includes(t));
  if (!fresh.length) return;
  fresh.slice(0, 3).forEach(ntPop);
  if (fresh.length > 3) ntPop(`+${fresh.length - 3} more notifications`);
  toast('🔔 ' + fresh[0] + (fresh.length > 1 ? ` (+${fresh.length - 1})` : ''));
  try { navigator.vibrate?.([120, 60, 120]); } catch (e) {}
}
async function drawNt() {
  document.querySelectorAll('#ntSeg [data-nt]').forEach(b => b.classList.toggle('on', (b.dataset.nt === 'on') === ntOn()));
  $('ntSys').hidden = !ntOn();
  // Windows / Mac: the ERP installed as a desktop app from the Claude desktop app
  const db = $('ntDesk'), dx = $('ntDeskX');
  if (DESK?.notification) {
    const st = await DESK.permissions.state('notifications').catch(() => 'unavailable');
    db.dataset.act = st === 'granted' ? 'test' : st === 'denied' ? 'manage' : 'allow';
    db.textContent = st === 'granted' ? 'Send test' : st === 'denied' ? 'Permissions' : 'Allow';
    dx.textContent = st === 'granted' ? '✓ Pop-ups are on for this computer.' : st === 'denied' ? 'Pop-ups were blocked. Click Permissions to turn them on.' : 'Click Allow to get pop-ups on this computer.';
  } else {
    const st = await DESK?.install?.state().catch(() => 'unavailable') || 'unavailable';
    const brw = st === 'unavailable' && !!window.cfInstAsk; /* B35: the browser's own Install, no talk of other apps */
    db.hidden = st === 'unavailable' && !brw; db.dataset.act = brw ? 'binstall' : st === 'installed' ? 'open' : 'install';
    db.textContent = st === 'installed' ? 'Open app' : 'Install app';
    dx.textContent = st === 'unavailable' ? (brw ? 'Install the ERP as an app on this computer. It opens in its own window.' : 'On a Windows or Mac computer: open this ERP in Chrome or Edge, then in the browser menu choose Install (or Apps → Install this site as an app).')
      : st === 'installed' ? 'The ERP app is installed. Open it to get pop-ups.' : 'Install the ERP as a Windows / Mac app to get pop-ups in the corner of the screen.';
  }
  // Phone / browser
  const wb = $('ntWeb'), wx = $('ntWebX'), hasN = 'Notification' in window, p = hasN ? Notification.permission : 'none';
  wb.hidden = !hasN || p !== 'default';
  wx.textContent = p === 'granted' ? '✓ Browser pop-ups are on.' : p === 'denied' ? 'This browser blocks pop-ups here. In EON ERP, alerts show inside the app with vibration while it is open.'
    : hasN ? 'Click Allow for browser pop-ups.' : 'On phone, alerts show inside the app with vibration while it is open.';
}
$('ntSeg').onclick = e => { const b = e.target.closest('[data-nt]'); if (b) ntSet(b.dataset.nt === 'on'); };
$('ntDesk').onclick = async () => {
  const a = $('ntDesk').dataset.act;
  try {
    if (a === 'binstall') { const q = window.cfInstAsk; if (q) { window.cfInstAsk = null; q.prompt(); try { await q.userChoice; } catch (x) {} } }
    else if (a === 'install') await DESK.install.request();
    else if (a === 'open') await DESK.install.open?.();
    else if (a === 'allow') { await DESK.permissions.request(['notifications']); if (await DESK.permissions.state('notifications') === 'granted') ntPop('✓ Store ERP notifications are on'); }
    else if (a === 'manage') await DESK.permissions.manage();
    else if (a === 'test') ntPop('✓ Test: Store ERP notifications work');
  } catch (err) { toast('Could not set up pop-ups: ' + (err.message || err)); }
  drawNt();
};
$('ntWeb').onclick = async () => { try { await Notification.requestPermission(); } catch (e) {} drawNt(); if (Notification.permission === 'granted') webPop({ body: '✓ Notifications are on' }); };
$('setBtn').addEventListener('click', () => drawNt());
drawNt();
(async () => {
  try { DESK = await window.claude?.use?.('desktop'); } catch (e) { DESK = null; }
  if (DESK?.app?.dock) {   // inside the installed app: give it an icon
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
    g.fillStyle = '#2457c5'; g.beginPath(); g.roundRect(8, 8, 240, 240, 52); g.fill();
    g.fillStyle = '#fff'; g.fillRect(64, 92, 128, 104); g.fillStyle = '#2457c5'; g.fillRect(64, 92, 128, 18);
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(52, 96); g.lineTo(128, 52); g.lineTo(204, 96); g.closePath(); g.fill();
    g.fillStyle = '#2457c5'; g.font = 'bold 44px system-ui,sans-serif'; g.textAlign = 'center'; g.fillText('ERP', 128, 172);
    DESK.app.dock.setIcon(c.toDataURL('image/png')).catch(() => {});
  }
  drawNt(); ntBadge();
})();

/* ---------- SKU picker with photos (replaces the plain list on SKU boxes) ---------- */
const skuAc = { el: null, inp: null, hits: [], on: 0 };
const imgOf = p => p && (safeImg(p.img) || webImg(p.imgUrl)) || '';
function skuFind(q) {
  q = q.trim().toLowerCase(); if (!q) return [];
  const words = q.split(/\s+/), out = [];
  for (const o of V.skus) { if (!o.on) continue;
    const c = o.code.toLowerCase(), hay = (c + ' ' + o.p.name + ' ' + (o.p.color || '') + ' ' + (o.p.brand || '') + ' ' + (o.p.cat || '') + ' ' + (o.p.mkt || '') + ' ' + ((o.p.skuS || {})[o.s] || '') + ' ' + Object.keys(o.p.alias || {}).filter(a => (o.p.alias || {})[a] === o.s).join(' ') + ' ' + o.s).toLowerCase(); /* R254: marketplace SKU, old codes, style id, category */
    if (!words.every(w => hay.includes(w))) continue;
    out.push([c === q ? 0 : c.startsWith(q) ? 1 : c.includes(q) ? 2 : 3, o]); }
  return out.sort((a, b) => a[0] - b[0] || cmp(a[1].code, b[1].code)).slice(0, 40).map(x => x[1]);
}
function skuAcClose() { if (skuAc.el) skuAc.el.remove(); skuAc.el = null; skuAc.hits = []; }
// position only: never rebuilds the list, so its scroll stays where the user left it
function skuAcPlace() {
  const inp = skuAc.inp; if (!skuAc.el) return; if (!inp || !inp.isConnected) return skuAcClose();
  const r = inp.getBoundingClientRect(), W = Math.min(620, innerWidth - 16), H = Math.min(340, innerHeight - 16);
  skuAc.el.style.cssText = `left:${Math.max(8, Math.min(r.left, innerWidth - W - 8))}px;width:${W}px;max-height:${H}px;` + (r.bottom + H > innerHeight && r.top > innerHeight - r.bottom ? `bottom:${innerHeight - r.top + 4}px` : `top:${r.bottom + 4}px`);
}
// move the highlight + photo panel; only scrolls the list when asked (keyboard)
function skuAcHi(i, scroll) {
  if (!skuAc.el || !skuAc.hits[i]) return; skuAc.on = i;
  skuAc.el.querySelectorAll('.skr').forEach(x => x.classList.toggle('on', +x.dataset.ski === i));
  const a = skuAc.hits[i], big = imgOf(a.p), pv = skuAc.el.querySelector('.skp');
  if (pv) pv.innerHTML = `${big ? `<img src="${esc(big)}" alt="" referrerpolicy="no-referrer" data-fb="skn">` : '<div class="skn">📷<small>No photo yet</small></div>'}<b>${esc(a.p.name)}</b><small>${esc([a.p.code, 'Size ' + a.s, a.p.color, a.p.brand].filter(Boolean).join(' · '))}</small><small>In stock: <b>${num(V.vt[a.k] || 0)}</b></small>`;
  if (scroll) { const row = skuAc.el.querySelector(`[data-ski="${i}"]`); row && row.scrollIntoView({ block: 'nearest' }); }
}
// search + build the list: only when the typed text changes
function skuAcDraw() {
  const inp = skuAc.inp; if (!inp || !inp.isConnected) return skuAcClose();
  const hits = skuAc.hits = skuFind(inp.value); if (!hits.length) return skuAcClose();
  skuAc.on = 0; skuAc.q = inp.value;
  const host = inp.closest('dialog') || document.body;
  if (!skuAc.el || skuAc.el.parentNode !== host) { skuAcClose(); skuAc.hits = hits; skuAc.el = document.createElement('div'); skuAc.el.className = 'skuac'; skuAc.el.setAttribute('role', 'listbox'); host.appendChild(skuAc.el); }
  skuAc.el.innerHTML = `<div class="skl">${hits.map((o, i) => `<div class="skr" data-ski="${i}" role="option">${thumb(o.p)}<span><b>${esc(o.code)}</b><small>${esc(o.p.name)} · ${esc(o.s)}${o.p.color ? ' · ' + esc(o.p.color) : ''}</small></span><em class="${(V.vt[o.k] || 0) > 0 ? '' : 'z'}">${num(V.vt[o.k] || 0)}</em></div>`).join('')}</div><div class="skp"></div>`;
  skuAcPlace(); skuAcHi(0);
}
function skuAcPick(i) { const o = skuAc.hits[i], inp = skuAc.inp; if (!o || !inp) return; inp.value = o.code; skuAcClose(); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); }
document.addEventListener('focusin', e => { const t = e.target; if (t.matches && t.matches('input[list=dlSku],input[data-skuac]')) { t.removeAttribute('list'); t.dataset.skuac = 1; t.autocomplete = 'off'; skuAc.inp = t; skuAc.on = 0; } });
document.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.skuac && e.isTrusted) { skuAc.inp = e.target; skuAc.on = 0; skuAcDraw(); } });
document.addEventListener('focusout', e => { if (e.target === skuAc.inp) setTimeout(() => { if (document.activeElement !== skuAc.inp) skuAcClose(); }, 150); });
document.addEventListener('keydown', e => {
  if (!skuAc.el || e.target !== skuAc.inp) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); skuAcHi((skuAc.on + (e.key === 'ArrowDown' ? 1 : -1) + skuAc.hits.length) % skuAc.hits.length, true); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); skuAcClose(); }
  else if (e.key === 'Enter' && !V.skuBy[skuAc.inp.value.trim().toLowerCase()] && !pcNum(skuAc.inp.value)) { e.preventDefault(); e.stopPropagation(); skuAcPick(skuAc.on); }
  else if (e.key === 'Enter' || e.key === 'Tab') skuAcClose();
}, true);
document.addEventListener('mousedown', e => { const r = e.target.closest('[data-ski]'); if (r) { e.preventDefault(); skuAcPick(+r.dataset.ski); } else if (skuAc.el && !e.target.closest('.skuac') && e.target !== skuAc.inp) skuAcClose(); }, true);
document.addEventListener('mouseover', e => { const r = e.target.closest('[data-ski]'); if (r && +r.dataset.ski !== skuAc.on) skuAcHi(+r.dataset.ski); });
addEventListener('resize', skuAcPlace); document.addEventListener('scroll', e => { if (skuAc.el && !e.target.closest?.('.skuac')) skuAcPlace(); }, true);
// tap a photo on an entry line to see it big
document.addEventListener('click', e => { const im = e.target.closest('#eLines img.th'); if (!im) return; const d = document.createElement('div'); d.className = 'zoomv'; d.innerHTML = `<img src="${esc(im.src)}" alt="" referrerpolicy="no-referrer">`; d.onclick = () => d.remove(); (im.closest('dialog') || document.body).appendChild(d); });

/* P156: inline validation in every dialog form. A field that breaks its own rules (min, max, step, pattern, maxlength,
   a date outside its range) turns red while typing, gets aria-invalid and shows the reason under it. Save also stays
   disabled while a field is wrong, so the error is seen before pressing it. */
(() => {
  const msgOf = t => { if (t.validity.valid) return ''; const v = t.validity;
    if (v.valueMissing) return ''; // empty required fields are told on Save, not while typing
    if (v.badInput) return 'Enter a number.';
    if (v.rangeUnderflow) return t.type === 'date' ? `Date must be on or after ${fD(t.min)}.` : `Must be ${t.min} or more.`;
    if (v.rangeOverflow) return t.type === 'date' ? `Date must be on or before ${fD(t.max)}.` : `Must be ${Number(t.max).toLocaleString('en-IN')} or less.`;
    if (v.stepMismatch) return +t.step === 1 ? 'Whole numbers only.' : 'Too many decimals.';
    if (v.patternMismatch) return t.id === 'pHsn' ? 'HSN is 4, 6 or 8 digits.' : 'Check the format.';
    if (v.tooLong) return `Max ${t.maxLength} characters.`;
    return t.validationMessage; };
  const check = t => { if (!(t instanceof HTMLInputElement) || !t.form || !t.closest('dialog') || t.type === 'checkbox' || t.type === 'file') return;
    const m = msgOf(t); let box = t.nextElementSibling && t.nextElementSibling.classList.contains('ivm') ? t.nextElementSibling : null;
    if (m) { t.setAttribute('aria-invalid', 'true'); if (!box) { box = document.createElement('small'); box.className = 'ivm'; box.setAttribute('role', 'alert'); box.id = 'ivm' + Math.random().toString(36).slice(2, 8); t.after(box); } box.textContent = m; t.setAttribute('aria-describedby', box.id); }
    else { t.removeAttribute('aria-invalid'); if (box) { box.remove(); t.removeAttribute('aria-describedby'); } }
    const sub = t.form.querySelector('button:not([type=button]):not([value=cancel])'); if (sub) { const bad = !!t.form.querySelector('[aria-invalid=true]'); if (bad && !sub.disabled) { sub.dataset.iv = '1'; sub.disabled = true; } else if (!bad && sub.dataset.iv) { delete sub.dataset.iv; sub.disabled = false; } } };
  /* a value set by the app, or a line that was removed, sends no input event: after any input, change or click in the form, look again at the fields marked wrong and at the Save button */
  const resync = f => { if (!f.isConnected || !f.closest('dialog')) return; f.querySelectorAll('input[aria-invalid=true]').forEach(check); const sub = f.querySelector('button:not([type=button]):not([value=cancel])'); if (sub && sub.dataset.iv && !f.querySelector('[aria-invalid=true]')) { delete sub.dataset.iv; sub.disabled = false; } };
  const later = e => { const t = e.target, f = t && (t.form || (t.closest && t.closest('form'))); if (f) setTimeout(() => resync(f), 0); };
  document.addEventListener('input', e => { check(e.target); later(e); }, true);
  document.addEventListener('change', e => { check(e.target); later(e); }, true);
  document.addEventListener('click', later, true);
  /* a dialog opened again starts clean */
  document.addEventListener('close', e => { const d = e.target; if (!(d instanceof HTMLDialogElement)) return; d.querySelectorAll('[aria-invalid=true]').forEach(t => { t.removeAttribute('aria-invalid'); t.removeAttribute('aria-describedby'); }); d.querySelectorAll('.ivm').forEach(x => x.remove()); d.querySelectorAll('button[data-iv]').forEach(b => { delete b.dataset.iv; b.disabled = false; }); }, true);
})();
