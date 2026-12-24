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

## How a release is made (since v1216a)

No hand patches on the live code any more: EON's server is built from this repo and uploaded whole.

1. Tests: `cd tests && node --no-warnings server.test.mjs`, then the local browser smoke test on the built app.
2. Build `eon.js`: `esbuild worker.js --bundle --format=esm --minify --charset=utf8 --target=es2022 --outfile=eon.js`.
3. Stage it inside Cloudflare: `python3 -I tools/stage_sql.py stage.sql eon.js=eon.js`, then import `stage.sql` into the D1 database `deploy-stage` (D1 import: init, upload to the given address, ingest).
4. Upload changed app files with an assets upload session (manifest of the built `public` folder).
5. One upload of `store-erp`: `entry.js` and `sjit.js` as they are on live, `eon.js` read from `deploy-stage` (check its SHA-256 first), the assets completion token, the same bindings, `keep_bindings: ["secret_text"]`.
6. Check live: home page version, `/api/me` 401, `/sjit/` 302, timer runs without errors.
