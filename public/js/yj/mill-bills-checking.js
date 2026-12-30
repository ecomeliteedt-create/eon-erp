/* YJ screens: mill-bills-checking
   Mill Bills (fabric/mill-bills) and Checking / Grading (fabric/checking).
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file.
   Amounts are never computed here for saving: the server answers the bill totals (POST mill-bills/calc). */
(function () {
  'use strict';
  const YJ = window.YJ, { esc, $, $$ } = YJ, C = YJ.calc;
  const GRADES = [['fresh', 'Fresh'], ['second', 'Second'], ['damage', 'Damage'], ['cut', 'Cut-piece']];
  const RESP = [['', '—'], ['weaver', 'Weaver'], ['mill', 'Mill'], ['jobber', 'Jobber']];
  YJ.STATUS.Checked = 'rt-grn';
  YJ.STATUS.Pending = 'rt-amb';
  YJ.css('mill-bills-checking', `
    .mbc-in{width:96px;text-align:right;font-variant-numeric:tabular-nums}
    .mbc-amt{width:112px;text-align:right;font-variant-numeric:tabular-nums}
    .mbc-sel{min-width:96px}
    .mbc-def{min-width:130px}
    .mbc-tot{font-weight:700}
    .mbc-neg{color:var(--red)}
    .mbc-pos{color:var(--grn)}
    .mbc-labels{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
    .mbc-lab{border:1px solid #999;padding:6px;text-align:center;font-size:10px;color:#111;background:#fff;break-inside:avoid}
    .mbc-lab svg{width:100%;height:auto;shape-rendering:crispEdges}
    .mbc-lab b{font-size:12px}
    .mbc-dnbox{border:1px dashed var(--line);border-radius:10px;padding:8px 10px;display:grid;gap:6px}
    .mbc-dnbox label{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 8px;align-items:center;font-size:13px}
    .mbc-dnbox label .mbc-amt{grid-column:2}
    .mbc-warn{color:var(--red)}
    @media (max-width:800px){.mbc-in,.mbc-amt{width:100%}}
  `);

  // hooks used by other areas (registered once, at the top level)
  let LIVE = null;                               // reload of the screen that is open (or YJ.refresh)
  const reloadNow = () => (LIVE ? LIVE() : YJ.refresh());

  /* ======================================================================== MILL BILLS */
  YJ.screen('fabric/mill-bills', { title: 'Mill Bills', roles: ['owner', 'accountant', 'sales', 'viewer'], async render(el, ctx) {
    const d = await YJ.get('mill-bills', { from: ctx.period.from, to: ctx.period.to });
    const st = ctx.state; st.tab = st.tab || 'all'; st.q = st.q || '';
    LIVE = ctx.reload;
    const reload = ctx.reload;
    ctx.actions({
      view: id => openView(id, reload),
      edit: id => openBill(id, reload),
      newbill: () => openBill('', reload),
      billfor: id => { const row = d.unbilled.find(u => u.id === id); openBill('', reload, { challan_ids: [id], mill_id: row ? row.mill_id : '' }); },
      xls: () => YJ.exportExcel('Mill Bills', 'mb-bills')
    });
    ctx.draw(() => {
      const k = d.kpi, all = d.rows, live = all.filter(r => !r.cancelled);
      const kpis = [
        { l: 'Bills this month', v: YJ.money(k.month_total), s: k.month_count + ' bills', c: 'c-grn', go: '' },
        { l: 'Bill not received', v: k.unbilled + ' <em>challans</em>', s: YJ.mtr(k.unbilled_mtr) + ' mtr sent', c: 'c-amb', go: '' },
        { l: 'TDS deducted', v: YJ.money(k.tds), s: k.tds_count + ' bills', c: 'c-blu', go: '' },
        { l: 'Shortage Debit Notes', v: YJ.money(k.dn_total), s: k.dn_count + ' notes', c: 'c-org', go: '' },
        { l: 'Mill Payable', v: YJ.money(k.payable), s: k.payable_count + ' bills open', c: 'c-red', go: '' }
      ];
      let rows = all;
      if (st.tab === 'unpaid') rows = rows.filter(r => !r.cancelled && r.pending > 0);
      if (st.q) rows = rows.filter(r => YJ.hit(st.q, r.bill_no, r.mill_name, r.challans));
      const tabs = [['all', 'All', all.length], ['unpaid', 'Unpaid', live.filter(r => r.pending > 0).length], ['unbilled', 'Bill not received', d.unbilled.length]];
      let body;
      if (st.tab === 'unbilled') {
        const u = d.unbilled.filter(r => !st.q || YJ.hit(st.q, r.challan_no, r.mill_name));
        body = YJ.table('mb-unbilled', [
          { k: 'ch', l: 'Challan No', v: r => r.challan_no, r: r => `<span class="lnk">${esc(r.challan_no)}</span>` },
          { k: 'date', l: 'Date', v: r => r.date, r: r => YJ.dmy(r.date) },
          { k: 'mill', l: 'Mill', v: r => r.mill_name || '', r: r => esc(r.mill_name || '') },
          { k: 'q', l: 'Quality', v: r => r.quality_name || '', r: r => esc(r.quality_name || '') },
          { k: 'sent', l: 'Sent Mtr', n: 1, v: r => r.sent_mtr, r: r => YJ.mtr(r.sent_mtr) },
          { k: 'recv', l: 'Received Mtr', n: 1, v: r => r.received_mtr, r: r => YJ.mtr(r.received_mtr) },
          { k: 'st', l: 'Status', v: r => r.status, r: r => YJ.status(r.status) },
          { k: 'sh', l: 'Shortage %', n: 1, v: r => r.short_bp == null ? -1 : r.short_bp, r: r => r.short_bp == null ? '<span class="note">open</span>' : YJ.pct(r.short_bp) },
          { k: 'exp', l: 'Expected Amount', n: 1, money: 1, v: r => r.expected, r: r => YJ.rs(r.expected) },
          { k: 'a', l: '', x: false, r: r => `<div class="acts"><button class="b-ind" data-act="billfor" data-id="${esc(r.id)}">+ Bill</button></div>` }
        ], u, { empty: 'No challan waits for a bill. Every closed challan has its bill.', max: '62vh' });
        body = `<div class="card">${body}</div>`;
      } else {
        const cols = [
          { k: 'no', l: 'Bill No', v: r => r.bill_no, r: r => `<span class="lnk">${esc(r.bill_no)}</span>` },
          { k: 'date', l: 'Bill Date', v: r => r.bill_date, r: r => YJ.dmy(r.bill_date) },
          { k: 'mill', l: 'Mill', v: r => r.mill_name, r: r => esc(r.mill_name) },
          { k: 'ch', l: 'Challans', v: r => r.challans || '', r: r => esc(r.challans || '') },
          { k: 'basis', l: 'Basis', v: r => r.basis, r: r => (r.basis === 'finish' ? 'Finish Mtr' : 'Grey Mtr') },
          { k: 'mtr', l: 'Mtr', n: 1, v: r => r.mtr, r: r => YJ.mtr(r.mtr) },
          { k: 'rate', l: 'Rate', n: 1, money: 1, v: r => r.rate, r: r => YJ.rate(r.rate) },
          { k: 'amt', l: 'Amount', n: 1, money: 1, v: r => r.taxable, r: r => YJ.rs(r.taxable) },
          { k: 'gst', l: 'GST', n: 1, money: 1, v: r => r.gst, r: r => YJ.rs(r.gst) },
          { k: 'tds', l: 'TDS', n: 1, money: 1, v: r => r.tds, r: r => YJ.rs(r.tds) },
          { k: 'dn', l: 'Debit Note', n: 1, money: 1, v: r => r.dn_amount, r: r => YJ.rs(r.dn_amount) },
          { k: 'net', l: 'Net Payable', n: 1, money: 1, v: r => r.net_payable, r: r => YJ.rs(r.net_payable) },
          { k: 'due', l: 'Due Date', v: r => r.due_date || '', r: r => YJ.dmy(r.due_date) },
          { k: 'pay', l: 'Paid / Unpaid', v: r => r.pay_status, r: r => YJ.status(r.pay_status) },
          { k: 'a', l: '', x: false, r: r => `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button>${r.cancelled ? '' : `<button data-act="edit" data-id="${esc(r.id)}">Edit</button>`}</div>` }
        ];
        body = `<div class="card">${YJ.table('mb-bills', cols, rows, { empty: 'No mill bill in this period. Press + New Mill Bill.', onRow: id => openView(id, reload), max: '62vh' })}</div>`;
      }
      el.innerHTML = YJ.kpis(kpis, 'six')
        + `<div class="tool card">${YJ.seg('tab', tabs, st.tab)}${YJ.search('q', st.q, 'Search bill, mill, challan')}
           <div class="acts"><button data-act="xls">Excel</button>${YJ.canWrite() ? '<button class="b-ind" data-act="newbill">+ New Mill Bill</button>' : ''}</div></div>`
        + body
        + `<p class="note" style="margin-top:8px">Net payable = bill less TDS less shortage debit notes. The debit note on a challan is suggested only when it is closed and above the allowed shortage.</p>`;
    });
  } });

  // the bill popup: header on the left, linked challans on the right (same grid as the mockup's mill popup)
  async function openBill(id, reload, pre) {
    if (!YJ.canWrite()) { YJ.toast('Your role can only view'); return; }
    let cur = null, curLinks = [], mill = (pre && pre.mill_id) || '';
    if (id) { const v = await YJ.get('mill-bills/' + id); cur = v.bill; curLinks = v.links; mill = cur.party_id; if (cur.cancelled) { YJ.toast('A cancelled bill cannot be edited'); return; } }
    const st = { mill: '', u: null, pick: new Set(curLinks.map(l => l.ref_id).concat((pre && pre.challan_ids) || [])) };
    const today = YJ.today();
    const dlgHtml = `<div class="dlg">
      <div class="head2"><div><h2>${id ? 'Edit Mill Bill ' + esc(cur.bill_no) : '+ New Mill Bill'}</h2><p class="note">Pick the mill and the challans. Rate and metres come from the challan; change them only when the bill says otherwise.</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid g2">
        <div class="yjleft">
          <div class="fgrid" data-head>
            <label class="w2">Mill ${YJ.partyPicker('mill_id', 'mill', cur ? cur.party_id : mill, { placeholder: 'Search mill', required: true })}</label>
            <label>Bill No <input name="bill_no" value="${esc(cur ? cur.bill_no : '')}" maxlength="40" placeholder="Mill's bill number"></label>
            <label>Bill Date <input type="date" name="bill_date" value="${esc(cur ? cur.bill_date : today)}" max="${today}"></label>
            <label>Basis <select name="basis"><option value="grey" ${!cur || cur.basis !== 'finish' ? 'selected' : ''}>Grey Mtr (sent)</option><option value="finish" ${cur && cur.basis === 'finish' ? 'selected' : ''}>Finish Mtr (received)</option></select></label>
            <label>GST % <input name="gst_bp" data-t="pct" inputmode="decimal" value="${cur ? YJ.inVal(cur.gst_bp) : '5'}"></label>
            <label>Round Off (Rs) <input name="round_off" data-t="money" inputmode="decimal" value="${cur ? YJ.inVal(cur.round_off) : '0'}"></label>
            <label>Credit days <input name="credit_days" data-t="int" inputmode="numeric" value="${cur ? cur.credit_days : ''}" placeholder="from the mill master"></label>
            <label>Due Date <input type="date" name="due_date" value="${esc(cur ? cur.due_date : '')}"></label>
            <label>TDS <select name="tds_mode"><option value="auto">Deduct as per rule</option><option value="none">No TDS on this bill</option></select></label>
            <label class="w2">Scan of the bill <input type="file" accept="image/*,application/pdf" data-scan></label>
            <input type="hidden" name="scan_file" value="${esc(cur ? cur.scan_file || '' : '')}">
            <label class="w2">Remarks <input name="remarks" maxlength="500" value="${esc(cur ? cur.remarks || '' : '')}"></label>
          </div>
          <div class="card pad" style="margin-top:10px" data-calc>
            <div class="yjtotals" data-totals><span>Enter the bill to see the totals</span></div>
          </div>
          <div class="mbc-dnbox" data-dnold-box hidden style="margin-top:10px"></div>
        </div>
        <div class="yjright">
          <div class="card">
            <div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Challans of this mill</h3><span class="note" data-chcount></span></div>
            <div class="scroll" style="max-height:48vh"><table><thead><tr><th class="c">Use</th><th>Challan</th><th class="n">Sent</th><th class="n">Received</th><th class="n">Bill Mtr</th><th class="n">Rate</th><th class="n">Shortage</th></tr></thead><tbody data-chs><tr><td colspan="7" class="c note">Choose a mill</td></tr></tbody></table></div>
            <div style="padding:8px 12px" data-dnnew></div>
          </div>
        </div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">${id ? 'Save Changes' : 'Save Bill'}</button></div>
    </div>`;
    let timer = null, d = null;
    d = YJ.dialog(dlgHtml, {
      cls: 'big',
      onInput: x => { if (x._busyMill) return; scheduleCalc(x); },
      actions: { save: (b, x) => YJ.busy(b, async () => {
        const body = collect(x);
        const res = id ? await YJ.put('mill-bills/' + id, body) : await YJ.post('mill-bills', body);
        YJ.closeDialog(); YJ.toast('Saved ' + res.bill_no + (res.warnings && res.warnings.length ? ' · ' + res.warnings.join(' · ') : ''));
        if (reload) reload();
      }) }
    });
    function scheduleCalc(x) { clearTimeout(timer); timer = setTimeout(() => recalc(x), 220); }
    // the challan list follows the mill picker
    async function loadMill(x) {
      const m = $('[name=mill_id]', x).value;
      if (m === st.mill) return; st.mill = m;
      if (!m) { $('[data-chs]', x).innerHTML = '<tr><td colspan="7" class="c note">Choose a mill</td></tr>'; $('[data-dnold-box]', x).hidden = true; return; }
      st.u = await YJ.get('mill-bills/unbilled', { mill_id: m, bill_id: id || '' });
      if (!$('[name=credit_days]', x).value) $('[name=credit_days]', x).value = st.u.mill.credit_days || '';
      // a new bill takes the GST % of the process of its challans (the server answers it per challan), not a fixed 5%
      if (!cur && st.u.challans.length && st.u.challans[0].gst_bp != null) $('[name=gst_bp]', x).value = YJ.inVal(st.u.challans[0].gst_bp);
      drawChallans(x);
      drawOldDns(x);
      scheduleCalc(x);
    }
    function drawChallans(x) {
      const basis = $('[name=basis]', x).value;
      const rows = st.u.challans.map(ch => {
        const onBill = cur && ch.bill_id === cur.id;
        const on = st.pick.has(ch.id) || onBill;
        const mtrSent = basis === 'finish' ? ch.received_mtr : ch.sent_mtr;
        return `<tr data-cid="${esc(ch.id)}">
          <td class="c"><input type="checkbox" name="on" ${on ? 'checked' : ''} ${mtrSent <= 0 ? 'disabled' : ''}></td>
          <td><b>${esc(ch.challan_no)}</b><div class="note">${YJ.dmy(ch.date)} · ${esc(ch.status)}</div></td>
          <td class="n">${YJ.mtr(ch.sent_mtr)}</td>
          <td class="n">${YJ.mtr(ch.received_mtr)}</td>
          <td class="n"><input class="mbc-in" name="mtr" data-t="mtr" inputmode="decimal" value="${YJ.inVal(mtrSent)}"></td>
          <td class="n"><input class="mbc-amt" name="rate" data-t="money" inputmode="decimal" value="${YJ.inVal(ch.rate)}"></td>
          <td class="n">${ch.short_bp == null ? '<span class="note">open</span>' : YJ.chip(YJ.pct(ch.short_bp), ch.over ? 'rt-red' : 'rt-grn')}<div class="note">allowed ${YJ.pct(ch.allowed_shortage_bp)}</div></td>
        </tr>`; }).join('');
      $('[data-chs]', x).innerHTML = rows || '<tr><td colspan="7" class="c note">No challan of this mill waits for a bill. Enter a mill challan first.</td></tr>';
      $('[data-chcount]', x).textContent = st.u.challans.length + ' challans';
      // shortage debit notes: only for a new bill (the server takes them on save), one per closed challan above the allowed shortage
      const dnCh = cur ? [] : st.u.challans.filter(ch => ch.status === 'closed' && ch.dn_amount > 0 && !ch.has_dn);
      $('[data-dnnew]', x).innerHTML = dnCh.length ? `<div class="mbc-dnbox">${dnCh.map(ch => `<label>
          <input type="checkbox" data-dnfor="${esc(ch.id)}" ${st.pick.has(ch.id) ? 'checked' : ''}> Shortage debit note for ${esc(ch.challan_no)}: suggested Rs ${YJ.rs(ch.dn_amount)} (allowed ${YJ.pct(ch.allowed_shortage_bp)}, short ${YJ.pct(ch.short_bp)})
          <input class="mbc-amt" data-dnamt="${esc(ch.id)}" data-t="money" inputmode="decimal" value="${YJ.inVal(ch.dn_amount)}"></label>`).join('')}</div>` : '';
    }
    function drawOldDns(x) {
      const box = $('[data-dnold-box]', x), list = (st.u && st.u.open_dns) || [];
      const mine = cur ? (cur.debit_notes_ids || []) : [];
      if (!list.length) { box.hidden = true; box.innerHTML = ''; return; }
      box.hidden = false;
      box.innerHTML = `<b style="font-size:13px">Open debit notes of this mill (adjust on this bill)</b>` + list.map(n => `<label><input type="checkbox" data-dnold value="${esc(n.id)}" data-ref="${esc(n.ref_id || '')}" ${mine.includes(n.id) || (!cur && st.pick.has(n.ref_id)) ? 'checked' : ''}> ${esc(n.dn_no)} · ${YJ.dmy(n.date)} · ${esc(n.kind === 'mill_shortage' ? 'Shortage' : 'Quality')} · Rs ${YJ.rs(n.total)}</label>`).join('');
    }
    // read the form: header via formData (data-t converts), challan rows one by one, debit notes
    function collect(x) {
      const head = YJ.formData($('[data-head]', x));
      const lines = [], dn_new = [];
      $$('tr[data-cid]', x).forEach(tr => {
        const cid = tr.dataset.cid, on = tr.querySelector('input[name=on]');
        if (!on || !on.checked) return;
        const v = YJ.formData(tr);
        lines.push({ challan_id: cid, mtr: v.mtr, rate: v.rate });
        const dnCb = x.querySelector(`[data-dnfor="${cid}"]`);
        if (dnCb && dnCb.checked) { const amt = x.querySelector(`[data-dnamt="${cid}"]`); dn_new.push({ challan_id: cid, amount: amt ? parseMoney(amt.value) : null }); }
      });
      const dn_ids = $$('[data-dnold]:checked', x).map(e => e.value);
      return { ...head, lines, dn_new, dn_ids, tds_mode: head.tds_mode || 'auto' };
    }
    const parseMoney = s => { const v = C.toPaise(String(s || '').trim()); if (!Number.isFinite(v)) throw new Error('Debit note amount is not a number'); return v; };
    async function recalc(x) {
      const cal = $('[data-totals]', x);
      if (!$('[name=mill_id]', x).value) { cal.innerHTML = '<span>Choose a mill</span>'; return; }
      await loadMill(x);
      let body;
      try { body = collect(x); } catch (e) { cal.innerHTML = `<span class="mbc-warn">${esc(e.message)}</span>`; return; }
      if (!body.lines.length) { cal.innerHTML = '<span>Tick at least one challan</span>'; return; }
      try {
        const r = await YJ.post('mill-bills/calc', { ...body, id: id || '' });
        cal.innerHTML = `<span>Metres <b>${YJ.mtr(r.mtr)}</b></span><span>Rate <b>${YJ.rate(r.rate)}</b></span><span>Taxable <b>${YJ.rs(r.taxable)}</b></span>
          <span>GST ${YJ.pct(r.gst_bp)} <b>${YJ.rs(r.gst)}</b> <i class="note">${r.inter ? 'IGST' : 'CGST ' + YJ.rs(r.cgst) + ' + SGST ' + YJ.rs(r.sgst)}</i></span>
          <span>Round off <b>${YJ.rs(r.round_off)}</b></span><span>Bill total <b>${YJ.rs(r.total)}</b></span>
          <span>${r.tds_applies ? 'TDS ' + esc(r.tds_section) + ' ' + YJ.pct(r.tds_bp) : 'TDS not due'} <b class="mbc-neg">− ${YJ.rs(r.tds)}</b></span>
          <span>Debit notes <b class="mbc-neg">− ${YJ.rs(r.dn_amount)}</b></span>
          <span class="mbc-tot">Net payable <b>Rs ${YJ.rs(r.net_payable)}</b></span>
          <span>Due <b>${r.due_date ? YJ.dmy(r.due_date) : '—'}</b></span>
          ${r.msme_due ? `<span class="mbc-warn">MSME: pay by ${YJ.dmy(r.msme_due)}</span>` : ''}`;
        $('[data-err]', x).textContent = '';
        if (r.due_date && !$('[name=due_date]', x).value) $('[name=due_date]', x).placeholder = YJ.dmy(r.due_date);
      } catch (e) { cal.innerHTML = `<span class="mbc-warn">${esc(e.message)}</span>`; }
    }
    // ticking a challan also ticks its open shortage / quality debit note, so it comes off this bill (it can be unticked)
    d.addEventListener('change', e => {
      const cb = e.target; if (id || cb.name !== 'on') return;
      const tr = cb.closest('tr[data-cid]'); if (!tr) return;
      $$('[data-dnold]', d).forEach(n => { if (n.dataset.ref === tr.dataset.cid) n.checked = cb.checked; });
    });
    // a scan goes to the file store; the bill keeps its id
    const scan = $('[data-scan]', d);
    if (scan) scan.addEventListener('change', async () => { const f = scan.files && scan.files[0]; if (!f) return; try { const id2 = await YJ.upload(f, { ref_type: 'mill_bill', ref_id: id || '' }); $('[name=scan_file]', d).value = id2; YJ.toast('Scan attached'); } catch (e) { YJ.dlgError(d, e.message); } });
    scheduleCalc(d);   // the mill picker already holds the mill: the first pass draws its challans and totals
  }

  // read-only A4 bill, with the debit notes and the ledger lines (paper look of the approved mockups)
  async function openView(id, reload) {
    const v = await YJ.get('mill-bills/' + id);
    const b = v.bill, m = v.mill || {};
    const links = v.links.map(l => `<tr><td>${esc(l.challan_no)}</td><td>${YJ.dmy(l.challan_date)}</td><td class="r">${YJ.mtr(l.sent_mtr)}</td><td class="r">${YJ.mtr(l.received_mtr)}</td><td class="r">${YJ.mtr(l.mtr)}</td><td class="r">${YJ.rate(l.rate)}</td><td class="r">${YJ.rs(l.amount)}</td></tr>`).join('');
    const dns = v.debit_notes.map(n => `<tr><td>${esc(n.dn_no)}</td><td>${YJ.dmy(n.date)}</td><td>${esc(n.challan_no || '')}</td><td class="r">${YJ.rs(n.total)}</td></tr>`).join('');
    const gl = v.gl.map(g => `<tr><td>${YJ.dmy(g.date)}</td><td>${esc(g.vno || '')}</td><td>${esc(g.ledger_name || '')}${g.party_name ? ' · ' + esc(g.party_name) : ''}</td><td class="r">${g.dr ? YJ.rs(g.dr) : ''}</td><td class="r">${g.cr ? YJ.rs(g.cr) : ''}</td></tr>`).join('');
    const paper = `<div class="paper">${YJ.paperHead('Mill Bill')}
      <div class="pp-meta"><div><div class="pp-lbl">Mill</div><div class="pp-party">${esc(m.name || '')}</div><div>${esc([m.address, m.city].filter(Boolean).join(', '))}</div><div>${m.gstin ? 'GSTIN ' + esc(m.gstin) : ''}${m.pan ? ' · PAN ' + esc(m.pan) : ''}</div></div>
      <div class="pp-right"><div><span class="pp-lbl">Bill No</span>${esc(b.bill_no)}</div><div><span class="pp-lbl">Bill Date</span>${YJ.dmy(b.bill_date)}</div><div><span class="pp-lbl">Due Date</span>${YJ.dmy(b.due_date)}</div><div><span class="pp-lbl">Basis</span>${b.basis === 'finish' ? 'Finish Mtr' : 'Grey Mtr'}</div></div></div>
      <table class="pp-tbl"><thead><tr><th>Challan</th><th>Date</th><th class="r">Sent Mtr</th><th class="r">Received Mtr</th><th class="r">Bill Mtr</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>${links}</tbody></table>
      <table class="pp-tbl" style="margin-top:12px"><tbody>
        <tr><td>Taxable value</td><td class="r">${YJ.rs(b.taxable)}</td></tr>
        <tr><td>GST ${YJ.pct(b.gst_bp)} (CGST ${YJ.rs(b.cgst)} · SGST ${YJ.rs(b.sgst)} · IGST ${YJ.rs(b.igst)})</td><td class="r">${YJ.rs(b.gst)}</td></tr>
        <tr><td>Round off</td><td class="r">${YJ.rs(b.round_off)}</td></tr>
        <tr class="pp-tot"><td>Bill total</td><td class="r">${YJ.rs(b.total)}</td></tr>
        <tr><td>Less TDS ${b.tds ? esc(b.tds_section || '') : ''}</td><td class="r">${YJ.rs(b.tds)}</td></tr>
        <tr><td>Less shortage debit note</td><td class="r">${YJ.rs(b.dn_amount)}</td></tr>
        <tr class="pp-cb"><td>Net payable</td><td class="r">Rs ${YJ.rs(b.net_payable)}</td></tr>
      </tbody></table>
      <div class="pp-words">${esc(C.amountInWords(b.net_payable))}</div>
      ${dns ? `<div class="pp-sum"><span>Debit notes on this bill</span></div><table class="pp-tbl"><thead><tr><th>DN No</th><th>Date</th><th>Challan</th><th class="r">Amount</th></tr></thead><tbody>${dns}</tbody></table>` : ''}
      <div class="pp-sum"><span>Ledger entries</span></div>
      <table class="pp-tbl"><thead><tr><th>Date</th><th>Voucher</th><th>Ledger</th><th class="r">Dr</th><th class="r">Cr</th></tr></thead><tbody>${gl || '<tr><td colspan="5">No entry</td></tr>'}</tbody></table>
      ${YJ.paperFoot('Mill bill · ' + (b.cancelled ? 'cancelled' : 'entered ' + YJ.dmy(b.bill_date)))}</div>`;
    const canEdit = YJ.canWrite() && !b.cancelled;
    const dnPaper = v.debit_notes.map(n => `<div class="paper">${YJ.paperHead('Debit Note')}
        <div class="pp-meta"><div><div class="pp-lbl">To</div><div class="pp-party">${esc(m.name || '')}</div></div>
        <div class="pp-right"><div><span class="pp-lbl">DN No</span>${esc(n.dn_no)}</div><div><span class="pp-lbl">Date</span>${YJ.dmy(n.date)}</div></div></div>
        <table class="pp-tbl"><thead><tr><th>Against</th><th>Reason</th><th class="r">Amount</th></tr></thead><tbody><tr><td>${esc(b.bill_no)} · ${esc(n.challan_no || '')}</td><td>${esc(n.reason || 'Shortage above allowed')}</td><td class="r">${YJ.rs(n.total)}</td></tr></tbody></table>
        <div class="pp-words">${esc(C.amountInWords(n.total))}</div>${YJ.paperFoot()}</div>`).join('');
    const extra = (canEdit ? '<button data-act="edit">Edit</button><button data-act="cancel" class="b-red">Cancel Bill</button>' : '')
      + (v.debit_notes.length ? '<button data-act="dn">Print Debit Note</button>' : '')
      + (b.open_bill_id && b.pending > 0 ? '<button data-act="pay">Pay</button>' : '');
    const text = `Mill bill ${b.bill_no} dated ${YJ.dmy(b.bill_date)}: Rs ${YJ.rs(b.net_payable)} net payable${b.due_date ? ', due ' + YJ.dmy(b.due_date) : ''}. Yamuna Ji Creation`;
    let dlg = null;
    dlg = YJ.paper(paper, { title: 'Mill Bill ' + b.bill_no, extra, wa: { phone: m.phone, text }, actions: {
      edit: () => { YJ.closeDialog(); openBill(id, reload); },
      cancel: async () => {
        const reason = await YJ.ask('Cancel mill bill ' + b.bill_no, { label: 'Reason for cancelling', required: true });
        if (!reason) return;
        if (!(await YJ.confirm('The bill, its ledger entries and its shortage debit notes are removed. The challans become billable again.', { ok: 'Cancel bill', danger: true }))) return;
        await YJ.post('mill-bills/' + id + '/cancel', { reason });
        YJ.closeDialog(); YJ.toast('Bill ' + b.bill_no + ' cancelled'); if (reload) reload();
      },
      dn: () => YJ.printPaper(dnPaper),
      pay: () => { YJ.run('payment.new', { party_id: b.party_id, bill_ids: [b.open_bill_id] }); }
    } });
    return dlg;
  }

  /* ======================================================================== CHECKING / GRADING */
  YJ.screen('fabric/checking', { title: 'Checking / Grading', render: renderChecking });

  async function renderChecking(el, ctx) {
    const d = await YJ.get('checking', { from: ctx.period.from, to: ctx.period.to });
    const st = ctx.state; st.tab = st.tab || 'pending'; st.q = st.q || '';
    LIVE = ctx.reload;
    const reload = ctx.reload;
    ctx.actions({
      start: id => { const p = d.pending.find(x => x.id === id); if (p) openChecking(reload, p.type, p.receipt_id); },
      view: id => openCheckView(id, reload),
      xls: () => YJ.exportExcel('Checking', 'chk-tbl')
    });
    ctx.draw(() => {
      const k = d.kpi;
      const kpis = [
        { l: 'Checking pending', v: k.pending_rolls + ' <em>rolls</em>', s: YJ.mtr(k.pending_mtr) + ' mtr · ' + k.pending_lots + ' lots', c: 'c-org', go: '' },
        { l: 'Checked today', v: k.today_rolls + ' <em>rolls</em>', s: YJ.mtr(k.today_mtr) + ' mtr', c: 'c-grn', go: '' },
        { l: 'Fresh %', v: k.fresh_bp == null ? '—' : YJ.pct(k.fresh_bp), s: 'of checked metres', c: 'c-blu', go: '' },
        { l: 'Second + Damage %', v: k.bad_bp == null ? '—' : YJ.pct(k.bad_bp), s: 'of checked metres', c: 'c-red', go: '' },
        { l: 'Gain / Loss mtr', v: YJ.mtr(k.gain_mtr) + ' / ' + YJ.mtr(k.loss_mtr), s: 'checked minus received', c: 'c-amb', go: '' }
      ];
      const q = st.q;
      const pend = d.pending.filter(p => YJ.hit(q, p.lot_no, p.party_name, p.challan_no, p.quality_name)).map(p => ({ ...p, cls: '' }));
      const done = d.rows.filter(r => YJ.hit(q, r.lot_no, r.party_name, r.challan_no, r.check_no, r.checker));
      const rows = st.tab === 'pending' ? pend : st.tab === 'done' ? done : [...pend, ...done];
      const tabs = [['pending', 'Checking pending', d.pending.length], ['done', 'Checked', d.rows.filter(r => !r.cancelled).length], ['all', 'All', d.pending.length + d.rows.length]];
      const cols = [
        { k: 'lot', l: 'RFD Lot', v: r => r.lot_no, r: r => `<span class="lnk">${esc(r.lot_no)}</span>` },
        { k: 'party', l: 'Mill / Jobber', v: r => r.party_name || '', r: r => esc(r.party_name || '') },
        { k: 'q', l: 'Quality', v: r => r.quality_name || '', r: r => esc(r.quality_name || '') },
        { k: 'rolls', l: 'Rolls', n: 1, v: r => r.rolls, r: r => r.rolls },
        { k: 'recv', l: 'Received Mtr', n: 1, v: r => r.received_mtr, r: r => YJ.mtr(r.received_mtr) },
        { k: 'chk', l: 'Checked Mtr', n: 1, v: r => r.checked_mtr == null ? -1 : r.checked_mtr, r: r => r.checked_mtr == null ? '<span class="note">—</span>' : YJ.mtr(r.checked_mtr) },
        { k: 'gl', l: 'Gain / Loss', n: 1, v: r => r.diff_mtr == null ? 0 : r.diff_mtr, r: r => r.diff_mtr == null ? '<span class="note">—</span>' : `<span class="${r.diff_mtr < 0 ? 'mbc-neg' : r.diff_mtr > 0 ? 'mbc-pos' : ''}">${r.diff_mtr > 0 ? '+' : ''}${YJ.mtr(r.diff_mtr)}</span>` },
        { k: 'fr', l: 'Fresh', n: 1, v: r => r.fresh_mtr || 0, r: r => r.checked_mtr == null ? '' : YJ.mtr(r.fresh_mtr) },
        { k: 'sc', l: 'Second', n: 1, v: r => r.second_mtr || 0, r: r => r.checked_mtr == null ? '' : YJ.mtr(r.second_mtr) },
        { k: 'dm', l: 'Damage', n: 1, v: r => r.damage_mtr || 0, r: r => r.checked_mtr == null ? '' : YJ.mtr(r.damage_mtr) },
        { k: 'cu', l: 'Cut-piece', n: 1, v: r => r.cut_mtr || 0, r: r => r.checked_mtr == null ? '' : YJ.mtr(r.cut_mtr) },
        { k: 'by', l: 'Checker', v: r => r.checker || '', r: r => esc(r.checker || '') },
        { k: 'st', l: 'Status', v: r => r.status, r: r => YJ.status(r.status) },
        { k: 'a', l: '', x: false, r: r => r.status === 'Pending'
          ? `<div class="acts"><button class="b-ind" data-act="start" data-id="${esc(r.id)}">Start Checking</button></div>`
          : `<div class="acts"><button data-act="view" data-id="${esc(r.id)}">View</button></div>` }
      ];
      el.innerHTML = YJ.kpis(kpis, 'six')
        + `<div class="tool card">${YJ.seg('tab', tabs, st.tab)}${YJ.search('q', st.q, 'Search RFD lot, mill, challan, checker')}
           <div class="acts"><button data-act="xls">Excel</button></div></div>`
        + `<div class="card">${YJ.table('chk-tbl', cols, rows.map(r => ({ ...r, cls: r.cancelled ? 'mbc-cancel' : '' })), { empty: 'Nothing waits for checking. Every mill receive is checked here.', dense: true, max: '62vh' })}</div>`
        + `<p class="note" style="margin-top:8px">Checked metres decide the final stock. Gain or loss against the received metres moves the stock. Second and Damage need a defect reason.</p>`;
    });
  }

  // a checking popup: header on the left, roll grid on the right. Used for a new checking (from a pending lot) and for an edit.
  async function openChecking(reload, type, receiptId, editId) {
    if (!YJ.canWrite()) { YJ.toast('Your role can only view'); return; }
    const isJob = type === 'job';
    const q = { [isJob ? 'job_receipt_id' : 'receipt_id']: receiptId, checking_id: editId || '' };
    const src = await YJ.get('checking/rolls', q);
    const cur = editId ? await YJ.get('checking/' + editId) : null;
    const byRoll = cur ? new Map(cur.lines.map(l => [l.roll_id, l])) : new Map();
    const gOpts = YJ.opts(YJ.boot.godowns || [], cur ? cur.checking.godown_id : src.godown_id, null, '— none —');
    const rOpts = YJ.opts(YJ.boot.racks || [], cur ? cur.checking.rack_id : src.rack_id, r => r.name, '— none —');
    const recvOf = r => r.received_mtr;
    const rowsHtml = (src.rolls || []).map(r => {
      const l = byRoll.get(r.id);
      const chk = l ? l.checked_mtr : recvOf(r);
      const grade = l ? l.grade : 'fresh';
      return `<tr data-id="${esc(r.id)}" data-recv="${recvOf(r)}">
        <td><b>${esc(r.roll_no)}</b></td>
        <td class="n">${YJ.mtr(recvOf(r))}</td>
        <td class="n"><input class="mbc-in" name="checked_mtr" data-t="mtr" inputmode="decimal" value="${YJ.inVal(chk)}"></td>
        <td class="n"><span data-diff></span></td>
        <td><select class="mbc-sel" name="grade">${GRADES.map(([v, t]) => `<option value="${v}" ${v === grade ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
        <td><input class="mbc-def" name="defect" maxlength="200" value="${esc(l ? l.defect || '' : '')}" placeholder="needed for Second / Damage"></td>
        <td><select class="mbc-sel" name="responsible">${RESP.map(([v, t]) => `<option value="${v}" ${l && l.responsible === v ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
      </tr>`; }).join('');
    const title = (cur ? 'Edit Checking ' + cur.checking.check_no : 'Start Checking') + ' · ' + esc(src.party_name || '') ;
    const html = `<div class="dlg">
      <div class="head2"><div><h2>${title}</h2><p class="note">${isJob ? 'Job re-check' : 'Mill receive checking'}: weigh each roll, give its grade. Final metres are the checked metres.</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid">
        <div class="yjleft">
          <div class="fgrid" data-head>
            <label>RFD Lot <input value="${esc(src.lot_no)}" readonly class="auto"></label>
            <label>Mill Challan <input value="${esc(src.challan_no)}" readonly class="auto"></label>
            <label>Date <input type="date" name="date" value="${esc(cur ? cur.checking.date : YJ.today())}" max="${YJ.today()}"></label>
            <label>Checker <input name="checker" maxlength="80" value="${esc(cur ? cur.checking.checker || '' : '')}" placeholder="who checked"></label>
            <label>Godown <select name="godown_id">${gOpts}</select></label>
            <label>Rack <select name="rack_id">${rOpts}</select></label>
            <label class="w2">Remarks <input name="remarks" maxlength="500" value="${esc(cur ? cur.checking.remarks || '' : '')}"></label>
          </div>
          <div class="card pad" style="margin-top:10px"><div class="yjtotals" data-totals></div></div>
        </div>
        <div class="yjright">
          <div class="card">
            <div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Rolls</h3><span class="note">${(src.rolls || []).length} rolls</span></div>
            <div class="scroll" style="max-height:48vh"><table><thead><tr><th>Roll No</th><th class="n">Received</th><th class="n">Checked Mtr</th><th class="n">Gain / Loss</th><th>Grade</th><th>Defect Reason</th><th>Responsible</th></tr></thead>
              <tbody data-rolls>${rowsHtml || '<tr><td colspan="7" class="c note">No roll is waiting in this lot.</td></tr>'}</tbody></table></div>
          </div>
        </div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot acts"><button data-close>Cancel</button><button class="b-grn" data-act="save">${cur ? 'Save Changes' : 'Save Checking'}</button></div>
    </div>`;
    const d = YJ.dialog(html, { cls: 'big', onInput: x => paint(x), actions: { save: (b, x) => YJ.busy(b, async () => {
      const body = collect(x);
      const res = cur ? await YJ.put('checking/' + editId, body) : await YJ.post('checking', body);
      YJ.closeDialog();
      YJ.toast('Saved ' + res.check_no + ' · ' + YJ.mtr(res.checked_mtr) + ' mtr checked' + (res.cost_rate != null ? ' · cost Rs ' + YJ.rate(res.cost_rate) + '/mtr' : ''));
      if (reload) reload();
    }) } });
    function collect(x) {
      const head = YJ.formData($('[data-head]', x));
      const lines = $$('tr[data-id]', x).map(tr => { const v = YJ.formData(tr); return { roll_id: tr.dataset.id, checked_mtr: v.checked_mtr, grade: v.grade, defect: v.defect, responsible: v.responsible }; });
      const body = { ...head, type: isJob ? 'job' : 'mill', lines };
      if (isJob) body.job_receipt_id = receiptId; else body.receipt_id = receiptId;
      return body;
    }
    // gain / loss per roll and the totals, from the integers in the grid (no money here)
    function paint(x) {
      let recv = 0, chk = 0, fresh = 0, second = 0, damage = 0, cut = 0, gain = 0, loss = 0;
      $$('tr[data-id]', x).forEach(tr => {
        const rv = Number(tr.dataset.recv) || 0, inp = tr.querySelector('input[name=checked_mtr]'), v = YJ.formData(tr);
        const c2 = Number.isFinite(v.checked_mtr) ? v.checked_mtr : 0; const diff = c2 - rv;
        recv += rv; chk += c2;
        const g = tr.querySelector('select[name=grade]').value;
        if (g === 'fresh') fresh += c2; else if (g === 'second') second += c2; else if (g === 'damage') damage += c2; else cut += c2;
        if (diff > 0) gain += diff; if (diff < 0) loss += -diff;
        const dc = tr.querySelector('[data-diff]');
        if (dc) dc.innerHTML = `<span class="${diff < 0 ? 'mbc-neg' : diff > 0 ? 'mbc-pos' : ''}">${diff > 0 ? '+' : ''}${YJ.mtr(diff)}</span>`;
        void inp;
      });
      const pct = (a, b) => b ? YJ.pct(C.mulDiv(a, 10000, b)) : '—';
      $('[data-totals]', x).innerHTML = `<span>Received <b>${YJ.mtr(recv)}</b></span><span>Checked <b>${YJ.mtr(chk)}</b></span>
        <span>Gain <b class="mbc-pos">${YJ.mtr(gain)}</b></span><span>Loss <b class="mbc-neg">${YJ.mtr(loss)}</b></span>
        <span>Fresh <b>${YJ.mtr(fresh)}</b> · ${pct(fresh, chk)}</span><span>Second <b>${YJ.mtr(second)}</b></span>
        <span>Damage <b>${YJ.mtr(damage)}</b> · ${pct(damage, chk)}</span><span>Cut-piece <b>${YJ.mtr(cut)}</b></span>`;
    }
    paint(d);
  }

  // checking view: the rolls and their grades, cut, labels, re-process, cancel
  async function openCheckView(id, reload) {
    const v = await YJ.get('checking/' + id);
    const k = v.checking, canW = YJ.canWrite() && !k.cancelled;
    const damaged = v.lines.filter(l => l.grade === 'damage').map(l => l.roll_id);
    const rows = v.lines.map(l => `<tr>
        <td><b>${esc(l.roll.roll_no)}</b></td>
        <td class="c">${esc(GRADES.find(g => g[0] === l.grade)?.[1] || l.grade)}</td>
        <td class="n">${YJ.mtr(l.received_mtr)}</td>
        <td class="n">${YJ.mtr(l.checked_mtr)}</td>
        <td class="n"><span class="${l.diff_mtr < 0 ? 'mbc-neg' : l.diff_mtr > 0 ? 'mbc-pos' : ''}">${l.diff_mtr > 0 ? '+' : ''}${YJ.mtr(l.diff_mtr)}</span></td>
        <td>${esc(l.defect || '')}</td><td>${esc(RESP.find(r => r[0] === (l.responsible || ''))?.[1] || '—')}</td>
        <td><div class="acts">${canW && l.roll.status === 'free' && l.roll.mtr > 1 ? `<button data-act="cut" data-id="${esc(l.roll.id)}">Cut Roll</button>` : ''}</div></td>
      </tr>`).join('');
    const cutRows = v.cut_rolls.map(r => `<tr><td>${esc(r.roll_no)}</td><td>${esc(GRADES.find(g => g[0] === r.grade)?.[1] || '')}</td><td class="n">${YJ.mtr(r.mtr)}</td></tr>`).join('');
    const cost = v.cost && YJ.canMoney() ? `<p class="note">Cost per metre of this lot: Rs ${YJ.rate(v.cost.rate)} (grey ${YJ.rs(v.cost.grey_value)} + process ${YJ.rs(v.cost.charges)} − debit notes ${YJ.rs(v.cost.debit_notes)}) ÷ ${YJ.mtr(v.cost.good_mtr)} good mtr${v.cost.provisional ? ' · process charge not yet billed: estimated' : ''}</p>` : '';
    const html = `<div class="dlg">
      <div class="head2"><div><h2>${esc(k.check_no)} · ${esc(k.lot_no)}${k.cancelled ? ' <span class="chip rt-mut">Cancelled</span>' : ''}</h2>
      <p class="note">${esc(k.party_name)} · challan ${esc(k.challan_no)} · ${YJ.dmy(k.date)} · checker ${esc(k.checker || '—')}</p></div><button data-close class="xs">Close</button></div>
      <div class="kpis six" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="kpi card"><small>Rolls</small><b>${k.roll_count}</b><span></span></div>
        <div class="kpi card"><small>Received</small><b>${YJ.mtr(k.received_mtr)} <em>mtr</em></b><span></span></div>
        <div class="kpi card c-grn"><small>Checked</small><b>${YJ.mtr(k.checked_mtr)} <em>mtr</em></b><span></span></div>
        <div class="kpi card c-amb"><small>Gain / Loss</small><b>${YJ.mtr(k.diff_mtr)} <em>mtr</em></b><span></span></div>
      </div>
      <div class="scroll" style="max-height:44vh"><table><thead><tr><th>Roll No</th><th>Grade</th><th class="n">Received</th><th class="n">Checked</th><th class="n">Gain / Loss</th><th>Defect</th><th>Responsible</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      ${cutRows ? `<h3 style="font-size:14px;margin:12px 0 4px">Cut pieces</h3><div class="scroll"><table><thead><tr><th>Roll No</th><th>Grade</th><th class="n">Mtr</th></tr></thead><tbody>${cutRows}</tbody></table></div>` : ''}
      ${cost}
      <p class="yjerr" data-err></p>
      <div class="foot acts">
        ${canW ? '<button data-act="edit">Edit</button>' : ''}
        <button data-act="labels">Print Labels</button>
        ${canW && damaged.length && YJ.has('mill_challan.new') ? '<button data-act="reproc">Re-process to Mill</button>' : ''}
        ${canW ? '<button class="b-red" data-act="cancel">Cancel Checking</button>' : ''}
        <button data-close>Close</button>
      </div></div>`;
    YJ.dialog(html, { cls: 'big', actions: {
      edit: () => { YJ.closeDialog(); if (k.type === 'job') openChecking(reload, 'job', k.job_receipt_id, id); else openChecking(reload, 'mill', k.receipt_id, id); },
      labels: () => printLabels({ checking_id: id }),
      cut: async (b) => {
        const rid = b.dataset.id, roll = v.lines.find(l => l.roll.id === rid).roll;
        const txt = await YJ.ask('Cut roll ' + roll.roll_no + ' (' + YJ.mtr(roll.mtr) + ' mtr): metres of the first piece', { label: 'First piece (mtr)', required: true });
        if (txt == null) return;
        const keep = C.toMtr(String(txt).trim());
        if (!Number.isFinite(keep)) { YJ.toast('Type the metres, e.g. 25.50'); return; }
        const r = await YJ.post('checking/cut', { roll_id: rid, keep_mtr: keep });
        YJ.toast('Cut: ' + roll.roll_no + ' and ' + r.roll_no); YJ.closeDialog(); if (reload) reload();
      },
      reproc: () => YJ.run('mill_challan.new', { roll_ids: damaged }),
      cancel: async () => {
        const reason = await YJ.ask('Cancel checking ' + k.check_no, { label: 'Reason', required: true });
        if (!reason) return;
        if (!(await YJ.confirm('The rolls go back to checking pending, and their metres leave finish stock.', { ok: 'Cancel checking', danger: true }))) return;
        await YJ.post('checking/' + id + '/cancel', { reason });
        YJ.closeDialog(); YJ.toast('Checking ' + k.check_no + ' cancelled'); if (reload) reload();
      }
    } });
  }

  // label sheet: one barcode per roll (Code 128 of the roll number), printed on A4
  async function printLabels(q) {
    const res = await YJ.get('checking/labels', q);
    if (!res.rolls.length) { YJ.toast('No roll to print'); return; }
    await YJ.lib('bc');
    const cells = res.rolls.map(r => `<div class="mbc-lab"><b>${esc(r.roll_no)}</b><svg data-bc="${esc(r.barcode || r.roll_no)}"></svg>
        <div>${esc(r.quality_name || '')}${r.width ? ' · ' + esc(r.width) : ''}</div>
        <div>${esc(r.colour_name || r.colour_text || '')}${r.design_no ? ' · ' + esc(r.design_no) : ''}</div>
        <div><b>${YJ.mtr(r.mtr)}</b> mtr · ${esc(GRADES.find(g => g[0] === r.grade)?.[1] || '')}</div>
        <div>${esc(r.godown_name || '')}${r.rack_name ? ' / ' + esc(r.rack_name) : ''}</div></div>`).join('');
    const sheet = `<div class="paper">${YJ.paperHead('Roll Labels')}<div class="mbc-labels">${cells}</div></div>`;
    const dlg = YJ.paper(sheet, { title: 'Roll labels (' + res.rolls.length + ')' });
    dlg.querySelectorAll('svg[data-bc]').forEach(svg => { try { window.JsBarcode(svg, svg.dataset.bc, { format: 'CODE128', displayValue: false, height: 38, margin: 0, width: 1.3 }); } catch (e) { /* keep the text */ } });
  }

  /* other areas open these popups through YJ.run */
  YJ.action('mill_bill.new', a => openBill('', reloadNow, { challan_ids: (a && a.challan_ids) || [] }));
  YJ.action('mill_bill.view', a => openView(a.id, reloadNow));
  YJ.action('checking.start', a => { if (a.job_receipt_id) openChecking(reloadNow, 'job', a.job_receipt_id); else openChecking(reloadNow, 'mill', a.receipt_id); });
  YJ.action('checking.view', a => openCheckView(a.id, reloadNow));
  // the cross-area open of a mill bill (dashboard, purchase bills) goes to the bill view
})();
