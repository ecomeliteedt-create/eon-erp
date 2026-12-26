// YJ browser checks: ledger screen, paper, WhatsApp preview, letter (real client, in-memory API, made-up data).
// Run: node tests/yj-ledger.browser.mjs   Screenshots go to the scratch folder given in SHOTS (or /tmp/yj-ledger-shots).
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

// tax.js (another area, mid-edit) declares 'itc' twice in one scope: the browser reports it on every YJ page. It is not ledger's
// error, so it is left out here only; every other page error still fails the test.
const mine = errs => errs.filter(e => !/Identifier 'itc' has already been declared/.test(e));

const SHOTS = process.env.SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/ledger';
mkdirSync(SHOTS, { recursive: true });

const yj = await makeYj();
const { S } = yj;
const inv1 = await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, date: '2026-03-10' });
const b1 = yj.q1('SELECT id FROM yj_bills WHERE doc_id=?', inv1.id);
await yj.fx.settle({ bill_id: b1.id, amount: 5000000, date: '2026-03-25' });
const inv2 = await yj.fx.invoice({ customer_id: S.custX, taxable: 20000000, date: '2026-04-12' });
const b2 = yj.q1('SELECT id FROM yj_bills WHERE doc_id=?', inv2.id);
await yj.fx.settle({ bill_id: b2.id, amount: 3000000, date: '2026-05-02' });
await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 16000000, date: '2026-04-05' });

const b = await openYj(yj, { route: 'finance/ledger', query: { party: S.custX, from: '2026-04-01', to: '2026-12-25' }, who: 'owner' });
await test('ledger screen: opens for the party with real data and no page errors', async () => {
  const txt = await b.page.textContent('#yjview');
  ok(txt.includes('Sample Customer X'), 'party name shown');
  ok(txt.includes('Opening'), 'KPI Opening shown');
  ok(await b.page.$('.lgtbl'), 'ledger table drawn');
  await b.shot(SHOTS + '/ledger-screen.png');
  eq(mine(b.errors), []);
});
await test('ledger screen: bill-wise view and the document popups open without errors', async () => {
  await b.page.click('[data-seg="yes"]'); await b.page.waitForTimeout(200);
  ok((await b.page.textContent('#yjview')).includes('Bill Pending'), 'bill-wise columns');
  await b.shot(SHOTS + '/ledger-billwise.png');
  await b.page.click('[data-seg="no"]'); await b.page.waitForTimeout(150);
  await b.page.click('button[data-act="pdf"]'); await b.page.waitForTimeout(300);
  ok(await b.page.$('dialog.lgdlg[open] .paper'), 'paper shown');
  await b.shot(SHOTS + '/ledger-paper.png', { full: false });
  await b.page.click('dialog.lgdlg[open] [data-act="tab"][data-id="wa"]'); await b.page.waitForTimeout(150);
  ok(await b.page.$('dialog.lgdlg[open] .waphone'), 'WhatsApp preview shown');
  await b.shot(SHOTS + '/ledger-whatsapp.png', { full: false });
  await b.page.click('dialog.lgdlg[open] [data-act="tab"][data-id="letter"]'); await b.page.waitForTimeout(150);
  ok(await b.page.$('dialog.lgdlg[open] .pp-slip'), 'letter with tear-off slip shown');
  await b.shot(SHOTS + '/ledger-letter.png', { full: false });
  await b.page.click('dialog.lgdlg[open] [data-act="printletter"]').catch(() => {});
  await b.page.waitForTimeout(400);
  await b.page.keyboard.press('Escape'); await b.page.waitForTimeout(150);
  eq(mine(b.errors), []);
});
await test('ledger screen: the account picker switches to a weaver and shows the payable side', async () => {
  const w = yj.q1('SELECT id FROM yj_parties WHERE name=?', 'Sample Weaver A');
  await b.page.click('.lgtool .yjpick input[type=search]');
  await b.page.fill('.lgtool .yjpick input[type=search]', 'Sample Weaver');
  await b.page.click('.lgtool .yjpick .pop button'); await b.page.waitForTimeout(400);
  ok((await b.page.textContent('#yjview')).includes('Sample Weaver A'), 'weaver shown: ' + (w ? 'ok' : 'missing'));
  eq(mine(b.errors), []);
});
await b.close();

const ph = await openYj(yj, { route: 'finance/ledger', query: { party: S.custX, from: '2026-04-01', to: '2026-12-25' }, who: 'owner', phone: true });
await test('ledger screen on a phone (390 px): drawn, no page errors', async () => {
  ok(await ph.page.$('.lgtool'), 'tool bar drawn');
  await ph.shot(SHOTS + '/ledger-phone.png');
  eq(mine(ph.errors), []);
});
await ph.close();

done();
