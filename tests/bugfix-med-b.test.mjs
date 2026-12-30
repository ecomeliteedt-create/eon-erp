// Bug fixes, MED-B group (medium rows of bugs-eon-500 f06-f10). Made-up data only.
// Run: node --no-warnings tests/bugfix-med-b.test.mjs
// Server rows run through the API (harness.mjs and yj-harness.mjs). Screen rows (public/js) are checked by reading the
// pure functions from the source, or by reading the guard in the source where the screen code cannot run in Node.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
import { makeYj, core, test as ytest, eq as yeq } from './yj-harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = f => readFileSync(path.join(root, f), 'utf8');
const T = today();
const line = (pid, size, qty, loc = 'Main', extra = {}) => ({ pid, size, qty, loc, rate: 100, ...extra });
const txn = (type, no, lines, extra = {}) => ({ type, no, date: T, party: 'Test Party', status: 'ok', lines, ...extra });
const baseApp = async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('products', 'p1', { code: 'TK-1', name: 'Test Kurta', sizes: ['M', 'L'] });
  return a;
};

// ---------- F06-003: a purchase / sales order with live challans cannot be deleted (server) ----------
await test('F06-003: deleting a sales order that has a live challan is refused, the order stays', async () => {
  const a = await baseApp();
  a.seed('so', 'so1', { no: 'SO-1', date: T, party: 'Test Customer', status: 'open', lines: [line('p1', 'M', 5)] });
  a.seed('txns', 'd1', txn('out', 'D-1', [line('p1', 'M', 2)], { so: 'so1' }));
  const r = await a.write([{ col: 'so', id: 'so1', del: true }]);
  eq(r.status, 400, JSON.stringify(r.body));
  ok(/challan\(s\) against it/.test(r.body.error.message), r.body.error.message);
  ok(a.doc('so', 'so1'), 'order still there');
});
await test('F06-003: deleting a purchase order that has a live challan is refused', async () => {
  const a = await baseApp();
  a.seed('po', 'po1', { no: 'PO-1', date: T, party: 'Test Vendor', status: 'open', lines: [line('p1', 'M', 5)] });
  a.seed('txns', 'g1', txn('in', 'G-1', [line('p1', 'M', 3)], { po: 'po1' }));
  const r = await a.write([{ col: 'po', id: 'po1', del: true }]);
  eq(r.status, 400, JSON.stringify(r.body));
  ok(a.doc('po', 'po1'), 'order still there');
});
await test('F06-003: a cancelled challan does not block the delete; an order with no challan is deleted', async () => {
  const a = await baseApp();
  a.seed('so', 'so2', { no: 'SO-2', date: T, party: 'Test Customer', status: 'open', lines: [line('p1', 'M', 5)] });
  a.seed('txns', 'd2', txn('out', 'D-2', [line('p1', 'M', 1)], { so: 'so2', status: 'cancelled' }));
  eq((await a.write([{ col: 'so', id: 'so2', del: true }])).status, 200, 'cancelled challan does not count');
  a.seed('so', 'so3', { no: 'SO-3', date: T, party: 'Test Customer', status: 'open', lines: [line('p1', 'M', 5)] });
  eq((await a.write([{ col: 'so', id: 'so3', del: true }])).status, 200, 'no challan: deleted');
});

// ---------- F06-002, F06-004, F06-006, F07-003/004/005, F08-001..004: screen code (source checks) ----------
await test('F06-002: the client "already received" check compares with the old line quantity too (entry.js)', async () => {
  const s = src('public/js/entry.js');
  ok(/oldQ\[k\] \|\| 0\)/.test(s) && /now\[k\] \|\| 0\) < dn\[k\] && \(now\[k\] \|\| 0\) < \(oldQ\[k\]/.test(s), 'the low test uses oldQ');
});
await test('F06-004: pick list only for an open sales order, and pickList() refuses other statuses (entry.js)', async () => {
  const s = src('public/js/entry.js');
  ok(/kind === 'so' && t\.status === 'open'\) A\.push\(\['pick'/.test(s), 'button shown only when open');
  ok(/function pickList\(o\) \{\n  if \(o\.status !== 'open'\) return toast/.test(s), 'pickList refuses');
});
await test('F06-006: a sales order hides Rate and Amount without the "see prices" right (entry.js)', async () => {
  const s = src('public/js/entry.js');
  ok(/kind === 'so' \? seeMoney \/\* F06-006/.test(s), 'sr uses seeMoney for so');
});
await test('F07-003: a failed bulk import names the last item saved and counts only saved groups (views.js)', async () => {
  const s = src('public/js/views.js');
  ok(/lastOk = String\(part\[i\]\.code \|\| ''\)/.test(s), 'retry records the saved code');
  ok(/n -= part\.length - i;/.test(s), 'unsaved groups come off the count');
  ok(/Last item saved: \$\{lastOk\}/.test(s), 'message names the last item');
});
await test('F07-004: a count with more than 3000 differing SKUs is refused with a clear message (views.js)', async () => {
  const s = src('public/js/views.js');
  ok(/if \(lines\.length > 3000\) return \$\('cErr'\)\.textContent = `Count is too large/.test(s), 'message before posting');
});
await test('F07-005: changing the count facility asks first when counts exist (views.js)', async () => {
  const s = src('public/js/views.js');
  ok(/\$\('cFac'\)\.onchange = async \(\) => \{ const prev[\s\S]*confirm2\('Change facility\?'/.test(s), 'confirm before clearing');
});
await test('F08-001: the dashboard receipts bars take purchase returns off (reports.js)', async () => {
  const s = src('public/js/reports.js');
  ok(/inM\[kk\] \+= sgnOf\(x\) \* x\.q/.test(s), 'signed');
});
await test('F08-002: dashboard dead-stock last sale uses the same facilities as the report (reports.js)', async () => {
  const s = src('public/js/reports.js');
  ok(/saleAf = fac \? \[fac\] : myFacs \|\| null/.test(s) && /if \(saleAf && !saleAf\.includes\(l\.loc\)\) return;/.test(s), 'filtered by facility');
});
await test('F08-003: a staff member low-stock test uses their own stock (reports.js)', async () => {
  const s = src('public/js/reports.js');
  ok(/fac \? q : myFacs \? Math\.min\(freeQty\(o\.k\), q\) : freeQty\(o\.k\)/.test(s), 'min with own stock');
});
await test('F08-004: customer-wise sales chart uses units when there is no money right (reports.js)', async () => {
  const s = src('public/js/reports.js');
  ok(/v: seeMoney \? r\[5\] : r\[2\]/.test(s) && /money: seeMoney \? 1 : 0/.test(s), 'bars follow seeMoney');
});

// ---------- F10-001: interest per day at the rate in force that day (core.js, pure functions) ----------
await test('F10-001: a rate change is dated; days before it keep the old rate (core.js intFac)', () => {
  const code = ['const DN', 'const agRates', 'const intFac']
    .map(k => src('public/js/core.js').split('\n').find(l => l.includes(k))).join('\n');
  const mk = settings => new Function('AG', 'agRate', code + '\nreturn { dayNo, intFac };')(() => settings, () => settings.rate ?? 1.5);
  // no history: one rate, as before (Rs 10,000 at 3% for 60 days = 10000 * 3 * 60 / 3000 = 600)
  const flat = mk({ rate: 3 });
  eq(10000 * flat.intFac(flat.dayNo('2026-01-01'), flat.dayNo('2026-03-02')), 600, 'flat rate');
  // history: 1.5% from 2026-01-01, 3% from 2026-02-01 (30 days each). A piece in stock 1 Jan to 3 Mar:
  // 31 days at 1.5% (Jan, first days to 1 Feb) is 31 days: 31*1.5 + 30*3 (Feb) + 1*3 (1-2 Mar) => 46.5+90+3
  const h = mk({ rate: 3, rates: [{ from: '0001-01-01', rate: 1.5 }, { from: '2026-02-01', rate: 3 }] });
  const f = h.intFac(h.dayNo('2026-01-01'), h.dayNo('2026-03-03'));
  eq(Math.round(10000 * f * 1000) / 1000, Math.round(10000 * (31 * 1.5 + 28 * 3 + 2 * 3) / 3000 * 1000) / 1000, 'piece sold/held across a change');
  // a piece in stock only in January is charged at 1.5% in full, even though the rate was changed in February
  eq(Math.round(10000 * h.intFac(h.dayNo('2026-01-05'), h.dayNo('2026-01-15'))), Math.round(10000 * 10 * 1.5 / 3000), 'January piece keeps 1.5%');
  eq(h.intFac(h.dayNo('2026-01-10'), h.dayNo('2026-01-10')), 0, 'no days, no interest');
});

// ---------- F09-004: yj expense voucher with a TDS section and no party (server; F09-005 skipped, see the report) ----------
const yj = await makeYj();
const D1 = '2026-05-10';
await ytest('F09-004: an expense with a TDS section and no party is refused, nothing is saved', async () => {
  const before = yj.q1("SELECT COUNT(*) AS n FROM yj_vouchers WHERE narration='TDS no party'").n;
  const r = await yj.api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.FREIGHT, taxable: 100000, gst_bp: 0, paid: 'paid', paid_ledger_id: core.LED.CASH, tds_section: '194C', narration: 'TDS no party' });
  yeq(r.status, 400, JSON.stringify(r.body));
  ok(/Pick the party/.test(r.body.error.message), r.body.error.message);
  yeq(yj.q1("SELECT COUNT(*) AS n FROM yj_vouchers WHERE narration='TDS no party'").n, before);
});
await ytest('F09-004: the same expense with a party still deducts TDS (regression)', async () => {
  const r = await yj.api('POST', 'vouchers/expense', { date: D1, expense_ledger_id: core.LED.FREIGHT, party_id: yj.S.millM1, taxable: 100000, gst_bp: 0, paid: 'credit', tds_section: '194C', bill_no: 'TDS-OK-1', narration: 'TDS with party' });
  yeq(r.status, 200, JSON.stringify(r.body));
});
// ---------- F10-003, F10-005: the reminder text (yj outstanding-interest, server) ----------
const D0 = '2026-01-01', D_PAY120 = '2026-05-01';
const invoice = () => yj.fx.invoice({ customer_id: yj.S.custX, taxable: 10000000, gst_bp: 0, date: D0, credit_days: 90, interest_bp: 150, broker_id: yj.S.brokerP });
await ytest('F10-003: with no overdue bill, the due reminder does not ask for an overdue amount of Rs 0.00', async () => {
  const inv = await invoice();
  const n = await yj.api('POST', 'interest/notes', { party_id: yj.S.custX, date: D_PAY120, bill_ids: [inv.bill_id] }, 'acc');
  yeq(n.status, 200, JSON.stringify(n.body));
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 10000000, date: D_PAY120 }); // the bill is paid; only the note is open
  const r = await yj.api('GET', 'outstanding/reminder?party_id=' + yj.S.custX + '&tone=due&lang=en&asOn=' + D_PAY120);
  yeq(r.status, 200, JSON.stringify(r.body));
  ok(!/send the overdue amount/.test(r.body.text), 'no overdue-amount request');
  ok(/debit note of .* is payable/.test(r.body.text), 'the note is named as payable');
});

await ytest('F10-005: after an interest note, the due reminder says the billed interest and the unbilled interest separately', async () => {
  const inv = await invoice();
  const n = await yj.api('POST', 'interest/notes', { party_id: yj.S.custX, date: D_PAY120, bill_ids: [inv.bill_id], remarks: 'Sample note' }, 'acc');
  yeq(n.status, 200, JSON.stringify(n.body));
  const r = await yj.api('GET', 'outstanding/reminder?party_id=' + yj.S.custX + '&tone=due&lang=en&asOn=' + D_PAY120);
  yeq(r.status, 200, JSON.stringify(r.body));
  ok(!/comes to Rs 0\.00 till today/.test(r.body.text), 'no "comes to Rs 0.00" while the note holds the interest');
  ok(/is on the debit note; interest not yet billed:/.test(r.body.text), 'billed and unbilled are stated');
});
done();
