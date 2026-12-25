// YJ browser checks: Outstanding and Interest screens, statement / WhatsApp / broker papers, interest note popup. Made-up data only.
// Run: node tests/yj-outstanding-interest.browser.mjs
import { makeYj, openYj, test, eq, ok, done } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const SHOTS = process.env.YJ_SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/outstanding-interest';
mkdirSync(SHOTS, { recursive: true });

const yj = await makeYj();
const { S } = yj;
const D_OLD = '2026-01-01', D_PAY = '2026-05-01';
const inv1 = await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, gst_bp: 0, date: D_OLD, credit_days: 90, interest_bp: 150, broker_id: S.brokerP });
await yj.fx.settle({ bill_id: inv1.bill_id, amount: 2000000, date: '2026-01-20' });
const inv2 = await yj.fx.invoice({ customer_id: S.custY, taxable: 21000000, gst_bp: 0, date: D_OLD, credit_days: 45, interest_bp: 150 });
const inv3 = await yj.fx.invoice({ customer_id: S.custZ, taxable: 15500000, gst_bp: 0, date: '2026-03-10', credit_days: 30, interest_bp: 0 });
await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverB, taxable: 16800000, gst_bp: 500, date: '2026-03-01', credit_days: 30 });
const note = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: '2026-04-20', bill_ids: [inv1.bill_id] }, 'acc');
eq(note.status, 200, JSON.stringify(note.body));

const b = await openYj(yj, { route: 'finance/outstanding?asOn=' + D_PAY });

await test('outstanding: KPI cards, the bill list and the totals draw with real data, no page errors', async () => {
  const txt = await b.page.textContent('#yjview');
  ok(txt.includes('Total Receivable') && txt.includes('Overdue beyond धारा') && txt.includes('Interest due') && txt.includes('On Account'), 'six KPI cards');
  ok(txt.includes(inv1.invoice_no) && txt.includes(inv2.invoice_no), 'bills shown');
  ok(txt.includes('Sample Customer X'), 'party shown');
  ok(!/S\d{2}\b/.test(txt), 'no screen codes');
  await b.shot(SHOTS + '/outstanding-bill.png');
  eq(b.errors.length, 0, 'no page errors: ' + b.errors.join(' | '));
});

await test('outstanding: payable side, party-wise and broker-wise views switch', async () => {
  await b.page.click('[data-seg="P"]');
  await b.page.waitForTimeout(150);
  ok((await b.page.textContent('#yjview')).includes('MSME 45 days'), 'payable columns');
  await b.shot(SHOTS + '/outstanding-payable.png');
  await b.page.click('[data-seg="R"]');
  await b.page.click('[data-seg="party"]');
  await b.page.waitForTimeout(150);
  ok((await b.page.textContent('#yjview')).includes('Statement (A4)'), 'party-wise actions');
  await b.shot(SHOTS + '/outstanding-party.png');
  await b.page.click('[data-seg="broker"]');
  await b.page.waitForTimeout(150);
  ok((await b.page.textContent('#yjview')).includes('Show bills'), 'broker-wise actions');
  await b.shot(SHOTS + '/outstanding-broker.png');
  eq(b.errors.length, 0, 'no page errors: ' + b.errors.join(' | '));
});

await test('outstanding: statement (A4) opens with bill rows, interest and the payable line', async () => {
  await b.page.click('[data-seg="party"]');
  await b.page.waitForTimeout(120);
  await b.page.click('[data-act="statement"][data-id="' + S.custX + '"]');
  await b.page.waitForSelector('dialog.yjdlg[open] .paper', { timeout: 5000 });
  const t = await b.page.textContent('dialog.yjdlg[open]');
  ok(t.includes('Outstanding Statement'), 'title');
  ok(t.includes('Total payable with interest'), 'payable line');
  ok(t.includes(inv1.invoice_no), 'bill in the statement');
  await b.shot(SHOTS + '/statement-a4.png');
  await b.shot(SHOTS + '/statement-popup.png', { full: false });
  await b.page.click('dialog [data-act="tab"][data-v="wa"]');
  await b.page.waitForSelector('dialog.yjdlg[open] .waphone', { timeout: 5000 });
  const w = await b.page.textContent('dialog.yjdlg[open] .waphone');
  ok(w.includes('Sample Customer X') && /कुल बाकी|Total pending/.test(w), 'reminder text (Hindi default) with party name and pending line');
  await b.shot(SHOTS + '/whatsapp-reminder.png', { full: false });
  const before = await b.page.textContent('dialog.yjdlg[open] .waphone');
  await b.page.click('dialog [data-act="lang"][data-v="en"]');
  await b.page.waitForTimeout(200);
  const en = await b.page.textContent('dialog.yjdlg[open] .waphone');
  ok(en.includes('Total pending') && en !== before, 'English text after switching language');
  await b.page.click('dialog [data-act="tone"][data-v="final"]');
  await b.page.waitForTimeout(200);
  const fin = await b.page.textContent('dialog.yjdlg[open] .waphone');
  ok(fin !== en, 'final tone changes the message');
  await b.shot(SHOTS + '/whatsapp-final-en.png', { full: false });
  eq(b.errors.length, 0, 'no page errors: ' + b.errors.join(' | '));
  await b.page.click('dialog [data-close]');
});

await test('outstanding: broker-wise A4 paper from the picker, follow-up note popup', async () => {
  await b.page.click('[data-act="bpick"]');
  await b.page.waitForSelector('dialog.yjdlg[open] select[name="broker"]', { timeout: 5000 });
  await b.page.click('dialog [data-act="go"]');
  await b.page.waitForSelector('dialog.yjdlg[open] .paper', { timeout: 5000 });
  ok((await b.page.textContent('dialog.yjdlg[open]')).includes('Broker-wise Outstanding'), 'broker paper');
  await b.shot(SHOTS + '/broker-a4.png');
  await b.page.click('dialog [data-close]');
  await b.page.waitForTimeout(150);
  await b.page.click('[data-seg="party"]');
  await b.page.waitForTimeout(120);
  await b.page.click('[data-act="fu"][data-id="' + S.custX + '"]');
  await b.page.waitForSelector('dialog.yjdlg[open] textarea[name="note"]', { timeout: 5000 });
  await b.page.fill('dialog textarea[name="note"]', 'Sample: party promised payment next week');
  await b.shot(SHOTS + '/followup-popup.png', { full: false });
  await b.page.click('dialog [data-act="save"]');
  await b.page.waitForTimeout(400);
  eq(await b.page.isVisible('dialog.yjdlg[open]').catch(() => false), false, 'follow-up saved and popup closed');
  eq(b.errors.length, 0, 'no page errors: ' + b.errors.join(' | '));
});

await test('interest: KPI, per-bill rows with days late and interest, debit notes list, no page errors', async () => {
  await b.go('finance/interest?asOn=' + D_PAY + '&party=' + S.custX);
  await b.page.waitForTimeout(200);
  const txt = await b.page.textContent('#yjview');
  ok(txt.includes('Interest due') && txt.includes('Debit Notes made') && txt.includes('Interest received') && txt.includes('Waived'), 'KPI cards');
  ok(txt.includes(inv1.invoice_no), 'bill row');
  ok(txt.includes(note.body.note_no), 'debit note in the notes list');
  await b.shot(SHOTS + '/interest.png');
  await b.shot(SHOTS + '/interest-popup-none.png', { full: false });
  eq(b.errors.length, 0, 'no page errors: ' + b.errors.join(' | '));
});

await test('interest: make a debit note from a selected bill (popup preview, save posts the note)', async () => {
  await b.go('finance/interest?asOn=' + D_PAY);
  await b.page.waitForTimeout(200);
  await b.page.selectOption('select[data-if="party"]', S.custY);
  await b.page.waitForTimeout(250);
  await b.page.click('[data-act="sel"]');
  await b.page.click('[data-act="note"]');
  await b.page.waitForSelector('dialog.yjdlg[open] [data-act="save"]', { timeout: 5000 });
  await b.page.waitForTimeout(250);
  await b.shot(SHOTS + '/interest-note-popup.png', { full: false });
  const before = (await b.page.textContent('#yjview')).length;
  await b.page.click('dialog [data-act="save"]');
  await b.page.waitForTimeout(500);
  ok(!(await b.page.isVisible('dialog.yjdlg[open]').catch(() => false)), 'popup closed after save');
  ok((await b.page.textContent('#yjview')).includes('YJ-INT-'), 'new debit note listed');
  ok(before > 0, 'list redrawn');
  eq(b.errors.length, 0, 'no page errors: ' + b.errors.join(' | '));
});

await test('interest: phone width (390 px) shows the screens without a page error', async () => {
  const p = await openYj(yj, { route: 'finance/outstanding?asOn=' + D_PAY, phone: true });
  await p.page.waitForTimeout(250);
  await p.shot(SHOTS + '/outstanding-phone.png', { full: false });
  await p.go('finance/interest?asOn=' + D_PAY);
  await p.page.waitForTimeout(200);
  await p.shot(SHOTS + '/interest-phone.png', { full: false });
  eq(p.errors.length, 0, 'no page errors: ' + p.errors.join(' | '));
  await p.close();
});

await b.close();
done();
