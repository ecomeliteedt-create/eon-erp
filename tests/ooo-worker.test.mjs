// Tests for the Elite Edition bug list (25 Dec 2026, batch 9 'ooo'): worker entry.
// R329: /favicon.ico is answered with the app icon, not a 404.
// Made-up data only. Run: node --no-warnings tests/ooo-worker.test.mjs
import { test, eq, ok, done } from './harness.mjs';
import worker from '../worker.js';

const asked = [];
const env = {
  ASSETS: {
    fetch: async req => {
      const u = new URL(req.url);
      asked.push(u.pathname);
      if (u.pathname === '/icons/icon-192.png') return new Response('PNGDATA', { status: 200, headers: { 'content-type': 'image/png' } });
      return new Response('nope', { status: 404 });
    }
  }
};
const ctx = { waitUntil() {} };

await test('R329: /favicon.ico is served from the 192px icon with a type and a week of caching', async () => {
  const r = await worker.fetch(new Request('https://eon.example.test/favicon.ico'), env, ctx);
  eq(r.status, 200, 'status');
  eq(r.headers.get('content-type'), 'image/png', 'type');
  eq(r.headers.get('cache-control'), 'public, max-age=604800', 'cache');
  eq(await r.text(), 'PNGDATA', 'body');
  eq(asked, ['/icons/icon-192.png'], 'asset asked');
  ok(r.headers.get('x-frame-options') === 'SAMEORIGIN', 'security headers kept');
});

await test('R329: other static paths are unchanged', async () => {
  asked.length = 0;
  const r = await worker.fetch(new Request('https://eon.example.test/nothing.txt'), env, ctx);
  eq(r.status, 404, 'status');
  eq(asked, ['/nothing.txt'], 'asset asked');
});

done();
