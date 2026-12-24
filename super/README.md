# EON + SJIT in one Worker

Since 24 Dec 2026 the live Worker `store-erp` holds three modules:

- `entry.js` (this folder): the main module. It sends `/sjit`, `/sjit/...` and the old host `sjit.eliteedition.in` to SJIT, everything else to EON, and gives the timer (cron, every minute) to SJIT.
- `eon.js`: EON's Worker code (built from this repo: `worker.js` + `functions/api/[[path]].js`).
- `sjit.js`: SJIT's Worker code (built from the `sjit-hisab` repo, branch `claude/sjit-in-eon`).

Bindings on `store-erp`: `DB` (EON's database), `SJIT_DB` (SJIT's database, `sjit-hisab-apac`), `ASSETS`, `AI_MODEL`, secret `SESSION_SECRET`.
Inside SJIT the names are mapped: `DB` = SJIT's database, `EON` = EON's database (read only), `EON_APP` = EON's sign-in, called in-process.

Deploy rules:

- A deploy must upload all three modules with `main_module: "entry.js"` and keep the bindings above. Uploading EON's `worker.js` alone would remove SJIT.
- To change only EON or only SJIT, replace that one module and re-upload the other two as they are on live.
- The old Worker `sjit-hisab` has no routes, no domain and no cron now. It is kept only for going back.

Going back: point `eon.eliteedition.in/sjit`, `eon.eliteedition.in/sjit/*` and the domain `sjit.eliteedition.in` at `sjit-hisab` again, move the cron back to it, and roll `store-erp` back to the version before the merge.
