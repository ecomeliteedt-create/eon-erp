// YJ bug regression tests: sales invoices, credit notes, e-way (area sales-invoices-returns). Made-up data only.
// Run: node tests/yj-bugs-sales-money.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
let chN = 0;

// a sale challan (made by another area) for one roll at the given rate; returns the challan id
async function challan(customer_id, rate = 8400, date = TODAY) {
  const n = ++chN, id = core.newId('sc'), challan_no = 'YJSC-M' + String(n).padStart(4, '0');
  const [roll] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444 });
  const item = { id: core.newId('sci'), challan_id: id, roll_id: roll.id, quality_id: S.q1, colour_id: S.colBlue, design_id: null, mtr: 10000, rate, cost_rate: 4444 };
  await core.batch(yj.db, [core.ins(c, 'yj_sale_challans', { id, challan_no, date, customer_id, broker_id: null, roll_count: 1, mtr: 10000, amount: calc.amt(10000, rate), status: 'unbilled' }),
    core.ins(c, 'yj_sale_challan_items', item),
    core.upd(c, 'yj_rolls', roll.id, { status: 'sold', sale_challan_id: id }),
    core.move(c, { date, item_type: 'roll', item_id: roll.id, from: 'finish', to: 'sold', mtr: roll.mtr, quality_id: S.q1, party_id: customer_id, ref_type: 'sale_challan', ref_id: id, doc_type: 'sale_challan', doc_id: id, doc_no: challan_no })]);
  return id;
}
const bill = id => yj.q1("SELECT * FROM yj_bills WHERE doc_type='invoice' AND doc_id=? AND cancelled=0", id);

// ---- YJS-001: credit notes on one invoice can not total more than the invoice ----
let inv1;
await test('YJS-001 rate-difference credit notes stop at the invoice total', async () => {
  // 100 m x 84.00 = 8,400.00 + 5% GST = 8,820.00
  const r = await api('POST', 'invoices', { challan_ids: [await challan(S.custX)], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body)); inv1 = r.body;
  const big = await api('POST', 'credit-notes', { invoice_id: inv1.id, date: TODAY, kind: 'rate_diff', reason: 'rate', lines: [{ amount: 90000000 }] }, 'acc');
  eq(big.status, 400, 'a credit note bigger than the invoice must be refused: ' + JSON.stringify(big.body));
  const ok1 = await api('POST', 'credit-notes', { invoice_id: inv1.id, date: TODAY, kind: 'rate_diff', reason: 'rate', lines: [{ amount: 500000 }] }, 'acc');
  eq(ok1.status, 200, JSON.stringify(ok1.body));
  // 5,000.00 + 5% = 5,250.00 already credited; 8,820.00 - 5,250.00 = 3,570.00 left, so 3,600.00 + GST is too much
  const over = await api('POST', 'credit-notes', { invoice_id: inv1.id, date: TODAY, kind: 'rate_diff', reason: 'rate', lines: [{ amount: 360000 }] }, 'acc');
  eq(over.status, 400, 'second credit note past the total must be refused: ' + JSON.stringify(over.body));
  // 3,300.00 + GST = 3,465.00 fits in the 3,570.00 left
  const fits = await api('POST', 'credit-notes', { invoice_id: inv1.id, date: TODAY, kind: 'rate_diff', reason: 'rate', lines: [{ amount: 330000 }] }, 'acc');
  eq(fits.status, 200, 'a credit note that still fits is allowed: ' + JSON.stringify(fits.body));
});

// ---- YJS-004: the broker on an invoice must be marked as a broker ----
await test('YJS-004 an invoice refuses a party that is not a broker', async () => {
  const r = await api('POST', 'invoices', { challan_ids: [await challan(S.custY)], date: TODAY, broker_id: S.custZ, brokerage_bp: 100 }, 'acc');
  eq(r.status, 400, 'customer used as broker must be refused: ' + JSON.stringify(r.body));
  const good = await api('POST', 'invoices', { challan_ids: [await challan(S.custY)], date: TODAY, broker_id: S.brokerP, brokerage_bp: 100 }, 'acc');
  eq(good.status, 200, JSON.stringify(good.body));
});

// ---- YJS-005: transport must be marked as transport ----
await test('YJS-005 an invoice refuses a transport that is not a transport party', async () => {
  const r = await api('POST', 'invoices', { challan_ids: [await challan(S.custY)], date: TODAY, transport_id: S.custZ }, 'acc');
  eq(r.status, 400, 'customer used as transport must be refused: ' + JSON.stringify(r.body));
});

// ---- YJS-006: bank must exist ----
await test('YJS-006 an invoice refuses a bank that does not exist', async () => {
  const r = await api('POST', 'invoices', { challan_ids: [await challan(S.custY)], date: TODAY, bank_id: 'NO_SUCH_BANK' }, 'acc');
  eq(r.status, 400, 'unknown bank must be refused: ' + JSON.stringify(r.body));
  const good = await api('POST', 'invoices', { challan_ids: [await challan(S.custY)], date: TODAY, bank_id: S.bank }, 'acc');
  eq(good.status, 200, JSON.stringify(good.body));
});

// ---- YJS-007: a credit note can not be dated before its invoice ----
await test('YJS-007 a credit note dated before the invoice is refused', async () => {
  const r = await api('POST', 'credit-notes', { invoice_id: inv1.id, date: '2000-01-01', kind: 'rate_diff', reason: 'rate', lines: [{ amount: 1000 }] }, 'acc');
  eq(r.status, 400, JSON.stringify(r.body));
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_credit_notes WHERE date=?', '2000-01-01').n, 0);
});

// ---- YJS-008: e-way bill valid-till can not be before the e-way date ----
await test('YJS-008 e-way valid-till before the e-way date is refused', async () => {
  const r = await api('POST', 'invoices/' + inv1.id + '/eway', { eway_no: '123456789012', eway_date: '2026-12-20', eway_valid: '2026-12-01' }, 'acc');
  eq(r.status, 400, JSON.stringify(r.body));
  const good = await api('POST', 'invoices/' + inv1.id + '/eway', { eway_no: '123456789012', eway_date: '2026-12-20', eway_valid: '2026-12-31' }, 'acc');
  eq(good.status, 200, JSON.stringify(good.body));
});

// ---- YJS-014: a returned roll goes to a godown and rack that exist ----
await test('YJS-014 a sales return refuses a godown or rack that does not exist', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444 });
  const ch = await challan(S.custX, 8400);
  const r2 = await api('POST', 'invoices', { challan_ids: [ch], date: TODAY }, 'acc');
  eq(r2.status, 200, JSON.stringify(r2.body));
  // the roll on the challan is the one made by challan(): read it from the invoice items
  const item = yj.q1('SELECT roll_id FROM yj_invoice_items WHERE invoice_id=?', r2.body.id);
  const bad = await api('POST', 'credit-notes/preview', { invoice_id: r2.body.id, date: TODAY, kind: 'return', reason: 'x', lines: [{ roll_id: item.roll_id, grade: 'fresh', godown_id: 'NO_GODOWN' }] }, 'acc');
  eq(bad.status, 400, 'unknown godown must be refused: ' + JSON.stringify(bad.body));
  const badRack = await api('POST', 'credit-notes/preview', { invoice_id: r2.body.id, date: TODAY, kind: 'return', reason: 'x', lines: [{ roll_id: item.roll_id, grade: 'fresh', godown_id: S.godown, rack_id: 'NO_RACK' }] }, 'acc');
  eq(badRack.status, 400, 'unknown rack must be refused: ' + JSON.stringify(badRack.body));
  const good = await api('POST', 'credit-notes', { invoice_id: r2.body.id, date: TODAY, kind: 'return', reason: 'x', lines: [{ roll_id: item.roll_id, grade: 'second', godown_id: S.godown, rack_id: S.rackA2 }] }, 'acc');
  eq(good.status, 200, JSON.stringify(good.body));
  eq(yj.q1('SELECT godown_id, rack_id FROM yj_rolls WHERE id=?', item.roll_id).rack_id, S.rackA2);
});

// ---- YJS-015: an e-way Bill number typed on the invoice is checked the same way as on its own save ----
await test('YJS-015 an invoice refuses an e-way Bill number that is not 12 digits', async () => {
  const r = await api('POST', 'invoices', { challan_ids: [await challan(S.custY)], date: TODAY, eway_no: 'ABC-not-a-number' }, 'acc');
  eq(r.status, 400, 'text e-way number must be refused: ' + JSON.stringify(r.body));
  const good = await api('POST', 'invoices', { challan_ids: [await challan(S.custY)], date: TODAY, eway_no: '123456789012' }, 'acc');
  eq(good.status, 200, JSON.stringify(good.body));
});

done();
