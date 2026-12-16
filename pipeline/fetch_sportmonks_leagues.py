"""Per-match data for every finished match of the top 5 leagues, 2024/25 to 2026/27, from Sportmonks (football API v3,
"Starter" plan: Premier League 8, La Liga 564, Bundesliga 82, Serie A 384, Ligue 1 301).

Key SPORTMONKS_KEY in .env only, sent as a header, never printed. Raw replies go to data/raw/sportmonks/leagues/
(gitignored, never committed; tests/test_sportmonks_gate.py fails if git tracks anything there): one file per match,
fixture_<id>.json, never requested again, so a run resumes where the last stopped and a re-run adds only newly
finished matches. Each match carries participants, scores, events, line-ups with every player stat (details.type),
team statistics and formations.

Calls: one schedule per season, then up to BATCH matches per call (fixtures/multi). Sportmonks allows 2,000 calls an
hour per entity; with KEEP left the run waits for the hour to reset and goes on. No access (no key, refused, no
answer) is a WARNING and exit 0, like fetch_sportmonks.py.

Sportmonks' terms cover league data (written, 15 Dec 2026): derived numbers only, plus each player's total minutes
and matches as a rating's sample size (league_ratings.py). No access leaves data/sportmonks/leagues/NO_ACCESS
(gitignored; update_local.ps1 then keeps the published league ratings), and a run that reaches Sportmonks removes it.

  python pipeline/fetch_sportmonks_leagues.py              every finished match not yet saved
  python pipeline/fetch_sportmonks_leagues.py --schedules  also refresh the season schedules first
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
RAW = ROOT / "data" / "raw" / "sportmonks" / "leagues"
BASE = "https://api.sportmonks.com/v3/"
LEAGUES = {"premier-league": 8, "la-liga": 564, "bundesliga": 82, "serie-a": 384, "ligue-1": 301}
SEASONS = ["2024/2025", "2025/2026", "2026/2027"]
INCLUDE = "participants;scores;events;lineups.details.type;statistics.type;formations"
FINISHED = {5, 7, 8}   # full time, after extra time, after penalties
BATCH = 25             # matches per fixtures/multi call
GAP_S = 1.0            # one request a second
KEEP = 100             # wait for the hourly reset with this many calls left


NO_ACCESS = Path(__file__).resolve().parent.parent / "data" / "sportmonks" / "leagues" / "NO_ACCESS"


class NoAccess(Exception):
    """Sportmonks cannot be used: no key, a refused request, or no answer."""


def key() -> str:
    env = ROOT / ".env"
    for line in (env.read_text(encoding="utf-8").splitlines() if env.exists() else []):
        if line.startswith("SPORTMONKS_KEY="):
            k = line.split("=", 1)[1].strip().strip("\"'")
            if k:
                return k
    raise NoAccess("SPORTMONKS_KEY is not in .env")


def get(path: str, k: str) -> dict:
    req = urllib.request.Request(BASE + path, headers={"Authorization": k, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            body = json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise NoAccess(f"HTTP {e.code} for {path.split('?')[0]}: {e.read().decode('utf-8', 'ignore')[:300]}") from None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise NoAccess(f"{type(e).__name__} for {path.split('?')[0]}: {e}") from None
    time.sleep(GAP_S)
    left = (body.get("rate_limit") or {})
    if left.get("remaining") is not None and left["remaining"] <= KEEP:
        wait = int(left.get("resets_in_seconds") or 3600) + 5
        print(f"  {left['remaining']} calls left this hour for {left.get('requested_entity')}; waiting {wait // 60} min", flush=True)
        time.sleep(wait)
    return body


def season_ids(k: str, refresh: bool) -> dict:
    f = RAW / "seasons.json"
    if refresh or not f.exists():
        out = {}
        for lg, lid in LEAGUES.items():
            seasons = (get(f"football/leagues/{lid}?include=seasons", k).get("data") or {}).get("seasons") or []
            out[lg] = {s["name"]: s["id"] for s in seasons if s["name"] in SEASONS}
            missing = set(SEASONS) - set(out[lg])
            if missing:
                raise NoAccess(f"{lg}: the plan does not list seasons {sorted(missing)}")
        RAW.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(out, indent=1), encoding="utf-8")
    return json.loads(f.read_text(encoding="utf-8"))


def schedule(lg: str, season: str, sid: int, k: str, refresh: bool) -> list[dict]:
    f = RAW / lg / season.replace("/", "-") / "schedule.json"
    if refresh or not f.exists():
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(get(f"football/schedules/seasons/{sid}", k)), encoding="utf-8")
    out = []
    for st in json.loads(f.read_text(encoding="utf-8")).get("data") or []:
        for r in st.get("rounds") or []:
            out += r.get("fixtures") or []
        for a in st.get("aggregates") or []:
            out += a.get("fixtures") or []
        out += st.get("fixtures") or []
    return list({x["id"]: x for x in out}.values())


def raw_path(lg: str, season: str, fid: int) -> Path:
    return RAW / lg / season.replace("/", "-") / f"fixture_{fid}.json"


def fetch(refresh: bool) -> None:
    k = key()
    ids = season_ids(k, refresh)
    todo = []
    for lg in LEAGUES:
        for season in SEASONS:
            fx = schedule(lg, season, ids[lg][season], k, refresh)
            done = [x for x in fx if x.get("state_id") in FINISHED]
            missing = [x["id"] for x in done if not raw_path(lg, season, x["id"]).exists()]
            print(f"{lg} {season}: {len(fx)} fixtures, {len(done)} finished, {len(done) - len(missing)} saved, {len(missing)} to fetch", flush=True)
            todo += [(lg, season, i) for i in missing]
    saved = 0
    for n in range(0, len(todo), BATCH):
        chunk = todo[n:n + BATCH]
        where = {i: (lg, season) for lg, season, i in chunk}
        body = get(f"football/fixtures/multi/{','.join(str(i) for _, _, i in chunk)}?include={INCLUDE}", k)
        got = body.get("data") or []
        if not got:
            raise NoAccess(f"fixtures {chunk[0][2]}...: {body.get('message')}")
        for fx in got:
            lg, season = where[fx["id"]]
            raw_path(lg, season, fx["id"]).write_text(json.dumps({"data": fx}), encoding="utf-8")
            saved += 1
        print(f"  {saved} of {len(todo)} saved", flush=True)
    print(f"Fetched {saved} matches this run")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--schedules", action="store_true", help="refresh the season list and schedules first")
    a = ap.parse_args(argv)
    try:
        fetch(a.schedules)
    except NoAccess as e:
        print(f"WARNING: no Sportmonks access ({e}). Nothing more fetched; saved matches are kept.")
        NO_ACCESS.parent.mkdir(parents=True, exist_ok=True)
        NO_ACCESS.write_text(str(e), encoding="utf-8")
        return 0
    NO_ACCESS.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
