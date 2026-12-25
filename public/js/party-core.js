/* ---------- Parties: the logic only (no page, no storage), so the tests can run it in Node ----------
   Three lists in settings/main, one name per entry:
     customers       Sale parties (customers)        -> challan party in EDP
     vendors         Purchase parties (suppliers)    -> purchase party in EDP
     generalParties  General parties (added here only; also suggested for both)
   Adding a name never removes or changes old entries. Renaming changes only the list: old entries keep their saved name.
   Loaded before party.js. */
const PARTY_MAX = 6; // suggestions shown at a time
const PARTY_LISTS = {
  cus: { key: 'customers', label: 'Sale party', plural: 'Sale parties' },
  ven: { key: 'vendors', label: 'Purchase party', plural: 'Purchase parties' },
  gen: { key: 'generalParties', label: 'General party', plural: 'General parties' }
};
const PARTY_MAXLEN = 80;
// The name as the list keeps it: one space between words, no spaces at the ends.
const partyClean = x => String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
// The key used to compare names: case and spacing do not make a different party.
const partyKey = x => partyClean(x).toLowerCase();
// All the names of some lists, without blanks or repeats, A to Z.
function partyNames(lists) {
  const seen = new Set(), out = [];
  for (const L of lists) for (const x of (Array.isArray(L) ? L : [])) { const n = partyClean(x), k = partyKey(n); if (n && !seen.has(k)) { seen.add(k); out.push(n); } }
  return out.sort((a, b) => a.localeCompare(b));
}
// The suggestions for what is typed: the names that START WITH the typed text (the first letters or the first word), at most max.
// Nothing typed: the first max names of the list.
function partySuggest(names, typed, max = PARTY_MAX) {
  const q = partyKey(typed);
  return (q ? names.filter(n => partyKey(n).startsWith(q)) : names).slice(0, max);
}
// Is the typed text already in the list (ignoring case and spacing)?
const partyHas = (names, typed) => { const k = partyKey(typed); return !!k && names.some(n => partyKey(n) === k); };
// Checks a name to add or to rename to. Returns { name } or { err }. exceptName: the name being renamed (it may keep its own spelling).
function partyCheck(names, raw, exceptName) {
  const n = partyClean(raw);
  if (!n) return { err: 'Type the party name.' };
  if (n.length > PARTY_MAXLEN) return { err: `The name is too long (${PARTY_MAXLEN} letters at most).` };
  const k = partyKey(n), ex = exceptName == null ? null : partyKey(exceptName);
  if (names.some(x => partyKey(x) === k && partyKey(x) !== ex)) return { err: `“${n}” is already in the list.` };
  return { name: n };
}
// The settings record after adding a name to one list: a new object, the other lists unchanged. Returns { data } or { err }.
function partyAddTo(settings, kind, raw) {
  const L = PARTY_LISTS[kind]; if (!L) return { err: 'Unknown party list.' };
  const cur = Array.isArray(settings[L.key]) ? settings[L.key] : [];
  const c = partyCheck(cur, raw); if (c.err) return c;
  const data = { ...settings, [L.key]: [...cur, c.name] }; delete data.id;
  return { data, name: c.name };
}
// The settings record after renaming entry i of one list. Returns { data } or { err }.
function partyRenameIn(settings, kind, i, raw) {
  const L = PARTY_LISTS[kind]; if (!L) return { err: 'Unknown party list.' };
  const cur = Array.isArray(settings[L.key]) ? settings[L.key] : [];
  if (!(i >= 0 && i < cur.length)) return { err: 'That name is no longer in the list.' };
  const c = partyCheck(cur.filter((_, j) => j !== i), raw); if (c.err) return c;
  const next = cur.slice(); next[i] = c.name;
  const data = { ...settings, [L.key]: next }; delete data.id;
  return { data, name: c.name };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { PARTY_MAX, PARTY_LISTS, PARTY_MAXLEN, partyClean, partyKey, partyNames, partySuggest, partyHas, partyCheck, partyAddTo, partyRenameIn };
