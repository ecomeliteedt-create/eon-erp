/* YJ server area: dashboard-admin
   Screens: Dashboard, Tax & Rules, Admin Panel.
   API path prefixes owned by this file (under /api/yj/): dashboard, rules, admin
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file. */
import { err, V, all, first, batch, ins, upd, audit, checkLock, need, calc } from '../core.js';

// Each route: [METHOD, 'path/:param', handler, { roles: [...] }?]. A handler gets c (see CONTRACT.md) and returns a plain object.
export const routes = [
  // ['GET', 'dashboard', async c => ({ rows: await all(c.db, 'SELECT ...') })],
];
