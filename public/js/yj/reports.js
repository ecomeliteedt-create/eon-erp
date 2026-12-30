/* YJ screens: reports.
   Report picker (groups), filter bar (period from the shell dropdown, compare with last year, party / quality / broker / mill),
   total cards, sortable table, PDF / Excel / Print / WhatsApp / Tally export. Figures come from /api/yj/reports.
   Read yj/CONTRACT.md first. Use only window.YJ helpers and the EON / YJ CSS classes. */
(function () {
  'use strict';
  const YJ = window.YJ, { esc } = YJ;
  const NUMERIC = ['m', 'rs', 'i', 'p', 'x', 'pchg', 'dyn'];
  const FIN = ['owner', 'accountant'];
  let LIST = null;

  YJ.css('reports', '.rp-paper table{width:100%;border-collapse:collapse;font-size:11px}.rp-paper th,.rp-paper td{border-bottom:1px solid #ccc;padding:4px 5px;text-align:left;vertical-align:top}.rp-paper th.n,.rp-paper td.n{text-align:right;white-space:nowrap}.rp-paper tfoot td{font-weight:700;border-top:1px solid #333}.rp-paper .rp-sub{font-size:12px;color:#333;margin:4px 0 8px}');

  const loadList = async () => { if (!LIST) LIST = await YJ.get('reports'); return LIST; };

  // ---------- value formatting ----------
  const bp = (cur, ly) => (ly ? Math.round(((cur - ly) * 10000) / ly) : null);
  function fmtVal(t, v, vt) {
    const k = t === 'dyn' ? vt : t;
    if (v == null || v === '') return '—';
    switch (k) {
      case 'rs': return YJ.rs(v);
      case 'm': return YJ.mtr(v);
      case 'p': return YJ.pct(v);
      case 'x': return (v / 100).toFixed(2);
      case 'd': return YJ.dmy(v);
      case 'i': return String(v);
      default: return esc(v);
    }
  }
    // change in basis points as a coloured chip; for "bad when up" figures (debts, shortage) an increase is red
  const chipPct = (c, bad) => {
    if (c == null) return YJ.chip('new', 'rt-mut');
    const up = c > 0;
    return YJ.chip((up ? '▲ ' : c < 0 ? '▼ ' : '') + Math.abs(c / 100).toFixed(2) + '%', up === !!bad ? 'rt-red' : 'rt-grn');
  };
  const chgChip = (cur, ly, bad) => chipPct(bp(cur, ly), bad);

  // ---------- table cells ----------
  function cellHtml(col, r, plain) {
    const v = r[col.k];
    if (col.k === '_ly') return fmtVal(col.t, r._ly, null);
    if (col.k === '_chg') return r._chg == null ? YJ.chip('new', 'rt-mut') : chipPct(r._chg, r._bad);
    if (col.t === 'pchg') return '—';
    if (col.t === 'chip') return v ? YJ.chip(v, r[col.k + '_c'] || 'rt-mut') : '—';
    if (col.t === 'dyn') return fmtVal('dyn', v, r.vt);
    if (col.t === 'd') return v ? `<span style="white-space:nowrap">${YJ.dmy(v)}</span>` : '—';
    let txt = fmtVal(col.t, v);
    if (col.red && v) txt = `<b style="color:var(--red)">${txt}</b>`;
    if (col.link && r._doc && !plain) return `<span class="lnk" data-act="open" data-type="${esc(r._doc.type)}" data-id="${esc(r._doc.id)}">${txt}</span>`;
    return txt;
  }
  // the number of a cell for Excel (rupees, metres, percent as numbers); text columns and the compare columns stay text
  const numOf = (col, r) => {
    if (col.k[0] === '_') return null;
    const k = col.t === 'dyn' ? r.vt : col.t, v = r[col.k];
    if (v == null || v === '') return '';
    if (k === 'rs' || k === 'm' || k === 'p' || k === 'x') return Number(v) / 100;
    if (k === 'i') return Number(v);
    return null;
  };
  const colSort = col => r => {
    if (col.k === '_chg') return r._chg == null ? -1e15 : r._chg;
    if (col.k === '_ly') return r._ly || 0;
    const x = r[col.k];
    return NUMERIC.includes(col.t) ? (Number(x) || 0) : (x == null ? '' : x);
  };
  const sumOf = (rows, k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);

  // the totals row as numbers, for Excel (same columns as the screen's totals row)
  function totalsNum(data, cols) {
    if (!data.rows.length) return null;
    return cols.map((c, i) => {
      if (i === 0) return data.totalLabel || 'Total';
      if (c.k[0] === '_' || !data.totals.includes(c.k)) return '';
      const n = sumOf(data.rows, c.k); return numOf(c, { [c.k]: n, vt: c.t === 'dyn' ? null : undefined }) ?? '';
    });
  }
  function totalsRow(data, cols, plain) {
    if (!data.rows.length) return null;
    return cols.map((c, i) => {
      if (i === 0) return data.totalLabel || 'Total';
      if (c.k === '_ly') return data.cmpTotals ? fmtVal(c.t, data.cmpTotals.lyTotal) : '';
      if (c.k === '_chg') return data.cmpTotals ? chgChip(data.cmpTotals.curTotal, data.cmpTotals.lyTotal, data.cmpBad) : '';
      if (data.totals.includes(c.k)) return fmtVal(c.t, sumOf(data.rows, c.k));
      return '';
    });
  }

  // ---------- cards ----------
  function cardsHtml(cards) {
    if (!cards || !cards.length) return '';
    return `<div class="kpis yjrep n${cards.length}">${cards.map(k => {
      const v = k.t === 'm' ? YJ.mtr(k.v) + ' <em>mtr</em>' : k.t === 'rs' || (k.t === 'dyn' && k.vt === 'rs') ? 'Rs ' + YJ.rs(k.v) : k.t === 'p' ? YJ.pct(k.v) : k.t === 'x' ? (k.v / 100).toFixed(2) + ' <em>x</em>' : esc(k.v == null ? '—' : k.v);
      const sub = k.cmp ? `${chgChip(k.cmp.cur, k.cmp.ly, k.cmp.bad)} vs last year ${k.cmp.t === 'm' ? YJ.mtr(k.cmp.ly) + ' mtr' : 'Rs ' + YJ.rs(k.cmp.ly)}` : esc(k.s || '');
      return `<div class="kpi card ${esc(k.c || '')}"><small>${esc(k.l)}</small><b>${v}</b><span>${sub}</span></div>`;
    }).join('')}</div>`;
  }

  // ---------- export text ----------
  const cardText = cards => (cards || []).map(k => `${k.l}: ${k.t === 'rs' ? 'Rs ' + YJ.rs(k.v) : k.t === 'm' ? YJ.mtr(k.v) + ' mtr' : k.t === 'p' ? YJ.pct(k.v) : k.t === 'x' ? (k.v / 100).toFixed(2) + ' x' : String(k.v)}`).join('\n');
  function download(name, mime, text) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }
  const plainTable = (data, cols) => {
    const head = cols.map(c => `<th class="${NUMERIC.includes(c.t) ? 'n' : ''}">${esc(c.l)}</th>`).join('');
    const body = data.rows.map(r => `<tr>${cols.map(c => `<td class="${NUMERIC.includes(c.t) ? 'n' : ''}">${cellHtml(c, r, true)}</td>`).join('')}</tr>`).join('');
    const foot = totalsRow(data, cols, true);
    return `<table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length}">No rows for this period and filter.</td></tr>`}</tbody>${foot ? `<tfoot><tr>${foot.map(x => `<td>${x}</td>`).join('')}</tr></tfoot>` : ''}</table>`;
  };

  // ---------- the screen ----------
  YJ.screen('reports', {
    title: 'Reports',
    async render(el, ctx) {
      const st = ctx.state;
      // the address (?r=) picks a report only when it changes; a click in the picker must stick across reloads
      if (ctx.query && ctx.query.r && ctx.query.r !== st.seenQ) { st.rep = ctx.query.r; st.seenQ = ctx.query.r; }
      st.rep = st.rep || 'stock-mill'; st.f = st.f || {}; st.rq = st.rq || ''; st.compare = !!st.compare;
      const p = ctx.period;
      let L, data = null, error = null;
      try {
        L = await loadList();
        { const ids = L.groups.flatMap(g => g.reports.map(r => r.id)); if (ids.length && !ids.includes(st.rep)) st.rep = ids[0]; } // screen ticks: only some groups
        data = await YJ.get('reports/' + st.rep, { from: p.from, to: p.to, compare: st.compare ? 1 : 0, party: st.f.party || '', quality: st.f.quality || '', broker: st.f.broker || '', mill: st.f.mill || '' });
      } catch (e) { error = e; }
      const role = YJ.role();
      const myGroups = L ? L.groups : [];

      ctx.actions({
        pick(id) { st.rep = id; ctx.reload(); },
        open(id, btn) { YJ.run('doc.open', { type: btn.dataset.type, id: btn.dataset.id }); },
        clear() { st.f = {}; ctx.reload(); },
        pdf() { if (data) YJ.exportPdf(data.name, 'rp-' + data.id, null, { landscape: true, sub: periodLine(data, p), right: data.cols.map((c, i) => (NUMERIC.includes(c.t) ? i : -1)).filter(i => i >= 0) }); },
        xls() { if (data) YJ.exportExcel(data.name, 'rp-' + data.id); },
        print() { if (data) YJ.paper(`${YJ.paperHead(data.name)}<p class="rp-sub">${esc(periodLine(data, p))}</p>${cardText(data.cards) ? `<p class="rp-sub">${esc(cardText(data.cards)).replace(/\n/g, '<br>')}</p>` : ''}<div class="rp-paper">${plainTable(data, data.cols)}</div>${YJ.paperFoot()}`, { title: data.name, landscape: true }); },
        wa() { if (data) YJ.whatsapp(null, `${data.name}\n${periodLine(data, p)}\n${cardText(data.cards)}`); },
        async tally(id, btn, ev) { const fmt = ev && ev.shiftKey ? 'csv' : 'xml'; const t = await YJ.get('reports/tally', { from: p.from, to: p.to, format: fmt }); download(t.filename, t.mime, t.text); },
        async tallycsv() { const t = await YJ.get('reports/tally', { from: p.from, to: p.to, format: 'csv' }); download(t.filename, t.mime, t.text); }
      });

      // filter selects and the compare box: listeners replaced on each draw (el is fresh per open)
      el.onchange = e => {
        const t = e.target;
        if (t.matches('[data-rcmp]')) { st.compare = t.checked; ctx.reload(); }
        else if (t.matches('[data-rf]')) { st.f[t.dataset.rf] = t.value; ctx.reload(); }
      };

      ctx.draw(() => {
        if (error) { el.innerHTML = `<div class="card pad"><p class="yjerr">${esc(error.message || 'Could not load the report.')}</p></div>`; return; }
        const pick = myGroups.map(g => {
          const items = g.reports.filter(r => (!r.role || FIN.includes(role)) && (!st.rq || r.name.toLowerCase().includes(st.rq.toLowerCase())));
          if (!items.length) return '';
          return `<div class="rpg">${esc(g.name)}</div>` + items.map(r => `<button class="${st.rep === r.id ? 'on' : ''}" data-act="pick" data-id="${esc(r.id)}" ${st.rep === r.id ? 'aria-current="true"' : ''}>${esc(r.name)}</button>`).join('');
        }).join('');
        const rplist = `<div class="rplist card" id="rpList" aria-label="Reports">${YJ.search('rq', st.rq, 'Search report')}${pick || '<p class="note" style="padding:8px 10px">No report with that name.</p>'}</div>`;
        const filt = (key, label, list) => `<label style="min-width:150px;flex:1 1 150px">${label}<select data-rf="${key}" ${data.filters.includes(key + '_id') ? '' : 'disabled title="Not used by this report"'}><option value="">All</option>${list.map(([v, l]) => `<option value="${esc(v)}" ${st.f[key] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
        const parties = (YJ.boot.parties || []);
        const byRole = r => parties.filter(x => (x.roles || []).includes(r)).map(x => [x.id, x.name]);
        const filters = `<div class="tool card">
            <label class="chk" style="display:flex;gap:8px;align-items:center;font-weight:600;cursor:pointer"><input type="checkbox" data-rcmp ${st.compare ? 'checked' : ''} ${data.cmpTitle ? '' : 'disabled title="No last-year figure for this report"'}> Compare with last year</label>
          </div>
          <div class="tool card" style="align-items:end">
            ${filt('party', 'Party', parties.map(x => [x.id, x.name]))}
            ${filt('quality', 'Quality', (YJ.boot.qualities || []).map(x => [x.id, x.name]))}
            ${filt('broker', 'Broker', byRole('broker'))}
            ${filt('mill', 'Mill', byRole('mill'))}
            <div class="sp"><button data-act="clear">Clear filters</button></div>
          </div>`;
        const periodTxt = data.asOn ? `As on ${YJ.dmy(data.to)}` : `${YJ.dmy(data.from)} to ${YJ.dmy(data.to)}`;
        const cmpNote = data.compare ? (data.cmpTitle && data.cmpTotals ? ` · compared with ${YJ.dmy(data.cmpTotals.lyFrom)} to ${YJ.dmy(data.cmpTotals.lyTo)}` : ' · no last-year figure for this report') : '';
        const role2 = data.roles ? ` ${YJ.chip('Owner / Accountant only', 'rt-amb')}` : '';
        const cols = data.cols.map(c => ({ k: c.k, l: esc(c.l), n: NUMERIC.includes(c.t) ? 1 : 0, c: c.t === 'chip' ? 1 : 0, v: colSort(c), r: r => cellHtml(c, r), num: NUMERIC.includes(c.t) ? (r => numOf(c, r)) : null }));
        const foot = totalsRow(data, data.cols), footNum = totalsNum(data, data.cols);
        const table = YJ.table('rp-' + data.id, cols, data.rows, { foot, footNum, dense: cols.length >= 9, empty: 'No rows for this period and filter. Change the period or the filters.' });
        const note = data.note || 'Every report is made from the same entries as the screens. Nothing is typed in here.';
        el.innerHTML = `<div class="rgrid">${rplist}
          <div class="rmain">
            ${filters}
            <div class="card pad">
              <div class="head2" style="margin:0">
                <div><p class="note">Reports › ${esc(data.group)}${role2}</p>
                  <h3 style="font-size:19px;margin:2px 0 4px">${esc(data.name)}</h3>
                  <p class="note">${esc(ctx.period.name)} · ${periodTxt}${esc(cmpNote)}</p></div>
                <div class="acts" style="flex-wrap:wrap">
                  <button class="b-pdf" data-act="pdf">PDF</button>
                  <button class="b-pdf" data-act="xls">Excel</button>
                  <button data-act="print">Print</button>
                  <button class="b-grn" data-act="wa">WhatsApp</button>
                  <button class="b-ind" data-act="tally" title="Shift + click for CSV">Tally Export</button>
                </div>
              </div>
            </div>
            ${cardsHtml(data.cards)}
            <div class="card">${table}</div>
            <p class="note rpnote">${esc(note)}</p>
          </div></div>`;
      });
    }
  });

  function periodLine(data, p) {
    return `${p.name} · ${data.asOn ? 'as on ' + YJ.dmy(data.to) : YJ.dmy(data.from) + ' to ' + YJ.dmy(data.to)}${data.compare && data.cmpTitle ? ' · compared with last year' : ''}`;
  }
})();
