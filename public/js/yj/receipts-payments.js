/* YJ screens: receipts-payments
   Receipts, Payments, PDC / Cheque Register.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ, C = YJ.calc;
  const PAY_ROLES = ['weaver', 'mill', 'jobber', 'broker', 'transport', 'supplier'];
  const MODES = [['cash', 'Cash'], ['cheque', 'Cheque'], ['neft', 'NEFT'], ['rtgs', 'RTGS'], ['upi', 'UPI'], ['other', 'Other']];
  const MODE_TXT = Object.fromEntries(MODES);
  const RCPT_COLS = [['adj', 'Adjust'], ['disc', 'Discount'], ['rdiff', 'Rate Difference'], ['tds', 'TDS cut by customer']];
  const PAY_COLS = [['pay', 'Pay'], ['tds', 'TDS Deducted'], ['dn', 'Debit note adjust'], ['disc', 'Discount']];
  const CHQ_TXT = { in_hand: 'In hand', deposited: 'Deposited', cleared: 'Cleared', returned: 'Returned' };
  Object.assign(YJ.STATUS, { Posted: 'rt-grn', 'PDC in hand': 'rt-amb', Returned: 'rt-red', Cancelled: 'rt-mut', 'In hand': 'rt-amb', Deposited: 'rt-ch', Cleared: 'rt-grn' });
  const rs = p => YJ.rs(p || 0), dmy = d => (d ? YJ.dmy(d) : '—');
  const today = () => YJ.today();
  const vStatus = r => (r.status === 'pdc' ? 'PDC in hand' : r.status === 'returned' ? 'Returned' : r.status === 'cancelled' ? 'Cancelled' : 'Posted');
  const paise = v => { const n = C.toPaise(String(v == null ? '' : v).replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
  const bankList = () => (YJ.boot.banks || []).filter(b => b.active);
  const bankName = id => { const b = (YJ.boot.banks || []).find(x => x.ledger_id === id); return b ? b.bank_name : id === 'L_CASH' ? 'Cash' : ''; };
  const roleParties = vt => (YJ.boot.parties || []).filter(p => p.active && (vt === 'receipt' ? p.roles.includes('customer') : p.roles.some(r => PAY_ROLES.includes(r))));
  const cols = (vt) => (vt === 'receipt' ? RCPT_COLS : PAY_COLS);
  const KIND_OF = { adj: 'payment', pay: 'payment', tds: 'tds', dn: 'debit_note', disc: 'discount', rdiff: 'rate_diff' };

  function kpiHtml(list) { return YJ.kpis(list, 'six'); }

  /* ---------- the entry popup: new or edit, from the list, or from another area (receipt.new / payment.new) ---------- */
  async function openEntry(vt, pre) {
    const isRec = vt === 'receipt', id = pre.id || null, cs = cols(vt);
    let v = null, own = {}, viewBills = [];
    if (id) {
      const view = await YJ.get((isRec ? 'receipts/' : 'payments/') + id);
      v = view.voucher; viewBills = view.bills;
      for (const b of view.bills) { own[b.bill_id] = own[b.bill_id] || {}; own[b.bill_id][b.kind] = b.amount; }
    }
    const party = v ? v.party_id : pre.party_id || '';
    const bills = party ? (await YJ.get(isRec ? 'receipts/bills' : 'payments/bills', id ? { party_id: party, voucher_id: id } : { party_id: party })).rows : [];
    const dns = !isRec && party ? (await YJ.get('payments/debit-notes', { party_id: party, voucher_id: id || '' })).rows : [];
    const dnUsed = viewBills.find(b => b.kind === 'debit_note');   // the note this payment already adjusts (edit)
    // pending from the server already gives back this entry's own uses of each bill (when editing)
    const rows = bills.map(b => ({ ...b, pend: b.pending }));
    viewBills.forEach(x => {
      if (!rows.some(r => r.id === x.bill_id)) rows.push({ id: x.bill_id, doc_no: x.doc_no, doc_date: x.doc_date, due_date: x.due_date, amount: x.bill_amount, pend: Object.values(own[x.bill_id]).reduce((t, n) => t + n, 0), over_days: 0, interest: 0, broker_name: '' });
    });
    const bank0 = v ? (v.mode === 'cash' ? 'cash' : (bankList().find(b => b.ledger_id === v.bank_ledger_id) || {}).id || '') : (bankList()[0] || {}).id || 'cash';
    const money = p => (p ? C.fmtRs(p).replace(/,/g, '') : '');
    const head = isRec ? (id ? 'Edit Receipt' : 'New Receipt') : (id ? 'Edit Payment' : 'New Payment');
    const billRowHtml = (b) => {
      const o = own[b.id] || {}, pend = b.pend != null ? b.pend : b.pending;
      const vals = cs.map(([k], i) => (v ? (o[KIND_OF[k]] || 0) : (pre.bill_ids && pre.bill_ids.includes(b.id) && i === 0 ? pend : 0)));
      return `<tr data-bill="${esc(b.id)}" data-pend="${pend}" data-due="${esc(b.due_date || '')}">
        <td><b style="white-space:nowrap">${esc(b.doc_no)}</b><div class="note">${b.doc_date ? 'Dated ' + dmy(b.doc_date) : ''}${b.due_date ? ' · Due ' + dmy(b.due_date) : ''}${b.over_days > 0 ? ' · ' + b.over_days + ' days over' : ''}</div></td>
        <td class="n">${rs(pend)}</td>
        ${cs.map(([k], i) => `<td><input class="rtpan" style="width:96px" type="text" inputmode="decimal" data-a="${k}" value="${money(vals[i])}" aria-label="${esc(k)}"></td>`).join('')}
        <td class="n"><b data-bal>${rs(pend)}</b></td></tr>`;
    };
    const billRows = rows.map(billRowHtml).join('') || `<tr><td colspan="${3 + cs.length}" class="c note">${party ? 'No open bill for this party.' : 'Choose a party to see its open bills.'}</td></tr>`;
    const partyOpts = roleParties(vt).map(p => ({ id: p.id, name: p.name }));
    const left = `
      <div class="fgrid">
        ${v ? `<label>${isRec ? 'Receipt' : 'Payment'} No <input value="${esc(v.voucher_no)}" readonly class="auto"></label>` : `<label>${isRec ? 'Receipt' : 'Payment'} No <input value="Auto" readonly class="auto"></label>`}
        <label>Date <input type="date" name="date" value="${v ? v.date : pre.date || today()}" max="${today()}" data-r="date"></label>
        <label class="w2">Party <select name="party_id" data-rparty>${YJ.opts(partyOpts, party, null, 'Choose party')}</select></label>
        <label>Mode <select name="mode" data-r="mode">${MODES.map(([k, l]) => `<option value="${k}" ${(v ? v.mode : 'neft') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label data-bankwrap>Bank <select name="bank_id"><option value="">Cash in hand</option>${bankList().map(b => `<option value="${esc(b.id)}" ${b.id === bank0 ? 'selected' : ''}>${esc(b.bank_name)}</option>`).join('')}</select></label>
        <label>Amount (Rs) <input name="amount" data-t="money" type="text" inputmode="decimal" value="${money(v ? v.amount : 0)}" data-r="amount"></label>
        <label>Cheque / UTR No <input name="cheque_no" value="${esc(v ? v.cheque_no || '' : '')}"></label>
        <label data-chqdate>${isRec ? 'PDC date (blank if not a PDC)' : 'Cheque date (future = issued PDC)'} <input type="date" name="cheque_date" value="${v ? v.cheque_date || '' : ''}" data-r="chqdate"></label>
        ${isRec ? `<label>Drawee bank <input name="bank_name" value="${esc(v && v.cheque ? v.cheque.bank_name || '' : '')}"></label>` : ''}
        <label>TDS section <input name="tds_section" value="${esc(v ? v.tds_section || '' : '')}" placeholder="${isRec ? 'as per customer' : 'e.g. 194C'}"></label>
        ${!isRec ? `<label class="w2">Debit note <select name="debit_note_id"><option value="">None</option>${dns.map(d => `<option value="${esc(d.id)}" ${dnUsed && dnUsed.src_no === d.dn_no ? 'selected' : ''}>${esc(d.dn_no)} · left Rs ${rs(d.left)}</option>`).join('')}</select></label>` : ''}
        <label class="w2">Narration <input name="narration" value="${esc(v ? v.narration || '' : '')}"></label>
      </div>
      <p class="note" data-o="pdcnote"></p>`;
    const html = `<form class="dlg" onsubmit="return false">
      <div class="head2"><div><h2>${head}${party ? ' · ' + esc(YJ.partyName(party)) : ''}</h2><p class="note">${isRec ? 'Customer से पैसा आया — किस bill के सामने कितना, bill-to-bill काटो।' : 'Bill के सामने payment, TDS के साथ।'} Adjust amount cannot be more than the bill's pending amount.</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="yjgrid g2">
        <div class="yjleft"><div class="sec">${isRec ? 'Receipt' : 'Payment'}</div>${left}</div>
        <div class="yjright"><div class="card">
          <div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Bill-wise Adjustment</h3><div class="acts"><button type="button" class="xs" data-fact="auto">Auto adjust (oldest first)</button><button type="button" class="xs" data-fact="clear">Clear</button></div></div>
          <div class="scroll" style="max-height:44vh"><table><thead><tr><th>Bill No</th><th class="n">Pending</th>${cs.map(([, l]) => `<th class="n" style="white-space:normal">${l}</th>`).join('')}<th class="n">Balance</th></tr></thead><tbody data-rbills>${billRows}</tbody></table></div>
          <p class="note" data-o="warn" style="padding:8px 12px;margin:0"></p>
        </div></div>
      </div>
      <div class="foot">
        <div class="l yjtotals"><span>${isRec ? 'Receipt' : 'Payment'} Amount <b data-o="amt">0.00</b></span> <span>Adjusted to bills <b data-o="adj">0.00</b></span> ${cs.slice(1).map(([, l], i) => `<span>${esc(l)} <b data-o="x${i + 1}">0.00</b></span>`).join(' ')} <span>On Account <b data-o="onacc">0.00</b></span> <span>Balance on these bills <b data-o="bal">0.00</b></span></div>
        <button type="button" data-close>Cancel</button>
        <button type="button" class="b-grn" data-act="save">${id ? 'Save changes' : isRec ? 'Save Receipt' : 'Save Payment'}</button>
      </div></form>`;
    const keys = cs.map(([k]) => k);
    function recalc(d) {
      const o = s => d.querySelector(`[data-o="${s}"]`);
      const amount = paise(d.querySelector('[name="amount"]').value);
      const isCheque = d.querySelector('[name="mode"]').value === 'cheque';
      const chq = d.querySelector('[name="cheque_date"]').value, dt = d.querySelector('[name="date"]').value;
      const t = { adj: 0, x1: 0, x2: 0, x3: 0, bal: 0 };
      d.querySelectorAll('[data-rbills] tr[data-bill]').forEach(tr => {
        const pend = +tr.dataset.pend, vals = {};
        keys.forEach(k => { vals[k] = paise(tr.querySelector(`[data-a="${k}"]`).value); });
        const main = keys[0], deds = keys.slice(1);
        const sumD = deds.reduce((s, k) => s + vals[k], 0);
        if (vals[main] + sumD > pend) { const over = vals[main] + sumD - pend; vals[main] = Math.max(0, vals[main] - over); tr.querySelector(`[data-a="${main}"]`).value = C.plain2(vals[main]); tr.dataset.clamp = '1'; }
        const bal = pend - vals[main] - sumD;
        tr.querySelector('[data-bal]').textContent = rs(bal);
        t.adj += vals[main]; t.bal += bal;
        if (deds[0]) t.x1 += vals[deds[0]]; if (deds[1]) t.x2 += vals[deds[1]]; if (deds[2]) t.x3 += vals[deds[2]];
      });
      o('amt').textContent = rs(amount); o('adj').textContent = rs(t.adj);
      ['x1', 'x2', 'x3'].forEach(k => { if (o(k)) o(k).textContent = rs(t[k]); });
      const onacc = amount - t.adj;
      o('onacc').textContent = rs(Math.max(0, onacc)); o('bal').textContent = rs(t.bal);
      const w = o('warn');
      w.textContent = onacc < 0 ? `Bills ${isRec ? 'adjusted' : 'paid'} are more than the amount by Rs ${rs(-onacc)}.` : onacc > 0 && t.adj === 0 ? 'Bill not chosen: the amount stays On Account and the screen will remind you.' : '';
      w.style.color = onacc < 0 ? 'var(--red)' : '';
      const pn = d.querySelector('[data-o="pdcnote"]');
      pn.textContent = isRec && isCheque && chq && chq > dt ? `PDC dated ${dmy(chq)}: it is not posted to the bank until that date and shows in the PDC Register.` : '';
      d.querySelector('[data-bankwrap]').style.display = d.querySelector('[name="mode"]').value === 'cash' ? 'none' : '';
    }
    YJ.dialog(html, { cls: 'big', onInput: recalc,
      actions: {
        async save(btn, d) {
          await YJ.busy(btn, async () => {
            const f = YJ.formData(d), mode = f.mode, body = { date: f.date, party_id: f.party_id, mode, amount: f.amount || 0, cheque_no: f.cheque_no || '', narration: f.narration || '', tds_section: f.tds_section || '' };
            if (mode !== 'cash') body.bank_id = f.bank_id || '';
            if (mode === 'cheque' && f.cheque_date) body.cheque_date = f.cheque_date;
            if (isRec && f.bank_name) body.bank_name = f.bank_name;
            if (!isRec && f.debit_note_id) body.debit_note_id = f.debit_note_id;
            body.bills = [];
            d.querySelectorAll('[data-rbills] tr[data-bill]').forEach(tr => {
              const row = { bill_id: tr.dataset.bill };
              keys.forEach(k => { row[k] = paise(tr.querySelector(`[data-a="${k}"]`).value); });
              if (keys.some(k => row[k] > 0)) body.bills.push(row);
            });
            if (!body.party_id) throw new Error('Choose the party');
            const path = (isRec ? 'receipts' : 'payments') + (id ? '/' + id : '');
            const r = id ? await YJ.put(path, body) : await YJ.post(path, body);
            YJ.closeDialog(); YJ.toast((isRec ? 'Receipt ' : 'Payment ') + r.voucher_no + ' saved'); if (YJ.refresh) YJ.refresh();
          });
        }
      }, onClose: () => {} });
    const dlg = [...document.querySelectorAll('dialog.yjdlg[open]')].pop();
    if (dlg) {
      dlg.querySelector('[name="party_id"]').addEventListener('change', async e => { const dt = YJ.formData(dlg).date; YJ.closeDialog(); await openEntry(vt, { party_id: e.target.value, date: dt }); });
      dlg.querySelector('[data-fact="auto"]').addEventListener('click', () => autoAdjust(dlg, keys));
      dlg.querySelector('[data-fact="clear"]').addEventListener('click', () => { dlg.querySelectorAll('[data-rbills] input').forEach(i => { i.value = ''; }); recalc(dlg); });
      recalc(dlg);
    }
  }

  // oldest bill first: the main column takes the least of (pending - deductions) and what is left of the amount
  function autoAdjust(d, keys) {
    const amount = paise(d.querySelector('[name="amount"]').value);
    let left = amount;
    d.querySelectorAll('[data-rbills] tr[data-bill]').forEach(tr => {
      const pend = +tr.dataset.pend, main = tr.querySelector(`[data-a="${keys[0]}"]`);
      const deds = keys.slice(1).reduce((s, k) => s + paise(tr.querySelector(`[data-a="${k}"]`).value), 0);
      const take = Math.max(0, Math.min(pend - deds, left));
      main.value = take ? C.plain2(take) : '';
      left -= take;
    });
    d.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /* ---------- paper and view ---------- */
  function voucherPaper(d) {
    const isRec = d.voucher.vtype === 'receipt', v = d.voucher, p = d.party || {}, ch = d.cheque;
    const lines = d.bills.map(b => `<tr><td>${esc(b.doc_no)}</td><td>${dmy(b.doc_date)}</td><td>${dmy(b.due_date)}</td><td class="r">${C.plain2(b.bill_amount)}</td><td>${esc(({ payment: isRec ? 'Adjusted' : 'Paid', tds: 'TDS', discount: 'Discount', rate_diff: 'Rate diff', debit_note: 'Debit note' })[b.kind] || b.kind)}</td><td class="r">${C.plain2(b.amount)}</td></tr>`).join('');
    const title = isRec ? 'RECEIPT' : 'PAYMENT VOUCHER';
    const html = `<div class="paper">${YJ.paperHead(title)}
      <table class="pp-tbl" style="margin-top:6px"><tr><td><b>No.</b> ${esc(v.voucher_no)}</td><td><b>Date</b> ${dmy(v.date)}</td><td><b>Mode</b> ${esc(MODE_TXT[v.mode] || v.mode || '')}</td></tr>
        <tr><td><b>${isRec ? 'Received from' : 'Paid to'}</b> ${esc(p.name || '')}</td><td colspan="2"><b>Bank</b> ${esc(d.bank ? d.bank.bank_name : 'Cash')}</td></tr>
        <tr><td colspan="3">${p.address || p.city ? esc([p.address, p.city, p.pin].filter(Boolean).join(', ')) : ''}${p.gstin ? ' · GSTIN ' + esc(p.gstin) : ''}</td></tr>
        ${ch ? `<tr><td><b>Cheque / UTR</b> ${esc(ch.cheque_no || '')}</td><td><b>Cheque date</b> ${dmy(ch.cheque_date)}</td><td><b>Status</b> ${esc(CHQ_TXT[ch.status] || ch.status)}</td></tr>` : `<tr><td colspan="3"><b>UTR / ref</b> ${esc(v.cheque_no || '—')}</td></tr>`}</table>
      <table class="pp-tbl" style="margin-top:8px"><thead><tr><th>Bill No</th><th>Bill date</th><th>Due</th><th class="r">Bill amount</th><th>Settled as</th><th class="r">Amount</th></tr></thead><tbody>${lines || '<tr><td colspan="6" class="note">Not adjusted to any bill: on account</td></tr>'}</tbody></table>
      <table class="pp-tbl" style="margin-top:8px;width:60%;margin-left:auto"><tr><td>${isRec ? 'Receipt' : 'Payment'} amount</td><td class="r">${C.plain2(v.amount)}</td></tr>
        ${v.discount ? `<tr><td>Discount</td><td class="r">${C.plain2(v.discount)}</td></tr>` : ''}${v.rate_diff ? `<tr><td>Rate difference</td><td class="r">${C.plain2(v.rate_diff)}</td></tr>` : ''}${v.tds ? `<tr><td>TDS ${esc(v.tds_section || '')}</td><td class="r">${C.plain2(v.tds)}</td></tr>` : ''}
        <tr><td>On account</td><td class="r">${C.plain2(v.on_account || 0)}</td></tr></table>
      <div class="pp-words">Rupees ${esc(C.amountInWords(v.amount).replace(/^Rupees /, ''))}</div>
      ${v.narration ? `<div class="pp-nar">${esc(v.narration)}</div>` : ''}
      <div class="pp-sign"><span class="pp-signline">${isRec ? 'Received by' : 'Authorised signatory'}</span></div>
      ${YJ.paperFoot()}</div>`;
    return html;
  }

  async function printVoucher(vt, id) {
    const d = await YJ.get((vt === 'receipt' ? 'receipts/' : 'payments/') + id);
    const p = (YJ.boot.parties || []).find(x => x.id === d.voucher.party_id);
    const wa = p && p.phone ? { phone: p.phone, text: `${vt === 'receipt' ? 'Receipt' : 'Payment'} ${d.voucher.voucher_no} of Rs ${rs(d.voucher.amount)} dated ${dmy(d.voucher.date)} recorded. ${d.company && d.company.name ? d.company.name : ''}`.trim() } : null;
    YJ.paper(voucherPaper({ ...d, party: d.party }), { title: (vt === 'receipt' ? 'Receipt ' : 'Payment ') + d.voucher.voucher_no, wa: wa || undefined });
  }

  async function openView(vt, id) {
    const d = await YJ.get((vt === 'receipt' ? 'receipts/' : 'payments/') + id);
    const v = d.voucher, live = ['posted', 'pdc'].includes(v.status), isRec = vt === 'receipt';
    const bills = d.bills.map(b => `<tr><td>${esc(b.doc_no)}</td><td>${dmy(b.doc_date)}</td><td>${dmy(b.due_date)}</td><td class="n">${rs(b.bill_amount)}</td><td>${esc(b.kind)}</td><td class="n">${rs(b.amount)}</td></tr>`).join('') || '<tr><td colspan="6" class="c note">No bill adjusted: on account</td></tr>';
    const gl = d.gl.map(g => `<tr><td>${esc(g.ledger_name || '')}${g.party_name ? ' · ' + esc(g.party_name) : ''}</td><td>${esc(g.narration || '')}</td><td class="n">${g.dr ? rs(g.dr) : ''}</td><td class="n">${g.cr ? rs(g.cr) : ''}</td></tr>`).join('');
    const html = `<form class="dlg" onsubmit="return false"><div class="head2"><div><h2>${isRec ? 'Receipt' : 'Payment'} ${esc(v.voucher_no)} · ${esc(YJ.partyName(v.party_id))}</h2><p class="note">${dmy(v.date)} · ${esc(MODE_TXT[v.mode] || v.mode)} · ${esc(bankName(v.bank_ledger_id) || '')} · ${esc(YJ.status ? (vStatus(v)) : '')}</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="scroll"><table><thead><tr><th>Bill No</th><th>Bill date</th><th>Due</th><th class="n">Bill amount</th><th>Kind</th><th class="n">Amount</th></tr></thead><tbody>${bills}</tbody></table></div>
      <div class="sec">Ledger entry</div><div class="scroll"><table><thead><tr><th>Account</th><th>Narration</th><th class="n">Dr</th><th class="n">Cr</th></tr></thead><tbody>${gl || '<tr><td colspan="4" class="c note">No ledger entry (cancelled or returned)</td></tr>'}</tbody></table></div>
      <div class="foot acts"><span class="note">On account Rs ${rs(v.on_account)}</span><span class="sp"></span>
        <button type="button" data-act="print">Print</button>
        ${live && YJ.canWrite() && !v.bank_line_id ? `<button type="button" data-act="edit">Edit</button>${v.is_pdc || v.status === 'posted' ? '' : ''}<button type="button" data-act="cancel">Cancel entry</button>` : ''}
        ${v.cheque_id ? '' : ''}</div></form>`;
    YJ.dialog(html, { cls: 'big', actions: {
      print: () => printVoucher(vt, id),
      edit: () => { YJ.closeDialog(); openEntry(vt, { id }); },
      async cancel(btn, dd) { const r = await YJ.ask('Cancel ' + v.voucher_no, { label: 'Reason', required: true }); if (!r) return; await YJ.post((isRec ? 'receipts/' : 'payments/') + id + '/cancel', { reason: r }); YJ.closeDialog(); YJ.toast('Entry cancelled and reversed'); YJ.refresh && YJ.refresh(); } } });
  }

  /* ---------- cheque actions (shared by the list and the register) ---------- */
  function depositDlg(ch) {
    const html = `<form class="dlg" onsubmit="return false"><div class="head2"><div><h2>Deposit cheque ${esc(ch.cheque_no || '')}</h2><p class="note">Goes to the bank on the deposit date. The cheque date is ${dmy(ch.cheque_date)}.</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="fgrid"><label class="w2">Bank <select name="bank_id">${bankList().map(b => `<option value="${esc(b.id)}">${esc(b.bank_name)}</option>`).join('')}</select></label>
      <label>Deposit date <input type="date" name="date" value="${today()}" max="${today()}"></label></div>
      <p class="yjerr" data-err></p><div class="foot acts"><button type="button" data-close>Cancel</button><button type="button" class="b-grn" data-act="save">Deposit</button></div></form>`;
    YJ.dialog(html, { actions: { async save(btn, d) { await YJ.busy(btn, async () => { const f = YJ.formData(d); await YJ.post('cheques/' + ch.id + '/deposit', { date: f.date, bank_id: f.bank_id }); YJ.closeDialog(); YJ.toast('Cheque deposited'); YJ.refresh && YJ.refresh(); }); } } });
  }
  function returnDlg(ch) {
    const html = `<form class="dlg" onsubmit="return false"><div class="head2"><div><h2>Cheque return ${esc(ch.cheque_no || '')}</h2><p class="note">The receipt is reversed, the bills open again and the interest starts again. Bank charges are booked.</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="fgrid"><label>Return date <input type="date" name="return_date" value="${today()}" max="${today()}"></label>
      <label>Bank charges (Rs) <input name="bank_charges" data-t="money" value="0"></label>
      <label class="w2">Reason <input name="reason" placeholder="e.g. funds short"></label></div>
      <p class="yjerr" data-err></p><div class="foot acts"><button type="button" data-close>Cancel</button><button type="button" class="b-red" data-act="save">Record return</button></div></form>`;
    YJ.dialog(html, { actions: { async save(btn, d) { await YJ.busy(btn, async () => { const f = YJ.formData(d); await YJ.post('cheques/' + ch.id + '/return', { return_date: f.return_date, reason: f.reason, bank_charges: f.bank_charges || 0 }); YJ.closeDialog(); YJ.toast('Cheque return recorded'); YJ.refresh && YJ.refresh(); }); } } });
  }
  async function clearCh(ch) { if (!(await YJ.confirm('Mark cheque ' + (ch.cheque_no || '') + ' as cleared?', { ok: 'Mark cleared' }))) return; await YJ.post('cheques/' + ch.id + '/clear', { date: today() }); YJ.toast('Marked cleared'); YJ.refresh && YJ.refresh(); }

  /* ---------- Receipts ---------- */
  YJ.screen('finance/receipts', { title: 'Receipts', async render(el, ctx) {
    const data = await YJ.get('receipts', { from: ctx.period.from, to: ctx.period.to });
    const st = ctx.state; st.q = st.q || ''; st.f = st.f || 'all';
    const rowsOf = data.rows, k = data.kpi;
    ctx.actions({
      new: () => openEntry('receipt', {}), view: id => openView('receipt', id), edit: id => openEntry('receipt', { id }),
      print: id => printVoucher('receipt', id), wa: id => printVoucher('receipt', id),
      ret: (id, btn) => { const r = rowsOf.find(x => x.id === id); returnDlg({ id: r.cheque_id, cheque_no: r.cheque_no }); },
      adj: id => openAdjust('receipt', id), interest: (id, btn) => { const r = rowsOf.find(x => x.id === id); YJ.run('interest_note.new', { party_id: r.party_id, bill_ids: [] }); },
      xls: () => YJ.exportExcel('Receipts', ['Receipt No', 'Date', 'Party', 'Broker', 'Mode', 'Bank', 'Amount', 'Bills', 'Discount', 'TDS', 'Cheque / UTR', 'Status'], rowsOf.map(r => [r.voucher_no, r.date, r.party_name, r.broker_name || '', MODE_TXT[r.mode] || '', r.bank_name || '', r.amount / 100, r.bill_nos || '', r.discount / 100, r.tds / 100, r.cheque_no || '', vStatus(r)]))
    });
    ctx.draw(() => {
      const list = rowsOf.filter(r => st.f === 'all' || (st.f === 'pdc' && r.status === 'pdc') || (st.f === 'returned' && r.status === 'returned') || (st.f === 'onacc' && r.on_account > 0)
        ).filter(r => YJ.hit(st.q, r.voucher_no, r.party_name, r.broker_name, r.bill_nos, r.cheque_no, r.narration));
      const onAcc = rowsOf.filter(r => r.on_account > 0);
      el.innerHTML = kpiHtml([
        { l: 'Received today', v: YJ.money(k.today), s: 'receipts entered today', c: 'c-grn' },
        { l: 'Received this month', v: YJ.money(k.month), s: 'this month', c: 'c-ind' },
        { l: 'On Account', v: YJ.money(k.on_account), s: onAcc.length + ' not linked to a bill', c: 'c-blu', go: 'finance/receipts?f=onacc' },
        { l: 'PDC in hand', v: YJ.money(k.pdc_in_hand), s: (k.pdc_n || 0) + ' cheques', c: 'c-amb', go: 'finance/cheques' },
        { l: 'Cheque Return', v: YJ.money(k.returned), s: (k.returned_n || 0) + ' returned in period', c: 'c-red' }
      ]) + `<div class="tool card">${YJ.search('q', st.q, 'Search receipt, party, broker, bill, cheque')}
          ${YJ.seg('f', [['all', 'All', rowsOf.length], ['pdc', 'PDC in hand', rowsOf.filter(r => r.status === 'pdc').length], ['returned', 'Cheque returned', rowsOf.filter(r => r.status === 'returned').length], ['onacc', 'On account', onAcc.length]], st.f)}
          <div class="acts"><button data-act="xls">Excel</button>${YJ.canWrite() ? '<button class="b-ind" data-act="new">+ New Receipt</button>' : ''}</div></div>`
        + YJ.table('receipts', [
          { k: 'no', l: 'Receipt No', v: r => r.voucher_no, r: r => `<span class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.voucher_no)}</span>` },
          { k: 'date', l: 'Date', v: r => r.date, r: r => dmy(r.date) },
          { k: 'party', l: 'Party', v: r => r.party_name || '', r: r => esc(r.party_name || '') },
          { k: 'broker', l: 'Broker', v: r => r.broker_name || '', r: r => esc(r.broker_name || '—') },
          { k: 'mode', l: 'Mode', v: r => MODE_TXT[r.mode] || '', r: r => esc(MODE_TXT[r.mode] || r.mode || '') },
          { k: 'bank', l: 'Bank', v: r => r.bank_name || '', r: r => esc(r.bank_name || '—') },
          { k: 'amt', l: 'Amount', n: 1, money: 1, v: r => r.amount, r: r => rs(r.amount) },
          { k: 'bills', l: 'Bills adjusted', v: r => r.bill_nos || '', r: r => r.bill_nos ? `${esc(r.bill_nos)} <span class="note">(${r.bill_count})</span>` : `<span class="note">On account ${rs(r.on_account)}</span>` },
          { k: 'dt', l: 'Discount / TDS', n: 1, money: 1, v: r => r.discount + r.rate_diff + r.tds, r: r => rs(r.discount + r.rate_diff + r.tds) },
          { k: 'chq', l: 'Cheque / UTR', v: r => r.cheque_no || '', r: r => esc(r.cheque_no || '—') },
          { k: 'st', l: 'Status', v: r => vStatus(r), r: r => YJ.status(vStatus(r)) },
          { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button>${YJ.canWrite() && ['posted', 'pdc'].includes(r.status) && !r.bank_line_id ? `<button data-act="edit" data-id="${esc(r.id)}">Edit</button>` : ''}<button data-act="print" data-id="${esc(r.id)}">Print</button><button data-act="wa" data-id="${esc(r.id)}">WhatsApp</button>${r.cheque_id && ['in_hand', 'deposited'].includes(r.cheque_status) && YJ.canWrite() ? `<button data-act="ret" data-id="${esc(r.id)}">Cheque Return</button>` : ''}${r.status !== 'cancelled' ? `<button data-act="interest" data-id="${esc(r.id)}">Interest Debit Note</button>` : ''}</div>` }
        ], list, { onRow: id => openView('receipt', id), empty: 'No receipts in this period. Use + New Receipt to enter money received.' });
    });
  } });

  /* ---------- Payments ---------- */
  YJ.screen('finance/payments', { title: 'Payments', async render(el, ctx) {
    const data = await YJ.get('payments', { from: ctx.period.from, to: ctx.period.to });
    const st = ctx.state; st.q = st.q || ''; st.f = st.f || 'all';
    const rowsOf = data.rows, k = data.kpi;
    ctx.actions({
      new: () => openEntry('payment', {}), view: id => openView('payment', id), edit: id => openEntry('payment', { id }),
      print: id => printVoucher('payment', id), wa: id => printVoucher('payment', id), adj: id => openAdjust('payment', id),
      xls: () => YJ.exportExcel('Payments', ['Payment No', 'Date', 'Party', 'Role', 'Bills', 'Amount', 'TDS', 'Bank', 'Cheque / UTR', 'Status'], rowsOf.map(r => [r.voucher_no, r.date, r.party_name, r.role, r.bill_nos || '', r.amount / 100, r.tds / 100, r.bank_name || '', r.cheque_no || '', vStatus(r)]))
    });
    ctx.draw(() => {
      const list = rowsOf.filter(r => st.f === 'all' || (st.f === 'onacc' && r.on_account > 0)).filter(r => YJ.hit(st.q, r.voucher_no, r.party_name, r.role, r.bill_nos, r.cheque_no));
      const onAcc = rowsOf.filter(r => r.on_account > 0);
      el.innerHTML = kpiHtml([
        { l: 'Paid this month', v: YJ.money(k.month), s: 'payments this month', c: 'c-ind' },
        { l: 'Due this week', v: YJ.money(k.due_week), s: 'bills due in 7 days', c: 'c-amb' },
        { l: 'Overdue Payable', v: YJ.money(k.overdue), s: 'past due date', c: 'c-red' },
        { l: 'MSME near 45 days', v: YJ.money(k.msme_amt), s: (k.msme_n || 0) + ' bills', c: 'c-org' },
        { l: 'TDS to deposit', v: YJ.money(k.tds_to_deposit), s: 'not yet in a challan', c: 'c-grn' }
      ]) + `<div class="tool card">${YJ.search('q', st.q, 'Search payment, party, bill, cheque')}
          ${YJ.seg('f', [['all', 'All', rowsOf.length], ['onacc', 'On account', onAcc.length]], st.f)}
          <div class="acts"><button data-act="xls">Excel</button>${YJ.canWrite() ? '<button class="b-ind" data-act="new">+ New Payment</button>' : ''}</div></div>`
        + YJ.table('payments', [
          { k: 'no', l: 'Payment No', v: r => r.voucher_no, r: r => `<span class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.voucher_no)}</span>` },
          { k: 'date', l: 'Date', v: r => r.date, r: r => dmy(r.date) },
          { k: 'party', l: 'Party', v: r => r.party_name || '', r: r => esc(r.party_name || '') },
          { k: 'role', l: 'Role', v: r => r.role, r: r => esc(r.role || '') },
          { k: 'bills', l: 'Bills', v: r => r.bill_nos || '', r: r => r.bill_nos ? `${esc(r.bill_nos)} <span class="note">(${r.bill_count})</span>` : `<span class="note">On account ${rs(r.on_account)}</span>` },
          { k: 'amt', l: 'Amount', n: 1, money: 1, v: r => r.amount, r: r => rs(r.amount) },
          { k: 'tds', l: 'TDS', n: 1, money: 1, v: r => r.tds, r: r => rs(r.tds) },
          { k: 'bank', l: 'Bank', v: r => r.bank_name || '', r: r => esc(r.bank_name || '—') },
          { k: 'chq', l: 'Cheque / UTR', v: r => r.cheque_no || '', r: r => esc(r.cheque_no || '—') },
          { k: 'st', l: 'Status', v: r => vStatus(r), r: r => YJ.status(vStatus(r)) },
          { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button>${YJ.canWrite() && ['posted', 'pdc'].includes(r.status) && !r.bank_line_id ? `<button data-act="edit" data-id="${esc(r.id)}">Edit</button>` : ''}<button data-act="print" data-id="${esc(r.id)}">Print</button><button data-act="wa" data-id="${esc(r.id)}">WhatsApp</button></div>` }
        ], list, { onRow: id => openView('payment', id), empty: 'No payments in this period. Use + New Payment to pay a weaver, mill, jobber or broker.' });
    });
  } });

  /* ---------- PDC / Cheque Register ---------- */
  YJ.screen('finance/cheques', { title: 'PDC / Cheque Register', async render(el, ctx) {
    const st = ctx.state; st.dir = st.dir || 'received'; st.f = st.f || 'all'; st.q = st.q || '';
    const data = await YJ.get('cheques', { direction: st.dir });
    const rowsOf = data.rows, k = data.kpi;
    ctx.actions({
      dep: id => depositDlg(rowsOf.find(x => x.id === id)), clear: id => clearCh(rowsOf.find(x => x.id === id)), ret: id => returnDlg(rowsOf.find(x => x.id === id)),
      print: () => YJ.exportPdf('Cheque register', ['Party', 'Cheque No', 'Bank', 'Cheque date', 'Amount', 'Bills', 'Status'], rowsOf.map(r => [r.party_name, r.cheque_no, r.bank_name || r.deposit_bank || '', dmy(r.cheque_date), C.plain2(r.amount), r.bill_nos || '', CHQ_TXT[r.status] || r.status]), { landscape: true, sub: 'Sample register print' })
    });
    ctx.draw(() => {
      const list = rowsOf.filter(r => st.f === 'all' || r.status === st.f).filter(r => YJ.hit(st.q, r.party_name, r.cheque_no, r.bank_name, r.bill_nos));
      const recv = st.dir === 'received';
      el.innerHTML = kpiHtml([
        { l: recv ? 'PDC in hand' : 'Issued cheques pending', v: YJ.money(k.in_hand), s: k.in_hand_n + ' cheques', c: 'c-amb' },
        { l: 'Due today', v: YJ.money(k.due_today), s: k.due_today_n + ' cheques', c: 'c-blu' },
        { l: 'This week', v: YJ.money(k.due_week), s: k.due_week_n + ' cheques', c: 'c-ind' },
        { l: 'Returned', v: YJ.money(k.returned), s: k.returned_n + ' cheques', c: 'c-red' }
      ]) + `<div class="tool card">${YJ.search('q', st.q, 'Search party, cheque, bank, bill')}
          ${YJ.seg('dir', [['received', 'Received (PDC)'], ['issued', 'Issued']], st.dir)}
          ${YJ.seg('f', [['all', 'All', rowsOf.length], ['in_hand', 'In hand', rowsOf.filter(r => r.status === 'in_hand').length], ['deposited', 'Deposited', rowsOf.filter(r => r.status === 'deposited').length], ['cleared', 'Cleared', rowsOf.filter(r => r.status === 'cleared').length], ['returned', 'Returned', rowsOf.filter(r => r.status === 'returned').length]], st.f)}
          <div class="acts"><button data-act="print">Print list</button></div></div>`
        + YJ.table('cheques', [
          { k: 'party', l: 'Party', v: r => r.party_name || '', r: r => esc(r.party_name || '') },
          { k: 'no', l: 'Cheque No', v: r => r.cheque_no || '', r: r => `<span class="lnk" data-go="finance/receipts">${esc(r.cheque_no || '—')}</span>` },
          { k: 'bank', l: 'Bank', v: r => r.bank_name || r.deposit_bank || '', r: r => esc(r.bank_name || r.deposit_bank || '—') },
          { k: 'date', l: 'Cheque Date', v: r => r.cheque_date, r: r => dmy(r.cheque_date) },
          { k: 'amt', l: 'Amount', n: 1, money: 1, v: r => r.amount, r: r => rs(r.amount) },
          { k: 'bills', l: 'Bills', v: r => r.bill_nos || '', r: r => esc(r.bill_nos || '—') },
          { k: 'st', l: 'Status', v: r => CHQ_TXT[r.status] || r.status, r: r => YJ.status(CHQ_TXT[r.status] || r.status) },
          { k: 'a', l: '', x: false, r: r => `<div class="acts">${recv && r.status === 'in_hand' && YJ.canWrite() ? `<button class="b-ind" data-act="dep" data-id="${esc(r.id)}">Deposit</button>` : ''}${r.status === 'deposited' || (!recv && r.status === 'in_hand') ? (YJ.canWrite() ? `<button data-act="clear" data-id="${esc(r.id)}">Mark Cleared</button>` : '') : ''}${['in_hand', 'deposited', 'cleared'].includes(r.status) && YJ.canWrite() ? `<button data-act="ret" data-id="${esc(r.id)}">Cheque Return</button>` : ''}</div>` }
        ], list, { empty: recv ? 'No PDC or cheques received. A cheque entered in Receipts shows here.' : 'No issued cheques. A cheque entered in Payments shows here.' });
    });
  } });

  /* ---------- adjust a part that is on account (from the list) ---------- */
  async function openAdjust(vt, id) {
    const view = await YJ.get((vt === 'receipt' ? 'receipts/' : 'payments/') + id);
    const v = view.voucher, bills = (await YJ.get(vt === 'receipt' ? 'receipts/bills' : 'payments/bills', { party_id: v.party_id })).rows;
    const rows = bills.map(b => `<tr data-bill="${esc(b.id)}" data-pend="${b.pending}"><td><b>${esc(b.doc_no)}</b><div class="note">Due ${dmy(b.due_date)}</div></td><td class="n">${rs(b.pending)}</td><td><input type="text" data-a="amt" value="" style="width:110px" inputmode="decimal"></td></tr>`).join('') || '<tr><td colspan="3" class="c note">No open bill for this party.</td></tr>';
    const html = `<form class="dlg" onsubmit="return false"><div class="head2"><div><h2>Adjust On Account to bill · ${esc(YJ.partyName(v.party_id))}</h2><p class="note">On account now: Rs ${rs(v.on_account)}. Enter the part to adjust against each bill.</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="scroll"><table><thead><tr><th>Bill No</th><th class="n">Pending</th><th>Adjust</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="yjerr" data-err></p><div class="foot acts"><button type="button" data-close>Cancel</button><button type="button" class="b-grn" data-act="save">Adjust</button></div></form>`;
    YJ.dialog(html, { cls: 'big', actions: { async save(btn, d) { await YJ.busy(btn, async () => {
      const list = [...d.querySelectorAll('tr[data-bill]')].map(tr => ({ bill_id: tr.dataset.bill, amount: C.toPaise(tr.querySelector('input').value.replace(/,/g, '')) })).filter(x => x.amount > 0);
      if (!list.length) throw new Error('Enter the amount against at least one bill');
      await YJ.post((vt === 'receipt' ? 'receipts/' : 'payments/') + id + '/adjust', { bills: list });
      YJ.closeDialog(); YJ.toast('Adjusted to bill'); YJ.refresh && YJ.refresh();
    }); } } });
  }

  // cross-area popups
  YJ.action('receipt.new', a => openEntry('receipt', { party_id: a.party_id, bill_ids: a.bill_ids || [] }));
  YJ.action('payment.new', a => openEntry('payment', { party_id: a.party_id, bill_ids: a.bill_ids || [] }));
  YJ.action('receipt.view', a => openView('receipt', a.id));
  YJ.action('payment.view', a => openView('payment', a.id));
})();
