"""League-phase ranking by UEFA's tiebreak order (Regulations 2026/27, Article 18.01).

Clubs level on points are separated, in this order, by:
  1. goal difference          2. goals scored        3. away goals scored
  4. wins                     5. away wins
  6. points of league phase opponents (together)
  7. goal difference of league phase opponents (together)
  8. goals scored by league phase opponents (together)
  9. disciplinary points      10. club coefficient
We have no data for 9 and 10. If two clubs are still level after criterion 8, `rank_table`
orders them by name and lists them in `unresolved` (with strict=True it raises instead: the
bracket uses that once the league phase is over, so pairings never rest on a guess).
Simulations settle that last step at random (`rank_sims`).

The same order is used for real tables (analyze.py, simulate.py's current 2026/27 table),
in the simulations (simulate.py) and in SQL (sql/20_teams.sql). The criteria are applied
to all clubs level on points together (no head-to-head step), so a plain sort is exact.
"""
import numpy as np
import pandas as pd

CRITERIA = ["pts", "gd", "gf", "away_gf", "wins", "away_wins", "opp_pts", "opp_gd", "opp_gf"]


def table(matches: pd.DataFrame) -> pd.DataFrame:
    """One row per club with every ranking criterion, from league-phase matches
    (columns home, away, home_goals, away_goals)."""
    rows = []
    for side, other in (("home", "away"), ("away", "home")):
        gf, ga = matches[f"{side}_goals"], matches[f"{other}_goals"]
        rows.append(pd.DataFrame({
            "team": matches[side].values, "opp": matches[other].values,
            "gf": gf.values, "ga": ga.values,
            "away_gf": (gf if side == "away" else gf * 0).values,
            "wins": (gf > ga).astype(int).values,
            "away_wins": ((gf > ga) & (side == "away")).astype(int).values,
            "pts": np.where(gf > ga, 3, np.where(gf == ga, 1, 0)),
        }))
    long = pd.concat(rows, ignore_index=True)
    t = long.groupby("team").agg(played=("gf", "size"), pts=("pts", "sum"), gf=("gf", "sum"), ga=("ga", "sum"),
                                 away_gf=("away_gf", "sum"), wins=("wins", "sum"),
                                 away_wins=("away_wins", "sum"))
    t["gd"] = t.gf - t.ga
    # Opponents' totals: every meeting counts once per opponent (each pair meets once in the league phase).
    o = long[["team", "opp"]].join(t[["pts", "gd", "gf"]], on="opp")
    t[["opp_pts", "opp_gd", "opp_gf"]] = o.groupby("team")[["pts", "gd", "gf"]].sum()
    return t.reset_index()


def rank_table(matches: pd.DataFrame, strict: bool = False) -> pd.DataFrame:
    """`table` sorted by Article 18.01, with `rank` 1..n and `unresolved` (True where criteria 1-8
    leave the club level with another; ordered by name). strict=True raises on any such tie."""
    t = table(matches).sort_values(CRITERIA + ["team"], ascending=[False] * len(CRITERIA) + [True])
    t["unresolved"] = t.duplicated(CRITERIA, keep=False)
    if t.unresolved.any():
        msg = ("Level on every tiebreak we can compute (Article 18.01 criteria 1-8; 9 and 10 need "
               f"disciplinary points and club coefficients): {sorted(t[t.unresolved].team)}")
        if strict:
            raise ValueError(msg)
        print("WARNING:", msg, "- ordered by name")
    t["rank"] = range(1, len(t) + 1)
    return t.reset_index(drop=True)


def ranks(matches: pd.DataFrame, strict: bool = False) -> dict:
    t = rank_table(matches, strict)
    return {team: int(r) for team, r in zip(t.team, t["rank"])}


def rank_sims(h, a, gh, ga, n_teams, tiebreak, base=None):
    """Rank every simulation by Article 18.01.

    h, a: home and away club index per fixture; gh, ga: simulated goals (sims x fixtures);
    tiebreak: uniform random numbers (sims x clubs) for what criteria 1-8 leave level;
    base: optional dict of already-played arrays (club totals, and `opp` the meetings matrix
    of the played matches) to add to. Returns (ranks 1..n, points), both sims x clubs.
    """
    n = gh.shape[0]
    z = lambda: np.zeros((n, n_teams))
    pts, gf, ga_, agf, w, aw = z(), z(), z(), z(), z(), z()
    meet = np.zeros((n_teams, n_teams))
    if base is not None:
        for arr, k in ((pts, "pts"), (gf, "gf"), (ga_, "ga"), (agf, "away_gf"), (w, "wins"), (aw, "away_wins")):
            arr += base[k]
        meet += base["opp"]
    hw, dr, awn = gh > ga, gh == ga, ga > gh
    for k in range(gh.shape[1]):
        i, j = h[k], a[k]
        pts[:, i] += 3 * hw[:, k] + dr[:, k]; pts[:, j] += 3 * awn[:, k] + dr[:, k]
        gf[:, i] += gh[:, k]; gf[:, j] += ga[:, k]
        ga_[:, i] += ga[:, k]; ga_[:, j] += gh[:, k]
        agf[:, j] += ga[:, k]
        w[:, i] += hw[:, k]; w[:, j] += awn[:, k]; aw[:, j] += awn[:, k]
        meet[i, j] += 1; meet[j, i] += 1
    gd = gf - ga_
    opp_pts, opp_gd, opp_gf = pts @ meet, gd @ meet, gf @ meet   # meet is symmetric
    # np.lexsort sorts by the last key first; negate for "higher is better".
    keys = [tiebreak, -opp_gf, -opp_gd, -opp_pts, -aw, -w, -agf, -gf, -gd, -pts]
    order = np.lexsort(keys, axis=-1)
    rank = np.empty_like(order)
    rank[np.arange(n)[:, None], order] = np.arange(1, n_teams + 1)
    return rank, pts


def base_arrays(matches: pd.DataFrame, clubs: list) -> dict:
    """Played league-phase totals in `clubs` order, for `rank_sims(base=...)`."""
    t = table(matches).set_index("team").reindex(clubs).fillna(0)
    ix = {c: i for i, c in enumerate(clubs)}
    meet = np.zeros((len(clubs), len(clubs)))
    for x, y in zip(matches.home, matches.away):
        meet[ix[x], ix[y]] += 1; meet[ix[y], ix[x]] += 1
    out = {k: t[k].to_numpy(float) for k in ("pts", "gf", "ga", "away_gf", "wins", "away_wins")}
    out["opp"] = meet
    return out
