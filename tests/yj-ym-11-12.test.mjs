// YM11 / YM12: the same sale challan cannot be billed twice and the same bank line cannot be posted twice, even when two
// requests arrive together. Made-up data only. Run: node tests/yj-ym-11-12.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const D = '2026-12-10';

await test('YM11 two invoice saves at once for one sale challan: one invoice, one ledger entry', async () => {
  const rolls = await yj.fx.rolls({ count: 2, mtr: 10000 });
  const ch = await api('POST', 'sale-challans', { date: D, customer_id: S.custX, items: rolls.map(r => ({ roll_id: r.id, rate: 9000 })) });
  eq(ch.status, 200, JSON.stringify(ch.body));
  const body = { challan_ids: [ch.body.id], date: D };
  const [a, b] = await Promise.all([api('POST', 'invoices', body), api('POST', 'invoices', body, 'acc')]);
  const st = [a.status, b.status].sort();
  eq(st[0], 200, JSON.stringify([a.body, b.body])); eq(st[1], 409, 'the second save is refused: ' + JSON.stringify([a.body, b.body]));
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_invoices WHERE status<>'cancelled'").n, 1, 'one invoice');
  eq(yj.q1("SELECT COUNT(DISTINCT entry_id) AS n FROM yj_gl WHERE src_type='invoice' AND vtype='Sales'").n, 1, 'one sales entry');
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_bills WHERE doc_type='invoice' AND cancelled=0").n, 1, 'one receivable bill');
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_bills WHERE doc_type='brokerage' AND cancelled=0").n <= 1, true, 'brokerage not doubled');
  const bad = [a, b].find(r => r.status === 409); ok(/already billed|billed/i.test(bad.body.error.message), bad.body.error.message);
  // the refused save gave its number back: the next invoice takes the next number with no gap
  const rolls2 = await yj.fx.rolls({ count: 1, mtr: 10000 });
  const ch2 = await api('POST', 'sale-challans', { date: D, customer_id: S.custX, items: rolls2.map(r => ({ roll_id: r.id, rate: 9000 })) });
  const i2 = await api('POST', 'invoices', { challan_ids: [ch2.body.id], date: D }); eq(i2.status, 200);
  const nos = yj.q('SELECT invoice_no FROM yj_invoices ORDER BY invoice_no').map(r => Number(r.invoice_no.slice(-4)));
  eq(nos[1] - nos[0], 1, 'no gap in invoice numbers: ' + nos);
});

await test('YM11 the same challan listed twice in one request is billed once', async () => {
  const rolls = await yj.fx.rolls({ count: 1, mtr: 10000 });
  const ch = await api('POST', 'sale-challans', { date: D, customer_id: S.custY, items: rolls.map(r => ({ roll_id: r.id, rate: 9000 })) });
  const r = await api('POST', 'invoices', { challan_ids: [ch.body.id, ch.body.id], date: D });
  if (r.status === 200) { const inv = yj.q1('SELECT mtr, taxable FROM yj_invoices WHERE id=?', r.body.id); eq(inv.mtr, 10000); eq(inv.taxable, 900000); }
  else eq(r.status, 400);
});

// ---- bank lines ----
async function bankLines(n) {
  const c = yj.c(), imp = core.newId('bi'), ids = [];
  const st = [core.ins(c, 'yj_bank_imports', { id: imp, bank_ledger_id: core.LED.BANK, file_name: 'sample.csv', file_hash: core.newId('h') })];
  for (let i = 0; i < n; i++) { const id = core.newId('bk'); ids.push(id); st.push(core.ins(c, 'yj_bank_lines', { id, import_id: imp, bank_ledger_id: core.LED.BANK, date: D, narration: 'SAMPLE NEFT ' + id, ref_no: 'REF' + id, withdrawal: 0, deposit: 500000, line_hash: core.newId('lh'), status: 'new' })); }
  await core.batch(yj.db, st); return ids;
}
const vcount = () => yj.q1("SELECT COUNT(*) AS n FROM yj_vouchers WHERE status<>'cancelled'").n;
const bankDr = () => yj.q1('SELECT COALESCE(SUM(dr),0) AS d FROM yj_gl WHERE ledger_id=?', core.LED.BANK).d;

await test('YM12 the same bank line twice in one request is posted once', async () => {
  const [id] = await bankLines(1), v0 = vcount(), b0 = bankDr();
  const line = { id, party_id: S.custX };
  const r = await api('POST', 'bank/lines/post', { lines: [line, line] });
  ok(r.status === 200 || r.status === 400, JSON.stringify(r.body));
  eq(vcount() - v0 <= 1, true, 'at most one voucher'); eq(bankDr() - b0 <= 500000, true, 'bank debited once at most');
  if (r.status === 400) { const r2 = await api('POST', 'bank/lines/post', { lines: [line] }); eq(r2.status, 200, JSON.stringify(r2.body)); }
  eq(vcount() - v0, 1); eq(bankDr() - b0, 500000);
});

await test('YM12 two posts at once for one bank line: one voucher, the other is refused', async () => {
  const [id] = await bankLines(1), v0 = vcount(), b0 = bankDr();
  const body = { lines: [{ id, party_id: S.custX }] };
  const [a, b] = await Promise.all([api('POST', 'bank/lines/post', body), api('POST', 'bank/lines/post', body, 'acc')]);
  eq([a.status, b.status].sort(), [200, 409], JSON.stringify([a.body, b.body]));
  eq(vcount() - v0, 1, 'one voucher'); eq(bankDr() - b0, 500000, 'bank debited once');
  eq(yj.q1('SELECT status FROM yj_bank_lines WHERE id=?', id).status, 'posted');
  const again = await api('POST', 'bank/lines/post', body); ok(again.status >= 400, 'a posted line is refused later too');
  eq(vcount() - v0, 1);
});

done();
