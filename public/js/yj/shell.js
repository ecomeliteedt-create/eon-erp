/* YJ shell: the Yamuna Ji company page inside EON. Draws the approved menu (8 groups, second row per group, third row for
   Inventory > Finish Goods, period dropdown, one Settings button), routes #yamuna/<route>?query to the screen an area registered,
   and gives every screen its ctx. Ported from the approved mockup (yj-ui/js/app.js). Feature files never edit this file. */
(function () {
  'use strict';
  const YJ = window.YJ, C = YJ.calc, { $, $$, esc } = YJ;
  const ROOT = () => document.getElementById('v-yamuna');

  /* ---------- the menu (owner's final order). [label, route, routes that keep it selected] ---------- */
  const SUB = {
    Sales: [['Sales Orders', 'sales/orders'], ['Sale Challans', 'sales/challans'], ['Sales Invoices (Tax Invoice)', 'sales/invoices'], ['Sale Returns / Credit Note', 'sales/returns']],
    Purchase: [['Pending Weaver Bills', 'purchase/bills'], ['Grey Return / Debit Note', 'purchase/returns']],
    'Fabric Process': [['Weaver Inward & Gray Stock', 'fabric/grey'], ['Mill Outward Challans', 'fabric/mill'], ['RFD Fabric & Processing', 'fabric/rfd'], ['Mill Bills', 'fabric/mill-bills'], ['Checking / Grading', 'fabric/checking']],
    'Job Work': [['Job Out', 'job/out'], ['Job Receive', 'job/receive'], ['Jobber Bills', 'job/bills']],
    Inventory: [['Raw Material', 'inventory/raw'], ['Finish Goods', 'inventory/finish', ['inventory/finish', 'inventory/samples', 'inventory/stock-check']]],
    Finance: [['Receipts', 'finance/receipts'], ['Payments', 'finance/payments'], ['Journal / Contra / Expense', 'finance/vouchers'], ['Bank Import', 'finance/bank'], ['Outstanding (उघराणी)', 'finance/outstanding'], ['Interest', 'finance/interest'], ['Ledger', 'finance/ledger'],
      ['PDC / Cheque Register', 'finance/cheques'], ['Fixed Assets', 'finance/assets'], ['GST', 'finance/gst'], ['TDS', 'finance/tds'], ['MSME', 'finance/msme']],
    Settings: [['Company Profile', 'settings/company'], ['Party Master', 'settings/parties'], ['Item Masters', 'settings/items'], ['Ledger & Groups', 'settings/ledgers'], ['Other Masters', 'settings/masters'], ['Tax & Rules', 'settings/tax-rules'], ['Admin Panel', 'settings/admin']]
  };
  const SUB3 = { 'Finish Goods': [['Stock', 'inventory/finish'], ['Sample / Approval', 'inventory/samples'], ['Physical Stock Check', 'inventory/stock-check']] };
  // the sub-menu row: exactly these eight. Settings is the one button at the right-hand end.
  const GROUPS = [['Dashboard', 'dashboard'], ['Sales', 'sales/orders'], ['Purchase', 'purchase/bills'], ['Fabric Process', 'fabric/grey'], ['Job Work', 'job/out'], ['Inventory', 'inventory/finish'], ['Finance', 'finance/receipts'], ['Reports', 'reports']];
  const PREFIX = { dashboard: 'Dashboard', sales: 'Sales', purchase: 'Purchase', fabric: 'Fabric Process', job: 'Job Work', inventory: 'Inventory', finance: 'Finance', reports: 'Reports', settings: 'Settings' };
  // groups a role cannot open (an area can narrow one screen more with roles: [...] in YJ.screen)
  const GROUP_OFF = { godown: ['Finance', 'Reports', 'Settings'], sales: ['Settings'], viewer: ['Settings'] };
  YJ.MENU = { GROUPS, SUB, SUB3 };

  /* ---------- screens ---------- */
  const SCREENS = {}, STATE = {};
  /* YJ.screen('sales/invoices', { title: 'Sales Invoices (Tax Invoice)', roles: ['owner','accountant'] (optional), render(el, ctx) })
     render may be async. ctx: { route, rest, query, period: { name, from, to }, state, title, el, draw(fn), actions(map), reload() }
     A longer address opens the same screen with ctx.rest: '#yamuna/reports/sales-register' -> screen 'reports', ctx.rest = 'sales-register'. */
  YJ.screen = function (route, def) { SCREENS[route] = Object.assign({ route }, def); };
  YJ.screens = SCREENS;
  const hrefOf = (route, query) => { const p = new URLSearchParams(); Object.entries(query || {}).forEach(([k, v]) => { if (v != null && v !== '') p.set(k, v); }); const s = p.toString(); return '#yamuna/' + route + (s ? '?' + s : ''); };
  YJ.href = hrefOf;
  // YJ.go('fabric/grey', { f: 'pending' })  or  YJ.go('fabric/grey?f=pending')
  YJ.go = function (route, query) { const h = route.includes('?') && !query ? '#yamuna/' + route : hrefOf(route, query); if (location.hash === h) route_(); else location.hash = h; };

  /* ---------- period (one dropdown for the whole company) ---------- */
  const PERIODS = ['Day', 'Week', 'Month', 'This Year', 'Last Year', 'Custom'];
  const P = { name: 'Month', from: '', to: '', open: false, cust: false };
  try { const s = JSON.parse(sessionStorage.getItem('yjPeriod') || 'null'); if (s && PERIODS.includes(s.name)) Object.assign(P, { name: s.name, from: s.from || '', to: s.to || '' }); } catch (e) {}
  function perRange() { return C.periodRange(P.name, YJ.today(), P.from, P.to); }
  // YJ.period() -> { name: 'Month', from: '2026-12-01', to: '2026-12-25', label: '01-12-2026 to 25-12-2026' }
  YJ.period = function () { const [a, b] = perRange(); return { name: P.name, from: a, to: b, label: a === b ? YJ.dmy(a) : YJ.dmy(a) + ' to ' + YJ.dmy(b) }; };
  function setPeriod(name, from, to) { P.name = name; if (name === 'Custom') { P.from = from; P.to = to; } P.open = false; P.cust = false; try { sessionStorage.setItem('yjPeriod', JSON.stringify({ name: P.name, from: P.from, to: P.to })); } catch (e) {} route_(); }
  YJ.setPeriod = setPeriod;

  let curGroup = 'Dashboard', cur = null, token = 0, built = false;
  function renderTools() {
    const t = $('#yjtools'); if (!t) return;
    const cust = P.cust || P.name === 'Custom', pr = YJ.period(), off = !allowed('Settings');
    t.innerHTML = `
      <div class="popw">
        <button class="setbtn yjper" id="yjPerBtn" aria-haspopup="true" aria-expanded="${P.open}" title="Period: ${esc(pr.label)}">${esc(P.name)} <i>▾</i></button>
        <div class="pop yjpop" id="yjPerPop"${P.open ? '' : ' hidden'}>
          ${PERIODS.map(p => `<button class="${(P.cust ? p === 'Custom' : P.name === p) ? 'on' : ''}" data-per="${p}">${p}</button>`).join('')}
          ${cust ? `<div class="yjcust"><label>From <input type="date" id="yjPerFrom" value="${esc(P.from || pr.from)}"></label><label>To <input type="date" id="yjPerTo" value="${esc(P.to || pr.to)}"></label><button class="b-ind" data-perapply>Apply</button></div>` : ''}
        </div>
      </div>
      ${off ? '' : `<button class="setbtn${curGroup === 'Settings' ? ' on' : ''}" data-go="${linkTo('Settings', 'settings/company')}" title="Settings">⚙ <span>Settings</span></button>`}`;
    // the dates sit beside Search, compact: "01-12 to 26-12-2026" (both years are written when they differ)
    const lb = $('#yjPerLbl');
    if (lb) {
      const a = YJ.dmy(pr.from), b = YJ.dmy(pr.to);
      lb.innerHTML = pr.from === pr.to ? `<span>${esc(a)}</span>` : `<span>${esc(pr.from.slice(0, 4) === pr.to.slice(0, 4) ? a.slice(0, 5) : a)} to</span> <span>${esc(b)}</span>`;
      lb.title = 'Period: ' + P.name + ' · ' + pr.label;
    }
  }
  function build() {
    const old = document.getElementById('yjbar'); if (old) old.remove();
    const bar = document.createElement('div'); bar.id = 'yjbar';
    bar.innerHTML = '<nav id="yjtabs" aria-label="Yamuna Ji menu"></nav><div id="yjtools"></div>';
    companyBar('yamuna', bar);
    let lb = document.getElementById('yjPerLbl'); if (!lb) { lb = document.createElement('span'); lb.id = 'yjPerLbl'; $('#searchBtn').before(lb); }
    ROOT().innerHTML = `
      <nav class="stknav card" id="yjSub" aria-label="Screens in this group" hidden></nav>
      <nav class="stknav card" id="yjSub2" aria-label="Screens in this part" hidden></nav>
      <main id="yjview"></main>`;
    built = true;
  }
  /* a role with saved screen ticks (boot.user.perm) goes by them: a screen needs View, a group any screen of it */
  const ticks = () => YJ.boot && YJ.boot.user && YJ.boot.user.perm;
  const ticked = grp => (window.YJR ? YJR.SCREENS : []).filter(s => s.g === grp && YJ.see(s.k)).map(s => (s.g === 'Reports' ? 'reports' : s.k));
  const allowed = (grp, scr) => (ticks() ? (scr ? YJ.see(scr.route) : ticked(grp).length > 0) : !(GROUP_OFF[YJ.role()] || []).includes(grp) && !(scr && scr.roles && !scr.roles.includes(YJ.role())));
  // a menu link goes to its own screen, or (with ticks) the first one of the group / part that may be opened
  const linkTo = (grp, r, part) => (!ticks() || YJ.see(r) ? r : (part ? part.map(x => x[1]).find(x => YJ.see(x)) : ticked(grp)[0]) || r);
  function findScreen(path) { const parts = path.split('/'); for (let n = parts.length; n > 0; n--) { const k = parts.slice(0, n).join('/'); if (SCREENS[k]) return { scr: SCREENS[k], rest: parts.slice(n).join('/') }; } return null; }

  /* ---------- Search (the EON search window, extras.js): Yamuna Ji screens, parties and document numbers ---------- */
  function openFound(route, params) { YJ.go(route, params); }
  YJ.find = async function (q) {
    q = String(q || '').trim().toLowerCase();
    if (!YJ.boot) YJ.boot = await YJ.get('boot');
    const role = YJ.role(), H = [], can = r => allowed(PREFIX[r.split('/')[0]], SCREENS[r]);
    const names = [];
    GROUPS.forEach(([g, r]) => { if (!SUB[g]) names.push([g, r, '']); });
    Object.entries(SUB).forEach(([g, items]) => items.forEach(([l, r]) => (SUB3[l] || [[l, r]]).forEach(([l3, r3]) => names.push([l3 === l ? l : l + ': ' + l3, r3, g]))));
    names.filter(([l, r, g]) => can(r) && (!q || (l + ' ' + g).toLowerCase().includes(q))).slice(0, q ? 6 : 12).forEach(([l, r, g]) => H.push({ ic: '→', t: l, s: g, go: () => openFound(r) }));
    if (!q) return H;
    (YJ.boot.parties || []).filter(p => p.name.toLowerCase().includes(q) || String(p.gstin || '').toLowerCase().includes(q)).slice(0, 5).forEach(p => {
      const r = can('finance/ledger') && role !== 'godown' ? 'finance/ledger' : p.roles.includes('weaver') ? 'fabric/grey' : p.roles.includes('mill') ? 'fabric/mill' : p.roles.includes('jobber') ? 'job/out' : p.roles.includes('customer') ? 'sales/challans' : '';
      if (r && can(r)) H.push({ ic: '☺', t: p.name, s: 'Party · ' + (r === 'finance/ledger' ? 'open the ledger' : 'show documents'), go: () => openFound(r, r === 'finance/ledger' ? { party: p.id } : { find: p.name }) });
    });
    if (q.length > 1) {
      const rows = (await YJ.get('search', { q })).rows;
      rows.filter(d => can(d.route)).forEach(d => H.push({ ic: '▤', t: d.type + ' ' + d.no, s: YJ.dmy(d.date) + (d.party ? ' · ' + d.party : ''), go: () => openFound(d.route, { tab: d.tab, find: d.no, on: d.date }) }));
    }
    return H;
  };

  // grey bars in the shape of a screen, shown at once while the first answer is on its way
  const SKELETON = '<div class="yjload" role="status" aria-label="Loading"><span class="yjsk-n">Loading…</span><div class="yjsk-k">' + '<i class="card"></i>'.repeat(6) + '</div><div class="card pad">' + '<i class="yjsk-r"></i>'.repeat(7) + '</div></div>';
  YJ.css('skeleton', '.yjsk-n{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}.yjsk-k{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-bottom:8px}.yjsk-k i{display:block;height:64px}.yjsk-r{display:block;height:14px;margin:12px 0;border-radius:6px;background:currentColor;opacity:.08}.yjsk-k i,.yjsk-r{animation:yjsk 1s ease-in-out infinite alternate}@keyframes yjsk{to{opacity:.45}}@media(prefers-reduced-motion:reduce){.yjsk-k i,.yjsk-r{animation:none}}');
  // saved answers are not used on the Settings forms (what is typed there must start from the latest), nor for links that open a popup
  // (the Settings lists are lists like any other: Party Master, Item Masters, Ledger & Groups, Other Masters; their popups always ask the server)
  const FORMS = ['settings/company', 'settings/tax-rules', 'settings/admin'];
  const mayUseSaved = (key, query) => !FORMS.includes(key) && Object.keys(query).every(k => k === 'f' || k === 'tab');
  let shownHash = null, touched = false;

  /* ---------- asking ahead ----------
     What a screen asks the server for is remembered by its address (the addresses only, never the answers; kept on this device for
     this person). When the pointer goes to a menu link, or presses it, those are asked for at once, so the answer is on its way (or
     here) when the click opens the screen. SEED: what each screen asks with nothing remembered yet ({F} {T} = the period). After a
     save the last screens seen are asked for again in the background, so going back to them shows the new figures at once. */
  const SEED = {'dashboard':['dashboard?from={F}&to={T}'],'sales/orders':['sales-orders?from={F}&to={T}'],'sales/challans':['sale-challans?from={F}&to={T}'],'sales/invoices':['invoices?from={F}&to={T}'],'sales/returns':['credit-notes?from={F}&to={T}'],'purchase/bills':['weaver-bills'],'purchase/returns':['grey-returns?from={F}&to={T}'],'fabric/grey':['grey?from={F}&to={T}'],'fabric/mill':['mill-challans?from={F}&to={T}','mill-challans/pending'],'fabric/rfd':['rfd?from={F}&to={T}'],'fabric/mill-bills':['mill-bills?from={F}&to={T}'],'fabric/checking':['checking?from={F}&to={T}'],'job/out':['job/challans?from={F}&to={T}','job/pending'],'job/receive':['job/receipts?from={F}&to={T}'],'job/bills':['job/bills?from={F}&to={T}'],'inventory/raw':['rm'],'inventory/finish':['finish'],'inventory/samples':['samples'],'inventory/stock-check':['stock-checks'],'finance/receipts':['receipts?from={F}&to={T}'],'finance/payments':['payments?from={F}&to={T}'],'finance/vouchers':['vouchers?from={F}&to={T}'],'finance/bank':['bank/imports'],'finance/outstanding':['followups','outstanding?asOn={T}'],'finance/interest':['interest?asOn={T}'],'finance/cheques':['cheques?direction=received'],'finance/assets':['assets?to={T}'],'finance/gst':['gst/2b?from={F}&to={T}','gst/itc04?from={F}&to={T}','gst/gstr1?from={F}&to={T}','gst/gstr3b?from={F}&to={T}','gst/einvoice?from={F}&to={T}','gst/reversal?asOn={T}','gst/summary?from={F}&to={T}'],'finance/tds':['tds/deducted?from={F}&to={T}','tds/summary?from={F}&to={T}'],'finance/msme':['msme?asOn={T}'],'reports':['reports','reports/stock-mill?from={F}&to={T}&compare=0'],'settings/company':['company'],'settings/parties':['parties'],'settings/items':['qualities','colours','qualities/units','designs','processes','hsn'],'settings/ledgers':['ledgers','ledger-groups'],'settings/masters':['banks','godowns','racks','terms','series?date={T}'],'settings/tax-rules':['rules'],'settings/admin':['admin/users']};
  const KNOWN = {}, RECENT = [];
  const me = () => { try { return typeof op !== 'undefined' && op ? String(op.id) : ''; } catch (e) { return ''; } };
  try { const k = JSON.parse(localStorage.getItem('yjAsk') || 'null'); if (k && k.who === me() && k.ver === YJ.ver && k.map) Object.assign(KNOWN, k.map); } catch (e) {}
  // another person signs in on this device: what was remembered for the one before is dropped
  let knownWho = me();
  const mine = () => { const w = me(); if (w !== knownWho) { knownWho = w; Object.keys(KNOWN).forEach(k => delete KNOWN[k]); RECENT.length = 0; } };
  const perNow = () => { const [a, b] = perRange(); return [a, b, YJ.today()]; };
  const keyOf = hash => { const raw = String(hash || '').replace(/^#yamuna\/?/, ''), cut = raw.indexOf('?'), path = (cut < 0 ? raw : raw.slice(0, cut)).replace(/\/+$/, '') || 'dashboard';
    const q = new URLSearchParams(cut < 0 ? '' : raw.slice(cut + 1)); if ([...q.keys()].some(k => k !== 'f' && k !== 'tab')) return null; q.sort(); const t = q.toString(); return path + (t ? '?' + t : ''); };
  function learn(hash, used) {
    mine(); const k = keyOf(hash), urls = [...new Set(used.map(u => u[0]))]; if (!k || !urls.length || urls.length > 12) return;
    KNOWN[k] = { p: perNow(), u: urls }; const i = RECENT.indexOf(k); if (i >= 0) RECENT.splice(i, 1); RECENT.unshift(k); RECENT.length = Math.min(RECENT.length, 6);
    const ks = Object.keys(KNOWN); if (ks.length > 80) delete KNOWN[ks[0]];
    try { localStorage.setItem('yjAsk', JSON.stringify({ who: me(), ver: YJ.ver, map: KNOWN })); } catch (e) {}
  }
  // the addresses a screen will ask for now: the remembered ones, with the dates of the period moved to today's period
  function asksOf(k) {
    mine();
    const e = KNOWN[k] || (SEED[k] ? { p: ['{F}', '{T}', '{T}'], u: SEED[k] } : null); if (!e) return [];
    const now = perNow(); if (e.p.join() === now.join()) return e.u;
    return e.u.map(u => { const cut = u.indexOf('?'); if (cut < 0) return u; const q = new URLSearchParams(u.slice(cut + 1)), out = new URLSearchParams();
      q.forEach((v, n) => out.append(n, v === e.p[0] ? now[0] : v === e.p[1] ? now[1] : v === e.p[2] ? now[2] : v)); return u.slice(0, cut) + '?' + out.toString(); });
  }
  const mayOpen = k => { const hit = findScreen(k.split('?')[0]); return !!hit && allowed(PREFIX[k.split('/')[0]] || 'Dashboard', hit.scr); };
  YJ.ahead = function (hash) { if (!YJ.boot || !YJ.sameUser()) return; const k = keyOf(hash); if (k && mayOpen(k) && '#yamuna/' + k !== location.hash.replace(/\/+$/, '')) YJ.warm(asksOf(k)); };
  let warmT = 0;
  YJ.afterSave = () => { clearTimeout(warmT); warmT = setTimeout(() => { const here = keyOf(location.hash); mine(); RECENT.filter(k => k !== here && mayOpen(k)).slice(0, 4).forEach(k => YJ.warm(asksOf(k))); }, 700); };
  const linkOf = t => { const a = t.closest && t.closest('#yjbar a[href^="#yamuna"], #v-yamuna a[href^="#yamuna"], #yjbar [data-go], #v-yamuna [data-go]'); if (!a) return null; return a.dataset.go != null ? '#yamuna/' + a.dataset.go : a.getAttribute('href'); };
  let overT = 0, overH = '';
  document.addEventListener('pointerover', e => { if (e.pointerType && e.pointerType !== 'mouse') return; const h = linkOf(e.target); if (h === overH) return; overH = h; clearTimeout(overT); if (h) overT = setTimeout(() => YJ.ahead(h), 90); }, { passive: true });
  document.addEventListener('pointerdown', e => { const h = linkOf(e.target); if (h) YJ.ahead(h); }, { passive: true, capture: true });

  /* ---------- route: called by EON's VIEWS.yamuna on every hash change while the company is open ---------- */
  function route_(fresh) {
    if (!YJ.boot) return;
    if (!built) build();
    P.open = false; P.cust = false;
    const raw = location.hash.replace(/^#yamuna\/?/, ''), cut = raw.indexOf('?'), path = (cut < 0 ? raw : raw.slice(0, cut)).replace(/\/+$/, '') || 'dashboard';
    const query = Object.fromEntries(new URLSearchParams(cut < 0 ? '' : raw.slice(cut + 1)));
    // with screen ticks and no Dashboard right: open the first screen that may be opened
    if (ticks() && path === 'dashboard' && !YJ.see('dashboard')) { const first = GROUPS.map(g => g[0]).concat('Settings').map(g => ticked(g)[0]).find(Boolean); if (first) { history.replaceState(null, '', hrefOf(first)); return route_(); } }
    const hit = findScreen(path), group = PREFIX[path.split('/')[0]] || 'Dashboard', key = hit ? hit.scr.route : path;
    if (query.find) { // opened from Search: the screen starts clean with the number in its search box, and the period reaches the document
      STATE[key] = { q: query.find };
      const d = query.on, [a, b] = perRange();
      if (d && (d < a || d > b)) Object.assign(P, { name: 'Custom', from: d < a ? d : a, to: d > b ? d : b });
      history.replaceState(null, '', hrefOf(path, Object.assign({}, query, { find: '', on: '' })));
      delete query.find; delete query.on;
    }
    curGroup = group;
    $('#yjtabs').innerHTML = GROUPS.map(([n, r]) => `<a href="${hrefOf(linkTo(n, r))}" data-grp="${esc(n)}" class="${group === n ? 'on' : ''}${allowed(n) ? '' : ' hide'}"><span>${esc(n)}</span></a>`).join('');
    renderTools();
    const onTab = $('#yjtabs a.on'); if (onTab && onTab.scrollIntoView) onTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const row = (el, items) => { if (items) { el.hidden = false; el.innerHTML = items.map(([l, r, ks]) => { const to = linkTo(group, r, SUB3[l]); return `<a href="${hrefOf(to)}" class="${(ks || [r]).includes(key) ? 'on' : ''}${allowed(group, SCREENS[to]) ? '' : ' hide'}">${esc(l)}</a>`; }).join(''); } else { el.hidden = true; el.innerHTML = ''; } };
    const subs = SUB[group]; row($('#yjSub'), subs);
    const cur2 = subs && subs.find(x => (x[2] || [x[1]]).includes(key)); row($('#yjSub2'), cur2 ? SUB3[cur2[0]] : null);
    const on2 = $('#yjSub a.on'); if (on2 && on2.scrollIntoView) on2.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    const view = $('#yjview'), el = document.createElement('div'); el.className = 'yjscreen';
    const f = fresh && document.activeElement, focus = f && f.id && view.contains(f) ? { id: f.id, at: f.selectionStart } : null; // a redraw with newer data keeps the cursor in the search box
    const keepY = cur && cur.key === key ? window.scrollY : null;
    view.replaceChildren(el);
    const my = ++token, title = hit ? hit.scr.title || key : 'Yamuna Ji';
    document.title = title + ' · Yamuna Ji · Elite Edition ERP';
    if (!hit) { el.innerHTML = `<div class="card pad"><h3>Screen not found</h3><p class="note">${esc(path)}</p><div class="acts" style="margin-top:12px"><button class="b-ind" data-go="dashboard">Back to Dashboard</button></div></div>`; cur = null; return; }
    if (!allowed(group, hit.scr)) { el.innerHTML = `<div class="card pad"><h3>${esc(title)}</h3><p class="note">${ticks() ? (Object.keys(ticks()).length ? 'Your role has no right to open this screen.' : 'Your role has no Yamuna Ji screens yet. Ask an Admin to tick them in Roles &amp; rights.') : 'Your role (' + esc(YJ.role()) + ') cannot open this screen.'}</p></div>`; cur = null; return; }
    const ctx = { route: key, rest: hit.rest, query, period: YJ.period(), state: STATE[key] || (STATE[key] = {}), title, el, _draw: null, _acts: {},
      // ctx.draw(fn): fn() writes el.innerHTML from data already loaded; it runs now and again on sort / search / seg / chip clicks
      draw(fn) { ctx._draw = fn; redraw(); },
      // ctx.actions({ view(id, btn, ev) {...} }) : handlers for <button data-act="view" data-id="..."> inside the screen
      actions(map) { Object.assign(ctx._acts, map); },
      reload() { route_(); } };
    cur = { key, ctx, token: my, at: Date.now(), swr: { used: [] } };
    el.innerHTML = SKELETON;
    YJ.sameUser();
    const swr = { stale: mayUseSaved(key, query), used: [] };
    shownHash = location.hash; touched = false; cur.swr = swr;
    YJ._swr = swr;
    Promise.resolve().then(() => hit.scr.render(el, ctx)).then(() => { if (my === token && keepY != null) window.scrollTo(0, keepY);
      if (my === token && focus) { const x = document.getElementById(focus.id); if (x) { x.focus(); try { x.setSelectionRange(focus.at, focus.at); } catch (e) { /* type=search in some browsers */ } } }
      if (YJ._swr === swr) YJ._swr = null; if (my === token) learn(shownHash, swr.used); if (my === token && swr.old && !fresh) revalidate(my, swr.used); })
      .finally(() => { if (YJ._swr === swr) YJ._swr = null; })
      .catch(e => { console.error(e); if (my !== token) return; el.innerHTML = `<div class="card pad"><h3>${esc(title)}</h3><p class="yjerr">${esc((e && e.message) || 'This screen could not be shown.')}</p><div class="acts" style="margin-top:12px"><button class="b-ind" data-yjretry>Try again</button></div></div>`; });
  }
  // saved data is on the screen: ask again behind it, and draw again only when something is different
  async function revalidate(my, used) {
    let changed = false;
    try { changed = (await Promise.all(used.map(([url, text]) => YJ.refetch(url, text)))).some(Boolean); }
    catch (e) { if (my !== token) return; if (e.status === 0) { YJ.toast('No connection: showing the last saved figures.'); return; } YJ.forget(); changed = true; } // refused or failed: never leave old figures up
    if (my !== token || !changed) return;
    const apply = () => {
      if (my !== token) return;
      if (document.querySelector('dialog[open]')) { setTimeout(apply, 500); return; } // never pull the screen from under a popup
      if (touched) { YJ.toast('Newer data is here. Open the screen again to see it.'); return; }
      route_(true);
    };
    apply();
  }
  // EON draws the open tab again after each of its own syncs: keep the Yamuna Ji screen as it is and only check its data
  YJ.show = function () {
    if (!built || !cur || shownHash !== location.hash || !YJ.sameUser() || !cur.ctx.el.isConnected) return route_();
    if (!YJ._swr && cur.swr.used.length) revalidate(cur.token, cur.swr.used);
  };
  YJ.rightsChanged = () => { if (YJ.boot) YJ.reboot().catch(() => {}); };

  // draw the current screen again from the data it already has (keeps the cursor in a search box)
  function redraw() {
    if (!cur || !cur.ctx._draw) return;
    const a = document.activeElement, fid = a && cur.ctx.el.contains(a) ? a.id : '', pos = fid ? a.selectionStart : null;
    try { cur.ctx._draw(); } catch (e) { YJ.error(e); }
    if (fid) { const el = document.getElementById(fid); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (e) { /* type=search in some browsers */ } } }
  }
  YJ.route = () => route_(); YJ.redraw = redraw; YJ.refresh = () => route_();
  // YJ.reboot(): read the masters again (after a party / quality / ... was added or changed), then draw the screen again
  YJ.reboot = async function (quiet) { YJ.boot = await YJ.get('boot'); if (!quiet) route_(); return YJ.boot; };

  /* ---------- start ---------- */
  YJ.start = async function () {
    try { YJ.boot = await YJ.get('boot'); }
    catch (e) { ROOT().innerHTML = `<div class="tool card"><h2>Yamuna Ji</h2><p class="note">${esc(e.status === 503 ? 'The Yamuna Ji books are not connected yet. ' + e.message : e.message)}</p><div class="acts"><button class="b-ind" data-yjstart>Try again</button></div></div>`; built = false; throw e; }
    built = false; route_();
  };

  /* ---------- one set of listeners for the whole company (screens and popups) ---------- */
  const inYj = t => t.closest && (t.closest('#v-yamuna') || t.closest('#yjbar') || t.closest('dialog.yjdlg'));
  document.addEventListener('click', e => {
    const t = e.target; if (!inYj(t)) { if (P.open) { P.open = false; P.cust = false; renderTools(); } return; }
    if (t.closest('[data-yjstart]')) { YJ.start().catch(() => {}); return; }
    if (t.closest('[data-yjretry]')) { route_(); return; }
    if (t.closest('#yjPerBtn')) { P.open = !P.open; P.cust = false; renderTools(); return; }
    const perEl = t.closest('[data-per]');
    if (perEl) { const v = perEl.dataset.per; if (v === 'Custom') { P.cust = true; renderTools(); return; } setPeriod(v); return; }
    if (t.closest('[data-perapply]')) { const a = $('#yjPerFrom').value, b = $('#yjPerTo').value; if (!a || !b || a > b) { YJ.toast('Choose From and To dates (From must not be after To).'); return; } setPeriod('Custom', a, b); return; }
    if (t.closest('#yjPerPop')) return;
    if (P.open) { P.open = false; P.cust = false; renderTools(); }
    const goEl = t.closest('[data-go]');
    if (goEl) { e.preventDefault(); const d = goEl.closest('dialog.yjdlg'); if (d) d.close(); YJ.go(goEl.dataset.go); return; }
    if (t.closest('dialog.yjdlg')) return; // the rest is for the screen; a popup handles its own clicks (YJ.dialog)
    const pgn = t.closest('[data-pgnav]');
    if (pgn && cur) { const tb = YJ._tables[pgn.dataset.tbl], P = tb && tb.opts.pager; if (P) { P.pg = (P.pg || 1) + (+pgn.dataset.pgnav); redraw(); } return; }
    const sort = t.closest('th[data-sort]');
    if (sort) { const id = sort.dataset.tbl, k = sort.dataset.sort, c0 = YJ._sort[id]; YJ._sort[id] = { k, d: c0 && c0.k === k && c0.d === 'asc' ? 'desc' : 'asc' }; redraw(); return; }
    const seg = t.closest('[data-seg],[data-chip]');
    if (seg && cur) { cur.ctx.state[seg.dataset.key] = seg.dataset.seg != null ? seg.dataset.seg : seg.dataset.chip; redraw(); return; }
    const act = t.closest('[data-act]');
    if (act && cur) { const f = cur.ctx._acts[act.dataset.act]; if (f) { e.preventDefault(); Promise.resolve().then(() => f(act.dataset.id, act, e)).catch(YJ.error); } return; }
    const tr = t.closest('tr[data-row]');
    if (tr && !t.closest('button,a,input,select,label,textarea')) { const tb = YJ._tables[tr.dataset.tbl], r = tb && tb.rows[+tr.dataset.row]; if (r && tb.opts.onRow) Promise.resolve().then(() => tb.opts.onRow(r.id, r)).catch(YJ.error); }
  });
  // something typed or chosen on the screen itself (not in a search box): newer data must not wipe it
  const mark = e => { if (cur && cur.ctx.el.contains(e.target) && !(e.target.matches && e.target.matches('[data-search]'))) touched = true; };
  document.addEventListener('input', mark, true); document.addEventListener('change', mark, true);
  // rows a page (200 / 500): back to page 1 with the new size
  document.addEventListener('change', e => { const ps = e.target.matches && e.target.matches('[data-pgsize]') ? e.target : null; if (!ps || !cur) return; const tb = YJ._tables[ps.dataset.tbl], P = tb && tb.opts.pager; if (P) { P.ps = +ps.value === 500 ? 500 : 200; P.pg = 1; redraw(); } });
  document.addEventListener('input', e => { const s = e.target.closest && e.target.closest('#v-yamuna [data-search]'); if (s && cur) { cur.ctx.state[s.dataset.search] = s.value; redraw(); } });
  document.addEventListener('keydown', e => {
    if (!inYj(e.target)) return;
    if (e.key === 'Enter' && e.target.matches('[data-search]')) e.preventDefault();
    if (e.key === 'Enter' && e.target.matches('tr[data-row]')) e.target.click();
    if (e.key === 'Escape' && P.open) { P.open = false; P.cust = false; renderTools(); const pb = $('#yjPerBtn'); if (pb) pb.focus(); }
  });
})();
