/* Gridiron Madden League site. Reads the league Google Sheet live; falls back to data/fallback.json. */
(function () {
  const C = window.LEAGUE, COL = window.TEAM_COLORS || {};
  const $app = document.getElementById('app');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const logo = (t, lg) => `<img class="logo${lg ? ' lg' : ''}" src="assets/logos/${encodeURIComponent(t)}.png" alt="" onerror="this.style.visibility='hidden'">`;
  const col = t => COL[t] || '#61708c';
  let G = [], USER = {}, TEAMS = [], SOURCE = 'live', ARTICLES = [], OW = {}, PO = null;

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
      parseCSV(s).forEach(r => { let v = parseFloat(String(r[6] || '').replace('%', '')); if (v <= 1) v *= 100; if (r[0] && !isNaN(v)) OW[r[0].trim()] = v; });
    } catch (e) {}
    // Playoffs tab (each block fetched on its own so Google doesn't mix up text and number columns)
    try {
      const q = (range) => fetch(base.replace('range=A4:J30', 'range=' + range) + 'Playoffs', { cache: 'no-store' }).then(r => r.ok ? r.text() : '').then(t => /<html/i.test(t.slice(0, 200)) ? [] : parseCSV(t));
      const [qf, sf, ch, champ, seeds, settings] = await Promise.all(['A5:L8', 'A12:L13', 'A17:L17', 'A19:L20', 'N5:Q12', 'N15:Z16'].map(q));
      const games = rows => rows.filter(r => (r[0] || '').trim() && (r[4] || '').trim()).map(r => [r[0], r[1], r[3], r[4], r[5], r[7], r[9], r[10], r[11]]);
      const flat = rows => rows.flat().map(x => String(x || '').trim()).filter(Boolean);
      const set = settings.map(r => r.slice(1).map(x => String(x || '').trim()).filter(Boolean));
      PO = {
        seeds: seeds.map(r => String(r[3] || r[2] || r[1] || '').trim()),
        reseed: !/^no/i.test((set[0] || [])[0] || 'yes'),
        ineligible: (set[1] || []).filter(x => !/ineligible/i.test(x)),
        rounds: [{ name: 'Quarterfinals', games: games(qf) }, { name: 'Semifinals', games: games(sf) }, { name: 'Championship', games: games(ch) }],
        champion: flat(champ).filter(x => !/^champion$/i.test(x))[0] || ''
      };
      if (!PO.seeds.some(Boolean)) PO = null;
    } catch (e) { PO = null; }
  }
  async function loadFallback() {
    G = []; USER = {};
    const d = await fetch('data/fallback.json').then(r => r.json());
    Object.entries(d.weeks).forEach(([w, gs]) => gs.forEach(g => addRow(+w, ...g)));
    OW = d.ow || {}; PO = d.playoffs || null;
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
  const mvHtml = (prev, now) => { const d = prev - now; return d > 0 ? `<span class=up>▲${d}</span>` : d < 0 ? `<span class=dn>▼${-d}</span>` : `<span class=eq>—</span>`; };
  const typePill = g => /sim/i.test(g.type) ? '<span class="pill p-sim">Simulated</span>' : /forfeit/i.test(g.type) ? '<span class="pill p-ff">Forfeit</span>' : '';
  const tlink = t => `#/team/${encodeURIComponent(t)}`;
  const teamLine = (t, rec) => `<a class=tm href="${tlink(t)}">${logo(t)}<div><div class=n>${esc(t)}${rec ? ` <span class=rec>${rec}</span>` : ''}</div><div class=u>${esc(USER[t] || '')}</div></div></a>`;
  function gameCard(g, Tbefore) {
    const row = (t, s, w) => `<div class="row ${g.final ? (w ? 'w' : 'l') : ''}">${teamLine(t, Tbefore ? recAt(Tbefore, t) : '')}<div class=sc>${g.final ? s : ''}</div></div>`;
    return `<div class=game>${row(g.a, g.sa, g.sa > g.sb)}${row(g.b, g.sb, g.sb > g.sa)}
      <div class=tag><span class=${g.final ? 'final' : ''}>${g.final ? 'Final' : 'Week ' + g.wk + ' · Upcoming'}</span>${typePill(g)}</div></div>`;
  }
  function weekPicker(base, cur) {
    let h = '<div class=weeks>';
    for (let w = 1; w <= C.weeks; w++) { const has = G.some(g => g.wk === w && g.final); h += `<a href="#/${base}/${w}" class="${w === cur ? 'on' : ''} ${has ? '' : 'fut'}">WK ${w}</a>`; }
    return h + '</div>';
  }
  function md(src) {
    const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
    let out = '', list = false;
    src.split(/\n/).forEach(l => {
      if (/^\s*[-*] /.test(l)) { if (!list) { out += '<ul>'; list = true; } out += '<li>' + inline(l.replace(/^\s*[-*] /, '')) + '</li>'; return; }
      if (list) { out += '</ul>'; list = false; }
      const im = l.match(/^!\[(.*?)\]\((.+?)\)\s*$/);
      if (im) out += `<a href="${esc(im[2])}" target=_blank><img class=artimg src="${esc(im[2])}" alt="${esc(im[1])}" loading=lazy></a>`;
      else if (/^# /.test(l)) out += '<h1>' + inline(l.slice(2)) + '</h1>';
      else if (/^## /.test(l)) out += '<h2>' + inline(l.slice(3)) + '</h2>';
      else if (l.trim()) out += '<p>' + inline(l) + '</p>';
    });
    return out + (list ? '</ul>' : '');
  }
  const head = (eyebrow, title, sub) => `<div class=eyebrow>${eyebrow}</div><h1 class=pg>${title}</h1><div class=sub>${sub || ''}</div>`;
  const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

  /* ---------- pages ---------- */
  function ticker() {
    const w = latestWeek(), gs = G.filter(g => g.wk === w && g.final);
    document.getElementById('ticker').innerHTML = gs.map(g => {
      const aw = g.sa > g.sb;
      return `<a class=tk href="#/scores/${w}"><div class=h>WK ${w} · Final${/sim/i.test(g.type) ? ' · Sim' : /forfeit/i.test(g.type) ? ' · FF' : ''}</div>
      <div class="r ${aw ? 'w' : 'l'}"><span>${esc(g.a)}</span><span>${g.sa}</span></div><div class="r ${aw ? 'l' : 'w'}"><span>${esc(g.b)}</span><span>${g.sb}</span></div></a>`;
    }).join('');
  }
  function standingsTable(T, compact) {
    const S = playoffStatus(T), o = standingsOrder(T);
    const cols = compact ? 6 : 15;
    let h = `<div class="card gl tblwrap"><table class=tbl><thead><tr><th>#</th><th class=l>Team</th><th>W-L</th>${compact ? '' : '<th>Pct</th><th>PF</th><th>PA</th>'}<th>Net</th><th>OW%</th>${compact ? '' : '<th>PPG</th><th>Opp PPG</th><th>Off</th><th>Def</th><th>SOS</th>'}<th>Strk</th>${compact ? '' : '<th class=l>Status</th>'}</tr></thead><tbody>`;
    let elig = 0;
    o.forEach((t, i) => {
      const d = T[t], ok = !C.ineligible.includes(t); if (ok) elig++;
      const st = seedOf(t) ? `<span class="pill p-cl">No. ${seedOf(t)} seed</span>` : S[t] === 'CLINCHED' ? '<span class="pill p-cl">Clinched</span>' : S[t] === 'ELIMINATED' ? '<span class="pill p-el">Eliminated</span>' : S[t] === 'INELIGIBLE' ? '<span class="pill p-el">Ineligible</span>' : '';
      h += `<tr class="${ok && elig <= C.playoffSpots ? 'in' : ''}"><td class=rk>${i + 1}</td><td class=l>${teamLine(t)}</td><td class=big>${d.w}-${d.l}</td>${compact ? '' : `<td>${d.wp.toFixed(3).replace(/^0/, '')}</td><td>${d.pf}</td><td>${d.pa}</td>`}<td class="${d.net > 0 ? 'pos' : d.net < 0 ? 'neg' : ''}">${sign(d.net)}</td><td>${owOf(T, t).toFixed(1)}</td>${compact ? '' : `<td>${f1(d.ppg)}</td><td>${f1(d.papg)}</td><td>${d.ppgRk}</td><td>${d.papgRk}</td><td>${d.sosRk}</td>`}<td>${d.streak}</td>${compact ? '' : `<td class=l>${st}</td>`}</tr>`;
      if (ok && elig === C.playoffSpots && i < o.length - 1) h += `<tr class=cutlbl><td colspan=${cols}>▲ Playoff line</td></tr>`;
    });
    return h + '</tbody></table></div>';
  }
  function powerList(T, Tprev, n) {
    const o = [...TEAMS].sort((a, b) => T[a].prank - T[b].prank).slice(0, n || 99);
    return `<div class="card gl">` + o.map(t => {
      const d = T[t];
      return `<a class="pr${n ? ' compact' : ''}" href="${tlink(t)}"><div class=rk>${d.prank}</div><div class=mv>${Tprev ? mvHtml(Tprev[t].prank, d.prank) : ''}</div>${n ? '' : logo(t, true)}
      <div class=info><div class=nm>${esc(t)} <span class=rec>${d.w}-${d.l}</span></div><div class=u>${esc(USER[t] || '')}</div>
      ${n ? '' : `<div class=stats>Offense <b>#${d.ppgRk}</b> · Defense <b>#${d.papgRk}</b> · Schedule <b>#${d.sosRk}</b> · Avg margin <b>${sign(+f1(d.mov))}</b></div><div class=form>${d.res.slice(-5).map(r => `<span class=${r.r} title="Wk ${r.wk} vs ${esc(r.opp)} ${r.pf}-${r.pa}">${r.r}</span>`).join('')}</div>`}</div>
      <div class=score><b>${f1(d.power)}</b><small>Power</small></div></a>`;
    }).join('') + '</div>';
  }
  function gameOfWeek(w, Tb) {
    const gs = G.filter(g => g.wk === w && g.final && !/forfeit|sim/i.test(g.type));
    if (!gs.length) return null;
    const val = g => (Tb[g.a].wp + Tb[g.b].wp) * 40 - Math.abs(g.sa - g.sb) + (g.sa + g.sb) / 10;
    return gs.sort((x, y) => val(y) - val(x))[0];
  }
  function home() {
    const w = latestWeek(), T = table(w), Tb = table(w - 1), nw = nextWeek(), art = ARTICLES[0];
    const g = gameOfWeek(w, Tb);
    let h = '';
    if (g) {
      const side = (t, s, win) => `<a class="t ${win ? 'w' : 'l'}" href="${tlink(t)}">${logo(t, true)}<div class=n>${esc(t)}</div><div class=u>${esc(USER[t] || '')} · ${recAt(T, t)}</div><div class=s>${s}</div></a>`;
      const winner = g.sa > g.sb ? g.a : g.b, loser = winner === g.a ? g.b : g.a;
      const lead = art && art.week === w ? art.blurb : `${winner} beat ${loser} ${Math.max(g.sa, g.sb)}-${Math.min(g.sa, g.sb)} to move to ${recAt(T, winner)}.`;
      const top = TEAMS.slice().sort((a, b) => T[a].prank - T[b].prank)[0];
      const best = (k, desc) => TEAMS.filter(t => T[t].gpPts).sort((a, b) => desc ? T[b][k] - T[a][k] : T[a][k] - T[b][k])[0];
      const off = best('ppg', true), def = best('papg', false);
      const hot = TEAMS.filter(t => T[t].streak[0] === 'W').sort((a, b) => parseInt(T[b].streak.slice(1)) - parseInt(T[a].streak.slice(1)))[0];
      const ld = (k, t, v, s) => `<a class=ld href="${tlink(t)}">${logo(t)}<div><div class=k>${k}</div><div class=nm>${esc(t)}</div></div><div class=v>${v}<small>${s}</small></div></a>`;
      h += `<section class=hero><div class=main><div class=eyebrow>Week ${w} · Game of the Week</div>
        <div class=gotw>${side(g.a, g.sa, g.sa > g.sb)}<div class=vs>FINAL</div>${side(g.b, g.sb, g.sb > g.sa)}</div>
        <p class=blurb>${esc(lead)}</p></div>
        <div class=side><div class=eyebrow>League Leaders</div><div class=leaders>
          ${ld('Power No. 1', top, f1(T[top].power), 'power score')}
          ${ld('Top Offense', off, f1(T[off].ppg), 'points / game')}
          ${ld('Top Defense', def, f1(T[def].papg), 'allowed / game')}
          ${hot ? ld('Hottest Streak', hot, T[hot].streak, 'straight wins') : ''}
        </div></div></section>`;
    }
    h += playoffStrip();
    h += `<h2 class=sec>Week ${w} Scoreboard <a href="#/scores/${w}">All scores ›</a></h2><div class=games>${G.filter(x => x.wk === w).map(x => gameCard(x, Tb)).join('')}</div>`;
    h += `<div class=grid2><div><h2 class=sec>Standings <a href="#/standings">Full table ›</a></h2>${standingsTable(T, true)}</div>
      <div><h2 class=sec>Power Rankings <a href="#/power">All ${TEAMS.length} ›</a></h2>${powerList(T, Tb, 8)}
      ${art ? `<h2 class=sec>Latest News <a href="#/news">All news ›</a></h2><div class="card gl">${newsItem(art, true)}</div>` : ''}</div></div>`;
    if (nw && G.some(x => x.wk === nw)) h += `<h2 class=sec>Up Next · Week ${nw} <a href="#/schedule">Schedule ›</a></h2><div class=games>${G.filter(x => x.wk === nw).map(x => gameCard(x, table(nw - 1))).join('')}</div>`;
    return h;
  }
  function scores(w) {
    w = w || latestWeek();
    const gs = G.filter(g => g.wk === w), Tb = table(w - 1);
    return head('Scoreboard', `Week ${w}`, w > C.regularSeasonWeeks ? 'Postseason' : `Regular season · ${gs.filter(g => g.final).length} of ${gs.length || 9} games final`) + weekPicker('scores', w) +
      (gs.length ? `<div class=games>${gs.map(g => gameCard(g, Tb)).join('')}</div>` : `<div class="card loading">No games posted for week ${w} yet.</div>`);
  }
  function standings() {
    const w = latestWeek(), T = table(w);
    return head(esc(C.season), 'Standings', `Through week <b>${w}</b> · Top <b>${C.playoffSpots}</b> make the playoffs`) + standingsTable(T) +
      `<div class=note>Ties are broken by opponent win % (OW%, the average record of the teams you've played), then net points, the same as the league sheet. Forfeits count as 1-0 in records and net points but are left out of per-game averages and offense/defense ranks.</div>`;
  }
  function power() {
    const w = latestWeek();
    return head(`After week ${w}`, 'Power Rankings', 'Who would win on a neutral field this week') + powerList(table(w), table(w - 1)) +
      `<div class=note>Power score = 100 × win% + 1.2 × average margin (forfeits excluded) + 40 × (strength of schedule − .500) + 3 × wins in the last 3 games. Arrows show movement from last week.</div>`;
  }
  function schedule(w) {
    const nw = nextWeek(); w = w || nw || latestWeek();
    const gs = G.filter(g => g.wk === w);
    return head(w > C.regularSeasonWeeks ? 'Postseason' : 'Regular season', 'Schedule', `Week <b>${w}</b>`) + weekPicker('schedule', w) +
      (gs.length ? `<div class=games>${gs.map(g => gameCard(g, table(w - 1))).join('')}</div>` : `<div class="card loading">Matchups for week ${w} haven't been posted yet.</div>`);
  }
  const newsItem = (a, sm) => `<a class="newsitem${sm ? ' sm' : ''}" href="#/news/${a.week}"><div class=wk><small>Week</small>${a.week}</div><div><div class=k>Weekly Recap${a.date ? ' · ' + esc(a.date) : ''}</div><div class=t>${esc(a.title)}</div><div class=x>${esc(a.blurb)}</div><span class=more>Read the recap ›</span></div></a>`;
  function news(wk) {
    if (wk) {
      const a = ARTICLES.find(x => x.week === +wk); if (!a) return head('News', 'Not found') ;
      return `<div class="card gl article">${md(a.text)}</div><p class=note><a href="#/news">‹ All news</a></p>`;
    }
    return head('The Wire', 'League News', 'Weekly recaps from around the league') + '<div class="card gl">' + (ARTICLES.map(a => newsItem(a)).join('') || '<div class=loading>No articles yet.</div>') + '</div>';
  }
  function teams() {
    const T = table(latestWeek());
    return head(esc(C.season), 'Teams', `${TEAMS.length} teams · sorted by standings`) + '<div class=teams>' + standingsOrder(T).map((t, i) => `<a class=teamcard href="${tlink(t)}">${logo(t, true)}<div class=tm><div><div class=n>${esc(t)}</div><div class=u>${esc(USER[t] || '')}</div><div class=rec style="margin:4px 0 0">${recAt(T, t)}</div></div></div><span class=seed>${i + 1}</span></a>`).join('') + '</div>';
  }
  function team(t) {
    if (!TEAMS.includes(t)) return head('Teams', 'Team not found');
    const w = latestWeek(), T = table(w), d = T[t], S = playoffStatus(T);
    let h = `<div class=thero>${logo(t, true)}<div><div class=eyebrow>${esc(C.season)}</div><div class=n>${esc(t)}</div><div class=u>Coach <b>${esc(USER[t] || '')}</b> · ${ordinal(d.srank)} in the standings${S[t] ? ' · ' + S[t].toLowerCase() : ''}</div></div><div class=big>${d.w}-${d.l}</div></div>`;
    const st = [['Record', `${d.w}-${d.l}`], ['Power Rank', '#' + d.prank], ['Net Points', sign(d.net)], ['Points / Game', f1(d.ppg)], ['Allowed / Game', f1(d.papg)], ['Offense', '#' + d.ppgRk], ['Defense', '#' + d.papgRk], ['Streak', d.streak || '—']];
    h += '<div class=statrow>' + st.map(([k, v]) => `<div class=stat><div class=v>${v}</div><div class=k>${k}</div></div>`).join('') + '</div>';
    h += `<h2 class=sec>Schedule & Results</h2><div class="card gl tblwrap"><table class=tbl><thead><tr><th>Wk</th><th class=l>Opponent</th><th>Opp Record</th><th class=l>Result</th><th class=l>Type</th></tr></thead><tbody>`;
    G.filter(g => g.a === t || g.b === t).sort((x, y) => x.wk - y.wk).forEach(g => {
      const home = g.a === t, opp = home ? g.b : g.a, my = home ? g.sa : g.sb, th = home ? g.sb : g.sa;
      const res = g.final ? `<span class=${my > th ? 'pos' : 'neg'}>${my > th ? 'W' : 'L'}</span> ${my}-${th}` : '<span class=eq>Upcoming</span>';
      h += `<tr><td>${g.wk}</td><td class=l>${teamLine(opp)}</td><td>${recAt(T, opp)}</td><td class="l big">${res}</td><td class=l>${g.final ? typePill(g) || '<span class=eq>Played</span>' : ''}</td></tr>`;
    });
    return h + '</tbody></table></div>';
  }

  /* ---------- playoffs ---------- */
  const poGame = r => { const [a, ua, sa, b, ub, sb, type, matchup, winner] = r; const A = String(a || '').trim(), B = String(b || '').trim(), x = num(sa), y = num(sb);
    const final = x !== null && y !== null && !(x === 0 && y === 0 && !/forfeit/i.test(type || ''));
    return { a: A, b: B, ua, ub, sa: x, sb: y, type: String(type || '').trim() || 'Played', matchup: String(matchup || '').trim(), final, winner: String(winner || '').trim() || (final ? (x > y ? A : B) : '') }; };
  const seedOf = t => PO ? PO.seeds.indexOf(t) + 1 : 0;
  function bracketGame(g) {
    const row = (t, s) => { const sd = seedOf(t), win = g.final && g.winner === t, lose = g.final && g.winner && g.winner !== t;
      return `<a class="brow ${win ? 'w' : ''} ${lose ? 'l' : ''}" href="${t ? tlink(t) : '#/playoffs'}"><span class=sd>${sd || ''}</span>${t ? logo(t) : '<span class="logo ph"></span>'}<span class=bn><b>${esc(t || 'TBD')}</b><small>${esc(USER[t] || '')}</small></span><span class=bs>${g.final ? s : ''}</span></a>`; };
    return `<div class=bgame><div class=bm>${esc(g.matchup || '')}${g.final ? ' · Final' : ''} ${g.final ? typePill(g) : ''}</div>${row(g.a, g.sa)}${row(g.b, g.sb)}</div>`;
  }
  function playoffs() {
    if (!PO) return head(esc(C.season), 'Playoffs', 'The playoff field will appear here once seeds are set.');
    const R = PO.rounds.map(r => ({ name: r.name, games: r.games.map(poGame) }));
    const tbd = (n, m) => Array.from({ length: n }, (_, i) => ({ a: '', b: '', matchup: m[i] || '', final: false }));
    const cols = [
      { name: 'Quarterfinals', games: R[0].games.length ? R[0].games : tbd(4, ['#1 vs #8', '#4 vs #5', '#2 vs #7', '#3 vs #6']) },
      { name: 'Semifinals', games: R[1].games.length ? R[1].games : tbd(2, PO.reseed ? ['Reseeded', 'Reseeded'] : ['1/8 vs 4/5', '2/7 vs 3/6']) },
      { name: 'Championship', games: R[2].games.length ? R[2].games : tbd(1, ['Title game']) }
    ];
    const champ = PO.champion;
    let h = head(esc(C.season), 'Playoffs', `${PO.seeds.filter(Boolean).length} teams · single elimination${PO.reseed ? ' · reseeded after the quarterfinals' : ''}`);
    h += `<div class=bracket>${cols.map((c, i) => `<div class="bcol c${i}"><div class=bh>${c.name}</div><div class=bgames>${c.games.map(bracketGame).join('')}</div></div>`).join('')}
      <div class="bcol champ"><div class=bh>Champion</div><div class=bgames><div class="trophy ${champ ? 'won' : ''}">
        <img src="assets/crest.svg" alt="">${champ ? `${logo(champ, true)}<div class=cn>${esc(champ)}</div><div class=cu>${esc(USER[champ] || '')}</div>` : `<div class=cn>TBD</div><div class=cu>Season 3 champion</div>`}</div></div></div></div>`;
    const T = table(latestWeek());
    h += `<h2 class=sec>Playoff Seeds</h2><div class=seeds>${PO.seeds.map((t, i) => t ? `<a class=seed href="${tlink(t)}"><span class=n>${i + 1}</span>${logo(t, true)}<div><div class=t>${esc(t)}</div><div class=u>${esc(USER[t] || '')} · ${recAt(T, t)}</div></div></a>` : '').join('')}</div>`;
    if (C.ineligible.length) h += `<div class=note>Not eligible for the playoffs: ${C.ineligible.map(esc).join(', ')}.</div>`;
    return h;
  }
  function playoffStrip() {
    if (!PO) return '';
    const R = PO.rounds.map(r => r.games.map(poGame));
    const cur = R[2].length ? 2 : R[1].length ? 1 : 0, names = ['Quarterfinals', 'Semifinals', 'Championship'];
    if (!R[cur].length) return '';
    return `<h2 class=sec>Playoffs · ${names[cur]} <a href="#/playoffs">Full bracket ›</a></h2>${PO.champion ? `<div class=champbar>${logo(PO.champion, true)}<div><div class=eyebrow>${esc(C.season)} Champion</div><div class=cn>${esc(PO.champion)}</div></div></div>` : ''}<div class="bracket mini">${R[cur].map(bracketGame).join('')}</div>`;
  }

  /* ---------- router ---------- */
  async function route() {
    const [, page = '', arg] = (location.hash || '#/').split('/').map(decodeURIComponent);
    document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href').split('/')[1] === page));
    const views = { '': home, scores: () => scores(+arg), standings, power, schedule: () => schedule(+arg), playoffs, news: () => news(arg), teams, team: () => team(arg) };
    const warn = SOURCE === 'live' ? '' : `<div class=warn>Showing the backup copy of the league data (${esc(SOURCE.replace(/.*\(|\)/g, ''))}). The live sheet couldn't be reached.</div>`;
    $app.innerHTML = warn + await (views[page] || home)();
    window.scrollTo(0, 0);
  }

  async function init() {
    document.getElementById('season').textContent = C.season;
    try { await loadLive(); } catch (e) { console.warn('Live sheet unavailable, using backup', e); await loadFallback(); }
    TEAMS = [...new Set(G.flatMap(g => [g.a, g.b]))].sort();
    if (PO) { C.ineligible = [...new Set([...(C.ineligible || []), ...PO.ineligible.filter(t => TEAMS.includes(t))])];
      PO.rounds.forEach(r => r.games.forEach(g => { if (g[1]) USER[String(g[0]).trim()] = USER[String(g[0]).trim()] || String(g[1]).trim(); if (g[4]) USER[String(g[3]).trim()] = USER[String(g[3]).trim()] || String(g[4]).trim(); })); }
    try {
      const list = await fetch('data/articles.json', { cache: 'no-store' }).then(r => r.json());
      ARTICLES = (await Promise.all(list.map(async a => {
        const text = await fetch(a.file, { cache: 'no-store' }).then(r => r.text());
        const title = (text.match(/^# (.+)$/m) || [, 'Week ' + a.week])[1].replace(/^Week \d+:\s*/, '');
        const blurb = (text.split('\n').find(l => l.trim() && !/^[#*!-]/.test(l.trim())) || '').slice(0, 220);
        return { ...a, text, title, blurb: blurb.length >= 220 ? blurb + '…' : blurb };
      }))).sort((a, b) => b.week - a.week);
    } catch (e) { ARTICLES = []; }
    const st = document.getElementById('status'); st.textContent = SOURCE === 'live' ? 'Live' : 'Backup data'; st.classList.toggle('live', SOURCE === 'live');
    if (C.adminUrl) { const a = document.getElementById('admin'); a.href = C.adminUrl; a.hidden = false; }
    ticker();
    window.addEventListener('hashchange', route);
    route();
  }
  init();
})();
