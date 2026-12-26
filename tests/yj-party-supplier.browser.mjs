// YJ browser checks: Supplier role on the Party Master. Made-up data only. Run: node tests/yj-party-supplier.browser.mjs
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const SHOTS = '/tmp/claude-0/s/969272132411/scratchpad/yj-supplier';
mkdirSync(SHOTS, { recursive: true });
const yj = await makeYj();
const sup = await yj.api('POST', 'parties', { name: 'Sample Supplier Browser', roles: ['supplier'], phone: '0000066666' }, 'acc');
eq(sup.status, 200, JSON.stringify(sup.body));

// layout: the toolbar cells sit on one line (their tops agree within a few px) and the page does not scroll sideways
async function toolbar(b) {
  return b.page.evaluate(() => {
    const t = document.querySelector('.ptool'), s = t.querySelector('[data-search="q"]').getBoundingClientRect();
    const tops = [...t.children].map(c => c.getBoundingClientRect().top);
    return { searchW: Math.round(s.width), spread: Math.round(Math.max(...tops) - Math.min(...tops)), overflow: document.documentElement.scrollWidth - innerWidth };
  });
}

await test('party master: every pill is shown, Supplier last, with its count', async () => {
  const b = await openYj(yj, { route: 'settings/parties', width: 1440 });
  try {
    await b.page.waitForSelector('[data-seg="supplier"]');
    const pills = await b.page.$$eval('.ptool .seg button', x => x.map(e => e.textContent.trim()));
    eq(pills.slice(0, 7).map(p => p.replace(/\d+$/, '')), ['All', 'Customers', 'Weavers', 'Mills', 'Jobbers', 'Brokers', 'Transport']);
    ok(/^Supplier\s*\d+$/.test(pills[7]), 'Supplier pill: ' + pills[7]);
    eq(b.errors, []);
  } finally { await b.close(); }
});

await test('party master: Supplier pill filters to supplier parties only; inactive supplier left out', async () => {
  const b = await openYj(yj, { route: 'settings/parties', width: 1440 });
  try {
    await b.page.waitForSelector('#yjview tbody tr', { state: 'attached' });
    await b.page.click('[data-seg="supplier"]'); await b.page.waitForTimeout(150);
    const rows = await b.page.$$eval('#yjview tbody tr', x => x.map(e => e.textContent));
    eq(rows.length, 1, 'one supplier row'); ok(rows[0].includes('Sample Supplier Browser'));
    ok(rows.every(r => /Supplier/.test(r)), 'role column says Supplier');
    await b.shot(SHOTS + '/after-1440-supplier-filter.png');
    eq(b.errors, []);
  } finally { await b.close(); }
});

await test('party master: search box is 190 px at 1440 and 1890; the row stays on one line; no sideways scroll', async () => {
  for (const w of [1440, 1890]) {
    const b = await openYj(yj, { route: 'settings/parties', width: w, scale: 2 });
    try {
      await b.page.waitForSelector('.ptool [data-search="q"]');
      const m = await toolbar(b);
      eq(m.searchW, 190, w + ' search width');
      ok(m.spread <= 6, w + ' one line, spread ' + m.spread);
      eq(m.overflow, 0, w + ' no overflow');
      await b.shot(SHOTS + '/after-' + w + '.png');
    } finally { await b.close(); }
  }
});

await test('party master: phone 390 px: toolbar wraps, search full width, no sideways scroll', async () => {
  const b = await openYj(yj, { route: 'settings/parties', phone: true, width: 390, scale: 2 });
  try {
    await b.page.waitForSelector('.ptool [data-search="q"]');
    const m = await b.page.evaluate(() => ({ searchW: document.querySelector('.ptool [data-search="q"]').getBoundingClientRect().width, overflow: document.documentElement.scrollWidth - innerWidth }));
    ok(m.searchW > 300, 'search full width ' + m.searchW);
    eq(m.overflow, 0, 'no overflow on phone');
    await b.shot(SHOTS + '/after-390.png');
  } finally { await b.close(); }
});

done();
