// Repacking challans (col 'repack'): worn or tried return parcels go out on a challan and come back in parts.
// Made-up data only. Run: node --no-warnings tests/returns-repack.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';

const T = today(), YM = T.slice(2, 4) + T.slice(5, 7), NO = n => 'RP-' + YM + '-' + String(n).padStart(3, '0');
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ret = (awb, extra = {}) => ({ awb, ch: 'Myntra', type: 'cr', cond: 'worn', claim: '', date: T, at: 1, ...extra });
const line = (rid, awb, sent = 1, extra = {}) => ({ rid, awb, ch: 'Myntra', sku: '', sent, back: 0, ...extra });
const ch = (no, lines, extra = {}) => ({ no, date: T, unit: 'Test Repack Bench', status: 'open', lines, rcpts: [], at: 1, ...extra });
const rc = (n, extra = {}) => ({ date: T, fac: 'Main', n, tx: n.map(() => ''), ...extra });
const app = async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('returns', 'r1', ret('TESTAWB0001', { sku: 'T100_M' })); a.seed('returns', 'r2', ret('TESTAWB0002')); a.seed('returns', 'r3', ret('TESTAWB0003', { pc: 7, sku: 'T100_L' }));
  a.seed('returns', 'rg', ret('TESTAWB0009', { cond: 'good' })); a.seed('returns', 'rw', ret('TESTAWB0008', { type: 'wrong' })); a.seed('returns', 'rs', ret('TESTAWB0007', { txn: 'tx1' }));
  const role = (id, rights, extra = {}) => { a.seed('roles', id, { name: id, rights, ...extra }); a.seed('ops', id, { name: 'U ' + id, role: id }); };
  role('add', { dashboard: 'v', sret: 'va', returns: 'va' }); role('edit', { dashboard: 'v', returns: 've' }); role('see', { dashboard: 'v', in: 'va', returns: 'v' }); role('noret', { dashboard: 'v', in: 'va', returns: '' });
  a.seed('ops', 'viewer', { name: 'Looker', role: 'viewer' });
  return a;
};
const w = (a, who, id, data) => a.write([data === null ? { col: 'repack', id, del: true } : { col: 'repack', id, data }], who);
const msg = r => String(r.body && r.body.error && r.body.error.message || '');
const mk = async (a, id = 'c1', lines = [line('r1', 'TESTAWB0001', 5), line('r2', 'TESTAWB0002', 2)], who = 'admin', no = NO(1)) => { const r = await w(a, who, id, ch(no, lines)); if (r.status !== 200) throw new Error('make: ' + r.status + ' ' + msg(r)); return a.doc('repack', id); };

await test('create: saved as open with what the return says (SKU, piece ID, channel), who and when', async () => {
  const a = await app();
  const r = await w(a, 'add', 'c1', ch(NO(1), [line('r1', 'TESTAWB0001', 5, { sku: 'WRONG', ch: 'Other' }), line('r3', 'TESTAWB0003', 1)], { status: 'closed', by: 'someone' }));
  eq(r.status, 200, msg(r)); const d = a.doc('repack', 'c1');
  eq([d.status, d.lines[0].sku, d.lines[0].ch, d.lines[0].back, d.lines[1].pc, d.lines[1].sku, d.rcpts.length], ['open', 'T100_M', 'Myntra', 0, 7, 'T100_L', 0]);
  ok(d.by && d.by !== 'someone' && d.at > 1, 'who and when come from the server');
  ok((r.body.saved || []).some(s => s[0] === 'repack' && s[1] === 'c1'), 'the saved record is sent back');
});
await test('number: the same number is refused, also when two devices save at the same moment', async () => {
  const a = await app(); await mk(a, 'c1', [line('r1', 'TESTAWB0001', 1)]);
  const r = await w(a, 'admin', 'c2', ch(NO(1), [line('r2', 'TESTAWB0002', 1)])); eq(r.status, 400); ok(/duplicate_no/.test(msg(r)), msg(r));
  const b = await app();
  const [x, y] = await Promise.all([w(b, 'admin', 'c1', ch(NO(1), [line('r1', 'TESTAWB0001', 1)])), w(b, 'add', 'c2', ch(NO(1), [line('r2', 'TESTAWB0002', 1)]))]);
  eq([x.status, y.status].sort(), [200, 400]); ok(/duplicate_no/.test(msg(x.status === 400 ? x : y)));
  eq(b.DB.raw.prepare("SELECT count(*) AS n FROM docs WHERE col='repack' AND deleted=0").get().n, 1);
  // the device then takes the next number
  eq((await w(b, 'add', x.status === 400 ? 'c1' : 'c2', ch(NO(2), [line(x.status === 400 ? 'r1' : 'r2', x.status === 400 ? 'TESTAWB0001' : 'TESTAWB0002', 1)]))).status, 200);
});
await test('a return is on one open challan only (also in a race); a cancelled challan frees it', async () => {
  const a = await app(); await mk(a, 'c1', [line('r1', 'TESTAWB0001', 2)]);
  let r = await w(a, 'admin', 'c2', ch(NO(2), [line('r1', 'TESTAWB0001', 1), line('r2', 'TESTAWB0002', 1)])); eq(r.status, 400); ok(/on_challan/.test(msg(r)) && msg(r).includes(NO(1)), msg(r));
  r = await a.write([{ col: 'repack', id: 'c3', data: ch(NO(3), [line('r2', 'TESTAWB0002', 1)]) }, { col: 'repack', id: 'c4', data: ch(NO(4), [line('r2', 'TESTAWB0002', 1)]) }], 'admin'); eq(r.status, 400); ok(/on_challan/.test(msg(r)));
  const b = await app();
  const [x, y] = await Promise.all([w(b, 'admin', 'c1', ch(NO(1), [line('r1', 'TESTAWB0001', 1)])), w(b, 'add', 'c2', ch(NO(2), [line('r1', 'TESTAWB0001', 1)]))]);
  eq([x.status, y.status].sort(), [200, 400]);
  eq((await w(a, 'admin', 'c1', { ...a.doc('repack', 'c1'), status: 'cancelled' })).status, 200);
  eq((await w(a, 'admin', 'c2', ch(NO(2), [line('r1', 'TESTAWB0001', 1)]))).status, 200, 'free again after the cancel');
});
await test('validation: number, date, unit, lines, counts, and what may go to repacking', async () => {
  const a = await app(), L = [line('r1', 'TESTAWB0001', 1)], bad = async (d, re) => { const r = await w(a, 'admin', 'cx', d); eq(r.status, 400, JSON.stringify(d).slice(0, 80)); ok(re.test(msg(r)), msg(r)); };
  await bad(ch('RP-1', L), /challan number/); await bad(ch('CH-' + YM + '-001', L), /challan number/); await bad(ch('RP-0101-001', L), /does not fit its date/);
  await bad(ch(NO(1), L, { date: '2026-13-40' }), /Wrong date/); await bad(ch(NO(1), L, { unit: '   ' }), /repacking unit/); await bad(ch(NO(1), L, { unit: 'x'.repeat(41) }), /repacking unit/);
  await bad(ch(NO(1), L, { status: 'done' }), /Unknown status/); await bad(ch(NO(1), []), /1 to 200/); await bad(ch(NO(1), 'x'), /1 to 200/); await bad(ch(NO(1), [null]), /Bad challan line/);
  await bad(ch(NO(1), [line('r1', 'TESTAWB0001', 0)]), /1 to 999/); await bad(ch(NO(1), [line('r1', 'TESTAWB0001', 1000)]), /1 to 999/); await bad(ch(NO(1), [line('r1', 'TESTAWB0001', 1.5)]), /1 to 999/); await bad(ch(NO(1), [line('r1', 'TESTAWB0001', '2')]), /1 to 999/);
  await bad(ch(NO(1), [line('r1', 'TESTAWB0001', 1), line('r1', 'TESTAWB0001', 1)]), /twice/); await bad(ch(NO(1), [line('r1', 'bad awb!', 1)]), /AWB/); await bad(ch(NO(1), [line('r1', 'TESTAWB0001', 1, { ch: 'Nowhere' })]), /channel/);
  await bad(ch(NO(1), [line('nope', 'TESTAWB0001', 1)]), /not found/); await bad(ch(NO(1), [line('r1', 'TESTAWB0002', 1)]), /not found/); await bad(ch(NO(1), [line('rg', 'TESTAWB0009', 1)]), /Worn or tried/);
  await bad(ch(NO(1), [line('rw', 'TESTAWB0008', 1)]), /Wrong RTO/); await bad(ch(NO(1), [line('rs', 'TESTAWB0007', 1)]), /already in stock/); await bad(ch(NO(1), [line('r3', 'TESTAWB0003', 2)]), /one piece/);
  await bad(ch(NO(1), L, { rcpts: [rc([1])] }), /no receipt yet/); await bad(ch(NO(1), L, { note: 'x'.repeat(301) }), /too long/);
  eq(a.doc('repack', 'cx'), null);
});
await test('date rule: not after today (India date), for an admin too; an earlier date is fine', async () => {
  const a = await app(), tm = addDays(T, 1), ym = tm.slice(2, 4) + tm.slice(5, 7);
  for (const who of ['admin', 'add']) { const r = await w(a, who, 'cf', ch('RP-' + ym + '-001', [line('r1', 'TESTAWB0001', 1)], { date: tm })); eq(r.status, 400); ok(/future/.test(msg(r)), msg(r)); }
  const y = addDays(T, -1); eq((await w(a, 'admin', 'cy', ch('RP-' + y.slice(2, 4) + y.slice(5, 7) + '-001', [line('r1', 'TESTAWB0001', 1)], { date: y }))).status, 200);
  a.DB.raw.prepare("UPDATE docs SET data=? WHERE col='settings' AND id='main'").run(JSON.stringify({ facs: ['Main'], lockDate: T }));
  const r = await w(a, 'add', 'cl', ch(NO(5), [line('r2', 'TESTAWB0002', 1)])); eq(r.status, 403); ok(/locked/.test(msg(r)));
});
await test('rights: a viewer cannot write; no Returns right = no read and no write; see-only cannot write; add makes and receives; edit receives only', async () => {
  const a = await app(); await mk(a);
  const cols = async who => new Set((await a.call('GET', 'sync?since=0', null, who)).body.docs.map(d => d[0]));
  ok((await cols('admin')).has('repack') && (await cols('add')).has('repack') && (await cols('see')).has('repack') && (await cols('viewer')).has('repack'), 'readers get the challans at boot');
  ok(!(await cols('noret')).has('repack'), 'no Returns right: challans are not sent');
  eq((await a.call('GET', 'doc/repack/c1', null, 'noret')).status, 403); eq((await a.call('GET', 'doc/repack/c1', null, 'see')).status, 200);
  const nw = ch(NO(2), [line('r3', 'TESTAWB0003', 1)]);
  eq((await w(a, 'viewer', 'c2', nw)).status, 403); eq((await w(a, 'noret', 'c2', nw)).status, 403); eq((await w(a, 'see', 'c2', nw)).status, 403); eq((await w(a, 'edit', 'c2', nw)).status, 403);
  const rcv = (who, n) => w(a, who, 'c1', { ...a.doc('repack', 'c1'), rcpts: [...a.doc('repack', 'c1').rcpts, rc(n)] });
  eq((await rcv('viewer', [1, 0])).status, 403); eq((await rcv('see', [1, 0])).status, 403); eq((await rcv('noret', [1, 0])).status, 403);
  eq((await rcv('edit', [1, 0])).status, 200); eq((await rcv('add', [1, 0])).status, 200); eq((await w(a, 'add', 'c2', nw)).status, 200);
  eq((await w(a, 'add', 'c2', { ...a.doc('repack', 'c2'), status: 'cancelled' })).status, 403, 'only an admin cancels'); eq((await w(a, 'add', 'c2', null)).status, 403, 'only an admin deletes');
  eq(a.doc('repack', 'c1').lines[0].back, 2);
});
await test('receive in two parts: Open → Partly back → Closed; each receipt keeps its date, who and counts', async () => {
  const a = await app(); let d = await mk(a); eq(d.status, 'open');
  let r = await w(a, 'add', 'c1', { ...d, status: 'closed', rcpts: [rc([3, 0], { by: 'fake', at: 5, byName: 'Tester One' })] }); eq(r.status, 200, msg(r));
  d = a.doc('repack', 'c1'); eq([d.status, d.lines[0].back, d.lines[1].back], ['part', 3, 0]); ok(d.rcpts[0].by !== 'fake' && d.rcpts[0].at > 5 && d.rcpts[0].byName === 'Tester One', 'who and when from the server');
  r = await w(a, 'edit', 'c1', { ...d, rcpts: [...d.rcpts, rc([2, 2], { fac: 'Second' })] }); eq(r.status, 200, msg(r));
  d = a.doc('repack', 'c1'); eq([d.status, d.lines[0].back, d.lines[1].back, d.rcpts.length, d.rcpts[1].fac], ['closed', 5, 2, 2, 'Second']);
  eq(d.rcpts[0].n, [3, 0]); ok(d.rcpts[0].by !== d.rcpts[1].by, 'each receipt has its own user');
});
await test('over-receive, negative and wrong counts are refused; nothing changes', async () => {
  const a = await app(); const d = await mk(a), bad = async (rcpt, re) => { const r = await w(a, 'admin', 'c1', { ...a.doc('repack', 'c1'), rcpts: [...a.doc('repack', 'c1').rcpts, rcpt] }); eq(r.status, 400, JSON.stringify(rcpt)); ok(re.test(msg(r)), msg(r)); };
  await bad(rc([6, 0]), /More pieces received back than were sent/); await bad(rc([-1, 1]), /whole number/); await bad(rc([1.5, 0]), /whole number/); await bad(rc([1]), /whole number/); await bad(rc([0, 0]), /how many pieces/);
  await bad(rc([1, 0], { fac: '' }), /facility/); await bad(rc([1, 0], { fac: 'Nowhere' }), /not in your list/); await bad(rc([1, 0], { date: addDays(T, 1) }), /future/); await bad(rc([1, 0], { date: addDays(T, -1) }), /before the challan date/);
  await bad(rc([1, 0], { tx: ['', 'tq9'] }), /stock entry link/);
  eq((await w(a, 'admin', 'c1', { ...d, rcpts: [rc([3, 0])] })).status, 200);
  await bad(rc([3, 0]), /More pieces/); // 3 + 3 > 5
  eq(a.doc('repack', 'c1').lines[0].back, 3);
  // two devices save a receipt from the same copy: the second is told, not added on top
  const cur = a.doc('repack', 'c1'), at = a.DB.raw.prepare("SELECT at FROM docs WHERE col='repack' AND id='c1'").get().at;
  const s1 = await a.write([{ col: 'repack', id: 'c1', base: at, data: { ...cur, rcpts: [...cur.rcpts, rc([2, 0])] } }], 'admin'); eq(s1.status, 200);
  const s2 = await a.write([{ col: 'repack', id: 'c1', base: at, data: { ...cur, rcpts: [...cur.rcpts, rc([2, 0])] } }], 'add'); eq(s2.status, 409);
  eq(a.doc('repack', 'c1').lines[0].back, 5);
});
await test('a saved challan and a saved receipt cannot be changed or removed; a stock entry link can be filled in', async () => {
  const a = await app(); let d = await mk(a); const bad = async (x, re) => { const r = await w(a, 'admin', 'c1', x); eq(r.status, 400); ok(re.test(msg(r)), msg(r)); };
  await bad({ ...d, unit: 'Other unit' }, /cannot be changed/); await bad({ ...d, lines: [{ ...d.lines[0], sent: 9 }, d.lines[1]] }, /cannot be changed/); await bad({ ...d, lines: [d.lines[0]] }, /cannot be changed/); await bad({ ...d, no: NO(7) }, /cannot be changed/);
  eq((await w(a, 'add', 'c1', { ...d, rcpts: [rc([3, 1])] })).status, 200); d = a.doc('repack', 'c1');
  await bad({ ...d, rcpts: [] }, /cannot be removed/); await bad({ ...d, rcpts: [{ ...d.rcpts[0], n: [1, 1] }] }, /cannot be changed/); await bad({ ...d, rcpts: [{ ...d.rcpts[0], fac: 'Second' }] }, /cannot be changed/);
  const r = await a.write([{ col: 'repack', id: 'c1', data: { ...d, rcpts: [{ ...d.rcpts[0], tx: ['tq1', ''] }] } }, { col: 'returns', id: 'r1', data: { ...a.doc('returns', 'r1'), txn: 'tq1' } }], 'add'); eq(r.status, 200, msg(r));
  eq([a.doc('repack', 'c1').rcpts[0].tx, a.doc('returns', 'r1').txn, a.doc('repack', 'c1').status], [['tq1', ''], 'tq1', 'part']);
  // without the challan in the same save, a user who did not scan the parcel and has no edit right cannot link it
  eq((await a.write([{ col: 'returns', id: 'r2', data: { ...a.doc('returns', 'r2'), txn: 'tq2' } }], 'add')).status, 403);
});
await test('cancel: admin only, only while nothing is received; a cancelled challan stays cancelled and only then can be deleted', async () => {
  const a = await app(); let d = await mk(a);
  eq((await w(a, 'admin', 'c1', null)).status, 400, 'not deleted while open');
  eq((await w(a, 'admin', 'c1', { ...d, rcpts: [rc([1, 0])] })).status, 200); d = a.doc('repack', 'c1');
  let r = await w(a, 'admin', 'c1', { ...d, status: 'cancelled' }); eq(r.status, 400); ok(/cannot be cancelled/.test(msg(r)), msg(r));
  r = await w(a, 'admin', 'c1', { ...d, rcpts: [], status: 'cancelled' }); eq(r.status, 400);
  eq((await w(a, 'admin', 'c1', null)).status, 400, 'a challan with a receipt is not deleted');
  d = await mk(a, 'c2', [line('r3', 'TESTAWB0003', 1)], 'add', NO(2));
  eq((await w(a, 'add', 'c2', { ...d, status: 'cancelled' })).status, 403);
  eq((await w(a, 'admin', 'c2', { ...d, status: 'cancelled' })).status, 200); d = a.doc('repack', 'c2'); ok(d.status === 'cancelled' && d.cancelledBy && d.cancelledAt, 'who cancelled and when');
  r = await w(a, 'admin', 'c2', { ...d, status: 'open' }); eq(r.status, 400); ok(/cancelled/.test(msg(r)));
  eq((await w(a, 'admin', 'c3', ch(NO(2), [line('r3', 'TESTAWB0003', 1)]))).status, 400, 'the number of a cancelled challan is not used again');
  eq((await w(a, 'admin', 'c2', null)).status, 200); eq(a.doc('repack', 'c2'), null);
});
await test('an existing return save still works as before (no change to the Returns rules)', async () => {
  const a = await app();
  eq((await a.write([{ col: 'returns', id: 'n1', data: ret('TESTAWB0100', { cond: 'good' }) }], 'add')).status, 200);
  eq((await a.write([{ col: 'returns', id: 'n1', data: { ...a.doc('returns', 'n1'), txn: 'tz1' } }], 'add')).status, 200, 'own link, as before');
  eq((await a.write([{ col: 'returns', id: 'r1', data: { ...a.doc('returns', 'r1'), note: 'x' } }], 'add')).status, 403, 'add-only still cannot edit');
});
await test('the checks run again inside the save: a number or a parcel taken between the check and the save stops it', async () => {
  for (const [other, re] of [[ch(NO(1), [line('r2', 'TESTAWB0002', 1)]), /duplicate_no/], [ch(NO(2), [line('r1', 'TESTAWB0001', 1)]), /on_challan/]]) {
    const a = await app(), batch = a.env.DB.batch.bind(a.env.DB); let once = true;
    a.env.DB.batch = async list => { if (once) { once = false; a.seed('repack', 'other', other); } return batch(list); }; // another device saves in between
    const r = await w(a, 'admin', 'c1', ch(NO(1), [line('r1', 'TESTAWB0001', 1)])); eq(r.status, 400, msg(r)); ok(re.test(msg(r)), msg(r)); eq(a.doc('repack', 'c1'), null);
  }
});
done();
