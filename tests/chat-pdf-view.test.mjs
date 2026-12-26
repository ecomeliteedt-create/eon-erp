// Team chat: a PDF is shown in the app's view-only viewer (GET /api/chat/file/<id>?view=1). Made-up data only.
// Run: node --no-warnings tests/chat-pdf-view.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
const b64 = s => Buffer.from(s, 'latin1').toString('base64');
const PDF = b64('%PDF-1.4\nmade-up pdf\n%%EOF\n'), ZIP = b64('PK\x03\x04' + '[Content_Types].xml' + 'y'.repeat(100)), TXT = b64('plain notes');
async function app() {
  const a = await makeApp();
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', chat: '' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' }); a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' }); a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'nochat' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who);
  const c = (await P('open', { to: 'ub' }, 'ua')).body.c;
  const file = (who, name, data, x = {}) => P('send', { c, kind: 'file', meta: { name, data }, ...x }, who);
  const raw = async (id, who, q = '') => { const r = await a.mod.onRequest({ request: new Request('http://localhost/api/chat/file/' + id + q, { headers: { 'x-dev-user': who } }), env: a.env, waitUntil() {} }); return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) }; };
  return { ...a, P, c, file, raw };
}
await test('PDF view: inline, no-store, nosniff, the same bytes', async () => {
  const a = await app();
  const m = (await a.file('ua', 'Price List.pdf', PDF)).body.msg;
  const v = await a.raw(m.id, 'ub', '?view=1');
  eq(v.status, 200); eq(v.bytes.toString('latin1'), '%PDF-1.4\nmade-up pdf\n%%EOF\n', 'the same bytes');
  eq(v.headers.get('content-type'), 'application/pdf');
  ok(/^inline; filename\*=UTF-8''Price%20List\.pdf$/.test(v.headers.get('content-disposition')), 'inline, not attachment: ' + v.headers.get('content-disposition'));
  eq(v.headers.get('cache-control'), 'private, no-store'); eq(v.headers.get('x-content-type-options'), 'nosniff');
  eq(v.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'self'", 'no sandbox, so the PDF viewer can show it');
  eq(v.headers.get('x-frame-options'), 'SAMEORIGIN', 'only this app may frame it');
});
await test('PDF view: only members of the chat; the same checks as the download', async () => {
  const a = await app();
  const m = (await a.file('ua', 'a.pdf', PDF)).body.msg;
  eq((await a.raw(m.id, 'uc', '?view=1')).status, 404, 'not a member');
  eq((await a.raw(m.id, 'ud', '?view=1')).status, 403, 'no chat right');
  eq((await a.raw(m.id, 'none', '?view=1')).status, 401, 'not signed in');
  eq((await a.raw(m.meta.fid, 'ub', '?view=1')).status, 404, 'the file id is not an address');
  eq((await a.raw(999999, 'ub', '?view=1')).status, 404, 'no such message');
  const b = (await a.raw(m.id, 'ub', '?view=1')); eq(b.status, 200, 'a member can view');
});
await test('other files keep the download (attachment) even with view=1', async () => {
  const a = await app();
  const x = (await a.file('ua', 'stock.xlsx', ZIP)).body.msg, t = (await a.file('ua', 'notes.txt', TXT)).body.msg;
  for (const m of [x, t]) {
    const r = await a.raw(m.id, 'ub', '?view=1');
    eq(r.headers.get('content-type'), 'application/octet-stream', m.meta.name + ' is not shown inline');
    ok(/^attachment; /.test(r.headers.get('content-disposition')), m.meta.name + ' stays a download');
  }
  const p = (await a.raw((await a.file('ua', 'b.pdf', PDF)).body.msg.id, 'ub')).headers.get('content-disposition');
  ok(/^attachment; /.test(p), 'without view=1 a PDF is still the old download answer');
});
await test('PDF view: the bytes are still checked when saved (a page named .pdf is refused)', async () => {
  const a = await app();
  eq((await a.file('ua', 'fake.pdf', b64('<html><script>alert(1)</script>'))).status, 400);
});
done();
