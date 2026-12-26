/* YJ screens: masters-party
   Company Profile (settings/company), Party Master (settings/parties) and the party popup.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc, $, $$ } = YJ, C = YJ.calc;
  const ROLE = [['customer', 'Customer'], ['weaver', 'Weaver'], ['mill', 'Mill'], ['jobber', 'Jobber'], ['broker', 'Broker'], ['transport', 'Transport'], ['supplier', 'Supplier']];
  const roleTxt = rs => ROLE.filter(x => (rs || []).includes(x[0])).map(x => x[1]).join(', ');
  const EDIT = () => ['owner', 'accountant'].includes(YJ.role());        // the server refuses the rest anyway
  const stateOpts = sel => Object.entries(C.STATES).map(([k, v]) => `<option value="${esc(k)}" ${k === sel ? 'selected' : ''}>${esc(v)} (${esc(k)})</option>`).join('');
  const bpIn = v => v == null ? '' : C.plain2(v);                        // basis points -> "1.50" for an input

  /* ================= Company Profile ================= */
  YJ.screen('settings/company', { title: 'Company Profile', async render(el, ctx) {
    const d = await YJ.get('company'), co = d.company || {}, ro = EDIT() ? '' : 'readonly';
    const f = (name, label, val, cls) => YJ.field(label, `<input name="${name}" value="${esc(val == null ? '' : val)}" ${ro}>`, cls);
    const banks = (d.banks || []).map(b => `<tr><td>${esc(b.bank_name)}${b.on_invoice ? ' ' + YJ.chip('On invoice', 'rt-grn') : ''}</td><td>${esc(b.ac_no || '—')}</td><td>${esc(b.ifsc || '—')}</td><td>${esc(b.branch || '')}</td></tr>`).join('');
    const terms = (d.terms || []).map(t => `<li><b>${esc(t.doc_type)}</b></li>`).join('');
    ctx.draw(() => {
      el.innerHTML = YJ.pageHead('Company Profile', 'Printed on every challan, invoice, ledger and reminder. The GSTIN decides the state and PAN; both are checked when you save.')
        + `<form class="card pad" id="coForm" style="max-width:1040px">
          <div class="sec">Company</div>
          <div class="fgrid">
            ${f('name', 'Company name', co.name, 'w2')}
            ${f('code', 'Company code', co.code)}
            ${f('phone', 'Phone', co.phone)}
            ${f('address', 'Address', co.address, 'w2')}
            ${f('city', 'City', co.city)}
            ${f('pin', 'PIN', co.pin)}
            ${f('email', 'Email', co.email)}
            ${f('jurisdiction', 'Jurisdiction (court)', co.jurisdiction)}
          </div>
          <div class="sec">Tax and portals</div>
          <div class="fgrid">
            ${f('gstin', 'GSTIN', co.gstin)}
            ${f('pan', 'PAN', co.pan)}
            ${f('tan', 'TAN (for TDS)', co.tan)}
            ${f('udyam_no', 'Udyam no (MSME)', co.udyam_no)}
            ${f('einvoice_user', 'e-Invoice portal user name', d.settings && d.settings.einvoice_user)}
            ${f('eway_user', 'e-Way bill portal user name', d.settings && d.settings.eway_user)}
          </div>
          <p class="note">Portal passwords are not stored here. The state is <b>${esc(co.state || 'Gujarat')}</b> (code ${esc(co.state_code || '24')}).</p>
          <div class="sec">Terms printed on papers</div>
          <div class="fgrid">
            <label class="w2">Invoice and sale terms <textarea name="invoice_terms" rows="5" ${ro}>${esc(co.invoice_terms || '')}</textarea></label>
          </div>
          <input type="hidden" name="state_code" value="${esc(co.state_code || '24')}">
          <p class="yjerr" data-err></p>
          <div class="foot acts" style="justify-content:flex-end">${EDIT() ? '<button class="b-ind" id="coSave" type="button">Save Company Profile</button>' : ''}</div>
        </form>
        <div class="card pad" style="max-width:1040px;margin-top:14px">
          <div class="head2"><div><h3 style="font-size:15px;margin:0">Bank accounts</h3><p class="note">Add or change bank accounts in Settings &gt; Other Masters.</p></div></div>
          <div class="scroll yjtbl"><table><thead><tr><th>Bank</th><th>A/c no</th><th>IFSC</th><th>Branch</th></tr></thead><tbody>${banks || '<tr><td colspan="4" class="c note">No bank account yet</td></tr>'}</tbody></table></div>
        </div>`;
      const save = $('#coSave', el);
      if (save) save.onclick = () => YJ.busy(save, async () => {
        const body = YJ.formData($('#coForm', el));
        try {
          await YJ.put('company', body);
          YJ.toast('Company profile saved');
          await YJ.reboot();
        } catch (e) { $('[data-err]', el).textContent = e.message; YJ.error(e); }
      });
    });
  } });

  /* ================= Party Master ================= */
  const ROLE_TABS = [['all', 'All'], ['customer', 'Customers'], ['weaver', 'Weavers'], ['mill', 'Mills'], ['jobber', 'Jobbers'], ['broker', 'Brokers'], ['transport', 'Transport'], ['supplier', 'Supplier']];

  YJ.screen('settings/parties', { title: 'Party Master', async render(el, ctx) {
    const st = ctx.state; st.role = st.role || 'all'; st.q = st.q || ''; st.inactive = !!st.inactive;
    const d = await YJ.get('parties');
    const rows = d.rows || [], k = d.kpi || {};
    ctx.actions({
      inact: () => { st.inactive = !st.inactive; ctx.draw(paint); },
      new: () => openParty(null, { role: st.role !== 'all' ? st.role : '', onSaved: () => ctx.reload() }),
      edit: id => openParty(id, { onSaved: () => ctx.reload() }),
      ledger: id => YJ.run('party.ledger', { party_id: id }),
      wa: id => YJ.run('ledger.whatsapp', { party_id: id }),
      toggle: async (id, btn) => { const p = rows.find(x => x.id === id); if (!p) return; try { await YJ.post('parties/' + id + '/active', { active: p.active ? 0 : 1 }); YJ.toast(p.active ? 'Party deactivated' : 'Party activated'); ctx.reload(); } catch (e) { YJ.error(e); } },
      xls: async () => { try { const x = await YJ.get('parties/export'); await YJ.exportExcel('Party Master', x.head, x.body); } catch (e) { YJ.error(e); } },
      imp: () => importParties(() => ctx.reload())
    });
    const paint = () => {
      const list = rows.filter(r => (st.role === 'all' || r.roles.includes(st.role)) && (st.inactive || r.active)
        && YJ.hit(st.q, r.name, r.gstin, r.city, r.phone, r.broker_name, roleTxt(r.roles)));
      const cols = [
        { k: 'name', l: 'Name', v: r => r.name.toLowerCase(), r: r => `<span class="lnk">${esc(r.name)}</span>${r.active ? '' : ' ' + YJ.chip('Inactive', 'rt-mut')}`, x: r => r.name },
        { k: 'roles', l: 'Role(s)', v: r => roleTxt(r.roles), r: r => esc(roleTxt(r.roles)) },
        { k: 'gstin', l: 'GSTIN', v: r => r.gstin || '', r: r => r.gstin ? esc(r.gstin) : '<span class="note">missing</span>', x: r => r.gstin || '' },
        { k: 'city', l: 'City / State', v: r => r.city || '', r: r => esc([r.city, r.state].filter(Boolean).join(' / ')), x: r => [r.city, r.state].filter(Boolean).join(' / ') },
        { k: 'phone', l: 'Phone', r: r => esc(r.phone || '') },
        { k: 'dhara', l: 'Dhara days', n: 1, v: r => r.credit_days || 0, r: r => r.credit_days ? String(r.credit_days) : '—' },
        { k: 'limit', l: 'Credit Limit (Rs)', n: 1, money: 1, v: r => r.credit_limit || 0, r: r => r.credit_limit ? YJ.rs(r.credit_limit) : '—' },
        { k: 'broker', l: 'Default Broker', v: r => r.broker_name || '', r: r => esc(r.broker_name || '—') },
        { k: 'msme', l: 'MSME', c: 1, v: r => r.msme ? 1 : 0, r: r => r.msme ? YJ.chip('MSME' + (r.msme_agreement ? '' : ' (15 days)'), 'rt-ch') : '' },
        { k: 'bal', l: 'Balance (Rs)', n: 1, money: 1, v: r => r.balance, r: r => r.balance ? YJ.drcr(r.balance) : '0.00' },
        { k: 'a', l: '', x: false, r: r => `<div class="acts">${EDIT() ? `<button data-act="edit" data-id="${esc(r.id)}">Edit</button>` : ''}<button data-act="ledger" data-id="${esc(r.id)}">Ledger</button>
          <button data-act="wa" data-id="${esc(r.id)}">WhatsApp ledger</button>${EDIT() ? `<button data-act="toggle" data-id="${esc(r.id)}">${r.active ? 'Deactivate' : 'Activate'}</button>` : ''}</div>` }
      ];
      // the tab counts are the rows the table shows (inactive parties only when Show inactive is on)
      const shown = rows.filter(r => st.inactive || r.active);
      const count = t => t === 'all' ? shown.length : shown.filter(r => r.roles.includes(t)).length;
      el.innerHTML = YJ.kpis([
        { l: 'Total Parties', v: String(k.total || 0), s: (k.inactive || 0) + ' inactive', c: 'c-ind' },
        { l: 'Weavers', v: String(k.weavers || 0), s: 'grey lots', c: 'c-blu', go: 'fabric/grey' },
        { l: 'Mills / Jobbers', v: String((k.mills || 0) + (k.jobbers || 0)), s: (k.mills || 0) + ' mills · ' + (k.jobbers || 0) + ' jobbers', c: 'c-amb' },
        { l: 'Customers', v: String(k.customers || 0), s: 'sales', c: 'c-grn', go: 'sales/invoices' },
        { l: 'Brokers', v: String(k.brokers || 0), s: 'commission', c: 'c-org' },
        { l: 'GSTIN missing', v: String(k.gstin_missing || 0), s: 'add before the bill', c: k.gstin_missing ? 'c-red' : 'c-grn' }
      ]) + `<div class="tool card ptool">${YJ.search('q', st.q, 'Search name, GSTIN, city, phone')}
          ${YJ.seg('role', ROLE_TABS.map(([v, l]) => [v, l, count(v)]), st.role)}
          <div class="acts"><button class="chip ${st.inactive ? 'on' : ''}" data-act="inact">${st.inactive ? 'Showing inactive' : 'Show inactive'}</button><button data-act="xls">Export Excel</button>${EDIT() ? '<button data-act="imp">Import from Excel</button><button class="b-ind" data-act="new">+ New Party</button>' : ''}</div></div>`
        + YJ.table('parties', cols, list, { onRow: id => openParty(id, { onSaved: () => ctx.reload() }), empty: 'No parties match. Clear the search or pick another role.', max: '66vh' });
    };
    ctx.draw(paint);
  } });

  /* ================= party popup (new / edit) ================= */
  // openParty(id, { role, onSaved }) : id = null for a new party. role = the role the new party starts with.
  async function openParty(id, o) {
    o = o || {};
    let g = null;
    try { g = id ? await YJ.get('parties/' + id) : null; } catch (e) { YJ.error(e); return; }
    const p = g ? g.party : null, rates = g ? g.rates : [], opens = g ? g.openings : [], money = YJ.canMoney(), ro = EDIT() ? '' : 'readonly disabled';
    const has = r => p ? p.roles.includes(r) : o.role === r;
    // a switched-off broker / transport / process that this party already has stays in its box (shown as switched off), so a save keeps it
    const offSet = (list, cur) => list.filter(x => x.active || x.id === cur);
    const offLabel = x => x.name + (x.active ? '' : ' (switched off)');
    const procs = (YJ.boot.processes || []).filter(x => x.active);
    const procAll = YJ.boot.processes || [];
    const brokers = (YJ.boot.parties || []).filter(x => x.is_broker && (!p || x.id !== p.id));
    const transports = (YJ.boot.parties || []).filter(x => x.is_transport && (!p || x.id !== p.id));
    const v = k => p && p[k] != null ? esc(p[k]) : '';
    const rateRow = r => `<tr><td><select name="process_id" ${ro}>${YJ.opts(procAll.filter(x => x.active || (r && x.id === r.process_id)), r ? r.process_id : '', x => x.name + ' (' + (x.for_type === 'job' ? 'Job' : 'Mill') + ')' + (x.active ? '' : ' (switched off)'), 'Choose process')}</select></td>
        <td><input name="rate" data-t="money" value="${r ? YJ.inVal(r.rate) : ''}" ${money ? '' : 'hidden'} ${ro}></td>
        <td><select name="basis" ${ro}><option value="grey" ${!r || r.basis === 'grey' ? 'selected' : ''}>Grey (sent)</option><option value="finish" ${r && r.basis === 'finish' ? 'selected' : ''}>Finish (received)</option></select></td>
        <td>${EDIT() ? '<button type="button" data-act="delrow">Remove</button>' : ''}</td></tr>`;
    const openRow = b => `<tr ${b ? `data-id="${esc(b.id)}"` : ''}><td><input name="bill_no" value="${b ? esc(b.bill_no) : ''}" ${ro}></td>
        <td><input type="date" name="date" value="${b ? esc(b.date) : ''}" ${ro}></td>
        <td><input name="amount" data-t="money" value="${b ? YJ.inVal(b.amount) : ''}" ${ro}></td>
        <td><select name="side" ${ro}><option value="R" ${!b || b.side === 'R' ? 'selected' : ''}>Dr (they owe us)</option><option value="P" ${b && b.side === 'P' ? 'selected' : ''}>Cr (we owe)</option></select></td>
        <td><input type="date" name="due_date" value="${b ? esc(b.due_date) : ''}" ${ro}></td>
        <td>${b && b.paid ? YJ.chip('Adjusted ' + YJ.rs(b.paid), 'rt-ch') : (EDIT() ? '<button type="button" data-act="delrow">Remove</button>' : '')}</td></tr>`;
    const roleBoxes = ROLE.map(([k, l]) => `<label class="chk"><span><input type="checkbox" data-yjrole="${k}" ${has(k) ? 'checked' : ''} ${ro}> ${l}</span></label>`).join('');
    const dlg = YJ.dialog(`<div class="dlg">
      <div class="head2"><div><h2>${p ? 'Edit party: ' + esc(p.name) : '+ New Party'}</h2><p class="note">One master for every role. A party can have two or more roles. GSTIN gives the state and PAN.</p></div><button data-close class="xs">Close</button></div>
      <div class="yjgrid">
        <div class="yjleft">
          <div class="sec">Identity</div>
          <div class="fgrid">
            <label class="w2">Name <input name="name" value="${v('name')}" required ${ro}></label>
            <div class="w2"><div class="note" style="margin-bottom:4px">Role (one or more)</div><div class="fgrid" style="grid-template-columns:repeat(4,minmax(0,1fr));gap:4px 10px">${roleBoxes}</div></div>
            <label>GSTIN <input name="gstin" value="${v('gstin')}" placeholder="15 characters" ${ro}></label>
            <label>PAN <input name="pan" value="${v('pan')}" ${ro}></label>
            <label class="w2">Address <input name="address" value="${v('address')}" ${ro}></label>
            <label>City <input name="city" value="${v('city')}" ${ro}></label>
            <label>PIN <input name="pin" value="${v('pin')}" ${ro}></label>
            <label>State (from GSTIN) <select name="state_code" ${ro}>${stateOpts(p ? p.state_code : (YJ.boot.company || {}).state_code || '24')}</select></label>
            <label>Phone <input name="phone" value="${v('phone')}" ${ro}></label>
            <label>Email <input name="email" value="${v('email')}" ${ro}></label>
            <label>Contact person <input name="contact" value="${v('contact')}" ${ro}></label>
            <label class="chk"><span><input type="checkbox" name="active" ${!p || p.active ? 'checked' : ''} ${ro}> Active</span></label>
          </div>
          <div class="sec">Credit (dhara, interest, limit, broker)</div>
          <div class="fgrid">
            <label>Dhara days <input name="credit_days" data-t="int" value="${p ? p.credit_days : 0}" ${ro}></label>
            <label class="chk"><span><input type="checkbox" name="interest_on" ${p && p.interest_on ? 'checked' : ''} ${ro}> Interest applies</span></label>
            <label>Interest % per month <input name="interest_bp" data-t="pct" value="${bpIn(p ? p.interest_bp : 0)}" ${ro}></label>
            <label>Credit limit (Rs) <input name="credit_limit" data-t="money" value="${p && money ? YJ.inVal(p.credit_limit) : ''}" placeholder="0 = no limit" ${ro}></label>
            <label>Default broker <select name="broker_id" ${ro}>${YJ.opts(offSet(brokers, p ? p.broker_id : ''), p ? p.broker_id : '', offLabel, 'None')}</select></label>
            <label>Brokerage % <input name="brokerage_bp" data-t="pct" value="${bpIn(p ? p.brokerage_bp : 0)}" ${ro}></label>
            <label>Default transport <select name="transporter_id" ${ro}>${YJ.opts(offSet(transports, p ? p.transporter_id : ''), p ? p.transporter_id : '', offLabel, 'None')}</select></label>
          </div>
          <div class="sec">Tax and MSME</div>
          <div class="fgrid">
            <label class="chk"><span><input type="checkbox" name="msme" ${p && p.msme ? 'checked' : ''} ${ro}> MSME (Udyam)</span></label>
            <label>Udyam no <input name="udyam_no" value="${v('udyam_no')}" placeholder="UDYAM-GJ-00-0000000" ${ro}></label>
            <label class="chk"><span><input type="checkbox" name="msme_agreement" ${!p || p.msme_agreement ? 'checked' : ''} ${ro}> Written agreement (45 days; off = 15 days)</span></label>
            <label>TDS section <input name="tds_section" value="${v('tds_section')}" placeholder="194C" ${ro}></label>
            <label>TDS type <select name="tds_kind" ${ro}><option value="">From PAN</option><option value="individual" ${p && p.tds_kind === 'individual' ? 'selected' : ''}>Individual / HUF</option><option value="other" ${p && p.tds_kind === 'other' ? 'selected' : ''}>Company / firm</option></select></label>
            <label>Allowed shortage % <input name="allowed_shortage_bp" data-t="pct" value="${p && p.allowed_shortage_bp != null ? bpIn(p.allowed_shortage_bp) : ''}" placeholder="Mill / jobber; blank = setting" ${ro}></label>
          </div>
          <div class="sec">Bank and notes</div>
          <div class="fgrid">
            <label>Bank name <input name="bank_name" value="${v('bank_name')}" ${ro}></label>
            <label>A/c no <input name="bank_ac" value="${v('bank_ac')}" ${ro}></label>
            <label>IFSC <input name="bank_ifsc" value="${v('bank_ifsc')}" ${ro}></label>
            <label class="w2">Notes <input name="notes" value="${v('notes')}" ${ro}></label>
          </div>
        </div>
        <div class="yjright">
          <div class="sec">Process rates (mill / jobber, per metre)</div>
          <div class="scroll yjtbl" style="max-height:30vh"><table class="yjgridtbl"><thead><tr><th>Process</th><th class="n">Rate (Rs / mtr)</th><th>Basis</th><th></th></tr></thead>
            <tbody id="pRates" data-rows>${rates.map(rateRow).join('')}</tbody></table></div>
          ${EDIT() ? '<div class="acts"><button type="button" data-act="addrate">+ Process rate</button></div>' : ''}
          <div class="sec">Bill-wise opening balance</div>
          <p class="note">Each bill is posted to the ledger on save (Dr Debtors or Cr Creditors against Suspense). Due date = bill date + dhara days when left blank.</p>
          <div class="scroll yjtbl" style="max-height:34vh"><table class="yjgridtbl"><thead><tr><th>Bill no</th><th>Bill date</th><th class="n">Amount (Rs)</th><th>Dr / Cr</th><th>Due date</th><th></th></tr></thead>
            <tbody id="pOpen" data-rows>${opens.map(openRow).join('')}</tbody></table></div>
          ${EDIT() ? '<div class="acts"><button type="button" data-act="addopen">+ Opening bill</button></div>' : ''}
          ${p && p.used ? '<p class="note">This party has entries. It cannot be deleted, only deactivated.</p>' : ''}
        </div>
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot acts"><button data-close>${EDIT() ? 'Cancel' : 'Close'}</button>${EDIT() ? '<button class="b-ind" data-act="save">Save Party</button>' : ''}</div>
    </div>`, {
      cls: 'big',
      actions: {
        addrate: () => $('#pRates', dlg).insertAdjacentHTML('beforeend', rateRow(null)),
        addopen: () => $('#pOpen', dlg).insertAdjacentHTML('beforeend', openRow(null)),
        delrow: (btn) => btn.closest('tr').remove(),
        save: (btn) => YJ.busy(btn, async () => {
          const body = YJ.formData(dlg);
          body.roles = $$('[data-yjrole]:checked', dlg).map(x => x.dataset.yjrole);
          body.rates = body.roles.some(r => r === 'mill' || r === 'jobber') ? YJ.rowsData($('#pRates', dlg)) : undefined;
          body.openings = YJ.rowsData($('#pOpen', dlg));
          if (p) body.updated_at = p.updated_at;
          const j = p ? await YJ.put('parties/' + p.id, body) : await YJ.post('parties', body);
          YJ.closeDialog();
          YJ.toast(p ? 'Party saved' : 'Party added: ' + body.name);
          await YJ.reboot();
          if (o.onSaved) o.onSaved(j);
        })
      }
    });
    return dlg;
  }
  YJ.action('party.new', args => openParty(null, { role: (args && args.role) || '' }));
  YJ.action('party.edit', args => openParty(args.id, {}));

  /* ================= Excel import: check first, then save ================= */
  function importParties(done) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.xlsx,.xls,.csv';
    inp.onchange = async () => {
      const file = inp.files && inp.files[0]; if (!file) return;
      try {
        await YJ.lib('xlsx');
        const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
        const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
        if (!rows.length) { YJ.toast('The file has no rows'); return; }
        const check = await YJ.post('parties/import', { rows, dry: 1 });
        const errs = check.errors.map(e => `<tr><td class="c">${e.row}</td><td>${esc(e.name)}</td><td>${esc(e.message)}</td></tr>`).join('');
        const dlg = YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>Import parties from Excel</h2>
          <p class="note">${check.total} rows read. Nothing is saved yet.</p></div><button data-close class="xs">Close</button></div>
          <div class="kpis yjrep n3">
            <div class="kpi card c-grn"><small>New parties</small><b>${check.added}</b><span>will be added</span></div>
            <div class="kpi card c-blu"><small>Updated</small><b>${check.updated}</b><span>existing parties</span></div>
            <div class="kpi card c-amb"><small>Opening bills</small><b>${check.openings}</b><span>posted to the ledger</span></div></div>
          ${check.errors.length ? `<p class="yjerr" style="display:block">${check.errors.length} line(s) will be skipped. Fix them in the file and import again; the other lines are fine.</p>
          <div class="scroll yjtbl" style="max-height:30vh"><table><thead><tr><th class="c">Row</th><th>Name</th><th>Problem</th></tr></thead><tbody>${errs}</tbody></table></div>` : '<p class="note">No problems found.</p>'}
          <div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="go" ${check.added + check.updated ? '' : 'disabled'}>Save import</button></div></div>`,
        { cls: 'sm', actions: { go: (b) => YJ.busy(b, async () => {
          const j = await YJ.post('parties/import', { rows });
          YJ.closeDialog(); YJ.toast(`Imported: ${j.added} new, ${j.updated} updated, ${j.openings} opening bills`);
          await YJ.reboot(); if (done) done();
        }) } });
        return dlg;
      } catch (e) { YJ.error(e); }
    };
    inp.click();
  }
})();
