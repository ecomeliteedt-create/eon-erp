// Yamuna Ji screen rights (Admin > Roles & rights > Yamuna Ji tab). Made-up data only. Run: node tests/yj-rights.test.mjs
import { makeYj, test, eq, ok, done } from './yj-harness.mjs';
const { ROUTES } = await import('../yj/index.js');
const { RULES, YJR } = await import('../yj/perm.js');

const yj = await makeYj();
const { app, api } = yj;
const all = YJR.asToday(false);
let n = 0;
// a user of the Yamuna Ji company only, with a custom role that has only Yamuna Ji ticks (no EON screen at all)
function person(ticks, o = {}) {
  const id = 'p' + ++n;
  app.seed('roles', 'r_' + id, { name: 'Role ' + id, rights: { chat: 'v', store: '', returns: '' }, money: false, export: true, ...(ticks === undefined ? {} : { yj: ticks }) });
  app.seed('ops', id, { name: 'Sample ' + id, role: 'r_' + id, cos: ['yamuna', 'chat', 'tasks'], ...o });
  return id;
}
const T = (s, money = true) => ({ money, s });
const st = async (who, method, p, body) => (await api(method, p, body, who)).status;
const fill = p => p.replace(/:\w+/g, 'zz_none');

await test('every Yamuna Ji route has a rule, and no rule is left over', () => {
  const have = new Set(ROUTES.map(r => r.m + ' ' + r.p));
  eq([...have].filter(k => !RULES[k]), []); eq(Object.keys(RULES).filter(k => !have.has(k)), []);
  for (const [k, [screens]] of Object.entries(RULES)) for (const s of screens) ok(s === '*' || YJR.BY[s], 'unknown screen ' + s + ' in ' + k);
});

await test('a role that was never set works as before (accountant, view only, godown)', async () => {
  const boot = (await api('GET', 'boot', null, 'acc')).body;
  eq(boot.user.role, 'accountant'); eq(boot.user.perm, undefined); eq(boot.user.write, true);
  eq(await st('acc', 'GET', 'ledgers'), 200); eq(await st('viewer', 'GET', 'ledgers'), 200); eq(await st('viewer', 'POST', 'colours', { name: 'Sample V' }), 403);
  eq(await st('godown', 'GET', 'gst/summary'), 403); eq(await st('acc', 'POST', 'colours', { name: 'Sample Green' }), 200);
  const p = person(undefined); // custom role without yj and with no EON entry: looks only, as before
  const b = (await api('GET', 'boot', null, p)).body; eq([b.user.role, b.user.write, b.user.perm], ['viewer', false, undefined]);
});

await test('only-Yamuna role: sees and adds only what is ticked', async () => {
  const p = person(T({ 'fabric/grey': 'va', 'sales/challans': 'v' }));
  const b = (await api('GET', 'boot', null, p)).body;
  eq(Object.entries(b.user.perm).sort(), [['fabric/grey', 'va'], ['sales/challans', 'v']]); eq(b.user.write, true);
  eq((await api('GET', 'boot', null, person(T({ 'fabric/grey': 'va' })))).body.banks, [], 'no sales / finance screen: no bank details');
  eq(await st(p, 'GET', 'grey'), 200);
  eq(await st(p, 'POST', 'grey', {}), 400, 'add passes the right check');
  eq(await st(p, 'PUT', 'grey/zz', {}), 403); eq(await st(p, 'POST', 'grey/zz/cancel', {}), 403);
  eq(await st(p, 'GET', 'sale-challans'), 200); eq(await st(p, 'POST', 'sale-challans', {}), 403);
  for (const r of ['invoices', 'receipts', 'ledger', 'dashboard', 'reports', 'mill-challans', 'company', 'admin/audit', 'admin/backup', 'gst/summary', 'parties']) eq(await st(p, 'GET', r), 403, r);
  eq(await st(p, 'GET', 'parties/P_custX'), 403);
  eq((await api('POST', 'parties', { name: 'x', roles: ['customer'] }, p)).body.error.message.startsWith('Your role has no right to add in Party Master'), true);
});

await test('nothing ticked: every route refused, boot carries no lists', async () => {
  const p = person(T({}, false));
  const b = (await api('GET', 'boot', null, p)).body;
  eq([b.user.perm, b.parties, b.banks, b.ledgers, b.qualities, b.settings], [{}, [], [], [], [], {}]);
  const bad = [];
  for (const r of ROUTES) { if (r.p === 'boot') continue; const s = await st(p, r.m, fill(r.p), r.m === 'GET' ? null : {}); if (s !== 403 && !(r.p === 'files/:id' && s === 404)) bad.push(r.m + ' ' + r.p + ' ' + s); }
  eq(bad, []);
});

await test('all ticks + money: no route is closed by the old fixed roles; only the Admin-only ones refuse', async () => {
  const p = person(all);
  const refused = [];
  for (const r of ROUTES) { const x = await api(r.m, fill(r.p), r.m === 'GET' ? null : {}, p); if (x.status === 403) refused.push(r.m + ' ' + r.p); }
  eq(refused.sort(), Object.entries(RULES).filter(([, v]) => v[1] === 'admin').map(([k]) => k).sort());
});

await test('without "See rates & amounts": finance, invoices and bills stay closed; write-money screens are view only', async () => {
  const p = person({ money: false, s: all.s });
  const b = (await api('GET', 'boot', null, p)).body;
  eq([b.user.money, b.user.role, b.banks, b.ledgers], [false, 'godown', [], []]);
  ok(b.parties.length && b.parties.every(x => x.credit_limit === undefined));
  for (const r of ['receipts', 'payments', 'vouchers', 'ledger', 'outstanding', 'interest', 'invoices', 'mill-bills', 'job/bills', 'admin/audit', 'gst/summary', 'assets', 'cheques', 'msme', 'reports/tally', 'weaver-bills/tds-check']) eq(await st(p, 'GET', r), 403, r);
  for (const [m, r] of [['POST', 'sales-orders'], ['POST', 'weaver-bills'], ['POST', 'parties'], ['PUT', 'company'], ['POST', 'ledgers'], ['POST', 'invoices'], ['POST', 'rfd/debit-note/zz/cancel']]) eq(await st(p, m, r, {}), 403, r);
  eq(await st(p, 'GET', 'sales-orders'), 200); eq(await st(p, 'GET', 'grey'), 200); eq(await st(p, 'POST', 'grey', {}), 400); eq(await st(p, 'GET', 'parties/P_custX'), 200);
  const pty = (await api('GET', 'parties/P_custX', null, p)).body; eq([pty.party.credit_limit, pty.party.interest_bp, pty.openings], [undefined, undefined, []]);
});

await test('dashboard figures, alerts and top list only for ticked screens', async () => {
  await yj.fx.lot({}); await yj.fx.invoice({ date: '2026-01-05' });
  const p = person(T({ dashboard: 'v', 'fabric/grey': 'v' }));
  const d = (await api('GET', 'dashboard', null, p)).body;
  eq(Object.keys(d.f), ['grey']); eq(d.top, []); ok(d.alerts.every(a => a.go === 'fabric/grey'), JSON.stringify(d.alerts));
  const o = (await api('GET', 'dashboard', null, 'owner')).body; eq(Object.keys(o.f).length, 13); ok(o.top.length >= 1);
});

await test('reports: only the ticked report groups', async () => {
  const p = person(T({ 'reports/stock': 'v' }));
  eq((await api('GET', 'reports', null, p)).body.groups.map(g => g.name), ['Stock']);
  eq(await st(p, 'GET', 'reports/stock-mill'), 200); eq(await st(p, 'GET', 'reports/day-book'), 403); eq(await st(p, 'GET', 'reports/tally'), 403);
  const a = person(T({ 'reports/accounts': 'v' })); eq(await st(a, 'GET', 'reports/day-book'), 200); eq(await st(a, 'GET', 'reports/tally'), 200); eq(await st(a, 'GET', 'reports/stock-mill'), 403);
});

await test('search finds only documents of ticked screens', async () => {
  await yj.fx.lot({ lot_no: 'LOTGRAY-FINDME' }); await yj.fx.invoice({ invoice_no: 'INV-FINDME' });
  eq((await api('GET', 'search?q=FINDME', null, person(T({ 'fabric/grey': 'v' })))).body.rows.map(r => r.route), ['fabric/grey']);
  eq((await api('GET', 'search?q=FINDME', null, person(T({ 'sales/invoices': 'v' })))).body.rows.map(r => r.route), ['sales/invoices']);
  eq((await api('GET', 'search?q=FINDME', null, 'owner')).body.rows.length, 2);
});

await test('files: shown only with the screen they belong to', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const bill = (await api('POST', 'files', { name: 'b.png', data: png, ref_type: 'mill_bill' })).body.id;
  eq(await st(person(T({ 'fabric/grey': 'v' })), 'GET', 'files/' + bill), 403);
  eq(await st(person(T({ 'fabric/mill-bills': 'v' })), 'GET', 'files/' + bill), 200);
  eq(await st(person(T({ 'fabric/grey': 'v' })), 'POST', 'files', { name: 'b.png', data: png }), 403);
});

await test('Admin keeps everything whatever a role says; view-only role never changes; yj_users switch-off still works', async () => {
  app.seed('roles', 'admin', { name: 'x', rights: {}, yj: T({}) });
  app.seed('ops', 'adm2', { name: 'Sample admin two', role: 'admin', cos: ['eon'] });
  eq(await st('adm2', 'GET', 'ledgers'), 200);
  app.seed('roles', 'viewer', { name: 'View only', rights: { dashboard: 'v' }, yj: all });
  app.seed('ops', 'vw2', { name: 'Sample look', role: 'viewer', cos: ['yamuna'] });
  eq(await st('vw2', 'GET', 'grey'), 200); eq(await st('vw2', 'POST', 'grey', {}), 403);
  const p = person(T({ 'fabric/grey': 'v' }));
  yj.db.raw.prepare('INSERT INTO yj_users (op, name, role, active) VALUES (?,?,?,0)').run(p, 'Sample off', 'owner');
  eq(await st(p, 'GET', 'grey'), 403);
  const own = person(T({ 'fabric/grey': 'v' })); yj.db.raw.prepare('INSERT INTO yj_users (op, name, role, active) VALUES (?,?,?,1)').run(own, 'Sample owner row', 'owner');
  eq(await st(own, 'GET', 'receipts'), 403, 'the role ticks rule over an old Yamuna Ji role');
});

await test('a user without the Yamuna Ji company is refused whatever the role says', async () => {
  eq(await st(person(all, { cos: ['eon'] }), 'GET', 'grey'), 403);
});

await test('saving roles: cleaned, kept by an older app, removed by null; /api/me level string changes only with ticks', async () => {
  const base = { name: 'Sample role', rights: { dashboard: 'v', store: '', returns: '' }, money: false, export: true };
  const save = async d => { const r = await app.write([{ col: 'roles', id: 'r_save', data: d }]); eq(r.status, 200, JSON.stringify(r.body)); return app.doc('roles', 'r_save'); };
  app.seed('ops', 'sv', { name: 'Sample sv', role: 'r_save', cos: ['eon', 'yamuna'] });
  await save(base); eq(app.doc('roles', 'r_save').yj, undefined);
  const lv0 = (await app.call('GET', 'me', null, 'sv')).body.lv;
  eq((await save({ ...base, yj: { money: true, s: { 'fabric/grey': 'a', nothing: 'v', 'finance/ledger': 'vaed' } } })).yj, { money: true, s: { 'fabric/grey': 'va', 'finance/ledger': 'v' } });
  const lv1 = (await app.call('GET', 'me', null, 'sv')).body.lv; ok(lv1 !== lv0 && lv1.includes('+y'), lv0 + ' / ' + lv1);
  eq((await save({ ...base, name: 'Renamed' })).yj, { money: true, s: { 'fabric/grey': 'va', 'finance/ledger': 'v' } }, 'kept');
  eq((await save({ ...base, yj: null })).yj, undefined);
  eq((await app.call('GET', 'me', null, 'sv')).body.lv, lv0);
  eq((await app.write([{ col: 'roles', id: 'r_save', data: { ...base, yj: 'all' } }])).status, 400);
  app.seed('ops', 'plainadm', { name: 'Sample plain admin', role: 'admin' }); app.seed('ops', 'sup', { name: 'Sample super', role: 'super' });
  eq((await app.write([{ col: 'roles', id: 'r_save', data: base }], 'plainadm')).status, 403, 'only a Super Admin changes roles');
});

done();
