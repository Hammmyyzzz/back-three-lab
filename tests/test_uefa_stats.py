"""UEFA's feed as the source of the season in progress's player stats (player_source.uefa_season_stats).

- Its definitions match FBref's: on every finished season, each mapped stat's total is within 3% of FBref's (6 for small counts). Tackles
  won is the known exception (UEFA counts about 40% fewer), which is why it is not taken. Assists differ too (UEFA
  ~10% more), but goals and assists are UEFA's everywhere on the site already.
- Its players get the same site ids as UEFA's goals and assists list (season_scoring), one row per player and club.
- The published app_data.json takes the season in progress from UEFA and earlier ones from FBref, with each row
  naming its source, and leaves out what the feed has no figure for.
"""
import json
import sys
import unittest
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import player_source  # noqa: E402

CURRENT = "2026/27"
FINISHED = ["2024/25", "2025/26"]


class TestUefaStats(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.u = pd.read_csv(player_source.UEFA_STATS_FILE, dtype={"uefa_id": str, "uefa_team_id": str})
        cls.fb = pd.read_csv(ROOT / "data" / "players_advanced.csv")

    def test_definitions_match_fbref(self):
        keeper = self.u.position == "GOALKEEPER"
        pairs = {**player_source.UEFA_AS_FBREF, **player_source.KEEPER_ONLY}
        for season in FINISHED:
            for a, b in pairs.items():
                if b == "assists":   # UEFA counts ~10% more (another definition; the site uses UEFA's everywhere)
                    continue
                rows = self.u[(self.u.season == season) & (keeper if a in player_source.KEEPER_ONLY.keys() - {"saves"} else True)]
                ue, fb = rows[a].sum(), self.fb[self.fb.season == season][b].sum()
                # 3%, or a handful for the small counts (cards, clean sheets: a keeper subbed on or off is an edge case)
                self.assertLessEqual(abs(ue - fb), max(0.03 * fb, 6), f"{season} {b}: UEFA {ue}, FBref {fb:.0f}")

    def test_tackles_won_differs(self):
        """Why tackles won stays out: if UEFA's count ever matches FBref's, it can be taken."""
        for season in FINISHED:
            ue = self.u[self.u.season == season].tackles_won.sum()
            fb = self.fb[self.fb.season == season].tackles_won.sum()
            self.assertLess(ue / fb, 0.8, f"{season}: UEFA {ue} tackles won, FBref {fb:.0f}")

    def test_ids_agree_with_scoring(self):
        stats = player_source.uefa_season_stats(CURRENT)
        self.assertFalse(stats.duplicated(["pid", "team"]).any())
        sc = player_source.season_scoring()
        sc = sc[sc.season == CURRENT].set_index("id")
        got = stats.groupby("pid")[["goals", "assists"]].sum()
        self.assertEqual(set(sc.index) - set(got.index), set(), "scorers missing from the stats rows")
        j = got.loc[list(sc.index)]
        self.assertTrue((j.goals.values == sc.goals.values).all())
        self.assertTrue((j.assists.values == sc.assists.values).all())

    def test_published_rows(self):
        d = json.loads((ROOT / "data" / "app_data.json").read_text(encoding="utf-8"))
        rows = d["players"]["advanced"]
        self.assertEqual(d["players"]["coverage"]["stats_source"], "UEFA")
        for r in rows:
            self.assertEqual(r["source"], "UEFA" if r["season"] == CURRENT else "FBref", r)
            if r["source"] == "UEFA":
                for k in ("tackles_won", "interceptions", "penalties", "shots_on_target_against"):
                    self.assertIsNone(r[k], f"{r['player']} {k}: the feed has no such figure")
                if r["position"] != "GK":
                    self.assertIsNone(r["saves"], f"{r['player']}: keeper columns for keepers only")
        live = [r for r in rows if r["source"] == "UEFA"]
        self.assertEqual(sum(r["minutes"] for r in live), int(self.u[self.u.season == CURRENT].minutes.sum()))


if __name__ == "__main__":
    unittest.main()
