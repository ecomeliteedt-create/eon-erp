// Team chat: tests for the bugs found and fixed on the base (group f). Made-up data only. Run: node --no-warnings tests/chat-f.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';
const PIC = 'data:image/jpeg;base64,' + 'A'.repeat(400);
async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'nochat', { name: 'No Chat', rights: { dashboard: 'v', in: 'va', chat: '' } });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'viewer' });
  a.seed('ops', 'ud', { name: 'Dev Test', role: 'nochat' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const open = async (me, to) => (await P('open', { to }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const poll = async (who, since = 0, c = '') => { const b = (await G('poll?since=' + since + (c ? '&c=' + c : ''), who)).body, ev = b.ev || [];
    return { ...b, chats: ev.filter(e => e.k === 'chat' || e.k === 'gone').map(e => e.k === 'gone' ? { id: e.c, gone: true } : e.chat), msgs: ev.filter(e => e.k === 'msg').map(e => e.m) }; };
  return { ...a, P, G, open, say, poll };
}
const n = (a, sql, ...args) => a.DB.raw.prepare(sql).get(...args).n;


await test('chat f: an address that is a built-in object name answers "not found", not a server error', async () => {
  const a = await chatApp();
  for (const p of ['constructor', 'toString', 'valueOf', '__proto__', 'hasOwnProperty']) {
    eq((await a.P(p, { c: 'x' }, 'ua')).status, 404, 'POST chat/' + p);
    eq((await a.G(p, 'ua')).status, 404, 'GET chat/' + p);
  }
});
done();
