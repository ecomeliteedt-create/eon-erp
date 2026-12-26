// YM5: closing a year moves that year's profit or loss to Capital with one balanced ledger entry, once. Made-up data only.
// Run: node tests/yj-ym-5.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api } = yj;
const bal = id => { const r = yj.q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', id); return r.b; };
const rep = async (id, q) => { const r = await api('GET', 'reports/' + id + q); eq(r.status, 200, id + ' ' + JSON.stringify(r.body).slice(0, 200)); return r.body; };
const c = yj.c();
await core.batch(yj.db, [core.setSetting(c, 'books_start', '2025-04-01')]);

// FY 2526: sale Rs 1,00,000 (+5% GST), grey purchase Rs 60,000 (+5% GST) -> profit Rs 40,000
await yj.fx.invoice({ taxable: 10000000, date: '2026-01-15' });
await yj.fx.purchaseBill({ type: 'grey', taxable: 6000000, date: '2026-01-20' });
// FY 2627 (the running year): sale Rs 20,000
await yj.fx.invoice({ taxable: 2000000, date: '2026-06-10' });

await test('YM5 year close posts one balanced entry: nominal ledgers of the year to Capital', async () => {
  const cap0 = bal(core.LED.CAPITAL);
  const r = await api('POST', 'admin/years/close', { fy: '2526', note: 'Sample close' });
  eq(r.status, 200, JSON.stringify(r.body));
  const gl = yj.q("SELECT * FROM yj_gl WHERE src_type='year_close' AND src_id='2526'");
  ok(gl.length >= 3, 'closing lines written: ' + gl.length);
  eq(gl.reduce((s, l) => s + l.dr, 0), gl.reduce((s, l) => s + l.cr, 0), 'entry balances');
  eq(new Set(gl.map(l => l.entry_id)).size, 1, 'one entry'); eq(new Set(gl.map(l => l.date)).size, 1); eq(gl[0].date, '2026-03-31', 'dated the last day of the year');
  eq(bal(core.LED.CAPITAL) - cap0, -4000000, 'Capital credited with the profit Rs 40,000');
  eq(r.body.profit, 4000000, 'the answer tells the profit moved');
  // nominal ledgers of the closed year are zero as on the year end; the running year keeps its own
  const nom = yj.q1("SELECT COALESCE(SUM(gl.dr),0)-COALESCE(SUM(gl.cr),0) AS b FROM yj_gl gl JOIN yj_ledgers l ON l.id=gl.ledger_id JOIN yj_ledger_groups g ON g.id=l.group_id WHERE g.nature IN ('income','expense') AND gl.date<='2026-03-31'");
  eq(nom.b, 0, 'income and expense ledgers are zero at the year end');
  eq(bal(core.LED.SALES), -2000000, 'Sales carries only the running year');
});

await test('YM5 closing twice is refused and writes nothing more (also for two calls at once)', async () => {
  const n0 = yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_type='year_close'").n;
  eq((await api('POST', 'admin/years/close', { fy: '2526' })).status, 409);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_type='year_close'").n, n0);
  // a second database: two closes together
  const y2 = await makeYj(); await core.batch(y2.db, [core.setSetting(y2.c(), 'books_start', '2025-04-01')]);
  await y2.fx.invoice({ taxable: 500000, date: '2026-02-01' });
  const [a, b] = await Promise.all([y2.api('POST', 'admin/years/close', { fy: '2526' }), y2.api('POST', 'admin/years/close', { fy: '2526' })]);
  eq([a.status, b.status].sort(), [200, 409], JSON.stringify([a.body, b.body]));
  eq(y2.q1("SELECT COUNT(DISTINCT entry_id) AS n FROM yj_gl WHERE src_type='year_close'").n, 1, 'one closing entry');
  eq(y2.q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', core.LED.CAPITAL).b, -500000);
});

await test('YM5 reports after the close: P&L of the closed year still shows its figures, balance sheet and trial balance balance', async () => {
  const pnl = await rep('pnl', '?from=2025-04-01&to=2026-03-31');
  eq(pnl.rows.find(r => r.section === 'Result').amount, 4000000, 'P&L of the closed year keeps the profit (the closing entry is not income or expense)');
  const years = (await api('GET', 'admin/years')).body.rows.find(r => r.fy === '2526');
  eq(years.profit, 4000000, 'Year Closing list still shows the profit of the closed year'); eq(years.closed, 1);
  const bs = await rep('bsheet', '?to=2026-12-31');
  eq(bs.rows.find(r => r.side === 'Check').amount, 0, 'balance sheet check is zero');
  const capRow = bs.rows.find(r => r.ledger === 'Capital'); ok(capRow && capRow.amount === 4000000, 'Capital shows the profit moved: ' + JSON.stringify(capRow));
  const pRow = bs.rows.find(r => /^Profit/.test(r.ledger)); eq(pRow.amount, 2000000, 'profit line carries only the running year');
  const tb = await rep('trial', '?from=2026-04-01&to=2026-12-31');
  eq(tb.rows.reduce((s, r) => s + r.close, 0), 0, 'trial balance nets to zero');
  eq(tb.rows.find(r => r.ledger === 'Sales').open, 0, 'Sales opens the new year at zero');
  const ex = await rep('expense', '?from=2025-04-01&to=2026-03-31');
  ok(ex.rows.every(r => r.amount >= 0), 'expense report is not reduced by the closing entry: ' + JSON.stringify(ex.rows));
});

await test('YM5 a year with a loss debits Capital; a year with nothing posts no entry and still closes', async () => {
  const y3 = await makeYj(); await core.batch(y3.db, [core.setSetting(y3.c(), 'books_start', '2024-04-01')]);
  await y3.fx.purchaseBill({ type: 'grey', taxable: 300000, date: '2025-05-01' });
  const r1 = await y3.api('POST', 'admin/years/close', { fy: '2425' }); eq(r1.status, 200, JSON.stringify(r1.body)); eq(r1.body.profit, 0);
  eq(y3.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_type='year_close'").n, 0);
  const r2 = await y3.api('POST', 'admin/years/close', { fy: '2526' }); eq(r2.status, 200, JSON.stringify(r2.body)); eq(r2.body.profit, -300000);
  eq(y3.q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', core.LED.CAPITAL).b, 300000, 'loss debited to Capital');
});

done();
