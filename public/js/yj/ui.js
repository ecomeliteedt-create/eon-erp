/* YJ shared UI helpers (window.YJ). Ported from the approved mockup (yj-ui/js/app.js): same markup and classes.
   Every helper is described with an example in yj/CONTRACT.md. Feature files use these and never edit this file. */
(function () {
  'use strict';
  const YJ = window.YJ, C = YJ.calc;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  Object.assign(YJ, { $, $$, esc });

  /* ---------- formatting (integers in, text out) ---------- */
  YJ.rs = p => C.fmtRs(p);                                   // 12345678 -> "1,23,456.78"
  YJ.rsBig = p => 'Rs ' + C.fmtRs(p);
  YJ.money = p => `Rs <i>${C.fmtRs(p)}</i>`;                 // KPI value: "Rs" may wrap, the figure never breaks
  YJ.mtr = m => C.fmtMtr(m);                                 // 502550 -> "5,025.50"
  YJ.pct = bp => C.fmtPct(bp);                               // 1000 -> "10.00%"; null -> "—"
  YJ.rate = p => C.fmtRate(p);
  YJ.dmy = iso => iso ? C.dmy(iso) : '—';
  YJ.days = (a, b) => C.daysBetween(a, b || YJ.today());
  YJ.today = () => (YJ.boot && YJ.boot.today) || C.todayIST();
  YJ.drcr = p => C.fmtRs(Math.abs(p)) + (p > 0 ? ' Dr' : p < 0 ? ' Cr' : '');   // signed balance: plus = Dr
  YJ.inVal = n => n == null || n === '' ? '' : C.plain2(n);  // integer -> "1234.50" for an <input value>

  /* ---------- server ---------- */
  /* ---------- saved answers (shown at once, then refreshed) ----------
     The text of every GET is kept in memory only (never on the device). It is used only while a screen is being drawn by the
     shell (YJ._swr is set); popups, pickers and buttons always ask the server. Everything saved is dropped after any save, when
     the signed-in person or their rights change (the server's x-yj-stamp, or EON's own user / role), and on a refusal. */
  const CACHE = new Map(), MAX_AGE = 10 * 60 * 1000, MAX_ITEMS = 80;
  const FLYING = new Map(); // GETs on their way: a second ask for the same address waits for the same answer (never across a save)
  let epoch = 0, stamp = '', who = '', heard = 0; // heard: when the server last confirmed the stamp
  YJ.trustMs = 30000; // saved screens are shown only while that confirmation is this recent (a role can be changed from another device)
  YJ.freshMs = 4000;  // an answer this new is the answer of this click (it was asked for when the pointer went to the link)
  YJ.forget = () => { epoch++; CACHE.clear(); FLYING.clear(); };
  const identity = () => { try { return JSON.stringify([typeof op !== 'undefined' && op ? op.id : '', typeof myRole !== 'undefined' ? myRole : '', typeof myR !== 'undefined' ? myR : null]); } catch (e) { return ''; } };
  YJ.sameUser = () => { const w = identity(); if (w !== who) { if (who) YJ.forget(); who = w; return false; } return true; };
  const keep = (url, text) => { CACHE.delete(url); CACHE.set(url, { text, at: Date.now() }); if (CACHE.size > MAX_ITEMS) CACHE.delete(CACHE.keys().next().value); };
  async function ask(method, path, body) {
    let r;
    const early = method === 'GET' && path === 'boot' ? YJ.early : null; if (early) YJ.early = null;
    try { r = await (early || fetch('/api/yj/' + path, { method, credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) })); }
    catch (e) { const x = new Error('No connection. Check the internet and try again.'); x.status = 0; throw x; }
    if (r.status === 401) { YJ.forget(); YJ.toast('Sign in again'); setTimeout(() => location.reload(), 900); const x = new Error('Sign in again'); x.status = 401; throw x; }
    let text = ''; try { text = await r.text(); } catch (e) {}
    let j = null; try { j = JSON.parse(text); } catch (e) {}
    const st = r.headers.get('x-yj-stamp');
    if (st) heard = Date.now();
    if (st && st !== stamp) { const had = stamp; stamp = st; if (had) { YJ.forget(); if (YJ.rightsChanged) setTimeout(YJ.rightsChanged, 0); } }
    if (!r.ok) { if (r.status === 403) YJ.forget(); const x = new Error((j && j.error && j.error.message) || 'Server error (' + r.status + ')'); x.status = r.status; x.data = j && j.error; throw x; }
    return { j, text };
  }
  // one GET per address at a time; the answer is kept when nothing was saved meanwhile
  const getOnce = path => {
    let p = FLYING.get(path); if (p) return { p, joined: true };
    const at = epoch;
    p = ask('GET', path).then(a => { if (at === epoch && path !== 'boot' && path !== 'ping' && !path.startsWith('search')) keep(path, a.text); return a; });
    FLYING.set(path, p); const done = () => { if (FLYING.get(path) === p) FLYING.delete(path); }; p.then(done, done);
    return { p, joined: false };
  };
  // YJ.warm(['grey?from=...']): ask ahead for what a screen will need (the pointer is on its link). Errors are left to the real ask.
  YJ.warm = urls => { if (!YJ.boot || (typeof navigator !== 'undefined' && navigator.onLine === false)) return; (urls || []).forEach(u => { const hit = CACHE.get(u); if (hit && Date.now() - hit.at < YJ.freshMs) return; getOnce(u).p.then(() => { const h = CACHE.get(u); if (h) h.ahead = Date.now(); }, () => {}); }); };
  // the stamp is confirmed now and then while the company is open and in use, so screens seen before can be shown at once
  let lastUse = Date.now();
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { lastUse = Date.now(); }, true));
  YJ.beatMs = 20000;
  let beatWait = 0; // a ping that failed (no connection, no rights) is not asked again for a minute
  const beat = () => { if (!YJ.boot || document.hidden || !document.body.classList.contains('yjOn') || Date.now() - lastUse > 5 * 60000 || Date.now() - heard < YJ.beatMs || Date.now() < beatWait || FLYING.has('ping')) return; getOnce('ping').p.catch(() => { beatWait = Date.now() + 60000; }); };
  setInterval(beat, 5000); document.addEventListener('visibilitychange', beat);
  // ask the server for a GET again and keep the answer: true when it is not what was shown
  YJ.refetch = async (url, shown) => (await getOnce(url).p).text !== shown;
  // YJ.api('POST', 'parties', { name }) -> the answer object. Errors: throws Error with .status and the server's message.
  YJ.api = async function (method, path, body) {
    if (method !== 'GET') { // a save (done or failed): nothing saved earlier is shown again
      YJ.forget();
      try { return (await ask(method, path, body)).j; } finally { YJ.forget(); if (YJ.afterSave) YJ.afterSave(); }
    }
    YJ.sameUser();
    const swr = YJ._swr, hit = CACHE.get(path);
    // asked for a moment ago (ahead of the click) and nothing saved since: that is this click's answer, no second ask
    // (only an answer asked for ahead, and only once: a screen left a moment ago is still checked with the server)
    if (swr && hit && hit.ahead && Date.now() - hit.ahead < YJ.freshMs) { hit.ahead = 0; swr.used.push([path, hit.text]); return JSON.parse(hit.text); }
    if (swr && swr.stale && hit && Date.now() - hit.at < MAX_AGE && Date.now() - heard < YJ.trustMs) { swr.old = true; swr.used.push([path, hit.text]); return JSON.parse(hit.text); }
    const at = epoch, g = getOnce(path), a = await g.p;
    if (g.joined) { const h = CACHE.get(path); if (h) h.ahead = 0; }
    if (at === epoch && swr && path !== 'boot' && path !== 'ping' && !path.startsWith('search')) swr.used.push([path, a.text]);
    return g.joined && a.j != null ? JSON.parse(a.text) : a.j;
  };
  const qs = o => { const p = new URLSearchParams(); Object.entries(o || {}).forEach(([k, v]) => { if (v != null && v !== '') p.set(k, v); }); const s = p.toString(); return s ? '?' + s : ''; };
  YJ.get = (path, params) => YJ.api('GET', path + qs(params));
  YJ.post = (path, body) => YJ.api('POST', path, body);
  YJ.put = (path, body) => YJ.api('PUT', path, body);
  YJ.del = (path, body) => YJ.api('DELETE', path, body);
  YJ.fileUrl = id => '/api/yj/files/' + encodeURIComponent(id);
  // YJ.upload(file, { ref_type, ref_id }) -> file id (photo / scan, max about 1.4 MB)
  YJ.upload = (file, ref) => new Promise((res, rej) => { const fr = new FileReader(); fr.onerror = () => rej(new Error('Could not read the file')); fr.onload = () => YJ.post('files', { name: file.name, mime: file.type, data: fr.result, ...(ref || {}) }).then(j => res(j.id), rej); fr.readAsDataURL(file); });

  /* ---------- masters from boot (YJ.boot is filled by the shell; YJ.reboot() reads it again after a master changes) ---------- */
  const byId = (list, id) => (YJ.boot && YJ.boot[list] || []).find(x => x.id === id) || null;
  YJ.party = id => byId('parties', id);
  YJ.partyName = id => { const p = byId('parties', id); return p ? p.name : id ? '—' : ''; };
  // YJ.parties('weaver') -> active parties with that role (customer | weaver | mill | jobber | broker | transport | supplier); no role = all
  YJ.parties = role => (YJ.boot.parties || []).filter(p => p.active && (!role || p.roles.includes(role)));
  YJ.quality = id => byId('qualities', id); YJ.qualityName = id => (byId('qualities', id) || {}).name || '';
  YJ.colourName = id => (byId('colours', id) || {}).name || '';
  YJ.designName = id => (byId('designs', id) || {}).design_no || '';
  YJ.processName = id => (byId('processes', id) || {}).name || '';
  YJ.godownName = id => (byId('godowns', id) || {}).name || '';
  YJ.rackName = id => (byId('racks', id) || {}).name || '';
  YJ.ledgerName = id => (byId('ledgers', id) || {}).name || '';
  YJ.canMoney = () => !!(YJ.boot && YJ.boot.user.money);      // false for the godown role: do not draw rate / amount columns
  YJ.canWrite = () => !!(YJ.boot && YJ.boot.user.write);
  YJ.isOwner = () => !!(YJ.boot && YJ.boot.user.role === 'owner');
  YJ.role = () => (YJ.boot && YJ.boot.user.role) || 'viewer';

  /* ---------- toast, chips, cards, table ---------- */
  YJ.toast = function (msg) {
    let t = $('#yjtoast');
    if (!t) { t = document.createElement('div'); t.id = 'yjtoast'; t.className = 'yjtoast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    const open = $$('dialog[open]'), host = open[open.length - 1] || document.body; if (t.parentNode !== host) host.appendChild(t); // a modal dialog covers the page: the message goes inside the top one
    t.textContent = msg; t.classList.add('on');
    clearTimeout(YJ.toast._t); YJ.toast._t = setTimeout(() => t.classList.remove('on'), 3200);
  };
  YJ.error = e => { console.error(e); YJ.toast((e && e.message) || 'Something went wrong'); };
  YJ.chip = (txt, cls) => `<span class="chip ${cls || 'rt-mut'}">${esc(txt)}</span>`;
  // status word -> chip colour (EON chip classes). An area adds its own words: Object.assign(YJ.STATUS, { 'IRN Pending': 'rt-amb' })
  YJ.STATUS = { Open: 'rt-amb', Part: 'rt-ch', Closed: 'rt-grn', Free: 'rt-grn', Booked: 'rt-ch', 'At Job': 'st-org', Sample: 'rt-amb', 'Bill Received': 'rt-grn', 'Bill Pending': 'rt-red',
    Paid: 'rt-grn', Unpaid: 'rt-red', 'Part Paid': 'rt-amb', Billed: 'rt-grn', Unbilled: 'rt-amb', Cancelled: 'rt-mut', Posted: 'rt-grn', Overdue: 'rt-red', Pending: 'rt-amb', Done: 'rt-grn', Out: 'rt-amb', Returned: 'rt-grn', Sold: 'rt-ch',
    'In hand': 'rt-amb', Deposited: 'rt-ch', Cleared: 'rt-grn', 'Checking': 'rt-amb', Active: 'rt-grn', Inactive: 'rt-mut', Matched: 'rt-grn' };
  YJ.status = s => YJ.chip(s, YJ.STATUS[s] || 'rt-mut');

  /* KPI cards. list: [{ l: label, v: value HTML, s: small line, c: colour class (c-grn c-ind c-blu c-amb c-org c-red), go: 'route?query' }]
     grid: 'six' (default) | 'yjdash' (five-up, dashboard) | 'lg4' | 'yjrep n3' | 'yjrep n4' */
  YJ.kpis = (list, grid) => `<div class="kpis ${grid || 'six'}">${list.map(k => k.go
    ? `<button class="kpi card ${k.c || ''}" data-go="${esc(k.go)}" title="Open this list"><small>${esc(k.l)}</small><b>${k.v}</b><span>${esc(k.s || '')}</span></button>`
    : `<div class="kpi card ${k.c || ''}"><small>${esc(k.l)}</small><b>${k.v}</b><span>${esc(k.s || '')}</span></div>`).join('')}</div>`;
  YJ.pageHead = (title, sub) => `<div class="head2" style="margin-bottom:8px"><div><h1 style="font-size:17px;color:var(--ink)">${esc(title)}</h1><p class="note">${esc(sub || '')}</p></div></div>`;
  // YJ.seg('bill', [['all','All',12], ['pending','Bill Pending',3]], state.bill) : click sets ctx.state.bill and redraws
  YJ.seg = (key, opts, cur, extra) => `<div class="seg ${extra || ''}" role="group">${opts.map(([v, l, n]) => `<button class="${cur === v ? 'on' : ''}" data-seg="${esc(v)}" data-key="${esc(key)}">${esc(l)}${n != null ? `<i>${n}</i>` : ''}</button>`).join('')}</div>`;
  YJ.chips = (key, opts, cur) => `<div class="chips">${opts.map(([v, l, n]) => `<button class="chip ${cur === v ? 'on' : ''}" data-chip="${esc(v)}" data-key="${esc(key)}">${esc(l)}${n != null ? ' · ' + n : ''}</button>`).join('')}</div>`;
  // YJ.search('q', state.q, 'Search lot, weaver') : typing sets ctx.state.q and redraws (focus is kept)
  YJ.search = (key, val, ph) => `<input id="yjq-${esc(key)}" class="search" type="search" placeholder="${esc(ph || 'Search')}" value="${esc(val || '')}" data-search="${esc(key)}">`;
  // text match for a search box: YJ.hit(state.q, row.lot_no, row.weaver_name, ...)
  YJ.hit = (q, ...vals) => { q = String(q || '').trim().toLowerCase(); return !q || vals.some(v => String(v == null ? '' : v).toLowerCase().includes(q)); };

  /* Sortable table (EON table look).
     cols: [{ k: key, l: label, n: 1 = number (right), c: 1 = centre, v: row => sort value (makes the column sortable), r: row => cell HTML, x: row => export value (optional), money: 1 = hidden for the godown role }]
     rows: objects. A row may carry cls (tr class) and id (used with opts.onRow / data-row).
     opts: { max: '62vh', empty: 'No rows...', onRow: (id, row) => {...}, foot: [cell HTML per column], dense: true } */
  const SORT = {}, TABLES = {};
  let tableNo = 0;
  YJ.tableFirst = 200; YJ.tablePart = 400;
  // the rest of a long table: added to the table it belongs to (if that table is still on the screen), a part at a time
  function moreRows(id, tk, rows, rowHtml, from, end) {
    const box = document.querySelector('.yjtbl[data-yjt="' + tk + '"]'), tb = box && box.querySelector('tbody'); if (!tb) return;
    const to = Math.min(end, from + YJ.tablePart); let h = ''; for (let i = from; i < to; i++) h += rowHtml(rows[i], i);
    tb.insertAdjacentHTML('beforeend', h);
    if (to < end) setTimeout(() => moreRows(id, tk, rows, rowHtml, to, end), 0); else box.removeAttribute('data-more');
  }
  // the screen's own page state: { pg: page (from 1), ps: rows a page (200 or 500) }; kept on the screen's state so a redraw keeps the page
  YJ.pagerOf = st => st.pgr || (st.pgr = { pg: 1, ps: 200 });
  YJ.table = function (id, cols, rows, opts) {
    opts = opts || {};
    cols = cols.filter(c => !c.money || YJ.canMoney());
    const st = SORT[id] || null, sc = st && cols.find(c => c.k === st.k);
    let rs2 = rows.slice();
    if (sc && sc.v) rs2.sort((a, b) => { const x = sc.v(a), y = sc.v(b); return (x > y ? 1 : x < y ? -1 : 0) * (st.d === 'asc' ? 1 : -1); });
    TABLES[id] = { cols, rows: rs2, opts };
    const head = cols.map(c => { const arrow = st && st.k === c.k ? (st.d === 'asc' ? '▲' : '▼') : '↕';
      return `<th class="${c.n ? 'n' : ''}${c.c ? ' c' : ''}${c.v ? ' s' : ''}" ${c.v ? `data-sort="${esc(c.k)}" data-tbl="${esc(id)}"` : ''}>${c.l}${c.v ? ` <span class="ar">${arrow}</span>` : ''}</th>`; }).join('');
    const rowHtml = (r, i) => `<tr${r.cls ? ` class="${esc(r.cls)}"` : ''}${opts.onRow ? ` data-row="${i}" data-tbl="${esc(id)}" tabindex="0"` : ''}>${cols.map(c => `<td class="${c.n ? 'n' : ''}${c.c ? ' c' : ''}">${c.r(r)}</td>`).join('')}</tr>`;
    // a long list: the first rows are drawn at once and the rest are added right after, in parts, so the screen shows without a wait
    // (the same rows in the same order; sorting, search, totals and exports use the full list from the start)
    // opts.pager (YJ.pagerOf(st)): only the rows of the page are drawn; the totals, export (YJ.tableData) and row numbers use the full list
    const P = opts.pager || null, n = rs2.length, size = P && P.ps === 500 ? 500 : 200;
    let from = 0, end = n, pager = '';
    if (P) {
      if (P.n !== n) { P.pg = 1; P.n = n; }   // a different list (filter, search, period): back to page 1
      const pages = Math.max(1, Math.ceil(n / size));
      P.pg = Math.min(Math.max(1, P.pg || 1), pages);
      from = (P.pg - 1) * size; end = Math.min(n, from + size);
      if (n > 200) pager = `<div class="yjpager"><span>Rows ${n ? from + 1 : 0}–${end} of ${n}</span> · <button type="button" data-pgnav="-1" data-tbl="${esc(id)}" ${P.pg <= 1 ? 'disabled' : ''}>Previous</button> <button type="button" data-pgnav="1" data-tbl="${esc(id)}" ${P.pg >= pages ? 'disabled' : ''}>Next</button> <label>Rows a page <select data-pgsize data-tbl="${esc(id)}">${[200, 500].map(v => `<option value="${v}" ${size === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>`;
    }
    const tk = ++tableNo, first = end - from > YJ.tableFirst ? from + YJ.tableFirst : end;
    const body = rs2.slice(from, first).map((r, k) => rowHtml(r, from + k)).join('');
    if (first < end) setTimeout(() => moreRows(id, tk, rs2, rowHtml, first, end), 0);
    const empty = n ? '' : `<tr><td colspan="${cols.length}" class="c note">${esc(opts.empty || 'No rows match the filter.')}</td></tr>`;
    const foot = opts.foot && n ? `<tfoot><tr>${cols.map((c, i) => `<td class="${c.n ? 'n' : ''}">${opts.foot[i] == null ? '' : opts.foot[i]}</td>`).join('')}</tr></tfoot>` : '';
    return `<div class="scroll yjtbl${opts.dense ? ' dense' : ''}" tabindex="0" data-yjt="${tk}"${first < end ? ' data-more="1"' : ''} style="max-height:${opts.max || '62vh'}"><table><thead><tr>${head}</tr></thead><tbody>${body}${empty}</tbody>${foot}</table></div>${pager}`;
  };
  YJ._tables = TABLES; YJ._sort = SORT;
  // the rows of a drawn table as plain text, in the order shown: YJ.tableData('grey') -> { head: [...], body: [[...], ...] }
  const strip = h => { const d = document.createElement('div'); d.innerHTML = String(h == null ? '' : h); d.querySelectorAll('button,.ar').forEach(x => x.remove()); return d.textContent.replace(/\s+/g, ' ').trim(); };
  // o.num: numbers stay numbers (Excel): a column's num(r) is used where it has one, and the totals row is the numeric one.
  // Without o.num the text as shown (PDF) and the totals row as shown.
  YJ.tableData = function (id, o) {
    const t = TABLES[id]; if (!t) return { head: [], body: [] };
    const keep = t.cols.map((c, i) => i).filter(i => t.cols[i].l && t.cols[i].x !== false), cols = keep.map(i => t.cols[i]), num = !!(o && o.num);
    const val = (c, r) => num && c.num ? c.num(r) : c.x ? c.x(r) : strip(c.r(r));
    const body = t.rows.map(r => cols.map(c => val(c, r)));
    const foot = t.opts && t.opts.foot && t.rows.length ? (num && t.opts.footNum ? t.opts.footNum : t.opts.foot) : null;
    if (foot) body.push(keep.map(i => { const f = foot[i]; return f == null ? '' : num ? f : strip(f); }));
    return { head: cols.map(c => strip(c.l)), body };
  };

  /* ---------- dialogs (EON dialog look; .big = wide entry popup: left header fields, right grid) ---------- */
  /* YJ.dialog(html, { cls: 'big', onInput: d => recalc, actions: { save: (btn, d, ev) => ... }, onClose }) -> the <dialog>
     Inside: <div class="dlg"> ... <p class="yjerr" data-err></p><div class="foot"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save</button></div></div>
     data-close closes; data-act="name" calls actions.name. YJ.dlgError(d, 'text') shows a message in [data-err]. */
  YJ.dialog = function (html, o) {
    o = o || {};
    const d = document.createElement('dialog');
    d.className = 'yjdlg ' + (o.cls || '');
    d.innerHTML = html;
    d._yj = o;
    d.addEventListener('close', () => { d.remove(); if (o.onClose) o.onClose(d); });
    d.addEventListener('input', () => { if (o.onInput) o.onInput(d); });
    d.addEventListener('change', () => { if (o.onInput) o.onInput(d); });
    d.addEventListener('click', e => {
      if (e.target.closest('[data-close]')) { e.preventDefault(); d.close(); return; }
      const a = e.target.closest('[data-act]');
      if (a && o.actions && o.actions[a.dataset.act]) { e.preventDefault(); e.stopPropagation(); d._act = (d._act || 0) + 1; Promise.resolve().then(() => o.actions[a.dataset.act](a, d, e)).catch(x => { YJ.dlgError(d, x.message); if (!$('[data-err]', d)) YJ.error(x); }).finally(() => { d._act--; }); }
    });
    document.body.appendChild(d);
    d.showModal();
    if (o.onInput) o.onInput(d);
    return d;
  };
  // a popup that is saving or already closed: a late live total must not ask the server about the document just saved
  YJ.stale = d => !d.open || !!d._act;
  YJ.closeDialog = () => { const all = $$('dialog.yjdlg[open]'); const d = all[all.length - 1]; if (d) d.close(); };
  YJ.dlgError = (d, msg) => { const e = d && $('[data-err]', d); if (e) { e.textContent = msg || ''; if (msg) e.scrollIntoView({ block: 'nearest' }); } };
  // YJ.busy(btn, async () => {...}) : disables the button while the work runs (no double save)
  YJ.busy = async function (btn, fn) { if (btn.disabled) return; btn.disabled = true; try { return await fn(); } finally { btn.disabled = false; } };
  // await YJ.confirm('Cancel challan YJMC-04?', { ok: 'Cancel challan', danger: true }) -> true / false
  YJ.confirm = (msg, o) => new Promise(res => { o = o || {}; let done = false;
    YJ.dialog(`<div class="dlg"><h2>${esc(o.title || 'Please confirm')}</h2><p>${esc(msg)}</p><div class="foot acts"><button data-close>${esc(o.cancel || 'No')}</button><button class="${o.danger ? 'b-red' : 'b-ind'}" data-act="ok">${esc(o.ok || 'Yes')}</button></div></div>`,
      { cls: 'sm', actions: { ok: (b, d) => { done = true; d.close(); } }, onClose: () => res(done) }); });
  // await YJ.ask('Reason for cancelling', { label: 'Reason', required: true, value: '' }) -> text or null
  YJ.ask = (msg, o) => new Promise(res => { o = o || {}; let val = null;
    YJ.dialog(`<div class="dlg"><h2>${esc(msg)}</h2><label>${esc(o.label || '')}<input data-askv type="${o.type || 'text'}" value="${esc(o.value || '')}" style="width:100%"></label><p class="yjerr" data-err></p><div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="ok">${esc(o.ok || 'OK')}</button></div></div>`,
      { cls: 'sm', actions: { ok: (b, d) => { const v = $('[data-askv]', d).value.trim(); if (o.required && !v) { YJ.dlgError(d, (o.label || 'This') + ' is needed'); return; } val = v; d.close(); } }, onClose: () => res(val) }); });

  /* ---------- form helpers ---------- */
  // YJ.opts(list, selectedId, x => x.name, 'Choose') -> <option> HTML
  YJ.opts = (list, sel, label, blank) => (blank != null ? `<option value="">${esc(blank)}</option>` : '') + list.map(x => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(label ? label(x) : x.name)}</option>`).join('');
  // YJ.field('Rate / Mtr', '<input name="rate" data-t="money">', 'w2') -> <label>
  YJ.field = (label, input, cls) => `<label${cls ? ` class="${cls}"` : ''}>${esc(label)} ${input}</label>`;
  /* YJ.formData(root) -> { name: value } of every [name] inside root (not inside [data-rows]).
     data-t on the input converts: money -> paise, mtr -> mtr x 100, pct -> basis points, int -> whole number, (none) -> trimmed text.
     Checkbox -> 1 / 0. Empty number -> null. A value that is not a number throws an Error naming the field (label text or name). */
  const conv = (el) => {
    const t = el.dataset.t, raw = el.type === 'checkbox' ? (el.checked ? 1 : 0) : String(el.value == null ? '' : el.value).trim();
    if (el.type === 'checkbox' || !t) return raw;
    if (raw === '') return null;
    const n = t === 'money' ? C.toPaise(raw) : t === 'mtr' ? C.toMtr(raw) : t === 'pct' ? C.toBp(raw) : t === 'int' ? (/^-?\d+$/.test(raw) ? Number(raw) : NaN) : raw;
    if (typeof n === 'number' && !Number.isFinite(n)) { const lab = el.closest('label'); throw new Error(((lab && lab.firstChild && lab.firstChild.textContent.trim()) || el.name) + ' is not a number'); }
    return n;
  };
  YJ.formData = function (root) { const o = {}; $$('[name]', root).forEach(el => { if (el.closest('[data-rows]') || (el.type === 'radio' && !el.checked)) return; o[el.name] = conv(el); }); return o; };
  // YJ.rowsData(root.querySelector('[data-rows]')) -> [{ name: value }] one object per <tr> (rows where every value is empty are skipped)
  YJ.rowsData = function (tbody) { return $$('tr', tbody).map(tr => { const o = {}; let any = false; $$('[name]', tr).forEach(el => { o[el.name] = conv(el); if (el.type !== 'checkbox' && el.type !== 'hidden' && o[el.name] != null && o[el.name] !== '') any = true; if (el.type === 'checkbox' && el.checked) any = true; }); if (tr.dataset.id) o.id = tr.dataset.id; return any ? o : null; }).filter(Boolean); };

  /* Searchable picker (party, ledger, roll, anything).
     YJ.picker({ name: 'weaver_id', items: [{ id, label, sub }], value: id, placeholder: 'Search weaver', required: true }) -> HTML
     YJ.partyPicker('weaver_id', 'weaver', currentId, { placeholder, all: true (also inactive) }) -> HTML (role '' = every party)
     The chosen id is in the hidden <input name=...> (YJ.formData reads it). A 'change' event fires on it when the user picks. */
  const PICK = {}; let pickN = 0;
  YJ.picker = function (o) {
    const key = 'p' + (++pickN); PICK[key] = o.items || [];
    const cur = PICK[key].find(x => x.id === o.value);
    return `<span class="yjpick" data-pick="${key}"><input type="search" class="search" autocomplete="off" placeholder="${esc(o.placeholder || 'Search')}" value="${esc(cur ? cur.label : '')}" data-pickq${o.required ? ' required' : ''}><input type="hidden" name="${esc(o.name)}" value="${esc(cur ? cur.id : '')}"><span class="pop" hidden></span></span>`;
  };
  YJ.partyPicker = (name, role, value, o) => YJ.picker({ name, value, placeholder: (o && o.placeholder) || 'Search ' + (role || 'party'), required: o && o.required,
    items: (YJ.boot.parties || []).filter(p => (p.active || p.id === value || (o && o.all)) && (!role || [].concat(role).some(r => p.roles.includes(r)))).map(p => ({ id: p.id, label: p.name, sub: [p.city, p.gstin].filter(Boolean).join(' · ') })) });
  function pickDraw(w, q) {
    const items = PICK[w.dataset.pick] || [], pop = $('.pop', w), s = String(q || '').trim().toLowerCase();
    const hit = items.filter(x => !s || x.label.toLowerCase().includes(s) || String(x.sub || '').toLowerCase().includes(s)).slice(0, 50);
    pop.innerHTML = hit.length ? hit.map((x, i) => `<button type="button" data-pickid="${esc(x.id)}" class="${i === 0 ? 'cur' : ''}">${esc(x.label)}${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</button>`).join('') : '<p class="note">Nothing found</p>';
    pop.hidden = false;
  }
  function pickSet(w, id) { const it = (PICK[w.dataset.pick] || []).find(x => x.id === id), h = $('input[type=hidden]', w), q = $('[data-pickq]', w); h.value = it ? it.id : ''; q.value = it ? it.label : ''; $('.pop', w).hidden = true; h.dispatchEvent(new Event('change', { bubbles: true })); }
  // YJ.pickValue(root, 'weaver_id', id) : set a picker from code
  YJ.pickValue = (root, name, id) => { const h = $(`.yjpick input[type=hidden][name="${name}"]`, root); if (h) pickSet(h.closest('.yjpick'), id); };
  document.addEventListener('focusin', e => { const q = e.target.closest && e.target.closest('[data-pickq]'); if (q) { q.select(); pickDraw(q.closest('.yjpick'), ''); } });
  document.addEventListener('input', e => { const q = e.target.closest && e.target.closest('[data-pickq]'); if (q) { const w = q.closest('.yjpick'); $('input[type=hidden]', w).value = ''; pickDraw(w, q.value); e.stopPropagation(); } }, true);
  document.addEventListener('mousedown', e => { const b = e.target.closest && e.target.closest('[data-pickid]'); if (b) { e.preventDefault(); pickSet(b.closest('.yjpick'), b.dataset.pickid); } });
  document.addEventListener('keydown', e => {
    const q = e.target.closest && e.target.closest('[data-pickq]'); if (!q) return; const w = q.closest('.yjpick'), pop = $('.pop', w), bs = $$('button', pop), i = bs.findIndex(b => b.classList.contains('cur'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (pop.hidden) { pickDraw(w, q.value); return; } const n = bs[Math.max(0, Math.min(bs.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]; bs.forEach(b => b.classList.toggle('cur', b === n)); if (n) n.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter' && !pop.hidden) { e.preventDefault(); if (bs[i]) pickSet(w, bs[i].dataset.pickid); }
    else if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); e.stopPropagation(); pop.hidden = true; }
  }, true);
  document.addEventListener('focusout', e => { const q = e.target.closest && e.target.closest('[data-pickq]'); if (!q) return; const w = q.closest('.yjpick'); setTimeout(() => { if (!w.isConnected) return; $('.pop', w).hidden = true; const h = $('input[type=hidden]', w), it = (PICK[w.dataset.pick] || []).find(x => x.id === h.value); q.value = it ? it.label : ''; }, 120); });

  /* ---------- export: Excel and PDF (vendored libraries in public/vendor, loaded when first used) ---------- */
  const LIB = { xlsx: 'vendor/xlsx.full.min.js', pdf: 'vendor/jspdf.umd.min.js', at: 'vendor/jspdf.plugin.autotable.min.js', bc: 'vendor/JsBarcode.all.min.js', qr: 'vendor/qrcode.js' }, LP = {};
  // await YJ.lib('xlsx') | 'pdf' | 'at' (autotable) | 'bc' (JsBarcode) | 'qr'
  YJ.lib = k => LP[k] = LP[k] || new Promise((res, rej) => { const s = document.createElement('script'); s.src = LIB[k]; s.onload = res; s.onerror = () => { delete LP[k]; rej(new Error('Could not load the export tool. Check the internet.')); }; document.head.append(s); });
  const fname = t => String(t).replace(/[^\w\- ]+/g, ' ').trim().replace(/\s+/g, '-');
  function saveBlob(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }
  YJ.saveBlob = saveBlob;
  /* YJ.exportExcel('Grey stock', head, body)  or  YJ.exportExcel('Grey stock', 'grey')  (the id of a drawn YJ.table)
     head: ['Lot', 'Mtr'] ; body: [[...], ...] (numbers stay numbers). Role: needs money right only if your columns carry money (you decide). */
  YJ.exportExcel = async function (title, head, body) {
    if (typeof head === 'string') { const t = YJ.tableData(head, { num: true }); head = t.head; body = t.body; }
    await YJ.lib('xlsx'); const X = window.XLSX, ws = X.utils.aoa_to_sheet([head].concat(body)), wb = X.utils.book_new();
    ws['!cols'] = head.map((h, i) => ({ wch: Math.min(40, Math.max(String(h).length, ...body.slice(0, 200).map(r => String(r[i] == null ? '' : r[i]).length)) + 2) }));
    X.utils.book_append_sheet(wb, ws, String(title).slice(0, 28).replace(/[\\/?*[\]:]/g, ' ') || 'Sheet1');
    saveBlob(new Blob([X.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fname(title) + '-' + YJ.today() + '.xlsx');
  };
  /* YJ.exportPdf('Grey stock', head, body, { landscape: true, sub: 'Period: ...', right: [2, 3] (column numbers aligned right) })  or  YJ.exportPdf(title, 'tableId', null, opts)
     A plain table PDF. Hindi / Gujarati text cannot be drawn by the PDF font: for those use YJ.paper() and Print > Save as PDF. */
  YJ.exportPdf = async function (title, head, body, o) {
    if (typeof head === 'string') { const t = YJ.tableData(head); head = t.head; body = t.body; }
    o = o || {}; await YJ.lib('pdf'); await YJ.lib('at');
    const clean = v => String(v == null ? '' : v).replace(/₹/g, 'Rs ').replace(/[–—−]/g, '-').replace(/[^\x00-\xFF]/g, '');
    const doc = new window.jspdf.jsPDF({ orientation: o.landscape || head.length > 8 ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' }), co = (YJ.boot.company || {}).name || 'YAMUNAJI CREATION';
    doc.setFontSize(13); doc.setTextColor(79, 70, 229); doc.text(clean(co), 40, 36); doc.setTextColor(17); doc.setFontSize(11); doc.text(clean(title), 40, 54);
    if (o.sub) { doc.setFontSize(9); doc.setTextColor(90); doc.text(clean(o.sub), 40, 68); }
    const cs = {}; (o.right || []).forEach(i => { cs[i] = { halign: 'right' }; });
    doc.autoTable({ head: [head.map(clean)], body: body.map(r => r.map(clean)), startY: o.sub ? 78 : 66, styles: { fontSize: 8, cellPadding: 3, textColor: 20, lineColor: 200, lineWidth: 0.3 }, headStyles: { fillColor: [245, 245, 248], textColor: 20, fontStyle: 'bold' }, columnStyles: cs, margin: { left: 40, right: 40 } });
    doc.save(fname(title) + '-' + YJ.today() + '.pdf');
  };

  /* ---------- A4 paper: preview popup and print (prints ONLY the paper) ---------- */
  // Company block for the top of a paper (name in indigo, address, GSTIN, phone)
  YJ.paperHead = function (title) { const c = YJ.boot.company || {};
    return `<div class="pp-co"><div class="pp-name">${esc(c.name || 'YAMUNAJI CREATION')}</div><div>${esc([c.address, c.city, c.pin].filter(Boolean).join(', '))}${c.state ? ', ' + esc(c.state) : ''}</div><div>${c.gstin ? 'GSTIN: ' + esc(c.gstin) : ''}${c.pan ? ' · PAN: ' + esc(c.pan) : ''}${c.phone ? ' · Phone: ' + esc(c.phone) : ''}</div></div>${title ? `<div class="pp-title">${esc(title)}</div>` : ''}`; };
  YJ.paperFoot = (left, right) => `<div class="pp-foot"><span>${esc(left || 'Printed on ' + YJ.dmy(YJ.today()) + (YJ.boot.user ? ' by ' + YJ.boot.user.name : ''))}</span><span>${esc(right || 'Computer generated document')}</span></div>`;
  /* YJ.printPaper(htmlOrElement, { landscape }) : prints one or more <div class="paper"> sheets and nothing else.
     Pass the paper HTML, or an element that holds .paper sheets (they are copied). */
  YJ.printPaper = function (src, o) {
    o = o || {};
    let root = $('#yjPrintRoot'); if (!root) { root = document.createElement('div'); root.id = 'yjPrintRoot'; document.body.appendChild(root); }
    if (typeof src === 'string') root.innerHTML = src; else { root.innerHTML = ''; const sheets = src.matches && src.matches('.paper') ? [src] : $$('.paper', src); sheets.forEach(s => root.appendChild(s.cloneNode(true))); }
    let st = $('#yjPrintPage'); if (!st) { st = document.createElement('style'); st.id = 'yjPrintPage'; document.head.appendChild(st); }
    st.textContent = `@media print{@page{size:A4 ${o.landscape ? 'landscape' : 'portrait'};margin:10mm}}`;
    document.body.classList.add('yjprint');
    const done = () => { document.body.classList.remove('yjprint'); root.innerHTML = ''; removeEventListener('afterprint', done); };
    addEventListener('afterprint', done);
    setTimeout(() => { try { window.print(); } finally { setTimeout(done, 1500); } }, 60);
  };
  /* YJ.paper(paperHtml, { title: 'Ledger Account', landscape, wa: { phone, text }, extra: 'more buttons HTML', actions: {...} }) -> the dialog
     Shows the sheet(s) in a preview popup with Print (and WhatsApp when wa is given). paperHtml = one or more <div class="paper">...</div>. */
  YJ.paper = function (html, o) {
    o = o || {};
    return YJ.dialog(`<div class="dlg"><div class="head2"><h2>${esc(o.title || 'Preview')}</h2></div><div class="paperwrap" data-paper>${html}</div>
      <div class="foot acts">${o.extra || ''}${o.wa ? '<button data-act="yjwa">WhatsApp</button>' : ''}<button data-close>Close</button><button class="b-ind" data-act="yjprint">Print / Save PDF</button></div></div>`,
      { cls: 'paperdlg' + (o.landscape ? ' land' : ''), onClose: o.onClose, actions: Object.assign({ yjprint: (b, d) => YJ.printPaper($('[data-paper]', d), { landscape: o.landscape }), yjwa: () => YJ.whatsapp(o.wa.phone, typeof o.wa.text === 'function' ? o.wa.text() : o.wa.text) }, o.actions || {}) });
  };

  /* ---------- WhatsApp (no API: opens WhatsApp with the text ready; the user attaches the PDF and presses send) ---------- */
  // YJ.waLink('98765 00000', 'text') -> https://wa.me/9198765... ; no / bad phone -> link without a number (WhatsApp asks whom to send to)
  YJ.waLink = function (phone, text) { let p = String(phone || '').replace(/\D/g, ''); if (p.length === 10) p = '91' + p; if (p.length < 11 || p.length > 13) p = ''; return 'https://wa.me/' + p + '?text=' + encodeURIComponent(text || ''); };
  YJ.whatsapp = (phone, text) => { window.open(YJ.waLink(phone, text), '_blank', 'noopener'); };
  // Phone-style preview of a WhatsApp message (as in the approved mockups): YJ.waPreview({ name, text, file: 'Ledger.pdf', fileInfo: '1 page · PDF' }) -> HTML
  YJ.waPreview = o => `<div class="waphone"><div class="wa-top"><span class="wa-av">${esc(String(o.name || '?').trim()[0] || '?')}</span><div><b>${esc(o.name || '')}</b><small>${esc(o.phone || '')}</small></div></div><div class="wa-body"><span class="wa-day">Today</span>${o.file ? `<div class="wa-msg wa-doc"><div class="wa-file"><span class="wa-pdf">PDF</span><div><b>${esc(o.file)}</b><small>${esc(o.fileInfo || 'PDF')}</small></div></div><span class="wa-time">now ✓</span></div>` : ''}<div class="wa-msg">${esc(o.text || '').replace(/\n/g, '<br>')}<span class="wa-time">now ✓</span></div></div><div class="wa-bar"><span>Message</span><i>➤</i></div></div>`;

  /* ---------- area CSS and cross-area actions ---------- */
  // YJ.css('ledger', '.lgtbl td.lg-d{white-space:nowrap}') : an area's own style rules (once per area key)
  YJ.css = function (key, text) { const id = 'yjcss-' + key; let s = document.getElementById(id); if (!s) { s = document.createElement('style'); s.id = id; document.head.appendChild(s); } s.textContent = text; };
  // One area offers something another area's button needs:  YJ.action('payment.new', ({ party_id, bill_id }) => openPopup())
  // The other area calls it:  YJ.run('payment.new', { party_id })  (says "not ready yet" if no area has registered it)
  const ACT = {};
  YJ.action = (name, fn) => { ACT[name] = fn; };
  YJ.has = name => !!ACT[name];
  YJ.run = function (name, args) { if (!ACT[name]) { YJ.toast('This part is not ready yet (' + name + ')'); return undefined; } try { return ACT[name](args || {}); } catch (e) { YJ.error(e); } };
  YJ.comingSoon = function (el, ctx) { el.innerHTML = `<div class="card pad" style="max-width:760px"><h3 style="font-size:20px;margin:4px 0 10px">${esc(ctx.title)}</h3><p>Coming soon</p></div>`; };
})();
