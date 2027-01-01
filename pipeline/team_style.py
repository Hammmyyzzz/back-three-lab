"""Team style profiles → `team_style` in data/app_data.json, and data/team_style.json (derived numbers only).

How each club plays, from the Sportmonks per-match player stats summed over its players in each Champions League match
(data/sportmonks/player_matches.csv, local and never committed). Every figure is a rate or a per-match average of
those counts, and each club's place out of 100 among the season's clubs: derived numbers, as Sportmonks' terms allow
(CLAUDE.md). No raw count is published.

  ball_share      its share of the passes in its matches (stands in for possession: Sportmonks gives none here)
  press           opponent passes per defensive action (tackles, interceptions and fouls): lower means it wins the
                  ball back sooner. Over the whole pitch: without event locations this is not PPDA, which counts only
                  the opponent's passes in its own part of the pitch.
  direct          long balls, per 100 passes
  forward         passes into the final third, per 100 passes
  loss            possession lost, per 100 touches (how often its build-up gives the ball away)
  crosses         crosses, per 100 passes
  shots_for       shots per match
  shots_against   opponent shots per match

Without the local per-match file (CI), or once Sportmonks access has ended, the last data/team_style.json is kept.
Run after ratings.py.
"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

REPO = Path(__file__).resolve().parents[1]
DATA = REPO / "data"
sys.path.insert(0, str(REPO / "pipeline"))
import player_source  # noqa: E402

SNAPSHOT = DATA / "team_style.json"
APP = DATA / "app_data.json"
SM_FILE = DATA / "sportmonks" / "player_matches.csv"
COLS = {"passes": "passes", "tackles": "tackles", "interceptions": "interceptions", "fouls": "fouls",
        "long_balls": "long_balls", "passes_in_final_third": "final_third", "possession_lost": "lost",
        "touches": "touches", "total_crosses": "crosses", "shots_total": "shots"}
STATS = {
    "ball_share": {"label": "Share of the ball", "unit": "% of passes", "lower_is_more": False,
                   "note": "its share of the passes in its matches"},
    "press": {"label": "Passes allowed per defensive action", "unit": "passes", "lower_is_more": True,
              "note": "opponent passes per tackle, interception or foul, over the whole pitch (not PPDA: no event locations)"},
    "direct": {"label": "Long balls", "unit": "per 100 passes", "lower_is_more": False, "note": "how direct its passing is"},
    "forward": {"label": "Passes into the final third", "unit": "per 100 passes", "lower_is_more": False, "note": "how far forward it passes"},
    "loss": {"label": "Possession lost", "unit": "per 100 touches", "lower_is_more": False, "note": "how often it gives the ball away"},
    "crosses": {"label": "Crosses", "unit": "per 100 passes", "lower_is_more": False, "note": "how much it crosses"},
    "shots_for": {"label": "Shots", "unit": "per match", "lower_is_more": False, "note": "shots it takes"},
    "shots_against": {"label": "Shots against", "unit": "per match", "lower_is_more": False, "note": "shots it allows"},
}


def club_matches(pm: pd.DataFrame) -> pd.DataFrame:
    """One row per club per match: its players' counts summed, with the opponent's beside them."""
    t = pm.groupby(["season", "fixture_id", "team", "opp"], as_index=False)[list(COLS.values())].sum(min_count=1)
    o = t.rename(columns={c: "opp_" + c for c in COLS.values()}).rename(columns={"team": "opp", "opp": "team"})
    return t.merge(o[["season", "fixture_id", "team", "opp"] + ["opp_" + c for c in COLS.values()]],
                   on=["season", "fixture_id", "team", "opp"], how="left")


def profiles(cm: pd.DataFrame) -> dict:
    out = {}
    for season, g in cm.groupby("season"):
        s = g.groupby("team").agg(matches=("fixture_id", "nunique"), **{c: (c, "sum") for c in COLS.values()},
                                  **{"opp_" + c: ("opp_" + c, "sum") for c in ["passes", "shots"]})
        fig = pd.DataFrame(index=s.index)
        fig["ball_share"] = 100 * s.passes / (s.passes + s.opp_passes)
        fig["press"] = s.opp_passes / (s.tackles + s.interceptions + s.fouls)
        fig["direct"] = 100 * s.long_balls / s.passes
        fig["forward"] = 100 * s.final_third / s.passes
        fig["loss"] = 100 * s.lost / s.touches
        fig["crosses"] = 100 * s.crosses / s.passes
        fig["shots_for"] = s.shots / s.matches
        fig["shots_against"] = s.opp_shots / s.matches
        fig = fig.replace([np.inf, -np.inf], np.nan)
        # Place out of 100 among the season's clubs: 100 the most of it (for press, the fewest passes allowed).
        pct = pd.DataFrame(index=fig.index)
        for k, meta in STATS.items():
            v = -fig[k] if meta["lower_is_more"] else fig[k]
            pct[k] = 100 * (v.rank(method="average") - 1) / max(v.notna().sum() - 1, 1)
        out[season] = {team: {"matches": int(s.loc[team, "matches"]),
                              "stats": {k: {"v": None if pd.isna(fig.loc[team, k]) else round(float(fig.loc[team, k]), 2),
                                            "pct": None if pd.isna(pct.loc[team, k]) else round(float(pct.loc[team, k]), 1)}
                                        for k in STATS}}
                       for team in fig.index}
    return out


def build() -> dict | None:
    if not SM_FILE.exists():
        return None
    pm = pd.read_csv(SM_FILE, usecols=["season", "fixture_id", "team", "opp", *COLS]).rename(columns=COLS)
    cm = club_matches(pm)
    prev = json.loads(SNAPSHOT.read_text(encoding="utf-8")) if SNAPSHOT.exists() else {}
    app = json.loads(APP.read_text(encoding="utf-8"))
    through = (app.get("player_ratings") or {}).get("through") or prev.get("through")
    return {"source": "Sportmonks", "credit": "Data: Sportmonks", "through": through, "stats": STATS,
            "seasons": profiles(cm)}


def main():
    no_access = player_source.SM_NO_ACCESS.exists()
    style = build()
    if style is None:
        if not SNAPSHOT.exists():
            sys.exit("team_style: no Sportmonks per-match file and no data/team_style.json; run update_local.ps1")
        style = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
        print("team_style: no local per-match file, kept data/team_style.json")
    else:
        SNAPSHOT.write_text(json.dumps(style, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        note = " (Sportmonks access has ended: built from the matches already saved)" if no_access else ""
        print(f"team_style: {sum(len(v) for v in style['seasons'].values())} club-seasons{note}")
    app = json.loads(APP.read_text(encoding="utf-8"))
    app["team_style"] = style
    APP.write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
