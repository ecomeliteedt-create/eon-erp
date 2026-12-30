/* YJ screens: outstanding-interest
   Outstanding (उघराणी), Interest, the statement / WhatsApp / broker-wise A4 papers, interest debit note popups, follow-up notes.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file.
   Every number comes from the server (one source); this file only lays them out. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ;
  const RS = p => YJ.rs(p);
  const dmy = s => YJ.dmy(s);
  const uniq = a => Array.from(new Set(a));
  const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
  const BUCKETS = ['0-30', '31-60', '61-90', '90+'];
  const BUCKET_CHIP = ['rt-grn', 'rt-ch', 'rt-amb', 'rt-red'];
  const CTX = { asOn: '' };                 // the as-on date of the Outstanding screen (popups use it too)
  const LAST = { D: null };                 // the last list loaded for the Outstanding screen (follow-up popup reads it)
  const asOnNow = () => CTX.asOn || YJ.today();
  const pname = id => YJ.partyName(id) || '';
  const co = () => YJ.boot.company || {};
  const nw = t => `<span class="nw">${t}</span>`;
  const none = '<span class="note">—</span>';
  const money = p => (p ? RS(p) : none);

  YJ.css('outstanding-interest', `
    .nw{white-space:nowrap}
    .kpis .kpi{text-align:left}
    .oi-tool{align-items:center}
    .oi-tool select{width:auto;min-height:42px}
    .oi-dlg-tabs{align-self:start;justify-self:start}
    .odstage{background:var(--soft);border:1px solid var(--line);border-radius:12px;padding:12px;overflow:auto;max-height:calc(94vh - 230px);display:flex;justify-content:center;align-items:flex-start}
    .od-paper{font-variant-numeric:tabular-nums}
    .od-paper table.od-tbl{table-layout:auto}
    .od-hd{display:flex;justify-content:space-between;gap:22px;align-items:flex-start}
    .od-co{font-size:21px;font-weight:800;color:var(--pi);line-height:1.15;margin-bottom:4px}
    .od-bank{border:1px solid #c9ccd3;padding:7px 10px;min-width:230px;font-size:10.5px;line-height:1.45}
    .od-cap{font-size:9.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#555;margin-bottom:2px}
    .od-to{display:flex;justify-content:space-between;gap:22px;margin:12px 0 10px}
    .od-party{font-size:14px;font-weight:700}
    .od-meta{min-width:250px;display:grid;gap:2px;align-content:start;font-size:11px}
    .od-meta div{display:flex;justify-content:space-between;gap:14px}
    .od-meta span{color:#555}
    .od-red{color:#c1121f;font-weight:700}
    .od-mut{color:#555}
    .od-paper .pp-tbl td.r,.od-paper .pp-tbl th.r{text-align:right}
    .od-paper tr.ov td:first-child{font-weight:700}
    .od-paper tr.odgrp td{font-weight:700;padding-top:10px;border-bottom:1px solid #111;white-space:normal}
    .od-paper tr.odsub td{font-weight:700;border-bottom:1px solid #111;white-space:normal}
    .od-paper tr.odtot td{font-weight:800;border-top:1px solid #111;border-bottom:2px solid #111}
    .od-paper tr.odtot td,.od-paper tr.odsub td.r{white-space:nowrap}
    .od-fn{margin:5px 0 0;font-size:10px;color:#555}
    .od-sum{display:grid;grid-template-columns:minmax(0,1fr) 330px;gap:20px;margin-top:16px;align-items:start}
    .od-age{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid #c9ccd3}
    .od-age div{padding:6px;border-left:1px solid #c9ccd3;text-align:right}
    .od-age div:first-child{border-left:0}
    .od-age span{display:block;font-size:9.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#555}
    .od-sumt{width:100%;border-collapse:collapse;font-size:11.5px}
    .od-sumt td{padding:4px 0;border-bottom:1px solid #c9ccd3}
    .od-sumt td.n{text-align:right;white-space:nowrap;padding-left:10px}
    .od-sumt tr.grand td{font-size:13px;font-weight:800;border-top:1px solid #111;border-bottom:2px solid #111;padding:7px 0}
    .od-req{margin:20px 0 0;line-height:1.6;font-size:11px}
    .od-sign{margin-top:auto;padding-top:34px;display:flex;justify-content:space-between;align-items:flex-end;gap:20px;font-size:10px;color:#555}
    .od-for{text-align:right;font-weight:700;color:#111}
    .od-for i{display:block;height:50px}
    .od-note-to{display:flex;justify-content:space-between;gap:22px;margin:12px 0 10px;font-size:11px}
    .odwa{display:grid;grid-template-columns:auto minmax(0,1fr);gap:18px;align-items:start}
    .odwa .waphone{width:340px;max-width:100%}
    .odwa-side{display:grid;gap:10px;align-content:start;min-width:0}
    .odwa-btns{display:flex;flex-wrap:wrap;gap:8px}
    .oi-fu-kpi{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:8px}
    @media (max-width:800px){
      .odwa{display:block}
      .odwa .waphone{margin:0 auto 14px;width:min(340px,100%)}
      .oi-dlg-tabs{width:100%}
      .oi-dlg-tabs button{flex:1;padding:6px 4px;font-size:13px;white-space:normal;line-height:1.2}
      .odstage{padding:8px}
      .od-sum{grid-template-columns:minmax(0,1fr)}
      .oi-fu-kpi{grid-template-columns:minmax(0,1fr)}
    }
  `);

  /* =====================================================================
     OUTSTANDING (finance/outstanding)
     ===================================================================== */
  const DEF_STATE = { side: 'R', view: 'bill', party: '', broker: '', overdue: 0, week: 0, msme: 0, q: '', byInterest: 0, asOn: '' };

  YJ.screen('finance/outstanding', { title: 'Outstanding (उघराणी)', roles: ['owner', 'accountant', 'sales', 'viewer'], render: renderOutstanding });

  async function renderOutstanding(el, ctx) {
    const st = ctx.state;
    if (!st.init) Object.assign(st, DEF_STATE, { init: 1, asOn: YJ.today() });
    CTX.asOn = st.asOn; LAST.state = st;
    const [D, F] = await Promise.all([YJ.get('outstanding', { asOn: st.asOn }), YJ.get('followups')]);
    LAST.D = D;
    const nextPromise = {};
    (F.rows || []).forEach(f => { if (f.next_date && (!nextPromise[f.party_id] || f.next_date > nextPromise[f.party_id])) nextPromise[f.party_id] = f.next_date; });

    ctx.actions({
      kpi: (id) => kpiGo(st, id),
      toggle: (id, btn) => { const k = btn.dataset.key; st[k] = st[k] ? 0 : 1; if (k === 'overdue' && st.overdue) st.week = 0; if (k === 'week' && st.week) st.overdue = 0; YJ.redraw(); },
      rcpt: (id, btn) => {
        const isR = btn.dataset.side === 'R';
        const bills = btn.dataset.bill ? [btn.dataset.bill] : [];
        YJ.run(isR ? 'receipt.new' : 'payment.new', { party_id: id, bill_ids: bills });
      },
      ledger: id => YJ.run('party.ledger', { party_id: id }),
      remind: id => openParty(id, 'wa'),
      statement: id => openParty(id, 'stmt'),
      fu: id => openFollow(id),
      bpick: () => openBrokerPick(),
      brokerprint: id => openBroker(id === '-' ? '' : id, 'broker'),
      showbills: id => { st.broker = id; st.view = 'bill'; YJ.redraw(); },
      bwa: id => openBroker(id === '-' ? '' : id, 'wa'),
      xls: () => exportList(ctx, 'xls'),
      pdf: () => exportList(ctx, 'pdf')
    });
    el.addEventListener('change', e => {
      const t = e.target;
      if (t.matches('[data-of="party"]')) { st.party = t.value; YJ.redraw(); }
      else if (t.matches('[data-of="broker"]')) { st.broker = t.value; YJ.redraw(); }
      else if (t.matches('[data-of="asOn"]')) { st.asOn = t.value || YJ.today(); ctx.reload(); }
    });
    el.addEventListener('input', e => { if (e.target.matches('[data-search="q"]')) { st.q = e.target.value; YJ.redraw(); } });
    ctx.draw(() => { el.innerHTML = outstandingHtml(st, D, nextPromise); });
  }

  function kpiGo(st, id) {
    Object.assign(st, { side: id === 'pay' ? 'P' : 'R', view: 'bill', party: '', broker: '', q: '', overdue: 0, week: 0, msme: 0, byInterest: 0 });
    if (id === 'overdue') st.overdue = 1;
    if (id === 'week') st.week = 1;
    if (id === 'interest') { st.overdue = 1; st.byInterest = 1; }
    YJ.redraw();
    if (id === 'onacc') setTimeout(() => { const a = document.getElementById('odOnAcc'); if (a) a.scrollIntoView({ block: 'center' }); }, 0);
  }

  // one calculation for the list: side, filters, search, sort. The numbers themselves come from the server row.
  function filtered(D, st) {
    const base = D.rows.filter(r => r.side === st.side);
    let rows = base.filter(r => (!st.party || r.party_id === st.party)
      && (!st.broker || (st.broker === '-' ? !r.broker_id : r.broker_id === st.broker))
      && (!st.overdue || r.overdue)
      && (!st.week || (!r.is_note && r.pending > 0 && r.over <= 0 && r.over >= -7))
      && (!st.msme || r.msme_near));
    if (st.q) { const k = st.q.toLowerCase(); rows = rows.filter(r => [r.doc_no, r.party_name, r.broker_name].join(' ').toLowerCase().includes(k)); }
    rows.sort((a, b) => (st.byInterest ? b.interest - a.interest : 0) || b.over - a.over);
    return { base, rows };
  }

  function outstandingHtml(st, D, nextPromise) {
    const k = D.kpi, isR = st.side === 'R';
    const doneL = isR ? 'Received' : 'Paid';
    const kpis = [
      { k: 'rec', l: 'Total Receivable', v: YJ.money(k.rec), s: `${k.rec_n} bills · ${k.rec_parties} parties`, c: 'c-ind' },
      { k: 'overdue', l: 'Overdue beyond धारा', v: YJ.money(k.overdue), s: `${k.overdue_n} bills · ${k.overdue_parties} parties`, c: 'c-red' },
      { k: 'week', l: 'Due this week', v: YJ.money(k.week), s: `${k.week_n} bills · next 7 days`, c: 'c-amb' },
      { k: 'pay', l: 'Total Payable', v: YJ.money(k.pay), s: `${k.pay_n} bills · MSME near 45 days: ${k.msme_near}`, c: 'c-org' },
      { k: 'interest', l: 'Interest due', v: YJ.money(k.interest), s: 'bill-wise, till as-on date', c: 'c-blu' },
      { k: 'onacc', l: 'On Account', v: YJ.money(k.onacc_rec), s: 'receipts not linked to a bill', c: 'c-grn' }
    ];
    const kpiHtml = `<div class="kpis six">${kpis.map(x => `<button class="kpi card ${x.c}" data-act="kpi" data-id="${x.k}" title="Show this list"><small>${esc(x.l)}</small><b>${x.v}</b><span>${esc(x.s)}</span></button>`).join('')}</div>`;

    const { base, rows } = filtered(D, st);
    const parties = uniq(base.map(r => r.party_id)).sort((a, b) => pname(a).localeCompare(pname(b)));
    const brokers = uniq(base.map(r => r.broker_id || '-'));
    const brokerName = b => b === '-' ? 'Direct (no broker)' : (base.find(r => (r.broker_id || '-') === b) || {}).broker_name || pname(b);

    const partySel = `<select data-of="party" aria-label="Party"><option value="">Party: all</option>${parties.map(p => `<option value="${esc(p)}" ${st.party === p ? 'selected' : ''}>${esc(pname(p))}</option>`).join('')}</select>`;
    const brokerSel = `<select data-of="broker" aria-label="Broker"><option value="">Broker: all</option>${brokers.map(b => `<option value="${esc(b)}" ${st.broker === b ? 'selected' : ''}>${esc(brokerName(b))}</option>`).join('')}</select>`;
    const chip = (key, label, on) => `<button class="chip ${on ? 'on' : ''}" data-act="toggle" data-key="${key}">${esc(label)}</button>`;

    const tool1 = `<div class="tool card oi-tool">
        <div class="seg" role="group">
          <button class="${isR ? 'on' : ''}" data-seg="R" data-key="side">Receivable<i>${D.rows.filter(r => r.side === 'R').length}</i></button>
          <button class="${!isR ? 'on' : ''}" data-seg="P" data-key="side">Payable<i>${D.rows.filter(r => r.side === 'P').length}</i></button>
        </div>
        ${partySel}${brokerSel}
        <div class="chips">${chip('overdue', 'Overdue only', st.overdue)}${isR ? chip('week', 'Due this week', st.week) : chip('msme', 'MSME near 45 days', st.msme)}</div>
        <label style="display:flex;align-items:center;gap:6px">As on date <input type="date" class="auto" value="${esc(st.asOn)}" max="${YJ.today()}" data-of="asOn"></label>
      </div>`;
    const tool2 = `<div class="tool card">
        <input class="search" type="search" placeholder="Search party, broker, bill no" value="${esc(st.q)}" data-search="q">
        <span class="note">View</span>
        <div class="seg" role="group">
          <button class="${st.view === 'bill' ? 'on' : ''}" data-seg="bill" data-key="view">Bill-wise</button>
          <button class="${st.view === 'party' ? 'on' : ''}" data-seg="party" data-key="view">Party-wise</button>
          <button class="${st.view === 'broker' ? 'on' : ''}" data-seg="broker" data-key="view">Broker-wise</button>
        </div>
        <div class="sp">
          <button data-act="bpick">Broker-wise print</button>
          <button class="b-pdf" data-act="pdf">Export PDF</button>
          <button class="b-pdf" data-act="xls">Export Excel</button>
        </div>
      </div>`;

    let table, foot, note;
    const dn = isR ? 'Received' : 'Paid';
    if (st.view === 'bill') {
      const cols = [
        { k: 'p', l: 'Party', v: r => r.party_name, r: r => `<b class="nw">${esc(r.party_name)}</b>` },
        { k: 'b', l: 'Broker', v: r => r.broker_name, r: r => r.broker_name ? nw(esc(r.broker_name)) : none },
        { k: 'no', l: 'Bill No', v: r => r.doc_no, r: r => nw(esc(r.doc_no)) + (r.is_note ? ' <span class="note">(note)</span>' : '') },
        { k: 'd', l: 'Bill Date', v: r => r.doc_date, r: r => nw(dmy(r.doc_date)) },
        { k: 'dh', l: 'धारा', n: 1, v: r => r.credit_days, r: r => r.credit_days },
        { k: 'due', l: 'Due Date', v: r => r.due_date, r: r => nw(dmy(r.due_date)) },
        { k: 'amt', l: 'Bill Amount', n: 1, v: r => r.amount, r: r => RS(r.amount) },
        { k: 'rc', l: dn, n: 1, v: r => r.settled, r: r => RS(r.settled) },
        { k: 'pn', l: 'Pending', n: 1, v: r => r.pending, r: r => `<b>${RS(r.pending)}</b>` },
        { k: 'ov', l: 'Days over धारा', n: 1, v: r => r.over, r: r => overCell(r) },
        { k: 'int', l: 'Interest till date', n: 1, v: r => r.interest, r: r => (r.interest ? `<span title="${esc(RS(r.pending) + ' × (' + YJ.pct(r.interest_bp) + ' ÷ 30) × ' + r.over + ' days')}">${RS(r.interest)}</span>` : none) },
        { k: 'ag', l: 'Ageing', v: r => r.days, r: r => YJ.chip(r.bucket + ' days', BUCKET_CHIP[r.bi]) }
      ];
      if (!isR) cols.push({ k: 'ms', l: 'MSME 45 days / 180 days', v: r => r.days, r: msmeMark });
      cols.push({ k: 'act', l: '', x: false, r: r => rowActs(r, st.side) });
      table = YJ.table('od-bill', cols, rows, { empty: 'No bill matches this filter.', pager: YJ.pagerOf(st) });
      foot = totalsBar(rows, dn, true, isR);
      note = isR
        ? `Due date = bill date + धारा days. Interest = overdue amount × (monthly % ÷ 30) × days after due date, counted again on each part payment. Ageing counts days from the bill date. Interest debit notes are shown but are not overdue bills.`
        : 'MSME 43B(h): a supplier marked MSME must be paid within 45 days (15 days when there is no written agreement). Bills unpaid 180 days get the ITC reversal mark.';
    } else if (st.view === 'party') {
      const g = groupBy(rows, r => r.party_id);
      const onacc = partyOnAcc(D.onacc, st.side);
      const cols = [
        { k: 'p', l: 'Party', v: x => pname(x.id), r: x => `<b class="nw">${esc(pname(x.id))}</b>` },
        { k: 'b', l: 'Broker', v: x => [...x.brokers].join(','), r: x => [...x.brokers].filter(Boolean).map(b => esc(brokerLabel(base, b))).join(', ') || none },
        ...groupCols(),
        ...(isR ? [{ k: 'oa', l: 'On Account', n: 1, v: x => onacc[x.id] || 0, r: x => (onacc[x.id] ? RS(onacc[x.id]) : none) },
          { k: 'fu', l: 'अगली तारीख़ (वादा)', v: x => nextPromise[x.id] || '', r: x => promiseChip(nextPromise[x.id], D.asOn) }] : []),
        { k: 'act', l: '', x: false, r: x => `<div class="acts"><button data-act="rcpt" data-id="${esc(x.id)}" data-side="${st.side}" class="${isR ? 'b-grn' : 'b-ind'}">${isR ? 'Receipt' : 'Payment'}</button><button data-act="ledger" data-id="${esc(x.id)}">Ledger</button><button data-act="statement" data-id="${esc(x.id)}">Statement (A4)</button>${isR ? `<button data-act="remind" data-id="${esc(x.id)}">WhatsApp reminder</button>` : ''}<button data-act="fu" data-id="${esc(x.id)}">Follow-up note</button></div>` }
      ];
      table = YJ.table('od-party', cols, g, { empty: 'No party matches this filter.' });
      foot = totalsBar(rows, dn, false, isR);
      note = 'One line per party. Ageing columns show the pending amount by days from the bill date.';
    } else {
      const g = groupBy(rows, r => r.broker_id || '-');
      const cols = [
        { k: 'b', l: 'Broker', v: x => brokerLabel(base, x.id), r: x => `<b class="nw">${esc(brokerLabel(base, x.id))}</b>` },
        { k: 'ps', l: 'Parties', n: 1, v: x => x.parties.size, r: x => x.parties.size },
        ...groupCols(),
        { k: 'act', l: '', x: false, r: x => `<div class="acts"><button data-act="brokerprint" data-id="${esc(x.id)}">Broker-wise print</button>${x.id !== '-' ? `<button data-act="bwa" data-id="${esc(x.id)}">WhatsApp</button>` : ''}<button data-act="showbills" data-id="${esc(x.id)}">Show bills</button></div>` }
      ];
      table = YJ.table('od-broker', cols, g, { empty: 'No broker matches this filter.' });
      foot = totalsBar(rows, dn, false, isR);
      note = 'One line per दलाल (broker). «Show bills» opens the bill-wise list for that broker.';
    }
    const pendingKey = isR ? 'Overdue beyond धारा' : 'Overdue beyond credit days';
    const onAccCard = isR && D.onacc.some(x => x.side === 'R') ? `
      <div class="card pad" id="odOnAcc" style="margin-top:12px">
        <div class="head2"><div><h3>On Account</h3><p class="note">Money received but not linked to a bill. It is kept apart here so it can be adjusted against a bill.</p></div></div>
        <div class="scroll yjtbl dense"><table><thead><tr><th>Party</th><th>Receipt No</th><th>Date</th><th>Mode</th><th>Cheque / UTR</th><th class="n">On Account</th><th></th></tr></thead><tbody>
        ${D.onacc.filter(x => x.side === 'R').map(o => `<tr><td><b>${esc(pname(o.party_id))}</b></td><td>${esc(o.voucher_no)}</td><td>${dmy(o.date)}</td><td>${esc(o.mode)}</td><td>${esc(o.ref)}</td><td class="n"><b>${RS(o.on_account)}</b></td><td><div class="acts"><button class="b-grn" data-act="rcpt" data-id="${esc(o.party_id)}" data-side="R">Adjust to bill</button><button data-act="ledger" data-id="${esc(o.party_id)}">Ledger</button></div></td></tr>`).join('')}
        </tbody></table></div>
      </div>` : '';
    return `${kpiHtml}${tool1}${tool2}
      <div class="card">${table}${foot}</div>
      <p class="note" style="margin-top:8px">${isR ? 'किससे कितना लेना है' : 'किसको कितना देना है'} — bill-wise, धारा के हिसाब से, as on ${dmy(st.asOn)}. ${note}</p>
      ${onAccCard}
      <p class="note" style="display:none">${esc(pendingKey)}</p>`;
  }

  function groupCols() {
    return [
      { k: 'n', l: 'Bills', n: 1, v: x => x.n, r: x => x.n },
      { k: 'amt', l: 'Bill Amount', n: 1, v: x => x.bill, r: x => RS(x.bill) },
      { k: 'rc', l: 'Received / Paid', n: 1, v: x => x.settled, r: x => RS(x.settled) },
      { k: 'pn', l: 'Pending', n: 1, v: x => x.pending, r: x => `<b>${RS(x.pending)}</b>` },
      { k: 'od', l: 'Overdue beyond धारा', n: 1, v: x => x.overdue, r: x => (x.overdue ? `<span class="od-red">${RS(x.overdue)}</span>` : none) },
      { k: 'mx', l: 'Days over धारा', n: 1, v: x => x.max, r: x => (x.max > 0 ? YJ.chip(x.max + ' days', 'rt-red') : none) },
      { k: 'int', l: 'Interest till date', n: 1, v: x => x.interest, r: x => money(x.interest) },
      { k: 'b0', l: '0-30', n: 1, v: x => x.b[0], r: x => money(x.b[0]) },
      { k: 'b1', l: '31-60', n: 1, v: x => x.b[1], r: x => money(x.b[1]) },
      { k: 'b2', l: '61-90', n: 1, v: x => x.b[2], r: x => money(x.b[2]) },
      { k: 'b3', l: '90+', n: 1, v: x => x.b[3], r: x => (x.b[3] ? `<span class="od-red">${RS(x.b[3])}</span>` : none) }
    ];
  }

  // a group (party or broker) with its totals, from the filtered rows
  function groupBy(rows, key) {
    const m = new Map();
    rows.forEach(r => {
      const id = key(r);
      const x = m.get(id) || { id, n: 0, bill: 0, settled: 0, pending: 0, overdue: 0, max: 0, interest: 0, b: [0, 0, 0, 0], brokers: new Set(), parties: new Set() };
      x.n++; x.bill += r.amount; x.settled += r.settled; x.pending += r.pending; x.overdue += r.overdue ? r.pending : 0;
      x.max = Math.max(x.max, r.overdue ? r.over : 0); x.interest += r.interest; x.b[r.bi] += r.pending;
      x.brokers.add(r.broker_id || ''); x.parties.add(r.party_id);
      m.set(id, x);
    });
    return [...m.values()].sort((a, b) => b.overdue - a.overdue || b.pending - a.pending);
  }
  function partyOnAcc(list, side) { const o = {}; list.filter(x => x.side === side).forEach(x => { o[x.party_id] = (o[x.party_id] || 0) + x.on_account; }); return o; }
  function brokerLabel(base, id) { if (!id || id === '-') return 'Direct (no broker)'; const r = base.find(x => x.broker_id === id); return r ? r.broker_name : pname(id); }

  function totalsBar(rows, doneL, bill, isR) {
    const t = { n: rows.length, amt: sum(rows, r => r.amount), rc: sum(rows, r => r.settled), pn: sum(rows, r => r.pending), od: sum(rows, r => (r.overdue ? r.pending : 0)), int: sum(rows, r => r.interest) };
    const bk = [0, 1, 2, 3].map(i => sum(rows.filter(r => r.bi === i), r => r.pending));
    return `<div class="pad yjtotals" style="padding:10px 14px;border-top:1px solid var(--line)">
      <span>Bills <b>${t.n}</b></span> <span>Bill Amount <b>${RS(t.amt)}</b></span> <span>${doneL} <b>${RS(t.rc)}</b></span>
      <span>Pending <b>${RS(t.pn)}</b></span> <span>Overdue beyond धारा <b>${RS(t.od)}</b></span>${isR ? ` <span>Interest till date <b>${RS(t.int)}</b></span>` : ''}
      ${BUCKETS.map((b, i) => `<span>${b} <b>${RS(bk[i])}</b></span>`).join(' ')}</div>`;
  }

  function overCell(r) {
    if (r.overdue) return YJ.chip(r.over + ' days', 'rt-red');
    if (r.over === 0 && r.pending > 0) return YJ.chip('due today', 'rt-amb');
    if (r.is_note) return `<span class="note">note</span>`;
    return `<span class="note">due in ${-r.over} days</span>`;
  }
  function promiseChip(d, asOn) {
    if (!d) return none;
    return d < asOn ? YJ.chip(dmy(d) + ' · passed', 'rt-red') : YJ.chip(dmy(d), 'rt-ch');
  }
  function msmeMark(r) {
    const out = [];
    if (r.msme_limit) {
      if (r.msme_left < 0) out.push(YJ.chip(`MSME · ${r.msme_limit} days crossed by ${-r.msme_left}`, 'rt-red'));
      else if (r.msme_near) out.push(YJ.chip(`MSME · ${r.msme_left} days left of ${r.msme_limit}`, 'rt-amb'));
      else out.push(YJ.chip(`MSME · ${r.msme_left} days left of ${r.msme_limit}`, 'rt-grn'));
    }
    if (r.itc) out.push(YJ.chip('180 days · ITC reversal', 'rt-red'));
    return out.length ? out.join(' ') : none;
  }

  function rowActs(r, side) {
    const isR = side === 'R', pid = esc(r.party_id);
    return `<div class="acts"><button class="${isR ? 'b-grn' : 'b-ind'}" data-act="rcpt" data-id="${pid}" data-bill="${esc(r.id)}" data-side="${side}">${isR ? 'Receipt' : 'Payment'}</button>`
      + `<button data-act="ledger" data-id="${pid}">Ledger</button>${isR ? `<button data-act="remind" data-id="${pid}">WhatsApp reminder</button>` : ''}`
      + `<button data-act="fu" data-id="${pid}">Follow-up note</button></div>`;
  }

  // Export of the list on screen (what is shown, in the order shown)
  function exportList(ctx, kind) {
    const id = ctx.state.view === 'party' ? 'od-party' : ctx.state.view === 'broker' ? 'od-broker' : 'od-bill';
    const title = 'Outstanding ' + (ctx.state.side === 'R' ? 'Receivable' : 'Payable') + ' as on ' + dmy(ctx.state.asOn);
    if (kind === 'xls') YJ.exportExcel(title, id);
    else YJ.exportPdf(title, id, null, { landscape: true, sub: 'As on ' + dmy(ctx.state.asOn) });
  }

  // broker picker for "Broker-wise print" (a broker from this side's list, or direct bills)
  async function openBrokerPick() {
    const st = currentState();
    const D = LAST.D || { rows: [] };
    const brokers = uniq(D.rows.filter(r => r.side === 'R').map(r => r.broker_id || '-'));
    if (!brokers.length) { YJ.toast('No receivable bill to print'); return; }
    const bname = b => brokerLabel(D.rows, b);
    const d = YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>Broker-wise print</h2><p class="note">One A4 page per broker: all his parties, bill by bill.</p></div><button data-close class="xs">Close</button></div>
      <label>Broker <select name="broker">${brokers.map(b => `<option value="${esc(b)}" ${st && st.broker === b ? 'selected' : ''}>${esc(bname(b))}</option>`).join('')}</select></label>
      <div class="foot"><button data-close>Cancel</button><button class="b-ind" data-act="go">Open A4</button></div></div>`, {
      actions: { go: (b, dd) => { const v = dd.querySelector('[name="broker"]').value; dd.close(); openBroker(v === '-' ? '' : v, 'broker'); } } });
    return d;
  }
  function currentState() { return LAST.state || null; }

  /* =====================================================================
     A4 PAPERS (statement, broker-wise, interest statement, interest debit note)
     ===================================================================== */
  function paperHead(title, st) {
    const c = co(), bank = st.bank;
    const addr = [c.address, c.city, c.pin].filter(Boolean).join(', ') + (c.state ? ', ' + c.state : '');
    return `<div class="od-hd">
        <div>
          <div class="od-co">${esc(c.name || 'YAMUNAJI CREATION')}</div>
          <div>${esc(addr)}</div>
          <div>GSTIN: <b>${esc(c.gstin || '')}</b>${c.phone ? ' · Phone: ' + esc(c.phone) : ''}</div>
        </div>
        <div class="od-bank">
          <div class="od-cap">Bank details for payment</div>
          ${bank ? `<div>${esc(bank.name)}${bank.branch ? ', ' + esc(bank.branch) : ''}</div><div>A/c name: ${esc(c.name || '')}</div><div>A/c no: <b>${esc(bank.ac)}</b></div><div>IFSC: <b>${esc(bank.ifsc)}</b></div>` : '<div class="od-mut">Bank not set (Settings › Banks)</div>'}
        </div>
      </div>
      <div class="pp-title">${esc(title)} as on ${dmy(st.asOn)}</div>`;
  }
  const BILL_TH = `<tr><th>Bill No</th><th>Bill Date</th><th class="r">धारा<br>(days)</th><th>Due Date</th><th class="r">Bill Amount</th><th class="r">Received /<br>Adjusted</th><th class="r">Pending</th><th class="r">Days over<br>धारा</th><th class="r">Interest<br>till date</th></tr>`;
  const billTr = r => `<tr class="${r.overdue ? 'ov' : ''}"><td>${esc(r.doc_no)}</td><td><span class="nw">${dmy(r.doc_date)}</span></td><td class="r">${r.credit_days}</td><td><span class="nw">${dmy(r.due_date)}</span></td><td class="r">${RS(r.amount)}</td><td class="r">${RS(r.settled)}</td><td class="r"><b>${RS(r.pending)}</b></td><td class="r">${r.overdue ? `<b class="od-red">${r.over}</b>` : '<span class="od-mut">Not due</span>'}</td><td class="r">${r.interest ? RS(r.interest) : '—'}</td></tr>`;
  const totTr = (label, t, cls) => `<tr class="${cls}"><td colspan="4">${label}</td><td class="r">${RS(t.bill)}</td><td class="r">${RS(t.settled)}</td><td class="r">${RS(t.pending)}</td><td class="r">${t.oldest > 0 ? `<span class="od-red">${t.oldest}</span>` : ''}</td><td class="r">${RS(t.interest)}</td></tr>`;
  const ageStrip = t => `<div class="od-age">${BUCKETS.map((b, i) => `<div><span>${b} days</span><b>${RS(t.age[i])}</b></div>`).join('')}</div><p class="od-fn">Ageing of the pending amount, days counted from the bill date.</p>`;
  const paperFoot = (left) => `<div class="pp-foot"><span>${esc(left)}</span><span>Computer generated statement</span></div>`;
  const adjNote = rows => {
    const parts = rows.filter(r => r.settled > 0).map(r => `${r.doc_no}: ${RS(r.settled)}`);
    return parts.length ? `<p class="od-fn">Received / Adjusted = receipt + credit note + TDS + discount. ${esc(parts.join('; '))}.</p>` : '';
  };

  function statementPaper(st) {
    const t = st.totals, p = st.party, sideR = st.side === 'R';
    return `<div class="paper od-paper" data-paper>
      ${paperHead('Outstanding Statement', st)}
      <div class="od-to">
        <div><div class="od-cap">To</div><div class="od-party">${esc(p.name)}</div><div>${esc([p.address, p.city, p.pin].filter(Boolean).join(', '))}</div><div>GSTIN: <b>${esc(p.gstin || '—')}</b></div></div>
        <div class="od-meta">
          <div><span>Broker</span><b>${esc(st.broker ? st.broker.name : 'Direct')}</b></div>
          <div><span>Statement date</span><b>${dmy(st.asOn)}</b></div>
          <div><span>Interest rate</span><b>${new Set(st.bills.map(r => r.interest_bp || 0).filter(Boolean)).size > 1 ? 'various (see each bill)' : st.rate_bp ? YJ.pct(st.rate_bp) + ' per month' : 'not applicable'}</b></div>
          <div><span>Bills pending</span><b>${t.n} (${t.n_over} overdue)</b></div>
        </div>
      </div>
      <table class="pp-tbl od-tbl"><thead>${BILL_TH}</thead><tbody>${st.bills.map(billTr).join('')}</tbody><tfoot>${totTr('Total', t, 'odtot')}</tfoot></table>
      ${adjNote(st.bills)}
      <div class="od-sum">
        <div><div class="od-cap">Ageing summary</div>${ageStrip(t)}</div>
        <table class="od-sumt">
          <tr><td>Total pending</td><td class="n">${RS(t.pending)}</td></tr>
          <tr><td>Of which overdue beyond धारा</td><td class="n od-red">${RS(t.overdue)}</td></tr>
          ${sideR ? `<tr><td>Interest till date${new Set(st.bills.map(r => r.interest_bp || 0).filter(Boolean)).size > 1 ? ' @ various rates' : st.rate_bp ? ' @ ' + YJ.pct(st.rate_bp) + ' per month' : ''}</td><td class="n">${RS(t.interest)}</td></tr>` : ''}
          <tr><td>Less: on account (not adjusted against a bill)</td><td class="n">${t.onacc ? '− ' + RS(t.onacc) : '0.00'}</td></tr>
          <tr class="grand"><td>${sideR ? 'Total payable with interest' : 'Net payable'}</td><td class="n">Rs ${RS(t.payable)}</td></tr>
        </table>
      </div>
      <p class="od-req">${sideR ? 'Dear Sir, kindly arrange payment of the overdue amount at the earliest and send us the UTR / cheque details. If the payment is already made, please ignore this statement and share the details so that we can update our books. Thank you for your business.' : 'Dear Sir, this is our statement of the bills pending with us. Please confirm the balance. Thank you.'}</p>
      <div class="od-sign"><div class="od-fn" style="margin:0">Subject to Surat jurisdiction · E. &amp; O. E.<br>Computer-generated statement.</div><div class="od-for">For ${esc(co().name || '')}<i></i>Authorised Signatory</div></div>
      ${paperFoot(`${co().name || ''} · GSTIN ${co().gstin || ''}`)}
    </div>`;
  }

  function brokerPaper(bk) {
    const t = bk.totals, b = bk.broker;
    const body = bk.parties.map((ps, i) => `
        <tr class="odgrp"><td colspan="9">${i + 1}. ${esc(ps.party.name)} · ${esc([ps.party.address, ps.party.city].filter(Boolean).join(', '))} · GSTIN ${esc(ps.party.gstin || '—')} · ${esc(ps.party.phone || '')}</td></tr>
        ${ps.rows.map(billTr).join('')}
        ${totTr('Party total · ' + esc(ps.party.name) + (ps.totals.overdue ? ' · overdue ' + RS(ps.totals.overdue) : ' · nothing overdue'), ps.totals, 'odsub')}`).join('');
    return `<div class="paper od-paper" data-paper>
      ${paperHead('Broker-wise Outstanding', bk)}
      <div class="od-to">
        <div><div class="od-cap">Broker</div><div class="od-party">${esc(b ? b.name : 'Direct (no broker)')}</div><div>${esc(b ? [b.city, b.phone].filter(Boolean).join(' · ') : '')}</div><div>Parties whose bills were sold through this broker.</div></div>
        <div class="od-meta">
          <div><span>Parties</span><b>${bk.parties.length}</b></div>
          <div><span>Bills pending</span><b>${t.n} (${t.n_over} overdue)</b></div>
          <div><span>Statement date</span><b>${dmy(bk.asOn)}</b></div>
        </div>
      </div>
      <table class="pp-tbl od-tbl"><thead>${BILL_TH}</thead><tbody>${body}</tbody><tfoot>${totTr('Broker grand total · ' + esc(b ? b.name : 'Direct'), t, 'odtot')}</tfoot></table>
      <div class="od-sum">
        <div><div class="od-cap">Ageing summary</div>${ageStrip(t)}</div>
        <table class="od-sumt">
          <tr><td>Broker grand total pending</td><td class="n">${RS(t.pending)}</td></tr>
          <tr><td>Overdue total beyond धारा</td><td class="n od-red">${RS(t.overdue)}</td></tr>
          <tr><td>Interest till date</td><td class="n">${RS(t.interest)}</td></tr>
          <tr><td>Less: on account (not adjusted against a bill)</td><td class="n">${t.onacc ? '− ' + RS(t.onacc) : '0.00'}</td></tr>
          <tr class="grand"><td>Total payable with interest</td><td class="n">Rs ${RS(t.payable)}</td></tr>
        </table>
      </div>
      <p class="od-req">Dear Sir, kindly follow up with the above parties for the overdue bills and help us to receive the payment at the earliest. Thank you for your support.</p>
      <div class="od-sign"><div class="od-fn" style="margin:0">Subject to Surat jurisdiction · E. &amp; O. E.<br>Computer-generated statement.</div><div class="od-for">For ${esc(co().name || '')}<i></i>Authorised Signatory</div></div>
      ${paperFoot(`${co().name || ''} · GSTIN ${co().gstin || ''}`)}
    </div>`;
  }

  // WhatsApp text: *bold* is WhatsApp's own mark; shown bold in the phone preview
  const waHtml = txt => esc(txt).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
  function waPhone(name, phone, text, file) {
    return `<div class="waphone"><div class="wa-top"><span class="wa-av">${esc(String(name || '?').trim()[0] || '?')}</span><div><b>${esc(name || '')}</b><small>${esc(phone || '')}</small></div></div>
      <div class="wa-body"><span class="wa-day">Today</span>
        ${file ? `<div class="wa-msg wa-doc"><div class="wa-file"><span class="wa-pdf">PDF</span><div><b>${esc(file)}</b><small>1 page · PDF</small></div></div><span class="wa-time">now ✓</span></div>` : ''}
        <div class="wa-msg">${waHtml(text)}<span class="wa-time">now ✓</span></div></div>
      <div class="wa-bar"><span>Message</span><i>➤</i></div></div>`;
  }

  /* ---------- the preview popup: party (statement | WhatsApp | broker A4) or broker (A4 | WhatsApp) ---------- */
  const TONES = [['soft', 'Soft reminder'], ['due', 'Due reminder'], ['final', 'Final reminder']];

  function openParty(partyId, tab) { return docDialog({ mode: 'party', id: partyId, tab: tab || 'stmt', asOn: asOnNow() }); }
  function openBroker(brokerId, tab) { return docDialog({ mode: 'broker', id: brokerId || '', tab: tab || 'broker', asOn: asOnNow() }); }

  function docDialog(S) {
    S.tone = S.tone || 'due'; S.lang = S.lang || 'hi'; S.data = null; S.bk = null; S.wa = null; S.bwa = null;
    const d = YJ.dialog('<div class="dlg oddlg"><p class="note">Loading…</p></div>', {
      cls: 'big odlg', actions: {
        tab: (b, dd) => { S.tab = b.dataset.v; S.wa = null; go(dd); },
        tone: (b, dd) => { S.tone = b.dataset.v; S.wa = null; go(dd); },
        lang: (b, dd) => { S.lang = b.dataset.v; S.wa = null; go(dd); },
        print: (b, dd) => { const el = dd.querySelector('[data-paper]'); if (el) YJ.printPaper(el); },
        waparty: () => { if (S.wa && S.wa.phone !== undefined) YJ.whatsapp(S.wa.phone, S.wa.text); },
        wabroker: () => { if (S.bwa) YJ.whatsapp(S.bwa.phone, S.bwa.text); },
        copy: () => { const t = S.wa ? S.wa.text : ''; try { if (navigator.clipboard) navigator.clipboard.writeText(t).catch(() => {}); } catch (e) { /* not allowed here */ } YJ.toast('Message text copied.'); }
      }, onClose: () => {}
    });
    async function go(dd) {
      try { await load(); } catch (e) { YJ.dlgError(dd, e.message); }
      draw(dd);
    }
    // party mode: statement, then the WhatsApp texts (party and its broker) or the broker paper; broker mode: broker paper and its text
    async function load() {
      const lang = S.lang, tone = S.tone, asOn = S.asOn;
      if (S.mode === 'party') {
        if (!S.data) S.data = await YJ.get('outstanding/statement', { party_id: S.id, asOn });
        const bid = S.data.broker ? S.data.broker.id : '';
        if (S.tab === 'broker' && !S.bk && bid) S.bk = await YJ.get('outstanding/broker', { broker_id: bid, asOn });
        if (S.tab === 'wa' && !S.wa) {
          S.wa = await YJ.get('outstanding/reminder', { party_id: S.id, tone, lang, asOn });
          S.bwa = bid ? await YJ.get('outstanding/broker-reminder', { broker_id: bid, lang, asOn }) : null;
        }
      } else {
        if (!S.bk) S.bk = await YJ.get('outstanding/broker', { broker_id: S.id, asOn });
        if (S.tab === 'wa' && !S.wa) S.wa = await YJ.get('outstanding/broker-reminder', { broker_id: S.id, lang, asOn });
      }
    }
    function draw(dd) {
      const st = S.data, bk = S.bk;
      const isParty = S.mode === 'party';
      const tabs = isParty ? [['stmt', 'Statement (A4)'], ['wa', 'WhatsApp message'], ['broker', 'Broker-wise (A4)']] : [['broker', 'Broker-wise (A4)'], ['wa', 'WhatsApp message']];
      const title = isParty ? `Outstanding Statement · ${esc(st ? st.party.name : '')}` : `Broker-wise Outstanding · ${esc(bk ? (bk.broker ? bk.broker.name : 'Direct') : '')}`;
      const sub = S.tab === 'stmt' ? 'This is the paper the party receives (A4, print or save as PDF).' : S.tab === 'wa' ? 'This is the WhatsApp message that goes with the statement PDF.' : 'This is the paper the broker receives: all his parties, bill by bill.';
      let body = '';
      if (S.tab === 'stmt' && st) body = `<div class="odstage">${statementPaper(st)}</div>`;
      else if (S.tab === 'broker' && bk) body = isParty && !(st && st.broker) ? '<p class="note" style="padding:14px">These bills have no broker (direct). Open the party statement instead.</p>' : `<div class="odstage">${brokerPaper(bk)}</div>`;
      else if (S.tab === 'wa') body = waBody(isParty);
      dd.innerHTML = `<div class="dlg oddlg">
        <div class="head2" style="margin-bottom:0"><div><h2>${title}</h2><p class="note" style="text-align:left">${sub} As on ${dmy(S.asOn)}.</p></div><button data-close class="xs">Close</button></div>
        <div class="seg oi-dlg-tabs" role="tablist">${tabs.map(([v, l]) => `<button role="tab" aria-selected="${S.tab === v}" class="${S.tab === v ? 'on' : ''}" data-act="tab" data-v="${v}">${l}</button>`).join('')}</div>
        ${body}
        <div class="foot">
          ${S.tab === 'wa' ? '' : '<button data-act="print">Print / Save PDF</button>'}
          ${S.tab === 'wa' ? '' : (S.tab === 'stmt' ? '<button class="b-grn" data-act="tab" data-v="wa">WhatsApp</button>' : '')}
          <button data-close>Close</button>
        </div></div>`;
      fit(dd);
    }
    function waBody(isParty) {
      const w = S.wa;
      const toneChips = isParty ? `<div class="sec">Tone of the message</div><div class="chips">${TONES.map(([v, l]) => `<button class="chip ${S.tone === v ? 'on' : ''}" data-act="tone" data-v="${v}">${l}</button>`).join('')}</div>` : '';
      const langSeg = `<div class="sec">Language</div><div class="seg" role="group"><button class="${S.lang === 'hi' ? 'on' : ''}" data-act="lang" data-v="hi">हिंदी</button><button class="${S.lang === 'en' ? 'on' : ''}" data-act="lang" data-v="en">English</button></div>`;
      const phone = w ? waPhone(w.name, w.phone, w.text, isParty ? w.file_name : '') : '';
      const hasBroker = isParty && S.data && S.data.broker;
      const bw = S.bwa;
      return `<div class="odwa"><div>${w ? phone : '<p class="note">Loading…</p>'}</div>
        <div class="odwa-side">${toneChips}${langSeg}
          <div class="sec">Goes to</div>
          <div class="yjtotals"><span>${isParty ? 'Party' : 'Broker'} <b>${esc(w ? w.name : '')}</b>${w && w.phone ? ' · ' + esc(w.phone) : ''}</span>${hasBroker ? `<span>Broker <b>${esc(S.data.broker.name)}</b>${S.data.broker.phone ? ' · ' + esc(S.data.broker.phone) : ''}</span>` : ''}</div>
          <p class="note" style="text-align:left">Statement PDF goes with this message: use "Print / Save PDF" first, then attach it in WhatsApp. Nothing is sent by the software.</p>
          <div class="odwa-btns">
            ${isParty ? `<button class="b-grn" data-act="waparty" ${w ? '' : 'disabled'}>Send to party</button>` : ''}
            ${hasBroker && bw ? '<button class="b-grn" data-act="wabroker">Send to broker</button>' : ''}
            ${!isParty && w ? `<button class="b-grn" data-act="waparty">Send to broker</button>` : ''}
            <button data-act="copy">Copy text</button>
          </div></div></div>`;
    }
    function fit(dd) {
      const stage = dd.querySelector('.odstage'), paper = dd.querySelector('.od-paper');
      if (!stage || !paper) return;
      paper.style.zoom = 1;
      const room = stage.clientWidth - 24;
      if (room > 0 && room < paper.offsetWidth) paper.style.zoom = room / paper.offsetWidth;
    }
    go(d);
    return d;
  }

  /* =====================================================================
     FOLLOW-UP NOTE (Outstanding > Follow-up note)
     ===================================================================== */
  async function openFollow(partyId) {
    const D = LAST.D || { rows: [], asOn: YJ.today() };
    const asOn = asOnNow();
    const F = await YJ.get('followups', { party_id: partyId });
    const mine = D.rows.filter(r => r.party_id === partyId);
    const pend = sum(mine, r => r.pending), od = sum(mine.filter(r => r.overdue), r => r.pending);
    const parties = uniq(D.rows.map(r => r.party_id)).sort((a, b) => pname(a).localeCompare(pname(b)));
    const hist = (F.rows || []).map(f => `<tr><td>${dmy(f.date)}</td><td>${esc(f.note)}</td><td>${f.next_date ? (f.next_date < asOn ? YJ.chip(dmy(f.next_date) + ' · passed', 'rt-red') : YJ.chip(dmy(f.next_date), 'rt-ch')) : none}</td><td>${f.promise_amount ? RS(f.promise_amount) : none}</td><td>${esc(f.by_name || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="c note">No follow-up note yet.</td></tr>';
    YJ.dialog(`<form class="dlg" onsubmit="return false">
      <div class="head2"><div><h2>Follow-up note · ${esc(pname(partyId))}</h2><p class="note">उघराणी की बात यहाँ लिखो। वादे की तारीख़ निकल जाए तो Dashboard पर alert आता है।</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="oi-fu-kpi">
        <div class="card pad"><small class="note">Pending</small><div><b>Rs ${RS(pend)}</b></div></div>
        <div class="card pad"><small class="note">Overdue beyond धारा</small><div class="c-red"><b>Rs ${RS(od)}</b></div></div>
        <div class="card pad"><small class="note">Bills pending</small><div><b>${mine.length}</b></div></div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="fgrid">
        <label>Party <select name="party_id">${parties.map(p => `<option value="${esc(p)}" ${p === partyId ? 'selected' : ''}>${esc(pname(p))}</option>`).join('')}</select></label>
        <label>तारीख़ (Date) <input type="date" name="date" value="${YJ.today()}" max="${YJ.today()}"></label>
        <label class="w2">क्या बात हुई (What was said) <textarea name="note" rows="3" style="border:1px solid var(--line);border-radius:9px;padding:8px;font:inherit" placeholder="Example: spoke to the party, payment promised"></textarea></label>
        <label>अगली तारीख़ (वादा) <input type="date" name="next_date" value="${YJ.calc.addDays(YJ.today(), 5)}" min="${YJ.today()}"></label>
        <label>Promised amount (Rs, optional) <input name="promise_amount" inputmode="decimal" placeholder="0.00"></label>
      </div>
      <div class="sec">Earlier notes</div>
      <div class="scroll yjtbl" style="max-height:30vh"><table><thead><tr><th>तारीख़</th><th>क्या बात हुई</th><th>अगली तारीख़ (वादा)</th><th class="n">Promised</th><th>By</th></tr></thead><tbody>${hist}</tbody></table></div>
      <div class="foot"><button type="button" data-close>Cancel</button><button type="button" class="b-grn" data-act="save">Save Note</button></div>
    </form>`, {
      actions: {
        save: (btn, d) => YJ.busy(btn, async () => {
          const v = n => (d.querySelector(`[name="${n}"]`) || {}).value || '';
          const amt = v('promise_amount').trim();
          const paise = amt ? YJ.calc.toPaise(amt) : 0;
          if (amt && (Number.isNaN(paise) || paise < 0)) { YJ.dlgError(d, 'Promised amount is not a number'); return; }
          await YJ.post('followups', { party_id: v('party_id'), date: v('date'), note: v('note').trim(), next_date: v('next_date') || '', promise_amount: paise });
          YJ.closeDialog(); YJ.toast('Follow-up note saved'); YJ.refresh();
        }).catch(e => YJ.dlgError(d, e.message))
      }
    });
  }

  /* =====================================================================
     INTEREST (finance/interest)
     ===================================================================== */
  YJ.screen('finance/interest', { title: 'Interest', roles: ['owner', 'accountant', 'sales', 'viewer'], render: renderInterest });

  async function renderInterest(el, ctx) {
    const st = ctx.state;
    if (!st.init) Object.assign(st, { party: '', asOn: YJ.today(), rate: '', sel: {}, q: '', init: 1 });
    const rate_bp = YJ.calc.toBp(st.rate || '');
    const params = { asOn: st.asOn, party_id: st.party || '' };
    if (rate_bp > 0) params.rate_bp = rate_bp;
    const I = await YJ.get('interest', params);
    CTX.asOn = st.asOn;
    const parties = YJ.parties('customer').slice().sort((a, b) => a.name.localeCompare(b.name));
    const pick = () => I.rows.filter(r => st.sel[r.bill_id] && r.unbilled > 0);

    ctx.actions({
      sel: (id, btn) => { if (st.sel[id]) delete st.sel[id]; else st.sel[id] = 1; YJ.redraw(); },
      selall: () => { const all = I.rows.filter(r => r.unbilled > 0); const on = all.every(r => st.sel[r.bill_id]); all.forEach(r => { if (on) delete st.sel[r.bill_id]; else st.sel[r.bill_id] = 1; }); YJ.redraw(); },
      note: () => {
        if (!st.party) { YJ.toast('Choose the party first: a debit note is made for one party'); return; }
        const ids = pick().map(r => r.bill_id);
        openNote({ party_id: st.party, bill_ids: ids.length ? ids : I.rows.filter(r => r.unbilled > 0).map(r => r.bill_id), asOn: st.asOn, rate_bp });
      },
      statement: () => printInterest(I, st),
      remind: () => { if (!st.party) { YJ.toast('Choose the party first'); return; } openParty(st.party, 'wa'); },
      view: id => openNoteView(id),
      waive: id => openNoteView(id),
      cancel: id => openNoteView(id)
    });
    el.addEventListener('change', e => {
      const t = e.target;
      if (t.matches('[data-if="party"]')) { st.party = t.value; st.sel = {}; ctx.reload(); }
      else if (t.matches('[data-if="asOn"]')) { st.asOn = t.value || YJ.today(); ctx.reload(); }
      else if (t.matches('[data-if="rate"]')) { st.rate = t.value; ctx.reload(); }
    });
    el.addEventListener('input', e => { if (e.target.matches('[data-search="q"]')) { st.q = e.target.value; YJ.redraw(); } });
    ctx.draw(() => { el.innerHTML = interestHtml(st, I, parties, rate_bp); });
  }

  function interestHtml(st, I, parties, rate_bp) {
    const k = I.kpi;
    const kpis = [
      { l: 'Interest due', v: YJ.money(k.due), s: `${k.due_n} bills to bill`, c: 'c-amb' },
      { l: 'Debit Notes made', v: `${k.notes_n} <em>notes</em>`, s: `Rs ${RS(k.notes_total)} with GST`, c: 'c-ind' },
      { l: 'Interest received', v: YJ.money(k.received), s: 'against interest debit notes', c: 'c-grn' },
      { l: 'Waived (छोड़ा)', v: YJ.money(k.waived), s: 'waived by the owner', c: 'c-red' }
    ];
    const kpiHtml = `<div class="kpis lg4">${kpis.map(x => `<div class="kpi card ${x.c}"><small>${esc(x.l)}</small><b>${x.v}</b><span>${esc(x.s)}</span></div>`).join('')}</div>`;
    const selected = I.rows.filter(r => st.sel[r.bill_id] && r.unbilled > 0);
    const billable = I.rows.filter(r => r.unbilled > 0);
    const allOn = billable.length && billable.every(r => st.sel[r.bill_id]);
    const cols = [
      { k: 'chk', l: `<input type="checkbox" data-act="selall" aria-label="All" ${allOn ? 'checked' : ''}>`, x: false, r: r => r.unbilled > 0 ? `<input type="checkbox" data-act="sel" data-id="${esc(r.bill_id)}" aria-label="Select bill ${esc(r.doc_no)}" ${st.sel[r.bill_id] ? 'checked' : ''}>` : '' },
      { k: 'p', l: 'Party', v: r => r.party_name, r: r => `<b class="nw">${esc(r.party_name)}</b>` },
      { k: 'no', l: 'Bill No', v: r => r.doc_no, r: r => nw(esc(r.doc_no)) },
      { k: 'due', l: 'Due Date', v: r => r.due_date, r: r => nw(dmy(r.due_date)) },
      { k: 'paid', l: 'Paid Date', v: r => r.paid_on || '', r: r => (r.paid_on ? nw(dmy(r.paid_on)) : none) },
      { k: 'ov', l: 'Overdue Amount', n: 1, v: r => r.overdue_amount, r: r => (r.overdue_amount ? RS(r.overdue_amount) : none) },
      { k: 'late', l: 'Days late', n: 1, v: r => r.days, r: r => (r.days ? YJ.chip(r.days + ' days', 'rt-red') : none) },
      { k: 'rate', l: 'Rate % per month', n: 1, v: r => r.rate_bp, r: r => (r.rate_bp ? YJ.pct(r.rate_bp) : none) },
      { k: 'int', l: 'Interest', n: 1, v: r => r.interest, r: r => `<b>${RS(r.interest)}</b>` },
      { k: 'dn', l: 'Debit Note No', v: r => r.note_no, r: r => (r.note_no ? nw(esc(r.note_no)) : none) },
      { k: 'st', l: 'Status', v: r => r.status, r: r => YJ.chip(r.status, statusChip(r.status)) }
    ];
    const bills = YJ.table('oi-bills', cols, I.rows, { empty: 'No bill with interest or overdue money for this filter.' });
    const foot = `<div class="pad yjtotals" style="padding:10px 14px;border-top:1px solid var(--line)"><span>Bills <b>${I.rows.length}</b></span><span>Interest till date <b>${RS(sum(I.rows, r => r.interest))}</b></span><span>Interest to bill <b>${RS(sum(I.rows, r => r.unbilled))}</b></span><span>Selected <b>${selected.length}</b> · <b>${RS(sum(selected, r => r.unbilled))}</b></span></div>`;
    const notesCols = [
      { k: 'no', l: 'Debit Note No', v: n => n.note_no, r: n => nw(esc(n.note_no)) },
      { k: 'd', l: 'Date', v: n => n.date, r: n => nw(dmy(n.date)) },
      { k: 'p', l: 'Party', v: n => n.party_name, r: n => esc(n.party_name || '') },
      { k: 'b', l: 'Bills', n: 1, v: n => n.bill_count, r: n => n.bill_count },
      { k: 'amt', l: 'Interest', n: 1, v: n => n.amount, r: n => RS(n.amount) },
      { k: 'gst', l: 'GST', n: 1, v: n => n.gst, r: n => (n.gst ? RS(n.gst) : none) },
      { k: 'tot', l: 'Total', n: 1, v: n => n.total, r: n => `<b>${RS(n.total)}</b>` },
      { k: 'st', l: 'Status', v: n => n.status, r: n => YJ.chip(n.status === 'posted' ? 'Posted' : n.status === 'waived' ? 'Waived' : 'Cancelled', n.status === 'posted' ? 'rt-grn' : n.status === 'waived' ? 'rt-ch' : 'rt-mut') },
      { k: 'rm', l: 'Remarks', v: n => n.remarks || n.waive_reason || '', r: n => esc(n.remarks || (n.waive_reason ? 'Waived: ' + n.waive_reason : '')) },
      { k: 'act', l: '', x: false, r: n => `<div class="acts"><button data-act="view" data-id="${esc(n.id)}">View</button></div>` }
    ];
    const notes = YJ.table('oi-notes', notesCols, I.notes, { empty: 'No interest debit note yet.', max: '40vh', onRow: id => openNoteView(id) });
    const pname2 = st.party ? pname(st.party) : 'all parties';
    return `${kpiHtml}
      <div class="tool card oi-tool">
        <select data-if="party" aria-label="Party"><option value="">Party: all customers</option>${parties.map(p => `<option value="${esc(p.id)}" ${st.party === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <label style="display:flex;align-items:center;gap:6px">As on date <input type="date" class="auto" value="${esc(st.asOn)}" max="${YJ.today()}" data-if="asOn"></label>
        <label style="display:flex;align-items:center;gap:6px">Rate % per month <input type="number" step="0.01" min="0" max="100" class="auto" style="width:110px" placeholder="${I.rate_bp ? '' : 'party rate'}" value="${esc(st.rate)}" data-if="rate" aria-label="Rate % per month"></label>
        <div class="sp">
          <button class="b-ind" data-act="note">Make Debit Note</button>
          <button class="b-pdf" data-act="statement">Interest Statement (PDF)</button>
          <button data-act="remind">WhatsApp</button>
        </div>
      </div>
      <div class="card">${bills}${foot}</div>
      <p class="note" style="margin-top:8px">Interest = overdue amount × (monthly % ÷ 30) × days after the due date, counted again on each part payment, for ${esc(pname2)} as on ${dmy(st.asOn)}. Tick the bills, then Make Debit Note. A bill already charged is not charged again.${st.rate ? ' The rate typed above replaces the party rate for this view.' : ''}</p>
      <div class="card" style="margin-top:12px">
        <div class="head2"><div><h3>Interest debit notes</h3><p class="note">Posted notes: Customer Dr, Interest Income Cr (GST as set in Settings). Waive is for the owner, with a reason.</p></div></div>
        ${notes}
      </div>`;
  }
  const statusChip = s => ({ 'To bill': 'rt-amb', 'Debit note made': 'rt-grn', Waived: 'rt-ch', 'Not due': 'rt-mut', 'Interest off': 'rt-mut', Paid: 'rt-grn', 'Paid on time': 'rt-grn' })[s] || 'rt-mut';

  // Interest statement (A4) from the screen rows
  function printInterest(I, st) {
    const party = st.party ? pname(st.party) : 'All customers';
    const rows = I.rows.map(r => `<tr><td>${esc(r.doc_no)}</td><td>${esc(r.party_name)}</td><td>${dmy(r.due_date)}</td><td>${r.paid_on ? dmy(r.paid_on) : '—'}</td><td class="r">${r.overdue_amount ? RS(r.overdue_amount) : '—'}</td><td class="r">${r.days}</td><td class="r">${r.rate_bp ? YJ.pct(r.rate_bp) : '—'}</td><td class="r"><b>${RS(r.interest)}</b></td><td>${esc(r.note_no || '')}</td><td>${esc(r.status)}</td></tr>`).join('');
    const tot = sum(I.rows, r => r.interest), toBill = sum(I.rows, r => r.unbilled);
    const html = `<div class="paper od-paper" data-paper>
      <div class="od-hd"><div><div class="od-co">${esc(co().name || 'YAMUNAJI CREATION')}</div><div>GSTIN: <b>${esc(co().gstin || '')}</b></div></div></div>
      <div class="pp-title">Interest Statement as on ${dmy(st.asOn)}</div>
      <div class="od-to"><div><div class="od-cap">Party</div><div class="od-party">${esc(party)}</div></div>
        <div class="od-meta"><div><span>Statement date</span><b>${dmy(st.asOn)}</b></div><div><span>Rate</span><b>${I.rate_bp ? YJ.pct(I.rate_bp) + ' per month (typed)' : 'party rate per bill'}</b></div></div></div>
      <table class="pp-tbl od-tbl"><thead><tr><th>Bill No</th><th>Party</th><th>Due Date</th><th>Paid Date</th><th class="r">Overdue Amount</th><th class="r">Days late</th><th class="r">Rate %/month</th><th class="r">Interest</th><th>Debit Note</th><th>Status</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="10" class="c">No interest on these bills.</td></tr>'}</tbody>
        <tfoot><tr class="odtot"><td colspan="7">Total interest till date</td><td class="r">${RS(tot)}</td><td colspan="2"></td></tr><tr class="odsub"><td colspan="7">Interest not yet billed</td><td class="r">${RS(toBill)}</td><td colspan="2"></td></tr></tfoot></table>
      <p class="od-fn">Interest = overdue amount × (monthly % ÷ 30) × days after due date. Each part payment restarts the count on the balance left.</p>
      <div class="od-sign"><div class="od-fn" style="margin:0">Subject to Surat jurisdiction · E. &amp; O. E.</div><div class="od-for">For ${esc(co().name || '')}<i></i>Authorised Signatory</div></div>
      <div class="pp-foot"><span>${esc(co().name || '')}</span><span>Computer generated statement</span></div></div>`;
    YJ.paper(html, { title: 'Interest Statement' });
  }

  /* ---------- interest debit note popup (made from Interest, Outstanding, or interest_note.new) ---------- */
  function openNote(o) {
    let rateNow = o.rate_bp || 0, lastKey = '', prev = null;
    const party = o.party_id;
    const d = YJ.dialog('<div class="dlg"><p class="note">Loading…</p></div>', {
      cls: 'big', onInput: () => {}, actions: {
        save: (btn, dd) => YJ.busy(btn, async () => {
          if (!prev || !prev.rows.length || prev.not_applicable) throw new Error('No interest is due on the selected bills');
          const date = dd.querySelector('[name="date"]').value, remarks = dd.querySelector('[name="remarks"]').value.trim();
          const res = await YJ.post('interest/notes', { party_id: party, date, bill_ids: prev.rows.map(r => r.bill_id), rate_bp: rateNow || 0, remarks });
          YJ.closeDialog(); YJ.toast(`Interest debit note ${res.note_no} saved: Rs ${RS(res.total)}`); YJ.refresh();
        }).catch(e => YJ.dlgError(dd, e.message))
      }
    });
    const bindChanges = dd => {
      dd.addEventListener('change', e => { if (e.target.matches('[name="date"],[name="rate"]')) { if (e.target.name === 'rate') rateNow = YJ.calc.toBp(e.target.value) || 0; refresh(dd); } });
    };
    async function refresh(dd) {
      const di = dd.querySelector('[name="date"]');
      const date = (di && di.value) || o.asOn || YJ.today();
      const key = date + '|' + rateNow + '|' + o.bill_ids.join(',');
      if (key !== lastKey || !prev) {
        lastKey = key;
        prev = await YJ.get('interest/preview', { party_id: party, asOn: date, bills: o.bill_ids.join(','), rate_bp: rateNow || undefined });
      }
      draw(dd);
    }
    function draw(dd) {
      const p = prev || { rows: [], amount: 0, gst: 0, total: 0, gst_bp: 0 };
      const name = pname(party);
      dd.innerHTML = `<div class="dlg">
        <div class="head2"><div><h2>Interest Debit Note · ${esc(name)}</h2><p class="note">Interest on overdue bills as on the date below. Interest already charged is left out. Customer Dr, Interest Income Cr.</p></div><button data-close class="xs">Close</button></div>
        <p class="yjerr" data-err></p>
        <div class="yjgrid g2">
          <div class="yjleft"><div class="fgrid">
            <label>Debit Note No <input value="(auto on save)" readonly class="auto"></label>
            <label>Date <input type="date" name="date" value="${esc(o.asOn || YJ.today())}" max="${YJ.today()}"></label>
            <label class="w2">Party <input value="${esc(name)}" readonly class="auto"></label>
            <label>Rate % per month <input type="number" step="0.01" min="0" name="rate" value="${rateNow ? YJ.inVal(rateNow) : ''}" placeholder="party rate"></label>
            <label>Remarks <input name="remarks" value=""></label>
          </div>
          ${p.not_applicable ? '<p class="yjerr">Interest is switched off for this party (Party master). No note can be made.</p>' : ''}
          </div>
          <div class="yjright"><div class="scroll yjtbl dense" style="max-height:46vh"><table><thead><tr><th>Bill No</th><th>Due Date</th><th class="n">Overdue Amount</th><th class="n">Days late</th><th class="n">Rate %</th><th class="n">Interest</th></tr></thead>
            <tbody>${p.rows.map(r => `<tr><td>${esc(r.doc_no)}</td><td>${dmy(r.due_date)}</td><td class="n">${RS(r.overdue_amount)}</td><td class="n">${r.days}</td><td class="n">${YJ.pct(r.rate_bp)}</td><td class="n"><b>${RS(r.unbilled)}</b></td></tr>`).join('') || '<tr><td colspan="6" class="c note">No interest is due on these bills as on this date.</td></tr>'}</tbody></table></div></div>
        </div>
        <div class="foot"><div class="l yjtotals"><span>Interest <b>${RS(p.amount)}</b></span><span>GST ${(p.rates || []).length > 1 ? '(' + p.rates.map(r => YJ.pct(r.gst_bp)).join(' + ') + ', as on the invoice)' : p.gst_bp ? '(' + YJ.pct(p.gst_bp) + ')' : '(none)'} <b>${RS(p.gst)}</b></span><span>Debit note total <b>${RS(p.total)}</b></span></div>
          <button data-close>Cancel</button><button class="b-grn" data-act="save" ${!p.rows.length || p.not_applicable ? 'disabled' : ''}>Save Debit Note</button></div>
      </div>`;
    }
    bindChanges(d);
    refresh(d);
    return d;
  }

  // view one note (A4 paper, print, WhatsApp text), with waive / cancel where the role allows
  async function openNoteView(id) {
    const V0 = await YJ.get('interest/notes/' + encodeURIComponent(id));
    const n = V0.note, c = V0.company || co(), canCancel = YJ.canWrite() && n.status === 'posted', canWaive = YJ.isOwner() && n.status === 'posted';
    const addr = [c.address, c.city, c.pin].filter(Boolean).join(', ');
    const paper = `<div class="paper od-paper" data-paper>
      <div class="od-hd"><div><div class="od-co">${esc(c.name || 'YAMUNAJI CREATION')}</div><div>${esc(addr)}</div><div>GSTIN: <b>${esc(c.gstin || '')}</b></div></div>
        <div class="od-meta" style="min-width:220px"><div><span>Debit note no</span><b>${esc(n.note_no)}</b></div><div><span>Date</span><b>${dmy(n.date)}</b></div><div><span>Status</span><b>${esc(n.status)}</b></div></div></div>
      <div class="pp-title">Interest Debit Note</div>
      <div class="od-note-to"><div><div class="od-cap">To</div><div class="od-party">${esc(V0.party ? V0.party.name : '')}</div><div>${esc(V0.party ? [V0.party.address, V0.party.city].filter(Boolean).join(', ') : '')}</div><div>GSTIN: <b>${esc(V0.party ? V0.party.gstin || '—' : '—')}</b></div></div></div>
      <table class="pp-tbl od-tbl"><thead><tr><th>Bill No</th><th>Due Date</th><th class="r">Overdue Amount</th><th class="r">Days late</th><th class="r">Rate %/month</th><th class="r">Interest</th></tr></thead>
        <tbody>${V0.lines.map(l => `<tr><td>${esc(l.bill_no)}</td><td>${dmy(l.due_date)}</td><td class="r">${RS(l.overdue_amount)}</td><td class="r">${l.days}</td><td class="r">${YJ.pct(l.rate_bp)}</td><td class="r">${RS(l.interest)}</td></tr>`).join('')}</tbody>
        <tfoot><tr class="odtot"><td colspan="5">Interest</td><td class="r">${RS(n.amount)}</td></tr><tr><td colspan="5">GST on interest</td><td class="r">${RS(n.gst)}</td></tr><tr class="odtot"><td colspan="5">Total of this debit note</td><td class="r">Rs ${RS(n.total)}</td></tr></tfoot></table>
      ${n.remarks ? `<p class="od-fn">Remarks: ${esc(n.remarks)}</p>` : ''}
      ${n.status !== 'posted' ? `<p class="od-fn">${esc(n.status === 'waived' ? 'Waived by the owner' : 'Cancelled')}${n.waive_reason ? ': ' + esc(n.waive_reason) : ''}</p>` : ''}
      <div class="od-sign"><div class="od-fn" style="margin:0">Interest = overdue amount × (monthly % ÷ 30) × days after due date.<br>Computer-generated document.</div><div class="od-for">For ${esc(c.name || '')}<i></i>Authorised Signatory</div></div>
      <div class="pp-foot"><span>${esc(c.name || '')} · GSTIN ${esc(c.gstin || '')}</span><span>${esc(n.note_no)}</span></div></div>`;
    const wtext = [`Namaste ${V0.party ? V0.party.name : ''},`, '', `${c.name || ''}: interest debit note *${n.note_no}* dated ${dmy(n.date)} for *Rs ${RS(n.total)}* (interest Rs ${RS(n.amount)}${n.gst ? ' + GST Rs ' + RS(n.gst) : ''}).`, '', 'Please arrange the payment. Thank you.'].join('\n');
    const d = YJ.paper(paper, {
      title: 'Interest Debit Note · ' + n.note_no,
      extra: canWaive ? '<button class="b-red" data-act="waive">Waive (owner)</button>' : canCancel ? '<button class="b-red" data-act="cancel">Cancel note</button>' : '',
      wa: V0.party ? { phone: V0.party.phone || '', text: wtext } : null,
      actions: {
        waive: async (b, dd) => { const reason = await YJ.ask('Waive this interest debit note', { label: 'Reason (required)', required: true }); if (!reason) return; await YJ.post('interest/notes/' + encodeURIComponent(id) + '/waive', { reason }); YJ.closeDialog(); YJ.toast('Interest waived: ' + n.note_no); YJ.refresh(); },
        cancel: async () => { if (!(await YJ.confirm('Cancel interest debit note ' + n.note_no + '? Its interest will be billable again.', { ok: 'Cancel note', danger: true }))) return; await YJ.post('interest/notes/' + encodeURIComponent(id) + '/cancel', {}); YJ.closeDialog(); YJ.toast('Cancelled: ' + n.note_no); YJ.refresh(); }
      }
    });
    return d;
  }

  /* =====================================================================
     CROSS-AREA ACTIONS (called from other screens with YJ.run)
     ===================================================================== */
  YJ.action('interest_note.new', a => openNote({ party_id: a.party_id, bill_ids: a.bill_ids || [], asOn: asOnNow(), rate_bp: 0 }));
  YJ.action('interest_note.view', a => openNoteView(a.id));
  YJ.action('outstanding.statement', a => openParty(a.party_id, 'stmt'));
  YJ.action('outstanding.remind', a => openParty(a.party_id, 'wa'));

})();
