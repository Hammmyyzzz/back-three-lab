"""Top-5 league ratings on the site (web/public/leagues/, pipeline/league_ratings.py), under Sportmonks' league terms
(the user, 15 Dec 2026): derived numbers only, plus each player's total minutes and matches as the sample size behind
his rating. No per-match rows or keys, no Sportmonks IDs, no other raw count, and the credit is the one the terms ask for.
"""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "web" / "public" / "leagues"
PLAYER = {"id", "player", "club", "clubs", "minutes", "matches", "main", "alt", "headline", "role_share", "per90", "groups"}
GROUP = {"rating", "rating_ci", "jobs", "jobs_ci"}


@unittest.skipUnless((PUBLIC / "index.json").exists(), "no league site files")
class LeagueSiteFiles(unittest.TestCase):
    def test_credit(self):
        idx = json.loads((PUBLIC / "index.json").read_text(encoding="utf-8"))
        self.assertEqual(idx["credit"], "Data provided by the Sportmonks Football API")
        self.assertEqual(set(idx["leagues"]), {"premier-league", "la-liga", "bundesliga", "serie-a", "ligue-1"})

    def test_every_league_rates_every_role_in_both_views(self):
        roles = {"GK", "CB", "FB", "CM", "AM", "ST", "W"}
        for f in sorted(PUBLIC.glob("*.json")):
            if f.name == "index.json":
                continue
            d = json.loads(f.read_text(encoding="utf-8"))
            for scope in ("all", "season"):
                sc = d[scope]
                self.assertEqual(sc["unrated_roles"], [], f"{f.name} {scope}")
                self.assertEqual(set(sc["pop_size"]), roles, f"{f.name} {scope}")
                mains = {p["main"] for p in sc["players"]}
                self.assertEqual(mains, roles, f"{f.name} {scope}: roles with no rated player")

    def test_derived_numbers_and_sample_sizes_only(self):
        for f in sorted(PUBLIC.glob("*.json")):
            if f.name == "index.json":
                continue
            text = f.read_text(encoding="utf-8")
            for k in ["fixture_id", "player_id", "game_id", "date\":"]:
                self.assertNotIn(f'"{k}', text, f"{f.name}: per-match key {k}")
            d = json.loads(text)
            for scope in ("all", "season"):
                for p in d[scope]["players"]:
                    self.assertLessEqual(set(p), PLAYER, f"{f.name} {p['player']}")
                    self.assertFalse(p["id"].isdigit(), f"{f.name} {p['player']}: a Sportmonks ID")
                    self.assertIsInstance(p["minutes"], int)
                    self.assertIsInstance(p["matches"], int)
                    self.assertTrue(0 < p["matches"] and p["minutes"] <= 120 * p["matches"], p["player"])
                    for g, v in p["groups"].items():
                        self.assertLessEqual(set(v), GROUP, f"{f.name} {p['player']} {g}")
                    share = p.get("role_share") or {}
                    self.assertTrue(all(isinstance(x, int) and 0 <= x <= 100 for x in share.values()), p["player"])


if __name__ == "__main__":
    unittest.main()
