/* YJ screens: inventory
   Raw Material, Finish Stock (roll-wise + summary and ageing), Sample / Approval, Physical Stock Check.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ;

  YJ.css('inventory', `
.kpis.fin7{grid-template-columns:repeat(7,minmax(0,1fr))}
.kpis.fin7 .kpi b{font-size:clamp(17px,1.6vw,23px)}
.kpis.fin4{grid-template-columns:repeat(4,minmax(0,1fr))}
@media (max-width:1180px){.kpis.fin7{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (max-width:640px){.kpis.fin7,.kpis.fin4{grid-template-columns:repeat(2,minmax(0,1fr))}.kpis.fin7 .kpi:first-child{grid-column:span 2}.kpis.fin7 .kpi b,.kpis.fin4 .kpi b{font-size:18px}}
.fintbl td,.fintbl th{white-space:nowrap}
.fintbl td.wrap{white-space:normal;min-width:240px}
.fintbl .acts{margin-top:0;flex-wrap:nowrap;justify-content:flex-start}
.fintbl tr.old90>td{background:var(--ambbg)}
.finhead{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;padding-bottom:10px}
.finhead .acts{margin-top:0;align-items:center;flex-wrap:wrap}
.finfil select.auto{flex:0 1 auto}
.chips .chip b{font-weight:700;margin-left:4px;opacity:.7}
.fgrid.finbox{grid-template-columns:repeat(4,minmax(0,1fr))}
@media (max-width:800px){.fgrid.finbox{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:640px){.finfil .search{flex:1 1 100%;max-width:none}.finfil select.auto{flex:1 1 40%}.finhead .acts{justify-content:flex-start}}
.yjlabels{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.yjlabel{border:1px solid #999;padding:6px;text-align:center;color:#000;background:#fff;font-size:11px;break-inside:avoid}
.yjlabel b{display:block;font-size:12px}
.yjlabel svg{max-width:100%;height:auto;shape-rendering:crispEdges}
.yjscan{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.yjscan .search{flex:1 1 240px}
.yjscan input.mtrin{width:150px;flex:0 0 150px}
@media (max-width:640px){.yjlabels{grid-template-columns:repeat(2,minmax(0,1fr))}}
`);

  /* ---------- small helpers ---------- */
  const BUCKETS = [['0-30', 0, 30], ['31-60', 31, 60], ['61-90', 61, 90], ['90+', 91, 1e9]];
  const BC = ['c-grn', 'c-blu', 'c-amb', 'c-red'];
  const bucketOf = a => { const i = BUCKETS.findIndex(b => a >= b[1] && a <= b[2]); return i < 0 ? 0 : i; };
  const role = () => YJ.role();
  const writer = () => YJ.canWrite();
  const uniq = a => Array.from(new Set(a.filter(x => x != null && x !== ''))).sort();
  const sgnMtr = m => (m > 0 ? '+' : '') + YJ.mtr(m);
  const sgnRs = p => (p > 0 ? '+' : '') + YJ.rs(p);
  const rollNos = rs => rs.map(r => r.roll_no).join(', ');
  const today = () => YJ.today();
  const gradeChip = g => (g === 'Fresh' ? YJ.chip('Fresh', 'rt-grn') : YJ.chip(g, 'rt-amb'));
  const SAMPLE_CLS = { Out: 'rt-amb', Returned: 'rt-grn', Sold: 'rt-ch', Part: 'rt-ch' };
  const STATE_CLS = { ok: 'rt-grn', short: 'rt-amb', excess: 'rt-ch', missing: 'rt-red', moved: 'rt-mut', extra: 'st-org' };
  const ROLE_OK = { transfer: ['owner', 'accountant', 'godown'], job: ['owner', 'accountant', 'godown'], challan: ['owner', 'accountant', 'sales'], sample: ['owner', 'accountant', 'godown', 'sales'], grade: ['owner', 'accountant'] };
  const STATUS_OK = { transfer: ['Free', 'Booked'], job: ['Free'], challan: ['Free', 'Booked'], sample: ['Free'], grade: ['Free', 'Booked', 'Sample'] };
  const can = (r, a) => writer() && ROLE_OK[a].includes(role()) && STATUS_OK[a].includes(r.status_label);
  const NONE = { transfer: 'Only Free or Booked rolls in the godown can be transferred', job: 'Only a Free roll can go to job', challan: 'Only Free or Booked rolls can go to a challan',
    sample: 'Only a Free roll can go on sample', grade: 'A roll at the jobber cannot change grade' };
  const canSampleWrite = () => writer() && ['owner', 'accountant', 'godown', 'sales'].includes(role());

  /* ======================= ROLL ACTIONS (shared by Finish Stock and the roll view) ======================= */
  // rs: roll objects as the API gives them. a: label | transfer | job | challan | sample | grade
  function rollAction(a, rs) {
    if (!rs.length) return YJ.toast('Tick the roll(s) in the table first');
    if (a === 'label') return printLabels(rs);
    const ok = rs.filter(r => can(r, a));
    if (!ok.length) return YJ.toast(NONE[a] || 'Not allowed for these rolls');
    const skip = rs.length - ok.length;
    if (skip) YJ.toast(`${skip} roll(s) skipped: not allowed for their status`);
    if (a === 'transfer') return openTransfer(ok);
    if (a === 'job') return YJ.run('job_challan.new', { roll_ids: ok.map(r => r.id) });
    if (a === 'challan') return YJ.run('sale_challan.new', { roll_ids: ok.map(r => r.id) });
    if (a === 'sample') return openSample(ok.map(r => r.id));
    if (a === 'grade') return openGrade(ok);
  }

  /* ======================= ROLL VIEW (history popup) ======================= */
  async function openRoll(id) {
    const v = await YJ.get('finish/' + encodeURIComponent(id));
    const r = v.roll, mny = YJ.canMoney();
    const box = (l, x) => `<div class="card pad"><small class="note">${l}</small><div><b>${x}</b></div></div>`;
    const hist = v.history.map((h, i) => `<tr><td class="c">${i + 1}</td><td><b>${esc(h.stage)}</b></td><td>${esc(h.date ? YJ.dmy(h.date) : '—')}</td><td>${esc(h.doc_no || '—')}</td><td>${esc(h.party || '—')}</td><td class="wrap">${esc(h.detail || '')}</td></tr>`).join('')
      || `<tr><td colspan="6" class="c note">No history yet</td></tr>`;
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>Roll ${esc(r.roll_no)}</h2><p class="note">${esc(r.quality_name)} · ${esc(r.colour)} · ${esc(r.design_no)} · Barcode ${esc(r.barcode)} · RFD Lot ${esc(r.lot || '—')}</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid finbox">
        ${box('Mtr', YJ.mtr(r.mtr))}
        ${mny ? box('Cost per Mtr', 'Rs ' + YJ.rs(r.cost_rate)) : ''}
        ${mny ? box('Value Rs', YJ.rs(r.value)) : ''}
        ${box('Grade', gradeChip(r.grade_label))}
        ${box('Godown / Rack', `${esc(r.godown_name || '—')} <span class="rack">${esc(r.rack_name || '—')}</span>`)}
        ${box('Age days', r.age > 90 ? YJ.chip(r.age + ' · 90+', 'rt-red') : r.age)}
        ${box('Status', YJ.status(r.status_label))}
        ${box('In finish stock since', YJ.dmy(r.finish_date))}
      </div>
      <div class="sec">Full history: weaver → mill → checking → job</div>
      <div class="scroll fintbl" tabindex="0"><table><thead><tr><th class="c">#</th><th>Stage</th><th>Date</th><th>Document</th><th>Party</th><th>Details</th></tr></thead><tbody>${hist}</tbody></table></div>
      <div class="foot acts">
        ${can(r, 'transfer') ? '<button data-act="transfer">Transfer</button>' : ''}
        <button data-act="label">Print Label</button>
        ${can(r, 'job') ? '<button class="b-org" data-act="job">Send to Job</button>' : ''}
        ${can(r, 'challan') ? '<button class="b-ind" data-act="challan">Add to Challan</button>' : ''}
        ${can(r, 'sample') ? '<button data-act="sample">Give Sample</button>' : ''}
        ${can(r, 'grade') ? '<button data-act="grade">Change Grade</button>' : ''}
        <button data-close>Close</button>
      </div></div>`, {
      cls: 'big',
      actions: {
        transfer: () => { YJ.closeDialog(); rollAction('transfer', [r]); },
        label: () => printLabels([r]),
        job: () => { YJ.closeDialog(); rollAction('job', [r]); },
        challan: () => { YJ.closeDialog(); rollAction('challan', [r]); },
        sample: () => { YJ.closeDialog(); rollAction('sample', [r]); },
        grade: () => { YJ.closeDialog(); rollAction('grade', [r]); }
      }
    });
  }

  /* ======================= TRANSFER / GRADE ======================= */
  function openTransfer(rs) {
    const godowns = (YJ.boot.godowns || []).filter(g => g.active), racks = (YJ.boot.racks || []).filter(k => k.active);
    const from = uniq(rs.map(r => (r.godown_name || '—') + ' / ' + (r.rack_name || '—'))).join(', '), mtr = rs.reduce((s, r) => s + r.mtr, 0);
    YJ.dialog(`<form class="dlg" onsubmit="return false">
      <div class="head2"><div><h2>${rs.length === 1 ? 'Transfer roll ' + esc(rs[0].roll_no) : 'Transfer ' + rs.length + ' rolls'}</h2><p class="note">Move roll(s) to another godown / rack. Stock value does not change.</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid">
        <label class="w2">Roll(s) <input value="${esc(rollNos(rs))}" readonly class="auto"></label>
        <label>From Godown / Rack <input value="${esc(from)}" readonly class="auto"></label>
        <label>Date <input type="date" name="date" value="${today()}"></label>
        <label>To Godown <select name="to_godown_id">${YJ.opts(godowns, '', null, 'Choose godown')}</select></label>
        <label>To Rack <select name="to_rack_id"><option value="">Choose rack</option></select></label>
        <label class="w2">Note <input name="note" maxlength="200"></label>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot"><span class="l note">${rs.length} roll${rs.length > 1 ? 's' : ''} · ${YJ.mtr(mtr)} mtr</span><button data-close>Cancel</button><button class="b-grn" data-act="save">Transfer</button></div>
    </form>`, {
      onInput: d => {
        const g = d.querySelector('[name=to_godown_id]').value, sel = d.querySelector('[name=to_rack_id]');
        if (sel.dataset.g === g) return;
        sel.dataset.g = g;
        sel.innerHTML = '<option value="">Choose rack</option>' + racks.filter(k => k.godown_id === g).map(k => `<option value="${esc(k.id)}">${esc(k.name)}</option>`).join('');
      },
      actions: {
        save: async (b, d) => {
          const f = YJ.formData(d);
          await YJ.post('finish/transfer', { roll_ids: rs.map(r => r.id), to_godown_id: f.to_godown_id, to_rack_id: f.to_rack_id, date: f.date, note: f.note });
          YJ.closeDialog(); YJ.toast(`${rs.length} roll(s) transferred`); YJ.refresh();
        }
      }
    });
  }

  function openGrade(rs) {
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>Change Grade</h2><p class="note">${esc(rollNos(rs))}. A grade change only changes the label; the cost stays.</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid"><label>New grade <select name="grade"><option value="fresh">Fresh</option><option value="second">Second</option><option value="damage">Damage</option></select></label></div>
      <p class="yjerr" data-err></p>
      <div class="foot"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save grade</button></div></div>`, {
      actions: { save: async (b, d) => {
        const f = YJ.formData(d);
        await YJ.post('finish/grade', { roll_ids: rs.map(r => r.id), grade: f.grade });
        YJ.closeDialog(); YJ.toast('Grade changed'); YJ.refresh();
      } }
    });
  }

  /* ======================= LABELS ======================= */
  function printLabels(rs) {
    if (!rs.length) return YJ.toast('Tick the roll(s) in the table first');
    const co = (YJ.boot.company || {}).name || 'YAMUNAJI CREATION';
    YJ.lib('bc').then(() => {
      const html = `<div class="paper"><div class="yjlabels">${rs.map(r => `<div class="yjlabel"><b>${esc(co)}</b><div>${esc(r.roll_no)}</div><svg class="bc" data-code="${esc(r.barcode)}"></svg>
        <small>${esc(r.quality_name)} · ${esc(r.colour)} · ${esc(r.design_no)}</small><small>${YJ.mtr(r.mtr)} mtr · ${esc(r.grade_label)} · ${esc(r.godown_name || '')} ${esc(r.rack_name || '')}</small></div>`).join('')}</div></div>`;
      const d = YJ.paper(html, { title: 'Barcode labels (' + rs.length + ')' });
      // F15-007: whole-pixel bars. The module width is an integer and the SVG keeps its drawn size (no CSS scaling), so the same
      // bars land on whole pixels on screen and on paper (a fractional width left white gaps). 2 px per module; 1 px only if
      // the code would not fit in its label cell.
      d.querySelectorAll('svg.bc').forEach(s => { try {
        const draw = w => { window.JsBarcode(s, s.dataset.code, { format: 'CODE128', displayValue: true, height: 36, fontSize: 11, margin: 0, width: w });
          const pw = Math.round(+s.getAttribute('width') || 0), ph = Math.round(+s.getAttribute('height') || 0);
          s.setAttribute('width', pw); s.setAttribute('height', ph); s.style.width = pw + 'px'; s.style.height = ph + 'px'; s.style.maxWidth = 'none'; return pw; };
        const cell = s.parentElement ? s.parentElement.clientWidth - 14 : 0;
        if (draw(2) > cell && cell > 0) draw(1);
      } catch (e) { s.outerHTML = '<small>' + esc(s.dataset.code) + '</small>'; } });
    }).catch(YJ.error);
  }

  /* ======================= SAMPLE: GIVE ======================= */
  async function openSample(ids) {
    const free = (await YJ.get('finish')).rows.filter(r => r.status_label === 'Free');
    const lines = ids.map(id => free.find(r => r.id === id)).filter(Boolean);
    if (ids.length && !lines.length) return YJ.toast('Only Free rolls can go on sample');
    const mny = YJ.canMoney(), limit = (YJ.boot.settings && YJ.boot.settings.eway_limit) || 5000000;
    const d = YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>Give Sample</h2><p class="note">Rolls go to Sample: they stay in stock value but not in Free until they come back.</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid">
        <div class="yjleft">
          <div class="sec">Sample header</div>
          <div class="fgrid">
            <label class="w2">Customer ${YJ.partyPicker('customer_id', 'customer', '', { required: true })}</label>
            <label>Broker ${YJ.partyPicker('broker_id', 'broker', '')}</label>
            <label>Date <input type="date" name="date" value="${today()}"></label>
            <label>Expected Return Date <input type="date" name="expected_date"></label>
            <label class="w2">Remarks <input name="remarks" maxlength="300"></label>
          </div>
        </div>
        <div class="yjright">
          <div class="sec">Rolls: scan or type the roll no</div>
          <div class="yjscan"><input data-scan class="search" placeholder="Scan barcode or type roll no, then Enter" aria-label="Roll number"><button data-act="add">Add roll</button></div>
          <div class="scroll yjtbl" style="max-height:34vh"><table><thead><tr><th>Roll No</th><th>Quality</th><th>Colour</th><th class="n">Mtr</th>${mny ? '<th class="n">Value Rs</th>' : ''}<th></th></tr></thead><tbody data-lines></tbody></table></div>
          <div class="yjtotals" data-totals></div>
          <p class="note" data-ewb></p>
        </div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot"><button data-close>Cancel</button><button class="b-ind" data-act="save">Give Sample</button></div></div>`, {
      cls: 'big',
      actions: {
        add: (b, dd) => addScan(dd),
        rm: (b, dd) => { const i = lines.findIndex(x => x.id === b.dataset.id); if (i >= 0) lines.splice(i, 1); paint(dd); },
        save: async (b, dd) => {
          if (!lines.length) throw new Error('Add at least one roll');
          const f = YJ.formData(dd);
          const res = await YJ.post('samples', { customer_id: f.customer_id, broker_id: f.broker_id, date: f.date, expected_date: f.expected_date, remarks: f.remarks, roll_ids: lines.map(x => x.id) });
          YJ.closeDialog(); YJ.toast('Sample ' + res.sample_no + ' given');
          (res.warnings || []).forEach(w => YJ.toast(w));
          YJ.refresh();
        }
      }
    });
    d.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-scan]')) { e.preventDefault(); addScan(d); } });
    function addScan(dd) {
      const inp = dd.querySelector('[data-scan]'), code = (inp.value || '').trim();
      if (!code) return;
      const hit = free.find(r => r.roll_no === code || r.barcode === code);
      if (!hit) { YJ.dlgError(dd, 'No Free roll with that number in finish stock'); return; }
      if (!lines.some(x => x.id === hit.id)) lines.push(hit);
      inp.value = '';
      paint(dd);
      dd.querySelector('[data-scan]').focus();
    }
    function paint(dd) {
      dd.querySelector('[data-lines]').innerHTML = lines.map(x => `<tr><td>${esc(x.roll_no)}</td><td>${esc(x.quality_name)}</td><td>${esc(x.colour)}</td><td class="n">${YJ.mtr(x.mtr)}</td>${mny ? `<td class="n">${YJ.rs(x.value)}</td>` : ''}<td><button data-act="rm" data-id="${esc(x.id)}">Remove</button></td></tr>`).join('')
        || `<tr><td colspan="${mny ? 6 : 5}" class="c note">No rolls yet</td></tr>`;
      const mtr = lines.reduce((s, x) => s + x.mtr, 0), val = lines.reduce((s, x) => s + x.value, 0);
      dd.querySelector('[data-totals]').innerHTML = `<span>${lines.length} rolls</span> <b>${YJ.mtr(mtr)} mtr</b>${mny ? ` <b>Rs ${YJ.rs(val)}</b>` : ''}`;
      dd.querySelector('[data-ewb]').textContent = mny && val > limit ? 'Above Rs ' + YJ.rs(limit).replace(/\.00$/, '') + ': keep the e-way bill ready if the goods move by road.' : '';
    }
    paint(d);
  }

  /* ======================= SAMPLE: VIEW / RETURN / CONVERT / CANCEL ======================= */
  async function openSampleView(id) {
    const v = await YJ.get('samples/' + encodeURIComponent(id));
    const s = v.sample, outs = v.items.filter(i => i.status === 'out');
    const canRet = canSampleWrite() && outs.length > 0;
    const canCancel = writer() && ['owner', 'accountant'].includes(role()) && outs.length === v.items.length && !s.cancelled;
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>Sample ${esc(s.sample_no)}</h2><p class="note">${esc(s.customer_name)}${s.broker_name ? ' · Broker ' + esc(s.broker_name) : ''} · Given ${YJ.dmy(s.date)} · Expected back ${YJ.dmy(s.expected_date)}</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid finbox">
        <div class="card pad"><small class="note">Status</small><div><b>${YJ.chip(s.status_label, SAMPLE_CLS[s.status_label] || 'rt-mut')}</b></div></div>
        <div class="card pad"><small class="note">Days out</small><div><b>${s.days}</b></div></div>
        <div class="card pad"><small class="note">Rolls</small><div><b>${v.items.length}</b></div></div>
        <div class="card pad"><small class="note">Mtr</small><div><b>${YJ.mtr(v.items.reduce((a, i) => a + i.mtr, 0))}</b></div></div>
      </div>
      ${s.remarks ? `<p class="note">${esc(s.remarks)}</p>` : ''}
      <div class="scroll fintbl" tabindex="0" style="max-height:44vh"><table><thead><tr><th class="c">${canRet ? '<input type="checkbox" data-rsall aria-label="Select all rolls out">' : ''}</th><th>Roll No</th><th>Quality</th><th>Colour</th><th>Design</th><th>Grade</th><th class="n">Mtr</th><th>Status</th><th>Closed on</th></tr></thead><tbody>
        ${v.items.map(i => `<tr><td class="c">${canRet && i.status === 'out' ? `<input type="checkbox" data-ri="${esc(i.roll_id)}" aria-label="Select ${esc(i.roll_no)}">` : ''}</td><td>${esc(i.roll_no)}</td><td>${esc(i.quality_name)}</td><td>${esc(i.colour)}</td><td>${esc(i.design_no)}</td><td>${esc(i.grade_label)}</td><td class="n">${YJ.mtr(i.mtr)}</td><td>${YJ.chip(i.status_label, i.status === 'out' ? 'rt-amb' : i.status === 'returned' ? 'rt-grn' : 'rt-ch')}</td><td>${i.closed_date ? YJ.dmy(i.closed_date) : '—'}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="yjerr" data-err></p>
      <div class="foot acts">
        ${canRet ? '<button data-act="return">Return selected to stock</button><button class="b-grn" data-act="sale">Convert to Sale</button>' : ''}
        <button data-act="slip">Print slip</button>
        ${canCancel ? '<button class="b-red" data-act="cancel">Cancel sample</button>' : ''}
        <button data-close>Close</button>
      </div></div>`, {
      cls: 'big',
      actions: {
        rsall: (b, dd) => dd.querySelectorAll('[data-ri]').forEach(c => { c.checked = b.checked; }),
        return: async (b, dd) => {
          const ids = Array.from(dd.querySelectorAll('[data-ri]:checked')).map(c => c.dataset.ri);
          if (!ids.length) throw new Error('Tick the roll(s) that came back');
          await YJ.post('samples/' + s.id + '/return', { roll_ids: ids });
          YJ.closeDialog(); YJ.toast(ids.length + ' roll(s) back in Free stock'); YJ.refresh();
        },
        sale: () => { const rolls = outs.map(i => i.roll_id); YJ.closeDialog(); YJ.run('sale_challan.new', { sample_id: s.id, roll_ids: rolls, customer_id: s.customer_id }); },
        slip: () => printSlip(s, v.items),
        cancel: async () => {
          if (!(await YJ.confirm('Cancel sample ' + s.sample_no + '? The rolls go back to Free stock.', { ok: 'Cancel sample', danger: true }))) return;
          await YJ.post('samples/' + s.id + '/cancel', {});
          YJ.closeDialog(); YJ.toast('Sample cancelled'); YJ.refresh();
        }
      }
    });
  }
  function printSlip(s, items) {
    const html = `<div class="paper">${YJ.paperHead('Sample slip ' + s.sample_no)}
      <table class="pp-t"><tr><td>Customer</td><td>${esc(s.customer_name)}</td><td>Date</td><td>${YJ.dmy(s.date)}</td></tr>
      <tr><td>Expected back</td><td>${YJ.dmy(s.expected_date)}</td><td>Broker</td><td>${esc(s.broker_name || '—')}</td></tr></table>
      <table class="pp-t" style="margin-top:10px"><thead><tr><th>#</th><th>Roll No</th><th>Quality</th><th>Colour</th><th>Design</th><th style="text-align:right">Mtr</th></tr></thead><tbody>
      ${items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.roll_no)}</td><td>${esc(i.quality_name)}</td><td>${esc(i.colour)}</td><td>${esc(i.design_no)}</td><td style="text-align:right">${YJ.mtr(i.mtr)}</td></tr>`).join('')}
      </tbody></table>${YJ.paperFoot()}</div>`;
    YJ.paper(html, { title: 'Sample slip ' + s.sample_no });
  }

  /* ======================= RAW MATERIAL POPUPS ======================= */
  function rmItemDialog(item) {
    const v = item || { unit: 'KG', gst_bp: 0, min_qty: 0, active: 1 };
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${item ? 'Edit item' : 'New raw material item'}</h2><p class="note">${item ? esc(item.name) : 'Colour, chemical, packing or other item bought for the process.'}</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid">
        <label class="w2">Item name <input name="name" maxlength="80" value="${esc(item ? item.name : '')}"></label>
        <label>Unit <select name="unit">${['KG', 'LTR', 'NOS', 'PCS', 'BAG', 'MTR'].map(u => `<option ${v.unit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
        <label>HSN <input name="hsn" maxlength="12" value="${esc(item ? item.hsn : '')}"></label>
        <label>GST % <input name="gst_bp" data-t="pct" value="${YJ.inVal(v.gst_bp)}" inputmode="decimal"></label>
        <label>Minimum quantity <input name="min_qty" data-t="mtr" value="${YJ.inVal(v.min_qty)}" inputmode="decimal"></label>
        ${item ? `<label class="chk"><span><input type="checkbox" name="active" ${v.active ? 'checked' : ''}> Active</span></label>` : '<label>Opening quantity <input name="opening_qty" data-t="mtr" inputmode="decimal"></label>'}
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save</button></div></div>`, {
      actions: { save: async (b, d) => {
        const f = YJ.formData(d);
        const body = { name: f.name, unit: f.unit, hsn: f.hsn, gst_bp: f.gst_bp || 0, min_qty: f.min_qty || 0 };
        if (item) { body.active = f.active ? 1 : 0; await YJ.put('rm/' + item.id, body); }
        else { body.opening_qty = f.opening_qty || 0; await YJ.post('rm', body); }
        YJ.closeDialog(); YJ.toast('Saved'); YJ.refresh();
      } }
    });
  }

  function rmMoveDialog(item, type) {
    const mny = YJ.canMoney(), title = type === 'in' ? 'Inward' : 'Issue';
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${title}: ${esc(item.name)}</h2><p class="note">Balance now ${YJ.mtr(item.balance)} ${esc(item.unit)}</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid">
        <label>Date <input type="date" name="date" value="${today()}"></label>
        <label>Quantity (${esc(item.unit)}) <input name="qty" data-t="mtr" inputmode="decimal"></label>
        ${type === 'in' && mny ? `<label>Rate per ${esc(item.unit)} (Rs) <input name="rate" data-t="money" inputmode="decimal"></label>
        <label>Supplier ${YJ.partyPicker('party_id', 'supplier', '', { placeholder: 'Search supplier' })}</label>
        <label>Supplier bill no <input name="bill_no" maxlength="40"></label>` : ''}
        <label class="w2">${type === 'out' ? 'Issued to / for' : 'Remarks'} <input name="remarks" maxlength="200"></label>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save</button></div></div>`, {
      actions: { save: async (b, d) => {
        const f = YJ.formData(d);
        if (f.qty == null || f.qty <= 0) throw new Error('Quantity is needed');
        await YJ.post('rm/' + item.id + '/moves', { type, date: f.date, qty: f.qty, rate: f.rate || 0, party_id: f.party_id || null, bill_no: f.bill_no || null, remarks: f.remarks || null });
        YJ.closeDialog(); YJ.toast(title + ' saved'); YJ.refresh();
      } }
    });
  }

  function rmAdjustDialog(it) {
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>Adjust balance: ${esc(it.name)}</h2><p class="note">Owner only. Enter the plus or minus difference found by count.</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid">
        <label>Date <input type="date" name="date" value="${today()}"></label>
        <label>Difference (${esc(it.unit)}, minus to reduce) <input name="qty" data-t="mtr" inputmode="decimal"></label>
        <label class="w2">Reason <input name="remarks" maxlength="200"></label>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save adjustment</button></div></div>`, {
      actions: { save: async (b, d) => {
        const f = YJ.formData(d);
        if (f.qty == null || f.qty === 0) throw new Error('Enter the difference');
        await YJ.post('rm/' + it.id + '/moves', { type: 'adjust', date: f.date, qty: f.qty, remarks: f.remarks || null });
        YJ.closeDialog(); YJ.toast('Adjustment saved'); YJ.refresh();
      } }
    });
  }

  async function openRmItem(id) {
    const v = await YJ.get('rm/' + encodeURIComponent(id));
    const it = v.item, mny = YJ.canMoney(), wr = writer(), r = role();
    const canMove = wr && ['owner', 'accountant', 'godown'].includes(r), manage = wr && ['owner', 'accountant'].includes(r), canAdj = wr && r === 'owner';
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${esc(it.name)}</h2><p class="note">Unit ${esc(it.unit)} · HSN ${esc(it.hsn || '—')} · GST ${YJ.pct(it.gst_bp)} · Minimum ${YJ.mtr(it.min_qty)} ${esc(it.unit)}</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid finbox">
        <div class="card pad"><small class="note">Balance</small><div><b>${YJ.mtr(it.balance)} ${esc(it.unit)}</b></div></div>
        <div class="card pad"><small class="note">Status</small><div><b>${!it.active ? YJ.chip('Off', 'rt-mut') : (it.min_qty && it.balance < it.min_qty ? YJ.chip('Below minimum', 'rt-red') : YJ.chip('OK', 'rt-grn'))}</b></div></div>
      </div>
      <div class="scroll fintbl" tabindex="0" style="max-height:48vh"><table><thead><tr><th>Date</th><th>Type</th><th class="n">Qty</th>${mny ? '<th class="n">Rate</th><th class="n">Amount Rs</th>' : ''}<th>Supplier</th><th>Bill No</th><th>Remarks</th><th class="n">Balance</th></tr></thead><tbody>
        ${v.moves.map(m => `<tr><td>${YJ.dmy(m.date)}</td><td>${YJ.chip(m.type_label, m.type === 'in' ? 'rt-grn' : m.type === 'out' ? 'rt-amb' : 'rt-mut')}</td><td class="n">${YJ.mtr(m.qty)}</td>${mny ? `<td class="n">${YJ.rate(m.rate)}</td><td class="n">${YJ.rs(m.amount)}</td>` : ''}<td>${esc(m.party_name || '—')}</td><td>${esc(m.bill_no || '—')}</td><td class="wrap">${esc(m.remarks || '')}</td><td class="n">${YJ.mtr(m.running)}</td></tr>`).join('')
          || `<tr><td colspan="${mny ? 9 : 7}" class="c note">No moves yet</td></tr>`}
      </tbody></table></div>
      <div class="foot acts">
        ${canMove ? '<button class="b-ind" data-act="in">Inward</button><button data-act="out">Issue</button>' : ''}
        ${canAdj ? '<button data-act="adj">Adjust</button>' : ''}
        ${manage ? '<button data-act="edit">Edit item</button>' : ''}
        <button data-close>Close</button>
      </div></div>`, {
      cls: 'big',
      actions: {
        in: () => { YJ.closeDialog(); rmMoveDialog(it, 'in'); },
        out: () => { YJ.closeDialog(); rmMoveDialog(it, 'out'); },
        adj: () => { YJ.closeDialog(); rmAdjustDialog(it); },
        edit: () => { YJ.closeDialog(); rmItemDialog(it); }
      }
    });
  }

  /* ======================= PHYSICAL STOCK CHECK POPUPS ======================= */
  function startCheckDialog(open) {
    const godowns = (YJ.boot.godowns || []).filter(g => g.active);
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>Start Check</h2><p class="note">The check takes the book of Free and Booked rolls in the godown now.</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid">
        <label>Check Date <input type="date" name="date" value="${today()}"></label>
        <label>Godown <select name="godown_id">${YJ.opts(godowns, '', null, 'Choose godown')}</select></label>
        <label class="w2">Checked by <input name="checked_by" maxlength="80"></label>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot"><button data-close>Cancel</button><button class="b-ind" data-act="save">Start Check</button></div></div>`, {
      actions: { save: async (b, d) => {
        const f = YJ.formData(d);
        const res = await YJ.post('stock-checks', { date: f.date, godown_id: f.godown_id, checked_by: f.checked_by });
        YJ.closeDialog(); YJ.toast(res.check_no + ' started: ' + res.book_rolls + ' rolls in the book');
        open(res.id);
      } }
    });
  }
  function fixCheckItemDialog(check, item, racks) {
    YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>Roll ${esc(item.item_no)}</h2><p class="note">Book ${item.book ? YJ.mtr(item.book_mtr) : '0.00'} mtr. Change the metres found or the rack it was found in.</p></div><button data-close class="xs">Close</button></div>
      <div class="fgrid">
        <label>Metres found <input name="found_mtr" data-t="mtr" value="${YJ.inVal(item.found_mtr == null ? item.book_mtr : item.found_mtr)}" inputmode="decimal"></label>
        <label>Found rack <select name="found_rack_id">${YJ.opts(racks, item.found_rack_id, k => k.name, 'Same as book')}</select></label>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save</button></div></div>`, {
      actions: { save: async (b, d) => {
        const f = YJ.formData(d), body = { item_id: item.id };
        if (f.found_mtr != null) body.found_mtr = f.found_mtr;
        if (f.found_rack_id) body.found_rack_id = f.found_rack_id;
        await YJ.post('stock-checks/' + check.id + '/found', body);
        YJ.closeDialog(); YJ.toast('Saved'); YJ.refresh();
      } }
    });
  }
  function printDiff(det) {
    const diffs = det.items.filter(i => i.state !== 'ok');
    const html = `<div class="paper">${YJ.paperHead('Physical stock check: difference list ' + det.check.check_no)}
      <p class="note">${YJ.dmy(det.check.date)} · ${esc(det.check.godown_name)} · Checked by ${esc(det.check.checked_by || '—')}</p>
      <table class="pp-t"><thead><tr><th>Roll No</th><th>Quality</th><th>Colour</th><th style="text-align:right">Book Mtr</th><th style="text-align:right">Found Mtr</th><th style="text-align:right">Difference Mtr</th><th>State</th></tr></thead><tbody>
      ${diffs.map(i => `<tr><td>${esc(i.item_no)}</td><td>${esc(i.quality_name)}</td><td>${esc(i.colour)}</td><td style="text-align:right">${i.book ? YJ.mtr(i.book_mtr) : '—'}</td><td style="text-align:right">${i.scanned ? YJ.mtr(i.found) : '—'}</td><td style="text-align:right">${i.diff ? sgnMtr(i.diff) : '0.00'}</td><td>${esc(i.state_label)}</td></tr>`).join('') || '<tr><td colspan="7">No differences</td></tr>'}
      </tbody></table>
      <p class="note">Difference Mtr ${sgnMtr(det.summary.diff_mtr)} · Not found ${det.summary.missing} · Extra ${det.summary.extra}</p>${YJ.paperFoot()}</div>`;
    YJ.paper(html, { title: 'Difference list' });
  }

  /* ======================= FINISH STOCK (screen) ======================= */
  YJ.screen('inventory/finish', { title: 'Finish Stock', async render(el, ctx) {
    const data = await YJ.get('finish');
    const rows = data.rows, byId = {};
    rows.forEach(r => { byId[r.id] = r; });
    const st = ctx.state;
    if (st.chip == null) Object.assign(st, { chip: 'all', view: 'rolls', q: '', quality: '', colour: '', grade: '', rack: '', age: '', period: 'all', sel: {} });
    if (ctx.query.chip) st.chip = ctx.query.chip;
    if (ctx.query.v) st.view = ctx.query.v;
    if ('age' in ctx.query) st.age = ctx.query.age;
    st.sel = st.sel || {};
    const money = YJ.canMoney();
    const inPeriod = r => {
      if (st.period === '7') return r.age <= 7;
      if (st.period === '30') return r.age <= 30;
      if (st.period === 'month') return (r.finish_date || '').slice(0, 7) === today().slice(0, 7);
      if (st.period === 'fy') return YJ.calc.fyOf(r.finish_date || today()) === YJ.calc.fyOf(today());
      return true;
    };
    const base = () => rows.filter(r => (!st.quality || r.quality_name === st.quality) && (!st.colour || r.colour === st.colour) && (!st.grade || r.grade_label === st.grade)
      && (!st.rack || (r.rack_name || '—') === st.rack) && (!st.age || BUCKETS[bucketOf(r.age)][0] === st.age) && inPeriod(r)
      && YJ.hit(st.q, r.roll_no, r.barcode, r.quality_name, r.colour, r.design_no, r.lot));
    const selIds = () => Object.keys(st.sel).filter(id => byId[id]);
    const pickRolls = id => {
      const list = id ? [id] : selIds();
      if (!list.length) { YJ.toast('Tick the roll(s) in the table first'); return null; }
      return list.map(x => byId[x]).filter(Boolean);
    };
    const doAct = a => id => { const rs = pickRolls(id); if (rs) rollAction(a, rs); };

    ctx.actions({
      rollview: id => openRoll(id),
      label: doAct('label'), transfer: doAct('transfer'), job: doAct('job'), challan: doAct('challan'), sample: doAct('sample'), grade: doAct('grade'),
      xls: () => YJ.exportExcel('Finish Stock', 'fin'),
      pdf: () => YJ.exportPdf('Finish Stock', 'fin', null, { landscape: true, sub: 'Finish stock as on ' + YJ.dmy(today()) }),
      xlsSum: () => YJ.exportExcel('Finish Stock summary', 'finsum'),
      pdfSum: () => YJ.exportPdf('Finish Stock summary', 'finsum', null, { landscape: true, sub: 'Ageing 0-30 / 31-60 / 61-90 / 90+ days' }),
      clear: () => { Object.assign(st, { chip: 'all', q: '', quality: '', colour: '', grade: '', rack: '', age: '', period: 'all' }); YJ.redraw(); }
    });
    el.addEventListener('change', e => {
      const t = e.target;
      if (t.dataset.f) { st[t.dataset.f] = t.value; return YJ.redraw(); }
      if (t.dataset.sel) { if (t.checked) st.sel[t.dataset.sel] = 1; else delete st.sel[t.dataset.sel]; return YJ.redraw(); }
      if (t.dataset.selall) { base().filter(r => st.chip === 'all' || r.status_label === st.chip).forEach(r => { /* F15-006: only the rows on screen (the chip filter), as the header box shows */ if (t.checked) st.sel[r.id] = 1; else delete st.sel[r.id]; }); return YJ.redraw(); }
    });
    // a new search starts on page 1 of the matching rolls (the shell's search handler redraws after this)
    el.addEventListener('input', e => { if (e.target.matches && e.target.matches('[data-search="q"]') && st.pgr) st.pgr.pg = 1; });

    const sel = (key, label, list, cur) => `<select class="auto" data-f="${key}" aria-label="${esc(label)}"><option value="">${esc(label)}: All</option>${list.map(v => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;

    ctx.draw(() => {
      const b = base(), chip = st.chip, sumMtr = list => list.reduce((s, r) => s + r.mtr, 0), val = list => list.reduce((s, r) => s + (r.value || 0), 0);
      const of = s => rows.filter(r => r.status_label === s), old = rows.filter(r => r.age > 90);
      const kpis = [
        { l: 'Total Mtr', v: YJ.mtr(sumMtr(rows)) + ' <em>mtr</em>', s: rows.length + ' rolls', c: 'c-blu', go: 'inventory/finish?chip=all&v=rolls' },
        { l: 'Free Mtr', v: YJ.mtr(sumMtr(of('Free'))), s: of('Free').length + ' rolls · can be sold', c: 'c-grn', go: 'inventory/finish?chip=Free&v=rolls' },
        { l: 'Booked Mtr', v: YJ.mtr(sumMtr(of('Booked'))), s: of('Booked').length + ' rolls · on orders', c: 'c-ind', go: 'inventory/finish?chip=Booked&v=rolls' },
        { l: 'At Job Mtr', v: YJ.mtr(sumMtr(of('At Job'))), s: of('At Job').length + ' rolls · at jobber', c: 'c-org', go: 'inventory/finish?chip=At Job&v=rolls' },
        { l: 'Sample Mtr', v: YJ.mtr(sumMtr(of('Sample'))), s: of('Sample').length + ' rolls · on approval', c: 'c-amb', go: 'inventory/finish?chip=Sample&v=rolls' }
      ];
      if (money) kpis.push({ l: 'Stock Value Rs', v: YJ.money(val(rows)), s: 'mtr × cost per mtr', c: 'c-grn', go: 'inventory/finish?chip=all&v=summary' });
      kpis.push({ l: '90+ days Mtr', v: YJ.mtr(sumMtr(old)), s: old.length + ' rolls · old stock', c: 'c-red', go: 'inventory/finish?chip=all&age=90%2B&v=rolls' });

      const shown = b.filter(r => chip === 'all' || r.status_label === chip);
      const chipN = c => (c === 'all' ? b.length : b.filter(r => r.status_label === c).length);
      const chips = [['all', 'All rolls'], ['Free', 'Free'], ['Booked', 'Booked'], ['At Job', 'At Job'], ['Sample', 'Sample']];
      const anyFilter = chip !== 'all' || st.q || st.quality || st.colour || st.grade || st.rack || st.age || st.period !== 'all';
      const selCount = selIds().length;
      let body;
      if (st.view === 'summary') {
        const groups = {};
        shown.forEach(r => {
          const k = [r.quality_name, r.colour, r.grade_label].join('|');
          const g = groups[k] || (groups[k] = { q: r.quality_name, col: r.colour, gr: r.grade_label, rolls: 0, mtr: 0, free: 0, b: [0, 0, 0, 0], val: 0 });
          g.rolls++; g.mtr += r.mtr; g.b[bucketOf(r.age)] += r.mtr; g.val += r.value || 0; if (r.status_label === 'Free') g.free += r.mtr;
        });
        const srows = Object.values(groups).sort((x, y) => ((x.q + x.col + x.gr) < (y.q + y.col + y.gr) ? -1 : 1));
        const tot = srows.reduce((t, g) => ({ rolls: t.rolls + g.rolls, mtr: t.mtr + g.mtr, free: t.free + g.free, b: t.b.map((x, i) => x + g.b[i]), val: t.val + g.val }), { rolls: 0, mtr: 0, free: 0, b: [0, 0, 0, 0], val: 0 });
        const cols = [
          { k: 'q', l: 'Quality', v: r => r.q, r: r => esc(r.q) },
          { k: 'col', l: 'Colour', v: r => r.col, r: r => esc(r.col) },
          { k: 'gr', l: 'Grade', v: r => r.gr, r: r => gradeChip(r.gr) },
          { k: 'rolls', l: 'Rolls', n: 1, v: r => r.rolls, r: r => r.rolls },
          { k: 'mtr', l: 'Mtr', n: 1, v: r => r.mtr, r: r => YJ.mtr(r.mtr) },
          { k: 'free', l: 'Free Mtr', n: 1, v: r => r.free, r: r => YJ.mtr(r.free) },
          { k: 'b0', l: '0-30 days', n: 1, v: r => r.b[0], r: r => YJ.mtr(r.b[0]) },
          { k: 'b1', l: '31-60 days', n: 1, v: r => r.b[1], r: r => YJ.mtr(r.b[1]) },
          { k: 'b2', l: '61-90 days', n: 1, v: r => r.b[2], r: r => YJ.mtr(r.b[2]) },
          { k: 'b3', l: '90+ days', n: 1, v: r => r.b[3], r: r => (r.b[3] ? YJ.chip(YJ.mtr(r.b[3]), 'rt-red') : YJ.mtr(0)) },
          { k: 'val', l: 'Value Rs', n: 1, money: 1, v: r => r.val, r: r => YJ.rs(r.val) }
        ].filter(c => !c.money || money);
        const foot = srows.length ? ['<b>Total</b>', '', '', `<b>${tot.rolls}</b>`, `<b>${YJ.mtr(tot.mtr)}</b>`, `<b>${YJ.mtr(tot.free)}</b>`,
          `<b>${YJ.mtr(tot.b[0])}</b>`, `<b>${YJ.mtr(tot.b[1])}</b>`, `<b>${YJ.mtr(tot.b[2])}</b>`, `<b>${YJ.mtr(tot.b[3])}</b>`, `<b>${YJ.rs(tot.val)}</b>`].filter((x, i) => i < cols.length) : null;
        body = `<div class="kpis fin4">${BUCKETS.map((bk, i) => {
            const rr = shown.filter(r => bucketOf(r.age) === i);
            return `<button class="kpi card ${BC[i]}" data-go="inventory/finish?age=${encodeURIComponent(bk[0])}&v=rolls" title="Show these rolls"><small>${bk[0]} days</small><b>${YJ.mtr(sumMtr(rr))}</b><span>${rr.length} rolls${money ? ' · Rs ' + YJ.rs(val(rr)) : ''}</span></button>`;
          }).join('')}</div>
        <div class="card">
          <div class="pad finhead"><div><h3>Quality + Colour + Grade</h3><p class="note">Rolls and mtr total, with ageing 0-30 / 31-60 / 61-90 / 90+ days. Age counts from the day the roll came into finish stock.</p></div>
            <div class="acts"><button class="b-pdf" data-act="xlsSum">Export Excel</button><button class="b-pdf" data-act="pdfSum">Export PDF</button></div></div>
          ${srows.length ? YJ.table('finsum', cols, srows, { max: '60vh', foot }) : '<div class="pad note">No rolls match the filter.</div>'}
        </div>`;
      } else {
        const cols = [
          { k: 'sel', l: `<input type="checkbox" data-selall aria-label="Select all rolls" ${shown.length && shown.every(r => st.sel[r.id]) ? 'checked' : ''}>`, x: false, r: r => `<input type="checkbox" data-sel="${esc(r.id)}" aria-label="Select ${esc(r.roll_no)}" ${st.sel[r.id] ? 'checked' : ''}>` },
          { k: 'roll', l: 'Roll No', v: r => r.roll_no, r: r => `<a class="lnk" data-act="rollview" data-id="${esc(r.id)}">${esc(r.roll_no)}</a>` },
          { k: 'bc', l: 'Barcode', v: r => r.barcode, r: r => esc(r.barcode) },
          { k: 'q', l: 'Quality', v: r => r.quality_name, r: r => esc(r.quality_name) },
          { k: 'col', l: 'Colour', v: r => r.colour, r: r => esc(r.colour) },
          { k: 'des', l: 'Design', v: r => r.design_no, r: r => esc(r.design_no) },
          { k: 'gr', l: 'Grade', v: r => r.grade_label, r: r => gradeChip(r.grade_label) },
          { k: 'mtr', l: 'Mtr', n: 1, v: r => r.mtr, r: r => YJ.mtr(r.mtr) },
          { k: 'rk', l: 'Godown / Rack', v: r => (r.godown_name || '') + ' ' + (r.rack_name || ''), r: r => `${esc(r.godown_name || '—')} ${r.rack_name ? `<span class="rack">${esc(r.rack_name)}</span>` : ''}` },
          { k: 'cpm', l: 'Cost per Mtr', n: 1, money: 1, v: r => r.cost_rate, r: r => YJ.rate(r.cost_rate) },
          { k: 'age', l: 'Age days', n: 1, v: r => r.age, r: r => (r.age > 90 ? YJ.chip(r.age + ' · 90+', 'rt-red') : r.age) },
          { k: 'stt', l: 'Status', v: r => r.status_label, r: r => YJ.status(r.status_label) },
          { k: 'lot', l: 'RFD Lot', v: r => r.lot, r: r => esc(r.lot || '—') },
          { k: 'act', l: 'Actions', x: false, r: r => `<div class="acts"><button data-act="rollview" data-id="${esc(r.id)}">View</button>
            <button data-act="transfer" data-id="${esc(r.id)}" ${can(r, 'transfer') ? '' : 'disabled title="' + esc(NONE.transfer) + '"'}>Transfer</button>
            <button data-act="label" data-id="${esc(r.id)}">Print Label</button>
            <button class="b-org" data-act="job" data-id="${esc(r.id)}" ${can(r, 'job') ? '' : 'disabled title="' + esc(NONE.job) + '"'}>Send to Job</button>
            <button class="b-ind" data-act="challan" data-id="${esc(r.id)}" ${can(r, 'challan') ? '' : 'disabled title="' + esc(NONE.challan) + '"'}>Add to Challan</button>
            <button data-act="sample" data-id="${esc(r.id)}" ${can(r, 'sample') ? '' : 'disabled title="' + esc(NONE.sample) + '"'}>Give Sample</button>
            <button data-act="grade" data-id="${esc(r.id)}" ${can(r, 'grade') ? '' : 'disabled title="' + esc(NONE.grade) + '"'}>Change Grade</button></div>` }
        ].filter(c => !c.money || money);
        const tableRows = shown.map(r => (r.age > 90 ? Object.assign({}, r, { cls: 'old90' }) : r));
        const wr = writer(), rl = role();
        body = `<div class="card">
          <div class="pad finhead">
            <div><h3>Rolls</h3><p class="note">${shown.length} rolls · ${YJ.mtr(sumMtr(shown))} mtr shown · <b>${selCount}</b> selected</p></div>
            <div class="acts">
              <span class="note">For selected rolls:</span>
              ${wr && ['owner', 'accountant', 'godown'].includes(rl) ? '<button data-act="transfer">Transfer</button>' : ''}
              <button data-act="label">Print Label</button>
              ${wr && ['owner', 'accountant', 'godown'].includes(rl) ? '<button class="b-org" data-act="job">Send to Job</button>' : ''}
              ${wr && ['owner', 'accountant', 'sales'].includes(rl) ? '<button class="b-ind" data-act="challan">Add to Challan</button>' : ''}
              ${canSampleWrite() ? '<button data-act="sample">Give Sample</button>' : ''}
              ${wr && ['owner', 'accountant'].includes(rl) ? '<button data-act="grade">Change Grade</button>' : ''}
              <button data-act="xls">Export Excel</button>
            </div>
          </div>
          <div class="fintbl">${YJ.table('fin', cols, tableRows, { max: '62vh', pager: YJ.pagerOf(st), empty: 'No rolls match the filter. Rolls come in from Checking, Job Receive and Sale Return.' })}</div>
        </div>`;
      }

      el.innerHTML = `
        ${YJ.kpis(kpis, 'fin7')}
        <div class="tool card">
          <div class="chips">${chips.map(([c, l]) => `<button class="chip ${chip === c ? 'on' : ''}" data-chip="${esc(c)}" data-key="chip">${esc(l)} <b>${chipN(c)}</b></button>`).join('')}</div>
          ${YJ.seg('view', [['rolls', 'Rolls'], ['summary', 'Summary & ageing']], st.view === 'summary' ? 'summary' : 'rolls')}
        </div>
        <div class="tool card finfil">
          ${YJ.search('q', st.q, 'Search roll, barcode, quality, colour, design, lot')}
          <select class="auto" data-f="period" aria-label="Came in">${[['all', 'All dates'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['month', 'This month'], ['fy', 'This FY']].map(([v, l]) => `<option value="${v}" ${st.period === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          ${sel('quality', 'Quality', uniq(rows.map(r => r.quality_name)), st.quality)}
          ${sel('colour', 'Colour', uniq(rows.map(r => r.colour)), st.colour)}
          ${sel('grade', 'Grade', uniq(rows.map(r => r.grade_label)), st.grade)}
          ${sel('rack', 'Rack', uniq(rows.map(r => r.rack_name || '—')), st.rack)}
          <select class="auto" data-f="age" aria-label="Age"><option value="">Age: All</option>${BUCKETS.map(x => `<option value="${x[0]}" ${st.age === x[0] ? 'selected' : ''}>${x[0]} days</option>`).join('')}</select>
          ${anyFilter ? '<button data-act="clear">Clear filters</button>' : ''}
        </div>
        ${body}
        <p class="note" style="margin-top:8px">No hand entry on this screen: rolls come in from Checking, Job Receive and Sale Return, and go out by Sale Challan, Job Out and Sample. Rolls older than 90 days have a different row colour and a red age. A Booked roll cannot go into another customer's challan.</p>`;
    });
  } });

  /* ======================= SAMPLE / APPROVAL (screen) ======================= */
  YJ.screen('inventory/samples', { title: 'Sample / Approval', async render(el, ctx) {
    const data = await YJ.get('samples');
    const st = ctx.state;
    if (st.chip == null) Object.assign(st, { chip: 'all', q: '' });
    ctx.actions({
      view: id => openSampleView(id),
      new: () => openSample([]),
      xls: () => YJ.exportExcel('Sample Approval', 'samp'),
      pdf: () => YJ.exportPdf('Sample Approval', 'samp', null, { landscape: true })
    });
    ctx.draw(() => {
      const k = data.kpi, rows = data.rows.filter(r => (st.chip === 'all' || r.status_label === st.chip) && YJ.hit(st.q, r.sample_no, r.customer_name, r.broker_name));
      const kpis = [
        { l: 'Out on Sample', v: YJ.mtr(k.out_mtr) + ' <em>mtr</em>', s: k.out_rolls + ' rolls with customers', c: 'c-amb' },
        { l: 'Out over 15 days', v: k.over15 + ' <em>rolls</em>', s: '15 दिन से ऊपर', c: 'c-red' },
        { l: 'Sold this month', v: k.sold_month + ' <em>rolls</em>', s: 'from sample', c: 'c-grn' },
        { l: 'Returned', v: k.returned + ' <em>rolls</em>', s: 'back in finish stock', c: 'c-blu' }
      ];
      const cnt = s => (s === 'all' ? data.rows.length : data.rows.filter(r => r.status_label === s).length);
      const cols = [
        { k: 'no', l: 'Sample No', v: r => r.sample_no, r: r => `<a class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.sample_no)}</a>` },
        { k: 'date', l: 'Date', v: r => r.date, r: r => YJ.dmy(r.date) },
        { k: 'cust', l: 'Customer', v: r => r.customer_name, r: r => esc(r.customer_name) },
        { k: 'brk', l: 'Broker', v: r => r.broker_name, r: r => esc(r.broker_name || '—') },
        { k: 'rolls', l: 'Rolls', n: 1, v: r => r.roll_count, r: r => r.roll_count },
        { k: 'mtr', l: 'Mtr', n: 1, v: r => r.mtr, r: r => YJ.mtr(r.mtr) },
        { k: 'exp', l: 'Expected Return', v: r => r.expected_date || '', r: r => (r.overdue ? YJ.chip(YJ.dmy(r.expected_date), 'rt-red') : YJ.dmy(r.expected_date)) },
        { k: 'days', l: 'Days', n: 1, v: r => r.days, r: r => r.days },
        { k: 'st', l: 'Status', v: r => r.status_label, r: r => YJ.chip(r.status_label, SAMPLE_CLS[r.status_label] || 'rt-mut') }
      ];
      el.innerHTML = `
        ${YJ.kpis(kpis, 'fin4')}
        <div class="tool card">
          <div class="chips">${[['all', 'All'], ['Out', 'Out'], ['Returned', 'Returned'], ['Sold', 'Sold'], ['Part', 'Part']].map(([c, l]) => `<button class="chip ${st.chip === c ? 'on' : ''}" data-chip="${c}" data-key="chip">${l} <b>${cnt(c)}</b></button>`).join('')}</div>
          <div class="acts"><button data-act="xls">Export Excel</button><button data-act="pdf">Export PDF</button>${canSampleWrite() ? '<button class="b-ind" data-act="new">+ Give Sample</button>' : ''}</div>
        </div>
        <div class="tool card finfil">${YJ.search('q', st.q, 'Search sample no, customer, broker')}</div>
        <div class="card"><div class="pad finhead"><div><h3>Samples and approvals</h3><p class="note">${rows.length} samples. Rolls on sample are in stock value but not in Free. Return them to finish stock, or convert them to a sale challan.</p></div></div>
          <div class="fintbl">${YJ.table('samp', cols, rows, { max: '62vh', empty: 'No samples yet. Use + Give Sample to send rolls out on approval.', onRow: id => openSampleView(id) })}</div></div>
        <p class="note" style="margin-top:8px">Rolls are given on sample from Finish Stock (Give Sample). A sample out beyond its expected date shows red; a sample above Rs ${YJ.rs((YJ.boot.settings && YJ.boot.settings.eway_limit) || 5000000).replace(/\.00$/, '')} needs an e-way bill.</p>`;
    });
  } });

  /* ======================= PHYSICAL STOCK CHECK (screen) ======================= */
  YJ.screen('inventory/stock-check', { title: 'Physical Stock Check', async render(el, ctx) {
    const list = await YJ.get('stock-checks');
    const st = ctx.state;
    if (st.pf == null) Object.assign(st, { pf: 'all', q: '', openId: null, focus: false });
    if (ctx.query.id) st.openId = ctx.query.id;
    let cur = st.openId && list.rows.find(r => r.id === st.openId);
    if (!cur) cur = list.rows.find(r => r.status === 'open') || null;
    const det = cur ? await YJ.get('stock-checks/' + encodeURIComponent(cur.id)) : null;
    st.openId = cur ? cur.id : null;
    const mny = YJ.canMoney(), wr = writer(), rl = role();
    const canWork = wr && ['owner', 'accountant', 'godown'].includes(rl), canPost = wr && rl === 'owner';
    const openCheck = id => { st.openId = id; YJ.refresh(); };

    async function scanNow(code, mtrText) {
      const body = { code };
      if (mtrText) { body.found_mtr = YJ.calc.toMtr(mtrText); if (!Number.isFinite(body.found_mtr)) return YJ.toast('Metres found is not a number'); }
      try {
        const res = await YJ.post('stock-checks/' + det.check.id + '/scan', body);
        YJ.toast(res.roll_no + ' counted' + (res.state === 'extra' ? ' (extra, not in the books)' : res.state === 'moved' ? ' (in finish stock, not in this godown book)' : ''));
      } catch (e) { YJ.toast(e.message); }
      st.focus = true; YJ.refresh();
    }
    ctx.actions({
      start: () => startCheckDialog(openCheck),
      finish: async () => {
        if (!(await YJ.confirm('Finish this check? No more rolls can be scanned after this.', { ok: 'Finish check' }))) return;
        await YJ.post('stock-checks/' + det.check.id + '/finish', {});
        YJ.toast('Check finished. The owner posts the adjustment next'); YJ.refresh();
      },
      post: async () => {
        if (!(await YJ.confirm('Post the adjustment? The differences become stock movements and one Stock Adj voucher.', { ok: 'Post adjustment', danger: true }))) return;
        const res = await YJ.post('stock-checks/' + det.check.id + '/post', {});
        YJ.toast('Adjustment posted'); YJ.refresh();
      },
      print: () => printDiff(det),
      fix: id => { const it = det.items.find(x => x.id === id); const racks = (YJ.boot.racks || []).filter(k => k.active && k.godown_id === det.check.godown_id); if (it) fixCheckItemDialog(det.check, it, racks); },
      scanBtn: () => { const i = el.querySelector('[data-scan]'); scanNow(i.value.trim(), (el.querySelector('[data-found]') || {}).value || ''); }
    });
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.matches('[data-scan]')) { e.preventDefault(); const code = e.target.value.trim(); if (code) scanNow(code, (el.querySelector('[data-found]') || {}).value || ''); }
    });
    el.addEventListener('change', e => { if (e.target.dataset.pf) { st.pf = e.target.value; YJ.redraw(); } });

    ctx.draw(() => {
      if (!det) {
        el.innerHTML = `<div class="tool card">
          <div class="acts"><span class="note">No check is open. A check takes the book of Free and Booked rolls in one godown.</span>${canWork ? '<button class="b-ind" data-act="start">Start Check</button>' : ''}</div></div>
          <div class="card"><div class="pad finhead"><div><h3>Stock checks</h3><p class="note">Open a check to see its count sheet, physical vs book.</p></div></div>
          <div class="fintbl">${YJ.table('pcks', [
            { k: 'no', l: 'Check No', v: r => r.check_no, r: r => `<span class="lnk">${esc(r.check_no)}</span>` },
            { k: 'date', l: 'Date', v: r => r.date, r: r => YJ.dmy(r.date) },
            { k: 'gd', l: 'Godown', v: r => r.godown_name, r: r => esc(r.godown_name) },
            { k: 'by', l: 'Checked by', v: r => r.checked_by, r: r => esc(r.checked_by || '—') },
            { k: 'book', l: 'Book Rolls', n: 1, v: r => r.book_rolls, r: r => r.book_rolls },
            { k: 'sc', l: 'Scanned', n: 1, v: r => r.scanned, r: r => r.scanned },
            { k: 'nf', l: 'Not found', n: 1, v: r => r.not_found, r: r => r.not_found },
            { k: 'st', l: 'Status', v: r => r.status, r: r => YJ.chip(r.status === 'posted' ? 'Posted' : r.status === 'finished' ? 'Finished' : 'Open', r.status === 'posted' ? 'rt-grn' : r.status === 'finished' ? 'rt-ch' : 'rt-amb') }
          ], list.rows, { max: '50vh', empty: 'No stock check yet.', onRow: id => openCheck(id) })}</div></div>`;
        return;
      }
      const c = det.check, S = det.summary, open = c.status === 'open';
      const items = det.items.filter(i => st.pf === 'all' || (st.pf === 'missing' ? i.state === 'missing' : st.pf === 'diff' ? (i.state === 'short' || i.state === 'excess') : (i.state === 'extra' || i.state === 'moved')))
        .filter(i => YJ.hit(st.q, i.item_no, i.quality_name, i.colour));
      const cnt = { all: det.items.length, missing: det.items.filter(i => i.state === 'missing').length, diff: det.items.filter(i => i.state === 'short' || i.state === 'excess').length, extra: det.items.filter(i => i.state === 'extra' || i.state === 'moved').length };
      const cols = [
        { k: 'no', l: 'Roll No', v: r => r.item_no, r: r => esc(r.item_no) },
        { k: 'q', l: 'Quality', v: r => r.quality_name, r: r => esc(r.quality_name) },
        { k: 'col', l: 'Colour', v: r => r.colour, r: r => esc(r.colour) },
        { k: 'des', l: 'Design', v: r => r.design_no, r: r => esc(r.design_no) },
        { k: 'bm', l: 'Book Mtr', n: 1, v: r => r.book_mtr, r: r => (r.book ? YJ.mtr(r.book_mtr) : '—') },
        { k: 'br', l: 'Book Rack', v: r => r.book_rack_name, r: r => (r.book_rack_name ? `<span class="rack">${esc(r.book_rack_name)}</span>` : '—') },
        { k: 'scn', l: 'Scanned', v: r => (r.scanned ? 1 : 0), r: r => (r.scanned ? YJ.chip('Yes', 'rt-grn') : YJ.chip('No', 'rt-red')) },
        { k: 'fr', l: 'Found Rack', v: r => r.found_rack_name, r: r => (r.found_rack_name ? `<span class="rack">${esc(r.found_rack_name)}</span>` : '—') },
        { k: 'fm', l: 'Found Mtr', n: 1, v: r => r.found || 0, r: r => (r.scanned ? YJ.mtr(r.found) : '—') },
        { k: 'df', l: 'Difference Mtr', n: 1, v: r => r.diff, r: r => (r.diff ? sgnMtr(r.diff) : YJ.mtr(0)) },
        { k: 'dv', l: 'Difference Rs', n: 1, money: 1, v: r => r.diff_value, r: r => (r.diff_value ? sgnRs(r.diff_value) : YJ.rs(0)) },
        { k: 'stt', l: 'State', v: r => r.state_label, r: r => YJ.chip(r.state_label, STATE_CLS[r.state] || 'rt-mut') },
        { k: 'act', l: '', x: false, r: r => (open && canWork && r.scanned ? `<button data-act="fix" data-id="${esc(r.id)}">Set metres / rack</button>` : '') }
      ].filter(x => !x.money || mny);
      el.innerHTML = `
        ${YJ.kpis([
          { l: 'Book Rolls', v: S.book, s: 'in the godown book', c: 'c-blu' },
          { l: 'Scanned', v: S.scanned, s: open ? 'counted so far' : 'counted', c: 'c-grn' },
          { l: 'Not found', v: S.missing, s: 'in book, not scanned', c: 'c-red' },
          { l: 'Extra found', v: S.extra, s: 'more than the book', c: 'c-org' },
          mny ? { l: 'Difference Mtr / Rs', v: sgnMtr(S.diff_mtr) + ' <em>mtr</em>', s: 'Rs ' + sgnRs(S.diff_value), c: S.diff_value < 0 ? 'c-red' : 'c-grn' }
            : { l: 'Difference Mtr', v: sgnMtr(S.diff_mtr) + ' <em>mtr</em>', s: 'book vs physical', c: 'c-amb' }
        ], 'fin4')}
        <div class="tool card">
          <div class="pad finhead">
            <div><h3>Count sheet: ${esc(c.check_no)}</h3><p class="note">${YJ.dmy(c.date)} · ${esc(c.godown_name)} · Checked by ${esc(c.checked_by || '—')} · <b>${esc(open ? 'Open' : c.status === 'finished' ? 'Finished, waiting for the owner' : 'Posted')}</b></p></div>
            <div class="acts">
              ${open && canWork ? '<button class="b-ind" data-act="finish">Finish</button>' : ''}
              <button data-act="print">Print difference list</button>
              ${canPost && c.status === 'finished' ? '<button class="b-red" data-act="post">Post Adjustment</button>' : ''}
            </div>
          </div>
          ${open && canWork ? '<div class="yjscan"><input data-scan class="search" placeholder="Scan barcode or type roll no, then Enter" aria-label="Scan roll"><input data-found class="search mtrin" placeholder="Metres found (optional)" aria-label="Metres found" inputmode="decimal"><button data-act="scanBtn">Scan</button></div>' : ''}
          <div class="yjscan" style="margin-top:8px">${YJ.search('q', st.q, 'Search roll, quality, colour')}
            ${YJ.seg('pf', [['all', 'All', cnt.all], ['missing', 'Not found', cnt.missing], ['diff', 'Short / excess', cnt.diff], ['extra', 'Extra', cnt.extra]], st.pf)}</div>
        </div>
        <div class="card"><div class="fintbl">${YJ.table('pschk', cols, items, { max: '60vh', empty: open ? 'Scan the rolls in the godown. Rolls not scanned show as Not found.' : 'No rolls match the filter.' })}</div></div>
        <p class="note" style="margin-top:8px">Post Adjustment is for the owner only. Short metres leave stock to the adjust stage, extra metres come in, and the difference is one Stock Adj voucher. Rolls at the jobber or on sample are not in the godown and are not counted here.</p>`;
      if (st.focus) { st.focus = false; const i = el.querySelector('[data-scan]'); if (i) i.focus(); }
    });
  } });

  /* ======================= RAW MATERIAL (screen) ======================= */
  YJ.screen('inventory/raw', { title: 'Raw Material', async render(el, ctx) {
    const data = await YJ.get('rm');
    const st = ctx.state;
    if (st.q == null) st.q = '';
    const byId = {}; data.rows.forEach(r => { byId[r.id] = r; });
    const wr = writer(), rl = role(), moves = wr && ['owner', 'accountant', 'godown'].includes(rl), manage = wr && ['owner', 'accountant'].includes(rl);
    ctx.actions({
      newItem: () => rmItemDialog(null),
      view: id => openRmItem(id),
      inward: id => { const it = byId[id]; if (it) rmMoveDialog(it, 'in'); },
      issue: id => { const it = byId[id]; if (it) rmMoveDialog(it, 'out'); },
      xls: () => YJ.exportExcel('Raw Material', 'rmlist'),
      pdf: () => YJ.exportPdf('Raw Material', 'rmlist', null, { landscape: true })
    });
    el.addEventListener('change', () => {});
    ctx.draw(() => {
      const k = data.kpi, rows = data.rows.filter(r => YJ.hit(st.q, r.name, r.hsn));
      const kpis = [
        { l: 'Raw material items', v: k.items, s: 'active items', c: 'c-blu' },
        { l: 'Below minimum', v: k.low, s: 'need a purchase', c: k.low ? 'c-red' : 'c-grn' },
        { l: 'Inward this month', v: k.inward_month, s: 'entries', c: 'c-grn' },
        { l: 'Issued this month', v: k.issued_month, s: 'entries', c: 'c-amb' }
      ];
      const cols = [
        { k: 'n', l: 'Item', v: r => r.name, r: r => `<a class="lnk" data-act="view" data-id="${esc(r.id)}">${esc(r.name)}</a>` },
        { k: 'u', l: 'Unit', v: r => r.unit, r: r => esc(r.unit) },
        { k: 'h', l: 'HSN', v: r => r.hsn, r: r => esc(r.hsn || '—') },
        { k: 'g', l: 'GST', n: 1, v: r => r.gst_bp, r: r => YJ.pct(r.gst_bp) },
        { k: 'in', l: 'Inward', n: 1, v: r => r.inward, r: r => YJ.mtr(r.inward) },
        { k: 'is', l: 'Issued', n: 1, v: r => r.issued, r: r => YJ.mtr(r.issued) },
        { k: 'bal', l: 'Balance', n: 1, v: r => r.balance, r: r => `<b>${YJ.mtr(r.balance)}</b>` },
        { k: 'min', l: 'Min Qty', n: 1, v: r => r.min_qty, r: r => YJ.mtr(r.min_qty) },
        { k: 'last', l: 'Last Move', v: r => r.last_date || '', r: r => YJ.dmy(r.last_date) },
        { k: 'st', l: 'Status', v: r => (!r.active ? 'Off' : r.low ? 'Low' : 'OK'), r: r => (!r.active ? YJ.chip('Off', 'rt-mut') : r.low ? YJ.chip('Below minimum', 'rt-red') : YJ.chip('OK', 'rt-grn')) },
        { k: 'act', l: '', x: false, r: r => `<div class="acts">${moves ? `<button class="b-ind" data-act="inward" data-id="${esc(r.id)}">Inward</button><button data-act="issue" data-id="${esc(r.id)}">Issue</button>` : ''}<button data-act="view" data-id="${esc(r.id)}">Open</button></div>` }
      ];
      el.innerHTML = `
        ${YJ.kpis(kpis, 'fin4')}
        <div class="tool card">
          ${YJ.search('q', st.q, 'Search item or HSN')}
          <div class="acts"><button data-act="xls">Export Excel</button><button data-act="pdf">Export PDF</button>${manage ? '<button class="b-ind" data-act="newItem">+ New Item</button>' : ''}</div>
        </div>
        <div class="card"><div class="pad finhead"><div><h3>Raw material stock</h3><p class="note">Colours, chemicals, packing and other items. Balance = inward minus issue, with adjustments. Quantities are in the item unit.</p></div></div>
          <div class="fintbl">${YJ.table('rmlist', cols, rows, { max: '62vh', empty: 'No raw material items yet. Use + New Item.', onRow: id => openRmItem(id) })}</div></div>
        <p class="note" style="margin-top:8px">An inward with a rate and a supplier posts the purchase bill and GST. Issue and adjustment move the balance only.</p>`;
    });
  } });

  /* ======================= cross-area actions ======================= */
  YJ.action('roll.view', ({ id }) => openRoll(id));
  YJ.action('sample.new', ({ roll_ids }) => openSample(roll_ids || []));
})();
