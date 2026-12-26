// YJ round-3 bug regression tests (sales server): orders, challans, invoices, credit notes.
// Made-up data only. Run: node tests/yj-bugs-sales-r3-a.test.mjs
import { makeYj, core, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
const msgOf = r => (r.body && r.body.error && r.body.error.message) || JSON.stringify(r.body);
const setRow = (tbl, id, set) => core.batch(yj.db, [core.upd(c, tbl, id, set)]);
const freshRoll = async (mtr = 10000) => (await yj.fx.rolls({ count: 1, mtr, cost_rate: 4444 }))[0];
async function challanFor(customer_id, rate = 8400, extra = {}) {
  const r = await freshRoll();
  const res = await api('POST', 'sale-challans', { customer_id, date: TODAY, items: [{ roll_id: r.id, rate }], ...extra }, 'acc');
  eq(res.status, 200, 'challan for the test: ' + JSON.stringify(res.body));
  return { id: res.body.id, roll: r.id };
}
const orderBody = (over = {}) => ({ customer_id: S.custX, date: TODAY, lines: [{ quality_id: S.q1, qty_mtr: 10000, rate: 100 }], ...over });

// ---- YJS3-001 / 002: an order line with a colour or design id that is not in the masters is refused ----
await test('YJS3-001 an order line with an unknown colour is refused', async () => {
  const r = await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q1, colour_id: 'NOPE_R3_COL', qty_mtr: 10000, rate: 100 }] }), 'acc');
  eq(r.status, 400, 'an unknown colour must not be saved: ' + JSON.stringify(r.body));
});
await test('YJS3-002 an order line with an unknown design is refused', async () => {
  const r = await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q1, design_id: 'NOPE_R3_DES', qty_mtr: 10000, rate: 100 }] }), 'acc');
  eq(r.status, 400, 'an unknown design must not be saved: ' + JSON.stringify(r.body));
});

// ---- YJS3-003 / 004 / 005: a switched-off quality, colour or design is refused on a NEW order line ----
await test('YJS3-003 a new order line on a switched-off quality is refused', async () => {
  await setRow('yj_qualities', S.q2, { active: 0 });
  const r = await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q2, qty_mtr: 10000, rate: 100 }] }), 'acc');
  await setRow('yj_qualities', S.q2, { active: 1 });
  eq(r.status, 400, 'a switched-off quality must be refused: ' + JSON.stringify(r.body));
});
await test('YJS3-004 a new order line on a switched-off colour is refused', async () => {
  await setRow('yj_colours', S.colRed, { active: 0 });
  const r = await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q1, colour_id: S.colRed, qty_mtr: 10000, rate: 100 }] }), 'acc');
  await setRow('yj_colours', S.colRed, { active: 1 });
  eq(r.status, 400, 'a switched-off colour must be refused: ' + JSON.stringify(r.body));
});
await test('YJS3-005 a new order line on a switched-off design is refused', async () => {
  await setRow('yj_designs', S.des1, { active: 0 });
  const r = await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q1, design_id: S.des1, qty_mtr: 10000, rate: 100 }] }), 'acc');
  await setRow('yj_designs', S.des1, { active: 1 });
  eq(r.status, 400, 'a switched-off design must be refused: ' + JSON.stringify(r.body));
});
await test('YJS3-003b an order already on a quality that is switched off later can still be saved (remarks)', async () => {
  const o = await api('POST', 'sales-orders', orderBody({ lines: [{ quality_id: S.q2, qty_mtr: 10000, rate: 100 }] }), 'acc');
  eq(o.status, 200, JSON.stringify(o.body));
  await setRow('yj_qualities', S.q2, { active: 0 });
  const r = await api('PUT', 'sales-orders/' + o.body.id, { remarks: 'kept', lines: [{ quality_id: S.q2, qty_mtr: 10000, rate: 100 }] }, 'acc');
  await setRow('yj_qualities', S.q2, { active: 1 });
  eq(r.status, 200, 'a line that already names the switched-off quality is kept on edit: ' + JSON.stringify(r.body));
});

// ---- YJS3-006: a switched-off broker is refused on an order ----
await test('YJS3-006 a switched-off broker is refused on a new sales order', async () => {
  await setRow('yj_parties', S.brokerP, { active: 0 });
  const r = await api('POST', 'sales-orders', orderBody({ broker_id: S.brokerP }), 'acc');
  await setRow('yj_parties', S.brokerP, { active: 1 });
  eq(r.status, 400, 'an inactive broker must be refused: ' + JSON.stringify(r.body));
});

// ---- YJS3-007: a switched-off broker is refused on a sale challan ----
await test('YJS3-007 a switched-off broker is refused on a sale challan', async () => {
  await setRow('yj_parties', S.brokerP, { active: 0 });
  const r = await freshRoll();
  const res = await api('POST', 'sale-challans', { customer_id: S.custZ, date: TODAY, broker_id: S.brokerP, items: [{ roll_id: r.id, rate: 8400 }] }, 'acc');
  await setRow('yj_parties', S.brokerP, { active: 1 });
  eq(res.status, 400, 'an inactive broker must be refused on a challan: ' + JSON.stringify(res.body));
});

// ---- YJS3-008: a switched-off transport is refused on a sale challan ----
await test('YJS3-008 a switched-off transport is refused on a sale challan', async () => {
  await setRow('yj_parties', S.transT, { active: 0 });
  const r = await freshRoll();
  const res = await api('POST', 'sale-challans', { customer_id: S.custZ, date: TODAY, transport_id: S.transT, items: [{ roll_id: r.id, rate: 8400 }] }, 'acc');
  await setRow('yj_parties', S.transT, { active: 1 });
  eq(res.status, 400, 'an inactive transport must be refused: ' + JSON.stringify(res.body));
});

// ---- YJS3-009 / 010 / 011: a switched-off broker, transport or bank is refused on an invoice ----
await test('YJS3-009 a switched-off broker is refused on an invoice', async () => {
  const ch = await challanFor(S.custZ);
  await setRow('yj_parties', S.brokerP, { active: 0 });
  const r = await api('POST', 'invoices/preview', { challan_ids: [ch.id], date: TODAY, broker_id: S.brokerP }, 'acc');
  await setRow('yj_parties', S.brokerP, { active: 1 });
  eq(r.status, 400, 'an inactive broker must be refused on an invoice: ' + JSON.stringify(r.body));
});
await test('YJS3-010 a switched-off transport is refused on an invoice', async () => {
  const ch = await challanFor(S.custZ);
  await setRow('yj_parties', S.transT, { active: 0 });
  const r = await api('POST', 'invoices/preview', { challan_ids: [ch.id], date: TODAY, transport_id: S.transT }, 'acc');
  await setRow('yj_parties', S.transT, { active: 1 });
  eq(r.status, 400, 'an inactive transport must be refused on an invoice: ' + JSON.stringify(r.body));
});
await test('YJS3-011 a switched-off bank is refused on an invoice', async () => {
  const ch = await challanFor(S.custZ);
  await setRow('yj_banks', S.bank, { active: 0 });
  const r = await api('POST', 'invoices/preview', { challan_ids: [ch.id], date: TODAY, bank_id: S.bank }, 'acc');
  await setRow('yj_banks', S.bank, { active: 1 });
  eq(r.status, 400, 'a switched-off bank must be refused on an invoice: ' + JSON.stringify(r.body));
});

// ---- YJS3-012: a list with From after To is refused (as the finance lists are), not an empty list ----
await test('YJS3-012 sales lists refuse From after To', async () => {
  for (const p of ['sales-orders', 'sale-challans', 'invoices', 'credit-notes']) {
    const r = await api('GET', p + '?from=2026-12-31&to=2026-01-01', null, 'acc');
    eq(r.status, 400, p + ' must refuse From after To, not return an empty list: ' + JSON.stringify(r.body).slice(0, 120));
  }
});

// ---- YJS3-013: a rate-difference credit note with an invoice line that is not on the invoice is refused ----
await test('YJS3-013 a credit note line naming an unknown invoice line is refused', async () => {
  const ch = await challanFor(S.custZ);
  const inv = await api('POST', 'invoices', { challan_ids: [ch.id], date: TODAY }, 'acc');
  eq(inv.status, 200, JSON.stringify(inv.body));
  const r = await api('POST', 'credit-notes/preview', { invoice_id: inv.body.id, date: TODAY, kind: 'rate_diff', reason: 'rate', lines: [{ amount: 1000, invoice_line_id: 'NOPE_R3_LINE' }] }, 'acc');
  eq(r.status, 400, 'an unknown invoice line must be refused, not priced on the first line: ' + JSON.stringify(r.body));
});

// ---- YJS3-014: brokerage % typed with no broker is refused (it was dropped silently) ----
await test('YJS3-014 brokerage % without a broker is refused on an invoice', async () => {
  const ch = await challanFor(S.custZ);
  const r = await api('POST', 'invoices/preview', { challan_ids: [ch.id], date: TODAY, brokerage_bp: 100 }, 'acc');
  eq(r.status, 400, 'brokerage % with no broker must not be dropped silently: ' + JSON.stringify(r.body).slice(0, 160));
});

// ---- YJS3-015: an invoice line priced at zero is refused (a challan refuses a zero rate too) ----
await test('YJS3-015 an invoice line with rate 0 is refused', async () => {
  const a = await challanFor(S.custZ), b = await challanFor(S.custZ);
  const cs = await api('GET', 'invoices/unbilled-challans', { customer_id: S.custZ }, 'acc');
  const keys = cs.body.rows.filter(x => x.id === a.id).flatMap(x => x.groups.map(g => g.key));
  const r = await api('POST', 'invoices/preview', { challan_ids: [a.id, b.id], date: TODAY, groups: [{ key: keys[0], rate: 0 }] }, 'acc');
  eq(r.status, 400, 'a zero-rate line must be refused, not billed as zero value: ' + JSON.stringify(r.body).slice(0, 160));
});

// ---- YJS3-016: a missing date names the field (not the raw key) ----
await test('YJS3-016 a missing order date says Order date is needed', async () => {
  const r = await api('POST', 'sales-orders', { customer_id: S.custX, lines: [{ quality_id: S.q1, qty_mtr: 100, rate: 100 }] }, 'acc');
  eq(r.status, 400);
  ok(/Order date is needed/.test(msgOf(r)), 'the message must name the field: ' + msgOf(r));
});
await test('YJS3-016b a missing challan date says Challan date is needed', async () => {
  const r = await freshRoll();
  const res = await api('POST', 'sale-challans', { customer_id: S.custZ, items: [{ roll_id: r.id, rate: 100 }] }, 'acc');
  eq(res.status, 400);
  ok(/Challan date is needed/.test(msgOf(res)), 'the message must name the field: ' + msgOf(res));
});

// ---- YJS3-018: the same IRN can not be on two invoices ----
await test('YJS3-018 the same IRN typed on a second invoice is refused', async () => {
  const i1 = await api('POST', 'invoices', { challan_ids: [(await challanFor(S.custZ)).id], date: TODAY }, 'acc');
  const i2 = await api('POST', 'invoices', { challan_ids: [(await challanFor(S.custZ)).id], date: TODAY }, 'acc');
  eq(i1.status, 200); eq(i2.status, 200);
  eq((await api('POST', 'invoices/' + i1.body.id + '/irn', { irn: 'R3IRN0000000001' }, 'acc')).status, 200);
  const r = await api('POST', 'invoices/' + i2.body.id + '/irn', { irn: 'R3IRN0000000001' }, 'acc');
  eq(r.status, 409, 'a second invoice with the same IRN must be refused: ' + JSON.stringify(r.body));
});

// ---- YJS3-021: the same IRN can not be on two credit notes ----
await test('YJS3-021 the same IRN typed on a second credit note is refused', async () => {
  const ch = await challanFor(S.custZ);
  const inv = await api('POST', 'invoices', { challan_ids: [ch.id], date: TODAY }, 'acc');
  const n1 = await api('POST', 'credit-notes', { invoice_id: inv.body.id, date: TODAY, kind: 'rate_diff', reason: 'a', lines: [{ amount: 1000 }] }, 'acc');
  const n2 = await api('POST', 'credit-notes', { invoice_id: inv.body.id, date: TODAY, kind: 'rate_diff', reason: 'b', lines: [{ amount: 1000 }] }, 'acc');
  eq(n1.status, 200, JSON.stringify(n1.body)); eq(n2.status, 200, JSON.stringify(n2.body));
  eq((await api('POST', 'credit-notes/' + n1.body.id + '/irn', { irn: 'R3CNIRN000000001' }, 'acc')).status, 200);
  const r = await api('POST', 'credit-notes/' + n2.body.id + '/irn', { irn: 'R3CNIRN000000001' }, 'acc');
  eq(r.status, 409, 'a second credit note with the same IRN must be refused: ' + JSON.stringify(r.body));
});

// ---- YJS3-022: a customer whose interest is switched off gets no interest % on its invoice ----
await test('YJS3-022 an invoice for a customer with interest switched off carries no interest %', async () => {
  await setRow('yj_parties', S.custZ, { interest_on: 0, interest_bp: 150 });
  const ch = await challanFor(S.custZ);
  const r = await api('POST', 'invoices/preview', { challan_ids: [ch.id], date: TODAY }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(r.body.interest_bp, 0, 'interest is not applicable for this customer: ' + r.body.interest_bp);
});

// ---- YJS3-023: a sales order for a customer whose interest is switched off stores no interest % ----
await test('YJS3-023 a sales order for a customer with interest switched off stores no interest %', async () => {
  await setRow('yj_parties', S.custZ, { interest_on: 0, interest_bp: 150 });
  const o = await api('POST', 'sales-orders', orderBody({ customer_id: S.custZ }), 'acc');
  eq(o.status, 200, JSON.stringify(o.body));
  eq(yj.q1('SELECT interest_bp FROM yj_sales_orders WHERE id=?', o.body.id).interest_bp, 0, 'interest is not applicable for this customer');
});

done();
