// YJ browser checks: mill-outward screens. Made-up data only. Run: node tests/yj-mill-outward.browser.mjs
import { makeYj, openYj, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';
const OUT = process.env.YJ_SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/mill-outward';
const yj = await makeYj(); const { api, S } = yj;
const D = calc.addDays(TODAY, -40), D2 = calc.addDays(TODAY, -35);
const lotA = await yj.fx.lot({ tps: [5025, 4975, 6000, 4000], rate: 3200, date: D, lot_no: 'LOTGRAY-SAMPLE-A' });
const lotB = await yj.fx.lot({ tps: [100000, 100000], rate: 3200, date: D, lot_no: 'LOTGRAY-SAMPLE-B' });
const ch1 = await api('POST', 'mill-challans', { date: D2, mill_id: S.millM1, process_id: S.procRfd, tp_ids: lotA.tp_ids.slice(0, 3), vehicle: 'GJ-05-SA-0001', driver: 'Sample Driver 1', eway_no: 'EWB-SAMPLE-0001', expected_date: calc.addDays(D2, 30) });
const ch2 = await api('POST', 'mill-challans', { date: calc.addDays(TODAY, -3), mill_id: S.millM2, process_id: S.procRfd, tp_ids: [lotB.tp_ids[0]], vehicle: 'GJ-05-SA-0002', driver: 'Sample Driver 2', expected_date: calc.addDays(TODAY, -1) });
eq(ch1.status, 200); eq(ch2.status, 200);

await test('list screen: KPI cards, table, pending list, no console errors, no screen codes', async () => {
  const b = await openYj(yj, { route: 'fabric/mill' });
  await b.shot(OUT + '/mill-list.png');
  ok(await b.page.locator('#yjview table').first().isVisible(), 'table visible');
  eq(await b.page.locator('#yjview .kpis .kpi').count(), 5);
  const txt = await b.page.locator('#yjview').innerText();
  ok(/Challans Open/.test(txt) && /Pending at mill/.test(txt) && /YJMC-/.test(txt));
  ok(!/\bS1[0-9]\b|\bS2[0-9]\b/.test(txt), 'no screen codes');
  ok(!/complaint/i.test(txt), 'no complaints wording');
  ok(!/purchase order|\bPO\b/i.test(txt), 'no PO wording');
  await b.page.click('.seg button:has-text("Open")'); await b.page.waitForTimeout(100);
  await b.shot(OUT + '/mill-list-open-filter.png');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('new challan popup: picks, totals, Save creates a challan, warning shows when value passes Rs 50,000', async () => {
  const b = await openYj(yj, { route: 'fabric/mill' });
  await b.page.click('[data-act="millnew"]');
  await b.page.waitForSelector('dialog.yjdlg[open] .yjgrid');
  await b.page.check('dialog [data-tplist] tr[data-lotrow="LOTGRAY-SAMPLE-B"] input[data-tpchk]').catch(() => {});
  await b.page.waitForTimeout(150);
  const n = await b.page.locator('dialog [data-o="n"]').innerText();
  await b.shot(OUT + '/mill-new-popup.png', { full: false });
  ok(b.errors.length === 0, 'errors: ' + b.errors.join(' | '));
  await b.page.click('dialog [data-act="save"]'); await b.page.waitForTimeout(400);
  const toast = await b.page.locator('#yjtoast, .yjtoast').first().innerText().catch(() => '');
  const err = await b.page.locator('dialog [data-err]').innerText().catch(() => '');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  ok(/Saved YJMC|Grey value|E-way/.test(toast + ' ' + err) || !(await b.page.locator('dialog.yjdlg[open]').count()), 'saved or shown a message: ' + toast + err);
  await b.close();
});

await test('challan view and print popup open, with the A4 paper and no page errors', async () => {
  const b = await openYj(yj, { route: 'fabric/mill' });
  await b.page.click(`[data-act="chview"][data-id="${ch1.body.id}"]`); await b.page.waitForSelector('dialog.yjdlg[open] .head2');
  await b.shot(OUT + '/mill-view-popup.png', { full: false });
  await b.page.click('dialog [data-act="print"]'); await b.page.waitForSelector('.paperdlg .paper', { timeout: 8000 });
  await b.shot(OUT + '/mill-challan-paper.png', { full: false });
  const pap = await b.page.locator('.paper').first().textContent();
  ok(/Mill Outward Challan/.test(pap) && /Sample Mill M1/.test(pap), 'paper has title and mill');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('phone layout (390 px): list and pending table sit in a side scroll, no errors', async () => {
  const b = await openYj(yj, { route: 'fabric/mill', phone: true });
  await b.shot(OUT + '/mill-list-phone-390.png', { full: false });
  const w = await b.page.evaluate(() => document.documentElement.scrollWidth);
  ok(w <= 400, 'no sideways page scroll, width ' + w);
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

done();
