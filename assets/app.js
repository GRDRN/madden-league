/* Gridiron Madden League site. Reads the league Google Sheet live; falls back to data/fallback.json. */
(function () {
  const L = window.LEAGUE, SEASONS = window.SEASONS || [], COL = window.TEAM_COLORS || {};
  const CURRENT = SEASONS[0] ? SEASONS[0].id : 's1';
  let C = {}, SEASON = CURRENT, ARCH = null, STAND = null;
  const LOGOS = new Set(['49ers','Bears','Bengals','Bills','Broncos','Browns','Buccaneers','Cardinals','Chargers','Colts','Chiefs','Commanders','Cowboys','Dolphins','Eagles','Falcons','Giants','Jaguars','Jets','Lions','Packers','Panthers','Patriots','Raiders','Rams','Ravens','Saints','Seahawks','Steelers','Texans','Titans','Vikings']);
  const sheetIdOf = s => { const m = String(s || '').match(/\/d\/([a-zA-Z0-9_-]{20,})/); return m ? m[1] : String(s || '').trim(); };
  const $app = document.getElementById('app');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const logo = (t, lg) => LOGOS.has(t) ? `<img class="logo${lg ? ' lg' : ''}" src="assets/logos/${encodeURIComponent(t)}.png" alt="" onerror="this.style.visibility='hidden'">`
    : `<span class="logo mono${lg ? ' lg' : ''}">${esc(String(t || '?').replace(/^\d+/, m => m).slice(0, 3).toUpperCase())}</span>`;
  const col = t => COL[t] || '#61708c';
  let SUM = null, G = [], USER = {}, TEAMS = [], SOURCE = 'live', ARTICLES = [], OW = {}, PO = null, STATS = null;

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
  function addRow(wk, a, ua, sa, b, ub, sb, type, winner) {
    a = String(a || '').trim(); b = String(b || '').trim();
    if (!a || !b || /^team/i.test(a)) return;
    sa = num(sa); sb = num(sb);
    const final = sa !== null && sb !== null && !(sa === 0 && sb === 0 && !/forfeit/i.test(type || ''));
    let win = String(winner || '').replace(/\s+wins?\b.*$/i, '').trim();
    if (win !== a && win !== b) win = final ? (sa > sb ? a : sb > sa ? b : '') : '';
    type = String(type || 'Played').trim() || 'Played';
    // Unplayed (no-fault) game: zero impact. Not a win, loss or tie, no stats, no line; only logged as a missed game for both coaches.
    // "Tie" is the sheet's old name for the same thing.
    const unplayed = !final && /^(unplayed|tie)$/i.test(type);
    G.push({ wk, a, b, sa, sb, type: unplayed ? 'Unplayed' : type, final, win: unplayed ? '' : win, unplayed });
    if (ua) USER[a] = String(ua).trim(); if (ub) USER[b] = String(ub).trim();
  }
  async function loadLive() {
    const base = `https://docs.google.com/spreadsheets/d/${C.sheetId}/gviz/tq?tqx=out:csv&headers=0&range=A4:J30&sheet=`;
    const tabs = await Promise.all(Array.from({ length: C.weeks }, (_, i) =>
      fetch(base + encodeURIComponent('Week ' + (i + 1)), { cache: 'no-store' }).then(r => { if (!r.ok) throw 0; return r.text(); })));
    if (tabs.some(t => /<html/i.test(t.slice(0, 200)))) throw new Error('sheet not shared');
    tabs.forEach((t, i) => parseCSV(t).forEach(r => addRow(i + 1, r[0], r[1], r[3], r[4], r[5], r[7], r[9], r[8])));
    if (!G.length) throw new Error('empty');
    // Opponent win % (OW%) from the Summary tab: the sheet's standings tiebreaker
    try {
      const s = await fetch(base.replace('range=A4:J30', 'range=B4:H40') + 'Summary', { cache: 'no-store' }).then(r => r.text());
      parseCSV(s).forEach(r => { let v = parseFloat(String(r[6] || '').replace('%', '')); if (v <= 1) v *= 100; if (r[0] && !isNaN(v)) OW[r[0].trim()] = v; });
    } catch (e) {}
    // Playoffs tab (each block fetched on its own so Google doesn't mix up text and number columns)
    try {
      const q = (range) => fetch(base.replace('range=A4:J30', 'range=' + range) + 'Playoffs', { cache: 'no-store' }).then(r => r.ok ? r.text() : '').then(t => /<html/i.test(t.slice(0, 200)) ? [] : parseCSV(t));
      // 12-team layout (Season 4+): Wild Card A5:L8, Divisional A12:L15 (bye teams in A), Semis A19:L20, Final A24:L24, champion row 26, seeds N5:Q16, settings N19:Z20, ineligible T20:T23
      const big = C.playoffSpots === 12;
      const [qf, sf, ch, champ, seeds, settings, wc, inel] = await Promise.all((big ? ['A12:L15', 'A19:L20', 'A24:L24', 'A26:L26', 'N5:Q16', 'N19:Z20', 'A5:L8', 'T20:T23'] : ['A5:L8', 'A12:L13', 'A17:L17', 'A19:L20', 'N5:Q12', 'N15:Z16']).map(q));
      const games = (rows, byes) => rows.filter(r => (r[0] || '').trim() && (byes || (r[4] || '').trim())).map(r => [r[0], r[1], r[3], r[4], r[5], r[7], r[9], r[10], r[11]]);
      const flat = rows => rows.flat().map(x => String(x || '').trim()).filter(Boolean);
      const set = settings.map(r => r.slice(1).map(x => String(x || '').trim()).filter(Boolean));
      PO = {
        seeds: seeds.map(r => String(r[3] || r[2] || r[1] || '').trim()),
        reseed: !/^no/i.test((set[0] || [])[0] || 'yes'),
        ineligible: big ? (inel || []).flat().map(x => String(x || '').trim()).filter(x => x && !/ineligible/i.test(x)) : (set[1] || []).filter(x => !/ineligible/i.test(x)),
        rounds: big ? [{ name: 'Wild Card', games: games(wc) }, { name: 'Divisional', games: games(qf, true) }, { name: CONFS() ? 'Conference Title' : 'Semifinals', games: games(sf) }, { name: 'Championship', games: games(ch) }]
          : [{ name: 'Quarterfinals', games: games(qf) }, { name: 'Semifinals', games: games(sf) }, { name: 'Championship', games: games(ch) }],
        champion: flat(champ).filter(x => !/^champion$/i.test(x))[0] || ''
      };
      if (!PO.seeds.some(Boolean)) PO = null;
    } catch (e) { PO = null; }
    try { await loadStats(); } catch (e) { console.warn('stats unavailable', e); STATS = null; }
  }
  async function loadFallback() {
    G = []; USER = {};
    const d = await fetch(C.fallback || 'data/fallback.json').then(r => r.json());
    Object.entries(d.weeks).forEach(([w, gs]) => gs.forEach(g => addRow(+w, ...g)));
    OW = d.ow || {}; PO = d.playoffs || null;
    SOURCE = 'backup (' + d.asOf + ')';
  }

  async function loadArchive() {
    const d = ARCH = await fetch(C.archive, { cache: 'no-store' }).then(r => r.json());
    Object.entries(d.weeks || {}).forEach(([w, gs]) => gs.forEach(g => addRow(+w, ...g)));
    OW = d.ow || {}; STAND = d.standings || null;
    (STAND || []).forEach(x => { if (x.user) USER[x.team] = USER[x.team] || x.user; });
    if (d.playoffs) PO = { seeds: d.seeds || [], reseed: false, ineligible: [], note: d.playoffs.note || '', champion: d.playoffs.champion || '',
      rounds: d.playoffs.rounds.map(r => ({ name: r.name, note: r.note || '', games: r.games.map(g => [g.a, USER[g.a] || '', g.sa, g.b, USER[g.b] || '', g.sb, g.type || 'Played', g.matchup || '', g.winner || '']) })) };
    SOURCE = 'archive';
  }

  /* ---------- math ---------- */
  function table(through) {
    const T = {};
    TEAMS.forEach(t => T[t] = { t, w: 0, l: 0, pf: 0, pa: 0, gpPts: 0, pfP: 0, paP: 0, res: [] });
    G.filter(g => g.final && g.wk <= through).sort((x, y) => x.wk - y.wk).forEach(g => {
      [[g.a, g.sa, g.b, g.sb], [g.b, g.sb, g.a, g.sa]].forEach(([x, sx, y, sy]) => {
        const d = T[x], win = g.win === x;
        d.w += win; d.l += !win; d.pf += sx; d.pa += sy;
        d.res.push({ wk: g.wk, r: win ? 'W' : 'L', opp: y, pf: sx, pa: sy, type: g.type });
        if (!/forfeit/i.test(g.type)) { d.gpPts++; d.pfP += sx; d.paP += sy; }
      });
    });
    if (STAND && (!G.length || (ARCH && ARCH.partial))) STAND.forEach(x => { const d = T[x.team]; if (d) { d.w = x.w; d.l = x.l; d.net = x.net; d.noStats = true; } });
    const wp = t => T[t].w / Math.max(1, T[t].w + T[t].l);
    TEAMS.forEach(t => {
      const d = T[t]; d.wp = wp(t); if (!d.noStats) d.net = d.pf - d.pa;
      d.sos = d.res.length ? d.res.reduce((s, r) => s + wp(r.opp), 0) / d.res.length : .5;
      d.ppg = d.gpPts ? d.pfP / d.gpPts : 0; d.papg = d.gpPts ? d.paP / d.gpPts : 0;
      d.mov = d.gpPts ? (d.pfP - d.paP) / d.gpPts : 0;
      d.l3 = d.res.slice(-3).filter(r => r.r === 'W').length;
      d.streak = ''; if (d.res.length) { const last = d.res[d.res.length - 1].r; let n = 0; for (let i = d.res.length - 1; i >= 0 && d.res[i].r === last; i--) n++; d.streak = last + n; }
    });
    const rank = (key, desc) => {
      const v = TEAMS.map(t => +T[t][key].toFixed(3)).sort((a, b) => desc ? b - a : a - b);
      TEAMS.forEach(t => { const x = +T[t][key].toFixed(3), i = v.indexOf(x) + 1; T[t][key + 'Rk'] = i + (v.filter(y => y === x).length > 1 ? 'T' : ''); });
    };
    rank('ppg', true); rank('papg', false); rank('sos', true);
    standingsOrder(T).forEach((t, i) => T[t].srank = i + 1);
    return T;
  }
  const owOf = (T, t) => OW[t] !== undefined ? OW[t] : +(T[t].sos * 100).toFixed(1);
  // Standings: wins, then opponent win % (OW%, same as the league sheet), then net points
  const preOrder = () => !ARCH && PRE && PRE.season === SEASON && PRE.teams && !G.some(g => g.final) ? PRE.teams.map(r => r.team) : null;
  const standingsOrder = T => preOrder() ? preOrder().filter(t => T[t]).concat(Object.keys(T).filter(t => !preOrder().includes(t))) : STAND ? STAND.map(x => x.team).filter(t => T[t]) : [...TEAMS].sort((a, b) => T[b].w - T[a].w || T[a].l - T[b].l || (owOf(T, b) - owOf(T, a)) || (T[b].net - T[a].net));
  function playoffStatus(T) {
    if (CONFS()) return Object.assign({}, ...CONFS().map(c => playoffStatusIn(T, TEAMS.filter(t => confOf(t) === c), confSpots())));
    return playoffStatusIn(T, TEAMS, C.playoffSpots);
  }
  function playoffStatusIn(T, pool, N) {
    const elig = pool.filter(t => !C.ineligible.includes(t));
    const left = t => Math.max(0, C.regularSeasonWeeks - (T[t].w + T[t].l) - G.filter(g => g.unplayed && g.wk <= C.regularSeasonWeeks && (g.a === t || g.b === t)).length);
    const S = {};
    elig.forEach(t => {
      const maxW = T[t].w + left(t);
      const canCatch = elig.filter(u => u !== t && T[u].w + left(u) >= T[t].w).length;
      const ahead = elig.filter(u => u !== t && T[u].w > maxW).length;
      S[t] = canCatch < N ? 'CLINCHED' : ahead >= N ? 'ELIMINATED' : '';
    });
    C.ineligible.filter(t => pool.includes(t)).forEach(t => S[t] = 'INELIGIBLE');
    // when the regular season is over, the top N are in
    if (elig.every(t => left(t) === 0)) { const o = standingsOrder(T).filter(t => elig.includes(t)); o.forEach((t, i) => S[t] = i < N ? 'CLINCHED' : 'ELIMINATED'); }
    return S;
  }

  /* ---------- helpers ---------- */
  const weeksWithFinals = () => [...new Set(G.filter(g => g.final).map(g => g.wk))].sort((a, b) => a - b);
  const latestWeek = () => { const w = weeksWithFinals(); return w.length ? w[w.length - 1] : 1; };
  const nextWeek = () => { for (let w = 1; w <= C.weeks; w++) { const gs = G.filter(g => g.wk === w); if (!gs.length || gs.some(g => !g.final && !g.unplayed)) return w; } return null; };
  const recAt = (T, t) => T[t] ? `${T[t].w}-${T[t].l}` : '0-0';
  const sign = n => (n > 0 ? '+' : '') + n;
  const f1 = n => n.toFixed(1);
  const mvHtml = (prev, now) => { const d = prev - now; return d > 0 ? `<span class=up>▲${d}</span>` : d < 0 ? `<span class=dn>▼${-d}</span>` : `<span class=eq>—</span>`; };
  const typePill = g => g.unplayed ? '<span class="pill p-un">Unplayed · No result</span>' : /sim/i.test(g.type) ? '<span class="pill p-sim">Simulated</span>' : /forfeit/i.test(g.type) ? '<span class="pill p-ff">Forfeit</span>' : '';
  const tlink = t => `#/team/${encodeURIComponent(t)}`;
  const teamLine = (t, rec, ux) => `<a class=tm href="${tlink(t)}">${logo(t)}<div><div class=n>${esc(t)}${rec ? ` <span class=rec>${rec}</span>` : ''}</div><div class=u>${esc(USER[t] || '')}${ux || ''}</div></div></a>`;
  function gameCard(g, Tbefore) {
    const L = gameLine(g);
    const row = (t, s, w) => `<div class="row ${g.final ? (w ? 'w' : 'l') : ''}">${teamLine(t, Tbefore ? recAt(Tbefore, t) : '', L ? ' ' + crBadge(L[t === g.a ? 'ra' : 'rb']) : '')}<div class=sc>${g.final ? s : ''}</div></div>`;
    return `<div class=game>${row(g.a, g.sa, g.win === g.a)}${row(g.b, g.sb, g.win === g.b)}${L ? lineStrip(g, L) : ''}
      <div class=tag><span class=${g.final ? 'final' : ''}>${g.final ? 'Final' : 'Week ' + g.wk + (g.unplayed ? ' · Not played' : ' · Upcoming')}</span>${typePill(g)}${g.final && !ARCH && !/forfeit/i.test(g.type) ? `<a class=boxlink href="${glink(g)}">${recapOf(g) ? 'Recap & box score' : 'Box score'} ›</a>` : ''}</div></div>`;
  }
  function weekPicker(base, cur) {
    let h = '<div class=weeks>';
    for (let w = 1; w <= C.weeks; w++) { const has = G.some(g => g.wk === w && g.final); h += `<a href="#/${base}/${w}" class="${w === cur ? 'on' : ''} ${has ? '' : 'fut'}">WK ${w}</a>`; }
    return h + '</div>';
  }
  /* ---------- bylines: every written piece shows who wrote it and when (Justin 2026-12-20). Reporter name lives in config.js LEAGUE.reporter ---------- */
  const REPORTER = () => (window.LEAGUE && LEAGUE.reporter) || 'Ian Davenport';
  function fdate(d, short) {
    if (!d) return '';
    const t = new Date(/^\d{4}-\d\d-\d\d$/.test(String(d).trim()) ? String(d).trim() + 'T12:00:00' : d);
    return isNaN(t) ? String(d) : t.toLocaleDateString('en-US', { month: short ? 'short' : 'long', day: 'numeric', year: 'numeric' });
  }
  const byline = (author, date, extra) => `<div class=byline>By <b>${esc(author || REPORTER())}</b>${date ? ` · <time>${esc(fdate(date))}</time>` : ''}${extra ? ' · ' + esc(extra) : ''}</div>`;
  function md(src) {
    const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
    let out = '', list = false, tbl = null;
    const flushT = () => { if (!tbl) return; out += '<div class=odds><table class=tbl>' + tbl.map((r, i) => '<tr>' + r.map((c, j) => i === 0 ? `<th${j ? '' : ' class=l'}>${inline(c)}</th>` : `<td${j ? '' : ' class=l'}>${inline(c)}</td>`).join('') + '</tr>').join('') + '</table></div>'; tbl = null; };
    src.split(/\n/).forEach(l => {
      if (/^\s*\|/.test(l)) { if (/^\s*\|[\s|:-]+\|\s*$/.test(l)) return; (tbl = tbl || []).push(l.trim().replace(/^\||\|$/g, '').split('|').map(x => x.trim())); return; }
      flushT();
      if (/^\s*[-*] /.test(l)) { if (!list) { out += '<ul>'; list = true; } out += '<li>' + inline(l.replace(/^\s*[-*] /, '')) + '</li>'; return; }
      if (list) { out += '</ul>'; list = false; }
      const im = l.match(/^!\[(.*?)\]\((.+?)(?:\s+"(.+?)")?\)\s*$/);
      if (im && /\.mp4(\?|$)/i.test(im[2])) out += `<figure class=artvid><video controls playsinline preload=none src="${esc(im[2])}"${im[3] ? ` poster="${esc(im[3])}"` : ''}></video>${im[1] ? `<figcaption>${inline(im[1])}</figcaption>` : ''}</figure>`;
      else if (im) out += `<a href="${esc(im[2])}" target=_blank><img class=artimg src="${esc(im[2])}" alt="${esc(im[1])}" loading=lazy></a>`;
      else if (/^# /.test(l)) out += '<h1>' + inline(l.slice(2)) + '</h1>';
      else if (/^## /.test(l)) out += '<h2>' + inline(l.slice(3)) + '</h2>';
      else if (l.trim()) out += '<p>' + inline(l) + '</p>';
    });
    flushT();
    return out + (list ? '</ul>' : '');
  }
  const head = (eyebrow, title, sub) => `<div class=eyebrow>${eyebrow}</div><h1 class=pg>${title}</h1><div class=sub>${sub || ''}</div>`;
  // Conferences (Season 4+): config conferences = { AFC: [...], NFC: [...] }; playoff spots are split evenly between them
  const CONFS = () => C.conferences && !ARCH ? Object.keys(C.conferences) : null;
  const confOf = t => { const cs = CONFS(); return cs ? cs.find(c => C.conferences[c].includes(t)) || '' : ''; };
  const confSpots = () => CONFS() ? Math.round(C.playoffSpots / CONFS().length) : C.playoffSpots;
  const confRank = (T, t) => { const c = confOf(t); return c ? standingsOrder(T).filter(u => confOf(u) === c).indexOf(t) + 1 : T[t].srank; };
  const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

  /* ---------- pages ---------- */
  function ticker() {
    const w = latestWeek();
    if (PO && w >= C.regularSeasonWeeks && PO.rounds.length) {
      const R = PO.rounds.map(r => ({ name: r.name, games: r.games.map(poGame).filter(g => g.a && g.b) }));
      let i = R.findIndex(r => r.games.some(g => !g.final)); if (i < 0) { i = R.length - 1; while (i > 0 && !R[i].games.length) i--; }
      const r = R[i];
      if (r && r.games.length) {
        const ab = /quarter/i.test(r.name) ? 'QF' : /semi/i.test(r.name) ? 'SF' : /champ|final$/i.test(r.name) && !/conf/i.test(r.name) ? 'Title Game' : r.name;
        const sd = t => { const n = seedOf(t); return n ? `<small class=ts>${n}</small>` : ''; };
        document.getElementById('ticker').innerHTML = r.games.map(g => {
          const aw = g.final && g.winner === g.a, bw = g.final && g.winner === g.b;
          return `<a class=tk href="#/playoffs"><div class=h>${esc(ab)} · ${g.final ? 'Final' : 'Upcoming'}${g.final && /sim/i.test(g.type) ? ' · Sim' : ''}</div>
          <div class="r ${g.final ? (aw ? 'w' : 'l') : 'w'}"><span>${sd(g.a)}${esc(g.a)}</span><span>${g.final ? g.sa : ''}</span></div><div class="r ${g.final ? (bw ? 'w' : 'l') : 'w'}"><span>${sd(g.b)}${esc(g.b)}</span><span>${g.final ? g.sb : ''}</span></div></a>`;
        }).join('');
        return;
      }
    }
    const gs = G.filter(g => g.wk === w && g.final);
    document.getElementById('ticker').innerHTML = gs.map(g => {
      const aw = g.win === g.a;
      return `<a class=tk href="${ARCH ? '#/schedule/' + w : glink(g)}"><div class=h>WK ${w} · Final${/sim/i.test(g.type) ? ' · Sim' : /forfeit/i.test(g.type) ? ' · FF' : ''}</div>
      <div class="r ${aw ? 'w' : 'l'}"><span>${esc(g.a)}</span><span>${g.sa}</span></div><div class="r ${aw ? 'l' : 'w'}"><span>${esc(g.b)}</span><span>${g.sb}</span></div></a>`;
    }).join('');
  }
  function standingsTable(T, compact) {
    const S = playoffStatus(T), o = standingsOrder(T);
    if (o.length && T[o[0]].noStats) {
      return `<div class="card gl tblwrap"><table class=tbl><thead><tr><th>#</th><th class=l>Team</th><th>W-L</th><th>Pct</th><th class=l>Finish</th></tr></thead><tbody>` +
        o.map((t, i) => { const d = T[t], fin = (STAND.find(x => x.team === t) || {}).finish || '';
          return `<tr class="${fin ? 'in' : ''}"><td class=rk>${i + 1}</td><td class=l>${teamLine(t)}</td><td class=big>${d.w}-${d.l}</td><td>${d.wp.toFixed(3).replace(/^0/, '')}</td><td class=l>${fin ? `<span class="pill ${/champion/i.test(fin) ? 'p-cl' : 'p-el'}">${esc(fin)}</span>` : ''}</td></tr>`; }).join('') + '</tbody></table></div>';
    }
    if (CONFS() && !compact) return CONFS().map(c => `<h2 class="sec confh">${esc(c)}</h2>` + confTable(T, o.filter(t => confOf(t) === c), confSpots(), S, compact)).join('') + (ARCH && ARCH.gamesNote ? `<div class=note>${esc(ARCH.gamesNote)}</div>` : '');
    return confTable(T, o, C.playoffSpots, S, compact) + (ARCH && ARCH.gamesNote ? `<div class=note>${esc(ARCH.gamesNote)}</div>` : '');
  }
  function confTable(T, o, spots, S, compact) {
    const cols = compact ? 6 : 16;
    let h = `<div class="card gl tblwrap"><table class=tbl><thead><tr><th>#</th><th class=l>Team</th><th>W-L</th>${compact ? '' : '<th>Pct</th><th>PF</th><th>PA</th>'}<th>Net</th><th>OW%</th>${compact ? '' : '<th>PPG</th><th>Opp PPG</th><th>Off</th><th>Def</th><th>SOS</th>'}<th>Strk</th>${compact ? '' : '<th class=l>Last 5</th><th class=l>Status</th>'}</tr></thead><tbody>`;
    let elig = 0;
    o.forEach((t, i) => {
      const d = T[t], ok = !C.ineligible.includes(t); if (ok) elig++;
      const fin = STAND && (STAND.find(x => x.team === t) || {}).finish;
      const st = fin ? `<span class="pill ${/champion/i.test(fin) ? 'p-cl' : 'p-el'}">${esc(fin)}</span>` : seedOf(t) && !preOrder() ? `<span class="pill p-cl">No. ${seedOf(t)} seed</span>` : S[t] === 'CLINCHED' ? '<span class="pill p-cl">Clinched</span>' : S[t] === 'ELIMINATED' ? '<span class="pill p-el">Eliminated</span>' : S[t] === 'INELIGIBLE' ? '<span class="pill p-el">Ineligible</span>' : '';
      h += `<tr class="${ok && elig <= spots ? 'in' : ''}"><td class=rk>${i + 1}</td><td class=l>${teamLine(t)}</td><td class=big>${d.w}-${d.l}</td>${compact ? '' : `<td>${d.wp.toFixed(3).replace(/^0/, '')}</td><td>${d.pf}</td><td>${d.pa}</td>`}<td class="${d.net > 0 ? 'pos' : d.net < 0 ? 'neg' : ''}">${sign(d.net)}</td><td>${owOf(T, t).toFixed(1)}</td>${compact ? '' : `<td>${f1(d.ppg)}</td><td>${f1(d.papg)}</td><td>${d.ppgRk}</td><td>${d.papgRk}</td><td>${d.sosRk}</td>`}<td>${d.streak}</td>${compact ? '' : `<td class=l><div class=form style="margin:0">${d.res.slice(-5).map(r => `<span class=${r.r} title="Wk ${r.wk} vs ${esc(r.opp)} ${r.pf}-${r.pa}">${r.r}</span>`).join('')}</div></td><td class=l>${st}</td>`}</tr>`;
      if (ok && elig === spots && i < o.length - 1) h += `<tr class=cutlbl><td colspan=${cols}>▲ Playoff line</td></tr>`;
    });
    return h + '</tbody></table></div>';
  }
  /* Home page hub: a small preview of each tab */
  function hub(T) {
    const pre = !G.some(g => g.final), o = standingsOrder(T);
    const card = (title, href, more, body) => `<div class="card gl hcard"><div class=hh><h3>${title}</h3><a href="${href}">${more} ›</a></div>${body}</div>`;
    const preMap = {}; if (pre && PRE && PRE.season === SEASON) (PRE.teams || []).forEach(r => preMap[r.team] = r);
    const hrow = (t, i) => `<a class=hrow href="${tlink(t)}"><span class=hrk>${i + 1}</span>${logo(t)}<span class=hn><b>${esc(t)}</b><small>${esc(USER[t] || '')}</small></span><span class=hv>${pre && preMap[t] ? f1(preMap[t].wins) + '<small> proj W</small>' : `${T[t].w}-${T[t].l}`}</span></a>`;
    const stand = CONFS() ? CONFS().map(c => `<div class=hconf>${esc(c)}</div>` + o.filter(t => confOf(t) === c).slice(0, 3).map(hrow).join('')).join('') : o.slice(0, 5).map((t, i) => `<a class=hrow href="${tlink(t)}"><span class=hrk>${i + 1}</span>${logo(t)}<span class=hn><b>${esc(t)}</b><small>${esc(USER[t] || '')}</small></span><span class=hv>${pre && preMap[t] ? f1(preMap[t].wins) + '<small> proj W</small>' : `${T[t].w}-${T[t].l}`}</span></a>`).join('');
    const wk = ARCH ? latestWeek() : (nextWeek() || latestWeek()), gs = G.filter(g => g.wk === wk);
    const sched = gs.length ? gs.slice(0, 4).map(g => `<a class="hrow hg" href="${g.final && !ARCH ? glink(g) : '#/schedule/' + wk}">${logo(g.a)}<span class=hn><b>${esc(g.a)}</b></span><span class=hs>${g.final ? `${g.sa}-${g.sb}` : 'at'}</span><span class="hn r"><b>${esc(g.b)}</b></span>${logo(g.b)}</a>`).join('') + (gs.length > 4 ? `<div class=hmore>+${gs.length - 4} more games in Week ${wk}</div>` : '')
      : `<div class=hmore>No games posted yet.</div>`;
    const news = ARTICLES.slice(1, 4).map(a => `<a class="hrow hnews" href="#/news/${akey(a)}"><span class=hn><small>${aeyebrow(a)}${a.date ? ' · ' + esc(fdate(a.date, true)) : ''} · By ${esc(a.author || REPORTER())}</small><b>${esc(a.title)}</b></span></a>`).join('') || '<div class=hmore>More stories coming soon.</div>';
    const teams = `<div class=hlogos>${o.map(t => `<a href="${tlink(t)}" title="${esc(t)}">${logo(t)}</a>`).join('')}</div>`;
    return potwLatest() + `<h2 class=sec>Around the League</h2><div class=hub>${card('Standings', '#/standings', 'Full table', stand)}${card(`Schedule · Week ${wk}`, `#/schedule/${wk}`, 'All games', sched)}${card('News', '#/news', 'All news', news)}${card('Coaches', '#/coaches', 'Leaderboard', '<div id=hubcoaches><div class=hmore>Loading…</div></div>')}${card('Teams', '#/teams', 'All teams', teams)}</div>`;
  }
  function fillHubCoaches() {
    careers().then(({ list }) => setTimeout(() => { const el = document.getElementById('hubcoaches'); if (!el) return;
      el.innerHTML = list.slice(0, 5).map(c => `<a class=hrow href="#/coach/${encodeURIComponent(c.c)}"><span class=hrk>${c.rank}</span>${ovrBadge(c.rating)}<span class=hn><b>${esc(c.c)}</b><small>${esc(c.rating.tier)} · ${c.w + c.pw}-${c.l + c.pl}</small></span>${c.titles ? `<span class="hv gold-t">${'★'.repeat(c.titles)}</span>` : ''}</a>`).join(''); }, 0)).catch(() => {});
  }
  function home() {
    const w = latestWeek(), T = table(w), Tb = table(w - 1), nw = nextWeek(), art = ARTICLES[0];
    let h = '';
    const top = standingsOrder(T)[0];
    const best = (k, desc) => TEAMS.filter(t => T[t].gpPts).sort((a, b) => desc ? T[b][k] - T[a][k] : T[a][k] - T[b][k])[0];
    const off = best('ppg', true), def = best('papg', false);
    const hot = TEAMS.filter(t => T[t].streak[0] === 'W').sort((a, b) => parseInt(T[b].streak.slice(1)) - parseInt(T[a].streak.slice(1)))[0];
    const ld = (k, t, v, s) => `<a class=ldt href="${tlink(t)}"><div class=k>${k}</div><div class=row>${logo(t)}<div class=nm>${esc(t)}</div><div class=v>${v}</div></div><div class=s>${s}</div></a>`;
    if (art) {
      h += `<a class=feature href="#/news/${akey(art)}">${art.image ? `<div class=fimg style="background-image:url('${esc(art.image)}')"></div>` : `<div class="fimg noimg"></div>`}
        <div class=fbody><div class=eyebrow>${aeyebrow(art)} · ${esc(art.label || 'Weekly Recap')}</div><h1 class=ftitle>${esc(art.title)}</h1><div class=fby>By ${esc(art.author || REPORTER())}${art.date ? ' · ' + esc(fdate(art.date)) : ''}</div><p class=fblurb>${esc(art.blurb)}</p><span class=fbtn>Read the story ›</span></div></a>`;
      const grp = art.group ? ARTICLES.filter(a => a.group === art.group && a !== art) : [];
      if (grp.length) h += `<div class=prevs>${grp.map(a => `<a class=prev href="#/news/${akey(a)}"><div class=pimg style="background-image:url('${esc(a.image || '')}')"></div><div class=pb><div class=eyebrow>${aeyebrow(a)}</div><div class=pm>${(a.teams || []).map(t => logo(t)).join('<span class=pv>vs</span>')}</div><div class=pt>${esc(a.title)}</div>${a.odds ? `<div class=po>${esc(a.odds)}</div>` : ''}</div></a>`).join('')}</div>`;
    }
    if (!G.some(x => x.final)) {
      // Preseason: no final scores yet (draft / schedule week)
      const wk1 = G.filter(x => x.wk === 1);
      h += wk1.length ? hub(T)
        : `<div class="card gl preseason"><div class=eyebrow>${esc(C.season)} · ${esc(C.game || '')}</div><h2 class=sec style="margin-top:6px">Kickoff is coming</h2><p>The schedule goes up here as soon as the draft wraps. ${C.regularSeasonWeeks} regular-season weeks, then the top ${C.playoffSpots} make the playoffs.</p></div>`;
      if (!wk1.length && ARTICLES.length > 1) h += `<h2 class=sec>More News <a href="#/news">All news ›</a></h2><div class="card gl">${ARTICLES.slice(1, 4).map(x => newsItem(x, true)).join('')}</div>`;
      return h;
    }
    h += `<div class=leaders4>${ld('Best Record', top, `${T[top].w}-${T[top].l}`, 'No. 1 in the standings')}${ld('Top Offense', off, f1(T[off].ppg), 'points per game')}${ld('Top Defense', def, f1(T[def].papg), 'allowed per game')}${hot ? ld('Hottest Streak', hot, T[hot].streak, 'straight wins') : ''}</div>`;
    h += playoffStrip();
    h += hub(T);
    return h;
  }
  async function scores(w) {
    if (!ARCH) await careers().catch(() => null);
    if (ARCH && !G.length) return head(esc(C.season), 'Schedule', 'Game-by-game results weren\'t kept for this season. See the final standings and the playoff bracket.') ;
    w = w || (ARCH ? latestWeek() : nextWeek() || latestWeek());
    const gs = G.filter(g => g.wk === w), Tb = ARCH && ARCH.partial ? null : table(w - 1);
    return head('Schedule & Scores', `Week ${w}`, w > C.regularSeasonWeeks ? 'Postseason' : `Regular season · ${gs.filter(g => g.final).length} of ${gs.length || C.gamesPerWeek || 9} games final${gs.some(g => g.unplayed) ? ` · ${gs.filter(g => g.unplayed).length} not played` : ''}`) + weekPicker('schedule', w) +
      (gs.length ? `<div class=games>${gs.map(g => gameCard(g, Tb)).join('')}</div>` : `<div class="card loading">${ARCH ? `No scores were kept for week ${w}.` : `Matchups for week ${w} haven't been posted yet.`}</div>`) + (ARCH && ARCH.gamesNote ? `<div class=note>${esc(ARCH.gamesNote)}</div>` : '') + (!ARCH && CAREERS && gs.length ? LINES_HELP : '');
  }
  function preseasonTable() {
    if (ARCH || G.some(g => g.final) || !PRE || PRE.season !== SEASON || !PRE.teams) return '';
    return `<h2 class=sec>${esc(PRE.title || 'Preseason Rankings')}</h2><div class="card gl tblwrap"><table class="tbl pre"><thead><tr><th>#</th><th class=l>Team</th><th>Proj. Wins</th><th>Playoffs</th><th>Title</th><th class=l>The Take</th></tr></thead><tbody>` +
      PRE.teams.map(r => `<tr class="${r.rank <= C.playoffSpots && !CONFS() ? 'in' : ''}"><td class=rk>${r.rank}</td><td class=l>${teamLine(r.team)}</td><td class=big>${f1(r.wins)}</td><td>${r.playoffs < 1 ? '<1' : r.playoffs > 99 ? '>99' : Math.round(r.playoffs)}%</td><td>${r.title < 1 ? '<1' : Math.round(r.title)}%</td><td class="l take">${esc(r.note || '')}</td></tr>` + (r.rank === C.playoffSpots && !CONFS() ? `<tr class=cutlbl><td colspan=6>▲ Projected playoff line</td></tr>` : '')).join('') +
      `</tbody></table></div>${PRE.note ? `<div class=note>${esc(PRE.note)}</div>` : ''}<h2 class=sec>Standings</h2>`;
  }
  function standings() {
    const w = latestWeek(), T = table(w);
    return head(esc(C.season), 'Standings', ARCH ? `Final regular season · ${esc(C.game || '')}` : (G.some(g => g.final) ? `Through week <b>${w}</b>` : 'Preseason') + (CONFS() ? ` · Top <b>${confSpots()}</b> in each conference make the playoffs` : ` · Top <b>${C.playoffSpots}</b> make the playoffs`)) + preseasonTable() + standingsTable(T) +
      `<div class=note>${CONFS() ? `${CONFS().map(esc).join(' and ')} each send ${confSpots()} teams to the playoffs. Seeds 1 and 2 in each conference get a bye, and the conference champions meet in the title game. ` : ''}Ties are broken by opponent win % (OW%, the average record of the teams you've played), then net points, the same as the league sheet. Forfeits count as a win or loss in the record but are left out of per-game averages and offense/defense ranks. Unplayed games count for nothing: no win, loss or tie, no stats, and no effect on OW% or ratings.${ARCH ? '' : ' This season scores them 1-0, so they add 1 to net points.'}</div>`;
  }

  const akey = a => String(a.id || a.week);
  const aeyebrow = a => a.round ? esc(a.round) : 'Week ' + a.week;
  const newsItem = (a, sm) => `<a class="newsitem${sm ? ' sm' : ''}${a.image && !sm ? ' img' : ''}" href="#/news/${akey(a)}">${a.image && !sm ? `<div class=thumb style="background-image:url('${esc(a.image)}')"></div>` : `<div class=wk><small>Week</small>${a.week}</div>`}<div><div class=k>${aeyebrow(a)} · ${esc(a.label || 'Weekly Recap')}${a.date ? ' · ' + esc(fdate(a.date, true)) : ''}</div><div class=t>${esc(a.title)}</div><div class=by>By ${esc(a.author || REPORTER())}</div><div class=x>${esc(a.blurb)}</div><span class=more>${/recap/i.test(a.round || a.label || '') || !a.round ? 'Read the recap' : 'Read the preview'} ›</span></div></a>`;
  /* ---------- live draft (S4 Draft tab) ---------- */
  let DRAFT = null, DRAFT_SIG = '';
  const ALL_TEAMS = ['49ers','Bears','Bengals','Bills','Broncos','Browns','Buccaneers','Cardinals','Chargers','Chiefs','Colts','Commanders','Cowboys','Dolphins','Eagles','Falcons','Giants','Jaguars','Jets','Lions','Packers','Panthers','Patriots','Raiders','Rams','Ravens','Saints','Seahawks','Steelers','Texans','Titans','Vikings'];
  async function loadDraft() {
    const cur = SEASONS.find(s => s.id === CURRENT) || {};
    const id = sheetIdOf(cur.draftSheet || cur.sheet);
    const norm = rows => rows.map(r => r.map(x => String(x ?? '').trim())).filter(r => r[1] && !/^user name$/i.test(r[1]))
      .map((r, i) => ({ pick: parseInt(r[0], 10) || i + 1, user: r[1], t3: r[2], rec: r[3], fin: r[4], t4: r[5] }));
    try {
      if (!id) throw 0;
      const t = await fetch(`https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&headers=0&range=A4:F100&sheet=${encodeURIComponent('S4 Draft')}`, { cache: 'no-store' }).then(r => { if (!r.ok) throw 0; return r.text(); });
      if (/<html/i.test(t.slice(0, 200))) throw 0;
      const d = norm(parseCSV(t)); if (!d.length) throw 0;
      DRAFT = d;
    } catch (e) {
      if (!DRAFT) { try { DRAFT = norm((await fetch('data/draft.json', { cache: 'no-store' }).then(r => r.json())).rows); } catch (e2) { DRAFT = []; } }
    }
    const sig = JSON.stringify(DRAFT); const changed = sig !== DRAFT_SIG; DRAFT_SIG = sig; return changed;
  }
  function draftBoard() {
    if (!DRAFT) return '<div class=loading>Loading the draft board…</div>';
    if (!DRAFT.length) return '<div class=loading>The draft board isn\'t available right now.</div>';
    const clock = DRAFT.find(r => !r.t4);
    const taken = new Set(DRAFT.map(r => r.t4).filter(Boolean));
    const team = t => t ? `<span class=dteam>${logo(t)}<b>${esc(t)}</b></span>` : '';
    const rows = DRAFT.map(r => `<tr class="${r === clock ? 'clock' : ''}${r.t4 ? ' done' : ''}"><td class=pk>${r.pick}</td><td class=l>${r.t3 ? clink(r.user) : esc(r.user)}</td>`
      + `<td class=l>${r.t3 ? team(r.t3) + `<small>${esc(r.rec)}</small>` : '<small>New to the league</small>'}</td>`
      + `<td class=l>${r.t4 ? team(r.t4) : r === clock ? '<span class=otc>On the clock</span>' : '<small>—</small>'}</td></tr>`).join('');
    const left = ALL_TEAMS.filter(t => !taken.has(t)).length;
    return `<div class=dstat><span><b>${DRAFT.filter(r => r.t4).length}</b> of ${DRAFT.length} picks made</span><span><b>${left}</b> teams on the board</span>${clock ? `<span>On the clock: <b>${esc(clock.user)}</b></span>` : '<span><b>Draft complete</b></span>'}</div>`
      + `<table class="tbl draft"><thead><tr><th>Pick</th><th class=l>Coach</th><th class=l>Season 3 team</th><th class=l>Season 4 selection</th></tr></thead><tbody>${rows}</tbody></table>`
      + `<div class=dlabel>The board</div><div class=dboard>${ALL_TEAMS.map(t => `<div class="dt${taken.has(t) ? ' gone' : ''}" title="${esc(t)}">${logo(t)}<span>${esc(t)}</span></div>`).join('')}</div>`;
  }
  const fillDraft = () => { const el = document.getElementById('draftlive'); if (el) el.innerHTML = draftBoard(); };
  function news(wk) {
    if (wk) {
      const a = ARTICLES.find(x => akey(x) === String(wk)); if (!a) return head('News', 'Not found') ;
      return `${a.image ? `<div class=artcover style="background-image:url('${esc(a.image)}')"></div>` : ''}<div class="card gl article">${a.text.split('{{draft}}').map(md).join('<div id=draftlive class=draftlive>' + draftBoard() + '</div>').replace('</h1>', '</h1>' + byline(a.author, a.date))}</div><p class=note><a href="#/news">‹ All news</a></p>`;
    }
    return head('The Wire', 'League News', 'Weekly recaps from around the league') + '<div class="card gl">' + (ARTICLES.map(a => newsItem(a)).join('') || '<div class=loading>No articles yet.</div>') + '</div>';
  }
  function teams() {
    const T = table(latestWeek());
    const card = (t, i) => `<a class=teamcard href="${tlink(t)}">${logo(t, true)}<div class=tm><div><div class=n>${esc(t)}</div><div class=u>${esc(USER[t] || '')}</div><div class=rec style="margin:4px 0 0">${recAt(T, t)}</div></div></div><span class=seed>${i + 1}</span></a>`;
    if (CONFS()) return head(esc(C.season), 'Teams', `${TEAMS.length} teams · ${CONFS().length} conferences · sorted by ${preOrder() ? "preseason ranking" : "standings"}`) + CONFS().map(c => `<h2 class="sec confh">${esc(c)}</h2><div class=teams>${standingsOrder(T).filter(t => confOf(t) === c).map(card).join('')}</div>`).join('');
    return head(esc(C.season), 'Teams', `${TEAMS.length} teams · sorted by ${preOrder() ? "preseason ranking" : "standings"}`) + '<div class=teams>' + standingsOrder(T).map((t, i) => `<a class=teamcard href="${tlink(t)}">${logo(t, true)}<div class=tm><div><div class=n>${esc(t)}</div><div class=u>${esc(USER[t] || '')}</div><div class=rec style="margin:4px 0 0">${recAt(T, t)}</div></div></div><span class=seed>${i + 1}</span></a>`).join('') + '</div>';
  }
  async function team(t) {
    if (!ARCH) await careers().catch(() => null);
    if (!TEAMS.includes(t)) return head('Teams', 'Team not found');
    const w = latestWeek(), T = table(w), d = T[t], S = playoffStatus(T);
    const fin0 = STAND && (STAND.find(x => x.team === t) || {}).finish;
    let h = `<div class=thero>${logo(t, true)}<div><div class=eyebrow>${esc(C.season)}${confOf(t) ? ' · ' + esc(confOf(t)) : ''}</div><div class=n>${esc(t)}</div><div class=u>Coach <b>${clink(USER[t] || '')}</b>${!ARCH && CAREERS ? ' ' + crBadge(coachRating(USER[t])) : ''} · ${confOf(t) ? `${ordinal(confRank(T, t))} in the ${esc(confOf(t))}` : `${ordinal(d.srank)} in the standings`}${ARCH ? (fin0 ? ' · ' + esc(fin0.toLowerCase()) : ' · missed the playoffs') : S[t] ? ' · ' + S[t].toLowerCase() : ''}</div></div><div class=big>${d.w}-${d.l}</div></div>`;
    const fin = STAND && (STAND.find(x => x.team === t) || {}).finish;
    const st = d.noStats ? [['Record', `${d.w}-${d.l}`], ['Standing', ordinal(d.srank)], ['Finish', fin || 'Missed playoffs']] : [['Record', `${d.w}-${d.l}`], ['Standing', confOf(t) ? `${ordinal(confRank(T, t))} ${esc(confOf(t))}` : ordinal(d.srank)], ['Net Points', sign(d.net)], ['Points / Game', f1(d.ppg)], ['Allowed / Game', f1(d.papg)], ['Offense', '#' + d.ppgRk], ['Defense', '#' + d.papgRk], ['Streak', d.streak || '—']];
    const sm = SUM && (SUM.season || CURRENT) === SEASON && SUM.teams && SUM.teams[t];
    if (sm) h += `<div class="tsum card gl"><div class=tsh><div class=eyebrow>Team Report</div>${SUM.updated ? `<span>${esc(SUM.updated)}</span>` : ''}</div>${byline(sm.author, sm.date)}<div class=tsg>
      <div><h3>So Far</h3><p>${esc(sm.sofar)}</p></div><div><h3>The Road Ahead</h3><p>${esc(sm.ahead)}</p></div><div class=ceil><h3>Ceiling</h3><p>${esc(sm.ceiling)}</p></div></div></div>`;
    h += '<div class=statrow>' + st.map(([k, v]) => `<div class=stat><div class=v>${v}</div><div class=k>${k}</div></div>`).join('') + '</div>';
    if (PO) {
      const pg = PO.rounds.flatMap(r => r.games.map(poGame).filter(g => g.final && (g.a === t || g.b === t)).map(g => ({ r: r.name, g })));
      if (pg.length) h += `<h2 class=sec>Playoff Results</h2><div class="card gl tblwrap"><table class=tbl><thead><tr><th class=l>Round</th><th class=l>Opponent</th><th class=l>Result</th></tr></thead><tbody>${pg.map(({ r, g }) => { const home = g.a === t, opp = home ? g.b : g.a, my = home ? g.sa : g.sb, th = home ? g.sb : g.sa;
        return `<tr><td class=l>${esc(r)}</td><td class=l>${teamLine(opp)}</td><td class="l big"><span class=${g.winner === t ? 'pos' : 'neg'}>${g.winner === t ? 'W' : 'L'}</span> ${my}-${th}</td></tr>`; }).join('')}</tbody></table></div>`;
    }
    if (!G.some(g => g.a === t || g.b === t)) return h + (ARCH ? `<div class=note>Game-by-game regular season results weren't kept for ${esc(C.season)}.</div>` : '');
    const LN = !ARCH && CAREERS;
    h += `<h2 class=sec>Schedule & Results</h2><div class="card gl tblwrap"><table class="tbl${LN ? ' tsched' : ''}"><thead><tr><th>Wk</th><th class=l>Opponent</th><th>Opp Record</th>${LN ? '<th title="Opposing coach rating going into the game">Opp OVR</th><th title="Point spread for this team">Spread</th><th>O/U</th>' : ''}<th class=l>Result</th><th class=l>Type</th></tr></thead><tbody>`;
    G.filter(g => g.a === t || g.b === t).sort((x, y) => x.wk - y.wk).forEach(g => {
      const home = g.a === t, opp = home ? g.b : g.a, my = home ? g.sa : g.sb, th = home ? g.sb : g.sa;
      const L = LN ? gameLine(g) : null;
      const lc = !L ? '' : (() => { const r = L.rate(opp), sp = !L.fav ? 'PK' : (L.fav === t ? '−' : '+') + L.spread, ats = !L.done ? '' : L.push ? 'Push' : L.cover === t ? 'Covered' : 'Missed';
        return `<td>${crBadge(r)}</td><td class=big>${sp}${ats ? `<small class="ats ${ats === 'Covered' ? 'pos' : ats === 'Missed' ? 'neg' : ''}">${ats}</small>` : ''}</td><td class=big>${L.total}${L.done ? `<small class=ats>${L.ou}</small>` : ''}</td>`; })();
      const res = g.final ? `<span class=${g.win === t ? 'pos' : 'neg'}>${g.win === t ? 'W' : 'L'}</span> ${/forfeit/i.test(g.type) && my === th ? '' : my + '-' + th}` : g.unplayed ? '<span class=eq>Not played</span>' : '<span class=eq>Upcoming</span>';
      h += `<tr><td>${g.wk}</td><td class=l>${teamLine(opp)}</td><td>${recAt(T, opp)}</td>${LN ? lc || '<td></td><td></td><td></td>' : ''}<td class="l big">${g.final && !ARCH && !/forfeit/i.test(g.type) ? `<a href="${glink(g)}" class=reslink>${res}</a>` : res}</td><td class=l>${g.final ? typePill(g) || '<span class=eq>Played</span>' : typePill(g)}</td></tr>`;
    });
    return h + '</tbody></table></div>' + (ARCH && ARCH.gamesNote ? `<div class=note>${esc(ARCH.gamesNote)}</div>` : '') + (LN ? LINES_HELP : '');
  }

  /* ---------- playoffs ---------- */
  const poGame = r => { const [a, ua, sa, b, ub, sb, type, matchup, winner] = r; const A = String(a || '').trim(), B = String(b || '').trim(), x = num(sa), y = num(sb);
    const final = x !== null && y !== null && !(x === 0 && y === 0 && !/forfeit/i.test(type || ''));
    return { a: A, b: B, ua, ub, sa: x, sb: y, type: String(type || '').trim() || 'Played', matchup: String(matchup || '').trim(), final, winner: String(winner || '').trim() || (final ? (x > y ? A : B) : '') }; };
  // Preseason: seeds come from the preseason rankings (the sheet's bracket is still sorted 0-0 alphabetically)
  const projSeeds = () => { const o = preOrder(); return o && !CONFS() ? o.filter(t => !C.ineligible.includes(t)).slice(0, C.playoffSpots) : null; };
  const seedOf = t => { const ps = projSeeds(); if (ps) return ps.indexOf(t) + 1; if (!(PO && (ARCH || G.some(g => g.final)))) return 0; const i = PO.seeds.indexOf(t); return i < 0 ? 0 : CONFS() ? i % confSpots() + 1 : i + 1; };
  function bracketGame(g) {
    const row = (t, s) => { const sd = seedOf(t), win = g.final && g.winner === t, lose = g.final && g.winner && g.winner !== t;
      return `<a class="brow ${win ? 'w' : ''} ${lose ? 'l' : ''}" href="${t ? tlink(t) : '#/playoffs'}"><span class=sd>${sd || ''}</span>${t ? logo(t) : '<span class="logo ph"></span>'}<span class=bn><b>${esc(t || 'TBD')}</b><small>${esc(USER[t] || '')}</small></span><span class=bs>${g.final ? s : ''}</span></a>`; };
    return `<div class=bgame><div class=bm>${[esc(g.matchup || ''), g.final ? 'Final' : ''].filter(Boolean).join(' · ')} ${g.final ? typePill(g) : ''}</div>${row(g.a, g.sa)}${row(g.b, g.sb)}</div>`;
  }
  function playoffs() {
    const ps = projSeeds();
    if (ps && (ps.length === 8 || ps.length === 12)) {
      const tb = (n, m) => Array.from({ length: n }, (_, i) => ({ a: '', b: '', matchup: m[i] || '', final: false }));
      const pair = ([x, y]) => ({ a: ps[x], b: ps[y], matchup: `#${x + 1} vs #${y + 1}`, final: false });
      const cols = ps.length === 12
        ? [{ name: 'Wild Card', games: [[4, 11], [7, 8], [5, 10], [6, 9]].map(pair) },
           { name: 'Divisional', games: [0, 3, 1, 2].map(x => ({ a: ps[x], b: '', matchup: `#${x + 1} seed · bye`, final: false })) },
           { name: 'Semifinals', games: tb(2, ['Reseeded', 'Reseeded']) }, { name: 'Championship', games: tb(1, ['Title game']) }]
        : [{ name: 'Quarterfinals', games: [[0, 7], [3, 4], [1, 6], [2, 5]].map(pair) }, { name: 'Semifinals', games: tb(2, PO && !PO.reseed ? ['1/8 vs 4/5', '2/7 vs 3/6'] : ['Reseeded', 'Reseeded']) }, { name: 'Championship', games: tb(1, ['Title game']) }];
      return head(esc(C.season), 'Playoffs', `Projected field from the preseason rankings · ${C.playoffSpots} teams make it${ps.length === 12 ? ' · top 4 get a bye · reseeded every round' : ''}`) +
        `<div class=bracket style="grid-template-columns:repeat(${cols.length},1fr) .8fr">${cols.map((c, i) => `<div class="bcol${i < cols.length - 1 ? ' hasnext' : ''}"><div class=bh>${esc(c.name)}</div><div class=bgames>${c.games.map(bracketGame).join('')}</div></div>`).join('')}
        <div class="bcol champ"><div class=bh>Champion</div><div class=bgames><div class=trophy><img src="assets/crest.svg" alt=""><div class=cn>TBD</div><div class=cu>${esc(C.season)} champion</div></div></div></div></div>
        <div class=note>This is a projection, not the real bracket. Seeds update from the standings once games are played.${ps.length === 12 ? ' After the Wild Card round, the No. 1 seed plays the lowest seed left, No. 2 the next lowest, and so on.' : ''}</div>`;
    }
    if (!PO) return head(esc(C.season), 'Playoffs', 'The playoff field will appear here once seeds are set.');
    const R = PO.rounds.map(r => ({ name: r.name, note: r.note, games: r.games.map(poGame) }));
    const tbd = (n, m) => Array.from({ length: n }, (_, i) => ({ a: '', b: '', matchup: m[i] || '', final: false }));
    let cols;
    if (ARCH) cols = R;
    else if (R.length === 4 && CONFS()) { const [x, y] = CONFS(); cols = [
      { name: 'Wild Card', games: R[0].games.length ? R[0].games : tbd(4, [`${x} #3 vs #6`, `${x} #4 vs #5`, `${y} #3 vs #6`, `${y} #4 vs #5`]) },
      { name: 'Divisional', games: R[1].games.length ? R[1].games : tbd(4, [`${x} #1 seed`, `${x} #2 seed`, `${y} #1 seed`, `${y} #2 seed`]) },
      { name: 'Conference Title', games: R[2].games.length ? R[2].games : tbd(2, [`${x} title game`, `${y} title game`]) },
      { name: 'Championship', games: R[3].games.length ? R[3].games : tbd(1, [`${x} vs ${y}`]) }
    ]; }
    else if (R.length === 4) cols = [
      { name: 'Wild Card', games: R[0].games.length ? R[0].games : tbd(4, ['#5 vs #12', '#6 vs #11', '#7 vs #10', '#8 vs #9']) },
      { name: 'Divisional', games: R[1].games.length ? R[1].games : tbd(4, ['#1 seed', '#2 seed', '#3 seed', '#4 seed']) },
      { name: 'Semifinals', games: R[2].games.length ? R[2].games : tbd(2, PO.reseed ? ['Reseeded', 'Reseeded'] : ['', '']) },
      { name: 'Championship', games: R[3].games.length ? R[3].games : tbd(1, ['Title game']) }
    ];
    else cols = [
      { name: 'Quarterfinals', games: R[0].games.length ? R[0].games : tbd(4, ['#1 vs #8', '#4 vs #5', '#2 vs #7', '#3 vs #6']) },
      { name: 'Semifinals', games: R[1].games.length ? R[1].games : tbd(2, PO.reseed ? ['Reseeded', 'Reseeded'] : ['1/8 vs 4/5', '2/7 vs 3/6']) },
      { name: 'Championship', games: R[2].games.length ? R[2].games : tbd(1, ['Title game']) }
    ];
    const champ = PO.champion;
    const sub = ARCH ? (ARCH.playoffs.note || '') : CONFS() ? `${PO.seeds.filter(Boolean).length} teams · ${confSpots()} per conference · top 2 in each get a bye${PO.reseed ? ' · reseeded every round' : ''} · ${CONFS().join(' vs ')} for the title` : `${PO.seeds.filter(Boolean).length} teams · single elimination${PO.reseed ? (PO.rounds.length === 4 ? ' · top 4 get a bye · reseeded every round' : ' · reseeded after the quarterfinals') : ''}`;
    let h = head(esc(C.season), 'Playoffs', esc(sub));
    h += `<div class=bracket style="grid-template-columns:repeat(${cols.length},1fr) .8fr">${cols.map((c, i) => `<div class="bcol${i < cols.length - 1 ? ' hasnext' : ''}"><div class=bh>${esc(c.name)}</div><div class=bgames>${c.games.map(bracketGame).join('')}${c.note ? `<div class=bnote>${esc(c.note)}</div>` : ''}</div></div>`).join('')}
      <div class="bcol champ"><div class=bh>Champion</div><div class=bgames><div class="trophy ${champ ? 'won' : ''}">
        <img src="assets/crest.svg" alt="">${champ ? `${logo(champ, true)}<div class=cn>${esc(champ)}</div><div class=cu>${esc(USER[champ] || '')}</div>` : `<div class=cn>TBD</div><div class=cu>${esc(C.season)} champion</div>`}</div></div></div></div>`;
    if (C.ineligible.length) h += `<div class=note>Not eligible for the playoffs: ${C.ineligible.map(esc).join(', ')}.</div>`;
    return h;
  }
  function playoffStrip() {
    const rs = G.filter(g => g.wk <= C.regularSeasonWeeks);
    if (!PO || (!ARCH && !(rs.length && rs.every(g => g.final || g.unplayed)))) return '';
    const R = PO.rounds.map(r => r.games.map(poGame));
    let cur = R.length - 1; while (cur > 0 && !R[cur].length) cur--;
    if (!R[cur] || !R[cur].length) return '';
    return `<h2 class=sec>Playoffs · ${esc(PO.rounds[cur].name)} <a href="#/playoffs">Full bracket ›</a></h2>${PO.champion ? `<div class=champbar>${logo(PO.champion, true)}<div><div class=eyebrow>${esc(C.season)} Champion</div><div class=cn>${esc(PO.champion)}</div></div></div>` : ''}<div class="bracket mini">${R[cur].map(bracketGame).join('')}</div>`;
  }
  function archiveHome() {
    const w = latestWeek(), T = table(w), champ = PO && PO.champion, finalG = PO && PO.rounds.length ? PO.rounds[PO.rounds.length - 1].games.map(poGame)[0] : null;
    const runner = finalG ? (finalG.winner === finalG.a ? finalG.b : finalG.a) : '';
    let h = '';
    if (champ) h += `<section class=champhero><div class=chl><div class=eyebrow>${esc(C.season)} · ${esc(C.game || '')} · Champion</div>
      <div class=chn>${esc(champ)}</div><div class=chu>Coach <b>${esc(USER[champ] || '')}</b> · ${recAt(T, champ)} regular season</div>
      ${finalG && finalG.final ? `<div class=chf>Title game: <b>${esc(finalG.winner)} ${Math.max(finalG.sa, finalG.sb)}</b>, ${esc(runner)} ${Math.min(finalG.sa, finalG.sb)}</div>` : ''}
      ${ARCH.recap ? `<p class=chr>${esc(ARCH.recap)}</p>` : ''}<a class=fbtn href="#/playoffs">See the bracket ›</a></div>
      <div class=chlogo>${logo(champ, true)}<img src="assets/crest.svg" alt=""></div></section>`;
    h += `<div class=grid2><div><h2 class=sec>Final Standings <a href="#/standings">Full table ›</a></h2>${standingsTable(T, true)}</div><div>${playoffStrip()}</div></div>`;
    return h;
  }

  /* ---------- league history (all seasons) ---------- */
  const canon = u => { const a = L.aliases || {}; let x = String(u || '').trim(); return a[x] || x; };
  async function seasonData(s) {
    if (CACHE[s.id]) return CACHE[s.id];
    const save = snapshot();
    await loadSeason(s.id, true);
    const d = snapshot(); restore(save);
    return d;
  }
  /* ---------- careers (all seasons, by coach) ---------- */
  let BIOS = null, CAREERS = null, PRE = null, HL = [], LOCKED = null;
  const clink = u => u ? `<a class=coach href="#/coach/${encodeURIComponent(canon(u))}">${esc(canon(u))}</a>` : '';
  // careers() loads every season through the shared globals, so only one build may run at a time and
  // nothing else may render while it runs (route() and the live refresh wait for CAREERS_P).
  let CAREERS_P = null;
  function careers() {
    if (CAREERS) return Promise.resolve(CAREERS);
    if (!CAREERS_P) CAREERS_P = buildCareers().finally(() => { CAREERS_P = null; });
    return CAREERS_P;
  }
  async function buildCareers() {
    const all = [];
    for (const s of SEASONS) { try { all.push({ s, d: await seasonData(s) }); } catch (e) { console.warn('careers: could not load', s.id, e); } }
    const coaches = {}, games = [], champs = [];
    const C0 = c => coaches[c] = coaches[c] || { c, seasons: [], lines: [], games: [], w: 0, l: 0, pw: 0, pl: 0, titles: 0, finals: 0, apps: 0, teams: [], pf: 0, pa: 0, mn: 0, ow: 0, on: 0, missed: 0 };
    all.forEach(({ s, d }) => {
      const sn = s.name.replace('Season ', 'S');
      const userOf = t => canon(d.USER[t] || (d.STAND || []).find(x => x.team === t)?.user || '');
      const ov = s.coaches || {};
      const userAt = (t, wk) => { const o = (ov[t] || []).find(x => wk >= x.from && wk <= x.to); return o ? canon(o.user) : userOf(t); };
      // team regular-season win % (for strength of opponents)
      const tw = {};
      if (d.G.length && !(d.ARCH && d.ARCH.partial)) d.G.filter(g => g.final).forEach(g => [g.a, g.b].forEach(t => { tw[t] = tw[t] || { w: 0, n: 0 }; tw[t].n++; if (g.win === t) tw[t].w++; }));
      else (d.STAND || []).forEach(x => tw[x.team] = { w: x.w, n: x.w + x.l });
      const wp = t => tw[t] && tw[t].n ? tw[t].w / tw[t].n : .5;
      const line = (u, t) => { const c = C0(u); let ln = c.lines.find(x => x.s === s && x.team === t);
        if (!ln) { ln = { s, sn, team: t, w: 0, l: 0, pw: 0, pl: 0, wks: [], finish: '', po: '', missed: 0, partial: !!(d.ARCH && d.ARCH.partial) }; c.lines.push(ln); if (!c.seasons.includes(sn)) c.seasons.push(sn); const lab = `${sn} ${t}`; if (!c.teams.includes(lab)) c.teams.push(lab); }
        return ln; };
      const addGame = (u, team, opp, ou, pf, pa, won, wk, type, po, rnd, rix, logOnly) => {
        if (!u) return; const c = C0(u), ln = line(u, team);
        if (logOnly) {} else if (po) { c[won ? 'pw' : 'pl']++; ln[won ? 'pw' : 'pl']++; } else { c[won ? 'w' : 'l']++; ln[won ? 'w' : 'l']++; ln.wks.push(wk); }
        c.pf += pf; c.pa += pa; c.mn++;
        if (!logOnly) { c.ow += wp(opp); c.on++; }
        const gm = { s, sn, wk: po ? rnd : 'Week ' + wk, wkn: po ? 100 + (rix || 0) : wk, po, team, opp, ou, pf, pa, won, type: po ? 'Playoff' : type, owp: logOnly ? 0 : wp(opp), partial: !!logOnly };
        c.games.push(gm); return gm; };
      const partial = !!(d.ARCH && d.ARCH.partial);
      const isFF = g => /forfeit/i.test(g.type || ''), notPlayed = g => /forfeit|sim/i.test(g.type || ''), miss = (u, t) => { if (u) { C0(u).missed++; line(u, t).missed++; } };
      if (d.G.length) d.G.filter(g => g.final && !notPlayed(g)).forEach(g => { const ua = userAt(g.a, g.wk), ub = userAt(g.b, g.wk);
        addGame(ua, g.a, g.b, ub, g.sa, g.sb, g.win === g.a, g.wk, g.type, false, '', 0, partial); addGame(ub, g.b, g.a, ua, g.sb, g.sa, g.win === g.b, g.wk, g.type, false, '', 0, partial);
        games.push({ s, wk: 'Wk ' + g.wk, wkn: g.wk, po: false, a: g.a, b: g.b, ua, ub, sa: g.sa, sb: g.sb, win: g.win, type: g.type }); });
      // a coach who just took over a team has a profile before their first game
      if (!d.ARCH) Object.entries(d.USER).forEach(([t, u]) => { if (u) line(canon(u), t); });
      // unplayed games: no result, no stats, no rating impact; only counted as a missed game for each coach that season
      d.G.filter(g => g.unplayed).forEach(g => [g.a, g.b].forEach(t => miss(userAt(t, g.wk), t)));
      // forfeits and simulated games (Justin, 2026-12-21): not part of either coach's record, though season standings still count them.
      // A forfeit is also a missed game for the coach who forfeited; a simulated game isn't charged to anyone.
      d.G.filter(g => g.final && isFF(g)).forEach(g => { const t = g.win === g.a ? g.b : g.a; miss(userAt(t, g.wk), t); });
      if (!d.G.length || partial) (d.STAND || []).forEach(x => { const u = userOf(x.team); if (!u) return; const c = C0(u), ln = line(u, x.team); c.w += x.w; c.l += x.l; ln.w += x.w; ln.l += x.l; c.on += x.w + x.l; c.ow += .5 * (x.w + x.l); });
      // finishes from the recorded standings
      (d.STAND || []).forEach(x => { const u = userOf(x.team); const c = coaches[u]; const ln = c && c.lines.find(y => y.s === s && y.team === x.team); if (ln && x.finish) ln.finish = x.finish; });
      // playoffs
      const regDone = !!d.ARCH || (d.G.some(g => g.wk <= (s.regularSeasonWeeks || s.weeks)) && d.G.filter(g => g.wk <= (s.regularSeasonWeeks || s.weeks)).every(g => g.final || g.unplayed));
      if (d.PO && regDone) {
        const R = d.PO.rounds.map(r => ({ name: r.name, games: r.games.map(poGame) }));
        const inPO = new Set();
        (d.PO.seeds || []).forEach((t, i) => { if (!t) return; inPO.add(t); const u = userOf(t); const ln = coaches[u] && coaches[u].lines.find(y => y.s === s && y.team === t); if (ln) ln.seed = i + 1; });
        R.forEach((r, ri) => r.games.forEach(g => { [g.a, g.b].forEach(t => t && inPO.add(t));
          if (g.final) { const ua = canon(d.USER[g.a]), ub = canon(d.USER[g.b]);
            addGame(ua, g.a, g.b, ub, g.sa, g.sb, g.winner === g.a, 0, 'Playoff', true, r.name, ri); addGame(ub, g.b, g.a, ua, g.sb, g.sa, g.winner === g.b, 0, 'Playoff', true, r.name, ri);
            [[ua, g.a, g.b], [ub, g.b, g.a]].forEach(([u, t, o]) => { const ln = coaches[u] && coaches[u].lines.find(y => y.s === s && y.team === t); if (ln) ln.po = g.winner === t ? (ln.po.startsWith('Lost') ? ln.po : 'Won ' + r.name) : 'Lost in ' + r.name; });
            games.push({ s, wk: r.name, wkn: 100 + ri, po: true, a: g.a, b: g.b, ua, ub, sa: g.sa, sb: g.sb, win: g.winner, type: 'Playoff' }); } }));
        inPO.forEach(t => { const u = userOf(t); if (u) { C0(u).apps++; line(u, t).made = true; } });
        const finalG = R.length ? R[R.length - 1].games[0] : null;
        if (d.PO.champion) {
          const u = userOf(d.PO.champion); if (u) { C0(u).titles++; line(u, d.PO.champion).po = 'Champion'; }
          const ru = finalG && finalG.final ? (finalG.winner === finalG.a ? finalG.b : finalG.a) : '';
          if (ru && userOf(ru)) { C0(userOf(ru)).finals++; line(userOf(ru), ru).po = 'Runner-up'; }
          champs.push({ s, t: d.PO.champion, u, ru, ruu: ru ? userOf(ru) : '', g: finalG });
        } else champs.push({ s, t: '', u: '', live: true });
      }
      // a season still being played has no finish yet
      if (!regDone) Object.values(coaches).forEach(c => c.lines.forEach(l => { if (l.s === s) { l.live = true; l.left = userOf(l.team) !== c.c; } }));
      // coaches who handed a team over mid-season
      Object.entries(ov).forEach(([t, arr]) => arr.forEach(o => { const c = coaches[canon(o.user)]; const ln = c && c.lines.find(y => y.s === s && y.team === t); if (ln) ln.part = o.from === o.to ? `Week ${o.from}` : `Weeks ${o.from}-${o.to}`; }));
      Object.entries(ov).forEach(([t, arr]) => { const last = Math.max(...arr.map(o => o.to)); const u = userOf(t); const ln = coaches[u] && coaches[u].lines.find(y => y.s === s && y.team === t); if (ln && last < (s.regularSeasonWeeks || s.weeks || 99)) ln.part = `From week ${last + 1}`; });
    });
    // a season only counts once the coach has played a game in it
    Object.values(coaches).forEach(c => { c.seasons = c.seasons.filter(sn => c.lines.some(l => l.sn === sn && l.w + l.l + l.pw + l.pl)); c.finals += c.titles; c.rating = rate(c); });
    const list = Object.values(coaches).sort((a, b) => b.rating.ovr - a.rating.ovr || b.titles - a.titles || (b.w + b.pw) - (a.w + a.pw));
    list.forEach((c, i) => c.rank = i + 1);
    CAREERS = { coaches, list, games, champs }; window.GML_CAREERS = CAREERS;
    return CAREERS;
  }
  /* GML Coach Rating: five parts, explained on the leaderboard */
  const clamp = x => Math.max(0, Math.min(1, x));
  const tierOf = ovr => ovr >= 85 ? 'Elite' : ovr >= 75 ? 'Contender' : ovr >= 65 ? 'Solid' : 'Developing';
  function rate(c) {
    const G = c.w + c.l + c.pw + c.pl, W = c.w + c.pw;
    const pct = (W + 5) / (G + 10);
    const m = c.mn ? (c.pf - c.pa) / c.mn : 0, mAdj = c.mn ? m * c.mn / (c.mn + 4) : 0;
    const o = c.on ? c.ow / c.on : .5, oAdj = .5 + (o - .5) * c.on / (c.on + 4);
    const parts = {
      win: 30 * pct,
      margin: 10 * clamp((mAdj + 14) / 28),
      sched: 5 * clamp((oAdj - .35) / .3),
      playoffs: Math.min(10, 2 * c.pw + c.apps),
      titles: Math.min(10, 5 * c.titles + 2 * (c.finals - c.titles)),
      seasons: Math.min(5, 1.5 * c.seasons.length),
    };
    const raw = Math.min(99, 40 + Object.values(parts).reduce((a, b) => a + b, 0)), ovr = Math.round(raw);
    return { ovr, raw, tier: tierOf(ovr), parts, m, o, games: G };
  }
  /* ---------- GML Lines: point spread and over/under ----------
     Built only from what was known before kickoff: every earlier season plus this season's earlier weeks.
     Projected points = league scoring average (earlier seasons, blended with this season's earlier weeks)
       + how far the coach's career scoring sits above/below the norm + how far the opponent's career points allowed sits above/below it
       (both pulled toward 0 as if every coach had 4 extra average games).
     Spread = half the projected-score gap + half the coach-rating gap (1 point per OVR point). No home edge:
       home teams were +2.2 in S2 and -3.0 in S3, so it washes out. Spread and total round to the nearest half point. */
  const NOGAMES = { w: 0, l: 0, pw: 0, pl: 0, pf: 0, pa: 0, mn: 0, ow: 0, on: 0, apps: 0, titles: 0, finals: 0, seasons: [], games: [], lines: [] };
  const curSeason = () => SEASONS.find(s => s.id === SEASON);
  function pregame(u, wk) {
    const c = CAREERS && CAREERS.coaches[canon(u)], cur = curSeason();
    const x = c ? { ...c, seasons: [...c.seasons] } : { ...NOGAMES, seasons: [] };
    if (!c) return x;
    let keep = false;
    c.games.forEach(g => {
      if (g.s !== cur) return;
      if (!g.po && g.wkn < wk) { keep = true; return; }
      if (g.po) x[g.won ? 'pw' : 'pl']--; else x[g.won ? 'w' : 'l']--;
      x.pf -= g.pf; x.pa -= g.pa; x.mn--;
      x.ow -= g.owp || 0; x.on--;
    });
    c.lines.filter(l => l.s === cur).forEach(l => { if (l.made) x.apps--; if (l.po === 'Champion') { x.titles--; x.finals--; } else if (l.po === 'Runner-up') x.finals--; });
    if (!keep) x.seasons = x.seasons.filter(sn => sn !== cur.name.replace('Season ', 'S'));
    return x;
  }
  // League scoring average: earlier seasons, blended with this season's games before the week (24 team-games of weight for the past)
  let LGAVG = null;
  const leagueAvg = wk => {
    if (!LGAVG || LGAVG.k !== CAREERS) {
      const cur = curSeason(), ok = g => !/forfeit/i.test(g.type || '') && typeof g.sa === 'number' && typeof g.sb === 'number';
      const past = CAREERS.games.filter(g => g.s !== cur && ok(g));
      LGAVG = { k: CAREERS, v: past.length ? past.reduce((a, g) => a + g.sa + g.sb, 0) / (2 * past.length) : 20, cur: G.filter(g => g.final && ok(g)) };
    }
    const cg = LGAVG.cur.filter(g => g.wk < wk), n = 2 * cg.length;
    return (cg.reduce((a, g) => a + g.sa + g.sb, 0) + 24 * LGAVG.v) / (n + 24);
  };
  const coachRating = u => { const c = CAREERS && CAREERS.coaches[canon(u)]; return c ? c.rating : rate(NOGAMES); };
  function gameLine(g) {
    if (ARCH || !CAREERS || !g || !g.a || !g.b || g.unplayed) return null;
    const A = pregame(USER[g.a], g.wk), B = pregame(USER[g.b], g.wk), lg = leagueAvg(g.wk);
    // coach scoring / allowing vs. the league norm, pulled toward 0 as if every coach had 4 extra average games
    const base = LGAVG.v, off = x => (x.pf - x.mn * base) / (x.mn + 4), def = x => (x.pa - x.mn * base) / (x.mn + 4);
    const pa = lg + off(A) + def(B), pb = lg + off(B) + def(A);
    let ra = rate(A), rb = rate(B);
    const edge = 0.5 * (pa - pb) + 0.5 * (ra.raw - rb.raw);  // unrounded ratings, so two 61s still split            // away team's expected margin
    const half = v => Math.round(v * 2) / 2;
    // any real edge gets a favorite (at least half a point); a true Pick'em only when the two coaches' numbers are identical (e.g. two coaches with no league games yet)
    let total = half(pa + pb), spread = Math.abs(edge) < 1e-9 ? 0 : Math.max(0.5, half(Math.abs(edge))), fav = spread === 0 ? '' : edge > 0 ? g.a : g.b;
    // lines already posted (and picked against) before the 2026-12-21 record change stay exactly as posted
    const lock = LOCKED && LOCKED.season === SEASON && LOCKED.lines[`${g.wk}|${g.a}|${g.b}`];
    if (lock) { ({ fav, spread, total } = lock); [ra, rb] = [ra, rb].map((x, i) => ({ ...x, ovr: lock.ovr[i], tier: tierOf(lock.ovr[i]) })); }
    // projected score matches the posted line: the favorite is always ahead, by the spread rounded (at least 1)
    const hi = Math.round((total + spread) / 2), lo = fav ? Math.min(hi - 1, hi - Math.round(spread)) : hi;
    const proj = fav === g.b ? [lo, hi] : [hi, lo];
    const L = { a: g.a, b: g.b, ua: USER[g.a] || '', ub: USER[g.b] || '', ra, rb, fav, dog: fav ? (fav === g.a ? g.b : g.a) : '', spread, total, proj, done: false,
      rate: t => t === g.a ? ra : rb };
    if (g.final && !/forfeit/i.test(g.type) && g.sa !== null && g.sb !== null) {
      L.done = true;
      const fm = fav ? (fav === g.a ? g.sa - g.sb : g.sb - g.sa) : 0;
      L.push = fav ? fm === spread : g.sa === g.sb;
      L.cover = L.push ? '' : fav ? (fm > spread ? fav : L.dog) : (g.sa > g.sb ? g.a : g.b);
      const pts = g.sa + g.sb; L.ou = pts > total ? 'Over' : pts < total ? 'Under' : 'Push';
    }
    return L;
  }
  const crBadge = r => r ? `<span class="cr ${r.tier.toLowerCase()}" title="GML Coach Rating (${r.tier})">${r.ovr}</span>` : '';
  const lineStrip = (g, L, full) => {
    const sp = L.fav ? `${esc(L.fav)} −${L.spread}` : 'Pick’em';
    const ats = !L.done ? '' : L.push ? 'Push' : `${esc(L.cover)} cover`;
    return `<div class=gline title="Pregame line. Coach ratings shown are as of kickoff."><span><small>Spread</small><b>${sp}</b>${ats ? `<i>${ats}</i>` : ''}</span><span><small>O/U</small><b>${L.total}</b>${L.done ? `<i>${L.ou}</i>` : ''}</span><span class=gproj><small>Proj</small><b>${L.proj[0]}-${L.proj[1]}</b>${full ? `<i>${esc(g.a)}-${esc(g.b)}</i>` : ''}</span></div>`;
  };
  const LINES_HELP = `<details class="card gl rhelp lhelp"><summary>How the spread, over/under and coach ratings work</summary>
    <p>Every game gets a pregame line built only from games played before it: every earlier GML season plus this season's earlier weeks. The small number next to each coach is their <a href="#/coaches">GML Coach Rating</a> going into that game.</p>
    <ul><li><b>Projected points.</b> A team's projection starts at the league scoring average (which shifts toward this season's scoring as weeks are played), then adds how much more or less its coach scores than an average coach, and how much more or less the opponent's coach gives up. Coaches with few games are pulled toward average.</li>
    <li><b>Spread.</b> Half comes from the projected-score gap and half from the coach-rating gap (one point per rating point). No home-field edge: in our league it has washed out.</li>
    <li><b>Over/under.</b> The two projected scores added together.</li>
    <li><b>After the game.</b> "Covers" means that team beat the spread (the favorite won by more than the line, or the underdog lost by less or won). Over/Under compares the final total to the line. Forfeits don't count.</li></ul>
    <p class=small>A Pick’em only happens when the two coaches' numbers are identical, like two coaches who haven't played a league game yet. Lines for later weeks move as results come in and lock once a game is final. Lines round to the nearest half point. These are for bragging rights and trash talk only.</p></details>`;
  window.GML_LINES = () => CAREERS ? G.map(g => { const L = gameLine(g); return L && { wk: g.wk, away: g.a, home: g.b, awayCoach: L.ua, homeCoach: L.ub, awayOVR: L.ra.ovr, homeOVR: L.rb.ovr, favorite: L.fav || 'PK', spread: L.spread, total: L.total, proj: L.proj.join('-'), final: L.done ? `${g.sa}-${g.sb}` : '', cover: L.done ? (L.push ? 'Push' : L.cover) : '', ou: L.done ? L.ou : '' }; }).filter(Boolean) : null;
  const ovrBadge = (r, lg) => `<span class="ovr ${r.tier.toLowerCase()}${lg ? ' lg' : ''}"><b>${r.ovr}</b><small>OVR</small></span>`;
  const pct3 = (w, n) => n ? (w / n).toFixed(3).replace(/^0/, '') : '–';
  const RATING_HELP = `<div class="card gl rhelp"><h3>How the GML Coach Rating works</h3><p>Every coach gets a rating on the Madden scale, built from every game they've coached in the league across all seasons, playoffs included. Forfeits and simulated games don't count, won or lost. It updates live as results come in. Everyone starts at a base of 40, then earns up to 70 more points across six parts (the top is capped at 99):</p>
    <ul><li><b>Winning, up to 30.</b> Overall win %, regular season and playoffs. Small samples are pulled toward .500 (we add 5 wins and 5 losses to everyone), so one hot season can't outrank a long winning career.</li>
    <li><b>Margin, up to 10.</b> Average point differential in games actually played. +14 or better earns all 10, -14 or worse earns 0.</li>
    <li><b>Strength of opponents, up to 5.</b> The average win % of the teams a coach has faced. Beating good teams counts for more.</li>
    <li><b>Playoffs, up to 10.</b> 2 points per playoff win and 1 per playoff trip.</li>
    <li><b>Hardware, up to 10.</b> 5 per championship and 2 per runner-up finish.</li>
    <li><b>Longevity, up to 5.</b> 1.5 per season coached in the league.</li></ul>
    <p class=small>Tiers: <span class="ovr elite sm"><b>85+</b></span> Elite · <span class="ovr contender sm"><b>75+</b></span> Contender · <span class="ovr solid sm"><b>65+</b></span> Solid · <span class="ovr developing sm"><b>&lt;65</b></span> Developing. Season 1 records come from the final standings, and only some of its regular-season scores were kept, so its margin uses the games we have and its opponents count as average.</p></div>`;
  async function coachesPage() {
    const { list } = await careers();
    let h = head('All Seasons', 'Coach Leaderboard', 'Every coach in league history, ranked by the GML Coach Rating');
    h += `<div class="card gl tblwrap"><table class="tbl lb"><thead><tr><th>#</th><th>OVR</th><th class=l>Coach</th><th class=l>Tier</th><th>Seasons</th><th>Reg. W-L</th><th>Playoff W-L</th><th>Win %</th><th>Avg Margin</th><th>Titles</th><th class=l>Teams</th></tr></thead><tbody>
      ${list.map(c => { const n = c.w + c.l + c.pw + c.pl; return `<tr class="${c.titles ? 'in' : ''}"><td class=rk>${c.rank}</td><td>${ovrBadge(c.rating)}</td><td class=l><b>${clink(c.c)}</b></td><td class="l small">${c.rating.tier}</td><td>${c.seasons.length}</td><td class=big>${c.w}-${c.l}</td><td>${c.pw}-${c.pl}</td><td>${pct3(c.w + c.pw, n)}</td><td>${c.mn ? sign(+(c.rating.m).toFixed(1)) : '–'}</td><td class=big>${c.titles ? '<span class=gold-t>' + '★'.repeat(c.titles) + '</span>' : '–'}</td><td class="l small">${esc(c.teams.join(' · '))}</td></tr>`; }).join('')}
      </tbody></table></div>` + RATING_HELP;
    return h;
  }
  function autoBio(c) {
    if (!c.seasons.length) return [`${c.c} hasn't played a league game yet (${c.teams.join(', ')}).`];
    const n = c.w + c.l, best = c.lines.slice().sort((a, b) => (b.w / Math.max(1, b.w + b.l)) - (a.w / Math.max(1, a.w + a.l)))[0];
    const p = [`${c.c} has coached ${c.seasons.length} season${c.seasons.length > 1 ? 's' : ''} in the league (${c.teams.join(', ')}), going ${c.w}-${c.l} in the regular season${c.pw + c.pl ? ` and ${c.pw}-${c.pl} in the playoffs` : ''}.`];
    if (best && c.lines.length > 1) p.push(`The best year so far was ${best.sn} with the ${best.team} at ${best.w}-${best.l}.`);
    if (c.mn) p.push(`In games actually played, the average margin is ${sign(+c.rating.m.toFixed(1))} points (${f1(c.pf / c.mn)} scored, ${f1(c.pa / c.mn)} allowed).`);
    return p;
  }
  async function coachPage(name) {
    const { coaches, list } = await careers();
    const c = coaches[canon(name)];
    if (!c) return head('Coaches', 'Coach not found', `<a href="#/coaches">Back to the leaderboard ›</a>`);
    const r = c.rating, bio = BIOS && BIOS.coaches && BIOS.coaches[c.c];
    const n = c.w + c.l + c.pw + c.pl;
    const lines = c.lines.slice().sort((a, b) => SEASONS.indexOf(a.s) - SEASONS.indexOf(b.s));
    const cur = lines[0];
    let h = `<div class="thero chero"><div class=chbadge>${ovrBadge(r, true)}<div class=tier>${r.tier}</div></div><div><div class=eyebrow>Coach Profile · #${c.rank} of ${list.length}</div><div class=n>${esc(c.c)}</div>
      <div class=u>${lines.map(l => `<a href="#/${l.s.id}/team/${encodeURIComponent(l.team)}" class=chip>${logo(l.team)}<span>${esc(l.sn)} ${esc(l.team)}</span></a>`).join('')}</div></div>
      <div class=big>${c.w + c.pw}-${c.l + c.pl}<small>all games</small></div></div>`;
    const st = [['Regular Season', `${c.w}-${c.l}`], ['Missed Games', c.missed], ['Win %', pct3(c.w + c.pw, n)], ['Playoff Record', `${c.pw}-${c.pl}`], ['Playoff Trips', c.apps], ['Titles', c.titles ? '★'.repeat(c.titles) : '0'],
      ['Avg Margin', c.mn ? sign(+r.m.toFixed(1)) : '–'], ['Points / Game', c.mn ? f1(c.pf / c.mn) : '–'], ['Allowed / Game', c.mn ? f1(c.pa / c.mn) : '–']];
    h += '<div class=statrow>' + st.map(([k, v]) => `<div class=stat><div class=v>${v}</div><div class=k>${k}</div></div>`).join('') + '</div>';
    const paras = bio && bio.bio ? bio.bio : autoBio(c);
    const P = r.parts, bars = [['Base', 40, 40], ['Winning', P.win, 30], ['Margin', P.margin, 10], ['Opponents', P.sched, 5], ['Playoffs', P.playoffs, 10], ['Hardware', P.titles, 10], ['Longevity', P.seasons, 5]];
    h += `<div class="grid2 cgrid"><div class="card gl cbio"><div class=eyebrow>The League Report</div>${bio && bio.headline ? `<h2>${esc(bio.headline)}</h2>` : ''}${bio && bio.bio ? byline(bio.author, bio.date) : byline(REPORTER(), '', 'Updated live')}${paras.map(x => `<p>${esc(x)}</p>`).join('')}
      ${bio && bio.style ? `<div class=cstyle><b>Scouting report:</b> ${esc(bio.style)}</div>` : ''}</div>
      <div class="card gl rbreak"><div class=eyebrow>Rating Breakdown</div><div class=rtot>${ovrBadge(r, true)}<div><b>${r.tier}</b><span>#${c.rank} of ${list.length} coaches</span></div></div>
      ${bars.map(([k, v, mx]) => `<div class=rb><div class=rbl><span>${k}</span><b>${v.toFixed(1)}<small> / ${mx}</small></b></div><div class=rbt><i style="width:${(100 * v / mx).toFixed(0)}%"></i></div></div>`).join('')}
      <a class=small href="#/coaches">How the rating works ›</a></div></div>`;
    h += trophyCase(c);
    h += `<h2 class=sec>Season by Season</h2><div class="card gl tblwrap"><table class=tbl><thead><tr><th class=l>Season</th><th class=l>Team</th><th>Record</th><th>Missed</th><th>Seed</th><th class=l>Playoffs</th><th class=l>Finish</th></tr></thead><tbody>
      ${lines.map(l => `<tr class="${l.po === 'Champion' ? 'in' : ''}"><td class=l>${esc(l.s.name)} <span class=small>${esc(l.s.game || '')}</span></td><td class=l><a href="#/${l.s.id}/team/${encodeURIComponent(l.team)}" class=tl>${logo(l.team)} ${esc(l.team)}</a>${l.part ? ` <span class=small>(${esc(l.part)})</span>` : ''}</td><td class=big>${l.w}-${l.l}</td><td>${l.partial ? '–' : l.missed}</td><td>${l.seed ? '#' + l.seed : '–'}</td><td class=l>${l.pw + l.pl ? `${l.pw}-${l.pl}` : (l.made ? 'Made it' : '–')}</td><td class=l>${esc(l.po === 'Champion' ? 'Champion ★' : l.po || l.finish || (l.made ? (l.s.archive ? 'Made the playoffs' : 'In the playoffs') : l.live ? (l.left ? 'Left mid-season' : 'In progress') : 'Missed playoffs'))}</td></tr>`).join('')}
      </tbody></table></div><div class=note>Missed = games this coach forfeited, plus Season 4 games that were never played. Forfeits and simulated games, won or lost, don't count in coach records or the rating, so a record here can differ from that season's standings. Season 1 forfeits weren't tracked.</div>`;
    // rivalries
    const opp = {};
    c.games.filter(g => g.ou).forEach(g => { const o = opp[g.ou] = opp[g.ou] || { u: g.ou, w: 0, l: 0, pf: 0, pa: 0 }; o[g.won ? 'w' : 'l']++; o.pf += g.pf; o.pa += g.pa; });
    const riv = Object.values(opp).sort((a, b) => (b.w + b.l) - (a.w + a.l) || b.l - a.l).slice(0, 8);
    if (riv.length) h += `<h2 class=sec>Head-to-Head</h2><div class=rivals>${riv.map(o => `<a class="riv card gl" href="#/history/${encodeURIComponent(c.c)}/${encodeURIComponent(o.u)}"><div class=rn>vs ${esc(o.u)}</div><div class="rr ${o.w > o.l ? 'up' : o.w < o.l ? 'dn' : ''}">${o.w}-${o.l}</div><div class=small>Points ${o.pf}-${o.pa}</div></a>`).join('')}</div>`;
    // every game
    const gs = c.games.slice().sort((a, b) => SEASONS.indexOf(a.s) - SEASONS.indexOf(b.s) || b.wkn - a.wkn);
    h += `<h2 class=sec>Every Game <span class=small style="margin-left:auto">${gs.length} recorded${c.lines.some(l => l.s.archive && !c.games.some(g => g.s === l.s && !g.po)) ? ' · Season 1 regular-season games were not kept' : ''}</span></h2>`;
    h += `<div class="card gl tblwrap"><table class="tbl cgames"><thead><tr><th class=l>Season</th><th class=l>Game</th><th class=l>Team</th><th class=l>Opponent</th><th class=l>Opp. Coach</th><th>Result</th><th>Score</th><th class=l>Type</th></tr></thead><tbody>
      ${gs.map(g => `<tr class="${g.po ? 'po' : ''}"><td class=l>${esc(g.sn)}</td><td class=l>${esc(g.wk)}</td><td class=l>${logo(g.team)} ${esc(g.team)}</td><td class=l>${logo(g.opp)} ${esc(g.opp)}</td><td class=l>${clink(g.ou)}</td><td><span class="wl ${g.won ? 'w' : 'l'}">${g.won ? 'W' : 'L'}</span></td><td class=big>${g.pf}-${g.pa}</td><td class="l small">${esc(g.type)}</td></tr>`).join('')}
      </tbody></table></div>`;
    return h;
  }
  /* ---------- rivalries: every meeting between two coaches, all seasons ---------- */
  const sOrd = s => SEASONS.length - SEASONS.indexOf(s);           // oldest season = 1
  const byTime = (x, y) => sOrd(x.s) - sOrd(y.s) || x.wkn - y.wkn;
  const winnerOf = g => g.win === g.a ? g.ua : g.win === g.b ? g.ub : '';
  const mtgLabel = g => `${g.s.name.replace('Season ', 'S')} ${g.po ? g.wk : 'Wk ' + g.wkn}`;
  const mtgLink = g => g.po ? `#/${g.s.id}/playoffs` : `#/${g.s.id}/game/${g.wkn}/${encodeURIComponent(g.a)}-at-${encodeURIComponent(g.b)}`;
  function seriesOf(u1, u2) {
    u1 = canon(u1); u2 = canon(u2);
    if (!CAREERS || !u1 || !u2 || u1 === u2) return null;
    return CAREERS.games.filter(g => (g.ua === u1 && g.ub === u2) || (g.ua === u2 && g.ub === u1)).sort(byTime);
  }
  // record, streak, biggest wins and average score for a list of meetings, from u1's side
  function seriesStats(list, u1, u2) {
    const r = { n: list.length, w1: 0, w2: 0, po: list.filter(g => g.po).length, big: {}, pts1: 0, pts2: 0, np: 0, streak: null };
    list.forEach(g => {
      const w = winnerOf(g), s1 = g.ua === u1 ? g.sa : g.sb, s2 = g.ua === u1 ? g.sb : g.sa;
      if (w === u1) r.w1++; else if (w === u2) r.w2++;
      r.pts1 += s1; r.pts2 += s2; r.np++; const m = Math.abs(s1 - s2); if (w && (!r.big[w] || m > r.big[w].m)) r.big[w] = { m, g };
      if (r.streak && r.streak.u === w) r.streak.n++; else r.streak = { u: w, n: 1 };
    });
    return r;
  }
  const leadText = (st, u1, u2) => st.w1 === st.w2 ? `Series tied ${st.w1}-${st.w2}` : st.w1 > st.w2 ? `${u1} leads ${st.w1}-${st.w2}` : `${u2} leads ${st.w2}-${st.w1}`;
  function rivalryBlock(g) {
    const u1 = canon(USER[g.a]), u2 = canon(USER[g.b]), all = seriesOf(u1, u2);
    if (!all) return '';
    const cur = curSeason(), isThis = x => x.s === cur && !x.po && x.wkn === g.wk && x.a === g.a && x.b === g.b;
    const idx = all.findIndex(isThis);
    const before = idx >= 0 ? all.slice(0, idx) : all.filter(x => sOrd(x.s) < sOrd(cur) || (x.s === cur && !x.po && x.wkn < g.wk));
    const st = seriesStats(all, u1, u2), pre = seriesStats(before, u1, u2);
    const s1 = CAREERS.coaches[u1], s2 = CAREERS.coaches[u2], og = c => c && c.seasons.includes('S1');
    const tag = st.n >= 4 ? '<span class="pill p-cl">Rivalry</span>' : st.po ? '<span class="pill p-cl">Playoff history</span>' : '';
    let lead;
    if (!all.length) lead = `First meeting. ${esc(u1)} and ${esc(u2)} have never played each other in the league.`;
    else if (idx >= 0 && !before.length) lead = `This was their first meeting.${all.length > 1 ? ' ' + esc(leadText(st, u1, u2)) + ' since.' : ''}`;
    else lead = esc(leadText(st, u1, u2)) + (idx >= 0 ? ` · Going in: ${esc(before.length ? leadText(pre, u1, u2) : 'first meeting')}` : '');
    const facts = [];
    if (st.n) facts.push(['Meetings', `${st.n}${st.po ? ` <small>(${st.po} playoff)</small>` : ''}`]);
    if (st.np) facts.push(['Avg Score', `${f1(st.pts1 / st.np)}-${f1(st.pts2 / st.np)} <small>${esc(u1)} first</small>`]);
    if (st.streak && st.streak.u && st.n > 1) facts.push(['Streak', st.streak.n > 1 ? `${esc(st.streak.u)} won ${st.streak.n} straight` : `${esc(st.streak.u)} won the last one`]);
    [u1, u2].forEach(u => { const b = st.big[u]; if (b) facts.push([`${esc(u)}'s Biggest Win`, `${b.m} pts <small>${esc(mtgLabel(b.g))}</small>`]); });
    const side = (u, t, w) => `<a class=rvs href="#/coach/${encodeURIComponent(u)}">${logo(t, true)}<b>${w}</b><span>${esc(u)}</span></a>`;
    let h = `<h2 class=sec>All-Time Series ${tag}</h2><div class="card gl rvbox"><div class=rvtop>${side(u1, g.a, st.w1)}<div class=rvmid><span class=dash>–</span></div>${side(u2, g.b, st.w2)}</div><div class=rvlead>${lead}</div>`;
    if (facts.length) h += `<div class=rvfacts>${facts.map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>`;
    if (all.length) h += `<div class=tblwrap><table class="tbl rvtbl"><thead><tr><th class=l>Game</th><th class=l>Matchup</th><th>Score</th><th class=l>Winner</th></tr></thead><tbody>${all.slice().reverse().map(x => {
        return `<tr class="${isThis(x) ? 'in' : ''}${x.po ? ' po' : ''}"><td class=l><a href="${mtgLink(x)}">${esc(mtgLabel(x))}</a></td><td class="l rvm">${logo(x.a)} <span class=rvt>${esc(x.a)} <span class=small>(${esc(x.ua)})</span></span> at ${logo(x.b)} <span class=rvt>${esc(x.b)} <span class=small>(${esc(x.ub)})</span></span></td><td class=big>${x.sa}-${x.sb}</td><td class=l><b class=coach>${esc(winnerOf(x))}</b></td></tr>`; }).join('')}</tbody></table></div>`;
    h += `<div class=rvfoot><a href="#/${CURRENT}/history/${encodeURIComponent(u1)}/${encodeURIComponent(u2)}">Head-to-head tool ›</a>${og(s1) && og(s2) ? '<span class=small>Only some Season 1 regular-season results were kept.</span>' : ''}</div></div>`;
    return h;
  }

  /* ---------- coach trophy case: hardware, weekly awards, records and achievements ---------- */
  function seasonAwards(c) {
    const out = [];
    SEASONS.forEach(s => { const d = CACHE[s.id]; if (!d || !d.STATS || !d.STATS.potw) return;
      d.STATS.potw.forEach(r => {
        const mine = r.kind === 'user' || r.kind === 'bust' ? canon(r.Player) === c.c : canon(r.Coach || (d.USER || {})[r.Team]) === c.c;
        if (mine) out.push({ ...r, s, sn: s.name.replace('Season ', 'S') });
      }); });
    return out.sort((a, b) => sOrd(a.s) - sOrd(b.s) || a.wk - b.wk);
  }
  function streaksOf(c) {
    const chron = c.games.slice().sort(byTime);
    let best = null, run = null, prev = null;
    chron.forEach(g => {
      // Season 1 only kept some regular-season games, so a streak never runs across a gap in those
      const gap = prev && (prev.partial || g.partial) && !(prev.s === g.s && !prev.po && !g.po && g.wkn === prev.wkn + 1);
      if (!run || gap || run.won !== g.won) run = { won: g.won, n: 0, from: g };
      run.n++; run.to = g;
      if (run.won && (!best || run.n > best.n)) best = { ...run };
      prev = g;
    });
    return { best, cur: run, chron };
  }
  const gLab = g => `${g.sn} ${g.po ? g.wk : 'Wk ' + g.wkn}`;
  function trophyCase(c) {
    const { best, cur, chron } = streaksOf(c), aw = seasonAwards(c);
    const lines = c.lines.slice().sort((a, b) => sOrd(a.s) - sOrd(b.s));
    const wins = chron.filter(g => g.won);
    const champs = CAREERS.champs || [];
    const defending = s => { const prev = SEASONS[SEASONS.indexOf(s) + 1], x = prev && champs.find(y => y.s === prev); return x && x.u ? canon(x.u) : ''; };
    const opp = {}; chron.filter(g => g.ou).forEach(g => { const o = opp[g.ou] = opp[g.ou] || { u: g.ou, w: 0, l: 0, first: null }; o[g.won ? 'w' : 'l']++; if (g.won && o.w === 3 && !o.l) o.first = o.first || g; });
    // hardware shelf
    const shelf = [];
    lines.forEach(l => {
      if (l.po === 'Champion') shelf.push(['🏆', 'Champion', `${l.s.name} · ${l.team}`, 'gold']);
      else if (l.po === 'Runner-up') shelf.push(['🥈', 'Runner-up', `${l.s.name} · ${l.team}`, 'silver']);
      if (l.seed === 1) shelf.push(['⭐', '#1 Seed', `${l.s.name} · ${l.team}`, '']);
    });
    aw.filter(r => r.kind !== 'bust').forEach(r => shelf.push(r.kind === 'user' ? ['🎮', 'User of the Week', `${r.sn} Week ${r.wk} · ${r.Team}`, '']
      : r.kind === 'rivalry' ? ['⚔️', 'Rivalry Game Winner', `${r.Player} · ${r.sn} Week ${r.wk}`, '']
      : /^fan/.test(r.kind) ? ['👥', `${confTag(r)}${AWN[r.kind]}`, `${r.Player} · ${r.sn} Week ${r.wk}`, '']
      : [AWI[r.kind] || '🏅', `${confTag(r)}${AWN[r.kind]} of the Week`, `${r.Player} · ${r.sn} Week ${r.wk}`, '']));
    // achievements: each returns the first game/season it happened and how many times
    const firstG = f => { const x = chron.filter(f); return x.length ? { n: x.length, at: gLab(x[0]) } : null; };
    const firstL = f => { const x = lines.filter(f); return x.length ? { n: x.length, at: `${x[0].sn} ${x[0].team}` } : null; };
    const nth = (list, k) => list.length >= k ? { n: 1, at: gLab(list[k - 1]) } : null;
    const streakAt = k => { let run = 0, prev = null, hit = null; chron.forEach(g => { const gap = prev && (prev.partial || g.partial) && !(prev.s === g.s && !prev.po && !g.po && g.wkn === prev.wkn + 1); run = g.won ? (gap ? 1 : run + 1) : 0; if (run === k && !hit) hit = g; prev = g; }); return hit ? { n: 1, at: gLab(hit) } : null; };
    const A = [
      ['🏆', 'Champion', 'Win a league title', firstL(l => l.po === 'Champion')],
      ['🥈', 'Title Game', 'Reach the championship game', firstL(l => l.po === 'Champion' || l.po === 'Runner-up')],
      ['⭐', 'Top Seed', 'Earn the #1 playoff seed', firstL(l => l.seed === 1)],
      ['🎟️', 'Playoff Bound', 'Make the playoffs', firstL(l => l.made)],
      ['🔥', 'Playoff Winner', 'Win a playoff game', firstG(g => g.po && g.won)],
      ['💯', 'Perfect Season', 'Go unbeaten in a full regular season', firstL(l => l.s.archive && !l.l && l.w >= 5 && !l.part)],
      ['🧱', 'Shutout', 'Hold an opponent to 0 points', firstG(g => g.won && g.pa === 0)],
      ['💣', 'Half-Century', 'Score 50 or more in a game', firstG(g => g.pf >= 50)],
      ['💥', 'Blowout', 'Win by 35 or more', firstG(g => g.pf - g.pa >= 35)],
      ['😅', 'Nail-Biter', 'Win by 3 points or less', firstG(g => g.won && g.pf - g.pa <= 3)],
      ['📈', 'Hot Streak', 'Win 5 games in a row', streakAt(5)],
      ['🚀', 'Unstoppable', 'Win 8 games in a row', streakAt(8)],
      ['🗡️', 'Giant Killer', 'Beat the defending champion', firstG(g => g.won && g.ou && g.ou !== c.c && g.ou === defending(g.s))],
      ['👊', 'Big Brother', 'Beat the same coach 3 times without a loss', (() => { const x = Object.values(opp).filter(o => o.first); return x.length ? { n: x.length, at: `vs ${x[0].u}` } : null; })()],
      ['🔟', 'Double Digits', 'Win 10 games in the league', nth(wins, 10)],
      ['🎖️', 'Quarter Century', 'Win 25 games in the league', nth(wins, 25)],
      ['🎮', 'User of the Week', 'Be named User of the Week', (() => { const x = aw.filter(r => r.kind === 'user'); return x.length ? { n: x.length, at: `${x[0].sn} Wk ${x[0].wk}` } : null; })()],
      ['🏅', 'Star Maker', 'Coach an Offensive or Defensive Player of the Week', (() => { const x = aw.filter(r => r.kind !== 'user'); return x.length ? { n: x.length, at: `${x[0].sn} Wk ${x[0].wk}` } : null; })()],
      ['🏛️', 'Original', 'Coach in Season 1', c.seasons.includes('S1') ? { n: 1, at: 'Coached in Season 1', plain: true } : null],
      ['🛡️', 'Iron Man', 'Coach in every season', SEASONS.every(s => c.seasons.includes(s.name.replace('Season ', 'S'))) ? { n: 1, at: `All ${SEASONS.length} seasons`, plain: true } : null],
    ];
    const got = A.filter(a => a[3]);
    // records
    const top = (list, f) => list.reduce((b, g) => !b || f(g) > f(b) ? g : b, null);
    const most = top(chron, g => g.pf), bigW = top(chron.filter(g => g.won), g => g.pf - g.pa);
    const bestL = lines.filter(l => l.w + l.l >= 4).sort((a, b) => b.w / (b.w + b.l) - a.w / (a.w + a.l) || b.w - a.w)[0];
    const victim = Object.values(opp).filter(o => o.w).sort((a, b) => b.w - a.w || a.l - b.l)[0];
    const nemesis = Object.values(opp).filter(o => o.l).sort((a, b) => b.l - a.l || a.w - b.w)[0];
    const recs = [];
    if (best) recs.push(['Longest Win Streak', `${best.n}`, best.n > 1 ? `${gLab(best.from)} to ${gLab(best.to)}` : gLab(best.from)]);
    if (cur) recs.push(['Current Streak', `${cur.won ? 'W' : 'L'}${cur.n}`, `since ${gLab(cur.from)}`]);
    if (bestL) recs.push(['Best Season', `${bestL.w}-${bestL.l}`, `${bestL.s.name} · ${bestL.team}`]);
    if (most) recs.push(['Most Points', `${most.pf}`, `${gLab(most)} vs ${most.opp}`]);
    if (bigW) recs.push(['Biggest Win', `+${bigW.pf - bigW.pa}`, `${bigW.pf}-${bigW.pa} vs ${bigW.opp} · ${gLab(bigW)}`]);
    if (victim) recs.push(['Owns', `${victim.w}-${victim.l}`, `vs ${victim.u}`, victim.u]);
    if (nemesis) recs.push(['Nemesis', `${nemesis.w}-${nemesis.l}`, `vs ${nemesis.u}`, nemesis.u]);
    let h = `<h2 class=sec>Trophy Case</h2><div class="card gl tcase"><div class=eyebrow>Hardware</div>`;
    h += shelf.length ? `<div class=shelf>${shelf.map(([i, k, v, cls]) => `<div class="trophy ${cls}"><span class=ti>${i}</span><b>${esc(k)}</b><small>${esc(v)}</small></div>`).join('')}</div>`
      : `<div class=shelf-empty>The shelf is empty for now. Titles, top seeds and weekly awards land here.</div>`;
    if (recs.length) h += `<div class=eyebrow>Records</div><div class=trecs>${recs.map(([k, v, s, u]) => `<${u ? `a href="#/history/${encodeURIComponent(c.c)}/${encodeURIComponent(u)}"` : 'div'} class=trec><small>${k}</small><b>${esc(v)}</b><span>${esc(s)}</span></${u ? 'a' : 'div'}>`).join('')}</div>`;
    h += `<div class=eyebrow>Achievements · ${got.length} of ${A.length} unlocked</div><div class=achs>${A.slice().sort((a, b) => !!b[3] - !!a[3]).map(([i, k, d, r]) => `<div class="ach${r ? ' on' : ''}" title="${esc(d)}"><span class=ai>${i}</span><div><b>${esc(k)}${r && r.n > 1 ? ` <i>×${r.n}</i>` : ''}</b><small>${r ? (r.plain ? '' : 'First: ') + esc(r.at) : esc(d)}</small></div></div>`).join('')}</div>`;
    h += `<div class=note>Built from every recorded game since Season 1, playoffs included. Only some Season 1 regular-season results were kept, so streaks never run across a missing week. Forfeits and simulated games aren't counted.</div></div>`;
    return h;
  }
  async function history() {
    const { games, champs } = await careers();
    const list = (await careers()).list;
    let h = head('Since Season 1', 'League History', 'Champions, all-time coach records and head-to-head');
    h += `<div class=champs>${champs.map(x => `<a class="champcard${x.live ? ' live' : ''}" href="#/${x.s.id}/playoffs"><div class=eyebrow>${esc(x.s.name)} · ${esc(x.s.game || '')}</div>
      ${x.t ? `${logo(x.t, true)}<div class=cn>${esc(x.t)}</div><div class=cu>${esc(x.u)}</div>${x.g && x.g.final ? `<div class=cf>Beat ${esc(x.ru)} ${Math.max(x.g.sa, x.g.sb)}-${Math.min(x.g.sa, x.g.sb)}</div>` : ''}`
      : `<img class=cc src="assets/crest.svg" alt=""><div class=cn>In progress</div><div class=cu>Playoffs underway</div>`}</a>`).join('')}</div>`;
    h += `<h2 class=sec>All-Time Coaches <a href="#/coaches">How the rating works ›</a></h2><div class="card gl tblwrap"><table class="tbl lb"><thead><tr><th>#</th><th>OVR</th><th class=l>Coach</th><th>Seasons</th><th>Reg. W-L</th><th>Pct</th><th>Playoff W-L</th><th>Playoffs</th><th>Finals</th><th>Titles</th><th class=l>Teams</th></tr></thead><tbody>
      ${list.map((c, i) => `<tr class="${c.titles ? 'in' : ''}"><td class=rk>${i + 1}</td><td>${ovrBadge(c.rating)}</td><td class=l><b>${clink(c.c)}</b></td><td>${c.seasons.length}</td><td class=big>${c.w}-${c.l}</td><td>${(c.w / Math.max(1, c.w + c.l)).toFixed(3).replace(/^0/, '')}</td><td>${c.pw}-${c.pl}</td><td>${c.apps}</td><td>${c.finals}</td><td class=big>${c.titles ? '<span class=gold-t>' + '★'.repeat(c.titles) + '</span>' : '–'}</td><td class="l small">${esc(c.teams.join(' · '))}</td></tr>`).join('')}
      </tbody></table></div><div class=note>Ranked by the GML Coach Rating. Regular-season records come from the game results where they exist and from the recorded final standings for Season 1. Forfeits and simulated games don't count, won or lost. Coaches are matched by gamertag; nicknames and renamed gamertags can be linked in config.js under aliases.</div>`;
    const names = list.map(c => c.c).sort((a, b) => a.localeCompare(b));
    const [qa, qb] = parseHash().rest;
    const A = qa || names[0], B = qb || names[1];
    const opt = sel => names.map(n => `<option${n === sel ? ' selected' : ''}>${esc(n)}</option>`).join('');
    const hh = games.filter(g => (g.ua === A && g.ub === B) || (g.ua === B && g.ub === A));
    const aw = hh.filter(g => (g.win === g.a ? g.ua : g.ub) === A).length;
    h += `<h2 class=sec>Head-to-Head</h2><div class="card gl h2h"><div class=h2hsel><select id=h2a>${opt(A)}</select><span class=vs>VS</span><select id=h2b>${opt(B)}</select></div>
      <div class=h2hrec><div><b>${aw}</b><span>${esc(A)}</span></div><div class=dash>–</div><div><b>${hh.length - aw}</b><span>${esc(B)}</span></div></div>
      ${hh.length ? `<table class=tbl><thead><tr><th class=l>Season</th><th class=l>Game</th><th class=l>Matchup</th><th>Score</th><th class=l>Winner</th></tr></thead><tbody>${hh.map(g => `<tr><td class=l>${esc(g.s.name)}</td><td class=l>${esc(g.wk)}</td><td class=l>${esc(g.a)} (${esc(g.ua)}) vs ${esc(g.b)} (${esc(g.ub)})</td><td>${g.sa}-${g.sb}</td><td class=l><b class=coach>${esc(g.win === g.a ? g.ua : g.ub)}</b></td></tr>`).join('')}</tbody></table>`
      : `<div class=loading>No recorded games between these two coaches. (Season 1 game results weren't kept.)</div>`}</div>`;
    setTimeout(() => ['h2a', 'h2b'].forEach(id => { const el = document.getElementById(id); if (el) el.onchange = () => { location.hash = `#/${CURRENT}/history/${encodeURIComponent(document.getElementById('h2a').value)}/${encodeURIComponent(document.getElementById('h2b').value)}`; }; }), 0);
    return h;
  }

  /* ---------- game & player stats (Season 4+): Game Stats, Player Stats, Recaps and Positions tabs ---------- */
  async function loadStats() {
    const q = (sheet, range) => fetch(`https://docs.google.com/spreadsheets/d/${C.sheetId}/gviz/tq?tqx=out:csv&headers=1&range=${range}&sheet=${encodeURIComponent(sheet)}`, { cache: 'no-store' })
      .then(r => r.ok ? r.text() : '').then(t => /<html/i.test(t.slice(0, 200)) ? [] : parseCSV(t)).catch(() => []);
    const objs = rows => { if (rows.length < 2) return []; const h = rows[0].map(x => String(x).trim());
      return rows.slice(1).filter(r => r.some(x => String(x).trim())).map(r => Object.fromEntries(h.map((k, i) => [k, String(r[i] ?? '').trim()]))); };
    const [ts, ps, rc, po, pw, st, sa] = await Promise.all([q('Game Stats', 'A1:AX800'), q('Player Stats', 'A1:AO4000'), q('Recaps', 'A1:G400'), q('Positions', 'A1:D2000'), q('Players of the Week', 'A1:N300'), q('Season Totals', 'A2:AE1500'), q('Season Awards', 'A1:J40')]);
    const team = objs(ts).filter(r => num(r.Week) && r.Team), player = objs(ps).filter(r => num(r.Week) && r.Team && r.Player && r.Category);
    const recaps = objs(rc).filter(r => num(r.Week) && r.Away && r.Home && (r.Recap || r.Headline));
    const pos = {}; objs(po).forEach(r => { if (r.Team && r.Player && r.Pos) pos[r.Team + '|' + r.Player] = r.Pos.toUpperCase(); });
    const potw = objs(pw).filter(r => num(r.Week) && r.Player && awardKind(r.Award)).map(r => { const kind = awardKind(r.Award); return { ...r, wk: +r.Week, kind, off: kind === 'off' }; });
    const totals = objs(st).filter(r => r.Player && r.Team), season = objs(sa).filter(r => r.Award && r.Player);
    STATS = team.length || player.length || recaps.length || potw.length ? { team, player, recaps, pos, potw, totals, season } : null;
  }
  const n0 = v => { const x = parseFloat(String(v ?? '').replace(/,/g, '')); return isNaN(x) ? 0 : x; };
  const blank = v => String(v ?? '').trim() === '';
  const glink = g => `#/game/${g.wk}/${encodeURIComponent(g.a)}-at-${encodeURIComponent(g.b)}`;
  const plink = (t, p) => `#/player/${encodeURIComponent(t)}/${encodeURIComponent(p)}`;
  /* Weekly awards (sheet tab "Players of the Week": Week, Award Offense/Defense/User, Player (coach gamertag for User), Team, Coach, Pos, Stat Line, Headline, Blurb) */
  /* Weekly awards (sheet tab "Players of the Week": Week, Award, Player (coach gamertag for User/Bust), Team, Coach, Pos, Stat Line, Headline, Blurb, Points, Discord Msg ID, Picked At, Link, Votes)
     Award values: Offense, Defense, User (stats/judgment picks); Fans Offense, Fans Defense (People's Choice, Discord reaction vote);
     Play (Play of the Week: Link = highlight clip id, fan-voted); Bust (coach); Rivalry (Link = "Away@Home" of that week's game). */
  const AWN = { off: 'Offensive Player', def: 'Defensive Player', user: 'User', fanoff: "People's Choice Offense", fandef: "People's Choice Defense", play: 'Play', bust: 'Bust', rivalry: 'Rivalry Game' };
  const AWI = { off: '🏈', def: '🛡️', user: '🎮', fanoff: '👥', fandef: '👥', play: '🎬', bust: '📉', rivalry: '⚔️' };
  const KORD = ['off', 'def', 'user'], XORD = ['play', 'rivalry', 'bust'];
  const awardKind = a => { a = String(a || '').trim();
    if (/^(fans?|people'?s?)\b.*\boff/i.test(a)) return 'fanoff'; if (/^(fans?|people'?s?)\b.*\bdef/i.test(a)) return 'fandef';
    if (/^off/i.test(a)) return 'off'; if (/^def/i.test(a)) return 'def'; if (/^(user|coach)/i.test(a)) return 'user';
    if (/^play/i.test(a)) return 'play'; if (/^bust/i.test(a)) return 'bust'; if (/^rival/i.test(a)) return 'rivalry'; return ''; };
  const potwList = () => STATS && STATS.potw ? STATS.potw : [];
  const seasonTrophies = () => STATS && STATS.season ? STATS.season : [];
  // Since the AFC/NFC split, Offense and Defense are named once per conference (one row per conference in the sheet, conference taken from the team).
  // A week with a single winner of a kind (Week 1) was league-wide and gets no conference tag.
  const confTag = r => !/^(off|def|fanoff|fandef)$/.test(r.kind) || !CONFS() || !confOf(r.Team) ? '' : potwList().filter(x => x.wk === r.wk && x.kind === r.kind).length > 1 || (r.kind.startsWith('fan') && potwList().filter(x => x.wk === r.wk && x.kind === r.kind.slice(3)).length > 1) ? confOf(r.Team) + ' ' : '';
  const co = t => CONFS() ? CONFS().indexOf(confOf(t)) : 0;
  function weekAwards(w) {
    const L = potwList();
    return KORD.flatMap(k => L.filter(r => r.wk === w && r.kind === k).sort((a, b) => co(a.Team) - co(b.Team)).slice(0, k === 'user' ? 1 : 2));
  }
  // People's Choice winner that matches a stats pick (same week, side, team and player) shows as a badge on that tile
  const fanOf = r => potwList().find(x => x.wk === r.wk && x.kind === 'fan' + r.kind && x.Team === r.Team && x.Player === r.Player);
  const fanOnly = w => potwList().filter(x => x.wk === w && /^fan/.test(x.kind) && !potwList().some(y => y.wk === w && y.kind === x.kind.slice(3) && y.Team === x.Team && y.Player === x.Player))
    .sort((a, b) => a.kind.localeCompare(b.kind) * -1 || co(a.Team) - co(b.Team));
  const weekExtras = w => XORD.flatMap(k => potwList().filter(r => r.wk === w && r.kind === k).slice(0, 1));
  const potwGrid = aw => `potws n${aw.length}${aw.length > 3 ? ' split' : ''}`;
  const votes = r => num(r.Votes) ? ` · ${r.Votes} vote${+r.Votes === 1 ? '' : 's'}` : '';
  function potwTile(r, big) {
    const u = r.kind === 'user' || r.kind === 'bust', fan = /^fan/.test(r.kind), pc = !fan && /^(off|def)$/.test(r.kind) ? fanOf(r) : null;
    const href = u ? `#/coach/${encodeURIComponent(canon(r.Player))}` : plink(r.Team, r.Player);
    const label = fan ? `${AWI[r.kind]} ${confTag(r)}People's Choice · ${r.kind === 'fanoff' ? 'Offense' : 'Defense'} · Week ${r.wk}` : `${confTag(r)}${AWN[r.kind]} of the Week · Week ${r.wk}`;
    return `<a class="potw${big ? ' big' : ''}${u ? ' user' : ''}${fan ? ' fan' : ''}${r.kind === 'bust' ? ' bust' : ''}" href="${href}"><span class=pwk>${label}</span>${logo(r.Team, big)}<span class=pn>${esc(r.Player)}${r.Pos && !u ? ` <small>${esc(r.Pos)}</small>` : ''}</span><span class=pt>${u ? esc(r.Team) : `${esc(r.Team)} · ${esc(r.Coach || USER[r.Team] || '')}`}${fan ? esc(votes(r)) : ''}</span>${r['Stat Line'] ? `<span class=pl2>${esc(r['Stat Line'])}</span>` : ''}${pc ? `<span class=pcb>👥 People's Choice too${esc(votes(pc))}</span>` : ''}${big && r.Headline ? `<span class=ph>${esc(r.Headline)}</span>` : ''}</a>`;
  }
  const clipOf = r => { const id = String(r.Link || '').trim(); return id ? HL.find(c => c.id === id || c.id.split('_')[0] === id) : null; };
  function extraTile(r, blurb) {
    const b = blurb && r.Blurb ? `<p class=pblurb>${esc(r.Blurb)}</p>${byline(REPORTER(), r['Picked At'])}` : '';
    if (r.kind === 'play') {
      const c = clipOf(r);
      return `<div class="potw xtra play"><span class=pwk>🎬 Play of the Week · Week ${r.wk}</span>${c ? `<video controls playsinline preload=none src="${esc(c.file)}"${c.poster ? ` poster="${esc(c.poster)}"` : ''}></video>` : ''}<span class=pn>${logo(r.Team)} ${esc(r.Player)}</span><span class=pt>${esc(r.Team)} · ${esc(r.Coach || USER[r.Team] || '')}${esc(votes(r))}</span>${r['Stat Line'] ? `<span class=pl2>${esc(r['Stat Line'])}</span>` : ''}${r.Headline ? `<span class=ph>${esc(r.Headline)}</span>` : ''}${b}</div>`;
    }
    if (r.kind === 'rivalry') {
      const [a, h] = String(r.Link || '').split('@').map(x => x.trim()), g = a && h ? G.find(x => x.wk === r.wk && x.a === a && x.b === h) : null;
      return `<a class="potw xtra riv" href="${g ? glink(g) : '#/schedule/' + r.wk}"><span class=pwk>⚔️ Rivalry Game of the Week · Week ${r.wk}</span><span class=pn>${g ? `${logo(g.a)} ${logo(g.b)} ` : ''}${esc(r.Player)}</span>${r['Stat Line'] ? `<span class=pl2>${esc(r['Stat Line'])}</span>` : ''}${r.Headline ? `<span class=ph>${esc(r.Headline)}</span>` : ''}</a>${b}`;
    }
    return `<div>${potwTile(r, true)}${b}</div>`;
  }
  const extrasRow = (w, blurb) => { const x = weekExtras(w); return x.length ? `<div class="potws xtras n${x.length}">${x.map(r => blurb ? `<div>${extraTile(r, true)}</div>` : extraTile(r, false)).join('')}</div>` : ''; };
  const fanRow = w => { const f = fanOnly(w); return f.length ? `<div class="potws fans n${Math.min(f.length, 4)}${f.length > 3 ? ' split' : ''}">${f.map(r => potwTile(r, false)).join('')}</div>` : ''; };
  function potwLatest() {
    const L = potwList().filter(r => KORD.includes(r.kind)); if (!L.length) return '';
    const wk = Math.max(...L.map(r => r.wk)), aw = weekAwards(wk);
    return `<div class=hh style="margin-top:26px"><h3>🏅 Week ${wk} Awards</h3><span><a href="#/stats/race">Award race ›</a> &nbsp; <a href="#/stats/awards">All weeks ›</a></span></div><div class="${potwGrid(aw)}">${aw.map(r => potwTile(r, true)).join('')}</div>${fanRow(wk)}${extrasRow(wk, false)}`;
  }
  function potwPage() {
    const L = potwList(), wks = [...new Set(L.map(r => r.wk))].sort((a, b) => b - a);
    if (!wks.length) return `<div class=loading>The first weekly awards are named once every Week 1 game is done.</div>`;
    return `<div class=note style="margin-top:0">Stats picks are named at each weekly closeout. People's Choice is a 48-hour reaction vote in Discord #peoples-choice (one vote per coach, no voting for your own team), and so is Play of the Week. <a href="#/stats/race">Season award race ›</a></div>` +
      wks.map(w => { const two = weekAwards(w);
      return `<h2 class=sec>Week ${w}</h2><div class="${potwGrid(two)}">${two.map(r => `<div>${potwTile(r, true)}${r.Blurb ? `<p class=pblurb>${esc(r.Blurb)}</p>` : ''}</div>`).join('')}</div>${fanRow(w)}${extrasRow(w, true)}`; }).join('');
  }

  /* Season-long award race: stat points from the sheet's Season Totals tab (OPOY/DPOY Points, weights on Award Leaders)
     plus bonuses for weekly awards. End-of-season winners come from the "Season Awards" tab. */
  const RACE = { potw: 10, fan: 3, teamWin: 3, coyWin: 6, uotw: 10, bust: -5, net: 0.1 };
  function raceRows() {
    const L = potwList(), T = (STATS && STATS.totals) || [], wins = {};
    G.filter(g => g.final).forEach(g => { wins[g.win] = (wins[g.win] || 0) + 1; });
    const cnt = (p, ks) => L.filter(r => ks.includes(r.kind) && r.Team === p.Team && r.Player === p.Player).length;
    const P = T.map(p => ({ p: p.Player, t: p.Team, coach: p.Coach || USER[p.Team] || '', g: n0(p.Games), op: n0(p['OPOY Points']), dp: n0(p['DPOY Points']),
      ow: cnt(p, ['off']), dw: cnt(p, ['def']), fo: cnt(p, ['fanoff']), fd: cnt(p, ['fandef']), tw: wins[p.Team] || 0 }));
    P.forEach(x => { x.opoy = x.op + RACE.potw * x.ow + RACE.fan * x.fo; x.dpoy = x.dp + RACE.potw * x.dw + RACE.fan * x.fd;
      x.mvp = Math.max(x.op, x.dp) + RACE.potw * (x.ow + x.dw) + RACE.fan * (x.fo + x.fd) + RACE.teamWin * x.tw; });
    const Tb = table(99), coy = TEAMS.filter(t => USER[t]).map(t => { const d = Tb[t] || { w: 0, l: 0, pf: 0, pa: 0 }, u = canon(USER[t]);
      const uo = L.filter(r => r.kind === 'user' && canon(r.Player) === u).length, bu = L.filter(r => r.kind === 'bust' && canon(r.Player) === u).length, net = (d.pf || 0) - (d.pa || 0);
      return { u, t, w: d.w || 0, l: d.l || 0, net, uo, bu, pts: RACE.coyWin * (d.w || 0) + RACE.uotw * uo + RACE.bust * bu + RACE.net * net }; });
    return { P, coy };
  }
  function raceTable(title, sub, rows, cols, key) {
    return `<div class="card gl race"><div class=rch><h3>${title}</h3><span class=small>${sub}</span></div><table class="tbl stbl"><thead><tr><th>#</th><th class=l>${key === 'coy' ? 'Coach' : 'Player'}</th>${cols.map(c => `<th>${c[1]}</th>`).join('')}<th>Race</th></tr></thead><tbody>${rows.map((x, i) =>
      `<tr class="${i === 0 ? 'lead' : ''}"><td class=rk>${i + 1}</td><td class=l>${key === 'coy' ? `${logo(x.t)} <b>${clink(x.u)}</b>` : `${logo(x.t)} <a class=pl href="${plink(x.t, x.p)}"><b>${esc(x.p)}</b></a> <span class=small>${esc(x.t)}</span>`}</td>${cols.map(c => `<td>${c[2](x)}</td>`).join('')}<td class=big>${d1(x[key === 'coy' ? 'pts' : key])}</td></tr>`).join('')
      || `<tr><td colspan=${3 + cols.length} class=l><div class=loading>No stats logged yet.</div></td></tr>`}</tbody></table></div>`;
  }
  function racePage() {
    const { P, coy } = raceRows(), top = (k, f) => P.filter(f || (() => true)).filter(x => x[k] > 0).sort((a, b) => b[k] - a[k]).slice(0, 10);
    const aw = n => n ? `<span class=gold-t>${'★'.repeat(Math.min(n, 5))}</span>` : '–';
    const sa = seasonTrophies();
    let h = sa.length ? `<h2 class=sec>🏆 ${esc(C.season)} Season Awards</h2><div class="potws trophies n${Math.min(sa.length, 3)}">${sa.map(r => { const u = !r.Pos && USER[r.Team] && canon(USER[r.Team]) === canon(r.Player);
      return `<div><a class="potw big trophy" href="${u ? `#/coach/${encodeURIComponent(canon(r.Player))}` : plink(r.Team, r.Player)}"><span class=pwk>🏆 ${esc(r.Award)}</span>${logo(r.Team, true)}<span class=pn>${esc(r.Player)}${r.Pos ? ` <small>${esc(r.Pos)}</small>` : ''}</span><span class=pt>${esc(r.Team)}${r.Coach && !u ? ' · ' + esc(r.Coach) : ''}</span>${r['Stat Line'] ? `<span class=pl2>${esc(r['Stat Line'])}</span>` : ''}${r.Headline ? `<span class=ph>${esc(r.Headline)}</span>` : ''}</a>${r.Blurb ? `<p class=pblurb>${esc(r.Blurb)}</p>` : ''}</div>`; }).join('')}</div>` : '';
    h += `<div class=races>`;
    h += raceTable('MVP', 'Best of offense or defense, weekly awards, team wins', top('mvp'), [['g', 'G', x => x.g], ['s', 'Stat Pts', x => d1(Math.max(x.op, x.dp))], ['a', 'POTW', x => aw(x.ow + x.dw)], ['f', '👥', x => x.fo + x.fd || '–'], ['w', 'Team W', x => x.tw]], 'mvp');
    h += raceTable('Offensive Player of the Year', 'Offensive stat points + weekly Offensive awards', top('opoy'), [['g', 'G', x => x.g], ['s', 'Stat Pts', x => d1(x.op)], ['a', 'OPOW', x => aw(x.ow)], ['f', '👥', x => x.fo || '–']], 'opoy');
    h += raceTable('Defensive Player of the Year', 'Defensive stat points + weekly Defensive awards', top('dpoy'), [['g', 'G', x => x.g], ['s', 'Stat Pts', x => d1(x.dp)], ['a', 'DPOW', x => aw(x.dw)], ['f', '👥', x => x.fd || '–']], 'dpoy');
    h += raceTable('Coach of the Year', 'Wins, User of the Week awards and point margin', coy.sort((a, b) => b.pts - a.pts).slice(0, 10), [['r', 'W-L', x => `${x.w}-${x.l}`], ['n', 'Net', x => sign(x.net)], ['a', 'UOTW', x => aw(x.uo)], ['b', '📉', x => x.bu || '–']], 'coy');
    h += `</div><div class=note>Race points: stat points come from every logged box score (weights on the sheet's Award Leaders tab). A weekly Offensive or Defensive Player of the Week award adds ${RACE.potw}, a People's Choice win adds ${RACE.fan}, and for MVP every team win adds ${RACE.teamWin}. Coach of the Year: ${RACE.coyWin} per win, ${RACE.uotw} per User of the Week, ${RACE.bust} per Bust of the Week, plus ${RACE.net} per point of net margin. The race is a guide: the commissioner names the season award winners after Week 12.</div>`;
    return h;
  }
  const teamStat = (wk, t) => STATS ? STATS.team.find(r => +r.Week === wk && r.Team === t) : null;
  const recapOf = g => STATS ? STATS.recaps.find(r => +r.Week === g.wk && ((r.Away === g.a && r.Home === g.b) || (r.Away === g.b && r.Home === g.a))) : null;
  const gameOf = (wk, t) => G.find(g => g.wk === wk && (g.a === t || g.b === t));
  function passerRating(cmp, att, yds, td, int) {
    if (!att) return 0; const c = x => Math.max(0, Math.min(2.375, x));
    return (c((cmp / att - .3) * 5) + c((yds / att - 3) * .25) + c(td / att * 20) + c(2.375 - int / att * 25)) / 6 * 100;
  }
  // Add up Player Stats rows (one per player per game per category) into one line per player
  function aggregate(rows) {
    const P = {};
    rows.forEach(r => {
      const k = r.Team + '|' + r.Player, wk = +r.Week;
      const p = P[k] = P[k] || { t: r.Team, p: r.Player, wks: new Set(), cats: {}, pass: { cmp: 0, att: 0, yds: 0, td: 0, int: 0, lng: 0 }, rush: { att: 0, yds: 0, td: 0, fum: 0, btk: 0, yac: 0, r20: 0, lng: 0 }, rec: { rec: 0, yds: 0, td: 0, rac: 0, drp: 0, lng: 0 }, def: { tkl: 0, solo: 0, ast: 0, tfl: 0, sck: 0, int: 0, iyds: 0, pd: 0, ff: 0 } };
      p.wks.add(wk); const c = r.Category.toLowerCase(); p.cats[c] = (p.cats[c] || 0) + 1;
      if (/^pass/.test(c)) { const x = p.pass; x.cmp += n0(r.Comp); x.att += n0(r['Pass Att']); x.yds += n0(r['Pass Yds']); x.td += n0(r['Pass TD']); x.int += n0(r['INT Thrown']); x.lng = Math.max(x.lng, n0(r['Pass Long'])); }
      else if (/^rush/.test(c)) { const x = p.rush; x.att += n0(r['Rush Att']); x.yds += n0(r['Rush Yds']); x.td += n0(r['Rush TD']); x.fum += n0(r.Fumbles); x.btk += n0(r['Broken Tackles']); x.yac += n0(r['Rush YAC']); x.r20 += n0(r['Rush 20+']); x.lng = Math.max(x.lng, n0(r['Rush Long'])); }
      else if (/^rec/.test(c)) { const x = p.rec; x.rec += n0(r.Rec); x.yds += n0(r['Rec Yds']); x.td += n0(r['Rec TD']); x.rac += n0(r.RAC); x.drp += n0(r.Drops); x.lng = Math.max(x.lng, n0(r['Rec Long'])); }
      else if (/^def/.test(c)) { const x = p.def; x.solo += n0(r.Solo); x.ast += n0(r.Assists); x.tkl += blank(r.Tackles) ? n0(r.Solo) + n0(r.Assists) : n0(r.Tackles); x.tfl += n0(r.TFL); x.sck += n0(r.Sacks); x.int += n0(r['Def INT']); x.iyds += n0(r['INT Yds']); x.pd += n0(r['Pass Defl']); x.ff += n0(r['Forced Fum']); }
    });
    return Object.values(P).map(p => { p.g = p.wks.size; p.pos = posOf(p); return p; });
  }
  // Position: from the Positions list when known, otherwise a best guess from the stats
  const posOf = p => (STATS && STATS.pos[p.t + '|' + p.p]) || (p.cats.passing ? 'QB' : p.cats.receiving && (!p.cats.rushing || p.rec.yds >= p.rush.yds) ? 'WR' : p.cats.rushing ? 'RB' : 'DEF');
  const POS = ['QB', 'RB', 'WR', 'TE', 'DL', 'LB', 'DB'];
  const posGroup = x => /^(DE|DT|LE|RE|EDGE|DL|NT)$/.test(x) ? 'DL' : /^(LB|MLB|LOLB|ROLB|OLB|ILB|MIKE|WILL|SAM)$/.test(x) ? 'LB' : /^(CB|S|FS|SS|DB)$/.test(x) ? 'DB' : /^(HB|FB|RB)$/.test(x) ? 'RB' : x;
  const d1 = (v, k) => k ? v.toFixed(k) : String(Math.round(v * 10) / 10);
  const CATS = {
    passing: { name: 'Passing', has: p => p.pass.att > 0, def: 'yds', cols: [['cmp', 'CMP'], ['att', 'ATT'], ['pct', 'PCT', 1], ['yds', 'YDS'], ['ypa', 'Y/A', 1], ['ypg', 'YDS/G', 1], ['td', 'TD'], ['int', 'INT'], ['lng', 'LNG'], ['rtg', 'RTG', 1]],
      vals: p => { const x = p.pass; return { ...x, pct: x.att ? 100 * x.cmp / x.att : 0, ypa: x.att ? x.yds / x.att : 0, ypg: x.yds / p.g, rtg: passerRating(x.cmp, x.att, x.yds, x.td, x.int) }; } },
    rushing: { name: 'Rushing', has: p => p.rush.att > 0, def: 'yds', cols: [['att', 'ATT'], ['yds', 'YDS'], ['avg', 'AVG', 1], ['ypg', 'YDS/G', 1], ['td', 'TD'], ['lng', 'LNG'], ['r20', '20+'], ['btk', 'BTK'], ['yac', 'YAC'], ['fum', 'FUM']],
      vals: p => { const x = p.rush; return { ...x, avg: x.att ? x.yds / x.att : 0, ypg: x.yds / p.g }; } },
    receiving: { name: 'Receiving', has: p => p.rec.rec > 0 || p.cats.receiving, def: 'yds', cols: [['rec', 'REC'], ['yds', 'YDS'], ['avg', 'AVG', 1], ['ypg', 'YDS/G', 1], ['td', 'TD'], ['lng', 'LNG'], ['rac', 'RAC'], ['drp', 'DROPS']],
      vals: p => { const x = p.rec; return { ...x, avg: x.rec ? x.yds / x.rec : 0, ypg: x.yds / p.g }; } },
    defense: { name: 'Defense', has: p => !!p.cats.defense, def: 'tkl', cols: [['tkl', 'TKL'], ['solo', 'SOLO'], ['ast', 'AST'], ['tfl', 'TFL'], ['sck', 'SACK'], ['int', 'INT'], ['iyds', 'INT YDS'], ['pd', 'PD'], ['ff', 'FF']],
      vals: p => ({ ...p.def }) }
  };
  const SF = { team: '', pos: '', wk: 0, cat: 'passing', sort: {} };
  function statsPage(cat) {
    if (!STATS) return head(esc(C.season), 'Stats', ARCH ? 'Player and game stats are kept from Season 4 on.' : 'Player stats show up here as soon as the first box scores are in.');
    SF.cat = CATS[cat] || cat === 'teams' || cat === 'awards' || cat === 'race' ? cat : SF.cat || 'passing';
    const tabs = [...Object.entries(CATS).map(([k, c]) => [k, c.name]), ['teams', 'Team Stats'], ['awards', 'Weekly Awards'], ['race', 'Award Race']];
    return head(esc(C.season), 'Stats', `Player and team stats from every box score posted this season`) +
      `<div class="weeks stabs">${tabs.map(([k, n]) => `<a href="#/stats/${k}" class="${k === SF.cat ? 'on' : ''}">${n}</a>`).join('')}</div>${SF.cat === 'awards' ? potwPage() : SF.cat === 'race' ? racePage() : `<div id=statsbox>${statsBox()}</div>`}`;
  }
  function statsBox() {
    const wks = [...new Set(STATS.player.map(r => +r.Week).concat(STATS.team.map(r => +r.Week)))].sort((a, b) => a - b);
    const teams = [...new Set(STATS.player.map(r => r.Team).concat(STATS.team.map(r => r.Team)))].sort();
    const sel = (id, opts, cur) => `<select id=${id}>${opts.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const isT = SF.cat === 'teams';
    let h = `<div class=sfilters>${isT ? '' : `<label>Team ${sel('sfteam', [['', 'All teams'], ...teams.map(t => [t, t])], SF.team)}</label>`}<label>Week ${sel('sfwk', [[0, 'Season'], ...wks.map(w => [w, 'Week ' + w])], SF.wk)}</label>`
      + (isT ? '' : `<div class=chips><span>Position</span>${['', ...POS].map(p => `<button data-pos="${p}" class="${SF.pos === p ? 'on' : ''}">${p || 'All'}</button>`).join('')}</div>`) + '</div>';
    if (isT) return h + teamStatsTable();
    const c = CATS[SF.cat];
    let ps = aggregate(STATS.player.filter(r => !SF.wk || +r.Week === SF.wk)).filter(c.has);
    if (SF.team) ps = ps.filter(p => p.t === SF.team);
    if (SF.pos) ps = ps.filter(p => posGroup(p.pos) === SF.pos);
    const s = SF.sort[SF.cat] || { k: c.def, asc: false };
    const rows = ps.map(p => ({ p, v: c.vals(p) }));
    rows.sort((a, b) => s.k === 'name' ? a.p.p.localeCompare(b.p.p) * (s.asc ? 1 : -1) : s.k === 'g' ? (a.p.g - b.p.g) * (s.asc ? 1 : -1) : ((a.v[s.k] || 0) - (b.v[s.k] || 0)) * (s.asc ? 1 : -1) || (b.v[c.def] - a.v[c.def]));
    const th = (k, l, cls) => `<th data-k="${k}" class="srt${cls ? ' ' + cls : ''}${s.k === k ? ' on' : ''}">${l}${s.k === k ? (s.asc ? ' ▲' : ' ▼') : ''}</th>`;
    h += `<div class="card gl tblwrap"><table class="tbl stbl"><thead><tr><th>#</th>${th('name', 'Player', 'l sticky')}<th class=l>Pos</th><th class=l>Team</th>${th('g', 'G')}${c.cols.map(([k, l]) => th(k, l)).join('')}</tr></thead><tbody>`
      + (rows.map(({ p, v }, i) => `<tr><td class=rk>${i + 1}</td><td class="l sticky"><a class=pl href="${plink(p.t, p.p)}"><b>${esc(p.p)}</b></a></td><td class="l posc">${esc(p.pos)}</td><td class=l><a class=tl href="${tlink(p.t)}">${logo(p.t)} <span class=tn>${esc(p.t)}</span></a></td><td>${p.g}</td>${c.cols.map(([k, , dec]) => `<td class="${k === s.k ? 'big' : ''}">${dec ? (v[k] || 0).toFixed(dec) : d1(v[k] || 0)}</td>`).join('')}</tr>`).join('')
      || `<tr><td colspan=${5 + c.cols.length} class=l><div class=loading>No players match these filters yet.</div></td></tr>`) + '</tbody></table></div>';
    return h + `<div class=note>Click a column to sort. Totals cover every game with a posted box score${SF.wk ? '' : ' this season'}. Some early games only have part of the box score.</div>`;
  }
  function teamTotals(rows) {
    const T = {};
    rows.forEach(r => {
      const t = T[r.Team] = T[r.Team] || { t: r.Team, g: 0, pts: 0, yds: 0, pyds: 0, ryds: 0, fd: 0, c3: 0, a3: 0, rzt: 0, rza: 0, to: 0, tom: 0, ya: 0, pa: 0, gA: 0 };
      t.g++; t.pts += n0(r.Final); t.yds += n0(r['Total Offense']); t.pyds += n0(r['Pass Yds']); t.ryds += n0(r['Rush Yds']); t.fd += n0(r['First Downs']);
      t.c3 += n0(r['3rd Conv']); t.a3 += n0(r['3rd Att']); t.rzt += n0(r['RZ TD']); t.rza += n0(r['RZ Att']); t.to += n0(r.Turnovers); t.tom += n0(r['TO Margin']);
      const o = rows.find(x => x.Week === r.Week && x.Team === r.Opponent); if (o) { t.ya += n0(o['Total Offense']); t.pa += n0(o.Final); t.gA++; }
    });
    return Object.values(T);
  }
  function teamStatsTable() {
    const rows = teamTotals(STATS.team.filter(r => !SF.wk || +r.Week === SF.wk));
    const cols = [['ppg', 'PTS/G', 1], ['ypg', 'YDS/G', 1], ['pypg', 'PASS/G', 1], ['rypg', 'RUSH/G', 1], ['fdpg', '1ST/G', 1], ['p3', '3RD %', 0], ['rz', 'RZ TD %', 0], ['to', 'TO', 0], ['tom', 'TO +/-', 0], ['yapg', 'YDS ALW/G', 1], ['papg', 'PTS ALW/G', 1]];
    const V = t => ({ ppg: t.pts / t.g, ypg: t.yds / t.g, pypg: t.pyds / t.g, rypg: t.ryds / t.g, fdpg: t.fd / t.g, p3: t.a3 ? 100 * t.c3 / t.a3 : 0, rz: t.rza ? 100 * t.rzt / t.rza : 0, to: t.to, tom: t.tom, yapg: t.gA ? t.ya / t.gA : 0, papg: t.gA ? t.pa / t.gA : 0 });
    const s = SF.sort.teams || { k: 'ypg', asc: false };
    const R = rows.map(t => ({ t, v: V(t) })).sort((a, b) => ((a.v[s.k] || 0) - (b.v[s.k] || 0)) * (s.asc ? 1 : -1));
    const th = (k, l) => `<th data-k="${k}" class="srt${s.k === k ? ' on' : ''}">${l}${s.k === k ? (s.asc ? ' ▲' : ' ▼') : ''}</th>`;
    return `<div class="card gl tblwrap"><table class="tbl stbl"><thead><tr><th>#</th><th class="l sticky">Team</th><th>G</th>${cols.map(([k, l]) => th(k, l)).join('')}</tr></thead><tbody>`
      + R.map(({ t, v }, i) => `<tr><td class=rk>${i + 1}</td><td class="l sticky"><a class=tl href="${tlink(t.t)}">${logo(t.t)} <b>${esc(t.t)}</b></a></td><td>${t.g}</td>${cols.map(([k, , dec]) => `<td class="${k === s.k ? 'big' : ''}">${k === 'tom' ? sign(v[k]) : (k === 'p3' && !t.a3) || (k === 'rz' && !t.rza) ? '–' : v[k].toFixed(dec)}</td>`).join('')}</tr>`).join('')
      + '</tbody></table></div><div class=note>Per-game averages from every posted box score. Click a column to sort.</div>';
  }
  function bindStats() {
    const box = document.getElementById('statsbox'); if (!box) return;
    const redraw = () => { box.innerHTML = statsBox(); box.querySelectorAll('a[href^="#/"]').forEach(a => a.setAttribute('href', withSeason(a.getAttribute('href')))); bindStats(); };
    const t = document.getElementById('sfteam'); if (t) t.onchange = () => { SF.team = t.value; redraw(); };
    const w = document.getElementById('sfwk'); if (w) w.onchange = () => { SF.wk = +w.value; redraw(); };
    box.querySelectorAll('[data-pos]').forEach(b => b.onclick = () => { SF.pos = b.dataset.pos; redraw(); });
    box.querySelectorAll('th[data-k]').forEach(th => th.onclick = () => { const k = th.dataset.k, cur = SF.sort[SF.cat] || { k: SF.cat === 'teams' ? 'ypg' : CATS[SF.cat].def, asc: false };
      SF.sort[SF.cat] = cur.k === k ? { k, asc: !cur.asc } : { k, asc: k === 'name' }; redraw(); });
  }
  // Box score tables for one game: one table per category, both teams together
  function boxTables(rows, teams) {
    const ps = aggregate(rows);
    return Object.entries(CATS).map(([k, c]) => {
      const list = ps.filter(c.has).map(p => ({ p, v: c.vals(p) })).sort((a, b) => teams.indexOf(a.p.t) - teams.indexOf(b.p.t) || b.v[c.def] - a.v[c.def]);
      if (!list.length) return '';
      const cols = c.cols.filter(([x]) => x !== 'ypg');
      return `<h3 class=bxh>${c.name}</h3><div class="card gl tblwrap"><table class="tbl stbl"><thead><tr><th class="l sticky">Player</th><th class=l>Team</th>${cols.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>`
        + list.map(({ p, v }) => `<tr><td class="l sticky"><a class=pl href="${plink(p.t, p.p)}"><b>${esc(p.p)}</b></a> <span class=small>${esc(p.pos)}</span></td><td class=l>${logo(p.t)}</td>${cols.map(([x, , dec]) => `<td class="${x === c.def ? 'big' : ''}">${dec ? (v[x] || 0).toFixed(dec) : d1(v[x] || 0)}</td>`).join('')}</tr>`).join('') + '</tbody></table></div>';
    }).join('');
  }
  function topPerformers(rows, t) {
    const ps = aggregate(rows.filter(r => r.Team === t)), best = (f, s) => ps.filter(p => f(p) > 0).sort((a, b) => f(b) - f(a))[0];
    const out = [], q = best(p => p.pass.att), r = best(p => p.rush.yds), w = best(p => p.rec.yds), d = best(p => p.def.tkl + 3 * p.def.sck + 4 * p.def.int);
    if (q) out.push(['Passing', q, `${q.pass.cmp}/${q.pass.att}, ${q.pass.yds} yds, ${q.pass.td} TD, ${q.pass.int} INT`]);
    if (r) out.push(['Rushing', r, `${r.rush.att} car, ${r.rush.yds} yds, ${r.rush.td} TD`]);
    if (w) out.push(['Receiving', w, `${w.rec.rec} rec, ${w.rec.yds} yds, ${w.rec.td} TD`]);
    if (d) out.push(['Defense', d, `${d.def.tkl} tkl${d.def.sck ? `, ${d1(d.def.sck)} sack` : ''}${d.def.int ? `, ${d.def.int} INT` : ''}`]);
    return out;
  }
  function gamePage(wk, slug) {
    const [a, b] = String(slug || '').split('-at-');
    const g = G.find(x => x.wk === wk && x.a === a && x.b === b) || gameOf(wk, a);
    if (!g) return head('Games', 'Game not found', `<a href="#/schedule">Back to the schedule ›</a>`);
    const A = teamStat(g.wk, g.a), B = teamStat(g.wk, g.b), rc = recapOf(g), Tb = table(g.wk - 1);
    const rows = STATS ? STATS.player.filter(r => +r.Week === g.wk && (r.Team === g.a || r.Team === g.b)) : [];
    const side = (t, s, rec) => `<a class="gside${g.final && g.win === t ? ' w' : g.final ? ' l' : ''}" href="${tlink(t)}">${logo(t, true)}<div class=gn>${esc(t)}</div><div class=gu>${esc(USER[t] || '')} · ${rec}</div><div class=gs>${g.final ? s : ''}</div></a>`;
    let h = `<div class=eyebrow>${esc(C.season)} · Week ${g.wk}</div><div class="gbox card gl">${side(g.a, g.sa, recAt(Tb, g.a))}<div class=gmid><b>${g.final ? 'Final' : g.unplayed ? 'Not played' : 'Upcoming'}</b>${typePill(g)}<span>${esc(g.a)} at ${esc(g.b)}</span></div>${side(g.b, g.sb, recAt(Tb, g.b))}</div>`;
    const GL = gameLine(g); if (GL) h += `<div class="game gpline">${lineStrip(g, GL, true)}</div>`;
    const pk = pkGames().find(x => x.wk === g.wk && x.away === g.a && x.home === g.b), pkn = pk ? Object.values(pk.picks || {}) : [];
    if (pkn.length) { const na = pkn.filter(t => t === g.a).length; h += `<div class=note>Pick’em: <b>${na}</b> on ${pkSide(pk, g.a)}, <b>${pkn.length - na}</b> on ${pkSide(pk, g.b)}${pkCover(pk) ? ` · ${pkCover(pk) === 'push' ? 'push' : esc(pkCover(pk)) + ' covered'}` : ''}. <a href="#/pickem/${g.wk}">Week ${g.wk} picks ›</a></div>`; }
    const RV = rivalryBlock(g);
    if (A || B) {
      const q = ['Q1', 'Q2', 'Q3', 'Q4'], ot = [A, B].some(r => r && n0(r.OT));
      const line = (t, r, s) => `<tr><td class=l>${logo(t)} <b>${esc(t)}</b></td>${q.map(k => `<td>${r && !blank(r[k]) ? r[k] : '–'}</td>`).join('')}${ot ? `<td>${r ? n0(r.OT) : '–'}</td>` : ''}<td class=big>${s ?? ''}</td></tr>`;
      h += `<div class="card gl tblwrap lines"><table class=tbl><thead><tr><th class=l>Team</th><th>1</th><th>2</th><th>3</th><th>4</th>${ot ? '<th>OT</th>' : ''}<th>T</th></tr></thead><tbody>${line(g.a, A, g.sa)}${line(g.b, B, g.sb)}</tbody></table></div>`;
    }
    const clips = HL.filter(c => c.season === SEASON && +c.week === g.wk && (c.teams || []).some(t => t === g.a || t === g.b));
    if (clips.length) h += `<h2 class=sec>Highlights</h2><div class=hlgrid>${clips.map(c => `<figure class="hl card gl"><video controls playsinline preload=none src="${esc(c.file)}"${c.poster ? ` poster="${esc(c.poster)}"` : ''}></video><figcaption>${(c.teams || []).filter(t => t === g.a || t === g.b).map(t => logo(t)).join('')}<span>${esc(c.caption || ((c.teams || []).filter(t => t === g.a || t === g.b).join(' / ') + ' highlight'))}</span>${c.seconds ? `<small>0:${String(Math.round(c.seconds)).padStart(2, '0')}</small>` : ''}</figcaption></figure>`).join('')}</div>`;
    if (rc) h += `<div class="card gl article grecap"><div class=eyebrow>Game Recap</div>${rc.Headline ? `<h2 class=rh>${esc(rc.Headline)}</h2>` : ''}${byline(REPORTER(), rc['Written At'])}${String(rc.Recap || '').split(/\n+/).filter(x => x.trim()).map(x => `<p>${esc(x)}</p>`).join('')}</div>`;
    h += RV;
    const tp = [g.a, g.b].map(t => [t, topPerformers(rows, t)]).filter(([, l]) => l.length);
    if (tp.length) h += `<h2 class=sec>Top Performers</h2><div class=tperf>${tp.map(([t, l]) => `<div class="card gl"><div class=tph>${logo(t)} <b>${esc(t)}</b></div>${l.map(([k, p, s]) => `<a class=tpr href="${plink(p.t, p.p)}"><small>${k}</small><b>${esc(p.p)}</b><span>${s}</span></a>`).join('')}</div>`).join('')}</div>`;
    if (A || B) {
      const v = (r, k) => r && !blank(r[k]) ? r[k] : '–';
      const pair = (r, x, y, j) => r && !blank(r[x]) && !blank(r[y]) ? `${r[x]}${j || ' of '}${r[y]}` : '–';
      const pct = (r, x, y) => r && n0(r[y]) ? ` (${Math.round(100 * n0(r[x]) / n0(r[y]))}%)` : '';
      const S = [['Total Yards', r => v(r, 'Total Offense')], ['First Downs', r => v(r, 'First Downs')], ['Plays', r => v(r, 'Plays')], ['Yards per Play', r => v(r, 'Yds/Play')],
        ['Rushing', r => r && !blank(r['Rush Att']) ? `${r['Rush Att']} for ${r['Rush Yds']}` : '–'], ['Yards per Rush', r => v(r, 'Yds/Rush')], ['Rushing TDs', r => v(r, 'Rush TD')],
        ['Passing', r => r && !blank(r.Comp) ? `${r.Comp}/${r['Pass Att']}, ${r['Pass Yds']} yds` : '–'], ['Yards per Pass', r => v(r, 'Yds/Pass')], ['Passing TDs', r => v(r, 'Pass TD')],
        ['3rd Down', r => pair(r, '3rd Conv', '3rd Att') + pct(r, '3rd Conv', '3rd Att')], ['4th Down', r => pair(r, '4th Conv', '4th Att')], ['Red Zone TDs', r => pair(r, 'RZ TD', 'RZ Att')],
        ['Turnovers', r => v(r, 'Turnovers')], ['Fumbles Lost', r => v(r, 'Fumbles Lost')], ['Interceptions Thrown', r => v(r, 'INTs')], ['Penalties', r => pair(r, 'Penalties', 'Penalty Yds', ' for ') + (r && !blank(r['Penalty Yds']) ? ' yds' : '')],
        ['Return Yards', r => r && !blank(r['KR Yds']) ? n0(r['KR Yds']) + n0(r['PR Yds']) : '–'], ['Punt Average', r => v(r, 'Punt Avg')], ['Possession', r => v(r, 'Possession')]]
        .filter(([, f]) => f(A) !== '–' || f(B) !== '–');
      h += `<h2 class=sec>Team Stats</h2><div class="card gl tblwrap"><table class="tbl tcomp"><thead><tr><th class=l>${logo(g.a)} ${esc(g.a)}</th><th class=c></th><th>${esc(g.b)} ${logo(g.b)}</th></tr></thead><tbody>${S.map(([k, f]) => `<tr><td class="l big">${f(A)}</td><td class=c>${k}</td><td class=big>${f(B)}</td></tr>`).join('')}</tbody></table></div>`;
    }
    if (rows.length) h += `<h2 class=sec>Player Stats</h2>` + boxTables(rows, [g.a, g.b]);
    const missing = [g.a, g.b].filter(t => !rows.some(r => r.Team === t));
    const partial = [A, B].some(r => r && blank(r.Turnovers));
    if (!A && !B && !rows.length) h += `<div class="card loading">${g.final ? 'The box score for this game hasn\'t been posted yet.' : g.unplayed ? 'This game was not played. It has no result and no stats, and it doesn\'t count in the standings, records or coach ratings. It goes down as a missed game for both coaches.' : 'This game hasn\'t been played yet.'}</div>`;
    else if (missing.length || partial) h += `<div class=note>${partial ? 'Part of the team box score for this game hasn\'t been posted yet. ' : ''}${missing.length && rows.length ? `No player stats posted yet for the ${missing.map(esc).join(' or ')}.` : ''}</div>`;
    return h + `<p class=note><a href="#/schedule/${g.wk}">‹ Week ${g.wk} schedule</a></p>`;
  }
  function playerPage(t, name) {
    const rows = STATS ? STATS.player.filter(r => r.Team === t && r.Player === name) : [];
    if (!rows.length) return head('Stats', 'Player not found', `<a href="#/stats">Back to stats ›</a>`);
    const p = aggregate(rows)[0];
    let h = `<div class=thero>${logo(t, true)}<div><div class=eyebrow>${esc(C.season)} · ${esc(p.pos)}</div><div class=n>${esc(name)}</div><div class=u><a href="${tlink(t)}"><b>${esc(t)}</b></a> · Coach <b>${clink(USER[t] || '')}</b> · ${p.g} game${p.g === 1 ? '' : 's'}</div></div></div>`;
    const aw = potwList().filter(r => /^(off|def|fanoff|fandef)$/.test(r.kind) && r.Team === t && r.Player === name).sort((a, b) => a.wk - b.wk);
    const sw = seasonTrophies().filter(r => r.Team === t && r.Player === name);
    if (aw.length || sw.length) h += `<div class=pbadges>${sw.map(r => `<span class="pill p-cl">🏆 ${esc(C.season)} ${esc(r.Award)}</span>`).join('')}${aw.map(r => `<span class="pill ${/^fan/.test(r.kind) ? 'p-fan' : 'p-cl'}">${AWI[r.kind]} Week ${r.wk} ${confTag(r)}${AWN[r.kind]}${/^fan/.test(r.kind) ? '' : ' of the Week'}</span>`).join('')}</div>`;
    const st = [];
    if (p.pass.att) st.push(['Pass Yards', p.pass.yds], ['Pass TD', p.pass.td], ['INT', p.pass.int], ['Rating', passerRating(p.pass.cmp, p.pass.att, p.pass.yds, p.pass.td, p.pass.int).toFixed(1)]);
    if (p.rush.att) st.push(['Rush Yards', p.rush.yds], ['Rush TD', p.rush.td], ['Yds / Carry', (p.rush.yds / p.rush.att).toFixed(1)]);
    if (p.cats.receiving) st.push(['Receptions', p.rec.rec], ['Rec Yards', p.rec.yds], ['Rec TD', p.rec.td]);
    if (p.cats.defense) st.push(['Tackles', p.def.tkl], ['Sacks', d1(p.def.sck)], ['INT', p.def.int], ['Pass Defl', p.def.pd]);
    h += '<div class=statrow>' + st.map(([k, v]) => `<div class=stat><div class=v>${v}</div><div class=k>${k}</div></div>`).join('') + '</div>';
    h += `<h2 class=sec>Game Log</h2>`;
    Object.entries(CATS).forEach(([k, c]) => {
      const wks = [...new Set(rows.filter(r => r.Category.toLowerCase() === k).map(r => +r.Week))].sort((a, b) => a - b);
      if (!wks.length) return;
      const cols = c.cols.filter(([x]) => x !== 'ypg');
      h += `<h3 class=bxh>${c.name}</h3><div class="card gl tblwrap"><table class="tbl stbl"><thead><tr><th>Wk</th><th class=l>Opponent</th><th class=l>Result</th>${cols.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>` + wks.map(w => {
        const q = aggregate(rows.filter(r => +r.Week === w))[0], v = c.vals(q), g = gameOf(w, t), opp = g ? (g.a === t ? g.b : g.a) : (rows.find(r => +r.Week === w) || {}).Opponent;
        const res = g && g.final ? `<a href="${glink(g)}" class=reslink><span class=${g.win === t ? 'pos' : 'neg'}>${g.win === t ? 'W' : 'L'}</span> ${g.a === t ? g.sa + '-' + g.sb : g.sb + '-' + g.sa}</a>` : '';
        return `<tr><td>${w}</td><td class=l>${g && g.a === t ? '@ ' : 'vs '}${logo(opp)} ${esc(opp || '')}</td><td class=l>${res}</td>${cols.map(([x, , dec]) => `<td>${dec ? (v[x] || 0).toFixed(dec) : d1(v[x] || 0)}</td>`).join('')}</tr>`;
      }).join('') + '</tbody></table></div>';
    });
    return h + `<p class=note><a href="#/stats">‹ All stats</a></p>`;
  }

  /* ---------- seasons ---------- */
  const CACHE = {};
  const snapshot = () => ({ C, ARCH, STAND, G, USER, TEAMS, SOURCE, OW, PO, ARTICLES, SEASON, STATS });
  const restore = x => ({ C, ARCH, STAND, G, USER, TEAMS, SOURCE, OW, PO, ARTICLES, SEASON, STATS } = x);
  let ALL_ARTICLES = null;
  async function loadSeason(id, quiet) {
    if (CACHE[id]) { restore(CACHE[id]); return; }
    const s = SEASONS.find(x => x.id === id) || SEASONS[0];
    SEASON = s.id; C = Object.assign({ ineligible: [], weeks: 10, regularSeasonWeeks: 10, playoffSpots: 8 }, L, s, { season: s.name });
    C.ineligible = [...(s.ineligible || [])];
    G = []; USER = {}; TEAMS = []; OW = {}; PO = null; ARCH = null; STAND = null; SOURCE = 'live'; STATS = null;
    if (s.archive) { await loadArchive(); if (ARCH.weekCount) C.weeks = C.regularSeasonWeeks = ARCH.weekCount; if (ARCH.seeds) C.playoffSpots = ARCH.seeds.length; else C.playoffSpots = 0; }
    else { C.sheetId = sheetIdOf(s.sheet || s.sheetId); try { await loadLive(); } catch (e) { console.warn('Live sheet unavailable, using backup', e); G = []; USER = {}; OW = {}; PO = null; if (C.fallback) await loadFallback(); } }
    TEAMS = [...new Set([...G.flatMap(g => [g.a, g.b]), ...(STAND || []).map(x => x.team)])].sort();
    if (PO) { C.ineligible = [...new Set([...(C.ineligible || []), ...PO.ineligible.filter(t => TEAMS.includes(t))])];
      PO.rounds.forEach(r => r.games.forEach(g => { if (g[1]) USER[String(g[0]).trim()] = USER[String(g[0]).trim()] || String(g[1]).trim(); if (g[4]) USER[String(g[3]).trim()] = USER[String(g[3]).trim()] || String(g[4]).trim(); })); }
    if (!ALL_ARTICLES) {
      try {
        const list = await fetch('data/articles.json', { cache: 'no-store' }).then(r => r.json());
        ALL_ARTICLES = (await Promise.all(list.map(async a => {
          const text = await fetch(a.file, { cache: 'no-store' }).then(r => r.text());
          const title = (text.match(/^# (.+)$/m) || [, 'Week ' + a.week])[1].replace(/^Week \d+:\s*/, '');
          const blurb = (text.split('\n').find(l => l.trim() && !/^[#*!|-]/.test(l.trim())) || '').replace(/\*\*|__/g, '').slice(0, 220);
          return { season: CURRENT, ...a, text, title, blurb: blurb.length >= 220 ? blurb + '…' : blurb };
        }))).sort((a, b) => b.week - a.week);
      } catch (e) { ALL_ARTICLES = []; }
    }
    ARTICLES = ALL_ARTICLES.filter(a => a.season === SEASON);
    Object.keys(USER).forEach(k => USER[k] = canon(USER[k]));
    CACHE[SEASON] = snapshot();
  }


  /* ---------- Pick'em (Discord polls against the spread; picks come from data/pickem.json, written by the bot) ---------- */
  let PK = null;
  // Graded against the line posted in the poll (pk.fav / pk.spread), not today's model, so a late score can't move it.
  function pkCover(pk) {
    const g = G.find(x => x.wk === pk.wk && x.a === pk.away && x.b === pk.home);
    if (!g || !g.final || g.unplayed || /forfeit/i.test(g.type || '') || g.sa === null || g.sb === null) return null;
    if (!pk.fav) return g.sa === g.sb ? 'push' : g.sa > g.sb ? g.a : g.b;
    const m = pk.fav === g.a ? g.sa - g.sb : g.sb - g.sa;
    return m === pk.spread ? 'push' : m > pk.spread ? pk.fav : pk.fav === g.a ? g.b : g.a;
  }
  const pkGames = () => PK && PK.season === SEASON ? PK.games || [] : [];
  const pkSide = (pk, t) => !pk.fav ? `${esc(t)} PK` : `${esc(t)} ${t === pk.fav ? '−' : '+'}${pk.spread}`;
  function pkTable(games) {
    const T = {};
    games.forEach(pk => { const c = pkCover(pk); if (!c) return; Object.entries(pk.picks || {}).forEach(([u, t]) => {
      const r = T[u] = T[u] || { u, w: 0, l: 0, p: 0 }; r[c === 'push' ? 'p' : c === t ? 'w' : 'l']++; }); });
    return Object.values(T).sort((a, b) => b.w - a.w || (b.w / Math.max(1, b.w + b.l)) - (a.w / Math.max(1, a.w + a.l)) || a.l - b.l);
  }
  const pkName = u => { const p = (PK.players || {})[u] || {}; return p.team && USER[p.team] && canon(USER[p.team]) === canon(p.name) ? clink(p.name) : `<b>${esc(p.name || 'Unknown')}</b>`; };
  const pkTeam = u => { const p = (PK.players || {})[u] || {}; return p.team ? logo(p.team) : ''; };
  async function pickemPage(w) {
    await careers().catch(() => null);
    const all = pkGames(), wks = [...new Set(all.map(g => g.wk))].sort((a, b) => a - b);
    let h = head(esc(C.season), 'Pick’em', 'Pick every game against the spread in the <b>#pick-em</b> polls on the league Discord');
    if (!all.length) return h + `<div class="card loading">Pick’em kicks off when the next week opens. One poll per game goes up in #pick-em on Discord.</div>` + PK_HELP;
    const T = pkTable(all), last = wks[wks.length - 1];
    w = wks.includes(w) ? w : last;
    const W = pkTable(all.filter(g => g.wk === w)), wrec = Object.fromEntries(W.map(r => [r.u, r]));
    h += `<h2 class=sec>Season Leaderboard</h2>`;
    h += T.length ? `<div class="card gl tblwrap"><table class="tbl lb"><thead><tr><th>#</th><th class=l>Player</th><th>W-L-P</th><th>Win %</th><th title="Record in week ${w}">Wk ${w}</th></tr></thead><tbody>${T.map((r, i) => {
      const k = wrec[r.u]; return `<tr class="${i < 3 ? 'in' : ''}"><td class=rk>${i + 1}</td><td class=l>${pkTeam(r.u)} ${pkName(r.u)}</td><td class=big>${r.w}-${r.l}${r.p ? '-' + r.p : ''}</td><td>${pct3(r.w, r.w + r.l)}</td><td>${k ? `${k.w}-${k.l}${k.p ? '-' + k.p : ''}` : '–'}</td></tr>`; }).join('')}</tbody></table></div>`
      : `<div class="card loading">No games graded yet. The leaderboard fills in as results come in.</div>`;
    h += `<h2 class=sec>Week ${w} Picks</h2><div class=weeks>${wks.map(k => `<a href="#/pickem/${k}" class="${k === w ? 'on' : ''}">${k}</a>`).join('')}</div><div class="pkgames">`;
    all.filter(g => g.wk === w).forEach(pk => {
      const c = pkCover(pk), ps = Object.entries(pk.picks || {}), na = ps.filter(([, t]) => t === pk.away).length, n = ps.length, pa = n ? Math.round(100 * na / n) : 50;
      const g = G.find(x => x.wk === pk.wk && x.a === pk.away && x.b === pk.home);
      const res = g && g.final ? `${esc(g.a)} ${g.sa}, ${esc(g.b)} ${g.sb} · ${c === 'push' ? 'Push' : c ? esc(c) + ' covered' : 'No contest'}` : g && g.unplayed ? 'Not played · picks don’t count' : pk.status === 'open' ? 'Picks open' : 'Locked';
      const who = t => ps.filter(([, x]) => x === t).map(([u]) => `<span class="pkn${c && c !== 'push' ? c === t ? ' w' : ' l' : ''}">${esc(((PK.players || {})[u] || {}).name || '?')}</span>`).join('') || '<span class=pkn>–</span>';
      h += `<div class="card gl pkg"><a class=pkh href="${g ? glink(g) : '#/schedule/' + pk.wk}"><span>${logo(pk.away)} ${pkSide(pk, pk.away)}</span><small>at</small><span>${logo(pk.home)} ${pkSide(pk, pk.home)}</span></a>
        <div class=pkbar title="${na} on ${esc(pk.away)}, ${n - na} on ${esc(pk.home)}"><i style="width:${pa}%"></i></div><div class=pkct><span>${na} pick${na === 1 ? '' : 's'}</span><span>${n - na} pick${n - na === 1 ? '' : 's'}</span></div>
        <div class=pkwho><div>${who(pk.away)}</div><div>${who(pk.home)}</div></div><div class=pkres>${res}</div></div>`;
    });
    return h + `</div>` + PK_HELP;
  }
  const PK_HELP = `<details class="card gl rhelp lhelp"><summary>How Pick’em works</summary><ul>
    <li><b>Where.</b> When a week opens, the league bot posts one poll per game in <b>#pick-em</b> on Discord. Tap the side you like.</li>
    <li><b>Against the spread.</b> Each poll uses the game’s pregame spread from this site. Your side has to cover: the favorite must win by more than the spread, the underdog must win or lose by less. Landing exactly on the number is a push.</li>
    <li><b>Locks.</b> A game locks as soon as its result is posted. The bot checks picks about once an hour and only counts a pick it saw before the result came in, so pick early. Changing your vote after the last check doesn’t count either.</li>
    <li><b>Your own game.</b> Coaches can’t pick their own game. That vote is ignored.</li>
    <li><b>No contest.</b> Unplayed and forfeited games don’t count for anyone.</li>
    <li><b>Standings.</b> Ranked by wins, then win % (pushes don’t count either way).</li></ul></details>`;
  /* ---------- router ---------- */
  function parseHash() {
    let segs = (location.hash || '#/').replace(/^#\/?/, '').split('/').map(decodeURIComponent);
    let sid = CURRENT;
    if (SEASONS.some(s => s.id === segs[0])) sid = segs.shift();
    return { sid, page: segs[0] || '', arg: segs[1], rest: segs.slice(1) };
  }
  const withSeason = href => SEASON === CURRENT || !/^#\//.test(href) || SEASONS.some(s => href.startsWith('#/' + s.id + '/') || href === '#/' + s.id) ? href : '#/' + SEASON + href.slice(1);
  let LAST_SYNC = null;
  async function route(keepScroll) {
    if (CAREERS_P) await CAREERS_P.catch(() => {});
    const { sid, page, arg } = parseHash();
    if (sid !== SEASON || !CACHE[sid]) { $app.innerHTML = '<div class=loading><span class=spin></span>Loading ' + esc((SEASONS.find(s => s.id === sid) || {}).name || '') + '</div>'; await loadSeason(sid); }
    else restore(CACHE[sid]);
    chrome();
    document.querySelectorAll('nav a').forEach(a => { const p = a.dataset.p; a.classList.toggle('on', p === page || (p === 'schedule' && page === 'scores')); a.href = withSeason('#/' + p); a.hidden = (p === 'news' && !ARTICLES.length && SEASON !== CURRENT) || (p === 'stats' && !STATS) || (p === 'pickem' && !pkGames().length && SEASON !== CURRENT); });
    const views = { '': () => ARCH ? archiveHome() : home(), scores: () => scores(+arg), standings, power: standings, schedule: () => scores(+arg), playoffs, news: () => news(arg), teams, team: () => team(arg), history, coaches: coachesPage, coach: () => coachPage(arg), stats: () => statsPage(arg), game: async () => { await careers().catch(() => null); return gamePage(+arg, parseHash().rest[1]); }, player: () => playerPage(arg, parseHash().rest[1]), pickem: () => pickemPage(+arg) };
    const warn = SOURCE === 'live' || SOURCE === 'archive' ? '' : `<div class=warn>Showing the backup copy of the league data (${esc(SOURCE.replace(/.*\(|\)/g, ''))}). The live sheet couldn't be reached.</div>`;
    const arch = ARCH ? `<div class=archbar><span>You're viewing the <b>${esc(C.season)}</b> archive (${esc(C.game || '')}).</span> <a href="#/${CURRENT}/">Back to ${esc(SEASONS[0].name)} ›</a></div>` : '';
    $app.innerHTML = arch + warn + await (views[page] || views[''])();
    $app.querySelectorAll('a[href^="#/"]').forEach(a => a.setAttribute('href', withSeason(a.getAttribute('href'))));
    if (keepScroll !== true) window.scrollTo(0, 0);
    if (document.getElementById('draftlive')) loadDraft().then(fillDraft);
    if (document.getElementById('statsbox')) bindStats();
    if (document.getElementById('hubcoaches')) fillHubCoaches();
  }
  function chrome() {
    const sel = document.getElementById('seasonSel');
    if (sel && !sel.options.length) {
      SEASONS.forEach(s => sel.add(new Option(`${s.name}${s.archive ? '' : ' · ' + (s.game || '')}`, s.id)));
      sel.onchange = () => { const { page, arg } = parseHash(); location.hash = '#/' + sel.value + '/' + (page === 'team' || page === 'news' ? '' : page) + (arg && page !== 'team' && page !== 'news' ? '/' + arg : ''); };
    }
    if (sel) sel.value = SEASON;
    const st = document.getElementById('status');
    st.textContent = SOURCE === 'live' ? 'Live' + (LAST_SYNC ? ' · updated ' + LAST_SYNC.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '') : SOURCE === 'archive' ? 'Archive' : 'Backup data'; st.classList.toggle('live', SOURCE === 'live');
    document.querySelector('.brand').setAttribute('href', withSeason('#/'));
    const tk = document.getElementById('ticker'); if (G.length) { ticker(); tk.hidden = false; tk.querySelectorAll('a').forEach(a => a.setAttribute('href', withSeason(a.getAttribute('href')))); } else { tk.innerHTML = ''; tk.hidden = true; }
  }

  async function init() {
    try { BIOS = await fetch('data/coach-bios.json', { cache: 'no-store' }).then(r => r.json()); } catch (e) { BIOS = null; }
    try { PRE = await fetch('data/preseason.json', { cache: 'no-store' }).then(r => r.json()); } catch (e) { PRE = null; }
    try { SUM = await fetch('data/team-summaries.json', { cache: 'no-store' }).then(r => r.json()); } catch (e) { SUM = null; }
    try { HL = (await fetch('data/highlights.json', { cache: 'no-store' }).then(r => r.json())).clips || []; } catch (e) { HL = []; }
    try { LOCKED = await fetch('data/locked-lines.json', { cache: 'no-store' }).then(r => r.json()); } catch (e) { LOCKED = null; }
    try { PK = await fetch('data/pickem.json', { cache: 'no-store' }).then(r => r.json()); } catch (e) { PK = null; }
    if (L.adminUrl) { const a = document.getElementById('admin'); a.href = L.adminUrl; a.hidden = false; }
    window.addEventListener('hashchange', () => route());
    await route();
    if (CAREERS_P) await CAREERS_P.catch(() => {});
    if (CACHE[CURRENT] && CACHE[CURRENT].SOURCE === 'live') LAST_SYNC = new Date(), chrome();
    // Live refresh: re-read the sheet every minute and redraw if any score changed
    const sig = d => JSON.stringify([d.G, d.PO, d.USER, d.OW, d.STATS]);
    let busy = false;
    const refresh = async () => {
      if (!document.hidden && document.getElementById('draftlive')) loadDraft().then(ch => { if (ch) fillDraft(); });
      if (busy || document.hidden || !CACHE[CURRENT] || CACHE[CURRENT].SOURCE !== 'live') return;
      busy = true;
      if (CAREERS_P) await CAREERS_P.catch(() => {});
      try {
        const old = CACHE[CURRENT], cur = snapshot();
        delete CACHE[CURRENT];
        await loadSeason(CURRENT, true);
        const fresh = snapshot();
        if (fresh.SOURCE !== 'live') { CACHE[CURRENT] = old; restore(cur); return; }
        LAST_SYNC = new Date();
        restore(cur);
        if (sig(fresh) !== sig(old)) { CAREERS = null; await route(true); } else if (SEASON === CURRENT) chrome();
      } catch (e) { console.warn('refresh failed', e); } finally { busy = false; }
    };
    setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }
  init();
})();
