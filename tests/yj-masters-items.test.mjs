// YJ tests: masters-items. Made-up data only. Run: node tests/yj-masters-items.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api, S } = yj;
const audits = (tbl, id) => yj.q('SELECT * FROM yj_audit WHERE tbl=? AND row_id=? ORDER BY at', tbl, id);

/* ---------- qualities ---------- */
let qid;
await test('quality: add takes GST % from the HSN list, writes an audit row, shows in boot', async () => {
  const r = await api('POST', 'qualities', { name: '  Sample  Quality 60x60 ', width: '44"', hsn: '5208', unit: 'mtr' });
  eq(r.status, 200); qid = r.body.id;
  const q = yj.q1('SELECT * FROM yj_qualities WHERE id=?', qid);
  eq(q.name, 'Sample Quality 60x60'); eq(q.gst_bp, 500); eq(q.unit, 'MTR'); eq(q.hsn, '5208'); eq(q.active, 1);
  eq(audits('yj_qualities', qid).length, 1);
  const b = await api('GET', 'boot'); ok(b.body.qualities.some(x => x.id === qid));
});
await test('quality: same name twice is refused (capital / small letters count as the same)', async () => {
  const r = await api('POST', 'qualities', { name: 'SAMPLE quality 60X60' }); eq(r.status, 409);
  const e = await api('PUT', 'qualities/' + S.q2, { name: 'sample quality 60x60' }); eq(e.status, 409);
});
await test('quality: validation (name, HSN digits, GST range, unit, unknown id)', async () => {
  eq((await api('POST', 'qualities', { name: '' })).status, 400);
  eq((await api('POST', 'qualities', { name: 'Sample Q bad hsn', hsn: '52A8' })).status, 400);
  eq((await api('POST', 'qualities', { name: 'Sample Q bad hsn2', hsn: '520' })).status, 400);
  eq((await api('POST', 'qualities', { name: 'Sample Q bad gst', gst_bp: 2900 })).status, 400);
  eq((await api('POST', 'qualities', { name: 'Sample Q bad gst2', gst_bp: 5.5 })).status, 400);
  eq((await api('POST', 'qualities', { name: 'Sample Q bad unit', unit: 'BOX' })).status, 400);
  eq((await api('PUT', 'qualities/q_nope', { name: 'X' })).status, 404);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_qualities WHERE name LIKE 'Sample Q bad%'").n, 0);
});
await test('quality: edit keeps old and new in the audit; a new HSN is added to the HSN list', async () => {
  const r = await api('PUT', 'qualities/' + qid, { name: 'Sample Quality 60x60', width: '58"', hsn: '540752', gst_bp: 1200, unit: 'MTR' }, 'acc'); eq(r.status, 200);
  const q = yj.q1('SELECT * FROM yj_qualities WHERE id=?', qid); eq(q.width, '58"'); eq(q.gst_bp, 1200); eq(q.hsn, '540752');
  const h = yj.q1("SELECT * FROM yj_hsn WHERE hsn='540752'"); eq(h.gst_bp, 1200);
  const a = audits('yj_qualities', qid); eq(a.length, 2); eq(JSON.parse(a[1].old_json).gst_bp, 500); eq(JSON.parse(a[1].new_json).gst_bp, 1200);
});
await test('quality: deactivate and activate; list gives the use count', async () => {
  eq((await api('POST', 'qualities/' + qid + '/active', {})).status, 400);
  eq((await api('POST', 'qualities/' + qid + '/active', { active: 0 })).status, 200); eq(yj.q1('SELECT active FROM yj_qualities WHERE id=?', qid).active, 0);
  eq((await api('POST', 'qualities/' + qid + '/active', { active: 1 })).status, 200); eq(yj.q1('SELECT active FROM yj_qualities WHERE id=?', qid).active, 1);
  await yj.fx.lot({});
  const l = await api('GET', 'qualities'); eq(l.status, 200); ok(l.body.rows.some(r => r.used > 0)); eq(l.body.rows.find(r => r.id === qid).used, 0);
});
await test('roles: viewer, sales and godown cannot change masters; outsider gets nothing', async () => {
  eq((await api('POST', 'qualities', { name: 'Sample Q viewer' }, 'viewer')).status, 403);
  eq((await api('POST', 'qualities', { name: 'Sample Q sales' }, 'sales')).status, 403);
  eq((await api('POST', 'colours', { name: 'Sample Shade godown' }, 'godown')).status, 403);
  eq((await api('PUT', 'series/invoice', { next: 5 }, 'acc')).status, 403);
  ok((await api('GET', 'qualities', null, 'outsider')).status >= 400);
  eq((await api('GET', 'qualities', null, 'viewer')).status, 200);
});

/* ---------- units and grades ---------- */
await test('units: default list, owner changes it, a unit in use cannot be removed; grades are the four fixed words', async () => {
  const g = await api('GET', 'qualities/units'); eq(g.body.units.join(), 'MTR,YARD,KG,PCS'); eq(g.body.grades.map(x => x.id).join(), 'fresh,second,damage,cut');
  eq((await api('PUT', 'qualities/units', { units: ['mtr', 'taka', 'MTR'] }, 'acc')).status, 403);
  const r = await api('PUT', 'qualities/units', { units: ['mtr', 'taka', 'MTR'] }); eq(r.status, 200); eq(r.body.units.join(), 'MTR,TAKA');
  eq((await api('POST', 'qualities', { name: 'Sample Q taka', unit: 'TAKA' })).status, 200);
  eq((await api('PUT', 'qualities/units', { units: ['MTR'] })).status, 409);
  eq((await api('PUT', 'qualities/units', { units: [] })).status, 400);
  eq((await api('PUT', 'qualities/units', { units: ['bad unit!'] })).status, 400);
  ok((await api('GET', 'boot')).body.settings.units.includes('TAKA'));
});

/* ---------- colours, designs ---------- */
await test('colour: add, duplicate, edit, deactivate', async () => {
  const r = await api('POST', 'colours', { name: 'Sample Shade 11' }); eq(r.status, 200);
  eq((await api('POST', 'colours', { name: 'sample shade 11' })).status, 409);
  eq((await api('PUT', 'colours/' + r.body.id, { name: 'Sample Shade 12' })).status, 200);
  eq((await api('PUT', 'colours/' + r.body.id, { name: yj.q1('SELECT name FROM yj_colours WHERE id=?', S.colBlue).name })).status, 409);
  eq((await api('POST', 'colours/' + r.body.id + '/active', { active: 0 })).status, 200);
  const row = yj.q1('SELECT * FROM yj_colours WHERE id=?', r.body.id); eq(row.name, 'Sample Shade 12'); eq(row.active, 0);
  eq(audits('yj_colours', r.body.id).length, 3);
});
await test('design: add with a photo, design no is unique, a photo id that does not exist is refused', async () => {
  const f = await api('POST', 'files', { name: 'd.png', mime: 'image/png', data: 'iVBORw0KGgo=', ref_type: 'design' }); eq(f.status, 200);
  const r = await api('POST', 'designs', { design_no: 'SD-9001', name: 'Sample Butta', photo_file: f.body.id }); eq(r.status, 200);
  eq(yj.q1('SELECT photo_file FROM yj_designs WHERE id=?', r.body.id).photo_file, f.body.id);
  eq((await api('POST', 'designs', { design_no: 'sd-9001' })).status, 409);
  eq((await api('POST', 'designs', { design_no: 'SD-9002', photo_file: 'f_nope' })).status, 400);
  eq((await api('POST', 'designs', { name: 'no number' })).status, 400);
  eq((await api('PUT', 'designs/' + r.body.id, { design_no: 'SD-9001', name: 'Sample Butta 2' })).status, 200);
  eq(yj.q1('SELECT photo_file FROM yj_designs WHERE id=?', r.body.id).photo_file, null);
  ok((await api('GET', 'designs')).body.rows.some(x => x.design_no === 'SD-9001'));
});

/* ---------- processes ---------- */
let prid;
await test('process: rate is whole paise; godown never gets the rate', async () => {
  const r = await api('POST', 'processes', { name: 'Sample Dyeing', for_type: 'mill', rate: 1250, hsn: '998821', gst_bp: 500 }); eq(r.status, 200); prid = r.body.id;
  eq(yj.q1('SELECT rate FROM yj_processes WHERE id=?', prid).rate, 1250);
  eq((await api('POST', 'processes', { name: 'Sample Bad rate', rate: 12.5 })).status, 400);
  eq((await api('POST', 'processes', { name: 'Sample Bad for', for_type: 'weaver' })).status, 400);
  eq((await api('POST', 'processes', { name: 'sample dyeing' })).status, 409);
  const g = await api('GET', 'processes', null, 'godown'); eq(g.status, 200); ok(g.body.rows.length > 0); ok(g.body.rows.every(x => !('rate' in x)));
  const o = await api('GET', 'processes'); eq(o.body.rows.find(x => x.id === prid).rate, 1250);
  eq((await api('PUT', 'processes/' + prid, { name: 'Sample Dyeing', for_type: 'job', rate: 1300, hsn: '998821', gst_bp: 500 })).status, 200);
  const p = yj.q1('SELECT * FROM yj_processes WHERE id=?', prid); eq(p.for_type, 'job'); eq(p.rate, 1300);
});

/* ---------- HSN ---------- */
await test('HSN: add, duplicate, change of GST % goes to its qualities and processes, delete only when unused', async () => {
  const r = await api('POST', 'hsn', { hsn: '5407', description: 'Sample woven synthetic', gst_bp: 500, from_date: '2026-04-01' }); eq(r.status, 200);
  eq((await api('POST', 'hsn', { hsn: '5407' })).status, 409);
  eq((await api('POST', 'hsn', { hsn: '54' })).status, 400);
  eq((await api('POST', 'hsn', { hsn: '5408', gst_bp: 9999 })).status, 400);
  const q = await api('POST', 'qualities', { name: 'Sample Q hsn5407', hsn: '5407' }); eq(yj.q1('SELECT gst_bp FROM yj_qualities WHERE id=?', q.body.id).gst_bp, 500);
  const e = await api('PUT', 'hsn/5407', { description: 'Sample woven synthetic', gst_bp: 1200, from_date: '2026-10-01' }); eq(e.status, 200); eq(e.body.qualities_changed, 1);
  eq(yj.q1('SELECT gst_bp FROM yj_qualities WHERE id=?', q.body.id).gst_bp, 1200);
  const e2 = await api('PUT', 'hsn/998821', { gst_bp: 1800, apply: 0 }); eq(e2.status, 200); eq(e2.body.processes_changed, 0); eq(yj.q1('SELECT gst_bp FROM yj_processes WHERE id=?', prid).gst_bp, 500);
  const e3 = await api('PUT', 'hsn/998821', { gst_bp: 1800 }); eq(e3.body.processes_changed, 1); eq(yj.q1('SELECT gst_bp FROM yj_processes WHERE id=?', prid).gst_bp, 1800);
  eq((await api('DELETE', 'hsn/5407', {})).status, 409);
  eq((await api('PUT', 'hsn/9999', { gst_bp: 500 })).status, 404);
  await api('POST', 'hsn', { hsn: '6001', gst_bp: 500 });
  eq((await api('DELETE', 'hsn/6001', {})).status, 200); eq(yj.q1("SELECT COUNT(*) AS n FROM yj_hsn WHERE hsn='6001'").n, 0);
  const l = await api('GET', 'hsn'); eq(l.body.rows.find(x => x.hsn === '5407').qualities, 1);
});

/* ---------- godowns, racks ---------- */
await test('godown and rack: add, rack name unique inside a godown, cannot switch off with rolls lying there', async () => {
  const g = await api('POST', 'godowns', { name: 'Sample Godown 2', address: 'Sample Road' }); eq(g.status, 200);
  eq((await api('POST', 'godowns', { name: 'sample godown 2' })).status, 409);
  const r = await api('POST', 'racks', { godown_id: g.body.id, name: 'B-1' }); eq(r.status, 200);
  eq((await api('POST', 'racks', { godown_id: g.body.id, name: 'b-1' })).status, 409);
  eq((await api('POST', 'racks', { godown_id: S.godown, name: 'B-1' })).status, 200);
  eq((await api('POST', 'racks', { godown_id: 'gd_nope', name: 'B-2' })).status, 404);
  eq((await api('POST', 'racks', { name: 'B-2' })).status, 400);
  const rolls = await yj.fx.rolls({ count: 1, mtr: 10000 }); const roll = rolls[0];
  const c = yj.c(); await core.batch(yj.db, [core.upd(c, 'yj_rolls', roll.id || roll, { godown_id: g.body.id, rack_id: r.body.id, status: 'free' })]);
  eq((await api('POST', 'godowns/' + g.body.id + '/active', { active: 0 })).status, 409);
  eq((await api('POST', 'racks/' + r.body.id + '/active', { active: 0 })).status, 409);
  eq((await api('PUT', 'racks/' + r.body.id, { godown_id: S.godown, name: 'B-9' })).status, 409);
  await core.batch(yj.db, [core.upd(c, 'yj_rolls', roll.id || roll, { status: 'sold' })]);
  eq((await api('POST', 'racks/' + r.body.id + '/active', { active: 0 })).status, 200);
  eq((await api('POST', 'godowns/' + g.body.id + '/active', { active: 0 })).status, 200);
  const l = await api('GET', 'godowns'); ok(l.body.rows.find(x => x.id === S.godown).racks >= 2);
  ok((await api('GET', 'racks')).body.rows.every(x => x.godown_name));
});
await test('godown: the last active godown cannot be switched off', async () => {
  const act = yj.q('SELECT id FROM yj_godowns WHERE active=1'); eq(act.length, 1);
  yj.db.prepare("UPDATE yj_rolls SET status='sold' WHERE godown_id=?").bind(act[0].id); // other fixtures may have left rolls there
  const n = yj.q1("SELECT COUNT(*) AS n FROM yj_rolls WHERE godown_id=? AND status IN ('checking','free','booked','sample','reprocess')", act[0].id).n;
  const r = await api('POST', 'godowns/' + act[0].id + '/active', { active: 0 }); eq(r.status, 409); ok(n ? /roll/.test(r.body.error.message || r.body.error) : /At least one/.test(r.body.error.message || r.body.error));
});

/* ---------- banks ---------- */
let bkid, bkled;
await test('bank: add makes its own ledger under Bank Accounts with the opening balance; one bank on the invoice', async () => {
  const r = await api('POST', 'banks', { bank_name: 'Sample Coop Bank', ac_no: '1111 2222 3333', ifsc: 'samp0001234', branch: 'Sample Ring Road', on_invoice: 1, opening_dr: 12345678 }); eq(r.status, 200); bkid = r.body.id; bkled = r.body.ledger_id;
  const b = yj.q1('SELECT * FROM yj_banks WHERE id=?', bkid); eq(b.ac_no, '111122223333'); eq(b.ifsc, 'SAMP0001234'); eq(b.on_invoice, 1); eq(b.ledger_id, bkled);
  const l = yj.q1('SELECT * FROM yj_ledgers WHERE id=?', bkled); eq(l.name, 'Sample Coop Bank A/c 3333'); eq(l.group_id, 'G_BANK'); eq(l.kind, 'bank'); eq(l.opening_dr, 12345678); eq(l.opening_cr, 0); eq(l.system, 0);
  eq(yj.q1('SELECT COUNT(*) AS n FROM yj_banks WHERE on_invoice=1').n, 1); eq(yj.q1('SELECT on_invoice FROM yj_banks WHERE id=?', S.bank).on_invoice, 0);
  eq((await core.ledgerBalance(yj.db, bkled)).bal, 12345678);
  const boot = await api('GET', 'boot'); ok(boot.body.banks.some(x => x.id === bkid && x.ledger_id === bkled)); ok(boot.body.ledgers.some(x => x.id === bkled && x.kind === 'bank'));
});
await test('bank: validation, duplicate account, edit renames the ledger, list gives the balance', async () => {
  eq((await api('POST', 'banks', { bank_name: '' })).status, 400);
  eq((await api('POST', 'banks', { bank_name: 'Sample B', ifsc: 'BAD' })).status, 400);
  eq((await api('POST', 'banks', { bank_name: 'Sample B', ac_no: '111122223333' })).status, 409);
  eq((await api('POST', 'banks', { bank_name: 'Sample B', ac_no: '55556666', opening_dr: 100, opening_cr: 100 })).status, 400);
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_ledgers WHERE name LIKE 'Sample B %'").n, 0);
  eq((await api('PUT', 'banks/' + bkid, { bank_name: 'Sample Coop Bank Ltd', ac_no: '111122224444', ifsc: 'SAMP0001234', branch: 'X', on_invoice: 0, opening_cr: 500000 })).status, 200);
  const l = yj.q1('SELECT * FROM yj_ledgers WHERE id=?', bkled); eq(l.name, 'Sample Coop Bank Ltd A/c 4444'); eq(l.opening_dr, 0); eq(l.opening_cr, 500000);
  const c = yj.c(); await core.batch(yj.db, core.post(c, { date: '2026-12-01', vtype: 'Contra', vno: 'T-1', src_type: 'voucher', src_id: 'v_test1', lines: [{ ledger: bkled, dr: 800000 }, { ledger: core.LED.CASH, cr: 800000 }] }));
  const rows = (await api('GET', 'banks')).body.rows, row = rows.find(x => x.id === bkid); eq(row.balance, 300000); // -5,000.00 opening + 8,000.00
  ok(!('balance' in (await api('GET', 'banks', null, 'godown')).body.rows[0]));
  // the seed bank points at the system ledger "Bank Account": its name is not touched by an edit
  eq((await api('PUT', 'banks/' + S.bank, { bank_name: 'Sample Bank Renamed', ac_no: '000000000000', ifsc: 'SAMP0000000', on_invoice: 1 })).status, 200);
  eq(yj.q1('SELECT name FROM yj_ledgers WHERE id=?', core.LED.BANK).name, 'Bank Account');
});
await test('bank: switch off also switches off its ledger and takes it off the invoice', async () => {
  await api('PUT', 'banks/' + bkid, { bank_name: 'Sample Coop Bank Ltd', ac_no: '111122224444', ifsc: 'SAMP0001234', on_invoice: 1 });
  eq((await api('POST', 'banks/' + bkid + '/active', { active: 0 })).status, 200);
  const b = yj.q1('SELECT * FROM yj_banks WHERE id=?', bkid); eq(b.active, 0); eq(b.on_invoice, 0); eq(yj.q1('SELECT active FROM yj_ledgers WHERE id=?', bkled).active, 0);
  eq((await api('DELETE', 'ledgers/' + bkled, {})).status, 409);
  eq((await api('POST', 'banks/' + bkid + '/active', { active: 1 })).status, 200); eq(yj.q1('SELECT active FROM yj_ledgers WHERE id=?', bkled).active, 1);
});

/* ---------- terms ---------- */
await test('terms: one text per document type, saved again = replaced', async () => {
  const l = await api('GET', 'terms'); eq(l.body.rows.map(r => r.doc_type).join(), 'invoice,sale_challan,mill_challan,job_challan');
  eq((await api('PUT', 'terms/invoice', { body: '1. Sample term one.\r\n2. Sample term two.' })).status, 200);
  eq((await api('PUT', 'terms/invoice', { body: '1. Sample term changed.' })).status, 200);
  eq(yj.q("SELECT * FROM yj_terms WHERE doc_type='invoice'").length, 1); eq(yj.q1("SELECT body FROM yj_terms WHERE doc_type='invoice'").body, '1. Sample term changed.');
  eq((await api('PUT', 'terms/po', { body: 'x' })).status, 404);
  eq((await api('PUT', 'terms/invoice', { body: 'x'.repeat(4001) })).status, 400);
  eq((await api('PUT', 'terms/invoice', { body: 'x' }, 'sales')).status, 403);
});

/* ---------- ledger groups ---------- */
let grp;
await test('chart of accounts: default groups and system ledgers are there', async () => {
  const g = await api('GET', 'ledger-groups'); eq(g.status, 200);
  for (const n of ['Sundry Debtors', 'Sundry Creditors', 'Purchase Accounts', 'Sales Accounts', 'Duties & Taxes', 'Bank Accounts', 'Cash-in-hand', 'Indirect Expenses']) ok(g.body.rows.some(r => r.name === n && r.system === 1), n);
  eq(g.body.rows.filter(r => !r.parent_id).map(r => r.nature).sort().join(), 'asset,expense,income,liability');
  const l = await api('GET', 'ledgers');
  for (const n of ['Sales', 'Grey Purchase', 'Output CGST', 'Input IGST', 'TDS Payable', 'Job Charges', 'Shortage Recovery', 'Interest Income', 'Brokerage', 'Round Off', 'Cash']) ok(l.body.rows.some(r => r.name === n && r.system === 1 && r.group_name), n);
  eq(l.body.rows.find(r => r.id === core.LED.DEBTORS).party_linked, 1); eq(l.body.rows.find(r => r.id === core.LED.SALES).party_linked, 0);
});
await test('group: add under a parent takes its nature; system group cannot change; delete only when empty', async () => {
  const r = await api('POST', 'ledger-groups', { name: 'Sample Office Expenses', parent_id: 'G_IND_EXP' }); eq(r.status, 200); grp = r.body.id;
  eq(yj.q1('SELECT nature FROM yj_ledger_groups WHERE id=?', grp).nature, 'expense');
  eq((await api('POST', 'ledger-groups', { name: 'sample office expenses', parent_id: 'G_IND_EXP' })).status, 409);
  eq((await api('POST', 'ledger-groups', { name: 'Sample No Parent' })).status, 400);
  eq((await api('POST', 'ledger-groups', { name: 'Sample Bad Parent', parent_id: 'G_NOPE' })).status, 404);
  eq((await api('PUT', 'ledger-groups/G_SALES', { name: 'Sales X', parent_id: 'G_INCOME' })).status, 409);
  eq((await api('DELETE', 'ledger-groups/G_SALES', {})).status, 409);
  const kid = await api('POST', 'ledger-groups', { name: 'Sample Tea Coffee', parent_id: grp }); eq(kid.status, 200);
  eq((await api('PUT', 'ledger-groups/' + grp, { name: 'Sample Office Expenses', parent_id: kid.body.id })).status, 400); // under its own child
  eq((await api('PUT', 'ledger-groups/' + grp, { name: 'Sample Office Expenses', parent_id: grp })).status, 400);
  eq((await api('PUT', 'ledger-groups/' + grp, { name: 'Sample Office Income', parent_id: 'G_IND_INCOME' })).status, 200);
  eq(yj.q1('SELECT nature FROM yj_ledger_groups WHERE id=?', kid.body.id).nature, 'income'); // the child follows
  eq((await api('DELETE', 'ledger-groups/' + grp, {})).status, 409); // has a group under it
  eq((await api('DELETE', 'ledger-groups/' + kid.body.id, {})).status, 200);
  eq((await api('PUT', 'ledger-groups/' + grp, { name: 'Sample Office Expenses', parent_id: 'G_IND_EXP' })).status, 200);
});

/* ---------- ledgers ---------- */
let led;
await test('ledger: add with opening balance (one side only, whole paise); it counts in the balance', async () => {
  const r = await api('POST', 'ledgers', { name: 'Sample Office Rent', group_id: 'G_CUR_ASSETS', opening_dr: 2500050, gst_on: 1, tds_on: 1 }); eq(r.status, 200); led = r.body.id;
  const l = yj.q1('SELECT * FROM yj_ledgers WHERE id=?', led); eq(l.opening_dr, 2500050); eq(l.opening_cr, 0); eq(l.gst_on, 1); eq(l.tds_on, 1); eq(l.system, 0); eq(l.kind, null);
  eq((await core.ledgerBalance(yj.db, led)).bal, 2500050);
  eq((await api('POST', 'ledgers', { name: 'Sample Both', group_id: grp, opening_dr: 100, opening_cr: 200 })).status, 400);
  eq((await api('POST', 'ledgers', { name: 'Sample Float', group_id: grp, opening_dr: 10.5 })).status, 400);
  eq((await api('POST', 'ledgers', { name: 'Sample Neg', group_id: grp, opening_cr: -5 })).status, 400);
  eq((await api('POST', 'ledgers', { name: 'sample office rent', group_id: 'G_CUR_ASSETS' })).status, 409);
  eq((await api('POST', 'ledgers', { name: 'Sample Top', group_id: 'G_ASSETS' })).status, 400);
  eq((await api('POST', 'ledgers', { name: 'Sample NoGroup' })).status, 400);
  eq((await api('POST', 'ledgers', { name: 'Sample BadGroup', group_id: 'G_NOPE' })).status, 404);
  await api('POST', 'ledgers', { name: 'Sample Office Misc', group_id: grp }); // a ledger with no opening
  eq((await api('DELETE', 'ledger-groups/' + grp, {})).status, 409); // has a ledger
});
await test('ledger: a ledger under Cash-in-hand / Bank Accounts gets the kind so it shows in receipt and payment pickers', async () => {
  const r = await api('POST', 'ledgers', { name: 'Sample Petty Cash', group_id: 'G_CASH', opening_dr: 100000 }); eq(yj.q1('SELECT kind FROM yj_ledgers WHERE id=?', r.body.id).kind, 'cash');
  eq((await api('PUT', 'ledgers/' + r.body.id, { name: 'Sample Petty Cash', group_id: 'G_CUR_ASSETS', opening_dr: 100000 })).status, 200);
  eq(yj.q1('SELECT kind FROM yj_ledgers WHERE id=?', r.body.id).kind, null);
});
await test('ledger: list balance = opening + debit - credit of the postings', async () => {
  const c = yj.c();
  await core.batch(yj.db, core.post(c, { date: '2026-12-02', vtype: 'Journal', vno: 'T-2', src_type: 'voucher', src_id: 'v_test2', lines: [{ ledger: led, dr: 1000000 }, { ledger: core.LED.CASH, cr: 1000000 }] }));
  await core.batch(yj.db, core.post(c, { date: '2026-12-03', vtype: 'Journal', vno: 'T-3', src_type: 'voucher', src_id: 'v_test3', lines: [{ ledger: core.LED.CASH, dr: 250075 }, { ledger: led, cr: 250075 }] }));
  const row = (await api('GET', 'ledgers')).body.rows.find(r => r.id === led);
  eq(row.balance, 2500050 + 1000000 - 250075); eq(row.entries, 2); eq(row.group_name, 'Current Assets'); eq(row.nature, 'asset');
  const t = yj.q1("SELECT SUM(dr) AS dr, SUM(cr) AS cr FROM yj_gl WHERE src_id IN ('v_test2','v_test3')"); eq(t.dr, t.cr);
  const g = (await api('GET', 'ledgers', null, 'godown')).body.rows.find(r => r.id === led); ok(!('balance' in g) && !('opening_dr' in g));
});
await test('ledger: with entries it cannot be deleted, with a balance it cannot be switched off', async () => {
  eq((await api('DELETE', 'ledgers/' + led, {})).status, 409);
  eq((await api('POST', 'ledgers/' + led + '/active', { active: 0 })).status, 409);
  eq(yj.q1('SELECT active FROM yj_ledgers WHERE id=?', led).active, 1);
  const c = yj.c(), bal = 2500050 + 1000000 - 250075;
  await core.batch(yj.db, core.post(c, { date: '2026-12-04', vtype: 'Journal', vno: 'T-4', src_type: 'voucher', src_id: 'v_test4', lines: [{ ledger: core.LED.CASH, dr: bal - 2500050 }, { ledger: led, cr: bal - 2500050 }] }));
  eq((await api('PUT', 'ledgers/' + led, { name: 'Sample Office Rent', group_id: 'G_CUR_ASSETS', opening_dr: 0, opening_cr: 0 })).status, 200);
  eq((await api('POST', 'ledgers/' + led + '/active', { active: 0 })).status, 200); eq(yj.q1('SELECT active FROM yj_ledgers WHERE id=?', led).active, 0);
  ok(yj.q1('SELECT COUNT(*) AS n FROM yj_gl WHERE ledger_id=?', led).n === 3); // nothing was removed from the books
});
await test('ledger: system ledgers: no delete, no switch off, group fixed; opening balance and flags can change', async () => {
  eq((await api('DELETE', 'ledgers/' + core.LED.SALES, {})).status, 409);
  eq((await api('POST', 'ledgers/' + core.LED.SALES + '/active', { active: 0 })).status, 409);
  eq((await api('PUT', 'ledgers/' + core.LED.SALES, { name: 'Sales', group_id: 'G_IND_INCOME' })).status, 409);
  eq((await api('PUT', 'ledgers/' + core.LED.CAPITAL, { name: 'Capital', group_id: 'G_CAPITAL', opening_cr: 50000000 })).status, 200);
  eq(yj.q1('SELECT opening_cr, system FROM yj_ledgers WHERE id=?', core.LED.CAPITAL).opening_cr, 50000000);
  eq((await core.ledgerBalance(yj.db, core.LED.CAPITAL)).bal, -50000000);
  eq((await api('PUT', 'ledgers/' + core.LED.DEBTORS, { name: 'Sundry Debtors (parties)', group_id: 'G_DEBTORS', opening_dr: 100 })).status, 400); // party-wise only
  eq(yj.q1('SELECT kind FROM yj_ledgers WHERE id=?', core.LED.CASH).kind, 'cash');
});
await test('ledger: a new unused ledger can be deleted; opening balance is locked with the period', async () => {
  const r = await api('POST', 'ledgers', { name: 'Sample Temp Ledger', group_id: 'G_CUR_ASSETS', opening_cr: 100 });
  const c = yj.c(); await core.batch(yj.db, [core.setSetting(c, 'lock_date', '2026-06-30')]);
  eq((await api('PUT', 'ledgers/' + r.body.id, { name: 'Sample Temp Ledger', group_id: 'G_CUR_ASSETS', opening_cr: 200 })).status, 423);
  eq((await api('PUT', 'ledgers/' + r.body.id, { name: 'Sample Temp Ledger 2', group_id: 'G_CUR_ASSETS', opening_cr: 100 })).status, 200); // name only: allowed
  await core.batch(yj.db, [core.setSetting(c, 'lock_date', '')]);
  eq((await api('DELETE', 'ledgers/' + r.body.id, {})).status, 200); eq(yj.q1('SELECT COUNT(*) AS n FROM yj_ledgers WHERE id=?', r.body.id).n, 0);
  ok(yj.q("SELECT * FROM yj_audit WHERE tbl='yj_ledgers' AND row_id=? AND action='delete'", r.body.id).length === 1);
});

/* ---------- number series ---------- */
await test('series: list shows prefix, digits and the next number of the year', async () => {
  const l = await api('GET', 'series', { date: '2026-12-25' }); eq(l.status, 200); eq(l.body.fy, '2627');
  const inv = l.body.rows.find(r => r.key === 'invoice'); eq(inv.template, 'YJ-{FY}-'); eq(inv.width, 4); eq(inv.yearly, 1); ok(/^YJ-2627-\d{4}$/.test(inv.next_no));
  const lot = l.body.rows.find(r => r.key === 'grey_lot'); eq(lot.yearly, 0); ok(lot.next_no.startsWith('LOTGRAY-'));
  ok(l.body.rows.length >= Object.keys(core.SERIES).length);
  ok(!l.body.rows.some(r => /^po$|purchase_order/.test(r.key)));
});
await test('series: owner sets the next number; the next document takes it; no gap, no repeat', async () => {
  const before = await core.peekNo(yj.db, 'credit_note', '2026-12-25'); eq(before, 'YJ-CN-2627-0001');
  const r = await api('PUT', 'series/credit_note', { next: 41, date: '2026-12-25' }); eq(r.status, 200); eq(r.body.next_no, 'YJ-CN-2627-0041');
  const c = yj.c(); const a = await core.takeNo(yj.db, 'credit_note', '2026-12-25'), b = await core.takeNo(yj.db, 'credit_note', '2026-12-25'); eq(a.no, 'YJ-CN-2627-0041'); eq(b.no, 'YJ-CN-2627-0042');
  eq((await core.peekNo(yj.db, 'credit_note', '2027-04-01')), 'YJ-CN-2728-0001'); // new year starts again at 0001
  await core.batch(yj.db, [core.ins(c, 'yj_credit_notes', { id: 'cn_t1', cn_no: 'YJ-CN-2627-0041', date: '2026-12-25', customer_id: S.custX }), core.ins(c, 'yj_credit_notes', { id: 'cn_t2', cn_no: 'YJ-CN-2627-0042', date: '2026-12-25', customer_id: S.custX })]);
  const back = await api('PUT', 'series/credit_note', { next: 42, date: '2026-12-25' }); eq(back.status, 409);
  const back2 = await api('PUT', 'series/credit_note', { next: 10, date: '2026-12-25' }); eq(back2.status, 409); ok(/43/.test(JSON.stringify(back2.body)));
  eq((await core.peekNo(yj.db, 'credit_note', '2026-12-25')), 'YJ-CN-2627-0043');
  eq((await api('PUT', 'series/credit_note', { next: 60, date: '2026-12-25' })).status, 200);
  eq((await api('PUT', 'series/credit_note', { next: 43, date: '2026-12-25' })).status, 200); // back to a free number: allowed
  eq((await core.peekNo(yj.db, 'credit_note', '2026-12-25')), 'YJ-CN-2627-0043');
});
await test('series: prefix and digits can change; bad or clashing prefixes are refused; audit is written', async () => {
  const r = await api('PUT', 'series/debit_note', { template: 'yj/dn/{FY}/', width: 5, date: '2026-12-25' }); eq(r.status, 200); ok(/^YJ\/DN\/2627\/\d{5}$/.test(r.body.next_no));
  eq(yj.q1("SELECT template, width FROM yj_series_def WHERE key='debit_note'").template, 'YJ/DN/{FY}/');
  eq((await api('PUT', 'series/debit_note', { template: 'DN {FY}' })).status, 400);
  eq((await api('PUT', 'series/debit_note', { template: '' })).status, 400);
  eq((await api('PUT', 'series/debit_note', { template: 'DN-{FY}-{X}-' })).status, 400);
  eq((await api('PUT', 'series/debit_note', { width: 0 })).status, 400);
  eq((await api('PUT', 'series/debit_note', { width: 2, next: 100 })).status, 400);
  eq((await api('PUT', 'series/payment', { template: 'YJ-RC-{FY}-' })).status, 409); // same as receipts (same table)
  eq((await api('PUT', 'series/credit_note', { template: 'YJ-{FY}-' })).status, 409); // same as invoices
  eq((await api('PUT', 'series/nope', { next: 2 })).status, 404);
  ok(yj.q("SELECT * FROM yj_audit WHERE tbl='yj_series_def' AND row_id='debit_note'").length === 1);
  eq((await api('PUT', 'series/grey_lot', { next: 30 })).status, 200); eq(await core.peekNo(yj.db, 'grey_lot', '2026-12-25'), 'LOTGRAY-30');
});

await test('every change in this area left an audit row with the user', async () => {
  const bad = yj.q("SELECT COUNT(*) AS n FROM yj_audit WHERE screen IN ('Item Masters','Ledger & Groups','Other Masters') AND (by IS NULL OR by='' OR action IS NULL)")[0].n; eq(bad, 0);
  ok(yj.q1("SELECT COUNT(*) AS n FROM yj_audit WHERE screen IN ('Item Masters','Ledger & Groups','Other Masters')").n > 30);
});

done();
