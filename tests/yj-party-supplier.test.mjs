// YJ tests: Supplier party role. Made-up data only. Run: node tests/yj-party-supplier.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api } = yj;
const roleOf = id => (yj.q1('SELECT is_supplier, is_transport FROM yj_parties WHERE id=?', id) || {});

let supId;
await test('supplier: created with the Supplier role only (no rate, no dhara, no broker needed)', async () => {
  const r = await api('POST', 'parties', { name: 'Sample Supplier One', roles: ['supplier'], phone: '0000044444' }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  supId = r.body.party.id;
  eq(r.body.party.roles, ['supplier']);
  eq(r.body.party.credit_days, 0, 'supplier gets no default dhara');
  eq(roleOf(supId).is_supplier, 1);
});

await test('supplier: several roles at once (Supplier with Transport) are kept', async () => {
  const r = await api('POST', 'parties', { name: 'Sample Supplier Two', roles: ['supplier', 'transport'], gstin: '24AAAAA0000A1Z5' }, 'acc');
  eq(r.status, 200, JSON.stringify(r.body));
  eq(r.body.party.roles, ['transport', 'supplier'].filter(x => r.body.party.roles.includes(x)));
  ok(r.body.party.roles.includes('supplier') && r.body.party.roles.includes('transport'));
});

await test('supplier: the role error lists Supplier; an unknown role is refused', async () => {
  const none = await api('POST', 'parties', { name: 'Sample No Role', roles: [] }, 'acc');
  eq(none.status, 400); ok(/Supplier/.test(none.body.error.message), 'message names Supplier');
  eq((await api('POST', 'parties', { name: 'Sample Bad Role', roles: ['supplier2'] }, 'acc')).status, 400);
});

await test('supplier: edit adds and removes the role; the change is audited', async () => {
  const add = await api('PUT', 'parties/' + supId, { name: 'Sample Supplier One', roles: ['supplier', 'customer'], phone: '0000044444' }, 'acc');
  eq(add.status, 200, JSON.stringify(add.body));
  eq(add.body.party.roles.sort(), ['customer', 'supplier']);
  const back = await api('PUT', 'parties/' + supId, { name: 'Sample Supplier One', roles: ['supplier'], phone: '0000044444' }, 'acc');
  eq(back.body.party.roles, ['supplier']);
  ok(yj.q1("SELECT id FROM yj_audit WHERE tbl='yj_parties' AND row_id=? AND action='edit'", supId), 'audit row');
});

await test('supplier: list counts it in the KPI and in the role count', async () => {
  const r = await api('GET', 'parties'); eq(r.status, 200);
  ok(r.body.kpi.suppliers >= 2, 'kpi suppliers ' + r.body.kpi.suppliers);
  eq(r.body.rows.filter(p => p.roles.includes('supplier')).length, r.body.kpi.suppliers);
});

await test('supplier: role filter through search returns only active suppliers', async () => {
  const r = await api('GET', 'parties/search?role=supplier'); eq(r.status, 200);
  const names = r.body.rows.map(p => p.name).sort();
  ok(names.includes('Sample Supplier One') && names.includes('Sample Supplier Two'), names.join(', '));
  ok(r.body.rows.every(p => p.roles.includes('supplier')));
});

await test('supplier: an inactive supplier is left out of the default search and shown with all=1', async () => {
  eq((await api('POST', 'parties/' + supId + '/active', { active: 0 }, 'acc')).status, 200);
  let r = await api('GET', 'parties/search?role=supplier');
  ok(!r.body.rows.some(p => p.id === supId), 'inactive supplier hidden by default');
  r = await api('GET', 'parties/search?role=supplier&all=1');
  ok(r.body.rows.some(p => p.id === supId), 'inactive supplier shown with all=1');
  eq((await api('POST', 'parties/' + supId + '/active', { active: 1 }, 'acc')).status, 200);
});

await test('supplier: Excel export writes the role Supplier', async () => {
  const x = await api('GET', 'parties/export', null, 'acc'); eq(x.status, 200);
  const row = x.body.body.find(r => r[0] === 'Sample Supplier One');
  ok(row, 'row exported'); eq(row[1], 'Supplier');
});

await test('supplier: Excel import with Roles = Supplier adds the party; check run first', async () => {
  const rows = [{ Name: 'Sample Supplier Imp', Roles: 'Supplier', Phone: '0000055555' }, { Name: 'Sample Supplier Bad', Roles: 'Supplyer' }];
  let r = await api('POST', 'parties/import', { rows, dry: 1 }, 'acc'); eq(r.status, 200);
  eq([r.body.added, r.body.errors.length], [1, 1], JSON.stringify(r.body.errors));
  r = await api('POST', 'parties/import', { rows: [rows[0]] }, 'acc'); eq([r.body.added], [1]);
  const s = yj.q1("SELECT is_supplier FROM yj_parties WHERE name='Sample Supplier Imp'");
  eq(s.is_supplier, 1);
});

await test('supplier: only the owner / accountant / sales roles that can write parties may add a supplier', async () => {
  eq((await api('POST', 'parties', { name: 'Sample Supplier Godown', roles: ['supplier'] }, 'godown')).status, 403);
  eq((await api('POST', 'parties', { name: 'Sample Supplier Viewer', roles: ['supplier'] }, 'viewer')).status, 403);
});

done();
