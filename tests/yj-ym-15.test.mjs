// YM15: an opening bill imported in the Admin Panel can be changed or removed in Party Master without leaving a second ledger entry.
// Made-up data only. Run: node tests/yj-ym-15.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const pbal = id => yj.q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE party_id=?', id).b;
const lbal = id => yj.q1('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', id).b;
const tally = () => { const t = yj.q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl'); eq(t.dr, t.cr, 'ledger debit = credit'); };
const openBills = async id => (await api('GET', 'parties/' + id)).body;

const imp = await api('POST', 'admin/opening/bills', { date: '2026-04-01', rows: [
  { side: 'R', party_id: S.custX, doc_no: 'OB-1', doc_date: '2026-03-01', amount: 1000000, credit_days: 30 },
  { side: 'R', party_id: S.custX, doc_no: 'OB-2', doc_date: '2026-03-05', amount: 500000, credit_days: 30 },
  { side: 'P', party_id: S.weaverA, doc_no: 'WB-1', doc_date: '2026-03-10', amount: 700000, credit_days: 30 }] });
eq(imp.status, 200, JSON.stringify(imp.body));
const batch = imp.body.batch;

await test('start: the import posted Rs 15,000 on the customer, Rs 7,000 on the weaver, against Capital', async () => {
  eq(pbal(S.custX), 1500000); eq(pbal(S.weaverA), -700000); eq(lbal(core.LED.CAPITAL), -1500000 + 700000); tally();
});

await test('YM15 changing the amount of an imported opening bill in Party Master re-posts it once (no second entry)', async () => {
  const g = await openBills(S.custX), o1 = g.openings.find(o => o.bill_no === 'OB-1'), o2 = g.openings.find(o => o.bill_no === 'OB-2');
  const r = await api('PUT', 'parties/' + S.custX, { ...g.party, openings: [{ ...o1, amount: 1200000 }, o2] });
  eq(r.status, 200, JSON.stringify(r.body));
  eq(pbal(S.custX), 1700000, 'customer balance = the two bills (12,000 + 5,000), not doubled');
  eq(yj.q("SELECT DISTINCT entry_id FROM yj_gl WHERE src_type='opening' AND party_id=?", S.custX).length, 2, 'one entry per bill');
  eq(lbal(core.LED.CAPITAL), -1700000 + 700000, 'Capital follows (the bill stays against the account it was imported against)');
  eq(lbal(core.LED.SUSPENSE), 0, 'nothing moved to Suspense');
  eq(await core.billPending(yj.db, o1.id), 1200000); tally();
  const out = await core.outstanding(yj.db, { side: 'R', party_id: S.custX, asOn: '2026-12-26' });
  eq(out.reduce((s, b) => s + b.pending, 0), pbal(S.custX), 'bill-wise outstanding = ledger');
});

await test('YM15 changing the bill number and date keeps one entry; editing again finds it', async () => {
  let g = await openBills(S.custX); const o1 = g.openings.find(o => o.bill_no === 'OB-1'), o2 = g.openings.find(o => o.bill_no === 'OB-2');
  let r = await api('PUT', 'parties/' + S.custX, { ...g.party, openings: [{ ...o1, bill_no: 'OB-1A', date: '2026-03-02', due_date: '2026-04-01' }, o2] });
  eq(r.status, 200, JSON.stringify(r.body)); eq(pbal(S.custX), 1700000);
  g = await openBills(S.custX); const o1a = g.openings.find(o => o.bill_no === 'OB-1A'); ok(o1a, 'renamed');
  r = await api('PUT', 'parties/' + S.custX, { ...g.party, openings: [{ ...o1a, amount: 900000 }, g.openings.find(o => o.bill_no === 'OB-2')] });
  eq(r.status, 200, JSON.stringify(r.body)); eq(pbal(S.custX), 1400000);
  eq(yj.q("SELECT DISTINCT entry_id FROM yj_gl WHERE src_type='opening' AND party_id=?", S.custX).length, 2); tally();
});

await test('YM15 removing an imported opening bill in Party Master cancels the bill and takes its entry out', async () => {
  const g = await openBills(S.custX), o2 = g.openings.find(o => o.bill_no === 'OB-2');
  const r = await api('PUT', 'parties/' + S.custX, { ...g.party, openings: g.openings.filter(o => o.id !== o2.id) });
  eq(r.status, 200, JSON.stringify(r.body));
  eq(yj.q1('SELECT cancelled FROM yj_bills WHERE id=?', o2.id).cancelled, 1, 'the bill is cancelled');
  eq(pbal(S.custX), 900000, 'ledger = the one bill left'); eq((await openBills(S.custX)).openings.length, 1);
  eq(lbal(core.LED.CAPITAL), -900000 + 700000); tally();
});

await test('YM15 payable side: an imported weaver bill changed in Party Master', async () => {
  const g = await openBills(S.weaverA), w = g.openings[0];
  const r = await api('PUT', 'parties/' + S.weaverA, { ...g.party, openings: [{ ...w, amount: 650000 }] });
  eq(r.status, 200, JSON.stringify(r.body)); eq(pbal(S.weaverA), -650000); eq(lbal(core.LED.CAPITAL), -900000 + 650000); tally();
});

await test('the whole import can still be reversed afterwards: nothing of it is left in the ledger', async () => {
  const r = await api('DELETE', 'admin/opening/' + batch, {});
  eq(r.status, 200, JSON.stringify(r.body));
  eq(pbal(S.custX), 0); eq(pbal(S.weaverA), 0); eq(lbal(core.LED.CAPITAL), 0);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_bills WHERE doc_type='opening' AND cancelled=0").n, 0); tally();
});

await test('opening bills made in Party Master itself still work as before (own entry, Suspense)', async () => {
  const g = await openBills(S.custY);
  let r = await api('PUT', 'parties/' + S.custY, { ...g.party, openings: [{ bill_no: 'PM-1', date: '2026-03-01', amount: 300000, side: 'R' }] });
  eq(r.status, 200, JSON.stringify(r.body)); eq(pbal(S.custY), 300000); eq(lbal(core.LED.SUSPENSE), -300000);
  const g2 = await openBills(S.custY);
  r = await api('PUT', 'parties/' + S.custY, { ...g2.party, openings: [{ ...g2.openings[0], amount: 250000 }] });
  eq(r.status, 200, JSON.stringify(r.body)); eq(pbal(S.custY), 250000); eq(lbal(core.LED.SUSPENSE), -250000);
  const g3 = await openBills(S.custY);
  r = await api('PUT', 'parties/' + S.custY, { ...g3.party, openings: [] }); eq(r.status, 200, JSON.stringify(r.body)); eq(pbal(S.custY), 0); eq(lbal(core.LED.SUSPENSE), 0); tally();
});

done();
