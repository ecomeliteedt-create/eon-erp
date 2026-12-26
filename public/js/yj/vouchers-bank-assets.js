/* YJ screens: vouchers-bank-assets
   Journal / Contra / Expense (finance/vouchers), Bank Import (finance/bank), Fixed Assets (finance/assets).
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc, C } = { esc: YJ.esc, C: YJ.calc };
  const MODES = [['cash', 'Cash'], ['cheque', 'Cheque'], ['neft', 'NEFT'], ['rtgs', 'RTGS'], ['upi', 'UPI'], ['other', 'Other']];
  const VT = { journal: 'Journal', contra: 'Contra', expense: 'Expense', depreciation: 'Depreciation' };
  const GST_CHOICES = [0, 500, 1800, 1200, 1400];

  YJ.STATUS = YJ.STATUS || {};
  Object.assign(YJ.STATUS, { New: 'rt-amb', Ignored: 'rt-mut', Posted: 'rt-grn', Cleared: 'rt-grn', Journal: 'rt-ch', Contra: 'rt-blu', Expense: 'rt-amb', Sold: 'rt-grn', Scrapped: 'rt-red', Active: 'rt-grn' });

  YJ.css('vouchers-bank-assets', `
    .yjva-line select,.yjva-line input{width:100%;min-width:90px}
    .yjva-line td:first-child select{min-width:190px}
    .yjva-tot{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px;color:var(--mute);margin-top:8px}
    .yjva-tot b{color:var(--ink);font-variant-numeric:tabular-nums}
    .yjva-tot .bad{color:var(--red)}
    .yjva-prev{border:1px solid var(--line);border-radius:10px;padding:10px 12px;font-size:13px;display:grid;gap:4px;background:var(--soft)}
    .yjva-prev b{font-variant-numeric:tabular-nums}
    .yjva-warn{color:#8a5a00;font-size:13px;font-weight:600}
    .yjba-sel{width:34px;text-align:center}
    .yjba-sel input{width:18px;height:18px}
    .yjba-pick select{width:100%;min-width:150px;max-width:260px}
    .yjba-rec{margin-top:12px}
    .yjva-tool .acts,.yjba-tool .acts,.yjfa-tool .acts{flex-wrap:wrap}
    .yjnw{white-space:nowrap}
    @media (max-width:700px){.yjba-pick select{min-width:120px}}
    @media (max-width:600px){ /* journal lines as small cards: debit and credit stay on the screen */
      .yjjv thead{display:none} .yjjv,.yjjv tbody{display:block;width:100%}
      .yjjv tr{display:grid;grid-template-columns:1fr 1fr auto;gap:6px;padding:8px 0;border-bottom:1px solid var(--line,#e5e7eb)}
      .yjjv td{display:block;border:0;padding:0;min-width:0} .yjjv td:nth-child(1),.yjjv td:nth-child(2){grid-column:1/-1}
      .yjjv select,.yjjv input{width:100%!important;min-width:0!important} }
  `);

  const ledgers = () => (YJ.boot.ledgers || []).filter(l => l.active);
  const cashBank = () => ledgers().filter(l => l.kind === 'bank' || l.kind === 'cash');
  const expLedgers = () => ledgers().filter(l => !['bank', 'cash', 'debtors', 'creditors'].includes(l.kind) && !['L_SALES', 'L_DEBTORS', 'L_CREDITORS', 'L_CASH', 'L_BANK'].includes(l.id));
  const ledgerOpts = (list, sel, blank) => YJ.opts(list, sel, l => l.name, blank === undefined ? 'Choose ledger' : blank);
  const partyOpts = (sel) => YJ.opts((YJ.boot.parties || []).filter(p => p.active || p.id === sel), sel, p => p.name, '—');
  const today = () => YJ.today();
  const fmtAmt = p => YJ.rs(p);
  const money = (p) => YJ.canMoney() ? YJ.rs(p) : '';
  const rowsBtn = (id, label, cls) => `<button class="${cls || ''}" data-act="${id}">${esc(label)}</button>`;
  const err = (msg) => { const x = new Error(msg); return x; };

  /* ================= Journal / Contra / Expense ================= */
  function lineRow(l) {
    return `<tr class="yjva-line"><td><select name="ledger_id">${ledgerOpts(ledgers(), l && l.ledger_id, 'Choose ledger')}</select></td>
      <td><select name="party_id">${partyOpts(l && l.party_id)}</select></td>
      <td class="n"><input name="dr" data-t="money" inputmode="decimal" placeholder="Debit" aria-label="Debit" value="${l && l.dr ? YJ.inVal(l.dr) : ''}" style="text-align:right"></td>
      <td class="n"><input name="cr" data-t="money" inputmode="decimal" placeholder="Credit" aria-label="Credit" value="${l && l.cr ? YJ.inVal(l.cr) : ''}" style="text-align:right"></td>
      <td><button type="button" data-act="rowdel" title="Remove line">×</button></td></tr>`;
  }
  function journalTotals(d) {
    const tb = YJ.$('[data-rows]', d); if (!tb) return;
    let dr = 0, cr = 0, bad = '';
    try { for (const r of YJ.rowsData(tb)) { dr += r.dr || 0; cr += r.cr || 0; } } catch (e) { bad = e.message; }
    const diff = dr - cr, t = YJ.$('[data-tot]', d);
    if (t) t.innerHTML = `<span>Debit <b>${YJ.rs(dr)}</b></span><span>Credit <b>${YJ.rs(cr)}</b></span><span class="${diff ? 'bad' : ''}">Difference <b>${YJ.rs(Math.abs(diff))}${diff ? (diff > 0 ? ' Dr more' : ' Cr more') : ' · balanced'}</b></span>${bad ? `<span class="bad">${esc(bad)}</span>` : ''}`;
  }
  function openJournal(ctx, v) {
    const isEdit = !!(v && v.id && !v.copy), lines = (v && v.lines) || [{}, {}];
    YJ.dialog(`<div class="dlg"><div class="head2"><h2>${isEdit ? 'Edit Journal Voucher' : 'New Journal Voucher'}</h2></div>
      <div class="yjgrid"><div class="yjleft">
        ${YJ.field('Date', `<input name="date" type="date" value="${esc((v && v.date) || today())}">`)}
        ${YJ.field('Narration', `<input name="narration" value="${esc((v && v.narration) || '')}" maxlength="300">`)}
        <p class="note">Debit must equal credit. Use one line per ledger. Party is optional (for a party account).</p>
      </div><div class="yjright"><div class="scroll" style="max-height:46vh"><table class="yjgridtbl yjjv"><thead><tr><th>Ledger</th><th>Party</th><th class="n">Debit</th><th class="n">Credit</th><th></th></tr></thead>
        <tbody data-rows>${lines.map(lineRow).join('')}</tbody></table></div>
        <div class="acts" style="margin-top:6px"><button type="button" data-act="addrow">+ Line</button></div>
        <div class="yjva-tot" data-tot></div></div></div>
      <p class="yjerr" data-err></p><div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">${isEdit ? 'Save changes' : 'Save Journal'}</button></div></div>`,
      { cls: 'big', onInput: journalTotals, actions: {
        addrow: (b, d) => { YJ.$('[data-rows]', d).insertAdjacentHTML('beforeend', lineRow({})); journalTotals(d); },
        rowdel: (b, d) => { b.closest('tr').remove(); journalTotals(d); },
        save: (b, d) => YJ.busy(b, async () => {
          const f = YJ.formData(d), rows = YJ.rowsData(YJ.$('[data-rows]', d));
          const body = { date: f.date, narration: f.narration, lines: rows.map(r => ({ ledger_id: r.ledger_id, party_id: r.party_id, dr: r.dr || 0, cr: r.cr || 0, narration: null })) };
          const r = isEdit ? await YJ.put('vouchers/' + v.id, body) : await YJ.post('vouchers/journal', body);
          saved(ctx, r, 'Journal ' + (r.voucher_no || ''));
        }) } });
    journalTotals(YJ.dialogLast());
  }
  YJ.dialogLast = () => { const all = YJ.$$('dialog.yjdlg[open]'); return all[all.length - 1]; };
  function saved(ctx, r, msg) {
    YJ.closeDialog(); YJ.toast('Saved ' + msg.replace(/\s+$/, ''));
    if (r && r.warnings && r.warnings.length) setTimeout(() => YJ.toast(r.warnings.join('. ')), 3400);
    ctx.reload();
  }
  function openContra(ctx, v) {
    const isEdit = !!(v && v.id && !v.copy), ban = cashBank();
    YJ.dialog(`<div class="dlg"><div class="head2"><h2>${isEdit ? 'Edit Contra' : 'New Contra'}</h2></div>
      <div class="yjgrid"><div class="yjleft">
        <div class="fgrid w2">
          ${YJ.field('Date', `<input name="date" type="date" value="${esc((v && v.date) || today())}">`)}
          ${YJ.field('Amount (Rs)', `<input name="amount" data-t="money" inputmode="decimal" value="${v && v.amount ? YJ.inVal(v.amount) : ''}">`)}
          ${YJ.field('From (Bank / Cash)', `<select name="from_ledger_id">${ledgerOpts(ban, v && v.bank_ledger_id, 'Choose account')}</select>`)}
          ${YJ.field('To (Bank / Cash)', `<select name="to_ledger_id">${ledgerOpts(ban, v && v.to_ledger_id, 'Choose account')}</select>`)}
          ${YJ.field('Mode', `<select name="mode">${MODES.map(([k, l]) => `<option value="${k}" ${v && v.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
          ${YJ.field('Cheque / UTR No', `<input name="cheque_no" value="${esc((v && v.cheque_no) || '')}" maxlength="60">`)}
        </div>
        <div class="fgrid">${YJ.field('Narration', `<input name="narration" value="${esc((v && v.narration) || '')}" maxlength="300">`)}</div>
        <p class="note">Cash moved from one account to the other. Both must be a Bank or a Cash account.</p>
      </div></div>
      <p class="yjerr" data-err></p><div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">${isEdit ? 'Save changes' : 'Save Contra'}</button></div></div>`,
      { actions: { save: (b, d) => YJ.busy(b, async () => {
        const f = YJ.formData(d);
        const body = { date: f.date, amount: f.amount, from_ledger_id: f.from_ledger_id, to_ledger_id: f.to_ledger_id, mode: f.mode, cheque_no: f.cheque_no, narration: f.narration };
        const r = isEdit ? await YJ.put('vouchers/' + v.id, body) : await YJ.post('vouchers/contra', body);
        saved(ctx, r, 'Contra ' + (r.voucher_no || ''));
      }) } });
  }
  // expense: taxable + GST (state from company and party), TDS when a section is given, paid now or on credit to the party
  function expensePreview(d) {
    const p = YJ.formData(d), co = YJ.boot.company || {}, sel = YJ.$('[name=party_id]', d), pid = sel && sel.value;
    const party = pid ? (YJ.boot.parties || []).find(x => x.id === pid) : null;
    const taxable = typeof p.taxable === 'number' ? p.taxable : 0, bp = typeof p.gst_bp === 'number' ? p.gst_bp : 0;
    const to = party ? (party.state_code || co.state_code) : co.state_code;
    const s = taxable ? C.gstSplit({ taxable, gstBp: bp, fromState: co.state_code || '24', toState: to || co.state_code || '24' }) : { cgst: 0, sgst: 0, igst: 0, tax: 0, inter: false };
    const box = YJ.$('[data-prev]', d);
    if (box) box.innerHTML = `<div>Taxable <b>${YJ.rs(taxable)}</b></div>${s.inter ? `<div>IGST <b>${YJ.rs(s.igst)}</b></div>` : `<div>CGST <b>${YJ.rs(s.cgst)}</b> · SGST <b>${YJ.rs(s.sgst)}</b></div>`}
      <div>Total <b>${YJ.rs(taxable + s.tax)}</b></div><div class="note">TDS is worked out when you save, from the party and section. Paid or payable is shown in the Ledger.</div>`;
    const paidSel = YJ.$('[name=paid]', d), paidBox = YJ.$('[data-paidbox]', d);
    if (paidBox) paidBox.hidden = !!paidSel && paidSel.value === 'credit';
  }
  function openExpense(ctx, v) {
    const isEdit = !!(v && v.id && !v.copy), ban = cashBank();
    const gbp = v && v.taxable ? Math.round(((v.cgst || 0) + (v.sgst || 0) + (v.igst || 0)) * 10000 / v.taxable) : 500;
    const paidNow = !v || !!v.bank_ledger_id;
    YJ.dialog(`<div class="dlg"><div class="head2"><h2>${isEdit ? 'Edit Expense' : 'New Expense'}</h2></div>
      <div class="yjgrid"><div class="yjleft">
        <div class="fgrid w2">
          ${YJ.field('Date', `<input name="date" type="date" value="${esc((v && v.date) || today())}">`)}
          ${YJ.field('Expense ledger', `<select name="expense_ledger_id">${ledgerOpts(expLedgers(), v && v.to_ledger_id, 'Choose ledger')}</select>`)}
          <label>Party (optional)<span data-partyhost>${YJ.partyPicker('party_id', '', v && v.party_id, { placeholder: 'Party (optional)' })}</span></label>
          ${YJ.field('Bill no', `<input name="bill_no" value="${esc((v && v.bill_no) || '')}" maxlength="60">`)}
          ${YJ.field('Amount before GST (Rs)', `<input name="taxable" data-t="money" inputmode="decimal" value="${v && v.taxable ? YJ.inVal(v.taxable) : ''}">`)}
          ${YJ.field('GST %', `<input name="gst_bp" data-t="pct" inputmode="decimal" value="${YJ.inVal(gbp)}">`)}
          ${YJ.field('Paid or on credit', `<select name="paid"><option value="paid">Paid now</option><option value="credit" ${!paidNow ? 'selected' : ''}>On credit (party bill)</option></select>`)}
          <div data-paidbox${paidNow ? '' : ' hidden'}>${YJ.field('Paid from (Bank / Cash)', `<select name="paid_ledger_id">${ledgerOpts(ban, v && v.bank_ledger_id, 'Choose account')}</select>`)}</div>
          ${YJ.field('TDS section (optional)', `<input name="tds_section" value="${esc((v && v.tds_section) || '')}" placeholder="e.g. 194C" maxlength="20">`)}
          ${YJ.field('Add cost to lot / challan', `<select name="cost_ref_type"><option value="">No</option><option value="grey_lot">Grey lot</option><option value="mill_challan">Mill challan</option><option value="job_challan">Job challan</option></select>`)}
          ${YJ.field('Which lot / challan', `<select name="cost_ref_id"><option value="">—</option></select>`)}
        </div>
        <div class="fgrid">${YJ.field('Narration', `<input name="narration" value="${esc((v && v.narration) || '')}" maxlength="300">`)}</div>
        <div class="yjva-prev" data-prev style="margin-top:8px"></div>
      </div></div>
      <p class="yjerr" data-err></p><div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">${isEdit ? 'Save changes' : 'Save Expense'}</button></div></div>`,
      { onInput: expensePreview, actions: { save: (b, d) => YJ.busy(b, async () => {
        const f = YJ.formData(d);
        const body = { date: f.date, expense_ledger_id: f.expense_ledger_id, party_id: f.party_id, bill_no: f.bill_no, taxable: f.taxable, gst_bp: f.gst_bp,
          paid: f.paid, paid_ledger_id: f.paid_ledger_id, tds_section: f.tds_section, cost_ref_type: f.cost_ref_type, cost_ref_id: f.cost_ref_id, narration: f.narration };
        const r = isEdit ? await YJ.put('vouchers/' + v.id, body) : await YJ.post('vouchers/expense', body);
        saved(ctx, r, 'Expense ' + (r.voucher_no || ''));
      }) } });
    const dlg = YJ.dialogLast();
    // cost reference list (lots and challans of this company)
    YJ.get('vouchers/cost-refs').then(cr => {
      const typeSel = YJ.$('[name=cost_ref_type]', dlg), idSel = YJ.$('[name=cost_ref_id]', dlg);
      if (!typeSel || !idSel) return;
      const fill = () => { const list = { grey_lot: cr.lots, mill_challan: cr.mill_challans, job_challan: cr.job_challans }[typeSel.value] || [];
        idSel.innerHTML = '<option value="">—</option>' + list.map(x => `<option value="${esc(x.id)}">${esc(x.label)} · ${esc(YJ.dmy(x.date))}</option>`).join(''); };
      typeSel.addEventListener('change', fill); fill();
      if (isEdit && v.cost_ref_id) idSel.value = v.cost_ref_id;
    }).catch(() => {});
    if (isEdit && v.cost_ref_type) { const ts = YJ.$('[name=cost_ref_type]', dlg); if (ts) ts.value = v.cost_ref_type; }
    expensePreview(dlg);
    const ps = YJ.$('[name=party_id]', dlg); if (ps) ps.addEventListener('change', () => expensePreview(dlg));
  }
  // one popup of a voucher: lines, print, edit, copy, cancel
  async function openView(ctx, id) {
    const r = await YJ.get('vouchers/' + id), v = r.voucher, can = YJ.canWrite();
    const cancelled = v.status === 'cancelled';
    const extra = `${can && v.editable ? '<button data-act="edit">Edit</button>' : ''}${can && !cancelled ? '<button data-act="copy">Copy</button>' : ''}${can && v.editable && !cancelled ? '<button class="b-red" data-act="cancelv">Cancel voucher</button>' : ''}`;
    const body = `<div class="paper">${YJ.paperHead(VT[v.vtype] + ' Voucher')}
      <div class="pp-meta"><div><div class="pp-lbl">Voucher No</div><div class="pp-party">${esc(v.voucher_no)}</div></div>
      <div class="pp-right"><span class="pp-lbl">Date</span>${YJ.dmy(v.date)}</div></div>
      <table class="pp-tbl"><thead><tr><th>Ledger</th><th>Party</th><th class="r">Debit</th><th class="r">Credit</th></tr></thead><tbody>${r.lines.map(l => `<tr><td>${esc(l.ledger_name || '')}</td><td>${esc(l.party_name || '')}</td><td class="r">${l.dr ? C.fmtRs(l.dr) : ''}</td><td class="r">${l.cr ? C.fmtRs(l.cr) : ''}</td></tr>`).join('')}</tbody></table>
      ${v.narration ? `<p style="margin-top:8px">Narration: ${esc(v.narration)}</p>` : ''}
      ${v.cheque_no ? `<p>Cheque / UTR: ${esc(v.cheque_no)}</p>` : ''}
      ${v.bill_no ? `<p>Bill no: ${esc(v.bill_no)}</p>` : ''}
      <p>Amount in words: ${esc(C.amountInWords(v.amount || 0))}</p>
      ${cancelled ? '<p><b>CANCELLED</b></p>' : ''}${YJ.paperFoot()}</div>`;
    YJ.paper(body, { title: VT[v.vtype] + ' Voucher ' + v.voucher_no, extra,
      actions: {
        edit: () => { YJ.closeDialog(); openFor(ctx, v.vtype, { ...v, lines: r.lines.map(l => ({ ledger_id: l.ledger_id, party_id: l.party_id, dr: l.dr, cr: l.cr })) }); },
        copy: () => { YJ.closeDialog(); openFor(ctx, v.vtype, { ...v, id: null, copy: 1, date: today(), lines: r.lines.map(l => ({ ledger_id: l.ledger_id, party_id: l.party_id, dr: l.dr, cr: l.cr })) }); },
        cancelv: async () => { const ok = await YJ.confirm('Cancel voucher ' + v.voucher_no + '? Its ledger lines are removed and the document is kept as cancelled.', { ok: 'Cancel voucher', danger: true }); if (!ok) return; await YJ.post('vouchers/' + v.id + '/cancel', {}); YJ.closeDialog(); YJ.toast('Voucher cancelled'); ctx.reload(); }
      } });
  }
  function openFor(ctx, vtype, v) {
    if (vtype === 'contra') return openContra(ctx, v);
    if (vtype === 'expense') return openExpense(ctx, v);
    return openJournal(ctx, v);
  }
  YJ.action('journal.view', ({ id }) => openView(window.__yjVoucherCtx || { reload() { YJ.refresh && YJ.refresh(); } }, id));
  YJ.action('contra.view', ({ id }) => openView(window.__yjVoucherCtx || { reload() { YJ.refresh && YJ.refresh(); } }, id));
  YJ.action('expense.view', ({ id }) => openView(window.__yjVoucherCtx || { reload() { YJ.refresh && YJ.refresh(); } }, id));

  YJ.screen('finance/vouchers', { title: 'Journal / Contra / Expense', roles: ['owner', 'accountant', 'viewer'], async render(el, ctx) {
    window.__yjVoucherCtx = ctx;
    const st = ctx.state; st.t = st.t || 'all'; st.q = st.q || '';
    const { from, to } = ctx.period;
    const data = await YJ.get('vouchers', { from, to });
    ctx.actions({
      jnew: () => openJournal(ctx, null), cnew: () => openContra(ctx, null), enew: () => openExpense(ctx, null),
      view: id => openView(ctx, id), xls: () => YJ.exportExcel('Journal Contra Expense', 'vtbl'),
    });
    ctx.draw(() => {
      const rows = data.rows.filter(r => st.t === 'all' || r.vtype === st.t)
        .filter(r => YJ.hit(st.q, r.voucher_no, r.narration, r.dr_ledgers, r.cr_ledgers, r.party_name, r.user_name));
      const cnt = t => data.rows.filter(r => t === 'all' || r.vtype === t).length;
      const k = data.kpi;
      const kpi = [
        { l: 'Expenses this month', v: YJ.canMoney() ? YJ.money(k.expense_month) : '—', s: 'expense vouchers this month', c: 'c-org' },
        { l: 'Vouchers today', v: String(k.vouchers_today), s: 'posted today', c: 'c-blu' },
        { l: 'Cash in hand', v: YJ.canMoney() ? YJ.money(k.cash) : '—', s: 'cash ledgers', c: 'c-grn' },
        { l: 'Bank balance', v: YJ.canMoney() ? YJ.money(k.bank) : '—', s: 'bank ledgers', c: 'c-ind' }];
      el.innerHTML = YJ.kpis(kpi, 'six')
        + `<div class="tool card yjva-tool">${YJ.search('q', st.q, 'Search voucher, ledger, narration')}
           ${YJ.seg('t', [['all', 'All', cnt('all')], ['journal', 'Journal', cnt('journal')], ['contra', 'Contra', cnt('contra')], ['expense', 'Expense', cnt('expense')]], st.t)}
           <div class="acts"><button data-act="xls">Excel</button>${YJ.canWrite() ? '<button class="b-ind" data-act="jnew">+ Journal</button><button data-act="cnew">+ Contra</button><button data-act="enew">+ Expense</button>' : ''}</div></div>`
        + YJ.table('vtbl', [
          { k: 'no', l: 'Voucher No', v: r => r.voucher_no, r: r => `<span class="lnk">${esc(r.voucher_no)}</span>` },
          { k: 'date', l: 'Date', v: r => r.date, r: r => `<span class="yjnw">${YJ.dmy(r.date)}</span>` },
          { k: 'type', l: 'Type', v: r => r.vtype, r: r => YJ.status(VT[r.vtype] || r.vtype) + (r.status === 'cancelled' ? ' ' + YJ.chip('Cancelled', 'rt-mut') : '') },
          { k: 'dr', l: 'Dr Ledger', v: r => r.dr_ledgers || '', r: r => `${esc(r.dr_ledgers || '—')}` },
          { k: 'cr', l: 'Cr Ledger', v: r => r.cr_ledgers || '', r: r => `${esc(r.cr_ledgers || '—')}` },
          { k: 'amt', l: 'Amount', n: 1, money: 1, v: r => r.amount, r: r => YJ.rs(r.amount) },
          { k: 'nar', l: 'Narration', v: r => r.narration || '', r: r => esc(r.narration || '') },
          { k: 'user', l: 'User', v: r => r.user_name || '', r: r => esc(r.user_name || '') }
        ], rows, { onRow: id => openView(ctx, id), empty: 'No vouchers in this period. Use + Journal, + Contra or + Expense.', foot: [null, null, null, null, null, YJ.rs(rows.filter(r => r.status !== 'cancelled').reduce((s, r) => s + r.amount, 0)), null, null] });
    });
  } });

  /* ================= Bank Import ================= */
  const SEG = [['all', 'All'], ['new', 'New'], ['cleared', 'Cleared'], ['posted', 'Posted'], ['ignored', 'Ignored']];
  const colIdx = (hdr, re) => hdr.findIndex(h => re.test(String(h || '').toLowerCase()));
  function excelDate(n) { const ms = Math.round((n - 25569) * 86400000); return new Date(ms).toISOString().slice(0, 10); }
  function parseDate(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'number') return excelDate(v);
    const s = String(v).trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return s.slice(0, 10);
    m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/.exec(s);
    if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return y + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0'); }
    m = /^(\d{1,2})[\s\-]([A-Za-z]{3})[a-z]*[\s\-,]+(\d{2,4})/.exec(s);
    if (m) { const mon = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2].toLowerCase()) + 1; const y = m[3].length === 2 ? '20' + m[3] : m[3]; if (mon) return y + '-' + String(mon).padStart(2, '0') + '-' + m[1].padStart(2, '0'); }
    return '';
  }
  function amountOf(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return Math.round(v * 100);
    const t = String(v).replace(/,/g, '').replace(/₹|Rs\.?|\s/gi, '').trim();
    if (!t) return 0;
    const p = C.toPaise(t);
    return Number.isFinite(p) ? p : NaN;
  }
  // reads an Excel or CSV statement into lines (integers): the header row is found by its words
  async function readStatement(file) {
    await YJ.lib('xlsx');
    const buf = await file.arrayBuffer();
    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
    const hash = [...new Uint8Array(hashBuf)].map(b => b.toString(16).padStart(2, '0')).join('');
    const wb = window.XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: false });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: false });
    const hi = rows.findIndex(r => r.some(x => /date/i.test(String(x))) && r.some(x => /debit|withdraw|deposit|credit|dr\b|cr\b/i.test(String(x))));
    if (hi < 0) throw err('Could not find the header row (Date, Narration, Withdrawal, Deposit). Use the bank Excel or CSV, not a PDF.');
    const h = rows[hi];
    const cd = colIdx(h, /date/), cn = colIdx(h, /narr|desc|particular|detail|remark/), cr = colIdx(h, /ref|chq|cheque|utr|instr|no\.?$/), cw = colIdx(h, /withdraw|debit|^dr\b|paid out/), cdp = colIdx(h, /deposit|credit|^cr\b|paid in/), cb = colIdx(h, /balance/);
    if (cw < 0 || cdp < 0) throw err('Could not find the Withdrawal and Deposit columns.');
    const out = [];
    for (const r of rows.slice(hi + 1)) {
      const date = parseDate(r[cd]); if (!date) continue;
      const w = amountOf(r[cw]), d = amountOf(r[cdp]);
      if (Number.isNaN(w) || Number.isNaN(d)) throw err('An amount in line dated ' + YJ.dmy(date) + ' is not a number.');
      if (!w && !d) continue;
      out.push({ date, narration: String(r[cn] == null ? '' : r[cn]).trim().slice(0, 300), ref_no: cr >= 0 ? String(r[cr] == null ? '' : r[cr]).trim().slice(0, 60) : '',
        withdrawal: w, deposit: d, balance: cb >= 0 && r[cb] !== '' ? amountOf(r[cb]) : null });
    }
    if (!out.length) throw err('No statement lines found in the file.');
    return { lines: out, hash, name: file.name, closing: out.length && out[out.length - 1].balance != null ? out[out.length - 1].balance : null };
  }
  function openUpload(ctx) {
    const banks = (YJ.boot.banks || []).filter(b => b.active && b.ledger_id);
    YJ.dialog(`<div class="dlg"><div class="head2"><h2>Upload bank statement</h2></div>
      <div class="fgrid w2">
        ${YJ.field('Bank account', `<select name="bank_ledger_id">${YJ.opts(banks.map(b => ({ ...b, id: b.ledger_id })), banks[0] && banks[0].ledger_id, b => b.bank_name + ' · ' + (b.ac_no || ''), 'Choose bank')}</select>`)}
        ${YJ.field('Statement file (Excel / CSV)', `<input name="file" type="file" accept=".xlsx,.xls,.csv,.txt">`)}
      </div>
      <p class="note">The software reads the lines, matches them with the books (amount, UTR / cheque no and party name) and lists the rest for you to pick a ledger. The same file, or the same line, is never loaded twice. PDF statements differ by bank: use the Excel or CSV from the bank.</p>
      <p class="yjerr" data-err></p><div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">Upload</button></div></div>`,
      { actions: { save: (b, d) => YJ.busy(b, async () => {
        const f = YJ.formData(d), fi = YJ.$('[name=file]', d);
        if (!f.bank_ledger_id) throw err('Choose the bank account');
        if (!fi || !fi.files || !fi.files[0]) throw err('Choose the statement file');
        const bank = banks.find(x => x.ledger_id === f.bank_ledger_id);
        const st = await readStatement(fi.files[0]);
        const r = await YJ.post('bank/imports', { bank_ledger_id: f.bank_ledger_id, file_name: st.name, file_hash: st.hash, closing_balance: st.closing, lines: st.lines.map(({ date, narration, ref_no, withdrawal, deposit, balance }) => ({ date, narration, ref_no, withdrawal, deposit, balance })) });
        YJ.closeDialog(); ctx.state.imp = r.id; ctx.state.sel = {};
        YJ.toast((bank ? bank.bank_name + ': ' : '') + r.lines + ' lines added' + (r.skipped ? ', ' + r.skipped + ' already in books' : '') + (r.matched ? ', ' + r.matched + ' matched' : ''));
        ctx.reload();
      }) } });
  }
  YJ.screen('finance/bank', { title: 'Bank Import', roles: ['owner', 'accountant', 'viewer'], async render(el, ctx) {
    const st = ctx.state; st.seg = st.seg || 'all'; st.q = st.q || ''; st.pick = st.pick || {}; st.sel = st.sel || {}; st.rec = st.rec || 0;
    const list = await YJ.get('bank/imports');
    if (!st.imp || !list.rows.some(x => x.id === st.imp)) st.imp = list.rows[0] ? list.rows[0].id : null;
    const det = st.imp ? await YJ.get('bank/imports/' + st.imp) : null;
    const can = YJ.canWrite();
    const rec = st.rec && det ? await YJ.get('bank/reconcile', { bank_ledger_id: det.import.bank_ledger_id, from: ctx.period.from, to: ctx.period.to }) : null;
    ctx.actions({
      upload: () => openUpload(ctx),
      automatch: async () => { if (!st.imp) return; const r = await YJ.post('bank/match', { import_id: st.imp }); YJ.toast(r.matched ? r.matched + ' line(s) matched with the books' : 'No new match'); ctx.reload(); },
      save: async () => { const ids = Object.keys(st.pick); if (!ids.length) { YJ.toast('Nothing to save'); return; } for (const id of ids) await YJ.put('bank/lines/' + id, { ...st.pick[id] }); st.pick = {}; YJ.toast('Draft saved'); ctx.reload(); },
      post: async () => {
        const ids = Object.keys(st.sel).filter(k => st.sel[k]);
        if (!ids.length) { YJ.toast('Tick the lines to post'); return; }
        const lines = ids.map(id => ({ id, ledger_id: (st.pick[id] || {}).ledger_id || null, party_id: (st.pick[id] || {}).party_id || null, remember: (st.pick[id] || {}).remember ? 1 : 0 }));
        const r = await YJ.post('bank/lines/post', { lines });
        st.sel = {}; st.pick = {}; YJ.toast('Posted ' + r.posted + ' line(s): vouchers created'); ctx.reload();
      },
      selall: () => { const ids = (det ? det.lines : []).filter(l => l.status === 'new').map(l => l.id); const on = ids.some(id => !st.sel[id]); ids.forEach(id => { st.sel[id] = on; }); ctx.draw(draw); },
      rec: () => { st.rec = st.rec ? 0 : 1; ctx.reload(); },
      unpost: async id => { const ok = await YJ.confirm('Unpost this line? Its voucher is cancelled and the ledger lines are removed.', { ok: 'Unpost', danger: true }); if (!ok) return; await YJ.post('bank/lines/' + id + '/unpost', {}); ctx.reload(); },
      ignore: async id => { await YJ.post('bank/lines/' + id + '/ignore', {}); ctx.reload(); },
      xls: () => YJ.exportExcel('Bank Import', 'btbl')
    });
    el.addEventListener('change', e => {
      const t = e.target;
      if (t.matches('[data-impsel]')) { st.imp = t.value; st.sel = {}; st.pick = {}; ctx.reload(); return; }
      if (t.matches('[data-pickline]')) { const id = t.dataset.pickline, p = st.pick[id] || {}; if (t.dataset.f === 'ledger') { p.ledger_id = t.value || null; p.party_id = null; } else if (t.dataset.f === 'party') { p.party_id = t.value || null; p.ledger_id = null; } else if (t.dataset.f === 'remember') p.remember = t.checked; st.pick[id] = p; if (t.dataset.f !== 'remember') st.sel[id] = !!(p.ledger_id || p.party_id); ctx.draw(draw); return; }
      if (t.matches('[data-selline]')) { st.sel[t.dataset.selline] = t.checked; return; }
    });
    ctx.draw(draw);
    function draw() {
      if (!det) {
        el.innerHTML = `<div class="tool card"><div class="acts"><button class="b-ind" data-act="upload">Upload bank statement</button></div></div>
          <div class="card pad"><h3>No bank statement yet</h3><p class="note">Upload the Excel or CSV statement of a bank account. The lines are matched with the books and listed here.</p></div>`;
        return;
      }
      const k = det.kpi, lines = det.lines.filter(l => st.seg === 'all' || l.status === st.seg)
        .filter(l => YJ.hit(st.q, l.narration, l.ref_no, l.party_name, l.voucher_no));
      const cnt = s => s === 'all' ? det.lines.length : det.lines.filter(l => l.status === s).length;
      const bankSel = list => `<select data-impsel>${list.rows.map(i => `<option value="${esc(i.id)}" ${i.id === st.imp ? 'selected' : ''}>${esc(i.file_name || 'Statement')} · ${esc(YJ.dmy(i.period_from))} to ${esc(YJ.dmy(i.period_to))} · ${esc(i.bank_name || '')}</option>`).join('')}</select>`;
      const diffTxt = k.diff == null ? '—' : (k.diff === 0 ? 'Tallies' : YJ.rs(Math.abs(k.diff)) + (k.diff > 0 ? ' more in statement' : ' more in books'));
      const kpi = [
        { l: 'Lines in file', v: String(k.lines), s: 'statement lines', c: 'c-blu' },
        { l: 'Auto Matched', v: String(k.matched), s: 'matched with books', c: 'c-grn' },
        { l: 'Ledger to pick', v: String(k.ledger_pending), s: 'lines still open', c: 'c-amb' },
        { l: 'Already in books', v: String(k.already), s: 'not created again', c: 'c-ind' },
        { l: 'Statement balance', v: YJ.canMoney() && k.statement != null ? YJ.money(k.statement) : '—', s: 'Book Rs ' + (YJ.canMoney() ? YJ.rs(k.book) : '—') + ' · ' + diffTxt, c: 'c-org' }];
      const selectable = l => l.status === 'new';
      const body = lines.map(l => {
        const p = st.pick[l.id] || {}, isNew = l.status === 'new';
        const ledgerCell = isNew ? `<select data-pickline="${esc(l.id)}" data-f="ledger"><option value="">Choose ledger</option>${YJ.opts(ledgers(), p.ledger_id !== undefined ? p.ledger_id : l.ledger_id, x => x.name, null)}</select>`
          : esc(l.ledger_name || (l.party_name ? '' : '—'));
        const partyCell = isNew ? `<select data-pickline="${esc(l.id)}" data-f="party" style="margin-top:4px"><option value="">Party (optional)</option>${YJ.opts((YJ.boot.parties || []).filter(x => x.active), p.party_id !== undefined ? p.party_id : l.party_id, x => x.name, null)}</select>`
          : esc(l.party_name || '');
        const matched = l.status === 'cleared' ? `<span>${esc(l.party_name || '')}</span> <span class="note">· ${esc(l.voucher_no || '')}</span>` : (l.party_name ? esc(l.party_name) : (l.voucher_no ? esc(l.voucher_no) : '—'));
        const action = isNew ? `<div class="acts"><button data-act="ignore" data-id="${esc(l.id)}">Ignore</button></div>`
          : (l.status === 'posted' && can ? `<div class="acts"><button data-act="unpost" data-id="${esc(l.id)}">Unpost</button></div>` : '');
        return { cls: l.status === 'ignored' ? 'note' : '', id: l.id, l, cells: { ledgerCell, partyCell, matched, action, selectable: selectable(l), isNew } };
      });
      const rowsOut = body.map(b => ({ ...b.l, _b: b }));
      const table = YJ.table('btbl', [
        { k: 'sel', l: '<input type="checkbox" data-act="selall" title="Tick all open lines" style="width:18px;height:18px">', r: r => r._b.cells.selectable && can ? `<input type="checkbox" data-selline="${esc(r.id)}" ${st.sel[r.id] ? 'checked' : ''} style="width:18px;height:18px">` : '', x: false, c: 1 },
        { k: 'date', l: 'Date', v: r => r.date, r: r => `<span class="yjnw">${YJ.dmy(r.date)}</span>` },
        { k: 'narr', l: 'Narration', v: r => r.narration || '', r: r => esc(r.narration || '') },
        { k: 'ref', l: 'Cheque / UTR', v: r => r.ref_no || '', r: r => esc(r.ref_no || '') },
        { k: 'w', l: 'Withdrawal', n: 1, money: 1, v: r => r.withdrawal, r: r => r.withdrawal ? YJ.rs(r.withdrawal) : '' },
        { k: 'd', l: 'Deposit', n: 1, money: 1, v: r => r.deposit, r: r => r.deposit ? YJ.rs(r.deposit) : '' },
        { k: 'mp', l: 'Matched Party / Bill', r: r => r._b.cells.matched },
        { k: 'ledger', l: 'Ledger', r: r => r._b.cells.ledgerCell + (r._b.cells.isNew && can ? `<label class="note" style="display:block;margin-top:2px"><input type="checkbox" data-pickline="${esc(r.id)}" data-f="remember" ${(st.pick[r.id] || {}).remember ? 'checked' : ''}> remember narration</label>` : '') },
        { k: 'st', l: 'Status', v: r => r.status, r: r => YJ.status(r.status === 'new' ? 'New' : r.status === 'cleared' ? 'Cleared' : r.status === 'posted' ? 'Posted' : 'Ignored') },
        { k: 'a', l: '', x: false, r: r => r._b.cells.action }
      ], rowsOut, { max: '62vh', empty: 'No lines in this view.', dense: true });
      const recBlock = st.rec && rec ? `<div class="card pad yjba-rec"><h3 style="font-size:15px">Bank Reconciliation</h3>
        <p class="note">Book entries on this bank account in the period that are not in a posted or cleared statement line yet: ${rec.kpi.count} · Rs ${YJ.rs(rec.kpi.total)}</p>
        ${YJ.table('rectbl', [
          { k: 'd', l: 'Date', v: r => r.date, r: r => YJ.dmy(r.date) }, { k: 'v', l: 'Voucher', r: r => esc(r.vno || '') }, { k: 't', l: 'Type', r: r => esc(r.vtype || '') },
          { k: 'p', l: 'Party', r: r => esc(r.party_name || '') }, { k: 's', l: 'Side', r: r => esc(r.side) }, { k: 'a', l: 'Amount', n: 1, money: 1, v: r => r.amount, r: r => YJ.rs(r.amount) }], rec.rows, { max: '40vh', dense: true, empty: 'Every book entry is in the statement.' })}</div>` : '';
      el.innerHTML = YJ.kpis(kpi, 'six')
        + `<div class="tool card yjba-tool">${bankSel(list)}${YJ.search('q', st.q, 'Search narration, UTR, party')}
           ${YJ.seg('seg', SEG.map(([v, l]) => [v, l, cnt(v)]), st.seg)}
           <div class="acts"><button data-act="xls">Excel</button>${can ? '<button data-act="upload">Upload</button><button data-act="automatch">Auto Match</button><button data-act="save">Save Draft</button><button class="b-ind" data-act="post">Post Selected</button>' : ''}<button data-act="rec" aria-pressed="${st.rec ? 'true' : 'false'}">Bank Reconciliation</button></div></div>`
        + table + recBlock
        + `<p class="note" style="margin-top:8px">Matching uses amount, then UTR / cheque no, then the party name in the narration. Lines already in the books are cleared, not posted again. A posted line creates a Receipt, Payment, Contra or Expense voucher. Remembered narrations are suggested next time.</p>`;
    }
  } });
  YJ.STATUS.Ignored = 'rt-mut';

  /* ================= Fixed Assets ================= */
  const GROUPS = ['Plant & Machinery', 'Vehicles', 'Computers', 'Furniture & Fittings', 'Buildings', 'Office Equipment'];
  function fyList() { const t = today(), y = +t.slice(0, 4), m = +t.slice(5, 7), a = m >= 4 ? y : y - 1; return [a - 1, a, a + 1].map(x => String(x % 100).padStart(2, '0') + String((x + 1) % 100).padStart(2, '0')); }
  function openAsset(ctx, a) {
    const isEdit = !!a, depDone = isEdit && a.dep_total > 0;
    const banks = cashBank();
    YJ.dialog(`<div class="dlg"><div class="head2"><h2>${isEdit ? 'Edit Asset' : 'New Asset'}</h2></div>
      <div class="fgrid w2">
        ${YJ.field('Asset name', `<input name="name" value="${esc(a ? a.name : '')}" maxlength="120">`)}
        ${YJ.field('Group', `<input name="group_name" list="yjag" value="${esc(a ? a.group_name || '' : '')}" maxlength="80"><datalist id="yjag">${GROUPS.map(g => `<option value="${esc(g)}">`).join('')}</datalist>`)}
        ${YJ.field('Purchase Date', `<input name="purchase_date" type="date" value="${esc(a ? a.purchase_date : today())}" ${isEdit ? 'disabled' : ''}>`)}
        ${YJ.field('Bill no', `<input name="bill_no" value="${esc(a ? a.bill_no || '' : '')}" maxlength="60">`)}
        ${YJ.field('Cost (Rs)', `<input name="cost" data-t="money" inputmode="decimal" value="${a ? YJ.inVal(a.cost) : ''}" ${isEdit ? 'disabled' : ''}>`)}
        ${YJ.field('Depreciation rate %', `<input name="dep_bp" data-t="pct" inputmode="decimal" value="${a ? YJ.inVal(a.dep_bp) : '15'}" ${depDone ? 'disabled' : ''}>`)}
        ${YJ.field('Method', `<select name="method" ${depDone ? 'disabled' : ''}><option value="wdv" ${!a || a.method === 'wdv' ? 'selected' : ''}>Written down value (WDV)</option><option value="slm" ${a && a.method === 'slm' ? 'selected' : ''}>Straight line (SLM)</option></select>`)}
        ${isEdit ? '' : YJ.field('Paid from (Bank / Cash)', `<select name="paid_ledger_id">${YJ.opts(banks, null, l => l.name, 'Choose account')}</select>`)}
      </div>
      <p class="note">${isEdit ? (depDone ? 'Depreciation is already run: cost, date and rate are fixed. Name, group and bill no can change.' : 'Cost and date are fixed after purchase. Rate and method can change until depreciation is run.') : 'Check the rate and method with the CA. The purchase posts Dr Fixed Assets, Cr the bank or cash account.'}</p>
      <p class="yjerr" data-err></p><div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">${isEdit ? 'Save changes' : 'Save Asset'}</button></div></div>`,
      { actions: { save: (b, d) => YJ.busy(b, async () => {
        const f = YJ.formData(d);
        const body = isEdit ? { name: f.name, group_name: f.group_name, bill_no: f.bill_no, dep_bp: f.dep_bp == null ? a.dep_bp : f.dep_bp, method: f.method || a.method }
          : { name: f.name, group_name: f.group_name, bill_no: f.bill_no, purchase_date: f.purchase_date, cost: f.cost, dep_bp: f.dep_bp || 0, method: f.method, paid_ledger_id: f.paid_ledger_id };
        if (isEdit) await YJ.put('assets/' + a.id, body); else await YJ.post('assets', body);
        YJ.closeDialog(); YJ.toast(isEdit ? 'Asset saved' : 'Asset added'); ctx.reload();
      }) } });
  }
  function openDepreciate(ctx) {
    const fys = fyList();
    YJ.dialog(`<div class="dlg"><div class="head2"><h2>Run Depreciation</h2></div>
      <div class="fgrid">${YJ.field('Financial year', `<select name="fy">${fys.map(f => `<option value="${f}" ${f === fys[1] ? 'selected' : ''}>${'20' + f.slice(0, 2)}-${f.slice(2)}</option>`).join('')}</select>`)}</div>
      <p class="note">Each active asset is depreciated once for the year at its rate: WDV on the written-down value, SLM on the cost. It posts one journal for the year (Dr Depreciation, Cr Fixed Assets). Run it once at year end.</p>
      <p class="yjerr" data-err></p><div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">Run Depreciation</button></div></div>`,
      { actions: { save: (b, d) => YJ.busy(b, async () => { const f = YJ.formData(d); const r = await YJ.post('assets/depreciate', { fy: f.fy }); YJ.closeDialog(); YJ.toast('Depreciation ' + YJ.rs(r.total) + ' for ' + r.assets + ' asset(s): ' + r.voucher_no); ctx.reload(); }) } });
  }
  function openDispose(ctx, a) {
    const wdv = a.cost - a.dep_total, banks = cashBank();
    YJ.dialog(`<div class="dlg"><div class="head2"><h2>Sell / Scrap · ${esc(a.name)}</h2></div>
      <div class="fgrid w2">
        ${YJ.field('Kind', `<select name="kind"><option value="sold">Sold</option><option value="scrapped">Scrapped</option></select>`)}
        ${YJ.field('Date', `<input name="date" type="date" value="${esc(today())}">`)}
        ${YJ.field('Sale amount (Rs)', `<input name="sold_amount" data-t="money" inputmode="decimal" value="">`)}
        ${YJ.field('Received in (Bank / Cash)', `<select name="bank_ledger_id">${YJ.opts(banks, null, l => l.name, 'Choose account')}</select>`)}
      </div>
      <div class="yjva-prev" style="margin-top:8px">Written down value now <b>${YJ.rs(wdv)}</b></div>
      <p class="note">Sold: the difference from the written-down value goes to Loss on Sale of Assets (loss) or Profit on Sale of Assets (gain). Scrapped: the whole written-down value goes to Loss on Sale of Assets.</p>
      <p class="yjerr" data-err></p><div class="foot acts"><button data-close>Cancel</button><button class="b-red" data-act="save">Sell / Scrap</button></div></div>`,
      { actions: { save: (b, d) => YJ.busy(b, async () => {
        const f = YJ.formData(d);
        const r = await YJ.post('assets/' + a.id + '/dispose', { kind: f.kind, date: f.date, sold_amount: f.kind === 'sold' ? (f.sold_amount || 0) : 0, bank_ledger_id: f.bank_ledger_id });
        YJ.closeDialog(); YJ.toast((f.kind === 'sold' ? 'Sold' : 'Scrapped') + ': ' + (r.voucher_no || '') + ' · gain / loss ' + YJ.rs(r.gain_loss)); ctx.reload();
      }) } });
  }
  YJ.screen('finance/assets', { title: 'Fixed Assets', roles: ['owner', 'accountant', 'viewer'], async render(el, ctx) {
    const st = ctx.state; st.q = st.q || '';
    const data = await YJ.get('assets', { to: ctx.period.to });
    const byId = new Map(data.rows.map(r => [r.id, r]));
    ctx.actions({
      anew: () => openAsset(ctx, null), dep: () => openDepreciate(ctx),
      aedit: id => openAsset(ctx, byId.get(id)), dispose: id => openDispose(ctx, byId.get(id)), xls: () => YJ.exportExcel('Fixed Assets', 'atbl')
    });
    ctx.draw(() => {
      const k = data.kpi, can = YJ.canWrite(), rows = data.rows.filter(r => YJ.hit(st.q, r.name, r.group_name, r.bill_no));
      el.innerHTML = YJ.kpis([
        { l: 'Total Assets Rs', v: YJ.canMoney() ? YJ.money(k.total) : '—', s: 'cost of active assets', c: 'c-blu' },
        { l: 'Depreciation this year', v: YJ.canMoney() ? YJ.money(k.dep_year) : '—', s: 'FY ' + k.fy.slice(0, 2) + '-' + k.fy.slice(2), c: 'c-org' },
        { l: 'Net Value', v: YJ.canMoney() ? YJ.money(k.net) : '—', s: 'written down value', c: 'c-grn' }], 'yjdash')
        + `<div class="tool card yjfa-tool">${YJ.search('q', st.q, 'Search asset, group, bill no')}
           <div class="acts"><button data-act="xls">Excel</button>${can ? '<button data-act="dep">Run Depreciation</button><button class="b-ind" data-act="anew">+ New Asset</button>' : ''}</div></div>`
        + YJ.table('atbl', [
          { k: 'n', l: 'Asset', v: r => r.name, r: r => `<b>${esc(r.name)}</b>${r.bill_no ? `<div class="note">Bill ${esc(r.bill_no)}</div>` : ''}` },
          { k: 'g', l: 'Group', v: r => r.group_name || '', r: r => esc(r.group_name || '—') },
          { k: 'pd', l: 'Purchase Date', v: r => r.purchase_date, r: r => `<span class="yjnw">${YJ.dmy(r.purchase_date)}</span>` },
          { k: 'c', l: 'Cost', n: 1, money: 1, v: r => r.cost, r: r => YJ.rs(r.cost) },
          { k: 'r', l: 'Dep. Rate %', n: 1, v: r => r.dep_bp, r: r => YJ.pct(r.dep_bp) + (r.method === 'slm' ? ' SLM' : '') + (r.half_year ? ' <small title="In use for ' + r.days_used + ' days this year (under 180): half rate this year">half this year</small>' : '') },
          { k: 'dy', l: 'Dep. this year', n: 1, money: 1, v: r => r.dep_this_year, r: r => YJ.rs(r.dep_this_year) },
          { k: 'w', l: 'Written Down Value', n: 1, money: 1, v: r => r.wdv, r: r => r.status === 'active' ? YJ.rs(r.wdv) : '—' },
          { k: 's', l: 'Status', v: r => r.status, r: r => YJ.status(r.status === 'active' ? 'Active' : r.status === 'sold' ? 'Sold' : 'Scrapped') },
          { k: 'a', l: '', x: false, r: r => can ? `<div class="acts">${r.status === 'active' ? `<button data-act="aedit" data-id="${esc(r.id)}">Edit</button><button data-act="dispose" data-id="${esc(r.id)}">Sell / Scrap</button>` : ''}</div>` : '' }
        ], rows, { empty: 'No assets yet. Use + New Asset to add a machine, vehicle or computer.', max: '62vh', foot: [null, null, null, YJ.canMoney() ? YJ.rs(rows.reduce((s, r) => s + r.cost, 0)) : null, null, YJ.canMoney() ? YJ.rs(rows.reduce((s, r) => s + r.dep_this_year, 0)) : null, YJ.canMoney() ? YJ.rs(rows.reduce((s, r) => s + r.wdv, 0)) : null, null, null] })
        + `<p class="note" style="margin-top:8px">Depreciation is run once a year from here and posts its own journal. A WDV asset bought and in use for less than 180 days in the year gets half its rate in that year (income-tax rule). Rates and methods are settings: check them with the CA. A sold or scrapped asset leaves the active total.</p>`;
    });
  } });

  // a voucher's view from another area's list (dashboard doc.open) uses these names too
  void fmtAmt; void money; void rowsBtn; void MODES; void GST_CHOICES;
})();
