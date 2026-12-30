// Bug fixes, group med-d (medium rows of f16, f17, f18, f20). Made-up data only.
// Run: node --no-warnings tests/bugfix-med-d.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, test, eq, ok, done } from './harness.mjs';
import { makeYj, core, calc, TODAY, test as ytest } from './yj-harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TASKS_SQL = readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8');
const read = f => readFileSync(path.join(root, f), 'utf8');
const PIC = 'data:image/jpeg;base64,/9j/4AAA' + 'A'.repeat(392); // made-up picture that starts with the JPEG signature

async function chatApp() {
  const a = await makeApp();
  a.DB.raw.exec(TASKS_SQL);
  a.seed('settings', 'main', { facs: ['Main', 'Second'] });
  a.seed('ops', 'ua', { name: 'Asha Test', role: 'staff' });
  a.seed('ops', 'ub', { name: 'Bala Test', role: 'staff' });
  a.seed('ops', 'uc', { name: 'Chitra Test', role: 'staff' });
  a.seed('ops', 'uz', { name: 'Zara Test', role: 'staff' });
  a.seed('ops', 'uf', { name: 'Fazal Test', role: 'admin', facs: ['Main'] });
  const P = (p, b, who) => a.call('POST', 'chat/' + p, b, who), G = (p, who) => a.call('GET', 'chat/' + p, null, who);
  const group = async (me, name, members) => (await P('group', { name, members }, me)).body.c;
  const say = async (c, who, text, x = {}) => (await P('send', { c, text, ...x }, who)).body.msg;
  const metaOf = id => { const r = a.DB.raw.prepare('SELECT meta, body FROM chat_msgs WHERE id = ?').get(id); return { meta: r.meta ? JSON.parse(r.meta) : null, body: r.body }; };
  const removeUser = uid => a.DB.raw.prepare("UPDATE docs SET data = json_set(data, '$.removed', 1) WHERE col = 'ops' AND id = ?").run(uid);
  const chatBy = c => a.DB.raw.prepare('SELECT by FROM chat_rooms WHERE id = ?').get(c).by;
  return { ...a, P, G, group, say, metaOf, removeUser, chatBy };
}

// ---- F17-001 / F17-002: an edit follows its text for mentions and @all ----
await test('F17-001 an edit that removes the name drops the mention', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub']);
  const m = await a.say(g, 'ua', '@Bala Test ping', { meta: { at: ['ub'] } });
  eq(a.metaOf(m.id).meta.at, ['ub'], 'the mention is saved');
  eq((await a.P('msgedit', { id: m.id, text: 'ping only' }, 'ua')).status, 200);
  eq(a.metaOf(m.id).meta.at, undefined, 'the mention went with the name (F17-001)');
});

await test('F17-001 an edit that keeps the name keeps the mention', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub']);
  const m = await a.say(g, 'ua', '@Bala Test ping', { meta: { at: ['ub'] } });
  eq((await a.P('msgedit', { id: m.id, text: '@Bala Test ping again' }, 'ua')).status, 200);
  eq(a.metaOf(m.id).meta.at, ['ub'], 'still mentioned');
  eq(a.metaOf(m.id).meta.ed > 0, true, 'the edit time is kept too');
});

await test('F17-002 an edit that removes @all drops the @all mention', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Lunch', ['ub', 'uc']);
  const m = await a.say(g, 'ua', '@all lunch at 1', { meta: { all: 1 } });
  eq(a.metaOf(m.id).meta.all, 1);
  eq((await a.P('msgedit', { id: m.id, text: 'lunch at 1' }, 'ua')).status, 200);
  eq(a.metaOf(m.id).meta.all, undefined, '@all is gone for the other members (F17-002)');
});

// ---- F17-004: photos per minute ----
await test('F17-004 a 10-photo batch leaves room for a second batch in the same minute', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Photos', ['ub']);
  for (let i = 0; i < 10; i++) eq((await a.P('send', { c: g, img: PIC }, 'ua')).status, 200, 'photo ' + (i + 1));
  for (let i = 10; i < 20; i++) eq((await a.P('send', { c: g, img: PIC }, 'ua')).status, 200, 'photo ' + (i + 1) + ' (F17-004)');
  eq((await a.P('send', { c: g, img: PIC }, 'ua')).status, 429, 'the minute allowance is still a limit');
});

await test('F17-004 a deleted photo does not use up the minute allowance', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Photos', ['ub']);
  const ids = [];
  for (let i = 0; i < 20; i++) ids.push((await a.P('send', { c: g, img: PIC }, 'ua')).body.msg.id);
  eq((await a.P('del', { id: ids[0] }, 'ua')).status, 200);
  eq((await a.P('send', { c: g, img: PIC }, 'ua')).status, 200, 'the deleted photo freed its slot (F17-004)');
});

// ---- F17-009: forwarding again after the copy was deleted ----
await test('F17-009 a repeat forward with the same device id posts again after the copy was deleted', async () => {
  const a = await chatApp(), src = await a.group('ua', 'Source', ['ub']), dst = await a.group('ua', 'Target', ['ub']);
  const m = await a.say(src, 'ua', 'a note to pass on');
  const f1 = await a.P('fwd', { id: m.id, to: [dst], cid: 'fwd-cid-0001' }, 'ua');
  eq(f1.status, 200, JSON.stringify(f1.body));
  const copy = f1.body.sent[0].id;
  ok(copy, 'a copy was made: ' + JSON.stringify(f1.body));
  eq((await a.P('del', { id: copy }, 'ua')).status, 200);
  const f2 = await a.P('fwd', { id: m.id, to: [dst], cid: 'fwd-cid-0001' }, 'ua');
  eq(f2.status, 200, JSON.stringify(f2.body));
  const again = f2.body.sent[0].id;
  ok(again && again !== copy, 'a new copy, not the deleted one (F17-009)');
  eq(a.metaOf(again).body, 'a note to pass on', 'the new copy is posted');
});

// ---- F17-010 / F17-006: client rules (source checks) ----
await test('F17-010 the send of a reply to a deleted message is still refused by the server (CT30), and the app drops the quote on Try again', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub']);
  const m = await a.say(g, 'ub', 'to be deleted');
  eq((await a.P('del', { id: m.id }, 'ub')).status, 200);
  eq((await a.P('send', { c: g, text: 'reply', re: m.id }, 'ua')).status, 400, 'server unchanged');
  const js = read('public/js/chat.js');
  ok(/reply to is not in this chat\/\.test\(e\.message/.test(js), 'chat.js recognises that refusal (F17-010)');
  ok(/m\.re = null; toast\('The message you replied to was deleted/.test(js), 'the quote is dropped, with a message (F17-010)');
});

await test('F17-006 Reply ends Edit mode, so Send does not save the text as the edit', async () => {
  const js = read('public/js/chat.js');
  ok(/if \(k === 'reply'\) \{ if \(TC\.ed\) tcEdEnd\(\); TC\.re = m;/.test(js), 'Reply calls tcEdEnd first (F17-006)');
});

// ---- F18-002 .. F18-005: chat cards and their Tasks items ----
async function cardApp() {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub', 'uc']);
  const t = (await a.P('task', { c: g, title: 'Count rack 4', to: 'ub', due: '2099-05-01' }, 'ua')).body.msg;
  const tkId = t.meta && t.meta.tk;
  return { ...a, g, t, tkId };
}

await test('F18-002 a Tasks item of a card cannot be given to someone outside the chat', async () => {
  const c = await cardApp();
  ok(c.tkId, 'the card has its Tasks item');
  const r = await c.call('POST', 'tasks/update', { id: c.tkId, assignees: ['uz'] }, 'ua');
  eq(r.status, 400, 'refused: ' + JSON.stringify(r.body));
  const card = c.DB.raw.prepare("SELECT to_uid FROM chat_tasks WHERE msg = ?").get(c.t.id);
  eq(card.to_uid, 'ub', 'the card keeps its person');
});

await test('F18-003 clearing a card date clears the time of its Tasks item, so a later rename works', async () => {
  const c = await cardApp();
  eq((await c.call('POST', 'tasks/update', { id: c.tkId, due_time: '10:00' }, 'ua')).status, 200, 'a time on the Tasks item');
  eq((await c.P('taskset', { id: c.t.id, do: 'edit', due: '' }, 'ua')).status, 200, 'the card date is cleared');
  const tk = c.DB.raw.prepare('SELECT due, due_time FROM tasks WHERE id = ?').get(c.tkId);
  eq(tk.due_time, '', 'the time went with the date (F18-003)');
  const r = await c.call('POST', 'tasks/update', { id: c.tkId, title: 'renamed' }, 'ua');
  eq(r.status, 200, 'a rename is not refused: ' + JSON.stringify(r.body));
});

await test('F18-004 a Tasks item made from a card cannot be deleted alone', async () => {
  const c = await cardApp();
  const r = await c.call('POST', 'tasks/delete', { id: c.tkId }, 'ua');
  eq(r.status, 400, JSON.stringify(r.body));
  eq(c.DB.raw.prepare('SELECT COUNT(*) AS n FROM tasks WHERE id = ?').get(c.tkId).n, 1, 'the item is still there');
  eq(c.DB.raw.prepare("SELECT st FROM chat_tasks WHERE msg = ?").get(c.t.id).st, 'open', 'the card stays open');
});

await test('F18-005 cancelling a card leaves a task_deleted record and removes the item', async () => {
  const c = await cardApp();
  await c.call('POST', 'tasks/comment', { id: c.tkId, text: 'a comment' }, 'ub');
  eq((await c.P('taskset', { id: c.t.id, do: 'cancel' }, 'ua')).status, 200);
  eq(c.DB.raw.prepare('SELECT COUNT(*) AS n FROM tasks WHERE id = ?').get(c.tkId).n, 0, 'the item is removed');
  const d = c.DB.raw.prepare('SELECT title, by_uid, uid FROM task_deleted WHERE task_id = ?').get(c.tkId);
  ok(d, 'a task_deleted row is written (F18-005)');
  eq(d.uid, 'ua', 'with the user who cancelled it');
});

// ---- F18-006 .. F18-009: removed users in chat groups ----
await test('F18-006 a removed user is not chosen as the new owner when the owner leaves', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub', 'uc']);
  a.removeUser('ub');
  eq((await a.P('leave', { c: g }, 'ua')).status, 200);
  eq(a.chatBy(g), 'uc', 'the active member gets the group, not the removed one (F18-006)');
});

await test('F18-007 a removed owner hands the group over on the next change', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub', 'uc']);
  a.removeUser('ua');
  eq((await a.P('edit', { c: g, name: 'Desk two' }, 'ub')).status, 200, 'a member can still rename it');
  ok(a.chatBy(g) !== 'ua', 'the group has a new owner (F18-007): ' + a.chatBy(g));
});

await test('F18-008 an admin cannot make a removed user the owner of a group', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub', 'uc', 'uf']);
  a.removeUser('ub');
  const r = await a.P('owner', { c: g, to: 'ub' }, 'uf');
  eq(r.status, 400, JSON.stringify(r.body));
  ok(a.chatBy(g) !== 'ub', 'the owner is not the removed user (F18-008)');
});

await test('F18-009 a task cannot be given to a removed user in a chat', async () => {
  const a = await chatApp(), g = await a.group('ua', 'Desk', ['ub', 'uc']);
  a.removeUser('ub');
  const r = await a.P('task', { c: g, title: 'Count rack 9', to: 'ub' }, 'ua');
  eq(r.status, 400, JSON.stringify(r.body));
});

// ---- F16-006 / F16-007: sales dates cannot be after today ----
const yj = await makeYj();
const { api, S } = yj;
const c = yj.c();
let chN = 0;
async function challanToday(customer_id) {
  const n = ++chN, id = core.newId('sc'), challan_no = 'YJSC-MD' + String(n).padStart(4, '0');
  const [roll] = await yj.fx.rolls({ count: 1, mtr: 10000, cost_rate: 4444 });
  const item = { id: core.newId('sci'), challan_id: id, roll_id: roll.id, quality_id: S.q1, colour_id: S.colBlue, design_id: null, mtr: 10000, rate: 8400, cost_rate: 4444 };
  await core.batch(yj.db, [core.ins(c, 'yj_sale_challans', { id, challan_no, date: TODAY, customer_id, broker_id: null, roll_count: 1, mtr: 10000, amount: calc.amt(10000, 8400), status: 'unbilled' }),
    core.ins(c, 'yj_sale_challan_items', item),
    core.upd(c, 'yj_rolls', roll.id, { status: 'sold', sale_challan_id: id }),
    core.move(c, { date: TODAY, item_type: 'roll', item_id: roll.id, from: 'finish', to: 'sold', mtr: roll.mtr, quality_id: S.q1, party_id: customer_id, ref_type: 'sale_challan', ref_id: id, doc_type: 'sale_challan', doc_id: id, doc_no: challan_no })]);
  return id;
}
const TOMORROW = calc.addDays(TODAY, 1);
const invCount = () => yj.q1('SELECT COUNT(*) AS n FROM yj_invoices').n;

await ytest('F16-007 a sales invoice dated after today is refused and nothing is saved', async () => {
  const ch = await challanToday(S.custX);
  const before = invCount();
  const r = await api('POST', 'invoices', { challan_ids: [ch], date: TOMORROW }, 'acc');
  eq(r.status, 400, JSON.stringify(r.body));
  ok(/Invoice date cannot be after today/.test(r.body.error.message), 'message: ' + JSON.stringify(r.body));
  eq(invCount(), before, 'no invoice saved');
  const pv = await api('POST', 'invoices/preview', { challan_ids: [ch], date: TOMORROW }, 'acc');
  eq(pv.status, 400, 'the preview refuses too');
});

await ytest('F16-006 a credit note dated after today is refused; today is fine', async () => {
  const ch = await challanToday(S.custY);
  const inv = await api('POST', 'invoices', { challan_ids: [ch], date: TODAY }, 'acc');
  eq(inv.status, 200, JSON.stringify(inv.body));
  const base = { invoice_id: inv.body.id, kind: 'rate_diff', reason: 'Sample rate difference', lines: [{ amount: 100 }] };
  const late = await api('POST', 'credit-notes', { ...base, date: TOMORROW }, 'acc');
  eq(late.status, 400, JSON.stringify(late.body));
  ok(/Credit note date cannot be after today/.test(late.body.error.message), 'message: ' + JSON.stringify(late.body));
  const now = await api('POST', 'credit-notes', { ...base, date: TODAY }, 'acc');
  ok(!(now.status === 400 && /after today/.test(JSON.stringify(now.body))), 'a credit note dated today is not refused for the date');
});

// ---- F20: translations, messages and small UI rules (source checks) ----
const i18n = read('public/js/i18n.js');
await test('F20-002 / F20-003 / F20-004 / F20-005 / F20-006 / F20-012 phrases are in the Hindi and Gujarati list', async () => {
  for (const en of [
    'Live camera is not available in this view.',
    'Interest already spent on stock lying now|',
    'Rent + electricity today|',
    'All holding cost on stock lying now|',
    'Morning Check|', 'Daily Report|', 'Not saved yet: press Save|', 'Not filled yet|',
    'Sale value is before GST (the taxable value), the same as on the Dashboard.|',
    'The Yamuna Ji books are not connected yet.|',
    'The message you replied to was deleted. Tap Try again to send it without the quote.|',
    'Deleted store item|', 'Task deleted|', 'Payment saved|', 'Group renamed|',
  ]) {
    ok(i18n.includes('"' + en) || i18n.split('\n').some(l => l.trim().startsWith('"' + en)), 'phrase present: ' + en);
  }
});

await test('F20-006 the Yamuna Ji start-up screen shows only the sentence on 503', async () => {
  const shell = read('public/js/yj/shell.js'), idx = read('yj/index.js');
  ok(/e\.status === 503 \? 'The Yamuna Ji books are not connected yet\.' : e\.message/.test(shell), 'client shows the sentence only');
  ok(!/YJ_DB\)'/.test(idx), 'the server text no longer names the binding');
});

await test('F20-008 a failed scanner load is reported as a load problem, not an unreadable photo', async () => {
  const m = read('public/js/mobile.js');
  ok(/catch \(e\) \{ return camMsg\('The scanner could not load\./.test(m), 'load failure has its own message');
  ok(/catch \(e\) \{ camMsg\('No code found in this photo\./.test(m), 'unreadable photo keeps its message');
});

await test('F20-009 the product form has a busy flag and disables its Save button while saving', async () => {
  const v = read('public/js/views.js');
  ok(/let pBusy = false;/.test(v) && /if \(pBusy\) return;/.test(v), 'busy flag checked');
  ok(/pBusy = true; sb\.disabled = true;/.test(v) && /finally \{ pBusy = false; sb\.disabled = false; \}/.test(v), 'set and cleared around the save');
});

await test('F20-014 typing in an open dialog asks before the page is left', async () => {
  const a = read('public/js/admin.js');
  ok(/let dlgTyped = false;/.test(a), 'flag exists');
  ok(/dlgTyped && document\.querySelector\('dialog\[open\]'\)/.test(a), 'beforeunload uses it');
});

done();
