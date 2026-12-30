/* YJ server area: sales-orders-challans
   Screens: Sales Orders (sales/orders), Sale Challans (sales/challans).
   API path prefixes owned by this file (under /api/yj/): sales-orders, sale-challans
   Read yj/CONTRACT.md first. Import helpers ONLY from '../core.js'. Never edit yj/index.js, yj/core.js or another area's file.

   What the documents do:
     Sales order  : customer, broker, delivery date, lines (quality / colour / design, qty mtr, rate). Rolls can be booked to it
                    (yj_rolls.status 'booked' + booked_order_id + booked_party_id). No ledger entry, no stock move.
     Sale challan : rolls scanned out of finish stock (or out of a sample). Roll stage finish|sample -> sold (stock move + roll status).
                    No ledger entry: the sales invoice posts the sale. Status stays 'unbilled' until an invoice marks it 'billed'.
   Amounts shown on a challan are estimates (mtr x rate); the invoice area makes the real figures. */
import { err, V, all, first, batch, ins, upd, audit, checkLock, need, calc, withNo, move, unmove, newId, allIn, canMoney, stripMoney, creditCheck, mustGet } from '../core.js';

const ORDER_SCREEN = 'Sales Orders', CHALLAN_SCREEN = 'Sale Challans';
const ROLL_OPEN = ['free', 'booked', 'sample'];          // a roll that can go on a challan now
const MONEY_ORDER = ['amount', 'rate', 'line_amount', 'avg_cost'];
const MONEY_CHALLAN = ['amount', 'rate', 'cost_rate'];
const MONEY_ROLL = ['cost_rate'];
const OPEN_ORDER = ['open', 'part'];
const stmt = (db, sql, ...a) => db.prepare(sql).bind(...a);
// cost is for owner, accountant and viewer. A sales user never sees it (as on the invoices); a godown user sees no money at all.
const seesCost = c => c.u.role !== 'sales' && canMoney(c.u);
const hideCost = (c, rows, keys) => { if (seesCost(c)) return rows; const one = r => { const o = { ...r }; for (const k of keys) delete o[k]; return o; }; return Array.isArray(rows) ? rows.map(one) : one(rows); };
// a roll fits an order line when quality matches and colour / design match if the line names them
const lineFits = (l, r) => l.quality_id === r.quality_id && (!l.colour_id || l.colour_id === r.colour_id) && (!l.design_id || l.design_id === r.design_id);
const ROLL_SQL = `SELECT r.*, q.name AS quality_name, cl.name AS colour_name, d.design_no AS design_no, g.name AS godown_name, rk.name AS rack_name
  FROM yj_rolls r LEFT JOIN yj_qualities q ON q.id=r.quality_id LEFT JOIN yj_colours cl ON cl.id=r.colour_id LEFT JOIN yj_designs d ON d.id=r.design_id
  LEFT JOIN yj_godowns g ON g.id=r.godown_id LEFT JOIN yj_racks rk ON rk.id=r.rack_id`;

/* ---------- small checks ---------- */
async function customerOf(db, id) {
  const p = await first(db, 'SELECT * FROM yj_parties WHERE id=?', id);
  if (!p) throw err(400, 'Customer not found');
  if (!p.is_customer) throw err(400, p.name + ' is not marked as a customer. Mark it in Party Master first.');
  if (!p.active) throw err(400, p.name + ' is switched off in Party Master');
  return p;
}
// a default (customer's or order's broker): kept only while it is switched on and still a broker (YJI-01)
const activeOrNull = async (db, id) => { if (!id) return null; const p = await first(db, 'SELECT active, is_broker FROM yj_parties WHERE id=?', id); return p && p.active && p.is_broker ? id : null; };
// keep: the value the document already has (an edit may keep a party that was switched off since)
async function roleOf(db, id, col, label, keep) {
  if (!id) return null;
  const p = await first(db, 'SELECT id, name, active, ' + col + ' AS ok FROM yj_parties WHERE id=?', id);
  if (!p || !p.ok) throw err(400, label + ' is not valid (mark it in Party Master first)');
  if (!p.active && id !== keep) throw err(400, label + ' ' + p.name + ' is switched off in Party Master');
  return id;
}
// sample header status from its items: all out -> out; none out -> sold; else part
const sampleStatus = list => !list.length ? 'out' : list.every(s => s === 'out') ? 'out' : list.every(s => s !== 'out') ? 'sold' : 'part';
const remaining = l => l.qty_mtr - l.delivered_mtr;
const orderStatus = (qty, del, cur) => cur === 'cancelled' ? 'cancelled' : del <= 0 ? 'open' : del >= qty ? 'closed' : 'part';

/* ---------- reads ---------- */
const orderRows = (db, where, ...a) => all(db, `SELECT o.*, p.name AS customer_name, b.name AS broker_name,
    (SELECT COALESCE(SUM(r.mtr),0) FROM yj_rolls r WHERE r.booked_order_id=o.id AND r.status='booked') AS booked_mtr,
    (SELECT GROUP_CONCAT(q.name, ' / ') FROM yj_sales_order_lines l LEFT JOIN yj_qualities q ON q.id=l.quality_id WHERE l.order_id=o.id) AS quality_names,
    (SELECT COUNT(*) FROM yj_sale_challans sc WHERE sc.order_id=o.id AND sc.cancelled=0) AS challans
  FROM yj_sales_orders o LEFT JOIN yj_parties p ON p.id=o.customer_id LEFT JOIN yj_parties b ON b.id=o.broker_id
  WHERE ${where} ORDER BY o.date DESC, o.order_no DESC`, ...a);

// GET sales-orders?from=&to=&customer_id=  -> orders in the period with balance, booked mtr and KPI
async function listOrders(c) {
  const from = V.date(c.q, 'from'), to = V.date(c.q, 'to'), cust = V.id(c.q, 'customer_id');
  if (from && to && from > to) throw err(400, 'From date is after the To date');
  const w = ['1=1'], a = [];
  if (from) { w.push('o.date>=?'); a.push(from); } if (to) { w.push('o.date<=?'); a.push(to); } if (cust) { w.push('o.customer_id=?'); a.push(cust); }
  const rows = (await orderRows(c.db, w.join(' AND '), ...a)).map(r => ({ ...r, balance_mtr: r.qty_mtr - r.delivered_mtr, overdue: OPEN_ORDER.includes(r.status) && r.delivery_date && r.delivery_date < c.today ? 1 : 0 }));
  const open = rows.filter(r => OPEN_ORDER.includes(r.status)), wk = c.today, wkEnd = calc.addDays(c.today, 6);
  const kpi = { open: open.length, pending_mtr: open.reduce((s, r) => s + r.balance_mtr, 0), booked_mtr: open.reduce((s, r) => s + r.booked_mtr, 0),
    week: open.filter(r => r.delivery_date && r.delivery_date >= wk && r.delivery_date <= wkEnd).length, overdue: open.filter(r => r.overdue).length };
  return { rows: stripMoney(c, rows, MONEY_ORDER), kpi };
}

async function orderDetail(c) {
  const o = await mustGet(c.db, 'yj_sales_orders', c.p.id, 'Sales order');
  const head = (await orderRows(c.db, 'o.id=?', o.id))[0];
  const lines = await all(c.db, `SELECT l.*, q.name AS quality_name, cl.name AS colour_name, d.design_no AS design_no
    FROM yj_sales_order_lines l LEFT JOIN yj_qualities q ON q.id=l.quality_id LEFT JOIN yj_colours cl ON cl.id=l.colour_id LEFT JOIN yj_designs d ON d.id=l.design_id
    WHERE l.order_id=? ORDER BY l.created_at, l.id`, o.id);
  const booked = await all(c.db, ROLL_SQL + " WHERE r.booked_order_id=? AND r.status='booked' ORDER BY r.roll_no", o.id);
  // a line counts only the booked rolls that fit it (quality, and colour / design when the line names them)
  for (const l of lines) l.booked_mtr = booked.reduce((s, r) => s + (lineFits(l, r) ? r.mtr : 0), 0);
  const challans = await all(c.db, `SELECT sc.id, sc.challan_no, sc.date, sc.mtr, sc.roll_count, sc.status, sc.cancelled FROM yj_sale_challans sc WHERE sc.order_id=? ORDER BY sc.date, sc.challan_no`, o.id);
  // money is removed inside each part (order header, lines), not only at the top of the reply
  return { order: stripMoney(c, { ...head, balance_mtr: o.qty_mtr - o.delivered_mtr }, MONEY_ORDER),
    lines: stripMoney(c, lines.map(l => ({ ...l, balance_mtr: l.qty_mtr - l.delivered_mtr, line_amount: calc.amt(l.qty_mtr, l.rate) })), MONEY_ORDER),
    booked_rolls: hideCost(c, stripMoney(c, booked, MONEY_ROLL), ['cost_rate']), challans };
}

// GET sale-challans/rolls?customer_id=&order_id=&sample_id=  -> the roll picker: finish rolls free or booked to this customer (or the sample's rolls)
async function pickRolls(c) {
  const cust = V.id(c.q, 'customer_id'), sample = V.id(c.q, 'sample_id');
  let rows;
  if (sample) rows = await all(c.db, ROLL_SQL + " WHERE r.status='sample' AND r.id IN (SELECT roll_id FROM yj_sample_items WHERE sample_id=? AND status='out') ORDER BY r.roll_no LIMIT 2000", sample);
  else rows = await all(c.db, ROLL_SQL + " WHERE r.status IN ('free','booked') AND (r.booked_party_id IS NULL OR r.booked_party_id=?) ORDER BY r.roll_no LIMIT 2000", cust || '');
  return { rows: hideCost(c, stripMoney(c, rows.map(r => ({ ...r, age: r.finish_date ? calc.daysBetween(r.finish_date, c.today) : 0 })), MONEY_ROLL), ['cost_rate']) };
}

async function listChallans(c) {
  const from = V.date(c.q, 'from'), to = V.date(c.q, 'to'), cust = V.id(c.q, 'customer_id'), st = c.q.status || '', s = await c.settings();
  if (from && to && from > to) throw err(400, 'From date is after the To date');
  const w = ['1=1'], a = [];
  if (from) { w.push('sc.date>=?'); a.push(from); } if (to) { w.push('sc.date<=?'); a.push(to); } if (cust) { w.push('sc.customer_id=?'); a.push(cust); }
  if (st === 'unbilled' || st === 'billed') { w.push('sc.status=? AND sc.cancelled=0'); a.push(st); }
  const [all_, live] = await Promise.all([all(c.db, `SELECT sc.*, p.name AS customer_name, b.name AS broker_name, t.name AS transport_name, o.order_no AS order_no
    FROM yj_sale_challans sc LEFT JOIN yj_parties p ON p.id=sc.customer_id LEFT JOIN yj_parties b ON b.id=sc.broker_id LEFT JOIN yj_parties t ON t.id=sc.transport_id
    LEFT JOIN yj_sales_orders o ON o.id=sc.order_id WHERE ${w.join(' AND ')} ORDER BY sc.date DESC, sc.challan_no DESC LIMIT 3000`, ...a),
    all(c.db, "SELECT date, status, mtr, amount, cancelled FROM yj_sale_challans WHERE cancelled=0")]);
  const rows = all_.map(r => ({ ...r, status_label: r.cancelled ? 'Cancelled' : r.status === 'billed' ? 'Billed' : 'Unbilled',
    old_unbilled: !r.cancelled && r.status === 'unbilled' && r.date <= calc.addDays(c.today, -s.unbilled_alert_days) ? 1 : 0 }));
  const unb = live.filter(r => r.status === 'unbilled');
  const kpi = { today: live.filter(r => r.date === c.today).length, unbilled: unb.length, unbilled_mtr: unb.reduce((x, r) => x + r.mtr, 0), unbilled_amount: unb.reduce((x, r) => x + r.amount, 0),
    old_unbilled: unb.filter(r => r.date <= calc.addDays(c.today, -s.unbilled_alert_days)).length, alert_days: s.unbilled_alert_days };
  if (!canMoney(c.u)) delete kpi.unbilled_amount;  // the Rs total is money: not for a godown user
  return { rows: stripMoney(c, rows, MONEY_CHALLAN), kpi };
}

async function challanDetail(c) {
  const ch = await mustGet(c.db, 'yj_sale_challans', c.p.id, 'Sale challan');
  const cust = await first(c.db, 'SELECT * FROM yj_parties WHERE id=?', ch.customer_id);
  const items = await all(c.db, `SELECT i.*, r.roll_no AS roll_no, r.barcode AS barcode, q.name AS quality_name, cl.name AS colour_name, d.design_no AS design_no
    FROM yj_sale_challan_items i LEFT JOIN yj_rolls r ON r.id=i.roll_id LEFT JOIN yj_qualities q ON q.id=i.quality_id LEFT JOIN yj_colours cl ON cl.id=i.colour_id LEFT JOIN yj_designs d ON d.id=i.design_id
    WHERE i.challan_id=? ORDER BY r.roll_no`, ch.id);
  const order = ch.order_id ? await first(c.db, 'SELECT id, order_no FROM yj_sales_orders WHERE id=?', ch.order_id) : null;
  const transport = ch.transport_id ? await first(c.db, 'SELECT name FROM yj_parties WHERE id=?', ch.transport_id) : null;
  const broker = ch.broker_id ? await first(c.db, 'SELECT name FROM yj_parties WHERE id=?', ch.broker_id) : null;
  const s = await c.settings();
  const eway_needed = !ch.cancelled && ch.amount > s.eway_limit && !ch.eway_no ? 1 : 0;
  const head = { ...ch, customer_name: cust ? cust.name : '', customer_phone: cust ? cust.phone : '', customer_gstin: cust ? cust.gstin : '', customer_state: cust ? cust.state : '',
    order_no: order ? order.order_no : null, transport_name: transport ? transport.name : null, broker_name: broker ? broker.name : null, eway_needed,
    status_label: ch.cancelled ? 'Cancelled' : ch.status === 'billed' ? 'Billed' : 'Unbilled' };
  return { challan: stripMoney(c, head, MONEY_CHALLAN), items: hideCost(c, stripMoney(c, items, MONEY_CHALLAN.concat(['cost_rate'])), ['cost_rate']) };
}

/* ---------- the shared save: builds ONE batch for create and for edit ---------- */
// stock stage a roll leaves: sample rolls leave 'sample', everything else leaves 'finish'
async function fromStages(db, docId) {
  const m = await all(db, "SELECT item_id, from_stage FROM yj_stock_moves WHERE doc_type='sale_challan' AND doc_id=?", docId);
  return new Map(m.map(x => [x.item_id, x.from_stage]));
}
// statements that undo one challan's effects: stock, roll status, sample items, order delivered
async function undoStatements(c, ch, oldItems, mode) {
  const st = [], stages = await fromStages(c.db, ch.id), rollIds = oldItems.map(i => i.roll_id);
  const rolls = rollIds.length ? await allIn(c.db, 'SELECT * FROM yj_rolls WHERE id IN (??)', rollIds) : [];
  for (const r of rolls) {
    const back = stages.get(r.id) === 'sample' ? 'sample' : (r.booked_order_id ? 'booked' : 'free');
    st.push(upd(c, 'yj_rolls', r.id, { status: back, sale_challan_id: null }));
  }
  st.push(unmove(c, 'sale_challan', ch.id));
  return { st, rolls };
}
async function sampleEffects(db, ch) {  // sample items sold on this challan (to restore) + their sample ids
  return all(db, 'SELECT * FROM yj_sample_items WHERE sale_challan_id=?', ch.id);
}

async function saveChallan(c, mode, old, b) {
  const db = c.db, s = await c.settings();
  const date = V.date(b, 'date', { req: true, label: 'Challan date' });
  const customer = await customerOf(db, V.id(b, 'customer_id', { req: true, label: 'Customer' }));
  const orderId = V.id(b, 'order_id', { label: 'Sales order' });
  const transportId = await roleOf(db, V.id(b, 'transport_id'), 'is_transport', 'Transport', old ? old.transport_id : null);
  const brokerIn = V.id(b, 'broker_id');
  const shipTo = V.str(b, 'ship_to', { max: 200, label: 'Ship-to' }), lr = V.str(b, 'lr_no', { max: 40, label: 'LR No' }), vehicle = V.str(b, 'vehicle', { max: 40 });
  const eway = V.str(b, 'eway_no', { max: 40, label: 'E-way Bill No' }), remarks = V.str(b, 'remarks', { max: 300 });
  if (eway && !/^[0-9]{12}$/.test(eway)) throw err(400, 'E-way Bill No must be 12 digits');
  const raw = V.arr(b, 'items', { req: true, max: 300, label: 'Rolls' });
  await checkLock(c, date); if (old) await checkLock(c, old.date);

  let order = null, lines = [];
  if (orderId) {
    order = await mustGet(db, 'yj_sales_orders', orderId, 'Sales order');
    if (order.customer_id !== customer.id) throw err(400, 'This order belongs to another customer');
    const ownClosed = !!old && old.order_id === order.id && order.status === 'closed';  // editing the challan that closed it
    if (!OPEN_ORDER.includes(order.status) && !ownClosed) throw err(400, 'This order is ' + order.status + ' and takes no more challans');
    // YJ4-002: a challan can not be dated before the order it is made on (same day is fine)
    if (date < order.date) throw err(400, 'Challan date can not be before the order (' + calc.dmy(order.date) + ')');
    lines = await all(db, 'SELECT * FROM yj_sales_order_lines WHERE order_id=? ORDER BY created_at, id', order.id);
  }
  // the customer's default broker is only a default: a switched-off one is dropped, not refused
  // the order's broker is a default too (YJI-01): dropped when it is switched off or no longer a broker
  const orderBroker = order && order.broker_id ? await activeOrNull(db, order.broker_id) : null;
  const brokerDefault = brokerIn || orderBroker ? null : await activeOrNull(db, customer.broker_id);
  const broker = await roleOf(db, brokerIn || orderBroker || brokerDefault, 'is_broker', 'Broker', old ? old.broker_id : null);

  // the rows the user picked: unique rolls, each with its rate when there is no order
  const seen = new Set(), items = [];
  for (const it of raw) {
    const roll_id = V.id(it, 'roll_id', { req: true, label: 'Roll' });
    if (seen.has(roll_id)) throw err(400, 'A roll is picked twice');
    // no rate given (a godown user does not see the rates) keeps the rate the roll had on this challan
    seen.add(roll_id); items.push({ roll_id, rate: it.rate == null || it.rate === '' ? null : V.int(it, 'rate', { max: 100000000, label: 'Rate' }) });
  }
  const rolls = await allIn(db, 'SELECT * FROM yj_rolls WHERE id IN (??)', items.map(i => i.roll_id));
  const byId = new Map(rolls.map(r => [r.id, r]));
  const oldItems = old ? await all(db, 'SELECT * FROM yj_sale_challan_items WHERE challan_id=?', old.id) : [];
  const oldRateBy = new Map(oldItems.map(i => [i.roll_id, i.rate]));
  const oldMtrByLine = new Map(); for (const i of oldItems) if (i.order_line_id) oldMtrByLine.set(i.order_line_id, (oldMtrByLine.get(i.order_line_id) || 0) + i.mtr);
  const consumed = new Map(), lineDelta = new Map(), warnings = [], saved = [], sampleTouch = new Map(); // sampleTouch: item id -> new status
  let mtr = 0, amount = 0;

  for (const it of items) {
    const r = byId.get(it.roll_id);
    if (!r) throw err(400, 'Roll ' + it.roll_id + ' is not in the books');
    const mine = old && r.status === 'sold' && r.sale_challan_id === old.id;
    if (!ROLL_OPEN.includes(r.status) && !mine) throw err(409, 'Roll ' + r.roll_no + ' is ' + (r.status === 'sold' ? 'already sold' : 'not in finish stock (' + r.status + ')'));
    if (r.status === 'booked' && r.booked_party_id && r.booked_party_id !== customer.id) throw err(409, 'Roll ' + r.roll_no + ' is booked for another customer');
    if (r.status === 'booked' && r.booked_order_id && (!order || r.booked_order_id !== order.id)) {
      const bo = await first(db, 'SELECT status FROM yj_sales_orders WHERE id=?', r.booked_order_id);
      if (bo && OPEN_ORDER.includes(bo.status)) throw err(409, 'Roll ' + r.roll_no + ' is booked for another order. Pick a free roll or the same order');
    }
    if (!(r.mtr > 0)) throw err(400, 'Roll ' + r.roll_no + ' has no metres');
    // sample roll: must be an open sample item (or the one this challan already sold)
    let from = 'finish', sampleItem = null;
    if (r.status === 'sample' || (mine && (await stagesHasSample(db, old.id, r.id)))) {
      from = 'sample';
      sampleItem = await first(db, "SELECT * FROM yj_sample_items WHERE roll_id=? AND (status='out' OR sale_challan_id=?) ORDER BY created_at DESC LIMIT 1", r.id, old ? old.id : '');
      if (!sampleItem) throw err(409, 'Roll ' + r.roll_no + ' is not an open sample any more');
      if (b.sample_id && sampleItem.sample_id !== b.sample_id) throw err(400, 'Roll ' + r.roll_no + ' belongs to another sample');
    }
    let rate = it.rate != null ? it.rate : oldRateBy.get(r.id), orderLine = null;
    if (order) {
      const cands = lines.filter(l => l.quality_id === r.quality_id && (!l.colour_id || l.colour_id === r.colour_id) && (!l.design_id || l.design_id === r.design_id));
      orderLine = cands.find(l => remaining(l) + (oldMtrByLine.get(l.id) || 0) - (consumed.get(l.id) || 0) >= r.mtr) || null;
      if (!orderLine) throw err(400, 'Roll ' + r.roll_no + ' does not fit this order (quality, colour, design or order quantity)');
      consumed.set(orderLine.id, (consumed.get(orderLine.id) || 0) + r.mtr);
      rate = orderLine.rate;
      lineDelta.set(orderLine.id, (lineDelta.get(orderLine.id) || 0) + r.mtr);
    } else if (!rate) throw err(400, 'Rate is needed for roll ' + r.roll_no);
    if (rate < r.cost_rate) warnings.push('Rate is below cost on roll ' + r.roll_no + (seesCost(c) ? ': rate Rs ' + calc.fmtRate(rate) + ', cost Rs ' + calc.fmtRate(r.cost_rate) : '') + '. Owner to check.');
    const amt = calc.amt(r.mtr, rate);
    mtr += r.mtr; amount += amt;
    saved.push({ r, rate, orderLine, from, sampleItem, amt });
  }
  // quantities that were already delivered on the order, minus this challan's old rows, plus the new rows: must fit
  if (order) for (const l of lines) { const d = lineDelta.get(l.id) || 0; if (d && remaining(l) + (oldMtrByLine.get(l.id) || 0) < d) throw err(400, 'Order quantity crossed on ' + (l.quality_id || 'a line')); }

  const cr = await creditCheck(c, customer.id, amount, date);
  if (!cr.ok) { if (cr.mode === 'block') throw err(409, cr.reasons.join('. ')); warnings.push(...cr.reasons); }
  if (amount > s.eway_limit && !eway) warnings.push('Challan above Rs ' + calc.fmtRs(s.eway_limit) + ': E-way Bill No is needed before the goods leave');

  const header = { date, customer_id: customer.id, ship_to: shipTo || null, order_id: order ? order.id : null, transport_id: transportId, lr_no: lr || null, vehicle: vehicle || null,
    broker_id: broker, eway_no: eway || null, remarks: remarks || null, roll_count: saved.length, mtr, amount, status: 'unbilled' };
  return { date, customer, order, lines, header, saved, warnings, amount, mtr, oldItems, lineDelta, oldMtrByLine };
}
// true when this roll was a sample roll when the challan sold it (the stock move says so)
async function stagesHasSample(db, docId, rollId) {
  const m = await first(db, "SELECT from_stage FROM yj_stock_moves WHERE doc_type='sale_challan' AND doc_id=? AND item_id=?", docId, rollId);
  return !!m && m.from_stage === 'sample';
}

// writes: one batch
async function commit(c, p, id, number, old) {
  const st = [], ids = { sample: new Map() };
  const sampleRows = new Map();
  // 1 undo (edit / cancel): stock, rolls, sample items, order delivered
  if (old) {
    const u = await undoStatements(c, old, p.oldItems, 'edit');
    st.push(u.st);
    st.push(stmt(c.db, 'DELETE FROM yj_sale_challan_items WHERE challan_id=?', old.id));
    for (const si of await sampleEffects(c.db, old)) { st.push(upd(c, 'yj_sample_items', si.id, { status: 'out', closed_date: null, sale_challan_id: null })); sampleRows.set(si.id, { sample_id: si.sample_id, status: 'out' }); }
  }
  // 2 header and the new rows
  if (!old) {
    st.push(ins(c, 'yj_sale_challans', { id, challan_no: number, ...p.header }));
  } else {
    st.push(upd(c, 'yj_sale_challans', id, { ...p.header, challan_no: old.challan_no }));
  }
  for (const x of p.saved) {
    const iid = newId('sci');
    st.push(stmt(c.db, `INSERT INTO yj_sale_challan_items (id, challan_id, roll_id, quality_id, colour_id, design_id, mtr, rate, cost_rate, order_line_id, returned_mtr, created_by, created_at, updated_by, updated_at)
      VALUES (?,?,(SELECT CASE WHEN status IN ('free','booked','sample') THEN id END FROM yj_rolls WHERE id=?),?,?,?,?,?,?,?,0,?,?,?,?)`,
      iid, id, x.r.id, x.r.quality_id, x.r.colour_id, x.r.design_id, x.r.mtr, x.rate, x.r.cost_rate, x.orderLine ? x.orderLine.id : null, c.u.id, c.now, c.u.id, c.now));
    st.push(move(c, { date: p.date, item_type: 'roll', item_id: x.r.id, from: x.from, to: 'sold', mtr: x.r.mtr, quality_id: x.r.quality_id, party_id: p.customer.id,
      ref_type: 'sale_challan', ref_id: id, doc_type: 'sale_challan', doc_id: id, doc_no: number }));
    st.push(upd(c, 'yj_rolls', x.r.id, { status: 'sold', sale_challan_id: id, booked_order_id: x.r.booked_order_id, booked_party_id: x.r.booked_party_id }));
    if (x.sampleItem) {
      st.push(upd(c, 'yj_sample_items', x.sampleItem.id, { status: 'sold', closed_date: p.date, sale_challan_id: id }));
      sampleRows.set(x.sampleItem.id, { sample_id: x.sampleItem.sample_id, status: 'sold' });
    }
  }
  // 3 sample headers: recount from all their items after this change
  const sids = [...new Set([...sampleRows.values()].map(v => v.sample_id))];
  for (const sid of sids) {
    const its = await all(c.db, 'SELECT id, status FROM yj_sample_items WHERE sample_id=?', sid);
    const stat = its.map(i => sampleRows.has(i.id) ? sampleRows.get(i.id).status : i.status);
    st.push(upd(c, 'yj_samples', sid, { status: sampleStatus(stat) }));
  }
  // 4a the order this challan was on before the edit: its metres come back when the challan moves to another order or none
  if (old && old.order_id && (!p.order || p.order.id !== old.order_id)) {
    const oo = await first(c.db, 'SELECT * FROM yj_sales_orders WHERE id=?', old.order_id);
    if (oo) {
      const back = [...p.oldMtrByLine.values()].reduce((s, m) => s + m, 0);
      for (const l of await all(c.db, 'SELECT * FROM yj_sales_order_lines WHERE order_id=?', oo.id)) {
        const m = p.oldMtrByLine.get(l.id) || 0;
        if (m) st.push(upd(c, 'yj_sales_order_lines', l.id, { delivered_mtr: l.delivered_mtr - m }));
      }
      const tot = oo.delivered_mtr - back;
      st.push(upd(c, 'yj_sales_orders', oo.id, { delivered_mtr: tot, status: orderStatus(oo.qty_mtr, tot, oo.status) }));
    }
  }
  // 4 order delivered
  if (p.order) {
    const deltaPerLine = new Map(p.lineDelta), oldPer = p.oldMtrByLine;
    for (const l of p.lines) {
      const d = (deltaPerLine.get(l.id) || 0) - (oldPer.get(l.id) || 0);
      if (d) st.push(upd(c, 'yj_sales_order_lines', l.id, { delivered_mtr: l.delivered_mtr + d }));
    }
    const tot = p.lines.reduce((s, l) => s + l.delivered_mtr + ((deltaPerLine.get(l.id) || 0) - (oldPer.get(l.id) || 0)), 0);
    st.push(upd(c, 'yj_sales_orders', p.order.id, { delivered_mtr: tot, status: orderStatus(p.order.qty_mtr, tot, p.order.status) }));
  }
  st.push(audit(c, { action: old ? 'edit' : 'add', screen: CHALLAN_SCREEN, tbl: 'yj_sale_challans', row_id: id, doc_no: number }));
  return st;
}

/* ---------- routes: challans ---------- */
async function createChallan(c) {
  need(c, 'owner', 'accountant', 'sales', 'godown');
  const p = await saveChallan(c, 'create', null, c.body);
  const id = newId('sc');
  let no;
  try {
    const r = await withNo(c, 'sale_challan', p.date, async n => { no = n; return commit(c, p, id, n, null); });
    no = r.no;
  } catch (e) { if (/NOT NULL|constraint/i.test(String(e && e.message))) throw err(409, 'A roll on this challan was just sold or booked by someone else. Reload and pick again.'); throw e; }
  return { id, challan_no: no, warnings: p.warnings, ...(canMoney(c.u) ? { amount: p.amount } : {}), mtr: p.mtr };
}
async function editChallan(c) {
  need(c, 'owner', 'accountant', 'sales', 'godown');
  const old = await mustGet(c.db, 'yj_sale_challans', c.p.id, 'Sale challan');
  if (old.cancelled) throw err(409, 'This challan is cancelled');
  if (old.status === 'billed' || old.invoice_id) throw err(409, 'This challan is billed. Cancel the invoice before you change it.');
  // YJS4-004: an edit made on an old copy (another user changed the challan since) is refused, not saved over it
  if (c.body.updated_at != null && Number(c.body.updated_at) !== old.updated_at) throw err(409, 'This challan was changed by someone else. Open it again.');
  const p = await saveChallan(c, 'edit', old, c.body);
  try { await batch(c.db, await commit(c, p, old.id, old.challan_no, old)); }
  catch (e) { if (/NOT NULL|constraint/i.test(String(e && e.message))) throw err(409, 'A roll on this challan was just sold or booked by someone else. Reload and try again.'); throw e; }
  return { id: old.id, challan_no: old.challan_no, warnings: p.warnings, ...(canMoney(c.u) ? { amount: p.amount } : {}), mtr: p.mtr };
}
async function cancelChallan(c) {
  need(c, 'owner', 'accountant', 'sales', 'godown');
  const ch = await mustGet(c.db, 'yj_sale_challans', c.p.id, 'Sale challan');
  if (ch.cancelled) throw err(409, 'This challan is already cancelled');
  if (ch.status === 'billed' || ch.invoice_id) throw err(409, 'This challan is billed. Cancel the invoice first.');
  await checkLock(c, ch.date);
  const items = await all(c.db, 'SELECT * FROM yj_sale_challan_items WHERE challan_id=?', ch.id);
  const lines = ch.order_id ? await all(c.db, 'SELECT * FROM yj_sales_order_lines WHERE order_id=?', ch.order_id) : [];
  const order = ch.order_id ? await mustGet(c.db, 'yj_sales_orders', ch.order_id, 'Sales order') : null;
  const oldPer = new Map(); for (const i of items) if (i.order_line_id) oldPer.set(i.order_line_id, (oldPer.get(i.order_line_id) || 0) + i.mtr);
  const u = await undoStatements(c, ch, items, 'cancel');
  const st = [u.st];
  for (const si of await sampleEffects(c.db, ch)) st.push(upd(c, 'yj_sample_items', si.id, { status: 'out', closed_date: null, sale_challan_id: null }));
  for (const si of await sampleEffects(c.db, ch)) { const its = await all(c.db, 'SELECT id, status FROM yj_sample_items WHERE sample_id=?', si.sample_id);
    const stat = its.map(i => i.id === si.id || (i.sale_challan_id === ch.id) ? 'out' : i.status); st.push(upd(c, 'yj_samples', si.sample_id, { status: sampleStatus(stat) })); }
  if (order) {
    for (const l of lines) if (oldPer.get(l.id)) st.push(upd(c, 'yj_sales_order_lines', l.id, { delivered_mtr: l.delivered_mtr - oldPer.get(l.id) }));
    const tot = order.delivered_mtr - items.reduce((s, i) => s + (i.order_line_id ? i.mtr : 0), 0);
    st.push(upd(c, 'yj_sales_orders', order.id, { delivered_mtr: tot, status: orderStatus(order.qty_mtr, tot, order.status) }));
  }
  st.push(upd(c, 'yj_sale_challans', ch.id, { cancelled: 1 }));
  st.push(audit(c, { action: 'cancel', screen: CHALLAN_SCREEN, tbl: 'yj_sale_challans', row_id: ch.id, doc_no: ch.challan_no }));
  await batch(c.db, st);
  return { ok: true };
}

/* ---------- routes: orders ---------- */
// before: the lines the order has now (an edit may keep a quality / colour / design that was switched off since)
async function orderLinesFrom(c, b, before = []) {
  const raw = V.arr(b, 'lines', { req: true, max: 60, label: 'Order lines' }), out = [];
  const kept = (k, id) => before.some(x => x[k] === id);
  // a master id must exist; a switched-off one is refused unless this order already has it
  const master = async (sql, id, k, label) => {
    const m = await first(c.db, sql, id);
    if (!m) throw err(400, label + ' not found');
    if (!m.active && !kept(k, id)) throw err(400, label + ' is switched off in the masters');
  };
  for (const l of raw) {
    const quality_id = V.id(l, 'quality_id', { req: true, label: 'Quality' });
    await master('SELECT id, active FROM yj_qualities WHERE id=?', quality_id, 'quality_id', 'Quality');
    const colour_id = V.id(l, 'colour_id'), design_id = V.id(l, 'design_id');
    if (colour_id) await master('SELECT id, active FROM yj_colours WHERE id=?', colour_id, 'colour_id', 'Colour');
    if (design_id) await master('SELECT id, active FROM yj_designs WHERE id=?', design_id, 'design_id', 'Design');
    out.push({ quality_id, colour_id, design_id,
      qty_mtr: V.int(l, 'qty_mtr', { req: true, min: 1, label: 'Quantity (mtr)' }), rate: V.int(l, 'rate', { req: true, min: 1, label: 'Rate' }) });
  }
  return out;
}
async function orderWarnings(c, lines) {  // rate below the average cost of free rolls of the same quality (owner warning)
  const w = [];
  for (const l of lines) {
    const r = await first(c.db, "SELECT AVG(cost_rate) AS cost FROM yj_rolls WHERE status IN ('free','booked') AND quality_id=?", l.quality_id);
    // the figures are for the owner, accountant and viewer only; the flag itself goes to everyone who can save an order
    if (r && r.cost && l.rate < r.cost) w.push(seesCost(c) ? 'Rate Rs ' + calc.fmtRate(l.rate) + ' is below the cost of the stock (about Rs ' + calc.fmtRate(Math.round(r.cost)) + ' per mtr). Owner to check.' : 'Rate is below the cost of the stock. Owner to check.');
  }
  return w;
}
async function createOrder(c) {
  need(c, 'owner', 'accountant', 'sales');
  const b = c.body, date = V.date(b, 'date', { req: true, label: 'Order date' });
  const customer = await customerOf(c.db, V.id(b, 'customer_id', { req: true, label: 'Customer' }));
  const broker = await roleOf(c.db, V.id(b, 'broker_id') || await activeOrNull(c.db, customer.broker_id), 'is_broker', 'Broker', null);
  const delivery = V.date(b, 'delivery_date'), remarks = V.str(b, 'remarks', { max: 300 });
  if (delivery && delivery < date) throw err(400, 'Delivery date is before the order date');
  const lines = await orderLinesFrom(c, b);
  await checkLock(c, date);
  const amount = lines.reduce((s, l) => s + calc.amt(l.qty_mtr, l.rate), 0), qty = lines.reduce((s, l) => s + l.qty_mtr, 0);
  const warnings = await orderWarnings(c, lines);
  const id = newId('so');
  const r = await withNo(c, 'sales_order', date, async no => [
    ins(c, 'yj_sales_orders', { id, order_no: no, date, customer_id: customer.id, broker_id: broker, delivery_date: delivery || null, credit_days: customer.credit_days || 0,
      interest_bp: customer.interest_on ? customer.interest_bp || 0 : 0, remarks: remarks || null, qty_mtr: qty, delivered_mtr: 0, amount, status: 'open' }),
    lines.map(l => ins(c, 'yj_sales_order_lines', { id: newId('sol'), order_id: id, quality_id: l.quality_id, colour_id: l.colour_id, design_id: l.design_id, qty_mtr: l.qty_mtr, rate: l.rate, delivered_mtr: 0 })),
    audit(c, { action: 'add', screen: ORDER_SCREEN, tbl: 'yj_sales_orders', row_id: id, doc_no: no })]);
  return { id, order_no: r.no, warnings };
}
async function editOrder(c) {
  need(c, 'owner', 'accountant', 'sales');
  const o = await mustGet(c.db, 'yj_sales_orders', c.p.id, 'Sales order');
  if (!OPEN_ORDER.includes(o.status)) throw err(409, 'Only an open order can be changed');
  const b = c.body, date = o.date;
  // YJS4-003: an edit made on an old copy (another user changed the order since) is refused, not saved over it
  if (b.updated_at != null && Number(b.updated_at) !== o.updated_at) throw err(409, 'This order was changed by someone else. Open it again.');
  // the customer is fixed once the order is made (the bookings and the rate are for that customer)
  if (b.customer_id != null && String(b.customer_id) !== o.customer_id) throw err(400, 'The customer of an order can not be changed: make a new order for the other customer');
  await checkLock(c, date);
  const broker = await roleOf(c.db, V.id(b, 'broker_id') || null, 'is_broker', 'Broker', o.broker_id);
  const delivery = V.date(b, 'delivery_date'), remarks = V.str(b, 'remarks', { max: 300 });
  if (delivery && delivery < date) throw err(400, 'Delivery date is before the order date');
  const st = [upd(c, 'yj_sales_orders', o.id, { broker_id: broker, delivery_date: delivery || null, remarks: remarks || null })];
  let warnings = [];
  if (b.lines != null) {
    if (o.delivered_mtr > 0) throw err(409, 'Lines cannot change after a challan is made. Change the delivery date or remarks only.');
    const lines = await orderLinesFrom(c, b, await all(c.db, 'SELECT quality_id, colour_id, design_id FROM yj_sales_order_lines WHERE order_id=?', o.id));
    // rolls already booked on this order must still fit the new lines, and the new quantity must cover them
    const bookedRolls = await all(c.db, "SELECT * FROM yj_rolls WHERE booked_order_id=? AND status='booked'", o.id);
    for (const r of bookedRolls) if (!lines.some(l => lineFits(l, r))) throw err(409, 'Roll ' + r.roll_no + ' is booked on this order for a quality, colour or design that is no longer in it. Unbook it first');
    const bookedMtr = bookedRolls.reduce((s, r) => s + r.mtr, 0), newQty = lines.reduce((s, l) => s + l.qty_mtr, 0);
    if (newQty < bookedMtr) throw err(400, 'Order quantity is less than the metres already booked (' + calc.fmtMtr(bookedMtr) + ' mtr). Unbook rolls first');
    warnings = await orderWarnings(c, lines);
    st.push(stmt(c.db, 'DELETE FROM yj_sales_order_lines WHERE order_id=?', o.id));
    st.push(lines.map(l => ins(c, 'yj_sales_order_lines', { id: newId('sol'), order_id: o.id, quality_id: l.quality_id, colour_id: l.colour_id, design_id: l.design_id, qty_mtr: l.qty_mtr, rate: l.rate, delivered_mtr: 0 })));
    const qty = lines.reduce((s, l) => s + l.qty_mtr, 0), amount = lines.reduce((s, l) => s + calc.amt(l.qty_mtr, l.rate), 0);
    st.push(upd(c, 'yj_sales_orders', o.id, { qty_mtr: qty, amount }));
  }
  st.push(audit(c, { action: 'edit', screen: ORDER_SCREEN, tbl: 'yj_sales_orders', row_id: o.id, doc_no: o.order_no }));
  await batch(c.db, st);
  return { id: o.id, warnings };
}
async function bookRolls(c) {
  need(c, 'owner', 'accountant', 'sales');
  const o = await mustGet(c.db, 'yj_sales_orders', c.p.id, 'Sales order');
  if (!OPEN_ORDER.includes(o.status)) throw err(409, 'This order is ' + o.status);
  const ids = V.arr(c.body, 'roll_ids', { req: true, max: 300, label: 'Rolls' }).map(x => V.id({ x }, 'x', { req: true, label: 'Roll' }));
  const rolls = await allIn(c.db, 'SELECT * FROM yj_rolls WHERE id IN (??)', ids);
  if (rolls.length !== new Set(ids).size) throw err(400, 'Some rolls are not in the books');
  const lines = await all(c.db, 'SELECT * FROM yj_sales_order_lines WHERE order_id=?', o.id);
  const booked = await first(c.db, "SELECT COALESCE(SUM(mtr),0) AS m FROM yj_rolls WHERE booked_order_id=? AND status='booked'", o.id);
  let add = 0; const st = [];
  for (const r of rolls) {
    if (r.status === 'booked' && r.booked_order_id === o.id) continue;
    if (r.status !== 'free') throw err(409, 'Roll ' + r.roll_no + ' is ' + r.status + ', not free');
    if (!lines.some(l => l.quality_id === r.quality_id && (!l.colour_id || l.colour_id === r.colour_id) && (!l.design_id || l.design_id === r.design_id))) throw err(400, 'Roll ' + r.roll_no + ' is not in this order (quality / colour / design)');
    add += r.mtr;
  }
  const total = lines.reduce((s, l) => s + l.qty_mtr, 0);
  if (o.delivered_mtr + booked.m + add > total) throw err(400, 'More metres than the order quantity: order ' + calc.fmtMtr(total) + ' mtr, booked ' + calc.fmtMtr(booked.m + add) + ' mtr');
  for (const r of rolls) if (!(r.status === 'booked' && r.booked_order_id === o.id)) st.push(upd(c, 'yj_rolls', r.id, { status: 'booked', booked_order_id: o.id, booked_party_id: o.customer_id }, "status='free'"));
  st.push(audit(c, { action: 'edit', screen: ORDER_SCREEN, tbl: 'yj_sales_orders', row_id: o.id, doc_no: o.order_no, note: 'book ' + ids.length + ' roll(s)' }));
  await batch(c.db, st);
  return { ok: true, booked_mtr: booked.m + add };
}
async function unbookRolls(c) {
  need(c, 'owner', 'accountant', 'sales');
  const o = await mustGet(c.db, 'yj_sales_orders', c.p.id, 'Sales order');
  const ids = V.arr(c.body, 'roll_ids', { req: true, max: 300, label: 'Rolls' }).map(x => V.id({ x }, 'x', { req: true, label: 'Roll' }));
  const rolls = await allIn(c.db, 'SELECT * FROM yj_rolls WHERE id IN (??)', ids);
  const st = rolls.filter(r => r.status === 'booked' && r.booked_order_id === o.id)
    .map(r => upd(c, 'yj_rolls', r.id, { status: 'free', booked_order_id: null, booked_party_id: null }, "status='booked'"));
  if (!st.length) throw err(400, 'None of these rolls is booked to this order');
  st.push(audit(c, { action: 'edit', screen: ORDER_SCREEN, tbl: 'yj_sales_orders', row_id: o.id, doc_no: o.order_no, note: 'unbook ' + st.length + ' roll(s)' }));
  await batch(c.db, st);
  return { ok: true };
}
async function cancelOrder(c) {
  need(c, 'owner', 'accountant', 'sales');
  const o = await mustGet(c.db, 'yj_sales_orders', c.p.id, 'Sales order');
  if (o.status === 'cancelled') throw err(409, 'Already cancelled');
  if (o.delivered_mtr > 0) throw err(409, 'Some metres are already delivered. Cancel the challans first, or close the order.');
  const booked = await all(c.db, "SELECT id FROM yj_rolls WHERE booked_order_id=? AND status='booked'", o.id);
  const st = booked.map(r => upd(c, 'yj_rolls', r.id, { status: 'free', booked_order_id: null, booked_party_id: null }, "status='booked'"));
  st.push(upd(c, 'yj_sales_orders', o.id, { status: 'cancelled' }));
  st.push(audit(c, { action: 'cancel', screen: ORDER_SCREEN, tbl: 'yj_sales_orders', row_id: o.id, doc_no: o.order_no }));
  await batch(c.db, st);
  return { ok: true, released: booked.length };
}

export const routes = [
  ['GET', 'sales-orders', listOrders],
  ['POST', 'sales-orders', createOrder, { roles: ['owner', 'accountant', 'sales'] }],
  ['GET', 'sales-orders/:id', orderDetail],
  ['PUT', 'sales-orders/:id', editOrder, { roles: ['owner', 'accountant', 'sales'] }],
  ['POST', 'sales-orders/:id/book', bookRolls, { roles: ['owner', 'accountant', 'sales'] }],
  ['POST', 'sales-orders/:id/unbook', unbookRolls, { roles: ['owner', 'accountant', 'sales'] }],
  ['POST', 'sales-orders/:id/cancel', cancelOrder, { roles: ['owner', 'accountant', 'sales'] }],
  ['GET', 'sale-challans', listChallans],
  ['GET', 'sale-challans/rolls', pickRolls],
  ['POST', 'sale-challans', createChallan, { roles: ['owner', 'accountant', 'sales', 'godown'] }],
  ['GET', 'sale-challans/:id', challanDetail],
  ['PUT', 'sale-challans/:id', editChallan, { roles: ['owner', 'accountant', 'sales', 'godown'] }],
  ['POST', 'sale-challans/:id/cancel', cancelChallan, { roles: ['owner', 'accountant', 'sales', 'godown'] }]
];
