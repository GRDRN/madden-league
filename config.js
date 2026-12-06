// ===== League settings: the only file you should ever need to edit =====
window.LEAGUE = {
  name: "Gridiron Madden League",
  short: "GML",
  season: "Season 3",
  // The Google Sheet the site reads from (the long id in the sheet's web address)
  sheetId: "11zDdZ2nNvGQg6xc-fdeJV5J4IQ-1Uw1FNY8O-j-6_Fg",
  // Tabs named "Week 1" ... "Week N"
  weeks: 10,
  regularSeasonWeeks: 10,
  playoffSpots: 8,
  // Extra teams that can't make the playoffs (the Playoffs tab in the sheet also lists them)
  ineligible: [],
  // Article images: set "image" for each article in data/articles.json (files go in assets/news/)
  // Link for the private score entry form (leave blank until it exists)
  adminUrl: ""
};

window.TEAM_COLORS = {"Chiefs":"#E31837","Rams":"#1E5BD8","Ravens":"#6A4FC9","Lions":"#3AA0E0","49ers":"#C8102E","Panthers":"#0085CA","Raiders":"#A5ACAF","Eagles":"#1A8C80","Browns":"#FF5A1F","Cowboys":"#7C93B5","Patriots":"#2D57A8","Bills":"#1F57D6","Titans":"#4B92DB","Bengals":"#FB4F14","Steelers":"#FFB612","Commanders":"#9E2B3E","Falcons":"#D2203A","Vikings":"#8A5CD6"};
