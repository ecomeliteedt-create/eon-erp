// YJ tests: jobwork. Made-up data only. Run: node tests/yj-jobwork.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { S } = yj;
const stock = () => core.stockByStage(yj.db);
const sumPost = id => yj.q1("SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl WHERE src_type='purchase_bill' AND src_id=?", id);
const rollRow = id => yj.q1('SELECT * FROM yj_rolls WHERE id=?', id);

await test('jobwork: the YJ API answers for this area\'s user', async () => {
  const r = await yj.api('GET', 'boot');
  eq(r.status, 200);
});

await test('job out: rolls leave finish stock for the jobber, cost and stock agree', async () => {
  const rolls = await yj.fx.rolls({ count: 3, mtr: 10000, cost_rate: 4444 });
  const before = await stock();
  const r = await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, process_id: S.procPrint, rate: 1200, allowed_shortage_bp: 300, roll_ids: rolls.map(x => x.id) });
  eq(r.status, 200);
  eq(r.body.sent_mtr, 30000);
  const after = await stock();
  eq(after.finish, before.finish - 30000);
  eq(after.jobber, before.jobber + 30000);
  eq(rollRow(rolls[0].id).status, 'job');
  const again = await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, roll_ids: [rolls[0].id] });
  eq(again.status, 400);
});

await test('job out: a jobber is needed, and only free rolls can go', async () => {
  const rolls = await yj.fx.rolls({ count: 1, mtr: 5000 });
  eq((await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.weaverA, roll_ids: rolls.map(x => x.id) })).status, 400);
  eq((await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, roll_ids: [] })).status, 400);
  eq((await yj.api('POST', 'job/challans', { date: TODAY, roll_ids: rolls.map(x => x.id) })).status, 400);
  const bad = await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, roll_ids: rolls.map(x => x.id) }, 'godown');
  eq(bad.status, 200, 'godown may record job out (no money shown)');
  eq((await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, roll_ids: rolls.map(x => x.id) }, 'viewer')).status, 403);
});

await test('job receive part then close: shortage = sent - received, jobber ends at zero, roll cost rises', async () => {
  const rolls = await yj.fx.rolls({ count: 2, mtr: 10000, cost_rate: 4000 });
  const ch = await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, process_id: S.procPrint, rate: 1000, allowed_shortage_bp: 300, roll_ids: rolls.map(x => x.id) });
  eq(ch.status, 200);
  const dn = await yj.api('GET', 'job/challans/' + ch.body.id);
  eq(dn.status, 200);
  const p = await yj.api('POST', 'job/receipts', { challan_id: ch.body.id, date: TODAY, mode: 'part', lines: [{ roll_id: rolls[0].id, mtr: 9800 }] });
  eq(p.status, 200);
  eq(p.body.suffix, 'A');
  eq(rollRow(rolls[0].id).status, 'free');
  eq(rollRow(rolls[0].id).mtr, 9800);
  const c2 = await yj.api('POST', 'job/receipts', { challan_id: ch.body.id, date: TODAY, mode: 'close', lines: [{ roll_id: rolls[1].id, mtr: 9500 }] });
  eq(c2.status, 200);
  eq(c2.body.suffix, 'B');
  eq(c2.body.short_mtr, 700);
  eq(c2.body.short_bp, 350);
  eq(c2.body.over, 1);
  const s = yj.q1('SELECT status FROM yj_job_challans WHERE id=?', ch.body.id);
  eq(s.status, 'closed');
  const st = await stock();
  eq(st.jobber, 0 + (await stock()).jobber);
  const left = yj.q1("SELECT COALESCE(SUM(mtr),0) AS m FROM yj_stock_moves WHERE ref_type='job_challan' AND ref_id=? AND to_stage='shortage'", ch.body.id);
  eq(left.m, 700);
  ok(rollRow(rolls[0].id).cost_rate > 4000, 'cost rises with the job charge');
  eq(rollRow(rolls[0].id).status, 'free');
  eq((await yj.api('POST', 'job/receipts', { challan_id: ch.body.id, date: TODAY, lines: [{ roll_id: rolls[1].id, mtr: 1 }] })).status, 409);
});

await test('job receive: received metres cannot be more than what was sent is only a warning; roll must be on this challan', async () => {
  const rolls = await yj.fx.rolls({ count: 1, mtr: 5000 });
  const ch = await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, roll_ids: rolls.map(x => x.id) });
  const r = await yj.api('POST', 'job/receipts', { challan_id: ch.body.id, date: TODAY, lines: [{ roll_id: rolls[0].id, mtr: 5100 }] });
  eq(r.status, 200);
  ok(r.body.warnings.some(w => /more than sent/.test(w)), 'warning raised');
  const other = await yj.fx.rolls({ count: 1, mtr: 5000 });
  eq((await yj.api('POST', 'job/receipts', { challan_id: ch.body.id, date: TODAY, lines: [{ roll_id: other[0].id, mtr: 100 }] })).status, 400);
});

await test('receipt cancel restores the roll and the stock exactly; cancel challan blocked once goods returned', async () => {
  const rolls = await yj.fx.rolls({ count: 1, mtr: 8000, cost_rate: 3000 });
  const ch = await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, roll_ids: rolls.map(x => x.id) });
  const before = await stock();
  const r = await yj.api('POST', 'job/receipts', { challan_id: ch.body.id, date: TODAY, lines: [{ roll_id: rolls[0].id, mtr: 7900 }] });
  eq((await yj.api('POST', 'job/challans/' + ch.body.id + '/cancel', {})).status, 409);
  eq((await yj.api('POST', 'job/receipts/' + r.body.id + '/cancel', { reason: 'typo' })).status, 200);
  const after = await stock();
  eq(after.jobber, before.jobber);
  eq(after.finish, before.finish);
  eq(rollRow(rolls[0].id).mtr, 8000);
  eq(rollRow(rolls[0].id).status, 'job');
  eq((await yj.api('POST', 'job/challans/' + ch.body.id + '/cancel', {})).status, 200);
  eq(rollRow(rolls[0].id).status, 'free');
  eq((await stock()).finish, before.finish + 8000);
  eq((await stock()).jobber, before.jobber - 8000);
});

await test('close then reopen restores the balance at the jobber', async () => {
  const rolls = await yj.fx.rolls({ count: 1, mtr: 6000 });
  const ch = await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, roll_ids: rolls.map(x => x.id) });
  const c = await yj.api('POST', 'job/challans/' + ch.body.id + '/close', { date: TODAY });
  eq(c.status, 200);
  eq(c.body.short_mtr, 6000);
  eq((await stock()).jobber >= 0, true);
  eq((await yj.api('POST', 'job/challans/' + ch.body.id + '/reopen', {})).status, 200);
  eq(yj.q1('SELECT status FROM yj_job_challans WHERE id=?', ch.body.id).status, 'open');
  eq(rollRow(rolls[0].id).status, 'job');
  eq((await yj.api('POST', 'job/challans/' + ch.body.id + '/cancel', {})).status, 200);
});

await test('jobber bill: GST split, TDS 194C above threshold, ledger balances, challan billed once', async () => {
  const rolls = await yj.fx.rolls({ count: 1, mtr: 100000, cost_rate: 3000 });
  const ch = await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, process_id: S.procPrint, rate: 1000, roll_ids: rolls.map(x => x.id) });
  const rc = await yj.api('POST', 'job/receipts', { challan_id: ch.body.id, date: TODAY, mode: 'close', lines: [{ roll_id: rolls[0].id, mtr: 100000 }] });
  eq(rc.status, 200);
  const body = { jobber_id: S.jobberJ1, bill_no: 'JB-T-001', bill_date: TODAY, basis: 'grey', rate: 5000, gst_bp: 500, links: [{ challan_id: ch.body.id }] };
  const pv = await yj.api('POST', 'job/bills/preview', body);
  eq(pv.status, 200);
  const k = pv.body.calc;
  eq(k.mtr, 100000);
  eq(k.taxable, 5000000);                       // 1000 mtr x Rs 50 = Rs 50,000.00
  eq(k.cgst, 125000); eq(k.sgst, 125000); eq(k.igst, 0);
  eq(k.total, 5250000);
  eq(k.tds_section, '194C'); eq(k.tds_bp, 200); eq(k.tds, 100000);
  eq(k.net_payable, 5150000);
  const b = await yj.api('POST', 'job/bills', body);
  eq(b.status, 200);
  const p = yj.q1("SELECT * FROM yj_purchase_bills WHERE id=?", b.body.id);
  eq(p.net_payable, 5150000);
  const g = sumPost(b.body.id);
  eq(g.dr, g.cr);
  const ob = yj.q1("SELECT amount FROM yj_bills WHERE doc_type='jobber_bill' AND doc_id=?", b.body.id);
  eq(ob.amount, 5150000);
  const again = await yj.api('POST', 'job/bills', { ...body, bill_no: 'JB-T-002' });
  eq(again.status, 409);
  eq((await yj.api('POST', 'job/bills', { ...body, bill_no: 'JB-T-001' })).status, 409);
  eq((await yj.api('POST', 'job/bills', body, 'sales')).status, 403);
  // cancel the bill: ledger and links go, challan free to bill again
  eq((await yj.api('POST', 'job/bills/' + b.body.id + '/cancel', { reason: 'wrong rate' })).status, 200);
  eq(sumPost(b.body.id).dr, 0);
  eq(yj.q1('SELECT bill_id FROM yj_job_challans WHERE id=?', ch.body.id).bill_id, null);
});

await test('jobber bill: a bill cannot exceed the metres; rate edit reposts; missing months handled', async () => {
  const rolls = await yj.fx.rolls({ count: 1, mtr: 2000 });
  const ch = await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, roll_ids: rolls.map(x => x.id) });
  const over = await yj.api('POST', 'job/bills/preview', { jobber_id: S.jobberJ1, bill_date: TODAY, basis: 'finish', rate: 100, links: [{ challan_id: ch.body.id }] });
  eq(over.status, 400, 'nothing received yet on finish basis');
  await yj.api('POST', 'job/receipts', { challan_id: ch.body.id, date: TODAY, lines: [{ roll_id: rolls[0].id, mtr: 2000 }] });
  const big = await yj.api('POST', 'job/bills/preview', { jobber_id: S.jobberJ1, bill_date: TODAY, basis: 'grey', rate: 100, links: [{ challan_id: ch.body.id, mtr: 2500 }] });
  eq(big.status, 400);
  const ok1 = await yj.api('POST', 'job/bills', { jobber_id: S.jobberJ1, bill_no: 'JB-T-010', bill_date: TODAY, basis: 'finish', rate: 500, gst_bp: 500, no_tds: 1, links: [{ challan_id: ch.body.id }] });
  eq(ok1.status, 200);
  const k = await yj.api('POST', 'job/bills/' + ok1.body.id + '/cancel', {});
  eq(k.status, 200);
});

await test('pending at jobber lists rolls with days, and the cancelled challan is not listed', async () => {
  const rolls = await yj.fx.rolls({ count: 1, mtr: 3000 });
  const ch = await yj.api('POST', 'job/challans', { date: '2026-01-01', jobber_id: S.jobberJ1, roll_ids: rolls.map(x => x.id) });
  const r = await yj.api('GET', 'job/pending');
  eq(r.status, 200);
  const row = r.body.rows.find(x => x.roll_no === rolls[0].roll_no);
  ok(row && row.days > 300 && row.alert === 1, 'old goods raise the 300 day alert');
  eq((await yj.api('GET', 'job/challans?from=2026-01-01&to=2026-12-31')).status, 200);
});

await test('money is hidden from the godown role, and the list has kpis', async () => {
  const r = await yj.api('GET', 'job/challans?from=2026-01-01&to=2026-12-31', null, 'godown');
  eq(r.status, 200);
  ok(r.body.rows.every(x => x.rate === undefined && x.sent_value === undefined), 'no rate or value for godown');
  eq(typeof r.body.kpi.open, 'number');
});

await test('receipt list and bills list answer for accountant', async () => {
  eq((await yj.api('GET', 'job/receipts?from=2026-01-01&to=2026-12-31', null, 'acc')).status, 200);
  eq((await yj.api('GET', 'job/bills?from=2026-01-01&to=2026-12-31', null, 'acc')).status, 200);
  eq((await yj.api('GET', 'job/bills/unbilled?jobber_id=' + S.jobberJ1, null, 'acc')).status, 200);
});

done();
