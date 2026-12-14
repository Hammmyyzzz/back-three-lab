"""Automatic 2026/27 update from the football-data.org API.

1. Fetches every 2026/27 Champions League match from football-data.org
   (v4, competition CL, season 2026): the league phase, and once each draw is
   made the knockout play-offs, round of 16, quarter-finals, semi-finals and final.
2. Rejects unexpected data first (validate: wrong shape, unknown or repeated clubs,
   a matchday outside 1-8, a fixture listed twice, a score that is not a whole number
   from 0 to 15), then checks them against data/raw/cl_2026-27_uefa.csv and stops with an error,
   changing nothing, if anything conflicts: a score, date or matchday that
   differs from a result already in the file, a fixture missing on either side,
   an unknown club, or a result the API no longer reports as finished.
3. Writes the newly finished results (status "played") and any moved kick-off
   dates of matches still to play into the CSV.
   Knockout legs go to data/raw/cl_2026-27_knockout.csv (validate_knockout,
   reconcile_knockout): a newly drawn tie is added as scheduled, results are filled
   in (goals include extra time; a shoot-out is kept as "PEN h-a"), and nothing is
   written if the pairings or hosts break UEFA's rules (bracket.check_knockout,
   rules in bracket_rules.py), a knockout fixture appears before the league phase is
   complete, or anything disagrees with what the file already holds.
4. Refreshes this season's official goals, assists and player stats (fetch_uefa_stats.py --current; a failure there only
   warns), then reruns the full pipeline (parse_matches, analyze, predictor, simulate,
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
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
CSV_PATH = ROOT / "data" / "raw" / "cl_2026-27_uefa.csv"
KO_PATH = ROOT / "data" / "raw" / "cl_2026-27_knockout.csv"
KO_FIELDS = ["round", "leg", "date", "home", "home_goals", "away_goals", "away", "decided", "status"]
# football-data.org knockout stages -> our round names (bracket_rules.ROUNDS)
KO_STAGES = {"PLAYOFFS": "Playoffs", "LAST_16": "Round of 16", "QUARTER_FINALS": "Quarterfinals",
             "SEMI_FINALS": "Semifinals", "FINAL": "Final"}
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


RETRY_SECONDS = 60     # wait before the one refetch after a conflict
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


def _int_goals(x):
    return isinstance(x, int) and not isinstance(x, bool) and 0 <= x <= MAX_GOALS


def ko_score(m):
    """(home goals, away goals, decided) for a finished knockout match; goals include extra time but not the
    shoot-out, which football-data.org adds into fullTime. Raises Conflict on anything inconsistent."""
    sc, label = m["score"], f"{m['homeTeam']['name']} v {m['awayTeam']['name']}"
    dur = sc.get("duration")
    ft = sc.get("fullTime") or {}
    if dur == "REGULAR":
        h, a = ft.get("home"), ft.get("away")
        decided = "FT"
    elif dur in ("EXTRA_TIME", "PENALTY_SHOOTOUT"):
        rt, et = sc.get("regularTime") or {}, sc.get("extraTime") or {}
        try:
            h, a = rt["home"] + et["home"], rt["away"] + et["away"]
        except (KeyError, TypeError):
            raise Conflict(f"{label}: {dur} without regular and extra-time scores")
        decided = "AET"
        if dur == "PENALTY_SHOOTOUT":
            pen = sc.get("penalties") or {}
            ph, pa = pen.get("home"), pen.get("away")
            if not (_int_goals(ph) and _int_goals(pa)) or ph == pa or h != a:
                raise Conflict(f"{label}: shoot-out score {ph!r}-{pa!r} after {h}-{a} does not make sense")
            if (ft.get("home"), ft.get("away")) != (h + ph, a + pa):
                raise Conflict(f"{label}: full-time {ft} is not goals plus shoot-out")
            decided = f"PEN {ph}-{pa}"
    else:
        raise Conflict(f"{label}: unknown duration {dur!r}")
    if not (_int_goals(h) and _int_goals(a)):
        raise Conflict(f"{label}: score {h!r}-{a!r} is not two whole numbers from 0 to {MAX_GOALS}")
    return h, a, decided


def validate_knockout(data):
    """The knockout matches whose two clubs are known (drawn), or Conflict on unexpected data: unknown stage
    or club, a leg other than 1-2 (none for the final), a match id or fixture twice, a bad score."""
    problems, out, ids, seen = [], [], set(), set()
    for i, m in enumerate(data["matches"]):
        if not isinstance(m, dict) or m.get("stage") in (None, "LEAGUE_STAGE"):
            continue
        stage = m["stage"]
        if stage not in KO_STAGES:
            problems.append(f"match #{i}: unknown stage {stage!r}")
            continue
        try:
            home, away = (m["homeTeam"] or {}).get("name"), (m["awayTeam"] or {}).get("name")
            mid, md, status, when = m["id"], m["matchday"], m["status"], m["utcDate"]
        except (KeyError, TypeError):
            problems.append(f"match #{i}: missing fields")
            continue
        if home is None and away is None:
            continue          # not drawn yet
        label = f"{KO_STAGES[stage]}: {home} v {away}"
        if home is None or away is None:
            problems.append(f"{label}: only one club known")
            continue
        for t in (home, away):
            if t not in TEAM_NAMES:
                problems.append(f"{label}: unknown club {t!r} (add it to TEAM_NAMES if it is real)")
        if home == away:
            problems.append(f"{label}: a club playing itself")
        if stage == "FINAL":
            if md not in (None, 1):
                problems.append(f"{label}: the final has matchday {md!r}")
        elif md not in (1, 2):
            problems.append(f"{label}: leg {md!r} is not 1 or 2")
        try:
            local_date(when)
        except (ValueError, AttributeError, TypeError):
            problems.append(f"{label}: unreadable date {when!r}")
        if mid in ids or (stage, home, away) in seen:
            problems.append(f"{label}: listed twice")
        ids.add(mid); seen.add((stage, home, away))
        if status == "FINISHED":
            try:
                ko_score(m)
            except Conflict as e:
                problems.append(str(e))
        out.append(m)
    if problems:
        raise Conflict("\n  ".join(["football-data.org sent unexpected knockout data; nothing was changed:"] + problems))
    return out


def read_ko():
    raw = KO_PATH.read_bytes()
    newline = "\r\n" if b"\r\n" in raw else "\n"
    lines = raw.decode("utf-8").splitlines()
    assert lines and lines[0].split(",") == KO_FIELDS, f"unexpected columns in {KO_PATH.name}"
    return list(csv.DictReader(lines)), newline


def write_ko(rows, newline):
    order = {r: i for i, r in enumerate(KO_STAGES.values())}
    rows = sorted(rows, key=lambda r: (order[r["round"]], r["date"], int(r["leg"]), r["home"]))
    with KO_PATH.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=KO_FIELDS, lineterminator=newline)
        w.writeheader()
        w.writerows(rows)


def reconcile_knockout(rows, matches, league_rows):
    """Return (updated knockout rows, changes); raise Conflict on any disagreement or rule break."""
    problems, changes = [], []
    by_key = {(r["round"], r["home"], r["away"]): dict(r) for r in rows}
    seen = set()
    for m in matches:
        rnd = KO_STAGES[m["stage"]]
        home, away = TEAM_NAMES[m["homeTeam"]["name"]], TEAM_NAMES[m["awayTeam"]["name"]]
        leg = str(m["matchday"] or 1)
        key, label = (rnd, home, away), f"{rnd} {home} v {away}"
        seen.add(key)
        date, status = local_date(m["utcDate"]), m["status"]
        row = by_key.get(key)
        if row is None:
            row = {"round": rnd, "leg": leg, "date": date, "home": home, "home_goals": "", "away_goals": "",
                   "away": away, "decided": "", "status": "scheduled"}
            changes.append(f"drawn   {label} (leg {leg}, {date})")
        elif row["leg"] != leg:
            problems.append(f"{label}: leg {leg} in the API, {row['leg']} in the file")
            continue
        if status == "FINISHED":
            h, a, decided = ko_score(m)
            if date != row["date"] and row["status"] == "played":
                problems.append(f"{label}: played {date} per the API, file says {row['date']}")
            if row["status"] == "played":
                if (int(row["home_goals"]), int(row["away_goals"]), row["decided"]) != (h, a, decided):
                    problems.append(f"{label}: API {h}-{a} {decided}, file has "
                                    f"{row['home_goals']}-{row['away_goals']} {row['decided']}")
            else:
                if leg == "1" and rnd != "Final" and decided != "FT":
                    problems.append(f"{label}: a first leg cannot go to extra time")
                row.update(date=date, home_goals=str(h), away_goals=str(a), decided=decided, status="played")
                changes.append(f"result  {label} {h}-{a}" + ("" if decided == "FT" else f" ({decided})"))
        elif status in NOT_PLAYED:
            if row["status"] == "played":
                problems.append(f"{label}: file has a result but the API status is {status}")
            elif date != row["date"]:
                changes.append(f"moved   {label}: {row['date']} -> {date}")
                row["date"] = date
        else:
            problems.append(f"{label}: API status {status} needs a manual decision")
        by_key[key] = row
    for key in by_key.keys() - seen:
        problems.append(f"{key[0]} {key[1]} v {key[2]}: in the file but not returned by the API")
    if problems:
        raise Conflict("\n  ".join(["football-data.org disagrees with the knockout file; nothing was changed:"] + problems))
    new_rows = list(by_key.values())
    if new_rows:
        _check_rules(new_rows, league_rows)
    return new_rows, changes


def _check_rules(ko_rows, league_rows):
    """Stop if knockout fixtures exist before the league phase is complete, or break UEFA's rules."""
    sys.path.insert(0, str(ROOT / "pipeline"))
    import pandas as pd
    import bracket
    import league_table
    from parse_matches import short
    if sum(r["status"] == "played" for r in league_rows) != LEAGUE_MATCHES:
        raise Conflict("knockout fixtures from football-data.org before the league phase is complete")
    lg = pd.DataFrame([{"home": short(r["home"]), "away": short(r["away"]), "home_goals": int(r["home_goals"]),
                        "away_goals": int(r["away_goals"])} for r in league_rows])
    try:
        table = league_table.ranks(lg, strict=True)
    except ValueError as e:
        raise Conflict(f"final league table: {e}; settle it by hand from UEFA.com before the bracket can be checked")
    legs = [{"round": r["round"], "leg": int(r["leg"]), "date": r["date"], "home": short(r["home"]),
             "away": short(r["away"]), "status": r["status"],
             "home_goals": int(r["home_goals"]) if r["status"] == "played" else None,
             "away_goals": int(r["away_goals"]) if r["status"] == "played" else None,
             "decided": r["decided"]} for r in ko_rows]
    problems = bracket.check_knockout(table, legs)
    if problems:
        raise Conflict("\n  ".join(["the knockout fixtures break UEFA's rules; nothing was changed:"] + problems))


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


def refresh_scoring():
    """This season's official goals, assists and player stats (fetch_uefa_stats.py --current). If UEFA's feed fails,
    the results update still goes ahead on the figures already in data/players_uefa.csv and players_uefa_stats.csv."""
    try:
        subprocess.run([sys.executable, str(ROOT / "pipeline" / "fetch_uefa_stats.py"), "--current"], cwd=ROOT,
                       check=True, timeout=600)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
        print(f"WARNING: UEFA goals and assists not refreshed ({e}); keeping data/players_uefa.csv as it is")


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

    key = api_key()
    rows, newline = read_csv()
    ko_rows, ko_newline = read_ko()
    for attempt in (1, 2):
        data = fetch_matches(key)
        try:
            matches = validate(data)
            new_rows, changes = reconcile(rows, matches)
            ko_matches = validate_knockout(data)
            new_ko, ko_changes = reconcile_knockout(ko_rows, ko_matches, new_rows)
            break
        except Conflict as e:
            # football-data.org now and then serves a stale copy (finished matches listed as TIMED).
            # Fetch once more before calling it a conflict; nothing has been written either way.
            if attempt == 2:
                sys.exit(f"ERROR: {e}")
            print(f"Conflict on first fetch ({e}); fetching again in {RETRY_SECONDS} s")
            time.sleep(RETRY_SECONDS)
    played = sum(r["status"] == "played" for r in new_rows)
    print(f"football-data.org: {len(matches)} league-phase matches checked, no conflicts; "
          f"{played}/{len(new_rows)} played after this update")
    if ko_matches:
        print(f"knockout: {len(ko_matches)} drawn matches checked against UEFA's rules, no conflicts")
    for c in changes + ko_changes:
        print("  " + c)
    if not changes and not ko_changes:
        print("No new results.")
    if args.dry_run:
        return
    if changes:
        write_csv(new_rows, newline)
        print(f"Updated {CSV_PATH.relative_to(ROOT)}")
    if ko_changes:
        write_ko(new_ko, ko_newline)
        print(f"Updated {KO_PATH.relative_to(ROOT)}")
    changes = changes + ko_changes
    if not args.no_pipeline:
        refresh_scoring()
        run_pipeline(args.log_predictions)


if __name__ == "__main__":
    main()
