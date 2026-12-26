// Speed: reads that start together go to D1 as one batch (same answers, errors stay with their own query), and every
// answer says who it was made for. node tests/yj-speed.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';
import { fastDb } from '../yj/fastdb.js';

const yj = await makeYj();
const count = db => { const n = { batch: 0 }; const b = db.batch.bind(db); db.batch = l => { n.batch++; return b(l); }; return n; };

await test('reads started together are one batch, with the same answers as one by one', async () => {
  const n = count(yj.db), f = fastDb(yj.db);
  const [a, b, c] = await Promise.all([f.prepare('SELECT id FROM yj_parties WHERE id=?').bind('P_custX').first(), f.prepare('SELECT id FROM yj_qualities ORDER BY id').bind().all(), f.prepare('SELECT id FROM yj_parties WHERE id=?').bind('none').first()]);
  eq(n.batch, 1); eq(a.id, 'P_custX'); eq(b.results.length, 2); eq(c, null);
});
await test('a bad query fails alone; a write is not queued behind the answer', async () => {
  const f = fastDb(yj.db);
  const r = await Promise.allSettled([f.prepare('SELECT id FROM yj_parties WHERE id=?').bind('P_custX').first(), f.prepare('SELECT nothing FROM nowhere').bind().all()]);
  eq(r[0].status, 'fulfilled'); eq(r[1].status, 'rejected');
  const read = f.prepare("SELECT COUNT(*) AS n FROM yj_colours").bind().first();
  await f.prepare("INSERT INTO yj_colours (id, name) VALUES ('C_new','New')").bind().run();
  eq((await read).n, 2); // the read was issued before the write
});
await test('the stamp changes with the person and their rights, and not otherwise', async () => {
  const stamp = async who => (await yj.app.mod.onRequest({ request: new Request('http://localhost/api/yj/boot', { headers: { 'x-dev-user': who } }), env: yj.env, waitUntil: () => {} })).headers.get('x-yj-stamp');
  const a = await stamp('admin'), b = await stamp('yjacc');
  ok(a && b && a !== b); eq(await stamp('yjacc'), b);
  yj.db.raw.prepare("UPDATE yj_users SET role='godown' WHERE op='yjacc'").run();
  ok((await stamp('yjacc')) !== b);
});
done();
