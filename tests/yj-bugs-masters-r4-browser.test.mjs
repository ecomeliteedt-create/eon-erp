// YJ masters round 4 bug fixes (party popup, party list tabs, system ledger popup) in the real client. Made-up data only.
// Run: node tests/yj-bugs-masters-r4-browser.test.mjs
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const SHOTS = '/tmp/claude-0/s/969272132411/scratchpad/yj-hunt/masters-r4';
mkdirSync(SHOTS, { recursive: true });
const yj = await makeYj();
const S = yj.S;
await yj.api('POST', 'parties/' + S.brokerP + '/active', { active: 0 }, 'owner');
await yj.api('POST', 'processes/' + S.procRfd + '/active', { active: 0 }, 'owner');

await test('YJM4-012 editing a party keeps its default broker even when that broker is switched off', async () => {
  const b = await openYj(yj, { route: 'settings/parties' });
  try {
    await b.page.waitForSelector('#yjview tbody tr', { state: 'attached' });
    await b.page.fill('[data-search="q"]', 'Customer X'); await b.page.waitForTimeout(150);
    await b.page.click('[data-act="edit"]');
    await b.page.waitForSelector('dialog.yjdlg[open] select[name=broker_id]');
    eq(await b.page.inputValue('dialog.yjdlg[open] select[name=broker_id]'), S.brokerP, 'the switched-off broker is shown in the box');
    await b.page.click('dialog.yjdlg[open] [data-act="save"]'); await b.page.waitForTimeout(700);
    eq(yj.q1('SELECT broker_id FROM yj_parties WHERE id=?', S.custX).broker_id, S.brokerP, 'broker kept after save');
    eq(b.errors, []);
  } finally { await b.close(); }
});

await test('YJM4-013 a mill whose process rate is on a switched-off process can be saved', async () => {
  const b = await openYj(yj, { route: 'settings/parties' });
  try {
    await b.page.waitForSelector('#yjview tbody tr', { state: 'attached' });
    await b.page.fill('[data-search="q"]', 'Mill M1'); await b.page.waitForTimeout(150);
    await b.page.click('[data-act="edit"]');
    await b.page.waitForSelector('dialog.yjdlg[open] #pRates select[name=process_id]');
    eq(await b.page.inputValue('dialog.yjdlg[open] #pRates select[name=process_id]'), S.procRfd, 'the rate row shows its process');
    await b.page.click('dialog.yjdlg[open] [data-act="save"]'); await b.page.waitForTimeout(700);
    const err = await b.page.$$eval('dialog.yjdlg[open] [data-err]', e => e.map(x => x.textContent).join(''));
    eq(err, '', 'no error on save');
    eq(yj.q1('SELECT COUNT(*) AS n FROM yj_party_rates WHERE party_id=?', S.millM1).n, 1, 'rate kept');
  } finally { await b.close(); }
});

await test('YJM4-014 the role tab counts match the rows the table shows', async () => {
  await yj.api('POST', 'parties/' + S.custZ + '/active', { active: 0 }, 'owner');
  const b = await openYj(yj, { route: 'settings/parties' });
  try {
    await b.page.waitForSelector('#yjview tbody tr', { state: 'attached' });
    const shown = await b.page.locator('#yjview tbody tr').count();
    const allTab = await b.page.$eval('[data-seg="all"]', e => e.textContent.trim());
    eq(allTab.endsWith(String(shown)), true, 'All tab says ' + allTab + ' but ' + shown + ' rows are shown');
    await b.page.click('[data-seg="customer"]'); await b.page.waitForTimeout(100);
    const custRows = await b.page.locator('#yjview tbody tr').count();
    const custTab = await b.page.$eval('[data-seg="customer"]', e => e.textContent.trim());
    eq(custTab.endsWith(String(custRows)), true, 'Customers tab says ' + custTab + ' but ' + custRows + ' rows are shown');
  } finally { await b.close(); }
});

await test('YJM4-015 a system ledger popup does not offer a group change it cannot save', async () => {
  const sys = yj.q1('SELECT id, name, group_id FROM yj_ledgers WHERE system=1 AND group_id IS NOT NULL ORDER BY name LIMIT 1');
  ok(sys, 'a system ledger exists');
  const b = await openYj(yj, { route: 'settings/ledgers' });
  try {
    await b.page.waitForSelector('#yjview tbody tr', { state: 'attached' });
    await b.page.fill('[data-search="q"]', sys.name); await b.page.waitForTimeout(150);
    await b.page.click('[data-act="edit"]');
    await b.page.waitForSelector('dialog.yjdlg[open] input[name=name]');
    eq(await b.page.locator('dialog.yjdlg[open] select[name=group_id]').count(), 0, 'no group drop-down on a system ledger');
    await b.page.click('dialog.yjdlg[open] [data-act="save"]'); await b.page.waitForTimeout(700);
    const err = await b.page.$$eval('dialog.yjdlg[open] [data-err]', e => e.map(x => x.textContent).join(''));
    eq(err, '', 'saves without an error');
    eq(yj.q1('SELECT group_id FROM yj_ledgers WHERE id=?', sys.id).group_id, sys.group_id, 'group unchanged');
    eq(b.errors, []);
  } finally { await b.close(); }
});

done();
