// YJP3 bug checks (browser): debit note rate difference, Attach Bill footer and GST, mill challan lot filter, grey inward HSN / GST.
// Made-up data only. Run: node tests/yj-bugs-purchase-r3-popups.browser.mjs
import { makeYj, openYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';
const OUT = process.env.YJ_SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-hunt/purchase-r3';
const yj = await makeYj(); const { S, db } = yj;
const c = yj.c();
const D = calc.addDays(TODAY, -40);
const txt = (page, sel) => page.locator(sel).first().innerText();
const dlg = 'dialog.yjdlg[open]';

// made-up quality with its own HSN and GST 12% (the seed quality is 5%)
await core.batch(db, [core.ins(c, 'yj_qualities', { id: 'Q_R3_12', name: 'Sample Silk 12', width: '44"', hsn: '5007', gst_bp: 1200, unit: 'MTR' })]);

// ---- debit note: rate difference ----
const dnLotA = await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: D, lot_no: 'LOTGRAY-R3-DN-A' });
const dnLotB = await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: D, lot_no: 'LOTGRAY-R3-DN-B' });

async function openDnPick(b, lotId) {
  await b.go('purchase/returns');
  await b.page.click('button[data-act="new"]');
  await b.page.waitForSelector(dlg + ' [name=kind]');
  await b.page.selectOption(dlg + ' [name=kind]', 'rate_diff');
  await b.page.waitForTimeout(150);
  await b.page.evaluate(([w]) => YJ.pickValue(document.querySelector('dialog.yjdlg[open]'), 'party_id', w), [S.weaverA]);
  await b.page.waitForFunction(() => document.querySelectorAll('dialog.yjdlg[open] select[name=lot_id] option').length > 1);
  await b.page.selectOption(dlg + ' [name=lot_id]', lotId);
  await b.page.waitForSelector(dlg + ' [data-dntps] tr[data-tp]');
  await b.page.waitForTimeout(150);
}

await test('YJP3-003 rate difference with TP picks: the amount preview is the rate x picked metres', async () => {
  const b = await openYj(yj, { route: 'purchase/returns' });
  await openDnPick(b, dnLotA.id);
  const boxes = b.page.locator(dlg + ' [data-dntps] tr[data-tp] input[name=pick]:not([disabled])');
  await boxes.nth(0).check(); await boxes.nth(1).check();
  await b.page.fill(dlg + ' [name=rate]', '10');
  await b.page.waitForTimeout(120);
  const tot = await txt(b.page, dlg + ' [data-dntot]');
  await b.shot(OUT + '/yjp3-003-dn-ratediff.png', { full: false });
  ok(/Amount Rs 1,000\.00/.test(tot), 'expected Amount Rs 1,000.00 (100 m x Rs 10), got: ' + tot);
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('YJP3-004 rate difference typed as metres (no TP picks) is saved with those metres', async () => {
  const b = await openYj(yj, { route: 'purchase/returns' });
  await openDnPick(b, dnLotB.id);
  await b.page.fill(dlg + ' [name=rate]', '10');
  await b.page.fill(dlg + ' [name=mtr]', '100');
  await b.page.waitForTimeout(120);
  await b.page.click(dlg + ' [data-act="save"]');
  await b.page.waitForTimeout(800);
  const dn = yj.q1("SELECT mtr, taxable FROM yj_debit_notes WHERE kind='rate_diff' AND lot_id=? AND cancelled=0", dnLotB.id);
  ok(dn, 'debit note saved (error shown: ' + (await b.page.locator(dlg + ' [data-err]').innerText().catch(() => '')) + ')');
  if (dn) { eq(dn.mtr, 10000, '100 m stored as 10000 (mtr x 100)'); eq(dn.taxable, 100000, 'Rs 1,000.00 taxable'); }
  await b.close();
});

// ---- Attach Bill popup ----
const attLot = await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: D, lot_no: 'LOTGRAY-R3-ATT-A' });
const silkLot = await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: D, lot_no: 'LOTGRAY-R3-ATT-S', quality_id: 'Q_R3_12' });
// the grey inward save takes the GST of the quality: the lot fixture writes 5%, so set the lot as the real save would
await core.batch(db, [core.upd(c, 'yj_grey_lots', silkLot.id, { gst_bp: 1200 })]);

await test('YJP3-005 Attach Bill footer shows net payable (bill less TDS), not 0.00', async () => {
  const b = await openYj(yj, { route: 'purchase/bills' });
  await b.page.click(`button[data-act="attach"][data-id="${attLot.id}"]`);
  await b.page.waitForSelector(dlg + ' [data-pblots] tr');
  await b.page.waitForTimeout(200);
  const bill = await txt(b.page, dlg + ' [data-pbo="bill"]'), net = await txt(b.page, dlg + ' [data-pbo="net"]');
  eq(net, bill, 'net payable equals the bill amount when TDS is not ticked');
  await b.close();
});

await test('YJP3-006 Attach Bill GST % follows the lot quality (12%), not a fixed 5%', async () => {
  const b = await openYj(yj, { route: 'purchase/bills' });
  await b.page.click(`button[data-act="attach"][data-id="${silkLot.id}"]`);
  await b.page.waitForSelector(dlg + ' [data-pblots] tr');
  await b.page.waitForTimeout(200);
  eq(await b.page.inputValue(dlg + ' [name=gst_bp]'), '12.00', 'GST % prefilled from the quality (12%)');
  await b.close();
});

// ---- mill challan popup: lot filter must not drop ticked TPs ----
const mfA = await yj.fx.lot({ tps: [5000, 5000], rate: 3200, date: D, lot_no: 'LOTGRAY-R3-MF-A' });
const mfB = await yj.fx.lot({ tps: [5000], rate: 3200, date: D, lot_no: 'LOTGRAY-R3-MF-B' });

await test('YJP3-008 TPs ticked for one lot are still sent after the lot filter is changed to another lot', async () => {
  const b = await openYj(yj, { route: 'fabric/mill' });
  await b.page.click('button[data-act="millnew"]');
  await b.page.waitForSelector(dlg + ' [data-tplist]');
  await b.page.waitForTimeout(150);
  const rowsA = b.page.locator(dlg + ` [data-tplist] tr[data-lotrow="LOTGRAY-R3-MF-A"] input[data-tpchk]`);
  await rowsA.nth(0).check(); await rowsA.nth(1).check();
  await b.page.selectOption(dlg + ' [data-lotfilter]', 'LOTGRAY-R3-MF-B');
  await b.page.waitForTimeout(120);
  await b.page.click(dlg + ' [data-act="save"]');
  await b.page.waitForTimeout(900);
  const n = yj.q1("SELECT COUNT(*) AS n FROM yj_mill_challan_items i JOIN yj_grey_tps t ON t.id=i.tp_id WHERE t.lot_id=?", mfA.id).n;
  eq(n, 2, 'both ticked TPs of lot A went on the challan');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

// ---- grey inward popup: HSN and GST follow the quality; GST preview equals the saved GST ----
await test('YJP3-009 grey inward: HSN and GST % boxes change with the quality picked', async () => {
  const b = await openYj(yj, { route: 'fabric/grey' });
  await b.page.click('button[data-act="lotnew"]');
  await b.page.waitForSelector(dlg + ' select[name=quality_id]');
  await b.page.waitForTimeout(150);
  await b.page.selectOption(dlg + ' select[name=quality_id]', 'Q_R3_12');
  await b.page.waitForTimeout(120);
  eq(await b.page.inputValue(dlg + ' [data-hsn]'), '5007', 'HSN of the picked quality');
  eq(await b.page.inputValue(dlg + ' [data-gstp]'), '12.00%', 'GST % of the picked quality');
  await b.close();
});

await test('YJP3-010 grey inward popup GST preview on Rs 10.10 at 5% shows 0.50 (what the server saves)', async () => {
  const b = await openYj(yj, { route: 'fabric/grey' });
  await b.page.click('button[data-act="lotnew"]');
  await b.page.waitForSelector(dlg + ' select[name=quality_id]');
  await b.page.selectOption(dlg + ' select[name=quality_id]', S.q1); // seed quality, 5%
  await b.page.fill(dlg + ' [name=rate]', '10.10');
  await b.page.fill(dlg + ' [data-rows] tr:first-child input[name=mtr]', '1');
  await b.page.waitForTimeout(150);
  const gst = await txt(b.page, dlg + ' [data-o="gst"]');
  eq(gst, '0.50', 'GST shown');
  await b.close();
});

// ---- debit note (weaver, grey return): blank GST box ----
const gLot = await yj.fx.lot({ tps: [5000], rate: 3200, date: D, lot_no: 'LOTGRAY-R3-DN-G' });
await test('YJP3-013 weaver debit note with the GST box blank previews the lot GST that the save uses (5%)', async () => {
  const b = await openYj(yj, { route: 'purchase/returns' });
  await b.go('purchase/returns');
  await b.page.click('button[data-act="new"]');
  await b.page.waitForSelector(dlg + ' [name=kind]');
  await b.page.evaluate(([w]) => YJ.pickValue(document.querySelector('dialog.yjdlg[open]'), 'party_id', w), [S.weaverA]);
  await b.page.waitForFunction(() => document.querySelectorAll('dialog.yjdlg[open] select[name=lot_id] option').length > 1, null, { timeout: 15000 });
  await b.page.selectOption(dlg + ' [name=lot_id]', gLot.id);
  await b.page.waitForSelector(dlg + ' [data-dntps] tr[data-tp]');
  await b.page.waitForTimeout(150);
  await b.page.locator(dlg + ' [data-dntps] tr[data-tp] input[name=pick]:not([disabled])').first().check();
  await b.page.fill(dlg + ' [name=gst_bp]', '');
  await b.page.waitForTimeout(150);
  const tot = await b.page.locator(dlg + ' [data-dntot]').first().textContent();
  ok(/GST Rs 80\.00/.test(tot), 'GST on Rs 1,600.00 at 5% = Rs 80.00 (the saved GST), got: ' + tot.replace(/\s+/g, ' '));
  await b.close();
});

done();
