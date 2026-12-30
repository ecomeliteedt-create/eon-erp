/* YJ screens: grey-inward
   Weaver Inward & Gray Stock (Fabric Process). Direct purchase entry: weaver challan, TP-wise grey inward, optional auto-post of the bill.
   Ported from the approved mockup (yj-ui app.js: viewGrey, dlgGreyNew, dlgLot). Real data from /api/yj/grey.
   Read yj/CONTRACT.md first. Only window.YJ helpers and EON / YJ classes. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc, $, $$ } = YJ, C = YJ.calc;
  let lastCtx = null, lastRows = [];
  const reload = () => { if (lastCtx) lastCtx.reload(); };
  const qualityOf = id => (YJ.boot.qualities || []).find(q => q.id === id) || null;
  const rackName = id => { const r = (YJ.boot.racks || []).find(x => x.id === id); return r ? r.name : ''; };
  const canEdit = () => YJ.canWrite();
  const canPost = () => ['owner', 'accountant'].includes(YJ.role());
  const LOC = { grey: ['Grey godown', 'rt-grn'], mill: ['At mill', 'rt-amb'], returned: ['Returned to weaver', 'rt-mut'], adjust: ['Stock adjusted', 'rt-mut'], cancelled: ['Cancelled', 'rt-mut'] };
  const locChip = t => { const [txt, cls] = LOC[t.stage] || ['Out', 'rt-mut']; return YJ.chip(t.stage === 'mill' && t.mill_challan_no ? 'At mill ' + t.mill_challan_no : txt, cls); };
  const dupTp = tbody => { const seen = {}; let d = false; $$('tr', tbody).forEach(tr => { const v = ($('[name=tp_no]', tr).value || '').trim().toUpperCase(); if (v) { if (seen[v]) d = true; seen[v] = 1; } }); return d; };

  /* ---------- list ---------- */
  YJ.screen('fabric/grey', { title: 'Weaver Inward & Gray Stock', async render(el, ctx) {
    lastCtx = ctx;
    const data = await YJ.get('grey', { from: ctx.period.from, to: ctx.period.to });
    const st = ctx.state, f = ctx.query.f;
    if (f === 'pending') { st.bill = 'pending'; st.stock = false; }
    else if (f === 'stock') { st.bill = 'all'; st.stock = true; }
    else if (f === 'all') { st.bill = 'all'; st.stock = false; }
    st.bill = st.bill || 'all'; st.q = st.q || '';
    const kp = data.kpi, live = data.rows.filter(r => !r.cancelled);
    lastRows = live.filter(r => r.bill_status === 'pending' && r.balance_mtr >= 0);
    ctx.actions({
      lotnew: () => openNew(), lotview: id => openView(id), lotedit: id => openEdit(id),
      millnew: id => YJ.run('mill_challan.new', { lot_id: id }), attach: () => YJ.run('weaver_bill.attach', { lot_ids: lastRows.map(r => r.id) }),
      tplist: () => openTpList(), xls: () => YJ.exportExcel('Weaver Inward & Gray Stock', 'grey')
    });
    ctx.draw(() => {
      const list = live.filter(r => (st.bill === 'all' || r.bill_status === st.bill) && (!st.stock || r.balance_mtr > 0)
        && YJ.hit(st.q, r.lot_no, r.weaver_name, r.challan_no, r.bill_no, r.quality_name));
      const cards = [
        { l: 'Gray Stock Mtr', v: YJ.mtr(kp.grey_mtr) + ' <em>mtr</em>', s: 'mill not sent', c: 'c-blu', go: 'fabric/grey?f=stock' },
        { l: 'Total TP', v: kp.grey_tp, s: 'grey TP pieces', c: 'c-ind', go: 'fabric/grey?f=stock' },
        { l: 'Lots in Stock', v: kp.lots_in_stock, s: 'balance > 0', c: 'c-grn', go: 'fabric/grey?f=stock' },
        { l: 'Bill Pending Lots', v: kp.bill_pending, s: 'same list as Pending Weaver Bills', c: 'c-amb', go: 'fabric/grey?f=pending' }
      ];
      if (YJ.canMoney()) cards.push({ l: 'Stock Value', v: YJ.money(kp.stock_value), s: 'balance mtr × rate', c: 'c-org', go: 'fabric/grey?f=stock' });
      const cols = [
        { k: 'no', l: 'Lot No', v: r => r.lot_no, r: r => `<span class="lnk" data-act="lotview" data-id="${esc(r.id)}">${esc(r.lot_no)}</span>` },
        { k: 'date', l: 'Inward Date', v: r => r.date, r: r => YJ.dmy(r.date) },
        { k: 'w', l: 'Weaver', v: r => r.weaver_name || '', r: r => esc(r.weaver_name || '') },
        { k: 'ch', l: 'Weaver Challan No', v: r => r.challan_no, r: r => esc(r.challan_no) },
        { k: 'q', l: 'Quality', v: r => r.quality_name || '', r: r => esc(r.quality_name || '') },
        { k: 'tp', l: 'Total TP', n: 1, v: r => r.tp_count, r: r => r.tp_count },
        { k: 'mtr', l: 'Total Mtr', n: 1, v: r => r.total_mtr, r: r => YJ.mtr(r.total_mtr) },
        { k: 'bal', l: 'Balance Mtr', n: 1, v: r => r.balance_mtr, r: r => YJ.mtr(r.balance_mtr) },
        { k: 'rate', l: 'Rate', n: 1, money: 1, v: r => r.rate, r: r => YJ.rate(r.rate) },
        { k: 'bill', l: 'Bill Status', v: r => r.bill_status, r: r => YJ.status(r.bill_status === 'received' ? 'Bill Received' : 'Bill Pending') },
        { k: 'inv', l: 'Invoice No', v: r => r.bill_no || '', r: r => esc(r.bill_no || '—') },
        { k: 'rack', l: 'Rack', v: r => r.rack_name || '', r: r => r.rack_name ? `<span class="rack">${esc(r.rack_name)}</span>` : '—' },
        { k: 'act', l: '', x: false, r: r => `<div class="acts"><button data-act="lotview" data-id="${esc(r.id)}">View</button>${canEdit() ? `<button data-act="lotedit" data-id="${esc(r.id)}">Edit</button>` : ''}${canEdit() && r.balance_mtr > 0 ? `<button class="b-org" data-act="millnew" data-id="${esc(r.id)}">Send to Mill</button>` : ''}</div>` }
      ];
      el.innerHTML = YJ.kpis(cards)
        + `<div class="tool card">${YJ.seg('bill', [['all', 'All', live.length], ['received', 'Bill Received', kp.bill_received], ['pending', 'Bill Pending', kp.bill_pending]], st.bill)}
           ${YJ.search('q', st.q, 'Search lot, weaver, challan, invoice')}
           <div class="acts">${canEdit() ? '<button data-act="lotnew" class="b-ind">+ Grey Inward</button>' : ''}${canPost() ? '<button data-act="attach">Attach Bill</button>' : ''}<button data-act="tplist">TP list</button><button class="b-pdf" data-act="xls">Export Excel</button></div></div>`
        + `<div class="card">${YJ.table('grey', cols, list, { max: '62vh', pager: YJ.pagerOf(st), empty: live.length ? 'No lot matches this filter.' : 'No grey stock yet. Press + Grey Inward to enter the weaver goods.' })}</div>`
        + `<p class="note" style="margin-top:8px">Bill Pending count (${kp.bill_pending}) = KPI card = Pending Weaver Bills list. Lot No opens the lot.</p>`;
    });
  } });

  /* ---------- new / edit popup: left = lot and weaver, right = TP grid (one taka per line) ---------- */
  function tpRow(t, locked) {
    const ro = locked ? ' readonly' : '';
    return `<tr${t.id ? ` data-id="${esc(t.id)}"` : ''}${locked ? ' class="lk"' : ''}><td class="c n-idx"></td>
      <td><input name="tp_no" class="tpno" value="${esc(t.tp_no || '')}"${ro}></td>
      <td><input name="mtr" data-t="mtr" inputmode="decimal" value="${esc(t.mtr == null ? '' : YJ.inVal(t.mtr))}"${ro}></td>
      <td>${locked ? YJ.chip(t.stage === 'mill' ? 'At mill' : 'Locked', 'rt-mut') : '<button type="button" class="xs" data-act="deltp">Remove</button>'}</td></tr>`;
  }
  function formHtml(o) {
    const L = o.lot || {}, money = YJ.canMoney(), isEdit = !!o.lot, posted = !!L.bill_id;
    const bill = o.bill || {}, ro = posted ? ' readonly' : '';
    const dis = posted ? ' disabled' : '';
    const tps = o.tps && o.tps.length ? o.tps : [1, 2, 3, 4].map(n => ({ tp_no: String(n), mtr: null }));
    const weaverPick = YJ.partyPicker('weaver_id', 'weaver', L.weaver_id, { placeholder: 'Search weaver', required: true });
    const billStatus = L.bill_status === 'received' || o.billReceived ? 'received' : 'pending';
    return `<form class="dlg" onsubmit="return false">
      <div class="head2"><div><h2>${isEdit ? 'Edit Grey Inward · ' + esc(L.lot_no) : '+ Grey Inward'}</h2><p class="note">Lot No is numbered automatically. Right side: one TP per line (paste from Excel works).</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid">
        <div class="yjleft">
          <div class="sec">Lot and weaver</div>
          <div class="fgrid">
            <label>Lot No <input value="${esc(o.lot_no || L.lot_no || '')}" readonly class="auto"></label>
            <label>Inward Date <input type="date" name="date" value="${esc(L.date || o.date)}" data-calc="date"></label>
            <label>Weaver ${weaverPick}</label>
            <label>Weaver Challan No <input name="challan_no" value="${esc(L.challan_no || '')}" data-calc="chno"></label>
            <label>Quality <select name="quality_id" data-calc="quality">${YJ.opts(YJ.boot.qualities || [], L.quality_id, q => q.name, 'Choose quality')}</select></label>
            ${money ? `<label>Rate / Mtr (Rs) <input name="rate" data-t="money" inputmode="decimal" value="${L.rate != null ? YJ.inVal(L.rate) : ''}" data-calc="rate"></label>` : ''}
            <label>Rack <select name="rack_id">${YJ.opts(YJ.boot.racks || [], L.rack_id, r => r.name, 'Choose rack')}</select></label>
            <label>Broker ${YJ.partyPicker('broker_id', 'broker', L.broker_id, { placeholder: 'Search broker' })}</label>
            <label>Transport ${YJ.partyPicker('transport_id', 'transport', L.transport_id, { placeholder: 'Search transport' })}</label>
            <label>LR No <input name="lr_no" value="${esc(L.lr_no || '')}"></label>
            <label>Vehicle <input name="vehicle" value="${esc(L.vehicle || '')}"></label>
            <label class="w2">Remarks <input name="remarks" value="${esc(L.remarks || '')}"></label>
          </div>
          ${money ? `<div class="sec">Bill${posted ? ' · posted, remove it from the lot view to change the rate or metres' : ''}</div>
          <div class="fgrid">
            <label>Bill Status <select name="bill_status" data-calc="bill"${dis}><option value="received" ${billStatus === 'received' ? 'selected' : ''}>Bill Received</option><option value="pending" ${billStatus === 'pending' ? 'selected' : ''}>Bill Pending</option></select></label>
            <label>Invoice No <input name="bill_no" value="${esc(bill.bill_no || L.bill_no || L.note_bill_no || '')}" data-calc="inv"${ro}></label>
            <label>Invoice Date <input type="date" name="bill_date" value="${esc(bill.bill_date || L.bill_date || L.note_bill_date || L.date || o.date)}" data-calc="invdate"${ro}></label>
            <label>HSN <input value="${esc(o.hsn || '')}" readonly class="auto" data-hsn></label>
            <label>Purchase Type <select name="purchase_type"><option>Grey Purchase</option></select></label>
            <label>GST % <input value="${esc(o.gstText || '')}" readonly class="auto" data-gstp></label>
            <label>Payment Terms: धारा days <input name="credit_days" data-t="int" value="${esc(String(L.payment_terms || L.note_credit_days || o.credit_days || 0))}" data-calc="dhara"${ro}></label>
            <label>Round Off (Rs) <input name="round_off" data-t="money" inputmode="decimal" value="${esc(bill.round_off != null ? YJ.inVal(bill.round_off) : (L.note_round_off ? YJ.inVal(L.note_round_off) : ''))}" data-calc="round"${ro}></label>
            <label class="chk"><span><input type="checkbox" name="auto_post" ${posted ? 'checked disabled' : 'checked'}> Auto-post purchase entry</span></label>
          </div>` : `<p class="note" style="margin-top:10px">Rates and bills are entered by the accountant. Enter the TPs here; the lot goes to the bill pending list.</p>`}
        </div>
        <div class="yjright">
          <div class="card">
            <div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">TP grid</h3><div class="acts"><button class="xs" type="button" data-act="addtp"${posted ? ' disabled' : ''}>+ Add TP</button><button class="xs" type="button" data-act="paste">Paste from Excel</button></div></div>
            <div data-pastebox hidden style="padding:8px 12px"><textarea data-paste rows="4" style="width:100%" placeholder="TP no and meter, one per line (tab or comma between them)"></textarea><div class="acts" style="margin-top:6px"><button class="xs" type="button" data-act="applypaste">Add rows</button></div></div>
            <div class="scroll" style="max-height:44vh"><table><thead><tr><th class="c">#</th><th>TP No</th><th class="n">Meter</th><th></th></tr></thead><tbody data-rows>${tps.map(t => tpRow(t, t.stage && t.stage !== 'grey')).join('')}</tbody></table></div>
            <p class="note" data-tpwarn style="padding:8px 12px;margin:0"></p>
          </div>
        </div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot">
        <div class="l yjtotals" data-totals>
          <span>Total TP <b data-o="tp">0</b></span> <span>Total Mtr <b data-o="mtr">0.00</b></span>${money ? ' <span>Taxable Rs <b data-o="tax">0.00</b></span> <span>GST <b data-o="gstp">0%</b> Rs <b data-o="gst">0.00</b></span> <span>Bill Amount Rs <b data-o="bill">0.00</b></span> <span>Due Date <b data-o="due">—</b></span>' : ''}
        </div>
        <button data-close>Cancel</button>
        <button class="b-ind" data-act="save">Save</button>
      </div>
    </form>`;
  }
  function recalc(d) {
    const tb = $('[data-rows]', d), rows = $$('tr', tb);
    rows.forEach((tr, i) => { const n = tr.querySelector('.n-idx'); if (n) n.textContent = i + 1; });
    const tot = rows.reduce((a, tr) => a + (C.toMtr($('[name=mtr]', tr).value) || 0), 0) || 0;
    const w = $('[data-tpwarn]', d);
    const dup = dupTp(tb);
    w.textContent = dup ? 'Warning: a TP number is repeated in this lot. Each TP number can be used once per lot.' : 'TP numbers are unique. Meter is per TP line.';
    w.style.color = dup ? 'var(--red)' : '';
    const o = k => $(`[data-o="${k}"]`, d); if (!o('tp')) return;
    o('tp').textContent = rows.filter(tr => ($('[name=tp_no]', tr).value || '').trim()).length;
    o('mtr').textContent = YJ.mtr(tot);
    // the HSN and GST % boxes follow the quality the user picks (they were fixed at the value the popup opened with)
    const qSel = $('[name=quality_id]', d), qNow = qSel ? qSel.value : '';
    const qPick = qualityOf(qNow);
    if (qPick && qNow !== d.dataset.q0) { d.dataset.q0 = qNow; const h = $('[data-hsn]', d), g = $('[data-gstp]', d); if (h) h.value = qPick.hsn || ''; if (g) g.value = YJ.pct(qPick.gst_bp); }
    const rateEl = $('[name=rate]', d); if (!rateEl) return;
    const rate = C.toPaise(rateEl.value) || 0, q = qualityOf($('[name=quality_id]', d).value);
    // HUNT-YJS-01: IGST when the weaver is of another state (the same split the save makes)
    const wid = ($('[name=weaver_id]', d) || {}).value, wp = YJ.party(wid) || {}, wco = (YJ.boot && YJ.boot.company) || {}, wto = wp.state_code || C.stateOfGstin(wp.gstin);
    const inter = !!wto && !!wco.state_code && String(wco.state_code).padStart(2, '0') !== String(wto).padStart(2, '0');
    const gstBp = q ? q.gst_bp : 500, taxable = C.amt(tot, rate), gst = C.gstTotal(taxable, gstBp, inter);
    const rf = $('[name=round_off]', d), round = rf ? (C.toPaise(rf.value) || 0) : 0;
    const billRecv = ($('[name=bill_status]', d) || {}).value === 'received';
    const invd = $('[name=bill_date]', d).value, days = parseInt($('[name=credit_days]', d).value || '0', 10) || 0;
    o('tax').textContent = YJ.rs(taxable);
    o('gstp').textContent = YJ.pct(gstBp);
    o('gst').textContent = YJ.rs(gst);
    o('bill').textContent = YJ.rs(taxable + gst + round);
    o('due').textContent = billRecv && invd ? YJ.dmy(C.dueDate(invd, days)) : 'Pending (no bill)';
  }
  function openPopup(data) {
    const dlg = YJ.dialog(formHtml(data), {
      cls: 'big', onInput: recalc,
      actions: {
        addtp: (b, d) => {
          const tb = $('[data-rows]', d), nums = $$('[name=tp_no]', tb).map(x => parseInt(x.value, 10)).filter(x => x > 0);
          tb.insertAdjacentHTML('beforeend', tpRow({ tp_no: String((nums.length ? Math.max(...nums) : 0) + 1), mtr: null }, false)); recalc(d);
        },
        deltp: (b, d) => { b.closest('tr').remove(); recalc(d); },
        paste: (b, d) => { const box = $('[data-pastebox]', d); box.hidden = !box.hidden; },
        applypaste: (b, d) => {
          const tb = $('[data-rows]', d), lines = $('[data-paste]', d).value.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
          if (!lines.length) return;
          for (const ln of lines) { const p = ln.split(/\t|,|;|\s+/).filter(Boolean); if (p.length < 2) throw new Error('Each line needs a TP no and a meter: ' + ln); tb.insertAdjacentHTML('beforeend', tpRow({ tp_no: p[0], mtr: C.toMtr(p[1]) }, false)); }
          $('[data-paste]', d).value = ''; $('[data-pastebox]', d).hidden = true; recalc(d);
        },
        save: (btn, d) => YJ.busy(btn, async () => {
          const f = YJ.formData(d);
          const tps = YJ.rowsData($('[data-rows]', d)).map(r => ({ id: r.id, tp_no: r.tp_no, mtr: r.mtr }));
          const body = { ...f, tps };
          if (!YJ.canMoney()) { delete body.rate; delete body.bill_status; delete body.bill_no; delete body.bill_date; delete body.round_off; delete body.credit_days; delete body.auto_post; }
          if (body.auto_post == null) body.auto_post = 0;
          const r = data.lot ? await YJ.put('grey/' + data.lot.id, body) : await YJ.post('grey', body);
          YJ.closeDialog();
          YJ.toast('Saved ' + r.lot_no + (r.bill_id ? ' · purchase entry posted' : ''));
          reload();
        })
      }
    });
    if (dlg && !dlg.dataset.q0) { const qs = dlg.querySelector('[name=quality_id]'); dlg.dataset.q0 = qs ? qs.value : ''; }
    recalc(dlg);
    return dlg;
  }
  async function openNew() {
    if (!canEdit()) return;
    const f = await YJ.get('grey/form', { date: YJ.today() });
    openPopup({ lot_no: f.lot_no, date: YJ.today(), credit_days: f.credit_days, hsn: '5208', gstText: '5%', tps: null });
  }
  async function openEdit(id) {
    const v = await YJ.get('grey/' + id);
    const q = qualityOf(v.lot.quality_id);
    openPopup({ lot: v.lot, bill: v.bill, lot_no: v.lot.lot_no, date: v.lot.date, hsn: v.lot.hsn || (q && q.hsn) || '', gstText: YJ.pct(v.lot.gst_bp), credit_days: v.lot.payment_terms,
      tps: v.tps.map(t => ({ id: t.id, tp_no: t.tp_no, mtr: t.mtr, stage: t.stage, mill_challan_no: t.mill_challan_no })) });
  }

  /* ---------- lot view: TPs with where they are, the bill, the actions ---------- */
  async function openView(id) {
    const v = await YJ.get('grey/' + id), L = v.lot, money = YJ.canMoney(), cancelled = !!L.cancelled;
    const rows = v.tps.map(t => `<tr><td>${esc(t.tp_no)}</td><td class="n">${YJ.mtr(t.mtr)}</td><td>${locChip(t)}</td></tr>`).join('');
    const sentN = v.tps.filter(t => t.stage !== 'grey').length, greyMtr = v.tps.filter(t => t.stage === 'grey').reduce((a, t) => a + t.mtr, 0);
    const bl = L.bill_status === 'received' ? `Received ${esc(L.bill_no || '')}` : 'Pending';
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${esc(L.lot_no)} · ${esc(L.weaver_name || '')}</h2><p class="note">Inward ${YJ.dmy(L.date)} · Weaver challan ${esc(L.challan_no)}${money ? ' · Rate Rs ' + YJ.rs(L.rate) : ''} · Rack ${esc(L.rack_name || '—')} · Bill ${bl}${cancelled ? ' · CANCELLED' : ''}</p></div><button data-close class="xs">Close</button></div>
      ${money && v.bill ? `<p class="note">Weaver bill ${esc(v.bill.bill_no)} · ${YJ.dmy(v.bill.bill_date)} · taxable Rs ${YJ.rs(v.bill.taxable)} · GST Rs ${YJ.rs(v.bill.cgst + v.bill.sgst + v.bill.igst)} · net payable Rs ${YJ.rs(v.bill.net_payable)} · due ${YJ.dmy(v.bill.due_date)}</p>` : ''}
      <div class="scroll" style="max-height:52vh"><table><thead><tr><th>TP No</th><th class="n">Meter</th><th>Location</th></tr></thead><tbody>${rows || '<tr><td colspan="3" class="c note">No TP in this lot</td></tr>'}</tbody></table></div>
      <div class="foot acts">
        <span class="l note">Total ${v.tps.length} TP · ${YJ.mtr(L.total_mtr)} mtr · Balance ${YJ.mtr(greyMtr)} mtr${money && L.taxable != null ? ` · Taxable Rs ${YJ.rs(L.taxable)}` : ''}</span>
        <button data-act="print">Print lot slip</button>
        ${canEdit() && !cancelled ? '<button data-act="edit">Edit</button>' : ''}
        ${canEdit() && !cancelled && greyMtr > 0 ? '<button class="b-org" data-act="mill">Send to Mill</button>' : ''}
        ${canPost() && !cancelled && v.lock.has_bill ? '<button data-act="unbill">Remove bill</button>' : ''}
        ${canPost() && !cancelled && !v.lock.has_bill && sentN === 0 ? '<button class="b-red" data-act="cancel">Cancel lot</button>' : ''}
        <button data-close>Close</button>
      </div></div>`, {
      cls: 'big',
      actions: {
        print: () => YJ.paper(slipHtml(v), { title: 'Weaver Inward Slip · ' + L.lot_no }),
        edit: () => { YJ.closeDialog(); openEdit(id); },
        mill: () => { YJ.closeDialog(); YJ.run('mill_challan.new', { lot_id: id }); },
        unbill: async (b, d) => {
          const reason = await YJ.ask('Remove the weaver bill of ' + L.lot_no, { label: 'Reason', required: true });
          if (!reason) return;
          await YJ.post('grey/' + id + '/bill-remove', { reason });
          YJ.closeDialog(); YJ.toast('Bill removed. ' + L.lot_no + ' is in Pending Weaver Bills again.'); reload();
        },
        cancel: async () => {
          const reason = await YJ.ask('Cancel lot ' + L.lot_no, { label: 'Reason for cancelling', required: true });
          if (!reason) return;
          await YJ.post('grey/' + id + '/cancel', { reason });
          YJ.closeDialog(); YJ.toast(L.lot_no + ' cancelled'); reload();
        }
      }
    });
  }
  // A4 slip for the weaver's challan: company block, lot, TP list with totals
  function slipHtml(v) {
    const L = v.lot, money = YJ.canMoney();
    const rows = v.tps.map((t, i) => `<tr><td>${i + 1}</td><td>${esc(t.tp_no)}</td><td class="r">${YJ.mtr(t.mtr)}</td></tr>`).join('');
    const tot = v.tps.reduce((a, t) => a + t.mtr, 0);
    return `<div class="paper">${YJ.paperHead('Weaver Inward Slip')}
      <div class="pp-meta"><div><div class="pp-lbl">Weaver</div><div class="pp-party">${esc(L.weaver_name || '')}</div><div>${esc(L.weaver_city || '')}${L.weaver_gstin ? ' · GSTIN ' + esc(L.weaver_gstin) : ''}</div></div>
        <div class="pp-right"><div><span class="pp-lbl">Lot No</span><b>${esc(L.lot_no)}</b></div><div><span class="pp-lbl">Inward Date</span>${YJ.dmy(L.date)}</div><div><span class="pp-lbl">Weaver Challan</span>${esc(L.challan_no)}</div><div><span class="pp-lbl">Quality</span>${esc(L.quality_name || '')}</div><div><span class="pp-lbl">Rack</span>${esc(L.rack_name || '—')}</div>${L.vehicle ? `<div><span class="pp-lbl">Vehicle</span>${esc(L.vehicle)}</div>` : ''}</div></div>
      <table class="pp-tbl"><thead><tr><th>Sr</th><th>TP No</th><th class="r">Meter</th></tr></thead><tbody>${rows}</tbody>
        <tfoot class="pp-tot"><tr><td></td><td>Total ${v.tps.length} TP</td><td class="r">${YJ.mtr(tot)}</td></tr></tfoot></table>
      ${money && L.rate != null ? `<div class="pp-sum"><span>Rate Rs ${YJ.rate(L.rate)} / mtr</span><span>Taxable Rs ${YJ.rs(calcTaxable(tot, L.rate))}</span></div>` : ''}
      ${L.remarks ? `<p class="pp-nar">${esc(L.remarks)}</p>` : ''}
      <div class="pp-sign" style="display:flex;justify-content:space-between;gap:40px;margin-top:36px"><span class="pp-signline" style="flex:1;border-top:1px solid #555;padding-top:4px;text-align:center">Received by</span><span class="pp-signline" style="flex:1;border-top:1px solid #555;padding-top:4px;text-align:center">Checked by</span></div>
      ${YJ.paperFoot()}</div>`;
  }
  const calcTaxable = (mtrX100, rate) => C.amt(mtrX100, rate);

  /* ---------- TP list: every TP in the grey godown, TP-wise ---------- */
  async function openTpList() {
    const r = await YJ.get('grey/tps');
    const rows = r.rows.map(t => ({ lot: t.lot_no, w: t.weaver_name || '', ch: t.challan_no, date: t.date, tp: t.tp_no, mtr: t.mtr, rack: t.rack_name || '', q: t.quality_name || '' }));
    const cols = [
      { k: 'lot', l: 'Lot No', v: x => x.lot, r: x => esc(x.lot) }, { k: 'date', l: 'Inward Date', v: x => x.date, r: x => YJ.dmy(x.date) },
      { k: 'w', l: 'Weaver', v: x => x.w, r: x => esc(x.w) }, { k: 'ch', l: 'Challan No', v: x => x.ch, r: x => esc(x.ch) },
      { k: 'q', l: 'Quality', v: x => x.q, r: x => esc(x.q) }, { k: 'tp', l: 'TP No', v: x => x.tp, r: x => esc(x.tp) },
      { k: 'mtr', l: 'Meter', n: 1, v: x => x.mtr, r: x => YJ.mtr(x.mtr) }, { k: 'rack', l: 'Rack', v: x => x.rack, r: x => esc(x.rack) }
    ];
    const tot = rows.reduce((a, x) => a + x.mtr, 0);
    YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>TP list · grey stock</h2><p class="note">${rows.length} TP · ${YJ.mtr(tot)} mtr in the grey godown</p></div><button data-close class="xs">Close</button></div>
      ${YJ.table('tplist', cols, rows, { max: '60vh', empty: 'No TP in the grey godown' })}
      <div class="foot acts"><button class="b-pdf" data-act="xls">Export Excel</button><button data-act="print">Print</button><button data-close>Close</button></div></div>`, {
      cls: 'big', actions: {
        xls: () => YJ.exportExcel('TP list', 'tplist'),
        print: () => { const sheet = `<div class="paper">${YJ.paperHead('TP list · grey stock')}<table class="pp-tbl"><thead><tr>${cols.map(c => `<th>${c.l}</th>`).join('')}</tr></thead><tbody>${rows.map(x => `<tr>${cols.map(c => `<td>${c.r(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>${YJ.paperFoot()}</div>`; YJ.printPaper(sheet, { landscape: true }); }
      }
    });
  }

  YJ.action('grey.new', () => openNew());
  YJ.action('grey_lot.view', ({ id }) => openView(id));
})();
