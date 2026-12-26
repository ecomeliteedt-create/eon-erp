// YJ bug fixes, purchase area: jobber bills (YJP-004 Bill No case). Made-up data only. Run: node tests/yj-bugs-purchase-jobber.test.mjs
import { makeYj, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;

// a job challan that is fully received, so it can be billed on received metres
async function billableChallan(mtr = 50000) {
  const rolls = await yj.fx.rolls({ count: 1, mtr, cost_rate: 3000 });
  const ch = await api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, process_id: S.procPrint, rate: 1000, roll_ids: rolls.map(x => x.id) });
  eq(ch.status, 200);
  const rc = await api('POST', 'job/receipts', { challan_id: ch.body.id, date: TODAY, mode: 'close', lines: [{ roll_id: rolls[0].id, mtr }] });
  eq(rc.status, 200);
  return ch.body.id;
}
const billBody = (challan_id, bill_no, x = {}) => ({ jobber_id: S.jobberJ1, bill_no, bill_date: TODAY, basis: 'grey', rate: 5000, gst_bp: 500, links: [{ challan_id }], ...x });

await test('YJP-004 a jobber bill number that differs only by case from a live bill of the same jobber is refused', async () => {
  const c1 = await billableChallan(), c2 = await billableChallan();
  eq((await api('POST', 'job/bills', billBody(c1, 'jb-case-9'))).status, 200);
  const dup = await api('POST', 'job/bills', billBody(c2, 'JB-CASE-9'));
  eq(dup.status, 409); ok(/already entered/.test(dup.body.error.message));
  eq(yj.q1("SELECT bill_id FROM yj_job_challans WHERE id=?", c2).bill_id, null, 'second challan not billed');
});

await test('YJP-004 editing a jobber bill to a number that differs only by case from another live bill is refused', async () => {
  const c1 = await billableChallan(), c2 = await billableChallan();
  const a = await api('POST', 'job/bills', billBody(c1, 'JB-EDIT-A'));
  eq(a.status, 200);
  eq((await api('POST', 'job/bills', billBody(c2, 'JB-EDIT-B'))).status, 200);
  const edit = await api('PUT', 'job/bills/' + a.body.id, billBody(c1, 'jb-edit-b'));
  eq(edit.status, 409);
  eq(yj.q1('SELECT bill_no FROM yj_purchase_bills WHERE id=?', a.body.id).bill_no, 'JB-EDIT-A', 'bill keeps its number');
});

done();
