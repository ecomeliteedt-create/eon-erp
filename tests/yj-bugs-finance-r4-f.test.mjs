// YJ finance round 4 regressions (part f): GST on an expense voucher (freight, transport, etc.) is input tax credit.
// It must be in the GST screen and the GSTR-3B input tax, and in the 180-day reversal list when unpaid.
// Made-up data only. Run: node tests/yj-bugs-finance-r4-f.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;

await test('YJF4-012 GSTR-3B and GST screen: GST paid on an expense voucher is input tax credit', async () => {
  // freight Rs 10,000.00 + 18% GST (Rs 1,800.00) on the transporter, on credit, dated in November
  const e = await api('POST', 'vouchers/expense', { date: '2026-11-12', expense_ledger_id: core.LED.FREIGHT, taxable: 1000000, gst_bp: 1800, party_id: S.transT, paid: 'credit', bill_no: 'FR-1' }, 'acc');
  eq(e.status, 200, 'expense voucher saved');
  const g = await api('GET', 'gst/gstr3b?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(g.status, 200, 'GST screen 3B opens');
  eq(g.body.itc.gst, 180000, 'ITC on the screen includes the Rs 1,800.00 expense GST');
  const r = await api('GET', 'reports/gstr3b?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  const itc = r.body.rows.find(x => x.table === '4');
  eq(itc.igst + itc.cgst + itc.sgst, 180000, 'table 4 in the report includes the expense GST too');
});

await test('YJF4-013 180-day reversal: GST on an unpaid expense bill is in the ITC to reverse', async () => {
  // expense bill Rs 10,000.00 + 18% GST, unpaid on 20-12-2026 (dated 05-01-2026: 349 days)
  await api('POST', 'vouchers/expense', { date: '2026-01-05', expense_ledger_id: core.LED.FREIGHT, taxable: 1000000, gst_bp: 1800, party_id: S.transT, paid: 'credit', bill_no: 'FR-2' }, 'acc');
  const r = await api('GET', 'reports/rev180?to=2026-12-20', undefined, 'owner');
  const row = r.body.rows.find(x => x.supplier === 'Sample Transport T' && x.itc > 0);
  ok(row, 'the expense bill is in the 180-day list');
  eq(row.itc, 180000, 'ITC to reverse is the Rs 1,800.00 GST on the expense bill');
  const sc = await api('GET', 'gst/reversal?asOn=2026-12-20', undefined, 'owner');
  ok(sc.body.rows.find(x => x.party_name === 'Sample Transport T' && x.itc > 0), 'the GST screen 180-day list has the expense bill too');
});

await test('YJF4-014 payment TDS threshold: the bill being paid is not counted twice in the year base (194C yearly limit)', async () => {
  // mill M1 (194C, yearly limit Rs 1,00,000): bills of Rs 25,000, 25,000, 25,000 and Rs 20,000 in the year
  for (const t of [2500000, 2500000, 2500000]) await yj.fx.purchaseBill({ type: 'mill', party_id: S.millM1, taxable: t, gst_bp: 0, date: '2026-11-05', credit_days: 30 });
  const last = await yj.fx.purchaseBill({ type: 'mill', party_id: S.millM1, taxable: 2000000, gst_bp: 0, date: '2026-11-06', credit_days: 30 });
  // the last bill is Rs 20,000.00: the year base before it is Rs 75,000.00, so Rs 20,000.00 is under the yearly limit: no TDS
  const p = await api('POST', 'payments', { date: '2026-12-10', party_id: S.millM1, mode: 'neft', bank_id: S.bank, amount: 1960000, tds_section: '194C', bills: [{ bill_id: last.bill_id, pay: 1960000, tds: 40000 }] }, 'acc');
  eq(p.status, 400, 'TDS refused: the yearly limit is not crossed (Rs 75,000 before this bill + Rs 20,000)');
});

done();
