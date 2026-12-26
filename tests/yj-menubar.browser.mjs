// Company menu bar rule (CLAUDE.md): Yamuna Ji's menu sits in EDP's second row with the same Search / bell / Sign out,
// and Search finds only what the user may see. Made-up data only. Run: node tests/yj-menubar.browser.mjs
import { makeYj, openYj } from './yj-harness.mjs';
let bad = 0; const check = (name, cond, extra) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || extra === undefined ? '' : '  ' + JSON.stringify(extra))); if (!cond) bad++; };
const yj = await makeYj();
const lot = await yj.fx.lot({ lot_no: 'LOTGRAY-FIND1', date: '2020-05-05' }); // outside the current period on purpose
const inv = await yj.fx.invoice({ invoice_no: 'YJ-FIND-0001' });
await yj.fx.settle({ bill_id: inv.bill_id, amount: 100 });
// made-up EON records that a Yamuna-only user must never be shown
yj.app.seed('ops', 'yjonly', { name: 'Sample Yamuna Only', role: 'staff', cos: ['yamuna'] });
yj.app.seed('ops', 'fabonly', { name: 'Sample Fabtex Only', role: 'staff', cos: ['fabtex'] });
yj.app.seed('products', 'pEON', { name: 'ZZEON Secret Shirt', code: 'ZZEON', sizes: ['M'] });
yj.app.seed('txns', 'tEON', { type: 'in', no: 'ZZEON-1', party: 'ZZEON Vendor', date: '2026-12-01', at: 1, lines: [{ pid: 'pEON', size: 'M', qty: 1, loc: 'Main' }] });
const roles = { owner: 'admin' };
const box = (p, s) => p.evaluate(s => { const e = document.querySelector(s); if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right), cy: Math.round(r.y + r.height / 2) }; }, s);
const pal = async (p, q) => { await p.keyboard.press('Control+k'); await p.fill('#palQ', q); await p.waitForTimeout(500); return p.$$eval('#palList li', l => l.map(x => x.textContent.trim())); };
const shut = p => p.evaluate(() => document.getElementById('palDlg').close());

for (const width of [1890, 1440, 1100]) {
  const b = await openYj(yj, { route: 'fabric/grey', width }), p = b.page;
  const yjBar = await box(p, '#yjbar'), yjBtn = [await box(p, '#searchBtn'), await box(p, '#bell'), await box(p, '#outBtn')];
  await p.evaluate(() => { location.hash = '#edp'; }); await p.waitForTimeout(400);
  const edpBar = await box(p, '#tabs'), edpBtn = [await box(p, '#searchBtn'), await box(p, '#bell'), await box(p, '#outBtn')];
  check(width + ': Search, bell, Sign out are exactly where EDP has them', JSON.stringify(yjBtn.map(x => [x.x, x.w, x.h])) === JSON.stringify(edpBtn.map(x => [x.x, x.w, x.h])) && Math.abs(yjBtn[0].y - edpBtn[0].y) <= 2, { yjBtn, edpBtn });
  check(width + ': the Yamuna menu is in the EDP second row, beside the buttons', yjBar.x === edpBar.x && yjBar.y === edpBar.y && Math.abs(yjBar.h - edpBar.h) <= 2 && yjBar.r < yjBtn[0].x && Math.abs(yjBar.cy - yjBtn[0].cy) <= 2, { yjBar, edpBar });
  check(width + ': on EDP the Yamuna bar is gone', (await box(p, '#yjbar')) === null);
  if (width >= 1440) {
    await p.evaluate(() => { location.hash = '#yamuna/fabric/grey'; }); await p.waitForTimeout(400);
    const lb = await box(p, '#yjPerLbl'), sb = await box(p, '#searchBtn'), t = await p.$eval('#yjtabs', e => [e.clientWidth, e.scrollWidth]);
    check(width + ': the period dates are in the Search row, left of Search, and the menu still fits', lb && lb.r <= sb.x && Math.abs(lb.cy - sb.cy) <= 4 && t[1] <= t[0], { lb, sb, t });
    await p.evaluate(() => { location.hash = '#edp'; }); await p.waitForTimeout(400);
    check(width + ': no period dates on EDP', (await box(p, '#yjPerLbl')) === null);
    await p.evaluate(() => { location.hash = '#yamuna/dashboard'; }); await p.waitForTimeout(400);
  }
  if (width === 1440) {
    await b.go('dashboard');
    await p.click('#yjPerBtn'); check('period dropdown opens in the bar', !(await p.$eval('#yjPerPop', e => e.hidden)));
    await p.click('[data-per="Week"]'); check('period changes', (await p.textContent('#yjPerBtn')).startsWith('Week'));
    check('the dates beside Search follow the dropdown', await p.evaluate(() => { const q = YJ.period(), t = document.getElementById('yjPerLbl').textContent; return t.endsWith(YJ.dmy(q.to)) && t.startsWith(YJ.dmy(q.from).slice(0, 5)); }));
    await p.click('#yjtools [data-go]'); await p.waitForTimeout(300); check('Settings button opens Yamuna settings', p.url().includes('#yamuna/settings/company'), p.url());
    let l = await pal(p, ''); check('search (empty) lists Yamuna screens only', l.length > 5 && l.some(t => t.includes('Sales Orders')) && !l.some(t => /inward challan|Report:|Purchase Order|Complaint/i.test(t)), l);
    l = await pal(p, 'Sample Customer X'); check('search finds a party', l.some(t => t.includes('Sample Customer X') && t.includes('Party')), l);
    await p.click('#palList li:first-child button'); await p.waitForTimeout(600); check('party opens its ledger', p.url().includes('finance/ledger?party=P_custX'), p.url());
    l = await pal(p, 'ZZEON'); check('search in Yamuna Ji shows no EON data', l.length === 1 && l[0] === 'Nothing found.', l); await shut(p);
    for (const [no, route] of [['LOTGRAY-FIND1', 'fabric/grey'], ['YJ-FIND-0001', 'sales/invoices']]) {
      await b.go('dashboard'); await p.evaluate(() => YJ.setPeriod('Month'));
      l = await pal(p, no); check('search finds ' + no, l.some(t => t.includes(no)), l);
      await p.click('#palList li:has-text("' + no + '") button'); await p.waitForTimeout(900);
      check(no + ' opens on its screen with the row showing', p.url().includes('#yamuna/' + route) && (await p.$$eval('#yjview table tbody tr', (r, n) => r.some(x => x.textContent.includes(n)), no)), p.url());
    }
    for (const c of ['fabtex', 'teaching', 'elite', 'etnowear']) {
      await p.evaluate(c => { location.hash = '#' + c; }, c); await p.waitForTimeout(250);
      const got = [await box(p, '#searchBtn'), await box(p, '#bell'), await box(p, '#outBtn')];
      check(c + ': same top buttons as EDP, no company menu', JSON.stringify(got.map(x => [x.x, x.w, x.h])) === JSON.stringify(edpBtn.map(x => [x.x, x.w, x.h])) && (await box(p, '#yjbar')) === null);
    }
  }
  check(width + ': no page errors', !b.errors.length, b.errors);
  await b.close();
}

{ // a Yamuna-only user: desktop and phone
  const b = await openYj(yj, { route: 'dashboard', who: 'yjonly' }), p = b.page;
  let l = await pal(p, 'ZZEON'); check('Yamuna-only user: no EON data in Search', l.length === 1 && l[0] === 'Nothing found.', l);
  l = await pal(p, ''); check('Yamuna-only user: no EON actions in Search', !l.some(t => /inward challan|Report:|Go to (Dashboard|Inward)/i.test(t)), l); await shut(p);
  await p.evaluate(() => { location.hash = '#chat'; }); await p.waitForTimeout(300);
  l = await pal(p, 'LOTGRAY'); check('Yamuna-only user on Chat still searches Yamuna Ji', l.some(t => t.includes('LOTGRAY-FIND1')), l); await shut(p);
  await p.click('#bell'); check('Yamuna-only user: the bell shows no EON alerts', !(await p.textContent('#bellBox')).match(/SKU|stock|ZZEON/i), await p.textContent('#bellBox'));
  await b.close();
}
{ const b = await openYj(yj, { route: 'dashboard', who: 'godown' }), p = b.page;
  let l = await pal(p, 'YJ-FIND'); check('godown role: Search gives no invoices', !l.some(t => t.includes('YJ-FIND-0001')), l);
  l = await pal(p, 'ledger'); check('godown role: Search gives no Finance screens', !l.some(t => /Ledger/.test(t) && /Finance/.test(t)), l);
  await b.close(); }
{ const b = await openYj(yj, { route: 'fabric/grey', who: 'yjonly', phone: true }), p = b.page;
  const s = await box(p, '#searchBtn'), m = await box(p, '#yjbar');
  check('phone: the buttons are on top, the menu under them', s && m && s.y < 30 && m.y >= s.y + s.h, { s, m });
  const l2 = await box(p, '#yjPerLbl');
  check('phone: the period dates share the Search row', l2 && l2.r <= s.x && Math.abs(l2.cy - s.cy) <= 4 && l2.x >= 0, { l2, s });
  check('phone: menu bar fits the screen', m.x >= 0 && m.r <= 390 && (await p.evaluate(() => document.documentElement.scrollWidth)) <= 390, m);
  check('phone: bottom bar has Yamuna Ji, Chat, Tasks, More', JSON.stringify(await p.$$eval('#bnav a', a => a.filter(x => x.getClientRects().length).map(x => x.id))) === '["bnYj","bnChat","bnTasks","bnMore"]', await p.$$eval('#bnav a', a => a.filter(x => x.getClientRects().length).map(x => x.id || x.dataset.t)));
  await p.click('#bnMore'); check('phone: More has Search', (await p.textContent('#mnGrid')).includes('Search'));
  check('phone: no page errors', !b.errors.length, b.errors); await b.close(); }
console.log(bad ? bad + ' FAILED' : 'ALL PASS'); process.exit(bad ? 1 : 0);
