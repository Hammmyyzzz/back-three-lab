"""The knockout rules in pipeline/bracket_rules.py, proved against the real 2024/25 and 2025/26 brackets.

From data/matches.csv and the league tables (UEFA's tiebreak order, league_table.py), rebuild every tie and
check: who entered which round (1-8, 9-24, 25-36 out), the play-off and round-of-16 pairings, the fixed
quarter- and semi-final slots, that each half holds one club of each top-8 pair, inherited seeding, and who
hosted each return leg (seeded club; from 2025/26 also in the quarter- and semi-finals).
"""
import sys
import unittest
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import bracket_rules as br  # noqa: E402
import league_table  # noqa: E402

M = pd.read_csv(ROOT / "data" / "matches.csv")
SEASONS = ["2024/25", "2025/26"]


def ties(df):
    """Two-legged ties in date order: dicts with first/second-leg hosts, winner, aggregate."""
    out = []
    for _, g in df.groupby(df.apply(lambda r: frozenset([r.home, r.away]), axis=1), sort=False):
        g = g.sort_values("date")
        assert len(g) == 2, f"expected two legs: {list(g.home)} v {list(g.away)}"
        a, b = g.iloc[0], g.iloc[1]
        assert a.home == b.away and a.away == b.home
        ga, gb = a.home_goals + b.away_goals, a.away_goals + b.home_goals
        if ga != gb:
            w = a.home if ga > gb else a.away
        else:
            assert b.decided.startswith("PEN"), f"level tie without a shoot-out: {a.home} v {a.away}"
            x, y = map(int, b.decided.split()[1].split("-"))
            w = b.home if x > y else b.away
        out.append({"first": a.home, "second": b.home, "winner": w, "clubs": {a.home, a.away}})
    return out


class TestRealBrackets(unittest.TestCase):
    def check_season(self, season):
        s = M[M.season == season]
        rank = league_table.ranks(s[s.phase == "League"], strict=True)
        at = {v: k for k, v in rank.items()}
        rnd = lambda r: s[(s.phase == "Finals") & (s["round"] == r)]

        # Who entered the knockout phase
        po = s[s.phase == "Playoffs"]
        self.assertEqual(set(po.home) | set(po.away), {at[i] for i in range(9, 25)})
        ko = s[s.phase == "Finals"]
        self.assertEqual(set(rnd("Round of 16").home) | set(rnd("Round of 16").away),
                         {at[i] for i in range(1, 9)} | {t["winner"] for t in ties(po)})
        self.assertTrue({at[i] for i in range(25, 37)}.isdisjoint(set(ko.home) | set(ko.away) | set(po.home) | set(po.away)))

        # Play-offs: seeded pair v its unseeded pair; seeded hosts the return leg; winner inherits the seeded position
        pos = {}           # club -> seeding position held now
        path = {}          # club -> path
        for t in ties(po):
            hi, lo = sorted(t["clubs"], key=rank.get)
            k = br.path_of(rank[hi])
            self.assertIn(rank[hi], br.PO_SEEDED[k], season)
            self.assertIn(rank[lo], br.PO_UNSEEDED[k], season)
            self.assertEqual(t["second"], hi, f"{season} play-off {hi} v {lo}")
            pos[t["winner"]], path[t["winner"]] = rank[hi], k

        # Round of 16: top-8 club v the winner of a play-off tie on its path; top-8 hosts the return leg
        half_of = {}       # round-of-16 winner -> frozenset of the R16 tie's positions (filled per QF below)
        for t in ties(rnd("Round of 16")):
            top = min(t["clubs"], key=rank.get)
            other = (t["clubs"] - {top}).pop()
            k = br.path_of(rank[top])
            self.assertIn(rank[top], br.TOP[k], season)
            self.assertEqual(path[other], k, f"{season} R16 {top} v {other}")
            self.assertEqual(t["second"], top)
            pos[t["winner"]], path[t["winner"]] = rank[top], k

        # Quarter-finals: path 1 v 4, 2 v 3 (fixed); better position hosts the return leg from 2025/26
        qf_paths = set()
        for t in ties(rnd("Quarterfinals")):
            a, b = sorted(t["clubs"], key=pos.get)
            self.assertIn(tuple(sorted((path[a], path[b]))), br.QF_PATHS, f"{season} QF {a} v {b}")
            if br.seeded_hosts_return(season, "Quarterfinals"):
                self.assertEqual(t["second"], a, f"{season} QF {a} v {b}")
                self.assertLessEqual(pos[a], 4)
            half_of[t["winner"]] = {pos[a], pos[b]}
            pos[t["winner"]], path[t["winner"]] = pos[a], path[a]
            qf_paths.add(frozenset((path[a], path[b])))

        # Semi-finals: path 1/4 winner v path 2/3 winner; each half holds one club of each top-8 pair
        for t in ties(rnd("Semifinals")):
            a, b = sorted(t["clubs"], key=pos.get)
            self.assertTrue({path[a], path[b]} in ({1, 2}, {1, 3}, {4, 2}, {4, 3}), f"{season} SF {a} v {b}")
            if br.seeded_hosts_return(season, "Semifinals"):
                self.assertEqual(t["second"], a, f"{season} SF {a} v {b}")
                self.assertLessEqual(pos[a], 2)
            half = half_of[a] | half_of[b]
            # Each half's quarter-finals cover all four paths and so one of each top-8 pair, i.e. 1 and 2
            # (3 and 4, ...) are always in opposite halves, as the round-of-16 draw requires.
            self.assertEqual({br.path_of(p) for p in half}, {1, 2, 3, 4}, f"{season} half {sorted(half)}")

        # Final: one match, the two semi-final winners
        fin = rnd("Final")
        self.assertEqual(len(fin), 1)

    def test_2024_25(self):
        self.check_season("2024/25")

    def test_2025_26(self):
        self.check_season("2025/26")

    def test_2024_25_home_order_was_drawn(self):
        """In 2024/25 the better position hosted only some quarter- and semi-final return legs (drawn order)."""
        s = M[M.season == "2024/25"]
        self.assertFalse(br.seeded_hosts_return("2024/25", "Quarterfinals"))
        # Arsenal (3rd) v Real Madrid (11th, holding Atlético's 5th): Real Madrid hosted the return leg.
        qf = s[(s["round"] == "Quarterfinals") & (s.home == "Real Madrid")]
        self.assertEqual(list(qf.away), ["Arsenal"])


class TestRules(unittest.TestCase):
    def test_paths_cover_positions_1_to_24_once(self):
        allpos = [p for k in br.TOP for p in br.TOP[k] + br.PO_SEEDED[k] + br.PO_UNSEEDED[k]]
        self.assertEqual(sorted(allpos), list(range(1, 25)))
        # 9/10 v 23/24, 11/12 v 21/22, 13/14 v 19/20, 15/16 v 17/18: each path's four play-off positions sum to 66
        for k in br.TOP:
            self.assertEqual(sum(br.PO_SEEDED[k]) + sum(br.PO_UNSEEDED[k]), 66)

    def test_final_home_advantage_only_for_the_stadiums_club(self):
        self.assertEqual(br.final_home_club("2026/27"), "Atlético Madrid")
        self.assertIsNone(br.final_home_club("2025/26"))


if __name__ == "__main__":
    unittest.main()
