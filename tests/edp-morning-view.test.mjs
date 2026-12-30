// EDP morning check (mc): a saved morning check is view-only on the server too. Made-up data only.
// Run: node --no-warnings tests/edp-morning-view.test.mjs
import { makeApp, test, eq, ok, done, today } from './harness.mjs';

const T = today(), OLD = '2026-12-20';
const mc = (date, extra = {}) => ({ kind: 'mc', date, ticks: ['c1'], qty: { butter_60: 50 }, extra: [], notes: '', photos: [], ...extra });
const dr = (date, extra = {}) => ({ kind: 'dr', date, rows: [{ ch: '1', job: 'J1', party: 'Party A', fab: 1, fus: 0, prn: 0, fresh: 5, total: 6 }], purchase: [], ticks: [], times: {}, notes: '', photos: [], ...extra });
const msg = r => String((r.body && r.body.error && r.body.error.message) || '');
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const app = async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  const role = (id, rights) => { a.seed('roles', id, { name: id, rights }); a.seed('ops', id, { name: 'U ' + id, role: id }); };
  role('edp', { edp: 'vae' });     // EDP only: adds and changes reports
  role('adder', { edp: 'va' });    // may add a day, may not change one
  role('see', { edp: 'v' });       // may only look
  return a;
};
const w = (a, who, id, data, extra = {}) => a.write([{ col: 'edp', id, data, ...extra }], who);
// EON-F14-002: an edit of a saved report sends the base it read (the app does this); a save with no base is a new day.
const wb = (a, who, id, data) => { const r = a.DB.raw.prepare("SELECT at FROM docs WHERE col='edp' AND id=?").get(id); return w(a, who, id, data, r ? { base: r.at } : {}); };
const photo = (a, who, id, data) => a.write([{ col: 'att', id, data }], who);

await test('a user with the add right saves a new morning check', async () => {
  const a = await app();
  const r = await w(a, 'edp', 'mc-' + T, mc(T));
  eq(r.status, 200, 'save status');
  eq(a.doc('edp', 'mc-' + T).ticks, ['c1'], 'saved ticks');
});

await test('a saved morning check cannot be changed by a user with the edit right (403, English)', async () => {
  const a = await app();
  await w(a, 'edp', 'mc-' + T, mc(T));
  const r = await w(a, 'edp', 'mc-' + T, mc(T, { ticks: ['c1', 'c2'] }));
  eq(r.status, 403, 'status');
  eq(msg(r), 'A saved morning check cannot be changed. Only an admin can correct it.', 'message');
  eq(a.doc('edp', 'mc-' + T).ticks, ['c1'], 'stored report unchanged');
});

await test('a saved morning check cannot be changed by a user who added it (add right only)', async () => {
  const a = await app();
  await w(a, 'adder', 'mc-' + T, mc(T));
  const r = await w(a, 'adder', 'mc-' + T, mc(T, { notes: 'changed' }));
  eq(r.status, 403, 'status');
  eq(a.doc('edp', 'mc-' + T).notes, '', 'notes unchanged');
});

await test('the same saved morning check sent again unchanged is not refused', async () => {
  const a = await app();
  await w(a, 'edp', 'mc-' + T, mc(T));
  const r = await w(a, 'edp', 'mc-' + T, mc(T));
  eq(r.status, 200, 'status');
});

await test('a photo cannot be added to, or removed from, a saved morning check by a non-admin', async () => {
  const a = await app();
  await w(a, 'edp', 'mc-' + T, mc(T));
  const add = await photo(a, 'edp', 'edp-mc-' + T + '-1', { img: PNG, at: 1 });
  eq(add.status, 403, 'add status');
  eq(msg(add), 'A saved morning check cannot be changed. Only an admin can correct it.', 'add message');
  const del = await a.write([{ col: 'att', id: 'edp-mc-' + T + '-1', del: true }], 'edp');
  eq(del.status, 403, 'delete status');
});

await test('the admin can still correct a saved morning check through the API (existing rule kept)', async () => {
  const a = await app();
  await w(a, 'edp', 'mc-' + T, mc(T));
  const r = await wb(a, 'admin', 'mc-' + T, mc(T, { notes: 'corrected by admin' }));
  eq(r.status, 200, 'status');
  eq(a.doc('edp', 'mc-' + T).notes, 'corrected by admin', 'stored');
});

await test('a user without the add right cannot save a new morning check', async () => {
  const a = await app();
  const r = await w(a, 'see', 'mc-' + T, mc(T));
  eq(r.status, 403, 'status');
  ok(msg(r).length > 0, 'a reason is given');
  eq(a.doc('edp', 'mc-' + T), null, 'nothing saved');
});

await test('old saved morning checks still open for reading (the view-only screen shows them)', async () => {
  const a = await app();
  a.seed('edp', 'mc-' + OLD, { ...mc(OLD), by: 'seed', at: 1 });
  const r = await a.call('GET', 'sync', null, 'see');
  eq(r.status, 200, 'sync status');
  ok(JSON.stringify(r.body).includes('mc-' + OLD), 'the old morning check is sent to a user with the view right');
});

await test('daily reports are not locked by this change (edit right still saves)', async () => {
  const a = await app();
  await w(a, 'edp', 'dr-' + T, dr(T));
  const r = await wb(a, 'edp', 'dr-' + T, dr(T, { notes: 'edited' }));
  eq(r.status, 200, 'status');
  eq(a.doc('edp', 'dr-' + T).notes, 'edited', 'stored');
});

done();
