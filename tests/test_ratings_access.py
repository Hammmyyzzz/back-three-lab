"""Role groups and the end of Sportmonks access (14 Dec 2026, the user).

- Every rated role group has at least player_source.MIN_GROUP players, over all seasons and this season, except the
  roles in player_source.SMALL_OK (attacking midfielders, their own role again since 16 Dec 2026, the user); no published
  player is left in a merged role.
- Each published player's role_share says where his starting minutes went; his main role is the biggest share.
- The ratings say how far they run (`through`), which every ratings page shows.
- fetch_sportmonks.py: no access (a refused key, no key, no answer) is a warning, not a crash. It keeps the saved data,
  leaves player_source.SM_NO_ACCESS, and a later run that reaches Sportmonks removes it.
"""
import io
import json
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import fetch_sportmonks  # noqa: E402
import player_source  # noqa: E402

PR = json.loads((ROOT / "data/player_ratings.json").read_text(encoding="utf-8"))


class RoleGroups(unittest.TestCase):
    def test_every_group_has_enough_players(self):
        for where, sizes in (("all seasons", PR["pop_size"]), ("this season", PR["season"]["pop_size"])):
            for g, n in sizes.items():
                if g not in player_source.SMALL_OK:
                    self.assertGreaterEqual(n, player_source.MIN_GROUP, f"{where}: {g} has {n} players")

    def test_merged_roles_are_gone(self):
        self.assertEqual(player_source.MERGED, {})
        self.assertIn("AM", PR["roles"])     # attacking midfielders rated on their own (16 Dec 2026)
        self.assertIn("AM", player_source.ROLES)
        for p in PR["players"] + PR["provisional"]["players"] + PR["season"]["players"]:
            self.assertNotIn(p["main"], player_source.MERGED, p["player"])
            self.assertNotIn(p.get("alt"), player_source.MERGED, p["player"])
            self.assertFalse(set(p.get("role_share") or {}) & set(player_source.MERGED), p["player"])

    def test_line_roles_still_place_number_tens(self):
        # 4-2-3-1: the line of three behind the striker is winger, number 10, winger before any merge
        xi = [(1, 1, 1), (2, 1, 2), (2, 2, 3), (2, 3, 4), (2, 4, 5), (3, 1, 6), (3, 2, 7), (4, 1, 8), (4, 2, 9), (4, 3, 10), (5, 1, 11)]
        self.assertEqual(player_source.line_roles(xi)[9], "AM")

    def test_main_role_is_the_biggest_share(self):
        usual = {p["id"]: p["main"] for p in PR["players"] + (PR.get("provisional") or {}).get("players", [])}
        for p in PR["players"] + PR["season"]["players"]:
            share = p.get("role_share")
            if share:
                self.assertEqual(max(share.values()), share[p["main"]], p["player"])
                if p.get("alt"):
                    # a quarter, rounded; or, this season, any start in his usual (all-seasons) role
                    if share.get(p["alt"], 0) < 24:
                        self.assertIn(p, PR["season"]["players"], p["player"])
                        self.assertEqual(usual.get(p["id"]), p["alt"], p["player"])
                        self.assertGreater(share.get(p["alt"], 0), 0, p["player"])

    def test_ratings_say_how_far_they_run(self):
        t = PR["through"]
        self.assertEqual(t["season"], PR["season"]["season"])
        self.assertTrue(t["label"])
        if t["phase"] == "League":
            self.assertRegex(t["label"], r"^Matchday [1-8]$")


class NoAccess(unittest.TestCase):
    def setUp(self):
        self.marker = Path(self.enterContext(mock.patch.object(fetch_sportmonks, "SM_NO_ACCESS",
                                                               ROOT / "data/sportmonks/NO_ACCESS.test")))
        self.addCleanup(lambda: self.marker.unlink(missing_ok=True))

    def run_main(self, *args: str):
        out = io.StringIO()
        with redirect_stdout(out):
            code = fetch_sportmonks.main(list(args))
        return code, out.getvalue()

    def test_refused_key_is_a_warning(self):
        refused = fetch_sportmonks.NoAccess("HTTP 401 for football/schedules/seasons/28155: Unauthenticated")
        with mock.patch.object(fetch_sportmonks, "key", return_value="x"), \
             mock.patch.object(fetch_sportmonks, "get", side_effect=refused):
            code, out = self.run_main("--schedules")   # what update_local.ps1 runs: the first request is refused
        self.assertEqual(code, 0)
        self.assertIn("WARNING: no Sportmonks access", out)
        self.assertIn("HTTP 401", self.marker.read_text(encoding="utf-8"))

    def test_missing_key_is_a_warning(self):
        with mock.patch.object(fetch_sportmonks, "ROOT", ROOT / "no-such-folder"):
            code, out = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn("SPORTMONKS_KEY", self.marker.read_text(encoding="utf-8"))

    def test_network_failure_becomes_no_access(self):
        import urllib.error
        with mock.patch("urllib.request.urlopen", side_effect=urllib.error.URLError("no route")):
            with self.assertRaises(fetch_sportmonks.NoAccess):
                fetch_sportmonks.get("football/fixtures/1", "x")

    def test_access_again_removes_the_marker(self):
        self.marker.parent.mkdir(parents=True, exist_ok=True)
        self.marker.write_text("old", encoding="utf-8")
        with mock.patch.object(fetch_sportmonks, "fetch", return_value=None):
            code, _ = self.run_main()
        self.assertEqual(code, 0)
        self.assertFalse(self.marker.exists())


if __name__ == "__main__":
    unittest.main()
