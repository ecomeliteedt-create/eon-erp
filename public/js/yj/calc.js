/* YJ shared calculations: ONE copy, used by the server (yj/calc.js re-exports it) and by the browser (YJ.calc).
   Pure functions, integers only: money = paise, metres = mtr x 100, rate = paise per metre, percent = basis points (1% = 100).
   Nothing here touches the database or the page. */

// a * b / c with exact integer maths, rounded half away from zero
export function mulDiv(a, b, c) {
  const A = BigInt(Math.round(a)), B = BigInt(Math.round(b)), C = BigInt(Math.round(c));
  if (C === 0n) return 0;
  const n = A * B, neg = (n < 0n) !== (C < 0n), an = n < 0n ? -n : n, ac = C < 0n ? -C : C;
  const q = (an * 2n + ac) / (ac * 2n);
  return Number(neg ? -q : q);
}
// "1,234.50" / 1234.5 -> 123450 (2 decimals, no float error). Bad input -> NaN
export function parseDec(v, dec = 2) {
  if (typeof v === 'number') { if (!Number.isFinite(v)) return NaN; v = v.toFixed(dec + 2); }
  const s = String(v == null ? '' : v).replace(/[,\s]|rs\.?|₹/gi, '');
  const m = /^(-)?(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[2] && !m[3])) return NaN;
  const frac = (m[3] || '').padEnd(dec + 1, '0');
  let n = Number(m[2] || 0) * 10 ** dec + Number(frac.slice(0, dec) || 0);
  if (Number(frac[dec]) >= 5) n += 1;
  return m[1] ? -n : n;
}
/* F15-008: ONE rule for the cost of a roll by its grade: a damaged piece is not usable, so its cost is 0 (used by cut, grade change and the server) */
export const rollCostFor = (grade, rate) => (grade === 'damage' ? 0 : (+rate || 0));
export const toPaise = v => parseDec(v, 2);   // rupees (text or number) -> paise
export const toMtr = v => parseDec(v, 2);     // metres -> mtr x 100
export const toBp = v => parseDec(v, 2);      // percent -> basis points
const group = n => { const s = String(n); if (s.length <= 3) return s; const last = s.slice(-3), rest = s.slice(0, -3); return rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last; };
const dec2 = n => { const neg = n < 0, a = Math.abs(Math.round(n)); return (neg ? '-' : '') + group(Math.floor(a / 100)) + '.' + String(a % 100).padStart(2, '0'); };
export const fmtRs = p => dec2(p || 0);                 // 12345678 -> "1,23,456.78" (Indian grouping)
export const fmtMtr = m => dec2(m || 0);                // 502550 -> "5,025.50"
export const fmtPct = bp => bp == null ? '—' : ((bp < 0 ? '-' : '') + Math.floor(Math.abs(bp) / 100) + '.' + String(Math.abs(bp) % 100).padStart(2, '0') + '%');
export const fmtRate = p => dec2(p || 0);
export const plain2 = n => (n < 0 ? '-' : '') + Math.floor(Math.abs(n) / 100) + '.' + String(Math.abs(n) % 100).padStart(2, '0'); // for <input> values

export const amt = (mtr, rate) => mulDiv(mtr, rate, 100);       // metres x rate -> paise
export const pctOf = (amount, bp) => mulDiv(amount, bp, 10000); // amount x percent -> paise
export const rateOf = (amount, mtr) => mtr ? mulDiv(amount, 100, mtr) : 0; // paise / metres -> rate

/* ---------- dates (all 'YYYY-MM-DD', no time zones) ---------- */
const D = s => { const [y, m, d] = String(s).split('-').map(Number); return Date.UTC(y, m - 1, d); };
const iso = t => new Date(t).toISOString().slice(0, 10);
export const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && iso(D(s)) === s;
export const addDays = (date, n) => iso(D(date) + n * 86400000);
export const daysBetween = (a, b) => Math.round((D(b) - D(a)) / 86400000); // b - a
export const todayIST = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
export const dmy = s => s ? String(s).slice(8, 10) + '-' + String(s).slice(5, 7) + '-' + String(s).slice(0, 4) : '';
export const dueDate = (date, creditDays) => addDays(date, Math.max(0, creditDays | 0));
// financial year April-March: '2026-12-25' -> '2627'
export function fyOf(date) { const y = +String(date).slice(0, 4), m = +String(date).slice(5, 7), a = m >= 4 ? y : y - 1; return String(a % 100).padStart(2, '0') + String((a + 1) % 100).padStart(2, '0'); }
export function fyRange(date) { const y = +String(date).slice(0, 4), m = +String(date).slice(5, 7), a = m >= 4 ? y : y - 1; return [a + '-04-01', (a + 1) + '-03-31']; }
export function quarterOf(date) { const m = +String(date).slice(5, 7); return m >= 4 && m <= 6 ? 'Q1' : m <= 9 && m >= 7 ? 'Q2' : m >= 10 ? 'Q3' : 'Q4'; }
// The period dropdown: Day | Week | Month | This Year | Last Year | Custom -> [from, to]
export function periodRange(name, today = todayIST(), from, to) {
  const t = today;
  switch (name) {
    case 'Day': return [t, t];
    case 'Week': { const dow = (new Date(D(t)).getUTCDay() + 6) % 7; return [addDays(t, -dow), t]; } // Monday to today
    case 'This Year': return [fyRange(t)[0], t];
    case 'Last Year': return fyRange(addDays(fyRange(t)[0], -1));
    case 'Custom': return [from || t, to || t];
    default: return [t.slice(0, 8) + '01', t];
  }
}
export const ageBucket = days => days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';

/* ---------- shortage: the ONE formula (mill and jobber, every screen and report) ----------
   Shortage % = (sent - received) / sent x 100, counted only when the challan is closed.
   in:  { sentMtr, receivedMtr, allowedBp, sentValue, closed }   sentValue = grey value (paise) of what was sent
   out: { closed, balanceMtr, shortMtr, shortBp, allowedMtr, excessMtr, excessBp, dnAmount, over }
   Open challan: shortMtr / shortBp are null and balanceMtr = sent - received ("Balance at mill"). */
export function shortage({ sentMtr, receivedMtr, allowedBp = 0, sentValue = 0, closed = true }) {
  const bal = sentMtr - receivedMtr;
  if (!closed) return { closed: false, balanceMtr: bal, shortMtr: null, shortBp: null, allowedMtr: pctOf(sentMtr, allowedBp), excessMtr: 0, excessBp: 0, dnAmount: 0, over: false };
  const shortMtr = bal, shortBp = sentMtr ? mulDiv(shortMtr, 10000, sentMtr) : 0;
  const allowedMtr = pctOf(sentMtr, allowedBp), excessMtr = Math.max(0, shortMtr - allowedMtr);
  return { closed: true, balanceMtr: 0, shortMtr, shortBp, allowedMtr, excessMtr, excessBp: sentMtr ? mulDiv(excessMtr, 10000, sentMtr) : 0,
    dnAmount: sentMtr ? mulDiv(excessMtr, sentValue, sentMtr) : 0, over: shortMtr > allowedMtr };
}
/* Finish cost per metre = (grey value + mill charges + job charges + freight - recoverable debit notes) / good finished metres.
   in: { greyValue, charges (sum of the plus items), debitNotes (positive paise, taken off), goodMtr } -> paise per metre */
export function finishCostRate({ greyValue = 0, charges = 0, debitNotes = 0, goodMtr }) {
  return goodMtr > 0 ? mulDiv(greyValue + charges - debitNotes, 100, goodMtr) : 0;
}

/* ---------- interest ----------
   Interest = overdue amount x (monthly % / 30) x days after the due date. */
export const interest = (amount, monthlyBp, days) => days > 0 && amount > 0 ? mulDiv(amount * monthlyBp, days, 300000) : 0;
/* Bill-wise with part payments: each payment lowers the balance from its date.
   in:  { amount, dueDate, monthlyBp, payments: [{ date, amount }], asOn }
   out: { interest, daysLate, balance, parts: [{ from, to, days, amount, interest }] }  (days counted after the due date, up to asOn or full payment) */
export function billInterest({ amount, dueDate: due, monthlyBp, payments = [], asOn }) {
  const pays = payments.filter(p => p.amount).slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  let bal = amount, from = due, total = 0; const parts = [];
  const seg = to => { if (to > from && bal > 0) { const days = daysBetween(from, to), i = interest(bal, monthlyBp, days); parts.push({ from, to, days, amount: bal, interest: i }); total += i; } if (to > from) from = to; };
  for (const p of pays) { if (p.date > asOn) break; seg(p.date); bal -= p.amount; }
  seg(asOn);
  const last = parts[parts.length - 1];
  return { interest: total, daysLate: parts.reduce((s, x) => s + x.days, 0), balance: Math.max(0, bal), parts, upto: last ? last.to : due };
}

/* ---------- GST ----------
   Same state -> CGST + SGST (half each); other state -> IGST. State = first 2 digits of the GSTIN / state code.
   in: { taxable, gstBp, fromState, toState } -> { cgst, sgst, igst, tax, inter } */
export function gstSplit({ taxable, gstBp, fromState, toState }) {
  const inter = !!toState && !!fromState && String(fromState).padStart(2, '0') !== String(toState).padStart(2, '0');
  if (inter) { const igst = pctOf(taxable, gstBp); return { cgst: 0, sgst: 0, igst, tax: igst, inter: true }; }
  const half = mulDiv(taxable, gstBp, 20000); return { cgst: half, sgst: half, igst: 0, tax: half * 2, inter: false };
}
// GST on a taxable amount for a popup preview: the same figure the server saves (intra-state: CGST and SGST rounded each, summed)
export function gstTotal(taxable, gstBp, inter = false) { return inter ? pctOf(taxable, gstBp) : 2 * mulDiv(taxable, gstBp, 20000); }
// to the rupee, half away from zero (same for plus and minus amounts)
export function roundOff(amount) { const a = Math.abs(amount), r0 = Math.floor((a + 50) / 100) * 100, r = amount < 0 ? -r0 : r0; return { rounded: r, diff: r - amount }; }

/* ---------- TDS ----------
   rule: { code, rate_ind_bp, rate_other_bp, threshold_single, threshold_year }  (row of yj_tax_rules)
   in:  { base, rule, kind: 'individual' | 'other', yearBefore (same party + section, this FY, before this bill), mode }
   mode 'bill' (194C, 194H): applies when this bill > threshold_single, or year total crosses threshold_year; TDS on the whole bill.
   mode 'excess' (194Q): TDS only on the part of the year's purchase above threshold_year.
   out: { applies, bp, amount, on } */
export function tds({ base, rule, kind = 'other', yearBefore = 0, mode }) {
  if (!rule || base <= 0) return { applies: false, bp: 0, amount: 0, on: 0 };
  const bp = kind === 'individual' ? rule.rate_ind_bp : rule.rate_other_bp;
  const m = mode || (String(rule.code).toUpperCase().includes('194Q') ? 'excess' : 'bill');
  if (m === 'excess') { const on = Math.max(0, yearBefore + base - (rule.threshold_year || 0)) - Math.max(0, yearBefore - (rule.threshold_year || 0)); return { applies: on > 0, bp, amount: pctOf(on, bp), on }; }
  const applies = (rule.threshold_single > 0 && base > rule.threshold_single) || (rule.threshold_year > 0 && yearBefore + base > rule.threshold_year) || (!rule.threshold_single && !rule.threshold_year);
  return { applies, bp, amount: applies ? pctOf(base, bp) : 0, on: applies ? base : 0 };
}

/* ---------- GSTIN / PAN ---------- */
export const STATES = { '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory' };
export const validGstin = s => /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(s || '').toUpperCase());
export const validPan = s => /^[A-Z]{5}\d{4}[A-Z]$/.test(String(s || '').toUpperCase());
export const stateOfGstin = s => validGstin(s) ? String(s).slice(0, 2) : '';
export const panOfGstin = s => validGstin(s) ? String(s).toUpperCase().slice(2, 12) : '';
export const tdsKindOfPan = pan => validPan(pan) ? (['P', 'H'].includes(String(pan).toUpperCase()[3]) ? 'individual' : 'other') : 'other';

/* ---------- amount in words, Indian style: 12345678 paise -> "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Seventy Eight Paise Only" ---------- */
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = n => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
const three = n => (n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : '') + two(n % 100);
export function numWords(n) {
  n = Math.floor(Math.abs(n)); if (!n) return 'Zero';
  const parts = [], crore = Math.floor(n / 10000000), lakh = Math.floor(n / 100000) % 100, th = Math.floor(n / 1000) % 100, rest = n % 1000;
  if (crore) parts.push(numWords(crore) + ' Crore'); if (lakh) parts.push(two(lakh) + ' Lakh'); if (th) parts.push(two(th) + ' Thousand'); if (rest) parts.push(three(rest));
  return parts.join(' ');
}
export function amountInWords(paise) {
  const a = Math.abs(Math.round(paise)), r = Math.floor(a / 100), p = a % 100;
  return (paise < 0 && a ? 'Minus ' : '') + 'Rupees ' + numWords(r) + (p ? ' and ' + two(p) + ' Paise' : '') + ' Only';
}
