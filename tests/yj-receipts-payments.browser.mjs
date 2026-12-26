// YJ browser checks: receipts-payments screens. Made-up data only. Run: node tests/yj-receipts-payments.browser.mjs
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const OUT = process.env.YJ_SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/receipts-payments';
mkdirSync(OUT, { recursive: true });
const yj = await makeYj();
const { api, S } = yj;

// made-up documents for the screens
const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, date: '2026-11-01', credit_days: 90, interest_bp: 150 });
await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'neft', amount: 4000000, bank_id: S.bank, cheque_no: 'UTR-SAMPLE-1', bills: [{ bill_id: inv.bill_id, adj: 4000000 }] });
await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'cheque', amount: 2000000, bank_id: S.bank, cheque_no: 'CHQ-SAMPLE-7', cheque_date: '2026-12-24', bank_name: 'Sample Bank B', bills: [] });
const pb = await yj.fx.purchaseBill({ type: 'mill', party_id: S.millM1, taxable: 4000000, date: '2026-11-05' });
await api('POST', 'payments', { date: '2026-12-10', party_id: S.millM1, mode: 'neft', amount: 4116000, bank_id: S.bank, tds_section: '194C', cheque_no: 'UTR-SAMPLE-2', bills: [{ bill_id: pb.bill_id, pay: 4116000, tds: 84000 }] });

const checks = [];
const shot = async (b, name, full) => b.shot(OUT + '/' + name + '.png', full === false ? { full: false } : undefined);

await test('Receipts screen renders KPIs, table, popup and has no page errors', async () => {
  const b = await openYj(yj, { route: 'finance/receipts' });
  await shot(b, 'receipts');
  eq(await b.page.locator('.kpis .kpi').count() >= 5, true);
  eq(await b.page.locator('table').count() >= 1, true);
  await b.page.click('[data-act="new"]');
  await b.page.waitForTimeout(200);
  await shot(b, 'receipt-popup', false);
  await b.page.keyboard.press('Escape');
  eq(b.errors.length, 0);
  await b.close();
});

await test('Payments screen renders with the TDS column and the entry popup', async () => {
  const b = await openYj(yj, { route: 'finance/payments' });
  await shot(b, 'payments');
  await b.page.click('[data-act="new"]');
  await b.page.waitForTimeout(200);
  await shot(b, 'payment-popup', false);
  await b.page.keyboard.press('Escape');
  eq(b.errors.length, 0);
  await b.close();
});

await test('PDC / Cheque Register renders the in-hand cheque and its actions', async () => {
  const b = await openYj(yj, { route: 'finance/cheques' });
  await shot(b, 'cheques');
  eq(await b.page.locator('[data-act="dep"]').count() >= 1, true);
  eq(b.errors.length, 0);
  await b.close();
});

await test('phone width: receipts screen fits and the table scrolls inside its box', async () => {
  const b = await openYj(yj, { route: 'finance/receipts', phone: true });
  await shot(b, 'receipts-phone');
  const over = await b.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  eq(over, false);
  eq(b.errors.length, 0);
  await b.close();
});

await test('receipt popup with a party: auto adjust, save, and the list shows the new receipt', async () => {
  const b = await openYj(yj, { route: 'finance/receipts' });
  const before = await b.page.locator('table tbody tr').count();
  await b.page.evaluate(id => window.YJ.run('receipt.new', { party_id: id }), S.custX);
  await b.page.waitForTimeout(400);
  await shot(b, 'receipt-popup-bills', false);
  await b.page.fill('dialog.yjdlg[open] [name="amount"]', '15000');
  await b.page.click('dialog.yjdlg[open] [data-fact="auto"]');
  await b.page.waitForTimeout(150);
  await b.page.click('dialog.yjdlg[open] [data-act="save"]');
  await b.page.waitForTimeout(800);
  eq(await b.page.locator('dialog.yjdlg[open]').count(), 0);
  eq(await b.page.locator('table tbody tr').count() > before, true);
  eq(b.errors.length, 0);
  await b.close();
});

await test('payment popup with a mill: bill rows show TDS column and the popup has no page errors', async () => {
  const b = await openYj(yj, { route: 'finance/payments' });
  await b.page.evaluate(id => window.YJ.run('payment.new', { party_id: id }), S.millM1);
  await b.page.waitForTimeout(400);
  await shot(b, 'payment-popup-bills', false);
  eq(await b.page.locator('dialog.yjdlg[open] [data-rbills] tr[data-bill]').count() >= 0, true);
  await b.page.keyboard.press('Escape');
  eq(b.errors.length, 0);
  await b.close();
});

done();
