// Barcode / label inputs, server side: which product codes and sizes the server accepts, and what
// label code string each one produces (core.js skuCode: skuS[size] or (code || '?') + '_' + size).
// The label printer (views.js barCanvas / lblCodes) only draws printable ASCII (0x20-0x7E) as Code 128.
// Made-up data only. Run: node --no-warnings tests/barcode-labels.test.mjs
import { makeApp, test, eq, ok, done } from './harness.mjs';

const LABEL_OK = s => /^[\x20-\x7e]+$/.test(String(s)); // views.js: the guard before JsBarcode
const skuCode = (p, s) => (p && p.skuS && p.skuS[s]) || (p && p.code || '?') + '_' + s; // core.js:149

async function save(a, id, data, who = 'admin') {
  return a.write([{ col: 'products', id, data }], who);
}
const errOf = r => (r.body && r.body.error ? r.body.error.message : '');

const cases = [
  // [label, id, product data, expect saved?, expected label code list (when saved)]
  ['normal code and sizes', 'p-normal', { code: 'TSH-100', name: 'Test tee', sizes: ['S', 'M', 'L'] }, true],
  ['empty item code', 'p-empty', { code: '', name: 'No code', sizes: ['M'] }, false, 'needs an item code'],
  ['item code with a space', 'p-space', { code: 'TSH 100', name: 'Space', sizes: ['M'] }, false, 'spaces'],
  ['item code with underscore', 'p-under', { code: 'TSH_100', name: 'Under', sizes: ['M'] }, false, 'spaces'],
  ['item code with en dash (Word/Excel paste)', 'p-dash', { code: 'TSH\u2013100', name: 'Dash', sizes: ['M'] }, true],
  ['item code in Hindi', 'p-hindi', { code: 'कुर्ता-1', name: 'Kurta', sizes: ['M'] }, true],
  ['item code 70 characters (no length limit)', 'p-long', { code: 'X'.repeat(70), name: 'Long', sizes: ['M'] }, true],
  ['size in Hindi', 'p-hsize', { code: 'KUR-2', name: 'Kurta 2', sizes: ['मीडियम'] }, true],
  ['size with a no-break space', 'p-nbsp', { code: 'KUR-3', name: 'Kurta 3', sizes: ['XL\u00a0'] }, true],
  ['numeric sizes', 'p-num', { code: 'JN-4', name: 'Jeans', sizes: [28, 30] }, true],
  ['size with a slash and a space', 'p-slash', { code: 'JN-5', name: 'Jeans 5', sizes: ['XL/2XL', 'Free Size'] }, true],
  ['sizes listed twice (case only)', 'p-dupsz', { code: 'TSH-6', name: 'Dup size', sizes: ['M', 'm'] }, false, 'listed twice'],
  ['no sizes', 'p-nosz', { code: 'TSH-7', name: 'No size', sizes: [] }, false, '1 to 60 sizes'],
  ['item code same as p-normal, other case', 'p-dupcase', { code: 'tsh-100', name: 'Dup case', sizes: ['M'] }, false, 'duplicate_code'],
  ['item code same as p-normal, trailing space', 'p-duptrim', { code: 'TSH-100 ', name: 'Dup trim', sizes: ['M'] }, false, 'duplicate_code'],
];

const a = await makeApp();
// the admin user must exist for products writes in makeApp (DEV_USER admin) - run each case
for (const [label, id, data, expectOk, msg] of cases) {
  await test('save: ' + label, async () => {
    const r = await save(a, id, data);
    if (expectOk) {
      ok(r.status === 200, 'expected saved, got ' + r.status + ' ' + errOf(r));
    } else {
      ok(r.status === 400, 'expected refused, got ' + r.status);
      if (msg) ok(errOf(r).includes(msg), 'refusal text: ' + errOf(r));
    }
  });
}

// What label each saved product produces, and whether the printer can draw it
await test('label codes of the saved products (skuCode, printable ASCII only)', async () => {
  const rows = [];
  for (const [, id] of cases) {
    const d = a.doc('products', id); if (!d) continue;
    for (const s of d.sizes) {
      const code = skuCode(d, s);
      rows.push(`${id.padEnd(10)} ${JSON.stringify(code).padEnd(34)} ${LABEL_OK(code) ? 'prints' : 'NO BARCODE (toast only)'}`);
    }
  }
  console.log(rows.map(r => '       ' + r).join('\n'));
  ok(rows.length > 0, 'some products saved');
});

// Products that exist with no item code (saved before the server rule, or by an old import): skuCode gives '?_M'
await test('legacy products with no item code all print the same label code', async () => {
  a.seed('products', 'legacy-1', { code: '', name: 'Old one', sizes: ['M'] });
  a.seed('products', 'legacy-2', { code: '', name: 'Old two', sizes: ['M'] });
  const c1 = skuCode(a.doc('products', 'legacy-1'), 'M'), c2 = skuCode(a.doc('products', 'legacy-2'), 'M');
  eq(c1, '?_M', 'code of a product with no item code');
  eq(c1, c2, 'two different products share one label code');
});

// A per-size SKU override (skuS) is free text: the server does not check it
await test('skuS override with a control character is stored and prints no barcode', async () => {
  const r = await save(a, 'p-skus', { code: 'KUR-9', name: 'Override', sizes: ['M'], skuS: { M: 'KUR-9\u0001M' } });
  ok(r.status === 200, 'server accepted skuS: ' + r.status + ' ' + errOf(r));
  eq(LABEL_OK(skuCode(a.doc('products', 'p-skus'), 'M')), false, 'label guard result');
});

done();
