"""Known absences in the simulations (availability.py, bracket.coupled, simulate.py `with_absences`).

  * `coupled` gives the adjusted Poisson distribution, leaves a draw alone when the rate does not change, and
    never moves a count the wrong way (fewer expected goals never means more goals).
  * Which matches a row covers: one matchday without `out_until`; with it, every match from its matchday to
    that day, knockouts included.
  * The adjusted knockout run never touches the tested one: the tested odds are the same with or without it,
    and with no absence the adjusted odds equal the tested ones exactly.
  * In app_data.json the block is labelled as an adjustment and every club has both sets of figures.
"""
import json
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import availability  # noqa: E402
import bracket  # noqa: E402

APP = json.loads((ROOT / "data" / "app_data.json").read_text(encoding="utf-8"))
PR = json.loads((ROOT / "data" / "predictor.json").read_text(encoding="utf-8"))


class Coupled(unittest.TestCase):
    def test_distribution_and_direction(self):
        rng, rng2 = np.random.default_rng(1), np.random.default_rng(2)
        L = np.full(200_000, 1.6)
        g = rng.poisson(L)
        for f in (0.8, 1.0, 1.25):
            g2 = bracket.coupled(g, L, L * f, rng2)
            self.assertAlmostEqual(g2.mean(), 1.6 * f, delta=0.01)
            self.assertAlmostEqual(g2.var(), 1.6 * f, delta=0.03)
            if f == 1.0:
                self.assertTrue((g2 == g).all())
            elif f < 1:
                self.assertTrue((g2 <= g).all())
            else:
                self.assertTrue((g2 >= g).all())


class Covers(unittest.TestCase):
    one = {"team": "PSG", "md": 7, "out_until": ""}
    long = {"team": "PSG", "md": 5, "out_until": "2027-05-21"}

    def test_one_matchday(self):
        self.assertTrue(availability.covers(self.one, "PSG", "2027-01-20", 7))
        self.assertFalse(availability.covers(self.one, "PSG", "2027-01-27", 8))
        self.assertFalse(availability.covers(self.one, "PSG", "2027-02-17"))       # no knockouts
        self.assertFalse(availability.covers(self.one, "Como", "2027-01-20", 7))

    def test_until_a_date(self):
        self.assertFalse(availability.covers(self.long, "PSG", "2026-11-03", 4))   # before it starts
        self.assertTrue(availability.covers(self.long, "PSG", "2027-01-27", 8))
        self.assertTrue(availability.covers(self.long, "PSG", "2027-05-05"))       # semi-final second leg
        self.assertTrue(availability.covers(self.long, "PSG", "2027-05-21"))       # the day itself
        self.assertFalse(availability.covers(self.long, "PSG", "2027-06-05"))      # the final: back by then

    def test_factors_count_only_injured_and_suspended(self):
        e = dict(self.long, counted=True, attack_share=0.2, defence_share=0.1)
        d = dict(self.long, counted=False, attack_share=0.3, defence_share=0.0)
        # Half of each share is made up by the replacement (REPLACEMENT 0.5).
        self.assertEqual(availability.factors([e, d], "PSG", "2027-03-10"), (0.9, 1.05))
        self.assertEqual(availability.factors([e, d], "PSG", "2027-03-10", replacement=0), (0.8, 1.1))
        self.assertEqual(availability.factors([e, d], "PSG", "2027-06-05"), (1, 1))

    def test_cap(self):
        many = [dict(self.long, counted=True, attack_share=0.3, defence_share=0.3) for _ in range(3)]
        a, d = availability.factors(many, "PSG", "2027-03-10")
        self.assertAlmostEqual(a, 1 - availability.CAP)
        self.assertAlmostEqual(d, 1 + availability.CAP)


class KnockoutRun(unittest.TestCase):
    def setUp(self):
        self.clubs = sorted(PR["teams"])[:36]
        rng = np.random.default_rng(5)
        self.rank = np.array([rng.permutation(36) + 1 for _ in range(2000)])
        self.lam = bracket.make_lam(PR)

    def sim(self, adjusted=None):
        return bracket.simulate_knockout(self.clubs, self.rank, self.lam, np.random.default_rng(9), [],
                                         adjusted=adjusted)

    def ones(self, rnd, leg):
        return np.ones(36), np.ones(36)

    def test_tested_run_untouched_and_no_absence_is_identical(self):
        plain = self.sim()
        both = self.sim({"rank": self.rank, "factor": self.ones, "rng": np.random.default_rng(3)})
        self.assertEqual(plain["reach"], both["reach"])
        self.assertEqual(both["adjusted"], both["reach"])

    def test_an_absence_lowers_that_club(self):
        c = max(self.clubs, key=lambda x: PR["teams"][x]["elo"])
        i = self.clubs.index(c)

        def weaker(rnd, leg):
            a = np.ones(36); a[i] = 0.7
            return a, np.ones(36)
        out = self.sim({"rank": self.rank, "factor": weaker, "rng": np.random.default_rng(3)})
        self.assertLess(out["adjusted"][c]["win"], out["reach"][c]["win"])


class Published(unittest.TestCase):
    def test_block(self):
        w = APP["with_absences"]
        self.assertIn("not part of the tested model", w["label"])
        live = {t["team"] for t in APP["simulation"]["2026/27|live"]["teams"]}
        self.assertEqual(set(w["live"]), live)
        self.assertEqual(set(w["bracket"]), {t["team"] for t in APP["bracket"]["teams"]})
        for p in w["players"]:
            self.assertTrue(p["source_url"].startswith("https://"))


if __name__ == "__main__":
    unittest.main()
