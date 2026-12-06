/* Gridiron Madden League site. Reads the league Google Sheet live; falls back to data/fallback.json. */
(function () {
  const C = window.LEAGUE, COL = window.TEAM_COLORS || {};
  const $app = document.getElementById('app');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const logo = (t, lg) => `<img class="logo${lg ? ' lg' : ''}" src="assets/logos/${encodeURIComponent(t)}.png" alt="" onerror="this.style.visibility='hidden'">`;
  const col = t => COL[t] || '#61708c';
  let G = [], USER = {}, TEAMS = [], SOURCE = 'live', ARTICLES = [], OW = {};

  /* ---------- data ---------- */
  function parseCSV(txt) {
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < txt.length; i++) {
      const c = txt[i];
      if (q) { if (c === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
      else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows;
  }
  const num = v => { const s = String(v ?? '').trim(); return s === '' || isNaN(+s) ? null : +s; };
  function addRow(wk, a, ua, sa, b, ub, sb, type) {
    a = String(a || '').trim(); b = String(b || '').trim();
    if (!a || !b || /^team/i.test(a)) return;
    sa = num(sa); sb = num(sb);
    const final = sa !== null && sb !== null && !(sa === 0 && sb === 0 && !/forfeit/i.test(type || ''));
    G.push({ wk, a, b, sa, sb, type: (type || 'Played').trim() || 'Played', final });
    if (ua) USER[a] = String(ua).trim(); if (ub) USER[b] = String(ub).trim();
  }
  async function loadLive() {
    const base = `https://docs.google.com/spreadsheets/d/${C.sheetId}/gviz/tq?tqx=out:csv&headers=0&range=A4:J30&sheet=`;
    const tabs = await Promise.all(Array.from({ length: C.weeks }, (_, i) =>
      fetch(base + encodeURIComponent('Week ' + (i + 1)), { cache: 'no-store' }).then(r => { if (!r.ok) throw 0; return r.text(); })));
    if (tabs.some(t => /<html/i.test(t.slice(0, 200)))) throw new Error('sheet not shared');
    tabs.forEach((t, i) => parseCSV(t).forEach(r => addRow(i + 1, r[0], r[1], r[3], r[4], r[5], r[7], r[9])));
    if (!G.length) throw new Error('empty');
    // Opponent win % (OW%) from the Summary tab: the sheet's standings tiebreaker
    try {
      const s = await fetch(base.replace('range=A4:J30', 'range=B4:H40') + 'Summary', { cache: 'no-store' }).then(r => r.text());
      parseCSV(s).forEach(r => { const v = parseFloat(String(r[6] || '').replace('%', '')); if (r[0] && !isNaN(v)) OW[r[0].trim()] = v; });
    } catch (e) {}
  }
  async function loadFallback() {
    G = []; USER = {};
    const d = await fetch('data/fallback.json').then(r => r.json());
    Object.entries(d.weeks).forEach(([w, gs]) => gs.forEach(g => addRow(+w, ...g)));
    OW = d.ow || {};
    SOURCE = 'backup (' + d.asOf + ')';
  }

  /* ---------- math ---------- */
  function table(through) {
    const T = {};
    TEAMS.forEach(t => T[t] = { t, w: 0, l: 0, pf: 0, pa: 0, gpPts: 0, pfP: 0, paP: 0, res: [] });
    G.filter(g => g.final && g.wk <= through).sort((x, y) => x.wk - y.wk).forEach(g => {
      [[g.a, g.sa, g.b, g.sb], [g.b, g.sb, g.a, g.sa]].forEach(([x, sx, y, sy]) => {
        const d = T[x], win = sx > sy;
        d.w += win; d.l += !win; d.pf += sx; d.pa += sy;
        d.res.push({ wk: g.wk, r: win ? 'W' : 'L', opp: y, pf: sx, pa: sy, type: g.type });
        if (!/forfeit/i.test(g.type)) { d.gpPts++; d.pfP += sx; d.paP += sy; }
      });
    });
    const wp = t => T[t].w / Math.max(1, T[t].w + T[t].l);
    TEAMS.forEach(t => {
      const d = T[t]; d.wp = wp(t); d.net = d.pf - d.pa;
      d.sos = d.res.length ? d.res.reduce((s, r) => s + wp(r.opp), 0) / d.res.length : .5;
      d.ppg = d.gpPts ? d.pfP / d.gpPts : 0; d.papg = d.gpPts ? d.paP / d.gpPts : 0;
      d.mov = d.gpPts ? (d.pfP - d.paP) / d.gpPts : 0;
      d.l3 = d.res.slice(-3).filter(r => r.r === 'W').length;
      d.streak = ''; if (d.res.length) { const last = d.res[d.res.length - 1].r; let n = 0; for (let i = d.res.length - 1; i >= 0 && d.res[i].r === last; i--) n++; d.streak = last + n; }
      d.power = 100 * d.wp + 1.2 * d.mov + 40 * (d.sos - .5) + 3 * d.l3;
    });
    const rank = (key, desc) => {
      const v = TEAMS.map(t => +T[t][key].toFixed(3)).sort((a, b) => desc ? b - a : a - b);
      TEAMS.forEach(t => { const x = +T[t][key].toFixed(3), i = v.indexOf(x) + 1; T[t][key + 'Rk'] = i + (v.filter(y => y === x).length > 1 ? 'T' : ''); });
    };
    rank('ppg', true); rank('papg', false); rank('sos', true);
    [...TEAMS].sort((a, b) => T[b].power - T[a].power).forEach((t, i) => T[t].prank = i + 1);
    standingsOrder(T).forEach((t, i) => T[t].srank = i + 1);
    return T;
  }
  const owOf = (T, t) => OW[t] !== undefined ? OW[t] : +(T[t].sos * 100).toFixed(1);
  // Standings: wins, then opponent win % (OW%, same as the league sheet), then net points
  const standingsOrder = T => [...TEAMS].sort((a, b) => T[b].w - T[a].w || T[a].l - T[b].l || (owOf(T, b) - owOf(T, a)) || (T[b].net - T[a].net));
  function playoffStatus(T) {
    const elig = TEAMS.filter(t => !C.ineligible.includes(t)), N = C.playoffSpots;
    const left = t => Math.max(0, C.regularSeasonWeeks - (T[t].w + T[t].l));
    const S = {};
    elig.forEach(t => {
      const maxW = T[t].w + left(t);
      const canCatch = elig.filter(u => u !== t && T[u].w + left(u) >= T[t].w).length;
      const ahead = elig.filter(u => u !== t && T[u].w > maxW).length;
      S[t] = canCatch < N ? 'CLINCHED' : ahead >= N ? 'ELIMINATED' : '';
    });
    C.ineligible.forEach(t => S[t] = 'INELIGIBLE');
    // when the regular season is over, the top N are in
    if (elig.every(t => left(t) === 0)) { const o = standingsOrder(T).filter(t => elig.includes(t)); o.forEach((t, i) => S[t] = i < N ? 'CLINCHED' : 'ELIMINATED'); }
    return S;
  }

  /* ---------- helpers ---------- */
  const weeksWithFinals = () => [...new Set(G.filter(g => g.final).map(g => g.wk))].sort((a, b) => a - b);
  const latestWeek = () => { const w = weeksWithFinals(); return w.length ? w[w.length - 1] : 1; };
  const nextWeek = () => { for (let w = 1; w <= C.weeks; w++) { const gs = G.filter(g => g.wk === w); if (!gs.length || gs.some(g => !g.final)) return w; } return null; };
  const recAt = (T, t) => T[t] ? `${T[t].w}-${T[t].l}` : '0-0';
  const sign = n => (n > 0 ? '+' : '') + n;
  const f1 = n => n.toFixed(1);
  const mvHtml = (prev, now) => { const d = prev - now; return d > 0 ? `<span class=up>▲${d}</span>` : d < 0 ? `<span class=dn>▼${-d}</span>` : `<span class=eq>–</span>`; };
  const typePill = g => /sim/i.test(g.type) ? '<span class="pill p-sim">Sim</span>' : /forfeit/i.test(g.type) ? '<span class="pill p-ff">Forfeit</span>' : '';
  const teamLine = (t, rec) => `<a class=tm href="#/team/${encodeURIComponent(t)}">${logo(t)}<div><div class=n>${esc(t)} <span class=rec>${rec || ''}</span></div><div class=u>${esc(USER[t] || '')}</div></div></a>`;
  function gameCard(g, Tbefore) {
    const aw = g.final && g.sa > g.sb, bw = g.final && g.sb > g.sa;
    const row = (t, s, w, l) => `<div class="row ${g.final ? (w ? 'w' : 'l') : ''}">${teamLine(t, Tbefore ? recAt(Tbefore, t) : '')}<div class=sc>${g.final ? s : ''}</div></div>`;
    return `<div class=game><div class=edge style="background:linear-gradient(${col(g.a)} 50%,${col(g.b)} 50%)"></div>
      ${row(g.a, g.sa, aw)}${row(g.b, g.sb, bw)}
      <div class=tag><span class=${g.final ? 'final' : ''}>${g.final ? 'Final' : 'Week ' + g.wk + ' · Upcoming'}</span>${typePill(g)}</div></div>`;
  }
  function weekPicker(base, cur) {
    let h = '<div class=weeks>';
    for (let w = 1; w <= C.weeks; w++) { const has = G.some(g => g.wk === w && g.final); h += `<a href="#/${base}/${w}" class="${w === cur ? 'on' : ''} ${has ? '' : 'fut'}">${w > C.regularSeasonWeeks ? 'WK ' + w : 'WK ' + w}</a>`; }
    return h + '</div>';
  }
  function md(src) {
    const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
    let out = '', list = false;
    src.split(/\n/).forEach(l => {
      if (/^\s*[-*] /.test(l)) { if (!list) { out += '<ul>'; list = true; } out += '<li>' + inline(l.replace(/^\s*[-*] /, '')) + '</li>'; return; }
      if (list) { out += '</ul>'; list = false; }
      if (/^# /.test(l)) out += '<h1>' + inline(l.slice(2)) + '</h1>';
      else if (/^## /.test(l)) out += '<h2>' + inline(l.slice(3)) + '</h2>';
      else if (l.trim()) out += '<p>' + inline(l) + '</p>';
    });
    return out + (list ? '</ul>' : '');
  }
  const head = (title, sub) => `<h1 class=pg>${title}</h1><div class=sub>${sub || ''}</div>`;

  /* ---------- pages ---------- */
  function ticker() {
    const w = latestWeek(), gs = G.filter(g => g.wk === w && g.final);
    document.getElementById('ticker').innerHTML = gs.map(g => {
      const aw = g.sa > g.sb;
      return `<a class=tk href="#/scores/${w}"><div class=h>WK ${w} · FINAL${/sim/i.test(g.type) ? ' · SIM' : /forfeit/i.test(g.type) ? ' · FF' : ''}</div>
      <div class="r ${aw ? 'w' : 'l'}"><span>${esc(g.a)}</span><span>${g.sa}</span></div><div class="r ${aw ? 'l' : 'w'}"><span>${esc(g.b)}</span><span>${g.sb}</span></div></a>`;
    }).join('');
  }
  function standingsTable(T, compact) {
    const S = playoffStatus(T), o = standingsOrder(T);
    let h = `<div class="card tblwrap"><table class=tbl><thead><tr><th>#</th><th class=l>Team</th><th>W-L</th><th>Pct</th>${compact ? '' : '<th>PF</th><th>PA</th>'}<th>Net</th><th>OW%</th>${compact ? '' : '<th>PPG</th><th>Opp PPG</th><th>Off Rk</th><th>Def Rk</th><th>SOS Rk</th>'}<th>Strk</th>${compact ? '' : '<th class=l>Status</th>'}</tr></thead><tbody>`;
    let elig = 0;
    o.forEach((t, i) => {
      const d = T[t]; if (!C.ineligible.includes(t)) elig++;
      const cut = elig === C.playoffSpots && !C.ineligible.includes(t);
      const st = S[t] === 'CLINCHED' ? '<span class="pill p-cl">Clinched</span>' : S[t] === 'ELIMINATED' ? '<span class="pill p-el">Eliminated</span>' : S[t] === 'INELIGIBLE' ? '<span class="pill p-el">Ineligible</span>' : '';
      h += `<tr class="${cut ? 'cut' : ''}"><td class=rk>${i + 1}</td><td class=l>${teamLine(t)}</td><td class=big>${d.w}-${d.l}</td><td>${d.wp.toFixed(3).replace(/^0/, '')}</td>${compact ? '' : `<td>${d.pf}</td><td>${d.pa}</td>`}<td class="${d.net > 0 ? 'pos' : d.net < 0 ? 'neg' : ''}">${sign(d.net)}</td><td>${owOf(T, t).toFixed(1)}</td>${compact ? '' : `<td>${f1(d.ppg)}</td><td>${f1(d.papg)}</td><td>${d.ppgRk}</td><td>${d.papgRk}</td><td>${d.sosRk}</td>`}<td>${d.streak}</td>${compact ? '' : `<td class=l>${st}</td>`}</tr>`;
    });
    return h + '</tbody></table></div>';
  }
  function powerList(T, Tprev, n) {
    const o = [...TEAMS].sort((a, b) => T[a].prank - T[b].prank).slice(0, n || 99);
    return '<div class=card>' + o.map(t => {
      const d = T[t];
      return `<a class=pr href="#/team/${encodeURIComponent(t)}"><div class=edge style="background:${col(t)}"></div><div class=rk>${d.prank}</div><div class=mv>${Tprev ? mvHtml(Tprev[t].prank, d.prank) : ''}</div>${logo(t, true)}
      <div class=info><div class=tm><div><div class=n>${esc(t)} <span class=rec>${d.w}-${d.l}</span></div><div class=u>${esc(USER[t] || '')}</div></div></div>
      ${n ? '' : `<div class=stats>Off <b>#${d.ppgRk}</b> (${f1(d.ppg)}) · Def <b>#${d.papgRk}</b> (${f1(d.papg)}) · SOS <b>#${d.sosRk}</b> · Avg margin <b>${sign(+f1(d.mov))}</b></div>`}
      <div class=form>${d.res.slice(-5).map(r => `<span class=${r.r} title="Wk ${r.wk} vs ${esc(r.opp)} ${r.pf}-${r.pa}">${r.r}</span>`).join('')}</div></div>
      <div class=score>${f1(d.power)}<small>Power score</small></div></a>`;
    }).join('') + '</div>';
  }
  function home() {
    const w = latestWeek(), T = table(w), Tb = table(w - 1), nw = nextWeek();
    const art = ARTICLES[0];
    let h = head('League Home', `${esc(C.season)} · Through week <b>${w}</b>`);
    h += `<h2 class=sec>Week ${w} Results <a href="#/scores/${w}">All scores ›</a></h2><div class=games>${G.filter(g => g.wk === w).map(g => gameCard(g, Tb)).join('')}</div>`;
    h += `<div class=grid2><div><h2 class=sec>Standings <a href="#/standings">Full standings ›</a></h2>${standingsTable(T, true)}</div>
      <div><h2 class=sec>Power Rankings <a href="#/power">Top ${TEAMS.length} ›</a></h2>${powerList(T, Tb, 6)}
      ${art ? `<h2 class=sec>Latest News <a href="#/news">All news ›</a></h2><div class=card><a class=newsitem href="#/news/${art.week}"><div class=k>Week ${art.week} Recap</div><div class=t>${esc(art.title)}</div><div class=x>${esc(art.blurb)}</div></a></div>` : ''}</div></div>`;
    if (nw && G.some(g => g.wk === nw)) h += `<h2 class=sec>Up Next: Week ${nw} <a href="#/schedule">Schedule ›</a></h2><div class=games>${G.filter(g => g.wk === nw).map(g => gameCard(g, table(nw - 1))).join('')}</div>`;
    return h;
  }
  function scores(w) {
    w = w || latestWeek();
    const gs = G.filter(g => g.wk === w), Tb = table(w - 1);
    return head('Scores', `Week <b>${w}</b>`) + weekPicker('scores', w) +
      (gs.length ? `<div class=games>${gs.map(g => gameCard(g, Tb)).join('')}</div>` : `<div class="card loading">No games posted for week ${w} yet.</div>`);
  }
  function standings() {
    const w = latestWeek(), T = table(w);
    return head('Standings', `Through week <b>${w}</b> · Top ${C.playoffSpots} make the playoffs`) + standingsTable(T) +
      `<div class=note>Ties in the standings are broken by opponent win % (OW%, the average record of the teams you've played), then net points, matching the league sheet. Red dashed line = playoff cut. Forfeits count as 1-0 in records and net points, but are left out of per-game averages and offense/defense ranks.</div>`;
  }
  function power() {
    const w = latestWeek();
    return head('Power Rankings', `After week <b>${w}</b>`) + powerList(table(w), table(w - 1)) +
      `<div class=note>Power score = 100 × win% + 1.2 × average margin (forfeits excluded) + 40 × (strength of schedule − .500) + 3 × wins in last 3 games. Arrows show movement from last week.</div>`;
  }
  function schedule(w) {
    const nw = nextWeek(); w = w || nw || latestWeek();
    const gs = G.filter(g => g.wk === w);
    return head('Schedule', `Week <b>${w}</b>${w > C.regularSeasonWeeks ? ' · Postseason' : ''}`) + weekPicker('schedule', w) +
      (gs.length ? `<div class=games>${gs.map(g => gameCard(g, table(w - 1))).join('')}</div>` : `<div class="card loading">Matchups for week ${w} haven't been posted yet.</div>`);
  }
  async function news(wk) {
    if (wk) {
      const a = ARTICLES.find(x => x.week === +wk); if (!a) return head('News') + '<div class="card loading">Article not found.</div>';
      return `<div class="card article">${md(a.text)}</div><p class=note><a href="#/news">‹ All news</a></p>`;
    }
    return head('News', 'Weekly recaps') + '<div class=card>' + (ARTICLES.map(a => `<a class=newsitem href="#/news/${a.week}"><div class=k>Week ${a.week} Recap · ${esc(a.date || '')}</div><div class=t>${esc(a.title)}</div><div class=x>${esc(a.blurb)}</div></a>`).join('') || '<div class=loading>No articles yet.</div>') + '</div>';
  }
  function teams() {
    const T = table(latestWeek());
    return head('Teams', `${TEAMS.length} teams`) + '<div class=teams>' + standingsOrder(T).map(t => `<a class=teamcard style="border-left-color:${col(t)}" href="#/team/${encodeURIComponent(t)}">${logo(t, true)}<div class=tm><div><div class=n>${esc(t)} <span class=rec>${recAt(T, t)}</span></div><div class=u>${esc(USER[t] || '')}</div></div></div></a>`).join('') + '</div>';
  }
  function team(t) {
    if (!TEAMS.includes(t)) return head('Team not found');
    const w = latestWeek(), T = table(w), d = T[t], S = playoffStatus(T);
    let h = `<div class="card hero" style="border-left-color:${col(t)}">${logo(t, true)}<div><div class=n>${esc(t)}</div><div class=u>${esc(USER[t] || '')} · ${d.w}-${d.l} · ${ordinal(d.srank)} in standings${S[t] ? ' · ' + S[t].toLowerCase() : ''}</div></div></div>`;
    const st = [['Record', `${d.w}-${d.l}`], ['Power Rank', '#' + d.prank], ['Net Points', sign(d.net)], ['Points / Game', f1(d.ppg)], ['Allowed / Game', f1(d.papg)], ['Off Rank', '#' + d.ppgRk], ['Def Rank', '#' + d.papgRk], ['Streak', d.streak || '–']];
    h += '<div class=statrow>' + st.map(([k, v]) => `<div class=stat><div class=v>${v}</div><div class=k>${k}</div></div>`).join('') + '</div>';
    h += `<h2 class=sec>Schedule & Results</h2><div class="card tblwrap"><table class=tbl><thead><tr><th>Wk</th><th class=l>Opponent</th><th>Opp Record</th><th class=l>Result</th><th class=l>Type</th></tr></thead><tbody>`;
    G.filter(g => g.a === t || g.b === t).sort((x, y) => x.wk - y.wk).forEach(g => {
      const home = g.a === t, opp = home ? g.b : g.a, my = home ? g.sa : g.sb, th = home ? g.sb : g.sa;
      const res = g.final ? `<span class=${my > th ? 'pos' : 'neg'}><b>${my > th ? 'W' : 'L'}</b></span> ${my}-${th}` : '<span class=eq>Upcoming</span>';
      h += `<tr><td>${g.wk}</td><td class=l>${teamLine(opp)}</td><td>${recAt(T, opp)}</td><td class="l big">${res}</td><td class=l>${g.final ? typePill(g) || '<span class=eq>Played</span>' : ''}</td></tr>`;
    });
    return h + '</tbody></table></div>';
  }
  const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

  /* ---------- router ---------- */
  async function route() {
    const [, page = '', arg] = (location.hash || '#/').split('/').map(decodeURIComponent);
    document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href').split('/')[1] === page));
    const views = { '': home, scores: () => scores(+arg), standings, power, schedule: () => schedule(+arg), news: () => news(arg), teams, team: () => team(arg) };
    const warn = SOURCE === 'live' ? '' : `<div class=warn>Showing the backup copy of the league data from ${esc(SOURCE.replace(/.*\(|\)/g, ''))}. The live sheet couldn't be reached.</div>`;
    $app.innerHTML = warn + await (views[page] || home)();
    window.scrollTo(0, 0);
  }

  async function init() {
    document.getElementById('season').textContent = C.season;
    try { await loadLive(); } catch (e) { console.warn('Live sheet unavailable, using backup', e); await loadFallback(); }
    TEAMS = [...new Set(G.flatMap(g => [g.a, g.b]))].sort();
    try {
      const list = await fetch('data/articles.json', { cache: 'no-store' }).then(r => r.json());
      ARTICLES = (await Promise.all(list.map(async a => {
        const text = await fetch(a.file, { cache: 'no-store' }).then(r => r.text());
        const title = (text.match(/^# (.+)$/m) || [, 'Week ' + a.week])[1].replace(/^Week \d+:\s*/, '');
        const blurb = (text.split('\n').find(l => l.trim() && !/^[#*-]/.test(l.trim())) || '').slice(0, 220);
        return { ...a, text, title, blurb: blurb.length >= 220 ? blurb + '…' : blurb };
      }))).sort((a, b) => b.week - a.week);
    } catch (e) { ARTICLES = []; }
    document.getElementById('status').textContent = SOURCE === 'live' ? 'Live from the league sheet' : 'Backup data';
    if (C.adminUrl) { const a = document.getElementById('admin'); a.href = C.adminUrl; a.hidden = false; }
    ticker();
    window.addEventListener('hashchange', route);
    route();
  }
  init();
})();
