// YJ bug fixes, batch 1 (YJB-001 .. YJB-007). Made-up data only. Run: node tests/yj-bugs-batch1.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';
import * as calc from '../public/js/yj/calc.js';

const yj = await makeYj();
const c = yj.c();

await test('YJB-001 amount in words keeps the minus sign', async () => {
  eq(calc.amountInWords(-5000), 'Minus Rupees Fifty Only');
  eq(calc.amountInWords(5000), 'Rupees Fifty Only');
  eq(calc.amountInWords(0), 'Rupees Zero Only');
});

await test('YJB-002 round-off is symmetric: minus amounts round away from zero too', async () => {
  eq(calc.roundOff(-150).rounded, -200); eq(calc.roundOff(150).rounded, 200);
  eq(calc.roundOff(-50).rounded, -100); eq(calc.roundOff(49).rounded, 0);
  eq(calc.roundOff(-150).diff, -50);
});

await test('YJB-004 a spaces-only required number is "needed", not 0', async () => {
  let msg = '';
  try { core.V.int({ rate: '   ' }, 'rate', { req: true, label: 'Rate' }); } catch (e) { msg = e.message; }
  eq(msg, 'Rate is needed');
  eq(core.V.int({ rate: ' 1000 ' }, 'rate'), 1000);
  eq(core.V.int({ rate: '1000.00' }, 'rate'), 1000);
});

await test('YJB-005 text tricks (1e3, 0x10, true) are not whole numbers', async () => {
  for (const bad of ['1e3', '0x10', true, '12abc']) {
    let threw = false; try { core.V.int({ x: bad }, 'x'); } catch (e) { threw = /whole number/.test(e.message); }
    ok(threw, 'rejected ' + String(bad));
  }
  eq(core.V.int({ x: 250 }, 'x'), 250);
});

await test('YJB-006 an upload that is not real base64 is refused; a damaged stored file answers 422, not 500', async () => {
  const bad = await yj.api('POST', 'files', { name: 'a.png', mime: 'image/png', data: 'a' }, 'acc');
  eq(bad.status, 400);
  const good = await yj.api('POST', 'files', { name: 'a.png', mime: 'image/png', data: 'iVBORw0KGgo=' }, 'acc');
  eq(good.status, 200);
  const got = await yj.api('GET', 'files/' + good.body.id, undefined, 'acc');
  eq(got.status, 200);
  const damaged = core.ins(c, 'yj_files', { id: 'f_damaged1', name: 'x', mime: 'image/png', size: 1, data: 'a' });
  await core.batch(yj.db, [damaged]);
  const r = await yj.api('GET', 'files/f_damaged1', undefined, 'acc');
  eq(r.status, 422);
});

await test('YJB-007 a long audit value is still valid JSON', async () => {
  const st = core.audit(c, { action: 'edit', screen: 'Parties', tbl: 'yj_parties', row_id: 'p1', old: { note: 'a'.repeat(100) }, new: { note: 'b'.repeat(9000) } });
  const json = st.args.find(a => typeof a === 'string' && a.startsWith('{'));
  ok(json, 'audit has a json value');
  const parsed = JSON.parse(json);
  ok(parsed.truncated !== undefined || parsed.note, 'parsed');
  const small = core.audit(c, { action: 'edit', tbl: 'yj_parties', row_id: 'p2', new: { a: 1 } }).args.find(a => typeof a === 'string' && a.startsWith('{'));
  eq(small, '{"a":1}');
});

done();
