"""A soccerdata FBref reader that stops at the first CAPTCHA or block and never works around one.

soccerdata's own FBref reader (a) opens Chrome in seleniumbase's "undetected" mode,
which exists to avoid bot checks, (b) tries to click through a CAPTCHA with a GUI
solver when it sees one, and (c) retries a failed page up to five times with a fresh
browser. This subclass removes all three:

  * Chrome starts as an ordinary browser (uc=False), the same as a person opening it.
  * Every page is requested once. If it shows a CAPTCHA or challenge, an access-denied
    or rate-limit page, or does not load, FBrefBlocked is raised and nothing is saved.
    There is no solver, no retry, no new browser and no proxy.
  * Requests wait at least MIN_SECONDS plus up to JITTER random seconds; FBref asks
    for no more than about 10 requests a minute.

Pages already in the cache (~/soccerdata/data/FBref) are read from disk, as before,
without any request.
"""
import io
import random
import time

import soccerdata as sd
from seleniumbase import Driver

MIN_SECONDS = 7   # least wait between FBref requests
JITTER = 3        # plus up to this many random seconds

# Text that only appears on challenge, block or rate-limit pages (Cloudflare and FBref's own).
# None of these occurs on any of the ~500 normal FBref pages in the cache. Not "challenge-platform":
# Cloudflare loads a script from that path on ordinary pages too.
BLOCK_SIGNS = [
    "Verify you are human", "Checking your browser", "Just a moment...", "cf-challenge",
    "Please stand by", "Attention Required", "Access denied",
    "Error 1020", "Sorry, you have been blocked", "Too Many Requests", "Rate Limited",
    "rate limited", "429 Too Many", "403 Forbidden",
]


class FBrefBlocked(RuntimeError):
    """FBref showed a CAPTCHA or blocked a request; the fetch stops here."""


class StrictFBref(sd.FBref):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.rate_limit = max(self.rate_limit, MIN_SECONDS)
        self.max_delay = max(self.max_delay, JITTER)
        if not hasattr(self, "_driver"):
            raise FBrefBlocked("Chrome did not start, so no page was requested.")

    def _init_webdriver(self):
        """An ordinary Chrome: no undetected mode, no proxy, no extra headers."""
        if hasattr(self, "_driver"):
            self._driver.quit()
        return Driver(uc=False, headless=self.headless, binary_location=self.path_to_browser)

    def solve_captcha(self) -> None:
        raise FBrefBlocked("A CAPTCHA appeared; this script never tries to solve one.")

    def _blocked(self) -> str | None:
        try:
            page = self._driver.page_source
            title = self._driver.title or ""
        except Exception as e:  # the browser itself failed: treat as a block, do not retry
            return f"the browser could not read the page ({e})"
        for sign in BLOCK_SIGNS:
            if sign in page or sign in title:
                return f'the page shows "{sign}"'
        return None

    def _download_and_save(self, url, filepath=None, var=None):
        """One request, then stop on anything but a normal FBref page."""
        if var is not None:
            raise NotImplementedError("not used for FBref")
        self._driver.get(url)
        time.sleep(self.rate_limit + random.random() * self.max_delay)
        why = self._blocked()
        if why:
            raise FBrefBlocked(f"FBref blocked or challenged {url}: {why}. Stopped; nothing saved.")
        try:
            page = self._validate_page(url)   # FBref's own check: waits up to 15 s for a table
        except Exception as e:
            why = self._blocked()
            raise FBrefBlocked(f"FBref did not serve {url} ({why or e}). Stopped; nothing saved.") from None
        data = page.encode("utf-8")
        if not self.no_store and filepath is not None:
            filepath.parent.mkdir(parents=True, exist_ok=True)
            filepath.write_bytes(data)
        return io.BytesIO(data)
