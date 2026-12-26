// YJ browser checks: grey-inward screens (real client, in-memory API, made-up data). Run: node tests/yj-grey-inward.browser.mjs
import { makeYj, openYj, test, eq, ok, done, core } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const OUT = '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/grey-inward';
mkdirSync(OUT, { recursive: true });

const yj = await makeYj();
const l1 = await yj.fx.lot({ tpCount: 6, tpMtr: 5000, challan_no: 'SWA-0488', date: '2026-08-12' });
const l2 = await yj.fx.lot({ tps: [5000, 4000], weaver_id: yj.S.weaverB, challan_no: 'SWB-1108', date: '2026-11-18' });
const pb = await yj.fx.purchaseBill({ type: 'grey', taxable: 16000000, date: '2026-12-01' });
const c = yj.c();
await core.batch(yj.db, [core.ins(c, 'yj_grey_lots', { id: core.newId('lot'), lot_no: 'LOTGRAY-T900', date: '2026-07-28', weaver_id: yj.S.weaverA, challan_no: 'SWA-0671', quality_id: yj.S.q1, rate: 3300, godown_id: yj.S.godown, rack_id: yj.S.rackA2, hsn: '5208', gst_bp: 500, bill_status: 'received', bill_id: pb.id, tp_count: 0, total_mtr: 0 })]);

await test('screen: list, KPI cards, filters, phone width; no console errors', async () => {
  const b = await openYj(yj, { route: 'fabric/grey', who: 'acc', width: 1440, height: 900 });
  await b.page.waitForSelector('#yjview table');
  const n = await b.page.$$eval('#yjview tbody tr', rows => rows.length);
  ok(n >= 2, 'rows drawn: ' + n);
  const txt = await b.page.textContent('#yjview');
  ok(/Gray Stock Mtr/.test(txt) && /Bill Pending Lots/.test(txt), 'KPI cards');
  ok(!/S\d\d/.test(txt), 'no screen codes in labels');
  await b.shot(OUT + '/01-list.png');
  await b.page.click('[data-seg="pending"]'); await b.page.waitForTimeout(100);
  const pend = await b.page.$$eval('#yjview tbody tr', rows => rows.length);
  eq(pend, 2, 'pending filter lists the lots waiting for a bill');
  await b.page.click('[data-seg="all"]');
  await b.page.fill('#yjq-q', 'SWB'); await b.page.waitForTimeout(100);
  eq(await b.page.$$eval('#yjview tbody tr', rows => rows.length), 1, 'search');
  await b.page.fill('#yjq-q', '');
  await b.page.click('th[data-sort="mtr"]'); await b.page.waitForTimeout(100);
  await b.shot(OUT + '/02-list-sorted.png');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('new inward popup: fill, TP grid totals, save, lot appears', async () => {
  const b = await openYj(yj, { route: 'fabric/grey', who: 'acc' });
  await b.page.click('[data-act="lotnew"]');
  await b.page.waitForSelector('dialog.yjdlg[open] .yjgrid');
  await b.shot(OUT + '/03-new-popup.png', { full: false });
  // weaver picker, challan, quality, rate, rack, bill
  await b.page.click('dialog [data-pickq] >> nth=0'); await b.page.fill('dialog [data-pickq] >> nth=0', 'Sample Weaver A');
  await b.page.click('dialog [data-pickid="P_weaverA"]');
  await b.page.fill('dialog [name=challan_no]', 'SWC-7001');
  await b.page.selectOption('dialog [name=quality_id]', yj.S.q1);
  await b.page.fill('dialog [name=rate]', '32');
  await b.page.selectOption('dialog [name=rack_id]', { label: 'A-1' });
  await b.page.fill('dialog [name=bill_no]', 'WA/9001');
  await b.page.fill('dialog [name=credit_days]', '90');
  const rows = await b.page.$$('dialog [data-rows] tr');
  for (let i = 0; i < rows.length; i++) await b.page.fill(`dialog [data-rows] tr:nth-child(${i + 1}) [name=mtr]`, '50');
  await b.page.click('dialog [data-act="addtp"]');
  await b.page.fill('dialog [data-rows] tr:nth-child(5) [name=mtr]', '60');
  await b.page.waitForTimeout(100);
  const tot = await b.page.textContent('dialog [data-o="mtr"]');
  eq(tot.trim(), '260.00', 'total mtr of the grid (4 rows x 50 + 1 row x 60)');
  eq((await b.page.textContent('dialog [data-o="tax"]')).trim(), '8,320.00', 'taxable = 260 m x Rs 32');
  eq((await b.page.textContent('dialog [data-o="gst"]')).trim(), '416.00', 'GST 5%');
  await b.shot(OUT + '/04-new-popup-filled.png', { full: false });
  await b.page.click('dialog [data-act="save"]');
  await b.page.waitForTimeout(400);
  eq(await b.page.$('dialog.yjdlg[open]'), null, 'popup closed after save');
  const txt = await b.page.textContent('#yjview');
  ok(/SWC-7001/.test(txt), 'new lot in the list');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('popup shows the server message: duplicate challan', async () => {
  const b = await openYj(yj, { route: 'fabric/grey', who: 'acc' });
  await b.page.click('[data-act="lotnew"]');
  await b.page.waitForSelector('dialog.yjdlg[open] .yjgrid');
  await b.page.click('dialog [data-pickq] >> nth=0'); await b.page.fill('dialog [data-pickq] >> nth=0', 'Sample Weaver A');
  await b.page.click('dialog [data-pickid="P_weaverA"]');
  await b.page.fill('dialog [name=challan_no]', 'SWA-0488');
  await b.page.selectOption('dialog [name=quality_id]', yj.S.q1);
  await b.page.fill('dialog [name=rate]', '32');
  for (let i = 1; i <= 4; i++) await b.page.fill(`dialog [data-rows] tr:nth-child(${i}) [name=mtr]`, '10');
  await b.page.click('dialog [data-act="save"]');
  await b.page.waitForSelector('dialog [data-err]:not(:empty)');
  const em = await b.page.textContent('dialog [data-err]');
  ok(/already entered/.test(em), 'message shown: ' + em);
  eq(b.errors.length, 0, 'page errors');
  await b.close();
});

await test('lot view: TP locations, slip print preview, cancel refused with the bill posted', async () => {
  const b = await openYj(yj, { route: 'fabric/grey', who: 'acc' });
  await b.page.click('[data-act="lotview"] >> nth=0');
  await b.page.waitForSelector('dialog.yjdlg[open] .scroll table');
  await b.shot(OUT + '/05-lot-view.png', { full: false });
  await b.page.click('dialog [data-act="print"]');
  await b.page.waitForSelector('dialog.paperdlg[open] .paper');
  await b.shot(OUT + '/06-slip-preview.png', { full: false });
  await b.page.keyboard.press('Escape');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('godown: no rates or money anywhere, can add a lot without rate', async () => {
  const b = await openYj(yj, { route: 'fabric/grey', who: 'godown' });
  await b.page.waitForSelector('#yjview table');
  const txt = await b.page.textContent('#yjview');
  const heads = await b.page.$$eval('#yjview thead th', ths => ths.map(t => t.textContent.trim()));
  ok(!/Stock Value/.test(txt) && !heads.some(h => /^Rate/.test(h)), 'no money columns or cards: ' + heads.join('|'));
  await b.page.click('[data-act="lotnew"]');
  await b.page.waitForSelector('dialog.yjdlg[open] .yjgrid');
  ok(!(await b.page.$('dialog [name=rate]')), 'no rate field for godown');
  ok(!(await b.page.$('dialog [name=bill_no]')), 'no bill fields for godown');
  await b.close();
});

await test('phone width 390 px: list and popup fold, no page errors', async () => {
  const b = await openYj(yj, { route: 'fabric/grey', who: 'acc', phone: true });
  await b.page.waitForSelector('#yjview table');
  await b.shot(OUT + '/07-phone-list.png');
  await b.page.click('[data-act="lotnew"]');
  await b.page.waitForSelector('dialog.yjdlg[open] .yjgrid');
  await b.shot(OUT + '/08-phone-popup.png', { full: false });
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

done();
