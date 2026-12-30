/* YJ screens: dashboard-admin
   Dashboard (13 cards + alerts + top overdue), Tax & Rules, Admin Panel (users, roles, period lock, edit log, year closing,
   opening balances, backup). Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ, C = YJ.calc;

  YJ.css('dashboard-admin', `
    .dgrid{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:12px;margin-top:12px;align-items:start}
    .dgrid .card h3{margin:0 0 2px;font-size:16px}
    .dgrid .card .head2{margin-bottom:8px}
    .dgrid .w2{min-width:0}
    .dashmoney{white-space:nowrap}
    .dashcolfoot{margin-top:8px;font-size:12px;color:var(--mut,#667)}
    .adm-tabs{margin-bottom:12px}
    .adm-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
    .adm-grid .card{min-width:0}
    .adm-form label{display:block;margin:6px 0;font-size:13px}
    .adm-form input,.adm-form select{margin-left:6px;min-width:140px}
    .adm-form .chk{display:inline-flex;gap:6px;align-items:center}
    .yjrulesgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
    .yjrulesgrid label{display:flex;justify-content:space-between;gap:8px;align-items:center;margin:4px 0;font-size:13px}
    .yjrulesgrid label input{width:130px;text-align:right}
    .yjrulesgrid label small{color:var(--mut,#667)}
    .yjlogchg{font-size:12px;max-width:420px;word-break:break-word}
    @media (max-width:900px){.dgrid{grid-template-columns:minmax(0,1fr)}.adm-grid,.yjrulesgrid{grid-template-columns:minmax(0,1fr)}}
  `);

  const rsOrDash = (p, money) => money === false || p == null ? '—' : YJ.money(p);
  const stamp = ms => { if (!ms) return '—'; const d = new Date(ms + 19800000); const z = n => String(n).padStart(2, '0'); return z(d.getUTCDate()) + '-' + z(d.getUTCMonth() + 1) + '-' + d.getUTCFullYear() + ' ' + z(d.getUTCHours()) + ':' + z(d.getUTCMinutes()); };
  const yes = v => v ? 'Yes' : 'No';

  /* ================= DASHBOARD ================= */
  const CARDS = [ // [figure id, title, colour, go route, kind: money | mtr | count]
    ['sales', 'Sales', 'c-grn', 'sales/invoices', 'money'], ['purchase', 'Purchase', 'c-ind', 'purchase/bills', 'money'],
    ['grey', 'Grey Stock', 'c-blu', 'fabric/grey?f=stock', 'mtr'], ['mill', 'At Mill', 'c-amb', 'fabric/mill', 'mtr'],
    ['jobber', 'At Jobber', 'c-org', 'job/out', 'mtr'], ['finish', 'Finish Stock', 'c-grn', 'inventory/finish', 'mtr'],
    ['receivable', 'Receivable', 'c-ind', 'finance/outstanding', 'money'], ['payable', 'Payable', 'c-red', 'finance/outstanding?side=P', 'money'],
    ['overdue', 'Overdue beyond धारा', 'c-red', 'finance/outstanding?f=overdue', 'money'], ['pendingBills', 'Pending Weaver Bills', 'c-amb', 'purchase/bills', 'count'],
    ['unbilled', 'Unbilled Challans', 'c-org', 'sales/challans?f=unbilled', 'count'], ['cash', 'Cash + Bank', 'c-blu', 'finance/ledger', 'money'],
    ['cashflow', 'Cash-flow next 30 days', 'c-grn', 'finance/cheques', 'money']
  ];
  function cardHtml([id, title, colour, go, kind], d) {
    const f = d.f[id], money = d.money;
    let v;
    if (kind === 'money') { if (f.v == null) v = '<i>—</i>'; else v = (id === 'cashflow' && f.v > 0 ? '+' : '') + YJ.money(f.v); }
    else if (kind === 'mtr') v = YJ.mtr(f.v) + ' <em>mtr</em>';
    else v = (f.v == null ? '—' : f.v) + ' <em>' + (id === 'pendingBills' ? 'lots' : id === 'unbilled' ? 'challans' : '') + '</em>';
    let s = f.s || '';
    if (id === 'finish' && f.val != null) s = s + ' · Rs ' + YJ.rs(f.val);
    if (id === 'cashflow') s = 'Receivable − payable − PDC issued (due by ' + YJ.dmy(d.cashflowWindow.to) + ')';
    return { l: title, v, s, c: id === 'cashflow' && f.v < 0 ? 'c-red' : colour, go };
  }
  function alertCols() {
    return [
      { k: 't', l: 'Type', v: r => r.t, r: r => esc(r.t) },
      { k: 'p', l: 'Party / Lot', v: r => r.p, r: r => esc(r.p) },
      { k: 'a', l: 'Amount / Mtr', n: 1, v: r => r.sort || 0, r: r => esc(r.a || '—') },
      { k: 'd', l: 'Days', n: 1, v: r => r.sort || 0, r: r => esc(r.d || '') },
      { k: 'o', l: '', x: false, r: r => `<div class="acts"><button data-go="${esc(r.go)}">Open</button></div>` }
    ];
  }
  YJ.screen('dashboard', {
    title: 'Dashboard',
    async render(el, ctx) {
      const p = ctx.period;
      const d = await YJ.get('dashboard', { from: p.from, to: p.to });
      const topCols = [
        { k: 'p', l: 'Party', v: r => r.party, r: r => esc(r.party || '') },
        { k: 'b', l: 'Broker', v: r => r.broker || '', r: r => esc(r.broker || '—') },
        { k: 'a', l: 'Amount', n: 1, money: 1, v: r => r.amount || 0, r: r => YJ.rs(r.amount) },
        { k: 'd', l: 'Days over धारा', n: 1, v: r => r.days, r: r => r.days }
      ];
      ctx.draw(() => {
        const kpis = CARDS.filter(c => d.f[c[0]]).map(c => cardHtml(c, d));
        el.innerHTML = YJ.kpis(kpis, 'yjdash')
          + `<div class="dgrid">
              <div class="card pad w2">
                <div class="head2"><div><h3>Alerts</h3><p class="note">Due bills, MSME 45 days, job-work 300 days, PDC, credit limit, period lock</p></div></div>
                ${YJ.table('dbal', alertCols(), d.alerts, { max: '440px', empty: 'No alerts for this period. Nothing is due or late.' })}
              </div>
              <div class="card pad">
                <div class="head2"><div><h3>Top overdue parties</h3><p class="note">Beyond धारा, bill-wise (as on ${esc(YJ.dmy(p.to))})</p></div></div>
                ${YJ.table('dbtop', topCols, d.top, { max: '340px', empty: 'No party is beyond credit days.' })}
              </div>
            </div>`;
      });
    }
  });

  /* ================= TAX & RULES ================= */
  const SET_FIELDS = [ // [key, type for YJ.formData, label, note]
    ['eway_limit', 'money', 'E-way bill above (Rs)', 'default Rs 50,000'],
    ['einvoice_on', 'int', 'E-invoice on (1 = yes, 0 = no)', 'an invoice cannot be final without IRN when on'],
    ['default_interest_bp', 'pct', 'Default interest % per month', 'applies to new parties / invoices'],
    ['default_credit_days', 'int', 'Default धारा (credit days)', ''],
    ['default_allowed_shortage_bp', 'pct', 'Default allowed shortage %', 'one formula everywhere'],
    ['check_diff_bp', 'pct', 'Ask reason when checked vs received differs by more than %', ''],
    ['interest_gst_bp', 'pct', 'GST on interest debit note % (fallback)', 'Used only when the bill has no invoice (opening bill). Otherwise the invoice rate is used.'],
    ['itc_reversal_days', 'int', 'ITC reversal if supplier unpaid (days)', 'default 180'],
    ['msme_days', 'int', 'MSME days (with written agreement)', 'default 45'],
    ['msme_days_no_agreement', 'int', 'MSME days (no written agreement)', 'default 15'],
    ['msme_alert_before', 'int', 'MSME alert how many days before', 'default 7'],
    ['jobwork_limit_days', 'int', 'Job-work limit (days)', 'goods must return within 1 year'],
    ['jobwork_alert_days', 'int', 'Job-work alert from day', 'default 300'],
    ['credit_limit_mode', 'sel', 'Credit limit or धारा crossed', 'warn or block'],
    ['sample_alert_days', 'int', 'Sample / approval alert (days)', ''],
    ['unbilled_alert_days', 'int', 'Unbilled challan alert (days)', ''],
    ['tds_purchase_section', 'txt', 'TDS section: purchase (weaver)', 'default 194Q'],
    ['tds_job_section', 'txt', 'TDS section: job work', 'default 194C'],
    ['tds_brokerage_section', 'txt', 'TDS section: brokerage', 'default 194H'],
    ['tds_no_pan_bp', 'pct', 'TDS % when the party has no PAN', 'Sec 206AA: higher of the section rate and this. Default 20'],
    ['tds_no_pan_194q_bp', 'pct', 'TDS % with no PAN on purchase of goods (194Q)', 'default 5']
  ];
  function setsCards(d, owner) {
    const by = Object.fromEntries(d.settings.map(s => [s.k, s]));
    const fld = ([k, t, label, note]) => {
      const s = by[k], v = s ? s.v : '';
      const dis = owner ? '' : ' disabled';
      let input;
      if (t === 'money') input = `<input name="${k}" data-t="money" value="${YJ.inVal(v)}" inputmode="decimal"${dis}>`;
      else if (t === 'pct') input = `<input name="${k}" data-t="pct" value="${YJ.inVal(v)}" inputmode="decimal"${dis}>`;
      else if (t === 'int') input = `<input name="${k}" data-t="int" value="${esc(v)}" inputmode="numeric"${dis}>`;
      else if (t === 'sel') input = `<select name="${k}"${dis}><option value="warn"${v === 'warn' ? ' selected' : ''}>Warn (save and show)</option><option value="block"${v === 'block' ? ' selected' : ''}>Block (refuse to save)</option></select>`;
      else input = `<input name="${k}" data-t="txt" value="${esc(v)}" maxlength="10"${dis}>`;
      return `<label><span>${esc(label)}${note ? ` <small>${esc(note)}</small>` : ''}</span>${input}</label>`;
    };
    const groups = [['GST', ['eway_limit', 'einvoice_on', 'interest_gst_bp', 'itc_reversal_days']], ['Interest and credit', ['default_interest_bp', 'default_credit_days', 'credit_limit_mode']],
      ['Shortage and checking', ['default_allowed_shortage_bp', 'check_diff_bp']], ['MSME', ['msme_days', 'msme_days_no_agreement', 'msme_alert_before']],
      ['Job work', ['jobwork_limit_days', 'jobwork_alert_days']], ['Alerts', ['sample_alert_days', 'unbilled_alert_days']], ['TDS sections (names)', ['tds_purchase_section', 'tds_job_section', 'tds_brokerage_section']], ['TDS without PAN', ['tds_no_pan_bp', 'tds_no_pan_194q_bp']]];
    return groups.map(([title, keys]) => `<div class="card pad"><h3>${esc(title)}</h3><div class="yjrulesgrid">${keys.map(k => fld(SET_FIELDS.find(f => f[0] === k))).join('')}</div></div>`).join('');
  }
  YJ.screen('settings/tax-rules', {
    title: 'Tax & Rules',
    roles: ['owner', 'accountant'],
    async render(el, ctx) {
      const d = await YJ.get('rules');
      const owner = YJ.isOwner();
      const tdsCols = [
        { k: 'c', l: 'Section', v: r => r.code, r: r => esc(r.code) },
        { k: 'n', l: 'Name', v: r => r.name || '', r: r => esc(r.name || '') },
        { k: 'ri', l: 'Individual / HUF', n: 1, v: r => r.rate_ind_bp, r: r => YJ.pct(r.rate_ind_bp) },
        { k: 'ro', l: 'Others', n: 1, v: r => r.rate_other_bp, r: r => YJ.pct(r.rate_other_bp) },
        { k: 'ts', l: 'Single bill above', n: 1, money: 1, v: r => r.threshold_single, r: r => r.threshold_single ? YJ.rs(r.threshold_single) : '—' },
        { k: 'ty', l: 'Year above', n: 1, money: 1, v: r => r.threshold_year, r: r => r.threshold_year ? YJ.rs(r.threshold_year) : '—' },
        { k: 'f', l: 'Applies from', v: r => r.from_date, r: r => YJ.dmy(r.from_date) },
        { k: 'a', l: 'Status', r: r => YJ.status(r.active ? 'Active' : 'Inactive') + (owner ? ` <button data-act="tog" data-id="${esc(r.id)}">${r.active ? 'Switch off' : 'Switch on'}</button>` : '') }
      ];
      const hsnCols = [
        { k: 'h', l: 'HSN', v: r => r.hsn, r: r => esc(r.hsn) },
        { k: 'd', l: 'Description', v: r => r.description || '', r: r => esc(r.description || '') },
        { k: 'g', l: 'GST %', n: 1, v: r => r.gst_bp, r: r => YJ.pct(r.gst_bp) },
        { k: 'f', l: 'From', v: r => r.from_date || '', r: r => YJ.dmy(r.from_date) }
      ];
      ctx.actions({
        save: async (btn) => {
          const root = el.querySelector('#rulesForm');
          const body = YJ.formData(root);
          await YJ.busy(btn, async () => { await YJ.put('rules/settings', body); YJ.toast('Saved. Old bills keep the rate they were made with.'); await YJ.reboot(true); ctx.reload(); });
        },
        addTds: () => openTds(ctx),
        tog: async (id) => { const r = d.tds.find(x => x.id === id); await YJ.put('rules/tds/' + id, { active: r.active ? 0 : 1 }); YJ.toast('Saved'); ctx.reload(); }
      });
      ctx.draw(() => {
        el.innerHTML = `<div class="head2" style="margin-bottom:8px"><div><h1 style="font-size:17px;color:var(--ink)">Tax & Rules</h1><p class="note">One place for every rate and rule. A new rate applies from its date; bills already made keep theirs. ${owner ? '' : 'Only the owner can change these.'}</p></div>
            <div class="acts">${owner ? '<button class="b-ind" data-act="save">Save</button>' : ''}</div></div>
          <form id="rulesForm" onsubmit="return false">${setsCards(d, owner)}</form>
          <div class="card pad" style="margin-top:12px">
            <div class="head2"><div><h3>TDS sections and rates</h3><p class="note">194C, 194Q, 194H defaults are filled. Rates are kept as dated rows: to change a rate add a new row with its date (Income-tax Act 2025 renumbers sections from 1 April 2026).</p></div>
              <div class="acts">${owner ? '<button class="b-ind" data-act="addTds">+ New TDS rate</button>' : ''}</div></div>
            ${YJ.table('rtds', tdsCols, d.tds, { empty: 'No TDS rule yet.' })}
          </div>
          <div class="card pad" style="margin-top:12px">
            <div class="head2"><div><h3>GST rate per HSN (read only here)</h3><p class="note">Change HSN and quality GST in Settings › Item Masters. Stock e-way bill limit and e-invoice switch are above.</p></div></div>
            ${YJ.table('rhsn', hsnCols, d.hsn, { empty: 'No HSN rows yet.' })}
          </div>`;
      });
    }
  });
  function openTds(ctx) {
    YJ.dialog(`<div class="dlg"><h3>New TDS rate</h3>
      <p class="note">A new row. Existing rows stay as they were for the bills that used them.</p>
      <div class="adm-form">
        ${YJ.field('Section', '<input name="code" maxlength="10" placeholder="194C" required>')}
        ${YJ.field('Name', '<input name="name" maxlength="120" placeholder="Job work / contract">')}
        ${YJ.field('Individual / HUF %', '<input name="rate_ind_bp" data-t="pct" inputmode="decimal" value="1">')}
        ${YJ.field('Others %', '<input name="rate_other_bp" data-t="pct" inputmode="decimal" value="2">')}
        ${YJ.field('Single bill above (Rs)', '<input name="threshold_single" data-t="money" inputmode="decimal" value="30000">')}
        ${YJ.field('Year above (Rs)', '<input name="threshold_year" data-t="money" inputmode="decimal" value="100000">')}
        ${YJ.field('Applies from', `<input name="from_date" type="date" value="${esc(YJ.today())}" required>`)}
      </div>
      <p class="yjerr" data-err></p>
      <div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save rate</button></div></div>`,
    { actions: { async save(btn, d) {
      const body = YJ.formData(d);
      await YJ.busy(btn, async () => { try { await YJ.post('rules/tds', body); YJ.closeDialog(); YJ.toast('TDS rate saved'); ctx.reload(); } catch (e) { YJ.dlgError(d, e.message); } });
    } } });
  }

  /* ================= ADMIN PANEL ================= */
  const TABS = [['users', 'Users'], ['roles', 'Roles'], ['lock', 'Period Lock'], ['log', 'Edit Log'], ['years', 'Year Closing'], ['opening', 'Opening Balances'], ['backup', 'Backup']];
  const LOADERS = {
    users: () => YJ.get('admin/users'),
    roles: () => YJ.get('admin/roles'),
    lock: () => YJ.get('admin/lock'),
    log: () => YJ.get('admin/audit'),
    years: () => YJ.get('admin/years'),
    opening: () => YJ.get('admin/opening'),
    backup: () => YJ.get('admin/backup')
  };
  YJ.screen('settings/admin', {
    title: 'Admin Panel',
    roles: ['owner', 'accountant'],
    async render(el, ctx) {
      const st = ctx.state; st.tab = st.tab || 'users'; st.data = st.data || {}; st.loading = st.loading || {};
      const tabsAllowed = TABS.filter(([k]) => YJ.isOwner() || k !== 'backup');
      const ensure = async (tab) => {
        if (st.data[tab] || st.loading[tab] || !LOADERS[tab]) return;
        st.loading[tab] = true;
        try { st.data[tab] = await LOADERS[tab](); } catch (e) { st.data[tab] = { error: e.message }; }
        st.loading[tab] = false;
        YJ.redraw();
      };
      const reloadTab = async (tab) => { delete st.data[tab]; await ensure(tab); };
      ctx.actions({
        newUser: () => userDialog(null, () => reloadTab('users')),
        editUser: (op) => userDialog(st.data.users.rows.find(x => x.op === op), () => reloadTab('users')),
        lockSave: async (btn) => { const date = el.querySelector('#lockDate').value; await YJ.busy(btn, async () => { await YJ.post('admin/lock', { date }); YJ.toast(date ? 'Period locked up to ' + YJ.dmy(date) : 'Period opened'); await YJ.reboot(true); reloadTab('lock'); }); },
        lockOpen: async (btn) => { if (!(await YJ.confirm('Open the locked period? Entries before the date can be changed again. This is written in the edit log.', { ok: 'Open period', danger: true }))) return; await YJ.busy(btn, async () => { await YJ.post('admin/lock', { date: '' }); YJ.toast('Period opened'); await YJ.reboot(true); reloadTab('lock'); }); },
        closeYear: async (fy) => {
          const note = await YJ.ask('Close year ' + fy + '. Note for the log (optional)', { label: 'Note', value: '' });
          if (note === null) return;
          await YJ.post('admin/years/close', { fy, note }); YJ.toast('Year ' + fy + ' closed'); await YJ.reboot(true); reloadTab('years'); reloadTab('lock');
        },
        openImport: (kind) => importDialog(kind, () => reloadTab('opening')),
        reverse: async (batch) => { if (!(await YJ.confirm('Reverse this opening import? Its ledger lines, bills and stock are removed. Written in the edit log.', { ok: 'Reverse', danger: true }))) return; await YJ.del('admin/opening/' + batch); YJ.toast('Reversed'); reloadTab('opening'); },
        xlsLog: () => YJ.exportExcel('Edit log', 'alog'),
        xlsUsers: () => YJ.exportExcel('Users', 'ausers'),
        backupAll: (btn) => backupAll(btn)
      });
      ensure(st.tab);
      ctx.draw(() => {
        const tab = st.tab, D = st.data[tab];
        if (!D) ensure(tab); // a tab opened by a click loads its own data (the draw runs again when it arrives)
        const tabBar = `<div class="seg adm-tabs" role="group">${tabsAllowed.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-seg="${k}" data-key="tab">${esc(l)}</button>`).join('')}</div>`;
        let body;
        if (!D) body = '<div class="card pad yjload note">Loading…</div>';
        else if (D.error) body = `<div class="card pad"><p class="yjerr">${esc(D.error)}</p></div>`;
        else body = { users: usersView, roles: rolesView, lock: lockView, log: logView, years: yearsView, opening: openingView, backup: backupView }[tab](D, st);
        el.innerHTML = `<div class="head2" style="margin-bottom:8px"><div><h1 style="font-size:17px;color:var(--ink)">Admin Panel</h1><p class="note">Users and roles, period lock, edit log, year closing, opening balances. Period unlock and year closing: owner only.</p></div></div>${tabBar}${body}`;
      });
    }
  });

  function usersView(D) {
    const cols = [
      { k: 'n', l: 'Name', v: r => r.name || '', r: r => esc(r.name || '') },
      { k: 'o', l: 'EON user id', v: r => r.op, r: r => esc(r.op) },
      { k: 'r', l: 'Role', v: r => r.role, r: r => esc(r.role) },
      { k: 'a', l: 'Active', v: r => r.active, r: r => YJ.status(r.active ? 'Active' : 'Inactive') },
      { k: 'l', l: 'Last seen', v: r => r.last_seen || 0, r: r => stamp(r.last_seen) },
      { k: 'x', l: '', x: false, r: r => YJ.isOwner() ? `<div class="acts"><button data-act="editUser" data-id="${esc(r.op)}">Edit</button></div>` : '' }
    ];
    return `<div class="card pad"><div class="head2"><div><h3>Users and roles</h3><p class="note">Sign-in and passwords are the EON account. Here: which EON user has which Yamuna Ji role. EON admins are always Owner.</p></div>
      <div class="acts">${YJ.isOwner() ? '<button class="b-ind" data-act="newUser">+ New User</button>' : ''}<button data-act="xlsUsers">Excel</button></div></div>
      ${YJ.table('ausers', cols, D.rows, { empty: 'No user is set yet. EON admins are Owner by default.' })}</div>`;
  }
  function userDialog(row, done) {
    const roles = ['owner', 'accountant', 'godown', 'sales', 'viewer'];
    const r = row || { op: '', name: '', role: 'accountant', active: 1 };
    YJ.dialog(`<div class="dlg"><h3>${row ? 'Edit user' : 'New user'}</h3>
      <div class="adm-form">
        ${YJ.field('Name', `<input name="name" maxlength="80" value="${esc(r.name)}" required>`)}
        ${YJ.field('EON user id', `<input name="op" maxlength="60" value="${esc(r.op)}" ${row ? 'readonly' : ''} required>`)}
        ${YJ.field('Role', `<select name="role">${roles.map(x => `<option value="${x}"${x === r.role ? ' selected' : ''}>${x}</option>`).join('')}</select>`)}
        <label class="chk"><input type="checkbox" name="active" value="1"${r.active ? ' checked' : ''}> Active</label>
      </div>
      <p class="note">Owner: all screens and settings. Accountant: all Finance, Reports, masters. Godown: stock only, no rates or amounts. Sales: sales screens. Viewer: look only.</p>
      <p class="yjerr" data-err></p>
      <div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save</button></div></div>`,
    { actions: { async save(btn, d) {
      const body = YJ.formData(d); body.active = d.querySelector('[name=active]').checked ? 1 : 0;
      await YJ.busy(btn, async () => { try { await YJ.post('admin/users', body); YJ.closeDialog(); YJ.toast('Saved'); done(); } catch (e) { YJ.dlgError(d, e.message); } });
    } } });
  }
  function rolesView(D) {
    const cols = [
      { k: 'a', l: 'Screen group', r: r => esc(r[0]) },
      { k: 'o', l: 'Owner', r: r => esc(r[1]) }, { k: 'c', l: 'Accountant', r: r => esc(r[2]) }, { k: 'g', l: 'Godown', r: r => esc(r[3]) },
      { k: 's', l: 'Sales', r: r => esc(r[4]) }, { k: 'v', l: 'Viewer', r: r => esc(r[5]) }
    ];
    return `<div class="card pad"><div class="head2"><div><h3>Roles: what each role may see and do</h3><p class="note">These rules are fixed in the screens and checked again on the server for every save. Godown users never see rates or amounts.</p></div></div>
      ${YJ.table('aroles', cols, D.rows.map(r => ({ ...r, cls: '' })), { empty: '' })}</div>`;
  }
  function lockView(D) {
    return `<div class="card pad adm-grid"><div><h3>Period Lock</h3>
      <p class="note">No entry dated on or before the lock date can be saved, changed or cancelled.</p>
      <p>Locked up to: <b>${D.lock_date ? YJ.dmy(D.lock_date) : 'Not locked'}</b></p>
      ${D.write ? `<div class="adm-form">${YJ.field('Lock up to', `<input type="date" id="lockDate" value="${esc(D.lock_date || '')}" max="${esc(D.today)}">`)}</div>
        <div class="acts" style="margin-top:10px"><button class="b-ind" data-act="lockSave">Lock Period</button>${D.lock_date ? '<button data-act="lockOpen">Open period (owner)</button>' : ''}</div>`
        : '<p class="note">Only the owner can lock or open a period.</p>'}
      </div><div><h3>Books start</h3><p>${YJ.dmy(D.books_start)}</p><p class="note">Opening balances are made as of this date.</p></div></div>`;
  }
  function logView(D, st) {
    const q = st.logq || '', act = st.logact || '';
    const rows = D.rows.filter(r => (!act || r.action === act) && YJ.hit(q, r.doc_no, r.by_name, r.screen, r.note, r.row_id));
    const cols = [
      { k: 'at', l: 'Date-time', v: r => r.at, r: r => stamp(r.at) },
      { k: 'by', l: 'User', v: r => r.by_name || '', r: r => esc(r.by_name || '') },
      { k: 'sc', l: 'Screen', v: r => r.screen || '', r: r => esc(r.screen || '') },
      { k: 'dn', l: 'Document no', v: r => r.doc_no || '', r: r => esc(r.doc_no || '') },
      { k: 'ac', l: 'Action', v: r => r.action, r: r => esc(r.action) },
      { k: 'ch', l: 'Change (old → new)', x: true, r: r => `<span class="yjlogchg">${esc(logText(r))}</span>` }
    ];
    const tbl = YJ.table('alog', cols, rows, { max: '60vh', empty: 'No edits match. Every add, edit and cancel is written here.' });
    return `<div class="card pad"><div class="tool">${YJ.search('logq', q, 'Search doc no, user, note')}
      ${YJ.seg('logact', [['', 'All'], ['add', 'Added'], ['edit', 'Edited'], ['cancel', 'Cancelled'], ['setting', 'Settings'], ['lock', 'Lock / year'], ['delete', 'Reversed']], act)}
      <div class="acts"><button data-act="xlsLog">Excel</button></div></div>${tbl}</div>`;
  }
  function logText(r) {
    const o = r.old_json ? r.old_json : '', n = r.new_json ? r.new_json : '';
    const s = (o ? 'was ' + o : '') + (n ? (o ? ' · ' : '') + 'now ' + n : '') + (r.note ? ' · ' + r.note : '');
    return s.length > 300 ? s.slice(0, 300) + '…' : s;
  }
  function yearsView(D) {
    const cols = [
      { k: 'f', l: 'Year', v: r => r.fy, r: r => esc(r.fy) },
      { k: 'p', l: 'Period', v: r => r.start, r: r => esc(r.label) },
      { k: 'i', l: 'Income', n: 1, money: 1, v: r => r.income, r: r => YJ.rs(r.income) },
      { k: 'e', l: 'Expense', n: 1, money: 1, v: r => r.expense, r: r => YJ.rs(r.expense) },
      { k: 'pr', l: 'Profit', n: 1, money: 1, v: r => r.profit, r: r => YJ.rs(Math.abs(r.profit)) + (r.profit >= 0 ? ' Profit' : ' Loss') },
      { k: 's', l: 'Status', r: r => r.closed ? YJ.status('Closed') + ` <small>${esc(r.closed_by || '')} · ${stamp(r.closed_at)}</small>` : (r.ended ? YJ.chip('Not closed', 'rt-amb') : YJ.chip('Running', 'rt-mut')) },
      { k: 'x', l: '', x: false, r: r => !r.closed && r.ended && D.write ? `<div class="acts"><button data-act="closeYear" data-id="${esc(r.fy)}">Close year</button></div>` : '' }
    ];
    return `<div class="card pad"><div class="head2"><div><h3>Year Closing</h3><p class="note">Closing a year locks it (period lock moves to its end). Balances carry forward: the next year's opening is the running balance. Only the owner closes a year; close years in order.</p></div></div>
      <p>Locked up to: <b>${D.lock_date ? YJ.dmy(D.lock_date) : 'Not locked'}</b></p>
      ${YJ.table('ayrs', cols, D.rows.slice().reverse(), { empty: 'No year yet.' })}</div>`;
  }
  const KINDS = [['ledgers', 'Ledger opening balances'], ['bills', 'Party bill-wise opening'], ['grey', 'Grey stock opening'], ['finish', 'Finish stock opening']];
  function openingView(D) {
    const cols = [
      { k: 'd', l: 'Imported', v: r => r.at, r: r => stamp(r.at) },
      { k: 'k', l: 'Kind', v: r => r.kind, r: r => esc((KINDS.find(k => k[0] === r.kind) || [0, r.kind])[1]) },
      { k: 'c', l: 'Rows', n: 1, v: r => r.count || 0, r: r => r.count || 0 },
      { k: 'a', l: 'Amount / value', n: 1, money: 1, v: r => r.amount || 0, r: r => YJ.rs(r.amount || 0) },
      { k: 'b', l: 'By', v: r => r.by_name || '', r: r => esc(r.by_name || '') },
      { k: 'x', l: '', x: false, r: r => YJ.isOwner() ? `<div class="acts"><button data-act="reverse" data-id="${esc(r.batch)}">Reverse</button></div>` : '' }
    ];
    return `<div class="card pad"><div class="head2"><div><h3>Opening Balances</h3><p class="note">Import once from Excel. Each import is one batch; the owner can reverse a batch. Dates: the books start date unless changed.</p></div></div>
      <div class="acts" style="margin-bottom:10px">${KINDS.map(([k, l]) => `<button data-act="openImport" data-id="${k}">${esc(l)}</button>`).join('')}</div>
      ${YJ.table('aopen', cols, D.rows, { empty: 'No opening balance imported yet.' })}</div>`;
  }
  function importDialog(kind, done) {
    const titles = Object.fromEntries(KINDS);
    const tpl = {
      ledgers: ['Ledger', 'Debit', 'Credit'], bills: ['Side (R = customer, P = supplier)', 'Party', 'Bill no', 'Bill date', 'Amount', 'Credit days', 'Interest % per month'],
      grey: ['Lot ref', 'Weaver', 'Quality', 'Rate per mtr', 'TP mtr'], finish: ['Quality', 'Colour', 'Design', 'Mtr', 'Cost per mtr']
    };
    YJ.dialog(`<div class="dlg big"><h3>${esc(titles[kind])}</h3>
      <p class="note">Excel or CSV. First row = headings: ${esc(tpl[kind].join(' | '))}. Money in Rs, metres in mtr (two decimals).</p>
      <p><button data-act="tplx">Download sample heading row</button></p>
      <input type="file" accept=".xlsx,.xls,.csv" id="impFile">
      <div id="impPrev" class="note" style="margin-top:8px">Choose a file to see what will be imported.</div>
      <p class="yjerr" data-err></p>
      <div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save" disabled id="impGo">Import</button></div></div>`,
    { actions: {
      async tplx(btn) { await YJ.exportExcel('Sample', tpl[kind], []); },
      async save(btn, d) {
        const rows = d.__rows;
        await YJ.busy(btn, async () => { try { const r = await YJ.post('admin/opening/' + kind, { rows, date: d.__date || '' }); YJ.closeDialog(); YJ.toast('Imported ' + r.count + ' row(s)'); done(); } catch (e) { YJ.dlgError(d, e.message); } });
      } } });
    const d = document.querySelector('dialog.yjdlg[open]');
    d.querySelector('#impFile').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        await YJ.lib('xlsx'); const X = window.XLSX, wb = X.read(await f.arrayBuffer(), { type: 'array' }), sh = wb.Sheets[wb.SheetNames[0]];
        const aoa = X.utils.sheet_to_json(sh, { header: 1, raw: false, defval: '' }), head = (aoa[0] || []).map(h => String(h).trim().toLowerCase());
        const body = aoa.slice(1).filter(r => r.some(x => String(x).trim() !== ''));
        const col = (r, ...names) => { for (const n of names) { const i = head.findIndex(h => h === n || h.startsWith(n)); if (i >= 0) return String(r[i] == null ? '' : r[i]).trim(); } return ''; };
        const money = s => { const v = C.toPaise(String(s).replace(/[, ]/g, '')); return Number.isNaN(v) ? NaN : v; };
        const byName = (list, n) => { const k = String(n).trim().toLowerCase(); return list.find(x => String(x.name || '').trim().toLowerCase() === k); };
        let rows = [], msg = '';
        if (kind === 'ledgers') rows = body.map(r => { const L = byName(YJ.boot.ledgers, col(r, 'ledger')); const dr = money(col(r, 'debit') || '0'), cr = money(col(r, 'credit') || '0'); return { ledger_id: L ? L.id : '?' + col(r, 'ledger'), dr: dr || 0, cr: cr || 0 }; });
        else if (kind === 'bills') rows = body.map(r => { const sd = col(r, 'side').toUpperCase(); const P = byName(YJ.parties(), col(r, 'party')); return { side: sd.startsWith('P') ? 'P' : 'R', party_id: P ? P.id : '?' + col(r, 'party'), doc_no: col(r, 'bill no', 'bill'), doc_date: col(r, 'bill date', 'date'), amount: money(col(r, 'amount')) || 0, credit_days: parseInt(col(r, 'credit'), 10) || 0, interest_bp: C.toBp(col(r, 'interest') || '0') || 0 }; });
        else if (kind === 'grey') {
          const lots = new Map();
          for (const r of body) { const key = col(r, 'lot ref') || 'LOT'; const W = byName(YJ.parties('weaver'), col(r, 'weaver')), Q = byName(YJ.boot.qualities, col(r, 'quality')); if (!lots.has(key)) lots.set(key, { weaver_id: W ? W.id : '?' + col(r, 'weaver'), quality_id: Q ? Q.id : '?' + col(r, 'quality'), rate: money(col(r, 'rate')) || 0, tps: [] }); lots.get(key).tps.push(C.toMtr(col(r, 'tp mtr', 'mtr')) || 0); }
          rows = [...lots.values()];
        } else rows = body.map(r => { const Q = byName(YJ.boot.qualities, col(r, 'quality')), Cl = byName(YJ.boot.colours, col(r, 'colour')), Ds = (YJ.boot.designs || []).find(x => x.design_no === col(r, 'design')); return { quality_id: Q ? Q.id : '?' + col(r, 'quality'), colour_id: Cl ? Cl.id : '', design_id: Ds ? Ds.id : '', mtr: C.toMtr(col(r, 'mtr')) || 0, cost_rate: money(col(r, 'cost')) || 0 }; });
        const bad = JSON.stringify(rows).includes('"?');
        if (bad) msg = 'Some names are not found in the masters (marked ?). Add them first in Settings, then import again.';
        d.__rows = rows; d.__date = '';
        d.querySelector('#impPrev').innerHTML = `${rows.length} row(s) read. ${esc(msg)}` + (rows.length ? ` <small>First: ${esc(JSON.stringify(rows[0]).slice(0, 160))}</small>` : '');
        d.querySelector('#impGo').disabled = bad || !rows.length;
      } catch (err) { d.querySelector('#impPrev').innerHTML = `<span class="yjerr">${esc(err.message || 'Could not read the file')}</span>`; }
    });
  }
  function backupView(D) {
    return `<div class="card pad"><div class="head2"><div><h3>Backup (Excel)</h3><p class="note">Every Yamuna Ji table, one sheet each, downloaded to this computer. Owner only. Scanned files are listed by name, not as data.</p></div>
      <div class="acts"><button class="b-ind" data-act="backupAll">Download backup</button></div></div>
      <p class="note">${D.tables.length} tables.</p><p class="note" id="bkProg"></p></div>`;
  }
  async function backupAll(btn) {
    await YJ.busy(btn, async () => {
      const prog = document.getElementById('bkProg');
      await YJ.lib('xlsx'); const X = window.XLSX, list = (await YJ.get('admin/backup')).tables, wb = X.utils.book_new();
      for (const [i, t] of list.entries()) {
        if (prog) prog.textContent = 'Reading ' + t + ' (' + (i + 1) + ' of ' + list.length + ')…';
        let r = await YJ.get('admin/backup/' + t), rows = r.rows;   // YJR-03: a big table comes in pages: every page is added
        for (let off = rows.length; r.more; off = rows.length) { if (prog) prog.textContent = 'Reading ' + t + ' (' + rows.length + ' rows so far)…'; r = await YJ.get('admin/backup/' + t, { offset: off }); rows = rows.concat(r.rows); }
        const cols = rows.length ? Object.keys(rows[0]) : [];
        const aoa = [cols].concat(rows.map(x => cols.map(c => x[c] == null ? '' : x[c])));
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(aoa.length ? aoa : [['(empty)']]), t.replace(/^yj_/, '').slice(0, 31));
      }
      const out = X.write(wb, { bookType: 'xlsx', type: 'array' });
      YJ.saveBlob(new Blob([out], { type: 'application/octet-stream' }), 'yamunaji-backup-' + YJ.today() + '.xlsx');
      if (prog) prog.textContent = 'Backup downloaded.';
    });
  }
})();
