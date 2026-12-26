// YJ tests: inventory (finish stock, samples / approval, physical stock check, raw material). Made-up data only.
// Run: node tests/yj-inventory.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { S } = yj;
const c = yj.c();
const snap = async () => core.stockByStage(yj.db);
const glSum = (src, id) => yj.q1('SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type = ? AND src_id = ?', src, id);
const rollRow = id => yj.q1('SELECT * FROM yj_rolls WHERE id = ?', id);

// a roll put straight into a godown (made-up), with its stock move: the same layout the other areas write
async function rollIn({ godown = S.godown, rack = S.rackA1, mtr = 10000, cost = 4444, status = 'free', date = TODAY, colour = S.colBlue } = {}) {
  const id = core.newId('rl'), roll_no = 'R-I' + core.newId('n').slice(-6);
  const st = [core.ins(c, 'yj_rolls', { id, roll_no, barcode: roll_no, src_type: 'rfd', quality_id: S.q1, colour_id: colour, grade: 'fresh', received_mtr: mtr, mtr, cost_rate: cost,
    godown_id: godown, rack_id: rack, status, finish_date: date })];
  if (status === 'gone') { /* written off: its stock went out earlier, no move here */ }
  else if (status === 'sold') st.push(core.move(c, { date, item_type: 'roll', item_id: id, from: null, to: 'finish', mtr, quality_id: S.q1, doc_type: 'opening', doc_id: id, doc_no: roll_no }),
    core.move(c, { date, item_type: 'roll', item_id: id, from: 'finish', to: 'sold', mtr, quality_id: S.q1, doc_type: 'sale_challan', doc_id: id, doc_no: roll_no }));
  else st.push(core.move(c, { date, item_type: 'roll', item_id: id, from: null, to: 'finish', mtr, quality_id: S.q1, doc_type: 'opening', doc_id: id, doc_no: roll_no }));
  await core.batch(yj.db, st);
  return { id, roll_no, mtr };
}

// second godown with a rack (used by the transfer tests)
const GD2 = 'GD_T2', RK2 = 'RK_T2B';
await core.batch(yj.db, [core.ins(c, 'yj_godowns', { id: GD2, name: 'Sample Godown 2' }), core.ins(c, 'yj_racks', { id: RK2, godown_id: GD2, name: 'B-1' })]);

// ---------- finish stock: list, money by role, age ----------
await test('finish stock list: value is metres x cost per metre (exact paise)', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 5000, cost_rate: 4444 });
  const res = await yj.api('GET', 'finish');
  eq(res.status, 200);
  const row = res.body.rows.find(x => x.id === r.id);
  ok(row, 'roll is listed');
  eq(row.value, 222200);               // 50.00 m x Rs 44.44 = Rs 2,222.00
  eq(row.cost_rate, 4444);
  eq(row.status, 'free');
  eq(row.status_label, 'Free');
});

await test('finish stock: godown role never sees cost or value', async () => {
  const res = await yj.api('GET', 'finish', null, 'godown');
  eq(res.status, 200);
  ok(res.body.rows.length > 0);
  ok(!('cost_rate' in res.body.rows[0]) && !('value' in res.body.rows[0]), 'no money fields');
});

await test('finish stock: age counts from the day the roll came into finish stock', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 3000, date: calc.addDays(TODAY, -10) });
  const row = (await yj.api('GET', 'finish')).body.rows.find(x => x.id === r.id);
  eq(row.age, 10);
});

await test('finish stock: rolls at the jobber and on sample are listed with their own status words', async () => {
  const j = await yj.fx.rolls({ count: 1, mtr: 1000, status: 'job' });
  const s = await yj.fx.rolls({ count: 1, mtr: 1000, status: 'sample' });
  const rows = (await yj.api('GET', 'finish')).body.rows;
  eq(rows.find(x => x.id === j[0].id).status_label, 'At Job');
  eq(rows.find(x => x.id === s[0].id).status_label, 'Sample');
});

await test('roll view: history and the roll itself, godown gets no money', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 2000 });
  const v = await yj.api('GET', 'finish/' + r.id);
  eq(v.status, 200);
  eq(v.body.roll.roll_no, r.roll_no);
  ok(Array.isArray(v.body.history));
  const g = await yj.api('GET', 'finish/' + r.id, null, 'godown');
  ok(!('cost_rate' in g.body.roll));
  eq((await yj.api('GET', 'finish/nope-does-not-exist')).status, 404);
});

// ---------- transfer ----------
await test('transfer: moves the roll to the new rack, writes the transfer log, no stock change', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 4000 });
  const before = await snap();
  const res = await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: GD2, to_rack_id: RK2, date: TODAY }, 'acc');
  eq(res.status, 200);
  const row = rollRow(r.id);
  eq(row.godown_id, GD2); eq(row.rack_id, RK2);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_roll_transfers WHERE roll_id = ?', r.id).n, 1);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_audit WHERE tbl = ? AND row_id = ?', 'yj_rolls', r.id).n >= 1, true);
  const after = await snap();
  eq(after.finish, before.finish);
});

await test('transfer: rack must belong to the chosen godown', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 1000 });
  const res = await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: GD2, to_rack_id: S.rackA2 }, 'acc');
  eq(res.status, 400);
});

await test('transfer: same rack twice is refused; a rolled job roll is refused', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 1000 });
  eq((await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: S.godown, to_rack_id: S.rackA1 }, 'acc')).status, 400);
  const [j] = await yj.fx.rolls({ count: 1, mtr: 1000, status: 'job' });
  eq((await yj.api('POST', 'finish/transfer', { roll_ids: [j.id], to_godown_id: GD2, to_rack_id: RK2 }, 'acc')).status, 409);
});

await test('transfer: sales and viewer roles are refused; a missing roll is 404', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 1000 });
  eq((await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: GD2, to_rack_id: RK2 }, 'sales')).status, 403);
  eq((await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: GD2, to_rack_id: RK2 }, 'viewer')).status, 403);
  eq((await yj.api('POST', 'finish/transfer', { roll_ids: ['nope_roll'], to_godown_id: GD2, to_rack_id: RK2 }, 'acc')).status, 404);
});

// ---------- grade ----------
await test('change grade: accountant can, sales cannot, a roll at the jobber cannot', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 1000 });
  eq((await yj.api('POST', 'finish/grade', { roll_ids: [r.id], grade: 'second' }, 'sales')).status, 403);
  eq((await yj.api('POST', 'finish/grade', { roll_ids: [r.id], grade: 'second' }, 'acc')).status, 200);
  eq(rollRow(r.id).grade, 'second');
  const [j] = await yj.fx.rolls({ count: 1, mtr: 1000, status: 'job' });
  eq((await yj.api('POST', 'finish/grade', { roll_ids: [j.id], grade: 'damage' }, 'acc')).status, 409);
  eq((await yj.api('POST', 'finish/grade', { roll_ids: [r.id], grade: 'cut' }, 'acc')).status, 400);
});

// ---------- sample / approval ----------
await test('give sample: rolls go to Sample, value stays in stock, balanced stock move', async () => {
  const [a, b] = await yj.fx.rolls({ count: 2, mtr: 5000, cost_rate: 4444 });
  const before = await snap();
  const res = await yj.api('POST', 'samples', { customer_id: S.custX, roll_ids: [a.id, b.id], expected_date: calc.addDays(TODAY, 15), remarks: 'Sample Shirting approval' }, 'acc');
  eq(res.status, 200);
  ok(/^YJ-SMP-/.test(res.body.sample_no), 'sample number from the series');
  eq(rollRow(a.id).status, 'sample');
  eq(rollRow(b.id).status, 'sample');
  const after = await snap();
  eq(after.sample - before.sample, 10000);
  eq(after.finish - before.finish, -10000);
  const s = yj.q1('SELECT * FROM yj_samples WHERE id = ?', res.body.id);
  eq(s.mtr, 10000); eq(s.roll_count, 2); eq(s.status, 'out');
});

await test('give sample: big value gives the e-way reminder, small value does not', async () => {
  const [big] = await yj.fx.rolls({ count: 1, mtr: 200000, cost_rate: 4444 });   // 2000 m x Rs 44.44 = Rs 88,880
  const r1 = await yj.api('POST', 'samples', { customer_id: S.custX, roll_ids: [big.id] }, 'acc');
  eq(r1.status, 200);
  eq(r1.body.warnings.length, 1);
  const [small] = await yj.fx.rolls({ count: 1, mtr: 1000, cost_rate: 4444 });
  const r2 = await yj.api('POST', 'samples', { customer_id: S.custX, roll_ids: [small.id] }, 'acc');
  eq(r2.body.warnings.length, 0);
});

await test('give sample: only a customer, only Free rolls', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 1000 });
  eq((await yj.api('POST', 'samples', { customer_id: S.weaverA, roll_ids: [r.id] }, 'acc')).status, 400);
  const [j] = await yj.fx.rolls({ count: 1, mtr: 1000, status: 'job' });
  eq((await yj.api('POST', 'samples', { customer_id: S.custX, roll_ids: [j.id] }, 'acc')).status, 409);
});

await test('sample return: partial return is Part, stock comes back, a second return is refused', async () => {
  const [a, b] = await yj.fx.rolls({ count: 2, mtr: 3000 });
  const s = (await yj.api('POST', 'samples', { customer_id: S.custX, roll_ids: [a.id, b.id] }, 'acc')).body;
  const before = await snap();
  eq((await yj.api('POST', 'samples/' + s.id + '/return', { roll_ids: [a.id] }, 'acc')).status, 200);
  eq(rollRow(a.id).status, 'free');
  eq(yj.q1('SELECT status FROM yj_samples WHERE id = ?', s.id).status, 'part');
  const after = await snap();
  eq(after.sample - before.sample, -3000);
  eq(after.finish - before.finish, 3000);
  eq((await yj.api('POST', 'samples/' + s.id + '/return', { roll_ids: [a.id] }, 'acc')).status, 409);
  // cancel is refused while a roll is still out? b is still out, but a was returned: cancel refused
  eq((await yj.api('POST', 'samples/' + s.id + '/cancel', {}, 'acc')).status, 409);
  eq((await yj.api('POST', 'samples/' + s.id + '/return', { roll_ids: [b.id] }, 'acc')).status, 200);
  eq(yj.q1('SELECT status FROM yj_samples WHERE id = ?', s.id).status, 'returned');
});

await test('sample cancel: all rolls still out, the moves and roll status are reversed', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 2500 });
  const s = (await yj.api('POST', 'samples', { customer_id: S.custX, roll_ids: [r.id] }, 'acc')).body;
  const before = await snap();
  eq((await yj.api('POST', 'samples/' + s.id + '/cancel', {}, 'acc')).status, 200);
  eq(rollRow(r.id).status, 'free');
  eq(yj.q1('SELECT cancelled FROM yj_samples WHERE id = ?', s.id).cancelled, 1);
  const after = await snap();
  eq(after.sample - before.sample, -2500);
  eq(after.finish - before.finish, 2500);
  const list = (await yj.api('GET', 'samples')).body;
  ok(!list.rows.some(x => x.id === s.id), 'cancelled sample is not listed');
});

await test('sample list: rows, days and the KPI counts', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 1500 });
  const s = (await yj.api('POST', 'samples', { customer_id: S.custX, date: calc.addDays(TODAY, -5), roll_ids: [r.id], expected_date: calc.addDays(TODAY, -2) }, 'acc')).body;
  const res = await yj.api('GET', 'samples');
  eq(res.status, 200);
  const row = res.body.rows.find(x => x.id === s.id);
  eq(row.status_label, 'Out');
  eq(row.overdue, true);
  ok(res.body.kpi.out_rolls >= 1);
  const detail = await yj.api('GET', 'samples/' + s.id);
  eq(detail.body.items.length, 1);
  eq(detail.body.items[0].mtr, 1500);
});

// ---------- physical stock check (its own made-up godown, so the book is exactly what this test puts there) ----------
const GDC = 'GD_SC', RKC = 'RK_SC';
await core.batch(yj.db, [core.ins(c, 'yj_godowns', { id: GDC, name: 'Check Godown' }), core.ins(c, 'yj_racks', { id: RKC, godown_id: GDC, name: 'C-1' })]);
const rOk = await rollIn({ godown: GDC, rack: RKC, mtr: 10000, cost: 4444 });
const rShort = await rollIn({ godown: GDC, rack: RKC, mtr: 10000, cost: 4444 });
const rMissing = await rollIn({ godown: GDC, rack: RKC, mtr: 10000, cost: 4444 });
const rSold = await rollIn({ godown: GDC, rack: RKC, mtr: 10000, cost: 4444, status: 'sold' });
const rWrittenOff = await rollIn({ godown: GDC, rack: RKC, mtr: 0, cost: 4444, status: 'gone' });
let chk = null;

await test('stock check: start takes the book of free and booked rolls in the godown only', async () => {
  const res = await yj.api('POST', 'stock-checks', { godown_id: GDC, date: TODAY, checked_by: 'Sample Checker' }, 'acc');
  eq(res.status, 200);
  ok(/^YJ-PSC-/.test(res.body.check_no));
  eq(res.body.book_rolls, 3);
  chk = res.body.id;
  const again = await yj.api('POST', 'stock-checks', { godown_id: GDC, date: TODAY }, 'acc');
  eq(again.status, 409, 'one open check per godown');
});

await test('stock check: scan rules: unknown roll, sold roll, double scan', async () => {
  eq((await yj.api('POST', 'stock-checks/' + chk + '/scan', { code: 'NO-SUCH-ROLL' }, 'acc')).status, 404);
  eq((await yj.api('POST', 'stock-checks/' + chk + '/scan', { code: rSold.roll_no }, 'acc')).status, 409);
  eq((await yj.api('POST', 'stock-checks/' + chk + '/scan', { code: rOk.roll_no }, 'acc')).status, 200);
  eq((await yj.api('POST', 'stock-checks/' + chk + '/scan', { code: rOk.roll_no }, 'acc')).status, 409);
  eq((await yj.api('POST', 'stock-checks/' + chk + '/scan', { code: rShort.roll_no, found_mtr: 9000 }, 'acc')).status, 200);
  eq((await yj.api('POST', 'stock-checks/' + chk + '/scan', { code: rWrittenOff.roll_no }, 'acc')).status, 400, 'written-off roll needs metres');
  eq((await yj.api('POST', 'stock-checks/' + chk + '/scan', { code: rWrittenOff.roll_no, found_mtr: 4000 }, 'acc')).status, 200);
});

await test('stock check: detail has the metre differences and values (exact)', async () => {
  const d = (await yj.api('GET', 'stock-checks/' + chk)).body;
  const by = n => d.items.find(i => i.item_no === n);
  eq(by(rOk.roll_no).state, 'ok');
  eq(by(rShort.roll_no).state, 'short');
  eq(by(rShort.roll_no).diff, -1000);
  eq(by(rShort.roll_no).diff_value, -44440);        // 10 m x Rs 44.44
  eq(by(rMissing.roll_no).state, 'missing');
  eq(by(rMissing.roll_no).diff_value, -444400);     // 100 m x Rs 44.44
  eq(by(rWrittenOff.roll_no).state, 'extra');
  eq(by(rWrittenOff.roll_no).diff_value, 177760);   // 40 m x Rs 44.44
  eq(d.summary.book, 3);
  eq(d.summary.scanned, 3);
  eq(d.summary.missing, 1);
  eq(d.summary.diff_value, -444400 - 44440 + 177760);
});

await test('stock check: post is refused before finish, and for a non-owner', async () => {
  eq((await yj.api('POST', 'stock-checks/' + chk + '/post', {}, 'owner')).status, 409);
  await yj.api('POST', 'stock-checks/' + chk + '/finish', {}, 'acc');
  eq((await yj.api('POST', 'stock-checks/' + chk + '/post', {}, 'acc')).status, 403);
  eq((await yj.api('POST', 'stock-checks/' + chk + '/scan', { code: rMissing.roll_no }, 'acc')).status, 409, 'finished check takes no scans');
});

await test('stock check: post writes the movements, the Stock Adj voucher balances, and rolls end in the right state', async () => {
  const before = await snap();
  const res = await yj.api('POST', 'stock-checks/' + chk + '/post', {}, 'owner');
  eq(res.status, 200);
  eq(res.body.loss, 444400 + 44440);
  eq(res.body.gain, 177760);
  const after = await snap();
  eq(after.finish - before.finish, -10000 - 1000 + 4000);
  eq(after.adjust - before.adjust, 10000 + 1000);
  eq(rollRow(rMissing.id).status, 'gone'); eq(rollRow(rMissing.id).mtr, 0);
  eq(rollRow(rShort.id).mtr, 9000);
  eq(rollRow(rWrittenOff.id).status, 'free'); eq(rollRow(rWrittenOff.id).mtr, 4000);
  const g = glSum('stock_check', chk);
  eq(g.dr, g.cr, 'the voucher balances');
  eq(g.dr, 444400 + 44440 + 177760);
  eq((await yj.api('POST', 'stock-checks/' + chk + '/post', {}, 'owner')).status, 409, 'posted once only');
});

await test('stock check: a roll that changed after the check started blocks the post', async () => {
  const r = await rollIn({ godown: GDC, rack: RKC, mtr: 6000, cost: 4444 });
  const id = (await yj.api('POST', 'stock-checks', { godown_id: GDC, date: TODAY }, 'acc')).body;
  const scan = await yj.api('POST', 'stock-checks/' + id.id + '/scan', { code: r.roll_no }, 'acc');
  eq(scan.status, 200);
  await yj.api('POST', 'stock-checks/' + id.id + '/finish', {}, 'acc');
  yj.db.raw.prepare("UPDATE yj_rolls SET mtr = 5000 WHERE id = ?").run(r.id);   // changed by another document in the meantime
  eq((await yj.api('POST', 'stock-checks/' + id.id + '/post', {}, 'owner')).status, 409);
});

// ---------- raw material ----------
let rm = null;
await test('raw material: create with opening stock; balance is the sum of moves', async () => {
  const res = await yj.api('POST', 'rm', { name: 'Sample Dye Y', unit: 'KG', gst_bp: 500, min_qty: 100000, opening_qty: 500000 }, 'acc');
  eq(res.status, 200);
  rm = res.body.id;
  const list = (await yj.api('GET', 'rm')).body;
  const row = list.rows.find(x => x.id === rm);
  eq(row.balance, 500000);            // 5,000.00 KG
  eq(row.low, false);
});

await test('raw material: issue cannot go over the balance; godown can issue', async () => {
  eq((await yj.api('POST', 'rm/' + rm + '/moves', { type: 'out', qty: 600000 }, 'godown')).status, 400);
  eq((await yj.api('POST', 'rm/' + rm + '/moves', { type: 'out', qty: 100000 }, 'godown')).status, 200);
  eq((await yj.api('GET', 'rm')).body.rows.find(x => x.id === rm).balance, 400000);
});

await test('raw material: inward with a supplier bill: amount, GST split and bill balance exactly', async () => {
  // 2,000 kg x Rs 50 = Rs 1,00,000.00; GST 5% on the same-state supplier = CGST 2,500 + SGST 2,500
  const res = await yj.api('POST', 'rm/' + rm + '/moves', { type: 'in', qty: 200000, rate: 5000, party_id: S.weaverA, bill_no: 'SB-RM-1', date: TODAY }, 'acc');
  eq(res.status, 200);
  const m = yj.q1('SELECT * FROM yj_rm_moves WHERE id = ?', res.body.id);
  eq(m.amount, 10000000);            // 2,000 kg x Rs 50 = Rs 1,00,000.00 (paise)
  eq(m.qty, 200000);
  const b = yj.q1('SELECT * FROM yj_bills WHERE id = ?', m.bill_id);
  eq(b.amount, 10500000);
  eq(b.side, 'P');
  const g = glSum('purchase_bill', res.body.id);
  eq(g.dr, g.cr, 'the purchase entry balances');
  eq(g.cr, 10500000);
  eq(yj.q1("SELECT SUM(dr) AS d FROM yj_gl WHERE src_type = 'purchase_bill' AND src_id = ? AND ledger_id = ?", res.body.id, core.LED.CGST_IN).d, 250000);
});

await test('raw material: an inward with a rate needs a supplier and a bill number', async () => {
  eq((await yj.api('POST', 'rm/' + rm + '/moves', { type: 'in', qty: 1000, rate: 5000 }, 'acc')).status, 400);
  eq((await yj.api('POST', 'rm/' + rm + '/moves', { type: 'in', qty: 1000, rate: 5000, party_id: S.weaverA }, 'acc')).status, 400);
});

await test('raw material: adjustment is owner only and cannot make a negative balance', async () => {
  eq((await yj.api('POST', 'rm/' + rm + '/moves', { type: 'adjust', qty: -500 }, 'acc')).status, 403);
  eq((await yj.api('POST', 'rm/' + rm + '/moves', { type: 'adjust', qty: -500 }, 'owner')).status, 200);
  eq((await yj.api('GET', 'rm')).body.rows.find(x => x.id === rm).balance, 500000 - 100000 + 200000 - 500 );
  eq((await yj.api('POST', 'rm/' + rm + '/moves', { type: 'adjust', qty: -10000000 }, 'owner')).status, 400);
});

await test('raw material: item detail: running balance; godown sees no rates', async () => {
  const d = (await yj.api('GET', 'rm/' + rm)).body;
  eq(d.moves[d.moves.length - 1].running, d.item.balance);
  const g = (await yj.api('GET', 'rm/' + rm, null, 'godown')).body;
  ok(!('rate' in g.moves[0]) && !('amount' in g.moves[0]));
});

await test('raw material: a viewer cannot write, a godown cannot create items', async () => {
  eq((await yj.api('POST', 'rm', { name: 'Sample Blocked Item' }, 'viewer')).status, 403);
  eq((await yj.api('POST', 'rm', { name: 'Sample Blocked Item' }, 'godown')).status, 403);
});

done();
