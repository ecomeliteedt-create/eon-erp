// YJ bug regression tests: invoice date against challan date (YJS-017). Made-up data only.
// Run: node tests/yj-bugs-sales-date.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
let chN = 0;

// a sale challan (made by another area) for one roll; returns the challan id
async function challan(customer_id, date = TODAY, rate = 8400) {
  const n = ++chN, id = core.newId('sc'), challan_no = 'YJSC-D' + String(n).padStart(4, '0');
  const [roll] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444 });
  const item = { id: core.newId('sci'), challan_id: id, roll_id: roll.id, quality_id: S.q1, colour_id: S.colBlue, design_id: null, mtr: 10000, rate, cost_rate: 4444 };
  await core.batch(yj.db, [core.ins(c, 'yj_sale_challans', { id, challan_no, date, customer_id, broker_id: null, roll_count: 1, mtr: 10000, amount: calc.amt(10000, rate), status: 'unbilled' }),
    core.ins(c, 'yj_sale_challan_items', item),
    core.upd(c, 'yj_rolls', roll.id, { status: 'sold', sale_challan_id: id }),
    core.move(c, { date, item_type: 'roll', item_id: roll.id, from: 'finish', to: 'sold', mtr: roll.mtr, quality_id: S.q1, party_id: customer_id, ref_type: 'sale_challan', ref_id: id, doc_type: 'sale_challan', doc_id: id, doc_no: challan_no })]);
  return id;
}
const YESTERDAY = calc.addDays(TODAY, -1), TOMORROW = calc.addDays(TODAY, 1);
const invCount = () => yj.q1('SELECT COUNT(*) AS n FROM yj_invoices').n;
const challanStatus = id => yj.q1('SELECT status FROM yj_sale_challans WHERE id=?', id).status;

// ---- YJS-017: the invoice can not be dated before its challan ----
await test('YJS-017 invoice dated before its challan is refused and nothing is saved', async () => {
  const ch = await challan(S.custX, TODAY);
  const before = invCount();
  const r = await api('POST', 'invoices', { challan_ids: [ch], date: YESTERDAY }, 'acc');
  eq(r.status, 400, JSON.stringify(r.body));
  ok(/Invoice date can not be before challan/.test(r.body.error.message), 'message names the rule: ' + JSON.stringify(r.body));
  eq(invCount(), before, 'no invoice saved');
  eq(challanStatus(ch), 'unbilled', 'challan stays unbilled');
  // the preview uses the same check
  const pv = await api('POST', 'invoices/preview', { challan_ids: [ch], date: YESTERDAY }, 'acc');
  eq(pv.status, 400, 'preview refuses too: ' + JSON.stringify(pv.body));
});

await test('YJS-017 invoice dated the same day as its challan is saved', async () => {
  const ch = await challan(S.custX, TODAY);
  const r = await api('POST', 'invoices', { challan_ids: [ch], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(challanStatus(ch), 'billed');
});

await test('YJS-017 invoice dated after its challan is saved', async () => {
  const ch = await challan(S.custY, YESTERDAY);
  const r = await api('POST', 'invoices', { challan_ids: [ch], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(challanStatus(ch), 'billed');
});

await test('YJS-017 with two challans, one later than the invoice date is refused', async () => {
  const early = await challan(S.custZ, YESTERDAY), late = await challan(S.custZ, TOMORROW);
  const before = invCount();
  const r = await api('POST', 'invoices', { challan_ids: [early, late], date: TODAY }, 'acc');
  eq(r.status, 400, JSON.stringify(r.body));
  eq(invCount(), before, 'no invoice saved');
  eq(challanStatus(early), 'unbilled', 'the earlier challan is not billed either');
});

// the edit path: there is no invoice edit route, so the date can not be moved after save.
// A challan that is already on an invoice can not be moved (edited) either, so it can not end up after or before the invoice.
await test('YJS-017 a challan already on an invoice can not be edited to a later date', async () => {
  const ch = await challan(S.custX, TODAY);
  const r = await api('POST', 'invoices', { challan_ids: [ch], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  const e = await api('PUT', 'sale-challans/' + ch, { date: TOMORROW }, 'acc');
  eq(e.status, 409, 'billed challan can not be moved: ' + JSON.stringify(e.body));
});

await test('YJS-017 there is no invoice edit route that could move the date before the challan', async () => {
  const ch = await challan(S.custX, TODAY);
  const r = await api('POST', 'invoices', { challan_ids: [ch], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  const e = await api('PUT', 'invoices/' + r.body.id, { date: YESTERDAY }, 'acc');
  ok(e.status === 404 || e.status === 405, 'no invoice edit route: got ' + e.status);
});

// ---- credit notes are not affected by the challan rule ----
await test('YJS-017 credit note on the same-day invoice is saved (the challan rule does not apply to credit notes)', async () => {
  const ch = await challan(S.custY, TODAY);
  const inv = await api('POST', 'invoices', { challan_ids: [ch], date: TODAY }, 'acc');
  eq(inv.status, 200, JSON.stringify(inv.body));
  const cn = await api('POST', 'credit-notes', { invoice_id: inv.body.id, date: TODAY, kind: 'rate_diff', reason: 'rate', lines: [{ amount: 1000 }] }, 'acc');
  eq(cn.status, 200, 'credit note saved: ' + JSON.stringify(cn.body));
});

await test('YJS-017 credit note dated before the invoice is still refused by the existing invoice-date rule', async () => {
  const ch = await challan(S.custY, TODAY);
  const inv = await api('POST', 'invoices', { challan_ids: [ch], date: TODAY }, 'acc');
  eq(inv.status, 200, JSON.stringify(inv.body));
  const cn = await api('POST', 'credit-notes', { invoice_id: inv.body.id, date: YESTERDAY, kind: 'rate_diff', reason: 'rate', lines: [{ amount: 1000 }] }, 'acc');
  eq(cn.status, 400, JSON.stringify(cn.body));
});

done();
