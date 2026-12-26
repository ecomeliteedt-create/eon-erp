// YJ tests: broker commission taken back by a RATE-DIFFERENCE credit note (sales-invoices-returns, kind rate_diff).
// Owner rule (26-Dec-2026): same pro-rata rule as a sales return: share = credit taxable / invoice taxable x commission, cumulative,
// capped at what is left; TDS back in the same proportion; cancel restores exactly. Made-up data only.
// Run: node tests/yj-broker-ratediff.test.mjs
// Seed: broker 'brokerP' at 1% commission, 194H TDS at 2% on the commission. Customer 'custX' has broker brokerP as default.
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
// these tests are about the commission and TDS arithmetic: they run with TDS on every commission (no yearly limit; the Rs 20,000 limit of 194H is tested in yj-ym-13-14)
yj.db.raw.exec("UPDATE yj_tax_rules SET threshold_year=0 WHERE id='TR_194H'");
const { api, S } = yj;
const c = yj.c();
let chN = 0;

// a sale challan (made by another area) with the given rolls: [{ mtr, rate }]
async function challan(customer_id, lines, o = {}) {
  const n = ++chN, id = core.newId('sc'), challan_no = 'YJSR-T' + String(n).padStart(4, '0'), date = o.date || TODAY;
  const rolls = await yj.fx.rolls({ count: lines.length, mtr: 10000, cost_rate: 4444 });
  const items = rolls.map((r, i) => ({ id: core.newId('sci'), challan_id: id, roll_id: r.id, quality_id: S.q1, colour_id: S.colBlue, design_id: null, mtr: lines[i].mtr || 10000, rate: lines[i].rate, cost_rate: 4444 }));
  const mtr = items.reduce((a, x) => a + x.mtr, 0), amount = items.reduce((a, x) => a + calc.amt(x.mtr, x.rate), 0);
  const st = [core.ins(c, 'yj_sale_challans', { id, challan_no, date, customer_id, broker_id: o.broker_id === undefined ? S.brokerP : o.broker_id, roll_count: items.length, mtr, amount, status: 'unbilled' }),
    items.map(x => core.ins(c, 'yj_sale_challan_items', x)),
    rolls.map((r, i) => [core.upd(c, 'yj_rolls', r.id, { status: 'sold', sale_challan_id: id }), core.move(c, { date, item_type: 'roll', item_id: r.id, from: 'finish', to: 'sold', mtr: r.mtr, quality_id: S.q1, party_id: customer_id, ref_type: 'sale_challan', ref_id: id, doc_type: 'sale_challan', doc_id: id, doc_no: challan_no })])];
  await core.batch(yj.db, st);
  return { id, challan_no, rolls, items };
}
// one invoice on the given challans (broker default from the customer unless o.broker_id given)
async function invoice(chs, o = {}) {
  const broker_id = o.broker_id === undefined ? S.brokerP : o.broker_id;
  const body = { challan_ids: chs.map(x => x.id), date: TODAY, ...(broker_id ? { broker_id, brokerage_bp: 100 } : {}) };
  const r = await api('POST', 'invoices', body, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  return r.body;
}
const credit = (inv, rollIds, kind = 'return') => api('POST', 'credit-notes', { invoice_id: inv.id, date: TODAY, kind, reason: 'Sample: returned', lines: rollIds.map(id => ({ roll_id: id, grade: 'fresh', godown_id: 'GD_MAIN' })) }, 'acc');
const rateDiff = (inv, amount) => api('POST', 'credit-notes', { invoice_id: inv.id, date: TODAY, kind: 'rate_diff', reason: 'Sample rate difference', lines: [{ amount }] }, 'acc');
const gl = (src, id) => yj.q1('SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type=? AND src_id=?', src, id);
const brokerRev = cnId => yj.q1('SELECT * FROM yj_credit_note_broker WHERE cn_id=?', cnId);
const brokerGl = cnId => yj.q1("SELECT SUM(dr) AS dr, SUM(cr) AS cr, COUNT(*) AS n FROM yj_gl WHERE src_type='credit_note' AND src_id=? AND ledger_id='L_BROKERAGE'", cnId);
const brokerBill = invId => yj.q1("SELECT * FROM yj_bills WHERE doc_type='brokerage' AND doc_id=? AND cancelled=0", invId);
const brokerPending = invId => { const b = brokerBill(invId); return b ? b.amount - (yj.q1('SELECT COALESCE(SUM(amount),0) AS a FROM yj_allocs WHERE bill_id=?', b.id).a) : 0; };
const creditorBal = (party) => yj.q1("SELECT COALESCE(SUM(cr),0)-COALESCE(SUM(dr),0) AS b FROM yj_gl WHERE ledger_id='L_CREDITORS' AND party_id=?", party).b;
const tdsOf = (src, id) => yj.q1("SELECT COALESCE(SUM(amount),0) AS a FROM yj_tds_entries WHERE src_type=? AND src_id=? AND direction='payable'", src, id).a;
const brokerageLedgerOn = invId => yj.q1("SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id='L_BROKERAGE' AND src_id=?", invId).b;

// Invoice A (1099207 taxable, commission 10992, TDS 220) = roll 1 Rs 8,400.00 + roll 2 Rs 2,592.07 (33.33 m x Rs 77.77)
const seedA = async () => {
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 7777, mtr: 3333 }]);
  const inv = await invoice([a]);
  const i = yj.q1('SELECT * FROM yj_invoices WHERE id=?', inv.id);
  eq(i.taxable, 1099207); eq(i.brokerage, 10992); eq(tdsOf('invoice', inv.id), 220);
  return { a, inv };
};

// ---- 1. rate difference reverses commission pro rata, exact paise ----
await test('rate-difference note reverses commission and TDS pro rata, exact to the paise', async () => {
  const { inv } = await seedA();
  const r = await rateDiff(inv, 100000); // 1000.00 of 10,992.07 base
  eq(r.status, 200, JSON.stringify(r.body));
  const row = brokerRev(r.body.id);
  eq(row.taxable, 100000);
  eq(row.brokerage_rev, 1000);  // 10992 x 100000 / 1099207 = 999.99 -> 1000
  eq(row.tds_rev, 20);          // 220 x 1000 / 10992 = 20.01 -> 20
  eq(brokerGl(r.body.id).cr, 1000);
  eq(tdsOf('credit_note', r.body.id), -20);
  eq(brokerPending(inv.id), (10992 - 220) - (1000 - 20), 'broker bill = commission net of TDS still owed, less this share');
  const t = gl('credit_note', r.body.id); eq(t.dr, t.cr, 'the note balances');
});

await test('rate-difference share with an odd amount rounds half away from zero, to the paise', async () => {
  const { inv } = await seedA();
  const r = await rateDiff(inv, 333333); // 10992 x 333333 / 1099207 = 3333.32 -> 3333 ; 220 x 3333 / 10992 = 66.72 -> 67
  eq(r.status, 200, JSON.stringify(r.body));
  eq(brokerRev(r.body.id).brokerage_rev, 3333);
  eq(brokerRev(r.body.id).tds_rev, 67);
  eq(brokerPending(inv.id), (10992 - 220) - (3333 - 67));
});

// ---- 2. cap: never more than what is left; cumulative with returns ----
await test('cap: rate differences and returns together never give back more than the commission', async () => {
  const { a, inv } = await seedA();
  const B = 10992, TD = 220;
  const ret = await credit(inv, [a.rolls[0].id]); // 840000 of 1099207
  eq(ret.status, 200, JSON.stringify(ret.body));
  eq(brokerRev(ret.body.id).brokerage_rev, 8400);
  // rate difference for the rest of the taxable value: the share is what is left of the commission, not more
  const rd = await rateDiff(inv, 259207);
  eq(rd.status, 200, JSON.stringify(rd.body));
  eq(brokerRev(rd.body.id).brokerage_rev, B - 8400, 'capped at what is left: 2592');
  eq(brokerRev(rd.body.id).tds_rev, TD - 168, 'TDS takes the rest');
  eq(brokerPending(inv.id), 0, 'nothing of the commission is left on the broker bill');
  // a further rate difference after the whole commission is back gives back nothing
  const more = await rateDiff(inv, 1000);
  if (more.status === 200) eq(brokerRev(more.body.id).brokerage_rev, 0, 'no commission left to take back');
  ok(8400 + brokerRev(rd.body.id).brokerage_rev <= B);
});

// ---- 3. cancel restores exactly ----
await test('cancel of a rate-difference note restores the commission, TDS, broker bill and creditor exactly', async () => {
  const { inv } = await seedA();
  const pendingBefore = brokerPending(inv.id), credBefore = creditorBal(S.brokerP), tdsBefore = tdsOf('invoice', inv.id), glBefore = brokerageLedgerOn(inv.id);
  const r = await rateDiff(inv, 100000);
  eq(r.status, 200, JSON.stringify(r.body));
  ok(brokerPending(inv.id) < pendingBefore);
  const k = await api('POST', 'credit-notes/' + r.body.id + '/cancel', { reason: 'Sample: entered by mistake' }, 'acc');
  eq(k.status, 200, JSON.stringify(k.body));
  eq(brokerPending(inv.id), pendingBefore, 'broker bill back to the full net commission');
  eq(creditorBal(S.brokerP), credBefore, 'broker creditor back to where it was');
  eq(tdsOf('invoice', inv.id), tdsBefore, 'invoice TDS untouched');
  eq(tdsOf('credit_note', r.body.id), 0, 'note TDS entry removed');
  eq(brokerageLedgerOn(inv.id), glBefore, 'brokerage ledger back to the invoice commission');
  eq(brokerGl(r.body.id).n, 0);
  // after the cancel the next note starts again from zero (cancelled note not counted)
  const again = await rateDiff(inv, 100000);
  eq(again.status, 200, JSON.stringify(again.body));
  eq(brokerRev(again.body.id).brokerage_rev, 1000);
});

// ---- 4. regression: the return rule gives the same numbers as before ----
await test('regression: sales return on the same invoice gives the same commission and TDS as before', async () => {
  const { a, inv } = await seedA();
  const r1 = await credit(inv, [a.rolls[0].id]);
  eq(r1.status, 200, JSON.stringify(r1.body));
  eq(brokerRev(r1.body.id).brokerage_rev, 8400);
  eq(brokerRev(r1.body.id).tds_rev, 168);
  const r2 = await credit(inv, [a.rolls[1].id]);
  eq(r2.status, 200, JSON.stringify(r2.body));
  eq(brokerRev(r2.body.id).brokerage_rev, 2592);
  eq(brokerRev(r2.body.id).tds_rev, 52);
  eq(brokerPending(inv.id), 0);
});

// ---- 5. report and ledger agree ----
await test('broker commission report and ledger agree after a rate-difference note', async () => {
  const { inv } = await seedA();
  const rep = async () => (await api('GET', `reports/brokerage?from=${TODAY}&to=${TODAY}`, undefined, 'owner')).body.rows;
  const before = (await rep()).find(x => x.party_id === S.brokerP);
  const r = await rateDiff(inv, 100000);
  eq(r.status, 200, JSON.stringify(r.body));
  const after = (await rep()).find(x => x.party_id === S.brokerP);
  eq(before.comm - after.comm, 1000, 'report commission down by the reversal');
  const ledgerCommission = yj.q1("SELECT SUM(dr)-SUM(cr) AS b FROM yj_gl WHERE ledger_id='L_BROKERAGE' AND src_id IN (?, ?)", inv.id, r.body.id).b;
  eq(ledgerCommission, 10992 - 1000, 'ledger brokerage = invoice commission less the rate-difference share');
  eq(brokerPending(inv.id), (10992 - 220) - (1000 - 20), 'broker bill = net commission still owed');
});

// ---- 6. invoice with no broker: nothing changes ----
await test('rate-difference note on an invoice with no broker writes no broker row and posts no commission', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }], { broker_id: null });
  const inv = await invoice([a], { broker_id: null });
  eq(yj.q1('SELECT brokerage FROM yj_invoices WHERE id=?', inv.id).brokerage, 0);
  const r = await rateDiff(inv, 100000);
  eq(r.status, 200, JSON.stringify(r.body));
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_credit_note_broker WHERE cn_id=?', r.body.id).n, 0);
  eq(brokerGl(r.body.id).n, 0);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_tds_entries WHERE src_type=? AND src_id=?', 'credit_note', r.body.id).n, 0);
});

// ---- 7. old rate-difference notes (no reversal row) are never changed ----
await test('old rate-difference note without a reversal row stays as it was; the new rule counts only the new note', async () => {
  const { inv } = await seedA();
  const pendingBefore = brokerPending(inv.id), glBefore = brokerageLedgerOn(inv.id);
  const oldId = core.newId('cn');
  c.db.prepare('INSERT INTO yj_credit_notes (id, cn_no, date, customer_id, invoice_id, kind, reason, roll_count, mtr, taxable, cgst, sgst, igst, round_off, total, irn_status, cancelled, created_by, created_at, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(oldId, 'OLD-RD-0001', TODAY, S.custX, inv.id, 'rate_diff', 'Sample old rate', 0, 0, 100000, 0, 0, 0, 0, 100000, 'na', 0, 'x', c.now, 'x', c.now).run();
  eq(brokerPending(inv.id), pendingBefore, 'old note leaves the broker bill as it was');
  eq(brokerageLedgerOn(inv.id), glBefore, 'old note posts no commission');
  const r = await rateDiff(inv, 100000);
  eq(r.status, 200, JSON.stringify(r.body));
  eq(brokerRev(r.body.id).brokerage_rev, 1000, 'share of this note only: the old note is not in the new share');
  const k = await api('POST', 'credit-notes/' + oldId + '/cancel', { reason: 'Sample' }, 'acc');
  eq(k.status, 200, JSON.stringify(k.body));
  eq(brokerPending(inv.id), pendingBefore - (1000 - 20), 'cancelling the old note changes nothing about commission');
});

done();
