// Tests for the HIGH-severity bug fixes of the bugs-500 round (server side). Made-up data only.
// Run: node --no-warnings tests/bugfix-high.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { makeYj, core, calc, TODAY } from './yj-harness.mjs';
const T = today();
const prod = (sizes, x = {}) => ({ id: 'p1', code: 'K-1', name: 'Test Kurta', sizes, sale: Object.fromEntries(sizes.map(s => [s, 500])), mrp: {}, loc: 'Shop North', brand: 'B', cat: 'C', ...x });
const stockIn = (id, size, qty, loc = 'Shop North') => ({ col: 'txns', id, data: { id, type: 'in', no: 'IN-' + id, date: T, party: 'V', lines: [{ pid: 'p1', size, qty, loc, rate: 100 }] } });

await test('EON-F01-001: a size with stock cannot be removed from a product (server refuses)', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'] } }]);
  eq((await a.write([{ col: 'products', id: 'p1', data: prod(['M', 'L']) }])).status, 200, 'product saved');
  eq((await a.write([stockIn('i1', 'L', 5)])).status, 200, 'stock in size L');
  const r = await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }]);
  eq(r.status, 400, 'remove L with stock refused');
  ok(/still has stock/.test(JSON.stringify(r.body)), 'message names the stock');
  eq(a.doc('products', 'p1').sizes, ['M', 'L'], 'product sizes unchanged');
});

await test('EON-F01-001: a size with no stock and no open order can still be removed', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'] } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M', 'L']) }]);
  await a.write([stockIn('i1', 'M', 3)]);
  eq((await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }])).status, 200, 'remove L (no stock) is fine');
  eq(a.doc('products', 'p1').sizes, ['M'], 'L removed');
});

await test('EON-F01-001: stock sold out to zero lets the size go; damaged stock still blocks it', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'] } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M', 'L']) }]);
  await a.write([stockIn('i1', 'L', 2)]);
  await a.write([{ col: 'txns', id: 'o1', data: { id: 'o1', type: 'out', no: 'OUT-1', date: T, party: 'C', lines: [{ pid: 'p1', size: 'L', qty: 2, loc: 'Shop North', rate: 500 }] } }]);
  eq((await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }])).status, 200, 'sold out, removal allowed');
  const b = await makeApp();
  await b.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'] } }]);
  await b.write([{ col: 'products', id: 'p1', data: prod(['M', 'L']) }]);
  await b.write([{ col: 'txns', id: 'i1', data: { id: 'i1', type: 'in', no: 'IN-2', date: T, party: 'V', lines: [{ pid: 'p1', size: 'L', qty: 1, loc: 'Shop North', rate: 100 }] } }]);
  await b.write([{ col: 'txns', id: 'd1', data: { id: 'd1', type: 'dmg', no: 'DMG-1', date: T, lines: [{ pid: 'p1', size: 'L', qty: 1, loc: 'Shop North' }] } }]);
  eq((await b.write([{ col: 'products', id: 'p1', data: prod(['M']) }])).status, 400, 'piece in Damaged blocks removal');
});

await test('EON-F01-001: a size on an open sales order cannot be removed', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'] } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M', 'L']) }]);
  await a.write([{ col: 'so', id: 'so1', data: { id: 'so1', no: 'SO-1', date: T, party: 'C', status: 'open', lines: [{ pid: 'p1', size: 'L', qty: 2, rate: 500 }] } }]);
  const r = await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }]);
  eq(r.status, 400, 'removal refused while the order is open');
  ok(/open sales/.test(JSON.stringify(r.body)), 'message names the order');
});

const txnIn = (id, lines, x = {}) => ({ id, type: 'in', no: 'IN-' + id, date: T, party: 'Test Vendor', lines, ...x });
const pl = (pid, size, qty, loc = 'Shop North') => ({ pid, size, qty, loc });

await test('EON-F02-002: with approval on, a staff change of only the buy rate sends the inward back for approval', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'], approval: true } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }]);
  a.seed('roles', 'buyer', { name: 'Buyer', rights: { in: 'vaed', catalog: 'v' }, money: true });
  a.seed('ops', 'buy1', { name: 'Buyer One', role: 'buyer', pin: '1111' });
  await a.write([{ col: 'txns', id: 'i1', data: txnIn('i1', [pl('p1', 'M', 4)]) }]);
  await a.write([{ col: 'txnprice', id: 'i1', data: { rates: [100], extra: 0 } }]);
  eq(a.doc('txns', 'i1').status || 'ok', 'ok', 'admin entry is live');
  const d = { ...a.doc('txns', 'i1') };
  const r = await a.write([{ col: 'txns', id: 'i1', data: d }, { col: 'txnprice', id: 'i1', data: { rates: [120], extra: 0 } }], 'buy1');
  eq(r.status, 200, 'staff save: ' + JSON.stringify(r.body));
  eq(a.doc('txns', 'i1').status, 'pending', 'rate change needs approval again');
  eq(a.doc('txnprice', 'i1').rates, [120], 'new rate saved');
});

await test('EON-F02-002: with approval on, a staff change of only the other charges (extra) sends the inward back for approval', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'], approval: true } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }]);
  a.seed('roles', 'buyer', { name: 'Buyer', rights: { in: 'vaed', catalog: 'v' }, money: true });
  a.seed('ops', 'buy1', { name: 'Buyer One', role: 'buyer', pin: '1111' });
  await a.write([{ col: 'txns', id: 'i1', data: txnIn('i1', [pl('p1', 'M', 4)]) }]);
  await a.write([{ col: 'txnprice', id: 'i1', data: { rates: [100], extra: 0 } }]);
  const d = { ...a.doc('txns', 'i1') };
  const r = await a.write([{ col: 'txns', id: 'i1', data: d }, { col: 'txnprice', id: 'i1', data: { rates: [100], extra: 50 } }], 'buy1');
  eq(r.status, 200, 'staff save: ' + JSON.stringify(r.body));
  eq(a.doc('txns', 'i1').status, 'pending', 'other charges change needs approval again');
});

await test('EON-F02-002: an unchanged inward (same rates and charges) is not sent back for approval', async () => {
  const a = await makeApp();
  await a.write([{ col: 'settings', id: 'main', data: { facs: ['Shop North'], approval: true } }]);
  await a.write([{ col: 'products', id: 'p1', data: prod(['M']) }]);
  a.seed('roles', 'buyer', { name: 'Buyer', rights: { in: 'vaed', catalog: 'v' }, money: true });
  a.seed('ops', 'buy1', { name: 'Buyer One', role: 'buyer', pin: '1111' });
  await a.write([{ col: 'txns', id: 'i1', data: txnIn('i1', [pl('p1', 'M', 4)]) }]);
  await a.write([{ col: 'txnprice', id: 'i1', data: { rates: [100], extra: 0 } }]);
  const d = { ...a.doc('txns', 'i1') };
  const r = await a.write([{ col: 'txns', id: 'i1', data: d }, { col: 'txnprice', id: 'i1', data: { rates: [100], extra: 0 } }], 'buy1');
  eq(r.status, 200, 'staff save: ' + JSON.stringify(r.body));
  eq(a.doc('txns', 'i1').status || 'ok', 'ok', 'no approval needed for an unchanged entry');
});

await test('EON-F19-001: a facility-limited user is refused an invoice number that already exists for another facility\'s dispatch', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('roles', 'packer', { name: 'Packer', rights: { in: 'vaed', out: 'vaed', sret: 'vae', catalog: 'vae', so: 'vae', po: 'vae', ledger: 'v', finance: 'v' }, money: false });
  a.seed('ops', 'pkf', { name: 'Packer Fac', role: 'packer', facs: ['Main'] });
  await a.write([{ col: 'txns', id: 'i0', data: { type: 'in', no: 'CH-0', date: T, party: 'Test Vendor', lines: [{ pid: 'p1', size: 'M', qty: 5, loc: 'Second', rate: 100 }] } }]);
  await a.write([{ col: 'txns', id: 'o1', data: { type: 'out', no: 'D-1', date: T, party: 'Test Party', lines: [{ pid: 'p1', size: 'M', qty: 1, loc: 'Second', rate: 100 }] } }]);
  eq((await a.call('POST', 'invoice', { id: 'o1', fy: 2026, txn: 'D-1', date: T })).status, 200, 'admin takes the number');
  const r = await a.call('POST', 'invoice', { id: 'o1', fy: 2026, txn: 'D-1', date: T }, 'pkf');
  eq(r.status, 403, 'restricted user gets no invoice details of another facility');
  ok(!/INV\//.test(JSON.stringify(r.body)), 'no invoice number in the answer');
});

await test('EON-F18-001: a task made from a chat card is hidden from a person removed from that chat (get and list)', async () => {
  const a = await makeApp();
  a.seed('ops', 'cara', { name: 'Cara', role: 'staff', pin: '1111' });
  a.seed('ops', 'dev2', { name: 'Dev Two', role: 'staff', pin: '2222' });
  const now = Date.now(), TID = 'abcdefghijklmnopqrst';
  a.DB.raw.prepare("INSERT INTO chat_rooms (id, kind, name, dkey, by, at, ver, last) VALUES ('room1','g','Team','','cara',?,1,1)").run(now);
  a.DB.raw.prepare("INSERT INTO chat_members (chat, uid, seen, gone, at) VALUES ('room1','cara',0,0,?), ('room1','dev2',0,0,?)").run(now, now);
  a.DB.raw.prepare("INSERT INTO chat_msgs (id, chat, uid, at, body, ver, kind) VALUES (7,'room1','cara',?,'Ship it',1,'task')").run(now);
  a.DB.raw.prepare("INSERT INTO tasks (id, title, status, priority, due, due_time, by_uid, created_at, updated_at, repeat, description, source) VALUES (?, 'Ship it', 'todo', 'normal', '', '', 'cara', ?, ?, '', '', 'chat:7')").run(TID, now, now);
  a.DB.raw.prepare("INSERT INTO task_assignees (task_id, uid) VALUES (?, 'dev2')").run(TID);
  eq((await a.call('GET', 'tasks/get?id=' + TID, null, 'dev2')).status, 200, 'member still sees the chat task');
  a.DB.raw.prepare("UPDATE chat_members SET gone = 5 WHERE chat = 'room1' AND uid = 'dev2'").run();
  eq((await a.call('GET', 'tasks/get?id=' + TID, null, 'dev2')).status, 404, 'removed member gets no task');
  const l = await a.call('GET', 'tasks/list?view=mine', null, 'dev2');
  ok(!JSON.stringify(l.body).includes(TID), 'removed member does not see it in the list');
  eq((await a.call('GET', 'tasks/get?id=' + TID, null, 'cara')).status, 200, 'creator still in the chat sees it');
});

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
await test('EON-F14-001: a photo of a daily report dated on or before the lock date cannot be replaced by staff', async () => {
  const a = await makeApp();
  a.seed('roles', 'edpuser', { name: 'EDP User', rights: { edp: 'vae' }, money: false });
  a.seed('ops', 'ed', { name: 'EDP One', role: 'edpuser' });
  a.seed('settings', 'main', { facs: ['Main'], lockDate: T });
  a.seed('edp', 'dr-' + T, { kind: 'dr', date: T, rows: [], photos: [1], by: 'ed' });
  a.seed('att', 'edp-dr-' + T + '-1', { img: PNG });
  const r = await a.write([{ col: 'att', id: 'edp-dr-' + T + '-1', data: { img: 'data:image/png;base64,iVBORw0KGgo=' } }], 'ed');
  eq(r.status, 403, 'photo of a locked report refused');
  ok(/locked/.test(JSON.stringify(r.body)), 'lock message');
  eq(a.doc('att', 'edp-dr-' + T + '-1').img, PNG, 'photo unchanged');
});

await test('EON-F14-002: a new-day save of a daily report that already exists is refused (no silent overwrite)', async () => {
  const a = await makeApp();
  a.seed('roles', 'edpuser', { name: 'EDP User', rights: { edp: 'vae' }, money: false });
  a.seed('ops', 'ed', { name: 'EDP One', role: 'edpuser' });
  a.seed('edp', 'dr-' + T, { kind: 'dr', date: T, rows: [{ c: 'Saved row' }], photos: [], by: 'other' });
  const other = { kind: 'dr', date: T, rows: [{ c: 'Other device row' }], photos: [], notes: '' };
  const r = await a.write([{ col: 'edp', id: 'dr-' + T, data: other }], 'ed');
  eq(r.status, 409, 'refused with a conflict');
  ok(/aborted|changed/.test(JSON.stringify(r.body)), 'says someone else changed it');
  eq(a.doc('edp', 'dr-' + T).rows[0].c, 'Saved row', 'saved report kept');
});

await test('EON-F14-002: sending the same saved daily report again (no base) is not a conflict', async () => {
  const a = await makeApp();
  a.seed('roles', 'edpuser', { name: 'EDP User', rights: { edp: 'vae' }, money: false });
  a.seed('ops', 'ed', { name: 'EDP One', role: 'edpuser' });
  const d = { kind: 'dr', date: T, rows: [{ c: 'Same row' }], photos: [], notes: '' };
  a.seed('edp', 'dr-' + T, { ...d, by: 'ed' });
  eq((await a.write([{ col: 'edp', id: 'dr-' + T, data: d }], 'ed')).status, 200, 'same content accepted');
});

// ---- YJ (accounts): TDS on payments, and the bill register ----
const yj = await makeYj();
const { api, S } = yj;
const yq1 = (sql, ...a) => yj.q1(sql, ...a);
const yc = yj.c();
const payBill = (bill_id, pay, tds, extra = {}) => ({ bill_id, pay, tds, ...extra });

await test('EON-F09-001 / EON-F16-002: 194Q is cut on the excess over the yearly limit (a payment that crosses it partly)', async () => {
  // Rs 40,00,000 bought earlier this year; the new bill Rs 20,00,000 crosses the Rs 50,00,000 limit by Rs 10,00,000
  await yj.fx.purchaseBill({ type: 'grey', taxable: 400000000, gst_bp: 0, date: '2026-10-05' });
  const pb = await yj.fx.purchaseBill({ type: 'grey', taxable: 200000000, gst_bp: 0, date: '2026-12-01' });
  const bill = yq1('SELECT * FROM yj_bills WHERE doc_id=?', pb.id);
  // the excess Rs 10,00,000 at 0.1% is Rs 1,000.00 (100000 paise): the whole gross is the bill
  const tds = 100000;
  const r = await api('POST', 'payments', { date: '2026-12-01', party_id: S.weaverA, mode: 'neft', bank_id: S.bank, tds_section: '194Q', amount: 200000000 - tds,
    bills: [payBill(bill.id, 200000000 - tds, tds)] }, 'acc');
  eq(r.status, 200, 'correct excess TDS is accepted: ' + JSON.stringify(r.body));
  eq(yq1("SELECT amount FROM yj_tds_entries WHERE src_type='voucher' AND src_id=?", r.body.id).amount, tds, 'TDS on the excess saved');
});

await test('EON-F09-002 / EON-F16-004: TDS is not cut again on an expense bill whose TDS was deducted at entry', async () => {
  const expId = 'EXP-HIGH-1';
  // the expense bill, net of the TDS posted when the voucher was entered (src voucher = the expense id)
  await core.batch(yj.db, [core.bill(yc, { side: 'P', party_id: S.millM1, doc_type: 'expense', doc_id: expId, doc_no: 'EXP/H/1', doc_date: TODAY, credit_days: 0, amount: 90000 }).stmt,
    core.tdsEntry(yc, { date: TODAY, direction: 'payable', section: '194C', party_id: S.millM1, pan: 'AAACA0003A', base: 100000, rate_bp: 100, amount: 10000, src_type: 'voucher', src_id: expId, doc_no: 'EXP/H/1' })]);
  const bill = yq1("SELECT * FROM yj_bills WHERE doc_type='expense' AND doc_id=?", expId);
  const r = await api('POST', 'payments', { date: TODAY, party_id: S.millM1, mode: 'neft', bank_id: S.bank, amount: 80000, tds_section: '194C', bills: [payBill(bill.id, 80000, 10000)] }, 'acc');
  eq(r.status, 400, 'second TDS refused: ' + JSON.stringify(r.body));
  ok(/already deducted/.test(JSON.stringify(r.body)), 'message says TDS was already deducted');
});

await test('EON-F09-003 / EON-F16-003: TDS is not cut again on a brokerage bill (its commission TDS was cut at the invoice)', async () => {
  const invId = 'INV-HIGH-1';
  await core.batch(yj.db, [core.bill(yc, { side: 'P', party_id: S.brokerP, doc_type: 'brokerage', doc_id: invId, doc_no: 'BRK/H/1', doc_date: TODAY, credit_days: 0, amount: 90000 }).stmt,
    core.tdsEntry(yc, { date: TODAY, direction: 'payable', section: '194H', party_id: S.brokerP, pan: 'AAAPA0006A', base: 100000, rate_bp: 200, amount: 10000, src_type: 'invoice', src_id: invId, doc_no: 'BRK/H/1' })]);
  const bill = yq1("SELECT * FROM yj_bills WHERE doc_type='brokerage' AND doc_id=?", invId);
  const r = await api('POST', 'payments', { date: TODAY, party_id: S.brokerP, mode: 'neft', bank_id: S.bank, amount: 80000, tds_section: '194H', bills: [payBill(bill.id, 80000, 10000)] }, 'acc');
  eq(r.status, 400, 'TDS on the brokerage bill refused: ' + JSON.stringify(r.body));
  ok(/already deducted/.test(JSON.stringify(r.body)), 'message says TDS was already deducted');
});

await test('EON-F16-001: a receipt edit is refused when part of it was adjusted to a bill on the SAME day', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-10-05', credit_days: 30 });
  const bill = yq1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const r = await api('POST', 'receipts', { date: '2026-10-10', party_id: S.custZ, mode: 'neft', bank_id: S.bank, amount: 1000000, bills: [] }, 'acc');
  eq(r.status, 200, 'receipt on account saved');
  const adj = await api('POST', `receipts/${r.body.id}/adjust`, { date: '2026-10-10', bills: [{ bill_id: bill.id, amount: 300000 }] }, 'acc');
  eq(adj.status, 200, 'adjusted to the bill on the same day');
  const ed = await api('PUT', `receipts/${r.body.id}`, { date: '2026-10-10', party_id: S.custZ, mode: 'neft', bank_id: S.bank, amount: 1000000, bills: [] }, 'acc');
  eq(ed.status, 409, 'edit refused: it would wipe the same-day adjustment');
  eq(yq1("SELECT COALESCE(SUM(amount),0) AS s FROM yj_allocs WHERE bill_id=?", bill.id).s, 300000, 'the bill keeps Rs 3,000.00');
});

await test('EON-F16-005: a debit note that a payment adjusted cannot be cancelled while that payment stands', async () => {
  const pb = await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 1000000, date: '2026-11-01' });
  const dnId = core.newId('dn');
  await core.batch(yj.db, [core.ins(yj.c(), 'yj_debit_notes', { id: dnId, dn_no: 'DN-HIGH-1', date: '2026-11-02', party_id: S.weaverA, kind: 'rate', total: 200000, cancelled: 0, status: 'posted' })]);
  const p = await api('POST', 'payments', { date: '2026-12-10', party_id: S.weaverA, mode: 'neft', amount: 100000, bank_id: S.bank, cheque_no: 'UTR-HIGH-1',
    debit_note_id: dnId, bills: [{ bill_id: pb.bill_id, pay: 100000, dn: 200000 }] }, 'acc');
  eq(p.status, 200, 'payment adjusted against the note');
  const c1 = await api('POST', 'grey-returns/' + dnId + '/cancel', { reason: 'test' }, 'acc');
  eq(c1.status, 409, 'cancel refused while the payment uses the note: ' + JSON.stringify(c1.body));
  eq(yj.q1('SELECT cancelled FROM yj_debit_notes WHERE id=?', dnId).cancelled, 0, 'note still live');
});

await test('EON-F12-002: a restore (bulk write) cannot remove or pause the signed-in admin\'s own account', async () => {
  const a = await makeApp();
  a.seed('ops', 'dev', { name: 'Dev admin', role: 'admin', pin: '9999' });
  a.seed('ops', 'other', { name: 'Other admin', role: 'admin', pin: '8888' });
  const r = await a.call('POST', 'write', { ops: [{ col: 'ops', id: 'dev', del: true }], bulk: true });
  eq(r.status, 403, 'own record removal refused in a bulk write: ' + JSON.stringify(r.body));
  ok(/own account/.test(JSON.stringify(r.body)), 'message says own account');
  eq(a.doc('ops', 'dev').name, 'Dev admin', 'own record kept');
  const p = await a.call('POST', 'write', { ops: [{ col: 'ops', id: 'dev', data: { name: 'Dev admin', role: 'admin', pin: '9999', active: false } }], bulk: true });
  eq(p.status, 403, 'own account cannot be paused in a bulk write');
});

await test('EON-F12-003: an Admin cannot type an invoice record (a number could repeat another challan\'s)', async () => {
  const a = await makeApp();
  const r = await a.write([{ col: 'inv', id: 'o9', data: { no: 'INV/26-27/0001', fy: 2026, n: 1, txn: 'D-1', date: T } }]);
  eq(r.status, 403, 'admin typed invoice refused: ' + JSON.stringify(r.body));
  ok(!a.doc('inv', 'o9'), 'nothing saved');
});

await test('EON-F15-001: a roll of a godown with an open stock check cannot be transferred out (the book is frozen)', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 5000 });            // in Main Godown (GD_MAIN)
  const gs = (await yj.api('POST', 'godowns', { name: 'Sample Second Store' }, 'acc')).body.id;
  const rk2 = await yj.api('POST', 'racks', { name: 'Sample Rack Two', godown_id: gs }, 'acc');
  const ck = await yj.api('POST', 'stock-checks', { godown_id: 'GD_MAIN', checked_by: 'Sample Checker' }, 'acc');
  eq(ck.status, 200, 'check started');
  const t = await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: gs, to_rack_id: rk2.body.id }, 'godown');
  eq(t.status, 409, 'transfer refused while the check is open: ' + JSON.stringify(t.body));
  eq(yj.q1('SELECT godown_id FROM yj_rolls WHERE id=?', r.id).godown_id, 'GD_MAIN', 'roll did not move');
  await yj.api('POST', `stock-checks/${ck.body.id}/finish`, {}, 'acc');
  const t2 = await yj.api('POST', 'finish/transfer', { roll_ids: [r.id], to_godown_id: gs, to_rack_id: rk2.body.id, date: TODAY }, 'godown');
  eq(t2.status, 200, 'after the check is finished the transfer is allowed: ' + JSON.stringify(t2.body));
});

await test('EON-F15-003: a roll in godown stock but not in its book is posted with the metres found (difference moved)', async () => {
  const ck = await yj.api('POST', 'stock-checks', { godown_id: 'GD_MAIN', checked_by: 'Sample Checker' }, 'acc');
  eq(ck.status, 200, 'check started');
  const [r] = await yj.fx.rolls({ count: 1, mtr: 3000 });            // not in the book of the check
  const sc = await yj.api('POST', `stock-checks/${ck.body.id}/scan`, { code: r.roll_no }, 'acc');
  eq(sc.body.state, 'moved', 'state moved');
  const itemRow = yj.q1('SELECT id FROM yj_stock_check_items WHERE check_id=? AND item_id=?', ck.body.id, r.id);
  const f = await yj.api('POST', `stock-checks/${ck.body.id}/found`, { item_id: itemRow.id, found_mtr: 2500 }, 'acc');
  eq(f.status, 200, 'metres found typed: ' + JSON.stringify(f.body));
  await yj.api('POST', `stock-checks/${ck.body.id}/finish`, {}, 'acc');
  const p = await yj.api('POST', `stock-checks/${ck.body.id}/post`, {}, 'owner');
  eq(p.status, 200, 'posted');
  ok(p.body.loss > 0, 'the 500 m not found are posted as a loss');
  eq(yj.q1('SELECT mtr FROM yj_rolls WHERE id=?', r.id).mtr, 2500, 'roll now holds the metres found');
});

await test('EON-F15-005: a receipt at the mill re-costs the sample rolls of the challan too (same roll set as the mill bill)', async () => {
  const lot = await yj.fx.lot({ tps: [50000, 50000, 50000], rate: 3200 });
  const ch = await yj.fx.millChallan({ lot, rate: 800, allowed_bp: 600 });
  const r1 = await yj.api('POST', 'rfd', { challan_id: ch.id, date: TODAY, rolls: [{ mtr: 5000, colour_text: 'Sample Blue' }] }, 'acc');
  eq(r1.status, 200, 'first receipt: ' + JSON.stringify(r1.body));
  const sampleRoll = yj.q1("SELECT id FROM yj_rolls WHERE mill_challan_id=? AND status='checking' LIMIT 1", ch.id);
  yj.db.raw.prepare("UPDATE yj_rolls SET status='sample', cost_rate=1 WHERE id=?").run(sampleRoll.id); // an old cost, as a sample roll would keep
  const r2 = await yj.api('POST', 'rfd', { challan_id: ch.id, date: TODAY, rolls: [{ mtr: 2000, colour_text: 'Sample Blue' }] }, 'acc');
  eq(r2.status, 200, 'second receipt: ' + JSON.stringify(r2.body));
  const live = yj.q("SELECT status, cost_rate FROM yj_rolls WHERE mill_challan_id=? AND status IN ('checking','sample')", ch.id);
  ok(live.length > 1, 'there are rolls to compare');
  eq(new Set(live.map(x => x.cost_rate)).size, 1, 'sample and checking rolls carry the same cost per metre: ' + JSON.stringify(live));
});

await test('EON-F15-002: the dashboard finish card counts rolls on sample and at the jobber too (same as Finish Stock)', async () => {
  const [r1, r2] = await yj.fx.rolls({ count: 2, mtr: 10000, cost_rate: 4444 });
  const before = (await yj.api('GET', 'dashboard', undefined, 'owner')).body.f.finish;
  const base = before.v;
  ok(before.s, 'roll count shown');
  await core.batch(yj.db, [core.move(yj.c(), { date: TODAY, item_type: 'roll', item_id: r1.id, from: 'finish', to: 'sample', mtr: 10000, quality_id: r1.quality_id, doc_type: 'sample', doc_id: 'SMP-HIGH-1', ref_type: 'sample', ref_id: 'SMP-HIGH-1' })]);
  yj.db.raw.prepare("UPDATE yj_rolls SET status='sample' WHERE id=?").run(r1.id);
  const after = (await yj.api('GET', 'dashboard', undefined, 'owner')).body.f.finish;
  eq(after.v, base, 'metres on sample still counted in finish stock');
  eq(after.s, before.s, 'the roll count still includes the sample roll: ' + after.s);
  ok(r2 && r2.id, 'second roll kept');
});

// ---- Client: the bulk product upload (public/js/views.js parseBulk). The browser scripts are loaded into a sandbox (as in tests/batch1-reports.test.mjs).

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FILES = ['cf-shim.js', 'core.js', 'entry.js', 'views.js', 'reports.js', 'admin.js', 'aging.js', 'autoentry.js', 'store.js'];

// A DOM element stand-in: any property reads as a harmless empty value, methods do nothing.
function el(store = {}) {
  const fn = function () { return p; };
  const p = new Proxy(fn, {
    get(t, k) { if (k in store) return store[k]; if (k === Symbol.toPrimitive) return () => ''; if (k === 'then') return undefined; if (k === 'dataset') return {}; if (k === 'options') return []; if (k === 'files') return []; if (k === 'value' || k === 'textContent' || k === 'innerHTML') return ''; if (k === 'checked' || k === 'hidden' || k === 'disabled') return false; if (k === 'length') return 0; if (k === 'classList') return { add() {}, remove() {}, contains: () => false, toggle() {} }; return p; },
    set(t, k, v) { store[k] = v; return true; },
    apply() { return p; }, construct() { return p; },
  });
  return p;
}

async function load() {
  const els = {};
  const ctx = {};
  const byId = id => (els[id] = els[id] || el({ value: '' }));
  Object.assign(ctx, {
    console, setTimeout, clearTimeout, Promise, Map, Set, WeakMap, Intl, JSON, Math, Date, Number, String, Array, Object, RegExp, Error, TypeError, URL, Blob, TextEncoder,
    document: { getElementById: byId, createElement: () => el({ value: '' }), addEventListener() {}, querySelector: () => el(), querySelectorAll: () => [], body: el(), documentElement: el(), readyState: 'complete' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: 'en-IN', userAgent: 'test', clipboard: null, onLine: true },
    location: { hash: '', href: 'http://localhost/', search: '', origin: 'http://localhost', pathname: '/' },
    history: { replaceState() {}, pushState() {} },
    addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    Image: class { set src(v) { this._s = v; } },
    fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }),
    JsBarcode: (c, code) => { if (!/^[\x20-\x7e]+$/.test(String(code))) throw new Error('Invalid characters'); return c; },
    qrCanvas: () => el(),
    toast: () => {},
    load: async () => {},
    sessionStorage: { getItem: () => null, setItem() {} },
  });
  for (const n of ['HTMLElement', 'HTMLDialogElement', 'HTMLCanvasElement', 'HTMLImageElement', 'Element', 'Node', 'Event', 'CustomEvent', 'FileReader', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'DOMParser']) ctx[n] = class {};
  Object.assign(ctx, { setInterval: () => 0, clearInterval() {}, queueMicrotask: f => Promise.resolve().then(f), atob, btoa, Uint8Array, ArrayBuffer, Float64Array, Int32Array, Symbol, Proxy, Reflect, crypto: globalThis.crypto, structuredClone, encodeURIComponent, decodeURIComponent });
  ctx.requestAnimationFrame = f => 0; ctx.cancelAnimationFrame = () => {}; ctx.performance = { now: () => Date.now() };
  ctx.URL.createObjectURL = b => 'blob:test/' + Math.random().toString(36).slice(2);
  ctx.URL.revokeObjectURL = () => {};
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(path.join(root, 'public/vendor/qrcode.js'), 'utf8'), ctx, { filename: 'qrcode.js' }); // label QR encoder (global qrcode)
  for (const f of FILES) vm.runInContext(readFileSync(path.join(root, 'public/js', f), 'utf8'), ctx, { filename: f });
  ctx.__els = els;
  return {
    ctx, els,
    run: code => vm.runInContext(code, ctx),
    api: vm.runInContext(`({
      lineRates, unitCost, derive, derivePieces, pcAlloc, nextNo, usedNos, aiJson, parseBulk, fromMarket, pSizes, barCanvas, lblCodes,
      ageOf0, hcUntracked, REPORTS, setV: v => { V = v; }, setD: d => { Object.keys(d).forEach(k => { D[k] = d[k]; }); }, resetD: () => { COLS_ADMIN.forEach(c => { D[c] = {}; }); }
    })`, ctx),
  };
}

const fresh = async () => {
  const c = await load();
  c.api.resetD();
  c.api.setD({ settings: { main: { facs: ['Shop North', 'Shop South'], gstSlab: true, incl: true, company: 'Test Co' } } });
  c.api.setV({ fac: ['Shop North', 'Shop South'], styleBy: {}, skuBy: {}, prods: [], skus: [], active: new Set() });
  return c;
};
const bRow = (code, extra = {}) => ({ 'Item Code': code, 'Item Name': 'Test Kurta', Size: 'M', 'Buy Price': 100, 'Sale Price': 200, ...extra });

await test('EON-F07-002: opening stock that is not a whole number (text, negative, decimal) is an error row', async () => {
  const c = await fresh();
  const rows = [bRow('HB-1', { 'Opening Stock': 'ten' }), bRow('HB-2', { 'Opening Stock': '-4' }), bRow('HB-3', { 'Opening Stock': '2.5' }), bRow('HB-4', { 'Opening Stock': '3' })];
  const r = c.run(`(rows => parseBulk(rows))(${JSON.stringify(rows)})`);
  ok(r.errs.some(e => /Row 2: opening stock must be a whole number/.test(e)), 'text: ' + JSON.stringify(r.errs));
  ok(r.errs.some(e => /Row 3: opening stock must be a whole number/.test(e)), 'negative');
  ok(r.errs.some(e => /Row 4: opening stock must be a whole number/.test(e)), 'decimal');
  eq(r.groups.map(g => g.code), ['HB-4'], 'bad rows are skipped, the good one kept');
  eq(r.groups[0].open.M, 3, 'opening stock of the good row');
});

await test('EON-F07-001: sizes of one product on two facilities are refused (the later facility is not ignored)', async () => {
  const c = await fresh();
  const rows = [bRow('HF-1', { Facility: 'Shop North' }), bRow('HF-1', { Size: 'L', Facility: 'Shop South', 'Opening Stock': 4 })];
  const r = c.run(`(rows => parseBulk(rows))(${JSON.stringify(rows)})`);
  ok(r.errs.some(e => /Row 3: HF-1 is on facility Shop North/.test(e)), 'second facility refused: ' + JSON.stringify(r.errs));
  const same = c.run(`(rows => parseBulk(rows))(${JSON.stringify([bRow('HF-2', { Facility: 'Shop North' }), bRow('HF-2', { Size: 'L', Facility: 'Shop North' })])})`);
  eq(same.errs, [], 'same facility on every size row is fine');
  const late = c.run(`(rows => parseBulk(rows))(${JSON.stringify([bRow('HF-3'), bRow('HF-3', { Size: 'L', Facility: 'Shop South' })])})`);
  eq(late.groups[0].loc, 'Shop South', 'a facility given on a later row is used for the item');
});

await test('EON-F20-001: Back (hash change) closes an empty dialog, but keeps a dialog whose form has data', async () => {
  const c = await fresh();
  const dialog = (id, fields) => ({ id, dataset: { openAt: 0 }, closed: false, close() { this.closed = true; }, querySelectorAll: () => fields });
  const emptyD = dialog('nDlg', [{ type: 'text', value: '', defaultValue: '' }, { type: 'button', value: 'OK', defaultValue: 'OK' }]);
  const typedD = dialog('pDlg', [{ type: 'text', value: 'New kurta', defaultValue: '' }]);
  c.ctx.__open = [emptyD, typedD];
  c.run('document.querySelectorAll = sel => __open;');
  c.run('closeDialogsOnHash();');
  eq(emptyD.closed, true, 'empty dialog closed');
  eq(typedD.closed, false, 'dialog with typed data stays open');
});

await test('EON-F05-001: a transfer to or from a facility with a GSTIN but no state is refused (the GST split is not guessed)', async () => {
  const c = await fresh();
  c.api.setD({ settings: { main: { facs: ['Shop North', 'Shop South'], gstSlab: true, incl: true, company: 'Test Co', state: 'Gujarat', facInfo: { 'Shop South': { gstin: '24AAAAA0000A1Z5', state: '' } } } },
    products: { p1: { id: 'p1', code: 'TK-1', name: 'Test Kurta', sizes: ['M'], loc: 'Shop North' } } });
  const src = { type: 'tr', no: 'TR-HIGH-1', date: today(), fac: 'Shop North', to: 'Shop South', party: '', lines: [{ pid: 'p1', code: 'TK-1', size: 'M', qty: '1', loc: 'Shop North', to: 'Shop South', rate: '' }] };
  const msg = await c.ctx.saveEntry(src);
  ok(typeof msg === 'string' && /Set the state of Shop South in Stock settings/.test(msg), 'refused with the message: ' + JSON.stringify(msg));
});

await test('EON-F05-002: an old transfer keeps its GST split when a facility\'s state changes later (the state is stored on the line)', async () => {
  const c = await fresh();
  c.api.setD({ settings: { main: { facs: ['Shop North', 'Shop South'], company: 'Test Co', state: 'Gujarat', facInfo: { 'Shop North': { gstin: '24AAAAA0000A1Z5', state: 'Gujarat' }, 'Shop South': { gstin: '27AAAAA0000A1Z5', state: 'Maharashtra' } } } } });
  const line = { loc: 'Shop North', to: 'Shop South', trs: { fs: 'gujarat', fg: '24AAAAA0000A1Z5', ts: 'maharashtra', tg: '27AAAAA0000A1Z5' } };
  eq(c.run('trSupply("Shop North", "Shop South", ' + JSON.stringify(line) + ')'), 'i', 'split at save time: inter-state');
  c.api.setD({ settings: { main: { facs: ['Shop North', 'Shop South'], company: 'Test Co', state: 'Gujarat', facInfo: { 'Shop North': { gstin: '24AAAAA0000A1Z5', state: 'Gujarat' }, 'Shop South': { gstin: '24AAAAA0000A1Z5', state: 'Gujarat' } } } } });
  eq(c.run('trSupply("Shop North", "Shop South", ' + JSON.stringify(line) + ')'), 'i', 'the stored state still decides after Settings changed');
  eq(c.run('trSupply("Shop North", "Shop South")'), '', 'a line without stored states follows the facilities as now');
});

await test('EON-F13-001: a SKU with a non-ASCII letter gets no QR code (it would encode another SKU); an ASCII SKU still gets one', async () => {
  const c = await fresh();
  const bad = c.run('lblCodes("\u015a-5_M", "qr")');
  eq(bad.qr, null, 'no QR for the non-ASCII SKU (the encoder would print Z-5_M)');
  const good = c.run('lblCodes("A-481_M", "qr")');
  ok(good.qr !== null, 'ASCII SKU still gets a QR image (the test canvas gives an empty URL, so only non-null is checked)');
});

done();
