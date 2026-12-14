"""Official goals, assists, matches and minutes played for every Champions League player, from UEFA's public stats feed.

UEFA's statistics pages (uefa.com/uefachampionsleague/statistics) load their tables from compstats.uefa.com. This
reads the same feed: the main competition only (league phase, knockout play-offs and knockouts, no qualifying), each
season ranked by goals and then by assists (the feed sorts by the first stat asked for), page by page until the counts reach zero, one request a second.

→ data/players_uefa.csv: season, uefa_id, name, uefa_club, uefa_team_id, position, goals, assists, matches, minutes; one row
per player, club and season with a goal or an assist. Facts only: no images, logos or other UEFA material are kept.
player_source.season_scoring() gives every row the site's player id and club name.

→ data/players_uefa_stats.csv: every player who played (ranked by minutes), with the counts the Players page's
stat lists show (shots, shots on target, tackles won, fouls, fouls won, crosses attempted, offsides, cards, saves,
clean sheets, goals conceded, goals, assists). player_source.uefa_season_stats() turns the season in progress into FBref's columns,
so those lists run to the latest matchday (FBref is no longer fetched). The feed has no interceptions.

Usage:
  python pipeline/fetch_uefa_stats.py            all three seasons
  python pipeline/fetch_uefa_stats.py --current  only the season in progress (what update_live.py runs)
"""
import argparse
import csv
import json
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "players_uefa.csv"
FIELDS = ["season", "uefa_id", "name", "uefa_club", "uefa_team_id", "position", "goals", "assists", "matches", "minutes"]
URL = ("https://compstats.uefa.com/v1/player-ranking?competitionId=1&limit=100&offset={offset}"
       "&optionalFields=PLAYER%2CTEAM&order=DESC&phase=TOURNAMENT&seasonYear={year}&stats={stats}")
# The feed sorts by the first stat listed (it ignores sortBy).
# minutes_played_official is UEFA's own minutes, so per-90 figures use one source for the count and the minutes.
STATS = {"goals": "goals,assists,matches_appearance,minutes_played_official",
         "assists": "assists,goals,matches_appearance,minutes_played_official"}
SEASONS = {"2024/25": 2025, "2025/26": 2026, "2026/27": 2027}   # the feed names a season by the year it ends
CURRENT = "2026/27"
PAGE = 100
STATS_FILE = ROOT / "data" / "players_uefa_stats.csv"
# Feed name -> column. Minutes first: the feed sorts by it, so paging stops at the first player with none.
FULL = {"minutes_played_official": "minutes", "matches_appearance": "matches", "attempts": "attempts",
        "attempts_on_target": "attempts_on_target", "tackles_won": "tackles_won", "fouls_committed": "fouls_committed",
        "fouls_suffered": "fouls_suffered", "cross_attempted": "cross_attempted", "offsides": "offsides",
        "yellow_cards": "yellow_cards", "red_cards": "red_cards", "saves": "saves", "clean_sheet": "clean_sheet",
        "goals_conceded": "goals_conceded", "goals": "goals", "assists": "assists"}
STATS_FIELDS = ["season", "uefa_id", "name", "uefa_club", "uefa_team_id", "position"] + list(FULL.values())


def get(url: str) -> list:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; stats reader)",
                                               "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.load(r)
    if not isinstance(data, list):
        raise ValueError(f"unexpected reply from the UEFA feed: {type(data).__name__}")
    return data


def rows_of(season: str) -> dict:
    out = {}
    for by in ("goals", "assists"):
        offset = 0
        while True:
            page = get(URL.format(offset=offset, year=SEASONS[season], stats=STATS[by]))
            time.sleep(1)
            for x in page:
                v = {s["name"]: int(s["value"]) for s in x["statistics"]}
                if v.get("goals", 0) + v.get("assists", 0) == 0:
                    continue
                p, t = x.get("player", {}), x.get("team", {})
                out[(x["playerId"], x["teamId"])] = {
                    "season": season, "uefa_id": x["playerId"], "name": p.get("internationalName", ""),
                    "uefa_club": t.get("internationalName", ""), "uefa_team_id": x["teamId"],
                    "position": p.get("fieldPosition", ""), "goals": v.get("goals", 0),
                    "assists": v.get("assists", 0), "matches": v.get("matches_appearance", 0),
                    "minutes": v.get("minutes_played_official", 0)}
            # Sorted by this count, so the first zero means every later row is zero too.
            if len(page) < PAGE or any(int(next(s["value"] for s in x["statistics"] if s["name"] == by)) == 0 for x in page):
                break
            offset += PAGE
    return out


def full_rows_of(season: str) -> list:
    """Every player with minutes in the season, one row per player and club, with every count in FULL."""
    out, offset = {}, 0
    while True:
        page = get(URL.format(offset=offset, year=SEASONS[season], stats=",".join(FULL)))
        time.sleep(1)
        for x in page:
            v = {s["name"]: int(s["value"]) for s in x["statistics"]}
            if v.get("minutes_played_official", 0) == 0:
                continue
            p, t = x.get("player", {}), x.get("team", {})
            out[(x["playerId"], x["teamId"])] = {
                "season": season, "uefa_id": x["playerId"], "name": p.get("internationalName", ""),
                "uefa_club": t.get("internationalName", ""), "uefa_team_id": x["teamId"],
                "position": p.get("fieldPosition", ""), **{col: v.get(k, 0) for k, col in FULL.items()}}
        # Ranked by minutes, so the first player without any means every later one has none. A stat at zero can be
        # missing from a row, so a missing minutes figure counts as zero.
        if len(page) < PAGE or any(not any(s["name"] == "minutes_played_official" and int(s["value"]) > 0
                                           for s in x["statistics"]) for x in page):
            return list(out.values())
        offset += PAGE


def write(path: Path, fields: list, seasons: list, fetch, order) -> None:
    keep = []
    if len(seasons) < len(SEASONS) and path.exists():
        with path.open(encoding="utf-8", newline="") as f:
            keep = [r for r in csv.DictReader(f) if r["season"] not in seasons]
    fresh = []
    for s in seasons:
        rows = fetch(s)
        if not rows:
            sys.exit(f"ERROR: the UEFA feed returned no players for {s}; {path.name} left as it was")
        print(f"UEFA {s}: {len(rows)} players in {path.name}")
        fresh += rows
    allrows = sorted(keep + fresh, key=order)
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(allrows)
    print(f"Wrote {path.relative_to(ROOT)}: {len(allrows)} rows")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--current", action="store_true", help="refresh only the season in progress")
    args = ap.parse_args()
    seasons = [CURRENT] if args.current else list(SEASONS)
    write(OUT, FIELDS, seasons, lambda s_: list(rows_of(s_).values()),
          lambda r: (r["season"], -int(r["goals"]), -int(r["assists"]), r["name"], r["uefa_id"]))
    write(STATS_FILE, STATS_FIELDS, seasons, full_rows_of,
          lambda r: (r["season"], -int(r["minutes"]), r["name"], r["uefa_id"], r["uefa_team_id"]))


if __name__ == "__main__":
    main()
