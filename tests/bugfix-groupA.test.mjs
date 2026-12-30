// Bug-fix group A (owner-decided solutions): EON-F01-007, EON-F09-005, EON-F09-006, EON-F09-007, EON-F15-008.
// Server rows run against the in-memory YJ API (harness). The F01-007 client row checks the shipped public/js/views.js text (no browser).
// Made-up data only. Run: node --no-warnings tests/bugfix-groupA.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const msgOf = r => (r.body && r.body.error && r.body.error.message) || JSON.stringify(r.body).slice(0, 160);

const yj = await makeYj();
const { api, S } = yj;
const q = (sql, ...a) => yj.q(sql, ...a);
const q1 = (sql, ...a) => yj.q1(sql, ...a);

// ---------- EON-F01-007: the ledger valuation is net: a negative balance reduces the units and the value alike ----------
await test('EON-F01-007: the ledger screen counts a negative balance in the value (no clamp to zero), with the units', async () => {
  const src = read('public/js/views.js');
  const ledger = src.slice(src.indexOf('function ledRows()'), src.indexOf('let H = {};'));
  ok(!/Math\.max\(0, bal\)/.test(ledger), 'the ledger rows do not clamp the balance to zero');
  ok(/val: l === DMG \? 0 : bal \* buy/.test(ledger), 'value = net balance x unit cost, on the ledger rows');
  ok(/val: l === DMG \? 0 : bal \* buy \}\); \}\); \}/.test(ledger), 'value = net balance x unit cost, on the legacy-SKU rows');
});

// ---------- EON-F09-005: an income or expense ledger takes no opening balance ----------
await test('EON-F09-005: a new expense ledger with an opening balance is refused (server), and one without it is saved', async () => {
  const bad = await api('POST', 'ledgers', { name: 'Sample Freight Opening', group_id: 'G_IND_EXP', opening_dr: 50000 }, 'acc');
  eq(bad.status, 400, 'refused: ' + msgOf(bad));
  ok(/An expense ledger cannot have an opening balance/.test(msgOf(bad)), "a clear message");
  const good = await api('POST', 'ledgers', { name: 'Sample Freight Plain', group_id: 'G_IND_EXP', opening_dr: 0, opening_cr: 0 }, 'acc');
  eq(good.status, 200, 'an expense ledger without an opening is saved: ' + msgOf(good));
});
await test('EON-F09-005: an income ledger cannot get an opening balance by edit, and a balance-sheet ledger still can', async () => {
  const inc = await api('POST', 'ledgers', { name: 'Sample Other Income', group_id: 'G_IND_INCOME' }, 'acc');
  eq(inc.status, 200, 'income ledger saved');
  const e = await api('PUT', 'ledgers/' + inc.body.id, { name: 'Sample Other Income', group_id: 'G_IND_INCOME', opening_cr: 20000 }, 'acc');
  eq(e.status, 400, 'opening on an income ledger refused on edit: ' + msgOf(e));
  eq(q1('SELECT opening_cr FROM yj_ledgers WHERE id=?', inc.body.id).opening_cr, 0, 'stored opening stays 0');
  const asset = await api('POST', 'ledgers', { name: 'Sample Petty Cash Box', group_id: 'G_CUR_ASSETS', opening_dr: 50000 }, 'acc');
  eq(asset.status, 200, 'an asset ledger keeps its opening: ' + msgOf(asset));
});

// ---------- EON-F09-006: a PDC returned before it was deposited: the bank is not credited with the bank charges ----------
await test('EON-F09-006: bounce of an undeposited PDC posts the charges to Bank Charges and not to the bank ledger', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-10-05', credit_days: 30 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const r = await api('POST', 'receipts', { date: '2026-11-01', party_id: S.custZ, mode: 'cheque', bank_id: S.bank, cheque_no: 'T-PDC-F906', cheque_date: '2026-11-20', amount: 100000, bills: [{ bill_id: bill.id, adj: 100000 }] }, 'acc');
  eq(r.status, 200, 'PDC saved: ' + msgOf(r));
  const cq = q1('SELECT * FROM yj_cheques WHERE voucher_id=?', r.body.id);
  eq(cq.deposit_date, null, 'never deposited');
  const rt = await api('POST', `cheques/${cq.id}/return`, { return_date: '2026-11-25', reason: 'Funds short', bank_charges: 5000 }, 'acc');
  eq(rt.status, 200, 'return saved: ' + msgOf(rt));
  const lines = q('SELECT ledger_id, dr, cr FROM yj_gl WHERE src_type=? AND src_id=?', 'cheque', cq.id);
  eq(lines.filter(l => l.ledger_id === core.LED.BANK).length, 0, 'the bank ledger gets no bank-charges line');
  const bc = lines.find(l => l.ledger_id === core.LED.BANK_CHARGES);
  eq(bc && bc.dr, 5000, 'Bank Charges expense debited Rs 50.00');
  eq(lines.find(l => l.ledger_id === core.LED.SUSPENSE).cr, 5000, 'the other side goes to Suspense for the accountant');
});
await test('EON-F09-006: a returned PDC with charges and no Bank Charges expense ledger is refused, not guessed', async () => {
  const inv = await yj.fx.invoice({ customer_id: S.custZ, taxable: 1000000, gst_bp: 0, date: '2026-10-06', credit_days: 30 });
  const bill = q1('SELECT * FROM yj_bills WHERE doc_id=?', inv.id);
  const r = await api('POST', 'receipts', { date: '2026-11-02', party_id: S.custZ, mode: 'cheque', bank_id: S.bank, cheque_no: 'T-PDC-F907', cheque_date: '2026-11-21', amount: 100000, bills: [{ bill_id: bill.id, adj: 100000 }] }, 'acc');
  const cq = q1('SELECT * FROM yj_cheques WHERE voucher_id=?', r.body.id);
  yj.db.raw.prepare('UPDATE yj_ledgers SET group_id=? WHERE id=?').run('G_CUR_ASSETS', core.LED.BANK_CHARGES); // the Bank Charges ledger is no longer an expense
  try {
    const rt = await api('POST', `cheques/${cq.id}/return`, { return_date: '2026-11-25', reason: 'Funds short', bank_charges: 5000 }, 'acc');
    eq(rt.status, 409, 'refused: ' + msgOf(rt));
    eq(q1('SELECT status FROM yj_cheques WHERE id=?', cq.id).status, 'in_hand', 'the cheque is not returned');
  } finally { yj.db.raw.prepare('UPDATE yj_ledgers SET group_id=? WHERE id=?').run('G_IND_EXP', core.LED.BANK_CHARGES); }
});

// ---------- EON-F09-007: a fixed asset sold in its year of sale gets that year's depreciation pro rata ----------
await test('EON-F09-007: asset sold before the year-end run gets pro-rata depreciation to the sale date, so the loss is on the right WDV', async () => {
  // Rs 1,00,000.00 bought 10-04-2026 at 10% WDV; sold 31-12-2026 for Rs 80,000.00.
  // FY 2026-27 has 365 days; from 10-04 to 31-12 is 266 days counted both ways: 10% x 266 / 365 = Rs 7,287.67 (728767 paise).
  const a = await api('POST', 'assets', { name: 'Sample Press A9', purchase_date: '2026-04-10', cost: 10000000, dep_bp: 1000, method: 'wdv', paid_ledger_id: core.LED.BANK }, 'acc');
  eq(a.status, 200, 'asset saved');
  const s = await api('POST', `assets/${a.body.id}/dispose`, { kind: 'sold', date: '2026-12-31', sold_amount: 8000000, bank_ledger_id: core.LED.BANK }, 'acc');
  eq(s.status, 200, 'sale saved: ' + msgOf(s));
  eq(s.body.depreciation, 728767, 'depreciation for the year of sale');
  eq(s.body.wdv, 10000000 - 728767, 'WDV after that depreciation');
  eq(s.body.gain_loss, 8000000 - (10000000 - 728767), 'loss on sale on the reduced WDV');
  const dep = q('SELECT ledger_id, dr, cr FROM yj_gl WHERE vno=? AND ledger_id=?', s.body.voucher_no, core.LED.DEPRECIATION);
  eq(dep.reduce((x, l) => x + l.dr - l.cr, 0), 728767, 'Depreciation debited in the sale voucher');
  eq(q1('SELECT dep_total, status FROM yj_assets WHERE id=?', a.body.id).dep_total, 728767, 'asset carries the depreciation');
});
await test('EON-F09-007: no second depreciation when the year-end run already did that year', async () => {
  const a = await api('POST', 'assets', { name: 'Sample Press B9', purchase_date: '2026-04-10', cost: 10000000, dep_bp: 1000, method: 'wdv', paid_ledger_id: core.LED.BANK }, 'acc');
  const run = await api('POST', 'assets/depreciate', { fy: '2627' }, 'acc');
  eq(run.status, 200, 'year-end run: ' + msgOf(run));
  const runAmt = q1('SELECT amount FROM yj_asset_dep WHERE asset_id=?', a.body.id).amount;
  const s = await api('POST', `assets/${a.body.id}/dispose`, { kind: 'sold', date: '2026-12-31', sold_amount: 8000000, bank_ledger_id: core.LED.BANK }, 'acc');
  eq(s.status, 200, 'sale saved: ' + msgOf(s));
  eq(s.body.depreciation, 0, 'nothing more for the year already run');
  eq(s.body.wdv, 10000000 - runAmt, 'WDV after the run only');
});

// ---------- EON-F15-008: a damaged roll piece keeps cost 0; changing a roll to damage sets its cost to 0 by the same rule ----------
await test('EON-F15-008: a cut piece graded damage has cost 0; a cut piece graded fresh keeps the roll cost', async () => {
  const [r] = await yj.fx.rolls({ count: 1, mtr: 100000, cost_rate: 4444, grade: 'fresh' });
  const dmg = await api('POST', 'checking/cut', { roll_id: r.id, keep_mtr: 40000, grade: 'damage' }, 'owner');
  eq(dmg.status, 200, 'cut to damage: ' + msgOf(dmg));
  eq(q1("SELECT cost_rate FROM yj_rolls WHERE parent_roll_id=? AND grade='damage'", r.id).cost_rate, 0, 'damage piece cost 0');
  const [r2] = await yj.fx.rolls({ count: 1, mtr: 100000, cost_rate: 4444, grade: 'fresh' });
  const fr = await api('POST', 'checking/cut', { roll_id: r2.id, keep_mtr: 40000, grade: 'fresh' }, 'owner');
  eq(fr.status, 200, 'cut to fresh: ' + msgOf(fr));
  eq(q1("SELECT cost_rate FROM yj_rolls WHERE parent_roll_id=? AND grade='fresh'", r2.id).cost_rate, 4444, 'fresh piece keeps the cost');
});
await test('EON-F15-008: a roll changed to damage from good is valued 0; one changed to second keeps its cost', async () => {
  const [a] = await yj.fx.rolls({ count: 1, mtr: 5000, cost_rate: 4444, grade: 'fresh' });
  const [b] = await yj.fx.rolls({ count: 1, mtr: 5000, cost_rate: 4444, grade: 'fresh' });
  const toDmg = await api('POST', 'finish/grade', { roll_ids: [a.id], grade: 'damage' }, 'owner');
  eq(toDmg.status, 200, 'grade to damage: ' + msgOf(toDmg));
  eq(q1('SELECT grade, cost_rate FROM yj_rolls WHERE id=?', a.id).cost_rate, 0, 'damage roll valued 0');
  const toSec = await api('POST', 'finish/grade', { roll_ids: [b.id], grade: 'second' }, 'owner');
  eq(toSec.status, 200, 'grade to second: ' + msgOf(toSec));
  eq(q1('SELECT cost_rate FROM yj_rolls WHERE id=?', b.id).cost_rate, 4444, 'second-grade roll keeps its cost');
});

done();
