// Yamuna Ji end to end through the real API, made-up data only: grey inward -> weaver bill -> mill -> RFD receive -> shortage debit note ->
// mill bill -> checking -> sale challan -> invoice -> part receipt -> outstanding, interest, ledger, GST, reports, dashboard, trial balance;
// then edits and cancellations must reverse everything they posted.
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const call = async (method, path, body, who) => { const r = await api(method, path, body, who); if (r.status !== 200) throw new Error(method + ' ' + path + ' -> ' + r.status + ' ' + JSON.stringify(r.body)); return r.body; };
const get = (path, who) => call('GET', path, undefined, who);
const day = n => calc.addDays(TODAY, -n);
const INV_DATE = day(120);                 // 90 credit days: exactly 30 days late today
const D_GREY = day(150), D_MILL = day(148), D_RC1 = day(140), D_RC2 = day(138), D_CHK = day(130);
const FROM = day(200);
const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
const stock = () => core.stockByStage(yj.db);
const gl = () => yj.q('SELECT * FROM yj_gl');
const balance = (ledger, party) => { const r = yj.q1(`SELECT COALESCE(SUM(dr),0) - COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ${party ? 'party_id' : 'ledger_id'}=?`, party || ledger); return r.b; };
function booksOk(label) {
  const bad = yj.q('SELECT entry_id, SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl GROUP BY entry_id HAVING SUM(dr)<>SUM(cr)');
  eq(bad.length, 0, label + ': every entry balances');
  const t = yj.q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl'); eq(t.dr, t.cr, label + ': ledger debit = credit');
}
async function trialBalance(label) {
  const r = await get(`reports/trial?from=${FROM}&to=${TODAY}`);
  const dr = sum(r.rows, 'dr'), cr = sum(r.rows, 'cr'); eq(sum(r.rows, 'close'), 0, label + ': closing balances net to zero');
  eq(dr, cr, label + ': trial balance debit = credit');
  return r;
}

let lot, weaverBill, challan, rc1, rc2, dn, millBill, rolls, saleChallan, invoice, receipt, pay;

await test('grey inward: 5000 mtr at Rs 32', async () => {
  const r = await call('POST', 'grey', { date: D_GREY, weaver_id: S.weaverA, challan_no: 'E2E-W1', quality_id: S.q1, rate: 3200, rack_id: S.rackA1, tps: Array.from({ length: 10 }, (_, i) => ({ tp_no: String(i + 1), mtr: 50000 })) });
  lot = yj.q1('SELECT * FROM yj_grey_lots WHERE id=?', r.id);
  eq(lot.total_mtr, 500000); eq((await stock()).grey, 500000);
  eq((await get('weaver-bills')).rows.filter(x => x.id === lot.id).length, 1, 'listed in pending weaver bills');
});

await test('weaver bill: Rs 1,60,000 + 5% GST', async () => {
  const r = await call('POST', 'weaver-bills', { weaver_id: S.weaverA, bill_no: 'E2E-WB1', bill_date: D_GREY, rate: 3200, gst_bp: 500, round_off: 0, tds_on: 0, lines: [{ lot_id: lot.id, mtr: 500000 }] });
  weaverBill = r; eq(r.taxable, 16000000); eq(r.total, 16800000); eq(r.net_payable, 16800000);
  eq(balance(null, S.weaverA), -16800000); booksOk('weaver bill');
});

await test('mill outward: the whole lot at Rs 8, allowed shortage 6%', async () => {
  const tp = yj.q('SELECT id FROM yj_grey_tps WHERE lot_id=?', lot.id).map(x => x.id);
  const r = await call('POST', 'mill-challans', { date: D_MILL, mill_id: S.millM1, process_id: S.procRfd, tp_ids: tp, rate: 800, rate_basis: 'grey', allowed_shortage_bp: 600, vehicle: 'GJ-00-SAMPLE', driver: 'Sample Driver', expected_date: day(130), eway_no: 'EWB-SAMPLE-1' });
  challan = yj.q1('SELECT * FROM yj_mill_challans WHERE id=?', r.id);
  eq(challan.sent_mtr, 500000); eq(challan.grey_value, 16000000); eq(challan.rate, 800);
  const s = await stock(); eq(s.grey, 0); eq(s.mill, 500000);
});

await test('RFD receive in two parts, 4500 mtr, close: shortage 10% everywhere, finish cost Rs 44.44', async () => {
  rc1 = await call('POST', 'rfd', { challan_id: challan.id, date: D_RC1, mode: 'part', mill_challan_no: 'M-1', rolls: Array.from({ length: 5 }, () => ({ mtr: 50000, colour_id: S.colBlue })) });
  rc2 = await call('POST', 'rfd', { challan_id: challan.id, date: D_RC2, mode: 'close', mill_challan_no: 'M-2', rolls: Array.from({ length: 4 }, () => ({ mtr: 50000, colour_id: S.colBlue })) });
  eq(rc2.total_mtr, 450000); eq(rc2.closed, 1); eq(rc2.short_mtr, 50000); eq(rc2.short_bp, 1000); eq(rc2.excess_mtr, 20000); eq(rc2.cost_rate, 4444);
  const s = await stock(); eq(s.mill, 0); eq(s.rfd, 450000); eq(s.shortage, 50000);
  const v = await get('mill-challans/' + challan.id), ms = (await core.millSummary(yj.db, { id: challan.id }))[0];
  eq(ms.short_bp, 1000); eq(ms.dn_amount, 640000);
  ok(JSON.stringify(v).includes('1000'), 'challan view carries the shortage');
  eq((await get('rfd/challan/' + challan.id)) && 1, 1);
});

await test('shortage debit note on the mill: Rs 6,400', async () => {
  dn = await call('POST', `rfd/challan/${challan.id}/debit-note`, { date: D_RC2, gst_bp: 0 });
  eq(dn.taxable, 640000); eq(dn.total, 640000); eq(dn.mtr, 20000);
  eq(balance(null, S.millM1), 640000); booksOk('debit note');
});

await test('mill bill: Rs 40,000 + 5% GST, 194C 2% = Rs 800', async () => {
  const r = await call('POST', 'mill-bills', { mill_id: S.millM1, bill_no: 'E2E-MB1', bill_date: D_RC2, basis: 'grey', gst_bp: 500, lines: [{ challan_id: challan.id }], dn_ids: [dn.id] });
  millBill = yj.q1('SELECT * FROM yj_purchase_bills WHERE id=?', r.id);
  eq(millBill.taxable, 4000000); eq(millBill.dn_amount, 640000); eq(millBill.net_payable, 3480000); eq(millBill.tds, 80000); eq(millBill.cgst + millBill.sgst + millBill.igst, 200000);
  booksOk('mill bill');
  // payable = 42,000 - 800 TDS - 6,400 debit note (adjusted on the bill or left open on the account: the account is the same)
  eq(balance(null, S.millM1), -(4200000 - 80000 - 640000), 'mill account');
  const out = await core.outstanding(yj.db, { side: 'P', party_id: S.millM1, asOn: TODAY });
  eq(sum(out, 'pending'), 4200000 - 80000 - 640000, 'mill payable bill-wise equals the ledger');
});

await test('checking: 9 rolls into finish stock at the finish cost', async () => {
  for (const [rc, n] of [[rc1, 5], [rc2, 4]]) {
    const rr = yj.q('SELECT * FROM yj_rolls WHERE receipt_id=? ORDER BY roll_no', rc.id); eq(rr.length, n);
    await call('POST', 'checking', { type: 'mill', receipt_id: rc.id, date: D_CHK, checker: 'Sample Checker', lines: rr.map(r => ({ roll_id: r.id, checked_mtr: 50000, grade: 'fresh' })) });
  }
  rolls = yj.q('SELECT * FROM yj_rolls ORDER BY roll_no');
  eq(rolls.filter(r => r.status === 'free').length, 9);
  const s = await stock(); eq(s.rfd, 0); eq(s.finish, 450000);
  // 1,60,000 + 40,000 - 6,400 debit note = 1,93,600 over 4500 mtr = 43.02 once the debit note is booked
  eq((await core.millCost(yj.db, challan.id)).rate, 4302);
  eq(rolls[0].cost_rate, 4302, 'rolls carry the cost after the debit note');
});

await test('sale challan: 2 rolls (1000 mtr)', async () => {
  const r = await call('POST', 'sale-challans', { date: INV_DATE, customer_id: S.custX, items: rolls.slice(0, 2).map(x => ({ roll_id: x.id, rate: 9600 })) });
  saleChallan = yj.q1('SELECT * FROM yj_sale_challans WHERE id=?', r.id);
  eq(saleChallan.mtr, 100000); eq(saleChallan.amount, 9600000);
  const s = await stock(); eq(s.finish, 350000); eq(s.sold, 100000);
  const again = await api('POST', 'sale-challans', { date: INV_DATE, customer_id: S.custX, items: [{ roll_id: rolls[0].id, rate: 9600 }] }); ok(again.status >= 400, 'a roll cannot be sold twice');
});

await test('sales invoice: taxable Rs 95,238.10 + GST = Rs 1,00,000, due in 90 days', async () => {
  const pv = await call('POST', 'invoices/preview', { challan_ids: [saleChallan.id], date: INV_DATE });
  const key = pv.lines[0].key;
  const r = await call('POST', 'invoices', { challan_ids: [saleChallan.id], date: INV_DATE, groups: [{ key, rate: 9600, discount: 76190 }] });
  invoice = yj.q1('SELECT * FROM yj_invoices WHERE id=?', r.id);
  eq(invoice.taxable, 9523810); eq(invoice.total, 10000000); eq(invoice.cgst + invoice.sgst, 476190); eq(invoice.due_date, day(30));
  eq(yj.q1('SELECT status FROM yj_sale_challans WHERE id=?', saleChallan.id).status, 'billed');
  eq(balance(null, S.custX), 10000000); booksOk('invoice');
});

await test('outstanding and interest before any receipt: 30 days late = Rs 1,500', async () => {
  const o = await get('outstanding?asOn=' + TODAY), b = o.rows.find(x => x.doc_no === invoice.invoice_no);
  ok(b, 'invoice in outstanding'); eq(b.pending, 10000000); eq(b.over_days, 30); eq(b.interest, 150000);
  const i = await get(`interest?asOn=${TODAY}&party_id=${S.custX}`);
  ok(JSON.stringify(i).includes('150000'), 'interest screen shows Rs 1,500: ' + JSON.stringify(i).slice(0, 400));
});

await test('part receipt Rs 40,000: outstanding 60,000, ledger agrees', async () => {
  const bill = yj.q1("SELECT id FROM yj_bills WHERE doc_type='invoice' AND doc_id=?", invoice.id);
  const r = await call('POST', 'receipts', { date: TODAY, party_id: S.custX, mode: 'neft', amount: 4000000, bank_id: S.bank, cheque_no: 'UTR-E2E-1', bills: [{ bill_id: bill.id, adj: 4000000 }] });
  receipt = yj.q1('SELECT * FROM yj_vouchers WHERE id=?', r.id);
  const o = await get('outstanding?asOn=' + TODAY), b = o.rows.find(x => x.doc_no === invoice.invoice_no);
  eq(b.settled, 4000000); eq(b.pending, 6000000); eq(b.interest, 150000, 'interest up to the day of part payment');
  eq(balance(null, S.custX), 6000000);
  const l = await get(`ledger?party_id=${S.custX}&from=${FROM}&to=${TODAY}`);
  eq(l.closing, 6000000); eq(l.dr, 10000000); eq(l.cr, 4000000); eq(l.on_account, 0);
  booksOk('receipt');
});

await test('payment to the weaver reduces payable and bank', async () => {
  const bill = yj.q1("SELECT id FROM yj_bills WHERE doc_type='weaver_bill' AND doc_id=?", weaverBill.id);
  ok(bill, 'weaver bill is an open item');
  pay = await call('POST', 'payments', { date: TODAY, party_id: S.weaverA, mode: 'neft', amount: 6800000, bank_id: S.bank, cheque_no: 'UTR-E2E-2', bills: [{ bill_id: bill.id, pay: 6800000 }] });
  eq(await core.billPending(yj.db, bill.id), 10000000, 'weaver bill pending');
  eq(balance(null, S.weaverA), -10000000); eq(balance(core.LED.BANK), 4000000 - 6800000); booksOk('payment');
});

await test('GST: GSTR-1, GSTR-3B and the summary agree with the books', async () => {
  const q = `?from=${FROM}&to=${TODAY}`;
  const g1 = await get('gst/gstr1' + q), g3 = await get('gst/gstr3b' + q), s = await get('gst/summary' + q);
  const outTax = -(balance(core.LED.CGST_OUT) + balance(core.LED.SGST_OUT) + balance(core.LED.IGST_OUT));
  const inTax = balance(core.LED.CGST_IN) + balance(core.LED.SGST_IN) + balance(core.LED.IGST_IN);
  eq(outTax, 476190); eq(inTax, 800000 + 200000);
  const t = JSON.stringify([g1, g3, s]);
  ok(t.includes('9523810'), 'taxable sale shown'); ok(t.includes('1000000'), 'input tax 10,000 shown: ' + JSON.stringify(g3).slice(0, 500));
});

await test('TDS: the mill bill Rs 800 appears', async () => {
  const d = await get(`tds/deducted?from=${FROM}&to=${TODAY}`), p = await get(`tds/payable?from=${FROM}&to=${TODAY}`);
  ok(JSON.stringify([d, p]).includes('80000'), 'TDS 800: ' + JSON.stringify(d).slice(0, 300));
  eq(-balance(core.LED.TDS_PAYABLE), 80000);
});

await test('every report opens with this data and the key ones agree', async () => {
  const list = await get('reports'), ids = list.groups.flatMap(g => g.reports.map(r => r.id));
  ok(ids.length > 20, 'reports listed: ' + ids.length);
  for (const id of ids) for (const extra of ['', '&compare=1']) { const r = await api('GET', `reports/${id}?from=${FROM}&to=${TODAY}${extra}`); if (r.status !== 200) throw new Error('report ' + id + extra + ' -> ' + r.status + ' ' + JSON.stringify(r.body)); }
  await trialBalance('after the flow');
  const bs = await get(`reports/bsheet?from=${FROM}&to=${TODAY}`);
  const side = name => sum(bs.rows.filter(r => r.side === name), 'amount');
  if (bs.rows.some(r => r.side)) eq(side('Assets'), side('Liabilities'), 'balance sheet tallies: ' + JSON.stringify(bs.rows).slice(0, 600));
  const sr = await get(`reports/sales-reg?from=${FROM}&to=${TODAY}`);
  eq(sr.rows.length, 1); ok(JSON.stringify(sr.rows).includes('10000000'), 'sales register total');
  for (const who of ['acc', 'godown', 'sales', 'viewer']) for (const id of ids) { const r = await api('GET', `reports/${id}?from=${FROM}&to=${TODAY}`, undefined, who); ok(r.status === 200 || r.status === 403, who + ' ' + id + ' -> ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 200)); }
  const x = await api('GET', `reports/tally?from=${FROM}&to=${TODAY}&format=xml`); eq(x.status, 200);
});

await test('dashboard figures agree', async () => {
  const d = await get(`dashboard?from=${FROM}&to=${TODAY}`), f = d.f;
  eq(f.sales.v, 9523810); eq(f.purchase.v, 16000000); eq(f.grey.v, 0); eq(f.mill.v, 0); eq(f.jobber.v, 0); eq(f.finish.v, 350000);
  eq(f.finish.val, calc.amt(350000, 4302));
  eq(f.receivable.v, 6000000); eq(f.payable.v, 10000000 + 4200000 - 80000 - 640000); eq(f.overdue.v, 6000000);
  eq(f.pendingBills.v, 0); eq(f.unbilled.v, 0); eq(f.cash.v, 4000000 - 6800000);
});

await test('every list screen answers with this data, for every role', async () => {
  const q = `from=${FROM}&to=${TODAY}`;
  const paths = ['boot', 'dashboard', 'company', 'parties', 'qualities/units', 'hsn', 'banks', 'terms', 'ledger-groups', 'ledgers', 'series', 'party-rates', 'grey', 'grey/' + lot.id, 'weaver-bills', 'weaver-bills/entered', 'grey-returns', 'mill-challans', 'mill-challans/pending', 'mill-challans/itc04',
    'rfd', 'rfd/open-challans', 'mill-bills', 'mill-bills/unbilled?mill_id=' + S.millM1, 'checking', 'checking/rolls', 'job/challans', 'job/receipts', 'job/bills', 'job/pending', 'rm', 'finish', 'finish/' + rolls[0].id, 'samples', 'stock-checks', 'sales-orders', 'sale-challans', 'invoices', 'invoices/' + invoice.id, 'invoices/unbilled-challans',
    'credit-notes', 'receipts', 'payments', 'vouchers', 'bank/imports', 'cheques', 'assets', 'outstanding', 'outstanding/statement?party_id=' + S.custX, 'interest', 'followups', 'gst/summary', 'gst/2b', 'gst/einvoice', 'gst/itc04', 'gst/reversal', 'tds/summary', 'tds/quarterly', 'tds/receivable', 'msme', 'reports', 'rules', 'admin/users', 'admin/audit', 'admin/lock', 'admin/years', 'admin/opening', 'admin/backup'];
  const bad = [];
  for (const who of ['owner', 'acc', 'godown', 'sales', 'viewer']) for (const p of paths) {
    const r = await api('GET', p + (p.includes('?') ? '&' : '?') + q, undefined, who);
    if (who === 'owner' ? r.status !== 200 : ![200, 403].includes(r.status)) bad.push(who + ' ' + p + ' -> ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 150));
  }
  eq(bad.join('\n'), '');
  eq((await api('GET', 'boot', undefined, 'outsider')).status, 403);
});

await test('cancel and edit reverse everything: receipt, invoice, challan', async () => {
  await call('POST', `receipts/${receipt.id}/cancel`, { reason: 'e2e' });
  eq(balance(null, S.custX), 10000000);
  let o = (await get('outstanding?asOn=' + TODAY)).rows.find(x => x.doc_no === invoice.invoice_no); eq(o.pending, 10000000); eq(o.interest, 150000);
  ok((await api('POST', `sale-challans/${saleChallan.id}/cancel`, { reason: 'e2e' })).status >= 400, 'a billed challan cannot be cancelled');
  await call('POST', `invoices/${invoice.id}/cancel`, { reason: 'e2e' });
  eq(balance(null, S.custX), 0); eq(balance(core.LED.SALES), 0); eq(balance(core.LED.CGST_OUT), 0);
  o = (await get('outstanding?asOn=' + TODAY)).rows.find(x => x.doc_no === invoice.invoice_no); eq(o, undefined);
  eq(yj.q1('SELECT status FROM yj_sale_challans WHERE id=?', saleChallan.id).status, 'unbilled');
  await call('POST', `sale-challans/${saleChallan.id}/cancel`, { reason: 'e2e' });
  const s = await stock(); eq(s.finish, 450000); eq(s.sold, 0);
  eq(yj.q("SELECT id FROM yj_rolls WHERE status<>'free'").length, 0, 'rolls free again');
  booksOk('after sales cancel'); await trialBalance('after sales cancel');
  const d = await get(`dashboard?from=${FROM}&to=${TODAY}`); eq(d.f.sales.v, 0); eq(d.f.receivable.v, 0); eq(d.f.finish.v, 450000);
});

await test('cancel back to the start: payment, checking, mill bill, debit note, receives, challan, weaver bill, lot', async () => {
  await call('POST', `payments/${pay.id}/cancel`, { reason: 'e2e' });
  eq(balance(null, S.weaverA), -16800000);
  for (const x of yj.q('SELECT id FROM yj_checkings WHERE cancelled=0 ORDER BY created_at DESC, rowid DESC')) await call('POST', `checking/${x.id}/cancel`, { reason: 'e2e' });
  let s = await stock(); eq(s.rfd, 450000); eq(s.finish, 0);
  const early = await api('POST', `rfd/challan/${challan.id}/reopen`, {}); ok(early.status >= 400, 'cannot reopen with a bill booked');
  await call('POST', `mill-bills/${millBill.id}/cancel`, { reason: 'e2e' });
  await call('POST', `rfd/debit-note/${dn.id}/cancel`, { reason: 'e2e' });
  await call('POST', `rfd/challan/${challan.id}/reopen`, {});
  eq(balance(null, S.millM1), 0); eq(balance(core.LED.TDS_PAYABLE), 0); eq(balance(core.LED.PROCESS), 0); eq(balance(core.LED.SHORTAGE_REC), 0);
  eq(yj.q('SELECT id FROM yj_tds_entries').length, 0);
  await call('POST', `rfd/${rc2.id}/cancel`, { reason: 'e2e' });
  await call('POST', `rfd/${rc1.id}/cancel`, { reason: 'e2e' });
  s = await stock(); eq(s.mill, 500000); eq(s.rfd, 0); eq(s.shortage, 0);
  await call('POST', `mill-challans/${challan.id}/cancel`, { reason: 'e2e' });
  s = await stock(); eq(s.grey, 500000); eq(s.mill, 0);
  await call('POST', `weaver-bills/${weaverBill.id}/cancel`, { reason: 'e2e' });
  await call('POST', `grey/${lot.id}/cancel`, { reason: 'e2e' });
  s = await stock(); eq(Object.values(s).reduce((a, b) => a + Math.abs(b), 0), 0, 'no stock anywhere: ' + JSON.stringify(s));
  eq(gl().length, 0, 'no ledger line left: ' + JSON.stringify(gl().slice(0, 4)));
  eq(sum(await core.outstanding(yj.db, { side: 'P', asOn: TODAY }), 'pending'), 0);
  eq(sum(await core.outstanding(yj.db, { side: 'R', asOn: TODAY }), 'pending'), 0);
  eq(yj.q('SELECT id FROM yj_cost_items').length, 0, 'no cost item left');
});

await test('a big books: more than 100 rolls and TPs still open on the dashboard and reports (D1 allows 100 values per query)', async () => {
  await yj.fx.rolls({ count: 130, mtr: 10000 });
  await yj.fx.lot({ tps: Array.from({ length: 130 }, () => 1000) });
  for (let i = 0; i < 110; i++) await yj.fx.purchaseBill({ taxable: 100000, date: day(10), bill_no: 'BIG-' + i });
  const q = `from=${FROM}&to=${TODAY}`;
  const paths = ['boot', 'dashboard', 'grey', 'grey/tps', 'finish', 'weaver-bills', 'weaver-bills/entered', 'gst/summary', 'gst/gstr3b', 'gst/reversal', 'gst/2b', 'msme', 'outstanding', 'payments', 'payments/bills?party_id=' + S.weaverA, `ledger?party_id=${S.weaverA}`, 'sale-challans/rolls', 'mill-challans/form', 'job/challans/free-rolls', 'checking/rolls'];
  const list = await get('reports'); paths.push(...list.groups.flatMap(g => g.reports.map(r => 'reports/' + r.id)), 'reports/tally?format=csv');
  const bad = [];
  for (const p of paths) { const r = await api('GET', p + (p.includes('?') ? '&' : '?') + q); if (r.status !== 200) bad.push(p + ' -> ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 150)); }
  eq(bad.join('\n'), '');
});

/* ---------------- the other flows, on a second set of books: job work, samples, returns, interest note, post-dated cheques, expenses, stock check ---------------- */
const b = await makeYj();
const B = async (method, path, body, who) => { const r = await b.api(method, path, body, who); if (r.status !== 200) throw new Error(method + ' ' + path + ' -> ' + r.status + ' ' + JSON.stringify(r.body)); return r.body; };
const G = p => B('GET', p);
const P = b.S, Q = (s, ...a) => b.q1(s, ...a);
const bal = party => Q('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS v FROM yj_gl WHERE party_id=?', party).v;
const led = id => Q('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS v FROM yj_gl WHERE ledger_id=?', id).v;
const stk = () => core.stockByStage(b.db);
const pend = async (side, party) => sum(await core.outstanding(b.db, { side, party_id: party, asOn: TODAY }), 'pending');
const roll = id => Q('SELECT * FROM yj_rolls WHERE id=?', id);
// every roll sits in exactly one stage, and the books balance, after each step
async function invariants(label) {
  eq(b.q('SELECT entry_id FROM yj_gl GROUP BY entry_id HAVING SUM(dr)<>SUM(cr)').length, 0, label + ': entries balance');
  const rows = b.q(`SELECT item_id, stage, SUM(m) AS m FROM (SELECT item_id, to_stage AS stage, mtr AS m FROM yj_stock_moves WHERE item_type='roll' UNION ALL SELECT item_id, from_stage, -mtr FROM yj_stock_moves WHERE item_type='roll' AND from_stage IS NOT NULL) GROUP BY item_id, stage HAVING SUM(m)<>0`);
  const want = { free: 'finish', booked: 'finish', job: 'jobber', sample: 'sample', sold: 'sold' };
  for (const r of b.q("SELECT * FROM yj_rolls WHERE status IN ('free','booked','job','sample','sold')")) {
    // metres short on a mill / job challan are written off against the challan (one move on close), so a roll that came back short keeps that residue on 'jobber'
    const at = rows.filter(x => x.item_id === r.id && !['shortage', 'adjust'].includes(x.stage) && !(x.stage === 'jobber' && r.status !== 'job'));
    eq(at.map(x => x.stage + ':' + x.m).join(','), want[r.status] + ':' + r.mtr, label + ': roll ' + r.roll_no + ' (' + r.status + ')');
  }
  eq((await stk()).jobber, sum(await core.jobSummary(b.db, { open: true }), 'balance_mtr'), label + ': metres at jobbers = open job challans');
  const tb = await G(`reports/trial?from=${FROM}&to=${TODAY}`); eq(sum(tb.rows, 'dr'), sum(tb.rows, 'cr'), label + ': trial balance');
  const bs = await G(`reports/bsheet?from=${FROM}&to=${TODAY}`);
  eq(sum(bs.rows.filter(r => r.side === 'Assets'), 'amount'), sum(bs.rows.filter(r => r.side === 'Liabilities'), 'amount'), label + ': balance sheet tallies ' + JSON.stringify(bs.rows));
}
const rl = await b.fx.rolls({ count: 6, mtr: 10000, date: day(100) });

await test('job work: out, part and close receive with shortage, jobber bill; cancel puts the rolls back', async () => {
  const ch = await B('POST', 'job/challans', { date: day(60), jobber_id: P.jobberJ1, process_id: P.procPrint, rate: 1200, allowed_shortage_bp: 300, roll_ids: [rl[0].id, rl[1].id] });
  eq((await stk()).jobber, 20000); await invariants('job out');
  const r1 = await B('POST', 'job/receipts', { challan_id: ch.id, date: day(50), mode: 'part', lines: [{ roll_id: rl[0].id, mtr: 9800 }] });
  const r2 = await B('POST', 'job/receipts', { challan_id: ch.id, date: day(45), mode: 'close', lines: [{ roll_id: rl[1].id, mtr: 9500 }] });
  eq(r2.short_mtr, 700); await invariants('job received');
  eq((await stk()).finish, 59300);
  const bill = await B('POST', 'job/bills', { jobber_id: P.jobberJ1, bill_no: 'E2E-JB1', bill_date: day(40), basis: 'grey', rate: 1200, gst_bp: 500, links: [{ challan_id: ch.id }] });
  await invariants('jobber bill');
  eq(-bal(P.jobberJ1), await pend('P', P.jobberJ1), 'jobber payable = ledger');
  await B('POST', `job/bills/${bill.id}/cancel`, { reason: 'e2e' }); eq(bal(P.jobberJ1), 0);
  await B('POST', `job/receipts/${r2.id}/cancel`, { reason: 'e2e' });
  await B('POST', `job/receipts/${r1.id}/cancel`, { reason: 'e2e' });
  await B('POST', `job/challans/${ch.id}/cancel`, { reason: 'e2e' });
  const s = await stk(); eq(s.jobber, 0); eq(s.finish, 60000); eq(s.shortage, 0); eq(roll(rl[0].id).mtr, 10000); eq(roll(rl[1].id).status, 'free');
  await invariants('job cancelled');
});

await test('sample: out, one comes back, one is sold from the sample', async () => {
  const sm = await B('POST', 'samples', { date: day(40), customer_id: P.custX, roll_ids: [rl[0].id, rl[1].id], expected_date: day(20) });
  eq((await stk()).sample, 20000); await invariants('sample out');
  await B('POST', `samples/${sm.id}/return`, { roll_ids: [rl[0].id], date: day(30) });
  const dc = await B('POST', 'sale-challans', { date: day(28), customer_id: P.custX, sample_id: sm.id, items: [{ roll_id: rl[1].id, rate: 9000 }] });
  let s = await stk(); eq(s.sample, 0); eq(s.sold, 10000); eq(s.finish, 50000); await invariants('sold from sample');
  await B('POST', `sale-challans/${dc.id}/cancel`, { reason: 'e2e' });
  s = await stk(); eq(s.sample, 10000, 'back with the customer as a sample'); eq(s.sold, 0); await invariants('challan from sample cancelled');
  await B('POST', `samples/${sm.id}/return`, { roll_ids: [rl[1].id], date: day(27) });
  eq((await stk()).finish, 60000); await invariants('sample all back');
});

let inv, bill;
await test('sale with broker, sale return (credit note), edit and cancel', async () => {
  const dc = await B('POST', 'sale-challans', { date: day(100), customer_id: P.custX, broker_id: P.brokerP, items: [{ roll_id: rl[2].id, rate: 9000 }, { roll_id: rl[3].id, rate: 9000 }] });
  inv = await B('POST', 'invoices', { challan_ids: [dc.id], date: day(100), broker_id: P.brokerP, brokerage_bp: 100 });
  bill = Q("SELECT * FROM yj_bills WHERE doc_type='invoice' AND doc_id=?", inv.id);
  eq(bill.amount, 1890000); await invariants('invoice with broker');
  eq(-bal(P.brokerP), await pend('P', P.brokerP), 'broker payable = ledger'); ok(-bal(P.brokerP) > 0, 'brokerage owed');
  const cn = await B('POST', 'credit-notes', { invoice_id: inv.id, date: day(10), kind: 'return', reason: 'Sample: shade', lines: [{ roll_id: rl[3].id, grade: 'second', godown_id: 'GD_MAIN' }] });
  let s = await stk(); eq(s.sold, 10000); eq(s.finish, 50000); eq(bal(P.custX), 945000); eq(await pend('R', P.custX), 945000); await invariants('credit note');
  ok((await b.api('POST', `invoices/${inv.id}/cancel`, { reason: 'e2e' })).status >= 400, 'an invoice with a credit note cannot be cancelled');
  await B('POST', `credit-notes/${cn.id}/cancel`, { reason: 'e2e' });
  s = await stk(); eq(s.sold, 20000); eq(bal(P.custX), 1890000); eq(await pend('R', P.custX), 1890000); eq(roll(rl[3].id).status, 'sold'); eq(roll(rl[3].id).grade, 'fresh'); await invariants('credit note cancelled');
});

await test('interest debit note on the overdue invoice, then cancelled', async () => {
  const n = await B('POST', 'interest/notes', { party_id: P.custX, date: TODAY, bill_ids: [bill.id] });
  const note = Q('SELECT * FROM yj_interest_notes WHERE id=?', n.id);
  eq(note.amount, calc.interest(1890000, 150, 10), '10 days late'); ok(Math.abs(note.gst - note.amount * 5 / 100) <= 1, 'GST at the rate of the invoice goods (5%, CGST + SGST each rounded): ' + note.gst); eq(note.total, note.amount + note.gst);
  eq(bal(P.custX), 1890000 + note.total); eq(await pend('R', P.custX), 1890000 + note.total); eq(-led(core.LED.INTEREST_INCOME), note.amount); await invariants('interest note');
  await B('POST', `interest/notes/${n.id}/cancel`, { reason: 'e2e' });
  eq(bal(P.custX), 1890000); eq(await pend('R', P.custX), 1890000); eq(led(core.LED.INTEREST_INCOME), 0); await invariants('interest note cancelled');
});

await test('post-dated cheque: register, deposit, clear; a second one bounces', async () => {
  const r = await B('POST', 'receipts', { date: day(5), party_id: P.custX, mode: 'cheque', amount: 890000, cheque_no: '000111', cheque_date: day(2), bank_id: P.bank, bills: [{ bill_id: bill.id, adj: 890000 }] });
  eq(await pend('R', P.custX), 1000000); eq(led(core.LED.PDC_IN_HAND), 890000); await invariants('pdc received');
  const extra = await B('POST', 'receipts', { date: day(5), party_id: P.custX, mode: 'cheque', amount: 5000, cheque_no: '000999', cheque_date: day(-9), bank_id: P.bank, bills: [] });
  const os = await G('outstanding/statement?party_id=' + P.custX + '&side=R');
  eq(os.totals.pending - os.totals.onacc, bal(P.custX), 'a post-dated cheque not set against a bill shows on account: statement = ledger');
  await B('POST', `receipts/${extra.id}/cancel`, { reason: 'e2e' });
  const ck = Q('SELECT * FROM yj_cheques WHERE voucher_id=?', r.id);
  await B('POST', `cheques/${ck.id}/deposit`, { date: day(2), bank_id: P.bank });
  await B('POST', `cheques/${ck.id}/clear`, { date: day(1) });
  eq(led(core.LED.PDC_IN_HAND), 0); eq(led(core.LED.BANK), 890000); await invariants('cheque cleared');
  const r2 = await B('POST', 'receipts', { date: day(5), party_id: P.custX, mode: 'cheque', amount: 1000000, cheque_no: '000222', cheque_date: day(2), bank_id: P.bank, bills: [{ bill_id: bill.id, adj: 1000000 }] });
  const ck2 = Q('SELECT * FROM yj_cheques WHERE voucher_id=?', r2.id);
  await B('POST', `cheques/${ck2.id}/deposit`, { date: day(2), bank_id: P.bank });
  await B('POST', `cheques/${ck2.id}/return`, { return_date: day(1), reason: 'Sample: funds short', bank_charges: 50000 });
  const owed = await pend('R', P.custX);
  ok(owed >= 1000000, 'the invoice amount is owed again: ' + owed); eq(bal(P.custX), owed, 'ledger = bill-wise after a bounce');
  await invariants('cheque bounced');
});

await test('expense, journal and contra vouchers: entered, edited, cancelled', async () => {
  const before = b.q('SELECT COUNT(*) AS n FROM yj_gl')[0].n;
  const x = await B('POST', 'vouchers/expense', { date: day(3), expense_ledger_id: core.LED.FREIGHT, taxable: 100000, gst_bp: 500, paid: 'paid', paid_ledger_id: core.LED.CASH, bill_no: 'FR-1' });
  const j = await B('POST', 'vouchers/journal', { date: day(3), lines: [{ ledger_id: core.LED.CASH, dr: 500000, cr: 0 }, { ledger_id: core.LED.CAPITAL, dr: 0, cr: 500000 }] });
  const t = await B('POST', 'vouchers/contra', { date: day(3), from_ledger_id: core.LED.CASH, to_ledger_id: core.LED.BANK, amount: 100000 });
  await invariants('vouchers');
  for (const v of [x, j, t]) await B('POST', `vouchers/${v.id}/cancel`, { reason: 'e2e' });
  eq(b.q('SELECT COUNT(*) AS n FROM yj_gl')[0].n, before); await invariants('vouchers cancelled');
});

await test('physical stock check: a missing roll is posted to stock and the books still agree', async () => {
  const chk = await B('POST', 'stock-checks', { godown_id: 'GD_MAIN', date: TODAY, checked_by: 'Sample Checker' });
  const inStock = b.q("SELECT * FROM yj_rolls WHERE status IN ('free','booked') ORDER BY roll_no");
  for (const r of inStock.slice(1)) await B('POST', `stock-checks/${chk.id}/scan`, { code: r.roll_no });
  await B('POST', `stock-checks/${chk.id}/finish`, {});
  const before = (await stk()).finish;
  await B('POST', `stock-checks/${chk.id}/post`, {});
  eq((await stk()).finish, before - inStock[0].mtr); await invariants('stock check posted');
});

await test('every report still opens on these books', async () => {
  const list = await G('reports'), bad = [];
  for (const id of list.groups.flatMap(g => g.reports.map(r => r.id))) { const r = await b.api('GET', `reports/${id}?from=${FROM}&to=${TODAY}`); if (r.status !== 200) bad.push(id + ' ' + JSON.stringify(r.body)); }
  eq(bad.join('\n'), '');
});

done();
