"""Sportmonks player stats stay off the live site until Sportmonks consents in writing.

SPORTMONKS_PUBLISHED (pipeline/player_source.py) is off: consent to publish derived numbers is pending (it was
switched on in error on 10 Dec 2026, the consent then on file being Sports Reference's for FBref). While it is off,
nothing derived from Sportmonks is committed or deployed: not the raw responses (data/raw/sportmonks/), the per-match
file (data/sportmonks/), the season totals (data/players_sportmonks.csv) or the ratings (data/player_ratings.json),
and app_data.json is built from FBref with no Sportmonks-only field filled. Locally, `ratings.py --preview` writes the
Sportmonks figures to web/preview/ (gitignored), read only by the dev server.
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

    def test_unpublished_means_nothing_derived_in_git_or_on_the_site(self):
        if player_source.SPORTMONKS_PUBLISHED:
            return
        derived = ["data/players_sportmonks.csv", "data/player_ratings.json"]
        tracked = subprocess.run(["git", "ls-files", *derived], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
        self.assertEqual(tracked, [], "Sportmonks-derived files are tracked by git while unpublished")
        ignored = subprocess.run(["git", "check-ignore", *derived], cwd=ROOT, capture_output=True, text=True).stdout.split()
        self.assertEqual(len(ignored), 2, "the Sportmonks-derived files must be gitignored while unpublished")
        sm_only = set(player_source.TOTALS_COLUMNS) - set(player_source.season_totals("fbref").columns)
        for f in APPS:
            text = (ROOT / f).read_text(encoding="utf-8")
            self.assertNotIn("sportmonks", text.lower(), f"{f} mentions Sportmonks")
            pr = json.loads(text)["player_ratings"]
            self.assertFalse(pr.get("roles") or pr.get("validation") or pr.get("possession_adjusted") or pr.get("extra_stats"),
                             f"{f} has Sportmonks-only rating fields filled")
            self.assertEqual(set(pr["stats"]) & sm_only, set(), f"{f} has stats only Sportmonks records")
            self.assertFalse(any(p["id"].isdigit() for p in pr["players"]), f"{f} has Sportmonks player IDs")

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
