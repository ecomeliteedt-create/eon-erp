// One e-way bill belongs to one invoice: the same number cannot be saved on a second live invoice. Made-up data only.
// Run: node tests/yj-ym-eway.test.mjs
import { makeYj, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const challan = async () => { const rolls = await yj.fx.rolls({ count: 1, mtr: 10000 }); const r = await api('POST', 'sale-challans', { date: TODAY, customer_id: S.custX, items: [{ roll_id: rolls[0].id, rate: 10000 }] }); if (r.status !== 200) throw new Error(JSON.stringify(r.body)); return r.body.id; };
const invoice = async (x = {}) => api('POST', 'invoices', { challan_ids: [await challan()], date: TODAY, ...x });
const EW = '100000000001', EW2 = '100000000002', EW3 = '100000000003';
let A, B;

await test('a new invoice with an e-way number already on another invoice is refused (400, plain words); nothing is saved', async () => {
  const a = await invoice({ eway_no: EW }); eq(a.status, 200, JSON.stringify(a.body)); A = a.body;
  const n = yj.q1('SELECT COUNT(*) AS n FROM yj_invoices').n;
  const b = await invoice({ eway_no: EW });
  eq(b.status, 400, JSON.stringify(b.body)); ok(b.body.error.message.includes(A.invoice_no), b.body.error.message); ok(/e-way/i.test(b.body.error.message));
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_invoices').n, n, 'no second invoice');
});

await test('typing the number of another invoice on the e-way screen is refused; the invoice keeps its own number', async () => {
  const b = await invoice(); eq(b.status, 200, JSON.stringify(b.body)); B = b.body;
  const r = await api('POST', `invoices/${B.id}/eway`, { eway_no: EW, eway_date: TODAY });
  eq(r.status, 400, JSON.stringify(r.body)); ok(r.body.error.message.includes(A.invoice_no));
  eq(yj.q1('SELECT eway_no FROM yj_invoices WHERE id=?', B.id).eway_no, null);
  eq((await api('POST', `invoices/${A.id}/eway`, { eway_no: EW, eway_date: TODAY })).status, 200, 'the same invoice may save its own number again');
  eq((await api('POST', `invoices/${B.id}/eway`, { eway_no: EW2, eway_date: TODAY })).status, 200, 'a new number is fine');
});

await test('two saves at once with one number: only one invoice gets it', async () => {
  const c1 = await invoice(), c2 = await invoice(); eq([c1.status, c2.status], [200, 200]);
  const rs = await Promise.all([c1, c2].map(x => api('POST', `invoices/${x.body.id}/eway`, { eway_no: EW3, eway_date: TODAY })));
  eq(rs.map(r => r.status).sort(), [200, 400], JSON.stringify(rs.map(r => r.body)));
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_invoices WHERE eway_no=? AND status<>'cancelled'", EW3).n, 1);
  const [n1, n2] = await Promise.all([1, 2].map(async () => api('POST', 'invoices', { challan_ids: [await challan()], date: TODAY, eway_no: '100000000004' })));
  eq([n1.status, n2.status].sort(), [200, 400], JSON.stringify([n1.body, n2.body]));
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_invoices WHERE eway_no='100000000004'").n, 1);
});

await test('a cancelled invoice does not block its e-way number', async () => {
  const r = await api('POST', `invoices/${B.id}/cancel`, { reason: 'Sample: wrong party' });
  eq(r.status, 200, JSON.stringify(r.body));
  const d = await invoice({ eway_no: EW2 }); eq(d.status, 200, JSON.stringify(d.body));
});

done();
