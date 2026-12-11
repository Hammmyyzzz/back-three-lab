"""data/position_overrides.csv: each row sourced from the player's own club site, and applied as player_source says."""
import re
import sys
import unittest
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import player_source  # noqa: E402

COLUMNS = ["pid", "player", "club_checked", "club_position", "group", "source_url", "checked", "status", "note"]
NOT_CLUB_SITES = re.compile(r"wikipedia|transfermarkt|fbref|uefa\.com|sofascore|fotmob|espn|whoscored|soccerway", re.I)


class PositionOverrides(unittest.TestCase):
    def setUp(self):
        if not player_source.OVERRIDES_FILE.exists():
            self.skipTest("no overrides file")
        self.o = pd.read_csv(player_source.OVERRIDES_FILE, dtype=str).fillna("")

    def test_shape(self):
        self.assertEqual(list(self.o.columns), COLUMNS)
        self.assertFalse(self.o.pid.duplicated().any(), "a player listed twice")

    def test_confirmed_rows_are_sourced(self):
        ok = self.o[self.o.status == "confirmed"]
        for r in ok.itertuples():
            self.assertIn(r.group, player_source.GROUP_CODES, r.player)
            self.assertTrue(r.club_position, f"{r.player}: no club wording")
            self.assertRegex(r.source_url, r"^https?://", r.player)
            self.assertNotRegex(r.source_url, NOT_CLUB_SITES, f"{r.player}: not a club's own site")
            self.assertRegex(r.checked, r"^\d{4}-\d{2}-\d{2}$", r.player)

    def test_unconfirmed_rows_change_nothing(self):
        un = self.o[self.o.status != "confirmed"]
        self.assertTrue((un.group == "").all(), "an unconfirmed row carries a group, so it would be applied")
        self.assertTrue(set(self.o.status) <= {"confirmed", "unconfirmed"})

    def test_every_player_exists(self):
        pids = set(player_source.fbref_ids(pd.read_csv(ROOT / "data" / "players_advanced.csv")))
        missing = sorted(set(self.o.pid) - pids)
        self.assertEqual(missing, [], "overrides for players not in the FBref data")


class ApplyOverrides(unittest.TestCase):
    def test_club_position_first_fbref_other_second(self):
        df = pd.DataFrame({"pid": ["a", "a", "b", "c", "d"], "position": ["MFFW", "MF", "FWMF", "DF", None]})
        old = player_source.position_overrides
        player_source.position_overrides = lambda: {"a": "FW", "b": "FW", "d": "MF"}
        try:
            out = player_source.apply_overrides(df).position.tolist()
        finally:
            player_source.position_overrides = old
        self.assertEqual(out, ["FWMF", "FW", "FWMF", "DF", "MF"])


if __name__ == "__main__":
    unittest.main()
