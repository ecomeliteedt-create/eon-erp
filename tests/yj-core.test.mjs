// YJ foundation tests: router gate, number series, ledger posting, stock moves, bills, shared calculations (the spec's worked examples).
// Made-up data only. Run: node tests/yj-core.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';
import { readFileSync, readdirSync } from 'node:fs';

const yj = await makeYj();
const { api, S } = yj, c = yj.c();
const throws = async (fn, re) => { try { await fn(); } catch (e) { if (re && !re.test(String(e.message))) throw new Error('wrong error: ' + e.message); return e; } throw new Error('did not throw'); };

// ---------- gate ----------
await test('boot: owner gets user, company, masters, settings', async () => {
  const r = await api('GET', 'boot'); eq(r.status, 200); eq(r.body.user.role, 'owner'); eq(r.body.company.name, 'YAMUNAJI CREATION');
  ok(r.body.parties.length >= 10); ok(r.body.parties.find(p => p.id === S.custX).roles.includes('customer')); eq(r.body.settings.eway_limit, 5000000); ok(r.body.ledgers.some(l => l.id === 'L_SALES'));
});
await test('roles: yj_users row decides; godown gets no money; viewer cannot write; outsider is refused', async () => {
  eq((await api('GET', 'boot', null, 'acc')).body.user.role, 'accountant');
  const g = (await api('GET', 'boot', null, 'godown')).body; eq(g.user.role, 'godown'); eq(g.user.money, false); eq(g.parties[0].credit_limit, undefined);
  eq((await api('GET', 'boot', null, 'viewer')).body.user.write, false);
  eq((await api('POST', 'files', { name: 'a.png', data: 'AAAA' }, 'viewer')).status, 403);
  const o = await api('GET', 'boot', null, 'outsider'); eq(o.status, 403); eq(o.body.error.code, 'permission_denied');
});
await test('unknown address 404, wrong method 405, not signed in 401', async () => {
  eq((await api('GET', 'no-such-thing')).status, 404); eq((await api('POST', 'boot', {})).status, 405);
  eq((await yj.app.call('GET', 'yj/boot', null, 'none')).status, 401);
});
await test('no YJ_DB binding: every YJ route is a clean 503 and EON still works', async () => {
  const bare = await makeYj({ db: false });
  const r = await bare.api('GET', 'boot'); eq(r.status, 503); eq(r.body.error.code, 'unavailable'); ok(/YJ_DB/.test(r.body.error.message));
  eq((await bare.api('POST', 'files', {})).status, 503);
  eq((await bare.app.call('GET', 'me')).status, 200);
});
await test('route table: no address is claimed twice; every area file is wired', async () => {
  const m = await import('../yj/index.js'); eq(m.ROUTE_CLASHES, []);
  const { AREAS } = await import('../yj/areas.js'); eq(AREAS.length, 18);
  const files = readdirSync(new URL('../yj/srv/', import.meta.url)).filter(f => f.endsWith('.js')).map(f => f.slice(0, -3)).sort();
  eq(AREAS.map(a => a[0]).sort(), files);
  const boot = readFileSync(new URL('../public/js/yj-boot.js', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  for (const [k] of AREAS) { ok(boot.includes("'" + k + "'"), 'client loader lists ' + k); ok(sw.includes("'" + k + "'"), 'service worker lists ' + k); ok(readFileSync(new URL('../public/js/yj/' + k + '.js', import.meta.url), 'utf8').includes('YJ.screen('), k + ' registers a screen'); }
});
await test('files: save and read back; too big and bad data refused', async () => {
  const r = await api('POST', 'files', { name: 'scan.png', data: 'data:image/png;base64,iVBORw0KGgo=', ref_type: 'test', ref_id: 'x' }); eq(r.status, 200);
  const g = await yj.app.call('GET', 'yj/files/' + r.body.id, null, 'admin'); eq(g.status, 200); eq(g.headers.get('content-type'), 'image/png');
  eq((await api('POST', 'files', { name: 'x', data: '<script>' })).status, 400);
});

// ---------- number series ----------
await test('series: YJ-2627-0001 per financial year, atomic, no repeats; lot and mill series run on', async () => {
  eq(await core.peekNo(yj.db, 'invoice', '2026-12-25'), 'YJ-2627-0001');
  const a = await core.takeNo(yj.db, 'invoice', '2026-12-25'), b = await core.takeNo(yj.db, 'invoice', '2027-03-31'), n = await core.takeNo(yj.db, 'invoice', '2027-04-01');
  eq([a.no, b.no, n.no], ['YJ-2627-0001', 'YJ-2627-0002', 'YJ-2728-0001']);
  const many = await Promise.all(Array.from({ length: 20 }, () => core.takeNo(yj.db, 'invoice', '2026-12-25'))); eq(new Set(many.map(x => x.no)).size, 20);
  eq((await core.takeNo(yj.db, 'grey_lot', '2026-12-25')).no, 'LOTGRAY-01'); eq((await core.takeNo(yj.db, 'grey_lot', '2027-05-01')).no, 'LOTGRAY-02');
  eq((await core.takeNo(yj.db, 'mill_challan', TODAY)).no, 'YJMC-01');
  const t = await core.takeNo(yj.db, 'roll', TODAY, 3); eq(t.nos, ['R-00001', 'R-00002', 'R-00003']);
  eq([0, 1, 25, 26].map(core.suffixOf), ['A', 'B', 'Z', 'AA']);
  eq((await api('GET', 'next-no?key=debit_note&date=2026-12-25')).body.no, 'YJ-DN-2627-0001');
});
await test('withNo: a failed save gives the number back (no gap)', async () => {
  const before = await core.peekNo(yj.db, 'credit_note', TODAY);
  await throws(() => core.withNo(c, 'credit_note', TODAY, async () => [core.stmt(yj.db, 'INSERT INTO yj_no_such_table (a) VALUES (1)')]));
  eq(await core.peekNo(yj.db, 'credit_note', TODAY), before);
  const r = await core.withNo(c, 'credit_note', TODAY, async no => [core.audit(c, { action: 'add', doc_no: no })]); eq(r.no, before);
  ok((await core.peekNo(yj.db, 'credit_note', TODAY)) !== before);
});

// ---------- ledger posting ----------
await test('post: debit must equal credit; balanced entry is written and can be removed', async () => {
  await throws(async () => core.post(c, { date: TODAY, vtype: 'Journal', vno: 'J1', src_type: 'test', src_id: 't1', lines: [{ ledger: core.LED.CASH, dr: 100 }, { ledger: core.LED.SALES, cr: 99 }] }), /does not balance/);
  await throws(async () => core.post(c, { date: TODAY, vtype: 'Journal', src_type: 'test', src_id: 't1', lines: [{ ledger: core.LED.CASH, dr: 1.5 }, { ledger: core.LED.SALES, cr: 1.5 }] }), /whole paise/);
  await throws(async () => core.post(c, { date: 'bad', vtype: 'Journal', src_type: 'test', src_id: 't1', lines: [] }), /date/);
  await core.batch(yj.db, [core.post(c, { date: '2026-12-25', vtype: 'Journal', vno: 'J1', src_type: 'test', src_id: 't1', narration: 'Sample', lines: [{ ledger: core.LED.CASH, dr: 10000 }, { ledger: core.LED.SALES, cr: 9000 }, { ledger: core.LED.CGST_OUT, cr: 1000 }, { ledger: core.LED.SGST_OUT, cr: 0 }] })]);
  const rows = yj.q("SELECT * FROM yj_gl WHERE src_id='t1'"); eq(rows.length, 3); eq(rows[0].fy, '2627'); eq(new Set(rows.map(r => r.entry_id)).size, 1);
  eq((await core.ledgerBalance(yj.db, core.LED.CASH)).bal, 10000);
  await core.batch(yj.db, [core.unpost(c, 'test', 't1')]); eq(yj.q("SELECT * FROM yj_gl WHERE src_id='t1'").length, 0);
});
await test('batch is all or nothing', async () => {
  await throws(() => core.batch(yj.db, [core.ins(c, 'yj_colours', { id: 'C_tmp', name: 'Sample Temp' }), core.ins(c, 'yj_colours', { id: 'C_tmp2', name: 'Sample Blue' })]));
  eq(yj.q1("SELECT id FROM yj_colours WHERE id='C_tmp'"), null);
});
await test('trial balance tallies after sample documents; party balance and outstanding agree', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 10000000, date: '2026-12-01' }); eq(inv.total, 10500000);
  const iy = await yj.fx.invoice({ customer_id: S.custY, taxable: 10000000, date: '2026-12-01' });
  eq(yj.q1('SELECT igst, cgst FROM yj_invoices WHERE id=?', iy.id), { igst: 500000, cgst: 0 });       // other state -> IGST
  eq(yj.q1('SELECT igst, cgst, sgst FROM yj_invoices WHERE id=?', inv.id), { igst: 0, cgst: 250000, sgst: 250000 });
  const pb = await yj.fx.purchaseBill({ type: 'mill', taxable: 4000000, tds: 80000, date: '2026-12-05' }); eq(pb.net, 4200000 - 80000);
  await yj.fx.settle({ bill_id: inv.bill_id, amount: 4000000, date: '2026-12-10' });
  const t = yj.q1('SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl'); eq(t.dr, t.cr);
  eq(await core.partyBalance(yj.db, S.custX), 6500000);
  const o = await core.outstanding(yj.db, { side: 'R', party_id: S.custX, asOn: '2026-12-25' }); eq(o.length, 1); eq(o[0].pending, 6500000); eq(o[0].paid, 4000000); eq(o[0].over_days, 0);
  eq(await core.billPending(yj.db, inv.bill_id), 6500000);
  const p = await core.outstanding(yj.db, { side: 'P' }); eq(p[0].pending, 4120000); eq(p[0].party_name, 'Sample Mill M1');
});

// ---------- stock ----------
await test('stock: a metre is in one stage; totals by stage follow the moves', async () => {
  const lot = await yj.fx.lot({ tps: Array(100).fill(5000), rate: 3200 }); eq(lot.total_mtr, 500000);
  eq((await core.stockByStage(yj.db)).grey, 500000);
  const ch = await yj.fx.millChallan({ lot, rate: 800, allowed_bp: 600 });
  const s = await core.stockByStage(yj.db); eq(s.grey, 0); eq(s.mill, 500000);
  await throws(async () => core.move(c, { date: TODAY, item_type: 'tp', item_id: 'x', from: 'grey', to: 'nowhere', mtr: 1, doc_type: 't', doc_id: 't' }), /stage/);
  await throws(async () => core.move(c, { date: TODAY, item_type: 'tp', item_id: 'x', from: 'grey', to: 'mill', mtr: 0, doc_type: 't', doc_id: 't' }), /more than zero/);
  // a TP cannot go on two mill challans (unique index)
  await throws(() => core.batch(yj.db, [core.ins(c, 'yj_mill_challan_items', { id: 'dup1', challan_id: 'other', tp_id: lot.tp_ids[0], mtr: 5000 })]), /UNIQUE/);
  yj.S._lot = lot; yj.S._ch = ch;
});

// ---------- acceptance check 1 of the spec ----------
await test('spec example: 5000 mtr x Rs 32, mill Rs 8/mtr, received 4500 in two parts = shortage 10%, cost Rs 44.44, allowed 6% -> DN Rs 6,400', async () => {
  const ch = yj.S._ch;
  let m = (await core.millSummary(yj.db, { id: ch.id }))[0];
  eq([m.sent_mtr, m.received_mtr, m.balance_mtr, m.short_bp, m.grey_value], [500000, 0, 500000, null, 16000000]);
  const rec = async (suffix, mtr, mode) => { const id = core.newId('rf'), rolls = Array.from({ length: mtr / 10000 }, () => core.newId('rl'));
    await core.batch(yj.db, [core.ins(c, 'yj_rfd_receipts', { id, rfd_lot_no: 'YJ-RFD-' + ch.challan_no + '-' + suffix, challan_id: ch.id, suffix, date: TODAY, mode, roll_count: rolls.length, received_mtr: mtr }),
      rolls.map((r, i) => core.ins(c, 'yj_rolls', { id: r, roll_no: 'RX-' + suffix + i, src_type: 'rfd', receipt_id: id, mill_challan_id: ch.id, quality_id: S.q1, received_mtr: 10000, mtr: 10000, status: 'checking' })),
      core.upd(c, 'yj_mill_challans', ch.id, mode === 'close' ? { status: 'closed', closed_date: TODAY } : { status: 'part' })]); };
  await rec(core.suffixOf(0), 200000, 'part');
  m = (await core.millSummary(yj.db, { id: ch.id }))[0]; eq([m.status, m.balance_mtr, m.short_mtr], ['part', 300000, null]);   // open challan: balance at mill, no shortage
  await rec(core.suffixOf(1), 250000, 'close');
  m = (await core.millSummary(yj.db, { id: ch.id }))[0];
  eq([m.received_mtr, m.short_mtr, m.short_bp, m.allowed_mtr, m.excess_mtr, m.dn_amount, m.over], [450000, 50000, 1000, 30000, 20000, 640000, 1]);
  eq(calc.fmtPct(m.short_bp), '10.00%'); eq(calc.fmtRs(m.dn_amount), '6,400.00');
  await core.batch(yj.db, [core.costItem(c, { date: TODAY, ref_type: 'mill_challan', ref_id: ch.id, kind: 'mill', amount: calc.amt(500000, 800), src_type: 'test', src_id: 'mb1' })]);
  const cost = await core.millCost(yj.db, ch.id); eq([cost.greyValue, cost.charges, cost.goodMtr, cost.rate], [16000000, 4000000, 450000, 4444]);
  eq(calc.fmtRate(cost.rate), '44.44');
  eq(yj.q('SELECT rfd_lot_no FROM yj_rfd_receipts WHERE challan_id=? ORDER BY suffix', ch.id).map(r => r.rfd_lot_no.slice(-2)), ['-A', '-B']);
});

// ---------- calculations ----------
await test('calc: shortage, finish cost, interest, due date (spec numbers)', async () => {
  const s = calc.shortage({ sentMtr: 500000, receivedMtr: 450000, allowedBp: 600, sentValue: 16000000 });
  eq([s.shortMtr, s.shortBp, s.excessMtr, s.excessBp, s.dnAmount], [50000, 1000, 20000, 400, 640000]);
  eq(calc.shortage({ sentMtr: 500000, receivedMtr: 480000, allowedBp: 600, sentValue: 16000000 }).dnAmount, 0);
  eq(calc.shortage({ sentMtr: 500000, receivedMtr: 200000, allowedBp: 600, sentValue: 1, closed: false }).shortBp, null);
  eq(calc.finishCostRate({ greyValue: 16000000, charges: 4000000, goodMtr: 450000 }), 4444);
  eq(calc.finishCostRate({ greyValue: 16000000, charges: 4000000, debitNotes: 640000, goodMtr: 450000 }), 4302);
  eq(calc.dueDate('2026-04-01', 90), '2026-06-30');
  eq(calc.interest(10000000, 150, 30), 150000);                                            // Rs 1,00,000, 1.5% a month, 30 days late = Rs 1,500
  const paidDay120 = calc.billInterest({ amount: 10000000, dueDate: calc.dueDate('2026-04-01', 90), monthlyBp: 150, payments: [{ date: calc.addDays('2026-04-01', 120), amount: 10000000 }], asOn: '2026-12-25' });
  eq([paidDay120.interest, paidDay120.daysLate, paidDay120.balance], [150000, 30, 0]);
  const part = calc.billInterest({ amount: 10000000, dueDate: '2026-06-30', monthlyBp: 150, payments: [{ date: '2026-07-10', amount: 4000000 }, { date: '2026-07-30', amount: 6000000 }], asOn: '2026-12-25' });
  eq([part.interest, part.parts.map(p => [p.days, p.amount, p.interest])], [110000, [[10, 10000000, 50000], [20, 6000000, 60000]]]); // part payment on day 100: the rest runs on the lower balance
  eq(calc.billInterest({ amount: 10000000, dueDate: '2026-06-30', monthlyBp: 150, payments: [{ date: '2026-06-01', amount: 10000000 }], asOn: '2026-12-25' }).interest, 0);
});
await test('calc: GST split by state, TDS (194C threshold, Rs 40,000 at 2% = Rs 800; 194Q above Rs 50 lakh), round off', async () => {
  eq(calc.gstSplit({ taxable: 10000000, gstBp: 500, fromState: '24', toState: '24' }), { cgst: 250000, sgst: 250000, igst: 0, tax: 500000, inter: false });
  eq(calc.gstSplit({ taxable: 10000000, gstBp: 500, fromState: '24', toState: '27' }).igst, 500000);
  const r194c = { code: '194C', rate_ind_bp: 100, rate_other_bp: 200, threshold_single: 3000000, threshold_year: 10000000 };
  eq(calc.tds({ base: 4000000, rule: r194c, kind: 'other' }).amount, 80000);
  eq(calc.tds({ base: 4000000, rule: r194c, kind: 'individual' }).amount, 40000);
  eq(calc.tds({ base: 2500000, rule: r194c, kind: 'other' }).applies, false);
  eq(calc.tds({ base: 2500000, rule: r194c, kind: 'other', yearBefore: 8000000 }).amount, 50000);     // year total crosses Rs 1,00,000
  const r194q = { code: '194Q', rate_ind_bp: 10, rate_other_bp: 10, threshold_single: 0, threshold_year: 500000000 };
  eq(calc.tds({ base: 100000000, rule: r194q, yearBefore: 450000000 }).amount, 50000);                // only on the Rs 5 lakh above the limit
  eq(calc.tds({ base: 100000000, rule: r194q, yearBefore: 0 }).applies, false);
  const t = await core.tdsFor(c, { party_id: S.millM1, base: 4000000, date: TODAY }); eq([t.applies, t.section, t.bp, t.amount, t.kind], [true, '194C', 200, 80000, 'other']);
  eq((await core.tdsFor(c, { party_id: S.millM2, base: 4000000, date: TODAY, section: '194C' })).amount, 40000);
  eq(calc.roundOff(1234567), { rounded: 1234600, diff: 33 }); eq(calc.roundOff(1234549), { rounded: 1234500, diff: -49 });
});
await test('calc: money text, Indian grouping, words, dates, GSTIN', async () => {
  eq([calc.toPaise('1,234.50'), calc.toPaise('32'), calc.toPaise(0.1 + 0.2), calc.toPaise('44.445'), calc.toMtr('50.25'), calc.toBp('1.5')], [123450, 3200, 30, 4445, 5025, 150]);
  ok(Number.isNaN(calc.toPaise('abc'))); ok(Number.isNaN(calc.toPaise('')));
  eq([calc.fmtRs(184230000), calc.fmtRs(640000), calc.fmtRs(-12345), calc.fmtMtr(450000), calc.fmtPct(1151)], ['18,42,300.00', '6,400.00', '-123.45', '4,500.00', '11.51%']);
  eq(calc.amountInWords(640000), 'Rupees Six Thousand Four Hundred Only');
  eq(calc.amountInWords(1842300050), 'Rupees One Crore Eighty Four Lakh Twenty Three Thousand and Fifty Paise Only');
  eq([calc.fyOf('2026-12-25'), calc.fyOf('2027-03-31'), calc.fyOf('2027-04-01')], ['2627', '2627', '2728']);
  eq(calc.periodRange('Month', '2026-12-25'), ['2026-12-01', '2026-12-25']); eq(calc.periodRange('This Year', '2026-12-25'), ['2026-04-01', '2026-12-25']);
  eq(calc.periodRange('Last Year', '2026-12-25'), ['2025-04-01', '2026-03-31']); eq(calc.periodRange('Custom', '2026-12-25', '2026-01-01', '2026-01-31'), ['2026-01-01', '2026-01-31']);
  eq([calc.validGstin('24AAAAA0000A1Z5'), calc.validGstin('24AAAA'), calc.stateOfGstin('27AAAAA0008A1Z5'), calc.panOfGstin('24AAACA0003A1Z5'), calc.STATES['24']], [true, false, '27', 'AAACA0003A', 'Gujarat']);
  eq([calc.amt(500000, 3200), calc.pctOf(4000000, 200), calc.rateOf(20000000, 450000), calc.ageBucket(45)], [16000000, 80000, 4444, '31-60']);
});

// ---------- lock, credit, audit, settings ----------
await test('period lock stops a dated entry; settings are read with defaults', async () => {
  await core.checkLock(c, '2026-04-01');
  await core.batch(yj.db, [core.setSetting(c, 'lock_date', '2026-09-30')]);
  const c2 = yj.c(); const e = await throws(() => core.checkLock(c2, '2026-09-30'), /locked/); eq(e.status, 423);
  await core.checkLock(c2, '2026-10-01');
  eq((await core.getSettings(yj.db)).default_interest_bp, 150);
  await core.batch(yj.db, [core.setSetting(c, 'lock_date', '')]);
});
await test('credit check: limit crossed or beyond dhara -> warn or block as per setting', async () => {
  let r = await core.creditCheck(yj.c(), S.custX, 0, '2026-12-25'); eq(r.ok, true); eq(r.used, 6500000);
  r = await core.creditCheck(yj.c(), S.custX, 20000000, '2026-12-25'); eq([r.ok, r.mode, r.over_limit], [false, 'warn', true]);
  await core.batch(yj.db, [core.setSetting(c, 'credit_limit_mode', 'block')]);
  r = await core.creditCheck(yj.c(), S.custX, 0, '2027-06-01'); eq([r.ok, r.mode, r.overdue], [false, 'block', 6500000]);
  await core.batch(yj.db, [core.setSetting(c, 'credit_limit_mode', 'warn')]);
});
await test('audit row and input checks', async () => {
  await core.batch(yj.db, [core.audit(c, { action: 'edit', screen: 'Party Master', tbl: 'yj_parties', row_id: S.custX, old: { credit_days: 90 }, new: { credit_days: 60 } })]);
  const a = yj.q1("SELECT * FROM yj_audit WHERE row_id=?", S.custX); eq(JSON.parse(a.new_json).credit_days, 60); ok(a.by);
  eq(core.V.int({ a: '12' }, 'a'), 12); await throws(async () => core.V.int({ a: 1.5 }, 'a'), /whole number/); await throws(async () => core.V.int({ a: -1 }, 'a'), /range/);
  await throws(async () => core.V.str({}, 'name', { req: true, label: 'Name' }), /Name is needed/); await throws(async () => core.V.date({ d: '2026-02-30' }, 'd'), /not a date/);
  eq(core.V.one({ k: 'grey' }, 'k', ['grey', 'finish']), 'grey'); await throws(async () => core.V.one({ k: 'x' }, 'k', ['grey', 'finish']), /one of/);
});
await test('schema: every table has the four stamp columns or is a known exception; money columns are integers', async () => {
  const tables = yj.q("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'yj_%'").map(r => r.name); ok(tables.length >= 70);
  const noStamp = new Set(['yj_settings', 'yj_audit', 'yj_series', 'yj_year_close']);
  for (const t of tables) { const cols = yj.q(`PRAGMA table_info(${t})`); if (!noStamp.has(t)) for (const k of ['created_by', 'created_at', 'updated_by', 'updated_at']) ok(cols.some(x => x.name === k), t + ' has ' + k);
    for (const x of cols) ok(!/REAL|FLOAT|DOUBLE|NUMERIC/i.test(x.type), t + '.' + x.name + ' must not be a float'); }
});
done();
