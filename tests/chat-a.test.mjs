// Team chat, group a: files and voice notes. Made-up data only. Run: node --no-warnings tests/chat-a.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
const b64 = s => Buffer.from(s, 'latin1').toString('base64');
const PDF = b64('%PDF-1.4\nmade-up test file\n%%EOF\n'), WEBM = b64('\x1a\x45\xdf\xa3' + 'x'.repeat(200)), ZIP = b64('PK\x03\x04' + '[Content_Types].xml' + 'y'.repeat(100)), BARE_ZIP = b64('PK\x03\x04' + 'y'.repeat(100)); // ZIP: an Office file (it holds its [Content_Types].xml); BARE_ZIP: any other ZIP
async function app() {
  const a = await makeApp();
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', chat: '' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' }); a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' }); a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'nochat' }); a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const c = (await P('open', { to: 'ub' }, 'ua')).body.c;
  const file = (who, name, data, x = {}) => P('send', { c, kind: 'file', meta: { name, data }, ...x }, who);
  const voice = (who, data, dur = 5, mime = 'audio/webm;codecs=opus') => P('send', { c, kind: 'voice', meta: { data, dur, mime } }, who);
  const raw = async (id, who) => { const r = await a.mod.onRequest({ request: new Request('http://localhost/api/chat/file/' + id, { headers: { 'x-dev-user': who } }), env: a.env, waitUntil() {} }); return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) }; };
  const pieces = () => a.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_files').get().n;
  return { ...a, P, G, c, file, voice, raw, pieces };
}
await test('file: send, the message, download with safe headers', async () => {
  const a = await app();
  const r = await a.file('ua', '  ../..\\Price <List> 2026.PDF ', PDF, { text: 'new list' });
  eq(r.status, 200); const m = r.body.msg;
  eq(m.kind, 'file'); eq(m.t, 'new list'); eq(m.meta.name, 'Price List 2026.PDF', 'the name is cleaned (no path, no < >)'); eq(m.meta.ext, 'pdf'); eq(m.meta.size, 33);
  ok(/^[A-Za-z0-9_-]{20}$/.test(m.meta.fid) && !('data' in m.meta), 'meta has a file id, not the bytes');
  const d = await a.raw(m.id, 'ub');
  eq(d.status, 200); eq(d.bytes.toString('latin1'), '%PDF-1.4\nmade-up test file\n%%EOF\n', 'the same bytes come back');
  eq(d.headers.get('content-type'), 'application/octet-stream'); ok(/^attachment; filename\*=UTF-8''/.test(d.headers.get('content-disposition')), 'always a download');
  eq(d.headers.get('x-content-type-options'), 'nosniff'); eq(d.headers.get('content-security-policy'), "default-src 'none'; sandbox"); eq(d.headers.get('cache-control'), 'private, no-store');
  const h = await a.G('msgs?c=' + a.c, 'ub'); eq(h.body.msgs[0].meta.name, m.meta.name, 'in the history');
  const p = (await a.G('poll', 'ub')).body.ev.find(e => e.k === 'chat').chat; eq(p.last.kind, 'file'); eq(p.unread, 1);
});
await test('file: only members can fetch it; not by file id; not from another chat', async () => {
  const a = await app();
  const m = (await a.file('ua', 'stock.xlsx', ZIP)).body.msg; eq(m.t, 'stock.xlsx', 'without a caption the name is the text');
  for (const who of ['uc', 'ux', 'admin']) eq((await a.raw(m.id, who)).status, 404, who + ' is not in the chat');
  eq((await a.raw(m.id, 'ud')).status, 403, 'no chat right');
  eq((await a.raw(m.id, 'none')).status, 401, 'not signed in');
  eq((await a.raw(m.meta.fid, 'ub')).status, 404, 'the file id is not an address');
  eq((await a.raw(999999, 'ub')).status, 404); eq((await a.raw('1 OR 1=1', 'ub')).status, 404);
  const t = (await a.P('send', { c: a.c, text: 'plain' }, 'ua')).body.msg; eq((await a.raw(t.id, 'ub')).status, 404, 'a text message has no file');
  // a message that claims someone else's file id is not accepted: the server makes the id itself
  const o = (await a.P('open', { to: 'ub' }, 'uc')).body.c;
  const fake = await a.P('send', { c: o, kind: 'file', meta: { name: 'x.pdf', fid: m.meta.fid } }, 'uc'); eq(fake.status, 400, 'no bytes, no file');
  const own = (await a.P('send', { c: o, kind: 'file', meta: { name: 'x.pdf', fid: m.meta.fid, data: PDF } }, 'uc')).body.msg; ok(own.meta.fid !== m.meta.fid, 'a new id of its own');
  eq((await a.P('send', { c: a.c, kind: 'file', meta: { name: 'x.pdf', data: PDF } }, 'uc')).status, 404, 'a non-member cannot send a file');
  eq(a.pieces(), 2, 'nothing was stored for the refused sends');
  // removed from a group: the file is closed to them
  const g = (await a.P('group', { name: 'Team', members: ['ub', 'uc'] }, 'ua')).body.c, gm = (await a.P('send', { c: g, kind: 'file', meta: { name: 'plan.docx', data: ZIP } }, 'ua')).body.msg;
  eq((await a.raw(gm.id, 'uc')).status, 200); await a.P('edit', { c: g, remove: ['uc'] }, 'ua'); eq((await a.raw(gm.id, 'uc')).status, 404, 'after removal');
});
await test('file: kinds, size and content checks', async () => {
  const a = await app();
  for (const n of ['page.html', 'pic.svg', 'run.exe', 'macro.xlsm', 'script.js', 'noext', 'trick.pdf.html', '.htaccess']) eq((await a.file('ua', n, PDF)).status, 400, n + ' is refused');
  eq((await a.file('ua', 'fake.pdf', b64('<html><script>alert(1)</script>'))).status, 400, 'a page named .pdf');
  eq((await a.file('ua', 'fake.xlsx', PDF)).status, 400, 'a PDF named .xlsx');
  eq((await a.file('ua', 'notes.txt', b64('plain notes'))).status, 200, 'text needs no check');
  eq((await a.file('ua', 'rows.csv', b64('a,b\n1,2\n'))).status, 200);
  eq((await a.file('ua', 'x.pdf', '')).status, 400, 'empty'); eq((await a.file('ua', 'x.pdf', 'not base64!!')).status, 400); eq((await a.file('ua', 'x.pdf', 'JVBER')).status, 400, 'bad length');
  eq((await a.P('send', { c: a.c, kind: 'file', meta: 'x' }, 'ua')).status, 400); eq((await a.P('send', { c: a.c, kind: 'file' }, 'ua')).status, 400);
  const big = b64('%PDF' + 'z'.repeat(3_000_000 - 4)), r = await a.file('ua', 'big.pdf', big); eq(r.status, 200, '3 MB fits'); eq(r.body.msg.meta.size, 3_000_000);
  eq(a.DB.raw.prepare('SELECT COUNT(*) AS n, MAX(length(data)) AS l FROM chat_files WHERE fid=?').get(r.body.msg.meta.fid), { n: 4, l: 1_000_000 }, 'kept in pieces of 1,000,000 letters');
  const d = await a.raw(r.body.msg.id, 'ub'); eq(d.bytes.length, 3_000_000); ok(d.bytes.subarray(0, 4).toString() === '%PDF' && d.bytes[2_999_999] === 122, 'the pieces join back');
  eq((await a.file('ua', 'big.pdf', b64('%PDF' + 'z'.repeat(3_000_000)))).status, 400, 'over 3 MB');
  eq((await a.file('ua', 'x'.repeat(300) + '.pdf', PDF)).body.msg.meta.name.length, 120, 'a long name is cut, the ending kept');
});
await test('voice note: send, fetch, checks', async () => {
  const a = await app();
  const r = await a.voice('ua', WEBM, 12.4); eq(r.status, 200); const m = r.body.msg;
  eq(m.kind, 'voice'); eq({ ...m.meta, fid: 0 }, { fid: 0, size: 204, dur: 12, mime: 'audio/webm' });
  const d = await a.raw(m.id, 'ub'); eq(d.status, 200); eq(d.bytes.length, 204); eq(d.headers.get('content-type'), 'application/octet-stream'); ok(/voice-note\.webm/.test(d.headers.get('content-disposition')));
  eq((await a.raw(m.id, 'uc')).status, 404, 'not for a non-member');
  eq((await a.voice('ua', b64('\x00\x00\x00\x20ftypM4A ' + 'x'.repeat(50)), 3, 'audio/mp4')).status, 200, 'the phone format');
  eq((await a.voice('ua', WEBM, 5, 'text/html')).status, 400, 'not audio'); eq((await a.voice('ua', PDF, 5)).status, 400, 'not a recording');
  eq((await a.voice('ua', WEBM, 0)).status, 400, 'no length'); eq((await a.voice('ua', WEBM, 500)).status, 400, 'longer than 2 minutes');
  eq((await a.voice('ua', b64('\x1a\x45\xdf\xa3' + 'x'.repeat(1_000_100)), 60)).status, 400, 'over 1 MB');
});
await test('file: deleting the message removes the bytes; only the sender deletes', async () => {
  const a = await app();
  const m = (await a.file('ua', 'a.pdf', PDF)).body.msg, v = (await a.voice('ub', WEBM)).body.msg; eq(a.pieces(), 2);
  eq((await a.P('del', { id: m.id }, 'ub')).status, 403); eq((await a.P('del', { id: m.id }, 'uc')).status, 404); eq(a.pieces(), 2, 'still there');
  eq((await a.P('del', { id: m.id }, 'ua')).status, 200); eq(a.pieces(), 1, 'bytes gone with the message'); eq((await a.raw(m.id, 'ub')).status, 404);
  eq((await a.raw(v.id, 'ua')).status, 200, 'the other file is untouched');
  // a second message that points to the same bytes (a forward) keeps them alive until it is deleted too
  a.DB.raw.prepare("INSERT INTO chat_msgs (chat, uid, at, body, kind, meta, ver) SELECT chat, 'ua', at, '', kind, meta, ver FROM chat_msgs WHERE id=?").run(v.id);
  const copy = a.DB.raw.prepare('SELECT MAX(id) AS id FROM chat_msgs').get().id;
  eq((await a.P('del', { id: v.id }, 'ub')).status, 200); eq(a.pieces(), 1, 'kept for the other message'); eq((await a.raw(copy, 'ub')).status, 200);
  eq((await a.P('del', { id: copy }, 'ua')).status, 200); eq(a.pieces(), 0);
  // bytes left behind without a message are cleared on a later send, once an hour old
  a.DB.raw.prepare("INSERT INTO chat_files (fid, n, chat, uid, at, data) VALUES ('AAAAAAAAAAAAAAAAAAAA', 0, ?, 'ua', ?, 'QUJD'), ('BBBBBBBBBBBBBBBBBBBB', 0, ?, 'ua', ?, 'QUJD')").run(a.c, Date.now() - 4000000, a.c, Date.now());
  await a.file('ua', 'b.pdf', PDF); eq(a.DB.raw.prepare('SELECT fid FROM chat_files ORDER BY at').all().length, 2, 'the old stray piece is gone, the fresh one and the new file stay');
});
await test('file: rate limits', async () => {
  const a = await app();
  for (let i = 0; i < 5; i++) eq((await a.file('ua', 'f' + i + '.pdf', PDF)).status, 200);
  const r = await a.file('ua', 'f6.pdf', PDF); eq(r.status, 400); ok(/Too many files/.test(r.body.error.message)); eq(a.pieces(), 5, 'the refused file is not stored');
  eq((await a.voice('ua', WEBM)).status, 400, 'voice notes count too'); eq((await a.file('ub', 'ok.pdf', PDF)).status, 200, 'another user is fine');
  a.DB.raw.prepare("UPDATE chat_msgs SET at = at - 61000 WHERE uid='ua'").run(); a.DB.raw.prepare("UPDATE chat_files SET at = at - 61000 WHERE uid='ua'").run(); eq((await a.file('ua', 'later.pdf', PDF)).status, 200, 'a minute later'); // CT59: the upload count reads the pieces, so their times move too
  for (let i = 0; i < 100; i++) a.DB.raw.prepare("INSERT INTO chat_msgs (chat, uid, at, body, kind, ver) VALUES (?, 'ua', ?, '', 'file', 1)").run(a.c, Date.now() - 3600000);
  ok(/today/.test((await a.file('ua', 'day.pdf', PDF)).body.error.message), '100 a day');
  eq((await a.P('send', { c: a.c, kind: 'file', meta: { name: 'r.pdf', data: PDF }, re: 999999 }, 'ub')).status, 400, 'a bad reply target is refused before anything is stored');
});
done();
