// YJ round-5 bug regression tests (who may read what, by role). Made-up data only. Run: node tests/yj-bugs-r5-rights.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { S } = yj;

// ---- YJ5-007: Tax & Rules (the rules and rates) is for owner and accountant only, as the screen and the role matrix say ----
await test('YJ5-007 Tax & Rules data is refused to godown, sales and viewer (the screen is owner and accountant)', async () => {
  for (const who of ['godown', 'sales', 'viewer']) {
    const r = await yj.api('GET', 'rules', null, who);
    eq(r.status, 403, who + ' must not read Tax & Rules: ' + r.status);
  }
  eq((await yj.api('GET', 'rules', null, 'acc')).status, 200, 'accountant reads Tax & Rules');
  eq((await yj.api('GET', 'rules', null, 'owner')).status, 200, 'owner reads Tax & Rules');
});

// ---- YJ5-008: the party list the pickers use hides the money fields of a party from godown (as the party list does) ----
await test('YJ5-008 boot sends godown no party interest or brokerage rate (the party list hides them)', async () => {
  const boot = await yj.api('GET', 'boot', null, 'godown');
  eq(boot.status, 200);
  const custX = boot.body.parties.find(p => p.id === S.custX);
  ok(custX, 'the party is in the picker list');
  eq(custX.interest_bp, undefined, 'interest % is money: not for godown');
  eq(custX.brokerage_bp, undefined, 'brokerage % is money: not for godown');
  eq(custX.credit_limit, undefined, 'credit limit is money: not for godown');
  const acc = await yj.api('GET', 'boot', null, 'acc');
  eq(acc.body.parties.find(p => p.id === S.custX).interest_bp, 150, 'accountant still gets the rate');
});

done();
