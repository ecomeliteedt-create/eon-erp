// Security audit (EON, 25 Dec 2026): a bill photo or EDP photo is saved only as a JPEG, PNG or WebP picture in base64.
// Made-up data only. Run: node --no-warnings tests/audit-att.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
const write = (a, img) => a.call('POST', 'write', { ops: [{ col: 'att', id: 'ATT-1', data: { img, at: 1 } }] }, 'ux');

await test('audit: a bill photo that is not a JPEG, PNG or WebP picture is refused (400)', async () => {
  const a = await makeApp();
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  for (const bad of ['<script>alert(1)</script>', 'data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml;base64,PHN2Zy8+', 'https://example.com/a.jpg', '']) {
    const r = await write(a, bad);
    eq(r.status, 400, 'refused: ' + JSON.stringify(bad.slice(0, 30)));
  }
});

await test('audit: a bill photo that is a JPEG data URI passes the picture check', async () => {
  const a = await makeApp();
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const r = await write(a, JPEG);
  ok(r.status !== 400, 'JPEG is not refused as a bad picture (got ' + r.status + ')');
});

done();
