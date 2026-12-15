"""The saved Sportmonks league matches (data/raw/sportmonks/leagues/, from fetch_sportmonks_leagues.py) as one row per
player per match, in the columns sportmonks_extract.py writes for the Champions League, so player_source.match_rows
reads both the same way (roles from the line-ups, possession and team-defence figures, how blanks are read).

Writes, gitignored under data/sportmonks/leagues/ and never committed:
  <league>/player_matches.csv   one row per player who played (minutes > 0), every stat type as a column
  <league>/matches.csv          one row per match: date, home, away and the score, for the league's Elo
  coverage.csv                  per league, season and stat: share of matches where any player has it

Scores, sides and club names come from the match itself (no Champions League match list to tie to). A match without
player stats is left out and listed.
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_sportmonks_leagues import LEAGUES, RAW  # noqa: E402
from sportmonks_extract import EV_GOAL, EV_OWN, EV_PEN, EV_PEN_MISS, POSITION  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "sportmonks" / "leagues"
SEASON = {"2024-2025": "2024/25", "2025-2026": "2025/26", "2026-2027": "2026/27"}
FIXED = ["season", "fixture_id", "date", "phase", "round", "team", "opp", "home", "conceded", "player_id", "player",
         "position", "started", "formation_field", "ev_goals", "ev_pens", "ev_pens_missed", "ev_own_goals"]


def goals(fx: dict) -> dict[str, int]:
    """home/away -> goals at the end (the CURRENT score)."""
    return {s["score"]["participant"]: int(s["score"]["goals"]) for s in fx.get("scores") or [] if s["description"] == "CURRENT"}


def extract(league: str) -> tuple[pd.DataFrame, pd.DataFrame, list]:
    rows, games, skipped = [], [], []
    for folder, season in SEASON.items():
        for f in sorted((RAW / league / folder).glob("fixture_*.json")):
            fx = json.loads(f.read_text(encoding="utf-8"))["data"]
            side = {p["id"]: p["meta"]["location"] for p in fx["participants"]}
            name = {p["id"]: p["name"] for p in fx["participants"]}
            home = next(n for i, n in name.items() if side[i] == "home")
            away = next(n for i, n in name.items() if side[i] == "away")
            sc = goals(fx)
            lineups = fx.get("lineups") or []
            if not lineups or not any(ln.get("details") for ln in lineups) or set(sc) != {"home", "away"}:
                skipped.append((season, fx["id"], fx["name"]))
                continue
            date = fx["starting_at"][:10]
            games.append({"season": season, "fixture_id": fx["id"], "date": date, "home": home, "away": away,
                          "home_goals": sc["home"], "away_goals": sc["away"]})
            club_of = {ln["player_id"]: ln["team_id"] for ln in lineups}
            ev = defaultdict(lambda: defaultdict(int))
            for e in fx.get("events") or []:
                t = e["type_id"]
                # As in sportmonks_extract.py: a goal credited to the other club's player is an own goal.
                if t == EV_GOAL and e.get("player_id") in club_of and club_of[e["player_id"]] != e["participant_id"]:
                    t = EV_OWN
                if t in (EV_GOAL, EV_OWN, EV_PEN, EV_PEN_MISS) and e.get("player_id"):
                    ev[e["player_id"]][t] += 1
            for ln in lineups:
                d = {}
                for x in ln.get("details") or []:
                    v = x["data"].get("value")
                    if isinstance(v, bool) or not isinstance(v, (int, float)):
                        continue
                    d[x["type"]["developer_name"].lower()] = v
                if not d.get("minutes_played"):
                    continue
                pid, loc = ln["player_id"], side[ln["team_id"]]
                rows.append({"season": season, "fixture_id": fx["id"], "date": date, "phase": "League",
                             "round": fx.get("round_id"), "team": name[ln["team_id"]], "opp": away if loc == "home" else home,
                             "home": loc == "home", "conceded": sc["away" if loc == "home" else "home"],
                             "player_id": pid, "player": ln["player_name"], "position": POSITION.get(ln["position_id"]),
                             "started": ln["type_id"] == 11,
                             "formation_field": ln.get("formation_field") if ln["type_id"] == 11 else None,
                             "ev_goals": ev[pid][EV_GOAL] + ev[pid][EV_PEN], "ev_pens": ev[pid][EV_PEN],
                             "ev_pens_missed": ev[pid][EV_PEN_MISS], "ev_own_goals": ev[pid][EV_OWN], **d})
    return pd.DataFrame(rows), pd.DataFrame(games), skipped


def merge_duplicates(pm: pd.DataFrame, league: str) -> pd.DataFrame:
    """One player under two Sportmonks IDs (same name, same club, never in the same match: e.g. Luís Guilherme, West Ham
    2024/25 and 2025/26) becomes one, the ID with more matches; every merge is printed to check."""
    for (name, team), g in pm.groupby(["player", "team"]):
        ids = g.player_id.value_counts()
        if len(ids) < 2 or g.fixture_id.duplicated().any():
            continue
        keep = ids.index[0]
        print(f"  {league}: one player under {len(ids)} IDs, merged: {name} ({team}), seasons {sorted(g.season.unique())}")
        pm.loc[pm.player_id.isin(ids.index[1:]) & (pm.player == name), "player_id"] = keep
    return pm


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    cov = []
    for league in LEAGUES:
        pm, games, skipped = extract(league)
        pm = merge_duplicates(pm, league)
        (OUT / league).mkdir(parents=True, exist_ok=True)
        pm.to_csv(OUT / league / "player_matches.csv", index=False)
        games.to_csv(OUT / league / "matches.csv", index=False)
        stats = sorted(set(pm.columns) - set(FIXED))
        for s, sub in pm.groupby("season"):
            n = sub.fixture_id.nunique()
            for k in stats:
                cov.append({"league": league, "season": s, "stat": k, "matches": n,
                            "pct_matches": round(100 * sub.groupby("fixture_id")[k].apply(lambda v: v.notna().any()).mean(), 1)})
        print(f"{league}: {len(games)} matches, {len(pm)} player rows, {pm.player_id.nunique()} players"
              + (f"; left out (no player stats or score): {skipped}" if skipped else ""))
    pd.DataFrame(cov).to_csv(OUT / "coverage.csv", index=False)


if __name__ == "__main__":
    main()
