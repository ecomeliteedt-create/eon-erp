// YM1 / YM3: a user without the money right (godown role, or a role with Yamuna Ji ticks but no "See rates & amounts")
// gets no rupee column, total or card from any report, and no amount from any list or export. Made-up data only.
// Run: node tests/yj-ym-1-3.test.mjs
import { makeYj, core, test, eq, ok, done, TODAY } from './yj-harness.mjs';
const { ROUTES } = await import('../yj/index.js');
const { RULES, YJR, refuse } = await import('../yj/perm.js');
const { REPORT_DEFS } = await import('../yj/srv/reports.js');

const yj = await makeYj();
const { app, api, S } = yj;
const FROM = '2026-04-01';
// ---- made-up business: purchase, mill, finish stock, order, challan, invoice, receipt ----
const lot = await yj.fx.lot({ weaver_id: S.weaverA, rate: 7777, tps: [120000, 110000] });
await yj.fx.lot({ weaver_id: S.weaverB, rate: 6543, tps: [90000] });
await yj.fx.millChallan({ lot });
await yj.fx.purchaseBill({ type: 'grey', party_id: S.weaverA, taxable: 17885100, date: TODAY });
const rolls = await yj.fx.rolls({ count: 3, mtr: 50000 });
const so = await api('POST', 'orders', { date: TODAY, customer_id: S.custX, items: [{ quality_id: S.q1, qty: 500000, rate: 12345 }] });
const ch = await api('POST', 'sale-challans', { date: TODAY, customer_id: S.custX, items: [{ roll_id: rolls[0].id, rate: 12345 }] });
const inv = await api('POST', 'invoices', { challan_ids: [ch.body.id], date: TODAY });
if (inv.status !== 200) throw new Error(JSON.stringify(inv.body));
await api('POST', 'sale-challans', { date: TODAY, customer_id: S.custY, items: [{ roll_id: rolls[1].id, rate: 11111 }] });   // unbilled

let n = 0;
function person(ticks) {
  const id = 'ym' + ++n;
  app.seed('roles', 'r_' + id, { name: 'Role ' + id, rights: { chat: 'v' }, money: false, export: true, yj: ticks });
  app.seed('ops', id, { name: 'Sample ' + id, role: 'r_' + id, cos: ['yamuna'] });
  return id;
}
const everyTick = YJR.asToday(false).s;
const noMoney = person({ money: false, s: everyTick });            // every screen ticked, "See rates & amounts" off
const WHO = [['godown', 'godown role'], [noMoney, 'ticks without money']];
const NAMED = 'grey-tp stock-mill stock-jobber finish-qcg stock-ageing pur-reg pend-weaver weaver-pur rate-hist out-in pend-mill sales-reg unbilled pend-orders customer-sales quality-sales broker-sales recv-bill os-ageing overdue interest broker-ugh pdc'.split(' ');
const rep = (id, who, extra = '') => api('GET', `reports/${id}?from=${FROM}&to=${TODAY}${extra}`, null, who);
const MONEY_GROUPS = ['Outstanding', 'Accounts', 'GST', 'TDS', 'MIS'];

await test('the owner still gets the rupee columns (nothing is taken from those who may see money)', async () => {
  const r = (await rep('grey-tp', 'owner')).body;
  ok(r.cols.some(c => c.k === 'value' && c.t === 'rs')); ok(r.rows.length >= 1); ok(r.rows[0].value > 0 && r.rows[0].rate > 0); ok(r.cards.some(c => c.t === 'rs' && c.v > 0)); ok(r.totals.includes('value'));
  const s = (await rep('sales-reg', 'acc')).body; ok(s.rows[0].total > 0);
});

for (const [who, label] of WHO) {
  await test(`YM1 ${label}: every report is either refused or comes without any rupee column, total, card or value`, async () => {
    const bad = [];
    for (const def of REPORT_DEFS) {
      const own = (await rep(def.id, 'owner', def.cmp ? '&compare=1' : '')).body, r = await rep(def.id, who, def.cmp ? '&compare=1' : '');
      if (r.status === 403) { continue; }
      if (r.status !== 200) { bad.push(def.id + ' status ' + r.status); continue; }
      if (MONEY_GROUPS.includes(def.group) || def.money) { bad.push(def.id + ' is a money report but opened'); continue; }
      const moneyKeys = new Set(own.cols.filter(c => c.t === 'rs' || c.money).map(c => c.k));
      const b = r.body;
      if (b.cols.some(c => c.t === 'rs' || c.money)) bad.push(def.id + ' has rupee columns: ' + b.cols.filter(c => c.t === 'rs' || c.money).map(c => c.k));
      if (b.totals.some(k => moneyKeys.has(k))) bad.push(def.id + ' totals a rupee column');
      if (b.cards.some(c => c.t === 'rs' || (c.cmp && c.cmp.t === 'rs'))) bad.push(def.id + ' has a rupee card');
      for (const row of b.rows) for (const k of Object.keys(row)) {
        if (moneyKeys.has(k)) { bad.push(def.id + ' row carries ' + k); break; }
        if (!b.cols.some(c => c.k === k) && !/^_/.test(k) && !/_id$/.test(k) && !/_c$/.test(k)) { bad.push(def.id + ' row carries a field that is not a column: ' + k); break; }
      }
      if (def.cmp && def.cmp.t === 'rs' && (b.cmpTotals || b.rows.some(x => x._ly !== undefined))) bad.push(def.id + ' compares rupees with last year');
    }
    eq(bad, []);
  });

  await test(`YM1 ${label}: the 23 reports of the bug sheet; stock, purchase, mill and sales open without amounts, outstanding is refused`, async () => {
    for (const id of NAMED) {
      const def = REPORT_DEFS.find(d => d.id === id), r = await rep(id, who);
      if (def.group === 'Outstanding') { eq(r.status, 403, id); continue; }
      eq(r.status, 200, id + ' ' + JSON.stringify(r.body).slice(0, 200));
      ok(!/"(rate|value|val|taxable|gst|total|amount|est|change|balance)":/.test(JSON.stringify(r.body.rows)), id + ' rows: ' + JSON.stringify(r.body.rows[0]));
    }
    const g = (await rep('grey-tp', who)).body;
    eq(g.rows.length, 1, 'the rows are still there (one lot went to the mill)'); ok(g.rows[0].mtr > 0, 'metres stay'); ok(g.cols.some(c => c.k === 'mtr')); ok(g.cards.some(c => c.t === 'm'));
    const list = (await api('GET', 'reports', null, who)).body.groups.map(x => x.name);
    eq(list.filter(x => MONEY_GROUPS.includes(x)), [], 'the money report groups are not offered');
    eq((await api('GET', `reports/tally?from=${FROM}&to=${TODAY}`, null, who)).status, 403);
    eq((await api('GET', `reports/tally?from=${FROM}&to=${TODAY}&format=csv`, null, who)).status, 403);
  });

  await test(`YM3 ${label}: every GET route (lists, views, exports) is refused or carries no rate or amount`, async () => {
    const MONEY = /^(rate|.*_rate|amount|.*_amount|taxable|total|grand_total|value|.*_value|cost|.*_cost|cgst|sgst|igst|gst|tds|balance|pending|paid|net|price|brokerage|brokerage_bp|interest_bp|credit_limit|outstanding|received|dr|cr|debit|credit|round_off|freight|discount|charges|opening|profit|sale|est)$/;
    const ids = { 'grey/:id': lot.id, 'invoices/:id': inv.body.id, 'sale-challans/:id': ch.body.id, 'orders/:id': so.body.id, 'parties/:id': S.custX };
    const bad = [];
    const scan = (v, path, hit) => { if (Array.isArray(v)) v.slice(0, 50).forEach((x, i) => scan(x, path + '[' + i + ']', hit)); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (MONEY.test(k) && typeof x === 'number' && x !== 0 && !(path === '.kpi' && k === 'total')) hit.push(path + '.' + k + '=' + x); else scan(x, path + '.' + k, hit); } };
    for (const r of ROUTES) {
      if (r.m !== 'GET' || r.p === 'reports/:id') continue;
      const p = ids[r.p] ? r.p.replace(/:\w+/, ids[r.p].replace ? ids[r.p] : ids[r.p]) : r.p.replace(/:\w+/g, 'zz_none');
      const x = await api('GET', p + (p.includes('?') ? '' : `?from=${FROM}&to=${TODAY}`), null, who);
      if (x.status !== 200 || !x.body || typeof x.body !== 'object') continue;
      const hit = []; scan(x.body, '', hit);
      if (hit.length) bad.push('GET ' + r.p + ': ' + hit.slice(0, 4).join(', '));
    }
    eq(bad, []);
  });
}

await test('YM3 a rule whose screens are all money screens needs the money right, whatever the ticks say', async () => {
  const forged = { money: false, s: { ...everyTick } };   // ticks as they would be if the money screens had not been taken off
  for (const k of ['GET gst/summary', 'GET tds/payable', 'GET msme', 'GET vouchers', 'GET bank/imports', 'GET assets', 'GET receipts', 'GET payments', 'GET ledger', 'GET invoices', 'POST tds/challans', 'GET reports/tally']) {
    const [m, p] = k.split(' '); ok(refuse(forged, m, p), k + ' must be refused without the money right');
    eq(refuse({ money: true, s: everyTick }, m, p), null, k + ' is open with it');
  }
  eq(refuse(forged, 'GET', 'grey'), null, 'a stock screen stays open');
  for (const k of ['gst/summary', 'tds/payable', 'msme', 'vouchers', 'bank/imports', 'assets', 'receipts', 'payments']) eq((await api('GET', k, null, noMoney)).status, 403, k);
});

done();
