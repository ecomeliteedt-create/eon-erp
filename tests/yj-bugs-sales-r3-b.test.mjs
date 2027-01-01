// YJ round-3 bug regression tests (sales screens, real client in a browser). Made-up data only.
// Run: node tests/yj-bugs-sales-r3-b.test.mjs   (one at a time; needs the Playwright install in /opt/node22)
import { makeYj, openYj, calc, core, test, eq, ok, done, TODAY } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const SHOTS = '/tmp/claude-0/s/969272132411/scratchpad/yj-hunt/sales-r3';
mkdirSync(SHOTS, { recursive: true });
const yj = await makeYj();
const { api, S } = yj;
// today, not yesterday: on the 1st of a month yesterday is in the last month, which the list does not show by default
const D = TODAY;

// seed: a free roll for the picker, an order of custX (booked roll set up for the scan test)
const rolls = await yj.fx.rolls({ count: 3, mtr: 10000, cost_rate: 4444, date: D });
const ord = await api('POST', 'sales-orders', { date: D, customer_id: S.custX, lines: [{ quality_id: S.q1, colour_id: S.colBlue, qty_mtr: 30000, rate: 5000 }] }, 'sales');
eq(ord.status, 200, JSON.stringify(ord.body));

// ---- YJS3-017: the new challan shows the customer's default broker when the box is blank (the save applies it) ----
await test('YJS3-017 a new challan for a customer with a default broker shows that broker in the box', async () => {
  const b = await openYj(yj, { route: 'sales/challans' });
  try {
    await b.page.click('[data-act="newch"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.page.evaluate(id => { const h = document.querySelector('dialog[open] input[name=customer_id]'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, S.custX);
    await b.page.waitForTimeout(500);
    const broker = await b.page.evaluate(() => { const h = document.querySelector('dialog[open] input[type=hidden][name=broker_id]'); return h ? h.value : null; });
    eq(broker, S.brokerP, 'the broker box must show the customer default broker that the save applies');
    await b.shot(SHOTS + '/challan-new-broker.png', { full: false });
    eq(b.errors, [], 'no page errors');
  } finally { await b.close(); }
});

// ---- YJS3-024: Book Rolls: a scanned roll number that is not in the list gives a message (it was silent) ----
await test('YJS3-024 Book Rolls: a scanned roll that is not free for the customer gives a message', async () => {
  const b = await openYj(yj, { route: 'sales/orders' });
  try {
    await b.page.click('[data-act="view"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.page.click('dialog[open] [data-act="book"]');
    await b.page.waitForSelector('dialog.yjdlg[open] [data-n="scan"]');
    await b.page.click('dialog[open] [data-n="scan"]');
    await b.page.keyboard.type('NOT-A-ROLL-R3');
    await b.page.keyboard.press('Enter');
    await b.page.waitForTimeout(200);
    const msg = await b.page.evaluate(() => { const e = document.querySelectorAll('dialog[open] [data-err]'); return [...e].map(x => x.textContent).join(' ').trim(); });
    ok(msg.length > 0, 'a roll that is not in the list must say so, not be ignored');
    await b.shot(SHOTS + '/book-scan-unknown.png', { full: false });
    eq(b.errors, [], 'no page errors');
  } finally { await b.close(); }
});

// ---- YJS3-023 (screen): the order popup shows no interest % for a customer whose interest is switched off ----
await test('YJS3-023 order popup: interest box is 0 for a customer with interest switched off', async () => {
  await core.batch(yj.db, [core.upd(yj.c(), 'yj_parties', S.custZ, { interest_on: 0, interest_bp: 150 })]);
  const b = await openYj(yj, { route: 'sales/orders' });
  try {
    await b.page.click('[data-act="neworder"]');
    await b.page.waitForSelector('dialog.yjdlg[open]');
    await b.page.evaluate(id => { const h = document.querySelector('dialog[open] input[name=customer_id]'); h.value = id; h.dispatchEvent(new Event('change', { bubbles: true })); }, S.custZ);
    await b.page.waitForTimeout(300);
    await b.page.evaluate(() => { const i = document.querySelector('dialog[open] [data-n="interest"]'); i.dispatchEvent(new Event('input', { bubbles: true })); });
    const v = await b.page.evaluate(() => document.querySelector('dialog[open] [data-n="interest"]').value);
    eq(v, '0.00', 'interest is not applicable for this customer: ' + v);
    eq(b.errors, [], 'no page errors');
  } finally { await b.close(); }
});

done();
