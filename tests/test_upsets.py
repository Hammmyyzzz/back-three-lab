"""Upsets: a win by a side the model gave under 20% (1 in 5) before kick-off; draws and shoot-outs never count.

The rule lives in pipeline/upsets.py; simulate.py applies it to every match in app_data.json using the
pre-match forecasts from predictor.py (`prematch`). These tests check the rule itself and six real matches.
"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
from upsets import UPSET_MAX, is_upset, winner_chance  # noqa: E402

APPS = ["data/app_data.json", "app/app_data.json", "web/public/app_data.json"]

# (date, home, away): three known upsets, then three results that are not upsets.
UPSETS = [
    ("2026-12-08", "Bayern Munich", "Slavia Prague"),  # 3-5: Slavia had about 1%
    ("2025-11-26", "Liverpool", "PSV"),                # 1-4: PSV had about 5%
    ("2026-12-09", "Liverpool", "Porto"),              # 1-2: Porto had about 10%
]
NOT_UPSETS = [
    ("2026-05-30", "PSG", "Arsenal"),            # 1-1, PSG won the final on penalties: a draw on the day
    ("2025-03-12", "Atlético Madrid", "Real Madrid"),  # 1-0 then lost the shoot-out: Atlético had about 37%
    ("2025-12-09", "Inter", "Liverpool"),        # 0-1 away win at about 34%: an upset under the old one-sided rule
]


class Rule(unittest.TestCase):
    def test_threshold_is_one_in_five(self):
        self.assertEqual(UPSET_MAX, 0.20)

    def test_symmetric(self):
        self.assertTrue(is_upset(1, 0, 0.15, 0.60))    # home winner under 20%
        self.assertTrue(is_upset(0, 1, 0.60, 0.15))    # away winner under 20%
        self.assertFalse(is_upset(1, 0, 0.25, 0.50))
        self.assertFalse(is_upset(0, 1, 0.50, 0.25))

    def test_boundary(self):
        self.assertFalse(is_upset(2, 1, 0.20, 0.55))   # exactly 20% is not under 20%
        self.assertTrue(is_upset(2, 1, 0.199, 0.55))

    def test_draws_and_missing_forecasts(self):
        self.assertFalse(is_upset(1, 1, 0.05, 0.05))   # a draw (a shoot-out included) is never an upset
        self.assertIsNone(winner_chance(2, 2, 0.1, 0.1))
        self.assertFalse(is_upset(1, 0, None, None))   # no forecast, no upset
        self.assertAlmostEqual(winner_chance(0, 3, 0.7, 0.1), 0.1)


class KnownMatches(unittest.TestCase):
    def setUp(self):
        self.apps = {f: {(m["date"], m["home"], m["away"]): m
                         for m in json.loads((ROOT / f).read_text(encoding="utf-8"))["matches"]} for f in APPS}

    def test_known_upsets(self):
        for f, by in self.apps.items():
            for key in UPSETS:
                m = by[key]
                self.assertTrue(m["upset"], f"{f}: {key} should be an upset")
                self.assertLess(winner_chance(m["hg"], m["ag"], m["pre"]["p_home"], m["pre"]["p_away"]), UPSET_MAX)

    def test_known_non_upsets(self):
        for f, by in self.apps.items():
            for key in NOT_UPSETS:
                self.assertFalse(by[key]["upset"], f"{f}: {key} should not be an upset")
            final = by[NOT_UPSETS[0]]
            self.assertTrue(final["decided"].startswith("PEN") and final["hg"] == final["ag"])

    def test_every_flag_follows_the_rule(self):
        for f, by in self.apps.items():
            for key, m in by.items():
                p = m["pre"]
                want = is_upset(m["hg"], m["ag"], p and p["p_home"], p and p["p_away"])
                self.assertEqual(m["upset"], want, f"{f}: {key}")
                if p:
                    self.assertAlmostEqual(p["p_home"] + p["p_draw"] + p["p_away"], 1, delta=0.005)


if __name__ == "__main__":
    unittest.main()
