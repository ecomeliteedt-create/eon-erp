// Party picker: the logic (prefix suggestions, at most 6, adding and renaming parties in settings).
// Made-up party names only. Run: node --no-warnings tests/party.test.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { test, eq, ok, done } from './harness.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// party-core.js is plain browser script code; run it in its own context and take its exports.
const ctx = { module: { exports: {} } };
vm.runInNewContext(readFileSync(path.join(root, 'public/js/party-core.js'), 'utf8'), ctx, { filename: 'party-core.js' });
const P = ctx.module.exports;

const NAMES = ['Anand Fabrics', 'Ananya Cloth', 'Amar Stores', 'Asha Traders', 'Arya Prints', 'Anil Garments', 'Aakash Mills', 'Bala Textiles', 'Chitra Prints', 'Dev Garments'];

await test('a letter shows the names that start with it, at most 6', () => {
  const s = P.partySuggest(P.partyNames([NAMES]), 'A');
  eq(s.length, 6, 'capped at 6');
  ok(s.every(n => n.startsWith('A')), 'every suggestion starts with A: ' + s.join(', '));
  eq(s[0], 'Aakash Mills', 'A to Z order');
});

await test('case does not matter and a first word filters the same way', () => {
  const L = P.partyNames([NAMES]);
  eq(P.partySuggest(L, 'an'), ['Anand Fabrics', 'Anil Garments', 'Ananya Cloth'].sort((a, b) => a.localeCompare(b)), 'two letters');
  eq(P.partySuggest(L, 'BALA'), ['Bala Textiles'], 'first word, capitals');
});

await test('prefix only: a later word does not match', () => {
  eq(P.partySuggest(P.partyNames([NAMES]), 'Textiles'), [], 'Textiles is not the start of any name');
});

await test('nothing typed shows the first 6 names of the list; no match shows none', () => {
  const L = P.partyNames([NAMES]);
  eq(P.partySuggest(L, '').length, 6, 'empty box: 6 names');
  eq(P.partySuggest(L, 'Zz'), [], 'no match');
});

await test('the limit can be changed but the default is 6 and never more', () => {
  eq(P.PARTY_MAX, 6, 'default limit');
  eq(P.partySuggest(P.partyNames([NAMES]), 'A', 3).length, 3, 'a smaller limit is honoured');
});

await test('names are merged from several lists without repeats or blanks', () => {
  const L = P.partyNames([['Bala Textiles', ' bala  textiles ', ''], ['Chitra Prints', undefined, null], 'not a list']);
  eq(L, ['Bala Textiles', 'Chitra Prints'], 'one name per party, blanks and non-lists left out');
});

await test('a typed name is found in the list whatever its case or spacing', () => {
  const L = P.partyNames([NAMES]);
  ok(P.partyHas(L, '  anand   FABRICS '), 'same party in another case');
  ok(!P.partyHas(L, 'Anand'), 'a part of a name is not the same party');
  ok(!P.partyHas(L, '   '), 'blank is not a party');
});

await test('checking a new name: blank, too long, duplicate and the cleaned name', () => {
  const L = P.partyNames([NAMES]);
  ok(P.partyCheck(L, '   ').err, 'blank refused');
  ok(P.partyCheck(L, 'x'.repeat(81)).err, 'longer than 80 refused');
  ok(/already in the list/.test(P.partyCheck(L, 'asha   traders').err), 'duplicate in another case refused');
  eq(P.partyCheck(L, '  Dinesh   Demo ').name, 'Dinesh Demo', 'spaces tidied');
  eq(P.partyCheck(L, 'Asha Traders', 'Asha Traders').name, 'Asha Traders', 'a name keeps its own spelling when renamed');
});

await test('adding a party: the list gets it, other lists and fields stay, the input is not changed', () => {
  const before = { id: 'main', customers: ['Asha Traders'], vendors: ['Bala Textiles'], lockDate: '2026-12-01' };
  const snap = JSON.stringify(before);
  const r = P.partyAddTo(before, 'cus', ' Esha   Demo ');
  eq(r.name, 'Esha Demo', 'name tidied');
  eq(r.data.customers, ['Asha Traders', 'Esha Demo'], 'added at the end of the sale list');
  eq(r.data.vendors, ['Bala Textiles'], 'purchase list unchanged');
  eq(r.data.lockDate, '2026-12-01', 'other settings kept');
  ok(!('id' in r.data), 'no id is written with the settings');
  eq(JSON.stringify(before), snap, 'the settings object given is not changed');
});

await test('adding to the purchase or general list writes that list only', () => {
  const s = { customers: [], vendors: [] };
  eq(P.partyAddTo(s, 'ven', 'Chitra Prints').data.vendors, ['Chitra Prints'], 'purchase list');
  eq(P.partyAddTo(s, 'gen', 'Dev Garments').data.generalParties, ['Dev Garments'], 'general list');
  eq(P.partyAddTo({}, 'cus', 'Amar Stores').data.customers, ['Amar Stores'], 'a missing list is started');
});

await test('the same name can be in two lists but not twice in one list', () => {
  const s = { customers: ['Amar Stores'], generalParties: [] };
  ok(!P.partyAddTo(s, 'gen', 'Amar Stores').err, 'same name in the general list is fine');
  ok(P.partyAddTo(s, 'cus', 'amar stores').err, 'same name twice in the sale list is refused');
  ok(P.partyAddTo(s, 'nope', 'Amar Stores').err, 'unknown list refused');
});

await test('renaming an entry changes that entry only; old entries are not touched', () => {
  const s = { customers: ['Asha Traders', 'Dev Garments'] };
  const r = P.partyRenameIn(s, 'cus', 1, 'Dev Garments Pvt');
  eq(r.data.customers, ['Asha Traders', 'Dev Garments Pvt'], 'entry 2 renamed');
  eq(s.customers, ['Asha Traders', 'Dev Garments'], 'the input is not changed');
  eq(P.partyRenameIn(s, 'cus', 0, 'asha traders').data.customers, ['asha traders', 'Dev Garments'], 'same name in other case is allowed for itself');
  ok(/already in the list/.test(P.partyRenameIn(s, 'cus', 1, 'asha traders').err), 'renaming onto another entry is refused');
  ok(P.partyRenameIn(s, 'cus', 5, 'Anything').err, 'a missing entry is refused');
  ok(P.partyRenameIn(s, 'cus', 0, '').err, 'blank is refused');
});

await test('add then suggest: a new party is offered at once for its letters', () => {
  let s = { customers: ['Bala Textiles'], vendors: [], generalParties: [] };
  const r = P.partyAddTo(s, 'cus', 'Asha Demo Store');
  const names = P.partyNames([r.data.customers, r.data.vendors, r.data.generalParties]);
  eq(P.partySuggest(names, 'as'), ['Asha Demo Store'], 'the new party shows up for "as"');
  ok(P.partyHas(names, 'asha demo store'), 'and it is not offered as new again');
});

done();
