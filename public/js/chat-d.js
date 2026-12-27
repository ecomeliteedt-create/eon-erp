/* ---------- Team chat, part d: links to records, announcement chats, search in messages ----------
   Plugs into js/chat.js through its hooks (TC_KIND, TC_BTN, TC_HEAD, TC_EV); loaded after it. Server side: the "chat d" block of the API file.
   1. Links: a card (message kind 'dlink') that points at a challan, an order, a SKU or a piece. The card holds the record's type and
      code only. Tapping it opens the record with the app's own windows (openView / openHist / openPiece), from what THIS user's
      device holds and may show: no right, no record on the device → a plain message, nothing is fetched for the card.
   2. Announcements: a chat where only admins and its own admin write; the others see a note in place of the message box.
   3. Search in messages: asks the server (my chats only), shows the hits by chat, and jumps to the message. */
const TCD = { hits: [], sq: '', sres: [], snext: 0, sbusy: false, sseq: 0, swho: '', sfrom: '', sto: '', st: 0, sug: [], sugFor: '', ad: { q: '', pick: new Set() } };
const TCD_PAGES = 50; // jump to a found message: at most this many older pages are loaded (40 messages each)
const tcdEl = (tag, attrs, html) => { const e = document.createElement(tag); Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v)); if (html != null) e.innerHTML = html; return e; };
// a window of this file: made here (not in index.html), with the same ✕ as every other window
function tcdDlg(id, html) {
  const d = tcdEl('dialog', { id, class: 'sm' }, `<div class="dxw"><button type="button" class="dx" aria-label="Close" title="Close (Esc)">✕</button></div><div class="dlg">${html}</div>`);
  d.querySelector('.dx').onclick = e => { e.preventDefault(); e.stopPropagation(); closeDlg(d); };
  $('v-chat').appendChild(d); return d;
}
const tcdSleep = ms => new Promise(r => setTimeout(r, ms));
const tcdRO = c => !!(c && c.ann) && !admin; // CT105: only an admin writes there (the maker too, once no longer an admin) // an announcement chat I can only read

/* ----- 1. links to records ----- */
const TCD_IC = { txn: '▤', so: '◫', po: '◫', sku: '▦', pc: '🏷' };
const tcdSeeSku = () => admin || ['overview', 'scan', 'catalog', 'ledger'].some(k => canS(k)); // the same test as the app's search
const tcdType = x => !x ? 'Record' : x.t === 'txn' ? (TYPE[x.ty] ? TYPE[x.ty].n : 'Entry') : x.t === 'so' ? 'Sales order' : x.t === 'po' ? 'Purchase order' : x.t === 'sku' ? 'SKU' : x.t === 'pc' ? 'Piece' : 'Record';
const tcdCanLink = () => !edpOnly() && (admin || tcdSeeSku() || Object.keys(TYPE).some(k => canS(k)));
TC_KIND.dlink = {
  html: (c, m) => { const x = m.meta || {}; return `<button type="button" class="tcdcard" data-dl="${esc(m.id)}" title="Open"><i aria-hidden="true">${TCD_IC[x.t] || '🔗'}</i><span><small>${esc(tcdType(x))}</small><b class="mono" data-noi18n>${esc(x.n || '')}</b></span><em aria-hidden="true">›</em></button>`; },
  prev: m => '🔗 ' + (m.meta && m.meta.n ? tcdType(m.meta) + ' ' + m.meta.n : m.t || 'Link') // the chat list and quotes have the server's text only
};
// Leave the Quick Access drawer before a record opens over the ERP screen (the drawer would stay on top of it).
const tcdAway = () => { if (window.LN && LN.inChat && LN.close) LN.close(); };
// Open the record a card points at: only what this user may see and this device holds.
function tcdGo(x) {
  const no = () => toast('You do not have access to this.'), gone = () => toast('You do not have access to this, or it was deleted.');
  if (!x || edpOnly()) return no();
  if (x.t === 'txn') { if (!TYPE[x.ty] || TYPE[x.ty].order || !canS(x.ty)) return no(); const t = D.txns[x.id]; if (!t) return gone(); if (!canS(t.type)) return no(); tcdAway(); return openView(x.id); }
  if (x.t === 'so' || x.t === 'po') { if (!canS(x.t)) return no(); if (!D[x.t][x.id]) return gone(); tcdAway(); return openView(x.id, x.t); }
  if (x.t === 'sku') { if (!tcdSeeSku()) return no(); const p = D.products[x.id]; if (!p || !(p.sizes || []).map(String).includes(String(x.s))) return gone(); tcdAway(); return openHist(x.id, String(x.s), ''); }
  if (x.t === 'pc') { if (!tcdSeeSku()) return no(); const n = +x.id; if (!n || !V.pc[n]) return gone(); tcdAway(); return openPiece(n); }
  no();
}
// the card is a button of its own: a tap on it opens the record (a tap beside it, on the bubble, shows Reply / Delete as for any message)
$('tcMsgs').addEventListener('click', e => { const b = e.target.closest('[data-dl]'); if (!b) return; e.stopPropagation();
  const S = TC.M[TC.open], m = S && S.list.find(x => String(x.id) === b.dataset.dl); if (m && m.meta) tcdGo(m.meta); }, true);
// What the user may link to, for a search text (as the app's own search shows it) or, with exact = true, for a pasted code.
function tcdFind(text, exact) {
  const q = String(text || '').trim().toLowerCase(), H = []; if (!q && exact) return H;
  const hit = v => { const s = String(v || '').toLowerCase(); return exact ? s === q : s.includes(q); };
  if (tcdSeeSku()) {
    const pn = q ? pcNum(q) : 0, pc = pn && V.pc[pn];
    if (pc) H.push({ meta: { t: 'pc', id: pn, n: pcCode(pn) }, sub: `${(D.products[pc.pid] || {}).name || ''} · ${pc.size}` });
    if (q) V.skus.filter(o => exact ? hit(o.code) : hit(o.code + ' ' + o.p.name + ' ' + (o.p.color || ''))).slice(0, exact ? 2 : 8).forEach(o => H.push({ meta: { t: 'sku', id: o.pid, s: String(o.s), n: o.code }, sub: o.p.name || '' }));
  }
  const tx = V.txns.filter(t => TYPE[t.type] && canS(t.type) && (!q || (exact ? hit(t.no) : hit([t.no, t.party, t.ref].join(' ')))));
  tx.slice(exact ? -2 : -8).reverse().forEach(t => H.push({ meta: { t: 'txn', id: t.id, ty: t.type, n: String(t.no || '') }, sub: `${fD(t.date)}${t.party ? ' · ' + t.party : ''}` }));
  // CT88: the newest orders first (the list is cut to 4: the four oldest were shown before)
  const newest = (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (String(b.id) > String(a.id) ? 1 : String(b.id) < String(a.id) ? -1 : 0);
  ['so', 'po'].filter(k => canS(k)).forEach(k => Object.values(D[k]).filter(o => !q || (exact ? hit(o.no) : hit([o.no, o.party].join(' ')))).sort(newest).slice(0, exact ? 1 : 4).forEach(o => H.push({ meta: { t: k, id: o.id, n: String(o.no || '') }, sub: `${o.party || ''}${o.status ? ' · ' + o.status : ''}` })));
  return H.filter(h => h.meta.n);
}
// The link goes with the reply it answers; a reply or photo left in the composer is cleared (it is not sent with the link).
const tcdSendLink = (c, meta) => { const re = TC.re; TC.re = null; TC.ph = ''; $('tcRe').hidden = true; $('tcPh').hidden = true; tcPush(c.id, { kind: 'dlink', meta, re, text: tcdType(meta) + ' ' + meta.n }); };
const tcdLDlg = tcdDlg('tcdLDlg', `<h2>Link to a record</h2><p class="note">The card shows only the type and the number. Each person opens it with their own rights.</p><input type="search" id="tcdLQ" placeholder="Challan no., order no., SKU or piece ID" aria-label="Search records" autocomplete="off"><div class="tcpl" id="tcdLList"></div><div class="foot"><button type="button" id="tcdLX">Cancel</button></div>`);
function tcdDrawPick() {
  const q = $('tcdLQ').value; TCD.hits = tcdFind(q, false);
  $('tcdLList').innerHTML = TCD.hits.map((h, i) => `<button type="button" class="tcp tcdrow" data-li="${i}"><i class="tcdic" aria-hidden="true">${TCD_IC[h.meta.t]}</i><span class="tcdrt"><b class="mono" data-noi18n>${esc(h.meta.n)}</b><small><span>${esc(tcdType(h.meta))}</span>${h.sub ? `<span data-noi18n> · ${esc(h.sub)}</span>` : ''}</small></span></button>`).join('')
    || `<p class="note">${q.trim() ? 'Nothing found.' : 'Type a number or a code to search.'}</p>`;
}
$('tcdLQ').oninput = tcdDrawPick;
$('tcdLX').onclick = () => tcdLDlg.close();
$('tcdLList').onclick = e => { const b = e.target.closest('[data-li]'), h = b && TCD.hits[+b.dataset.li], c = TC.chats[TC.open]; if (!h || !c) return; tcdLDlg.close(); tcdSendLink(c, h.meta); };
TC_BTN.push({ id: 'dlink', icon: '🔗', title: 'Send a link to a record', show: c => tcdCanLink() && !tcdRO(c), run: () => { $('tcdLQ').value = ''; tcdDrawPick(); tcdLDlg.showModal(); if (!tcPhone()) $('tcdLQ').focus(); } });
// A code typed or pasted into the message box that is exactly the number of a record: offer to send it as a card.
const tcdSugEl = tcdEl('div', { class: 'tcstrip tcdsug', id: 'tcdSug', hidden: '' }); $('tcForm').before(tcdSugEl);
function tcdSug() {
  const c = TC.chats[TC.open], v = $('tcIn').value.trim(), key = (c ? c.id : '') + '|' + v;
  if (key === TCD.sugFor) return; TCD.sugFor = key;
  TCD.sug = c && v.length >= 3 && v.length <= 40 && !/\n/.test(v) && tcdCanLink() && !tcdRO(c) ? tcdFind(v, true).slice(0, 3) : [];
  tcdSugEl.hidden = !TCD.sug.length;
  tcdSugEl.innerHTML = TCD.sug.length ? `<small>Send as a link:</small>` + TCD.sug.map((h, i) => `<button type="button" class="tcdsb" data-si="${i}"><span aria-hidden="true">🔗 </span><span>${esc(tcdType(h.meta))}</span> <b class="mono" data-noi18n>${esc(h.meta.n)}</b></button>`).join('') : '';
}
$('tcIn').addEventListener('input', () => { clearTimeout(TCD.st); TCD.st = setTimeout(tcdSug, 150); });
tcdSugEl.onclick = e => { const b = e.target.closest('[data-si]'), h = b && TCD.sug[+b.dataset.si], c = TC.chats[TC.open]; if (!h || !c) return;
  $('tcIn').value = ''; delete TC.draft[c.id]; tcGrow(); tcdSug(); tcdSendLink(c, h.meta); };

/* ----- 2. announcement chats ----- */
TC_EV.dann = e => { Object.keys(e.a || {}).forEach(id => { const c = TC.chats[id]; if (c) { c.ann = 1; c.evr = e.a[id] ? 1 : 0; } }); };
TC_EV.dagain = () => { setTimeout(tcNow, 0); return false; }; // I was just put into a chat that is for everyone: ask again to get it
$('tcForm').after(tcdEl('p', { class: 'tcdnote', id: 'tcdNote' }, '<span aria-hidden="true">📢 </span><span>Only admins can post here. You can read the announcements.</span>'));
$('tcINote').after(tcdEl('p', { class: 'note', id: 'tcdINote' }, 'This chat is for everyone: all users with chat are in it automatically, and it cannot be left.'));
// Runs each time the open chat is drawn (chat.js asks every header button whether it shows): the reader's note in place of the message box,
// the "Announcements" line under the chat's name, the link offer for a pasted code.
function tcdSync(c) {
  const ro = tcdRO(c); $('tc').classList.toggle('tcdro', ro);
  if (ro && (TC.re || TC.ph)) { TC.re = null; TC.ph = ''; $('tcRe').hidden = true; $('tcPh').hidden = true; }
  const d = $('tcInfoDlg'); d.classList.toggle('tcdevr', !!c.evr); d.classList.toggle('tcdkeep', !!c.ann && c.by === TC.me && admin);
  const ht = $('tcHead').querySelector('.tcht'), old = ht && ht.querySelector('.tcdsub');
  if (ht && !c.ann && old) old.remove();
  else if (ht && c.ann) { const tx = c.evr ? '📢 Announcements · Everyone' : '📢 Announcements'; if (!old) ht.querySelector('b').after(tcdEl('small', { class: 'tcdsub' }, tx)); else if (old.dataset.t !== tx) old.textContent = tx; ht.querySelector('.tcdsub').dataset.t = tx; }
  tcdSug();
}
TC_HEAD.push({ id: 'dsync', label: () => '', show: c => { try { tcdSync(c); } catch (e) { console.error(e); } return false; }, run: () => {} });
// making one: a button in the New chat window, for admins
const tcdABtn = tcdEl('button', { type: 'button', id: 'tcdANew', class: 'tcdanew', hidden: '' }, '📢 New announcement chat'); $('tcNewSeg').after(tcdABtn);
$('tcNew').addEventListener('click', () => { tcdABtn.hidden = !admin; });
const tcdADlg = tcdDlg('tcdADlg', `<h2>New announcement chat</h2><p class="note">Only admins can post in it. Everyone else reads.</p><input id="tcdAName" maxlength="60" placeholder="Name, for example Notices" aria-label="Chat name">
<label class="tcp tcdall"><input type="checkbox" id="tcdAAll"><b>For everyone</b></label><p class="note" id="tcdAAllN">All users with chat are in it, also users added later. No one can leave it.</p>
<div id="tcdAPick"><input type="search" id="tcdAQ" placeholder="Search people" aria-label="Search people" autocomplete="off"><div class="tcpl" id="tcdAList"></div></div><p class="err" id="tcdAErr"></p><div class="foot"><button type="button" id="tcdAX">Cancel</button><button type="button" class="b-ind" id="tcdAGo">Create</button></div>`);
function tcdDrawAnn() {
  const A = TCD.ad, all = $('tcdAAll').checked, q = A.q.trim().toLowerCase(), list = TC.people.filter(p => !q || String(p.name).toLowerCase().includes(q));
  $('tcdAPick').hidden = all; $('tcdAAllN').hidden = !all;
  $('tcdAList').innerHTML = list.map(p => `<label class="tcp"><input type="checkbox" data-pk="${esc(p.id)}"${A.pick.has(p.id) ? ' checked' : ''}><span class="tcav" style="--h:${tcHue(p.name)}" aria-hidden="true" data-noi18n>${esc(tcIni(p.name))}</span><b data-noi18n>${esc(p.name)}</b></label>`).join('')
    || `<p class="note">${TC.people.length ? 'No one with this name.' : 'No other users have chat yet.'}</p>`;
}
tcdABtn.onclick = async () => { $('tcNewDlg').close(); TCD.ad = { q: '', pick: new Set() }; $('tcdAName').value = ''; $('tcdAQ').value = ''; $('tcdAAll').checked = false; $('tcdAErr').textContent = ''; tcdDrawAnn(); tcdADlg.showModal(); await tcPeople(); tcdDrawAnn(); };
$('tcdAAll').onchange = () => { $('tcdAErr').textContent = ''; tcdDrawAnn(); };
$('tcdAQ').oninput = () => { TCD.ad.q = $('tcdAQ').value; tcdDrawAnn(); };
$('tcdAList').addEventListener('change', e => { const k = e.target.dataset && e.target.dataset.pk; if (k) e.target.checked ? TCD.ad.pick.add(k) : TCD.ad.pick.delete(k); });
$('tcdAX').onclick = () => tcdADlg.close();
$('tcdAGo').onclick = async () => {
  const name = $('tcdAName').value.replace(/\s+/g, ' ').trim(), er = $('tcdAErr'), all = $('tcdAAll').checked; er.textContent = '';
  if (!name) { er.textContent = 'Enter a name.'; return $('tcdAName').focus(); }
  if (/[<>]/.test(name)) return er.textContent = 'The name cannot contain < or >.';
  if (!all && !TCD.ad.pick.size) return er.textContent = 'Tick at least one person, or tick “For everyone”.';
  $('tcdAGo').disabled = true;
  try { const j = await tcApi('dann', all ? { name, everyone: true } : { name, members: [...TCD.ad.pick] }); await tcNow(); tcdADlg.close(); tcGoto(j.c); } catch (x) { er.textContent = failMsg(x); }
  $('tcdAGo').disabled = false;
};

/* ----- 3. search in messages ----- */
{ const row = tcdEl('div', { class: 'tcdsr' }, '<button type="button" id="tcdSBtn">🔍 Search in messages</button>'); document.querySelector('#tc .tclh').after(row); }
const tcdSDlg = tcdDlg('tcdSDlg', `<h2>Search in messages</h2><input type="search" id="tcdSQ" maxlength="60" placeholder="Words in a message" aria-label="Search in messages" autocomplete="off" enterkeyhint="search"><div class="tcdfl"><label>Person<select id="tcdSWho" aria-label="Person"></select></label><label>From<input type="date" id="tcdSFrom" aria-label="From date"></label><label>To<input type="date" id="tcdSTo" aria-label="To date"></label><button type="button" id="tcdSClr">Clear</button></div><div class="tcdres" id="tcdSRes" aria-live="polite"></div><div class="foot"><button type="button" id="tcdSX">Close</button></div>`);
const tcdLow = s => String(s).replace(/[A-Z]/g, ch => ch.toLowerCase()); // the server compares like this (A to Z only)
function tcdMark(s, q) { // the found words in <mark>, everything escaped
  const low = tcdLow(s); let i = 0, h = '';
  for (;;) { const j = q ? low.indexOf(q, i) : -1; if (j < 0) break; h += esc(s.slice(i, j)) + '<mark>' + esc(s.slice(j, j + q.length)) + '</mark>'; i = j + q.length; }
  return h + esc(s.slice(i));
}
function tcdDrawRes() {
  const q = TCD.sq, R = TCD.sres.filter(h => TC.chats[h.c]), by = new Map(); R.forEach(h => { if (!by.has(h.c)) by.set(h.c, []); by.get(h.c).push(h); });
  let h = [...by].map(([cid, list]) => { const c = TC.chats[cid];
    return `<section class="tcdgrp"><h3>${tcAv(c)}<b data-noi18n>${esc(tcTitle(c))}</b><small>${list.length}</small></h3>` + list.map(x => `<button type="button" class="tcdhit" data-hc="${esc(cid)}" data-hm="${esc(x.id)}"><span class="tcdhh"><b data-noi18n>${esc(tcWho(c, x.u))}</b><small>${esc(tcWhen(x.at))}${tcDayOf(x.at) === srvToday() ? '' : ' · ' + esc(fT(x.at))}</small></span><span class="tcdhs" data-noi18n>${tcdMark(x.s, q)}</span></button>`).join('') + '</section>'; }).join('');
  if (!tcdReady()) h = '<p class="note">Type at least 2 letters. The search looks in the messages of your chats.</p>';
  else if (TCD.sbusy && !R.length) h = '<p class="note">Searching…</p>';
  else if (TCD.serr) h += `<p class="err">${esc(TCD.serr)}</p>`;
  else if (!R.length && !TCD.snext) h = '<p class="note">' + (q.length ? 'No message found with these words.' : 'No message found.') + '</p>';
  if (tcdReady() && !TCD.sbusy && TCD.snext) h += `<div class="tcmore">${R.length ? '' : '<p class="note">Nothing in the newest messages.</p>'}<button type="button" id="tcdSMore">${R.length ? 'Show more results' : 'Search older messages'}</button></div>`;
  else if (tcdReady() && TCD.sbusy && R.length) h += '<p class="note">Searching…</p>';
  $('tcdSRes').innerHTML = h;
}
// One go: ask the server; while a window of messages had no hit and older ones remain, go on (a few asks at most), then show.
// A search needs 2 letters, or a person or a day (then the words may be left out). Person and days: who / from / to (India days).
const tcdReady = () => TCD.sq.length >= 2 || (!TCD.sq.length && !!(TCD.swho || TCD.sfrom || TCD.sto));
function tcdFillWho() { // the people of my chats (names as the chat list has them); former members too, so their old messages can be found
  const seen = new Map(); Object.values(TC.chats).forEach(c => (c.all || c.members || []).forEach(m => { if (m.id !== TC.me && !seen.has(m.id)) seen.set(m.id, m.name || 'Former member'); }));
  const sel = $('tcdSWho'); sel.innerHTML = '<option value="">Anyone</option>' + [...seen].sort((a, b) => a[1].localeCompare(b[1])).map(([id, n]) => `<option value="${esc(id)}" data-noi18n>${esc(n)}</option>`).join('');
  sel.value = seen.has(TCD.swho) ? TCD.swho : ''; TCD.swho = sel.value; $('tcdSFrom').value = TCD.sfrom || ''; $('tcdSTo').value = TCD.sto || '';
}
function tcdFiltOn() { TCD.swho = $('tcdSWho').value; TCD.sfrom = $('tcdSFrom').value; TCD.sto = $('tcdSTo').value; TCD.sseq++; clearTimeout(TCD.sT); TCD.sT = setTimeout(() => tcdSearch(false), 350); tcdDrawRes(); }
async function tcdSearch(more) {
  if (more && TCD.sqFor !== TCD.sq) more = false; // F06-008: the words were changed since these results: Show more starts the new words from the newest
  const q = TCD.sq, seq = ++TCD.sseq; if (!more) { TCD.sres = []; TCD.snext = 0; TCD.sqFor = q; } TCD.serr = '';
  if (!(TCD.sq.length >= 2 || (!TCD.sq.length && !!(TCD.swho || TCD.sfrom || TCD.sto)))) { TCD.sbusy = false; return tcdDrawRes(); }
  TCD.sbusy = true; tcdDrawRes();
  try { for (let n = 0, got = 0; n < 8; n++) {
    const p = ['q=' + encodeURIComponent(q)]; if (TCD.swho) p.push('who=' + encodeURIComponent(TCD.swho)); if (TCD.sfrom) p.push('from=' + encodeURIComponent(TCD.sfrom)); if (TCD.sto) p.push('to=' + encodeURIComponent(TCD.sto)); if (TCD.snext) p.push('before=' + TCD.snext);
    const j = await tcApi('dsearch?' + p.join('&')); if (seq !== TCD.sseq) return;
    TCD.sres.push(...j.hits); TCD.snext = j.next || 0; got += j.hits.length; if (got || !TCD.snext) break; } }
  catch (e) { if (seq !== TCD.sseq) return; TCD.serr = e && e.code === 'unavailable' ? 'No connection. Try again when it is back.' : failMsg(e); }
  TCD.sbusy = false; tcdDrawRes();
}
$('tcdSBtn').onclick = () => { const v = $('tcQ').value.trim(); $('tcdSQ').value = v; TCD.sq = tcdLow(v.replace(/\s+/g, ' ')); tcdFillWho(); tcdSDlg.showModal(); tcdSearch(false); $('tcdSQ').focus(); };
$('tcdSQ').oninput = () => { TCD.sq = tcdLow($('tcdSQ').value.replace(/\s+/g, ' ').trim()); TCD.sseq++; clearTimeout(TCD.sT); TCD.sT = setTimeout(() => tcdSearch(false), 350); if (!tcdReady()) tcdDrawRes(); };
['tcdSWho', 'tcdSFrom', 'tcdSTo'].forEach(id => $(id).addEventListener('change', tcdFiltOn));
$('tcdSClr').onclick = () => { TCD.swho = TCD.sfrom = TCD.sto = ''; tcdFillWho(); tcdFiltOn(); };
$('tcdSX').onclick = () => tcdSDlg.close();
// CT89: closing the search window, or jumping to a result, stops the search that is still going (its next page is not asked)
$('tcdSDlg').addEventListener('close', () => { TCD.sseq++; TCD.sbusy = false; });
$('tcdSRes').onclick = e => { if (e.target.closest('#tcdSMore')) return tcdSearch(true); const b = e.target.closest('[data-hm]'); if (b) tcdJump(b.dataset.hc, +b.dataset.hm); };
// Open the chat and go to the message; older pages are loaded until it is there.
async function tcdJump(cid, id) {
  tcdSDlg.close(); if (!TC.chats[cid]) return toast('This chat is no longer in your list.');
  if (TC.open !== cid || !tcShown()) tcGoto(cid);
  const has = () => { const S = TC.M[cid]; return !!S && S.list.some(m => m.id === id); };
  for (let i = 0; i < 150 && !(TC.open === cid && TC.M[cid] && TC.M[cid].loaded); i++) await tcdSleep(80);
  let S = TC.M[cid]; if (TC.open !== cid || !S || !S.loaded) return toast('The chat could not be loaded. Try again.');
  for (let n = 0; !has() && S.more && n < TCD_PAGES; n++) {
    while (S.busy) await tcdSleep(60);
    if (has() || TC.open !== cid) break;
    const was = S.list.length; await tcLoad(cid, true); S = TC.M[cid]; if (!S || S.list.length === was) break;
  }
  if (TC.open !== cid || !tcShown()) return;
  if (!has()) return toast(S && S.more ? 'That message is too far back to jump to. Show older messages to reach it.' : 'That message is no longer there.');
  tcDraw(); await new Promise(r => requestAnimationFrame(r));
  const el = $('tcMsgs').querySelector(`[data-m="${id}"]`); if (!el) return;
  el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1800);
}
