// YJ test harness (made-up data only). Everything a feature area needs to test its API and look at its screens:
//   const yj = await makeYj();                         in-memory YJ database (yj/schema.sql + every yj/schema-*.sql) behind the real EON API
//   await yj.api('GET', 'boot')                         call /api/yj/... as the owner; 4th argument = user: owner | acc | godown | sales | viewer | outsider
//   yj.S                                                ids of the seed (parties, qualities, ...)
//   yj.c('acc')                                         a context object for calling yj/core.js helpers directly (post, move, bill ...)
//   await yj.fx.lot({...}) / millChallan / rolls / invoice / purchaseBill   quick documents of OTHER areas, written straight to the tables
//   const b = await openYj(yj, { route: 'fabric/grey' }); await b.shot('/tmp/x.png'); await b.close();   the real client in a browser
// Run a test file: node tests/yj-<area>.test.mjs
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { makeApp, test, eq, ok, done } from './harness.mjs';
export { test, eq, ok, done };

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const coreUrl = pathToFileURL(path.join(root, 'yj/core.js')).href;
export const core = await import(coreUrl);          // the same module instance the API uses
export const calc = core.calc;

// ---- D1 stand-in (same shape as tests/harness.mjs: prepare / bind / all / first / run, batch = one transaction) ----
class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...a) { if (a.length > 100) throw new Error('D1_ERROR: too many SQL variables (' + a.length + ' > 100): ' + this.sql.slice(0, 120)); return new Stmt(this.db, this.sql, a.map(v => (v === undefined ? null : typeof v === 'boolean' ? +v : v))); }
  _all() { const s = this.db.prepare(this.sql); if (/^\s*(select|with|pragma)/i.test(this.sql) || /returning/i.test(this.sql)) return s.all(...this.args); this.changes = s.run(...this.args).changes; return []; }
  async all() { return { results: this._all().map(r => ({ ...r })) }; }
  async first() { const r = this._all()[0]; return r ? { ...r } : null; }
  async run() { this._all(); return { success: true, meta: { changes: this.changes || 0 } }; }
}
export function makeYjDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(path.join(root, 'yj/schema.sql'), 'utf8'));
  for (const f of readdirSync(path.join(root, 'yj')).filter(f => /^schema-[a-z-]+\.sql$/.test(f)).sort()) db.exec(readFileSync(path.join(root, 'yj', f), 'utf8'));
  return { raw: db, prepare: sql => new Stmt(db, sql),
    async batch(list) { db.exec('BEGIN'); try { const out = list.map(s => ({ results: s._all().map(r => ({ ...r })), success: true, meta: { changes: s.changes || 0 } })); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}

const USERS = { owner: 'admin', acc: 'yjacc', godown: 'yjgodown', sales: 'yjsales', viewer: 'yjview', outsider: 'yjout' };
export const TODAY = calc.todayIST();

/* makeYj({ seed: true, db: true }) -> { app, env, db, api, c, S, fx, q, q1 }
   db: false = no YJ_DB binding (to test the clean 503). seed: false = empty masters (only the fixed rows the module makes itself). */
export async function makeYj(o = {}) {
  const db = o.db === false ? null : makeYjDb();
  const app = await makeApp(db ? { YJ_DB: db } : {});
  // made-up EON users: a member of the Yamuna Ji company per YJ role, and one person who is not in the company
  for (const [role, id] of Object.entries(USERS)) { if (role === 'owner') continue; app.seed('ops', id, { name: 'Sample ' + role, role: role === 'viewer' ? 'viewer' : 'staff', cos: role === 'outsider' ? ['eon'] : ['yamuna', 'eon'] }); }
  app.DB.raw.exec(readFileSync(path.join(root, 'schema-tasks.sql'), 'utf8')); // EON's Tasks tables: the page asks for them when it opens
  app.seed('settings', 'main', { facs: ['Main'] }); // EON's own start-up record (the page needs it to open)
  const api = (method, p, body, who = 'owner') => app.call(method, 'yj/' + p, body, USERS[who] || who);
  const yj = { app, env: app.env, db, api, S: {}, USERS };
  if (!db) return yj;
  yj.q = (sql, ...a) => db.raw.prepare(sql).all(...a);       // read rows straight from the database
  yj.q1 = (sql, ...a) => db.raw.prepare(sql).get(...a) || null;
  await core.ensureSeed(db);
  // a context like the one a route handler gets, for calling core helpers in a test
  yj.c = (who = 'owner') => { let st = null; return { env: app.env, db, u: { id: 'op:' + (USERS[who] || who), op: USERS[who] || who, name: 'Sample ' + who, level: who === 'owner' ? 'admin' : 'staff', role: who === 'owner' ? 'owner' : who === 'acc' ? 'accountant' : who },
    now: Date.now(), today: TODAY, q: {}, p: {}, body: {}, settings: () => st || (st = core.getSettings(db)) }; };
  const c = yj.c();
  for (const [role, id] of Object.entries(USERS)) if (!['owner', 'outsider'].includes(role)) await core.batch(db, [core.ins(c, 'yj_users', { op: id, name: 'Sample ' + role, role: role === 'acc' ? 'accountant' : role, active: 1 })]);
  if (o.seed !== false) await seed(yj, c);
  yj.fx = fixtures(yj);
  return yj;
}

// ---- made-up masters ----
async function seed(yj, c) {
  const { db } = yj, S = yj.S, st = [];
  st.push(core.upd(c, 'yj_company', 'YJ', { address: 'Shop No. 000, Sample Textile Market, Ring Road', city: 'Surat', pin: '395002', state_code: '24', state: 'Gujarat', gstin: '24AAAAA0000A1Z5', pan: 'AAAAA0000A', tan: 'SRTA00000A', phone: '00000 00000', email: 'accounts@example.invalid' }));
  const party = (key, name, roles, x = {}) => { const id = 'P_' + key; S[key] = id; st.push(core.ins(c, 'yj_parties', { id, name, ...Object.fromEntries(roles.map(r => [core.ROLE_COL[r], 1])), city: 'Sample City', state_code: '24', state: 'Gujarat', phone: '0000000000', ...x })); };
  party('weaverA', 'Sample Weaver A', ['weaver'], { gstin: '24AAAAA0001A1Z5', credit_days: 30 });
  party('weaverB', 'Sample Weaver B', ['weaver'], { gstin: '24AAAAA0002A1Z5', credit_days: 45, msme: 1, udyam_no: 'UDYAM-GJ-00-0000001' });
  party('millM1', 'Sample Mill M1', ['mill'], { gstin: '24AAACA0003A1Z5', pan: 'AAACA0003A', tds_section: '194C', tds_kind: 'other', allowed_shortage_bp: 600, credit_days: 30 });
  party('millM2', 'Sample Mill M2', ['mill'], { gstin: '24AAAPA0004A1Z5', pan: 'AAAPA0004A', tds_section: '194C', tds_kind: 'individual', allowed_shortage_bp: 500, credit_days: 30 });
  party('jobberJ1', 'Sample Jobber J1', ['jobber'], { gstin: '24AAAFA0005A1Z5', tds_section: '194C', tds_kind: 'other', allowed_shortage_bp: 300, credit_days: 30 });
  party('brokerP', 'Sample Broker P', ['broker'], { pan: 'AAAPA0006A', tds_section: '194H', brokerage_bp: 100 });
  party('custX', 'Sample Customer X', ['customer'], { gstin: '24AAAAA0007A1Z5', credit_days: 90, interest_on: 1, interest_bp: 150, credit_limit: 25000000, broker_id: 'P_brokerP' });
  party('custY', 'Sample Customer Y', ['customer'], { gstin: '27AAAAA0008A1Z5', state_code: '27', state: 'Maharashtra', credit_days: 60, interest_on: 1, interest_bp: 150 });
  party('custZ', 'Sample Customer Z', ['customer'], { credit_days: 30 });
  party('transT', 'Sample Transport T', ['transport'], {});
  const q = (key, name, x = {}) => { S[key] = 'Q_' + key; st.push(core.ins(c, 'yj_qualities', { id: S[key], name, width: '44"', hsn: '5208', gst_bp: 500, unit: 'MTR', ...x })); };
  q('q1', 'Sample Cotton 60x60'); q('q2', 'Sample Rayon 14kg', { hsn: '5516' });
  S.colBlue = 'C_blue'; S.colRed = 'C_red'; st.push(core.ins(c, 'yj_colours', { id: S.colBlue, name: 'Sample Blue' }), core.ins(c, 'yj_colours', { id: S.colRed, name: 'Sample Red' }));
  S.des1 = 'D_1'; st.push(core.ins(c, 'yj_designs', { id: S.des1, design_no: 'D-1001', name: 'Sample Design' }));
  S.procRfd = 'PR_rfd'; S.procPrint = 'PR_print';
  st.push(core.ins(c, 'yj_processes', { id: S.procRfd, name: 'RFD', for_type: 'mill', rate: 800, hsn: '9988', gst_bp: 500 }), core.ins(c, 'yj_processes', { id: S.procPrint, name: 'Printing', for_type: 'job', rate: 1200, hsn: '9988', gst_bp: 500 }));
  st.push(core.ins(c, 'yj_party_rates', { id: 'RT_1', party_id: S.millM1, process_id: S.procRfd, rate: 800, basis: 'grey' }));
  S.godown = 'GD_MAIN'; S.rackA1 = 'RK_A1'; S.rackA2 = 'RK_A2';
  st.push(core.ins(c, 'yj_racks', { id: S.rackA1, godown_id: S.godown, name: 'A-1' }), core.ins(c, 'yj_racks', { id: S.rackA2, godown_id: S.godown, name: 'A-2' }));
  S.bank = 'BK_1'; st.push(core.ins(c, 'yj_banks', { id: S.bank, bank_name: 'Sample Bank', ac_no: '000000000000', ifsc: 'SAMP0000000', branch: 'Sample Branch', on_invoice: 1, ledger_id: core.LED.BANK }));
  await core.batch(db, st);
}

// ---- quick documents (written straight to the tables with the core helpers; they do not go through another area's API) ----
function fixtures(yj) {
  const { db, S } = yj, c = yj.c();
  let n = 0; const next = () => ++n;
  return {
    /* grey lot with TPs in grey stock. { weaver_id, quality_id, rate (paise), date, tps: [mtr x 100, ...] | tpCount + tpMtr, bill: false } -> { id, lot_no, tp_ids } */
    async lot(o = {}) {
      const id = core.newId('lot'), date = o.date || TODAY, k = next(), lot_no = o.lot_no || 'LOTGRAY-T' + k, tps = o.tps || Array.from({ length: o.tpCount || 4 }, () => o.tpMtr || 5000);
      const quality_id = o.quality_id || S.q1, weaver_id = o.weaver_id || S.weaverA, rate = o.rate == null ? 3200 : o.rate, tp_ids = tps.map(() => core.newId('tp'));
      await core.batch(db, [core.ins(c, 'yj_grey_lots', { id, lot_no, date, weaver_id, challan_no: o.challan_no || 'WCH-' + k, quality_id, rate, godown_id: S.godown, rack_id: S.rackA1, hsn: '5208', gst_bp: 500, tp_count: tps.length, total_mtr: tps.reduce((a, b) => a + b, 0), bill_status: 'pending' }),
        tps.map((m, i) => [core.ins(c, 'yj_grey_tps', { id: tp_ids[i], lot_id: id, tp_no: String(i + 1), mtr: m, stage: 'grey', rack_id: S.rackA1 }), core.move(c, { date, item_type: 'tp', item_id: tp_ids[i], from: null, to: 'grey', mtr: m, quality_id, party_id: weaver_id, ref_type: 'grey_lot', ref_id: id, doc_type: 'grey_lot', doc_id: id, doc_no: lot_no })])]);
      return { id, lot_no, tp_ids, total_mtr: tps.reduce((a, b) => a + b, 0), rate };
    },
    /* mill challan for all TPs of a lot. { lot (from fx.lot), mill_id, rate, allowed_bp, date } -> { id, challan_no, sent_mtr } */
    async millChallan(o) {
      const id = core.newId('mc'), date = o.date || TODAY, challan_no = o.challan_no || 'YJMC-T' + next(), mill_id = o.mill_id || S.millM1;
      const tps = yj.q(`SELECT * FROM yj_grey_tps WHERE lot_id=? AND stage='grey'`, o.lot.id), sent = tps.reduce((a, t) => a + t.mtr, 0);
      await core.batch(db, [core.ins(c, 'yj_mill_challans', { id, challan_no, date, mill_id, process_id: S.procRfd, quality_id: S.q1, allowed_shortage_bp: o.allowed_bp == null ? 600 : o.allowed_bp, rate: o.rate == null ? 800 : o.rate, rate_basis: 'grey', item_count: tps.length, sent_mtr: sent, grey_value: tps.reduce((a, t) => a + calc.amt(t.mtr, o.lot.rate), 0) }),
        tps.map(t => [core.ins(c, 'yj_mill_challan_items', { id: core.newId('mci'), challan_id: id, tp_id: t.id, lot_id: o.lot.id, mtr: t.mtr, rate: o.lot.rate }), core.upd(c, 'yj_grey_tps', t.id, { stage: 'mill', mill_challan_id: id }),
          core.move(c, { date, item_type: 'tp', item_id: t.id, from: 'grey', to: 'mill', mtr: t.mtr, quality_id: S.q1, party_id: mill_id, ref_type: 'mill_challan', ref_id: id, doc_type: 'mill_challan', doc_id: id, doc_no: challan_no })])]);
      return { id, challan_no, sent_mtr: sent, mill_id };
    },
    /* finished rolls in finish stock (free). { count, mtr (x100 each), cost_rate, quality_id, colour_id, grade, status, date } -> [{ id, roll_no, mtr }] */
    async rolls(o = {}) {
      const out = [], st = [], date = o.date || TODAY;
      for (let i = 0; i < (o.count || 3); i++) { const id = core.newId('rl'), roll_no = 'R-T' + String(next()).padStart(4, '0'), mtr = o.mtr || 10000, status = o.status || 'free';
        st.push(core.ins(c, 'yj_rolls', { id, roll_no, barcode: roll_no, src_type: 'opening', quality_id: o.quality_id || S.q1, colour_id: o.colour_id || S.colBlue, design_id: o.design_id || null, grade: o.grade || 'fresh', received_mtr: mtr, mtr, cost_rate: o.cost_rate == null ? 4444 : o.cost_rate, godown_id: S.godown, rack_id: S.rackA1, status, finish_date: date }),
          core.move(c, { date, item_type: 'roll', item_id: id, from: null, to: status === 'checking' ? 'rfd' : 'finish', mtr, quality_id: o.quality_id || S.q1, doc_type: 'opening', doc_id: id, doc_no: roll_no }));
        out.push({ id, roll_no, mtr }); }
      await core.batch(db, st); return out;
    },
    /* a posted sales invoice with its receivable bill and ledger entry (no challan / rolls). { customer_id, taxable (paise), gst_bp, date, credit_days, interest_bp, broker_id } -> { id, invoice_no, bill_id, total } */
    async invoice(o = {}) {
      const id = core.newId('inv'), date = o.date || TODAY, invoice_no = o.invoice_no || 'YJ-T-' + String(next()).padStart(4, '0'), customer_id = o.customer_id || S.custX, taxable = o.taxable == null ? 10000000 : o.taxable;
      const g = await core.gstFor(c, customer_id, taxable, o.gst_bp == null ? 500 : o.gst_bp), total = taxable + g.tax, cd = o.credit_days == null ? 90 : o.credit_days, due = calc.dueDate(date, cd);
      const b = core.bill(c, { side: 'R', party_id: customer_id, doc_type: 'invoice', doc_id: id, doc_no: invoice_no, doc_date: date, credit_days: cd, amount: total, interest_bp: o.interest_bp == null ? 150 : o.interest_bp, broker_id: o.broker_id || null });
      await core.batch(db, [core.ins(c, 'yj_invoices', { id, invoice_no, date, customer_id, broker_id: o.broker_id || null, credit_days: cd, due_date: due, interest_bp: o.interest_bp == null ? 150 : o.interest_bp, mtr: o.mtr || 100000, gross: taxable, taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total, irn_status: 'pending' }), b.stmt,
        core.post(c, { date, vtype: 'Sales', vno: invoice_no, src_type: 'invoice', src_id: id, narration: 'Sample sale', lines: [{ ledger: core.LED.DEBTORS, party: customer_id, dr: total }, { ledger: core.LED.SALES, cr: taxable }, { ledger: core.LED.CGST_OUT, cr: g.cgst }, { ledger: core.LED.SGST_OUT, cr: g.sgst }, { ledger: core.LED.IGST_OUT, cr: g.igst }] })]);
      return { id, invoice_no, bill_id: b.id, total, due_date: due };
    },
    /* a posted purchase bill (grey | mill | jobber | expense) with its payable bill and ledger entry. { type, party_id, taxable, gst_bp, date, credit_days, tds } -> { id, bill_no, bill_id, total, net } */
    async purchaseBill(o = {}) {
      const id = core.newId('pb'), type = o.type || 'grey', date = o.date || TODAY, bill_no = o.bill_no || 'SB-' + next(), party_id = o.party_id || (type === 'mill' ? S.millM1 : type === 'jobber' ? S.jobberJ1 : S.weaverA), taxable = o.taxable == null ? 16000000 : o.taxable;
      const g = await core.gstFor(c, party_id, taxable, o.gst_bp == null ? 500 : o.gst_bp), total = taxable + g.tax, tds = o.tds || 0, net = total - tds, cd = o.credit_days == null ? 30 : o.credit_days;
      const b = core.bill(c, { side: 'P', party_id, doc_type: type === 'grey' ? 'weaver_bill' : type === 'mill' ? 'mill_bill' : type === 'jobber' ? 'jobber_bill' : 'expense', doc_id: id, doc_no: bill_no, doc_date: date, credit_days: cd, amount: net, itc: g.tax });
      const exp = type === 'grey' ? core.LED.GREY_PURCHASE : type === 'mill' ? core.LED.PROCESS : type === 'jobber' ? core.LED.JOB : core.LED.FREIGHT;
      await core.batch(db, [core.ins(c, 'yj_purchase_bills', { id, type, party_id, bill_no, bill_date: date, gst_bp: o.gst_bp == null ? 500 : o.gst_bp, taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total, tds, tds_section: tds ? '194C' : null, net_payable: net, credit_days: cd, due_date: calc.dueDate(date, cd) }), b.stmt,
        core.post(c, { date, vtype: type === 'grey' ? 'Purchase' : type === 'mill' ? 'Mill Bill' : type === 'jobber' ? 'Job Bill' : 'Expense', vno: bill_no, src_type: 'purchase_bill', src_id: id, lines: [{ ledger: exp, dr: taxable }, { ledger: core.LED.CGST_IN, dr: g.cgst }, { ledger: core.LED.SGST_IN, dr: g.sgst }, { ledger: core.LED.IGST_IN, dr: g.igst }, { ledger: core.LED.CREDITORS, party: party_id, cr: net }, { ledger: core.LED.TDS_PAYABLE, cr: tds }] })]);
      return { id, bill_no, bill_id: b.id, total, net };
    },
    /* money received against a receivable bill (or paid against a payable one): allocation + ledger entry. { bill_id, amount, date } */
    async settle(o) {
      const b = yj.q1('SELECT * FROM yj_bills WHERE id=?', o.bill_id), id = core.newId('v'), date = o.date || TODAY, no = (b.side === 'R' ? 'RC-T' : 'PY-T') + next();
      await core.batch(db, [core.ins(c, 'yj_vouchers', { id, vtype: b.side === 'R' ? 'receipt' : 'payment', voucher_no: no, date, party_id: b.party_id, bank_ledger_id: core.LED.BANK, mode: 'neft', amount: o.amount }),
        core.alloc(c, { bill_id: b.id, date, kind: 'payment', amount: o.amount, src_type: 'voucher', src_id: id, src_no: no }),
        core.post(c, { date, vtype: b.side === 'R' ? 'Receipt' : 'Payment', vno: no, src_type: 'voucher', src_id: id, lines: b.side === 'R' ? [{ ledger: core.LED.BANK, dr: o.amount }, { ledger: core.LED.DEBTORS, party: b.party_id, cr: o.amount }] : [{ ledger: core.LED.CREDITORS, party: b.party_id, dr: o.amount }, { ledger: core.LED.BANK, cr: o.amount }] })]);
      return { id, voucher_no: no };
    }
  };
}

/* ---------- browser: the real client (public/) against the in-memory API ----------
   const b = await openYj(yj, { route: 'fabric/grey', query: { f: 'pending' }, who: 'owner', phone: false });
   b.page (Playwright page) · await b.go('finance/ledger') · await b.shot('/abs/path.png', { full: true }) · b.errors (page errors) · await b.close()
   Playwright is pre-installed: /opt/node22/lib/node_modules/playwright (never run "playwright install"). */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const HOP = new Set(['host', 'connection', 'content-length', 'accept-encoding']);
export async function serveYj(yj) {
  const PUB = path.join(root, 'public');
  const server = createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://localhost');
      if (u.pathname.startsWith('/api/')) {
        let body = ''; for await (const ch of req) body += ch;
        const h = {}; for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !HOP.has(k)) h[k] = v;
        h.origin = 'http://localhost';
        const r = await yj.app.mod.onRequest({ request: new Request('http://localhost' + u.pathname + u.search, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body || '{}' }), env: yj.env, waitUntil: () => {} });
        res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json', ...(r.headers.get('x-yj-stamp') ? { 'x-yj-stamp': r.headers.get('x-yj-stamp') } : {}) }); res.end(Buffer.from(await r.arrayBuffer())); return;
      }
      let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
      const file = path.join(PUB, p); if (!file.startsWith(PUB)) { res.writeHead(403); res.end(); return; }
      const b = await readFile(file); res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); res.end(b);
    } catch (e) { res.writeHead(404); res.end('not found'); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, port: server.address().port, close: () => new Promise(r => server.close(r)) };
}
export async function openYj(yj, o = {}) {
  const { chromium } = await import(process.env.PLAYWRIGHT_MJS || '/opt/node22/lib/node_modules/playwright/index.mjs');
  const srv = await serveYj(yj), browser = await chromium.launch();
  const who = USERS[o.who || 'owner'] || o.who;
  const ctx = await browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: o.width || 1440, height: o.height || 900 }, deviceScaleFactor: o.scale || 1, isMobile: !!o.phone, hasTouch: !!o.phone, extraHTTPHeaders: { 'x-dev-user': who } });
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e.message).slice(0, 300)));
  const base = `http://127.0.0.1:${srv.port}/`;
  const hashOf = (route, query) => '#yamuna/' + (route || 'dashboard') + (query ? '?' + new URLSearchParams(query) : '');
  // wait until the YJ shell has drawn the screen (no "Loading…" card left)
  const settle = async () => { await page.waitForFunction(() => window.YJ && window.YJ.boot && document.querySelector('#yjview .yjscreen') && !document.querySelector('#yjview .yjload'), null, { timeout: 30000 }); await page.waitForTimeout(150); };
  await page.goto(base + hashOf(o.route, o.query));
  await page.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await page.click('text=Continue →', { timeout: 1200 }); } catch (_) {}
  await settle();
  return { page, errors, base, port: srv.port,
    async go(route, query) { await page.evaluate(h => { location.hash = h; }, hashOf(route, query)); await page.waitForTimeout(80); await settle(); },
    async shot(file, so = {}) { await page.screenshot({ path: file, fullPage: so.full !== false }); return file; },
    async close() { await browser.close(); await srv.close(); } };
}
