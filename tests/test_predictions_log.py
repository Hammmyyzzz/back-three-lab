"""data/predictions_log.csv is append-only: no logged prediction may ever change.

Checks every committed version of the log against the one before it, and the working copy
against the last commit: each must keep the header and every earlier row exactly, adding
rows only at the end. Also checks that every row was logged before its match day.

    python -m unittest discover -s tests -v

Needs the full git history (the workflows check out with fetch-depth: 0).
"""
import csv
import io
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOG = "data/predictions_log.csv"


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", check=True).stdout


def rows(text: str) -> list[list[str]]:
    return list(csv.reader(io.StringIO(text)))


def changed_rows(old: list[list[str]], new: list[list[str]]) -> list[int]:
    """Line numbers (1 = header) of old rows that are missing or different in new."""
    return [i + 1 for i, r in enumerate(old) if i >= len(new) or new[i] != r]


class PredictionsLogIsAppendOnly(unittest.TestCase):
    def test_full_history_available(self):
        self.assertEqual(git("rev-parse", "--is-shallow-repository").strip(), "false",
                         "shallow clone: fetch the full history (fetch-depth: 0) so every version can be checked")

    def test_every_committed_version_only_appends(self):
        commits = git("log", "--format=%H", "--reverse", "--", LOG).split()
        prev, prev_commit = None, None
        for c in commits:
            try:
                cur = rows(git("show", f"{c}:{LOG}"))
            except subprocess.CalledProcessError:
                self.fail(f"{LOG} was deleted in {c[:7]}")
            if prev is not None:
                bad = changed_rows(prev, cur)
                self.assertFalse(bad, f"commit {c[:7]} changed or removed line(s) {bad[:10]} logged by {prev_commit[:7]}")
            prev, prev_commit = cur, c

    def test_working_copy_only_appends(self):
        path = ROOT / LOG
        self.assertTrue(path.exists(), f"{LOG} is missing")
        try:
            committed = rows(git("show", f"HEAD:{LOG}"))
        except subprocess.CalledProcessError:
            return  # not committed yet: nothing to protect
        bad = changed_rows(committed, rows(path.read_text(encoding="utf-8")))
        self.assertFalse(bad, f"line(s) {bad[:10]} of the committed {LOG} were changed or removed")

    def test_logged_before_match_day_and_once(self):
        with (ROOT / LOG).open(encoding="utf-8", newline="") as f:
            log = list(csv.DictReader(f))
        keys = [(r["season"], r["round"], r["home"], r["away"]) for r in log]
        self.assertEqual(len(keys), len(set(keys)), "a fixture is logged more than once")
        for r in log:
            self.assertLess(r["logged_at"][:10], r["date"], f"{r['home']} v {r['away']} logged on or after match day")
            self.assertLess(r["data_version"], r["date"], f"{r['home']} v {r['away']}: data newer than the match")

    def test_detects_an_edited_row(self):
        old = [["h", "p"], ["a", "0.5"], ["b", "0.4"]]
        self.assertEqual(changed_rows(old, old + [["c", "0.3"]]), [])
        self.assertEqual(changed_rows(old, [["h", "p"], ["a", "0.6"], ["b", "0.4"]]), [2])
        self.assertEqual(changed_rows(old, old[:2]), [3])


if __name__ == "__main__":
    unittest.main()
