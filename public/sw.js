/* Elite ERP app shell: lets the phone install it as an app, open it at once and open it offline.
   The page and the files it needs (?v=<version>) are kept together as one set, so a saved page always gets
   its own version of every file. The page opens from the saved set at once (no wait for the server); a fresh
   page is fetched at the same time. When it is a new version, its files are saved first, then the page, and the
   open page shows "New version ready". Data (/api) is never cached here. */
const CACHE = 'erp-shell-v4';
const verOf = t => (String(t).match(/\?v=([\w.-]+)/) || [])[1] || '';
const filesOf = t => [...String(t).matchAll(/(?:src|href)="([^"]+\?v=[^"]+)"/g)].map(m => new URL(m[1], location.origin).href);
// Save a fetched page with all of its files. Files of the page before it stay (it may still be loading them); older ones go.
// Yamuna Ji company (js/yj-boot.js loads these only when that company is opened): saved with the shell as well, so the company opens
// at once and offline. Best effort: a file that cannot be fetched now is fetched when the company is opened (it never holds the shell up).
const YJ_FILES = ['css/yj.css', 'js/yj/calc.js', 'js/yj/ui.js', 'js/yj/shell.js', 'js/yj/access.js'].concat(['masters-party', 'masters-items', 'grey-inward', 'purchase-bills', 'mill-outward', 'rfd', 'mill-bills-checking', 'jobwork', 'inventory',
  'sales-orders-challans', 'sales-invoices-returns', 'receipts-payments', 'vouchers-bank-assets', 'outstanding-interest', 'ledger', 'tax', 'reports', 'dashboard-admin'].map(k => 'js/yj/' + k + '.js'));
async function keepShell(c, res, oldHtml) {
  const html = await res.clone().text(), need = filesOf(html), ver = verOf(html);
  // the Hindi / Gujarati text file is loaded by the page only when that language is chosen (not listed in the page): save it with the shell, so it opens offline too
  if (ver) need.push(new URL('js/i18n.js?v=' + ver, location.origin).href);
  await Promise.all(need.map(async u => { if (await c.match(u)) return; const x = await fetch(u, { cache: 'no-cache' }); if (!x.ok) throw new Error('file ' + u); await c.put(u, x); }));
  await c.put('/', res);
  if (ver) await Promise.all(YJ_FILES.map(async f => { try { const u = new URL(f + '?v=' + ver, location.origin).href; if (await c.match(u)) return; const x = await fetch(u, { cache: 'no-cache' }); if (x.ok) await c.put(u, x); } catch (e) {} }));
  const keep = new Set(need.concat(oldHtml ? filesOf(oldHtml) : []));
  const vers = new Set([verOf(html), oldHtml ? verOf(oldHtml) : ''].filter(Boolean)); // files loaded later by the page (the Hindi / Gujarati text) carry the same ?v= and stay too
  for (const k of await c.keys()) { const kv = new URL(k.url).searchParams.get('v'); if (kv !== null && !keep.has(k.url) && !vers.has(kv)) await c.delete(k); }
  return html;
}
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(async c => { try { const r = await fetch('/', { cache: 'no-cache' }); if (r.ok) await keepShell(c, r); } catch (x) {} try { await c.addAll(['/manifest.json', '/icons/icon-192.png']); } catch (x) {} })); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api')) return;
  if (u.pathname === '/sjit' || u.pathname.startsWith('/sjit/')) return; // SJIT pages are never saved or served from this cache (they are sent with Vary: *)
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    if (r.mode === 'navigate' && u.pathname === '/') {
      const hit = await c.match('/'), oldHtml = hit ? await hit.clone().text() : '', va = verOf(oldHtml);
      let save = null;
      // with a saved page shown, the fresh one is only saved (a copy that nobody reads would hold the download up)
      const net = fetch(r, { cache: 'no-cache' }).then(res => { if (res.ok && res.type === 'basic' && !res.redirected) save = hit ? res : res.clone(); return res; });
      e.waitUntil(net.then(async () => { if (!save) return;
        const html = await keepShell(c, save, oldHtml), vb = verOf(html);
        if (hit && vb && va && vb !== va) (await self.clients.matchAll({ type: 'window' })).forEach(w => w.postMessage({ erp: 'new-version', v: vb }));
      }).catch(() => {}));
      return hit || net;
    }
    if (u.searchParams.has('v')) { // a file of one version never changes: the saved copy first
      const hit = await c.match(r.url); if (hit) return hit;
      const res = await fetch(r);
      if (res.ok && res.type === 'basic') e.waitUntil(c.put(r.url, res.clone()).catch(() => {}));
      return res;
    }
    try {
      const res = await fetch(r);
      // R199: a response that says no-store, or that varies, is not saved for the offline copy
      const cc = (res.headers.get('cache-control') || '').toLowerCase(), vary = res.headers.get('vary');
      if (res.ok && res.type === 'basic' && !/no-store/.test(cc) && !vary) e.waitUntil(c.put(u.origin + u.pathname, res.clone()).catch(() => {}));
      return res;
    } catch (x) {
      const hit = await caches.match(r.mode === 'navigate' ? '/' : u.origin + u.pathname, { ignoreSearch: true });
      if (hit) return hit; throw x;
    }
  })());
});
