/* YJ server area: reports
   Screens: Reports (reports).
   API path prefixes owned by this file (under /api/yj/): reports
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   Every report is a short DEFINITION in the list below: its group, its columns, a rows() query over the module tables, and
   optional cards / last-year compare. The runner does the rest: period, compare with the same period last year, party / quality /
   broker / mill filters, totals and the response shape. Amounts are integer paise, metres are integer x100, percents are basis points. */
import { err, all, first, allIn, getSettings, outstanding, millSummary, jobSummary, millCost, stockByStage, tdsFor, need, canMoney, calc, interestNoteTax } from '../core.js';

const FIN = ['owner', 'accountant'];
const FILTER_KEYS = ['party_id', 'quality_id', 'broker_id', 'mill_id'];
const ITC_INTEREST_BP = 1800;   // interest on ITC reversed after 180 days: 18% a year (statutory), not the GST-on-interest setting
const yb = d => { const s0 = (Number(d.slice(0, 4)) - 1) + d.slice(4); return calc.isDate(s0) ? s0 : s0.slice(0, 8) + '28'; }; // same date one year back (29 Feb -> 28 Feb)
const days = (a, b) => calc.daysBetween(a, b);
const sum = (rows, f) => rows.reduce((s, r) => s + (Number(typeof f === 'function' ? f(r) : r[f]) || 0), 0);
const ph = list => list.map(() => '?').join(',') || 'NULL';
const groupBy = (rows, keyOf, init, add) => { const m = new Map(); for (const r of rows) { const k = keyOf(r); let g = m.get(k); if (!g) { g = init(r, k); m.set(k, g); } add(g, r); } return [...m.values()]; };
const bucket = d => (d <= 30 ? 'b0' : d <= 60 ? 'b1' : d <= 90 ? 'b2' : 'b3');

// ---------- shared reads ----------
async function lookups(db) {
  // the six name lists are asked for together (one trip; was six, one after the other, before every report)
  const [p, q, cl, l, r, pr] = await Promise.all([all(db, 'SELECT id, name, gstin, pan, state_code, msme, udyam_no, msme_agreement FROM yj_parties'), all(db, 'SELECT id, name FROM yj_qualities'), all(db, 'SELECT id, name FROM yj_colours'),
    all(db, 'SELECT l.id, l.name, l.kind, l.opening_dr, l.opening_cr, g.name AS grp, g.nature AS nature FROM yj_ledgers l LEFT JOIN yj_ledger_groups g ON g.id=l.group_id'), all(db, 'SELECT id, name FROM yj_racks'), all(db, "SELECT id, name FROM yj_processes")]);
  const P = new Map(p.map(x => [x.id, x])), Q = new Map(q.map(x => [x.id, x.name])), C = new Map(cl.map(x => [x.id, x.name])), L = new Map(l.map(x => [x.id, x])), R = new Map(r.map(x => [x.id, x.name])), P2 = new Map(pr.map(x => [x.id, x.name]));
  return { P, Q, C, L, R, PR: P2, pn: id => (id && P.get(id) ? P.get(id).name : ''), qn: id => Q.get(id) || '', cn: id => C.get(id) || '' };
}
// stock balance of one item type in one stage, as of a date: Map item_id -> mtr x100 (only > 0)
async function balOf(db, itemType, stage, asOn) {
  const rows = await all(db, `SELECT item_id AS id, SUM(m) AS bal FROM (SELECT item_id, mtr AS m FROM yj_stock_moves WHERE item_type=? AND to_stage=? AND date<=?
      UNION ALL SELECT item_id, -mtr AS m FROM yj_stock_moves WHERE item_type=? AND from_stage=? AND date<=?) GROUP BY item_id`, itemType, stage, asOn, itemType, stage, asOn);
  return new Map(rows.filter(r => r.bal > 0).map(r => [r.id, r.bal]));
}
// per-quality movement of rolls into / out of a stage in a date range (from null = no lower bound)
async function qtyBy(db, stage, dir, from, to) {
  const col = dir === 'in' ? 'to_stage' : 'from_stage';
  const rows = await all(db, `SELECT quality_id AS q, SUM(mtr) AS m FROM yj_stock_moves WHERE item_type='roll' AND ${col}=? AND date<=?${from ? ' AND date>=?' : ''} GROUP BY quality_id`, stage, to, ...(from ? [from] : []));
  return new Map(rows.map(r => [r.q || '', r.m]));
}
async function finishRolls(x) {
  const bal = await balOf(x.db, 'roll', 'finish', x.asOn);
  if (!bal.size) return [];
  const rolls = await allIn(x.db, 'SELECT id, roll_no, quality_id, colour_id, grade, cost_rate, finish_date, status FROM yj_rolls WHERE id IN (??)', [...bal.keys()]);
  return rolls.map(r => ({ ...r, mtr: bal.get(r.id), value: calc.amt(bal.get(r.id), r.cost_rate), age: days(r.finish_date || x.asOn, x.asOn) }));
}
async function greyTps(x) {
  const bal = await balOf(x.db, 'tp', 'grey', x.asOn);
  if (!bal.size) return [];
  const tps = await all(x.db, `SELECT t.id, t.tp_no, t.rack_id, l.id AS lot_id, l.lot_no, l.date, l.weaver_id, l.quality_id, l.rate FROM yj_grey_tps t JOIN yj_grey_lots l ON l.id=t.lot_id WHERE l.cancelled=0 AND t.id IN (SELECT value FROM json_each(?))`, JSON.stringify([...bal.keys()]));
  return tps.map(t => ({ ...t, mtr: bal.get(t.id), value: calc.amt(bal.get(t.id), t.rate) }));
}
const cgstOf = b => (b.cgst || 0) + (b.sgst || 0) + (b.igst || 0);
const inPeriod = (x, col) => `${col} BETWEEN '${x.from}' AND '${x.to}'`;   // dates are checked YYYY-MM-DD before use

// ---------- the report definitions ----------
const DEFS = [];
function D(id, group, name, o) { DEFS.push({ id, group, name, filters: [], cols: [], totals: [], ...o }); }

// ===== Stock =====
D('grey-tp', 'Stock', 'Grey stock TP-wise', { asOn: true, filters: ['party_id', 'quality_id'], totals: ['mtr', 'value'],
  cols: [{ k: 'lot_no', l: 'Lot No', t: 't', link: true }, { k: 'tp_no', l: 'TP No', t: 'i' }, { k: 'party', l: 'Weaver', t: 't' }, { k: 'quality', l: 'Quality', t: 't' },
    { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'rate', l: 'Rate', t: 'rs' }, { k: 'value', l: 'Value Rs', t: 'rs' }, { k: 'rack', l: 'Rack', t: 't' }, { k: 'date', l: 'Inward Date', t: 'd' }, { k: 'age', l: 'Age days', t: 'i' }],
  rows: async x => (await greyTps(x)).map(t => ({ lot_no: t.lot_no, tp_no: t.tp_no, party: x.L.pn(t.weaver_id), party_id: t.weaver_id, quality: x.L.qn(t.quality_id), quality_id: t.quality_id,
    mtr: t.mtr, rate: t.rate, value: t.value, rack: x.L.R.get(t.rack_id) || '', date: t.date, age: days(t.date, x.asOn), _doc: { type: 'grey_lot', id: t.lot_id } })),
  cards: rows => [{ l: 'Grey Stock Mtr', v: sum(rows, 'mtr'), t: 'm', s: 'mill not sent', c: 'c-blu' }, { l: 'Total TP', v: rows.length, t: 'i', s: new Set(rows.map(r => r.lot_no)).size + ' lots', c: 'c-ind' }, { l: 'Stock Value', v: sum(rows, 'value'), t: 'rs', s: 'mtr x lot rate', c: 'c-org' }] });

const millOpen = async x => (await millSummary(x.db, { open: true })).map(c => ({ ...c, val: c.sent_mtr ? calc.mulDiv(c.grey_value, c.balance_mtr, c.sent_mtr) : 0 }));
D('stock-mill', 'Stock', 'Stock at mill (challan-wise, days)', { filters: ['mill_id', 'quality_id'], totals: ['tp', 'sent', 'recv', 'bal', 'val'],
  cols: [{ k: 'challan_no', l: 'Challan No', t: 't', link: true }, { k: 'date', l: 'Date', t: 'd' }, { k: 'mill', l: 'Mill', t: 't' }, { k: 'process', l: 'Process', t: 't' }, { k: 'tp', l: 'TP', t: 'i' },
    { k: 'sent', l: 'Sent Mtr', t: 'm' }, { k: 'recv', l: 'Received Mtr', t: 'm' }, { k: 'bal', l: 'Balance at Mill', t: 'm' }, { k: 'days', l: 'Days', t: 'i' }, { k: 'expected_date', l: 'Expected Return', t: 'd' },
    { k: 'late', l: 'Days over', t: 'i' }, { k: 'val', l: 'Grey Value Rs', t: 'rs' }],
  rows: async x => (await millOpen(x)).map(c => ({ challan_no: c.challan_no, date: c.date, mill: c.mill_name, mill_id: c.mill_id, quality_id: c.quality_id, process: c.process_name || '', tp: c.item_count,
    sent: c.sent_mtr, recv: c.received_mtr, bal: c.balance_mtr, days: days(c.date, x.asOn), expected_date: c.expected_date, late: c.expected_date && c.expected_date < x.asOn ? days(c.expected_date, x.asOn) : 0, val: c.val, _doc: { type: 'mill_challan', id: c.id } })),
  cards: rows => [{ l: 'Balance at Mill', v: sum(rows, 'bal'), t: 'm', s: rows.length + ' challans open', c: 'c-amb' }, { l: 'Grey Value at Mill', v: sum(rows, 'val'), t: 'rs', s: 'balance x grey value', c: 'c-blu' },
    { l: 'Oldest Challan', v: Math.max(0, ...rows.map(r => r.days)), t: 'i', s: 'days', c: 'c-org' }, { l: 'Expected Date Passed', v: rows.filter(r => r.late > 0).length, t: 'i', s: 'past expected return date', c: 'c-red' }] });

D('stock-jobber', 'Stock', 'Stock at jobber', { filters: ['party_id'], totals: ['sent', 'recv', 'bal', 'val'],
  cols: [{ k: 'challan_no', l: 'Job Challan No', t: 't', link: true }, { k: 'date', l: 'Date', t: 'd' }, { k: 'jobber', l: 'Jobber', t: 't' }, { k: 'process', l: 'Process', t: 't' },
    { k: 'sent', l: 'Sent Mtr', t: 'm' }, { k: 'recv', l: 'Received Mtr', t: 'm' }, { k: 'bal', l: 'Balance at Jobber', t: 'm' }, { k: 'days', l: 'Days', t: 'i' }, { k: 'val', l: 'Value Rs', t: 'rs' }],
  rows: async x => (await jobSummary(x.db, { open: true })).map(j => ({ challan_no: j.challan_no, date: j.date, jobber: j.jobber_name, party_id: j.jobber_id, process: j.process_name || '',
    sent: j.sent_mtr, recv: j.received_mtr, bal: j.balance_mtr, days: days(j.date, x.asOn), val: j.sent_mtr ? calc.mulDiv(j.sent_value, j.balance_mtr, j.sent_mtr) : 0, _doc: { type: 'job_challan', id: j.id } })),
  cards: rows => [{ l: 'Balance at Jobber', v: sum(rows, 'bal'), t: 'm', s: rows.length + ' job challans open', c: 'c-org' }, { l: 'Value at Jobber', v: sum(rows, 'val'), t: 'rs', s: 'balance x cost', c: 'c-blu' }] });

const finGroup = (rows, keys) => groupBy(rows, r => keys.map(k => r[k]).join('|'), r => ({ quality_id: r.quality_id, colour_id: r.colour_id, grade: r.grade, rolls: 0, mtr: 0, free: 0, booked: 0, value: 0, b0: 0, b1: 0, b2: 0, b3: 0 }),
  (g, r) => { g.rolls++; g.mtr += r.mtr; g.value += r.value; if (r.status === 'free') g.free += r.mtr; if (r.status === 'booked') g.booked += r.mtr; g[bucket(r.age)] += r.mtr; });
const finCols = [{ k: 'quality', l: 'Quality', t: 't' }, { k: 'colour', l: 'Colour', t: 't' }, { k: 'grade', l: 'Grade', t: 'chip' }];
const finRowsOut = (x, list) => list.map(g => ({ ...g, quality: x.L.qn(g.quality_id), colour: x.L.cn(g.colour_id), grade_c: g.grade === 'Fresh' ? 'rt-grn' : 'rt-amb' }));
D('finish-qcg', 'Stock', 'Finish stock by quality/colour/grade', { asOn: true, filters: ['quality_id'], totals: ['rolls', 'mtr', 'free', 'booked', 'value'],
  cols: [...finCols, { k: 'rolls', l: 'Rolls', t: 'i' }, { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'free', l: 'Free Mtr', t: 'm' }, { k: 'booked', l: 'Booked Mtr', t: 'm' }, { k: 'value', l: 'Value Rs', t: 'rs' }],
  rows: async x => finRowsOut(x, finGroup(await finishRolls(x), ['quality_id', 'colour_id', 'grade'])),
  cards: rows => [{ l: 'Finish Stock Mtr', v: sum(rows, 'mtr'), t: 'm', s: sum(rows, 'rolls') + ' rolls', c: 'c-grn' }, { l: 'Free Mtr', v: sum(rows, 'free'), t: 'm', s: 'sellable now', c: 'c-blu' }, { l: 'Stock Value', v: sum(rows, 'value'), t: 'rs', s: 'mtr x cost per mtr', c: 'c-org' }] });

D('stock-ageing', 'Stock', 'Ageing 0-30 / 31-60 / 61-90 / 90+', { asOn: true, filters: ['quality_id'], totals: ['mtr', 'b0', 'b1', 'b2', 'b3', 'value'],
  cols: [...finCols, { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'b0', l: '0-30', t: 'm' }, { k: 'b1', l: '31-60', t: 'm' }, { k: 'b2', l: '61-90', t: 'm' }, { k: 'b3', l: '90+', t: 'm', red: true }, { k: 'value', l: 'Value Rs', t: 'rs' }],
  rows: async x => finRowsOut(x, finGroup(await finishRolls(x), ['quality_id', 'colour_id', 'grade'])),
  cards: rows => [{ l: 'Finish Stock Mtr', v: sum(rows, 'mtr'), t: 'm', s: 'age from finish date', c: 'c-grn' }, { l: '0-60 days', v: sum(rows, r => r.b0 + r.b1), t: 'm', s: 'fresh stock', c: 'c-blu' }, { l: '61-90 days', v: sum(rows, 'b2'), t: 'm', s: 'push to sell', c: 'c-amb' }, { l: '90+ days', v: sum(rows, 'b3'), t: 'm', s: 'old stock', c: 'c-red' }] });

D('rotation', 'Stock', 'Stock rotation', { filters: ['quality_id'], totals: ['opening', 'inward', 'out', 'sold', 'closing'],
  cols: [{ k: 'quality', l: 'Quality', t: 't' }, { k: 'opening', l: 'Opening Mtr', t: 'm' }, { k: 'inward', l: 'Inward Mtr', t: 'm' }, { k: 'out', l: 'Out Mtr', t: 'm' }, { k: 'sold', l: 'Sold Mtr', t: 'm' },
    { k: 'closing', l: 'Closing Mtr', t: 'm' }, { k: 'rot', l: 'Rotation (times)', t: 'x' }, { k: 'dos', l: 'Days of stock', t: 'i' }],
  rows: async x => {
    const ob = await qtyBy(x.db, 'finish', 'in', null, addOne(x.from)), oo = await qtyBy(x.db, 'finish', 'out', null, addOne(x.from));
    const pin = await qtyBy(x.db, 'finish', 'in', x.from, x.to), pout = await qtyBy(x.db, 'finish', 'out', x.from, x.to);
    const soldOut = await all(x.db, "SELECT quality_id AS q, SUM(mtr) AS m FROM yj_stock_moves WHERE item_type='roll' AND from_stage='finish' AND to_stage='sold' AND date>=? AND date<=? GROUP BY quality_id", x.from, x.to);
    const so = new Map(soldOut.map(r => [r.q || '', r.m]));
    const keys = new Set([...ob.keys(), ...oo.keys(), ...pin.keys(), ...pout.keys()]);
    return [...keys].map(q => {
      const opening = (ob.get(q) || 0) - (oo.get(q) || 0), inward = pin.get(q) || 0, out = pout.get(q) || 0, closing = opening + inward - out, s2 = so.get(q) || 0, avg = (opening + closing) / 2;
      return { quality: x.L.qn(q), quality_id: q || null, opening, inward, out, sold: s2, closing, rot: avg > 0 ? Math.round((s2 * 100) / avg) : 0, dos: s2 > 0 && avg > 0 ? Math.round(days(x.from, x.to) * avg / s2) : 0 };
    }).filter(r => r.opening || r.inward || r.out || r.closing);
  },
  cards: rows => [{ l: 'Sold Mtr', v: sum(rows, 'sold'), t: 'm', s: 'in the period', c: 'c-grn' }, { l: 'Average Stock Mtr', v: Math.round(sum(rows, r => (r.opening + r.closing) / 2)), t: 'm', s: 'opening and closing', c: 'c-blu' }, { l: 'Rotation (times)', v: rows.length ? Math.round(sum(rows, 'rot') / rows.length) : 0, t: 'x', s: 'average by quality', c: 'c-ind' }] });
function addOne(d) { return calc.addDays(d, -1); }

D('valuation', 'Stock', 'Valuation', { asOn: true, roles: FIN, money: true, totals: ['mtr', 'value'],
  cols: [{ k: 'stage', l: 'Stock Stage', t: 't' }, { k: 'basis', l: 'Valued at', t: 't' }, { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'rate', l: 'Avg Rate', t: 'rs' }, { k: 'value', l: 'Value Rs', t: 'rs' }],
  rows: async x => {
    const tps = await greyTps(x), mills = await millOpen(x), fin = await finishRolls(x), jobs = await jobSummary(x.db, { open: true });
    const st = [
      { stage: 'Grey stock (godown)', basis: 'balance mtr x lot rate', mtr: sum(tps, 'mtr'), value: sum(tps, 'value') },
      { stage: 'Stock at mill', basis: 'balance mtr x grey value', mtr: sum(mills, 'balance_mtr'), value: sum(mills, 'val') },
      { stage: 'Finish stock (godown)', basis: 'mtr x finish cost per mtr', mtr: sum(fin.filter(r => r.status !== 'at_job'), 'mtr'), value: sum(fin.filter(r => r.status !== 'at_job'), 'value') },
      { stage: 'Finish stock at jobber', basis: 'balance x job cost', mtr: sum(jobs, 'balance_mtr'), value: sum(jobs, j => (j.sent_mtr ? calc.mulDiv(j.sent_value, j.balance_mtr, j.sent_mtr) : 0)) }];
    return st.map(r => ({ ...r, rate: r.mtr ? Math.round((r.value * 100) / r.mtr) : 0 }));
  },
  cards: rows => [{ l: 'Total Stock Value', v: sum(rows, 'value'), t: 'rs', s: 'all stages', c: 'c-ind' }, { l: 'Grey + At Mill', v: rows[0].value + rows[1].value, t: 'rs', s: 'grey and mill', c: 'c-blu' }, { l: 'Finish Stock', v: rows[2].value + rows[3].value, t: 'rs', s: 'godown and jobber', c: 'c-grn' }] });

D('lot-cost', 'Stock', 'Lot cost sheet', { roles: FIN, money: true, filters: ['mill_id', 'quality_id'], totals: ['grey', 'charges', 'dn', 'cost'],
  cols: [{ k: 'challan_no', l: 'Mill Challan', t: 't', link: true }, { k: 'mill', l: 'Mill', t: 't' }, { k: 'quality', l: 'Quality', t: 't' }, { k: 'good', l: 'Good Mtr', t: 'm' }, { k: 'grey', l: 'Grey Value Rs', t: 'rs' },
    { k: 'charges', l: 'Mill Charges Rs', t: 'rs' }, { k: 'dn', l: 'Less Debit Notes Rs', t: 'rs' }, { k: 'cost', l: 'Total Cost Rs', t: 'rs' }, { k: 'cpm', l: 'Cost per Mtr Rs', t: 'rs' }],
  rows: async x => {
    const cs = await millSummary(x.db, { from: x.from, to: x.to });
    const out = [];
    for (const c of cs) {
      const mc = await millCost(x.db, c.id);
      const cost = mc.greyValue + mc.charges - mc.debitNotes;
      out.push({ challan_no: c.challan_no, mill: c.mill_name, mill_id: c.mill_id, quality: c.quality_id ? x.L.qn(c.quality_id) : '', quality_id: c.quality_id, good: mc.goodMtr, grey: mc.greyValue, charges: mc.charges, dn: mc.debitNotes, cost, cpm: mc.rate, _doc: { type: 'mill_challan', id: c.id } });
    }
    return out;
  },
  cards: rows => { const cost = sum(rows, 'cost'), good = sum(rows, 'good'); return [{ l: 'Total Cost', v: cost, t: 'rs', s: rows.length + ' mill challans', c: 'c-ind' }, { l: 'Good Finished Mtr', v: good, t: 'm', s: 'received from mill', c: 'c-grn' }, { l: 'Finish Cost per Mtr', v: good ? Math.round((cost * 100) / good) : 0, t: 'rs', s: 'total cost / good mtr', c: 'c-org' }]; },
  note: 'Cost per mtr = (grey value + mill charges + job charges + freight - recoverable debit notes) / good finished metres.' });

D('phys-book', 'Stock', 'Physical vs book', { asOn: true, filters: ['quality_id'], totals: ['book', 'physical', 'diff'],
  cols: [{ k: 'check_no', l: 'Stock Check', t: 't' }, { k: 'item_no', l: 'Roll No', t: 't' }, { k: 'quality', l: 'Quality', t: 't' }, { k: 'book', l: 'Book Mtr', t: 'm' }, { k: 'physical', l: 'Physical Mtr', t: 'm' }, { k: 'diff', l: 'Difference Mtr', t: 'm' }, { k: 'date', l: 'Date', t: 'd' }],
  rows: async x => (await all(x.db, `SELECT k.check_no, k.date, i.item_no, i.quality_id, i.book_mtr, i.found_mtr FROM yj_stock_check_items i JOIN yj_stock_checks k ON k.id=i.check_id WHERE ${inPeriod(x, 'k.date')} ORDER BY k.date DESC`))
    .map(r => ({ check_no: r.check_no, item_no: r.item_no, quality: x.L.qn(r.quality_id), quality_id: r.quality_id, book: r.book_mtr, physical: r.found_mtr || 0, diff: (r.found_mtr || 0) - (r.book_mtr || 0), date: r.date })),
  cards: rows => [{ l: 'Book Mtr', v: sum(rows, 'book'), t: 'm', s: rows.length + ' items', c: 'c-blu' }, { l: 'Physical Mtr', v: sum(rows, 'physical'), t: 'm', s: 'as counted', c: 'c-grn' }, { l: 'Difference Mtr', v: sum(rows, 'diff'), t: 'm', s: 'physical minus book', c: 'c-red' }] });

// ===== Purchase =====
D('pur-reg', 'Purchase', 'Purchase register', { filters: ['party_id'], totals: ['mtr', 'taxable', 'gst', 'total'],
  cols: [{ k: 'bill_no', l: 'Bill No', t: 't' }, { k: 'bill_date', l: 'Bill Date', t: 'd' }, { k: 'party', l: 'Weaver', t: 't' }, { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'rate', l: 'Rate', t: 'rs' }, { k: 'taxable', l: 'Taxable Rs', t: 'rs' }, { k: 'gst', l: 'GST Rs', t: 'rs' }, { k: 'total', l: 'Bill Amount Rs', t: 'rs' }],
  rows: async x => (await all(x.db, `SELECT * FROM yj_purchase_bills WHERE type='grey' AND cancelled=0 AND ${inPeriod(x, 'bill_date')} ORDER BY bill_date DESC`))
    .map(b => ({ bill_no: b.bill_no, bill_date: b.bill_date, party: x.L.pn(b.party_id), party_id: b.party_id, mtr: b.mtr, rate: b.rate, taxable: b.taxable, gst: cgstOf(b), total: b.total, _doc: { type: 'weaver_bill', id: b.id } })),
  cards: rows => [{ l: 'Purchase Mtr', v: sum(rows, 'mtr'), t: 'm', s: rows.length + ' bills', c: 'c-blu' }, { l: 'Taxable', v: sum(rows, 'taxable'), t: 'rs', s: 'grey purchase', c: 'c-ind' }, { l: 'Input GST', v: sum(rows, 'gst'), t: 'rs', s: 'HSN 5208', c: 'c-amb' }, { l: 'Bill Amount', v: sum(rows, 'total'), t: 'rs', s: 'taxable + GST', c: 'c-grn' }] });

D('pend-weaver', 'Purchase', 'Pending weaver bills', { asOn: true, filters: ['party_id', 'quality_id'], totals: ['tp', 'mtr', 'est'],
  cols: [{ k: 'lot_no', l: 'Lot No', t: 't', link: true }, { k: 'date', l: 'Inward Date', t: 'd' }, { k: 'party', l: 'Weaver', t: 't' }, { k: 'quality', l: 'Quality', t: 't' }, { k: 'tp', l: 'Total TP', t: 'i' }, { k: 'mtr', l: 'Total Mtr', t: 'm' }, { k: 'rate', l: 'Rate', t: 'rs' }, { k: 'est', l: 'Est. Taxable Rs', t: 'rs' }, { k: 'days', l: 'Days waiting', t: 'i' }],
  rows: async x => (await all(x.db, "SELECT * FROM yj_grey_lots WHERE cancelled=0 AND bill_status='pending' AND date<=? ORDER BY date", x.asOn))
    .map(l => ({ lot_no: l.lot_no, date: l.date, party: x.L.pn(l.weaver_id), party_id: l.weaver_id, quality: x.L.qn(l.quality_id), quality_id: l.quality_id, tp: l.tp_count, mtr: l.total_mtr, rate: l.rate, est: calc.amt(l.total_mtr, l.rate), days: days(l.date, x.asOn), _doc: { type: 'grey_lot', id: l.id } })),
  cards: rows => [{ l: 'Pending Lots', v: rows.length, t: 'i', s: 'same list as the Dashboard card', c: 'c-amb' }, { l: 'Pending Mtr', v: sum(rows, 'mtr'), t: 'm', s: sum(rows, 'tp') + ' TP', c: 'c-blu' }, { l: 'Estimated Bill Value', v: sum(rows, 'est'), t: 'rs', s: 'before GST', c: 'c-org' }] });

D('weaver-pur', 'Purchase', 'Weaver-wise purchase', { filters: ['party_id'], totals: ['bills', 'mtr', 'taxable'],
  cmp: { key: 'party_id', val: 'taxable', t: 'rs', l: 'Purchase Rs last year', bad: false },
  cols: [{ k: 'party', l: 'Weaver', t: 't' }, { k: 'bills', l: 'Bills', t: 'i' }, { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'rate', l: 'Avg Rate', t: 'rs' }, { k: 'taxable', l: 'Purchase Rs', t: 'rs' }],
  rows: async x => {
    const bs = await all(x.db, `SELECT party_id, mtr, taxable FROM yj_purchase_bills WHERE type='grey' AND cancelled=0 AND ${inPeriod(x, 'bill_date')}`);
    return groupBy(bs, b => b.party_id, b => ({ party_id: b.party_id, party: x.L.pn(b.party_id), bills: 0, mtr: 0, taxable: 0 }), (g, b) => { g.bills++; g.mtr += b.mtr; g.taxable += b.taxable; })
      .map(g => ({ ...g, rate: g.mtr ? Math.round((g.taxable * 100) / g.mtr) : 0 }));
  },
  cards: rows => [{ l: 'Purchase Value', v: sum(rows, 'taxable'), t: 'rs', s: 'grey bills in the period', c: 'c-ind' }, { l: 'Purchase Mtr', v: sum(rows, 'mtr'), t: 'm', s: sum(rows, 'bills') + ' bills', c: 'c-blu' }, { l: 'Weavers', v: rows.length, t: 'i', s: 'with purchase in the period', c: 'c-grn' }] });

D('rate-hist', 'Purchase', 'Rate history', { filters: ['party_id', 'quality_id'], totals: [],
  cols: [{ k: 'date', l: 'Date', t: 'd' }, { k: 'party', l: 'Weaver', t: 't' }, { k: 'quality', l: 'Quality', t: 't' }, { k: 'lot_no', l: 'Lot No', t: 't', link: true }, { k: 'rate', l: 'Rate / Mtr', t: 'rs' }, { k: 'change', l: 'Change Rs', t: 'rs' }, { k: 'broker', l: 'Broker', t: 't' }],
  rows: async x => {
    const all2 = await all(x.db, 'SELECT id, lot_no, date, weaver_id, quality_id, rate, broker_id FROM yj_grey_lots WHERE cancelled=0 ORDER BY date, lot_no');
    const last = new Map(), out = [];
    for (const l of all2) {
      const k = l.weaver_id + '|' + l.quality_id, prev = last.has(k) ? last.get(k) : null; last.set(k, l.rate);
      if (l.date < x.from || l.date > x.to) continue;
      out.push({ date: l.date, party: x.L.pn(l.weaver_id), party_id: l.weaver_id, quality: x.L.qn(l.quality_id), quality_id: l.quality_id, lot_no: l.lot_no, rate: l.rate, change: prev == null ? 0 : l.rate - prev, broker: x.L.pn(l.broker_id) || 'Direct', _doc: { type: 'grey_lot', id: l.id } });
    }
    return out.reverse();
  },
  cards: rows => [{ l: 'Lots', v: rows.length, t: 'i', s: 'in the period', c: 'c-blu' }, { l: 'Latest Rate', v: rows.length ? rows[0].rate : 0, t: 'rs', s: 'latest lot in the period', c: 'c-ind' }, { l: 'Highest Rate', v: Math.max(0, ...rows.map(r => r.rate)), t: 'rs', s: 'in the period', c: 'c-org' }] });

// ===== Mill / Job =====
D('out-in', 'Mill / Job', 'Outward-inward register', { filters: ['mill_id', 'quality_id'], totals: ['outM', 'inM'],
  cols: [{ k: 'date', l: 'Date', t: 'd' }, { k: 'type', l: 'Type', t: 'chip' }, { k: 'doc', l: 'Document No', t: 't' }, { k: 'challan_no', l: 'Against Challan', t: 't', link: true }, { k: 'mill', l: 'Mill', t: 't' }, { k: 'process', l: 'Process', t: 't' }, { k: 'outM', l: 'Outward Mtr', t: 'm' }, { k: 'inM', l: 'Inward Mtr', t: 'm' }],
  rows: async x => {
    const cs = await millSummary(x.db, { from: x.from, to: x.to });
    const out = cs.map(c => ({ date: c.date, type: 'Outward', type_c: 'st-org', doc: c.challan_no, challan_no: c.challan_no, mill: c.mill_name, mill_id: c.mill_id, quality_id: c.quality_id, process: c.process_name || '', outM: c.sent_mtr, inM: 0, _doc: { type: 'mill_challan', id: c.id } }));
    const rc = await all(x.db, `SELECT r.id, r.rfd_lot_no, r.date, r.received_mtr, r.suffix, c.challan_no, c.mill_id, c.quality_id, c.process_id FROM yj_rfd_receipts r JOIN yj_mill_challans c ON c.id=r.challan_id WHERE r.cancelled=0 AND ${inPeriod(x, 'r.date')}`);
    for (const r of rc) out.push({ date: r.date, type: 'Inward', type_c: 'rt-grn', doc: r.rfd_lot_no, challan_no: r.challan_no, mill: x.L.pn(r.mill_id), mill_id: r.mill_id, quality_id: r.quality_id, process: x.L.PR.get(r.process_id) || '', outM: 0, inM: r.received_mtr, _doc: { type: 'rfd_receipt', id: r.id } });
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  },
  cards: rows => [{ l: 'Outward Mtr', v: sum(rows, 'outM'), t: 'm', s: rows.filter(r => r.type === 'Outward').length + ' challans', c: 'c-org' }, { l: 'Inward Mtr', v: sum(rows, 'inM'), t: 'm', s: rows.filter(r => r.type === 'Inward').length + ' mill receives', c: 'c-grn' }, { l: 'Outward minus Inward', v: sum(rows, r => r.outM - r.inM), t: 'm', s: 'at mill and short on closed challans', c: 'c-blu' }] });

// shortage rows, grouped by mill or by quality, from closed mill challans in the period
async function shortRows(x, keyOf, keyName) {
  const cs = (await millSummary(x.db, { status: 'closed', from: x.from, to: x.to }));
  return groupBy(cs, keyOf, c => ({ [keyName]: keyOf(c), mill: c.mill_name, mill_id: c.mill_id, quality_id: c.quality_id, nos: 0, sent: 0, recv: 0, short: 0, allowed: 0, excess: 0, dn: 0 }),
    (g, c) => { g.nos++; g.sent += c.sent_mtr; g.recv += c.received_mtr; g.short += c.short_mtr || 0; g.allowed += c.allowed_mtr || 0; g.excess += c.excess_mtr || 0; g.dn += c.dn_amount || 0; })
    .map(g => ({ ...g, quality: x.L.qn(g.quality_id), pct: g.sent ? Math.round((g.short * 10000) / g.sent) : 0, allowed_bp: g.sent ? Math.round((g.allowed * 10000) / g.sent) : 0, res: g.sent && (g.short * 10000) / g.sent > (g.allowed * 10000) / g.sent ? 'Above allowed' : 'Within allowed', res_c: g.sent && (g.short * 10000) / g.sent > (g.allowed * 10000) / g.sent ? 'rt-red' : 'rt-grn' }));
}
const shortCols = first => [first, { k: 'nos', l: 'Closed Challans', t: 'i' }, { k: 'sent', l: 'Sent Mtr', t: 'm' }, { k: 'recv', l: 'Received Mtr', t: 'm' }, { k: 'short', l: 'Shortage Mtr', t: 'm' }, { k: 'pct', l: 'Shortage %', t: 'p', chipBy: 'res' },
  { k: 'allowed_bp', l: 'Allowed %', t: 'p' }, { k: 'excess', l: 'Excess Mtr', t: 'm' }, { k: 'dn', l: 'Suggested Debit Note Rs', t: 'rs' }, { k: 'res', l: 'Result', t: 'chip' }];
const shortCards = rows => [{ l: 'Sent Mtr (closed challans)', v: sum(rows, 'sent'), t: 'm', s: sum(rows, 'nos') + ' challans closed', c: 'c-blu' }, { l: 'Shortage Mtr', v: sum(rows, 'short'), t: 'm', s: 'sent minus received', c: 'c-amb' },
  { l: 'Overall Shortage %', v: sum(rows, 'sent') ? Math.round((sum(rows, 'short') * 10000) / sum(rows, 'sent')) : 0, t: 'p', s: 'shortage / sent', c: 'c-org' }, { l: 'Suggested Debit Note', v: sum(rows, 'dn'), t: 'rs', s: rows.filter(r => r.res !== 'Within allowed').length + ' above allowed', c: 'c-red' }];
D('short-mill', 'Mill / Job', 'Shortage report mill-wise', { filters: ['mill_id', 'quality_id'], totals: ['nos', 'sent', 'recv', 'short', 'excess', 'dn'],
  cmp: { key: 'mill_id', val: 'short', t: 'm', l: 'Shortage Mtr last year', bad: true },
  cols: shortCols({ k: 'mill', l: 'Mill', t: 't' }), rows: x => shortRows(x, c => c.mill_id, 'mill_id'), cards: shortCards,
  note: 'Shortage % = (grey mtr sent - finish mtr received) / grey mtr sent x 100, counted only on closed challans. Excess above the allowed % x grey cost is the suggested debit note.' });
D('short-qual', 'Mill / Job', 'Shortage report quality-wise', { filters: ['quality_id'], totals: ['nos', 'sent', 'recv', 'short'],
  cols: shortCols({ k: 'quality', l: 'Quality', t: 't' }).filter(c => c.k !== 'dn' && c.k !== 'excess'), rows: x => shortRows(x, c => c.quality_id || '', 'quality_id'), cards: rows => shortCards(rows).slice(0, 3),
  note: 'Allowed % is the weighted allowed % of the challans in each quality.' });
D('pend-mill', 'Mill / Job', 'Pending at mill', { asOn: true, filters: ['mill_id'], totals: ['n', 'sent', 'recv', 'bal', 'val'],
  cmp: { key: 'mill_id', val: 'bal', t: 'm', l: 'Pending Mtr last year', bad: true },
  cols: [{ k: 'mill', l: 'Mill', t: 't' }, { k: 'n', l: 'Open Challans', t: 'i' }, { k: 'sent', l: 'Sent Mtr', t: 'm' }, { k: 'recv', l: 'Received Mtr', t: 'm' }, { k: 'bal', l: 'Pending Mtr', t: 'm' }, { k: 'old', l: 'Oldest days', t: 'i' }, { k: 'val', l: 'Grey Value Rs', t: 'rs' }],
  rows: async x => groupBy(await millOpen(x), c => c.mill_id, c => ({ mill: c.mill_name, mill_id: c.mill_id, n: 0, sent: 0, recv: 0, bal: 0, old: 0, val: 0 }),
    (g, c) => { g.n++; g.sent += c.sent_mtr; g.recv += c.received_mtr; g.bal += c.balance_mtr; g.old = Math.max(g.old, days(c.date, x.asOn)); g.val += c.val; }),
  cards: rows => [{ l: 'Pending Mtr', v: sum(rows, 'bal'), t: 'm', s: sum(rows, 'n') + ' challans open', c: 'c-amb' }, { l: 'Mills with Stock', v: rows.filter(r => r.bal > 0).length, t: 'i', s: 'balance above zero', c: 'c-blu' }, { l: 'Grey Value', v: sum(rows, 'val'), t: 'rs', s: 'pending mtr x grey value', c: 'c-org' }] });

D('proc-reg', 'Mill / Job', 'Process charge register', { roles: FIN, money: true, filters: ['party_id'], totals: ['mtr', 'taxable', 'gst', 'tds', 'net'],
  cols: [{ k: 'bill_no', l: 'Bill No', t: 't' }, { k: 'bill_date', l: 'Date', t: 'd' }, { k: 'party', l: 'Mill / Jobber', t: 't' }, { k: 'type', l: 'Type', t: 't' }, { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'rate', l: 'Rate', t: 'rs' }, { k: 'taxable', l: 'Taxable Rs', t: 'rs' }, { k: 'gst', l: 'GST Rs', t: 'rs' }, { k: 'tds', l: 'TDS Rs', t: 'rs' }, { k: 'net', l: 'Net Rs', t: 'rs' }],
  rows: async x => (await all(x.db, `SELECT * FROM yj_purchase_bills WHERE type IN ('mill','jobber') AND cancelled=0 AND ${inPeriod(x, 'bill_date')} ORDER BY bill_date DESC`))
    .map(b => ({ bill_no: b.bill_no, bill_date: b.bill_date, party: x.L.pn(b.party_id), party_id: b.party_id, type: b.type === 'mill' ? 'Mill' : 'Jobber', mtr: b.mtr, rate: b.rate, taxable: b.taxable, gst: cgstOf(b), tds: b.tds || 0, net: b.net_payable, _doc: { type: b.type === 'mill' ? 'mill_bill' : 'jobber_bill', id: b.id } })),
  cards: rows => [{ l: 'Process Mtr', v: sum(rows, 'mtr'), t: 'm', s: rows.length + ' bills', c: 'c-blu' }, { l: 'Process Charges', v: sum(rows, 'taxable'), t: 'rs', s: 'before GST', c: 'c-ind' }, { l: 'TDS', v: sum(rows, 'tds'), t: 'rs', s: 'deducted', c: 'c-amb' }] });

D('itc04', 'Mill / Job', 'ITC-04', { filters: ['party_id'], totals: ['sent', 'recv', 'bal'],
  cols: [{ k: 'quarter', l: 'Quarter', t: 't' }, { k: 'gstin', l: 'Job Worker GSTIN', t: 't' }, { k: 'challan_no', l: 'Challan No', t: 't', link: true }, { k: 'date', l: 'Challan Date', t: 'd' }, { k: 'process', l: 'Description', t: 't' }, { k: 'sent', l: 'Qty Sent Mtr', t: 'm' }, { k: 'recv', l: 'Qty Received Mtr', t: 'm' }, { k: 'bal', l: 'Pending Mtr', t: 'm' }, { k: 'age', l: 'Days out', t: 'i' }, { k: 'o300', l: '300+ days', t: 'chip' }],
  rows: async x => (await jobSummary(x.db, { from: x.from, to: x.to })).map(j => { const age = days(j.date, x.asOn); return { quarter: 'Q' + calc.quarterOf(j.date).slice(1) + ' ' + calc.fyOf(j.date), gstin: (x.L.P.get(j.jobber_id) || {}).gstin || '', party_id: j.jobber_id, challan_no: j.challan_no, date: j.date, process: j.process_name || '', sent: j.sent_mtr, recv: j.received_mtr, bal: j.balance_mtr, age, o300: age >= 300 && j.balance_mtr > 0 ? 'Yes' : '', o300_c: 'rt-red', _doc: { type: 'job_challan', id: j.id } }; }),
  cards: rows => [{ l: 'Sent to Job Worker', v: sum(rows, 'sent'), t: 'm', s: rows.length + ' challans', c: 'c-blu' }, { l: 'Received Back', v: sum(rows, 'recv'), t: 'm', s: 'received', c: 'c-grn' }, { l: 'Out 300+ days', v: rows.filter(r => r.o300).length, t: 'i', s: 'return within one year', c: 'c-red' }] });

// ===== Sales =====
D('sales-reg', 'Sales', 'Sales register', { filters: ['party_id', 'broker_id'], totals: ['mtr', 'taxable', 'gst', 'total'],
  cols: [{ k: 'invoice_no', l: 'Invoice No', t: 't', link: true }, { k: 'date', l: 'Date', t: 'd' }, { k: 'customer', l: 'Customer', t: 't' }, { k: 'broker', l: 'Broker', t: 't' }, { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'taxable', l: 'Taxable Rs', t: 'rs' }, { k: 'gst', l: 'GST Rs', t: 'rs' }, { k: 'total', l: 'Invoice Rs', t: 'rs' }, { k: 'irn', l: 'IRN', t: 'chip' }],
  rows: async x => (await all(x.db, `SELECT * FROM yj_invoices WHERE status<>'cancelled' AND ${inPeriod(x, 'date')} ORDER BY date DESC, invoice_no DESC`))
    .map(i => ({ invoice_no: i.invoice_no, date: i.date, customer: x.L.pn(i.customer_id), party_id: i.customer_id, broker: x.L.pn(i.broker_id) || 'Direct', broker_id: i.broker_id || null, mtr: i.mtr, taxable: i.taxable, gst: cgstOf(i), total: i.total, irn: i.irn ? 'Done' : 'Pending', irn_c: i.irn ? 'rt-grn' : 'rt-amb', _doc: { type: 'invoice', id: i.id } })),
  cards: rows => [{ l: 'Sales Mtr', v: sum(rows, 'mtr'), t: 'm', s: rows.length + ' invoices', c: 'c-blu' }, { l: 'Taxable', v: sum(rows, 'taxable'), t: 'rs', s: 'before GST', c: 'c-ind' }, { l: 'Output GST', v: sum(rows, 'gst'), t: 'rs', s: 'CGST + SGST + IGST', c: 'c-amb' }, { l: 'Invoice Value', v: sum(rows, 'total'), t: 'rs', s: 'taxable + GST', c: 'c-grn' }] });

D('unbilled', 'Sales', 'Unbilled challans', { filters: ['party_id'], totals: ['rolls', 'mtr', 'amount'],
  cols: [{ k: 'challan_no', l: 'Challan No', t: 't', link: true }, { k: 'date', l: 'Date', t: 'd' }, { k: 'customer', l: 'Customer', t: 't' }, { k: 'rolls', l: 'Rolls', t: 'i' }, { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'amount', l: 'Value Rs', t: 'rs' }, { k: 'age', l: 'Days', t: 'i' }],
  rows: async x => (await all(x.db, "SELECT * FROM yj_sale_challans WHERE cancelled=0 AND invoice_id IS NULL AND status='unbilled' AND date<=? ORDER BY date", x.asOn))
    .map(c => ({ challan_no: c.challan_no, date: c.date, customer: x.L.pn(c.customer_id), party_id: c.customer_id, rolls: c.roll_count, mtr: c.mtr, amount: c.amount, age: days(c.date, x.asOn), _doc: { type: 'sale_challan', id: c.id } })),
  cards: rows => [{ l: 'Unbilled Challans', v: rows.length, t: 'i', s: 'no invoice yet', c: 'c-amb' }, { l: 'Unbilled Mtr', v: sum(rows, 'mtr'), t: 'm', s: 'on challans', c: 'c-blu' }, { l: 'Unbilled Value', v: sum(rows, 'amount'), t: 'rs', s: 'challan value', c: 'c-org' }] });

D('pend-orders', 'Sales', 'Pending orders', { asOn: true, filters: ['party_id'], totals: ['qty', 'done', 'pend', 'amount'],
  cols: [{ k: 'order_no', l: 'Order No', t: 't' }, { k: 'date', l: 'Date', t: 'd' }, { k: 'customer', l: 'Customer', t: 't' }, { k: 'qty', l: 'Order Mtr', t: 'm' }, { k: 'done', l: 'Delivered Mtr', t: 'm' }, { k: 'pend', l: 'Pending Mtr', t: 'm' }, { k: 'amount', l: 'Order Value Rs', t: 'rs' }, { k: 'delivery_date', l: 'Delivery Date', t: 'd' }, { k: 'late', l: 'Days late', t: 'i' }],
  rows: async x => (await all(x.db, "SELECT * FROM yj_sales_orders WHERE status IN ('open','part') AND date<=? ORDER BY date", x.asOn))
    .map(o => ({ order_no: o.order_no, date: o.date, customer: x.L.pn(o.customer_id), party_id: o.customer_id, qty: o.qty_mtr, done: o.delivered_mtr, pend: o.qty_mtr - o.delivered_mtr, amount: o.amount, delivery_date: o.delivery_date, late: o.delivery_date && o.delivery_date < x.asOn ? days(o.delivery_date, x.asOn) : 0, _doc: { type: 'sales_order', id: o.id } })),
  cards: rows => [{ l: 'Open Orders', v: rows.length, t: 'i', s: 'open or part delivered', c: 'c-ind' }, { l: 'Pending Mtr', v: sum(rows, 'pend'), t: 'm', s: 'order minus delivered', c: 'c-amb' }, { l: 'Pending Value', v: sum(rows, r => (r.qty ? calc.mulDiv(r.amount, r.pend, r.qty) : 0)), t: 'rs', s: 'pro rata of order value', c: 'c-org' }] });

// sales grouped by customer / quality / broker, from invoice lines
// customer and broker figures come from the invoice headers; quality figures from the invoice lines
async function salesBy(x, col, nameOf, idKey) {
  const byLines = col === 'quality_id';
  const rows = byLines
    ? await all(x.db, `SELECT l.quality_id, l.mtr, l.amount, l.cgst, l.sgst, l.igst, i.id AS inv, i.customer_id, i.broker_id FROM yj_invoice_lines l JOIN yj_invoices i ON i.id=l.invoice_id WHERE i.status<>'cancelled' AND ${inPeriod(x, 'i.date')}`)
    : (await all(x.db, `SELECT i.id AS inv, i.customer_id, i.broker_id, i.mtr, i.taxable AS amount, i.cgst, i.sgst, i.igst FROM yj_invoices i WHERE i.status<>'cancelled' AND ${inPeriod(x, 'i.date')}`));
  const tot = sum(rows, 'amount');
  return groupBy(rows, r => r[col] || '', r => ({ [idKey]: r[col] || null, name: nameOf(r[col]), invs: new Set(), mtr: 0, taxable: 0, gst: 0 }),
    (g, r) => { g.invs.add(r.inv); g.mtr += r.mtr; g.taxable += r.amount; g.gst += cgstOf(r); })
    .map(g => ({ name: g.name, [idKey]: g[idKey], invoices: g.invs.size, mtr: g.mtr, taxable: g.taxable, gst: g.gst, total: g.taxable + g.gst, share: tot ? Math.round((g.taxable * 10000) / tot) : 0 }))
    .sort((a, b) => b.taxable - a.taxable);
}
const salesCols = (first, idKey, key) => [{ k: 'name', l: first, t: 't' }, { k: 'invoices', l: 'Invoices', t: 'i' }, { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'taxable', l: 'Taxable Rs', t: 'rs' }, { k: 'gst', l: 'GST Rs', t: 'rs' }, { k: 'total', l: 'Invoice Rs', t: 'rs' }, { k: 'share', l: 'Share %', t: 'p' }];
D('customer-sales', 'Sales', 'Customer-wise sales', { filters: ['party_id'], totals: ['invoices', 'mtr', 'taxable', 'gst', 'total', 'share'], cmp: { key: 'party_id', val: 'taxable', t: 'rs', l: 'Sales Rs last year', bad: false },
  cols: salesCols('Customer', 'party_id'), rows: x => salesBy(x, 'customer_id', id => x.L.pn(id), 'party_id'), cards: rows => [{ l: 'Sales Value', v: sum(rows, 'taxable'), t: 'rs', s: 'taxable', c: 'c-ind' }, { l: 'Sales Mtr', v: sum(rows, 'mtr'), t: 'm', s: 'in the period', c: 'c-blu' }, { l: 'Customers', v: rows.length, t: 'i', s: 'with sales', c: 'c-grn' }] });
D('quality-sales', 'Sales', 'Quality-wise sales', { filters: ['quality_id'], totals: ['invoices', 'mtr', 'taxable', 'gst', 'total', 'share'],
  cols: salesCols('Quality', 'quality_id'), rows: x => salesBy(x, 'quality_id', id => x.L.qn(id), 'quality_id'), cards: rows => [{ l: 'Sales Value', v: sum(rows, 'taxable'), t: 'rs', s: 'taxable', c: 'c-ind' }, { l: 'Sales Mtr', v: sum(rows, 'mtr'), t: 'm', s: 'in the period', c: 'c-blu' }, { l: 'Qualities', v: rows.length, t: 'i', s: 'sold', c: 'c-grn' }] });
D('broker-sales', 'Sales', 'Broker-wise sales', { filters: ['broker_id'], totals: ['invoices', 'mtr', 'taxable', 'gst', 'total', 'share'],
  cols: salesCols('Broker', 'broker_id'), rows: x => salesBy(x, 'broker_id', id => x.L.pn(id) || 'Direct (no broker)', 'broker_id'), cards: rows => [{ l: 'Sales Value', v: sum(rows, 'taxable'), t: 'rs', s: 'taxable', c: 'c-ind' }, { l: 'Through Brokers', v: sum(rows.filter(r => r.broker_id), 'taxable'), t: 'rs', s: 'brokers', c: 'c-blu' }, { l: 'Brokers', v: rows.filter(r => r.broker_id).length, t: 'i', s: 'with sales', c: 'c-grn' }] });

D('profit-inv', 'Sales', 'Profit per invoice', { roles: FIN, money: true, filters: ['party_id'], totals: ['mtr', 'sale', 'cost', 'profit'],
  cols: [{ k: 'invoice_no', l: 'Invoice No', t: 't', link: true }, { k: 'date', l: 'Date', t: 'd' }, { k: 'customer', l: 'Customer', t: 't' }, { k: 'mtr', l: 'Mtr', t: 'm' }, { k: 'sale', l: 'Sale Rs', t: 'rs' }, { k: 'cost', l: 'Cost Rs', t: 'rs' }, { k: 'profit', l: 'Profit Rs', t: 'rs' }, { k: 'pct', l: 'Profit %', t: 'p' }],
  rows: async x => (await all(x.db, `SELECT * FROM yj_invoices WHERE status<>'cancelled' AND ${inPeriod(x, 'date')} ORDER BY date DESC`))
    .map(i => ({ invoice_no: i.invoice_no, date: i.date, customer: x.L.pn(i.customer_id), party_id: i.customer_id, mtr: i.mtr, sale: i.taxable, cost: i.cost_total, profit: i.taxable - i.cost_total, pct: i.taxable ? Math.round(((i.taxable - i.cost_total) * 10000) / i.taxable) : 0, _doc: { type: 'invoice', id: i.id } })),
  cards: rows => { const s = sum(rows, 'sale'), p = sum(rows, 'profit'); return [{ l: 'Sale Value', v: s, t: 'rs', s: 'taxable', c: 'c-ind' }, { l: 'Cost', v: sum(rows, 'cost'), t: 'rs', s: 'finish cost of rolls sold', c: 'c-org' }, { l: 'Profit', v: p, t: 'rs', s: 'sale minus cost', c: 'c-grn' }, { l: 'Profit %', v: s ? Math.round((p * 10000) / s) : 0, t: 'p', s: 'of sale value', c: 'c-blu' }]; } });

D('profit-lot', 'Sales', 'Profit per lot', { roles: FIN, money: true, totals: ['mtr', 'sale', 'cost', 'profit'],
  cols: [{ k: 'lot', l: 'RFD Lot', t: 't' }, { k: 'quality', l: 'Quality', t: 't' }, { k: 'mtr', l: 'Sold Mtr', t: 'm' }, { k: 'cpm', l: 'Cost per Mtr', t: 'rs' }, { k: 'sale', l: 'Sale Rs', t: 'rs' }, { k: 'cost', l: 'Cost Rs', t: 'rs' }, { k: 'profit', l: 'Profit Rs', t: 'rs' }, { k: 'pct', l: 'Profit %', t: 'p' }],
  rows: async x => {
    const rows = await all(x.db, `SELECT r.rfd_lot_no AS lot, r.quality_id, i.mtr, i.rate, i.cost_rate FROM yj_sale_challan_items i JOIN yj_sale_challans c ON c.id=i.challan_id JOIN yj_rolls r ON r.id=i.roll_id WHERE c.cancelled=0 AND c.invoice_id IS NOT NULL AND ${inPeriod(x, 'c.date')}`);
    return groupBy(rows, r => (r.lot || '') + '|' + (r.quality_id || ''), r => ({ lot: r.lot || '', quality: x.L.qn(r.quality_id), mtr: 0, sale: 0, cost: 0 }),
      (g, r) => { g.mtr += r.mtr; g.sale += calc.amt(r.mtr, r.rate); g.cost += calc.amt(r.mtr, r.cost_rate); })
      .map(g => ({ ...g, cpm: g.mtr ? Math.round((g.cost * 100) / g.mtr) : 0, profit: g.sale - g.cost, pct: g.sale ? Math.round(((g.sale - g.cost) * 10000) / g.sale) : 0 }));
  },
  cards: rows => { const s = sum(rows, 'sale'), p = sum(rows, 'profit'); return [{ l: 'Sale Value', v: s, t: 'rs', s: 'of sold lots', c: 'c-ind' }, { l: 'Cost', v: sum(rows, 'cost'), t: 'rs', s: 'roll cost', c: 'c-org' }, { l: 'Profit', v: p, t: 'rs', s: 'sale minus cost', c: 'c-grn' }, { l: 'Profit %', v: s ? Math.round((p * 10000) / s) : 0, t: 'p', s: 'of sale value', c: 'c-blu' }]; } });

// ===== Outstanding =====
const ageCols = [{ k: 'b0', l: '0-30', t: 'rs' }, { k: 'b1', l: '31-60', t: 'rs' }, { k: 'b2', l: '61-90', t: 'rs' }, { k: 'b3', l: '90+', t: 'rs', red: true }];
// an interest debit note is a receivable but never an overdue bill (same rule as the Outstanding list)
const billRows = async (x, side, extra) => (await outstanding(x.db, { side, asOn: x.asOn, ...extra })).filter(b => !(extra && extra.overdueOnly && b.doc_type === 'interest_note')).map(b => ({ ...b, balance: b.pending, age: days(b.doc_date, x.asOn), over_days: b.doc_type === 'interest_note' ? 0 : b.over_days }));   // a note: no days over (YJE-03)
const withBuckets = rows => rows.map(r => ({ ...r, b0: r.age <= 30 ? r.balance : 0, b1: r.age > 30 && r.age <= 60 ? r.balance : 0, b2: r.age > 60 && r.age <= 90 ? r.balance : 0, b3: r.age > 90 ? r.balance : 0 }));
const recvCards = rows => { const od = rows.filter(r => r.over_days > 0); return [{ l: 'Total Receivable', v: sum(rows, 'balance'), t: 'rs', s: rows.length + ' bills', c: 'c-ind' }, { l: 'Overdue beyond धारा', v: sum(od, 'balance'), t: 'rs', s: od.length + ' bills past due date', c: 'c-red' }, { l: 'Not Due Yet', v: sum(rows.filter(r => !(r.over_days > 0)), 'balance'), t: 'rs', s: 'inside credit days', c: 'c-grn' }, { l: '90+ days', v: sum(rows, 'b3'), t: 'rs', s: 'age from invoice date', c: 'c-org' }]; };
D('recv-bill', 'Outstanding', 'Receivable bill-wise with ageing', { asOn: true, filters: ['party_id', 'broker_id'], totals: ['balance', 'b0', 'b1', 'b2', 'b3'],
  cmp: { key: 'party_id', val: 'balance', t: 'rs', l: 'Party o/s last year', bad: true },
  cols: [{ k: 'invoice_no', l: 'Invoice No', t: 't', link: true }, { k: 'doc_date', l: 'Date', t: 'd' }, { k: 'customer', l: 'Customer', t: 't' }, { k: 'broker', l: 'Broker', t: 't' }, { k: 'balance', l: 'Balance Rs', t: 'rs' }, { k: 'due_date', l: 'Due Date', t: 'd' }, { k: 'over_days', l: 'Days over धारा', t: 'i' }, ...ageCols],
  rows: async x => withBuckets(await billRows(x, 'R')).map(b => ({ invoice_no: b.doc_no, doc_date: b.doc_date, customer: b.party_name, party_id: b.party_id, broker: b.broker_name || 'Direct', broker_id: b.broker_id || null, balance: b.balance, due_date: b.due_date, over_days: b.over_days, b0: b.b0, b1: b.b1, b2: b.b2, b3: b.b3, age: b.age, _doc: { type: b.doc_type, id: b.doc_id } })),
  cards: recvCards,
  note: 'Due date = invoice date + धारा days of the party. Balance is the bill minus receipts and adjustments bill-to-bill.' });

D('pay-bill', 'Outstanding', 'Payable bill-wise', { asOn: true, roles: FIN, money: true, filters: ['party_id'], totals: ['amount', 'paid', 'pending'],
  cols: [{ k: 'doc_no', l: 'Bill No', t: 't', link: true }, { k: 'doc_date', l: 'Bill Date', t: 'd' }, { k: 'party', l: 'Party', t: 't' }, { k: 'kind', l: 'Type', t: 't' }, { k: 'amount', l: 'Bill Rs', t: 'rs' }, { k: 'paid', l: 'Paid Rs', t: 'rs' }, { k: 'pending', l: 'Balance Rs', t: 'rs' }, { k: 'due_date', l: 'Due Date', t: 'd' }, { k: 'over_days', l: 'Days over धारा', t: 'i' }, { k: 'msme', l: 'MSME', t: 'chip' }],
  rows: async x => (await billRows(x, 'P')).map(b => ({ doc_no: b.doc_no, doc_date: b.doc_date, party: b.party_name, party_id: b.party_id, kind: b.doc_type.replace(/_/g, ' '), amount: b.amount, paid: b.paid, pending: b.pending, due_date: b.due_date, over_days: b.over_days, msme: b.msme ? 'MSME' : '', msme_c: 'rt-amb', _doc: { type: b.doc_type, id: b.doc_id } })),
  cards: (rows, x) => [{ l: 'Total Payable', v: sum(rows, 'pending'), t: 'rs', s: rows.length + ' bills', c: 'c-red' }, { l: 'Overdue', v: sum(rows.filter(r => r.over_days > 0), 'pending'), t: 'rs', s: 'past due date', c: 'c-amb' }, { l: 'Due in 7 days', v: sum(rows.filter(r => r.over_days <= 0 && r.due_date <= calc.addDays(x.asOn, 7)), 'pending'), t: 'rs', s: 'next week', c: 'c-blu' }] });   // from the report's as-on date (YJE-02)

D('os-ageing', 'Outstanding', 'Ageing', { asOn: true, filters: ['party_id'], totals: ['n', 'balance', 'b0', 'b1', 'b2', 'b3'],
  cmp: { key: 'party_id', val: 'balance', t: 'rs', l: 'Balance Rs last year', bad: true },
  cols: [{ k: 'party', l: 'Customer', t: 't' }, { k: 'n', l: 'Bills', t: 'i' }, { k: 'balance', l: 'Balance Rs', t: 'rs' }, ...ageCols],
  rows: async x => groupBy(withBuckets(await billRows(x, 'R')), b => b.party_id, b => ({ party: b.party_name, party_id: b.party_id, n: 0, balance: 0, b0: 0, b1: 0, b2: 0, b3: 0 }),
    (g, b) => { g.n++; g.balance += b.balance; g.b0 += b.b0; g.b1 += b.b1; g.b2 += b.b2; g.b3 += b.b3; }),
  cards: rows => [{ l: 'Total Receivable', v: sum(rows, 'balance'), t: 'rs', s: rows.length + ' parties', c: 'c-ind' }, { l: '0-60 days', v: sum(rows, r => r.b0 + r.b1), t: 'rs', s: 'age from invoice date', c: 'c-grn' }, { l: '61-90 days', v: sum(rows, 'b2'), t: 'rs', s: 'follow up', c: 'c-amb' }, { l: '90+ days', v: sum(rows, 'b3'), t: 'rs', s: 'oldest bills', c: 'c-red' }] });

D('overdue', 'Outstanding', 'Overdue beyond धारा', { asOn: true, filters: ['party_id', 'broker_id'], totals: ['balance'],
  cols: [{ k: 'invoice_no', l: 'Invoice No', t: 't', link: true }, { k: 'doc_date', l: 'Invoice Date', t: 'd' }, { k: 'customer', l: 'Customer', t: 't' }, { k: 'broker', l: 'Broker', t: 't' }, { k: 'credit_days', l: 'Dhara days', t: 'i' }, { k: 'due_date', l: 'Due Date', t: 'd' }, { k: 'balance', l: 'Overdue Rs', t: 'rs' }, { k: 'over_days', l: 'Days over धारा', t: 'i' }],
  rows: async x => (await billRows(x, 'R', { overdueOnly: true })).map(b => ({ invoice_no: b.doc_no, doc_date: b.doc_date, customer: b.party_name, party_id: b.party_id, broker: b.broker_name || 'Direct', broker_id: b.broker_id || null, credit_days: b.credit_days, due_date: b.due_date, balance: b.balance, over_days: b.over_days, _doc: { type: b.doc_type, id: b.doc_id } })),
  cards: rows => [{ l: 'Overdue Amount', v: sum(rows, 'balance'), t: 'rs', s: rows.length + ' bills', c: 'c-red' }, { l: 'Parties Overdue', v: new Set(rows.map(r => r.party_id)).size, t: 'i', s: 'with overdue bills', c: 'c-amb' }, { l: 'Oldest Overdue', v: Math.max(0, ...rows.map(r => r.over_days)), t: 'i', s: 'days after due date', c: 'c-org' }] });

D('interest', 'Outstanding', 'Interest statement', { asOn: true, filters: ['party_id'], totals: ['balance', 'interest'],
  cols: [{ k: 'invoice_no', l: 'Invoice No', t: 't', link: true }, { k: 'customer', l: 'Customer', t: 't' }, { k: 'due_date', l: 'Due Date', t: 'd' }, { k: 'balance', l: 'Overdue Rs', t: 'rs' }, { k: 'over_days', l: 'Days late', t: 'i' }, { k: 'rate', l: 'Rate % per month', t: 'p' }, { k: 'interest', l: 'Interest due Rs', t: 'rs' }, { k: 'charged', l: 'Already billed Rs', t: 'rs' }],
  rows: async x => {
    const bills = await billRows(x, 'R', { overdueOnly: true }), ids = bills.map(b => b.id);
    const billed = ids.length ? await allIn(x.db, `SELECT l.bill_id, SUM(l.interest) AS t FROM yj_interest_note_lines l JOIN yj_interest_notes n ON n.id=l.note_id
      WHERE n.status IN ('posted','waived') AND n.date<=? AND l.bill_id IN (??) GROUP BY l.bill_id`, ids, x.to) : [];
    const bm = new Map(billed.map(r => [r.bill_id, r.t || 0]));
    return bills.map(b => { const charged = bm.get(b.id) || 0; return { invoice_no: b.doc_no, customer: b.party_name, party_id: b.party_id, due_date: b.due_date, balance: b.balance, over_days: b.over_days, rate: b.interest_bp, interest: Math.max(0, b.interest - charged), charged, _doc: { type: b.doc_type, id: b.doc_id } }; });
  },
  cards: rows => [{ l: 'Interest Due', v: sum(rows, 'interest'), t: 'rs', s: 'not yet billed (after debit notes)', c: 'c-org' }, { l: 'Overdue Amount', v: sum(rows, 'balance'), t: 'rs', s: rows.length + ' bills', c: 'c-red' }, { l: 'Bills with interest', v: rows.filter(r => r.rate > 0).length, t: 'i', s: 'interest rate set', c: 'c-blu' }],
  note: 'Interest = overdue amount x (monthly % / 30) x days after the due date, bill-wise. Interest already billed on an interest debit note is shown separately and not due again.' });

D('broker-ugh', 'Outstanding', 'Broker-wise उघराणी', { asOn: true, filters: ['broker_id'], totals: ['n', 'balance', 'od'],
  cmp: { key: 'broker_id', val: 'balance', t: 'rs', l: 'Outstanding Rs last year', bad: true },
  cols: [{ k: 'broker', l: 'Broker', t: 't' }, { k: 'parties', l: 'Parties', t: 'i' }, { k: 'n', l: 'Bills', t: 'i' }, { k: 'balance', l: 'Outstanding Rs', t: 'rs' }, { k: 'od', l: 'Overdue Rs', t: 'rs' }, { k: 'old', l: 'Oldest days over', t: 'i' }],
  rows: async x => groupBy(await billRows(x, 'R'), b => b.broker_id || '', b => ({ broker: b.broker_name || 'Direct (no broker)', broker_id: b.broker_id || null, pset: new Set(), n: 0, balance: 0, od: 0, old: 0 }),
    (g, b) => { g.n++; g.pset.add(b.party_id); g.balance += b.balance; if (b.over_days > 0) g.od += b.balance; g.old = Math.max(g.old, b.over_days); }).map(g => ({ ...g, parties: g.pset.size })),
  cards: (rows) => [{ l: 'Total उघराणी', v: sum(rows, 'balance'), t: 'rs', s: sum(rows, 'n') + ' bills', c: 'c-ind' }, { l: 'Overdue', v: sum(rows, 'od'), t: 'rs', s: 'beyond धारा', c: 'c-red' }, { l: 'Through Brokers', v: sum(rows.filter(r => r.broker_id), 'balance'), t: 'rs', s: rows.filter(r => r.broker_id).length + ' brokers', c: 'c-blu' }] });

D('msme45', 'Outstanding', 'MSME 45-day list', { asOn: true, roles: FIN, money: true, totals: ['balance'],
  cols: [{ k: 'supplier', l: 'Supplier', t: 't' }, { k: 'udyam', l: 'Udyam No', t: 't' }, { k: 'doc_no', l: 'Bill No', t: 't', link: true }, { k: 'doc_date', l: 'Bill Date', t: 'd' }, { k: 'balance', l: 'Balance Rs', t: 'rs' }, { k: 'unpaid', l: 'Days unpaid', t: 'i' }, { k: 'left', l: 'Days left (45 / 15)', t: 'i' }, { k: 'status', l: 'Status', t: 'chip' }],
  rows: async x => {
    const s = await getSettings(x.db);
    return (await billRows(x, 'P')).filter(b => b.msme && b.balance > 0).map(b => { const lim = b.msme_agreement ? s.msme_days : s.msme_days_no_agreement, left = lim - b.age;
      return { supplier: b.party_name, udyam: (x.L.P.get(b.party_id) || {}).udyam_no || '', doc_no: b.doc_no, doc_date: b.doc_date, balance: b.balance, unpaid: b.age, left, status: left < 0 ? 'Crossed' : left <= (s.msme_alert_before || 7) ? 'Due soon' : 'Within limit', status_c: left < 0 ? 'rt-red' : left <= (s.msme_alert_before || 7) ? 'rt-amb' : 'rt-grn', _doc: { type: b.doc_type, id: b.doc_id } }; });
  },
  cards: rows => [{ l: 'MSME Bills Unpaid', v: rows.length, t: 'i', s: 'balance above zero', c: 'c-ind' }, { l: 'Amount', v: sum(rows, 'balance'), t: 'rs', s: 'unpaid', c: 'c-amb' }, { l: 'Crossing in 7 days', v: rows.filter(r => r.left >= 0 && r.left <= 7).length, t: 'i', s: 'or already crossed: ' + rows.filter(r => r.left < 0).length, c: 'c-red' }] });

D('pdc', 'Outstanding', 'PDC register', { filters: ['party_id'], totals: ['amount'],
  cols: [{ k: 'cheque_no', l: 'Cheque No', t: 't' }, { k: 'cheque_date', l: 'Cheque Date', t: 'd' }, { k: 'party', l: 'Party', t: 't' }, { k: 'bank', l: 'Bank', t: 't' }, { k: 'amount', l: 'Amount Rs', t: 'rs' }, { k: 'dir', l: 'Received / Issued', t: 't' }, { k: 'status', l: 'Status', t: 'chip' }, { k: 'deposit_date', l: 'Deposit Date', t: 'd' }],
  rows: async x => (await all(x.db, `SELECT * FROM yj_cheques WHERE ${inPeriod(x, 'cheque_date')} ORDER BY cheque_date`)).map(c => ({ cheque_no: c.cheque_no, cheque_date: c.cheque_date, party: x.L.pn(c.party_id), party_id: c.party_id, bank: c.bank_name || '', amount: c.amount, dir: c.direction === 'received' ? 'Received' : 'Issued', dir_: c.direction, status: c.status.replace(/_/g, ' '), status_c: c.status === 'cleared' ? 'rt-grn' : c.status === 'returned' ? 'rt-red' : 'rt-amb', deposit_date: c.deposit_date || null, _doc: { type: c.direction === 'received' ? 'receipt' : 'payment', id: c.voucher_id || c.id } })),
  cards: rows => [{ l: 'PDC Received', v: sum(rows.filter(r => r.dir_ === 'received'), 'amount'), t: 'rs', s: 'in the period', c: 'c-grn' }, { l: 'PDC Issued', v: sum(rows.filter(r => r.dir_ !== 'received'), 'amount'), t: 'rs', s: 'in the period', c: 'c-org' }, { l: 'Not yet cleared', v: rows.filter(r => r.status !== 'cleared' && r.status !== 'returned').length, t: 'i', s: 'cheques', c: 'c-amb' }] });

// ===== Accounts =====
D('day-book', 'Accounts', 'Day book', { roles: FIN, money: true, totals: ['dr', 'cr'], filters: ['party_id'],
  cols: [{ k: 'date', l: 'Date', t: 'd' }, { k: 'vtype', l: 'Type', t: 't' }, { k: 'vno', l: 'Voucher No', t: 't' }, { k: 'ledger', l: 'Particulars', t: 't' }, { k: 'party', l: 'Party', t: 't' }, { k: 'dr', l: 'Debit Rs', t: 'rs' }, { k: 'cr', l: 'Credit Rs', t: 'rs' }, { k: 'narration', l: 'Narration', t: 't' }],
  rows: async x => (await all(x.db, `SELECT g.date, g.vtype, g.vno, g.ledger_id, g.party_id, g.dr, g.cr, g.narration, g.src_type, g.src_id FROM yj_gl g WHERE ${inPeriod(x, 'g.date')} ORDER BY g.date, g.vno, g.entry_id`))
    .map(g => ({ date: g.date, vtype: g.vtype, vno: g.vno, ledger: (x.L.L.get(g.ledger_id) || {}).name || g.ledger_id, party: x.L.pn(g.party_id) || '', party_id: g.party_id || null, dr: g.dr, cr: g.cr, narration: g.narration || '', _doc: { type: g.src_type, id: g.src_id } })),
  cards: rows => [{ l: 'Entries', v: rows.length, t: 'i', s: 'ledger lines', c: 'c-blu' }, { l: 'Debit', v: sum(rows, 'dr'), t: 'rs', s: 'total', c: 'c-ind' }, { l: 'Credit', v: sum(rows, 'cr'), t: 'rs', s: 'total', c: 'c-grn' }] });

async function cashBank(x, kind) {
  const ids = [...x.L.L.values()].filter(l => l.kind === kind).map(l => l.id);
  if (!ids.length) return { rows: [], open: 0 };
  const open0 = [...x.L.L.values()].filter(l => ids.includes(l.id)).reduce((s, l) => s + (l.opening_dr || 0) - (l.opening_cr || 0), 0);
  const before = await first(x.db, `SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE ledger_id IN (${ph(ids)}) AND date<?`, ...ids, x.from);
  let run = open0 + (before ? before.b : 0);
  const open = run;
  const lines = await all(x.db, `SELECT g.date, g.vtype, g.vno, g.party_id, g.ledger_id, g.dr, g.cr, g.narration, g.src_type, g.src_id FROM yj_gl g WHERE g.ledger_id IN (${ph(ids)}) AND g.date>=? AND g.date<=? ORDER BY g.date, g.vno, g.entry_id`, ...ids, x.from, x.to);
  const rows = lines.map(g => { run += g.dr - g.cr; return { date: g.date, vtype: g.vtype, vno: g.vno, particulars: x.L.pn(g.party_id) || g.narration || (x.L.L.get(g.ledger_id) || {}).name || '', party_id: g.party_id || null, rec: g.dr, pay: g.cr, bal: run, _doc: { type: g.src_type, id: g.src_id } }; });
  return { rows, open };
}
const cashCols = [{ k: 'date', l: 'Date', t: 'd' }, { k: 'vno', l: 'Voucher No', t: 't' }, { k: 'particulars', l: 'Particulars', t: 't' }, { k: 'rec', l: 'Receipt Rs', t: 'rs' }, { k: 'pay', l: 'Payment Rs', t: 'rs' }, { k: 'bal', l: 'Balance Rs', t: 'rs' }];
const cashCardsFor = kind => x => async rows => { const b = await cashBank(x, kind); return [{ l: 'Opening Rs', v: b.open, t: 'rs', s: 'before ' + x.from, c: 'c-blu' }, { l: 'Receipts Rs', v: sum(rows, 'rec'), t: 'rs', s: 'in the period', c: 'c-grn' }, { l: 'Payments Rs', v: sum(rows, 'pay'), t: 'rs', s: 'in the period', c: 'c-org' }, { l: 'Closing Rs', v: rows.length ? rows[rows.length - 1].bal : b.open, t: 'rs', s: 'at the end of the period', c: 'c-ind' }]; };
D('cash-book', 'Accounts', 'Cash book', { roles: FIN, money: true, totals: ['rec', 'pay'], cols: cashCols,
  rows: async x => (await cashBank(x, 'cash')).rows, asyncCards: cashCardsFor('cash') });
D('bank-book', 'Accounts', 'Bank book', { roles: FIN, money: true, totals: ['rec', 'pay'], cols: cashCols,
  rows: async x => (await cashBank(x, 'bank')).rows, asyncCards: cashCardsFor('bank') });

D('ledger', 'Accounts', 'Ledger', { roles: FIN, money: true, filters: ['party_id'], totals: ['dr', 'cr'],
  cols: [{ k: 'date', l: 'Date', t: 'd' }, { k: 'vtype', l: 'Type', t: 't' }, { k: 'vno', l: 'Voucher No', t: 't' }, { k: 'narration', l: 'Particulars', t: 't' }, { k: 'dr', l: 'Debit Rs', t: 'rs' }, { k: 'cr', l: 'Credit Rs', t: 'rs' }, { k: 'bal', l: 'Balance Rs', t: 'rs' }],
  rows: async x => {
    if (!x.f.party_id) return [];
    const pid = x.f.party_id, pr = await first(x.db, 'SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE party_id=? AND date<?', pid, x.from);
    let run = pr ? pr.b : 0;
    const lines = await all(x.db, 'SELECT date, vtype, vno, narration, dr, cr, src_type, src_id FROM yj_gl WHERE party_id=? AND date>=? AND date<=? ORDER BY date, vno, entry_id', pid, x.from, x.to);
    return lines.map(g => { run += g.dr - g.cr; return { date: g.date, vtype: g.vtype, vno: g.vno, narration: g.narration || '', dr: g.dr, cr: g.cr, bal: run, _doc: { type: g.src_type, id: g.src_id } }; });
  },
  cards: rows => [{ l: 'Debit', v: sum(rows, 'dr'), t: 'rs', s: 'in the period', c: 'c-ind' }, { l: 'Credit', v: sum(rows, 'cr'), t: 'rs', s: 'in the period', c: 'c-grn' }, { l: 'Closing', v: 0, t: 'rs', s: 'plus = debit (party owes us)', c: 'c-org' }],
  asyncCards: x => async rows => {
    const pid = x.f.party_id, pr = pid ? await first(x.db, 'SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE party_id=? AND date<?', pid, x.from) : null;
    const closing = rows.length ? rows[rows.length - 1].bal : (pr ? pr.b : 0);   // no entry in the period: the balance brought forward
    return [{ l: 'Debit', v: sum(rows, 'dr'), t: 'rs', s: 'in the period', c: 'c-ind' }, { l: 'Credit', v: sum(rows, 'cr'), t: 'rs', s: 'in the period', c: 'c-grn' }, { l: 'Closing', v: closing, t: 'rs', s: 'plus = debit (party owes us)', c: 'c-org' }];
  },
  note: 'Choose a party in the Party filter to see its ledger.' });

D('trial', 'Accounts', 'Trial balance', { roles: FIN, money: true, totals: ['open', 'dr', 'cr', 'close'],
  cols: [{ k: 'ledger', l: 'Ledger', t: 't' }, { k: 'grp', l: 'Group', t: 't' }, { k: 'open', l: 'Opening Rs', t: 'rs' }, { k: 'dr', l: 'Debit Rs', t: 'rs' }, { k: 'cr', l: 'Credit Rs', t: 'rs' }, { k: 'close', l: 'Closing Rs', t: 'rs' }],
  rows: async x => {
    const before = await all(x.db, 'SELECT ledger_id, COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) AS b FROM yj_gl WHERE date<? GROUP BY ledger_id', x.from);
    const inP = await all(x.db, 'SELECT ledger_id, COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl WHERE date>=? AND date<=? GROUP BY ledger_id', x.from, x.to);
    const bm = new Map(before.map(r => [r.ledger_id, r.b])), pm = new Map(inP.map(r => [r.ledger_id, r]));
    return [...x.L.L.values()].map(l => {
      const open = (l.opening_dr || 0) - (l.opening_cr || 0) + (bm.get(l.id) || 0), p = pm.get(l.id) || { dr: 0, cr: 0 };
      return { ledger: l.name, grp: l.grp || '', open, dr: p.dr, cr: p.cr, close: open + p.dr - p.cr };
    }).filter(r => r.open || r.dr || r.cr);
  },
  cards: rows => [{ l: 'Total Debit', v: sum(rows, 'dr'), t: 'rs', s: 'in the period', c: 'c-ind' }, { l: 'Total Credit', v: sum(rows, 'cr'), t: 'rs', s: 'in the period', c: 'c-grn' }, { l: 'Difference Rs', v: sum(rows, 'close'), t: 'rs', s: 'must be zero', c: 'c-blu' }] });

// P&L and balance sheet from the same ledger balances
// noClose: leave the year-closing entries out (P&L of a year: the entry that moves the profit to Capital is not income or expense)
async function ledgerTotals(x, from, to, noClose) {
  const rows = await all(x.db, `SELECT ledger_id, COALESCE(SUM(dr),0) AS dr, COALESCE(SUM(cr),0) AS cr FROM yj_gl WHERE date>=? AND date<=?${noClose ? " AND src_type<>'year_close'" : ''} GROUP BY ledger_id`, from, to);
  return new Map(rows.map(r => [r.ledger_id, r]));
}
D('pnl', 'Accounts', 'P&L', { roles: FIN, money: true, totals: ['amount'],
  cols: [{ k: 'section', l: 'Section', t: 't' }, { k: 'ledger', l: 'Particulars', t: 't' }, { k: 'amount', l: 'Amount Rs', t: 'rs' }, { k: 'pct', l: '% of Sales', t: 'p' }],
  rows: async x => {
    const tot = await ledgerTotals(x, x.from, x.to, true), sales = sumNature(x, tot, 'income');
    const out = [];
    for (const l of x.L.L.values()) {
      if (l.nature !== 'income' && l.nature !== 'expense') continue;
      const t = tot.get(l.id); if (!t) continue;
      const amt = l.nature === 'income' ? t.cr - t.dr : t.dr - t.cr;
      if (!amt) continue;
      out.push({ section: l.nature === 'income' ? 'Income' : 'Expense', ledger: l.name, amount: amt, pct: sales ? Math.round((amt * 10000) / sales) : 0 });
    }
    const inc = sumNature(x, tot, 'income'), exp = sumNature(x, tot, 'expense');
    out.push({ section: 'Result', ledger: 'Net profit (income minus expense)', amount: inc - exp, pct: sales ? Math.round(((inc - exp) * 10000) / sales) : 0, _bold: true });
    return out;
  },
  cards: rows => { const inc = sumNature(null, null, null, rows, 'Income'), exp = sumNature(null, null, null, rows, 'Expense'); return [{ l: 'Sales and income', v: inc, t: 'rs', s: 'income ledgers', c: 'c-ind' }, { l: 'Expenses', v: exp, t: 'rs', s: 'expense ledgers', c: 'c-org' }, { l: 'Net profit', v: inc - exp, t: 'rs', s: 'before closing stock', c: 'c-grn' }]; },
  note: 'Closing stock is not in the ledger (stock is valued in the Valuation report). Profit here is before any stock adjustment.' });
function sumNature(x, tot, nat, rows, sec) {
  if (rows) return sum(rows.filter(r => r.section === sec), 'amount');
  let s = 0; for (const l of x.L.L.values()) { if (l.nature !== nat) continue; const t = tot.get(l.id); if (!t) continue; s += nat === 'income' ? t.cr - t.dr : t.dr - t.cr; } return s;
}

D('bsheet', 'Accounts', 'Balance sheet', { asOn: true, roles: FIN, money: true, totals: ['amount'],
  cols: [{ k: 'side', l: 'Side', t: 't' }, { k: 'ledger', l: 'Ledger', t: 't' }, { k: 'amount', l: 'Amount Rs', t: 'rs' }],
  rows: async x => {
    const tot = await ledgerTotals(x, '0000-01-01', x.asOn);
    const pl = tot;   // profit not yet moved to Capital: a closed year's profit is in Capital by its closing entry, the rest is here
    const out = [];
    let liab = 0, asset = 0;
    for (const l of x.L.L.values()) {
      if (l.nature !== 'asset' && l.nature !== 'liability') continue;
      const t = tot.get(l.id) || { dr: 0, cr: 0 }, bal = (l.opening_dr || 0) - (l.opening_cr || 0) + t.dr - t.cr;
      if (!bal) continue;
      if (l.nature === 'asset') { out.push({ side: 'Assets', ledger: l.name, amount: bal }); asset += bal; }
      else { out.push({ side: 'Liabilities', ledger: l.name, amount: -bal }); liab += -bal; }
    }
    let pAmt = 0; for (const l of x.L.L.values()) { const t = pl.get(l.id); if (!t) continue; if (l.nature === 'income') pAmt += t.cr - t.dr; if (l.nature === 'expense') pAmt -= t.dr - t.cr; }
    out.push({ side: 'Liabilities', ledger: 'Profit not yet moved to Capital (income minus expense)', amount: pAmt }); liab += pAmt;
    out.push({ side: 'Check', ledger: 'Assets minus liabilities (must be zero)', amount: asset - liab, _bold: true });
    return out;
  },
  cards: rows => [{ l: 'Total Liabilities', v: sum(rows.filter(r => r.side === 'Liabilities'), 'amount'), t: 'rs', s: 'capital, creditors, profit', c: 'c-ind' }, { l: 'Total Assets', v: sum(rows.filter(r => r.side === 'Assets'), 'amount'), t: 'rs', s: 'cash, bank, debtors, fixed', c: 'c-blu' }, { l: 'Difference Rs', v: sum(rows.filter(r => r.side === 'Check'), 'amount'), t: 'rs', s: 'must be zero', c: 'c-grn' }] });

D('expense', 'Accounts', 'Expense report', { roles: FIN, money: true, totals: ['amount', 'gst'],
  cols: [{ k: 'ledger', l: 'Expense Head', t: 't' }, { k: 'vouchers', l: 'Vouchers', t: 'i' }, { k: 'amount', l: 'Amount Rs', t: 'rs' }, { k: 'share', l: 'Share %', t: 'p' }],
  rows: async x => {
    const rs = await all(x.db, `SELECT g.ledger_id, COUNT(DISTINCT g.vno) AS vouchers, COALESCE(SUM(g.dr),0)-COALESCE(SUM(g.cr),0) AS amount FROM yj_gl g JOIN yj_ledgers l ON l.id=g.ledger_id JOIN yj_ledger_groups gr ON gr.id=l.group_id WHERE gr.nature='expense' AND g.src_type<>'year_close' AND g.date>=? AND g.date<=? GROUP BY g.ledger_id`, x.from, x.to);
    const tot = sum(rs, 'amount');
    return rs.map(r => ({ ledger: (x.L.L.get(r.ledger_id) || {}).name || r.ledger_id, vouchers: r.vouchers, amount: r.amount, share: tot ? Math.round((r.amount * 10000) / tot) : 0 })).sort((a, b) => b.amount - a.amount);
  },
  cards: rows => [{ l: 'Total Expense', v: sum(rows, 'amount'), t: 'rs', s: 'in the period', c: 'c-org' }, { l: 'Biggest Head', v: rows.length ? rows[0].ledger : '-', t: 't', s: rows.length ? calc.plain2(rows[0].amount) : '', c: 'c-ind' }, { l: 'Vouchers', v: sum(rows, 'vouchers'), t: 'i', s: 'expense vouchers', c: 'c-blu' }] });

D('brs', 'Accounts', 'Bank reconciliation', { roles: FIN, money: true, filters: [], totals: ['withdrawal', 'deposit'],
  cols: [{ k: 'date', l: 'Date', t: 'd' }, { k: 'narration', l: 'Particulars', t: 't' }, { k: 'ref_no', l: 'Cheque / UTR', t: 't' }, { k: 'withdrawal', l: 'Withdrawal Rs', t: 'rs' }, { k: 'deposit', l: 'Deposit Rs', t: 'rs' }, { k: 'balance', l: 'Bank Balance Rs', t: 'rs' }, { k: 'status', l: 'Status', t: 'chip' }],
  rows: async x => (await all(x.db, `SELECT * FROM yj_bank_lines WHERE ${inPeriod(x, 'date')} ORDER BY date, id`)).map(b => ({ date: b.date, narration: b.narration || '', ref_no: b.ref_no || '', withdrawal: b.withdrawal || 0, deposit: b.deposit || 0, balance: b.balance, status: b.status, status_c: b.status === 'new' ? 'rt-amb' : 'rt-grn' })),
  cards: rows => [{ l: 'Lines in statement', v: rows.length, t: 'i', s: 'in the period', c: 'c-blu' }, { l: 'Not matched yet', v: rows.filter(r => r.status === 'new').length, t: 'i', s: 'pick a ledger to post', c: 'c-amb' }, { l: 'Withdrawals', v: sum(rows, 'withdrawal'), t: 'rs', s: 'per statement', c: 'c-org' }],
  note: 'Bank lines come from Finance > Bank Import. Matched and posted lines are in the books.' });

// ===== GST =====
const gstSec = (x, from, to) => all(x.db, `SELECT i.id, i.customer_id, i.taxable, i.cgst, i.sgst, i.igst, i.total, p.gstin FROM yj_invoices i LEFT JOIN yj_parties p ON p.id=i.customer_id WHERE i.status<>'cancelled' AND i.date>=? AND i.date<=?`, from, to);
D('gstr1', 'GST', 'GSTR-1', { roles: FIN, money: true, totals: ['n', 'taxable', 'igst', 'cgst', 'sgst', 'tax'],
  cols: [{ k: 'section', l: 'Section', t: 't' }, { k: 'n', l: 'Invoices', t: 'i' }, { k: 'taxable', l: 'Taxable Rs', t: 'rs' }, { k: 'igst', l: 'IGST Rs', t: 'rs' }, { k: 'cgst', l: 'CGST Rs', t: 'rs' }, { k: 'sgst', l: 'SGST Rs', t: 'rs' }, { k: 'tax', l: 'Total Tax Rs', t: 'rs' }],
  rows: async x => {
    const inv = await gstSec(x, x.from, x.to), cn = await all(x.db, `SELECT c.taxable, c.cgst, c.sgst, c.igst FROM yj_credit_notes c WHERE c.cancelled=0 AND c.date>=? AND c.date<=?`, x.from, x.to);
    // interest debit notes: the tax each note was made with (YM10: stored on the note, or its ledger lines for an old note; never today's setting)
    const nrows = await all(x.db, `SELECT n.id, n.amount FROM yj_interest_notes n WHERE n.status='posted' AND n.date>=? AND n.date<=?`, x.from, x.to);
    const ntax = await interestNoteTax(x.db, nrows);
    const notes = nrows.map(n => { const t = ntax.get(n.id); return { taxable: n.amount, cgst: t.cgst, sgst: t.sgst, igst: t.igst }; });
    const mk = (label, list, sign) => ({ section: label, n: list.length, taxable: sign * sum(list, 'taxable'), igst: sign * sum(list, 'igst'), cgst: sign * sum(list, 'cgst'), sgst: sign * sum(list, 'sgst'), tax: sign * (sum(list, 'igst') + sum(list, 'cgst') + sum(list, 'sgst')) });
    return [mk('B2B (customer with GSTIN)', inv.filter(i => i.gstin), 1), mk('B2C (no GSTIN)', inv.filter(i => !i.gstin), 1), mk('Interest debit notes', notes, 1), mk('Credit notes (B2B and B2C)', cn, -1)];
  },
  cards: rows => [{ l: 'Invoices', v: sum(rows.slice(0, 2), 'n'), t: 'i', s: 'sales invoices', c: 'c-ind' }, { l: 'Taxable', v: sum(rows.slice(0, 3), 'taxable'), t: 'rs', s: 'invoices and interest notes', c: 'c-blu' }, { l: 'Output GST', v: sum(rows, 'tax'), t: 'rs', s: 'after credit notes', c: 'c-amb' }] });

D('gstr3b', 'GST', 'GSTR-3B', { roles: FIN, money: true, totals: [],
  cols: [{ k: 'table', l: 'Table', t: 't' }, { k: 'particulars', l: 'Particulars', t: 't' }, { k: 'taxable', l: 'Taxable Rs', t: 'rs' }, { k: 'igst', l: 'IGST Rs', t: 'rs' }, { k: 'cgst', l: 'CGST Rs', t: 'rs' }, { k: 'sgst', l: 'SGST Rs', t: 'rs' }],
  rows: async x => {
    const inv = await gstSec(x, x.from, x.to);
    const cn = await all(x.db, 'SELECT taxable, cgst, sgst, igst FROM yj_credit_notes WHERE cancelled=0 AND date>=? AND date<=?', x.from, x.to);
    const pb = await all(x.db, "SELECT taxable, cgst, sgst, igst FROM yj_purchase_bills WHERE cancelled=0 AND type IN ('grey','mill','jobber','expense','rm') AND bill_date>=? AND bill_date<=?", x.from, x.to);
    // outward supplies are net of sales returns (credit notes), as on the GST screen
    // interest debit notes are outward supplies too (same split as the GST screen and GSTR-1)
    const inotes = await all(x.db, `SELECT n.id, n.amount FROM yj_interest_notes n WHERE n.status='posted' AND n.date>=? AND n.date<=?`, x.from, x.to);
    const ntax3 = await interestNoteTax(x.db, inotes), nt = inotes.map(n => ntax3.get(n.id));   // YM10: the stored tax of each note
    const ev = await all(x.db, "SELECT taxable, cgst, sgst, igst FROM yj_vouchers WHERE vtype='expense' AND status='posted' AND date>=? AND date<=?", x.from, x.to);   // GST on expense vouchers is ITC too
    const pbAll = pb.concat(ev);
    const o = { taxable: sum(inv, 'taxable') - sum(cn, 'taxable') + sum(inotes, 'amount'), igst: sum(inv, 'igst') - sum(cn, 'igst') + sum(nt, 'igst'), cgst: sum(inv, 'cgst') - sum(cn, 'cgst') + sum(nt, 'cgst'), sgst: sum(inv, 'sgst') - sum(cn, 'sgst') + sum(nt, 'sgst') }, itc = { taxable: sum(pbAll, 'taxable'), igst: sum(pbAll, 'igst'), cgst: sum(pbAll, 'cgst'), sgst: sum(pbAll, 'sgst') };
    return [{ table: '3.1', particulars: 'Outward taxable supplies (net of sales returns)', ...o }, { table: '4', particulars: 'Input tax credit (purchase bills)', ...itc },
      { table: '6', particulars: 'Net GST payable (output minus ITC)', taxable: 0, igst: o.igst - itc.igst, cgst: o.cgst - itc.cgst, sgst: o.sgst - itc.sgst }];
  },
  cards: rows => [{ l: 'Output GST', v: rows[0].igst + rows[0].cgst + rows[0].sgst, t: 'rs', s: 'table 3.1', c: 'c-amb' }, { l: 'ITC', v: rows[1].igst + rows[1].cgst + rows[1].sgst, t: 'rs', s: 'table 4', c: 'c-blu' }, { l: 'Net payable', v: rows[2].igst + rows[2].cgst + rows[2].sgst, t: 'rs', s: 'table 6', c: 'c-red' }] });

D('hsn', 'GST', 'HSN summary', { roles: FIN, money: true, totals: ['qty', 'taxable', 'igst', 'cgst', 'sgst'],
  cols: [{ k: 'hsn', l: 'HSN', t: 't' }, { k: 'description', l: 'Description', t: 't' }, { k: 'uqc', l: 'UQC', t: 't' }, { k: 'qty', l: 'Qty Mtr', t: 'm' }, { k: 'taxable', l: 'Taxable Rs', t: 'rs' }, { k: 'rate', l: 'Rate %', t: 'p' }, { k: 'igst', l: 'IGST Rs', t: 'rs' }, { k: 'cgst', l: 'CGST Rs', t: 'rs' }, { k: 'sgst', l: 'SGST Rs', t: 'rs' }],
  rows: async x => {
    const rs = await all(x.db, `SELECT l.hsn, l.gst_bp, l.mtr, l.amount, l.cgst, l.sgst, l.igst, h.description FROM yj_invoice_lines l JOIN yj_invoices i ON i.id=l.invoice_id LEFT JOIN yj_hsn h ON h.hsn=l.hsn WHERE i.status<>'cancelled' AND i.date>=? AND i.date<=?`, x.from, x.to);
    // sales returns come off the HSN lines: each credit note's tax is shared over its lines by amount (as on the GST screen)
    const cnl = await all(x.db, `SELECT cn.id AS cn_id, cn.taxable, cn.cgst, cn.sgst, cn.igst, l.hsn, l.gst_bp, l.mtr, l.amount FROM yj_credit_note_lines l JOIN yj_credit_notes cn ON cn.id=l.cn_id
      WHERE cn.cancelled=0 AND cn.date>=? AND cn.date<=? ORDER BY cn.id, l.rowid`, x.from, x.to);
    const hdesc = new Map((await all(x.db, 'SELECT hsn, description FROM yj_hsn')).map(h => [h.hsn, h.description]));
    const share = (total, ws) => { const W = ws.reduce((t, w) => t + w, 0); let used = 0; return ws.map((w, i) => { if (i === ws.length - 1) return total - used; const v = W ? calc.mulDiv(total, w, W) : 0; used += v; return v; }); };
    const cnGroups = new Map(); for (const l of cnl) { if (!cnGroups.has(l.cn_id)) cnGroups.set(l.cn_id, []); cnGroups.get(l.cn_id).push(l); }
    const negs = [];
    for (const ls of cnGroups.values()) {
      const w = ls.map(l => l.amount), cg = share(ls[0].cgst, w), sg = share(ls[0].sgst, w), ig = share(ls[0].igst, w);
      ls.forEach((l, k) => negs.push({ hsn: l.hsn, gst_bp: l.gst_bp, mtr: l.mtr, amount: l.amount, cgst: cg[k], sgst: sg[k], igst: ig[k], sign: -1 }));
    }
    const all_ = rs.map(r => ({ ...r, sign: 1 })).concat(negs);
    return groupBy(all_, r => (r.hsn || '') + '|' + r.gst_bp, r => ({ hsn: r.hsn || '', description: hdesc.get(r.hsn) || r.description || '', uqc: 'MTR', rate: r.gst_bp, qty: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0 }),
      (g, r) => { g.qty += r.sign * r.mtr; g.taxable += r.sign * r.amount; g.igst += r.sign * (r.igst || 0); g.cgst += r.sign * (r.cgst || 0); g.sgst += r.sign * (r.sgst || 0); });
  },
  cards: rows => [{ l: 'HSN Codes', v: rows.length, t: 'i', s: 'in the period', c: 'c-ind' }, { l: 'Taxable', v: sum(rows, 'taxable'), t: 'rs', s: 'sales', c: 'c-blu' }, { l: 'Total Tax', v: sum(rows, r => r.igst + r.cgst + r.sgst), t: 'rs', s: 'IGST + CGST + SGST', c: 'c-amb' }] });

const RES = { matched: 'Matched', mismatch: 'Amount mismatch', not_in_books: 'In 2B not in books' };
D('r2b', 'GST', '2B reconciliation', { roles: FIN, money: true, totals: ['taxable', 'gst'],
  cols: [{ k: 'gstin', l: 'Supplier GSTIN', t: 't' }, { k: 'supplier', l: 'Supplier', t: 't' }, { k: 'invoice_no', l: 'Invoice No', t: 't' }, { k: 'invoice_date', l: 'Date', t: 'd' }, { k: 'taxable', l: 'Taxable 2B Rs', t: 'rs' }, { k: 'gst', l: '2B GST Rs', t: 'rs' }, { k: 'result', l: 'Result', t: 'chip' }],
  rows: async x => {
    const per = (d) => d.slice(0, 7), lo = per(x.from), hi = per(x.to);
    const b2 = await all(x.db, 'SELECT * FROM yj_gst_2b WHERE period>=? AND period<=? ORDER BY invoice_date', lo, hi);
    const out = b2.map(r => ({ gstin: r.supplier_gstin || '', supplier: r.supplier_name || '', invoice_no: r.invoice_no || '', invoice_date: r.invoice_date, taxable: r.taxable, gst: (r.igst || 0) + (r.cgst || 0) + (r.sgst || 0), result: RES[r.result] || r.result || 'Not matched', result_c: r.result === 'matched' ? 'rt-grn' : 'rt-amb' }));
    const have = new Set(b2.map(r => (r.supplier_gstin || '') + '|' + (r.invoice_no || '')));
    const books = await all(x.db, "SELECT b.id, b.bill_no, b.bill_date, b.party_id, b.taxable, b.cgst, b.sgst, b.igst FROM yj_purchase_bills b WHERE b.cancelled=0 AND b.type='grey' AND b.bill_date>=? AND b.bill_date<=?", x.from, x.to);
    for (const b of books) { const g = (x.L.P.get(b.party_id) || {}).gstin || ''; if (!have.has(g + '|' + b.bill_no)) out.push({ gstin: g, supplier: x.L.pn(b.party_id), invoice_no: b.bill_no, invoice_date: b.bill_date, taxable: b.taxable, gst: cgstOf(b), result: 'In books not in 2B', result_c: 'rt-red', _doc: { type: 'weaver_bill', id: b.id } }); }
    return out;
  },
  cards: rows => ['Matched', 'Amount mismatch', 'In books not in 2B', 'In 2B not in books'].map((k, i) => ({ l: k, v: rows.filter(r => r.result === k).length, t: 'i', s: 'invoices', c: ['c-grn', 'c-amb', 'c-red', 'c-blu'][i] })),
  note: 'Upload GSTR-2B in GST > 2B reconciliation. The four results are the same as on that screen.' });

D('einv', 'GST', 'E-invoice / e-way register', { roles: FIN, money: true, totals: ['total'],
  cols: [{ k: 'invoice_no', l: 'Document No', t: 't', link: true }, { k: 'date', l: 'Date', t: 'd' }, { k: 'party', l: 'Party', t: 't' }, { k: 'total', l: 'Value Rs', t: 'rs' }, { k: 'irn', l: 'IRN', t: 't' }, { k: 'ack', l: 'Ack No', t: 't' }, { k: 'eway', l: 'E-way Bill No', t: 't' }, { k: 'valid', l: 'Valid till', t: 'd' }, { k: 'status', l: 'Status', t: 'chip' }],
  rows: async x => (await all(x.db, `SELECT * FROM yj_invoices WHERE status<>'cancelled' AND ${inPeriod(x, 'date')} ORDER BY date DESC`)).map(i => ({ invoice_no: i.invoice_no, date: i.date, party: x.L.pn(i.customer_id), total: i.total, irn: i.irn || '', ack: i.ack_no || '', eway: i.eway_no || '', valid: i.eway_valid || null, status: i.irn ? 'IRN done' : 'IRN missing', status_c: i.irn ? 'rt-grn' : 'rt-amb', _doc: { type: 'invoice', id: i.id } })),
  cards: rows => [{ l: 'E-invoices', v: rows.filter(r => r.irn).length, t: 'i', s: 'with IRN', c: 'c-grn' }, { l: 'E-way Bills', v: rows.filter(r => r.eway).length, t: 'i', s: 'with number', c: 'c-blu' }, { l: 'Missing', v: rows.filter(r => !r.irn).length, t: 'i', s: 'no IRN', c: 'c-red' }] });

D('rev180', 'GST', '180-day reversal', { asOn: true, roles: FIN, money: true, totals: ['unpaid', 'itc', 'interest'],
  cols: [{ k: 'supplier', l: 'Supplier', t: 't' }, { k: 'doc_no', l: 'Bill No', t: 't' }, { k: 'doc_date', l: 'Bill Date', t: 'd' }, { k: 'unpaid', l: 'Unpaid Rs', t: 'rs' }, { k: 'age', l: 'Days unpaid', t: 'i' }, { k: 'itc', l: 'ITC to reverse Rs', t: 'rs' }, { k: 'interest', l: 'Interest Rs', t: 'rs' }],
  rows: async x => {
    const s = await getSettings(x.db), bills = (await billRows(x, 'P')).filter(b => b.balance > 0 && b.age > 180);
    const ids = bills.map(b => b.doc_id);
    const pbs = ids.length ? await allIn(x.db, 'SELECT id, cgst, sgst, igst FROM yj_purchase_bills WHERE id IN (??)', ids) : [];
    const pm = new Map(pbs.map(p => [p.id, p]));
    return bills.map(b => { const p = pm.get(b.doc_id) || { cgst: 0, sgst: 0, igst: 0 }, gst = b.doc_type === 'expense' ? (b.itc || 0) : cgstOf(p), itc = b.amount ? calc.mulDiv(gst, b.balance, b.amount) : 0, dd = b.age - 180;
      return { supplier: b.party_name, doc_no: b.doc_no, doc_date: b.doc_date, unpaid: b.balance, age: b.age, itc, interest: calc.mulDiv(itc, ITC_INTEREST_BP * dd, 10000 * 365), _doc: { type: b.doc_type, id: b.doc_id } }; });
  },
  cards: rows => [{ l: 'Bills over 180 days', v: rows.length, t: 'i', s: 'unpaid', c: 'c-red' }, { l: 'ITC to reverse', v: sum(rows, 'itc'), t: 'rs', s: 'GST on unpaid part', c: 'c-amb' }, { l: 'Interest', v: sum(rows, 'interest'), t: 'rs', s: '18% a year after 180 days', c: 'c-org' }],
  note: 'The rule: ITC on a purchase must be reversed if the supplier is not paid within 180 days. Reversal is by the 180-day rule; the interest is 18% a year on the ITC (Section 50).' });

// ===== TDS =====
D('tds-sec', 'TDS', 'Deducted section-wise', { roles: FIN, money: true, filters: ['party_id'], totals: ['base', 'tds'],
  cols: [{ k: 'section', l: 'Section', t: 't' }, { k: 'party', l: 'Party', t: 't' }, { k: 'pan', l: 'PAN', t: 't' }, { k: 'doc_no', l: 'Bill No', t: 't' }, { k: 'base', l: 'Bill Rs', t: 'rs' }, { k: 'rate', l: 'Rate %', t: 'p' }, { k: 'tds', l: 'TDS Rs', t: 'rs' }, { k: 'date', l: 'Date', t: 'd' }],
  rows: async x => (await all(x.db, "SELECT * FROM yj_tds_entries WHERE direction='payable' AND date>=? AND date<=? ORDER BY date, section", x.from, x.to)).map(e => ({ section: e.section, party: x.L.pn(e.party_id), party_id: e.party_id, pan: e.pan || '', doc_no: e.doc_no || '', base: e.base, rate: e.rate_bp, tds: e.amount, date: e.date, _doc: { type: e.src_type, id: e.src_id } })),
  cards: rows => ['194C', '194Q', '194H'].map((sec, i) => ({ l: sec + ' Rs', v: sum(rows.filter(r => r.section === sec), 'tds'), t: 'rs', s: 'TDS deducted', c: ['c-ind', 'c-blu', 'c-grn'][i] })).concat([{ l: 'Total TDS Rs', v: sum(rows, 'tds'), t: 'rs', s: 'all sections', c: 'c-org' }]).slice(0, 4) });

D('tds-pay', 'TDS', 'Payable and challan', { roles: FIN, money: true, totals: ['ded', 'paid', 'bal'],
  cols: [{ k: 'month', l: 'Month', t: 't' }, { k: 'section', l: 'Section', t: 't' }, { k: 'ded', l: 'TDS Deducted Rs', t: 'rs' }, { k: 'paid', l: 'Paid Rs', t: 'rs' }, { k: 'bal', l: 'Balance Rs', t: 'rs' }, { k: 'challan', l: 'Challan No', t: 't' }, { k: 'bsr', l: 'BSR Code', t: 't' }, { k: 'paid_date', l: 'Paid Date', t: 'd' }],
  rows: async x => {
    const ded = await all(x.db, "SELECT substr(date,1,7) AS m, section, SUM(amount) AS a FROM yj_tds_entries WHERE direction='payable' AND date>=? AND date<=? GROUP BY m, section", x.from, x.to);
    const ch = await all(x.db, 'SELECT month, section, SUM(amount) AS a, MAX(challan_no) AS cno, MAX(bsr_code) AS bsr, MAX(date) AS d FROM yj_tds_challans WHERE month>=? AND month<=? AND id NOT IN (SELECT challan_id FROM yj_tds_challan_cancel) GROUP BY month, section', x.from.slice(0, 7), x.to.slice(0, 7));
    const k = (m, s) => m + '|' + s, cm = new Map(ch.map(c => [k(c.month, c.section), c])), keys = new Map();
    for (const d of ded) keys.set(k(d.m, d.section), { month: d.m, section: d.section, ded: d.a });
    for (const c of ch) { const kk = k(c.month, c.section); if (!keys.has(kk)) keys.set(kk, { month: c.month, section: c.section, ded: 0 }); }
    return [...keys.values()].sort((a, b) => (a.month < b.month ? -1 : 1)).map(r => { const c = cm.get(k(r.month, r.section)) || {}; return { ...r, paid: c.a || 0, bal: r.ded - (c.a || 0), challan: c.cno || '', bsr: c.bsr || '', paid_date: c.d || null }; });
  },
  cards: rows => [{ l: 'TDS Deducted', v: sum(rows, 'ded'), t: 'rs', s: 'in the period', c: 'c-ind' }, { l: 'Paid', v: sum(rows, 'paid'), t: 'rs', s: 'challans', c: 'c-grn' }, { l: 'Payable', v: sum(rows, 'bal'), t: 'rs', s: 'not yet paid', c: 'c-red' }] });

D('tds-qtr', 'TDS', 'Quarterly return data', { roles: FIN, money: true, totals: ['base', 'tds'],
  cols: [{ k: 'quarter', l: 'Quarter', t: 't' }, { k: 'form', l: 'Form', t: 't' }, { k: 'section', l: 'Section', t: 't' }, { k: 'deductees', l: 'Deductees', t: 'i' }, { k: 'base', l: 'Amount Paid Rs', t: 'rs' }, { k: 'tds', l: 'TDS Rs', t: 'rs' }],
  rows: async x => {
    const es = await all(x.db, "SELECT date, section, party_id, base, amount FROM yj_tds_entries WHERE direction='payable' AND date>=? AND date<=?", x.from, x.to);
    return groupBy(es, e => calc.fyOf(e.date) + calc.quarterOf(e.date) + '|' + e.section, e => ({ quarter: 'Q' + calc.quarterOf(e.date).slice(1) + ' ' + calc.fyOf(e.date), form: '26Q', section: e.section, ps: new Set(), base: 0, tds: 0 }),
      (g, e) => { g.ps.add(e.party_id); g.base += e.base; g.tds += e.amount; }).map(g => ({ ...g, deductees: g.ps.size }));
  },
  cards: rows => [{ l: 'Deductees', v: sum(rows, 'deductees'), t: 'i', s: 'party and section rows', c: 'c-ind' }, { l: 'Amount Paid', v: sum(rows, 'base'), t: 'rs', s: 'base of deduction', c: 'c-blu' }, { l: 'TDS', v: sum(rows, 'tds'), t: 'rs', s: 'deducted', c: 'c-org' }] });

D('tds-26as', 'TDS', 'TDS receivable vs 26AS', { roles: FIN, money: true, totals: ['books', 'as26', 'diff'],
  cols: [{ k: 'customer', l: 'Customer', t: 't' }, { k: 'tan', l: 'TAN', t: 't' }, { k: 'books', l: 'TDS in Books Rs', t: 'rs' }, { k: 'as26', l: 'TDS in 26AS Rs', t: 'rs' }, { k: 'diff', l: 'Difference Rs', t: 'rs' }, { k: 'status', l: 'Status', t: 'chip' }],
  rows: async x => {
    const bk = await all(x.db, "SELECT party_id, SUM(amount) AS a FROM yj_tds_entries WHERE direction='receivable' AND date>=? AND date<=? GROUP BY party_id", x.from, x.to);
    const fy = calc.fyOf(x.to), a26 = await all(x.db, 'SELECT party_id, MAX(deductor_tan) AS tan, SUM(tds) AS a FROM yj_tds_26as WHERE fy=? GROUP BY party_id', fy);
    const bm = new Map(bk.map(r => [r.party_id, r.a])), am = new Map(a26.map(r => [r.party_id, r]));
    const ids = new Set([...bm.keys(), ...am.keys()]);
    return [...ids].map(p => { const b = bm.get(p) || 0, a = (am.get(p) || {}).a || 0, d = b - a; return { customer: x.L.pn(p), party_id: p, tan: (am.get(p) || {}).tan || '', books: b, as26: a, diff: d, status: d === 0 ? 'Matched' : 'Differs', status_c: d === 0 ? 'rt-grn' : 'rt-red' }; });
  },
  cards: rows => [{ l: 'TDS in Books', v: sum(rows, 'books'), t: 'rs', s: 'receivable', c: 'c-ind' }, { l: 'TDS in 26AS', v: sum(rows, 'as26'), t: 'rs', s: 'uploaded 26AS', c: 'c-blu' }, { l: 'Difference', v: sum(rows, 'diff'), t: 'rs', s: rows.filter(r => r.diff).length + ' parties differ', c: 'c-red' }] });

// ===== MIS =====
D('owner-db', 'MIS', 'Owner dashboard', { asOn: true, roles: FIN, money: true, cols: [{ k: 'kpi', l: 'Figure', t: 't' }, { k: 'val', l: 'Value', t: 'dyn', bold: true }, { k: 'from', l: 'Comes from', t: 't' }],
  rows: async x => {
    const tps = await greyTps(x), mills = await millOpen(x), fin = await finishRolls(x), mo = x.asOn.slice(0, 7) + '-01';
    const sales = await first(x.db, "SELECT COALESCE(SUM(total),0) AS a FROM yj_invoices WHERE status<>'cancelled' AND date>=? AND date<=?", mo, x.asOn);
    const rec = await outstanding(x.db, { side: 'R', asOn: x.asOn }), pay = await outstanding(x.db, { side: 'P', asOn: x.asOn });
    const cash = await first(x.db, "SELECT COALESCE(SUM(g.dr),0)-COALESCE(SUM(g.cr),0)+COALESCE((SELECT SUM(opening_dr-opening_cr) FROM yj_ledgers WHERE kind IN ('cash','bank')),0) AS b FROM yj_gl g JOIN yj_ledgers l ON l.id=g.ledger_id WHERE l.kind IN ('cash','bank') AND g.date<=?", x.asOn);
    return [
      { kpi: 'Grey Stock', val: sum(tps, 'mtr'), vt: 'm', from: 'Weaver Inward & Gray Stock' },
      { kpi: 'At Mill', val: sum(mills, 'balance_mtr'), vt: 'm', from: 'Mill Outward Challans' },
      { kpi: 'Finish Stock', val: sum(fin, 'mtr'), vt: 'm', from: 'Inventory > Finish Stock' },
      { kpi: 'Sales this month', val: sales.a, vt: 'rs', from: 'Sales Invoices' },
      { kpi: 'Receivable', val: sum(rec, 'pending'), vt: 'rs', from: 'Outstanding' },
      { kpi: 'Payable', val: sum(pay, 'pending'), vt: 'rs', from: 'Outstanding' },
      { kpi: 'Cash + Bank', val: cash ? cash.b : 0, vt: 'rs', from: 'Ledger' }];
  },
  cards: rows => [{ l: 'Sales this month', v: rows[3].val, t: 'rs', s: 'invoices', c: 'c-grn' }, { l: 'Receivable', v: rows[4].val, t: 'rs', s: 'bill-wise', c: 'c-ind' }, { l: 'Payable', v: rows[5].val, t: 'rs', s: 'mill, weaver, jobber', c: 'c-red' }, { l: 'Cash + Bank', v: rows[6].val, t: 'rs', s: 'ledger balance', c: 'c-blu' }],
  note: 'The same figures as the Dashboard cards, as a printable one-page list.' });

D('cashflow', 'MIS', 'Cash-flow next 30 days', { asOn: true, roles: FIN, money: true, totals: ['recv', 'pdcIn', 'pay', 'pdcOut', 'net'],
  cols: [{ k: 'week', l: 'Week', t: 't' }, { k: 'recv', l: 'Receivable due Rs', t: 'rs' }, { k: 'pdcIn', l: 'PDC in Rs', t: 'rs' }, { k: 'pay', l: 'Payable due Rs', t: 'rs' }, { k: 'pdcOut', l: 'PDC out Rs', t: 'rs' }, { k: 'net', l: 'Net Rs', t: 'rs' }, { k: 'run', l: 'Running Balance Rs', t: 'rs' }],
  rows: async x => {
    const rec = await outstanding(x.db, { side: 'R', asOn: x.asOn }), pay = await outstanding(x.db, { side: 'P', asOn: x.asOn });
    const ch = await all(x.db, "SELECT direction, cheque_date, amount, status FROM yj_cheques WHERE status IN ('in_hand','deposited') AND cheque_date<=?", calc.addDays(x.asOn, 30));
    const cash = await first(x.db, "SELECT COALESCE(SUM(g.dr),0)-COALESCE(SUM(g.cr),0)+COALESCE((SELECT SUM(opening_dr-opening_cr) FROM yj_ledgers WHERE kind IN ('cash','bank')),0) AS b FROM yj_gl g JOIN yj_ledgers l ON l.id=g.ledger_id WHERE l.kind IN ('cash','bank') AND g.date<=?", x.asOn);
    // Overdue (0), Week 1..5 = days 1-35 after the as-on date; later dates are outside the window (-1) and are left out
    // due on the as-on date is not overdue (the Outstanding rule): it falls in week 1 (YJE-04)
    const wk = d => { const n = days(x.asOn, d); return n < 0 ? 0 : n > 35 ? -1 : Math.max(1, Math.ceil(n / 7)); };
    const rows = [0, 1, 2, 3, 4, 5].map(i => ({ week: i === 0 ? 'Overdue' : 'Week ' + i, recv: 0, pdcIn: 0, pay: 0, pdcOut: 0 }));
    for (const b of rec) if (b.pending > 0 && wk(b.due_date) >= 0) rows[wk(b.due_date)].recv += b.pending;
    for (const b of pay) if (b.pending > 0 && wk(b.due_date) >= 0) rows[wk(b.due_date)].pay += b.pending;
    for (const c of ch) {
      // a cheque dated before the as-on date: still in hand = overdue; already deposited = in the bank already
      const past = c.cheque_date < x.asOn;
      if (past && c.status !== 'in_hand') continue;
      const i = past ? 0 : wk(c.cheque_date);
      // an issued cheque is already credited to the bank in the books (the running balance starts from it): not taken out again
      if (c.direction === 'received') rows[i].pdcIn += c.amount;
    }
    let run = cash ? cash.b : 0;
    return rows.map(r => { const net = r.recv + r.pdcIn - r.pay - r.pdcOut; run += net; return { ...r, net, run }; });
  },
  cards: rows => [{ l: 'Money In', v: sum(rows, r => r.recv + r.pdcIn), t: 'rs', s: 'receivable and PDC', c: 'c-grn' }, { l: 'Money Out', v: sum(rows, r => r.pay + r.pdcOut), t: 'rs', s: 'payable and PDC', c: 'c-red' }, { l: 'Net 30 days', v: sum(rows, 'net'), t: 'rs', s: 'in minus out', c: 'c-blu' }] });

D('brokerage', 'MIS', 'Broker commission', { roles: FIN, money: true, totals: ['invoices', 'sale', 'comm', 'tds', 'net'],
  cols: [{ k: 'broker', l: 'Broker', t: 't' }, { k: 'invoices', l: 'Invoices', t: 'i' }, { k: 'sale', l: 'Sale Rs', t: 'rs' }, { k: 'comm', l: 'Commission Rs', t: 'rs' }, { k: 'tds', l: 'TDS 194H Rs', t: 'rs' }, { k: 'net', l: 'Net Payable Rs', t: 'rs' }],
  rows: async x => {
    // the invoices of the period, with their sales returns in the period taken back:
    // sale is net of the returned taxable value; commission is net of the brokerage the return took back
    // (the exact amount in yj_credit_note_broker when the return has it, else pro rata to the returned taxable value)
    const invs = await all(x.db, `SELECT id, broker_id, taxable, brokerage FROM yj_invoices WHERE status<>'cancelled' AND broker_id IS NOT NULL AND date>=? AND date<=?`, x.from, x.to);
    const ret = await all(x.db, `SELECT cn.id AS cn_id, cn.invoice_id AS invoice_id, cn.taxable AS ret_taxable, i.broker_id AS broker_id, i.brokerage AS brokerage, i.taxable AS inv_taxable
      FROM yj_credit_notes cn JOIN yj_invoices i ON i.id=cn.invoice_id
      WHERE cn.cancelled=0 AND cn.date>=? AND cn.date<=? AND i.broker_id IS NOT NULL AND i.status<>'cancelled'`, x.from, x.to);
    const rev = await all(x.db, `SELECT r.cn_id AS cn_id, r.brokerage_rev AS rev FROM yj_credit_note_broker r JOIN yj_credit_notes n ON n.id=r.cn_id WHERE n.cancelled=0 AND n.date>=? AND n.date<=?`, x.from, x.to);
    const revBy = new Map(rev.map(r => [r.cn_id, r.rev]));
    const byB = new Map();
    const slot = (broker_id) => { if (!byB.has(broker_id)) byB.set(broker_id, { broker_id, n: 0, sale: 0, comm: 0 }); return byB.get(broker_id); };
    for (const i of invs) { const b = slot(i.broker_id); b.n += 1; b.sale += i.taxable; b.comm += i.brokerage || 0; }
    for (const k of ret) {
      const b = slot(k.broker_id);
      b.sale -= k.ret_taxable;
      b.comm -= revBy.has(k.cn_id) ? revBy.get(k.cn_id) : (k.inv_taxable > 0 ? calc.mulDiv(k.brokerage || 0, k.ret_taxable, k.inv_taxable) : 0);
    }
    // TDS: what was really deducted on these invoices (their TDS entries), less what the returns of the period took back
    const ded = await all(x.db, `SELECT e.party_id AS b, COALESCE(SUM(e.amount),0) AS v FROM yj_tds_entries e JOIN yj_invoices i ON i.id=e.src_id WHERE e.src_type='invoice' AND e.direction='payable' AND i.status<>'cancelled' AND i.date>=? AND i.date<=? GROUP BY e.party_id`, x.from, x.to);
    const back = await all(x.db, `SELECT r.broker_id AS b, COALESCE(SUM(r.tds_rev),0) AS v FROM yj_credit_note_broker r JOIN yj_credit_notes n ON n.id=r.cn_id WHERE n.cancelled=0 AND n.date>=? AND n.date<=? GROUP BY r.broker_id`, x.from, x.to);
    const dedBy = new Map(ded.map(r => [r.b, r.v])), backBy = new Map(back.map(r => [r.b, r.v]));
    const out = [];
    for (const r of byB.values()) {
      const tds = Math.max(0, (dedBy.get(r.broker_id) || 0) - (backBy.get(r.broker_id) || 0));
      out.push({ broker: x.L.pn(r.broker_id), party_id: r.broker_id, invoices: r.n, sale: r.sale, comm: r.comm, tds, net: r.comm - tds });
    }
    return out;
  },
  cards: rows => [{ l: 'Sale through Brokers', v: sum(rows, 'sale'), t: 'rs', s: 'taxable', c: 'c-ind' }, { l: 'Commission', v: sum(rows, 'comm'), t: 'rs', s: 'brokerage', c: 'c-blu' }, { l: 'TDS 194H', v: sum(rows, 'tds'), t: 'rs', s: 'deducted on commission', c: 'c-amb' }] });

// ---------- the runner ----------
const GROUP_ORDER = ['Stock', 'Purchase', 'Mill / Job', 'Sales', 'Outstanding', 'Accounts', 'GST', 'TDS', 'MIS'];
const DEF = new Map(DEFS.map(d => [d.id, d]));

function applyFilters(rows, f) {
  if (!rows.length) return rows;
  return rows.filter(r => FILTER_KEYS.every(k => !f[k] || !(k in r) || r[k] === f[k]));
}
function periodOf(c) {
  const q = c.q || {};
  // a date given on its own is kept; the other end comes from the period (YJE-06: a To date alone was dropped)
  const [pf, pt] = calc.periodRange(q.period || 'This Year', c.today);
  const from = q.from || pf, to = q.to || pt;
  if (!calc.isDate(from) || !calc.isDate(to)) throw err(400, 'Dates must be YYYY-MM-DD');
  if (from > to) throw err(400, 'The From date is after the To date');
  return { from, to };
}
async function runDef(def, x) {
  const rows = applyFilters(await def.rows(x), x.f);
  return rows;
}

/* YM1: who may not see rates and amounts (the godown role, or ticks without "See rates & amounts") gets no rupee figure from a report.
   The report groups that are money all through (Outstanding, Accounts, GST, TDS, MIS: the screens marked 'all' in yj-rights.js) are
   refused. The others (Stock, Purchase, Mill / Job, Sales) come without their rupee columns, totals, cards and last-year figures:
   the rows keep only the fields of the columns that stay (and ids, links and chip colours). */
const moneyGroup = g => (globalThis.YJR.BY[globalThis.YJR.reportKey(g)] || {}).m === 'all';
const moneyCol = col => col.t === 'rs' || !!col.money || (col.t === 'p' && col.k === 'share');
function noMoneyView(def, rows, cards) {
  const cols = def.cols.filter(col => !moneyCol(col)).map(col => ({ ...col })), keep = new Set(cols.map(col => col.k));
  const ok = k => keep.has(k) || k[0] === '_' || /_id$/.test(k) || (k.endsWith('_c') && keep.has(k.slice(0, -2)));
  return { cols, totals: def.totals.filter(k => keep.has(k)), rows: rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => ok(k)))),
    cards: cards.filter(cd => cd.t !== 'rs' && !cd.money).map(({ cmp, ...cd }) => (cmp && cmp.t !== 'rs' ? { ...cd, cmp } : cd)) };
}
async function list(c) {
  const money = canMoney(c.u);
  return { groups: GROUP_ORDER.filter(g => money || !moneyGroup(g)).filter(g => !c.u.perm || (c.u.perm.s[globalThis.YJR.reportKey(g)] || '').includes('v')).map(g => ({ name: g, reports: DEFS.filter(d => d.group === g).map(d => ({ id: d.id, name: d.name, asOn: !!d.asOn, role: !!d.roles, compare: !!d.cmp, money: !!d.money, filters: d.filters })) })) };
}

async function run(c) {
  const def = DEF.get(c.p.id);
  if (!def) throw err(404, 'This report is not in the list');
  if (c.u.perm && !(c.u.perm.s[globalThis.YJR.reportKey(def.group)] || '').includes('v')) throw err(403, 'Your role has no right to see ' + def.group + ' reports');
  if (def.roles && !def.roles.includes(c.u.role)) throw err(403, 'Only the owner or the accountant can open this report');
  const money = canMoney(c.u);
  if ((def.money || moneyGroup(def.group)) && !money) throw err(403, 'Your role cannot see amounts in this report');
  const p = periodOf(c);
  const f = { party_id: c.q.party || '', quality_id: c.q.quality || '', broker_id: c.q.broker || '', mill_id: c.q.mill || '' };
  const L = await lookups(c.db);
  const x = { db: c.db, c, L, from: p.from, to: p.to, asOn: p.to, f, today: c.today };
  const rows = await runDef(def, x);
  const compare = c.q.compare === '1' || c.q.compare === 'true';
  let cols = def.cols.map(col => ({ ...col }));
  let cmpInfo = null;
  if (compare && def.cmp && (money || def.cmp.t !== 'rs')) {
    const lyX = { ...x, from: yb(p.from), to: yb(p.to), asOn: yb(p.to) };
    const lyRows = applyFilters(await def.rows(lyX), f);
    const ly = new Map(); for (const r of lyRows) ly.set(r[def.cmp.key], (ly.get(r[def.cmp.key]) || 0) + (Number(r[def.cmp.val]) || 0));
    const cur = new Map(); for (const r of rows) cur.set(r[def.cmp.key], (cur.get(r[def.cmp.key]) || 0) + (Number(r[def.cmp.val]) || 0));
    for (const r of rows) { const k = r[def.cmp.key], l = ly.get(k) || 0, cv = cur.get(k) || 0; r._ly = l; r._chg = l ? Math.round(((cv - l) * 10000) / l) : null; r._bad = !!def.cmp.bad; }
    cmpInfo = { lyFrom: lyX.from, lyTo: lyX.to, lyTotal: [...cur.keys()].reduce((s, k) => s + (ly.get(k) || 0), 0), curTotal: sum(rows, def.cmp.val) };
    cols.push({ k: '_ly', l: def.cmp.l, t: def.cmp.t }, { k: '_chg', l: 'Change %', t: 'pchg', bad: !!def.cmp.bad });
  }
  let cards = def.cards ? def.cards(rows, x) : [];
  if (cmpInfo && cards.length) cards[0] = { ...cards[0], cmp: { cur: cmpInfo.curTotal, ly: cmpInfo.lyTotal, bad: !!def.cmp.bad, t: def.cmp.t, lyFrom: cmpInfo.lyFrom, lyTo: cmpInfo.lyTo } };
  if (def.asyncCards) cards = await def.asyncCards(x)(rows);
  let totals = def.totals, outRows = rows;
  if (!money) { const v = noMoneyView(def, rows, cards), extra = cols.filter(col => col.k[0] === '_'); cols = v.cols.concat(extra); totals = v.totals; outRows = v.rows; cards = v.cards; }
  return { id: def.id, group: def.group, name: def.name, asOn: !!def.asOn, roles: def.roles || null, from: p.from, to: p.to, compare, cmpTitle: def.cmp && (money || def.cmp.t !== 'rs') ? def.cmp.l : null,
    filters: def.filters, cols, totals, rows: outRows, cards, cmpTotals: cmpInfo, cmpBad: !!(def.cmp && def.cmp.bad), note: def.note || '' };
}

// ---------- Tally export: vouchers and masters, as XML or CSV ----------
const TALLY_VTYPE = { Sales: 'Sales', 'Credit Note': 'Credit Note', 'Debit Note': 'Debit Note', Purchase: 'Purchase', 'Mill Bill': 'Purchase', 'Job Bill': 'Purchase', Brokerage: 'Purchase', Receipt: 'Receipt', Payment: 'Payment', Expense: 'Payment', Journal: 'Journal', Contra: 'Contra', Interest: 'Debit Note', 'Stock Adj': 'Journal', Depreciation: 'Journal', Opening: 'Journal', Closing: 'Journal' };
const xesc = s => String(s == null ? '' : s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const rupees = p => (p / 100).toFixed(2);
const tallyDate = d => d.replace(/-/g, '');

async function tally(c) {
  const fmt = c.q.format === 'csv' ? 'csv' : 'xml';
  const p = periodOf(c);
  const L = await lookups(c.db);
  const gl = await all(c.db, 'SELECT g.date, g.vtype, g.vno, g.ledger_id, g.party_id, g.dr, g.cr, g.narration, g.src_type, g.src_id, g.entry_id FROM yj_gl g WHERE g.date>=? AND g.date<=? ORDER BY g.date, g.entry_id, g.id', p.from, p.to);
  const ledgerName = (lid, pid) => (pid && L.P.get(pid) ? L.P.get(pid).name : ((L.L.get(lid) || {}).name || lid));
  if (fmt === 'csv') {
    const lines = ['Date,Voucher Type,Voucher No,Ledger,Debit,Credit,Narration'];
    for (const g of gl) lines.push([g.date, TALLY_VTYPE[g.vtype] || 'Journal', g.vno, ledgerName(g.ledger_id, g.party_id), rupees(g.dr), rupees(g.cr), g.narration || ''].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));
    return { filename: `yj-tally-vouchers-${p.from}-${p.to}.csv`, mime: 'text/csv', text: lines.join('\r\n') };
  }
  const groups = new Map();
  for (const g of gl) { const k = g.src_type + '|' + g.src_id + '|' + g.vno; if (!groups.has(k)) groups.set(k, { date: g.date, vtype: g.vtype, vno: g.vno, narration: g.narration || '', lines: [] }); groups.get(k).lines.push(g); }
  const msgs = [];
  for (const v of groups.values()) {
    const ents = v.lines.map(g => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xesc(ledgerName(g.ledger_id, g.party_id))}</LEDGERNAME><ISDEEMEDPOSITIVE>${g.dr - g.cr > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${rupees(g.cr - g.dr)}</AMOUNT></ALLLEDGERENTRIES.LIST>`).join('');
    msgs.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER REMOTEID="" VCHTYPE="${xesc(TALLY_VTYPE[v.vtype] || 'Journal')}" ACTION="Create" OBJVIEW="Accounting Voucher View"><DATE>${tallyDate(v.date)}</DATE><VOUCHERTYPENAME>${xesc(TALLY_VTYPE[v.vtype] || 'Journal')}</VOUCHERTYPENAME><VOUCHERNUMBER>${xesc(v.vno)}</VOUCHERNUMBER><NARRATION>${xesc(v.narration)}</NARRATION>${ents}</VOUCHER></TALLYMESSAGE>`);
  }
  for (const l of L.L.values()) msgs.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${xesc(l.name)}" ACTION="Create"><PARENT>${xesc(l.grp || 'Primary')}</PARENT></LEDGER></TALLYMESSAGE>`);
  const roles = await all(c.db, 'SELECT id, is_customer FROM yj_parties');
  const isCust = new Map(roles.map(r => [r.id, !!r.is_customer]));
  for (const pt of L.P.values()) msgs.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${xesc(pt.name)}" ACTION="Create"><PARENT>${isCust.get(pt.id) ? 'Sundry Debtors' : 'Sundry Creditors'}</PARENT></LEDGER></TALLYMESSAGE>`);
  const text = `<?xml version="1.0" encoding="UTF-8"?><ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>${msgs.join('')}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  return { filename: `yj-tally-${p.from}-${p.to}.xml`, mime: 'application/xml', text };
}

export const routes = [
  ['GET', 'reports', list],
  ['GET', 'reports/tally', tally, { roles: FIN }],
  ['GET', 'reports/:id', run]
];
export const REPORT_IDS = DEFS.map(d => d.id);
export const REPORT_DEFS = DEFS;   // for tests: every definition (columns, cards, flags)
