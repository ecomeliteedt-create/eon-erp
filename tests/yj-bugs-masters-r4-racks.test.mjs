// YJ masters round 4 bug fixes (switched-off racks and godowns, party roles, bank invoice flag, party delete). Made-up data only.
// Run: node tests/yj-bugs-masters-r4-racks.test.mjs
import { makeYj, TODAY, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const S = yj.S;
const tps = (n, mtr = 5000, from = 1) => Array.from({ length: n }, (_, i) => ({ tp_no: String(from + i), mtr }));
const lotBody = (x = {}) => ({ date: TODAY, weaver_id: S.weaverA, challan_no: 'SWA-R4', quality_id: S.q1, rate: 3200, rack_id: S.rackA1, tps: tps(4), ...x });
const off = (path, id) => yj.api('POST', path + '/' + id + '/active', { active: 0 }, 'owner');
const on = (path, id) => yj.api('POST', path + '/' + id + '/active', { active: 1 }, 'owner');

await test('YJM4-009 a grey lot cannot be put on a switched-off rack', async () => {
  eq((await off('racks', S.rackA2)).status, 200);
  const r = await yj.api('POST', 'grey', lotBody({ rack_id: S.rackA2, challan_no: 'SWA-R4-1' }), 'acc');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  ok(/switched off/i.test(r.body.error.message), 'message says switched off: ' + r.body.error.message);
  eq(yj.q("SELECT id FROM yj_grey_lots WHERE challan_no='SWA-R4-1'").length, 0, 'no lot written');
});

await test('YJM4-009 moving grey pieces onto a switched-off rack is refused', async () => {
  const lot = await yj.api('POST', 'grey', lotBody({ rack_id: S.rackA1, challan_no: 'SWA-R4-3' }), 'acc');
  eq(lot.status, 200, JSON.stringify(lot.body));
  eq((await off('racks', S.rackA2)).status, 200);
  const r = await yj.api('POST', 'grey/' + lot.body.id + '/rack', { rack_id: S.rackA2 }, 'acc');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  const row = yj.q1('SELECT rack_id FROM yj_grey_lots WHERE id=?', lot.body.id);
  eq(row.rack_id, S.rackA1, 'lot stays on its rack');
  await on('racks', S.rackA2);
});

await test('YJM4-010 a physical stock check does not place a roll on a switched-off rack', async () => {
  const rolls = await yj.fx.rolls({ count: 1 });
  const st = await yj.api('POST', 'stock-checks', { godown_id: S.godown, date: TODAY }, 'acc');
  eq(st.status, 200);
  eq((await off('racks', S.rackA2)).status, 200);
  const r = await yj.api('POST', 'stock-checks/' + st.body.id + '/scan', { code: rolls[0].roll_no, found_rack_id: S.rackA2 }, 'acc');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  ok(/switched off/i.test(r.body.error.message), 'message says switched off: ' + r.body.error.message);
  await on('racks', S.rackA2);
});

await test('YJM4-011 a rack with grey pieces on it cannot be switched off', async () => {
  const rk = await yj.api('POST', 'racks', { name: 'G-9', godown_id: 'GD_MAIN' }, 'owner');
  eq(rk.status, 200, JSON.stringify(rk.body));
  const lot = await yj.api('POST', 'grey', lotBody({ rack_id: rk.body.id, challan_no: 'SWA-R4-4' }), 'acc');
  eq(lot.status, 200, JSON.stringify(lot.body));
  const r = await off('racks', rk.body.id);
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  ok(/grey/i.test(r.body.error.message), 'message names the grey pieces: ' + r.body.error.message);
});

await test('YJM4-011 a godown with grey pieces in it cannot be switched off', async () => {
  const g2 = await yj.api('POST', 'godowns', { name: 'Sample Godown Grey', address: '' }, 'owner');
  eq(g2.status, 200);
  const lot = await yj.api('POST', 'grey', lotBody({ rack_id: null, godown_id: g2.body.id, challan_no: 'SWA-R4-5' }), 'acc');
  eq(lot.status, 200, JSON.stringify(lot.body));
  const r = await off('godowns', g2.body.id);
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  ok(/grey/i.test(r.body.error.message), 'message names the grey pieces: ' + r.body.error.message);
});

await test('YJM4-006 a bank that is switched off cannot be set to print on the invoice', async () => {
  const b = await yj.api('GET', 'banks', null, 'owner');
  const bank = b.body.rows.find(x => x.id === S.bank);
  eq((await off('banks', S.bank)).status, 200);
  const r = await yj.api('PUT', 'banks/' + S.bank, { bank_name: bank.bank_name, ac_no: bank.ac_no, ifsc: bank.ifsc, branch: bank.branch, on_invoice: true }, 'owner');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  const after = (await yj.api('GET', 'banks', null, 'owner')).body.rows.find(x => x.id === S.bank);
  eq(after.on_invoice, 0, 'not printed on invoice');
  await on('banks', S.bank);
});

await test('YJM4-007 a party that is the default broker of another party cannot lose the Broker role', async () => {
  const r = await yj.api('PUT', 'parties/' + S.brokerP, { name: 'Sample Broker P', roles: ['transport'] }, 'owner');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  ok(/Sample Customer X/.test(r.body.error.message), 'names the customer: ' + r.body.error.message);
  eq((await yj.api('GET', 'parties/' + S.brokerP, null, 'owner')).body.party.is_broker, 1, 'still a broker');
});

await test('YJM4-007 a party that is the default transport of another party cannot lose the Transport role', async () => {
  const t = await yj.api('POST', 'parties', { name: 'Sample Transport Two', roles: ['transport'] }, 'owner');
  eq(t.status, 200);
  const c = await yj.api('POST', 'parties', { name: 'Sample Customer Transport', roles: ['customer'], transporter_id: t.body.id }, 'owner');
  eq(c.status, 200, JSON.stringify(c.body));
  const r = await yj.api('PUT', 'parties/' + t.body.id, { name: 'Sample Transport Two', roles: ['customer'] }, 'owner');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  ok(/Sample Customer Transport/.test(r.body.error.message), 'names the customer: ' + r.body.error.message);
});

await test('YJM4-007 a broker role can be removed once no other party uses it as default', async () => {
  const br = await yj.api('POST', 'parties', { name: 'Sample Broker Free', roles: ['broker'] }, 'owner');
  eq(br.status, 200);
  const r = await yj.api('PUT', 'parties/' + br.body.id, { name: 'Sample Broker Free', roles: ['customer'] }, 'owner');
  eq(r.status, 200, JSON.stringify(r.body));
});

await test('YJM4-008 a party with a bank rule or a bank statement line cannot be deleted', async () => {
  const p = await yj.api('POST', 'parties', { name: 'Sample Rule Party', roles: ['customer'] }, 'owner');
  eq(p.status, 200);
  yj.db.raw.prepare("INSERT INTO yj_bank_rules (id, keyword, ledger_id, party_id, created_by, created_at, updated_by, updated_at) VALUES ('BR_R4', 'SAMPLEKW4', NULL, ?, 'x', 1, 'x', 1)").run(p.body.id);
  const r = await yj.api('DELETE', 'parties/' + p.body.id, null, 'owner');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  eq(yj.q1("SELECT id FROM yj_parties WHERE id=?", p.body.id) != null, true, 'party kept');
});

await test('YJM4-017 the ledger of a bank account keeps its group (Bank Accounts) when edited on the Ledger screen', async () => {
  const b = await yj.api('POST', 'banks', { bank_name: 'Sample Bank Two', ac_no: '1234567890', ifsc: 'SAMP0000001', on_invoice: false, opening_dr: 0, opening_cr: 0 }, 'owner');
  eq(b.status, 200);
  const led = yj.q1('SELECT ledger_id FROM yj_banks WHERE id=?', b.body.id).ledger_id;
  const cur = yj.q1('SELECT name, group_id FROM yj_ledgers WHERE id=?', led);
  const r = await yj.api('PUT', 'ledgers/' + led, { name: cur.name, group_id: 'G_CASH', opening_dr: 0, opening_cr: 0 }, 'owner');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  eq(yj.q1('SELECT group_id, kind FROM yj_ledgers WHERE id=?', led).group_id, 'G_BANK', 'group unchanged');
});

await test('YJM4-019 a rack with grey pieces on it cannot move to another godown (the lot would point to another godown)', async () => {
  const g2 = await yj.api('POST', 'godowns', { name: 'Sample Godown Rack Move', address: '' }, 'owner');
  eq(g2.status, 200);
  const lot = await yj.api('POST', 'grey', lotBody({ rack_id: S.rackA1, challan_no: 'SWA-R4-6' }), 'acc');
  eq(lot.status, 200, JSON.stringify(lot.body));
  const r = await yj.api('PUT', 'racks/' + S.rackA1, { name: 'A-1', godown_id: g2.body.id }, 'owner');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  eq(yj.q1('SELECT godown_id FROM yj_racks WHERE id=?', S.rackA1).godown_id, 'GD_MAIN', 'rack stays in its godown');
});

done();
