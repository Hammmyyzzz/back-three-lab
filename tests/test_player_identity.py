"""Every player id is one person, and no two people are shown under one label.

One person cannot play for two clubs at once: an id whose clubs' match dates interleave within a season is two
people merged. Sportmonks' player IDs are the reference: each published id must be one Sportmonks player (those
checks need the local, gitignored Sportmonks data and are skipped without it, as in CI).
Run with: python -m pytest tests
"""
import json
import sys
from pathlib import Path

import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))
import player_identity  # noqa: E402
import player_source  # noqa: E402

HAS_SM = player_source.SM_FILE.exists()   # the per-match file (local only; CI has the derived totals)
needs_sm = pytest.mark.skipif(not HAS_SM, reason="no local Sportmonks data (data/sportmonks/, gitignored)")


@pytest.fixture(scope="module")
def app():
    return json.loads((player_source.DATA / "app_data.json").read_text(encoding="utf-8"))


def test_no_published_id_is_two_people():
    assert player_identity.overlapping_clubs(player_source.match_rows("fbref")) == []


def test_the_check_catches_a_merge():
    # Keyed by name, FBref's two Nicolás Gonzálezes (Juventus/Atlético and Man City) are one id: caught.
    merged = player_identity.overlapping_clubs(player_source.match_rows("fbref"), key="name")
    assert {(m["id"], m["season"]) for m in merged} >= {("Nicolás González", "2025/26")}


def test_season_totals_and_match_rows_agree_on_ids():
    adv, pm = player_source.season_totals("fbref"), player_source.match_rows("fbref")
    assert adv.groupby("pid").player.nunique().max() == 1
    lab = dict(zip(adv.pid, adv.player))
    assert all(lab.get(i, p) == p for i, p in zip(pm.pid, pm.player))


def test_identities_file_rows_exist():
    idt = pd.read_csv(player_source.IDENTITIES)
    rows = set(zip(*[pd.concat([pd.read_csv(player_source.DATA / f)[c] for f in ["players_advanced.csv", "players_matches.csv"]])
                     for c in ["season", "team", "player"]]))
    assert set(zip(idt.season, idt.team, idt.player)) <= rows
    assert idt.groupby("player").id.nunique().min() > 1, "a name listed with one id splits nothing"


def test_labels_tell_players_apart(app):
    assert player_identity.label_problems(app) == []


def test_label_problems_are_found(app):
    bad = json.loads(json.dumps(app))
    p = bad["player_ratings"]["players"]
    p.append({**p[0], "id": p[0]["id"] + "-other"})
    assert any("two players" in x for x in player_identity.label_problems(bad))
    p.pop()
    p[1] = {**p[1], "id": p[0]["id"]}
    assert any("id listed twice" in x for x in player_identity.label_problems(bad))


@needs_sm
def test_each_published_id_is_one_sportmonks_player():
    assert {k: v for k, v in player_identity.fbref_to_sportmonks().items() if len(v) > 1} == {}


@needs_sm
def test_no_sportmonks_id_is_two_people():
    assert player_identity.overlapping_clubs(player_source.match_rows("sportmonks")) == []


@needs_sm
def test_sportmonks_players_sharing_a_name_get_their_club():
    pm = player_source.match_rows("sportmonks")
    lab = pm.groupby("pid").player.first()
    for c in player_identity.sportmonks_clashes():
        shown = [lab[str(p["sportmonks_id"])] for p in c["players"]]
        assert len({player_source.slug(s) for s in shown}) == len(shown), shown
        assert all("(" in s for s in shown), shown
