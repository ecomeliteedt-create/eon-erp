/* Core: helpers, data, stock maths, storage, roles, routing, shared table. Loaded first. */
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = n => { const v = +n || 0; return Math.sign(v) * Math.round(Math.abs(v) * 100 + 1e-7) / 100; }; // 1.005 gives 1.01 (not 1)
// Number and date formats are made once and reused (making one per number was the slowest part of big tables).
const NF0 = new Intl.NumberFormat('en-IN'), NF2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr = n => (r2(n) < 0 ? '-₹' : '₹') + NF2.format(Math.abs(r2(n))); /* N32: -₹1.00 */
const inr0 = n => { const v = Math.round(+n || 0); return (v < 0 ? '-₹' : '₹') + NF0.format(Math.abs(v)); }; /* b1.16: -0.4 showed as -₹0 */
const num = n => NF0.format(+n || 0);
const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 + '%' : '—';
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
let todayV = '', todayT = 0; const today = () => { const t = Date.now(); if (t - todayT > 1000 || t < todayT) { todayV = ymd(new Date(t)); todayT = t; } return todayV; };
// Today by the server's clock (a phone with a wrong date still gets the right default date).
// b1.12: by India's date, not the device's time zone (a laptop set to another zone dated entries on the wrong day).
const srvToday = () => new Date(Date.now() - (window.cfClockOff || 0) + 19800000).toISOString().slice(0, 10);
const pd = s => { const [y, m, d] = String(s).split('-').map(Number), x = new Date(2000, 0, 1); x.setFullYear(y, m - 1, d); return x; }; // batch 2 bug 69: years 0 to 99 keep their year (not 1900 to 1999)
/* P151: names must have real text, no < > and no emoji. Returns a message or ''. */
const nameBad = (n, l = 'Name') => !String(n || '').trim() ? `Enter the ${l.toLowerCase()}.` : /[<>]/.test(n) ? `${l} cannot contain < or >.` : /\p{Extended_Pictographic}/u.test(n) ? `${l} cannot contain emoji.` : '';
const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ymd(d); };
// Day number of a 'YYYY-MM-DD' date, remembered (ageing works out thousands of these).
const DN = new Map(); const dayNo = s => { let v = DN.get(s); if (v === undefined) { const [y, m, d] = String(s).split('-').map(Number); v = Date.UTC(y, m - 1, d) / 864e5; if (DN.size > 20000) DN.clear(); DN.set(s, v); } return v; };
const daysBetween = (a, b) => Math.round(dayNo(b) - dayNo(a));
const DF = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }), TF = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; /* one month spelling everywhere (B16: the browser wrote "Sept") */
const FD = new Map(); const fD = s => { if (!s) return ''; let v = FD.get(s); if (v === undefined) { const d = pd(s); v = isNaN(d) ? 'Invalid Date' : pad(d.getDate()) + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear(); if (FD.size > 5000) FD.clear(); FD.set(s, v); } return v; };
const fT = t => { if (!t) return ''; const d = new Date(t); return isNaN(d) ? 'Invalid Date' : TF.format(d); };
const fDT = t => t ? fD(ymd(new Date(t))) + ' ' + fT(t) : '';
const uid = p => p + Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(36).padStart(2, '0')).join('').slice(0, 12); // crypto random, not a short Math.random
const ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', '4XL', '5XL', '6XL'];
const sizeKey = s => ORDER.indexOf(s) >= 0 ? pad(ORDER.indexOf(s)) : 'z' + s;
const sizeSort = (a, b) => { const x = ORDER.indexOf(a), y = ORDER.indexOf(b); if (x >= 0 && y >= 0) return x - y; if (x >= 0) return -1; if (y >= 0) return 1; return (parseFloat(a) - parseFloat(b)) || String(a).localeCompare(b); };
const COLL = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const cmp = (a, b) => typeof a === 'number' && typeof b === 'number' ? a - b : COLL.compare(String(a ?? ''), String(b ?? ''));
// Dates (2026-12-10): compared as plain text, same order as cmp, many times faster; anything else goes to cmp.
const isD10 = x => typeof x === 'string' && x.length === 10 && x[4] === '-' && x[7] === '-';
const dcmp = (a, b) => isD10(a) && isD10(b) ? (a < b ? -1 : a > b ? 1 : 0) : cmp(a, b);
/* c3.0: an open window (dialog) is in the browser's top layer, above every z-index, so the message was drawn under it.
   The message now goes into the top layer too (popover), shown again each time so it is above the window open now. */
function toast(m) { const t = $('toast'); t.textContent = m; t.style.display = 'block';
  if (typeof t.showPopover === 'function') { try { if (!t.hasAttribute('popover')) t.setAttribute('popover', 'manual'); if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch (e) {} }
  clearTimeout(toast.h); toast.h = setTimeout(() => { t.style.display = 'none'; try { if (t.hasAttribute('popover') && t.matches(':popover-open')) t.hidePopover(); } catch (e) {} }, Math.min(8000, Math.max(3800, String(m).length * 60))); /* long messages stay long enough to read */ }
const safeImg = u => typeof u === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(u) ? u : '';
const webImg = u => typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(u) ? u : '';
/* speed: list photos ask Myntra's image server for a small copy (180×240) instead of the 540×720 one; if that fails the full photo is tried, then the 📷 box */
const smallImg = u => /^https:\/\/assets\.myntassets\.com\/h_\d+,q_\d+,w_\d+\//.test(u) ? u.replace(/\/h_\d+,q_\d+,w_\d+\//, '/h_240,q_80,w_180/') : u
  .replace(/^(https:\/\/[a-z0-9]+\.cloudfront\.net\/[^?#]*\/tr:[^/]*?)\bw-\d+/, '$1w-240'); /* P53: smaller thumbnails from the cloudfront image server too */
const thumb = (p, cls = '') => { const u = p && (safeImg(p.img) || webImg(p.imgUrl)), s = u && smallImg(u); return u ? `<img class="th ${cls}" src="${esc(s)}"${s !== u ? ` data-full="${esc(u)}"` : ''} alt="" loading="lazy" decoding="async" fetchpriority="low" referrerpolicy="no-referrer" data-fb="thumb" data-cls="${cls}">` : `<span class="th ${cls}">${esc(String((p && (p.name || p.code)) || '?').slice(0, 3))}</span>`; };
const fillSel = (id, list, all, labels) => { const el = $(id); if (!el) return; const c = el.value; el.innerHTML = (all != null ? `<option value="">${esc(all)}</option>` : '') + list.map((v, i) => `<option value="${esc(v)}"${v === c ? ' selected' : ''}>${esc(labels ? labels[i] : typeof facLab === 'function' && D.settings ? facLab(v) : v)}</option>`).join(''); }; /* facilities show their state and type */
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
function imgToData(file, maxW, maxH, q) { return new Promise((res, rej) => { const img = new Image(); img.onload = () => {
  const sc = Math.min(1, maxW / img.width, maxH / img.height), c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src); res(c.toDataURL('image/jpeg', q)); }; img.onerror = () => { URL.revokeObjectURL(img.src); rej(new Error('img')); }; img.src = URL.createObjectURL(file); }); }

/* ---------- entry types ---------- */
const DMG = 'Damaged';
const TYPE = {
  in: { n: 'Inward', pre: () => SET().inPre || 'CH-', party: 'Vendor / supplier', ref: 'Bill / invoice no.', rate: 'buy', fac: 'input', btn: 'b-grn' },
  out: { n: 'Dispatch', pre: () => SET().outPre || 'DISP-', party: 'Customer / party', ref: 'Order reference no.', rate: 'sale', fac: 'stock', btn: 'b-org' },
  sret: { n: 'Sales return', pre: () => 'RET-', party: 'Customer', ref: 'Order / return no.', rate: 'sale', fac: 'input', cond: true, btn: 'b-ind', reason: ['Size issue', 'Damaged / defect', 'Not as shown', 'Quality issue', 'RTO (not delivered)', 'Customer changed mind', 'Other'] },
  pret: { n: 'Purchase return', pre: () => 'PR-', party: 'Vendor', ref: 'Debit note no.', rate: 'buy', fac: 'stock', btn: 'b-ind', reason: ['Defective', 'Wrong item', 'Excess quantity', 'Quality issue', 'Other'] },
  tr: { n: 'Transfer', pre: () => 'TR-', fac: 'stock', to: true, rate: 'value' /* value per piece (cost by default), before tax: for GST on a transfer to another state */, btn: 'b-ind' },
  dmg: { n: 'Damage', pre: () => 'DMG-', fac: 'stock', btn: 'b-ind', reason: ['Stain / dirty', 'Torn / stitching', 'Colour fade', 'QC fail', 'Other'] },
  conv: { n: 'SKU change', pre: () => 'SC-', fac: 'stock', conv: true, btn: 'b-ind', reason: ['New style number (new photos)', 'Wrong SKU / label', 'Size change', 'Other'] },
  adj: { n: 'Adjustment', pre: () => 'ADJ-', fac: 'any', signed: true, btn: 'b-ind', reason: ['Physical count', 'Found extra', 'Lost / missing', 'Sample used', 'Other'] },
  po: { n: 'Purchase order', pre: () => 'PO-', party: 'Vendor', ref: 'Vendor ref', rate: 'buy', order: true, btn: 'b-ind' },
  so: { n: 'Sales order', pre: () => 'SO-', party: 'Customer', ref: 'Customer PO / ref', rate: 'sale', order: true, btn: 'b-ind' }
};
const OPS = ['sret', 'pret', 'tr', 'dmg', 'adj', 'conv'];
// Opening stock is not a vendor: old entries say "OPENING STOCK", new ones "Opening stock".
/* N55/N94: a state must be one from the list (GST compares states) */
const stateOk = v => { v = String(v || '').trim().toLowerCase(); return !v || [...document.querySelectorAll('#dlState option')].some(o => o.value.toLowerCase() === v); };
const isOpening = p => String(p || '').trim().toLowerCase().replace(/\s+/g, ' ') === 'opening stock';
const live = t => !t.status || t.status === 'ok';
/* R168: the one rule for where a line's pieces sit. A damaged sales return is not sellable: it sits in Damaged, whatever loc was saved
   (old entries kept the facility in loc). Stock, value, piece IDs and the ledger all use it; the server has the same rule. */
const stockLoc = (t, l) => t.type === 'sret' && l.cond === 'Damaged' ? DMG : l.loc;
function eff(t, l) {
  if (!live(t)) return []; const q = +l.qty || 0;
  switch (t.type) {
    case 'in': case 'sret': return [[stockLoc(t, l), q]];
    case 'out': case 'pret': return [[l.loc, -q]];
    case 'tr': case 'dmg': return [[l.loc, -q], [l.to || DMG, q]];
    case 'adj': return [[l.loc, q]];
    case 'conv': return [[l.loc, -q], [l.loc, q, l.tpid + '|' + l.tsize]]; /* SKU change: same pieces, same place, another SKU (3rd item = that SKU) */
  } return [];
}

/* ---------- data ---------- */
const COLS_ADMIN = ['products', 'costs', 'txns', 'txnprice', 'settings', 'team', 'seen', 'log', 'ops', 'po', 'so', 'pay', 'tags', 'roles', 'store', 'storemv', 'inv', 'returns', 'repack', 'edp'];
const COLS_STAFF = ['products', 'txns', 'settings', 'team', 'ops', 'so', 'tags', 'roles', 'costs', 'txnprice', 'po', 'pay', 'store', 'storemv', 'inv', 'returns', 'repack', 'edp', 'osum']; // the server sends only what the role may read (edp: only with the EDP right); osum: order totals over all facilities (F06-001)
const D = {}; COLS_ADMIN.forEach(c => D[c] = {});
// Stock, value and piece IDs are worked out again only when one of these changes (not for log, users, store ...).
const STOCK_COLS = new Set(['products', 'costs', 'txns', 'txnprice', 'settings', 'po', 'so', 'tags']);
let dirty = true;
let db = null, userCap = null, me = null, local = false, ready = false;
let shareAdmin = true, shareWrite = true, owner = true, acctRole = 'admin', role = 'admin', admin = true, canWrite = true, myFacs = null, myPerms = {}, isSuper = true, seeMoney = true, myR = null, myRole = 'admin';
let V = {}, AV = null, DV = 0;
const SET = () => D.settings.main || {};
// Storage facilities: only the admin's list (Stock ⚙). Entries pick from this list, never free text.
/* Facility details (Stock ⚙ → Edit): type, marketplace, warehouse ID, state, GSTIN, address, archived. Archived ones are hidden from lists but stay in reports. */
const facInfo = n => ((SET().facInfo || {})[n]) || {};
const FAC_TYPE = { own: 'Own godown', mkt: 'Marketplace warehouse (SJIT)', store: 'Store', other: 'Other' };
const facLab = n => { const i = facInfo(n); return !i.state && !i.type && !i.archived ? n : n + (i.type === 'mkt' ? ' (' + (i.mkt || 'SJIT') + (i.wh ? ' WH ' + i.wh : '') + ')' : '') + (i.state ? ' · ' + i.state : '') + (i.archived ? ' · archived' : ''); };
const facAll = () => { const s = SET().facs; return (Array.isArray(s) && s.length ? s : (V.fac || [])).filter(f => f && f !== DMG && !facInfo(f).archived); };
/* GST state codes and the GSTIN check digit */
const GST_ST = { 'Jammu and Kashmir': '01', 'Himachal Pradesh': '02', 'Punjab': '03', 'Chandigarh': '04', 'Uttarakhand': '05', 'Haryana': '06', 'Delhi': '07', 'Rajasthan': '08', 'Uttar Pradesh': '09', 'Bihar': '10', 'Sikkim': '11', 'Arunachal Pradesh': '12', 'Nagaland': '13', 'Manipur': '14', 'Mizoram': '15', 'Tripura': '16', 'Meghalaya': '17', 'Assam': '18', 'West Bengal': '19', 'Jharkhand': '20', 'Odisha': '21', 'Chhattisgarh': '22', 'Madhya Pradesh': '23', 'Gujarat': '24', 'Dadra and Nagar Haveli and Daman and Diu': '26', 'Maharashtra': '27', 'Karnataka': '29', 'Goa': '30', 'Lakshadweep': '31', 'Kerala': '32', 'Tamil Nadu': '33', 'Puducherry': '34', 'Andaman and Nicobar Islands': '35', 'Telangana': '36', 'Andhra Pradesh': '37', 'Ladakh': '38' };
function gstinOk(g) { g = String(g || '').toUpperCase(); if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false; const C = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; let t = 0; for (let i = 0; i < 14; i++) { const v = C.indexOf(g[i]) * (i % 2 ? 2 : 1); t += Math.floor(v / 36) + v % 36; } return C[(36 - t % 36) % 36] === g[14]; }
// Channel of a product: live on Myntra / Uniware (default), not live yet, or offline only.
const CH = { live: 'Live', nl: 'Not live yet', off: 'Offline only' };
const chOf = p => p && CH[p.ch] ? p.ch : 'live';
const chBadge = p => { const c = chOf(p); return `<span class="chb ${c === 'live' ? '' : c}">${CH[c]}</span>`; };
// A scanned / typed code that is an older code of a product (before Go live, or merged): says which SKU it is now.
const oldCodeNote = v => { v = String(v || '').trim(); const o = V.skuBy[v.toLowerCase()]; return o && v.toLowerCase() !== String(o.code).toLowerCase() ? `${v} is an old code → ${o.code}` : ''; };
const facList = () => { const a = facAll(); return myFacs ? a.filter(f => myFacs.includes(f)) : a; };
// Vendors, customers, brands, categories: picked from a list, never typed. The admin adds new names (＋ Add new…).
const PICK = { ven: ['vendors', 'vendor', () => V.vendors], cus: ['customers', 'customer', () => V.customers], brand: ['brands', 'brand', () => V.brands], cat: ['cats', 'category', () => V.cats] };
const pickNorm = x => String(x || '').toLowerCase().replace(/[^a-z0-9\u0900-\u0aff]/g, '');
function pickOpts(k) { const [sk, , d] = PICK[k], s = SET()[sk], seen = new Set(), out = [];
  [...(Array.isArray(s) ? s : []), ...((typeof V !== 'undefined' && d()) || [])].map(x => String(x).trim()).filter(Boolean).forEach(x => { const n = pickNorm(x); if (!seen.has(n)) { seen.add(n); out.push(x); } });
  return out.sort(cmp); }
const pickMatch = (k, x) => { const n = pickNorm(x); return n ? pickOpts(k).find(v => pickNorm(v) === n) || '' : ''; };
function fillPick(el, k, val) { el = typeof el === 'string' ? $(el) : el; if (!el) return; el.dataset.pick = k; const L = pickOpts(k), v = val ? pickMatch(k, val) || String(val).trim() : '';
  if (v && !L.includes(v)) L.unshift(v);
  el.innerHTML = `<option value="">${!L.length && !admin ? `No ${PICK[k][1]} yet · ask the admin to add one` : `Choose ${PICK[k][1]}…`}</option>` /* v1211v: staff see why the list is empty */ + L.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('') + (admin ? `<option value="__new">＋ Add new ${PICK[k][1]}…</option>` : '');
  el.value = v; }
// one-line name box in the app's own window (the browser prompt() looked foreign and can be blocked on a phone); reuses the reason window
function askName(title) { return new Promise(res => { const lb = $('rsIn').closest('label').firstChild; lb.textContent = 'Name'; $('rsT').textContent = title; $('rsX').textContent = ''; $('rsIn').value = ''; $('rsDlg').returnValue = '';
  $('rsDlg').onclose = () => { lb.textContent = 'Reason'; res($('rsDlg').returnValue === 'ok' ? $('rsIn').value.trim() : null); }; $('rsDlg').showModal(); $('rsIn').focus(); }); }
document.addEventListener('change', async e => { const el = e.target; if (!el || !el.dataset || !el.dataset.pick || el.value !== '__new') return;
  const k = el.dataset.pick, nm = PICK[k][1]; el.value = '';
  if (!admin) return toast(`Ask the admin to add the new ${nm}.`);
  const n = String(await askName(`New ${nm} name`) || '').replace(/\s+/g, ' ').trim(); if (!n) return;
  const same = pickMatch(k, n);
  if (same) { toast(`“${same}” is already in the list. Selected it.`); fillPick(el, k, same); el.dispatchEvent(new Event('input', { bubbles: true })); return; }
  const sk = PICK[k][0], cur = SET(), data = { ...cur, [sk]: [...(Array.isArray(cur[sk]) ? cur[sk] : []), n] }; delete data.id;
  try { await put('settings', 'main', data); logIt(`Added ${nm} “${n}”`); toast(`${n} added to the ${nm} list`); } catch (x) { return toast(failMsg(x)); }
  fillPick(el, k, n); el.dispatchEvent(new Event('input', { bubbles: true })); });
const facOf = x => facAll().includes(x) ? x : (facAll().find(f => f.toLowerCase() === String(x || '').trim().toLowerCase()) || facList()[0] || '');
const facOpts = (sel, first) => { const L = facList(), extra = sel && !L.includes(sel) ? [sel] : [];
  return (first != null ? `<option value="">${esc(first)}</option>` : '') + L.concat(extra).map(f => `<option value="${esc(f)}"${f === sel ? ' selected' : ''}>${esc(facLab(f))}${facAll().includes(f) || facInfo(f).archived ? '' : ' (not in list)'}</option>`).join(''); };
const lowLimit = () => { const s = SET(); return s.low != null && s.low !== '' ? +s.low : 5; };
/* every size's current buy price, so saving one size never wipes the others */
const buyMap = pid => { const m = {}; ((D.products[pid] || {}).sizes || []).forEach(s => { const b = buyOf(pid, s); if (b) m[s] = b; }); const c = (D.costs[pid] || {}).buy; if (c && typeof c === 'object') Object.keys(c).forEach(s => { if (!(s in m)) m[s] = +c[s] || 0; }); return m; };
const buyOf = (pid, s) => { const c = D.costs[pid]; if (!c) return 0; if (c.buy && typeof c.buy === 'object') return +c.buy[s] || 0; if (c.size && c.size[s] != null) return +c.size[s] || 0; return +c.buy || 0; };
const saleOf = (pid, s) => { const p = D.products[pid]; return p && p.sale ? +p.sale[s] || 0 : 0; };
// Marketplace SKU (Unicommerce / Myntra / Flipkart) is kept per size in skuS when it differs from CODE_SIZE
const skuCode = (p, s) => (p && p.skuS && p.skuS[s]) || (p && p.code || '?') + '_' + s;
const rackOf = (p, s) => p ? String(p.binS && s in p.binS ? p.binS[s] || '' : p.bin || '') : ''; /* a size's own empty rack means cleared */
const reorderOf = p => p && p.reorder != null && p.reorder !== '' ? +p.reorder : lowLimit();
const lineRates = t => { const tp = D.txnprice[t.id] || {}, rates = tp.rates || [], base = (t.lines || []).reduce((a, l, i) => a + (+rates[i] || 0) * (+l.qty || 0), 0), m = base > 0 && +tp.extra ? 1 + (+tp.extra) / base : 1;
  // no line has a rate: the extra charge (freight, packing) is shared by quantity (it was dropped)
  const totQ = (t.lines || []).reduce((a, l) => a + (+l.qty || 0), 0); if (base <= 0 && +tp.extra > 0 && totQ > 0) return (t.lines || []).map(() => +tp.extra / totQ);
  return (t.lines || []).map((l, i) => (+rates[i] || 0) * m); };
// GST % for one line (T7). 1. The product's own GST % when it is filled in (0 is a rate). 2. Else the clothing price rule
// (Settings, on by default): piece price up to the limit (2,500 before GST) -> the lower rate, above -> the higher rate.
// 3. Else the Settings default, else 5. An inclusive price is taken to before GST with the lower rate for the limit check.
const GST_SLAB = [5, 18];
const gstOf = (p, rate, incl) => { const S = SET(); if (p && p.gst != null && p.gst !== '') return +p.gst || 0; if (S.gstSlab !== false) { const lim = +S.gstLim || 2500, tx = incl ? (+rate || 0) / (1 + GST_SLAB[0] / 100) : +rate || 0; return tx <= lim ? GST_SLAB[0] : GST_SLAB[1]; } return +(S.gst ?? 5) || 0; };
const valMethod = () => SET().val || 'last';
const saleCost = (t, i, l) => { const c = V.cogs && V.cogs[t.id + '|' + i]; return c != null ? c : unitCost(l.pid, l.size); };
/* A transfer between facilities: 'i' = different states (a supply, IGST), 'c' = same state under another GSTIN (CGST+SGST), '' = same state and same GSTIN (no GST). */
// EON-F05-002: the state and GSTIN of each facility are stored on a transfer line when it is saved (line.trs); the split uses them, so a later
// change of a facility in Settings does not re-tax an old transfer. A line saved before that is worked out from the facilities as before.
/* F05-003: a facility with no GSTIN of its own uses the company GSTIN only when it is in the company's state (the GSTIN's state code must match); elsewhere it has none. */
const trStateOf = n => { const S = SET(), st = String(facInfo(n).state || S.state || '').trim().toLowerCase(), cs = String(S.state || '').trim().toLowerCase(), cg = String(S.gstin || '').trim().toUpperCase(), own = String(facInfo(n).gstin || '').trim().toUpperCase(); return { s: st, g: own || (cg && st && st === cs && (!GST_ST[S.state] || cg.slice(0, 2) === GST_ST[S.state]) ? cg : '') }; };
const trSupply = (a, b, l) => { const v = l && l.trs, A = v ? { s: v.fs, g: v.fg } : trStateOf(a), B = v ? { s: v.ts, g: v.tg } : trStateOf(b); return A.s && B.s && A.s !== B.s ? 'i' : A.g && B.g && A.g !== B.g ? 'c' : ''; };
/* Tax on transfer lines [{ pid, qty, rate, loc, to }]. The value on a transfer line is always before tax, whatever the sales "rates include GST" setting says. */
const trTax = lines => { const o = { tx: 0, c: 0, i: 0, sup: 0, noVal: 0, g: new Set() }; (lines || []).forEach(l => { const k = trSupply(l.loc, l.to, l); if (!k) return; o.sup++; if (!(+l.rate > 0)) { o.noVal++; return; } const g = gstOf(D.products[l.pid], +l.rate, false), tx = Math.abs(+l.qty || 0) * +l.rate; o.g.add(g); o.tx += tx; if (k === 'i') o.i += tx * g / 100; else o.c += tx * g / 200; }); o.total = o.tx + 2 * o.c + o.i; return o; };
const unitCost = (pid, s) => { const k = pid + '|' + s, m = valMethod(); if (m === 'fifo' && V.fifoUnit[k] != null) return V.fifoUnit[k]; /* a layer at 0 is a real cost: no fallback to the catalog */ const v = m === 'wavg' ? V.wavg[k] : m === 'fifo' ? undefined : V.last[k]; return v || buyOf(pid, s); };

function derive() {
  DV++; AV = null;
  const prods = Object.values(D.products).sort((a, b) => cmp(a.code, b.code));
  const skus = [], skuBy = {}, twin = {}, styleBy = {}, fac = new Set(), brands = new Set(), cats = new Set(), sizes = new Set(), vendors = new Set(), customers = new Set();
  prods.forEach(p => { styleBy[String(p.code).toLowerCase()] = p; p.loc && fac.add(p.loc); p.brand && brands.add(p.brand); p.cat && cats.add(p.cat);
    (p.sizes || []).slice().sort(sizeSort).forEach(s => { sizes.add(s); const o = { k: p.id + '|' + s, pid: p.id, p, s, code: skuCode(p, s), on: p.active !== false }; skus.push(o); const c = o.code.toLowerCase(); if (skuBy[c]) (twin[c] = twin[c] || [skuBy[c]]).push(o); skuBy[c] = o; }); });
  // Old SKU codes of products merged into this one still scan / type in.
  prods.forEach(p => Object.entries(p.alias || {}).forEach(([c, s]) => { const k = String(c).toLowerCase(), o = skuBy[skuCode(p, s).toLowerCase()]; if (o && !skuBy[k]) skuBy[k] = o; if (!styleBy[k.replace(/_[^_]*$/, '')]) styleBy[k.replace(/_[^_]*$/, '')] = p; }));
  const setFacs = (SET().facs || []).filter(Boolean); setFacs.forEach(f => fac.add(f));
  const stock = {}, vt = {}, dmg = {}, tin = {}, tout = {}, active = new Set(), layers = {}, wsum = {}, wq = {}, last = {}, def = {}, cogs = {}, seenFac = new Set();
  // FIFO layers follow the sellable stock (Damaged is out of them). Selling more than is in stock leaves a deficit that the next inward fills first.
  /* c2.6: byDate (SKU change): the moved layers keep their place by date; at the end they sat behind newer purchases of the new SKU */
  const addLayer = (k, d, q, r, byDate) => { const L = layers[k] = layers[k] || [], f = Math.min(def[k] || 0, q); if (f) { def[k] -= f; q -= f; } if (q > 0) { let j = L.length; if (byDate) while (j > 0 && L[j - 1].d > d) j--; L.splice(j, 0, { d, q, r }); } };
  const consume = (k, need) => { const L = layers[k] = layers[k] || []; let q = 0, v = 0; while (need > 0 && L.length) { const x = L[0], u = Math.min(x.q, need); x.q -= u; need -= u; q += u; v += u * x.r; if (x.q <= 0) L.shift(); } if (need > 0) def[k] = (def[k] || 0) + need; return { q, v, rest: need }; };
  const vm = valMethod();
  const txns = Object.values(D.txns).sort((a, b) => dcmp(a.date, b.date) || (a.at || 0) - (b.at || 0));
  txns.forEach(t => {
    if (t.party && !isOpening(t.party)) (['in', 'pret'].includes(t.type) ? vendors : ['out', 'sret'].includes(t.type) ? customers : new Set()).add(t.party);
    const rates = t.type === 'in' && live(t) ? lineRates(t) : null;
    (t.lines || []).forEach((l, i) => {
      const k = l.pid + '|' + l.size; if (live(t)) active.add(k);
      let net = 0;
      eff(t, l).forEach(([loc, q, sk]) => { if (!loc) return; const kk = sk || k, kl = kk + '|' + loc; stock[kl] = (stock[kl] || 0) + q; if (sk && live(t)) active.add(sk);
        if (loc === DMG) dmg[kk] = (dmg[kk] || 0) + q; else { seenFac.add(loc); vt[kk] = (vt[kk] || 0) + q; if (!sk) net += q; }
        if (q > 0) tin[kl] = (tin[kl] || 0) + q; else tout[kl] = (tout[kl] || 0) - q; });
      if (!live(t)) return;
      const q = +l.qty || 0, buy0 = () => buyOf(l.pid, l.size);
      if (t.type === 'conv') { const k2 = l.tpid + '|' + l.tsize, L = layers[k] = layers[k] || []; let need = q, v = 0; /* the cost layers (date + rate) go with the pieces */
        while (need > 0 && L.length) { const x = L[0], u = Math.min(x.q, need); x.q -= u; need -= u; v += u * x.r; addLayer(k2, x.d, u, x.r, true); if (x.q <= 0) L.shift(); }
        if (need > 0) { def[k] = (def[k] || 0) + need; addLayer(k2, t.date, need, last[k] || buy0()); v += need * (last[k] || buy0()); }
        // F01-002: the moved pieces leave the old SKU's weighted-average pool at its average cost (as a sale does)
        if (q > 0 && vm === 'wavg' && wq[k] > 0) { const a2 = wsum[k] / wq[k]; wsum[k] = (wsum[k] || 0) - a2 * q; wq[k] = (wq[k] || 0) - q; if (wq[k] <= 1e-9) { wsum[k] = 0; wq[k] = 0; } }
        if (!last[k2] && last[k]) last[k2] = last[k]; if (q > 0) { wsum[k2] = (wsum[k2] || 0) + v; wq[k2] = (wq[k2] || 0) + q; } cogs[t.id + '|' + i] = q ? v / q : 0; return; }
      if (t.type === 'in') { const r = rates[i] || 0;
        if (r > 0) { wsum[k] = (wsum[k] || 0) + r * q; wq[k] = (wq[k] || 0) + q; last[k] = r; }
        // F01-003: a receipt with no rate goes into the layers at last rate (or buy price); the average must count it at that same cost
        else if (net > 0) { const cr = last[k] || buy0(); wsum[k] = (wsum[k] || 0) + cr * net; wq[k] = (wq[k] || 0) + net; }
        if (net > 0) addLayer(k, t.date, net, r > 0 ? r : last[k] || buy0()); }
      else if (net > 0) { const r = last[k] || buy0(); addLayer(k, t.date, net, r); cogs[t.id + '|' + i] = r; if (vm === 'wavg') { wsum[k] = (wsum[k] || 0) + r * net; wq[k] = (wq[k] || 0) + net; } }
      else if (net < 0) { const c = consume(k, -net), lr = last[k] || buy0();
        // the cost of what left, as it was on that day (profit does not move when buy prices change later)
        cogs[t.id + '|' + i] = (vm === 'fifo' ? (c.v + c.rest * lr) / (-net) : vm === 'wavg' ? (wq[k] ? wsum[k] / wq[k] : buy0()) : lr) || buy0();
        if (vm === 'wavg') { const a2 = wq[k] ? wsum[k] / wq[k] : 0; wsum[k] = (wsum[k] || 0) - a2 * -net; wq[k] = (wq[k] || 0) - -net; if (wq[k] <= 1e-9) { wsum[k] = 0; wq[k] = 0; } } }
    });
  });
  // One code on two products (not merged yet): a scan goes to the active one with the most stock, and the app warns.
  Object.entries(twin).forEach(([c, list]) => { skuBy[c] = list.slice().sort((a, b) => (b.on - a.on) || ((vt[b.k] || 0) - (vt[a.k] || 0)))[0]; });
  const wavg = {}, fifoUnit = {};
  Object.keys(wsum).forEach(k => { if (wq[k] > 0) wavg[k] = wsum[k] / wq[k]; });
  Object.entries(layers).forEach(([k, L]) => { const q = L.reduce((a, x) => a + x.q, 0), v = L.reduce((a, x) => a + x.q * x.r, 0); if (q > 0) fifoUnit[k] = v / q; });
  // Facilities: the ones in Settings, and any other place that still holds stock (an old, emptied place drops off the lists).
  const held = new Set(); Object.entries(stock).forEach(([kl, q]) => { if (q) held.add(kl.slice(kl.lastIndexOf('|') + 1)); });
  seenFac.forEach(f => { if (!setFacs.length || held.has(f)) fac.add(f); });
  if (setFacs.length) [...fac].forEach(f => { if (!setFacs.includes(f) && !held.has(f)) fac.delete(f); });
  fac.delete(DMG);
  // orders: pending quantities, reserved stock
  const doneBy = { po: {}, so: {} };
  txns.forEach(t => { if (!live(t)) return; const key = t.type === 'in' && t.po ? ['po', t.po] : t.type === 'out' && t.so ? ['so', t.so] : null; if (!key) return;
    const m = doneBy[key[0]][key[1]] = doneBy[key[0]][key[1]] || {}; (t.lines || []).forEach(l => { const k = l.pid + '|' + l.size; m[k] = (m[k] || 0) + (+l.qty || 0); }); });
  const reserved = {}, poPend = {}, orderState = {};
  [['po', D.po], ['so', D.so]].forEach(([kind, col]) => Object.values(col).forEach(o => {
    // F06-001: a facility-limited device has only its own challans; the server sends the received/dispatched totals over all facilities (osum)
    const sv = D.osum && D.osum[kind + ':' + o.id], done = sv ? (sv.done || {}) : (doneBy[kind][o.id] || {}); let want = 0, got = 0; const pend = {};
    (o.lines || []).forEach(l => { const k = l.pid + '|' + l.size, w = +l.qty || 0; want += w; });
    const left = { ...done };
    (o.lines || []).forEach(l => { const k = l.pid + '|' + l.size, w = +l.qty || 0, g = Math.min(w, left[k] || 0); left[k] = (left[k] || 0) - g; got += g; pend[k] = (pend[k] || 0) + (w - g); });
    orderState[o.id] = { want, got, pend, done };
    if (o.status === 'open') Object.entries(pend).forEach(([k, q]) => { if (q > 0) (kind === 'so' ? reserved : poPend)[k] = ((kind === 'so' ? reserved : poPend)[k] || 0) + q; });
    o.party && (kind === 'po' ? vendors : customers).add(o.party);
  }));
  V = { prods, skus, skuBy, twin, styleBy, stock, vt, dmg, tin, tout, active, txns, layers, wavg, fifoUnit, last, reserved, poPend, orderState, cogs,
    fac: [...fac].sort(cmp), brands: [...brands].sort(cmp), cats: [...cats].sort(cmp), sizes: [...sizes].sort(sizeSort), vendors: [...vendors].sort(cmp), customers: [...customers].sort(cmp) };
  V.parties = [...new Set([...V.vendors, ...V.customers])].sort(cmp);
  Object.assign(V, derivePieces(txns));
  pcDupCheck();
}
// Safety net: one SKU at one place can never have more pieces in stock than its stock quantity.
// Extra IDs (the same stock given IDs twice) are kept out of aging and listed in Aging as duplicates.
function pcDupCheck() { const dup = [];
  Object.entries(V.pcPool || {}).forEach(([kl, a]) => { const extra = a.length - Math.max(0, V.stock[kl] || 0); if (extra <= 0) return;
    // the extra ones: first IDs from "Give IDs" (old stock tagged again), then the IDs given last
    const fromTag = n => V.pc[n] && V.pc[n].ev[0] && V.pc[n].ev[0][1] === 'tag' ? 1 : 0;
    const drop = new Set([...a].sort((x, y) => (fromTag(y) - fromTag(x)) || y - x).slice(0, extra));
    V.pcPool[kl] = a.filter(n => !drop.has(n)); drop.forEach(n => { if (V.pc[n]) V.pc[n].st = 'dup'; dup.push(n); }); });
  V.pcDup = dup.sort((a, b) => a - b); }
const status = o => { const t = myFacs ? myFacs.reduce((a, f) => a + (V.stock[o.k + '|' + f] || 0), 0) : (V.vt[o.k] || 0), q = t - (V.reserved[o.k] || 0); return t <= 0 ? 'out' : q <= reorderOf(o.p) ? 'low' : 'ok'; }; // batch 2 bug 83: a restricted user's counts are their own facilities' stock
const freeQty = k => (V.vt[k] || 0) - (V.reserved[k] || 0);

/* ---------- piece IDs: one ID per piece, from inward to sale ---------- */
const AG = () => D.settings.aging || {};
const agRate = () => { const r = AG().rate; return r == null || r === '' ? 1.5 : +r || 0; };          // interest % per month
const agBands = () => { const b = AG().bands || [30, 60, 90]; return [+b[0] || 30, +b[1] || 60, +b[2] || 90]; };
const pcPre = () => String(AG().pre || 'EE').toUpperCase().replace(/[^A-Z]/g, '') || 'EE';
const pcCode = n => pcPre() + String(n).padStart(6, '0');
const pcNum = v => { const m = String(v || '').trim().toUpperCase().match(/^([A-Z]+)0*(\d{1,9})$/); return m && (m[1] === pcPre() || (AG().oldPre || []).includes(m[1])) ? +m[2] : 0; }; // labels with an older start letter still read
const ipd = buy => (+buy || 0) * agRate() / 100 / 30;                                                  // interest per day for one piece (today's rate)
// F10-001: a dated rate history (settings.aging.rates, like rent): a day is charged at the rate in force that day. No history: the one rate.
const agRates = () => { const R = AG().rates; return Array.isArray(R) && R.length ? R.map(x => ({ n: dayNo(x.from), r: +x.rate || 0 })).sort((x, y) => x.n - y.n) : null; };
// interest factor for the days [a, b) (day numbers): the sum over the days of the rate in force that day, / 30 / 100. Multiply by the buy price.
const intFac = (a, b) => { if (!(b > a)) return 0; const R = agRates(); if (!R) return (b - a) * agRate() / 3000; let r = R[0].r, tot = 0, cur = a; R.forEach(x => { if (x.n <= a) r = x.r; }); R.forEach(x => { if (x.n > a && x.n < b) { tot += (x.n - cur) * r; cur = x.n; r = x.r; } }); return (tot + (b - cur) * r) / 3000; };
const pcKind = (type, q) => type === 'in' || type === 'sret' || (type === 'adj' && q > 0) ? 'add' : type === 'out' || type === 'pret' || (type === 'adj' && q < 0) ? 'rem' : type === 'tr' || type === 'dmg' || type === 'conv' ? 'move' : '';
// the age of a piece is asked many times per draw (aging summary: 10+ times per piece); remember it per piece until its dates or the day change
const pcDaysC = new WeakMap();
const pcDays = p => { if (!p || typeof p !== 'object') return Math.max(0, daysBetween(p.since, p.out || srvToday())); const t = srvToday(), c = pcDaysC.get(p);
  if (c && c.t === t && c.s === p.since && c.o === p.out) return c.v; const v = Math.max(0, daysBetween(p.since, p.out || t)); pcDaysC.set(p, { t, s: p.since, o: p.out, v }); return v; };
function derivePieces(txns) {
  const P = {}, pool = {}; let max = 0;
  const take = (kl, n) => { const a = pool[kl]; if (!a) return false; const i = a.indexOf(n); if (i < 0) return false; a.splice(i, 1); return true; };
  const put1 = (kl, n) => (pool[kl] = pool[kl] || []).push(n);
  const run = {}, pend = {}; // run: pieces at a place so far, by date · pend: lines waiting for pieces that come in on a later date
  const dest = (t, l, k) => t.type === 'conv' ? l.tpid + '|' + l.tsize + '|' + l.loc : k + '|' + (t.type === 'dmg' ? DMG : l.to);
  const blank = (kl, u) => { const c = pend[kl]; for (let i = 0; c && u > 0 && i < c.length;) { if (!c[i].n) { c.splice(i, 1); u--; } else i++; } }; // pieces without IDs came in: they fill waiting lines first
  const leave = (n, t, l, kind, k) => { const p = P[n]; if (!p) return;
    if (t.type === 'conv') { p.pid = l.tpid; p.size = l.tsize; p.ev.push([t.date, 'conv', t.id, l.loc, l.loc, k]); arrive(dest(t, l, k), n); } /* same piece, new SKU: inward date and cost stay */
    else if (kind === 'move') { const to = t.type === 'dmg' ? DMG : l.to; p.loc = to; p.st = to === DMG ? 'dmg' : 'in'; p.ev.push([t.date, t.type, t.id, l.loc, to]); arrive(dest(t, l, k), n); }
    else { p.st = t.type === 'out' ? 'sold' : t.type === 'pret' ? 'pret' : 'lost'; p.out = t.date; p.outT = t.id; p.sale = t.type === 'out' ? +l.rate || 0 : 0; p.ev.push([t.date, t.type, t.id, l.loc]); } };
  const arrive = (kl, n) => { const c = pend[kl] || []; let i = c.findIndex(x => x.n === n); if (i < 0) i = c.findIndex(x => !x.n);
    if (i < 0) return put1(kl, n); const x = c.splice(i, 1)[0]; leave(n, x.t, x.l, x.kind, x.k); };
  const ev = txns.filter(live).map(t => ({ d: t.date, at: t.at || 0, t }));
  Object.values(D.tags || {}).forEach(g => ev.push({ d: g.date, at: g.at || 0, g }));
  ev.sort((a, b) => dcmp(a.d, b.d) || a.at - b.at);
  for (const e of ev) {
    if (e.g) { (e.g.lines || []).forEach(l => (l.ser || []).forEach((n, j) => { max = Math.max(max, n); if (P[n] && (P[n].st === 'in' || P[n].st === 'dmg')) return;
      const loc = l.loc || facAll()[0] || ''; P[n] = { n, pid: l.pid, size: l.size, loc, st: loc === DMG ? 'dmg' : 'in', first: (l.d || [])[j] || e.d, since: (l.d || [])[j] || e.d, buy: +(l.r || [])[j] || buyOf(l.pid, l.size), ev: [[e.d, 'tag', e.g.id, loc]] }; put1(l.pid + '|' + l.size + '|' + loc, n); })); continue; }
    const t = e.t, rates = t.type === 'in' ? lineRates(t) : null;
    (t.lines || []).forEach((l, i) => {
      const q = +l.qty || 0, kind = pcKind(t.type, q), k = l.pid + '|' + l.size, ser = l.ser || [];
      if (kind === 'add') {
        const loc = stockLoc(t, l), ids = ser.slice(0, Math.abs(q));
        blank(k + '|' + loc, Math.abs(q) - ids.length); run[k + '|' + loc] = (run[k + '|' + loc] || 0) + Math.abs(q);
        ids.forEach(n => { max = Math.max(max, n); let p = P[n];
          if (p && (p.st === 'in' || p.st === 'dmg')) take(p.pid + '|' + p.size + '|' + p.loc, n);
          if (!p) p = P[n] = { n, pid: l.pid, size: l.size, first: t.date, ev: [], buy: rates ? rates[i] || buyOf(l.pid, l.size) : buyOf(l.pid, l.size) };
          Object.assign(p, { loc, st: loc === DMG ? 'dmg' : 'in', since: t.date, out: '', outT: '', sale: 0 }); p.ev.push([t.date, t.type, t.id, loc]); arrive(k + '|' + loc, n); });
        return; }
      if (kind !== 'rem' && kind !== 'move') return;
      const from = k + '|' + l.loc, want = Math.abs(q), got = [], had = Math.max(0, run[from] || 0);
      ser.forEach(n => { if (got.length < want && take(from, n)) got.push(n); });
      while (got.length < want && pool[from] && pool[from].length) got.push(pool[from].shift());
      // dated before the stock it uses came in (a transfer dated before its inward): those pieces leave as soon as they arrive
      const late = Math.min(want - got.length, Math.max(0, want - had)), named = [...new Set(ser)].filter(n => !got.includes(n)).slice(0, late);
      for (let j = 0; j < late; j++) (pend[from] = pend[from] || []).push({ n: named[j] || 0, t, l, kind, k });
      run[from] = (run[from] || 0) - want;
      if (kind === 'move') { const to = dest(t, l, k); blank(to, want - got.length - late); run[to] = (run[to] || 0) + want; }
      got.forEach(n => leave(n, t, l, kind, k));
    });
  }
  const bySince = (a, b) => dcmp(P[a].since, P[b].since) || a - b;
  Object.values(pool).forEach(a => a.sort(bySince));
  return { pc: P, pcPool: pool, pcMax: max };
}
// Pieces to use for a stock-out / transfer line: the ones scanned first, then the oldest at that facility.
function pcPick(avail, kl, want, scanned) {
  const A = avail[kl] || (avail[kl] = [...((V.pcPool || {})[kl] || [])]), got = [];
  for (const n of scanned || []) { if (got.length >= want) break; if (got.includes(n)) continue; const i = A.indexOf(n);
    if (i < 0) { const p = V.pc[n]; return { err: `Piece ${pcCode(n)} is ${!p ? 'not known' : p.st === 'in' || p.st === 'dmg' ? 'at ' + p.loc + ', not here' : 'already ' + ({ sold: 'sold', pret: 'returned to vendor', lost: 'written off', dup: 'a duplicate ID' }[p.st] || 'gone')}.` }; }
    A.splice(i, 1); got.push(n); }
  while (got.length < want && A.length) got.push(A.shift());
  return { got };
}
// Before an entry is saved: give every piece its ID (new ones from the server for stock coming in).
async function pcAssign(type, out, old, src) {
  if (!V.pc || isOrder(type)) return '';
  const avail = {}, A = kl => avail[kl] || (avail[kl] = [...((V.pcPool || {})[kl] || [])]), oldAdd = new Set(), oldSer = {};
  if (old) (old.lines || []).forEach(l => { const ser = l.ser || []; if (!ser.length) return; const k = l.pid + '|' + l.size, kind = pcKind(old.type, +l.qty || 0); (oldSer[k] = oldSer[k] || []).push(...ser);
    if (!live(old)) return;
    if (kind === 'add') { ser.forEach(n => oldAdd.add(n)); const kl = k + '|' + stockLoc(old, l); avail[kl] = A(kl).filter(n => !ser.includes(n)); }
    else { const kl = k + '|' + l.loc; ser.forEach(n => { if (!A(kl).includes(n)) A(kl).push(n); }); A(kl).sort((a, b) => cmp((V.pc[a] || {}).since, (V.pc[b] || {}).since) || a - b);
      if (kind === 'move') { const to = old.type === 'conv' ? l.tpid + '|' + l.tsize + '|' + l.loc : k + '|' + (old.type === 'dmg' ? DMG : l.to); avail[to] = A(to).filter(n => !ser.includes(n)); } } });
  let need = 0; const adds = [];
  for (const [i, l] of out.entries()) {
    const q = +l.qty || 0, kind = pcKind(type, q), want = Math.abs(q), k = l.pid + '|' + l.size, sc = [...new Set(((src[i] || {}).ser || []).map(Number).filter(Boolean))];
    if (kind === 'add') {
      const keep = [];
      for (const n of sc) { const p = V.pc[n]; if (keep.length >= want) break;
        if (p && (p.st === 'in' || p.st === 'dmg') && !oldAdd.has(n)) return `Piece ${pcCode(n)} is already in stock at ${p.loc}.`;
        if (p && type === 'in' && ['sold', 'pret', 'lost'].includes(p.st) && !oldAdd.has(n)) return `Piece ${pcCode(n)} is ${({ sold: 'sold (a piece coming back from a customer is a Sales return)', pret: 'returned to the vendor', lost: 'written off' })[p.st]}. Not an inward.`; // T113
        if (p && (p.pid !== l.pid || p.size !== l.size)) return `Piece ${pcCode(n)} is ${skuCode(D.products[p.pid], p.size)}, not ${skuCode(D.products[l.pid], l.size)}.`;
        keep.push(n); }
      for (const n of oldSer[k] || []) { if (keep.length >= want) break; if (!keep.includes(n) && oldAdd.has(n)) keep.push(n); }
      // every piece gets its own ID: the ones still missing get new IDs, also on an old entry saved before IDs started
      const miss = want - keep.length;
      l.ser = keep; adds.push([l, miss]); need += miss;
    } else if (kind === 'rem' || kind === 'move') {
      const r = pcPick(avail, k + '|' + l.loc, want, sc.length ? sc : (oldSer[k] || []).filter(n => A(k + '|' + l.loc).includes(n)));
      if (r.err) return r.err;
      // F02-001: the server takes a line with no IDs or with exactly qty IDs. Fewer tagged pieces than qty: the line goes out untagged (not with a short list).
      const whole = r.got.length > 0 && r.got.length === want; if (whole) l.ser = r.got; else delete l.ser;
      if (kind === 'move') { const to = type === 'conv' ? l.tpid + '|' + l.tsize + '|' + l.loc : k + '|' + (type === 'dmg' ? DMG : l.to); (whole ? r.got : []).forEach(n => A(to).push(n)); }
    }
  }
  if (need > 0) { const fresh = await pcAlloc(need); let j = 0; adds.forEach(([l, n]) => { l.ser = l.ser.concat(fresh.slice(j, j + n)); j += n; }); }
  out.forEach(l => { if (l.ser && !l.ser.length) delete l.ser; });
  return '';
}
async function pcAlloc(n) {
  if (n <= 0) return [];
  let from;
  // the server gives at most 5,000 numbers at a time: a bigger count is asked for in parts (was: one call, which failed)
  const out = []; for (let left = n; left > 0;) { const k = Math.min(5000, left); let from;
    if (typeof window.cfSerial === 'function') from = (await window.cfSerial(k)).from;
    else { from = Math.max(V.pcMax || 0, +(lsGet('erpPcLast', 0)) || 0) + 1; lsSet('erpPcLast', from + k - 1); }
    for (let i = 0; i < k; i++) out.push(from + i); left -= k; }
  return out;
}
// Lines written straight to the database (opening stock): give them new IDs.
async function pcFill(lines) { const n = lines.reduce((a, l) => a + Math.max(0, +l.qty || 0), 0), f = await pcAlloc(n); let j = 0; lines.forEach(l => { const q = Math.max(0, +l.qty || 0); l.ser = f.slice(j, j + q); j += q; }); return lines; }

/* ---------- storage ---------- */
const LKEY = 'storeErpLocal3';
const saveLocal = () => { try { localStorage.setItem(LKEY, JSON.stringify(D)); } catch (e) { toast('This device storage is full.'); } };
async function put(col, id, data) { if (local) { (D[col] = D[col] || {})[id] = { ...data, id }; dirty = true; saveLocal(); schedule(); return; } await db.collection(col).doc(id).set(data); }
async function del(col, id) { if (local) { if (D[col]) delete D[col][id]; dirty = true; saveLocal(); schedule(); return; } await db.collection(col).doc(id).delete(); }
// Several saves that must happen together (merge, delete with its prices): sent in one request, so a lost
// connection cannot leave half of them done. ops: [[col, id, data]] or [[col, id, null]] to delete.
async function putMany(ops) { if (local) { ops.forEach(([c, i, d]) => d ? put(c, i, d) : del(c, i)); return; } const g = ops.length > 1 ? uid('g') : null; await Promise.all(ops.map(([c, i, d]) => d ? db.collection(c).doc(i).set(d, { g }) : db.collection(c).doc(i).delete({ g }))); }
async function getDoc(col, id) { if (local) { const l = lsGet('erpAtt', {}); return col === 'att' ? l[id] || null : (D[col] || {})[id] || null; } const g = await db.collection(col).doc(id).get(); return g.exists ? g.data() : null; }
async function putAtt(id, data) { if (local) { const l = lsGet('erpAtt', {}); if (data) l[id] = data; else delete l[id]; lsSet('erpAtt', l); return; } if (data) await db.collection('att').doc(id).set(data); else await db.collection('att').doc(id).delete(); }
// F20-007: server text in the user's language (i18n.js lists the messages); English as the server sent it when i18n is not loaded
const srvT = (m, pre) => window.srvText ? window.srvText(m, pre) : (pre ? pre + ': ' + m : m);
const failMsg = e => { const c = e && e.code, m = String(e && e.message || '');
  if (/duplicate_code/.test(m)) return 'This item code is already used by another product. Use Products → Duplicates to merge.';
  if (/duplicate_no/.test(m)) return 'This number is already used by another entry (maybe saved from another device just now). Change the number and save again.';
  if (/no_stock: /.test(m)) return m.replace(/^.*no_stock: /, '');
  return c === 'aborted' ? 'Someone else changed this record just now. Close it, open it again and redo your change.'
    : c === 'permission_denied' ? (m && m !== c && !/^Not allowed$/.test(m) ? srvT(m.replace(/^Not allowed: /, ''), 'You do not have permission for this') : srvT('You do not have permission for this') + '.')
    : c === 'too_large' ? 'This record is too large (photo or file too big). Use a smaller photo.'
    : c === 'rate_limited' ? (m && m !== c ? srvT(m) : srvT('Too many requests. Wait a minute and try again.'))
    : c === 'quota_exceeded' ? 'Storage is full: delete old data and try again.'
    : c === 'invalid_argument' ? (m && m !== c ? srvT(m, 'Not saved') : srvT('the data was not accepted.', 'Not saved'))
    : c === 'unauthenticated' ? 'You are signed out. Sign in again.'
    : 'Could not save. Check the connection and try again.'; };
let booting = true, gotData = false; // the page shows Loading until the first data arrives
let rT, drawn = false; function schedule() { clearTimeout(rT); rT = setTimeout(refresh, drawn ? 40 : 0); } // the first screen is drawn at once; later changes wait 40 ms so a burst of them draws once
// the banner floats at the top (fixed): showing or hiding it no longer pushes the page content down
const showStatus = m => { const el = $('status'); el.textContent = m; Object.assign(el.style, { position: 'fixed', top: '10px', left: '12px', right: '12px', zIndex: '60', display: 'block' }); };
const hideStatus = () => $('status').style.display = 'none';

async function start() {
  try { userCap = await claude.use('user'); } catch (e) {}
  try { db = await claude.use('db'); } catch (e) {}
  if (userCap) { shareAdmin = !!(await userCap.canEdit().catch(() => false)); shareWrite = (await userCap.can('data.write').catch(() => null)) !== false; owner = !!(await userCap.isOwner().catch(() => false)); me = await userCap.id().catch(() => null); }
  if (!db) {
    local = true; shareAdmin = shareWrite = owner = true;
    try { const s = JSON.parse(localStorage.getItem(LKEY) || 'null'); if (s) Object.keys(s).forEach(k => D[k] = s[k] || {}); } catch (e) {}
    $('sync').textContent = 'This device only';
    showStatus('The server is not available here, so data stays on this device only.');
    ready = true; refresh(); return;
  }
  const cols = shareAdmin ? COLS_ADMIN : COLS_STAFF, got = new Set();
  const timer = setTimeout(() => { if (booting) { booting = false; document.body.classList.remove('boot'); } if (!ready) showStatus('Data cannot be reached yet. It will appear when the connection comes back.'); }, 10000);
  cols.forEach(col => db.collection(col).onSnapshot(snap => {
    // keep the same object for a record that did not change (fewer copies, faster)
    const m = {}, was = D[col] || {}; snap.docs.forEach(d => { if (!d.exists) return; const x = d.data(), o = was[d.id]; m[d.id] = o && o._src === x ? o : Object.defineProperty({ ...x, id: d.id }, '_src', { value: x }); }); D[col] = m;
    // redraw stock figures only when a record really changed (same ids, same objects = nothing new to show)
    const chg = Object.keys(m).length !== Object.keys(was).length || Object.keys(m).some(id => m[id] !== was[id]);
    if (STOCK_COLS.has(col) && (chg || !gotData)) dirty = true;
    gotData = true;
    if (!snap.metadata.fromCache) got.add(col);
    if (got.size === cols.length && !ready) { ready = true; clearTimeout(timer); hideStatus(); askAccess(); }
    $('sync').textContent = ready ? '● Live' : 'Syncing…'; schedule();
  }, () => { clearTimeout(timer); booting = false; document.body.classList.remove('boot'); $('sync').textContent = 'Offline'; showStatus('Live sync stopped. Reload the page to reconnect.'); }));
}
let asked = false;
async function askAccess() {
  if (asked || local || !me || !db || shareAdmin || D.team[me] || typeof window.cfSerial === 'function') return; asked = true; // sign-in is by name + PIN here, no access requests
  try { const d = db.collection('seen').doc(me), g = await d.get(); if (!g.exists) await d.set({ at: Date.now() }); } catch (e) {}
}

/* ---------- roles, operators and session ---------- */
const PERMS = [['export', 'Export Excel / PDF'], ['cancel', 'Cancel challans'], ['edit', 'Edit challans']];
let sess = null;
try { sess = JSON.parse(sessionStorage.getItem('erpSess') || 'null'); } catch (e) {}
const saveSess = () => { try { sess ? sessionStorage.setItem('erpSess', JSON.stringify(sess)) : sessionStorage.removeItem('erpSess'); } catch (e) {} };
const can = p => admin || !!myPerms[p];
/* Rights per screen: v = view, a = add, e = edit, d = delete / cancel. The server checks the same rights. */
const SCR = [
  ['dashboard', 'Dashboard', 'Main', 'v'], ['scan', 'Quick Scan', 'Stock', 'va'], ['overview', 'Stock overview', 'Stock', 'v'],
  ['in', 'Inward', 'Stock', 'vaed'], ['out', 'Outward / dispatch', 'Stock', 'vaed'], ['sret', 'Sales return', 'Stock', 'vaed'], ['pret', 'Purchase return', 'Stock', 'vaed'],
  ['tr', 'Transfer', 'Stock', 'vaed'], ['dmg', 'Damage', 'Stock', 'vaed'], ['adj', 'Adjustment', 'Stock', 'vaed'], ['conv', 'SKU change (style to style)', 'Stock', 'vaed'], ['count', 'Physical count', 'Stock', 'va'],
  ['ledger', 'Stock ledger', 'Stock', 'v'], ['aging', 'Aging (piece IDs, interest)', 'Stock', 've'], ['catalog', 'Products', 'Stock', 'vaed'],
  ['store', 'Store (packaging & office supplies)', 'Stock', 'vae'], ['returns', 'Returns (returned parcels)', 'Stock', 'vae'], /* only an admin deletes */
  ['so', 'Sales orders', 'Orders', 'vaed'], ['po', 'Purchase orders', 'Orders', 'vaed'], ['reports', 'Reports', 'Main', 'v'], ['finance', 'Finance (vendor payments)', 'Main', 'vaed'],
  ['edp', 'EDP Reporting (morning check, daily report)', 'EDP', 'vae'], /* EDP: its own unit; a report is deleted by an admin only */
  ['chat', 'Team chat (messages, photos, groups)', 'Chat', 'v']]; /* on for every role until unticked; who is in a chat decides who reads it, not this right */
const ACTS = [['v', 'View'], ['a', 'Add'], ['e', 'Edit'], ['d', 'Delete / cancel']];
const RXTRA = [['money', 'See buy price, stock value, profit and interest'], ['export', 'Download Excel / PDF']];
const TXN_SCR = ['in', 'out', 'sret', 'pret', 'tr', 'dmg', 'adj', 'conv'];
const STAFF_DEF = { dashboard: 'v', scan: 'va', overview: 'v', in: 'va', out: 'va', sret: 'va', tr: 'va', dmg: 'va', ledger: 'v', aging: 'v', catalog: 'v', so: 'vae', reports: 'v' };
const VIEW_DEF = { dashboard: 'v', scan: 'v', overview: 'v', in: 'v', out: 'v', sret: 'v', tr: 'v', dmg: 'v', ledger: 'v', aging: 'v', catalog: 'v', so: 'v', reports: 'v' };
const ROLE_FIX = { super: 'Super Admin', admin: 'Admin', staff: 'Staff', viewer: 'View only' };
const roleName = id => (D.roles && D.roles[id] && D.roles[id].name) || ROLE_FIX[id] || 'Staff (role removed)';
const hasSuperNow = () => Object.values(D.ops).some(o => o.role === 'super' && o.active !== false);
// The rights a user gets from their role (null = everything)
function rightsFor(o) {
  const id = (o && o.role) || 'staff'; if (id === 'admin' || id === 'super') return null;
  const rd = D.roles && D.roles[id]; let R, X;
  if (rd) { R = { ...(rd.rights || {}) }; X = { money: !!rd.money, export: rd.export !== false }; }
  else if (id === 'viewer') { R = { ...VIEW_DEF }; X = { export: true }; } else { R = { ...STAFF_DEF }; X = { export: true }; }
  if (o && o.perms && typeof o.perms === 'object') { /* as the server does, for any role (was: Staff only, so Edit / Cancel were hidden from a user the server allows, and "no export" was not applied) */ if (o.perms.edit) TXN_SCR.forEach(k => { if (R[k] && !R[k].includes('e')) R[k] += 'e'; }); if (o.perms.cancel) TXN_SCR.forEach(k => { if (R[k] && !R[k].includes('d')) R[k] += 'd'; }); if (o.perms.export === false) X.export = false; }
  if (R.chat == null) R.chat = 'v'; /* team chat: every role has it until the admin unticks it (as on the server) */
  if (id === 'viewer') Object.keys(R).forEach(k => R[k] = R[k].replace(/[aed]/g, ''));
  return { R, X, write: Object.values(R).some(v => /[aed]/.test(v || '')) };
}
/* Store and Returns: a role with no entry keeps what its users had before (the same rule as has() on the server): see, add and
   edit when the role can enter anything, else see only. '' saved on the role = no access. */
const FREE_SCR = ['store', 'returns'];
const freeRight = (R, k, write) => R[k] ?? (FREE_SCR.includes(k) ? (write ? 'vae' : 'v') : '');
const withFree = (R, write) => ({ ...R, ...Object.fromEntries(FREE_SCR.map(k => [k, freeRight(R, k, write)])) });
let myWrite = true;
const canS = (k, a = 'v') => admin || !!(myR && freeRight(myR, k, myWrite).includes(a));
const canAny = k => ['a', 'e', 'd'].some(a => canS(k, a));
// main tab → can this user open it
const COMPANY_OF = { edp: 'edp', yamuna: 'yamuna', fabtex: 'fabtex', teaching: 'teaching', elite: 'elite', etnowear: 'etnowear', chat: 'chat', tasks: 'tasks', admin: 'admin' }; // every other screen is in the EON company
const tabOK = t => admin || (coOK(COMPANY_OF[t] || 'eon') && ({ dashboard: canS('dashboard'), scan: canS('scan'), overview: canS('overview'), inward: canS('in'), outward: canS('out'), ops: ['sret', 'pret', 'tr', 'dmg', 'adj', 'count', 'conv'].some(k => canS(k)),
  orders: canS('so') || canS('po'), catalog: canS('catalog'), reports: canS('reports'), ledger: canS('ledger'), aging: canS('aging'), finance: canS('finance'), edp: canS('edp'), yamuna: true, fabtex: true, teaching: true, elite: true, etnowear: true, chat: canS('chat'), tasks: true, store: canS('store'), returns: canS('returns'), admin: false })[t]);
// A user whose role has the EDP right and nothing else: sees only the EDP screen (the server sends that user no stock data).
/* Companies (UI 1 + Companies): EON, EDP, Chat, Tasks, Admin. Same rule as the server (cosOf in functions/api/[[path]].js): the list saved on the user (cos) when there is one,
   else derived from the role's rights, so today's users keep today's access. A company is a gate on top of the role's rights. Admin = the admin role. */
const COS = ['eon', 'edp', 'yamuna', 'fabtex', 'teaching', 'elite', 'etnowear', 'chat', 'tasks']; // the 5 new companies: placeholder screens only, membership gate only
let myCo = null;
/* Admin company access (owner rule): Chat and Tasks are for every user of every company: always in the list, no user list switches them off.
   CO_PICK: the companies an admin ticks per user. CO_NAME: the names shown. Same lists on the server: keep both in step. */
const CO_ALWAYS = ['chat', 'tasks'], CO_PICK = COS.filter(c => !CO_ALWAYS.includes(c));
const CO_NAME = { eon: 'EON', edp: 'EDP', yamuna: 'Yamuna Ji', fabtex: 'Fabtex', teaching: 'Teaching', elite: 'Elite Edition', etnowear: 'Etnowear', chat: 'Chat', tasks: 'Tasks', admin: 'Admin' };
function coSet(o, R) { if (o && Array.isArray(o.cos)) return new Set([...o.cos.filter(c => COS.includes(c)), ...CO_ALWAYS]); const edp = !!(R && R.edp), eon = Object.keys(R || {}).some(k => k !== 'edp' && k !== 'chat' && !!R[k]); /* F12-008: same rule as the server (cosOf) */ return new Set([...(eon ? ['eon'] : []), ...(edp ? ['edp'] : []), ...CO_ALWAYS]); }
/* The screen a user lands on: the first screen of a company of their own (a user with one company opens straight in it); Chat or Tasks only when there is no company. */
const firstTab = () => TABS.filter(t => !CO_ALWAYS.includes(t)).find(tabOK) || TABS.find(tabOK);
const coOK = c => admin || !!(myCo && myCo.has(c));
// The EDP company without EON: sees only the EDP screen (the server sends that user no stock data)
const edpOnly = () => !admin && !!myCo && myCo.has('edp') && !myCo.has('eon');
const opNow = () => sess && sess.k === 'op' ? D.ops[sess.id] || null : null;
function computeRole() {
  const t = me ? D.team[me] : null, teamOn = Object.keys(D.team).length > 0;
  let r;
  if (local || owner) r = 'admin';
  else if (!ready) r = shareAdmin ? 'admin' : shareWrite ? 'staff' : 'viewer';
  else if (t && t.active === false) r = 'paused';
  else if (t) r = t.role === 'admin' ? (shareAdmin ? 'admin' : 'staff') : t.role === 'viewer' ? 'viewer' : 'staff';
  else if (!teamOn || shareAdmin) r = shareAdmin ? 'admin' : shareWrite ? 'staff' : 'viewer';
  else r = 'pending';
  acctRole = r; let prof = t;
  if (sess && sess.k === 'op' && ready) { const op = opNow(); if (!op || op.active === false) { sess = null; saveSess(); }
    else if (r !== 'pending' && r !== 'paused') { const rf = rightsFor(op); r = !rf ? (shareAdmin ? 'admin' : 'staff') : rf.write ? 'staff' : 'viewer'; prof = op; } }
  role = r; admin = r === 'admin'; canWrite = (r === 'admin' || r === 'staff') && shareWrite;
  const rf = admin ? null : prof && sess && sess.k === 'op' ? rightsFor(prof) : rightsFor({ role: r === 'viewer' ? 'viewer' : 'staff', perms: prof && prof.perms });
  myRole = prof && sess && sess.k === 'op' ? prof.role || 'staff' : r === 'viewer' ? 'viewer' : r;
  myWrite = rf ? rf.write : true; myR = rf ? rf.R : null; myCo = admin ? new Set([...COS, 'admin']) : coSet(prof, myR); seeMoney = admin || !!(rf && rf.X.money);
  // EON-F12-001: with no Super Admin in the database, a user Admin is not Super Admin here (the server refuses role changes for them);
  // they see only the "Make me Super Admin" button. The old rule (every Admin is Super until one exists) stays for the non-user session.
  isSuper = admin && (myRole === 'super' || local || (!(sess && sess.k === 'op') && !hasSuperNow()));
  myFacs = r !== 'admin' && prof && prof.facs && prof.facs.length ? prof.facs : null;
  myPerms = { export: admin || !!(rf && rf.X.export), cancel: false, edit: false };
  const gate = r === 'pending' || r === 'paused';
  document.body.classList.toggle('gated', gate); $('gate').hidden = !gate; setTitle();
  if (gate) { $('gateT').textContent = r === 'paused' ? 'Your access is paused' : 'Waiting for admin approval';
    $('gateX').textContent = r === 'paused' ? 'An admin has paused your account in this app. Contact your admin to turn it back on.' : 'Ask an admin to turn on your user in Admin Panel → Users & PIN. This page updates by itself once you are approved.'; }
  const needLogin = ready && !gate && !sess; document.body.classList.toggle('locked', needLogin);
  if (needLogin) showLogin(); else $('login').hidden = true;
}

/* ---------- names ---------- */
const PROF = {};
let profT; function wantNames(ids) { ids = ids.filter(i => i && !(i in PROF)); if (!ids.length || !userCap) return; ids.forEach(i => PROF[i] = null); clearTimeout(profT);
  profT = setTimeout(async () => { const all = Object.keys(PROF).filter(i => PROF[i] === null); try { Object.assign(PROF, await userCap.profiles(all)); } catch (e) { all.forEach(i => PROF[i] = { name: '' }); } fillNames(); }, 40); }
function nameOf(id) { if (!id) return local ? 'You' : '—'; const p = PROF[id]; if (p === undefined) wantNames([id]); return (p && p.name) || (id === me ? 'You' : '…'); }
function whoTxt(t) { if (t && t.op && D.ops[t.op]) return D.ops[t.op].name + ' (operator)'; return nameOf(t && t.by); }
function fillNames() {
  document.querySelectorAll('[data-nm]').forEach(el => { const id = el.dataset.nm, p = PROF[id]; if (p === undefined) wantNames([id]); el.textContent = (p && p.name) || (id === me ? 'You' : p === null ? '…' : 'Team member') + ''; if (id === me && el.dataset.you != null) el.textContent += ' (you)'; });
  document.querySelectorAll('[data-em]').forEach(el => { const p = PROF[el.dataset.em]; el.textContent = (p && p.email) || (p && p.guest ? 'Guest from outside your organization' : ''); });
  document.querySelectorAll('img[data-av]').forEach(el => { const p = PROF[el.dataset.av]; if (p && p.avatarUrl && el.getAttribute('src') !== p.avatarUrl) el.src = p.avatarUrl; });
}
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const personCell = id => `<div class="it"><img class="av" data-av="${esc(id)}" alt="" src="${BLANK}"><div><b data-nm="${esc(id)}" data-you>…</b><small data-em="${esc(id)}"></small></div></div>`;
async function logIt(act, qty) { try { await put('log', uid('l'), { act, qty: qty || 0, by: me, op: opNow() ? sess.id : null, at: Date.now() }); } catch (e) { console.warn('activity log not saved', e); } }

/* ---------- shared table ---------- */
const ST = { tOv: { k: 'code', d: 1 }, tCat: { k: 'code', d: 1 }, tIn: { k: 'at', d: -1 }, tOut: { k: 'at', d: -1 }, tOps: { k: 'at', d: -1 }, tOrd: { k: 'at', d: -1 }, tRep: { k: null, d: 1 } };
const LIM = {};
/* c3.2: the column name shown inside each phone card (CSS content from data-l) stayed English in Hindi / Gujarati:
   the translator does not look at data-l. If the translator is still loading, the screen is drawn once more when it is ready. */
let colLWait = 0;
const colL = s => { let L = 'en'; try { L = LANG; } catch (e) {} if (L === 'en' || !s) return s;
  if (typeof window.i18nText !== 'function') { if (!colLWait) { colLWait = 1; let n = 0; const iv = setInterval(() => { if (typeof window.i18nText === 'function') { clearInterval(iv); colLWait = 0; if (typeof renderTab === 'function') renderTab(); } else if (++n > 60) { clearInterval(iv); colLWait = 0; } }, 250); } return s; }
  try { return window.i18nText(s, L) || s; } catch (e) { return s; } };
// an Actions column stays in view when the table is wider than the screen (laptop widths)
const STICK = ' style="position:sticky;right:0;background:var(--card,#fff)"';
function table(id, cols, rows, opt = {}) {
  cols = cols.filter(c => c.show !== false);
  const st = ST[id]; if (st && st.k) { const c = cols.find(c => c.k === st.k); const f = c && c.v || (r => r[st.k]); rows = rows.slice().sort((a, b) => cmp(f(a), f(b)) * st.d); }
  const lim = LIM[id] || 100, el = $(id); el.classList.add('cardt'); /* P81-P85: rows become cards on phones */
  el.tHead.innerHTML = '<tr>' + cols.map(c => `<th class="${c.n ? 'n' : ''}${c.c ? ' c' : ''}${c.s && st ? ' s' : ''}${st && st.k === c.k ? ' act' : ''}"${c.stick ? STICK : ''} data-k="${c.k || ''}">${c.head || (c.l ? esc(c.l) : '<span class="sr">Actions</span>')}${c.s && st ? ` <span class="ar">${st.k === c.k ? (st.d > 0 ? '▲' : '▼') : '▲▼'}</span>` : ''}</th>`).join('') + '</tr>';
  /* Phones and tablets show the rows as cards, with no header row to tap: the same sorting is offered as a "Sort" box above the cards. */
  { const sc = st ? cols.filter(c => c.s && c.k) : [], box = el.parentElement.classList.contains('scroll') ? el.parentElement : el; let sb = box.previousElementSibling; if (!(sb && sb.classList.contains('tsort'))) sb = null;
    if (!sc.length) { if (sb) sb.remove(); }
    else { if (!sb) { sb = document.createElement('label'); sb.className = 'tsort'; box.before(sb); }
      const nm = c => c.l ? colL(c.l) : String(c.head || c.k).replace(/<[^>]*>/g, '').trim(), cur = st.k + '|' + st.d;
      sb.innerHTML = `<span>Sort</span><select data-sortfor="${id}" aria-label="Sort the list">${sc.some(c => c.k === st.k) ? '' : '<option value="" selected>Default</option>'}${sc.map(c => [1, -1].map(d => `<option value="${esc(c.k)}|${d}"${cur === c.k + '|' + d ? ' selected' : ''}>${esc(nm(c))} ${d > 0 ? '▲' : '▼'}</option>`).join('')).join('')}</select>`; } }
  // The first rows that fill the screen are shown at once; the rest are added right after the screen is drawn.
  const html = rows.slice(0, lim).map((r, i) => `<tr${opt.attr ? ' ' + opt.attr(r) : ''}>${cols.map(c => `<td class="${c.n ? 'n' : ''}${c.c ? ' c' : ''}"${c.stick ? STICK : ''}${c.l ? ` data-l="${esc(colL(c.l))}"` : ''}>${c.h ? c.h(r, i) : esc(r[c.k])}</td>`).join('')}</tr>${opt.after ? opt.after(r, cols.length) : ''}`);
  const tok = el._tok = (el._tok || 0) + 1, FIRST = 30;
  const body = el.tBodies[0], redraw = body.rows.length > 0 && !body.querySelector('td.empty'); // rows already on screen: write all at once (the 30-row step made the page jump)
  if (!html.length) body.innerHTML = `<tr><td colspan="${cols.length}" class="empty">${opt.empty || 'Nothing to show.'}</td></tr>`;
  else if (redraw) body.innerHTML = html.join('');
  else body.innerHTML = html.slice(0, FIRST).join('');
  if (html.length > FIRST && !redraw) requestAnimationFrame(() => setTimeout(() => { if (el._tok !== tok) return; el.tBodies[0].insertAdjacentHTML('beforeend', html.slice(FIRST).join('')); fillNames(); }, 0));
  if (el.tFoot) el.tFoot.innerHTML = opt.foot && rows.length ? '<tr>' + cols.map(c => `<td class="${c.n ? 'n' : ''}${c.f ? '' : ' ce'}"${c.l ? ` data-l="${esc(colL(c.l))}"` : ''}>${c.f ? c.f(rows) : ''}</td>`).join('') + '</tr>' : '';
  const m = $(id + 'More'); if (m) m.innerHTML = rows.length > lim ? `<span class="note">Showing ${num(lim)} of ${num(rows.length)}</span> <button data-more="${id}">Show next ${num(Math.min(200, rows.length - lim))}</button>` : (rows.length ? `<span class="note">${num(rows.length)} ${rows.length === 1 ? 'row' : 'rows'}</span>` : '');
  fillNames();
  return rows;
}
document.addEventListener('change', e => { const s = e.target.closest && e.target.closest('select[data-sortfor]'); if (!s || !s.value) return; const st = ST[s.dataset.sortfor], i = s.value.lastIndexOf('|'); if (!st) return; st.k = s.value.slice(0, i); st.d = +s.value.slice(i + 1) || 1; renderTab(); });
document.addEventListener('click', e => {
  const th = e.target.closest('th.s'); if (th) { const id = th.closest('table').id, st = ST[id]; if (!st) return; st.d = st.k === th.dataset.k ? -st.d : 1; st.k = th.dataset.k; renderTab(); return; }
  const m = e.target.closest('[data-more]'); if (m) { LIM[m.dataset.more] = (LIM[m.dataset.more] || 100) + 200; renderTab(); }
});

/* ---------- date ranges ---------- */
const RANGES = [['all', 'All Time'], ['today', 'Today'], ['yest', 'Yesterday'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['month', 'This month'], ['lmonth', 'Last month'], ['year', 'This year'], ['custom', 'Custom range…']];
const IN_RANGES = [['today', 'Today'], ['week', 'This week'], ['lweek', 'Last week'], ['month', 'This month'], ['lmonth', 'Last month'], ['year', 'This year'], ['fy', 'This FY'], ['custom', 'Custom…'], ['all', 'All time']];
const SDF = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }), SDM = new Map();
const shortD = s => { let v = SDM.get(s); if (v === undefined) { const d = pd(s); v = isNaN(d) ? 'Invalid Date' : d.getDate() + ' ' + MON[d.getMonth()]; if (SDM.size > 5000) SDM.clear(); SDM.set(s, v); } return v; };
const spanTxt = ([a, b]) => a === b ? shortD(a) : a.slice(0, 4) !== b.slice(0, 4) ? fD(a) + ' – ' + fD(b) : shortD(a) + ' – ' + shortD(b);
// Short names in the box (the toolbar is one line); the dates show on hover and in the list.
function inRangeLabels() { const s = $('inDate'); if (!s) return; [...s.options].forEach(o => { const l = (IN_RANGES.find(r => r[0] === o.value) || [])[1]; if (l && !['custom', 'all'].includes(o.value)) o.title = `${l}: ${spanTxt(rangeOf(o.value))}`; }); const c = s.options[s.selectedIndex]; s.title = c ? c.title || c.textContent : ''; }
function rangeOf(v, from, to) {
  const t = new Date(), T = srvToday();
  switch (v) {
    case 'today': return [T, T];
    case 'yest': { const y = addDays(T, -1); return [y, y]; }
    case '7': case '30': case '90': return [addDays(T, -(+v - 1)), T];
    case 'month': return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), T];
    case 'lmonth': return [ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)), ymd(new Date(t.getFullYear(), t.getMonth(), 0))];
    case 'year': return [ymd(new Date(t.getFullYear(), 0, 1)), T];
    case 'week': { const m = addDays(T, -((t.getDay() + 6) % 7)); return [m, addDays(m, 6)]; }   // Monday – Sunday
    case 'lweek': { const m = addDays(T, -((t.getDay() + 6) % 7) - 7); return [m, addDays(m, 6)]; }
    case 'fy': { const y = t.getMonth() >= 3 ? t.getFullYear() : t.getFullYear() - 1; return [y + '-04-01', T]; } // up to today, like the other ranges
    case 'custom': return [from || '0000-01-01', to || '9999-12-31'];
  } return ['0000-01-01', '9999-12-31'];
}
function setupDate(p) {
  const s = $(p + 'Date'); if (!s) return;
  s.innerHTML = (p === 'in' ? IN_RANGES : RANGES).map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  if (p === 'in') { s.value = 'month'; inRangeLabels(); }
  $(p + 'DateC').innerHTML = `<input type="date" id="${p}From" class="auto" aria-label="From"> <input type="date" id="${p}To" class="auto" aria-label="To">`;
  $(p + 'DateC').style.cssText = 'display:flex;gap:6px';
  s.onchange = () => { $(p + 'DateC').classList.toggle('hide', s.value !== 'custom'); renderTab(); };
  $(p + 'From').onchange = $(p + 'To').onchange = () => { fixSwap(p + 'From', p + 'To'); renderTab(); };
}
/* B10: a From date after the To date is swapped (and said), not taken as an empty range */
function fixSwap(a, b) { const A = $(a), B = $(b); if (A && B && A.value && B.value && A.value > B.value) { const x = A.value; A.value = B.value; B.value = x; toast('The From date was after the To date, so they were swapped.'); } }
function inRange(p, d) { const v = $(p + 'Date').value; if (v === 'all') return true; if (!d) return false; const [a, b] = rangeOf(v, $(p + 'From').value, $(p + 'To').value); return d >= a && d <= b; }

/* ---------- routing and refresh ---------- */
const TABS = ['dashboard', 'overview', 'inward', 'outward', 'ops', 'orders', 'tasks', 'catalog', 'reports', 'ledger', 'finance', 'admin', 'scan', 'aging', 'edp', 'yamuna', 'fabtex', 'teaching', 'elite', 'etnowear', 'store', 'returns', 'chat']; /* edp before store: a user with only the EDP right opens on it */
const TOP_TABS = ['edp', 'yamuna', 'fabtex', 'teaching', 'elite', 'etnowear', 'chat', 'tasks']; /* UI 1: these have their own top-row button; every other screen is under EON */
/* The sub-menu (#tabs) is the EON company's screens only. Each other company (EDP, the five new companies, Chat, Tasks, Admin)
   shows none of them: the links are hidden (class eonOff on the bar). The bar itself stays, because the Settings button is in it.
   eonSubOK: the user may open at least one EON screen (set by refresh()). */
const EON_SCREENS = ['dashboard', 'overview', 'inward', 'outward', 'orders', 'reports', 'store', 'returns', 'finance'];
let eonSubOK = false;
/* One check for desktop and phone: the EON screens (sub-bar, bottom-bar buttons, More menu) are listed only while EON is the open company. */
function eonOpen() { return !(TOP_TABS.includes(tab) || tab === 'admin' || !eonSubOK); }
function syncSubBar() { const off = !eonOpen(); $('tabs').classList.toggle('eonOff', off); const bn = $('bnav'); if (bn) bn.classList.toggle('eonOff', off); }
const STOCK_TABS = ['scan', 'overview', 'inward', 'outward', 'ops', 'ledger', 'aging', 'catalog'];
const ADMIN_TABS = ['finance', 'admin'], NO_KPI = ['dashboard', 'reports', 'finance', 'admin', 'scan', 'inward', 'aging', 'store', 'returns', 'orders', 'ledger', 'edp', 'yamuna', 'fabtex', 'teaching', 'elite', 'etnowear', 'chat', 'tasks']; /* B7: stock cards are not about orders */
const VIEWS = {};
/* Company menu bar rule (see CLAUDE.md): a company's own menu sits in the second row, in EON's / EDP's place, with Search,
   the bell and Sign out at its right. Pass the bar element (links in it take the look of #tabs through .comenu); it is shown
   while that company is open. Company search: add PAL_CO[company] (extras.js). */
function companyBar(co, bar) {
  bar.classList.add('tabs', 'card', 'comenu'); bar.dataset.co = co;
  document.querySelector('.topbar .who').before(bar);
  syncCompanyBar();
}
function syncCompanyBar() {
  let on = false;
  document.querySelectorAll('.topbar>.comenu').forEach(b => { b.hidden = b.dataset.co !== tab; if (!b.hidden) on = true; });
  document.body.classList.toggle('comenuOn', on);
}
const PAL_CO = {}; // company -> async q => [{ ic, t, s, go }]: what Search finds while that company is open
let tab = 'dashboard';
function renderTab() { if (!VIEWS[tab]) return; try { VIEWS[tab](); } catch (e) { console.error(e); if (typeof toast === 'function') toast('This screen could not be shown. Reload the page, or open it again from the menu.'); } } // batch 2 bug 70: the user is told, not left with a silent blank screen
let routeKey = '';
function route() {
  { const AL = { transfer: 'ops/tr', damage: 'ops/dmg', adjust: 'ops/adj', count: 'ops/count', products: 'catalog', dispatch: 'outward', stock: 'overview' }, h0 = location.hash.slice(1).toLowerCase(); if (AL[h0]) { location.replace('#' + AL[h0]); return; } } /* N77 */
  if (/^#(settings|setting)$/i.test(location.hash)) { location.replace('#admin/set'); return; } /* B36 */
  const h = location.hash.slice(1).split('/')[0]; tab = TABS.includes(h) && (!ADMIN_TABS.includes(h) || admin || (h === 'finance' && canS('finance'))) ? h : 'dashboard';
  if (!tabOK(tab)) { const first = firstTab(); if (first && first !== tab) { location.hash = first; return; } }
  const sub = location.hash.slice(1).split('/')[1]; if (tab === 'ops' && sub && typeof setOpsSeg === 'function') setOpsSeg(sub);
  const stk = STOCK_TABS.includes(tab); if ($('stkNav').hidden !== !stk) $('stkNav').hidden = !stk;
  /* UI 1: the top row (EON, EDP, Chat, Tasks) and the EON sub-bar (#tabs) each mark their own current item */
  const subK = stk ? (tab === 'ops' ? (typeof opsSeg === 'string' ? opsSeg : '') : tab) : '';
  const subOn = stk ? ({ inward: 'inward', outward: 'outward', sret: 'outward', pret: 'inward' }[subK] || 'overview') : tab;
  const topOn = TOP_TABS.includes(tab) ? tab : tab === 'admin' ? 'admin' : 'eon';
  syncSubBar();
  syncCompanyBar();
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.t === subOn));
  document.querySelectorAll('#topRow a').forEach(a => a.classList.toggle('on', a.dataset.t === topOn));
  if (stk) { const k0 = tab === 'ops' ? (typeof opsSeg === 'string' ? opsSeg : '') : tab, k = { sret: 'outward', pret: 'inward' }[k0] || k0; document.querySelectorAll('#stkNav a').forEach(a => a.classList.toggle('on', a.dataset.s === k)); const on = $('stkNav').querySelector('a.on'); if (on && on.scrollIntoView) requestAnimationFrame(() => { /* scroll only when the link is cut off (was: every switch, a forced layout) */ const a = on.getBoundingClientRect(), b = $('stkNav').getBoundingClientRect(); if (a.left < b.left || a.right > b.right) on.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }); } // after the page is drawn: no extra layout before it
  const hide = (el, h) => { if (el.hidden !== h) el.hidden = h; }; // only touch what changes (less work for the browser)
  document.querySelectorAll('section[id^=v-]').forEach(s => hide(s, s.id !== 'v-' + tab));
  /* P17: tables of screens that are now hidden are emptied (they are drawn again when the screen opens), so the page
     does not keep every visited screen in memory. Done when the browser is idle. */
  (window.requestIdleCallback || setTimeout)(() => document.querySelectorAll('section[id^=v-][hidden] table.cardt').forEach(t => { if (t.tBodies[0] && t.tBodies[0].firstChild) { t._tok = (t._tok || 0) + 1; t.tBodies[0].textContent = ''; if (t.tFoot) t.tFoot.textContent = ''; } }));
  hide($('kpis'), NO_KPI.includes(tab)); if (V.skus && !NO_KPI.includes(tab)) drawKpis();
  setTitle(); /* N18 */
  // a new screen starts at its top (was: it opened at the scroll position of the last screen)
  const screenKey = tab + '/' + (sub || ''); if (screenKey !== routeKey) { routeKey = screenKey; window.scrollTo(0, 0); }
  renderTab();
}
/* N18 / QA P56-P61: every screen, report and admin page has its own browser title; the sign-in screen says so */
function setTitle() {
  const sub = location.hash.slice(1).split('/')[1] || '', clean = x => String(x || '').replace(/[^\p{L}\p{M}\p{N} &/·-]/gu, '') /* c3.4: \p{M} keeps Hindi / Gujarati vowel signs */.replace(/\d+$/, '').trim();
  let t;
  if (document.body.classList.contains('gated')) t = 'Sign in';
  else if (tab === 'ops') t = (typeof OPS_SEGS === 'object' && OPS_SEGS[opsSeg]) || 'Stock operations';
  else if (tab === 'ledger') t = 'Stock ledger';
  else if (tab === 'reports' && sub && typeof REPORTS === 'object') { const r = REPORTS.find(x => x.id === sub); t = r ? r.n + ' · Reports' : 'Reports'; }
  else if (tab === 'admin' && sub) t = ({ ops: 'Users & PIN', co: 'Company access', roles: 'Roles & rights', chk: 'Check access', set: 'Settings', act: 'Activity log', data: 'Backup & data' }[sub] || 'Admin') + ' · Admin';
  else { const dk = STOCK_TABS.includes(tab) ? 'overview' : tab, a = document.querySelector(`#tabs a[data-t="${dk}"],#topRow a[data-t="${dk}"]`),sa = document.querySelector('#stkNav a.on'), el = sa && STOCK_TABS.includes(tab) ? sa : a; t = el ? clean((el.querySelector('[data-i18n]') || el).textContent) : tab; }
  document.title = t + ' · Elite Edition ERP';
}
/* N23/N103: going to another page closes dialogs that were already open (not ones a link has just opened) */
{ const sm = HTMLDialogElement.prototype.showModal; HTMLDialogElement.prototype.showModal = function () { this.dataset.openAt = Date.now(); return sm.apply(this, arguments); }; }
/* N19: rows that open something also work with Enter / Space */
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[role=button][tabindex]')) { e.preventDefault(); e.target.click(); } });
// EON-F20-001: a dialog with a form that has data typed in (or filled in) is not closed by Back or a link that changes the hash: the data would be lost
function dialogHasData(d) { return [...d.querySelectorAll('input, textarea, select')].some(f => !/^(button|submit|reset|hidden|file|checkbox|radio|image)$/.test(f.type || '') && f.value !== f.defaultValue && String(f.value ?? '').trim() !== ''); }
function closeDialogsOnHash() { document.querySelectorAll('dialog[open]').forEach(d => { if (Date.now() - (+d.dataset.openAt || 0) > 600 && !['eDlg'].includes(d.id) && !dialogHasData(d)) d.close(); }); }
addEventListener('hashchange', () => { closeDialogsOnHash(); route(); });
const HOOKS = [];
const DLC = {}; // last HTML put in each datalist
let dlSkuT = 0;
/* The stock cards at the top. On Stock Overview with one facility chosen they count that facility only (B6). */
function drawKpis() {
  const f = tab === 'overview' && $('ovFac') ? $('ovFac').value : '';
  /* c2.5: an archived product that still holds stock is counted (units and value), as on the Dashboard and in reports; it is never "low" or "out" */
  const qOf = o => f ? V.stock[o.k + '|' + f] || 0 : V.vt[o.k] || 0;
  const act = V.skus.filter(o => V.active.has(o.k) && (o.on || qOf(o) > 0) && (!f || (o.k + '|' + f) in V.stock || o.p.loc === f));
  let units = 0, val = 0, low = 0, out = 0;
  act.forEach(o => { const q = qOf(o); if (q > 0) { units += q; val += q * unitCost(o.pid, o.s); } if (!o.on) return; const s = f ? (q <= 0 ? 'out' : q <= reorderOf(o.p) ? 'low' : 'ok') : status(o); if (s === 'low') low++; if (s === 'out') out++; });
  const html = `<div class="kpi card"><small data-i18n="k_sku">${T('k_sku')}</small><b>${num(act.length)}</b><span>${f ? esc(f) : T('k_sku2')}</span></div>
    <div class="kpi card c-blu"><small>${T('k_stock')}</small><b>${num(units)}</b><span>${f ? 'in ' + esc(f) : T('k_stock2')}</span></div>
    <button class="kpi card c-amb" data-go="low"><small>${T('k_low')} <span style="white-space:nowrap">(≤ ${lowLimit()})</span></small><b>${num(low)}</b><span>${T('k_low2')}</span></button>
    <button class="kpi card c-red" data-go="out"><small>${T('k_out')}</small><b>${num(out)}</b><span>${T('k_out2')}</span></button>
    <div class="kpi card c-grn"><small>${T('k_val')}</small><b>${seeMoney ? inr0(val) : '—'}</b><span>${seeMoney ? { last: 'Qty × last buy rate', wavg: 'Qty × weighted average cost', fifo: 'FIFO cost of remaining stock' }[valMethod()] : 'Admin only'}</span></div>`;
  const ov = tab === 'overview', sg = typeof ovSeg === 'string' ? ovSeg : 'all'; /* minimal Overview: 3 boxes, the alert box is also the Low / Out filter */
  const html3 = `<div class="kpi card c-blu"><small>TOTAL STOCK</small><b>${num(units)} <em>pcs</em></b><span>${num(act.length)} ${act.length === 1 ? 'SKU' : 'SKUs'} · ${f ? esc(f) : 'all facilities'}</span></div>
    <div class="kpi card ovAl"><small>STOCK ALERTS · click to filter</small><div class="seg"><button type="button" data-go="all" class="${sg === 'all' || sg === 'in' ? 'on' : ''}">All</button><button type="button" data-go="low" class="al-low${sg === 'low' ? ' on' : ''}">Low (≤ ${lowLimit()}) <i>${num(low)}</i></button><button type="button" data-go="out" class="al-out${sg === 'out' ? ' on' : ''}">Out <i>${num(out)}</i></button></div></div>
    <div class="kpi card c-grn"><small>${T('k_val')}</small><b>${seeMoney ? inr0(val) : '—'}</b><span>${seeMoney ? { last: 'Qty × last buy rate', wavg: 'Qty × weighted average cost', fifo: 'FIFO cost of remaining stock' }[valMethod()] : 'Admin only'}</span></div>`;
  const out2 = ov ? html3 : html; $('kpis').classList.toggle('st3', ov);
  if (DLC.kpis !== out2) { DLC.kpis = out2; $('kpis').innerHTML = out2; }
}
function refresh() {
  if (dirty || !V.skus) { dirty = false; derive(); }
  if (booting && (ready || local || gotData)) { booting = false; document.body.classList.remove('boot'); } // the first data is here: show the screen
  if (ready || local) drawn = true;
  computeRole();
  const op = opNow();
  $('role').textContent = local && role === 'admin' ? 'Admin · this device' : role === 'pending' || role === 'paused' ? { pending: 'Pending', paused: 'Paused' }[role] : admin ? (isSuper && hasSuperNow() ? 'Super Admin' : 'Admin') : roleName(myRole);
  $('whoami').textContent = op ? op.name : (me ? nameOf(me) : local ? 'This device' : '');
  $('coName').textContent = ''; $('coName').hidden = true;
  { const lg = (D.settings.brand || {}).logo || ''; $('coLogo').hidden = !lg; if (lg && $('coLogo').getAttribute('src') !== lg) $('coLogo').src = lg;
    if (DLC.logo !== lg) { DLC.logo = lg; try { if (lg) localStorage.setItem('erpLogo', lg); else localStorage.removeItem('erpLogo'); } catch (e) {} } // written once per open and when the logo changes
    let fav = document.querySelector('link[rel=icon]'); if (lg) { if (!fav) { fav = document.createElement('link'); fav.rel = 'icon'; document.head.appendChild(fav); } fav.href = lg; } }
  document.querySelectorAll('.adm').forEach(e => e.classList.toggle('hide', !admin));
  document.querySelectorAll('.mny').forEach(e => e.classList.toggle('hide', !seeMoney));
  // [data-r="screen:acts"]: shown when the user has any of those rights on that screen
  document.querySelectorAll('[data-r]').forEach(e => { const [k, a = 'v'] = e.dataset.r.split(':'); e.classList.toggle('hide', ![...a].some(x => canS(k, x))); });
  document.body.classList.toggle('edponly', edpOnly());
  /* a user in no company (not even Chat or Tasks): no screen, the notice says so (here, not in route(): the company is known only after the role is) */
  { const noTab = !TABS.some(tabOK), noCo = !admin && ready && !!sess && !document.body.classList.contains('gated') && !CO_PICK.some(c => myCo && myCo.has(c)); /* no company of their own: the notice says so; Chat and Tasks stay open */
    if ($('noCo')) $('noCo').hidden = !(noCo || noTab); if (noTab) document.querySelectorAll('section[id^=v-], .topbar>.comenu').forEach(x => { x.hidden = true; });
    document.querySelectorAll('.sjitlink').forEach(a => a.classList.toggle('hide', !coOK('eon'))); /* the SJIT link is for people of the EON company */ }
  /* UI 1: rights for the sub-bar items that are not in tabOK (inward, outward); EON shows when any of its screens is allowed */
  const subOK = t => t === 'overview' ? STOCK_TABS.some(tabOK) : t === 'inward' ? coOK('eon') && canS('in') : t === 'outward' ? coOK('eon') && canS('out') : tabOK(t);
  eonSubOK = EON_SCREENS.some(subOK);
  document.querySelectorAll('#tabs a[data-t],#topRow a[data-t]').forEach(a => { const t = a.dataset.t; if (t === 'admin') return; a.classList.toggle('hide', !(t === 'eon' ? eonSubOK : subOK(t))); });
  syncSubBar();
  document.querySelectorAll('#bnav a[data-t]').forEach(a => { const t = a.dataset.t; if (t === 'admin') return; a.classList.toggle('hide', !(t === 'overview' ? STOCK_TABS.some(tabOK) : tabOK(t))); });
  document.querySelectorAll('#stkNav a[data-s]').forEach(a => { const s = a.dataset.s; a.classList.toggle('hide', !canS({ inward: 'in', outward: 'out', tr: 'tr' }[s] || s)); });
  document.querySelectorAll('.wr').forEach(e => e.disabled = !canWrite);
  document.querySelectorAll('[data-x],.dlw').forEach(e => e.classList.toggle('hide', !can('export')));
  if (!tabOK(tab)) { const first = firstTab(); if (first && first !== tab) { location.hash = first; return; } }
  const act = V.skus.filter(o => V.active.has(o.k) && o.on);
  drawKpis();
  const cnt = (f) => num(V.txns.filter(t => live(t) && f(t)).reduce((a, t) => a + (t.lines || []).length, 0)); // cancelled / pending challans are not counted
  $('nOv').textContent = num(act.length); $('nCat').textContent = num(V.skus.length);
  $('nIn').textContent = cnt(t => t.type === 'in'); $('nOut').textContent = cnt(t => t.type === 'out');
  const dl = (id, list, h) => { h = h ?? list.map(v => `<option value="${esc(v)}">`).join(''); if (DLC[id] !== h) { DLC[id] = h; $(id).innerHTML = h; } }; // only touch a list when it really changed
  dl('dlFac', V.fac); dl('dlBrand', V.brands); dl('dlCat', V.cats); dl('dlParty', V.parties); dl('dlVen', V.vendors); dl('dlCus', V.customers);
  // The SKU suggestion list (over a thousand items) is built just after the screen is drawn, and again only when the products changed
  if (DLC.skuDV !== DV && !dlSkuT) dlSkuT = setTimeout(() => { dlSkuT = 0; if (DLC.skuDV === DV) return; DLC.skuDV = DV; dl('dlSku', null, V.skus.filter(o => o.on).map(o => `<option value="${esc(o.code)}">${esc(o.p.name)} · ${esc(o.s)}${o.p.color ? ' · ' + esc(o.p.color) : ''}</option>`).join('')); }, drawn ? 0 : 300);
  HOOKS.forEach(h => { try { h(); } catch (e) { console.error(e); } });
  renderTab();
}

/* v1211v: a table made by hand becomes a phone / tablet card table: each cell gets its column name */
function cardify(el) { if (!el) return; el.classList.add('cardt');
  const hs = [...el.querySelectorAll('thead th')].map(t => t.querySelector('.sr') ? '' : t.textContent.replace(/[▲▼]/g, '').trim());
  el.querySelectorAll('tbody tr, tfoot tr').forEach(r => [...r.children].forEach((td, j) => { if (td.colSpan > 1) { td.classList.add('empty'); return; } if (hs[j]) td.dataset.l = colL(hs[j]); })); }
