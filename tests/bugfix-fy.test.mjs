// Owner decision on EON-F10-006: the piece-aging period list has both "This calendar year" and "This financial year" (from 1 April).
// Made-up data only. Run: node --no-warnings tests/bugfix-fy.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, eq, ok, done } from './harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(ROOT, 'public/js/aging.js'), 'utf8');

// the agPeriod function, from its first line up to the next top-level function
const start = src.indexOf('function agPeriod(');
const end = src.indexOf('\nfunction ', start + 10);
const fnText = src.slice(start, end);

function period(today, per) {
  const ctx = { srvToday: () => today, agPer: per, back: (d) => d };
  vm.runInNewContext(fnText + '\nthis.r = agPeriod();', ctx);
  return ctx.r;
}

await test('EON-F10-006: the period list has both a calendar year and a financial year', () => {
  ok(src.includes("['year', 'This calendar year']"), 'calendar year option');
  ok(src.includes("['fy', 'This financial year']"), 'financial year option');
});

await test('EON-F10-006: calendar year runs from 1 January', () => {
  eq(period('2026-12-30', 'year'), ['2026-01-01', '2026-12-30']);
});

await test('EON-F10-006: financial year runs from 1 April of the same year after April', () => {
  eq(period('2026-12-30', 'fy'), ['2026-04-01', '2026-12-30']);
});

await test('EON-F10-006: in Jan to March the financial year started the April before', () => {
  eq(period('2027-02-10', 'fy'), ['2026-04-01', '2027-02-10']);
});

await test('EON-F10-006: 1 April starts a new financial year', () => {
  eq(period('2027-04-01', 'fy'), ['2027-04-01', '2027-04-01']);
});

done();
