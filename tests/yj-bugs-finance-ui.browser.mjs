// YJ browser regressions: receipts popup amounts and paper (plain2 takes paise). Made-up data only.
// Run: node tests/yj-bugs-finance-ui.browser.mjs
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;

await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, date: '2026-11-01', credit_days: 90, interest_bp: 150 });
const rc = await api('POST', 'receipts', { date: '2026-12-05', party_id: S.custY, mode: 'cash', amount: 500000, bills: [] }, 'owner');
eq(rc.status, 200);

await test('YJF auto adjust: Rs 5,000 typed becomes Rs 5,000.00 on the bill row (not 50.00)', async () => {
  const b = await openYj(yj, { route: 'finance/receipts' });
  await b.page.evaluate(id => window.YJ.run('receipt.new', { party_id: id }), S.custX);
  await b.page.waitForTimeout(400);
  await b.page.fill('dialog.yjdlg[open] [name="amount"]', '5000');
  await b.page.click('dialog.yjdlg[open] [data-fact="auto"]');
  await b.page.waitForTimeout(150);
  const v = await b.page.locator('dialog.yjdlg[open] tr[data-bill] input[data-a="adj"]').first().inputValue();
  eq(v, '5000.00', 'bill adjustment shown in rupees');
  const adjTotal = await b.page.locator('dialog.yjdlg[open] [data-o="adj"]').textContent();
  eq(adjTotal, '5,000.00', 'adjusted total shown');
  eq(b.errors.length, 0, 'no page errors');
  await b.close();
});

await test('YJF receipt paper: amounts printed in rupees (Rs 5,000.00 receipt, not 50.00)', async () => {
  const b = await openYj(yj, { route: 'finance/receipts' });
  await b.page.evaluate(id => window.YJ.run('receipt.view', { id }), rc.body.id);
  await b.page.waitForTimeout(400);
  const txt = await b.page.locator('dialog.yjdlg[open]').innerText();
  ok(/5,?000\.00/.test(txt), 'paper shows 5,000.00 for the receipt amount');
  ok(!/\b50\.00\b/.test(txt), 'no 50.00 on the paper');
  eq(b.errors.length, 0, 'no page errors');
  await b.close();
});

done();
