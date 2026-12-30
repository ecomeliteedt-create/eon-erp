// YJ hunt (sales and purchase): bug checks for HUNT-YJS-nn. Made-up data only. Run: node tests/hunt-yjsales.test.mjs
// Browser check (HUNT-YJS-01) needs playwright, as the other yj browser tests do.
import { makeYj, openYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S, db } = yj;
const c = yj.c();

// the weaver of another state: the company is in state 24 (Gujarat), the weaver in state 27
await core.batch(db, [core.upd(c, 'yj_parties', S.weaverA, { state_code: '27' })]);
// a lot of 1.00 m at Rs 1.01 per metre: taxable 101 paise. 5% GST: intra-state CGST+SGST = 3+3 = 6 paise (each rounded),
// inter-state IGST = 5 paise (101 x 5% = 5.05). The save makes IGST 5; the screen preview must show 5 too.
const lot = await yj.fx.lot({ tps: [100], rate: 101, date: calc.addDays(TODAY, -3), lot_no: 'LOTGRAY-YJS-01' });

await test('HUNT-YJS-01 weaver bill save: interstate weaver gets IGST 5 paise on Rs 1.01 at 5% (not the CGST+SGST 6)', async () => {
  const r = await api('POST', 'weaver-bills', { weaver_id: S.weaverA, bill_no: 'HY-01', bill_date: calc.addDays(TODAY, -2), rate: 101, gst_bp: 500,
    lines: [{ lot_id: lot.id, mtr: 100 }] }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(r.body.taxable, 101);
  eq(r.body.gst, 5, 'IGST on the saved bill');
});

await test('HUNT-YJS-01 weaver bill preview (browser): the GST box shows the same 5 paise as the save', async () => {
  const lot2 = await yj.fx.lot({ tps: [100], rate: 101, date: calc.addDays(TODAY, -3), lot_no: 'LOTGRAY-YJS-02' }); // not yet billed
  const b = await openYj(yj, { route: 'purchase/bills', who: 'acc' });
  await b.page.waitForTimeout(800);
  await b.page.click('[data-act="attach"][data-id="' + lot2.id + '"]');
  await b.page.waitForSelector('dialog.yjdlg[open] [data-pbo="gst"]', { timeout: 15000 });
  await b.page.waitForTimeout(400);
  const txt = await b.page.locator('dialog.yjdlg[open] [data-pbo="gst"]').innerText();
  const errors = b.errors.slice();
  await b.close();
  eq(txt.trim(), '0.05', 'GST box of the preview');
  eq(errors.length, 0, 'page errors: ' + errors.join(' | '));
});

done();
process.exit(process.exitCode || 0);
