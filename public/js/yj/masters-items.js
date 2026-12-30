/* YJ screens: masters-items
   Item Masters (settings/items), Ledger & Groups (settings/ledgers), Other Masters (settings/masters).
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. Never edit shell.js, ui.js or another area's file. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ;
  let CTX = null, D = {};
  const write = () => YJ.canWrite(), owner = () => YJ.isOwner();
  const pctIn = bp => bp == null || bp === '' ? '' : (Number(bp) / 100).toFixed(2);
  const dcr = p => p == null ? '' : p === 0 ? '0.00' : YJ.rs(Math.abs(p)) + (p > 0 ? ' Dr' : ' Cr');
  const yn = v => v ? 'Yes' : 'No';
  const NATURE = { asset: 'Asset', liability: 'Liability', income: 'Income', expense: 'Expense' };
  const TERM_DOCS = [['invoice', 'Tax invoice'], ['sale_challan', 'Sale challan'], ['mill_challan', 'Mill challan'], ['job_challan', 'Job challan']];
  const DEF_UNITS = ['MTR', 'YARD', 'KG', 'PCS'];
  const GRADES = ['Fresh', 'Second', 'Damage', 'Cut-piece'];
  const reload = async reboot => { if (reboot) await YJ.reboot(); CTX.reload(); };
  const q = () => (CTX.state.q || '');
  const statusCol = r => YJ.status(r.active ? 'Active' : 'Inactive');
  // row buttons of a master: Edit, Activate / Deactivate (only for writers)
  const acts = (id, on, extra) => `<div class="acts">${write() ? `<button data-act="edit" data-id="${esc(id)}">Edit</button><button data-act="toggle" data-id="${esc(id)}" data-on="${on ? 0 : 1}">${on ? 'Deactivate' : 'Activate'}</button>` : ''}${extra || ''}</div>`;
  const toolbar = (newLabel, opt) => `<div class="tool card">${YJ.search('q', q(), opt || 'Search')}<div class="acts"><button data-act="xls">Excel</button>${newLabel && write() ? `<button class="b-ind" data-act="new">${esc(newLabel)}</button>` : ''}</div></div>`;
  const note = t => `<p class="note" style="margin:6px 2px">${esc(t)}</p>`;

  /* ---------- popup forms ---------- */
  // form({ title, sub, body (fields HTML), save(data, dialog), done, reboot, cls })
  function form(o) {
    YJ.dialog(`<div class="dlg"><div class="head2"><div><h2>${esc(o.title)}</h2>${o.sub ? `<p class="note">${esc(o.sub)}</p>` : ''}</div><button data-close class="xs">Close</button></div>
      <div class="fgrid">${o.body}</div><p class="yjerr" data-err></p>
      <div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save</button></div></div>`,
      { cls: o.cls || '', actions: { save: (b, dd) => YJ.busy(b, async () => {
        const data = YJ.formData(dd);
        await o.save(data, dd);
        dd.close(); YJ.toast(o.done || 'Saved'); await reload(o.reboot);
      }) } });
  }
  const txt = (n, label, v, o = {}) => YJ.field(label, `<input name="${n}" value="${esc(v == null ? '' : v)}"${o.req ? ' required' : ''}${o.ro ? ' readonly class="auto"' : ''}${o.ph ? ` placeholder="${esc(o.ph)}"` : ''}>`, o.cls);
  const money = (n, label, paise, o = {}) => YJ.field(label, `<input name="${n}" data-t="money" inputmode="decimal" value="${YJ.inVal(paise)}" placeholder="0.00">`, o.cls);
  const pct = (n, label, bp, o = {}) => YJ.field(label, `<input name="${n}" data-t="pct" inputmode="decimal" value="${pctIn(bp)}"${o.ph ? ` placeholder="${esc(o.ph)}"` : ''}>`, o.cls);
  const int = (n, label, v, o = {}) => YJ.field(label, `<input name="${n}" data-t="int" inputmode="numeric" value="${esc(v == null ? '' : v)}">`, o.cls);
  const date = (n, label, v, o = {}) => YJ.field(label, `<input name="${n}" type="date" value="${esc(v || '')}">`, o.cls);
  const sel = (n, label, opts, o = {}) => YJ.field(label, `<select name="${n}"${o.dis ? ' disabled' : ''}>${opts}</select>`, o.cls);
  const chk = (n, label, on) => `<label class="chk"><span><input type="checkbox" name="${n}" value="1"${on ? ' checked' : ''}> ${esc(label)}</span></label>`;

  /* ---------- Item Masters ---------- */
  const unitList = () => (D.units && D.units.length ? D.units : DEF_UNITS);
  const hsnOpts = cur => YJ.opts(D.hsn, cur, h => `${h.hsn} · ${h.gst_bp / 100}%`, '—');
  function qualityForm(old) {
    const units = unitList().map(u => ({ id: u, name: u }));
    form({ title: old ? 'Edit Quality' : '+ New Quality', sub: 'GST % comes from the HSN list when it is left empty.', reboot: true, done: old ? 'Quality saved' : 'Quality added',
      body: txt('name', 'Name', old && old.name, { req: 1 }) + txt('width', 'Width', old && old.width, { ph: '44"' })
        + YJ.field('HSN', `<select name="hsn"><option value="">—</option>${D.hsn.map(h => `<option value="${esc(h.hsn)}"${old && old.hsn === h.hsn ? ' selected' : ''}>${esc(h.hsn)} · ${esc(h.description || '')}</option>`).join('')}</select>`)
        + pct('gst_bp', 'GST %', old ? old.gst_bp : null, { ph: 'from HSN' })
        + YJ.field('Unit', `<select name="unit">${YJ.opts(units, old ? old.unit : 'MTR')}</select>`),
      save: (d) => YJ.api(old ? 'PUT' : 'POST', 'qualities' + (old ? '/' + old.id : ''), { name: d.name, width: d.width, hsn: d.hsn, gst_bp: d.gst_bp, unit: d.unit }) });
  }
  function colourForm(old) {
    form({ title: old ? 'Edit Colour' : '+ New Colour', reboot: true, done: old ? 'Colour saved' : 'Colour added', body: txt('name', 'Colour name / shade', old && old.name, { req: 1 }),
      save: d => YJ.api(old ? 'PUT' : 'POST', 'colours' + (old ? '/' + old.id : ''), { name: d.name }) });
  }
  function designForm(old) {
    form({ title: old ? 'Edit Design' : '+ New Design', reboot: true, done: old ? 'Design saved' : 'Design added',
      body: txt('design_no', 'Design no', old && old.design_no, { req: 1 }) + txt('name', 'Design name', old && old.name)
        + YJ.field('Design photo (optional)', `<input type="file" accept="image/*" data-photo>`) + `<input type="hidden" name="photo_file" value="${esc(old && old.photo_file || '')}">`,
      save: async (d, dd) => {
        const f = dd.querySelector('[data-photo]').files[0];
        if (f) d.photo_file = await YJ.upload(f, { ref_type: 'design', ref_id: old ? old.id : '' });
        else if (old && !d.photo_file) d.photo_file = null;
        return YJ.api(old ? 'PUT' : 'POST', 'designs' + (old ? '/' + old.id : ''), { design_no: d.design_no, name: d.name, photo_file: d.photo_file || null });
      } });
  }
  function processForm(old) {
    form({ title: old ? 'Edit Process Type' : '+ New Process Type', sub: 'Name, for mill or job, default rate per metre.', reboot: true, done: old ? 'Process saved' : 'Process added',
      body: txt('name', 'Process name', old && old.name, { req: 1, ph: 'RFD / Dyeing / Printing' })
        + sel('for_type', 'For', YJ.opts([{ id: 'mill', name: 'Mill' }, { id: 'job', name: 'Job' }], old ? old.for_type : 'mill'))
        + (YJ.canMoney() ? money('rate', 'Default rate per mtr (Rs)', old ? old.rate : 0) : '')
        + YJ.field('HSN', `<select name="hsn"><option value="">—</option>${D.hsn.map(h => `<option value="${esc(h.hsn)}"${old && old.hsn === h.hsn ? ' selected' : ''}>${esc(h.hsn)} · ${esc(h.description || '')}</option>`).join('')}</select>`)
        + pct('gst_bp', 'GST %', old ? old.gst_bp : null, { ph: 'from HSN' }),
      save: d => { const b = { name: d.name, for_type: d.for_type, hsn: d.hsn, gst_bp: d.gst_bp }; if (YJ.canMoney()) b.rate = d.rate == null ? 0 : d.rate;
        return YJ.api(old ? 'PUT' : 'POST', 'processes' + (old ? '/' + old.id : ''), b); } });
  }
  function hsnForm(old) {
    form({ title: old ? 'Edit HSN ' + old.hsn : '+ New HSN', sub: 'GST % of this HSN goes to every quality and process that uses it, unless you untick the box.', reboot: true, done: old ? 'HSN saved' : 'HSN added',
      body: (old ? txt('hsn', 'HSN', old.hsn, { ro: 1 }) : txt('hsn', 'HSN code (4, 6 or 8 digits)', '', { req: 1 }))
        + txt('description', 'Description', old && old.description, { ph: 'Woven fabrics of cotton' })
        + pct('gst_bp', 'GST %', old ? old.gst_bp : 500)
        + date('from_date', 'From date', old ? old.from_date : YJ.today())
        + (old ? chk('apply', 'Apply this GST % to the qualities and processes of this HSN', 1) : ''),
      save: d => old ? YJ.api('PUT', 'hsn/' + old.hsn, { description: d.description, gst_bp: d.gst_bp, from_date: d.from_date, apply: d.apply ? 1 : 0 })
        : YJ.api('POST', 'hsn', { hsn: d.hsn, description: d.description, gst_bp: d.gst_bp, from_date: d.from_date }) });
  }
  async function unitsSave(btn) {
    const el = CTX.el.querySelector('[data-units]'); if (!el) return;
    const list = el.value.split(',').map(s => s.trim()).filter(Boolean);
    await YJ.busy(btn, async () => { await YJ.api('PUT', 'qualities/units', { units: list }); YJ.toast('Units saved'); await reload(true); });
  }
  // one table per tab
  const ITEM_TABS = {
    quality: { label: 'Quality', table: 'im-q', rows: () => D.qualities, search: r => [r.name, r.width, r.hsn, r.unit],
      cols: [
        { k: 'name', l: 'Name', v: r => r.name, r: r => esc(r.name) },
        { k: 'width', l: 'Width', v: r => r.width || '', r: r => esc(r.width || '—') },
        { k: 'hsn', l: 'HSN', v: r => r.hsn || '', r: r => esc(r.hsn || '—') },
        { k: 'gst', l: 'GST %', n: 1, v: r => r.gst_bp, r: r => YJ.pct(r.gst_bp) },
        { k: 'unit', l: 'Unit', v: r => r.unit, r: r => esc(r.unit) },
        { k: 'st', l: 'Status', v: r => r.active, r: statusCol },
        { k: 'a', l: '', x: false, r: r => acts(r.id, r.active) }],
      add: () => qualityForm(null), edit: id => qualityForm(D.qualities.find(x => x.id === id)),
      toggle: 'qualities' },
    colour: { label: 'Colour', table: 'im-col', rows: () => D.colours, search: r => [r.name],
      cols: [
        { k: 'name', l: 'Colour name / shade', v: r => r.name, r: r => esc(r.name) },
        { k: 'st', l: 'Status', v: r => r.active, r: statusCol },
        { k: 'a', l: '', x: false, r: r => acts(r.id, r.active) }],
      add: () => colourForm(null), edit: id => colourForm(D.colours.find(x => x.id === id)), toggle: 'colours' },
    design: { label: 'Design', table: 'im-des', rows: () => D.designs, search: r => [r.design_no, r.name],
      cols: [
        { k: 'no', l: 'Design no', v: r => r.design_no, r: r => esc(r.design_no) },
        { k: 'name', l: 'Name', v: r => r.name || '', r: r => esc(r.name || '—') },
        { k: 'photo', l: 'Photo', x: false, r: r => r.photo_file ? `<a class="lnk" href="${esc(YJ.fileUrl(r.photo_file))}" target="_blank" rel="noopener">View</a>` : '—' },
        { k: 'st', l: 'Status', v: r => r.active, r: statusCol },
        { k: 'a', l: '', x: false, r: r => acts(r.id, r.active) }],
      add: () => designForm(null), edit: id => designForm(D.designs.find(x => x.id === id)), toggle: 'designs' },
    process: { label: 'Process Type', table: 'im-pr', rows: () => D.processes, search: r => [r.name],
      cols: [
        { k: 'name', l: 'Name', v: r => r.name, r: r => esc(r.name) },
        { k: 'for', l: 'For', v: r => r.for_type, r: r => r.for_type === 'job' ? 'Job' : 'Mill' },
        { k: 'rate', l: 'Default rate per mtr', n: 1, money: 1, v: r => r.rate || 0, r: r => YJ.rate(r.rate) },
        { k: 'hsn', l: 'HSN', v: r => r.hsn || '', r: r => esc(r.hsn || '—') },
        { k: 'gst', l: 'GST %', n: 1, v: r => r.gst_bp, r: r => YJ.pct(r.gst_bp) },
        { k: 'st', l: 'Status', v: r => r.active, r: statusCol },
        { k: 'a', l: '', x: false, r: r => acts(r.id, r.active) }],
      add: () => processForm(null), edit: id => processForm(D.processes.find(x => x.id === id)), toggle: 'processes' },
    hsn: { label: 'HSN & GST', table: 'im-hsn', rows: () => D.hsn, search: r => [r.hsn, r.description],
      cols: [
        { k: 'hsn', l: 'HSN', v: r => r.hsn, r: r => esc(r.hsn) },
        { k: 'desc', l: 'Description', v: r => r.description || '', r: r => esc(r.description || '—') },
        { k: 'gst', l: 'GST %', n: 1, v: r => r.gst_bp, r: r => YJ.pct(r.gst_bp) },
        { k: 'from', l: 'From', v: r => r.from_date || '', r: r => YJ.dmy(r.from_date) },
        { k: 'use', l: 'Used by', n: 1, v: r => r.qualities + r.processes, r: r => (r.qualities + r.processes) + ' item(s)' },
        { k: 'a', l: '', x: false, r: r => `<div class="acts">${write() ? `<button data-act="edit" data-id="${esc(r.hsn)}">Edit</button>${r.qualities + r.processes ? '' : `<button data-act="del" data-id="${esc(r.hsn)}">Delete</button>`}` : ''}</div>` }],
      add: () => hsnForm(null), edit: id => hsnForm(D.hsn.find(x => x.hsn === id)),
      del: async id => { if (!(await YJ.confirm('Delete HSN ' + id + '?', { ok: 'Delete', danger: true }))) return; await YJ.api('DELETE', 'hsn/' + id, {}); YJ.toast('HSN deleted'); await reload(true); } }
  };
  function itemsDraw(st, el) {
    const tabs = ['quality', 'colour', 'design', 'process', 'hsn', 'units'];
    const seg = YJ.seg('tab', [['quality', 'Quality', D.qualities.length], ['colour', 'Colour', D.colours.length], ['design', 'Design', D.designs.length], ['process', 'Process Type', D.processes.length], ['hsn', 'HSN & GST', D.hsn.length], ['units', 'Units & Grades']], st.tab);
    let body;
    if (st.tab === 'units') {
      body = `<div class="card pad" style="max-width:760px"><h3 style="font-size:16px;margin:4px 0 8px">Units of measure</h3>
        <p class="note">Short words, separated by commas. A unit that a quality uses cannot be removed.</p>
        <label style="display:grid;gap:4px">Units <input data-units value="${esc(unitList().join(', '))}" ${owner() ? '' : 'readonly class="auto"'}></label>
        ${owner() ? '<div class="acts" style="margin-top:10px"><button class="b-ind" data-act="units">Save units</button></div>' : ''}
        <h3 style="font-size:16px;margin:18px 0 8px">Grades of fabric</h3><p class="note">Fresh, Second, Damage and Cut-piece are fixed: checking and stock use them.</p>
        <div class="chips">${GRADES.map(g => `<span class="chip rt-mut">${esc(g)}</span>`).join('')}</div></div>`;
    } else {
      const t = ITEM_TABS[st.tab];
      const rows = t.rows().filter(r => YJ.hit(q(), ...t.search(r)));
      body = toolbar('+ New ' + (st.tab === 'process' ? 'Process' : t.label), 'Search name, HSN, width') + TB(t.table, t.cols, rows, { empty: 'No ' + t.label.toLowerCase() + ' yet. Use + New.' });
    }
    el.innerHTML = YJ.pageHead('Item Masters', 'Qualities, colours, designs, process types, HSN with GST %, units') + `<div style="margin-bottom:10px">${seg}</div>` + body;
  }

  /* ---------- Ledger & Groups ---------- */
  const groupLabel = g => g.parent_name ? g.name + ' › ' + g.parent_name : g.name;
  function ledgerForm(old) {
    const subs = D.groups.filter(g => g.parent_id);
    const sys = old && old.system, bankLed = !!(old && old.bank_id);   // a system ledger or a bank's own ledger keeps its group
    const gOpts = subs.map(g => `<option value="${esc(g.id)}"${old && old.group_id === g.id ? ' selected' : ''}>${esc(groupLabel(g))}</option>`).join('');
    form({ title: old ? 'Edit Ledger' : '+ New Ledger', sub: sys ? 'System ledger: name and group are fixed. Opening balance and flags can change.' : 'Opening balance: enter Dr or Cr, not both.', reboot: true, done: old ? 'Ledger saved' : 'Ledger added', cls: 'big',
      body: txt('name', 'Ledger name', old && old.name, { req: 1, ro: sys }) + ((sys || bankLed)
        ? YJ.field('Group', `<input type="hidden" name="group_id" value="${esc(old.group_id)}"><b>${esc(groupLabel(D.groups.find(g => g.id === old.group_id) || { name: old.group_id }))}</b>`)
        : YJ.field('Group', `<select name="group_id">${gOpts}</select>`))
        + money('opening_dr', 'Opening balance Dr (Rs)', old ? old.opening_dr : 0) + money('opening_cr', 'Opening balance Cr (Rs)', old ? old.opening_cr : 0)
        + chk('gst_on', 'GST applies to this ledger (Y)', old && old.gst_on) + chk('tds_on', 'TDS applies to this ledger (Y)', old && old.tds_on),
      save: d => { const g = D.groups.find(x => x.id === d.group_id); /* F09-005: no opening on an income or expense ledger (the server refuses it too) */
        if (g && (g.nature === 'income' || g.nature === 'expense') && (+(d.opening_dr || 0) || +(d.opening_cr || 0))) throw new Error('An income or expense ledger cannot have an opening balance. Clear the opening balance first.');
        return YJ.api(old ? 'PUT' : 'POST', 'ledgers' + (old ? '/' + old.id : ''), { name: d.name, group_id: d.group_id, opening_dr: d.opening_dr || 0, opening_cr: d.opening_cr || 0, gst_on: d.gst_on ? 1 : 0, tds_on: d.tds_on ? 1 : 0 }); } });
  }
  function groupForm(old) {
    form({ title: old ? 'Edit Group' : '+ New Group', sub: 'A group sits under Assets, Liabilities, Income or Expenses. Its nature follows its parent.', reboot: true, done: old ? 'Group saved' : 'Group added',
      body: txt('name', 'Group name', old && old.name, { req: 1 }) + YJ.field('Parent group', `<select name="parent_id">${YJ.opts(D.groups.filter(g => !old || g.id !== old.id), old ? old.parent_id : '', groupLabel, '— choose —')}</select>`),
      save: d => YJ.api(old ? 'PUT' : 'POST', 'ledger-groups' + (old ? '/' + old.id : ''), { name: d.name, parent_id: d.parent_id }) });
  }
  const LED_TABS = {
    ledgers: { table: 'lg-led', rows: () => D.ledgers, search: r => [r.name, r.group_name],
      cols: [
        { k: 'name', l: 'Ledger', v: r => r.name, r: r => esc(r.name) + (r.system ? ' <span class="small note">system</span>' : '') },
        { k: 'group', l: 'Group', v: r => r.group_name || '', r: r => esc(r.group_name || '—') },
        { k: 'nat', l: 'Nature', v: r => r.nature || '', r: r => NATURE[r.nature] || '—' },
        { k: 'open', l: 'Opening', n: 1, money: 1, v: r => (r.opening_dr || 0) - (r.opening_cr || 0), r: r => dcr((r.opening_dr || 0) - (r.opening_cr || 0)) },
        { k: 'bal', l: 'Balance', n: 1, money: 1, v: r => r.balance || 0, r: r => dcr(r.balance) },
        { k: 'party', l: 'Party-linked', c: 1, v: r => r.party_linked, r: r => yn(r.party_linked) },
        { k: 'gst', l: 'GST', c: 1, v: r => r.gst_on, r: r => yn(r.gst_on) },
        { k: 'tds', l: 'TDS', c: 1, v: r => r.tds_on, r: r => yn(r.tds_on) },
        { k: 'st', l: 'Status', v: r => r.active, r: statusCol },
        { k: 'a', l: '', x: false, r: r => acts(r.id, r.active, write() && !r.system && !r.entries && !r.party_linked && !r.bank_id ? `<button data-act="del" data-id="${esc(r.id)}">Delete</button>` : '') }],
      add: () => ledgerForm(null), edit: id => ledgerForm(D.ledgers.find(x => x.id === id)), toggle: 'ledgers',
      del: async id => { if (!(await YJ.confirm('Delete this ledger? Only an unused ledger can go.', { ok: 'Delete', danger: true }))) return; await YJ.api('DELETE', 'ledgers/' + id, {}); YJ.toast('Ledger deleted'); await reload(true); } },
    groups: { table: 'lg-grp', rows: () => D.groups, search: r => [r.name, r.parent_name],
      cols: [
        { k: 'name', l: 'Group', v: r => r.name, r: r => esc(r.name) + (r.system ? ' <span class="small note">system</span>' : '') },
        { k: 'parent', l: 'Under', v: r => r.parent_name || '', r: r => esc(r.parent_name || '—') },
        { k: 'nat', l: 'Nature', v: r => r.nature, r: r => NATURE[r.nature] || '' },
        { k: 'n', l: 'Ledgers', n: 1, v: r => r.ledgers, r: r => r.ledgers },
        { k: 'a', l: '', x: false, r: r => `<div class="acts">${write() && !r.system ? `<button data-act="edit" data-id="${esc(r.id)}">Edit</button><button data-act="del" data-id="${esc(r.id)}">Delete</button>` : ''}</div>` }],
      add: () => groupForm(null), edit: id => groupForm(D.groups.find(x => x.id === id)),
      del: async id => { if (!(await YJ.confirm('Delete this group?', { ok: 'Delete', danger: true }))) return; await YJ.api('DELETE', 'ledger-groups/' + id, {}); YJ.toast('Group deleted'); await reload(true); } }
  };
  function ledgersDraw(st, el) {
    const seg = YJ.seg('tab', [['ledgers', 'Ledgers', D.ledgers.length], ['groups', 'Groups', D.groups.length]], st.tab);
    const t = LED_TABS[st.tab];
    const rows = t.rows().filter(r => YJ.hit(q(), ...t.search(r)));
    el.innerHTML = YJ.pageHead('Ledger & Groups', 'Tally-style accounts. Profit & Loss and Balance Sheet are built from these.')
      + `<div style="margin-bottom:10px">${seg}</div>`
      + toolbar(st.tab === 'ledgers' ? '+ New Ledger' : '+ New Group', st.tab === 'ledgers' ? 'Search ledger, group' : 'Search group')
      + TB(t.table, t.cols, rows, { empty: st.tab === 'ledgers' ? 'No ledgers match.' : 'No groups match.' })
      + (st.tab === 'ledgers' ? note('System ledgers (sales, purchase, GST, TDS, job, shortage, interest, brokerage, round-off) are made by the system and cannot be deleted.') : '');
  }

  /* ---------- Other Masters ---------- */
  function bankForm(old) {
    form({ title: old ? 'Edit Bank Account' : '+ New Bank Account', sub: 'Ledger name follows the bank. The opening balance is the bank\'s first-day balance (Dr or Cr).', reboot: true, done: old ? 'Bank saved' : 'Bank added', cls: 'big',
      body: txt('bank_name', 'Bank name', old && old.bank_name, { req: 1 }) + txt('ac_no', 'A/c no', old && old.ac_no)
        + txt('ifsc', 'IFSC', old && old.ifsc, { ph: 'SAMP0000000' }) + txt('branch', 'Branch', old && old.branch)
        + chk('on_invoice', 'Print this bank on the invoice', old && old.on_invoice)
        + (old ? '' : money('opening_dr', 'Opening balance Dr (Rs)', 0) + money('opening_cr', 'Opening balance Cr (Rs)', 0)),
      save: d => { const b = { bank_name: d.bank_name, ac_no: d.ac_no, ifsc: d.ifsc, branch: d.branch, on_invoice: d.on_invoice ? 1 : 0 };
        if (!old) { b.opening_dr = d.opening_dr || 0; b.opening_cr = d.opening_cr || 0; }
        return YJ.api(old ? 'PUT' : 'POST', 'banks' + (old ? '/' + old.id : ''), b); } });
  }
  function godownForm() {
    form({ title: '+ New Godown', reboot: true, done: 'Godown added', body: txt('name', 'Godown name', '', { req: 1 }) + txt('address', 'Address', ''),
      save: d => YJ.api('POST', 'godowns', { name: d.name, address: d.address }) });
  }
  function rackForm(old) {
    form({ title: old ? 'Edit Rack' : '+ New Rack', reboot: true, done: old ? 'Rack saved' : 'Rack added',
      body: YJ.field('Godown', `<select name="godown_id">${YJ.opts(D.godowns, old ? old.godown_id : '', g => g.name)}</select>`) + txt('name', 'Rack no', old && old.name, { req: 1, ph: 'A-1' }),
      save: d => YJ.api(old ? 'PUT' : 'POST', 'racks' + (old ? '/' + old.id : ''), { name: d.name, godown_id: d.godown_id }) });
  }
  async function seriesEdit(key) {
    const r = D.series.rows.find(x => x.key === key); if (!r) return;
    form({ title: 'Edit Number Series: ' + r.label, sub: 'The next number is the running number the next document will get in ' + D.series.fy + '. It cannot go to a number already used.', reboot: false, done: 'Number series saved',
      body: txt('template', 'Prefix (use {FY} for the year, e.g. YJ-{FY}-)', r.template, { req: 1 }) + int('width', 'Digits', r.width) + int('next', 'Next number', r.next),
      save: async d => { await YJ.api('PUT', 'series/' + key, { template: d.template, width: d.width, next: d.next, date: YJ.today() }); CTX.reload(); } });
  }
  async function saveTerms(doc, btn) {
    const ta = CTX.el.querySelector('[data-terms="' + doc + '"]'); if (!ta) return;
    await YJ.busy(btn, async () => { await YJ.api('PUT', 'terms/' + doc, { body: ta.value }); YJ.toast('Terms saved'); CTX.reload(); });
  }
  const MASTER_TABS = {
    bank: { table: 'om-bank', rows: () => D.banks, search: r => [r.bank_name, r.ac_no, r.ifsc, r.branch],
      cols: [
        { k: 'bank', l: 'Bank', v: r => r.bank_name, r: r => esc(r.bank_name) },
        { k: 'ac', l: 'A/c no', v: r => r.ac_no || '', r: r => esc(r.ac_no || '—') },
        { k: 'ifsc', l: 'IFSC', v: r => r.ifsc || '', r: r => esc(r.ifsc || '—') },
        { k: 'branch', l: 'Branch', v: r => r.branch || '', r: r => esc(r.branch || '—') },
        { k: 'inv', l: 'On invoice', c: 1, v: r => r.on_invoice, r: r => yn(r.on_invoice) },
        { k: 'bal', l: 'Balance', n: 1, money: 1, v: r => r.balance || 0, r: r => dcr(r.balance) },
        { k: 'st', l: 'Status', v: r => r.active, r: statusCol },
        { k: 'a', l: '', x: false, r: r => acts(r.id, r.active) }],
      add: () => bankForm(null), edit: id => bankForm(D.banks.find(x => x.id === id)), toggle: 'banks' },
    godown: { table: 'om-gd', rows: () => D.godowns, search: r => [r.name, r.address],
      cols: [
        { k: 'name', l: 'Godown', v: r => r.name, r: r => esc(r.name) },
        { k: 'addr', l: 'Address', v: r => r.address || '', r: r => esc(r.address || '—') },
        { k: 'racks', l: 'Racks', n: 1, v: r => r.racks, r: r => r.racks },
        { k: 'rolls', l: 'Rolls in stock', n: 1, v: r => r.rolls, r: r => r.rolls },
        { k: 'st', l: 'Status', v: r => r.active, r: statusCol },
        { k: 'a', l: '', x: false, r: r => acts(r.id, r.active) }],
      add: () => godownForm(), toggle: 'godowns' },
    rack: { table: 'om-rk', rows: () => D.racks, search: r => [r.name, r.godown_name],
      cols: [
        { k: 'g', l: 'Godown', v: r => r.godown_name || '', r: r => esc(r.godown_name || '—') },
        { k: 'name', l: 'Rack no', v: r => r.name, r: r => esc(r.name) },
        { k: 'rolls', l: 'Rolls in stock', n: 1, v: r => r.rolls, r: r => r.rolls },
        { k: 'st', l: 'Status', v: r => r.active, r: statusCol },
        { k: 'a', l: '', x: false, r: r => acts(r.id, r.active) }],
      add: () => rackForm(null), edit: id => rackForm(D.racks.find(x => x.id === id)), toggle: 'racks' },
    series: { table: 'om-ser', rows: () => D.series.rows, search: r => [r.label, r.template],
      cols: [
        { k: 'label', l: 'Document', v: r => r.label, r: r => esc(r.label) },
        { k: 'tpl', l: 'Prefix', v: r => r.template, r: r => esc(r.template) },
        { k: 'w', l: 'Digits', n: 1, v: r => r.width, r: r => r.width },
        { k: 'yr', l: 'Restarts each year', c: 1, v: r => r.yearly, r: r => yn(r.yearly) },
        { k: 'next', l: 'Next number', v: r => r.next_no, r: r => '<b>' + esc(r.next_no) + '</b>' },
        { k: 'a', l: '', x: false, r: r => owner() ? `<div class="acts"><button data-act="edit" data-id="${esc(r.key)}">Edit</button></div>` : '' }],
      edit: id => seriesEdit(id) }
  };
  function mastersDraw(st, el) {
    const seg = YJ.seg('tab', [['bank', 'Bank Accounts', D.banks.length], ['godown', 'Godown', D.godowns.length], ['terms', 'Terms & Conditions'], ['series', 'Number Series', D.series.rows.length]], st.tab);
    let body;
    if (st.tab === 'terms') {
      body = D.terms.map(t => `<div class="card pad" style="margin-bottom:12px"><h3 style="font-size:15px;margin:2px 0 6px">${esc(TERM_DOCS.find(x => x[0] === t.doc_type)[1])} terms</h3>
        <textarea data-terms="${esc(t.doc_type)}" rows="5" style="width:100%;border:1px solid var(--line);border-radius:9px;padding:8px;font:inherit" ${write() ? '' : 'readonly'}>${esc(t.body || '')}</textarea>
        ${write() ? `<div class="acts" style="margin-top:8px"><button class="b-ind" data-act="terms" data-id="${esc(t.doc_type)}">Save</button></div>` : ''}</div>`).join('')
        + note('Printed at the foot of the document. Up to 4000 letters.');
    } else if (st.tab === 'godown') {
      const t = MASTER_TABS.godown, t2 = MASTER_TABS.rack;
      body = toolbar('+ New Godown', 'Search godown') + TB(t.table, t.cols, t.rows().filter(r => YJ.hit(q(), ...t.search(r))), { empty: 'No godowns yet.' })
        + `<div class="tool card" style="margin-top:12px"><h3 style="font-size:15px;margin:4px 0">Racks</h3><div class="acts"><button data-act="rack-new" ${write() ? '' : 'hidden'}>+ New Rack</button></div></div>`
        + TB(t2.table, t2.cols, t2.rows().filter(r => YJ.hit(q(), ...t2.search(r))), { empty: 'No racks yet.' });
    } else if (st.tab === 'series') {
      const t = MASTER_TABS.series;
      body = toolbar('', 'Search document') + TB(t.table, t.cols, t.rows().filter(r => YJ.hit(q(), ...t.search(r))), { empty: 'No number series.' })
        + note('A new financial year starts again at 0001 for series that have {FY} in the prefix.');
    } else {
      const t = MASTER_TABS[st.tab];
      body = toolbar(st.tab === 'bank' ? '+ New Bank Account' : '', 'Search bank, A/c, IFSC') + TB(t.table, t.cols, t.rows().filter(r => YJ.hit(q(), ...t.search(r))), { empty: 'No bank accounts yet.' });
    }
    el.innerHTML = YJ.pageHead('Other Masters', 'Banks, godowns and racks, transport, terms and number series') + `<div style="margin-bottom:10px">${seg}</div>` + body;
  }

  /* ---------- shared action handler: the active tab decides what a button does ---------- */
  let PICK = () => null;
  const pick = tab => PICK(tab);
  function actionsFor(tab) {
    return {
      new: () => { const cfg = pick(tab); if (cfg && cfg.add) cfg.add(); },
      'rack-new': () => rackForm(null),
      edit: id => { const cfg = pick(tab); if (cfg && cfg.edit) cfg.edit(id); },
      toggle: async (id, btn) => {
        const cfg = pick(tab); if (!cfg || !cfg.toggle) return;
        const turnOn = btn.dataset.on === '1';   // data-on is the NEW state
        if (!turnOn && !(await YJ.confirm('Switch this off? It stays on old documents and can be switched on again.', { ok: 'Switch off', danger: true }))) return;
        await YJ.busy(btn, async () => { await YJ.api('POST', cfg.toggle + '/' + id + '/active', { active: turnOn ? 1 : 0 }); YJ.toast(turnOn ? 'Switched on' : 'Switched off'); await reload(true); });
      },
      del: id => { const cfg = pick(tab); if (cfg && cfg.del) return cfg.del(id); },
      terms: (id, btn) => saveTerms(id, btn),
      units: btn => unitsSave(btn),
      xls: () => { const t = CTX.el.querySelector('.yjtbl[data-tid]'); if (!t) return YJ.toast('Nothing to export'); YJ.exportExcel(CTX.title, t.dataset.tid); }
    };
  }

  /* ---------- data ---------- */
  const FETCH = {
    qualities: () => YJ.get('qualities'), colours: () => YJ.get('colours'), designs: () => YJ.get('designs'), processes: () => YJ.get('processes'), hsn: () => YJ.get('hsn'),
    units: () => YJ.get('qualities/units'), ledgers: () => YJ.get('ledgers'), groups: () => YJ.get('ledger-groups'), banks: () => YJ.get('banks'), godowns: () => YJ.get('godowns'),
    racks: () => YJ.get('racks'), terms: () => YJ.get('terms'), series: () => YJ.get('series', { date: YJ.today() })
  };
  async function load(keys) {
    const out = {};
    await Promise.all(keys.map(k => FETCH[k]().then(v => { out[k] = v; })));
    return out;
  }
  // only what this screen loaded is kept; the rest stays empty
  function parseD(o) {
    const rows = k => (o[k] && o[k].rows) || [];
    Object.assign(D, { qualities: rows('qualities'), colours: rows('colours'), designs: rows('designs'), processes: rows('processes'), hsn: rows('hsn'),
      units: o.units ? o.units.units : null, ledgers: rows('ledgers'), groups: rows('groups'), banks: rows('banks'), godowns: rows('godowns'), racks: rows('racks'), terms: rows('terms'),
      series: o.series || { fy: '', rows: [] } });
  }
  // every table drawn here gets its id for Excel (YJ.table does not put it on the element)
  const TB = (id, cols, rows, opts) => YJ.table(id, cols, rows, opts).replace('<div class="scroll yjtbl', `<div data-tid="${esc(id)}" class="scroll yjtbl`);

  /* ---------- the three screens ---------- */
  function screen(tabs, tabDefault, draw, keys, pickFn) {
    return async function (el, ctx) {
      CTX = ctx;
      parseD(await load(keys));
      if (!ctx.state.tab) ctx.state.tab = tabDefault;
      PICK = pickFn;
      ctx.actions(actionsFor(ctx.state.tab));
      ctx.draw(() => { ctx.actions(actionsFor(ctx.state.tab)); draw(ctx.state, el); });
    };
  }
  YJ.screen('settings/items', { title: 'Item Masters', render: screen(ITEM_TABS, 'quality', itemsDraw,
    ['qualities', 'colours', 'designs', 'processes', 'hsn', 'units'], tab => ITEM_TABS[tab] || null) });
  YJ.screen('settings/ledgers', { title: 'Ledger & Groups', render: screen(LED_TABS, 'ledgers', ledgersDraw,
    ['ledgers', 'groups'], tab => LED_TABS[tab] || null) });
  YJ.screen('settings/masters', { title: 'Other Masters', render: screen(MASTER_TABS, 'bank', mastersDraw,
    ['banks', 'godowns', 'racks', 'terms', 'series'], tab => MASTER_TABS[tab] || null) });
})();
