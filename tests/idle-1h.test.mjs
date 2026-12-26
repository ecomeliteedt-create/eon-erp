// Auto sign-out after 1 hour without use (was 10 minutes), server side, with a faked clock. Made-up data only.
// Run: node --no-warnings tests/idle-1h.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

const real = Date.now.bind(Date); let off = 0; Date.now = () => real() + off;
const MIN = 60000, later = m => { off += m * MIN; };
async function signIn(keep) {
  const a = await makeApp();
  a.seed('settings', 'main', { idle: 10 }); // the value saved on the live site before this change
  eq((await a.call('POST', 'ops/pin', { id: '', data: { name: 'Idle Demo', role: 'staff', pin: '2468', cos: ['eon'] } })).status, 200);
  a.env.DEV_USER = '';
  const li = await a.call('POST', 'login', { name: 'idle demo', pin: '2468', keep });
  eq(li.status, 200, 'signed in');
  let cookie = li.headers.get('set-cookie').split(';')[0];
  const me = async () => { const r = await a.call('GET', 'me', null, null, { cookie }); const c = r.headers.get('set-cookie'); if (r.status === 200 && c) cookie = c.split(';')[0]; return r.status; };
  return me;
}

await test('a session not used for under 1 hour is still signed in; over 1 hour it is signed out', async () => {
  let me = await signIn(false);
  later(11); eq(await me(), 200, '11 minutes (was signed out before)');
  later(59); eq(await me(), 200, '59 minutes');
  later(61); eq(await me(), 401, '61 minutes');
});

await test('use keeps the session alive, up to the 12 hour limit', async () => {
  const me = await signIn(false);
  for (let i = 0; i < 12; i++) { later(55); eq(await me(), 200, 'used every 55 minutes: ' + i); }
  later(61); eq(await me(), 401);
});

await test('"Keep me signed in" is unchanged: no idle limit, 30 days at most', async () => {
  const me = await signIn(true);
  later(5 * 60); eq(await me(), 200, '5 hours');
  later(29 * 24 * 60); eq(await me(), 200, '29 days');
  later(2 * 24 * 60); eq(await me(), 401, 'over 30 days');
});

done();
