# EON ERP — second list: 59 more code bugs

These are in addition to the 111 in BUGS-CURRENT.md (none repeats). Found on 21 Dec 2026 with four different lenses: permissions, stock and money maths, screen / CSS / language, whole user flows.

- High: 4 · Medium: 24 · Low: 31
- 30 proven by running the code; the rest by reading the code path. 2 marked **(not sure)**.

## HIGH

### 112. Buy price of each old-stock piece is sent to staff who may not see prices, inside the piece-ID records (tags)
- **Where:** Server — `[[path]].js:195`
- **How it happens:** Admin (or staff with 'see prices') runs Aging > Give IDs to old stock. Any user whose role has 'See buy price' switched off then opens the app.
- **Result:** Each 'tags' record holds lines[].r = buy price per piece (aging.js:187). 'tags' is not in ADMIN_ONLY, so /api/sync and /api/doc/tags/ID send it to every signed-in user, also view-only. The screen hides it (seeMoney) but the prices are in the browser data and device copy.
- **Checked by:** running a test

### 113. A sold piece that comes back (good sales return) is costed at the last buy rate, not at the cost booked when it was sold, so a sale plus its full return leaves a profit and (FIFO) a higher stock value
- **Where:** Common — `core.js:180`
- **How it happens:** Valuation FIFO or Weighted average. Buy 5 @100, later 5 @150, dispatch 1 @300, then a Good sales return of that piece.
- **Result:** Sale booked cost 100 (FIFO) / 125 (average); the return takes cost 150 back. Reports, Dashboard and Finance show gross profit +50 (FIFO) / +25 (average) for a net sale of 0. In FIFO the returned piece becomes a new layer at 150, so stock value is 1300 instead of 1250. Ran: t1.js prints 'fifo ... value 0 cost -50 profit 50 stockval 1300'.
- **Checked by:** running a test

### 114. A return scanned by SKU code (no piece ID) is saved as a sales return at rate 0: sales value is not reduced and Reports / Dashboard gross profit goes UP by the piece's cost
- **Where:** Returns — `returns.js:31`
- **How it happens:** Returns → Scan: type AWB, scan the SKU barcode (not a piece label), condition Good, add to stock.
- **Result:** rtItem() gives a rate only for a piece ID (rate: +p.sale); for a SKU it has no rate, so the sret line is saved with rate 0. salesOf then does value -= 0 and cost -= cost. Ran t3.js: sale 300 with cost 100 = profit 200; after the return: value still 300, profit 300, net units 0.
- **Checked by:** running a test

### 115. Messages (toast) are hidden behind any open window, so scan and save messages inside the entry window are not seen
- **Where:** Screen (CSS) — `app.css:96`
- **How it happens:** Open New inward / dispatch (or any window that reaches the bottom of the screen) and do something that shows a toast: scan an unknown SKU, a piece already sold, "Style code not found", "Could not read this file".
- **Result:** The toast is a normal page element (z-index 30); a <dialog> opened with showModal() is in the browser top layer, above every z-index. The message is drawn under the window (or dimmed under its backdrop) and disappears after 3.8 s unseen. Test: with eDlg open, the element at the toast centre is the dialog footer, not the toast.
- **Checked by:** running a test

## MEDIUM

### 116. Facility limit is not applied to reading: the server sends staff limited to some facilities every entry, piece and return of all facilities
- **Where:** Server — `[[path]].js:219`
- **How it happens:** Staff user with facs = ['A'] signs in; /api/sync?since=0 (and every later sync, and /api/doc/txns/ID).
- **Result:** sync() filters only by collection (canRead); u.facs is used only in rightsClash for writes. All challans, piece IDs and stock of other facilities reach the browser, so every screen that forgets its own myFacs filter shows them, and they are readable in the device copy.
- **Checked by:** running a test

### 117. Finance screen for a role with the Finance right but without 'see prices' shows wrong money: purchases 0, payable 0 or negative, gross profit = full sales value
- **Where:** Admin / Finance — `admin.js:385`
- **How it happens:** Role with Finance: view ticked and 'See buy price...' not ticked (e.g. an accounts clerk). User opens Finance.
- **Result:** The server sends 'pay' (finance:v) but not txnprice / costs (need money). VIEWS.finance has no seeMoney check: lineRates gives 0 for every inward, so 'Payable to vendors' and each vendor row show purchases 0 and payments as advance, 'Vendor purchases this month' is 0 and 'Gross profit' equals sales. Wrong figures, not a dash.
- **Checked by:** reading the code

### 118. With approval on, staff can change the sale rate, customer / vendor, reference and note of an approved challan and it stays approved
- **Where:** Server — `[[path]].js:514`
- **How it happens:** Settings: approval on. Staff with Edit right opens an approved dispatch, changes only the rate (or party), saves.
- **Result:** 'Needs approval again' is decided by ch = lines (item, size, facility, qty) or date changed. Rate and party are not part of it, so status stays 'ok' and the admin never sees the change. The client does the same (entry.js:225-226). Same change detector as the known lock-date bug, here it defeats approval.
- **Checked by:** running a test

### 119. Bulk import is offered to anyone with Products: Add, but the server refuses the whole batch when the file has opening stock (needs Inward: Add) or updates existing products (needs Products: Edit)
- **Where:** Stock screens — `views.js:707`
- **How it happens:** Role with catalog 'va' and no Inward add (or no catalog edit). User runs Bulk import / Unicommerce import with an Opening stock column, or with 'update existing' ticked.
- **Result:** The import builds products + an 'in' challan in one request; the server answers 403 'Not allowed: in (add)' or 'Not allowed: catalog (edit)' and nothing of that part of up to 40 products is saved. No check before the import starts; the buttons carry only data-r="catalog:a".
- **Checked by:** running a test

### 120. GST tax invoice decides CGST+SGST or IGST from the company state, the GST summary report from the dispatching facility's state: the same dispatch is IGST on the invoice and CGST+SGST in the report
- **Where:** Entry form — `entry.js:380`
- **How it happens:** Company state Gujarat; a facility (e.g. marketplace warehouse) with state Maharashtra in Stock settings; dispatch from it to a Maharashtra customer (customer state filled).
- **Result:** Invoice PDF: IGST 47.57. Reports → GST summary by HSN: CGST 23.79 + SGST 23.79, IGST 0 for the same challan (ran t4.js). The invoice also prints the company GSTIN, not the facility's. The filed figures and the invoice disagree.
- **Checked by:** running a test

### 121. After an inward with 'Other charges', the next inward / purchase return / purchase order of that SKU pre-fills the landed rate (rate + freight share, with long decimals) as the buy rate
- **Where:** Entry form — `entry.js:99`
- **How it happens:** Inward 10 pcs @100 with Other charges 100 (or 3 pcs @100 + 100 → 133.33333333333334). Then add another inward of the same SKU, use Quick Scan → Inward, or 'Create purchase order from suggestions'.
- **Result:** V.last holds the landed rate (ran t3.js: 110.00000000000001 while the catalog buy price is 100). defaults() and the re-order PO put it in the rate box. Quick Scan inward saves it silently, and saveEntry then writes it to the product's buy price, so freight is baked into the buy rate and added again if charges are typed again. In the dialog a value like 133.33333333333334 fails the box's step=0.01 check, so the browser refuses Save until the rate is retyped.
- **Checked by:** running a test

### 122. Stock Overview boxes (Total stock, Stock value, Low / Out) leave out archived products that still hold stock, while Dashboard 'Stock value now' and the reports count them
- **Where:** Common — `core.js:578`
- **How it happens:** Archive a product that still has stock (Products → Archive; nothing stops it).
- **Result:** Overview KPI: 0 units, value 0; Dashboard / Facility-wise stock: 5 units, ₹500 (ran t3.js). With 'Show archived' ticked the table and its Value footer include the product but the boxes above still do not.
- **Checked by:** running a test

### 123. 'Weighted average' cost is the average of every purchase ever made, not of the stock on hand: after old stock is sold out and the price changes, stock value and cost of sales are wrong
- **Where:** Common — `core.js:189`
- **How it happens:** Valuation = Weighted average. Buy 10 @100, sell all 10, buy 10 @200, sell 1.
- **Result:** Unit cost shows 150: the 9 pieces left are valued 1350 instead of 1800 and the sale is costed 150 instead of 200 (ran t5.js). wsum / wq only ever grow; dispatches, purchase returns and damage never take quantity or value out of the average.
- **Checked by:** running a test

### 124. "Select all" tick box in Stock Overview and Products can never un-select: it is always drawn un-ticked
- **Where:** Stock screens — `views.js:62`
- **How it happens:** Stock Overview or Products: tick the box in the table header, then click it again to un-select.
- **Result:** table() rebuilds the header on every draw with a plain un-ticked box, so after "select all" the box looks empty although every row is ticked, and a second click reads checked = true again and selects all again. Rows can only be cleared with the Clear button.
- **Checked by:** reading the code

### 125. Hindi / Gujarati on a phone: the column names inside every table card stay in English
- **Where:** Common — `core.js:480`
- **How it happens:** Choose हिंदी or ગુજરાતી and open any list on a phone-width screen (tables are shown as cards).
- **Result:** On phones each cell gets its column name from the data-l attribute through CSS content:attr(data-l). The translator only changes text nodes and placeholder / title / aria-label, so "AVAILABLE STOCK", "FACILITY", "PARTY" … stay English while the rest of the screen is translated. Test: data-l is unchanged after i18n.js ran.
- **Checked by:** running a test

### 126. Hindi / Gujarati: the shop's own names are translated when they are the same as a screen word (facility "Main" → "मुख्य", vendor "Cash" → "नकद", size "D" → "दिन", brand "SUN" → "रवि")
- **Where:** Language — `i18n.js:1585`
- **How it happens:** Language हिंदी / ગુજરાતી, and a facility, party, brand, group or size whose whole name equals a phrase in the list (Main, Store, Other, Cash, New, Free, Default, Sale, D, May, Sun, Sat …), shown anywhere outside the few skipped classes (.mono, .ch-sku, .ch-size) – facility chips, drop-down options, report cells.
- **Result:** The translator matches any text node, without regard to case, against the phrase list and the month / day names; it cannot tell data from labels. The name on screen then differs from the name saved, printed and typed (the option value is kept, only the text changes). One-letter texts are also looked at, so a size "D" is shown as "दिन" (days).
- **Checked by:** running a test

### 127. Browser tab title is broken in Hindi / Gujarati: all vowel signs are removed ("डैशबोर्ड" becomes "डशबरड")
- **Where:** Common — `core.js:557`
- **How it happens:** Choose हिंदी or ગુજરાતી and open Dashboard, Orders, Reports, Store, Returns, Finance (any screen whose title comes from the menu word).
- **Result:** clean() keeps only letters (\p{L}) and digits; Devanagari / Gujarati vowel signs and the virama are marks (\p{M}), so they are stripped. The tab, the task switcher and the browser history show unreadable words. Seen in a run: title "डशबरड · Elite Edition ERP".
- **Checked by:** running a test

### 128. The Hindi / Gujarati text file is removed from the offline store each time the app opens online, so offline the app can fall back to English **(not sure)**
- **Where:** Offline / install — `sw.js:14`
- **How it happens:** Language हिंदी / ગુજરાતી, app installed / opened several times online, then opened without a connection.
- **Result:** js/i18n.js?v=… is added by script (extras.js loadI18n), it is not in index.html. keepShell() deletes every saved "?v=" file that is not listed in the page HTML, so the copy the worker saved on first use is deleted after each successful page check. When it was served from the store on that open it is not saved again; the next offline open cannot load it and the screen stays English (only the menu words from the small built-in list change). Whether the file is there at a given moment depends on timing.
- **Checked by:** reading the code

### 129. Sign-in screen in dark mode: the company name heading is near-white on a white card (cannot be read)
- **Where:** Sync / saving — `cf-shim.js:21`
- **How it happens:** Phone or PC in dark mode (or Dark chosen in the app), signed out: the name + PIN screen. Same for the "Try again" wall heading.
- **Result:** The sign-in card has a hard-coded white background, but its <h2> has no colour and takes the page ink colour, which is #e6ebf5 in dark mode. Measured contrast 1.2 : 1. The labels are fine because they carry their own colour.
- **Checked by:** running a test

### 130. Roles & rights: the cursor jumps out of "Role name" / "What is it for" while typing whenever any data arrives from another user
- **Where:** Admin / Finance — `admin.js:287`
- **How it happens:** Super Admin types a role name in Admin → Roles & rights while somebody else saves anything (each save also writes the activity log).
- **Result:** Every data change runs refresh() → renderTab() → drawRoles(), which rebuilds the whole editor with innerHTML. The text is put back from the draft, but the input is a new element: focus and cursor are lost and the next keys go nowhere. A red message in #rlErr is wiped the same way.
- **Checked by:** reading the code

### 131. When the sign-in ends while a window is open, the sign-in form appears behind that window and cannot be typed in
- **Where:** Sync / saving — `cf-shim.js:104`
- **How it happens:** Session runs out, the admin presses "Sign out everywhere" or resets the PIN, while this user has any window open (new challan, product, confirm question). The next sync gets 401.
- **Result:** signedOut() draws the sign-in screen as a normal element (z-index 99999) and does not close open dialogs (idleSignOut() does). A dialog opened with showModal() stays above it and makes everything else inert: the Name / PIN boxes take no focus or clicks. The user sees the old window (Save fails) and must close it first. Test: with a modal open, focus() on #cfName does not move focus and the dialog is the top element.
- **Checked by:** running a test

### 132. Aging → Settings: numbers typed but not yet saved are wiped (and the cursor is lost) whenever any data arrives from another user
- **Where:** Aging — `aging.js:108`
- **How it happens:** Admin opens Aging → Settings, changes interest %, the day bands or the piece-ID start, and before pressing Save somebody saves anything (or the 8-second sync brings a change).
- **Result:** refresh() → VIEWS.aging() → agSet() rebuilds the whole form with innerHTML from the saved settings; nothing typed is kept. The admin sees the old values again and may save them without noticing.
- **Checked by:** reading the code

### 133. Hindi / Gujarati: the Returns screen is almost all English (its words are not in the translation list)
- **Where:** Language — `i18n.js:12`
- **How it happens:** Choose हिंदी or ગુજરાતી and open Returns (scan, All returns, Claims, Reports) or edit a return.
- **Result:** returns.js (17 Dec) is newer than the phrase list in i18n.js (11 Dec). Of 40 Returns texts tried through the real translator, 28 come back unchanged in both languages: "Scan a return parcel", "AWB / tracking number", "Return type", "Stock goes to", "Save return", "Returns today", "Back in stock today", "Claims to raise", "Claims waiting", "Claims paid", "Returns by channel", "All returns", "Claims", "Return parcel", "Raise claim", "Not matched", "Panel shows", "Scanned", "Matched", "Ticket ID", "To raise", "Waiting" … Words that are in the list (Channel, Condition, Damaged) do change, so the screen is a mix of two languages. Also missing: Store "Add stock to store (bought)", "All places"; Aging "Give IDs to old stock"; entry "Scan mode"; "Set up"; the Go-live notes; label size choices.
- **Checked by:** running a test

### 134. Camera scanning: holding the phone on one barcode adds another piece every 1.6 seconds
- **Where:** Phone — `mobile.js:9`
- **How it happens:** Quick Scan or an entry → 📷 camera, continuous mode; keep the camera on the same SKU barcode for a few seconds (normal while reading the screen).
- **Result:** The scanner library reports the code on every frame. The same code is ignored only for 1.6 s after it was last accepted; the time is not moved forward while the code stays in view, so it is accepted again at 1.6 s, 3.2 s … Each time adds +1 piece (for a piece-ID label it gives an "already scanned" error buzz each time). The quantity on the dispatch / inward goes up without a new scan.
- **Checked by:** reading the code

### 135. Saving an Edit of a challan or order that someone else deleted in the meantime brings it back without any warning
- **Where:** Entry form — `entry.js:176`
- **How it happens:** User A opens Edit on a challan (or sales/purchase order). An admin deletes it on another device. A presses Save.
- **Result:** saveEntry finds no old record and treats the save as a NEW entry with the same id: the deleted challan comes back with its stock effect (and a deleted order comes back as 'open'), entered under A's name. No conflict message, because no base time is sent for a record that is gone.
- **Checked by:** reading the code

### 136. Camera scan adds the same SKU again and again: once every 1.6 seconds while the phone stays on a label, and many times a second when two labels are in view
- **Where:** Phone — `mobile.js:9`
- **How it happens:** Quick Scan / entry / physical count with the camera. Hold the phone on one SKU barcode for a few seconds, or point it at a sheet or shelf where two barcodes are visible.
- **Result:** Only the last code is remembered, and only for 1.6 s. One label held 5 s gives 4 pieces; two labels read in turn give about 12 pieces a second. Dispatch / inward / count quantities are too high.
- **Checked by:** running a test

### 137. Orders that are fully dispatched or received stay 'Open' and are shown as late / overdue after the due date
- **Where:** Stock screens — `views.js:259`
- **How it happens:** Sales order of 10 pcs, all 10 dispatched against it before the due date. Nobody presses 'Close order'. The due date passes.
- **Result:** Nothing ever closes an order by itself, and 'late' only looks at status and due date, not at the pending quantity. The order shows 'late' in the list, is counted in OVERDUE and OPEN ORDERS, and the bell says 'N sales orders are overdue' (extras.js:71, PO: line 72) although nothing is pending.
- **Checked by:** reading the code

### 138. Quick Scan save fails with 'Change the number and save again' when two devices save at about the same time, and Quick Scan has no number box
- **Where:** Search / shortcuts / Quick Scan — `extras.js:118`
- **How it happens:** Two people use Quick Scan dispatch. B saves; within the next seconds (before A's device has pulled, 8 to 30 s) A presses Save.
- **Result:** Both devices work out the same next number (DISP-ddmmyy-NN) from their own copy. The server refuses A's save as duplicate_no; the message tells A to change the number, which cannot be done on this screen. A has to wait and press Save again. Same for physical count (views.js:248) and return scan (returns.js:37).
- **Checked by:** reading the code

### 139. An inward entry that is still waiting for approval (or is later rejected) already changes the product's buy price
- **Where:** Entry form — `entry.js:237`
- **How it happens:** Approval is on. Staff with the 'see prices' right saves an inward with a buy rate (wrong rate, e.g. 9999). Admin rejects it.
- **Result:** The 'costs' record of the product is written in the same save, whatever the status. After the rejection the product keeps the rejected buy price: Catalog buy price, margin, new-entry default rate and stock value (when no posted inward has a rate) use it.
- **Checked by:** reading the code

## LOW

### 140. An ordinary Admin sees Pause, Reset PIN, Sign out everywhere and Remove on other Admin / Super Admin rows; the server always refuses them
- **Where:** Admin / Finance — `admin.js:110`
- **How it happens:** Signed in as Admin (a Super Admin exists). Admin Panel > Users & PIN, click Active/Paused, Reset PIN, Sign out everywhere or Remove on another Admin or the Super Admin.
- **Result:** Only the role box is locked for non-super (roleSel). The other buttons are drawn for every row; the save comes back 403 'Only a Super Admin can change an Admin'. For Reset PIN the admin types the new PIN twice first.
- **Checked by:** running a test

### 141. Store rates and return claim amounts are sent to users who may not see money
- **Where:** Server — `[[path]].js:195`
- **How it happens:** Any user without 'see prices' (also view-only) signs in.
- **Result:** store.rate, storemv.rate and returns.amt are hidden on screen by seeMoney (store.js:22,35,52,66; returns.js:50,125,165) but the collections are sent whole to everyone, so the amounts are in the browser data.
- **Checked by:** running a test

### 142. Vendor bill photos can be read by every signed-in user, also view-only and users without 'see prices' **(not sure)**
- **Where:** Server — `[[path]].js:233`
- **How it happens:** User without the money right opens an inward challan that has a bill photo (or asks /api/doc/att/ID for any challan id).
- **Result:** The challan view hides rates and value for this user but loads and shows the bill photo, which carries the vendor's prices. getDoc only checks canRead(col) and 'att' is open to all; there is no check of the challan type right either.
- **Checked by:** running a test

### 143. Staff with only the Edit right can bring a cancelled or rejected challan back to live (approval off)
- **Where:** Server — `[[path]].js:312`
- **How it happens:** Admin rejects or cancels a challan. Approval is off (or switched off later). Staff with Edit but no Delete/cancel right saves that challan with status 'ok' (the app hides Edit on cancelled challans, a direct request does it).
- **Result:** Cancelling needs the 'd' right, un-cancelling needs only 'e', and only pending->ok is reserved for admins. The stock of the rejected challan is posted again without any admin.
- **Checked by:** running a test

### 144. Any staff user can use up GST invoice numbers and piece IDs, whatever their rights
- **Where:** Server — `[[path]].js:717`
- **How it happens:** A user whose role has any add/edit right at all (e.g. only Sales orders) posts /api/serial {n:10, k:'inv-2026'}.
- **Result:** The counter check is canWrite(u,'txns'), which is true for every staff-level user and does not look at the Outward or Aging right. Each call skips up to 10 invoice numbers (gaps in the GST series) or 5000 piece IDs.
- **Checked by:** running a test

### 145. 'Create purchase order from suggestions' is shown to users who may not add purchase orders
- **Where:** Reports / Dashboard — `reports.js:252`
- **How it happens:** Default Staff role (no Purchase orders right) opens Reports > Re-order suggestions and clicks the button.
- **Result:** The button depends only on canWrite. The click runs the report again and then openEntry('po') answers 'You do not have permission to add this.'
- **Checked by:** reading the code

### 146. Product 'Copy' button follows the Edit right, but copying makes a new product and needs the Add right
- **Where:** Stock screens — `views.js:374`
- **How it happens:** Role with Products: view + edit, no add: click Copy on a product. Or role with view + add, no edit: there is no Copy button at all.
- **Result:** Copy is drawn with canS('catalog','e') (table row and photo card, views.js:306). openProduct(null, from) then checks canS('catalog','a') and only shows 'You do not have permission for this.' Users who may add products cannot copy one.
- **Checked by:** reading the code

### 147. GST tax invoice: taxable + CGST + SGST of a line does not add up to the line total (1 paisa out), because each half of the tax is rounded on its own
- **Where:** Entry form — `entry.js:384`
- **How it happens:** Rates include GST, same-state sale, 1 piece at 999 (5%).
- **Result:** Line prints Taxable 951.43, CGST 23.79, SGST 23.79, Total 999.00; the parts add to 999.01 (ran t4.js). Tax 47.571 / 2 = 23.7857 rounds up twice. The same happens in the totals row.
- **Checked by:** running a test

### 148. SKU change puts the moved cost layers behind the new SKU's own layers although they are older, so FIFO cost of later sales is taken from the wrong purchase
- **Where:** Common — `core.js:176`
- **How it happens:** Valuation FIFO. Old style bought 1 Jan @100, new style bought 1 Feb @200, SKU change old → new on 1 Mar, then dispatch 1 of the new SKU.
- **Result:** The dispatch is costed 200 (the Feb layer) while the oldest piece, the one the piece-ID logic sends first, cost 100 (ran t2.js: layers [{Feb,200},{Jan,100}], cogs t4 = 200). Profit of that sale is 100 too low and stock value 100 too low until the layers are used up.
- **Checked by:** running a test

### 149. Store 'Used this month' values a use by the purchase entered before it (entry time), not the purchase dated on or before the use, as the comment and the card say
- **Where:** Store — `store.js:6`
- **How it happens:** Enter a use today; later enter the (cheaper or dearer) purchase bill back-dated to before the use. Or back-date a use to last week after a new purchase was entered today.
- **Result:** The first use is valued at the older rate (the back-dated purchase is ignored because its 'at' is later); the back-dated use is valued at today's new rate. 'Used this month' ₹ is wrong.
- **Checked by:** reading the code

### 150. PDF downloads print money without fixed paise: 23.50 shows as 23.5 and 999.00 as 999 (GST tax invoice, challans, report PDFs), while the screen shows two decimals
- **Where:** Stock screens — `views.js:795`
- **How it happens:** Make a GST tax invoice (or any report PDF) where an amount ends in 0 paise or .x0.
- **Result:** Every number cell goes through NF0 (Intl.NumberFormat('en-IN') with no fixed decimals): CGST 23.5, Taxable 951.43, Total 999 in the same row of a tax invoice; column figures do not line up as rupees.paise. Checked: NF0.format(23.5) = '23.5'.
- **Checked by:** running a test

### 151. Browser tab title does not change when moving between Admin sub-pages (and not when the language is changed)
- **Where:** Admin / Finance — `admin.js:139`
- **How it happens:** Admin Panel → click Settings, Roles & rights, Activity log … ; or change the language on any screen.
- **Result:** admGo() changes the address with history.replaceState, which fires no hashchange, and never calls setTitle(); the title keeps the page that was opened first ("Users & PIN · Admin" while Settings is shown). Reports does call setTitle() after the same kind of change. applyLang() also does not call setTitle(), so the title stays in the old language until the next navigation.
- **Checked by:** reading the code

### 152. If the Hindi / Gujarati text file fails to load once, it is never tried again until the page is reloaded
- **Where:** Search / shortcuts / Quick Scan — `extras.js:19`
- **How it happens:** Choose हिंदी / ગુજરાતી (or open the app with it chosen) while the connection drops for a moment.
- **Result:** The failed <script id="i18nJs"> stays in the page; loadI18n() returns at once when that element exists, and there is no onerror. Changing the language again does nothing; the screen stays English with no message.
- **Checked by:** reading the code

### 153. Pressing Esc three times in a new entry closes it without asking; the typed lines are lost
- **Where:** Entry form — `entry.js:118`
- **How it happens:** New challan with lines typed: Esc (question "Close without saving?" appears), Esc (question closes = No), Esc again without clicking or typing in between.
- **Result:** Chrome lets a page stop the Esc-close of a dialog only once without a new click or key; on the next Esc the cancel event's preventDefault() is ignored. The entry window closes, the lines are gone, and the question appears afterwards over the empty page. Reproduced with the same cancel / confirm2 code in Chromium 158.
- **Checked by:** running a test

### 154. Store screen shows dates as 2026-12-21 while every other screen shows 21 Dec 2026
- **Where:** Store — `store.js:37`
- **How it happens:** Open Store: "Last bought" column, the movements list, item History and the delete question.
- **Result:** The saved text is printed as it is, without fD(). In Hindi / Gujarati these dates are also not translated like the others.
- **Checked by:** reading the code

### 155. Returns → Reports: a number being typed in "Panel shows" (and a date being typed in From / To) is lost when the screen redraws
- **Where:** Returns — `returns.js:207`
- **How it happens:** Returns → Reports, type a count in a Panel check box; before leaving the box a sync change arrives (any save by anyone).
- **Result:** The typed value is stored only on the change event (when the box is left). rtRepPane() rebuilds the whole pane with innerHTML on every refresh, with the stored value, so the half-typed number disappears and the box loses focus.
- **Checked by:** reading the code

### 156. Returns scan on a PC: every redraw moves the cursor back to the AWB box, away from the drop-down or box the user is in
- **Where:** Returns — `returns.js:72`
- **How it happens:** Returns → Today · scan on a PC; the user is choosing Channel / Return type / Condition / "Stock goes to" with the keyboard when a sync change arrives.
- **Result:** The scan pane is rebuilt on each refresh; afterwards focus is forced to the AWB box unless it was in the piece box. An open drop-down closes and the next keys or a scan go into AWB.
- **Checked by:** reading the code

### 157. Returns → Reports: a From date after the To date gives an empty report with no message
- **Where:** Returns — `returns.js:206`
- **How it happens:** Returns → Reports, set From later than To.
- **Result:** Other screens swap the dates and say so (fixSwap) or show "The From date is after the To date"; here the filter r.date >= RT.rf && r.date <= RT.rt just matches nothing and the table says "No returns in these dates."
- **Checked by:** reading the code

### 158. Print page used for Hindi / Gujarati reports: the Total row is printed at the bottom of every page, and the column headings print very faint
- **Where:** Stock screens — `views.js:784`
- **How it happens:** Export a list or report that has any Hindi / Gujarati text as PDF (the app opens the print page instead), more than one page long, normal print settings.
- **Result:** The total is a <tfoot>, which the browser repeats on each printed page (the jsPDF path prints it once: showFoot lastPage). The headings are white text on a coloured background; with "Background graphics" off (the default) the background is not printed and the text comes out pale grey. No print-color-adjust is set. Test: 150 rows → 6 pages, total row found 6 times.
- **Checked by:** running a test

### 159. Sign-in screen, "New version ready" bar and install bar are always English, whatever language was chosen
- **Where:** Sync / saving — `cf-shim.js:26`
- **How it happens:** Language हिंदी / ગુજરાતી saved on the device; sign out, or get the update / install bar.
- **Result:** These texts are built in cf-shim.js before i18n.js is loaded, and "Wrong name or PIN.", "Signing in…", "Try again", "New version ready", "Refresh" are not in the phrase list (the translator returns them unchanged). The boot text "Loading…" is CSS content and cannot be translated either.
- **Checked by:** running a test

### 160. Dashboard "AI insights" text stays on screen after the period is changed, so it describes another period
- **Where:** Reports / Dashboard — `reports.js:131`
- **How it happens:** Dashboard: press Get insights, then change the period (or dates).
- **Result:** The card says "advice … for this period", but #dbAi is only written by the button; VIEWS.dashboard never clears it when dbPer / dbFrom / dbTo change. The old advice stays beside the new numbers.
- **Checked by:** reading the code

### 161. Label window in dark mode: the "Preview…" and "Could not load the barcode tool" texts are light on a light box
- **Where:** Screen (CSS) — `app.css:485`
- **How it happens:** Dark mode, open Print labels: while the preview loads, or when the barcode tool cannot load.
- **Result:** The preview box has a fixed light background (#f1f5f9) but the message uses the dark-mode text colours (.note = #93a0b8, .neg = #f87171; plain text #e6ebf5 measured 1.09 : 1). The error message is hard to read.
- **Checked by:** running a test

### 162. Sync: when a long catch-up (more than 2000 changes) breaks between two pages, the first page's changes are stored but never shown
- **Where:** Sync / saving — `cf-shim.js:159`
- **How it happens:** Device opens from its saved copy (or was asleep) with more than 2000 changes waiting, e.g. after a bulk upload or merge on another device. The first /sync page arrives, the second fails (weak network).
- **Result:** Page 1 is already written into the data and the change number moved on, but the list of changed collections is local to that pull and is thrown away on the error. The next pull starts after page 1, so those collections are not re-drawn until something else changes in them: screens show old records while saves from them carry the new time stamps (no conflict warning).
- **Checked by:** reading the code

### 163. A size's rack that was cleared with 'Set rack' comes back to the product's default rack after any edit of the product
- **Where:** Stock screens — `views.js:513`
- **How it happens:** Product has default rack R1. In the catalog, press the rack of size M, empty the box, save (M now shows no rack). Later open Edit product and save anything (e.g. a price).
- **Result:** The rack window stores the cleared size as binS[M] = ''. The product form only keeps racks that are not empty, so the marker is dropped and size M shows and prints rack R1 again.
- **Checked by:** reading the code

### 164. New product with opening stock: if the opening stock save is refused or the network drops, the product is saved but the form shows an error, and saving again says the code is already used
- **Where:** Stock screens — `views.js:533`
- **How it happens:** Add a product with opening stock as a user whose role may add products but not inward (or lose the connection after the product is saved).
- **Result:** saveEntry throws (permission / network), so the catch shows the error and the dialog stays open although the product exists. Pressing Save again gives 'This item code is already used by another product'. Reopened in Edit, the sizes no longer offer an opening stock box.
- **Checked by:** reading the code

### 165. Edit product: if another user deleted the product while the window was open, Save does nothing and shows no message
- **Where:** Stock screens — `views.js:510`
- **How it happens:** User A opens Edit product. User B deletes that product (or merges it into another). A presses Save.
- **Result:** D.products[pid] is undefined, so reading .sizes throws inside the submit handler before the try block. The error is not shown; the button looks dead.
- **Checked by:** reading the code

### 166. Quick Scan: when a scanned product is deleted (or its size removed, or it is merged) by someone else, the list stops redrawing and Save says 'Check the connection'
- **Where:** Search / shortcuts / Quick Scan — `extras.js:96`
- **How it happens:** Scan some pieces in Quick Scan. Before saving, another user deletes or merges one of those products.
- **Result:** The list draw reads p.name of a missing product and throws (renderTab swallows it, the screen keeps the old list). Save calls defaults(x, undefined), throws, and shows 'Could not save. Check the connection and try again.' The user cannot see which line is wrong.
- **Checked by:** reading the code

### 167. Alt+N on the Transfers, Damage, Adjustment, Purchase return or SKU change screen opens a new Sales return
- **Where:** Search / shortcuts / Quick Scan — `extras.js:134`
- **How it happens:** Open Stock > Transfers (or Damage, Adjustments ...), press Alt+N.
- **Result:** The shortcut ignores which stock-operation screen is open and always opens the Sales return form; a user who types on without reading the title makes the wrong kind of entry.
- **Checked by:** reading the code

### 168. Adjustment challan: the total on the view and on the printed challan adds minus and plus lines together as if all were plus
- **Where:** Entry form — `entry.js:351`
- **How it happens:** Physical count or adjustment with lines -3 and +2. Open View or Print / PDF.
- **Result:** Lines show -3 and 2 but the total row prints 5 and the view says '5 pcs'; the list of stock operations shows the right net (-1).
- **Checked by:** reading the code

### 169. New entry: changing the date replaces a challan number the user has already typed
- **Where:** Search / shortcuts / Quick Scan — `extras.js:139`
- **How it happens:** New inward: type the vendor's challan number in the number box, then correct the date.
- **Result:** Every date change on a new entry writes the automatic number into the box again, so the typed number is lost without notice and the challan is saved under the automatic number.
- **Checked by:** reading the code

### 170. The bell tells staff 'N sales orders are overdue' even when their role may not open Orders
- **Where:** Search / shortcuts / Quick Scan — `extras.js:71`
- **How it happens:** Staff role without the Sales orders view right; an open sales order is past its due date.
- **Result:** Sales orders are sent to every staff device and the notice has no rights check, so the bell count and pop-up show it; clicking it goes to Orders, which sends the user back to another screen.
- **Checked by:** reading the code
