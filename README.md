# Gridiron Madden League website

The league site. It reads scores live from the league Google Sheet, so there's nothing to update here when games are entered.

- **Settings:** `config.js` (sheet id, number of weeks, playoff spots, ineligible teams, admin link)
- **Weekly articles:** add a Markdown file to `articles/` and list it in `data/articles.json` (week, file, date, label, image). The newest article is the home page feature story; its `image` (in `assets/news/`) is the big photo.
- **Backup data:** `data/fallback.json` is only used if the sheet can't be reached
- **Logos:** `assets/logos/<Team>.png`

The sheet must be shared as "Anyone with the link: Viewer" for the live data to load.
