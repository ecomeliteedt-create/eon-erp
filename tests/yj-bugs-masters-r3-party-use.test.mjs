// YJ party master round 3: a party that is used anywhere cannot be deleted. Made-up data only. Run: node tests/yj-bugs-masters-r3-party-use.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();

await test('YJM3-009 a party in a ledger letter cannot be deleted (only switched off)', async () => {
  const p = await yj.api('POST', 'parties', { name: 'Sample Letter Party', roles: ['customer'] }, 'acc');
  eq(p.status, 200);
  yj.db.raw.prepare("INSERT INTO yj_ledger_letters (id, letter_no, fy, party_id, letter_date, date_from, date_to, closing) VALUES ('LL_R3','LL-R3-1','2627',?,'2026-12-26','2026-04-01','2026-12-26',0)").run(p.body.id);
  const d = await yj.api('DELETE', 'parties/' + p.body.id, null, 'acc');
  eq(d.status, 409, 'the party is in a letter: ' + d.status);
});

await test('YJM3-009 a party on a voucher journal line cannot be deleted (only switched off)', async () => {
  const p = await yj.api('POST', 'parties', { name: 'Sample Journal Party', roles: ['customer'] }, 'acc');
  eq(p.status, 200);
  yj.db.raw.prepare("INSERT INTO yj_voucher_lines (id, voucher_id, ledger_id, party_id, dr, cr) VALUES ('VL_R3','VV_NONE',?,?,100,0)").run('L_BANK', p.body.id);
  const d = await yj.api('DELETE', 'parties/' + p.body.id, null, 'acc');
  eq(d.status, 409, 'the party is on a journal line: ' + d.status);
});

done();
