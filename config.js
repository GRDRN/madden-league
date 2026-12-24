// ===== League settings: the only file you should ever need to edit =====
window.LEAGUE = {
  name: "Gridiron Madden League",
  short: "GML",
  // Byline on every article, recap, coach and team write-up and award blurb
  reporter: "Ian Davenport",
  // Link for the private score entry form (leave blank until it exists)
  adminUrl: "",
  // Same person, different names across seasons. Nickname or old gamertag -> current gamertag.
  aliases: {
    "THE_BlackMamba42": "THE_BlackMomba42",
    "Guns": "HitEmUpGunzZ"
  }
};

// ===== Seasons: newest first. The first one is the season the site opens on. =====
// To start a new season: copy the Season 4 block, put it at the top, change id/name/game,
// turn the old block into an archive (freeze it to data/seasons/sN.json) and paste the new Google Sheet's link into "sheet" (share the sheet as "Anyone with the link: Viewer").
window.SEASONS = [
  {
    id: "s4", name: "Season 4", game: "Madden 27",
    sheet: "https://docs.google.com/spreadsheets/d/1RleavAfxy4KUsQW-8lCtGyb86UeqB6p1-yu-DQGeEuo/edit",
    // The Season 4 draft board lives on the Season 3 sheet's "S4 Draft" tab
    draftSheet: "https://docs.google.com/spreadsheets/d/11zDdZ2nNvGQg6xc-fdeJV5J4IQ-1Uw1FNY8O-j-6_Fg/edit",
    weeks: 12, regularSeasonWeeks: 12, playoffSpots: 12, gamesPerWeek: 12,   // 12-team playoff: 6 per conference, seeds 1-2 in each get a bye, reseeded every round
    ineligible: [],                       // extra teams that can't make the playoffs (the sheet's Playoffs tab also lists them)
    // AFC/NFC split (Justin, 2026-12-10): real NFL conferences, except the Seahawks play in the AFC (AFC West). Must match the sheet's Teams tab column L.
    conferences: {
      AFC: ["Bills", "Patriots", "Bengals", "Ravens", "Steelers", "Jaguars", "Texans", "Titans", "Broncos", "Chiefs", "Raiders", "Seahawks"],
      NFC: ["Commanders", "Cowboys", "Eagles", "Giants", "Bears", "Lions", "Packers", "Vikings", "Buccaneers", "Falcons", "49ers", "Rams"]
    },
    // Coaches who left mid-season: the sheet's last listed coach gets every week not covered here
    coaches: { "Ravens": [{ from: 1, to: 1, user: "Dj_Kibby" }], "Seahawks": [{ from: 1, to: 3, user: "KnightTrain41" }] }
  },
  {
    id: "s3", name: "Season 3", game: "Madden 27", archive: "data/seasons/s3.json", ineligible: ["Raiders"],
    // A team that changed coaches mid-season: credit each week range to the right coach in League History
    coaches: { "Raiders": [{ from: 1, to: 7, user: "BongR1P911" }] }
  },
  {
    id: "s2", name: "Season 2", game: "Madden 27", archive: "data/seasons/s2.json",
    // THE_BlackMomba42 took over after the original Packers coach dropped out (Justin, 2026-12-21). The original coach's
    // gamertag isn't on record, so user is blank and the Weeks 1-3 forfeits count against nobody.
    coaches: { "Packers": [{ from: 1, to: 3, user: "" }] }
  },
  { id: "s1", name: "Season 1", game: "Madden 26", archive: "data/seasons/s1.json" }
];

// Article images: set "image" for each article in data/articles.json (files go in assets/news/)
window.TEAM_COLORS = {"Chiefs":"#E31837","Rams":"#1E5BD8","Ravens":"#6A4FC9","Lions":"#3AA0E0","49ers":"#C8102E","Panthers":"#0085CA","Raiders":"#A5ACAF","Eagles":"#1A8C80","Browns":"#FF5A1F","Cowboys":"#7C93B5","Patriots":"#2D57A8","Bills":"#1F57D6","Titans":"#4B92DB","Bengals":"#FB4F14","Steelers":"#FFB612","Commanders":"#9E2B3E","Falcons":"#D2203A","Vikings":"#8A5CD6","Bears":"#E06A1E","Broncos":"#FB4F14","Buccaneers":"#D50A0A","Dolphins":"#00A3AD","Giants":"#1E3FA0","Jaguars":"#00818C","Jets":"#1E8A5A","Packers":"#FFB612","Saints":"#D3BC8D","Seahawks":"#69BE28","Texans":"#C8283F","Cardinals":"#B3203F","Chargers":"#0A73C9","Colts":"#2A5FAE"};
