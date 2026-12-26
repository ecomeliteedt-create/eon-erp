// YJ finance round 4 cross-checks (part b): one made-up scenario, then every money figure on each screen and export is
// compared with the same figure on another screen (receivables, debtors ledger, trial balance, balance sheet, P&L, PDC, exports).
// Made-up data only. Run: node tests/yj-bugs-finance-r4-b.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const q1 = (sql, ...a) => yj.q1(sql, ...a);
const rowOf = (rows, pred) => (rows || []).find(pred);
const sumOf = (rows, f) => (rows || []).reduce((t, r) => t + (Number(typeof f === 'function' ? f(r) : r[f]) || 0), 0);

// ---- scenario (all dates in 2026) ----
const invX = await yj.fx.invoice({ customer_id: S.custX, taxable: 1000000, gst_bp: 500, date: '2026-10-05', credit_days: 30, interest_bp: 150 });
const invZ = await yj.fx.invoice({ customer_id: S.custZ, taxable: 500000, gst_bp: 0, date: '2026-11-02', credit_days: 30 });
const bX = q1('SELECT * FROM yj_bills WHERE doc_id=?', invX.id), bZ = q1('SELECT * FROM yj_bills WHERE doc_id=?', invZ.id);
const rc1 = await api('POST', 'receipts', { date: '2026-11-10', party_id: S.custX, mode: 'neft', bank_id: S.bank, amount: 300000, bills: [{ bill_id: bX.id, adj: 300000 }] }, 'acc');
eq(rc1.status, 200, 'receipt against the customer X bill saved');
const pdc = await api('POST', 'receipts', { date: '2026-12-01', party_id: S.custZ, mode: 'cheque', bank_id: S.bank, cheque_no: '901', cheque_date: '2026-12-30', amount: 200000, bills: [{ bill_id: bZ.id, adj: 200000 }] }, 'acc');
eq(pdc.status, 200, 'PDC against customer Z bill saved');
const note = await api('POST', 'interest/notes', { party_id: S.custX, date: '2026-12-02', bill_ids: [bX.id], rate_bp: 150 }, 'acc');
eq(note.status, 200, 'interest note posted');
const asOn = '2026-12-20';

await test('YJF4-B01 receivables: outstanding list = owner dashboard = receivable ledger (Sundry Debtors) balance', async () => {
  const os = await api('GET', `outstanding?asOn=${asOn}`, undefined, 'owner');
  const dash = await api('GET', `reports/owner-db?to=${asOn}`, undefined, 'owner');
  const debtors = q1("SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id='L_DEBTORS' AND date<=?", asOn).b;
  const recv = rowOf(dash.body.rows, r => r.kpi === 'Receivable');
  eq(os.body.kpi.rec, recv.val, 'outstanding list receivable = owner dashboard receivable');
  eq(os.body.kpi.rec, debtors, 'outstanding receivable = debtors ledger balance (no interest or PDC left out)');
});

await test('YJF4-B02 receivable bill-wise report = outstanding list (interest note included)', async () => {
  const rep = await api('GET', `reports/recv-bill?to=${asOn}`, undefined, 'owner');
  const os = await api('GET', `outstanding?asOn=${asOn}`, undefined, 'owner');
  const repTotal = sumOf(rep.body.rows, 'balance');
  eq(repTotal, os.body.kpi.rec, 'bill-wise receivable total = outstanding total');
});

await test('YJF4-B03 trial balance adds to zero and balance sheet check is zero', async () => {
  const tb = await api('GET', `reports/trial?from=2026-04-01&to=${asOn}`, undefined, 'owner');
  eq(sumOf(tb.body.rows, 'close'), 0, 'sum of closing balances is zero');
  const bs = await api('GET', `reports/bsheet?to=${asOn}`, undefined, 'owner');
  eq(rowOf(bs.body.rows, r => r.side === 'Check').amount, 0, 'balance sheet check is zero');
});

await test('YJF4-B04 P&L net profit = income credits minus expense debits in the ledger', async () => {
  const pl = await api('GET', `reports/pnl?from=2026-04-01&to=${asOn}`, undefined, 'owner');
  const net = rowOf(pl.body.rows, r => r.section === 'Result').amount;
  const g = q1(`SELECT COALESCE(SUM(CASE WHEN gr.nature='income' THEN g.cr-g.dr ELSE 0 END),0) - COALESCE(SUM(CASE WHEN gr.nature='expense' THEN g.dr-g.cr ELSE 0 END),0) AS p
    FROM yj_gl g JOIN yj_ledgers l ON l.id=g.ledger_id JOIN yj_ledger_groups gr ON gr.id=l.group_id WHERE g.date>=? AND g.date<=?`, '2026-04-01', asOn);
  eq(net, g.p, 'profit in the P&L = profit from the ledger');
});

await test('YJF4-B05 PDC register and receipts list agree on the cheque in hand', async () => {
  const cq = await api('GET', 'cheques?direction=received', undefined, 'acc');
  const rl = await api('GET', `receipts?from=2026-04-01&to=${asOn}`, undefined, 'acc');
  eq(cq.body.kpi.in_hand, rl.body.kpi.pdc_in_hand, 'PDC in hand: register = receipts list');
  eq(cq.body.kpi.in_hand, 200000, 'the Rs 2,000.00 PDC is in hand');
});

await test('YJF4-B06 tally XML: every voucher balances (its AMOUNT values add to zero)', async () => {
  const t = await api('GET', 'reports/tally?from=2026-04-01&to=2026-12-31', undefined, 'owner');
  eq(t.status, 200, 'tally export opens');
  const vouchers = [...t.body.text.matchAll(/<VOUCHER [\s\S]*?<\/VOUCHER>/g)].map(m => m[0]);
  ok(vouchers.length >= 3, 'vouchers are exported');
  for (const v of vouchers) {
    const s = [...v.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].reduce((t2, m) => t2 + Math.round(Number(m[1]) * 100), 0);
    eq(s, 0, 'voucher ' + (v.match(/<VOUCHERNUMBER>([^<]*)/) || [])[1] + ' balances in the XML');
  }
});

await test('YJF4-B07 tally CSV: debit total = credit total', async () => {
  const t = await api('GET', 'reports/tally?format=csv&from=2026-04-01&to=2026-12-31', undefined, 'owner');
  eq(t.status, 200, 'tally csv opens');
  const lines = t.body.text.split('\r\n').slice(1).filter(Boolean);
  const cells = lines.map(l => l.split(',').map(x => x.replace(/^"|"$/g, '')));
  const dr = cells.reduce((s, c) => s + Math.round(Number(c[4]) * 100), 0), cr = cells.reduce((s, c) => s + Math.round(Number(c[5]) * 100), 0);
  eq(dr, cr, 'csv debit = credit');
});

done();
