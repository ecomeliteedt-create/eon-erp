/* Cloudflare bridge: gives the ERP the same claude.use(...) tools it has on claude.ai,
   backed by this site's own /api (Cloudflare Pages Functions + D1). Loaded before core.js. */
(function () {
  'use strict';
  /* P14: 8 s while the tab is seen and used; 30 s after 2 minutes without use; 2 minutes when hidden. Using the app again
     (click, key, focus, tab shown) asks for changes at once. */
  const POLL = 8000, POLL_IDLE = 30000, POLL_HIDDEN = 120000;

  function wall(title, text) {
    let el = document.getElementById('cfWall');
    if (!el) { el = document.createElement('div'); el.id = 'cfWall'; document.body.appendChild(el); }
    el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#f6f7fb;display:flex;align-items:center;justify-content:center;font:15px system-ui,sans-serif;padding:20px';
    el.innerHTML = '<div style="max-width:420px;background:#fff;border:1px solid #dde;border-radius:12px;padding:24px;text-align:center"><h2 style="margin:0 0 8px;color:#101828">' + title + '</h2><p style="color:#556">' + text + '</p><button style="margin-top:8px;padding:9px 18px;border-radius:8px;border:0;background:#4f46e5;color:#fff;font-weight:600;cursor:pointer" data-reload="">Try again</button></div>';
  }
  // Sign-in screen: user name + PIN, checked on the server.
  function loginScreen(msg) {
    let el = document.getElementById('cfWall');
    if (!el) { el = document.createElement('div'); el.id = 'cfWall'; (document.body || document.documentElement).appendChild(el); }
    el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:linear-gradient(160deg,#eef2ff,#f6f7fb);display:flex;overflow-y:auto;font:15px system-ui,sans-serif;padding:20px'; /* v1211v: scrolls on a short screen; the form is centred by margin:auto */
    el.innerHTML = '<form id="cfLg" autocomplete="on" style="margin:auto;width:100%;max-width:360px;background:#fff;border:1px solid #dde;border-radius:16px;padding:28px 24px;box-shadow:0 10px 30px rgba(30,40,90,.08)">'
      + '<div id="cfLogo" style="display:flex;justify-content:center;align-items:center;height:126px;overflow:hidden"><span style="font-size:30px">📦</span></div><h2 id="cfCo" style="margin:6px 0 2px;text-align:center;color:#101828">Store ERP</h2><p style="color:#667;text-align:center;margin:0 0 18px">Sign in with your name and PIN</p>'
      + '<label style="display:block;font-weight:600;font-size:13px;color:#445">Name<input id="cfName" name="username" autocomplete="username" required style="display:block;width:100%;box-sizing:border-box;margin:6px 0 14px;padding:11px 12px;border:1px solid #ccd;border-radius:10px;font-size:16px"></label>'
      + '<label style="display:block;font-weight:600;font-size:13px;color:#445">PIN<input id="cfPin" name="password" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="current-password" required style="display:block;width:100%;box-sizing:border-box;margin:6px 0 6px;padding:11px 12px;border:1px solid #ccd;border-radius:10px;font-size:18px;letter-spacing:4px"></label>'
      + '<label style="display:flex;gap:8px;align-items:center;font-size:14px;color:#445;margin:6px 0 2px;cursor:pointer"><input type="checkbox" id="cfKeep"> Keep me signed in on this device (30 days)</label>'
      + '<p id="cfErr" style="color:#c62828;min-height:20px;margin:4px 0 8px;font-size:14px"></p>'
      + '<button id="cfGo" style="width:100%;padding:12px;border-radius:10px;border:0;background:#4f46e5;color:#fff;font-weight:700;font-size:16px;cursor:pointer">Sign in</button></form>';
    const f = el.querySelector('#cfLg'), er = el.querySelector('#cfErr');
    const showBrand = (logo, co) => { if (logo) { const L = el.querySelector('#cfLogo'); L.innerHTML = ''; const im = document.createElement('img'); im.src = logo; im.alt = co || 'Logo'; im.style.cssText = 'max-width:220px;max-height:110px;object-fit:contain;border-radius:12px;background:#000;padding:8px 14px'; L.appendChild(im); } if (co) el.querySelector('#cfCo').textContent = co; };
    try { showBrand(localStorage.getItem('erpLogo'), ''); } catch (e) {}
    fetch('/api/brand', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).then(j => { if (j) showBrand(j.logo, j.company); }).catch(() => {});
    er.textContent = msg || '';
    try { const last = localStorage.getItem('erpLastName'); const fc = id => setTimeout(() => { if (!el.contains(document.activeElement)) el.querySelector(id).focus(); }, 50); /* v1211w: never move the cursor away from a box the person is already typing in */ if (last) { if (!el.querySelector('#cfName').value) el.querySelector('#cfName').value = last; fc('#cfPin'); } else fc('#cfName'); } catch (e) {}
    f.onsubmit = async e => {
      e.preventDefault(); er.textContent = ''; const b = el.querySelector('#cfGo'); b.disabled = true; b.textContent = 'Signing in…';
      const name = el.querySelector('#cfName').value.trim(), pin = el.querySelector('#cfPin').value.trim();
      try {
        const r = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, pin, keep: el.querySelector('#cfKeep').checked }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { er.textContent = r.status === 401 ? (window.srvText ? window.srvText('Wrong name or PIN') : 'Wrong name or PIN.') : (j.error && j.error.message) ? (window.srvText ? window.srvText(j.error.message) : j.error.message) : 'Could not sign in. Try again.'; el.querySelector('#cfPin').value = ''; b.disabled = false; b.textContent = 'Sign in'; return; }
        try { localStorage.setItem('erpOp', j.op); localStorage.setItem('erpLastName', name); localStorage.setItem('erpLastAct', String(Date.now())); sessionStorage.setItem('erpSess', JSON.stringify({ k: 'op', id: j.op, at: Date.now() })); } catch (x) {}
        location.reload();
      } catch (x) { er.textContent = 'No internet connection. Try again.'; b.disabled = false; b.textContent = 'Sign in'; }
    };
  }
  /* ---------- auto sign-out after N minutes without use (Settings → Auto sign-out) ----------
     The minutes and the last use are kept on this device, so it also works when the browser was closed. */
  // The auto sign-out is never shorter than 1 hour (0 = off), also when an older, smaller number is saved on the device or in Settings.
  window.cfIdleMin = v => { const m = Math.max(0, +v || 0); return m ? Math.max(60, m) : 0; };
  window.cfIdleText = m => m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minutes`;
  const idleMin = () => { try { return cfIdleMin(localStorage.getItem('erpIdle')); } catch (e) { return 0; } };
  const lastUse = () => { try { return +localStorage.getItem('erpLastAct') || 0; } catch (e) { return 0; } };
  const idleOver = () => { const m = idleMin(), t = lastUse(); return m > 0 && t > 0 && Date.now() - t > m * 60000; };
  let idleOut = false; const idleAtStart = idleMin();
  try { if (localStorage.getItem('erpOp') && idleOver()) idleOut = true; else localStorage.setItem('erpLastAct', String(Date.now())); } catch (e) {} // opening the app counts as use
  const idleMsg = m => `Signed out: the app was not used for ${cfIdleText(m)}. Please sign in again.`;
  async function idleSignOut(m) {
    try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }); } catch (e) {}
    try { ['erpOp', 'erpRemember', 'erpLastName', 'erpNotified', 'erpEdpDraft'].forEach(k => localStorage.removeItem(k)); sessionStorage.removeItem('erpSess'); } catch (e) {} /* P48/P49; F14-003: unsaved EDP drafts go too */
    await cacheDrop(); outShown = true; document.querySelectorAll('dialog[open]').forEach(d => { try { d.close(); } catch (e) {} });
    loginScreen(idleMsg(m));
  }
  window.cfIdleOut = m => idleSignOut(m || idleMin());
  // The app keeps who is signed in for this tab; set it before the app starts.
  try { const op = localStorage.getItem('erpOp'); if (op && !idleOut) sessionStorage.setItem('erpSess', JSON.stringify({ k: 'op', id: op, at: Date.now() })); } catch (e) {}
  /* ---------- copy of the data on this device (opens the app without waiting for the server) ----------
     Kept per signed-in user and rights; only changes since the copy are fetched. Removed on sign-out. */
  /* c1.0 / c1.6: 'erpCache2': copies made before the server stopped sending prices to users without "see prices" are not opened again */
  try { localStorage.removeItem('erpCache1'); } catch (e) {}
  const CK = 'erpCache2', whoNow = () => { try { return localStorage.getItem('erpOp') || ''; } catch (e) { return ''; } };
  let idbP = null;
  const idb = () => idbP || (idbP = new Promise((res, rej) => { const q = indexedDB.open('erp-cache', 1); q.onupgradeneeded = () => q.result.createObjectStore('c'); q.onsuccess = () => res(q.result); q.onerror = () => { idbP = null; rej(q.error); }; q.onblocked = () => { idbP = null; rej(new Error('blocked')); }; })); // batch 2 bug 67: a failed open is tried again next time, not kept
  const idbDo = (mode, f) => idb().then(d => new Promise((res, rej) => { const t = d.transaction('c', mode), r = f(t.objectStore('c')); t.oncomplete = () => res(r && r.result); t.onerror = t.onabort = () => rej(t.error); }));
  const cacheDrop = () => { try { localStorage.removeItem(CK); } catch (e) {} return idbDo('readwrite', st => st.delete('v1')).catch(() => {}); };
  // the copy's change number, readable at once, so the first request can ask for changes only
  let cacheHint = null;
  try { const h = JSON.parse(localStorage.getItem(CK) || 'null'); if (h && h.who === whoNow() && h.seq > 0 && window.indexedDB) cacheHint = h; } catch (e) {}
  const cacheP = cacheHint ? idbDo('readonly', st => st.get('v1')).then(c => c && c.who === cacheHint.who && c.seq === cacheHint.seq && c.me && c.cols ? c : null).catch(() => null) : Promise.resolve(null);
  window.cfLogout = async () => {
    try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }); } catch (e) {}
    try { ['erpOp', 'erpRemember', 'erpLastName', 'erpNotified', 'erpOvF'].forEach(k => localStorage.removeItem(k)); sessionStorage.removeItem('erpSess'); // R198: the overview filters go too
      Object.keys(localStorage).filter(k => k.startsWith('edpDraft') || k.startsWith('erpEdpDraft')).forEach(k => localStorage.removeItem(k)); /* R198 / F14-003: unsaved EDP notes (key erpEdpDraft) are not left on a shared device */ } catch (e) {} /* P48/P49 */
    await cacheDrop(); location.reload();
  };

  function err(code, msg) { const e = new Error(msg || code); e.code = code; return e; }

  async function api(path, opt) {
    opt = opt || {};
    let r;
    // R2-12: a request on a weak phone signal could hang for minutes and block every later save and poll. Give up after 45 s; it then counts as unavailable (saves retry).
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const tm = ac ? setTimeout(() => ac.abort(), 45000) : null;
    try {
      r = await fetch('/api/' + path, Object.assign({ credentials: 'same-origin', cache: 'no-store', redirect: 'follow', signal: ac ? ac.signal : undefined }, opt,
        { headers: Object.assign({ 'content-type': 'application/json' }, opt.headers || {}) }));
    } catch (e) { throw err('unavailable', 'network'); } finally { clearTimeout(tm); }
    // Cloudflare Access sends a redirect when the sign-in has run out.
    if (r.status === 401) { signedOut(); throw err('unauthenticated'); }
    if (!r.ok) {
      let j = null; try { j = await r.json(); } catch (e) {}
      const c = j && j.error && j.error.code;
      // Each reason keeps its own code, so the app can say what really went wrong.
      const ex = err(r.status === 403 ? 'permission_denied' : r.status === 413 ? 'too_large' : r.status === 409 ? 'aborted' : r.status === 400 ? 'invalid_argument' : r.status === 429 ? 'rate_limited' : c || 'unavailable', j && j.error && j.error.message);
      if (c === 'owner_needed') { ex.serverCode = c; ex.groups = j.error.groups || []; } // owner decision: the groups whose new owner the admin must choose
      throw ex;
    }
    return r;
  }
  window.cfApi = api; // signed-in requests for screens with their own routes (team chat)
  window.cfSerial = async (n, k) => (await api('serial', { method: 'POST', body: JSON.stringify({ n, k: k || 'piece' }) })).json();
  // The invoice number of a challan: taken on the server with its record, kept, and the same every time.
  window.cfInvoice = async (id, fy, txn, date) => { const r = await (await api('invoice', { method: 'POST', body: JSON.stringify({ id, fy, txn, date }) })).json(); if (r && r.no) setDoc('inv', id, JSON.stringify(r), r.at); return r; };
  // A short lock all devices see (Give IDs): true when this device got it.
  window.cfLock = async (k, free) => (await (await api('lock', { method: 'POST', body: JSON.stringify(free ? { k, free: true } : { k, ms: 300000 }) })).json()).ok;
  // Admin backup: every bill photo, 100 at a time.
  // T79: the number counters (piece IDs, GST invoice numbers) are in the backup; a restore only raises them
  window.cfCounters = async () => (await (await api('counters')).json()).counters;
  window.cfRestoreCounters = async c => { await api('counters', { method: 'POST', body: JSON.stringify({ counters: c }) }); };
  window.cfAtt = async () => { const out = {}; let after = '', more = true; while (more) { const j = await (await api('att?after=' + encodeURIComponent(after))).json(); j.docs.forEach(([id, d]) => { out[id] = d; after = id; }); more = j.more && j.docs.length; } return out; };
  let outShown = false;
  function signedOut() {
    if (outShown) return; outShown = true;
    try { localStorage.removeItem('erpOp'); sessionStorage.removeItem('erpSess'); } catch (e) {}
    document.querySelectorAll('dialog[open]').forEach(d => { try { d.close(); } catch (e) {} }); /* c3.12: an open window stayed above the sign-in form, which then took no typing */
    cacheDrop(); loginScreen(wasIn ? 'Please sign in again.' : '');
  }

  /* ---------- who am I ---------- */
  let meP = null, wasIn = false;
  const getMe = () => meP || (meP = api('me').then(r => r.json()).then(j => { wasIn = true; if (j && j.ai === false) { window.cfAi = false; const b = document.getElementById('dbAiBtn'); if (b) b.hidden = true; } return j; })); /* P4 */
  // The device copy's user answers first; the server's answer is checked as soon as it comes (another user or new rights: start again without the copy).
  let meFast = null;
  const sameMe = (a, b) => a.id === b.id && a.op === b.op && a.name === b.name && a.role === b.role && a.level === b.level && (a.lv || null) === (b.lv || null) && !!a.super === !!b.super && a.write === b.write && a.admin === b.admin;
  async function meFirst() {
    if (meFast) return meFast;
    const c = await cacheP;
    if (!c) return getMe();
    meFast = c.me;
    getMe().then(real => { if (!sameMe(real, c.me)) cacheDrop().then(() => location.reload()); }, () => {}); // signed out: the api call already shows the sign-in screen
    return meFast;
  }

  /* ---------- shared data (same shape as claude.ai's db) ---------- */
  // cols: the records as text; at: when each was last saved (the server's clock), used to spot
  // someone else's newer save and to ignore an older copy that arrives late; P: parsed records, parsed once.
  const S = { seq: 0, cols: {}, at: {}, self: {}, own: {}, P: {}, subs: {}, loaded: false, level: null, lv: null, fails: 0, down: false };
  const setDoc = (col, id, data, at) => {
    const c = S.cols[col] || (S.cols[col] = {}), p = S.P[col] || (S.P[col] = {}), k = col + '|' + id;
    if (data == null) { delete c[id]; delete S.at[k]; } else { c[id] = data; if (at) S.at[k] = at; }
    delete p[id];
  };
  const snapOf = col => {
    const m = S.cols[col] || {}, P = S.P[col] || (S.P[col] = {});
    return { docs: Object.keys(m).map(id => ({ id, exists: true, data: () => { let o = P[id]; if (!o) { o = P[id] = JSON.parse(m[id]); const a = S.at[col + '|' + id]; if (a) Object.defineProperty(o, '_at', { value: a, enumerable: true, writable: true }); } return o; } })), metadata: { fromCache: !S.loaded } };
  };
  function emit(col) { (S.subs[col] || []).forEach(s => { try { s.ok(snapOf(col)); } catch (e) { console.error(e); } }); }
  let pulling = null, pollT = null;
  /* c4.5: collections changed by a pull that broke between two pages; they are drawn by the next pull that gets through */
  const pend = new Set();
  // The first full data load starts as soon as this file loads, together with "who am I", instead of after it.
  let preSync = null;
  /* P13: ask from the copy's number only when the copy really opens; a missing copy asks for everything once. */
  let preSince = cacheHint ? cacheHint.seq : 0;
  /* v1211v: only on a device that was signed in (no 401 on the sign-in screen) */
  if (whoNow() || /^(localhost|127\.)/.test(location.hostname)) try { preSync = cacheP.then(c => { preSince = c ? c.seq : 0; return fetch('/api/sync?since=' + preSince, { credentials: 'same-origin', cache: 'no-store' }); }).then(r => r.ok ? r.json() : null).catch(() => null); } catch (e) {}
  // save the copy a little after changes stop
  let saveT = null;
  function cacheSave() {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      if (!S.loaded || !S.me || !window.indexedDB) return; const who = whoNow(); let seq = 0;
      // batch 2 bug 68: seq is read in the same synchronous step as the records it describes (the put copies them at once)
      idbDo('readwrite', st => { seq = S.seq; return st.put({ who, seq, me: S.me, level: S.level, lv: S.lv, cols: S.cols, at: S.at, t: Date.now() }, 'v1'); })
        .then(() => { try { localStorage.setItem(CK, JSON.stringify({ who, seq })); } catch (e) {} }).catch(() => {});
    }, 1500);
  }
  function pull() {
    if (pulling) return pulling;
    pulling = (async () => {
      const changed = pend; let first = !S.loaded;
      try {
        if (first && S.seq === 0) {
          const c = await cacheP;
          if (c && !S.loaded) { S.cols = c.cols; S.at = c.at || {}; S.P = {}; S.seq = c.seq; S.level = c.level || S.level; S.lv = c.lv || S.lv; S.loaded = true;
            Object.keys(S.subs).forEach(emit); first = false; } // show the copy now; the changes since it follow below
        }
        let more = true;
        while (more) {
          let j = null; if (preSync && S.seq === preSince) { j = await preSync; preSync = null; }
          if (!j || !Array.isArray(j.docs)) j = await (await api('sync?since=' + S.seq)).json();
          if ((S.level && j.level && j.level !== S.level) || (S.lv && j.lv && j.lv !== S.lv)) { await cacheDrop(); location.reload(); return; } // role changed: load again with the new rights
          S.level = j.level || S.level; S.lv = j.lv || S.lv;
          for (const [col, id, data, at] of j.docs) {
            if (data != null && at && (S.at[col + '|' + id] || 0) > at) continue; // this device already has a newer copy (its own save); a deletion always goes through
            setDoc(col, id, data, at);
            changed.add(col);
          }
          S.seq = j.seq; more = !!j.more;
          if (j.now) clockCheck(j.now);
        }
        const wasFirst = !S.loaded || first; S.loaded = true; S.fails = 0; if (changed.size || wasFirst) cacheSave();
        if (S.down) { S.down = false; const st = document.getElementById('status'); if (st) st.style.display = 'none'; const sy = document.getElementById('sync'); if (sy) sy.textContent = '● Live'; }
        const draw = new Set(changed); changed.clear();
        Object.keys(S.subs).forEach(col => { if (first || draw.has(col)) emit(col); });
      } catch (e) {
        if (e.code === 'unauthenticated') return;
        S.fails++;
        if (S.fails === 4 && !S.down) { S.down = true; Object.values(S.subs).flat().forEach(s => { try { s.bad && s.bad(e); } catch (x) {} }); }
      } finally { pulling = null; }
    })();
    return pulling;
  }
  // The device clock decides the default entry date: warn when it is far from the server's.
  let clockWarned = false;
  function clockCheck(now) {
    const off = Date.now() - now; window.cfClockOff = off;
    if (clockWarned || Math.abs(off) < 10 * 60000) return; clockWarned = true;
    const b = document.createElement('div'); b.setAttribute('role', 'alert');
    b.style.cssText = 'position:fixed;left:12px;right:12px;top:12px;z-index:99998;background:#fff4e5;color:#7a4100;border:1px solid #f0b35a;border-radius:10px;padding:10px 14px;font:600 14px system-ui;box-shadow:0 6px 20px rgba(0,0,0,.15)';
    b.textContent = '⚠ This device\'s date / time is wrong by about ' + Math.round(Math.abs(off) / 60000) + ' minutes (' + (off > 0 ? 'ahead' : 'behind') + '). Fix it in the phone / PC settings, or entry dates will be wrong. Tap to close.';
    b.onclick = () => b.remove(); document.body.appendChild(b);
  }
  window.cfPull = () => pull();
  /* P51: the activity log is not in the first load; Activity log and backups fetch it once here. */
  let logsP = null;
  window.cfLoadLogs = () => logsP || (logsP = (async () => {
    let before = null, bid = '';
    for (let page = 0; page < 500; page++) { // the log comes in pages of 500, newest first
      const j = await (await api('logs?limit=500' + (before != null ? '&before=' + before + '&bid=' + encodeURIComponent(bid) : ''))).json();
      for (const [id, data, at] of j.docs || []) if (!(at && (S.at['log|' + id] || 0) > at)) setDoc('log', id, data, at);
      if (!j.more || !(j.docs || []).length) break;
      { const last = j.docs[j.docs.length - 1]; before = last[2] || 0; bid = last[0]; } // the next page starts after this row (time, then id): rows saved in the same moment are not skipped
    }
    emit('log'); cacheSave(); return true;
  })().catch(e => { logsP = null; throw e; }));
  /* Admin company access: the newest lines of the activity log, asked for after a save whose log line the server writes (access changes). */
  window.cfNewLogs = async () => { try { const j = await (await api('logs?limit=30')).json(); for (const [id, data, at] of j.docs || []) if (!(at && (S.at['log|' + id] || 0) > at)) setDoc('log', id, data, at); emit('log'); } catch (e) {} };
  function loop() {
    clearTimeout(pollT);
    const idle = Date.now() - lastUse() > 120000;
    // R2-12: the next poll is set now, not after pull() ends, so a slow request cannot stop the live updates (pull() reuses a request still running).
    pollT = setTimeout(() => { pull(); loop(); }, document.hidden ? POLL_HIDDEN : (S.fails ? Math.min(60000, POLL * 2 ** S.fails) : idle ? POLL_IDLE : POLL));
  }
  let wasIdleAt = 0; ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { const t = Date.now(); if (t - wasIdleAt > 30000 && t - lastUse() > 120000) { wasIdleAt = t; setTimeout(() => { pull(); loop(); }, 0); } }, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { pull(); loop(); } });
  window.addEventListener('focus', () => pull());
  window.addEventListener('online', () => pull());

  // Saves are grouped: many saves in a row (import, restore) go to the server together.
  let queue = [], flushT = null;
  function enqueue(op) {
    return new Promise((res, rej) => {
      queue.push({ op, res, rej });
      if (queue.length >= 200 && !op.g) flushQ(); else if (!flushT) flushT = setTimeout(flushQ, 25);
    });
  }
  async function send(batch, rid) {
    const bulk = !!window.cfBulk;
    const ops = batch.map(({ op }) => {
      const o = { col: op.col, id: op.id }; if (op.del) o.del = true; else o.data = op.data;
      const k = op.col + '|' + op.id;
      /* b1.17: only while the copy here is still my own save; after someone else's newer save came in, the old time goes as it is (the server then says so) */
      if (op.base && !bulk) { let base = op.base; if ((S.self[k] || []).includes(base) && S.at[k] && S.at[k] === S.own[k]) base = S.at[k]; o.base = base; } // my own earlier save is not a conflict
      return o;
    });
    // T57: the same request id goes with every try of this save, so a try whose answer was lost is not saved twice
    const pk = window.cfOwnerPicks ? { picks: window.cfOwnerPicks } : {}; // owner decision: the new owner of each group, set by the admin for this save only
    const j = await (await api('write', { method: 'POST', body: JSON.stringify(bulk ? { ops, bulk: true, rid } : { ops, rid, ...pk }) })).json();
    const changed = new Set(), saved = {};
    (j.saved || []).forEach(([col, id, data]) => saved[col + '|' + id] = data);
    batch.forEach(({ op }) => {
      const k = op.col + '|' + op.id, was = S.at[k];
      if (was) (S.self[k] = (S.self[k] || []).concat(was).slice(-20));
      let d = saved[k] || op.data;
      /* b1.11: a new PIN goes to the server as digits; they are not kept in the data here or in the device copy */
      if (op.col === 'ops' && !op.del && d && (d.pin != null || d.salt != null)) { d = Object.assign({}, d); delete d.pin; delete d.salt; }
      setDoc(op.col, op.id, op.del ? null : JSON.stringify(d), j.at); if (j.at) S.own[k] = j.at;
      changed.add(op.col);
    });
    Object.keys(saved).forEach(k => { const [col, id] = k.split('|'); if (!batch.some(b => b.op.col === col && b.op.id === id)) { setDoc(col, id, JSON.stringify(saved[k]), j.at); changed.add(col); } });
    changed.forEach(col => { if (S.subs[col]) emit(col); });
    cacheSave(); batch.forEach(b => b.res());
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // No network / server busy: try again a few times before giving up (a save sends whole records, so sending twice is safe).
  async function sendRetry(batch) {
    const rid = 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    for (let i = 0; ; i++) {
      try { return await send(batch, rid); }
      catch (e) { if (e.code !== 'unavailable' || i >= 3) throw e; await wait(1000 * 2 ** i); }
    }
  }
  async function flush() {
    clearTimeout(flushT); flushT = null;
    let n = Math.min(200, queue.length); while (n < queue.length && n < 500 && queue[n].op.g && queue[n].op.g === queue[n - 1].op.g) n++; // keep a group in one request
    const batch = queue.splice(0, n); if (!batch.length) return;
    try { await sendRetry(batch); }
    catch (e) {
      if (batch.length > 1 && ['invalid_argument', 'permission_denied', 'aborted', 'too_large'].includes(e.code)) {
        // One bad save should not sink the rest: send them again one save at a time. Records saved together
        // (putMany: a challan with its prices and buy prices) stay together, so a refused challan changes nothing.
        const groups = []; const byG = {};
        for (const b of batch) { const g = b.op.g; if (g) { if (!byG[g]) groups.push(byG[g] = []); byG[g].push(b); } else groups.push([b]); }
        for (const grp of groups) { try { await sendRetry(grp); } catch (x) { grp.forEach(b => b.rej(x)); } }
      } else batch.forEach(b => b.rej(e));
    }
    if (queue.length && !flushT) flushT = setTimeout(flushQ, 0);
  }
  let chain = Promise.resolve();
  const flushQ = () => { clearTimeout(flushT); flushT = null; chain = chain.then(flush, flush); return chain; };

  const db = {
    collection(col) {
      return {
        doc(id) {
          return {
            // data._at (from the copy that was edited) goes along, so the server can refuse a save over someone else's newer one
            set: (data, o) => { const d = JSON.parse(JSON.stringify(data)), base = d._at; delete d._at; return enqueue({ col, id: String(id), data: d, base, g: o && o.g }); },
            // batch 2 bug 61: the delete carries the copy's server time, so the server refuses it when someone saved a newer copy
            delete: o => enqueue({ col, id: String(id), del: true, base: S.at[col + '|' + id], g: o && o.g }),
            get: async () => {
              const j = await (await api('doc/' + encodeURIComponent(col) + '/' + encodeURIComponent(id))).json();
              if (j.exists && j.at && j.data && typeof j.data === 'object') Object.defineProperty(j.data, '_at', { value: j.at, enumerable: true, writable: true });
              return { exists: j.exists, id: String(id), data: () => j.data };
            }
          };
        },
        onSnapshot(ok, bad) {
          (S.subs[col] = S.subs[col] || []).push({ ok, bad });
          if (S.loaded) setTimeout(() => emit(col), 0);
          else if (!pollT) { pollT = 1; setTimeout(() => { pull().then(loop); }, 0); }
          return () => { S.subs[col] = (S.subs[col] || []).filter(s => s.ok !== ok); };
        }
      };
    }
  };

  /* ---------- user ---------- */
  const userCap = me => ({
    id: async () => me.id,
    isOwner: async () => true, // the signed-in user's own role (admin / staff / viewer) is applied by the app
    canEdit: async () => !!me.admin,
    isSuper: () => !!me.super,
    can: async p => p === 'data.write' ? !!me.write : true,
    async profiles(ids, o) {
      const team = S.cols.team || {}, ops = S.cols.ops || {}, out = {};
      (ids || []).forEach(id => {
        let nm = String(id);
        if (nm.startsWith('op:')) { try { nm = ops[nm.slice(3)] ? JSON.parse(ops[nm.slice(3)]).name : nm.slice(3); } catch (e) {} }
        const p = { id, name: nm };
        if (o && o.roles) {
          let t = null; try { t = team[id] ? JSON.parse(team[id]) : null; } catch (e) {}
          p.roles = id === me.id && me.owner ? ['owner'] : t && t.active !== false ? [{ admin: 'editor', staff: 'contributor', viewer: 'viewer' }[t.role] || 'contributor'] : [];
        }
        out[id] = p;
      });
      return out;
    },
    async search(q) {
      q = String(q || '').trim().toLowerCase();
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q) ? [{ id: q, name: q }] : [];
    }
  });

  /* ---------- downloads ---------- */
  const downloads = {
    async save({ filename, data, mimeType }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType || 'application/octet-stream' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename || 'download';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      return true;
    }
  };

  /* ---------- AI (Claude, through the server; the key stays on the server) ---------- */
  const toB64 = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(b); });
  async function sample(prompt, o) {
    o = o || {};
    const images = [];
    for (const im of o.images || []) {
      if (im instanceof Blob) images.push({ type: im.type || 'image/jpeg', data: await toB64(im) });
      else if (typeof im === 'string' && im.startsWith('data:')) images.push({ type: im.slice(5, im.indexOf(';')), data: im.split(',')[1] });
    }
    const r = await api('ai', { method: 'POST', body: JSON.stringify({ prompt: String(prompt), images, tier: o.modelTier || '' }) });
    const rd = r.body.getReader(), dec = new TextDecoder();
    let txt = '';
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      txt += dec.decode(value, { stream: true });
      const k = txt.indexOf('\u0000ERR:'); if (k >= 0) throw err(txt.slice(k + 5).trim() || 'unavailable');
      if (o.onText) try { o.onText(txt); } catch (e) {}
    }
    return { text: txt };
  }
  sample.limits = async () => ({ images: true });

  /* ---------- claude.use ---------- */
  window.claude = {
    async use(name) {
      if (name === 'downloads') return downloads;
      if (name === 'desktop') return null;
      if (idleOut) { if (!outShown) { outShown = true; idleSignOut(idleAtStart); } return new Promise(() => {}); } // not used for too long: sign in again before anything is shown
      let me;
      try { me = await meFirst(); S.me = S.me || me; }
      catch (e) {
        if (e.code !== 'unauthenticated') wall('Server not reachable', 'The ERP server could not be reached. Check the internet connection and try again.');
        return new Promise(() => {}); // stop here: never fall back to saving on this device only
      }
      if (me.op) { try { if (localStorage.getItem('erpOp') !== me.op) { localStorage.setItem('erpOp', me.op); sessionStorage.setItem('erpSess', JSON.stringify({ k: 'op', id: me.op, at: Date.now() })); location.reload(); return new Promise(() => {}); } } catch (e) {} }
      if (name === 'user') return userCap(me);
      if (name === 'db') { S.level = me.level; S.lv = me.lv || null; return db; }
      if (name === 'sample') return me.write ? sample : null;
      return null;
    }
  };
})();

// Installed app (Add to Home screen): register the app shell so phones open it as an app.
if ('serviceWorker' in navigator && location.protocol === 'https:') window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
// The page opened from the saved copy and a newer version has just arrived: offer to load it.
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => {
  if (!e.data || e.data.erp !== 'new-version' || document.getElementById('cfNew')) return;
  const b = document.createElement('div'); b.id = 'cfNew'; b.setAttribute('role', 'status');
  b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:76px;z-index:99990;display:flex;gap:10px;align-items:center;background:#1f2937;color:#fff;border-radius:999px;padding:8px 8px 8px 16px;font:600 14px system-ui;box-shadow:0 8px 24px rgba(0,0,0,.3)';
  b.innerHTML = '<span>✨ New version ready</span><button type="button" style="background:#4f46e5;color:#fff;border:0;border-radius:999px;padding:6px 14px;font-weight:700;cursor:pointer">Refresh</button><button type="button" aria-label="Later" style="background:none;border:0;color:#fff;font-size:16px;cursor:pointer;padding:4px 8px">✕</button>'; /* N83: can be closed */
  const [rf, x] = b.querySelectorAll('button'); rf.onclick = () => location.reload(); x.onclick = () => b.remove();
  const inst = document.getElementById('cfInst'); if (inst) inst.remove(); /* N80: no two bars on top of each other */
  (document.body || document.documentElement).appendChild(b);
});
// Android / desktop Chrome: offer an "Install app" button when the browser allows it.
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); const ask = e; window.cfInstAsk = e;
  /* B4/B45: the pill no longer sits over the page: once closed it stays away for 30 days, and it goes by itself after 20 seconds (Settings has an Install button too) */
  let no0 = 0; try { no0 = +localStorage.getItem('cfInstNo') || 0; } catch (x) {}
  if (document.getElementById('cfInst') || Date.now() - no0 < 30 * 864e5) return;
  const b = document.createElement('div'); b.id = 'cfInst';
  b.style.cssText = 'position:fixed;right:12px;bottom:76px;z-index:9999;display:flex;gap:6px;align-items:center;background:#000;color:#e8c46a;border:1px solid #e8c46a;border-radius:999px;padding:6px 6px 6px 14px;font:600 14px system-ui;box-shadow:0 8px 24px rgba(0,0,0,.3)';
  b.innerHTML = '<span>📲 Install app</span><button type="button" style="background:#e8c46a;color:#000;border:0;border-radius:999px;padding:6px 12px;font-weight:700;cursor:pointer">Install</button><button type="button" aria-label="Not now" style="background:none;border:0;color:#e8c46a;font-size:16px;cursor:pointer;padding:4px 8px">✕</button>';
  const [, go, no] = b.children;
  go.onclick = async () => { b.remove(); ask.prompt(); try { await ask.userChoice; } catch (x) {} };
  no.onclick = () => { b.remove(); try { localStorage.setItem('cfInstNo', String(Date.now())); } catch (x) {} };
  document.body.appendChild(b); setTimeout(() => b.remove(), 20000);
});
window.addEventListener('appinstalled', () => { const b = document.getElementById('cfInst'); if (b) b.remove(); });

/* T2: no inline event handlers (the Content-Security-Policy blocks them). Photos that do not load, and the "Try again" button. */
document.addEventListener('error', e => { const t = e.target; if (!t || t.tagName !== 'IMG' || !t.dataset || !t.dataset.fb) return;
  if (t.dataset.fb === 'thumb') { if (t.dataset.full) { t.src = t.dataset.full; t.removeAttribute('data-full'); } else t.outerHTML = '<span class="th ' + (t.dataset.cls || '') + '">📷</span>'; }
  else if (t.dataset.fb === 'skn') t.outerHTML = '<div class="skn">📷<small>Photo did not load</small></div>';
  else if (t.dataset.fb === 'gph') t.outerHTML = '<div class="gph">📷<br>Photo link broken</div>'; }, true);
document.addEventListener('click', e => { if (e.target && e.target.closest && e.target.closest('[data-reload]')) location.reload(); });
