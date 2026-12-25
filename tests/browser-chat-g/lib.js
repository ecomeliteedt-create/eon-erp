// shared helpers for the hunt scripts (made-up data, port 8811)
const { chromium, devices } = require('playwright');
const P = 8811;
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent };
async function open(b, who, o = {}) {
  const { hash, dark, lang, ...co } = o;
  const c = await b.newContext({ viewport: { width: 1366, height: 800 }, acceptDownloads: true, permissions: ['microphone'], ...co, extraHTTPHeaders: { 'x-dev-user': who } });
  if (dark) await c.addInitScript(() => { try { localStorage.setItem('erpTheme', 'dark'); } catch (e) {} });
  if (lang) await c.addInitScript(l => { try { localStorage.setItem('erpLang', JSON.stringify(l)); } catch (e) {} }, lang);
  const p = await c.newPage(); p.errs = []; p.who = who; p.ctx = c;
  p.on('pageerror', e => p.errs.push(e.message.slice(0, 200)));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) p.errs.push('CON ' + m.text().slice(0, 200)); });
  await p.goto(`http://localhost:${P}/#${hash || 'chat'}`); await p.waitForFunction(() => typeof ready !== 'undefined' && ready, null, { timeout: 60000 });
  try { await p.click('text=Continue →', { timeout: 1500 }); } catch (_) {} await p.waitForTimeout(700); return p;
}
const W = (p, f, a, ms = 9000) => p.waitForFunction(f, a, { timeout: ms }).then(() => true, () => false);
const say = async (p, text) => { await p.fill('#tcIn', text); await p.evaluate(() => document.getElementById('tcForm').requestSubmit()); await p.waitForTimeout(300); };
const openChat = async (p, name) => { await p.click(`#tcList .tcli:has-text("${name}")`); await p.waitForSelector('#tcV:not([hidden])'); await W(p, () => TC.M[TC.open] && TC.M[TC.open].loaded); await p.waitForTimeout(400); };
const back = async p => { await p.evaluate(() => { location.hash = 'chat'; }); await p.waitForTimeout(400); };
const api = (p, path, body) => p.evaluate(async ([path, body]) => { const r = await fetch('/api/chat/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined); let j = null; try { j = await r.json(); } catch (e) {} return { status: r.status, body: j }; }, [path, body || null]);
const sel = (p, text) => p.evaluate(text => { const S = TC.M[TC.open], m = S.list.find(x => (x.t || '').includes(text)); TC.sel = m ? m.id : 0; tcDraw(); return m ? m.id : 0; }, text);
const fit = (p, sel, min = 0) => p.evaluate(([sel, min]) => { const w = innerWidth, out = [];
  if (document.documentElement.scrollWidth > w + 1) out.push('page ' + document.documentElement.scrollWidth);
  for (const root of document.querySelectorAll(sel)) { if (root.scrollWidth > root.clientWidth + 1 && getComputedStyle(root).overflowX !== 'auto') out.push('scroll ' + (root.id || root.className));
    for (const e of [root, ...root.querySelectorAll('button,a,input:not([type=file]):not([hidden]),textarea,select,label.tcatt,label.tcp')]) { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); if (!r.width || !r.height || cs.visibility === 'hidden') continue;
      const name = (e.id || e.dataset.ma || e.dataset.ba || e.dataset.ha || e.className || e.tagName) + '';
      if (r.left < -1 || r.right > w + 1) out.push('off ' + name + ' ' + Math.round(r.left) + '-' + Math.round(r.right));
      if (min && e !== root && e.tagName !== 'A' && !e.matches('.tcq,.tcpic,.tcbr button,.tccvw,label input') && (r.height < min - 0.5 || r.width < min - 0.5)) out.push('small ' + name + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); } }
  return out.join('; '); }, [sel, min]);
module.exports = { chromium, P, phone, open, W, say, openChat, back, api, sel, fit };
