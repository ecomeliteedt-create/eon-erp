// YJ tests: broker commission taken back by a sales return (sales-invoices-returns). Made-up data only. Run: node tests/yj-sales-broker-return.test.mjs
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
  const n = ++chN, id = core.newId('sc'), challan_no = 'YJSB-T' + String(n).padStart(4, '0'), date = o.date || TODAY;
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
const gl = (src, id) => yj.q1('SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type=? AND src_id=?', src, id);
const brokerRev = cnId => yj.q1('SELECT * FROM yj_credit_note_broker WHERE cn_id=?', cnId);
const brokerGl = cnId => yj.q1("SELECT SUM(dr) AS dr, SUM(cr) AS cr, COUNT(*) AS n FROM yj_gl WHERE src_type='credit_note' AND src_id=? AND ledger_id='L_BROKERAGE'", cnId);
const brokerBill = invId => yj.q1("SELECT * FROM yj_bills WHERE doc_type='brokerage' AND doc_id=? AND cancelled=0", invId);
const brokerPending = invId => { const b = brokerBill(invId); return b ? b.amount - (yj.q1('SELECT COALESCE(SUM(amount),0) AS a FROM yj_allocs WHERE bill_id=?', b.id).a) : 0; };
const creditorBal = (party) => { const r = yj.q1("SELECT COALESCE(SUM(cr),0)-COALESCE(SUM(dr),0) AS b FROM yj_gl WHERE ledger_id='L_CREDITORS' AND party_id=?", party); return r.b; };
const tdsOf = (src, id) => yj.q1("SELECT COALESCE(SUM(amount),0) AS a FROM yj_tds_entries WHERE src_type=? AND src_id=? AND direction='payable'", src, id).a;

// ---- 1. full return reverses all of the commission and its TDS ----
let full;
await test('full return: all commission and its TDS reversed, ledger and broker bill agree', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 8400 }]);
  const inv = await invoice([a]);
  const i = yj.q1('SELECT * FROM yj_invoices WHERE id=?', inv.id);
  eq(i.taxable, 1680000); eq(i.brokerage, 16800); eq(tdsOf('invoice', inv.id), 336);
  eq(brokerPending(inv.id), 16800 - 336);
  const before = creditorBal(S.brokerP);
  const r = await credit(inv, a.rolls.map(x => x.id));
  eq(r.status, 200, JSON.stringify(r.body));
  full = { inv, cn: r.body.id };
  eq(r.body.broker_commission_rev, undefined); // the save answer does not carry it; the preview does
  const row = brokerRev(r.body.id);
  eq(row.taxable, 1680000); eq(row.brokerage_rev, 16800); eq(row.tds_rev, 336);
  const g = brokerGl(r.body.id); eq(g.dr, 0); eq(g.cr, 16800);
  eq(yj.q1("SELECT SUM(dr) AS dr FROM yj_gl WHERE src_type='credit_note' AND src_id=? AND ledger_id='L_TDS_PAYABLE'", r.body.id).dr, 336);
  eq(tdsOf('credit_note', r.body.id), -336);
  const t = gl('credit_note', r.body.id); eq(t.dr, t.cr);
  eq(brokerPending(inv.id), 0, 'broker bill fully reversed');
  eq(creditorBal(S.brokerP) - before, -(16800 - 336), 'broker creditor reduced by the net commission');
});

// ---- 2. part return reverses its share, with exact paise over two returns ----
let part;
await test('part return: share = returned taxable / invoice taxable x commission, to the paise; second part takes the rest', async () => {
  // roll 1: 100.00 m x Rs 84.00 = Rs 8,400.00 ; roll 2: 33.33 m x Rs 77.77 = Rs 2,592.07 (paise rounding)
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 7777, mtr: 3333 }]);
  const inv = await invoice([a]);
  const i = yj.q1('SELECT * FROM yj_invoices WHERE id=?', inv.id);
  eq(i.taxable, 1099207); eq(i.brokerage, 10992); eq(tdsOf('invoice', inv.id), 220);
  const r1 = await credit(inv, [a.rolls[0].id]);
  eq(r1.status, 200, JSON.stringify(r1.body));
  eq(brokerRev(r1.body.id).brokerage_rev, 8400); // 10992 x 840000 / 1099207 = 8399.95 -> 8400
  eq(brokerRev(r1.body.id).tds_rev, 168);        // 220 x 8400 / 10992 = 168.12 -> 168
  eq(brokerGl(r1.body.id).cr, 8400);
  eq(brokerPending(inv.id), (10992 - 220) - (8400 - 168));
  const r2 = await credit(inv, [a.rolls[1].id]);
  eq(r2.status, 200, JSON.stringify(r2.body));
  eq(brokerRev(r2.body.id).brokerage_rev, 2592); // 10992 - 8400: the commission is now all back
  eq(brokerRev(r2.body.id).tds_rev, 52);         // 220 - 168
  eq(brokerPending(inv.id), 0);
  part = { inv, r1: r1.body.id, r2: r2.body.id };
  const t = gl('credit_note', r2.body.id); eq(t.dr, t.cr);
});

// ---- 3. return with no broker changes nothing ----
await test('invoice with no broker: return posts no commission, writes no broker row', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }], { broker_id: null });
  const inv = await invoice([a], { broker_id: null });
  eq(yj.q1('SELECT brokerage FROM yj_invoices WHERE id=?', inv.id).brokerage, 0);
  const r = await credit(inv, [a.rolls[0].id]);
  eq(r.status, 200, JSON.stringify(r.body));
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_credit_note_broker WHERE cn_id=?', r.body.id).n, 0);
  eq(brokerGl(r.body.id).n, 0);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_tds_entries WHERE src_type=? AND src_id=?', 'credit_note', r.body.id).n, 0);
});

// ---- 4. rate difference takes back its pro-rata commission (owner rule 26-Dec-2026); cap: reversals never exceed the commission ----
await test('rate-difference note on an invoice with a broker takes back its pro-rata commission (owner rule 26-Dec-2026)', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }]);
  const inv = await invoice([a]);
  const rdAmt = await api('POST', 'credit-notes', { invoice_id: inv.id, date: TODAY, kind: 'rate_diff', reason: 'Sample rate', lines: [{ amount: 100000 }] }, 'acc');
  eq(rdAmt.status, 200, JSON.stringify(rdAmt.body));
  eq(brokerRev(rdAmt.body.id).brokerage_rev, 1000); // 8400 x 100000 / 840000 = 1000 exactly
  eq(brokerRev(rdAmt.body.id).tds_rev, 20);         // 168 x 1000 / 8400 = 20
  eq(brokerPending(inv.id), 8400 - 168 - (1000 - 20), 'broker bill reduced by the rate-difference share');
});

await test('cap: reversals on one invoice never exceed its commission', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 8400 }, { rate: 8400 }]);
  const inv = await invoice([a]);
  const B = yj.q1('SELECT brokerage FROM yj_invoices WHERE id=?', inv.id).brokerage;
  let sum = 0;
  for (const x of a.rolls) { const r = await credit(inv, [x.id]); eq(r.status, 200, JSON.stringify(r.body)); sum += brokerRev(r.body.id).brokerage_rev; }
  eq(sum, B, 'three rolls give back exactly the commission, no more');
  eq(brokerPending(inv.id), 0);
  ok(sum <= B);
});

// ---- 5. cancel of the return restores the commission exactly ----
await test('cancel of a return restores the commission, the TDS and the broker bill exactly', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 8400 }]);
  const inv = await invoice([a]);
  const pendingBefore = brokerPending(inv.id), credBefore = creditorBal(S.brokerP), tdsBefore = tdsOf('invoice', inv.id);
  const r = await credit(inv, [a.rolls[0].id]);
  eq(r.status, 200, JSON.stringify(r.body));
  ok(brokerPending(inv.id) < pendingBefore);
  const k = await api('POST', 'credit-notes/' + r.body.id + '/cancel', { reason: 'Sample: entered by mistake' }, 'acc');
  eq(k.status, 200, JSON.stringify(k.body));
  eq(brokerPending(inv.id), pendingBefore, 'broker bill back to the full commission');
  eq(creditorBal(S.brokerP), credBefore, 'broker creditor back to where it was');
  eq(tdsOf('invoice', inv.id), tdsBefore);
  eq(tdsOf('credit_note', r.body.id), 0);
  eq(brokerGl(r.body.id).n, 0);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_allocs WHERE src_type=? AND src_id=?', 'credit_note', r.body.id).n, 0);
  // the next return after the cancel starts again from zero: the cancelled note is not counted
  const again = await credit(inv, [a.rolls[0].id]);
  eq(again.status, 200, JSON.stringify(again.body));
  eq(brokerRev(again.body.id).brokerage_rev, 8400);
});

// ---- 6. broker statement (commission report) and the ledger agree ----
await test('broker commission report and ledger agree after a part return', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 8400 }], { broker_id: S.brokerP });
  const inv = await invoice([a]);
  const rep = async () => (await api('GET', `reports/brokerage?from=${TODAY}&to=${TODAY}`, undefined, 'owner')).body.rows;
  const before = (await rep()).find(x => x.party_id === S.brokerP);
  const r = await credit(inv, [a.rolls[0].id]);
  eq(r.status, 200, JSON.stringify(r.body));
  const after = (await rep()).find(x => x.party_id === S.brokerP);
  eq(before.comm - after.comm, 8400, 'report commission down by the reversal');
  const ledgerCommission = yj.q1("SELECT SUM(dr)-SUM(cr) AS b FROM yj_gl WHERE ledger_id='L_BROKERAGE' AND src_id IN (?, ?)", inv.id, r.body.id).b;
  eq(ledgerCommission, 16800 - 8400, 'ledger brokerage = invoice commission less the return');
  eq(brokerPending(inv.id), 16800 - 336 - (8400 - 168), 'broker bill = net commission still owed');
});

// ---- 7. old returns (made before the release, no reversal row) are never changed ----
await test('old invoice without the rule: old return stays as it was and is not counted for the new rule', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 8400 }]);
  const inv = await invoice([a]);
  const pendingBefore = brokerPending(inv.id), glBefore = yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_id=? AND ledger_id='L_BROKERAGE'", inv.id).n;
  // an old note: written the way the release before this rule wrote it (no reversal row, no broker lines)
  const oldId = core.newId('cn');
  c.db.prepare('INSERT INTO yj_credit_notes (id, cn_no, date, customer_id, invoice_id, kind, reason, roll_count, mtr, taxable, cgst, sgst, igst, round_off, total, irn_status, cancelled, created_by, created_at, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(oldId, 'OLD-T-0001', TODAY, S.custX, inv.id, 'return', 'Sample old', 1, 10000, 840000, 0, 0, 0, 0, 840000, 'na', 0, 'x', c.now, 'x', c.now).run();
  eq(brokerPending(inv.id), pendingBefore, 'old note leaves the broker bill as it was');
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_id=? AND ledger_id='L_BROKERAGE'", inv.id).n, glBefore);
  // a new return after it: the old note's value is not in the new rule's share
  const r = await credit(inv, [a.rolls[1].id]);
  eq(r.status, 200, JSON.stringify(r.body));
  eq(brokerRev(r.body.id).brokerage_rev, 8400, 'share of this return only');
  // cancelling the old note: nothing about the commission changes
  const k = await api('POST', 'credit-notes/' + oldId + '/cancel', { reason: 'Sample' }, 'acc');
  eq(k.status, 200, JSON.stringify(k.body));
  eq(brokerPending(inv.id), pendingBefore - (8400 - 168), 'only the new return is in the bill');
});

// ---- 8. the commission of a cancelled invoice still follows the rules: refused while a return is live ----
await test('invoice cancel refused while a return with reversal is live; allowed after the return is cancelled', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }]);
  const inv = await invoice([a]);
  const r = await credit(inv, [a.rolls[0].id]);
  eq(r.status, 200, JSON.stringify(r.body));
  eq((await api('POST', 'invoices/' + inv.id + '/cancel', { reason: 'Sample' }, 'acc')).status, 409);
  eq((await api('POST', 'credit-notes/' + r.body.id + '/cancel', { reason: 'Sample' }, 'acc')).status, 200);
  const k = await api('POST', 'invoices/' + inv.id + '/cancel', { reason: 'Sample' }, 'acc');
  eq(k.status, 200, JSON.stringify(k.body));
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_id=? AND ledger_id='L_BROKERAGE'", inv.id).n, 0);
});

// ---- 9. the preview shows the reversal before the save ----
await test('preview of a return shows the commission to be taken back (nothing saved)', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 8400 }]);
  const inv = await invoice([a]);
  const n0 = yj.q1('SELECT COUNT(*) AS n FROM yj_credit_notes')?.n;
  const p = await api('POST', 'credit-notes/preview', { invoice_id: inv.id, date: TODAY, kind: 'return', lines: [{ roll_id: a.rolls[0].id, grade: 'fresh' }] }, 'acc');
  eq(p.status, 200, JSON.stringify(p.body));
  eq(p.body.broker_commission_rev, 8400); eq(p.body.broker_tds_rev, 168);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_credit_notes').n, n0);
});

done();
