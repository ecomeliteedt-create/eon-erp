// YJ bug fixes, purchase / mill / jobber / grey inward area (YJP-nn). Made-up data only. Run: node tests/yj-purchase-hunt.test.mjs
import { makeYj, core, test, eq, ok, done, TODAY, calc } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
const D20 = calc.addDays(TODAY, -20);
let n = 0; const inv = () => 'PH/' + String(++n).padStart(4, '0');
const body = (lots, x = {}) => ({ weaver_id: S.weaverA, bill_no: inv(), bill_date: TODAY, rate: 3200, gst_bp: 500, round_off: 0, tds_on: 1,
  lines: lots.map(l => ({ lot_id: l.id, mtr: l.total_mtr })), ...x });

await test('YJP-101 Pending Weaver Bill uses the weaver\'s own TDS section, as the inward entry does', async () => {
  // the weaver is set to 194C on his party record; the settings purchase section is 194Q
  await core.batch(yj.db, [core.upd(c, 'yj_parties', S.weaverA, { tds_section: '194C' })]);
  const lot = await yj.fx.lot({ tps: [50000, 50000, 50000, 50000], rate: 3200, date: D20 });
  const r = await api('POST', 'weaver-bills', body([lot]));
  eq(r.status, 200, JSON.stringify(r.body));
  eq(r.body.tds > 0, true, 'TDS is cut on the bill');
  eq(yj.q1("SELECT section FROM yj_tds_entries WHERE src_type='purchase_bill' AND src_id=?", r.body.id).section, '194C');
  eq(yj.q1('SELECT tds_section FROM yj_purchase_bills WHERE id=?', r.body.id).tds_section, '194C');
  await core.batch(yj.db, [core.upd(c, 'yj_parties', S.weaverA, { tds_section: null })]);
});

done();
