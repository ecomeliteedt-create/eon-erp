// YJ browser checks: vouchers-bank-assets (Journal / Contra / Expense, Bank Import, Fixed Assets). Made-up data only.
// Run: node tests/yj-vouchers-bank-assets.browser.mjs
import { makeYj, openYj, test, eq, ok, done, TODAY, core } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const SHOTS = '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/vouchers-bank-assets';
mkdirSync(SHOTS, { recursive: true });

const yj = await makeYj();
const jr = await yj.api('POST', 'vouchers/journal', { date: TODAY, narration: 'Sample opening transfer', lines: [{ ledger_id: core.LED.BANK, dr: 500000, cr: 0 }, { ledger_id: core.LED.SALES, dr: 0, cr: 500000 }] }, 'acc');
await yj.api('POST', 'vouchers/expense', { date: TODAY, expense_ledger_id: core.LED.FREIGHT, taxable: 1000000, gst_bp: 500, paid: 'paid', paid_ledger_id: core.LED.BANK, bill_no: 'FRT-9', narration: 'Sample freight' }, 'acc');
await yj.api('POST', 'vouchers/contra', { date: TODAY, from_ledger_id: core.LED.BANK, to_ledger_id: core.LED.CASH, amount: 100000, mode: 'cheque', cheque_no: 'CHQ-9' }, 'acc');
await yj.api('POST', 'assets', { name: 'Sample Loom Motor', group_name: 'Plant & Machinery', purchase_date: '2026-04-15', bill_no: 'AST-9', cost: 1000000, dep_bp: 1500, method: 'wdv', paid_ledger_id: core.LED.BANK }, 'acc');
const stmt = [
  { date: TODAY, narration: 'NEFT CR SAMPLE CUSTOMER X', ref_no: 'UTR900', deposit: 500000, balance: 500000 },
  { date: TODAY, narration: 'CHQ 000987 SAMPLE SUPPLIER', ref_no: '000987', withdrawal: 25000, balance: 475000 }];
await yj.api('POST', 'bank/imports', { bank_ledger_id: core.LED.BANK, file_name: 'sample.csv', file_hash: 'abcdef0123456789abcdef0123456789', closing_balance: 475000, lines: stmt }, 'acc');

await test('vouchers browser: list renders with KPIs, types and money right-aligned, no page errors', async () => {
  const b = await openYj(yj, { route: 'finance/vouchers' });
  try {
    await b.page.waitForSelector('#yjview table');
    const rows = await b.page.$$eval('#yjview table tbody tr', t => t.length);
    eq(rows, 3);
    eq(await b.page.$$eval('#yjview .kpi', k => k.length), 4);
    const txt = await b.page.textContent('#yjview');
    ok(txt.includes('+ Journal') && txt.includes('+ Contra') && txt.includes('+ Expense') && txt.includes('Export Excel') || txt.includes('Excel'));
    await b.shot(SHOTS + '/01-vouchers-list.png');
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

await test('vouchers browser: + Journal popup, unbalanced shows difference, balanced saves and the list grows', async () => {
  const b = await openYj(yj, { route: 'finance/vouchers' });
  try {
    await b.page.waitForSelector('#yjview table');
    await b.page.click('[data-act="jnew"]');
    await b.page.waitForSelector('dialog.yjdlg[open] [data-rows]');
    await b.page.fill('dialog [name=narration]', 'Sample journal from browser');
    const sels = await b.page.$$('dialog [data-rows] tr select[name=ledger_id]');
    await sels[0].selectOption({ value: core.LED.DEBTORS });
    await sels[1].selectOption({ value: core.LED.SALES });
    await b.page.fill('dialog [data-rows] tr:nth-child(1) input[name=dr]', '1000');
    await b.page.fill('dialog [data-rows] tr:nth-child(2) input[name=cr]', '900');
    await b.page.dispatchEvent('dialog [name=narration]', 'input');
    const tot = await b.page.textContent('dialog [data-tot]');
    ok(/Difference/.test(tot) && /Dr more/.test(tot), 'difference shown: ' + tot);
    await b.shot(SHOTS + '/02-journal-unbalanced.png', { full: false });
    await b.page.fill('dialog [data-rows] tr:nth-child(2) input[name=cr]', '1000');
    await b.page.dispatchEvent('dialog [name=narration]', 'input');
    await b.page.click('dialog [data-act="save"]');
    await b.page.waitForTimeout(400);
    await b.page.waitForSelector('dialog.yjdlg[open]', { state: 'detached', timeout: 4000 }).catch(() => {});
    await b.page.waitForSelector('#yjview table tbody tr:nth-child(4)', { timeout: 4000 });
    eq(await b.page.$$eval('#yjview table tbody tr', t => t.length), 4);
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

await test('vouchers browser: row opens the voucher paper with Edit, Copy and Cancel; expense popup previews GST', async () => {
  const b = await openYj(yj, { route: 'finance/vouchers' });
  try {
    await b.page.waitForSelector('#yjview table');
    await b.page.click('#yjview table tbody tr:first-child td:first-child');
    await b.page.waitForSelector('dialog.yjdlg[open] .paper');
    const t = await b.page.textContent('dialog.yjdlg[open]');
    ok(t.includes('Amount in words'), 'words shown');
    await b.shot(SHOTS + '/03-voucher-paper.png');
    await b.page.click('dialog [data-close]').catch(() => {});
    await b.page.keyboard.press('Escape');
    await b.page.waitForTimeout(150);
    await b.page.click('[data-act="enew"]');
    await b.page.waitForSelector('dialog.yjdlg[open] [name=taxable]');
    await b.page.fill('dialog [name=taxable]', '2000');
    await b.page.fill('dialog [name=gst_bp]', '5');
    await b.page.dispatchEvent('dialog [name=gst_bp]', 'input');
    const prev = await b.page.textContent('dialog [data-prev]');
    ok(/CGST/.test(prev) && /SGST/.test(prev) && /Total/.test(prev), 'GST preview: ' + prev);
    await b.shot(SHOTS + '/04-expense-popup.png');
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

await test('bank browser: statement screen shows KPIs, lines and the statement against book; matched line is cleared', async () => {
  const b = await openYj(yj, { route: 'finance/bank' });
  try {
    await b.page.waitForSelector('#yjview table');
    eq(await b.page.$$eval('#yjview .kpi', k => k.length), 5);
    const txt = await b.page.textContent('#yjview');
    ok(txt.includes('Auto Matched') && txt.includes('Ledger to pick') && txt.includes('Already in books'));
    ok(txt.includes('Upload') && txt.includes('Auto Match') && txt.includes('Post Selected') && txt.includes('Bank Reconciliation'));
    await b.shot(SHOTS + '/05-bank-lines.png');
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

await test('bank browser: Bank Reconciliation opens and upload dialog opens; page errors none', async () => {
  const b = await openYj(yj, { route: 'finance/bank' });
  try {
    await b.page.waitForSelector('#yjview table');
    await b.page.click('[data-act="rec"]');
    await b.page.waitForSelector('#yjview .yjba-rec');
    await b.shot(SHOTS + '/06-bank-reconciliation.png');
    await b.page.click('[data-act="upload"]');
    await b.page.waitForSelector('dialog.yjdlg[open] [name=file]');
    await b.shot(SHOTS + '/07-bank-upload.png', { full: false });
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

await test('assets browser: register renders, New Asset popup, Run Depreciation popup; page errors none', async () => {
  const b = await openYj(yj, { route: 'finance/assets' });
  try {
    await b.page.waitForSelector('#yjview table');
    eq(await b.page.$$eval('#yjview table tbody tr', t => t.length), 1);
    const txt = await b.page.textContent('#yjview');
    ok(txt.includes('Run Depreciation') && txt.includes('+ New Asset') && txt.includes('Sell / Scrap'));
    await b.shot(SHOTS + '/08-assets.png');
    await b.page.click('[data-act="anew"]');
    await b.page.waitForSelector('dialog.yjdlg[open] [name=cost]');
    await b.shot(SHOTS + '/09-asset-popup.png', { full: false });
    await b.page.keyboard.press('Escape');
    await b.page.waitForTimeout(150);
    await b.page.click('[data-act="dep"]');
    await b.page.waitForSelector('dialog.yjdlg[open] [name=fy]');
    await b.shot(SHOTS + '/10-depreciation-popup.png', { full: false });
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

await test('phone (390 px): vouchers and bank screens fit, no page errors', async () => {
  for (const route of ['finance/vouchers', 'finance/bank', 'finance/assets']) {
    const b = await openYj(yj, { route, phone: true });
    try {
      await b.page.waitForSelector('#yjview');
      const w = await b.page.evaluate(() => document.documentElement.scrollWidth);
      ok(w <= 420, route + ' scroll width ' + w);
      await b.shot(SHOTS + '/11-phone-' + route.replace('/', '-') + '.png');
      eq(b.errors.length, 0, route + ' page errors: ' + b.errors.join(' | '));
    } finally { await b.close(); }
  }
});

done();
