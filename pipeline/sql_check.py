"""Compare the SQL tables (pipeline/sql/) with the pandas output in data/app_data.json, number for number.

Each check returns (from SQL, from pandas) in the same shape; compare_all lists every table that differs
with the first place it does. Used by build_db.py (stops the pipeline) and tests/test_sql_layer.py.
"""
from __future__ import annotations

import json
from pathlib import Path

import duckdb

DATA = Path(__file__).resolve().parents[1] / "data"
TEAM_FIELDS = ["season", "team", "country", "played", "won", "drawn", "lost", "gf", "ga", "gd", "gf_pg", "ga_pg",
               "clean_sheets", "failed_to_score", "comebacks", "win_pct", "league_pts", "league_played", "league_gf",
               "league_ga", "league_gd", "reached", "stage_rank", "elo_end", "league_rank"]


def app_data() -> dict:
    return json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))


def rows(con: duckdb.DuckDBPyConnection, sql: str) -> list[dict]:
    cur = con.execute(sql)
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def elo_history(con, app):
    got = {t: [list(x) for x in h] for t, h in con.execute(
        "SELECT team, list([idx, round_even(elo, 0)::INTEGER] ORDER BY idx) FROM elo_after GROUP BY team").fetchall()}
    return got, app["elo_history"]


def current_elo(con, app):
    return dict(con.execute("SELECT team, elo FROM elo_current").fetchall()), app["current_elo"]


def team_seasons(con, app):
    got = rows(con, f"SELECT {', '.join(TEAM_FIELDS)} FROM team_seasons ORDER BY season, team")
    return got, [{k: t[k] for k in TEAM_FIELDS} for t in app["teams"]]


def strength_of_schedule(con, app):
    got = rows(con, "SELECT season, team, sos, sos_rank FROM strength_of_schedule ORDER BY season, team")
    return got, [{k: t[k] for k in ["season", "team", "sos", "sos_rank"]} for t in app["teams"]]


def format_clubs(con, app):
    return rows(con, "SELECT * FROM format_clubs"), app["format_effect"]["clubs"]


def format_countries(con, app):
    return rows(con, "SELECT * FROM format_countries"), app["format_effect"]["countries"]


def format_eras(con, app):
    got = {r.pop("era"): r for r in rows(con, "SELECT * FROM format_eras")}
    fe = app["format_effect"]
    return got, {k: fe[k] for k in ["old_era", "new_era", "old_group", "new_league"]}


def player_leaderboard(con, app):
    return rows(con, "SELECT * FROM player_leaderboard ORDER BY player, id"), app["players"]["all"]


def position_ratings(con, app):
    pr = app["player_ratings"]
    stats = list(pr["stats"])
    per90 = {(p, s): v for p, s, v in con.execute("SELECT pid, stat, round_even(raw, 3) FROM rating_values").fetchall()}
    pct = {(p, g, s): v for p, g, s, v in con.execute(
        "SELECT pid, grp, stat, round_even(pct_raw, 1) FROM rating_percentiles").fetchall()}
    feats = {g: ks for g, ks in pr["features"].items()}
    overall = {(p, g): v for p, g, v in con.execute("SELECT pid, grp, rating FROM rating_overall").fetchall()}
    subs = {}
    for p, g, s, v in con.execute("SELECT pid, grp, score, value FROM rating_subscores").fetchall():
        subs.setdefault((p, g), {})[s] = v
    groups_of = {}
    for p, g in con.execute("SELECT pid, grp FROM rating_groups").fetchall():
        groups_of.setdefault(p, set()).add(g)
    got = []
    for r in rows(con, "SELECT * FROM rating_players ORDER BY player, pid"):
        p = r["pid"]
        order = [r["main"]] + ([r["alt"]] if r["alt"] in groups_of[p] and r["alt"] != r["main"] else [])
        groups = {}
        for g in order:
            groups[g] = {"pct": {k: pct[(p, g, k)] for k in feats[g]}, "rating": overall[(p, g)]}
            if g in pr["scores"]:
                groups[g]["scores"] = subs[(p, g)]
        got.append({"id": p, "player": r["player"], "clubs": r["clubs"], "seasons": r["seasons"], "minutes": int(r["minutes"]),
                    "main": r["main"], "alt": order[1] if len(order) > 1 else None,
                    "opp_elo": round(r["opp_elo"]), "per90": {k: per90[(p, k)] for k in stats}, "groups": groups})
    keys = ["id", "player", "clubs", "seasons", "minutes", "main", "alt", "opp_elo", "per90", "groups"]
    if pr.get("samples"):
        # Sportmonks (derived numbers only): pandas publishes FBref ids and FBref minutes, SQL works in Sportmonks
        # IDs and minutes; map the ids as ratings.py does and leave minutes out (they are not the rated sample).
        import player_source
        ids = player_source.published_ids(player_source.season_totals(player_source.ratings_source()))
        for r in got:
            r["id"] = ids[r["id"]]
            del r["minutes"]
        keys.remove("minutes")
    # pandas gives a percentile for every stat; SQL for the rated ones (the rating's inputs): compare those.
    want = [{k: p[k] for k in keys} for p in pr["players"]]
    for p in want:   # (places, "rank", are a count over the same percentiles: not mirrored)
        p["groups"] = {g: {**{k: x for k, x in v.items() if k != "rank"}, "pct": {k: v["pct"][k] for k in feats[g]}}
                       for g, v in p["groups"].items()}
    return got, want


def rating_opponent(con, app):
    mean_opp, = con.execute("SELECT round_even(mean_opp, 0)::INTEGER FROM rating_mean_opponent").fetchone()
    return mean_opp, app["player_ratings"]["opponent"]["mean_opp_elo"]


CHECKS = {f.__name__: f for f in [elo_history, current_elo, team_seasons, strength_of_schedule, format_clubs,
                                   format_countries, format_eras, player_leaderboard, position_ratings, rating_opponent]}


def first_difference(a, b, path="") -> str | None:
    """Where two JSON-like values first differ (ints and floats compare by value), or None."""
    if isinstance(a, dict) and isinstance(b, dict):
        if set(a) != set(b):
            return f"{path}: keys {sorted(set(a) ^ set(b))[:5]} on one side only"
        for k in a:
            if (d := first_difference(a[k], b[k], f"{path}.{k}")) is not None:
                return d
        return None
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        if len(a) != len(b):
            return f"{path}: {len(a)} items in SQL, {len(b)} in pandas"
        for i, (x, y) in enumerate(zip(a, b)):
            if (d := first_difference(x, y, f"{path}[{i}]")) is not None:
                return d
        return None
    if isinstance(a, bool) or isinstance(b, bool) or not (isinstance(a, (int, float)) and isinstance(b, (int, float))):
        return None if a == b else f"{path}: SQL {a!r}, pandas {b!r}"
    return None if a == b else f"{path}: SQL {a!r}, pandas {b!r}"


# Ratings rebuilt from the ratings source's per-match file (Sportmonks: on the machine that fetched it); without it
# (CI) the committed ratings are kept, built with the Elo of the last local build, so those two checks run only
# where that file is.
NEEDS_MATCH_ROWS = {"position_ratings", "rating_opponent"}


def runnable(con, name: str) -> bool:
    import player_source
    has = con.execute("SELECT count(*) FROM information_schema.tables WHERE table_name = 'player_matches'").fetchone()[0]
    src = player_source.ratings_source()
    here = player_source.SM_FILE.exists() if src == "sportmonks" else (player_source.DATA / "players_matches.csv").exists()
    return name not in NEEDS_MATCH_ROWS or (bool(has) and here)


def compare(con, name: str, app: dict | None = None) -> str | None:
    if not runnable(con, name):
        return None
    got, want = CHECKS[name](con, app or app_data())
    return first_difference(got, want, name)


def compare_all(con) -> list[str]:
    app = app_data()
    return [d for name in CHECKS if (d := compare(con, name, app)) is not None]
