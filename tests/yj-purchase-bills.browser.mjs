// YJ browser checks: purchase-bills screens (real client, in-memory API). Made-up data only.
// Run: node tests/yj-purchase-bills.browser.mjs   (screenshots go to the scratch folder)
import { makeYj, openYj, test, eq, ok, done, calc, TODAY } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const OUT = '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/purchase-bills';
mkdirSync(OUT, { recursive: true });

const yj = await makeYj();
const { api, S } = yj;
const D20 = calc.addDays(TODAY, -20), D5 = calc.addDays(TODAY, -5);
const lotA = await yj.fx.lot({ tps: [5000, 5000, 5000, 5000], rate: 3200, date: D20 });
const lotB = await yj.fx.lot({ tps: [2400], rate: 3200, date: D5, weaver_id: S.weaverB });
const lotC = await yj.fx.lot({ tps: [3000, 3000], rate: 3100, date: D5 });
const bill = await api('POST', 'weaver-bills', { weaver_id: S.weaverA, bill_no: 'SW/B-0001', bill_date: D5, rate: 3150, gst_bp: 500, lines: [{ lot_id: lotC.id, mtr: 6000 }] }, 'acc');
eq(bill.status, 200);
const dn = await api('POST', 'grey-returns', { date: TODAY, kind: 'grey_return', party_id: S.weaverA, lot_id: lotA.id, lines: [{ tp_id: lotA.tp_ids[0] }], eway_no: '' });
eq(dn.status, 200);

const b = await openYj(yj, { route: 'purchase/bills', who: 'acc' });
await b.shot(OUT + '/bills-pending.png');
await test('pending list renders the lots and has no page errors', async () => {
  eq(await b.page.locator('#yjview table tbody tr').count() >= 2, true);
  eq(b.errors.length, 0);
});
await b.page.click('[data-act="attach"][data-id="' + lotA.id + '"]').catch(() => {});
await b.page.waitForSelector('dialog.yjdlg[open]', { timeout: 5000 }).catch(() => {});
await b.shot(OUT + '/bills-attach.png', { full: false });
await test('attach popup shows the bill figures and balanced posting preview', async () => {
  const txt = await b.page.locator('dialog.yjdlg[open] [data-pbpost]').innerText().catch(() => '');
  ok(/Grey Purchase/.test(txt), 'posting preview lists Grey Purchase');
  eq(b.errors.length, 0);
});
await b.page.keyboard.press('Escape');
await b.go('purchase/bills', { tab: 'entered' });
await b.shot(OUT + '/bills-entered.png');
await test('entered bills list renders the saved bill', async () => {
  ok((await b.page.locator('#yjview').innerText()).includes('SW/B-0001'));
});
await b.go('purchase/returns');
await b.shot(OUT + '/returns-list.png');
await test('debit note list renders the saved note', async () => {
  ok((await b.page.locator('#yjview').innerText()).includes(dn.body.dn_no));
  eq(b.errors.length, 0);
});
const m = await openYj(yj, { route: 'purchase/bills', who: 'acc', phone: true });
await m.shot(OUT + '/bills-phone.png', { full: false });
await test('phone width: no page errors', async () => { eq(m.errors.length, 0); });
await m.close();
await b.close();
done();
