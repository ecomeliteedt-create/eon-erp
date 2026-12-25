# Store ERP on Cloudflare (Pages + D1)

Address: **https://eon.eliteedition.in**

The same ERP as on claude.ai, now on your own Cloudflare account:

- **Pages** serves the app.
- **Pages Functions** (`functions/api`) runs the server, the API.
- **D1** stores the data.
- **Cloudflare Access** handles sign-in, with a one-time code sent to each person's email.

Everything runs on Cloudflare's free plans: Access is free for up to 50 users, and D1 gives 5 GB.

## Folder

| Path | What it is |
|---|---|
| `public/` | The ERP app. `js/cf-shim.js` connects it to this server instead of claude.ai. |
| `functions/api/[[path]].js` | The API: sign-in check, roles, data, AI. |
| `schema.sql` | The database table. |
| `schema-chat-all.sql` | All team chat tables in one file (new tables and indexes only; safe to run again). Run once: `npx wrangler d1 execute store-erp-apac --remote --file=schema-chat-all.sql`. It is `schema-chat.sql` + `schema-chat-a.sql` … `schema-chat-f.sql`, `schema-chat-h.sql` in order (kept as the parts it is built from; `tests/chat-all.test.mjs` checks they match). |
| `wrangler.toml` | The Cloudflare settings. Fill these in during step 5. |

## Already set up (8 Dec 2026)

- **Worker** `store-erp`: serves the app and `/api`. The `workers.dev` address is off.
- **D1 database** `store-erp`: holds the `docs` table.
- **Domain:** `eon.eliteedition.in`.
- **Zero Trust team** `eliteedition.cloudflareaccess.com`. Its Access application is "Store ERP".
  - Sign-in is a one-time code sent to the person's email.
  - The policy lets anyone with an email reach the sign-in. The ERP itself then decides access: the owner is Admin, and everyone else waits for approval.
  - To lock it to a fixed list instead, go to Zero Trust → Access → Applications → Store ERP → Policies → Include → Emails.
- **AI:** not set yet. Run:
  ```bash
  npx wrangler secret put ANTHROPIC_API_KEY
  ```
  Or go to Cloudflare dashboard → Workers → store-erp → Settings → Variables and Secrets → Add → Secret, named `ANTHROPIC_API_KEY`.

## Update the app later (on a computer)

```bash
npm install
npx wrangler login
npx wrangler deploy
```

## Moving your data from claude.ai

1. In the claude.ai app: Admin Panel → Backup & data → **Backup (JSON)**.
2. Open https://eon.eliteedition.in and sign in as the owner. Go to Admin Panel → Backup & data → **Restore** and pick that file.
3. **Team:** claude.ai stored users by an internal ID. Delete the old entries, then add each person again by **email** under Users & roles.
4. Photos attached to challans are not in the backup file. Attach them again if you need them.

## Who can do what (checked on the server)

| Role | Access |
|---|---|
| Owner (`OWNER_EMAIL`) and Admin | Everything. |
| Staff | Reads stock, products and orders. Makes entries. Cannot see costs, finance, payments, POs or the log. Cannot change products or settings. |
| Viewer | Read only. |
| Anyone else who passes Access | Sees "Waiting for admin approval" and appears under Access requests. |

## Daily use

- **Live sync:** every open screen checks for changes every 3 seconds.
- **Database backup:** run `npm run backup`. It saves the whole database as one SQL file. The JSON backup button inside the app still works too.
- **Updating the app later:** replace the files in `public/` and run `npm run deploy`.

## Local test

```bash
cp .dev.vars.example .dev.vars
npm run db:init:local
npm run dev
```

Then open http://localhost:8788. It signs you in as `DEV_USER`, and this works only on localhost. If `wrangler dev` uses the custom domain, add `--local-upstream localhost:8788`.

---

## हिंदी में छोटा सार

1. अपने computer पर `npm install`, फिर `npx wrangler login` चलाएँ। Browser में Cloudflare login करें।
2. `npx wrangler d1 create store-erp` चलाएँ। जो ID मिले, उसे `wrangler.toml` में डालें। फिर `npm run db:init` चलाएँ।
3. `npx wrangler pages project create store-erp --production-branch main`, फिर `npm run deploy` चलाएँ।
4. Cloudflare में जाएँ: Workers & Pages → store-erp → Custom domains → `eon.eliteedition.in`।
5. Zero Trust → Access → Applications में `eon.eliteedition.in` जोड़ें। Policy में टीम के email डालें। AUD Tag और team domain को `wrangler.toml` में भरें, अपना email `OWNER_EMAIL` में भरें। फिर `npm run deploy` दोबारा चलाएँ।
6. AI के लिए `npx wrangler pages secret put ANTHROPIC_API_KEY` चलाएँ। Key सिर्फ़ इसी जगह डालें, chat में कभी नहीं।
7. पुराना data लाने के लिए claude.ai वाले app से JSON backup निकालें, और नए app में Admin → Backup & data → Restore करें। उसके बाद team के लोगों को email से फिर से जोड़ें।
