// Bug-fix group B (owner-approved fixes): EON-F03-002, EON-F12-008, EON-F11-002, EON-F11-006, EON-F11-009, EON-F12-004.
// Made-up users, roles, parties and amounts only.
// Run: node --no-warnings tests/bugfix-groupB.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
import { makeYj, core, test as ytest } from './yj-harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => readFileSync(path.join(root, f), 'utf8');
const ageFails = a => a.DB.raw.prepare("UPDATE fails SET t = t - 61000 WHERE k LIKE 'a:%'").run(); // the name's last wrong try 61 s back

// ---- F03-002: a credit note to a buyer with no GSTIN: typ B2CL when inter-state over the limit, else B2CS (flagged for the owner) ----
const yj = await makeYj();
const cj = yj.c();
const FROM = '2026-04-01', TO = '2026-12-31';
await core.batch(yj.db, [core.ins(cj, 'yj_parties', { id: 'P_GB_OUT', name: 'Sample Buyer Out', city: 'Sample City', state_code: '27', state: 'Maharashtra', phone: '0000000000', [core.ROLE_COL.customer]: 1 })]);
await core.batch(yj.db, [core.ins(cj, 'yj_parties', { id: 'P_GB_IN', name: 'Sample Buyer In', city: 'Sample City', state_code: '24', state: 'Gujarat', phone: '0000000000', [core.ROLE_COL.customer]: 1 })]);
await yj.fx.invoice({ customer_id: 'P_GB_OUT', taxable: 30000000, gst_bp: 500, date: '2026-06-10' });
await yj.fx.invoice({ customer_id: 'P_GB_IN', taxable: 1000000, gst_bp: 500, date: '2026-06-11' });
const invOut = yj.q1("SELECT id FROM yj_invoices WHERE date=?", '2026-06-10'), invIn = yj.q1("SELECT id FROM yj_invoices WHERE date=?", '2026-06-11');
await core.batch(yj.db, [core.ins(cj, 'yj_credit_notes', { id: 'CN_GB_OUT', cn_no: 'YJ-CN-GB-1', date: '2026-06-20', customer_id: 'P_GB_OUT', invoice_id: invOut.id,
  kind: 'rate_diff', reason: 'rate difference', taxable: 30000000, cgst: 0, sgst: 0, igst: 1500000, round_off: 0, total: 31500000, cancelled: 0, irn_status: 'na' })]);
await core.batch(yj.db, [core.ins(cj, 'yj_credit_notes', { id: 'CN_GB_IN', cn_no: 'YJ-CN-GB-2', date: '2026-06-21', customer_id: 'P_GB_IN', invoice_id: invIn.id,
  kind: 'rate_diff', reason: 'rate difference', taxable: 500000, cgst: 12500, sgst: 12500, igst: 0, round_off: 0, total: 525000, cancelled: 0, irn_status: 'na' })]);

await ytest('F03-002: a credit note to an unregistered inter-state buyer over Rs 2.5 lakh is typ B2CL in cdnur, not B2CS', async () => {
  const g = (await yj.api('GET', 'gst/gstr1-json?from=' + FROM + '&to=' + TO)).body.gstr1;
  const n = g.cdnur.find(x => x.nt_num === 'YJ-CN-GB-1');
  ok(n, 'the note is listed');
  eq(n.typ, 'B2CL', 'typ for the inter-state note over the limit');
});

await ytest('F03-002: a small same-state note to an unregistered buyer is not written as typ B2CS silently (kept as B2CS, owner check)', async () => {
  const g = (await yj.api('GET', 'gst/gstr1-json?from=' + FROM + '&to=' + TO)).body.gstr1;
  const n = g.cdnur.find(x => x.nt_num === 'YJ-CN-GB-2');
  ok(n, 'the note is listed');
  eq(n.typ, 'B2CS', 'kept: no CDNUR typ is known for it in the layout we have (needs owner check against the GST offline tool)');
});

// ---- F12-008: a user saved before company lists: no EON from a role with no screen ticked ----
async function companyApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('roles', 'bare', { name: 'Nothing ticked', rights: {} });
  a.seed('roles', 'stockr', { name: 'Stock', rights: { in: 'va', catalog: 'v' } });
  a.seed('roles', 'edpr', { name: 'EDP only', rights: { edp: 'vae' } });
  a.seed('ops', 'g-bare', { name: 'Legacy Bare', role: 'bare' });   // no "cos": saved before company lists
  a.seed('ops', 'g-stock', { name: 'Legacy Stock', role: 'stockr' });
  a.seed('ops', 'g-edp', { name: 'Legacy Edp', role: 'edpr' });
  return a;
}
await test('F12-008: a legacy user (no company list) whose role has no screen ticked gets no EON', async () => {
  const a = await companyApp();
  const co = who => (a.call('GET', 'me', null, who)).then(r => r.body.co);
  const bare = await co('g-bare');
  ok(!bare.includes('eon'), 'no EON for a role with no screen: ' + JSON.stringify(bare));
  ok(bare.includes('chat') && bare.includes('tasks'), 'chat and tasks always');
});
await test('F12-008: a legacy user whose role has a screen keeps EON; an EDP-only role keeps EDP and not EON', async () => {
  const a = await companyApp();
  const co = who => (a.call('GET', 'me', null, who)).then(r => r.body.co);
  ok((await co('g-stock')).includes('eon'), 'stock role: EON');
  const e = await co('g-edp');
  ok(e.includes('edp') && !e.includes('eon'), 'EDP-only role: EDP, not EON');
});

// ---- F11-002 / F11-009: reads follow the screen's view right; orders follow the facility rule (chat CT3) ----
async function readApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('roles', 'dash', { name: 'Dashboard only', rights: { dashboard: 'v' } });
  a.seed('roles', 'stock', { name: 'Stock in', rights: { in: 'va', catalog: 'v' } });   // no out, no so
  a.seed('roles', 'facrole', { name: 'Facility staff', rights: { in: 'v', out: 'v', so: 'vaed', po: 'v', catalog: 'v' } });
  a.seed('ops', 'g-dash', { name: 'Dash User', role: 'dash', cos: ['eon', 'chat', 'tasks'] });
  a.seed('ops', 'g-stock', { name: 'Stock User', role: 'stock', cos: ['eon', 'chat', 'tasks'] });
  a.seed('ops', 'g-fac', { name: 'Second Staff', role: 'facrole', cos: ['eon', 'chat', 'tasks'], facs: ['Second'] });
  a.seed('products', 'g-p1', { code: 'G100', name: 'Test G100', sizes: ['M'] });
  a.seed('txns', 'g-t-in', { type: 'in', no: 'CH-G1', date: today(), party: 'Sample Supplier', lines: [{ pid: 'g-p1', size: 'M', qty: 2, loc: 'Main' }] });
  a.seed('txns', 'g-t-out', { type: 'out', no: 'CH-G2', date: today(), party: 'Sample Customer', lines: [{ pid: 'g-p1', size: 'M', qty: 1, loc: 'Main' }] });
  a.seed('so', 'g-so-main', { no: 'SO-G1', date: today(), party: 'Sample Customer', status: 'open', facs: ['Main'], lines: [{ pid: 'g-p1', size: 'M', qty: 1, rate: 100 }] });
  a.seed('so', 'g-so-sec', { no: 'SO-G2', date: today(), party: 'Sample Customer', status: 'open', facs: ['Second'], lines: [{ pid: 'g-p1', size: 'M', qty: 1, rate: 100 }] });
  a.seed('so', 'g-so-any', { no: 'SO-G3', date: today(), party: 'Sample Customer', status: 'open', facs: [], lines: [{ pid: 'g-p1', size: 'M', qty: 1, rate: 100 }] });
  return a;
}
const docsOf = (s, col) => (s.body.docs || []).filter(d => d[0] === col && d[2] !== null).map(d => d[1]);

await test('F11-002: a role with only Dashboard view gets no challans, products or orders in sync or doc', async () => {
  const a = await readApp();
  const s = await a.call('GET', 'sync?since=0', null, 'g-dash');
  eq(s.status, 200, 'sync');
  eq(docsOf(s, 'txns'), [], 'no challans');
  eq(docsOf(s, 'products'), [], 'no products');
  eq(docsOf(s, 'so'), [], 'no sales orders');
  eq((await a.call('GET', 'doc/txns/g-t-in', null, 'g-dash')).body.exists, false, 'doc: the challan is not there for this role');
  eq((await a.call('GET', 'doc/products/g-p1', null, 'g-dash')).body.exists, false, 'doc: the product is not there');
});

await test('F11-002: a challan is read by the view right of its type (in yes, out no)', async () => {
  const a = await readApp();
  const s = await a.call('GET', 'sync?since=0', null, 'g-stock');
  eq(docsOf(s, 'txns'), ['g-t-in'], 'only the In challan');
  eq(docsOf(s, 'products'), ['g-p1'], 'products: catalog view');
  eq((await a.call('GET', 'doc/txns/g-t-out', null, 'g-stock')).body.exists, false, 'doc: Out challan not for a role without Out view');
  eq((await a.call('GET', 'doc/txns/g-t-in', null, 'g-stock')).body.exists, true, 'doc: In challan for its view');
});

await test('F11-009: facility staff see only orders in their facilities or with no facility (as chat CT3)', async () => {
  const a = await readApp();
  const s = await a.call('GET', 'sync?since=0', null, 'g-fac');
  eq(docsOf(s, 'so').sort(), ['g-so-any', 'g-so-sec'], 'Second and no-facility orders; Main is not sent');
  eq((await a.call('GET', 'doc/so/g-so-main', null, 'g-fac')).body.exists, false, 'doc: the Main order is not there');
  eq((await a.call('GET', 'doc/so/g-so-sec', null, 'g-fac')).body.exists, true, 'doc: its own order is there');
  const admin = await a.call('GET', 'sync?since=0', null, 'admin');
  eq(docsOf(admin, 'so').sort(), ['g-so-any', 'g-so-main', 'g-so-sec'], 'admin sees every order');
});

await test('F11-009: facility staff cannot change or delete an order of another facility (write refused)', async () => {
  const a = await readApp();
  const w = await a.write([{ col: 'so', id: 'g-so-main', data: { ...a.doc('so', 'g-so-main'), party: 'Other Party' } }], 'g-fac');
  eq(w.status, 403, 'a change to the Main order is refused');
  eq(a.doc('so', 'g-so-main').party, 'Sample Customer', 'nothing changed');
  const d = await a.write([{ col: 'so', id: 'g-so-main', del: true }], 'g-fac');
  eq(d.status, 403, 'a delete of the Main order is refused');
});

await test('F11-009: a role with no facility limit still reads every order (admin unchanged)', async () => {
  const a = await readApp();
  a.seed('ops', 'g-free', { name: 'Free Staff', role: 'facrole', cos: ['eon', 'chat', 'tasks'] });
  const s = await a.call('GET', 'sync?since=0', null, 'g-free');
  eq(docsOf(s, 'so').sort(), ['g-so-any', 'g-so-main', 'g-so-sec'], 'no facility list: all orders');
});

// ---- F11-006: a wrong PIN for a name is paced (1 s, 2 s, 4 s ... up to 60 s), not locked for 10 minutes from any network ----
async function pinApp() {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  await a.write([{ col: 'ops', id: 'g-pin', data: { name: 'Pace Test', role: 'staff', pin: '4321' } }]);
  return a;
}
const attempt = (a, pin, ip) => a.call('POST', 'login', { name: 'pace test', pin }, null, { 'cf-connecting-ip': ip });

await test('F11-006: a wrong PIN from one network makes the next try for the name wait 1 s, even from another network', async () => {
  const a = await pinApp();
  eq((await attempt(a, '0000', '198.51.100.1')).status, 401, 'wrong PIN');
  const r = await attempt(a, '4321', '198.51.100.2');
  eq(r.status, 429, 'the right PIN from another network waits');
  ok(/Wait 1 second/.test(r.body.error.message), 'the wait is shown: ' + JSON.stringify(r.body));
  ageFails(a);
  eq((await attempt(a, '4321', '198.51.100.2')).status, 200, 'after the wait, the right PIN works (not locked for 10 minutes)');
});

await test('F11-006: the name is not locked for 10 minutes by wrong PINs from many networks; the wait grows to 60 s', async () => {
  const a = await pinApp();
  for (let i = 0; i < 9; i++) {
    if (i) ageFails(a);
    eq((await attempt(a, '0000', '198.51.100.' + (10 + i))).status, 401, 'wrong try ' + (i + 1) + ' from network ' + (i + 1) + ' is checked (not refused)');
  }
  const capped = await attempt(a, '4321', '198.51.100.99');
  eq(capped.status, 429, 'the next try waits');
  ok(/Wait 60 seconds/.test(capped.body.error.message), 'the wait is capped at 60 s: ' + JSON.stringify(capped.body));
  ageFails(a);
  eq((await attempt(a, '4321', '198.51.100.99')).status, 200, 'a right PIN after the wait signs in');
});

await test('F11-006: the per-network limit of 5 wrong PINs is kept (the 6th from one network is refused for 10 minutes)', async () => {
  const a = await pinApp();
  for (let i = 0; i < 5; i++) { if (i) ageFails(a); eq((await attempt(a, '0000', '198.51.100.50')).status, 401, 'wrong try ' + (i + 1)); }
  ageFails(a);
  const r = await attempt(a, '0000', '198.51.100.50');
  eq(r.status, 429, 'refused from this network');
  ok(/Wait 10 minutes/.test(r.body.error.message), 'the 10-minute message for the network limit');
});

// ---- F12-004: Admin switched off in the company dialog: boxes start from the user's saved list; disabled ticks do not count ----
const adminSrc = read('public/js/admin.js'), coreSrc = read('public/js/core.js');
function cutFn(text, name) { const fi = text.indexOf('function ' + name + '('); let i = text.indexOf('{', fi), d = 0; for (; i < text.length; i++) { if (text[i] === '{') d++; else if (text[i] === '}' && --d === 0) break; } return text.slice(fi, i + 1); }
function cutLine(text, name) { const ci = text.search(new RegExp('\\n(const|let) ' + name + ' = ')); return text.slice(ci + 1, text.indexOf('\n', ci + 1)); }
const onchangeSrc = (() => { const s = adminSrc.indexOf("$('coAdm').onchange = "), e = adminSrc.indexOf("\n$('coForm').onsubmit", s); return adminSrc.slice(s, e); })();
const COS = ['eon', 'edp', 'yamuna', 'fabtex', 'teaching', 'elite', 'etnowear', 'chat', 'tasks'];
const CO_PICK = COS.slice(0, 7), CO_ALWAYS = ['chat', 'tasks'];
// The Admin's company table: one box per company, with checked and disabled as the dialog draws them.
function dialog(boxes) {
  const inputs = Object.fromEntries(CO_PICK.map(c => [c, { value: c, checked: false, disabled: false }]));
  Object.entries(boxes).forEach(([c, v]) => { inputs[c] = { ...inputs[c], ...v }; });
  return { querySelector: sel => { const m = /value=(\w+)/.exec(sel); return m ? inputs[m[1]] : null; } };
}
// Runs the real onchange handler of the Admin switch (admin.js) against that table.
function runSwitch(boxes, adminChecked, saved) {
  const coAdm = { checked: adminChecked, onchange: null }, coList = { innerHTML: '' }, coAll = {}, coNone = {}, dlg = dialog(boxes), seen = {};
  const $ = id => ({ coAdm, coList, coAll, coNone, coDlg: dlg }[id]);
  const ctx = vm.createContext({ COS, CO_PICK, CO_ALWAYS, coFor: 'u1', D: { ops: { u1: saved } }, $, rightsFor: () => ({ R: {} }),
    coChecks: (name, sel, dis) => { seen.sel = sel; seen.dis = dis; return ''; } });
  vm.runInContext(['var coKeep = [];', cutFn(coreSrc, 'coSet'), cutLine(adminSrc, 'coPicked'), cutLine(adminSrc, 'coSaved'), onchangeSrc].join('\n'), ctx);
  coAdm.onchange();
  return { seen, keep: ctx.coKeep };
}

await test('F12-004: switching Admin off starts the boxes from the user saved list, not from all seven', async () => {
  // the Admin's boxes: all seven ticked and disabled (as openCo draws them for an Admin)
  const boxes = Object.fromEntries(CO_PICK.map(c => [c, { checked: true, disabled: true }]));
  const r = runSwitch(boxes, false, { id: 'u1', role: 'staff', cos: ['eon', 'chat', 'tasks'] });
  eq(r.seen.sel, ['eon'], 'boxes start from the saved list (EON only)');
  eq(r.seen.dis, false, 'the boxes are enabled again');
  eq(r.keep, ['eon'], 'the remembered list is the saved one');
});
await test('F12-004: disabled boxes do not count as picks', async () => {
  const boxes = Object.fromEntries(CO_PICK.map(c => [c, { checked: true, disabled: true }]));
  const coPicked = vm.runInContext('(' + cutLine(adminSrc, 'coPicked').replace(/^const coPicked = /, '').replace(/;$/, '') + ')', vm.createContext({ CO_PICK, CO_ALWAYS }));
  eq(coPicked(dialog(boxes), 'coC'), CO_ALWAYS, 'only the always-on companies count');
  const mixed = { edp: { checked: true, disabled: false }, yamuna: { checked: true, disabled: true } };
  eq(coPicked(dialog(mixed), 'coC'), ['edp', ...CO_ALWAYS], 'an enabled tick counts, a disabled one does not');
});
await test('F12-004: switching Admin on keeps the picks made before (enabled boxes), and draws Admin all ticked', async () => {
  const r = runSwitch({ edp: { checked: true }, yamuna: { checked: false } }, true, { id: 'u1', role: 'staff', cos: [] });
  eq(r.keep, ['edp'], 'the picks before the switch');
  eq(r.seen.dis, true, 'boxes drawn disabled for Admin');
  eq(r.seen.sel, CO_PICK, 'Admin: all ticked');
});

done();
