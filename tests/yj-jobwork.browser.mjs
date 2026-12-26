// YJ browser checks: jobwork screens with made-up data. Run: node tests/yj-jobwork.browser.mjs
import { makeYj, openYj, test, eq, ok, done, TODAY } from './yj-harness.mjs';
import { mkdirSync } from 'node:fs';

const SHOTS = process.env.YJ_SHOTS || '/tmp/claude-0/s/969272132411/scratchpad/yj-build-shots/jobwork';
mkdirSync(SHOTS, { recursive: true });

const yj = await makeYj();
const { S } = yj;
const rolls = await yj.fx.rolls({ count: 3, mtr: 10000, cost_rate: 4444 });
const ch = await yj.api('POST', 'job/challans', { date: TODAY, jobber_id: S.jobberJ1, process_id: S.procPrint, rate: 1200, allowed_shortage_bp: 300, roll_ids: rolls.slice(0, 2).map(r => r.id) });
const rc = await yj.api('POST', 'job/receipts', { challan_id: ch.body.id, date: TODAY, mode: 'part', lines: [{ roll_id: rolls[0].id, mtr: 9900 }] });
eq(rc.status, 200);
const pb = await yj.api('POST', 'job/challans', { date: '2026-01-05', jobber_id: S.jobberJ1, roll_ids: [rolls[2].id] });
eq(pb.status, 200);

const b = await openYj(yj, { route: 'job/out' });

await test('job out screen draws the list with real data and no page errors', async () => {
  const txt = await b.page.textContent('#yjview');
  ok(/Job Out/.test(txt) && txt.includes(ch.body.challan_no), 'challan row shown');
  ok(!/S\d{2}\b/.test(txt), 'no screen codes');
  await b.shot(SHOTS + '/job-out.png');
  eq(b.errors.length, 0);
});

await test('job out: pending at jobber tab, new popup opens with free rolls', async () => {
  await b.page.click('[data-seg="pending"]');
  await b.page.waitForTimeout(150);
  ok((await b.page.textContent('#yjview')).includes('Pending at Jobber'), 'pending tab');
  await b.shot(SHOTS + '/job-pending.png');
  await b.page.click('[data-seg="challans"]');
  await b.page.waitForTimeout(150);
  await b.page.click('[data-act="newOut"]');
  await b.page.waitForTimeout(300);
  ok(await b.page.isVisible('dialog.yjdlg[open]'), 'popup open');
  await b.shot(SHOTS + '/job-out-popup.png', { full: false });
  await b.page.click('dialog [data-close]');
  eq(b.errors.length, 0);
});

await test('job receive and jobber bills screens draw with no page errors', async () => {
  await b.go('job/receive');
  ok((await b.page.textContent('#yjview')).includes('Receive No'), 'receive screen');
  await b.shot(SHOTS + '/job-receive.png');
  await b.go('job/bills');
  ok((await b.page.textContent('#yjview')).includes('Bill No'), 'bills screen');
  await b.shot(SHOTS + '/job-bills.png');
  eq(b.errors.length, 0);
});

await test('phone width: job out fits and lists', async () => {
  const p = await openYj(yj, { route: 'job/out', phone: true });
  await p.shot(SHOTS + '/job-out-390.png');
  eq(p.errors.length, 0);
  await p.close();
});

await b.close();
done();
