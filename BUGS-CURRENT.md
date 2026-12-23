# EON ERP — current code bugs (111)

Version checked: v1212b (21 Dec 2026). Nothing is fixed yet; this is only the list.

- High: 7 · Medium: 40 · Low: 64
- 37 were proven by running the code in a small test; the rest were found by reading the code path.
- 5 are marked **(not sure)**: they depend on browser behaviour that could not be run here.
- Not in this list: the known Outward / Reports profit difference, and login failing when the database daily limit is used up.

## HIGH — wrong data, security or lock-out

### 1. Anyone can lock a user out of sign-in: wrong-PIN counters keep counting on requests that are already refused
- **Where:** Server — `[[path]].js:154`
- **How it happens:** From one network send 31+ sign-in requests for name 'ravi' with any PIN (only 5 are answered 401, the rest 429). Then Ravi signs in from his own phone with the correct PIN. Sending one more wrong try every few minutes keeps the lock alive, because each try also resets the 10-minute timer (t = now).
- **Result:** Ravi gets 'Too many wrong PINs. Wait 10 minutes.' with the right PIN, for as long as the other person keeps trying. The code comment says the name-only lock was meant to be avoided; the 'a:name' counter (limit 30) brings it back because all three counters are raised before the limit is checked.
- **Checked by:** running a test

### 2. Lock date is only half enforced on the server: staff can still change sale rates, buy prices, party, number and note of a locked challan
- **Where:** Server — `[[path]].js:487`
- **How it happens:** Settings lock date 2026-11-30. A staff user with edit right posts /api/write for a dispatch dated 2026-11-01 with the same lines but rate 500 -> 1 (or another party / number), or posts only {col:'txnprice'} for a locked inward. The app hides Edit for locked challans, the server does not refuse.
- **Result:** Saved (200). Sales, profit, stock value and vendor/customer ledgers of a closed period change. Only quantity, facility, date, status and delete are blocked, because 'touches' uses sameLines (which ignores rate) and the check skips every collection except txns.
- **Checked by:** running a test

### 3. Sales, GST and returns reports drop every damaged sales return as soon as a facility is chosen (and always for facility-limited staff)
- **Where:** Reports / Dashboard — `reports.js:10`
- **How it happens:** Record a sales return with condition "Damaged" (entry.js saves that line with loc = "Damaged"). Open Reports → Sales summary / Customer-wise / GST summary / Returns analysis and pick any facility, or open them as a staff user limited to some facilities.
- **Result:** The damaged return is not subtracted: net units, sale value, gross profit and GST (taxable, CGST/SGST/IGST) are too high, and "Came back damaged" in Returns analysis is always 0. The same report with "All Facilities" shows different numbers. The dashboard KPIs have the same error.
- **Checked by:** reading the code

### 4. Bulk upload puts opening stock into the first facility when the Facility cell is misspelt or unknown, without any warning
- **Where:** Stock screens — `views.js:694`
- **How it happens:** Bulk upload a new product with Opening Stock 6 and Facility "Godwn 2" (real name "Godown 2"), or a facility the user is not allowed to use.
- **Result:** facOf() cannot match the name and returns facList()[0]; 6 pieces (and their piece IDs) are posted to the first facility. The preview and the result message say nothing. The typed text is still saved as the product's facility. Manual entries refuse unknown facilities ("no silent default").
- **Checked by:** reading the code

### 5. After auto sign-out the sign-in wall can be passed with the keyboard: Ctrl+K search, Alt+number and Alt+E still work on the data left in memory
- **Where:** Search / shortcuts — `extras.js:128`
- **How it happens:** Set Auto sign-out to 5 minutes, leave the PC. The sign-in wall appears (cf-shim idleSignOut does not reload the page). Press Ctrl+K and type a SKU, party or challan number, press Enter. Or press Alt+6 then Alt+E.
- **Result:** The search box and the challan / stock-history windows open on top of the sign-in wall (showModal is above any z-index), showing stock, parties, challans and, for an admin session, rates. Alt+E downloads the current screen as PDF (for example vendor balances). No PIN is asked. The handler only checks the old in-page login panel, which is always hidden on the server sign-in.
- **Checked by:** reading the code

### 6. Restore from backup started by an ordinary Admin stops half way: products, entries and settings are written, orders, payments, roles, store and returns are not
- **Where:** Admin / Finance — `admin.js:378`
- **How it happens:** A Super Admin exists. Sign in as a user with role Admin (not Super). Admin Panel -> Backup & data -> Restore from backup, choose a backup that has another Admin / Super Admin user in it.
- **Result:** Collections are written in file order (products, costs, txns, txnprice, settings, team, log, ops, po, so, pay, tags, roles, store, storemv, inv, returns). The ops batch is refused by the server ("Only a Super Admin can change an Admin"), the loop ends, and everything after ops is never restored. The database is a mix of old and new: stock entries from the backup with today's orders and payments, so vendor balances and pending orders are wrong. Only a 4 second toast says it stopped. The button is not limited to Super Admin.
- **Checked by:** reading the code

### 7. Renaming two facilities in one save, where one takes the other's old name, puts all stock of both into one facility
- **Where:** Admin / Finance — `admin.js:558`
- **How it happens:** Stock settings: facilities listed as Godown1, Godown2. Edit Godown2 -> rename to "Old". Edit Godown1 -> rename to "Godown2". Press Save and confirm.
- **Result:** Renames run one after the other in list order on live data: first Godown1 -> Godown2, then Godown2 -> Old, which now also moves the pieces that were just renamed. Every entry, piece ID and staff access of both facilities ends up in "Old"; "Godown2" is empty. Node script with a copy of ssMove: 10 pcs @Godown1 and 5 pcs @Godown2 both end @Old.
- **Checked by:** running a test

## MEDIUM

### 8. Buy prices are sent to staff who may not see prices, through purchase orders
- **Where:** Server — `[[path]].js:612`
- **How it happens:** A role with Purchase orders rights but without 'See buy price' saves a PO (the app removes the rates). Or such a user simply opens the app after an admin saved a PO with rates.
- **Result:** The server fills each PO line with the product's buy price and returns the record in 'saved'; /api/sync also sends every PO with its line rates to anyone with PO view. The buy prices sit in the browser data (and the device copy) of a user whose role says no prices.
- **Checked by:** running a test

### 9. A save that reached the server but whose answer was lost is sent again and then refused as 'no permission' for add-only staff
- **Where:** Sync / saving — `cf-shim.js:250`
- **How it happens:** Default Staff role (in: 'va', no edit). Save a new inward on a weak mobile connection: the server saves it, the answer is lost (fetch fails or a 5xx). sendRetry sends the same record again; now the record exists, so the server asks for the edit right.
- **Result:** The user sees 'You do not have permission for this: in (edit)' although the challan was saved; saving again says the number is already used. Same for store entries ('Only an admin can change or delete a store entry'), activity log and invoice numbers, which are add-only: a store 'use' may be typed in twice.
- **Checked by:** running a test

### 10. GST invoice numbers can have gaps and one challan can get two different invoice numbers
- **Where:** Server — `[[path]].js:716`
- **How it happens:** Two admins (or two tabs) press 'GST tax invoice' for the same dispatch within the same few seconds, or the write after /api/serial fails (connection drops, or a staff user loses the race and gets 'inv can only be added'). Also (entry.js:376): Open a dispatch that has no invoice yet, double-click "GST tax invoice" (the button is not disabled and D.inv is only filled after the server answers)
- **Result:** Each press takes a new number from the counter first, then writes inv/<challan>. For admins the second write silently replaces the first, so the invoice already printed carries a number that now belongs to nothing; for staff the second number is burnt. The series is meant to have 'no gaps or repeats'. Any staff user can also burn numbers by calling /api/serial directly.
- **Checked by:** reading the code

### 11. Staff with add-only right and 'see prices' can rewrite the buy prices of any existing challan, including other people's
- **Where:** Server — `[[path]].js:290`
- **How it happens:** Role: Inward 'va' (no edit) with money on. Post /api/write {ops:[{col:'txnprice', id:<any inward>, data:{rates:[1]}}]}.
- **Result:** Accepted, while editing the same challan is refused ('Not allowed: in (edit)'). Stock value, cost of goods sold and profit change without the edit right.
- **Checked by:** running a test

### 12. A user with delete right and 'see prices' but no add/edit right cannot delete a challan that has prices
- **Where:** Server — `[[path]].js:290`
- **How it happens:** Role: Inward 'vd' with money on. Delete an inward challan in the app: it sends the challan delete together with ['txnprice', id, null].
- **Result:** Server answers 403 'Not allowed: prices of in' and nothing is deleted. (The same case for the bill photo was fixed with 'o.del && has(u, t.type, 'd')'; the price record was not.)
- **Checked by:** running a test

### 13. A challan can be saved without a number when its lines and date are not changed
- **Where:** Server — `[[path]].js:501`
- **How it happens:** Edit an existing challan through /api/write with the same lines and date but no: '' (also a non-array 'ser' or any other field).
- **Result:** Saved (200). txnBad (number, type, lines checks) only runs when lines or date changed; the duplicate-number check also skips an empty number. The challan then shows with no number in lists and prints.
- **Checked by:** running a test

### 14. Prices are not checked on the server: buy rates, other charges, product buy prices and line sale rates accept negative numbers, huge numbers and text
- **Where:** Server — `[[path]].js:290`
- **How it happens:** Post {col:'txnprice', id:<inward>, data:{rates:['abc', -5e12], extra:-1e15}} (or a costs record, or an out line with rate:-100).
- **Result:** Saved. Stock value, cost and profit on every device become negative or absurd; text rates count as 0. The app checks 'rate cannot be below 0 / too large', the server does not.
- **Checked by:** running a test

### 15. Store stock can go below zero and store entries can point to items that do not exist; store items are not checked at all
- **Where:** Server — `[[path]].js:376`
- **How it happens:** Two phones record 'use 10' of the last 10 pieces of a store item at the same time (each passes the app's own 'Only N in store' check). Or post a storemv with item:'nope', date:'x', or a store item with no name / negative rate.
- **Result:** Both saves are accepted: the store balance shows -10. The server checks only type, a non-empty item text, quantity and rate; there is no balance check (unlike product stock), no check that the item exists, no date check, and no check of 'store' records. Any staff user may also overwrite any store item.
- **Checked by:** running a test

### 16. 'Back-date limit' (Settings: days back staff may enter) is not enforced on the server
- **Where:** Server — `[[path]].js:485`
- **How it happens:** Settings backDays = 2. A staff user whose app is old / has stale settings, or who posts to /api/write, saves a new challan dated 3 months ago (after the lock date).
- **Result:** Saved. The server has no backDays check at all (only lock date and 'future'), so the limit works only inside the app screen.
- **Checked by:** reading the code

### 17. A new PIN typed by the admin is kept in plain digits in the browser data and in the device copy
- **Where:** Sync / saving — `cf-shim.js:241`
- **How it happens:** Admin Panel -> Users & PIN -> set PIN 482913 for a user. The app sends pin as digits (admin.js: 'pin: h' with h = the digits). After the save the shim stores what was sent, not what the server stored.
- **Result:** D.ops[id].pin holds '482913' in memory and, 1.5 s later, in IndexedDB ('erp-cache'), until the next sync replaces it (about 8 s; longer if the tab is closed, hidden or offline right after). The server takes care that 'PIN hashes never leave the server', but the plain PIN stays on the admin's device.
- **Checked by:** reading the code

### 18. Excel import of lines reads the quantity with parseInt, so "1,000" becomes 1 and "2.5" becomes 2 without any warning
- **Where:** Entry form — `entry.js:150`
- **How it happens:** Entry dialog > Import Excel / CSV with a Qty cell stored as text "1,000" (or 2.5, or "12 pcs")
- **Result:** The line is added with qty 1 (or 2, or 12) and counted as imported; the challan is saved with the wrong stock quantity. The typed-in path refuses decimals, the import path silently cuts them.
- **Checked by:** running a test

### 19. Scanning the piece-ID label of a DAMAGED piece in a Dispatch / Transfer / SKU change puts the line on facility "Damaged", which the facility list of those entries never offers
- **Where:** Entry form — `entry.js:125`
- **How it happens:** New dispatch, scan piece ID of a piece whose status is dmg (SKU has good stock in 0 or 2+ facilities, or the top facility box is set)
- **Result:** A line "from Damaged" is created and saves: damaged stock is sold / moved back to a normal facility. Quick Scan refuses the same piece ("not in stock"), and the dropdown only lists Damaged for purchase return / adjustment.
- **Checked by:** reading the code

### 20. Editing an inward challan that has a line of a deleted product always fails with "Could not save. Check the connection and try again."
- **Where:** Entry form — `entry.js:243`
- **How it happens:** Delete a product (0 stock) in Products, then View > Edit an old inward that contains it (user who sees prices, line rate > 0) and press Save, even after changing only the note
- **Result:** TypeError on D.products[pid].sizes is caught by the submit handler and shown as a connection error; the challan can never be edited again. It happens after pcAssign, so new piece IDs already taken from the server are wasted.
- **Checked by:** reading the code

### 21. Pick list PDF doubles the pick quantity when a sales order has the same SKU on two lines
- **Where:** Entry form — `entry.js:357`
- **How it happens:** Sales order with A_L qty 10 and again A_L qty 5 (typed on two lines or imported from Excel; lines are not merged), 6 already dispatched, open the order > Pick list PDF
- **Result:** Both rows print the whole pending quantity of the SKU (9 and 9 = 18 to pick) in place of 9 in total. The Excel export of orders splits it correctly, the pick list does not.
- **Checked by:** running a test

### 22. Changing the SKU code on a line keeps the rate of the previous SKU when the new SKU has no price
- **Where:** Entry form — `entry.js:99`
- **How it happens:** Inward: type A-433_L (buy rate 500 fills in), then correct the code on the same line to A-434_L, a product with no buy price / last inward yet. Same for sale rate on dispatch.
- **Result:** The line now shows A-434_L with rate 500 from the other product; it is saved as its buy rate (and becomes the product buy price) unless the user notices.
- **Checked by:** running a test

### 23. Outward profit card: a returned piece of an SKU with no cost takes its full sale value off the profit, while its dispatch added nothing
- **Where:** Stock screens — `views.js:120`
- **How it happens:** SKU with no buy price / inward rate. Dispatch 1 pc at ₹1,000, then a sales return of it in the same dates
- **Result:** Dispatch: profit += 0 (line skipped because cost is 0). Return: profit -= 1000 - 0. The card shows profit -₹1,000 where 0 is right. (Not the known zero-rate difference with Reports: this is dispatch and return treated differently on the same screen.)
- **Checked by:** running a test

### 24. Physical count: scanning the same piece-ID label twice counts two pieces
- **Where:** Stock screens — `views.js:240`
- **How it happens:** Physical count, scan piece label EE000123 twice (double trigger of the scanner)
- **Result:** Counted goes up by 2 for that SKU and a +1 adjustment is posted. Entry and Quick Scan refuse a repeated piece ID ("already scanned"); the count keeps no list of scanned IDs, and it also accepts IDs of pieces that are sold or at another facility.
- **Checked by:** reading the code

### 25. Dashboard "stock by age" chart ignores the facility filter and the staff facility limit
- **Where:** Reports / Dashboard — `reports.js:97`
- **How it happens:** Dashboard → choose one facility in the facility box (or log in as staff limited to one facility).
- **Result:** Stock value, size curve and category charts change to that facility, but the ageing bars still show the stock of all facilities, so the bars do not add up to "Stock value now" / "Stock units now" on the same page. Limited staff see units of facilities they may not see.
- **Checked by:** reading the code

### 26. Staff limited to some facilities see all facilities in "Inward vs outward", "Stock ageing" and in the Free / need columns of "Re-order suggestions"
- **Where:** Reports / Dashboard — `reports.js:150`
- **How it happens:** Log in as an operator whose facilities are limited (myFacs). Open Reports → Inward vs outward with "My facilities" selected; or Stock ageing; or Re-order suggestions.
- **Result:** Inward vs outward counts movements of every facility (linesIn has the myFacs check, this report does not). Stock ageing lists whole-company stock per SKU. Re-order shows Stock = own facilities (vtOf) next to Free = all facilities (freeQty), e.g. Stock 2, Free 40.
- **Checked by:** reading the code

### 27. Category-wise and Brand-wise reports lose the sales of SKUs that were deleted later, so "Sold in period" does not match the Sales summary
- **Where:** Reports / Dashboard — `reports.js:222`
- **How it happens:** Sell out a SKU, then delete it in Product Catalog (allowed when stock is 0; "Past challans stay"). Open Reports → Category-wise stock and sales for the period of those sales.
- **Result:** Total "Sold in period" and "Sale value" are lower than Sales summary / Top selling SKUs for the same period, because the report walks only the SKUs that still exist.
- **Checked by:** reading the code

### 28. Aging → Size grid shows only the first 200 products and has no "Show more" button
- **Where:** Aging — `aging.js:67`
- **How it happens:** Have more than 200 products with pieces in stock. Open Aging → Size grid.
- **Result:** Products after the 200 with the oldest stock are simply missing, with no count and no button; the other tabs (Stock by age, Pieces, Sold) have "Show more".
- **Checked by:** reading the code

### 29. Excel/PDF of "Sold & cleared" shows a full loss for pieces returned to the vendor; the screen shows only the interest
- **Where:** Aging — `aging.js:236`
- **How it happens:** Return a piece to the vendor (purchase return), open Aging → Sold & cleared, compare the row with the downloaded Excel.
- **Result:** Screen: Real profit = −interest (buy price comes back). Export: Real profit = 0 − buy − interest, e.g. −₹1,015 instead of −₹15, so the exported column does not match the screen or its total.
- **Checked by:** running a test

### 30. "Give IDs to old stock" gives some old pieces today's date (0 days) when part of the untagged stock is in Damaged
- **Where:** Aging — `aging.js:185`
- **How it happens:** Old stock without IDs: 2 sellable pieces + 1 in Damaged of the same SKU, bought months ago. Press "Give IDs".
- **Result:** The FIFO layers hold only sellable stock (2 dates) but 3 pieces ask for a date; the third gets srvToday() and the current buy price. Depending on the order, a sellable piece shows 0 days in stock and no interest instead of its real age.
- **Checked by:** reading the code

### 31. "Sold & cleared" and "Pieces" drop every piece of a product that was deleted later, so pieces out, interest cost and real profit are too low
- **Where:** Aging — `aging.js:93`
- **How it happens:** Sell all pieces of a style in this month, then delete the style from the catalog (allowed at zero stock). Open Aging → Sold & cleared → This month.
- **Result:** Those pieces disappear from the list, the totals and the export. pcName() has a "(deleted product)" text for this case but it can never show because of the filter.
- **Checked by:** reading the code

### 32. Bulk upload splits sizes such as "S/M" or "L/XL" into two sizes and then ignores the opening stock
- **Where:** Stock screens — `views.js:632`
- **How it happens:** Template row with Size "S/M" (a normal size name; the product form accepts it because it splits only on commas), Opening Stock 6.
- **Result:** The product gets sizes S and M instead of S/M, SKUs CODE_S and CODE_M are created, and the opening stock is dropped (several sizes in one cell). Updating an existing product that has size "S/M" adds two new sizes to it.
- **Checked by:** running a test

### 33. Bulk upload with a size typed in another case ("xl" for existing "XL") stops the whole batch of up to 40 products
- **Where:** Stock screens — `views.js:698`
- **How it happens:** Tick "Update products that already exist". One row has Size "xl" for a product that already has "XL" (or a new product has rows "M" and "m").
- **Result:** The size is added as a second size (includes() is case-sensitive); the server rejects the request with "A size is listed twice", and all products in that part are not saved. The import stops with "N done, then stopped" and does not say which row.
- **Checked by:** running a test

### 34. SKU ledger loses all movements of a deleted SKU although the delete message says "Past challans stay in the ledger"
- **Where:** Stock screens — `views.js:726`
- **How it happens:** Sell out a SKU, delete it in Product Catalog, open SKU Ledger (and its Excel/PDF).
- **Result:** The row of that SKU is gone and TOTAL INWARD / TOTAL OUTWARD drop by its quantities, so ledger totals no longer match the Inward and Outward registers or the Inward vs outward report.
- **Checked by:** reading the code

### 35. A user whose role has "Download Excel / PDF" switched off can still download the SKU stock ledger as PDF
- **Where:** Stock screens — `views.js:763`
- **How it happens:** Role with export off. Open SKU Ledger (or the dashboard low-stock list) → click a SKU → "Download PDF".
- **Result:** The PDF with every movement, party and challan number is saved. core.js hides only [data-x] and .dlw buttons; #hPdf is neither, and its handler has no can('export') check.
- **Checked by:** reading the code

### 36. "Find duplicates" treats different item codes as the same code when they differ only in dashes or dots, and "Merge all same-code" merges them
- **Where:** Stock screens — `views.js:1018`
- **How it happens:** Products S-5-344 and S-53-44 (or A-12 and A1-2). Catalog → Find duplicates → "Merge all same-code (N)".
- **Result:** Both are listed as "Same code" (only the first code is shown) and the bulk button merges one style into the other: stock, challans and orders are joined and one product is removed. It cannot be undone.
- **Checked by:** running a test

### 37. Returns scan: the chosen "Stock goes to" facility is silently reset when the screen redraws, so the piece is added to the wrong facility
- **Where:** Returns — `returns.js:22`
- **How it happens:** Two facilities A and B; the last return went to A. On Returns -> Today, choose B in "Stock goes to", then scan AWB and piece. Before pressing Save another device saves anything (the 8 second sync redraws the screen), or a previous save without a piece just finished.
- **Result:** rtScanPane rebuilds the whole form on every refresh and keeps only the AWB and piece boxes. The facility box goes back to the one remembered on this device (or "Choose…"). The sales-return entry puts the piece into A although the user chose B; stock per facility is wrong.
- **Checked by:** reading the code

### 38. An admin can pause or demote their own account with one click and no question; the only Admin locks everybody out of administration
- **Where:** Admin / Finance — `admin.js:215`
- **How it happens:** Users & PIN, no Super Admin made yet and one Admin user. Click the green "Active" button on your own row (or pick "Staff" in your own Role box).
- **Result:** The record is saved at once (no confirm, no self check; the server allows it because with no Super Admin every Admin counts as one). The session ends, the user cannot sign in again (paused) or is now Staff, and no one is left who can open the Admin Panel. Remove is hidden on your own row, but Status and Role are not.
- **Checked by:** reading the code

### 39. The backup file has no user PINs, so after a restore into a new or emptied database nobody from the backup can sign in
- **Where:** Admin / Finance — `admin.js:357`
- **How it happens:** Download full backup. Later restore it into a fresh database (server moved, database lost) while signed in as a newly made admin.
- **Result:** The server never sends pin / salt to the app, so the backup stores users without them, and restore writes them without a PIN. Sign-in skips users with no PIN ("Wrong name or PIN"). Every user must get a new PIN by hand; nothing on the Backup page says so.
- **Checked by:** reading the code

### 40. Backup and restore leave out the piece-ID and invoice number counters, so after a restore into a new database new pieces get IDs that are already used
- **Where:** Admin / Finance — `admin.js:379`
- **How it happens:** Restore a backup with piece IDs up to EE004200 into a new database, then save an inward.
- **Result:** New IDs come only from the server counter (cfSerial), which starts again at 1. The new inward gets EE000001…, the same numbers as old pieces in the restored entries. Two pieces share one ID: aging, piece history and "duplicate ID" checks go wrong. Invoice counters (inv-YYYY) start again too.
- **Checked by:** reading the code

### 41. Return scan saves in three separate requests; if the last one fails the piece is in stock but the return says "Not added", and Edit adds it a second time
- **Where:** Returns — `returns.js:147`
- **How it happens:** Scan AWB + SKU code (no piece ID), condition Good. The connection drops after the sales-return entry is saved and before the return record gets its txn link (third request).
- **Result:** The RET- entry exists and stock is +1, but the return has no txn, shows "Not added", and its Edit window opens with "Add this piece back to stock" already ticked. Pressing Save makes a second sales return: stock +2 for one parcel.
- **Checked by:** reading the code

### 42. Adding a return to stock later from Edit forgets the scanned piece ID: the piece gets a new ID, rate 0 and the channel as customer
- **Where:** Returns — `returns.js:179`
- **How it happens:** Scan a return with piece ID EE000123 as a user without the sales-return add right (or the stock entry is rejected). Later an admin opens Edit and saves with "Add this piece back to stock" ticked.
- **Result:** The record keeps sku "368_L" and pc 123, but the Edit box holds only the SKU text, so rtItem finds a plain SKU (pcNum("368_L") = 0). The sales return is saved without ser: a brand new piece ID is given, the sold piece EE000123 stays "sold" for ever, the label on the piece no longer matches, aging starts again, sale rate is 0 and party is the channel name.
- **Checked by:** running a test

### 43. Add user: pressing Save twice (double click or Enter twice) makes two users with the same name
- **Where:** Admin / Finance — `admin.js:236`
- **How it happens:** Users & PIN -> + Add user, fill name and PIN, double-click Save on a slow connection.
- **Result:** There is no busy flag and the same-name check reads the list that is not updated until the first save returns, so both submits pass and each makes its own id. Two rows with the same name and PIN; sign-in always picks one, the other stays as a ghost "Never" signed-in user that still counts and can be given rights. The server has no unique-name check.
- **Checked by:** reading the code

### 44. Making a Staff user Admin or Super Admin keeps their 4-digit PIN, although Admin PINs must be 6 to 8 digits
- **Where:** Admin / Finance — `admin.js:212`
- **How it happens:** A staff user has PIN 1234. In Users & PIN change their role to Admin and confirm.
- **Result:** The 6-digit rule is checked only in the Add user / Reset PIN form. The role change saves with no PIN check and the server keeps the old PIN ("PINs already set keep working"). An account with full rights is protected by a 4-digit PIN.
- **Checked by:** reading the code

### 45. Facility rename and the settings save are separate requests: if the second fails, entries carry the new name but the facility list still has the old one
- **Where:** Admin / Finance — `admin.js:559`
- **How it happens:** Stock settings: rename a facility that has hundreds of entries and press Save; the connection drops (or the settings save is refused) after the entries were rewritten.
- **Result:** ssMove has already rewritten entries, piece tags, products and staff access in batches of 100; settings/main is saved afterwards. On failure the old name stays in the list with 0 pcs and the new name appears under "Not in your list" (or half the entries are under each name if a batch failed). Stock by facility and staff limits are wrong until someone repairs it by hand.
- **Checked by:** reading the code

### 46. Returns use the device date for "today" but save with the server date, so on a device with a wrong date the day's scans vanish and today's returns cannot be edited
- **Where:** Returns — `returns.js:176`
- **How it happens:** Phone date is one day behind (or a few minutes behind around midnight). Scan a return, then open Edit on it.
- **Result:** The record is saved with srvToday(), but "Returns today", "Scanned today" and "Back in stock today" filter on today() from the device, so the parcel just scanned is not listed and the count stays 0. In Edit the date box has max = device today and Save says "Choose a return date, not after today", so not even the claim can be updated.
- **Checked by:** reading the code

### 47. Search (Ctrl+K) opens challans, sales orders and stock history that the user's role has no right to view
- **Where:** Search / shortcuts — `extras.js:49`
- **How it happens:** Role without View on Inward (for example the "E-commerce Incharge" quick role). Press Ctrl+K, type a vendor name or CH- number, press Enter.
- **Result:** The inward challan opens with vendor, bill number, items and quantities; SKUs show their stock and history; sales orders are listed for everyone. Only "Go to" links and reports are filtered by rights. At the same time purchase orders are hidden from non-admin roles that do have the PO right.
- **Checked by:** reading the code

## LOW

### 48. 'Today' follows the device's time zone, so a PC or phone set to another time zone dates entries on the wrong day
- **Where:** Common — `core.js:15`
- **How it happens:** A laptop whose time zone is US Pacific (clock itself correct). At 10:00 in India on 21 Dec open a new challan.
- **Result:** The default date and 'today' are 20 Dec until 13:30 India time; 'date is in the future' is shown for the real date 21 Dec; Today / This month ranges are a day off. The clock warning does not fire, because only the absolute time is compared with the server.
- **Checked by:** running a test

### 49. Staff can make a 'pending' challan live without approval by saving it with no status (when approval was switched off after entries were waiting)
- **Where:** Server — `[[path]].js:320`
- **How it happens:** Approval was on, some entries are pending, the admin switches approval off. A staff user with edit right posts the pending challan again without the status field.
- **Result:** The server only refuses status exactly 'ok'; a missing status means live (liveT), so the entry enters stock without an admin approving it.
- **Checked by:** running a test

### 50. The server accepts dates that do not exist (2026-02-31, 0000-00-00) for challans, orders, payments and returns
- **Where:** Server — `[[path]].js:342`
- **How it happens:** Post a challan with date '2026-02-31' (or a payment dated 2099-01-01: payments have no future check).
- **Result:** Saved. The app shows it as 03 Mar 2026 (JavaScript rolls the day over) while date filters and the lock date compare the text '2026-02-31', so the entry shows under one month and is counted in another.
- **Checked by:** running a test

### 51. A 'Damage' entry with a 'to' facility is accepted and works as a transfer
- **Where:** Server — `[[path]].js:332`
- **How it happens:** Role with only Damage rights posts {type:'dmg', lines:[{pid, size, qty:5, loc:'Main', to:'Shop'}]}.
- **Result:** Server stock rule (and the app's eff) moves 5 pieces Main -> Shop, not to Damaged, without Transfer rights; the piece-ID tracking in the app (derivePieces) sends the same pieces to Damaged, so stock and piece IDs disagree. Only type 'tr' has its 'to' checked.
- **Checked by:** running a test

### 52. Small negative amounts are shown as '-₹0'
- **Where:** Common — `core.js:8`
- **How it happens:** A total of -0.40 (for example profit after rounding, or a balance of -40 paise) shown with inr0.
- **Result:** The card / PDF shows '-₹0' instead of '₹0'. inr() rounds before it decides the sign; inr0() does not.
- **Checked by:** running a test

### 53. 'My own earlier save is not a conflict' can also wave through an overwrite of someone else's newer save **(not sure)**
- **Where:** Sync / saving — `cf-shim.js:232`
- **How it happens:** Device A saves record X twice from a copy read at time t0 (second save still carries base t0). Between the two saves device B saves X and A's 8-second sync brings B's version in.
- **Result:** For the second save the shim replaces the stale base t0 with S.at[k], which is now B's save time, so the server's 'someone else changed this record' check passes and B's change is lost without a message.
- **Checked by:** reading the code

### 54. Order view shows wrong Done and Pending per line when the same SKU is on two lines
- **Where:** Entry form — `entry.js:279`
- **How it happens:** Order with A_L 10 and A_L 5, 6 received / dispatched, open the order
- **Result:** Line 1 shows done 6 pending 9, line 2 shows done 5 pending 9 (true: done 6, pending 9 in total). Done adds up to 11 and pending to 18.
- **Checked by:** running a test

### 55. The entry time (at) is taken from the device clock, not the server-corrected clock used for the date
- **Where:** Entry form — `entry.js:217`
- **How it happens:** Save a challan from a phone whose clock is wrong by some hours (date still passes because srvToday() is corrected)
- **Result:** The time shown on the challan is wrong, and because stock, FIFO cost and "newest inward sets the buy price" order entries of one date by at, a dispatch can be processed before the inward it sold from (wrong cost / profit of that sale). The server does not replace at.
- **Checked by:** reading the code

### 56. Stock check before saving treats an entry that will become "pending" as if it were posted
- **Where:** Entry form — `entry.js:230`
- **How it happens:** Approval is on. Staff with edit right edits a posted inward (changes a qty) whose stock was already dispatched
- **Result:** The edit turns the inward into pending, which removes all of its stock, but checkStock(old, doc) applies the new lines as live and reports no problem. The server then refuses with "Not enough stock ... Someone may have used it just now" (misleading), after piece IDs were requested; in this-device mode stock goes negative.
- **Checked by:** reading the code

### 57. Editing an approved challan drops approvedBy / approvedAt (and any other field not rebuilt by the form)
- **Where:** Entry form — `entry.js:217`
- **How it happens:** Admin approves a staff entry, later anyone edits it (for example the note or party)
- **Result:** The saved record is rebuilt from scratch (base + type, status, reason, po/so, bgst, bstate, att); approvedBy and approvedAt are gone, so the "Approved ..." line disappears from the Admin activity list built from those fields.
- **Checked by:** reading the code

### 58. "Add all sizes of a style" leaves blank-quantity lines that block Save with a wrong message
- **Where:** Entry form — `entry.js:141`
- **How it happens:** Type a style code in "Add all sizes of a style", fill the qty for 3 of 5 sizes, leave 2 empty, Save
- **Result:** Save is refused with "Line 4: quantity must be a whole number (no decimals)." although nothing has decimals; every unused size line must be removed by hand. Blank lines are only skipped when the code is empty too.
- **Checked by:** running a test

### 59. Excel import: a rate written as text ("1,200", "₹500") becomes NaN; the rate box looks empty and Save says the rate is below 0
- **Where:** Entry form — `entry.js:151`
- **How it happens:** Import Excel / CSV with Rate cell "1,200"
- **Result:** l.rate = NaN, the number input shows nothing, and saving fails with "Line n: the rate cannot be below 0." on a box that looks empty. The row is still counted as imported.
- **Checked by:** running a test

### 60. Excel import takes the Facility cell as typed, with no match against the facility list
- **Where:** Entry form — `entry.js:152`
- **How it happens:** Import a file with Facility "main" or "Main " + other spelling while the facility is "Main"
- **Result:** Every such line gets a facility "(not in list)" and Save is refused with "“main” is not a storage facility"; the user must fix each line by hand. The app has facOf() for exactly this case-insensitive match but the import does not use it.
- **Checked by:** reading the code

### 61. A piece-ID scan after an SKU-barcode scan of the same SKU does not add a piece **(not sure)**
- **Where:** Entry form — `entry.js:129`
- **How it happens:** In an entry scan the SKU barcode of one piece (qty 1), then the piece-ID label of a second piece of the same SKU
- **Result:** Qty stays 1 with one ID, though two pieces were scanned (Quick Scan does qty++ for both kinds of scan). The challan is short by one piece.
- **Checked by:** running a test

### 62. Ctrl+S goes around the disabled Save button, so a held or repeated Ctrl+S starts a second save while the first is running
- **Where:** Entry form — `entry.js:263`
- **How it happens:** In the entry dialog press Ctrl+S twice quickly (or hold it: keydown repeats). extras.js calls form.requestSubmit(), which does not look at the disabled button
- **Result:** Two saveEntry runs with two new ids and the same number. The server refuses the second by its duplicate-number check, but the second run has already taken a second set of piece IDs from the server (gap in piece IDs) and writes its error into the closed dialog.
- **Checked by:** reading the code

### 63. Transfer, damage and adjustment challans show Rate ₹0.00, Amount ₹0.00 and "Value ₹0.00"
- **Where:** Entry form — `entry.js:276`
- **How it happens:** Open (View) any transfer / damage / adjustment challan, or expand its items
- **Result:** These types have no rate, but the view adds Rate and Amount columns filled with ₹0.00 and a total "Value ₹0.00". The print of the same challan correctly leaves them out (sv = !!cfg.rate).
- **Checked by:** reading the code

### 64. Outward cards with a facility chosen: units and returns are for that facility, sale value and profit are for the whole challans
- **Where:** Stock screens — `views.js:116`
- **How it happens:** A dispatch with lines from two facilities (per-line facility), then pick one facility in the Outward filter. Also for staff limited to some facilities.
- **Result:** "Total units dispatched" counts only that facility's lines (lineRows filters by facility / myFacs), but sale value and profit come from chal(t) of every line of the challan, minus only that facility's returns. The three cards do not describe the same stock.
- **Checked by:** reading the code

### 65. Inward header cards: for staff limited to some facilities the pieces are theirs only, the amount is of whole challans
- **Where:** Stock screens — `views.js:108`
- **How it happens:** Staff limited to facility A who may see prices; an inward challan has lines for A and B
- **Result:** TODAY / THIS WEEK / THIS MONTH show pieces of A only but the ₹ value of all lines (A + B), exposing and mixing the other facility's amount.
- **Checked by:** reading the code

### 66. Returns & Transfers list is not limited to the staff member's facilities
- **Where:** Stock screens — `views.js:191`
- **How it happens:** Staff limited to facility A opens Returns & Transfers (or its Excel / PDF export)
- **Result:** Inward and Outward hide challans of other facilities ("staff see their facilities only"), but opsRows() has no myFacs test: every facility's returns, transfers, damage and adjustments are listed, opened and exported.
- **Checked by:** reading the code

### 67. Stock overview for staff limited to some facilities lists SKUs kept only in other facilities as "Out of Stock"
- **Where:** Stock screens — `views.js:17`
- **How it happens:** Staff limited to facility A; SKU X has stock only at facility B
- **Result:** X is listed with 0 pcs "Out of Stock" (and counted in the out-of-stock figure) although it was never at A; the row filter only looks at "has any posted entry anywhere".
- **Checked by:** reading the code

### 68. Physical count: a scanned archived SKU with no stock at the facility is counted but not shown, and still posted
- **Where:** Stock screens — `views.js:228`
- **How it happens:** Physical count at facility A, scan a label of an archived product that has 0 stock at A
- **Result:** CNT.got gets the SKU, but countRows() drops it (not active and no stock) so no row appears; the summary says one more SKU counted and "Post" adds +1 stock for an SKU the user cannot see or correct in the list.
- **Checked by:** reading the code

### 69. Physical count by staff under approval says "Stock corrected" although nothing changed yet
- **Where:** Stock screens — `views.js:250`
- **How it happens:** Approval is on; staff posts a physical count
- **Result:** saveEntry returns { pending: true } (the adjustment waits for the admin), but the result is not looked at: the toast says "Stock corrected from physical count" and the log says "corrected". Stock is unchanged until approval, so a recount shows the same differences.
- **Checked by:** reading the code

### 70. Orders "late" flag and Overdue count use the device date, not the server date
- **Where:** Stock screens — `views.js:259`
- **How it happens:** Open Orders on a device whose date is wrong (the rest of the app uses srvToday() for this reason)
- **Result:** Orders are marked "· late" and counted in OVERDUE (or not) by the wrong day.
- **Checked by:** reading the code

### 71. New product "created" date comes from the device clock
- **Where:** Stock screens — `views.js:527`
- **How it happens:** Add a product on a device with a wrong date
- **Result:** created is saved with the device date (channel date chAt and the opening-stock challan two lines away use srvToday()). Overview shows "Created: <wrong date>" and its Created-date filter puts the SKUs in the wrong range.
- **Checked by:** reading the code

### 72. Catalog "HSN · GST" column shows the product / default GST % even when the clothing slab rule decides the tax
- **Where:** Stock screens — `views.js:369`
- **How it happens:** Default settings (gstSlab on). Product with sale price ₹3,000 and no own GST %
- **Result:** Catalog shows "6204 · 5%" but gstOf() bills it at 18% on the GST invoice (price above the limit). With the slab on, the product's own % is never used, yet it is what the catalog shows.
- **Checked by:** reading the code

### 73. Catalog Delete buttons follow the Edit right, not the Delete right
- **Where:** Stock screens — `views.js:374`
- **How it happens:** Role with Products: edit but not delete (or delete but not edit)
- **Result:** Edit-only users see "Delete" and "Delete selected": deleting some sizes works (it is saved as an edit), deleting a whole product is refused by the server, and with several products selected the ones before the refusal are already changed. A user with the delete right but not edit gets no delete button at all.
- **Checked by:** reading the code

### 74. SKU delete only looks at posted stock and open orders: an SKU with an entry waiting for approval can be deleted
- **Where:** Stock screens — `views.js:397`
- **How it happens:** Approval on. Staff saves an inward for a new SKU (pending). Admin or editor deletes that SKU / product (stock is 0), then the inward is approved
- **Result:** Approve passes (checkStock has nothing against it) and posts stock for a product that no longer exists: it shows as "(deleted)", is in no stock list, and that challan can then not be edited (see the entry.js crash).
- **Checked by:** reading the code

### 75. Copy product: the SKU code column shows the source product's marketplace SKU codes, not the new codes
- **Where:** Stock screens — `views.js:422`
- **How it happens:** Product uploaded with its own seller SKU per size (skuS). Press Copy, type the new item code
- **Result:** The size table keeps showing the old product's SKU codes for the copy; after saving the copy really gets NEWCODE_size (skuS is not copied), so the dialog showed codes that belong to another product.
- **Checked by:** reading the code

### 76. A slow AI read that finishes after the dialog was closed and opened again fills the new session with the old document
- **Where:** AI auto entry — `autoentry.js:75`
- **How it happens:** Auto entry > Read with AI (10 to 40 s), press Cancel while waiting, open Auto entry again (same or other screen). The first answer arrives
- **Result:** openAuto() made a new AI object but the running handler writes to the global AI: the old lines, party, date and first page (as bill photo) appear in the new, empty dialog with "Fill entry" enabled, for the new entry type.
- **Checked by:** reading the code

### 77. AI line matching ignores "-" and "_", so two different SKUs can look the same and the first one wins
- **Where:** AI auto entry — `autoentry.js:51`
- **How it happens:** Catalog has A-43 size 3XL and A-433 size XL. The AI returns "A433_XL" (no dash), so the exact lookup fails and the loose match runs
- **Result:** Both A-43_3XL and A-433_XL flatten to "a433xl"; keys.find returns whichever is first, the row shows "✓ Found" and the wrong SKU / size goes into the entry.
- **Checked by:** running a test

### 78. Auto entry inside a transfer / damage / adjustment writes a hidden party and bill number into the challan
- **Where:** AI auto entry — `autoentry.js:92`
- **How it happens:** Open a Transfer, press Auto entry, read a page, choose a party in the AI box (or the AI matches one), "Add lines to entry", Save
- **Result:** The Party and Ref boxes are hidden for these types but are filled anyway and saved. The Returns & Transfers list then shows the customer name in "Party / route" where the route "A → B" should be.
- **Checked by:** reading the code

### 79. Facility box is shown but silently ignored by "Stock ageing (FIFO)", "Broken size sets", "Damaged stock" and "Pending order lines"; "Dead stock" uses it only for the quantity
- **Where:** Reports / Dashboard — `reports.js:162`
- **How it happens:** Reports → Stock ageing (FIFO) → choose a facility.
- **Result:** Numbers do not change and the header only says "As of today", so the user reads whole-company stock as the stock of the chosen facility. In Dead stock the Stock column is for the facility but "Oldest piece (days)" and "Last sale" are for all facilities.
- **Checked by:** reading the code

### 80. Style reports add different products together: all deleted products become one row "?", and two products with the same item code become one row
- **Where:** Reports / Dashboard — `reports.js:155`
- **How it happens:** Delete two sold-out styles (or have two products with the same code, shown under Find duplicates). Open Reports → Top styles, Profit & margin by style, or Sell-through.
- **Result:** One row "? (deleted)" carries the sales and profit of all deleted styles together. For two same-code products the row shows both products' sales but the name and "Stock now" of only the first one.
- **Checked by:** reading the code

### 81. "vs previous" compares the wrong days when a rolling range happens to start on the 1st of the month
- **Where:** Reports / Dashboard — `reports.js:3`
- **How it happens:** On the 7th of any month choose "Last 7 days" on the dashboard (range 1st–7th), or on 30 March choose "Last 30 days", or pick a custom range 1st–7th.
- **Result:** The previous period becomes the 1st–7th of the month before (7 Jan 2027: 1–7 Dec instead of 25–31 Dec). On 30 March "Last 30 days" is compared with 1–28 Feb (28 days against 30). The ▲▼ % on the KPIs and the "This period vs previous period" report are wrong on those days.
- **Checked by:** running a test

### 82. Size-curve chart on the dashboard loses the size name in its hover tooltip when sizes are numbers (38, 40, 42)
- **Where:** Reports / Dashboard — `reports.js:94`
- **How it happens:** Have products with numeric sizes (36, 38, 40…). Dashboard → hover a column of "Size curve".
- **Result:** The tooltip shows only "% of sales: 40 / % of stock: 30" with no size, because the regex meant to remove the legend totals also removes <b>38</b> inside data-tip.
- **Checked by:** running a test

### 83. Reports and dashboard use the device date, not the server date: entries saved "today" are left out when the device clock is a day behind
- **Where:** Reports / Dashboard — `reports.js:5`
- **How it happens:** Device date is one day behind (entry.js saves and validates with srvToday()). Save a dispatch (dated server-today). Open Dashboard or any report, even with "All Time".
- **Result:** The new entry is missing from sales, profit, GST and purchases because every range is cut at the device today(); stock screens already include it, so totals disagree.
- **Checked by:** reading the code

### 84. Vendor-wise purchases splits one vendor into two rows when the name differs in capitals or spaces, while Vendor outstanding joins them
- **Where:** Reports / Dashboard — `reports.js:172`
- **How it happens:** Old entries with party "Ravi Traders" and "ravi  traders". Open Reports → Vendor-wise purchases and Vendor outstanding.
- **Result:** Vendor-wise purchases shows two vendors with part of the purchase value each; Vendor outstanding shows one vendor with the full value. The two purchase totals per vendor do not agree. Customer-wise sales has the same raw-name grouping.
- **Checked by:** reading the code

### 85. Piece history shows the wrong sale price on "Sold" lines: ₹0 after the piece was returned, or the newest price on every sale
- **Where:** Aging — `aging.js:128`
- **How it happens:** Sell a piece at ₹1,599, take it back with a sales return, open the piece (Aging → Find piece). Or sell it again at ₹1,299.
- **Result:** History line "Sold … · sale ₹0" (derivePieces resets p.sale to 0 on return), or both Sold lines show ₹1,299. The price of that sale is not what is printed.
- **Checked by:** reading the code

### 86. When a user without the money right presses "Give IDs", every piece is saved with buy price 0, so the admin later sees today's buy price instead of the old purchase rate
- **Where:** Aging — `aging.js:187`
- **How it happens:** Role with Aging edit right but without "See buy price". Press "Give IDs to N pieces". Admin opens Aging.
- **Result:** Tags are stored with r = 0; derivePieces then falls back to the current product buy price. Stock value and interest of old stock use the newest rate, not the FIFO purchase rate that an admin run would have stored.
- **Checked by:** reading the code

### 87. Bulk upload reads an empty value when the sheet has two columns that mean the same thing and the first one is blank
- **Where:** Stock screens — `views.js:543`
- **How it happens:** Sheet with columns "Qty" (empty) and "Opening Stock" (6), or "Cost" (empty) and "Buy Price" (1150), or "Name" (empty) and "Item Name".
- **Result:** pick() returns the first matching column in sheet order even when it is empty, so opening stock / buy price / name are read as blank and the filled column is ignored. No message.
- **Checked by:** running a test

### 88. SKU ledger footer "Closing balance" does not equal the rows when a facility has a negative balance
- **Where:** Stock screens — `views.js:740`
- **How it happens:** A SKU with +5 at one facility and −2 at another (old negative stock). Open SKU Ledger.
- **Result:** Rows show 5 and −2, the footer and the CLOSING UNITS card show 5, not 3 (negative rows are counted as 0), so closing units are overstated against Stock Overview.
- **Checked by:** running a test

### 89. SKU history lets facility-limited staff see movements of all facilities
- **Where:** Stock screens — `views.js:751`
- **How it happens:** Staff limited to one facility: SKU Ledger → click a row → tick "All facilities" (or click a SKU in the dashboard low-stock list, which opens with it ticked).
- **Result:** The list, the running balance and the PDF include inward, dispatch and transfers of every facility with party names; the ledger list itself is limited with myFacList().
- **Checked by:** reading the code

### 90. Downloaded label PDF prints blank text for Hindi / Gujarati product names and extra text
- **Where:** Stock screens — `views.js:932`
- **How it happens:** Product name in Gujarati or Hindi. Print labels → Download (PDF).
- **Result:** Print (HTML) shows the name, the PDF shows an empty line: pdfTxt() removes every non-Latin letter. Report PDFs switch to a print page for such text, labels do not.
- **Checked by:** running a test

### 91. A very large merge is not saved all-or-nothing although the code says so **(not sure)**
- **Where:** Stock screens — `views.js:1067`
- **How it happens:** Merge a product that is on more than about 500 challans / orders / ID tags.
- **Result:** putMany sends one group, but cf-shim keeps a group in one request only up to 500 records. If a later part fails, challan lines already point to the kept product while its new sizes and the delete of the old product are not saved yet, so that stock is not visible until the merge is run again.
- **Checked by:** reading the code

### 92. A user whose role may not download Excel / PDF can still export the whole returns register
- **Where:** Returns — `returns.js:105`
- **How it happens:** Role with "Download Excel / PDF" unticked. Open Returns -> All returns and click Excel.
- **Result:** The Excel button is built after refresh() has hidden the [data-x] buttons, so it is visible until the next refresh, and the click handler does not check the export right. The full register (AWB, order IDs, claims) downloads.
- **Checked by:** reading the code

### 93. Adding a user with the name of a removed user silently gives the new person the old user's facility limits and extra edit / cancel rights
- **Where:** Admin / Finance — `admin.js:244`
- **How it happens:** User "Ravi" (limited to Godown 2, extra right "cancel entries") was removed. Later + Add user, name "Ravi", role Staff.
- **Result:** The removed record is reused with ...strip(old): facs and perms come back with it. The Add user form shows neither. The new Ravi can cancel entries and is limited to Godown 2 without anyone choosing that.
- **Checked by:** reading the code

### 94. Removed users are still counted and listed under roles, in the delete-role warning and in Check access
- **Where:** Admin / Finance — `admin.js:256`
- **How it happens:** Remove a user. Open Roles & rights -> their role, or Check access.
- **Result:** roleUsers() and drawCheck() read every ops record; only the Users list filters !o.removed. The role shows "Users with this role (3)" with the removed one as "(paused)", deleting a role warns that the removed user has it, "All roles at a glance" counts them, and the removed user can be picked in Check access.
- **Checked by:** reading the code

### 95. Finance "Paid this month": the amount and the payment count use different filters, and the month comes from the device clock
- **Where:** Admin / Finance — `admin.js:387`
- **How it happens:** A payment dated after the device's today exists (older data, restore, or the device date is behind the server date). Or the device is set to another month.
- **Result:** The amount leaves that payment out (date <= today) but the count under it includes it (only date >= first of month): "₹100 · 2 payments". Script: amount 100, count 2. rangeOf("month") uses new Date() on the device while payments are dated with the server date, so on a device with a wrong date this month's payments, purchases and sales show as 0.
- **Checked by:** running a test

### 96. The "+ Payment" button on each vendor row is shown to users who may only view Finance
- **Where:** Admin / Finance — `admin.js:389`
- **How it happens:** Role with Finance = View only. Open Finance, click "+ Payment" on a vendor, fill and save.
- **Result:** The top "+ Record payment" button is hidden by data-r="finance:a" and Delete is checked with canS("finance","d"), but the row button has no check. The form opens, the user types everything, and the server refuses the save ("You do not have permission for this").
- **Checked by:** reading the code

### 97. Moving a "Not in your list" facility asks with the browser's plain confirm() instead of the app dialog
- **Where:** Admin / Finance — `admin.js:451`
- **How it happens:** Stock settings -> Not in your list -> choose a facility -> Move.
- **Result:** A browser box appears (blocked or auto-dismissed in an installed app / some in-app browsers, where confirm() returns false at once, so Move does nothing). Every other question in the app uses confirm2.
- **Checked by:** reading the code

### 98. Restore shows the wrong backup date for backups made between midnight and 5:30 am India time
- **Where:** Admin / Finance — `admin.js:372`
- **How it happens:** Download a backup at 02:00 on 21 Dec, then choose it in Restore.
- **Result:** The file stores the time in UTC and the first 10 characters are shown as the date: "records from 20 Dec 2026". Script: 2026-12-21T02:00+05:30 -> 2026-12-20. The file name uses the device date, so the two disagree; an admin may pick the wrong file.
- **Checked by:** running a test

### 99. Saving Stock settings throws away company settings typed but not yet saved on the Settings page
- **Where:** Admin / Finance — `admin.js:559`
- **How it happens:** Admin Panel -> Settings: type a new GSTIN or GST %, do not press Save settings. Click "Open stock settings" on the same page, change anything, Save.
- **Result:** The stock-settings save sets setDirty = false and redraws; the Settings form is then filled again from the saved values, so the typed GSTIN / GST % disappears without a word.
- **Checked by:** reading the code

### 100. Roles: double click on a "Quick add" role or on Save role (new role) makes the role twice
- **Where:** Admin / Finance — `admin.js:300`
- **How it happens:** Roles & rights -> click "+ Accountant" twice quickly, or double-click Save role on a new role.
- **Result:** No busy flag; each click makes a new id, and the same-name check reads the list before the first save has come back. Two roles with the same name appear; users can be given either one.
- **Checked by:** reading the code

### 101. Roles: Add / Edit / Delete ticks on the built-in "View only" role are accepted and saved, then dropped
- **Where:** Admin / Finance — `admin.js:324`
- **How it happens:** Roles & rights -> View only -> tick Add on Inward -> Save role.
- **Result:** The tick stays while editing and the toast says "Role saved", but rightsFor() removes a, e, d for id "viewer" every time, so the ticks are gone when the role is shown again and the user still cannot add. Nothing tells the admin that this role cannot be given entry rights.
- **Checked by:** reading the code

### 102. GST price limit 0 is accepted and saved, but the app then uses 2500
- **Where:** Admin / Finance — `admin.js:159`
- **How it happens:** Settings -> GST price limit per piece = 0 -> Save settings.
- **Result:** The check only refuses values below 0. gstOf() reads "+S.gstLim || 2500", so 0 means 2500: pieces up to ₹2,500 keep 5% GST while the settings page shows 0.
- **Checked by:** reading the code

### 103. Returns report keeps the dates of the day it was first opened: after midnight today's returns are missing
- **Where:** Returns — `returns.js:79`
- **How it happens:** Open Returns -> Reports, leave the app open overnight (installed app), open the report again next day.
- **Result:** RT.rf / RT.rt are set once ("if (!RT.rt) RT.rt = td") and never moved. The report still ends yesterday (and after a month end still starts in the old month), so today's parcels and claims are not in the totals until the user changes the To date by hand.
- **Checked by:** reading the code

### 104. Changing a return from Damaged / Wrong back to Good leaves its claim on "To raise"
- **Where:** Returns — `returns.js:173`
- **How it happens:** A parcel was saved as Damaged by mistake. Edit -> Condition Good -> Save (claim box not touched).
- **Result:** A claim is added automatically when the condition goes from Good to not good, but not taken away the other way. The good parcel stays in "Claims to raise" and in the report's "Claims open".
- **Checked by:** reading the code

### 105. Store stock can go below 0: deleting an "Added" entry is not checked against later uses, and a back-dated use is checked only against today's total
- **Where:** Store — `store.js:117`
- **How it happens:** Add 10 tape rolls, use 8. Admin deletes the "Added 10" entry (✕). Or: stock was added today, record a use dated last week.
- **Result:** After the delete the item shows −8 in store (script: −8) although the code says store stock never goes below 0. For the back-dated use the History balance column is negative for the days before the stock came.
- **Checked by:** running a test

### 106. Store "Used this month" and "Used (30 days)" use the device clock while movements are dated by the server
- **Where:** Store — `store.js:18`
- **How it happens:** Phone with a wrong date (for example last month, or next month). Open Store.
- **Result:** m0 = today().slice(0, 7) and ymd(new Date(Date.now() - 30 days)) come from the device; movement dates are saved with srvToday(). On a wrong-date device "Used this month" shows ₹0 or another month's value and the 30-day use column is off.
- **Checked by:** reading the code

### 107. Store "By" column: the branch that should show "Admin" for the dev admin can never run
- **Where:** Store — `store.js:124`
- **How it happens:** A store movement saved by the local dev admin (by = "op:dev", no saved name).
- **Result:** The first test /^op:/ already matches "op:dev" and looks it up in the user list, so the result is "—"; the later b === "op:dev" ? "Admin" is dead code.
- **Checked by:** reading the code

### 108. Phone pop-up notifications never show on Android Chrome although Settings says "Browser pop-ups are on" **(not sure)**
- **Where:** Search / shortcuts — `extras.js:184`
- **How it happens:** Android phone, allow notifications in Settings -> Notifications, put the app in the background, another user makes an entry.
- **Result:** new Notification(...) throws on Android Chrome (pages must use the service worker's showNotification); the error is swallowed by try / catch, so no pop-up and no test message ever appears while the settings box says pop-ups are on.
- **Checked by:** reading the code

### 109. Inline validation leaves Save disabled and the red message showing after the wrong value was fixed or removed by the app
- **Where:** Search / shortcuts — `extras.js:323`
- **How it happens:** Store -> + Add stock: type rate -5 (Save goes grey, "Must be 0 or more"), then pick another item in the Item box (the app fills the rate itself). Or in an entry, type a wrong quantity on a line and then delete that line.
- **Result:** The check runs only on input / change events of <input> elements. A value set by code, or a field removed from the form, is never checked again, so Save stays disabled with a stale error until the user types in some field again.
- **Checked by:** reading the code

### 110. Alt+E on a screen whose export returns nothing (Returns: Scan, Claims, Reports) throws instead of doing nothing
- **Where:** Search / shortcuts — `extras.js:135`
- **How it happens:** Open Returns (Today · scan) and press Alt+E.
- **Result:** EXPORTS.returns() returns null unless the "All returns" part is open; doPdf(null) reads x.title and throws (unhandled promise error). The click path checks "if (x)", the keyboard path does not. The user sees nothing happen.
- **Checked by:** reading the code

### 111. Closing the camera window while the camera is still starting leaves the camera running, and it keeps adding scanned codes **(not sure)**
- **Where:** Phone — `mobile.js:31`
- **How it happens:** Quick Scan -> camera button, then tap Done / back within the first second or while the permission question is open.
- **Result:** closeCam sets CAM.inst = null and stop() fails because scanning has not started; when start() then finishes nobody stops it. The camera light stays on and camHit keeps calling the callback, so codes in view are added to the scan list with the window closed.
- **Checked by:** reading the code
