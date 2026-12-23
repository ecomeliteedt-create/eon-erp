# ERP Inventory: 100 Bugs (कोड पढ़कर मिले)

तारीख: 09-12-2026 · हर bug कोड में देखकर लिखा है (file और कारण साथ में)।
**गंभीरता:** 🔴 High (पैसा / stock / data गलत हो सकता है) · 🟠 Medium · 🟢 Low

सबसे ज़रूरी 15 bugs: **#1, #4, #18, #20, #21, #23, #35, #39, #46, #63, #67** और फिर **#3, #33, #48, #95**.

## ✅ Fix status (09-12-2026, live deploy हो गया)

**93 bugs पूरे fix**, 4 आंशिक, 2 जानबूझकर ऐसे ही रखे, 1 duplicate. Live: eon.eliteedition.in (version 1209a).

| स्थिति | Bugs |
|---|---|
| ✅ पूरा fix | बाकी सारे (1–100, नीचे वालों को छोड़कर) |
| 🟡 आंशिक | **#80** पुराना login form हटाकर सिर्फ sign-out रखा · **#87** Store में "Kept at" filter है, असली branch अलग करना multi-branch build में होगा · **#91** sync में paging नहीं, सिर्फ bill photos हटाए (data छोटा हुआ) · **#24** 200 से ज़्यादा records वाला merge एक से ज़्यादा request में जाता है |
| ⚪ जानबूझकर ऐसा ही | **#60** sales return से order दोबारा open नहीं होता (हिसाब सही रहता है) · **#96** idle sign-out security के लिए रखा है |
| ♻️ Duplicate | **#45** = #4 (server stock check से दोनों ठीक) |

**Test:** server API के 39 checks (38 pass; 1 में 400 की जगह 403 आता है, फिर भी गलत data refuse होता है) · सारे tabs और 26 reports admin और staff दोनों से खोले, कोई JS error नहीं।

**Deploy के बाद admin के करने वाले काम:**
1. Aging → "Remove duplicate IDs", फिर "Give IDs" चलाएँ, और जिन pieces के ID बदले उनके label दोबारा print करें (पुराने merge से बचे IDs)।
2. 115 duplicate products को Catalog → Merge से मिलाएँ।
3. Admin PIN बदलें (पुराना PIN chat में आ चुका है)।
4. Settings में नए options देखें: GST slab (₹2500 तक 5%), "buy price में GST शामिल", staff कितने दिन पुरानी entry कर सकता है।

---

## A. Security और permission (server)

| # | गंभीरता | Bug | असर |
|---|---|---|---|
| 1 | 🔴 | Server staff को हर उस collection में लिखने देता है जो admin list में नहीं है: store, storemv, att (bill photo), या कोई नया नाम (`functions/api/[[path]].js` canWrite) | Store item का "Delete सिर्फ admin" सिर्फ screen पर है। Staff API से store, bill photos वगैरह बदल या मिटा सकता है |
| 2 | 🟠 | Staff की "सिर्फ इस facility में काम" वाली रोक सिर्फ browser में है, server check नहीं करता | Staff दूसरी facility का challan भी save कर सकता है |
| 3 | 🟠 | Approval (pending) भी सिर्फ browser में है। Server staff का `status:'ok'` मान लेता है | Approval वाला नियम bypass हो सकता है |
| 4 | 🔴 | Server stock check नहीं करता। Stock check हर device अपनी copy पर करता है | 2 लोग एक साथ आखिरी piece dispatch करें तो stock minus में चला जाता है |
| 5 | 🟠 | Server challan का data check नहीं करता (qty minus, product नहीं है, बहुत बड़ी संख्या) | गलत data DB में जा सकता है |
| 6 | 🟠 | Last-write-wins: 2 लोग एक ही record edit करें तो बाद वाला पहले वाले को बिना बताए मिटा देता है | Product, order या settings के बदलाव चुपचाप खो जाते हैं |
| 7 | 🟠 | Challan no. unique है या नहीं, यह सिर्फ browser देखता है | 2 device पर एक ही challan no. बन सकता है |
| 8 | 🟢 | "Entered by" (by / op) browser भेजता है, server उसे सच मान लेता है | Entry किसने की, यह नाम बदला जा सकता है |
| 9 | 🟠 | Login lock नाम पर है: कोई भी किसी का नाम डालकर 5 बार गलत PIN दे तो वह user 10 मिनट के लिए बंद | किसी को जानबूझकर बार-बार login से रोका जा सकता है |
| 10 | 🟢 | PIN का hash सिर्फ एक बार SHA-256 है और PIN 4–8 अंक का है | DB कभी leak हो तो PIN तुरंत निकल जाएगा |
| 11 | 🟢 | Login cookie 30 दिन चलती है। Logout सिर्फ उसी browser से cookie हटाता है | Cookie चोरी हो जाए तो PIN बदले बिना बंद नहीं होगी |
| 12 | 🟢 | User को pause करने या PIN बदलने का असर दूसरे server instances पर 30 sec तक नहीं होता (cache) | Pause के तुरंत बाद भी कुछ sec काम चल सकता है |
| 13 | 🟠 | AI endpoint पर कोई limit नहीं, किसी भी staff के लिए। Photo का size भी check नहीं होता | Claude API का बिल बेकाबू हो सकता है |
| 14 | 🟢 | `/api/%E0` जैसा टूटा URL try के बाहर error फेंकता है | Server error page दिखता है |
| 15 | 🟢 | Server error पकड़ता है पर कहीं log नहीं करता | Live में गड़बड़ हो तो कारण पता नहीं चलता |
| 16 | 🟢 | Security headers (CSP, frame-ancestors) नहीं हैं | Clickjacking का खतरा |
| 17 | 🟢 | हर user सबके नाम, role और last sign-in time पढ़ सकता है | थोड़ी privacy कम |
| 18 | 🔴 | Staff की activity log में कभी नहीं जाती: `log` admin-only है और `logIt` error छुपा देता है | Activity log में सिर्फ admin के काम दिखते हैं, staff का delete / cancel / बदलाव नहीं |
| 19 | 🟢 | हर खुला device हर 3 sec D1 से पूछता है, कुछ न बदला हो तब भी | D1 का खर्च बढ़ता है |

## B. Products, merge और import

| # | गंभीरता | Bug | असर |
|---|---|---|---|
| 20 | 🔴 | Product edit करके save करने पर `alias` (merge किए गए पुराने codes) और `mergedFrom` मिट जाते हैं (`views.js` pForm) | Merge के बाद अगर kept product edit किया, तो पुराने SKU / labels scan होना बंद |
| 21 | 🔴 | Product save करते समय buy price (costs) भी हमेशा save होता है। जिस staff के पास "money" right नहीं, उसका server मना कर देता है | Product save हो जाता है फिर भी "permission नहीं" error दिखती है। Bulk import पहले product के बाद रुक जाता है |
| 22 | 🟠 | Item code बदलने पर पुराना code alias नहीं बनता | पुराने छपे labels और marketplace SKU scan नहीं होंगे |
| 23 | 🔴 | Duplicate merge challans को नए product पर ले जाता है, पर aging piece IDs (tags) को नहीं | Merged product के pieces अनाथ हो जाते हैं और "duplicate IDs" में गिने जाते हैं। **798 duplicate IDs का एक बड़ा कारण यही है** |
| 24 | 🟠 | Merge एक साथ (atomic) नहीं होता। बीच में net टूटे तो आधे challan move होते हैं और product delete नहीं होता | Data आधा-अधूरा रह जाता है |
| 25 | 🟢 | SKU delete करते समय सिर्फ stock देखा जाता है, open SO / PO नहीं | Order में "(deleted)" item आ जाता है |
| 26 | 🟢 | कुछ sizes हटाने पर उनका MRP, rack, marketplace SKU और buy price data बचा रहता है | बेकार data जमा होता है |
| 27 | 🟠 | Bulk import में "₹1,150" या "1,150" लिखा price 0 हो जाता है, बिना कोई warning | Price खाली import होता है |
| 28 | 🟢 | Bulk import में GST "5%" लिखो तो खाली हो जाता है | Default GST लग जाता है |
| 29 | 🟢 | Bulk import हर product के लिए अलग request भेजता है | 1000 products में कई मिनट लगते हैं |
| 30 | 🟠 | "Delete ALL data" piece IDs, bill photos, store और log नहीं मिटाता, और एक-एक करके मिटाता है | Wipe के बाद भी अनाथ piece IDs बचते हैं, और यह बहुत धीमा है |
| 31 | 🟢 | Photo-link bulk upload पूरा product पुरानी copy से दोबारा लिखता है | उसी समय किसी और का edit खो सकता है |
| 95 | 🟠 | एक ही item code वाले 2 products (115 duplicates) हों तो scan किसी भी एक पर चला जाता है | Stock गलत product में जा सकता है, इसलिए merge ज़रूरी है |

## C. Entry / challan

| # | गंभीरता | Bug | असर |
|---|---|---|---|
| 32 | 🟢 | Opening stock (product form से) lock date check नहीं करता और CH- वाले number इस्तेमाल करता है | Inward की numbering में गैप आ जाता है |
| 33 | 🟠 | Approved entry staff edit करे तो वह फिर से pending नहीं होती | Approval के बाद qty बदली जा सकती है |
| 34 | 🟠 | पुराना inward edit करने पर उसका rate product का **current** buy price बन जाता है | Buy price पीछे चला जाता है |
| 35 | 🔴 | Rates line number से save होते हैं। बिना money वाला staff inward की line हटाए या क्रम बदले तो rates गलत SKU पर चले जाते हैं | Stock value और profit गलत |
| 36 | 🟠 | बिना money वाला staff PO edit करे तो PO के **सारे rates मिट** जाते हैं | PO की value 0 |
| 37 | 🟢 | Challan no. में साल नहीं है (CH-0912-01) | हर साल वही numbers, confusion |
| 38 | 🟢 | Qty 5.7 लिखो तो चुपचाप 5 हो जाता है, "1e3" लिखो तो 1 | गलत qty |
| 39 | 🔴 | Physical count का "Post" button दबाने के बाद disable नहीं होता | Double click से adjustment 2 बार post होता है और stock दोगुना कम/ज़्यादा |
| 40 | 🟠 | Vendor payment Save भी double click पर 2 बार save होता है | Payment दोगुना दिखता है |
| 41 | 🟠 | Physical count सिर्फ पहले 400 SKU दिखाता है, "Show more" नहीं है | बाकी SKU गिनना मुश्किल |
| 42 | 🟢 | Approve करते समय lock date check नहीं होती | Lock वाले दिन की entry भी approve हो जाती है |
| 43 | 🟢 | Order close / cancel बिना confirm के हो जाता है | गलत click से order बंद |
| 44 | 🟢 | "Receive stock" पर permission न हो तब भी "fill" पुरानी entry पर चल जाता है | पुरानी entry में lines भर जाती हैं |
| 46 | 🔴 | Phone camera से entry के अंदर और physical count में scan करने पर piece-ID label (EE000123) "Not in catalog" बताता है (`mobile.js` eCam, cCam) | Piece label camera से scan नहीं होता, सिर्फ SKU barcode चलता है |
| 47 | 🟢 | Quick scan inward में sold piece ID नई inward मान ली जाती है | उसे sales return होना चाहिए |
| 48 | 🟠 | Net जाए तो save fail होता है और retry नहीं होता | Lines दोबारा भरनी पड़ती हैं |
| 49 | 🟢 | Bill photo challan के बाद अलग से save होती है। Fail हो तो challan पर 📎 दिखता है पर photo नहीं होती | — |
| 50 | 🟢 | Challan delete में txn और उसका price अलग-अलग delete होते हैं | Price record अनाथ रह सकता है |
| 100 | 🟢 | Staff कोई भी पुरानी या आगे की तारीख डाल सकता है (रोक सिर्फ lock date की है) | Date वाली reports बदली जा सकती हैं |

## D. Stock, value और profit

| # | गंभीरता | Bug | असर |
|---|---|---|---|
| 51 | 🟠 | Profit **आज के** buy price से निकलता है, बिक्री के दिन के price से नहीं | Buy price बदलते ही पुराने महीनों का profit भी बदल जाता है |
| 52 | 🟢 | FIFO layers में damaged stock भी गिना जाता है, जबकि value में नहीं | FIFO cost थोड़ी गलत |
| 53 | 🟠 | Ageing 2 तरह से निकलती है: Dashboard/Report में FIFO से, Aging tab में piece IDs से | दोनों जगह अलग numbers |
| 54 | 🟢 | Overview में facility filter लगाओ तो "Low" का label total stock से आता है, पर qty facility की दिखती है | Label गलत |
| 55 | 🟢 | Overview में date filter लगाओ तो जिन products की created date नहीं है वे छुप जाते हैं | Product दिखता नहीं |
| 56 | 🟢 | Ledger के footer का closing balance damaged जोड़ता है, KPI नहीं जोड़ता | Total मेल नहीं खाते |
| 57 | 🟢 | Inward/Outward tab का count cancelled challans की lines भी गिनता है | Count ज़्यादा दिखता है |
| 58 | 🟢 | Dispatch tab का "Sale value" sales return नहीं घटाता, Reports घटाती हैं | 2 अलग numbers |
| 59 | 🟢 | Settings से facility हटाओ तब भी वह हर जगह दिखती है (पुरानी entries की वजह से) | — |
| 60 | 🟢 | Sales order पूरा हुआ या नहीं, इसमें उस order पर हुआ sales return नहीं गिना जाता | Pending qty गलत |
| 61 | 🟢 | Facility-restricted staff को Aging और Overview में सब facilities का stock दिखता है | — |
| 62 | 🟢 | Stock minus में जाने पर बाद में आए FIFO layers कम नहीं होते | Cost ज़्यादा दिखती है |

## E. Aging / piece IDs

| # | गंभीरता | Bug | असर |
|---|---|---|---|
| 63 | 🔴 | "Give IDs" को रोक सिर्फ उसी device पर है। 2 device पर एक साथ दबाओ तो वही stock 2 बार ID पाता है | **Duplicate IDs का दूसरा कारण** |
| 64 | 🟠 | Piece ID prefix (EE) बदलते ही सारे पुराने छपे labels पढ़ने बंद | Labels बेकार |
| 65 | 🟢 | Duplicate cleanup हमेशा बड़े number वाली IDs को "extra" मानता है | वही IDs label पर लगी हों तो वे labels बेकार |
| 66 | 🟢 | Aging settings money वाले staff को editable दिखती हैं, पर save सिर्फ admin कर सकता है | Confusion |

## F. Reports, GST और export

| # | गंभीरता | Bug | असर |
|---|---|---|---|
| 67 | 🔴 | GST rate product पर fixed है। Kapde पर GST piece के price से बदलता है (₹2,500 तक 5%, उससे ऊपर 18%) | ₹2,500 से ऊपर बिके piece पर invoice और GST report गलत |
| 68 | 🟠 | Tax invoice का number "INV-" + challan no. है। GST के हिसाब से हर financial year की अलग, लगातार series चाहिए | Invoice numbering compliance |
| 69 | 🟢 | Amount in words में पैसे गायब, round-off की line नहीं | — |
| 70 | 🟢 | Customer का state खाली हो तो CGST+SGST मान लिया जाता है | IGST वाली sale गलत |
| 71 | 🟢 | Tally export में purchase rate को हमेशा GST के बिना माना जाता है, जबकि sales के लिए setting देखी जाती है | Purchase tax गलत हो सकता है |
| 72 | 🟠 | PDF में Hindi/Gujarati text हट जाता है (`pdfTxt`) | Party या product का नाम PDF में खाली |
| 73 | 🟠 | Vendor balance नाम के exact text से मिलाया जाता है ("Ravi Traders" और "ravi traders " अलग) | Payment balance से नहीं घटता |
| 74 | 🟢 | Orders export status और search filter नहीं मानता | Export में screen से ज़्यादा rows |

## G. Backup, admin और पुराने text

| # | गंभीरता | Bug | असर |
|---|---|---|---|
| 75 | 🟠 | Backup JSON में bill photos (att) शामिल नहीं | Restore के बाद photos नहीं आतीं |
| 76 | 🟢 | Restore नए records नहीं मिटाता | Exact पुरानी हालत वापस नहीं आती |
| 77 | 🟢 | "limit about 25,000 records" पुराने claude.ai version की limit है। D1 पर ऐसी कोई limit नहीं | झूठी "storage full" warning |
| 78 | 🟠 | User **Remove** करने पर (hard delete) उसकी पुरानी entries में नाम की जगह "Team member" या खाली दिखता है | Pause करना सही रहेगा |
| 79 | 🟢 | कई जगह पुराना text है: "Open on claude.ai", "Share menu on claude.ai", "AI works on claude.ai", "Access requests" | User confuse होता है |
| 80 | 🟢 | पुराना operator login और team वाला कोड अब भी load होता है (dead code) | App भारी |
| 81 | 🟢 | Staff "new entries by your team" notification दबाए तो admin page पर भेजा जाता है, जो उसके लिए बंद है | Click करने पर कुछ नहीं खुलता |
| 82 | 🟢 | Permission error और "record बहुत बड़ा है" दोनों पर एक ही message आता है | असली कारण पता नहीं चलता |
| 83 | 🟢 | Order delete करो तो linked challans पर टूटा PO/SO link रह जाता है | — |
| 84 | 🟢 | AI auto-entry को सिर्फ पहले 500 products की list जाती है | बाकी codes AI कम पहचानता है |

## H. Store

| # | गंभीरता | Bug | असर |
|---|---|---|---|
| 85 | 🟢 | Store की गलत movement edit या delete नहीं हो सकती | सिर्फ उल्टी entry करके ठीक होती है |
| 86 | 🟢 | "Used this month ₹" आखिरी खरीद के rate से निकलता है | Value थोड़ी अलग |
| 87 | 🟠 | Store दोनों branch (EON / Pramukh Park) का एक साथ है | Branch-wise stock नहीं |
| 88 | 🟢 | Store में stock से ज़्यादा use एक confirm के बाद हो जाता है | Store stock minus |

## I. Speed / performance

| # | गंभीरता | Bug | असर |
|---|---|---|---|
| 89 | 🟠 | हर बदलाव पर पूरा stock, FIFO और हर piece ID शुरू से फिर गिना जाता है (`derive`) | Data बढ़ने पर phone हर few sec अटकेगा |
| 90 | 🟠 | Challans में एक भी बदलाव हो तो सारे records फिर से parse होते हैं (`snapOf`) | धीमा |
| 91 | 🟠 | App खुलते ही हर device पूरा data download करता है (कोई paging नहीं) | पहली बार खुलने में देर, और data बढ़ने के साथ बढ़ती जाती है |
| 92 | 🟢 | सारे SKU की dropdown list हर refresh पर फिर बनती है | — |
| 93 | 🟢 | Service worker cache हर version (`?v=`) के साथ बढ़ता है, पुराना कभी नहीं हटता | Phone storage भरता है |
| 94 | 🟢 | Save के तुरंत बाद आया पुराना sync पल भर के लिए पुरानी value दिखा देता है | Flicker |

## J. बाकी

| # | गंभीरता | Bug | असर |
|---|---|---|---|
| 45 | 🟢 | Stock check device की copy पर होता है, जो 3 sec पुरानी हो सकती है | #4 जैसा |
| 96 | 🟢 | Idle auto-lock पूरा sign-out कर देता है | फिर से नाम + PIN डालना पड़ता है |
| 97 | 🟢 | Device की तारीख गलत हो तो challan की default date भी गलत | — |
| 98 | 🟢 | Opening stock (bulk import) के challan में `op` (किसने किया) नहीं लिखा जाता | Activity में नाम नहीं |
| 99 | 🟢 | "This financial year" filter आगे की तारीख (31 मार्च) तक जाता है, जबकि बाकी filters आज तक | छोटा फर्क |
