// EON + SJIT in one Worker. EON's code and SJIT's code are the two modules below, unchanged.
// SJIT answers eon.eliteedition.in/sjit, /sjit/... and the old host sjit.eliteedition.in; EON answers the rest.
// SJIT gets its own database as DB, EON's database as EON (it only reads it), and EON's sign-in as EON_APP,
// called inside this Worker instead of over the network. The timer (cron) belongs to SJIT.
import eon from './eon.js';
import sjit from './sjit.js';

const sjitEnv = (env, ctx) => ({
  ...env,
  DB: env.SJIT_DB,
  EON: env.DB,
  EON_APP: { fetch: (input, init) => eon.fetch(new Request(input, init), env, ctx) },
});

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url);
    const p = u.pathname;
    if (u.hostname === 'sjit.eliteedition.in' || p === '/sjit' || p.startsWith('/sjit/')) return sjit.fetch(req, sjitEnv(env, ctx), ctx);
    return eon.fetch(req, env, ctx);
  },
  async scheduled(ev, env, ctx) {
    return sjit.scheduled(ev, sjitEnv(env, ctx), ctx);
  },
};
