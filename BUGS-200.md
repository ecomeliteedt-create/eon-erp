# Bug hunt — v1211c (2026-12-10)

Real bugs only (no padding). Checked: ESLint on all JS, button crawl on all tabs (admin + staff, 0 JS errors, 0 server errors), load + race test on a copy of live data.

## Fixed and live
| # | Level | Bug | Fix |
|---|---|---|---|
| 1 | High | Two devices saving at the same moment could both pass checks: oversell stock, same challan no., same item code, two edits of one record | Checks repeated inside the save transaction (guards); loser gets a clear message |
| 2 | High | Server accepted a product with empty code / bad size list (could break screens) | Server validates code and sizes |
| 3 | High | "OPENING STOCK" in capitals was counted as a vendor (vendor list, outstanding, purchases) | Case-insensitive check everywhere |
| 4 | High | A challan refused for stock could still save its prices / buy prices | Records saved together stay together (all or nothing) |
| 5 | Medium | Broken URL gave server error 500 | Now 400 |
| 6 | Medium | FIFO: inward with rate 0 was valued at 0 | Uses last / default buy price |
| 7 | Low | Go-live / code history / quick scan / piece IDs used device date instead of server date | Server date |
| 8 | Low | Challan no. with spaces at ends (imports) | Trimmed |
| 9 | Low | Stock ageing could show negative days (future-dated piece) | Clamped to 0 |
| 10 | Low | View-only users could take shared locks | Blocked |
| 11 | Low | Failed-login table never cleaned | Rows older than 1 day removed |

## Known, not changed (low risk)
- Buy-price (costs) record is last-save-wins.
- Server does not stop deleting a product that still has stock (app already blocks it).
- Stock check uses total balance, not date order, for back-dated sales.

## Load test (copy of live data, local)
Full sync 964 records ~70 req/s (p50 131 ms) · poll 740 req/s (p50 35 ms) · writes 168 req/s, 0 errors · all 4 races: exactly 1 winner.

## Round 3 (v1211f): speed + bug fixes

Speed: the device keeps a copy of the data (opens without waiting for the server, then fetches only changes);
the page and its files come from a saved copy; all JS in one file; the first screen is drawn at once.
Measured: 59-71% faster opens on a slow (India - US) network, 33-49% on a fast one, 35-45% on a first open.

Bugs found and fixed (all real, each checked):
1. Dashboard: Units sold, dispatches, returns, net units were always 0 (counting code sat inside a comment); also Compare report and AI facts.
2. Server: a transfer without a "to" facility (or to the same facility) was accepted; the stock went to Damaged.
3. Server: the admin lock date was only checked in the page; now staff cannot add, change or delete entries up to that date.
4. Server: staff with delete right (but no edit right) could not delete a challan that had a bill photo.
5. Server: deleting a challan left its prices and bill photo behind.
6. Server: vendor payments were not checked (amount 0 / minus / text, no vendor, no date).
7. Server: store entries were not checked (qty 0 / minus / decimal, unknown type, minus rate).
8. Server: purchase / sales orders could be saved without a number or date.
9. Quick scan: pressing minus on a line kept more scanned piece IDs than the quantity.
10. Dashboard: staff were told "entries wait for your approval" (only the admin approves).
11. Finance: "Paid this month" counted payments dated later in the month.
12. Finance: payment date defaulted to the device clock instead of the server date.
13. Store: a new item and its opening stock were saved as two requests (one could fail alone); opening qty now whole number.
14. Store: delete used the browser's plain confirm box (blocked in installed apps) instead of the app's dialog.
15. Store / aging: default dates from the device clock instead of the server date.
16. Product photo: plain http:// links were accepted (shown broken on the https site); now only https.

## Round 4 (v1211g): bulk upload, phone camera, auto entry, labels, product form, merge
17. Bulk upload: a product skipped because its code was added meanwhile (other device) still had its opening stock saved, pointing to no product. Now each product is saved together with its prices and opening stock.
18. Bulk upload: http:// photo links were saved and never showed; they are now saved as https://.
19. Bulk upload: every preview redraw made new photo links and kept all photos in memory.
20. Phone camera scan: a known code that was not added (piece already scanned, sold, not in stock) said "Not in catalog"; now it says why.
21. Auto entry (AI): a typed qty like 5.5 was refused only at save; now pieces are whole numbers.
22. Auto entry (AI): default date from the device clock instead of the server date.
23. Labels: a custom layout with 2.5 columns broke the rows; columns are now a whole number.
24. Product form: a new item code + size could equal another product's SKU (its marketplace SKU or old code) and was not stopped (Go live already checked this).
Merge products and the rest of the catalog were reviewed: no bug found.

## v1211h
- Removed the Finance "Software link" button (asked by the owner).
25. Refresh: for a moment the page showed empty lists ("No inward challans yet", 0 pcs) before the data came. Now it shows "Loading…" until the first data is here.
26. Refresh: the bell popup ("1 SKU is out of stock (+1)"), phone vibration and desktop pop-up came on every refresh, because the first, empty draw made every notification look new. Now they come only for really new notifications.

## v1211i: auto sign-out after 10 minutes without use
- Settings → "Auto sign-out after minutes without use" is now 10 (0 = off; the admin can change it).
- Any click, key, scroll or touch is use; use in one tab counts for all tabs of the device.
- Not used for 10 minutes → signed out on the server too, sign-in screen says why.
- Browser closed and opened again after 10 minutes → sign-in first, no data shown.
- Computer back from sleep / phone back to the app → checked at once.

## v1211j: QA sheet of 11 Dec 2026 (53 items)
Fixed in code: B1 B2 B3 B4 B6 B7 B8 B10 B11 B12 B13 (no challan number 0 from now on) B14 B15 B16 B17 B19 B21 B22 B25 B26 (button says how many) B27 B28 B29 B30 B31 B34 B35 B36 B38 B39 B41 B42 B43 B44 B45 B47 B48 B49 B50 B51 B52.
Data, not code: B13 (one old challan saved with number "0"), B20 (XXL and 2XL both used), B23 (no sale price set, rate typed = cost), B40 (brand empty for 464, 465, 466, S-4xx), B46 (button pressed 10 times on 11 Dec; that button is gone).
By design / browser: B5, B9, B18, B24, B32, B37, B53.
Also fixed: the store item "Item added" message never showed (hidden behind a // comment).

## v1211k: QA round 2 (N1–N105)
Fixed in code: N1 N2 N3 N4 N5 (column widths) N6 N7 N8 N9 N10 N12 N14 N15 N16 N18 N19 N20 N23 N24 N25 N26 N27 N28 N29 N30 (label) N32 N36 N40 N41 N42 N43 N44 N45 N47 N48 N49 N50 (note) N51 N54 N55 N57 (message) N59 N60 N62 N63 N64 N66 N67 N69 N70 N72 N73 N77 N79 N80 N81 N82 N83 N84 N87 N89 N90 N93 N94 N95 N97 N98 N102 N103 N104.
Data, not code: N33 N34 N35 N53 N71 N97 (sale prices empty) N99 N100 N101.
Not changed (by design or a bigger feature): N11 N17 (alt="" is right for decorative thumbs) N21 N22 N31 N37 N38 N39 (not reproduced) N46 N52 N56 N58 (blocked on save) N61 (blocked on save) N65 (PDF fonts have no ₹) N68 N74 N75 N76 N78 N85 N86 N88 N91 N92 N96 N100 N105.

## v1211l: SJIT Phase 1 (facility master)
Stock ⚙ → each facility has Edit: name (rename moves every entry, piece, product and user access), type (Own godown / Marketplace warehouse (SJIT) / Store / Other), marketplace + warehouse ID (unique), state with GST code, GSTIN (format + check digit + must match state), address, city, pincode, archive (only with 0 stock).
Archived facilities are hidden from entry lists, shown in reports. Facility lists show state and type. Facility-wise report has Type, State, GSTIN. Company and customer GSTIN now also use the check digit.
Logs: facility added / renamed / archived / brought back / details changed.
Piece IDs: kept as they are (one running number), as the owner asked.

## v1211m
- From facility (transfer/dispatch/damage/purchase return/adjust): the line list now shows every facility with that SKU's stock (0 = no stock), even before the SKU is typed. New header box "From facility (all lines)" fills every line. Save still blocks when stock is short.

## v1211n
- Products > Duplicates / Merge: new "Old style -> New style" box. Merges any old style into a new style number (same maal, new photos). Stock, challans, orders, piece IDs and aging (old inward date and cost) move; old SKU codes and labels keep scanning as the new style. Preview shows per-size stock now/after (negative stock on the new style nets off; oldest pieces count as the sold ones).

## v1211o / v1211p
- Merge styles box: old and new style photos (cards) before merge.
- New entry type SKU change (Stock > SKU change, #ops/conv, prefix SC-): move some pieces of one SKU into another SKU at the same facility (e.g. 400_M -> 500_M); both styles stay. Header "New style (all lines)" fills the same size. Piece IDs keep inward date and cost (aging), FIFO cost layers move with them, item history of both SKUs shows it, piece history shows "SKU changed". Server: type conv in TXN_TYPES/rights, eff with target SKU, stock check and SQL guard count the new SKU, bad lines (same SKU, no new SKU) refused.
- Rights: new screen "SKU change (style to style)" (admin by default; give staff from Admin > Roles).

## v1211q (2026-12-11) — minimal Stock Overview
- Overview: 5 boxes → 3 (Total stock · Stock alerts with All / Low / Out filter · Stock value); chips row removed; SKU code column removed (shown in Item details); PDF + Excel → one "Download ▾"; Columns ▾ adds Total in / Total out (old Stock Ledger numbers); "Stock Ledger" link removed from the stock menu (page still opens from #ledger); Ledger page no longer shows the 5 stock boxes.

## v1211r (2026-12-11) — speed + 38 bugs fixed
Speed
- List photos load a 180×240 copy from Myntra instead of 540×720 (full photo is tried if the small one fails).
- Server: rows read by key (primary key) instead of scanning the whole docs table on every save; stock guard reads entry lines once (MATERIALIZED).
Server / security
- Staff could get a pending entry live without the admin (send no status, or save cancelled then un-cancel): now always pending.
- Facility-limited staff could delete entries of other facilities: blocked.
- Price changes (txnprice) now need rights on that challan's screen.
- PIN guesses sent in parallel slipped past the 5-try limit: tries are counted first.
- Bad request bodies gave 500: now 400.
Entries
- Changing a line's facility on edit kept old piece IDs (could not save) · sales return Damaged→Good stayed in Damaged · archived facility with stock could not be moved out · a negative balance could not be improved · SKU change kept a stale new SKU after the old SKU changed · late bill photo could land on another entry · piece ID typed into a used line kept old pieces · scanning a piece of a removed size threw an error.
Lists / views
- Merge styles left SKU-change targets on the deleted style · Overview facility filter hid sold-out SKUs · select-all ticked hidden rows · Inward/Outward facility filter listed other facilities' lines (screen + export) · Outward net sales ignored search/status for returns · clearing a size's rack did not clear it · bulk update / merge wiped other sizes' buy prices when cost was a single number · Orders export double-counted repeated SKUs · Inward "0" export listed priced lines · limited staff saw company-wide free qty · Ledger not limited to staff facilities · SKU history had no rate for purchase returns · bulk upload facility name case mismatch went to the first facility · SKU change export had no target · size on an open order could be removed · old-code "by" showed a user id.
Reports / aging
- Chart tooltips could run HTML from product names (XSS) · previous period for a month now = the month before · AI insights use the custom range · size curve / turnover use the chosen facility's stock · ABC class used the share after the SKU (top seller could be C) · GST summary: supplier state from the facility, sales returns take the customer's state · Aging: piece returned to vendor no longer counted as a full loss.
Not changed (need the owner's decision): profit including GST when sale prices include GST; vendor payable without GST on purchases; damaged returns under a facility filter; sign-in lockout per name; bill photos visible to staff without price rights.

## v1211s — QA sheet (P1–P158), deployed 11 Dec 2026
Security / sign-in (server)
- P1 sign-out now ends the session on the server (old cookie → 401) · P3/P7 server idle 10 min, max 12 h; "Keep me signed in" = 30 days · P2 random 0.3–0.8 s delay on a wrong PIN (plus the 5-try lock) · P8 Admin / Super Admin PIN 6–8 digits (checked on the server) · P9/P10/P43 HSTS, Permissions-Policy, CSP object-src/base-uri/form-action · P44 /api/brand cached 5 min · P45/P47 clear messages instead of "invalid_argument" · P46 wrong method → 405 with Allow · P4 /api/me says if AI is set up; the AI button hides when it is not.
- Note: everyone signs in once again after this update (old 30-day cookies are refused).
Sign out / privacy
- P11 "⏻ Sign out" in the header (and in Settings) · P48 last user name and P49 stock alert text removed on sign-out.
Speed
- P14 sync every 8 s while used, 30 s after 2 min idle, 2 min when the tab is hidden; using the app asks at once · P13 the first sync waits for the device copy, so no wasted request · P53 cloudfront photos use 240 px thumbnails · P54 physical count shows 100 rows at a time · Hindi/Gujarati file (200 KB) loads only for those languages.
Validation (P29–P42, P141–P158)
- Entry date not before 01 Jan 2020; order date ≤ 1 year ahead, due date ≤ 2 years after · freight 0–1 crore · note 200, lot 30 characters · lock date not after today · GST % only real slabs · HSN 4/6/8 digits · item code letters/numbers/- . / max 40 (old codes kept) · name max 120, no < > or emoji, not blank (products, users, facilities, store items) · sale ≤ MRP; warning when sale < buy · price ≤ 1 crore, opening ≤ 10 lakh, re-order ≤ 1 lakh · rack max 20, letters/numbers/- / . · serial next number must fit its digits; prefix letters/numbers/- only · low stock ≤ 1 lakh, days of cover / back-days ≤ 3650 · store item group/unit/kept-at length and value limits.
- P156 every dialog field turns red with the reason while typing (aria-invalid) and Save stays off until it is fixed.
Mobile / look (P5, P6, P20–P23, P27, P28, P79, P80, P86–P100, P107–P120)
- No page or dialog scrolls sideways on a 390 px phone; toolbars and the top menu wrap; Columns/Download popups fit · every tap target ≥ 44 px · no text under 12 px · long names wrap · contrast fixed in light and dark mode (axe 0 issues).
Accessibility
- P24 re-order list uses real buttons · P25/P26 labels on label-print and serial fields · P101–P106, P113 table action columns have a hidden "Actions" header · P110/P111 scroll areas can be reached with the keyboard.
Language (P121–P140)
- Hindi and Gujarati now cover almost all screen text (1,484 phrases); data (names, SKU codes) stays as typed.
Other
- P50 page title follows the screen · P62–P78 grammar, empty-state, search, ledger, report fixes (earlier in this round) · P75 "Show next N".
Not changed (explained) — superseded by v1211t below.

## v1211t — the rest of the QA sheet, deployed 11 Dec 2026
- P81–P85 phones: Inward, Outward, Products, Users & PIN, Tally / Re-order and every other list show each row as a card ("LABEL  value"); no table is wider than the screen.
- P15 logo: no longer inside the data sync; served once as a picture file (/api/logo, cached a year, new link when the logo changes). The sign-in page and localStorage keep only the short link. Backups still contain the picture.
- P51 activity log: not in the first load; fetched only when Admin → Activity log opens, or for a backup / restore.
- P12 first load: 638 KB → about 350 KB (logo and log out); after that only changes are fetched (device copy).
- P17 memory: tables of hidden screens are emptied (drawn again on open). Visiting every screen now stays at 3–6 thousand elements instead of growing to 14 thousand+.
- P16 photos: thumbnails 180–240 px, lazy and low priority.
- P55 Cloudflare analytics: no longer added to the ERP page (no-transform). It stays on the rest of eliteedition.in.
- P52 one JS file: Hindi / Gujarati (200 KB) is a separate file loaded only for those languages; the rest stays one cached file (each screen uses shared code; it is downloaded once and kept by the browser for a year).
- P56–P61 titles re-checked: Sales returns, Purchase returns, Waiting for approval, Stock ledger, each report and each Admin page have their own title.
- Hindi / Gujarati: the new messages (Sign out, Keep me signed in, field errors) added.

## v1211u — phone fixes
- Entry dialog lines show as labelled cards on phones (≤700px), with no sideways scroll. Each field has its label, inputs fill the row, and ✕ sits on the right.
- Charts on phones are drawn 380 wide with at most 5 date labels and 13px axis text, so the numbers stay readable (about 14px on screen).

## v1211v – v1211x — full check (test admin + test staff, phone / tablet / laptop / big screen, live and local)
Found and fixed:
1. Laptop 1366px: Inward / Outward toolbar pushed "+ Add", "Purchase return", "Auto entry" off screen (search box squeezed). The toolbar now wraps to a 2nd line.
2. Staff with one facility: Inward / Outward lists, the Inward cards (today / week / month), the Dashboard and Reports (size, category, brand, facility, re-order) counted ALL facilities. They now count only the staff member's facilities, the same as Stock Overview.
3. Sign-in: the cursor jumped to the Name box 50 ms after the screen opened. Fast typing or a password manager could put the PIN into Name, so sign-in did nothing (seen 1 in 10 on live). Now the cursor never moves away from a box in use.
4. Sign-in: the logo loading late pushed the Sign in button down (a tap could miss). The space for the logo is now kept from the start. On a short screen the sign-in box scrolls instead of being cut.
5. Sign-in: the "Keep me signed in" checkbox looked broken (two lines). Fixed.
6. The sign-in screen asked for data before sign-in (a 401 error in the console). It now asks only on a device that was signed in.
7. Tablets: data tables and entry lines now show as cards (two fields per row), with no sideways scroll.
8. Laptop: tables use less padding, so Inward, Outward, Finance and Users fit without sideways scroll. The entry dialog is wider on laptops, so every line column fits.
9. Store tables and Vendor balances become cards on phones. Store item history had the ✕ column without a heading, and "By" was blank on older entries.
10. Staff with an empty vendor list now see "No vendor yet · ask the admin to add one".
11. Stock list label: "7 Units" vs "4 Pcs (Low)" now reads "7 pcs" / "4 pcs (low)".
Checked OK:
- Every SKU × facility stock worked out independently from the raw server data matches the app (live: 87 entries, 5,485 pcs; staff 5,472 pcs at PANKHUDI). Dashboard, facility totals and inward pieces / challans / value (₹39,23,644) match.
- Report totals match the dashboard.
- Staff cannot: enter at another facility, make users, read the activity log, dispatch more than stock (server checks).
- No JS errors, no NaN / undefined, no page sideways scroll on any page for either user on any screen size.
- Live: page data ready ~0.7–0.9 s after sign-in.
Test users (QA Test Admin / QA Test Staff) were removed from live. Only two empty "deleted" markers remain, so devices drop them; nothing else on live was changed. Local test copies were deleted.

## v1211y — false "duplicate piece IDs" (Aging)
- Cause: piece history is replayed by entry date. A transfer / SKU change / sale dated BEFORE the inward that brought the stock (e.g. TR-141226-01 dated 14-Dec, entered before its inward challans) could not find its pieces, so they stayed at the old place and showed as "duplicate IDs". Pressing "Remove duplicate IDs" then deleted real IDs and made 3 new false duplicates each time.
- Fix (core.js derivePieces): such lines now wait and take their pieces as soon as they come in. Real duplicates (Give IDs twice) are still found.
- Data repair on live: 456 wrongly removed IDs (STK000909–920, STK007007–7596 range) put back in CH-0812-06, CH-141226-01/02, CH-151226-03/04, SC-151226-01. Result: duplicates 0, pieces without ID 0, IDs = stock at every facility.

## v1212a: Returns tab (new)

- New **Returns** tab: scan the AWB of each return parcel; the channel is found from the AWB (Myntra, Flipkart, Meesho, Shopdeck).
- Fields: return type (customer return / RTO), condition (good / damaged / wrong item), piece ID or SKU (optional), facility.
- With a piece ID or SKU: a good piece goes back into stock and a damaged one into Damaged, through a normal sales-return entry (RET-…). A piece ID also fills the SKU and the order number of its sale.
- Damaged or wrong item: a claim is listed to raise. Claims tab: ticket ID, waiting, paid with amount, rejected.
- All returns (search, filters, Excel), Reports (by channel, panel check for today).
- Staff can add and edit; only an admin can delete. The server checks every field.

## v1212b: phone (iPhone / Android)
- Top tab bar is hidden on phones; the bottom bar's "More" opens a menu of every screen the user may open, plus Search, Settings and Sign out.
- Settings open as a sheet above the bottom bar on phones.
- All fields use 16px text on phones (an iPhone zoomed the page on smaller fields).
- Save / Cancel stay in view at the bottom of long forms on phones.
- Card rows below the screen are measured only when scrolled to (faster screen change on phones).
- No double-tap wait on buttons; small tap targets enlarged; the Users "Facilities · rights" cell no longer wraps letter by letter.

## v1213a: code bug rounds 1 and 2 (lists: BUGS-CURRENT.md, BUGS-CURRENT-2.md)
- 170 bugs listed; 156 fixed, the rest skipped for the owner's decision or partly fixed (see below).
- Server: sign-in lock cannot be used to lock out another user; lock date now covers number, party, ref, note, sale rates and buy prices; prices are no longer sent to users without "see prices"; back-date limit checked on the server (India date); a challan cannot get a second invoice number; staff change of number / party / ref / sale rate on an approved challan goes back to pending.
- Entry: Excel import quantities, damaged piece scan, GST invoice double click and seller state per facility, pick list duplicates, camera scan repeats, Quick Scan number retry, Esc asks before closing.
- Returns: SKU-scanned return saved at a real sale rate; redraw keeps typed values; number retry.
- Reports / Aging / Store / Admin / Catalog: about 85 smaller fixes. Hindi and Gujarati text added for Returns.
- Every device reloads its data once after this update (device copy key changed).
- Behaviour changes: catalog Delete needs the Delete right; bulk upload splits sizes only on "," and "|"; making a staff user Admin asks for a new 6-8 digit PIN; Finance without "see prices" shows dashes; restore only by the super admin.
- Not fixed, owner to decide: PINs and number counters are not in the backup file; limited staff still receive other facilities' data from the server; good sales return costed at last buy rate; weighted average method; one-paisa rounding on GST invoice; merge over 500 records is not all-or-nothing.
- Tested on the local copy: all tabs, 26 reports, entry windows and real saves as admin, staff and phone; Returns flow; 66 server cases. Not run in a browser: most Users / Roles / Restore fixes, approval-on flows, GST invoice print, camera scan on a real phone.

## v1213b: third review round (8 reviewers; list: scratchpad bugs/REVIEW3-ALL.json)
- 126 findings from speed, entry way of working, smoothness, admin/reports, phone and tablet screens, desktop UI and micro details. 108 fixed; 11 left for the owner's decision or not sure; 4 need a follow-up (see below).
- Scan and cursor: after a return or a scan the cursor goes to the right box; a code not found is selected so the next scan replaces it; Returns channel chosen by hand is for one parcel only.
- Entry: Esc / Cancel on an edited challan asks first; a sale line with no rate asks "Save at ₹0?"; a scanned piece already in stock is refused at scan; facility remembered; Quick Scan keeps the customer after save.
- Physical count: Tab keeps the cursor; Esc asks before throwing counts away.
- Dashboard: each KPI card opens its report; facility and custom dates are remembered.
- Speed: search boxes wait 150 ms; a redraw only writes what changed; piece age cached per day; requests give up after 45 s (a hung request no longer blocks saves).
- Names: add vendor / customer in the app's own window (no browser prompt); remove-user confirm names the person.
- Reports: PDF and Excel titles and file names carry the facility.
- Hindi / Gujarati: more text translated; Gujarati "Due" and "Pending" now differ.
- Printing: GST invoice no longer prints "Company name" when Settings are empty; pick list has company name and date.
- Phone and tablet: tab bar, Save bar, scan box width, dropdown for purchase order, labels cut off.
- Behaviour changes to know: dialogs open on their first control (not the X); a new screen starts at the top; the sale line rate question above.
- Not done (owner decision): stock check before outward saves; user/role cache time; staff read rights on the activity log; chart "net sold" definition; some toasts and dialog close wording.
- Not done yet (follow-up): Returns AWB box below the first screen on phone; "(≤ 5)" wraps on phone; Gujarati "Not enough stock" line; "0" button and file-chooser text in Hindi/Gujarati.

## v1213c to v1213e: owner decisions and follow-up fixes
- Stock message: "Not enough stock" is English only, on the server and in the entry screen (owner answer 5).
- Dashboard: "UNITS SOLD" is gross units sold (out lines); the chart legend is "Sold (out)"; returns stay in their own card (owner answer 4, option b). KPI and chart now agree.
- Returns: "1 claim" / "N claims" plural; on phones the KPI strip shows only the figures so the AWB box is near the top.
- Low stock KPI: "(≤ 5)" stays on one line.
- Hindi / Gujarati phrases added for the zero-price button tooltip.
- Left as is (owner decisions): stock check before outward save (decision 1); user/role cache time 5 s (decision 2); staff activity-log rights (answer 3, no).
- Not changed: export date column already writes the raw date (Excel-friendly); native browser file-chooser text cannot be translated by the app.

## v1214a: holding cost joined with Aging (23 Dec 2026)
- Tab "Aging" is now "Aging & cost". New segments: Daily ledger, Monthly ledger (roles that see money only).
- Every piece ID carries: buy + interest + rent + electricity + salary + other = real cost. Shown in Pieces, Sold & cleared (real profit = sale − real cost), the piece window (cost bar + month-by-month passbook) and the Excel/PDF exports.
- Settings (admin): area sq ft and rate from a date (rent history kept), and by month: electricity bill, salary, other expenses. Kept in costs/_holding, so staff without money rights never receive it.
- Rent and electricity: the day's cost ÷ pieces with an ID lying that day (real days of the month). Salary and other: by pieces handled (in, out, return) or by pieces in stock per day.
- "Costs counted" chips are per device. Server code did not change.
- Not built: cost per facility (one godown cost for all facilities), named heads for other expenses (one amount + a note), size weights.

## v1215b: last items (23 Dec 2026)
- Sync: a deletion from the server is always applied, even when this device's copy is newer (`cf-shim.js`).
- Product merge: refuses a merge over 500 records before saving anything, so it is never saved in parts (`views.js`).
- Invoice numbers: still taken when the invoice is first printed and then kept (`inv` record). A number is reused if the save fails on this device. A failed print on one device can still leave a gap across devices; not changed.
- Merge: the cost of the merged products moves to the kept product where the kept product has no price (already in place).
- AI key: still to be added by the owner as a Cloudflare secret.

## v1215c: invoice numbers on the server (23 Dec 2026)
- A new `POST /api/invoice` gives each challan its invoice number in one database batch, together with the saved record: the counter and the record are saved together or not at all. Asking again for the same challan returns the same number.
- Only users with the Dispatch right (or the ledger view right) can get a number; view-only users cannot.
- The client (`entry.js`, `cf-shim.js`) asks the server for the number instead of reserving it locally.

## v1215d: security and validation fixes (23 Dec 2026)
Live: Super Admin only by the explicit role; bad permission values count as empty and a user's own extra rights apply to any role; first sync leaves out deleted rows and the log (log comes from /api/logs, in pages of 500); money hidden on outward lines, sales orders and product sale/MRP; PO/SO due date, party and status checked; store movement edits and deletes checked for negative stock; challan and order numbers are not case-sensitive; PIN must be 4 to 8 digits for every role; real JSON damage gives 500 'data_corrupt' instead of 409; HEAD allowed on read routes; Content-Type casing accepted; POST without Origin checked with Sec-Fetch-Site or Referer; activity log in pages; session renewed only on successful answers; source map comments removed; immutable cache only for real build versions (?v=1215x); AI answer: CRLF and multi-line events, last event flushed, upstream error returned before the answer starts, rate-limit cleanup by number; an issued invoice keeps its date and number; uid() uses crypto random; r2() rounds 1.005 to 1.01; D1 indexes added (docs col+deleted, col+at, invoice number, product code).
Not done: deleting old deleted rows (needs owner's yes); HSN and GST mandatory; invoice date/FY rules beyond the issued check; facility check on PO/SO; backup schedule; IndexedDB retry; role change in cached session; idempotency key on writes; atomic return save; and the other client items in the list.

## Bug hunt (branch claude/bug-hunt-100)
24 Dec 2026. Branch only: nothing deployed, `main` not touched, the live Worker not patched, `?v=` in `index.html` not bumped (client fixes reach devices only after the next release bump). There is no `public/js/app.js` in this repo: `index.html` loads the source files, so no build step was run.
Honest count: 26 real bugs found and fixed (22 server, 4 client; no. 15 has a server and a client part). Not 100: the earlier rounds had already taken most client bugs, and nothing is padded.
"Tested: yes" = a node test with made-up data in `tests/server.test.mjs` failed before the fix and passes after it (SQLite stands in for D1; run `cd tests && node --no-warnings server.test.mjs`, 22 tests). "no" = reasoned from the code, not run in a browser.

| # | File : function | Bug | Failing scenario | Fix | Tested |
|---|---|---|---|---|---|
| 1 | `[[path]].js` : top level (`userCache`) | `userCache` was used but never defined | Sign in, sign out, or save a user / role: ReferenceError, answer 500 | `const userCache = new Map()` | yes |
| 2 | `[[path]].js` : `login` | Wrong-PIN tries were counted after the PIN check, so tries sent together all passed the limit; a right PIN took 1 off a network counter it had never added to | 20 wrong PINs sent at once: all 20 are checked (limit is 5) | Count the try first (one batch, `RETURNING n`), refuse over the limit, then check the PIN | yes |
| 3 | `[[path]].js` : `sync` | A challan moved out of a limited user's facility stayed on that user's device | Staff limited to "Second"; admin changes a challan from Second to Main: the device keeps counting that stock | Send `[col,id,null]` for such a challan when `since > 0` | yes |
| 4 | `[[path]].js` : `lvOf` | The level string had no facility list | Admin changes a user's facilities: the device keeps the old facilities' data, no reload | Facility list hashed into `lv` | yes |
| 5 | `[[path]].js` : `hideMoney` | MRP was sent to a user without "see prices" when the product had an MRP but no sale price | Product `{mrp:{M:999}}`, no `sale`: MRP in the answer | Also processed when the data has `"mrp"` | yes |
| 6 | `[[path]].js` : `write` | A user without "see prices" who saved a product wiped its sale price and MRP (they are not sent to that user) | Packer renames a product: sale 500 → gone | Saved sale / MRP kept; a price the user typed (> 0) is taken | yes |
| 7 | `[[path]].js` : `write` | Same for dispatch lines: an edit wiped every sale rate; a new line was saved at rate 0 | Packer adds a note to a dispatch: rates 450, 470 → 0 | Saved rate kept per item and size; a new line takes the product sale price | yes |
| 8 | `[[path]].js` : `write` | Same for sales orders | Packer edits a sales order: rates → 0 | As no. 7 | yes |
| 9 | `[[path]].js` : `invoiceNo` | An invoice number was given for any id | Ask for a number for an id that does not exist, an inward, or a cancelled dispatch: a number of the series is used up | Only a saved, live dispatch gets a number | yes |
| 10 | `[[path]].js` : `invoiceNo` | Series year, date and challan number were taken from the request | Request `fy: 2099`: invoice `INV/99-00/0001` | All three come from the challan (April to March year) | yes |
| 11 | `[[path]].js` : `invoiceNo` | A deleted invoice record left its row: the insert failed every time | Delete the `inv` record, print the invoice again: 500, for ever | `ON CONFLICT ... DO UPDATE` | yes |
| 12 | `[[path]].js` : `invoiceNo` | The lock date and the facility limit were not checked | Staff takes an invoice number for a locked month, or for another facility's dispatch | Both checked | yes |
| 13 | `[[path]].js` : `rightsClash` | Staff could write `inv` records directly | Staff saves `inv/x {no:'INV/26-27/0001'}`: two challans with one number | `inv` only through `POST /api/invoice` (admin restore still works) | yes |
| 14 | `[[path]].js` : route `serial` | Any dispatch user could move the invoice counter | `POST /api/serial {k:'inv-2026', n:10}`: ten numbers skipped | Only the `piece` counter is served here | yes |
| 15 | `[[path]].js` : route `logs`; `cf-shim.js` : `cfLoadLogs` | Log paging went by time only: rows saved in the same moment were lost at a page edge | 1200 log rows with one `at` (a restore), page size 500: 700 never load, and are missing from the backup | Page by time and id (`bid`); the app sends both | yes (server) |
| 16 | `[[path]].js` : `storeClash` | An item already below zero could not get stock added | Store item at -5 (old data); "Add 10": refused for ever | The in-save guard only for items this save takes below zero | yes |
| 17 | `[[path]].js` : `write` | A user's own save, sent again after a lost answer, was called a conflict when approval is on | Staff saves, the answer is lost, the app retries: 409 / "Only an admin can approve" | The user's own unchanged record is accepted | yes |
| 18 | `[[path]].js` : `write` | Lines that are not a list of objects gave a server error | `lines: "x"` or `lines: [null]`: 500 | 400 with a message | yes |
| 19 | `[[path]].js` : `getDoc` | A facility-limited user could open the bill photo of another facility's challan | `GET /api/doc/att/ID` of a challan at Main by a user limited to Second | 403 | yes |
| 20 | `[[path]].js` : `rightsClash` | Rent and bills (`costs/_holding`) could be changed by any staff with price rights; the app says admin only | Buyer role saves `costs/_holding`: every piece's holding cost changes | Admin only | yes |
| 21 | `[[path]].js` : `write` | A sales return saved by a user without "see prices" was saved at rate 0 (that device has no sale rates) | Packer scans a return: rate 0, so the sales value is not reduced and profit is too high by the sale value | Rate 0 on a sales return by such a user takes the saved rate, else the product sale price | yes |
| 22 | `core.js` : `rightsFor` | The app gave a user's own extra rights (edit, cancel, no export) only to the Staff role; the server gives them to any role (v1215d) | User with a custom role and "can edit": the server allows the edit, the app hides Edit; "no export" is not applied | Same rule as the server | no |
| 23 | `reports.js` : report `sales` | Gross profit in "Sales summary" counted GST as profit | Sale 1050 incl. 5% GST, cost 800: dashboard profit 200, this report 250 | Profit on the taxable rate (`taxRateOf`), as the dashboard | no |
| 24 | `reports.js` : report `gst` | A damaged sales return took the company state as seller state (its line is at "Damaged") | Facility in Maharashtra, company in Gujarat, customer in Maharashtra: the sale is CGST + SGST, its damaged return is taken off IGST | State of the facility it came back to (`l.rf`) | no |
| 25 | `entry.js` : `taxInvoice` | A user without "see prices" got a GST invoice with Rs. 0 on every line, and it took a number | Packer presses GST invoice on a dispatch | Refused with a message, before a number is taken | no |
| 26 | `[[path]].js` : `write` | The check "invoice already issued: date and number cannot be changed" never ran: the invoice record was not read | Dispatch D-1 has INV/26-27/0001; change its date or number: saved, the printed invoice no longer matches | The invoice is read; a save that changes the date or number is refused (other edits pass) | yes |

Server functions to port to the live Worker by hand: top-level `userCache`, `lvOf`, `login`, `hideMoney`, `sync`, `getDoc`, `invoiceNo`, `rightsClash`, `storeClash`, `write` (line checks, product / dispatch / sales order / sales return prices for users without "see prices", own-retry rule, `inv|id` read and the issued-invoice check), routes `serial` and `logs` in `onRequest`. No database change is needed.

Needs owner (not decided here, nothing changed):
- Should sale price and MRP be hidden from staff without "see prices" at all? The product window still shows them the price boxes (empty), labels probably print without MRP (not checked), and they cannot make a GST invoice (no. 25).
- Sales return line rates are still sent to users without "see prices".
- A challan with an issued invoice can still be cancelled or deleted, and its lines, rates and party changed (only date and number are held). Its `inv` record then stays behind.
- "Sale value" in the Sales summary and the customer-wise report is with GST; the dashboard is without.
- An invoice with lines from several facilities prints one GSTIN.
- A facility-limited user gets the invoice record (number, date) of any challan when asking again for a number that exists.
- Release: bump `?v=` in `index.html` so devices load the client fixes.
