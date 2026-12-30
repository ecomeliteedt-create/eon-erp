/* YJ screens: sales-invoices-returns
   Sales Invoices (Tax Invoice) and Sale Returns / Credit Note.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ, C = YJ.calc;
  const READ = ['owner', 'accountant', 'sales', 'viewer'], WRITE = ['owner', 'accountant', 'sales'], ACCT = ['owner', 'accountant'];
  const rs = YJ.rs, mt = YJ.mtr, dmy = YJ.dmy;
  const nw = txt => `<span style="white-space:nowrap">${txt}</span>`;
  const red = txt => `<span style="color:var(--red);font-weight:600">${txt}</span>`;
  const IRN = { pending: ['Pending', 'rt-amb'], done: ['Generated', 'rt-grn'], cancelled: ['Cancelled', 'rt-red'], na: ['Not needed', 'rt-mut'] };
  const PAY = { Paid: 'rt-grn', Part: 'rt-ch', Unpaid: 'rt-amb', Credited: 'rt-ch', Cancelled: 'rt-mut' };
  const GRADES = [['fresh', 'Fresh'], ['second', 'Second'], ['damage', 'Damage'], ['cut', 'Cut piece']];
  const TERMS = 'Goods once sold are not taken back. Interest is charged after the धारा (credit) days.';
  const chipIrn = r => r.cancelled ? YJ.chip('Cancelled', 'rt-red') : YJ.chip(IRN[r.irn_status || 'na'][0], IRN[r.irn_status || 'na'][1]);
  const chipPay = t => YJ.chip(t, PAY[t] || 'rt-mut');
  const gstOf = r => (r.cgst || 0) + (r.sgst || 0) + (r.igst || 0);
  const isCancelled = r => r.status === 'cancelled' || !!r.cancelled;
  const rowsOf = d => d.rows || [];
  // reading a typed amount: blank -> null, not a number -> error text for the user
  const num = (s, label, kind) => { s = String(s == null ? '' : s).trim(); if (s === '') return null; const v = kind === 'bp' ? C.toBp(s) : C.toPaise(s); if (!Number.isSafeInteger(v)) throw new Error(label + ' is not a number'); return v; };
  const txt = (d, sel) => { const el = d.querySelector(sel); return el ? el.value.trim() : ''; };
  const sumOf = (rows, fn) => rows.reduce((s, r) => s + fn(r), 0);
  const paperCo = () => YJ.boot.company || {};
  const fyLabel = () => { const t = YJ.today(), y = +t.slice(0, 4), a = +t.slice(5, 7) >= 4 ? y : y - 1; return a + '-' + String(a + 1).slice(2); };

  /* =====================================================================
     SALES INVOICES SCREEN
     ===================================================================== */
  YJ.screen('sales/invoices', {
    title: 'Sales Invoices (Tax Invoice)', roles: READ,
    async render(el, ctx) {
      const st = ctx.state;
      st.f = st.f || 'all'; st.q = st.q || ''; st.cust = st.cust || ''; st.broker = st.broker || '';
      const data = await YJ.get('invoices', { from: ctx.period.from, to: ctx.period.to });
      const rows = rowsOf(data), k = data.kpi || {};
      ctx.actions({
        new: () => openNew({}),
        view: id => openView(id),
        xls: () => { const t = YJ.tableData('sinv'); YJ.exportExcel('Sales Invoices', t.head, t.body); },
        pdf: () => { const t = YJ.tableData('sinv'); YJ.exportPdf('Sales Invoices', t.head, t.body, { landscape: true, sub: ctx.period.label }); },
        irn: id => openView(id, 'irn'), eway: id => openView(id, 'eway'), print: id => printInvoice(id), wa: id => printInvoice(id, true)
      });
      el.addEventListener('change', e => { const f = e.target.dataset.sfil; if (f) { st[f] = e.target.value; YJ.redraw(); } });
      const pay = r => isCancelled(r) ? 'Cancelled' : r.pay_status;
      const F = {
        all: () => true, irn: r => !isCancelled(r) && r.irn_pending, eway: r => !isCancelled(r) && r.eway_pending,
        unpaid: r => !isCancelled(r) && pay(r) !== 'Paid', overdue: r => !isCancelled(r) && r.overdue
      };
      ctx.draw(() => {
        const live = rows.filter(r => !isCancelled(r));
        const segs = [['all', 'All', rows.length], ['irn', 'IRN Pending', rows.filter(F.irn).length], ['eway', 'E-way Pending', rows.filter(F.eway).length],
          ['unpaid', 'Unpaid', rows.filter(F.unpaid).length], ['overdue', 'Overdue', rows.filter(F.overdue).length]];
        const custs = YJ.parties('customer'), brokers = YJ.parties('broker');
        let list = rows.filter(r => F[st.f](r) && (!st.cust || r.customer_id === st.cust) && (!st.broker || r.broker_id === st.broker));
        if (st.q) list = list.filter(r => YJ.hit(st.q, r.invoice_no, r.customer_name, r.broker_name, r.challans, r.eway_no, pay(r)));
        const shown = list.filter(r => !isCancelled(r));
        const cols = [
          { k: 'no', l: 'Invoice No', v: r => r.invoice_no, r: r => `<span class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.invoice_no)}</span>` },
          { k: 'date', l: 'Date', v: r => r.date, r: r => nw(dmy(r.date)) },
          { k: 'cu', l: 'Customer', v: r => r.customer_name || '', r: r => esc(r.customer_name || '') },
          { k: 'br', l: 'Broker', v: r => r.broker_name || '', r: r => esc(r.broker_name || '—') },
          { k: 'ch', l: 'Challans', v: r => r.challans || '', r: r => esc(r.challans || '') },
          { k: 'mtr', l: 'Mtr', n: 1, v: r => r.mtr, r: r => mt(r.mtr) },
          { k: 'tx', l: 'Taxable', n: 1, money: 1, v: r => r.taxable, r: r => rs(r.taxable) },
          { k: 'gst', l: 'GST', n: 1, money: 1, v: r => gstOf(r), r: r => rs(gstOf(r)) },
          { k: 'tot', l: 'Total', n: 1, money: 1, v: r => r.total, r: r => `<b>${rs(r.total)}</b>` },
          { k: 'due', l: 'Due Date', v: r => r.due_date, r: r => isCancelled(r) ? '—' : nw(r.overdue ? red(dmy(r.due_date)) : dmy(r.due_date)) },
          { k: 'irn', l: 'IRN Status', v: r => r.irn_status, r: r => chipIrn(r) },
          { k: 'ew', l: 'E-way No', v: r => r.eway_no || '', r: r => isCancelled(r) ? '—' : r.eway_status === 'pending' ? YJ.chip('Pending', 'rt-amb') : r.eway_status === 'na' ? YJ.chip('Not needed', 'rt-mut') : nw(esc(r.eway_no || '')) },
          { k: 'pay', l: 'Paid / Unpaid', v: r => pay(r), r: r => chipPay(pay(r)) },
          { k: 'act', l: '', x: false, r: r => rowActs(r) }
        ];
        const opt = (v, l, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`;
        el.innerHTML = YJ.kpis([
          { l: 'Sales this month Rs', v: '<em>Rs</em> ' + rs(k.month_taxable || 0), s: 'taxable value, this month', c: 'c-grn' },
          { l: 'Invoices', v: k.month_count || 0, s: 'this month · ' + (k.fy_count || 0) + ' in FY ' + fyLabel(), c: 'c-ind' },
          { l: 'IRN Pending', v: k.irn_pending || 0, s: 'all dates · print blocked till IRN', c: 'c-amb' },
          { l: 'E-way Pending', v: k.eway_pending || 0, s: 'all dates · total above Rs ' + rs(k.eway_limit || 0), c: 'c-org' },
          { l: 'Avg Rate / Mtr', v: '<em>Rs</em> ' + rs(k.avg_rate || 0), s: mt(k.month_mtr || 0) + ' mtr this month', c: 'c-blu' }
        ], 'yjdash')
        + `<div class="tool card">
            <div class="seg" role="group">${segs.map(([v, l, n]) => `<button class="${st.f === v ? 'on' : ''}" data-seg="${v}" data-key="f">${esc(l)}<i>${n}</i></button>`).join('')}</div>
            <select data-sfil="cust" style="width:auto" aria-label="Customer">${opt('', 'All customers', st.cust)}${custs.map(p => opt(p.id, p.name, st.cust)).join('')}</select>
            <select data-sfil="broker" style="width:auto" aria-label="Broker">${opt('', 'All brokers', st.broker)}${brokers.map(p => opt(p.id, p.name, st.broker)).join('')}</select>
            ${YJ.search('q', st.q, 'Search invoice, customer, broker, challan')}
            <div class="sp acts">
              <button class="b-ind" data-act="new">+ New Invoice</button>
              <button class="b-pdf" data-act="xls">Export Excel</button>
              <button class="b-pdf" data-act="pdf">Export PDF</button>
            </div></div>
          <div class="card">${YJ.table('sinv', cols, list, { empty: 'No invoices in this period. Make an invoice from Sale Challans.', onRow: id => openView(id) })}</div>
          <p class="note" style="margin-top:8px">${shown.length} invoices shown · ${mt(sumOf(shown, r => r.mtr))} mtr · Taxable Rs ${rs(sumOf(shown, r => r.taxable))} · GST Rs ${rs(sumOf(shown, gstOf))} · Total Rs ${rs(sumOf(shown, r => r.total))} (cancelled not counted). Invoice numbers run in order with no gap. Due Date = Invoice Date + धारा days; red = past due.</p>`;
      });
      // row buttons depend on the stage: no Print / WhatsApp before IRN
      function rowActs(r) {
        const v = `<button data-act="view" data-id="${esc(r.id)}">View</button>`;
        if (isCancelled(r)) return `<div class="acts" style="flex-wrap:wrap;width:190px;justify-content:flex-start">${v}</div>`;
        if (r.irn_pending) return `<div class="acts" style="flex-wrap:wrap;width:190px;justify-content:flex-start">${v}<button class="b-ind" data-act="irn" data-id="${esc(r.id)}">Generate IRN</button></div>`;
        return `<div class="acts" style="flex-wrap:wrap;width:190px;justify-content:flex-start">${v}${r.eway_pending ? `<button class="b-org" data-act="eway" data-id="${esc(r.id)}">E-way Bill</button>` : ''}<button data-act="print" data-id="${esc(r.id)}">Print</button><button class="b-grn" data-act="wa" data-id="${esc(r.id)}">WhatsApp bill</button></div>`;
      }
    }
  });

  /* ---------- invoice: printable tax invoice (A4) ---------- */
  function hsnSummary(lines) {
    const by = new Map();
    for (const l of lines) { const k = (l.hsn || '') + '|' + l.gst_bp; const o = by.get(k) || { hsn: l.hsn || '', gst_bp: l.gst_bp, taxable: 0, cgst: 0, sgst: 0, igst: 0 }; o.taxable += l.taxable || 0; o.cgst += l.cgst || 0; o.sgst += l.sgst || 0; o.igst += l.igst || 0; by.set(k, o); }
    return [...by.values()];
  }
  function invoicePaper(v) {
    const inv = v.invoice, cu = v.customer || {}, co = v.company || paperCo(), bank = v.bank, lines = (v.lines || []).map(l => ({ ...l, taxable: l.amount }));
    const igst = inv.igst > 0;
    const hs = hsnSummary(lines);
    const rowsHtml = lines.map((l, n) => `<tr><td>${n + 1}</td><td>${esc(l.description || '')}${l.challan_no ? ' <span class="note">· ' + esc(l.challan_no) + '</span>' : ''}</td><td>${esc(l.hsn || '')}</td><td class="r">${l.rolls}</td><td class="r">${mt(l.mtr)}</td><td class="r">${rs(l.rate)}</td><td class="r">${l.discount ? rs(l.discount) : '—'}</td><td class="r">${rs(l.amount)}</td></tr>`).join('');
    const taxRows = igst
      ? `<tr><td>IGST</td><td class="r">${rs(inv.igst)}</td></tr>`
      : `<tr><td>CGST</td><td class="r">${rs(inv.cgst)}</td></tr><tr><td>SGST</td><td class="r">${rs(inv.sgst)}</td></tr>`;
    const hsnRows = hs.map(h => `<tr><td>${esc(h.hsn)}</td><td class="r">${rs(h.taxable)}</td><td class="r">${h.igst ? '—' : h.gst_bp / 200 + '%'}</td><td class="r">${rs(h.cgst || 0)}</td><td class="r">${h.igst ? '—' : h.gst_bp / 200 + '%'}</td><td class="r">${rs(h.sgst || 0)}</td><td class="r">${h.igst ? h.gst_bp / 100 + '%' : '—'}</td><td class="r">${rs(h.igst || 0)}</td></tr>`).join('');
    const irn = inv.irn_status === 'done' ? inv.irn : '';
    return `<div class="paper">${YJ.paperHead('Tax Invoice')}
      <div class="pp-meta"><div><div class="pp-lbl">Buyer (Bill to)</div><div class="pp-party">${esc(cu.name || inv.customer_name || '')}</div>
        <div>${esc([cu.address, cu.city, cu.pin].filter(Boolean).join(', '))}</div>
        <div>${cu.gstin ? 'GSTIN: ' + esc(cu.gstin) : ''}${cu.state ? ' · State: ' + esc(cu.state) + (cu.state_code ? ' (' + esc(cu.state_code) + ')' : '') : ''}</div>
        ${v.broker ? `<div>Broker: ${esc(v.broker.name)}</div>` : ''}</div>
        <div class="pp-right"><div><span class="pp-lbl">Invoice No</span><b>${esc(inv.invoice_no)}</b></div><div><span class="pp-lbl">Invoice Date</span>${dmy(inv.date)}</div>
          <div><span class="pp-lbl">Due Date</span>${dmy(inv.due_date)} · ${inv.credit_days} days</div>
          <div><span class="pp-lbl">Challans</span>${esc(inv.challans || '')}</div>
          ${inv.lr_no ? `<div><span class="pp-lbl">LR No</span>${esc(inv.lr_no)}</div>` : ''}
          ${inv.vehicle ? `<div><span class="pp-lbl">Vehicle</span>${esc(inv.vehicle)}</div>` : ''}
          ${irn ? `<div><span class="pp-lbl">IRN</span>${esc(irn)}</div>` : ''}
          ${inv.eway_no ? `<div><span class="pp-lbl">E-way Bill</span>${esc(inv.eway_no)}</div>` : ''}</div></div>
      <table class="pp-tbl"><thead><tr><th style="width:36px">#</th><th>Item (quality / colour / design)</th><th>HSN</th><th class="r">Rolls</th><th class="r">Mtr</th><th class="r">Rate</th><th class="r">Discount</th><th class="r">Amount</th></tr></thead><tbody>${rowsHtml}</tbody></table>
      <table class="pp-tbl" style="margin-top:10px"><tbody>
        <tr><td>Taxable value</td><td class="r">${rs(inv.taxable)}</td></tr>${taxRows}
        <tr><td>Round off</td><td class="r">${rs(inv.round_off)}</td></tr>
        <tr class="pp-tot"><td>Invoice total</td><td class="r">${rs(inv.total)}</td></tr></tbody></table>
      <div class="pp-words">${esc(C.amountInWords(inv.total))}</div>
      <table class="pp-tbl" style="margin-top:10px"><thead><tr><th>HSN</th><th class="r">Taxable</th><th class="r">CGST %</th><th class="r">CGST</th><th class="r">SGST %</th><th class="r">SGST</th><th class="r">IGST %</th><th class="r">IGST</th></tr></thead><tbody>${hsnRows}</tbody></table>
      <div class="pp-meta" style="margin-top:10px"><div><div class="pp-lbl">Bank details</div>${bank ? `<div>${esc(bank.bank_name)} · A/c ${esc(bank.ac_no)} · IFSC ${esc(bank.ifsc)}</div>` : '<div>—</div>'}</div>
        <div><div class="pp-lbl">Terms and conditions</div><div>${esc(inv.terms || TERMS)}</div></div></div>
      <div class="pp-words" style="text-align:right;margin-top:18px">For ${esc(co.name || 'YAMUNAJI CREATION')}<br><br>Authorised signatory</div>
      ${YJ.paperFoot()}</div>`;
  }
  function invoiceWa(v) {
    const inv = v.invoice, cu = v.customer || {};
    return `Dear ${cu.name || 'Customer'}, tax invoice ${inv.invoice_no} dated ${dmy(inv.date)} for Rs ${rs(inv.total)} is ready. Due date ${dmy(inv.due_date)}. Thank you, ${(YJ.boot.company || {}).name || 'YAMUNAJI CREATION'}.`;
  }
  // print / WhatsApp: blocked until the IRN is typed in (e-invoice goes before the goods leave)
  async function printInvoice(id, wa) {
    const v = await YJ.get('invoices/' + id);
    const need = v.irn_required && v.invoice.irn_status !== 'done' && !v.invoice.cancelled;
    if (need) { YJ.toast('IRN is not generated yet: Print / WhatsApp is blocked until the e-invoice is made'); return; }
    if (wa) { YJ.whatsapp((v.customer || {}).phone, invoiceWa(v)); return; }
    YJ.paper(invoicePaper(v), { title: 'Tax Invoice ' + v.invoice.invoice_no, wa: { phone: (v.customer || {}).phone, text: () => invoiceWa(v) } });
  }

  /* ---------- invoice view popup ---------- */
  async function openView(id, focus) {
    const v = await YJ.get('invoices/' + id), inv = v.invoice, cu = v.customer || {};
    const cancelled = !!inv.cancelled, canWrite = YJ.canWrite() && !cancelled, canAcct = ACCT.includes(YJ.role()) && !cancelled;
    const half = inv.gst_bp;
    const gstTxt = inv.igst ? `IGST Rs ${rs(inv.igst)}` : `CGST Rs ${rs(inv.cgst)} + SGST Rs ${rs(inv.sgst)}`;
    const irnOk = inv.irn_status === 'done';
    const blocked = 'data-act="blocked"';
    const d = YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${esc(inv.invoice_no)} · ${esc(cu.name || inv.customer_name || '')}</h2><p class="note">Tax Invoice · ${dmy(inv.date)} · GSTIN ${esc(cu.gstin || '—')} · ${esc(cu.state || '')} · Broker ${esc(v.broker ? v.broker.name : '—')} · Challans ${esc(inv.challans || '')}</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="card pad"><small class="note">Taxable</small><div><b>${rs(inv.taxable)}</b></div></div>
        <div class="card pad"><small class="note">GST</small><div><b>${rs(inv.cgst + inv.sgst + inv.igst)}</b></div></div>
        <div class="card pad"><small class="note">Total</small><div><b>${rs(inv.total)}</b></div></div>
        <div class="card pad"><small class="note">Due Date · धारा ${inv.credit_days} days</small><div><b>${cancelled ? '—' : dmy(inv.due_date)}</b> ${cancelled ? YJ.chip('Cancelled', 'rt-mut') : chipPay(inv.pay_status)}</div></div>
      </div>
      <div class="scroll yjtbl"><table><thead><tr><th>Item (quality / colour / design)</th><th>HSN</th><th class="n">Rolls</th><th class="n">Mtr</th><th class="n">Rate</th><th class="n">Discount</th><th class="n">Amount</th></tr></thead><tbody>
        ${(v.lines || []).map(l => `<tr><td>${esc(l.description || '')}<div class="note">${esc(l.challan_no || '')}</div></td><td>${esc(l.hsn || '')}</td><td class="n">${l.rolls}</td><td class="n">${mt(l.mtr)}</td><td class="n">${rs(l.rate)}</td><td class="n">${rs(l.discount)}</td><td class="n">${rs(l.amount)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="fgrid">
        <div class="card pad" style="display:flex;gap:12px;align-items:flex-start"><div><small class="note">IRN + QR</small><div>${cancelled ? YJ.chip('Cancelled', 'rt-red') : chipIrn(inv)}</div>
          <p class="note">${irnOk ? 'IRN ' + esc(inv.irn || '') + (inv.ack_no ? ' · Ack ' + esc(inv.ack_no) : '') : cancelled ? 'Cancelled with the invoice' : 'Type the IRN from the e-invoice portal before the goods leave'}</p>
          ${canWrite && !irnOk && v.irn_required ? `<div class="acts" style="flex-wrap:wrap;justify-content:flex-start"><input name="irn" placeholder="IRN" style="width:260px" ${focus === 'irn' ? 'autofocus' : ''}> <input name="ack_no" placeholder="Ack no" style="width:130px"> <input name="ack_date" type="date" style="width:150px"><button class="b-ind" data-act="irnsave">Save IRN</button></div>` : ''}</div></div>
        <div class="card pad"><small class="note">E-way Bill</small><div>${cancelled ? '—' : inv.eway_status === 'pending' ? YJ.chip('Needed · not entered', 'rt-amb') : inv.eway_status === 'done' ? nw(esc(inv.eway_no)) : YJ.chip('Not needed', 'rt-mut')}</div>
          <p class="note">${gstTxt}${inv.eway_status === 'pending' ? '. Total is above the e-way limit: E-way Bill is needed before the goods leave.' : ''}</p>
          ${canWrite && inv.eway_status === 'pending' ? `<div class="acts" style="flex-wrap:wrap;justify-content:flex-start"><input name="eway_no" placeholder="12-digit E-way no" style="width:180px"> <input name="eway_date" type="date" style="width:150px"><button class="b-org" data-act="ewaysave">Save E-way</button></div>` : ''}</div>
      </div>
      <p class="note">Entry: ${esc(cu.name || '')} Dr Rs ${rs(inv.total)} · Sales Cr Rs ${rs(inv.taxable)} · GST output Cr Rs ${rs(inv.cgst + inv.sgst + inv.igst)}${inv.round_off ? ' · Round off Rs ' + rs(inv.round_off) : ''}.${inv.profit !== undefined ? ' Invoice profit = sale − roll cost = Rs ' + rs(inv.profit) + '.' : ''} Interest ${(inv.interest_bp / 100).toFixed(2)}% per month after Due Date.${cancelled && inv.cancel_reason ? ' Cancelled: ' + esc(inv.cancel_reason) : ''}</p>
      <p class="yjerr" data-err></p>
      <div class="foot">
        ${cancelled ? '' : `<button ${irnOk || !v.irn_required ? 'data-act="print"' : blocked}>Print</button>
        <button ${irnOk || !v.irn_required ? 'class="b-grn" data-act="wa"' : blocked}>WhatsApp bill</button>
        ${canWrite ? '<button data-act="cn">Credit Note</button>' : ''}
        ${canAcct ? '<button class="b-red" data-act="cancel">Cancel</button>' : ''}`}
        <button data-close>Close</button>
      </div></div>`, {
      actions: {
        blocked: () => YJ.toast('IRN is not generated yet: Print / WhatsApp is blocked until the e-invoice is made'),
        print: () => { YJ.closeDialog(); printInvoice(id); },
        wa: () => { YJ.closeDialog(); printInvoice(id, true); },
        cn: () => { YJ.closeDialog(); openCreditNew({ invoice_id: id }); },
        irnsave: async (b, dd) => { const irn = txt(dd, '[name=irn]'); if (!irn) { YJ.dlgError(dd, 'IRN is needed'); return; }
          await YJ.post('invoices/' + id + '/irn', { irn, ack_no: txt(dd, '[name=ack_no]'), ack_date: txt(dd, '[name=ack_date]') }); YJ.closeDialog(); YJ.toast('IRN saved for ' + inv.invoice_no); YJ.refresh(); openView(id); },
        ewaysave: async (b, dd) => { const eway_no = txt(dd, '[name=eway_no]'); if (!/^[0-9]{12}$/.test(eway_no)) { YJ.dlgError(dd, 'E-way Bill no must be 12 digits'); return; }
          await YJ.post('invoices/' + id + '/eway', { eway_no, eway_date: txt(dd, '[name=eway_date]') }); YJ.closeDialog(); YJ.toast('E-way Bill saved for ' + inv.invoice_no); YJ.refresh(); openView(id); },
        cancel: async (b, dd) => { const reason = await YJ.ask('Cancel ' + inv.invoice_no + ' · reason', { label: 'Reason', required: true });
          if (!reason) return; await YJ.post('invoices/' + id + '/cancel', { reason }); YJ.closeDialog(); YJ.toast('Cancelled ' + inv.invoice_no + '. Challans are unbilled again.'); YJ.refresh(); }
      }
    });
    if (focus) { const f = d.querySelector('[name=' + focus + ']'); if (f) setTimeout(() => f.focus(), 30); }
  }

  /* ---------- + New Invoice popup ---------- */
  async function openNew(pre) {
    pre = pre || {};
    const today = YJ.today(), nextNo = (await YJ.get('next-no', { key: 'invoice', date: today })).no;
    const banks = YJ.boot.banks || [];
    const d = YJ.dialog(`<form class="dlg" onsubmit="return false">
      <div class="head2"><div><h2>+ New Invoice</h2><p class="note">Tax Invoice from sale challans. Pick the customer and tick the challans; their rolls fill the item grid on the right.</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="yjgrid" data-ngrid>
        <div class="yjleft">
          <div class="sec">Invoice and customer</div>
          <div class="fgrid">
            <label>Invoice No <input value="${esc(nextNo)}" readonly class="auto"></label>
            <label>Date <input type="date" name="date" value="${today}"></label>
            <label class="w2">Customer ${YJ.partyPicker('customer_id', 'customer', pre.customer_id || '', { required: true, placeholder: 'Search customer' })}</label>
            <label class="w2">GSTIN / State <input readonly class="auto" data-gstin></label>
            <div class="w2"><span class="note">Challans (not billed yet)</span><div data-chlist style="display:grid;gap:2px;margin-top:4px"><span class="note">Pick a customer first.</span></div></div>
            <label>Broker ${YJ.partyPicker('broker_id', 'broker', '', { placeholder: 'Search broker' })}</label>
            <label>धारा days <input type="number" name="credit_days" placeholder="customer's"></label>
            <label>Due Date <input readonly class="auto" data-due></label>
            <label>Interest % per month <input name="interest_pct" inputmode="decimal" placeholder="customer's"></label>
            <label>Brokerage % <input name="brokerage_pct" inputmode="decimal" placeholder="broker's"></label>
            <label class="w2">Bank Details <select name="bank_id">${YJ.opts(banks, '', b => `${b.bank_name} · A/c ${b.ac_no} · IFSC ${b.ifsc}`, 'Choose bank')}</select></label>
            <label class="w2">Terms <input name="terms" value="${esc(TERMS)}"></label>
            <label>LR no <input name="lr_no"></label>
            <label>Vehicle <input name="vehicle"></label>
          </div>
        </div>
        <div class="yjright">
          <div class="card">
            <div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Item grid</h3></div>
            <div class="scroll" style="max-height:34vh"><table><thead><tr><th>Item (quality / colour / design)</th><th>HSN</th><th class="n" style="width:9%">Rolls</th><th class="n" style="width:14%">Mtr</th><th class="n" style="width:14%">Rate</th><th class="n" style="width:13%">Discount</th><th class="n">Amount</th></tr></thead><tbody data-lines><tr><td colspan="7" class="c note">Tick a challan on the left: its rolls appear here.</td></tr></tbody></table></div>
            <p class="note" style="padding:8px 12px;margin:0">Amount = Mtr × Rate − Discount (Rs). Rolls and Mtr come from the challan and cannot be typed here.</p>
          </div>
          <div class="sec">Tax</div>
          <div class="fgrid">
            <div class="card pad"><small class="note">GST</small><div><b data-o="gstline">—</b></div><p class="note" data-o="gstsplit"></p></div>
            <div class="card pad" style="display:flex;gap:12px;align-items:center"><div><small class="note">IRN + QR</small><div>${YJ.chip('Pending', 'rt-amb')}</div><p class="note">Typed in from the view after saving, before the goods leave</p></div></div>
            <div class="card pad w2"><small class="note">E-way Bill</small><div data-o="eway"></div><p class="note" data-o="ewaynote"></p></div>
          </div>
          <p class="note" data-warn style="margin:0;color:var(--red)"></p>
        </div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot">
        <div class="l yjtotals"><span>Rolls <b data-o="rolls">0</b></span> <span>Mtr <b data-o="mtr">0.00</b></span> <span>Discount Rs <b data-o="disc">0.00</b></span> <span>Taxable Rs <b data-o="tax">0.00</b></span> <span>GST Rs <b data-o="gst">0.00</b></span> <span>Total Rs <b data-o="tot">0.00</b></span> <span>Due Date <b data-o="due">—</b></span></div>
        <button type="button" data-close>Cancel</button>
        <button type="button" class="b-grn" data-act="save">Save Invoice</button>
      </div>
    </form>`, { cls: 'big', onInput: d2 => onNewInput(d2, pre), actions: { save: (b, dd) => YJ.busy(b, () => saveNew(dd)) } });
    if (window.matchMedia('(min-width:801px)').matches) d.querySelector('[data-ngrid]').style.gridTemplateColumns = 'minmax(0,.62fr) minmax(0,1.38fr)';
    if (pre.challan_ids && !pre.customer_id) { // came from Sale Challans with picked challans: take the customer of the first one
      const all = await YJ.get('invoices/unbilled-challans');
      const first = (all.rows || []).find(r => pre.challan_ids.includes(r.id));
      if (first) { YJ.pickValue(d, 'customer_id', first.customer_id); }
    }
  }
  function checkedIds(d) { return [...d.querySelectorAll('[data-chk]:checked')].map(x => x.value); }
  function gridRows(d) { return d._chs.filter(ch => checkedIds(d).includes(ch.id)).flatMap(ch => ch.groups.map(g => ({ ...g, challan_no: ch.challan_no }))); }
  async function onNewInput(d, pre) {
    d._ovr = d._ovr || {}; d._chs = d._chs || []; d._seq = d._seq || 0;
    const cust = txt(d, '[name=customer_id]');
    if (cust !== d._cust) { // customer changed: its unbilled challans and its defaults
      d._cust = cust; d._ovr = {}; d._chkKey = null;
      // the defaults filled in for the old customer (or its broker) go; typed values stay
      const auto = d._auto || {}; for (const n of Object.keys(auto)) { const el = d.querySelector('[name=' + n + ']'); if (el && el.value === auto[n]) el.value = ''; } d._auto = {};
      const ct = d.querySelector('[data-chlist]'), gs = d.querySelector('[data-gstin]');
      if (!cust) { ct.innerHTML = '<span class="note">Pick a customer first.</span>'; d._chs = []; gs.value = ''; renderGrid(d); totals(d, null); return; }
      const p = YJ.party(cust) || {};
      gs.value = [p.gstin, p.state].filter(Boolean).join(' · ');
      const r = await YJ.get('invoices/unbilled-challans', { customer_id: cust });
      if (d._cust !== cust) return;
      d._chs = r.rows || [];
      const want = pre.challan_ids || [];
      ct.innerHTML = d._chs.length ? d._chs.map((c, i) => `<label class="chk"><span><input type="checkbox" data-chk value="${esc(c.id)}" ${want.length ? (want.includes(c.id) ? 'checked' : '') : (i === 0 ? 'checked' : '')}> ${esc(c.challan_no)} · ${dmy(c.date)} · ${mt(c.mtr)} mtr</span></label>`).join('')
        : '<span class="note">No unbilled challan for this customer. Make a Sale Challan first.</span>';
      const chBroker = (d._chs.find(x => x.broker_id) || {}).broker_id || p.broker_id; // the challan's broker first, else the customer's
      const cbRow = chBroker ? YJ.party(chBroker) : null; // YJI-01: a default that is no longer a live broker is not filled in
      if (cbRow && cbRow.active && cbRow.is_broker) YJ.pickValue(d, 'broker_id', chBroker);
      pre = { challan_ids: null };
    }
    const key = checkedIds(d).join(',');
    if (key !== d._chkKey) { d._chkKey = key; renderGrid(d); }
    schedule(d);
  }
  function readOvr(d) { d.querySelectorAll('[data-line]').forEach(tr => { d._ovr[tr.dataset.line] = { rate: tr.querySelector('[data-f=rate]').value, discount: tr.querySelector('[data-f=disc]').value }; }); }
  function renderGrid(d) {
    readOvr(d);
    const rows = gridRows(d), tb = d.querySelector('[data-lines]');
    if (!rows.length) { tb.innerHTML = '<tr><td colspan="7" class="c note">Tick a challan on the left: its rolls appear here.</td></tr>'; return; }
    tb.innerHTML = rows.map(g => { const o = d._ovr[g.key] || {};
      return `<tr data-line="${esc(g.key)}"><td>${esc(g.description)}<div class="note">${esc(g.challan_no)} · ${g.rolls} roll${g.rolls > 1 ? 's' : ''}</div></td><td>${esc(g.hsn)}</td>
        <td class="n">${g.rolls}</td><td class="n">${mt(g.mtr)}</td>
        <td><input data-f="rate" inputmode="decimal" value="${esc(o.rate != null ? o.rate : YJ.inVal(g.rate))}" style="width:100%;text-align:right"></td>
        <td><input data-f="disc" inputmode="decimal" value="${esc(o.discount != null ? o.discount : '0.00')}" style="width:100%;text-align:right"></td>
        <td class="n"><b data-amt>—</b></td></tr>`; }).join('');
  }
  function buildBody(d) {
    const ids = checkedIds(d);
    if (!ids.length) throw new Error('Tick at least one challan');
    const body = { challan_ids: ids, date: txt(d, '[name=date]'), broker_id: txt(d, '[name=broker_id]') || null, bank_id: txt(d, '[name=bank_id]') || null,
      terms: txt(d, '[name=terms]'), lr_no: txt(d, '[name=lr_no]'), vehicle: txt(d, '[name=vehicle]') };
    // a box still showing a default the screen filled in is not sent: the server works the default out again (customer / broker may have changed)
    const auto = d._auto || {}, isAuto = n => auto[n] !== undefined && txt(d, '[name=' + n + ']') === auto[n];
    const cd = txt(d, '[name=credit_days]'); if (cd !== '' && !isAuto('credit_days')) { if (!/^\d+$/.test(cd)) throw new Error('Credit days must be a whole number'); body.credit_days = parseInt(cd, 10); }
    const ip = isAuto('interest_pct') ? null : num(txt(d, '[name=interest_pct]'), 'Interest %', 'bp'); if (ip !== null) body.interest_bp = ip;
    const bp = isAuto('brokerage_pct') ? null : num(txt(d, '[name=brokerage_pct]'), 'Brokerage %', 'bp'); if (bp !== null) body.brokerage_bp = bp;
    body.groups = [...d.querySelectorAll('[data-line]')].map(tr => {
      const g = { key: tr.dataset.line }, rate = num(tr.querySelector('[data-f=rate]').value, 'Rate', 'paise'), disc = num(tr.querySelector('[data-f=disc]').value, 'Discount', 'paise');
      if (rate != null) g.rate = rate;   // blank = keep the challan rate
      if (disc != null) g.discount = disc;
      return g;
    });
    return body;
  }
  function schedule(d) { clearTimeout(d._t); d._t = setTimeout(() => previewNow(d), 180); }
  async function previewNow(d) {
    if (YJ.stale(d)) return;
    const seq = ++d._seq;
    if (!checkedIds(d).length) { totals(d, null); return; }
    let body;
    try { body = buildBody(d); } catch (e) { YJ.dlgError(d, e.message); return; }
    let p;
    try { p = await YJ.post('invoices/preview', body); } catch (e) { if (seq === d._seq) { YJ.dlgError(d, e.message); totals(d, null); } return; }
    if (seq !== d._seq) return;
    YJ.dlgError(d, '');
    // blank fields take the customer's defaults the server used
    // a blank box takes the default; a box still showing the last default follows the new one (customer or broker changed)
    const auto = d._auto || (d._auto = {});
    const set = (n, v) => { const el = d.querySelector('[name=' + n + ']'); if (!el) return; const val = v == null ? '' : String(v); if (el.value === '' || el.value === auto[n]) { el.value = val; auto[n] = val; } };
    set('credit_days', p.credit_days); set('interest_pct', p.interest_bp != null ? YJ.inVal(p.interest_bp) : null);
    set('brokerage_pct', p.brokerage_bp ? YJ.inVal(p.brokerage_bp) : null);
    d.querySelector('[data-due]').value = p.due_date ? dmy(p.due_date) : '';
    d.querySelectorAll('[data-line]').forEach(tr => { const ln = (p.lines || []).find(x => x.key === tr.dataset.line); tr.querySelector('[data-amt]').textContent = ln ? rs(ln.taxable) : '—'; });
    totals(d, p);
  }
  function totals(d, p) {
    const o = k => d.querySelector(`[data-o="${k}"]`), w = d.querySelector('[data-warn]');
    if (!p) { ['rolls', 'mtr', 'disc', 'tax', 'gst', 'tot'].forEach(k => o(k).textContent = k === 'mtr' ? '0.00' : '0'); o('due').textContent = '—'; o('gstline').textContent = '—'; o('gstsplit').textContent = ''; o('eway').innerHTML = ''; o('ewaynote').textContent = ''; w.textContent = ''; return; }
    o('rolls').textContent = p.rolls; o('mtr').textContent = mt(p.mtr); o('disc').textContent = rs(p.discount); o('tax').textContent = rs(p.taxable);
    o('gst').textContent = rs(p.tax); o('tot').textContent = rs(p.total); o('due').textContent = p.due_date ? dmy(p.due_date) : '—';
    const rates = [...new Set(p.lines.map(l => l.gst_bp))];
    const rateTxt = rates.length > 1 ? 'Mixed GST rates' : `${(rates[0] || 0) / 100}%`;
    o('gstline').textContent = `${rateTxt} on HSN · Rs ${rs(p.tax)}`;
    o('gstsplit').textContent = p.igst ? `Other state, so IGST Rs ${rs(p.igst)}` : `Same state, so CGST Rs ${rs(p.cgst)} + SGST Rs ${rs(p.sgst)}`;
    o('eway').innerHTML = p.eway_needed ? YJ.chip('Needed', 'rt-amb') : YJ.chip('Not needed', 'rt-mut');
    o('ewaynote').textContent = p.eway_needed ? 'Total is above the e-way limit: E-way Bill is needed before the goods leave (typed in after saving).' : 'Total is within the e-way limit: no E-way Bill.';
    w.textContent = (p.warnings || []).join('. ');
  }
  async function saveNew(d) {
    const body = buildBody(d);
    const r = await YJ.post('invoices', body);
    YJ.closeDialog(); YJ.toast('Saved ' + r.invoice_no + (r.warnings && r.warnings.length ? ' · ' + r.warnings.join('. ') : ''));
    YJ.refresh(); openView(r.id);
  }

  /* =====================================================================
     SALE RETURNS / CREDIT NOTE SCREEN
     ===================================================================== */
  YJ.screen('sales/returns', {
    title: 'Sale Returns / Credit Note', roles: READ,
    async render(el, ctx) {
      const st = ctx.state;
      st.f = st.f || 'all'; st.q = st.q || '';
      const data = await YJ.get('credit-notes', { from: ctx.period.from, to: ctx.period.to });
      const rows = rowsOf(data), k = data.kpi || {};
      ctx.actions({
        new: () => pickInvoice(), view: id => openCreditView(id),
        xls: () => { const t = YJ.tableData('cnlist'); YJ.exportExcel('Sale Returns / Credit Note', t.head, t.body); },
        print: id => printCredit(id)
      });
      el.addEventListener('change', e => { const f = e.target.dataset.sfil; if (f) { st[f] = e.target.value; YJ.redraw(); } });
      ctx.draw(() => {
        const F = { all: () => true, ret: r => r.kind === 'return', rd: r => r.kind !== 'return', irn: r => !r.cancelled && r.irn_status === 'pending' };
        const segs = [['all', 'All', rows.length], ['ret', 'Sales return', rows.filter(F.ret).length], ['rd', 'Rate difference', rows.filter(F.rd).length], ['irn', 'IRN Pending', rows.filter(F.irn).length]];
        let list = rows.filter(r => F[st.f](r));
        if (st.q) list = list.filter(r => YJ.hit(st.q, r.cn_no, r.customer_name, r.invoice_no, r.reason));
        const cols = [
          { k: 'no', l: 'CN No', v: r => r.cn_no, r: r => `<span class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.cn_no)}</span>` },
          { k: 'date', l: 'Date', v: r => r.date, r: r => nw(dmy(r.date)) },
          { k: 'cu', l: 'Customer', v: r => r.customer_name || '', r: r => esc(r.customer_name || '') },
          { k: 'inv', l: 'Invoice No', v: r => r.invoice_no || '', r: r => esc(r.invoice_no || '') },
          { k: 'rs', l: 'Reason', v: r => r.reason || '', r: r => esc(r.reason || '') },
          { k: 'rl', l: 'Rolls', n: 1, v: r => r.roll_count, r: r => r.roll_count || '—' },
          { k: 'mtr', l: 'Mtr', n: 1, v: r => r.mtr, r: r => r.mtr ? mt(r.mtr) : '—' },
          { k: 'tx', l: 'Amount', n: 1, money: 1, v: r => r.taxable, r: r => rs(r.taxable) },
          { k: 'gst', l: 'GST', n: 1, money: 1, v: r => gstOf(r), r: r => rs(gstOf(r)) },
          { k: 'tot', l: 'Total', n: 1, money: 1, v: r => r.total, r: r => `<b>${rs(r.total)}</b>` },
          { k: 'irn', l: 'IRN', v: r => r.irn_status, r: r => r.cancelled ? YJ.chip('Cancelled', 'rt-red') : YJ.chip(IRN[r.irn_status || 'na'][0], IRN[r.irn_status || 'na'][1]) },
          { k: 'act', l: '', x: false, r: r => `<div class="acts" style="flex-wrap:wrap;justify-content:flex-start"><button data-act="view" data-id="${esc(r.id)}">View</button>${r.cancelled ? '' : `<button data-act="print" data-id="${esc(r.id)}">Print</button>`}</div>` }
        ];
        const shown = list.filter(r => !r.cancelled);
        const opt = (v, l, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`;
        el.innerHTML = YJ.kpis([
          { l: 'Returns this month Rs', v: '<em>Rs</em> ' + rs(k.month_total || 0), s: 'total with GST, this month', c: 'c-grn' },
          { l: 'Return Mtr', v: mt(k.month_mtr || 0) + ' <em>mtr</em>', s: 'rolls back to finish stock', c: 'c-blu' },
          { l: 'Rate-difference CN Rs', v: '<em>Rs</em> ' + rs(k.month_rate_diff || 0), s: 'this month', c: 'c-amb' },
          { l: 'IRN Pending', v: k.irn_pending || 0, s: 'all dates · credit notes without IRN', c: 'c-org' }
        ], 'yjdash')
        + `<div class="tool card">
            <div class="seg" role="group">${segs.map(([v, l, n]) => `<button class="${st.f === v ? 'on' : ''}" data-seg="${v}" data-key="f">${esc(l)}<i>${n}</i></button>`).join('')}</div>
            ${YJ.search('q', st.q, 'Search CN, customer, invoice, reason')}
            <div class="sp acts"><button class="b-ind" data-act="new">+ New Return / CN</button><button class="b-pdf" data-act="xls">Export Excel</button></div></div>
          <div class="card">${YJ.table('cnlist', cols, list, { empty: 'No credit notes in this period.', onRow: id => openCreditView(id) })}</div>
          <p class="note" style="margin-top:8px">${shown.length} credit notes shown · ${mt(sumOf(shown, r => r.mtr))} mtr · Total Rs ${rs(sumOf(shown, r => r.total))} (cancelled not counted). Returned rolls go back to Finish Stock in the grade chosen.</p>`;
      });
    }
  });

  // + New Return / CN: pick the invoice first
  async function pickInvoice() {
    const r = await YJ.get('invoices', { from: calcFrom(), to: YJ.today() });
    const list = rowsOf(r).filter(x => x.status !== 'cancelled');
    if (!list.length) { YJ.toast('No invoice in this financial year to return against'); return; }
    const d = YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>+ New Return / CN</h2><p class="note">Pick the invoice the goods or the rate difference belong to.</p></div><button data-close class="xs">Close</button></div>
      <label class="w2">Invoice <select name="invoice_id">${list.map(x => `<option value="${esc(x.id)}">${esc(x.invoice_no)} · ${esc(x.customer_name || '')} · ${dmy(x.date)} · Rs ${rs(x.total)}</option>`).join('')}</select></label>
      <p class="yjerr" data-err></p>
      <div class="foot"><button data-close>Cancel</button><button class="b-ind" data-act="go">Next</button></div></div>`,
      { cls: 'sm', actions: { go: (b, dd) => { const id = txt(dd, '[name=invoice_id]'); dd.close(); openCreditNew({ invoice_id: id }); } } });
    return d;
  }
  const calcFrom = () => { const t = YJ.today(), y = +t.slice(0, 4), m = +t.slice(5, 7), a = m >= 4 ? y : y - 1; return a + '-04-01'; };

  /* ---------- credit note: printable (A4) ---------- */
  function creditPaper(v) {
    const cn = v.credit_note, co = v.company || paperCo(), cu = v.customer || {}, lines = v.lines || [];
    const igst = cn.igst > 0;
    const rowsHtml = lines.map((l, n) => `<tr><td>${n + 1}</td><td>${esc(l.roll_no ? 'Roll ' + l.roll_no : (l.quality_name || 'Rate difference'))}${l.colour_name ? ' · ' + esc(l.colour_name) : ''}${l.design_no ? ' · ' + esc(l.design_no) : ''}</td><td>${esc(l.hsn || '')}</td><td class="r">${l.mtr ? mt(l.mtr) : '—'}</td><td class="r">${l.mtr ? rs(l.rate) : '—'}</td><td class="r">${rs(l.amount)}</td><td class="r">${l.gst_bp / 100}%</td></tr>`).join('');
    return `<div class="paper">${YJ.paperHead('Credit Note')}
      <div class="pp-meta"><div><div class="pp-lbl">Customer</div><div class="pp-party">${esc(cu.name || cn.customer_name || '')}</div><div>${cu.gstin ? 'GSTIN: ' + esc(cu.gstin) : ''}</div></div>
        <div class="pp-right"><div><span class="pp-lbl">Credit Note No</span><b>${esc(cn.cn_no)}</b></div><div><span class="pp-lbl">Date</span>${dmy(cn.date)}</div><div><span class="pp-lbl">Against invoice</span>${esc(cn.invoice_no || '')}</div>${cn.irn_status === 'done' ? `<div><span class="pp-lbl">IRN</span>${esc(cn.irn)}</div>` : ''}</div></div>
      <table class="pp-tbl"><thead><tr><th style="width:36px">#</th><th>Item</th><th>HSN</th><th class="r">Mtr</th><th class="r">Rate</th><th class="r">Amount</th><th class="r">GST</th></tr></thead><tbody>${rowsHtml}</tbody></table>
      <table class="pp-tbl" style="margin-top:10px"><tbody><tr><td>Taxable value</td><td class="r">${rs(cn.taxable)}</td></tr>
        ${igst ? `<tr><td>IGST</td><td class="r">${rs(cn.igst)}</td></tr>` : `<tr><td>CGST</td><td class="r">${rs(cn.cgst)}</td></tr><tr><td>SGST</td><td class="r">${rs(cn.sgst)}</td></tr>`}
        <tr><td>Round off</td><td class="r">${rs(cn.round_off)}</td></tr><tr class="pp-tot"><td>Credit note total</td><td class="r">${rs(cn.total)}</td></tr></tbody></table>
      <div class="pp-words">${esc(C.amountInWords(cn.total))} · Reason: ${esc(cn.reason || '')}</div>
      <div class="pp-words" style="text-align:right;margin-top:18px">For ${esc(co.name || 'YAMUNAJI CREATION')}<br><br>Authorised signatory</div>
      ${YJ.paperFoot()}</div>`;
  }
  async function printCredit(id) {
    const v = await YJ.get('credit-notes/' + id);
    if (v.credit_note.irn_status !== 'done' && YJ.boot.settings && YJ.boot.settings.einvoice_on !== 0) { YJ.toast('IRN is not generated yet: Print is blocked until the credit note e-invoice is made'); return; }
    YJ.paper(creditPaper(v), { title: 'Credit Note ' + v.credit_note.cn_no, wa: { phone: (v.customer || {}).phone, text: () => `Credit note ${v.credit_note.cn_no} for Rs ${rs(v.credit_note.total)} dated ${dmy(v.credit_note.date)} against ${v.credit_note.invoice_no || 'your invoice'}.` } });
  }

  /* ---------- credit note view popup ---------- */
  async function openCreditView(id) {
    const v = await YJ.get('credit-notes/' + id), cn = v.credit_note, cu = v.customer || {};
    const cancelled = !!cn.cancelled, canAcct = ACCT.includes(YJ.role()) && !cancelled, canWrite = YJ.canWrite() && !cancelled;
    const irnOk = cn.irn_status === 'done';
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${esc(cn.cn_no)} · ${esc(cn.customer_name || cu.name || '')}</h2><p class="note">Credit Note · ${dmy(cn.date)} · against ${esc(cn.invoice_no || '')} · ${esc(cn.reason || '')}</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="card pad"><small class="note">Taxable</small><div><b>${rs(cn.taxable)}</b></div></div>
        <div class="card pad"><small class="note">GST</small><div><b>${rs(cn.cgst + cn.sgst + cn.igst)}</b></div></div>
        <div class="card pad"><small class="note">Total</small><div><b>${rs(cn.total)}</b></div></div>
        <div class="card pad"><small class="note">Kind</small><div>${esc(cn.kind === 'return' ? 'Sales return' : 'Rate difference')} ${cancelled ? YJ.chip('Cancelled', 'rt-red') : ''}</div></div>
      </div>
      <div class="scroll yjtbl"><table><thead><tr><th>Roll / item</th><th>HSN</th><th class="n">Mtr</th><th class="n">Rate</th><th class="n">Amount</th><th>Grade</th></tr></thead><tbody>
        ${(v.lines || []).map(l => `<tr><td>${l.roll_no ? esc(l.roll_no) : esc(l.quality_name || 'Rate difference')}</td><td>${esc(l.hsn || '')}</td><td class="n">${l.mtr ? mt(l.mtr) : '—'}</td><td class="n">${l.mtr ? rs(l.rate) : '—'}</td><td class="n">${rs(l.amount)}</td><td>${esc(l.grade || '—')}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="fgrid"><div class="card pad"><small class="note">IRN + QR</small><div>${cancelled ? YJ.chip('Cancelled', 'rt-red') : YJ.chip(IRN[cn.irn_status || 'na'][0], IRN[cn.irn_status || 'na'][1])}</div>
        <p class="note">${irnOk ? 'IRN ' + esc(cn.irn || '') : 'Type the IRN of this credit note from the e-invoice portal'}</p>
        ${canWrite && !irnOk ? `<div class="acts" style="flex-wrap:wrap;justify-content:flex-start"><input name="irn" placeholder="IRN" style="width:260px"> <input name="ack_no" placeholder="Ack no" style="width:130px"><button class="b-ind" data-act="irnsave">Save IRN</button></div>` : ''}</div>
        <div class="card pad"><small class="note">Entry</small><div>${esc(cu.name || '')} Cr Rs ${rs(cn.total)}</div><p class="note">Sales return Dr Rs ${rs(cn.taxable)} · GST output Dr Rs ${rs(cn.cgst + cn.sgst + cn.igst)}. The credit is taken from the invoice's bill.</p></div></div>
      <p class="yjerr" data-err></p>
      <div class="foot">
        ${cancelled ? '' : `<button data-act="print">Print</button><button class="b-grn" data-act="wa">WhatsApp</button>${canAcct ? '<button class="b-red" data-act="cancel">Cancel</button>' : ''}`}
        <button data-close>Close</button></div></div>`, {
      actions: {
        print: () => { YJ.closeDialog(); printCredit(id); },
        wa: () => { YJ.closeDialog(); printCredit(id); },
        irnsave: async (b, dd) => { const irn = txt(dd, '[name=irn]'); if (!irn) { YJ.dlgError(dd, 'IRN is needed'); return; }
          await YJ.post('credit-notes/' + id + '/irn', { irn, ack_no: txt(dd, '[name=ack_no]') }); YJ.closeDialog(); YJ.toast('IRN saved for ' + cn.cn_no); YJ.refresh(); openCreditView(id); },
        cancel: async () => { const reason = await YJ.ask('Cancel ' + cn.cn_no + ' · reason', { label: 'Reason', required: true });
          if (!reason) return; await YJ.post('credit-notes/' + id + '/cancel', { reason }); YJ.closeDialog(); YJ.toast('Cancelled ' + cn.cn_no + '. Rolls are back with the customer.'); YJ.refresh(); }
      }
    });
  }

  /* ---------- + New Return / Credit Note popup ---------- */
  async function openCreditNew(pre) {
    const inv = await YJ.get('invoices/' + pre.invoice_id), I = inv.invoice;
    const ret = await YJ.get('credit-notes/returnable', { invoice_id: pre.invoice_id });
    const nextNo = (await YJ.get('next-no', { key: 'credit_note', date: YJ.today() })).no, godowns = YJ.boot.godowns || [];
    const rowsR = ret.rows || [];
    const d = YJ.dialog(`<form class="dlg" onsubmit="return false">
      <div class="head2"><div><h2>+ New Return / Credit Note</h2><p class="note">Against ${esc(I.invoice_no)} · ${esc(I.customer_name || '')}. Tick the rolls that came back: they go to finish stock in the grade you choose.</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="yjgrid" data-ngrid>
        <div class="yjleft"><div class="sec">Credit note</div>
          <div class="fgrid">
            <label>CN No <input value="${esc(nextNo)}" readonly class="auto"></label>
            <label>Date <input type="date" name="date" value="${YJ.today()}"></label>
            <label class="w2">Invoice <input readonly class="auto" value="${esc(I.invoice_no + ' · ' + dmy(I.date) + ' · Rs ' + rs(I.total))}"></label>
            <label class="w2">Kind <select name="kind"><option value="return">Sale return · rolls come back to stock</option><option value="rate_diff">Rate difference · amount only</option></select></label>
            <label class="w2">Reason <input name="reason" required placeholder="e.g. shade difference, short length, damage"></label>
            <label class="w2">Remarks <input name="remarks"></label>
          </div></div>
        <div class="yjright">
          <div class="card" data-rpanel></div>
          <div class="sec">Tax</div>
          <div class="fgrid"><div class="card pad"><small class="note">GST</small><div><b data-o="gstline">—</b></div><p class="note" data-o="gstsplit"></p></div>
            <div class="card pad"><small class="note">IRN + QR</small><div>${YJ.chip('Pending', 'rt-amb')}</div><p class="note">Typed in from the view after saving</p></div></div>
        </div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot"><div class="l yjtotals"><span>Rolls <b data-o="rolls">0</b></span> <span>Mtr <b data-o="mtr">0.00</b></span> <span>Taxable Rs <b data-o="tax">0.00</b></span> <span>GST Rs <b data-o="gst">0.00</b></span> <span>Total Rs <b data-o="tot">0.00</b></span></div>
        <p class="note" data-o="brk" style="margin:4px 12px 0" hidden></p></div>
        <button type="button" data-close>Cancel</button><button type="button" class="b-grn" data-act="save">Save Credit Note</button></div>
    </form>`, { cls: 'big', onInput: d2 => { clearTimeout(d2._t); d2._t = setTimeout(() => credPreview(d2), 180); }, actions: { save: (b, dd) => YJ.busy(b, () => saveCredit(dd, pre)) } });
    d._invoiceId = pre.invoice_id;
    const kindSel = d.querySelector('[name=kind]');
    const paint = () => {
      const p = d.querySelector('[data-rpanel]');
      if (kindSel.value === 'return') {
        p.innerHTML = `<div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Rolls coming back</h3></div>
          <div class="scroll" style="max-height:34vh">${rowsR.length ? `<table><thead><tr><th style="width:30px"></th><th>Roll</th><th>Challan</th><th>Item</th><th class="n">Mtr</th><th class="n">Amount</th><th>Grade</th><th>Godown</th></tr></thead><tbody>
            ${rowsR.map(r => `<tr data-roll="${esc(r.roll_id)}"><td><input type="checkbox" data-pick value="${esc(r.roll_id)}"></td><td>${esc(r.roll_no)}</td><td>${esc(r.challan_no || '')}</td><td>${esc([r.quality_name, r.colour_name, r.design_no].filter(Boolean).join(' / '))}</td><td class="n">${mt(r.mtr)}</td><td class="n">${rs(r.amount)}</td>
            <td><select data-grade style="width:100%">${GRADES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></td>
            <td><select data-godown style="width:100%">${YJ.opts(godowns, r.godown_id || 'GD_MAIN', x => x.name)}</select></td></tr>`).join('')}
          </tbody></table>` : '<p class="note" style="padding:12px">No roll of this invoice is with the customer any more (all returned or moved on).</p>'}</div>
          <p class="note" style="padding:8px 12px;margin:0">Whole rolls only. Amount is the amount billed for the roll.</p>`;
      } else {
        p.innerHTML = `<div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Rate difference</h3></div>
          <div class="fgrid" style="padding:12px"><label class="w2">Amount before GST (Rs) <input name="amount" inputmode="decimal" data-amt-in placeholder="0.00"></label></div>
          <p class="note" style="padding:0 12px 10px">No roll moves: only the credit is given and GST is reversed.</p>`;
      }
      credPreview(d);
    };
    kindSel.addEventListener('change', paint);
    d.addEventListener('change', e => { if (e.target.matches('[data-pick]')) credPreview(d); });
    d.addEventListener('input', e => { if (e.target.matches('[data-amt-in]')) { clearTimeout(d._t); d._t = setTimeout(() => credPreview(d), 180); } });
    paint();
    if (window.matchMedia('(min-width:801px)').matches) d.querySelector('[data-ngrid]').style.gridTemplateColumns = 'minmax(0,.55fr) minmax(0,1.45fr)';
  }
  function credBody(d) {
    const kind = txt(d, '[name=kind]'), body = { invoice_id: d._invoiceId, date: txt(d, '[name=date]'), kind, reason: txt(d, '[name=reason]'), remarks: txt(d, '[name=remarks]') };
    if (kind === 'return') body.lines = [...d.querySelectorAll('[data-pick]:checked')].map(cb => { const tr = cb.closest('tr'); return { roll_id: cb.value, grade: tr.querySelector('[data-grade]').value, godown_id: tr.querySelector('[data-godown]').value }; });
    else { const a = num(txt(d, '[data-amt-in]'), 'Amount', 'paise'); body.lines = a ? [{ amount: a }] : []; }
    return body;
  }
  async function credPreview(d) {
    if (YJ.stale(d)) return;
    const seq = d._seq = (d._seq || 0) + 1;
    let body; try { body = credBody(d); } catch (e) { YJ.dlgError(d, e.message); return; }
    if (!body.lines || !body.lines.length) { credTotals(d, null); return; }
    let p; try { p = await YJ.post('credit-notes/preview', body); } catch (e) { if (seq === d._seq) { YJ.dlgError(d, e.message); credTotals(d, null); } return; }
    if (seq !== d._seq) return; YJ.dlgError(d, ''); credTotals(d, p);
  }
  function credTotals(d, p) {
    const o = k => d.querySelector(`[data-o="${k}"]`);
    if (!p) { const bk0 = d.querySelector('[data-o="brk"]'); if (bk0) bk0.hidden = true; o('rolls').textContent = '0'; o('mtr').textContent = '0.00'; o('tax').textContent = '0.00'; o('gst').textContent = '0.00'; o('tot').textContent = '0.00'; o('gstline').textContent = '—'; o('gstsplit').textContent = ''; return; }
    o('rolls').textContent = p.roll_count; o('mtr').textContent = mt(p.mtr); o('tax').textContent = rs(p.taxable); o('gst').textContent = rs(p.tax || (p.cgst + p.sgst + p.igst)); o('tot').textContent = rs(p.total);
    o('gstline').textContent = 'Rs ' + rs(p.cgst + p.sgst + p.igst);
    const bk = d.querySelector('[data-o="brk"]'); if (bk) { bk.hidden = !p.broker_commission_rev; bk.textContent = p.broker_commission_rev ? 'Broker commission taken back: Rs ' + rs(p.broker_commission_rev) + ' (TDS Rs ' + rs(p.broker_tds_rev || 0) + ' reversed too)' : ''; }
    o('gstsplit').textContent = p.igst ? `IGST Rs ${rs(p.igst)}` : `CGST Rs ${rs(p.cgst)} + SGST Rs ${rs(p.sgst)}`;
  }
  async function saveCredit(d, pre) {
    const body = credBody(d); body.invoice_id = pre.invoice_id;
    if (!body.reason) throw new Error('Reason is needed');
    const r = await YJ.post('credit-notes', body);
    YJ.closeDialog(); YJ.toast('Saved ' + r.cn_no + (r.on_account ? ' · Rs ' + rs(r.on_account) + ' on account' : ''));
    YJ.refresh(); openCreditView(r.id);
  }

  /* ---------- cross-area actions (other screens call these) ---------- */
  YJ.action('invoice.new', o => openNew(o || {}));
  YJ.action('invoice.view', o => openView(o.id));
  YJ.action('credit_note.new', o => openCreditNew(o || {}));
  YJ.action('credit_note.view', o => openCreditView(o.id));
})();
