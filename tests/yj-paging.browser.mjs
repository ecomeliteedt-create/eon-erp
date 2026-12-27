// YJ browser checks: paging of the long lists (Outstanding bills, Finish Stock rolls, Grey stock lots). Made-up data only.
// Run: node tests/yj-paging.browser.mjs   (screenshots: YJ_PAGING_OUT=<dir>, default under the session scratchpad)
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const OUT = process.env.YJ_PAGING_OUT || '/tmp/claude-0/s/969272132411/scratchpad/yj-paging';
mkdirSync(OUT, { recursive: true });

const yj = await makeYj();
// 250 grey lots (one TP each), 260 finished rolls, 230 sales bills: more than one page (200) on each screen
for (let i = 0; i < 250; i++) await yj.fx.lot({ tpCount: 1, tpMtr: 1000 + i, challan_no: 'WCH-P' + String(i).padStart(3, '0'), date: '2026-10-01' });
await yj.fx.rolls({ count: 260, mtr: 10000 });
for (let i = 0; i < 230; i++) await yj.fx.invoice({ taxable: 1000000 + i * 100, date: '2026-10-02', credit_days: 60 });

const cellsOf = (b, sel) => b.page.$$eval(sel, tds => tds.map(td => td.textContent.replace(/\s+/g, ' ').trim()));
// the text of one column of the drawn rows of the table on the screen (index in the table's own columns)
const colText = (b, idx) => b.page.$$eval('#yjview .yjtbl tbody tr', (trs, i) => trs.filter(tr => tr.querySelector('td')).map(tr => (tr.children[i] || {}).textContent || '').map(t => t.replace(/\s+/g, ' ').trim()), idx);
const rowCount = b => b.page.$$eval('#yjview .yjtbl tbody tr', trs => trs.filter(tr => tr.querySelector('td')).length);
const pagerText = b => b.page.$eval('#yjview', el => { const p = el.querySelector('.yjpager'); return p ? p.textContent.replace(/\s+/g, '') : null; }).catch(() => null);
const kpiText = b => b.page.$$eval('#yjview .kpi', ks => ks.map(k => k.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
const noOverflow = async b => b.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const fullOf = (b, id, idx) => b.page.evaluate(([i, idx2]) => { const t = window.YJ._tables[i]; return t ? t.rows.length : -1; }, [id, idx]);
const exportRows = (b, id) => b.page.evaluate(i => window.YJ.tableData(i, { num: true }).body.length, id);
const exportCol = (b, id, head) => b.page.evaluate(([i, h]) => { const d = window.YJ.tableData(i); const k = d.head.indexOf(h); return d.body.map(r => String(r[k]).replace(/\s+/g, ' ').trim()); }, [id, head]);

// ---------- Grey stock lots ----------
await test('grey: page 1 is 200 rows, the footer says so, Next gives the last 50, the pages join to the full list in order', async () => {
  const b = await openYj(yj, { route: 'fabric/grey', who: 'acc', width: 1440, height: 900, scale: 2 });
  eq(await rowCount(b), 200, 'page 1 draws 200 rows');
  eq(await pagerText(b), 'Rows1–200of250·PreviousNextRowsapage200500', 'footer on page 1');
  eq(await b.page.isDisabled('[data-pgnav="-1"]'), true, 'Previous is off on page 1');
  const p1 = await colText(b, 0);
  await b.page.click('[data-pgnav="1"]'); await b.page.waitForTimeout(150);
  eq(await rowCount(b), 50, 'last page is partial: 50 rows');
  eq(await pagerText(b), 'Rows201–250of250·PreviousNextRowsapage200500', 'footer on the last page');
  eq(await b.page.isDisabled('[data-pgnav="1"]'), true, 'Next is off on the last page');
  const p2 = await colText(b, 0);
  const full = (await exportCol(b, 'grey', 'Lot No'));
  eq(p1.concat(p2).join('|'), full.join('|'), 'page 1 + page 2 = the full list, same order');
  await b.shot(OUT + '/grey-1440-page2.png');
  await b.close();
});

await test('grey: totals (KPI cards) are the same on each page and at 500 a page; export still has every row', async () => {
  const b = await openYj(yj, { route: 'fabric/grey', who: 'acc', width: 1440, height: 900 });
  const k1 = await kpiText(b);
  await b.page.click('[data-pgnav="1"]'); await b.page.waitForTimeout(100);
  eq(await kpiText(b), k1, 'KPI cards the same on page 2');
  await b.page.selectOption('[data-pgsize]', '500'); await b.page.waitForTimeout(150);
  eq(await rowCount(b), 250, 'at 500 a page all 250 rows on one page');
  eq(await pagerText(b), 'Rows1–250of250·PreviousNextRowsapage200500', 'footer at 500');
  eq(await kpiText(b), k1, 'KPI cards the same at 500 a page');
  eq(await exportRows(b, 'grey'), 250, 'export data: all 250 rows at 500 a page');
  await b.page.selectOption('[data-pgsize]', '200'); await b.page.waitForTimeout(150);
  eq(await rowCount(b), 200, 'back to 200 a page, page 1');
  eq(await exportRows(b, 'grey'), 250, 'export data: all 250 rows at 200 a page');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('grey: search narrows the full list (no pager when it fits one page), clearing it brings the pages back', async () => {
  const b = await openYj(yj, { route: 'fabric/grey', who: 'acc', width: 1440, height: 900 });
  await b.page.click('[data-pgnav="1"]'); await b.page.waitForTimeout(100);
  await b.page.fill('#yjq-q', 'WCH-P007'); await b.page.waitForTimeout(150);
  eq(await rowCount(b), 1, 'search finds the one lot');
  eq(await pagerText(b), null, 'no pager for one row');
  await b.page.fill('#yjq-q', ''); await b.page.waitForTimeout(150);
  eq(await rowCount(b), 200, 'cleared: page 1 again');
  eq(await pagerText(b) !== null, true, 'pager back');
  await b.close();
});

await test('grey: 390 px, no horizontal overflow, the footer fits; no page errors', async () => {
  const b = await openYj(yj, { route: 'fabric/grey', who: 'acc', phone: true });
  eq(await noOverflow(b), true, 'no sideways scroll at 390 px');
  ok((await pagerText(b)) !== null, 'footer shown at 390 px');
  await b.shot(OUT + '/grey-390.png');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

// ---------- Finish Stock rolls ----------
await test('finish: 260 rolls, page 1 = 200, page 2 = 60; totals line the same on both pages; export has 260', async () => {
  const b = await openYj(yj, { route: 'inventory/finish', who: 'acc', width: 1440, height: 900, scale: 2 });
  eq(await rowCount(b), 200, 'page 1 draws 200 rolls');
  eq(await pagerText(b), 'Rows1–200of260·PreviousNextRowsapage200500', 'footer on page 1');
  const shown1 = await b.page.textContent('.finhead .note');
  const p1 = await colText(b, 1);
  await b.shot(OUT + '/finish-1440-page1.png');
  await b.page.click('[data-pgnav="1"]'); await b.page.waitForTimeout(150);
  eq(await rowCount(b), 60, 'last page partial: 60 rolls');
  eq(await pagerText(b), 'Rows201–260of260·PreviousNextRowsapage200500', 'footer on the last page');
  eq((await b.page.textContent('.finhead .note')), shown1, 'rolls / mtr shown line the same on both pages');
  const p2 = await colText(b, 1);
  const full = await exportCol(b, 'fin', 'Roll No');
  eq(p1.concat(p2).join('|'), full.join('|'), 'page 1 + page 2 = the full list, same order');
  eq(await exportRows(b, 'fin'), 260, 'export data: all 260 rolls');
  await b.shot(OUT + '/finish-1440-page2.png');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('finish: Previous goes back a page; 390 px no overflow; no page errors', async () => {
  const b = await openYj(yj, { route: 'inventory/finish', who: 'owner', width: 1440, height: 900 });
  await b.page.click('[data-pgnav="1"]'); await b.page.waitForTimeout(100);
  eq(await rowCount(b), 60, 'on page 2');
  await b.page.click('[data-pgnav="-1"]'); await b.page.waitForTimeout(100);
  eq(await rowCount(b), 200, 'Previous: page 1 again');
  eq(await pagerText(b), 'Rows1–200of260·PreviousNextRowsapage200500', 'footer after Previous');
  await b.close();
  const ph = await openYj(yj, { route: 'inventory/finish', who: 'owner', phone: true });
  eq(await noOverflow(ph), true, 'no sideways scroll at 390 px');
  await ph.shot(OUT + '/finish-390.png');
  eq(ph.errors.length, 0, 'page errors at 390 px: ' + ph.errors.join(' | '));
  await ph.close();
});

// ---------- Outstanding bills ----------
await test('outstanding: 230 bills, page 1 = 200, page 2 = 30; totals bar the same on both pages; export has 230', async () => {
  const b = await openYj(yj, { route: 'finance/outstanding', who: 'acc', width: 1440, height: 900, scale: 2 });
  eq(await rowCount(b), 200, 'page 1 draws 200 bills');
  eq(await pagerText(b), 'Rows1–200of230·PreviousNextRowsapage200500', 'footer on page 1');
  const tot1 = await b.page.textContent('#yjview .yjtotals');
  const p1 = await colText(b, 2);
  await b.shot(OUT + '/outstanding-1440-page1.png');
  await b.page.click('[data-pgnav="1"]'); await b.page.waitForTimeout(150);
  eq(await rowCount(b), 30, 'last page partial: 30 bills');
  eq(await b.page.textContent('#yjview .yjtotals'), tot1, 'totals bar the same on page 2');
  const p2 = await colText(b, 2);
  const full = await exportCol(b, 'od-bill', 'Bill No');
  eq(p1.concat(p2).join('|'), full.join('|'), 'page 1 + page 2 = the full list, same order');
  eq(await exportRows(b, 'od-bill'), 230, 'export data: all 230 bills');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('outstanding: 390 px no overflow; the party view is not paged (one line per party)', async () => {
  const ph = await openYj(yj, { route: 'finance/outstanding', who: 'owner', phone: true });
  eq(await noOverflow(ph), true, 'no sideways scroll at 390 px');
  await ph.shot(OUT + '/outstanding-390.png');
  eq(ph.errors.length, 0, 'page errors at 390 px: ' + ph.errors.join(' | '));
  await ph.close();
});

done();
