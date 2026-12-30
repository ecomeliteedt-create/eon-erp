// YJ masters and stock hunt fixes (party delete references, finish transfer write-before-check). Made-up data only.
// Run: node tests/hunt-yjmaster.test.mjs
import { makeYj, core, TODAY, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const S = yj.S;
const c = yj.c();
const newParty = async (id, name, roles) => {
  await core.batch(yj.db, [core.ins(c, 'yj_parties', { id, name, ...Object.fromEntries(roles.map(r => [core.ROLE_COL[r], 1])), city: 'Sample City', state_code: '24', state: 'Gujarat', phone: '0000000000' })]);
  return id;
};

await test('HUNT-YJM-01 a party that has a 26AS tax row cannot be deleted (its tax row would be left with no party)', async () => {
  const id = await newParty('P_HUNT_TDS', 'Sample Party TDS', ['customer']);
  await core.batch(yj.db, [core.ins(c, 'yj_tds_26as', { id: 'T26_HUNT', fy: '2627', party_id: id, deductor_tan: 'SRTA00000A', deductor_name: 'Sample Deductor', section: '194C', amount_paid: 100000, tds: 1000, date: TODAY })]);
  const r = await yj.api('DELETE', 'parties/' + id, {}, 'owner');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  eq(yj.q1('SELECT id FROM yj_parties WHERE id=?', id) ? 1 : 0, 1, 'party still there');
});

await test('HUNT-YJM-01 a customer with a roll booked for it cannot be deleted', async () => {
  const id = await newParty('P_HUNT_BOOK', 'Sample Party Booked', ['customer']);
  const rl = await yj.fx.rolls({ count: 1 });
  await core.batch(yj.db, [core.upd(c, 'yj_rolls', rl[0].id, { status: 'booked', booked_party_id: id, booked_order_id: 'SO_NOPE' })]);
  const r = await yj.api('DELETE', 'parties/' + id, {}, 'owner');
  eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
});

await test('HUNT-YJM-02 a finish transfer that finds its roll changed at save writes nothing', async () => {
  const [rl] = await yj.fx.rolls({ count: 1 });
  // a second godown and rack so the transfer is valid
  const gd2 = 'GD_HUNT2', rk2 = 'RK_HUNT2';
  await core.batch(yj.db, [core.ins(c, 'yj_godowns', { id: gd2, name: 'Sample Godown Hunt', active: 1 }), core.ins(c, 'yj_racks', { id: rk2, godown_id: gd2, name: 'H-1' })]);
  // the roll is taken out of stock between the read and the save: a wrapper turns it into Sold just before the batch runs
  const realBatch = yj.db.batch.bind(yj.db);
  const before = yj.q1("SELECT COUNT(*) AS n FROM yj_roll_transfers WHERE roll_id=?", rl.id).n;
  let flipped = false;
  yj.db.batch = async list => {
    if (!flipped && list.some(x => /yj_roll_transfers/.test(String(x && x.sql)))) { flipped = true; yj.db.raw.prepare("UPDATE yj_rolls SET status='sold' WHERE id=?").run(rl.id); }
    return realBatch(list);
  };
  try {
    const r = await yj.api('POST', 'finish/transfer', { roll_ids: [rl.id], to_godown_id: gd2, to_rack_id: rk2, date: TODAY }, 'owner');
    eq(r.status, 409, 'refused: ' + JSON.stringify(r.body));
  } finally { yj.db.batch = realBatch; }
  eq(yj.q1("SELECT COUNT(*) AS n FROM yj_roll_transfers WHERE roll_id=?", rl.id).n, before, 'no transfer record left behind');
  eq(flipped, true, 'the roll was changed before the transfer was saved');
});

done();
