/* YJ screen rights on the server. A role that has saved Yamuna Ji ticks (u.yj) may use only the routes listed here for the
   screens it ticked. Every route of every area must be listed: a route that is missing is refused (tests/yj-rights.test.mjs).
   Rule: [screens (any one of them is enough), actions (any one of them), needMoney?]
   screens: '*' = any ticked screen. actions 'admin' = only Admin / Super Admin (never given by ticks). */
import '../public/js/yj-rights.js';
export const YJR = globalThis.YJR;

const R = {};
// add(screens, 'GET', 'path path path') / add(screens, action, 'POST path, PUT path')
const add = (screens, act, routes, money) => routes.split(',').forEach(x => { const k = x.trim().replace(/\s+/g, ' '); if (k) { if (R[k]) throw new Error('YJ rights: listed twice: ' + k); R[k] = [screens.split(' '), act, !!money]; } });
const get = (screens, paths, money) => add(screens, 'v', paths.trim().split(/\s+/).map(p => 'GET ' + p).join(','), money);
const admin = routes => add('*', 'admin', routes);

/* ---- shared ---- */
get('*', 'boot next-no search ping');
add('*', 'ae', 'POST files');
get('*', 'files/:id');                                  // narrowed by what the file belongs to (fileScreens)

/* ---- dashboard, tax rules, admin panel ---- */
get('dashboard', 'dashboard');
get('settings/tax-rules', 'rules');
admin('PUT rules/settings, POST rules/tds, PUT rules/tds/:id, POST admin/users, POST admin/lock, POST admin/years/close, DELETE admin/opening/:batch');
get('settings/admin', 'admin/users admin/roles admin/lock admin/years admin/audit admin/opening');
add('settings/admin', 'a', 'POST admin/opening/:kind');
admin('GET admin/backup, GET admin/backup/:table');

/* ---- masters ---- */
get('settings/company', 'company');
add('settings/company', 'e', 'PUT company');
get('settings/parties', 'parties parties/:id party-rates');
get('settings/parties', 'parties/export', true);   // YJR-01: the export has credit limits, brokerage and opening amounts
get('*', 'parties/search');
add('settings/parties', 'a', 'POST parties, POST parties/import');
add('settings/parties', 'e', 'PUT parties/:id, PUT party-rates/:party_id');
add('settings/parties', 'd', 'POST parties/:id/active, DELETE parties/:id');
get('settings/items', 'qualities qualities/units colours designs processes');
get('settings/items settings/tax-rules', 'hsn');
add('settings/items', 'a', 'POST qualities, POST colours, POST designs, POST processes, POST hsn');
add('settings/items', 'e', 'PUT qualities/:id, PUT colours/:id, PUT designs/:id, PUT processes/:id, PUT hsn/:hsn');
add('settings/items', 'd', 'POST qualities/:id/active, POST colours/:id/active, POST designs/:id/active, POST processes/:id/active, DELETE hsn/:hsn');
admin('PUT qualities/units, PUT series/:key');
get('settings/masters', 'godowns racks banks terms series');
add('settings/masters', 'a', 'POST godowns, POST racks, POST banks');
add('settings/masters', 'e', 'PUT godowns/:id, PUT racks/:id, PUT banks/:id, PUT terms/:doc');
add('settings/masters', 'd', 'POST godowns/:id/active, POST racks/:id/active, POST banks/:id/active');
get('settings/ledgers', 'ledgers ledger-groups');
add('settings/ledgers', 'a', 'POST ledgers, POST ledger-groups');
add('settings/ledgers', 'e', 'PUT ledgers/:id, PUT ledger-groups/:id');
add('settings/ledgers', 'd', 'POST ledgers/:id/active, DELETE ledgers/:id, DELETE ledger-groups/:id');

/* ---- grey and purchase ---- */
get('fabric/grey', 'grey grey/tps grey/form grey/:id');
add('fabric/grey', 'a', 'POST grey');
add('fabric/grey', 'e', 'PUT grey/:id, POST grey/:id/rack');
add('fabric/grey', 'e', 'POST grey/:id/bill-remove', true);   // YJR-05: takes back a posted purchase bill (money)
add('fabric/grey', 'd', 'POST grey/:id/cancel');
get('purchase/bills fabric/grey', 'weaver-bills');
get('purchase/bills', 'weaver-bills/entered weaver-bills/:id');
get('purchase/bills', 'weaver-bills/tds-check', true);
add('purchase/bills', 'a', 'POST weaver-bills');
add('purchase/bills', 'e', 'PUT weaver-bills/:id');
add('purchase/bills', 'd', 'POST weaver-bills/:id/cancel');
get('purchase/returns', 'grey-returns grey-returns/lots grey-returns/lot-tps grey-returns/refs');
get('purchase/returns fabric/rfd fabric/mill-bills', 'grey-returns/:id');
add('purchase/returns', 'a', 'POST grey-returns');
add('purchase/returns', 'e', 'POST grey-returns/:id/accept');
add('purchase/returns', 'd', 'POST grey-returns/:id/cancel');

/* ---- mill, RFD, mill bills, checking ---- */
get('fabric/mill', 'mill-challans mill-challans/form mill-challans/pending mill-challans/:id');
get('fabric/mill finance/gst', 'mill-challans/itc04');
add('fabric/mill', 'a', 'POST mill-challans');
add('fabric/mill', 'e', 'PUT mill-challans/:id, POST mill-challans/:id/eway');
add('fabric/mill', 'd', 'POST mill-challans/:id/cancel');
get('fabric/rfd', 'rfd rfd/open-challans rfd/:id rfd/challan/:id');
add('fabric/rfd', 'a', 'POST rfd');
add('fabric/rfd', 'a', 'POST rfd/challan/:id/debit-note', true);
add('fabric/rfd', 'e', 'PUT rfd/:id, POST rfd/challan/:id/close');
add('fabric/rfd', 'e', 'POST rfd/challan/:id/reopen', true);   // YJR-06: owner / accountant only in the role rules; re-costs the challan (money)
add('fabric/rfd', 'd', 'POST rfd/:id/cancel', true);   // YJR-06: owner / accountant only in the role rules; cancelling re-costs the challan
add('fabric/rfd', 'd', 'POST rfd/debit-note/:id/cancel', true);
get('fabric/mill-bills', 'mill-bills mill-bills/unbilled mill-bills/:id');
add('fabric/mill-bills', 'ae', 'POST mill-bills/calc');
add('fabric/mill-bills', 'a', 'POST mill-bills');
add('fabric/mill-bills', 'e', 'PUT mill-bills/:id');
add('fabric/mill-bills', 'd', 'POST mill-bills/:id/cancel');
get('fabric/checking', 'checking checking/rolls checking/labels checking/:id');
add('fabric/checking', 'a', 'POST checking');
add('fabric/checking', 'e', 'PUT checking/:id, POST checking/cut');
add('fabric/checking', 'd', 'POST checking/:id/cancel');

/* ---- job work ---- */
get('job/out', 'job/challans job/challans/defaults job/challans/free-rolls job/challans/:id job/pending');
add('job/out', 'a', 'POST job/challans');
add('job/out', 'e', 'PUT job/challans/:id, POST job/challans/:id/eway, POST job/challans/:id/close, POST job/challans/:id/reopen');
add('job/out', 'd', 'POST job/challans/:id/cancel');
get('job/receive', 'job/receipts job/receipts/open job/receipts/:id');
add('job/receive', 'a', 'POST job/receipts');
add('job/receive', 'e', 'PUT job/receipts/:id, POST job/receipts/:id/recheck');
add('job/receive', 'd', 'POST job/receipts/:id/cancel');
get('job/bills', 'job/bills job/bills/unbilled job/bills/:id');
add('job/bills', 'ae', 'POST job/bills/preview');
add('job/bills', 'a', 'POST job/bills');
add('job/bills', 'e', 'PUT job/bills/:id');
add('job/bills', 'd', 'POST job/bills/:id/cancel');

/* ---- inventory ---- */
get('inventory/finish', 'finish');
get('inventory/finish inventory/samples inventory/stock-check', 'finish/:id');
add('inventory/finish', 'e', 'POST finish/transfer, POST finish/grade');
get('inventory/samples', 'samples samples/:id');
add('inventory/samples', 'a', 'POST samples');
add('inventory/samples', 'e', 'POST samples/:id/return');
add('inventory/samples', 'd', 'POST samples/:id/cancel');
get('inventory/stock-check', 'stock-checks stock-checks/:id');
add('inventory/stock-check', 'a', 'POST stock-checks');
add('inventory/stock-check', 'e', 'POST stock-checks/:id/scan, POST stock-checks/:id/found, POST stock-checks/:id/finish');
admin('POST stock-checks/:id/post');
get('inventory/raw', 'rm rm/:id');
add('inventory/raw', 'a', 'POST rm, POST rm/:id/moves');
add('inventory/raw', 'e', 'PUT rm/:id');

/* ---- sales ---- */
get('sales/orders sales/challans', 'sales-orders sales-orders/:id');
add('sales/orders', 'a', 'POST sales-orders');
add('sales/orders', 'e', 'PUT sales-orders/:id, POST sales-orders/:id/book, POST sales-orders/:id/unbook');
add('sales/orders', 'd', 'POST sales-orders/:id/cancel');
get('sales/challans', 'sale-challans sale-challans/:id');
get('sales/challans sales/orders', 'sale-challans/rolls');
add('sales/challans', 'a', 'POST sale-challans');
add('sales/challans', 'e', 'PUT sale-challans/:id');
add('sales/challans', 'd', 'POST sale-challans/:id/cancel');
get('sales/invoices sales/returns', 'invoices invoices/:id');
get('sales/invoices', 'invoices/unbilled-challans');
add('sales/invoices', 'ae', 'POST invoices/preview');
add('sales/invoices', 'a', 'POST invoices');
add('sales/invoices', 'e', 'POST invoices/:id/irn, POST invoices/:id/eway');
add('sales/invoices', 'd', 'POST invoices/:id/cancel');
get('sales/returns', 'credit-notes credit-notes/returnable credit-notes/:id');
add('sales/returns', 'ae', 'POST credit-notes/preview');
add('sales/returns', 'a', 'POST credit-notes');
add('sales/returns', 'e', 'POST credit-notes/:id/irn');
add('sales/returns', 'd', 'POST credit-notes/:id/cancel');

/* ---- finance ---- */
get('finance/receipts finance/cheques', 'receipts receipts/bills receipts/:id');
add('finance/receipts', 'a', 'POST receipts');
add('finance/receipts', 'e', 'PUT receipts/:id, POST receipts/:id/adjust');
add('finance/receipts', 'd', 'POST receipts/:id/cancel');
get('finance/payments finance/cheques', 'payments payments/bills payments/:id');
get('finance/payments', 'payments/debit-notes');
add('finance/payments', 'a', 'POST payments');
add('finance/payments', 'e', 'PUT payments/:id, POST payments/:id/adjust');
add('finance/payments', 'd', 'POST payments/:id/cancel');
get('finance/cheques', 'cheques');
add('finance/cheques finance/receipts finance/payments', 'e', 'POST cheques/:id/deposit, POST cheques/:id/clear, POST cheques/:id/return');
get('finance/vouchers', 'vouchers vouchers/cost-refs vouchers/:id');
add('finance/vouchers', 'a', 'POST vouchers/journal, POST vouchers/contra, POST vouchers/expense');
add('finance/vouchers', 'e', 'PUT vouchers/:id');
add('finance/vouchers', 'd', 'POST vouchers/:id/cancel');
get('finance/bank', 'bank/imports bank/imports/:id bank/reconcile bank/rules');
add('finance/bank', 'a', 'POST bank/imports');
add('finance/bank', 'e', 'POST bank/match, POST bank/lines/post, PUT bank/lines/:id, POST bank/lines/:id/ignore');
add('finance/bank', 'd', 'POST bank/lines/:id/unpost');
admin('DELETE bank/rules/:id');
get('finance/assets', 'assets');
add('finance/assets', 'a', 'POST assets');
add('finance/assets', 'e', 'PUT assets/:id, POST assets/depreciate');
add('finance/assets', 'd', 'POST assets/:id/dispose');
get('finance/outstanding', 'outstanding outstanding/statement outstanding/broker outstanding/reminder outstanding/broker-reminder followups');
add('finance/outstanding', 'a', 'POST followups');
get('finance/interest', 'interest interest/preview interest/notes/:id');
add('finance/interest', 'a', 'POST interest/notes');
admin('POST interest/notes/:id/waive');
add('finance/interest', 'd', 'POST interest/notes/:id/cancel');
get('finance/ledger', 'ledger');
add('finance/ledger', 'v', 'POST ledger/letters');
get('finance/gst', 'gst/summary gst/gstr1 gst/gstr1-json gst/gstr3b gst/2b gst/einvoice gst/itc04 gst/reversal');
add('finance/gst', 'a', 'POST gst/2b/import');
add('finance/gst', 'e', 'POST gst/2b/match');
get('finance/tds', 'tds/summary tds/deducted tds/payable tds/quarterly tds/receivable');
add('finance/tds', 'a', 'POST tds/challans, POST tds/26as');
add('finance/tds', 'a', 'POST tds/challans/:id/cancel');
get('finance/msme', 'msme');

/* ---- reports (which report groups: checked again in yj/srv/reports.js) ---- */
const REPORTS = YJR.SCREENS.filter(s => s.g === 'Reports').map(s => s.k).join(' ');
get(REPORTS, 'reports reports/:id');
get('reports/accounts', 'reports/tally');

export const RULES = R;

// does this person (perm = YJR.effective(...)) have any of the actions on any of the screens?
export function has(perm, screens, acts = 'v') {
  const list = screens === '*' ? Object.keys(perm.s) : Array.isArray(screens) ? screens : String(screens).split(' ').flatMap(k => (k === '*' ? Object.keys(perm.s) : [k]));
  return list.some(k => [...acts].some(a => (perm.s[k] || '').includes(a)));
}
// null = allowed, else why not
export function refuse(perm, method, pattern) {
  const rule = R[method + ' ' + pattern];
  if (!rule) return 'Your role has no right for this';
  if (pattern === 'boot') return null; // the screen must open even with nothing ticked (it then says so; boot sends empty lists)
  const [screens, act, money] = rule;
  if (act === 'admin') return 'Only an Admin can do this';
  // YM3: a route whose screens are all money screens (Finance, GST, TDS, invoices, bills ...) needs the money right, whatever the ticks say
  const allMoney = screens[0] !== '*' && screens.every(k => (YJR.BY[k] || {}).m === 'all');
  if ((money || allMoney) && !perm.money) return 'Your role cannot see rates and amounts';
  const list = screens[0] === '*' ? '*' : screens;
  if (has(perm, list, act)) return null;
  const names = screens[0] === '*' ? '' : screens.map(k => (YJR.BY[k] || {}).l || k).join(' / ');
  return 'Your role has no right to ' + (act === 'v' ? 'see ' : act === 'a' ? 'add in ' : act === 'e' ? 'edit in ' : act === 'd' ? 'cancel or delete in ' : 'save in ') + (names || 'Yamuna Ji');
}
// a stored file is shown only to those who may see what it is attached to
export const fileScreens = refType => ({ design: 'settings/items sales/orders sales/challans inventory/finish', purchase_bill: 'purchase/bills job/bills fabric/mill-bills', mill_bill: 'fabric/mill-bills' }[refType] || '*');
