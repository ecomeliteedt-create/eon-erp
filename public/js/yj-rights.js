/* ---------- Yamuna Ji screen rights: the one list of screens, used by the role editor, the Yamuna Ji app and the server ----------
   A role keeps them as  yj: { money: true|false, s: { 'sales/orders': 'vaed', ... } }  (v View, a Add, e Edit, d Delete / cancel).
   A role with no `yj` has never been set: it works as before (see yj/index.js). Loaded by the page and imported by the server
   (yj/perm.js), so it only puts one object on globalThis.
   m: 'all'   = the whole screen is money: nothing of it without "See rates & amounts"
      'write' = can be seen without it (rates and amounts left out), but adding or changing needs it */
(function () {
  'use strict';
  // [group, key, label, actions, money]
  const LIST = [
    ['Dashboard', 'dashboard', 'Dashboard', 'v'],
    ['Sales', 'sales/orders', 'Sales Orders', 'vaed', 'write'], ['Sales', 'sales/challans', 'Sale Challans', 'vaed'], ['Sales', 'sales/invoices', 'Sales Invoices (Tax Invoice)', 'vaed', 'all'], ['Sales', 'sales/returns', 'Sale Returns / Credit Note', 'vaed', 'all'],
    ['Purchase', 'purchase/bills', 'Pending Weaver Bills', 'vaed', 'write'], ['Purchase', 'purchase/returns', 'Grey Return / Debit Note', 'vaed', 'write'],
    ['Fabric Process', 'fabric/grey', 'Weaver Inward & Gray Stock', 'vaed'], ['Fabric Process', 'fabric/mill', 'Mill Outward Challans', 'vaed'], ['Fabric Process', 'fabric/rfd', 'RFD Fabric & Processing', 'vaed'], ['Fabric Process', 'fabric/mill-bills', 'Mill Bills', 'vaed', 'all'], ['Fabric Process', 'fabric/checking', 'Checking / Grading', 'vaed'],
    ['Job Work', 'job/out', 'Job Out', 'vaed'], ['Job Work', 'job/receive', 'Job Receive', 'vaed'], ['Job Work', 'job/bills', 'Jobber Bills', 'vaed', 'all'],
    ['Inventory', 'inventory/raw', 'Raw Material', 'vae'], ['Inventory', 'inventory/finish', 'Finish Goods: Stock', 've'], ['Inventory', 'inventory/samples', 'Finish Goods: Sample / Approval', 'vaed'], ['Inventory', 'inventory/stock-check', 'Finish Goods: Physical Stock Check', 'vae'],
    ['Finance', 'finance/receipts', 'Receipts', 'vaed', 'all'], ['Finance', 'finance/payments', 'Payments', 'vaed', 'all'], ['Finance', 'finance/vouchers', 'Journal / Contra / Expense', 'vaed', 'all'], ['Finance', 'finance/bank', 'Bank Import', 'vaed', 'all'], ['Finance', 'finance/outstanding', 'Outstanding (उघराणी)', 'va', 'all'], ['Finance', 'finance/interest', 'Interest', 'vad', 'all'], ['Finance', 'finance/ledger', 'Ledger', 'v', 'all'], ['Finance', 'finance/cheques', 'PDC / Cheque Register', 've', 'all'], ['Finance', 'finance/assets', 'Fixed Assets', 'vaed', 'all'], ['Finance', 'finance/gst', 'GST', 'vae', 'all'], ['Finance', 'finance/tds', 'TDS', 'va', 'all'], ['Finance', 'finance/msme', 'MSME', 'v', 'all'],
    ['Reports', 'reports/stock', 'Stock reports', 'v'], ['Reports', 'reports/purchase', 'Purchase reports', 'v'], ['Reports', 'reports/mill', 'Mill / Job reports', 'v'], ['Reports', 'reports/sales', 'Sales reports', 'v'], ['Reports', 'reports/outstanding', 'Outstanding reports', 'v', 'all'], ['Reports', 'reports/accounts', 'Accounts reports and Tally export', 'v', 'all'], ['Reports', 'reports/gst', 'GST reports', 'v', 'all'], ['Reports', 'reports/tds', 'TDS reports', 'v', 'all'], ['Reports', 'reports/mis', 'MIS reports', 'v', 'all'],
    ['Settings', 'settings/company', 'Company Profile', 've', 'write'], ['Settings', 'settings/parties', 'Party Master', 'vaed', 'write'], ['Settings', 'settings/items', 'Item Masters', 'vaed', 'write'], ['Settings', 'settings/ledgers', 'Ledger & Groups', 'vaed', 'write'], ['Settings', 'settings/masters', 'Other Masters', 'vaed', 'write'], ['Settings', 'settings/tax-rules', 'Tax & Rules', 'v'], ['Settings', 'settings/admin', 'Admin Panel', 'va', 'all']
  ];
  const SCREENS = LIST.map(([g, k, l, a, m]) => ({ g, k, l, a, m: m || '' }));
  const BY = {}; SCREENS.forEach(s => { BY[s.k] = s; });
  const order = (acts, allowed) => 'vaed'.split('').filter(x => allowed.includes(x) && String(acts || '').includes(x)).join('');
  // a stored value in one fixed shape: known screens and actions only; any action brings View with it
  function clean(yj) {
    const s = {}, from = yj && yj.s && typeof yj.s === 'object' ? yj.s : {};
    SCREENS.forEach(x => { let v = order(from[x.k], x.a); if (v && !v.includes('v')) v = 'v' + v; if (v) s[x.k] = v; });
    return { money: !!(yj && yj.money), s };
  }
  // what the ticks really give: without "See rates & amounts" money screens are off and 'write' screens are view only
  function effective(yj, viewOnly) {
    const c = clean(yj), s = {};
    SCREENS.forEach(x => { let v = c.s[x.k] || ''; if (!v) return; if (!c.money && x.m === 'all') return; if (viewOnly || (!c.money && x.m === 'write')) v = 'v'; s[x.k] = v; });
    return { money: c.money, s };
  }
  // the same access a role that was never set has today: as Accountant (everything but the owner-only actions), or look only
  const asToday = viewOnly => { const s = {}; SCREENS.forEach(x => { if (viewOnly && x.g === 'Settings') return; s[x.k] = viewOnly ? 'v' : x.a; }); return { money: true, s }; };
  const reportKey = group => 'reports/' + ({ 'Mill / Job': 'mill' }[group] || String(group).toLowerCase());
  globalThis.YJR = { SCREENS, BY, GROUPS: [...new Set(SCREENS.map(x => x.g))], clean, effective, asToday, reportKey };
})();
