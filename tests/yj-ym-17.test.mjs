// YM17: an asset put to use for less than 180 days in the year gets half the normal depreciation rate in that year
// (Income-tax Act, second proviso to Sec 32(1)); WDV method. Made-up data only. Run: node tests/yj-ym-17.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api } = yj;
const BANK = core.LED.BANK;
const mk = async (name, purchase_date, o = {}) => { const r = await api('POST', 'assets', { name, group_name: 'Plant & Machinery', purchase_date, cost: 1000000, dep_bp: 1500, method: 'wdv', paid_ledger_id: BANK, ...o }); if (r.status !== 200) throw new Error(JSON.stringify(r.body)); return r.body.id; };
const dep = (id, fy) => (yj.q1('SELECT amount FROM yj_asset_dep WHERE asset_id=? AND fy=?', id, fy) || {}).amount;

const full = await mk('Sample Machine April', '2026-04-10');            // in use the whole year
const d180 = await mk('Sample Machine 180 days', '2026-10-03');         // 3-Oct to 31-Mar = 180 days: full rate
const d179 = await mk('Sample Machine 179 days', '2026-10-04');         // 179 days: half rate
const late = await mk('Sample Machine December', '2026-12-20');         // 102 days: half rate
const slm = await mk('Sample Machine SLM', '2026-12-20', { method: 'slm' });

await test('YM17 the register tells which assets will get half rate this year', async () => {
  const rows = (await api('GET', 'assets?from=2026-04-01&to=2027-03-31')).body.rows;
  const by = id => rows.find(r => r.id === id);
  eq([by(full).half_year, by(d180).half_year, by(d179).half_year, by(late).half_year, by(slm).half_year], [false, false, true, true, false]);
  eq(by(late).days_used, 102);
});

await test('YM17 first year: under 180 days in use = half the rate (7.5% for 15%), 180 days or more = full rate', async () => {
  const r = await api('POST', 'assets/depreciate', { fy: '2627' });
  eq(r.status, 200, JSON.stringify(r.body));
  eq(dep(full, '2627'), 150000, 'whole year: 15% of Rs 10,000');
  eq(dep(d180, '2627'), 150000, 'exactly 180 days: full rate');
  eq(dep(d179, '2627'), 75000, '179 days: half rate');
  eq(dep(late, '2627'), 75000, 'bought 20-Dec: half rate');
  eq(dep(slm, '2627'), 150000, 'straight line assets are outside this rule (not on the income-tax block method)');
  eq(r.body.total, 150000 + 150000 + 75000 + 75000 + 150000); eq(r.body.half_rate, 2, 'the answer says how many got half rate');
  const gl = yj.q1("SELECT COALESCE(SUM(dr),0) AS dr FROM yj_gl WHERE ledger_id=?", core.LED.DEPRECIATION); eq(gl.dr, r.body.total, 'the journal carries the same total');
  const t = yj.q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl'); eq(t.dr, t.cr);
});

await test('YM17 next year: the normal rate on the written down value (the half is only for the first year)', async () => {
  const r = await api('POST', 'assets/depreciate', { fy: '2728' });
  eq(r.status, 200, JSON.stringify(r.body));
  eq(dep(late, '2728'), 138750, '15% of (10,000 - 750) = 1,387.50');
  eq(dep(full, '2728'), 127500); eq(r.body.half_rate, 0);
});

done();
