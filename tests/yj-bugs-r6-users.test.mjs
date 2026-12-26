// YJ round-6 bug regression tests (Yamuna Ji user roles). Made-up data only. Run: node tests/yj-bugs-r6-users.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { S } = yj;

// An EON staff member who is in the Yamuna Ji company but has NO yj_users row (nobody gave him a Yamuna Ji role).
// The app used to give him the role accountant, which can write money. He must get the read-only role instead.
yj.app.seed('ops', 'yjnorow', { name: 'Sample no row', role: 'staff', cos: ['yamuna', 'eon'] });
await core.batch(yj.db, [yj.db.prepare("DELETE FROM yj_users WHERE op='yjnorow'")]);

// ---- YJ6-001: a staff member with no Yamuna Ji role row cannot write money (default is viewer, not accountant) ----
await test('YJ6-001 EON staff with no yj_users row is a viewer: no money write, boot still works', async () => {
  const exp = { date: '2026-11-12', expense_ledger_id: core.LED.FREIGHT, taxable: 1000000, gst_bp: 1800, party_id: S.transT, paid: 'credit', bill_no: 'FR-NR-1' };
  const w = await yj.api('POST', 'vouchers/expense', exp, 'yjnorow');
  eq(w.status, 403, 'a row-less staff member must not post an expense voucher: ' + w.status + ' ' + JSON.stringify(w.body));
  eq(yj.q("SELECT COUNT(*) AS n FROM yj_vouchers WHERE bill_no='FR-NR-1'")[0].n, 0, 'nothing was saved');
  const r = await yj.api('GET', 'rules', null, 'yjnorow');
  eq(r.status, 403, 'a viewer does not read Tax & Rules: ' + r.status);
  eq((await yj.api('GET', 'boot', null, 'yjnorow')).status, 200, 'a viewer can still open the app');
});

done();
