// Bug-fix batch LOW-C (fixer 8 of 8): the low-severity rows of bugs-eon-500 f11, f12, f15, f17, f18, f20.
// Server rows run against the in-memory API (harness). Client rows check the shipped public/js text (no browser).
// Made-up data only. Run: node --no-warnings tests/bugfix-low-c.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done } from './harness.mjs';
import { makeYj, TODAY } from './yj-harness.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const msgOf = r => (r.body && r.body.error && r.body.error.message) || JSON.stringify(r.body).slice(0, 120);

// ---------- F11-010: a staff approval attempt on a pending entry is refused, not answered as saved ----------
await test('F11-010: staff "approve" of a pending entry is refused and the record stays pending', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'], approval: true });
  a.seed('roles', 'stock', { name: 'Stock', rights: { in: 'vaed', dashboard: 'v' }, money: false });
  a.seed('ops', 'st1', { name: 'St1', role: 'stock', cos: ['eon', 'chat', 'tasks'] });
  a.seed('products', 'p1', { code: 'T1', name: 'T1', sizes: ['M'] });
  a.seed('txns', 'pend-in', { type: 'in', no: 'CH-9', date: '2026-12-20', party: 'V', status: 'pending', lines: [{ pid: 'p1', size: 'M', qty: 1, loc: 'Main' }] });
  const r = await a.write([{ col: 'txns', id: 'pend-in', data: { ...a.doc('txns', 'pend-in'), status: 'ok' } }], 'st1');
  eq(r.status, 403, 'approval attempt status (' + msgOf(r) + ')');
  eq(a.doc('txns', 'pend-in').status, 'pending', 'stored status');
});
await test('F11-010: the owner\'s own pending entry sent again unchanged is still kept (no refusal)', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'], approval: true });
  a.seed('roles', 'stock', { name: 'Stock', rights: { in: 'vaed', dashboard: 'v' }, money: false });
  a.seed('ops', 'st1', { name: 'St1', role: 'stock', cos: ['eon', 'chat', 'tasks'] });
  a.seed('products', 'p1', { code: 'T1', name: 'T1', sizes: ['M'] });
  a.seed('txns', 'pend-in', { type: 'in', no: 'CH-10', date: '2026-12-20', party: 'V', status: 'pending', lines: [{ pid: 'p1', size: 'M', qty: 1, loc: 'Main' }] });
  const r = await a.write([{ col: 'txns', id: 'pend-in', data: { ...a.doc('txns', 'pend-in') } }], 'st1');
  eq(r.status, 200, 'resend status (' + msgOf(r) + ')');
  eq(a.doc('txns', 'pend-in').status, 'pending', 'stored status');
});

// ---------- F11-011: sign-in with an accented capital letter ----------
await test('F11-011: sign-in works for a name with an accented capital (Élan), in any case', async () => {
  const a = await makeApp();
  eq((await a.write([{ col: 'ops', id: 'el', data: { name: 'Élan', role: 'staff', pin: '123456', cos: ['eon', 'chat', 'tasks'] } }])).status, 200, 'seed user');
  const r1 = await a.call('POST', 'login', { name: 'Élan', pin: '123456' }, undefined, { 'cf-connecting-ip': '10.2.1.1' });
  const r2 = await a.call('POST', 'login', { name: 'élan', pin: '123456' }, undefined, { 'cf-connecting-ip': '10.2.1.2' });
  const r3 = await a.call('POST', 'login', { name: 'ÉLAN', pin: '123456' }, undefined, { 'cf-connecting-ip': '10.2.1.3' });
  eq([r1.status, r2.status, r3.status], [200, 200, 200], 'login statuses');
});

// ---------- F11-012: an unknown name costs the same PBKDF2 as a wrong PIN for a real name ----------
await test('F11-012: unknown name and wrong PIN for a real name both run one PBKDF2', async () => {
  const a = await makeApp();
  eq((await a.write([{ col: 'ops', id: 'tm', data: { name: 'Timer Test', role: 'staff', pin: '123456' } }])).status, 200, 'seed user');
  const subtle = globalThis.crypto.subtle, orig = subtle.deriveBits; let n = 0;
  subtle.deriveBits = function (...args) { n++; return orig.apply(this, args); };
  try {
    const count = async (name, ip) => { n = 0; const r = await a.call('POST', 'login', { name, pin: '000000' }, undefined, { 'cf-connecting-ip': ip }); eq(r.status, 401, 'wrong PIN status'); return n; };
    const unknown = await count('No Such Person', '10.3.1.1');
    const wrong = await count('Timer Test', '10.3.1.2');
    ok(unknown >= 1 && unknown === wrong, 'PBKDF2 runs: unknown name ' + unknown + ', wrong PIN ' + wrong);
  } finally { subtle.deriveBits = orig; }
});

// ---------- F11-013: the assistant needs at least one screen right ----------
await test('F11-013: a staff user whose role has no screen right cannot use the assistant', async () => {
  const realFetch = globalThis.fetch; let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: false, status: 500, body: null, text: async () => '' }; };
  try {
    const a = await makeApp({ ANTHROPIC_API_KEY: 'test-key-not-real' });
    a.seed('settings', 'main', { facs: ['Main'] });
    a.seed('roles', 'chatonly', { name: 'Chat only', rights: { chat: 'vaed', store: '', returns: '' }, money: false });
    a.seed('roles', 'stock', { name: 'Stock', rights: { in: 'vaed', dashboard: 'v' }, money: false });
    a.seed('ops', 'co1', { name: 'Chat Only', role: 'chatonly', cos: ['eon', 'chat', 'tasks'] });
    a.seed('ops', 'st1', { name: 'St1', role: 'stock', cos: ['eon', 'chat', 'tasks'] });
    const r = await a.call('POST', 'ai', { prompt: 'hello' }, 'co1');
    eq(r.status, 403, 'chat-only status (' + msgOf(r) + ')');
    eq(calls, 0, 'Claude was not called for the chat-only user');
    const s = await a.call('POST', 'ai', { prompt: 'hello' }, 'st1');
    ok(s.status !== 403, 'a user with a screen right still gets through (' + s.status + ')');
    eq(calls, 1, 'Claude called for the user with a screen right');
  } finally { globalThis.fetch = realFetch; }
});

// ---------- F12-006: a PIN save keeps the fields it does not send ----------
await test('F12-006: a PIN request with name and PIN only keeps role, active, facilities and phone', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('ops', 'pz', { name: 'Paused Test', role: 'staff', active: false, facs: ['Main'], phone: '9000000001', cos: ['eon', 'chat', 'tasks'] });
  const r = await a.call('POST', 'ops/pin', { id: 'pz', data: { name: 'Paused Test', pin: '654321' } }, undefined);
  eq(r.status, 200, 'pin status (' + msgOf(r) + ')');
  const d = a.doc('ops', 'pz');
  eq([d.active, d.role, d.facs, d.phone], [false, 'staff', ['Main'], '9000000001'], 'kept fields');
  ok(d.pin && d.pin.startsWith('p3$'), 'new PIN stored');
});

// ---------- F12-009: role names are unique (ignoring case) and not Admin / Super Admin ----------
await test('F12-009: a duplicate role name, or Admin / Super Admin, is refused; a new name is accepted', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  eq((await a.write([{ col: 'roles', id: 'r9', data: { name: 'Accountant', rights: { dashboard: 'v' }, money: false } }])).status, 200, 'first role');
  const dup = await a.write([{ col: 'roles', id: 'r10', data: { name: 'accountant ', rights: { dashboard: 'v' }, money: false } }]);
  eq(dup.status, 400, 'duplicate status (' + msgOf(dup) + ')');
  eq((await a.write([{ col: 'roles', id: 'r11', data: { name: 'Admin', rights: { dashboard: 'v' }, money: false } }])).status, 400, 'Admin name refused');
  eq((await a.write([{ col: 'roles', id: 'r12', data: { name: 'Super Admin', rights: { dashboard: 'v' }, money: false } }])).status, 400, 'Super Admin name refused');
  eq((await a.write([{ col: 'roles', id: 'r13', data: { name: 'Auditor', rights: { dashboard: 'v' }, money: false } }])).status, 200, 'new name accepted');
  eq(a.doc('roles', 'r10'), null, 'the duplicate was not saved');
});

// ---------- F15-010: two issues at the same time cannot take the balance below zero ----------
await test('F15-010: an issue that read the balance before another issue was saved is refused by the save itself', async () => {
  const yj = await makeYj();
  const res = await yj.api('POST', 'rm', { name: 'Race Dye Y', unit: 'KG', gst_bp: 500, min_qty: 0, opening_qty: 10000 }, 'acc');
  eq(res.status, 200, 'item (' + JSON.stringify(res.body).slice(0, 120) + ')');
  const rm = res.body.id, db = yj.db;
  // Force the interleaving: right after the first issue reads the balance (10 KG), a second issue of 8 KG is saved.
  const prepare = db.prepare; let injected = false, second = null;
  db.prepare = sql => {
    const st = prepare(sql);
    if (injected || !/SUM\(qty\), 0\) AS b FROM yj_rm_moves WHERE item_id = \?/.test(sql)) return st;
    return { bind: (...a) => { const b = st.bind(...a); return { first: async () => { const r = await b.first(); if (!injected) { injected = true; second = await yj.api('POST', 'rm/' + rm + '/moves', { type: 'out', qty: 8000, date: TODAY }, 'godown'); } return r; } }; } };
  };
  let first;
  try { first = await yj.api('POST', 'rm/' + rm + '/moves', { type: 'out', qty: 8000, date: TODAY }, 'godown'); }
  finally { db.prepare = prepare; }
  eq(second.status, 200, 'second issue saved (' + JSON.stringify(second.body).slice(0, 120) + ')');
  eq(first.status, 409, 'first issue refused by the save (' + JSON.stringify(first.body).slice(0, 120) + ')');
  const row = (await yj.api('GET', 'rm')).body.rows.find(x => x.id === rm);
  eq(row.balance, 2000, 'balance is what the one saved issue left');
});

// ---------- F17-003: message edits count toward the per-minute send limit ----------
await test('F17-003: after 10 sends and 20 edits in one minute, the next send is refused', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff', cos: ['eon', 'chat', 'tasks'] });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff', cos: ['eon', 'chat', 'tasks'] });
  const g = await a.call('POST', 'chat/group', { name: 'Limit Team', members: ['ub'] }, 'ua');
  const c = g.body.c;
  const ids = [];
  for (let i = 0; i < 10; i++) { const r = await a.call('POST', 'chat/send', { c, text: 'note ' + i }, 'ua'); eq(r.status, 200, 'send ' + i); ids.push(r.body.msg.id); }
  let accepted = 0, refused = 0;
  for (let i = 0; i < 25; i++) { const r = await a.call('POST', 'chat/msgedit', { id: ids[i % 10], text: 'edited ' + i }, 'ua'); if (r.status === 200) accepted++; else refused++; }
  eq(accepted, 20, 'edits accepted');
  const next = await a.call('POST', 'chat/send', { c, text: 'one more' }, 'ua');
  eq(next.status, 429, 'send after the edits (' + msgOf(next) + ')');
});

// ---------- F17-005: a UTF-16 text file (with a byte order mark) is a real .txt file ----------
await test('F17-005: a .txt file in UTF-16LE with a byte order mark is accepted; binary bytes are still refused', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff', cos: ['eon', 'chat', 'tasks'] });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff', cos: ['eon', 'chat', 'tasks'] });
  const c = (await a.call('POST', 'chat/group', { name: 'Files Team', members: ['ub'] }, 'ua')).body.c;
  const utf16 = Buffer.from('\uFEFFshopping list\r\nrice, dal\n', 'utf16le').toString('base64');
  const good = await a.call('POST', 'chat/send', { c, kind: 'file', meta: { name: 'list.txt', data: utf16 } }, 'ua');
  eq(good.status, 200, 'UTF-16 text file (' + msgOf(good) + ')');
  const bin = Buffer.from([0x50, 0x00, 0x4b, 0x03, 0x04, 0x00, 0x01]).toString('base64');
  const bad = await a.call('POST', 'chat/send', { c, kind: 'file', meta: { name: 'list.txt', data: bin } }, 'ua');
  eq(bad.status, 400, 'binary bytes named .txt (' + msgOf(bad) + ')');
});

// ---------- F18-010: group changes do not use up the message-edit limit ----------
await test('F18-010: 30 group renames in a minute do not block editing a message', async () => {
  const a = await makeApp();
  a.seed('settings', 'main', { facs: ['Main'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff', cos: ['eon', 'chat', 'tasks'] });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff', cos: ['eon', 'chat', 'tasks'] });
  const c = (await a.call('POST', 'chat/group', { name: 'Rename Team', members: ['ub'] }, 'ua')).body.c;
  const sent = await a.call('POST', 'chat/send', { c, text: 'hello there' }, 'ua');
  for (let i = 0; i < 30; i++) eq((await a.call('POST', 'chat/edit', { c, name: 'Rename ' + i }, 'ua')).status, 200, 'rename ' + i);
  const ed = await a.call('POST', 'chat/msgedit', { id: sent.body.msg.id, text: 'hello again' }, 'ua');
  eq(ed.status, 200, 'message edit after the renames (' + msgOf(ed) + ')');
});

// ---------- Client rows (checked in the shipped public/js and index.html text) ----------
await test('F15-009: the e-way wording on Give Sample and the sample note take the limit from the setting', async () => {
  const src = read('public/js/yj/inventory.js');
  ok(!/'Above Rs 50,000: keep/.test(src), 'fixed text for the roll e-way note is gone');
  ok(/'Above Rs ' \+ YJ\.rs\(limit\)/.test(src), 'roll e-way note is built from the limit');
  ok(/a sample above Rs \$\{YJ\.rs\(/.test(src) && !/a sample above Rs 50,000/.test(src), 'sample note is built from the limit');
});
await test('F17-008: leaving the chat while photos are read says so (toast), with Hindi and Gujarati text', async () => {
  const src = read('public/js/chat.js');
  ok(/if \(TC\.open !== c0\) return toast\('The photos were not added/.test(src), 'toast before return');
  const i18n = read('public/js/i18n.js');
  ok(/"The photos were not added: you left the chat while they were read\. Open that chat and add them again\.\|[^"]+\|[^"]+"/.test(i18n), 'i18n entry with hi and gu');
});
await test('F17-007: a second Edit keeps the first draft and the reply; Cancel restores them', async () => {
  const src = read('public/js/chat.js');
  ok(/if \(k === 'edit'\) \{ if \(!TC\.ed\) \{ TC\.edKeep = \$\('tcIn'\)\.value; TC\.edRe = TC\.re; \}/.test(src), 'edit keeps the first draft');
  ok(/function tcEdEnd\(\) \{[^}]*TC\.re = TC\.edRe \|\| null/.test(src), 'tcEdEnd restores the reply');
});
await test('F20-010: the orientation fix keeps the horizontal position', async () => {
  const src = read('public/js/mobile.js');
  ok(!/scrollX \? 0 : scrollX/.test(src), 'old expression is gone');
  ok(/scrollTo\(scrollX, scrollY\)/.test(src), 'scrollTo keeps x and y');
});
await test('F20-011: the clipboard fallback toast has Hindi and Gujarati text', async () => {
  const i18n = read('public/js/i18n.js');
  ok(/"Select and copy the link\|[^"]+\|[^"]+"/.test(i18n), 'entry present');
});
await test('F20-013: dialogs have real labels, not raw element ids', async () => {
  const html = read('public/index.html');
  ok(!/aria-label="[a-zA-Z]+Dlg"/.test(html), 'no raw dialog id left as a label');
  ok(/<dialog id="mnDlg" class="mn" aria-label="Menu">/.test(html), 'More menu is labelled Menu');
});
await test('F20-015: a Tasks visit within 5 seconds of the last load does not read the whole list again', async () => {
  const src = read('public/js/tasks.js');
  ok(/TK\.at = Date\.now\(\)/.test(src), 'load time is recorded');
  ok(/Date\.now\(\) - \(TK\.at \|\| 0\) > 5000\) tkLoad\(true\)/.test(src), 'hashchange reload is limited');
});

await done();
