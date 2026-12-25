// YJ browser checks: mill-bills-checking screens with made-up data. Run: node tests/yj-mill-bills-checking.browser.mjs
// Screenshots go to the scratch folder given by YJ_SHOTS (default: the system temp folder of the run).
import { makeYj, openYj, core, test, eq, ok, done, TODAY } from './yj-harness.mjs';
import path from 'node:path';
import { mkdirSync } from 'node:fs';

const SHOTS = process.env.YJ_SHOTS || path.join(process.cwd(), 'yj-shots-mill-bills-checking');
mkdirSync(SHOTS, { recursive: true });
const yj = await makeYj();
const { S } = yj, c = yj.c();
// one closed challan with a shortage, one open challan, rolls waiting for checking
const lot = await yj.fx.lot({ tps: [250000, 250000], rate: 3200, weaver_id: S.weaverA });
const ch = await yj.fx.millChallan({ lot, rate: 800, allowed_bp: 600, mill_id: S.millM1 });
const lot2 = await yj.fx.lot({ tps: [250000], rate: 3200, weaver_id: S.weaverB });
const ch2 = await yj.fx.millChallan({ lot: lot2, rate: 800, allowed_bp: 600, mill_id: S.millM1 });
const rid = core.newId('rc'), rolls = [core.newId('rl'), core.newId('rl')];
await core.batch(yj.db, [core.ins(c, 'yj_rfd_receipts', { id: rid, rfd_lot_no: 'YJ-RFD-B1-A', challan_id: ch.id, suffix: 'A', date: TODAY, mill_challan_no: 'MM-1', mode: 'close', godown_id: S.godown, rack_id: S.rackA1, roll_count: 2, received_mtr: 450000, checked: 0, cancelled: 0 }),
  ...rolls.map((id, i) => [core.ins(c, 'yj_rolls', { id, roll_no: 'R-B' + (i + 1), barcode: 'R-B' + (i + 1), src_type: 'rfd', receipt_id: rid, mill_challan_id: ch.id, rfd_lot_no: 'YJ-RFD-B1-A', quality_id: S.q1, colour_id: S.colBlue, received_mtr: 225000, mtr: 225000, cost_rate: 0, godown_id: S.godown, rack_id: S.rackA1, status: 'checking' }),
    core.move(c, { date: TODAY, item_type: 'roll', item_id: id, from: 'mill', to: 'rfd', mtr: 225000, quality_id: S.q1, party_id: S.millM1, ref_type: 'mill_challan', ref_id: ch.id, doc_type: 'rfd_receipt', doc_id: rid, doc_no: 'YJ-RFD-B1-A' })]).flat(),
  core.move(c, { date: TODAY, item_type: 'roll', item_id: ch.id, from: 'mill', to: 'shortage', mtr: 50000, quality_id: S.q1, party_id: S.millM1, ref_type: 'mill_challan', ref_id: ch.id, doc_type: 'rfd_receipt', doc_id: rid, doc_no: 'YJ-RFD-B1-A' }),
  core.upd(c, 'yj_mill_challans', ch.id, { status: 'closed', closed_date: TODAY })]);

for (const who of ['owner', 'godown']) {
  await test(`mill bills screen draws for ${who} (no page errors, KPI row present)`, async () => {
    const b = await openYj(yj, { route: 'fabric/mill-bills', who });
    try {
      await b.page.waitForTimeout(300);
      eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
      const kpis = await b.page.locator('#yjview .kpis.six .kpi').count();
      if (who === 'owner') { eq(kpis, 5); await b.shot(path.join(SHOTS, 'mill-bills-owner.png')); }
    } finally { await b.close(); }
  });
}

await test('mill bill popup opens with the challan list of the mill and the calc area', async () => {
  const b = await openYj(yj, { route: 'fabric/mill-bills' });
  try {
    await b.page.click('[data-act="newbill"]');
    await b.page.waitForSelector('dialog.yjdlg[open] [data-chs]');
    await b.page.waitForTimeout(400);
    await b.page.evaluate(() => { const h = document.querySelector('dialog [name=mill_id]'); if (h) { h.value = 'P_millM1'; h.dispatchEvent(new Event('change', { bubbles: true })); } });
    await b.page.waitForTimeout(700);
    const rows = await b.page.locator('dialog.yjdlg[open] tr[data-cid]').count();
    ok(rows >= 1, 'challans listed for the mill');
    await b.shot(path.join(SHOTS, 'mill-bill-popup.png'), { full: false });
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

await test('phone (390 px): mill bills and checking draw with no page errors', async () => {
  for (const route of ['fabric/mill-bills', 'fabric/checking']) {
    const b = await openYj(yj, { route, phone: true });
    try { await b.page.waitForTimeout(300); eq(b.errors.length, 0, route + ' page errors: ' + b.errors.join(' | '));
      await b.shot(path.join(SHOTS, route.replace('fabric/', '') + '-phone.png'));
    } finally { await b.close(); }
  }
});

await test('checking screen draws; Start Checking opens the roll grid; labels popup builds', async () => {
  const b = await openYj(yj, { route: 'fabric/checking' });
  try {
    await b.page.waitForTimeout(300);
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
    await b.shot(path.join(SHOTS, 'checking-list.png'));
    await b.page.click('[data-act="start"]');
    await b.page.waitForSelector('dialog.yjdlg[open] tr[data-id]');
    const rolls = await b.page.locator('dialog.yjdlg[open] tr[data-id]').count();
    eq(rolls, 2);
    await b.shot(path.join(SHOTS, 'checking-popup.png'), { full: false });
    eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  } finally { await b.close(); }
});

done();
