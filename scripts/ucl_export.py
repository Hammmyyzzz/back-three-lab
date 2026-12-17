"""
Export all UEFA Champions League data since 2024/25 from Sportmonks (API v3)
and save it locally as raw JSON + clean CSVs.

Usage (from the repo root):
    .venv\Scripts\python.exe scripts/ucl_export.py

The key is the project's own: SPORTMONKS_KEY in .env (as pipeline/fetch_sportmonks.py reads it), or the
SPORTMONKS_KEY environment variable. It is sent in the Authorization header, never in a URL, so it cannot
leak into an error message or a log.

Output: data/raw/sportmonks/ucl_export/ (gitignored). This is raw Sportmonks data: under Sportmonks' terms
it stays on this machine and is never committed or published (CLAUDE.md, condition 4).
    raw/<season>/fixtures.json, standings.json, teams.json, squads.json,
                 stages.json, topscorers.json
    csv/fixtures.csv            one row per match (teams, score, round, stage, date)
    csv/team_match_stats.csv    one row per team per match per stat (possession, shots...)
    csv/player_match_stats.csv  one row per player per match per stat (minutes, rating...)
    csv/events.csv              goals, cards, subs
    csv/squads.csv              players per team per season
    csv/standings.csv           league-phase table

Safe to re-run: seasons already saved are skipped unless you pass --force.
"""

import csv
import json
import os
import sys
import time
from pathlib import Path

import requests

BASE = "https://api.sportmonks.com/v3/football"
ROOT = Path(__file__).resolve().parents[1]


def _key():
    env = ROOT / ".env"
    for line in (env.read_text(encoding="utf-8").splitlines() if env.exists() else []):
        if line.startswith("SPORTMONKS_KEY="):
            k = line.split("=", 1)[1].strip().strip("\"'")
            if k:
                return k
    return os.environ.get("SPORTMONKS_KEY")


TOKEN = _key()
OUT = ROOT / "data" / "raw" / "sportmonks" / "ucl_export"   # gitignored with the rest of data/raw/sportmonks/
FIRST_SEASON_YEAR = 2024          # 2024/25 = start of the new format
FORCE = "--force" in sys.argv

# Richest include set first; falls back to lighter sets if the plan rejects it.
FIXTURE_INCLUDES = [
    "participants;scores;state;round;stage;venue;events.type;statistics.type;"
    "lineups.player;lineups.details.type;formations",
    "participants;scores;state;round;stage;venue;events;statistics;lineups.details",
    "participants;scores;state;round;stage",
]


def get(path, params=None, retries=5):
    """GET with auth, rate-limit handling and retries. Returns parsed JSON."""
    params = dict(params or {})
    for attempt in range(retries):
        r = requests.get(f"{BASE}{path}", params=params, headers={"Authorization": TOKEN}, timeout=60)
        if r.status_code == 429:
            try:
                wait = r.json().get("rate_limit", {}).get("resets_in_seconds", 60)
            except ValueError:
                wait = 60
            print(f"  rate limited, waiting {wait}s...")
            time.sleep(int(wait) + 2)
            continue
        if r.status_code >= 500:
            time.sleep(5 * (attempt + 1))
            continue
        if r.status_code != 200:
            raise RuntimeError(f"{r.status_code} on {path}: {r.text[:300]}")
        return r.json()
    raise RuntimeError(f"Gave up on {path} after {retries} tries")


def get_all(path, params=None):
    """Follow Sportmonks pagination and return every item in 'data'."""
    params = dict(params or {})
    params.setdefault("per_page", 25)
    page, items = 1, []
    while True:
        params["page"] = page
        body = get(path, params)
        data = body.get("data") or []
        items.extend(data if isinstance(data, list) else [data])
        if not body.get("pagination", {}).get("has_more"):
            return items
        page += 1


def save_json(obj, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False), encoding="utf-8")


def find_ucl_league():
    """Find the Champions League among the leagues your subscription covers."""
    leagues = get_all("/leagues/search/Champions League", {"include": "seasons"})
    for lg in leagues:
        if lg.get("name", "").strip().lower() == "champions league":
            return lg
    if leagues:
        print("Couldn't match exactly; leagues found:")
        for lg in leagues:
            print(f"  {lg['id']}: {lg['name']}")
    raise SystemExit(
        "Champions League not found in your subscription. "
        "Check which leagues your plan covers at https://my.sportmonks.com"
    )


def fetch_fixtures(season_id):
    for inc in FIXTURE_INCLUDES:
        try:
            return get_all("/fixtures", {"filters": f"fixtureSeasons:{season_id}",
                                         "include": inc}), inc
        except RuntimeError as e:
            print(f"  includes rejected, trying a lighter set ({str(e)[:80]})")
    raise SystemExit("Could not fetch fixtures with any include set.")


def safe(fn, label):
    try:
        return fn()
    except RuntimeError as e:
        print(f"  skipped {label}: {str(e)[:120]}")
        return []


def value_of(detail):
    v = (detail.get("data") or {}).get("value")
    return json.dumps(v) if isinstance(v, (dict, list)) else v


def type_name(item):
    t = item.get("type") or {}
    return t.get("developer_name") or t.get("name") or item.get("type_id")


def main():
    if not TOKEN:
        raise SystemExit("No Sportmonks key: put SPORTMONKS_KEY in .env (see top of file).")

    league = find_ucl_league()
    seasons = [s for s in league.get("seasons", [])
               if int(str(s.get("name", "0"))[:4] or 0) >= FIRST_SEASON_YEAR]
    seasons.sort(key=lambda s: s["name"])
    print(f"League: {league['name']} (id {league['id']})")
    print("Seasons:", ", ".join(s["name"] for s in seasons))

    rows = {k: [] for k in ["fixtures", "team_stats", "player_stats",
                            "events", "squads", "standings"]}

    for s in seasons:
        sid, sname = s["id"], s["name"].replace("/", "-")
        sdir = OUT / "raw" / sname
        print(f"\n== {s['name']} (season id {sid}) ==")

        if (sdir / "fixtures.json").exists() and not FORCE:
            print("  already saved, loading from disk")
            fixtures = json.loads((sdir / "fixtures.json").read_text(encoding="utf-8"))
            squads = json.loads((sdir / "squads.json").read_text(encoding="utf-8")) \
                if (sdir / "squads.json").exists() else []
            standings = json.loads((sdir / "standings.json").read_text(encoding="utf-8")) \
                if (sdir / "standings.json").exists() else []
        else:
            fixtures, inc = fetch_fixtures(sid)
            print(f"  {len(fixtures)} fixtures (includes: {inc.split(';')[0]}...)")
            save_json(fixtures, sdir / "fixtures.json")

            standings = safe(lambda: get_all(f"/standings/seasons/{sid}",
                                             {"include": "participant;details.type"}),
                             "standings")
            save_json(standings, sdir / "standings.json")

            stages = safe(lambda: get_all(f"/stages/seasons/{sid}", {"include": "rounds"}),
                          "stages")
            save_json(stages, sdir / "stages.json")

            topscorers = safe(lambda: get_all(f"/topscorers/seasons/{sid}",
                                              {"include": "player;participant;type"}),
                              "topscorers")
            save_json(topscorers, sdir / "topscorers.json")

            teams = safe(lambda: get_all(f"/teams/seasons/{sid}"), "teams")
            save_json(teams, sdir / "teams.json")

            squads = []
            for t in teams:
                sq = safe(lambda: get_all(f"/squads/seasons/{sid}/teams/{t['id']}",
                                          {"include": "player.position"}),
                          f"squad {t.get('name')}")
                for p in sq:
                    p["_team_id"], p["_team_name"] = t["id"], t.get("name")
                squads.extend(sq)
            print(f"  {len(teams)} teams, {len(squads)} squad entries")
            save_json(squads, sdir / "squads.json")

        # ---- flatten to CSV rows ----
        for f in fixtures:
            parts = {p["id"]: p for p in f.get("participants", [])}
            home = next((p for p in parts.values()
                         if (p.get("meta") or {}).get("location") == "home"), {})
            away = next((p for p in parts.values()
                         if (p.get("meta") or {}).get("location") == "away"), {})
            goals = {"home": None, "away": None}
            for sc in f.get("scores", []):
                if sc.get("description") == "CURRENT":
                    side = (sc.get("score") or {}).get("participant")
                    goals[side] = (sc.get("score") or {}).get("goals")
            rows["fixtures"].append({
                "season": s["name"], "fixture_id": f["id"], "date": f.get("starting_at"),
                "stage": (f.get("stage") or {}).get("name"),
                "round": (f.get("round") or {}).get("name"), "leg": f.get("leg"),
                "home_id": home.get("id"), "home": home.get("name"),
                "away_id": away.get("id"), "away": away.get("name"),
                "home_goals": goals["home"], "away_goals": goals["away"],
                "state": (f.get("state") or {}).get("short_name"),
                "result_info": f.get("result_info"),
                "venue": (f.get("venue") or {}).get("name"),
            })
            for st in f.get("statistics", []):
                rows["team_stats"].append({
                    "season": s["name"], "fixture_id": f["id"],
                    "team_id": st.get("participant_id"),
                    "team": parts.get(st.get("participant_id"), {}).get("name"),
                    "stat": type_name(st), "value": value_of(st),
                })
            for lu in f.get("lineups", []):
                pname = (lu.get("player") or {}).get("display_name") or lu.get("player_name")
                for d in lu.get("details", []):
                    rows["player_stats"].append({
                        "season": s["name"], "fixture_id": f["id"],
                        "team_id": lu.get("team_id"), "player_id": lu.get("player_id"),
                        "player": pname, "position_id": lu.get("position_id"),
                        "starter": lu.get("type_id") == 11,
                        "stat": type_name(d), "value": value_of(d),
                    })
            for ev in f.get("events", []):
                rows["events"].append({
                    "season": s["name"], "fixture_id": f["id"], "minute": ev.get("minute"),
                    "extra_minute": ev.get("extra_minute"), "type": type_name(ev),
                    "team_id": ev.get("participant_id"), "player_id": ev.get("player_id"),
                    "player": ev.get("player_name"),
                    "related_player": ev.get("related_player_name"),
                    "result": ev.get("result"), "info": ev.get("info"),
                })
        for p in squads:
            pl = p.get("player") or {}
            rows["squads"].append({
                "season": s["name"], "team_id": p.get("_team_id"), "team": p.get("_team_name"),
                "player_id": p.get("player_id"), "player": pl.get("display_name"),
                "position": (pl.get("position") or {}).get("name"),
                "jersey": p.get("jersey_number"), "date_of_birth": pl.get("date_of_birth"),
            })
        for row in standings:
            rows["standings"].append({
                "season": s["name"], "position": row.get("position"),
                "team_id": row.get("participant_id"),
                "team": (row.get("participant") or {}).get("name"),
                "points": row.get("points"), "result": row.get("result"),
            })

    csv_dir = OUT / "csv"
    csv_dir.mkdir(parents=True, exist_ok=True)
    names = {"fixtures": "fixtures", "team_stats": "team_match_stats",
             "player_stats": "player_match_stats", "events": "events",
             "squads": "squads", "standings": "standings"}
    print()
    for key, fname in names.items():
        data = rows[key]
        if not data:
            print(f"  {fname}.csv: no data (your plan may not include it)")
            continue
        with open(csv_dir / f"{fname}.csv", "w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=list(data[0].keys()))
            w.writeheader()
            w.writerows(data)
        print(f"  {fname}.csv: {len(data):,} rows")
    print(f"\nDone. Everything is in {OUT.resolve()}")


if __name__ == "__main__":
    main()
