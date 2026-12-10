"""update_live.py for the knockout rounds: football-data.org records -> data/raw/cl_2026-27_knockout.csv.

The records are built in football-data.org's shape (v4, as returned for 2025/26) from the real 2025/26 season,
with the clubs' names standing in for the API's; nothing here is written to a data file.
"""
import sys
import unittest
from pathlib import Path
from unittest import mock

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
sys.path.insert(0, str(ROOT / "tests"))
import update_live as ul  # noqa: E402
from test_bracket_sim import real_legs  # noqa: E402

M = pd.read_csv(ROOT / "data" / "matches.csv")
S = M[M.season == "2025/26"]
STAGE = {v: k for k, v in ul.KO_STAGES.items()}
NAMES = {c: c for c in set(S.home) | set(S.away)}


def league_rows():
    lg = S[S.phase == "League"]
    return [{"matchday": "1", "date": r.date, "home": r.home, "home_goals": str(r.home_goals),
             "away_goals": str(r.away_goals), "away": r.away, "status": "played"} for r in lg.itertuples()]


def api(leg, finished=True, mid=[0]):
    """One football-data.org match record for a bracket.py leg."""
    mid[0] += 1
    m = {"id": mid[0], "stage": STAGE[leg["round"]], "matchday": None if leg["round"] == "Final" else leg["leg"],
         "utcDate": f"{leg['date']}T20:00:00Z", "homeTeam": {"name": leg["home"]}, "awayTeam": {"name": leg["away"]},
         "status": "FINISHED" if finished else "TIMED", "score": {"duration": "REGULAR", "fullTime": {"home": None, "away": None}}}
    if finished:
        h, a, d = leg["home_goals"], leg["away_goals"], leg["decided"]
        if d == "FT":
            m["score"] = {"duration": "REGULAR", "fullTime": {"home": h, "away": a}}
        else:
            # the real records put regular time and extra time apart; this split is enough for the sums
            m["score"] = {"duration": "EXTRA_TIME", "fullTime": {"home": h, "away": a},
                          "regularTime": {"home": h, "away": a}, "extraTime": {"home": 0, "away": 0}}
            if d.startswith("PEN"):
                ph, pa = map(int, d.split()[1].split("-"))
                m["score"].update(duration="PENALTY_SHOOTOUT", penalties={"home": ph, "away": pa},
                                  fullTime={"home": h + ph, "away": a + pa})
    return m


@mock.patch.dict(ul.TEAM_NAMES, NAMES)
class TestKnockoutUpdate(unittest.TestCase):
    def setUp(self):
        self.legs = real_legs("2025/26")

    def through(self, rnd):
        """API records: every leg up to and including `rnd` finished, the next round drawn but not played."""
        order = list(ul.KO_STAGES.values())
        i = order.index(rnd)
        done = [api(l) for l in self.legs if order.index(l["round"]) <= i]
        nxt = [api(l, finished=False) for l in self.legs if order.index(l["round"]) == i + 1]
        return done + nxt

    def test_real_season_accepted_round_by_round(self):
        rows = []
        for rnd in ["Playoffs", "Round of 16", "Quarterfinals", "Semifinals", "Final"]:
            matches = ul.validate_knockout({"matches": self.through(rnd)})
            rows, changes = ul.reconcile_knockout(rows, matches, league_rows())
            self.assertTrue(changes, rnd)
        self.assertEqual(len(rows), 45)   # 16 + 16 + 8 + 4 legs and the final
        final = [r for r in rows if r["round"] == "Final"][0]
        # football-data.org's fullTime for the final is 5-4 (goals plus shoot-out); the file keeps 1-1 PEN 4-3
        self.assertEqual((final["home_goals"], final["away_goals"], final["decided"]), ("1", "1", "PEN 4-3"))

    def test_wrong_host_rejected(self):
        recs = self.through("Playoffs")
        for r in recs:
            if r["stage"] == "LAST_16" and "Liverpool" in (r["homeTeam"]["name"], r["awayTeam"]["name"]):
                r["homeTeam"], r["awayTeam"] = r["awayTeam"], r["homeTeam"]
        matches = ul.validate_knockout({"matches": recs})
        with self.assertRaises(ul.Conflict) as e:
            ul.reconcile_knockout([], matches, league_rows())
        self.assertIn("hosts the second leg", str(e.exception))

    def test_impossible_pairing_rejected(self):
        recs = [api(l, finished=False) for l in self.legs if l["round"] == "Playoffs"]
        for r in recs:   # Real Madrid (9th) against Galatasaray (20th) instead of Benfica (24th)
            for side in ("homeTeam", "awayTeam"):
                if r[side]["name"] == "Benfica":
                    r[side] = {"name": "Galatasaray"}
                elif r[side]["name"] == "Galatasaray":
                    r[side] = {"name": "Benfica"}
        matches = ul.validate_knockout({"matches": recs})
        with self.assertRaises(ul.Conflict):
            ul.reconcile_knockout([], matches, league_rows())

    def test_before_league_phase_complete_rejected(self):
        matches = ul.validate_knockout({"matches": [api(l, finished=False) for l in self.legs if l["round"] == "Playoffs"]})
        with self.assertRaises(ul.Conflict) as e:
            ul.reconcile_knockout([], matches, league_rows()[:-1])
        self.assertIn("before the league phase is complete", str(e.exception))

    def test_changed_result_rejected(self):
        matches = ul.validate_knockout({"matches": self.through("Playoffs")})
        rows, _ = ul.reconcile_knockout([], matches, league_rows())
        rows[0] = dict(rows[0], home_goals=str(int(rows[0]["home_goals"]) + 1))
        with self.assertRaises(ul.Conflict):
            ul.reconcile_knockout(rows, matches, league_rows())

    def test_bad_records(self):
        rec = api(self.legs[0])
        for bad in (dict(rec, stage="LAST_32"), dict(rec, matchday=3),
                    dict(rec, score={"duration": "PENALTY_SHOOTOUT", "fullTime": {"home": 2, "away": 2},
                                     "regularTime": {"home": 1, "away": 1}, "extraTime": {"home": 0, "away": 0},
                                     "penalties": {"home": 3, "away": 3}})):
            with self.assertRaises(ul.Conflict):
                ul.validate_knockout({"matches": [bad]})

    def test_extra_time_in_first_leg_rejected(self):
        leg = dict(self.legs[0], decided="AET")
        matches = ul.validate_knockout({"matches": [api(leg)]})
        with self.assertRaises(ul.Conflict):
            ul.reconcile_knockout([], matches, league_rows())

    def test_undrawn_matches_ignored(self):
        rec = dict(api(self.legs[0], finished=False), homeTeam={"name": None}, awayTeam={"name": None})
        self.assertEqual(ul.validate_knockout({"matches": [rec]}), [])


if __name__ == "__main__":
    unittest.main()
