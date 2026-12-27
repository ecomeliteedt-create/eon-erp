// Group owner when an admin pauses or removes the owner (finder F04-002, owner decision: "Admin should choose").
// Made-up data only. Run: node --no-warnings tests/chat-owner-admin.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

async function chatApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'ud', { name: 'Dhruv Test', role: 'staff' });
  a.seed('ops', 'ux', { name: 'Admin Test', role: 'admin' });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who);
  const n = (sql, ...args) => a.DB.raw.prepare(sql).get(...args).n;
  const by = c => a.DB.raw.prepare('SELECT by FROM chat_rooms WHERE id = ?').get(c).by;
  const userOf = id => a.doc('ops', id);
  const pause = (id, extra = {}) => ({ col: 'ops', id, data: { ...userOf(id), active: false, ...extra } });
  const remove = id => ({ col: 'ops', id, data: { ...userOf(id), active: false, removed: Date.now() }, del: undefined });
  const group = async (owner, members, name = 'Owner Team') => (await P('group', { name, members }, owner)).body.c;
  return { ...a, P, n, by, userOf, pause, remove, group };
}

// ---- admin pauses an owner: the save is refused until a new owner is chosen from the group's members ----
await test('owner: pausing an owner who has a group is refused until a new owner is chosen', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']);
  const r = await a.write([a.pause('ua')], 'ux');
  eq(r.status, 400, 'refused without a choice');
  eq(r.body.error.code, 'owner_needed', 'code says an owner must be chosen');
  eq(r.body.error.groups.length, 1, 'one group is listed');
  eq(r.body.error.groups[0].id, g, 'it is the group of the owner');
  eq(r.body.error.groups[0].members.map(m => m.id).sort(), ['ub', 'uc'], 'only the members other than the owner can be chosen');
  ok(a.userOf('ua').active !== false, 'the owner was not paused');
  eq(a.by(g), 'ua', 'the owner did not move');
});

await test('owner: the pause is saved with a chosen owner, and the chosen owner can add and remove members', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']);
  const r = await a.call('POST', 'write', { ops: [a.pause('ua')], picks: { [g]: 'ub' } }, 'ux');
  eq(r.status, 200, 'saved with the choice');
  eq(a.userOf('ua').active, false, 'the owner is paused');
  eq(a.by(g), 'ub', 'the chosen member is the owner');
  eq((await a.P('edit', { c: g, add: ['ud'] }, 'ub')).status, 200, 'the new owner can add a member');
  eq((await a.P('edit', { c: g, remove: ['uc'] }, 'ub')).status, 200, 'the new owner can remove a member');
  eq(a.n('SELECT COUNT(*) AS n FROM chat_members WHERE chat = ? AND uid = ? AND gone = 0', g, 'ud'), 1, 'the added member is in the group');
});

await test('owner: a chosen person who is not a member of the group is refused', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']);
  const r = await a.call('POST', 'write', { ops: [a.pause('ua')], picks: { [g]: 'ud' } }, 'ux');
  eq(r.status, 400, 'refused');
  eq(r.body.error.code, 'owner_needed', 'the choice is asked again');
  ok(a.userOf('ua').active !== false, 'the owner was not paused');
  eq(a.by(g), 'ua', 'the owner did not move');
});

await test('owner: the owner cannot be chosen again as the new owner', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const r = await a.call('POST', 'write', { ops: [a.pause('ua')], picks: { [g]: 'ua' } }, 'ux');
  eq(r.status, 400, 'refused');
  eq(a.by(g), 'ua', 'the owner did not move');
});

await test('owner: a save that pauses an owner with two groups needs a choice for each group', async () => {
  const a = await chatApp(), g1 = await a.group('ua', ['ub'], 'First'), g2 = await a.group('ua', ['uc'], 'Second');
  const one = await a.call('POST', 'write', { ops: [a.pause('ua')], picks: { [g1]: 'ub' } }, 'ux');
  eq(one.status, 400, 'refused with one choice only');
  eq(one.body.error.groups.map(x => x.id), [g2], 'the group without a choice is listed');
  const both = await a.call('POST', 'write', { ops: [a.pause('ua')], picks: { [g1]: 'ub', [g2]: 'uc' } }, 'ux');
  eq(both.status, 200, 'saved with both choices');
  eq([a.by(g1), a.by(g2)], ['ub', 'uc'], 'both groups have their chosen owner');
});

await test('owner: removing a user who owns a group asks for a new owner in the same way', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  const r = await a.write([a.remove('ua')], 'ux');
  eq(r.body.error.code, 'owner_needed', 'refused without a choice');
  eq((await a.call('POST', 'write', { ops: [a.remove('ua')], picks: { [g]: 'ub' } }, 'ux')).status, 200, 'saved with the choice');
  eq(a.by(g), 'ub', 'the chosen member is the owner');
});

await test('owner: a group whose only other member is gone needs no choice (nobody to hand it to)', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  a.DB.raw.prepare("UPDATE chat_members SET gone = 1 WHERE chat = ? AND uid = 'ub'").run(g);
  eq((await a.write([a.pause('ua')], 'ux')).status, 200, 'the pause is saved');
  eq(a.by(g), 'ua', 'the group keeps its owner until someone is added and an admin picks one');
});

await test('owner: a user who owns no group is paused without any choice', async () => {
  const a = await chatApp(); await a.group('ua', ['ub']);
  eq((await a.write([a.pause('ud')], 'ux')).status, 200, 'paused as before');
});

await test('owner: a non-admin cannot pause the owner or choose the new owner', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']);
  const r = await a.call('POST', 'write', { ops: [a.pause('ua')], picks: { [g]: 'ub' } }, 'ub');
  eq(r.status, 403, 'a staff member cannot save a user');
  eq(a.by(g), 'ua', 'the owner did not move');
  const o = await a.P('owner', { c: g, to: 'ub' }, 'uc');
  eq(o.status, 403, 'a member cannot change the owner');
  eq(a.by(g), 'ua', 'still the same owner');
});

// ---- the automatic handover on leave stays ----
await test('owner: when the owner leaves, the longest member takes the group (unchanged)', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']);
  eq((await a.P('leave', { c: g }, 'ua')).status, 200, 'the owner left');
  eq(['ub', 'uc'].includes(a.by(g)), true, 'a member is the owner now');
});

// ---- an admin changes the owner at any time, from the group info ----
await test('owner: an admin who is in the group can change its owner at any time', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub', 'uc']);
  await a.P('edit', { c: g, add: ['ux'] }, 'ua');
  const r = await a.P('owner', { c: g, to: 'uc' }, 'ux');
  eq(r.status, 200, 'the admin changed the owner');
  eq(a.by(g), 'uc', 'the new owner is set');
  eq((await a.P('edit', { c: g, name: 'Renamed' }, 'uc')).status, 200, 'the new owner can rename the group');
});

await test('owner: an admin cannot make a non-member the owner', async () => {
  const a = await chatApp(), g = await a.group('ua', ['ub']);
  await a.P('edit', { c: g, add: ['ux'] }, 'ua');
  const r = await a.P('owner', { c: g, to: 'ud' }, 'ux');
  eq(r.status, 400, 'refused');
  eq(a.by(g), 'ua', 'the owner did not move');
});

await test('owner: an announcement chat has no owner change (only groups)', async () => {
  const a = await chatApp(), d = (await a.P('open', { to: 'ub' }, 'ua')).body.c;
  eq((await a.P('owner', { c: d, to: 'ub' }, 'ux')).status, 404, 'an admin who is not in the direct chat cannot see it');
  eq((await a.P('owner', { c: d, to: 'ub' }, 'ua')).status, 403, 'only an admin can change an owner, so a member of a direct chat is refused');
  const admin = await a.P('owner', { c: d, to: 'ub' }, 'ux');
  eq(admin.status, 404, 'and an admin who is not in the direct chat cannot see it');
});

done();
