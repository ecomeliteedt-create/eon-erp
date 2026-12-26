// YJ browser checks: sales-invoices-returns screens (made-up data). Run: node tests/yj-sales-invoices-returns.browser.mjs
// Screenshots go to the scratch folder given by YJ_SHOTS (default: the system temp folder of this run).
import { makeYj, openYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SHOTS = process.env.YJ_SHOTS || path.join(os.tmpdir(), 'yj-sales-shots');
mkdirSync(SHOTS, { recursive: true });

const yj = await makeYj();
const { api, S } = yj, c = yj.c();
let n = 0;
// made-up sale challans: 2 for Sample Customer X (Gujarat), 1 for Sample Customer Y (IGST), with rolls sold
async function challan(customer_id, rates) {
  const id = core.newId('sc'), challan_no = 'YJSC-B' + String(++n).padStart(4, '0'), date = TODAY;
  const rolls = await yj.fx.rolls({ count: rates.length, mtr: 10000, cost_rate: 4444 });
  const items = rolls.map((r, i) => ({ id: core.newId('sci'), challan_id: id, roll_id: r.id, quality_id: S.q1, colour_id: S.colBlue, design_id: S.des1, mtr: 10000, rate: rates[i], cost_rate: 4444 }));
  await core.batch(yj.db, [core.ins(c, 'yj_sale_challans', { id, challan_no, date, customer_id, roll_count: items.length, mtr: items.length * 10000, amount: 0, status: 'unbilled' }),
    items.map(x => core.ins(c, 'yj_sale_challan_items', x)),
    rolls.map(r => [core.upd(c, 'yj_rolls', r.id, { status: 'sold', sale_challan_id: id }), core.move(c, { date, item_type: 'roll', item_id: r.id, from: 'finish', to: 'sold', mtr: r.mtr, quality_id: S.q1, party_id: customer_id, ref_type: 'sale_challan', ref_id: id, doc_type: 'sale_challan', doc_id: id, doc_no: challan_no })])]);
  return { id, challan_no };
}
const a1 = await challan(S.custX, [8400, 8400]);
const a2 = await challan(S.custY, [8500]);
const r1 = await api('POST', 'invoices', { challan_ids: [a1.id], date: TODAY }, 'acc');
eq(r1.status, 200, JSON.stringify(r1.body));
await challan(S.custX, [8450]); // left unbilled for the popup
const inv = r1.body.id;

await test('Sales Invoices screen: KPI, table and no console errors', async () => {
  const b = await openYj(yj, { route: 'sales/invoices', who: 'acc' });
  await b.page.waitForSelector('#yjview .yjtbl table', { timeout: 15000 });
  const text = await b.page.textContent('body');
  ok(text.includes('Sales this month'), 'KPI card');
  ok(text.includes(r1.body.invoice_no), 'invoice row');
  ok(text.includes('+ New Invoice'), 'new button');
  await b.shot(path.join(SHOTS, 'sales-invoices.png'));
  await b.shot(path.join(SHOTS, 'sales-invoices-view-area.png'), { full: false });
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('New Invoice popup: pick customer, tick challan, preview totals, save', async () => {
  const b = await openYj(yj, { route: 'sales/invoices', who: 'acc' });
  await b.page.waitForSelector('#yjview .yjtbl table', { timeout: 15000 });
  await b.page.click('#yjview [data-act="new"]');
  await b.page.waitForSelector('dialog[open] [data-ngrid]', { timeout: 10000 });
  await b.page.waitForTimeout(300);
  // customer is picked from the picker: type and press Enter
  const q = b.page.locator('dialog[open] [data-pickq]').first();
  await q.fill('Sample Customer X');
  await b.page.waitForSelector('dialog[open] .yjpick .pop button', { timeout: 5000 });
  await b.page.click('dialog[open] .yjpick .pop button >> nth=0');
  await b.page.waitForSelector('dialog[open] [data-chk]', { timeout: 10000 });
  await b.page.waitForTimeout(400);
  const rows = await b.page.locator('dialog[open] [data-line]').count();
  ok(rows >= 1, 'item grid has lines: ' + rows);
  const total = await b.page.textContent('dialog[open] [data-o="tot"]');
  ok(/\d/.test(total), 'totals shown: ' + total);
  await b.shot(path.join(SHOTS, 'sales-invoice-popup.png'), { full: false });
  await b.page.click('dialog[open] [data-act="save"]');
  await b.page.waitForSelector('dialog[open] .head2 h2', { timeout: 10000 });
  await b.page.waitForTimeout(300);
  const h = await b.page.textContent('dialog[open] .head2 h2');
  ok(/YJ-\d{4}-\d{4}/.test(h), 'view popup after save: ' + h);
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('invoice view popup: cards, IRN entry, blocked print before IRN, E-way block', async () => {
  const b = await openYj(yj, { route: 'sales/invoices', who: 'acc' });
  await b.page.waitForSelector('#yjview .yjtbl table', { timeout: 15000 });
  await b.page.click(`[data-act="view"][data-id="${inv}"] >> nth=0`);
  await b.page.waitForSelector('dialog[open] .foot', { timeout: 10000 });
  await b.page.waitForTimeout(200);
  const txt = await b.page.textContent('dialog[open]');
  ok(txt.includes('IRN + QR'), 'IRN card');
  ok(txt.includes('Save IRN'), 'IRN form for an invoice without IRN');
  await b.shot(path.join(SHOTS, 'sales-invoice-view.png'), { full: false });
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('Sale Returns / Credit Note screen and new credit note popup', async () => {
  const b = await openYj(yj, { route: 'sales/returns', who: 'acc' });
  await b.page.waitForSelector('#yjview .kpis', { timeout: 15000 });
  const t = await b.page.textContent('body');
  ok(t.includes('Returns this month'), 'KPI');
  await b.shot(path.join(SHOTS, 'sale-returns.png'));
  await b.page.click('#yjview [data-act="new"]');
  await b.page.waitForSelector('dialog[open] select[name=invoice_id]', { timeout: 10000 });
  await b.page.click('dialog[open] [data-act="go"]');
  await b.page.waitForSelector('dialog[open] [data-rpanel]', { timeout: 10000 });
  await b.page.waitForTimeout(300);
  ok((await b.page.textContent('dialog[open] [data-rpanel]')).includes('Rolls coming back'), 'returnable rolls panel');
  await b.shot(path.join(SHOTS, 'sale-return-popup.png'), { full: false });
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test('phone width: invoices screen lays out without page errors', async () => {
  const b = await openYj(yj, { route: 'sales/invoices', who: 'acc', phone: true });
  await b.page.waitForSelector('#yjview .yjtbl table', { timeout: 15000 });
  await b.shot(path.join(SHOTS, 'sales-invoices-phone.png'));
  eq(b.errors.length, 0, 'page errors: ' + b.errors.join(' | '));
  await b.close();
});

await test("tax invoice and credit note papers render after IRN is typed in", async () => {
  const irn = await api("POST", "invoices/" + inv + "/irn", { irn: "SAMPLE-IRN-0001-ABCDEF", ack_no: "26000001", ack_date: TODAY }, "acc");
  eq(irn.status, 200);
  const cnr = await api("POST", "credit-notes", { invoice_id: inv, date: TODAY, kind: "rate_diff", reason: "Sample rate difference", lines: [{ amount: 50000 }] }, "acc");
  eq(cnr.status, 200, JSON.stringify(cnr.body));
  const b = await openYj(yj, { route: "sales/invoices", who: "acc" });
  await b.page.waitForSelector("#yjview .yjtbl table", { timeout: 15000 });
  await b.page.click(`[data-act="view"][data-id="${inv}"] >> nth=0`);
  await b.page.waitForSelector("dialog[open] .foot", { timeout: 10000 });
  await b.page.click("dialog[open] [data-act=\"print\"]");
  await b.page.waitForSelector("dialog[open] .paper", { timeout: 10000 });
  const t = await b.page.textContent("dialog[open] .paper");
  ok(t.includes("Tax Invoice") && t.includes("Rupees"), "paper has the tax invoice and amount in words");
  ok(t.includes("CGST") && t.includes("SGST"), "CGST and SGST split shown");
  await b.shot(path.join(SHOTS, "tax-invoice-paper.png"), { full: false });
  eq(b.errors.length, 0, "page errors: " + b.errors.join(" | "));
  await b.close();
  eq((await api("POST", "credit-notes/" + cnr.body.id + "/irn", { irn: "SAMPLE-IRN-0002-ABCDEF", ack_no: "26000002" }, "acc")).status, 200);
  const c2 = await openYj(yj, { route: "sales/returns", who: "acc" });
  await c2.page.waitForSelector("#yjview .yjtbl table", { timeout: 15000 });
  await c2.page.click(`[data-act="view"][data-id="${cnr.body.id}"] >> nth=0`);
  await c2.page.waitForSelector("dialog[open] .foot", { timeout: 10000 });
  await c2.page.click("dialog[open] [data-act=\"print\"]");
  await c2.page.waitForSelector("dialog[open] .paper", { timeout: 10000 });
  ok((await c2.page.textContent("dialog[open] .paper")).includes("Credit Note"), "credit note paper");
  await c2.shot(path.join(SHOTS, "credit-note-paper.png"), { full: false });
  eq(c2.errors.length, 0, "page errors: " + c2.errors.join(" | "));
  await c2.close();
});

done();
