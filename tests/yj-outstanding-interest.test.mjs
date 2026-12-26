// YJ tests: outstanding-interest (Outstanding, Interest, interest debit notes, follow-ups). Made-up data only.
// Run: node tests/yj-outstanding-interest.test.mjs
import { makeYj, core, calc, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { S } = yj;
const ms = (r) => (r.body && r.body.error ? r.body.error.message : '');
const sumDrCr = (src, id) => yj.q1("SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl WHERE src_type=? AND src_id=?", src, id);
const settingSet = async (k, v) => { const c = yj.c(); await core.batch(yj.db, [core.setSetting(c, k, v)]); };

// dates used by the tests (explicit, so nothing depends on today)
const D0 = '2026-01-01';      // invoice date; credit 90 days -> due 2026-04-01
const D_PAY120 = '2026-05-01'; // 120 days after the invoice: 30 days late
const plusDays = (d, n) => calc.addDays(d, n);

// ---- a receivable invoice of Rs 1,00,000 (no GST) for customer X at 1.5% per month, dhara 90 days ----
async function invoice100k(date = D0, extra = {}) {
  return yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, gst_bp: 0, date, credit_days: 90, interest_bp: 150, broker_id: S.brokerP, ...extra });
}

await test('outstanding: bill due date = bill date + credit days, pending = bill - receipts', async () => {
  const inv = await invoice100k(D0);
  const pay = await yj.fx.settle({ bill_id: inv.bill_id, amount: 2000000, date: plusDays(D0, 10) });
  const r = await yj.api('GET', 'outstanding?asOn=' + D_PAY120);
  eq(r.status, 200);
  const row = r.body.rows.find(x => x.id === inv.bill_id);
  ok(row, 'bill listed');
  eq(row.due_date, plusDays(D0, 90));
  eq(row.pending, 8000000);
  eq(row.settled, 2000000);
  eq(row.over, calc.daysBetween(plusDays(D0, 90), D_PAY120));
  eq(Number.isInteger(row.pending), true);
  ok(pay.id);
});

await test('outstanding: ageing buckets count from the BILL DATE, not from the due date', async () => {
  const inv = await invoice100k(D0);           // 120 days old on D_PAY120
  const r = await yj.api('GET', 'outstanding?asOn=' + D_PAY120);
  const row = r.body.rows.find(x => x.id === inv.bill_id);
  eq(row.days, 120);
  eq(row.bucket, '90+');
  const young = await invoice100k(plusDays(D_PAY120, -20), { taxable: 100 });  // 20 days old
  const r2 = await yj.api('GET', 'outstanding?asOn=' + D_PAY120);
  eq(r2.body.rows.find(x => x.id === young.bill_id).bucket, '0-30');
});

await test('interest: Rs 1,00,000 at 1.5% per month, paid on day 120 (30 days after the due date) = Rs 1,500', async () => {
  const inv = await invoice100k(D0);
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 10000000, date: D_PAY120 });
  const r = await yj.api('GET', 'interest?asOn=' + D_PAY120 + '&party_id=' + S.custX);
  eq(r.status, 200);
  const row = r.body.rows.find(x => x.bill_id === inv.bill_id);
  ok(row, 'bill is on the interest screen');
  eq(row.days, 30);
  eq(row.interest, 150000);
  eq(row.unbilled, 150000);
  eq(row.status, 'To bill');
  eq(row.paid_on, D_PAY120);
});

await test('interest: a part payment on day 100 recalculates interest on the reduced balance', async () => {
  const inv = await invoice100k(D0);
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 5000000, date: plusDays(D0, 100) });   // day 100: Rs 50,000 paid
  const r = await yj.api('GET', 'interest?asOn=' + plusDays(D0, 120) + '&party_id=' + S.custX);
  const row = r.body.rows.find(x => x.bill_id === inv.bill_id);
  // 10 days on Rs 1,00,000 (Rs 500) + 20 days on Rs 50,000 (Rs 500)
  eq(row.interest, 100000);
  eq(row.pending, 5000000);
});

await test('interest: rate typed on the screen replaces the party rate (2 x 1.5% = 3% gives double)', async () => {
  const inv = await invoice100k(D0);
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 10000000, date: D_PAY120 });
  const r = await yj.api('GET', 'interest?asOn=' + D_PAY120 + '&party_id=' + S.custX + '&rate_bp=300');
  const row = r.body.rows.find(x => x.bill_id === inv.bill_id);
  eq(row.rate_bp, 300);
  eq(row.interest, 300000);
});

await test('interest note: posts a balanced entry (Dr customer, Cr interest income) and a receivable bill that is not overdue', async () => {
  const inv = await invoice100k(D0);
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 10000000, date: D_PAY120 });
  const r = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: [inv.bill_id], remarks: 'Sample note' }, 'acc');
  eq(r.status, 200, ms(r));
  eq(r.body.amount, 150000);
  eq(r.body.gst, 0);
  eq(r.body.total, 150000);
  const t = sumDrCr('interest_note', r.body.id);
  eq(t.dr, t.cr);
  eq(t.dr, 150000);
  const il = yj.q1("SELECT SUM(cr) AS cr FROM yj_gl WHERE src_type='interest_note' AND src_id=? AND ledger_id='L_INTEREST_INCOME'", r.body.id);
  eq(il.cr, 150000);
  const bill = yj.q1("SELECT * FROM yj_bills WHERE doc_type='interest_note' AND doc_id=?", r.body.id);
  eq(bill.amount, 150000);
  eq(bill.side, 'R');
  const list = await yj.api('GET', 'outstanding?asOn=' + D_PAY120);
  const nrow = list.body.rows.find(x => x.id === bill.id);
  eq(nrow.overdue, 0, 'interest note is not an overdue bill');
  eq(nrow.over_days, 0);
  eq(nrow.interest, 0);
  eq(list.body.rows.filter(x => x.is_note === 1 && x.overdue === 1).length, 0, 'no interest note is marked overdue');
  eq(list.body.kpi.overdue, list.body.rows.filter(x => x.side === 'R' && x.overdue === 1).reduce((t, x) => t + x.pending, 0), 'overdue KPI = overdue bills only');
  const note = await yj.api('GET', 'interest/notes/' + r.body.id);
  eq(note.status, 200);
  eq(note.body.lines.length, 1);
  eq(note.body.lines[0].interest, 150000);
  eq(note.body.note.note_no.startsWith('YJ-INT-'), true);
});

await test('interest note: the same interest is not charged twice; second note has nothing to bill', async () => {
  const inv = await invoice100k(D0);
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 10000000, date: D_PAY120 });
  const a = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: [inv.bill_id] });
  eq(a.status, 200, ms(a));
  const again = await yj.api('GET', 'interest?asOn=' + D_PAY120 + '&party_id=' + S.custX);
  const row = again.body.rows.find(x => x.bill_id === inv.bill_id);
  eq(row.unbilled, 0);
  eq(row.status, 'Debit note made');
  eq(row.note_no, a.body.note_no);
  const b = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: [inv.bill_id] });
  eq(b.status, 400);
  ok(/No interest is due/.test(ms(b)), ms(b));
});

await test('interest note: GST on interest from the setting (intra-state 18% = CGST 9 + SGST 9), entry still balances', async () => {
  await settingSet('interest_gst_bp', 1800);
  try {
    const inv = await invoice100k(D0);
    await yj.fx.settle({ bill_id: inv.bill_id, amount: 10000000, date: D_PAY120 });
    const r = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: [inv.bill_id] });
    eq(r.status, 200, ms(r));
    eq(r.body.amount, 150000);
    eq(r.body.gst, 27000);
    eq(r.body.total, 177000);
    const t = sumDrCr('interest_note', r.body.id);
    eq(t.dr, t.cr);
    eq(t.dr, 177000);
    const cg = yj.q1("SELECT SUM(cr) AS cr FROM yj_gl WHERE src_type='interest_note' AND src_id=? AND ledger_id='L_CGST_OUT'", r.body.id);
    eq(cg.cr, 13500);
  } finally { await settingSet('interest_gst_bp', 0); }
});

await test('interest note: waive (owner only, reason needed) reverses postings and the bill; charged interest stays settled', async () => {
  const inv = await invoice100k(D0);
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 10000000, date: D_PAY120 });
  const n = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: [inv.bill_id] });
  eq(n.status, 200, ms(n));
  const acc = await yj.api('POST', 'interest/notes/' + n.body.id + '/waive', { reason: 'Sample reason' }, 'acc');
  eq(acc.status, 403, 'accountant cannot waive');
  const noReason = await yj.api('POST', 'interest/notes/' + n.body.id + '/waive', {});
  eq(noReason.status, 400);
  const w = await yj.api('POST', 'interest/notes/' + n.body.id + '/waive', { reason: 'Sample: long customer' });
  eq(w.status, 200, ms(w));
  eq(yj.q1("SELECT status FROM yj_interest_notes WHERE id=?", n.body.id).status, 'waived');
  eq(yj.q1("SELECT COUNT(*) AS k FROM yj_gl WHERE src_type='interest_note' AND src_id=?", n.body.id).k, 0);
  eq(yj.q1("SELECT cancelled FROM yj_bills WHERE doc_type='interest_note' AND doc_id=?", n.body.id).cancelled, 1);
  const again = await yj.api('GET', 'interest?asOn=' + D_PAY120 + '&party_id=' + S.custX);
  const row = again.body.rows.find(x => x.bill_id === inv.bill_id);
  eq(row.unbilled, 0, 'waived interest is not charged again');
  eq(row.status, 'Waived');
  const twice = await yj.api('POST', 'interest/notes/' + n.body.id + '/waive', { reason: 'again' });
  eq(twice.status, 409);
});

await test('interest note: cancel (accountant) puts the interest back to be billed; a receipt against the note blocks it', async () => {
  const inv = await invoice100k(D0);
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 10000000, date: D_PAY120 });
  const n = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: [inv.bill_id] });
  const bill = yj.q1("SELECT id FROM yj_bills WHERE doc_type='interest_note' AND doc_id=?", n.body.id);
  await yj.fx.settle({ bill_id: bill.id, amount: 50000, date: D_PAY120 });
  const blocked = await yj.api('POST', 'interest/notes/' + n.body.id + '/cancel', {});
  eq(blocked.status, 409, 'money received against the note');
  const inv2 = await invoice100k(D0, { credit_days: 90 });
  await yj.fx.settle({ bill_id: inv2.bill_id, amount: 10000000, date: D_PAY120 });
  const n2 = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: [inv2.bill_id] });
  eq(n2.status, 200, ms(n2));
  const c2 = await yj.api('POST', 'interest/notes/' + n2.body.id + '/cancel', { reason: 'typed by mistake' }, 'acc');
  eq(c2.status, 200, ms(c2));
  const after = await yj.api('GET', 'interest?asOn=' + D_PAY120 + '&party_id=' + S.custX);
  const row = after.body.rows.find(x => x.bill_id === inv2.bill_id);
  eq(row.unbilled, 150000, 'interest is billable again after cancel');
  eq(row.status, 'To bill');
});

await test('interest: party with interest switched off is never charged (custZ has no interest)', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 10000000, gst_bp: 0, date: D0, credit_days: 30, interest_bp: 150 });
  const r = await yj.api('GET', 'interest?asOn=' + D_PAY120 + '&party_id=' + S.custZ);
  const row = r.body.rows.find(x => x.bill_id === inv.bill_id);
  ok(row, 'bill still shown');
  eq(row.interest, 0);
  eq(row.status, 'Interest off');
  const n = await yj.api('POST', 'interest/notes', { party_id: S.custZ, date: D_PAY120, bill_ids: [inv.bill_id] });
  eq(n.status, 400);
  ok(/not applicable/.test(ms(n)), ms(n));
});

await test('interest note: a closed period (lock date) refuses the note with 423', async () => {
  const inv = await invoice100k(D0);
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 10000000, date: D_PAY120 });
  await settingSet('lock_date', '2026-06-30');
  try {
    const r = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: [inv.bill_id] });
    eq(r.status, 423);
  } finally { await settingSet('lock_date', ''); }
});

await test('interest note: bad input is refused (party, date, bills)', async () => {
  const r1 = await yj.api('POST', 'interest/notes', { date: D_PAY120, bill_ids: ['x'] });
  eq(r1.status, 400);
  const r2 = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: 'not-a-date', bill_ids: ['x'] });
  eq(r2.status, 400);
  const r3 = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: [] });
  eq(r3.status, 400);
  const r4 = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: ['NO_SUCH_BILL'] });
  eq(r4.status, 400);
});

await test('roles: godown cannot see Outstanding or Interest; sales can read but not make a note; viewer reads only', async () => {
  eq((await yj.api('GET', 'outstanding', null, 'godown')).status, 403);
  eq((await yj.api('GET', 'interest', null, 'godown')).status, 403);
  eq((await yj.api('GET', 'outstanding', null, 'sales')).status, 200);
  eq((await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: ['x'] }, 'sales')).status, 403);
  eq((await yj.api('POST', 'interest/notes', { party_id: S.custX, date: D_PAY120, bill_ids: ['x'] }, 'viewer')).status, 403);
  eq((await yj.api('GET', 'outstanding', null, 'viewer')).status, 200);
  eq((await yj.api('POST', 'followups', { party_id: S.custX, date: D0, note: 'x' }, 'viewer')).status, 403);
});

await test('statement: pending, interest and on-account are shown apart; payable = pending + interest - on account', async () => {
  const inv = await invoice100k(D0);
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 2000000, date: plusDays(D0, 5) });
  // money received but not adjusted to a bill: a receipt with no allocation
  const c = yj.c();
  await core.batch(yj.db, [core.ins(c, 'yj_vouchers', { id: 'V_onacc1', vtype: 'receipt', voucher_no: 'RC-T-ONACC', date: D0, party_id: S.custX, bank_ledger_id: core.LED.BANK, mode: 'neft', amount: 300000, status: 'posted' })]);
  const r = await yj.api('GET', 'outstanding/statement?party_id=' + S.custX + '&asOn=' + D_PAY120);
  eq(r.status, 200, ms(r));
  const row = r.body.bills.find(x => x.id === inv.bill_id);
  eq(row.pending, 8000000);
  const sumOf = (f) => r.body.bills.reduce((t, x) => t + f(x), 0);
  eq(r.body.totals.onacc, 300000);
  eq(r.body.totals.pending, sumOf(x => x.pending));
  eq(r.body.totals.interest, sumOf(x => x.interest));
  eq(r.body.totals.payable, r.body.totals.pending + r.body.totals.interest - 300000);
  eq(r.body.totals.overdue, sumOf(x => x.overdue ? x.pending : 0));
  eq(r.body.totals.age.reduce((a, b) => a + b, 0), r.body.totals.pending);
  eq(row.interest > 0, true);
  const list = await yj.api('GET', 'outstanding?asOn=' + D_PAY120);
  eq(list.body.kpi.onacc_rec >= 300000, true);
});

await test('broker-wise: bills grouped by party for the broker; direct bills apart', async () => {
  const inv = await invoice100k(D0);
  const direct = await yj.fx.invoice({ customer_id: S.custY, taxable: 5000000, gst_bp: 0, date: D0, credit_days: 60, interest_bp: 150 });
  const b = await yj.api('GET', 'outstanding/broker?broker_id=' + S.brokerP + '&asOn=' + D_PAY120);
  eq(b.status, 200, ms(b));
  ok(b.body.parties.some(p => p.rows.some(r => r.id === inv.bill_id)));
  ok(!b.body.parties.some(p => p.rows.some(r => r.id === direct.bill_id)), 'direct bill not under the broker');
  const d = await yj.api('GET', 'outstanding/broker?asOn=' + D_PAY120);
  ok(d.body.direct === true);
  ok(d.body.parties.some(p => p.rows.some(r => r.id === direct.bill_id)));
});

await test('reminder text: 3 tones in Hindi and English, numbers match the statement', async () => {
  const inv = await invoice100k(D0);
  const hi = await yj.api('GET', 'outstanding/reminder?party_id=' + S.custX + '&tone=final&lang=hi&asOn=' + D_PAY120);
  eq(hi.status, 200, ms(hi));
  ok(hi.body.text.includes('आख़िरी reminder'), 'final tone in Hindi');
  ok(hi.body.text.includes('दिन ऊपर'), 'days over shown');
  const en = await yj.api('GET', 'outstanding/reminder?party_id=' + S.custX + '&tone=final&lang=en&asOn=' + D_PAY120);
  ok(en.body.text.includes('Final reminder'), 'final tone in English');
  ok(en.body.text.includes(inv.invoice_no), 'bill number listed');
  const soft = await yj.api('GET', 'outstanding/reminder?party_id=' + S.custX + '&tone=soft&lang=en&asOn=' + D_PAY120);
  ok(soft.body.text.includes('account statement'), 'soft tone');
  const due = await yj.api('GET', 'outstanding/reminder?party_id=' + S.custX + '&tone=due&lang=en&asOn=' + D_PAY120);
  ok(due.body.text.includes('this week'), 'due tone');
  eq(typeof due.body.phone, 'string');
  const brk = await yj.api('GET', 'outstanding/broker-reminder?broker_id=' + S.brokerP + '&lang=en&asOn=' + D_PAY120);
  ok(brk.body.text.includes('Sample Customer X'), 'broker text lists its parties');
});

await test('payable: MSME supplier near 45 days (written agreement) is flagged; no agreement = 15 days', async () => {
  const c = yj.c();
  await core.batch(yj.db, [core.upd(c, 'yj_parties', S.weaverB, { msme: 1, msme_agreement: 1 })]);
  const pb = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverB, taxable: 10000000, gst_bp: 0, date: calc.addDays(D0, 0), credit_days: 30 });
  const r = await yj.api('GET', 'outstanding?asOn=' + calc.addDays(D0, 40));
  const row = r.body.rows.find(x => x.id === pb.bill_id);
  eq(row.msme_limit, 45);
  eq(row.msme_left, 5);
  eq(row.msme_near, 1);
  eq(r.body.kpi.msme_near >= 1, true);
  await core.batch(yj.db, [core.upd(c, 'yj_parties', S.weaverB, { msme_agreement: 0 })]);
  const r2 = await yj.api('GET', 'outstanding?asOn=' + calc.addDays(D0, 10));
  const row2 = r2.body.rows.find(x => x.id === pb.bill_id);
  eq(row2.msme_limit, 15);
  eq(row2.msme_left, 5);
});

await test('follow-up notes: saved with the promise date and listed for the party; validation', async () => {
  const bad = await yj.api('POST', 'followups', { party_id: S.custX, date: D0, note: '' });
  eq(bad.status, 400);
  const nodate = await yj.api('POST', 'followups', { party_id: S.custX, note: 'x' });
  eq(nodate.status, 400);
  const noparty = await yj.api('POST', 'followups', { party_id: 'NO_PARTY', date: D0, note: 'x' });
  eq(noparty.status, 404);
  const ok1 = await yj.api('POST', 'followups', { party_id: S.custX, date: D0, note: 'Sample: party said after month end', next_date: '2026-02-10', promise_amount: 5000000 }, 'sales');
  eq(ok1.status, 200, ms(ok1));
  const list = await yj.api('GET', 'followups?party_id=' + S.custX);
  eq(list.body.rows.length >= 1, true);
  eq(list.body.rows[0].next_date, '2026-02-10');
  eq(list.body.rows[0].promise_amount, 5000000);
});

await test('validation: as-on date and rate must be valid', async () => {
  eq((await yj.api('GET', 'outstanding?asOn=2026-13-40')).status, 400);
  eq((await yj.api('GET', 'interest?asOn=' + D_PAY120 + '&rate_bp=-5')).status, 400);
  eq((await yj.api('GET', 'outstanding/statement?asOn=' + D_PAY120)).status, 400, 'party needed');
});

done();
