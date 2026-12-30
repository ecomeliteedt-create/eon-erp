/* YJ server area: masters-items
   Screens: Item Masters, Ledger & Groups, Other Masters.
   API path prefixes owned by this file (under /api/yj/): qualities, colours, designs, processes, hsn, godowns, racks, banks, terms, ledgers, ledger-groups, series
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file. */
import { err, V, all, first, batch, stmt, ins, upd, del, audit, need, calc, newId, mustGet, canMoney, setSetting, peekNo, SERIES, LED } from '../core.js';

/* ---------- small shared pieces ---------- */
const WRITE = ['owner', 'accountant'];
const UNITS_DEFAULT = ['MTR', 'YARD', 'KG', 'PCS'];
// The four grades are fixed words used by checking, stock and sale returns (not editable: other screens depend on them).
export const GRADES = [{ id: 'fresh', name: 'Fresh' }, { id: 'second', name: 'Second' }, { id: 'damage', name: 'Damage' }, { id: 'cut', name: 'Cut-piece' }];
const GST_MAX = 2800; // 28%
const TERM_DOCS = ['invoice', 'sale_challan', 'mill_challan', 'job_challan'];

const clean = s => String(s || '').replace(/[\x00-\x1F\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();   // control characters (a stray bell, tab or newline) are spaces
const hsnOk = h => /^\d{4}(\d{2})?(\d{2})?$/.test(h);
function hsnIn(b, o = {}) { const h = V.str(b, 'hsn', { max: 8, label: 'HSN', req: o.req }); if (h && !hsnOk(h)) throw err(400, 'HSN must be 4, 6 or 8 digits'); return h; }
const gstIn = (b, def) => V.int(b, 'gst_bp', { max: GST_MAX, def, label: 'GST %' });
// one name, one row (capital and small letters count as the same)
async function unique(db, table, col, value, exceptId, label, idCol = 'id') {
  const r = await first(db, `SELECT ${idCol} AS id FROM ${table} WHERE lower(${col}) = lower(?)`, value);
  if (r && r.id !== exceptId) throw err(409, label + ' "' + value + '" is already there');
}
const cnt = async (db, sql, ...a) => (await first(db, 'SELECT COUNT(*) AS n FROM ' + sql, ...a)).n;
async function unitsOf(c) { const s = await c.settings(); return Array.isArray(s.units) && s.units.length ? s.units : UNITS_DEFAULT; }
async function hsnRow(db, hsn) { return hsn ? first(db, 'SELECT * FROM yj_hsn WHERE hsn=?', hsn) : null; }
// a new HSN typed on a quality / process is kept in the HSN list too (so its GST % is in one place)
const hsnKeep = (c, hsn, gst_bp) => hsn ? stmt(c.db, 'INSERT OR IGNORE INTO yj_hsn (hsn, description, gst_bp, from_date, created_by, created_at, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?)', hsn, '', gst_bp, c.today, c.u.id, c.now, c.u.id, c.now) : null;
const pick = (row, keys) => Object.fromEntries(keys.map(k => [k, row[k]]));
function activeIn(c) { if (c.body.active === undefined || c.body.active === null || c.body.active === '') throw err(400, 'Active is needed'); return V.bool(c.body, 'active') ? 1 : 0; }

/* ---------- qualities ---------- */
const Q_USE = `(SELECT COUNT(*) FROM yj_grey_lots x WHERE x.quality_id=q.id) + (SELECT COUNT(*) FROM yj_rolls x WHERE x.quality_id=q.id) + (SELECT COUNT(*) FROM yj_sales_order_lines x WHERE x.quality_id=q.id)`;
async function qualityIn(c, old) {
  const b = c.body, name = clean(V.str(b, 'name', { req: true, max: 80, label: 'Quality name' }));
  await unique(c.db, 'yj_qualities', 'name', name, old && old.id, 'Quality');
  const hsn = hsnIn(b), h = await hsnRow(c.db, hsn);
  // GST % comes from the HSN list when it is not typed
  const gst_bp = b.gst_bp == null || b.gst_bp === '' ? (h ? h.gst_bp : old ? old.gst_bp : 500) : gstIn(b, 500);
  const units = await unitsOf(c), unit = clean(V.str(b, 'unit', { max: 10 })).toUpperCase() || (old ? old.unit : 'MTR');
  if (!units.includes(unit) && !(old && old.unit === unit)) throw err(400, 'Unit must be one of: ' + units.join(', '));
  // the unit of a quality is fixed once rolls, lots or orders use it (their metres would change meaning)
  if (old && old.unit !== unit && (await first(c.db, `SELECT (${Q_USE}) AS n FROM yj_qualities q WHERE q.id=?`, old.id)).n) throw err(409, 'Quality ' + old.name + ' is in use: its unit cannot be changed from ' + old.unit + ' to ' + unit);
  return { name, width: clean(V.str(b, 'width', { max: 30 })), hsn: hsn || null, gst_bp, unit };
}
const Q_COLS = ['name', 'width', 'hsn', 'gst_bp', 'unit', 'active'];

/* ---------- processes ---------- */
async function processIn(c, old) {
  const b = c.body, name = clean(V.str(b, 'name', { req: true, max: 80, label: 'Process name' }));
  await unique(c.db, 'yj_processes', 'name', name, old && old.id, 'Process');
  const hsn = hsnIn(b), h = await hsnRow(c.db, hsn);
  const for_type = V.one(b, 'for_type', ['mill', 'job'], { def: old ? old.for_type : 'mill', label: 'For' });
  // a process that a mill / jobber rate or a challan uses keeps its type (a mill rate on a job process would be wrong)
  if (old && for_type !== old.for_type) {
    const n = await cnt(c.db, 'yj_party_rates WHERE process_id=?', old.id) + await cnt(c.db, 'yj_mill_challans WHERE process_id=?', old.id) + await cnt(c.db, 'yj_job_challans WHERE process_id=?', old.id);
    if (n) throw err(409, 'Process ' + old.name + ' is in use (' + n + ' rate or challan): its type cannot change from ' + (old.for_type === 'job' ? 'Job' : 'Mill') + ' to ' + (for_type === 'job' ? 'Job' : 'Mill'));
  }
  const row = { name, for_type, hsn: hsn || null,
    gst_bp: b.gst_bp == null || b.gst_bp === '' ? (h ? h.gst_bp : old ? old.gst_bp : 500) : gstIn(b, 500) };
  // a godown user never sees or sets a rate
  if (canMoney(c.u)) row.rate = V.int(b, 'rate', { max: 100000000, def: old ? old.rate : 0, label: 'Default rate' }); else if (!old) row.rate = 0;
  return row;
}

/* ---------- a plain master: list, add, edit, active on / off ---------- */
function master(o) {
  // o: { path, table, label, screen, cols, order, read(c, old) -> row, listSql?, money?: [keys], canOff?(c, row) }
  const list = async c => { let rows = await all(c.db, o.listSql || `SELECT * FROM ${o.table} ORDER BY ${o.order}`); if (o.money && !canMoney(c.u)) rows = rows.map(r => { const x = { ...r }; for (const k of o.money) delete x[k]; return x; }); return { rows }; };
  const add = async c => {
    const row = await o.read(c, null), id = newId(o.prefix);
    await batch(c.db, [ins(c, o.table, { id, ...row, active: 1 }), o.extra ? o.extra(c, row) : null, audit(c, { action: 'add', screen: o.screen, tbl: o.table, row_id: id, doc_no: row[o.cols[0]], new: row })]);
    return { id };
  };
  const edit = async c => {
    const old = await mustGet(c.db, o.table, c.p.id, o.label), row = await o.read(c, old);
    await batch(c.db, [upd(c, o.table, old.id, row), o.extra ? o.extra(c, row) : null, audit(c, { action: 'edit', screen: o.screen, tbl: o.table, row_id: old.id, doc_no: row[o.cols[0]], old: pick(old, o.cols), new: row })]);
    return { id: old.id };
  };
  const active = async c => {
    const old = await mustGet(c.db, o.table, c.p.id, o.label), on = activeIn(c);
    if (!on && o.canOff) await o.canOff(c, old);
    await batch(c.db, [upd(c, o.table, old.id, { active: on }), audit(c, { action: 'edit', screen: o.screen, tbl: o.table, row_id: old.id, doc_no: old[o.cols[0]], old: { active: old.active }, new: { active: on }, note: on ? 'Activated' : 'Deactivated' })]);
    return { id: old.id, active: on };
  };
  return [['GET', o.path, list], ['POST', o.path, add, { roles: WRITE }], ['PUT', o.path + '/:id', edit, { roles: WRITE }], ['POST', o.path + '/:id/active', active, { roles: WRITE }]];
}

const qualityRoutes = master({ path: 'qualities', table: 'yj_qualities', prefix: 'q', label: 'Quality', screen: 'Item Masters', cols: Q_COLS, read: qualityIn,
  listSql: `SELECT q.*, ${Q_USE} AS used FROM yj_qualities q ORDER BY q.name`, extra: (c, row) => hsnKeep(c, row.hsn, row.gst_bp) });
const colourRoutes = master({ path: 'colours', table: 'yj_colours', prefix: 'col', label: 'Colour', screen: 'Item Masters', cols: ['name'], order: 'name',
  read: async (c, old) => { const name = clean(V.str(c.body, 'name', { req: true, max: 80, label: 'Colour name' })); await unique(c.db, 'yj_colours', 'name', name, old && old.id, 'Colour'); return { name }; } });
const designRoutes = master({ path: 'designs', table: 'yj_designs', prefix: 'des', label: 'Design', screen: 'Item Masters', cols: ['design_no', 'name', 'photo_file'], order: 'design_no',
  read: async (c, old) => {
    const design_no = clean(V.str(c.body, 'design_no', { req: true, max: 40, label: 'Design no' })); await unique(c.db, 'yj_designs', 'design_no', design_no, old && old.id, 'Design no');
    const photo_file = V.str(c.body, 'photo_file', { max: 60 }) || null;
    if (photo_file && !(await first(c.db, 'SELECT id FROM yj_files WHERE id=?', photo_file))) throw err(400, 'Design photo was not found. Upload it again.');
    return { design_no, name: V.str(c.body, 'name', { max: 80 }), photo_file };
  } });
const processRoutes = master({ path: 'processes', table: 'yj_processes', prefix: 'pr', label: 'Process', screen: 'Item Masters', cols: ['name', 'for_type', 'rate', 'hsn', 'gst_bp'], order: 'name', money: ['rate'],
  read: processIn, extra: (c, row) => hsnKeep(c, row.hsn, row.gst_bp) });

/* ---------- units (a short list kept in settings) and grades (fixed) ---------- */
async function unitsGet(c) { return { units: await unitsOf(c), grades: GRADES }; }
async function unitsPut(c) {
  need(c, 'owner');
  const list = [...new Set(V.arr(c.body, 'units', { req: true, max: 20 }).map(x => clean(x).toUpperCase()).filter(Boolean))];
  if (!list.length) throw err(400, 'At least one unit is needed');
  if (list.some(u => !/^[A-Z0-9.]{1,10}$/.test(u))) throw err(400, 'A unit is a short word of letters, e.g. MTR');
  const used = (await all(c.db, 'SELECT DISTINCT unit FROM yj_qualities')).map(r => r.unit).filter(u => u && !list.includes(u));
  if (used.length) throw err(409, 'Unit ' + used.join(', ') + ' is used by a quality and cannot be removed');
  const old = await unitsOf(c);
  await batch(c.db, [setSetting(c, 'units', list), audit(c, { action: 'setting', screen: 'Item Masters', tbl: 'yj_settings', row_id: 'units', old: { units: old }, new: { units: list } })]);
  return { units: list };
}

/* ---------- HSN with GST % ---------- */
async function hsnList(c) {
  return { rows: await all(c.db, `SELECT h.*, h.hsn AS id, (SELECT COUNT(*) FROM yj_qualities q WHERE q.hsn=h.hsn) AS qualities, (SELECT COUNT(*) FROM yj_processes p WHERE p.hsn=h.hsn) AS processes FROM yj_hsn h ORDER BY h.hsn`) };
}
async function hsnAdd(c) {
  const b = c.body, hsn = hsnIn(b, { req: true });
  if (await hsnRow(c.db, hsn)) throw err(409, 'HSN ' + hsn + ' is already there');
  const row = { description: V.str(b, 'description', { max: 200 }), gst_bp: gstIn(b, 500), from_date: V.date(b, 'from_date') || c.today };
  await batch(c.db, [stmt(c.db, 'INSERT INTO yj_hsn (hsn, description, gst_bp, from_date, created_by, created_at, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?)', hsn, row.description, row.gst_bp, row.from_date, c.u.id, c.now, c.u.id, c.now),
    audit(c, { action: 'add', screen: 'Item Masters', tbl: 'yj_hsn', row_id: hsn, doc_no: hsn, new: row })]);
  return { hsn };
}
// PUT hsn/:hsn { description, gst_bp, from_date, apply } : apply = 1 also sets the new GST % on every quality and process of this HSN
// (documents already saved keep the rate they were saved with: each document stores its own gst_bp).
async function hsnEdit(c) {
  const b = c.body, old = await hsnRow(c.db, c.p.hsn); if (!old) throw err(404, 'HSN not found');
  const row = { description: V.str(b, 'description', { max: 200 }), gst_bp: gstIn(b, old.gst_bp), from_date: V.date(b, 'from_date') || old.from_date || c.today };
  const apply = b.apply === undefined ? true : V.bool(b, 'apply');
  const res = await batch(c.db, [stmt(c.db, 'UPDATE yj_hsn SET description=?, gst_bp=?, from_date=?, updated_by=?, updated_at=? WHERE hsn=?', row.description, row.gst_bp, row.from_date, c.u.id, c.now, old.hsn),
    apply ? stmt(c.db, 'UPDATE yj_qualities SET gst_bp=?, updated_by=?, updated_at=? WHERE hsn=? AND gst_bp<>?', row.gst_bp, c.u.id, c.now, old.hsn, row.gst_bp) : stmt(c.db, 'SELECT 1'),
    apply ? stmt(c.db, 'UPDATE yj_processes SET gst_bp=?, updated_by=?, updated_at=? WHERE hsn=? AND gst_bp<>?', row.gst_bp, c.u.id, c.now, old.hsn, row.gst_bp) : stmt(c.db, 'SELECT 1'),
    audit(c, { action: 'edit', screen: 'Item Masters', tbl: 'yj_hsn', row_id: old.hsn, doc_no: old.hsn, old: pick(old, ['description', 'gst_bp', 'from_date']), new: row, note: apply ? 'GST % applied to qualities and processes of this HSN' : null })]);
  return { hsn: old.hsn, qualities_changed: apply ? res[1].meta.changes : 0, processes_changed: apply ? res[2].meta.changes : 0 };
}
async function hsnDel(c) {
  const old = await hsnRow(c.db, c.p.hsn); if (!old) throw err(404, 'HSN not found');
  const n = await cnt(c.db, 'yj_qualities WHERE hsn=?', old.hsn) + await cnt(c.db, 'yj_processes WHERE hsn=?', old.hsn);
  if (n) throw err(409, 'HSN ' + old.hsn + ' is used by ' + n + ' quality / process and cannot be deleted');
  await batch(c.db, [stmt(c.db, 'DELETE FROM yj_hsn WHERE hsn=?', old.hsn), audit(c, { action: 'delete', screen: 'Item Masters', tbl: 'yj_hsn', row_id: old.hsn, doc_no: old.hsn, old: pick(old, ['description', 'gst_bp', 'from_date']) })]);
  return { ok: true };
}

/* ---------- godowns and racks ---------- */
const IN_GODOWN = "status IN ('checking','free','booked','sample','reprocess')"; // rolls that are lying in our godown
const godownRoutes = master({ path: 'godowns', table: 'yj_godowns', prefix: 'gd', label: 'Godown', screen: 'Other Masters', cols: ['name', 'address'],
  listSql: `SELECT g.*, (SELECT COUNT(*) FROM yj_racks r WHERE r.godown_id=g.id AND r.active=1) AS racks, (SELECT COUNT(*) FROM yj_rolls x WHERE x.godown_id=g.id AND x.${IN_GODOWN}) AS rolls FROM yj_godowns g ORDER BY g.name`,
  read: async (c, old) => { const name = clean(V.str(c.body, 'name', { req: true, max: 80, label: 'Godown name' })); await unique(c.db, 'yj_godowns', 'name', name, old && old.id, 'Godown'); return { name, address: V.str(c.body, 'address', { max: 300 }) }; },
  canOff: async (c, g) => {
    const n = await cnt(c.db, `yj_rolls WHERE godown_id=? AND ${IN_GODOWN}`, g.id); if (n) throw err(409, n + ' roll(s) are lying in ' + g.name + '. Transfer them first.');
    if (await cnt(c.db, 'yj_godowns WHERE active=1 AND id<>?', g.id) === 0) throw err(409, 'At least one godown must stay active');
    // F15-004: a piece sits in the godown of its own rack (a partial move puts the TP on another godown's rack; the lot's godown stays)
    const gr = await cnt(c.db, "yj_grey_tps t JOIN yj_grey_lots l ON l.id=t.lot_id LEFT JOIN yj_racks rk ON rk.id=COALESCE(t.rack_id, l.rack_id) WHERE t.stage='grey' AND l.cancelled=0 AND COALESCE(rk.godown_id, l.godown_id)=?", g.id);
    if (gr) throw err(409, gr + ' grey piece(s) are lying in ' + g.name + '. Move them first.');
  } });
const rackRoutes = master({ path: 'racks', table: 'yj_racks', prefix: 'rk', label: 'Rack', screen: 'Other Masters', cols: ['name', 'godown_id'],
  listSql: `SELECT r.*, g.name AS godown_name, (SELECT COUNT(*) FROM yj_rolls x WHERE x.rack_id=r.id AND x.${IN_GODOWN}) AS rolls FROM yj_racks r LEFT JOIN yj_godowns g ON g.id=r.godown_id ORDER BY g.name, r.name`,
  read: async (c, old) => {
    const name = clean(V.str(c.body, 'name', { req: true, max: 40, label: 'Rack no' })), godown_id = V.id(c.body, 'godown_id', { req: true, label: 'Godown' });
    const gd = await mustGet(c.db, 'yj_godowns', godown_id, 'Godown');
    if (!gd.active && (!old || old.godown_id !== godown_id)) throw err(409, 'Godown ' + gd.name + ' is switched off. Switch it on before adding a rack.');
    const d = await first(c.db, 'SELECT id FROM yj_racks WHERE godown_id=? AND lower(name)=lower(?)', godown_id, name); if (d && d.id !== (old && old.id)) throw err(409, 'Rack "' + name + '" is already there in this godown');
    if (old && old.godown_id !== godown_id && await cnt(c.db, `yj_rolls WHERE rack_id=? AND ${IN_GODOWN}`, old.id)) throw err(409, 'Rolls are lying on this rack. It cannot move to another godown.');
    if (old && old.godown_id !== godown_id && await cnt(c.db, "yj_grey_tps t JOIN yj_grey_lots l ON l.id=t.lot_id WHERE t.stage='grey' AND l.cancelled=0 AND COALESCE(t.rack_id, l.rack_id)=?", old.id)) throw err(409, 'Grey pieces are lying on this rack. It cannot move to another godown.');
    return { name, godown_id };
  },
  canOff: async (c, r) => { const n = await cnt(c.db, `yj_rolls WHERE rack_id=? AND ${IN_GODOWN}`, r.id); if (n) throw err(409, n + ' roll(s) are lying on rack ' + r.name + '. Transfer them first.');
    const gr = await cnt(c.db, "yj_grey_tps t JOIN yj_grey_lots l ON l.id=t.lot_id WHERE t.stage='grey' AND l.cancelled=0 AND COALESCE(t.rack_id, l.rack_id)=?", r.id);
    if (gr) throw err(409, gr + ' grey piece(s) are lying on rack ' + r.name + '. Move them first.'); } });

/* ---------- bank accounts: each has its own ledger (group Bank Accounts, kind bank) ---------- */
const bankLedgerName = (name, ac) => name + (ac ? ' A/c ' + ac.slice(-4) : '');
async function bankIn(c, old) {
  const b = c.body, bank_name = clean(V.str(b, 'bank_name', { req: true, max: 80, label: 'Bank name' })), ac_no = V.str(b, 'ac_no', { max: 30, label: 'A/c no' }).replace(/\s/g, ''), ifsc = V.str(b, 'ifsc', { max: 11 }).toUpperCase();
  if (ac_no && !/^[0-9A-Za-z-]{4,30}$/.test(ac_no)) throw err(400, 'A/c no is not valid');
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw err(400, 'IFSC is not valid (11 characters, e.g. SAMP0000000)');
  if (ac_no) { const d = await first(c.db, 'SELECT id FROM yj_banks WHERE ac_no=?', ac_no); if (d && d.id !== (old && old.id)) throw err(409, 'A/c no ' + ac_no + ' is already there'); }
  return { bank_name, ac_no, ifsc, branch: V.str(b, 'branch', { max: 80 }), on_invoice: V.bool(b, 'on_invoice') ? 1 : 0 };
}
async function freeLedgerName(db, want, exceptId) { let name = want, i = 2; for (;;) { const r = await first(db, 'SELECT id FROM yj_ledgers WHERE lower(name)=lower(?)', name); if (!r || r.id === exceptId) return name; name = want + ' (' + i++ + ')'; } }
async function bankList(c) {
  const rows = await all(c.db, `SELECT b.*, l.name AS ledger_name, l.opening_dr, l.opening_cr,
    (SELECT COALESCE(SUM(dr),0) - COALESCE(SUM(cr),0) FROM yj_gl g WHERE g.ledger_id=b.ledger_id) AS moved FROM yj_banks b LEFT JOIN yj_ledgers l ON l.id=b.ledger_id ORDER BY b.bank_name`);
  return { rows: rows.map(r => { const o = { ...r, balance: (r.opening_dr || 0) - (r.opening_cr || 0) + r.moved }; delete o.moved; if (!canMoney(c.u)) { delete o.balance; delete o.opening_dr; delete o.opening_cr; } return o; }) };
}
async function bankAdd(c) {
  const row = await bankIn(c, null), id = newId('bk'), ledger_id = newId('led');
  const lname = await freeLedgerName(c.db, bankLedgerName(row.bank_name, row.ac_no));
  const op = openingIn(c.body);
  if (op.opening_dr || op.opening_cr) await checkOpeningLock(c);   // a new opening moves the balance of a locked period too
  await batch(c.db, [
    ins(c, 'yj_ledgers', { id: ledger_id, name: lname, group_id: 'G_BANK', kind: 'bank', opening_dr: op.opening_dr, opening_cr: op.opening_cr, system: 0, active: 1 }),
    row.on_invoice ? stmt(c.db, 'UPDATE yj_banks SET on_invoice=0 WHERE on_invoice=1') : null, // one bank is printed on the invoice
    ins(c, 'yj_banks', { id, ...row, ledger_id, active: 1 }),
    audit(c, { action: 'add', screen: 'Other Masters', tbl: 'yj_banks', row_id: id, doc_no: row.bank_name, new: { ...row, ledger: lname, ...op } })]);
  return { id, ledger_id };
}
async function bankEdit(c) {
  const old = await mustGet(c.db, 'yj_banks', c.p.id, 'Bank account'), row = await bankIn(c, old);
  if (row.on_invoice && !old.active) throw err(409, old.bank_name + ' is switched off. Switch it on before printing it on the invoice.');
  const led = old.ledger_id ? await first(c.db, 'SELECT * FROM yj_ledgers WHERE id=?', old.ledger_id) : null;
  const S = [], money = { opening_dr: c.body.opening_dr != null, opening_cr: c.body.opening_cr != null };
  const lockedOpening = async () => { const s = await c.settings(); if (s.lock_date && s.books_start && s.books_start <= s.lock_date) throw err(423, 'Period is locked up to ' + calc.dmy(s.lock_date) + '. The opening balance cannot be changed.'); };
  // every bank has its OWN ledger. The shared system ledger (L_BANK, "Bank Account") is never written by a bank.
  const shared = !!led && (led.system || led.id === LED.BANK);
  if (shared) {
    // a bank still on the shared ledger keeps it (its old postings stay there); its opening cannot be set through the bank
    if (money.opening_dr || money.opening_cr) { const op = openingIn(c.body); if (op.opening_dr !== led.opening_dr || op.opening_cr !== led.opening_cr) throw err(409, 'This bank uses the shared Bank Account ledger, so its opening cannot be changed here. Ask the owner.'); }
  } else if (led) {
    // a bank with its own ledger: the ledger name follows the bank
    const set = { name: await freeLedgerName(c.db, bankLedgerName(row.bank_name, row.ac_no), led.id) };
    if (money.opening_dr || money.opening_cr) { const op = openingIn(c.body);
      if (op.opening_dr !== led.opening_dr || op.opening_cr !== led.opening_cr) await lockedOpening(); // same rule as a ledger: the opening is locked with the period
      Object.assign(set, op); }
    S.push(upd(c, 'yj_ledgers', led.id, set));
  } else {
    // no ledger yet (or it is missing): create the bank's own ledger now
    const op = openingIn(c.body), ledger_id = newId('led');
    if (op.opening_dr || op.opening_cr) await lockedOpening();
    S.push(ins(c, 'yj_ledgers', { id: ledger_id, name: await freeLedgerName(c.db, bankLedgerName(row.bank_name, row.ac_no)), group_id: 'G_BANK', kind: 'bank', opening_dr: op.opening_dr, opening_cr: op.opening_cr, system: 0, active: old.active ? 1 : 0 }));
    row.ledger_id = ledger_id;
  }
  if (row.on_invoice) S.push(stmt(c.db, 'UPDATE yj_banks SET on_invoice=0 WHERE on_invoice=1 AND id<>?', old.id));
  S.push(upd(c, 'yj_banks', old.id, row), audit(c, { action: 'edit', screen: 'Other Masters', tbl: 'yj_banks', row_id: old.id, doc_no: row.bank_name, old: pick(old, ['bank_name', 'ac_no', 'ifsc', 'branch', 'on_invoice']), new: row }));
  await batch(c.db, S);
  return { id: old.id };
}
async function bankActive(c) {
  const old = await mustGet(c.db, 'yj_banks', c.p.id, 'Bank account'), on = activeIn(c);
  const led = old.ledger_id ? await first(c.db, 'SELECT id, system FROM yj_ledgers WHERE id=?', old.ledger_id) : null;
  await batch(c.db, [upd(c, 'yj_banks', old.id, on ? { active: 1 } : { active: 0, on_invoice: 0 }), led && !led.system ? upd(c, 'yj_ledgers', led.id, { active: on }) : null,
    audit(c, { action: 'edit', screen: 'Other Masters', tbl: 'yj_banks', row_id: old.id, doc_no: old.bank_name, old: { active: old.active }, new: { active: on }, note: on ? 'Activated' : 'Deactivated' })]);
  return { id: old.id, active: on };
}

/* ---------- terms & conditions: one text per document type ---------- */
async function termsList(c) { const rows = await all(c.db, 'SELECT * FROM yj_terms'); return { rows: TERM_DOCS.map(d => rows.find(r => r.doc_type === d) || { id: null, doc_type: d, body: '' }) }; }
async function termsPut(c) {
  const doc = c.p.doc; if (!TERM_DOCS.includes(doc)) throw err(404, 'No such document type');
  const body = String(c.body.body == null ? '' : c.body.body).replace(/\r/g, '').trim(); if (body.length > 4000) throw err(400, 'Terms are too long (4000 letters at most)');
  const old = await first(c.db, 'SELECT * FROM yj_terms WHERE doc_type=?', doc);
  await batch(c.db, [old ? upd(c, 'yj_terms', old.id, { body }) : ins(c, 'yj_terms', { id: 'TM_' + doc, doc_type: doc, body }),
    audit(c, { action: 'edit', screen: 'Other Masters', tbl: 'yj_terms', row_id: old ? old.id : 'TM_' + doc, doc_no: doc, old: old ? { body: old.body } : null, new: { body } })]);
  return { doc_type: doc };
}

/* ---------- ledger groups ---------- */
async function groupList(c) {
  return { rows: await all(c.db, `SELECT g.*, p.name AS parent_name, (SELECT COUNT(*) FROM yj_ledgers l WHERE l.group_id=g.id) AS ledgers, (SELECT COUNT(*) FROM yj_ledger_groups x WHERE x.parent_id=g.id) AS children
    FROM yj_ledger_groups g LEFT JOIN yj_ledger_groups p ON p.id=g.parent_id ORDER BY g.sort, g.name`) };
}
async function groupIn(c, old) {
  const b = c.body, name = clean(V.str(b, 'name', { req: true, max: 80, label: 'Group name' }));
  await unique(c.db, 'yj_ledger_groups', 'name', name, old && old.id, 'Group');
  const parent_id = V.id(b, 'parent_id', { req: true, label: 'Parent group' }), parent = await mustGet(c.db, 'yj_ledger_groups', parent_id, 'Parent group');
  if (old) { // a group cannot sit under itself or under one of its own children
    let p = parent; for (let i = 0; p && i < 20; i++) { if (p.id === old.id) throw err(400, 'A group cannot be placed under itself'); p = p.parent_id ? await first(c.db, 'SELECT * FROM yj_ledger_groups WHERE id=?', p.parent_id) : null; }
  }
  return { name, parent_id, nature: parent.nature };
}
async function groupAdd(c) {
  const row = await groupIn(c, null), id = newId('grp'), sort = (await first(c.db, 'SELECT COALESCE(MAX(sort),0) + 1 AS n FROM yj_ledger_groups')).n;
  await batch(c.db, [ins(c, 'yj_ledger_groups', { id, ...row, system: 0, sort }), audit(c, { action: 'add', screen: 'Ledger & Groups', tbl: 'yj_ledger_groups', row_id: id, doc_no: row.name, new: row })]);
  return { id };
}
// nature of every group below a moved group follows its new parent
async function below(db, id) { const out = []; let level = [id]; for (let i = 0; level.length && i < 20; i++) { const kids = []; for (const p of level) for (const r of await all(db, 'SELECT id FROM yj_ledger_groups WHERE parent_id=?', p)) kids.push(r.id); out.push(...kids); level = kids; } return out; }
async function groupEdit(c) {
  const old = await mustGet(c.db, 'yj_ledger_groups', c.p.id, 'Group');
  if (old.system) throw err(409, 'A system group cannot be changed');
  const row = await groupIn(c, old), kids = row.nature !== old.nature ? await below(c.db, old.id) : [];
  await batch(c.db, [upd(c, 'yj_ledger_groups', old.id, row), kids.map(k => upd(c, 'yj_ledger_groups', k, { nature: row.nature })),
    audit(c, { action: 'edit', screen: 'Ledger & Groups', tbl: 'yj_ledger_groups', row_id: old.id, doc_no: row.name, old: pick(old, ['name', 'parent_id', 'nature']), new: row })]);
  return { id: old.id };
}
async function groupDel(c) {
  const old = await mustGet(c.db, 'yj_ledger_groups', c.p.id, 'Group');
  if (old.system) throw err(409, 'A system group cannot be deleted');
  if (await cnt(c.db, 'yj_ledgers WHERE group_id=?', old.id)) throw err(409, 'This group has ledgers. Move them to another group first.');
  if (await cnt(c.db, 'yj_ledger_groups WHERE parent_id=?', old.id)) throw err(409, 'This group has groups under it. Move or delete them first.');
  // the conditions are in the statement too: a ledger saved at the same moment keeps the group
  const res = await batch(c.db, [stmt(c.db, 'DELETE FROM yj_ledger_groups WHERE id=? AND system=0 AND NOT EXISTS (SELECT 1 FROM yj_ledgers WHERE group_id=?) AND NOT EXISTS (SELECT 1 FROM yj_ledger_groups WHERE parent_id=?)', old.id, old.id, old.id),
    audit(c, { action: 'delete', screen: 'Ledger & Groups', tbl: 'yj_ledger_groups', row_id: old.id, doc_no: old.name, old: pick(old, ['name', 'parent_id', 'nature']) })]);
  if (!res[0].meta.changes) throw err(409, 'This group is in use and was not deleted');
  return { ok: true };
}

/* ---------- ledgers ---------- */
// Opening balance: one side only (Dr or Cr), whole paise.
// the opening of a ledger / bank is a figure of the first day of the books: it is locked with the period
async function checkOpeningLock(c) { const s = await c.settings(); if (s.lock_date && s.books_start && s.books_start <= s.lock_date) throw err(423, 'Period is locked up to ' + calc.dmy(s.lock_date) + '. The opening balance cannot be changed.'); }
function openingIn(b) {
  const opening_dr = V.int(b, 'opening_dr', { max: 1e13, label: 'Opening Dr' }), opening_cr = V.int(b, 'opening_cr', { max: 1e13, label: 'Opening Cr' });
  if (opening_dr && opening_cr) throw err(400, 'Opening balance is either Dr or Cr, not both');
  return { opening_dr, opening_cr };
}
async function ledgerList(c) {
  const rows = await all(c.db, `SELECT l.*, g.name AS group_name, g.nature, COALESCE(t.dr,0) AS dr, COALESCE(t.cr,0) AS cr, COALESCE(t.n,0) AS entries,
      (SELECT b.id FROM yj_banks b WHERE b.ledger_id=l.id LIMIT 1) AS bank_id
    FROM yj_ledgers l LEFT JOIN yj_ledger_groups g ON g.id=l.group_id
    LEFT JOIN (SELECT ledger_id, SUM(dr) AS dr, SUM(cr) AS cr, COUNT(*) AS n FROM yj_gl GROUP BY ledger_id) t ON t.ledger_id=l.id ORDER BY l.name`);
  const money = canMoney(c.u);
  return { rows: rows.map(r => { const o = { ...r, party_linked: r.kind === 'debtors' || r.kind === 'creditors' ? 1 : 0, balance: r.opening_dr - r.opening_cr + r.dr - r.cr }; delete o.dr; delete o.cr; if (!money) { delete o.balance; delete o.opening_dr; delete o.opening_cr; } return o; }) };
}
// total of all opening balances (ledgers + party opening bills are other screens' work): the screen shows the difference so the user sees Dr = Cr
async function ledgerIn(c, old) {
  const b = c.body, sys = old && old.system;
  const name = clean(V.str(b, 'name', { req: true, max: 100, label: 'Ledger name' }));
  await unique(c.db, 'yj_ledgers', 'name', name, old && old.id, 'Ledger');
  if (sys && name !== old.name) throw err(409, 'The name of a system ledger cannot be changed');
  const group_id = V.id(b, 'group_id', { req: true, label: 'Group' }), group = await mustGet(c.db, 'yj_ledger_groups', group_id, 'Group');
  if (!group.parent_id) throw err(400, 'Choose a group under ' + group.name + ', not ' + group.name + ' itself');
  if (sys && group_id !== old.group_id) throw err(409, 'The group of a system ledger cannot be changed');
  if (old && !sys && group_id !== old.group_id && await first(c.db, 'SELECT id FROM yj_banks WHERE ledger_id=?', old.id)) throw err(409, 'This is the ledger of a bank account: its group stays Bank Accounts');
  // cash / bank kind follows the group (so the ledger shows in receipt / payment pickers); a system ledger keeps its kind
  let kind = old ? old.kind : null;
  if (!sys) { kind = group_id === 'G_CASH' ? 'cash' : group_id === 'G_BANK' ? 'bank' : (old && (old.kind === 'cash' || old.kind === 'bank') ? null : kind); }
  const party = old && (old.kind === 'debtors' || old.kind === 'creditors');
  if (party && (b.opening_dr || b.opening_cr)) throw err(400, 'This ledger is the total of the parties. Give the opening balance party-wise (opening bills).');
  // a save that does not send the opening figures keeps the ones the ledger has (only a sent figure changes it)
  const op = old && b.opening_dr === undefined && b.opening_cr === undefined ? { opening_dr: old.opening_dr, opening_cr: old.opening_cr } : openingIn(b);
  // F09-005: an income or expense ledger takes no opening balance (the P&L and the balance sheet never count it); refused when one is set or moved into such a group
  if ((op.opening_dr || op.opening_cr) && (group.nature === 'income' || group.nature === 'expense') && (!old || group_id !== old.group_id || op.opening_dr !== old.opening_dr || op.opening_cr !== old.opening_cr))
    throw err(400, 'An ' + group.nature + ' ledger cannot have an opening balance: its figures come from the vouchers of the period. Clear the opening balance first.');
  return { name, group_id, kind, ...op, gst_on: V.bool(b, 'gst_on') ? 1 : 0, tds_on: V.bool(b, 'tds_on') ? 1 : 0 };
}
const L_COLS = ['name', 'group_id', 'opening_dr', 'opening_cr', 'gst_on', 'tds_on', 'kind'];
async function ledgerAdd(c) {
  const row = await ledgerIn(c, null), id = newId('led');
  if (row.opening_dr || row.opening_cr) await checkOpeningLock(c);
  await batch(c.db, [ins(c, 'yj_ledgers', { id, ...row, system: 0, active: 1 }), audit(c, { action: 'add', screen: 'Ledger & Groups', tbl: 'yj_ledgers', row_id: id, doc_no: row.name, new: row })]);
  return { id };
}
async function ledgerEdit(c) {
  const old = await mustGet(c.db, 'yj_ledgers', c.p.id, 'Ledger'), row = await ledgerIn(c, old);
  if ((row.opening_dr !== old.opening_dr || row.opening_cr !== old.opening_cr)) { // opening balance is a figure of the first day of the books: locked with the period
    const s = await c.settings(); if (s.lock_date && s.books_start && s.books_start <= s.lock_date) throw err(423, 'Period is locked up to ' + calc.dmy(s.lock_date) + '. The opening balance cannot be changed.');
  }
  await batch(c.db, [upd(c, 'yj_ledgers', old.id, row), audit(c, { action: 'edit', screen: 'Ledger & Groups', tbl: 'yj_ledgers', row_id: old.id, doc_no: row.name, old: pick(old, L_COLS), new: row })]);
  return { id: old.id };
}
async function ledgerUse(db, id) { return { entries: await cnt(db, 'yj_gl WHERE ledger_id=?', id), bank: await cnt(db, 'yj_banks WHERE ledger_id=?', id),
  vouchers: await cnt(db, 'yj_vouchers WHERE bank_ledger_id=? OR to_ledger_id=?', id, id) + await cnt(db, 'yj_voucher_lines WHERE ledger_id=?', id) }; }
async function ledgerActive(c) {
  const old = await mustGet(c.db, 'yj_ledgers', c.p.id, 'Ledger'), on = activeIn(c);
  if (old.system && !on) throw err(409, 'A system ledger cannot be switched off');
  if (await first(c.db, 'SELECT id FROM yj_banks WHERE ledger_id=?', old.id)) throw err(409, 'This is the ledger of a bank account. Switch the bank account on or off in Other Masters instead.');
  if (!on) { const bal = old.opening_dr - old.opening_cr + (await first(c.db, 'SELECT COALESCE(SUM(dr),0) - COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id=?', old.id)).b; if (bal) throw err(409, 'This ledger has a balance of ' + calc.fmtRs(Math.abs(bal)) + (bal > 0 ? ' Dr' : ' Cr') + '. Make it zero first.'); }
  await batch(c.db, [upd(c, 'yj_ledgers', old.id, { active: on }), audit(c, { action: 'edit', screen: 'Ledger & Groups', tbl: 'yj_ledgers', row_id: old.id, doc_no: old.name, old: { active: old.active }, new: { active: on }, note: on ? 'Activated' : 'Deactivated' })]);
  return { id: old.id, active: on };
}
async function ledgerDel(c) {
  const old = await mustGet(c.db, 'yj_ledgers', c.p.id, 'Ledger');
  if (old.system || Object.values(LED).includes(old.id)) throw err(409, 'A system ledger cannot be deleted');
  const u = await ledgerUse(c.db, old.id);
  if (u.bank) throw err(409, 'This is the ledger of a bank account. Switch the bank account off in Other Masters instead.');
  if (u.entries || u.vouchers) throw err(409, 'This ledger has entries and cannot be deleted. Switch it off instead.');
  const res = await batch(c.db, [stmt(c.db, 'DELETE FROM yj_ledgers WHERE id=? AND system=0 AND NOT EXISTS (SELECT 1 FROM yj_gl WHERE ledger_id=?)', old.id, old.id),
    audit(c, { action: 'delete', screen: 'Ledger & Groups', tbl: 'yj_ledgers', row_id: old.id, doc_no: old.name, old: pick(old, L_COLS) })]);
  if (!res[0].meta.changes) throw err(409, 'This ledger is in use and was not deleted');
  return { ok: true };
}

/* ---------- number series ---------- */
const fmtNo = (template, width, fy, n) => template.replace('{FY}', fy) + String(n).padStart(width, '0');
// which table and column carry the numbers of a series (to refuse a "next number" that was already used)
const SERIES_AT = { grey_lot: ['yj_grey_lots', 'lot_no'], mill_challan: ['yj_mill_challans', 'challan_no'], checking: ['yj_checkings', 'check_no'], job_challan: ['yj_job_challans', 'challan_no'],
  job_receipt: ['yj_job_receipts', 'receipt_no'], sample: ['yj_samples', 'sample_no'], stock_check: ['yj_stock_checks', 'check_no'], sales_order: ['yj_sales_orders', 'order_no'],
  sale_challan: ['yj_sale_challans', 'challan_no'], invoice: ['yj_invoices', 'invoice_no'], credit_note: ['yj_credit_notes', 'cn_no'], debit_note: ['yj_debit_notes', 'dn_no'],
  interest_note: ['yj_interest_notes', 'note_no'], receipt: ['yj_vouchers', 'voucher_no'], payment: ['yj_vouchers', 'voucher_no'], journal: ['yj_vouchers', 'voucher_no'],
  contra: ['yj_vouchers', 'voucher_no'], expense: ['yj_vouchers', 'voucher_no'], roll: ['yj_rolls', 'roll_no'] };
async function seriesRows(c, date) {
  const fy = calc.fyOf(date), defs = await all(c.db, 'SELECT * FROM yj_series_def'), cur = await all(c.db, 'SELECT * FROM yj_series');
  const keys = [...new Set([...Object.keys(SERIES), ...defs.map(d => d.key)])];
  return keys.map(key => {
    const d = defs.find(x => x.key === key) || { key, label: SERIES[key][0], template: SERIES[key][1], width: SERIES[key][2] };
    const yearly = d.template.includes('{FY}'), k = yearly ? fy : '', r = cur.find(x => x.key === key && x.fy === k), next = r ? r.next : 1;
    return { id: key, key, label: d.label || (SERIES[key] || [key])[0], template: d.template, width: d.width, yearly: yearly ? 1 : 0, fy: k, next, used: next - 1, next_no: fmtNo(d.template, d.width, fy, next),
      updated_at: d.updated_at || null };
  });
}
async function seriesList(c) { const date = V.date(c.q, 'date') || c.today; return { fy: calc.fyOf(date), date, rows: await seriesRows(c, date) }; }
/* PUT series/:key { template, width, next, date } (owner only).
   template: the text before the running number; '{FY}' = financial year 2627 (with it the count starts again at 1 every April).
   next: the running number the next document gets (for the year of `date`). It cannot go back to a number that is already on a document. */
async function seriesPut(c) {
  need(c, 'owner');
  const b = c.body, key = c.p.key, date = V.date(b, 'date') || c.today, fy = calc.fyOf(date);
  const rows = await seriesRows(c, date), old = rows.find(r => r.key === key); if (!old) throw err(404, 'No such number series');
  const template = b.template == null ? old.template : String(b.template).trim().toUpperCase();
  if (!template || template.length > 24 || !/^[A-Z0-9/{}-]+$/.test(template) || template.replace('{FY}', '').includes('{') || template.replace('{FY}', '').includes('}')) throw err(400, 'Prefix may have letters, digits, - and / only, and {FY} for the year (example: YJ-{FY}-)');
  const width = V.int(b, 'width', { min: 1, max: 8, def: old.width, label: 'Digits' });
  const yearly = template.includes('{FY}'), k = yearly ? fy : '';
  const curRow = await first(c.db, 'SELECT next FROM yj_series WHERE key=? AND fy=?', key, k), cur = curRow ? curRow.next : 1;
  const next = b.next == null || b.next === '' ? cur : V.int(b, 'next', { min: 1, max: 99999999, label: 'Next number' });
  if (String(next).length > width) throw err(400, 'Next number ' + next + ' does not fit in ' + width + ' digits');
  // YJ6-004: no two series may make the same numbers in this year, whatever table they write to (prefix resolved for the year:
  // one must be the start of the other and only digits may follow, e.g. YJ-2627- against YJ-{FY}- both make YJ-2627-0001)
  const inYear = t => t.replace('{FY}', fy), collide = (a, b) => { const [p, q] = a.length <= b.length ? [a, b] : [b, a]; return q.startsWith(p) && /^\d*$/.test(q.slice(p.length)); };
  for (const r of rows) if (r.key !== key && collide(inYear(template), inYear(r.template))) throw err(409, 'Prefix ' + template + ' would make the same numbers as ' + r.label + ' (' + r.template + ') in this year');
  // no two series may make the same numbers
  for (const r of rows) if (r.key !== key && (r.template.startsWith(template) || template.startsWith(r.template)) && !(SERIES_AT[r.key] && SERIES_AT[key] && SERIES_AT[r.key][0] !== SERIES_AT[key][0])) throw err(409, 'Prefix ' + template + ' clashes with the series of ' + r.label + ' (' + r.template + ')');
  for (const r of rows) if (r.key !== key && r.template === template) throw err(409, 'Prefix ' + template + ' is already used by ' + r.label);
  const at = SERIES_AT[key];
  if (at && (next !== cur || template !== old.template || width !== old.width)) { // the number the next document would get must be free
    const no = fmtNo(template, width, fy, next), hit = await first(c.db, `SELECT ${at[1]} AS no FROM ${at[0]} WHERE ${at[1]}=?`, no);
    if (hit) throw err(409, 'Number ' + no + ' is already on a document. Give a higher next number.');
    { // YJ6-002: every number from the new next up must be free under the (new) prefix, else the counter runs into a used number
      const prefix = template.replace('{FY}', fy), used = await all(c.db, `SELECT ${at[1]} AS no FROM ${at[0]} WHERE ${at[1]} LIKE ?`, prefix.replace(/[%_]/g, '') + '%');
      const taken = used.map(u => u.no.slice(prefix.length)).filter(s => /^\d+$/.test(s)).map(Number).filter(n => n >= next);
      if (taken.length) throw err(409, 'Numbers from ' + fmtNo(template, width, fy, Math.min(...taken)) + ' are already used. The next number cannot go below ' + (Math.max(...taken) + 1) + '.');
    }
  }
  await batch(c.db, [
    stmt(c.db, 'INSERT INTO yj_series_def (key, label, template, width, created_by, created_at, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET template=excluded.template, width=excluded.width, updated_by=excluded.updated_by, updated_at=excluded.updated_at',
      key, old.label, template, width, c.u.id, c.now, c.u.id, c.now),
    next !== cur || !curRow ? stmt(c.db, 'INSERT INTO yj_series (key, fy, next) VALUES (?,?,?) ON CONFLICT(key, fy) DO UPDATE SET next=excluded.next', key, k, next) : null,
    audit(c, { action: 'setting', screen: 'Other Masters', tbl: 'yj_series_def', row_id: key, doc_no: old.label, old: { template: old.template, width: old.width, next: old.next }, new: { template, width, next, fy: k } })]);
  return { key, next_no: await peekNo(c.db, key, date) };
}

// Each route: [METHOD, 'path/:param', handler, { roles: [...] }?]. A handler gets c (see CONTRACT.md) and returns a plain object.
export const routes = [
  ['GET', 'qualities/units', unitsGet],
  ['PUT', 'qualities/units', unitsPut, { roles: ['owner'] }],
  ...qualityRoutes, ...colourRoutes, ...designRoutes, ...processRoutes,
  ['GET', 'hsn', hsnList],
  ['POST', 'hsn', hsnAdd, { roles: WRITE }],
  ['PUT', 'hsn/:hsn', hsnEdit, { roles: WRITE }],
  ['DELETE', 'hsn/:hsn', hsnDel, { roles: WRITE }],
  ...godownRoutes, ...rackRoutes,
  ['GET', 'banks', bankList],
  ['POST', 'banks', bankAdd, { roles: WRITE }],
  ['PUT', 'banks/:id', bankEdit, { roles: WRITE }],
  ['POST', 'banks/:id/active', bankActive, { roles: WRITE }],
  ['GET', 'terms', termsList],
  ['PUT', 'terms/:doc', termsPut, { roles: WRITE }],
  ['GET', 'ledger-groups', groupList],
  ['POST', 'ledger-groups', groupAdd, { roles: WRITE }],
  ['PUT', 'ledger-groups/:id', groupEdit, { roles: WRITE }],
  ['DELETE', 'ledger-groups/:id', groupDel, { roles: WRITE }],
  ['GET', 'ledgers', ledgerList],
  ['POST', 'ledgers', ledgerAdd, { roles: WRITE }],
  ['PUT', 'ledgers/:id', ledgerEdit, { roles: WRITE }],
  ['POST', 'ledgers/:id/active', ledgerActive, { roles: WRITE }],
  ['DELETE', 'ledgers/:id', ledgerDel, { roles: WRITE }],
  ['GET', 'series', seriesList],
  ['PUT', 'series/:key', seriesPut, { roles: ['owner'] }]
];
