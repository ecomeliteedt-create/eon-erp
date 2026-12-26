// Yamuna Ji speed, second pass (server): how many trips to the database one call makes. Every statement sent alone is one trip
// over the network, a batch is one trip for all its statements, so the count is what the person waits for.
// node tests/yj-fast2-server.test.mjs
import { readFileSync } from 'node:fs';
import { makeYj, test, eq, ok, done, core, TODAY } from './yj-harness.mjs';

const yj = await makeYj();
// count the trips of a database stand-in: a statement run alone = 1, a batch = 1
function counter(db) {
  const n = { trips: 0, sql: [] }, proto = Object.getPrototypeOf(db.prepare('SELECT 1'));
  let inBatch = 0;
  for (const m of ['all', 'first', 'run']) { const f = proto[m]; proto[m] = function (...a) { if (!inBatch) { n.trips++; n.sql.push(this.sql); } return f.apply(this, a); }; }
  const b = db.batch.bind(db); db.batch = async l => { n.trips++; inBatch++; try { return await b(l); } finally { inBatch--; } };
  return n;
}
const main = counter(yj.app.DB), ydb = counter(yj.db);
const trips = async (who, path) => { main.trips = 0; ydb.trips = 0; main.sql = []; ydb.sql = []; const r = await yj.api('GET', path, null, who); return { st: r.status, main: main.trips, yj: ydb.trips, body: r.body }; };
const M0 = TODAY.slice(0, 8) + '01', PER = `from=${M0}&to=${TODAY}`;

await test('the sign-in check is one trip to the main database, for an admin and for staff with a role', async () => {
  ok((await trips('owner', 'ping')).main <= 1);
  const t = await trips('acc', 'ping'); eq([t.st, t.main], [200, 1]);
});
await test('ping reads nothing but who is asking: one trip to the Yamuna Ji database, and rights still apply', async () => {
  const t = await trips('acc', 'ping'); eq([t.st, t.yj, t.body.ok], [200, 1, true]);
  ok((await yj.app.call('GET', 'yj/ping', null, 'yjacc')).headers.get('x-yj-stamp'), 'the stamp is on the answer');
  eq((await trips('outsider', 'ping')).st, 403);
  eq((await yj.app.call('GET', 'yj/ping', null, 'none')).status, 401);
});
await test('a role changed on the server is seen by the very next call (nothing about the person is kept between calls)', async () => {
  const a = (await yj.app.call('GET', 'yj/ping', null, 'yjacc')).headers.get('x-yj-stamp');
  yj.db.raw.prepare("UPDATE yj_users SET role='godown' WHERE op='yjacc'").run();
  const b = (await yj.app.call('GET', 'yj/ping', null, 'yjacc')).headers.get('x-yj-stamp'); ok(a !== b);
  eq((await trips('acc', 'receipts?' + PER)).st, 403, 'godown has no money screens');
  yj.db.raw.prepare("UPDATE yj_users SET role='accountant' WHERE op='yjacc'").run();
  eq((await trips('acc', 'receipts?' + PER)).st, 200);
});

// what each list screen asks when it opens: [address, trips to the Yamuna Ji database allowed] (1 = who + settings, asked while the
// sign-in is checked; the rest is the screen's own reading). Before this pass these were 3 to 11, one after the other.
const LISTS = [
  ['sales-orders?' + PER, 2], ['sale-challans?' + PER, 2], ['invoices?' + PER, 2], ['credit-notes?' + PER, 2], ['weaver-bills', 2], ['grey-returns?' + PER, 2],
  ['grey?' + PER, 2], ['mill-challans?' + PER, 2], ['mill-challans/pending', 2], ['rfd?' + PER, 2], ['mill-bills?' + PER, 2], ['checking?' + PER, 2],
  ['receipts?' + PER, 2], ['payments?' + PER, 2], ['vouchers?' + PER, 3], ['cheques', 2], ['parties', 2], ['ledgers', 2], ['msme', 2], ['dashboard?' + PER, 3]
];
await test('a list screen is read in one trip (two where the second reading needs the first)', async () => {
  const bad = [];
  for (const [path, max] of LISTS) { const t = await trips('acc', path); if (t.st !== 200 || t.yj > max || t.main !== 1) bad.push(`${path}: status ${t.st}, yj ${t.yj} (max ${max}), main ${t.main}`); }
  eq(bad, []);
});
await test('weaver bills waiting: the trips do not grow with the number of weavers', async () => {
  await yj.fx.lot({ challan_no: 'FW-A' });
  const one = (await trips('acc', 'weaver-bills')).yj;
  for (let i = 0; i < 12; i++) { const id = 'P_wv' + i; yj.db.raw.prepare('INSERT INTO yj_parties (id, name, is_weaver) VALUES (?, ?, 1)').run(id, 'Sample Weaver ' + i); await yj.fx.lot({ weaver_id: id, challan_no: 'FW-' + i }); }
  const t = await trips('acc', 'weaver-bills'); eq(t.st, 200); ok(t.yj <= 3 && t.yj <= one + 0, `trips ${t.yj} with 12 more weavers (was ${one})`);
  for (let i = 0; i < 12; i++) ok(JSON.stringify(t.body).includes('Sample Weaver ' + i), 'weaver ' + i + ' is in the answer');
});
await test('a long IN list is still cut in parts of 90, and the parts go together as one trip', async () => {
  const ids = Array.from({ length: 250 }, (_, i) => 'X' + i).concat(['P_custX']);
  ydb.trips = 0; const { fastDb } = await import('../yj/fastdb.js');
  const rows = await core.allIn(fastDb(yj.db), 'SELECT id FROM yj_parties WHERE id IN (??)', ids);
  eq([rows.length, rows[0].id, ydb.trips], [1, 'P_custX', 1]);
});

const SPEED = readFileSync(new URL('../yj/schema-zz-speed-indexes.sql', import.meta.url), 'utf8');
await test('the speed schema file only adds indexes (CREATE INDEX IF NOT EXISTS), nothing else', async () => {
  const st = SPEED.split('\n').filter(l => l.trim() && !l.trim().startsWith('--')).join('\n').split(';').map(s => s.trim()).filter(Boolean);
  eq(st.length, 9); for (const s of st) ok(/^CREATE INDEX IF NOT EXISTS yj_[a-z_]+ ON yj_[a-z_]+ \([a-z_, ]+\)$/.test(s), s);
});
await test('the lookups that read a whole table for every row now use an index', async () => {
  const plan = sql => yj.q('EXPLAIN QUERY PLAN ' + sql).map(r => r.detail).join(' | ');
  const want = [
    ['yj_gl_entry', "SELECT g.id, (SELECT GROUP_CONCAT(o.narration) FROM yj_gl o WHERE o.entry_id=g.entry_id AND o.id<>g.id) AS x FROM yj_gl g WHERE g.ledger_id='L'"],
    ['yj_audit_rowact', "SELECT v.id, (SELECT a.by_name FROM yj_audit a WHERE a.row_id=v.id AND a.action='add' LIMIT 1) AS u FROM yj_vouchers v"],
    ['yj_allocs_srcno', "SELECT d.id, (SELECT SUM(a.amount) FROM yj_allocs a WHERE a.src_no=d.dn_no AND a.kind='dn') AS adj FROM yj_debit_notes d"],
    ['yj_sale_challans_order', 'SELECT o.id, (SELECT COUNT(*) FROM yj_sale_challans sc WHERE sc.order_id=o.id) AS n FROM yj_sales_orders o'],
    ['yj_rolls_order', 'SELECT o.id, (SELECT SUM(r.mtr) FROM yj_rolls r WHERE r.booked_order_id=o.id) AS m FROM yj_sales_orders o'],
    ['yj_credit_notes_inv', 'SELECT i.id, (SELECT COUNT(*) FROM yj_credit_notes n WHERE n.invoice_id=i.id AND n.cancelled=0) AS n FROM yj_invoices i'],
    ['yj_grey_lots_q', 'SELECT q.id, EXISTS(SELECT 1 FROM yj_grey_lots x WHERE x.quality_id=q.id) AS used FROM yj_qualities q'],
    ['yj_sales_order_lines_q', 'SELECT q.id, EXISTS(SELECT 1 FROM yj_sales_order_lines x WHERE x.quality_id=q.id) AS used FROM yj_qualities q'],
    ['yj_cheques_voucher', 'SELECT v.id, ch.cheque_no FROM yj_vouchers v LEFT JOIN yj_cheques ch ON ch.voucher_id=v.id']
  ];
  const bad = want.filter(([ix, sql]) => !plan(sql).includes(ix)).map(([ix, sql]) => ix + ': ' + plan(sql));
  eq(bad, []);
});
done();
