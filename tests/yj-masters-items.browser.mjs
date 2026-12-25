// YJ browser checks: masters-items screens (Item Masters, Ledger & Groups, Other Masters). Made-up data only.
// Run: node tests/yj-masters-items.browser.mjs   (needs playwright; screenshots go to the scratch folder given in SHOTS)
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const SHOTS = process.env.YJ_SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/masters-items';
mkdirSync(SHOTS, { recursive: true });
const yj = await makeYj();
await yj.api('POST', 'qualities', { name: 'Sample Quality A', width: '44"', hsn: '5208', unit: 'MTR' });
await yj.api('POST', 'colours', { name: 'Sample Shade Blue' });
await yj.api('POST', 'processes', { name: 'Sample RFD', for_type: 'mill', rate: 800 });
await yj.api('POST', 'godowns', { name: 'Sample Godown B', address: 'Sample Road' });
await yj.api('POST', 'banks', { bank_name: 'Sample Bank X', ac_no: '99887766', ifsc: 'SAMP0009999', on_invoice: 0 });

await test('Item Masters: screen draws the quality table with a real row, no page errors', async () => {
  const b = await openYj(yj, { route: 'settings/items' });
  await b.page.waitForSelector('.yjtbl table tbody tr');
  const txt = await b.page.textContent('.yjscreen');
  ok(txt.includes('Sample Quality A'), 'quality row'); ok(txt.includes('Item Masters'));
  ok(!/S0\d/.test(txt), 'no screen codes');
  await b.shot(SHOTS + '/item-masters-quality.png');
  await b.page.click('[data-seg="colour"]'); await b.page.waitForSelector('text=Sample Shade Blue');
  await b.shot(SHOTS + '/item-masters-colour.png');
  await b.page.click('[data-seg="hsn"]'); await b.page.waitForSelector('text=5208');
  await b.page.click('[data-seg="units"]'); await b.page.waitForSelector('text=Units of measure');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});
await test('Item Masters: + New quality popup saves and the row appears; validation shows in the popup', async () => {
  const b = await openYj(yj, { route: 'settings/items' });
  await b.page.click('[data-seg="quality"]'); await b.page.click('[data-act="new"]');
  await b.page.waitForSelector('dialog.yjdlg[open]');
  await b.page.click('dialog.yjdlg[open] [data-act="save"]');
  await b.page.waitForSelector('dialog.yjdlg[open] [data-err]:not(:empty)');
  ok((await b.page.textContent('dialog.yjdlg[open] [data-err]')).includes('name is needed'));
  await b.page.fill('dialog.yjdlg[open] input[name="name"]', 'Sample Quality B');
  await b.page.selectOption('dialog.yjdlg[open] select[name="hsn"]', '5208');
  await b.page.click('dialog.yjdlg[open] [data-act="save"]');
  await b.page.waitForSelector('text=Sample Quality B');
  eq(yj.q1("SELECT gst_bp FROM yj_qualities WHERE name='Sample Quality B'").gst_bp, 500);
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});
await test('Ledger & Groups: ledger list with opening / balance; new ledger popup; groups tab', async () => {
  const b = await openYj(yj, { route: 'settings/ledgers' });
  await b.page.waitForSelector('.yjtbl table tbody tr');
  const txt = await b.page.textContent('.yjscreen');
  ok(txt.includes('Sundry Debtors (parties)') && txt.includes('Ledger & Groups'));
  await b.shot(SHOTS + '/ledger-groups-ledgers.png');
  await b.page.click('[data-act="new"]'); await b.page.waitForSelector('dialog.yjdlg[open]');
  await b.page.fill('dialog.yjdlg[open] input[name="name"]', 'Sample Office Rent');
  await b.page.selectOption('dialog.yjdlg[open] select[name="group_id"]', 'G_IND_EXP');
  await b.page.fill('dialog.yjdlg[open] input[name="opening_dr"]', '25000.50');
  await b.shot(SHOTS + '/ledger-popup.png', { full: false });
  await b.page.click('dialog.yjdlg[open] [data-act="save"]'); await b.page.waitForSelector('text=Sample Office Rent');
  eq(yj.q1("SELECT opening_dr FROM yj_ledgers WHERE name='Sample Office Rent'").opening_dr, 2500050);
  await b.page.click('[data-seg="groups"]'); await b.page.waitForSelector('text=Sundry Creditors');
  await b.shot(SHOTS + '/ledger-groups-groups.png');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});
await test('Other Masters: banks, godown with racks, terms, number series (owner edit popup)', async () => {
  const b = await openYj(yj, { route: 'settings/masters' });
  await b.page.waitForSelector('text=Sample Bank X');
  await b.shot(SHOTS + '/other-masters-bank.png');
  await b.page.click('[data-seg="godown"]'); await b.page.waitForSelector('text=Sample Godown B');
  await b.page.click('[data-seg="terms"]'); await b.page.waitForSelector('textarea[data-terms="invoice"]');
  await b.page.fill('textarea[data-terms="invoice"]', '1. Sample term changed.');
  await b.page.click('[data-act="terms"][data-id="invoice"]'); await b.page.waitForTimeout(300);
  eq(yj.q1("SELECT body FROM yj_terms WHERE doc_type='invoice'").body, '1. Sample term changed.');
  await b.page.click('[data-seg="series"]'); await b.page.waitForSelector('text=Next number');
  await b.page.click('[data-seg="series"]');
  await b.page.locator('button[data-act="edit"][data-id="invoice"]').click();
  await b.page.waitForSelector('dialog.yjdlg[open]');
  await b.shot(SHOTS + '/series-popup.png', { full: false });
  await b.page.fill('dialog.yjdlg[open] input[name="next"]', '1');
  await b.page.click('dialog.yjdlg[open] [data-act="save"]'); await b.page.waitForTimeout(400);
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});
await test('phone width (390 px): Item Masters list stays inside the screen with side scroll', async () => {
  const b = await openYj(yj, { route: 'settings/items', phone: true });
  await b.page.waitForSelector('.yjtbl');
  const w = await b.page.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 420, 'page width ' + w);
  await b.shot(SHOTS + '/item-masters-phone-390.png', { full: false });
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});
done();
process.exit(0);
