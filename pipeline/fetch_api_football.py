"""Per-match player stats for the 2024/25 Champions League from API-Football (fixtures/players).

The free plan allows 100 requests a day (reset 00:00 UTC) and 10 a minute, and covers seasons
2022 to 2024 only, so 2024/25 is the one new-format season it has. A season is 189 main-draw
matches, one request each, so the fetch runs over two days. It resumes where it stopped: every
raw response is saved under data/raw/api_football/2024/ (gitignored) and never requested again.

  python pipeline/fetch_api_football.py            fetch what is missing, keeping a reserve
  python pipeline/fetch_api_football.py --extract  only rebuild data/api_football_2024-25.csv

The CSV (one row per player per match, empty where the API gave nothing) is what passing.py
reads, so the deploy never needs the raw files or the key. Key: API_FOOTBALL_KEY in .env.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "api_football" / "2024"
OUT = ROOT / "data" / "api_football_2024-25.csv"
BASE = "https://v3.football.api-sports.io/"
LEAGUE, SEASON = 2, 2024
MAIN_DRAW = 189
RESERVE = 3            # requests left untouched each day
GAP_S = 7.0            # 10 a minute allowed; stay well under

# Qualifying rounds are in the same league id; "Play-offs" is the qualifying play-off round,
# not the knockout round play-offs.
def main_draw(round_name: str) -> bool:
    return not ("Qualifying" in round_name or "Preliminary" in round_name or round_name == "Play-offs")


def key() -> str:
    for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
        if line.startswith("API_FOOTBALL_KEY="):
            return line.split("=", 1)[1].strip().strip("\"'")
    sys.exit("API_FOOTBALL_KEY is not in .env")


def get(path: str, k: str) -> tuple[dict, int | None]:
    req = urllib.request.Request(BASE + path, headers={"x-apisports-key": k})
    with urllib.request.urlopen(req, timeout=40) as r:
        body = json.loads(r.read())
        left = r.headers.get("x-ratelimit-requests-remaining")
    return body, (int(left) if left is not None and left.lstrip("-").isdigit() else None)


def fixtures(k: str | None) -> list[dict]:
    f = RAW / "fixtures.json"
    if not f.exists():
        if k is None:
            sys.exit("No saved fixture list; run without --extract first")
        body, _ = get(f"fixtures?league={LEAGUE}&season={SEASON}", k)
        if body.get("errors"):
            sys.exit(f"API error: {body['errors']}")
        RAW.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(body), encoding="utf-8")
    fx = [x for x in json.loads(f.read_text(encoding="utf-8"))["response"] if main_draw(x["league"]["round"])]
    if len(fx) != MAIN_DRAW:
        sys.exit(f"Expected {MAIN_DRAW} main-draw matches, the fixture list has {len(fx)}")
    return sorted(fx, key=lambda x: (x["fixture"]["date"], x["fixture"]["id"]))


def raw_path(fid: int) -> Path:
    return RAW / f"players_{fid}.json"


def budget(k: str) -> int:
    """Requests this run may make: the day's limit, less what the account has used (from /status, which is
    not counted), less a reserve. The x-ratelimit headers are not used for this: they come from several
    servers that lag each other, and on 10 Dec 2026 one jumped from 8 left to -2, past the reserve."""
    body, _ = get("status", k)
    req = body.get("response", {}).get("requests") or {}
    if body.get("errors") or "limit_day" not in req:
        sys.exit(f"Could not read today's usage from /status: {body.get('errors')}")
    return max(int(req["limit_day"]) - int(req["current"]) - RESERVE, 0)


def fetch() -> int:
    k = key()
    fx = fixtures(k)
    todo = [x for x in fx if not raw_path(x["fixture"]["id"]).exists()]
    allowed = budget(k) if todo else 0
    print(f"{MAIN_DRAW - len(todo)} of {MAIN_DRAW} matches saved; {len(todo)} to fetch; {allowed} requests allowed now")
    done = 0
    for x in todo[:allowed]:
        fid = x["fixture"]["id"]
        body, left = get(f"fixtures/players?fixture={fid}", k)
        if body.get("errors"):
            # Daily or per-minute limit, or anything else: stop, save nothing, resume next run.
            print(f"Stopped at fixture {fid}: {body['errors']}")
            break
        raw_path(fid).write_text(json.dumps(body), encoding="utf-8")
        done += 1
        print(f"  {fid} {x['fixture']['date'][:10]} {x['teams']['home']['name']} v {x['teams']['away']['name']}:"
              f" {body.get('results')} teams ({done} of {allowed} this run)")
        time.sleep(GAP_S)
    if done == allowed and len(todo) > allowed:
        print(f"Daily budget used ({RESERVE} kept in reserve); run again after 00:00 UTC")
    saved = sum(raw_path(x["fixture"]["id"]).exists() for x in fx)
    print(f"Fetched {done} this run; {saved} of {MAIN_DRAW} saved")
    return saved


# Count fields kept from each player's statistics; "accuracy" is the number of accurate passes.
FIELDS = {
    "passes": ("passes", "total"), "passes_accurate": ("passes", "accuracy"), "key_passes": ("passes", "key"),
    "dribbles_att": ("dribbles", "attempts"), "dribbles_won": ("dribbles", "success"), "dribbled_past": ("dribbles", "past"),
    "duels": ("duels", "total"), "duels_won": ("duels", "won"),
    "tackles": ("tackles", "total"), "interceptions": ("tackles", "interceptions"), "blocks": ("tackles", "blocks"),
    "shots": ("shots", "total"), "shots_on": ("shots", "on"),
    "fouls_drawn": ("fouls", "drawn"), "fouls_committed": ("fouls", "committed"),
}


def extract() -> None:
    fx = fixtures(None)
    rows, missing = [], []
    for x in fx:
        fid = x["fixture"]["id"]
        p = raw_path(fid)
        if not p.exists():
            missing.append(fid)
            continue
        for team in json.loads(p.read_text(encoding="utf-8"))["response"]:
            for pl in team["players"]:
                s = pl["statistics"][0]
                g = s["games"]
                if not g.get("minutes"):
                    continue
                row = {
                    "fixture": fid, "date": x["fixture"]["date"][:10], "round": x["league"]["round"],
                    "home": x["teams"]["home"]["name"], "away": x["teams"]["away"]["name"],
                    "team": team["team"]["name"], "player_id": pl["player"]["id"], "player": pl["player"]["name"],
                    "position": g.get("position") or "", "minutes": g["minutes"],
                }
                for col, (a, b) in FIELDS.items():
                    v = (s.get(a) or {}).get(b)
                    row[col] = "" if v is None else int(v)
                rows.append(row)
    cols = ["fixture", "date", "round", "home", "away", "team", "player_id", "player", "position", "minutes", *FIELDS]
    with OUT.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=cols, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(f"Wrote {len(rows)} player-match rows from {MAIN_DRAW - len(missing)} of {MAIN_DRAW} matches to {OUT.name}"
          + (f"; {len(missing)} matches not fetched yet" if missing else ""))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--extract", action="store_true", help="only rebuild the CSV from saved responses")
    a = ap.parse_args()
    if not a.extract:
        fetch()
    extract()
