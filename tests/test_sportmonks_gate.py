"""Sportmonks' terms (written consent, 11 Dec 2026), enforced.

We may store Champions League player match stats locally and publish only numbers we derive from them (per-90s,
percentiles, ratings, line-up roles), on the site and in the public repo. Their underlying data (raw totals or
match-by-match values) needs an active subscription to show, so no raw Sportmonks count is ever shown. The repo never
holds raw Sportmonks data or the API token. Pages using it credit "Data: Sportmonks" with a link (DataCredit).

So: the raw responses (data/raw/sportmonks/), the per-match file (data/sportmonks/) and the season totals
(data/players_sportmonks.csv) are gitignored and never tracked, whatever the flag. With SPORTMONKS_PUBLISHED on, the
ratings (player_ratings in app_data.json, and data/player_ratings.json, the copy CI keeps) come from Sportmonks but
carry derived numbers only, with FBref ids, minutes and match counts; every raw count the site shows (leaderboards,
season tables, squads) stays FBref's. Off, nothing from Sportmonks is published at all.
"""
import json
import subprocess
import sys
import unittest
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import player_source  # noqa: E402

APPS = ["data/app_data.json", "app/app_data.json", "web/public/app_data.json"]
RAW = ["data/raw/sportmonks/x.json", "data/sportmonks/player_matches.csv", "data/players_sportmonks.csv"]
# What a published rated player may carry: identity, FBref samples, and numbers derived from Sportmonks.
# role_share: per cent of his starting minutes in each role (derived; never the role minutes themselves).
# fit: his rating in each other outfield role (ratings.py role_fit), a rating like the rest.
PLAYER_KEYS = {"id", "player", "clubs", "seasons", "minutes", "main", "alt", "headline", "role_share", "opp_elo", "per90", "groups", "ci", "big", "extra", "league_prior", "fit"}
# Provisional ratings (450-899 minutes) and the season in progress: the same derived fields, fewer of them.
PROVISIONAL_KEYS = {"id", "player", "clubs", "minutes", "main", "role_share", "rating", "range", "per90", "groups", "ci", "league_prior"}
SEASON_KEYS = {"id", "player", "clubs", "minutes", "main", "alt", "headline", "role_share", "per90", "groups", "ci", "league_prior"}


def git(*args: str) -> list[str]:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True).stdout.split()


class SportmonksTerms(unittest.TestCase):
    def test_sources_match_the_flag(self):
        want = "Sportmonks" if player_source.SPORTMONKS_PUBLISHED else "FBref"
        for f in APPS:
            app = json.loads((ROOT / f).read_text(encoding="utf-8"))
            self.assertEqual(app["player_ratings"]["source"], want, f)
            # every raw count the site shows is FBref's or UEFA's (the season in progress), never Sportmonks'
            self.assertIn(app["players"]["coverage"]["stats_source"], {"FBref", "UEFA"}, f)
            self.assertEqual({r.get("source") for r in app["players"]["advanced"]} - {"FBref", "UEFA"}, set(), f)
            self.assertNotIn("preview", app["player_ratings"], f"{f} carries a preview flag")

    def test_no_raw_sportmonks_file_is_committed(self):
        self.assertEqual(git("ls-files", "data/raw/sportmonks", "data/sportmonks", "data/players_sportmonks.csv",
                             "web/preview"), [], "raw Sportmonks files are tracked by git")
        self.assertEqual(len(git("check-ignore", *RAW, "web/preview/x.json")), 4,
                         "the raw Sportmonks files (responses, per match, season totals) must stay gitignored")

    def test_the_token_is_in_no_tracked_file(self):
        env = ROOT / ".env"
        key = next((ln.split("=", 1)[1].strip().strip("'\"") for ln in env.read_text(encoding="utf-8").splitlines()
                    if ln.startswith("SPORTMONKS_KEY=")), "") if env.exists() else ""
        if not key:
            self.skipTest("no Sportmonks key on this machine")
        hits = subprocess.run(["git", "grep", "-l", "-F", key], cwd=ROOT, capture_output=True, text=True).stdout.split()
        self.assertEqual(hits, [], "a tracked file holds the Sportmonks token")   # file names only, never the key

    def test_unpublished_means_nothing_from_sportmonks(self):
        if player_source.SPORTMONKS_PUBLISHED:
            return
        self.assertEqual(git("ls-files", "data/player_ratings.json"), [], "Sportmonks ratings are tracked while unpublished")
        sm_only = set(player_source.TOTALS_COLUMNS) - set(player_source.season_totals("fbref").columns)
        for f in APPS:
            text = (ROOT / f).read_text(encoding="utf-8")
            self.assertNotIn("sportmonks", text.lower(), f"{f} mentions Sportmonks")
            pr = json.loads(text)["player_ratings"]
            self.assertFalse(pr.get("roles") or pr.get("validation") or pr.get("possession_adjusted") or pr.get("extra_stats"),
                             f"{f} has Sportmonks-only rating fields filled")
            self.assertEqual(set(pr["stats"]) & sm_only, set(), f"{f} has stats only Sportmonks records")
            self.assertFalse(any(p["id"].isdigit() for p in pr["players"]), f"{f} has Sportmonks player IDs")

    def test_published_ratings_are_derived_numbers_only(self):
        if not player_source.SPORTMONKS_PUBLISHED:
            return
        self.assertEqual(git("check-ignore", "data/player_ratings.json"), [],
                         "data/player_ratings.json (derived numbers, the copy CI keeps) must not be gitignored")
        fb = pd.read_csv(ROOT / "data/players_matches.csv")
        fb = fb[fb.minutes > 0].assign(pid=player_source.fbref_ids(fb[fb.minutes > 0]))
        fb_min = fb.groupby("pid").minutes.sum()
        fb_n = fb.groupby("pid").game_id.nunique()
        fb_ids = set(player_source.season_totals("fbref").pid)
        sm_only = set(player_source.TOTALS_COLUMNS) - set(player_source.season_totals("fbref").columns)
        for f in ["data/player_ratings.json", *APPS]:
            text = (ROOT / f).read_text(encoding="utf-8")
            for k in ["fixture_id", "player_id", "game_id"]:   # per-match keys: no match-level rows are published
                self.assertNotIn(f'"{k}"', text, f"{f} holds per-match Sportmonks rows ({k})")
            d = json.loads(text)
            pr = d if f.startswith("data/player_ratings") else d["player_ratings"]
            self.assertEqual(pr["samples"]["minutes"], "FBref", f)
            for p in pr["players"] + pr["provisional"]["players"] + pr["season"]["players"]:
                # shares of his starting minutes, whole per cent adding up to about 100: never minutes
                share = p.get("role_share") or {}
                self.assertTrue(all(isinstance(v, int) and 0 <= v <= 100 for v in share.values()), f"{f} {p['player']}: {share}")
                if share:
                    self.assertLessEqual(abs(sum(share.values()) - 100), len(share), f"{f} {p['player']}: shares {share}")
                # pulled towards his own top-5 league figures (league_prior.py): a yes/no, never a league count
                self.assertIsInstance(p.get("league_prior", False), bool, f"{f} {p['player']}: league_prior")
            for p in pr["players"]:
                self.assertLessEqual(set(p), PLAYER_KEYS, f"{f} {p['player']}: unexpected fields")
                self.assertFalse(p["id"].isdigit(), f"{f} {p['player']}: a Sportmonks ID is published")
                if p["id"] in fb_ids and p["id"] in fb_min:
                    # minutes and match counts are FBref's, not Sportmonks' raw figures
                    self.assertEqual(p["minutes"], int(fb_min[p["id"]]), f"{f} {p['player']}: minutes are not FBref's")
                    self.assertEqual(p["ci"]["matches"], int(fb_n[p["id"]]), f"{f} {p['player']}: matches are not FBref's")
                else:
                    self.assertIsNone(p["minutes"], f"{f} {p['player']}: minutes with no FBref row")
            cur = pr["season"]["season"]
            fb_now = fb[fb.season == cur]
            now_min, now_n = fb_now.groupby("pid").minutes.sum(), fb_now.groupby("pid").game_id.nunique()
            # This season's minutes and matches are UEFA's official figures where UEFA has him (ratings.published_view,
            # 16 Dec 2026), FBref's otherwise: never Sportmonks'.
            if player_source.uefa_available(cur):
                u = player_source.uefa_season_stats(cur).groupby("pid")[["minutes", "games"]].sum()
                now_min, now_n = now_min.astype(int).to_dict(), now_n.astype(int).to_dict()
                now_min.update(u.minutes.astype(int).to_dict()); now_n.update(u.games.astype(int).to_dict())
                now_min, now_n = pd.Series(now_min), pd.Series(now_n)
            for key, keys, mins, n in [("provisional", PROVISIONAL_KEYS, fb_min, fb_n), ("season", SEASON_KEYS, now_min, now_n)]:
                for p in pr[key]["players"]:
                    self.assertLessEqual(set(p), keys, f"{f} {key} {p['player']}: unexpected fields")
                    self.assertFalse(p["id"].isdigit(), f"{f} {key} {p['player']}: a Sportmonks ID is published")
                    if p["id"] in mins and (p["id"] in fb_ids or key == "season"):
                        self.assertEqual(p["minutes"], int(mins[p["id"]]), f"{f} {key} {p['player']}: minutes are not FBref's/UEFA's")
                        self.assertEqual(p["ci"]["matches"], int(n[p["id"]]), f"{f} {key} {p['player']}: matches are not FBref's/UEFA's")
                    else:
                        self.assertIsNone(p["minutes"], f"{f} {key} {p['player']}: minutes with no FBref row")
            if f in APPS:
                # the raw tables the site shows hold FBref's columns only
                for row in d["players"]["advanced"]:
                    self.assertEqual(set(row) & sm_only, set(), f"{f} advanced player list has Sportmonks-only counts")

    def test_team_style_is_derived_numbers_only(self):
        # team_style.py publishes each club's rates and per-match averages with its place out of 100: never a summed
        # Sportmonks count (passes, tackles, touches...). Each club-season carries only matches and {v, pct} per stat,
        # and every stat is one the module documents as a rate or average.
        f = ROOT / "data" / "team_style.json"
        if not f.exists():
            self.skipTest("no data/team_style.json")
        d = json.loads(f.read_text(encoding="utf-8"))
        self.assertEqual(d["source"], "Sportmonks")
        allowed = {"ball_share", "press", "direct", "forward", "loss", "crosses", "shots_for", "shots_against"}
        self.assertEqual(set(d["stats"]), allowed)
        for season, clubs in d["seasons"].items():
            for team, row in clubs.items():
                self.assertEqual(set(row), {"matches", "stats"}, f"{season} {team}")
                self.assertEqual(set(row["stats"]), allowed, f"{season} {team}")
                for k, x in row["stats"].items():
                    self.assertEqual(set(x), {"v", "pct"}, f"{season} {team} {k}")
        for app in [ROOT / "data" / "app_data.json", ROOT / "web" / "public" / "app_data.json"]:
            if app.exists():
                ts = json.loads(app.read_text(encoding="utf-8")).get("team_style")
                if ts is not None:
                    self.assertEqual(ts["seasons"], d["seasons"], f"{app.relative_to(ROOT)} team_style differs from data/team_style.json")

    def test_nothing_sportmonks_in_the_site_folder(self):
        public = [p.relative_to(ROOT).as_posix() for p in (ROOT / "web/public").rglob("*") if p.is_file()]
        self.assertEqual([p for p in public if "sportmonks" in p.lower() or p.endswith(".csv")], [], public)


if __name__ == "__main__":
    unittest.main()
