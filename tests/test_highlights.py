"""Highlights links: pipeline/fetch_highlights.py ties CBS Sports Golazo videos to matches (data/highlights.csv),
analyze.py links each match to its video or, without one, to a YouTube search.

The titles below are made-up examples of the shapes a highlights title takes, to test the parser and the
matching rules; they are not data. The committed file and app_data.json are checked as they stand.
"""
import csv
import json
import re
import sys
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
from fetch_highlights import match_videos, name_table, norm, parse_title  # noqa: E402

WATCH = re.compile(r"^https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}$")
SEARCH = "https://www.youtube.com/results?search_query="


def row(season, d, home, away, hg, ag):
    return {"season": season, "date": d, "home": home, "away": away, "home_goals": str(hg), "away_goals": str(ag)}


MATCHES = [
    row("2026/27", "2026-12-09", "Liverpool", "Porto", 1, 2),
    row("2026/27", "2026-12-09", "Arsenal", "Real Madrid", 2, 4),
    row("2025/26", "2026-03-11", "Real Madrid", "Man City", 3, 0),
    row("2025/26", "2026-03-17", "Man City", "Real Madrid", 1, 2),
    row("2026/27", "2026-10-21", "Bodø/Glimt", "Atlético Madrid", 1, 1),
]


class ParseTitle(unittest.TestCase):
    def test_shapes(self):
        self.assertEqual(parse_title("Liverpool vs. Porto: Extended Highlights | UCL League Phase MD 6 | CBS Sports Golazo"),
                         ("Liverpool", "Porto", None))
        self.assertEqual(parse_title("HIGHLIGHTS | Arsenal 2-4 Real Madrid | Champions League"),
                         ("Arsenal", "Real Madrid", (2, 4)))
        self.assertEqual(parse_title("Real Madrid vs. Manchester City 3-0 | Highlights"),
                         ("Real Madrid", "Manchester City", (3, 0)))
        self.assertEqual(parse_title("Extended Highlights: Bodo/Glimt v Atletico Madrid"),
                         ("Bodo/Glimt", "Atletico Madrid", None))

    def test_not_highlights(self):
        for t in ["Liverpool vs. Porto: Postgame Reaction | CBS Sports Golazo",
                  "Liverpool vs. Porto Preview & Predictions",
                  "Liverpool vs. Porto LIVE watch along",
                  "Arne Slot press conference after Liverpool vs. Porto highlights",
                  "Liverpool vs. Porto: Full Match Replay"]:
            self.assertIsNone(parse_title(t), t)

    def test_other_competitions(self):
        # two CL clubs meeting in another competition is never a CL match
        for t in ["Napoli vs. Inter: Extended Highlights | Serie A | CBS Sports Golazo",
                  "Newcastle United vs. Atletico Madrid: Extended Highlights | Summer Friendly | CBS Sports Golazo",
                  "Qarabağ FK vs. Ferencváros: Extended Highlights | UCL Qualifiers - Play-off Leg 2 | CBS Sports"]:
            self.assertIsNone(parse_title(t), t)
        # a CL title that names only the round still counts
        self.assertIsNotNone(parse_title("Borussia Dortmund vs. Lille: Extended Highlights | Round of 16 Leg 1 | CBS Sports Golazo"))

    def test_live_word_not_liverpool(self):
        # "live" is excluded as a whole word only, so Liverpool's own highlights still parse
        self.assertIsNotNone(parse_title("Liverpool vs. Porto: Highlights"))

    def test_names(self):
        table = name_table({r["home"] for r in MATCHES} | {r["away"] for r in MATCHES})
        self.assertEqual(table[norm("Manchester City")], "Man City")
        self.assertEqual(table[norm("Atletico de Madrid")], "Atlético Madrid")
        self.assertEqual(table[norm("Bodo/Glimt")], "Bodø/Glimt")
        self.assertEqual(table[norm("Bodø/Glimt")], "Bodø/Glimt")
        # CBS Sports Golazo's own spellings (all seen in real titles)
        full = name_table({"Qarabağ", "Slovan Bratislava", "Villarreal", "Man United"})
        self.assertEqual(full[norm("Qarabağ FK")], "Qarabağ")
        self.assertEqual(full[norm("Bratislava")], "Slovan Bratislava")
        self.assertEqual(full[norm("Villareal")], "Villarreal")
        self.assertEqual(full[norm("Manchester Utd")], "Man United")


class MatchVideos(unittest.TestCase):
    def test_rules(self):
        videos = [
            ("aaaaaaaaaaa", "Liverpool vs. Porto: Highlights", date(2026, 12, 10)),
            ("bbbbbbbbbbb", "Liverpool vs. Porto: Extended Highlights", date(2026, 12, 10)),   # extended wins
            ("ccccccccccc", "Arsenal vs. Real Madrid 4-2 | Highlights", date(2026, 12, 9)),    # wrong score: no
            ("ddddddddddd", "Manchester City vs. Real Madrid: Highlights", date(2026, 3, 12)),  # first leg, names reversed
            ("eeeeeeeeeee", "Man City vs. Real Madrid: Highlights", date(2026, 3, 18)),         # second leg
            ("fffffffffff", "Bodø/Glimt vs. Atlético Madrid: Highlights", date(2026, 10, 30)),  # 9 days late: no
            ("ggggggggggg", "Galacticos FC vs. Porto: Highlights", date(2026, 12, 10)),         # unknown club
        ]
        found, unknown = match_videos(videos, MATCHES)
        self.assertEqual(found, {
            ("2026/27", "2026-12-09", "Liverpool", "Porto"): "bbbbbbbbbbb",
            ("2025/26", "2026-03-11", "Real Madrid", "Man City"): "ddddddddddd",
            ("2025/26", "2026-03-17", "Man City", "Real Madrid"): "eeeeeeeeeee",
        })
        self.assertEqual(unknown, ["Galacticos FC vs. Porto: Highlights"])


class Published(unittest.TestCase):
    def test_committed_file(self):
        path = ROOT / "data" / "highlights.csv"
        if not path.exists():
            self.skipTest("no data/highlights.csv yet (fetch_highlights.py needs YOUTUBE_API_KEY)")
        with (ROOT / "data" / "matches.csv").open(encoding="utf-8", newline="") as f:
            keys = {(r["season"], r["date"], r["home"], r["away"]) for r in csv.DictReader(f)}
        with path.open(encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))
        if rows:
            self.assertEqual(list(rows[0].keys()), ["season", "date", "home", "away", "video_id"])
        seen = set()
        for r in rows:
            k = (r["season"], r["date"], r["home"], r["away"])
            self.assertIn(k, keys, f"highlights row for a match not in matches.csv: {k}")
            self.assertRegex(r["video_id"], r"^[A-Za-z0-9_-]{11}$")
            self.assertNotIn(r["video_id"], seen, f"one video on two matches: {r['video_id']}")
            seen.add(r["video_id"])

    def test_app_data_links(self):
        data = json.loads((ROOT / "data" / "app_data.json").read_text(encoding="utf-8"))
        videos = {}
        path = ROOT / "data" / "highlights.csv"
        if path.exists():
            with path.open(encoding="utf-8", newline="") as f:
                videos = {(r["season"], r["date"], r["home"], r["away"]): r["video_id"] for r in csv.DictReader(f)}
        for m in data["matches"]:
            vid = videos.get((m["season"], m["date"], m["home"], m["away"]))
            if vid:
                self.assertEqual(m["highlights"], "https://www.youtube.com/watch?v=" + vid)
            else:
                self.assertTrue(m["highlights"].startswith(SEARCH), m["highlights"])


if __name__ == "__main__":
    unittest.main()
