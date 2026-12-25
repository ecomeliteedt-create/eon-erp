// Static files get their content type from the file extension, whatever the asset store says.
// Made-up data only. Run: node --no-warnings tests/static-types.test.mjs
import worker from '../worker.js';
import { test, eq, ok, done } from './harness.mjs';

const fakeEnv = (type) => ({ ASSETS: { fetch: async () => new Response('x', { status: 200, headers: type ? { 'content-type': type } : {} }) } });
const get = async (path, storedType) => worker.fetch(new Request('https://example.test' + path), fakeEnv(storedType), { waitUntil() {} });

await test('the page "/" is text/html even when the store says text/plain', async () => {
  const r = await get('/', 'text/plain');
  eq(r.headers.get('content-type'), 'text/html; charset=utf-8');
});
await test('a .js file is served as JavaScript whatever the store says', async () => {
  const r = await get('/js/app.js', 'text/plain');
  eq(r.headers.get('content-type'), 'text/javascript; charset=utf-8');
});
await test('manifest.json is served as JSON, not octet-stream', async () => {
  const r = await get('/manifest.json', 'application/octet-stream');
  eq(r.headers.get('content-type'), 'application/json');
});
await test('a .css file keeps text/css', async () => {
  const r = await get('/css/app.css', 'text/css');
  eq(r.headers.get('content-type'), 'text/css; charset=utf-8');
});
await test('an unknown extension falls back to octet-stream', async () => {
  const r = await get('/data/file.xyz', null);
  eq(r.headers.get('content-type'), 'application/octet-stream');
});
done();
