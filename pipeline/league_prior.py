"""League prior for the Champions League ratings (15 Dec 2026, the user; Sportmonks' terms cover league data).

A Champions League player plays 6 to 13 CL matches a season, and the ratings pull his figures towards a target, trusted
halfway at the scope's weighted minutes (ratings.py shrink). The target used to be his role's CL average. A player with
top-5 league matches (league_ratings.py: Premier League, La Liga, Bundesliga, Serie A, Ligue 1) is pulled towards his
own league figure instead, on the CL scale:

  - his rated league figure (league_ratings.rows_of: possession-, opponent- and top-6-adjusted, as the CL rows), pulled
    towards his league's average for that role (players whose main league role it is, 900+ league minutes), trusted
    halfway at K_LEAGUE weighted league minutes;
  - put relative to that league average: a count as a ratio (his figure / the league's role average), a rate (pass %,
    save %, duel %, aerial %) as a difference; over several leagues, their mean weighted by his weighted minutes in each;
  - ratings.py turns it into the target with each scope's CL role average: CL average x ratio, or CL average + difference.

Players with no league match, and stats with no league figure, keep the CL role average as their target. The held-out
test it was kept on (CL matches split at random in halves, 30 splits; rating from one half against the current method's
rating from the other): Spearman 0.357 -> 0.439, better in every split and every role, unchanged for players with no
league data.

League strength (17 Dec 2026, the user: "go off of how strong the leagues are viewed"). The five leagues used to count as
equally strong; now each league's counts are scaled by its strength, as ratings.py scales counts for opponent strength:
  - OPTA_LEAGUE: each league's Opta Power Rankings rating, the mean of its clubs' ratings (Opta's own definition of a
    league rating), from the "Top 5 Leagues" table at dataviz.theanalyst.com/opta-power-rankings, last updated
    17 Dec 2026 (pasted by the user; all 96 clubs, matched to this season's Sportmonks club lists).
  - ELO_PER_OPTA: Elo points per Opta point, the slope of our Elo (app_data current_elo) on Opta's rating over the 21
    clubs in both (this season's CL clubs from the five leagues), r = 0.883.
  - factor = exp(elo_coef x ELO_PER_OPTA x (league rating - five-league mean) / 100), elo_coef the goals model's Elo
    coefficient: Premier League x1.115, La Liga x0.988, Bundesliga x0.982, Serie A x0.971, Ligue 1 x0.952. A count's
    ratio is multiplied by it (a lower-is-better count divided); rates (pass %, duel %) are left as they are.
  Held-out test (the same split-half test rebuilt, 30 splits, 450+ minutes a half, halfway at 450): mean Spearman
  0.495 with equal leagues -> 0.499 with league strength, better in 22 of 30 splits. Refresh OPTA_LEAGUE from a new
  Opta table now and then.

Used by ratings.py and build_db.py (the SQL mirror reads the same table). Derived numbers only; nothing written.
"""
from __future__ import annotations

import functools
import math
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import league_ratings as LR  # noqa: E402
import player_source as ps  # noqa: E402

K_LEAGUE = 900          # league figures trusted halfway at this many weighted league minutes
# League strength (see the docstring): Opta Power Rankings league ratings, 17 Dec 2026, and Elo points per Opta point.
OPTA_LEAGUE = {"premier-league": 92.19, "la-liga": 88.15, "bundesliga": 87.98, "serie-a": 87.59, "ligue-1": 86.92}
OPTA_SOURCE = {"name": "Opta Power Rankings (league rating: the mean of its clubs' ratings)",
               "url": "https://dataviz.theanalyst.com/opta-power-rankings/", "updated": "2026-12-17"}
ELO_PER_OPTA = 31.98
STRENGTH_TEST = {"method": "CL matches split at random in halves, 30 splits; Spearman between the rating from one half "
                           "and the role-average rating from the other",
                 "before": 0.495, "after": 0.499, "splits_better": 22, "splits": 30}


@functools.lru_cache(maxsize=None)
def league_strength() -> dict[str, float]:
    """league -> the factor its counts are scaled by: exp(elo_coef x Elo gap / 100), as the opponent adjustment."""
    mean = sum(OPTA_LEAGUE.values()) / len(OPTA_LEAGUE)
    return {lg: math.exp(LR.ELO_COEF * ELO_PER_OPTA * (v - mean) / 100) for lg, v in OPTA_LEAGUE.items()}
LEAGUE_REGULAR = 900    # league minutes to count in a league's role average
COLUMNS = ["pid", "grp", "stat", "kind", "rel"]   # kind: "mul" (count, ratio) or "add" (rate, difference)


def available() -> bool:
    return all((LR.LDATA / lg / "player_matches.csv").exists() for lg in LR.LEAGUES)


@functools.lru_cache(maxsize=None)
def _rows(league: str) -> pd.DataFrame:
    return LR.rows_of(league)


def _figures(rows: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Each player's rated league figure and the weighted minutes behind it (league_ratings.rate's rated figures)."""
    g = rows.groupby("pid")
    wcols = ["w_" + c for c in dict.fromkeys(["minutes", *LR.PARTS, *LR.SEASONAL.values()])]
    s = g[list(dict.fromkeys([*LR.CNT, *["r_" + x for x in LR.PER90], *wcols]))].sum(min_count=1)
    present = g[LR.CNT].agg(lambda d: d.notna().any())
    R, M = pd.DataFrame(index=s.index), pd.DataFrame(index=s.index)
    for x in LR.PER90:
        if x in LR.SEASONAL:
            den, wden = s[LR.SEASONAL[x]], s["w_" + LR.SEASONAL[x]]
            ok = present[x] & (den >= ps.SEASONAL_MIN_MINUTES)
        else:
            wden, ok = s.w_minutes, present[x]
        R[x], M[x] = (s["r_" + x] / (wden / 90)).where(ok), wden
    for x in LR.RATE:
        num, den = LR.RATIO[x]
        R[x], M[x] = (100 * s["w_" + num] / s["w_" + den]).where(s["w_" + den] > 0), s.w_minutes
    return R.round(9), M


def relative(season: str | None = None, strength: dict[str, float] | None | bool = True) -> pd.DataFrame:
    """pid, role, stat -> his league figure relative to his league's role average (COLUMNS), from the given season's
    league matches (all seasons if None). Empty where the league files are missing (CI).

    strength: league -> factor (league_strength()). A count's ratio is scaled by it (a lower-is-better count by its
    inverse), as ratings.py scales counts for opponent strength; rates are left as they are. True (the default):
    league_strength(); None: equal leagues."""
    if strength is True:
        strength = league_strength()
    if not available():
        return pd.DataFrame(columns=COLUMNS)
    parts = []
    for lg in LR.LEAGUES:
        rows = _rows(lg)
        if season is not None:
            rows = rows[rows.season == season]
        if rows.empty:
            continue
        main, _, _ = LR.roles_of(rows)
        R, M = _figures(rows)
        lmin = rows.groupby("pid").minutes.sum()
        for g in LR.GROUPS:
            regular = main.index[(main == g) & (lmin.reindex(main.index) >= LEAGUE_REGULAR).to_numpy()]
            mu_l = R.loc[R.index.intersection(regular)].mean()
            for k in LR.FEATURES[g]:
                if pd.isna(mu_l.get(k)):
                    continue
                kind = "add" if k in LR.RATE else "mul"
                if kind == "mul" and mu_l[k] <= 0:
                    continue
                x, m = R[k], M[k].fillna(0)
                shr = (m * x + K_LEAGUE * mu_l[k]) / (m + K_LEAGUE)
                rel = shr - mu_l[k] if kind == "add" else shr / mu_l[k]
                if strength and kind == "mul" and LR.STATS[k][2]:
                    rel = rel * strength[lg] ** LR.STATS[k][1]
                d = pd.DataFrame({"pid": R.index, "grp": g, "stat": k, "kind": kind, "rel": rel.to_numpy(), "w": m.to_numpy()})
                parts.append(d[d.rel.notna() & (d.w > 0)])
    if not parts:
        return pd.DataFrame(columns=COLUMNS)
    P = pd.concat(parts, ignore_index=True)
    P["rw"] = P.rel * P.w
    out = P.groupby(["pid", "grp", "stat", "kind"], as_index=False).agg(rw=("rw", "sum"), w=("w", "sum"))
    out["rel"] = (out.rw / out.w).round(9)
    return out[COLUMNS].sort_values(["pid", "grp", "stat"], kind="stable").reset_index(drop=True)


def targets(rel: pd.DataFrame, mu: dict[str, dict[str, float]], index: pd.Index) -> dict[str, dict[str, pd.Series]]:
    """role -> stat -> each player's target (index: the scope's players): the CL role average mu, moved by his league
    figure where he has one."""
    out = {}
    for g, mus in mu.items():
        out[g] = {}
        sub = rel[rel.grp == g]
        for k, m in mus.items():
            t = pd.Series(m, index=index, dtype=float)
            r = sub[sub.stat == k]
            if len(r):
                r = r.set_index("pid").rel.reindex(index)
                moved = m + r if k in LR.RATE else m * r
                t = moved.fillna(m).round(9)
            out[g][k] = t
    return out
