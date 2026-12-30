// YJ tests: broker commission and sales / purchase returns (YJB bug hunt). Made-up data only. Run: node tests/yj-broker-hunt.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
yj.db.raw.exec("UPDATE yj_tax_rules SET threshold_year=0 WHERE id='TR_194H'");
const { api, S } = yj;
const c = yj.c();
let chN = 0;
// a second quality with its own GST rate (12%)
const Q12 = 'Q_gst12';
await core.batch(yj.db, [core.ins(c, 'yj_qualities', { id: Q12, name: 'Sample Silk 12', width: '44"', hsn: '5007', gst_bp: 1200, unit: 'MTR' })]);

// a sale challan of the given quality with rolls: [{ mtr, rate }]
async function challan(customer_id, lines, o = {}) {
  const n = ++chN, id = core.newId('sc'), challan_no = 'YJB-T' + String(n).padStart(4, '0'), date = o.date || TODAY;
  const quality_id = o.quality_id || S.q1;
  const rolls = await yj.fx.rolls({ count: lines.length, mtr: 10000, cost_rate: 4444, quality_id });
  const items = rolls.map((r, i) => ({ id: core.newId('sci'), challan_id: id, roll_id: r.id, quality_id, colour_id: S.colBlue, design_id: null, mtr: lines[i].mtr || 10000, rate: lines[i].rate, cost_rate: 4444 }));
  const mtr = items.reduce((a, x) => a + x.mtr, 0), amount = items.reduce((a, x) => a + calc.amt(x.mtr, x.rate), 0);
  await core.batch(yj.db, [core.ins(c, 'yj_sale_challans', { id, challan_no, date, customer_id, broker_id: o.broker_id === undefined ? S.brokerP : o.broker_id, roll_count: items.length, mtr, amount, status: 'unbilled' }),
    items.map(x => core.ins(c, 'yj_sale_challan_items', x)),
    rolls.map((r, i) => [core.upd(c, 'yj_rolls', r.id, { status: 'sold', sale_challan_id: id }), core.move(c, { date, item_type: 'roll', item_id: r.id, from: 'finish', to: 'sold', mtr: r.mtr, quality_id, party_id: customer_id, ref_type: 'sale_challan', ref_id: id, doc_type: 'sale_challan', doc_id: id, doc_no: challan_no })])]);
  return { id, challan_no, rolls, items };
}
const invoice = async (chs, o = {}) => {
  const body = { challan_ids: chs.map(x => x.id), date: TODAY, broker_id: S.brokerP, brokerage_bp: 100 };
  const r = await api('POST', 'invoices', body, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const credit = (inv, lines, kind = 'return') => api('POST', 'credit-notes', { invoice_id: inv.id, date: TODAY, kind, reason: 'Sample: returned', lines }, 'acc');
const q1 = (sql, ...a) => yj.q1(sql, ...a);

// YJB-01: rate-difference note on an invoice with two GST rates is taxed at the first line's rate only
await test('YJB-01 rate difference on a mixed-GST invoice: GST split over the lines, not the first line rate only', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }]);
  const b = await challan(S.custX, [{ rate: 8400 }], { quality_id: Q12 });
  const inv = await invoice([a, b]);
  const lines = yj.q('SELECT gst_bp, amount FROM yj_invoice_lines WHERE invoice_id=? ORDER BY rowid', inv.id);
  eq(lines.length, 2); eq(lines[0].gst_bp, 500); eq(lines[1].gst_bp, 1200);
  const r = await api('POST', 'credit-notes/preview', { invoice_id: inv.id, date: TODAY, kind: 'rate_diff', reason: 'Sample', lines: [{ amount: 100000 }] }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  // expected: 1000.00 split over the lines by value (half each): 5% on 500.00 and 12% on 500.00
  const expectTax = calc.gstSplit({ taxable: 50000, gstBp: 500, fromState: '24', toState: '24' }).cgst * 2 + calc.gstSplit({ taxable: 50000, gstBp: 1200, fromState: '24', toState: '24' }).cgst * 2;
  eq(r.body.cgst + r.body.sgst + r.body.igst, expectTax, 'tax of the mixed split');
});

const brokerBal = invId => { const b = q1("SELECT * FROM yj_bills WHERE doc_type='brokerage' AND doc_id=? AND cancelled=0", invId); return b ? b.amount - q1('SELECT COALESCE(SUM(amount),0) AS a FROM yj_allocs WHERE bill_id=?', b.id).a : 0; };
const credBal = ids => q1("SELECT COALESCE(SUM(cr),0)-COALESCE(SUM(dr),0) AS b FROM yj_gl WHERE ledger_id='L_CREDITORS' AND party_id=?", ids).b;

// YJB-02: a part return, cancelled, leaves the commission and its TDS where they were
await test('YJB-02 (regression) part return then cancel: commission, TDS and broker bill back to the start', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }, { rate: 8400 }]);
  const inv = await invoice([a]);
  const pend0 = brokerBal(inv.id), cr0 = credBal(S.brokerP);
  const pv = await credit(inv, [{ roll_id: a.rolls[0].id, grade: 'fresh', godown_id: 'GD_MAIN' }]);
  eq(pv.status, 200, JSON.stringify(pv.body));
  const p = await api('POST', 'credit-notes/preview', { invoice_id: inv.id, date: TODAY, kind: 'return', reason: 'Sample', lines: [{ roll_id: a.rolls[1].id, grade: 'fresh', godown_id: 'GD_MAIN' }] }, 'acc');
  eq(p.body.broker_commission_rev, 8400, 'preview commission');
  const cn = await api('POST', 'credit-notes/' + pv.body.id + '/cancel', { reason: 'Sample: test' }, 'acc');
  eq(cn.status, 200, JSON.stringify(cn.body));
  eq(brokerBal(inv.id), pend0, 'broker bill back');
  eq(credBal(S.brokerP), cr0, 'creditors back');
  eq(yj.q1("SELECT COALESCE(SUM(amount),0) AS a FROM yj_tds_entries WHERE src_type='credit_note' AND src_id=?", pv.body.id).a, 0, 'tds entry removed');
});

// YJB-03: the same roll sent twice at one moment (double send) makes one credit note only
await test('YJB-03 same roll returned twice at once: one credit note, one ledger posting', async () => {
  const a = await challan(S.custX, [{ rate: 8400 }]);
  const inv = await invoice([a]);
  const lines = [{ roll_id: a.rolls[0].id, grade: 'fresh', godown_id: 'GD_MAIN' }];
  const [r1, r2] = await Promise.all([credit(inv, lines), credit(inv, lines)]);
  eq([r1.status, r2.status].filter(s => s === 200).length, 1, 'only one save answers 200: ' + r1.status + ' / ' + r2.status);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_credit_notes WHERE invoice_id=? AND cancelled=0", inv.id).n, 1, 'one credit note row');
  const roll = yj.q1('SELECT status FROM yj_rolls WHERE id=?', a.rolls[0].id);
  eq(roll.status, 'free');
});

// YJB-04: returns in three parts with odd amounts give back exactly the commission and TDS, no paise left
await test('YJB-04 (regression) three odd part returns: commission and TDS given back in full, not a paise more', async () => {
  const a = await challan(S.custX, [{ rate: 3333, mtr: 10001 }, { rate: 6667, mtr: 9999 }, { rate: 4321, mtr: 10003 }]);
  const inv = await invoice([a]);
  const i = yj.q1('SELECT * FROM yj_invoices WHERE id=?', inv.id);
  const tdsAll = yj.q1("SELECT COALESCE(SUM(amount),0) AS a FROM yj_tds_entries WHERE src_type='invoice' AND src_id=? AND direction='payable'", inv.id).a;
  let rev = 0, tds = 0;
  for (const r of a.rolls) {
    const x = await credit(inv, [{ roll_id: r.id, grade: 'fresh', godown_id: 'GD_MAIN' }]);
    eq(x.status, 200, JSON.stringify(x.body));
    const row = yj.q1('SELECT * FROM yj_credit_note_broker WHERE cn_id=?', x.body.id);
    rev += row.brokerage_rev; tds += row.tds_rev;
  }
  eq(rev, i.brokerage, 'commission given back');
  eq(tds, tdsAll, 'TDS given back');
});

// YJB-05 / YJB-06: grey return (purchase return) of TPs
await test('YJB-05 grey return (regression): same TP twice at once, one note', async () => {
  const lot = await yj.fx.lot({ weaver_id: S.weaverA, tps: [5000, 5000] });
  const body = { date: TODAY, kind: 'grey_return', party_id: S.weaverA, lot_id: lot.id, rate: 3200, gst_bp: 500, lines: [{ tp_id: lot.tp_ids[0] }], eway_no: '' };
  const [r1, r2] = await Promise.all([api('POST', 'grey-returns', body, 'acc'), api('POST', 'grey-returns', body, 'acc')]);
  eq([r1.status, r2.status].filter(x => x === 200).length, 1, 'one save: ' + r1.status + '/' + r2.status + ' ' + JSON.stringify(r2.body));
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_debit_notes WHERE lot_id=? AND cancelled=0", lot.id).n, 1, 'one note');
});

// YJB-06 probe: cancel a grey return puts the TP back to grey stock and removes the ledger
await test('YJB-06 grey return (regression): cancel puts the TP back in grey and removes the ledger', async () => {
  const lot = await yj.fx.lot({ weaver_id: S.weaverA, tps: [5000, 5000] });
  const r = await api('POST', 'grey-returns', { date: TODAY, kind: 'grey_return', party_id: S.weaverA, lot_id: lot.id, rate: 3200, gst_bp: 500, lines: [{ tp_id: lot.tp_ids[0] }] }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(yj.q1('SELECT stage FROM yj_grey_tps WHERE id=?', lot.tp_ids[0]).stage, 'returned');
  const x = await api('POST', 'grey-returns/' + r.body.id + '/cancel', { reason: 'probe' }, 'acc');
  eq(x.status, 200, JSON.stringify(x.body));
  eq(yj.q1('SELECT stage FROM yj_grey_tps WHERE id=?', lot.tp_ids[0]).stage, 'grey');
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_gl WHERE src_type='debit_note' AND src_id=?", r.body.id).n, 0);
});

await done();
