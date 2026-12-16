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

Players with no league match, and stats with no league figure, keep the CL role average as their target. The five
leagues count as equally strong (a player at his league's average gets the CL average). The held-out test it was kept
on (CL matches split at random in halves, 30 splits; rating from one half against the current method's rating from the
other): Spearman 0.357 -> 0.439, better in every split and every role, unchanged for players with no league data.

Used by ratings.py and build_db.py (the SQL mirror reads the same table). Derived numbers only; nothing written.
"""
from __future__ import annotations

import functools
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import league_ratings as LR  # noqa: E402
import player_source as ps  # noqa: E402

K_LEAGUE = 900          # league figures trusted halfway at this many weighted league minutes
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


def relative(season: str | None = None) -> pd.DataFrame:
    """pid, role, stat -> his league figure relative to his league's role average (COLUMNS), from the given season's
    league matches (all seasons if None). Empty where the league files are missing (CI)."""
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
