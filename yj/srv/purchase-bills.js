/* YJ server area: purchase-bills
   Screens: Pending Weaver Bills, Grey Return / Debit Note.
   API path prefixes owned by this file (under /api/yj/): weaver-bills, grey-returns
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file. */
import { err, V, all, first, batch, ins, upd, audit, checkLock, need, calc } from '../core.js';

// Each route: [METHOD, 'path/:param', handler, { roles: [...] }?]. A handler gets c (see CONTRACT.md) and returns a plain object.
export const routes = [
  // ['GET', 'weaver-bills', async c => ({ rows: await all(c.db, 'SELECT ...') })],
];
