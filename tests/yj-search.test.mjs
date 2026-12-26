// GET /api/yj/search: documents by number, only for Yamuna Ji members and only the lists their role may open. Made-up data only.
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';
const yj = await makeYj();
const lot = await yj.fx.lot({ lot_no: 'LOTGRAY-S1' });
await yj.fx.millChallan({ lot, challan_no: 'YJMC-S1' });
const inv = await yj.fx.invoice({ invoice_no: 'YJ-S-0001' });
await yj.fx.settle({ bill_id: inv.bill_id, amount: 100 });
await yj.fx.purchaseBill({ bill_no: 'SB-S1' });
const find = async (q, who) => { const r = await yj.api('GET', 'search?q=' + encodeURIComponent(q), undefined, who); eq(r.status, 200); return r.body.rows; };
await test('documents are found by number, without amounts', async () => {
  for (const [q, type] of [['LOTGRAY-S1', 'Grey lot'], ['YJMC-S1', 'Mill challan'], ['YJ-S-0001', 'Invoice'], ['RC-T', 'Receipt'], ['SB-S1', 'Weaver bill']]) {
    const rows = await find(q); ok(rows.some(r => r.type === type), type); ok(rows.every(r => !('amount' in r) && !('total' in r)));
  }
});
await test('godown role gets no money documents', async () => {
  eq((await find('YJ-S-0001', 'godown')).length, 0); eq((await find('RC-T', 'godown')).length, 0); eq((await find('SB-S1', 'godown')).length, 0);
  eq((await find('LOTGRAY-S1', 'godown')).length, 1);
});
await test('not in the company: 403; wildcards are plain text; one letter finds nothing', async () => {
  eq((await yj.api('GET', 'search?q=LOT', undefined, 'outsider')).status, 403);
  eq((await find('%%')).length, 0); eq((await find('__')).length, 0); eq((await find('L')).length, 0);
});
done();
