"""Per-match player stats for every new-format Champions League match from Sportmonks (football API v3).

Plan: Euro Club Tournaments (key SPORTMONKS_KEY in .env, never printed). League 2, seasons 2024/25,
2025/26 and 2026/27. One request a second, for each finished main-draw match:
  fixtures/{id}?include=participants;scores;events;lineups.details.type
Raw responses are saved under data/raw/sportmonks/ (gitignored, never committed) and never requested
again, so a run resumes where the last one stopped; a re-run only adds newly finished matches.
The rate limit (2,500 an hour per entity) is read from each response; the run stops well before it.

  python pipeline/fetch_sportmonks.py              fetch what is missing
  python pipeline/fetch_sportmonks.py --schedules  also refresh the season schedules first
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "sportmonks"
BASE = "https://api.sportmonks.com/v3/"
SEASONS = {"2024/25": 23619, "2025/26": 25580, "2026/27": 28155}
INCLUDE = "participants;scores;events;lineups.details.type"
FINISHED = {5, 7, 8}          # full time, after extra time, after penalties
GAP_S = 1.0                   # one request a second
KEEP = 100                    # stop with this many requests left in the hour
MAIN_DRAW = {"League Stage", "Knockout Round Play-offs", "Round of 16", "8th Finals", "Quarter-finals", "Semi-finals", "Final"}


def key() -> str:
    for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
        if line.startswith("SPORTMONKS_KEY="):
            return line.split("=", 1)[1].strip().strip("\"'")
    sys.exit("SPORTMONKS_KEY is not in .env")


def get(path: str, k: str) -> dict:
    req = urllib.request.Request(BASE + path, headers={"Authorization": k, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "ignore")
        sys.exit(f"HTTP {e.code} for {path.split('?')[0]}: {body[:300]}")


def schedule(season: str, k: str | None, refresh: bool) -> list[dict]:
    """Main-draw fixtures of a season, from its saved schedule (fetched once, or again with --schedules)."""
    f = RAW / season.replace("/", "-") / "schedule.json"
    if refresh or not f.exists():
        if k is None:
            sys.exit(f"No saved schedule for {season}")
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(get(f"football/schedules/seasons/{SEASONS[season]}", k)), encoding="utf-8")
        time.sleep(GAP_S)
    out = []
    for st in json.loads(f.read_text(encoding="utf-8"))["data"]:
        if st["name"] not in MAIN_DRAW:
            continue
        for r in st.get("rounds") or []:
            out += [dict(fx, stage=st["name"]) for fx in r.get("fixtures") or []]
        for a in st.get("aggregates") or []:
            out += [dict(fx, stage=st["name"]) for fx in a.get("fixtures") or []]
        out += [dict(fx, stage=st["name"]) for fx in st.get("fixtures") or []]
    return sorted(out, key=lambda x: (x["starting_at"], x["id"]))


def raw_path(season: str, fid: int) -> Path:
    return RAW / season.replace("/", "-") / f"fixture_{fid}.json"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--schedules", action="store_true", help="refresh the season schedules first")
    a = ap.parse_args()
    k = key()
    todo = []
    for season in SEASONS:
        fx = schedule(season, k, a.schedules)
        done = [x for x in fx if x["state_id"] in FINISHED]
        missing = [x for x in done if not raw_path(season, x["id"]).exists()]
        print(f"{season}: {len(fx)} main-draw fixtures, {len(done)} finished, {len(done) - len(missing)} saved, {len(missing)} to fetch")
        todo += [(season, x) for x in missing]
    fetched = 0
    for season, x in todo:
        body = get(f"football/fixtures/{x['id']}?include={INCLUDE}", k)
        if "data" not in body:
            print(f"Stopped at fixture {x['id']}: {body.get('message')}")
            break
        raw_path(season, x["id"]).write_text(json.dumps(body), encoding="utf-8")
        fetched += 1
        left = (body.get("rate_limit") or {}).get("remaining")
        if fetched % 25 == 0 or fetched == len(todo):
            print(f"  {fetched} of {len(todo)} fetched ({season} {x['name']}); {left} requests left this hour", flush=True)
        if left is not None and left <= KEEP:
            print(f"Stopping with {left} requests left this hour; run again later to resume")
            break
        time.sleep(GAP_S)
    print(f"Fetched {fetched} this run")


if __name__ == "__main__":
    main()
