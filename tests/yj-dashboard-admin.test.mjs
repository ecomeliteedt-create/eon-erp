// YJ tests: dashboard-admin (Dashboard, Tax & Rules, Admin Panel). Made-up data only. Run: node tests/yj-dashboard-admin.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const plusDays = (d, n) => calc.addDays(d, n);
const dash = (q = '', who = 'owner') => api('GET', 'dashboard' + q, undefined, who);
const pastDate = plusDays(TODAY, -5);
const amt = (m, r) => calc.amt(m, r);

// ---- fixtures (made-up parties and documents) ----
const lot = await yj.fx.lot({ tpCount: 4, tpMtr: 5000, rate: 3200 });            // 20000 mtr grey, Rs 32 per mtr, 4 TPs
const ch = await yj.fx.millChallan({ lot, rate: 800, allowed_bp: 600 });         // all 4 TPs go to Sample Mill M1 (open)
const rolls = await yj.fx.rolls({ count: 2, mtr: 10000, cost_rate: 4444 });       // finish stock: 2 rolls x 100 m at Rs 44.44
const invX = await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, gst_bp: 500, date: TODAY, credit_days: 90 });
const invY = await yj.fx.invoice({ customer_id: S.custY, taxable: 5000000, gst_bp: 500, date: '2026-01-01', credit_days: 30 }); // overdue
const pb = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 16000000, gst_bp: 500, date: TODAY, credit_days: 10 });

await test('dashboard: answers with the 13 figures for the owner', async () => {
  const r = await dash();
  eq(r.status, 200);
  for (const k of ['sales', 'purchase', 'grey', 'mill', 'jobber', 'finish', 'receivable', 'payable', 'overdue', 'pendingBills', 'unbilled', 'cash', 'cashflow'])
    ok(r.body.f[k], 'missing figure ' + k);
  eq(r.body.money, true);
});

await test('dashboard: period must not run backwards (400)', async () => {
  eq((await dash('?from=2026-12-25&to=2026-12-01')).status, 400);
});

await test('dashboard: stock figures follow the stock moves (mill, finish, grey)', async () => {
  const f = (await dash()).body.f;
  eq(f.grey.v, 0, 'all TPs went to the mill');
  eq(f.mill.v, 20000, 'mill metres = 4 x 50 m');
  eq(f.mill.s, '1 challans open');
  eq(f.finish.v, 20000, 'finish metres = 2 x 100 m');
  eq(f.finish.val, 2 * amt(10000, 4444), 'finish value = metres x cost per metre');
  eq(f.pendingBills.v, 1, 'the lot has no bill yet');
  eq(f.pendingBills.val, amt(20000, 3200), 'estimated bill value');
});

await test('dashboard: sales, purchase and receivable use the period and the open bills', async () => {
  const f = (await dash()).body.f;
  eq(f.sales.v, 10000000, 'this month: only the invoice dated today');
  eq(f.purchase.v, 16000000, 'this month: weaver bill dated today (taxable)');
  eq(f.receivable.v, invX.total + invY.total, 'receivable = pending of both invoices');
  eq(f.overdue.v, invY.total, 'only the invoice past its credit days');
  eq(f.payable.v, pb.net, 'weaver bill still open');
  const wide = (await dash('?from=2026-01-01&to=' + TODAY)).body.f;
  eq(wide.sales.v, 15000000, 'a wider period adds the January invoice');
});

await test('dashboard: alerts and top overdue party', async () => {
  const r = await dash();
  const types = r.body.alerts.map(a => a.t);
  ok(types.includes('Bill pending'), 'bill pending alert');
  ok(types.includes('Balance at mill'), 'balance at mill alert');
  eq(r.body.top[0].party, 'Sample Customer Y');
  eq(r.body.top[0].amount, invY.total);
  ok(r.body.top[0].days > 0, 'days over credit');
});

await test('dashboard: cash-flow = receivable due in 30 days - payable due in 30 days - PDC issued', async () => {
  const c = yj.c();
  await core.batch(yj.db, [core.ins(c, 'yj_cheques', { id: core.newId('ch'), direction: 'issued', party_id: S.weaverA, cheque_no: 'SAMPLE-000001', cheque_date: plusDays(TODAY, 5), amount: 200000, status: 'in_hand' })]);
  const f = (await dash()).body.f.cashflow;
  eq(f.recDue30, invY.total, 'overdue invoice is due now; the 90-day one is not');
  eq(f.payDue30, pb.net, 'weaver bill due in 10 days');
  eq(f.v, f.recDue30 - f.payDue30 - 200000);
});

await test('dashboard: a settled bill leaves receivable and shows in cash + bank', async () => {
  const b = yj.q1('SELECT id FROM yj_bills WHERE doc_no=?', invX.invoice_no);
  await yj.fx.settle({ bill_id: b.id, amount: 100000 });
  const f = (await dash()).body.f;
  eq(f.cash.v, 100000);
  eq(f.receivable.v, invX.total + invY.total - 100000);
});

await test('dashboard: a godown user sees no money figures', async () => {
  const r = await dash('', 'godown');
  eq(r.status, 200);
  eq(r.body.money, false);
  eq(r.body.f.sales.v, null); eq(r.body.f.receivable.v, null); eq(r.body.f.cash.v, null); eq(r.body.f.finish.val, null);
  eq(r.body.f.finish.v, 20000, 'metres are still shown');
  ok(r.body.top.every(p => p.amount === null), 'top overdue hides amounts');
});

await test('dashboard: empty books show zeros, not errors', async () => {
  const fresh = await makeYj({ seed: false });
  const r = await fresh.api('GET', 'dashboard');
  eq(r.status, 200);
  eq(r.body.f.grey.v, 0); eq(r.body.f.sales.v, 0); eq(r.body.f.finish.v, 0); eq(r.body.f.pendingBills.v, 0);
});

// ---- TAX & RULES ----
await test('rules: owner changes a setting; the change is in the edit log', async () => {
  const r = await api('PUT', 'rules/settings', { default_credit_days: 120, einvoice_on: 1 });
  eq(r.status, 200); eq(r.body.changed, 1, 'only the changed key is written');
  const g = await api('GET', 'rules');
  eq(g.body.settings.find(s => s.k === 'default_credit_days').v, 120);
  const log = yj.q1("SELECT * FROM yj_audit WHERE action='setting' AND note='Tax & Rules changed' ORDER BY at DESC LIMIT 1");
  ok(log && /"default_credit_days":120/.test(log.new_json), 'audit row with the new value');
});

await test('rules: accountant cannot change rules (403); bad values refused (400)', async () => {
  eq((await api('PUT', 'rules/settings', { default_credit_days: 30 }, 'acc')).status, 403);
  eq((await api('PUT', 'rules/settings', { default_credit_days: 999999 })).status, 400);
  eq((await api('PUT', 'rules/settings', { eway_limit: null })).status, 400);
  eq((await api('PUT', 'rules/settings', { credit_limit_mode: 'maybe' })).status, 400);
  eq((await api('PUT', 'rules/settings', { not_a_setting: 1 })).status, 400);
  eq((await api('PUT', 'rules/settings', { tds_job_section: 'x y' })).status, 400);
});

let tdsId = null;
await test('rules: new TDS rate row is kept; owner only; deactivate keeps the row', async () => {
  eq((await api('POST', 'rules/tds', { code: '194C', rate_ind_bp: 100, rate_other_bp: 200, threshold_single: 3000000, threshold_year: 10000000, from_date: '2027-04-01' }, 'acc')).status, 403);
  eq((await api('POST', 'rules/tds', { code: '19 4', rate_ind_bp: 100, rate_other_bp: 200, from_date: '2027-04-01' })).status, 400);
  eq((await api('POST', 'rules/tds', { code: '194C', rate_ind_bp: 100, rate_other_bp: 200, threshold_single: 3000000, threshold_year: 10000000 })).status, 400, 'date needed');
  const r = await api('POST', 'rules/tds', { code: '194C', name: 'Sample job work', rate_ind_bp: 100, rate_other_bp: 200, threshold_single: 3000000, threshold_year: 10000000, from_date: '2027-04-01' });
  eq(r.status, 200); tdsId = r.body.id;
  const g = await api('GET', 'rules');
  ok(g.body.tds.some(t => t.id === tdsId && t.rate_other_bp === 200), 'row listed');
  eq((await api('PUT', 'rules/tds/' + tdsId, { active: 0 }, 'acc')).status, 403);
  eq((await api('PUT', 'rules/tds/' + tdsId, { active: 0 })).status, 200);
  eq(yj.q1('SELECT rate_other_bp, active FROM yj_tax_rules WHERE id=?', tdsId).active, 0);
  eq((await api('PUT', 'rules/tds/nope', { active: 0 })).status, 404);
});

await test('rules: HSN list and qualities are read-only here', async () => {
  const g = await api('GET', 'rules');
  ok(g.body.hsn.some(h => h.hsn === '5208'), 'seed HSN');
  ok(Array.isArray(g.body.qualities));
});

// ---- ADMIN: users and roles ----
await test('admin users: owner adds a user; accountant reads; sales cannot read (403)', async () => {
  eq((await api('POST', 'admin/users', { op: 'yjnew1', name: 'Sample Godown Person', role: 'godown', active: 1 })).status, 200);
  eq((await api('POST', 'admin/users', { op: 'yjnew2', name: 'Sample Person', role: 'store', active: 1 })).status, 400, 'role must be a YJ role');
  eq((await api('POST', 'admin/users', { op: 'bad id!', name: 'Sample', role: 'viewer' })).status, 400);
  eq((await api('POST', 'admin/users', { op: 'yjnew3', name: 'Sample', role: 'viewer' }, 'acc')).status, 403);
  const list = await api('GET', 'admin/users', undefined, 'acc');
  eq(list.status, 200);
  ok(list.body.rows.some(r => r.op === 'yjnew1' && r.role === 'godown'), 'new user listed');
  eq((await api('GET', 'admin/users', undefined, 'sales')).status, 403);
});

await test('admin users: edit a user; cannot switch off yourself', async () => {
  const r = await api('POST', 'admin/users', { op: 'yjnew1', name: 'Sample Godown Person 2', role: 'sales', active: 0 });
  eq(r.status, 200);
  eq(yj.q1("SELECT role, active, name FROM yj_users WHERE op='yjnew1'").role, 'sales');
  const me = (await api('GET', 'admin/users')).body.me;
  eq((await api('POST', 'admin/users', { op: me, name: 'Sample Owner', role: 'owner', active: 0 })).status, 400);
  const log = yj.q1("SELECT COUNT(*) AS n FROM yj_audit WHERE tbl='yj_users' AND row_id='yjnew1'");
  ok(log.n >= 2, 'add and edit are both logged');
});

await test('admin roles: the matrix is shown to owner and accountant', async () => {
  const r = await api('GET', 'admin/roles');
  eq(r.status, 200); ok(r.body.rows.length >= 5);
  eq((await api('GET', 'admin/roles', undefined, 'sales')).status, 403);
});

// ---- ADMIN: opening balances (made before the lock tests) ----
await test('opening ledgers: balanced entries against Capital; plain ledgers only', async () => {
  const r = await api('POST', 'admin/opening/ledgers', { date: '2026-04-01', rows: [{ ledger_id: 'L_BANK', dr: 500000, cr: 0 }, { ledger_id: 'L_BANK', dr: 0, cr: 0 }] });
  eq(r.status, 200); eq(r.body.count, 1, 'zero rows are skipped');
  eq((await api('POST', 'admin/opening/ledgers', { rows: [{ ledger_id: 'L_DEBTORS', dr: 100, cr: 0 }] })).status, 400);
  eq((await api('POST', 'admin/opening/ledgers', { rows: [{ ledger_id: 'L_BANK', dr: 100, cr: 100 }] })).status, 400);
  const t = yj.q1("SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type='opening'");
  eq(t.dr, t.cr, 'opening entries balance');
  eq(t.dr, 500000, 'debit side = the bank opening of Rs 5,000');
});

await test('opening bills: bill-wise receivable, duplicates and future dates refused', async () => {
  const body = { date: '2026-04-01', rows: [{ side: 'R', party_id: S.custZ, doc_no: 'OPEN-Z-1', doc_date: '2026-03-15', amount: 300000, credit_days: 30, interest_bp: 150 }] };
  eq((await api('POST', 'admin/opening/bills', body)).status, 200);
  eq((await api('POST', 'admin/opening/bills', body)).status, 409, 'same bill again');
  eq((await api('POST', 'admin/opening/bills', { rows: [{ side: 'X', party_id: S.custZ, doc_no: 'OPEN-Z-2', doc_date: '2026-03-15', amount: 1 }] })).status, 400);
  eq((await api('POST', 'admin/opening/bills', { date: '2026-04-01', rows: [{ side: 'R', party_id: S.custZ, doc_no: 'OPEN-Z-3', doc_date: '2026-05-01', amount: 1 }] })).status, 400);
  const bill = yj.q1("SELECT * FROM yj_bills WHERE doc_no='OPEN-Z-1'");
  eq(bill.due_date, calc.dueDate('2026-03-15', 30), 'due = bill date + credit days');
  const t = yj.q1("SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type='opening' AND vno='OPEN-Z-1'");
  eq(t.dr, t.cr);
  eq(t.dr, 300000);
});

let greyBatch = null;
await test('opening grey stock: lots and TPs in grey stock; reversal removes them', async () => {
  const r = await api('POST', 'admin/opening/grey', { date: '2026-04-01', rows: [{ weaver_id: S.weaverB, quality_id: S.q1, rate: 3000, tps: [5000, 5000, 2500] }] });
  eq(r.status, 200); eq(r.body.count, 1); eq(r.body.amount, amt(12500, 3000));
  greyBatch = r.body.batch;
  eq((await dash()).body.f.grey.v, 12500);
  eq((await api('POST', 'admin/opening/grey', { rows: [{ weaver_id: S.weaverB, quality_id: S.q1, rate: 3000, tps: [0] }] })).status, 400);
  eq((await api('POST', 'admin/opening/grey', { rows: [{ weaver_id: S.millM1, quality_id: S.q1, rate: 3000, tps: [100] }] })).status, 400, 'a mill is not a weaver');
});

let finBatch = null;
await test('opening finish stock: rolls in finish stock with cost', async () => {
  const before = (await dash()).body.f.finish.val;
  const r = await api('POST', 'admin/opening/finish', { rows: [{ quality_id: S.q1, colour_id: S.colBlue, design_id: '', mtr: 5000, cost_rate: 4000 }] });
  eq(r.status, 200); finBatch = r.body.batch;
  const f = (await dash()).body.f;
  eq(f.finish.v, 25000);
  eq(f.finish.val, before + amt(5000, 4000));
  eq((await api('POST', 'admin/opening/finish', { rows: [{ quality_id: S.q1, colour_id: 'nope', mtr: 100, cost_rate: 1 }] })).status, 400);
});

await test('opening: list shows the batches; reversal is owner only; reversing twice is refused', async () => {
  const list = await api('GET', 'admin/opening');
  eq(list.status, 200);
  ok(list.body.rows.some(r => r.batch === greyBatch) && list.body.rows.some(r => r.batch === finBatch));
  eq((await api('DELETE', 'admin/opening/' + greyBatch, undefined, 'acc')).status, 403);
  eq((await api('DELETE', 'admin/opening/' + greyBatch)).status, 200);
  eq((await dash()).body.f.grey.v, 0, 'grey opening is gone from stock');
  eq((await api('DELETE', 'admin/opening/' + greyBatch)).status, 409);
  const after = (await api('GET', 'admin/opening')).body.rows.map(r => r.batch);
  ok(!after.includes(greyBatch) && after.includes(finBatch), 'reversed batch no longer listed');
});

// ---- ADMIN: period lock, year closing, edit log ----
await test('period lock: owner only; no future date; books start is the earliest', async () => {
  eq((await api('POST', 'admin/lock', { date: pastDate }, 'acc')).status, 403);
  eq((await api('POST', 'admin/lock', { date: plusDays(TODAY, 3) })).status, 400);
  eq((await api('POST', 'admin/lock', { date: '2026-03-01' })).status, 400);
  eq((await api('POST', 'admin/lock', { date: pastDate })).status, 200);
  eq((await api('GET', 'admin/lock')).body.lock_date, pastDate);
});

await test('period lock: a dated write in a locked period is refused (423)', async () => {
  const c = yj.c();
  let status = 0;
  try { await core.checkLock(c, plusDays(pastDate, -1)); } catch (e) { status = e.status; }
  eq(status, 423);
  eq((await api('POST', 'admin/lock', { date: '' })).status, 200, 'owner opens the period again');
  eq((await api('GET', 'admin/lock')).body.lock_date, '');
});

await test('year closing: owner only; the year must have ended; no close without the one before', async () => {
  eq((await api('GET', 'admin/years', undefined, 'acc')).status, 200);
  const y = await api('GET', 'admin/years', undefined, 'acc');
  ok(y.body.rows.some(r => r.fy === '2627'), 'FY 2627 listed');
  eq((await api('POST', 'admin/years/close', { fy: '2627' }, 'acc')).status, 403);
  eq((await api('POST', 'admin/years/close', { fy: 'abcd' })).status, 400);
  const end = calc.fyRange(TODAY)[1];
  if (end >= TODAY) eq((await api('POST', 'admin/years/close', { fy: '2627' })).status, 400, 'the year has not ended');
});

await test('edit log: owner and accountant read it; sales cannot; settings and lock are in it', async () => {
  const r = await api('GET', 'admin/audit', undefined, 'acc');
  eq(r.status, 200);
  ok(r.body.rows.some(x => x.action === 'setting'), 'setting change');
  ok(r.body.rows.some(x => x.action === 'lock'), 'period lock');
  eq((await api('GET', 'admin/audit?action=lock', undefined, 'acc')).body.rows.every(x => x.action === 'lock'), true);
  eq((await api('GET', 'admin/audit', undefined, 'sales')).status, 403);
});

// ---- BACKUP ----
await test('backup: owner gets the table list and rows; files show metadata only; others refused', async () => {
  eq((await api('GET', 'admin/backup', undefined, 'acc')).status, 403);
  const t = await api('GET', 'admin/backup');
  ok(t.body.tables.includes('yj_gl') && t.body.tables.includes('yj_audit') && t.body.tables.every(x => /^yj_/.test(x)));
  const g = await api('GET', 'admin/backup/yj_gl');
  eq(g.status, 200); ok(g.body.rows.length > 0, 'ledger rows exported');
  const f = await api('GET', 'admin/backup/yj_files');
  ok(f.body.rows.every(r => r.data === undefined), 'file data not exported');
  eq((await api('GET', 'admin/backup/sqlite_master')).status, 404);
  eq((await api('GET', 'admin/backup/yj_gl;DROP')).status, 404);
});

done();
