// YJ bug regressions: Finance and Reports (ledger card, rotation, interest report, Tally groups, leap-day compare).
// Made-up data only. Run: node tests/yj-bugs-finance-reports.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const q1 = (sql, ...a) => yj.q1(sql, ...a);

await test('YJF rotation: the Rotation column is in times (0.67x), not 100 times that', async () => {
  // 100.00 m in finish stock from 2026-10-01; 50.00 m sold in November; nothing came in during November
  const rolls = await yj.fx.rolls({ count: 1, mtr: 10000, date: '2026-10-01' });
  const c = yj.c();
  await core.batch(yj.db, [core.move(c, { date: '2026-11-10', item_type: 'roll', item_id: rolls[0].id, from: 'finish', to: 'sold', mtr: 5000,
    quality_id: S.q1, doc_type: 'sale_challan', doc_id: 'sc-probe-1', doc_no: 'SC-PROBE-1' })]);
  const r = await api('GET', 'reports/rotation?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(r.status, 200);
  const row = r.body.rows.find(x => x.quality_id === S.q1);
  ok(row, 'row for quality q1');
  // opening 100 m, closing 50 m -> average 75 m; sold 50 m -> 0.67 times. The column is shown as value / 100.
  eq(row.rot, 67, 'rotation value stored as times x 100 (0.67 times shows as 0.67)');
});

await test('YJF ledger report: Closing card in a period with no entries shows the balance brought forward, not 0', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, date: '2026-10-05' });
  const led = await api('GET', `ledger?party_id=${S.custZ}&from=2026-12-01&to=2026-12-31`, undefined, 'owner');
  eq(led.status, 200);
  eq(led.body.rows.length, 0, 'no entries in December');
  ok(led.body.closing === inv.total, 'ledger screen closing equals the invoice total');
  const r = await api('GET', `reports/ledger?party=${S.custZ}&from=2026-12-01&to=2026-12-31`, undefined, 'owner');
  eq(r.status, 200);
  const closing = r.body.cards.find(k => k.l === 'Closing');
  eq(closing.v, led.body.closing, 'report Closing card matches the ledger closing balance');
});

await test('YJF interest report: interest already charged on a debit note is not shown as due again', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 2000000, date: '2026-06-01', credit_days: 30, interest_bp: 150 });
  const note = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: '2026-12-20', bill_ids: [inv.bill_id], remarks: 'probe' }, 'acc');
  eq(note.status, 200);
  const scr = await api('GET', `interest?party_id=${S.custX}&asOn=2026-12-20`, undefined, 'owner');
  eq(scr.body.kpi.due, 0, 'Interest screen: nothing left to bill after the note');
  const r = await api('GET', `reports/interest?party=${S.custX}&from=2026-06-01&to=2026-12-20`, undefined, 'owner');
  eq(r.status, 200);
  const due = r.body.cards.find(k => k.l === 'Interest Due');
  eq(due.v, scr.body.kpi.due, 'Interest Due card matches the interest screen (interest not yet billed)');
});

await test('YJF Tally export: a weaver or mill is a Sundry Creditors ledger, not Sundry Debtors', async () => {
  const x = await api('GET', `reports/tally?from=2026-01-01&to=2026-12-31&format=xml`, undefined, 'owner');
  eq(x.status, 200);
  const name = q1('SELECT name FROM yj_parties WHERE id=?', S.weaverA).name;
  const m = new RegExp('<LEDGER NAME="' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '" ACTION="Create"><PARENT>([^<]*)</PARENT>').exec(x.body.text || x.body.xml || JSON.stringify(x.body));
  ok(m, 'weaver ledger found in the Tally file');
  eq(m[1], 'Sundry Creditors', 'parent group of a weaver');
});

await test('YJF report compare: a leap day last year is not an invalid date (2028-02-29 compares with 2027-02-28)', async () => {
  const r = await api('GET', 'reports/customer-sales?from=2028-02-01&to=2028-02-29&compare=1', undefined, 'owner');
  eq(r.status, 200);
  eq(r.body.cmpTotals.lyTo, '2027-02-28', 'last year end date');
  eq(r.body.cmpTotals.lyFrom, '2027-02-01', 'last year start date');
});

await test('YJF payment edit: the debit note already used by this payment is offered again in the list', async () => {
  const pb = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 1000000, date: '2026-11-01' });
  const dnId = core.newId('dn');
  await core.batch(yj.db, [core.ins(yj.c(), 'yj_debit_notes', { id: dnId, dn_no: 'DN-PROBE-1', date: '2026-11-02', party_id: S.weaverA, kind: 'rate', total: 200000,
    cancelled: 0, status: 'posted' })]);
  const p = await api('POST', 'payments', { date: '2026-12-10', party_id: S.weaverA, mode: 'neft', amount: 100000, bank_id: S.bank, cheque_no: 'UTR-PROBE-1',
    debit_note_id: dnId, bills: [{ bill_id: pb.bill_id, pay: 100000, dn: 200000 }] });
  eq(p.status, 200);
  const list = await api('GET', `payments/debit-notes?party_id=${S.weaverA}&voucher_id=${p.body.id}`, undefined, 'owner');
  eq(list.status, 200);
  const d = list.body.rows.find(x => x.id === dnId);
  ok(d, 'the debit note used by this payment is listed while editing it');
  eq(d.left, 200000, 'left for this payment = its own use added back');
});

await test('YJF statement: interest already billed on an interest debit note is not added again to the payable total', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 3000000, date: '2026-05-01', credit_days: 30, interest_bp: 150 });
  const note = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: '2026-12-20', bill_ids: [inv.bill_id], remarks: 'probe stmt' }, 'acc');
  eq(note.status, 200);
  const st = await api('GET', `outstanding/statement?party_id=${S.custX}&asOn=2026-12-20`, undefined, 'owner');
  eq(st.status, 200);
  const billRow = st.body.bills.find(b => b.id === inv.bill_id);
  eq(billRow ? billRow.interest : 0, 0, 'the billed invoice carries no interest still to bill');
  eq(st.body.totals.interest, 0, 'statement interest total = not yet billed');
  eq(st.body.totals.payable, st.body.totals.pending, 'payable = pending bills (the note is already in pending)');
});

await test('YJF cheque return: a bounced cheque whose receipt sits in a locked period is refused (the locked entry must not change)', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 1500000, date: '2026-09-01' });
  const r = await yj.api('POST', 'receipts', { date: '2026-11-10', party_id: S.custX, mode: 'cheque', cheque_no: 'CHQ-PROBE-LK', cheque_date: '2026-11-10', bank_id: S.bank,
    amount: inv.total, bills: [{ bill_id: inv.bill_id, adj: inv.total }] }, 'owner');
  eq(r.status, 200);
  const ck = q1('SELECT id FROM yj_cheques WHERE voucher_id=?', r.body.id);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '2026-11-30')]);
  const before = q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_type='voucher' AND src_id=?", r.body.id).n;
  const ret2 = await yj.api('POST', 'cheques/' + ck.id + '/return', { return_date: '2026-12-10', reason: 'Funds short', bank_charges: 0 }, 'owner');
  eq(ret2.status, 423, 'returning a cheque of a locked receipt is refused');
  eq(q1('SELECT status FROM yj_vouchers WHERE id=?', r.body.id).status, 'posted', 'receipt still posted');
  eq(q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_type='voucher' AND src_id=?", r.body.id).n, before, 'ledger lines of the locked receipt unchanged');
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '2000-01-01')]);
});

await test('YJF expense report: the Biggest Head line shows the rupee amount (Rs 5,000.00 for Rs 5,000)', async () => {
  const c = yj.c();
  await core.batch(yj.db, [core.post(c, { date: '2026-12-03', vtype: 'Journal', vno: 'JV-PROBE-EXP', src_type: 'voucher', src_id: 'vc-probe-exp', narration: 'probe expense',
    lines: [{ ledger: core.LED.FREIGHT, dr: 500000, cr: 0 }, { ledger: core.LED.BANK, dr: 0, cr: 500000 }] })]);
  const r = await api('GET', 'reports/expense?from=2026-12-01&to=2026-12-31', undefined, 'owner');
  eq(r.status, 200);
  const big = r.body.cards.find(k => k.l === 'Biggest Head');
  ok(big, 'biggest head card');
  eq(big.s, '5000.00', 'amount under the biggest head');
});

done();
