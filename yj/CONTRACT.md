# YJ (YAMUNAJI CREATION) module: the contract

Read this file fully before you write code. It is the one document for all 18 feature areas.
The foundation is finished and tested. You fill in ONLY your own files. Everything shared is fixed.

## 1. What you own, what you never touch

For area key `<key>` (for example `sales-invoices-returns`) you own exactly:

| File | What |
|---|---|
| `yj/srv/<key>.js` | your API routes (ES module, exports `routes`) |
| `public/js/yj/<key>.js` | your screens (classic script, uses `window.YJ`) |
| `tests/yj-<key>.test.mjs` | your API tests |
| `yj/schema-<key>.sql` | optional: extra tables / indexes (`CREATE TABLE IF NOT EXISTS yj_...`). Never `ALTER` a shared table. |
| `tests/yj-<key>.browser.mjs` | optional: your browser checks / screenshots |

Never edit: `yj/core.js`, `yj/index.js`, `yj/areas.js`, `yj/calc.js`, `yj/schema.sql`, `public/js/yj/calc.js`, `public/js/yj/ui.js`,
`public/js/yj/shell.js`, `public/js/yj-boot.js`, `public/css/yj.css`, `public/index.html`, `public/css/app.css`, `functions/`, `worker.js`,
`tests/yj-harness.mjs`, `tests/harness.mjs`, any EON file, or another area's file. If something shared is missing or wrong, work around it in
your own file and say so in your final report (one line: what, where). Do not `git commit`, `git add` or `git stash` unless your task says so:
18 agents share this worktree.

Areas, screens (route = the address after `#yamuna/`) and the API path prefixes each area owns (first word of the path under `/api/yj/`):

| Area key | Screens (route) | API prefixes |
|---|---|---|
| `masters-party` | Company Profile (`settings/company`); Party Master (`settings/parties`) | `company`, `parties`, `party-rates` |
| `masters-items` | Item Masters (`settings/items`); Ledger & Groups (`settings/ledgers`); Other Masters (`settings/masters`) | `qualities`, `colours`, `designs`, `processes`, `hsn`, `godowns`, `racks`, `banks`, `terms`, `ledgers`, `ledger-groups`, `series` |
| `grey-inward` | Weaver Inward & Gray Stock (`fabric/grey`) | `grey` |
| `purchase-bills` | Pending Weaver Bills (`purchase/bills`); Grey Return / Debit Note (`purchase/returns`) | `weaver-bills`, `grey-returns` |
| `mill-outward` | Mill Outward Challans (`fabric/mill`) | `mill-challans` |
| `rfd` | RFD Fabric & Processing (`fabric/rfd`) | `rfd` |
| `mill-bills-checking` | Mill Bills (`fabric/mill-bills`); Checking / Grading (`fabric/checking`) | `mill-bills`, `checking` |
| `jobwork` | Job Out (`job/out`); Job Receive (`job/receive`); Jobber Bills (`job/bills`) | `job` |
| `inventory` | Raw Material (`inventory/raw`); Finish Stock (`inventory/finish`); Sample / Approval (`inventory/samples`); Physical Stock Check (`inventory/stock-check`) | `rm`, `finish`, `samples`, `stock-checks` |
| `sales-orders-challans` | Sales Orders (`sales/orders`); Sale Challans (`sales/challans`) | `sales-orders`, `sale-challans` |
| `sales-invoices-returns` | Sales Invoices (Tax Invoice) (`sales/invoices`); Sale Returns / Credit Note (`sales/returns`) | `invoices`, `credit-notes` |
| `receipts-payments` | Receipts (`finance/receipts`); Payments (`finance/payments`); PDC / Cheque Register (`finance/cheques`) | `receipts`, `payments`, `cheques` |
| `vouchers-bank-assets` | Journal / Contra / Expense (`finance/vouchers`); Bank Import (`finance/bank`); Fixed Assets (`finance/assets`) | `vouchers`, `bank`, `assets` |
| `outstanding-interest` | Outstanding (उघराणी) (`finance/outstanding`); Interest (`finance/interest`) | `outstanding`, `interest`, `followups` |
| `ledger` | Ledger (`finance/ledger`) | `ledger` |
| `tax` | GST (`finance/gst`); TDS (`finance/tds`); MSME (`finance/msme`) | `gst`, `tds`, `msme` |
| `reports` | Reports (`reports`) | `reports` |
| `dashboard-admin` | Dashboard (`dashboard`); Tax & Rules (`settings/tax-rules`); Admin Panel (`settings/admin`) | `dashboard`, `rules`, `admin` |

Other areas' tables are theirs to write through their API, but you may READ any table, and you may write the shared registers
(`yj_gl`, `yj_stock_moves`, `yj_bills`, `yj_allocs`, `yj_cost_items`, `yj_tds_entries`, `yj_audit`, `yj_files`) through the core helpers.
When your document must change another area's row (example: an invoice marks its sale challans `billed`; a mill receive updates
`yj_mill_challans.status`; a weaver bill sets `yj_grey_lots.bill_status`), do that update in the same `batch()`: the columns are in the
schema for this purpose. Follow the status words written in `yj/schema.sql` exactly.

Owner decisions (they override the spec): no Purchase Order screens or PO fields; no Complaints module, buttons or links (shortage and
quality claims are debit notes only: "Raise Complaint" / "Link Complaint" buttons in the spec are simply not built); no screen codes
(S25 ...) in any label; Tax (GST, TDS, MSME) is inside Finance; menu and labels exactly as in the shell.

## 2. Units and names (no floats anywhere)

| Thing | Stored / sent as | Example | Column names |
|---|---|---|---|
| Money | integer paise | Rs 1,500.00 = `150000` | `amount`, `taxable`, `cgst`, `total`, `tds`, ... |
| Rate | integer paise per metre | Rs 44.44 = `4444` | `rate`, `cost_rate` |
| Metres (and raw material qty) | integer metres x 100 | 50.25 m = `5025` | `mtr`, `*_mtr`, `qty` |
| Percent | integer basis points | 1.5% = `150`, GST 5% = `500`, TDS 0.1% = `10` | `*_bp` |
| Date | text `YYYY-MM-DD` | `2026-12-25` | `date`, `*_date` |
| Time stamp | integer ms | | `created_at`, `updated_at` |
| Flag | 0 / 1 | | `cancelled`, `active`, `is_*` |
| Id | text from `newId('inv')` | `inv_k3j9...` | `id`, `*_id` |

The API takes and gives these integers. The browser converts what the user typed with `YJ.formData` (`data-t="money|mtr|pct|int"`) and
shows integers with `YJ.rs / YJ.mtr / YJ.pct`. `amount = calc.amt(mtr, rate)`; `gst = calc.pctOf(taxable, gst_bp)`.
Documents are never deleted: set `cancelled = 1` (or `status = 'cancelled'`), remove their postings (`unpost`, `unmove`, `unalloc`,
`cancelBill`, `uncost`, `untds`) and write an `audit` row. The database is YJ only: there is no company_id column.

Names used in the shared registers (use exactly these):

- `yj_gl.src_type` / `yj_allocs.src_type`: `invoice`, `credit_note`, `debit_note`, `purchase_bill`, `voucher`, `interest_note`, `asset_dep`, `stock_check`, `opening`, `cheque`.
- `yj_gl.vtype` (shown in the ledger): `Sales`, `Credit Note`, `Purchase`, `Mill Bill`, `Job Bill`, `Debit Note`, `Receipt`, `Payment`, `Journal`, `Contra`, `Expense`, `Interest`, `Depreciation`, `Opening`, `Stock Adj`, `Brokerage`.
- `yj_bills.doc_type`: `invoice`, `interest_note`, `opening`, `cheque_return` (side R); `weaver_bill`, `mill_bill`, `jobber_bill`, `expense`, `brokerage`, `opening` (side P).
- `yj_stock_moves.doc_type`: `grey_lot`, `mill_challan`, `rfd_receipt`, `checking`, `job_challan`, `job_receipt`, `sample`, `sale_challan`, `credit_note`, `debit_note`, `stock_check`, `opening`.
- `yj_cost_items.ref_type`: `grey_lot`, `mill_challan`, `job_challan`.
- Party roles: `customer`, `weaver`, `mill`, `jobber`, `broker`, `transport`, `supplier`. YJ user roles: `owner`, `accountant`, `godown`, `sales`, `viewer`.

Standard ledger entries (ledger ids are `LED.*`; a party line = `LED.DEBTORS` or `LED.CREDITORS` + `party`):

| Document | Debit | Credit |
|---|---|---|
| Weaver bill | GREY_PURCHASE, CGST_IN / SGST_IN / IGST_IN | CREDITORS+weaver (net of TDS), TDS_PAYABLE |
| Mill bill | PROCESS, input GST | CREDITORS+mill (net of TDS), TDS_PAYABLE |
| Jobber bill | JOB, input GST | CREDITORS+jobber (net of TDS), TDS_PAYABLE |
| Debit note on weaver (return / rate difference) | CREDITORS+weaver | PURCHASE_RETURN, input GST |
| Shortage / quality debit note on mill or jobber | CREDITORS+party | SHORTAGE_REC (+ input GST if charged) |
| Sales invoice | DEBTORS+customer | SALES, CGST_OUT / SGST_OUT / IGST_OUT, ROUND_OFF (either side) |
| Brokerage on an invoice | BROKERAGE | CREDITORS+broker (net), TDS_PAYABLE |
| Credit note | SALES_RETURN, output GST | DEBTORS+customer |
| Receipt | bank / cash ledger, DISCOUNT, RATE_DIFF, TDS_RECEIVABLE | DEBTORS+customer |
| Payment | CREDITORS+party | bank / cash ledger, TDS_PAYABLE (if cut now), DISCOUNT (received) |
| Interest debit note | DEBTORS+customer | INTEREST_INCOME (+ output GST if the setting says so) |
| Expense | expense ledger, input GST | bank / cash, or CREDITORS+party |
| Depreciation | DEPRECIATION | FIXED_ASSETS |

Stock stages and who moves what (`move()`; every metre is in exactly one stage):

| Document | Item | from -> to |
|---|---|---|
| Grey inward | tp | null -> grey |
| Grey return debit note | tp | grey -> weaver_return |
| Mill outward (fresh) | tp | grey -> mill |
| Mill outward (re-process) | roll | finish (or rfd) -> mill |
| Mill receive | roll (new row in `yj_rolls`, status `checking`) | mill -> rfd (see the note) |
| Checking | roll | rfd -> finish (+ gain: null -> finish; loss: rfd -> shortage) |
| Job out | roll | finish -> jobber |
| Job receive | roll | jobber -> finish (short metres: jobber -> shortage on close) |
| Sample out / back | roll | finish -> sample / sample -> finish |
| Sale challan | roll | finish (or sample) -> sold |
| Sale return | roll | sold -> finish |
| Stock check adjustment | tp / roll | stage -> adjust, or null -> stage |

Note on mill receive: the TPs of the challan stay in `mill` until metres come back. On each receipt write, per new roll,
`move({ item_type: 'roll', item_id: roll.id, from: 'mill', to: 'rfd', mtr: roll.mtr, ref_type: 'mill_challan', ref_id: challan.id, ... })`.
When the challan is closed, write the shortage (sent - received, if more than zero) as ONE move
`{ item_type: 'roll', item_id: challan.id, from: 'mill', to: 'shortage', mtr: short, doc_type: 'rfd_receipt', ... }` (a gain: `from: null, to: 'mill'`
first, so `mill` ends at zero for a closed challan). Stock at mill = `stockByStage().mill` = sum of open balances = `millSummary` balance.

## 3. Server: how an area adds routes

`yj/srv/<key>.js` exports one array. The router (`yj/index.js`) has already wired your file.

```js
import { err, V, all, first, batch, ins, upd, audit, checkLock, need, withNo, post, bill, LED, calc, newId, mustGet } from '../core.js';

async function list(c) {
  const rows = await all(c.db, 'SELECT * FROM yj_invoices WHERE date BETWEEN ? AND ? ORDER BY date DESC, invoice_no DESC', V.date(c.q, 'from', { req: true }), V.date(c.q, 'to', { req: true }));
  return { rows };
}
async function create(c) {
  need(c, 'owner', 'accountant', 'sales');                 // role check (403 otherwise)
  const b = c.body, date = V.date(b, 'date', { req: true }), customer_id = V.id(b, 'customer_id', { req: true, label: 'Customer' });
  await checkLock(c, date);                                 // period lock (423)
  const id = newId('inv');
  const r = await withNo(c, 'invoice', date, async no => [  // takes YJ-2627-0001, runs ONE batch, gives the number back on failure
    ins(c, 'yj_invoices', { id, invoice_no: no, date, customer_id, /* ... */ }),
    post(c, { date, vtype: 'Sales', vno: no, src_type: 'invoice', src_id: id, lines: [/* ... */] }),
    audit(c, { action: 'add', screen: 'Sales Invoices', tbl: 'yj_invoices', row_id: id, doc_no: no })
  ]);
  return { id, invoice_no: r.no };
}
export const routes = [
  ['GET', 'invoices', list],
  ['POST', 'invoices', create],
  ['GET', 'invoices/:id', async c => ({ invoice: await mustGet(c.db, 'yj_invoices', c.p.id, 'Invoice') })],
  ['POST', 'invoices/:id/cancel', cancel, { roles: ['owner', 'accountant'] }]
];
```

Rules:
- A route is `[METHOD, 'path/:param', handler, { roles }?]`. The path is under `/api/yj/` and MUST start with one of your prefixes
  (table above). Methods: GET (read), POST (create / action), PUT (edit), DELETE. Exact words win over `:params`.
- The handler gets one object `c`: `c.db` (D1), `c.u` (`{ id, op, name, role }`), `c.q` (query string object), `c.p` (path params),
  `c.body` (parsed JSON object on non-GET), `c.now` (ms), `c.today` (`YYYY-MM-DD`, India), `await c.settings()`, `c.env`, `c.url`, `c.request`.
- Return a plain object (sent as JSON, 200) or a `Response`. To refuse: `throw err(400, 'Customer is needed')` (also 403, 404, 409, 423).
  The client shows `error.message` to the user: write it in plain words.
- The router has already checked: signed in, member of Yamuna Ji (or EON admin), YJ_DB present, role `viewer` cannot call non-GET.
  You check finer roles with `need(c, ...)` or `{ roles: [...] }`, and hide money from `godown` with `stripMoney` / `canMoney(c.u)`.
- D1 has no open transactions. Read first, validate, then put EVERY write of one save into ONE `batch(c.db, [...])` (all or nothing).
  Ids are made before the batch with `newId()`, so rows can point at each other. Max 100 bound values per statement: insert rows one
  statement each (`insMany`), read long id lists with `allIn`.
- Guard against a second save racing the first with a condition in the statement: `upd(c, 'yj_rolls', id, { status: 'sold' }, "status IN ('free','booked')")`
  and check the answer: `const res = await batch(...); if (!res[i].meta.changes) ...` or re-read after. Unique indexes in the schema already
  stop: a TP on two mill challans, a repeated weaver challan no, a repeated bill no of one party, repeated document numbers.
- Never compute shortage, finish cost, interest, GST split, TDS, due date, outstanding or stock yourself: use `calc.*` and the core queries
  (`millSummary`, `jobSummary`, `millCost`, `outstanding`, `stockByStage`, `creditCheck`, `tdsFor`, `gstFor`). One number, one function.
- No external calls (no IRN / e-way / WhatsApp / SMS / bank API). IRN and e-way are number fields typed by the user plus a status.
- Lists: return `{ rows: [...] }` already joined with the names the table needs (party_name ...). Period lists take `from` and `to`.

### Core helpers (`yj/core.js`)

| Helper | Use |
|---|---|
| `err(status, message, extra?)` | `throw err(400, 'Rate is needed')` |
| `V.str(b,'name',{req,max,label})`, `V.int(b,'amount',{req,min,max,def,label})`, `V.date(b,'date',{req})`, `V.one(b,'mode',['part','close'],{def})`, `V.bool(b,'x')`, `V.id(b,'party_id',{req,label})`, `V.arr(b,'lines',{req,max})` | clean input or 400. `V.int` min defaults to 0 (pass `min: -1e12` for signed). |
| `all(db, sql, ...args)` -> rows, `first(db, sql, ...args)` -> row or null, `stmt(db, sql, ...args)` -> statement | reads / raw statement |
| `batch(db, [stmt, [stmts], null])` | ONE transaction; nested lists flattened; returns D1 results (`.meta.changes`) |
| `ins(c, 'yj_x', row)`, `insMany(c, 'yj_x', rows)`, `upd(c, 'yj_x', id, set, whereSql?)`, `del(c, 'yj_x', id)` | statements; stamp columns added for you |
| `mustGet(db, 'yj_x', id, 'Invoice')` | row or 404 |
| `allIn(db, 'SELECT * FROM yj_rolls WHERE id IN (??)', ids)` | long id lists, chunked |
| `newId('inv')` | new id |
| `await c.settings()` / `getSettings(db)` | settings object (defaults in `DEFAULT_SETTINGS`): `eway_limit`, `einvoice_on`, `default_interest_bp`, `default_credit_days`, `default_allowed_shortage_bp`, `check_diff_bp`, `msme_days`, `msme_days_no_agreement`, `msme_alert_before`, `jobwork_limit_days`, `jobwork_alert_days`, `credit_limit_mode`, `interest_gst_bp`, `itc_reversal_days`, `sample_alert_days`, `unbilled_alert_days`, `lock_date`, `tds_*_section`, `books_start` |
| `setSetting(c, k, v)` | statement |
| `await checkLock(c, date)` | throws 423 inside a locked period. Call before every dated write (create, edit, cancel). |
| `need(c, 'owner', 'accountant')`, `canMoney(c.u)`, `canWrite(c.u)`, `isOwner(c.u)`, `stripMoney(c, rows, ['rate','amount'])` | roles |
| `audit(c, { action, screen, tbl, row_id, doc_no, old, new, note })` | statement; one for every add / edit / cancel |
| `await peekNo(db, key, date)` | next number, not reserved (to show in a new form; also `GET /api/yj/next-no?key=&date=`) |
| `await withNo(c, key, date, async no => [stmts], count?)` | the way to save a numbered document. Returns `{ no, nos, result }` |
| `await takeNo(db, key, date, count?)`, `giveBack(db, taken)` | lower level |
| `suffixOf(i)` | 0 -> 'A', 1 -> 'B' (part receipts: `YJ-RFD-<challan no without dash>-A`; see rfd) |
| `LED.*` | system ledger ids (list below) |
| `post(c, { date, vtype, vno, src_type, src_id, narration, lines: [{ ledger, party, dr, cr, narration }] })` | list of statements; throws unless debit = credit; zero lines dropped |
| `unpost(c, src_type, src_id)` | statement: remove a document's ledger lines (edit = unpost + post) |
| `await ledgerBalance(db, ledgerId, { party, from, upto })` -> `{ dr, cr, bal }`, `await partyBalance(db, partyId, upto?)` | plus = debit |
| `move(c, { date, item_type: 'tp'|'roll', item_id, from, to, mtr, quality_id, party_id, ref_type, ref_id, doc_type, doc_id, doc_no })`, `unmove(c, doc_type, doc_id)` | stock movement statements |
| `await stockByStage(db, upto?)` | `{ grey, mill, rfd, finish, jobber, sample, sold, weaver_return, shortage, adjust }` |
| `costItem(c, { date, ref_type, ref_id, kind, amount, src_type, src_id, note })`, `uncost(c, src_type, src_id)` | extra cost on a lot / challan (debit note = negative) |
| `await millSummary(db, { id, status, mill_id, from, to, open })` | the ONE source for sent / received / balance / shortage of mill challans (fields: `sent_mtr, received_mtr, balance_mtr, short_mtr, short_bp, allowed_mtr, excess_mtr, dn_amount, over, days, mill_name, quality_name, process_name, receipts`) |
| `await jobSummary(db, { id, status, jobber_id, from, to, open })` | same for job challans |
| `await millCost(db, challanId)` | `{ greyValue, charges, debitNotes, goodMtr, rate }` finish cost per metre |
| `bill(c, { side, party_id, doc_type, doc_id, doc_no, doc_date, credit_days, amount, interest_bp, broker_id, itc })` -> `{ id, stmt }` | open-item register row (due date = date + credit days) |
| `alloc(c, { bill_id, date, kind, amount, src_type, src_id, src_no })`, `unalloc(c, src_type, src_id)`, `cancelBill(c, doc_type, doc_id)` | bill-to-bill adjustment |
| `await outstanding(db, { side, party_id, broker_id, asOn, overdueOnly, all, bill_ids, withAllocs })` | the ONE source for pending / overdue / interest per bill (`paid, pending, days, over_days, interest, bucket, party_name, broker_name, msme`) |
| `await billPending(db, billId)` | pending paise of one bill |
| `await creditCheck(c, partyId, addAmount, date)` | `{ ok, mode: 'warn'|'block', limit, used, over_limit, overdue, reasons }`. `block`: refuse with `err(409, reasons.join('. '))`; `warn`: save and return `warnings: reasons` |
| `await tdsFor(c, { party_id, section, base, date, exclude_src_id })` | `{ applies, section, bp, amount, kind, pan, no_pan, year_before }` from `yj_tax_rules`. The year base is that section only, up to the date. No valid PAN: the rate is the higher of the section rate and `tds_no_pan_bp` (20%; `tds_no_pan_194q_bp` 5% for 194Q / 194-O) |
| `guard(c, table, where, ...args)`, `raced(e)` | `guard` = a statement for a batch that stops the whole batch when a row matches `where` (use it so two saves at once cannot both pass a check); `raced(e)` tells that a batch stopped for that reason, to answer 409 |
| `await interestGstPlan(c, party_id, [{ bill_id, interest }])`, `await interestNoteTax(db, notes)` | GST of an interest debit note at the rates of the invoices it is for; the stored tax of notes (old notes: from their ledger lines) |
| `tdsEntry(c, { date, direction, section, party_id, pan, base, rate_bp, amount, src_type, src_id, doc_no })`, `untds(c, src_type, src_id)` | TDS register row |
| `await gstFor(c, partyId, taxable, gstBp)` | `{ cgst, sgst, igst, tax, inter }` by company state vs party state |
| `await company(db)`, `await party(db, id)`, `rolesOf(partyRow)`, `ROLE_COL` | small reads |
| `saveFile(c, { name, mime, data, ref_type, ref_id })` -> `{ id, stmt }` | scan / photo (also `POST /api/yj/files`, `GET /api/yj/files/:id`) |
| `calc.*` | shared calculations (next section) |

`LED`: CASH, BANK, DEBTORS, CREDITORS, SALES, SALES_RETURN, GREY_PURCHASE, PURCHASE_RETURN, RM_PURCHASE, PROCESS, JOB, FREIGHT, SHORTAGE_REC,
CGST_IN, SGST_IN, IGST_IN, CGST_OUT, SGST_OUT, IGST_OUT, TDS_PAYABLE, TDS_RECEIVABLE, INTEREST_INCOME, BROKERAGE, DISCOUNT, RATE_DIFF,
ROUND_OFF, BANK_CHARGES, DEPRECIATION, FIXED_ASSETS, STOCK_ADJ, CAPITAL, SUSPENSE, PDC_IN_HAND, GAIN_SALE, LOSS_SALE. The id is `'L_' + name`. Cash / bank ledgers are
`yj_ledgers` rows with `kind` `cash` / `bank` (each `yj_banks` row points at its ledger with `ledger_id`). A party never has its own
`yj_ledgers` row: its account is every `yj_gl` line with its `party_id`.

Number series keys (`withNo(c, key, ...)`): `grey_lot` LOTGRAY-01, `mill_challan` YJMC-01, `checking`, `job_challan`, `job_receipt`, `sample`,
`stock_check`, `sales_order`, `sale_challan`, `invoice` YJ-2627-0001, `credit_note`, `debit_note`, `interest_note`, `receipt`, `payment`,
`journal`, `contra`, `expense`, `roll` R-00001. Templates are rows of `yj_series_def` (editable by masters-items).

### Shared calculations (`calc`, same file on server and browser: `public/js/yj/calc.js`)

| Function | Result |
|---|---|
| `toPaise('1,234.50')` 123450, `toMtr('50.25')` 5025, `toBp('1.5')` 150 | text -> integer (NaN when not a number) |
| `fmtRs(p)` "1,23,456.78", `fmtMtr(m)`, `fmtPct(bp)` "10.00%", `fmtRate(p)`, `plain2(n)` "1234.50", `dmy('2026-12-25')` "25-12-2026" | integer -> text |
| `amt(mtr, rate)`, `pctOf(amount, bp)`, `rateOf(amount, mtr)`, `mulDiv(a, b, c)` | exact integer maths |
| `shortage({ sentMtr, receivedMtr, allowedBp, sentValue, closed })` | `{ closed, balanceMtr, shortMtr, shortBp, allowedMtr, excessMtr, excessBp, dnAmount, over }`. 5000 sent, 4500 received, 6% allowed, value Rs 1,60,000: shortBp 1000, excessMtr 20000, dnAmount 640000 |
| `finishCostRate({ greyValue, charges, debitNotes, goodMtr })` | paise per metre: (16000000 + 4000000) / 4500 m = 4444 |
| `dueDate(date, creditDays)`, `addDays`, `daysBetween(a, b)`, `isDate`, `todayIST()` | dates |
| `interest(amount, monthlyBp, days)` | Rs 1,00,000 at 150 bp for 30 days = 150000 |
| `billInterest({ amount, dueDate, monthlyBp, payments: [{ date, amount }], asOn })` | `{ interest, daysLate, balance, parts: [{ from, to, days, amount, interest }], upto }` (recalculated on each part payment) |
| `gstSplit({ taxable, gstBp, fromState, toState })` | `{ cgst, sgst, igst, tax, inter }` |
| `roundOff(amount)` | `{ rounded, diff }` to the rupee |
| `tds({ base, rule, kind, yearBefore, mode })` | `{ applies, bp, amount, on }` (194C: single bill above Rs 30,000 or year above Rs 1,00,000; 194Q: only above Rs 50 lakh) |
| `fyOf(date)` "2627", `fyRange(date)`, `quarterOf(date)`, `periodRange(name, today, from, to)`, `ageBucket(days)` | periods |
| `validGstin`, `validPan`, `stateOfGstin`, `panOfGstin`, `tdsKindOfPan`, `STATES` | GSTIN / PAN |
| `amountInWords(paise)`, `numWords(n)` | "Rupees Six Thousand Four Hundred Only" |

### Core routes (already built)

- `GET /api/yj/boot` -> `{ user: { id, name, role, money, write }, today, fy, company, parties (lite, with roles[]), qualities, colours, designs, processes, godowns, racks, banks, ledgers, groups, settings }`
- `GET /api/yj/next-no?key=invoice&date=2026-12-25` -> `{ no }`
- `POST /api/yj/files` `{ name, mime, data, ref_type, ref_id }` -> `{ id }`; `GET /api/yj/files/:id` -> the file.

## 4. Client: how an area adds screens

`public/js/yj/<key>.js` is a classic script inside an IIFE. It is loaded only when the user opens Yamuna Ji. Use `window.YJ` only
(no EON globals). Port the approved mockup's markup and classes for your screen; replace its sample data with API data.

```js
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ;
  YJ.css('grey-inward', '.gi-tp input{width:90px}');            // only if you need area-only rules
  YJ.screen('fabric/grey', { title: 'Weaver Inward & Gray Stock', async render(el, ctx) {
    const { rows, kpi } = await YJ.get('grey', { from: ctx.period.from, to: ctx.period.to });
    const st = ctx.state; st.bill = ctx.query.f === 'pending' ? 'pending' : st.bill || 'all'; st.q = st.q || '';
    ctx.actions({ lotnew: () => openNew(ctx), view: id => openView(id) });   // <button data-act="view" data-id="...">
    ctx.draw(() => {                                              // runs now and again on every sort / search / seg click
      const list = rows.filter(r => (st.bill === 'all' || r.bill_status === st.bill) && YJ.hit(st.q, r.lot_no, r.weaver_name, r.challan_no));
      el.innerHTML = YJ.kpis([{ l: 'Gray Stock Mtr', v: YJ.mtr(kpi.mtr) + ' <em>mtr</em>', s: kpi.tp + ' TP', c: 'c-blu' }])
        + `<div class="tool card">${YJ.search('q', st.q, 'Search lot, weaver, challan')}${YJ.seg('bill', [['all', 'All', rows.length], ['pending', 'Bill Pending']], st.bill)}
           <div class="acts"><button data-act="xls">Excel</button><button class="b-ind" data-act="lotnew">+ Grey Inward</button></div></div>`
        + YJ.table('grey', [
            { k: 'no', l: 'Lot No', v: r => r.lot_no, r: r => `<span class="lnk">${esc(r.lot_no)}</span>` },
            { k: 'date', l: 'Inward Date', v: r => r.date, r: r => YJ.dmy(r.date) },
            { k: 'mtr', l: 'Total Mtr', n: 1, v: r => r.total_mtr, r: r => YJ.mtr(r.total_mtr) },
            { k: 'rate', l: 'Rate', n: 1, money: 1, r: r => YJ.rate(r.rate) },
            { k: 'st', l: 'Bill Status', r: r => YJ.status(r.bill_status === 'pending' ? 'Bill Pending' : 'Bill Received') },
            { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button></div>` }
          ], list, { onRow: id => openView(id) });
    });
  } });
})();
```

Rules:
- `render(el, ctx)`: load data, then call `ctx.draw(fn)`. `fn` only builds HTML from data you already hold (no fetch inside).
  `el` is a fresh element each time the screen opens, so listeners you add to `el` do not pile up.
- `ctx`: `route`, `rest` (extra address after your route), `query` (object), `period` (`{ name, from, to, label }` from the one dropdown;
  the shell calls `render` again when it changes), `state` (your object, kept while the page is open: filters, search text),
  `title`, `el`, `draw(fn)`, `actions(map)`, `reload()` (fetch and draw again, same scroll position).
- Built-in behaviour, by attribute, inside the screen: `data-go="route?query"` (navigate; also from a popup), `th` sort,
  `data-search="key"` / `data-seg` / `data-chip` with `data-key` (set `ctx.state[key]`, redraw), `data-act="name" data-id="..."`
  (calls `ctx.actions` handler `(id, button, event)`), table row click (`opts.onRow(row.id, row)`).
- After a save: `YJ.closeDialog(); YJ.toast('Saved LOTGRAY-23'); ctx.reload();`. After a master changed: `await YJ.reboot()`.
- Money and rates never appear for the godown role: mark table columns `money: 1`, and guard KPI cards / fields with `YJ.canMoney()`.
  Hide buttons the role cannot use with `YJ.canWrite()` / `YJ.role()` (the server refuses anyway).
- Labels exactly as in the spec / mockup (English; Hindi words as written there, e.g. "Outstanding (उघराणी)", "धारा"). No screen codes.
- No new colours or fonts on screens. Use EON classes from `public/css/app.css` (`card`, `tool`, `kpis`, `kpi`, `seg`, `chip`, `acts`,
  `b-ind`, `b-red`, `note`, `scroll`, `search`, `pill`, `pop`, `foot`, `head2`, `pad`, `small`, `n`, `c`) and the YJ classes in
  `public/css/yj.css` (`yjdlg`, `big`, `yjgrid`, `g2`, `yjleft`, `yjright`, `fgrid`, `w2`, `sec`, `yjtotals`, `yjtbl`, `dense`, `lnk`, `chips`,
  `kpis six|yjdash|lg4|yjrep n3|n4`, `yjpick`, `yjerr`, `paper`, `pp-*`, `paperwrap`, `waphone`, `wa-*`, `yjwa`, `yjwaside`).
  A4 papers: white, black text, thin grey lines; indigo only on the company name and the title rule (the `paper` / `pp-*` classes do this).
- Phone: screens must work at 390 px wide: tables sit in `.scroll` (side scroll), `.yjgrid` and `.fgrid` already fold to one column,
  popups are `96vw`. Do not add a fixed bottom bar (EON's own phone bar is there).

### `window.YJ` helpers (`public/js/yj/ui.js`, `shell.js`)

| Helper | Use |
|---|---|
| `YJ.calc` | the shared calculations (section 3) |
| `await YJ.get(path, params)`, `YJ.post(path, body)`, `YJ.put`, `YJ.del`, `YJ.api(method, path, body)` | call `/api/yj/...`; throws `Error(message)` with `.status` |
| `YJ.boot` | the boot answer; `await YJ.reboot()` reads it again |
| `YJ.party(id)`, `YJ.partyName(id)`, `YJ.parties('weaver')`, `YJ.quality(id)`, `YJ.qualityName`, `YJ.colourName`, `YJ.designName`, `YJ.processName`, `YJ.godownName`, `YJ.rackName`, `YJ.ledgerName` | masters |
| `YJ.canMoney()`, `YJ.canWrite()`, `YJ.isOwner()`, `YJ.role()` | role of the user |
| `YJ.rs(p)`, `YJ.rsBig(p)` "Rs 1,500.00", `YJ.money(p)` (KPI HTML), `YJ.mtr(m)`, `YJ.pct(bp)`, `YJ.rate(p)`, `YJ.dmy(iso)`, `YJ.drcr(p)` "1,500.00 Dr", `YJ.inVal(n)` (integer -> input text), `YJ.days(a, b?)`, `YJ.today()` | formatting |
| `YJ.esc(text)`, `YJ.$(sel, root)`, `YJ.$$(sel, root)` | basics. ALWAYS `esc()` data you put in HTML. |
| `YJ.toast(msg)`, `YJ.error(e)` | message at the bottom |
| `YJ.kpis([{ l, v, s, c, go }], grid?)` | KPI cards (`c`: c-grn c-ind c-blu c-amb c-org c-red; `go`: route to open) |
| `YJ.pageHead(title, sub)`, `YJ.search(key, value, placeholder)`, `YJ.seg(key, [[value, label, count]], current)`, `YJ.chips(key, [...], current)`, `YJ.hit(q, ...values)` | tool bar parts |
| `YJ.chip(text, cls)`, `YJ.status('Open')`, `YJ.STATUS` | status pills (add words: `Object.assign(YJ.STATUS, { 'IRN Pending': 'rt-amb' })`; classes rt-grn rt-amb rt-red rt-ch rt-mut st-org) |
| `YJ.table(id, cols, rows, { max, empty, onRow, foot, dense })` | sortable table HTML. col: `{ k, l, n, c, v, r, x, money }` |
| `YJ.tableData(id)`, `YJ.exportExcel(title, 'tableId')` or `(title, head, body)`, `YJ.exportPdf(title, 'tableId' | head, body, { landscape, sub, right })` | export what is on screen (vendored xlsx / jsPDF) |
| `YJ.dialog(html, { cls: 'big', onInput: d => recalc(d), actions: { save(btn, d) {} }, onClose })`, `YJ.closeDialog()`, `YJ.dlgError(d, msg)`, `YJ.busy(btn, async () => {})` | popup (`<div class="dlg">...<p class="yjerr" data-err></p><div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save</button></div></div>`). An error thrown in an action is shown in `[data-err]`. |
| `await YJ.confirm(msg, { ok, danger })`, `await YJ.ask(title, { label, required, value })` | yes / no, one text answer |
| `YJ.field(label, inputHtml, cls)`, `YJ.opts(list, selectedId, labelFn, blank)` | form parts |
| `YJ.formData(root)`, `YJ.rowsData(tbody)` | read a form: `data-t="money|mtr|pct|int"` converts to integers; a grid body is `<tbody data-rows>` with one `<tr>` per row |
| `YJ.picker({ name, items: [{ id, label, sub }], value, placeholder, required })`, `YJ.partyPicker(name, role, value, { placeholder, required })`, `YJ.pickValue(root, name, id)` | searchable picker (keyboard: arrows, Enter). `role` may be a list. |
| `YJ.upload(file, { ref_type, ref_id })` -> id, `YJ.fileUrl(id)` | scans / photos (max about 1.4 MB) |
| `YJ.paper(paperHtml, { title, landscape, wa: { phone, text }, extra, actions })` | A4 preview popup with Print / Save PDF (and WhatsApp) |
| `YJ.printPaper(htmlOrElement, { landscape })` | print ONLY the `.paper` sheets |
| `YJ.paperHead(title)`, `YJ.paperFoot(left?, right?)` | company block and footer of a paper |
| `YJ.waLink(phone, text)`, `YJ.whatsapp(phone, text)`, `YJ.waPreview({ name, phone, text, file, fileInfo })` | WhatsApp: opens wa.me with the text ready (no API); phone-style preview as in the mockups |
| `YJ.lib('bc')` (JsBarcode), `YJ.lib('qr')`, `YJ.lib('xlsx')`, `YJ.lib('pdf')`, `YJ.lib('at')` | vendored libraries, loaded on first use (reading an Excel / CSV upload: `await YJ.lib('xlsx'); XLSX.read(...)`) |
| `YJ.css(areaKey, cssText)` | your area's own style rules |
| `YJ.screen(route, { title, roles?, render })`, `YJ.go(route, query?)`, `YJ.href(route, query?)`, `YJ.refresh()`, `YJ.redraw()`, `YJ.period()`, `YJ.comingSoon` | shell |
| `YJ.action(name, fn)`, `YJ.run(name, args)`, `YJ.has(name)` | cross-area popups (below) |

### Cross-area actions

A button on your screen that must open another area's popup calls `YJ.run(name, args)`. The owner area registers it once with
`YJ.action(name, fn)` at the top level of its file. If the owner has not built it yet the user sees "This part is not ready yet", so always
guard nothing and just call. Names and arguments (fixed):

| Action | Owner area | Arguments | Does |
|---|---|---|---|
| `party.new` / `party.edit` | masters-party | `{ role }` / `{ id }` | Party popup |
| `party.ledger` | ledger | `{ party_id }` | opens Finance > Ledger for the party (`YJ.go('finance/ledger', { party })`) |
| `ledger.open` | ledger | `{ ledger_id }` or `{ party_id }`, `{ from, to }` | same, any ledger |
| `ledger.whatsapp` | ledger | `{ party_id }` | WhatsApp ledger preview |
| `doc.open` | dashboard-admin | `{ type, id }` (`type` = a `src_type` / `doc_type` name) | opens the document: runs `<type>.view` if registered, else goes to its list screen |
| `grey.new`, `grey_lot.view` | grey-inward | `{}` / `{ id }` | Grey inward popup / lot view |
| `weaver_bill.attach` | purchase-bills | `{ lot_ids }` | Attach Bill popup |
| `purchase_bill.view` | purchase-bills (grey), mill-bills-checking (mill), jobwork (jobber): each registers `weaver_bill.view`, `mill_bill.view`, `jobber_bill.view`; dashboard-admin's `doc.open` picks by the bill's type | `{ id }` | bill view |
| `debit_note.view`, `debit_note.new` | purchase-bills | `{ id }` / `{ party_id, kind, ref_type, ref_id, amount, mtr }` | debit note view / new (mill and jobber shortage notes too: purchase-bills owns `yj_debit_notes`) |
| `mill_challan.new`, `mill_challan.view` | mill-outward | `{ lot_id, tp_ids }` / `{ id }` | Mill Outward popup / view |
| `rfd.receive`, `rfd_receipt.view` | rfd | `{ challan_id }` / `{ id }` | Mill Receive popup / view |
| `mill_bill.new` | mill-bills-checking | `{ challan_ids }` | Mill Bill popup |
| `checking.start` | mill-bills-checking | `{ receipt_id }` or `{ job_receipt_id }` | Checking popup |
| `job_challan.new`, `job_challan.view`, `job.receive` | jobwork | `{ roll_ids }` / `{ id }` / `{ challan_id }` | Job Out popup / view / Job Receive popup |
| `roll.view` | inventory | `{ id }` | roll history popup |
| `sample.new` | inventory | `{ roll_ids }` | Give Sample popup |
| `sales_order.view` | sales-orders-challans | `{ id }` | order view |
| `sale_challan.new`, `sale_challan.view` | sales-orders-challans | `{ order_id, roll_ids, customer_id, sample_id }` / `{ id }` | Sale Challan popup / view |
| `invoice.new`, `invoice.view` | sales-invoices-returns | `{ challan_ids }` / `{ id }` | New Invoice popup / invoice view (print, WhatsApp) |
| `credit_note.new`, `credit_note.view` | sales-invoices-returns | `{ invoice_id }` / `{ id }` | Credit Note popup / view |
| `receipt.new` | receipts-payments | `{ party_id, bill_ids }` | Receipt popup |
| `payment.new` | receipts-payments | `{ party_id, bill_ids }` | Payment popup |
| `voucher.view` | receipts-payments (receipt, payment), vouchers-bank-assets (journal, contra, expense): each registers `receipt.view`, `payment.view`, `journal.view`; dashboard-admin's `doc.open` picks by vtype | `{ id }` | voucher view |
| `interest_note.new`, `interest_note.view` | outstanding-interest | `{ party_id, bill_ids }` / `{ id }` | Interest Debit Note popup / view |
| `outstanding.statement`, `outstanding.remind` | outstanding-interest | `{ party_id }` | A4 statement / WhatsApp reminder |

Reading another area's data on your screen (example: the invoice popup lists unbilled sale challans): read the tables yourself in YOUR
route (`GET invoices/unbilled-challans`), do not call the other area's API.

## 5. Tests and screenshots

```
node tests/yj-<key>.test.mjs          # your API tests (in-memory database, real router, made-up data)
node tests/yj-core.test.mjs           # foundation tests: must stay green
```

```js
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';
const yj = await makeYj();                                   // YJ database + made-up seed
const { api, S } = yj;                                       // S: seed ids
await test('new invoice posts a balanced entry', async () => {
  const rolls = await yj.fx.rolls({ count: 2, mtr: 10000 }); // quick rolls in finish stock (another area's document)
  const r = await api('POST', 'invoices', { /* ... */ }, 'acc');   // 4th argument = user: owner (default) | acc | godown | sales | viewer | outsider
  eq(r.status, 200);
  const t = yj.q1("SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type='invoice' AND src_id=?", r.body.id); eq(t.dr, t.cr);
});
done();
```

- `yj.api(method, path, body, who)` -> `{ status, body, headers }`. `yj.q(sql, ...args)` rows, `yj.q1` one row. `yj.c(who)` a context for calling
  core helpers directly. `yj.db` the database.
- Seed (`yj.S`): parties `weaverA`, `weaverB` (MSME), `millM1` (company, 194C 2%, allowed 6%), `millM2` (individual, 1%), `jobberJ1`,
  `brokerP`, `custX` (Gujarat, dhara 90, 1.5%, limit Rs 2,50,000, broker P), `custY` (Maharashtra: IGST), `custZ`, `transT`; qualities `q1`, `q2`;
  colours `colBlue`, `colRed`; design `des1`; processes `procRfd` (Rs 8), `procPrint` (Rs 12); `godown`, racks `rackA1`, `rackA2`; `bank`.
  Company: Gujarat (24), fake GSTIN 24AAAAA0000A1Z5.
- Fixtures (`yj.fx`), for documents another area owns: `lot({ tps, rate, weaver_id, date })`, `millChallan({ lot, rate, allowed_bp })`,
  `rolls({ count, mtr, cost_rate, status, grade })`, `invoice({ customer_id, taxable, date, credit_days, interest_bp })`,
  `purchaseBill({ type, party_id, taxable, tds, date })`, `settle({ bill_id, amount, date })`. They write straight to the tables with the
  core helpers. Need another shape? Build it in your test with `yj.c()` + `core.ins / core.batch`.
- Made-up data only: "Sample Customer X", fake GSTINs. Never a real name, phone, email or GSTIN.
- Tests must not depend on today's date unless they use `TODAY`; pass explicit dates.

Screenshot of your screen (real client, in-memory API):

```js
import { makeYj, openYj } from './yj-harness.mjs';
const yj = await makeYj();  /* create data through your API or yj.fx */
const b = await openYj(yj, { route: 'sales/invoices' });     // options: who, query, phone: true (390 px), width, height, scale
await b.shot('/abs/path/sales-invoices.png');                 // full page; { full: false } = the window only
await b.page.click('[data-act="new"]'); await b.shot('/abs/path/sales-invoice-popup.png', { full: false });
await b.go('sales/returns');                                  // another YJ screen in the same page
console.log(b.errors);                                        // page errors: must be empty
await b.close();
```

Playwright is pre-installed (`/opt/node22/lib/node_modules/playwright`); never run `playwright install`. Save screenshots outside the repo
(your scratch folder) and LOOK at them (Read tool) next to the mockup PNG of your screen. Check the phone width too.

Before you finish: `node --check` your two JS files, your test file green, `node tests/yj-core.test.mjs` green, no page errors.

### YJ roles

The YJ role of a signed-in EON user: the `yj_users` row for the user (`op` = EON user id) if there is one; otherwise EON admin = `owner`,
EON view-only user = `viewer`, any other member of the Yamuna Ji company = `accountant`. An EON admin is always `owner`.
`godown`: no rates or amounts anywhere, and no Finance, Reports or Settings groups (the shell hides them). `sales` and `viewer`: no Settings.
`viewer`: GET only. Finer rules are yours: `need(c, ...)` on the server, `roles: [...]` in `YJ.screen` / hidden buttons on the client.
Owner-only by the spec: unlock a period, year closing, waive interest, post a stock-check adjustment, change tax rules.

## 6. Tables

Full definitions with comments: `yj/schema.sql` (read the part for your area: the comments give every status word).
Every table also has `created_by, created_at, updated_by, updated_at` (not repeated below; `ins` / `upd` fill them).


**company, settings, users, audit, files**

- `yj_company`: id, name, code, address, city, pin, state_code, state, gstin, pan, tan, phone, email, udyam_no, logo_file, invoice_terms, jurisdiction
- `yj_settings`: k, v
- `yj_users`: op, name, role, active, last_seen
- `yj_audit`: id, at, by, by_name, action, screen, tbl, row_id, doc_no, old_json, new_json, note
- `yj_files`: id, name, mime, size, data, ref_type, ref_id
- `yj_series`: key, fy, next
- `yj_series_def`: key, label, template, width
- `yj_year_close`: fy, closed_at, closed_by, note

**masters**

- `yj_parties`: id, name, is_customer, is_weaver, is_mill, is_jobber, is_broker, is_transport, is_supplier, gstin, pan, address, city, pin, state_code, state, phone, email, contact, credit_days, interest_on, interest_bp, credit_limit, broker_id, brokerage_bp, msme, udyam_no, msme_agreement, tds_section, tds_kind, allowed_shortage_bp, bank_name, bank_ac, bank_ifsc, transporter_id, notes, active
- `yj_party_rates`: id, party_id, process_id, rate, basis
- `yj_qualities`: id, name, width, hsn, gst_bp, unit, active
- `yj_colours`: id, name, active
- `yj_designs`: id, design_no, name, photo_file, active
- `yj_processes`: id, name, for_type, rate, hsn, gst_bp, active
- `yj_hsn`: hsn, description, gst_bp, from_date
- `yj_godowns`: id, name, address, active
- `yj_racks`: id, godown_id, name, active
- `yj_banks`: id, bank_name, ac_no, ifsc, branch, on_invoice, ledger_id, active
- `yj_terms`: id, doc_type, body
- `yj_ledger_groups`: id, name, parent_id, nature, system, sort
- `yj_ledgers`: id, name, group_id, opening_dr, opening_cr, kind, gst_on, tds_on, system, active
- `yj_tax_rules`: id, kind, code, name, rate_ind_bp, rate_other_bp, threshold_single, threshold_year, from_date, active

**general ledger, bills (open items), allocations**

- `yj_gl`: id, entry_id, date, fy, vtype, vno, ledger_id, party_id, dr, cr, narration, src_type, src_id
- `yj_bills`: id, side, party_id, doc_type, doc_id, doc_no, doc_date, credit_days, due_date, amount, interest_bp, broker_id, itc, cancelled
- `yj_allocs`: id, bill_id, date, kind, amount, src_type, src_id, src_no

**stock movements (the only source for stock reports)**

- `yj_stock_moves`: id, date, item_type, item_id, from_stage, to_stage, mtr, quality_id, party_id, ref_type, ref_id, doc_type, doc_id, doc_no
- `yj_cost_items`: id, date, ref_type, ref_id, kind, amount, src_type, src_id, note

**grey inward, weaver bills, grey returns**

- `yj_grey_lots`: id, lot_no, date, weaver_id, challan_no, quality_id, rate, godown_id, rack_id, broker_id, transport_id, lr_no, vehicle, remarks, hsn, gst_bp, purchase_type, payment_terms, bill_status, bill_id, tp_count, total_mtr, cancelled
- `yj_grey_tps`: id, lot_id, tp_no, mtr, stage, mill_challan_id, rack_id
- `yj_purchase_bills`: id, type, party_id, bill_no, bill_date, basis, mtr, rate, hsn, gst_bp, taxable, cgst, sgst, igst, round_off, total, tds_section, tds_bp, tds, dn_amount, net_payable, credit_days, due_date, scan_file, remarks, cancelled
- `yj_purchase_bill_links`: id, bill_id, ref_type, ref_id, mtr, rate, amount
- `yj_debit_notes`: id, dn_no, date, party_id, kind, reason, lot_id, ref_type, ref_id, bill_id, mtr, rate, gst_bp, taxable, cgst, sgst, igst, total, eway_no, status, remarks, cancelled
- `yj_debit_note_lines`: id, dn_id, tp_id, roll_id, mtr, rate, amount

**mill outward, RFD receive, checking**

- `yj_mill_challans`: id, challan_no, date, type, mill_id, process_id, quality_id, colour_instr, instructions, vehicle, driver, eway_no, expected_date, allowed_shortage_bp, rate, rate_basis, item_count, sent_mtr, grey_value, status, closed_date, bill_id, remarks, cancelled
- `yj_mill_challan_items`: id, challan_id, tp_id, roll_id, lot_id, mtr, rate
- `yj_rfd_receipts`: id, rfd_lot_no, challan_id, suffix, date, mill_challan_no, mode, godown_id, rack_id, roll_count, received_mtr, checked, remarks, cancelled
- `yj_rolls`: id, roll_no, barcode, src_type, receipt_id, mill_challan_id, rfd_lot_no, parent_roll_id, quality_id, colour_id, colour_text, design_id, grade, received_mtr, mtr, cost_rate, godown_id, rack_id, status, booked_order_id, booked_party_id, job_challan_id, sample_id, sale_challan_id, finish_date
- `yj_checkings`: id, check_no, date, type, receipt_id, job_receipt_id, checker, godown_id, rack_id, roll_count, received_mtr, checked_mtr, remarks, cancelled
- `yj_checking_lines`: id, checking_id, roll_id, received_mtr, checked_mtr, grade, defect, responsible

**job work**

- `yj_job_challans`: id, challan_no, date, jobber_id, process_id, design_id, design_text, rate, rate_basis, expected_date, eway_no, allowed_shortage_bp, vehicle, remarks, item_count, sent_mtr, sent_value, status, closed_date, bill_id, cancelled
- `yj_job_challan_items`: id, challan_id, roll_id, mtr, rate
- `yj_job_receipts`: id, receipt_no, challan_id, suffix, date, jobber_challan_no, mode, godown_id, rack_id, roll_count, received_mtr, recheck, checked, remarks, cancelled
- `yj_job_receipt_items`: id, receipt_id, roll_id, sent_mtr, mtr, shortage_mtr, design_id, recheck

**inventory: samples, physical check, raw material**

- `yj_samples`: id, sample_no, date, customer_id, broker_id, expected_date, eway_no, remarks, roll_count, mtr, status, cancelled
- `yj_sample_items`: id, sample_id, roll_id, mtr, status, closed_date, sale_challan_id
- `yj_roll_transfers`: id, date, roll_id, from_godown_id, from_rack_id, to_godown_id, to_rack_id, note
- `yj_stock_checks`: id, check_no, date, godown_id, stock_type, checked_by, status, approved_by, posted_at, remarks
- `yj_stock_check_items`: id, check_id, item_id, item_no, quality_id, colour_id, book_mtr, book_rack_id, scanned, found_rack_id, found_mtr, scanned_at
- `yj_rm_items`: id, name, unit, hsn, gst_bp, min_qty, active
- `yj_rm_moves`: id, date, item_id, type, qty, rate, amount, party_id, bill_no, bill_id, remarks

**sales**

- `yj_sales_orders`: id, order_no, date, customer_id, broker_id, delivery_date, credit_days, interest_bp, remarks, qty_mtr, delivered_mtr, amount, status
- `yj_sales_order_lines`: id, order_id, quality_id, colour_id, design_id, qty_mtr, rate, delivered_mtr
- `yj_sale_challans`: id, challan_no, date, customer_id, ship_to, order_id, transport_id, lr_no, vehicle, broker_id, eway_no, remarks, roll_count, mtr, amount, status, invoice_id, cancelled
- `yj_sale_challan_items`: id, challan_id, roll_id, quality_id, colour_id, design_id, mtr, rate, cost_rate, order_line_id, returned_mtr
- `yj_invoices`: id, invoice_no, date, customer_id, broker_id, brokerage_bp, brokerage, credit_days, due_date, interest_bp, bank_id, terms, pos_state_code, transport_id, lr_no, vehicle, roll_count, mtr, gross, discount, taxable, cgst, sgst, igst, round_off, total, cost_total, irn, ack_no, ack_date, qr, irn_status, eway_no, eway_date, eway_valid, eway_status, remarks, status, cancel_reason
- `yj_invoice_lines`: id, invoice_id, challan_id, quality_id, colour_id, design_id, description, hsn, rolls, mtr, rate, discount, amount, gst_bp, cgst, sgst, igst, cost
- `yj_credit_notes`: id, cn_no, date, customer_id, invoice_id, kind, reason, remarks, roll_count, mtr, taxable, cgst, sgst, igst, round_off, total, irn, ack_no, ack_date, irn_status, cancelled
- `yj_credit_note_lines`: id, cn_id, invoice_line_id, roll_id, hsn, mtr, rate, amount, gst_bp, grade, godown_id, rack_id

**finance**

- `yj_vouchers`: id, vtype, voucher_no, date, party_id, broker_id, bank_ledger_id, to_ledger_id, mode, amount, cheque_no, cheque_date, is_pdc, discount, rate_diff, tds, tds_section, on_account, bill_no, taxable, cgst, sgst, igst, cost_ref_type, cost_ref_id, scan_file, bank_line_id, narration, status
- `yj_voucher_lines`: id, voucher_id, ledger_id, party_id, dr, cr, narration
- `yj_cheques`: id, direction, voucher_id, party_id, cheque_no, bank_name, cheque_date, amount, status, deposit_ledger_id, deposit_date, clear_date, return_date, return_reason, bank_charges
- `yj_bank_imports`: id, bank_ledger_id, file_name, file_hash, period_from, period_to, closing_balance, line_count
- `yj_bank_lines`: id, import_id, bank_ledger_id, date, narration, ref_no, withdrawal, deposit, balance, line_hash, party_id, ledger_id, voucher_id, alloc_json, status
- `yj_bank_rules`: id, keyword, ledger_id, party_id
- `yj_assets`: id, name, group_name, purchase_date, bill_no, cost, dep_bp, method, dep_total, status, sold_date, sold_amount
- `yj_asset_dep`: id, asset_id, fy, amount, voucher_id
- `yj_interest_notes`: id, note_no, date, party_id, period_from, period_to, amount, gst, total, remarks, status, waive_reason, waived_by
- `yj_interest_note_tax`: id, note_id, gst_bp, taxable, cgst, sgst, igst (one row per GST rate of an interest note; none = a note from before 26-Dec-2026)
- `yj_interest_note_lines`: id, note_id, bill_id, bill_no, due_date, upto_date, overdue_amount, days, rate_bp, interest
- `yj_followups`: id, party_id, date, note, next_date, promise_amount, done

**tax**

- `yj_tds_entries`: id, date, fy, direction, section, party_id, pan, base, rate_bp, amount, src_type, src_id, doc_no, tds_challan_id
- `yj_tds_challans`: id, month, section, amount, challan_no, bsr_code, date, bank, voucher_id (its payment is in the ledger: `yj_gl.src_type='tds_challan'`)
- `yj_tds_challan_cancel`: challan_id, reason (a row = that challan is cancelled; always read challans without these)
- `yj_tds_26as`: id, fy, party_id, deductor_tan, deductor_name, section, amount_paid, tds, date, upload_id
- `yj_gst_2b`: id, period, supplier_gstin, supplier_name, invoice_no, invoice_date, taxable, igst, cgst, sgst, total, result, bill_id, upload_id

## 7. For the integrator (not for feature agents)

- Binding: add a D1 database to `wrangler.toml` as `[[d1_databases]] binding = "YJ_DB"`. Without it every `/api/yj/*` call answers 503 and the
  Yamuna Ji page says the books are not connected; the rest of EON is not touched.
- Tables: run `yj/schema.sql`, then every `yj/schema-*.sql`, on that database (`wrangler d1 execute <name> --remote --file=...`). All
  statements are `IF NOT EXISTS`. The fixed rows (company YJ, ledger groups, system ledgers, series, TDS rules, Main Godown) are made by
  the module itself on first use (`ensureSeed`).
- Server: `functions/api/[[path]].js` imports `yj/index.js` (one import, one route line `a === 'yj'`). esbuild / wrangler bundle it with the worker.
- Client: `public/index.html` loads `js/yj-boot.js` (small). It loads `css/yj.css` and `js/yj/*.js` with the page's `?v=` only when the
  company is opened. The release build script needs no change: `js/yj-boot.js` joins `js/app.js`; `js/yj/` is copied as it is (it may be
  minified file by file; `js/yj/calc.js` is an ES module: minify it with `--format=esm`). `public/sw.js` saves the YJ files with the shell
  (best effort). Bump `?v=` in `index.html` as usual on release (now 1219a).
- Tests: `node tests/yj-core.test.mjs`, `node tests/yj-<area>.test.mjs`, `node tests/yj-shell.browser.mjs` (browser tests that import
  `playwright` by name need it resolvable: `ln -s /opt/node22/lib/node_modules/playwright node_modules/playwright`).
