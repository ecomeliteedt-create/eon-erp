// YJ masters round 4 bug fixes (dashboard). Made-up data only. Run: node tests/yj-bugs-masters-r4-dashboard.test.mjs
import { makeYj, TODAY, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const S = yj.S;
const from = TODAY.slice(0, 8) + '01';
const dash = (who = 'owner') => yj.api('GET', 'dashboard?from=' + from + '&to=' + TODAY, null, who);

// a posted invoice with one line (so a credit note can be made on it)
async function invoiceWithLine(taxable) {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable, gst_bp: 500, date: TODAY });
  yj.db.raw.prepare("INSERT INTO yj_invoice_lines (id, invoice_id, quality_id, description, hsn, mtr, rate, amount, gst_bp, cgst, sgst, igst, cost) VALUES (?, ?, ?, 'x', '5208', 1000, 1000, ?, 500, 0, 0, 0, 0)").run('IL' + inv.id, inv.id, S.q1, taxable);
  return inv;
}

await test('YJM4-001 the dashboard Sales figure is net of credit notes of the period (same as the GST screen)', async () => {
  const inv = await invoiceWithLine(1000000);
  const before = (await dash()).body.f.sales.v;
  const cn = await yj.api('POST', 'credit-notes', { invoice_id: inv.id, date: TODAY, kind: 'rate_diff', reason: 'Sample rate difference', lines: [{ amount: 200000 }] }, 'acc');
  eq(cn.status, 200, 'credit note saved: ' + JSON.stringify(cn.body));
  const after = (await dash()).body.f.sales.v;
  eq(after, before - 200000, 'sales card drops by the credit note taxable (before ' + before + ', after ' + after + ')');
});

await test('YJM4-002 a godown user gets no receivable / payable / PDC amounts in the cash-flow card', async () => {
  // a bill due today: it is inside the 30-day window of the cash-flow card
  await yj.fx.invoice({ customer_id: S.custZ, taxable: 500000, gst_bp: 0, date: TODAY, credit_days: 0 });
  const r = await dash('godown');
  eq(r.status, 200);
  const cf = r.body.f.cashflow;
  eq(cf.v, null, 'cash-flow total hidden');
  eq(cf.recDue30, undefined, 'receivable due amount not sent to a godown user');
  eq(cf.payDue30, undefined, 'payable due amount not sent to a godown user');
  eq(cf.pdcOut, undefined, 'PDC issued amount not sent to a godown user');
  eq(cf.pdcIn, undefined, 'PDC received amount not sent to a godown user');
});

done();
