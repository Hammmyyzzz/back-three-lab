"""The updater rejects unexpected football-data.org data and changes nothing.

Each test builds an API response in memory from the committed CSV (so the good case agrees with it
exactly), breaks one thing, and checks that validate() or reconcile() raises Conflict. Nothing is
written to disk and no request is made.
"""
import copy
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import update_live as ul  # noqa: E402

API_NAME = {v: k for k, v in ul.TEAM_NAMES.items()}


def response_from_csv(rows):
    matches = []
    for i, r in enumerate(rows):
        played = r["status"] == "played"
        matches.append({
            "id": 1000 + i, "stage": "LEAGUE_STAGE", "matchday": int(r["matchday"]),
            "utcDate": f"{r['date']}T19:00:00Z", "status": "FINISHED" if played else "TIMED",
            "homeTeam": {"name": API_NAME[r["home"]]}, "awayTeam": {"name": API_NAME[r["away"]]},
            "score": {"duration": "REGULAR", "fullTime": {
                "home": int(r["home_goals"]) if played else None, "away": int(r["away_goals"]) if played else None}},
        })
    return {"matches": matches}


class UpdaterRejectsBadData(unittest.TestCase):
    def setUp(self):
        self.rows, _ = ul.read_csv()
        self.good = response_from_csv(self.rows)
        self.first = next(i for i, m in enumerate(self.good["matches"]) if m["status"] == "FINISHED")

    def check(self, data):
        return ul.reconcile(self.rows, ul.validate(data))

    def broken(self, change):
        data = copy.deepcopy(self.good)
        change(data["matches"])
        with self.assertRaises(ul.Conflict):
            self.check(data)

    def test_good_response_passes_unchanged(self):
        rows, changes = self.check(self.good)
        self.assertEqual(changes, [])
        self.assertEqual(rows, self.rows)

    def test_unknown_team(self):
        self.broken(lambda ms: ms[0]["homeTeam"].update(name="Made Up FC"))

    def test_club_playing_itself(self):
        self.broken(lambda ms: ms[0]["awayTeam"].update(name=ms[0]["homeTeam"]["name"]))

    def test_negative_score(self):
        self.broken(lambda ms: ms[self.first]["score"]["fullTime"].update(home=-1))

    def test_absurd_score(self):
        self.broken(lambda ms: ms[self.first]["score"]["fullTime"].update(away=16))

    def test_score_not_a_whole_number(self):
        self.broken(lambda ms: ms[self.first]["score"]["fullTime"].update(home="2"))
        self.broken(lambda ms: ms[self.first]["score"]["fullTime"].update(home=1.5))
        self.broken(lambda ms: ms[self.first]["score"]["fullTime"].update(home=True))

    def test_duplicate_fixture(self):
        self.broken(lambda ms: ms.append(dict(copy.deepcopy(ms[0]), id=99999)))

    def test_duplicate_match_id(self):
        self.broken(lambda ms: ms[1].update(id=ms[0]["id"]))

    def test_bad_matchday(self):
        self.broken(lambda ms: ms[0].update(matchday=9))

    def test_missing_fields_or_wrong_shape(self):
        self.broken(lambda ms: ms[0].pop("homeTeam"))
        self.broken(lambda ms: ms.__setitem__(0, "not a match"))
        with self.assertRaises(ul.Conflict):
            ul.validate({"errorCode": 429})

    def test_changed_result_still_a_conflict(self):
        def change(ms):
            ft = ms[self.first]["score"]["fullTime"]
            ft["home"] = (ft["home"] + 1) % 10
        self.broken(change)


if __name__ == "__main__":
    unittest.main()
