// YJF2-007: a loss on sale of an asset posts to Loss on Sale of Assets (L_LOSS_SALE), not Depreciation. Profit stays on L_GAIN_SALE.
// Made-up data only. Run: node tests/yj-bugs-finance-r2-loss.test.mjs
import { makeYj, makeYjDb, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api } = yj;
const sumOn = (ledger, vno) => yj.q1("SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl WHERE ledger_id=? AND vno=?", ledger, vno);

await test('YJF2-007 asset sold below the written-down value: the loss posts to Loss on Sale of Assets, not Depreciation', async () => {
  // machine bought for Rs 1,00,000.00; sold for Rs 80,000.00 with nothing depreciated (WDV = cost), so the loss is Rs 20,000.00
  const a = await api('POST', 'assets', { name: 'Sample Loom L1', purchase_date: '2026-04-10', cost: 10000000, dep_bp: 0, method: 'wdv', paid_ledger_id: core.LED.BANK }, 'acc');
  eq(a.status, 200, 'asset saved');
  const s = await api('POST', `assets/${a.body.id}/dispose`, { kind: 'sold', date: '2026-12-20', sold_amount: 8000000, bank_ledger_id: core.LED.BANK }, 'acc');
  eq(s.status, 200, 'sale saved');
  eq(s.body.gain_loss, -2000000, 'loss Rs 20,000.00');
  const loss = sumOn(core.LED.LOSS_SALE, s.body.voucher_no);
  eq(loss.dr - loss.cr, 2000000, 'the loss is debited to the loss on sale ledger');
  const dep = sumOn(core.LED.DEPRECIATION, s.body.voucher_no);
  eq(dep.dr + dep.cr, 0, 'nothing from this sale is posted to Depreciation');
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE ledger_id=? AND vno=?", core.LED.GAIN_SALE, s.body.voucher_no).n, 0, 'no gain line on a loss');
});

await test('YJF2-007 asset sold above the written-down value: the profit still posts to Profit on Sale of Assets', async () => {
  // machine bought for Rs 1,00,000.00; sold for Rs 1,30,000.00: profit Rs 30,000.00
  const a = await api('POST', 'assets', { name: 'Sample Loom P1', purchase_date: '2026-04-10', cost: 10000000, dep_bp: 0, method: 'wdv', paid_ledger_id: core.LED.BANK }, 'acc');
  const s = await api('POST', `assets/${a.body.id}/dispose`, { kind: 'sold', date: '2026-12-20', sold_amount: 13000000, bank_ledger_id: core.LED.BANK }, 'acc');
  eq(s.status, 200, 'sale saved');
  eq(s.body.gain_loss, 3000000, 'gain Rs 30,000.00');
  const gain = sumOn(core.LED.GAIN_SALE, s.body.voucher_no);
  eq(gain.cr - gain.dr, 3000000, 'the profit is credited to the profit on sale ledger');
  eq(sumOn(core.LED.LOSS_SALE, s.body.voucher_no).dr, 0, 'no loss line on a profit');
});

await test('YJF2-007 P&L shows the loss and the profit with correct totals', async () => {
  // with the two sales above: loss Rs 20,000.00 (expense), profit Rs 30,000.00 (income), net Rs 10,000.00
  const pnl = await api('GET', 'reports/pnl?from=2026-04-01&to=2026-12-31', undefined, 'owner');
  eq(pnl.status, 200, 'P&L opens');
  const rows = pnl.body.rows || pnl.body;
  const find = n => rows.find(r => r.ledger === n);
  eq(find('Loss on Sale of Assets').amount, 2000000, 'loss row amount');
  eq(find('Loss on Sale of Assets').section, 'Expense', 'loss is an expense line');
  eq(find('Profit on Sale of Assets').amount, 3000000, 'profit row amount');
  eq(find('Profit on Sale of Assets').section, 'Income', 'profit is an income line');
  eq(find('Net profit (income minus expense)').amount, 1000000, 'net profit = profit minus loss');
});

await test('YJF2-007 ensureSeed adds the loss ledger once; running it again does not duplicate', async () => {
  const d = makeYjDb();
  await core.ensureSeed(d);
  const count = () => d.raw.prepare("SELECT COUNT(*) AS n FROM yj_ledgers WHERE id='L_LOSS_SALE'").get().n;
  const sys = () => d.raw.prepare('SELECT COUNT(*) AS n FROM yj_ledgers WHERE system=1').get().n;
  eq(count(), 1, 'seeded once');
  const before = sys();
  await core.ensureSeed({ ...d }); // a second server instance on the same database
  eq(count(), 1, 'not duplicated');
  eq(sys(), before, 'no other system ledger added');
  // an older database without the new ledger: the seed adds only the missing row
  d.raw.prepare("DELETE FROM yj_ledgers WHERE id='L_LOSS_SALE'").run();
  eq(count(), 0, 'row removed for the test');
  await core.ensureSeed({ ...d });
  eq(count(), 1, 'added back on an older database');
  eq(sys(), before, 'the rest of the system ledgers unchanged');
  const row = d.raw.prepare("SELECT name, group_id, system FROM yj_ledgers WHERE id='L_LOSS_SALE'").get();
  eq([row.name, row.group_id, row.system], ['Loss on Sale of Assets', 'G_IND_EXP', 1], 'name, expense group, system');
});

await test('YJF2-007 the loss ledger is a protected system ledger: no delete, no switch off, no rename, no group change', async () => {
  const id = core.LED.LOSS_SALE;
  eq((await api('DELETE', 'ledgers/' + id, {})).status, 409, 'cannot delete');
  eq((await api('POST', 'ledgers/' + id + '/active', { active: 0 })).status, 409, 'cannot switch off');
  eq((await api('PUT', 'ledgers/' + id, { name: 'Loss', group_id: 'G_IND_EXP' })).status, 409, 'cannot rename');
  eq((await api('PUT', 'ledgers/' + id, { name: 'Loss on Sale of Assets', group_id: 'G_IND_INCOME' })).status, 409, 'cannot change group');
  eq((await api('PUT', 'ledgers/' + id, { name: 'Loss on Sale of Assets', group_id: 'G_IND_EXP', opening_dr: 0, opening_cr: 0 })).status, 200, 'same name and group is accepted');
  eq(yj.q1('SELECT name, system FROM yj_ledgers WHERE id=?', id).name, 'Loss on Sale of Assets', 'name unchanged');
});

done();
