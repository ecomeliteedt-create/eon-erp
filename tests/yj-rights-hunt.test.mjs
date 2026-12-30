// Yamuna Ji rights, users, backup and sign-in bugs (round YJR). Made-up data only. Run: node tests/yj-rights-hunt.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { app, api, db } = yj;
let n = 0;
// a Yamuna Ji role with the given ticks and money right; one made-up EON person who has it
function person(ticks, money) {
  const id = 'yr' + ++n;
  app.seed('roles', 'r_' + id, { name: 'Role ' + id, rights: { chat: 'v', store: '', returns: '' }, money: false, export: true, yj: { money, s: ticks } });
  app.seed('ops', id, { name: 'Sample ' + id, role: 'r_' + id, cos: ['yamuna', 'chat', 'tasks'] });
  return id;
}
const b64 = s => Buffer.from(s).toString('base64');

// ---- YJR-01: the party export holds credit limits, brokerage and bank details: a role without the money right must not get it ----
await test('YJR-01 party export (Excel) is refused to a role that has Party Master but no rates and amounts', async () => {
  const noMoney = person({ 'settings/parties': 'vaed' }, false);
  const r = await api('GET', 'parties/export', null, noMoney);
  eq(r.status, 403, 'no money right: export refused (' + r.status + ')');
  const body = JSON.stringify((await api('GET', 'parties/export', null, 'acc')).body);
  ok(body.includes('250000.00'), 'the money user still gets the credit limit in the export');
  eq((await api('GET', 'parties/export', null, 'owner')).status, 200, 'owner still exports');
});

// ---- YJR-02: a scan of a bill shows its amounts: the file needs the money right, like the bill itself ----
await test('YJR-02 a bill scan is not shown to a user who cannot see amounts (godown, or Party-only role)', async () => {
  const up = await api('POST', 'files', { name: 'bill.pdf', mime: 'application/pdf', data: b64('%PDF-sample'), ref_type: 'mill_bill' }, 'owner');
  eq(up.status, 200, 'owner saves a mill bill scan');
  const fid = up.body.id;
  eq((await api('GET', 'files/' + fid, null, 'godown')).status, 403, 'godown cannot open a mill bill scan');
  const noMoney = person({ 'fabric/mill-bills': 'vaed', 'purchase/bills': 'vaed' }, false);
  eq((await api('GET', 'files/' + fid, null, noMoney)).status, 403, 'no-money ticked role cannot open it either');
  eq((await api('GET', 'files/' + fid, null, 'acc')).status, 200, 'accountant can open it');
  const up2 = await api('POST', 'files', { name: 'design.png', mime: 'image/png', data: b64('png-sample'), ref_type: 'design' }, 'owner');
  eq((await api('GET', 'files/' + up2.body.id, null, 'godown')).status, 200, 'a design photo is still shown to godown');
});

// ---- YJR-03: the backup must hold every row: a table bigger than one page is read page by page (it was cut at 200000 rows, silently) ----
await test('YJR-03 backup of a table with more than 200000 rows comes in pages: nothing is lost', async () => {
  const before = db.raw.prepare('SELECT COUNT(*) AS n FROM yj_audit').get().n;
  const extra = 200005 - before;
  db.raw.exec('BEGIN');
  const ins = db.raw.prepare("INSERT INTO yj_audit (id, at, action, note) VALUES (?, 1, 'add', 'sample')");
  for (let i = 0; i < extra; i++) ins.run('au_bulk_' + i);
  db.raw.exec('COMMIT');
  const total = db.raw.prepare('SELECT COUNT(*) AS n FROM yj_audit').get().n;
  const p1 = (await api('GET', 'admin/backup/yj_audit', null, 'owner')).body;
  eq(p1.rows.length, 200000, 'first page has 200000 rows');
  eq(p1.more, 1, 'the first page says more follow');
  const p2 = (await api('GET', 'admin/backup/yj_audit?offset=200000', null, 'owner')).body;
  eq(p2.rows.length, total - 200000, 'second page has the rest');
  eq(p2.more, 0, 'no more after the second page');
  const ids = new Set([...p1.rows, ...p2.rows].map(r => r.id));
  eq(ids.size, total, 'every row is there once');
});

// ---- YJR-04: "Last seen" on the Admin Panel users list is written when a person opens Yamuna Ji ----
await test('YJR-04 opening Yamuna Ji records the time the person was last seen', async () => {
  app.seed('ops', 'yjseen', { name: 'Sample seen', role: 'staff', cos: ['yamuna', 'eon'] });
  await core.batch(db, [core.ins(yj.c('owner'), 'yj_users', { op: 'yjseen', name: 'Sample seen', role: 'accountant', active: 1, last_seen: null })]);
  const before = Date.now();
  eq((await api('GET', 'boot', null, 'yjseen')).status, 200, 'the person opens the app');
  const row = db.raw.prepare("SELECT last_seen FROM yj_users WHERE op='yjseen'").get();
  ok(row.last_seen >= before - 1000 && row.last_seen <= Date.now() + 1000, 'last_seen is set now: ' + row.last_seen);
  const users = (await api('GET', 'admin/users', null, 'owner')).body.rows.find(r => r.op === 'yjseen');
  ok(users && users.last_seen === row.last_seen, 'the users list shows it');
});

// ---- YJR-05: taking a posted weaver bill back is a money change: a ticked role without the money right cannot do it ----
await test('YJR-05 removing a posted weaver bill from a lot needs the money right', async () => {
  const noMoney = person({ 'fabric/grey': 'vaed' }, false);
  eq((await api('POST', 'grey/zz_no_lot/bill-remove', { reason: 'Sample' }, noMoney)).status, 403, 'no money right: refused before the lot is looked at');
  eq((await api('POST', 'grey/zz_no_lot/bill-remove', { reason: 'Sample' }, 'acc')).status, 404, 'accountant gets past the rights check (lot not found)');
});

// ---- YJR-06: reopening a closed RFD challan or cancelling a receipt re-costs the challan: owner and accountant only (money) ----
await test('YJR-06 RFD reopen and receipt cancel need the money right (ticked role without it is refused)', async () => {
  const noMoney = person({ 'fabric/rfd': 'vaed' }, false);
  eq((await api('POST', 'rfd/challan/zz_no/reopen', {}, noMoney)).status, 403, 'reopen refused without money');
  eq((await api('POST', 'rfd/zz_no/cancel', {}, noMoney)).status, 403, 'receipt cancel refused without money');
  eq((await api('POST', 'rfd/challan/zz_no/close', {}, noMoney)).status !== 403, true, 'close stays open to the screen (godown can close too)');
});

// ---- YJR-07: bank account numbers come with the boot answer only to people who may see money (same rule as Company Profile) ----
await test('YJR-07 boot sends bank accounts to the money roles only (godown gets none; owner and accountant get them)', async () => {
  const seeded = await api('GET', 'boot', null, 'owner');
  const bankCount = seeded.body.banks.length;
  ok(bankCount > 0, 'the made-up company has bank accounts to hide');
  eq((await api('GET', 'boot', null, 'godown')).body.banks, [], 'godown: no bank accounts');
  eq((await api('GET', 'boot', null, 'acc')).body.banks.length, bankCount, 'accountant: same bank accounts as owner');
});

done();
