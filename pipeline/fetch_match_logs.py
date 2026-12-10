"""Download per-match player stats (FBref match reports) for every new-format season.

Run on your own computer, like fetch_fbref.py: soccerdata opens Chrome and waits
between requests, and caches each match page under ~/soccerdata/data/FBref, so a
rerun only fetches matches it does not have yet (new 2026/27 matchdays).

    python pipeline/fetch_match_logs.py            # all seasons
    python pipeline/fetch_match_logs.py 2627       # one season

Writes data/players_matches.csv: one row per player per match, from the match
report's summary table (goals, shots, tackles won, interceptions, fouls, crosses...)
plus, for goalkeepers, the keepers table (shots on target faced, goals against,
saves). Only what FBref prints; nothing is derived here. The date of each season's
fetch goes to data/players_matches_fetched.json, shown on the Compare page.

Requests go through fbref_strict.StrictFBref: it stops at once (exit code 2, nothing
saved) if FBref shows a CAPTCHA or blocks a request, and never solves or retries one.
They are kept slow (at least 7 s plus jitter, about one page every
10-60 s with Chrome's load time): a matchday of 18 matches takes about 15 minutes.
The schedule is downloaded once per run; finished match pages always come from cache.
"""
import json
import sys
from datetime import date
from pathlib import Path

import pandas as pd

from adv_from_cache import LEAGUE, SEASONS
from fetch_fbref import ensure_league_config

OUT = Path(__file__).resolve().parent.parent / "data" / "players_matches.csv"
FETCHED = OUT.with_name("players_matches_fetched.json")   # season -> date its reports were last fetched

SUMMARY = {  # FBref column (last header level) -> our name
    "Pos": "position", "min": "minutes", "Gls": "goals", "Ast": "assists", "PK": "penalties",
    "PKatt": "pens_att", "Sh": "shots", "SoT": "shots_on_target", "CrdY": "yellow", "CrdR": "red",
    "Fls": "fouls", "Fld": "fouled", "Off": "offsides", "Crs": "crosses", "TklW": "tackles_won",
    "Int": "interceptions", "OG": "own_goals",
}
KEEPERS = {"SoTA": "shots_on_target_against", "GA": "goals_against", "Saves": "saves"}


def flat(df: pd.DataFrame, names: dict) -> pd.DataFrame:
    df = df.reset_index()
    df.columns = [c[-1] if isinstance(c, tuple) and c[-1] else (c[0] if isinstance(c, tuple) else c)
                  for c in df.columns]
    keep = ["season", "game", "game_id", "team", "player"] + [c for c in names if c in df.columns]
    return df[keep].rename(columns=names)


def main(codes: list[str]) -> None:
    ensure_league_config()
    from fbref_strict import StrictFBref

    frames = []
    for code in codes:
        fb = StrictFBref(leagues=LEAGUE, seasons=[code])
        sched = fb.read_schedule().reset_index()   # a season in progress is re-downloaded here, once
        played = sched[sched["match_report"].notna() & sched["score"].notna()]
        print(f"{SEASONS[code]}: {len(played)} played matches", flush=True)
        summ = flat(fb.read_player_match_stats(stat_type="summary", force_cache=True), SUMMARY)
        keep = flat(fb.read_player_match_stats(stat_type="keepers", force_cache=True), KEEPERS)
        df = summ.merge(keep.drop(columns=["game"]), on=["season", "game_id", "team", "player"], how="left")
        df = df.merge(played[["game_id", "date", "home_team", "away_team"]], on="game_id", how="left")
        df["season"] = SEASONS[code]
        frames.append(df)
        print(f"  {df['game_id'].nunique()} matches, {len(df)} player rows", flush=True)

    out = pd.concat(frames, ignore_index=True)
    if OUT.exists() and set(codes) != set(SEASONS):
        old = pd.read_csv(OUT)
        out = pd.concat([old[~old["season"].isin(out["season"].unique())], out], ignore_index=True)
    out["date"] = pd.to_datetime(out["date"]).dt.date
    out = out.sort_values(["season", "date", "game_id", "team", "player"])
    out.to_csv(OUT, index=False)
    fetched = json.loads(FETCHED.read_text(encoding="utf-8")) if FETCHED.exists() else {}
    fetched.update({SEASONS[c]: date.today().isoformat() for c in codes})
    FETCHED.write_text(json.dumps(dict(sorted(fetched.items())), indent=2) + chr(10), encoding="utf-8")
    print(f"Wrote {OUT.name}: {len(out)} rows, {out['game_id'].nunique()} matches")


if __name__ == "__main__":
    from fbref_strict import FBrefBlocked
    try:
        main(sys.argv[1:] or list(SEASONS))
    except FBrefBlocked as e:
        print(f"STOPPED: {e} No more requests were made; players_matches.csv was not changed.", file=sys.stderr)
        sys.exit(2)
