// T6: PINs stored in an old format (plain SHA-256, or p2$ = 10,000 rounds) are upgraded to p3$ (100,000 rounds).
// Made-up users and PINs only. Run: node --no-warnings tests/eon-fix-t6.test.mjs
import { createHash, pbkdf2Sync } from 'node:crypto';
import { makeApp, test, eq, ok, done } from './harness.mjs';

const raw = (salt, pin) => createHash('sha256').update(salt + ':' + pin).digest('hex');
const p2 = (salt, pin) => 'p2$' + pbkdf2Sync(raw(salt, pin), 'erp:' + salt, 10000, 32, 'sha256').toString('hex');
const p3 = (salt, pin) => 'p3$' + pbkdf2Sync(raw(salt, pin), 'erp:' + salt, 100000, 32, 'sha256').toString('hex');
const cookieOf = r => (r.headers.get('set-cookie') || '').split(';')[0];
async function app() {
  const a = await makeApp();
  a.seed('ops', 'uraw', { name: 'Old Raw', role: 'admin', pin: raw('sa1', '135790'), salt: 'sa1' });
  a.seed('ops', 'up2', { name: 'OLD TWO', role: 'staff', pin: p2('sb2', '2468'), salt: 'sb2', ptag: 'aabbccddeeff001122' });
  a.seed('ops', 'unew', { name: 'New Three', role: 'staff', pin: p3('sc3', '9753'), salt: 'sc3', ptag: '112233445566778899' });
  return a;
}
const login = (a, name, pin, extra = {}, headers = {}) => { a.env.DEV_USER = ''; return a.call('POST', 'login', { name, pin, ...extra }, null, headers); };
const asAdmin = a => { a.env.DEV_USER = 'admin'; return a; };

await test('a plain SHA-256 PIN signs in and is stored as p3$ after one sign-in', async () => {
  const a = await app();
  const r = await login(a, 'old raw', '135790');
  eq(r.status, 200, 'sign-in');
  eq(a.doc('ops', 'uraw').pin, p3('sa1', '135790'), 'stored as p3$ (100,000 rounds)');
  ok(/^[0-9a-f]{18}$/.test(a.doc('ops', 'uraw').ptag || ''), 'a random session tag is stored');
  const me = await a.call('GET', 'me', null, null, { cookie: cookieOf(r) });
  eq(me.status, 200, 'the new session works');
  eq((await login(a, 'old raw', '135790')).status, 200, 'the same PIN signs in again');
});

await test('a p2$ PIN signs in and is stored as p3$ after one sign-in; the session tag stays', async () => {
  const a = await app();
  const r = await login(a, 'old two', '2468');
  eq(r.status, 200, 'sign-in');
  eq(a.doc('ops', 'up2').pin, p3('sb2', '2468'), 'stored as p3$');
  eq(a.doc('ops', 'up2').ptag, 'aabbccddeeff001122', 'same tag');
  eq((await a.call('GET', 'me', null, null, { cookie: cookieOf(r) })).status, 200, 'the new session works');
});

await test('a wrong PIN does not sign in and does not change the stored hash', async () => {
  const a = await app();
  eq((await login(a, 'old raw', '111111')).status, 401, 'plain: refused');
  eq((await login(a, 'old two', '1111')).status, 401, 'p2: refused');
  eq(a.doc('ops', 'uraw').pin, raw('sa1', '135790'), 'plain hash unchanged');
  eq(a.doc('ops', 'up2').pin, p2('sb2', '2468'), 'p2 hash unchanged');
});

await test('rate limits still apply to a user with an old PIN format', async () => {
  const a = await app();
  // F11-006: a wrong PIN for a name now waits (1 s, 2 s, ...). The test moves the name's last try 60 s back between tries, so only the per-network count is tested here.
  for (let i = 0; i < 5; i++) { if (i) a.DB.raw.prepare("UPDATE fails SET t = t - 60000 WHERE k LIKE 'a:%'").run(); eq((await login(a, 'old two', '1111')).status, 401, 'wrong try ' + (i + 1)); }
  eq((await login(a, 'old two', '1111')).status, 429, 'sixth wrong try is refused');
  eq((await login(a, 'old two', '2468')).status, 429, 'the right PIN is refused too while locked');
  eq(a.doc('ops', 'up2').pin, p2('sb2', '2468'), 'no upgrade while locked');
});

await test('a kept session of a user whose PIN is still in an old format ends: the next sign-in upgrades it', async () => {
  const a = await app();
  const r = await login(a, 'new three', '9753', { keep: true }), c = cookieOf(r);
  eq((await a.call('GET', 'me', null, null, { cookie: c })).status, 200, 'p3 session works');
  // the same session, with the stored hash put back to the old formats (as for a session made before the upgrade existed)
  for (const old of [p2('sc3', '9753'), raw('sc3', '9753')]) {
    a.DB.raw.prepare("UPDATE docs SET data=json_set(data,'$.pin',?) WHERE col='ops' AND id='unew'").run(old);
    eq((await a.call('GET', 'me', null, null, { cookie: c })).status, 401, 'old-format session is asked to sign in again');
    eq((await login(a, 'new three', '9753')).status, 200, 'the same PIN signs in (nobody is locked out)');
    eq(a.doc('ops', 'unew').pin, p3('sc3', '9753'), 'and the hash is p3$ again');
    eq((await a.call('GET', 'me', null, null, { cookie: c })).status, 200, 'the kept session works again (same tag)');
  }
});

await test('an admin sees a yes/no flag for an old PIN format, never the hash; others do not see it', async () => {
  const a = asAdmin(await app());
  const s = await a.call('GET', 'sync?since=0', null, 'admin');
  eq(s.status, 200, 'sync');
  const txt = JSON.stringify(s.body);
  ok(!txt.includes(raw('sa1', '135790')) && !txt.includes(p2('sb2', '2468').slice(3)) && !txt.includes('"salt"') && !txt.includes('"pin"'), 'no hash or salt in the answer');
  const of = id => { const d = s.body.docs.find(x => x[0] === 'ops' && x[1] === id); return typeof d[2] === 'string' ? JSON.parse(d[2]) : d[2]; };
  eq(of('uraw').oldPin, true, 'plain: flagged'); eq(of('up2').oldPin, true, 'p2: flagged'); eq(of('unew').oldPin, undefined, 'p3: not flagged');
  const st = await a.call('GET', 'sync?since=0', null, 'unew');
  ok(!JSON.stringify(st.body).includes('oldPin'), 'a staff user does not get the flag');
  await login(a, 'old two', '2468'); asAdmin(a);
  const d = (await a.call('GET', 'doc/ops/up2', null, 'admin')).body.data;
  eq(d.oldPin, undefined, 'the flag goes after the sign-in');
});

await test('saving a user without a PIN: a plain SHA-256 hash is upgraded, a p2$ hash is kept, the flag is not stored', async () => {
  const a = asAdmin(await app());
  eq((await a.write([{ col: 'ops', id: 'uraw', data: { name: 'Old Raw', role: 'admin', oldPin: true } }])).status, 200, 'save plain user');
  eq(a.doc('ops', 'uraw').pin, p3('sa1', '135790'), 'plain hash becomes p3$ without the PIN');
  eq(a.doc('ops', 'uraw').oldPin, undefined, 'the flag is not stored');
  eq((await login(a, 'old raw', '135790')).status, 200, 'the PIN still signs in');
  asAdmin(a);
  eq((await a.write([{ col: 'ops', id: 'up2', data: { name: 'OLD TWO', role: 'staff', oldPin: true } }])).status, 200, 'save p2 user');
  eq(a.doc('ops', 'up2').pin, p2('sb2', '2468'), 'p2 hash kept as it is (needs the PIN)');
  eq(a.doc('ops', 'up2').ptag, 'aabbccddeeff001122', 'tag kept');
  eq((await login(a, 'old two', '2468')).status, 200, 'the PIN still signs in');
});

await test('a p2$ hash sent by an app is never wrapped again: the stored PIN keeps working', async () => {
  const a = asAdmin(await app());
  const r = await a.write([{ col: 'ops', id: 'up2', data: { name: 'OLD TWO', role: 'staff', salt: 'sb2', pin: p2('sb2', '2468') } }]);
  ok(r.status === 200 || r.status === 400, 'accepted or refused');
  eq((await login(a, 'old two', '2468')).status, 200, 'the PIN still signs in');
});

await test('admin reset and a new user store p3$', async () => {
  const a = asAdmin(await app());
  eq((await a.call('POST', 'ops/pin', { id: 'up2', data: { name: 'OLD TWO', role: 'staff', pin: '8642' } }, 'admin')).status, 200, 'reset');
  ok(String(a.doc('ops', 'up2').pin).startsWith('p3$'), 'reset PIN is p3$');
  eq((await login(a, 'old two', '8642')).status, 200, 'new PIN signs in');
  eq((await login(a, 'old two', '2468')).status, 401, 'old PIN does not');
});

done();
