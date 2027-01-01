"""Where player stats come from, in one place.

Two sources give the same tables (FBref's column names; Sportmonks adds passing and chance creation):
  season_totals(src)  one row per player, club and season (data/players_advanced.csv's columns)
  match_rows(src)     one row per player per match (data/players_matches.csv's columns, game_id per match)

FBref: data/players_advanced.csv and data/players_matches.csv (committed; club names in FBref's spelling).
Sportmonks: data/sportmonks/player_matches.csv from sportmonks_extract.py (local and gitignored; club names as
matches.csv has them).

Sportmonks gave written consent on 11 Dec 2026 (the email is saved by the user). Its terms:
  - we may store Champions League player match stats locally;
  - we may publish only numbers we DERIVE from them (per-90s, percentiles, ratings, line-up roles), on the site and
    in the public repo, and they may stay up after the subscription ends;
  - their underlying data (raw totals or match-by-match values) may be shown only with an active subscription, so
    the site never shows a raw Sportmonks count;
  - the repo never holds raw Sportmonks data or the API token;
  - pages using it credit "Data: Sportmonks" with a link.
So two sources, kept apart:
  source()          the raw counts the site shows (leaderboards, season tables, squads, minutes, match counts):
                    always FBref (Sports Reference's consent)
  ratings_source()  what ratings.py rates from: Sportmonks once SPORTMONKS_PUBLISHED, else FBref. Its output
                    (data/player_ratings.json) holds derived numbers only, with FBref ids, minutes and match counts
                    (published_ids, ratings.py), and is the one Sportmonks-derived file committed; CI keeps it
                    because the raw files below never leave this machine.
Never committed: data/raw/sportmonks/ (API responses), data/sportmonks/ (per match) and data/players_sportmonks.csv
(season totals, sportmonks_extract.py): all gitignored. tests/test_sportmonks_gate.py enforces it.

Every row carries pid, the player's identity, and every consumer keys players by it, never by name:
  Sportmonks  its player ID (one per person, across clubs and seasons)
  FBref       no IDs, so the name as a slug, except names data/player_identities.csv splits between different
              people (checked against Sportmonks' IDs: tests/test_player_identity.py)
`name` is the plain name; `player` is the display label, unique per pid: two people whose names match
(accents and case ignored) get their club added, e.g. "Alisson (Liverpool)" and "Alisson (Shakhtar Donetsk)".
"""
from __future__ import annotations

from pathlib import Path

import re
import unicodedata

import numpy as np
import pandas as pd

SPORTMONKS_PUBLISHED = True   # Sportmonks' written consent, 11 Dec 2026: derived numbers only (see the docstring)

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SM_FILE = DATA / "sportmonks" / "player_matches.csv"
# Written by fetch_sportmonks.py when Sportmonks refuses or cannot be reached (the trial ends before 22 Dec 2026),
# removed by its next successful run. While it is there, ratings.py keeps data/player_ratings.json as it is.
# In data/sportmonks/, so gitignored like the rest of the local Sportmonks files.
SM_NO_ACCESS = DATA / "sportmonks" / "NO_ACCESS"
TOTALS_FILE = DATA / "players_sportmonks.csv"   # Sportmonks season totals: raw counts, local and gitignored, never committed
IDENTITIES = DATA / "player_identities.csv"
# FBref club spellings -> the names used in matches.csv (same list as the web app's FBREF_TEAM).
FBREF_CLUB = {"Manchester City": "Man City", "Manchester Utd": "Man United", "Paris SG": "PSG",
              "Sabah FK": "Sabah", "Shakhtar D.": "Shakhtar Donetsk", "RB Salzburg": "Salzburg",
              "Red Star": "Red Star Belgrade", "FC Copenhagen": "Copenhagen", "FC Kairat": "Kairat Almaty",
              "Frankfurt": "Eintracht Frankfurt", "Pafos FC": "Pafos", "Union SG": "Union Saint-Gilloise"}
LABEL = {"fbref": "FBref", "sportmonks": "Sportmonks"}

# Sportmonks stat -> our column. Sportmonks leaves out a stat that is zero; see match_rows for how blanks are read.
SM_COLUMNS = {
    "assists": "assists", "shots_total": "shots", "shots_on_target": "shots_on_target",
    "yellowcards": "yellow", "redcards": "red", "fouls": "fouls", "fouls_drawn": "fouled", "offsides": "offsides",
    "total_crosses": "crosses", "accurate_crosses": "accurate_crosses", "tackles": "tackles", "tackles_won": "tackles_won",
    "interceptions": "interceptions", "saves": "saves", "goalkeeper_goals_conceded": "goals_against",
    "penalties_saved": "pens_saved", "passes": "passes", "accurate_passes": "accurate_passes",
    "key_passes": "key_passes", "passes_in_final_third": "final_third_passes", "long_balls": "long_balls",
    "long_balls_won": "long_balls_won", "successful_dribbles": "dribbles", "dribbled_attempts": "dribble_attempts",
    "duels_won": "duels_won", "total_duels": "duels", "aerials_won": "aerials_won", "clearances": "clearances",
    "ball_recovery": "recoveries", "blocked_shots": "blocks", "big_chances_created": "big_chances_created",
    "big_chances_missed": "big_chances_missed", "touches": "touches", "dispossessed": "dispossessed",
    "duels_lost": "duels_lost", "chances_created": "chances_created", "through_balls": "through_balls",
    "aerials_lost": "aerials_lost", "dribbled_past": "dribbled_past",
    # 16 Dec 2026: errors that led to an opponent's shot, and a keeper's claimed crosses (recorded in two-thirds to
    # four-fifths of matches in every competition and season; a blank is a zero where the match records it).
    "error_lead_to_shot": "errors_to_shot", "good_high_claim": "high_claims",
    # Recorded in every match of all three seasons (16 Dec 2026): the parts of the backward-pass share and possession
    # lost per touch (rating_spec.SM_RATIO).
    "backward_passes": "backward_passes", "possession_lost": "possession_lost",
}
SM_KEEPER_ONLY = {"saves", "goals_against", "pens_saved", "high_claims"}   # (not KEEPER_ONLY: that name is the UEFA map below)

# Roles, from where each starter stands in his club's line-up drawing (Sportmonks' formation_field, "row:column",
# row 1 the keeper, the last row the attack). Sportmonks' own four positions put holding midfielders with wingers and
# centre-backs with full-backs; the line-up says what the manager asked him to do that match.
# Strikers and wingers apart (11 Dec 2026, the user's decision, docs/PRESENTATION_SPEC.md round 2 B3).
# Every rated group needs MIN_GROUP players in each scope (ratings.py stops otherwise; 14 Dec 2026, the user). A
# smaller role is folded into its nearest group (MERGED): line_roles still says where he stood, the match rows carry
# the merged group. Attacking midfielders (18 rated, 20 this season) were folded into wingers on 14 Dec 2026; since
# 16 Dec 2026 (the user) they are their own role again, exempt from MIN_GROUP (SMALL_OK) and marked "a small group" on
# the site. A role in SMALL_OK is rated however few players it has; any other role under MIN_GROUP still stops ratings.py.
MIN_GROUP = 25
MERGED: dict[str, str] = {}
SMALL_OK = {"AM"}
ROLES = [r for r in ["GK", "CB", "FB", "CM", "AM", "ST", "W"] if r not in MERGED]
ROLE_LABEL = {"GK": "goalkeeper", "CB": "centre-back", "FB": "full-back or wing-back", "CM": "central or defensive midfielder",
              "AM": "attacking midfielder", "ST": "striker", "W": "winger"}


def line_roles(xi: list[tuple[int, int, int]]) -> dict[int, str]:
    """One club's starting XI as (row, column, player_id) -> player_id: role.
    Back line: the two outside players of a back four or five are full-backs (wing-backs), the rest centre-backs.
    Front line: in a front three or more, the outside two are wingers (W) and the rest strikers (ST); a front line of
    one or two is strikers. Between them: with three at the back, the outside two of the first midfield line of four or
    more are wing-backs; the outside two of any other line of four or more are wide midfielders, counted as wingers (W);
    in the line just behind the attack, when there is more than one midfield line, a line of three is two wingers (W)
    and a number 10 (AM) and a line of one or two are number 10s (AM); everyone else in midfield is a central or
    defensive midfielder (CM)."""
    rows: dict[int, list[tuple[int, int]]] = {}
    for r, c, p in xi:
        rows.setdefault(r, []).append((c, p))
    order = sorted(rows)
    out = {p: "GK" for _, p in rows[order[0]]}
    lines = [sorted(rows[r]) for r in order[1:]]
    if len(lines) < 2:
        return out
    back, mids, front = lines[0], lines[1:-1], lines[-1]
    for i, (_, p) in enumerate(back):
        out[p] = "FB" if len(back) >= 4 and i in (0, len(back) - 1) else "CB"
    for i, (_, p) in enumerate(front):
        out[p] = "W" if len(front) >= 3 and i in (0, len(front) - 1) else "ST"
    for j, line in enumerate(mids):
        n, top = len(line), j == len(mids) - 1 and len(mids) > 1
        for i, (_, p) in enumerate(line):
            edge = i in (0, n - 1)
            if n >= 4 and edge:
                out[p] = "FB" if len(back) <= 3 and j == 0 else "W"
            elif top and n == 3:
                out[p] = "W" if edge else "AM"
            elif top and n <= 2:
                out[p] = "AM"
            else:
                out[p] = "CM"
    return out


# Possession: each club's share of the passes in a match (Sportmonks gives no possession figure here; the pass share
# is the usual stand-in), kept within 25-75%. Defensive actions are scaled by how much of the ball the opponent had,
# passing volume by how much his own club had, both to an even 50-50 match.
# Stats Sportmonks records only in later seasons (big chances created and chances created: 2025/26 on, 2024/25 in
# 60-71% of matches). Counted only in seasons where 85%+ of matches record them, and there only in matches that do;
# each gets a minutes column (k + "_min": minutes in those matches) for its per-90, and a per-90 needs
# SEASONAL_MIN_MINUTES of them.
SEASONAL = ["chances_created", "big_chances_created"]
SEASONAL_SHARE, SEASONAL_MIN_MINUTES = 0.85, 450

POSS_CLIP = (0.25, 0.75)
POSS_DEF = ["tackles_won", "interceptions", "recoveries", "clearances", "blocks", "dribbled_past", "duels_won"]
POSS_VOL = ["passes", "accurate_passes", "final_third_passes", "long_balls_won", "touches"]


def source() -> str:
    """The source of every raw count the site shows: FBref. Sportmonks' terms allow only derived numbers."""
    return "fbref"


def ratings_source(preview: bool = False) -> str:
    """The source ratings.py rates from: Sportmonks once published (or for the local preview), else FBref."""
    return "sportmonks" if SPORTMONKS_PUBLISHED or preview else "fbref"


def available(src: str) -> bool:
    return (SM_FILE.exists() or TOTALS_FILE.exists()) if src == "sportmonks" else (DATA / "players_advanced.csv").exists()


def slug(name: str) -> str:
    """Lower case, accents dropped, anything else between words a hyphen: how names are compared and linked."""
    s = unicodedata.normalize("NFKD", str(name))
    return re.sub(r"[^a-z0-9]+", "-", "".join(c for c in s if not unicodedata.combining(c)).lower()).strip("-")


def fbref_ids(df: pd.DataFrame) -> list[str]:
    """FBref rows (season, team, player) -> pid: the identities file where it lists the row, else the name's slug.
    A name the file lists must have every one of its rows listed, so no row of a split name falls through."""
    idt = pd.read_csv(IDENTITIES) if IDENTITIES.exists() else pd.DataFrame(columns=["season", "team", "player", "id"])
    key = dict(zip(zip(idt.season, idt.team, idt.player), idt.id))
    split = set(idt.player)
    out = []
    for s, t, p in zip(df.season, df.team, df.player):
        if p in split and (s, t, p) not in key:
            raise ValueError(f"{p!r} ({s}, {t}) is split in {IDENTITIES.name} but this row is not listed")
        out.append(key.get((s, t, p), slug(p)))
    return out


def labels(df: pd.DataFrame, club_of=lambda t: t) -> pd.Series:
    """pid -> display label: the name he has most often; his latest club added when another pid's name matches.
    df needs pid, name, season, team and minutes."""
    name = df.groupby("pid").name.agg(lambda s: s.value_counts().index[0])
    latest = (df.assign(club=df.team.map(club_of)).sort_values(["season", "minutes"], kind="stable")
              .groupby("pid").club.last())
    key = name.map(slug)
    clash = key[key.duplicated(keep=False)].index
    out = name.copy()
    out.loc[clash] = [f"{name[i]} ({latest[i]})" for i in clash]
    dup = out.map(slug)
    assert not dup.duplicated().any(), f"players still sharing a label: {sorted(out[dup.duplicated(keep=False)])}"
    return out


_FBREF_LABELS: pd.Series | None = None


def _fbref_labels() -> pd.Series:
    """One set of FBref labels, from the season totals, for both FBref tables."""
    global _FBREF_LABELS
    if _FBREF_LABELS is None:
        adv = pd.read_csv(DATA / "players_advanced.csv")
        _FBREF_LABELS = labels(adv.assign(pid=fbref_ids(adv), name=adv.player), lambda t: FBREF_CLUB.get(t, t))
    return _FBREF_LABELS


def _with_fbref_ids(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["pid"] = fbref_ids(df)
    df["name"] = df.player
    df["fbref_name"] = df.player
    lab = _fbref_labels()
    df["player"] = [lab.get(i, n) for i, n in zip(df.pid, df.name)]
    return df


def match_rows(src: str, file: Path | None = None) -> pd.DataFrame | None:
    """One row per player per match in FBref's columns. `file`: another Sportmonks per-match file in the extractor's
    columns (the league files of sportmonks_league_extract.py); default the Champions League one."""
    if src == "fbref":
        f = DATA / "players_matches.csv"
        return _with_fbref_ids(pd.read_csv(f)) if f.exists() else None
    f = file or SM_FILE
    if not f.exists():
        return None   # CI: the per-match file stays local
    sm = pd.read_csv(f) if file is None else pd.read_csv(f, low_memory=False)
    out = pd.DataFrame({
        "season": sm.season, "game": sm.date + " " + np.where(sm.home, sm.team + "-" + sm.opp, sm.opp + "-" + sm.team),
        "game_id": sm.fixture_id.astype(str), "team": sm.team, "player_id": sm.player_id,
        "pid": sm.player_id.astype(str), "name": sm.player, "player": sm.player,
        "position": sm.position, "started": sm.started, "minutes": sm.minutes_played,
        # Goals: the higher of the player's GOALS figure and his goal events. Each misses a few in 2024/25 that the
        # other has (checked against every result: two matches stay off, see sportmonks_extract.py).
        "goals": np.maximum(sm.goals.fillna(0) if "goals" in sm else 0, sm.ev_goals),
        "penalties": np.maximum(sm.penalties_scored.fillna(0) if "penalties_scored" in sm else 0, sm.ev_pens),
        "pens_att": np.maximum(sm.penalties_scored.fillna(0) if "penalties_scored" in sm else 0, sm.ev_pens)
                    + np.maximum(sm.penalties_misses.fillna(0) if "penalties_misses" in sm else 0, sm.ev_pens_missed),
        "own_goals": sm.ev_own_goals, "date": sm.date,
        "home_team": np.where(sm.home, sm.team, sm.opp), "away_team": np.where(sm.home, sm.opp, sm.team),
        "fbref_name": sm.get("fbref_name"),
    })
    # Keepers: players with most of their minutes in goal. Sportmonks' position for a single match is not
    # reliable for substitutes (it marks some outfield substitutes as keepers), so it is not used for this.
    pos_min = sm.groupby(["player_id", "position"]).minutes_played.sum()
    main_pos = pos_min.groupby(level=0).idxmax().map(lambda t: t[1])
    keeper = sm.player_id.map(main_pos) == "GK"
    for k, col in SM_COLUMNS.items():
        v = sm[k] if k in sm else pd.Series(np.nan, index=sm.index)
        # A blank is a zero when the match records that stat for anyone (Sportmonks omits zeros); in a match
        # where nobody has it, it was not recorded and stays missing. Keeper stats: zero for every keeper who
        # played (two clean sheets leave goals conceded blank on both sides), missing for outfield players.
        if col in SM_KEEPER_ONLY:
            v = v.fillna(0).where(keeper)
        else:
            recorded = v.notna().groupby(sm.fixture_id).transform("any")
            v = v.fillna(0).where(recorded)
        out[col] = v
    # Later-season stats (SEASONAL): blank in seasons that mostly lack them, with the minutes of the matches that have them.
    for k in SEASONAL:
        rec = out[k].notna().groupby(sm.fixture_id).transform("any")
        share = rec.groupby(sm.fixture_id).first().groupby(sm.groupby("fixture_id").season.first()).mean()
        keep = sm.season.map(share).fillna(0) >= SEASONAL_SHARE
        out[k] = out[k].where(keep)
        out[k + "_min"] = sm.minutes_played.where(out[k].notna(), 0).astype(float)
    # Goals against, as FBref counts them (own goals included): with one keeper in the match, what his club conceded
    # by the result; when two shared it, Sportmonks' split between them (which leaves out own goals).
    n_keepers = keeper.groupby([sm.fixture_id, sm.team]).transform("sum")
    out["goals_against"] = np.where(keeper & (n_keepers == 1), sm.conceded, out.goals_against)
    out["goals_against"] = out.goals_against.where(keeper)
    # Shots on target faced: saves plus goals conceded, less own goals (not shots), which only the single-keeper
    # figure includes.
    team_og = out.own_goals.groupby([sm.fixture_id, sm.team]).transform("sum")
    out["shots_on_target_against"] = out.saves + out.goals_against - np.where(n_keepers == 1, team_og, 0)
    # Role in each match he started (line_roles); none for a substitute or a match with no line-up drawing.
    out["role"] = None
    if "formation_field" in sm:
        st = sm[sm.formation_field.notna()]
        rc = st.formation_field.str.split(":", expand=True).astype(int)
        role = {}
        for (fx, team), g in st.assign(r=rc[0], c=rc[1]).groupby(["fixture_id", "team"]):
            for p, r in line_roles(list(zip(g.r, g.c, g.player_id))).items():
                role[(fx, p)] = MERGED.get(r, r)
        out["role"] = [role.get((f, p)) for f, p in zip(sm.fixture_id, sm.player_id)]
    # Duels and aerial duels contested (won plus lost: Sportmonks' own totals do not always add up), for success rates.
    out["duels_contested"] = out.duels_won + out.duels_lost
    out["aerials_contested"] = out.aerials_won + out.aerials_lost
    # Challenges on a dribbler: tackles plus times dribbled past, for the share of dribblers stopped.
    out["challenges"] = out.tackles + out.dribbled_past
    # Team defence (centre-backs and full-backs): what his club conceded while he was on the pitch, as a count that
    # sums to a per 90 (the match's goals and shots on target against x his share of the 90 minutes).
    team_ga = out.goals_against.groupby([sm.fixture_id, sm.team]).transform(lambda v: v.sum(min_count=1))
    team_sot = out.shots_on_target_against.groupby([sm.fixture_id, sm.team]).transform(lambda v: v.sum(min_count=1))
    out["team_ga_on"] = team_ga * sm.minutes_played / 90
    out["team_sot_on"] = team_sot * sm.minutes_played / 90
    # Possession-adjusted copies (_padj) of the defensive and passing-volume counts.
    team_passes = out.passes.groupby([sm.fixture_id, sm.team]).transform("sum")
    all_passes = out.passes.groupby(sm.fixture_id).transform("sum")
    share = (team_passes / all_passes).clip(*POSS_CLIP)
    out["team_share"] = share
    for k in POSS_DEF:
        out[k + "_padj"] = out[k] * 0.5 / (1 - share)
    for k in POSS_VOL:
        out[k + "_padj"] = out[k] * 0.5 / share
    # A match where his listed position says keeper but he is not one (or the other way round): his usual position.
    out["position"] = np.where((sm.position == "GK") != keeper, sm.player_id.map(main_pos), sm.position)
    # One name and one display label per player (his Sportmonks ID), whatever spelling a match has.
    name = out.groupby("pid").name.agg(lambda s: s.value_counts().index[0])
    out["name"] = out.pid.map(name)
    out["player"] = out.pid.map(labels(out))
    return out


# FBref lists one broad position per player-season, its first one deciding his group, which puts many wingers with
# the midfielders. data/position_overrides.csv records, for players checked by hand, the position his own club's
# official site gives (with the page and the date checked). It decides the main group; FBref's other listed position,
# if it differs, stays as the second one. Not used for Sportmonks, whose roles come from the line-ups.
OVERRIDES_FILE = DATA / "position_overrides.csv"
GROUP_CODES = {"GK", "DF", "MF", "FW"}


def position_overrides() -> dict[str, str]:
    """pid -> the club's broad position (GK, DF, MF, FW), from rows with one."""
    if not OVERRIDES_FILE.exists():
        return {}
    o = pd.read_csv(OVERRIDES_FILE, dtype=str).fillna("")
    o = o[o.group.isin(GROUP_CODES)]
    return dict(zip(o.pid, o.group))


def apply_overrides(df: pd.DataFrame) -> pd.DataFrame:
    """FBref position codes with the club's position first: for a club forward "MFFW" becomes "FWMF" (FBref's other
    listed position stays second) and a single "MF" becomes "FW"."""
    ov = position_overrides()
    if not ov:
        return df
    def fix(pid: str, pos) -> str:
        g = ov.get(pid)
        if g is None:
            return pos
        listed = [pos[i:i + 2] for i in range(0, len(pos), 2)] if isinstance(pos, str) else []
        other = [c for c in listed if c != g]
        return g + (other[0] if len(listed) > 1 and other else "")
    df = df.copy()
    df["position"] = [fix(p, x) for p, x in zip(df.pid, df.position)]
    return df


def season_totals(src: str) -> pd.DataFrame:
    if src == "fbref":
        return apply_overrides(_with_fbref_ids(pd.read_csv(DATA / "players_advanced.csv")))
    pm = match_rows(src)
    if pm is None:
        return pd.read_csv(TOTALS_FILE, dtype={"pid": str})
    club_games = pm.groupby(["season", "team"]).game_id.nunique()
    pm = pm[pm.minutes > 0].copy()
    # Clean sheets as FBref counts them: every keeper who played in a match his club did not concede in.
    team_ga = pm.groupby(["game_id", "team"]).goals_against.transform(lambda s: s.sum(min_count=1))
    pm["clean_sheets"] = np.where(pm.goals_against.notna(), (team_ga == 0).astype(float), np.nan)
    stats = [c for c in pm.columns if c not in {"season", "game", "game_id", "team", "player_id", "pid", "name", "player",
                                                 "position", "started", "date", "home_team", "away_team", "fbref_name",
                                                 "role", "team_share"}]
    g = pm.groupby(["season", "team", "pid"])
    tot = g[stats].sum(min_count=1)
    tot["games"] = g.size()
    tot["starts"] = g.started.sum()
    tot["player"] = g.player.first()
    tot["name"] = g.name.first()
    tot["fbref_name"] = g.fbref_name.first()
    # Position: the one he played most minutes in; a second one (FBref style "MFFW") if it has a quarter of them.
    by_pos = pm.groupby(["season", "team", "pid", "position"]).minutes.sum().unstack(fill_value=0)
    def code(r):
        top = r.sort_values(ascending=False)
        return top.index[0] + (top.index[1] if len(top) > 1 and top.iloc[1] >= 0.25 * r.sum() else "")
    tot["position"] = by_pos.apply(code, axis=1)
    # Minutes started in each role (ROLES), for the ratings' role groups.
    by_role = pm[pm.role.notna()].groupby(["season", "team", "pid", "role"]).minutes.sum().unstack(fill_value=0)
    for r in ROLES:
        tot["min_" + r] = by_role[r].reindex(tot.index).fillna(0) if r in by_role else 0.0
    # Shown to one decimal, as FBref publishes them (the ratings recompute both from their counts).
    tot["save_pct"] = (100 * tot.saves / tot.shots_on_target_against).where(tot.shots_on_target_against > 0).round(1)
    tot["pass_pct"] = (100 * tot.accurate_passes / tot.passes).where(tot.passes > 0).round(1)
    tot["pens_faced"] = np.nan
    tot = tot.reset_index()
    tot["club_games"] = [int(club_games[(s, t)]) for s, t in zip(tot.season, tot.team)]   # club's matches covered
    return tot


# Sportmonks players the extractor found no FBref name for (spelt differently), checked by hand on both sites'
# season lists by club: Sportmonks name -> FBref name.
FBREF_SPELLING = {"Savinho": "Sávio", "Georgiy Sudakov": "Heorhiy Sudakov", "Mykola Matvienko": "Mykola Matviyenko",
                  # 16 Dec 2026: same club, matches and minutes (within 5) in 2026/27 on both sources
                  "Yvan Dibango": "Junior Dibango", "Joane Gadou": "Kouakou Gadou", "Ange N'Guessan": "Caumenan N'Guessan",
                  "Evan Ndicka": "Obite N'Dicka", "Tobias Moi": "Tobias Séne", "Umarali Rakhmonaliev": "Umarali Raxmonaliyev"}


def published_ids(sm: pd.DataFrame) -> dict[str, str]:
    """Sportmonks pid -> the id the site uses for him: the FBref id of the same player (season, club and FBref name),
    so his links, leaderboard rows and season table find him; with no FBref row, his name's slug. No Sportmonks ID is
    published. sm: Sportmonks season totals (season, team, pid, name, fbref_name)."""
    fb = season_totals("fbref")
    key = {(s, FBREF_CLUB.get(t, t), n): p for s, t, n, p in zip(fb.season, fb.team, fb.fbref_name, fb.pid)}
    found: dict[str, set] = {}
    for s, t, p, f, n in zip(sm.season, sm.team, sm.pid, sm.fbref_name, sm.name):
        f = f if isinstance(f, str) else FBREF_SPELLING.get(n)
        fp = key.get((s, t, f))
        found.setdefault(p, set())
        if fp is not None:
            found[p].add(fp)
    two = {p: v for p, v in found.items() if len(v) > 1}
    assert not two, f"Sportmonks players matching more than one FBref id: {two}"
    out = {p: next(iter(v)) for p, v in found.items() if v}
    name = sm.groupby("pid").name.first()
    club = sm.sort_values("season", kind="stable").groupby("pid").team.last()
    taken = set(fb.pid) | set(out.values())
    for p in sorted(set(found) - set(out)):
        # his name's slug, or with his latest club when an FBref player already has it (another Pepe)
        out[p] = slug(name[p]) if slug(name[p]) not in taken else slug(f"{name[p]} {club[p]}")
        assert out[p] not in taken, f"{name[p]}: no FBref row, and the slug {out[p]} is another FBref player's id"
        taken.add(out[p])
    dup = pd.Series(out).duplicated(keep=False)
    assert not dup.any(), f"two Sportmonks players would share an id: {sorted(pd.Series(out)[dup].items())[:5]}"
    return out


# What data/players_sportmonks.csv keeps: identity, the published columns and the counts the ratings use.
# Sportmonks' own match rating and the stats nothing here uses are left out.
TOTALS_COLUMNS = ["season", "team", "pid", "player", "name", "fbref_name", "position", "club_games",
                  "minutes", "games", "starts", "goals", "assists", "penalties", "yellow", "red", "shots", "shots_on_target",
                  "tackles_won", "interceptions", "fouls", "fouled", "crosses", "offsides", "own_goals", "saves",
                  "clean_sheets", "save_pct", "goals_against", "shots_on_target_against", "pens_faced", "pens_saved",
                  "key_passes", "passes", "accurate_passes", "pass_pct", "final_third_passes", "dribbles", "duels_won",
                  "aerials_won", "clearances", "recoveries", "touches", "long_balls", "long_balls_won", "blocks",
                  "dispossessed", "duels_lost", "accurate_crosses", "aerials_lost", "dribbled_past", "duels_contested",
                  "aerials_contested", "backward_passes", "possession_lost", "dribble_attempts"] \
    + ["min_" + r for r in ROLES] + [k + "_padj" for k in POSS_DEF + POSS_VOL] + SEASONAL + [k + "_min" for k in SEASONAL]


def write_totals() -> pd.DataFrame:
    """Season totals from the local per-match file to data/players_sportmonks.csv (raw counts: local, never committed)."""
    tot = season_totals("sportmonks") if SM_FILE.exists() else None
    assert tot is not None, "no local Sportmonks per-match file"
    out = tot[TOTALS_COLUMNS]
    out.to_csv(TOTALS_FILE, index=False)
    return out


# Leaderboard players get the id of the stats player they are: same name (accents and case ignored) in that
# season, the club deciding if two players share the name; else any season; else the name itself.
def leaderboard_ids(lb: pd.DataFrame, season: str, adv: pd.DataFrame | None) -> list[str]:
    if adv is None:
        return [slug(n) for n in lb.player]
    a = adv.assign(club=adv.team.map(lambda t: FBREF_CLUB.get(t, t)))
    keys = {}
    for r in a.itertuples():
        for n in {r.name, r.fbref_name} - {None}:
            if isinstance(n, str):
                keys.setdefault(slug(n), []).append((r.season, r.club, r.pid))
    out = []
    for n, c in zip(lb.player, lb.club):
        cands = keys.get(slug(n), [])
        pick = {p for s_, _, p in cands if s_ == season} or {p for *_, p in cands}
        if len(pick) > 1:
            pick = {p for s_, cl, p in cands if s_ == season and cl == c} or pick
        assert len(pick) <= 1, f"leaderboard {season} {n} ({c}) could be any of {sorted(pick)}"
        out.append(pick.pop() if pick else slug(n))
    return out


def club_coverage(adv: pd.DataFrame, m: pd.DataFrame, season: str, src: str, club_of) -> dict:
    """How far each club's player stats run in the season in progress: matches, matchday and date."""
    out = {}
    cur = adv[adv.season == season].assign(club=lambda d: d.team.map(club_of))
    mc = m[m.season == season]
    if src == "sportmonks":
        n_by = cur.groupby("team").club_games.max()   # matches with Sportmonks statistics, per club
    for club, mins in cur.groupby("club").minutes.sum().items():
        played = mc[(mc.home == club) | (mc.away == club)].sort_values("date")
        if src == "uefa":
            # UEFA's feed also gives season totals; it is updated after every match. Extra time and red cards move
            # the total off whole matches, so only the nearest whole number of matches is taken.
            n = min(max(int(round(mins / 990)), 1), len(played))
        elif src == "fbref":
            # FBref only publishes season totals, so the matches it covers are worked out from the club's total
            # minutes: eleven players times 90 minutes a match (no extra time in the league phase).
            n = int(round(mins / 990))
            assert abs(mins / 990 - n) < 0.3 and 0 < n <= len(played), f"FBref minutes for {club} do not fit {len(played)} matches"
        else:
            n = int(n_by[club])
            assert 0 < n <= len(played), f"Sportmonks has {n} matches for {club}, matches.csv {len(played)}"
        last = played.iloc[n - 1]
        out[club] = {"matches": n, "matchday": int(last["round"].split()[-1]), "date": last.date}
    return out


# FBref's match file spells nine clubs in full where its season totals abbreviate them.
MATCH_TEAM = {"Eintracht Frankfurt": "Frankfurt", "Internazionale": "Inter", "Manchester United": "Manchester Utd",
              "Newcastle United": "Newcastle", "PSV Eindhoven": "PSV", "Paris Saint-Germain": "Paris SG",
              "Red Bull Salzburg": "RB Salzburg", "Shakhtar Donetsk": "Shakhtar D.", "Tottenham Hotspur": "Tottenham"}
POSITION_WORD = {"FW": "Forward", "MF": "Midfielder", "DF": "Defender", "GK": "Goalkeeper"}


UEFA_FILE = DATA / "players_uefa.csv"
UEFA_IDS = {"250174822": "savio", "250131901": "gabriel-magalhaes", "250123952": "nicolas-gonzalez-man-city",
            "250065006": "b-hlul-mustafazad", "250121287": "bruno-felipe", "250223119": "sulei-camara"}
UEFA_POSITION = {"FORWARD": "Forward", "MIDFIELDER": "Midfielder", "DEFENDER": "Defender", "GOALKEEPER": "Goalkeeper"}


def _tokens(name: str) -> frozenset:
    """A name's words, accents and punctuation dropped: "Kim Min-jae" and "Minjae Kim" give the same set."""
    plain = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().lower()
    return frozenset(re.sub(r"[^a-z ]", "", plain.replace("-", "")).split())


def season_scoring() -> pd.DataFrame:
    """Every player's official goals, assists, matches and minutes per season (UEFA, data/players_uefa.csv, from
    fetch_uefa_stats.py, removed 14 Dec 2026: frozen as last published), with the site's player id and club name.

    One row per season and player id. Each UEFA player is matched to FBref's row for that season (whose id the
    rest of the site uses): by the same words in the name, then by a shared surname at the same club, then by
    the same name in another season; a player FBref doesn't have gets his name's slug. Penalties scored are
    FBref's (the feed has none). A player who moved club in
    the season has his clubs added up, shown under the one he played for last. Only players with a goal or an
    assist. Replaces the published top-50 leaderboards, which left out anyone below each list's cut.
    """
    u = pd.read_csv(UEFA_FILE, dtype={"uefa_id": str, "uefa_team_id": str})
    adv = season_totals("fbref")
    d = _match_uefa(u, adv)
    out = []
    for (season, pid), g in d.groupby(["season", "id"], sort=False):
        lastclub = g.sort_values(["when", "matches"]).iloc[-1]
        out.append({"season": season, "id": pid, "player": lastclub.player, "club": lastclub.club,
                    "position": lastclub.position, "matches": int(g.matches.sum()), "goals": int(g.goals.sum()),
                    "assists": int(g.assists.sum()), "minutes": int(g.minutes.sum())})
    out = pd.DataFrame(out)
    pens = adv.groupby(["season", "pid"]).penalties.sum()
    out["penalties"] = [int(pens.get((s_, i), 0)) for s_, i in zip(out.season, out.id)]
    return out.sort_values(["season", "goals", "assists", "player"], ascending=[True, False, False, True]).reset_index(drop=True)


def _match_uefa(u: pd.DataFrame, adv: pd.DataFrame) -> pd.DataFrame:
    """Ties each row of a UEFA feed file to the site's player id (FBref's, as season_scoring describes). Returns the
    rows with id, player (label), club (app name), team (FBref's club name, or None), when (his last FBref match date
    there) and position (UEFA's, in words), plus every count column of the file."""
    adv = adv.assign(tok=[_tokens(n) for n in adv.player], tok2=[_tokens(n) for n in adv.fbref_name.fillna(adv.player)])
    pm = pd.read_csv(DATA / "players_matches.csv", usecols=["season", "team", "player", "date"])
    pm["team"] = pm.team.map(lambda t: MATCH_TEAM.get(t, t))
    last = pm.groupby(["season", "team", "player"]).date.max()

    by_tok = {}
    for r in adv.itertuples():
        for t in {r.tok, r.tok2}:
            by_tok.setdefault((r.season, t), set()).add((r.pid, r.team, r.player))
    any_season = {}
    for r in adv.itertuples():
        any_season.setdefault(r.tok, set()).add(r.pid)

    # 0. By hand: the few UEFA spellings no rule below can tie to FBref's (UEFA player id -> site id).
    # 1. Same words in the name, same season (one candidate only).
    u["tok"] = [_tokens(n) for n in u.name]
    match = {}
    for r in u.itertuples():
        pid = UEFA_IDS.get(r.uefa_id)
        if pid is not None:
            h = adv[(adv.pid == pid) & (adv.season == r.season)]
            if len(h):
                match[r.Index] = (pid, h.iloc[0].team, h.iloc[0].player)
    for r in u.itertuples():
        c = by_tok.get((r.season, r.tok), set())
        if r.Index not in match and len({pid for pid, *_ in c}) == 1:
            match[r.Index] = sorted(c)[0]   # the id is the same; the club is UEFA's (below)
    # UEFA's club for each of its team ids: the FBref club most of its matched players are at.
    votes = pd.DataFrame([(u.at[i, "uefa_team_id"], m[1]) for i, m in match.items()], columns=["tid", "team"])
    team_of = votes.groupby("tid").team.agg(lambda x: x.value_counts().index[0]).to_dict()
    # 2. At the same club, same season: one name's words inside the other's ("Yann Bisseck", "Yann Aurel
    #    Bisseck"), else any shared word; each only if it picks out one player.
    tests = [lambda a, b: a <= b or b <= a, lambda a, b: bool(a & b)]
    for r in u.itertuples():
        if r.Index in match or r.uefa_team_id not in team_of:
            continue
        cands = adv[(adv.season == r.season) & (adv.team == team_of[r.uefa_team_id])]
        for test in tests:
            hit = cands[[test(r.tok, t) or test(r.tok, t2) for t, t2 in zip(cands.tok, cands.tok2)]]
            if hit.pid.nunique() == 1:
                h = hit.iloc[0]
                match[r.Index] = (h.pid, h.team, h.player)
                break
            if hit.pid.nunique() > 1:
                break
    counts = [c for c in u.columns if c not in ("season", "uefa_id", "name", "uefa_club", "uefa_team_id", "position", "tok")]
    rows = []
    for r in u.itertuples():
        if r.Index in match:
            pid, team, label = match[r.Index]
            team = team_of.get(r.uefa_team_id, team)   # UEFA's club for him (a mid-season mover: his latest)
            club, when = FBREF_CLUB.get(team, team), last.get((r.season, team, label), "")
        else:   # 3. the same name in another season, else his name's slug
            ids = any_season.get(r.tok, set())
            pid = next(iter(ids)) if len(ids) == 1 else slug(r.name)
            team = team_of.get(r.uefa_team_id)
            club, label, when = (FBREF_CLUB.get(team, team) if team else r.uefa_club), r.name, ""
        rows.append({"season": r.season, "uefa_id": r.uefa_id, "id": pid, "player": label, "club": club, "team": team,
                     "when": when, "position": UEFA_POSITION.get(r.position), "uefa_position": r.position,
                     **{c: int(getattr(r, c)) for c in counts}})
    return pd.DataFrame(rows)


UEFA_STATS_FILE = DATA / "players_uefa_stats.csv"
FBREF_CODE = {"FORWARD": "FW", "MIDFIELDER": "MF", "DEFENDER": "DF", "GOALKEEPER": "GK"}
# UEFA's feed column -> FBref's (players_advanced.csv). Season totals agree within about 3% for every one of these
# (tests/test_uefa_stats.py). Not taken: tackles won (UEFA counts about 40% fewer than FBref: another definition) and
# interceptions, penalties, starts, own goals and the keepers' shots and penalties faced (not in the feed).
UEFA_AS_FBREF = {"minutes": "minutes", "matches": "games", "goals": "goals", "assists": "assists",
                 "attempts": "shots", "attempts_on_target": "shots_on_target", "fouls_committed": "fouls",
                 "fouls_suffered": "fouled", "cross_attempted": "crosses", "offsides": "offsides",
                 "yellow_cards": "yellow", "red_cards": "red"}
KEEPER_ONLY = {"saves": "saves", "clean_sheet": "clean_sheets", "goals_conceded": "goals_against"}


def uefa_available(season: str) -> bool:
    return UEFA_STATS_FILE.exists() and (pd.read_csv(UEFA_STATS_FILE, usecols=["season"]).season == season).any()


def uefa_season_stats(season: str) -> pd.DataFrame:
    """A season's player stats from UEFA's feed (data/players_uefa_stats.csv, frozen as last published 14 Dec 2026) in FBref's columns
    (players_advanced.csv), keyed by the site's player id (pid), one row per player and club. Used for the season in
    progress: the feed runs to the latest match, FBref (no longer fetched) stops at Matchday 5 or 6. Columns the feed
    lacks are empty; keeper columns are filled for goalkeepers only, as on FBref. save_pct is FBref's formula,
    saves over shots on target faced (saves plus goals conceded), one decimal. Position: FBref's code for him where
    FBref has one (his latest), else UEFA's."""
    u = pd.read_csv(UEFA_STATS_FILE, dtype={"uefa_id": str, "uefa_team_id": str})
    u = u[u.season == season].reset_index(drop=True)
    fb = season_totals("fbref")
    d = _match_uefa(u, fb)
    assert not d.team.isna().any(), f"UEFA clubs with no FBref name: {sorted(set(d[d.team.isna()].club))}"
    fbpos = fb.sort_values("season").groupby("pid").position.last()
    out = pd.DataFrame({"pid": d.id, "season": season, "team": d.team, "player": d.player,
                        "position": [fbpos.get(i) if isinstance(fbpos.get(i), str) else FBREF_CODE.get(p)
                                     for i, p in zip(d.id, d.uefa_position)]})
    for a, b in UEFA_AS_FBREF.items():
        out[b] = d[a]
    gk = d.uefa_position == "GOALKEEPER"
    for a, b in KEEPER_ONLY.items():
        out[b] = d[a].where(gk)
    faced = out.saves + out.goals_against
    out["save_pct"] = (100 * out.saves / faced.where(faced > 0)).round(1)
    dup = out[out.duplicated(["pid", "team"], keep=False)]
    assert dup.empty, f"two UEFA players tied to one site id at one club: {dup[['pid', 'team', 'player']].values.tolist()}"
    return out.reset_index(drop=True)
