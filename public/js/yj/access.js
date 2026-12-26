/* ---------- YJ: screen rights in the app (only for a role that has saved Yamuna Ji ticks: boot.user.perm) ----------
   The server refuses anything not ticked (yj/perm.js); this hides the buttons that would be refused.
   A button belongs to the screen it is on (or the popup it is in); some buttons make something on another screen. */
(function () {
  'use strict';
  const YJ = window.YJ;
  const perm = () => (YJ.boot && YJ.boot.user && YJ.boot.user.perm) || null;
  const has = (screen, acts) => { const p = perm(); if (!p) return true; const list = screen === 'reports' ? Object.keys(p).filter(k => k.startsWith('reports/')) : String(screen).split(' '); return list.some(k => [...acts].some(a => (p[k] || '').includes(a))); };
  YJ.see = route => has(route, 'v');

  /* screen of the page, or of the popup / action that was last used */
  const pageScreen = () => { const raw = location.hash.replace(/^#yamuna\/?/, '').split('?')[0].replace(/\/+$/, '') || 'dashboard'; const p = raw.split('/'); return p[0] === 'reports' ? 'reports' : p.slice(0, 2).join('/'); };
  let ctx = null;
  // YJ.run('x.y') from another screen: which screen it belongs to, and the right it needs
  const AREA = { grey: 'fabric/grey', grey_lot: 'fabric/grey', mill_challan: 'fabric/mill', weaver_bill: 'purchase/bills', debit_note: 'purchase/returns', rfd: 'fabric/rfd', rfd_receipt: 'fabric/rfd', mill_bill: 'fabric/mill-bills',
    checking: 'fabric/checking', job_challan: 'job/out', job: 'job/receive', job_receipt: 'job/receive', jobber_bill: 'job/bills', roll: 'inventory/finish', sample: 'inventory/samples', sales_order: 'sales/orders', sale_challan: 'sales/challans',
    invoice: 'sales/invoices', credit_note: 'sales/returns', receipt: 'finance/receipts', payment: 'finance/payments', journal: 'finance/vouchers', contra: 'finance/vouchers', expense: 'finance/vouchers', interest_note: 'finance/interest',
    outstanding: 'finance/outstanding', party: 'settings/parties', ledger: 'finance/ledger' };
  const RUN = { 'party.ledger': ['finance/ledger', 'v'], 'party.edit': ['settings/parties', 'e'], 'weaver_bill.attach': ['purchase/bills', 'a'], 'rfd.receive': ['fabric/rfd', 'a'], 'checking.start': ['fabric/checking', 'a'], 'job.receive': ['job/receive', 'a'] };
  const runRule = name => RUN[name] || [AREA[name.split('.')[0]], /\.new$/.test(name) ? 'a' : 'v'];

  /* buttons by data-act: 'a' add, 'e' edit, 'd' cancel / delete, 'x' Admin only. 'screen:a' = a right on another screen. */
  const ANY = { new: 'a', edit: 'e', save: 'ae', cancel: 'd', del: 'd' };
  const BY = {
    'settings/admin': { newUser: 'x', editUser: 'x', tog: 'x', lockSave: 'x', lockOpen: 'x', closeYear: 'x', reverse: 'x', backupAll: 'x', openImport: 'a', save: 'a' },
    'settings/tax-rules': { addTds: 'x', save: 'x' },
    'fabric/grey': { lotnew: 'a', lotedit: 'e', attach: 'purchase/bills:a', mill: 'fabric/mill:a', millnew: 'fabric/mill:a', unbill: 'e' },
    'inventory/finish': { challan: 'sales/challans:a', job: 'job/out:a', sample: 'inventory/samples:a', transfer: 'e', grade: 'e' },
    'inventory/samples': { return: 'e', sale: 'sales/challans:a', challan: 'sales/challans:a' },
    'inventory/stock-check': { start: 'a', fix: 'e', finish: 'e', rm: 'e', post: 'x' },
    'inventory/raw': { newItem: 'a', in: 'a', out: 'a', inward: 'a', issue: 'a', add: 'a', adj: 'x' },
    'job/out': { newOut: 'a', recv: 'job/receive:a', close: 'e', reopen: 'e', eway: 'e' },
    'job/receive': { newRecv: 'a', recv: 'a', recheck: 'e' },
    'job/bills': { newBill: 'a' },
    'settings/items': { toggle: 'd', units: 'x', terms: 'e', 'rack-new': 'a' },
    'settings/ledgers': { toggle: 'd' },
    'settings/masters': { toggle: 'd', units: 'x', terms: 'e', 'rack-new': 'a' },
    'settings/parties': { toggle: 'd', imp: 'a', go: 'a', ledger: 'finance/ledger:v', wa: 'finance/ledger:v' },
    'fabric/mill-bills': { newbill: 'a', billfor: 'a', pay: 'finance/payments:a', reproc: 'fabric/mill:a' },
    'fabric/checking': { start: 'a', cut: 'e' },
    'fabric/mill': { millnew: 'a', receive: 'fabric/rfd:a', eway: 'e' },
    'fabric/rfd': { receive: 'a', close: 'e', reopen: 'e', dn: 'a', dncancel: 'd', outward: 'fabric/mill:v' },
    'finance/outstanding': { rcpt: 'finance/receipts finance/payments:a', ledger: 'finance/ledger:v', fu: 'a' },
    'finance/interest': { note: 'a', waive: 'x', rcpt: 'finance/receipts:a', ledger: 'finance/ledger:v' },
    'purchase/bills': { attach: 'a', new: 'a' },
    'purchase/returns': { accept: 'e' },
    'finance/receipts': { interest: 'finance/interest:a', dep: 'e', ret: 'e', clear: 'e' },
    'finance/payments': { interest: 'finance/interest:a', dep: 'e', ret: 'e', clear: 'e' },
    'finance/cheques': { dep: 'finance/cheques finance/receipts finance/payments:e', ret: 'finance/cheques finance/receipts finance/payments:e', clear: 'finance/cheques finance/receipts finance/payments:e' },
    'sales/invoices': { irn: 'e', irnsave: 'e', eway: 'e', ewaysave: 'e', cn: 'sales/returns:a' },
    'sales/returns': { irn: 'e', irnsave: 'e' },
    'sales/orders': { neworder: 'a', book: 'e', unbook: 'e', unbookone: 'e', cancelorder: 'd', makech: 'sales/challans:a', newch: 'sales/challans:a', editch: 'sales/challans:e', cancelch: 'sales/challans:d', inv: 'sales/invoices:a' },
    'sales/challans': { newch: 'a', editch: 'e', cancelch: 'd', inv: 'sales/invoices:a', makech: 'a' },
    'finance/gst': { upload: 'a', match: 'e', enter: 'purchase/bills:a' },
    'finance/tds': { challan: 'a', up26: 'a', upload: 'a' },
    'finance/msme': { pay: 'finance/payments:a' },
    'finance/vouchers': { jnew: 'a', cnew: 'a', enew: 'a', cancelv: 'd' },
    'finance/bank': { upload: 'a', automatch: 'e', post: 'e', ignore: 'e', unpost: 'd' },
    'finance/assets': { anew: 'a', aedit: 'e', dep: 'e', dispose: 'd' },
    reports: { tally: 'reports/accounts:v', tallycsv: 'reports/accounts:v' }
  };
  function allowed(act, screen) {
    const r = (BY[screen] && BY[screen][act]) || ANY[act];
    if (!r) return true;
    if (r === 'x') return false;
    const i = r.lastIndexOf(':');
    return i < 0 ? has(screen, r) : has(r.slice(0, i), r.slice(i + 1));
  }

  function sweep() {
    if (!perm()) return;
    const roots = [document.getElementById('v-yamuna'), ...document.querySelectorAll('dialog.yjdlg')];
    roots.forEach(root => { if (!root) return; const scr = root.dataset.scr || pageScreen();
      root.querySelectorAll('button[data-act]').forEach(b => { const no = !allowed(b.dataset.act, scr); if (no) { b.hidden = true; b.style.display = 'none'; b.dataset.noright = '1'; } else if (b.dataset.noright) { b.hidden = false; b.style.display = ''; delete b.dataset.noright; } }); });
  }
  new MutationObserver(sweep).observe(document.body, { childList: true, subtree: true });

  // the screen the next popup belongs to: the popup clicked in, else the page
  document.addEventListener('click', e => { const d = e.target.closest && e.target.closest('dialog.yjdlg'); ctx = d ? d.dataset.scr || null : null; }, true);
  addEventListener('hashchange', () => { ctx = null; });

  const dialog = YJ.dialog, run = YJ.run;
  YJ.dialog = function (html, o) { const d = dialog(html, o); if (perm()) { d.dataset.scr = ctx || pageScreen(); sweep(); } return d; };
  YJ.run = function (name, args) {
    if (!perm()) return run(name, args);
    const [screen, act] = runRule(name);
    if (screen) { if (!has(screen, act)) { YJ.toast('Your role has no right for this.'); return undefined; } ctx = screen; }
    return run(name, args);
  };
  // "may this person change anything here" (the screens ask before drawing their buttons)
  YJ.canWrite = () => (perm() ? has(ctx || pageScreen(), 'aed') : !!(YJ.boot && YJ.boot.user.write));
})();
