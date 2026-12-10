"""Parse openfootball Champions League text files into a clean match table.

Source: github.com/openfootball/champions-league (CC0 public domain).
Only seasons from 2024/25 onward (the 36-team league-phase format) are used
for stats and models. 2026/27 comes from UEFA's official fixtures-and-results
page (see data/raw/cl_2026-27_uefa.csv) and is checked against the published
standings. The last three old-format seasons (2021/22-2023/24) are parsed into
a separate file used only as a comparison baseline ("who benefits").
"""
import csv
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "matches.csv"
OUT_FIXTURES = ROOT / "data" / "fixtures.csv"
OUT_OLD = ROOT / "data" / "matches_old_format.csv"
OUT_KNOCKOUT = ROOT / "data" / "knockout_2026-27.csv"
OLD_SEASONS = {"2021-22": "cl_2021-22.txt", "2022-23": "cl_2022-23.txt", "2023-24": "cl_2023-24.txt"}

SEASONS = {"2024-25": "cl_2024-25.txt", "2025-26": "cl_2025-26.txt"}

# Short display names for the clubs in these two seasons.
SHORT = {
    "Paris Saint-Germain FC": "PSG", "FC Internazionale Milano": "Inter",
    "FC Bayern München": "Bayern Munich", "Real Madrid CF": "Real Madrid",
    "FC Barcelona": "Barcelona", "Arsenal FC": "Arsenal", "Liverpool FC": "Liverpool",
    "Manchester City FC": "Man City", "Club Atlético de Madrid": "Atlético Madrid",
    "Borussia Dortmund": "Dortmund", "Bayer 04 Leverkusen": "Leverkusen",
    "Aston Villa FC": "Aston Villa", "Juventus FC": "Juventus", "AC Milan": "Milan",
    "Atalanta BC": "Atalanta", "Bologna FC 1909": "Bologna", "Sport Lisboa e Benfica": "Benfica",
    "Sporting Clube de Portugal": "Sporting CP", "Club Brugge KV": "Club Brugge",
    "PSV": "PSV", "Feyenoord Rotterdam": "Feyenoord", "Celtic FC": "Celtic",
    "AS Monaco FC": "Monaco", "Lille OSC": "Lille", "Stade Brestois 29": "Brest",
    "RB Leipzig": "RB Leipzig", "VfB Stuttgart": "Stuttgart", "Girona FC": "Girona",
    "BSC Young Boys": "Young Boys", "GNK Dinamo Zagreb": "Dinamo Zagreb",
    "FK Crvena Zvezda": "Red Star Belgrade", "FC Red Bull Salzburg": "Salzburg",
    "AC Sparta Praha": "Sparta Prague", "SK Sturm Graz": "Sturm Graz",
    "ŠK Slovan Bratislava": "Slovan Bratislava", "FK Shakhtar Donetsk": "Shakhtar Donetsk",
    "AFC Ajax": "Ajax", "Chelsea FC": "Chelsea", "FC København": "Copenhagen",
    "FK Bodø/Glimt": "Bodø/Glimt", "FK Kairat": "Kairat Almaty", "Galatasaray SK": "Galatasaray",
    "Newcastle United FC": "Newcastle", "Olympique de Marseille": "Marseille",
    "PAE Olympiakos SFP": "Olympiacos", "Paphos FC": "Pafos", "Qarabağ Ağdam FK": "Qarabağ",
    "Royale Union Saint-Gilloise": "Union Saint-Gilloise", "SK Slavia Praha": "Slavia Prague",
    "SSC Napoli": "Napoli", "Tottenham Hotspur FC": "Tottenham", "Villarreal CF": "Villarreal",
    "Athletic Club": "Athletic Club", "Eintracht Frankfurt": "Eintracht Frankfurt",
    # UEFA.com spellings (2026/27 file)
    "Paris Saint-Germain": "PSG", "Inter": "Inter", "Bayern München": "Bayern Munich",
    "Atlético de Madrid": "Atlético Madrid", "Leipzig": "RB Leipzig", "Slavia Praha": "Slavia Prague",
    "Borussia Dortmund": "Dortmund", "Manchester City": "Man City", "Manchester United": "Man United",
    "PSV Eindhoven": "PSV", "Stuttgart": "Stuttgart",
    # openfootball spellings in the old-format seasons
    "Real Madrid": "Real Madrid", "Manchester City FC": "Man City", "Manchester United FC": "Man United",
    "Chelsea FC": "Chelsea", "Liverpool FC": "Liverpool", "Arsenal FC": "Arsenal", "FC Porto": "Porto",
    "Racing Club de Lens": "Lens", "Atlético Madrid": "Atlético Madrid", "Bayer Leverkusen": "Leverkusen",
    "Bayern München": "Bayern Munich", "Club Brugge KV": "Club Brugge", "Dinamo Zagreb": "Dinamo Zagreb",
    "Galatasaray SK": "Galatasaray", "Olympique Marseille": "Marseille", "Paris Saint-Germain FC": "PSG",
    "RB Salzburg": "Salzburg", "SL Benfica": "Benfica", "Shakhtar Donetsk": "Shakhtar Donetsk",
    "Tottenham Hotspur": "Tottenham", "Villarreal CF": "Villarreal", "Atalanta": "Atalanta", "Juventus": "Juventus",
    "Viktoria Plzeň": "Viktoria Plzeň",
}

# Home countries for clubs that first appear in 2026/27 (UEFA codes).
COUNTRY_2627 = {
    "Como": "ITA", "Real Betis": "ESP", "Roma": "ITA", "LASK": "AUT", "Sabah": "AZE", "Lens": "FRA",
    "AEK Athens": "GRE", "Fenerbahçe": "TUR", "Viking": "NOR", "Porto": "POR", "Man United": "ENG",
}

DATE_RE = re.compile(r"^\s{2}(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\w{3}) (\d{1,2})(?: (\d{4}))?\s*$")
STAGE_RE = re.compile(r"^▪ (.+)$")
MATCH_RE = re.compile(
    r"^\s+(?:\d{2}:\d{2}\s+)?(?P<home>.+?) \((?P<hc>[A-Z]{3})\)\s+v\s+"
    r"(?P<away>.+?) \((?P<ac>[A-Z]{3})\)\s+(?P<score>\d.*)$"
)
PEN_RE = re.compile(r"^(\d+)-(\d+) pen\. (\d+)-(\d+) a\.e\.t\.")
AET_RE = re.compile(r"^(\d+)-(\d+) a\.e\.t\.")
PEN_ONLY_RE = re.compile(r"^PEN \d+-\d+$")
FT_RE = re.compile(r"^(\d+)-(\d+)(?: \((\d+)-(\d+)\))?")


def short(name):
    return SHORT.get(name, name)


def parse_score(s):
    """Return (home_goals, away_goals, ht_home, ht_away, decided) where goals
    include extra time and decided is 'FT', 'AET' or 'PEN h-a'."""
    m = PEN_RE.match(s)
    if m:
        return int(m[3]), int(m[4]), None, None, f"PEN {m[1]}-{m[2]}"
    m = AET_RE.match(s)
    if m:
        return int(m[1]), int(m[2]), None, None, "AET"
    m = FT_RE.match(s)
    if m:
        ht = (int(m[3]), int(m[4])) if m[3] else (0, 0)
        return int(m[1]), int(m[2]), ht[0], ht[1], "FT"
    raise ValueError(f"Unparsed score: {s!r}")


def parse_file(season, path):
    year = int(season[:4])
    stage, date, rows = None, None, []
    for line in path.read_text(encoding="utf-8").splitlines():
        if m := STAGE_RE.match(line):
            stage = m[1].strip()
            continue
        if m := DATE_RE.match(line):
            if m[4]:
                year = int(m[4])
            d = datetime.strptime(f"{m[3]} {m[2]} {year}", "%d %b %Y")
            # The file only prints the year when it changes; Jan-May after a
            # Sep-Dec start belongs to the next calendar year.
            if date and d < date:
                year += 1
                d = d.replace(year=year)
            date = d
            continue
        if m := MATCH_RE.match(line):
            hg, ag, hth, hta, decided = parse_score(m["score"].strip())
            phase, _, rnd = stage.partition(", ")
            rows.append({
                "season": season.replace("-", "/"),
                "date": date.strftime("%Y-%m-%d"),
                "phase": phase, "round": rnd,
                "home": short(m["home"].strip()), "home_country": m["hc"],
                "away": short(m["away"].strip()), "away_country": m["ac"],
                "home_goals": hg, "away_goals": ag,
                "ht_home": hth, "ht_away": hta, "decided": decided,
            })
    return rows


def parse_2627(known_country):
    """UEFA's official 2026/27 results and remaining fixtures."""
    import pandas as pd
    df = pd.read_csv(RAW / "cl_2026-27_uefa.csv")
    # Checks: 144 fixtures, every club 8 games (4 home, 4 away), no pairing twice.
    assert len(df) == 144
    apps = pd.concat([df.home, df.away]).value_counts()
    assert len(apps) == 36 and set(apps) == {8}
    assert not df.apply(lambda r: tuple(sorted([r.home, r.away])), axis=1).duplicated().any()
    country = dict(known_country)
    country.update(COUNTRY_2627)
    played, fixtures = [], []
    for r in df.itertuples():
        h, a = short(r.home), short(r.away)
        base = {"season": "2026/27", "date": r.date, "phase": "League", "round": f"Matchday {r.matchday}",
                "home": h, "home_country": country[h], "away": a, "away_country": country[a]}
        if r.status == "played":
            played.append({**base, "home_goals": int(r.home_goals), "away_goals": int(r.away_goals),
                           "ht_home": None, "ht_away": None, "decided": "FT"})
        else:
            fixtures.append(base)
    # Cross-check against Wikipedia's independent Matchday 3 table.
    t = pd.read_csv(RAW / "cl_2026-27_table_md3.csv")
    md3 = [x for x in played if int(x["round"].split()[1]) <= 3]
    for row in t.itertuples():
        nm = short({"Paris Saint-Germain": "Paris Saint-Germain", "Inter Milan": "Inter", "Bayern Munich": "Bayern München",
                    "Atlético Madrid": "Atlético de Madrid", "RB Leipzig": "Leipzig", "Slavia Prague": "Slavia Praha",
                    "Borussia Dortmund": "Borussia Dortmund", "Manchester City": "Manchester City",
                    "Manchester United": "Manchester United", "PSV Eindhoven": "PSV Eindhoven",
                    "VfB Stuttgart": "Stuttgart"}.get(row.team, row.team))
        gf = sum(x["home_goals"] for x in md3 if x["home"] == nm) + sum(x["away_goals"] for x in md3 if x["away"] == nm)
        ga = sum(x["away_goals"] for x in md3 if x["home"] == nm) + sum(x["home_goals"] for x in md3 if x["away"] == nm)
        assert (gf, ga) == (row.gf, row.ga), (nm, gf, ga, row.gf, row.ga)
    return played, fixtures


KO_ROUNDS = ["Playoffs", "Round of 16", "Quarterfinals", "Semifinals", "Final"]


def parse_2627_knockout(country):
    """2026/27 knockout legs (data/raw/cl_2026-27_knockout.csv, written by update_live.py from football-data.org
    once each draw is made). Returns (played rows for matches.csv, every leg for data/knockout_2026-27.csv).
    Goals include extra time; `decided` is FT, AET or 'PEN h-a' (the shoot-out, home first)."""
    import pandas as pd
    df = pd.read_csv(RAW / "cl_2026-27_knockout.csv", dtype=str).fillna("")
    played, legs = [], []
    for r in df.itertuples():
        assert r.round in KO_ROUNDS, r.round
        assert r.status in ("played", "scheduled"), r.status
        h, a = short(r.home), short(r.away)
        leg = {"round": r.round, "leg": int(r.leg), "date": r.date, "home": h, "away": a,
               "home_goals": int(r.home_goals) if r.status == "played" else None,
               "away_goals": int(r.away_goals) if r.status == "played" else None,
               "decided": r.decided if r.status == "played" else "", "status": r.status}
        assert r.status != "played" or r.decided == "FT" or r.decided == "AET" or PEN_ONLY_RE.match(r.decided), r.decided
        legs.append(leg)
        if r.status == "played":
            # matches.csv labels play-off legs "Matchday 1/2" and later rounds by name, as openfootball does
            rnd = f"Matchday {r.leg}" if r.round == "Playoffs" else r.round
            played.append({"season": "2026/27", "date": r.date, "phase": "Playoffs" if r.round == "Playoffs" else "Finals",
                           "round": rnd, "home": h, "home_country": country[h], "away": a, "away_country": country[a],
                           "home_goals": leg["home_goals"], "away_goals": leg["away_goals"],
                           "ht_home": None, "ht_away": None, "decided": r.decided})
    return played, legs


def parse_old(season, path):
    """Old 32-team format: only teams, scores and stage are needed for the baseline."""
    rows, stage = [], None
    for line in path.read_text(encoding="utf-8").splitlines():
        if m := STAGE_RE.match(line):
            stage = m[1].strip()
            continue
        if m := MATCH_RE.match(line):
            hg, ag, _, _, decided = parse_score(m["score"].strip())
            low = stage.lower()
            rnd = ("Group" if ("group" in low or "gruppe" in low) else "Round of 16" if "16" in low
                   else "Quarter-finals" if "quarter" in low else "Semi-finals" if "semi" in low else "Final")
            rows.append({"season": season.replace("-", "/"), "stage": rnd,
                         "home": short(m["home"].strip()), "home_country": m["hc"],
                         "away": short(m["away"].strip()), "away_country": m["ac"],
                         "home_goals": hg, "away_goals": ag, "decided": decided})
    assert len(rows) == 125 and sum(r["stage"] == "Group" for r in rows) == 96, (season, len(rows))
    return rows


def write(path, rows, fields=None):
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields or list(rows[0]))
        w.writeheader()
        w.writerows(rows)


def main():
    rows = []
    for season, fname in SEASONS.items():
        r = parse_file(season, RAW / fname)
        # Sanity checks against the file headers: 189 matches, 144 in the league phase.
        assert len(r) == 189, (season, len(r))
        assert sum(x["phase"] == "League" for x in r) == 144, season
        rows += r
    known = {x["home"]: x["home_country"] for x in rows} | {x["away"]: x["away_country"] for x in rows}
    played, fixtures = parse_2627(known)
    country = {**known, **COUNTRY_2627}
    ko_played, legs = parse_2627_knockout(country)
    played += ko_played
    rows += played
    write(OUT_KNOCKOUT, legs, ["round", "leg", "date", "home", "away", "home_goals", "away_goals", "decided", "status"])
    write(OUT, rows)
    write(OUT_FIXTURES, fixtures)
    old = []
    for season, fname in OLD_SEASONS.items():
        old += parse_old(season, RAW / fname)
    write(OUT_OLD, old)
    print(f"Wrote {len(rows)} matches ({len(played)} from 2026/27), {len(fixtures)} fixtures, {len(old)} old-format matches")


if __name__ == "__main__":
    sys.exit(main())
