/* ---------- Yamuna Ji company (YJ): loaded only when the company is opened ----------
   This small file is all that EON's normal page load carries. The first time the user opens Yamuna Ji it loads
   css/yj.css and the files in js/yj/ (shared calculations, helpers, shell, one file per feature area), then hands over to
   the shell (YJ.route). Every file carries the page's ?v= so the service worker and the browser keep them like the rest.
   Loaded after tasks.js. */
(function () {
  const AREAS = ['masters-party', 'masters-items', 'grey-inward', 'purchase-bills', 'mill-outward', 'rfd', 'mill-bills-checking', 'jobwork', 'inventory', 'sales-orders-challans', 'sales-invoices-returns',
    'receipts-payments', 'vouchers-bank-assets', 'outstanding-interest', 'ledger', 'tax', 'reports', 'dashboard-admin'];
  const vs = document.querySelector('script[src*="js/"][src*="?v="]'), ver = vs ? (vs.getAttribute('src').split('?v=')[1] || '') : '', q = ver ? '?v=' + ver : '';
  let state = 0; // 0 not loaded, 1 loading, 2 ready
  const box = () => document.getElementById('v-yamuna');
  const one = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.async = false; s.onload = res; s.onerror = () => rej(new Error('file ' + src)); document.head.appendChild(s); });
  async function load() {
    if (!document.getElementById('yjCss')) { const l = document.createElement('link'); l.id = 'yjCss'; l.rel = 'stylesheet'; l.href = 'css/yj.css' + q; document.head.appendChild(l); }
    // the masters are asked for while the files come in (ui.js takes this answer for its first 'boot')
    const early = fetch('/api/yj/boot', { credentials: 'same-origin', cache: 'no-store' }); early.catch(() => {});
    const calc = await import(new URL('js/yj/calc.js' + q, document.baseURI).href);
    window.YJ = window.YJ || {}; window.YJ.calc = calc; window.YJ.ver = ver; window.YJ.areas = AREAS; window.YJ.early = early;
    // all files are asked for together; async = false keeps the order they run in
    await Promise.all(['ui', 'shell', 'access', ...AREAS].map(a => one('js/yj/' + a + '.js' + q)));
  }
  const mark = () => document.body.classList.toggle('yjOn', typeof tab !== 'undefined' && tab === 'yamuna');
  addEventListener('hashchange', mark);
  let loading = null; // the files are loaded once, by the screen or by Search, whichever comes first
  const ensure = () => loading || (loading = load().catch(e => { loading = null; throw e; }));
  PAL_CO.yamuna = async q => { await ensure(); return window.YJ.find(q); };
  VIEWS.yamuna = () => {
    mark();
    if (state === 2) { if (window.YJ.boot) window.YJ.show(); else window.YJ.start().catch(() => {}); return; }
    if (state === 1) return;
    state = 1; box().innerHTML = '<div class="tool card"><h2>Yamuna Ji</h2><p class="note">Loading…</p></div>';
    ensure().then(() => { state = 2; return window.YJ.start(); }).catch(e => {
      console.error(e); if (state !== 2) { state = 0; box().innerHTML = '<div class="tool card"><h2>Yamuna Ji</h2><p class="note">Could not load this company. Check the internet and try again.</p><div class="acts"><button class="b-ind" id="yjRetry">Try again</button></div></div>'; const b = document.getElementById('yjRetry'); if (b) b.onclick = () => VIEWS.yamuna(); }
    });
  };
})();
