"""League-phase ranking by UEFA's tiebreak order (Regulations 2026/27, Article 18.01; pipeline/league_table.py).

Checks each criterion on small made-up tables (test fixtures only, never written to a data file), the
simulation ranking against the real-table ranking, and one real case: 2024/25, where Real Madrid and Bayern
finished level on points, goal difference, goals, away goals and wins, and Real Madrid were 11th on away wins.
"""
import json
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import league_table  # noqa: E402

COLS = ["home", "away", "home_goals", "away_goals"]


def games(rows):
    return pd.DataFrame(rows, columns=COLS)


class TestCriteria(unittest.TestCase):
    def test_away_goals_before_wins(self):
        # A and B: 4 pts, GD +1, 3 goals each. A scored 2 away, B 1 away.
        g = games([("A", "C", 1, 1), ("D", "A", 1, 2), ("B", "E", 2, 1), ("F", "B", 1, 1)])
        r = league_table.ranks(g)
        self.assertLess(r["A"], r["B"])

    def test_away_wins(self):
        # A and B level on points, GD, goals, away goals and wins; A's win was away.
        g = games([("C", "A", 0, 1), ("A", "D", 1, 1), ("B", "E", 1, 0), ("F", "B", 1, 1)])
        t = league_table.rank_table(g).set_index("team")
        self.assertEqual(list(t.loc[["A", "B"], ["pts", "gd", "gf", "away_gf", "wins"]].diff().iloc[1]), [0] * 5)
        self.assertLess(t.loc["A", "rank"], t.loc["B", "rank"])

    def test_opponents_points(self):
        # A and B identical on 1-5; A's opponent C also beat X, so A's opponents have more points.
        g = games([("A", "C", 1, 0), ("B", "D", 1, 0), ("C", "X", 1, 0)])
        r = league_table.ranks(g)
        self.assertLess(r["A"], r["B"])

    def test_unresolved_tie(self):
        g = games([("A", "C", 1, 0), ("B", "D", 1, 0)])
        t = league_table.rank_table(g)
        self.assertTrue(t[t.team.isin(["A", "B"])].unresolved.all())
        with self.assertRaises(ValueError):
            league_table.rank_table(g, strict=True)


class TestSimulationsAgree(unittest.TestCase):
    def test_rank_sims_matches_rank_table(self):
        """One 'simulation' of the real 2024/25 league phase must rank exactly like the real table."""
        m = pd.read_csv(ROOT / "data" / "matches.csv")
        lg = m[(m.season == "2024/25") & (m.phase == "League")]
        clubs = sorted(set(lg.home) | set(lg.away))
        ix = {c: i for i, c in enumerate(clubs)}
        h = np.array([ix[x] for x in lg.home]); a = np.array([ix[x] for x in lg.away])
        gh = lg.home_goals.to_numpy()[None, :]; ga = lg.away_goals.to_numpy()[None, :]
        rank, pts = league_table.rank_sims(h, a, gh, ga, len(clubs), np.zeros((1, len(clubs))))
        real = league_table.ranks(lg, strict=True)
        self.assertEqual({c: int(rank[0, ix[c]]) for c in clubs}, real)

    def test_rank_sims_with_played_base(self):
        """Splitting a season into played + simulated matches gives the same table."""
        m = pd.read_csv(ROOT / "data" / "matches.csv")
        lg = m[(m.season == "2025/26") & (m.phase == "League")]
        clubs = sorted(set(lg.home) | set(lg.away))
        ix = {c: i for i, c in enumerate(clubs)}
        played, rest = lg.iloc[:100], lg.iloc[100:]
        base = league_table.base_arrays(played, clubs)
        h = np.array([ix[x] for x in rest.home]); a = np.array([ix[x] for x in rest.away])
        rank, _ = league_table.rank_sims(h, a, rest.home_goals.to_numpy()[None, :], rest.away_goals.to_numpy()[None, :],
                                         len(clubs), np.zeros((1, len(clubs))), base=base)
        self.assertEqual({c: int(rank[0, ix[c]]) for c in clubs}, league_table.ranks(lg, strict=True))


class TestRealTables(unittest.TestCase):
    def test_2024_25_real_madrid_11th(self):
        teams = json.loads((ROOT / "data" / "app_data.json").read_text(encoding="utf-8"))["teams"]
        pos = {t["team"]: t["league_rank"] for t in teams if t["season"] == "2024/25"}
        self.assertEqual(pos["Real Madrid"], 11)
        self.assertEqual(pos["Bayern Munich"], 12)

    def test_complete_seasons_fully_resolved(self):
        m = pd.read_csv(ROOT / "data" / "matches.csv")
        for season in ["2024/25", "2025/26"]:
            league_table.rank_table(m[(m.season == season) & (m.phase == "League")], strict=True)


if __name__ == "__main__":
    unittest.main()
