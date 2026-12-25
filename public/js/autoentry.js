/* ---------- AI auto entry: photo / PDF of a paper note, challan or bill → entry lines (checked by the user before saving) ---------- */
let AI = { pages: [], type: 'in', into: false, rows: [], att: null }, aiSample;
const aiCanUse = () => typeof claude !== 'undefined' && claude && typeof claude.use === 'function';
function openAuto(type, into) {
  if (!canWrite) return toast('You have view-only access.');
  if (AI && AI.urls) AI.urls.forEach(u => URL.revokeObjectURL(u)); /* page previews of the last session are freed */
  AI = { pages: [], type, into: !!into, rows: [], att: null };
  $('aiT').textContent = `📄 Auto ${TYPE[type] ? TYPE[type].n.toLowerCase() : 'entry'} from photo / PDF`;
  $('aiPages').innerHTML = ''; $('aiOut').hidden = true; $('aiUse').hidden = true; $('aiRead').disabled = true; $('aiErr').textContent = '';
  $('aiMsg').textContent = aiCanUse() ? 'Up to 6 pages. Clear, flat, well-lit photos read best.' : 'AI reading is not available for your user.';
  $('aiDlg').showModal();
}
document.addEventListener('click', e => { const b = e.target.closest('[data-auto]'); if (b && !b.disabled) openAuto(b.dataset.auto); });
$('eAuto').onclick = () => openAuto(E.type, true);
$('aiCancel').onclick = () => $('aiDlg').close();
/* any image → JPEG blob, longest side ≤ max */
function shrink(src, max = 1600) { return new Promise((ok, no) => { const img = new Image(), u = src instanceof Blob ? URL.createObjectURL(src) : src;
  img.onload = () => { const sc = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); if (src instanceof Blob) URL.revokeObjectURL(u); c.toBlob(b => b ? ok(b) : no(new Error('image')), 'image/jpeg', .85); };
  img.onerror = () => { if (src instanceof Blob) URL.revokeObjectURL(u); no(new Error('image')); }; img.src = u; }); }
async function pdfPages(file, left) {
  await load('pdfjs'); const lib = window.pdfjsLib; lib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise, out = [];
  try { /* R212: the PDF is released when its pages are done (its buffers were kept until a reload) */
  for (let i = 1; i <= Math.min(doc.numPages, left); i++) { const pg = await doc.getPage(i), v0 = pg.getViewport({ scale: 1 }), sc = Math.min(2.5, 1800 / Math.max(v0.width, v0.height)), v = pg.getViewport({ scale: sc });
    const c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: x, viewport: v }).promise; out.push(await new Promise(r => c.toBlob(r, 'image/jpeg', .88))); }
  } finally { await doc.destroy().catch(() => {}); }
  return out; }
async function addAiFiles(files) {
  $('aiErr').textContent = ''; $('aiMsg').textContent = 'Preparing pages…';
  let capped = false; for (const f of files) { const left = 6 - AI.pages.length; if (left <= 0) { capped = true; break; }
    try { if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) AI.pages.push(...await pdfPages(f, left)); else if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|gif)$/i.test(f.name)) AI.pages.push(await shrink(f)); }
    catch (x) { $('aiErr').textContent = `Could not read ${f.name}.`; } }
  if (capped) $('aiErr').textContent = 'Only 6 pages can be read at once. The other pages were not added: read them in a second batch.'; /* R262 */
  (AI.urls || []).forEach(u => URL.revokeObjectURL(u)); AI.urls = AI.pages.map(b => URL.createObjectURL(b)); // one preview per page, freed when the pages change
  $('aiPages').innerHTML = AI.urls.map((u, i) => `<img src="${u}" alt="Page ${i + 1}">`).join('');
  $('aiRead').disabled = !AI.pages.length || !aiCanUse(); $('aiMsg').textContent = AI.pages.length ? `${AI.pages.length} page${AI.pages.length > 1 ? 's' : ''} ready. Press “Read with AI”.` + (aiCanUse() ? '' : ' AI reading is not available for your user.') : '';
}
['aiCam', 'aiFile'].forEach(id => $(id).onchange = async () => { const fs = [...$(id).files]; $(id).value = ''; if (fs.length) await addAiFiles(fs); });
function aiPrompt() {
  const known = V.prods.filter(p => p.active !== false).slice(0, 2500).map(p => `${p.code}|${p.name || ''}|${p.color || ''}|${(p.sizes || []).join(',')}`).join('\n'); // up to 2,500 products (short lines: code|name|colour|sizes)
  const kind = { in: 'goods received from a vendor (inward)', out: 'goods sent to a customer (dispatch)', sret: 'goods returned by a customer', pret: 'goods returned to a vendor', tr: 'a stock transfer', dmg: 'damaged pieces', adj: 'a stock adjustment', po: 'a purchase order', so: 'a sales order' }[AI.type] || 'a stock entry';
  return `You read stock documents for an Indian garment shop. The pages show ${kind}: a handwritten paper note, a party challan, or a bill / invoice (may be in English, Hindi or Gujarati).
The shop's SKU code is ITEMCODE_SIZE, for example A-433_XL. Item codes in this shop (code | name | colour | sizes):
${known || '(no products yet)'}

Read every item line and return ONLY JSON, no other text:
{"party":"vendor or customer name, or empty","doc_no":"challan or bill number, or empty","date":"YYYY-MM-DD or empty","lines":[{"sku":"ITEMCODE_SIZE if you can tell, else empty","item_code":"","size":"","item":"name or description as written","qty":0,"rate":0}],"notes":"anything unclear, short"}
Rules: one line per size. If a line lists several sizes (e.g. "A-433 M-5 L-6 XL-4" or a size grid), split it into one line per size with its own qty. qty = number of pieces (integer). rate = ${SET().incl !== false ? 'price per piece INCLUDING GST, exactly as printed (do not remove GST)' : 'price per piece before tax if shown'}, else 0. Match item codes to the list above when they clearly match (ignore spaces, dots and case; "A 433" = "A-433"). Do not invent lines. Skip totals, tax and freight lines.`;
}
function aiMatch(l) {
  const norm = s => String(s || '').toLowerCase().replace(/[\s.]+/g, '').replace(/[–—]/g, '-');
  const tries = [l.sku, l.item_code && l.size ? l.item_code + '_' + l.size : ''].filter(Boolean);
  for (const t of tries) { const o = V.skuBy[String(t).trim().toLowerCase()]; if (o) return o; }
  const keys = Object.keys(V.skuBy), flat = s => norm(s).replace(/[-_]/g, '');
  // loose match (no "-" / "_"): only when it points to one SKU. "A433XL" can be A-43_3XL or A-433_XL: then the item code decides, or the user picks.
  for (const t of tries) { const f = flat(t); let c = [...new Set(keys.filter(k => flat(k) === f).map(k => V.skuBy[k]))]; if (c.length > 1 && l.item_code) { const ic = flat(l.item_code); c = c.filter(o => flat(o.p.code) === ic); } if (c.length === 1) return c[0]; }
  return null;
}
function drawAiRows() {
  $('aiRows').innerHTML = AI.rows.map((r, i) => { const o = V.skuBy[String(r.code).trim().toLowerCase()];
    return `<tr><td class="ac"><input list="dlSku" data-ai="${i}" data-f="code" value="${esc(r.code)}" placeholder="A-433_XL" aria-label="SKU code"></td><td class="rd">${esc([r.raw.item, r.raw.item_code, r.raw.size].filter(Boolean).join(' · ') || r.raw.sku || '')}</td>
      <td class="n aq"><input type="number" min="0" inputmode="numeric" placeholder="Qty" data-ai="${i}" data-f="qty" value="${esc(r.qty)}" aria-label="Qty"></td><td class="n ar">${seeMoney ? `<input type="number" min="0" step="0.01" inputmode="decimal" placeholder="Rate ₹" data-ai="${i}" data-f="rate" value="${esc(r.rate || '')}" aria-label="Rate">` : '<span class="note">—</span>'}</td>
      <td>${o ? '<span class="pos">✓ Found</span>' : '<span class="neg">Not in catalog</span>'}</td><td><button type="button" class="xs" data-airm="${i}" aria-label="Remove">✕</button></td></tr>`; }).join('') || '<tr><td colspan="6" class="note">No item lines were found on these pages.</td></tr>';
  const ok = AI.rows.filter(r => V.skuBy[String(r.code).trim().toLowerCase()] && +r.qty > 0), pcs = ok.reduce((a, r) => a + (+r.qty || 0), 0);
  $('aiSum').textContent = `${ok.length} of ${AI.rows.length} lines ready · ${num(pcs)} pcs. Fix a red SKU code (pick from the list) or remove the line. Lines not found are left out.`;
  $('aiUse').hidden = false; $('aiUse').disabled = !ok.length; $('aiUse').textContent = AI.into ? `Add ${ok.length} lines to entry` : `Fill ${TYPE[AI.type].n.toLowerCase()} entry (${ok.length} lines)`;
}
$('aiRows').addEventListener('change', e => { const t = e.target, i = t.dataset.ai; if (i == null) return; AI.rows[i][t.dataset.f] = t.dataset.f === 'qty' ? Math.max(0, parseInt(t.value) || 0) : t.dataset.f === 'rate' ? Math.max(0, parseFloat(t.value) || 0) : t.value; drawAiRows(); }); /* R225: a rate is never negative */ // pieces are whole numbers (5.5 would be refused at save)
$('aiRows').addEventListener('click', e => { const b = e.target.closest('[data-airm]'); if (b) { AI.rows.splice(+b.dataset.airm, 1); drawAiRows(); } });
// The JSON object in the AI answer: the fenced json block if there is one, else the first balanced { ... } that parses (was a greedy regex, which failed on any extra braces).
function aiJson(txt) {
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(txt), cands = fence ? [fence[1], txt] : [txt];
  for (const c of cands) for (let s = c.indexOf('{'); s >= 0; s = c.indexOf('{', s + 1)) { let d = 0, inStr = false, esc = false;
    for (let i = s; i < c.length; i++) { const ch = c[i]; if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true; else if (ch === '{') d++; else if (ch === '}') { d--; if (d === 0) { try { const j = JSON.parse(c.slice(s, i + 1)); if (j && typeof j === 'object') return j; } catch (e) {} break; } } } }
  return null;
}
$('aiRead').onclick = async () => {
  if (!AI.pages.length) return; const ses = AI; /* the session this read belongs to */ $('aiRead').disabled = true; $('aiErr').textContent = ''; $('aiMsg').textContent = 'Reading the pages… this can take 10–40 seconds.';
  try {
    aiSample = aiSample || await claude.use('sample'); if (!aiSample) throw { code: 'not_granted' };
    const lim = aiSample.limits ? await aiSample.limits().catch(() => ({})) : {}; if (lim && lim.images === false) throw { code: 'no_images' };
    const r = await aiSample(aiPrompt(), { images: AI.pages, modelTier: 'complex' });
    if (AI !== ses) return; // the window was closed and opened again while waiting: this answer is for the old pages
    const txt = String((r && r.text) || ''), j = aiJson(txt); if (!j) throw { code: 'parse', text: txt };
    { const pk = ['in', 'pret', 'po'].includes(AI.type) ? 'ven' : 'cus', m = pickMatch(pk, j.party); fillPick('aiParty', pk, m); $('aiPartyN').textContent = j.party && !m ? `The bill says “${j.party}”. It is not in your list: choose it${admin ? ' or add it' : ''}.` : ''; } $('aiRef').value = j.doc_no || ''; $('aiDate').value = /^\d{4}-\d{2}-\d{2}$/.test(j.date || '') ? j.date : srvToday();
    AI.rows = (Array.isArray(j.lines) ? j.lines : []).filter(l => l && (+l.qty > 0 || l.sku || l.item_code)).map(l => { const o = aiMatch(l); return { code: o ? o.code : String(l.sku || (l.item_code && l.size ? l.item_code + '_' + l.size : '') || ''), qty: Math.max(0, parseInt(l.qty) || 0), rate: +l.rate > 0 ? +l.rate : '', raw: l }; });
    { const a = AI.pages[0] ? await imgToData(AI.pages[0], 1400, 1400, .7).catch(() => null) : null; if (AI !== ses) return; AI.att = a; }
    $('aiOut').hidden = false; drawAiRows(); $('aiMsg').textContent = j.notes ? 'Note from AI: ' + j.notes : 'Check the lines, then fill the entry.';
  } catch (x) {
    if (AI !== ses) return;
    $('aiMsg').textContent = ''; $('aiErr').textContent = x && (x.code === 'not_granted' || x.code === 'declined') ? 'AI reading is not set up on the server, or not allowed for your user. Ask the admin.' : x && x.code === 'rate_limited' ? 'Too many requests right now. Wait a minute and try again.' : x && x.code === 'no_images' ? 'Reading photos is not available in this view.' : x && x.code === 'parse' ? 'Could not understand the result. Try a clearer photo.' : 'Could not read the pages. Try again with a clearer photo.';
  } finally { if (AI === ses) $('aiRead').disabled = !AI.pages.length; }
};
$('aiUse').onclick = () => {
  const ok = AI.rows.filter(r => V.skuBy[String(r.code).trim().toLowerCase()] && +r.qty > 0); if (!ok.length) return;
  const party = $('aiParty').value.trim(), ref = $('aiRef').value.trim(), date = $('aiDate').value;
  $('aiDlg').close();
  if (!AI.into) openEntry(AI.type, null, { party: TYPE[AI.type].party ? party : '', date: date || srvToday() });
  E.lines = E.lines.filter(l => l.pid || l.code);
  ok.forEach(r => { const o = V.skuBy[String(r.code).trim().toLowerCase()], ex = E.lines.find(l => l.pid === o.pid && l.size === o.s);
    // the same SKU at another rate is a second line: the rate of a merged line is never thrown away
    if (ex && (!r.rate || !ex.rate || +ex.rate === +r.rate)) { ex.qty = (parseInt(ex.qty) || 0) + (+r.qty); if (r.rate && !ex.rate && seeMoney) ex.rate = r.rate; return; }
    const l = blankLine(); defaults(l, o); l.qty = +r.qty; if (r.rate && seeMoney) l.rate = r.rate; /* R225: staff without money rights do not set rates */ E.lines.push(l); });
  if (!E.lines.length) E.lines.push(blankLine());
  if (party && TYPE[E.type].party && !$('eParty').value) fillPick('eParty', $('eParty').dataset.pick || 'ven', party); if (ref && TYPE[E.type].ref && !$('eRef').value) $('eRef').value = ref; // transfer, damage, adjustment have no party or bill no.: do not fill the hidden boxes
  if (AI.att && !E.att && !$('eAttL').classList.contains('hide')) { E.att = AI.att; drawAtt(); }
  drawLines(); toast(`${ok.length} lines filled from the page. Check and save.`);
};
