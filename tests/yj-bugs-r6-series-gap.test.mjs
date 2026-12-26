// YJ round-6 bug regression tests (number series gaps). Made-up data only. Run: node tests/yj-bugs-r6-series-gap.test.mjs
import { makeYj, core, test, eq, ok, done } from './yj-harness.mjs';

const yj = await makeYj();
const { api } = yj;
const BANK = core.LED.BANK, D1 = '2026-05-10', FILE = 'fedcba9876543210fedcba9876543210';

// ---- YJ6-003: a bank posting that fails after taking several voucher numbers hands them ALL back (no gap in the journal series) ----
await test('YJ6-003 failed bank posting leaves no gap in the journal number series', async () => {
  const imp = await api('POST', 'bank/imports', { bank_ledger_id: BANK, file_name: 'gap.csv', file_hash: FILE, closing_balance: 300000, lines: [
    { date: D1, narration: 'Sample deposit A', ref_no: 'A1', deposit: 100000, balance: 100000 },
    { date: D1, narration: 'Sample deposit B', ref_no: 'B1', deposit: 100000, balance: 200000 },
    { date: D1, narration: 'Sample deposit C', ref_no: 'C1', deposit: 100000, balance: 300000 }] });
  eq(imp.status, 200, 'import: ' + JSON.stringify(imp.body));
  const lines = yj.q("SELECT id, narration FROM yj_bank_lines WHERE import_id=? AND status='new' ORDER BY ref_no", imp.body.id);
  eq(lines.length, 3, 'three new lines');
  // post line C on its own: it takes the first journal number
  const one = await api('POST', 'bank/lines/post', { lines: [{ id: lines[2].id, ledger_id: core.LED.SALES }] });
  eq(one.status, 200, 'line C posted: ' + JSON.stringify(one.body));
  // now post A and B together with C again: A and B take numbers, then C is refused (already posted) and the request fails
  const bad = await api('POST', 'bank/lines/post', { lines: [{ id: lines[0].id, ledger_id: core.LED.SALES }, { id: lines[1].id, ledger_id: core.LED.SALES }, { id: lines[2].id, ledger_id: core.LED.SALES }] });
  eq(bad.status, 409, 'the request fails on C');
  const series = yj.q1("SELECT next FROM yj_series WHERE key='journal' AND fy='2627'");
  eq(series.next, 2, 'after the failure the next journal number is 2 (numbers taken by A and B came back): ' + series.next);
  // and the next save takes number 2, not 3
  const ok2 = await api('POST', 'bank/lines/post', { lines: [{ id: lines[0].id, ledger_id: core.LED.SALES }] });
  eq(ok2.status, 200, 'line A posts');
  const v = yj.q1("SELECT voucher_no FROM yj_vouchers WHERE id=?", ok2.body.voucher_ids[0]);
  eq(v.voucher_no, 'YJ-JV-2627-0002', 'line A gets the free number 2, not 3: ' + (v && v.voucher_no));
});

done();
