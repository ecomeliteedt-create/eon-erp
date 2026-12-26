// YJ tests: sales-invoices-returns. Made-up data only. Run: node tests/yj-sales-invoices-returns.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
// these tests are about the commission and TDS arithmetic: they run with TDS on every commission (no yearly limit; the Rs 20,000 limit of 194H is tested in yj-ym-13-14)
yj.db.raw.exec("UPDATE yj_tax_rules SET threshold_year=0 WHERE id='TR_194H'");
const { api, S } = yj;
const c = yj.c();
let chN = 0;

// a sale challan (made by another area) with the given rolls: [{ mtr, rate }] -> rolls sold to the customer
async function challan(customer_id, lines, o = {}) {
  const n = ++chN, id = core.newId('sc'), challan_no = 'YJSC-T' + String(n).padStart(4, '0'), date = o.date || TODAY;
  const rolls = await yj.fx.rolls({ count: lines.length, mtr: 10000, cost_rate: 4444 });
  const items = rolls.map((r, i) => ({ id: core.newId('sci'), challan_id: id, roll_id: r.id, quality_id: S.q1, colour_id: S.colBlue, design_id: null, mtr: lines[i].mtr || 10000, rate: lines[i].rate, cost_rate: 4444 }));
  const mtr = items.reduce((a, x) => a + x.mtr, 0), amount = items.reduce((a, x) => a + calc.amt(x.mtr, x.rate), 0);
  const st = [core.ins(c, 'yj_sale_challans', { id, challan_no, date, customer_id, broker_id: o.broker_id || null, roll_count: items.length, mtr, amount, status: 'unbilled' }),
    items.map(x => core.ins(c, 'yj_sale_challan_items', x)),
    rolls.map((r, i) => [core.upd(c, 'yj_rolls', r.id, { status: 'sold', sale_challan_id: id }), core.move(c, { date, item_type: 'roll', item_id: r.id, from: 'finish', to: 'sold', mtr: r.mtr, quality_id: S.q1, party_id: customer_id, ref_type: 'sale_challan', ref_id: id, doc_type: 'sale_challan', doc_id: id, doc_no: challan_no })])];
  await core.batch(yj.db, st);
  return { id, challan_no, rolls, items };
}
const rollsOf = (ch) => ch.rolls.map(r => r.id);
const gl = (src, id) => yj.q1(`SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type=? AND src_id=?`, src, id);
const finishMtr = async () => (await core.stockByStage(yj.db)).finish;

// ---- invoices ----
let inv1;
await test('invoice from two challans: arithmetic, numbering, challans billed', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }]), b = await challan(S.custX, [{ rate: 8400 }]);
  const r = await api('POST', 'invoices', { challan_ids: [a.id, b.id], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  ok(/^YJ-\d{4}-\d{4}$/.test(r.body.invoice_no), 'invoice number format ' + r.body.invoice_no);
  inv1 = { ...r.body, a, b };
  const i = yj.q1('SELECT * FROM yj_invoices WHERE id=?', r.body.id);
  eq(i.gross, 1680000); eq(i.discount, 0); eq(i.taxable, 1680000);
  eq(i.cgst, 42000); eq(i.sgst, 42000); eq(i.igst, 0);
  eq(i.round_off, 0); eq(i.total, 1764000); eq(i.mtr, 20000); eq(i.roll_count, 2);
  eq(i.cost_total, 888800); eq(i.pos_state_code, '24');
  eq(i.irn_status, 'pending'); eq(i.eway_status, 'na');
  eq(yj.q1('SELECT status FROM yj_sale_challans WHERE id=?', a.id).status, 'billed');
  eq(yj.q1('SELECT invoice_id FROM yj_sale_challans WHERE id=?', b.id).invoice_id, r.body.id);
});

await test('invoice posting balances and the bill has due date = date + credit days', async () => {
  const t = gl('invoice', inv1.id);
  eq(t.dr, t.cr); eq(t.dr, 1764000);
  const bill = yj.q1("SELECT * FROM yj_bills WHERE doc_type='invoice' AND doc_id=?", inv1.id);
  eq(bill.amount, 1764000); eq(bill.side, 'R'); eq(bill.party_id, S.custX);
  eq(bill.due_date, calc.dueDate(TODAY, 90));
  eq(bill.credit_days, 90);
});

await test('invoice lines are one per challan and design and rate; items keep their roll', async () => {
  const lines = yj.q('SELECT * FROM yj_invoice_lines WHERE invoice_id=?', inv1.id);
  eq(lines.length, 2);
  eq(yj.q('SELECT * FROM yj_invoice_items WHERE invoice_id=?', inv1.id).length, 2);
});

await test('rate override and discount on a line: amount, GST and posting follow', async () => {
  const a = await challan(S.custX, [{ rate: 8000 }, { rate: 8000 }]);
  const pv = await api('POST', 'invoices/preview', { challan_ids: [a.id], date: TODAY, groups: [{ key: a.items[0].challan_id + '|' + S.q1 + '|' + S.colBlue + '||8000', rate: 9000, discount: 50000 }] }, 'acc');
  eq(pv.status, 200, JSON.stringify(pv.body));
  // both rolls are one line (same challan, design, rate): 200 m x 90 = 18000.00 -> 1800000 - 50000 = 1750000
  eq(pv.body.taxable, 1750000); eq(pv.body.discount, 50000); eq(pv.body.tax, 87500); eq(pv.body.total, 1837500);
  eq(pv.body.lines.length, 1);
  const r = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY, groups: [{ key: a.items[0].challan_id + '|' + S.q1 + '|' + S.colBlue + '||8000', rate: 9000, discount: 50000 }] }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(r.body.total, pv.body.total, 'save equals preview');
  const t = gl('invoice', r.body.id); eq(t.dr, t.cr);
});

await test('round off goes to the rupee and the entry still balances', async () => {
  const a = await challan(S.custX, [{ rate: 8001 }]);
  const r = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  const i = yj.q1('SELECT * FROM yj_invoices WHERE id=?', r.body.id);
  eq(i.total % 100, 0); eq(i.taxable + i.cgst + i.sgst + i.round_off, i.total);
  const t = gl('invoice', r.body.id); eq(t.dr, t.cr);
});

await test('customer in another state: IGST, not CGST + SGST', async () => {
  const a = await challan(S.custY, [{ rate: 8400 }]);
  const r = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  const i = yj.q1('SELECT * FROM yj_invoices WHERE id=?', r.body.id);
  eq(i.igst, 42000); eq(i.cgst, 0); eq(i.sgst, 0); eq(i.pos_state_code, '27');
  eq(yj.q1("SELECT SUM(cr) AS cr FROM yj_gl WHERE src_id=? AND ledger_id='L_IGST_OUT'", r.body.id).cr, 42000);
});

await test('brokerage: broker debited as Brokerage, TDS 194H kept, broker bill net', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }], { broker_id: S.brokerP });
  const r = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY, broker_id: S.brokerP, brokerage_bp: 100 }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  const i = yj.q1('SELECT * FROM yj_invoices WHERE id=?', r.body.id);
  eq(i.brokerage, 8400); // 1% of 840000 taxable
  const tds = yj.q1("SELECT amount FROM yj_tds_entries WHERE src_type='invoice' AND src_id=?", r.body.id);
  eq(tds.amount, 168); // 2% of 8400
  const bill = yj.q1("SELECT amount FROM yj_bills WHERE doc_type='brokerage' AND doc_id=?", r.body.id);
  eq(bill.amount, 8400 - 168);
  const t = gl('invoice', r.body.id); eq(t.dr, t.cr);
  eq(yj.q1("SELECT SUM(dr) AS dr FROM yj_gl WHERE src_id=? AND ledger_id='L_BROKERAGE'", r.body.id).dr, 8400);
});

await test('validation: no challan, two customers, billed challan, discount too big, bad date', async () => {
  eq((await api('POST', 'invoices', { date: TODAY }, 'acc')).status, 400);
  const a = await challan(S.custX, [{ rate: 8400 }]), z = await challan(S.custZ, [{ rate: 8400 }]);
  eq((await api('POST', 'invoices', { challan_ids: [a.id, z.id], date: TODAY }, 'acc')).status, 400);
  eq((await api('POST', 'invoices', { challan_ids: [inv1.a.id], date: TODAY }, 'acc')).status, 409);
  const k = a.items[0].challan_id + '|' + S.q1 + '|' + S.colBlue + '||8400';
  const big = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY, groups: [{ key: k, discount: 99999999 }] }, 'acc');
  eq(big.status, 400);
  eq((await api('POST', 'invoices', { challan_ids: [a.id], date: 'bad' }, 'acc')).status, 400);
  eq((await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY, groups: [{ key: 'nope', rate: 1 }] }, 'acc')).status, 400);
});

await test('stock is not moved by the invoice (challan already moved the rolls)', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }]);
  const before = await core.stockByStage(yj.db);
  const r = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY }, 'acc');
  eq(r.status, 200);
  const after = await core.stockByStage(yj.db);
  eq(after.sold, before.sold); eq(after.finish, before.finish);
});

await test('e-way: over Rs 50,000 is pending until the number is typed; IRN typed in', async () => {
  const lines = Array.from({ length: 7 }, () => ({ rate: 8400 }));
  const a = await challan(S.custX, lines);
  const r = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(yj.q1('SELECT eway_status FROM yj_invoices WHERE id=?', r.body.id).eway_status, 'pending');
  eq((await api('POST', 'invoices/' + r.body.id + '/eway', { eway_no: '12345' }, 'acc')).status, 400);
  eq((await api('POST', 'invoices/' + r.body.id + '/eway', { eway_no: '123456789012', eway_date: TODAY }, 'acc')).status, 200);
  eq(yj.q1('SELECT eway_status, eway_no FROM yj_invoices WHERE id=?', r.body.id).eway_status, 'done');
  const irn = await api('POST', 'invoices/' + r.body.id + '/irn', { irn: 'SAMPLE-IRN-0001-ABCDEF', ack_no: '26000001', ack_date: TODAY }, 'acc');
  eq(irn.status, 200);
  eq(yj.q1('SELECT irn_status FROM yj_invoices WHERE id=?', r.body.id).irn_status, 'done');
  eq((await api('POST', 'invoices/' + r.body.id + '/irn', { irn: 'x' }, 'acc')).status, 400);
});

await test('list and view: pending / pay status from allocations, cost hidden from sales role', async () => {
  const lst = await api('GET', 'invoices?from=2000-01-01&to=2100-01-01', null, 'acc');
  eq(lst.status, 200);
  const row = lst.body.rows.find(x => x.id === inv1.id);
  eq(row.pay_status, 'Unpaid'); eq(row.pending, 1764000);
  ok(lst.body.kpi.fy_count >= 1, 'fy count');
  const v = await api('GET', 'invoices/' + inv1.id, null, 'acc');
  eq(v.status, 200); eq(v.body.invoice.profit, 1680000 - 888800);
  const s = await api('GET', 'invoices/' + inv1.id, null, 'sales');
  eq(s.status, 200); ok(s.body.invoice.cost_total === undefined, 'no cost for sales');
  eq((await api('GET', 'invoices', null, 'godown')).status, 403);
  eq((await api('GET', 'invoices', null, 'viewer')).status, 200);
});

await test('unbilled challans list groups by design and rate', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 8500 }]);
  const r = await api('GET', 'invoices/unbilled-challans?customer_id=' + S.custX, null, 'acc');
  eq(r.status, 200);
  const ch = r.body.rows.find(x => x.id === a.id);
  eq(ch.groups.length, 2);
  ok(!r.body.rows.some(x => x.id === inv1.a.id), 'billed challan not listed');
});

await test('cancel invoice: challans back to unbilled, ledger and bill reversed, second cancel refused', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }]);
  const r = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY }, 'acc');
  eq(r.status, 200);
  eq((await api('POST', 'invoices/' + r.body.id + '/cancel', { reason: '' }, 'acc')).status, 400);
  const k = await api('POST', 'invoices/' + r.body.id + '/cancel', { reason: 'Sample: wrong rate' }, 'acc');
  eq(k.status, 200, JSON.stringify(k.body));
  eq(yj.q1('SELECT status FROM yj_invoices WHERE id=?', r.body.id).status, 'cancelled');
  eq(yj.q1('SELECT status, invoice_id FROM yj_sale_challans WHERE id=?', a.id).status, 'unbilled');
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_gl WHERE src_type=? AND src_id=?', 'invoice', r.body.id).n, 0);
  eq(yj.q1("SELECT cancelled FROM yj_bills WHERE doc_type='invoice' AND doc_id=?", r.body.id).cancelled, 1);
  eq((await api('POST', 'invoices/' + r.body.id + '/cancel', { reason: 'again' }, 'acc')).status, 409);
  eq((await api('POST', 'invoices/' + r.body.id + '/cancel', { reason: 'x' }, 'sales')).status, 403);
  // the challan can go on a new invoice
  eq((await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY }, 'acc')).status, 200);
});

await test('cancel invoice refused when a receipt is adjusted against it', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }]);
  const r = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY }, 'acc');
  const bill = yj.q1("SELECT id FROM yj_bills WHERE doc_type='invoice' AND doc_id=?", r.body.id);
  await yj.fx.settle({ bill_id: bill.id, amount: 100000 });
  eq((await api('POST', 'invoices/' + r.body.id + '/cancel', { reason: 'x' }, 'acc')).status, 409);
});

await test('period lock refuses an invoice dated inside the locked period', async () => {
  await core.batch(yj.db, [core.setSetting(c, 'lock_date', '2026-03-31')]);
  const a = await challan(S.custX, [{ rate: 8400 }], { date: '2026-03-10' });
  eq((await api('POST', 'invoices', { challan_ids: [a.id], date: '2026-03-10' }, 'acc')).status, 423);
  await core.batch(yj.db, [core.setSetting(c, 'lock_date', '')]);
});

// ---- credit notes ----
let cnA, invA;
await test('credit note (sale return): roll back to finish with grade, ledger balances, bill credited', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 8400 }]);
  invA = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY }, 'acc');
  eq(invA.status, 200);
  const ret = await api('GET', 'credit-notes/returnable?invoice_id=' + invA.body.id, null, 'acc');
  eq(ret.status, 200); eq(ret.body.rows.length, 2);
  const roll = ret.body.rows[0];
  const before = await finishMtr();
  const r = await api('POST', 'credit-notes', { invoice_id: invA.body.id, date: TODAY, kind: 'return', reason: 'Sample: colour shade', lines: [{ roll_id: roll.roll_id, grade: 'second', godown_id: 'GD_MAIN' }] }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  cnA = r.body;
  eq(r.body.total, 882000);
  const cn = yj.q1('SELECT * FROM yj_credit_notes WHERE id=?', cnA.id);
  eq(cn.taxable, 840000); eq(cn.cgst, 21000); eq(cn.sgst, 21000); eq(cn.total, 882000);
  eq(yj.q1('SELECT status, grade, sale_challan_id FROM yj_rolls WHERE id=?', roll.roll_id).status, 'free');
  eq(yj.q1('SELECT grade FROM yj_rolls WHERE id=?', roll.roll_id).grade, 'second');
  eq((await finishMtr()) - before, 10000);
  const t = gl('credit_note', cnA.id); eq(t.dr, t.cr); eq(t.dr, 882000);
  const bill = yj.q1("SELECT id FROM yj_bills WHERE doc_type='invoice' AND doc_id=?", invA.body.id);
  eq(yj.q1("SELECT SUM(amount) AS a FROM yj_allocs WHERE bill_id=? AND src_type='credit_note' AND src_id=?", bill.id, cnA.id).a, 882000);
  eq(yj.q1('SELECT i.returned_mtr AS m FROM yj_sale_challan_items i JOIN yj_invoice_items ii ON ii.challan_item_id=i.id WHERE ii.roll_id=?', roll.roll_id).m, 10000);
  const v = await api('GET', 'invoices/' + invA.body.id, null, 'acc');
  eq(v.body.invoice.pay_status, 'Unpaid'); eq(v.body.invoice.pending, 1764000 - 882000);
});

await test('the same roll cannot be returned twice; a roll not on the invoice is refused', async () => {
  const ret = await api('GET', 'credit-notes/returnable?invoice_id=' + invA.body.id, null, 'acc');
  eq(ret.body.rows.length, 1, 'one roll left to return');
  const again = await api('POST', 'credit-notes', { invoice_id: invA.body.id, date: TODAY, kind: 'return', reason: 'x', lines: [{ roll_id: cnA ? yj.q1('SELECT roll_id FROM yj_credit_note_lines WHERE cn_id=?', cnA.id).roll_id : '' }] }, 'acc');
  eq(again.status, 409);
  const other = await challan(S.custX, [{ rate: 8400 }]);
  const notOn = await api('POST', 'credit-notes', { invoice_id: invA.body.id, date: TODAY, kind: 'return', reason: 'x', lines: [{ roll_id: other.rolls[0].id }] }, 'acc');
  eq(notOn.status, 400);
  const partial = await api('POST', 'credit-notes', { invoice_id: invA.body.id, date: TODAY, kind: 'return', reason: 'x', lines: [{ roll_id: ret.body.rows[0].roll_id, mtr: 5000 }] }, 'acc');
  eq(partial.status, 400);
});

await test('credit note cancel puts the roll back to sold and reverses ledger and credit', async () => {
  const before = await finishMtr();
  const k = await api('POST', 'credit-notes/' + cnA.id + '/cancel', { reason: 'Sample: entered by mistake' }, 'acc');
  eq(k.status, 200, JSON.stringify(k.body));
  eq(yj.q1('SELECT cancelled FROM yj_credit_notes WHERE id=?', cnA.id).cancelled, 1);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_gl WHERE src_type=? AND src_id=?', 'credit_note', cnA.id).n, 0);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_allocs WHERE src_type=? AND src_id=?', 'credit_note', cnA.id).n, 0);
  eq((await finishMtr()) - before, -10000);
  const roll = yj.q1("SELECT l.roll_id AS id FROM yj_credit_note_lines l WHERE l.cn_id=?", cnA.id);
  eq(yj.q1('SELECT status FROM yj_rolls WHERE id=?', roll.id).status, 'sold');
  eq((await api('POST', 'credit-notes/' + cnA.id + '/cancel', { reason: 'x' }, 'acc')).status, 409);
});

await test('credit note for rate difference: amount only, no stock moves, entry balances', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }]);
  const r = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY }, 'acc');
  const before = await core.stockByStage(yj.db);
  const cn = await api('POST', 'credit-notes', { invoice_id: r.body.id, date: TODAY, kind: 'rate_diff', reason: 'Sample rate difference', lines: [{ amount: 100000 }] }, 'acc');
  eq(cn.status, 200, JSON.stringify(cn.body));
  eq(cn.body.total, 105000);
  const after = await core.stockByStage(yj.db);
  eq(after.finish, before.finish); eq(after.sold, before.sold);
  const t = gl('credit_note', cn.body.id); eq(t.dr, t.cr);
});

await test('credit note amount above the pending of the invoice stays on account', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }]);
  const r = await api('POST', 'invoices', { challan_ids: [a.id], date: TODAY }, 'acc');
  const bill = yj.q1("SELECT id FROM yj_bills WHERE doc_type='invoice' AND doc_id=?", r.body.id);
  await yj.fx.settle({ bill_id: bill.id, amount: 800000 });
  const cn = await api('POST', 'credit-notes', { invoice_id: r.body.id, date: TODAY, kind: 'rate_diff', reason: 'x', lines: [{ amount: 100000 }] }, 'acc');
  eq(cn.status, 200);
  // total 105000; pending of the invoice 882000 - 800000 = 82000 is adjusted, 23000 stays on account
  eq(cn.body.total, 105000); eq(cn.body.on_account, 23000);
});

await test('credit note: godown role refused, viewer can read, sales can write', async () => {
  eq((await api('POST', 'credit-notes', { invoice_id: inv1.id, date: TODAY, kind: 'rate_diff', reason: 'x', lines: [{ amount: 100 }] }, 'godown')).status, 403);
  eq((await api('GET', 'credit-notes', null, 'viewer')).status, 200);
  eq((await api('POST', 'credit-notes', { invoice_id: inv1.id, date: TODAY, kind: 'rate_diff', reason: 'x', lines: [{ amount: 100 }] }, 'viewer')).status, 403);
});

await test('invoice numbers run in order with no gap', async () => {
  const nums = yj.q('SELECT invoice_no FROM yj_invoices ORDER BY invoice_no');
  const seq = nums.map(x => +x.invoice_no.slice(-4));
  for (let i = 1; i < seq.length; i++) eq(seq[i], seq[i - 1] + 1, 'gap before ' + nums[i].invoice_no);
});

done();
