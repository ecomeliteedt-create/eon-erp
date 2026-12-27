/* ---------- Team chat, group a: files and voice notes ----------
   A file (PDF, Excel, CSV, Word, PowerPoint, text, ZIP, photo as a file; 3 MB at most) or a voice note (2 minutes at most) is a
   message of kind 'file' / 'voice'. The bytes go up inside the send request (meta.data, base64) and come back from
   GET /api/chat/file/<message id>, which the server gives only to members of that message's chat, always as a download:
   the app saves it (file) or plays it from memory (voice); nothing uploaded is ever opened as a page.
   Uses the hooks of js/chat.js (TC_KIND, TC_BTN). Loaded after chat.js. */
// CT36: at most 20 voice notes are kept ready to play; an older one is let go (and read again if it is played again)
function tcaUrlTrim(keep) { const ks = Object.keys(TCA.urls); for (const k of ks.slice(0, Math.max(0, ks.length - 20))) { if (k === String(keep) || k === String(TCA.cur)) continue; try { URL.revokeObjectURL(TCA.urls[k]); } catch (e) {} delete TCA.urls[k]; } }
const TCA = { max: 3000000, vmax: 1000000, secs: 120, ext: ['pdf', 'xlsx', 'xls', 'csv', 'docx', 'doc', 'pptx', 'ppt', 'txt', 'rtf', 'odt', 'ods', 'odp', 'zip', 'jpg', 'jpeg', 'png', 'webp'],
  urls: {}, audio: null, playing: 0, rec: null, busy: {} };
const tcaSize = n => n >= 1e6 ? (Math.round(n / 1e5) / 10) + ' MB' : n >= 1000 ? Math.round(n / 1000) + ' KB' : (n || 0) + ' B'; // 1 MB = 1,000,000 bytes, the unit of the 3 MB limit
const tcaTime = s => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + pad(s % 60); };
const tcaB64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
const tcaBlob = async (id, type) => { const r = await window.cfApi('chat/file/' + id); return new Blob([await r.arrayBuffer()], { type: type || 'application/octet-stream' }); };
const TCA_IC = { pdf: 'PDF', xlsx: 'XLS', xls: 'XLS', ods: 'XLS', csv: 'CSV', docx: 'DOC', doc: 'DOC', odt: 'DOC', rtf: 'DOC', txt: 'TXT', pptx: 'PPT', ppt: 'PPT', odp: 'PPT', zip: 'ZIP', jpg: 'IMG', jpeg: 'IMG', png: 'IMG', webp: 'IMG' };

/* ----- how the two kinds are drawn ----- */
TC_KIND.file = {
  prev: m => '📎 ' + ((m.meta && m.meta.name) || m.t || 'File'), // the chat list has no meta: there the text (caption, or the name) is shown
  html: (c, m) => { const f = m.meta || {}, ext = String(f.ext || (String(f.name || '').match(/\.([A-Za-z0-9]{1,5})$/) || [])[1] || '').toLowerCase();
    const ic = `<span class="tca_ic tca_${esc(TCA_IC[ext] || 'DOC')}" aria-hidden="true">${esc(TCA_IC[ext] || 'FILE')}</span>`, pdf = ext === 'pdf' && !m.pend;
    const fn = `<span class="tca_fn"><b data-noi18n>${esc(f.name || 'File')}</b><small data-noi18n>${esc(tcaSize(f.size))}${ext ? ' · ' + esc(ext.toUpperCase()) : ''}</small>${pdf ? '<small>View only</small>' : ''}</span>`;
    // a PDF opens in the app's viewer (view only, no download button); other files keep their download button
    const card = pdf ? `<button type="button" class="tca_file tca_view" data-tcaview="${esc(m.id)}" aria-label="View PDF ${esc(f.name || 'file')}">${ic}${fn}</button>`
      : `<div class="tca_file">${ic}${fn}${m.pend ? '' : `<button type="button" class="tca_dl" data-tcadl="${esc(m.id)}" aria-label="Download ${esc(f.name || 'file')}" title="Download"${TCA.busy[m.id] ? ' disabled' : ''}>${TCA.busy[m.id] ? '…' : '⬇'}</button>`}</div>`;
    return `${card}${m.t && m.t !== f.name ? `<div class="tctx" data-noi18n>${tcText(m.t)}</div>` : ''}`; }
};
TC_KIND.voice = {
  prev: m => '🎤 Voice note' + (m.meta && m.meta.dur ? ' (' + tcaTime(m.meta.dur) + ')' : ''),
  html: (c, m) => { const f = m.meta || {}, on = TCA.playing === m.id, a = TCA.audio, pos = on && a ? a.currentTime : 0;
    return `<div class="tca_voice"><button type="button" class="tca_play" data-tcapl="${esc(m.id)}" aria-label="${on ? 'Pause' : 'Play'} voice note"${m.pend || TCA.busy[m.id] ? ' disabled' : ''}>${TCA.busy[m.id] ? '…' : on ? '⏸' : '▶'}</button><span class="tca_bar" aria-hidden="true"><i style="width:${f.dur ? Math.min(100, pos / f.dur * 100) : 0}%"></i></span><small class="tca_t">${on ? tcaTime(pos) + ' / ' : ''}${tcaTime(f.dur)}</small></div>`; }
};

/* ----- download and play (taps inside the message list; caught before the list's own "select this message") ----- */
// V1: a PDF opens in the viewer (the server gives it inline, for members of the chat only). Nothing is saved from here.
function tcaView(id) {
  const S = TC.M[TC.open], m = S && S.list.find(x => x.id === id); if (!m || m.del || m.pend) return;
  $('tcPdfTitle').textContent = (m.meta && m.meta.name) || 'PDF';
  $('tcPdfFrame').src = '/api/chat/file/' + id + '?view=1#toolbar=0&navpanes=0';
  $('tcPdfDlg').showModal();
}
$('tcPdfX').onclick = () => $('tcPdfDlg').close();
$('tcPdfDlg').addEventListener('close', () => { $('tcPdfFrame').src = 'about:blank'; }); // the PDF is let go when the viewer closes
$('tcPdfDlg').addEventListener('click', e => { if (e.target === $('tcPdfDlg')) $('tcPdfDlg').close(); });
$('tcMsgs').addEventListener('click', async e => {
  const vw = e.target.closest('[data-tcaview]'); if (vw) { e.stopPropagation(); e.preventDefault(); return tcaView(+vw.dataset.tcaview); }
  const dl = e.target.closest('[data-tcadl]'), pl = e.target.closest('[data-tcapl]'); if (!dl && !pl) return;
  e.stopPropagation(); e.preventDefault();
  const S = TC.M[TC.open], id = +(dl || pl).dataset[dl ? 'tcadl' : 'tcapl'], m = S && S.list.find(x => x.id === id); if (!m || m.del || TCA.busy[id]) return;
  if (dl) {
    TCA.busy[id] = 1; TC.sigM = ''; tcDraw();
    try { const b = await tcaBlob(id), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = (m.meta && m.meta.name) || 'file'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
    catch (x) { toast(x && x.code === 'not_found' ? 'This file is no longer there.' : x && x.code === 'unavailable' ? 'No connection. Try again.' : failMsg(x)); }
    delete TCA.busy[id]; TC.sigM = ''; return tcDraw();
  }
  const a = TCA.audio = TCA.audio || tcaAudio();
  if (TCA.playing === id) { a.pause(); TCA.playing = 0; TC.sigM = ''; return tcDraw(); }
  a.pause(); TCA.playing = 0; const chat0 = TC.open; // CT85: a note that was being fetched is played only if its chat is still the open one
  try {
    if (!TCA.urls[id]) { TCA.busy[id] = 1; TC.sigM = ''; tcDraw(); try { TCA.urls[id] = URL.createObjectURL(await tcaBlob(id, (m.meta && m.meta.mime) || 'audio/webm')); tcaUrlTrim(id); } finally { delete TCA.busy[id]; } }
    if (TC.open !== chat0) { TC.sigM = ''; return tcDraw(); } // CT85: the chat changed while the note was downloading: nothing plays in the new chat
    if (TCA.cur !== id) { a.src = TCA.urls[id]; TCA.cur = id; } // CT37: the same note resumes from its place; only another note is loaded again
    TCA.playing = id; await a.play();
  } catch (x) { TCA.playing = 0; toast(x && x.code === 'not_found' ? 'This voice note is no longer there.' : x && x.code ? failMsg(x) : 'This device cannot play this voice note.'); }
  TC.sigM = ''; tcDraw();
}, true);
function tcaAudio() {
  const a = new Audio(); a.preload = 'auto';
  // while it plays only the bar and the time are touched (the list is not drawn again)
  a.addEventListener('timeupdate', () => { const S = TC.M[TC.open], m = TCA.playing && tcShown() && S ? S.list.find(x => x.id === TCA.playing) : null;
    if (TCA.playing && (!m || m.del)) { a.pause(); TCA.playing = 0; TC.sigM = ''; if (tcShown()) tcDraw(); return; } // its chat or the Chat screen was left (or it was deleted): nothing on screen could stop it any more
    const b = $('tcMsgs').querySelector(`[data-tcapl="${TCA.playing}"]`), v = b && b.closest('.tca_voice'); if (!v) return; const d = (m && m.meta && m.meta.dur) || a.duration || 0;
    v.querySelector('.tca_bar i').style.width = (d ? Math.min(100, a.currentTime / d * 100) : 0) + '%'; v.querySelector('.tca_t').textContent = tcaTime(a.currentTime) + ' / ' + tcaTime(d); });
  const end = () => { TCA.playing = 0; TC.sigM = ''; tcDraw(); }; a.addEventListener('ended', end); a.addEventListener('error', () => { if (TCA.playing) { end(); toast('This device cannot play this voice note.'); } });
  return a;
}

/* ----- sending a file ----- */
{ const inp = document.createElement('input'); inp.type = 'file'; inp.id = 'tcaFile'; inp.hidden = true; inp.setAttribute('aria-label', 'Add file'); inp.accept = TCA.ext.map(x => '.' + x).join(','); $('tcForm').appendChild(inp);
  inp.onchange = async () => {
    const f = inp.files[0], c = TC.chats[TC.open]; inp.value = ''; if (!f || !c) return;
    if ($('tcIn').value.replace(/\r\n?/g, '\n').trim().length > 4000) return toast('The message is too long (4,000 letters at most). Shorten the caption, then add the file again.'); // the caption would be cut: say so first
    const ext = ((f.name.match(/\.([A-Za-z0-9]{1,5})$/) || [])[1] || '').toLowerCase();
    if (!TCA.ext.includes(ext)) return toast('This kind of file cannot be sent. Allowed: PDF, Excel, CSV, Word, PowerPoint, text, ZIP and photos.');
    if (f.size > TCA.max) return toast('The file is too large (3 MB at most). This one is ' + (Math.ceil(f.size / 1e4) / 100) + ' MB.'); // rounded up: a file just over the limit must not read "3 MB" or less
    if (!f.size) return toast('This file is empty.');
    try { const data = await tcaB64(f); if (TC.open !== c.id) return toast('The file was not sent: you left the chat while it was read. Open that chat and add the file again.'); // F01-007: say so, do not drop it silently
      const text = tcCut($('tcIn').value.replace(/\r\n?/g, '\n').trim(), 4000), re = TC.re; $('tcIn').value = ''; delete TC.draft[c.id]; TC.re = null; TC.ph = ''; if (typeof tcGrow === 'function') tcGrow(); // CT96: the attached photo preview is cleared with this send (it is not kept on screen)
      if (typeof tcDraw === 'function') tcDraw();
      tcPush(c.id, { kind: 'file', text, re, meta: { name: f.name, ext, size: f.size, data } }); }
    catch (x) { toast('The file could not be read.'); }
  };
  TC_BTN.push({ id: 'afile', icon: '📎', title: 'Add file', show: () => true, run: () => inp.click() }); }

/* ----- recording a voice note (only where the browser can record) ----- */
const tcaMime = () => { const M = window.MediaRecorder; if (!M || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof M.isTypeSupported !== 'function') return '';
  return ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find(t => M.isTypeSupported(t)) || ''; };
{ const bar = document.createElement('div'); bar.className = 'tcstrip tca_rec'; bar.id = 'tcaRec'; bar.hidden = true;
  bar.innerHTML = '<div><b class="tca_dot" aria-hidden="true">●</b> <span>Recording</span> <b id="tcaRecT" data-noi18n>0:00</b> <small>(2 minutes at most)</small></div><button type="button" id="tcaRecX">Cancel</button><button type="button" class="b-ind" id="tcaRecGo">Send</button>';
  $('tcForm').before(bar);
  const stop = send => { const R = TCA.rec; if (!R) return; TCA.rec = null; clearInterval(R.tick); R.send = send; try { R.mr.state !== 'inactive' ? R.mr.stop() : R.done(); } catch (e) { R.done(); } };
  async function start(c) {
    if (TCA.rec) return; const mime = tcaMime(); if (!mime) return;
    let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { return toast(e && e.name === 'NotAllowedError' ? 'The microphone is not allowed. Allow it for this site in the browser settings, then try again.' : 'No microphone was found.'); }
    if (TC.open !== c.id || TCA.rec) return stream.getTracks().forEach(t => t.stop());
    if (TCA.audio) { TCA.audio.pause(); TCA.playing = 0; }
    const parts = [], R = TCA.rec = { c: c.id, t0: Date.now(), send: false, re: TC.re };
    try { R.mr = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 }); } catch (e) { TCA.rec = null; stream.getTracks().forEach(t => t.stop()); return toast('This browser cannot record a voice note.'); }
    R.mr.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
    R.done = async () => {
      stream.getTracks().forEach(t => t.stop()); bar.hidden = true; $('tcForm').hidden = false;
      if (!R.send) return; const dur = Math.round((R.t1 - R.t0) / 1000), blob = new Blob(parts, { type: mime.split(';')[0] });
      if (dur < 1 || !blob.size) return toast('The recording was too short.');
      if (blob.size > TCA.vmax) return toast('The voice note is too long to send.');
      try { const data = await tcaB64(blob); if (R.re && TC.re === R.re) TC.re = null; tcPush(R.c, { kind: 'voice', re: R.re, meta: { dur: Math.min(dur, TCA.secs), mime: mime.split(';')[0], size: blob.size, data } }); } catch (e) { toast('The recording could not be read.'); }
    };
    R.mr.onstop = () => { R.t1 = R.t1 || Date.now(); R.done(); };
    R.mr.start(1000); $('tcaRecT').textContent = '0:00'; bar.hidden = false; $('tcForm').hidden = true; if (typeof tcSize === 'function') tcSize();
    R.tick = setInterval(() => { const s = (Date.now() - R.t0) / 1000; $('tcaRecT').textContent = tcaTime(s); if (s >= TCA.secs) { R.t1 = Date.now(); toast('2 minutes reached: the voice note was sent.'); stop(true); } else if (TC.open !== R.c || !tcShown()) stop(false); }, 250);
  }
  $('tcaRecX').onclick = () => stop(false);
  $('tcaRecGo').onclick = () => { if (TCA.rec) TCA.rec.t1 = Date.now(); stop(true); };
  addEventListener('pagehide', () => stop(false));
  TC_BTN.push({ id: 'avoice', icon: '🎤', title: 'Record a voice note', show: () => !!tcaMime(), run: c => start(c) }); }
