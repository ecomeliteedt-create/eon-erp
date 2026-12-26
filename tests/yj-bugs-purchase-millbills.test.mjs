// YJ bug fixes, purchase area: mill bills (YJP-002 zero metres / rate, YJP-003 Bill No case). Made-up data only.
// Run: node tests/yj-bugs-purchase-millbills.test.mjs
import { makeYj, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const D20 = calc.addDays(TODAY, -20);
const challanOf = async (rate = 800) => yj.fx.millChallan({ lot: await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 }), mill_id: S.millM1, rate });
const billBody = (ch, bill_no, line = {}) => ({ mill_id: S.millM1, bill_no, bill_date: TODAY, lines: [{ challan_id: ch.id, ...line }] });
const billCount = () => yj.q1("SELECT COUNT(*) AS n FROM yj_purchase_bills WHERE type='mill'").n;
const isBilled = id => !!yj.q1('SELECT bill_id FROM yj_mill_challans WHERE id=? AND bill_id IS NOT NULL', id);

await test('YJP-002 a mill bill line with Bill Mtr 0 is refused (not billed as the whole challan)', async () => {
  const ch = await challanOf(), before = billCount();
  const r = await api('POST', 'mill-bills', billBody(ch, 'MZ-1', { mtr: 0 }), 'acc');
  eq(r.status, 400); ok(/Bill Mtr/.test(r.body.error.message), 'names the field');
  eq(billCount(), before, 'no bill saved'); eq(isBilled(ch.id), false, 'challan still open for billing');
});

await test('YJP-002 a mill bill line with Rate 0 is refused (not billed at the challan rate)', async () => {
  const ch = await challanOf(800), before = billCount();
  const r = await api('POST', 'mill-bills', billBody(ch, 'MZ-2', { rate: 0 }), 'acc');
  eq(r.status, 400); ok(/Rate/.test(r.body.error.message), 'names the field');
  eq(billCount(), before, 'no bill saved'); eq(isBilled(ch.id), false, 'challan still open for billing');
});

await test('YJP-002 a mill bill with no mtr / rate on the line still bills the whole challan at its rate', async () => {
  const ch = await challanOf(800);
  const r = await api('POST', 'mill-bills', billBody(ch, 'MZ-3'), 'acc');
  eq(r.status, 200); eq(r.body.mtr, 20000); eq(r.body.rate, 800); eq(r.body.taxable, 160000);
});

await test('YJP-003 a Bill No that differs only by case from a live bill of the same mill is refused', async () => {
  const first = await challanOf(), second = await challanOf();
  eq((await api('POST', 'mill-bills', billBody(first, 'mb-case-7'), 'acc')).status, 200);
  const dup = await api('POST', 'mill-bills', billBody(second, 'MB-CASE-7'), 'acc');
  eq(dup.status, 409); ok(/already entered/.test(dup.body.error.message));
  eq(isBilled(second.id), false, 'second challan not billed');
});

await test('YJP-003 the same Bill No for a different mill is still allowed', async () => {
  const lot = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  const ch = await yj.fx.millChallan({ lot, mill_id: S.millM2, rate: 800 });
  const r = await api('POST', 'mill-bills', { mill_id: S.millM2, bill_no: 'MB-CASE-7', bill_date: TODAY, lines: [{ challan_id: ch.id }] }, 'acc');
  eq(r.status, 200, 'same number, other mill: allowed');
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_purchase_bills WHERE type='mill' AND LOWER(bill_no)='mb-case-7'").n, 2);
});

done();
