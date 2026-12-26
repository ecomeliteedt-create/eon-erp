// YJ finance round 2 regressions: fixed assets (profit on sale must reach the profit and loss, not Suspense).
// Made-up data only. Run: node tests/yj-bugs-finance-r2-assets.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;

await test('YJF2-003 asset sale above the written-down value: the profit is an income ledger, not a Suspense balance', async () => {
  // machine bought for Rs 1,00,000.00 from the bank; sold for Rs 1,20,000.00 with nothing depreciated (WDV = cost)
  const a = await api('POST', 'assets', { name: 'Sample Loom 1', purchase_date: '2026-04-10', cost: 10000000, dep_bp: 0, method: 'wdv', paid_ledger_id: core.LED.BANK }, 'acc');
  eq(a.status, 200, 'asset saved');
  const s = await api('POST', `assets/${a.body.id}/dispose`, { kind: 'sold', date: '2026-12-20', sold_amount: 12000000, bank_ledger_id: core.LED.BANK }, 'acc');
  eq(s.status, 200, 'sale saved');
  eq(s.body.gain_loss, 2000000, 'gain Rs 20,000.00');
  const sus = yj.q1("SELECT COALESCE(SUM(cr),0) AS cr, COALESCE(SUM(dr),0) AS dr FROM yj_gl WHERE ledger_id=? AND src_type='voucher'", core.LED.SUSPENSE);
  eq(sus.cr - sus.dr, 0, 'nothing is left in Suspense');
  const gain = yj.q1("SELECT COALESCE(SUM(cr),0) - COALESCE(SUM(dr),0) AS v FROM yj_gl WHERE ledger_id=? AND vno=?", core.LED.GAIN_SALE, s.body.voucher_no);
  eq(gain.v, 2000000, 'the gain is credited to the profit on sale ledger');
  const pnl = await api('GET', 'reports/pnl?from=2026-04-01&to=2026-12-31', undefined, 'owner');
  eq(pnl.status, 200);
  ok(JSON.stringify(pnl.body.rows || pnl.body).includes('Profit on Sale'), 'profit and loss shows the profit on sale');
});

done();
