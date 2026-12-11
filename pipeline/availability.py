"""Player availability for 2026/27, from a hand-kept file.

Reads data/availability_2026-27.csv (one row per absent or doubtful player:
matchday, team, player, status, source_url, date_checked, out_until) and adds an
"availability" block to data/app_data.json for the Predictor.

A row without `out_until` covers one league-phase match: the club's match on that
matchday. A row with `out_until` (YYYY-MM-DD, the expected return) covers every
Champions League match of the club from that matchday on, knockouts included, dated
on or before that day (knockout dates: bracket_rules.KO_CALENDAR).

For a match, over the injured/suspended players a row covers:
  * attack share  = (their goals + assists) / (the club's goals + assists), 2026/27 Champions League
  * defence share = (their minutes, defenders and goalkeepers only)
                    / (all the club's defenders' and goalkeepers' minutes)
  * attack factor  = 1 - min(CAP, attack share  x (1 - REPLACEMENT))
  * defence factor = 1 + min(CAP, defence share x (1 - REPLACEMENT))
REPLACEMENT (0.5): whoever plays instead is assumed to produce half of what the missing player did, so only
half of his share is lost. CAP (0.2): however many players are out, a club's expected goals fall by at most
20% and its opponent's rise by at most 20%. Both are assumptions, not fitted (there is no injury history).
The club's expected goals are multiplied by its attack factor, and the
opponent's expected goals by the club's defence factor. "doubtful" players
are listed but not counted.

Player stats come from data/players_advanced.csv (FBref). It has no xG, so the
attack share uses goals + assists. A player's position is FBref's first listed
one ("DFMF" counts as a defender, "MFDF" does not).

This is an ADJUSTMENT on top of the walk-forward-tested goals model, not part of
it: there is no historical injury data to test it on. The tested simulations and
fixture forecasts never use it; simulate.py runs the same simulations a second time
with it (`with_absences` in app_data.json) so the two can be shown side by side.

Any problem in the file (unknown club or player, bad status, matchday, link or
date, a player listed twice for one match) stops the pipeline with an error.

Run after simulate.py (which imports `load_entries` and `factors` from here).
"""
import csv
import difflib
import json
import sys
import unicodedata
from datetime import date
from pathlib import Path

import pandas as pd

import player_source

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
AVAIL = DATA / "availability_2026-27.csv"
FIELDS = ["matchday", "team", "player", "status", "injury", "injury_date", "out_until", "player_data",
          "source_url", "source_url_2", "date_checked"]
UNKNOWN = "unknown"
COUNTED = {"injured", "suspended"}
STATUSES = COUNTED | {"doubtful"}
# FBref club names -> the names used everywhere else in the app.
FBREF_TEAM = {"Manchester City": "Man City", "Manchester Utd": "Man United", "Paris SG": "PSG",
              "Sabah FK": "Sabah", "Shakhtar D.": "Shakhtar Donetsk"}
COVERAGE = DATA / "availability_coverage_2026-27.csv"   # how well each club's absences were researched
COVERAGE_LEVELS = ("good", "limited", "poor")
# Until every club is researched to at least "limited", the known-absences figures are not published:
# otherwise researched clubs are penalised while clubs with research gaps look fully fit.
HIDDEN_NOTE = "Known-absences view returns once injury research covers every club."
REPLACEMENT = 0.5   # share of a missing player's output his replacement is assumed to make up
CAP = 0.2           # the most a club's expected goals can fall, or its opponent's rise, from absences
METHOD = ("Expected goals x (1 - missing players' share of the club's 2026/27 Champions League goals "
          "+ assists, halved because a replacement is assumed to produce about half as much); opponent's "
          "expected goals x (1 + missing defenders' and goalkeepers' share of the club's defender and "
          "goalkeeper minutes, also halved). Neither change goes beyond 20%. Doubtful players are shown "
          "but not counted.")


def norm(s):
    return unicodedata.normalize("NFC", str(s)).strip()


def load_players():
    adv = player_source.season_totals(player_source.source())
    adv = adv[adv.season == "2026/27"].copy()
    adv["team"] = adv.team.map(lambda t: FBREF_TEAM.get(t, t))
    adv["player"] = adv.player.map(norm)   # display label: the name, with the club where two players share it
    adv["name"] = adv.name.map(norm)
    adv[["goals", "assists", "minutes"]] = adv[["goals", "assists", "minutes"]].fillna(0)
    adv["ga"] = adv.goals + adv.assists
    adv["defender"] = adv.position.fillna("").str[:2].isin(["DF", "GK"])
    return adv


def read_rows():
    with AVAIL.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if reader.fieldnames != FIELDS:
            sys.exit(f"ERROR: {AVAIL.name} must have the columns {','.join(FIELDS)}; found {reader.fieldnames}")
        return [(i, {k: norm(v or "") for k, v in r.items()}) for i, r in enumerate(reader, start=2)
                if any((v or "").strip() for v in r.values())]


def club_dates():
    """{club: {matchday: date}} for every 2026/27 league-phase match, played or not."""
    played = pd.read_csv(DATA / "matches.csv")
    played = played[(played.season == "2026/27") & (played.phase == "League")]
    fx = pd.read_csv(DATA / "fixtures.csv")
    out = {}
    for df in (played, fx):
        for r in df.itertuples():
            md = int(str(r.round).rsplit(" ", 1)[-1])
            for t in (r.home, r.away):
                out.setdefault(t, {})[md] = str(r.date)
    return out


def covers(e, team, day, md=None):
    """Does entry e cover the club's match on `day` (YYYY-MM-DD)? md: its league matchday, None for a knockout.
    out_until "unknown" (doubtful players only) is open-ended."""
    if e["team"] != team:
        return False
    if not e["out_until"]:
        return md == e["md"]
    return (e["out_until"] == UNKNOWN or day <= e["out_until"]) and (md is None or md >= e["md"])


def factors(entries, team, day, md=None, replacement=REPLACEMENT, cap=CAP):
    """(attack factor, defence factor) for the club's match on `day`, from the counted entries covering it:
    the missing shares, less what replacements make up, capped."""
    hit = [e for e in entries if e["counted"] and covers(e, team, day, md)]
    keep = 1 - replacement
    return (1 - min(cap, keep * sum(e["attack_share"] for e in hit)),
            1 + min(cap, keep * sum(e["defence_share"] for e in hit)))


def _is_date(v):
    try:
        date.fromisoformat(v)
        return True
    except ValueError:
        return False


def load_entries(clubs, adv=None):
    """Every row of the file, checked, with its player's shares. Stops the pipeline on any problem."""
    adv = load_players() if adv is None else adv
    dates = club_dates()
    problems, entries = [], []
    for line, r in read_rows():
        where = f"line {line}"
        if not r["matchday"].isdigit() or not 1 <= int(r["matchday"]) <= 8:
            problems.append(f"{where}: matchday {r['matchday']!r} must be 1-8")
            continue
        md = int(r["matchday"])
        if r["team"] not in clubs:
            near = difflib.get_close_matches(r["team"], sorted(clubs), n=3)
            problems.append(f"{where}: unknown club {r['team']!r}" + (f" (did you mean {', '.join(near)}?)" if near else ""))
            continue
        squad = adv[adv.team == r["team"]]
        match = squad[(squad.player == r["player"]) | (squad.name == r["player"])]
        if r["player_data"] not in ("yes", "no"):
            problems.append(f"{where}: player_data must be yes or no")
            continue
        # "yes" must match the player data and "no" must not, so a misspelt name never slips through either way.
        if r["player_data"] == "yes" and match.empty:
            near = difflib.get_close_matches(r["player"], list(squad.player), n=3, cutoff=0.5)
            problems.append(f"{where}: {r['player']!r} is not in the 2026/27 player data for {r['team']}"
                            + (f" (did you mean {', '.join(near)}?)" if near else "") + "; if so, set player_data to no")
            continue
        if r["player_data"] == "no" and not match.empty:
            problems.append(f"{where}: {r['player']!r} is in the 2026/27 player data for {r['team']}; set player_data to yes")
            continue
        if match.pid.nunique() > 1:
            problems.append(f"{where}: {r['player']!r} is more than one player at {r['team']}; use one of "
                            + ", ".join(sorted(set(match.player))))
            continue
        if r["status"] not in STATUSES:
            problems.append(f"{where}: status {r['status']!r} must be one of {', '.join(sorted(STATUSES))}")
        if not r["injury"]:
            problems.append(f"{where}: injury must say what it is (an injury type, or the reason for a suspension)")
        for col in ("source_url", "source_url_2"):
            if (col == "source_url" or r[col]) and not r[col].startswith(("https://", "http://")):
                problems.append(f"{where}: {col} must be a web link starting with https://")
        if not _is_date(r["date_checked"]):
            problems.append(f"{where}: date_checked {r['date_checked']!r} must be YYYY-MM-DD")
        if r["injury_date"] != UNKNOWN and not _is_date(r["injury_date"]):
            problems.append(f"{where}: injury_date {r['injury_date']!r} must be YYYY-MM-DD or unknown")
        if r["out_until"] == UNKNOWN:
            if r["status"] != "doubtful":
                problems.append(f"{where}: an unknown return is only allowed for a doubtful player")
        elif r["out_until"] and not _is_date(r["out_until"]):
            problems.append(f"{where}: out_until {r['out_until']!r} must be YYYY-MM-DD, unknown or empty")
        day = dates.get(r["team"], {}).get(md)
        if _is_date(r["out_until"]) and day and r["out_until"] < day:
            problems.append(f"{where}: out_until {r['out_until']} is before the club's matchday {md} match ({day})")
        p = match.iloc[0] if not match.empty else None
        team_ga = float(squad.ga.sum())
        team_def_min = float(squad[squad.defender].minutes.sum())
        entries.append({"line": line, "md": md, "team": r["team"], "player": r["player"], "status": r["status"],
                        "counted": r["status"] in COUNTED and p is not None, "out_until": r["out_until"],
                        "injury": r["injury"], "injury_date": r["injury_date"],
                        "source_url": r["source_url"], "source_url_2": r["source_url_2"],
                        "date_checked": r["date_checked"], "p": p,
                        "key": p.pid if p is not None else r["player"],
                        "attack_share": float(p.ga) / team_ga if p is not None and team_ga else 0.0,
                        "defence_share": float(p.minutes) / team_def_min
                        if p is not None and p.defender and team_def_min else 0.0,
                        "team_ga": team_ga, "team_def_min": team_def_min})
    # A player listed twice for one league match (two rows covering the same matchday).
    for i, a in enumerate(entries):
        for b in entries[i + 1:]:
            if a["team"] != b["team"] or a["key"] != b["key"]:
                continue
            both = [m for m, d in sorted(dates.get(a["team"], {}).items())
                    if covers(a, a["team"], d, m) and covers(b, b["team"], d, m)]
            if both or (a["md"] == b["md"] and not a["out_until"] and not b["out_until"]):
                problems.append(f"line {b['line']}: {b['player']} ({b['team']}) is already listed for matchday "
                                f"{(both or [b['md']])[0]} on line {a['line']}")
    if problems:
        sys.exit("ERROR: " + AVAIL.name + " has problems; nothing was built:\n  " + "\n  ".join(problems))
    return entries


def coverage():
    """{club: coverage level} for this season's 36 clubs, from the coverage file; stops the pipeline if a club is
    missing or extra, or a level is wrong."""
    clubs = set(club_dates())
    with COVERAGE.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    got = {norm(r["team"]): norm(r["coverage"]) for r in rows}
    problems = [f"{c}: no coverage row" for c in sorted(set(clubs) - set(got))]
    problems += [f"{c}: not a club this season" for c in sorted(set(got) - set(clubs))]
    problems += [f"{c}: coverage {v!r} must be one of {', '.join(COVERAGE_LEVELS)}"
                 for c, v in sorted(got.items()) if v not in COVERAGE_LEVELS]
    if problems:
        sys.exit("ERROR: " + COVERAGE.name + " has problems; nothing was built:\n  " + "\n  ".join(problems))
    return got


def published():
    """(True, []) when every club has at least limited coverage, else (False, the clubs still poor)."""
    poor = sorted(c for c, v in coverage().items() if v == "poor")
    return not poor, poor


def player_entry(e):
    p = e["p"]
    return {"player": e["player"], "status": e["status"], "counted": e["counted"],
            "in_player_data": p is not None,
            "position": p.position if p is not None else None, "defender": bool(p.defender) if p is not None else False,
            "goals": int(p.goals) if p is not None else 0, "assists": int(p.assists) if p is not None else 0,
            "minutes": int(p.minutes) if p is not None else 0,
            "attack_share": round(e["attack_share"], 4), "defence_share": round(e["defence_share"], 4),
            "injury": e["injury"], "injury_date": e["injury_date"],
            "from_matchday": e["md"], "out_until": e["out_until"] or None,
            "source_url": e["source_url"], "source_url_2": e["source_url_2"] or None,
            "date_checked": e["date_checked"]}


def main():
    app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
    adv = load_players()
    entries = load_entries(set(app["predictor"]["teams"]), adv)
    fixtures = pd.read_csv(DATA / "fixtures.csv")
    fixtures["md"] = fixtures["round"].str.extract(r"(\d+)$").astype(int)
    # Each club's next league-phase match (the first unplayed one).
    nxt = {}
    for r in fixtures.sort_values(["md", "date"]).itertuples():
        for team, opp in ((r.home, r.away), (r.away, r.home)):
            nxt.setdefault(team, {"matchday": int(r.md), "date": r.date, "opponent": opp})

    teams = {}
    for team, n in sorted(nxt.items()):
        rows = [e for e in entries if covers(e, team, n["date"], n["matchday"])]
        if not rows:
            continue
        att, dfn = factors(entries, team, n["date"], n["matchday"])
        teams[team] = {**n, "attack_factor": round(att, 4), "defence_factor": round(dfn, 4),
                       "team_goals_assists": int(rows[0]["team_ga"]),
                       "team_defender_minutes": int(rows[0]["team_def_min"]),
                       "players": [player_entry(e) for e in rows]}

    shown, poor = published()
    if not shown:
        teams = {}   # nothing per club until every club is researched (see HIDDEN_NOTE)
    app["availability"] = {
        "published": shown, "hidden_note": None if shown else HIDDEN_NOTE,
        "label": "Adjustment for missing players, not part of the tested model",
        "method": METHOD,
        "replacement": REPLACEMENT, "cap": CAP,
        "stats_source": f"{player_source.LABEL[player_source.source()]} (2026/27 Champions League)",
        "teams": teams,
    }
    (DATA / "app_data.json").write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
    listed = sum(len(t["players"]) for t in teams.values())
    print(f"Availability: {len(entries)} rows read, {listed} for {len(teams)} clubs' next matches")
    for team, t in teams.items():
        print(f"  {team} MD{t['matchday']}: attack x{t['attack_factor']}, opponent x{t['defence_factor']}, "
              + ", ".join(f"{p['player']} ({p['status']})" for p in t["players"]))


if __name__ == "__main__":
    main()
