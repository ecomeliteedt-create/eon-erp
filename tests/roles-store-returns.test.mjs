// Store and Returns rights per role (T3), "see prices" needed to set sale price / MRP (R170, R222), and salary of a month
// with no handled piece shared over the stock (R195). Made-up data only. Run: node --no-warnings tests/roles-store-returns.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done, today } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const T = today();
const item = (name = 'Test Tape') => ({ name, unit: 'pcs', active: true });
const mv = (type = 'add', qty = 5) => ({ item: 's1', type, qty, date: T });
const ret = (awb, extra = {}) => ({ awb, ch: 'Other', type: 'cr', cond: 'good', claim: '', date: T, at: 1, ...extra });
const app = async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('store', 's1', item()); a.seed('storemv', 'm1', mv()); a.seed('returns', 'r1', ret('AWB0001'));
  const role = (id, rights, extra = {}) => { a.seed('roles', id, { name: id, rights, ...extra }); a.seed('ops', id, { name: 'U ' + id, role: id }); };
  role('old', { dashboard: 'v', in: 'va' });                                  // saved before the rows existed
  role('oldview', { dashboard: 'v', overview: 'v' });                          // old role that can only look
  role('norights', { dashboard: 'v', in: 'va', store: '', returns: '' });
  role('see', { dashboard: 'v', in: 'va', store: 'v', returns: 'v' });
  role('add', { dashboard: 'v', in: 'va', sret: 'va', store: 'va', returns: 'va' });
  role('edit', { dashboard: 'v', store: 've', returns: 've' });
  role('onlystore', { dashboard: 'v', store: 'vae', returns: '' });
  a.seed('ops', 'staff', { name: 'Plain Staff', role: 'staff' }); a.seed('ops', 'viewer', { name: 'Looker', role: 'viewer' });
  return a;
};
const cols = async (a, who, since = 0) => { const r = await a.call('GET', 'sync?since=' + since, null, who); if (!r.body.docs) throw new Error(who + ' ' + r.status + ' ' + JSON.stringify(r.body)); return new Set(r.body.docs.map(d => d[0])); };
const w = (a, who, col, id, data) => a.write([data === null ? { col, id, del: true } : { col, id, data }], who);
const st = async (a, who) => [
  (await w(a, who, 'store', 'n' + who, item('Item ' + who))).status,          // add item
  (await w(a, who, 'store', 's1', { ...item(), note: who })).status,          // edit item
  (await w(a, who, 'storemv', 'mv' + who, mv('use', 1))).status,              // add movement
  (await w(a, who, 'returns', 'n' + who, ret('NEW' + who.toUpperCase()))).status, // add return
  (await w(a, who, 'returns', 'r1', { ...a.doc('returns', 'r1'), note: who })).status]; // edit return

await test('no entry on the role: every user keeps what they had (see, add, edit); view-only roles keep seeing only', async () => {
  const a = await app();
  for (const who of ['old', 'staff']) {
    const c = await cols(a, who); ok(c.has('store') && c.has('storemv') && c.has('returns'), who + ' sees all');
    eq(await st(a, who), [200, 200, 200, 200, 200], who);
    ok(!/-st|-rt/.test((await a.call('GET', 'me', null, who)).body.lv), 'level string as before (no forced reload)');
  }
  for (const who of ['oldview', 'viewer']) {
    const c = await cols(a, who); ok(c.has('store') && c.has('returns'), who + ' sees');
    eq(await st(a, who), [403, 403, 403, 403, 403], who);
  }
});

await test('a role without Store and Returns: nothing is sent, read or written (403), also by id and by re-sending a saved record', async () => {
  const a = await app();
  const c = await cols(a, 'norights'); ok(!c.has('store') && !c.has('storemv') && !c.has('returns'), [...c].join());
  const c2 = await cols(a, 'norights', 1); ok(!c2.has('store') && !c2.has('storemv') && !c2.has('returns'), 'also in later syncs');
  for (const p of ['doc/store/s1', 'doc/storemv/m1', 'doc/returns/r1']) eq((await a.call('GET', p, null, 'norights')).status, 403, p);
  eq(await st(a, 'norights'), [403, 403, 403, 403, 403]);
  eq((await w(a, 'norights', 'store', 's1', a.doc('store', 's1'))).status, 403, 'unchanged resend');
  eq((await w(a, 'norights', 'returns', 'r1', a.doc('returns', 'r1'))).status, 403, 'unchanged resend');
  eq((await a.call('GET', 'logs', null, 'norights')).status, 403, 'activity log stays admin only');
  ok(/-st-rt/.test((await a.call('GET', 'me', null, 'norights')).body.lv), 'the device reloads its copy');
  eq((await w(a, 'norights', 'txns', 'in1', { type: 'in', no: 'IN-1', date: T, party: 'V', status: 'ok', lines: [] })).status !== 403, true, 'other rights untouched');
});

await test('see only cannot add or edit; add cannot edit; edit cannot add; nobody but an admin deletes', async () => {
  const a = await app();
  ok((await cols(a, 'see')).has('returns'));
  eq(await st(a, 'see'), [403, 403, 403, 403, 403], 'see');
  eq(await st(a, 'add'), [200, 403, 200, 200, 403], 'add');
  eq(await st(a, 'edit'), [403, 200, 403, 403, 200], 'edit');
  for (const who of ['add', 'edit', 'old']) for (const [c, id] of [['store', 's1'], ['storemv', 'm1'], ['returns', 'r1']]) eq((await w(a, who, c, id, null)).status, 403, who + ' delete ' + c);
  const c = await cols(a, 'onlystore'); ok(c.has('store') && !c.has('returns'));
  eq(await st(a, 'onlystore'), [200, 200, 200, 403, 403], 'only store');
});

await test('add right: the stock-entry link of a just scanned return is saved; other changes and other people\'s returns are not', async () => {
  const a = await app();
  eq((await w(a, 'add', 'returns', 'sc', ret('SCAN1'))).status, 200);
  eq((await w(a, 'add', 'returns', 'sc', { ...a.doc('returns', 'sc'), txn: 't99', note: 'x' })).status, 403, 'link plus another change');
  eq((await w(a, 'add', 'returns', 'sc', { ...a.doc('returns', 'sc'), txn: 't99' })).status, 200, 'link only');
  eq((await w(a, 'add', 'returns', 'sc', { ...a.doc('returns', 'sc'), txn: 't100' })).status, 403, 'a link already there');
  eq((await w(a, 'add', 'returns', 'r1', { ...a.doc('returns', 'r1'), txn: 't99' })).status, 403, 'someone else\'s return');
});

await test('admin keeps everything, delete included', async () => {
  const a = await app();
  eq(await st(a, 'admin'), [200, 200, 200, 200, 200]);
  eq((await w(a, 'admin', 'returns', 'r1', null)).status, 200);
  ok((await cols(a, 'admin')).has('storemv'));
});

/* ---------- sale price and MRP need "see prices" (R170 / R222) ---------- */
const prod = (code, extra = {}) => ({ code, name: 'Test ' + code, sizes: ['M', 'L'], ...extra });
const papp = async () => {
  const a = await makeApp();
  a.seed('products', 'p1', prod('T1', { sale: { M: 500, L: 520 }, mrp: { M: 900, L: 900 } }));
  a.seed('products', 'p0', prod('T0'));
  a.seed('roles', 'nm', { name: 'nm', rights: { catalog: 'vaed' }, money: false }); a.seed('ops', 'nm', { name: 'NM', role: 'nm' });
  a.seed('roles', 'mm', { name: 'mm', rights: { catalog: 'vaed' }, money: true }); a.seed('ops', 'mm', { name: 'MM', role: 'mm' });
  return a;
};
const price = id => a => [a.doc('products', id).sale, a.doc('products', id).mrp];
await test('price: edit by a user without "see prices" keeps the stored sale and MRP, whatever is sent', async () => {
  const a = await papp();
  for (const [sale, mrp] of [[{ M: 1, L: 2 }, { M: 3, L: 4 }], [{ M: 0, L: 0 }, { M: 0, L: 0 }], [undefined, undefined], [7, 8], [null, null], [{}, {}]]) {
    eq((await w(a, 'nm', 'products', 'p1', prod('T1', { sale, mrp, name: 'N' }))).status, 200);
    eq(price('p1')(a), [{ M: 500, L: 520 }, { M: 900, L: 900 }], JSON.stringify(sale));
  }
});
await test('price: a product without a price gets none from such a user; a new product (single and bulk part) has none', async () => {
  const a = await papp();
  eq((await w(a, 'nm', 'products', 'p0', prod('T0', { sale: { M: 10 }, mrp: { M: 20 } }))).status, 200);
  eq(price('p0')(a), [undefined, undefined]);
  const r = await a.write([{ col: 'products', id: 'n1', data: prod('T5', { sale: { M: 10 }, mrp: { M: 20 } }) }, { col: 'products', id: 'n2', data: prod('T6', { sale: 99, mrp: 100 }) }], 'nm', { bulk: true });
  eq(r.status, 200, JSON.stringify(r.body));
  eq(price('n1')(a), [{}, {}]); eq(price('n2')(a), [{}, {}]);
  // a new size on an old product gets no price either
  eq((await w(a, 'nm', 'products', 'p1', prod('T1', { sizes: ['M', 'L', 'XL'], sale: { XL: 5 }, mrp: { XL: 6 } }))).status, 200);
  eq(price('p1')(a), [{ M: 500, L: 520 }, { M: 900, L: 900 }]);
});
await test('price: a user with "see prices" and an admin set and change them', async () => {
  const a = await papp();
  for (const [who, v] of [['mm', 610], ['admin', 620]]) {
    eq((await w(a, who, 'products', 'p1', prod('T1', { sale: { M: v }, mrp: { M: v + 100 } }))).status, 200);
    eq(price('p1')(a), [{ M: v }, { M: v + 100 }], who);
    eq((await w(a, who, 'products', 'new' + who, prod('N' + who, { sale: { M: v }, mrp: { M: v } }))).status, 200);
    eq(price('new' + who)(a), [{ M: v }, { M: v }]);
  }
});

/* ---------- R195: salary and other expenses of a month with no handled piece ---------- */
const src = f => readFileSync(path.join(root, 'public/js', f), 'utf8');
function cut(text, name) {
  const fi = text.indexOf('function ' + name + '(');
  if (fi >= 0) { let i = text.indexOf('{', fi), d = 0; for (; i < text.length; i++) { if (text[i] === '{') d++; else if (text[i] === '}' && --d === 0) break; } return text.slice(fi, i + 1); }
  const ci = text.search(new RegExp('\\n(const|let) ' + name + ' = '));
  return text.slice(ci + 1, text.indexOf('\n', ci + 1));
}
const hcBox = (pieces, hold, td = '2026-03-10') => {
  const box = vm.createContext({ D: { costs: { _holding: { hold } }, settings: {} }, V: { pc: pieces, vt: {}, pcPool: {} }, srvToday: () => td, agRate: () => 0, ipd: () => 0, hcC: null,
    dayNo: s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; } });
  const a = src('aging.js');
  for (const n of ['HC', 'HC_K', 'hcDay', 'mDays', 'HC_MOVE', 'hcBill', 'hcRent', 'hcUntracked', 'hcCalc', 'hcPart']) vm.runInContext(cut(a, n).replace(/^(const|let) /, 'var '), box);
  for (const n of ['AG', 'agRates', 'intFac']) vm.runInContext(cut(src('core.js'), n).replace(/^(const|let) /, 'var '), box); // holding interest (F10-001) is read from core.js
  return box;
};
const piece = (n, since, extra = {}) => ({ n, st: 'in', since, first: since, buy: 0, ev: [[since, 'in', 't']], ...extra });
const share = (b, pcs, f, from, to) => Object.values(pcs).reduce((s, p) => { const x = Math.max(b.dayNo(p.since), b.dayNo(from)), y = Math.min(p.out ? b.dayNo(p.out) : b.dayNo(b.srvToday()), b.dayNo(to)); return s + (y > x ? b.hcPart(p, x, y)[f] : 0); }, 0);
const near = (x, y, m) => ok(Math.abs(x - y) < 1e-6, m + ': ' + x + ' want ' + y);
const PCS = () => ({ 1: piece(1, '2026-01-10'), 2: piece(2, '2026-01-10'), 3: piece(3, '2026-01-20', { st: 'lost', out: '2026-02-15', ev: [['2026-01-20', 'in', 't'], ['2026-02-15', 'adj', 'a']] }) });
const HOLD = { rents: [{ from: '2025-12-01', sqft: 100, rate: 10 }], m: { '2025-12': { sal: 5000, oth: 310 }, '2026-01': { sal: 30000, oth: 1000 } } };

await test('R195: an idle month\'s salary and other expenses are shared over the pieces in stock and add up exactly', async () => {
  const pcs = PCS(), b = hcBox(pcs, HOLD), C = b.hcCalc();
  ok(C.mon['2026-02'].idle && C.mon['2026-02'].hand === 0, 'February: nothing came in or went out');
  near(share(b, pcs, 'sal', '2026-02-01', '2026-03-01'), 30000, 'salary of February');
  near(share(b, pcs, 'oth', '2026-02-01', '2026-03-01'), 1000, 'other of February');
  // by the days lying in stock: piece 3 left on 15 February (14 days), the others 28
  near(b.hcPart(pcs[3], b.dayNo('2026-02-01'), b.dayNo('2026-02-15')).sal, 30000 * 14 / 70, 'piece 3');
  near(b.hcPart(pcs[1], b.dayNo('2026-02-01'), b.dayNo('2026-03-01')).sal, 30000 * 28 / 70, 'piece 1');
  // the running month, idle so far: what has run up (10 of 31 days) is shared
  near(share(b, pcs, 'sal', '2026-03-01', '2026-03-10'), 30000 * 10 / 31, 'March so far');
  near(Object.values(C.mon).reduce((s, M) => s + M.unal, 0), 5000 + 310, 'only December (no movement, no stock) is on no piece');
});

await test('R195: a month with movement is as before; a month with neither movement nor stock stays unallocated', async () => {
  const pcs = PCS(), b = hcBox(pcs, HOLD), C = b.hcCalc(), jan = C.mon['2026-01'];
  ok(!jan.idle && jan.hand === 3, 'January handled 3');
  near(b.hcPart(pcs[1], b.dayNo('2026-01-10'), b.dayNo('2026-02-01')).sal, 30000 / 3, 'January: salary over pieces handled');
  const dec = C.mon['2025-12']; ok(!dec.idle && dec.spd === 0, 'December: nothing in stock'); near(dec.unal, 5310, 'shown');
  // shared by pieces in stock (the other setting) is unchanged
  const s = hcBox(PCS(), { ...HOLD, salBy: 'stock' }); ok(Object.values(s.hcCalc().mon).every(M => !M.idle));
});

done();
