"""The SQL tables in pipeline/sql/ give exactly the numbers the pandas pipeline wrote to data/app_data.json.

Builds the DuckDB database in memory from the committed CSVs (pipeline/build_db.py) and compares each table
(Elo, team-season tables, strength of schedule, format effect, player leaderboards, position ratings).
Run with: python -m pytest tests
"""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))
import build_db  # noqa: E402
import sql_check  # noqa: E402


@pytest.fixture(scope="module")
def con():
    c = build_db.build()
    yield c
    c.close()


@pytest.fixture(scope="module")
def app():
    return sql_check.app_data()


@pytest.mark.parametrize("table", list(sql_check.CHECKS))
def test_sql_matches_pandas(con, app, table):
    if not sql_check.runnable(con, table):
        pytest.skip("ratings kept from the last local build (no Sportmonks per-match file here)")
    got, want = sql_check.CHECKS[table](con, app)
    assert got, f"{table}: SQL returned nothing"
    assert sql_check.first_difference(got, want, table) is None
    assert got == want


def test_every_table_loaded(con):
    for table, csv in [("matches", "matches.csv"), ("fixtures", "fixtures.csv"),
                       ("matches_old_format", "matches_old_format.csv"), ("predictions_log", "predictions_log.csv")]:
        lines = (build_db.DATA / csv).read_text(encoding="utf-8").strip().splitlines()
        assert con.execute(f"SELECT count(*) FROM {table}").fetchone()[0] == len(lines) - 1, table
    assert con.execute("SELECT count(*) FROM leaderboards").fetchone()[0] > 0
    import player_source
    if player_source.match_rows(build_db.rating_source()) is not None:
        assert con.execute("SELECT count(*) FROM player_matches").fetchone()[0] > 0


def test_player_stats_are_the_published_source(con):
    import player_source
    n = con.execute("SELECT count(*) FROM player_seasons").fetchone()[0]
    assert n == len(player_source.season_totals(build_db.rating_source()))


def test_a_mismatch_is_caught():
    assert sql_check.first_difference({"a": [1, 2.5]}, {"a": [1, 2.4]}) == ".a[1]: SQL 2.5, pandas 2.4"
    assert sql_check.first_difference([{"x": None}], [{"x": 0}]) is not None
    assert sql_check.first_difference({"a": 1}, {"a": 1, "b": 2}) is not None
