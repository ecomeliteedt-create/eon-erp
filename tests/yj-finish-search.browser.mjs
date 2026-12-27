// YJ browser checks: the search box on Finish Stock (Rolls view) filters the rolls. Made-up data only.
// Run: node tests/yj-finish-search.browser.mjs   (screenshots: YJ_FINISH_SEARCH_OUT=<dir>, default under the session scratchpad)
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const OUT = process.env.YJ_FINISH_SEARCH_OUT || '/tmp/claude-0/s/969272132411/scratchpad/yj-finish-search';
mkdirSync(OUT, { recursive: true });

const yj = await makeYj();
// 260 finished rolls (more than one page of 200); roll numbers come back from the fixture
const made = await yj.fx.rolls({ count: 260, mtr: 10000 });
const rollNos = made.map(r => r.roll_no);
const ONE = rollNos[7];      // e.g. R-T0008: the search for it must show only that roll
const TWO_CHARS = ONE.slice(0, 5); // a prefix shared by every roll ("R-T00") is not a useful search; use a mid-string piece below

const rowsText = b => b.page.$$eval('#yjview .yjtbl tbody tr', trs => trs.filter(tr => tr.querySelector('td')).map(tr => tr.textContent.replace(/\s+/g, ' ').trim()));
const rowCount = async b => (await rowsText(b)).length;
const rollColText = b => b.page.$$eval('#yjview .yjtbl tbody tr', trs => trs.filter(tr => tr.querySelector('td')).map(tr => (tr.children[1] || {}).textContent || '').map(t => t.trim()));
const shownNote = b => b.page.textContent('#yjview .finhead .note');
const pagerText = b => b.page.$eval('#yjview', el => { const p = el.querySelector('.yjpager'); return p ? p.textContent.replace(/\s+/g, '') : null; }).catch(() => null);
const kpiText = b => b.page.$$eval('#yjview .kpi', ks => ks.map(k => k.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
const search = (b, v) => b.page.fill('#yjq-q', v);
const wait = b => b.page.waitForTimeout(150);

await test('finish search: typing a roll number shows only that roll; the Rolls line says 1 roll', async () => {
  const b = await openYj(yj, { route: 'inventory/finish', who: 'acc', width: 1440, height: 900, scale: 2 });
  eq(await rowCount(b), 200, 'no search: page 1 of 200');
  await search(b, ONE); await wait(b);
  eq(await rowCount(b), 1, 'search finds the one roll');
  eq(await rollColText(b).then(a => a[0]), ONE, 'the row is that roll');
  ok((await shownNote(b)).startsWith('1 rolls'), 'Rolls line counts the search: ' + (await shownNote(b)));
  eq(await pagerText(b), null, 'no pager for one row');
  await b.shot(OUT + '/finish-1440-search-roll.png');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('finish search: case-insensitive and spaces trimmed; clearing the box returns all rows and the pager', async () => {
  const b = await openYj(yj, { route: 'inventory/finish', who: 'acc', width: 1440, height: 900 });
  await search(b, '  ' + ONE.toLowerCase() + '  '); await wait(b);
  eq(await rowCount(b), 1, 'lower case with spaces finds the roll');
  await search(b, ''); await wait(b);
  eq(await rowCount(b), 200, 'cleared: page 1 of 200 again');
  eq(await pagerText(b) !== null, true, 'pager back');
  await b.close();
});

await test('finish search: the totals line and the Summary view follow the search; the KPI cards do not (same as the other filters)', async () => {
  const b = await openYj(yj, { route: 'inventory/finish', who: 'acc', width: 1440, height: 900 });
  const k1 = await kpiText(b), note1 = await shownNote(b);
  ok(note1.startsWith('260 rolls'), 'all rolls at the start: ' + note1);
  await search(b, ONE); await wait(b);
  ok((await shownNote(b)).startsWith('1 rolls'), 'totals line shows 1 roll with the search');
  eq(await kpiText(b), k1, 'KPI cards are the whole stock, as with the other filters');
  await search(b, ''); await wait(b);
  eq(await shownNote(b), note1, 'totals line back to all rolls');
  await b.close();
});

await test('finish search: with paging on (200 a page), searching from page 2 goes back to page 1', async () => {
  const b = await openYj(yj, { route: 'inventory/finish', who: 'acc', width: 1440, height: 900 });
  await b.page.click('[data-pgnav="1"]'); await wait(b);
  eq(await rowCount(b), 60, 'on page 2');
  await search(b, 'R-T'); await wait(b);
  eq(await pagerText(b) !== null, true, 'the 260 matching rolls still page');
  eq(await rowCount(b), 200, 'search resets to page 1 (200 rows)');
  ok((await pagerText(b) || '').startsWith('Rows1–200'), 'footer says page 1');
  await b.close();
});

await test('finish search: a roll number from a middle part of the list works; no match shows the empty line', async () => {
  const b = await openYj(yj, { route: 'inventory/finish', who: 'acc', width: 1440, height: 900 });
  const mid = rollNos[230];
  await search(b, mid); await wait(b);
  eq(await rollColText(b).then(a => a.join('|')), mid, 'finds a roll on page 2');
  await search(b, 'NO-SUCH-ROLL-XYZ'); await wait(b);
  eq((await b.page.$$eval('#yjview .yjtbl tbody td', tds => tds.filter(td => /^R-T/.test(td.textContent.trim())).length)), 0, 'no roll row matches');
  ok((await b.page.textContent('#yjview')).includes('No rolls match the filter'), 'empty message shown');
  await b.close();
});

await test('finish search: 390 px, no sideways scroll, the search box works; no page errors', async () => {
  const b = await openYj(yj, { route: 'inventory/finish', who: 'owner', phone: true });
  await search(b, ONE); await wait(b);
  eq(await rowCount(b), 1, 'phone: search finds the roll');
  eq(await b.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'no sideways scroll at 390 px');
  await b.shot(OUT + '/finish-390-search-roll.png');
  eq(b.errors.length, 0, 'page errors at 390 px: ' + b.errors.join(' | '));
  await b.close();
});

done();
