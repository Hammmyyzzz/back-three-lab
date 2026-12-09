"""Build data/players_advanced.csv from FBref pages soccerdata has already cached.

No network and no browser: it only reads the HTML files that fetch_fbref.py
(through soccerdata) saved under ~/soccerdata/data/FBref. Run it any time:

    python pipeline/adv_from_cache.py

A stat whose page is not cached is left empty for that season, never guessed.
"""
import re
import sys
from pathlib import Path

import pandas as pd
from lxml import html

CACHE = Path.home() / "soccerdata" / "data" / "FBref"
LEAGUE = "INT-Champions League"
OUT = Path(__file__).resolve().parents[1] / "data" / "players_advanced.csv"
SEASONS = {"2425": "2024/25", "2526": "2025/26", "2627": "2026/27"}  # new format only
KEY = ["season", "team", "player"]

# soccerdata stat type -> {FBref data-stat attribute: our column name}
PICK = {
    "standard": {"position": "position", "minutes": "minutes", "goals": "goals", "assists": "assists",
                 "pens_made": "penalties", "cards_yellow": "yellow", "cards_red": "red",
                 "games": "games", "games_starts": "starts"},
    "shooting": {"shots": "shots", "shots_on_target": "shots_on_target"},
    "misc": {"tackles_won": "tackles_won", "interceptions": "interceptions", "fouls": "fouls",
             "fouled": "fouled", "crosses": "crosses", "offsides": "offsides", "own_goals": "own_goals"},
    "keeper": {"gk_saves": "saves", "gk_clean_sheets": "clean_sheets", "gk_save_pct": "save_pct",
               "gk_goals_against": "goals_against", "gk_shots_on_target_against": "shots_on_target_against",
               "gk_pens_att": "pens_faced", "gk_pens_saved": "pens_saved"},
}


def num(v: str):
    """Turn an FBref cell into an int/float, or None when empty."""
    v = v.replace(",", "").strip()
    try:
        return float(v) if "." in v else int(v)
    except ValueError:
        return v or None


def cache_file(stat: str, code: str) -> Path:
    return CACHE / f"players_{LEAGUE}_{code}_{stat}.html"


def parse(stat: str, code: str) -> pd.DataFrame | None:
    """Parse one cached player table; None if the page is not cached."""
    f = cache_file(stat, code)
    if not f.exists():
        return None
    # FBref ships the player table inside an HTML comment; uncomment it first.
    text = f.read_text(encoding="utf-8").replace("<!--", "").replace("-->", "")
    tables = html.fromstring(text).xpath(f"//table[@id='stats_{stat}']")
    if not tables:
        print(f"  {code} {stat}: no player table in the cached page")
        return None
    # In-progress seasons repeat the table (totals, then a per-match view); the first is totals.
    rows = []
    for tr in tables[0].xpath("./tbody/tr[not(contains(@class,'thead'))]"):
        cells = {c.get("data-stat"): c.text_content() for c in tr.xpath("./th|./td")}
        if not cells.get("player"):
            continue
        row = {"season": SEASONS[code],
               "team": re.sub(r"^[a-z]{2,3}\s+", "", cells.get("team", "").strip()),  # drop country code
               "player": cells["player"].strip()}
        row.update({out: num(cells.get(src, "")) for src, out in PICK[stat].items()})
        rows.append(row)
    return pd.DataFrame(rows)


def build(out: Path = OUT) -> pd.DataFrame:
    """Merge every cached table per season and write the CSV."""
    frames = []
    for code in SEASONS:
        merged = None
        for stat in PICK:
            part = parse(stat, code)
            print(f"{SEASONS[code]} {stat}: {'not cached' if part is None else f'{len(part)} players'}")
            if part is None:
                continue
            merged = part if merged is None else merged.merge(part, on=KEY, how="left")
        if merged is not None:
            frames.append(merged)
    df = pd.concat(frames, ignore_index=True)
    for cols in PICK.values():  # keep every column, even when no season had its page
        for c in cols.values():
            if c not in df:
                df[c] = None
    df.to_csv(out, index=False, encoding="utf-8")
    print(f"Wrote {len(df)} player-seasons to {out}")
    print(df.drop(columns=KEY).notna().groupby(df.season).sum().T.to_string())
    return df


if __name__ == "__main__":
    build(Path(sys.argv[1]) if len(sys.argv) > 1 else OUT)
