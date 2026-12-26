/* YJ screens: rfd
   RFD Fabric & Processing (Mill Receive). Ported from the approved mockup (yj-ui/js/app.js viewRfd, dlgRfdNew, dlgChallan).
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc, $, $$ } = YJ, C = YJ.calc;
  const mt = YJ.mtr, pc = YJ.pct, rs = YJ.rs, dmy = YJ.dmy;
  const WRITE = ['owner', 'accountant', 'godown'], FIN = ['owner', 'accountant'];
  const can = roles => YJ.canWrite() && roles.includes(YJ.role());
  const STT = { part: 'Part', closed: 'Closed', cancelled: 'Cancelled' };
  const MONTH = () => { const [y, m] = YJ.today().split('-'); return new Date(Number(y), Number(m) - 1, 1).toLocaleString('en-GB', { month: 'short', year: 'numeric' }); };
  const pad = s => (s == null || s === '' ? '—' : esc(s));

  // Actions that another area's popup owns: the mill outward challan view and the debit note view
  YJ.action('rfd.receive', args => openReceive(args || {}));
  YJ.action('rfd_receipt.view', args => openReceipt(args.id));

  /* ---------- shared pieces ---------- */
  function shortCell(r) {
    if (r.status === 'cancelled') return '<span class="note">—</span>';
    if (r.closing) return YJ.chip(pc(r.short_bp) + ' · ' + mt(r.short_mtr) + ' mtr', r.over ? 'rt-red' : 'rt-grn');
    return r.challan_status === 'closed' ? '<span class="note">—</span>' : '<span class="note">open</span>';
  }
  const statusChip = s => YJ.status(STT[s] || 'Part');
  // the figures of one save, shown live in the popups (the server answer is the one that is saved)
  function figures(d, base) {
    const b = typeof base === 'function' ? base(d) : base;
    let thisMtr = 0, bad = false;
    $$('[name=mtr]', d).forEach(i => { if (String(i.value).trim() === '') return; const v = C.toMtr(i.value); if (!Number.isFinite(v)) bad = true; else thisMtr += v; });
    const total = b.prev + thisMtr, bal = b.sent - total, o = k => $(`[data-o="${k}"]`, d), close = !!b.close;
    o('this').textContent = mt(thisMtr); o('tot').textContent = mt(total); o('bal').textContent = mt(close ? 0 : bal);
    const warn = $('[data-rwarn]', d), dn = $('[data-dn]', d), lp = $('[data-lotprev]', d);
    if (lp && b.lot) lp.value = b.lot;
    if (warn) warn.textContent = bad ? 'A metres value is not a number.' : total > b.sent ? 'Received is more than sent: this is a gain. You will be asked to confirm.' : '';
    if (close) {
      const s = C.shortage({ sentMtr: b.sent, receivedMtr: total, allowedBp: b.allowed, sentValue: b.grey, closed: true });
      o('short').innerHTML = `${mt(s.shortMtr)} mtr · <span style="color:${s.over ? 'var(--red)' : 'var(--grn)'}">${pc(s.shortBp)}</span>`;
      if (dn) dn.textContent = !s.excessMtr ? `Within allowed ${pc(b.allowed)}. No debit note.`
        : YJ.canMoney() ? `Allowed ${pc(b.allowed)}. Debit note to the mill suggested: Rs ${rs(s.dnAmount)} (made from the challan).`
        : `Above allowed ${pc(b.allowed)}: a debit note is suggested to the mill.`;
    } else {
      o('short').textContent = 'open';
      if (dn) dn.textContent = 'Balance stays at mill. Shortage is shown after close.';
    }
  }
  // one save: the server may ask to confirm a gain (received more than sent); the user says yes or the save stops
  async function send(method, path, body) {
    try { return await YJ.api(method, path, body); }
    catch (e) {
      if (!(e.data && e.data.confirm === 'gain') || body.confirm_gain) throw e;
      if (!(await YJ.confirm(e.message + ' Save anyway?', { ok: 'Yes, save', cancel: 'No' }))) return null;
      return YJ.api(method, path, { ...body, confirm_gain: 1 });
    }
  }
  const afterSave = (msg) => { YJ.closeDialog(); YJ.toast(msg); YJ.refresh(); };
  const rackOpts = (sel) => YJ.opts(YJ.boot.racks.filter(x => x.active), sel, x => x.name + ' · ' + YJ.godownName(x.godown_id), 'No rack');
  const godownOpts = (sel) => YJ.opts(YJ.boot.godowns.filter(x => x.active), sel, x => x.name, 'Choose godown');
  const rollsBody = (rows) => rows.map((x, i) => `<tr${x.id ? ` data-id="${esc(x.id)}"` : ''}><td class="c">${i + 1}</td><td><input name="roll_no" value="${esc(x.roll_no || '')}" placeholder="Auto"></td><td><input name="mtr" data-t="mtr" inputmode="decimal" value="${x.mtr == null ? '' : YJ.inVal(x.mtr)}"></td><td><input name="colour_text" value="${esc(x.colour_text || '')}"></td></tr>`).join('');
  const blankRow = (i) => ({ mtr: null, roll_no: '', colour_text: '' });

  /* ---------- + Mill Receive (part or close) and Edit ---------- */
  async function openReceive(args) {
    if (args.id) return openEdit(args.id);
    let open;
    try { open = (await YJ.get('rfd/open-challans')).rows; } catch (e) { return YJ.error(e); }
    if (!open.length) return YJ.toast('No open mill challan. Send fabric to a mill first (Mill Outward Challans).');
    const pre = open.find(x => x.id === args.challan_id) ? args.challan_id : open[0].id, money = YJ.canMoney();
    const chLabel = x => `${x.challan_no} · ${x.mill_name} · balance ${mt(x.balance_mtr)} mtr`;
    const rows = Array.from({ length: 10 }, (_, i) => blankRow(i));
    const d = YJ.dialog(`<form class="dlg" onsubmit="return false">
      <div class="head2"><div><h2>+ Mill Receive</h2><p class="note">Part receive or close. Shortage is counted only when the challan is closed.</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="yjgrid">
        <div class="yjleft">
          <div class="fgrid">
            <label class="w2">Against Challan <select name="challan_id" data-rchal>${open.map(x => `<option value="${esc(x.id)}" ${x.id === pre ? 'selected' : ''}>${esc(chLabel(x))}</option>`).join('')}</select></label>
            <label>Receive Date <input type="date" name="date" value="${YJ.today()}" max="${YJ.today()}"></label>
            <label>Mill Challan No <input name="mill_challan_no" maxlength="40" placeholder="Mill's own slip no."></label>
            <label>Part Receive or Close <select name="mode" data-rclose><option value="part">Part Receive</option><option value="close">Close Challan</option></select></label>
            <label>Godown <select name="godown_id">${godownOpts(YJ.boot.godowns[0] && YJ.boot.godowns[0].id)}</select></label>
            <label>Rack <select name="rack_id">${rackOpts('')}</select></label>
            <label>RFD lot for this receipt <input readonly class="auto" data-lotprev value=""></label>
            <label class="w2">Remarks <input name="remarks" maxlength="300"></label>
          </div>
          <div class="card pad" style="margin-top:10px">
            <div class="fgrid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
              <div><small class="note">Received this time</small><div><b data-o="this">0.00</b> mtr</div></div>
              <div><small class="note">Total received (all parts)</small><div><b data-o="tot">0.00</b> mtr</div></div>
              <div><small class="note">Balance still at mill</small><div><b data-o="bal">0.00</b> mtr</div></div>
              <div><small class="note">Shortage (closed only)</small><div><b data-o="short">open</b></div></div>
            </div>
          </div>
        </div>
        <div class="yjright">
          <div class="card">
            <div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Rolls</h3><div class="acts"><button type="button" class="xs" data-act="addroll">+ Add roll</button></div></div>
            <div class="scroll" style="max-height:44vh"><table><thead><tr><th class="c">#</th><th>Roll No</th><th class="n">Mtr</th><th>Colour / Shade</th></tr></thead><tbody data-rows>${rollsBody(rows)}</tbody></table></div>
          </div>
        </div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot">
        <p class="note" data-rwarn style="margin:0;color:var(--red)"></p>
        <p class="note" data-dn style="margin:0"></p>
        <button type="button" data-close>Cancel</button>
        <button type="button" class="b-grn" data-act="save">Save Receive</button>
      </div>
    </form>`, {
      cls: 'big', onInput: dd => figures(dd, pick),
      actions: {
        addroll: (b, dd) => { $('[data-rows]', dd).insertAdjacentHTML('beforeend', rollsBody([blankRow()]).replace('<td class="c">1</td>', `<td class="c">${$$('tr', $('[data-rows]', dd)).length + 1}</td>`)); figures(dd, pick); },
        save: (b, dd) => YJ.busy(b, async () => {
          const body = YJ.formData(dd); body.rolls = YJ.rowsData($('[data-rows]', dd));
          if (!body.rolls.length) throw new Error('Add at least one roll with its metres');
          const r = await send('POST', 'rfd', body); if (!r) return;
          afterSave(r.closed ? `Saved ${r.rfd_lot_no}. Challan ${r.challan_no} closed${r.short_bp != null ? ': shortage ' + pc(r.short_bp) : ''}${r.dn_amount ? '. Make the debit note from the challan' : ''}`
            : `Saved ${r.rfd_lot_no} · balance at mill ${mt(r.balance_mtr)} mtr`);
        })
      }
    });
    function pick(dd) {
      const c = open.find(x => x.id === $('[name=challan_id]', dd).value) || open[0];
      return { sent: c.sent_mtr, prev: c.received_mtr, allowed: c.allowed_shortage_bp, grey: c.grey_value || 0, lot: c.next_lot_no, close: $('[name=mode]', dd).value === 'close' };
    }
    return d;
  }

  async function openEdit(id) {
    let v; try { v = await YJ.get('rfd/' + id); } catch (e) { return YJ.error(e); }
    const r = v.receipt, ch = v.challan;
    if (!r.editable || !ch) return YJ.toast('This receive cannot be changed now: its lot is checked or used');
    const base = { sent: ch.sent_mtr, prev: ch.received_mtr - r.received_mtr, allowed: ch.allowed_shortage_bp, grey: ch.grey_value || 0, lot: r.rfd_lot_no, close: ch.status === 'closed' };
    YJ.dialog(`<form class="dlg" onsubmit="return false">
      <div class="head2"><div><h2>Edit Mill Receive</h2><p class="note">${esc(r.rfd_lot_no)} · ${esc(ch.challan_no)} · ${esc(ch.mill_name)}</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="yjgrid">
        <div class="yjleft">
          <div class="fgrid">
            <label>Against Challan <input readonly class="auto" value="${esc(ch.challan_no + ' · ' + ch.mill_name)}"></label>
            <label>Receive Date <input type="date" name="date" value="${esc(r.date)}" max="${YJ.today()}"></label>
            <label>Mill Challan No <input name="mill_challan_no" maxlength="40" value="${esc(r.mill_challan_no || '')}"></label>
            <label>RFD lot <input readonly class="auto" data-lotprev value="${esc(r.rfd_lot_no)}"></label>
            <label>Godown <select name="godown_id">${godownOpts(r.godown_id)}</select></label>
            <label>Rack <select name="rack_id">${rackOpts(r.rack_id)}</select></label>
            <label class="w2">Remarks <input name="remarks" maxlength="300" value="${esc(r.remarks || '')}"></label>
          </div>
          <div class="card pad" style="margin-top:10px">
            <div class="fgrid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
              <div><small class="note">Received this time</small><div><b data-o="this">0.00</b> mtr</div></div>
              <div><small class="note">Total received (all parts)</small><div><b data-o="tot">0.00</b> mtr</div></div>
              <div><small class="note">Balance still at mill</small><div><b data-o="bal">0.00</b> mtr</div></div>
              <div><small class="note">Shortage (closed only)</small><div><b data-o="short">open</b></div></div>
            </div>
          </div>
        </div>
        <div class="yjright">
          <div class="card">
            <div class="head2" style="margin:0;padding:10px 12px"><h3 style="margin:0">Rolls</h3><div class="acts"><button type="button" class="xs" data-act="addroll">+ Add roll</button></div></div>
            <div class="scroll" style="max-height:44vh"><table><thead><tr><th class="c">#</th><th>Roll No</th><th class="n">Mtr</th><th>Colour / Shade</th></tr></thead><tbody data-rows>${rollsBody(v.rolls.map(x => ({ ...x, colour_text: x.colour_text || x.colour_name || '' })))}</tbody></table></div>
          </div>
        </div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot">
        <p class="note" data-rwarn style="margin:0;color:var(--red)"></p>
        <p class="note" data-dn style="margin:0"></p>
        <button type="button" data-close>Cancel</button>
        <button type="button" class="b-grn" data-act="save">Save Changes</button>
      </div>
    </form>`, {
      cls: 'big', onInput: dd => figures(dd, base),
      actions: {
        addroll: (b, dd) => { $('[data-rows]', dd).insertAdjacentHTML('beforeend', rollsBody([blankRow()]).replace('<td class="c">1</td>', `<td class="c">${$$('tr', $('[data-rows]', dd)).length + 1}</td>`)); figures(dd, base); },
        save: (b, dd) => YJ.busy(b, async () => {
          const body = YJ.formData(dd); body.rolls = YJ.rowsData($('[data-rows]', dd));
          if (!body.rolls.length) throw new Error('Add at least one roll with its metres');
          const x = await send('PUT', 'rfd/' + r.id, body); if (!x) return;
          afterSave('Saved ' + r.rfd_lot_no + ' · total received ' + mt(x.total_mtr) + ' mtr');
        })
      }
    });
  }

  /* ---------- receipt view and print ---------- */
  function paperOf(title, body) { return `<div class="paper">${YJ.paperHead(title)}${body}${YJ.paperFoot()}</div>`; }
  function receiptSheet(v) {
    const r = v.receipt, ch = v.challan || {};
    const head = `<div class="pp-meta"><div><div class="pp-lbl">RFD lot</div><div class="pp-party">${esc(r.rfd_lot_no)}</div></div><div class="pp-right"><span class="pp-lbl">Date</span>${dmy(r.date)}</div></div>
      <table class="pp-tbl"><tbody>
        <tr><td><b>Against challan</b></td><td>${pad(ch.challan_no)}</td><td><b>Mill</b></td><td>${pad(ch.mill_name)}</td></tr>
        <tr><td><b>Mill challan no</b></td><td>${pad(r.mill_challan_no)}</td><td><b>Quality</b></td><td>${pad(ch.quality_name)}</td></tr>
        <tr><td><b>Godown / rack</b></td><td>${pad([r.godown_name, r.rack_name].filter(Boolean).join(' / '))}</td><td><b>Remarks</b></td><td>${pad(r.remarks)}</td></tr>
      </tbody></table>`;
    const rolls = v.rolls.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.roll_no)}</td><td class="r">${mt(x.mtr)}</td><td>${esc(x.colour_name || x.colour_text || '')}</td></tr>`).join('');
    return paperOf('Mill Receive Note', `${head}
      <table class="pp-tbl" style="margin-top:12px"><thead><tr><th>#</th><th>Roll No</th><th class="r">Mtr</th><th>Colour / Shade</th></tr></thead><tbody>${rolls}</tbody>
      <tfoot><tr class="pp-tot"><td></td><td>${r.roll_count} rolls</td><td class="r">${mt(r.received_mtr)}</td><td>Total this receive</td></tr></tfoot></table>
      <div class="pp-sum"><span>Sent ${mt(ch.sent_mtr)} mtr</span><span>Received to date ${mt(ch.received_mtr)} mtr</span><span>Balance at mill ${mt(ch.balance_mtr)} mtr</span>${ch.short_bp != null ? `<span>Shortage ${mt(ch.short_mtr)} mtr · ${pc(ch.short_bp)}</span>` : ''}</div>
      <div class="pp-end"><div class="pp-terms">Checked by the godown at receipt. Shortage is counted only after the challan is closed.</div><div class="pp-sign"><div class="pp-signline">Receiver's signature</div></div></div>`);
  }
  async function openReceipt(id) {
    let v; try { v = await YJ.get('rfd/' + id); } catch (e) { return YJ.error(e); }
    const r = v.receipt, ch = v.challan || {}, money = YJ.canMoney();
    const rollCols = [
      { k: 'no', l: 'Roll No', v: x => x.roll_no, r: x => `<b>${esc(x.roll_no)}</b>` },
      { k: 'mtr', l: 'Mtr', n: 1, v: x => x.mtr, r: x => mt(x.mtr) },
      { k: 'col', l: 'Colour / Shade', v: x => x.colour_name || x.colour_text || '', r: x => esc(x.colour_name || x.colour_text || '—') },
      { k: 'st', l: 'Status', r: x => YJ.status(x.status === 'checking' ? 'Checking' : x.status === 'free' ? 'Free' : x.status === 'gone' ? 'Cancelled' : x.status) },
      { k: 'cost', l: 'Cost / Mtr', n: 1, money: 1, v: x => x.cost_rate || 0, r: x => YJ.rate(x.cost_rate) }
    ];
    const short = ch.short_bp != null ? `${mt(ch.short_mtr)} mtr · ${pc(ch.short_bp)}` : 'open';
    const canEdit = r.editable && can(WRITE), canCancel = r.editable && can(FIN);
    YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>${esc(r.rfd_lot_no)}</h2><p class="note">${esc(ch.challan_no || '')} · ${esc(ch.mill_name || '')} · ${esc(ch.process_name || '')} · ${esc(ch.quality_name || '')} · Received ${dmy(r.date)}${r.mill_challan_no ? ' · Mill challan ' + esc(r.mill_challan_no) : ''}</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="fgrid" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="card pad"><small class="note">Received this time</small><div><b>${mt(r.received_mtr)}</b> mtr</div></div>
        <div class="card pad"><small class="note">Total received (challan)</small><div><b>${mt(r.total_mtr)}</b> mtr</div></div>
        <div class="card pad"><small class="note">Balance at mill</small><div><b>${ch.balance_mtr != null ? mt(ch.balance_mtr) : '—'}</b> mtr</div></div>
        <div class="card pad"><small class="note">Shortage</small><div><b>${short}</b> ${statusChip(r.status === 'cancelled' ? 'cancelled' : r.closing ? 'closed' : 'part')}</div></div>
      </div>
      <p class="note">${esc([r.godown_name, r.rack_name].filter(Boolean).join(' / ') || 'No godown / rack')}${r.remarks ? ' · ' + esc(r.remarks) : ''}${r.checked ? ' · Checked' : ' · Rolls in Checking'}${r.status === 'cancelled' ? ' · This receive is cancelled' : ''}</p>
      <h3 style="font-size:15px;margin:6px 0 0">Rolls (${v.rolls.length})</h3>
      ${YJ.table('rfdrolls', rollCols, v.rolls, { max: '40vh', empty: 'No rolls' })}
      <p class="yjerr" data-err></p>
      <div class="foot acts">
        ${canCancel ? '<button type="button" class="b-red" data-act="cancel">Cancel Receive</button>' : ''}
        ${canEdit ? '<button type="button" data-act="edit">Edit</button>' : ''}
        <button type="button" data-act="print">Print</button>
        <button type="button" data-close>Close</button>
      </div></div>`, {
      cls: 'big',
      actions: {
        print: () => YJ.paper(receiptSheet(v), { title: 'Mill Receive · ' + r.rfd_lot_no }),
        edit: () => { YJ.closeDialog(); openEdit(r.id); },
        cancel: (b, d) => YJ.busy(b, async () => {
          const reason = await YJ.ask('Cancel mill receive ' + r.rfd_lot_no + '?', { label: 'Reason', required: true });
          if (!reason) return;
          await YJ.post('rfd/' + r.id + '/cancel', { reason });
          afterSave('Cancelled ' + r.rfd_lot_no + '. Rolls removed and stock back at the mill');
        })
      }
    });
  }
  async function printReceipt(id) { try { const v = await YJ.get('rfd/' + id); YJ.paper(receiptSheet(v), { title: 'Mill Receive · ' + v.receipt.rfd_lot_no }); } catch (e) { YJ.error(e); } }

  /* ---------- challan sheet (cost, receipts, debit notes) ---------- */
  function challanSheet(v) {
    const c = v.challan, rec = v.receipts.map(x => `<tr><td>${esc(x.rfd_lot_no)}</td><td>${dmy(x.date)}</td><td>${pad(x.mill_challan_no)}</td><td class="r">${mt(x.received_mtr)}</td><td>${x.cancelled ? 'Cancelled' : x.mode === 'close' ? 'Close' : 'Part'}</td></tr>`).join('');
    return paperOf('Outward Challan Receive Summary', `<div class="pp-meta"><div><div class="pp-lbl">Mill</div><div class="pp-party">${esc(c.mill_name)}</div></div><div class="pp-right"><span class="pp-lbl">Challan</span>${esc(c.challan_no)} · ${dmy(c.date)}</div></div>
      <table class="pp-tbl"><tbody><tr><td><b>Process</b></td><td>${pad(c.process_name)}</td><td><b>Quality</b></td><td>${pad(c.quality_name)}</td></tr><tr><td><b>Vehicle</b></td><td>${pad(c.vehicle)}</td><td><b>E-way bill</b></td><td>${pad(c.eway_no)}</td></tr></tbody></table>
      <table class="pp-tbl" style="margin-top:12px"><thead><tr><th>RFD Lot</th><th>Date</th><th>Mill challan no</th><th class="r">Mtr</th><th>Type</th></tr></thead><tbody>${rec || '<tr><td colspan="5">No mill receive yet</td></tr>'}</tbody></table>
      <div class="pp-sum"><span>Sent ${mt(c.sent_mtr)} mtr</span><span>Received ${mt(c.received_mtr)} mtr</span><span>Balance ${mt(c.balance_mtr)} mtr</span><span>Status ${esc(c.status === 'closed' ? 'Closed' : c.receipts ? 'Part' : 'Open')}</span></div>
      <div class="pp-sum">${c.short_bp != null ? `<span>Shortage ${mt(c.short_mtr)} mtr · ${pc(c.short_bp)} (allowed ${pc(c.allowed_shortage_bp)})</span>` : '<span>Shortage: shown after close</span>'}</div>
      <div class="pp-end"><div class="pp-terms">Shortage is counted only on a closed challan.</div><div class="pp-sign"><div class="pp-signline">Authorised signature</div></div></div>`);
  }
  async function openChallan(id) {
    let v; try { v = await YJ.get('rfd/challan/' + id); } catch (e) { return YJ.error(e); }
    const c = v.challan, money = YJ.canMoney(), cost = v.cost, live = (v.debit_notes || []).filter(x => !x.cancelled);
    const recCols = [
      { k: 'lot', l: 'RFD Lot', v: x => x.rfd_lot_no, r: x => `<b>${esc(x.rfd_lot_no)}</b>` },
      { k: 'date', l: 'Date', v: x => x.date, r: x => dmy(x.date) },
      { k: 'mcn', l: 'Mill Challan No', r: x => pad(x.mill_challan_no) },
      { k: 'mtr', l: 'Mtr', n: 1, v: x => x.received_mtr, r: x => mt(x.received_mtr) },
      { k: 'typ', l: 'Type', r: x => x.cancelled ? YJ.status('Cancelled') : YJ.chip(x.mode === 'close' ? 'Close' : 'Part', x.mode === 'close' ? 'rt-grn' : 'rt-ch') },
      { k: 'rl', l: 'Rolls', n: 1, v: x => x.roll_count, r: x => x.roll_count },
      { k: 'ck', l: 'Checking', r: x => x.cancelled ? '—' : x.checked ? YJ.status('Done') : YJ.status('Checking') }
    ];
    const dnCols = [
      { k: 'no', l: 'Debit Note', r: x => `<b>${esc(x.dn_no)}</b>` },
      { k: 'date', l: 'Date', r: x => dmy(x.date) },
      { k: 'mtr', l: 'Mtr', n: 1, r: x => mt(x.mtr) },
      { k: 'tx', l: 'Taxable', n: 1, money: 1, r: x => rs(x.taxable) },
      { k: 'tot', l: 'Total', n: 1, money: 1, r: x => rs(x.total) },
      { k: 'a', l: '', x: false, r: x => `<div class="acts"><button type="button" data-act="dnview" data-id="${esc(x.id)}">View</button>${x.status === 'open' && can(FIN) ? `<button type="button" class="b-red" data-act="dncancel" data-id="${esc(x.id)}">Cancel</button>` : ''}</div>` }
    ];
    const costHtml = money && cost ? `<h3 style="font-size:15px;margin:8px 0 0">Finish cost (Rs per mtr)</h3>
      <div class="fgrid" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="card pad"><small class="note">Grey value</small><div><b>Rs ${rs(cost.grey_value)}</b></div></div>
        <div class="card pad"><small class="note">Mill charges ${cost.billed ? '(booked)' : '(estimate)'}</small><div><b>Rs ${rs(cost.billed ? cost.charges : cost.expected_charges)}</b></div></div>
        <div class="card pad"><small class="note">Debit notes off</small><div><b>Rs ${rs(cost.debit_notes)}</b></div></div>
        <div class="card pad"><small class="note">Good metres</small><div><b>${mt(cost.good_mtr)}</b> mtr</div></div>
      </div>
      <p class="note">Cost per metre ${cost.closed ? '' : '(so far) '}<b>${YJ.rate(cost.billed || cost.closed ? cost.rate : cost.est_rate)}</b>${cost.billed ? '' : ' · the mill bill is not booked yet, so the charge is the challan rate'}</p>
      ${v.lots && v.lots.length ? YJ.table('rfdlots', [
        { k: 'lot', l: 'Weaver Lot', r: x => esc(x.lot_no || '—') }, { k: 'w', l: 'Weaver', r: x => esc(x.weaver_name || '—') },
        { k: 'tp', l: 'TPs', n: 1, r: x => x.tps }, { k: 'm', l: 'Mtr', n: 1, r: x => mt(x.mtr) }, { k: 'r', l: 'Grey Rate / Mtr', n: 1, money: 1, r: x => YJ.rate(x.rate) }
      ], v.lots, { max: '30vh', dense: true }) : ''}` : '';
    const hasLive = live.length > 0;
    const d = YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>${esc(c.challan_no)} · ${esc(c.mill_name)}</h2><p class="note">${esc(c.process_name || '')} · ${esc(c.quality_name || '')} · Sent ${dmy(c.date)} · ${esc(c.vehicle || '')} · E-way ${esc(c.eway_no || 'missing')}</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="fgrid" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="card pad"><small class="note">Sent Mtr</small><div><b>${mt(c.sent_mtr)}</b></div></div>
        <div class="card pad"><small class="note">Received Mtr</small><div><b>${mt(c.received_mtr)}</b></div></div>
        <div class="card pad"><small class="note">Balance at Mill</small><div><b>${mt(c.balance_mtr)}</b></div></div>
        <div class="card pad"><small class="note">Shortage</small><div><b>${c.short_bp != null ? mt(c.short_mtr) + ' mtr · ' + pc(c.short_bp) : 'open'}</b> ${statusChip(c.status)}</div></div>
      </div>
      <p class="note">Allowed shortage ${pc(c.allowed_shortage_bp)}${c.excess_mtr > 0 ? ' · above allowed by ' + mt(c.excess_mtr) + ' mtr' : ''}${c.billed ? ' · mill bill booked' : ''}</p>
      <h3 style="font-size:15px;margin:6px 0 0">Mill receives</h3>
      ${YJ.table('rfdrec', recCols, v.receipts, { max: '30vh', empty: 'No mill receive yet' })}
      ${costHtml}
      ${money && v.debit_notes && v.debit_notes.length ? `<h3 style="font-size:15px;margin:8px 0 0">Debit notes on this challan</h3>${YJ.table('rfddn', dnCols, v.debit_notes, { max: '24vh', empty: 'No debit note' })}` : ''}
      <p class="yjerr" data-err></p>
      <div class="foot acts">
        ${c.status !== 'closed' && v.receipts.length && can(WRITE) ? '<button type="button" class="b-org" data-act="close">Close Challan</button>' : ''}
        ${c.status !== 'closed' && can(WRITE) ? '<button type="button" class="b-ind" data-act="receive">+ Mill Receive</button>' : ''}
        ${c.status === 'closed' && can(FIN) ? '<button type="button" data-act="reopen">Open Challan Again</button>' : ''}
        ${money && c.status === 'closed' && c.excess_mtr > 0 && !hasLive && can(FIN) ? '<button type="button" class="b-pdf" data-act="dn">Debit Note to Mill</button>' : ''}
        <button type="button" data-act="print">Print</button>
        <button type="button" data-act="outward">Outward Challan</button>
        <button type="button" data-close>Close</button>
      </div></div>`, {
      cls: 'big',
      actions: {
        close: () => closeChallanAct(c.id, true),
        receive: () => { YJ.closeDialog(); openReceive({ challan_id: c.id }); },
        reopen: () => reopenAct(c.id, true),
        dn: () => { YJ.closeDialog(); openDn(c.id); },
        print: () => YJ.paper(challanSheet(v), { title: 'Challan ' + c.challan_no }),
        outward: () => { if (YJ.has('mill_challan.view')) YJ.run('mill_challan.view', { id: c.mill_challan_id || c.id }); else YJ.toast('Outward challan view is not ready yet'); },
        dnview: (b, dd, ev) => { const id = b.dataset.id; if (YJ.has('debit_note.view')) YJ.run('debit_note.view', { id }); else YJ.toast('Debit note view is not ready yet'); },
        dncancel: (b, dd) => YJ.busy(b, async () => {
          const reason = await YJ.ask('Cancel this debit note?', { label: 'Reason', required: true }); if (!reason) return;
          await YJ.post('rfd/debit-note/' + b.dataset.id + '/cancel', { reason });
          YJ.closeDialog(); YJ.toast('Debit note cancelled'); YJ.refresh();
        })
      }
    });
    return d;
  }

  /* ---------- Close / Open again a challan ---------- */
  async function closeChallanAct(id, fromDialog) {
    const ok = await YJ.confirm('Close this challan? Metres not received will be counted as shortage. Receives stop until the challan is opened again.', { ok: 'Close Challan', title: 'Close challan' });
    if (!ok) return;
    try {
      const r = await YJ.post('rfd/challan/' + id + '/close', { date: YJ.today() });
      YJ.closeDialog(); YJ.toast(`${r.challan_no} closed · shortage ${mt(r.short_mtr)} mtr · ${pc(r.short_bp)}${r.dn_amount ? ' · make the debit note from the challan' : ''}`); YJ.refresh();
    } catch (e) { YJ.toast(e.message); }
  }
  async function reopenAct(id) {
    const ok = await YJ.confirm('Open this challan again? Receives can be entered again and the shortage is removed until it is closed.', { ok: 'Open Again', title: 'Open challan again' });
    if (!ok) return;
    try { const r = await YJ.post('rfd/challan/' + id + '/reopen', {}); YJ.closeDialog(); YJ.toast(r.challan_no + ' is open again'); YJ.refresh(); }
    catch (e) { YJ.toast(e.message); }
  }

  /* ---------- debit note to the mill for the metres above the allowed shortage ---------- */
  async function openDn(id) {
    let v; try { v = await YJ.get('rfd/challan/' + id); } catch (e) { return YJ.error(e); }
    const c = v.challan, co = YJ.boot.company || {}, mill = YJ.party(c.mill_id) || {};
    const toState = mill.state_code || C.stateOfGstin(mill.gstin) || co.state_code || '24';
    const sugg = c.dn_amount || 0;
    const preview = (dd) => {
      const amt = C.toPaise($('[name=amount]', dd).value), g = C.toBp($('[name=gst_bp]', dd).value);
      if (!Number.isFinite(amt) || !Number.isFinite(g)) return;
      const s = C.gstSplit({ taxable: amt, gstBp: g, fromState: co.state_code || '24', toState });
      $('[data-o="tx"]', dd).textContent = rs(amt); $('[data-o="tot"]', dd).textContent = rs(amt + s.tax);
    };
    YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>Debit Note to Mill</h2><p class="note">${esc(c.challan_no)} · ${esc(c.mill_name)} · shortage ${pc(c.short_bp)} · allowed ${pc(c.allowed_shortage_bp)}</p></div><button type="button" data-close class="xs">Close</button></div>
      <div class="fgrid">
        <label>Date <input type="date" name="date" value="${YJ.today()}" max="${YJ.today()}"></label>
        <label>Amount (Rs) <input name="amount" data-t="money" inputmode="decimal" value="${YJ.inVal(sugg)}"></label>
        <label>GST % <input name="gst_bp" data-t="pct" inputmode="decimal" value="0"></label>
        <label>Remarks <input name="remarks" maxlength="300"></label>
      </div>
      <div class="card pad"><div class="fgrid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <div><small class="note">Metres above allowed</small><div><b>${mt(c.excess_mtr)}</b> mtr</div></div>
        <div><small class="note">Taxable</small><div><b data-o="tx">${rs(sugg)}</b></div></div>
        <div><small class="note">Total with GST</small><div><b data-o="tot">${rs(sugg)}</b></div></div>
      </div></div>
      <p class="note">The amount starts at the suggested shortage figure and can be changed. GST is split CGST + SGST or IGST by the mill's state.</p>
      <p class="yjerr" data-err></p>
      <div class="foot acts"><button type="button" data-close>Cancel</button><button type="button" class="b-ind" data-act="save">Save Debit Note</button></div></div>`, {
      cls: 'sm', onInput: preview,
      actions: { save: (b, dd) => YJ.busy(b, async () => {
        const r = await YJ.post('rfd/challan/' + id + '/debit-note', YJ.formData(dd));
        afterSave('Debit note ' + r.dn_no + ' saved: Rs ' + rs(r.total) + ' (taxable Rs ' + rs(r.taxable) + ')');
      }) }
    });
  }

  /* ---------- the screen ---------- */
  function actionsOf(r) {
    const b = [`<button type="button" data-act="view" data-id="${esc(r.id)}">View</button>`];
    if (r.status !== 'cancelled' && !r.checked && r.check_pending === r.roll_count && can(WRITE)) b.push(`<button type="button" data-act="edit" data-id="${esc(r.id)}">Edit</button>`);
    if (r.status !== 'cancelled' && r.challan_status !== 'closed' && can(WRITE)) b.push(`<button type="button" class="b-org" data-act="close" data-id="${esc(r.challan_id)}">Close Challan</button>`);
    if (r.closing && r.over && !r.dn_no && YJ.canMoney() && can(FIN)) b.push(`<button type="button" class="b-pdf" data-act="dn" data-id="${esc(r.challan_id)}">Debit Note</button>`);
    if (r.status !== 'cancelled') b.push(`<button type="button" data-act="print" data-id="${esc(r.id)}">Print</button>`);
    return `<div class="acts">${b.join('')}</div>`;
  }

  YJ.screen('fabric/rfd', { title: 'RFD Fabric & Processing', async render(el, ctx) {
    const data = await YJ.get('rfd', { from: ctx.period.from, to: ctx.period.to });
    const st = ctx.state; st.q = st.q || ''; st.f = ctx.query.f || st.f || 'all';
    ctx.actions({
      receive: () => openReceive({}),
      view: id => openReceipt(id),
      edit: id => openEdit(id),
      print: id => printReceipt(id),
      close: id => closeChallanAct(id),
      dn: id => openDn(id),
      xls: () => YJ.exportExcel('RFD Fabric and Processing', 'rfd')
    });
    ctx.draw(() => {
      const k = data.kpi, all = data.rows, m = YJ.today().slice(0, 7);
      const cnt = { all: all.length, month: all.filter(r => r.date.slice(0, 7) === m).length, part: all.filter(r => r.status === 'part').length, closed: all.filter(r => r.status === 'closed').length, above: all.filter(r => r.over).length };
      let list = all.filter(r => st.f === 'all' || (st.f === 'month' && r.date.slice(0, 7) === m) || (st.f === 'part' && r.status === 'part') || (st.f === 'closed' && r.status === 'closed') || (st.f === 'above' && r.over));
      list = list.filter(r => YJ.hit(st.q, r.rfd_lot_no, r.challan_no, r.mill_name, r.mill_challan_no, r.quality_name));
      const cols = [
        { k: 'lot', l: 'RFD Lot No', v: r => r.rfd_lot_no, r: r => `<span class="lnk">${esc(r.rfd_lot_no)}</span>` },
        { k: 'date', l: 'Receive Date', v: r => r.date, r: r => dmy(r.date) },
        { k: 'mill', l: 'Mill', v: r => r.mill_name || '', r: r => esc(r.mill_name || '') },
        { k: 'oc', l: 'Outward Challan', v: r => r.challan_no, r: r => esc(r.challan_no) },
        { k: 'mcn', l: 'Mill Challan No', v: r => r.mill_challan_no || '', r: r => pad(r.mill_challan_no) },
        { k: 'q', l: 'Quality', v: r => r.quality_name || '', r: r => esc(r.quality_name || '') },
        { k: 'sent', l: 'Sent Mtr', n: 1, v: r => r.sent_mtr, r: r => mt(r.sent_mtr) },
        { k: 'this', l: 'Received Mtr (this time)', n: 1, v: r => r.received_mtr, r: r => mt(r.received_mtr) },
        { k: 'tot', l: 'Total Received', n: 1, v: r => r.total_mtr, r: r => r.status === 'cancelled' ? '<span class="note">—</span>' : mt(r.total_mtr) },
        { k: 'bal', l: 'Balance at Mill', n: 1, v: r => r.balance_mtr, r: r => r.status === 'cancelled' ? '<span class="note">—</span>' : mt(r.balance_mtr) },
        { k: 'sh', l: 'Shortage %', n: 1, v: r => r.short_bp == null ? -100000 : r.short_bp, r: r => shortCell(r) },
        { k: 'dn', l: 'Debit Note', n: 1, money: 1, v: r => r.dn_amount || 0, r: r => r.dn_no ? esc(r.dn_no) : r.closing && r.over ? `<span class="note">Rs ${rs(r.dn_amount)} suggested</span>` : '<span class="note">—</span>' },
        { k: 'stt', l: 'Status', v: r => r.status, r: r => statusChip(r.status) },
        { k: 'act', l: '', x: false, r: r => rowActs(r) }
      ];
      const kpis = YJ.kpis([
        { l: 'Received this month', v: mt(k.month_mtr) + ' <em>mtr</em>', s: MONTH() + ' mill receives', c: 'c-grn', go: 'fabric/rfd?f=month' },
        { l: 'Pending at Mill', v: mt(k.pending_mill_mtr) + ' <em>mtr</em>', s: k.open_challans + ' open challans', c: 'c-amb', go: 'fabric/mill' },
        { l: 'Avg Shortage %', v: k.avg_short_bp == null ? '—' : pc(k.avg_short_bp), s: 'closed challans only', c: 'c-blu', go: 'fabric/rfd?f=closed' },
        { l: 'Above allowed', v: String(k.above_allowed), s: 'closed challans', c: 'c-red', go: 'fabric/rfd?f=above' },
        { l: 'Checking pending', v: k.checking_rolls + ' <em>rolls</em>', s: 'rolls waiting in Checking', c: 'c-org', go: 'fabric/checking' }
      ], 'yjdash');
      const tool = `<div class="tool card">${YJ.search('q', st.q, 'Search RFD lot, challan, mill, mill challan no')}${YJ.seg('f', [['all', 'All', cnt.all], ['month', 'This month', cnt.month], ['part', 'Part', cnt.part], ['closed', 'Closed', cnt.closed], ['above', 'Above allowed', cnt.above]], st.f)}
        <div class="acts"><button type="button" class="b-pdf" data-act="xls">Export Excel</button>${can(WRITE) ? '<button type="button" class="b-ind" data-act="receive">+ Mill Receive</button>' : ''}</div></div>`;
      el.innerHTML = kpis + tool + `<div class="card">${YJ.table('rfd', cols, list, { onRow: id => openReceipt(id), empty: all.length ? 'No mill receive matches the filter.' : 'No mill receive yet. Use + Mill Receive when processed fabric comes back from the mill.', max: '62vh' })}</div>`
        + `<p class="note" style="margin-top:8px">Each part receipt gets its own lot suffix (-A, -B). Shortage counts only on closed challans and uses one formula everywhere. Rows over the allowed % are red.</p>`;
    });
  } });

  function rowActs(r) { return actionsOf(r); }
})();
