// YJ party master bug fixes. Made-up data only. Run: node tests/yj-bugs-masters-party.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();

await test('YJM-008 process rates removed with the Mill role are kept in the edit log', async () => {
  const made = await yj.api('POST', 'parties', { name: 'Sample Rate Mill', roles: ['mill'], state_code: '24' }, 'acc');
  eq(made.status, 200);
  const id = made.body.id;
  const rates = await yj.api('PUT', 'party-rates/' + id, { rates: [{ process_id: 'PR_print', rate: 1200, basis: 'grey' }] }, 'acc');
  eq(rates.status, 200);
  // the Mill role is unticked: the rates go with it
  const r = await yj.api('PUT', 'parties/' + id, { name: 'Sample Rate Mill', roles: ['customer'], state_code: '24' }, 'acc');
  eq(r.status, 200);
  eq(yj.q('SELECT COUNT(*) AS n FROM yj_party_rates WHERE party_id=?', id)[0].n, 0);
  const audit = yj.q("SELECT old_json FROM yj_audit WHERE tbl='yj_parties' AND row_id=? AND action='edit' ORDER BY at DESC LIMIT 1", id)[0];
  ok(audit, 'an edit row exists');
  const old = JSON.parse(audit.old_json);
  ok(Array.isArray(old.process_rates), 'the removed rates are in the edit row');
  eq(old.process_rates[0].process_name, 'Printing');
  eq(old.process_rates[0].rate, 1200);
});

done();
