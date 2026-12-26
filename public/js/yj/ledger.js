/* YJ screens: ledger (Finance > Ledger).
   Party or ledger account for the period of the one period dropdown: opening, every entry with the running balance Dr / Cr,
   bill-wise view, click-through to the source document, Ledger Account A4 paper, WhatsApp ledger, balance confirmation letter
   (A4 with tear-off slip), Excel export. Ported from the approved mockup (yj-ui-ledger/js/screen-ledger.js): same markup and classes.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ;

  YJ.css('ledger', `
.kpis.lg4{grid-template-columns:repeat(4,minmax(0,1fr))}
.kpis.lg4 .kpi b{white-space:normal;overflow-wrap:anywhere;font-size:clamp(17px,1.6vw,22px)}
@media (max-width:900px){.kpis.lg4{grid-template-columns:repeat(2,minmax(0,1fr))}}
.lgtool{align-items:flex-end}
.lgtool label{flex:none}
.lgtool .lgpickw{flex:1 1 240px;max-width:340px}
.lgtool .lgpickw .search{max-width:none;width:100%}
.lgtool .yjpick{position:relative;display:block;width:100%}
.lgtool .yjpick .pop{left:0;right:auto;width:100%;min-width:100%;max-height:50vh;overflow:auto}
.lgtool .seg button{min-height:34px;min-width:52px}
.lgtool .sp{display:flex;flex-wrap:wrap;gap:6px;margin-left:auto}
.lginfo{padding:10px 14px;margin-bottom:12px}
.lgtbl td.lg-d{white-space:nowrap}
.lgtbl td.lg-p{min-width:220px}
.lgtbl td.lg-p b{font-weight:600}
.lgtbl td .small{white-space:normal}
.lgtbl tr.lg-ob td,.lgtbl tr.lg-tot td,.lgtbl tr.lg-cb td{background:var(--soft);font-weight:700}
.lgtbl tr.lg-cb td{border-top:2px solid var(--ind);color:var(--ind);font-size:15px}
.lgtbl tr.lg-bill td{background:var(--soft);border-top:2px solid var(--line)}
.lgtbl tr.lg-adj td:first-child{padding-left:26px}
.lgtbl tr.lg-adj td{color:var(--mute)}
.lgtbl tr.lg-adj td.n{color:var(--ink)}
.lgtbl tr.click{cursor:pointer}
.lgempty{padding:22px;display:grid;gap:8px;justify-items:start}
dialog.yjdlg.lgdlg{width:min(1000px,96vw)}
.lgdoc>.seg{justify-self:start;flex-wrap:wrap}
.lgdoc .lgnote{font-size:12.5px}
.lgwa{display:grid;grid-template-columns:auto minmax(0,1fr);gap:22px;align-items:start}
.lgwaside{display:grid;gap:10px;align-content:start}
@media (max-width:800px){.lgwa{grid-template-columns:minmax(0,1fr);justify-items:center}.lgwaside{width:100%}}
@media (max-width:700px){.lgtool .lgpickw{flex:1 1 100%;max-width:none}.lgtool .sp{margin-left:0}}
`);

  /* ---------- formatting ---------- */
  const rs = p => YJ.rs(Math.abs(p || 0));                                   // 1234500 -> "12,345.00" (unsigned)
  const amt = p => (p ? rs(p) : '');                                         // entry cells: blank when zero
  const bal = p => (p ? YJ.drcr(p) : '0.00');                                // balance: "1,234.00 Dr" / "Cr" / "0.00"
  const dmy = iso => YJ.dmy(iso);
  const TYPE_CHIP = { Sales: 'rt-ch', Receipt: 'rt-grn', Payment: 'rt-grn', 'Credit Note': 'rt-amb', 'Cheque Return': 'rt-red', Interest: 'st-org',
    'Mill Bill': 'rt-ch', 'Job Bill': 'rt-ch', Purchase: 'rt-ch', Expense: 'rt-mut', Brokerage: 'rt-mut', TDS: 'rt-mut', 'Debit Note': 'st-org', Opening: 'rt-mut',
    Journal: 'rt-mut', Contra: 'rt-mut', Depreciation: 'rt-mut', 'Stock Adj': 'rt-mut' };
  const chip = t => `<span class="chip ${TYPE_CHIP[t] || 'rt-mut'}">${esc(t)}</span>`;
  const ROLE_WORD = { customer: 'Customer', weaver: 'Weaver', mill: 'Mill', jobber: 'Jobber', broker: 'Broker', transport: 'Transport', supplier: 'Supplier' };
  const PERIOD_WORD = (p) => dmy(p.from) + ' to ' + dmy(p.to);

  /* ---------- the account picker: parties and ledgers from the boot answer ---------- */
  function pickItems() {
    const out = [];
    (YJ.boot.parties || []).filter(p => p.active).forEach(p => out.push({ id: 'p:' + p.id, label: p.name,
      sub: [(p.roles || []).map(r => ROLE_WORD[r] || r).join(', '), p.city].filter(Boolean).join(' · ') }));
    (YJ.boot.ledgers || []).filter(l => l.active).forEach(l => out.push({ id: 'l:' + l.id, label: l.name, sub: 'Ledger' }));
    return out;
  }
  function defaultAcc() {
    const cu = YJ.parties('customer')[0] || YJ.parties()[0];
    return cu ? 'p:' + cu.id : '';
  }
  // 'p:<id>' or 'l:<id>' -> the query for GET ledger
  const queryOf = acc => { if (!acc) return null; const [k, id] = [acc.slice(0, 1), acc.slice(2)]; return k === 'p' ? { party_id: id } : { ledger_id: id }; };

  /* ---------- the one answer, drawn three ways: screen, A4 paper, WhatsApp / letter ---------- */
  function overdueBills(d) { return d.bills.filter(b => b.pending > 0 && b.over_days > 0); }
  function accountLines(d) {
    const a = d.account, out = [['Ledger', a.name]];
    if (a.type === 'party') {
      out.push(['Type', (a.roles || []).map(r => ROLE_WORD[r] || r).join(', ') || '—'], ['GSTIN', a.gstin || '—'], ['Broker', a.broker_name || '—'],
        ['धारा', a.credit_days ? a.credit_days + ' days' : '—'], ['Interest', a.interest_on && a.interest_bp ? YJ.pct(a.interest_bp) + ' per month' : 'not applicable']);
    } else out.push(['Group', a.group || '—'], ['Nature', a.nature || '—']);
    return out;
  }

  // ----- date-wise table (screen) -----
  function dateTable(d) {
    const body = d.rows.map((r, i) => `<tr class="click" data-act="open" data-id="${i}" title="Open ${esc(r.vtype)} ${esc(r.vno)}">
      <td class="lg-d">${dmy(r.date)}</td><td>${chip(r.vtype)}</td><td><span class="lnk">${esc(r.vno || '—')}</span></td>
      <td class="lg-p"><b>${esc(r.particulars || '—')}</b>${r.narration ? `<small class="small">${esc(r.narration)}</small>` : ''}</td>
      <td class="n">${amt(r.dr)}</td><td class="n">${amt(r.cr)}</td><td class="n"><b>${bal(r.bal)}</b></td></tr>`).join('');
    const none = d.rows.length ? '' : '<tr><td colspan="7" class="c note">No entries in this period.</td></tr>';
    return `<div class="scroll yjtbl lgtbl" tabindex="0"><table>
      <thead><tr><th>Date</th><th>Voucher Type</th><th>Voucher No</th><th>Particulars</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead>
      <tbody>
        <tr class="lg-ob"><td class="lg-d">${dmy(d.from)}</td><td></td><td></td><td>Opening Balance</td><td class="n"></td><td class="n"></td><td class="n">${bal(d.opening)}</td></tr>
        ${body}${none}
      </tbody>
      <tfoot>
        <tr class="lg-tot"><td colspan="4">Total for the period (${d.rows.length} entries)</td><td class="n">${rs(d.dr)}</td><td class="n">${rs(d.cr)}</td><td></td></tr>
        <tr class="lg-cb"><td class="lg-d">${dmy(d.to)}</td><td></td><td></td><td>Closing Balance</td><td class="n"></td><td class="n"></td><td class="n">${bal(d.closing)}</td></tr>
      </tfoot></table></div>`;
  }

  // ----- bill-wise table (screen) -----
  function billTable(d) {
    const overChip = b => b.pending === 0 ? '<span class="chip rt-grn">Settled</span>' : b.over_days > 0 ? `<span class="chip rt-red">${b.over_days} days over</span>` : '<span class="chip rt-mut">Not due</span>';
    const groups = d.bills.map((b, gi) => {
      const head = `<tr class="lg-bill click" data-act="openb" data-id="${gi}:b" title="Open ${esc(b.vtype)} ${esc(b.doc_no)}">
        <td class="lg-d">${dmy(b.doc_date)}</td><td>${chip(b.vtype)}</td><td><span class="lnk">${esc(b.doc_no)}</span></td>
        <td class="lg-p"><b>${esc(b.vtype)}</b><small class="small">Bill amount Rs ${rs(b.amount)}</small></td>
        <td class="n">${amt(b.dr)}</td><td class="n">${amt(b.cr)}</td>
        <td class="n"><b>${rs(b.pending)}</b></td><td class="n">${dmy(b.due_date)}<small class="small">धारा ${b.credit_days} days</small></td><td class="c">${overChip(b)}</td></tr>`;
      const kids = b.adjustments.map((a, ai) => `<tr class="lg-adj click" data-act="openb" data-id="${gi}:${ai}" title="Open ${esc(a.vtype)} ${esc(a.src_no)}">
        <td class="lg-d">${dmy(a.date)}</td><td>${chip(a.vtype)}</td><td><span class="lnk">${esc(a.src_no || '—')}</span></td>
        <td class="lg-p">${esc(a.kind_label)} against ${esc(b.doc_no)}</td>
        <td class="n">${amt(a.dr)}</td><td class="n">${amt(a.cr)}</td><td></td><td></td><td></td></tr>`).join('');
      return head + kids;
    }).join('');
    const on = d.on_account ? `<tr class="lg-tot"><td colspan="6">On Account / not linked to a bill</td><td class="n">${bal(d.on_account)}</td><td></td><td></td></tr>` : '';
    const over = overdueBills(d), overTot = over.reduce((s, b) => s + b.pending, 0);
    const none = d.bills.length ? '' : '<tr><td colspan="9" class="c note">No bills in this period.</td></tr>';
    const open = d.bills.filter(b => b.pending).length;
    return `<div class="scroll yjtbl lgtbl" tabindex="0"><table>
      <thead><tr><th>Date</th><th>Voucher Type</th><th>Voucher No</th><th>Particulars</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Bill Pending</th><th class="n">Due Date</th><th class="c">Days over धारा</th></tr></thead>
      <tbody>${groups}${on}${none}</tbody>
      <tfoot>
        <tr class="lg-cb"><td colspan="6">Total pending as on ${dmy(d.to)} (${open} bills) = Closing Balance</td><td class="n">${bal(d.closing)}</td><td class="n">Over धारा</td><td class="n">Rs ${rs(overTot)}</td></tr>
      </tfoot></table></div>`;
  }

  /* ---------- A4 papers (the same look as the approved mockup; classes .paper / .pp-* are in yj.css) ---------- */
  function paperLedger(d) {
    const rows = d.rows.map(r => `<tr><td>${dmy(r.date)}</td><td><b>${r.dr ? 'To' : 'By'} ${esc(r.particulars || '—')}</b>${r.narration ? `<div class="pp-nar">${esc(r.narration)}</div>` : ''}</td><td>${esc(r.vtype)}</td><td>${esc(r.vno || '—')}</td><td class="r">${amt(r.dr)}</td><td class="r">${amt(r.cr)}</td><td class="r">${bal(r.bal)}</td></tr>`).join('');
    const a = d.account, mean = d.closing > 0 ? '(receivable by us)' : d.closing < 0 ? '(payable by us)' : '';
    return `<div class="paper" id="lgPaper">
      ${YJ.paperHead('Ledger Account')}
      <div class="pp-meta">
        <div><div class="pp-lbl">Account of</div><div class="pp-party">${esc(a.name)}</div>${a.type === 'party' ? `<div>${esc([a.address, a.city, a.pin].filter(Boolean).join(', ') || '—')}</div><div>GSTIN: ${esc(a.gstin || '—')}${a.broker_name ? ` &nbsp;·&nbsp; Broker: ${esc(a.broker_name)}` : ''}</div>` : `<div>${esc(a.group || '')}</div>`}</div>
        <div class="pp-right"><div><span class="pp-lbl">Period</span> <b>${PERIOD_WORD(d)}</b></div><div><span class="pp-lbl">Printed on</span> ${dmy(YJ.today())}</div>${a.type === 'party' && a.credit_days ? `<div><span class="pp-lbl">Credit days (धारा)</span> ${a.credit_days} days</div>` : ''}</div>
      </div>
      <table class="pp-tbl">
        <colgroup><col style="width:72px"><col><col style="width:68px"><col style="width:88px"><col style="width:80px"><col style="width:80px"><col style="width:96px"></colgroup>
        <thead><tr><th>Date</th><th>Particulars</th><th>Vch Type</th><th>Vch No</th><th class="r">Debit</th><th class="r">Credit</th><th class="r">Balance</th></tr></thead>
        <tbody>
          <tr class="pp-ob"><td>${dmy(d.from)}</td><td><b>Opening Balance</b></td><td></td><td></td><td class="r"></td><td class="r"></td><td class="r">${bal(d.opening)}</td></tr>
          ${rows}
        </tbody>
        <tfoot>
          <tr class="pp-tot"><td></td><td>Total for the period</td><td></td><td></td><td class="r">${rs(d.dr)}</td><td class="r">${rs(d.cr)}</td><td></td></tr>
          <tr class="pp-cb"><td>${dmy(d.to)}</td><td>Closing Balance</td><td></td><td></td><td class="r"></td><td class="r"></td><td class="r">${bal(d.closing)}</td></tr>
        </tfoot>
      </table>
      <div class="pp-words"><b>Closing balance Rs ${bal(d.closing)}</b> ${mean}<br>Amount in words: ${YJ.calc.amountInWords(Math.abs(d.closing))}</div>
      <div class="pp-sum"><span>Opening ${bal(d.opening)}</span><span>+ Debit ${rs(d.dr)}</span><span>− Credit ${rs(d.cr)}</span><span>= Closing ${bal(d.closing)}</span></div>
      <div class="pp-end">
        <div class="pp-terms"><b>Note</b><br>1. Please confirm the balance within 7 days; otherwise it will be taken as correct.<br>2. Interest is charged on bills paid after the credit days (धारा), where agreed.<br>3. Subject to Surat jurisdiction. E. &amp; O. E.</div>
        <div class="pp-sign">For ${esc(YJ.boot.company && YJ.boot.company.name || 'YAMUNAJI CREATION')}<div class="pp-signline">Authorised Signatory</div></div>
      </div>
      ${YJ.paperFoot('This is a computer generated statement.', 'Page 1 of 1')}
    </div>`;
  }

  // the balance confirmation letter; rec = the saved letter (number, date) or null while it is only a preview
  function paperLetter(d, rec, nextNo) {
    const a = d.account, co = YJ.boot.company || {}, b = 'Rs ' + bal(d.closing);
    const mean = d.closing > 0 ? 'receivable by us from you' : d.closing < 0 ? 'payable by us to you' : 'nil';
    const ref = rec ? rec.letter_no : nextNo, date = rec ? rec.letter_date : YJ.today();
    return `<div class="paper" id="lgLetter">
      ${YJ.paperHead('Balance Confirmation Letter')}
      <div class="pp-meta">
        <div><div class="pp-lbl">To</div><div class="pp-party">${esc(a.name)}</div>${a.type === 'party' ? `<div>${esc([a.address, a.city, a.pin].filter(Boolean).join(', ') || '—')}</div><div>GSTIN: ${esc(a.gstin || '—')}</div>` : ''}</div>
        <div class="pp-right"><div><span class="pp-lbl">Ref No</span> <b>${esc(ref)}</b>${rec ? '' : ' <span class="pp-lbl">(given on save)</span>'}</div><div><span class="pp-lbl">Date</span> ${dmy(date)}</div></div>
      </div>
      <div class="pp-letter">
        <p><b>Subject: Confirmation of balance as on ${dmy(d.to)}</b></p>
        <p>Dear Sir / Madam,</p>
        <p>As per our books your account shows a balance of <b>${b}</b> (${mean}) as on <b>${dmy(d.to)}</b>.</p>
        <table class="pp-box"><tr><td>Balance as per our books as on ${dmy(d.to)}</td><td class="r"><b>${b}</b></td></tr><tr><td colspan="2">${YJ.calc.amountInWords(Math.abs(d.closing))}</td></tr></table>
        <p>Kindly confirm the above balance by signing the confirmation slip below and sending it back to us within 7 days. If the balance does not match your books, please send us your ledger account for the period ${dmy(d.from)} to ${dmy(d.to)} so that the difference can be checked.</p>
        <p>If we do not hear from you within 7 days, the above balance will be taken as correct.</p>
        <p>Our ledger account for the period is attached.</p>
        <p>Thanking you,</p>
      </div>
      <div class="pp-end"><div></div><div class="pp-sign">For ${esc(co.name || 'YAMUNAJI CREATION')}<div class="pp-signline">Authorised Signatory</div></div></div>
      <div class="pp-tear"><span>✂ &nbsp;Tear here and return the slip below</span></div>
      <div class="pp-slip">
        <div class="pp-sliphead"><b>CONFIRMATION OF BALANCE</b><span>Ref No ${esc(ref)}</span></div>
        <p>To, <b>${esc(co.name || 'YAMUNAJI CREATION')}</b>, ${esc(co.city || 'Surat')}.</p>
        <p>We confirm that as per our books the balance of <b>${b}</b> as on <b>${dmy(d.to)}</b> in our account with you is correct.</p>
        <p>If not correct, balance as per our books: Rs <span class="pp-blank"></span> Dr / Cr</p>
        <div class="pp-slipgrid">
          <div>Party: <b>${esc(a.name)}</b><br>GSTIN: ${esc(a.gstin || '—')}<br>Date: <span class="pp-blank s"></span></div>
          <div class="pp-sign">For ${esc(a.name)}<div class="pp-signline">Signature and stamp</div></div>
        </div>
      </div>
      ${YJ.paperFoot('This is a computer generated letter.', 'Page 1 of 1')}
    </div>`;
  }

  // the WhatsApp text (the party sees it with the ledger PDF attached)
  function waText(d) {
    const a = d.account, co = YJ.boot.company || {}, over = overdueBills(d);
    const mean = d.closing > 0 ? ' (receivable by us)' : d.closing < 0 ? ' (payable by us)' : '';
    const overLine = over.length && d.closing > 0 ? `\nBills over धारा: ${over.length} (Rs ${rs(over.reduce((s, b) => s + b.pending, 0))})` : '';
    return `Namaste,\n*${a.name}*\n\nPlease find your ledger account with *${co.name || 'YAMUNAJI CREATION'}*.\n\nPeriod: ${PERIOD_WORD(d)}\nClosing balance: *Rs ${bal(d.closing)}*${mean}${overLine}\n\nLedger PDF attached. Kindly check and confirm the balance within 7 days.\n\nRegards,\n${YJ.boot.user ? YJ.boot.user.name : ''}\n${co.name || 'YAMUNAJI CREATION'}, ${esc(co.city || 'Surat')}\nPhone ${co.phone || ''}`;
  }
  const waHtml = text => esc(text).replace(/\*([^*]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

  function waScreen(d) {
    const a = d.account, text = waText(d), file = `Ledger_${a.name.replace(/\s+/g, '-')}_${dmy(d.from).replace(/-/g, '')}_to_${dmy(d.to).replace(/-/g, '')}.pdf`;
    return `<div class="lgwa">
      <div class="waphone">
        <div class="wa-top"><span class="wa-av">${esc(String(a.name).trim()[0] || '?')}</span><div><b>${esc(a.name)}</b><small>${esc(a.phone || 'no phone in Party Master')}</small></div></div>
        <div class="wa-body">
          <div class="wa-day">Today</div>
          <div class="wa-msg wa-doc"><div class="wa-file"><span class="wa-pdf">PDF</span><div><b>${esc(file)}</b><small>Ledger Account · PDF</small></div></div><span class="wa-time">now ✓</span></div>
          <div class="wa-msg">${waHtml(text)}<span class="wa-time">now ✓</span></div>
        </div>
        <div class="wa-bar"><span>Message</span><i>➤</i></div>
      </div>
      <div class="lgwaside">
        <div class="sec">Send to</div>
        <div class="fgrid">
          <label class="w2">Party <input value="${esc(a.name)}" readonly class="auto"></label>
          <label class="w2">WhatsApp number (from Party Master) <input value="${esc(a.phone || '')}" readonly class="auto"></label>
        </div>
        <p class="note lgnote">WhatsApp opens with this text ready. Attach the ledger PDF (Print / Save PDF on the statement tab) and press send.</p>
        <p class="note lgnote">The closing balance in the message is the same figure as on the ledger.</p>
      </div>
    </div>`;
  }

  /* ---------- the documents popup: tabs Ledger statement | WhatsApp message | Balance confirmation letter ---------- */
  let letter = null;                               // { key, rec } the letter saved for this account and period
  function openDocs(d, tab) {
    const key = d.account.type + d.account.id + d.from + d.to;
    let cur = tab || 'paper';
    const tabs = [['paper', 'Ledger statement'], ['wa', 'WhatsApp message'], ['letter', 'Balance confirmation letter']];
    const rec = () => (letter && letter.key === key ? letter.rec : null);
    const body = () => cur === 'wa' ? waScreen(d) : `<div class="paperwrap">${cur === 'letter' ? paperLetter(d, rec(), d.letter_next) : paperLedger(d)}</div>`;
    const html = () => `<div class="dlg lgdoc">
      <div class="head2"><div><h2>${cur === 'wa' ? 'WhatsApp ledger' : cur === 'letter' ? 'Balance confirmation letter' : 'Ledger Account'} · ${esc(d.account.name)}</h2>
        <p class="note">This is what the party receives. Period ${PERIOD_WORD(d)} · Closing Rs ${bal(d.closing)}</p></div></div>
      <div class="seg" role="group">${tabs.map(([v, l]) => `<button type="button" class="${cur === v ? 'on' : ''}" data-act="tab" data-id="${v}">${l}</button>`).join('')}</div>
      ${body()}
      <div class="foot">
        ${cur === 'wa'
          ? `<button data-act="tab" data-id="paper">See the PDF</button><button class="b-grn" data-act="wa">Open WhatsApp</button>`
          : cur === 'letter'
            ? `<button class="b-ind" data-act="printletter">${rec() ? 'Print / Save PDF' : 'Save letter and print'}</button>`
            : `<button class="b-pdf" data-act="printpaper">Print / Save PDF</button><button class="b-grn" data-act="tab" data-id="wa">WhatsApp</button>`}
        <button data-close>Close</button>
      </div>
    </div>`;
    const d2 = YJ.dialog(html(), { cls: 'big lgdlg', actions: {
      tab(btn, dlg) { cur = btn.dataset.id; dlg.innerHTML = html(); dlg.querySelector('.paperwrap') && (dlg.querySelector('.paperwrap').scrollTop = 0); },
      printpaper() { YJ.printPaper(paperLedger(d)); },
      wa() { YJ.whatsapp(d.account.phone, waText(d)); },
      async printletter(btn, dlg) {
        await YJ.busy(btn, async () => {
          if (!rec()) { const r = await YJ.post('ledger/letters', { party_id: d.account.id, from: d.from, to: d.to }); letter = { key, rec: r }; }
          YJ.printPaper(paperLetter(d, rec(), d.letter_next));
          dlg.innerHTML = html();
        });
      } } });
    return d2;
  }

  /* ---------- Excel (numbers stay numbers, in rupees) ---------- */
  function exportLedger(d) {
    const head = ['Date', 'Voucher Type', 'Voucher No', 'Particulars', 'Narration', 'Debit', 'Credit', 'Balance'];
    const num = p => (p ? p / 100 : '');
    const body = [[dmy(d.from), '', '', 'Opening Balance', '', '', '', bal(d.opening)]]
      .concat(d.rows.map(r => [dmy(r.date), r.vtype, r.vno, r.particulars, r.narration, num(r.dr), num(r.cr), bal(r.bal)]))
      .concat([['', '', '', 'Total for the period', '', num(d.dr), num(d.cr), '']], [[dmy(d.to), '', '', 'Closing Balance', '', '', '', bal(d.closing)]]);
    YJ.exportExcel('Ledger ' + d.account.name + ' ' + dmy(d.from) + ' to ' + dmy(d.to), head, body);
  }

  /* ---------- the screen ---------- */
  YJ.screen('finance/ledger', {
    title: 'Ledger',
    async render(el, ctx) {
      const st = ctx.state;
      // the address (party / ledger) is applied when it changes, so a pick on the screen is not undone by a redraw
      const sig = JSON.stringify(ctx.query);
      if (st.sig !== sig) { st.sig = sig; if (ctx.query.party) st.acc = 'p:' + ctx.query.party; else if (ctx.query.ledger) st.acc = 'l:' + ctx.query.ledger; }
      if (!st.acc) st.acc = defaultAcc();
      st.bill = st.bill || 'no';
      const from = ctx.query.from && ctx.query.to ? ctx.query.from : ctx.period.from, to = ctx.query.from && ctx.query.to ? ctx.query.to : ctx.period.to;
      const q = queryOf(st.acc);
      let d = null;
      if (q) d = await YJ.get('ledger', { ...q, from, to });
      const items = pickItems();
      el.addEventListener('change', e => { if (e.target.name === 'acc' && e.target.value) { st.acc = e.target.value; ctx.reload(); } });
      const cur = d ? { d } : null;
      ctx.actions({
        open(i) { const r = cur && cur.d.rows[+i]; if (r) YJ.run('doc.open', { type: r.src_type, id: r.src_id }); },
        openb(id) { const [g, a] = String(id).split(':'), b = cur && cur.d.bills[+g]; if (!b) return; const x = a === 'b' ? b : b.adjustments[+a];
          if (a === 'b') YJ.run('doc.open', { type: b.doc_type, id: b.doc_id }); else YJ.run('doc.open', { type: x.src_type, id: x.src_id }); },
      });
      ctx.draw(() => {
        const pickerHtml = YJ.picker({ name: 'acc', items, value: st.acc, placeholder: 'Search party or ledger' });
        const tool = `<div class="tool card lgtool">
          <label class="lgpickw">Ledger / Party ${pickerHtml}</label>
          <label>Bill-wise view ${YJ.seg('bill', [['no', 'No'], ['yes', 'Yes']], st.bill)}</label>
          <div class="sp">
            <button data-act="print" title="Print the ledger">Print</button>
            <button class="b-pdf" data-act="pdf">PDF</button>
            <button class="b-pdf" data-act="xls">Excel</button>
            <button class="b-grn" data-act="wa">WhatsApp ledger</button>
            <button class="b-ind" data-act="letter">Balance confirmation letter</button>
          </div></div>`;
        if (!cur) {
          el.innerHTML = tool + `<div class="card lgempty"><h3>No account chosen</h3><p class="note">Pick a party or a ledger above. Parties come from the Party Master; ledgers from Ledger & Groups.</p></div>`;
          return;
        }
        const d = cur.d, bills = st.bill === 'yes' && d.account.type === 'party';
        const info = accountLines(d).map(([l, v]) => `<span>${esc(l)} <b>${esc(v)}</b></span>`).join(' ');
        const kpis = YJ.kpis([
          { l: 'Opening', v: `Rs <i>${rs(d.opening)}</i>${d.opening ? ' <em>' + (d.opening > 0 ? 'Dr' : 'Cr') + '</em>' : ''}`, s: 'as on ' + dmy(d.from), c: 'c-blu' },
          { l: 'Total Debit', v: `Rs <i>${rs(d.dr)}</i>`, s: d.n_dr + ' entries', c: 'c-org' },
          { l: 'Total Credit', v: `Rs <i>${rs(d.cr)}</i>`, s: d.n_cr + ' entries', c: 'c-grn' },
          { l: 'Closing', v: `Rs <i>${rs(d.closing)}</i>${d.closing ? ' <em>' + (d.closing > 0 ? 'Dr' : 'Cr') + '</em>' : ''}`,
            s: d.closing ? (d.closing > 0 ? 'Receivable from account' : 'Payable to account') + ' · as on ' + dmy(d.to) : 'Nil balance as on ' + dmy(d.to), c: 'c-ind' }
        ], 'lg4');
        el.innerHTML = tool
          + `<div class="card pad lginfo"><div class="yjtotals">${info} <span>Period <b>${PERIOD_WORD(d)}</b></span></div></div>`
          + kpis
          + `<div class="card">${bills ? billTable(d) : dateTable(d)}</div>`
          + `<p class="note" style="margin-top:8px">${bills
            ? 'Bill-wise view: each bill with the receipts, credit notes and other adjustments made against it. Bill Pending = bill amount less adjustments. Due Date = bill date + धारा days. Total pending plus on-account entries equals the closing balance.'
            : 'All entries come automatically from invoices, receipts, notes and payments; nothing is typed here. Click a row to open the original document. Closing = Opening + Debit − Credit.'
            }${st.bill === 'yes' && !bills ? ' Bill-wise view is for parties; a ledger shows the date-wise view.' : ''}</p>`;
      });
      // the tool bar buttons (same data as the screen)
      ctx.actions({
        print() { if (cur) YJ.printPaper(paperLedger(cur.d)); },
        pdf() { if (cur) openDocs(cur.d, 'paper'); },
        xls() { if (cur) exportLedger(cur.d); },
        wa() { if (cur) openDocs(cur.d, 'wa'); },
        letter() { if (cur) openDocs(cur.d, 'letter'); }
      });
    }
  });

  /* ---------- cross-area actions (other screens open the ledger) ---------- */
  YJ.action('party.ledger', a => { if (a && a.party_id) YJ.go('finance/ledger', { party: a.party_id }); });
  YJ.action('ledger.open', a => {
    const q = a.ledger_id ? { ledger: a.ledger_id } : { party: a.party_id };
    if (a.from && a.to) Object.assign(q, { from: a.from, to: a.to });
    YJ.go('finance/ledger', q);
  });
  YJ.action('ledger.whatsapp', async a => {
    if (!a || !a.party_id) return;
    const per = YJ.period(), d = await YJ.get('ledger', { party_id: a.party_id, from: per.from, to: per.to });
    openDocs(d, 'wa');
  });
})();
