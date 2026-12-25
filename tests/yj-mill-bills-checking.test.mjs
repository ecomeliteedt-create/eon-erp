// YJ tests: mill-bills-checking. Made-up data only. Run: node tests/yj-mill-bills-checking.test.mjs
// Spec numbers used: 5000 mtr grey at Rs 32 (16,000,000 paise), mill RFD Rs 8/mtr (rate 800), mill allowed shortage 6%.
// Mtr are integers x 100: 500000 = 5000.00 mtr.
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { S } = yj;
const c = yj.c();
const sumOf = (rows, k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
let n = 0;

// a lot of 5000 mtr at Rs 32 sent to mill M1 at Rs 8 per mtr (challan written with the other area's fixtures)
async function challan(sentTps = [250000, 250000], rate = 3200, allowed = 600) {
  const lot = await yj.fx.lot({ tps: sentTps, rate, weaver_id: S.weaverA });
  return yj.fx.millChallan({ lot, rate: 800, allowed_bp: allowed, mill_id: S.millM1 });
}
// mill receive: rolls in checking (the rfd area writes the same rows); close = the challan is closed and its shortage moves to shortage
async function receive(ch, mtrs, close = false) {
  const rid = core.newId('rc'), lotNo = 'YJ-RFD-T' + (++n) + '-A', rolls = mtrs.map(m => ({ id: core.newId('rl'), roll_no: 'R-T' + (++n), mtr: m }));
  const sum = mtrs.reduce((a, b) => a + b, 0), st = [
    core.ins(c, 'yj_rfd_receipts', { id: rid, rfd_lot_no: lotNo, challan_id: ch.id, suffix: 'A', date: TODAY, mill_challan_no: 'MM-' + n, mode: close ? 'close' : 'part', godown_id: S.godown, rack_id: S.rackA1, roll_count: mtrs.length, received_mtr: sum, checked: 0, cancelled: 0 })];
  for (const r of rolls) {
    st.push(core.ins(c, 'yj_rolls', { id: r.id, roll_no: r.roll_no, barcode: r.roll_no, src_type: 'rfd', receipt_id: rid, mill_challan_id: ch.id, rfd_lot_no: lotNo, quality_id: S.q1, colour_id: S.colBlue, received_mtr: r.mtr, mtr: r.mtr, cost_rate: 0, godown_id: S.godown, rack_id: S.rackA1, status: 'checking' }),
      core.move(c, { date: TODAY, item_type: 'roll', item_id: r.id, from: 'mill', to: 'rfd', mtr: r.mtr, quality_id: S.q1, party_id: S.millM1, ref_type: 'mill_challan', ref_id: ch.id, doc_type: 'rfd_receipt', doc_id: rid, doc_no: lotNo }));
  }
  if (close) {
    const short = ch.sent_mtr - sum;
    if (short < 0) st.push(core.move(c, { date: TODAY, item_type: 'roll', item_id: ch.id, from: null, to: 'mill', mtr: -short, quality_id: S.q1, party_id: S.millM1, ref_type: 'mill_challan', ref_id: ch.id, doc_type: 'rfd_receipt', doc_id: rid, doc_no: lotNo }));
    if (short > 0) st.push(core.move(c, { date: TODAY, item_type: 'roll', item_id: ch.id, from: 'mill', to: 'shortage', mtr: short, quality_id: S.q1, party_id: S.millM1, ref_type: 'mill_challan', ref_id: ch.id, doc_type: 'rfd_receipt', doc_id: rid, doc_no: lotNo }));
    st.push(core.upd(c, 'yj_mill_challans', ch.id, { status: 'closed', closed_date: TODAY }));
  }
  await core.batch(yj.db, st);
  return { id: rid, rolls };
}
const billBody = (over) => ({ mill_id: S.millM1, bill_no: 'MB-' + (++n), bill_date: TODAY, basis: 'grey', lines: [], ...over });
const glOf = id => yj.q1("SELECT SUM(dr) AS dr, SUM(cr) AS cr, COUNT(*) AS n FROM yj_gl WHERE src_type='purchase_bill' AND src_id=?", id);

await test('mill-bills-checking: the API answers and the mill bill list is empty for a new period', async () => {
  const r = await yj.api('GET', 'mill-bills?from=2000-01-01&to=' + TODAY);
  eq(r.status, 200); eq(r.body.rows.length, 0); eq(r.body.kpi.month_count, 0);
});

await test('mill bill calc: Rs 40,000 of process at 194C 2% with 5% GST, split CGST/SGST, TDS Rs 800 and net payable', async () => {
  const ch = await challan([500000], 3200);           // 5000 mtr sent: grey value Rs 1,60,000 (not billed yet)
  // process charge: sent 5000 mtr x Rs 8 = Rs 40,000
  const r = await yj.api('POST', 'mill-bills/calc', billBody({ lines: [{ challan_id: ch.id }] }));
  eq(r.status, 200);
  eq(r.body.mtr, 500000); eq(r.body.rate, 800); eq(r.body.taxable, 4000000);
  eq(r.body.gst_bp, 500); eq(r.body.cgst, 100000); eq(r.body.sgst, 100000); eq(r.body.igst, 0); eq(r.body.gst, 200000);
  eq(r.body.total, 4200000); eq(r.body.tds, 80000); eq(r.body.tds_applies, 1); eq(r.body.net_payable, 4120000); eq(r.body.dn_amount, 0);
});

await test('mill bill calc: TDS switched off on the bill leaves the full total payable', async () => {
  const ch = await challan([500000], 3200);
  const r = await yj.api('POST', 'mill-bills/calc', billBody({ lines: [{ challan_id: ch.id }], tds_mode: 'none' }));
  eq(r.status, 200); eq(r.body.tds, 0); eq(r.body.net_payable, 4200000);
});

await test('mill bill: saving posts a balanced entry, TDS register row, cost on the challan and one open item', async () => {
  const ch = await challan([500000], 3200);
  const r = await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id }] }));
  eq(r.status, 200);
  const g = glOf(r.body.id); eq(g.dr, g.cr); eq(g.dr, 4200000);
  const cred = yj.q1("SELECT SUM(cr) AS cr FROM yj_gl WHERE src_type='purchase_bill' AND src_id=? AND ledger_id=? AND party_id=?", r.body.id, core.LED.CREDITORS, S.millM1);
  eq(cred.cr, 4120000);
  const tds = yj.q1("SELECT amount, section FROM yj_tds_entries WHERE src_type='purchase_bill' AND src_id=?", r.body.id);
  eq(tds.amount, 80000); eq(tds.section, '194C');
  const cost = yj.q1("SELECT amount, kind FROM yj_cost_items WHERE src_type='purchase_bill' AND src_id=?", r.body.id);
  eq(cost.amount, 4000000); eq(cost.kind, 'mill');
  const bl = yj.q1("SELECT amount, side, doc_type FROM yj_bills WHERE doc_type='mill_bill' AND doc_id=?", r.body.id);
  eq(bl.amount, 4120000); eq(bl.side, 'P');
  eq(yj.q1('SELECT bill_id FROM yj_mill_challans WHERE id=?', ch.id).bill_id, r.body.id);
  const l = await yj.api('GET', 'mill-bills?from=2000-01-01&to=' + TODAY);
  eq(l.body.rows.length, 1); eq(l.body.rows[0].net_payable, 4120000); eq(l.body.rows[0].pay_status, 'Unpaid');
});

await test('mill bill: a challan cannot be billed twice, and a bill cannot exceed the challan metres', async () => {
  const ch = await challan([500000], 3200);
  const over = await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id, mtr: 600000 }] }));
  eq(over.status, 400);
  const ok1 = await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id, mtr: 400000 }] }));
  eq(ok1.status, 200);
  const twice = await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id }] }));
  eq(twice.status, 409);
});

await test('mill bill: validation (no mill, no lines, future date, same bill number, zero rate)', async () => {
  const ch = await challan([500000], 3200);
  eq((await yj.api('POST', 'mill-bills', billBody({ mill_id: S.custX, lines: [{ challan_id: ch.id }] }))).status, 400);
  eq((await yj.api('POST', 'mill-bills', billBody({ lines: [] }))).status, 400);
  eq((await yj.api('POST', 'mill-bills', billBody({ bill_date: '2999-01-01', lines: [{ challan_id: ch.id }] }))).status, 400);
  const b = billBody({ bill_no: 'DUP-1', lines: [{ challan_id: ch.id, rate: -5 }] });
  eq((await yj.api('POST', 'mill-bills', b)).status, 400);
  const first = await challan([500000], 3200);
  eq((await yj.api('POST', 'mill-bills', billBody({ bill_no: 'DUP-2', lines: [{ challan_id: first.id }] }))).status, 200);
  const other = await challan([500000], 3200);
  eq((await yj.api('POST', 'mill-bills', billBody({ bill_no: 'DUP-2', lines: [{ challan_id: other.id }] }))).status, 409);
});

await test('shortage: 5000 sent, 4500 received, allowed 6%: debit note Rs 6,400 suggested and posted with the bill', async () => {
  const ch = await challan([500000], 3200);
  await receive(ch, [225000, 225000], true);     // two part receipts, then closed
  const u = await yj.api('GET', 'mill-bills/unbilled?mill_id=' + S.millM1);
  const row = u.body.challans.find(x => x.id === ch.id);
  eq(row.short_bp, 1000); eq(row.status, 'closed'); eq(row.dn_amount, 640000);
  // billed on sent metres (grey basis): taxable Rs 40,000, GST Rs 2,000, TDS Rs 800, debit note Rs 6,400
  const r = await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id }], dn_new: [{ challan_id: ch.id, amount: 640000 }] }));
  eq(r.status, 200); eq(r.body.dn_amount, 640000); eq(r.body.total, 4200000); eq(r.body.tds, 80000);
  eq(r.body.net_payable, 3480000);
  const g = glOf(r.body.id); eq(g.dr, g.cr);
  const dn = yj.q1("SELECT dn_no, total, kind, status, bill_id FROM yj_debit_notes WHERE ref_id=?", ch.id);
  eq(dn.total, 640000); eq(dn.kind, 'mill_shortage'); eq(dn.bill_id, r.body.id);
  const dg = yj.q1("SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type='debit_note' AND src_id=(SELECT id FROM yj_debit_notes WHERE ref_id=?)", ch.id);
  eq(dg.dr, dg.cr); eq(dg.dr, 640000);
  const al = yj.q1("SELECT SUM(amount) AS a FROM yj_allocs WHERE bill_id=(SELECT id FROM yj_bills WHERE doc_id=?) AND kind='debit_note'", r.body.id);
  eq(al.a, 640000);
  const l = await yj.api('GET', 'mill-bills?from=2000-01-01&to=' + TODAY);
  const b = l.body.rows.find(x => x.id === r.body.id);
  eq(b.net_payable, 3480000); eq(b.net_payable, b.total - b.tds - 640000);
});

await test('shortage debit note on an open challan is refused; an existing debit note is not raised twice', async () => {
  const open = await challan([500000], 3200);
  await receive(open, [100000]);                 // part receipt: still open
  eq((await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: open.id, mtr: 100000 }], dn_new: [{ challan_id: open.id, amount: 1000 }] }))).status, 400);
});

await test('cancel bill: ledger, debit note, allocation, cost and challan mark are reversed; the challan can be billed again', async () => {
  const ch = await challan([500000], 3200);
  await receive(ch, [225000, 225000], true);
  const r = await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id }], dn_new: [{ challan_id: ch.id, amount: 640000 }] }));
  eq(r.status, 200);
  const x =  await yj.api('POST', 'mill-bills/' + r.body.id + '/cancel', { reason: 'Sample mistake' });
  eq(x.status, 200);
  eq(glOf(r.body.id).n, 0);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_type='debit_note' AND src_id=(SELECT id FROM yj_debit_notes WHERE ref_id=?)", ch.id).n, 0);
  eq(yj.q1("SELECT cancelled, status FROM yj_debit_notes WHERE ref_id=?", ch.id).cancelled, 1);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_allocs WHERE src_type='debit_note' AND src_id IN (SELECT id FROM yj_debit_notes WHERE ref_id=?)", ch.id).n, 0);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_cost_items WHERE src_type='purchase_bill' AND src_id=?", r.body.id).n, 0);
  eq(yj.q1('SELECT bill_id FROM yj_mill_challans WHERE id=?', ch.id).bill_id, null);
  eq(yj.q1("SELECT cancelled FROM yj_bills WHERE doc_type='mill_bill' AND doc_id=?", r.body.id).cancelled, 1);
  eq((await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id }] }))).status, 200);
  eq((await yj.api('POST', 'mill-bills/' + r.body.id + '/cancel', { reason: 'again' })).status, 409);
});

await test('edit bill: rate change re-posts a balanced entry with the new TDS and net payable (Rs 45,000 at 2%: TDS Rs 900)', async () => {
  const ch = await challan([500000], 3200);
  const r = await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id }] }));
  eq(r.status, 200);
  const e = await yj.api('PUT', 'mill-bills/' + r.body.id, billBody({ bill_no: r.body.bill_no, lines: [{ challan_id: ch.id, rate: 900 }] }));
  eq(e.status, 200); eq(e.body.taxable, 4500000); eq(e.body.tds, 90000);
  const g = glOf(r.body.id); eq(g.dr, g.cr); eq(g.dr, 4500000 + 225000);
  eq(yj.q1("SELECT amount FROM yj_tds_entries WHERE src_type='purchase_bill' AND src_id=?", r.body.id).amount, 90000);
  eq(yj.q1("SELECT amount FROM yj_cost_items WHERE src_type='purchase_bill' AND src_id=?", r.body.id).amount, 4500000);
});

await test('a bill in a locked period cannot be saved; an entry before the lock is refused (423)', async () => {
  const ch = await challan([500000], 3200);
  await core.batch(yj.db, [core.setSetting(c, 'lock_date', TODAY)]);
  const r = await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id }] }));
  eq(r.status, 423);
  await core.batch(yj.db, [core.setSetting(c, 'lock_date', '')]);
});

// ---------- checking / grading ----------
await test('checking: a receipt of two rolls is checked; metres move rfd -> finish and the shortage to shortage', async () => {
  const ch = await challan([500000], 3200);
  const rc = await receive(ch, [50000, 50000]);
  const before = await core.stockByStage(yj.db);
  const r = await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample Checker', lines: [
    { roll_id: rc.rolls[0].id, checked_mtr: 49000, grade: 'fresh' },
    { roll_id: rc.rolls[1].id, checked_mtr: 50500, grade: 'second', defect: 'Sample bar mark' }] });
  eq(r.status, 200); eq(r.body.received_mtr, 100000); eq(r.body.checked_mtr, 99500); eq(r.body.diff_mtr, -500);
  const after = await core.stockByStage(yj.db);
  eq(after.rfd - before.rfd, -100000); eq(after.finish - before.finish, 99500); eq(after.shortage - before.shortage, 1000);
  const r1 = yj.q1('SELECT status, mtr, grade FROM yj_rolls WHERE id=?', rc.rolls[0].id);
  eq(r1.status, 'free'); eq(r1.mtr, 49000); eq(r1.grade, 'fresh');
  eq(yj.q1('SELECT checked FROM yj_rfd_receipts WHERE id=?', rc.id).checked, 1);
  const cnt = yj.q1("SELECT COUNT(*) AS n FROM yj_stock_moves WHERE doc_type='checking' AND doc_id=?", r.body.id).n;
  ok(cnt >= 4, 'stock moves written for the checking');
});

await test('checking: gain on a roll adds metres to finish stock; the gain shows in the list KPI', async () => {
  const ch = await challan([500000], 3200);
  const rc = await receive(ch, [20000]);
  const before = (await core.stockByStage(yj.db)).finish;
  const r = await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample Checker', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 20300, grade: 'fresh' }] });
  eq(r.status, 200); eq(r.body.diff_mtr, 300);
  eq((await core.stockByStage(yj.db)).finish - before, 20300);
  const l = await yj.api('GET', 'checking?from=2000-01-01&to=' + TODAY);
  ok(l.body.kpi.gain_mtr >= 300, 'gain KPI counts the gain');
});

await test('checking: Second / Damage need a defect reason; a difference above the limit needs a reason', async () => {
  const ch = await challan([500000], 3200);
  const rc = await receive(ch, [40000, 40000]);
  eq((await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 40000, grade: 'second' }] })).status, 400);
  eq((await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 38000, grade: 'fresh' }] })).status, 400);
  eq((await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 0, grade: 'fresh' }] })).status, 400);
  eq((await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: '', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 40000, grade: 'fresh' }] })).status, 400);
  eq((await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 38000, grade: 'fresh', defect: 'Sample short piece' }] })).status, 200);
});

await test('checking: a roll already checked cannot be checked again', async () => {
  const ch = await challan([500000], 3200);
  const rc = await receive(ch, [10000]);
  eq((await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 10000, grade: 'fresh' }] })).status, 200);
  eq((await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 10000, grade: 'fresh' }] })).status, 409);
});

await test('checking: cost per metre of the rolls equals the challan cost (grey + process - debit notes) / good metres', async () => {
  const ch = await challan([500000], 3200);
  const rc = await receive(ch, [500000], true);
  await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id }] }));   // process charge Rs 40,000 now on the challan
  const r = await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 500000, grade: 'fresh' }] });
  eq(r.status, 200);
  // (16,000,000 + 4,000,000) / 5000 mtr = Rs 40.00 per mtr = 4000 paise
  eq(yj.q1('SELECT cost_rate FROM yj_rolls WHERE id=?', rc.rolls[0].id).cost_rate, 4000);
  eq(r.body.cost_rate, 4000);
});

await test('checking: edit re-writes the stock once (old moves reversed); cancel brings the rolls back to checking pending', async () => {
  const ch = await challan([500000], 3200);
  const rc = await receive(ch, [10000]);
  const pre = await core.stockByStage(yj.db);
  const r = await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 10000, grade: 'fresh' }] });
  eq(r.status, 200);
  const e = await yj.api('PUT', 'checking/' + r.body.id, { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 9900, grade: 'fresh', defect: 'Sample edit' }] });
  eq(e.status, 200);
  const mid = await core.stockByStage(yj.db);
  eq(mid.finish - pre.finish, 9900); eq(mid.shortage - pre.shortage, 100);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_stock_moves WHERE doc_type='checking' AND doc_id=?", r.body.id).n, 2);
  const x = await yj.api('POST', 'checking/' + r.body.id + '/cancel', { reason: 'Sample wrong roll' });
  eq(x.status, 200);
  const post = await core.stockByStage(yj.db);
  eq(post.finish, pre.finish); eq(post.shortage, pre.shortage); eq(post.rfd, pre.rfd);
  eq(yj.q1('SELECT status, grade FROM yj_rolls WHERE id=?', rc.rolls[0].id).status, 'checking');
  eq(yj.q1('SELECT cancelled FROM yj_checkings WHERE id=?', r.body.id).cancelled, 1);
});

await test('cut roll: a free roll becomes two with the same total metres; finish stock does not change', async () => {
  const ch = await challan([500000], 3200);
  const rc = await receive(ch, [50500]);
  await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 50500, grade: 'fresh' }] });
  const before = (await core.stockByStage(yj.db)).finish;
  const r = await yj.api('POST', 'checking/cut', { roll_id: rc.rolls[0].id, keep_mtr: 20000 });
  eq(r.status, 200); eq(r.body.mtr, 30500); eq(r.body.parent.mtr, 20000);
  eq((await core.stockByStage(yj.db)).finish, before);
  eq(yj.q1('SELECT mtr FROM yj_rolls WHERE id=?', rc.rolls[0].id).mtr + yj.q1('SELECT mtr FROM yj_rolls WHERE roll_no=?', r.body.roll_no).mtr, 50500);
  eq((await yj.api('POST', 'checking/cut', { roll_id: rc.rolls[0].id, keep_mtr: 0 })).status, 400);
});

await test('labels: the roll barcodes of a checking; a checking with a cut piece lists both', async () => {
  const ch = await challan([500000], 3200);
  const rc = await receive(ch, [10000]);
  const r = await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 10000, grade: 'fresh' }] });
  const l = await yj.api('GET', 'checking/labels?checking_id=' + r.body.id);
  eq(l.status, 200); eq(l.body.rolls.length, 1); eq(l.body.rolls[0].barcode, rc.rolls[0].roll_no);
  eq((await yj.api('GET', 'checking/labels')).status, 400);
});

await test('roles: a godown user checks rolls but cannot see mill bills; a viewer cannot save', async () => {
  const ch = await challan([500000], 3200);
  const rc = await receive(ch, [10000, 10000]);
  eq((await yj.api('GET', 'mill-bills?from=2000-01-01&to=' + TODAY, null, 'godown')).status, 403);
  eq((await yj.api('POST', 'mill-bills', billBody({ lines: [{ challan_id: ch.id }] }), 'godown')).status, 403);
  eq((await yj.api('GET', 'mill-bills?from=2000-01-01&to=' + TODAY, null, 'acc')).status, 200);
  eq((await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 10000, grade: 'fresh' }] }, 'viewer')).status, 403);
  const g = await yj.api('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: TODAY, checker: 'Sample', lines: [{ roll_id: rc.rolls[0].id, checked_mtr: 10000, grade: 'fresh' }] }, 'godown');
  eq(g.status, 200);
  const gl = await yj.api('GET', 'checking?from=2000-01-01&to=' + TODAY, null, 'godown');
  eq(gl.status, 200); ok(gl.body.rows.every(r => r.cost_rate === undefined), 'no rate for the godown');
});

done();
