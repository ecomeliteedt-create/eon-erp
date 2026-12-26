// YM13: TDS for a party without PAN is at the higher no-PAN rate (Sec 206AA: 20%, 5% for 194Q); the year base is per section.
// 194H brokerage: yearly limit Rs 20,000. YM14: a TDS challan posts Dr TDS Payable, Cr Bank; cancelling reverses it.
// Made-up data only. Run: node tests/yj-ym-13-14.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
const D = '2026-11-10';
const mk = async (id, name, role, x = {}) => { await core.batch(yj.db, [core.ins(c, 'yj_parties', { id, name, [core.ROLE_COL[role]]: 1, city: 'Sample City', state_code: '24', state: 'Gujarat', ...x })]); return id; };
const millNoPan = await mk('P_millNP', 'Sample Mill No Pan', 'mill', { tds_section: '194C', tds_kind: 'other' });
const weaverNoPan = await mk('P_weavNP', 'Sample Weaver No Pan', 'weaver');
const brokerNoPan = await mk('P_brkNP', 'Sample Broker No Pan', 'broker', { tds_section: '194H' });
const brokerQ = await mk('P_brkQ', 'Sample Broker Q', 'broker', { pan: 'AAAPA0011A', tds_section: '194H' });
const tf = (o, who) => core.tdsFor(yj.c(who), { date: D, ...o });
const bal = id => yj.q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', id).b;

await test('YM13 no PAN: 194C is deducted at 20%, with PAN at the section rate', async () => {
  const withPan = await tf({ party_id: S.millM1, section: '194C', base: 5000000 });
  eq([withPan.applies, withPan.bp, withPan.amount], [true, 200, 100000]);
  const np = await tf({ party_id: millNoPan, section: '194C', base: 5000000 });
  eq([np.applies, np.bp, np.amount, np.no_pan], [true, 2000, 1000000, true], JSON.stringify(np));
  // below the limits nothing is deducted, PAN or not (206AA only raises the rate where TDS is due)
  const small = await tf({ party_id: millNoPan, section: '194C', base: 1000000 }); eq([small.applies, small.amount], [false, 0]);
});

await test('YM13 no PAN through the API: an expense voucher with 194C deducts 20% and the TDS entry carries that rate', async () => {
  const exp = yj.q1("SELECT id FROM yj_ledgers WHERE id=?", core.LED.FREIGHT);
  const r = await api('POST', 'vouchers/expense', { date: D, expense_ledger_id: exp.id, party_id: millNoPan, taxable: 4000000, gst_bp: 0, paid: 'credit', tds_section: '194C', bill_no: 'EXP-NP-1' });
  eq(r.status, 200, JSON.stringify(r.body));
  const e = yj.q1("SELECT * FROM yj_tds_entries WHERE party_id=? AND src_id=?", millNoPan, r.body.id);
  eq([e.rate_bp, e.amount, e.base], [2000, 800000, 4000000]);
  eq(yj.q1('SELECT tds FROM yj_vouchers WHERE id=?', r.body.id).tds, 800000);
});

await test('YM13 no PAN on 194Q (purchase of goods): 5% on the amount over the yearly limit, not 20%', async () => {
  await yj.fx.purchaseBill({ type: 'grey', party_id: weaverNoPan, taxable: 500000000, date: '2026-10-01' });   // Rs 50,00,000: the limit is used up
  const t = await tf({ party_id: weaverNoPan, section: '194Q', base: 10000000 });
  eq([t.applies, t.bp, t.amount, t.no_pan], [true, 500, 500000, true], JSON.stringify(t));
});

await test('YM13 the no-PAN rates are settings (20% and 5% by default); a section rate above them wins', async () => {
  const s = await core.getSettings(yj.db); eq([s.tds_no_pan_bp, s.tds_no_pan_194q_bp], [2000, 500]);
  eq((await api('PUT', 'rules/settings', { tds_no_pan_bp: 2500 })).status, 200);
  eq((await tf({ party_id: millNoPan, section: '194C', base: 5000000 })).bp, 2500);
  eq((await api('PUT', 'rules/settings', { tds_no_pan_bp: 2000 })).status, 200);
  await core.batch(yj.db, [core.ins(c, 'yj_tax_rules', { id: 'TR_T30', kind: 'tds', code: '194X', name: 'Sample high rate', rate_ind_bp: 3000, rate_other_bp: 3000, threshold_single: 0, threshold_year: 0, from_date: '2026-04-01', active: 1 })]);
  eq((await tf({ party_id: millNoPan, section: '194X', base: 100000 })).bp, 3000, 'higher of the section rate and 20%');
});

await test('YM13 the year base is per section, up to the bill date: goods purchases do not trigger 194C, later bills are not counted', async () => {
  const p = await mk('P_mix', 'Sample Mixed Party', 'mill', { pan: 'AAACA0012A', tds_section: '194C', tds_kind: 'other', is_weaver: 1 });
  await yj.fx.purchaseBill({ type: 'grey', party_id: p, taxable: 9000000, date: '2026-10-05' });          // goods Rs 90,000 (194Q side)
  await yj.fx.purchaseBill({ type: 'mill', party_id: p, taxable: 2000000, date: '2026-10-06' });          // job work Rs 20,000
  await yj.fx.purchaseBill({ type: 'mill', party_id: p, taxable: 2500000, date: '2026-12-20' });          // later than the bill being checked
  const t = await tf({ party_id: p, section: '194C', base: 2000000 });   // Rs 20,000 more job work: year 40,000, under Rs 1,00,000
  eq(t.year_before, 2000000, 'only the earlier job-work bill is in the 194C year base: ' + t.year_before);
  eq(t.applies, false, 'yearly limit Rs 1,00,000 is not crossed by job work');
  eq((await tf({ party_id: p, section: '194Q', base: 100000 })).year_before, 9000000, '194Q base = goods only');
  // an expense voucher of the same section counts in the base
  const r = await api('POST', 'vouchers/expense', { date: '2026-10-20', expense_ledger_id: core.LED.FREIGHT, party_id: p, taxable: 2600000, paid: 'credit', tds_section: '194C', bill_no: 'EXP-MIX-1' });
  eq(r.status, 200, JSON.stringify(r.body));
  eq((await tf({ party_id: p, section: '194C', base: 100000 })).year_before, 4600000, 'job-work bill + expense voucher');
});

// ---- 194H brokerage: yearly limit Rs 20,000, rate 2% ----
async function brokerInvoice(broker_id, taxable, date) {
  const rolls = await yj.fx.rolls({ count: 1, mtr: 100000 });
  const ch = await api('POST', 'sale-challans', { date, customer_id: S.custY, broker_id, items: [{ roll_id: rolls[0].id, rate: taxable / 1000 }] });
  if (ch.status !== 200) throw new Error(JSON.stringify(ch.body));
  const r = await api('POST', 'invoices', { challan_ids: [ch.body.id], date, broker_id, brokerage_bp: 100 });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  return yj.q1('SELECT * FROM yj_invoices WHERE id=?', r.body.id);
}
await test('194H default: 2% with a yearly limit of Rs 20,000 (commission up to the limit has no TDS)', async () => {
  const rule = yj.q1("SELECT * FROM yj_tax_rules WHERE kind='tds' AND code='194H' AND active=1 ORDER BY from_date DESC LIMIT 1");
  eq([rule.rate_ind_bp, rule.rate_other_bp, rule.threshold_year], [200, 200, 2000000]);
  const i1 = await brokerInvoice(brokerQ, 150000000, '2026-11-01');     // commission Rs 15,000
  eq(i1.brokerage, 1500000);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_tds_entries WHERE src_id=?", i1.id).n, 0, 'under Rs 20,000 in the year: no TDS');
  const i2 = await brokerInvoice(brokerQ, 60000000, '2026-11-05');      // + Rs 6,000 = Rs 21,000: over the limit
  const e = yj.q1("SELECT * FROM yj_tds_entries WHERE src_id=?", i2.id);
  ok(e, 'TDS deducted once the year crosses Rs 20,000'); eq([e.section, e.rate_bp, e.base, e.amount], ['194H', 200, 600000, 12000]);
  const gl = yj.q("SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_type='invoice' AND src_id=?", i2.id)[0]; eq(gl.dr, gl.cr);
});
await test('194H without PAN: 20% once the limit is crossed', async () => {
  const i = await brokerInvoice(brokerNoPan, 250000000, '2026-11-06');   // commission Rs 25,000
  const e = yj.q1("SELECT * FROM yj_tds_entries WHERE src_id=?", i.id);
  eq([e.rate_bp, e.amount], [2000, 500000]);
});
await test('194H on a database that still has the old default (no limit): the new default row is added once, dated 26-12-2026, old row untouched', async () => {
  const y2 = await makeYj();
  y2.db.raw.exec("UPDATE yj_tax_rules SET threshold_year=0 WHERE id='TR_194H'");   // as the live database was seeded
  await core.ensureSeed({ prepare: sql => y2.db.prepare(sql), batch: l => y2.db.batch(l) });
  await core.ensureSeed({ prepare: sql => y2.db.prepare(sql), batch: l => y2.db.batch(l) });
  const rows = y2.q("SELECT id, threshold_year, from_date, rate_other_bp FROM yj_tax_rules WHERE code='194H' ORDER BY from_date");
  eq(rows.map(r => [r.id, r.threshold_year, r.from_date, r.rate_other_bp]), [['TR_194H', 0, '2026-04-01', 200], ['TR_194H_20K', 2000000, '2026-12-26', 200]]);
  const cc = y2.c();
  eq((await core.tdsFor(cc, { party_id: y2.S.brokerP, section: '194H', base: 100000, date: '2026-12-01' })).applies, true, 'before the new row: old rule (no limit)');
  eq((await core.tdsFor(cc, { party_id: y2.S.brokerP, section: '194H', base: 100000, date: '2026-12-27' })).applies, false, 'from the new row: under Rs 20,000 no TDS');
  // an owner who has set an own 194H row keeps it: nothing is added
  const y3 = await makeYj();
  y3.db.raw.exec("UPDATE yj_tax_rules SET threshold_year=0 WHERE id='TR_194H'; INSERT INTO yj_tax_rules (id, kind, code, rate_ind_bp, rate_other_bp, threshold_single, threshold_year, from_date, active) VALUES ('TR_OWN','tds','194H',500,500,0,0,'2026-06-01',1)");
  await core.ensureSeed({ prepare: sql => y3.db.prepare(sql), batch: l => y3.db.batch(l) });
  eq(y3.q("SELECT id FROM yj_tax_rules WHERE code='194H' ORDER BY id").map(r => r.id), ['TR_194H', 'TR_OWN']);
});

// ---- YM14 ----
let challanId;
await test('YM14 a TDS challan posts Dr TDS Payable, Cr Bank and brings the payable down', async () => {
  const due = yj.q1("SELECT COALESCE(SUM(amount),0) AS v FROM yj_tds_entries WHERE direction='payable' AND section='194C' AND substr(date,1,7)='2026-11'").v;
  eq(due, 800000);
  const tp0 = bal(core.LED.TDS_PAYABLE), bk0 = bal(core.LED.BANK);
  const noBank = await api('POST', 'tds/challans', { month: '2026-11', section: '194C', amount: due, date: '2026-12-07', challan_no: 'CH-0001', bsr_code: '0000001' });
  eq(noBank.status, 400, 'the bank the money left from is needed'); ok(/bank/i.test(noBank.body.error.message));
  const r = await api('POST', 'tds/challans', { month: '2026-11', section: '194C', amount: due, date: '2026-12-07', challan_no: 'CH-0001', bsr_code: '0000001', bank_ledger_id: core.LED.BANK });
  eq(r.status, 200, JSON.stringify(r.body)); challanId = r.body.id;
  const gl = yj.q("SELECT * FROM yj_gl WHERE src_type='tds_challan' AND src_id=?", challanId);
  eq(gl.length, 2); eq(gl.find(l => l.ledger_id === core.LED.TDS_PAYABLE).dr, due); eq(gl.find(l => l.ledger_id === core.LED.BANK).cr, due); eq(gl[0].date, '2026-12-07');
  eq(bal(core.LED.TDS_PAYABLE) - tp0, due, 'TDS Payable comes down'); eq(bal(core.LED.BANK) - bk0, -due, 'Bank goes down');
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_tds_entries WHERE tds_challan_id=?", challanId).n, 1, 'the entries of the month are marked paid');
  const pay = (await api('GET', 'tds/payable?fy=2627')).body; eq(pay.rows.find(x => x.month === '2026-11' && x.section === '194C').balance, 0);
  const tb = (await api('GET', 'reports/trial?from=2026-04-01&to=2026-12-31')).body; eq(tb.rows.reduce((s, x) => s + x.close, 0), 0, 'trial balance still balances');
});

await test('YM14 a challan in a locked period, or from an account that is not cash or bank, is refused', async () => {
  const bad = await api('POST', 'tds/challans', { month: '2026-11', section: '194H', amount: 1000, date: '2026-12-07', bank_ledger_id: core.LED.SALES });
  eq(bad.status, 400, JSON.stringify(bad.body));
  eq((await api('POST', 'tds/challans', { month: '2026-11', section: '194H', amount: 1000, date: '2026-12-07', bank_ledger_id: core.LED.BANK }, 'viewer')).status, 403);
});

await test('YM14 cancelling the challan reverses the entry and the month is due again; cancelling twice is refused', async () => {
  const tp0 = bal(core.LED.TDS_PAYABLE), bk0 = bal(core.LED.BANK);
  eq((await api('POST', `tds/challans/${challanId}/cancel`, { reason: 'Sample: wrong month' }, 'acc')).status, 200);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_type='tds_challan' AND src_id=?", challanId).n, 0);
  eq(bal(core.LED.TDS_PAYABLE) - tp0, -800000); eq(bal(core.LED.BANK) - bk0, 800000);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_tds_entries WHERE tds_challan_id=?", challanId).n, 0, 'entries are due again');
  ok(yj.q1('SELECT id FROM yj_tds_challans WHERE id=?', challanId), 'the challan row is kept');
  const pay = (await api('GET', 'tds/payable?fy=2627')).body;
  eq(pay.rows.find(x => x.month === '2026-11' && x.section === '194C').balance, 800000); eq(pay.challans.filter(x => !x.cancelled).length, 0);
  eq((await api('GET', 'tds/summary?fy=2627&from=2026-04-01&to=2026-12-31')).body.deposited, 0);
  const rep = (await api('GET', 'reports/tds-pay?from=2026-04-01&to=2026-12-31')).body; eq(rep.rows.find(x => x.month === '2026-11' && x.section === '194C').paid, 0);
  eq((await api('POST', `tds/challans/${challanId}/cancel`, { reason: 'again' })).status, 409);
  const [a, b] = await Promise.all([1, 2].map(() => api('POST', 'tds/challans', { month: '2026-11', section: '194C', amount: 800000, date: '2026-12-08', challan_no: 'CH-0002', bank_ledger_id: core.LED.BANK })));
  eq(a.status, 200); // two challans for one month are allowed (part payments); each posts its own entry
  eq(b.status, 200);
});

done();
