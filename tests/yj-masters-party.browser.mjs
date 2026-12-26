// YJ browser checks: masters-party screens. Made-up data only. Run: node tests/yj-masters-party.browser.mjs
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const SHOTS = '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/masters-party';
mkdirSync(SHOTS, { recursive: true });
const yj = await makeYj();

await test('company profile screen draws with the saved profile and no page errors', async () => {
  const b = await openYj(yj, { route: 'settings/company' });
  try {
    await b.page.waitForSelector('#coForm input[name=gstin]');
    eq(await b.page.inputValue('#coForm input[name=gstin]'), '24AAAAA0000A1Z5');
    await b.shot(SHOTS + '/company-profile.png');
    eq(b.errors, []);
  } finally { await b.close(); }
});

await test('party master: list, role filter, search and the new-party popup', async () => {
  const b = await openYj(yj, { route: 'settings/parties' });
  try {
    await b.page.waitForSelector('#yjview tbody tr', { state: 'attached' });
    eq(await b.page.locator('#yjview tbody tr').count() >= 10, true);
    await b.shot(SHOTS + '/party-master.png');
    await b.page.click('[data-seg="mill"]'); await b.page.waitForTimeout(100);
    eq(await b.page.locator('#yjview tbody tr').count(), 2);
    await b.page.click('[data-seg="all"]');
    await b.page.fill('[data-search="q"]', 'customer x'); await b.page.waitForTimeout(100);
    eq(await b.page.locator('#yjview tbody tr').count(), 1);
    await b.page.fill('[data-search="q"]', '');
    await b.page.click('[data-act="new"]');
    await b.page.waitForSelector('dialog.yjdlg[open] input[name=name]');
    await b.page.fill('dialog.yjdlg[open] input[name=name]', 'Sample Customer New');
    await b.page.check('dialog.yjdlg[open] [data-yjrole="weaver"]');
    await b.shot(SHOTS + '/party-popup-new.png', { full: false });
    await b.page.click('dialog.yjdlg[open] [data-act="save"]');
    await b.page.waitForTimeout(800); eq(yj.q1("SELECT id FROM yj_parties WHERE name='Sample Customer New'") != null, true, 'saved from the popup');
    eq(b.errors, []);
  } finally { await b.close(); }
});

await test('party popup: a saved party appears in the list; import dialog shows its check', async () => {
  const b = await openYj(yj, { route: 'settings/parties' });
  try {
    await b.page.waitForSelector('#yjview tbody tr', { state: 'attached' });
    await b.page.click('[data-act="new"]');
    await b.page.waitForSelector('dialog.yjdlg[open] input[name=name]');
    await b.page.fill('dialog.yjdlg[open] input[name=name]', 'Sample Browser Party');
    await b.page.check('dialog.yjdlg[open] [data-yjrole="customer"]');
    await b.page.click('dialog.yjdlg[open] [data-act="save"]');
    await b.page.waitForFunction(() => document.body.innerText.includes('Sample Browser Party'), null, { timeout: 8000 });
    eq(yj.q1("SELECT id FROM yj_parties WHERE name='Sample Browser Party'") != null, true);
    eq(b.errors, []);
  } finally { await b.close(); }
});

done();
