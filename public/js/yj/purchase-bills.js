/* YJ screens: purchase-bills
   Pending Weaver Bills (purchase/bills), Grey Return / Debit Note (purchase/returns).
   Ported from the approved mockup (yj-ui-purchase-bills). Real data from /api/yj/weaver-bills and /api/yj/grey-returns.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ, C = YJ.calc;
  const money = p => YJ.rs(p || 0);
  // HUNT-YJS-01: the GST of a preview follows the save: IGST when the party is of another state (the server's rule)
  const interOf = pid => { const p = YJ.party(pid) || {}, co = (YJ.boot && YJ.boot.company) || {}, to = p.state_code || C.stateOfGstin(p.gstin), from = co.state_code; return !!to && !!from && String(from).padStart(2, '0') !== String(to).padStart(2, '0'); };
  const KIND = { grey_return: 'Damage / return', rate_diff: 'Rate difference', short: 'Short', mill_shortage: 'Mill shortage', job_shortage: 'Jobber shortage', quality: 'Quality claim' };
  const WEAVER_KINDS = ['grey_return', 'rate_diff', 'short'];
  const RED = 'color:var(--red);font-weight:600';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  // error answers with a field or a need marker are handled by the caller
  const fail = e => { YJ.error(e); };

  /* =============== Pending Weaver Bills =============== */
  YJ.css('purchase-bills', '.pb-tp td{white-space:nowrap}.pb-pick{width:18px;height:18px}.pb-mtr{width:104px;text-align:right}');

  YJ.screen('purchase/bills', { title: 'Pending Weaver Bills', roles: ['owner', 'accountant', 'godown'], async render(el, ctx) {
    const st = ctx.state; st.tab = ctx.query.tab === 'entered' ? 'entered' : (st.tab || 'pending'); st.age = ctx.query.f || st.age || 'all'; st.q = st.q || ''; st.weaver = st.weaver || ''; st.broker = st.broker || '';
    const pend = await YJ.get('weaver-bills'); st.lots = pend.rows;
    const ent = st.tab === 'entered' ? await YJ.get('weaver-bills/entered', { from: ctx.period.from, to: ctx.period.to }) : null;
    ctx.actions({
      attach: (id) => openAttach(ctx, null, id || null),
      wa: (id) => openReminder(ctx, id || null, pend),
      view: (id) => openBill(ctx, id),
      edit: (id) => openBill(ctx, id, true),
      xls: () => YJ.exportExcel(st.tab === 'entered' ? 'Weaver Bills' : 'Pending Weaver Bills', 'pbtbl')
    });
    ctx.draw(() => {
      const kpi = pend.kpi, money_ = YJ.canMoney();
      const kpis = YJ.kpis([
        { l: 'Pending Lots', v: kpi.lots, s: 'माल आ गया, bill नहीं आया', c: 'c-amb', go: 'purchase/bills?f=all' },
        { l: 'Pending Mtr', v: YJ.mtr(kpi.mtr) + ' <em>mtr</em>', s: 'inward metres', c: 'c-blu' },
        ...(money_ ? [{ l: 'अंदाज़न रकम Rs', v: YJ.money(kpi.est), s: 'mtr × inward rate, GST अलग', c: 'c-ind' }] : []),
        { l: '15 दिन से ऊपर', v: kpi.over15, s: 'lots', c: 'c-org', go: 'purchase/bills?f=age15' },
        { l: '30 दिन से ऊपर', v: kpi.over30, s: 'lots', c: 'c-red', go: 'purchase/bills?f=age30' }]);
      if (st.tab === 'entered') {
        const rows = ent.rows;
        const cols = [
          { k: 'no', l: 'Bill No', v: r => r.bill_no, r: r => `<span class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.bill_no)}</span>` },
          { k: 'date', l: 'Bill Date', v: r => r.bill_date, r: r => YJ.dmy(r.bill_date) },
          { k: 'w', l: 'Weaver', v: r => r.party_name, r: r => esc(r.party_name) },
          { k: 'lots', l: 'Lots', r: r => esc(r.lots || '') },
          { k: 'mtr', l: 'Mtr', n: 1, v: r => r.mtr, r: r => YJ.mtr(r.mtr) },
          { k: 'rate', l: 'Rate', n: 1, money: 1, v: r => r.rate, r: r => YJ.rate(r.rate) },
          { k: 'tot', l: 'Total', n: 1, money: 1, v: r => r.total, r: r => YJ.rs(r.total) },
          { k: 'tds', l: 'TDS', n: 1, money: 1, v: r => r.tds, r: r => YJ.rs(r.tds) },
          { k: 'net', l: 'Net Payable', n: 1, money: 1, v: r => r.net_payable, r: r => YJ.rs(r.net_payable) },
          { k: 'due', l: 'Due Date', v: r => r.due_date, r: r => YJ.dmy(r.due_date) },
          { k: 'msme', l: 'MSME 45 दिन', v: r => r.msme_pay_by || '', r: r => r.msme_pay_by ? YJ.dmy(r.msme_pay_by) : '—' },
          { k: 'st', l: 'Status', r: r => YJ.status(r.pay_status) },
          { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button>${YJ.canWrite() && !r.cancelled ? `<button data-act="edit" data-id="${esc(r.id)}">Edit</button>` : ''}</div>` }];
        const shown = rows.filter(r => YJ.hit(st.q, r.bill_no, r.party_name, r.lots));
        el.innerHTML = kpis + `<div class="tool card">${seg(st)}${YJ.search('q', st.q, 'Search bill, weaver, lot')}
            <div class="acts"><button data-act="xls">Excel</button></div></div>
          <div class="card">${YJ.table('pbtbl', cols, shown, { onRow: id => openBill(ctx, id), empty: 'No weaver bills in this period.' })}</div>`;
        return;
      }
      const ages = { all: () => true, age15: r => r.days > 15, age30: r => r.days > 30 };
      const lots = pend.rows.filter(ages[st.age] || ages.all)
        .filter(r => !st.weaver || r.weaver_id === st.weaver).filter(r => !st.broker || r.broker_id === st.broker)
        .filter(r => YJ.hit(st.q, r.lot_no, r.weaver_name, r.broker_name, r.challan_no, r.quality_name));
      const cnt = { all: pend.rows.length, age15: pend.rows.filter(ages.age15).length, age30: pend.rows.filter(ages.age30).length };
      const cols = [
        { k: 'no', l: 'Lot No', v: r => r.lot_no, r: r => `<span class="lnk">${esc(r.lot_no)}</span>` },
        { k: 'date', l: 'Inward Date', v: r => r.date, r: r => YJ.dmy(r.date) },
        { k: 'w', l: 'Weaver', v: r => r.weaver_name, r: r => esc(r.weaver_name || '') },
        { k: 'b', l: 'Broker', v: r => r.broker_name || '', r: r => esc(r.broker_name || '—') },
        { k: 'ch', l: 'Challan No', v: r => r.challan_no, r: r => esc(r.challan_no) },
        { k: 'q', l: 'Quality', v: r => r.quality_name || '', r: r => esc(r.quality_name || '') },
        { k: 'mtr', l: 'Mtr', n: 1, v: r => r.total_mtr, r: r => YJ.mtr(r.total_mtr) },
        { k: 'rate', l: 'Rate', n: 1, money: 1, v: r => r.rate, r: r => YJ.rate(r.rate) },
        { k: 'est', l: 'अंदाज़न Amount', n: 1, money: 1, v: r => r.est, r: r => YJ.rs(r.est) },
        { k: 'days', l: 'कितने दिन हुए', n: 1, v: r => r.days, r: r => YJ.chip(r.days + ' दिन', r.days > 30 ? 'rt-red' : r.days > 15 ? 'rt-amb' : 'rt-mut') },
        { k: 'act', l: '', x: false, r: r => `<div class="acts">${YJ.canWrite() ? `<button class="b-ind" data-act="attach" data-id="${esc(r.id)}">Attach Bill</button>` : ''}<button data-act="wa" data-id="${esc(r.id)}">WhatsApp reminder</button></div>` }];
      const wOpts = [['', 'All weavers']].concat(YJ.parties('weaver').map(p => [p.id, p.name]));
      const bOpts = [['', 'All brokers']].concat(YJ.parties('broker').map(p => [p.id, p.name]));
      el.innerHTML = kpis + `<div class="tool card">
          <div class="seg" role="group">${[['all', 'All', cnt.all], ['age15', '15 दिन से ऊपर', cnt.age15], ['age30', '30 दिन से ऊपर', cnt.age30]].map(([v, l, n]) => `<button class="${st.age === v ? 'on' : ''}" data-seg="${v}" data-key="age">${esc(l)}<i>${n}</i></button>`).join('')}</div>
          ${YJ.search('q', st.q, 'Search lot, weaver, broker, challan')}
          <select data-sel="weaver" style="width:auto" aria-label="Weaver">${wOpts.map(([v, l]) => `<option value="${esc(v)}" ${v === st.weaver ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <select data-sel="broker" style="width:auto" aria-label="Broker">${bOpts.map(([v, l]) => `<option value="${esc(v)}" ${v === st.broker ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <div class="sp">
            ${YJ.canWrite() ? '<button class="b-ind" data-act="attach">Attach Bill</button>' : ''}
            <button data-act="wa">WhatsApp reminder</button>
            <button class="b-pdf" data-act="xls">Export Excel</button>
          </div></div>
        <div class="card">${YJ.table('pbtbl', cols, lots, { onRow: id => openAttach(ctx, null, id), empty: 'No lot is waiting for a bill.' })}</div>
        <p class="note" style="margin-top:8px">Pending Lots (${pend.rows.length}) = the Dashboard card = the Bill Pending tab of Weaver Inward. Bill आते ही यहीं से चढ़ाओ; वही purchase entry है।</p>`;
    });
    // a tab to switch between pending and entered bills (the list stays in this screen)
    el.addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) { ctx.state.tab = b.dataset.tab; ctx.reload(); } });
    bindSel(el, ctx);
  } });

  const seg = st => `<div class="seg" role="group"><button class="${st.tab !== 'entered' ? 'on' : ''}" data-tab="pending">Pending lots</button><button class="${st.tab === 'entered' ? 'on' : ''}" data-tab="entered">Entered bills</button></div>`;
  // filters (weaver / broker selects) live in ctx.state and redraw without a fetch
  function bindSel(el, ctx) {
    el.addEventListener('change', e => { const s = e.target.dataset.sel; if (!s) return; ctx.state[s] = e.target.value; ctx.reload(); });
  }

  // Attach Bill popup (new bill, or the pending lot picked) — one weaver per bill, several lots of that weaver allowed
  function openAttach(ctx, billId, lotId, extra) {
    if (!YJ.canWrite()) return;
    // lots of the bill being edited are not pending any more: they come in as extra
    const seen = new Set(), list = (extra || []).concat(ctx.state.lots || []).filter(l => !seen.has(l.id) && seen.add(l.id));
    const first = list.find(l => l.id === lotId) || (extra && extra[0]) || list[0];
    if (!first) { YJ.toast('No pending lot in this list.'); return; }
    const w0 = first.weaver_id;
    const weavers = YJ.parties('weaver').filter(p => list.some(l => l.weaver_id === p.id));
    const html = `<form class="dlg" data-pbdlg onsubmit="return false">
      <div class="head2"><div><h2>Attach Bill</h2><p class="note">Weaver का bill यहीं चढ़ाओ; वही purchase entry है। एक bill में कई lots (एक ही weaver के) चुन सकते हैं।</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid">
        <div class="yjleft"><div class="sec">Bill</div><div class="fgrid">
          ${YJ.field('Weaver', `<select name="weaver_id" data-pbw>${weavers.map(p => `<option value="${esc(p.id)}" ${p.id === w0 ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`)}
          ${YJ.field('Invoice No', '<input name="bill_no" required data-t="" autocomplete="off">')}
          ${YJ.field('Invoice Date', `<input name="bill_date" type="date" value="${YJ.today()}" required>`)}
          ${YJ.field('Rate / Mtr (Rs)', '<input name="rate" data-t="money" inputmode="decimal" data-pbrate>')}
          ${YJ.field('GST %', `<input name="gst_bp" data-t="pct" value="5" inputmode="decimal">`)}
          ${YJ.field('धारा days', '<input readonly class="auto" data-pbo="dhara">')}
          ${YJ.field('Due Date', '<input readonly class="auto" data-pbo="due">')}
          ${YJ.field('Round-off (Rs)', '<input name="round_off" data-t="money" inputmode="decimal" data-pbro>')}
          <label class="chk w2"><span><input type="checkbox" name="tds_on" data-pbtds> 194Q TDS check (0.1%)</span></label>
          <p class="note w2" data-pbo="tdsnote" style="margin:0"></p>
          ${YJ.field('Remarks', '<input name="remarks">', 'w2')}
        </div></div>
        <div class="yjright">
          <div class="card"><div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Lot(s) in this bill</h3><span class="note" data-pbo="picked"></span></div>
            <div class="scroll" style="max-height:30vh"><table><thead><tr><th>Pick · Lot</th><th>Inward</th><th class="n">Inward Mtr</th><th class="n">Bill Mtr</th></tr></thead><tbody data-pblots></tbody></table></div></div>
          <div data-pbwarn style="display:grid;gap:4px"></div>
          <div class="card"><div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Purchase entry on save</h3></div>
            <div class="scroll"><table><thead><tr><th>Ledger</th><th class="n">Dr Rs</th><th class="n">Cr Rs</th></tr></thead><tbody data-pbpost></tbody></table></div></div>
        </div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot" style="position:sticky;bottom:0;z-index:4;background:var(--solid)">
        <div class="l yjtotals" style="flex:1 1 520px"><span>Lots <b data-pbo="n">0</b></span> <span>Bill Mtr <b data-pbo="mtr">0.00</b></span> <span>Taxable Rs <b data-pbo="tax">0.00</b></span> <span>GST Rs <b data-pbo="gst">0.00</b></span> <span>Round-off Rs <b data-pbo="ro">0.00</b></span> <span>Bill Amount Rs <b data-pbo="bill">0.00</b></span> <span>TDS Rs <b data-pbo="tds">0.00</b></span> <span>Net payable Rs <b data-pbo="net">0.00</b></span></div>
        <button data-close>Cancel</button><button class="b-grn" data-act="save">Save Bill</button>
      </div></form>`;
    const d = YJ.dialog(html, { cls: 'big', onInput: dd => recalc(dd, list), actions: { save: (b, dd) => YJ.busy(b, () => save(dd, ctx, list)) } });
    d.dataset.billId = billId || '';
    setTimeout(() => {
      const root = document.querySelector('dialog.yjdlg[open]') || d;
      const tb = root.querySelector('[data-pblots]');
      tb.innerHTML = list.map(l => `<tr data-lot="${esc(l.id)}" data-w="${esc(l.weaver_id)}" data-rate="${l.rate}" data-inw="${l.total_mtr}">
          <td><label style="display:flex;gap:10px;align-items:center"><input type="checkbox" class="pb-pick" name="pick" ${l.id === first.id ? 'checked' : ''}><span><b style="white-space:nowrap">${esc(l.lot_no)}</b><div class="note">${esc(l.weaver_name || '')}</div></span></label></td>
          <td style="white-space:nowrap">${YJ.dmy(l.date)}<div class="note">${esc(l.challan_no)}</div></td>
          <td class="n">${YJ.mtr(l.total_mtr)}<div class="note">@ ${YJ.rate(l.rate)}</div></td>
          <td class="n"><input class="pb-mtr" name="mtr" data-t="mtr" value="${YJ.inVal(l.total_mtr)}" aria-label="Bill Mtr ${esc(l.lot_no)}"></td></tr>`).join('');
      const rate = root.querySelector('[name=rate]'); if (rate) rate.value = YJ.inVal(first.rate);
      const gstIn = root.querySelector('[name=gst_bp]'); if (gstIn && first.gst_bp != null) gstIn.value = YJ.pct(first.gst_bp).replace('%', '').trim();
      recalc(root, list);
    }, 0);
    return d;
  }

  // TDS (194Q) of the bill being typed comes from the server (the same answer the save uses); net payable = bill - TDS
  async function footTds(d, c) {
    const on = !!(d.querySelector('[name=tds_on]') || {}).checked, o = k => d.querySelector(`[data-pbo="${k}"]`);
    const seq = d._tdsSeq = (d._tdsSeq || 0) + 1;
    let tds = 0, note = '';
    if (on && c.w && c.taxable > 0) {
      const iso = (d.querySelector('[name=bill_date]') || {}).value || YJ.today();
      const t = await YJ.get('weaver-bills/tds-check', { weaver_id: c.w, date: iso, taxable: c.taxable, exclude: d.dataset.billId || '' });
      tds = t.applies ? t.amount : 0; note = t.applies ? `${t.section} ${YJ.pct(t.bp)} · TDS Rs ${money(tds)}` : 'TDS does not apply (below the threshold)';
    }
    if (seq !== d._tdsSeq) return;
    if (o('tds')) o('tds').textContent = money(tds);
    if (o('net')) o('net').textContent = money(c.bill - tds);
    if (o('tdsnote')) o('tdsnote').textContent = note;
  }
  // lots of one weaver, picked rows and the bill figures (preview; the server computes the saved figures)
  function calcBill(d) {
    const w = (d.querySelector('[data-pbw]') || {}).value;
    const rows = $$('[data-pblots] tr', d).filter(r => r.dataset.w === w && $('[name=pick]', r).checked);
    const billH = rows.reduce((s, r) => s + (C.toMtr($('[name=mtr]', r).value) || 0), 0), inwH = rows.reduce((s, r) => s + (+r.dataset.inw || 0), 0);
    const rateP = C.toPaise(($('[name=rate]', d) || {}).value || '') || 0, taxable = C.amt(billH, rateP), bp = C.toBp(($('[name=gst_bp]', d) || {}).value || '5') || 0;
    const gst = C.gstTotal(taxable, bp, interOf(w)), ro = C.toPaise(($('[name=round_off]', d) || {}).value || '') || 0;
    return { w, rows, billH, inwH, rateP, taxable, gst, ro, bill: taxable + gst + ro, mtrDiff: rows.length && billH !== inwH };
  }
  function recalc(d, list) {
    const c = calcBill(d), o = k => d.querySelector(`[data-pbo="${k}"]`);
    if (d.dataset.w !== c.w) { // weaver changed: only that weaver's lots can be picked
      const first = d.dataset.w === undefined ? null : undefined; d.dataset.w = c.w;
      $$('[data-pblots] tr', d).forEach(r => { const ok = r.dataset.w === c.w; $('[name=pick]', r).disabled = !ok; if (!ok) $('[name=pick]', r).checked = false; r.style.opacity = ok ? '' : '.5'; });
    }
    const lot = list.find(l => c.rows[0] && l.id === c.rows[0].dataset.lot);
    if (o('dhara')) o('dhara').value = lot ? (YJ.party(c.w) || {}).credit_days || '' : '';
    const iso = (d.querySelector('[name=bill_date]') || {}).value, dh = (YJ.party(c.w) || {}).credit_days || (YJ.boot.settings || {}).default_credit_days;
    if (o('due')) o('due').value = iso && dh ? YJ.dmy(C.dueDate(iso, dh)) : '—';
    if (o('picked')) o('picked').textContent = c.rows.length + ' picked · other weaver lots need a separate bill';
    if (o('n')) o('n').textContent = c.rows.length;
    if (o('mtr')) o('mtr').textContent = YJ.mtr(c.billH);
    if (o('tax')) o('tax').textContent = money(c.taxable); if (o('gst')) o('gst').textContent = money(c.gst);
    if (o('ro')) o('ro').textContent = money(c.ro); if (o('bill')) o('bill').textContent = money(c.bill);
    footTds(d, c);
    const warn = d.querySelector('[data-pbwarn]'), lines = [];
    if (c.mtrDiff) lines.push(`<p class="note" style="margin:0;${RED}">Bill के meter ${YJ.mtr(c.billH)} और inward के meter ${YJ.mtr(c.inwH)} अलग हैं। Save पर पूछेगा।</p>`);
    if (lot && c.rateP && c.rateP !== lot.rate) lines.push(`<p class="note" style="margin:0">Bill का rate inward के rate (${YJ.rate(lot.rate)}) से अलग है: ${esc(lot.lot_no)} की cost इस rate से सुधरेगी।</p>`);
    if (warn) warn.innerHTML = lines.join('');
    const post = [['Grey Purchase', c.taxable, 0], ['Input GST', c.gst, 0]];
    if (c.ro) post.push(['Round-off', c.ro > 0 ? c.ro : 0, c.ro < 0 ? -c.ro : 0]);
    post.push([YJ.partyName(c.w), 0, c.bill]);
    const tb = d.querySelector('[data-pbpost]'); if (tb) { const dr = post.reduce((s, p) => s + p[1], 0), cr = post.reduce((s, p) => s + p[2], 0);
      tb.innerHTML = post.map(p => `<tr><td>${esc(p[0])}</td><td class="n">${p[1] ? YJ.rs(p[1]) : ''}</td><td class="n">${p[2] ? YJ.rs(p[2]) : ''}</td></tr>`).join('') + `<tr><td><b>Total</b></td><td class="n"><b>${YJ.rs(dr)}</b></td><td class="n"><b>${YJ.rs(cr)}</b></td></tr>`; }
  }
  async function save(d, ctx, list, mtrOk) {
    const c = calcBill(d), v = YJ.formData(d);
    const body = { weaver_id: c.w, bill_no: v.bill_no, bill_date: v.bill_date, rate: v.rate, gst_bp: v.gst_bp, round_off: v.round_off || 0, tds_on: v.tds_on || 0, remarks: v.remarks || '', mtr_ok: mtrOk ? 1 : 0,
      lines: c.rows.map(r => ({ lot_id: r.dataset.lot, mtr: C.toMtr($('[name=mtr]', r).value) })) };
    if (!body.lines.length) throw new Error('कम से कम एक lot चुनो।');
    const id = d.dataset.billId;
    try {
      const r = id ? await YJ.put('weaver-bills/' + id, body) : await YJ.post('weaver-bills', body);
      YJ.closeDialog(); YJ.toast('Saved: ' + (v.bill_no || '') + ' · net Rs ' + money(r.net_payable)); ctx.reload();
    } catch (e) {
      if (e.need === 'mtr_ok' || (e.body && e.body.error && e.body.error.need === 'mtr_ok')) {
        const yes = await YJ.confirm(e.message + ' Save करें?', { ok: 'हाँ, इसी से चढ़ाओ', cancel: 'नहीं' });
        if (yes) return save(d, ctx, list, true);
        return;
      }
      YJ.dlgError(d, e.message);
    }
  }

  // WhatsApp reminder: opens wa.me with the text (the user sends it); nothing is sent by the server
  function openReminder(ctx, lotId, pend) {
    const picked = lotId ? pend.rows.filter(r => r.id === lotId) : pend.rows;
    if (!picked.length) { YJ.toast('No pending lot in this list.'); return; }
    // one reminder = one weaver: the message goes to the weaver of the first lot, and only his lots are counted in it
    const r0 = picked[0], p = YJ.party(r0.weaver_id) || {}, rows = picked.filter(r => r.weaver_id === r0.weaver_id);
    const msg = `नमस्ते, YAMUNAJI CREATION से। Challan ${r0.challan_no} (${YJ.dmy(r0.date)}, ${YJ.mtr(r0.total_mtr)} mtr, lot ${r0.lot_no}) का माल आ गया है पर bill अभी नहीं आया, ${r0.days} दिन हुए। कृपया bill भेजें।`;
    YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>WhatsApp reminder</h2><p class="note">Bill भेजने की याद: weaver को। ${rows.length} lot.</p></div><button data-close class="xs">Close</button></div>
      <label>Message <textarea rows="4" data-msg style="border:1px solid var(--line);border-radius:9px;padding:8px;font:inherit;width:100%">${esc(msg)}</textarea></label>
      ${YJ.waPreview({ name: p.name || r0.weaver_name, phone: p.phone, text: msg })}
      <div class="foot acts"><button data-close>Cancel</button><button class="b-grn" data-act="send">Open WhatsApp</button></div></div>`, { cls: '', actions: { send: (b, d) => { YJ.whatsapp(p.phone, $('[data-msg]', d).value); } } });
  }

  // one bill: summary, lots, ledger lines, what was adjusted against it; Edit reopens the popup
  async function openBill(ctx, id, edit) {
    try {
      const v = await YJ.get('weaver-bills/' + id);
      if (edit) { openEdit(ctx, v); return; }
      const b = v.bill, gl = v.gl || [];
      const lotsHtml = (v.lots || []).map(l => `<tr><td>${esc(l.lot_no)}</td><td>${YJ.dmy(l.date)}</td><td>${esc(l.challan_no)}</td><td class="n">${YJ.mtr(l.mtr)}</td><td class="n">${YJ.rate(l.rate)}</td><td class="n">${YJ.rs(l.amount)}</td></tr>`).join('');
      const glHtml = gl.map(g => `<tr><td>${esc(g.ledger_name || g.ledger_id)}${g.party_id ? ' · ' + esc(YJ.partyName(g.party_id)) : ''}</td><td class="n">${g.dr ? YJ.rs(g.dr) : ''}</td><td class="n">${g.cr ? YJ.rs(g.cr) : ''}</td></tr>`).join('');
      const money_ = YJ.canMoney();
      const html = `<div class="dlg"><div class="head2"><div><h2>Weaver Bill ${esc(b.bill_no)}</h2><p class="note">${esc(b.party_name || '')} · ${YJ.dmy(b.bill_date)}${b.cancelled ? ' · CANCELLED' : ''}</p></div><button data-close class="xs">Close</button></div>
        ${money_ ? YJ.kpis([{ l: 'Taxable', v: YJ.money(b.taxable), c: 'c-ind' }, { l: 'GST', v: YJ.money(b.cgst + b.sgst + b.igst), c: 'c-blu' }, { l: 'TDS', v: YJ.money(b.tds), c: 'c-amb' }, { l: 'Net Payable', v: YJ.money(b.net_payable), c: 'c-grn' }, { l: 'Pending', v: YJ.money(b.pending), c: 'c-red' }, { l: 'Due Date', v: YJ.dmy(b.due_date), c: 'c-org' }], 'six') : ''}
        <div class="card"><div class="scroll" style="max-height:30vh"><table><thead><tr><th>Lot</th><th>Inward</th><th>Challan</th><th class="n">Bill Mtr</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>${lotsHtml}</tbody></table></div></div>
        ${money_ ? `<div class="card" style="margin-top:8px"><div class="scroll" style="max-height:26vh"><table><thead><tr><th>Ledger on save</th><th class="n">Dr Rs</th><th class="n">Cr Rs</th></tr></thead><tbody>${glHtml}</tbody></table></div></div>` : ''}
        <div class="foot acts">${b.cancelled ? '' : `<button data-act="cancel" data-id="${esc(id)}">Cancel bill</button>`}<button data-act="print">Print</button><button data-close>Close</button></div></div>`;
      YJ.dialog(html, { cls: 'big', actions: {
        cancel: async (btn, d) => { const why = await YJ.ask('Reason for cancelling this bill', { label: 'Reason', value: '' }); if (why === null) return; await YJ.post('weaver-bills/' + id + '/cancel', { reason: why }); YJ.closeDialog(); YJ.toast('Bill cancelled'); ctx.reload(); },
        print: () => YJ.paper(billPaper(v), { title: 'Weaver Bill ' + b.bill_no }) } });
    } catch (e) { fail(e); }
  }
  function openEdit(ctx, v) {
    const extra = v.lots.map(l => ({ id: l.lot_id, lot_no: l.lot_no, date: l.date, challan_no: l.challan_no, total_mtr: l.total_mtr, rate: l.inward_rate || l.rate,
      weaver_id: v.bill.party_id, weaver_name: v.bill.party_name, quality_name: l.quality_name }));
    const d = openAttach(ctx, v.bill.id, null, extra);
    const list = extra.concat(ctx.state.lots || []);
    setTimeout(() => {
      const root = document.querySelector('dialog.yjdlg[open]'); if (!root) return;
      root.dataset.billId = v.bill.id;
      root.querySelector('[name=bill_no]').value = v.bill.bill_no; root.querySelector('[name=bill_date]').value = v.bill.bill_date;
      root.querySelector('[name=rate]').value = YJ.inVal(v.bill.rate); root.querySelector('[name=gst_bp]').value = YJ.pct(v.bill.gst_bp).replace('%', '');
      root.querySelector('[name=round_off]').value = YJ.inVal(v.bill.round_off); root.querySelector('[name=tds_on]').checked = !!v.bill.tds;
      root.querySelector('[name=remarks]').value = v.bill.remarks || '';
      const pick = new Map(v.lots.map(l => [l.lot_id, l.mtr]));
      $$('[data-pblots] tr', root).forEach(r => { const m = pick.get(r.dataset.lot); $('[name=pick]', r).checked = m != null; if (m != null) $('[name=mtr]', r).value = YJ.inVal(m); });
      recalc(root, list);
    }, 30);
  }

  // A4 bill paper for the print
  function billPaper(v) {
    const b = v.bill;
    return `<div class="paper">${YJ.paperHead('Weaver Purchase Bill')}
      <div class="pp-meta"><div><div class="pp-lbl">Weaver</div><div class="pp-party">${esc(b.party_name || '')}</div></div><div class="pp-right"><span class="pp-lbl">Invoice No</span>${esc(b.bill_no)}<br><span class="pp-lbl">Date</span>${YJ.dmy(b.bill_date)}</div></div>
      <table class="pp-tbl"><thead><tr><th>Lot</th><th>Challan</th><th class="r">Mtr</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>${(v.lots || []).map(l => `<tr><td>${esc(l.lot_no)}</td><td>${esc(l.challan_no)}</td><td class="r">${YJ.mtr(l.mtr)}</td><td class="r">${YJ.rate(l.rate)}</td><td class="r">${YJ.rs(l.amount)}</td></tr>`).join('')}</tbody>
      <tfoot><tr class="pp-tot"><td colspan="4">Taxable</td><td class="r">${YJ.rs(b.taxable)}</td></tr><tr><td colspan="4">GST ${YJ.pct(b.gst_bp)}</td><td class="r">${YJ.rs(b.cgst + b.sgst + b.igst)}</td></tr><tr><td colspan="4">Round-off</td><td class="r">${YJ.rs(b.round_off)}</td></tr><tr class="pp-cb"><td colspan="4">Total</td><td class="r">${YJ.rs(b.total)}</td></tr><tr><td colspan="4">Less TDS ${esc(b.tds_section || '')}</td><td class="r">${YJ.rs(b.tds)}</td></tr><tr class="pp-cb"><td colspan="4">Net payable</td><td class="r">${YJ.rs(b.net_payable)}</td></tr></tfoot></table>
      <div class="pp-words">Rupees ${esc(C.amountInWords(b.net_payable).replace(/^Rupees /, ''))}</div>${YJ.paperFoot()}</div>`;
  }

  /* =============== Grey Return / Debit Note =============== */
  YJ.screen('purchase/returns', { title: 'Grey Return / Debit Note', roles: ['owner', 'accountant', 'sales', 'viewer', 'godown'], async render(el, ctx) {
    const st = ctx.state; st.q = st.q || ''; st.kind = st.kind || '';
    const list = await YJ.get('grey-returns', { from: ctx.period.from, to: ctx.period.to });
    ctx.actions({ new: () => openDn(ctx), view: id => openDnView(ctx, id), xls: () => YJ.exportExcel('Grey Return Debit Note', 'dntbl') });
    ctx.draw(() => {
      const k = list.kpi, money_ = YJ.canMoney();
      const kpis = YJ.kpis([
        { l: 'Returns this month', v: k.returns, s: 'Damage / return DN', c: 'c-amb' },
        { l: 'Return Mtr', v: YJ.mtr(k.return_mtr) + ' <em>mtr</em>', s: 'TPs back to weaver', c: 'c-blu' },
        ...(money_ ? [{ l: 'Debit Note Rs', v: YJ.money(k.total), s: 'with GST', c: 'c-ind' }] : []),
        { l: 'अभी खुला', v: k.open, s: 'weaver ने अभी नहीं माना', c: 'c-org' }]);
      const rows = list.rows.filter(r => (!st.kind || r.kind === st.kind) && YJ.hit(st.q, r.dn_no, r.party_name, r.lot_no, r.bill_no));
      const cols = [
        { k: 'no', l: 'DN No', v: r => r.dn_no, r: r => `<span class="lnk">${esc(r.dn_no)}</span>` },
        { k: 'date', l: 'Date', v: r => r.date, r: r => YJ.dmy(r.date) },
        { k: 'p', l: 'Party', v: r => r.party_name, r: r => esc(r.party_name || '') },
        { k: 'lot', l: 'Lot / Ref', v: r => r.lot_no || '', r: r => esc(r.lot_no || '—') },
        { k: 'reason', l: 'Reason', v: r => r.reason || '', r: r => esc(KIND[r.kind] || r.reason || '') },
        { k: 'tp', l: 'TP count', n: 1, v: r => r.tp_count, r: r => r.tp_count || '—' },
        { k: 'mtr', l: 'Mtr', n: 1, v: r => r.mtr, r: r => YJ.mtr(r.mtr) },
        { k: 'amt', l: 'Amount', n: 1, money: 1, v: r => r.taxable, r: r => YJ.rs(r.taxable) },
        { k: 'gst', l: 'GST', n: 1, money: 1, v: r => r.cgst + r.sgst + r.igst, r: r => YJ.rs(r.cgst + r.sgst + r.igst) },
        { k: 'tot', l: 'Total', n: 1, money: 1, v: r => r.total, r: r => YJ.rs(r.total) },
        { k: 'st', l: 'Status', r: r => r.cancelled ? YJ.status('Cancelled') : YJ.status(r.status === 'adjusted' ? 'Adjusted' : r.status === 'accepted' ? 'Accepted' : 'Open') },
        { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View / Print</button></div>` }];
      el.innerHTML = kpis + `<div class="tool card">
          <div class="seg" role="group">${[['', 'All'], ...Object.entries(KIND)].map(([v, l]) => `<button class="${st.kind === v ? 'on' : ''}" data-seg="${v}" data-key="kind">${esc(l)}</button>`).join('')}</div>
          ${YJ.search('q', st.q, 'Search DN, party, lot, bill')}
          <div class="sp">${YJ.canWrite() ? '<button class="b-ind" data-act="new">+ New Return / DN</button>' : ''}<button class="b-pdf" data-act="xls">Export Excel</button></div></div>
        <div class="card">${YJ.table('dntbl', cols, rows, { onRow: id => openDnView(ctx, id), empty: 'No grey return or debit note in this period.' })}</div>`;
    });
  } });

  // New Return / DN popup
  function openDn(ctx) {
    const kinds = Object.entries(KIND).map(([v, l]) => [v, l]);
    const html = `<form class="dlg" data-dndlg onsubmit="return false">
      <div class="head2"><div><h2>Grey Return / Debit Note</h2><p class="note">माल वापस गया तो TP grey stock से घटते हैं; rate difference और claim में stock नहीं हिलता।</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid"><div class="yjleft"><div class="sec">Header</div><div class="fgrid">
        ${YJ.field('Reason', `<select name="kind" data-dnk>${kinds.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>`)}
        ${YJ.field('Date', `<input name="date" type="date" value="${YJ.today()}" required>`)}
        ${YJ.field('Weaver / Mill / Jobber', YJ.partyPicker('party_id', ['weaver', 'mill', 'jobber'], '', { placeholder: 'Search party', required: true }), 'w2')}
        <div class="w2" data-dnlotbox>${YJ.field('Lot', '<select name="lot_id" data-dnlot><option value="">— choose a weaver first —</option></select>', '')}</div>
        <div class="w2" data-dncl hidden>${YJ.field('Challan / bill of the note', '<select name="ref" data-dnref></select>', '')}</div>
        ${YJ.field('Rate (Rs / mtr)', '<input name="rate" data-t="money" inputmode="decimal" placeholder="lot rate for return">')}
        ${YJ.field('Amount (Rs)', '<input name="amount" data-t="money" inputmode="decimal">')}
        ${YJ.field('Mtr (for claims / rate diff)', '<input name="mtr" data-t="mtr" inputmode="decimal">')}
        ${YJ.field('GST %', '<input name="gst_bp" data-t="pct" value="5" inputmode="decimal">')}
        ${YJ.field('e-way bill no', '<input name="eway_no" data-t="" maxlength="30">')}
        ${YJ.field('Remarks', '<input name="remarks">', 'w2')}
      </div></div>
      <div class="yjright"><div class="card"><div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">TPs of the lot</h3><span class="note" data-dnn></span></div>
        <div class="scroll" style="max-height:34vh"><table><thead><tr><th>Pick · TP</th><th class="n">TP Mtr</th><th class="n">Short Mtr</th><th>Stage</th></tr></thead><tbody data-dntps><tr><td colspan="4" class="c note">Party और lot चुनो</td></tr></tbody></table></div></div>
        <div class="card" style="margin-top:8px"><div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Totals</h3></div><div class="pad yjtotals" data-dntot><span>Mtr <b>0.00</b></span> <span>Amount Rs <b>0.00</b></span> <span>GST Rs <b>0.00</b></span> <span>Total Rs <b>0.00</b></span></div></div>
      </div></div>
      <p class="yjerr" data-err></p>
      <div class="foot"><button data-close>Cancel</button><button class="b-grn" data-act="save">Save Debit Note</button></div></form>`;
    const dlg = YJ.dialog(html, { cls: 'big', onInput: d => dnRecalc(d), actions: { save: (b, d) => YJ.busy(b, () => dnSave(d, ctx)) } });
    setTimeout(() => {
      const d = document.querySelector('dialog.yjdlg[open]'); if (!d) return;
      const sel = d.querySelector('[name=kind]'); sel.addEventListener('change', () => dnKindChange(d));
      d.addEventListener('change', async e => { if (e.target.name === 'party_id' || e.target.name === 'lot_id') await dnLoad(d); });
      dnKindChange(d);
    }, 0);
    return dlg;
  }
  function dnKindChange(d) {
    const k = d.querySelector('[name=kind]').value, weaver = WEAVER_KINDS.includes(k);
    d.querySelector('[data-dnlotbox]').hidden = !weaver; d.querySelector('[data-dncl]').hidden = weaver;
    const role = weaver ? 'weaver' : k === 'job_shortage' ? 'jobber' : k === 'mill_shortage' ? 'mill' : '';
    if (role) { const cur = d.querySelector('[name=party_id]').value; const fresh = YJ.partyPicker('party_id', role, cur, { placeholder: 'Search ' + role, required: true }); const box = d.querySelector('[name=party_id]').closest('label'); box.outerHTML = `<label class="w2">${esc('Weaver / Mill / Jobber')} ${fresh}</label>`; }
    dnRecalc(d); dnLoad(d);
  }
  async function dnLoad(d) {
    const party = d.querySelector('[name=party_id]').value, k = d.querySelector('[name=kind]').value;
    if (!party) return;
    if (WEAVER_KINDS.includes(k)) {
      const r = await YJ.get('grey-returns/lots', { party_id: party });
      const lotSel = d.querySelector('[name=lot_id]'), keep = lotSel.value; // picking a lot comes through here too: keep the pick
      lotSel.innerHTML = '<option value="">— choose lot —</option>' + r.rows.map(l => `<option value="${esc(l.id)}">${esc(l.lot_no)} · ${YJ.dmy(l.date)} · ${YJ.mtr(l.total_mtr)} mtr${l.bill_no ? ' · bill ' + esc(l.bill_no) : ' · no bill'}</option>`).join('');
      if (r.rows.some(l => l.id === keep)) lotSel.value = keep;
      if (lotSel.value) { const t = await YJ.get('grey-returns/lot-tps', { lot_id: lotSel.value }); paintTps(d, t); }
      else { d.querySelector('[data-dntps]').innerHTML = '<tr><td colspan="4" class="c note">Party और lot चुनो</td></tr>'; d.querySelector('[data-dnn]').textContent = ''; }
    } else {
      const r = await YJ.get('grey-returns/refs', { party_id: party });
      d.querySelector('[data-dnref]').innerHTML = '<option value="">— none —</option>' + r.challans.map(c => `<option value="${c.ref_type}:${esc(c.id)}">${esc(c.no)} · ${YJ.dmy(c.date)} · ${YJ.mtr(c.mtr)} mtr</option>`).join('') + r.bills.map(b => `<option value="purchase_bill:${esc(b.id)}" data-bill="${esc(b.id)}">Bill ${esc(b.bill_no)} · ${YJ.dmy(b.bill_date)}</option>`).join('');
    }
    dnRecalc(d);
  }
  function paintTps(d, t) {
    d.querySelector('[data-dntps]').innerHTML = t.tps.map(p => `<tr data-tp="${esc(p.id)}" data-mtr="${p.mtr}"><td><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="pick" ${p.stage === 'grey' ? '' : 'disabled'}> TP ${esc(p.tp_no)}</label></td><td class="n">${YJ.mtr(p.mtr)}</td><td class="n"><input name="short" data-t="mtr" style="width:90px;text-align:right" disabled></td><td>${esc(p.stage === 'grey' ? 'In grey stock' : p.stage === 'mill' ? 'At mill' : p.stage)}</td></tr>`).join('') || '<tr><td colspan="4" class="c note">No TP</td></tr>';
    d.querySelector('[data-dnn]').textContent = t.lot.lot_no + (t.lot.bill_id ? ' · bill received' : ' · no bill yet');
    d.dataset.lotRate = t.lot.rate; d.dataset.lotGst = t.lot.gst_bp == null ? '' : String(t.lot.gst_bp);
    const rateBox = d.querySelector('[name=rate]'); // the lot's rate, until a different rate is typed
    if (!rateBox.value || rateBox.value === d.dataset.autoRate) rateBox.value = d.dataset.autoRate = YJ.inVal(t.lot.rate);
    dnRecalc(d);
  }
  function dnRecalc(d) {
    const k = d.querySelector('[name=kind]').value, picks = $$('[data-dntps] tr[data-tp]', d).filter(r => $('[name=pick]', r).checked);
    const short = k === 'short';
    $$('[data-dntps] tr[data-tp]', d).forEach(r => { const on = $('[name=pick]', r).checked; const s = $('[name=short]', r); s.disabled = !(short && on); });
    const rate = C.toPaise(d.querySelector('[name=rate]').value) || 0, gstRaw = String(d.querySelector('[name=gst_bp]').value || '').trim();
    // a blank GST on a weaver note is the lot's GST on save (the server answers it the same way)
    const gstBp = WEAVER_KINDS.includes(k) && !gstRaw && d.dataset.lotGst ? +d.dataset.lotGst : (C.toBp(gstRaw || '0') || 0);
    let mtr = 0, amount = 0;
    if (WEAVER_KINDS.includes(k) && picks.length) {
      picks.forEach(r => { const m = short ? (C.toMtr($('[name=short]', r).value) || 0) : +r.dataset.mtr; mtr += m; amount += C.amt(m, rate); });
    } else { mtr = C.toMtr(d.querySelector('[name=mtr]').value) || 0; amount = C.toPaise(d.querySelector('[name=amount]').value) || 0; }
    if (k === 'rate_diff' && !picks.length) amount = C.amt(mtr, rate);
    const gst = C.gstTotal(amount, gstBp, interOf(d.querySelector('[name=party_id]').value)), tot = amount + gst;
    const o = d.querySelector('[data-dntot]');
    if (o) o.innerHTML = `<span>Mtr <b>${YJ.mtr(mtr)}</b></span> <span>Amount Rs <b>${money(amount)}</b></span> <span>GST Rs <b>${money(gst)}</b></span> <span>Total Rs <b>${money(tot)}</b></span>`;
  }
  async function dnSave(d, ctx) {
    const v = YJ.formData(d), k = v.kind, weaver = WEAVER_KINDS.includes(k);
    const picks = $$('[data-dntps] tr[data-tp]', d).filter(r => $('[name=pick]', r).checked);
    const body = { date: v.date, kind: k, party_id: v.party_id, remarks: v.remarks || '', eway_no: v.eway_no || '', gst_bp: v.gst_bp };
    if (weaver) { body.lot_id = v.lot_id; body.rate = v.rate || 0; body.lines = picks.map(r => ({ tp_id: r.dataset.tp, mtr: k === 'short' ? C.toMtr($('[name=short]', r).value) : undefined })); if (k === 'rate_diff') { body.mtr = v.mtr || 0; } }
    else { body.amount = v.amount; body.mtr = v.mtr; const ref = (v.ref || ''), i = ref.indexOf(':'); if (i > 0) { body.ref_type = ref.slice(0, i); body.ref_id = ref.slice(i + 1); } }
    if (k === 'mill_shortage' || k === 'job_shortage') { const sel = d.querySelector('[data-dnref]'); const billOpt = sel && sel.selectedOptions[0]; if (billOpt && billOpt.dataset.bill) body.bill_id = billOpt.dataset.bill; }
    try {
      const r = await YJ.post('grey-returns', body);
      YJ.closeDialog(); YJ.toast('Saved ' + r.dn_no + ' · total Rs ' + money(r.total) + (r.adjusted ? ' · adjusted against the bill' : '')); ctx.reload();
    } catch (e) { YJ.dlgError(d, e.message); }
  }

  async function openDnView(ctx, id) {
    try {
      const v = await YJ.get('grey-returns/' + id), d = v.dn;
      const lines = v.lines.map(l => `<tr><td>${l.tp_no ? 'TP ' + esc(l.tp_no) : '—'}</td><td class="n">${YJ.mtr(l.mtr)}</td><td class="n">${YJ.rate(l.rate)}</td><td class="n">${YJ.rs(l.amount)}</td></tr>`).join('');
      const money_ = YJ.canMoney();
      const html = `<div class="dlg"><div class="head2"><div><h2>Debit Note ${esc(d.dn_no)}</h2><p class="note">${esc(d.party_name || (v.party && v.party.name) || '')} · ${YJ.dmy(d.date)} · ${esc(KIND[d.kind] || d.kind)}${d.cancelled ? ' · CANCELLED' : ''}</p></div><button data-close class="xs">Close</button></div>
        <div class="card"><div class="scroll" style="max-height:34vh"><table><thead><tr><th>TP / item</th><th class="n">Mtr</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>${lines || '<tr><td colspan="4" class="c note">Rate / claim note: no TP lines</td></tr>'}</tbody></table></div></div>
        ${money_ ? `<div class="pad yjtotals"><span>Amount Rs <b>${money(d.taxable)}</b></span> <span>GST Rs <b>${money(d.cgst + d.sgst + d.igst)}</b></span> <span>Total Rs <b>${money(d.total)}</b></span> <span>Adjusted Rs <b>${money(d.adjusted)}</b></span></div>` : ''}
        <p class="note">Status: ${esc(d.status)} · Lot / ref: ${esc(d.ref_no || '—')} · e-way: ${esc(d.eway_no || '—')}</p>
        <div class="foot acts">${!d.cancelled && YJ.canWrite() ? `<button data-act="accept">${d.status === 'open' ? 'Weaver ने माना' : 'वापस खुला करो'}</button><button data-act="cancel">Cancel note</button>` : ''}<button data-act="print">Print</button><button data-act="wa">WhatsApp</button><button data-close>Close</button></div></div>`;
      YJ.dialog(html, { cls: 'big', actions: {
        accept: async () => { await YJ.post('grey-returns/' + id + '/accept', { undo: d.status !== 'open' ? 1 : 0 }); YJ.closeDialog(); ctx.reload(); },
        cancel: async () => { const why = await YJ.ask('Reason for cancelling this note', { label: 'Reason', value: '' }); if (why === null) return; await YJ.post('grey-returns/' + id + '/cancel', { reason: why }); YJ.closeDialog(); YJ.toast('Debit note cancelled'); ctx.reload(); },
        print: () => YJ.paper(dnPaper(v), { title: 'Debit Note ' + d.dn_no, wa: { phone: v.party && v.party.phone, text: `Debit Note ${d.dn_no} · Rs ${money(d.total)}` } }),
        wa: () => YJ.whatsapp(v.party && v.party.phone, `Debit Note ${d.dn_no} · ${YJ.dmy(d.date)} · Rs ${money(d.total)}`) } });
    } catch (e) { fail(e); }
  }
  // debit note paper (A4): company block, party, lines, GST split, amount in words
  function dnPaper(v) {
    const d = v.dn, p = v.party || {};
    return `<div class="paper">${YJ.paperHead('Debit Note')}
      <div class="pp-meta"><div><div class="pp-lbl">To</div><div class="pp-party">${esc(p.name || '')}</div><div>${esc([p.address, p.city].filter(Boolean).join(', '))}</div><div>${p.gstin ? 'GSTIN: ' + esc(p.gstin) : ''}</div></div>
      <div class="pp-right"><span class="pp-lbl">DN No</span>${esc(d.dn_no)}<br><span class="pp-lbl">Date</span>${YJ.dmy(d.date)}<br><span class="pp-lbl">Lot / ref</span>${esc(d.ref_no || '—')}</div></div>
      <table class="pp-tbl"><thead><tr><th>Particulars</th><th class="r">Mtr</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>
        ${v.lines.map(l => `<tr><td>${esc(KIND[d.kind] || d.reason || 'Debit note')}${l.tp_no ? ' · TP ' + esc(l.tp_no) : ''}</td><td class="r">${YJ.mtr(l.mtr)}</td><td class="r">${YJ.rate(l.rate)}</td><td class="r">${YJ.rs(l.amount)}</td></tr>`).join('')}
      </tbody><tfoot><tr class="pp-tot"><td colspan="3">Taxable</td><td class="r">${YJ.rs(d.taxable)}</td></tr><tr><td colspan="3">CGST / SGST / IGST ${YJ.pct(d.gst_bp)}</td><td class="r">${YJ.rs(d.cgst + d.sgst + d.igst)}</td></tr><tr class="pp-cb"><td colspan="3">Total</td><td class="r">${YJ.rs(d.total)}</td></tr></tfoot></table>
      <div class="pp-words">Rupees ${esc(C.amountInWords(d.total).replace(/^Rupees /, ''))}</div>${YJ.paperFoot()}</div>`;
  }
  /* ---------- cross-area actions (contract section 4): other screens open these popups ---------- */
  // a context for a popup opened from another screen: the lists are read again when it is saved
  async function freshCtx() {
    const pend = await YJ.get('weaver-bills');
    return { state: { lots: pend.rows }, reload: () => YJ.refresh(), period: null };
  }
  YJ.action('weaver_bill.attach', async (a) => { const ctx = await freshCtx(); openAttach(ctx, null, (a && a.lot_ids && a.lot_ids[0]) || null, null); });
  YJ.action('weaver_bill.view', async (a) => { await openBill({ state: {}, reload: () => YJ.refresh() }, a.id); });
  YJ.action('debit_note.view', async (a) => { await openDnView({ state: {}, reload: () => YJ.refresh() }, a.id); });
  YJ.action('debit_note.new', () => openDn({ state: {}, reload: () => YJ.refresh() }));
})();
