"""The knockout simulation (pipeline/bracket.py) and its output in app_data.json.

  * Totals add up: 24 clubs in the knockout phase, 16 in the round of 16, 8, 4, 2 and 1 winner per run.
  * A club's top-eight chance is the Simulator's (same 10,000 runs) and no club reaches a round more often
    than the one before.
  * The simulation agrees with the exact tie probabilities: with the real 2025/26 bracket played out except
    one semi-final and the final, the simulated chances match `p_two_legs` and `p_final`.
  * Real results are respected: with every 2025/26 tie decided, PSG win in every run.
  * The final's home advantage goes only to the club whose stadium it is (2026/27: Atlético Madrid).
"""
import json
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import bracket  # noqa: E402
import league_table  # noqa: E402

APP = json.loads((ROOT / "data" / "app_data.json").read_text(encoding="utf-8"))
PR = json.loads((ROOT / "data" / "predictor.json").read_text(encoding="utf-8"))
LAM = bracket.make_lam(PR)


def real_legs(season):
    """matches.csv knockout rows as bracket.py legs (leg 1/2 by date within each tie)."""
    m = pd.read_csv(ROOT / "data" / "matches.csv")
    s = m[(m.season == season) & (m.phase != "League")].copy()
    s["rnd"] = np.where(s.phase == "Playoffs", "Playoffs", s["round"])
    s["tie"] = s.apply(lambda r: (r.rnd, frozenset((r.home, r.away))), axis=1)
    s = s.sort_values("date", kind="stable")
    s["leg"] = s.groupby("tie").cumcount() + 1
    return [dict(round=r.rnd, leg=int(r.leg), date=r.date, home=r.home, away=r.away, home_goals=int(r.home_goals),
                 away_goals=int(r.away_goals), decided=r.decided, status="played") for r in s.itertuples()]


def run(season, legs, n=20000, seed=1):
    m = pd.read_csv(ROOT / "data" / "matches.csv")
    table = league_table.ranks(m[(m.season == season) & (m.phase == "League")], strict=True)
    clubs = sorted(table)
    rank = np.zeros((n, len(clubs)), int)
    return bracket.simulate_knockout(clubs, rank, LAM, np.random.default_rng(seed), legs, season, fixed_table=table)


class TestPublished(unittest.TestCase):
    B = APP["bracket"]

    def test_totals(self):
        want = {"ko": 24, "top8": 8, "r16": 16, "qf": 8, "sf": 4, "final": 2, "win": 1}
        for k, v in want.items():
            self.assertAlmostEqual(sum(t[k] for t in self.B["teams"]), v, delta=0.01, msg=k)

    def test_rounds_never_increase(self):
        for t in self.B["teams"]:
            seq = [t[k] for k in ("ko", "r16", "qf", "sf", "final", "win")]
            self.assertEqual(seq, sorted(seq, reverse=True), t["team"])
            self.assertLessEqual(t["top8"], t["r16"] + 1e-9, t["team"])

    def test_top8_matches_simulator(self):
        live = {t["team"]: t["p_top8"] for t in APP["simulation"]["2026/27|live"]["teams"]}
        for t in self.B["teams"]:
            self.assertAlmostEqual(t["top8"], live[t["team"]], places=4, msg=t["team"])

    def test_tie_matrix_is_complementary(self):
        T = self.B["ties"]
        n = len(T["clubs"])
        for i in range(n):
            for j in range(n):
                if i != j:
                    self.assertAlmostEqual(T["final"][i][j] + T["final"][j][i], 1, delta=0.002)

    def test_final_home_advantage_only_atletico(self):
        self.assertEqual(self.B["final_venue"]["home_club"], "Atlético Madrid")
        # Swap a neutral pairing for one with Atlético: Atlético's chance includes home advantage.
        self.assertGreater(bracket.p_final(LAM, "Atlético Madrid", "Real Madrid", "Atlético Madrid"),
                           bracket.p_final(LAM, "Atlético Madrid", "Real Madrid", None))
        self.assertAlmostEqual(bracket.p_final(LAM, "Real Madrid", "Barcelona", "Atlético Madrid"),
                               bracket.p_final(LAM, "Real Madrid", "Barcelona", None), places=9)


class TestAgainstExact(unittest.TestCase):
    def test_semi_and_final_match_exact_probabilities(self):
        legs = [l for l in real_legs("2025/26")
                if not (l["round"] in ("Semifinals", "Final") and {l["home"], l["away"]} & {"PSG", "Bayern Munich"})
                and l["round"] != "Final"]
        out = run("2025/26", legs, n=40000)
        r = out["reach"]
        # Semi-final: Bayern (2nd, holding the better position) host the second leg against PSG.
        p_psg = bracket.p_two_legs(LAM, "PSG", "Bayern Munich")
        self.assertAlmostEqual(r["PSG"]["final"], p_psg, delta=0.012)
        self.assertAlmostEqual(r["Arsenal"]["final"], 1.0, places=6)    # the other semi-final is real
        # Final (2025/26, Budapest: no club at home): champion = P(reach) x P(win final).
        p_ars = bracket.p_final(LAM, "Arsenal", "PSG", None) * p_psg + \
            bracket.p_final(LAM, "Arsenal", "Bayern Munich", None) * (1 - p_psg)
        self.assertAlmostEqual(r["Arsenal"]["win"], p_ars, delta=0.012)

    def test_real_results_are_kept(self):
        out = run("2025/26", real_legs("2025/26"), n=2000)
        self.assertEqual(out["reach"]["PSG"]["win"], 1.0)
        self.assertEqual(out["draws_possible"], 1)
        self.assertEqual(out["slots"]["champion"], [["PSG", 1.0]])

    def test_rule_breaking_pairing_stops(self):
        legs = real_legs("2025/26")
        bad = dict(legs[0]); bad.update(home="Real Madrid", away="Galatasaray", status="scheduled")
        with self.assertRaises(ValueError):
            run("2025/26", legs[:1] + [bad], n=100)


if __name__ == "__main__":
    unittest.main()


class TestCheckKnockout(unittest.TestCase):
    """bracket.check_knockout: what update_live.py runs before writing any knockout fixture or result."""

    def setUp(self):
        m = pd.read_csv(ROOT / "data" / "matches.csv")
        self.table = {s: league_table.ranks(m[(m.season == s) & (m.phase == "League")], strict=True)
                      for s in ("2024/25", "2025/26")}

    def test_real_brackets_pass(self):
        for s in ("2024/25", "2025/26"):
            self.assertEqual(bracket.check_knockout(self.table[s], real_legs(s), s), [], s)

    def test_wrong_second_leg_host(self):
        """Same dates, legs and goals per club, but the lower-placed club at home in the second leg."""
        swap = lambda l: dict(l, home=l["away"], away=l["home"], home_goals=l["away_goals"], away_goals=l["home_goals"])
        for rnd, club in [("Playoffs", "Juventus"), ("Round of 16", "Liverpool"),
                          ("Quarterfinals", "Arsenal"), ("Semifinals", "Bayern Munich")]:
            legs = [swap(l) if l["round"] == rnd and club in (l["home"], l["away"]) else l for l in real_legs("2025/26")]
            problems = bracket.check_knockout(self.table["2025/26"], legs, "2025/26")
            self.assertTrue(any("hosts the second leg" in p for p in problems), (rnd, problems))

    def test_2024_25_drawn_order_allowed(self):
        """Quarter- and semi-final hosts were drawn in 2024/25, so a 'wrong' host is not a problem there."""
        swap = lambda l: dict(l, home=l["away"], away=l["home"], home_goals=l["away_goals"], away_goals=l["home_goals"])
        legs = [swap(l) if l["round"] == "Quarterfinals" else l for l in real_legs("2024/25")]
        self.assertEqual(bracket.check_knockout(self.table["2024/25"], legs, "2024/25"), [])

    def test_impossible_pairing(self):
        legs = real_legs("2025/26")
        legs = [dict(l, away="Galatasaray") if l["round"] == "Playoffs" and l["home"] == "Benfica" else
                dict(l, home="Galatasaray") if l["round"] == "Playoffs" and l["away"] == "Benfica" else l for l in legs]
        problems = bracket.check_knockout(self.table["2025/26"], legs, "2025/26")
        self.assertTrue(problems)
