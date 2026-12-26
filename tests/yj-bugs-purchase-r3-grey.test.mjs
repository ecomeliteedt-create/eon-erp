// YJP3 bug checks: weaver inward (grey lot) and the weaver bill that was posted on it. Made-up data only.
// Run: node tests/yj-bugs-purchase-r3-grey.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const D20 = calc.addDays(TODAY, -20);
const c = yj.c();
let n = 0; const inv = () => 'R3G/' + String(++n).padStart(4, '0');
const lotRow = id => yj.q1('SELECT * FROM yj_grey_lots WHERE id=?', id);
const billBody = (lots, rate, x = {}) => ({ weaver_id: S.weaverA, bill_no: inv(), bill_date: TODAY, rate, gst_bp: 500, round_off: 0, tds_on: 0,
  lines: lots.map(l => ({ lot_id: l.id, mtr: l.total_mtr })), ...x });

await test('YJP3-001 removing a weaver bill puts the lot back at its inward rate (not the bill rate)', async () => {
  const lot = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
  const b = await api('POST', 'weaver-bills', billBody([lot], 3350), 'acc');
  eq(b.status, 200, 'bill saved');
  eq(lotRow(lot.id).rate, 3350, 'the bill rate is written on the lot');
  const r = await api('POST', 'grey/' + lot.id + '/bill-remove', { reason: 'wrong rate' }, 'owner');
  eq(r.status, 200, 'bill removed');
  eq(lotRow(lot.id).bill_status, 'pending', 'lot is pending again');
  eq(lotRow(lot.id).rate, 3200, 'rate restored to the inward rate');
});

done();
