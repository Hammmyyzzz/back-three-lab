"""Load the cleaned data into DuckDB (data/backthree.duckdb) and build the main analysis tables in SQL.

Tables loaded (one row per CSV row, with file_row keeping the file's order):
  matches, fixtures, matches_old_format   from parse_matches.py
  leaderboards                            every player's goals and assists per season (UEFA, official)
  player_seasons, player_matches          what the ratings are built from (player_source.ratings_source():
                                          Sportmonks, read from the local files; without them, as in CI, FBref,
                                          and the rating checks are skipped). In memory and gitignored only.
  predictions_log, uefa_team_of_season
  params, club_names, rating_*            settings and the fitted rating weights, read from app_data.json

Then every pipeline/sql/*.sql file runs in name order: Elo, team-season tables, strength of schedule,
format effect, player leaderboards and position ratings. sql_check.py compares each with the pandas
output in app_data.json and this script stops if any number differs.

The database is rebuilt from scratch on every run and kept out of git.
Run after ratings.py (it reads the rating weights from app_data.json).
"""
from __future__ import annotations

import ast
import json
import os
import sys
from pathlib import Path

import duckdb
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import player_source  # noqa: E402
import rating_spec  # noqa: E402
import league_prior  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
SQL = Path(__file__).resolve().parent / "sql"
DB_FILE = DATA / "backthree.duckdb"
CURRENT = "2026/27"



def ratings_constant(name: str):
    """A literal defined at the top of ratings.py (read, not imported: importing it runs the ratings)."""
    tree = ast.parse((Path(__file__).resolve().parent / "ratings.py").read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", None) == name for t in node.targets):
            return ast.literal_eval(node.value)
    raise KeyError(name)


# Club names in the player source -> matches.csv, and rate stats (numerator, denominator), as ratings.py has them.
CLUB_NAMES = player_source.FBREF_CLUB
RATIO = dict(rating_spec.BASE_RATIO)   # the rating definitions (rating_spec.py), shared with ratings.py and league_ratings.py
MIN_RATED = ratings_constant("MIN_RATED")
ID_COLS = ["season", "team", "pid", "player", "position"]


def with_row(df: pd.DataFrame) -> pd.DataFrame:
    df = df.reset_index(drop=True)
    df.insert(0, "file_row", range(len(df)))
    return df


def rating_source() -> str:
    """The ratings' source where its files are here (Sportmonks only on the machine that fetched it), else FBref."""
    src = player_source.ratings_source()
    return src if player_source.available(src) else "fbref"


def player_seasons() -> pd.DataFrame:
    """Season totals of the ratings' source: identifiers plus every numeric count, as DOUBLE."""
    src = rating_source()
    adv = player_source.season_totals(src)
    rates = [k for k in RATIO if k in adv.columns]   # recomputed from their parts in SQL
    for r in player_source.ROLES:   # minutes started per role (Sportmonks line-ups); none on FBref
        if "min_" + r not in adv:
            adv["min_" + r] = 0.0
    for k in player_source.SEASONAL:   # later-season stats and their minutes (Sportmonks); none on FBref
        for c in (k, k + "_min"):
            if c not in adv:
                adv[c] = float("nan")
    nums = [c for c in adv.columns if c not in ID_COLS + rates and pd.api.types.is_numeric_dtype(adv[c])]
    return with_row(adv[ID_COLS + nums].astype({c: "float64" for c in nums}))


def leaderboards() -> pd.DataFrame:
    """Every player's goals, assists, matches and minutes per season (player_source.season_scoring, UEFA), as analyze.py
    builds players.all from them."""
    d = player_source.season_scoring()[["season", "id", "player", "club", "position", "matches", "minutes", "goals", "assists"]]
    return with_row(d).rename(columns={"file_row": "ord"})


def rating_params(app: dict) -> dict[str, pd.DataFrame]:
    pr = app["player_ratings"]
    ratio = {k: v.get("ratio") or RATIO.get(k) for k, v in pr["stats"].items()}
    stats = pd.DataFrame([{"stat": k, "direction": -1 if v["lower_is_better"] else 1, "adjusted": v["opponent_adjusted"],
                           "possession": bool(v.get("possession_adjusted")),
                           # later-season stats: per 90 of their own minutes column (player_source.SEASONAL)
                           "minutes_col": k + "_min" if v.get("recorded_from") else None,
                           "ratio_num": ratio[k][0] if ratio[k] else None, "ratio_den": ratio[k][1] if ratio[k] else None}
                          for k, v in pr["stats"].items()])
    feats = pd.DataFrame([{"grp": g, "stat": k, "ord": i, "weight": float(pr["weights"][g]["used"][k])}
                          for g, ks in pr["features"].items() for i, k in enumerate(ks)])
    scores = pd.DataFrame([{"grp": g, "score": s, "stat": k} for g, subs in pr["scores"].items()
                           for s, v in subs.items() for k in v["stats"]], columns=["grp", "score", "stat"])
    no_overall = pd.DataFrame({"grp": list(pr["no_overall"])}, dtype="object")
    # Role groups in order (ties on minutes go to the first), when the ratings are by line-up role.
    roles = pd.DataFrame([{"grp": g, "ord": i} for i, g in enumerate(pr.get("roles") or {})], columns=["grp", "ord"])
    # Each role's jobs in order with their weights (the rating is their weighted sum); none on FBref.
    jobs = pd.DataFrame([{"grp": g, "score": c, "ord": i, "weight": float(w)}
                         for g, v in pr["weights"].items() for i, (c, w) in enumerate((v.get("components") or {}).items())],
                        columns=["grp", "score", "ord", "weight"])
    # rating_spec.ALT_WEIGHTS: a second set of job weights per role; the better of the two sums is the score.
    alt = pd.DataFrame([{"grp": g, "score": c, "weight": float(w)}
                        for g, v in pr["weights"].items() for c, w in (v.get("alt") or {}).items()],
                       columns=["grp", "score", "weight"])
    # Each season's top-8 clubs (their matches count big_weight times in the ratings).
    top = pd.DataFrame([{"season": s_, "club": c} for s_, cs in ((pr.get("big_games") or {}).get("clubs") or {}).items() for c in cs],
                       columns=["season", "club"], dtype="object")
    return {"rating_stats": stats, "rating_features": feats, "rating_scores": scores, "rating_no_overall": no_overall,
            "rating_top_clubs": top,
            "rating_roles": roles.astype({"grp": "object", "ord": "int64"}),
            "rating_jobs": jobs.astype({"grp": "object", "score": "object", "ord": "int64", "weight": "float64"}),
            "rating_alt": alt.astype({"grp": "object", "score": "object", "weight": "float64"})}


def load(con: duckdb.DuckDBPyConnection, app: dict) -> None:
    tables = {
        "matches": with_row(pd.read_csv(DATA / "matches.csv")),
        "fixtures": with_row(pd.read_csv(DATA / "fixtures.csv")),
        "matches_old_format": with_row(pd.read_csv(DATA / "matches_old_format.csv")),
        "leaderboards": leaderboards(),
        "player_seasons": player_seasons(),
        "predictions_log": with_row(pd.read_csv(DATA / "predictions_log.csv")),
        "uefa_team_of_season": with_row(pd.read_csv(DATA / "uefa_team_of_season.csv")),
        "params": pd.DataFrame([{"current_season": CURRENT, "min_rated": MIN_RATED,
                                 "seasonal_min": float(player_source.SEASONAL_MIN_MINUTES),
                                 "big_weight": float(app["player_ratings"].get("big_weight") or 1.0),
                                 "halfway": float(app["player_ratings"].get("halfway_minutes") or 0.0),
                                 "sample_full": float(app["player_ratings"].get("sample_full_minutes") or 0.0),
                                 "elo_coef": float(app["predictor"]["coef"]["elo"])}]),
        "club_names": pd.DataFrame({"source_name": list(CLUB_NAMES), "club": list(CLUB_NAMES.values())}),
        **rating_params(app),
        # rating_spec.FLEX: roles whose pair of jobs trade weights (the stronger counts double)
        "rating_flex": pd.DataFrame([{"grp": g, "a": a, "b": b} for g, (a, b) in rating_spec.FLEX.items()],
                                    columns=["grp", "a", "b"]),
    }
    pm = player_source.match_rows(rating_source())
    if pm is not None:
        tables["player_matches"] = with_row(pm)
    # League prior (league_prior.py): what each player's rated figures are pulled towards, relative to his league's role
    # average; empty without the league files (the SQL then pulls towards role averages, as ratings.py does).
    used = (app["player_ratings"].get("league_prior") or {}).get("used")
    tables["rating_league_rel"] = (league_prior.relative() if used else pd.DataFrame(columns=league_prior.COLUMNS)).astype(
        {"pid": "object", "grp": "object", "stat": "object", "kind": "object", "rel": "float64"})
    for name, df in tables.items():
        con.register("_df", df)
        con.execute(f"CREATE OR REPLACE TABLE {name} AS SELECT * FROM _df")
        con.unregister("_df")


def run_sql(con: duckdb.DuckDBPyConnection) -> list[str]:
    files = sorted(SQL.glob("*.sql"))
    # The rating SQL is built on the Sportmonks per-match file (line-up roles, started, team defence). Without it, as
    # in CI, the ratings are kept from the last local build and their checks are skipped: skip their SQL too.
    started = con.execute("SELECT count(*) FROM information_schema.columns WHERE table_name = 'player_matches' "
                          "AND column_name = 'started'").fetchone()[0]
    if not started:
        files = [f for f in files if f.name != "50_ratings.sql"]
    for f in files:
        con.execute(f.read_text(encoding="utf-8"))
    return [f.name for f in files]


def build(path: str | Path = ":memory:") -> duckdb.DuckDBPyConnection:
    """A database with the data loaded and every SQL file run (in memory unless a path is given)."""
    app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
    con = duckdb.connect(str(path))
    load(con, app)
    run_sql(con)
    return con


def main() -> None:
    import sql_check
    tmp = DB_FILE.with_suffix(".duckdb.tmp")
    tmp.unlink(missing_ok=True)
    con = build(tmp)
    problems = sql_check.compare_all(con)
    n = {t: con.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
         for t in ["matches", "fixtures", "matches_old_format", "leaderboards", "player_seasons", "predictions_log"]}
    con.close()
    if problems:
        tmp.unlink(missing_ok=True)
        for p in problems:
            print("MISMATCH", p)
        sys.exit(f"build_db: SQL and pandas disagree on {len(problems)} table(s)")
    os.replace(tmp, DB_FILE)
    print(f"Built {DB_FILE.relative_to(ROOT)}: " + ", ".join(f"{k} {v}" for k, v in n.items())
          + f"; SQL matches pandas on {len(sql_check.CHECKS)} tables")


if __name__ == "__main__":
    main()
