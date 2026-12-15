"""Goals, assists and matches on the site are UEFA's official figures (data/players_uefa.csv, frozen as last published),
tied to the site's player ids by player_source.season_scoring.

FBref (every player in every match) is the check: for the finished seasons its goals must equal UEFA's, player by
player, apart from the cases below, each looked at by hand. Assists are not compared: UEFA credits more of them
than Opta (FBref) does, about one player in seven.
"""
import sys
import unittest
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import player_source  # noqa: E402

FINISHED = ["2024/25", "2025/26"]
# Season, player id: why UEFA's goals differ from FBref's (UEFA's count is the one shown).
KNOWN = {
    ("2025/26", "jonathan-burkardt"): "UEFA 2, FBref 3: a goal UEFA credits elsewhere",
    ("2025/26", "moises-caicedo"): "UEFA 2, FBref 1: a goal FBref credits elsewhere",
}
# UEFA players FBref has no row for (they get a name slug); more than this means the matching broke.
MAX_UNMATCHED = 5


class TestScoring(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.s = player_source.season_scoring()
        cls.adv = player_source.season_totals("fbref")
        cls.u = pd.read_csv(player_source.UEFA_FILE)

    def test_one_row_per_player_season(self):
        self.assertFalse(self.s.duplicated(["season", "id"]).any())

    def test_everyone_has_a_goal_or_assist(self):
        self.assertTrue(((self.s.goals + self.s.assists) > 0).all())

    def test_nothing_lost_in_matching(self):
        """Every UEFA goal and assist reaches the site: matching only renames, it never drops or doubles."""
        for season, g in self.u.groupby("season"):
            mine = self.s[self.s.season == season]
            self.assertEqual(int(g.goals.sum()), int(mine.goals.sum()), season)
            self.assertEqual(int(g.assists.sum()), int(mine.assists.sum()), season)

    def test_almost_everyone_matched_to_fbref(self):
        unmatched = self.s[~self.s.id.isin(set(self.adv.pid))]
        self.assertLessEqual(len(unmatched), MAX_UNMATCHED, unmatched[["season", "player", "club"]].to_string())

    def test_goals_agree_with_fbref(self):
        f = self.adv.groupby(["season", "pid"]).goals.sum()
        for r in self.s[self.s.season.isin(FINISHED)].itertuples():
            if (r.season, r.id) in KNOWN or (r.season, r.id) not in f.index:
                continue
            self.assertEqual(r.goals, int(f[(r.season, r.id)]), f"{r.season} {r.player}: UEFA {r.goals}, FBref {f[(r.season, r.id)]}")

    def test_season_goal_totals_match_fbref(self):
        for season in FINISHED:
            self.assertEqual(int(self.u[self.u.season == season].goals.sum()),
                             int(self.adv[self.adv.season == season].goals.sum()), season)

    def test_raphinha(self):
        """The case that found the bug: the old top-50 lists left out his 2025/26 goals and 2026/27 assists."""
        r = self.s[self.s.id == "raphinha"].set_index("season")
        self.assertEqual((r.loc["2024/25", "goals"], r.loc["2024/25", "assists"]), (13, 9))
        self.assertEqual((r.loc["2025/26", "goals"], r.loc["2025/26", "assists"]), (3, 2))


if __name__ == "__main__":
    unittest.main()
