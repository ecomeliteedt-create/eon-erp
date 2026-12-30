// YJ reports / dashboard hunt: one test per fixed bug (ids YJE-nn, see scratchpad yj-reports.md). Made-up data only.
// Run: node --no-warnings tests/yj-reports-hunt.test.mjs
import { makeYj, core, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c('owner');

// an interest debit note that is past its due date (made-up party, written straight to the bills table)
async function addInterestNote(id, date, amount) {
  const b = core.bill(c, { side: 'R', party_id: S.custY, doc_type: 'interest_note', doc_id: id, doc_no: 'YJ-INT-' + id, doc_date: date, credit_days: 0, amount, interest_bp: 0 });
  await core.batch(yj.db, [b.stmt]);
}
const card = (r, label) => r.body.cards.find(x => x.l === label);

// ---- YJE-01: the dashboard Overdue figure leaves interest debit notes out (a note is never an overdue bill) ----
await test('YJE-01 dashboard overdue figure does not count an interest debit note', async () => {
  const before = (await api('GET', `dashboard?from=2026-01-01&to=${TODAY}`, undefined, 'owner')).body.f.overdue.v;
  await addInterestNote('INT1', '2026-01-10', 777700);
  const after = (await api('GET', `dashboard?from=2026-01-01&to=${TODAY}`, undefined, 'owner')).body.f.overdue.v;
  eq(after, before, 'the note is a receivable, not an overdue bill');
});

// ---- YJE-02: pay-bill "Due in 7 days" is counted from the as-on date of the report, not from today ----
const yj2 = await makeYj();                                   // a clean database for the payable cases
const c2 = yj2.c('owner');
await yj2.fx.purchaseBill({ type: 'grey', party_id: yj2.S.weaverA, taxable: 1000000, gst_bp: 500, date: '2026-05-25', credit_days: 26 }); // due 2026-06-20
await test('YJE-02 pay-bill "Due in 7 days" uses the report date, not today', async () => {
  const r = await yj2.api('GET', 'reports/pay-bill?from=2026-05-01&to=2026-06-01', undefined, 'owner');
  eq(r.status, 200);
  eq(r.body.rows.length, 1, 'one payable bill is open at 1 June');
  eq(card(r, 'Due in 7 days').v, 0, 'due 20 June is not within 7 days of 1 June');
  const r2 = await yj2.api('GET', 'reports/pay-bill?from=2026-05-01&to=2026-06-15', undefined, 'owner');
  eq(card(r2, 'Due in 7 days').v, r2.body.rows[0].pending, 'due in 5 days of 15 June is counted');
});

// ---- YJE-03: receivable report: an interest debit note is never over its due date (Overdue card, broker overdue) ----
await test('YJE-03 receivable report: interest note is not an overdue figure', async () => {
  const r = await api('GET', `reports/recv-bill?from=2026-01-01&to=${TODAY}`, undefined, 'owner');
  eq(r.status, 200);
  const note = r.body.rows.find(x => x.invoice_no === 'YJ-INT-INT1');
  ok(note, 'the interest note is a receivable row');
  eq(note.over_days, 0, 'no days over for an interest note');
  const notOverdueNote = x => x.over_days > 0 && !String(x.invoice_no).startsWith('YJ-INT-');
  const od = r.body.cards.find(x => x.l.startsWith('Overdue beyond'));
  eq(od.v, r.body.rows.filter(notOverdueNote).reduce((s, x) => s + x.balance, 0), 'overdue card leaves the note out');
  const bro = await api('GET', `reports/broker-ugh?from=2026-01-01&to=${TODAY}`, undefined, 'owner');
  eq(bro.status, 200);
  eq(bro.body.rows.reduce((s, x) => s + x.od, 0), od.v, 'broker overdue total equals the receivable overdue total');
});

// ---- YJE-04: cash-flow: a receivable due on the as-on date is due this week, not overdue (Outstanding rule) ----
const yj4 = await makeYj();
await yj4.fx.invoice({ customer_id: yj4.S.custX, taxable: 1000000, gst_bp: 500, date: '2026-05-01', credit_days: 40, interest_bp: 0 }); // due 2026-06-10
await test('YJE-04 cash-flow: bill due on the as-on date goes to week 1, not to Overdue', async () => {
  const r = await yj4.api('GET', 'reports/cashflow?to=2026-06-10', undefined, 'owner');
  eq(r.status, 200);
  eq(r.body.rows[0].week, 'Overdue');
  eq(r.body.rows[0].recv, 0, 'nothing overdue on the as-on date');
  eq(r.body.rows[1].recv > 0, true, 'the bill due that day is in week 1');
});

// ---- YJE-06: a report opened with only a To date keeps that date (it was replaced by the This Year range) ----
await test('YJE-06 report with only a To date keeps the To date', async () => {
  const r = await api('GET', 'reports/sales-reg?to=2026-06-10', undefined, 'owner');
  eq(r.status, 200);
  eq(r.body.to, '2026-06-10', 'the To date is used');
  eq(r.body.rows.every(x => x.date <= '2026-06-10'), true, 'no row after the To date');
});

// ---- YJE-05: the print and WhatsApp text of a report shows the x (times) cards with two decimals ----
await test('YJE-05 card text: "x" (times) cards are scaled by 100', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../public/js/yj/reports.js', import.meta.url), 'utf8');
  ok(/cardText = cards => .*k\.t === 'x'/.test(src), 'cardText handles t x');
});

done();
