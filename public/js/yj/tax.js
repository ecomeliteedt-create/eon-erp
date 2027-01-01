/* YJ screens: tax (Finance > GST, TDS, MSME). Same look as the approved mockup (yj-ui-tax): KPI cards, tool bar, tab row, table.
   Data comes from /api/yj/gst, /api/yj/tds, /api/yj/msme. Read yj/CONTRACT.md. Only window.YJ helpers and EON / YJ classes. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ, C = YJ.calc;
  const sum = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);
  const nw = h => `<span style="white-space:nowrap">${h}</span>`;
  const money = v => (YJ.canMoney() ? YJ.rs(v) : '—');
  const chip = (t, c) => YJ.chip(t, c);
  const RES = { matched: ['Matched', 'rt-grn'], mismatch: ['Amount mismatch', 'rt-amb'], not_in_2b: ['In books not in 2B', 'rt-red'], not_in_books: ['In 2B not in books', 'rt-ch'] };
  const ITC = { Returned: 'rt-grn', 'In limit': 'rt-ch', '300+ days': 'rt-amb', 'Past 1 year': 'rt-red' };
  const MS = { 'In time': 'rt-grn', Near: 'rt-amb', Crossed: 'rt-red' };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabel = m => MON[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
  const period = ctx => ({ from: ctx.period.from, to: ctx.period.to });
  const cache = {};
  // one GET per (name, params); every save clears them
  const load = (name, path, params) => { const k = name + '|' + JSON.stringify(params || {}); if (!cache[k]) cache[k] = YJ.get(path, params); return cache[k]; };
  const flush = () => { Object.keys(cache).forEach(k => delete cache[k]); };
  const readFile = f => new Promise((res, rej) => { const r = new FileReader(); r.onerror = () => rej(new Error('Could not read the file')); r.onload = () => res(String(r.result || '')); r.readAsText(f); });
  const ddmmyyyy = s => { const m = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(String(s || '').trim()); return m ? m[3] + '-' + m[2] + '-' + m[1] : /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : ''; };
  const toP = v => { const x = String(v == null ? '' : v).replace(/[,\s]/g, ''); return x === '' ? 0 : C.toPaise(x) || 0; };
  const download = (name, obj) => YJ.saveBlob(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }), name);
  const yesNo = (v) => (v ? 1 : 0);

  // GSTR-2B (portal JSON): data.docdata.b2b[] -> inv[] -> items[]
  // F20-001: the return month the file is for (data.rtnprd, MMYYYY), as YYYY-MM. '' when the file does not say.
  let file2bPeriod = '';
  function parse2b(text) {
    let j; try { j = JSON.parse(text); } catch (e) { throw new Error('This file is not a GSTR-2B JSON file'); }
    const b2b = (j.data && j.data.docdata && j.data.docdata.b2b) || j.b2b || [];
    if (!Array.isArray(b2b) || !b2b.length) throw new Error('No B2B invoices found in this file');
    const rp = /^(\d{2})(\d{4})$/.exec(String((j.data && j.data.rtnprd) || '').trim());
    file2bPeriod = rp ? rp[2] + '-' + rp[1] : '';
    const rows = [];
    for (const sup of b2b) for (const inv of sup.inv || []) {
      const it = (inv.items || []).map(x => x.itm_det || x.itc || x);
      const pick = k => it.reduce((s, x) => s + (Number(x[k]) || 0), 0);
      const cgst = Math.round(pick('camt') * 100), sgst = Math.round(pick('samt') * 100), igst = Math.round(pick('iamt') * 100);
      const val = Math.round((Number(inv.val) || 0) * 100);
      const taxable = it.length ? Math.round(pick('txval') * 100) : val - cgst - sgst - igst;
      rows.push({ supplier_gstin: sup.ctin, supplier_name: sup.trdnm || '', invoice_no: String(inv.inum || ''), invoice_date: ddmmyyyy(inv.dt || inv.idt), taxable, cgst, sgst, igst, total: val || taxable + cgst + sgst + igst });
    }
    return rows;
  }
  // 26AS export as CSV or tab text with a header line (deductor name, TAN, PAN, section, amount paid, tax deducted, date)
  function parse26as(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) throw new Error('The 26AS file has no rows');
    const sep = lines[0].includes('\t') ? '\t' : ',';
    const head = lines[0].split(sep).map(h => h.trim().toLowerCase());
    const col = (...names) => head.findIndex(h => names.some(n => h.includes(n)));
    const iName = col('name'), iTan = col('tan'), iPan = col('pan'), iSec = col('section'), iPaid = col('paid', 'amount'), iTds = col('tax', 'tds'), iDate = col('date');
    if (iPaid < 0 || iTds < 0) throw new Error('Columns for amount paid and tax deducted were not found in the file');
    return lines.slice(1).map(l => l.split(sep).map(x => x.trim().replace(/^"|"$/g, ''))).map(f => ({
      deductor_name: iName >= 0 ? f[iName] : '', deductor_tan: iTan >= 0 ? f[iTan] : '', deductor_pan: iPan >= 0 ? f[iPan] : '', section: iSec >= 0 ? f[iSec] : '',
      amount_paid: toP(f[iPaid]), tds: toP(f[iTds]), date: iDate >= 0 ? ddmmyyyy(f[iDate]) : ''
    })).filter(r => r.amount_paid || r.tds);
  }

  /* =================== GST (Finance > GST) =================== */
  YJ.screen('finance/gst', {
    title: 'GST', roles: ['owner', 'accountant', 'viewer'],
    async render(el, ctx) {
      const st = ctx.state, p = period(ctx);
      if (!st.tab) st.tab = 'gstr1';
      if (ctx.query.tab) st.tab = ctx.query.tab;
      if (ctx.query.f === 'irn') { st.irnOnly = true; st.g1 = 'b2b'; }
      if (ctx.query.res) st.res = ctx.query.res === 'mis' ? 'mis' : ctx.query.res;
      if (st.g1 == null) st.g1 = 'b2b'; if (st.q == null) st.q = ''; if (st.party == null) st.party = ''; if (st.res == null) st.res = 'all'; if (st.irnOnly == null) st.irnOnly = false;
      const [sm, g1, g3, tb, ei, i4, rev] = await Promise.all([
        load('sum', 'gst/summary', p), load('g1', 'gst/gstr1', p), load('g3', 'gst/gstr3b', p), load('2b', 'gst/2b', p),
        load('ei', 'gst/einvoice', p), load('itc', 'gst/itc04', p), load('rev', 'gst/reversal', { asOn: p.to })]);
      const co = YJ.boot.company || {}, canEdit = ['owner', 'accountant'].includes(YJ.role());
      const redraw = () => ctx.draw(build);
      let btnMatch = null, fileIn = null;
      const hit = (...v) => YJ.hit(st.q, ...v);
      const partyOk = name => !st.party || name === st.party;
      const partyNames = [...new Set([...g1.rows.map(r => r.party_name), ...tb.rows.map(r => r.party_name), ...i4.rows.map(r => r.party_name), ...rev.rows.map(r => r.party_name)].filter(Boolean))].sort();
      const TABS = [['gstr1', 'GSTR-1'], ['gstr3b', 'GSTR-3B'], ['hsn', 'HSN Summary'], ['2b', '2B Reconciliation', tb.rows.filter(r => r.result !== 'matched').length],
        ['einv', 'E-invoice / E-way Register'], ['itc04', 'ITC-04'], ['rev', '180-day Reversal', rev.rows.length]];

      ctx.actions({
        upload: () => fileIn.click(),
        match: async () => {
          await YJ.busy(btnMatch, async () => {
            const r = await YJ.post('gst/2b/match', p); flush();
            YJ.toast('Match done: ' + r.matched + ' matched, ' + r.mismatch + ' amount mismatch, ' + r.not_in_2b + ' not in 2B, ' + r.not_in_books + ' not in books');
            ctx.reload();
          });
        },
        json: async () => { try { const j = await YJ.get('gst/gstr1-json', p); download('GSTR1-' + (co.code || 'YJ') + '-' + j.period + '.json', j); } catch (e) { YJ.error(e); } },
        xls: () => YJ.exportExcel('GST ' + st.tab, 'gst-tbl'),
        print: () => YJ.exportPdf('GST ' + st.tab, 'gst-tbl', undefined, { landscape: true, sub: ctx.period.label }),
        irnonly: () => { st.irnOnly = !st.irnOnly; redraw(); },
        view: (id, btn) => YJ.run(btn.dataset.type || 'invoice.view', { id }),
        wa: id => {
          const r = tb.rows.find(x => x.key === id); if (!r) return;
          const party = YJ.parties().find(x => x.name === r.party_name);
          YJ.whatsapp(party ? party.phone : '', 'Namaste. Bill ' + r.inv + ' dated ' + YJ.dmy(r.date) + ' is not in our GSTR-2B for the period. Please check and upload it on the portal. Thank you.');
        },
        enter: () => YJ.go('purchase/bills')
      });
      el.addEventListener('change', async e => {
        if (e.target === fileIn) {
          const f = fileIn.files && fileIn.files[0]; if (!f) return;
          try {
            const rows = parse2b(await readFile(f));
            // F20-001: import under the file's own return month. The screen's end month replaced another month's lines when both were imported in the same month.
            const r = await YJ.post('gst/2b/import', { period: file2bPeriod || ctx.period.to.slice(0, 7), rows }); flush();
            YJ.toast('GSTR-2B imported: ' + r.lines + ' invoices. Press Match.'); ctx.reload();
          } catch (er) { YJ.error(er); }
          fileIn.value = '';
        } else if (e.target.matches('[data-gparty]')) { st.party = e.target.value; redraw(); }
      });

      // footer of a table: 'Total' under the first column, sums under the money columns (by column key)
      const footFor = (cols, rows, signed) => cols.map((c, i) => {
        if (i === 0) return 'Total';
        const f = { tx: r => (signed ? r.sign : 1) * r.taxable, cg: r => (signed ? r.sign : 1) * r.cgst, sg: r => (signed ? r.sign : 1) * r.sgst, ig: r => (signed ? r.sign : 1) * r.igst, tot: r => (signed ? r.sign : 1) * r.total }[c.k];
        return f ? YJ.rs(sum(rows, f)) : '';
      });
      const kpis = () => YJ.kpis([
        { l: 'Output GST', v: YJ.money(sm.out_gst), s: 'on sales of Rs ' + money(sm.out_taxable), c: 'c-blu', go: 'finance/gst?tab=gstr1' },
        { l: 'Input GST (ITC)', v: YJ.money(sm.itc_gst), s: 'as per books', c: 'c-grn', go: 'finance/gst?tab=gstr3b' },
        { l: 'Net Payable', v: YJ.money(sm.net_payable), s: 'Output − ITC', c: 'c-ind', go: 'finance/gst?tab=gstr3b' },
        { l: 'IRN Pending', v: sm.irn_pending + ' <em>docs</em>', s: 'shown red in GSTR-1', c: 'c-red', go: 'finance/gst?tab=gstr1&f=irn' },
        { l: '2B mismatch', v: sm.twob_mismatch + ' <em>bills</em>', s: 'GST difference Rs ' + money(sm.twob_diff), c: 'c-amb', go: 'finance/gst?tab=2b&res=mis' },
        { l: '180-day reversal', v: YJ.money(sm.reversal_itc), s: sm.reversal_count + ' supplier bills', c: 'c-org', go: 'finance/gst?tab=rev' }]);
      const kpiMoneyHidden = h => (YJ.canMoney() ? h : h.replace(/Rs <i>[^<]*<\/i>/g, '—'));

      function docCols(first, withRef) {
        const typeOf = r => (r.kind === 'Invoice' ? 'invoice.view' : r.kind === 'Credit Note' ? 'credit_note.view' : 'interest_note.view');
        const cols = [first,
          { k: 'date', l: 'Date', v: r => r.date, r: r => nw(YJ.dmy(r.date)) },
          { k: 'party', l: 'Customer', v: r => r.party_name, r: r => esc(r.party_name) },
          { k: 'g', l: 'GSTIN', v: r => r.gstin, r: r => esc(r.gstin || '—') },
          { k: 'hsn', l: 'HSN', v: r => r.hsn, r: r => esc(r.hsn || '') },
          { k: 'tx', l: 'Taxable', n: 1, money: 1, v: r => r.taxable, r: r => money(r.taxable) },
          { k: 'cg', l: 'CGST', n: 1, money: 1, v: r => r.cgst, r: r => money(r.cgst) },
          { k: 'sg', l: 'SGST', n: 1, money: 1, v: r => r.sgst, r: r => money(r.sgst) },
          { k: 'ig', l: 'IGST', n: 1, money: 1, v: r => r.igst, r: r => money(r.igst) },
          { k: 'tot', l: 'Total', n: 1, money: 1, v: r => r.total, r: r => money(r.total) },
          { k: 'irn', l: 'IRN', v: r => yesNo(r.irn), r: r => (r.irn ? chip('IRN done', 'rt-grn') : r.irn_missing ? chip('IRN not made', 'rt-red') : chip('Not needed', 'rt-mut')) },
          { k: 'act', l: '', x: false, r: r => `<div class="acts">${r.irn_missing ? `<button class="b-org" data-act="view" data-id="${esc(r.id)}" data-type="${typeOf(r)}" title="Open the document to enter the IRN">IRN</button>` : ''}<button data-act="view" data-id="${esc(r.id)}" data-type="${typeOf(r)}">View</button></div>` }];
        if (withRef) cols.splice(5, 0, { k: 'ref', l: 'Against Invoice', v: r => r.ref, r: r => esc(r.ref || '—') }, { k: 'why', l: 'Reason', v: r => r.reason, r: r => esc(r.reason || '') });
        return cols;
      }
      function gstr1Tab() {
        const q = r => partyOk(r.party_name) && hit(r.no, r.party_name, r.gstin, r.hsn, r.ref, r.reason) && (!st.irnOnly || r.irn_missing);
        const mark = rows => rows.map(r => ({ ...r, cls: r.irn_missing ? 'badrow' : '' }));
        let rows, cols, title;
        if (st.g1 === 'b2c') { rows = mark(g1.b2c.filter(q)); cols = docCols({ k: 'no', l: 'Invoice No', v: r => r.no, r: r => nw(`<b>${esc(r.no)}</b>`) }); title = 'B2C: customers without GSTIN'; }
        else if (st.g1 === 'cdn') { rows = mark(g1.notes.filter(q)); cols = docCols({ k: 'no', l: 'Note No', v: r => r.no, r: r => nw(`<b>${esc(r.no)}</b>`) }, true); title = 'Credit / Debit notes'; }
        else { st.g1 = 'b2b'; rows = mark(g1.b2b.filter(q)); cols = docCols({ k: 'no', l: 'Invoice No', v: r => r.no, r: r => nw(`<b>${esc(r.no)}</b>`) }); title = 'Invoice-wise B2B: customers with GSTIN'; }
        const cnt = arr => arr.filter(q).length;
        const segs = YJ.seg('g1', [['b2b', 'Invoice-wise B2B', cnt(g1.b2b)], ['b2c', 'B2C', cnt(g1.b2c)], ['cdn', 'Credit / Debit notes', cnt(g1.notes)]], st.g1);
        const right = `<div class="acts" style="flex-wrap:wrap">${segs}<button class="${st.irnOnly ? 'b-ind' : ''}" data-act="irnonly">IRN pending only (${g1.irn_missing})</button></div>`;
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">GSTR-1 · ${esc(title)}</h3><p class="note">Outward supplies of the period. A document whose IRN is not made is shown in red.</p></div>${right}</div>`
          + YJ.table('gst-tbl', cols, rows, { foot: footFor(cols, rows, st.g1 === 'cdn'), empty: 'No documents for this filter.' });
      }
      function hsnTab() {
        const rows = g1.hsn.filter(r => hit(r.hsn, r.description));
        const cols = [
          { k: 'hsn', l: 'HSN', v: r => r.hsn, r: r => `<b>${esc(r.hsn)}</b>` },
          { k: 'd', l: 'Description', v: r => r.description, r: r => esc(r.description || '') },
          { k: 'u', l: 'Unit', r: () => 'Mtr' },
          { k: 'qty', l: 'Qty', n: 1, v: r => r.mtr, r: r => YJ.mtr(r.mtr) },
          { k: 'rate', l: 'GST %', n: 1, v: r => r.gst_bp, r: r => YJ.pct(r.gst_bp) },
          { k: 'tx', l: 'Taxable', n: 1, money: 1, v: r => r.taxable, r: r => money(r.taxable) },
          { k: 'cg', l: 'CGST', n: 1, money: 1, v: r => r.cgst, r: r => money(r.cgst) },
          { k: 'sg', l: 'SGST', n: 1, money: 1, v: r => r.sgst, r: r => money(r.sgst) },
          { k: 'ig', l: 'IGST', n: 1, money: 1, v: r => r.igst, r: r => money(r.igst) },
          { k: 'gst', l: 'GST', n: 1, money: 1, v: r => r.gst, r: r => money(r.gst) }];
        const foot = ['Total', '', '', YJ.mtr(sum(rows, r => r.mtr)), '', YJ.rs(sum(rows, r => r.taxable)), YJ.rs(sum(rows, r => r.cgst)), YJ.rs(sum(rows, r => r.sgst)), YJ.rs(sum(rows, r => r.igst)), YJ.rs(sum(rows, r => r.gst))];
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">HSN Summary</h3><p class="note">Sales less credit notes, grouped by HSN and rate. ${esc(g1.hsn_note)}</p></div></div>`
          + YJ.table('gst-tbl', cols, rows, { foot: YJ.canMoney() ? foot : foot.map((x, i) => (i >= 5 ? '—' : x)), empty: 'No sales in this period.' });
      }
      function gstr3bTab() {
        const o = g3.out, i = g3.itc, pay = g3.payable;
        const rows = [{ s: 'Outward supplies', d: 'Invoices − credit notes + debit notes', taxable: o.taxable, cgst: o.cgst, sgst: o.sgst, igst: o.igst, gst: o.gst },
          { s: 'ITC', d: 'Input GST as per purchase bills in the books', taxable: i.taxable, cgst: i.cgst, sgst: i.sgst, igst: i.igst, gst: i.gst },
          { s: 'Payable', d: 'Outward − ITC', taxable: null, cgst: pay.cgst, sgst: pay.sgst, igst: pay.igst, gst: pay.gst }];
        const cols = [{ k: 's', l: 'Part', r: r => `<b>${esc(r.s)}</b>` }, { k: 'd', l: 'From', r: r => esc(r.d) },
          { k: 'tx', l: 'Taxable', n: 1, money: 1, v: r => r.taxable, r: r => (r.taxable == null ? '—' : money(r.taxable)) },
          { k: 'cg', l: 'CGST', n: 1, money: 1, v: r => r.cgst, r: r => money(r.cgst) }, { k: 'sg', l: 'SGST', n: 1, money: 1, v: r => r.sgst, r: r => money(r.sgst) },
          { k: 'ig', l: 'IGST', n: 1, money: 1, v: r => r.igst, r: r => money(r.igst) }, { k: 'gst', l: 'Total GST', n: 1, money: 1, v: r => r.gst, r: r => money(r.gst) }];
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">GSTR-3B</h3><p class="note">Outward, ITC and payable for the period. Filing is done on the portal; this page prepares the data.</p></div></div>`
          + YJ.table('gst-tbl', cols, rows, { empty: '' })
          + `<p class="note" style="padding:10px 14px">The 180-day reversal is in its own tab and is not deducted here. CA to confirm the heads.</p>`;
      }
      function twoBTab() {
        const rows = tb.rows.filter(r => partyOk(r.party_name) && hit(r.party_name, r.gstin, r.inv, r.result_label))
          .filter(r => st.res === 'all' || (st.res === 'mis' ? r.result !== 'matched' : r.result === st.res))
          .map(r => ({ ...r, cls: r.result === 'not_in_2b' ? 'badrow' : '' }));
        const cols = [
          { k: 'p', l: 'Supplier', v: r => r.party_name, r: r => esc(r.party_name) },
          { k: 'g', l: 'GSTIN', v: r => r.gstin, r: r => esc(r.gstin) },
          { k: 'inv', l: 'Invoice', v: r => r.inv, r: r => `<b>${esc(r.inv)}</b>` },
          { k: 'date', l: 'Date', v: r => r.date, r: r => nw(YJ.dmy(r.date)) },
          { k: 'bt', l: 'Books Value', n: 1, money: 1, v: r => r.b_taxable || 0, r: r => (r.b_taxable == null ? '—' : money(r.b_taxable)) },
          { k: 'bg', l: 'Books GST', n: 1, money: 1, v: r => r.b_gst || 0, r: r => (r.b_gst == null ? '—' : money(r.b_gst)) },
          { k: 'tt', l: '2B Value', n: 1, money: 1, v: r => r.t_taxable || 0, r: r => (r.t_taxable == null ? '—' : money(r.t_taxable)) },
          { k: 'tg', l: '2B GST', n: 1, money: 1, v: r => r.t_gst || 0, r: r => (r.t_gst == null ? '—' : money(r.t_gst)) },
          { k: 'df', l: 'Difference', n: 1, money: 1, v: r => r.diff, r: r => (r.diff ? `<span style="color:var(--red)">${money(r.diff)}</span>` : money(0)) },
          { k: 'res', l: 'Result', v: r => r.result_label, r: r => chip(r.result_label, RES[r.result][1]) },
          { k: 'act', l: '', x: false, r: r => `<div class="acts">${r.result === 'not_in_2b' ? `<button class="b-grn" data-act="wa" data-id="${esc(r.key)}">WhatsApp</button>` : ''}${r.result === 'not_in_books' ? '<button data-act="enter">Enter bill</button>' : ''}</div>` }];
        const n = k => tb.rows.filter(r => r.result === k).length;
        const chips = `<div class="chips"><button class="chip ${st.res === 'all' ? 'on' : ''}" data-chip="all" data-key="res">All (${tb.rows.length})</button>${Object.entries(RES).map(([k, [l]]) => `<button class="chip ${st.res === k ? 'on' : ''}" data-chip="${k}" data-key="res">${esc(l)} (${n(k)})</button>`).join('')}<button class="chip ${st.res === 'mis' ? 'on' : ''}" data-chip="mis" data-key="res">Not matched (${tb.rows.length - n('matched')})</button></div>`;
        const fl = (f) => YJ.rs(sum(rows, f));
        const foot = ['Total', '', '', '', fl(r => r.b_taxable || 0), fl(r => r.b_gst || 0), fl(r => r.t_taxable || 0), fl(r => r.t_gst || 0), fl(r => r.diff), '', ''];
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">2B Reconciliation</h3><p class="note">Books against the uploaded GSTR-2B for this period. Import the portal file, then press Match.</p></div></div>`
          + `<div style="padding:0 14px 10px">${chips}</div>`
          + (tb.imported ? '' : '<p class="note" style="padding:0 14px 8px">No GSTR-2B file for this period yet: use Upload GSTR-2B.</p>')
          + YJ.table('gst-tbl', cols, rows, { foot: YJ.canMoney() ? foot : null, empty: tb.imported ? 'Nothing to show for this filter.' : 'Nothing to match yet.' });
      }
      function einvTab() {
        const rows = ei.rows.filter(r => partyOk(r.party_name) && hit(r.no, r.party_name, r.irn, r.eway)).map(r => ({ ...r, cls: r.irn_missing ? 'badrow' : '' }));
        const cols = [
          { k: 'no', l: 'Doc No', v: r => r.no, r: r => nw(`<b>${esc(r.no)}</b>`) },
          { k: 'kind', l: 'Doc Type', v: r => r.kind, r: r => esc(r.kind) },
          { k: 'date', l: 'Date', v: r => r.date, r: r => nw(YJ.dmy(r.date)) },
          { k: 'p', l: 'Party', v: r => r.party_name, r: r => esc(r.party_name) },
          { k: 'val', l: 'Value', n: 1, money: 1, v: r => r.value, r: r => money(r.value) },
          { k: 'irn', l: 'IRN', v: r => r.irn, r: r => (r.irn ? esc(r.irn) : r.irn_missing ? chip('Pending', 'rt-red') : '<span class="note">not needed</span>') },
          { k: 'ack', l: 'Ack Date', v: r => r.ack_date, r: r => YJ.dmy(r.ack_date) },
          { k: 'ew', l: 'E-way No', v: r => r.eway, r: r => (r.eway ? esc(r.eway) : r.eway_missing ? chip('Missing', 'rt-amb') : '—') },
          { k: 'vt', l: 'Valid Till', v: r => r.valid, r: r => YJ.dmy(r.valid) }];
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">E-invoice / E-way Register</h3><p class="note">Sales documents with IRN and e-way bill, and challans with e-way bill. E-way bill is needed above Rs ${esc(YJ.rs(ei.eway_limit))}. IRN and e-way numbers are typed on the document.</p></div></div>`
          + YJ.table('gst-tbl', cols, rows, { empty: 'No documents in this period.' });
      }
      function itcTab() {
        const rows = i4.rows.filter(r => partyOk(r.party_name) && hit(r.no, r.party_name, r.type, r.process, r.status)).map(r => ({ ...r, cls: r.status === 'Past 1 year' ? 'badrow' : '' }));
        const cols = [
          { k: 'no', l: 'Challan No', v: r => r.no, r: r => nw(`<b>${esc(r.no)}</b>`) },
          { k: 'date', l: 'Date', v: r => r.date, r: r => nw(YJ.dmy(r.date)) },
          { k: 'type', l: 'Type', v: r => r.type, r: r => chip(r.type, r.type === 'Mill' ? 'rt-ch' : 'st-org') },
          { k: 'p', l: 'Party', v: r => r.party_name, r: r => esc(r.party_name) },
          { k: 'g', l: 'GSTIN', v: r => r.gstin, r: r => esc(r.gstin || '—') },
          { k: 'pr', l: 'Process', v: r => r.process, r: r => esc(r.process) },
          { k: 'sent', l: 'Sent (mtr)', n: 1, v: r => r.sent_mtr, r: r => YJ.mtr(r.sent_mtr) },
          { k: 'back', l: 'Returned (mtr)', n: 1, v: r => r.back_mtr, r: r => YJ.mtr(r.back_mtr) },
          { k: 'sh', l: 'Shortage (mtr)', n: 1, v: r => (r.short_mtr == null ? -1 : r.short_mtr), r: r => (r.short_mtr == null ? '<span class="note">open</span>' : YJ.mtr(r.short_mtr)) },
          { k: 'bal', l: 'Balance (mtr)', n: 1, v: r => r.balance_mtr, r: r => YJ.mtr(r.balance_mtr) },
          { k: 'days', l: 'Days', n: 1, v: r => r.days, r: r => r.days },
          { k: 'lim', l: 'Limit Date', v: r => r.limit_date, r: r => YJ.dmy(r.limit_date) },
          { k: 'st', l: 'Status', v: r => r.status, r: r => chip(r.status, ITC[r.status]) }];
        const foot = ['Total', '', '', '', '', '', YJ.mtr(sum(rows, r => r.sent_mtr)), YJ.mtr(sum(rows, r => r.back_mtr)), '', YJ.mtr(sum(rows, r => r.balance_mtr)), '', '', ''];
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">ITC-04</h3><p class="note">Challan-wise goods sent to and returned by mill and jobber. Limit is 1 year; the alert starts from day 300.</p></div></div>`
          + YJ.table('gst-tbl', cols, rows, { foot, empty: 'No challans in this period.' });
      }
      function reversalTab() {
        const rows = rev.rows.filter(r => partyOk(r.party_name) && hit(r.party_name, r.gstin, r.bill_no)).map(r => ({ ...r, cls: 'badrow' }));
        const cols = [
          { k: 'p', l: 'Supplier', v: r => r.party_name, r: r => esc(r.party_name) },
          { k: 'g', l: 'GSTIN', v: r => r.gstin, r: r => esc(r.gstin || '—') },
          { k: 'bill', l: 'Supplier Bill', v: r => r.bill_no, r: r => `<b>${esc(r.bill_no)}</b>` },
          { k: 'date', l: 'Bill Date', v: r => r.bill_date, r: r => nw(YJ.dmy(r.bill_date)) },
          { k: 'amt', l: 'Bill Amount', n: 1, money: 1, v: r => r.amount, r: r => money(r.amount) },
          { k: 'unp', l: 'Unpaid', n: 1, money: 1, v: r => r.pending, r: r => money(r.pending) },
          { k: 'days', l: 'Days Unpaid', n: 1, v: r => r.days, r: r => chip(r.days + ' days', 'rt-red') },
          { k: 'itc', l: 'ITC to Reverse', n: 1, money: 1, v: r => r.itc, r: r => money(r.itc) },
          { k: 'act', l: '', x: false, r: r => `<div class="acts"><button class="b-grn" data-act="pay" data-id="${esc(r.id)}" data-party="${esc(r.party_id)}">Pay now</button></div>` }];
        const foot = ['Total', '', '', '', YJ.rs(sum(rows, r => r.amount)), YJ.rs(sum(rows, r => r.pending)), '', YJ.rs(sum(rows, r => r.itc)), ''];
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">180-day Reversal</h3><p class="note">Supplier bills unpaid for 180 days or more. A bill leaves this list as soon as it is paid.</p></div></div>`
          + YJ.table('gst-tbl', cols, rows, { foot: YJ.canMoney() ? foot : null, empty: 'No supplier bill is 180 days unpaid.' });
      }

      function build() {
        const T = { gstr1: gstr1Tab, gstr3b: gstr3bTab, hsn: hsnTab, '2b': twoBTab, einv: einvTab, itc04: itcTab, rev: reversalTab }[st.tab] || gstr1Tab;
        const body = T();
        const partySel = `<select data-gparty aria-label="Supplier / Customer" style="width:auto"><option value="">Supplier / Customer: All</option>${partyNames.map(n => `<option ${st.party === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
        el.innerHTML = kpiMoneyHidden(kpis())
          + `<div class="tool card">${partySel}${YJ.search('q', st.q, 'Search invoice, party, GSTIN')}
              <div class="sp">${canEdit ? '<button class="b-ind" data-act="upload">Upload GSTR-2B</button><button class="b-grn" data-act="match" id="gstMatch">Match</button>' : ''}
              <button class="b-pdf" data-act="json">Export JSON</button><button class="b-pdf" data-act="xls">Export Excel</button>
              <button data-act="print">Print</button></div></div>`
          + `<div class="tool card">${YJ.seg('tab', TABS, st.tab)}</div>`
          + `<div class="card">${body}</div>`
          + `<p class="note" style="margin-top:8px">Period: ${esc(ctx.period.label)}. The return is filed on the GST portal; this screen prepares the data.</p>`
          + `<input type="file" accept=".json,application/json" hidden id="gstFile">`;
        fileIn = el.querySelector('#gstFile'); btnMatch = el.querySelector('#gstMatch');
      }
      ctx.draw(build);
    }
  });

  /* =================== TDS (Finance > TDS) =================== */
  YJ.screen('finance/tds', {
    title: 'TDS', roles: ['owner', 'accountant', 'viewer'],
    async render(el, ctx) {
      const st = ctx.state, p = period(ctx), fy = C.fyOf(ctx.period.to), canEdit = ['owner', 'accountant'].includes(YJ.role());
      if (!st.tab) st.tab = 'ded';
      if (ctx.query.tab) st.tab = ctx.query.tab;
      if (st.q == null) st.q = ''; if (st.sec == null) st.sec = ''; if (st.qtr == null) st.qtr = C.quarterOf(YJ.today());
      const Q = ['Q1', 'Q2', 'Q3', 'Q4'];
      const [sm, de, pa, qs, rc] = await Promise.all([
        load('tsum', 'tds/summary', p), load('tded', 'tds/deducted', p), load('tpay', 'tds/payable', { fy }),
        Promise.all(Q.map(q => load('tq', 'tds/quarterly', { fy, quarter: q }))), load('trec', 'tds/receivable', { fy })]);
      const S = YJ.boot.settings || {};
      const sections = [...new Set([...de.sections, ...pa.rows.map(r => r.section), S.tds_job_section, S.tds_purchase_section, S.tds_brokerage_section].filter(Boolean))].sort();
      const redraw = () => ctx.draw(build);
      let fileIn = null;

      ctx.actions({
        challan: () => openChallan(),
        chcancel: async id => {
          const why = await YJ.ask('Cancel this TDS challan? Its payment entry is taken out of the ledger and the month is due again.', { label: 'Reason', required: true });
          if (!why) return;
          try { await YJ.post('tds/challans/' + id + '/cancel', { reason: why }); flush(); YJ.toast('Challan cancelled'); ctx.reload(); } catch (e) { YJ.error(e); }
        },
        xls: () => YJ.exportExcel('TDS ' + st.tab, 'tds-tbl'),
        pdf: () => YJ.exportPdf('TDS ' + st.tab, 'tds-tbl', undefined, { landscape: true, sub: ctx.period.label }),
        up26: () => fileIn.click()
      });
      el.addEventListener('change', async e => {
        if (e.target === fileIn) {
          const f = fileIn.files && fileIn.files[0]; if (!f) return;
          try {
            const rows = parse26as(await readFile(f));
            const r = await YJ.post('tds/26as', { fy, rows }); flush();
            YJ.toast('26AS imported: ' + r.lines + ' lines, ' + r.unmatched + ' not matched to a party'); ctx.reload();
          } catch (er) { YJ.error(er); }
          fileIn.value = '';
        }
      });
      function openChallan() {
        const y = 2000 + +fy.slice(0, 2), months = [];
        for (let i = 0; i < 12; i++) { const m = ((3 + i) % 12) + 1, yy = m >= 4 ? y : y + 1; months.push(yy + '-' + String(m).padStart(2, '0')); }
        const curM = YJ.today().slice(0, 7), defM = months.includes(curM) ? curM : months[0];
        const html = `<div class="dlg"><h2>Enter TDS Challan</h2>
          <p class="note">The TDS deposited to the government. Enter what the challan shows. Saving posts the payment: TDS Payable is reduced and the account it was paid from is credited.</p>
          <div class="fgrid">
            ${YJ.field('Month', `<select name="month">${months.map(m => `<option value="${m}" ${m === defM ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}</select>`)}
            ${YJ.field('Section', `<select name="section">${sections.map(s => `<option>${esc(s)}</option>`).join('')}</select>`)}
            ${YJ.field('Amount Rs', '<input name="amount" data-t="money" inputmode="decimal" required>')}
            ${YJ.field('Challan No', '<input name="challan_no" maxlength="40">')}
            ${YJ.field('BSR code', '<input name="bsr_code" maxlength="20">')}
            ${YJ.field('Date', `<input name="date" type="date" value="${YJ.today()}" required>`)}
            ${YJ.field('Paid from (cash or bank account)', `<select name="bank_ledger_id" required><option value="">Choose the account</option>${(YJ.boot.ledgers || []).filter(l => ['cash', 'bank'].includes(l.kind) && l.active !== 0).map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</select>`, 'w2')}
            ${YJ.field('Bank name on the challan', '<input name="bank" maxlength="80">', 'w2')}
          </div>
          <p class="yjerr" data-err></p>
          <div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save Challan</button></div></div>`;
        YJ.dialog(html, { actions: { save(btn, d) { return YJ.busy(btn, async () => {
          try {
            const r = await YJ.post('tds/challans', YJ.formData(d)); YJ.closeDialog(); flush();
            YJ.toast(r.warnings && r.warnings.length ? 'Challan saved. ' + r.warnings.join('. ') : 'Challan saved');
            ctx.reload();
          } catch (e) { YJ.dlgError(d, e.message); }
        }); } } });
      }

      function dedTab() {
        const rows = de.rows.filter(r => (!st.sec || r.section === st.sec) && YJ.hit(st.q, r.party_name, r.pan, r.doc_no, r.section))
          .map(r => ({ ...r, cls: r.pan ? '' : 'badrow' }));
        const cols = [
          { k: 'sec', l: 'Section', v: r => r.section, r: r => esc(r.section) },
          { k: 'p', l: 'Party', v: r => r.party_name, r: r => esc(r.party_name) },
          { k: 'pan', l: 'PAN', v: r => r.pan, r: r => (r.pan ? esc(r.pan) : chip('PAN missing', 'rt-red')) },
          { k: 'bill', l: 'Bill No', v: r => r.doc_no, r: r => esc(r.doc_no || '') },
          { k: 'date', l: 'Date', v: r => r.date, r: r => nw(YJ.dmy(r.date)) },
          { k: 'base', l: 'Bill Amount', n: 1, money: 1, v: r => r.base, r: r => money(r.base) },
          { k: 'rate', l: 'Rate', n: 1, v: r => r.rate_bp, r: r => YJ.pct(r.rate_bp) },
          { k: 'tds', l: 'TDS', n: 1, money: 1, v: r => r.amount, r: r => money(r.amount) },
          { k: 'ch', l: 'Challan', v: r => yesNo(r.tds_challan_id), r: r => (r.tds_challan_id ? chip('Paid', 'rt-grn') : chip('Due', 'rt-amb')) }];
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">Deducted</h3><p class="note">TDS we deducted on bills and payments in the period. A party without PAN is shown in red.</p></div></div>`
          + `<div style="padding:0 14px 8px"><div class="chips">${['', ...sections].map(s => `<button class="chip ${st.sec === s ? 'on' : ''}" data-chip="${esc(s)}" data-key="sec">${s ? esc(s) : 'All sections'}</button>`).join('')}</div></div>`
          + YJ.table('tds-tbl', cols, rows, { foot: ['Total', '', '', '', '', YJ.rs(sum(rows, r => r.base)), '', YJ.rs(sum(rows, r => r.amount)), ''], empty: 'No TDS deducted in this period.' });
      }
      function payTab() {
        const cols = [
          { k: 'm', l: 'Month', v: r => r.month, r: r => monthLabel(r.month) },
          { k: 'sec', l: 'Section', v: r => r.section, r: r => esc(r.section) },
          { k: 'd', l: 'Deducted', n: 1, money: 1, v: r => r.deducted, r: r => money(r.deducted) },
          { k: 'pd', l: 'Paid (challan)', n: 1, money: 1, v: r => r.paid, r: r => money(r.paid) },
          { k: 'bal', l: 'To deposit', n: 1, money: 1, v: r => r.balance, r: r => (r.balance > 0 ? `<b style="color:var(--red)">${money(r.balance)}</b>` : money(r.balance)) },
          { k: 'st', l: 'Status', x: false, r: r => (r.balance > 0 ? chip('Pending', 'rt-amb') : chip('Deposited', 'rt-grn')) }];
        const ccols = [
          { k: 'm', l: 'Month', v: r => r.month, r: r => monthLabel(r.month) },
          { k: 'sec', l: 'Section', v: r => r.section, r: r => esc(r.section) },
          { k: 'amt', l: 'Amount', n: 1, money: 1, v: r => r.amount, r: r => money(r.amount) },
          { k: 'no', l: 'Challan No', v: r => r.challan_no, r: r => esc(r.challan_no || '—') },
          { k: 'bsr', l: 'BSR', v: r => r.bsr_code, r: r => esc(r.bsr_code || '—') },
          { k: 'date', l: 'Date', v: r => r.date, r: r => YJ.dmy(r.date) },
          { k: 'bank', l: 'Bank', v: r => r.bank, r: r => esc(r.bank || '—') },
          { k: 'from', l: 'Paid from', v: r => r.paid_from, r: r => esc(r.paid_from || '—') },
          { k: 'cs', l: '', x: false, r: r => (r.cancelled ? chip('Cancelled', 'rt-red') + (r.cancel_reason ? ' <small>' + esc(r.cancel_reason) + '</small>' : '') : canEdit ? `<button data-act="chcancel" data-id="${esc(r.id)}">Cancel</button>` : '') }];
        const t = pa.totals;
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">Payable and challans</h3><p class="note">Financial year ${esc(fy)}: deducted less challans paid, month and section wise.</p></div></div>`
          + YJ.table('tds-tbl', cols, pa.rows, { foot: ['Total', '', YJ.rs(t.deducted), YJ.rs(t.paid), YJ.rs(t.balance), ''], empty: 'Nothing deducted in this financial year yet.' })
          + `<h3 style="padding:14px 14px 0;margin:0;font-size:15px">Challans paid</h3>` + YJ.table('tds-ch', ccols, pa.challans, { empty: 'No challan entered yet.' });
      }
      function qTab() {
        const idx = Q.indexOf(st.qtr), data = qs[idx < 0 ? 0 : idx];
        const rows = data.rows.filter(r => YJ.hit(st.q, r.party_name, r.pan, r.section));
        const cols = [
          { k: 'p', l: 'Deductee', v: r => r.party_name, r: r => esc(r.party_name) },
          { k: 'pan', l: 'PAN', v: r => r.pan, r: r => (r.pan ? esc(r.pan) : chip('PAN missing', 'rt-red')) },
          { k: 'sec', l: 'Section', v: r => r.section, r: r => esc(r.section) },
          { k: 'n', l: 'Deductions', n: 1, v: r => r.count, r: r => r.count },
          { k: 'base', l: 'Amount Paid', n: 1, money: 1, v: r => r.base, r: r => money(r.base) },
          { k: 'tds', l: 'TDS', n: 1, money: 1, v: r => r.amount, r: r => money(r.amount) }];
        const seg = YJ.seg('qtr', [['Q1', 'Apr-Jun (Q1)'], ['Q2', 'Jul-Sep (Q2)'], ['Q3', 'Oct-Dec (Q3)'], ['Q4', 'Jan-Mar (Q4)']], st.qtr);
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">Quarterly return data</h3><p class="note">Deductee-wise data for the quarterly TDS return, financial year ${esc(fy)}. Filing is on the portal; this page prepares the data.</p></div></div>`
          + `<div style="padding:0 14px 8px">${seg}</div>`
          + (data.no_pan ? `<p class="note" style="padding:0 14px 8px">${data.no_pan} deductee(s) in this list without PAN: fill the PAN in Party Master.</p>` : '')
          + YJ.table('tds-tbl', cols, rows, { foot: ['Total', '', '', '', YJ.rs(sum(rows, r => r.base)), YJ.rs(sum(rows, r => r.amount))], empty: 'No TDS deducted in this quarter.' });
      }
      function recTab() {
        const rows = rc.rows.filter(r => YJ.hit(st.q, r.party_name)).map(r => ({ ...r, cls: r.status === 'Matched' ? '' : 'badrow' }));
        const cols = [
          { k: 'p', l: 'Customer', v: r => r.party_name, r: r => esc(r.party_name) },
          { k: 'bb', l: 'Books: Amount', n: 1, money: 1, v: r => r.books_base, r: r => money(r.books_base) },
          { k: 'bt', l: 'Books: TDS', n: 1, money: 1, v: r => r.books_tds, r: r => money(r.books_tds) },
          { k: 'ap', l: '26AS: Amount', n: 1, money: 1, v: r => r.as_paid, r: r => money(r.as_paid) },
          { k: 'at', l: '26AS: TDS', n: 1, money: 1, v: r => r.as_tds, r: r => money(r.as_tds) },
          { k: 'df', l: 'Difference', n: 1, money: 1, v: r => r.diff, r: r => (r.diff ? `<span style="color:var(--red)">${money(r.diff)}</span>` : money(0)) },
          { k: 'st', l: 'Status', v: r => r.status, r: r => chip(r.status, r.status === 'Matched' ? 'rt-grn' : r.status === 'Differs' ? 'rt-amb' : 'rt-red') }];
        return `<div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">TDS receivable vs 26AS</h3><p class="note">TDS our customers deducted on our receipts (books), against the 26AS statement. Upload the 26AS export (CSV) to compare.${rc.has_26as ? '' : ' No 26AS uploaded for this year yet.'}</p></div>${canEdit ? '<div class="acts"><button data-act="up26">Upload 26AS</button></div>' : ''}</div>`
          + YJ.table('tds-tbl', cols, rows, { foot: ['Total', YJ.rs(sum(rows, r => r.books_base)), YJ.rs(sum(rows, r => r.books_tds)), YJ.rs(sum(rows, r => r.as_paid)), YJ.rs(sum(rows, r => r.as_tds)), YJ.rs(sum(rows, r => r.diff)), ''], empty: 'No TDS receivable in this financial year.' });
      }
      function build() {
        const body = { ded: dedTab, pay: payTab, qtr: qTab, rec: recTab }[st.tab] ? { ded: dedTab, pay: payTab, qtr: qTab, rec: recTab }[st.tab]() : dedTab();
        const tabs = [['ded', 'Deducted', de.rows.length], ['pay', 'Payable + Challan', pa.rows.filter(r => r.balance > 0).length], ['qtr', 'Quarterly Return'], ['rec', 'Receivable vs 26AS']];
        const kp = [
          { l: 'TDS deducted in period', v: YJ.money(sm.deducted), s: YJ.dmy(sm.from) + ' to ' + YJ.dmy(sm.to), c: 'c-blu', go: 'finance/tds?tab=ded' },
          { l: 'Payable (to deposit)', v: YJ.money(sm.payable), s: 'deducted less challans, this year', c: 'c-red', go: 'finance/tds?tab=pay' },
          { l: 'Deposited', v: YJ.money(sm.deposited), s: 'challans this year', c: 'c-grn', go: 'finance/tds?tab=pay' },
          { l: 'TDS Receivable', v: YJ.money(sm.receivable), s: 'customers deducted in period', c: 'c-ind', go: 'finance/tds?tab=rec' }];
        el.innerHTML = (YJ.canMoney() ? YJ.kpis(kp) : YJ.kpis(kp.map(k => ({ ...k, v: '—' }))))
          + `<div class="tool card">${YJ.search('q', st.q, 'Search party, PAN, bill')}
             <div class="sp">${canEdit ? '<button class="b-ind" data-act="challan">Enter Challan</button>' : ''}
             ${canEdit ? '<button data-act="up26">Upload 26AS</button>' : ''}
             <button class="b-pdf" data-act="xls">Export Return Data (Excel)</button><button data-act="pdf">Print</button></div></div>`
          + `<div class="tool card">${YJ.seg('tab', tabs, st.tab)}</div>`
          + `<div class="card">${body}</div>`
          + `<p class="note" style="margin-top:8px">Financial year ${esc(fy)}. Mill, jobber, weaver bills and brokerage bring their TDS here automatically.</p>`
          + `<input type="file" accept=".csv,.txt,text/csv,text/plain" hidden id="tdsFile">`;
        fileIn = el.querySelector('#tdsFile');
      }
      ctx.draw(build);
    }
  });

  /* =================== MSME (Finance > MSME) =================== */
  YJ.screen('finance/msme', {
    title: 'MSME', roles: ['owner', 'accountant', 'viewer'],
    async render(el, ctx) {
      const st = ctx.state, asOn = ctx.period.to;
      if (ctx.query.status) st.status = ctx.query.status;
      if (st.status == null) st.status = 'all'; if (st.q == null) st.q = ''; if (st.party == null) st.party = '';
      const m = await load('msme', 'msme', { asOn });
      const redraw = () => ctx.draw(build);
      ctx.actions({
        xls: () => YJ.exportExcel('MSME 45 days', 'msme-tbl'),
        pdf: () => YJ.exportPdf('MSME 45 days', 'msme-tbl', undefined, { landscape: true, sub: 'As on ' + YJ.dmy(asOn) }),
        pay: (id, btn) => YJ.run('payment.new', { party_id: btn.dataset.party, bill_ids: [id] })
      });
      el.addEventListener('change', e => { if (e.target.matches('[data-mparty]')) { st.party = e.target.value; redraw(); } });
      function build() {
        const all = m.rows;
        const rows = all.filter(r => (st.status === 'all' || (st.status === 'near' && r.status === 'Near') || (st.status === 'crossed' && r.status === 'Crossed'))
          && (!st.party || r.party_name === st.party) && YJ.hit(st.q, r.party_name, r.udyam_no, r.bill_no)).map(r => ({ ...r, cls: r.status === 'Crossed' ? 'badrow' : '' }));
        const cols = [
          { k: 'p', l: 'Supplier', v: r => r.party_name, r: r => esc(r.party_name) },
          { k: 'u', l: 'Udyam No', v: r => r.udyam_no, r: r => esc(r.udyam_no || '—') },
          { k: 'bill', l: 'Bill No', v: r => r.bill_no, r: r => `<b>${esc(r.bill_no)}</b>` },
          { k: 'date', l: 'Bill Date', v: r => r.bill_date, r: r => nw(YJ.dmy(r.bill_date)) },
          { k: 'amt', l: 'Amount', n: 1, money: 1, v: r => r.amount, r: r => money(r.amount) },
          { k: 'pend', l: 'Pending', n: 1, money: 1, v: r => r.pending, r: r => money(r.pending) },
          { k: 'days', l: 'Days', n: 1, v: r => r.days, r: r => r.days },
          { k: 'lim', l: 'Limit', v: r => r.limit, r: r => chip(r.limit + ' days' + (r.agreement ? '' : ' (no agreement)'), 'rt-ch') },
          { k: 'left', l: 'Days left', n: 1, v: r => r.left, r: r => (r.left < 0 ? `<b style="color:var(--red)">${-r.left} over</b>` : r.left) },
          { k: 'st', l: 'Status', v: r => r.status, r: r => chip(r.status, MS[r.status]) },
          { k: 'act', l: '', x: false, r: r => `<div class="acts"><button class="b-grn" data-act="pay" data-id="${esc(r.id)}" data-party="${esc(r.party_id)}">Pay</button></div>` }];
        const parties = [...new Set(all.map(r => r.party_name))].sort();
        const segs = YJ.seg('status', [['all', 'All', all.length], ['near', 'Near limit', m.kpi.near], ['crossed', 'Crossed', m.kpi.crossed]], st.status);
        const k = [
          { l: 'MSME bills unpaid', v: m.kpi.unpaid + ' <em>bills</em>', s: 'MSME suppliers, pending amount', c: 'c-blu', go: 'finance/msme' },
          { l: '45 days near', v: m.kpi.near + ' <em>bills</em>', s: 'within ' + m.alert_before + ' days of the limit', c: 'c-amb', go: 'finance/msme?status=near' },
          { l: '45 days crossed', v: m.kpi.crossed + ' <em>bills</em>', s: 'past the 45 / 15 day limit', c: 'c-red', go: 'finance/msme?status=crossed' },
          { l: 'Amount pending', v: YJ.money(m.kpi.unpaid_amount), s: 'as on ' + YJ.dmy(asOn), c: 'c-org', go: 'finance/msme' }];
        el.innerHTML = (YJ.canMoney() ? YJ.kpis(k, 'n4') : YJ.kpis(k.map(x => ({ ...x, v: x.v.includes('<em>') ? x.v : '—' })), 'n4'))
          + `<div class="tool card">${segs}
             <select data-mparty aria-label="Supplier" style="width:auto"><option value="">Supplier: All</option>${parties.map(p => `<option ${st.party === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
             ${YJ.search('q', st.q, 'Search supplier, Udyam, bill')}
             <div class="sp"><button class="b-pdf" data-act="xls">Export Excel</button><button data-act="pdf">Print</button></div></div>`
          + `<div class="card"><div class="head2" style="padding:12px 14px 6px;margin:0"><div><h3 style="margin:0;font-size:16px">MSME supplier bills</h3><p class="note">Pay an MSME supplier within ${m.msme_days} days of the bill (${m.msme_days_no_agreement} days with no written agreement). As on ${esc(YJ.dmy(asOn))}.</p></div></div>`
          + YJ.table('msme-tbl', cols, rows, { foot: ['Total', '', '', '', '', YJ.rs(sum(rows, r => r.pending)), '', '', '', '', ''], empty: 'No MSME supplier bill pending.' }) + '</div>';
      }
      ctx.draw(build);
    }
  });
})();
