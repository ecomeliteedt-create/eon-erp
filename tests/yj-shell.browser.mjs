// YJ shell browser check: the Yamuna Ji company opens inside EON with the approved menu, routes, period dropdown, helpers and print rule;
// EON itself is as before when the user leaves. Made-up data only. Run: node tests/yj-shell.browser.mjs   (SHOT_DIR=/dir saves screenshots)
import { makeYj, openYj } from './yj-harness.mjs';
let bad = 0; const check = (name, cond, extra) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || extra === undefined ? '' : '  ' + JSON.stringify(extra))); if (!cond) bad++; };
const SHOT = process.env.SHOT_DIR;
const yj = await makeYj();
const b = await openYj(yj, { route: 'dashboard' }), p = b.page;
const txt = sel => p.evaluate(s => [...document.querySelectorAll(s)].filter(a => !a.classList.contains('hide')).map(a => a.textContent.trim()), sel);
try {
  check('menu is exactly the eight groups', JSON.stringify(await txt('#yjtabs a')) === JSON.stringify(['Dashboard', 'Sales', 'Purchase', 'Fabric Process', 'Job Work', 'Inventory', 'Finance', 'Reports']), await txt('#yjtabs a'));
  check('period dropdown and one Settings button at the right', JSON.stringify(await txt('#yjtools > .popw > button, #yjtools > button')) === JSON.stringify(['Month ▾', '⚙ Settings']), await txt('#yjtools > .popw > button, #yjtools > button'));
  check('no company label; compact period dates beside Search', !(await p.$('#yjCoPill')) && /^01-\d\d to \d\d-\d\d-\d{4}$|^\d\d-\d\d-\d{4}$/.test((await txt('#yjPerLbl'))[0]) && await p.evaluate(() => document.getElementById('yjPerLbl').nextElementSibling.id === 'searchBtn'), await txt('#yjPerLbl'));
  check('EON screens bar is hidden while Yamuna Ji is open; top row marks Yamuna Ji', await p.evaluate(() => getComputedStyle(document.getElementById('tabs')).display === 'none' && document.querySelector('#topRow a.on').dataset.t === 'yamuna'));
  check('dashboard has no second row', await p.evaluate(() => document.getElementById('yjSub').hidden && document.getElementById('yjSub2').hidden));
  const want = { 'sales/orders': ['Sales Orders', 'Sale Challans', 'Sales Invoices (Tax Invoice)', 'Sale Returns / Credit Note'], 'purchase/bills': ['Pending Weaver Bills', 'Grey Return / Debit Note'],
    'fabric/grey': ['Weaver Inward & Gray Stock', 'Mill Outward Challans', 'RFD Fabric & Processing', 'Mill Bills', 'Checking / Grading'], 'job/out': ['Job Out', 'Job Receive', 'Jobber Bills'], 'inventory/raw': ['Raw Material', 'Finish Goods'],
    'finance/receipts': ['Receipts', 'Payments', 'Journal / Contra / Expense', 'Bank Import', 'Outstanding (उघराणी)', 'Interest', 'Ledger', 'PDC / Cheque Register', 'Fixed Assets', 'GST', 'TDS', 'MSME'],
    'settings/company': ['Company Profile', 'Party Master', 'Item Masters', 'Ledger & Groups', 'Other Masters', 'Tax & Rules', 'Admin Panel'] };
  for (const [r, list] of Object.entries(want)) { await b.go(r); check('second row of ' + r, JSON.stringify(await txt('#yjSub a')) === JSON.stringify(list), await txt('#yjSub a')); }
  await b.go('inventory/samples');
  check('Inventory > Finish Goods has the third row', JSON.stringify(await txt('#yjSub2 a')) === JSON.stringify(['Stock', 'Sample / Approval', 'Physical Stock Check']) && (await txt('#yjSub a.on'))[0] === 'Finish Goods' && (await txt('#yjSub2 a.on'))[0] === 'Sample / Approval');
  if (SHOT) await b.shot(SHOT + '/yj-shell-inventory.png', { full: false });
  const all = await p.evaluate(() => Object.values(YJ.MENU.SUB).flat().map(x => x[0]).concat(Object.values(YJ.MENU.SUB3).flat().map(x => x[0])).join(' | '));
  check('no Purchase Order, no Complaints, no screen codes anywhere in the menu', !/order.*purchase|purchase order|\bPO\b|complaint|claim|\bS\d\d\b/i.test(all), all);
  const routes = await p.evaluate(() => { const m = YJ.MENU, r = ['dashboard', 'reports'].concat(Object.values(m.SUB).flat().map(x => x[1]), Object.values(m.SUB3).flat().map(x => x[1])); return [...new Set(r)].filter(x => !YJ.screens[x]); });
  check('every menu item has a registered screen', routes.length === 0, routes);
  // period
  await b.go('finance/ledger'); await p.click('#yjPerBtn');
  check('period choices', JSON.stringify(await txt('#yjPerPop > button')) === JSON.stringify(['Day', 'Week', 'Month', 'This Year', 'Last Year', 'Custom']));
  await p.click('[data-per="Last Year"]'); await p.waitForTimeout(200);
  check('Last Year = the financial year before', await p.evaluate(() => { const t = YJ.today(), y = +t.slice(0, 4) - (+t.slice(5, 7) >= 4 ? 1 : 2), q = YJ.period(); return q.name === 'Last Year' && q.from === y + '-04-01' && q.to === (y + 1) + '-03-31'; }));
  await p.click('#yjPerBtn'); await p.click('[data-per="Custom"]'); await p.fill('#yjPerFrom', '2026-01-01'); await p.fill('#yjPerTo', '2026-01-31'); await p.click('[data-perapply]'); await p.waitForTimeout(200);
  check('Custom period applies and closes', await p.evaluate(() => YJ.period().from === '2026-01-01' && YJ.period().to === '2026-01-31' && document.getElementById('yjPerPop').hidden));
  // a screen with table, search, seg, sort, row click, actions, dialog, picker, form values
  const r = await p.evaluate(async () => {
    const out = {}; let opened = null, acted = null;
    YJ.screen('reports/demo', { title: 'Demo', async render(el, ctx) { const rows = [{ id: 'a', n: 'Sample B', m: 5025 }, { id: 'b', n: 'Sample A', m: 1000 }]; ctx.actions({ hi: id => { acted = id; } });
      ctx.draw(() => { el.innerHTML = YJ.search('q', ctx.state.q, 'Search') + YJ.seg('f', [['all', 'All'], ['big', 'Big']], ctx.state.f || 'all') + YJ.table('demo', [{ k: 'n', l: 'Name', v: x => x.n, r: x => YJ.esc(x.n) }, { k: 'm', l: 'Mtr', n: 1, v: x => x.m, r: x => YJ.mtr(x.m) }, { k: 'r', l: 'Rate', money: 1, r: () => '1.00' }, { k: 'a', l: '', x: false, r: x => `<button data-act="hi" data-id="${x.id}">Hi</button>` }],
        rows.filter(x => YJ.hit(ctx.state.q, x.n) && (ctx.state.f !== 'big' || x.m > 2000)), { onRow: id => { opened = id; } }); }); } });
    YJ.go('reports/demo'); await new Promise(z => setTimeout(z, 200));
    const names = () => [...document.querySelectorAll('#yjview tbody tr td:first-child')].map(x => x.textContent);
    out.first = names(); document.querySelector('#yjview th[data-sort="n"]').click(); out.sorted = names();
    document.querySelector('#yjview [data-seg="big"]').click(); out.seg = names(); document.querySelector('#yjview [data-seg="all"]').click();
    const q = document.querySelector('#yjview [data-search]'); q.focus(); q.value = 'sample a'; q.dispatchEvent(new Event('input', { bubbles: true })); out.search = names(); out.focusKept = document.activeElement && document.activeElement.dataset.search === 'q';
    document.querySelector('#yjview tbody tr td').click(); document.querySelector('#yjview [data-act="hi"]').click(); await new Promise(z => setTimeout(z, 50)); out.opened = opened; out.acted = acted;
    out.data = YJ.tableData('demo');
    const d = YJ.dialog(`<div class="dlg"><h2>Demo</h2><div class="fgrid">${YJ.field('Weaver', YJ.partyPicker('weaver_id', 'weaver', ''))}${YJ.field('Rate / Mtr', '<input name="rate" data-t="money" value="32">')}${YJ.field('Mtr', '<input name="mtr" data-t="mtr" value="50.25">')}${YJ.field('Interest %', '<input name="bp" data-t="pct" value="1.5">')}</div><table><tbody data-rows><tr><td><input name="tp_no" value="1"><input name="m" data-t="mtr" value="50"></td></tr><tr><td><input name="tp_no" value=""><input name="m" data-t="mtr" value=""></td></tr></tbody></table><p class="yjerr" data-err></p><div class="foot acts"><button data-close>Cancel</button><button class="b-ind" data-act="save">Save</button></div></div>`, { cls: 'big', actions: { save: (btn, dl) => { out.form = YJ.formData(dl); out.rows = YJ.rowsData(dl.querySelector('[data-rows]')); throw new Error('Demo error'); } } });
    YJ.pickValue(d, 'weaver_id', YJ.parties('weaver')[0].id); d.querySelector('[data-act="save"]').click(); await new Promise(z => setTimeout(z, 80));
    out.err = d.querySelector('[data-err]').textContent; YJ.closeDialog(); out.closed = !document.querySelector('dialog.yjdlg[open]');
    out.wa = YJ.waLink('98765 00000', 'Sample text'); out.words = YJ.calc.amountInWords(640000);
    return out;
  });
  check('table: draw, sort, seg, search keep focus', JSON.stringify([r.first, r.sorted, r.seg, r.search, r.focusKept]) === JSON.stringify([['Sample B', 'Sample A'], ['Sample A', 'Sample B'], ['Sample B'], ['Sample A'], true]), r);
  check('table: row click and action button', r.opened === 'b' && r.acted === 'b', [r.opened, r.acted]);
  check('table export data has no action column', JSON.stringify(r.data) === JSON.stringify({ head: ['Name', 'Mtr', 'Rate'], body: [['Sample A', '10.00', '1.00']] }), r.data);
  check('form values come back as integers; picker gives the id; empty grid rows are skipped', r.form.rate === 3200 && r.form.mtr === 5025 && r.form.bp === 150 && /^P_weaver/.test(r.form.weaver_id) && JSON.stringify(r.rows) === JSON.stringify([{ tp_no: '1', m: 5000 }]), [r.form, r.rows]);
  check('an error thrown in a popup action is shown in the popup; close works', r.err === 'Demo error' && r.closed);
  check('WhatsApp link and amount in words', r.wa === 'https://wa.me/919876500000?text=Sample%20text' && r.words === 'Rupees Six Thousand Four Hundred Only', [r.wa, r.words]);
  // paper + print: only the paper prints
  await p.evaluate(() => YJ.paper(`<div class="paper">${YJ.paperHead('Ledger Account')}<p>Sample</p>${YJ.paperFoot()}</div>`, { title: 'Ledger Account' }));
  check('paper preview: white sheet, indigo company name', await p.evaluate(() => { const s = getComputedStyle(document.querySelector('dialog .paper')), n = getComputedStyle(document.querySelector('dialog .pp-name')); return s.backgroundColor === 'rgb(255, 255, 255)' && n.color === 'rgb(79, 70, 229)'; }));
  if (SHOT) await b.shot(SHOT + '/yj-shell-paper.png', { full: false });
  await p.evaluate(() => { window.print = () => {}; YJ.printPaper(document.querySelector('dialog [data-paper]')); }); await p.waitForTimeout(120); await p.emulateMedia({ media: 'print' });
  check('print shows only the paper', JSON.stringify(await p.evaluate(() => [...document.body.children].filter(e => getComputedStyle(e).display !== 'none').map(e => e.id))) === JSON.stringify(['yjPrintRoot']));
  await p.emulateMedia({ media: 'screen' }); await p.waitForTimeout(1700); await p.evaluate(() => YJ.closeDialog());
  // leave to EON and come back
  await p.click('#topRow a[data-t="eon"]'); await p.waitForTimeout(400);
  check('back in EON: its screens bar is shown again', await p.evaluate(() => !document.body.classList.contains('yjOn') && getComputedStyle(document.getElementById('tabs')).display !== 'none' && document.querySelector('section[id^=v-]:not([hidden])').id === 'v-dashboard'));
  await p.click('#topRow a[data-t="yamuna"]'); await p.waitForTimeout(400);
  check('Yamuna Ji opens again on its dashboard', await p.evaluate(() => document.body.classList.contains('yjOn') && document.querySelector('#yjtabs a.on').textContent === 'Dashboard'));
  check('no page errors', b.errors.length === 0, b.errors);
} finally { await b.close(); }
// roles and phone
const g = await openYj(yj, { route: 'finance/ledger', who: 'godown' });
try {
  check('godown role: no Finance, Reports or Settings; the screen is refused', await g.page.evaluate(() => { const t = [...document.querySelectorAll('#yjtabs a:not(.hide)')].map(a => a.textContent).join('|'); return t === 'Dashboard|Sales|Purchase|Fabric Process|Job Work|Inventory' && /cannot open this screen/.test(document.getElementById('yjview').textContent) && !document.querySelector('#yjtools [data-go]') && YJ.canMoney() === false; }));
} finally { await g.close(); }
const ph = await openYj(yj, { route: 'fabric/grey', phone: true });
try {
  check('phone: the YJ menu row is shown and scrolls sideways; page does not scroll sideways', await ph.page.evaluate(() => { const t = document.getElementById('yjtabs'); return getComputedStyle(t).display === 'flex' && t.scrollWidth > t.clientWidth && document.documentElement.scrollWidth <= innerWidth + 1; }));
  if (SHOT) await ph.shot(SHOT + '/yj-shell-phone.png', { full: false });
  check('phone: no page errors', ph.errors.length === 0, ph.errors);
} finally { await ph.close(); }
console.log(`\nyj-shell browser: ${bad ? bad + ' failed' : 'all passed'}`); process.exit(bad ? 1 : 0);
