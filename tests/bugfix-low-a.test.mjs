// Bug-fix round, low severity (fixer LOW-A): the server and client rows listed below. Made-up data only.
// Run: node --no-warnings tests/bugfix-low-a.test.mjs
// Rows: F01-006, F02-003, F02-005, F03-005, F03-006, F03-007, F04-006, F04-007, F05-004, F19-003, F19-006, F19-007.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done, today } from './harness.mjs';
import { makeYj, core, test as ytest } from './yj-harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const src = f => readFileSync(path.join(root, f), 'utf8');
const T = today();
const ist = (days) => new Date(Date.now() + 19800000 + days * 86400000).toISOString().slice(0, 10);
const ret = (awb, x = {}) => ({ awb, ch: 'Myntra', type: 'cr', cond: 'good', date: T, claim: '', order: 'ORD-1', sku: '', ...x });
const msgOf = r => JSON.stringify(r.body);

// ---------- server (API) ----------

await test('F04-006: a return dated after today is refused (India date)', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  const r = await a.write([{ col: 'returns', id: 'rf1', data: ret('LOWA0001', { date: ist(1) }) }]);
  eq(r.status, 400, 'future date refused');
  ok(/not after today/.test(msgOf(r)), 'message says the date is after today: ' + msgOf(r));
  eq((await a.write([{ col: 'returns', id: 'rf2', data: ret('LOWA0002') }])).status, 200, 'today is fine');
});

await test('F04-006: staff cannot date a return before the back-date limit; an admin can', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'], backDays: 3 });
  a.seed('roles', 'add', { name: 'add', rights: { dashboard: 'v', sret: 'va', returns: 'va' } });
  a.seed('ops', 'add', { name: 'U add', role: 'add' });
  const old = ret('LOWA0003', { date: ist(-10) });
  const r = await a.write([{ col: 'returns', id: 'ro1', data: old }], 'add');
  eq(r.status, 400, 'staff: 10 days back with a 3-day limit is refused');
  ok(/dates up to 3 day/.test(msgOf(r)), 'message names the limit: ' + msgOf(r));
  eq((await a.write([{ col: 'returns', id: 'ro2', data: old }])).status, 200, 'admin is not held to the limit');
});

await test('F04-006: a claim marked Paid needs an amount, and only a user who sees money can mark it', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('roles', 'add', { name: 'add', rights: { dashboard: 'v', sret: 'va', returns: 'va' } });
  a.seed('ops', 'add', { name: 'U add', role: 'add' });
  const paid = { claim: 'paid', amt: 500 };
  const staff = await a.write([{ col: 'returns', id: 'rp1', data: ret('LOWA0004', paid) }], 'add');
  eq(staff.status, 400, 'staff without money cannot mark Paid');
  const zero = await a.write([{ col: 'returns', id: 'rp2', data: ret('LOWA0005', { claim: 'paid', amt: 0 }) }]);
  eq(zero.status, 400, 'admin: Paid with 0 is refused');
  ok(/amount that was paid/.test(msgOf(zero)), 'message asks for the amount: ' + msgOf(zero));
  eq((await a.write([{ col: 'returns', id: 'rp3', data: ret('LOWA0006', paid) }])).status, 200, 'admin: Paid with an amount is saved');
});

await test('F19-003: a save answered from the request-id table returns the saved records, not an empty list', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  const ops = [{ col: 'returns', id: 'rr1', data: ret('LOWA0007') }];
  const first = await a.write(ops, undefined, { rid: 'lowa-rid-00001' });
  eq(first.status, 200, 'first try saved');
  eq(first.body.saved.length, 1, 'first answer lists the record');
  const again = await a.write(ops, undefined, { rid: 'lowa-rid-00001' });
  eq(again.status, 200, 'same request id answered');
  eq(again.body.saved.length, 1, 'replay lists the saved record too');
  eq(again.body.saved[0][0] + '|' + again.body.saved[0][1], 'returns|rr1', 'the same column and id');
  eq(again.body.saved[0][2].awb, 'LOWA0007', 'the stored record is sent back');
});

await test('F19-006: more than 8 photos in one AI question is refused (not cut to 8)', async () => {
  const a = await makeApp({ ANTHROPIC_API_KEY: 'not-a-real-key-for-tests' });
  const img = { type: 'image/png', data: 'AAAA' };
  const r = await a.call('POST', 'ai', { prompt: 'Read these', images: Array(9).fill(img) }, 'admin');
  eq(r.status, 400, 'nine photos: 400');
  ok(/at most 8/.test(msgOf(r)), 'message gives the limit: ' + msgOf(r));
});

await test('F19-007: the photo size message states the limit the server checks (characters of base64)', async () => {
  const a = await makeApp({ ANTHROPIC_API_KEY: 'not-a-real-key-for-tests' });
  const big = { type: 'image/png', data: 'A'.repeat(7000001) };
  const r = await a.call('POST', 'ai', { prompt: 'Read this', images: [big] }, 'admin');
  eq(r.status, 413, 'too large');
  ok(/7,000,000 characters/.test(msgOf(r)), 'message names the checked unit: ' + msgOf(r));
});

// ---------- yj (tax and GST) ----------

const yj = await makeYj();
const { S } = yj;
const q1 = (sql, ...a) => yj.q1(sql, ...a);

await ytest('F03-005: no GST split is made without the company state (no default to Gujarat)', async () => {
  let msg = null;
  eq(core.sellerState({ state_code: '27' }), '27', 'a set state is used');
  try { core.sellerState({ state_code: '' }); } catch (e) { msg = e.message; }
  ok(msg && /Set the company state/.test(msg), 'an empty state is refused: ' + msg);
  await core.batch(yj.db, [core.upd(yj.c(), 'yj_company', 'YJ', { state_code: '' })]);
  try {
    let m2 = null;
    try { await core.gstFor(yj.c(), S.custX, 100000, 500); } catch (e) { m2 = e.message; }
    ok(m2 && /Set the company state/.test(m2), 'gstFor refuses too: ' + m2);
  } finally { await core.batch(yj.db, [core.upd(yj.c(), 'yj_company', 'YJ', { state_code: '24' })]); }
  const g = await core.gstFor(yj.c(), S.custX, 100000, 500);
  eq(g.igst, 0, 'with the state set, a Gujarat customer is intra-state again');
});

await ytest('F03-006: an interest debit note in GSTR-1 JSON carries the invoice it was raised on (inum)', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custX, taxable: 1000000, gst_bp: 0, date: '2026-09-05', credit_days: 30, interest_bp: 150 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const note = await yj.api('POST', 'interest/notes', { party_id: S.custX, date: '2026-11-30', bill_ids: [bill.id], rate_bp: 150 }, 'acc');
  eq(note.status, 200, 'interest note posted');
  const line = q1('SELECT bill_no FROM yj_interest_note_lines WHERE note_id=?', note.body.id);
  ok(line && line.bill_no, 'the note has its invoice line');
  const js = await yj.api('GET', 'gst/gstr1-json?from=2026-11-01&to=2026-11-30', undefined, 'owner');
  eq(js.status, 200, 'JSON opens');
  const nts = (js.body.gstr1.cdnr || []).flatMap(x => x.nt || []);
  const nt = nts.find(x => x.nt_num === note.body.note_no);
  ok(nt, 'the note is in cdnr');
  eq(nt.ntty, 'D', 'a debit note');
  eq(nt.inum, line.bill_no, 'inum = the invoice number the note was raised on');
});

// ---------- client (browser files; pure functions cut out, as in batch2-client.test.mjs) ----------

function cut(text, name) {
  let fi = text.indexOf('function ' + name + '('); if (fi >= 6 && text.slice(fi - 6, fi) === 'async ') fi -= 6;
  const ci = text.search(new RegExp('\\n(const|let) ' + name + ' = '));
  if (fi >= 0) { let i = text.indexOf('{', fi), d = 0; for (; i < text.length; i++) { if (text[i] === '{') d++; else if (text[i] === '}' && --d === 0) break; } return text.slice(fi, i + 1); }
  if (ci >= 0) return text.slice(ci + 1, text.indexOf('\n', ci + 1));
  return null;
}
const load = (file, names, ctx = {}) => {
  const text = src('public/js/' + file), box = vm.createContext({ console, ...ctx });
  for (const n of names) { const c = cut(text, n); if (c === null) throw new Error('not found: ' + n); vm.runInContext(c + '\n;this.' + n + ' = ' + n + ';', box); }
  return box;
};

await test('F03-007: a tax invoice number is not made up in local mode (no INV- + challan number)', async () => {
  const b = load('entry.js', ['invBusy', 'invNoOf'], { local: true, window: {}, D: { inv: {} }, canWrite: true });
  let msg = null;
  try { await b.invNoOf({ id: 't1', no: '9', date: '2026-12-01' }); } catch (e) { msg = e.message; }
  ok(msg && /No number was used/.test(msg), 'refused with a clear message: ' + msg);
});

await test('F02-003: the import takes a minus quantity only for an adjustment (source check on the import loop)', async () => {
  const t = src('public/js/entry.js');
  ok(/if \(!o \|\| !q \|\| \(q < 0 && type !== 'adj'\)\) return bad\.push\(i \+ 2\)/.test(t), 'negative qty skipped for non-adjustment entries');
});

await test('F02-005: "all sizes of a style" takes each size from the style\'s own product, not a shared SKU twin', async () => {
  const t = src('public/js/entry.js');
  ok(/V\.skus \|\| \[\]\)\.find\(x => x\.pid === p\.id && x\.s === s\)/.test(t), 'size looked up by this product');
  ok(!/defaults\(l, V\.skuBy\[skuCode\(p, s\)/.test(t), 'no lookup by shared SKU code any more');
});

await test('F01-006: the bulk import accepts the 40% GST slab, same list as the product form', async () => {
  const t = src('public/js/views.js');
  ok(/!\[0, 0\.1, 0\.25, 1\.5, 3, 5, 6, 7\.5, 12, 18, 28, 40\]\.includes\(\+gv\)/.test(t), 'bulk GST check uses the slab list');
  ok(!/must be between 0 and 28/.test(t), 'old 0-to-28 message gone');
});

await test('F04-007: "Add this piece back to stock" is not ticked by default on the return edit window', async () => {
  const t = src('public/js/returns.js');
  const line = t.split('\n').find(l => l.includes('id="rtEstk"'));
  ok(line, 'checkbox found');
  ok(!/rtEstk"\$\{[^}]*\? ' checked' : ''/.test(line), 'no default tick in the edit window');
  ok(/canS\('sret', 'a'\) && !rtNoStk\(r\.cond, r\.type\) \? '' : ' disabled'/.test(line), 'still disabled where stock cannot change');
});

await test('F05-004: the GST summary names same-state transfers without tax value correctly', async () => {
  const t = src('public/js/reports.js');
  ok(t.includes('Transfers between facilities without tax value'), 'wording covers both kinds of transfer');
  ok(!t.includes('Inter-state transfers without tax value'), 'old wording gone');
});

done();
