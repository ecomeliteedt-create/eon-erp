/* Worker entry: /api/* goes to the API, everything else is the ERP app from public/. */
import { onRequest, SEC } from './functions/api/[[path]].js';
// Security headers on every answer (list in the API file): no framing by other sites, no type guessing, HTTPS only, no full URLs to other sites.
// Static files must carry a type: with nosniff, a script without one is blocked.
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', ico: 'image/x-icon', webmanifest: 'application/manifest+json', txt: 'text/plain; charset=utf-8' };
function secure(r, path, versioned) {
  const h = new Headers(r.headers);
  // Files asked for with ?v=<version> never change (a new version gets a new ?v=), so the browser keeps them and does not ask again.
  if (versioned && r.status === 200) h.set('cache-control', 'public, max-age=31536000, immutable');
  else if (r.status === 200 && path && /^\/(vendor|icons)\//.test(path)) h.set('cache-control', 'public, max-age=604800'); // libraries and icons: kept a week
  // The type comes from the file extension (path "/" is the page). The asset store's own type is not trusted: a file
  // uploaded with the wrong type was served as text/plain, so the page showed its source.
  if (path && r.status === 200) {
    const x = ((path.match(/\.([a-z0-9]+)$/i) || [])[1] || 'html').toLowerCase();
    h.set('content-type', TYPES[x] || 'application/octet-stream');
  }
  Object.entries(SEC).forEach(([k, v]) => { if (!h.has(k)) h.set(k, v); }); // a route's own, stricter header (the logo's CSP) is kept
  // P55: the ERP page is sent as it is; "no-transform" also stops Cloudflare from adding its analytics script
  // (that stays on the rest of the domain). The page is still checked again on every open.
  if (r.status === 200 && /^text\/html/.test(h.get('content-type') || '')) h.set('cache-control', 'public, max-age=0, must-revalidate, no-transform');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}
export { secure, TYPES };
export default {
  async fetch(request, env, ctx) {
    const u = new URL(request.url), p = u.pathname;
    if (p === '/api' || p.startsWith('/api/')) return secure(await onRequest({ request, env, waitUntil: x => ctx.waitUntil(x) }));
    // R329: browsers ask for /favicon.ico by itself; serve the 192px app icon instead of a 404 (kept a week like the other icons)
    if (p === '/favicon.ico') return secure(await env.ASSETS.fetch(new Request(new URL('/icons/icon-192.png', u), request)), '/icons/icon-192.png');
    return secure(await env.ASSETS.fetch(request), p, /^\d{4}[a-z]$/.test(u.searchParams.get('v') || '') && /\.(js|css)$/.test(p));
  }
};
