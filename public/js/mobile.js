/* Phone use: camera scanning (live or photo), install-on-phone guide, bottom navigation. Loaded after extras.js. */

/* ---------- camera scanner ---------- */
const CAM = { inst: null, cb: null, cont: true, held: null, gen: 0 };
const CAM_GAP = 400; // ms without a frame of the label before it counts as gone (about 5 missed frames at 12 per second)
const camFmts = () => { const F = window.Html5QrcodeSupportedFormats || {}; return ['QR_CODE', 'CODE_128', 'CODE_39', 'EAN_13', 'EAN_8', 'UPC_A'].map(k => F[k]).filter(v => v != null); };
function camNorm(t) { t = String(t || '').trim(); if (V.skuBy[t.toLowerCase()] || pcNum(t)) return t; const m = t.match(/[?&](?:sku|code)=([^&#]+)/i); if (m) { try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } } /* T82: a bad % in a QR code is not a crash */ const last = t.split(/[\/\s]/).filter(Boolean).pop(); return last && V.skuBy[last.toLowerCase()] ? last : t; }
const camMsg = (m, cls = '') => { $('camMsg').textContent = m; $('camMsg').className = 'qsmsg ' + cls; };
function camHit(txt) {
  // A label is counted once for as long as it stays in view. The camera decodes about 12 frames a second while a label is in view,
  // so a gap of CAM_GAP ms with no frame of that code means the label has gone (or another one was shown). A second physical
  // label with the same code, shown after that gap, counts again. A different code always counts (and ends the first one's window).
  // (F13-002: the window used to restart on every frame, so two same-code labels swapped within 2 s were counted once.)
  const code = camNorm(txt), now = Date.now(), held = CAM.held; CAM.held = { code, t: now };
  if (held && held.code === code && now - held.t < CAM_GAP) return;
  if (!$('camDlg').open) return;
  const qm = $('qsMsg'), before = qm ? qm.textContent : ''; let ok = false; try { ok = CAM.cb(code) !== false; } catch (e) { console.error(e); }
  // a known code that was not added (piece already scanned, sold, not in stock …): say why, not "not in catalog"
  const known = !!(V.skuBy[code.toLowerCase()] || pcNum(code)), why = !ok && known ? (qm && qm.textContent !== before && /neg/.test(qm.className) ? qm.textContent : 'Not added.') : '';
  try { navigator.vibrate && navigator.vibrate(ok ? 60 : [40, 60, 40]); } catch (e) {}
  const li = document.createElement('li'); li.className = ok ? 'pos' : 'neg'; li.textContent = ok ? '✓ ' + code : known ? '✕ ' + code + ': ' + why : '✕ Not in catalog: ' + code; $('camLog').prepend(li); while ($('camLog').children.length > 6) $('camLog').lastChild.remove();
  camMsg(ok ? (CAM.cont ? 'Added. Scan the next one.' : 'Found.') : known ? why : 'This code is not in the catalog.', ok ? 'pos' : 'neg');
  if (ok && !CAM.cont) setTimeout(closeCam, 350);
}
async function openCam(title, cb, cont = true) {
  if (CAM.inst) { const old = CAM.inst; CAM.inst = null; try { await old.stop(); } catch (e) {} try { old.clear(); } catch (e) {} } /* R284: a scanner still running is stopped first, so its camera is let go */
  const g = ++CAM.gen; CAM.cb = cb; CAM.cont = cont; CAM.held = null; $('camT').textContent = title; $('camLog').innerHTML = ''; $('camView').hidden = false; $('camView').innerHTML = '';
  if (!$('camDlg').open) $('camDlg').showModal(); camMsg('Starting camera…');
  try { await load('scan'); } catch (e) { $('camView').hidden = true; return camMsg('The scanner could not load. Check the internet connection.', 'neg'); }
  if (CAM.gen !== g) return; // closed while the scanner was loading
  let inst = null;
  try {
    inst = CAM.inst = new Html5Qrcode('camView', { formatsToSupport: camFmts(), useBarCodeDetectorIfSupported: true, verbose: false });
    await inst.start({ facingMode: 'environment' }, { fps: 12, qrbox: (w, h) => ({ width: Math.max(120, Math.floor(Math.min(w * .9, 380))), height: Math.max(90, Math.floor(Math.min(h * .55, 220))) }) }, camHit, () => {});
    if (CAM.gen !== g) { try { await inst.stop(); } catch (e) {} try { inst.clear(); } catch (e) {} return; } // the window was closed while the camera was starting: switch it off now
    camMsg('Point the camera at a barcode or QR code.');
  } catch (e) {
    if (CAM.gen !== g) return;
    CAM.inst = null; $('camView').hidden = true;
    camMsg('Live camera is not available in this view. Tap “Take photo of code”: your phone camera opens, snap the code close and sharp, and it is read automatically.');
  }
}
async function closeCam() { CAM.gen++; const i = CAM.inst; CAM.inst = null; if (i) { try { await i.stop(); } catch (e) {} try { i.clear(); } catch (e) {} } if ($('camDlg').open) $('camDlg').close(); }
$('camX').onclick = closeCam;
$('camDlg').addEventListener('close', () => { CAM.gen++; if (CAM.inst) closeCam(); });
$('camPhoto').onchange = async () => {
  const f = $('camPhoto').files[0]; $('camPhoto').value = ''; if (!f) return; camMsg('Reading the photo…');
  let r = null; try { await load('scan'); r = new Html5Qrcode('camFile', { formatsToSupport: camFmts(), useBarCodeDetectorIfSupported: true, verbose: false }); }
  catch (e) { return camMsg('The scanner could not load. Check the internet connection.', 'neg'); } // F20-008: a failed load is not an unreadable photo
  try { camHit(await r.scanFile(f, false)); }
  catch (e) { camMsg('No code found in this photo. Hold the phone 10–15 cm from the label, keep it sharp and try again. QR codes read best from photos.', 'neg'); }
  finally { try { r.clear(); } catch (e) {} }
};
// where the camera can be used
$('qsCam').onclick = () => { if (QS.mode !== 'look' && !$('qsFac').value) return toast('Choose the facility first.'); openCam(QS.mode === 'in' ? 'Scan inward' : QS.mode === 'out' ? 'Scan dispatch' : 'Look up a SKU', c => qsAdd(c), QS.mode !== 'look'); };
$('eCam').onclick = () => openCam('Scan into this ' + TYPE[E.type].n.toLowerCase(), c => { if (!V.skuBy[c.toLowerCase()] && !pcNum(c)) return false; const ok = addScan(c); if (ok) beep(); return ok; });
$('cCam').onclick = () => openCam('Count by scanning', c => skuOfScan(c) ? countScan(c) : false);
$('ovCam').onclick = () => openCam('Find a SKU', c => { const o = skuOfScan(c); if (!o) return false; $('ovQ').value = o.code; LIM.tOv = 100; renderTab(); return true; }, false);

/* ---------- use on phone / install as app ---------- */
const APP_URL = location.origin + '/';
const appUrl = () => /^https:\/\//.test(SET().appUrl || '') ? SET().appUrl : APP_URL;
async function openApp() {
  $('apUrl').value = appUrl(); $('apUrl').readOnly = !admin; $('apSave').hidden = !admin; $('apQr').innerHTML = '';
  $('appDlg').showModal();
  try { await load('qr'); const c = qrCanvas(appUrl(), 6); c.className = 'apqr'; $('apQr').append(c); } catch (e) { $('apQr').innerHTML = '<p class="note">QR could not load.</p>'; }
}
$('appBtn').onclick = openApp; $('apClose').onclick = () => $('appDlg').close();
$('apCopy').onclick = async () => { try { await navigator.clipboard.writeText($('apUrl').value); toast('Link copied'); } catch (e) { $('apUrl').select(); toast('Select and copy the link'); } };
$('apSave').onclick = async () => { const u = $('apUrl').value.trim(); if (!/^https:\/\//.test(u)) return toast('The link must start with https://'); try { await put('settings', 'main', { ...strip(SET()), appUrl: u }); toast('Link saved'); openApp(); } catch (x) { toast(failMsg(x)); } };
$('apTabs').onclick = e => { const b = e.target.closest('[data-os]'); if (!b) return; $('apTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); document.querySelectorAll('#appDlg [data-pane]').forEach(p => p.hidden = p.dataset.pane !== b.dataset.os); };
{ const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent); $('apTabs').querySelector(`[data-os=${ios ? 'ios' : 'android'}]`).click(); }

/* ---------- phone layout: bottom navigation, open on Quick Scan ---------- */
const phone = () => matchMedia('(max-width:700px)').matches;
HOOKS.push(() => document.querySelectorAll('#bnav a').forEach(a => a.classList.toggle('on', a.dataset.t === tab)));
addEventListener('hashchange', () => document.querySelectorAll('#bnav a').forEach(a => a.classList.toggle('on', a.dataset.t === tab)));
/* Phone bottom bar: ONE row. Chat and Tasks are in it whenever the user may open them; two other screens fill the rest of the bar
   (in the bar's order, EDP and Yamuna Ji included); every other screen and More are in More. The bar has as many columns as it
   has buttons, so a label keeps its width at 360 px and 390 px. Runs after the tab gate (refresh) on every render. */
const BN_OTHERS = 2;
function bnFit() {
  const bar = $('bnav'); if (!bar) return;
  const eonOff = bar.classList.contains('eonOff'); let others = 0, shown = 0;
  for (const a of bar.querySelectorAll('a[data-t]')) {
    let show = !a.classList.contains('hide') && !(eonOff && a.hasAttribute('data-eon'));  // the tab gate and the EON links (hidden while EON is closed)
    if (show && a.id !== 'bnChat' && a.id !== 'bnTasks') { if (others < BN_OTHERS) others++; else show = false; }
    a.classList.toggle('bnOver', !show); if (show) shown++;
  }
  bar.style.gridTemplateColumns = `repeat(${shown + 1},minmax(0,1fr))`; // +1: More
}
HOOKS.push(bnFit); addEventListener('hashchange', bnFit); bnFit();
/* v1212b: "More" opens a menu of every screen the user may open (large buttons), plus search, settings and sign out.
   On phones the top tab bar is hidden, so this is the way to the screens that are not in the bottom bar. */
const MN_IC = { dashboard: '⌂', overview: '▦', orders: '◫', reports: '📊', store: '🧵', returns: '↩', finance: '₹', admin: '🛠' };
function openMenu() {
  const eon = eonOpen(); /* same check as the desktop sub-bar: EON screens are listed only when EON is the open company */
  const H = [...document.querySelectorAll('#tabs a[data-t],#topRow a[data-t]')].filter(a => !a.classList.contains('hide') && a.dataset.t !== 'eon' /* UI 1: EON is the sub-bar, not a menu item */ && (eon || !a.closest('#tabs'))).map(a => `<button type="button" data-mt="${a.dataset.t}" class="${a.classList.contains('on') ? 'on' : ''}"><i>${MN_IC[a.dataset.t] || '•'}</i>${esc(a.querySelector('span').textContent)}</button>`);
  if (!eon && eonSubOK) H.unshift('<button type="button" data-mt="eon"><i>⌂</i>EON</button>'); /* the way back to EON from another company: the EON screens are not listed while it is closed */
  if (!document.body.classList.contains('edponly') && coOK('eon')) H.push('<button type="button" data-ma="sjit"><i>📦</i>SJIT</button>'); /* the SJIT link of the top bar: it is not a tab, so it was missing on phones */
  if (!document.body.classList.contains('edponly') || tab === 'yamuna') H.push('<button type="button" data-ma="search"><i>⌕</i>Search</button>');
  H.push('<button type="button" data-ma="set"><i>⚙</i>Settings</button>', '<button type="button" data-ma="out"><i>⏻</i>Sign out</button>');
  $('mnGrid').innerHTML = H.join(''); $('mnDlg').showModal();
}
$('mnDlg').addEventListener('click', e => { if (e.target === $('mnDlg')) $('mnDlg').close(); });
$('mnGrid').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('mnDlg').close();
  if (b.dataset.mt) { location.hash = b.dataset.mt; return; }
  setTimeout(() => { const a = b.dataset.ma; if (a === 'sjit') location.href = '/sjit/'; else if (a === 'search') openPal(); else if (a === 'set') { openSet(true); if (typeof drawNt === 'function') drawNt(); } else if (a === 'out') lockNow(); }, 0); };
$('bnMore').onclick = e => { e.preventDefault(); openMenu(); };
if (!location.hash && phone()) location.hash = 'scan';

/* ---------- turning the phone: some phones (iPhone) keep the page zoomed in after a turn to the side and back.
   The page's own scale is set again after every turn, so it always comes back to fit the screen. ---------- */
{ const vp = document.querySelector('meta[name="viewport"]'), base = vp && vp.content;
  const fit = () => { if (!vp) return; vp.content = base + ',minimum-scale=1'; setTimeout(() => { vp.content = base; scrollTo(scrollX, scrollY); /* F20-010: keep the horizontal position too (the old conditional always reset x to 0) */ dispatchEvent(new Event('resize')); }, 350); };
  addEventListener('orientationchange', fit);
  if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', fit); }
