/* YJ screens: mill-outward
   Mill Outward Challans (Fabric Process). Port of the approved mockup (S13): KPI cards, tool bar, challan table with sort / search / filters,
   + New Challan popup (TP selection list on the right), challan view popup, A4 challan print, pending-at-mill list.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ, C = YJ.calc;
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const mt = m => YJ.mtr(m), rs = p => YJ.rs(p);
  const STAT = { Open: 'rt-amb', Part: 'rt-ch', Closed: 'rt-grn', Cancelled: 'rt-mut' };
  Object.assign(YJ.STATUS, { Cancelled: 'rt-mut' });
  const schip = s => YJ.chip(s, STAT[s] || 'rt-mut');
  const procs = () => (YJ.boot.processes || []).filter(p => p.for_type !== 'job');
  const procName = id => { const p = (YJ.boot.processes || []).find(x => x.id === id); return p ? p.name : ''; };
  const millOpts = sel => YJ.opts(YJ.parties('mill'), sel, null, null);
  const canEdit = () => YJ.canWrite();
  const isAcc = () => ['owner', 'accountant'].includes(YJ.role());
  const TODAY = () => YJ.today();

  YJ.css('mill-outward', '.mo-pick td{vertical-align:middle}.mo-pick .rack{font-size:12px;color:var(--mute)}.mo-warn{color:var(--red);font-size:13px;font-weight:600}.mo-note{margin:8px 0 0}');

  /* ---------- the list ---------- */
  YJ.screen('fabric/mill', {
    title: 'Mill Outward Challans',
    async render(el, ctx) {
      const st = ctx.state;
      st.st = st.st || 'all'; st.q = st.q || ''; st.eway = st.eway || '';
      const data = await YJ.get('mill-challans', { from: ctx.period.from, to: ctx.period.to });
      const pend = await YJ.get('mill-challans/pending');
      if (ctx.query && ctx.query.f === 'open') st.st = 'open';
      ctx.actions({
        millnew: () => openForm(ctx, null, ctx.query && ctx.query.lot),
        chview: id => openView(ctx, id),
        receive: id => YJ.run('rfd.receive', { challan_id: id }),
        print: id => printChallan(id),
        xls: () => YJ.exportExcel('Mill Outward Challans', 'mill'),
        xlsPend: () => YJ.exportExcel('Pending at Mill', 'pend')
      });
      ctx.draw(() => {
        const k = data.kpi, rows = data.rows;
        const isOpen = r => !r.cancelled && r.status !== 'closed';
        let list = rows.filter(r => st.st === 'all' || (st.st === 'open' ? isOpen(r) : st.st === 'closed' ? (!r.cancelled && r.status === 'closed') : st.st === 'cancelled' ? r.cancelled : true))
          .filter(r => !st.eway || r.eway_needed);
        list = list.filter(r => YJ.hit(st.q, r.challan_no, YJ.partyName(r.mill_id), r.process_name, r.quality_name));
        const cnt = s => rows.filter(r => s === 'all' || (s === 'open' ? isOpen(r) : s === 'closed' ? (!r.cancelled && r.status === 'closed') : r.cancelled)).length;
        const kpis = [
          { l: 'Challans Open', v: k.open, s: 'Open or Part', c: 'c-amb', go: 'fabric/mill?f=open' },
          { l: 'Mtr at Mill', v: mt(k.mill_mtr) + ' <em>mtr</em>', s: 'sent minus received', c: 'c-blu', go: 'fabric/mill?f=open' },
          { l: '30 days+', v: k.over30, s: 'challans', c: 'c-org', go: 'fabric/mill?f=open' },
          { l: 'Expected date passed', v: k.past_expected, s: 'challans', c: 'c-red', go: 'fabric/mill?f=open' },
          { l: k.alert_days + '+ days (job-work alert)', v: k.alert_300, s: 'challans', c: 'c-grn' }
        ];
        const cols = [
          { k: 'no', l: 'Challan No', v: r => r.challan_no, r: r => `<span class="lnk" data-act="chview" data-id="${esc(r.id)}">${esc(r.challan_no)}</span>` },
          { k: 'date', l: 'Date', v: r => r.date, r: r => YJ.dmy(r.date) },
          { k: 'mill', l: 'Mill', v: r => YJ.partyName(r.mill_id), r: r => esc(YJ.partyName(r.mill_id)) },
          { k: 'pr', l: 'Process', v: r => r.process_name || procName(r.process_id), r: r => esc(r.process_name || procName(r.process_id) || '') },
          { k: 'q', l: 'Quality', v: r => r.quality_name || YJ.quality(r.quality_id), r: r => esc(r.quality_name || YJ.quality(r.quality_id) || '') },
          { k: 'tp', l: 'TP', n: 1, v: r => r.item_count, r: r => r.item_count },
          { k: 'sent', l: 'Sent Mtr', n: 1, v: r => r.sent_mtr, r: r => mt(r.sent_mtr) },
          { k: 'recv', l: 'Received Mtr', n: 1, v: r => r.received_mtr, r: r => mt(r.received_mtr) },
          { k: 'bal', l: 'Balance at Mill', n: 1, v: r => r.cancelled ? 0 : r.balance_mtr, r: r => r.cancelled ? '—' : mt(r.balance_mtr) },
          { k: 'days', l: 'Days', n: 1, v: r => r.days, r: r => r.cancelled ? '—' : r.days + (r.past_expected ? ` <small class="mo-warn">+${r.days_over_expected}</small>` : '') },
          { k: 'ew', l: 'E-way', v: r => r.eway_no || '', r: r => r.eway_no ? esc(r.eway_no) : (r.cancelled ? '—' : YJ.chip('Missing', 'rt-amb')) },
          { k: 'stt', l: 'Status', v: r => r.status_label, r: r => schip(r.status_label) },
          { k: 'act', l: '', x: false, r: r => `<div class="acts"><button data-act="chview" data-id="${esc(r.id)}">View</button>${!r.cancelled && r.status !== 'closed' && YJ.canWrite() ? `<button class="b-grn" data-act="receive" data-id="${esc(r.id)}">Receive</button>` : ''}<button data-act="print" data-id="${esc(r.id)}">Print</button></div>` }
        ];
        const segs = YJ.seg('st', [['all', 'All', cnt('all')], ['open', 'Open / Part', cnt('open')], ['closed', 'Closed', cnt('closed')], ['cancelled', 'Cancelled', cnt('cancelled')]], st.st);
        const pendRows = pend.rows.map(r => ({ ...r, mill_name: YJ.partyName(r.mill_id) }));
        el.innerHTML = YJ.kpis(kpis)
          + `<div class="tool card">${segs}${YJ.search('q', st.q, 'Search challan, mill, process')}${YJ.chips('eway', [['', 'All'], ['1', 'E-way missing']], st.eway)}
             <div class="sp acts">${canEdit() ? '<button class="b-ind" data-act="millnew">+ New Challan</button>' : ''}<button class="b-pdf" data-act="xls">Export Excel</button></div></div>`
          + `<div class="card">${YJ.table('mill', cols, list, { empty: rows.length ? 'No challan matches the filter.' : 'No mill challan in this period yet. Pick grey TPs and send them to a mill with + New Challan.', onRow: id => openView(ctx, id), max: '58vh' })}</div>`
          + `<p class="note mo-note">Sent Mtr is the sum of the TPs (or rolls) on each challan. Shortage is shown only after the challan is closed. Challans still at a mill from before this period are shown too.</p>`
          + `<div class="card" style="margin-top:12px"><div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Pending at mill (oldest first)</h3><div class="acts"><button data-act="xlsPend">Excel</button></div></div>`
          + (pendRows.length ? YJ.table('pend', [
              { k: 'no', l: 'Challan No', v: r => r.challan_no, r: r => `<span class="lnk" data-act="chview" data-id="${esc(r.id)}">${esc(r.challan_no)}</span>` },
              { k: 'mill', l: 'Mill', v: r => r.mill_name, r: r => esc(r.mill_name) },
              { k: 'date', l: 'Sent On', v: r => r.date, r: r => YJ.dmy(r.date) },
              { k: 'bal', l: 'Balance at Mill', n: 1, v: r => r.balance_mtr, r: r => mt(r.balance_mtr) },
              { k: 'days', l: 'Days', n: 1, v: r => r.days, r: r => r.days },
              { k: 'exp', l: 'Expected Back', v: r => r.expected_date || '', r: r => r.expected_date ? (r.past_expected ? `<span class="mo-warn">${YJ.dmy(r.expected_date)} · ${r.days_over_expected} days over</span>` : YJ.dmy(r.expected_date)) : '—' },
              { k: 'al', l: 'Alert', x: false, r: r => r.alert_300 ? YJ.chip('300+ days', 'rt-red') : (r.days >= 30 ? YJ.chip('30+ days', 'rt-amb') : '') }
            ], pendRows, { onRow: id => openView(ctx, id), max: '40vh', dense: true }) : '<p class="note pad">Nothing is at a mill now.</p>')
          + `</div>`;
      });
    }
  });

  /* ---------- challan view ---------- */
  async function openView(ctx, id) {
    const v = await YJ.get('mill-challans/' + encodeURIComponent(id));
    const c = v.challan, money = YJ.canMoney();
    const rcpt = v.receipts.map(r => `<tr><td>${esc(r.rfd_lot_no)}</td><td>${YJ.dmy(r.date)}</td><td class="n">${mt(r.received_mtr)}</td><td>${r.mode === 'close' ? 'Close' : 'Part'}</td></tr>`).join('')
      || '<tr><td colspan="4" class="c note">No mill receive yet</td></tr>';
    const items = v.items.map(i => `<tr><td>${esc(i.tp_no ? 'TP ' + i.tp_no : i.roll_no || '')}</td><td>${esc(i.lot_no || i.rfd_lot_no || '')}</td><td>${esc(i.weaver_name || '')}</td><td class="n">${mt(i.mtr)}</td></tr>`).join('');
    const shortTxt = c.cancelled ? '—' : c.status === 'closed' ? (c.short_mtr ? mt(c.short_mtr) + ' mtr · ' + YJ.pct(c.short_bp) : 'No shortage') : 'Open';
    const can = v.can;
    const html = `<div class="dlg">
      <div class="head2"><div><h2>${esc(c.challan_no)} · ${esc(YJ.partyName(c.mill_id))}</h2>
        <p class="note">${esc(c.process_name || procName(c.process_id))} · ${esc(c.quality_name || YJ.quality(c.quality_id))} · Sent ${YJ.dmy(c.date)} · ${esc(c.vehicle || '')} · E-way ${esc(c.eway_no || 'missing')}${c.expected_date ? ' · Expected back ' + YJ.dmy(c.expected_date) : ''}</p></div>
        <button data-close class="xs">Close</button></div>
      ${c.cancelled ? `<p class="yjerr">Cancelled${c.cancel_note ? ': ' + esc(c.cancel_note) : ''}</p>` : ''}
      <div class="fgrid" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="card pad"><small class="note">Sent Mtr</small><div><b>${mt(c.sent_mtr)}</b></div></div>
        <div class="card pad"><small class="note">Received Mtr</small><div><b>${mt(c.received_mtr)}</b></div></div>
        <div class="card pad"><small class="note">Balance at Mill</small><div><b>${c.cancelled ? '—' : mt(c.balance_mtr)}</b></div></div>
        <div class="card pad"><small class="note">Shortage</small><div><b>${shortTxt}</b> ${schip(c.status_label)}</div></div>
      </div>
      ${c.eway_needed && !c.cancelled ? '<p class="mo-warn" style="margin:8px 0 0">Grey value is above Rs ' + rs(v.eway_limit || 5000000) + ': E-way Bill No is needed before print.</p>' : ''}
      <h3 style="font-size:15px;margin:10px 0 4px">Lines</h3>
      <div class="scroll" style="max-height:30vh"><table><thead><tr><th>${v.challan.type === 'reprocess' ? 'Roll' : 'TP'}</th><th>Lot</th><th>Weaver</th><th class="n">Mtr</th></tr></thead><tbody>${items}</tbody></table></div>
      <h3 style="font-size:15px;margin:10px 0 4px">Mill receives</h3>
      <div class="scroll"><table><thead><tr><th>RFD Lot</th><th>Date</th><th class="n">Mtr</th><th>Type</th></tr></thead><tbody>${rcpt}</tbody></table></div>
      ${money && !c.cancelled ? `<p class="note" style="margin:8px 0 0">Process charge estimate Rs ${rs(v.process_est || 0)} · Grey value Rs ${rs(c.grey_value)}${v.cost && v.cost.rate ? ' · Finish cost per mtr Rs ' + rs(v.cost.rate) : ''}</p>` : ''}
      ${v.ties && v.ties.receipts ? '<p class="note">Mill receive has started: TPs and date are fixed. Header fields can still be corrected.</p>' : ''}
      <div class="foot acts">
        ${!c.cancelled && can.edit ? '<button data-act="edit">Edit</button>' : ''}
        ${!c.cancelled && c.status !== 'closed' && YJ.canWrite() ? '<button class="b-grn" data-act="receive">Receive</button>' : ''}
        ${!c.cancelled && can.edit ? '<button data-act="eway">E-way Bill No</button>' : ''}
        ${can.cancel ? '<button class="b-red" data-act="cancel">Cancel Challan</button>' : ''}
        <button data-act="print">Print</button>
        <button data-close>Close</button>
      </div></div>`;
    YJ.dialog(html, { cls: 'big', actions: {
      edit: () => { YJ.closeDialog(); openForm(ctx, c.id); },
      receive: () => { YJ.closeDialog(); YJ.run('rfd.receive', { challan_id: c.id }); },
      print: () => printChallan(c.id),
      eway: async (b, d) => {
        const v2 = await YJ.ask('E-way Bill No for ' + c.challan_no, { label: 'E-way Bill No', value: c.eway_no || '' });
        if (v2 == null) return;
        await YJ.post('mill-challans/' + c.id + '/eway', { eway_no: v2 });
        YJ.toast('E-way Bill No saved'); YJ.closeDialog(); ctx.reload();
      },
      cancel: async () => {
        const reason = await YJ.ask('Reason for cancelling ' + c.challan_no, { label: 'Reason', required: true });
        if (reason == null) return;
        await YJ.post('mill-challans/' + c.id + '/cancel', { reason });
        YJ.toast('Challan ' + c.challan_no + ' cancelled. Its TPs are back in grey stock.'); YJ.closeDialog(); ctx.reload();
      }
    } });
  }

  /* ---------- new / edit popup ---------- */
  async function openForm(ctx, id, lotNo) {
    const date = TODAY();
    const f = await YJ.get('mill-challans/form', id ? { id, date } : { date });
    const cur = id ? (await YJ.get('mill-challans/' + id)).challan : null;
    const money = YJ.canMoney();
    const eTP = cur && cur.type === 'reprocess' ? 'reprocess' : 'fresh';
    const sel = new Set(), lots = [...new Set(f.tps.map(t => t.lot_no))];
    const d0 = cur ? cur.date : date;
    const mill0 = cur ? cur.mill_id : (YJ.parties('mill')[0] || {}).id;
    const mill = YJ.party(mill0) || {};
    const mRate = f.rates.find(r => r.party_id === mill0 && r.process_id === (cur ? cur.process_id : (procs()[0] || {}).id));
    const allowed0 = cur ? cur.allowed_shortage_bp : (f.mills.find(m => m.id === mill0) || {}).allowed_shortage_bp || f.default_allowed_bp;
    const rate0 = cur ? cur.rate : mRate ? mRate.rate : ((procs()[0] || {}).rate || 0);
    const curIds = cur ? new Set(f.tps.filter(t => t.mill_challan_id === cur.id).map(t => t.id).concat(f.rolls.filter(r => r.mill_challan_id === cur.id || r.status === 'reprocess').map(r => r.id))) : new Set();
    // the grey inward "Send to Mill" passes the lot id; the filter and the pre-tick work on the lot number
    const lotFilter = lotNo ? ((f.tps.find(t => t.lot_id === lotNo) || {}).lot_no || lotNo) : '';
    const rowsFresh = f.tps.map(t => `<tr data-lotrow="${esc(t.lot_no)}" data-tid="${esc(t.id)}" ${lotFilter && t.lot_no !== lotFilter ? 'hidden' : ''}>
        <td class="c"><input type="checkbox" data-tpchk value="${esc(t.id)}" data-mtr="${t.mtr}" data-rate="${money ? t.rate || 0 : 0}" ${curIds.has(t.id) || (!cur && lotFilter && t.lot_no === lotFilter) ? 'checked' : ''}></td>
        <td>${esc(t.lot_no)}</td><td>TP ${esc(t.tp_no)}</td><td class="n">${mt(t.mtr)}</td><td><span class="rack">${esc(t.rack_name || '')}</span></td></tr>`).join('');
    const rowsRe = f.rolls.map(r => `<tr data-tid="${esc(r.id)}"><td class="c"><input type="checkbox" data-tpchk value="${esc(r.id)}" data-mtr="${r.mtr}" data-rate="${money ? r.rate || 0 : 0}" ${curIds.has(r.id) ? 'checked' : ''}></td>
        <td>${esc(r.rfd_lot_no || r.from_challan_no || 'Roll')}</td><td>${esc(r.roll_no)}</td><td class="n">${mt(r.mtr)}</td><td><span class="rack">${esc(r.status === 'checking' ? 'Checking' : r.status === 'free' ? 'Finish stock' : r.status)}</span></td></tr>`).join('');
    const lotSel = `<option value="">All lots</option>` + lots.map(l => `<option value="${esc(l)}" ${l === lotFilter ? 'selected' : ''}>${esc(l)}</option>`).join('');
    const procOpts = YJ.opts(procs(), cur ? cur.process_id : (procs()[0] || {}).id, p => p.name);
    const html = `<form class="dlg" onsubmit="return false">
      <div class="head2"><div><h2>${cur ? 'Edit Challan ' + esc(cur.challan_no) : '+ New Challan'}</h2><p class="note">Pick TPs on the right. Allowed shortage % and process rate come from the mill master.</p></div><button data-close class="xs" type="button">Close</button></div>
      ${cur && (cur.received_mtr || cur.status !== 'open') ? '<p class="note">Mill receive has started: TPs, date, mill and type are fixed.</p>' : ''}
      <div class="yjgrid">
        <div class="yjleft"><div class="fgrid">
          <label>Challan No <input value="${esc(cur ? cur.challan_no : f.no || '')}" readonly class="auto"></label>
          <label>Date <input type="date" name="date" value="${esc(d0)}" ${cur && (cur.received_mtr || cur.status !== 'open') ? 'disabled' : ''}></label>
          <label>Mill <select name="mill_id" data-mill ${cur && (cur.received_mtr || cur.status !== 'open') ? 'disabled' : ''}>${millOpts(mill0)}</select></label>
          <label>Type <select name="type" data-mtype ${cur ? 'disabled' : ''}><option value="fresh" ${eTP === 'fresh' ? 'selected' : ''}>Fresh (grey TP)</option><option value="reprocess" ${eTP === 'reprocess' ? 'selected' : ''}>Re-process (back from checking)</option></select></label>
          <label>Process Type <select name="process_id" data-proc>${procOpts}</select></label>
          <label>Vehicle <input name="vehicle" value="${esc(cur ? cur.vehicle || '' : '')}"></label>
          <label>Driver <input name="driver" value="${esc(cur ? cur.driver || '' : '')}"></label>
          <label>E-way Bill No <input name="eway_no" value="${esc(cur ? cur.eway_no || '' : '')}" placeholder="EWB number" data-ewb></label>
          <label>Expected Return Date <input type="date" name="expected_date" value="${esc(cur ? cur.expected_date || '' : C.addDays(d0, 30))}"></label>
          <label>Allowed Shortage % <input name="allowed_shortage_bp" data-t="pct" value="${esc(YJ.pct(allowed0).replace('%', '').trim())}" ${money ? '' : 'disabled'} ${cur && (cur.status !== 'open' || cur.bill_id) ? 'disabled' : ''}></label>
          <label>Process Rate per Mtr (Rs) <input name="rate" data-t="money" value="${money ? esc(YJ.inVal(rate0)) : ''}" data-prate ${money ? '' : 'disabled'} ${cur && (cur.status !== 'open' || cur.bill_id) ? 'disabled' : ''}></label>
          <label>Colour / Design Instruction <input name="colour_instr" value="${esc(cur ? cur.colour_instr || '' : '')}"></label>
          <label class="w2">Process Instructions <textarea name="instructions" rows="3" style="border:1px solid var(--line);border-radius:9px;padding:8px;font:inherit">${esc(cur ? cur.instructions || '' : '')}</textarea></label>
        </div></div>
        <div class="yjright"><div class="card">
          <div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0" data-listtitle>TP Selection List (grey stock)</h3><label style="min-width:180px">Lot filter <select data-lotfilter>${lotSel}</select></label></div>
          <div class="scroll" style="max-height:44vh"><table class="mo-pick"><thead><tr><th class="c">Pick</th><th>Lot</th><th>TP</th><th class="n">Mtr</th><th>Rack</th></tr></thead><tbody data-tplist>${rowsFresh}</tbody><tbody data-relist hidden>${rowsRe}</tbody></table>
          ${f.tps.length || f.rolls.length ? '' : '<p class="note pad">No grey TP is free to send. Add a weaver inward first.</p>'}</div>
        </div></div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot">
        <div class="l yjtotals"><span>Selected <b data-o="n">0</b></span> <span>Sent Mtr <b data-o="mtr">0.00</b></span>${money ? ' <span>Grey value Rs <b data-o="val">0.00</b></span> <span>Process charge est. Rs <b data-o="proc">0.00</b></span>' : ''}</div>
        <p class="mo-warn" data-ewarn style="margin:0"></p>
        <button type="button" data-act="print-form">Print</button>
        <button type="button" data-close>Cancel</button>
        <button type="button" class="b-grn" data-act="save">${cur ? 'Save Changes' : 'Save Challan'}</button>
      </div>
    </form>`;
    const recalc = d => {
      const type = $('[data-mtype]', d).value, re = type === 'reprocess';
      $('[data-tplist]', d).hidden = re; $('[data-relist]', d).hidden = !re;
      $('[data-listtitle]', d).textContent = re ? 'Re-process: rolls back from checking or finish stock' : 'TP Selection List (grey stock)';
      $('[data-lotfilter]', d).closest('label').hidden = re;
      const pick = $$('[data-tpchk]', d).filter(x => x.checked && (x.closest('tbody').hasAttribute('data-relist') === re)); // the lot filter only hides rows: ticks stay
      const mtrSum = pick.reduce((s, x) => s + Number(x.dataset.mtr), 0);
      const valSum = pick.reduce((s, x) => s + C.amt(Number(x.dataset.mtr), Number(x.dataset.rate)), 0);
      const rateV = YJ.formData(d).rate;
      const proc = money && rateV != null ? C.amt(mtrSum, rateV) : 0;
      const o = k => $(`[data-o="${k}"]`, d);
      o('n').textContent = pick.length; o('mtr').textContent = mt(mtrSum);
      if (money) { o('val').textContent = rs(valSum); o('proc').textContent = rs(proc); }
      const eway = ($('[data-ewb]', d).value || '').trim();
      $('[data-ewarn]', d).textContent = money && valSum > (f.eway_limit || 5000000) && !eway ? 'Grey value is above Rs ' + rs(f.eway_limit || 5000000) + ': E-way Bill No is needed before print.' : '';
      const lf = $('[data-lotfilter]', d).value;
      $$('[data-tplist] tr', d).forEach(tr => { tr.hidden = !!lf && tr.dataset.lotrow !== lf; });
      const m = $('[data-mill]', d).value;
      if (d.dataset.mill !== m && !cur) { d.dataset.mill = m; const mm = f.mills.find(x => x.id === m) || {}; const pr = f.rates.find(r => r.party_id === m && r.process_id === $('[data-proc]', d).value);
        const ai = $('[name=allowed_shortage_bp]', d); if (ai && !ai.disabled) ai.value = YJ.pct(mm.allowed_shortage_bp || f.default_allowed_bp).replace('%', '').trim();
        const ri = $('[data-prate]', d); if (ri && !ri.disabled && pr) ri.value = YJ.inVal(pr.rate); }
    };
    YJ.dialog(html, { cls: 'big', onInput: recalc, actions: {
      save: async (b, d) => YJ.busy(b, async () => {
        const fd = YJ.formData(d), type = $('[data-mtype]', d).value;
        const ids = $$('[data-tpchk]', d).filter(x => x.checked && (x.closest('tbody').hasAttribute('data-relist') === (type === 'reprocess'))).map(x => x.value);
        const body = { date: fd.date, mill_id: fd.mill_id, process_id: fd.process_id, type, vehicle: fd.vehicle, driver: fd.driver, eway_no: fd.eway_no, expected_date: fd.expected_date,
          colour_instr: fd.colour_instr, instructions: fd.instructions };
        if (money) { if (fd.allowed_shortage_bp != null) body.allowed_shortage_bp = fd.allowed_shortage_bp; if (fd.rate != null) body.rate = fd.rate; }
        if (type === 'reprocess') body.roll_ids = ids; else body.tp_ids = ids;
        if (!ids.length) throw new Error(type === 'reprocess' ? 'Pick at least one roll' : 'Pick at least one TP');
        const r = cur ? await YJ.put('mill-challans/' + cur.id, body) : await YJ.post('mill-challans', body);
        YJ.closeDialog();
        YJ.toast(`Saved ${r.challan_no}`); if (r.warnings && r.warnings.length) YJ.toast(r.warnings[0]);
        ctx.reload();
      }).catch(e => { YJ.dlgError(d, e.message); }),
      'print-form': () => { YJ.toast('Save the challan first, then print it from the list'); }
    } });
  }

  /* ---------- A4 challan print (no money on the paper) ---------- */
  async function printChallan(id) {
    const v = await YJ.get('mill-challans/' + encodeURIComponent(id)), c = v.challan, m = v.mill || {};
    const rows = v.items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.tp_no ? 'TP ' + i.tp_no : i.roll_no || '')}</td><td>${esc(i.lot_no || i.rfd_lot_no || '')}</td><td>${esc(i.weaver_name || '')}</td><td class="r">${mt(i.mtr)}</td></tr>`).join('');
    const lim = v.eway_limit || 5000000;
    const eway = c.eway_no ? '' : (c.grey_value > lim ? `<p class="mo-warn" style="color:#b00">E-way Bill No is missing: grey value above Rs ${rs(lim)}.</p>` : '');
    const paper = `<div class="paper">
      ${YJ.paperHead('Mill Outward Challan')}
      <div class="pp-meta"><div><div class="pp-lbl">To (mill)</div><div class="pp-party">${esc(m.name || '')}</div><div>${esc([m.address, m.city, m.pin].filter(Boolean).join(', '))}</div><div>${m.gstin ? 'GSTIN: ' + esc(m.gstin) : ''}${m.state ? ' · ' + esc(m.state) : ''}</div></div>
        <div class="pp-right"><div><span class="pp-lbl">Challan No</span><b>${esc(c.challan_no)}</b></div><div><span class="pp-lbl">Date</span>${YJ.dmy(c.date)}</div><div><span class="pp-lbl">Expected back</span>${c.expected_date ? YJ.dmy(c.expected_date) : '—'}</div><div><span class="pp-lbl">E-way Bill No</span>${esc(c.eway_no || '—')}</div></div></div>
      <div class="pp-meta"><div><div class="pp-lbl">Process</div><div>${esc(c.process_name || '')}</div></div><div><div class="pp-lbl">Quality</div><div>${esc(c.quality_name || YJ.quality(c.quality_id) || '')}${c.hsn ? ' · HSN ' + esc(c.hsn) : ''}</div></div><div><div class="pp-lbl">Vehicle / Driver</div><div>${esc(c.vehicle || '—')} / ${esc(c.driver || '—')}</div></div></div>
      <table class="pp-tbl"><thead><tr><th style="width:34px">Sr</th><th>${c.type === 'reprocess' ? 'Roll No' : 'TP No'}</th><th>Lot</th><th>Weaver</th><th class="r">Mtr</th></tr></thead>
        <tbody>${rows}</tbody><tfoot><tr class="pp-tot"><td colspan="4">Total · ${v.items.length} ${c.type === 'reprocess' ? 'rolls' : 'TPs'}</td><td class="r">${mt(c.sent_mtr)} mtr</td></tr></tfoot></table>
      ${c.colour_instr ? `<p><b>Colour / design:</b> ${esc(c.colour_instr)}</p>` : ''}
      ${c.instructions ? `<p><b>Process instructions:</b> ${esc(c.instructions)}</p>` : ''}
      <p style="font-size:10.5px">Goods sent for job work (process) and to be returned to the sender. Allowed shortage ${YJ.pct(c.allowed_shortage_bp)}. Please return the goods by the expected date.</p>
      ${eway}
      <div class="pp-end"><div class="pp-terms">Sent by: ${esc(YJ.boot.company && YJ.boot.company.name || '')}</div><div class="pp-sign"><div class="pp-signline">Authorised signatory</div></div></div>
      ${YJ.paperFoot()}</div>`;
    YJ.paper(paper, { title: 'Challan ' + c.challan_no });
  }
  YJ.action('mill_challan.new', args => openForm({ reload: () => YJ.refresh(), state: {} }, null, args && args.lot_id));
  YJ.action('mill_challan.view', args => openView({ reload: () => YJ.refresh(), state: {} }, args.id));
  YJ.action('mill_challan.print', args => printChallan(args.id));
})();
