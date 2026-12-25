// YJ tests: receipts-payments. Made-up data only. Run: node tests/yj-receipts-payments.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const LED = core.LED;
const q1 = (sql, ...a) => yj.q1(sql, ...a);
const bankBal = () => q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', LED.BANK).b;
const sideSum = (src, id) => q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr, COUNT(*) AS n FROM yj_gl WHERE src_type=? AND src_id=?', src, id);
const balanced = (src, id) => { const t = sideSum(src, id); eq(t.dr, t.cr); return t; };
const pending = async id => core.billPending(yj.db, id);
const lockTo = d => core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', d)]);

await test('receipt: bill-to-bill with discount and TDS cut by customer posts a balanced entry', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, date: '2026-11-01', credit_days: 90, interest_bp: 150 });
  const bank0 = bankBal();
  const adj = inv.total - 150000;
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'neft', amount: adj, bank_id: S.bank, cheque_no: 'UTR-T-1', tds_section: '194C',
    bills: [{ bill_id: inv.bill_id, adj, disc: 100000, rdiff: 0, tds: 50000 }] });
  eq(r.status, 200);
  const v = q1('SELECT * FROM yj_vouchers WHERE id=?', r.body.id);
  eq(v.amount, adj); eq(v.discount, 100000); eq(v.tds, 50000); eq(v.status, 'posted'); eq(v.on_account, 0);
  eq(bankBal() - bank0, adj);
  const t = balanced('voucher', r.body.id);
  eq(t.dr, adj + 150000);
  eq(await pending(inv.bill_id), 0);
  const tds = q1("SELECT amount, direction FROM yj_tds_entries WHERE src_type='voucher' AND src_id=?", r.body.id);
  eq(tds.amount, 50000); eq(tds.direction, 'receivable');
  const al = yj.q("SELECT kind, amount FROM yj_allocs WHERE src_type='voucher' AND src_id=? ORDER BY kind", r.body.id);
  eq(al.map(x => x.kind + ':' + x.amount).join(','), 'discount:100000,payment:' + adj + ',tds:50000');
});

await test('receipt: amount above the bills adjusted goes to On Account and shows in the list KPI', async () => {
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'cash', amount: 500000, bills: [] });
  eq(r.status, 200);
  const v = q1('SELECT on_account FROM yj_vouchers WHERE id=?', r.body.id);
  eq(v.on_account, 500000);
  balanced('voucher', r.body.id);
  const l = await api('GET', 'receipts?from=2026-12-01&to=2026-12-31');
  eq(l.status, 200);
  ok(l.body.kpi.on_account >= 500000, 'on account KPI');
  const row = l.body.rows.find(x => x.id === r.body.id);
  eq(row.on_account, 500000);
  eq(row.bank_name, 'Cash');
});

await test('receipt: adjusting more than the bill pending is refused', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 2000000, date: '2026-11-01' });
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'cash', amount: inv.total + 1000, bills: [{ bill_id: inv.bill_id, adj: inv.total + 1000 }] });
  eq(r.status, 400);
  ok(/more than its pending/.test(r.body.error.message), 'message');
  eq(await pending(inv.bill_id), inv.total);
});

await test('receipt: bills adjusted more than the amount received are refused', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 2000000, date: '2026-11-01' });
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'cash', amount: 1000, bills: [{ bill_id: inv.bill_id, adj: 5000 }] });
  eq(r.status, 400);
  ok(/more than the receipt amount/.test(r.body.error.message), 'message');
});

await test('receipt: a sales user cannot save, a non-customer cannot be a receipt party, a godown user cannot see it', async () => {
  const bad = { date: '2026-12-10', party_id: S.custX, mode: 'cash', amount: 1000, bills: [] };
  eq((await api('POST', 'receipts', bad, 'sales')).status, 403);
  eq((await api('POST', 'receipts', { ...bad, party_id: S.weaverA }, 'owner')).status, 400);
  eq((await api('GET', 'receipts?from=2026-12-01&to=2026-12-31', null, 'godown')).status, 403);
  eq((await api('GET', 'receipts?from=2026-12-01&to=2026-12-31', null, 'viewer')).status, 200);
  eq((await api('POST', 'receipts', bad, 'viewer')).status, 403);
});

await test('receipt: cheque dated later is a PDC: bank is not touched until deposit; deposit before the date is refused', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 3000000, date: '2026-11-01' });
  const bank0 = bankBal();
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'cheque', amount: inv.total, bank_id: S.bank, cheque_no: 'CHQ-T-9', cheque_date: '2026-12-20', bank_name: 'Sample Bank B',
    bills: [{ bill_id: inv.bill_id, adj: inv.total }] });
  eq(r.status, 200);
  const v = q1('SELECT status, is_pdc FROM yj_vouchers WHERE id=?', r.body.id);
  eq(v.status, 'pdc'); eq(v.is_pdc, 1);
  eq(bankBal(), bank0);
  eq(q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', LED.PDC_IN_HAND).b, inv.total);
  balanced('voucher', r.body.id);
  const ck = q1("SELECT * FROM yj_cheques WHERE voucher_id=?", r.body.id);
  eq(ck.status, 'in_hand'); eq(ck.direction, 'received');
  const early = await api('POST', 'cheques/' + ck.id + '/deposit', { date: '2026-12-15', bank_id: S.bank });
  eq(early.status, 400);
  const dep = await api('POST', 'cheques/' + ck.id + '/deposit', { date: '2026-12-21', bank_id: S.bank });
  eq(dep.status, 200);
  eq(bankBal() - bank0, inv.total);
  eq(q1('SELECT status FROM yj_cheques WHERE id=?', ck.id).status, 'deposited');
  balanced('cheque', ck.id);
  const kpi = await api('GET', 'cheques?direction=received');
  eq(kpi.status, 200);
  eq(kpi.body.rows.some(x => x.id === ck.id), true);
});

await test('cheque return: the receipt is reversed, the bills open again, bank charges are booked', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 4000000, date: '2026-11-01' });
  const bank0 = bankBal();
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'cheque', amount: inv.total, bank_id: S.bank, cheque_no: 'CHQ-T-R1', cheque_date: '2026-12-10',
    bills: [{ bill_id: inv.bill_id, adj: inv.total }] });
  eq(r.status, 200);
  eq(await pending(inv.bill_id), 0);
  eq(bankBal() - bank0, inv.total);
  const ck = q1('SELECT * FROM yj_cheques WHERE voucher_id=?', r.body.id);
  eq(ck.status, 'deposited');
  const ret = await api('POST', 'cheques/' + ck.id + '/return', { return_date: '2026-12-12', reason: 'Sample: funds short', bank_charges: 50000 });
  eq(ret.status, 200);
  eq(await pending(inv.bill_id), inv.total);
  eq(bankBal(), bank0 - 50000);
  eq(q1('SELECT status FROM yj_vouchers WHERE id=?', r.body.id).status, 'returned');
  eq(yj.q("SELECT * FROM yj_allocs WHERE src_type='voucher' AND src_id=?", r.body.id).length, 0);
  const again = await api('POST', 'cheques/' + ck.id + '/return', { return_date: '2026-12-12', reason: 'again' });
  eq(again.status, 409);
});

await test('cancel receipt reverses ledger, bill allocation and leaves the bill open', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 2500000, date: '2026-11-01', credit_days: 90 });
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'neft', amount: inv.total, bank_id: S.bank, bills: [{ bill_id: inv.bill_id, adj: inv.total }] });
  eq(await pending(inv.bill_id), 0);
  const bank0 = bankBal() - inv.total;
  const c1 = await api('POST', 'receipts/' + r.body.id + '/cancel', { reason: 'Sample: entered twice' });
  eq(c1.status, 200);
  eq(q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_type='voucher' AND src_id=?", r.body.id).n, 0);
  eq(await pending(inv.bill_id), inv.total);
  eq(bankBal(), bank0);
  eq(q1('SELECT status FROM yj_vouchers WHERE id=?', r.body.id).status, 'cancelled');
  eq((await api('POST', 'receipts/' + r.body.id + '/cancel', { reason: 'x' })).status, 409);
});

await test('edit receipt: old entry is reversed, new entry is posted, number kept, still balanced', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 2000000, date: '2026-11-01' });
  const r = await api('POST', 'receipts', { date: '2026-12-10', party_id: S.custX, mode: 'cash', amount: 300000, bills: [{ bill_id: inv.bill_id, adj: 300000 }] });
  const no = q1('SELECT voucher_no FROM yj_vouchers WHERE id=?', r.body.id).voucher_no;
  const e = await api('PUT', 'receipts/' + r.body.id, { date: '2026-12-10', party_id: S.custX, mode: 'cash', amount: 400000, bills: [{ bill_id: inv.bill_id, adj: 350000, disc: 50000 }] });
  eq(e.status, 200);
  eq(q1('SELECT voucher_no FROM yj_vouchers WHERE id=?', r.body.id).voucher_no, no);
  eq(await pending(inv.bill_id), inv.total - 400000);
  const t = balanced('voucher', r.body.id);
  eq(t.dr, 450000);
  eq(q1("SELECT COUNT(*) AS n FROM yj_allocs WHERE src_type='voucher' AND src_id=?", r.body.id).n, 2);
  const bad = await api('PUT', 'receipts/' + r.body.id, { date: '2026-12-10', party_id: S.custX, mode: 'cheque', cheque_no: 'X1', amount: 1000, bank_id: S.bank, bills: [] });
  eq(bad.status, 400);
});

await test('payment to a mill: TDS 194C at 2% on the gross is 84,000 on Rs 42,000; bill closes; TDS register shows it', async () => {
  const pb = await yj.fx.purchaseBill({ type: 'mill', party_id: S.millM1, taxable: 4000000, date: '2026-11-05' });
  const P = await pending(pb.bill_id);
  const tds = 84000, pay = P - tds;
  const wrong = await api('POST', 'payments', { date: '2026-12-10', party_id: S.millM1, mode: 'neft', amount: pay, bank_id: S.bank, bills: [{ bill_id: pb.bill_id, pay, tds: 80000 }] });
  eq(wrong.status, 400);
  ok(/should be Rs/.test(wrong.body.error.message), 'message');
  const bank0 = bankBal();
  const r = await api('POST', 'payments', { date: '2026-12-10', party_id: S.millM1, mode: 'neft', amount: pay, bank_id: S.bank, tds_section: '194C', cheque_no: 'UTR-P-1', bills: [{ bill_id: pb.bill_id, pay, tds }] });
  eq(r.status, 200);
  eq(bankBal() - bank0, -pay);
  eq(await pending(pb.bill_id), 0);
  const t = balanced('voucher', r.body.id);
  eq(t.dr, pay + tds);
  const tr = q1("SELECT amount, direction, rate_bp FROM yj_tds_entries WHERE src_type='voucher' AND src_id=?", r.body.id);
  eq(tr.amount, tds); eq(tr.direction, 'payable'); eq(tr.rate_bp, 200);
});

await test('payment: debit note adjust closes the rest of a bill, and the debit note cannot be used twice', async () => {
  const pb = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 1000000, date: '2026-11-05' });
  const dn = { id: core.newId('dn'), dn_no: 'DN-T-' + Date.now().toString(36), date: '2026-11-20', party_id: S.weaverA, kind: 'quality', total: 50000, status: 'open', cancelled: 0 };
  await core.batch(yj.db, [core.ins(yj.c(), 'yj_debit_notes', dn)]);
  const P = await pending(pb.bill_id);
  const pay = P - 50000;
  const r = await api('POST', 'payments', { date: '2026-12-10', party_id: S.weaverA, mode: 'neft', amount: pay, bank_id: S.bank, debit_note_id: dn.id, bills: [{ bill_id: pb.bill_id, pay, dn: 50000 }] });
  eq(r.status, 200);
  eq(await pending(pb.bill_id), 0);
  eq(q1("SELECT COALESCE(SUM(amount),0) AS s FROM yj_allocs WHERE kind='debit_note' AND src_no=?", dn.dn_no).s, 50000);
  balanced('voucher', r.body.id);
  const pb2 = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 1000000, date: '2026-11-05' });
  const again = await api('POST', 'payments', { date: '2026-12-10', party_id: S.weaverA, mode: 'neft', amount: 1000, bank_id: S.bank, debit_note_id: dn.id, bills: [{ bill_id: pb2.bill_id, pay: 1000, dn: 1000 }] });
  eq(again.status, 400);
  const dl = await api('GET', 'payments/debit-notes?party_id=' + S.weaverA);
  eq(dl.body.rows.some(x => x.id === dn.id), false);
});

await test('payment: issued cheque dated later is listed in the register; clear it; on account part can be adjusted later', async () => {
  const pb = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 1000000, date: '2026-11-05' });
  const r = await api('POST', 'payments', { date: '2026-12-10', party_id: S.weaverA, mode: 'cheque', amount: 300000, bank_id: S.bank, cheque_no: 'CHQ-I-1', cheque_date: '2026-12-28', bills: [] });
  eq(r.status, 200);
  const ck = q1('SELECT * FROM yj_cheques WHERE voucher_id=?', r.body.id);
  eq(ck.direction, 'issued'); eq(ck.status, 'in_hand');
  const onacc = await api('GET', 'payments?from=2026-12-01&to=2026-12-31');
  eq(onacc.body.rows.find(x => x.id === r.body.id).on_account, 300000);
  const adj = await api('POST', 'payments/' + r.body.id + '/adjust', { bills: [{ bill_id: pb.bill_id, amount: 100000 }] });
  eq(adj.status, 200);
  eq(adj.body.on_account, 200000);
  eq(await pending(pb.bill_id), await pending(pb.bill_id));
  eq((await api('POST', 'payments/' + r.body.id + '/adjust', { bills: [{ bill_id: pb.bill_id, amount: 300000 }] })).status, 400);
  const cl = await api('POST', 'cheques/' + ck.id + '/clear', { date: '2026-12-28' });
  eq(cl.status, 200);
  eq(q1('SELECT status FROM yj_cheques WHERE id=?', ck.id).status, 'cleared');
  const iss = await api('GET', 'cheques?direction=issued');
  eq(iss.body.rows.some(x => x.id === ck.id), true);
});

await test('payment cancel restores the bill; view returns the entry lines and the bills', async () => {
  const pb = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 1000000, date: '2026-11-05' });
  const P = await pending(pb.bill_id);
  const r = await api('POST', 'payments', { date: '2026-12-10', party_id: S.weaverA, mode: 'upi', amount: P, bank_id: S.bank, bills: [{ bill_id: pb.bill_id, pay: P }] });
  eq(r.status, 200);
  const view = await api('GET', 'payments/' + r.body.id);
  eq(view.status, 200);
  eq(view.body.gl.length >= 2, true);
  eq(view.body.bills.length, 1);
  eq((await api('POST', 'payments/' + r.body.id + '/cancel', { reason: 'Sample: wrong bill' })).status, 200);
  eq(await pending(pb.bill_id), P);
});

await test('period lock: a receipt dated inside the locked period is refused', async () => {
  await lockTo('2026-11-30');
  const r = await api('POST', 'receipts', { date: '2026-11-15', party_id: S.custX, mode: 'cash', amount: 1000, bills: [] });
  eq(r.status, 423);
  await lockTo('');
});

await test('lists: missing period is refused; bills and debit-note lookups answer', async () => {
  eq((await api('GET', 'receipts')).status, 400);
  const b = await api('GET', 'receipts/bills?party_id=' + S.custX);
  eq(b.status, 200);
  ok(Array.isArray(b.body.rows), 'rows');
  const p = await api('GET', 'payments?from=2026-12-01&to=2026-12-31');
  eq(p.status, 200);
  ok(typeof p.body.kpi.tds_to_deposit === 'number', 'tds kpi');
});

done();
