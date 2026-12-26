// YJP3 bug checks: GST rounding shown on the entry popups must equal the GST the server saves; the mill challan view must
// carry the e-way limit from Tax and Rules (not a fixed number). Made-up data only. Run: node tests/yj-bugs-purchase-r3-calc.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();

await test('YJP3-002 the GST shown for an intra-state amount is the GST the server saves (1 paisa case)', async () => {
  // Rs 10.10 at 5%: the server splits CGST and SGST (each rounded) = 50 paise; the one-line percent gives 51 paise
  eq(calc.gstTotal(1010, 500), core.calc.gstSplit({ taxable: 1010, gstBp: 500, fromState: '24', toState: '24' }).tax, 'helper matches the server split');
  const lot = await yj.fx.lot({ tps: [100], rate: 1010, date: TODAY });
  const r = await api('POST', 'weaver-bills', { weaver_id: S.weaverA, bill_no: 'R3-GST-1', bill_date: TODAY, rate: 1010, gst_bp: 500, round_off: 0, tds_on: 0, lines: [{ lot_id: lot.id, mtr: 100 }] }, 'acc');
  eq(r.status, 200, 'bill saved');
  eq(r.body.gst, calc.gstTotal(1010, 500), 'saved GST equals the helper the popups use');
});

await test('YJP3-007 the mill challan view returns the e-way limit from Tax and Rules', async () => {
  yj.db.raw.prepare("INSERT INTO yj_settings (k, v, updated_by, updated_at) VALUES ('eway_limit', '1000000', 'x', 0) ON CONFLICT(k) DO UPDATE SET v='1000000'").run();
  const lot = await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: TODAY });
  const ch = await yj.fx.millChallan({ lot, mill_id: S.millM1, rate: 800 });
  const r = await api('GET', 'mill-challans/' + ch.id, null, 'owner');
  eq(r.status, 200);
  eq(r.body.eway_limit, 1000000, 'view carries the configured e-way limit (Rs 10,000), not a fixed number');
});

done();
