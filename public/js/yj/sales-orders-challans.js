/* YJ screens: sales-orders-challans
   Sales Orders (sales/orders), Sale Challans (sales/challans). Actions for other areas: sales_order.view, sale_challan.new, sale_challan.view.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ, C = YJ.calc;
  const OPEN = ['open', 'part'];
  const ORDER_LABEL = { open: 'Open', part: 'Part', closed: 'Closed', cancelled: 'Cancelled' };
  let ORD_CTX = null, CH_CTX = null;   // the last drawn screen: popups reload it after a save
  const mtrTxt = m => YJ.mtr(m || 0);
  const mtrIn = t => { const v = C.toMtr(String(t == null ? '' : t).trim() || '0'); return Number.isSafeInteger(v) && v >= 0 ? v : NaN; };
  const paiseIn = t => { const v = C.toPaise(String(t == null ? '' : t).trim() || '0'); return Number.isSafeInteger(v) && v >= 0 ? v : NaN; };
  const qName = id => YJ.qualityName(id) || '—';
  const qcd = (q, c, d) => [q, c, d].filter(Boolean).join(' / ');
  const fieldSel = (name, list, cur, blank) => `<select name="${name}">${blank ? `<option value="">${esc(blank)}</option>` : ''}${list.map(x => `<option value="${esc(x.id)}" ${x.id === cur ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`;
  const dateField = (name, val, req) => `<input type="date" name="${name}" value="${esc(val || '')}"${req ? ' required' : ''}>`;
  const act = (name, id, label, cls) => `<button class="${cls || ''}" data-act="${name}" data-id="${esc(id)}">${esc(label)}</button>`;
  const pillFor = r => YJ.status(r.status === 'cancelled' ? 'Cancelled' : ORDER_LABEL[r.status] || r.status);
  // a switched-off colour / design / quality stays in the list while an order line still uses it (else an edit drops it)
  const colourOpts = (cur) => [{ id: '', label: '—' }].concat((YJ.boot.colours || []).filter(x => x.active || x.id === cur).map(x => ({ id: x.id, label: x.name })));
  const designOpts = (cur) => [{ id: '', label: '—' }].concat((YJ.boot.designs || []).filter(x => x.active || x.id === cur).map(x => ({ id: x.id, label: x.design_no + (x.name ? ' ' + x.name : '') })));
  const qualityOpts = (cur) => (YJ.boot.qualities || []).filter(x => x.active || x.id === cur).map(x => ({ id: x.id, label: x.name }));
  const paperRows = (rows, cols) => rows.map(r => `<tr>${cols.map(c => `<td class="${c.r ? 'r' : ''}">${esc(c.v(r))}</td>`).join('')}</tr>`).join('');

  /* ======================= SALES ORDERS ======================= */
  YJ.screen('sales/orders', { title: 'Sales Orders', async render(el, ctx) {
    ORD_CTX = ctx;
    const st = ctx.state; st.seg = st.seg || 'open'; st.q = st.q || '';
    const data = await YJ.get('sales-orders', { from: ctx.period.from, to: ctx.period.to });
    ctx.actions({
      neworder: () => openOrder(null),
      view: id => openOrderView(id),
      xls: () => { const t = YJ.tableData('so-tbl'); YJ.exportExcel('Sales Orders', t.head, t.body); }
    });
    ctx.draw(() => {
      const k = data.kpi, canW = YJ.canWrite();
      const rows = data.rows.filter(r => st.seg === 'all' || (st.seg === 'open' && OPEN.includes(r.status)) || (st.seg === 'closed' && r.status === 'closed') || (st.seg === 'cancelled' && r.status === 'cancelled'))
        .filter(r => YJ.hit(st.q, r.order_no, r.customer_name, r.broker_name, r.quality_names));
      const counts = { all: data.rows.length, open: data.rows.filter(r => OPEN.includes(r.status)).length, closed: data.rows.filter(r => r.status === 'closed').length, cancelled: data.rows.filter(r => r.status === 'cancelled').length };
      el.innerHTML = YJ.kpis([
        { l: 'Open Orders', v: k.open, s: 'open or part delivered', c: 'c-amb' },
        { l: 'Pending Mtr', v: mtrTxt(k.pending_mtr) + ' <em>mtr</em>', s: 'not yet delivered', c: 'c-blu' },
        { l: 'Booked Mtr', v: mtrTxt(k.booked_mtr) + ' <em>mtr</em>', s: 'rolls booked to orders', c: 'c-ind' },
        { l: 'Delivery this week', v: k.week, s: 'open orders due in 7 days', c: 'c-grn' },
        { l: 'Overdue delivery', v: k.overdue, s: 'past the delivery date', c: 'c-red' }
      ], 'six') +
      `<div class="tool card">${YJ.search('q', st.q, 'Search order, customer, broker, quality')}
         ${YJ.seg('seg', [['open', 'Open', counts.open], ['closed', 'Closed', counts.closed], ['cancelled', 'Cancelled', counts.cancelled], ['all', 'All', counts.all]], st.seg)}
         <div class="acts"><button data-act="xls">Excel</button>${canW ? '<button class="b-ind" data-act="neworder">+ New Order</button>' : ''}</div></div>` +
      YJ.table('so-tbl', [
        { k: 'no', l: 'Order No', v: r => r.order_no, r: r => `<span class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.order_no)}</span>` },
        { k: 'date', l: 'Date', v: r => r.date, r: r => YJ.dmy(r.date) },
        { k: 'cust', l: 'Customer', v: r => r.customer_name || '', r: r => esc(r.customer_name) },
        { k: 'broker', l: 'Broker', v: r => r.broker_name || '', r: r => r.broker_name ? esc(r.broker_name) : '—' },
        { k: 'q', l: 'Quality / Colour / Design', v: r => r.quality_names || '', r: r => esc(r.quality_names || '—') },
        { k: 'qty', l: 'Qty', n: 1, v: r => r.qty_mtr, r: r => mtrTxt(r.qty_mtr) },
        { k: 'rate', l: 'Amount', n: 1, money: 1, v: r => r.amount, r: r => YJ.rs(r.amount) },
        { k: 'del', l: 'Delivered', n: 1, v: r => r.delivered_mtr, r: r => mtrTxt(r.delivered_mtr) },
        { k: 'bal', l: 'Balance', n: 1, v: r => r.balance_mtr, r: r => `<b>${mtrTxt(r.balance_mtr)}</b>` },
        { k: 'dd', l: 'Delivery Date', v: r => r.delivery_date || '', r: r => r.delivery_date ? `<span style="${r.overdue ? 'color:var(--red);font-weight:700' : ''}">${YJ.dmy(r.delivery_date)}</span>` : '—' },
        { k: 'st', l: 'Status', v: r => ORDER_LABEL[r.status] || r.status, r: r => pillFor(r) },
        { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button></div>` }
      ], rows, { empty: data.rows.length ? 'No orders match the filter.' : 'No sales orders in this period. Use + New Order to add one.', onRow: id => openOrderView(id), foot: null, dense: true });
    });
  } });

  // order popup: header on the left, item grid on the right (new and edit)
  function openOrder(existing) {
    const isEdit = !!existing;
    const lines = isEdit ? existing.lines.map(l => ({ quality_id: l.quality_id, colour_id: l.colour_id || '', design_id: l.design_id || '', qty: l.qty_mtr, rate: l.rate, delivered: l.delivered_mtr })) : [{ quality_id: '', colour_id: '', design_id: '', qty: 0, rate: 0, delivered: 0 }];
    const o = isEdit ? existing.order : {};
    const locked = isEdit && o.delivered_mtr > 0;
    let cust = isEdit ? o.customer_id : '', ready = false;
    const d = YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${isEdit ? 'Edit Order ' + esc(o.order_no) : '+ New Sales Order'}</h2><p class="note">Customer, broker, delivery date and the quality, colour and design with metres and rate. Credit days and interest come from the customer master.</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid">
        <div class="yjleft fgrid">
          <label>Order No <input value="${esc(isEdit ? o.order_no : 'Auto on save')}" readonly class="auto"></label>
          <label>Date ${dateField('date', isEdit ? o.date : YJ.today(), true)}</label>
          <label class="w2">Customer <span data-n="cust">${isEdit ? `<input readonly class="auto" value="${esc(o.customer_name || '')}" title="The customer of an order can not be changed">` : YJ.partyPicker('customer_id', 'customer', cust, { placeholder: 'Search customer', required: true })}</span></label>
          <label class="w2">Broker <span>${YJ.partyPicker('broker_id', 'broker', isEdit ? o.broker_id : '', { placeholder: 'Search broker' })}</span></label>
          <label>Delivery Date ${dateField('delivery_date', isEdit ? o.delivery_date : '', false)}</label>
          <label>धारा days (from master) <input data-n="credit" value="${esc(isEdit ? o.credit_days : '')}" readonly class="auto"></label>
          <label>Interest % per month <input data-n="interest" value="${isEdit ? YJ.inVal(o.interest_bp) : ''}" readonly class="auto"></label>
          <label class="w2">Remarks <textarea name="remarks" rows="2">${esc(isEdit ? o.remarks || '' : '')}</textarea></label>
        </div>
        <div class="yjright">
          <div data-n="warn"></div>
        </div>
      </div>

      <div class="card pad">
          <div class="head2" style="margin-bottom:6px"><h3 style="margin:0;font-size:15px">Item grid</h3>${locked ? '' : '<button data-act="addline" type="button">+ Add line</button>'}</div>
          <div class="scroll yjtbl dense" style="max-height:40vh"><table><thead><tr><th>Quality</th><th>Colour</th><th>Design</th><th class="n">Qty (mtr)</th>${YJ.canMoney() ? '<th class="n">Rate (Rs/mtr)</th><th class="n">Amount</th>' : ''}<th></th></tr></thead><tbody data-n="lines"></tbody></table></div>
          <p class="note" data-n="gridnote">${locked ? 'Lines are fixed: a challan has delivered from this order. Change the delivery date or remarks only.' : 'Amount = Qty (mtr) × Rate.'}</p>
        </div>
      <div class="yjtotals"><span>Qty <b data-o="qty">0.00</b> mtr</span> ${YJ.canMoney() ? '<span>Amount Rs <b data-o="amt">0.00</b></span>' : ''}</div>
      <p class="yjerr" data-err></p>
      <div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">${isEdit ? 'Save Changes' : 'Save Order'}</button></div>
    </div>`, { cls: 'big', onInput: dd => { if (ready) recalc(dd); }, actions: {
      addline(b, dd) { readLines(dd); lines.push({ quality_id: '', colour_id: '', design_id: '', qty: 0, rate: 0, delivered: 0 }); paint(dd); },
      async save(b, dd) {
        const f = YJ.formData(dd);
        const body = { date: f.date, customer_id: f.customer_id, broker_id: f.broker_id || null, delivery_date: f.delivery_date || null, remarks: f.remarks || '', ...(isEdit ? { updated_at: o.updated_at } : {}) };
        if (!locked) { readLines(dd); if (lines.some(l => Number.isNaN(l.qty) || Number.isNaN(l.rate))) throw new Error('Qty and rate must be numbers, 0 or more'); body.lines = lines.filter(l => l.quality_id || l.qty || l.rate).map(l => ({ quality_id: l.quality_id, colour_id: l.colour_id || null, design_id: l.design_id || null, qty_mtr: l.qty, rate: l.rate })); }
        if (!isEdit && !body.customer_id) throw new Error('Choose a customer');
        await YJ.busy(b, async () => {
          const r = isEdit ? await YJ.put('sales-orders/' + o.id, body) : await YJ.post('sales-orders', body);
          YJ.closeDialog();
          YJ.toast('Saved ' + (isEdit ? o.order_no : r.order_no));
          if (r.warnings && r.warnings.length) YJ.toast(r.warnings[0]);
          if (ORD_CTX) ORD_CTX.reload();
        });
      } } });
    // read the quality / colour / design / qty / rate boxes into lines
    function readLines(dd) {
      YJ.$$('tbody[data-n="lines"] tr', dd).forEach((tr, i) => { if (!lines[i]) return;
        lines[i].quality_id = tr.querySelector('[name=q]').value; lines[i].colour_id = tr.querySelector('[name=c]').value; lines[i].design_id = tr.querySelector('[name=d]').value;
        lines[i].qty = mtrIn(tr.querySelector('[name=m]').value); lines[i].rate = paiseIn(tr.querySelector('[name=r]') ? tr.querySelector('[name=r]').value : lines[i].rate); });
    }
    function paint(dd) {
      const lockedRow = locked;
      YJ.$('[data-n="lines"]', dd).innerHTML = lines.map((l, i) => `<tr>
        <td>${lockedRow ? esc(qName(l.quality_id)) : fieldSel('q', qualityOpts(l.quality_id), l.quality_id, 'Pick quality')}</td>
        <td>${lockedRow ? esc(YJ.colourName(l.colour_id)) : fieldSel('c', colourOpts(l.colour_id), l.colour_id)}</td>
        <td>${lockedRow ? esc(YJ.designName(l.design_id)) : fieldSel('d', designOpts(l.design_id), l.design_id)}</td>
        <td class="n"><input name="m" value="${l.qty ? YJ.inVal(l.qty) : ''}" data-t="mtr" style="width:100px;text-align:right" ${lockedRow ? 'readonly' : ''}></td>
        ${YJ.canMoney() ? `<td class="n"><input name="r" value="${l.rate ? YJ.inVal(l.rate) : ''}" style="width:100px;text-align:right" ${lockedRow ? 'readonly' : ''}></td><td class="n" data-n="amt">${YJ.rs(calc1(l))}</td>` : ''}
        <td>${lockedRow || lines.length < 2 ? '' : `<button type="button" data-rm="${i}">Remove</button>`}</td></tr>`).join('');
      YJ.$$('[data-rm]', dd).forEach(b => b.addEventListener('click', () => { readLines(dd); lines.splice(+b.dataset.rm, 1); paint(dd); }));
      recalc(dd);
    }
    const calc1 = l => C.amt(l.qty || 0, l.rate || 0);
    function recalc(dd) {
      if (!YJ.$('[data-n="lines"]', dd)) return;
      const f = YJ.formData(dd); cust = f.customer_id || cust;
      if (!locked) readLines(dd);
      const cu = cust ? YJ.party(cust) : null;
      if (cu) { YJ.$('[data-n="credit"]', dd).value = cu.credit_days || 0; YJ.$('[data-n="interest"]', dd).value = YJ.inVal(cu.interest_on ? cu.interest_bp || 0 : 0); }
      const q = lines.reduce((s, l) => s + (l.qty || 0), 0), a = lines.reduce((s, l) => s + calc1(l), 0);
      YJ.$('[data-o="qty"]', dd).textContent = C.plain2(q);
      if (YJ.$('[data-o="amt"]', dd)) YJ.$('[data-o="amt"]', dd).textContent = C.plain2(a);
      YJ.$$('[data-n="amt"]', dd).forEach((x, i) => { if (lines[i]) x.textContent = YJ.rs(calc1(lines[i])); });
    }
    ready = true; paint(d);
    // rate warnings come from the server on save; the customer picker sets the terms
    // the customer's default broker is shown (the save applies it when the broker box is blank)
    d.addEventListener('change', e => { if (e.target.name === 'customer_id') { cust = e.target.value; const cu0 = YJ.party(cust), b0 = cu0 && cu0.broker_id ? YJ.party(cu0.broker_id) : null; if (!isEdit && b0 && b0.active && b0.is_broker) YJ.pickValue(d, 'broker_id', cu0.broker_id); recalc(d); } }); // YJI-01: a default that is no longer a broker is not filled in
  }

  // order view: lines, booked rolls (unbook), challans, actions
  async function openOrderView(id) {
    const x = await YJ.get('sales-orders/' + id);
    const o = x.order, canW = YJ.canWrite(), money = YJ.canMoney(), noDel = o.delivered_mtr <= 0, openNow = OPEN.includes(o.status);
    const cust = YJ.party(o.customer_id) || {};
    const lineRows = x.lines.map(l => ({ cls: '', q: qName(l.quality_id), c: l.colour_name || '—', dd: l.design_no || '—', qty: l.qty_mtr, rate: l.rate, amount: l.line_amount, del: l.delivered_mtr, bal: l.balance_mtr, bk: l.booked_mtr }));
    const d = YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${esc(o.order_no)} · ${esc(o.customer_name || '')}</h2><p class="note">Order ${YJ.dmy(o.date)} · Broker ${esc(o.broker_name || '—')} · Delivery ${o.delivery_date ? YJ.dmy(o.delivery_date) : '—'} · धारा ${o.credit_days} days · Interest ${YJ.pct(o.interest_bp)} per month</p></div><button data-close class="xs">Close</button></div>
      <div>${pillFor(o)} ${o.remarks ? `<span class="note">${esc(o.remarks)}</span>` : ''}</div>
      <div class="scroll yjtbl dense" style="max-height:30vh"><table><thead><tr><th>Quality</th><th>Colour</th><th>Design</th><th class="n">Qty</th>${money ? '<th class="n">Rate</th><th class="n">Amount</th>' : ''}<th class="n">Delivered</th><th class="n">Balance</th><th class="n">Booked</th></tr></thead>
        <tbody>${lineRows.map(l => `<tr><td>${esc(l.q)}</td><td>${esc(l.c)}</td><td>${esc(l.dd)}</td><td class="n">${mtrTxt(l.qty)}</td>${money ? `<td class="n">${YJ.rate(l.rate)}</td><td class="n">${YJ.rs(l.amount)}</td>` : ''}<td class="n">${mtrTxt(l.del)}</td><td class="n"><b>${mtrTxt(l.bal)}</b></td><td class="n">${mtrTxt(l.bk)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="3">Total</td><td class="n">${mtrTxt(o.qty_mtr)}</td>${money ? `<td></td><td class="n">${YJ.rs(o.amount)}</td>` : ''}<td class="n">${mtrTxt(o.delivered_mtr)}</td><td class="n">${mtrTxt(o.balance_mtr)}</td><td class="n">${mtrTxt(o.booked_mtr)}</td></tr></tfoot></table></div>
      <div class="sec">Booked rolls</div>
      ${x.booked_rolls.length ? `<div class="scroll yjtbl dense" style="max-height:24vh"><table><thead><tr><th>Roll No</th><th>Quality</th><th>Colour</th><th>Design</th><th class="n">Mtr</th><th>Godown / Rack</th>${canW && openNow ? '<th></th>' : ''}</tr></thead><tbody>${x.booked_rolls.map(r => `<tr><td>${esc(r.roll_no)}</td><td>${esc(r.quality_name || '')}</td><td>${esc(r.colour_name || '')}</td><td>${esc(r.design_no || '')}</td><td class="n">${mtrTxt(r.mtr)}</td><td>${esc([r.godown_name, r.rack_name].filter(Boolean).join(' / '))}</td>${canW && openNow ? `<td><button data-act="unbookone" data-id="${esc(r.id)}">Unbook</button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="note">No roll booked yet. Use Book Rolls to hold free rolls for this order.</p>'}
      <div class="sec">Challans against this order</div>
      ${x.challans.length ? `<div class="scroll yjtbl dense" style="max-height:20vh"><table><thead><tr><th>Challan No</th><th>Date</th><th class="n">Rolls</th><th class="n">Mtr</th><th>Status</th><th></th></tr></thead><tbody>${x.challans.map(ch => `<tr><td><span class="lnk" data-act="chview" data-id="${esc(ch.id)}">${esc(ch.challan_no)}</span></td><td>${YJ.dmy(ch.date)}</td><td class="n">${ch.roll_count}</td><td class="n">${mtrTxt(ch.mtr)}</td><td>${YJ.status(ch.cancelled ? 'Cancelled' : ch.status === 'billed' ? 'Billed' : 'Unbilled')}</td><td><button data-act="chview" data-id="${esc(ch.id)}">View</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="note">No challan yet.</p>'}
      <p class="yjerr" data-err></p>
      <div class="foot acts">
        <button data-close>Close</button>
        <button data-act="print">Print</button>
        ${cust.phone ? '<button data-act="wa">WhatsApp</button>' : ''}
        ${canW && openNow ? '<button data-act="cancelorder" class="b-red">Cancel Order</button>' : ''}
        ${canW && openNow ? '<button data-act="edit">Edit</button><button data-act="book">Book Rolls</button>' : ''}
        ${canW && openNow ? '<button class="b-grn" data-act="makech">Make Challan</button>' : ''}
      </div></div>`, { cls: 'big', actions: {
        print: () => printOrder(x),
        wa: () => YJ.whatsapp(cust.phone, orderText(x)),
        edit: () => { YJ.closeDialog(); openOrder(x); },
        book: () => openBook(x, () => openOrderView(id)),
        makech: () => { YJ.closeDialog(); YJ.run('sale_challan.new', { order_id: o.id, customer_id: o.customer_id }); },
        chview: (b) => { YJ.closeDialog(); openChallanView(b.dataset.id); },
        unbookone: async (b, dd) => { await YJ.post('sales-orders/' + o.id + '/unbook', { roll_ids: [b.dataset.id] }); YJ.closeDialog(); YJ.toast('Roll unbooked'); openOrderView(id); if (ORD_CTX) ORD_CTX.reload(); },
        cancelorder: async (b, dd) => { if (!await YJ.confirm('Cancel order ' + o.order_no + '? Booked rolls become free again.', { ok: 'Cancel order', danger: true })) return; await YJ.post('sales-orders/' + o.id + '/cancel', {}); YJ.closeDialog(); YJ.toast('Order cancelled'); if (ORD_CTX) ORD_CTX.reload(); }
      } });
    return d;
  }
  const orderText = x => `Sales order ${x.order.order_no} dated ${YJ.dmy(x.order.date)}: ${C.fmtMtr(x.order.qty_mtr)} mtr, delivery ${x.order.delivery_date ? YJ.dmy(x.order.delivery_date) : 'as agreed'}. ${YJ.boot.company && YJ.boot.company.name || ''}`;
  function printOrder(x) {
    const o = x.order, cust = YJ.party(o.customer_id) || {};
    const money = YJ.canMoney();
    const html = `<div class="paper">${YJ.paperHead('Sales Order')}
      <div class="pp-meta"><div><div class="pp-lbl">Customer</div><div class="pp-party">${esc(o.customer_name || '')}</div><div>${esc(cust.city || '')}${cust.gstin ? ' · GSTIN ' + esc(cust.gstin) : ''}</div></div>
      <div class="pp-right"><div><span class="pp-lbl">Order No</span><b>${esc(o.order_no)}</b></div><div><span class="pp-lbl">Date</span>${YJ.dmy(o.date)}</div><div><span class="pp-lbl">Delivery</span>${o.delivery_date ? YJ.dmy(o.delivery_date) : '—'}</div></div></div>
      <table class="pp-tbl"><thead><tr><th>Quality</th><th>Colour</th><th>Design</th><th class="r">Qty (mtr)</th><th class="r">Delivered</th><th class="r">Balance</th>${money ? '<th class="r">Rate</th><th class="r">Amount</th>' : ''}</tr></thead><tbody>
      ${x.lines.map(l => `<tr><td>${esc(qName(l.quality_id))}</td><td>${esc(l.colour_name || '')}</td><td>${esc(l.design_no || '')}</td><td class="r">${mtrTxt(l.qty_mtr)}</td><td class="r">${mtrTxt(l.delivered_mtr)}</td><td class="r">${mtrTxt(l.balance_mtr)}</td>${money ? `<td class="r">${YJ.rate(l.rate)}</td><td class="r">${YJ.rs(l.line_amount)}</td>` : ''}</tr>`).join('')}
      </tbody><tfoot><tr class="pp-tot"><td colspan="3">Total</td><td class="r">${mtrTxt(o.qty_mtr)}</td><td class="r">${mtrTxt(o.delivered_mtr)}</td><td class="r">${mtrTxt(o.balance_mtr)}</td>${money ? `<td></td><td class="r">${YJ.rs(o.amount)}</td>` : ''}</tr></tfoot></table>
      ${o.remarks ? `<p class="pp-nar">Remarks: ${esc(o.remarks)}</p>` : ''}
      <div class="pp-end"><div class="pp-terms">${esc(o.broker_name ? 'Broker: ' + o.broker_name : '')}</div><div class="pp-sign">For ${esc((YJ.boot.company || {}).name || 'YAMUNAJI CREATION')}<div class="pp-signline">Authorised signatory</div></div></div>
      ${YJ.paperFoot()}</div>`;
    YJ.paper(html, { title: 'Sales Order ' + o.order_no, wa: cust.phone ? { phone: cust.phone, text: orderText(x) } : null });
  }

  // book rolls: free rolls of the customer that match the order lines; tick to book, untick a booked one to free it
  async function openBook(x, after) {
    const o = x.order, lines = x.lines;
    const res = await YJ.get('sale-challans/rolls', { customer_id: o.customer_id });
    const fit = r => lines.some(l => l.quality_id === r.quality_id && (!l.colour_id || l.colour_id === r.colour_id) && (!l.design_id || l.design_id === r.design_id));
    const pool = res.rows.filter(r => (r.status === 'free' || r.booked_order_id === o.id) && fit(r));
    const was = new Set(pool.filter(r => r.status === 'booked' && r.booked_order_id === o.id).map(r => r.id));
    const sel = new Set(was);
    const d = YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>Book Rolls · ${esc(o.order_no)}</h2><p class="note">Tick the free rolls to hold for this order. A booked roll cannot go to another customer's challan. Untick to free it.</p></div><button data-close class="xs">Close</button></div>
      <div class="card pad"><input class="search" type="search" placeholder="Scan or type roll no, Enter to tick" data-n="scan" style="max-width:360px"> <span class="note" data-n="count"></span></div>
      <div class="scroll yjtbl dense" style="max-height:52vh" data-n="list"></div>
      <p class="yjerr" data-err></p>
      <div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save Booking</button></div></div>`, { cls: 'big', actions: {
        async save(b, dd) {
          const add = [...sel].filter(i => !was.has(i)), rel = [...was].filter(i => !sel.has(i));
          if (!add.length && !rel.length) { YJ.closeDialog(); return; }
          await YJ.busy(b, async () => {
            if (add.length) await YJ.post('sales-orders/' + o.id + '/book', { roll_ids: add });
            if (rel.length) await YJ.post('sales-orders/' + o.id + '/unbook', { roll_ids: rel });
            YJ.closeDialog(); YJ.toast('Booking saved (' + sel.size + ' rolls)'); if (ORD_CTX) ORD_CTX.reload(); if (after) after();
          });
        } } });
    const paint = () => {
      const list = YJ.$('[data-n="list"]', d), q = (YJ.$('[data-n="scan"]', d).value || '').trim().toLowerCase();
      const rows = pool.filter(r => !q || r.roll_no.toLowerCase().includes(q) || String(r.barcode || '').toLowerCase().includes(q));
      list.innerHTML = rows.length ? `<table><thead><tr><th>Pick</th><th>Roll No</th><th>Quality</th><th>Colour</th><th>Design</th><th class="n">Mtr</th><th class="n">Age (days)</th><th>Status</th></tr></thead><tbody>
        ${rows.map(r => `<tr><td><input type="checkbox" data-pick="${esc(r.id)}" ${sel.has(r.id) ? 'checked' : ''}></td><td>${esc(r.roll_no)}</td><td>${esc(r.quality_name || '')}</td><td>${esc(r.colour_name || '')}</td><td>${esc(r.design_no || '')}</td><td class="n">${mtrTxt(r.mtr)}</td><td class="n">${r.age}</td><td>${YJ.status(r.status === 'booked' ? 'Booked' : 'Free')}</td></tr>`).join('')}</tbody></table>`
        : `<p class="c note" style="padding:18px">No free roll of this quality for ${esc(YJ.partyName(o.customer_id))}. Pass grey through the mill and checking first, or check the colour on the order.</p>`;
      const n = sel.size, m = pool.filter(r => sel.has(r.id)).reduce((s, r) => s + r.mtr, 0);
      YJ.$('[data-n="count"]', d).textContent = n + ' rolls ticked · ' + mtrTxt(m) + ' mtr · order balance ' + mtrTxt(o.balance_mtr) + ' mtr';
    };
    d.addEventListener('change', e => { const id = e.target.dataset && e.target.dataset.pick; if (id) { e.target.checked ? sel.add(id) : sel.delete(id); paint(); } });
    d.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.n === 'scan') {
      const v = e.target.value.trim().toLowerCase(); const hit = pool.find(r => r.roll_no.toLowerCase() === v || String(r.barcode || '').toLowerCase() === v);
      if (hit && !sel.has(hit.id)) { sel.add(hit.id); e.target.value = ''; }
      paint(); } });
    // Enter on a roll number that is not in the list: say so (it was ignored without a word)
    d.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset && e.target.dataset.n === 'scan') {
      e.preventDefault(); const typed = e.target.value.trim(); if (!typed) return;
      const hit = pool.find(r => r.roll_no.toLowerCase() === typed.toLowerCase() || String(r.barcode || '').toLowerCase() === typed.toLowerCase());
      YJ.dlgError(d, hit ? '' : 'Roll "' + typed + '" is not on this list: it is not free for this customer, or it is not of this order.');
    } });
    paint();
  }

  /* ======================= SALE CHALLANS ======================= */
  YJ.screen('sales/challans', { title: 'Sale Challans', async render(el, ctx) {
    CH_CTX = ctx;
    const st = ctx.state; st.seg = st.seg || 'all'; st.q = st.q || '';
    const data = await YJ.get('sale-challans', { from: ctx.period.from, to: ctx.period.to });
    ctx.actions({
      newch: () => openChallan(null, {}),
      view: id => openChallanView(id),
      xls: () => { const t = YJ.tableData('sch-tbl'); YJ.exportExcel('Sale Challans', t.head, t.body); }
    });
    ctx.draw(() => {
      const k = data.kpi, canW = YJ.canWrite();
      const rows = data.rows.filter(r => st.seg === 'all' || (st.seg === 'unbilled' && r.status_label === 'Unbilled') || (st.seg === 'billed' && r.status_label === 'Billed') || (st.seg === 'cancelled' && r.status_label === 'Cancelled'))
        .filter(r => YJ.hit(st.q, r.challan_no, r.customer_name, r.ship_to, r.broker_name, r.lr_no, r.order_no, r.transport_name));
      const counts = { all: data.rows.length, unbilled: data.rows.filter(r => r.status_label === 'Unbilled').length, billed: data.rows.filter(r => r.status_label === 'Billed').length, cancelled: data.rows.filter(r => r.status_label === 'Cancelled').length };
      el.innerHTML = YJ.kpis([
        { l: 'Challans today', v: k.today, s: 'dated today', c: 'c-blu' },
        { l: 'Unbilled Challans', v: k.unbilled, s: k.old_unbilled ? k.old_unbilled + ' older than ' + k.alert_days + ' days' : 'not yet invoiced', c: k.old_unbilled ? 'c-red' : 'c-org' },
        { l: 'Unbilled Mtr', v: mtrTxt(k.unbilled_mtr) + ' <em>mtr</em>', s: 'on unbilled challans', c: 'c-ind' },
        YJ.canMoney() ? { l: 'Unbilled Rs (अंदाज़न)', v: YJ.money(k.unbilled_amount), s: 'estimate: mtr × rate', c: 'c-grn' } : { l: 'Unbilled Rs', v: '—', s: 'not shown for your role', c: 'c-grn' }
      ], 'six') +
      `<div class="tool card">${YJ.search('q', st.q, 'Search challan, customer, ship-to, order, LR')}
         ${YJ.seg('seg', [['all', 'All', counts.all], ['unbilled', 'Unbilled', counts.unbilled], ['billed', 'Billed', counts.billed], ['cancelled', 'Cancelled', counts.cancelled]], st.seg)}
         <div class="acts"><button data-act="xls">Excel</button>${canW ? '<button class="b-ind" data-act="newch">+ New Challan</button>' : ''}</div></div>` +
      YJ.table('sch-tbl', [
        { k: 'no', l: 'Challan No', v: r => r.challan_no, r: r => `<span class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.challan_no)}</span>` },
        { k: 'date', l: 'Date', v: r => r.date, r: r => YJ.dmy(r.date) },
        { k: 'cust', l: 'Customer', v: r => r.customer_name || '', r: r => esc(r.customer_name) },
        { k: 'ship', l: 'Ship-to', v: r => r.ship_to || '', r: r => esc(r.ship_to || '—') },
        { k: 'broker', l: 'Broker', v: r => r.broker_name || '', r: r => esc(r.broker_name || '—') },
        { k: 'rolls', l: 'Rolls', n: 1, v: r => r.roll_count, r: r => r.roll_count },
        { k: 'mtr', l: 'Mtr', n: 1, v: r => r.mtr, r: r => mtrTxt(r.mtr) },
        { k: 'tr', l: 'Transport', v: r => r.transport_name || '', r: r => esc(r.transport_name || '—') },
        { k: 'lr', l: 'LR No', v: r => r.lr_no || '', r: r => esc(r.lr_no || '—') },
        { k: 'ord', l: 'Order No', v: r => r.order_no || '', r: r => esc(r.order_no || '—') },
        { k: 'amt', l: 'Amount (अंदाज़न)', n: 1, money: 1, v: r => r.amount, r: r => YJ.rs(r.amount) },
        { k: 'st', l: 'Status', v: r => r.status_label, r: r => YJ.status(r.status_label) },
        { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button></div>` }
      ], rows, { empty: data.rows.length ? 'No challans match the filter.' : 'No sale challans in this period. Use + New Challan to send goods out.', onRow: id => openChallanView(id), dense: true });
      if (data.kpi.old_unbilled) el.insertAdjacentHTML('beforeend', `<p class="note" style="margin-top:8px">${data.kpi.old_unbilled} unbilled challan(s) older than ${data.kpi.alert_days} days: make the invoice, or they stay on the Dashboard alert. Amounts are estimates (mtr × rate); the invoice sets the final figures.</p>`);
    });
  } });

  // new / edit challan popup: header left, roll picker right, items below
  async function openChallan(existing, pre) {
    const isEdit = !!(existing && existing.challan);
    const h = isEdit ? existing.challan : {};
    const money = YJ.canMoney();
    let items = isEdit ? existing.items.map(i => ({ roll_id: i.roll_id, roll_no: i.roll_no, quality_id: i.quality_id, colour_id: i.colour_id, design_id: i.design_id, mtr: i.mtr, rate: i.rate, cost: i.cost_rate, order_line_id: i.order_line_id })) : [];
    let pool = [], orderLines = [], warnKeep = [];
    let customer = isEdit ? h.customer_id : (pre.customer_id || '');
    let orderId = isEdit ? (h.order_id || '') : (pre.order_id || '');
    let sampleId = pre.sample_id || '', ready = false, prevCustomer = customer;
    const d = YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${isEdit ? 'Edit Challan ' + esc(h.challan_no) : '+ New Sale Challan'}</h2><p class="note">Scan or pick the finish rolls that leave the godown. Stock moves out of finish stock when you save.</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid">
        <div class="yjleft fgrid">
          <label>Challan No <input value="${esc(isEdit ? h.challan_no : 'Auto on save')}" readonly class="auto"></label>
          <label>Date ${dateField('date', isEdit ? h.date : YJ.today(), true)}</label>
          <label class="w2">Customer <span data-n="cust"></span></label>
          <label class="w2">Order Link <span data-n="order"></span></label>
          <label class="w2">Ship-to <input name="ship_to" value="${esc(isEdit ? h.ship_to || '' : '')}" maxlength="200"></label>
          <label>Transport <span>${YJ.partyPicker('transport_id', 'transport', isEdit ? h.transport_id : '', { placeholder: 'Search transport' })}</span></label>
          <label>LR No <input name="lr_no" value="${esc(isEdit ? h.lr_no || '' : '')}"></label>
          <label>Vehicle <input name="vehicle" value="${esc(isEdit ? h.vehicle || '' : '')}"></label>
          <label>Broker <span>${YJ.partyPicker('broker_id', 'broker', isEdit ? h.broker_id : '', { placeholder: 'Search broker' })}</span></label>
          <label>E-way Bill No <input name="eway_no" value="${esc(isEdit ? h.eway_no || '' : '')}" placeholder="EWB number (manual)"></label>
          <label class="w2">Remarks <textarea name="remarks" rows="2">${esc(isEdit ? h.remarks || '' : '')}</textarea></label>
        </div>
        <div class="yjright">
          <div class="card pad">
            <div class="head2" style="margin-bottom:6px"><h3 style="margin:0;font-size:15px">Roll picker</h3><span class="note" data-n="pcount"></span></div>
            <input class="search" type="search" placeholder="Scan roll no or barcode, Enter" data-n="scan" style="width:100%;margin-bottom:6px">
            <input class="search" type="search" placeholder="Search roll, quality, colour" data-n="psearch" style="width:100%;margin-bottom:6px">
            <div class="scroll yjtbl dense" style="max-height:30vh" data-n="picker"></div>
          </div>
        </div>
      </div>
      <div class="card pad" style="margin-top:8px">
        <div class="scroll yjtbl dense" style="max-height:26vh"><table><thead><tr><th>Roll No</th><th>Quality / Colour / Design</th><th class="n">Mtr</th><th class="n">${orderId ? 'Rate (order)' : 'Rate (Rs/mtr)'}</th>${money ? '<th class="n">Amount (अंदाज़न)</th>' : ''}<th></th></tr></thead><tbody data-n="items"></tbody></table></div>
        <div class="yjtotals" style="margin-top:6px"><span>Rolls <b data-o="rolls">0</b></span> <span>Mtr <b data-o="mtr">0.00</b></span>${money ? ' <span>Amount Rs <b data-o="amt">0.00</b></span>' : ''}</div>
      </div>
      <div data-n="warn"></div>
      <p class="yjerr" data-err></p>
      <div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">${isEdit ? 'Save Changes' : 'Save Challan'}</button></div>
    </div>`, { cls: 'big', actions: { save: (b, dd) => save(b, dd) }, onInput: dd => { if (ready) { readRates(dd); totals(dd); } } });

    // customer and order pickers
    function setPickers() {
      YJ.$('[data-n="cust"]', d).innerHTML = YJ.partyPicker('customer_id', 'customer', customer, { placeholder: 'Search customer', required: true });
      YJ.$('[data-n="order"]', d).innerHTML = `<select name="order_id" data-n="orderSel"><option value="">— no order (rate per roll)</option></select>`;
    }
    async function loadOrders() {
      const sel = YJ.$('[data-n="orderSel"]', d); if (!sel) return;
      if (!customer) { sel.innerHTML = '<option value="">Pick the customer first</option>'; return; }
      const r = await YJ.get('sales-orders', { customer_id: customer });
      const open = r.rows.filter(o => OPEN.includes(o.status));
      if (isEdit && h.order_id && !open.some(o => o.id === h.order_id)) { const cur = r.rows.find(o => o.id === h.order_id); if (cur) open.push(cur); }
      sel.innerHTML = '<option value="">— no order (rate per roll)</option>' + open.map(o => `<option value="${esc(o.id)}" ${o.id === orderId ? 'selected' : ''}>${esc(o.order_no)} · balance ${mtrTxt(o.balance_mtr)} mtr · ${esc(o.quality_names || '')}</option>`).join('');
      sel.value = orderId || '';
    }
    async function loadPool() {
      if (!customer && !sampleId) { pool = []; paint(d); return; }
      const q = { customer_id: customer || '' }; if (sampleId) q.sample_id = sampleId;
      pool = (await YJ.get('sale-challans/rolls', q)).rows; paint(d);
    }
    let orderBroker = '', autoBroker = '';
    async function loadOrderLines() {
      const ov = orderId ? await YJ.get('sales-orders/' + orderId) : null;
      orderLines = ov ? ov.lines : []; orderBroker = ov && ov.order.broker_id || '';
    }
    // the save uses the order's broker, else the customer's default broker (a switched-off one is not used):
    // the box shows that broker when the user has not typed one, so what is saved is what is on screen
    function fillBroker() {
      if (isEdit) return;
      const h = YJ.$('input[type=hidden][name=broker_id]', d);
      if (!h || (h.value && h.value !== autoBroker)) return;
      const want = orderBroker || (customer && (YJ.party(customer) || {}).broker_id) || '', bp = want ? YJ.party(want) : null;
      autoBroker = bp && bp.active && bp.is_broker ? want : '';  // YJI-01: only a live broker is filled in
      YJ.pickValue(d, 'broker_id', autoBroker);
    }
    setPickers();
    await loadOrders(); await loadOrderLines(); await loadPool();
    ready = true; fillBroker();

    d.addEventListener('change', async e => {
      if (e.target.name === 'customer_id') {
        const next = e.target.value;
        if (items.length && !await YJ.confirm('Changing the customer clears the rolls picked so far. Continue?', { ok: 'Clear rolls' })) { YJ.pickValue(d, 'customer_id', prevCustomer); return; }
        customer = next; prevCustomer = next; items = []; orderId = ''; orderLines = []; orderBroker = ''; await loadOrders(); await loadPool(); fillBroker(); paint(d); }
      if (e.target.name === 'order_id') { orderId = e.target.value; await loadOrderLines(); fillBroker();
        // rolls already picked take the order line's rate (or lose it when the order has no line for them)
        items = items.map(i => { const line = orderId ? orderLines.find(l => l.quality_id === i.quality_id && (!l.colour_id || l.colour_id === i.colour_id) && (!l.design_id || l.design_id === i.design_id)) : null;
          return { ...i, order_line_id: line ? line.id : null, rate: line ? line.rate : i.rate, not_in_order: !!orderId && !line }; });
        paint(d); }
    });
    d.addEventListener('input', e => {
      const t = e.target;
      if (t.dataset && t.dataset.n === 'psearch') paint(d);
      if (t.dataset && t.dataset.n === 'scan') {
        const v = t.value.trim().toLowerCase();
        if (!v) return;
        const r = pool.find(x => x.roll_no.toLowerCase() === v || String(x.barcode || '').toLowerCase() === v);
        if (!r) { YJ.dlgError(d, 'Roll "' + t.value.trim() + '" is not free for this customer (not in finish stock, or booked to someone else).'); return; }
        YJ.dlgError(d, ''); t.value = ''; addRoll(r);
      }
    });
    d.addEventListener('click', e => {
      const a = e.target.closest('[data-add]'); if (a) { const r = pool.find(x => x.id === a.dataset.add); if (r) addRoll(r); }
      const rm = e.target.closest('[data-rm]'); if (rm) { readRates(d); items.splice(+rm.dataset.rm, 1); paint(d); }
    });
    function addRoll(r) {
      if (items.some(i => i.roll_id === r.id)) { YJ.dlgError(d, 'Roll ' + r.roll_no + ' is already on this challan'); return; }
      const line = orderId ? orderLines.find(l => l.quality_id === r.quality_id && (!l.colour_id || l.colour_id === r.colour_id) && (!l.design_id || l.design_id === r.design_id)) : null;
      items.push({ roll_id: r.id, roll_no: r.roll_no, quality_id: r.quality_id, colour_id: r.colour_id, design_id: r.design_id, mtr: r.mtr, rate: line ? line.rate : (r.rate_hint || 0), cost: r.cost_rate, order_line_id: line ? line.id : null, not_in_order: !!orderId && !line });
      YJ.dlgError(d, ''); paint(d);
    }
    // a blank rate box keeps the rate the roll already has (a godown user does not see rates)
    function readRates(dd) { if (orderId) return; /* an order sets the rates: no rate boxes to read */ YJ.$$('tbody[data-n="items"] tr', dd).forEach((tr, i) => { const inp = tr.querySelector('[name=rate]'); if (inp && items[i] && String(inp.value).trim() !== '') items[i].rate = paiseIn(inp.value); }); }
    function paint(dd) {
      if (!YJ.$('[data-n="items"]', dd)) return;
      // picker list: free rolls and rolls booked to this customer, filtered by the search box
      const q = (YJ.$('[data-n="psearch"]', dd).value || '').trim().toLowerCase(), taken = new Set(items.map(i => i.roll_id));
      const pr = pool.filter(r => !taken.has(r.id) && (!q || [r.roll_no, r.barcode, r.quality_name, r.colour_name, r.design_no].join(' ').toLowerCase().includes(q)));
      YJ.$('[data-n="pcount"]', dd).textContent = pr.length + ' rolls available' + (pr.length > 300 ? ' · 300 shown: type roll no or quality to find the rest' : '');
      YJ.$('[data-n="picker"]', dd).innerHTML = pr.length ? `<table><thead><tr><th>Roll No</th><th>Quality / Colour / Design</th><th class="n">Mtr</th><th class="n">Age</th><th>Status</th><th></th></tr></thead><tbody>${pr.slice(0, 300).map(r => `<tr><td>${esc(r.roll_no)}</td><td>${esc(qcd(r.quality_name, r.colour_name, r.design_no))}</td><td class="n">${mtrTxt(r.mtr)}</td><td class="n">${r.age}</td><td>${YJ.status(r.status === 'booked' ? 'Booked' : r.status === 'sample' ? 'Sample' : 'Free')}</td><td><button data-add="${esc(r.id)}">Add</button></td></tr>`).join('')}</tbody></table>`
        : `<p class="c note" style="padding:14px">${customer || sampleId ? 'No roll free for this customer. Free rolls and rolls booked to this customer show here.' : 'Pick the customer first.'}</p>`;
      YJ.$('[data-n="items"]', dd).innerHTML = items.length ? items.map((i, n) => `<tr class="${i.not_in_order ? 'rt-red' : ''}"><td>${esc(i.roll_no)}</td><td>${esc(qcd(YJ.qualityName(i.quality_id), YJ.colourName(i.colour_id), YJ.designName(i.design_id)))}${i.not_in_order ? ' <span class="note" style="color:var(--red)">not on this order</span>' : ''}</td>
        <td class="n">${mtrTxt(i.mtr)}</td><td class="n">${orderId ? (i.order_line_id ? YJ.rate(i.rate) : '—') : `<input name="rate" value="${i.rate ? YJ.inVal(i.rate) : ''}" data-t="money" style="width:90px;text-align:right">`}</td>
        ${money ? `<td class="n" data-amti="${n}">${YJ.rs(C.amt(i.mtr, i.rate || 0))}</td>` : ''}<td><button type="button" data-rm="${n}">Remove</button></td></tr>`).join('')
        : `<tr><td colspan="${money ? 6 : 5}" class="c note">No roll picked yet. Scan a roll or press Add in the picker.</td></tr>`;
      totals(dd);
    }
    function totals(dd) {
      const rolls = items.length, mtr = items.reduce((s, i) => s + i.mtr, 0), amt = items.reduce((s, i) => s + C.amt(i.mtr, i.rate || 0), 0);
      YJ.$$('[data-amti]', dd).forEach(x => { const i = items[+x.dataset.amti]; if (i) x.textContent = YJ.rs(C.amt(i.mtr, i.rate || 0)); });
      YJ.$('[data-o="rolls"]', dd).textContent = rolls; YJ.$('[data-o="mtr"]', dd).textContent = C.plain2(mtr);
      if (YJ.$('[data-o="amt"]', dd)) YJ.$('[data-o="amt"]', dd).textContent = C.plain2(amt);
      YJ.$('[data-n="warn"]', dd).innerHTML = warnKeep.length ? warnKeep.map(w => `<p class="yjerr" style="margin:0">${esc(w)}</p>`).join('') : '';
    }

    async function save(b, dd) {
      readRates(dd);
      const f = YJ.formData(dd);
      if (!f.customer_id) throw new Error('Choose a customer');
      if (!items.length) throw new Error('Pick at least one roll');
      if (items.some(i => Number.isNaN(i.rate))) throw new Error('Rate must be a number, 0 or more');
      if (!orderId) { const bad = items.find(i => i.rate !== undefined && !i.rate); if (bad) throw new Error('Rate is needed for roll ' + bad.roll_no); }
      const body = { ...(isEdit ? { updated_at: h.updated_at } : {}), date: f.date, customer_id: f.customer_id, order_id: f.order_id || null, ship_to: f.ship_to || '', transport_id: f.transport_id || null, lr_no: f.lr_no || '', vehicle: f.vehicle || '', broker_id: f.broker_id || null, eway_no: f.eway_no || '', remarks: f.remarks || '',
        items: items.map(i => ({ roll_id: i.roll_id, ...(orderId ? { rate: 0 } : i.rate !== undefined ? { rate: i.rate } : {}) })), sample_id: sampleId || null };
      await YJ.busy(b, async () => {
        const r = isEdit ? await YJ.put('sale-challans/' + h.id, body) : await YJ.post('sale-challans', body);
        YJ.closeDialog();
        const no = isEdit ? h.challan_no : r.challan_no;
        YJ.toast('Saved ' + no);
        if (CH_CTX) CH_CTX.reload();
        if (ORD_CTX) ORD_CTX.reload();
        openChallanView(r.id || h.id, r.warnings || []);
      });
    }
    paint(d);
    return d;
  }

  // challan view: details, items, print / WhatsApp, invoice, edit, cancel
  async function openChallanView(id, warnings) {
    const x = await YJ.get('sale-challans/' + id);
    const h = x.challan, money = YJ.canMoney(), canW = YJ.canWrite(), open = !h.cancelled && h.status !== 'billed' && !h.invoice_id;
    const cust = YJ.party(h.customer_id) || {};
    const warn = (warnings || []).concat(h.eway_needed ? ['Challan above Rs ' + C.fmtRs(YJ.boot.settings.eway_limit) + ': E-way Bill No is needed before the goods leave.'] : []);
    const d = YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${esc(h.challan_no)} · ${esc(h.customer_name || '')}</h2><p class="note">Sale challan ${YJ.dmy(h.date)} · Ship-to ${esc(h.ship_to || '—')} · Order ${esc(h.order_no || '—')} · Broker ${esc(h.broker_name || '—')}</p></div><button data-close class="xs">Close</button></div>
      <div>${YJ.status(h.status_label)} <span class="note">Transport ${esc(h.transport_name || '—')} · LR ${esc(h.lr_no || '—')} · Vehicle ${esc(h.vehicle || '—')} · E-way ${esc(h.eway_no || '—')}</span></div>
      ${warn.map(w => `<p class="yjerr" style="margin:0">${esc(w)}</p>`).join('')}
      <div class="scroll yjtbl dense" style="max-height:44vh"><table><thead><tr><th>Roll No</th><th>Quality</th><th>Colour</th><th>Design</th><th class="n">Mtr</th>${money ? '<th class="n">Rate</th><th class="n">Amount</th><th class="n">Cost</th>' : ''}</tr></thead>
        <tbody>${x.items.map(i => `<tr><td>${esc(i.roll_no)}</td><td>${esc(i.quality_name || '')}</td><td>${esc(i.colour_name || '')}</td><td>${esc(i.design_no || '')}</td><td class="n">${mtrTxt(i.mtr)}</td>${money ? `<td class="n">${YJ.rate(i.rate)}</td><td class="n">${YJ.rs(C.amt(i.mtr, i.rate))}</td><td class="n">${YJ.rate(i.cost_rate)}</td>` : ''}</tr>`).join('')}</tbody>
        <tfoot><tr><td>${h.roll_count} rolls</td><td colspan="3"></td><td class="n">${mtrTxt(h.mtr)}</td>${money ? `<td></td><td class="n">${YJ.rs(h.amount)}</td><td></td>` : ''}</tr></tfoot></table></div>
      <p class="note">${money ? 'Amount is an estimate (mtr × rate); the sales invoice sets the final figure.' : ''}</p>
      <p class="yjerr" data-err></p>
      <div class="foot acts">
        <button data-close>Close</button>
        <button data-act="print">Print</button>
        ${cust.phone ? '<button data-act="wa">WhatsApp</button>' : ''}
        ${canW && open ? '<button data-act="cancelch" class="b-red">Cancel Challan</button><button data-act="editch">Edit</button>' : ''}
        ${YJ.has('invoice.new') && open && canW ? '<button class="b-grn" data-act="inv">Make Invoice</button>' : ''}
      </div></div>`, { cls: 'big', actions: {
        print: () => printChallan(x),
        wa: () => YJ.whatsapp(cust.phone, challanText(x)),
        editch: () => { YJ.closeDialog(); openChallan(x, {}); },
        inv: () => { YJ.closeDialog(); YJ.run('invoice.new', { challan_ids: [h.id] }); },
        cancelch: async () => { if (!await YJ.confirm('Cancel challan ' + h.challan_no + '? Its rolls go back to stock and the order gets the metres back.', { ok: 'Cancel challan', danger: true })) return; await YJ.post('sale-challans/' + h.id + '/cancel', {}); YJ.closeDialog(); YJ.toast('Challan cancelled'); if (CH_CTX) CH_CTX.reload(); if (ORD_CTX) ORD_CTX.reload(); }
      } });
    return d;
  }
  const challanText = x => `Sale challan ${x.challan.challan_no} dated ${YJ.dmy(x.challan.date)}: ${x.challan.roll_count} rolls, ${C.fmtMtr(x.challan.mtr)} mtr. ${YJ.boot.company && YJ.boot.company.name || ''}`;
  function printChallan(x) {
    const h = x.challan, cust = YJ.party(h.customer_id) || {};
    const html = `<div class="paper">${YJ.paperHead('Sale Challan')}
      <div class="pp-meta"><div><div class="pp-lbl">Customer</div><div class="pp-party">${esc(h.customer_name || '')}</div><div>${esc(h.customer_state || '')}${h.customer_gstin ? ' · GSTIN ' + esc(h.customer_gstin) : ''}</div>
        ${h.ship_to ? `<div><span class="pp-lbl">Ship-to</span> ${esc(h.ship_to)}</div>` : ''}</div>
        <div class="pp-right"><div><span class="pp-lbl">Challan No</span><b>${esc(h.challan_no)}</b></div><div><span class="pp-lbl">Date</span>${YJ.dmy(h.date)}</div><div><span class="pp-lbl">Order</span>${esc(h.order_no || '—')}</div><div><span class="pp-lbl">LR</span>${esc(h.lr_no || '—')}</div><div><span class="pp-lbl">Vehicle</span>${esc(h.vehicle || '—')}</div><div><span class="pp-lbl">E-way</span>${esc(h.eway_no || '—')}</div></div></div>
      <table class="pp-tbl"><thead><tr><th>Sr</th><th>Roll No</th><th>Quality</th><th>Colour</th><th>Design</th><th class="r">Mtr</th></tr></thead><tbody>
      ${x.items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.roll_no)}</td><td>${esc(i.quality_name || '')}</td><td>${esc(i.colour_name || '')}</td><td>${esc(i.design_no || '')}</td><td class="r">${mtrTxt(i.mtr)}</td></tr>`).join('')}
      </tbody><tfoot><tr class="pp-tot"><td colspan="2">${h.roll_count} rolls</td><td colspan="3"></td><td class="r">${mtrTxt(h.mtr)}</td></tr></tfoot></table>
      ${h.remarks ? `<p class="pp-nar">Remarks: ${esc(h.remarks)}</p>` : ''}
      <div class="pp-end"><div class="pp-terms">Goods received in good condition. Subject to Surat jurisdiction.</div><div class="pp-sign">For ${esc((YJ.boot.company || {}).name || 'YAMUNAJI CREATION')}<div class="pp-signline">Authorised signatory</div></div></div>
      ${YJ.paperFoot()}</div>`;
    YJ.paper(html, { title: 'Sale Challan ' + h.challan_no, wa: cust.phone ? { phone: cust.phone, text: challanText(x) } : null });
  }

  // other areas open these from their screens
  YJ.action('sales_order.view', a => openOrderView(a.id));
  YJ.action('sale_challan.new', a => openChallan(null, a || {}));
  YJ.action('sale_challan.view', a => openChallanView(a.id));
})();
