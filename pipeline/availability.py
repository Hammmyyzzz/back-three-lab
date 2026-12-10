"""Player availability for upcoming 2026/27 fixtures, from a hand-kept file.

Reads data/availability_2026-27.csv (one row per absent or doubtful player:
matchday, team, player, status, source_url, date_checked) and adds an
"availability" block to data/app_data.json for the Predictor.

For each club's next league-phase match:
  * attack factor  = 1 - (injured/suspended players' goals + assists)
                         / (the club's goals + assists), 2026/27 Champions League
  * defence factor = 1 + (injured/suspended defenders' and goalkeepers' minutes)
                         / (all the club's defenders' and goalkeepers' minutes)
The club's expected goals are multiplied by its attack factor, and the
opponent's expected goals by the club's defence factor. "doubtful" players
are listed but not counted.

Player stats come from data/players_advanced.csv (FBref). It has no xG, so the
attack share uses goals + assists. A player's position is FBref's first listed
one ("DFMF" counts as a defender, "MFDF" does not).

This is an ADJUSTMENT on top of the walk-forward-tested goals model, not part of
it: there is no historical injury data to test it on. The simulations and the
fixture forecasts in app_data.json do not use it.

Any problem in the file (unknown club or player, bad status, matchday, link or
date, a duplicate row) stops the pipeline with an error.

Run after simulate.py.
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
FIELDS = ["matchday", "team", "player", "status", "source_url", "date_checked"]
COUNTED = {"injured", "suspended"}
STATUSES = COUNTED | {"doubtful"}
# FBref club names -> the names used everywhere else in the app.
FBREF_TEAM = {"Manchester City": "Man City", "Manchester Utd": "Man United", "Paris SG": "PSG",
              "Sabah FK": "Sabah", "Shakhtar D.": "Shakhtar Donetsk"}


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


def main():
    app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
    adv = load_players()
    fixtures = pd.read_csv(DATA / "fixtures.csv")
    fixtures["md"] = fixtures["round"].str.extract(r"(\d+)$").astype(int)
    clubs = set(app["predictor"]["teams"])
    # Each club's next league-phase match (the first unplayed one).
    nxt = {}
    for r in fixtures.sort_values(["md", "date"]).itertuples():
        for team, opp in ((r.home, r.away), (r.away, r.home)):
            nxt.setdefault(team, {"matchday": int(r.md), "date": r.date, "opponent": opp})

    problems, seen, entries = [], set(), []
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
        if match.empty:
            near = difflib.get_close_matches(r["player"], list(squad.player), n=3, cutoff=0.5)
            problems.append(f"{where}: {r['player']!r} is not in the 2026/27 player data for {r['team']}"
                            + (f" (did you mean {', '.join(near)}?)" if near else ""))
            continue
        if match.pid.nunique() > 1:
            problems.append(f"{where}: {r['player']!r} is more than one player at {r['team']}; use one of "
                            + ", ".join(sorted(set(match.player))))
            continue
        if r["status"] not in STATUSES:
            problems.append(f"{where}: status {r['status']!r} must be one of {', '.join(sorted(STATUSES))}")
        if not r["source_url"].startswith(("https://", "http://")):
            problems.append(f"{where}: source_url must be a web link starting with https://")
        try:
            date.fromisoformat(r["date_checked"])
        except ValueError:
            problems.append(f"{where}: date_checked {r['date_checked']!r} must be YYYY-MM-DD")
        key = (md, r["team"], r["player"])
        if key in seen:
            problems.append(f"{where}: {r['player']} ({r['team']}) is listed twice for matchday {md}")
        seen.add(key)
        entries.append((md, r, match.iloc[0]))
    if problems:
        sys.exit("ERROR: " + AVAIL.name + " has problems; nothing was built:\n  " + "\n  ".join(problems))

    teams = {}
    for team, n in sorted(nxt.items()):
        rows = [(r, p) for md, r, p in entries if r["team"] == team and md == n["matchday"]]
        if not rows:
            continue
        squad = adv[adv.team == team]
        team_ga, team_def_min = float(squad.ga.sum()), float(squad[squad.defender].minutes.sum())
        players, att_share, def_share = [], 0.0, 0.0
        for r, p in rows:
            a = float(p.ga) / team_ga if team_ga else 0.0
            d = float(p.minutes) / team_def_min if p.defender and team_def_min else 0.0
            counted = r["status"] in COUNTED
            if counted:
                att_share += a
                def_share += d
            players.append({"player": r["player"], "status": r["status"], "counted": counted,
                            "position": p.position, "defender": bool(p.defender), "goals": int(p.goals),
                            "assists": int(p.assists), "minutes": int(p.minutes),
                            "attack_share": round(a, 4), "defence_share": round(d, 4),
                            "source_url": r["source_url"], "date_checked": r["date_checked"]})
        teams[team] = {**n, "attack_factor": round(1 - att_share, 4), "defence_factor": round(1 + def_share, 4),
                       "team_goals_assists": int(team_ga), "team_defender_minutes": int(team_def_min),
                       "players": players}

    app["availability"] = {
        "label": "Adjustment for missing players, not part of the tested model",
        "method": "Expected goals x (1 - missing players' share of the club's 2026/27 Champions League goals "
                  "+ assists); opponent's expected goals x (1 + missing defenders' and goalkeepers' share of "
                  "the club's defender and goalkeeper minutes). Doubtful players are shown but not counted.",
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
