"""We don't scrape UEFA.com or its internal APIs (14 Dec 2026, the user): no code, script or workflow may fetch from
a uefa.com host. Links to uefa.com in the site (credits) and sourced URLs in data files are fine; requests are not."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = [*ROOT.glob("pipeline/**/*.py"), *ROOT.glob(".github/workflows/*.yml"), ROOT / "update_local.ps1"]


class NoUefaFetch(unittest.TestCase):
    def test_the_fetcher_is_gone(self):
        self.assertFalse((ROOT / "pipeline/fetch_uefa_stats.py").exists())

    def test_no_code_requests_a_uefa_host(self):
        for f in FILES:
            if "__pycache__" in f.parts:
                continue
            text = f.read_text(encoding="utf-8")
            self.assertIsNone(re.search(r"https?://[\w.-]*uefa\.com", text), f"{f.relative_to(ROOT)} names a uefa.com URL")
            self.assertNotIn("compstats", text, f.relative_to(ROOT))


if __name__ == "__main__":
    unittest.main()
