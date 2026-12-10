"""Download Champions League player pages from FBref with soccerdata, then build the CSV.

Run this on your own computer (FBref blocks many cloud servers). soccerdata opens
a Chrome window to load the pages; leave it open until the script finishes.

    python pipeline/fetch_fbref.py                      # every stat type, every season
    python pipeline/fetch_fbref.py misc keeper          # only these stat types
    python pipeline/fetch_fbref.py --refresh 2627       # re-download one season's pages (after a matchday)

soccerdata caches every page under ~/soccerdata/data/FBref and never re-downloads
one it already has, so a rerun only fetches what is missing; --refresh deletes the
cached pages of the season in progress first, so its totals catch up. After downloading,
this calls adv_from_cache.build(), which writes data/players_advanced.csv. To
rebuild the CSV without touching the network, run pipeline/adv_from_cache.py.

Stat types: soccerdata 2026.43 offers standard, shooting, misc, keeper and
playing_time. FBref stopped publishing passing, defense and possession tables,
so tackles won and interceptions now come from misc, and xG, dribbles and duels
are not available from FBref.

soccerdata does not ship the Champions League by default; this script adds it to
soccerdata's custom-league config. Please be polite to FBref: every request
waits at least MIN_SECONDS (FBref allows about 10 requests a minute), plus a random
extra, and pages come from the cache whenever they can.
"""
import json
import sys
from pathlib import Path

from adv_from_cache import LEAGUE, PICK, SEASONS, build, cache_file

MIN_SECONDS = 7   # least wait between FBref requests; FBref asks for no more than ~10 a minute
JITTER = 3        # plus up to this many random seconds


def polite(fb):
    """Never let soccerdata go faster than MIN_SECONDS (+ jitter) between requests."""
    fb.rate_limit = max(getattr(fb, "rate_limit", 0), MIN_SECONDS)
    fb.max_delay = max(getattr(fb, "max_delay", 0), JITTER)
    return fb


def ensure_league_config() -> None:
    cfg_dir = Path.home() / "soccerdata" / "config"
    cfg_dir.mkdir(parents=True, exist_ok=True)
    f = cfg_dir / "league_dict.json"
    cfg = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    # FBref lists the competition as "UEFA Champions League" on its comps page.
    entry = {"FBref": "UEFA Champions League", "season_start": "Sep", "season_end": "Jun"}
    if cfg.get(LEAGUE) != entry:
        cfg[LEAGUE] = entry
        f.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
        print(f"Set {LEAGUE} in {f}")


def main(stats: list[str], refresh: str | None = None) -> None:
    ensure_league_config()
    backups = {}
    if refresh:   # set the old pages aside; they come back if a download fails
        for s in stats:
            f = cache_file(s, refresh)
            if f.exists():
                backups[s] = (f, f.with_suffix(".html.bak"))
                f.replace(backups[s][1])
        print(f"Refreshing {SEASONS[refresh]} season pages: {', '.join(stats)}")
    missing = {s: [c for c in SEASONS if not cache_file(s, c).exists()] for s in stats}
    missing = {s: codes for s, codes in missing.items() if codes}
    if not missing:
        print("All requested pages are already cached.")
    else:
        import soccerdata as sd  # imported after the config exists; starts Chrome

        for stat, codes in missing.items():
            print(f"Fetching {stat} for {', '.join(SEASONS[c] for c in codes)}")
            try:
                polite(sd.FBref(leagues=LEAGUE, seasons=codes)).read_player_season_stats(stat_type=stat)
            except TypeError as e:
                print(f"  {stat}: not offered by this soccerdata version, skipped ({e})")
            finally:
                if stat in backups:
                    f, bak = backups[stat]
                    if not f.exists():
                        bak.replace(f)
                        print(f"  kept the old {f.name}: the download did not complete")
    for f, bak in backups.values():
        bak.unlink(missing_ok=True)
    build()


if __name__ == "__main__":
    args = sys.argv[1:]
    refresh = None
    if "--refresh" in args:
        i = args.index("--refresh")
        refresh = args[i + 1] if i + 1 < len(args) else ""
        del args[i:i + 2]
        if refresh not in SEASONS:
            sys.exit(f"--refresh needs a season code: {', '.join(SEASONS)}")
    main(args or list(PICK), refresh)
