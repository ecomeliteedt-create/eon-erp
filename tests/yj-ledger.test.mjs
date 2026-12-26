// YJ tests: ledger (Finance > Ledger). Made-up data only. Run: node tests/yj-ledger.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c('owner');

// a receivable: invoice (taxable Rs 1,00,000 + GST) on a date, and the bill it opened
async function sale(date, taxable = 10000000, customer = S.custX) {
  return yj.fx.invoice({ customer_id: customer, taxable, date });
}
// money received against a bill
async function receipt(bill_id, amount, date) {
  return yj.fx.settle({ bill_id, amount, date });
}
const ledger = (who, qs) => api('GET', 'ledger?' + qs, undefined, who);

// ---- arrival of the books: a party with entries in the last year and this year ----
const inv1 = await sale('2026-03-10', 10000000);            // last FY, Rs 1,00,000 taxable
const bill1 = await yj.q1('SELECT * FROM yj_bills WHERE doc_id=?', inv1.id);
await receipt(bill1.id, 5000000, '2026-03-25');              // Rs 50,000 received last FY
const inv2 = await sale('2026-04-12', 20000000);             // this FY, Rs 2,00,000 taxable
const bill2 = await yj.q1('SELECT * FROM yj_bills WHERE doc_id=?', inv2.id);
const part = await receipt(bill2.id, 3000000, '2026-05-02');  // Rs 30,000 part payment
const inv1Total = inv1.total, inv2Total = inv2.total;

const PATH = (o) => Object.entries(o).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
const FY = { from: '2026-04-01', to: '2026-12-25' };
const LAST = { from: '2025-04-01', to: '2026-03-31' };

await test('ledger: a party is needed (400), and an account that does not exist answers 404', async () => {
  const r = await ledger('owner', PATH(FY));
  eq(r.status, 400);
  const r2 = await ledger('owner', PATH({ party_id: 'nope_missing', ...FY }));
  eq(r2.status, 404);
  const r3 = await ledger('owner', PATH({ ledger_id: 'L_NO_SUCH', ...FY }));
  eq(r3.status, 404);
});

await test('ledger: from and to are needed, valid dates, from not after to', async () => {
  eq((await ledger('owner', PATH({ party_id: S.custX }))).status, 400);
  eq((await ledger('owner', PATH({ party_id: S.custX, from: '2026-04-01' }))).status, 400);
  eq((await ledger('owner', PATH({ party_id: S.custX, from: '2026-13-01', to: '2026-12-25' }))).status, 400);
  const r = await ledger('owner', PATH({ party_id: S.custX, from: '2026-12-25', to: '2026-04-01' }));
  eq(r.status, 400);
});

await test('ledger: godown never sees the ledger (403); viewer and sales can read it', async () => {
  eq((await ledger('godown', PATH({ party_id: S.custX, ...FY }))).status, 403);
  eq((await ledger('viewer', PATH({ party_id: S.custX, ...FY }))).status, 200);
  eq((await ledger('sales', PATH({ party_id: S.custX, ...FY }))).status, 200);
});

await test('ledger: opening = everything before the period; closing = opening + debit - credit', async () => {
  const r = (await ledger('owner', PATH({ party_id: S.custX, ...FY }))).body;
  // last FY: invoice Dr inv1Total, receipt Cr 50,000 -> opening for this FY
  eq(r.opening, inv1Total - 5000000, 'opening');
  eq(r.dr, inv2Total, 'period debit');
  eq(r.cr, 3000000, 'period credit');
  eq(r.closing, r.opening + r.dr - r.cr, 'closing arithmetic');
  eq(r.closing, inv1Total - 5000000 + inv2Total - 3000000, 'closing value');
  eq(r.n_dr, 1); eq(r.n_cr, 1);
});

await test('ledger: every row has the running balance; the last one equals the closing', async () => {
  const r = (await ledger('owner', PATH({ party_id: S.custX, ...FY }))).body;
  let run = r.opening;
  for (const row of r.rows) { run += row.dr - row.cr; eq(row.bal, run, 'running balance on ' + row.date); }
  eq(r.rows[r.rows.length - 1].bal, r.closing, 'last balance = closing');
  eq(r.rows.map(x => x.date), ['2026-04-12', '2026-05-02'], 'dates in order');
  eq(r.rows[0].vtype, 'Sales');
  eq(r.rows[1].vtype, 'Receipt');
});

await test('ledger: particulars name the other side of each entry; source document is given for click-through', async () => {
  const r = (await ledger('owner', PATH({ party_id: S.custX, ...FY }))).body;
  ok(r.rows[0].particulars.includes('Sales'), 'sales line names Sales: ' + r.rows[0].particulars);
  ok(r.rows[1].particulars.includes('Bank'), 'receipt names the bank: ' + r.rows[1].particulars);
  eq(r.rows[0].src_type, 'invoice'); eq(r.rows[0].src_id, inv2.id);
  eq(r.rows[1].src_type, 'voucher');
});

await test('ledger: the period changes the rows and the opening (this year vs last year)', async () => {
  const last = (await ledger('owner', PATH({ party_id: S.custX, ...LAST }))).body;
  eq(last.opening, 0, 'nothing before last FY');
  eq(last.rows.length, 2, 'last FY has the invoice and the receipt');
  eq(last.closing, inv1Total - 5000000);
  const all = (await ledger('owner', PATH({ party_id: S.custX, from: '2026-03-25', to: '2026-03-25' }))).body;
  eq(all.rows.length, 1); eq(all.rows[0].cr, 5000000);
  eq(all.opening, inv1Total, 'opening of a one-day period = everything before it (the invoice)');
});

await test('ledger: an empty party answers an empty ledger (no entries, nil balance)', async () => {
  await yj.c('owner').db.prepare("INSERT INTO yj_parties (id, name, is_customer, active, created_by, created_at, updated_by, updated_at) VALUES ('P_EMPTY_X','Sample Empty Customer',1,1,'t',0,'t',0)").run();
  const r = (await ledger('owner', PATH({ party_id: 'P_EMPTY_X', ...FY }))).body;
  eq(r.opening, 0); eq(r.dr, 0); eq(r.cr, 0); eq(r.closing, 0); eq(r.rows, []); eq(r.bills, []); eq(r.on_account, 0);
});

await test('ledger: bill-wise view - pending per bill, due date = bill date + credit days, adjustments listed', async () => {
  const r = (await ledger('owner', PATH({ party_id: S.custX, ...FY, bill: 1 }))).body;
  const b1 = r.bills.find(b => b.id === bill1.id), b2 = r.bills.find(b => b.id === bill2.id);
  ok(b1, 'bill of last FY still open is listed');
  eq(b1.pending, inv1Total - 5000000, 'bill 1 pending');
  eq(b1.due_date, calc.addDays('2026-03-10', b1.credit_days), 'due date');
  eq(b1.over_days, Math.max(0, calc.daysBetween(b1.due_date, '2026-12-25')), 'days over dhara');
  eq(b2.pending, inv2Total - 3000000, 'bill 2 pending after the part payment');
  eq(b2.adjustments.length, 1); eq(b2.adjustments[0].amount, 3000000); eq(b2.adjustments[0].cr, 3000000);
  eq(b2.adjustments[0].vtype, 'Receipt');
});

await test('ledger: bill-wise on-account part is nil here, and pending bills add up to the closing balance', async () => {
  const r = (await ledger('owner', PATH({ party_id: S.custX, ...FY, bill: 1 }))).body;
  const sum = r.bills.reduce((s, b) => s + (b.side === 'R' ? b.pending : -b.pending), 0);
  eq(sum + r.on_account, r.closing, 'pending + on account = closing');
  eq(r.on_account, 0, 'no on-account money');
});

await test('ledger: a settled bill leaves the bill-wise list once it is not in the period any more', async () => {
  const b = await yj.fx.invoice({ customer_id: S.custX, taxable: 500000, date: '2026-02-01' });
  const bid = (await yj.q1('SELECT id FROM yj_bills WHERE doc_id=?', b.id)).id;
  await receipt(bid, b.total, '2026-02-20');
  const r = (await ledger('owner', PATH({ party_id: S.custX, ...FY, bill: 1 }))).body;
  ok(!r.bills.some(x => x.id === bid), 'settled before the period: not listed');
  const old = (await ledger('owner', PATH({ party_id: S.custX, from: '2026-02-01', to: '2026-03-01', bill: 1 }))).body;
  ok(old.bills.some(x => x.id === bid), 'settled bill is listed in the period it was settled');
});

await test('ledger: the ledger of a system account (bank) lists the receipts that hit it', async () => {
  const r = (await ledger('owner', PATH({ ledger_id: 'L_BANK', ...FY }))).body;
  eq(r.account.type, 'ledger');
  ok(r.rows.some(x => x.src_id === part.id || x.src_type === 'voucher'), 'receipt is in the bank ledger');
  eq(r.rows.reduce((s, x) => s + x.dr, 0), r.dr);
  eq(r.closing, r.opening + r.dr - r.cr);
});

await test('ledger: opening balance of a ledger comes from its opening figure plus the earlier entries', async () => {
  await core.batch(yj.db, [core.upd(c, 'yj_ledgers', 'L_CASH', { opening_dr: 1000000, opening_cr: 0 })]);
  const r = (await ledger('owner', PATH({ ledger_id: 'L_CASH', ...FY }))).body;
  eq(r.opening, 1000000);
  eq(r.closing, 1000000);
  eq(r.rows, []);
});

await test('ledger: a supplier (weaver) account is on the payable side: bill pending shown with a credit', async () => {
  const pb = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 16000000, date: '2026-04-05' });
  const r = (await ledger('owner', PATH({ party_id: S.weaverA, ...FY, bill: 1 }))).body;
  eq(r.closing, -pb.net, 'payable: closing is a credit balance');
  const b = r.bills.find(x => x.doc_no === pb.bill_no);
  ok(b, 'weaver bill listed');
  eq(b.side, 'P'); eq(b.cr, pb.net); eq(b.dr, 0);
  eq(b.pending, pb.net);
  eq(r.bills.reduce((s, x) => s + (x.side === 'R' ? x.pending : -x.pending), 0) + r.on_account, r.closing);
});

await test('ledger: every posting balances - the ledger totals of a document are equal debit and credit', async () => {
  const dr = yj.q1('SELECT SUM(dr) AS d, SUM(cr) AS c FROM yj_gl WHERE src_type=? AND src_id=?', 'invoice', inv2.id);
  eq(dr.d, dr.c);
  eq(dr.d, inv2Total);
});

await test('ledger: cancelling a document (unpost) takes it out of the ledger and the bill list', async () => {
  const b = await yj.fx.invoice({ customer_id: S.custX, taxable: 300000, date: '2026-06-01' });
  const before = (await ledger('owner', PATH({ party_id: S.custX, ...FY }))).body.closing;
  const bid = (await yj.q1('SELECT id FROM yj_bills WHERE doc_id=?', b.id)).id;
  await core.batch(yj.db, [core.unpost(c, 'invoice', b.id), core.cancelBill(c, 'invoice', b.id)]);
  const after = (await ledger('owner', PATH({ party_id: S.custX, ...FY, bill: 1 }))).body;
  eq(after.closing, before - b.total, 'closing goes back by the cancelled invoice');
  ok(!after.bills.some(x => x.id === bid), 'cancelled bill not listed');
  eq(after.rows.some(x => x.src_id === b.id), false, 'cancelled entry not in the rows');
});

await test('ledger: a viewer cannot save a balance letter; an accountant can', async () => {
  const r = await api('POST', 'ledger/letters', { party_id: S.custX, from: '2026-04-01', to: '2026-12-25' }, 'viewer');
  eq(r.status, 403);
  const r2 = await api('POST', 'ledger/letters', { party_id: S.custX, from: '2026-04-01', to: '2026-12-25' }, 'acc');
  eq(r2.status, 200);
  eq(r2.body.letter_no.startsWith('BC/' + calc.fyOf(TODAY) + '/'), true, 'letter number of this year');
});

await test('ledger: letter needs a party and valid dates; from after to is refused', async () => {
  eq((await api('POST', 'ledger/letters', { from: '2026-04-01', to: '2026-12-25' }, 'owner')).status, 400);
  eq((await api('POST', 'ledger/letters', { party_id: S.custX, to: '2026-12-25' }, 'owner')).status, 400);
  eq((await api('POST', 'ledger/letters', { party_id: S.custX, from: '2026-12-25', to: '2026-04-01' }, 'owner')).status, 400);
});

await test('ledger: letter numbers run in order; the letter keeps the closing balance of its date; the next number is shown', async () => {
  const a = await api('POST', 'ledger/letters', { party_id: S.custX, from: '2026-04-01', to: '2026-12-25' }, 'owner');
  const b = await api('POST', 'ledger/letters', { party_id: S.custX, from: '2026-04-01', to: '2026-12-25' }, 'owner');
  eq(a.status, 200); eq(b.status, 200);
  const n1 = Number(a.body.letter_no.split('/')[2]), n2 = Number(b.body.letter_no.split('/')[2]);
  eq(n2, n1 + 1, 'consecutive numbers');
  const acc = (await ledger('owner', PATH({ party_id: S.custX, ...FY }))).body;
  eq(a.body.closing, acc.closing, 'letter closing = ledger closing');
  const nx = (await ledger('owner', PATH({ party_id: S.custX, ...FY }))).body.letter_next;
  eq(nx, 'BC/' + calc.fyOf(TODAY) + '/' + String(n2 + 1).padStart(4, '0'), 'next letter number shown');
  const row = yj.q1('SELECT * FROM yj_ledger_letters WHERE id=?', b.body.id);
  eq(row.party_id, S.custX); eq(row.closing, acc.closing); eq(row.date_to, '2026-12-25');
  ok(yj.q1("SELECT id FROM yj_audit WHERE action='add' AND tbl='yj_ledger_letters' AND row_id=?", b.body.id), 'audit row written');
});

await test('ledger: the letter does not post anything to the ledger (only the letter row and the audit row)', async () => {
  const before = yj.q1('SELECT COUNT(*) AS n FROM yj_gl').n;
  await api('POST', 'ledger/letters', { party_id: S.custX, from: '2026-04-01', to: '2026-12-25' }, 'owner');
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_gl').n, before);
});

await test('ledger: the screen answer is the same figure for the same account on repeated calls (no hidden writes)', async () => {
  const a = (await ledger('owner', PATH({ party_id: S.custX, ...FY, bill: 1 }))).body;
  const b = (await ledger('owner', PATH({ party_id: S.custX, ...FY, bill: 1 }))).body;
  eq(a, b);
});

done();
