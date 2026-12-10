"""Sportmonks player stats stay off the live site until its terms are confirmed (SPORTMONKS_PUBLISHED in
pipeline/player_source.py). Until then the published data must come from FBref, and nothing derived from
Sportmonks may be committed."""
import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import player_source  # noqa: E402


class SportmonksGate(unittest.TestCase):
    def test_published_data_matches_the_flag(self):
        want = "Sportmonks" if player_source.SPORTMONKS_PUBLISHED else "FBref"
        for f in ["data/app_data.json", "app/app_data.json", "web/public/app_data.json"]:
            app = json.loads((ROOT / f).read_text(encoding="utf-8"))
            self.assertEqual(app["player_ratings"]["source"], want, f)
            self.assertEqual(app["players"]["coverage"]["stats_source"], want, f)
            self.assertNotIn("preview", app["player_ratings"], f"{f} carries a preview flag")

    def test_nothing_from_sportmonks_is_committed(self):
        tracked = subprocess.run(["git", "ls-files", "data/raw/sportmonks", "data/sportmonks", "web/preview"],
                                 cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
        if not player_source.SPORTMONKS_PUBLISHED:
            self.assertEqual(tracked, [], "Sportmonks files are tracked by git")
        else:   # once published, the derived per-match file may be committed, raw responses never
            self.assertEqual([t for t in tracked if t.startswith(("data/raw/sportmonks", "web/preview"))], [])


if __name__ == "__main__":
    unittest.main()
