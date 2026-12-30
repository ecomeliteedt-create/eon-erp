// Quick Scan: the closed "View only" PDF viewer card no longer shows under the Quick Scan screen (below Save dispatch),
// while the chat PDF viewer still exists and still opens. Source-level check, no data. Run: node --no-warnings tests/quickscan-view-only.test.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, ok, done } from './harness.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => readFileSync(path.join(ROOT, 'public', f), 'utf8');
const html = read('index.html'), css = read('css/app.css'), chatA = read('js/chat-a.js');

await test('Quick Scan section still holds its own controls and no View only card', () => {
  const sec = html.slice(html.indexOf('<section id="v-scan"'), html.indexOf('<!-- FINANCE -->'));
  ok(sec.includes('id="qsSave"'), 'Save dispatch button is in the Quick Scan section');
  ok(!/View only/.test(sec), 'no "View only" text inside the Quick Scan section');
});

await test('the PDF viewer card is hidden while Quick Scan is shown', () => {
  ok(/body:has\(#v-scan:not\(\[hidden\]\)\) dialog#tcPdfDlg:not\(\[open\]\)\{display:none!important\}/.test(css), 'scoped CSS rule present');
  ok(/dialog\.tcpdf\{[^}]*display:flex/.test(css), 'the viewer keeps its open layout');
});

await test('other screens still have the PDF viewer and it still opens', () => {
  ok(html.includes('<dialog id="tcPdfDlg" class="tcpdf"'), 'tcPdfDlg is still in index.html');
  ok(chatA.includes("$('tcPdfDlg').showModal()"), 'chat opens it with showModal');
});

done();
