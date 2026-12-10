"""Checks that every player id is one person and that no two people are shown under one label.

  python pipeline/player_identity.py   lists names shared by different players, in every source

One person cannot play for two clubs at once, so an id whose clubs overlap within a season (or two clubs on
one date) is two people merged. Sportmonks' player IDs are the reference: each published id must be one
Sportmonks player. tests/test_player_identity.py runs the same checks.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import player_source  # noqa: E402

DATA = player_source.DATA


def overlapping_clubs(rows: pd.DataFrame, key: str = "pid") -> list[dict]:
    """Ids (by `key`) with two clubs in one season whose match dates interleave: two people, not a transfer."""
    out = []
    played = rows[rows.minutes > 0] if "minutes" in rows else rows
    for (k, season), g in played.groupby([key, "season"]):
        if g.team.nunique() < 2:
            continue
        spans = g.groupby("team").date.agg(["min", "max"]).sort_values("min")
        if (spans["min"].iloc[1:].to_numpy() <= spans["max"].iloc[:-1].to_numpy()).any():
            out.append({"id": k, "season": season, "clubs": {t: f"{a} to {b}" for t, (a, b) in spans.iterrows()}})
    return out


def sportmonks_clashes() -> list[dict]:
    """Names (accents and case ignored) that Sportmonks gives to more than one player ID."""
    pm = player_source.match_rows("sportmonks")
    pm = pm[pm.minutes > 0]
    who = pm.groupby("player_id").agg(name=("name", "first"), clubs=("team", lambda v: sorted(set(v))),
                                      seasons=("season", lambda v: sorted(set(v))), minutes=("minutes", "sum"))
    who["key"] = who.name.map(player_source.slug)
    return [{"name": " / ".join(sorted(set(g.name))),
             "players": [{"sportmonks_id": int(i), "clubs": r.clubs, "seasons": r.seasons, "minutes": int(r.minutes)}
                         for i, r in g.iterrows()]}
            for _, g in who.groupby("key") if len(g) > 1]


def fbref_to_sportmonks() -> dict[str, set[int]]:
    """Each published FBref pid -> the Sportmonks player IDs its rows are (via the extractor's name match)."""
    sm = player_source.match_rows("sportmonks").dropna(subset=["fbref_name"])
    sm_ids = sm.groupby(["season", "team", "fbref_name"]).player_id.agg(set).to_dict()
    adv = player_source.season_totals("fbref")
    out: dict[str, set[int]] = {}
    for r in adv.itertuples():
        club = player_source.FBREF_CLUB.get(r.team, r.team)
        out.setdefault(r.pid, set()).update(sm_ids.get((r.season, club, r.fbref_name), set()))
    return out


def label_problems(app: dict) -> list[str]:
    """Published lists where one id has two labels, or two ids could not be told apart on the page."""
    probs = []
    key = player_source.slug
    rated = app["player_ratings"]["players"]
    if len({p["id"] for p in rated}) != len(rated):
        probs.append("player_ratings: an id listed twice")
    # The ratings tables show the label alone, so labels must differ.
    seen = {}
    for p in rated:
        if seen.setdefault(key(p["player"]), p["id"]) != p["id"]:
            probs.append(f"player_ratings: {p['player']!r} is two players with no club to tell them apart")
    # Stats rows and leaderboards show the club beside the name: a label may repeat only with another club.
    lists = {"players.advanced": [(p["id"], p["player"], p["team"]) for p in app["players"].get("advanced", [])],
             "players.all": [(p["id"], p["player"], p["club"]) for p in app["players"]["all"]]}
    for s in ["2024/25", "2025/26", "2026/27"]:
        lists[f"players.{s}"] = [(p["id"], p["player"], p["club"]) for p in app["players"][s]]
    for name, rows in lists.items():
        labels, shown = {}, {}
        for i, lab, club in rows:
            if labels.setdefault(i, lab) != lab:
                probs.append(f"{name}: id {i!r} has two labels, {labels[i]!r} and {lab!r}")
            if shown.setdefault((key(lab), club), i) != i:
                probs.append(f"{name}: {lab!r} at {club} is two players with nothing to tell them apart")
    return probs


def main() -> None:
    print("Published (FBref) player ids whose clubs overlap in a season:",
          overlapping_clubs(player_source.match_rows("fbref")) or "none")
    app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
    print("Published labels:", label_problems(app) or "every id has one label and no two players look alike")
    if not player_source.available("sportmonks"):
        print("No local Sportmonks data: the Sportmonks checks need data/sportmonks/player_matches.csv")
        return
    print("\nNames Sportmonks gives to more than one player:")
    for c in sportmonks_clashes():
        print(f"  {c['name']}: " + "; ".join(f"id {p['sportmonks_id']} {', '.join(p['clubs'])} "
                                            f"({', '.join(p['seasons'])}, {p['minutes']} min)" for p in c["players"]))
    many = {k: v for k, v in fbref_to_sportmonks().items() if len(v) > 1}
    print("Published ids that are more than one Sportmonks player:", many or "none")
    print("Sportmonks ids whose clubs overlap in a season:",
          overlapping_clubs(player_source.match_rows("sportmonks")) or "none")


if __name__ == "__main__":
    main()
