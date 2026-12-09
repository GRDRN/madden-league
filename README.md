# Gridiron Madden League website

The league site. It reads scores live from the league Google Sheet, so there's nothing to update here when games are entered.

- **Settings and seasons:** `config.js`. Each season is one entry in `SEASONS` (newest first; the first one is what the site opens on).
  - **Live season:** paste the season's Google Sheet link into `sheet`. The sheet needs the same layout as Season 3 (Week 1..N tabs, Summary, Playoffs) and must be shared as "Anyone with the link: Viewer".
  - **Archived season:** `archive` points to a frozen JSON file in `data/seasons/` (final standings, games, bracket, champion). Archives never change, even if the old sheet does.
  - **Starting a new season:** add a new block at the top of `SEASONS` with the new sheet link. When the old season is done, freeze it into `data/seasons/` and switch its entry to `archive`.
  - **Stats and game pages (Season 4+):** the site also reads the sheet's "Game Stats" (one row per team per game), "Player Stats" (one row per player per game per category), "Recaps" (Week, Away, Home, Headline, Recap) and "Positions" (Team, Player, Pos) tabs. These power the Stats page (`#/stats`), a page per game (`#/game/<week>/<Away>-at-<Home>`) and player pages. Seasons without these tabs simply hide the Stats link.
- **League History** (champions, all-time coach records, head-to-head) is built from every season automatically. Link nicknames or renamed gamertags in `aliases`.
- **Weekly articles:** add a Markdown file to `articles/` and list it in `data/articles.json` (week, file, date, label, image). The newest article is the home page feature story; its `image` (in `assets/news/`) is the big photo.
- **Backup data:** `data/fallback.json` is only used if the sheet can't be reached
- **Logos:** `assets/logos/<Team>.png`

The sheet must be shared as "Anyone with the link: Viewer" for the live data to load.

## Cache busting
After changing app.js, style.css or config.js, bump the `?v=` number on their tags in index.html so visitors' browsers load the new copy.
