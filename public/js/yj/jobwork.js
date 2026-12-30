/* YJ screens: jobwork
   Job Out, Job Receive, Jobber Bills. Ported from the approved mockup (yj-ui/js/app.js: mill outward / RFD / bill patterns).
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ, C = YJ.calc;
  const MONEY = () => YJ.canMoney();
  const WRITE = () => YJ.canWrite();
  const rs = p => YJ.rs(p || 0), mt = m => YJ.mtr(m || 0), dmy = d => YJ.dmy(d);
  const pill = (t, cls) => YJ.chip(t, cls || 'rt-mut');
  const pc = bp => (bp == null ? '<span class="note">open</span>' : YJ.pct(bp));
  YJ.STATUS = Object.assign(YJ.STATUS, { 'At Job': 'st-org', Part: 'rt-ch', Closed: 'rt-grn', Open: 'rt-amb', Cancelled: 'rt-mut', Unpaid: 'rt-red', 'Part Paid': 'rt-amb', Paid: 'rt-grn' });
  const JOB_CSS = '.jw-rowdim td{color:var(--mute)}.jw-tp{width:110px;text-align:right}.jw-warn{color:var(--red)}.jw-ok{color:#166534}';
  YJ.css('jobwork', JOB_CSS);

  /* ---------- small helpers ---------- */
  const gsel = (list, sel, label, blank) => YJ.opts(list, sel, label, blank);
  const jobbers = () => YJ.parties('jobber');
  const procs = () => (YJ.boot.processes || []).filter(p => p.for_type === 'job' && p.active !== 0);
  const designs = () => (YJ.boot.designs || []).filter(d => d.active !== 0);
  const godowns = () => (YJ.boot.godowns || []).filter(g => g.active !== 0);
  const racks = gid => (YJ.boot.racks || []).filter(r => r.active !== 0 && (!gid || r.godown_id === gid));
  const challanStatus = s => (s === 'closed' ? 'Closed' : s === 'part' ? 'Part' : 'Open');
  const billState = b => (b.cancelled ? 'Cancelled' : b.pay_status || 'Unpaid');
  const waText = (o) => `Namaste ${o.name || ''},\n${o.body}\nRegards, ${(YJ.boot.company || {}).name || 'YAMUNAJI CREATION'}`;
  function fail(d, e) { YJ.dlgError(d, (e && e.message) || 'Something went wrong'); }
  function warnBox(list) { return list && list.length ? list.map(w => `<div class="jw-warn">${esc(w)}</div>`).join('') : ''; }
  async function withBusy(btn, d, fn) { return YJ.busy(btn, async () => { try { return await fn(); } catch (e) { fail(d, e); if (e.status === 401) throw e; return undefined; } }); }

  /* ================= JOB OUT ================= */
  YJ.screen('job/out', {
    title: 'Job Out',
    async render(el, ctx) {
      const st = ctx.state; st.v = st.v || 'challans'; st.st = st.st || 'all'; st.q = st.q || '';
      const [list, pend] = await Promise.all([YJ.get('job/challans', { from: ctx.period.from, to: ctx.period.to }), YJ.get('job/pending')]);
      const rows = list.rows, k = list.kpi;
      const kv = (x) => x;
      ctx.actions({
        newOut: () => openNew(ctx),
        view: id => openView(id, ctx),
        recv: id => openReceive({ challan_id: id }, ctx),
        print: id => printChallan(id),
        wa: id => whatsChallan(id),
        xls: () => exportOut(ctx)
      });
      ctx.draw(() => { el.innerHTML = (() => {
        const cards = YJ.kpis([
          { l: 'Job Challans Open', v: k.open, s: 'Open or Part', c: 'c-amb', go: 'job/out?st=open' },
          { l: 'Mtr at Jobber', v: mt(k.at_jobber_mtr) + ' <em>mtr</em>', s: 'sent minus received', c: 'c-org' },
          { l: 'Expected date passed', v: k.expected_over, s: 'open challans', c: 'c-red' },
          { l: 'Over ' + k.alert_days + ' days (alert)', v: k.alert, s: 'Counts in ITC-04 at ' + k.limit_days + ' days', c: 'c-grn' }
        ], 'six');
        const tabs = YJ.seg('v', [['challans', 'Job Challans', rows.length], ['pending', 'Pending at Jobber (rolls)', pend.rows.length]], st.v);
        if (st.v === 'pending') return cards + pendingView(ctx, pend, st, tabs);
        let list2 = rows.filter(r => st.st === 'all' || (st.st === 'open' ? r.status !== 'closed' : r.status === 'closed'));
        list2 = list2.filter(r => YJ.hit(st.q, r.challan_no, YJ.partyName(r.jobber_id), r.process_name, r.design_no));
        const cols = [
          { k: 'no', l: 'Job Challan No', v: r => r.challan_no, r: r => `<a class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.challan_no)}</a>` },
          { k: 'date', l: 'Date', v: r => r.date, r: r => dmy(r.date) },
          { k: 'jb', l: 'Jobber', v: r => YJ.partyName(r.jobber_id), r: r => esc(YJ.partyName(r.jobber_id)) },
          { k: 'pr', l: 'Process', v: r => r.process_name || '', r: r => esc(r.process_name || '—') },
          { k: 'ds', l: 'Design No', v: r => r.design_no || r.design_text || '', r: r => esc(r.design_no || r.design_text || '—') },
          { k: 'rl', l: 'Rolls', n: 1, v: r => r.roll_count, r: r => r.roll_count },
          { k: 'sent', l: 'Sent Mtr', n: 1, v: r => r.sent_mtr, r: r => mt(r.sent_mtr) },
          { k: 'recv', l: 'Received Mtr', n: 1, v: r => r.received_mtr, r: r => mt(r.received_mtr) },
          { k: 'bal', l: 'Balance', n: 1, v: r => r.balance_mtr, r: r => mt(r.balance_mtr) },
          { k: 'rate', l: 'Rate', n: 1, money: 1, v: r => r.rate, r: r => rs(r.rate) },
          { k: 'days', l: 'Days', n: 1, v: r => r.days, r: r => `${r.days}${r.alert ? ' ' + pill('Alert', 'rt-red') : ''}` },
          { k: 'ew', l: 'E-way', v: r => r.eway_no || '', r: r => (r.eway_no ? esc(r.eway_no) : r.eway_needed ? pill('Needed', 'rt-amb') : '<span class="note">—</span>') },
          { k: 'stt', l: 'Status', v: r => challanStatus(r.status), r: r => YJ.status(challanStatus(r.status)) },
          { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button>${r.status !== 'closed' && WRITE() ? `<button class="b-grn" data-act="recv" data-id="${esc(r.id)}">Receive</button>` : ''}<button data-act="print" data-id="${esc(r.id)}">Print</button><button data-act="wa" data-id="${esc(r.id)}">WhatsApp</button></div>` }
        ];
        const toolbar = `<div class="tool card">${tabs}${YJ.search('q', st.q, 'Search challan, jobber, process, design')}
          <div class="acts">${YJ.seg('st', [['all', 'All'], ['open', 'Open / Part'], ['closed', 'Closed']], st.st, 'inline')}</div>
          <div class="sp"><button data-act="xls">Export Excel</button>${WRITE() ? '<button class="b-ind" data-act="newOut">+ New Job Out</button>' : ''}</div></div>`;
        return cards + toolbar + `<div class="card">${YJ.table('job-out', cols, list2, { empty: rows.length ? 'No challan matches the filter.' : 'No job challan yet. Send finish rolls to a jobber with + New Job Out.' })}</div>`
          + `<p class="note" style="margin-top:8px">Balance = sent minus received. Shortage is counted only after the challan is closed. Rows over ${k.alert_days} days show Alert.</p>`;
      })(); });
    }
  });
  function pendingView(ctx, pend, st, tabs) {
    const cols = [
      { k: 'ch', l: 'Job Challan', v: r => r.challan_no, r: r => `<a class="lnk" data-act="view" data-id="${esc(r.challan_id)}">${esc(r.challan_no)}</a>` },
      { k: 'jb', l: 'Jobber', v: r => r.jobber_name || '', r: r => esc(r.jobber_name || '—') },
      { k: 'rl', l: 'Roll No', v: r => r.roll_no, r: r => esc(r.roll_no) },
      { k: 'mt', l: 'Mtr', n: 1, v: r => r.mtr, r: r => mt(r.mtr) },
      { k: 'dt', l: 'Sent On', v: r => r.date, r: r => dmy(r.date) },
      { k: 'ex', l: 'Expected', v: r => r.expected_date || '', r: r => (r.expected_date ? (r.expected_over ? pill(dmy(r.expected_date), 'rt-red') : dmy(r.expected_date)) : '—') },
      { k: 'dy', l: 'Days', n: 1, v: r => r.days, r: r => `${r.days}${r.alert ? ' ' + pill(r.over_limit ? 'Over limit' : 'Alert', 'rt-red') : ''}` },
      { k: 'vl', l: 'Value', n: 1, money: 1, v: r => r.value, r: r => rs(r.value) }
    ];
    const rows = pend.rows.filter(r => YJ.hit(st.q, r.roll_no, r.challan_no, r.jobber_name));
    const total = pend.rows.reduce((t, r) => t + r.mtr, 0);
    return `<div class="tool card">${tabs}<p class="note" style="margin:0">Rolls with a jobber now. Alert at ${pend.alert_days} days, limit ${pend.limit_days} days (ITC-04).</p></div>
      <div class="card">${YJ.table('job-pend', cols, rows, { empty: 'No roll is at a jobber.', foot: [null, null, `${rows.length} rolls`, mt(rows.reduce((t, r) => t + r.mtr, 0)), null, null, null, rs(rows.reduce((t, r) => t + r.value, 0))] })}</div>`
      + `<p class="note" style="margin-top:8px">Total at jobber ${mt(total)} mtr.</p>`;
  }
  function exportOut(ctx) {
    const t = YJ.tableData('job-out'); if (!t.body.length) { YJ.toast('Nothing to export'); return; }
    YJ.exportExcel('Job Out', t.head, t.body);
  }

  /* ---- New Job Out popup ---- */
  async function openNew(ctx, pre) {
    if (!WRITE()) return;
    const init = await YJ.get('job/challans/defaults', { date: YJ.today() });
    let rolls = [];
    const d = YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>+ New Job Out</h2><p class="note">Pick Free rolls on the right. Rate and allowed shortage come from the jobber master.</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid"><div class="yjleft"><div class="fgrid">
        <label>Job Challan No <input value="${esc(init.no)}" readonly class="auto"></label>
        <label>Date <input type="date" name="date" value="${YJ.today()}" data-req></label>
        <label>Jobber ${YJ.partyPicker('jobber_id', 'jobber', '', { required: true, placeholder: 'Search jobber' })}</label>
        <label>Process <select name="process_id" data-proc>${gsel(procs(), '', p => p.name, '— choose —')}</select></label>
        <label>Design No <select name="design_id">${gsel(designs(), '', d => d.design_no + (d.name ? ' · ' + d.name : ''), '— none —')}</select></label>
        <label>Design text <input name="design_text" placeholder="as printed on the job slip"></label>
        ${MONEY() ? `<label>Rate per mtr (Rs) <input name="rate" data-t="money" data-rate inputmode="decimal"></label><label>Rate basis <select name="rate_basis"><option value="grey">On sent mtr</option><option value="finish">On received mtr</option></select></label>` : ''}
        <label>Allowed Shortage % <input name="allowed_shortage_bp" data-t="pct" data-allowed inputmode="decimal"></label>
        <label>Expected Date <input type="date" name="expected_date"></label>
        <label>E-way Bill No <input name="eway_no" placeholder="EWB number (sample)"></label>
        <label>Vehicle <input name="vehicle"></label>
        <label class="w2">Remarks <input name="remarks"></label>
      </div></div>
      <div class="yjright"><div class="card"><div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Free rolls in finish stock</h3></div>
        <div style="padding:6px 12px">${YJ.search('pick', '', 'Search roll, quality, colour')}</div>
        <div class="scroll" style="max-height:44vh" data-rollbox><p class="note" style="padding:10px">Loading…</p></div></div></div></div>
      <p class="yjerr" data-err></p>
      <div class="foot"><div class="l yjtotals" data-totals><span>Rolls <b data-o="n">0</b></span> <span>Sent Mtr <b data-o="mtr">0.00</b></span>${MONEY() ? ' <span>Value Rs <b data-o="val">0.00</b></span>' : ''} <span data-o="wr" class="jw-warn"></span></div>
        <button data-close>Cancel</button><button class="b-ind" data-act="save">Save Job Out</button></div></div>`,
      { cls: 'big', onInput: recalc, actions: { save: (btn, dd) => withBusy(btn, dd, () => saveNew(dd, ctx)) } });
    try { rolls = (await YJ.get('job/challans/free-rolls')).rows; } catch (e) { fail(d, e); }
    const box = d.querySelector('[data-rollbox]');
    function drawRolls(q) {
      const list = rolls.filter(r => YJ.hit(q, r.roll_no, r.barcode, YJ.qualityName(r.quality_id), YJ.colourName(r.colour_id), r.rfd_lot_no));
      box.innerHTML = YJ.table('jobpick', [
        { k: 'ck', l: 'Pick', c: 1, x: false, r: r => `<input type="checkbox" data-pick="${esc(r.id)}">` },
        { k: 'rl', l: 'Roll No', r: r => `<b>${esc(r.roll_no)}</b>` },
        { k: 'ql', l: 'Quality · Colour', r: r => esc(YJ.qualityName(r.quality_id) + (YJ.colourName(r.colour_id) ? ' · ' + YJ.colourName(r.colour_id) : '')) },
        { k: 'mt', l: 'Mtr', n: 1, r: r => mt(r.mtr) },
        { k: 'gr', l: 'Grade', r: r => esc(r.grade || '—') },
        { k: 'rk', l: 'Rack', r: r => esc(YJ.rackName(r.rack_id) || '—') }
      ], list, { max: '44vh', empty: 'No Free roll in finish stock.' });
    }
    drawRolls('');
    d.addEventListener('input', e => { if (e.target.matches('[name="pick"]') || e.target.dataset.search === 'pick' || e.target.id === 'yjq-pick') drawRolls(e.target.value); });
    box.addEventListener('change', () => recalc(d));
    YJ.pickValue(d, 'jobber_id', '');
    d.addEventListener('change', e => { if (e.target.name === 'jobber_id') onJobber(d); });
    d.addEventListener('change', e => { if (e.target.name === 'process_id') onJobber(d); });
    d._pick = (id, v) => { if (v) {} };
    d.dataset.init = '1';
    recalc(d);
    function recalc(dd) {
      const picks = Array.from(dd.querySelectorAll('[data-pick]:checked')), ids = new Set(picks.map(x => x.dataset.pick));
      const sel = rolls.filter(r => ids.has(r.id));
      const mtr = sel.reduce((t, r) => t + r.mtr, 0), val = sel.reduce((t, r) => t + C.amt(r.mtr, r.cost_rate), 0);
      const o = k => dd.querySelector(`[data-o="${k}"]`);
      if (o('n')) o('n').textContent = sel.length; if (o('mtr')) o('mtr').textContent = mt(mtr); if (o('val')) o('val').textContent = rs(val);
      const ew = Number(init.eway_limit);
      const w = dd.querySelector('[data-o="wr"]'); if (w) w.textContent = val > ew && !(dd.querySelector('[name="eway_no"]') || {}).value ? 'Above Rs ' + C.fmtRs(ew) + ': E-way Bill No is needed' : '';
    }
    async function onJobber(dd) {
      const jid = (dd.querySelector('[name="jobber_id"]') || {}).value, pid = (dd.querySelector('[name="process_id"]') || {}).value;
      if (!jid) return;
      const x = await YJ.get('job/challans/defaults', { jobber_id: jid, process_id: pid || undefined, date: (dd.querySelector('[name="date"]') || {}).value || YJ.today() });
      const al = dd.querySelector('[data-allowed]'); if (al && !al.dataset.touched) al.value = YJ.inVal(x.allowed_shortage_bp);
      const rt = dd.querySelector('[data-rate]'); if (rt && x.rate != null && !rt.dataset.touched) rt.value = YJ.inVal(x.rate);
      const rb = dd.querySelector('[name="rate_basis"]'); if (rb && x.rate_basis) rb.value = x.rate_basis;
    }
    d.addEventListener('input', e => { if (e.target.matches('[data-allowed],[data-rate]')) e.target.dataset.touched = '1'; });
    d.querySelector('[data-pickq]') && d.querySelector('[data-pickq]').addEventListener('blur', () => setTimeout(() => onJobber(d), 150));
    d.addEventListener('mousedown', e => { if (e.target.closest && e.target.closest('[data-pickid]')) setTimeout(() => onJobber(d), 0); });
    d._recalc = recalc;
    return d;
  }
  async function saveNew(d, ctx) {
    const f = YJ.formData(d), ids = Array.from(d.querySelectorAll('[data-pick]:checked')).map(x => x.dataset.pick);
    if (!f.jobber_id) throw new Error('Choose a jobber');
    if (!ids.length) throw new Error('Pick at least one Free roll');
    const r = await YJ.post('job/challans', { ...f, roll_ids: ids });
    YJ.closeDialog(); YJ.toast('Saved ' + r.challan_no + ' · ' + mt(r.sent_mtr) + ' mtr at jobber' + (r.warnings && r.warnings.length ? ' · ' + r.warnings[0] : ''));
    if (ctx) ctx.reload();
    return r;
  }

  /* ---- View / edit / actions on one challan ---- */
  async function openView(id, ctx) {
    const v = await YJ.get('job/challans/' + encodeURIComponent(id));
    const c = v.challan, cancelled = !!c.cancelled, st = challanStatus(c.status);
    const rowsHtml = v.items.map(i => `<tr class="${i.received ? 'jw-rowdim' : ''}"><td>${esc(i.roll_no)}</td><td>${esc(YJ.qualityName(i.quality_id))}</td><td class="n">${mt(i.mtr)}</td><td class="n">${i.received ? mt(i.received_mtr) : '—'}</td><td>${i.received ? esc(i.receipt_no) + ' · ' + dmy(i.receipt_date) : pill('At jobber', 'st-org')}</td></tr>`).join('');
    const rec = v.receipts.map(r => `<tr><td><a class="lnk" data-act="rview" data-id="${esc(r.id)}">${esc(r.receipt_no)}</a></td><td>${dmy(r.date)}</td><td>${esc(r.suffix)}</td><td>${esc(r.mode === 'close' ? 'Close' : 'Part')}</td><td class="n">${mt(r.received_mtr)}</td></tr>`).join('');
    const d = YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>${esc(c.challan_no)} ${cancelled ? pill('Cancelled', 'rt-mut') : YJ.status(st)}</h2><p class="note">${esc(YJ.partyName(c.jobber_id))} · ${dmy(c.date)}${c.process_name ? ' · ' + esc(c.process_name) : ''}</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid"><div class="yjleft"><div class="card pad"><div class="fgrid">
        <div><small class="note">Sent Mtr</small><div><b>${mt(c.sent_mtr)}</b></div></div>
        <div><small class="note">Received Mtr</small><div><b>${mt(c.received_mtr)}</b></div></div>
        <div><small class="note">Balance at jobber</small><div><b>${mt(c.balance_mtr)}</b></div></div>
        <div><small class="note">Shortage</small><div>${c.status === 'closed' ? `<b>${mt(c.short_mtr)} mtr</b> · ${pc(c.short_bp)} ${c.over ? pill('Above allowed', 'rt-red') : pill('Within allowed ' + YJ.pct(c.allowed_shortage_bp), 'rt-grn')}` : '<span class="note">counted after close</span>'}</div></div>
        ${MONEY() ? `<div><small class="note">Rate</small><div>Rs ${rs(c.rate)} per mtr (${c.rate_basis === 'finish' ? 'received' : 'sent'} mtr)</div></div><div><small class="note">Job value (sent)</small><div>Rs ${rs(c.sent_value)}</div></div>` : ''}
        <div><small class="note">Expected back</small><div>${c.expected_date ? dmy(c.expected_date) : '—'}${c.expected_over && c.status !== 'closed' ? ' ' + pill('Passed', 'rt-red') : ''}</div></div>
        <div><small class="note">Days out</small><div>${c.days}${c.alert ? ' ' + pill('Alert', 'rt-red') : ''}</div></div>
        <div><small class="note">E-way Bill</small><div>${c.eway_no ? esc(c.eway_no) : pill('Missing', 'rt-amb')}</div></div>
        <div><small class="note">Vehicle</small><div>${esc(c.vehicle || '—')}</div></div>
        <div class="w2"><small class="note">Remarks</small><div>${esc(c.remarks || '—')}</div></div>
      </div></div>
      <div class="card" style="margin-top:10px">${`<div class="scroll" style="max-height:34vh"><table><thead><tr><th>Roll No</th><th>Quality</th><th class="n">Sent Mtr</th><th class="n">Received Mtr</th><th>Receipt</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`}</div>
      <div class="card" style="margin-top:10px"><div class="head2" style="margin:0;padding:8px 12px"><h3 style="margin:0">Receipts</h3></div>${rec ? `<div class="scroll" style="max-height:20vh"><table><thead><tr><th>Receipt</th><th>Date</th><th>Lot suffix</th><th>Mode</th><th class="n">Mtr</th></tr></thead><tbody>${rec}</tbody></table></div>` : '<p class="note" style="padding:8px 12px">No goods back yet.</p>'}</div>
      </div><div class="yjright"><div class="card pad">
        <div class="acts" style="flex-wrap:wrap">
          <button data-act="print">Print challan</button><button data-act="wa">WhatsApp</button>
          ${WRITE() && !cancelled && c.status !== 'closed' ? '<button class="b-grn" data-act="recv">+ Job Receive</button>' : ''}
          ${WRITE() && !cancelled && c.status !== 'closed' && !c.bill_id ? '<button data-act="close">Close Challan</button>' : ''}
          ${WRITE() && !cancelled && c.status === 'closed' && !c.bill_id ? '<button data-act="reopen">Reopen</button>' : ''}
          ${WRITE() && !cancelled ? '<button data-act="eway">E-way Bill No</button>' : ''}
          ${WRITE() && !cancelled && !v.receipts.length && c.status === 'open' ? '<button class="b-red" data-act="cancel">Cancel challan</button>' : ''}
        </div>
        <p class="note" style="margin-top:12px">Rolls go back to Finish stock when received. Shortage uses one formula: sent minus received, counted only after close. Bills: ${c.bill_id ? 'entered' : 'not yet'}.</p>
        ${v.debit_notes.count ? `<p class="note">Debit notes on this challan: ${v.debit_notes.count}${MONEY() ? ' · Rs ' + rs(v.debit_notes.total) : ''}</p>` : ''}
      </div></div></div>
      <div class="foot"><button data-close>Close</button></div></div>`,
      { cls: 'big', actions: {
        print: () => printChallan(id), wa: () => whatsChallan(id),
        recv: () => { YJ.closeDialog(); openReceive({ challan_id: id }, ctx); },
        rview: (b) => { openReceipt(b.dataset.id, ctx); },
        close: async () => { if (!(await YJ.confirm('Close this challan? Metres still at the jobber become shortage (sent minus received).', { ok: 'Close challan', danger: true }))) return; await YJ.post('job/challans/' + id + '/close', { date: YJ.today() }); YJ.closeDialog(); YJ.toast('Challan closed'); if (ctx) ctx.reload(); },
        reopen: async () => { await YJ.post('job/challans/' + id + '/reopen', {}); YJ.closeDialog(); YJ.toast('Challan reopened'); if (ctx) ctx.reload(); },
        eway: async () => { const v2 = await YJ.ask('E-way Bill No', { label: 'E-way Bill No', value: c.eway_no || '' }); if (v2 == null) return; await YJ.post('job/challans/' + id + '/eway', { eway_no: v2 }); YJ.closeDialog(); YJ.toast('E-way Bill No saved'); if (ctx) ctx.reload(); },
        cancel: async () => { const r = await YJ.ask('Reason for cancelling', { label: 'Reason', required: true }); if (r == null) return; await YJ.post('job/challans/' + id + '/cancel', { reason: r }); YJ.closeDialog(); YJ.toast('Challan cancelled, rolls back in finish stock'); if (ctx) ctx.reload(); }
      } });
    return d;
  }

  /* ---- printable challan (A4) ---- */
  async function printChallan(id) {
    const v = await YJ.get('job/challans/' + encodeURIComponent(id));
    const c = v.challan, j = v.jobber || {};
    const rowsH = v.items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.roll_no)}</td><td>${esc(YJ.qualityName(i.quality_id))}</td><td>${esc(YJ.colourName(i.colour_id) || i.colour_text || '')}</td><td class="r">${mt(i.mtr)}</td></tr>`).join('');
    const html = `<div class="paper">${YJ.paperHead('Job Challan')}
      <div class="pp-meta"><div><div class="pp-lbl">Jobber</div><div class="pp-party">${esc(j.name || '')}</div><div>${esc([j.address, j.city].filter(Boolean).join(', '))}</div><div>${j.gstin ? 'GSTIN: ' + esc(j.gstin) : ''}</div></div>
        <div class="pp-right"><div><span class="pp-lbl">Challan No</span><b>${esc(c.challan_no)}</b></div><div><span class="pp-lbl">Date</span>${dmy(c.date)}</div><div><span class="pp-lbl">Process</span>${esc(c.process_name || '—')}</div><div><span class="pp-lbl">Design</span>${esc(c.design_no || c.design_text || '—')}</div><div><span class="pp-lbl">Expected back</span>${c.expected_date ? dmy(c.expected_date) : '—'}</div><div><span class="pp-lbl">E-way Bill</span>${esc(c.eway_no || '—')}</div><div><span class="pp-lbl">Vehicle</span>${esc(c.vehicle || '—')}</div></div></div>
      <table class="pp-tbl"><thead><tr><th style="width:40px">#</th><th>Roll No</th><th>Quality</th><th>Colour / Shade</th><th class="r">Mtr</th></tr></thead><tbody>${rowsH}</tbody>
        <tfoot><tr class="pp-tot"><td></td><td>${v.items.length} rolls</td><td></td><td></td><td class="r">${mt(c.sent_mtr)} mtr</td></tr></tfoot></table>
      ${c.remarks ? `<p class="pp-nar">Remarks: ${esc(c.remarks)}</p>` : ''}
      <div class="pp-end"><div class="pp-terms">Goods sent for processing. Return within one year. Shortage above the allowed % is charged as per the job rate.</div><div class="pp-sign">For ${esc((YJ.boot.company || {}).name || 'YAMUNAJI CREATION')}<div class="pp-signline">Authorised signatory</div></div></div>
      ${YJ.paperFoot()}</div>`;
    YJ.paper(html, { title: 'Job Challan ' + c.challan_no, wa: { phone: j.phone, text: waText({ name: j.name, body: 'Job challan ' + c.challan_no + ' dated ' + dmy(c.date) + ': ' + mt(c.sent_mtr) + ' mtr sent for processing.' }) } });
  }
  async function whatsChallan(id) {
    const v = await YJ.get('job/challans/' + encodeURIComponent(id)), c = v.challan, j = v.jobber || {};
    const text = waText({ name: j.name, body: 'Job challan ' + c.challan_no + ' dated ' + dmy(c.date) + ': ' + v.items.length + ' rolls, ' + mt(c.sent_mtr) + ' mtr. Please confirm receipt.' });
    YJ.dialog(`<div class="dlg"><div class="head2"><h2>WhatsApp to jobber</h2><button data-close class="xs">Close</button></div>${YJ.waPreview({ name: j.name, phone: j.phone, text, file: c.challan_no + '.pdf', fileInfo: 'Print the challan and attach the PDF' })}<div class="foot"><button data-close>Close</button><button class="b-grn" data-act="go">Open WhatsApp</button></div></div>`, { cls: 'sm', actions: { go: () => YJ.whatsapp(j.phone, text) } });
  }

  /* ================= JOB RECEIVE ================= */
  YJ.screen('job/receive', {
    title: 'Job Receive',
    async render(el, ctx) {
      const st = ctx.state; st.q = st.q || ''; st.f = st.f || (ctx.query.f || 'all');
      const data = await YJ.get('job/receipts', { from: ctx.period.from, to: ctx.period.to });
      const k = data.kpi;
      ctx.actions({ newRecv: () => openReceive({}, ctx), view: id => openReceipt(id, ctx), xls: () => { const t = YJ.tableData('job-recv'); YJ.exportExcel('Job Receive', t.head, t.body); } });
      ctx.draw(() => { el.innerHTML = (() => {
        const cards = YJ.kpis([
          { l: 'Received this period', v: mt(k.received_mtr) + ' <em>mtr</em>', s: k.receipts + ' receipts', c: 'c-grn' },
          { l: 'Pending at Jobber', v: mt(k.pending_mtr) + ' <em>mtr</em>', s: k.pending_challans + ' open challans', c: 'c-amb' },
          { l: 'Avg Shortage %', v: k.avg_short_bp == null ? '—' : YJ.pct(k.avg_short_bp), s: k.closed + ' closed challans', c: 'c-blu' },
          { l: 'Above allowed', v: k.over, s: 'closed challans', c: 'c-red' },
          { l: 'Re-check pending', v: k.recheck_rolls + ' <em>rolls</em>', s: 'at checking', c: 'c-org' }
        ], 'six');
        let rows = data.rows.filter(r => st.f === 'all' || (st.f === 'part' ? !r.is_last || r.mode !== 'close' : r.mode === 'close'));
        rows = rows.filter(r => YJ.hit(st.q, r.receipt_no, r.challan_no, r.jobber_name, r.design_nos));
        const cols = [
          { k: 'no', l: 'Receive No', v: r => r.receipt_no, r: r => `<a class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.receipt_no)}</a>${r.cancelled ? ' ' + pill('Cancelled', 'rt-mut') : ''}` },
          { k: 'dt', l: 'Date', v: r => r.date, r: r => dmy(r.date) },
          { k: 'jb', l: 'Jobber', v: r => r.jobber_name || '', r: r => esc(r.jobber_name || '—') },
          { k: 'ch', l: 'Job Challan No', v: r => r.challan_no, r: r => esc(r.challan_no) + (r.suffix ? ' <span class="note">-' + esc(r.suffix) + '</span>' : '') },
          { k: 'ds', l: 'Design', v: r => r.design_nos || '', r: r => esc(r.design_nos || r.design_text || '—') },
          { k: 'rl', l: 'Rolls', n: 1, v: r => r.roll_count, r: r => r.roll_count },
          { k: 'sm', l: 'Sent Mtr', n: 1, v: r => r.sent_mtr, r: r => mt(r.sent_mtr) },
          { k: 'rm', l: 'Received Mtr', n: 1, v: r => r.received_mtr, r: r => mt(r.received_mtr) },
          { k: 'sh', l: 'Shortage Mtr', n: 1, v: r => (r.short_mtr == null ? -1 : r.short_mtr), r: r => (r.short_mtr == null ? '<span class="note">open</span>' : mt(r.short_mtr)) },
          { k: 'sp', l: 'Shortage %', n: 1, v: r => (r.short_bp == null ? -1 : r.short_bp), r: r => (r.short_bp == null ? '<span class="note">open</span>' : chipShort(r)) },
          { k: 'rc', l: 'Re-check', v: r => (r.recheck ? 1 : 0), r: r => (r.recheck ? pill('Yes', 'rt-amb') : '<span class="note">No</span>') },
          { k: 'stt', l: 'Status', v: r => (r.cancelled ? 'Cancelled' : r.mode === 'close' ? 'Closed' : 'Part'), r: r => YJ.status(r.cancelled ? 'Cancelled' : r.mode === 'close' ? 'Closed' : 'Part') },
          { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button></div>` }
        ];
        const toolbar = `<div class="tool card">${YJ.seg('f', [['all', 'All', data.rows.length], ['part', 'Part'], ['close', 'Closed']], st.f)}${YJ.search('q', st.q, 'Search receive, challan, jobber, design')}
          <div class="sp"><button data-act="xls">Export Excel</button>${WRITE() ? '<button class="b-ind" data-act="newRecv">+ Job Receive</button>' : ''}</div></div>`;
        return cards + toolbar + `<div class="card">${YJ.table('job-recv', cols, rows, { empty: 'No job receive yet.' })}</div>`
          + `<p class="note" style="margin-top:8px">Shortage is counted only when the challan is closed, with the same formula as at the mill. Rows above the allowed % are red.</p>`;
      })(); });
    }
  });
  function chipShort(r) { return YJ.chip(YJ.pct(r.short_bp), r.over ? 'rt-red' : 'rt-grn'); }

  /* ---- Job Receive popup ---- */
  async function openReceive(pre, ctx) {
    if (!WRITE()) return;
    const open = await YJ.get('job/receipts/open', { date: YJ.today() });
    if (!open.challans.length) { YJ.toast('No job challan is waiting for goods back'); return; }
    const first = open.challans.find(c => c.id === pre.challan_id) || open.challans[0];
    let cur = null, detail = null; // before the popup: its first draw runs while the dialog is being made
    const d = YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>+ Job Receive</h2><p class="note">Goods back from the jobber. Part receive or close. Shortage is counted only when the challan is closed.</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid"><div class="yjleft"><div class="fgrid">
        <label class="w2">Against Job Challan <select name="challan_id" data-chal>${gsel(open.challans, first.id, c => c.challan_no + ' · ' + (c.jobber_name || '') + ' · balance ' + C.fmtMtr(c.balance_mtr) + ' mtr')}</select></label>
        <label>Receive Date <input type="date" name="date" value="${YJ.today()}"></label>
        <label>Jobber Challan No <input name="jobber_challan_no" placeholder="jobber's own slip no"></label>
        <label>Part Receive or Close <select name="mode"><option value="part">Part Receive</option><option value="close">Close Challan</option></select></label>
        <label>Godown <select name="godown_id" data-gd>${gsel(godowns(), '', g => g.name, '— keep —')}</select></label>
        <label>Rack <select name="rack_id" data-rk>${gsel(racks(''), '', r => r.name, '— keep —')}</select></label>
        <label>Design (all rolls) <select name="design_id">${gsel(designs(), '', x => x.design_no + (x.name ? ' · ' + x.name : ''), '— as sent —')}</select></label>
        <label>Remarks <input name="remarks"></label>
      </div>
      <div class="card pad" style="margin-top:10px"><div class="fgrid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
        <div><small class="note">Received this time</small><div><b data-o="this">0.00</b> mtr</div></div>
        <div><small class="note">Total received (all parts)</small><div><b data-o="tot">0.00</b> mtr</div></div>
        <div><small class="note">Balance still at jobber</small><div><b data-o="bal">0.00</b> mtr</div></div>
        <div><small class="note">Shortage (closed only)</small><div><b data-o="short">open</b></div></div></div></div>
      </div>
      <div class="yjright"><div class="card"><div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Rolls at jobber</h3></div>
        <div class="scroll" style="max-height:44vh" data-rollbox></div></div></div></div>
      <p class="yjerr" data-err></p>
      <div class="foot"><p class="note" data-o="warn" style="margin:0;color:var(--red)"></p><button data-close>Cancel</button><button class="b-grn" data-act="save">Save Receive</button></div></div>`,
      { cls: 'big', onInput: draw, actions: { save: (btn, dd) => withBusy(btn, dd, () => saveReceive(dd, ctx)) } });
    async function load(cid) {
      cur = open.challans.find(c => c.id === cid) || first;
      const x = await YJ.get('job/receipts/open', { challan_id: cid, date: YJ.today() });
      detail = x.rolls || []; const bx = d.querySelector('[data-rollbox]'); if (bx) bx.removeAttribute('data-drawn'); draw(d);
    }
    d.addEventListener('change', e => { if (e.target.name === 'challan_id') load(e.target.value); });
    d.addEventListener('change', e => { if (e.target.name === 'mode' || e.target.name === 'godown_id') { if (e.target.name === 'godown_id') { const rk = d.querySelector('[data-rk]'); rk.innerHTML = gsel(racks(e.target.value), '', r => r.name, '— keep —'); } draw(d); } });
    function rowHtml(r, i) {
      return `<tr data-roll="${esc(r.roll_id)}" data-sent="${Number(r.sent_mtr) || 0}"><td class="c">${i + 1}</td><td><b>${esc(r.roll_no)}</b></td><td>${esc(YJ.qualityName(r.quality_id))}</td><td class="n">${mt(r.sent_mtr)}</td><td><input name="mtr" data-t="mtr" value="${mtrIn(r.sent_mtr)}" style="width:110px;text-align:right" inputmode="decimal"></td><td class="c"><input type="checkbox" name="recheck" value="1" title="Send to re-check"></td><td class="c"><input type="checkbox" name="have" checked title="Received"></td></tr>`;
    }
    function mtrIn(m) { return C.plain2(m); }
    function draw(dd) {
      const box = dd.querySelector('[data-rollbox]');
      if (detail && box && !box.dataset.drawn) { box.dataset.drawn = '1'; box.innerHTML = `<table><thead><tr><th class="c">#</th><th>Roll No</th><th>Quality</th><th class="n">Sent Mtr</th><th>Received Mtr</th><th class="c">Re-check</th><th class="c">Got</th></tr></thead><tbody data-rows>${detail.map(rowHtml).join('')}</tbody></table>`; }
      if (!cur) return;
      const mode = (dd.querySelector('[name="mode"]') || {}).value || 'part';
      const rows = Array.from(dd.querySelectorAll('[data-rows] tr')), got = rows.filter(tr => (tr.querySelector('[name="have"]') || {}).checked);
      const this_ = got.reduce((t, tr) => t + (C.toMtr((tr.querySelector('[name="mtr"]') || {}).value) || 0), 0);
      const prev = cur.received_mtr || 0, total = prev + this_, sent = cur.sent_mtr, bal = mode === 'close' ? 0 : sent - total;
      const set = (k, v) => { const e = dd.querySelector(`[data-o="${k}"]`); if (e) e.textContent = v; };
      set('this', mt(this_)); set('tot', mt(total)); set('bal', mt(Math.max(0, bal)));
      const sh = mode === 'close' ? C.shortage({ sentMtr: sent, receivedMtr: total, allowedBp: cur.allowed_shortage_bp, sentValue: 0, closed: true }) : null;
      set('short', sh ? mt(sh.shortMtr) + ' mtr · ' + YJ.pct(sh.shortBp) + (sh.over ? ' · above allowed' : ' · within allowed') : 'open');
      const warn = [];
      // YJU-01: a roll that comes back with more metres than it was sent with is flagged (the row's own sent mtr)
      const overRolls = got.filter(tr => (C.toMtr((tr.querySelector('[name="mtr"]') || {}).value) || 0) > Number(tr.dataset.sent || 0));
      if (overRolls.length) warn.push(overRolls.length + ' roll(s) came back with more metres than sent.');
      if (total > sent) warn.push('Received is more than sent (' + mt(sent) + ' mtr).');
      if (mode === 'close' && !got.length) warn.push('Nothing received: pick the rolls that came back.');
      set('warn', warn.join(' '));
    }
    d._draw = draw;
    recalcFirst();
    function recalcFirst() { load(first.id); }
    return d;
  }
  async function saveReceive(d, ctx) {
    const f = YJ.formData(d), rows = YJ.rowsData(d.querySelector('[data-rows]')).filter(r => r.have);
    const lines = Array.from(d.querySelectorAll('[data-rows] tr')).filter(tr => (tr.querySelector('[name="have"]') || {}).checked).map(tr => ({ roll_id: tr.dataset.roll, mtr: C.toMtr(tr.querySelector('[name="mtr"]').value), recheck: (tr.querySelector('[name="recheck"]') || {}).checked ? 1 : 0 }));
    if (!lines.length) throw new Error('Pick at least one roll that came back');
    if (lines.some(l => !(l.mtr > 0))) throw new Error('Enter the metres of every roll that came back');
    const body = { ...f, lines, design_id: f.design_id || null, godown_id: f.godown_id || null, rack_id: f.rack_id || null };
    const r = await YJ.post('job/receipts', body);
    YJ.closeDialog(); YJ.toast(r.receipt_no + ' saved' + (r.warnings && r.warnings.length ? ' · ' + r.warnings[0] : '') + (r.debit_note ? ' · shortage above allowed: debit note suggested in Jobber Bills' : ''));
    if (ctx) ctx.reload();
    return r;
  }
  async function openReceipt(id, ctx) {
    const v = await YJ.get('job/receipts/' + encodeURIComponent(id)), r = v.receipt, ch = v.challan;
    const rowsH = v.items.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.roll_no)}</td><td class="n">${mt(x.sent_mtr)}</td><td class="n">${mt(x.mtr)}</td><td class="n">${mt(x.shortage_mtr)}</td><td>${x.recheck ? pill('Re-check', 'rt-amb') : ''}</td></tr>`).join('');
    const d = YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>${esc(r.receipt_no)}${r.cancelled ? ' ' + pill('Cancelled', 'rt-mut') : ''}</h2><p class="note">${esc(v.jobber ? v.jobber.name : '')} · ${esc(ch.challan_no)}${r.suffix ? '-' + esc(r.suffix) : ''} · ${dmy(r.date)}</p></div><button data-close class="xs">Close</button></div>
      <div class="card pad"><div class="fgrid">
        <div><small class="note">Mode</small><div>${r.mode === 'close' ? 'Close challan' : 'Part receive'}</div></div>
        <div><small class="note">Jobber challan no</small><div>${esc(r.jobber_challan_no || '—')}</div></div>
        <div><small class="note">Received Mtr</small><div><b>${mt(r.received_mtr)}</b></div></div>
        <div><small class="note">Shortage on challan</small><div>${ch.status === 'closed' ? `${mt(ch.short_mtr)} mtr · ${pc(ch.short_bp)}` : 'counted after close'}</div></div>
        <div class="w2"><small class="note">Remarks</small><div>${esc(r.remarks || '—')}</div></div></div></div>
      <div class="card" style="margin-top:10px"><div class="scroll" style="max-height:40vh"><table><thead><tr><th>#</th><th>Roll No</th><th class="n">Sent Mtr</th><th class="n">Received Mtr</th><th class="n">Short Mtr</th><th></th></tr></thead><tbody>${rowsH}</tbody></table></div></div>
      <p class="yjerr" data-err></p>
      <div class="foot acts">${WRITE() && !r.cancelled && !r.checked && r.recheck === 0 ? '<button data-act="recheck">Send to Re-check</button>' : ''}${WRITE() && !r.cancelled ? '<button data-act="cancel" class="b-red">Cancel receipt</button>' : ''}<button data-close>Close</button></div></div>`,
      { cls: 'big', actions: {
        recheck: async (b, dd) => { const x = await YJ.post('job/receipts/' + id + '/recheck', {}); YJ.closeDialog(); YJ.toast(x.rolls + ' rolls sent to Checking'); if (ctx) ctx.reload(); },
        cancel: async (b, dd) => { const why = await YJ.ask('Reason for cancelling this receipt', { label: 'Reason', required: true }); if (why == null) return; await YJ.post('job/receipts/' + id + '/cancel', { reason: why }); YJ.closeDialog(); YJ.toast('Receipt cancelled, rolls back at the jobber'); if (ctx) ctx.reload(); }
      } });
    return d;
  }

  /* ================= JOBBER BILLS ================= */
  YJ.screen('job/bills', {
    title: 'Jobber Bills',
    async render(el, ctx) {
      const st = ctx.state; st.q = st.q || ''; st.f = st.f || 'all';
      const data = await YJ.get('job/bills', { from: ctx.period.from, to: ctx.period.to });
      const k = data.kpi;
      ctx.actions({ newBill: () => openBill({}, ctx), view: id => openBillView(id, ctx), xls: () => { const t = YJ.tableData('job-bills'); YJ.exportExcel('Jobber Bills', t.head, t.body); }, dn: () => openSuggest(data.suggestions, ctx) });
      ctx.draw(() => { el.innerHTML = (() => {
        const cards = YJ.kpis([
          { l: 'Bills this period', v: MONEY() ? YJ.money(k.total) : k.count, s: k.count + ' bills', c: 'c-ind' },
          { l: 'Bill not received (challans)', v: k.unbilled, s: mt(k.unbilled_mtr) + ' mtr', c: 'c-amb' },
          { l: 'TDS deducted', v: MONEY() ? YJ.money(k.tds) : '—', s: 'section 194C', c: 'c-blu' },
          { l: 'Debit Notes', v: MONEY() ? YJ.money(k.dn) : '—', s: 'shortage taken off bills', c: 'c-org' },
          { l: 'Jobber Payable', v: MONEY() ? YJ.money(k.payable) : '—', s: 'all jobbers, open', c: 'c-red' }
        ], 'six');
        let rows = data.rows.filter(r => st.f === 'all' || (st.f === 'unpaid' ? r.pay_status !== 'Paid' && !r.cancelled : st.f === 'cancelled' ? r.cancelled : false));
        rows = rows.filter(r => YJ.hit(st.q, r.bill_no, r.jobber_name, r.challan_nos));
        const cols = [
          { k: 'no', l: 'Bill No', v: r => r.bill_no, r: r => `<a class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.bill_no)}</a>${r.cancelled ? ' ' + pill('Cancelled', 'rt-mut') : ''}` },
          { k: 'dt', l: 'Bill Date', v: r => r.bill_date, r: r => dmy(r.bill_date) },
          { k: 'jb', l: 'Jobber', v: r => r.jobber_name || '', r: r => esc(r.jobber_name || '—') },
          { k: 'cl', l: 'Job Challans', v: r => r.challan_nos || '', r: r => esc(r.challan_nos || '—') },
          { k: 'bs', l: 'Basis', v: r => r.basis || '', r: r => (r.basis === 'finish' ? 'Received' : 'Sent') + ' mtr' },
          { k: 'mt', l: 'Mtr', n: 1, v: r => r.mtr, r: r => mt(r.mtr) },
          { k: 'rt', l: 'Rate', n: 1, money: 1, v: r => r.rate, r: r => rs(r.rate) },
          { k: 'am', l: 'Amount', n: 1, money: 1, v: r => r.taxable, r: r => rs(r.taxable) },
          { k: 'gs', l: 'GST', n: 1, money: 1, v: r => r.cgst + r.sgst + r.igst, r: r => rs(r.cgst + r.sgst + r.igst) },
          { k: 'td', l: 'TDS', n: 1, money: 1, v: r => r.tds, r: r => (r.tds ? rs(r.tds) + ' <span class="note">' + esc(r.tds_section || '') + '</span>' : '—') },
          { k: 'dn', l: 'Debit Note', n: 1, money: 1, v: r => r.dn_amount, r: r => (r.dn_amount ? rs(r.dn_amount) : '—') },
          { k: 'np', l: 'Net Payable', n: 1, money: 1, v: r => r.net_payable, r: r => rs(r.net_payable) },
          { k: 'due', l: 'Due Date', v: r => r.due_date || '', r: r => (r.due_date ? dmy(r.due_date) : '—') },
          { k: 'ps', l: 'Paid / Unpaid', v: r => billState(r), r: r => YJ.status(billState(r)) },
          { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button></div>` }
        ];
        const toolbar = `<div class="tool card">${YJ.seg('f', [['all', 'All', data.rows.length], ['unpaid', 'Unpaid / Part'], ['cancelled', 'Cancelled']], st.f)}${YJ.search('q', st.q, 'Search bill no, jobber, challan')}
          <div class="sp">${data.suggestions.length ? `<button class="b-org" data-act="dn">Debit note suggestions · ${data.suggestions.length}</button>` : ''}<button data-act="xls">Export Excel</button>${WRITE() && MONEY() ? '<button class="b-ind" data-act="newBill">+ New Jobber Bill</button>' : ''}</div></div>`;
        const unb = data.suggestions.length || k.unbilled ? `<p class="note" style="margin-top:8px">${k.unbilled} job challans are not billed yet (${mt(k.unbilled_mtr)} mtr).</p>` : '';
        return cards + toolbar + `<div class="card">${YJ.table('job-bills', cols, rows, { empty: 'No jobber bill in this period.', foot: MONEY() ? [null, null, null, null, null, null, null, rs(rows.filter(r => !r.cancelled).reduce((t, r) => t + r.taxable, 0)), rs(rows.filter(r => !r.cancelled).reduce((t, r) => t + r.cgst + r.sgst + r.igst, 0)), rs(rows.filter(r => !r.cancelled).reduce((t, r) => t + r.tds, 0)), rs(rows.filter(r => !r.cancelled).reduce((t, r) => t + r.dn_amount, 0)), rs(rows.filter(r => !r.cancelled).reduce((t, r) => t + r.net_payable, 0)), null, null, null] : null })}</div>${unb}`
          + `<p class="note" style="margin-top:8px">Job charge is added to the cost of each roll. TDS 194C is cut as per the jobber's rule. Shortage above the allowed % comes as a debit note.</p>`;
      })(); });
    }
  });
  function openSuggest(list, ctx) {
    if (!list.length) { YJ.toast('No debit note to suggest'); return; }
    YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>Debit note suggestions</h2><p class="note">Closed challans where shortage is above the allowed %. Raise the debit note in Purchase > Debit Notes, then take it off the jobber bill.</p></div><button data-close class="xs">Close</button></div>
      <div class="card">${YJ.table('job-sug', [
        { k: 'ch', l: 'Job Challan', r: r => esc(r.challan_no) }, { k: 'jb', l: 'Jobber', r: r => esc(r.jobber_name || '') },
        { k: 'sm', l: 'Shortage Mtr', n: 1, r: r => mt(r.short_mtr) }, { k: 'sp', l: 'Shortage %', n: 1, r: r => YJ.pct(r.short_bp) },
        { k: 'al', l: 'Allowed %', n: 1, r: r => YJ.pct(r.allowed_bp) }, { k: 'ex', l: 'Excess Mtr', n: 1, r: r => mt(r.excess_mtr) },
        ...(MONEY() ? [{ k: 'am', l: 'Debit Note Rs', n: 1, money: 1, r: r => rs(r.amount) }] : [])
      ], list, { max: '50vh' })}</div><div class="foot"><button data-close>Close</button></div></div>`, { cls: 'big' });
  }

  /* ---- Jobber Bill popup: every number comes from the server (preview), the books get the same numbers on save ---- */
  async function openBill(pre, ctx, existing) {
    if (!WRITE() || !MONEY()) return;
    const ex = existing || null, today = YJ.today();
    const d = YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>${ex ? 'Edit Jobber Bill' : '+ New Jobber Bill'}</h2><p class="note">Pick the job challans this bill covers. Amounts, GST, TDS and net payable are worked out here.</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid"><div class="yjleft"><div class="fgrid">
        <label class="w2">Jobber ${YJ.partyPicker('jobber_id', 'jobber', ex ? ex.party_id : (pre.jobber_id || ''), { required: true, placeholder: 'Search jobber' })}</label>
        <label>Bill No <input name="bill_no" value="${esc(ex ? ex.bill_no : '')}" data-req></label>
        <label>Bill Date <input type="date" name="bill_date" value="${ex ? ex.bill_date : today}"></label>
        <label>Basis <select name="basis"><option value="grey" ${ex && ex.basis === 'finish' ? '' : 'selected'}>Sent mtr</option><option value="finish" ${ex && ex.basis === 'finish' ? 'selected' : ''}>Received mtr</option></select></label>
        <label>Rate per mtr (Rs) <input name="rate" data-t="money" value="${ex ? YJ.inVal(ex.rate) : ''}" inputmode="decimal"></label>
        <label>GST % <input name="gst_bp" data-t="pct" value="${ex ? YJ.inVal(ex.gst_bp) : '5'}" inputmode="decimal"></label>
        <label>Credit days <input name="credit_days" data-t="int" placeholder="jobber default"></label>
        <label>Round off (paise) <input name="round_off" data-t="int" value="0"></label>
        <label class="chk"><span><input type="checkbox" name="no_tds"> No TDS on this bill</span></label>
        <label class="w2">Scan of the jobber bill <input type="file" data-scan accept="image/*,application/pdf"></label>
        <label class="w2">Remarks <input name="remarks"></label>
      </div>
      <div class="sec" style="margin-top:10px">Job challans in this bill</div>
      <div class="scroll" style="max-height:30vh" data-chals><p class="note">Pick a jobber first.</p></div>
      <div class="sec" style="margin-top:10px">Debit notes to take off</div>
      <div class="scroll" style="max-height:16vh" data-dns><p class="note">None open.</p></div>
      </div>
      <div class="yjright"><div class="card pad" data-prev><p class="note">Preview appears here.</p></div></div></div>
      <p class="yjerr" data-err></p>
      <div class="foot"><div class="l yjtotals" data-totals></div><button data-close>Cancel</button><button class="b-ind" data-act="save">${ex ? 'Save changes' : 'Save Jobber Bill'}</button></div></div>`,
      { cls: 'big', onInput: d2 => { if (d2._t) clearTimeout(d2._t); d2._t = setTimeout(() => preview(d2), 220); }, actions: { save: (btn, dd) => withBusy(btn, dd, () => saveBill(dd, ctx, ex)) } });
    d.addEventListener('change', async e => { if (e.target.name === 'jobber_id') await loadFor(d); });
    d.addEventListener('mousedown', e => { if (e.target.closest && e.target.closest('[data-pickid]')) setTimeout(() => loadFor(d), 0); });
    async function loadFor(dd) {
      const jid = (dd.querySelector('[name="jobber_id"]') || {}).value; if (!jid) return;
      const x = await YJ.get('job/bills/unbilled', { jobber_id: jid, bill_id: ex ? ex.id : undefined });
      const keep = new Set(((ex && ex.links) || []).map(l => l.challan_id));
      const chals = x.challans;
      dd.querySelector('[data-chals]').innerHTML = chals.length ? YJ.table('bchal', [
        { k: 'ck', l: 'Pick', c: 1, x: false, r: r => `<input type="checkbox" data-bck="${esc(r.id)}" ${keep.has(r.id) ? 'checked' : ''}>` },
        { k: 'ch', l: 'Job Challan', r: r => esc(r.challan_no) }, { k: 'dt', l: 'Date', r: r => dmy(r.date) },
        { k: 'st', l: 'Status', r: r => YJ.status(challanStatus(r.status)) },
        { k: 'sn', l: 'Sent Mtr', n: 1, r: r => mt(r.sent_mtr) }, { k: 'rv', l: 'Received Mtr', n: 1, r: r => mt(r.received_mtr) }
      ], chals, { max: '28vh', empty: 'No unbilled challan for this jobber.' }) : '<p class="note">No unbilled challan for this jobber.</p>';
      const rateEl = dd.querySelector('[name="rate"]'); if (rateEl && !rateEl.value && x.jobber) { /* rate stays as typed */ }
      const dns = x.debit_notes;
      const keepDn = new Set(((ex && ex.dns) || []).map(z => z.id));
      dd.querySelector('[data-dns]').innerHTML = dns.length ? YJ.table('bdn', [
        { k: 'ck', l: 'Take off', c: 1, x: false, r: r => `<input type="checkbox" data-dck="${esc(r.id)}" ${keepDn.has(r.id) || r.bill_id ? 'checked' : ''}>` },
        { k: 'no', l: 'Debit Note', r: r => esc(r.dn_no) }, { k: 'kd', l: 'Kind', r: r => esc(r.kind) }, { k: 'dt', l: 'Date', r: r => dmy(r.date) },
        { k: 'am', l: 'Amount', n: 1, money: 1, r: r => rs(r.total) }
      ], dns, { max: '16vh' }) : '<p class="note">No open debit note for this jobber.</p>';
      dd._jobber = x.jobber;
      if (!ex && x.jobber && x.jobber.credit_days != null && !dd.querySelector('[name="credit_days"]').value) { /* default kept on server */ }
      preview(dd);
    }
    async function preview(dd) {
      if (YJ.stale(dd)) return;
      const body = bodyOf(dd); const prev = dd.querySelector('[data-prev]');
      if (!body.jobber_id || !body.links.length || !body.rate) { prev.innerHTML = '<p class="note">Pick the jobber, the challans and the rate. The preview comes here.</p>'; setTot(dd, null); return; }
      try { const x = await YJ.post('job/bills/preview', { ...body, id: ex ? ex.id : undefined }); render(dd, x.calc); }
      catch (e) { prev.innerHTML = `<p class="yjerr">${esc(e.message)}</p>`; setTot(dd, null); }
    }
    function setTot(dd, k) { const t = dd.querySelector('[data-totals]'); t.innerHTML = k ? `<span>Taxable Rs <b>${rs(k.taxable)}</b></span> <span>GST Rs <b>${rs(k.tax)}</b></span> <span>TDS Rs <b>${rs(k.tds)}</b></span> <span>Debit note Rs <b>${rs(k.dn_amount)}</b></span> <span>Net payable Rs <b>${rs(k.net_payable)}</b></span> <span>Due <b>${dmy(k.due_date)}</b></span>` : ''; }
    function render(dd, k) {
      const prev = dd.querySelector('[data-prev]');
      const row = (l, v, cls) => `<tr class="${cls || ''}"><td>${esc(l)}</td><td class="n">${v}</td></tr>`;
      prev.innerHTML = `<table class="yjtbl"><tbody>
        ${row('Quantity', mt(k.mtr) + ' mtr')}${row('Rate per mtr', 'Rs ' + rs(k.rate))}${row('Taxable amount', rs(k.taxable))}
        ${k.inter ? row('IGST ' + YJ.pct(k.gst_bp), rs(k.igst)) : row('CGST ' + YJ.pct(k.gst_bp / 2), rs(k.cgst)) + row('SGST ' + YJ.pct(k.gst_bp / 2), rs(k.sgst))}
        ${k.round_off ? row('Round off', rs(k.round_off)) : ''}${row('Bill total', rs(k.total), 'strong')}
        ${k.tds ? row('Less TDS ' + k.tds_section + ' ' + YJ.pct(k.tds_bp), '- ' + rs(k.tds)) : row('TDS', 'not cut')}
        ${k.dn_amount ? row('Less debit note', '- ' + rs(k.dn_amount)) : ''}
        ${row('Net payable', rs(k.net_payable), 'strong')}
        ${row('Due date (' + k.credit_days + ' days)', dmy(k.due_date))}</tbody></table>
        ${warnBox(k.warnings)}`;
      setTot(dd, k); dd._k = k;
    }
    function bodyOf(dd) {
      const f = YJ.formData(dd);
      const links = Array.from(dd.querySelectorAll('[data-bck]:checked')).map(x => ({ challan_id: x.dataset.bck }));
      const dn_ids = Array.from(dd.querySelectorAll('[data-dck]:checked')).map(x => x.dataset.dck);
      return { jobber_id: f.jobber_id || '', bill_no: f.bill_no || '', bill_date: f.bill_date || '', basis: f.basis || 'grey', rate: f.rate, gst_bp: f.gst_bp == null ? 500 : f.gst_bp,
        credit_days: f.credit_days == null ? undefined : f.credit_days, round_off: f.round_off || 0, no_tds: f.no_tds ? 1 : 0, links, dn_ids, remarks: f.remarks || '' };
    }
    d._body = bodyOf;
    if (ex) { await loadFor(d); } else if (pre.jobber_id) { YJ.pickValue(d, 'jobber_id', pre.jobber_id); await loadFor(d); }
    return d;
  }
  async function saveBill(dd, ctx, ex) {
    const f = dd._body(dd), file = dd.querySelector('[data-scan]').files[0];
    if (!f.jobber_id) throw new Error('Choose the jobber');
    if (!f.bill_no) throw new Error('Bill No is needed');
    const body = { ...f, scan_file: undefined };
    if (file) body.scan_file = await YJ.upload(file, { ref_type: 'purchase_bill', ref_id: ex ? ex.id : '' });
    const x = ex ? await YJ.put('job/bills/' + ex.id, body) : await YJ.post('job/bills', body);
    YJ.closeDialog(); YJ.toast('Saved ' + x.bill_no + ' · net payable Rs ' + rs(x.net_payable) + (x.warnings && x.warnings.length ? ' · ' + x.warnings[0] : ''));
    if (ctx) ctx.reload();
    return x;
  }
  async function openBillView(id, ctx) {
    const v = await YJ.get('job/bills/' + encodeURIComponent(id)), b = v.bill, j = v.jobber || {};
    const linkH = v.links.map(l => `<tr><td>${esc(l.challan_no)}</td><td>${dmy(l.challan_date)}</td><td class="n">${mt(l.mtr)}</td><td class="n">${rs(l.rate)}</td><td class="n">${rs(l.amount)}</td></tr>`).join('');
    const payH = v.payments.map(p => `<tr><td>${dmy(p.date)}</td><td>${esc(p.kind)}</td><td>${esc(p.src_no || '')}</td><td class="n">${rs(p.amount)}</td></tr>`).join('');
    const glH = v.gl.map(g => `<tr><td>${esc(g.ledger_name || g.ledger_id)}</td><td>${esc(YJ.partyName(g.party_id) || '')}</td><td class="n">${g.dr ? rs(g.dr) : ''}</td><td class="n">${g.cr ? rs(g.cr) : ''}</td></tr>`).join('');
    const canEdit = WRITE() && MONEY() && !b.cancelled && !v.payments.length;
    const d = YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>${esc(b.bill_no)} ${b.cancelled ? pill('Cancelled', 'rt-mut') : YJ.status(billState(b))}</h2><p class="note">${esc(j.name || '')} · bill ${dmy(b.bill_date)} · due ${dmy(b.due_date)}</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid"><div class="yjleft"><div class="card pad"><table class="yjtbl"><tbody>
        <tr><td>Basis</td><td class="n">${b.basis === 'finish' ? 'Received' : 'Sent'} mtr · ${mt(b.mtr)} mtr @ Rs ${rs(b.rate)}</td></tr>
        <tr><td>Taxable</td><td class="n">${rs(b.taxable)}</td></tr><tr><td>CGST / SGST / IGST</td><td class="n">${rs(b.cgst)} / ${rs(b.sgst)} / ${rs(b.igst)}</td></tr>
        <tr><td>Round off</td><td class="n">${rs(b.round_off)}</td></tr><tr class="strong"><td>Bill total</td><td class="n">${rs(b.total)}</td></tr>
        <tr><td>TDS ${esc(b.tds_section || '')}</td><td class="n">${b.tds ? '- ' + rs(b.tds) : '—'}</td></tr>
        <tr><td>Debit note</td><td class="n">${b.dn_amount ? '- ' + rs(b.dn_amount) : '—'}</td></tr>
        <tr class="strong"><td>Net payable</td><td class="n">${rs(b.net_payable)}</td></tr>
        <tr><td>Paid / pending</td><td class="n">${rs(b.paid)} / ${rs(b.pending)}</td></tr></tbody></table>
        ${b.scan_file ? `<p><a class="lnk" href="${YJ.fileUrl(b.scan_file)}" target="_blank" rel="noopener">Open scan of the bill</a></p>` : ''}
        ${v.debit_notes.length ? `<p class="note">Debit notes: ${v.debit_notes.map(x => esc(x.dn_no)).join(', ')}</p>` : ''}</div>
        <div class="card" style="margin-top:10px"><div class="scroll" style="max-height:24vh"><table><thead><tr><th>Job Challan</th><th>Date</th><th class="n">Mtr</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>${linkH}</tbody></table></div></div>
        <div class="card" style="margin-top:10px"><div class="head2" style="margin:0;padding:8px 12px"><h3 style="margin:0">Ledger lines of this bill</h3></div><div class="scroll" style="max-height:20vh"><table><thead><tr><th>Ledger</th><th>Party</th><th class="n">Dr</th><th class="n">Cr</th></tr></thead><tbody>${glH}</tbody></table></div></div>
      </div><div class="yjright"><div class="card pad"><div class="acts" style="flex-wrap:wrap">
        <button data-act="print">Print</button><button data-act="wa">WhatsApp</button>
        ${canEdit ? '<button data-act="edit">Edit</button>' : ''}
        ${WRITE() && MONEY() && !b.cancelled && !v.payments.length ? '<button class="b-red" data-act="cancel">Cancel bill</button>' : ''}
      </div>
      <p class="note" style="margin-top:12px">Payments are made from Finance > Payments against this bill.</p>
      <div class="card" style="margin-top:10px"><div class="scroll" style="max-height:20vh"><table><thead><tr><th>Date</th><th>Kind</th><th>Voucher</th><th class="n">Amount</th></tr></thead><tbody>${payH || '<tr><td colspan="4" class="c note">No payment yet</td></tr>'}</tbody></table></div></div>
      </div></div></div><p class="yjerr" data-err></p><div class="foot"><button data-close>Close</button></div></div>`,
      { cls: 'big', actions: {
        print: () => printBill(v),
        wa: () => { const text = waText({ name: j.name, body: 'Bill ' + b.bill_no + ' dated ' + dmy(b.bill_date) + ' for job charges: Rs ' + rs(b.net_payable) + ' payable by ' + dmy(b.due_date) + '.' }); YJ.whatsapp(j.phone, text); },
        edit: async () => { YJ.closeDialog(); const cur = { id: b.id, party_id: b.party_id, bill_no: b.bill_no, bill_date: b.bill_date, basis: b.basis, rate: b.rate, gst_bp: b.gst_bp, links: v.links.map(l => ({ challan_id: l.ref_id || l.challan_id })), dns: v.debit_notes }; openBill({ jobber_id: b.party_id }, ctx, cur); },
        cancel: async () => { const r = await YJ.ask('Reason for cancelling this bill', { label: 'Reason', required: true }); if (r == null) return; await YJ.post('job/bills/' + b.id + '/cancel', { reason: r }); YJ.closeDialog(); YJ.toast('Bill cancelled, challans free to bill again'); if (ctx) ctx.reload(); }
      } });
    return d;
  }
  function printBill(v) {
    const b = v.bill, j = v.jobber || {};
    const lines = v.links.map((l, n) => `<tr><td>${n + 1}</td><td>${esc(l.challan_no)} · ${dmy(l.challan_date)}</td><td class="r">${mt(l.mtr)}</td><td class="r">${rs(l.rate)}</td><td class="r">${rs(l.amount)}</td></tr>`).join('');
    const html = `<div class="paper">${YJ.paperHead('Jobber Bill')}
      <div class="pp-meta"><div><div class="pp-lbl">Jobber</div><div class="pp-party">${esc(j.name || '')}</div><div>${esc([j.address, j.city].filter(Boolean).join(', '))}</div><div>${j.gstin ? 'GSTIN: ' + esc(j.gstin) : ''}${j.pan ? ' · PAN: ' + esc(j.pan) : ''}</div></div>
      <div class="pp-right"><div><span class="pp-lbl">Bill No</span><b>${esc(b.bill_no)}</b></div><div><span class="pp-lbl">Bill Date</span>${dmy(b.bill_date)}</div><div><span class="pp-lbl">Due</span>${dmy(b.due_date)}</div></div></div>
      <table class="pp-tbl"><thead><tr><th style="width:40px">#</th><th>Job Challan</th><th class="r">Mtr</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>${lines}</tbody></table>
      <table class="pp-tbl" style="margin-top:10px"><tbody>
        <tr><td>Taxable value</td><td class="r">${rs(b.taxable)}</td></tr>
        ${b.igst ? `<tr><td>IGST ${YJ.pct(b.gst_bp)}</td><td class="r">${rs(b.igst)}</td></tr>` : `<tr><td>CGST ${YJ.pct(b.gst_bp / 2)}</td><td class="r">${rs(b.cgst)}</td></tr><tr><td>SGST ${YJ.pct(b.gst_bp / 2)}</td><td class="r">${rs(b.sgst)}</td></tr>`}
        <tr><td>Round off</td><td class="r">${rs(b.round_off)}</td></tr><tr class="pp-tot"><td>Bill total</td><td class="r">${rs(b.total)}</td></tr>
        <tr><td>Less TDS ${esc(b.tds_section || '')}</td><td class="r">${b.tds ? rs(b.tds) : '—'}</td></tr>
        <tr><td>Less debit note</td><td class="r">${b.dn_amount ? rs(b.dn_amount) : '—'}</td></tr>
        <tr class="pp-cb"><td>Net payable</td><td class="r">${rs(b.net_payable)}</td></tr></tbody></table>
      <div class="pp-words">Rupees ${esc(C.amountInWords ? C.amountInWords(b.net_payable) : rs(b.net_payable))}</div>
      ${YJ.paperFoot()}</div>`;
    YJ.paper(html, { title: 'Jobber Bill ' + b.bill_no, wa: { phone: j.phone, text: waText({ name: j.name, body: 'Bill ' + b.bill_no + ': Rs ' + rs(b.net_payable) + ' payable by ' + dmy(b.due_date) + '.' }) } });
  }
  YJ.action('jobber_bill.view', ({ id }) => openBillView(id, null));
  YJ.action('job_challan.new', (o) => openNew(null, o));
  YJ.action('job_challan.view', ({ id }) => openView(id, null));
  YJ.action('job.receive', (o) => openReceive(o || {}, null));
  YJ.action('job_receipt.view', ({ id }) => openReceipt(id, null));
  YJ.action('jobber_bill.new', (o) => openBill(o || {}, null));
})();
