// YJ round-5 bug regression tests (reports export: Excel and PDF against the screen). Made-up data only.
// Run: node tests/yj-bugs-r5-export.test.mjs
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { readFileSync } from 'node:fs';

const yj = await makeYj();
const { S } = yj;
await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, gst_bp: 500, date: '2026-06-01', credit_days: 90, interest_bp: 150 });
await yj.fx.invoice({ customer_id: S.custY, taxable: 5000000, gst_bp: 500, date: '2026-04-15', credit_days: 30, interest_bp: 150 });

// ---- YJ5-001: the Excel of a report carries the same totals row as the screen ----
await test('YJ5-001 Excel of a report has the Total row the screen and print show', async () => {
  const b = await openYj(yj, { route: 'reports', query: { r: 'recv-bill' } });
  try {
    const shown = await b.page.evaluate(() => { const f = document.querySelector('.yjtbl tfoot'); return f ? f.innerText.trim().replace(/\s+/g, ' ') : ''; });
    ok(/^Total/.test(shown), 'the screen shows a Total row: ' + shown);
    const [dl] = await Promise.all([b.page.waitForEvent('download', { timeout: 15000 }), b.page.click('[data-act="xls"]', { timeout: 5000 })]);
    const file = await dl.path();
    const b64 = readFileSync(file).toString('base64');
    const rows = await b.page.evaluate(async data => {
      if (!window.XLSX) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/xlsx.full.min.js'; s.onload = res; s.onerror = rej; document.head.append(s); });
      const wb = window.XLSX.read(Uint8Array.from(atob(data), ch => ch.charCodeAt(0)), { type: 'array' });
      return window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, blankrows: false });
    }, b64);
    const last = rows[rows.length - 1] || [];
    ok(String(last[0] || '').startsWith('Total'), 'the last Excel row is the Total row, got: ' + JSON.stringify(last));
    ok(rows[1].includes(52500), 'amounts are numbers in Excel (Rs 52,500.00 as 52500), got: ' + JSON.stringify(rows[1]));
    eq(last[10], 105000 + 52500, 'the total of the amount column is a number and adds up');
    eq(b.errors, [], 'no page errors');
  } finally { await b.close(); }
});

done();
