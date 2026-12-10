"""The 2024/25 passing view must stay hidden until the whole season is in: half a season, nearly all
league phase, would skew the per-90 rankings. Checks the published app_data.json against the CSV."""
import csv
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "data" / "app_data.json"
CSV = ROOT / "data" / "api_football_2024-25.csv"


class PassingGate(unittest.TestCase):
    def test_no_figures_before_the_season_is_complete(self):
        if not APP.exists():
            self.skipTest("no app_data.json")
        p = json.loads(APP.read_text(encoding="utf-8")).get("passing")
        if p is None:
            self.skipTest("passing.py has not run")
        fixtures = set()
        if CSV.exists():
            with CSV.open(encoding="utf-8") as f:
                fixtures = {r["fixture"] for r in csv.DictReader(f)}
        self.assertEqual(p["matches"], len(fixtures), "app_data.json and the CSV disagree on the match count")
        if len(fixtures) < p["of"]:
            self.assertFalse(p["complete"])
            self.assertEqual(p["players"], [], "passing figures published before all matches are in")
            self.assertNotIn("preview", p, "a preview must never reach app_data.json")
        else:
            self.assertTrue(p["complete"])
            self.assertEqual(p["min_minutes"], 450)


if __name__ == "__main__":
    unittest.main()
