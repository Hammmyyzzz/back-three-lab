"""Sportmonks player stats on the live site, and only derived numbers leave this machine.

SPORTMONKS_PUBLISHED (pipeline/player_source.py) is on, with Sportmonks' written consent to store the data and
publish derived numbers. The raw responses (data/raw/sportmonks/) and the per-match file (data/sportmonks/) are
never committed or deployed; the only Sportmonks-derived files in git are the season totals
(data/players_sportmonks.csv) and the built ratings (data/player_ratings.json), and the site gets only app_data.json.
"""
import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import player_source  # noqa: E402

APPS = ["data/app_data.json", "app/app_data.json", "web/public/app_data.json"]


class SportmonksGate(unittest.TestCase):
    def test_published_data_matches_the_flag(self):
        want = "Sportmonks" if player_source.SPORTMONKS_PUBLISHED else "FBref"
        for f in APPS:
            app = json.loads((ROOT / f).read_text(encoding="utf-8"))
            self.assertEqual(app["player_ratings"]["source"], want, f)
            self.assertEqual(app["players"]["coverage"]["stats_source"], want, f)
            self.assertNotIn("preview", app["player_ratings"], f"{f} carries a preview flag")

    def test_no_raw_or_per_match_sportmonks_file_is_committed(self):
        tracked = subprocess.run(["git", "ls-files", "data/raw/sportmonks", "data/sportmonks", "web/preview"],
                                 cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
        self.assertEqual(tracked, [], "raw or per-match Sportmonks files are tracked by git")
        ignored = subprocess.run(["git", "check-ignore", "data/raw/sportmonks/x.json", "data/sportmonks/player_matches.csv",
                                  "web/preview/x.json"], cwd=ROOT, capture_output=True, text=True).stdout.split()
        self.assertEqual(len(ignored), 3, "the raw and per-match Sportmonks folders must stay gitignored")

    def test_derived_files_hold_no_per_match_rows(self):
        if not player_source.SPORTMONKS_PUBLISHED:
            return
        tot = (ROOT / "data/players_sportmonks.csv").read_text(encoding="utf-8").splitlines()[0].split(",")
        self.assertEqual(tot, player_source.TOTALS_COLUMNS, "season totals keep only the listed columns")
        for f in ["data/player_ratings.json", *APPS]:
            text = (ROOT / f).read_text(encoding="utf-8")
            for k in ["fixture_id", "player_id", "game_id"]:   # per-match keys: no match-level rows are published
                self.assertNotIn(f'"{k}"', text, f"{f} holds per-match Sportmonks rows ({k})")

    def test_nothing_sportmonks_in_the_site_folder(self):
        public = [p.relative_to(ROOT).as_posix() for p in (ROOT / "web/public").rglob("*") if p.is_file()]
        self.assertEqual([p for p in public if "sportmonks" in p.lower() or p.endswith(".csv")], [], public)


if __name__ == "__main__":
    unittest.main()
