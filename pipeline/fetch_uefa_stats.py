"""Official goals, assists, matches and minutes played for every Champions League player, from UEFA's public stats feed.

UEFA's statistics pages (uefa.com/uefachampionsleague/statistics) load their tables from compstats.uefa.com. This
reads the same feed: the main competition only (league phase, knockout play-offs and knockouts, no qualifying), each
season ranked by goals and then by assists (the feed sorts by the first stat asked for), page by page until the counts reach zero, one request a second.

→ data/players_uefa.csv: season, uefa_id, name, uefa_club, uefa_team_id, position, goals, assists, matches, minutes; one row
per player, club and season with a goal or an assist. Facts only: no images, logos or other UEFA material are kept.
player_source.season_scoring() gives every row the site's player id and club name.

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


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--current", action="store_true", help="refresh only the season in progress")
    args = ap.parse_args()
    seasons = [CURRENT] if args.current else list(SEASONS)
    keep = []
    if args.current and OUT.exists():
        with OUT.open(encoding="utf-8", newline="") as f:
            keep = [r for r in csv.DictReader(f) if r["season"] != CURRENT]
    fresh = []
    for s in seasons:
        rows = list(rows_of(s).values())
        if not rows:
            sys.exit(f"ERROR: the UEFA feed returned no players for {s}; {OUT.name} left as it was")
        print(f"UEFA {s}: {len(rows)} players with a goal or an assist, {sum(r['goals'] for r in rows)} goals")
        fresh += rows
    allrows = sorted(keep + fresh, key=lambda r: (r["season"], -int(r["goals"]), -int(r["assists"]), r["name"], r["uefa_id"]))
    with OUT.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(allrows)
    print(f"Wrote {OUT.relative_to(ROOT)}: {len(allrows)} rows")


if __name__ == "__main__":
    main()
