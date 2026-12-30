/* Login panel, operators, admin panel, settings, backup, finance. */

/* ---------- login ---------- */
if (!sess) { const r = lsGet('erpRemember', null); if (r && r.k) { sess = r; saveSess(); } }
const sha = async s => { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); };
let loginMode = 'acct';
function showLogin() {
  const L = $('login'); if (!L.hidden && L.dataset.v == DV) return; L.hidden = false; L.dataset.v = DV;
  const ops = Object.values(D.ops).filter(o => o.active !== false).sort((a, b) => cmp(a.name, b.name));
  $('lgCo').textContent = SET().company || 'Store Inventory';
  $('lgWho').textContent = local ? 'This device' : nameOf(me); if (me) $('lgWho').dataset.nm = me;
  $('lgRole').textContent = { admin: 'Admin', staff: 'Staff', viewer: 'View only' }[acctRole] || '';
  $('lgOpsW').hidden = !ops.length; $('lgOp').innerHTML = ops.map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('');
  $('lgErr').textContent = ''; $('lgPin').value = '';
  wantNames([me]); fillNames();
  setTimeout(() => (loginMode === 'op' && ops.length ? $('lgPin') : $('lgGo')).focus(), 50);
}
function enter(s) { sess = { ...s, at: Date.now() }; saveSess(); if ($('lgRem').checked) lsSet('erpRemember', sess); else try { localStorage.removeItem('erpRemember'); } catch (e) {}
  $('login').hidden = true; document.body.classList.remove('locked'); lastAct = Date.now(); refresh(); toast(`Welcome, ${s.k === 'op' ? D.ops[s.id].name : nameOf(me)}`); }
$('lgGo').onclick = () => { loginMode = 'acct'; enter({ k: 'acct' }); logIt('Signed in'); };
$('lgForm').onsubmit = async e => {
  e.preventDefault(); if (window.cfLogout) return window.cfLogout(); // sign-in is on the server (name + PIN); the old in-browser PIN check is not used
  const op = D.ops[$('lgOp').value], pin = $('lgPin').value.trim(); $('lgErr').textContent = '';
  if (!op) return; const tries = lsGet('erpTries', { n: 0, t: 0 });
  if (tries.n >= 5 && Date.now() - tries.t < 60000) return $('lgErr').textContent = 'Too many wrong PINs. Wait one minute.';
  if (await sha(op.salt + ':' + pin) !== op.pin) { lsSet('erpTries', { n: tries.n + 1, t: Date.now() }); return $('lgErr').textContent = 'Wrong PIN.'; }
  lsSet('erpTries', { n: 0, t: 0 }); loginMode = 'op'; enter({ k: 'op', id: op.id });
  try { await put('ops', op.id, { ...strip(op), lastIn: Date.now() }); } catch (x) {} logIt('Operator signed in');
};
function lockNow() { if (window.cfLogout) return window.cfLogout(); if (!ready) return; sess = null; saveSess(); try { localStorage.removeItem('erpRemember'); } catch (e) {} document.querySelectorAll('dialog[open]').forEach(d => d.close()); refresh(); }
$('lockBtn').onclick = lockNow; $('outBtn').onclick = lockNow; /* P11 */
// Auto sign-out after N minutes without use (Settings). Any click, key, scroll or touch is use. The last use is shared
// by all tabs of this device and kept when the browser closes, so reopening after N minutes also asks to sign in.
let lastAct = Date.now(), actSaved = 0;
const saveAct = () => { if (lastAct - actSaved > 5000) { actSaved = lastAct; try { localStorage.setItem('erpLastAct', String(lastAct)); } catch (e) {} } };
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => addEventListener(ev, () => { lastAct = Date.now(); saveAct(); }, { capture: true, passive: true }));
HOOKS.push(() => { if (booting) return; /* only once the settings are loaded */ const m = idleLimit(); try { if (localStorage.getItem('erpIdle') !== String(m)) localStorage.setItem('erpIdle', String(m)); } catch (e) {} });
// minutes before the auto sign-out: never under 1 hour, 0 = off (same rule as cf-shim.js, which is not loaded without the server)
function idleLimit() { const v = SET().idle; return window.cfIdleMin ? window.cfIdleMin(v) : Math.max(0, +v || 0) && Math.max(60, +v); }
let idleDone = false;
function idleCheck() {
  const m = idleLimit(); if (!m || !ready || idleDone) return;
  let la = lastAct; try { la = Math.max(la, +localStorage.getItem('erpLastAct') || 0); } catch (e) {} // used in another tab
  if (Date.now() - la <= m * 60000) return;
  idleDone = true; if (window.cfIdleOut) window.cfIdleOut(m); else { lockNow(); toast('Locked after ' + (window.cfIdleText ? window.cfIdleText(m) : m + ' minutes') + ' without use.'); idleDone = false; }
}
setInterval(idleCheck, 10000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) idleCheck(); }); // back from another app or sleep: check at once

/* ---------- admin panel ---------- */
const roleInfo = {}; let roleAt = 0, pickId = null, setDirty = false, facFor = null;
const RN = { admin: 'Admin', staff: 'Staff', viewer: 'Viewer' };
async function loadRoles(ids) {
  if (!userCap || local || !ids.length || Date.now() - roleAt < 20000) return; roleAt = Date.now();
  try { const ps = await userCap.profiles(ids.slice(0, 31), { roles: true }); ids.slice(0, 31).forEach(i => { roleInfo[i] = ps[i] ? ps[i].roles : null; if (ps[i]) PROF[i] = ps[i]; }); } catch (e) {}
  if (tab === 'admin') renderTab();
}
const RANK = ['viewer', 'contributor', 'editor', 'manager', 'owner'];
function accBadge(id, want) {
  if (local) return '<span class="acc">This device</span>';
  if (id === me) return `<span class="acc acc-ok">${owner ? 'Owner' : 'Editor'} ✓</span>`;
  if (!(id in roleInfo)) return '<span class="acc">Checking…</span>';
  const r = roleInfo[id]; if (r == null) return '<span class="acc">Unknown</span>';
  const top = [...RANK].reverse().find(x => r.includes(x)); if (!top) return '<span class="acc acc-no">Not shared yet</span>';
  const need = { admin: 'editor', staff: 'contributor', viewer: 'viewer' }[want] || 'contributor', ok = RANK.indexOf(top) >= RANK.indexOf(need);
  const label = { owner: 'Owner', manager: 'Owner', editor: 'Editor', contributor: 'Contributor', viewer: 'Viewer' }[top];
  return `<span class="acc ${ok ? 'acc-ok' : 'acc-warn'}">${label}${ok ? ' ✓' : ' · give ' + need[0].toUpperCase() + need.slice(1)}</span>`;
}
const permTxt = r => r.role === 'admin' ? '<span class="note">Everything</span>' : r.role === 'viewer' ? '<span class="note">Look only</span>' : PERMS.filter(([k]) => Object.assign({ export: true }, r.perms || {})[k]).map(([, l]) => l.split(' ')[0]).join(', ') || '<span class="note">Entry only</span>';
const facTxt = r => r.role === 'staff' ? esc((r.facs && r.facs.length) ? r.facs.join(', ') : 'All') : '<span class="note">All</span>';
let admSeg = 'ops';
VIEWS.admin = () => {
  if (!admin) return;
  { const sub = location.hash.split('/')[1]; admSeg = ADM_SEGS.includes(sub) ? sub : 'ops'; } /* B36/B49: the sub-tab is in the link (#admin/set); Admin opens on Users */
  $('admSeg').innerHTML = [['ops', 'Users & PIN'], ['co', '🏢 Company access'], ['roles', '🛡 Roles & rights'], ['chk', '✓ Check access'], ['set', 'Settings'], ['act', 'Activity log'], ['data', 'Backup & data']].map(([k, l]) => `<button data-seg="${k}" class="${admSeg === k ? 'on' : ''}">${l}</button>`).join('');
  document.querySelectorAll('#v-admin [data-pane]').forEach(p => p.hidden = p.dataset.pane !== admSeg);
  const team = Object.values(D.team), pend = Object.keys(D.seen).filter(i => !D.team[i]), ops = Object.values(D.ops).filter(o => !o.removed); // removed users stay in the data (their names on old entries), not in the list
  const use = {}; V.txns.forEach(t => { const k = t.op || t.by || ''; const o = use[k] = use[k] || { n: 0, last: 0 }; o.n++; o.last = Math.max(o.last, t.editedAt || t.at || 0); });
  if (!userCap || !D.team || true) { const act = ops.filter(o => o.active !== false), by = {}; act.forEach(o => { const k = o.role || 'staff'; by[k] = (by[k] || 0) + 1; });
    $('admSub').innerHTML = `<div class="kpi card"><div><small>USERS</small><b>${num(act.length)}</b><span>${num(ops.length - act.length)} paused</span></div></div>
    <div class="kpi card c-ind"><div><small>SUPER ADMIN · ADMIN</small><b>${num(by.super || 0)} · ${num(by.admin || 0)}</b><span>${by.super ? 'Super Admin manages roles' : 'No Super Admin yet'}</span></div></div>
    <div class="kpi card c-org"><div><small>ROLES</small><b>${num(2 + 2 + Object.keys(D.roles || {}).filter(k => !ROLE_FIX[k]).length)}</b><span>Super Admin, Admin, Staff, View only${Object.keys(D.roles || {}).filter(k => !ROLE_FIX[k]).length ? ' + your own' : ''}</span></div></div>
    <div class="kpi card c-amb"><div><small>OTHER ROLES</small><b>${num(act.length - (by.super || 0) - (by.admin || 0))}</b><span>users with limited rights</span></div></div>`; }
  else $('admSub').innerHTML = `<div class="kpi card"><div><small>TEAM USERS</small><b>${num(team.length)}</b><span>${team.length ? 'Only listed people can use the app' : 'List empty: only the owner can use the app'}</span></div></div>
    <div class="kpi card c-ind"><div><small>ADMINS · STAFF · VIEWERS</small><b>${team.filter(t => t.role === 'admin').length} · ${team.filter(t => t.role === 'staff').length} · ${team.filter(t => t.role === 'viewer').length}</b><span>${team.filter(t => t.active === false).length} paused</span></div></div>
    <div class="kpi card c-org"><div><small>OPERATORS</small><b>${num(ops.filter(o => o.active !== false).length)}</b><span>PIN logins on shared devices</span></div></div>
    <div class="kpi card c-amb"><div><small>ACCESS REQUESTS</small><b>${num(pend.length)}</b><span>Waiting for approval</span></div></div>`;
  if (admSeg === 'users') {
    const rows = team.map(t => ({ ...t, n: (use[t.id] || {}).n || 0, last: (use[t.id] || {}).last || 0 }));
    if (me && !D.team[me]) rows.unshift({ id: me, role: 'admin', active: true, self: true, n: (use[me] || {}).n || 0, last: (use[me] || {}).last || 0 });
    $('uSearch').disabled = !userCap || local; $('uSearch').placeholder = userCap && !local ? 'Type the person\'s full email address…' : 'Adding users needs the server';
    table('tUsers', [
      { l: 'User', h: r => personCell(r.id) },
      { l: 'Role', h: r => r.self || r.id === me ? `<b>${RN[r.role] || 'Admin'}</b>` : `<select data-role="${esc(r.id)}" aria-label="Role">${Object.entries(RN).map(([k, v]) => `<option value="${k}"${r.role === k ? ' selected' : ''}>${v}</option>`).join('')}</select>` },
      { l: 'Facilities · permissions', h: r => r.self || r.id === me ? '<span class="note">All · everything</span>' : `${facTxt(r)} · ${permTxt(r)} ${r.role === 'staff' ? `<button class="xs" data-facu="team|${esc(r.id)}">Change</button>` : ''}` },
      { l: 'Status', h: r => r.self || r.id === me ? '<span class="st st-ok">Active</span>' : `<button data-tog="team|${esc(r.id)}" class="st ${r.active === false ? 'st-out' : 'st-ok'}" style="border:0;min-height:30px">${r.active === false ? 'Paused' : 'Active'}</button>` },
      { l: 'Access (Share)', h: r => accBadge(r.id, r.role) },
      { l: 'Entries', n: 1, h: r => num(r.n) },
      { l: 'Last activity', h: r => r.last ? `${esc(fD(ymd(new Date(r.last))))}<small class="small">${esc(fT(r.last))}</small>` : '<span class="note">—</span>' },
      { l: '', h: r => r.self || r.id === me ? '' : `<button class="b-red xs" data-rmu="team|${esc(r.id)}">Remove</button>` }
    ], rows, { empty: 'No users yet.' });
    $('uReq').innerHTML = pend.length ? `<div class="req"><h3>Access requests</h3><p class="note">These people opened the app but are not on your list yet.</p><table><tbody>${pend.map(id => `<tr><td>${personCell(id)}</td><td class="n">${esc(fD(ymd(new Date(D.seen[id].at || 0))))}</td><td><div class="acts"><button class="b-ind" data-appr="${esc(id)}" data-r="staff">Approve as Staff</button><button data-appr="${esc(id)}" data-r="admin">As Admin</button><button data-appr="${esc(id)}" data-r="viewer">As Viewer</button><button class="b-red" data-dis="${esc(id)}">Dismiss</button></div></td></tr>`).join('')}</tbody></table></div>` : '';
    loadRoles(rows.map(r => r.id).filter(i => i !== me).concat(pend));
  }
  if (admSeg === 'ops') { $('uCoF').innerHTML = uCoOpts($('uCoF').value); } /* Admin company access: search and filters above the list */
  const shown = admSeg === 'ops' ? ops.filter(uMatch) : ops;
  if (admSeg === 'ops') $('uCnt').textContent = shown.length === ops.length ? `${num(ops.length)} ${ops.length === 1 ? 'user' : 'users'}` : `${num(shown.length)} of ${num(ops.length)} users`;
  if (admSeg === 'ops') table('tOpsU', [
    { l: 'Operator', h: r => `<div class="it"><span class="av op">${esc(String(r.name).slice(0, 1).toUpperCase())}</span><div><b>${esc(r.name)}</b><small>${r.phone ? esc(r.phone) : ''}</small>${r.oldPin ? '<small class="note">Old PIN format: will be upgraded at next sign-in</small>' : ''}</div></div>` },
    { l: 'Role', h: r => roleSel(r) },
    { l: 'Facilities · rights', h: r => ['admin', 'super'].includes(r.role) ? '<span class="note">All · everything</span>' : `<div>${facTxt({ ...r, role: 'staff' })}</div><div><button class="lnk" data-ckop="${esc(r.id)}">${esc(rightsTxt(r))}</button> <button class="xs" data-facu="ops|${esc(r.id)}">Facilities</button></div>` }, /* facilities and rights on their own lines: no dangling ' · ' */
    { l: 'Companies', h: r => coCell(r) },
    { l: 'Status', h: r => admLock(r) ? `<span class="st ${r.active === false ? 'st-out' : 'st-ok'}">${r.active === false ? 'Paused' : 'Active'}</span>` : `<button data-tog="ops|${esc(r.id)}" class="st ${r.active === false ? 'st-out' : 'st-ok'}" style="border:0;min-height:30px" title="${r.active === false ? 'Press to turn this user back on' : 'Press to pause this user'}">${r.active === false ? 'Paused' : 'Active'}</button>` }, /* c1.5: an Admin cannot change another Admin / Super Admin: no buttons the server refuses */
    { l: 'Entries', n: 1, h: r => num((use[r.id] || {}).n || 0) },
    { l: 'Last sign-in', h: r => r.lastIn ? esc(fDT(r.lastIn)) : '<span class="note">Never</span>' },
    { l: '', h: r => admLock(r) ? '<span class="note">Only a Super Admin can change this user</span>' : `<div class="acts"><button class="xs" data-opin="${esc(r.id)}">Reset PIN</button>${opSelf(r) ? '<span class="note">(you)</span>' : `<button class="xs" data-sout="${esc(r.id)}" title="Ends this user's sign-in on every phone and PC">Sign out everywhere</button>`}${opSelf(r) || lastSuper(r) ? '' : `<button class="b-red xs" data-rmu="ops|${esc(r.id)}">Remove</button>`}</div>` } /* N54: no Remove on your own row or the only Super Admin */
  ], shown.sort((a, b) => cmp(a.name, b.name)), { empty: ops.length ? 'No user matches the search or the filters.' : 'No operators yet. Add one for each person who shares a counter or warehouse device.' });
  if (admSeg === 'co') drawCoM();
  if (admSeg === 'roles') drawRoles();
  if (admSeg === 'chk') drawCheck();
  if (admSeg === 'set') drawLogoSet();
  if (admSeg === 'set' && !setDirty) { const s = SET(); Object.entries(SETF).forEach(([el, [k, d]]) => { const x = $(el); if (x.type === 'checkbox') x.checked = s[k] != null ? !!s[k] : d; else x.value = k === 'idle' ? idleLimit() : s[k] ?? d; }); }
  if (admSeg === 'act') {
    const act = [];
    V.txns.forEach(t => { const q = (t.lines || []).reduce((a, l) => a + Math.abs(+l.qty || 0), 0), w = TYPE[t.type].n.toLowerCase();
      act.push({ at: t.at || 0, by: t.by, op: t.op, act: `Created ${w} ${t.no || ''}${t.party ? ' · ' + t.party : ''}`, q, tid: t.id });
      if (t.editedAt) act.push({ at: t.editedAt, by: t.editedBy, act: `Edited ${w} ${t.no || ''}`, q, tid: t.id });
      if (t.approvedAt) act.push({ at: t.approvedAt, by: t.approvedBy, act: `Approved ${w} ${t.no || ''}`, q, tid: t.id });
      if (t.cancelledAt) act.push({ at: t.cancelledAt, by: t.cancelledBy, act: `Cancelled ${w} ${t.no || ''}: ${t.cancelReason || ''}`, q, tid: t.id }); });
    if (window.cfLoadLogs && !actLogsAsked) { actLogsAsked = true; window.cfLoadLogs().catch(() => { actLogsAsked = false; }); } // P51
    Object.values(D.log).forEach(l => { if (/^(Edited|Approved|Cancelled|Rejected) /.test(l.act)) return; act.push({ at: l.at || 0, by: l.by, op: l.op, act: l.act, q: l.qty }); });
    act.forEach(a => { if (!a.op && /^op:/.test(a.by || '')) a.op = a.by.slice(3); }); /* B48: an edit by a PIN user shows that user's name like the rest */
    const emNm = u => /@/.test(u) ? 'Owner (email sign-in)' : null; /* B47: no email addresses in the list */
    const key = a => a.op ? 'op:' + a.op : a.by || '', users = [...new Set(act.map(key).filter(Boolean))], au = $('actUser').value;
    $('actUser').innerHTML = '<option value="">All users</option>' + users.map(u => `<option value="${esc(u)}"${u === au ? ' selected' : ''}${u.startsWith('op:') || emNm(u) ? '' : ` data-nm="${esc(u)}"`}>${u.startsWith('op:') ? esc((D.ops[u.slice(3)] || { name: 'Removed user' }).name) : emNm(u) || '…'}</option>`).join('');
    table('tAct', [
      { l: 'When', h: r => `<b>${esc(fD(ymd(new Date(r.at))))}</b><small class="small">${esc(fT(r.at))}</small>` },
      { l: 'User', h: r => r.op && D.ops[r.op] ? esc(D.ops[r.op].name) : r.op ? 'Removed user' : emNm(r.by || '') ? emNm(r.by) : r.by ? `<span data-nm="${esc(r.by)}">…</span>` : '<span class="note">—</span>' },
      { l: 'Action', h: r => r.tid && D.txns[r.tid] ? `<button class="chip ch-in" data-view="${esc(r.tid)}">${esc(r.act)}</button>` : esc(r.act) },
      { l: 'Pcs', n: 1, show: act.some(a => (!au || key(a) === au) && a.q), h: r => r.q ? num(r.q) : '' } /* hidden when no row has pieces */
    ], act.filter(a => !au || key(a) === au).sort((a, b) => b.at - a.at), { empty: 'No activity yet.' });
  }
  if (admSeg === 'data') { const n = COLS_ADMIN.reduce((a, c) => a + Object.keys(D[c] || {}).length, 0); $('dataUse').innerHTML = `<b>${num(n)}</b> records stored in the online database (bill photos not counted). There is no small record limit here; download a backup now and then.`; }
};
const ADM_SEGS = ['ops', 'co', 'roles', 'chk', 'set', 'act', 'data'];
const admGo = s => { admSeg = s; history.replaceState(null, '', '#admin' + (s === 'ops' ? '' : '/' + s)); if (typeof setTitle === 'function') setTitle(); /* c3.5: replaceState fires no hashchange, the tab title stayed on the first sub-page */ };
$('admSeg').onclick = e => { const b = e.target.closest('[data-seg]'); if (b) { admGo(b.dataset.seg); renderTab(); } };
$('actUser').onchange = renderTab;

/* settings */
// Stock options (facilities, low stock, valuation, prefixes, approval, lock date, back-date) live in Stock → ⚙ (openStockSet below).
const SETF = { sCo: ['company', ''], sGstin: ['gstin', ''], sAddr: ['addr', ''], sState: ['state', ''], sGst: ['gst', 5], sIncl: ['incl', true], sIdle: ['idle', 0], sSlab: ['gstSlab', true], sGstLim: ['gstLim', 2500], sInclBuy: ['inclBuy', false] };
Object.keys(SETF).forEach(i => $(i).addEventListener('input', () => setDirty = true));
$('setForm').onsubmit = async e => {
  e.preventDefault(); $('sErr').textContent = '';
  const data = { ...SET() };
  Object.entries(SETF).forEach(([el, [k]]) => { const x = $(el); data[k] = x.type === 'checkbox' ? x.checked : x.type === 'number' ? (x.value === '' ? null : +x.value) : x.value.trim(); });
  delete data.id;
  /* B42/B43: wrong values are stopped before saving */
  data.gstin = String(data.gstin || '').toUpperCase().replace(/\s+/g, '');
  if (data.gstin && !gstinOk(data.gstin)) return $('sErr').textContent = 'The GSTIN is not valid (15 characters, the last one is a check digit). Check it.';
  if (data.gstin && data.state && GST_ST[data.state] && data.gstin.slice(0, 2) !== GST_ST[data.state]) return $('sErr').textContent = `This GSTIN is for state code ${data.gstin.slice(0, 2)}, but ${data.state} is ${GST_ST[data.state]}.`;
  if (!stateOk(data.state)) return $('sErr').textContent = 'Choose the state from the list.';
  if (data.gst != null && !(data.gst >= 0 && data.gst <= 40)) return $('sErr').textContent = 'Default GST % must be between 0 and 40.';
  if (data.idle != null && !(Number.isInteger(data.idle) && (data.idle === 0 || (data.idle >= 60 && data.idle <= 1440)))) return $('sErr').textContent = 'Auto sign-out must be 0 (off) or whole minutes from 60 (1 hour) to 1440.';
  if (data.gstLim != null && !(data.gstLim > 0)) return $('sErr').textContent = 'The GST price limit must be more than 0 (leave it empty for 2500).'; /* b4.24: 0 was saved but worked as 2500 */
  try { await put('settings', 'main', data); setDirty = false; logIt('Changed company settings'); toast('Settings saved'); } catch (x) { $('sErr').textContent = failMsg(x); }
};

/* company logo: resized in the browser, saved in settings/brand */
function drawLogoSet() { const lg = (D.settings.brand || {}).logo || ''; $('sLogoP').hidden = !lg; if (lg) $('sLogoP').src = lg; $('sLogoX').hidden = !lg; }
$('sLogo').onchange = async () => { const f = $('sLogo').files[0]; $('sLogo').value = ''; if (!f) return;
  try {
    const u = URL.createObjectURL(f); const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('image')); }; i.src = u; }); /* the picture URL is freed once it has loaded */
    const sc = Math.min(1, 640 / Math.max(img.naturalWidth || 640, img.naturalHeight || 640)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round((img.naturalWidth || 640) * sc)); c.height = Math.max(1, Math.round((img.naturalHeight || 640) * sc));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let logo = c.toDataURL('image/png'); if (logo.length > 400000) logo = c.toDataURL('image/jpeg', 0.9);
    await put('settings', 'brand', { ...strip(D.settings.brand || {}), logo, at: Date.now() }); logIt('Changed the company logo'); toast('Logo saved'); drawLogoSet();
  } catch (x) { toast(x && x.code ? failMsg(x) : 'Could not read this image.'); } };
$('sLogoX').onclick = async () => { try { await put('settings', 'brand', { ...strip(D.settings.brand || {}), logo: '', at: Date.now() }); toast('Logo removed'); drawLogoSet(); } catch (x) { toast(failMsg(x)); } };

/* add user */
async function doSearch() { if (!userCap) return; const q = $('uSearch').value.trim(); let hits = []; try { hits = (await userCap.search(q)).filter(h => !D.team[h.id] && h.id !== me); } catch (e) {}
  hits.forEach(h => PROF[h.id] = h);
  $('uHits').innerHTML = hits.length ? hits.map(h => `<button type="button" data-hit="${esc(h.id)}">${personCell(h.id)}</button>`).join('') : `<p class="note" style="padding:10px 12px">${q ? 'Type the full email address, e.g. name@gmail.com. People who already signed in once also appear under Access requests.' : 'Type an email address.'}</p>`;
  $('uHits').classList.add('on'); fillNames(); }
$('uSearch').addEventListener('input', doSearch); $('uSearch').addEventListener('focus', doSearch);
$('uSearch').addEventListener('blur', () => setTimeout(() => $('uHits').classList.remove('on'), 200));
$('uHits').addEventListener('mousedown', e => e.preventDefault());
$('uHits').onclick = e => { const b = e.target.closest('[data-hit]'); if (!b) return; pickId = b.dataset.hit; $('uHits').classList.remove('on'); $('uSearch').value = ''; drawPick(); };
const facChecks = (sel, name) => facAll().length ? `<div class="flist">${facAll().map(f => `<label><input type="checkbox" name="${name}" value="${esc(f)}"${sel.includes(f) ? ' checked' : ''}> ${esc(f)}</label>`).join('')}</div>` : '<p class="note">No facilities yet (add them in Settings).</p>';
const permChecks = (perms, name) => `<div class="flist">${PERMS.map(([k, l]) => `<label><input type="checkbox" name="${name}" value="${k}"${Object.assign({ export: true }, perms || {})[k] ? ' checked' : ''}> ${esc(l)}</label>`).join('')}</div>`;
function drawPick() {
  $('uPick').hidden = !pickId; if (!pickId) return;
  $('uPick').innerHTML = `${personCell(pickId)}<div class="prow"><label>Role<select id="pkRole"><option value="staff">Staff: entries, no buy prices</option><option value="admin">Admin: everything, sees buy price and value</option><option value="viewer">Viewer: can only look</option></select></label></div>
    <div><label>Staff can work in (none ticked = all facilities)</label>${facChecks([], 'pkFac')}</div><div><label>Staff can also</label>${permChecks({}, 'pkPerm')}</div>
    <div class="foot"><button type="button" id="pkCancel">Cancel</button><button type="button" class="b-ind" id="pkAdd">Add user</button></div>`;
  fillNames();
}
const perms = (root, name) => Object.fromEntries(PERMS.map(([k]) => [k, !!root.querySelector(`input[name=${name}][value=${k}]:checked`)]));
$('uPick').addEventListener('click', async e => {
  if (e.target.id === 'pkCancel' || e.target.id === 'pkDone') { pickId = null; drawPick(); return; }
  if (e.target.id !== 'pkAdd') return;
  const r = $('pkRole').value, facs = [...$('uPick').querySelectorAll('input[name=pkFac]:checked')].map(i => i.value);
  try { await put('team', pickId, { role: r, facs: r === 'staff' ? facs : [], perms: perms($('uPick'), 'pkPerm'), active: true, added: Date.now(), addedBy: me, cos: ['chat', 'tasks'] }); /* new users: Chat and Tasks only, by default */
    if (D.seen[pickId]) await del('seen', pickId).catch(() => {});
    logIt(`Added a user as ${RN[r]}`); const need = { admin: 'Editor', staff: 'Contributor', viewer: 'Viewer' }[r];
    $('uPick').innerHTML = `${personCell(pickId)}<p><b>Added as ${RN[r]}.</b> Step 2: make sure this email is allowed in Cloudflare Access (Zero Trust → Access → Applications → this ERP → Policy). Then they open the ERP link and sign in with it.</p><div class="foot"><button type="button" class="b-ind" id="pkDone">Done</button></div>`;
    fillNames(); roleAt = 0;
  } catch (x) { toast(failMsg(x)); }
});
const colOf = s => { const [c, id] = s.split('|'); return [c, id, D[c][id]]; };
document.addEventListener('change', async e => {
  const s = e.target.closest('[data-role],[data-orole]'); if (!s) return; const col = s.dataset.role ? 'team' : 'ops', t = D[col][s.dataset.role || s.dataset.orole];
  const v = s.value, was = t.role || 'staff';
  if (col === 'ops' && was === 'super' && v !== 'super' && Object.values(D.ops).filter(o => o.role === 'super' && o.active !== false).length < 2) { s.value = was; return toast('Keep at least one Super Admin. Make someone else Super Admin first.'); }
  /* b4.4: your own role: never leave the app without an Admin, and ask first */
  if (col === 'ops' && opSelf(t) && ['admin', 'super'].includes(was) && !['admin', 'super'].includes(v)) {
    if (!Object.values(D.ops).some(o => o.id !== t.id && ['admin', 'super'].includes(o.role) && o.active !== false && !o.removed)) { s.value = was; return toast('You are the only Admin. Make someone else Admin first.'); }
    if (!(await confirm2(`Change your own role to ${roleName(v)}?`, 'You will lose the Admin Panel and cannot change this back yourself.', 'Yes, change'))) { s.value = was; return; } }
  const up = col === 'ops' && ['admin', 'super'].includes(v) && !['admin', 'super'].includes(was); /* b4.10: a 4-digit staff PIN must not stay on an Admin */
  if (col === 'ops' && ['admin', 'super'].includes(v) && !(await confirm2(`Make ${t.name} ${roleName(v)}?`, (v === 'super' ? 'A Super Admin can do everything, including changing roles and other Admins.' : 'An Admin can do everything except change roles and other Admins.') + (up ? ' Next you set a new PIN of 6 to 8 digits for them.' : ''), 'Yes'))) { s.value = was; return; }
  if (up) { s.value = was; return openOp(t.id, v); } // the role is saved together with the new PIN
  try { await put(col, t.id, { ...strip(t), role: v, facs: ['admin', 'super'].includes(v) ? [] : t.facs || [] }); logIt(`Changed ${col === 'ops' ? 'user ' + t.name : 'a user'}'s role to ${roleName(v)}`); toast('Role updated'); } catch (x) { s.value = was; toast(x && /Super Admin/.test(x.message || '') ? x.message : failMsg(x)); }
});
document.addEventListener('click', async e => {
  const tg = e.target.closest('[data-tog]'); if (tg) { if (tg.disabled) return; /* busy: a double tap wrote the log twice */ const [c, , t] = colOf(tg.dataset.tog); const on = t.active === false;
    if (!on && c === 'ops' && opSelf(t)) return toast('You cannot pause your own account.'); /* b4.4 */
    tg.disabled = true;
    try { if (await saveUserOwner(c, t, { ...strip(t), active: on })) { logIt(on ? 'Turned a user back on' : 'Paused a user'); toast(on ? 'Active again' : 'Paused'); } } catch (x) { toast(failMsg(x)); } finally { tg.disabled = false; } return; }
  const so = e.target.closest('[data-sout]'); if (so) { const t = D.ops[so.dataset.sout]; if (!t || !(await confirm2('Sign ' + t.name + ' out everywhere?', 'Every phone and PC where ' + t.name + ' is signed in must sign in again with name and PIN. Use this if a phone is lost or a PIN may be known to someone else.', 'Sign out everywhere'))) return;
    try { await put('ops', t.id, { ...strip(t), sv: (+t.sv || 0) + 1 }); logIt('Signed out ' + t.name + ' everywhere'); toast(t.name + ' is signed out on all devices'); } catch (x) { toast(failMsg(x)); } return; }
  const rm = e.target.closest('[data-rmu]'); if (rm) { const [c, id, t] = colOf(rm.dataset.rmu); if (!(await confirm2('Remove ' + (t && t.name || 'this user') + '?', /* names the person (was a generic "this user") */ 'They will no longer be able to sign in. Their name stays on their past entries.', 'Remove'))) return;
    // kept as a removed, paused user: old entries still show who made them
    try { if (c === 'ops') { if (!(await saveUserOwner(c, t, { ...strip(t), active: false, removed: Date.now(), sv: (+t.sv || 0) + 1 }))) return; } else await del(c, id); logIt('Removed user ' + (t && t.name || '')); toast('Removed ' + (t && t.name || 'user')); } catch (x) { toast(failMsg(x)); } return; }
  const ap = e.target.closest('[data-appr]'); if (ap) { try { await put('team', ap.dataset.appr, { role: ap.dataset.r, facs: [], perms: {}, active: true, added: Date.now(), addedBy: me }); await del('seen', ap.dataset.appr).catch(() => {}); logIt(`Approved a user as ${RN[ap.dataset.r]}`); toast('Approved'); roleAt = 0; } catch (x) { toast(failMsg(x)); } return; }
  const ds = e.target.closest('[data-dis]'); if (ds) { try { await del('seen', ds.dataset.dis); toast('Request dismissed'); } catch (x) { toast(failMsg(x)); } return; }
  const fc = e.target.closest('[data-facu]'); if (fc) { facFor = fc.dataset.facu; const [c, id, t] = colOf(facFor); $('fWho').innerHTML = c === 'ops' ? esc(t.name) + ' (operator)' : `<span data-nm="${esc(id)}">…</span>`;
    $('fList').innerHTML = facChecks(t.facs || [], 'fFac'); $('fPerms').innerHTML = c === 'ops' ? `<p class="note">What they can do comes from their role: <b>${esc(roleName(t.role || 'staff'))}</b>. Change it in Admin Panel → Roles &amp; rights.</p>` : permChecks(t.perms, 'fPerm'); fillNames(); $('fDlg').showModal(); return; }
  const pin = e.target.closest('[data-opin]'); if (pin) openOp(pin.dataset.opin);
  const cu = e.target.closest('[data-cou]'); if (cu && admin) openCo(cu.dataset.cou);
});
$('fCancel').onclick = () => $('fDlg').close();
$('fForm').onsubmit = async e => { e.preventDefault(); const [c, , t] = colOf(facFor), facs = [...$('fList').querySelectorAll('input:checked')].map(i => i.value);
  try { await put(c, t.id, { ...strip(t), facs, ...(c === 'ops' ? {} : { perms: perms($('fDlg'), 'fPerm') }) }); logIt('Changed access for ' + (c === 'ops' ? t.name : 'a user')); $('fDlg').close(); toast('Access updated'); } catch (x) { toast(failMsg(x)); } };

/* operators */
let opFor = null, opRole = null, opBusy = false; // opRole: the Admin / Super Admin role that is saved with the new PIN (b4.10)
function openOp(id, toRole) { opFor = id || null; opRole = id && toRole || null; const o = id ? D.ops[id] : null; $('oTitle').textContent = o ? (opRole ? `New PIN for ${o.name} (${roleName(opRole)})` : 'Reset PIN for ' + o.name) : 'Add user'; $('oName').value = o ? o.name : ''; $('oName').disabled = !!o; $('oPhone').value = o ? o.phone || '' : ''; $('oRoleL').hidden = !!o; $('oRole').innerHTML = roleOpts('staff'); $('oRole').value = 'staff'; $('oPin').value = ''; $('oPin2').value = ''; $('oErr').textContent = ''; $('oCoW').hidden = !!o; $('oCoList').innerHTML = coChecks('oCo', [], false); oCoSync(); $('oDlg').showModal(); (o ? $('oPin') : $('oName')).focus(); }
$('opNew').onclick = () => openOp(null); $('oCancel').onclick = () => $('oDlg').close();
// T80: the PIN goes to its own route (admin only). The user's other fields go with it, as before.
// Owner decision (the admin chooses): a user who is the group admin of a group a group is paused or removed only with a new owner chosen for each such group.
// The server refuses the save (owner_needed) and lists the groups with their members; the admin picks, and the same save is sent again.
// Returns false when the admin gives up (nothing saved).
async function saveUserOwner(c, t, data) {
  try { await put(c, t.id, data); return true; }
  catch (x) {
    if (!x || x.serverCode !== 'owner_needed' || !x.groups || !x.groups.length) throw x;
    const picks = await pickGroupOwners(x.groups);
    if (!picks) return false;
    window.cfOwnerPicks = picks;
    try { await put(c, t.id, data); } finally { window.cfOwnerPicks = null; }
    return true;
  }
}
function pickGroupOwners(groups) {
  const dlg = $('ownDlg'), list = $('ownList'), go = $('ownGo');
  $('ownT').textContent = 'Choose a new group admin';
  $('ownNote').textContent = 'This user looks after the groups below. Choose a new group admin for each group from its members. The change is saved only when every group has one.';
  list.innerHTML = groups.map((g, i) => `<label class="ownrow" style="display:grid;gap:4px;margin:8px 0"><b data-noi18n>${esc(g.name || 'Group')}</b><select data-og="${i}" aria-label="New group admin of ${esc(g.name || 'Group')}" style="width:100%;min-height:40px"><option value="">Choose a member</option>${(g.members || []).map(m => `<option value="${esc(m.id)}">${esc(m.name || m.id)}</option>`).join('')}</select></label>`).join('');
  $('ownErr').textContent = ''; go.disabled = true;
  const sels = () => [...list.querySelectorAll('select[data-og]')];
  return new Promise(resolve => {
    const onChange = () => { go.disabled = sels().some(s => !s.value); };
    const finish = v => { list.removeEventListener('change', onChange); go.onclick = null; $('ownNo').onclick = null; dlg.oncancel = null; if (dlg.open) dlg.close(); resolve(v); };
    list.addEventListener('change', onChange);
    go.onclick = () => { if (sels().some(s => !s.value)) return; const picks = {}; sels().forEach(s => { picks[groups[+s.dataset.og].id] = s.value; }); finish(picks); };
    $('ownNo').onclick = () => finish(null);
    dlg.oncancel = e => { e.preventDefault(); finish(null); };
    dlg.showModal();
  });
}
async function opsPinSave(id, data, base) { // base: the saved time of the copy this was edited from (F12-005)
  const r = await fetch('/api/ops/pin', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, data, base }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j.error && j.error.message) || 'Could not save'), { code: j.error && j.error.code });
  return j;
}
$('oForm').onsubmit = async e => {
  e.preventDefault(); if (opBusy) return; /* b4.9: a double click made two users */ const name = $('oName').value.trim(), p = $('oPin').value.trim(), err = $('oErr');
  { const nb = nameBad(name); if (nb) return err.textContent = nb; if (name.length > 40) return err.textContent = 'Name is too long (max 40 characters).'; } if (!/^\d{4,8}$/.test(p)) return err.textContent = 'PIN must be 4 to 8 digits.'; { const lvl = opRole || (opFor && D.ops[opFor] && !D.ops[opFor].removed ? D.ops[opFor].role : $('oRole').value) || ''; if ((/^(admin|super)$/.test(lvl) || /^(admin|super)$/.test(((D.roles || {})[lvl] || {}).level || '')) && !/^\d{6,8}$/.test(p)) return err.textContent = 'Admin PIN must be 6 to 8 digits.'; } /* P8 */ if (p !== $('oPin2').value.trim()) return err.textContent = 'PINs do not match.';
  { const ph = $('oPhone').value.trim(); if (ph && !/^\+?[0-9][0-9 \-]{8,15}$/.test(ph)) return err.textContent = 'Enter a valid phone number (digits only, 10 digits for India).'; } /* B41 */
  const nmKey = x => String(x || '').trim().replace(/\s+/g, ' ').toLowerCase(); /* "Asha  Demo" and "asha demo" are one name (sign-in ignores case and outer spaces) */
  const twin = !opFor && Object.values(D.ops).find(o => nmKey(o.name) === nmKey(name));
  if (twin && !twin.removed) return err.textContent = 'A user with this name already exists.';
  // T80: the target is a local value: opFor (the dialog's) is not changed here, so a failed save and a retry use the same user
  const tgt = twin ? twin.id : opFor; // a removed user added again: the same record, so the old entries keep the name
  const h = p /* P8: the server checks the digits and makes the hash */, old = tgt ? D.ops[tgt] : null, toRole = old && !old.removed ? opRole : null;
  const sb = $('oForm').querySelector('button:not([type=button])'); opBusy = true; if (sb) sb.disabled = true;
  /* b4.15: a removed user added again starts clean: no old facility limits or extra rights */
  try { await opsPinSave(tgt || '', old ? { ...strip(old), pin: h, phone: $('oPhone').value.trim(), ...(toRole ? { role: toRole, facs: [] } : {}), ...(old.removed ? { active: true, removed: null, role: $('oRole').value || old.role, facs: [], perms: {}, cos: coPicked($('oDlg'), 'oCo') } : {}) } : { name, phone: $('oPhone').value.trim(), role: $('oRole').value, facs: [], perms: {}, active: true, pin: h, added: Date.now(), addedBy: me, cos: coPicked($('oDlg'), 'oCo') }, old && old._at); /* new users: Chat and Tasks, plus the companies ticked in the form */
    const readd = !!(old && old.removed); /* R283: a removed user added again is a new user, not a PIN change */
    logIt(toRole ? `Changed user ${old.name}'s role to ${roleName(toRole)} and set a new PIN` : old && !readd ? 'Reset PIN for operator ' + old.name : 'Added operator ' + name); $('oDlg').close(); toast(toRole ? 'Role updated. Tell them the new PIN.' : old && !readd ? 'PIN changed' : 'User added. They can now sign in with their name and PIN.'); if (window.cfNewLogs) window.cfNewLogs(); } catch (x) { err.textContent = x && /Super Admin/.test(x.message || '') ? x.message : failMsg(x); } finally { opBusy = false; if (sb) sb.disabled = false; }
};

/* ---------- company access: which companies each user may open (Users & PIN → Companies, and the Company access table) ----------
   Owner rules: one tick per company (EON, EDP, Yamuna Ji, Fabtex, Teaching, Elite Edition, Etnowear); Chat and Tasks are always on
   for everyone; Admin is its own switch (an Admin opens every company). The server checks the same list on every request. */
const isAdmRole = r => ['admin', 'super'].includes(r);
const coList = o => { if (!o) return []; const st = isAdmRole(o.role) ? new Set(CO_PICK) : coSet(o, (rightsFor(o) || { R: {} }).R); return CO_PICK.filter(c => st.has(c)); }; // the companies the user has now (the saved list, or what the role gave before lists came)
const coChip = c => `<span class="chip coc coc-${c}">${esc(CO_NAME[c])}</span>`;
function coCell(r) {
  const btn = admLock(r) ? '' : ` <button class="xs" data-cou="${esc(r.id)}" aria-label="Change company access of ${esc(r.name)}">Change</button>`;
  if (isAdmRole(r.role)) return `<div class="cocell"><span class="chip ch-in">★ All companies</span>${btn}</div>`;
  const l = coList(r);
  return `<div class="cocell">${l.length ? l.map(coChip).join('') : '<span class="chip st-low">No company</span>'}${btn}</div>`;
}
// tick boxes: one per company; Chat and Tasks are shown ticked and locked
const coChecks = (name, sel, dis) => `<div class="flist cogrid">${CO_PICK.map(c => `<label><input type="checkbox" name="${name}" value="${c}"${sel.includes(c) ? ' checked' : ''}${dis ? ' disabled' : ''}> ${esc(CO_NAME[c])}</label>`).join('')}${CO_ALWAYS.map(c => `<label class="colock" title="Always on for every user"><input type="checkbox" checked disabled aria-label="${esc(CO_NAME[c])}: always on for every user"> ${esc(CO_NAME[c])} <small>always on</small></label>`).join('')}</div>`;
const coPicked = (root, name) => [...CO_PICK.filter(c => { const i = root.querySelector(`input[name=${name}][value=${c}]`); return i && i.checked && !i.disabled; /* F12-004: a disabled box is not a pick */ }), ...CO_ALWAYS];
// F12-004: the companies a user has saved (not the Admin's full list): what the boxes start from when Admin is switched off.
const coSaved = o => { if (!o) return []; const st = coSet(o, (rightsFor(o) || { R: {} }).R); return CO_PICK.filter(c => st.has(c)); };
/* the list's search and filters */
const uCoOpts = cur => [['', 'All companies'], ...CO_PICK.map(c => [c, CO_NAME[c]]), ['_none', 'No company'], ['_adm', 'Admins']].map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(l)}</option>`).join('');
function uMatch(o) {
  const q = $('uQ').value.trim().toLowerCase(), c = $('uCoF').value, st = $('uStF').value;
  if (q && !(String(o.name || '').toLowerCase().includes(q) || String(o.phone || '').replace(/\D/g, '').includes(q.replace(/\D/g, '') || '\u0000') || roleName(o.role || 'staff').toLowerCase().includes(q))) return false;
  if (st && (st === 'on') !== (o.active !== false)) return false;
  if (c === '_adm') return isAdmRole(o.role);
  if (c === '_none') return !isAdmRole(o.role) && !coList(o).length;
  if (c) return coList(o).includes(c);
  return true;
}
['uQ', 'uCoF', 'uStF'].forEach(i => $(i).addEventListener(i === 'uQ' ? 'input' : 'change', () => { if (tab === 'admin') renderTab(); }));
function oCoSync() { const adm = isAdmRole($('oRole').value); $('oCoList').querySelectorAll('input[name=oCo]').forEach(i => { i.disabled = adm; }); $('oCoNote').textContent = adm ? 'An Admin can open every company.' : 'Tick the companies this user may open. Leave all empty for Chat and Tasks only.'; }
$('oRole').addEventListener('change', oCoSync);

/* one user's company access */
let coFor = null, coBusy = false, coKeep = [];
function openCo(id) {
  const o = D.ops[id]; if (!o || o.removed) return; if (admLock(o)) return toast('Only a Super Admin can change this user.');
  coFor = id; const adm = isAdmRole(o.role); coKeep = adm ? [] : coList(o); // Admin switched off: start from no company, the admin ticks what is wanted
  $('coTitle').textContent = 'Company access: ' + o.name;
  $('coWho').textContent = `${roleName(o.role || 'staff')} · ${o.active === false ? 'Paused' : 'Active'}`;
  $('coList').innerHTML = coChecks('coC', adm ? CO_PICK : coKeep, adm);
  $('coAll').disabled = $('coNone').disabled = adm;
  $('coAdm').checked = adm; $('coAdm').disabled = !isSuper;
  $('coAdmNote').textContent = !isSuper ? 'Only a Super Admin can switch Admin on or off.' : adm ? 'Switch off to choose single companies for this user. They lose the Admin Panel and become Staff.' : 'Warning: an Admin opens every company and the Admin Panel, sees buy prices and can change users. Give it only to people you fully trust.';
  { const rf = rightsFor(o); $('coChatNote').hidden = !(rf && !(rf.R.chat || '').includes('v')); }
  $('coErr').textContent = ''; $('coDlg').showModal();
}
$('coCancel').onclick = () => $('coDlg').close();
$('coAll').onclick = () => $('coList').querySelectorAll('input[name=coC]').forEach(i => { i.checked = true; });
$('coNone').onclick = () => $('coList').querySelectorAll('input[name=coC]').forEach(i => { i.checked = false; });
$('coAdm').onchange = () => { const on = $('coAdm').checked;
  // F12-004: switched on, the picks are the boxes as they were (all enabled). Switched off, the boxes start from the user's saved list,
  // never from the Admin's ticks (those are disabled and all ticked, and must not count).
  coKeep = on ? coPicked($('coDlg'), 'coC').filter(c => CO_PICK.includes(c)) : coSaved(D.ops[coFor]);
  $('coList').innerHTML = coChecks('coC', on ? CO_PICK : coKeep, on); $('coAll').disabled = $('coNone').disabled = on; };
$('coForm').onsubmit = async e => {
  e.preventDefault(); if (coBusy) return; const o = D.ops[coFor], err = $('coErr'); err.textContent = ''; if (!o) return $('coDlg').close();
  const wasAdm = isAdmRole(o.role), wantAdm = $('coAdm').checked, cos = coPicked($('coDlg'), 'coC'), picks = cos.filter(c => CO_PICK.includes(c));
  if (wantAdm && wasAdm) return $('coDlg').close(); // nothing to save: an Admin has every company
  if (wantAdm) { // Admin on: asked first, then the new 6 to 8 digit PIN (the role is saved with the PIN)
    if (!isSuper) return err.textContent = 'Only a Super Admin can make someone Admin.';
    if (!(await confirm2(`Make ${o.name} Admin?`, 'An Admin opens every company and the Admin Panel, sees buy prices and can change users. Next you set a new PIN of 6 to 8 digits for them.', 'Yes, make Admin'))) return;
    $('coDlg').close(); return openOp(o.id, 'admin');
  }
  if (wasAdm) { // Admin off: never the last Admin, and your own only after a clear question
    const others = Object.values(D.ops).filter(x => x.id !== o.id && isAdmRole(x.role) && x.active !== false && !x.removed);
    if (o.role === 'super' && !others.some(x => x.role === 'super')) return err.textContent = 'Keep at least one Super Admin. Make someone else Super Admin first.';
    if (!others.length) return err.textContent = (opSelf(o) ? 'You are the only Admin.' : 'This is the only Admin.') + ' Make someone else Admin first.';
    if (!(await confirm2(opSelf(o) ? 'Switch off your own Admin access?' : `Switch off Admin for ${o.name}?`, opSelf(o) ? 'You will lose the Admin Panel and cannot change this back yourself.' : `${o.name} becomes Staff and opens only the companies you ticked.`, 'Yes, switch off'))) return;
  }
  if (!picks.length && !(await confirm2(`Leave ${o.name} without a company?`, 'They will see only Chat and Tasks until you tick a company.', 'Yes, save'))) return;
  const sb = $('coForm').querySelector('button:not([type=button])'); coBusy = true; sb.disabled = true;
  try { await put('ops', o.id, { ...strip(o), cos, ...(wasAdm ? { role: 'staff' } : {}) }); delete coDraft[o.id]; $('coDlg').close(); toast(`Company access saved for ${o.name}`); if (window.cfNewLogs) window.cfNewLogs(); }
  catch (x) { err.textContent = failMsg(x); } finally { coBusy = false; sb.disabled = false; }
};

/* the Company access table: users down, companies across. Ticks are kept as a draft until "Save changes". */
const coDraft = {}; // user id → the ticked companies (only users whose ticks differ from what is saved)
const coNow = o => coDraft[o.id] || coList(o);
function coSetDraft(o, list) { const l = CO_PICK.filter(c => list.includes(c)); if (l.join('|') === coList(o).join('|')) delete coDraft[o.id]; else coDraft[o.id] = l; }
const coCan = o => !isAdmRole(o.role) && !admLock(o);
function coRows() { const q = $('coQ').value.trim().toLowerCase(), sh = $('coShow').value;
  return Object.values(D.ops).filter(o => !o.removed && (!q || String(o.name || '').toLowerCase().includes(q) || roleName(o.role || 'staff').toLowerCase().includes(q)) && (!sh || (sh === 'none' ? !isAdmRole(o.role) && !coNow(o).length : sh === 'chg' ? !!coDraft[o.id] : sh === 'off' ? o.active === false : o.active !== false))).sort((a, b) => cmp(a.name, b.name)); }
function drawCoM() {
  Object.keys(coDraft).forEach(id => { const o = D.ops[id]; if (!o || o.removed || !coCan(o)) delete coDraft[id]; else coSetDraft(o, coDraft[id]); }); // a draft that is now the saved state (or a user who is gone) is dropped
  const rows = coRows(), n = Object.keys(coDraft).length;
  $('tCoM').innerHTML = `<thead><tr><th>User</th>${CO_PICK.map(c => `<th class="c">${esc(CO_NAME[c])}<br><button class="xs" data-cocol="${c}" title="Tick or untick ${esc(CO_NAME[c])} for every user shown" aria-label="Tick or untick ${esc(CO_NAME[c])} for every user shown">all</button></th>`).join('')}${CO_ALWAYS.map(c => `<th class="c">${esc(CO_NAME[c])}</th>`).join('')}<th class="c">Admin</th><th class="c">Row</th></tr></thead><tbody>${rows.map(o => { const adm = isAdmRole(o.role), can = coCan(o), l = adm ? CO_PICK : coNow(o);
    return `<tr class="${coDraft[o.id] ? 'chg' : ''}${o.active === false ? ' off' : ''}" data-cor="${esc(o.id)}"><th scope="row"><button class="lnk" data-cou="${esc(o.id)}" title="Open company access of ${esc(o.name)}">${esc(o.name)}</button><small>${esc(roleName(o.role || 'staff'))}${o.active === false ? ' · paused' : ''}${coDraft[o.id] ? ' · <b class="conew">not saved</b>' : ''}</small></th>${CO_PICK.map(c => `<td class="c" data-l="${esc(CO_NAME[c])}"><input type="checkbox" data-com="${esc(o.id)}|${c}"${l.includes(c) ? ' checked' : ''}${can ? '' : ' disabled'} aria-label="${esc(CO_NAME[c])} for ${esc(o.name)}"></td>`).join('')}${CO_ALWAYS.map(c => `<td class="c lk" data-l="${esc(CO_NAME[c])}"><input type="checkbox" checked disabled aria-label="${esc(CO_NAME[c])} for ${esc(o.name)}: always on"></td>`).join('')}<td class="c" data-l="Admin">${adm ? '<span class="chip ch-in">★ Admin</span>' : '<span class="na">—</span>'}</td><td class="c" data-l="Row">${can ? `<button class="xs" data-corow="${esc(o.id)}" aria-label="Tick all or none for ${esc(o.name)}">all / none</button>` : '<span class="na">—</span>'}</td></tr>`; }).join('') || `<tr><td colspan="${CO_PICK.length + CO_ALWAYS.length + 3}" class="empty">No user matches.</td></tr>`}</tbody>`;
  $('coBar').hidden = !n; $('coBarN').textContent = n === 1 ? '1 user changed, not saved yet' : `${num(n)} users changed, not saved yet`;
}
['coQ', 'coShow'].forEach(i => $(i).addEventListener(i === 'coQ' ? 'input' : 'change', () => { if (tab === 'admin' && admSeg === 'co') drawCoM(); }));
$('tCoM').addEventListener('change', e => { const i = e.target.closest('[data-com]'); if (!i) return; const [id, c] = i.dataset.com.split('|'), o = D.ops[id]; if (!o || !coCan(o)) return;
  coSetDraft(o, i.checked ? [...coNow(o), c] : coNow(o).filter(x => x !== c)); const f = i.dataset.com; drawCoM(); const again = $('tCoM').querySelector(`[data-com="${CSS.escape(f)}"]`); if (again) again.focus(); });
$('tCoM').addEventListener('click', e => {
  const col = e.target.closest('[data-cocol]'), row = e.target.closest('[data-corow]'); if (!col && !row) return;
  if (col) { const c = col.dataset.cocol, us = coRows().filter(coCan); if (!us.length) return; const all = us.every(o => coNow(o).includes(c)); us.forEach(o => coSetDraft(o, all ? coNow(o).filter(x => x !== c) : [...coNow(o), c])); }
  if (row) { const o = D.ops[row.dataset.corow]; if (!o || !coCan(o)) return; coSetDraft(o, coNow(o).length === CO_PICK.length ? [] : CO_PICK); }
  drawCoM();
});
$('coDiscard').onclick = () => { Object.keys(coDraft).forEach(k => delete coDraft[k]); drawCoM(); toast('Changes discarded'); };
$('coSaveAll').onclick = async () => {
  if (coBusy) return; const ids = Object.keys(coDraft); if (!ids.length) return;
  if (!(await confirm2(ids.length === 1 ? `Save company access for ${D.ops[ids[0]].name}?` : `Save company access for ${ids.length} users?`, ids.map(id => `${D.ops[id].name}: ${coDraft[id].map(c => CO_NAME[c]).join(', ') || 'no company (Chat and Tasks only)'}`).join(' · ').slice(0, 600), 'Save'))) return;
  coBusy = true; $('coSaveAll').disabled = true; let ok = 0, bad = '';
  for (const id of ids) { const o = D.ops[id]; if (!o) continue; try { await put('ops', id, { ...strip(o), cos: [...coDraft[id], ...CO_ALWAYS] }); delete coDraft[id]; ok++; } catch (x) { bad = `${o.name}: ${failMsg(x)}`; break; } }
  coBusy = false; $('coSaveAll').disabled = false; if (window.cfNewLogs) window.cfNewLogs();
  toast(bad ? `Saved ${ok}. Stopped at ${bad}` : ok === 1 ? 'Company access saved for 1 user' : `Company access saved for ${ok} users`); if (tab === 'admin') renderTab();
};
// F20-014: typing in an open dialog (product, store, return, entry) counts as unsaved too; the flag clears when the dialogs are closed
let dlgTyped = false;
document.addEventListener('input', e => { if (e.target.closest && e.target.closest('dialog[open]')) dlgTyped = true; }, true);
document.addEventListener('close', e => { if (e.target.tagName === 'DIALOG' && !document.querySelector('dialog[open]')) dlgTyped = false; }, true);
addEventListener('beforeunload', e => { if (Object.keys(coDraft).length || (dlgTyped && document.querySelector('dialog[open]'))) { e.preventDefault(); e.returnValue = ''; } }); // unsaved ticks or typing: the browser asks before the page is left

/* ---------- roles and rights ---------- */
const ROLE_ICON = { super: '👑', admin: '★', staff: '👤', viewer: '👁' };
const ROLE_PRESETS = [
  ['Accountant', 'Purchases, vendor payments, money reports', { dashboard: 'v', overview: 'v', in: 'v', out: 'v', sret: 'v', pret: 'v', ledger: 'v', aging: 'v', catalog: 'v', so: 'v', po: 'vaed', reports: 'v', finance: 'vaed' }, true],
  ['Godown Manager', 'Stock in, out, transfers, damage, counts', { dashboard: 'v', scan: 'va', overview: 'v', in: 'vae', out: 'vae', sret: 'vae', pret: 'va', tr: 'vaed', dmg: 'vaed', adj: 'va', count: 'va', ledger: 'v', aging: 've', catalog: 'v', so: 'v', reports: 'v' }, false],
  ['E-commerce Incharge', 'Dispatch, returns, products and sales orders', { dashboard: 'v', scan: 'va', overview: 'v', out: 'vaed', sret: 'vae', ledger: 'v', aging: 'v', catalog: 'vae', so: 'vaed', reports: 'v' }, false]];
const customRoles = () => Object.entries(D.roles || {}).filter(([k]) => !ROLE_FIX[k]).sort((a, b) => cmp(a[1].name, b[1].name));
const allRoleIds = () => ['super', 'admin', 'staff', 'viewer', ...customRoles().map(([k]) => k)];
const roleUsers = id => Object.values(D.ops).filter(o => !o.removed && (o.role || 'staff') === id); /* b4.16: removed users are not counted */
// role choices this admin may give (only a Super Admin gives Admin / Super Admin)
const roleOpts = sel => allRoleIds().filter(k => isSuper || !['admin', 'super'].includes(k) || k === sel).map(k => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc((ROLE_ICON[k] || '◆') + ' ' + roleName(k))}</option>`).join('');
const roleSel = r => { const k = r.role || 'staff'; if (['admin', 'super'].includes(k) && !isSuper) return `<b>${esc(ROLE_ICON[k] + ' ' + roleName(k))}</b>`;
  return `<select data-orole="${esc(r.id)}" aria-label="Role">${roleOpts(D.roles[k] || ROLE_FIX[k] ? k : 'staff')}</select>${!D.roles[k] && !ROLE_FIX[k] ? '<small class="neg">Role was deleted: works as Staff</small>' : ''}`; };
const opSelf = r => !!(opNow() && sess && sess.id === r.id);
const admLock = r => !isSuper && ['admin', 'super'].includes(r.role) && !opSelf(r); // c1.5
const lastSuper = r => r.role === 'super' && Object.values(D.ops).filter(o => o.role === 'super' && o.active !== false && !o.removed).length <= 1;
function rightsTxt(o) { const rf = rightsFor(o); if (!rf) return 'Everything'; const R = withFree(rf.R, rf.write), n = SCR.filter(([k]) => (R[k] || '').includes('v')).length, w = SCR.filter(([k]) => /[aed]/.test(R[k] || '')).length;
  const ex = opExtra(o), yr = D.roles[(o && o.role) || 'staff']; return `${n} screens · can enter or change on ${w}${rf.X.money ? ' · ₹' : ''}${yr && yr.yj ? ` · Yamuna Ji: ${yjCount(yr.yj)} screens` : ''}${ex ? ' · extra: ' + ex : ''}`; } /* N48: says what the number is */
const opExtra = o => o && (o.role || 'staff') === 'staff' && o.perms ? [o.perms.edit ? 'edit entries' : '', o.perms.cancel ? 'cancel entries' : ''].filter(Boolean).join(', ') : '';
let rlSel = 'staff', rlDraft = null, rlBusy = false;
const rlCan = () => isSuper;
/* ---- company tabs of the role editor. EON and EDP have rights of their own (EDP = the one EDP Reporting right); Yamuna Ji has
   its own screen ticks saved as role.yj (js/yj-rights.js); no role.yj = never set: the role works in Yamuna Ji as before. ---- */
const RL_TABS = [['eon', 'EON'], ['edp', 'EDP'], ['yj', 'Yamuna Ji'], ['chat', 'Chat']];
const rlGroups = tab => [...new Set(SCR.map(x => x[2]))].filter(g => tab === 'edp' ? g === 'EDP' : tab === 'chat' ? g === 'Chat' : g !== 'EDP' && g !== 'Chat');
let rlTab = 'eon';
const yjLook = id => id === 'viewer'; // View only: looks, never changes (as in EON)
const yjCopy = y => ({ money: !!(y && y.money), s: { ...((y && y.s) || {}) } });
const yjCount = y => Object.keys(YJR.effective(y).s).length;
// how many of these users have the company (Company access gives it, the role only says what they may do inside)
const coHint = (users, c) => { const n = users.filter(o => isAdmRole(o.role) || coList(o).includes(c)).length;
  return `<p class="note rlco">${users.length ? `<b>${num(n)} of ${num(users.length)}</b> users of this role have the <b>${esc(CO_NAME[c])}</b> company.` : `No user has this role yet.`} ${esc('Who gets a company is set in Company access; these ticks say what they may do inside it.')}</p>`; };
// the Yamuna Ji table. y: ticks to show; ed: can be ticked; one: true = one user's access (Check access: marks, no buttons)
function yjTable(y, ed, one) {
  const eff = YJR.effective(y), raw = YJR.clean(y).s;
  const off = (x, a) => !y.money && (x.m === 'all' || (x.m === 'write' && a !== 'v'));
  const cell = (x, a) => { if (!x.a.includes(a)) return '<td class="c na">—</td>';
    if (one) return (eff.s[x.k] || '').includes(a) ? '<td class="c"><span class="ckok">✓</span></td>' : '<td class="c"><span class="ckno">✕</span></td>';
    return `<td class="c"><input type="checkbox" data-yk="${esc(x.k)}" data-ya="${a}"${!off(x, a) && (raw[x.k] || '').includes(a) ? ' checked' : ''}${ed && !off(x, a) ? '' : ' disabled'}${off(x, a) ? ' title="Needs See rates and amounts"' : ''} aria-label="${esc(((ACTS.find(z => z[0] === a) || [])[1] || a) + ' ' + x.l)}"></td>`; };
  const cols = ed ? 6 : 5;
  return `<div class="scroll" tabindex="0"><table class="rlm yjm"><thead><tr><th>Screen</th>${ACTS.map(([a, l]) => `<th class="c">${l}${ed && (a === 'v' || !yjLook(rlSel)) ? `<br><button class="xs" data-ycol="${a}" title="Tick all">all</button>` : ''}</th>`).join('')}${ed ? '<th class="c">Row</th>' : ''}</tr></thead><tbody>
  ${YJR.GROUPS.map(g => `<tr class="rlg"><td colspan="${ed ? 5 : cols}">${esc(g)}</td>${ed ? `<td class="c"><button class="xs" data-ygrp="${esc(g)}">all / none</button></td>` : ''}</tr>` + YJR.SCREENS.filter(x => x.g === g).map(x => `<tr class="${one && !eff.s[x.k] ? 'off' : ''}"><td>${esc(x.l)}${!y.money && x.m ? ` <small class="note">${x.m === 'all' ? 'needs rates & amounts' : 'view only without rates & amounts'}</small>` : ''}</td>${ACTS.map(([a]) => cell(x, a)).join('')}${ed ? `<td class="c"><button class="xs" data-yrow="${esc(x.k)}">all / none</button></td>` : ''}</tr>`).join('')).join('')}
  </tbody></table></div>`;
}
const YJ_ADMIN_ONLY = 'Always only for Admin / Super Admin: Tax & Rules changes, period lock, year closing, interest waiver, stock adjustment, Yamuna Ji users, number series, backup.';
// the Yamuna Ji tab of the role editor
function yjPane(fx, ro, d, users) {
  if (fx) return coHint(users, 'yamuna') + `<p class="note">Admin and Super Admin can do everything in Yamuna Ji.</p>` + yjTable(YJR.asToday(false), false);
  const look = yjLook(rlSel);
  if (!d.yj) return coHint(users, 'yamuna') + `<div class="agnote card yjasis"><b>Not set yet</b><span>${look ? 'Users of this role can look at Yamuna Ji, as before. They cannot change anything.' : 'Users of this role work in Yamuna Ji as before: a user who can only look in EON looks, any other works like the Accountant. A role given in Yamuna Ji → Settings → Admin Panel also counts.'}</span>${ro ? '' : '<button class="b-ind" id="rlYjSet">Set Yamuna Ji rights for this role</button>'}</div>`;
  const ed = !ro;
  return coHint(users, 'yamuna') + `${ed ? `<div class="rlx yjtop"><label class="ck"><input type="checkbox" data-ymoney${d.yj.money ? ' checked' : ''}> See rates and amounts (money)</label><span class="acts"><button class="xs" data-yall="1">Tick all screens</button><button class="xs" data-yall="0">Untick all</button><button class="xs" id="rlYjClear">Back to "as before"</button></span></div>`
    : `<p class="note">${d.yj.money ? 'Sees rates and amounts.' : 'Does not see rates and amounts.'}</p>`}
  ${yjTable(d.yj, ed)}<p class="note">${yjCount(d.yj) ? '' : '<b>Nothing is ticked: users of this role see no Yamuna Ji screen.</b> '}${look ? 'View only can only look. ' : ''}${esc(YJ_ADMIN_ONLY)}</p>`;
}
function rlLoad(id) { rlSel = id; const fx = id === 'super' || id === 'admin', d = D.roles[id], base = rightsFor({ role: id });
  rlDraft = fx ? null : { name: d ? d.name : roleName(id), desc: d ? d.desc || '' : id === 'staff' ? 'Day-to-day entries, no buy prices' : id === 'viewer' ? 'Can only look' : '', rights: withFree(base.R, base.write), /* Store / Returns show what the users have today */ money: base.X.money, export: base.X.export,
    yj: d && d.yj ? yjCopy(d.yj) : null, /* Chat was never set on this role (full chat on the server): an untouched tick is not saved */ noChat: !(d && d.rights && d.rights.chat != null) }; }
function drawRoles() {
  if (rlSel !== '__new' && !D.roles[rlSel] && !ROLE_FIX[rlSel]) { rlSel = 'staff'; rlDraft = null; }
  if (!rlDraft && rlSel !== 'super' && rlSel !== 'admin') rlLoad(rlSel);
  const noSup = !hasSuperNow(), mine = opNow();
  $('rlBoot').innerHTML = noSup ? `<div class="agnote card"><b>👑 No Super Admin yet</b><span>A Super Admin is the main admin: the only one who can change roles and make or remove Admins. Until there is one, every Admin can.</span>${mine && mine.role === 'admin' ? '<button class="b-ind" id="rlMeSup">Make me Super Admin</button>' : ''}</div>` : !isSuper ? '<p class="note">👁 Only a Super Admin can change roles. You can look.</p>' : '';
  $('rlNew').hidden = !rlCan();
  const card = (k, sub) => { const n = roleUsers(k).filter(o => o.active !== false).length;
    return `<button class="rlc${rlSel === k ? ' on' : ''}" data-rl="${esc(k)}"><i>${ROLE_ICON[k] || '◆'}</i><span><b>${esc(roleName(k))}</b><small style="white-space:normal">${esc(sub)}</small></span><em>${num(n)}</em></button>`; };
  $('rlList').innerHTML = `<small class="rlh">Fixed</small>${card('super', 'Everything + roles & admins')}${card('admin', 'Everything except roles & admins')}
    <small class="rlh">Built-in (you can change them)</small>${card('staff', (D.roles.staff && D.roles.staff.desc) || 'Day-to-day entries')}${card('viewer', (D.roles.viewer && D.roles.viewer.desc) || 'Can only look')}
    <small class="rlh">Your roles</small>${customRoles().map(([k, r]) => card(k, r.desc || rightsTxt({ role: k }))).join('') || '<p class="note">None yet.</p>'}
    ${rlCan() ? `<div class="rlpre"><small class="rlh">Quick add</small>${ROLE_PRESETS.filter(([n]) => !customRoles().some(([, r]) => r.name.toLowerCase() === n.toLowerCase())).map(([n], i) => `<button class="xs" data-rlpre="${ROLE_PRESETS.findIndex(p => p[0] === n)}">+ ${esc(n)}</button>`).join('')}</div>` : ''}`;
  const fx = rlSel === 'super' || rlSel === 'admin', ro = fx || !rlCan(), d = rlDraft, users = roleUsers(rlSel);
  const R = fx ? Object.fromEntries(SCR.map(([k, , , a]) => [k, a])) : d.rights;
  const groups = rlGroups(rlTab);
  const cell = (k, a, ok) => ok ? `<td class="c"><input type="checkbox" data-rk="${k}" data-ra="${a}"${(R[k] || '').includes(a) ? ' checked' : ''}${ro || (rlSel === 'viewer' && a !== 'v') ? ' disabled' : ''} aria-label="${esc(((ACTS.find(x => x[0] === a) || [])[1] || a) + ' ' + ((SCR.find(x => x[0] === k) || [])[1] || k))}"></td>` : '<td class="c na">—</td>'; /* N49 */
  /* c3.10: the editor is rebuilt on every data change: keep the cursor and the red message */
  const fa = document.activeElement, fId = fa && (fa.id === 'rlName' || fa.id === 'rlDesc') ? fa.id : '', fS = fId ? [fa.selectionStart, fa.selectionEnd] : null, eTxt = ($('rlErr') || {}).textContent || '', eFor = drawRoles.sel === rlSel; drawRoles.sel = rlSel;
  $('rlEdit').innerHTML = `<div class="rlhead"><span class="rli">${ROLE_ICON[rlSel] || '◆'}</span>${fx || ro ? `<div><h3>${esc(roleName(rlSel))}</h3><p class="note">${esc(fx ? (rlSel === 'super' ? 'Can do everything, including changing roles and making or removing Admins. Keep at least one.' : 'Can do everything, except change roles and other Admins / Super Admins.') : d.desc || '')}</p></div>`
    : `<div class="g2 rlname"><label>Role name<input id="rlName" maxlength="40" value="${esc(d.name)}"${ROLE_FIX[rlSel] ? ' disabled' : ''}></label><label>What is it for (optional)<input id="rlDesc" maxlength="80" value="${esc(d.desc)}"></label></div>`}</div>
  <div class="seg rltabs" role="tablist" aria-label="Company">${RL_TABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${rlTab === k}" data-rltab="${k}" class="${rlTab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
  ${rlTab === 'yj' ? yjPane(fx, ro, d, users) : `${rlTab === 'chat' ? '<p class="note">Chat and Tasks are on for every user of every company. Here: may this role use Chat.</p>' : coHint(users, rlTab) + `<p class="note">${rlTab === 'eon' ? 'EON screens. EDP and Yamuna Ji have their own tabs: ticks here do not change them.' : 'EDP has one right of its own: EDP Reporting.'}</p>`}
  <div class="scroll" tabindex="0"><table class="rlm"><thead><tr><th>Screen</th>${ACTS.map(([a, l]) => `<th class="c">${l}${ro || (rlSel === 'viewer' && a !== 'v') ? '' : `<br><button class="xs" data-rcol="${a}" title="Tick all">all</button>`}</th>`).join('')}${ro ? '' : '<th class="c">Row</th>'}</tr></thead><tbody>
  ${groups.map(g => `<tr class="rlg"><td colspan="${ro ? 5 : 6}">${esc(g)}</td></tr>` + SCR.filter(x => x[2] === g).map(([k, l, , acts]) => `<tr><td>${esc(l)}</td>${ACTS.map(([a]) => cell(k, a, acts.includes(a))).join('')}${ro ? '' : `<td class="c"><button class="xs" data-rrow="${k}">all / none</button></td>`}</tr>`).join('')).join('')}
  </tbody></table></div>
  ${rlTab === 'eon' ? `<div class="rlx">${RXTRA.map(([k, l]) => `<label class="ck"><input type="checkbox" data-rx="${k}"${(fx ? true : d[k]) ? ' checked' : ''}${ro ? ' disabled' : ''}> ${esc(l)}</label>`).join('')}</div>` : ''}`}
  ${rlSel === 'viewer' && !ro && rlTab !== 'yj' ? '<p class="note">View only can only look: Add, Edit and Delete cannot be given to this role. Make a new role for that.</p>' : '' /* b4.23: the ticks were saved, then dropped */}
  <p class="note">Users with this role (${num(users.length)}): ${users.map(o => `<span class="chip">${esc(o.name)}${o.active === false ? ' (paused)' : ''} <small>${esc(isAdmRole(o.role) ? 'all companies' : coList(o).map(c => CO_NAME[c]).join(', ') || 'no company')}</small></span>`).join(' ') || 'none yet. Give it to someone in Users &amp; PIN.'}</p>
  ${ro ? '' : `<p class="err" id="rlErr"></p><div class="foot">${ROLE_FIX[rlSel] ? '<button id="rlReset">Back to default</button>' : '<button class="b-red" id="rlDel">Delete role</button>'}<button id="rlCopy">Duplicate</button><button class="b-ind" id="rlSave">Save role</button></div>`}`;
  if (eTxt && eFor && $('rlErr')) $('rlErr').textContent = eTxt;
  if (fId && eFor && $(fId) && !$(fId).disabled) { const x = $(fId); x.focus(); try { x.setSelectionRange(fS[0], fS[1]); } catch (e) {} }
}
async function saveRole(id, r) { await put('roles', id, { name: r.name, desc: r.desc || '', rights: { store: '', returns: '', ...r.rights }, /* a role saved from now on says so: no entry = an older role, which keeps its old access */ money: !!r.money, export: r.export !== false, yj: r.yj ? YJR.clean(r.yj) : null /* null = not set: Yamuna Ji as before */, at: Date.now(), by: opNow() ? opNow().name : '' }); }
$('rlNew').onclick = () => { if (!rlCan()) return; rlSel = '__new'; rlDraft = { name: '', desc: '', rights: { dashboard: 'v', chat: 'v', store: '', returns: '' }, money: false, export: true, yj: { money: false, s: {} } /* a new role starts with Yamuna Ji unticked */ }; drawRoles(); setTimeout(() => $('rlName') && $('rlName').focus(), 30); };
$('v-admin').addEventListener('click', async e => {
  const t = e.target;
  const c = t.closest('[data-rl]'); if (c) { rlLoad(c.dataset.rl); return drawRoles(); }
  const pr = t.closest('[data-rlpre]'); if (pr) { if (rlBusy || !rlCan()) return; /* b4.22: a double click made the role twice */ const [n, ds, R, m] = ROLE_PRESETS[+pr.dataset.rlpre]; const id = uid('r'); rlBusy = true;
    try { await saveRole(id, { name: n, desc: ds, rights: { ...R }, money: m, export: true, yj: { money: false, s: {} } }); logIt('Added role ' + n); rlSel = id; rlDraft = null; toast(n + ' role added. Change its ticks if you like, then give it to users.'); } catch (x) { toast(failMsg(x)); } finally { rlBusy = false; } return; }
  const ck = t.closest('[data-ckop]'); if (ck) { admGo('chk'); $('ckWho').dataset.v = ck.dataset.ckop; return renderTab(); }
  if (t.id === 'rlMeSup') { const o = opNow(); if (!o) return; if (!(await confirm2('Make yourself Super Admin?', 'You become the main admin. Only a Super Admin can then change roles and make or remove Admins.', 'Yes'))) return;
    try { await put('ops', o.id, { ...strip(o), role: 'super' }); logIt('Became Super Admin'); toast('You are now Super Admin'); } catch (x) { toast(failMsg(x)); } return; }
  const tb = t.closest('[data-rltab]'); if (tb) { rlTab = tb.dataset.rltab; return drawRoles(); }
  if (!rlDraft || !rlCan()) return;
  const d = rlDraft, sync = () => { d.name = ($('rlName') || {}).value ?? d.name; d.desc = ($('rlDesc') || {}).value ?? d.desc; };
  if (t.id === 'rlYjSet') { sync(); d.yj = YJR.asToday(yjLook(rlSel)); return drawRoles(); }
  if (t.id === 'rlYjClear') { sync(); d.yj = null; return drawRoles(); }
  if (d.yj) {
    const tick = (x, on) => { const v = on ? (yjLook(rlSel) ? 'v' : x.a) : ''; if (v) d.yj.s[x.k] = v; else delete d.yj.s[x.k]; };
    const all = t.closest('[data-yall]'); if (all) { sync(); const on = all.dataset.yall === '1'; if (on) d.yj.money = true; YJR.SCREENS.forEach(x => tick(x, on)); return drawRoles(); }
    const yg = t.closest('[data-ygrp]'); if (yg) { sync(); const list = YJR.SCREENS.filter(x => x.g === yg.dataset.ygrp), on = !list.every(x => d.yj.s[x.k] === (yjLook(rlSel) ? 'v' : x.a)); list.forEach(x => tick(x, on)); return drawRoles(); }
    const yr = t.closest('[data-yrow]'); if (yr) { sync(); const x = YJR.BY[yr.dataset.yrow]; tick(x, d.yj.s[x.k] !== (yjLook(rlSel) ? 'v' : x.a)); return drawRoles(); }
    const yc = t.closest('[data-ycol]'); if (yc) { sync(); const a = yc.dataset.ycol, list = YJR.SCREENS.filter(x => x.a.includes(a)), on = !list.every(x => (d.yj.s[x.k] || '').includes(a));
      list.forEach(x => { let v = (d.yj.s[x.k] || '').replace(a, ''); if (on) v += a; if (on && a !== 'v' && !v.includes('v')) v = 'v' + v; if (!on && a === 'v') v = ''; if (v) d.yj.s[x.k] = v; else delete d.yj.s[x.k]; }); d.yj = YJR.clean(d.yj); return drawRoles(); }
  }
  const col = t.closest('[data-rcol]'); if (col) { sync(); const a = col.dataset.rcol, list = SCR.filter(x => x[3].includes(a) && rlGroups(rlTab).includes(x[2])), on = !list.every(([k]) => (d.rights[k] || '').includes(a));
    list.forEach(([k]) => { let v = (d.rights[k] || '').replace(a, ''); if (on) v += a; if (on && a !== 'v' && !v.includes('v')) v = 'v' + v; if (!on && a === 'v') v = ''; d.rights[k] = v; }); return drawRoles(); }
  const row = t.closest('[data-rrow]'); if (row) { sync(); const k = row.dataset.rrow, all = SCR.find(x => x[0] === k)[3]; const full = rlSel === 'viewer' ? (all.includes('v') ? 'v' : '') : all; /* b4.23 */ d.rights[k] = d.rights[k] === full ? '' : full; return drawRoles(); }
  if (t.id === 'rlSave' || t.id === 'rlCopy') { if (rlBusy) return; /* b4.22 */ sync(); d.name = d.name.trim(); if (!d.name) return $('rlErr').textContent = 'Give the role a name.';
    const id = t.id === 'rlCopy' || rlSel === '__new' ? uid('r') : rlSel, nm = t.id === 'rlCopy' ? d.name + ' (copy)' : d.name;
    if ([...customRoles().filter(([k]) => k !== id).map(([, r]) => r.name), 'Super Admin', 'Admin'].some(x => x.toLowerCase() === nm.toLowerCase()) && !ROLE_FIX[id]) return $('rlErr').textContent = 'A role with this name already exists.';
    if (!Object.values(d.rights).some(v => v.includes('v')) && !(d.yj && yjCount(d.yj))) return $('rlErr').textContent = 'Tick at least one screen to view.';
    rlBusy = true;
    const rights = { ...d.rights }; if (d.noChat && rlSel !== '__new' && t.id === 'rlSave' && rights.chat === 'v') delete rights.chat;
    try { await saveRole(id, { ...d, rights, name: nm, yj: t.id === 'rlCopy' && !d.yj ? { money: false, s: {} } : d.yj }); logIt((rlSel === id ? 'Changed' : 'Added') + ' role ' + nm); rlSel = id; rlDraft = null; toast('Role saved. Users with it get the new rights within a few seconds.'); } catch (x) { if ($('rlErr')) $('rlErr').textContent = failMsg(x); else toast(failMsg(x)); } finally { rlBusy = false; } return; }
  if (t.id === 'rlReset') { if (!(await confirm2(`Set ${roleName(rlSel)} back to its default rights?`, 'Its rights go back to the built-in set. Users in this role keep their own facilities.', 'Reset'))) return; try { if (D.roles[rlSel]) await del('roles', rlSel); rlDraft = null; toast('Back to default'); } catch (x) { toast(failMsg(x)); } return; }
  if (t.id === 'rlDel') { if (rlSel === '__new') { rlSel = 'staff'; rlDraft = null; return drawRoles(); } const us = roleUsers(rlSel);
    if (!(await confirm2(`Delete the role ${roleName(rlSel)}?`, us.length ? `${us.length} user(s) have it (${us.map(o => o.name).join(', ')}). They will work as Staff until you give them another role.` : 'No user has this role.', 'Delete'))) return;
    try { await del('roles', rlSel); logIt('Deleted role ' + roleName(rlSel)); rlSel = 'staff'; rlDraft = null; toast('Role deleted'); } catch (x) { toast(failMsg(x)); } return; }
});
$('v-admin').addEventListener('change', e => {
  const t = e.target; if (!rlDraft || !rlCan()) return;
  if (rlDraft.yj && t.dataset.ymoney !== undefined) { rlDraft.yj.money = t.checked; drawRoles(); }
  if (rlDraft.yj && t.dataset.yk) { const k = t.dataset.yk, a = t.dataset.ya; if (yjLook(rlSel) && a !== 'v') { t.checked = false; return; } let v = (rlDraft.yj.s[k] || '').replace(a, '');
    if (t.checked) { v += a; if (a !== 'v' && !v.includes('v')) v = 'v' + v; } else if (a === 'v') v = '';
    if (v) rlDraft.yj.s[k] = v; else delete rlDraft.yj.s[k]; rlDraft.yj = YJR.clean(rlDraft.yj); drawRoles(); const again = $('rlEdit').querySelector(`[data-yk="${CSS.escape(k)}"][data-ya="${a}"]`); if (again) again.focus({ preventScroll: true }); }
  if (t.dataset.rk) { const k = t.dataset.rk, a = t.dataset.ra; if (rlSel === 'viewer' && a !== 'v') { t.checked = false; return; } /* b4.23 */ let v = (rlDraft.rights[k] || '').replace(a, '');
    if (t.checked) { v += a; if (a !== 'v' && !v.includes('v')) v = 'v' + v; } else if (a === 'v') v = '';
    rlDraft.rights[k] = 'vaed'.split('').filter(x => v.includes(x)).join(''); rlDraft.name = ($('rlName') || {}).value ?? rlDraft.name; rlDraft.desc = ($('rlDesc') || {}).value ?? rlDraft.desc; drawRoles(); }
  if (t.dataset.rx) rlDraft[t.dataset.rx] = t.checked;
});

/* check one user's access: Yamuna Ji */
let ckYjUsers = null, ckYjAsked = false; // the roles given inside Yamuna Ji (its Admin Panel), read once, only for a role that was never set
function ckYj(o, rf) {
  const head = '<h3 class="ckyjh">Yamuna Ji</h3>';
  if (rf && !coList(o).includes('yamuna')) return head + '<p class="note">This user does not have the Yamuna Ji company, so no Yamuna Ji screen opens. Give it in Company access.</p>';
  if (!rf) return head + '<p class="note">Admin: everything in Yamuna Ji.</p>' + yjTable(YJR.asToday(false), false, true);
  const rd = D.roles[o.role || 'staff'], look = o.role === 'viewer';
  if (rd && rd.yj) { const y = YJR.effective(rd.yj, look); return head + `<p class="note">From the ticks of the role ${esc(roleName(o.role || 'staff'))}. ${y.money ? 'Sees rates and amounts.' : 'Does not see rates and amounts.'} ${Object.keys(y.s).length} screens.</p>` + yjTable(y, false, true); }
  if (!ckYjAsked) { ckYjAsked = true; fetch('/api/yj/admin/users', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).then(j => { ckYjUsers = j && j.rows || []; if (tab === 'admin' && admSeg === 'chk') drawCheck(); }).catch(() => { ckYjAsked = false; }); }
  const own = (ckYjUsers || []).find(x => x.op === o.id), r = own && own.role;
  if (own && !own.active) return head + '<p class="note">Switched off in Yamuna Ji → Settings → Admin Panel.</p>';
  if (r === 'godown' || r === 'sales') return head + `<p class="note">The role has no Yamuna Ji ticks yet. As before, this user works as <b>${r === 'godown' ? 'Godown' : 'Sales'}</b> (given in Yamuna Ji → Settings → Admin Panel). Tick the role's Yamuna Ji tab to decide screen by screen.</p>`;
  const view = r === 'viewer' || (r !== 'owner' && r !== 'accountant' && !rf.write);
  return head + `<p class="note">The role has no Yamuna Ji ticks yet. As before, this user ${view ? 'can only look' : r === 'owner' ? 'works as Owner' : 'works as Accountant'}.</p>` + yjTable(YJR.asToday(view), false, true);
}
/* check one user's access */
function drawCheck() {
  const ops = Object.values(D.ops).filter(o => !o.removed).sort((a, b) => cmp(a.name, b.name)), w = $('ckWho'), cur = w.dataset.v || w.value || (ops[0] || {}).id;
  w.innerHTML = ops.map(o => `<option value="${esc(o.id)}"${o.id === cur ? ' selected' : ''}>${esc(o.name)} · ${esc(roleName(o.role || 'staff'))}${o.active === false ? ' (paused)' : ''}</option>`).join(''); delete w.dataset.v;
  const o = D.ops[w.value]; if (!o) { $('ckOne').innerHTML = '<p class="note">No users yet.</p>'; } else {
    const rf = rightsFor(o), R = rf ? withFree(rf.R, rf.write) : null, yes = (k, a) => !R || (R[k] || '').includes(a);
    const mark = (k, a, ok) => !ok ? '<td class="c na">—</td>' : yes(k, a) ? '<td class="c"><span class="ckok">✓</span></td>' : '<td class="c"><span class="ckno">✕</span></td>';
    const nOpen = SCR.filter(([k]) => yes(k, 'v')).length;
    $('ckOne').innerHTML = `<div class="ckcard"><div class="it"><span class="av op">${esc(String(o.name).slice(0, 1).toUpperCase())}</span><div><b>${esc(o.name)}</b><small>${esc(ROLE_ICON[o.role] || '◆')} ${esc(roleName(o.role || 'staff'))} · ${o.active === false ? '<span class="neg">Paused: cannot sign in</span>' : 'Active'} · Facilities: ${esc(o.facs && o.facs.length && R ? o.facs.join(', ') : 'all')}</small></div></div>
      <div class="ckk"><span><b>${num(nOpen)}</b> of ${SCR.length} screens</span><span>${!R || rf.X.money ? '<b class="pos">Sees</b>' : '<b class="neg">Does not see</b>'} buy price &amp; profit</span><span>${!R || rf.X.export ? '<b class="pos">Can</b>' : '<b class="neg">Cannot</b>'} download Excel / PDF</span><span>${!R ? '<b class="pos">Admin Panel</b>' : '<b class="neg">No Admin Panel</b>'}</span><span>Companies: <b>${esc(!R ? 'all' : coList(o).map(c => CO_NAME[c]).join(', ') || 'none')}</b> · Chat and Tasks always</span></div>${opExtra(o) ? `<p class="note">⚠ Besides the ${esc(roleName(o.role || 'staff'))} role, this user was given extra rights of their own: <b>${esc(opExtra(o))}</b> on Inward, Outward, returns, Transfer, Damage and Adjustment. That is why this list shows more than Roles &amp; rights. <button class="xs" data-rmextra="${esc(o.id)}">Remove the extra rights</button></p>` : ''}</div> <!-- N47 -->
      <div class="scroll" tabindex="0"><table class="rlm"><thead><tr><th>Screen</th>${ACTS.map(([, l]) => `<th class="c">${l}</th>`).join('')}</tr></thead><tbody>${SCR.map(([k, l, , acts]) => `<tr class="${yes(k, 'v') ? '' : 'off'}"><td>${esc(l)}</td>${ACTS.map(([a]) => mark(k, a, acts.includes(a))).join('')}</tr>`).join('')}</tbody></table></div>${ckYj(o, rf)}`;
  }
  const ids = allRoleIds();
  $('ckAll').innerHTML = `<thead><tr><th>Screen</th>${ids.map(k => `<th class="c">${esc(roleName(k))}<br><small class="note">${num(roleUsers(k).length)} user(s)</small></th>`).join('')}</tr></thead><tbody>${SCR.map(([k, l, , acts]) => `<tr><td>${esc(l)}</td>${ids.map(id => { const rf = rightsFor({ role: id }), v = rf ? freeRight(rf.R, k, rf.write) : acts;
    return `<td class="c">${v ? v.toUpperCase().split('').map(x => `<b class="lt lt-${x}">${x}</b>`).join('') : '<span class="na">—</span>'}</td>`; }).join('')}</tr>`).join('')}
    <tr><td>Yamuna Ji</td>${ids.map(id => { const rd = D.roles[id]; return `<td class="c">${id === 'admin' || id === 'super' ? 'all' : rd && rd.yj ? `${num(yjCount(rd.yj))} screens` : '<span class="note">as before</span>'}</td>`; }).join('')}</tr>
    <tr><td>₹ Money</td>${ids.map(id => { const rf = rightsFor({ role: id }); return `<td class="c">${!rf || rf.X.money ? '<b class="lt lt-m">₹</b>' : '<span class="na">—</span>'}</td>`; }).join('')}</tr></tbody>`;
}
$('ckWho').onchange = () => drawCheck();
document.addEventListener('click', async e => { const b = e.target.closest('[data-rmextra]'); if (!b || !admin) return; const o = D.ops[b.dataset.rmextra]; if (!o) return;
  if (!(await confirm2('Remove the extra rights of ' + o.name + '?', 'The user keeps only what the ' + roleName(o.role || 'staff') + ' role allows.', 'Remove'))) return;
  try { await put('ops', o.id, { ...strip(o), perms: { ...(o.perms || {}), edit: false, cancel: false } }); logIt('Removed extra rights of ' + o.name); toast('Extra rights removed from ' + o.name); } catch (x) { toast(failMsg(x)); } });
$('v-admin').addEventListener('input', e => { if (!rlDraft) return; if (e.target.id === 'rlName') rlDraft.name = e.target.value; if (e.target.id === 'rlDesc') rlDraft.desc = e.target.value; });

/* ---------- backup and restore ---------- */
let actLogsAsked = false;
const logsReady = async () => { if (window.cfLoadLogs) await window.cfLoadLogs(); }; /* P51 */
const logoData = async lg => { if (!/^\/api\/logo/.test(lg || '')) return lg; const b = await (await fetch(lg, { credentials: 'same-origin' })).blob(); return await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); }); }; /* P15: backups keep the picture */
$('bkJson').onclick = async () => { try { await logsReady(); } catch (e) { return toast('Could not read the activity log. Try again.'); } const data = { app: 'store-erp', v: 4, at: new Date().toISOString(), company: SET().company || '', data: {} };
  const clean = v => { const { id, _at, ...r } = v; return r; };
  COLS_ADMIN.filter(c => c !== 'seen').forEach(c => data.data[c] = Object.fromEntries(Object.entries(D[c] || {}).map(([k, v]) => [k, clean(v)])));
  if (data.data.settings && data.data.settings.brand && data.data.settings.brand.logo) try { data.data.settings.brand = { ...data.data.settings.brand, logo: await logoData(data.data.settings.brand.logo) }; } catch (e) {}
  // bill photos are kept on the server only (not on every phone): fetched here for the backup
  if (typeof window.cfAtt === 'function') { toast('Adding bill photos to the backup…'); try { data.data.att = await window.cfAtt(); } catch (e) { if (!(await confirm2('Bill photos could not be read', 'Download the backup without bill photos?', 'Download'))) return; } }
  // T79: the number counters go into the backup too (without them, a restore onto an empty database could hand out used piece IDs and invoice numbers)
  if (typeof window.cfCounters !== 'function') return toast('This backup cannot hold the number counters yet. Reload the app and try again.');
  try { data.counters = await window.cfCounters(); } catch (e) { return toast('Could not read the number counters. The backup was not made. Try again.'); }
  await save('erp-backup-' + srvToday() + '.json', new TextEncoder().encode(JSON.stringify(data))); };
$('bkXlsx').onclick = async () => { try { await load('xlsx'); } catch (e) { return toast('Could not load the Excel tool.'); }
  const wb = XLSX.utils.book_new(), add = (n, x) => { const ws = XLSX.utils.aoa_to_sheet([x.h, ...x.rows]); XLSX.utils.book_append_sheet(wb, ws, n); };
  add('Stock', EXPORTS.overview(true)); add('Catalog', EXPORTS.catalog());
  add('Movements', { h: ['Date', 'Type', 'No', 'Status', 'Party', 'Ref', 'SKU code', 'Facility', 'To', 'Qty', 'Rate', 'Lot', 'Entered by'], rows: V.txns.flatMap(t => { const rt = t.type === 'in' || t.type === 'pret' ? lineRates(t) : null; return (t.lines || []).map((l, i) => [fD(t.date), TYPE[t.type].n, t.no, t.status || 'ok', t.party || '', t.ref || '', skuCode(D.products[l.pid], l.size), l.loc || '', l.to || '', +l.qty || 0, r2(rt ? rt[i] : l.rate || 0), l.lot || '', whoTxt(t)]); }) });
  add('Payments', { h: ['Date', 'Vendor', 'Amount', 'Mode', 'Ref', 'Note'], rows: Object.values(D.pay).map(p => [p.date ? fD(p.date) : '', p.party, r2(p.amt), p.mode || '', p.ref || '', p.note || '']) });
  // R197: orders, GST invoices, store and returns are in the full export too (EDP reports have their own export on the EDP screen)
  const ordRows = k => Object.values(D[k] || {}).flatMap(o => (o.lines || []).map(l => [o.date ? fD(o.date) : '', o.no || '', o.status || '', o.party || '', o.due ? fD(o.due) : '', skuCode(D.products[l.pid], l.size), +l.qty || 0, r2(+l.rate || 0)]));
  const ordH = p => ['Date', 'Order no', 'Status', p, 'Due', 'SKU code', 'Qty', 'Rate'];
  add('Purchase orders', { h: ordH('Vendor'), rows: ordRows('po') }); add('Sales orders', { h: ordH('Customer'), rows: ordRows('so') });
  add('GST invoices', { h: ['Invoice no', 'Invoice date', 'Challan no', 'Customer'], rows: Object.entries(D.inv || {}).map(([id, v]) => [v.no || '', v.date ? fD(v.date) : '', v.txn || '', (D.txns[id] || {}).party || '']) });
  add('Store items', { h: ['Item', 'Unit', 'Rate', 'Alert level', 'Active'], rows: Object.values(D.store || {}).map(i => [i.name || '', i.unit || '', r2(+i.rate || 0), i.min == null ? '' : +i.min, i.active === false ? 'No' : 'Yes']) });
  add('Store entries', { h: ['Date', 'Item', 'Type', 'Qty', 'Rate', 'Note', 'Entered by'], rows: Object.values(D.storemv || {}).map(m => [m.date ? fD(m.date) : '', (D.store[m.item] || {}).name || m.item || '', m.type === 'use' ? 'Used' : 'Added', +m.qty || 0, r2(+m.rate || 0), m.note || '', m.byName || '']) });
  add('Returns', { h: ['Date', 'AWB', 'Channel', 'Type', 'Condition', 'SKU code', 'Order', 'Claim', 'Claim amount', 'Ticket', 'Note'], rows: Object.values(D.returns || {}).map(r => [r.date ? fD(r.date) : '', r.awb || '', r.ch || '', r.type === 'rto' ? 'RTO' : 'Customer return', r.cond || '', r.sku || '', r.order || '', r.claim || '', r.amt == null ? '' : r2(+r.amt || 0), r.ticket || '', r.note || '']) });
  add('Repacking challans', { h: ['Challan no', 'Date', 'Repacking unit', 'Status', 'AWB', 'Channel', 'SKU code', 'Pieces sent', 'Received back'], rows: Object.values(D.repack || {}).flatMap(c => (c.lines || []).map(l => [c.no || '', c.date ? fD(c.date) : '', c.unit || '', c.status || '', l.awb || '', l.ch || '', l.sku || '', +l.sent || 0, +l.back || 0])) });
  await save('erp-full-export-' + srvToday() + '.xlsx', XLSX.write(wb, { bookType: 'xlsx', type: 'array' })); };
$('bkRestore').onclick = () => $('bkFile').click();
$('bkFile').onchange = async () => { const f = $('bkFile').files[0]; $('bkFile').value = ''; if (!f) return; let b;
  if (!isSuper) return toast('Only a Super Admin can restore a backup (it also writes users and roles).'); // an Admin's restore stopped half way at the first Admin / role record
  try { b = JSON.parse(await f.text()); if (b.app !== 'store-erp' || !b.data) throw 0; } catch (e) { return toast('This is not a backup file from this app.'); }
  const n = Object.values(b.data).reduce((a, c) => a + Object.keys(c).length, 0);
  const bT = b.at ? new Date(b.at) : null, bAt = bT && !isNaN(bT) ? ymd(bT) : ''; /* b4.20: the file has UTC time: show the date of this device, like the file name */
  const noPin = Object.entries(b.data.ops || {}).filter(([id, o]) => !D.ops[id] && o && !o.removed).length; /* b4.5: say it before, not after */
  if (!(await confirm2('Restore backup?', `${num(n)} records from ${bAt ? fD(bAt) : 'the file'} will be written. Records with the same ID are replaced.${noPin ? ` ${num(noPin)} user(s) in the backup are not in this database: they come back without a PIN (a backup never holds PINs). Give each a new PIN in Users & PIN.` : ''}`, 'Restore'))) return;
  try { await logsReady(); } catch (e) { return toast('Could not read the activity log. Try again.'); }
  // optional: also remove records made after the backup, to get back exactly to the backup
  const selfOp = sess && sess.k === 'op' ? sess.id : null; /* EON-F12-002: never delete the signed-in user's own record with a restore */
  const cols = Object.keys(b.data).filter(c => COLS_ADMIN.includes(c)), extra = cols.flatMap(c => Object.keys(D[c] || {}).filter(id => !b.data[c][id] && !(c === 'ops' && id === selfOp)).map(id => [c, id, null]));
  const wipeNew = extra.length && await confirm2(`Also delete ${num(extra.length)} newer record(s)?`, 'These records are not in the backup (made after it, or deleted in it). Delete them to get back exactly to the backup, or keep them.', 'Delete them too');
  if (b.counters && typeof window.cfRestoreCounters === 'function') { try { await window.cfRestoreCounters(b.counters); } catch (e) { return toast('Could not restore the number counters. Nothing was restored.'); } } // T79: first, so no number is handed out twice
  let done = 0; window.cfBulk = true; // rows come in any order: the stock check runs when the restore is complete
  try { for (const [c, docs] of Object.entries(b.data)) { if (!COLS_ADMIN.includes(c) && c !== 'att') continue; const ent = Object.entries(docs), step = c === 'att' ? 5 : 200; // photos are big: a few at a time
      for (let i = 0; i < ent.length; i += step) { const part = ent.slice(i, i + step); await putMany(part.map(([id, v]) => [c, id, (({ id: _i, _at, ...r }) => r)(v)])); done += part.length; toast(`Restoring… ${done} of ${n}`); } }
    if (wipeNew) for (let i = 0; i < extra.length; i += 200) await putMany(extra.slice(i, i + 200));
    logIt('Restored a backup: ' + done + ' records' + (wipeNew ? `, ${extra.length} newer removed` : '')); toast(`Restored ${done} records`); } catch (x) { toast(`${done} restored, then stopped: ` + failMsg(x)); } finally { window.cfBulk = false; } };

/* ---------- finance ---------- */
VIEWS.finance = () => {
  /* b4.17: the month comes from the server date (payments are dated with it), and the amount and the count use one filter */
  if (!canS('finance')) return; const x = vendorBal(), due = x.rows.reduce((a, r) => a + Math.max(0, r[4]), 0), rg = [srvToday().slice(0, 8) + '01', srvToday()], payM = Object.values(D.pay).filter(p => p.date >= rg[0] && p.date <= rg[1]), paidM = payM.reduce((a, p) => a + (+p.amt || 0), 0);
  const M = seeMoney, na = '<span class="note">Needs the right to see buy prices</span>'; /* c1.2: without buy prices purchases came as 0: show a dash, not wrong money */
  const S = salesOf(rg, ''), BL = linesIn(rg, '', ['in']), BV = BL.filter(x => !isOpening(x.t.party)), opV = BL.filter(x => isOpening(x.t.party)).reduce((a, x) => a + x.q * x.rate, 0), PR = linesIn(rg, '', ['pret']).filter(x => !isOpening(x.t.party)), B = { value: BV.reduce((a, x) => a + x.q * x.rate, 0) - PR.reduce((a, x) => a + x.q * x.rate, 0), units: BV.reduce((a, x) => a + x.q, 0) - PR.reduce((a, x) => a + x.q, 0) }; /* R176: goods sent back to the vendor this month are taken off */ /* opening stock is not a purchase from a vendor (B27) */
  $('finSub').innerHTML = `<div class="kpi card c-red"><small>PAYABLE TO VENDORS</small><b>${M ? inr0(due) : '—'}</b>${M ? `<span>${x.rows.filter(r => r[4] > 0).length} ${x.rows.filter(r => r[4] > 0).length === 1 ? 'vendor' : 'vendors'} with balance</span>` : na}</div><div class="kpi card c-grn"><small>PAID THIS MONTH</small><b>${inr0(paidM)}</b><span>${payM.length} payments</span></div><div class="kpi card c-blu"><small>VENDOR PURCHASES THIS MONTH</small><b>${M ? inr0(B.value) : '—'}</b><span>${num(B.units)} pcs${M && opV ? ` · opening stock ${inr0(opV)} not counted` : ''}</span></div><div class="kpi card c-org"><small>SALES THIS MONTH</small><b>${M ? inr0(S.value) : '—'}</b>${M ? `<span>Gross profit ${inr0(S.profit)}</span>` : ''}</div>`;
  const el = $('tVen'); el.tHead.innerHTML = '<tr>' + x.h.map((h, i) => `<th class="${i ? 'n' : ''}">${h}</th>`).join('') + '<th><span class="sr">Actions</span></th></tr>';
  el.tBodies[0].innerHTML = x.rows.map(r => `<tr><td><b>${esc(r[0])}</b></td>${r.slice(1, 5).map((v, i) => !M && i !== 2 ? '<td class="n">—</td>' : `<td class="n${i === 3 && v > 0 ? ' neg' : ''}">${inr(v)}</td>`).join('')}<td class="n">${esc(r[5])}</td><td>${canS('finance', 'a') ? `<button class="xs b-ind" data-pay="${esc(r[0])}">+ Payment</button>` : '' /* b4.18: view-only users saw a button the server refuses */}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No purchases from vendors yet. Opening stock entries are not counted here: they are not bought from a vendor.</td></tr>';
  cardify(el); /* v1211v */
  const pays = Object.values(D.pay).sort((a, b) => dcmp(b.date, a.date) || (b.at || 0) - (a.at || 0));
  table('tPay', [
    { l: 'Date', h: r => `<span style="white-space:nowrap">${esc(fD(r.date))}</span>` }, { l: 'Vendor', h: r => esc(r.party) }, { l: 'Mode', show: pays.some(r => r.mode), h: r => esc(r.mode || '') }, { l: 'Ref / UTR', show: pays.some(r => r.ref), h: r => esc(r.ref || '') }, { l: 'Note', show: pays.some(r => r.note), h: r => esc(r.note || '') }, /* empty columns hidden */
    { l: 'Amount', n: 1, h: r => `<b>${inr(r.amt)}</b>` }, { l: '', h: r => canS('finance', 'd') ? `<button class="xs b-red" data-paydel="${esc(r.id)}">Delete</button>` : '' }
  ], pays, { empty: 'No payments recorded yet.' });
};
EXPORTS.finance = () => { const x = vendorBal(); return seeMoney ? { title: 'Vendor Outstanding', ...x } : { title: 'Vendor Outstanding', ...x, rows: x.rows.map(r => [r[0], '', '', r[3], '', r[5]]), sum: [3] }; }; /* c1.2 */
$('payNew').onclick = () => { if (!canWrite || !canS('finance', 'a')) return toast('You do not have permission to record a payment.'); openPay(''); }; /* R268: the button is not enough: the right is checked here */
document.addEventListener('click', async e => { const p = e.target.closest('[data-pay]'); if (p && canS('finance', 'a')) openPay(p.dataset.pay);
  const d = e.target.closest('[data-paydel]'); if (d) { if (!canWrite || !canS('finance', 'd')) return toast('You do not have permission to delete a payment.'); if (!(await confirm2('Delete this payment?', 'The vendor balance will go up again.', 'Delete'))) return; try { await del('pay', d.dataset.paydel); logIt('Deleted a vendor payment'); } catch (x) { toast(failMsg(x)); } } });
function openPay(v) { $('yDate').value = srvToday(); $('yDate').max = srvToday(); fillPick('yParty', 'ven', v || ''); [...$('yParty').options].forEach(o => { if (isOpening(o.value)) o.remove(); }); /* B30 */ $('yAmt').value = ''; $('yMode').value = 'Bank / UPI'; $('yRef').value = ''; $('yNote').value = ''; $('yErr').textContent = ''; $('payDlg').showModal(); (v ? $('yAmt') : $('yParty')).focus(); }
$('yCancel').onclick = () => $('payDlg').close();
let payBusy = false;
$('payForm').onsubmit = async e => { e.preventDefault(); if (payBusy) return; const amt = r2(+$('yAmt').value); if (!$('yParty').value.trim()) return $('yErr').textContent = 'Choose the vendor from the list.'; if (!(amt > 0)) return $('yErr').textContent = 'Enter the amount.'; if (amt > 1e8) return $('yErr').textContent = 'The amount is too big. Check the number.'; { const d = $('yDate').value; if (d && (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > srvToday() || d < '2000-01-01')) return $('yErr').textContent = 'The payment date cannot be in the future or before 2000.'; if (d && SET().lockDate && d <= SET().lockDate) return $('yErr').textContent = `Payments up to ${fD(SET().lockDate)} are locked by the admin.`; if (d && !admin && +SET().backDays > 0 && d < addDays(srvToday(), -(+SET().backDays))) return $('yErr').textContent = `You can enter dates up to ${SET().backDays} day(s) back only.`; } /* T84: the lock date and back days, as for entries */
  const sb = $('payForm').querySelector('button:not([type=button])'); payBusy = true; if (sb) sb.disabled = true;
  try { await put('pay', uid('y'), { date: $('yDate').value || srvToday(), party: $('yParty').value.trim(), amt, mode: $('yMode').value, ref: $('yRef').value.trim(), note: $('yNote').value.trim(), by: me, at: Date.now() }); logIt(`Paid ${inr0(amt)} to ${$('yParty').value.trim()}`); $('payDlg').close(); toast('Payment saved'); } catch (x) { $('yErr').textContent = failMsg(x); } finally { payBusy = false; if (sb) sb.disabled = false; } };

/* ---------- Stock settings (⚙ at the end of the Stock menu): facilities and stock options in one place ---------- */
let SS = null; // { facs: [{n, isNew, gone}] }
const ssStock = f => sumStock(f).u;
function ssDraw() {
  $('ssFacs').innerHTML = SS.facs.length ? SS.facs.map((x, i) => { const q = x.isNew ? 0 : ssStock(x.was || x.n), inf = SS.info[x.n] || {}, used = !x.isNew && facUsed(x.was || x.n);
    const sub = [FAC_TYPE[inf.type || 'own'], inf.type === 'mkt' ? (inf.mkt || '') + (inf.wh ? ' WH ' + inf.wh : '') : '', inf.state ? inf.state + (GST_ST[inf.state] ? ' (' + GST_ST[inf.state] + ')' : '') : 'state not set', inf.gstin || ''].filter(Boolean).join(' · ');
    return `<div class="ssfac${x.isNew ? ' new' : ''}${x.gone ? ' gone' : ''}${inf.archived ? ' arch' : ''}"><b>${esc(x.n)}${x.was && x.was !== x.n ? ` <small class="note">(was ${esc(x.was)})</small>` : ''}${inf.archived ? ' <small class="neg">archived</small>' : ''}<small class="small">${esc(sub)}</small></b><span class="note">${x.isNew ? 'new' : num(q) + ' pcs'}</span>${x.gone
      ? `<button type="button" class="xs" data-ssun="${i}">Undo</button>`
      : `<button type="button" class="xs" data-ssed="${i}">Edit</button>` + (used ? '' : `<button type="button" class="xs b-red" data-ssdel="${i}"${q > 0 ? ` disabled title="Has ${num(q)} pcs. Transfer them out first."` : ''}>Remove</button>`)}</div>`; }).join('')
    : '<p class="note">No facility yet. Add one below.</p>';
  ssDrawUnk();
}
/* Facility names used in entries but not in the list (e.g. "Main" from an inward saved without a facility). */
function ssUnknown() {
  const known = new Set([...SS.facs.filter(x => !x.gone).flatMap(x => [x.n, x.was]).filter(Boolean), DMG]), U = {};
  const add = (n, k) => { if (!n || known.has(n)) return; (U[n] = U[n] || { n, txns: new Set(), tags: 0, ops: 0, prods: 0 }); if (k) U[n][k] instanceof Set ? U[n][k].add(k) : U[n][k]++; };
  Object.values(D.txns).forEach(t => (t.lines || []).forEach(l => [l.loc, l.to].forEach(f => { if (f && !known.has(f)) { add(f); U[f].txns.add(t.id); } })));
  Object.values(D.tags || {}).forEach(g => (g.lines || []).forEach(l => { if (l.loc && !known.has(l.loc)) { add(l.loc); U[l.loc].tags++; } }));
  Object.values(D.ops).forEach(o => (o.facs || []).forEach(f => { if (!known.has(f)) { add(f); U[f].ops++; } }));
  Object.values(D.products).forEach(p => { if (p.loc && !known.has(p.loc)) { add(p.loc); U[p.loc].prods++; } });
  return Object.values(U).filter(u => u.txns.size || u.tags || u.prods || u.ops);
}
function ssDrawUnk() {
  const U = ssUnknown(), targets = SS.facs.filter(x => !x.gone && !x.isNew).map(x => x.n);
  $('ssUnk').innerHTML = U.length ? `<div class="ssunk"><b>⚠ Not in your list</b><p class="note">These names were saved in entries but are not your facilities (for example an inward saved without choosing a facility). Move them into the right facility: the entries, piece IDs and staff access are changed to it.</p>${U.map(u => {
    const q = ssStock(u.n); return `<div class="ssfac"><b>${esc(u.n)}</b><span class="note">${num(q)} pcs · ${num(u.txns.size)} entr${u.txns.size === 1 ? 'y' : 'ies'}${u.ops ? ` · ${u.ops} user${u.ops > 1 ? 's' : ''}` : ''}</span>
      <select data-ssto="${esc(u.n)}" aria-label="Move to"><option value="">Move to…</option>${targets.map(f => `<option>${esc(f)}</option>`).join('')}</select><button type="button" class="xs b-ind" data-ssmv="${esc(u.n)}">Move</button><button type="button" class="xs" data-ssadd="${esc(u.n)}" title="Keep it as a real facility">Add to list</button></div>`; }).join('')}</div>` : '';
}
// T81: a transfer between the two facilities would become a transfer from a facility to itself after the merge: refused, nothing is changed.
function ssSelfTransferBad(txns, from, to) {
  return Object.values(txns || {}).some(t => (t.lines || []).some(l => l && l.to != null && ((l.loc === from && l.to === to) || (l.loc === to && l.to === from))));
}
async function ssMove(from, to) {
  if (ssSelfTransferBad(D.txns, from, to)) throw new Error('There are transfers between “' + from + '” and “' + to + '”. After the merge they would be transfers to the same facility. Nothing was changed. Cancel or correct those transfers first.');
  const swap = f => f === from ? to : f, ops = [];
  // batch 2 bug 57: a damaged sales return keeps the facility it came from in its line (rf), so that goes too
  Object.values(D.txns).forEach(t => { if (!(t.lines || []).some(l => l.loc === from || l.to === from || l.rf === from)) return;
    ops.push(['txns', t.id, { ...strip(t), lines: t.lines.map(l => ({ ...l, loc: swap(l.loc), ...(l.to != null ? { to: swap(l.to) } : {}), ...(l.rf != null ? { rf: swap(l.rf) } : {}) })) }]); });
  Object.values(D.tags || {}).forEach(g => { if (!(g.lines || []).some(l => l.loc === from)) return; ops.push(['tags', g.id, { ...strip(g), lines: g.lines.map(l => ({ ...l, loc: swap(l.loc) })) }]); });
  Object.values(D.ops).forEach(o => { if (!(o.facs || []).includes(from)) return; ops.push(['ops', o.id, { ...strip(o), facs: [...new Set(o.facs.map(swap))] }]); });
  Object.values(D.products).forEach(p => { if (p.loc === from) ops.push(['products', p.id, { ...strip(p), loc: to }]); });
  Object.values(D.store || {}).forEach(i => { if (i.loc === from) ops.push(['store', i.id, { ...strip(i), loc: to }]); }); // T81: store items kept at the facility
  window.cfBulk = true; // admin fix: entries keep their numbers, dates and makers
  try { for (let i = 0; i < ops.length; i += 100) await putMany(ops.slice(i, i + 100)); } finally { window.cfBulk = false; }
  logIt(`Moved facility “${from}” into “${to}” (${ops.length} records)`); return ops.length;
}
$('ssUnk').onclick = async e => {
  const a = e.target.closest('[data-ssadd]'); if (a) { SS.facs.push({ n: a.dataset.ssadd, isNew: true }); ssDraw(); return; }
  const m = e.target.closest('[data-ssmv]'); if (!m) return;
  const from = m.dataset.ssmv, to = $('ssUnk').querySelector(`select[data-ssto="${CSS.escape(from)}"]`).value;
  if (!to) return toast('Choose the facility to move it to.');
  if (!(await confirm2(`Move everything saved in “${from}” (${num(ssStock(from))} pcs) into “${to}”?`, `The entries, piece IDs and staff access that say “${from}” will say “${to}”. Do this only if the stock is really in ${to}.`, 'Move'))) return; /* b4.19: the browser's own confirm() is blocked in the installed app */
  m.disabled = true; $('ssErr').textContent = '';
  try { const n = await ssMove(from, to); toast(`Moved: ${n} records now say ${to}`); ssDraw(); renderTab(); } catch (x) { $('ssErr').textContent = failMsg(x); m.disabled = false; }
};
function openStockSet() {
  if (!admin) return toast('Only the admin can change settings.');
  const s = SET(), list = (s.facs && s.facs.length ? s.facs : V.fac).filter(f => f && f !== DMG);
  SS = { facs: list.map(n => ({ n, was: n })), info: JSON.parse(JSON.stringify(s.facInfo || {})) };
  $('ssLow').value = lowLimit(); $('ssVal').value = s.val || 'last'; $('ssCover').value = s.cover ?? 30;
  $('ssIn').value = s.inPre || 'CH-'; $('ssOut').value = s.outPre || 'DISP-'; $('ssBack').value = s.backDays ?? 0;
  $('ssAppr').checked = !!s.approval; $('ssLock').value = s.lockDate || ''; $('ssLock').max = srvToday();
  [['Nl', 'nl'], ['Of', 'off']].forEach(([x, c]) => { const r = serOf(c); $('ss' + x + 'Pre').value = r.pre; $('ss' + x + 'Dig').value = String(r.dig || 4); $('ss' + x + 'Next').value = serNext(c).n; }); ssSerEx();
  $('ssFacN').value = ''; $('ssErr').textContent = ''; ssDraw(); $('ssDlg').showModal();
}
$('stkSet').onclick = openStockSet;
$('ssCancel').onclick = () => $('ssDlg').close();
function ssAddFac() {
  const n = $('ssFacN').value.replace(/[,|]/g, ' ').replace(/\s+/g, ' ').trim(); $('ssErr').textContent = '';
  if (!n) return $('ssFacN').focus();
  { const nb = nameBad(n, 'Facility name'); if (nb) return $('ssErr').textContent = nb; }
  if (n.toLowerCase() === DMG.toLowerCase()) return $('ssErr').textContent = `“${DMG}” is kept by the app for damaged stock. Choose another name.`;
  const old = SS.facs.find(x => x.n.toLowerCase() === n.toLowerCase());
  if (old) { if (old.gone) { old.gone = false; ssDraw(); $('ssFacN').value = ''; return; } return $('ssErr').textContent = `“${old.n}” is already in the list.`; }
  SS.facs.push({ n, isNew: true }); SS.info[n] = { type: 'own' }; $('ssFacN').value = ''; ssDraw(); facEdit(SS.facs.length - 1);
}
$('ssFacAdd').onclick = ssAddFac;
$('ssFacN').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ssAddFac(); } };
$('ssFacs').onclick = e => {
  const d = e.target.closest('[data-ssdel]'), u = e.target.closest('[data-ssun]');
  if (d) { const x = SS.facs[+d.dataset.ssdel]; if (x.isNew) SS.facs.splice(+d.dataset.ssdel, 1); else x.gone = true; ssDraw(); }
  if (u) { SS.facs[+u.dataset.ssun].gone = false; ssDraw(); }
  const ed = e.target.closest('[data-ssed]'); if (ed) facEdit(+ed.dataset.ssed);
};
/* One facility: type, marketplace, warehouse ID, state, GSTIN, address; rename; archive. Kept in SS and saved with “Save”. */
const facUsed = n => Object.values(D.txns).some(t => (t.lines || []).some(l => l.loc === n || l.to === n));
const facHas = n => Object.keys(V.stock).some(k => k.endsWith('|' + n) && (V.stock[k] || 0) !== 0);
let FC = null;
function facEdit(i) {
  const x = SS.facs[i]; if (!x) return; const inf = SS.info[x.n] || {};
  FC = { i, arch: !!inf.archived };
  $('facT').textContent = x.isNew ? 'New facility' : 'Facility: ' + x.n;
  $('fcN').value = x.n; $('fcType').value = inf.type || 'own'; $('fcMkt').value = inf.mkt || 'Myntra'; $('fcWh').value = inf.wh || '';
  $('fcState').value = inf.state || ''; $('fcGstin').value = inf.gstin || ''; $('fcAddr').value = inf.addr || ''; $('fcCity').value = inf.city || ''; $('fcPin').value = inf.pin || '';
  $('fcErr').textContent = ''; facDrawArch(); facTypeVis(); $('facDlg').showModal(); $('fcN').focus();
}
function facDrawArch() {
  const x = SS.facs[FC.i], n = x.was || x.n, q = x.isNew ? 0 : ssStock(n), has = !x.isNew && facHas(n);
  $('fcArch').hidden = !!x.isNew; $('fcArch').textContent = FC.arch ? 'Bring back (un-archive)' : 'Archive';
  $('fcArch').className = FC.arch ? '' : 'b-red';
  $('fcStat').textContent = x.isNew ? 'New: it is added when you press Save in Stock settings.' : (FC.arch ? 'Archived: hidden from entry lists, still shown in reports.' : 'Active') + ` · ${num(q)} pcs in stock`
    + (!FC.arch && has ? ' · it can be archived only when its stock is 0' : '');
}
const facTypeVis = () => { $('fcMktW').hidden = $('fcType').value !== 'mkt'; };
$('fcType').onchange = facTypeVis;
$('fcCancel').onclick = () => $('facDlg').close();
$('fcArch').onclick = () => { const x = SS.facs[FC.i], n = x.was || x.n;
  if (!FC.arch && facHas(n)) return $('fcErr').textContent = `${n} still has stock (${num(ssStock(n))} pcs or damaged/negative lines). Transfer it out first, then archive.`;
  FC.arch = !FC.arch; $('fcErr').textContent = ''; facDrawArch(); };
$('facForm').onsubmit = e => {
  e.preventDefault(); const x = SS.facs[FC.i], err = m => { $('fcErr').textContent = m; };
  const n = $('fcN').value.replace(/[,|]/g, ' ').replace(/\s+/g, ' ').trim(), type = $('fcType').value, st = $('fcState').value;
  const g = $('fcGstin').value.toUpperCase().replace(/\s+/g, ''), wh = $('fcWh').value.trim(), pin = $('fcPin').value.trim();
  { const nb = nameBad(n, 'Facility name'); if (nb) return err(nb); }
  if (n.toLowerCase() === DMG.toLowerCase()) return err(`“${DMG}” is kept by the app for damaged stock.`);
  if (SS.facs.some((y, j) => j !== FC.i && !y.gone && y.n.toLowerCase() === n.toLowerCase())) return err(`“${n}” is already a facility.`);
  if (type === 'mkt' && !wh) return err('Enter the marketplace warehouse ID (for example 94035 or 28).');
  if (type === 'mkt' && SS.facs.some((y, j) => j !== FC.i && !y.gone && (SS.info[y.n] || {}).type === 'mkt' && (SS.info[y.n] || {}).mkt === $('fcMkt').value && String((SS.info[y.n] || {}).wh) === wh)) return err(`Warehouse ID ${wh} is already used by another ${$('fcMkt').value} facility.`);
  if (type === 'mkt' && !st) return err('Choose the state of the warehouse.');
  if (g && !st) return err('Choose the state: the GSTIN must match it.');
  if (g && !gstinOk(g)) return err('The GSTIN is not valid (15 characters, the last one is a check digit). Check it.');
  if (g && g.slice(0, 2) !== GST_ST[st]) return err(`This GSTIN is for state code ${g.slice(0, 2)}, but ${st} is ${GST_ST[st]}. Check the state or the GSTIN.`);
  if (pin && !/^[1-9]\d{5}$/.test(pin)) return err('The pincode must be 6 digits.');
  const inf = { type, ...(type === 'mkt' ? { mkt: $('fcMkt').value, wh } : {}), state: st, gstin: g, addr: $('fcAddr').value.trim(), city: $('fcCity').value.trim(), pin, ...(FC.arch ? { archived: true } : {}) };
  if (n !== x.n) { delete SS.info[x.n]; x.n = n; }
  SS.info[n] = inf; $('facDlg').close(); ssDraw();
};

$('ssAging').onclick = () => { $('ssDlg').close(); agSeg = 'set'; lsSet('erpAgSeg', agSeg); location.hash = 'aging'; renderTab(); };
$('ssAll').onclick = () => { $('ssDlg').close(); admSeg = 'set'; location.hash = 'admin/set'; };
function ssSerEx() { [['Nl', 'nl'], ['Of', 'off']].forEach(([x]) => { $('ss' + x + 'Ex').textContent = serFmt({ pre: $('ss' + x + 'Pre').value.trim().toUpperCase(), dig: +$('ss' + x + 'Dig').value }, Math.max(1, parseInt($('ss' + x + 'Next').value) || 1)); }); }
['ssNlPre', 'ssNlDig', 'ssNlNext', 'ssOfPre', 'ssOfDig', 'ssOfNext'].forEach(id => $(id).addEventListener('input', ssSerEx));
$('ssForm').onsubmit = async e => {
  e.preventDefault(); $('ssErr').textContent = '';
  const facs = SS.facs.filter(x => !x.gone).map(x => x.n);
  const busy = SS.facs.filter(x => x.gone && !x.isNew && facHas(x.was || x.n)); // batch 2 bug 84: any stock line (negative too) keeps a facility
  if (busy.length) return $('ssErr').textContent = `${busy.map(x => x.n).join(', ')} still has stock. Transfer it out first.`;
  if (!facs.length) return $('ssErr').textContent = 'Keep at least one storage facility.';
  const series = {}; for (const [x, c] of [['Nl', 'nl'], ['Of', 'off']]) { const pre = $('ss' + x + 'Pre').value.trim().toUpperCase();
    if (!pre || /[_\s]/.test(pre)) return $('ssErr').textContent = 'Code series: the prefix cannot be empty or contain spaces or “_”.';
    if (!/^[A-Z0-9][A-Z0-9-]{0,9}$/.test(pre)) return $('ssErr').textContent = 'Code series: the prefix can have only letters, numbers and “-” (max 10).'; /* P154 */
    { const dg = +$('ss' + x + 'Dig').value || 4, nx = parseInt($('ss' + x + 'Next').value) || 1; if (nx >= 10 ** dg) return $('ssErr').textContent = `Code series: next number ${nx} has more than ${dg} digits. Choose more digits or a smaller number.`; } /* P152 */
    series[c] = { pre, dig: +$('ss' + x + 'Dig').value || 4, next: Math.max(1, parseInt($('ss' + x + 'Next').value) || 1) }; }
  if (series.nl.pre === series.off.pre) return $('ssErr').textContent = 'Code series: “Not live yet” and “Offline only” need different prefixes.';
  const num0 = (id, d, min) => { const v = $(id).value; return v === '' ? d : Math.max(min, parseInt(v) || 0); };
  for (const [id, l] of [['ssLow', 'Low stock alert'], ['ssCover', 'Days of cover'], ['ssBack', 'Back-date days']]) if ($(id).value !== '' && !(+$(id).value >= 0 && Number.isInteger(+$(id).value))) return $('ssErr').textContent = l + ' must be a whole number, 0 or more.'; /* N90 */
  for (const [id, l, mx] of [['ssLow', 'Low stock alert', 100000], ['ssCover', 'Days of cover', 3650], ['ssBack', 'Back-date days', 3650]]) if ($(id).value !== '' && +$(id).value > mx) return $('ssErr').textContent = `${l} must be ${mx} or less.`; /* P153 */
  if ($('ssLock').value && $('ssLock').value > srvToday()) return $('ssErr').textContent = 'Lock date cannot be after today.'; /* P39 */
  for (const id of ['ssIn', 'ssOut']) { const v = $(id).value.trim(); if (v && !/^[A-Za-z0-9-]{1,10}$/.test(v)) return $('ssErr').textContent = 'Challan prefix: up to 10 letters, numbers or “-” only (no spaces or /).'; } /* N89 */
  const data = { ...SET(), facs, low: num0('ssLow', 5, 0), val: $('ssVal').value, cover: num0('ssCover', 30, 1),
    inPre: $('ssIn').value.trim() || 'CH-', outPre: $('ssOut').value.trim() || 'DISP-', backDays: num0('ssBack', 0, 0),
    approval: $('ssAppr').checked, lockDate: $('ssLock').value, series, facInfo: Object.fromEntries(facs.map(n => [n, SS.info[n] || {}])) };
  delete data.id;
  const added = SS.facs.filter(x => x.isNew && !x.gone).map(x => x.n), removed = SS.facs.filter(x => x.gone && !x.isNew).map(x => x.n);
  const renames = SS.facs.filter(x => !x.isNew && !x.gone && x.was && x.was !== x.n), old = SET().facInfo || {};
  { const wasL = renames.map(x => x.was.toLowerCase()), clash = renames.find(x => wasL.includes(String(x.n).toLowerCase())); // A→B together with B→C would put both stocks into one facility
    if (clash) { $('ssErr').textContent = `“${clash.n}” is the old name of another facility you are renaming. Rename one, save, then rename the other.`; return; } }
  if (renames.length && !(await confirm2('Rename ' + renames.map(x => x.was + ' → ' + x.n).join(', ') + '?', 'Every entry, piece ID, product and staff access that says the old name will say the new name.', 'Rename'))) return;
  $('ssSave').disabled = true;
  try {
    /* b4.11: the list is saved first: if it is refused nothing was renamed, and if a rename stops half way, Save again finishes it
       b4.21: setDirty is left alone: values typed on the Settings page and not saved yet stay there */
    await put('settings', 'main', data);
    for (const x of renames) { try { await ssMove(x.was, x.n); } catch (e) { $('ssErr').textContent = `The rename of “${x.was}” to “${x.n}” stopped half way (${failMsg(e)}). Press Save again to finish it.`; return; } logIt(`Renamed facility “${x.was}” to “${x.n}”`); }
    SS.facs.filter(x => !x.gone).forEach(x => { const a = old[x.was || x.n] || {}, b = SS.info[x.n] || {};
      if (!x.isNew && !!a.archived !== !!b.archived) logIt((b.archived ? 'Archived facility ' : 'Brought back facility ') + x.n);
      else if (!x.isNew && JSON.stringify({ ...a, archived: 0 }) !== JSON.stringify({ ...b, archived: 0 })) logIt('Changed details of facility ' + x.n); });
    logIt('Changed stock settings' + (added.length ? ' · added ' + added.join(', ') : '') + (removed.length ? ' · removed ' + removed.join(', ') : ''));
    $('ssDlg').close(); toast('Stock settings saved');
    document.querySelectorAll('select[data-init]').forEach(x => delete x.dataset.init); renderTab();
  } catch (x) { $('ssErr').textContent = failMsg(x); } finally { $('ssSave').disabled = false; }
};
$('sToStock').onclick = openStockSet;
