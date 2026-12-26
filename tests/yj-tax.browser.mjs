// YJ tax screens in the browser (real client, in-memory API, made-up data). Run: node tests/yj-tax.browser.mjs
import { makeYj, openYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';
const M = TODAY.slice(0, 8);
const OUT = '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/tax';
mkdirSync(OUT, { recursive: true });

const yj = await makeYj();
const { S } = yj;
const FROM = '2026-04-01', TO = '2026-12-31';
const Q = p => p; // readability: a query string is part of the path
const sumOf = (rows, k) => rows.reduce((t, r) => t + (r[k] || 0), 0);

// ---- made-up documents, written straight with the core helpers (the owning areas are not needed) ----
async function invoice({ no, date, cust, taxable, gst_bp = 500, cancelled = false, irn = null, irn_status = 'pending', hsn = '5208', mtr = 1000 }) {
  const c = yj.c(), party = yj.q1('SELECT * FROM yj_parties WHERE id=?', cust);
  const co = yj.q1("SELECT state_code FROM yj_company WHERE id='YJ'");
  const g = calc.gstSplit({ taxable, gstBp: gst_bp, fromState: co.state_code, toState: party.state_code || calc.stateOfGstin(party.gstin) || co.state_code });
  const id = core.newId('inv');
  const row = { id, invoice_no: no, date, customer_id: cust, due_date: calc.dueDate(date, 90), taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, round_off: 0, total: taxable + g.tax, pos_state_code: party.state_code || co.state_code,
    irn, irn_status, status: cancelled ? 'cancelled' : 'posted', mtr, roll_count: 1 };
  const line = { id: core.newId('il'), invoice_id: id, hsn, description: 'Sample fabric', mtr, rate: 0, amount: taxable, gst_bp, cgst: g.cgst, sgst: g.sgst, igst: g.igst, cost: 0 };
  await core.batch(yj.db, [core.ins(c, 'yj_invoices', row), core.ins(c, 'yj_invoice_lines', line)]);
  return { id, ...g };
}
async function creditNote({ no, date, cust, taxable, gst_bp = 500, hsn = '5208', invoice_id = null, kind = 'return' }) {
  const c = yj.c(), party = yj.q1('SELECT * FROM yj_parties WHERE id=?', cust), co = yj.q1("SELECT state_code FROM yj_company WHERE id='YJ'");
  const g = calc.gstSplit({ taxable, gstBp: gst_bp, fromState: co.state_code, toState: party.state_code || calc.stateOfGstin(party.gstin) || co.state_code });
  const id = core.newId('cn');
  await core.batch(yj.db, [core.ins(c, 'yj_credit_notes', { id, cn_no: no, date, customer_id: cust, invoice_id, kind, reason: 'Sample return', roll_count: 1, mtr: 200, taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, round_off: 0, total: taxable + g.tax, irn_status: 'done', irn: 'IRN-SAMPLE-' + no, cancelled: 0 }),
    core.ins(c, 'yj_credit_note_lines', { id: core.newId('cnl'), cn_id: id, hsn, mtr: 200, rate: 0, amount: taxable, gst_bp })]);
  return { id, ...g };
}
async function purchase({ type = 'grey', party, no, date, taxable, gst_bp = 500, cancelled = 0 }) {
  const c = yj.c(), co = yj.q1("SELECT state_code FROM yj_company WHERE id='YJ'"), p = yj.q1('SELECT state_code, gstin FROM yj_parties WHERE id=?', party);
  const g = calc.gstSplit({ taxable, gstBp: gst_bp, fromState: co.state_code, toState: p.state_code || calc.stateOfGstin(p.gstin) || co.state_code });
  const id = core.newId('pb');
  await core.batch(yj.db, [core.ins(c, 'yj_purchase_bills', { id, type, party_id: party, bill_no: no, bill_date: date, hsn: '5208', gst_bp, taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total: taxable + g.tax, round_off: 0, cancelled })]);
  return { id, ...g, taxable, tax: g.tax };
}
async function billP({ party, doc_type, doc_id, doc_no, doc_date, amount, credit_days = 30 }) {
  const c = yj.c(), b = core.bill(c, { side: 'P', party_id: party, doc_type, doc_id, doc_no, doc_date, credit_days, amount });
  await core.batch(yj.db, [b.stmt]);
  return b.id;
}
const api = (m, p, b, who) => yj.api(m, p, b, who);


await invoice({ no: 'YJ-2627-B001', date: M + '03', cust: S.custX, taxable: 1000000 });
await invoice({ no: 'YJ-2627-B002', date: M + '08', cust: S.custY, taxable: 500000 });
await invoice({ no: 'YJ-2627-B003', date: M + '12', cust: S.custX, taxable: 300000, irn: null });
await creditNote({ no: 'YJ-CN-2627-B001', date: M + '15', cust: S.custX, taxable: 100000 });
const wg = yj.q1('SELECT gstin FROM yj_parties WHERE id=?', S.weaverA).gstin;
await purchase({ party: S.weaverA, no: 'WA/B1', date: M + '02', taxable: 1000000 });
await purchase({ party: S.weaverA, no: 'WA/B2', date: M + '06', taxable: 400000 });
await core.batch(yj.db, [core.ins(yj.c(), 'yj_gst_2b', { id: core.newId('g2'), period: TODAY.slice(0, 7), supplier_gstin: wg, supplier_name: 'Sample Weaver A', invoice_no: 'WA/B1', invoice_date: M + '02', taxable: 1000000, cgst: 25000, sgst: 25000, igst: 0, total: 1050000, result: null, bill_id: null, upload_id: 'U1' })]);
await api('POST', 'gst/2b/match?from=2026-04-01&to=2026-12-31', {}, 'acc');
const c0 = yj.c(), pb = yj.q1("SELECT id FROM yj_purchase_bills WHERE bill_no='WA/B2'");
await billP({ party: S.weaverB, doc_type: 'weaver_bill', doc_id: pb.id, doc_no: 'WB/MS-1', doc_date: M + '01', amount: 500000 });
const mb = await purchase({ party: S.weaverB, no: 'WB/MS-1', date: M + '01', taxable: 500000 });
await billP({ party: S.weaverB, doc_type: 'weaver_bill', doc_id: mb.id, doc_no: 'WB/MS-2', doc_date: M + '01', amount: 52500 });
void c0;
const cc = yj.c();
await core.batch(yj.db, [core.tdsEntry(cc, { date: M + '10', direction: 'payable', section: '194C', party_id: S.millM1, pan: 'AAACA0003A', base: 4000000, rate_bp: 200, amount: 80000, src_type: 'mill_bill', src_id: 'MB-B1', doc_no: 'M1/B1' }),
  core.tdsEntry(cc, { date: M + '20', direction: 'payable', section: '194Q', party_id: S.weaverA, pan: null, base: 6000000, rate_bp: 10, amount: 6000, src_type: 'purchase_bill', src_id: 'PB-B2', doc_no: 'WA/B2' })]);
await api('POST', 'tds/challans', { month: TODAY.slice(0, 7), section: '194C', amount: 1000, date: TODAY, challan_no: '9999', bank_ledger_id: 'L_BANK' }, 'acc');

await test('GST screen: KPI cards, GSTR-1 table with IRN red row, tabs, no screen codes', async () => {
  const b = await openYj(yj, { route: 'finance/gst', who: 'acc', width: 1440, height: 900 });
  await b.page.waitForSelector('#yjview table');
  const txt = await b.page.textContent('#yjview');
  ok(/Output GST/.test(txt) && /Net Payable/.test(txt) && /IRN Pending/.test(txt), 'KPI labels');
  ok(!/\bS\d\d\b/.test(txt), 'no screen codes');
  eq(await b.page.$$eval('#yjview tbody tr.badrow', r => r.length) >= 1, true, 'IRN pending row in red');
  await b.shot(OUT + '/gst-gstr1.png');
  for (const t of ['gstr3b', 'hsn', '2b', 'einv', 'itc04', 'rev']) {
    await b.page.click(`[data-seg="${t}"][data-key="tab"]`); await b.page.waitForTimeout(120);
    ok((await b.page.$$('#yjview table')).length >= 1, 'table on ' + t);
  }
  await b.page.click('[data-seg="2b"][data-key="tab"]'); await b.page.waitForTimeout(120);
  await b.shot(OUT + '/gst-2b.png');
  await b.page.click('[data-seg="einv"][data-key="tab"]'); await b.page.waitForTimeout(120);
  await b.shot(OUT + '/gst-einvoice.png');
  await b.page.click('[data-seg="itc04"][data-key="tab"]'); await b.page.waitForTimeout(120);
  await b.shot(OUT + '/gst-itc04.png');
  await b.page.click('[data-seg="rev"][data-key="tab"]'); await b.page.waitForTimeout(120);
  await b.shot(OUT + '/gst-reversal.png');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('GST screen: sort, search, filter chips, role viewer has no write buttons', async () => {
  const b = await openYj(yj, { route: 'finance/gst', who: 'acc', width: 1440, height: 900 });
  await b.page.waitForSelector('#yjview table');
  await b.page.click('[data-seg="2b"][data-key="tab"]'); await b.page.waitForTimeout(120);
  const n0 = await b.page.$$eval('#yjview tbody tr', r => r.length);
  await b.page.click('[data-chip="matched"][data-key="res"]'); await b.page.waitForTimeout(120);
  const n1 = await b.page.$$eval('#yjview tbody tr', r => r.length);
  ok(n1 <= n0 && n1 >= 1, 'chip filter ' + n0 + ' -> ' + n1);
  await b.page.fill('#yjq-q', 'WA/B2'); await b.page.waitForTimeout(120);
  eq(await b.page.$$eval('#yjview tbody tr', r => r.length), 1, 'search narrows to the one bill');
  eq(b.errors.length, 0, 'errors: ' + b.errors.join(' | '));
  await b.close();
  const v = await openYj(yj, { route: 'finance/gst', who: 'viewer', width: 1440, height: 900 });
  await v.page.waitForSelector('#yjview table');
  eq(await v.page.$$eval('#yjview button[data-act="match"]', r => r.length), 0, 'viewer: no match button');
  await v.close();
});

await test('TDS screen: deducted list, payable tab, challan popup, quarterly; no errors', async () => {
  const b = await openYj(yj, { route: 'finance/tds', who: 'acc', width: 1440, height: 900 });
  await b.page.waitForSelector('#yjview table');
  const txt = await b.page.textContent('#yjview');
  ok(/TDS deducted in period/.test(txt) && /Payable/.test(txt), 'KPI labels');
  await b.shot(OUT + '/tds-deducted.png');
  await b.page.click('[data-seg="pay"][data-key="tab"]'); await b.page.waitForTimeout(120);
  await b.shot(OUT + '/tds-payable.png');
  await b.page.click('[data-act="challan"]'); await b.page.waitForSelector('dialog.yjdlg[open]');
  await b.shot(OUT + '/tds-challan-popup.png', { full: false });
  await b.page.click('dialog.yjdlg[open] [data-close]');
  await b.page.click('[data-seg="qtr"][data-key="tab"]'); await b.page.waitForTimeout(120);
  await b.page.click('[data-seg="Q3"][data-key="qtr"]'); await b.page.waitForTimeout(120);
  await b.shot(OUT + '/tds-quarterly.png');
  await b.page.click('[data-seg="rec"][data-key="tab"]'); await b.page.waitForTimeout(120);
  await b.shot(OUT + '/tds-receivable.png');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('MSME screen: list, status filter, KPI; phone width', async () => {
  const b = await openYj(yj, { route: 'finance/msme', who: 'acc', width: 1440, height: 900 });
  await b.page.waitForSelector('#yjview table');
  const txt = await b.page.textContent('#yjview');
  ok(/MSME bills unpaid/.test(txt), 'KPI');
  await b.shot(OUT + '/msme.png');
  await b.page.click('[data-seg="crossed"][data-key="status"]'); await b.page.waitForTimeout(120);
  await b.shot(OUT + '/msme-crossed.png');
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
  const p = await openYj(yj, { route: 'finance/gst', who: 'acc', phone: true });
  await p.page.waitForSelector('#yjview table');
  await p.shot(OUT + '/gst-phone-390.png');
  const sw = await p.page.evaluate(() => document.documentElement.scrollWidth);
  ok(sw <= 400, 'no horizontal page overflow on phone: ' + sw);
  eq(p.errors.length, 0, 'phone errors: ' + p.errors.join(' | '));
  await p.close();
});

done();
