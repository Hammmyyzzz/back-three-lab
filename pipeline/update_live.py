"""Automatic 2026/27 update from the football-data.org API.

1. Fetches every 2026/27 Champions League league-phase match from
   football-data.org (v4, competition CL, season 2026).
2. Rejects unexpected data first (validate: wrong shape, unknown or repeated clubs,
   a matchday outside 1-8, a fixture listed twice, a score that is not a whole number
   from 0 to 15), then checks them against data/raw/cl_2026-27_uefa.csv and stops with an error,
   changing nothing, if anything conflicts: a score, date or matchday that
   differs from a result already in the file, a fixture missing on either side,
   an unknown club, or a result the API no longer reports as finished.
3. Writes the newly finished results (status "played") and any moved kick-off
   dates of matches still to play into the CSV.
4. Reruns the full pipeline (parse_matches, analyze, predictor, simulate,
   availability, ratings, ratings --preview (the local Sportmonks preview; a no-op
   without local Sportmonks data), team_ranges, track_record, readme_results, og_image) and
   copies data/app_data.json to app/ and web/public/. With --log-predictions
   (the scheduled workflow), log_predictions.py appends forecasts for fixtures
   not yet logged to data/predictions_log.csv right after simulate.py.

The API key comes from the FOOTBALL_DATA_KEY environment variable, or from
FOOTBALL_DATA_KEY=... in the repo's .env file.

Usage:
  python pipeline/update_live.py              fetch, check, write, rebuild
  python pipeline/update_live.py --dry-run    fetch and check only, write nothing
  python pipeline/update_live.py --no-pipeline  update the CSV but skip the rebuild
  python pipeline/update_live.py --pipeline-only  rebuild only, no football-data.org
  python pipeline/update_live.py --log-predictions  also log new forecasts (workflow only)
"""
import argparse
import csv
import json
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
CSV_PATH = ROOT / "data" / "raw" / "cl_2026-27_uefa.csv"
API_URL = "https://api.football-data.org/v4/competitions/CL/matches?season=2026"
# UEFA.com (and so the CSV) gives match dates in Central European time.
LOCAL_TZ = ZoneInfo("Europe/Paris")
FIELDS = ["matchday", "date", "home", "home_goals", "away_goals", "away", "status"]
PIPELINE = ["parse_matches.py", "analyze.py", "predictor.py", "simulate.py", "availability.py",
            "ratings.py", "ratings.py --preview", "team_ranges.py", "track_record.py", "build_db.py", "readme_results.py", "og_image.py"]

# football-data.org club names -> the UEFA.com spellings used in the CSV.
# A club missing here stops the update rather than guessing.
TEAM_NAMES = {
    "AS Roma": "Roma", "Arsenal FC": "Arsenal", "Aston Villa FC": "Aston Villa",
    "Borussia Dortmund": "Borussia Dortmund", "Club Atlético de Madrid": "Atlético de Madrid",
    "Club Brugge KV": "Club Brugge", "Como 1907": "Como", "FC Barcelona": "Barcelona",
    "FC Bayern München": "Bayern München", "FC Internazionale Milano": "Inter", "FC Porto": "Porto",
    "FK Bodø/Glimt": "Bodø/Glimt", "FK Shakhtar Donetsk": "Shakhtar Donetsk",
    "Fenerbahçe SK": "Fenerbahçe", "Feyenoord Rotterdam": "Feyenoord", "Galatasaray SK": "Galatasaray",
    "LASK Linz": "LASK", "Lille OSC": "Lille", "Liverpool FC": "Liverpool",
    "Manchester City FC": "Manchester City", "Manchester United FC": "Manchester United",
    "PAE AEK": "AEK Athens", "PSV": "PSV Eindhoven", "Paris Saint-Germain FC": "Paris Saint-Germain",
    "RB Leipzig": "Leipzig", "Racing Club de Lens": "Lens", "Real Betis Balompié": "Real Betis",
    "Real Madrid CF": "Real Madrid", "SK Slavia Praha": "Slavia Praha", "SSC Napoli": "Napoli",
    "Sabah FK": "Sabah", "Sporting Clube de Portugal": "Sporting CP", "VfB Stuttgart": "Stuttgart",
    "Viking FK": "Viking", "Villarreal CF": "Villarreal", "ŠK Slovan Bratislava": "Slovan Bratislava",
}
# API statuses for a match not yet decided; it stays "scheduled" in the CSV.
NOT_PLAYED = {"SCHEDULED", "TIMED", "IN_PLAY", "PAUSED", "POSTPONED", "SUSPENDED"}


class Conflict(Exception):
    pass


def api_key():
    key = os.environ.get("FOOTBALL_DATA_KEY", "").strip()
    env = ROOT / ".env"
    if not key and env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            name, _, value = line.partition("=")
            if name.strip() == "FOOTBALL_DATA_KEY":
                key = value.strip().strip('"').strip("'")
    if not key:
        sys.exit("FOOTBALL_DATA_KEY is not set (environment variable or .env)")
    return key


def fetch_matches(key):
    """The raw API response (checked by validate before anything uses it). The key goes only in the header."""
    req = urllib.request.Request(API_URL, headers={"X-Auth-Token": key})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as e:
        sys.exit(f"football-data.org returned HTTP {e.code}: {e.read().decode('utf-8', 'replace')[:300]}")
    except (urllib.error.URLError, json.JSONDecodeError) as e:
        sys.exit(f"football-data.org could not be read: {type(e).__name__}")


MAX_GOALS = 15          # a league-phase score above this is treated as bad data, not a result
LEAGUE_MATCHES = 144    # 36 clubs, 8 matches each
MATCHDAYS = range(1, 9)


def validate(data):
    """The league-phase matches from an API response, or Conflict on anything unexpected: a response
    of the wrong shape, an unknown club, a club playing itself, a matchday outside 1-8, a fixture or
    match id listed twice, more than 144 matches, or a score that is not a whole number from 0 to 15."""
    if not isinstance(data, dict) or not isinstance(data.get("matches"), list):
        raise Conflict("football-data.org response has no list of matches")
    problems, out, ids, pairs = [], [], set(), set()
    for i, m in enumerate(data["matches"]):
        if not isinstance(m, dict) or not isinstance(m.get("stage"), str):
            problems.append(f"match #{i}: not a match record")
            continue
        if m["stage"] != "LEAGUE_STAGE":
            continue
        try:
            home, away = m["homeTeam"]["name"], m["awayTeam"]["name"]
            mid, md, status, when = m["id"], m["matchday"], m["status"], m["utcDate"]
            score = m["score"]
        except (KeyError, TypeError):
            problems.append(f"match #{i}: missing fields")
            continue
        label = f"{home} v {away}"
        if not all(isinstance(x, str) for x in (home, away, status, when)):
            problems.append(f"match #{i}: team names, status or date are not text")
            continue
        for t in (home, away):
            if t not in TEAM_NAMES:
                problems.append(f"{label}: unknown club {t!r} (add it to TEAM_NAMES if it is real)")
        if home == away:
            problems.append(f"{label}: a club playing itself")
        if not isinstance(md, int) or isinstance(md, bool) or md not in MATCHDAYS:
            problems.append(f"{label}: matchday {md!r} is not 1-8")
        try:
            local_date(when)
        except (ValueError, AttributeError):
            problems.append(f"{label}: unreadable date {when!r}")
        if mid in ids:
            problems.append(f"{label}: match id {mid} listed twice")
        if (home, away) in pairs:
            problems.append(f"{label}: fixture listed twice")
        ids.add(mid)
        pairs.add((home, away))
        if status == "FINISHED":
            ft = (score or {}).get("fullTime") if isinstance(score, dict) else None
            goals = [ft.get("home"), ft.get("away")] if isinstance(ft, dict) else [None, None]
            for g in goals:
                if g is not None and (not isinstance(g, int) or isinstance(g, bool) or not 0 <= g <= MAX_GOALS):
                    problems.append(f"{label}: score {goals[0]!r}-{goals[1]!r} is not two whole numbers from 0 to {MAX_GOALS}")
                    break
        out.append(m)
    if len(out) > LEAGUE_MATCHES:
        problems.append(f"{len(out)} league-phase matches, more than {LEAGUE_MATCHES}")
    if problems:
        raise Conflict("\n  ".join(["football-data.org sent unexpected data; nothing was changed:"] + problems))
    return out


def read_csv():
    raw = CSV_PATH.read_bytes()
    newline = "\r\n" if b"\r\n" in raw else "\n"
    rows = list(csv.DictReader(raw.decode("utf-8").splitlines()))
    assert rows and list(rows[0]) == FIELDS, f"unexpected columns in {CSV_PATH.name}"
    return rows, newline


def write_csv(rows, newline):
    with CSV_PATH.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, lineterminator=newline)
        w.writeheader()
        w.writerows(rows)


def local_date(utc):
    return datetime.fromisoformat(utc.replace("Z", "+00:00")).astimezone(LOCAL_TZ).strftime("%Y-%m-%d")


def reconcile(rows, matches):
    """Return (updated rows, list of change descriptions); raise Conflict on any disagreement."""
    problems, changes = [], []
    by_pair = {(r["home"], r["away"]): dict(r) for r in rows}
    seen = set()
    unknown = sorted({t for m in matches for t in (m["homeTeam"]["name"], m["awayTeam"]["name"])} - set(TEAM_NAMES))
    if unknown:
        raise Conflict(f"unknown club name(s) from the API, add them to TEAM_NAMES: {unknown}")
    for m in matches:
        home, away = TEAM_NAMES[m["homeTeam"]["name"]], TEAM_NAMES[m["awayTeam"]["name"]]
        label = f"{home} v {away}"
        row = by_pair.get((home, away))
        if row is None:
            problems.append(f"{label}: in the API but not in the CSV")
            continue
        if (home, away) in seen:
            problems.append(f"{label}: listed twice by the API")
            continue
        seen.add((home, away))
        if m["matchday"] != int(row["matchday"]):
            problems.append(f"{label}: matchday {m['matchday']} in the API, {row['matchday']} in the CSV")
        date, status = local_date(m["utcDate"]), m["status"]

        if status == "FINISHED":
            if m["score"]["duration"] != "REGULAR":
                problems.append(f"{label}: league match finished with duration {m['score']['duration']}")
                continue
            hg, ag = m["score"]["fullTime"]["home"], m["score"]["fullTime"]["away"]
            if hg is None or ag is None:
                problems.append(f"{label}: finished in the API but has no full-time score")
                continue
            if date != row["date"]:
                problems.append(f"{label}: played {date} per the API, CSV says {row['date']}")
            if row["status"] == "played":
                if (int(row["home_goals"]), int(row["away_goals"])) != (hg, ag):
                    problems.append(f"{label}: API score {hg}-{ag}, CSV has {row['home_goals']}-{row['away_goals']}")
            elif row["status"] == "scheduled":
                row.update(home_goals=str(hg), away_goals=str(ag), status="played")
                changes.append(f"result  MD{row['matchday']} {home} {hg}-{ag} {away}")
            else:
                problems.append(f"{label}: unexpected CSV status {row['status']!r}")
        elif status in NOT_PLAYED:
            if row["status"] == "played":
                problems.append(f"{label}: CSV has a result ({row['home_goals']}-{row['away_goals']}) "
                                f"but the API status is {status}")
            elif date != row["date"]:
                changes.append(f"moved   MD{row['matchday']} {label}: {row['date']} -> {date}")
                row["date"] = date
            if status in ("POSTPONED", "SUSPENDED"):
                print(f"note: {label} is {status} in the API")
        else:  # AWARDED, CANCELLED or anything new: needs a person to decide.
            problems.append(f"{label}: API status {status} needs a manual decision")
        by_pair[(home, away)] = row

    for pair in by_pair.keys() - seen:
        problems.append(f"{pair[0]} v {pair[1]}: in the CSV but not returned by the API")
    if problems:
        raise Conflict("\n  ".join(["football-data.org disagrees with the CSV; nothing was changed:"] + problems))
    return [by_pair[(r["home"], r["away"])] for r in rows], changes


def run_pipeline(log_predictions: bool = False):
    scripts = list(PIPELINE)
    if log_predictions:   # forecasts from the fresh fit, logged before anything else can touch them
        scripts.insert(scripts.index("simulate.py") + 1, "log_predictions.py")
    for script in scripts:
        print(f"--- {script}", flush=True)
        name, *args = script.split()
        subprocess.run([sys.executable, str(ROOT / "pipeline" / name), *args], cwd=ROOT, check=True)
    for dest in (ROOT / "app" / "app_data.json", ROOT / "web" / "public" / "app_data.json"):
        shutil.copyfile(ROOT / "data" / "app_data.json", dest)
    print("Copied data/app_data.json to app/ and web/public/")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--dry-run", action="store_true", help="fetch and check only; write nothing")
    ap.add_argument("--no-pipeline", action="store_true", help="update the CSV but skip the rebuild")
    ap.add_argument("--log-predictions", action="store_true",
                    help="append forecasts for fixtures not yet logged to data/predictions_log.csv")
    ap.add_argument("--pipeline-only", action="store_true",
                    help="skip football-data.org; only rerun the pipeline and copy app_data.json")
    args = ap.parse_args()
    if args.pipeline_only:
        run_pipeline(args.log_predictions)
        return

    data = fetch_matches(api_key())
    rows, newline = read_csv()
    try:
        matches = validate(data)
        new_rows, changes = reconcile(rows, matches)
    except Conflict as e:
        sys.exit(f"ERROR: {e}")
    played = sum(r["status"] == "played" for r in new_rows)
    print(f"football-data.org: {len(matches)} league-phase matches checked, no conflicts; "
          f"{played}/{len(new_rows)} played after this update")
    for c in changes:
        print("  " + c)
    if not changes:
        print("No new results.")
    if args.dry_run:
        return
    if changes:
        write_csv(new_rows, newline)
        print(f"Updated {CSV_PATH.relative_to(ROOT)}")
    if not args.no_pipeline:
        run_pipeline(args.log_predictions)


if __name__ == "__main__":
    main()
