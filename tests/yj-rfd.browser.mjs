// YJ browser checks: rfd (RFD Fabric & Processing). Made-up data only. Run: node tests/yj-rfd.browser.mjs
import { makeYj, openYj, test, eq, ok, done, TODAY, calc } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const SHOTS = '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/rfd';
mkdirSync(SHOTS, { recursive: true });

const yj = await makeYj();
const rolls = (n, mtr) => Array.from({ length: n }, () => ({ mtr }));
const A = await yj.fx.millChallan({ lot: await yj.fx.lot({ tps: Array.from({ length: 10 }, () => 50000), rate: 3200 }), rate: 800, allowed_bp: 600 });
const B = await yj.fx.millChallan({ lot: await yj.fx.lot({ tps: Array.from({ length: 4 }, () => 50000), rate: 3000 }), rate: 750, allowed_bp: 500, mill_id: yj.S.millM2 });
await yj.api('POST', 'rfd', { challan_id: A.id, date: TODAY, mode: 'part', mill_challan_no: 'MC-778', rolls: rolls(40, 5000) }, 'acc');
await yj.api('POST', 'rfd', { challan_id: A.id, date: TODAY, mode: 'close', rolls: rolls(50, 5000) }, 'acc');
await yj.api('POST', 'rfd', { challan_id: B.id, date: TODAY, mode: 'part', rolls: rolls(30, 5000) }, 'acc');
await yj.api('POST', `rfd/challan/${A.id}/debit-note`, { date: TODAY }, 'acc');

await test('rfd browser: list screen renders with real data, no page errors, KPIs and table present', async () => {
  const b = await openYj(yj, { route: 'fabric/rfd' });
  try {
    await b.page.waitForSelector('#yjview table');
    const rows = await b.page.$$eval('#yjview table tbody tr', t => t.length);
    eq(rows, 3);
    const kpis = await b.page.$$eval('#yjview .kpi', k => k.length); eq(kpis, 5);
    const txt = await b.page.textContent('#yjview'); ok(txt.includes('YJ-RFD-') && txt.includes('Export Excel') && txt.includes('+ Mill Receive'));
    await b.shot(SHOTS + '/01-list.png');
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

await test('rfd browser: receive popup opens, live figures update, no page errors', async () => {
  const b = await openYj(yj, { route: 'fabric/rfd' });
  try {
    await b.page.waitForSelector('#yjview table');
    await b.page.click('[data-act="receive"]');
    await b.page.waitForSelector('dialog.yjdlg[open] [data-rows]');
    await b.page.selectOption('dialog [name=mode]', 'close');
    const inputs = await b.page.$$('dialog [data-rows] tr input[name=mtr]');
    await inputs[0].fill('30');
    await inputs[1].fill('10');
    await b.page.dispatchEvent('dialog [name=mtr]', 'input');
    const this_ = await b.page.textContent('dialog [data-o="this"]'); eq(this_.trim(), '40.00');
    await b.shot(SHOTS + '/02-receive-popup.png', { full: false });
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

await test('rfd browser: phone width list renders', async () => {
  const b = await openYj(yj, { route: 'fabric/rfd', phone: true });
  try {
    await b.page.waitForSelector('#yjview table');
    await b.shot(SHOTS + '/03-list-phone.png');
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

await test('rfd browser: godown user sees no money on the list', async () => {
  const b = await openYj(yj, { route: 'fabric/rfd', who: 'godown' });
  try {
    await b.page.waitForSelector('#yjview table');
    const txt = await b.page.textContent('#yjview');
    ok(!txt.includes('Debit Note') && !txt.includes('suggested'));
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

done();
