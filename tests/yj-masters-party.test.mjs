// YJ tests: masters-party. Made-up data only. Run: node tests/yj-masters-party.test.mjs
import { makeYj, core, calc, test, eq, ok, done, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const glOf = id => yj.q("SELECT * FROM yj_gl WHERE src_type='opening' AND src_id=? ORDER BY dr DESC", id);
const balanced = () => { const t = yj.q1('SELECT COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl'); eq(t.dr, t.cr, 'whole ledger balances'); };
const base = (x = {}) => ({ name: 'Sample Party ' + Math.random().toString(36).slice(2, 8), roles: ['customer'], ...x });

/* ---------- company profile ---------- */
await test('company: read gives the profile, banks and next invoice number', async () => {
  const r = await api('GET', 'company'); eq(r.status, 200);
  eq(r.body.company.id, 'YJ'); eq(r.body.company.gstin, '24AAAAA0000A1Z5');
  ok(r.body.banks.length === 1 && r.body.banks[0].bank_name === 'Sample Bank');
  ok(/^YJ-\d{4}-\d+$/.test(r.body.next_invoice_no), 'next invoice no ' + r.body.next_invoice_no);
});
await test('company: save keeps the fields, takes state and PAN from the GSTIN, writes the edit log', async () => {
  const r = await api('PUT', 'company', { name: 'YAMUNAJI CREATION', code: 'yj', address: 'Shop 1, Sample Market', city: 'Surat', pin: '395002', gstin: '24aaaaa0000a1z5', pan: '', tan: 'SRTA00000A', phone: '00000 00000',
    email: 'accounts@example.invalid', udyam_no: 'udyam-gj-00-0000009', invoice_terms: 'Goods once sold will not be taken back.\nInterest 18% after due date.', jurisdiction: 'Surat', einvoice_user: 'sample_user', state_code: '27' }, 'acc');
  eq(r.status, 200);
  const c = r.body.company; eq(c.state_code, '24'); eq(c.state, 'Gujarat'); eq(c.pan, 'AAAAA0000A'); eq(c.code, 'YJ'); eq(c.udyam_no, 'UDYAM-GJ-00-0000009'); eq(c.jurisdiction, 'Surat');
  ok(c.invoice_terms.includes('Interest 18%'));
  eq((await api('GET', 'company')).body.settings.einvoice_user, 'sample_user');
  ok(yj.q1("SELECT id FROM yj_audit WHERE tbl='yj_company' AND action='edit'"), 'audit row');
});
await test('company: bad GSTIN, PAN that does not match, bad TAN, PIN, email are refused', async () => {
  const good = { name: 'YAMUNAJI CREATION', gstin: '24AAAAA0000A1Z5' };
  eq((await api('PUT', 'company', { ...good, gstin: '24AAAAA0000A1' })).status, 400);
  eq((await api('PUT', 'company', { ...good, pan: 'BBBBB1111B' })).status, 400);
  eq((await api('PUT', 'company', { ...good, tan: 'XX' })).status, 400);
  eq((await api('PUT', 'company', { ...good, pin: '12' })).status, 400);
  eq((await api('PUT', 'company', { ...good, email: 'nope' })).status, 400);
  eq((await api('PUT', 'company', { ...good, name: '' })).status, 400);
  eq((await api('PUT', 'company', { ...good, logo_file: 'f_missing' })).status, 400);
});
await test('company: only owner / accountant can save', async () => {
  eq((await api('PUT', 'company', { name: 'X' }, 'sales')).status, 403);
  eq((await api('PUT', 'company', { name: 'X' }, 'godown')).status, 403);
  eq((await api('PUT', 'company', { name: 'X' }, 'viewer')).status, 403);
  eq((await api('GET', 'company', null, 'outsider')).status, 403);
  eq((await api('GET', 'company', null, 'godown')).body.banks.length, 0, 'godown sees no bank details');
});

/* ---------- party list / search ---------- */
await test('parties: list has roles, broker name, balance and the cards', async () => {
  const r = await api('GET', 'parties'); eq(r.status, 200);
  eq(r.body.rows.length, 10);
  const x = r.body.rows.find(p => p.id === S.custX); eq(x.roles, ['customer']); eq(x.broker_name, 'Sample Broker P'); eq(x.balance, 0); eq(x.credit_limit, 25000000);
  const k = r.body.kpi; eq(k.total, 10); eq(k.customers, 3); eq(k.weavers, 2); eq(k.mills, 2); eq(k.jobbers, 1); eq(k.brokers, 1); eq(k.transports, 1); eq(k.msme, 1);
  eq(k.gstin_missing, 1, 'only Sample Customer Z (broker and transport need no GSTIN)');
});
await test('parties: godown role gets no credit limit, balance or bank details', async () => {
  const r = await api('GET', 'parties', null, 'godown'); eq(r.status, 200);
  const x = r.body.rows.find(p => p.id === S.custX); eq(x.credit_limit, undefined); eq(x.balance, undefined); eq(x.interest_bp, undefined); eq(x.name, 'Sample Customer X');
  const s = await api('GET', 'parties/search?q=customer', null, 'godown'); eq(s.body.rows[0].credit_limit, undefined);
});
await test('party search: by text, role list, id, limit; inactive only with all=1', async () => {
  let r = await api('GET', 'parties/search?q=sample%20c&role=customer'); eq(r.status, 200); eq(r.body.rows.map(p => p.name), ['Sample Customer X', 'Sample Customer Y', 'Sample Customer Z']);
  r = await api('GET', 'parties/search?role=mill,jobber'); eq(r.body.rows.length, 3);
  r = await api('GET', 'parties/search?q=27AAAAA0008'); eq(r.body.rows.map(p => p.id), [S.custY]); eq(r.body.rows[0].roles, ['customer']); eq(r.body.rows[0].state_code, '27');
  r = await api('GET', 'parties/search?q=mill&limit=1'); eq(r.body.rows.length, 1); eq(r.body.rows[0].name, 'Sample Mill M1');
  r = await api('GET', 'parties/search?id=' + S.brokerP); eq(r.body.rows.length, 1);
  r = await api('GET', 'parties/search?q=M1'); eq(r.body.rows[0].id, S.millM1);
  r = await api('GET', 'parties/search?q=100%25'); eq(r.body.rows.length, 0, 'percent sign is plain text');
  eq((await api('GET', 'parties/search?role=nobody')).status, 400);
  await api('POST', `parties/${S.transT}/active`, { active: 0 });
  eq((await api('GET', 'parties/search?role=transport')).body.rows.length, 0);
  eq((await api('GET', 'parties/search?role=transport&all=1')).body.rows.length, 1);
  await api('POST', `parties/${S.transT}/active`, { active: 1 });
  r = await api('GET', 'parties/search?q=cust', null, 'viewer'); eq(r.status, 200);
});

/* ---------- create / edit ---------- */
let newCust;
await test('new party: GSTIN gives state and PAN, defaults filled, ledger account is the party id, audit written', async () => {
  const r = await api('POST', 'parties', { name: '  Sample   Customer Q ', roles: ['customer', 'weaver'], gstin: '27aaapa1111a1z5', state_code: '24', phone: '00000 11111', city: 'Sample City', credit_days: 45, interest_on: 1, interest_bp: 150,
    credit_limit: 50000000, broker_id: S.brokerP, brokerage_bp: 100, bank_name: 'Sample Bank', bank_ac: '0000 1111 2222', bank_ifsc: 'samp0000001' }, 'acc');
  eq(r.status, 200); newCust = r.body.id;
  const p = yj.q1('SELECT * FROM yj_parties WHERE id=?', newCust);
  eq(p.name, 'Sample Customer Q'); eq(p.state_code, '27'); eq(p.state, 'Maharashtra'); eq(p.pan, 'AAAPA1111A'); eq(p.tds_kind, 'individual'); eq(p.is_customer, 1); eq(p.is_weaver, 1); eq(p.is_mill, 0);
  eq(p.credit_days, 45); eq(p.interest_bp, 150); eq(p.credit_limit, 50000000); eq(p.bank_ac, '000011112222'); eq(p.bank_ifsc, 'SAMP0000001'); eq(p.active, 1); eq(p.msme_agreement, 1);
  ok(yj.q1("SELECT id FROM yj_audit WHERE tbl='yj_parties' AND row_id=? AND action='add'", newCust));
  const b = await api('GET', 'boot'); ok(b.body.parties.find(x => x.id === newCust && x.roles.includes('weaver')), 'the pickers see it');
  eq(await core.partyBalance(yj.db, newCust), 0);
  const g = await core.gstFor(yj.c(), newCust, 100000, 500); eq(g.igst, 5000, 'other state: IGST'); eq(g.cgst, 0);
});
await test('new party: checks', async () => {
  const bad = async (x, st = 400) => { const r = await api('POST', 'parties', base(x)); eq(r.status, st, JSON.stringify(x) + ' -> ' + JSON.stringify(r.body)); return r; };
  await bad({ name: '' }); await bad({ roles: [] }); await bad({ roles: ['king'] });
  await bad({ gstin: '24AAAAA0000' }); await bad({ gstin: '99AAAAA1234A1Z5' });
  await bad({ gstin: '24AAAAA1234A1Z5', pan: 'BBBBB1234B' }); await bad({ pan: 'ABC' });
  await bad({ state_code: '99' }); await bad({ pin: '3950' }); await bad({ phone: '123' }); await bad({ email: 'x@' });
  await bad({ credit_days: 400 }); await bad({ credit_days: 1.5 }); await bad({ interest_bp: 1500 }); await bad({ credit_limit: -5 });
  await bad({ broker_id: S.custX }); await bad({ broker_id: 'P_nobody' }); await bad({ transporter_id: S.custX });
  await bad({ udyam_no: 'UDYAM-1' }); await bad({ tds_section: '999Z' }); await bad({ tds_kind: 'firm' }); await bad({ allowed_shortage_bp: 6000 });
  await bad({ bank_ifsc: 'ABC' }); await bad({ bank_ac: '12' });
  const d = await bad({ gstin: '24AAAAA0007A1Z5' }, 409); ok(d.body.error.message.includes('Sample Customer X'));
  await bad({ name: 'sample customer z' }, 409);
  eq(yj.q('SELECT id FROM yj_parties').length, 11, 'nothing was saved by the refused calls');
});
await test('new party: roles; viewer, godown and sales cannot save', async () => {
  for (const who of ['viewer', 'godown', 'sales']) eq((await api('POST', 'parties', base(), who)).status, 403, who);
  eq((await api('POST', 'parties', base(), 'outsider')).status, 403);
});
await test('defaults: interest on with no % takes the setting; udyam no sets the MSME flag; no GSTIN = company state', async () => {
  const r = await api('POST', 'parties', base({ interest_on: 1, udyam_no: 'UDYAM-GJ-00-0000123', msme_agreement: 0 })); eq(r.status, 200);
  const p = yj.q1('SELECT * FROM yj_parties WHERE id=?', r.body.id), s = await core.getSettings(yj.db);
  eq(p.interest_bp, s.default_interest_bp); eq(p.credit_days, s.default_credit_days); eq(p.msme, 1); eq(p.msme_agreement, 0); eq(p.state_code, '24'); eq(p.gstin, null);
  const r2 = await api('POST', 'parties', base({ roles: ['weaver'] })); eq(yj.q1('SELECT credit_days FROM yj_parties WHERE id=?', r2.body.id).credit_days, 0);
});
await test('edit party: changes are saved with an edit log of only what changed; stale save is refused', async () => {
  const g = await api('GET', 'parties/' + newCust); eq(g.status, 200); eq(g.body.used, false); eq(g.body.party.broker_name, 'Sample Broker P');
  const p = g.body.party;
  const r = await api('PUT', 'parties/' + newCust, { ...p, credit_days: 60, credit_limit: 75000000 }); eq(r.status, 200);
  const n = yj.q1('SELECT * FROM yj_parties WHERE id=?', newCust); eq(n.credit_days, 60); eq(n.credit_limit, 75000000); eq(n.gstin, '27AAAPA1111A1Z5'); eq(n.is_weaver, 1);
  const a = yj.q1("SELECT * FROM yj_audit WHERE tbl='yj_parties' AND row_id=? AND action='edit' ORDER BY at DESC", newCust);
  eq(JSON.parse(a.new_json), { credit_days: 60, credit_limit: 75000000 }); eq(JSON.parse(a.old_json), { credit_days: 45, credit_limit: 50000000 });
  yj.db.raw.prepare('UPDATE yj_parties SET updated_at = updated_at + 5 WHERE id=?').run(newCust);
  eq((await api('PUT', 'parties/' + newCust, { ...p, updated_at: r.body.party.updated_at, credit_days: 10 })).status, 409);
  eq((await api('PUT', 'parties/P_none', base())).status, 404);
  eq((await api('PUT', 'parties/' + newCust, { ...p, updated_at: undefined, gstin: '24AAAAA0007A1Z5', pan: '' })).status, 409, 'GSTIN of another party');
  eq((await api('PUT', 'parties/' + S.brokerP, { name: 'Sample Broker P', roles: ['broker'], broker_id: S.brokerP })).status, 400, 'own broker');
});

/* ---------- process rates ---------- */
await test('process rates: saved with the party, replaced as a set, only for mill / jobber', async () => {
  const p = (await api('GET', 'parties/' + S.millM1)).body; eq(p.rates.length, 1); eq(p.rates[0].process_name, 'RFD'); eq(p.rates[0].rate, 800);
  let r = await api('PUT', 'parties/' + S.millM1, { ...p.party, rates: [{ process_id: S.procRfd, rate: 850, basis: 'finish' }, { process_id: S.procPrint, rate: 1250 }] }); eq(r.status, 200);
  eq(yj.q('SELECT process_id, rate, basis FROM yj_party_rates WHERE party_id=? ORDER BY rate', S.millM1), [{ process_id: S.procRfd, rate: 850, basis: 'finish' }, { process_id: S.procPrint, rate: 1250, basis: 'grey' }]);
  r = await api('PUT', 'party-rates/' + S.millM1, { rates: [{ process_id: S.procRfd, rate: 800, basis: 'grey' }] }, 'acc'); eq(r.status, 200); eq(r.body.rows.length, 1);
  eq((await api('GET', 'party-rates?party_id=' + S.millM1)).body.rows[0].rate, 800);
  eq((await api('GET', 'party-rates?process_id=' + S.procRfd)).body.rows[0].party_name, 'Sample Mill M1');
  eq((await api('GET', 'party-rates?party_id=' + S.millM1, null, 'godown')).body.rows[0].rate, undefined, 'godown sees no rate');
  eq((await api('PUT', 'party-rates/' + S.millM1, { rates: [{ process_id: S.procRfd, rate: 800 }, { process_id: S.procRfd, rate: 900 }] })).status, 400, 'twice');
  eq((await api('PUT', 'party-rates/' + S.millM1, { rates: [{ process_id: S.procRfd, rate: 0 }] })).status, 400);
  eq((await api('PUT', 'party-rates/' + S.millM1, { rates: [{ process_id: 'PR_none', rate: 5 }] })).status, 400);
  eq((await api('PUT', 'party-rates/' + S.custX, { rates: [{ process_id: S.procRfd, rate: 800 }] })).status, 400, 'customer has no process rates');
  eq((await api('PUT', 'party-rates/' + S.millM1, { rates: [] }, 'sales')).status, 403);
  eq(yj.q('SELECT id FROM yj_party_rates WHERE party_id=?', S.millM1).length, 1);
});

/* ---------- opening balance (bill-wise, posted to the ledger) ---------- */
let opCust, opBills;
await test('opening bills of a customer: bills register + balanced ledger entry, due date = date + dhara', async () => {
  const r = await api('POST', 'parties', base({ name: 'Sample Customer Opening', credit_days: 30, interest_on: 1, interest_bp: 150, broker_id: S.brokerP,
    openings: [{ bill_no: 'OLD-101', date: '2026-03-10', amount: 12345678 }, { bill_no: 'OLD-102', date: '2026-03-20', amount: 5000000, due_date: '2026-05-31' }] }));
  eq(r.status, 200); opCust = r.body.id;
  const bills = yj.q("SELECT * FROM yj_bills WHERE party_id=? AND doc_type='opening' ORDER BY doc_no", opCust); opBills = bills;
  eq(bills.length, 2); eq(bills[0].side, 'R'); eq(bills[0].amount, 12345678); eq(bills[0].due_date, '2026-04-09'); eq(bills[0].credit_days, 30); eq(bills[0].interest_bp, 150); eq(bills[0].broker_id, S.brokerP); eq(bills[0].doc_id, bills[0].id);
  eq(bills[1].due_date, '2026-05-31'); eq(bills[1].credit_days, 72);
  const gl = glOf(bills[0].id); eq(gl.length, 2);
  eq([gl[0].ledger_id, gl[0].party_id, gl[0].dr, gl[0].cr], [core.LED.DEBTORS, opCust, 12345678, 0]); eq([gl[1].ledger_id, gl[1].party_id, gl[1].dr, gl[1].cr], [core.LED.SUSPENSE, null, 0, 12345678]);
  eq(gl[0].vtype, 'Opening'); eq(gl[0].vno, 'OLD-101'); eq(gl[0].date, '2026-03-10'); eq(gl[0].fy, '2526');
  eq(await core.partyBalance(yj.db, opCust), 17345678); balanced();
  const out = await core.outstanding(yj.db, { side: 'R', party_id: opCust, asOn: '2026-06-30' });
  eq(out.length, 2); eq(out.reduce((t, b) => t + b.pending, 0), 17345678);
  const b1 = out.find(b => b.doc_no === 'OLD-101'); eq(b1.over_days, 82); eq(b1.interest, calc.interest(12345678, 150, 82), 'interest = overdue x (monthly % / 30) x days after due date');
  const g = (await api('GET', 'parties/' + opCust)).body; eq(g.openings.length, 2); eq(g.openings[0].bill_no, 'OLD-101'); eq(g.openings[0].paid, 0); eq(g.used, true); eq(g.party.balance, 17345678);
  const l = (await api('GET', 'parties')).body.rows.find(p => p.id === opCust); eq(l.balance, 17345678); eq(l.opening, 17345678);
});
await test('opening bills of a weaver are payable: Suspense Dr, Creditors Cr; no interest', async () => {
  const r = await api('POST', 'parties', base({ name: 'Sample Weaver Opening', roles: ['weaver'], credit_days: 45, openings: [{ bill_no: 'W-9', date: '2026-03-31', amount: 9900050 }] })); eq(r.status, 200);
  const b = yj.q1("SELECT * FROM yj_bills WHERE party_id=? AND doc_type='opening'", r.body.id); eq(b.side, 'P'); eq(b.due_date, '2026-05-15'); eq(b.interest_bp, 0); eq(b.broker_id, null);
  const gl = glOf(b.id); eq([gl[0].ledger_id, gl[0].party_id, gl[0].dr], [core.LED.SUSPENSE, null, 9900050]); eq([gl[1].ledger_id, gl[1].party_id, gl[1].cr], [core.LED.CREDITORS, r.body.id, 9900050]);
  eq(await core.partyBalance(yj.db, r.body.id), -9900050); balanced();
  eq((await core.outstanding(yj.db, { side: 'P', party_id: r.body.id }))[0].pending, 9900050);
});
await test('opening bills: checks', async () => {
  const bad = async (o, st = 400) => { const r = await api('POST', 'parties', base({ openings: [o] })); eq(r.status, st, JSON.stringify(o) + ' -> ' + JSON.stringify(r.body)); };
  await bad({ bill_no: '', date: '2026-03-10', amount: 100 }); await bad({ bill_no: 'A', date: '', amount: 100 }); await bad({ bill_no: 'A', date: '2026-03-10', amount: 0 });
  await bad({ bill_no: 'A', date: '2026-03-10', amount: 10.5 }); await bad({ bill_no: 'A', date: '2026-03-10', amount: 100, side: 'X' });
  await bad({ bill_no: 'A', date: '2026-03-10', amount: 100, due_date: '2026-03-01' }); await bad({ bill_no: 'A', date: calc.addDays(TODAY, 1), amount: 100 });
  const r = await api('POST', 'parties', base({ openings: [{ bill_no: 'A', date: '2026-03-10', amount: 100 }, { bill_no: 'a', date: '2026-03-11', amount: 100 }] })); eq(r.status, 400, 'same bill twice');
  eq(yj.q("SELECT id FROM yj_bills WHERE doc_type='opening'").length, 3, 'refused saves wrote nothing'); balanced();
});
await test('edit opening bills: change re-posts, remove reverses bill and ledger, untouched rows stay', async () => {
  const g = (await api('GET', 'parties/' + opCust)).body, [o1, o2] = g.openings, before = glOf(o2.id).map(x => x.id);
  let r = await api('PUT', 'parties/' + opCust, { ...g.party, openings: [{ ...o1, amount: 10000000, side: 'R' }, o2, { bill_no: 'OLD-103', date: '2026-03-25', amount: 250000, side: 'P' }] });
  eq(r.status, 200);
  eq(yj.q1('SELECT amount FROM yj_bills WHERE id=?', o1.id).amount, 10000000);
  const gl = glOf(o1.id); eq(gl.length, 2); eq(gl[0].dr, 10000000); eq(gl[1].cr, 10000000);
  eq(glOf(o2.id).map(x => x.id), before, 'unchanged bill is not re-posted');
  eq(await core.partyBalance(yj.db, opCust), 10000000 + 5000000 - 250000); balanced();
  const a = yj.q1("SELECT note FROM yj_audit WHERE tbl='yj_parties' AND row_id=? ORDER BY at DESC, rowid DESC", opCust); ok(a.note.includes('1 added, 1 changed, 0 removed'), a.note);
  // remove the new one
  const g2 = (await api('GET', 'parties/' + opCust)).body, o3 = g2.openings.find(o => o.bill_no === 'OLD-103');
  r = await api('PUT', 'parties/' + opCust, { ...g2.party, openings: g2.openings.filter(o => o.id !== o3.id) }); eq(r.status, 200);
  eq(yj.q1('SELECT cancelled FROM yj_bills WHERE id=?', o3.id).cancelled, 1); eq(glOf(o3.id).length, 0);
  eq(await core.partyBalance(yj.db, opCust), 15000000); balanced();
  eq((await core.outstanding(yj.db, { party_id: opCust })).length, 2);
  // a save without `openings` leaves them alone
  const g3 = (await api('GET', 'parties/' + opCust)).body;
  r = await api('PUT', 'parties/' + opCust, { ...g3.party, notes: 'checked' }); eq(r.status, 200); eq(await core.partyBalance(yj.db, opCust), 15000000);
  r = await api('PUT', 'parties/' + opCust, { ...g2.party, notes: 'stale' }); eq(r.status, 409, 'a save with an old copy of the party is refused');
  // unknown id
  r = await api('PUT', 'parties/' + opCust, { ...g2.party, openings: [{ id: 'ob_gone', bill_no: 'Z', date: '2026-03-01', amount: 5 }] }); eq(r.status, 409);
});
await test('opening bill with a receipt against it: cannot be removed, flipped or cut below what is adjusted', async () => {
  const g = (await api('GET', 'parties/' + opCust)).body, o1 = g.openings[0], c = yj.c();
  await core.batch(yj.db, [core.alloc(c, { bill_id: o1.id, date: '2026-04-15', kind: 'payment', amount: 4000000, src_type: 'voucher', src_id: 'v_test1', src_no: 'RC-T1' })]);
  const g2 = (await api('GET', 'parties/' + opCust)).body; eq(g2.openings[0].paid, 4000000);
  eq((await api('PUT', 'parties/' + opCust, { ...g2.party, openings: [g2.openings[1]] })).status, 409, 'remove');
  eq((await api('PUT', 'parties/' + opCust, { ...g2.party, openings: [{ ...g2.openings[0], side: 'P' }, g2.openings[1]] })).status, 409, 'flip');
  eq((await api('PUT', 'parties/' + opCust, { ...g2.party, openings: [{ ...g2.openings[0], amount: 3999999 }, g2.openings[1]] })).status, 409, 'below adjusted');
  eq((await api('PUT', 'parties/' + opCust, { ...g2.party, openings: [{ ...g2.openings[0], amount: 4000000 }, g2.openings[1]] })).status, 200, 'down to the adjusted amount is fine');
  eq(await core.billPending(yj.db, o1.id), 0); balanced();
});
await test('opening bills respect the period lock', async () => {
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '2026-03-31')]);
  eq((await api('POST', 'parties', base({ openings: [{ bill_no: 'L1', date: '2026-03-10', amount: 100 }] }))).status, 423);
  const g = (await api('GET', 'parties/' + opCust)).body;
  eq((await api('PUT', 'parties/' + opCust, { ...g.party, openings: [g.openings[0]] })).status, 423, 'removing a locked opening bill');
  eq((await api('PUT', 'parties/' + opCust, { ...g.party, openings: g.openings, notes: 'ok' })).status, 200, 'no change to the bills: allowed');
  eq((await api('POST', 'parties', base({ openings: [{ bill_no: 'L2', date: '2026-04-02', amount: 100 }] }))).status, 200);
  await core.batch(yj.db, [core.setSetting(yj.c(), 'lock_date', '')]); balanced();
});

/* ---------- deactivate / delete ---------- */
await test('deactivate keeps the party but hides it from pickers; delete only when nothing is in its name', async () => {
  eq((await api('DELETE', 'parties/' + opCust)).status, 409, 'has ledger entries');
  eq((await api('DELETE', 'parties/' + S.brokerP)).status, 409, 'is the default broker of a customer');
  await yj.fx.lot({ weaver_id: S.weaverA });
  eq((await api('DELETE', 'parties/' + S.weaverA)).status, 409, 'has a grey lot');
  let r = await api('POST', `parties/${opCust}/active`, { active: 0 }, 'acc'); eq(r.status, 200); eq(r.body.active, 0);
  eq(yj.q1('SELECT active FROM yj_parties WHERE id=?', opCust).active, 0);
  eq((await api('GET', 'parties/search?q=Sample%20Customer%20Opening')).body.rows.length, 0);
  ok(yj.q1("SELECT id FROM yj_audit WHERE row_id=? AND note='Deactivated'", opCust));
  eq((await api('POST', `parties/${opCust}/active`, { active: 1 })).body.active, 1);
  eq((await api('POST', `parties/${opCust}/active`, { active: 0 }, 'sales')).status, 403);
  const n = await api('POST', 'parties', base({ roles: ['mill'], rates: [{ process_id: S.procRfd, rate: 700 }] }));
  eq((await api('DELETE', 'parties/' + n.body.id, null, 'sales')).status, 403);
  r = await api('DELETE', 'parties/' + n.body.id); eq(r.status, 200);
  eq(yj.q1('SELECT id FROM yj_parties WHERE id=?', n.body.id), null); eq(yj.q('SELECT id FROM yj_party_rates WHERE party_id=?', n.body.id).length, 0);
  ok(yj.q1("SELECT id FROM yj_audit WHERE row_id=? AND action='delete'", n.body.id));
  eq((await api('DELETE', 'parties/' + n.body.id)).status, 404);
});

/* ---------- Excel import / export ---------- */
await test('import: check first (dry), then save; new and existing parties, opening bills posted, bad lines reported', async () => {
  const rows = [
    { Name: 'Sample Broker Imp', Roles: 'Broker', Phone: '0000022222', 'Brokerage %': '1.25' },
    { Name: 'Sample Customer Imp', Roles: 'Customer, Weaver', GSTIN: '27aaaca2222a1z5', City: 'Sample City', 'Dhara Days': '60', 'Interest % per Month': '1.5', 'Credit Limit': '2,50,000.50', 'Default Broker': 'sample broker imp',
      'Opening Bill No': 'IMP-1', 'Opening Date': '15-03-2026', 'Opening Amount': '1,00,000.00', 'Opening Dr/Cr': 'Dr' },
    { Name: 'Sample Customer Imp', GSTIN: '27AAACA2222A1Z5', 'Opening Bill No': 'IMP-2', 'Opening Date': '2026-03-20', 'Opening Amount': 2500.5, 'Opening Dr/Cr': 'Dr', 'Opening Due Date': '20/06/2026' },
    { Name: 'Sample Mill Imp', Roles: 'Mill', 'State Code': '8', 'Allowed Shortage %': '5', MSME: 'Y', 'TDS Section': '194c', 'Opening Amount': '500', 'Opening Date': '31-03-2026' },
    { Name: 'Sample Customer Z', 'Dhara Days': 75, Phone: '0000033333' },
    { Name: 'Sample Bad One', Roles: 'Customer', GSTIN: '24XX' },
    { Name: 'Sample Bad Two', Roles: 'Emperor' },
    { Name: '', Roles: 'Customer', City: 'Nowhere' },
    { Name: 'Sample Bad Three', Roles: 'Customer', 'Default Broker': 'Nobody Here' },
    { Name: 'Sample Bad Four', Roles: 'Customer', 'Opening Amount': '100', 'Opening Date': 'soon' },
    {}
  ];
  const before = yj.q('SELECT id FROM yj_parties').length;
  let r = await api('POST', 'parties/import', { rows, dry: 1 }, 'acc'); eq(r.status, 200);
  eq([r.body.added, r.body.updated, r.body.openings, r.body.errors.length], [3, 1, 3, 5], JSON.stringify(r.body.errors));
  eq(r.body.errors.map(e => e.row), [7, 8, 9, 10, 11]); ok(r.body.errors[0].message.includes('GSTIN'));
  eq(yj.q('SELECT id FROM yj_parties').length, before, 'dry run saves nothing');
  r = await api('POST', 'parties/import', { rows }, 'acc'); eq(r.status, 200); eq([r.body.added, r.body.updated, r.body.openings], [3, 1, 3]);
  // "Sample Bad Four" has a good party line and a bad opening date: the whole line is refused
  eq(yj.q1("SELECT id FROM yj_parties WHERE name='Sample Bad Four'"), null);
  eq(yj.q('SELECT id FROM yj_parties').length, before + 3);
  const cu = yj.q1("SELECT * FROM yj_parties WHERE name='Sample Customer Imp'"), br = yj.q1("SELECT * FROM yj_parties WHERE name='Sample Broker Imp'");
  eq(cu.gstin, '27AAACA2222A1Z5'); eq(cu.state_code, '27'); eq(cu.pan, 'AAACA2222A'); eq(cu.is_weaver, 1); eq(cu.credit_days, 60); eq(cu.interest_on, 1); eq(cu.interest_bp, 150); eq(cu.credit_limit, 25000050); eq(cu.broker_id, br.id); eq(br.brokerage_bp, 125);
  const ob = yj.q("SELECT doc_no, doc_date, due_date, amount, side, interest_bp FROM yj_bills WHERE party_id=? AND doc_type='opening' ORDER BY doc_no", cu.id);
  eq(ob, [{ doc_no: 'IMP-1', doc_date: '2026-03-15', due_date: '2026-05-14', amount: 10000000, side: 'R', interest_bp: 150 }, { doc_no: 'IMP-2', doc_date: '2026-03-20', due_date: '2026-06-20', amount: 250050, side: 'R', interest_bp: 150 }]);
  eq(await core.partyBalance(yj.db, cu.id), 10250050);
  const ml = yj.q1("SELECT * FROM yj_parties WHERE name='Sample Mill Imp'"); eq(ml.state_code, '08'); eq(ml.state, 'Rajasthan'); eq(ml.allowed_shortage_bp, 500); eq(ml.msme, 1); eq(ml.tds_section, '194C');
  eq(await core.partyBalance(yj.db, ml.id), -50000, 'a mill opening is payable');
  const z = yj.q1('SELECT * FROM yj_parties WHERE id=?', S.custZ); eq(z.credit_days, 75); eq(z.phone, '0000033333'); eq(z.is_customer, 1, 'cells left empty keep the old value');
  balanced();
  // the same file again: nothing new, opening bills are not doubled
  r = await api('POST', 'parties/import', { rows }, 'acc'); eq([r.body.added, r.body.updated, r.body.openings], [0, 4, 0]);
  eq(await core.partyBalance(yj.db, cu.id), 10250050); balanced();
  eq((await api('POST', 'parties/import', { rows }, 'sales')).status, 403);
  eq((await api('POST', 'parties/import', { rows: [] })).status, 400);
});
await test('import: a line failing on its opening bill saves nothing for that line', async () => {
  const r = await api('POST', 'parties/import', { rows: [{ Name: 'Sample Half Line', Roles: 'Customer', 'Opening Amount': '100', 'Opening Date': 'soon' }] });
  eq(r.body.errors.length, 1); eq(r.body.added, 0);
  eq(yj.q1("SELECT id FROM yj_parties WHERE name='Sample Half Line'"), null);
});
await test('export: one line per party (per opening bill), same columns the import reads, round trip changes nothing', async () => {
  const r = await api('GET', 'parties/export'); eq(r.status, 200);
  const { head, body } = r.body; eq(head[0], 'Name'); eq(head.length, body[0].length);
  const col = n => head.indexOf(n), line = body.filter(b => b[0] === 'Sample Customer Imp');
  eq(line.length, 2); eq(line[0][col('Roles')], 'Customer, Weaver'); eq(line[0][col('Credit Limit')], '250000.50'); eq(line[0][col('Interest % per Month')], '1.50'); eq(line[0][col('Default Broker')], 'Sample Broker Imp');
  eq([line[1][col('Opening Bill No')], line[1][col('Opening Date')], line[1][col('Opening Amount')], line[1][col('Opening Dr/Cr')], line[1][col('Opening Due Date')]], ['IMP-2', '2026-03-20', '2500.50', 'Dr', '2026-06-20']);
  const snap = () => JSON.stringify(yj.q('SELECT id, name, is_customer, is_weaver, is_mill, is_jobber, is_broker, is_transport, gstin, pan, state_code, credit_days, interest_on, interest_bp, credit_limit, broker_id, brokerage_bp, msme, udyam_no, msme_agreement, tds_section, tds_kind, allowed_shortage_bp, bank_ac, active FROM yj_parties ORDER BY id'));
  const rows = body.map(b => Object.fromEntries(head.map((h, i) => [h, b[i]])));
  // the first import of the export normalises the seed parties (PAN from GSTIN, TDS type); after that a round trip changes nothing
  let im = await api('POST', 'parties/import', { rows }); eq(im.status, 200); eq(im.body.errors, []);
  const s1 = snap(), bills = yj.q("SELECT COUNT(*) AS n FROM yj_bills WHERE doc_type='opening'")[0].n;
  im = await api('POST', 'parties/import', { rows }); eq(im.status, 200); eq(im.body.errors, []); eq(im.body.added, 0); eq(im.body.openings, 0);
  eq(snap(), s1); eq(yj.q("SELECT COUNT(*) AS n FROM yj_bills WHERE doc_type='opening'")[0].n, bills); balanced();
  eq((await api('GET', 'parties/export', null, 'godown')).status, 403);
});

await test('no route clash and the foundation seed is still whole', async () => {
  const idx = await import('../yj/index.js'); eq(idx.ROUTE_CLASHES.filter(x => /compan|part/.test(x)), []);
  eq((await api('GET', 'boot')).status, 200);
});

done();
