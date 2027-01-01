"""Role ratings for the top 5 leagues (Premier League, La Liga, Bundesliga, Serie A, Ligue 1), 2024/25 to 2026/27, from
Sportmonks match data (fetch_sportmonks_leagues.py, sportmonks_league_extract.py).

The Champions League method (ratings.py), with the same definitions (rating_spec.py: stats, jobs, job weights) and
the same per-match rows (player_source.match_rows: line-up roles with MERGED, possession-adjusted defending and
passing volume, team defence, how blanks are read, later-season stats):
  - a player's role is where he started most minutes, a second one with a quarter of them (roles_of);
  - every count is opponent-adjusted by a club-season factor, exp(elo_coef x (mean opponent Elo - league mean) / 100),
    from an Elo run over each league's own results (analyze.py's K 32 and home advantage 60, every club from 1500 in
    2024/25) and the Champions League goals model's Elo coefficient (data/predictor.json);
  - figures are pulled towards the role's average, trusted halfway at the scope's minutes; each stat is a percentile
    among the role's rated players in the same league; a job is the mean of its stats' percentiles; the rating is
    the jobs' weighted sum as a percentile among the role.
  - matches against the league's top 6 by Elo count 1.5 times, and 90% ranges come from resampling each player's
    matches (2,000 times, every per 90, percentile, job score and rating recomputed).

Two scopes per league: all three seasons (900+ minutes, halfway at 900, scores discounted by minutes: SAMPLE_HALF) and 2026/27 alone (450+, halfway at 450).
Every role is rated in every league and scope, however small (a 20-club league has about 20 regular goalkeepers a
season); groups under player_source.MIN_GROUP are marked "a small group" on the site. Only a role with fewer than
LEAGUE_FLOOR players would be left out (`unrated_roles`).

→ data/sportmonks/leagues/ratings.json (local, gitignored, everything with ranges) and the site's files,
web/public/leagues/<league>.json plus index.json (committed): derived numbers only (per-90s, ratings, job scores and
their ranges, roles and role shares), ids from names, and each player's total minutes and matches in the scope, which
Sportmonks' league terms allow as the sample size behind a rating (the user, 15 Dec 2026). Never a match-by-match value
or another raw count. CI has no league files, so it keeps the committed site files.
"""
from __future__ import annotations

import copy
import json
import math
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import player_source as ps  # noqa: E402
import rating_spec as rs  # noqa: E402
from fetch_sportmonks_leagues import LEAGUES  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
LDATA = ROOT / "data" / "sportmonks" / "leagues"
OUT = LDATA / "ratings.json"
PUBLIC = ROOT / "web" / "public" / "leagues"
NAMES = {"premier-league": "Premier League", "la-liga": "La Liga", "bundesliga": "Bundesliga", "serie-a": "Serie A",
         "ligue-1": "Ligue 1"}
CURRENT = "2026/27"
SCOPES = {"all": (None, 900, 900), "season": (CURRENT, 450, 450)}   # season filter, min minutes, halfway minutes
# Sample-size discount (the user, 16 Dec 2026, instead of a 2,500-minute minimum): in the all-seasons scope a player's role
# score keeps minutes / (minutes + SAMPLE_HALF) of its distance from the role's mean score before it becomes a
# percentile, as the Champions League ratings do (ratings.py SAMPLE_HALF 600, scaled to league playing time: a
# three-season regular keeps about 80%). Minutes in this league only. The season scope has none.
SAMPLE_HALF = {"all": 1500, "season": 0}
ELO_K, HOME_ADV, ELO_START = 32, 60, 1500.0
# As the Champions League ratings: every stat in a match against one of the league's top 6 by Elo (end of season; to
# date for the season in progress) counts 1.5 times in the rated figures (shown per 90s stay unweighted), and 90% ranges
# come from resampling each player's matches 2,000 times.
TOP_N, BIG_WEIGHT = 6, 1.5
LEAGUE_FLOOR = 5   # fewest players a role needs to be rated in a league and scope (see rate)
BOOT_N, BOOT_SEED, BOOT_CI = 2000, 20261210, (5, 95)
CREDIT = "Data provided by the Sportmonks Football API"

# ---------- what is rated: the Champions League definitions ----------
RATIO = {**rs.BASE_RATIO, **rs.SM_RATIO}
STATS = {k: (lab, d, k not in RATIO) for k, (lab, d, _) in {**rs.BASE_STATS, **rs.SM_STATS}.items()}
COMPONENTS, JOB_WEIGHTS = copy.deepcopy(rs.COMPONENTS), copy.deepcopy(rs.JOB_WEIGHTS)
for g_ in ps.MERGED:
    COMPONENTS.pop(g_, None)
    JOB_WEIGHTS.pop(g_, None)
GROUPS = list(ps.ROLES)
FEATURES = {g: list(dict.fromkeys(k for _, ks in c.values() for k in ks)) for g, c in COMPONENTS.items()}
WEIGHTS = {g: {c: w / sum(ws.values()) for c, w in ws.items()} for g, ws in JOB_WEIGHTS.items()}
POSS = set(ps.POSS_DEF + ps.POSS_VOL) & set(STATS)
SEASONAL = {k: k + "_min" for k in ps.SEASONAL if k in STATS}
RATE = {k for k in RATIO if k in STATS}
PARTS = list(dict.fromkeys(x for k in RATE for x in RATIO[k]))
PER90 = [k for k in STATS if k not in RATE]
ELO_COEF = float(json.loads((ROOT / "data" / "predictor.json").read_text(encoding="utf-8"))["coef"]["elo"])


def opponent_factor(league: str) -> tuple[dict[tuple[str, str], float], dict[str, set]]:
    """(season, club) -> the opponent factor: Elo over the league's matches in date order, each club's mean opponent
    pre-match Elo in the season, against the league's mean; and each season's top TOP_N by Elo after its last match."""
    m = pd.read_csv(LDATA / league / "matches.csv").sort_values(["date", "fixture_id"], kind="stable")
    elo: dict[str, float] = {}
    opp, end = [], {}
    for r in m.itertuples():
        eh, ea = elo.get(r.home, ELO_START), elo.get(r.away, ELO_START)
        opp += [(r.season, r.home, ea), (r.season, r.away, eh)]
        exp_h = 1 / (1 + 10 ** ((ea - eh - HOME_ADV) / 400))
        res = 1.0 if r.home_goals > r.away_goals else 0.5 if r.home_goals == r.away_goals else 0.0
        elo[r.home], elo[r.away] = eh + ELO_K * (res - exp_h), ea - ELO_K * (res - exp_h)
        end.setdefault(r.season, {}).update({r.home: elo[r.home], r.away: elo[r.away]})
    opp = pd.DataFrame(opp, columns=["season", "club", "opp_elo"])
    club_opp, mean_opp = opp.groupby(["season", "club"]).opp_elo.mean(), float(opp.opp_elo.mean())
    top = {s: {c for c, _ in sorted(e.items(), key=lambda x: (-x[1], x[0]))[:TOP_N]} for s, e in end.items()}
    return {k: math.exp(ELO_COEF * (v - mean_opp) / 100) for k, v in club_opp.items()}, top


def primary_roles(pm: pd.DataFrame, league: str) -> pd.DataFrame:
    """A match with no line-up drawing (La Liga 2024/25, Celta Vigo v Real Sociedad, 21 Dec 2024: Sportmonks has no
    formation positions; the user, 14 Dec 2026): each starter takes his primary role, the one he started most minutes
    in over his other matches in the league."""
    start = pm.started.astype(bool)
    no_drawing = start & pm.groupby(["game_id", "team"]).role.transform(lambda s: s.isna().all())
    if not no_drawing.any():
        return pm
    by_role = pm[pm.role.notna()].groupby(["pid", "role"]).minutes.sum()
    primary = by_role.sort_values(ascending=False, kind="stable").reset_index().drop_duplicates("pid").set_index("pid").role
    pm.loc[no_drawing, "role"] = pm.loc[no_drawing, "pid"].map(primary)
    left = pm[no_drawing & pm.role.isna()]
    games = pm[no_drawing].groupby(["date", "team"]).size()
    print(f"  {league}: primary roles for {int(no_drawing.sum())} starters with no line-up drawing "
          f"({', '.join(f'{t} {d}' for d, t in games.index)})"
          + (f"; no other start, left without a role: {', '.join(left.player)}" if len(left) else ""))
    return pm


def rows_of(league: str) -> pd.DataFrame:
    pm = ps.match_rows("sportmonks", LDATA / league / "player_matches.csv")
    pm = primary_roles(pm, league)
    pm["np_goals"] = pm.goals - pm.penalties
    team_ga = pm.groupby(["game_id", "team"]).goals_against.transform(lambda s: s.sum(min_count=1))
    pm["clean_sheets"] = np.where(pm.goals_against.notna(), (team_ga == 0).astype(float), np.nan)
    pm = pm[pm.minutes > 0].copy()
    f, top = opponent_factor(league)
    pm["factor"] = [f[(s, t)] for s, t in zip(pm.season, pm.team)]
    opp = np.where(pm.team == pm.home_team, pm.away_team, pm.home_team)
    pm["w"] = np.where([o in top[s] for s, o in zip(pm.season, opp)], BIG_WEIGHT, 1.0)
    for k in PER90:   # rated counts: possession-adjusted where they are, then opponent-adjusted, then weighted
        _, d, adj = STATS[k]
        v = pm[k + "_padj"] if k in POSS else pm[k]
        pm["r_" + k] = ((v * pm.factor if d > 0 else v / pm.factor) if adj else v) * pm.w
    for c in dict.fromkeys(["minutes", *PARTS, *SEASONAL.values()]):
        pm["w_" + c] = pm[c] * pm.w
    pm.attrs["top"] = {s: sorted(t) for s, t in top.items()}
    return pm


def roles_of(rows: pd.DataFrame) -> tuple[pd.Series, pd.Series, dict]:
    """main and second role (a quarter of his starting minutes) and the share of starting minutes in each role."""
    started = rows[rows.role.notna()].groupby(["pid", "role"]).minutes.sum().unstack(fill_value=0)
    main, alt, share = {}, {}, {}
    for pid, r in started.iterrows():
        top = sorted((-r.get(g, 0), i, g) for i, g in enumerate(GROUPS) if r.get(g, 0) > 0)
        if not top:
            continue
        main[pid] = top[0][2]
        alt[pid] = top[1][2] if len(top) > 1 and -top[1][0] >= 0.25 * r.sum() else ""
        tot = sum(-t[0] for t in top)
        share[pid] = {g: int(round(-100 * v / tot)) for v, _, g in top}
    return pd.Series(main, dtype=object), pd.Series(alt, dtype=object), share


def pct(values: np.ndarray, pop: np.ndarray, direction: int) -> np.ndarray:
    """Share of the population below each value, ties counting half (0-100); null stays null."""
    p = np.sort(pop[~np.isnan(pop)] * direction)
    v = np.asarray(values, float) * direction
    if not len(p):
        return np.full(len(v), np.nan)
    out = 100 * (np.searchsorted(p, v, "left") + np.searchsorted(p, v, "right")) / 2 / len(p)
    return np.where(np.isnan(v), np.nan, out)


def job_means(P: pd.DataFrame, g: str) -> pd.DataFrame:
    """Each job's figure: the mean of its stats' percentiles / 100 over the ones he has."""
    return pd.DataFrame({c: (P[ks] / 100).mean(axis=1, skipna=True) for c, (_, ks) in COMPONENTS[g].items()})


def flex_w(J, g: str) -> dict:
    """Each job's weight per player (or per resample): rating_spec.FLEX swaps a pair when the second is higher."""
    w = {c: WEIGHTS[g][c] for c in COMPONENTS[g]}
    if g in rs.FLEX:
        a, b = rs.FLEX[g]
        swap = np.asarray(J[b] > J[a])
        w[a], w[b] = np.where(swap, WEIGHTS[g][b], WEIGHTS[g][a]), np.where(swap, WEIGHTS[g][a], WEIGHTS[g][b])
    return w


def score(J: pd.DataFrame, g: str) -> pd.Series:
    """The jobs' weighted sum; null if a job has no figure."""
    w = flex_w(J, g)
    total = sum(w[c] * J[c] for c in COMPONENTS[g])
    alt = rs.alt_weights(g)
    if alt:   # rating_spec.ALT_WEIGHTS: the better of the two ways to play the role, as ratings.job_score
        total = np.maximum(total, sum(alt[c] * J[c] for c in COMPONENTS[g]))
    return total.where(J.notna().all(axis=1))


CNT = list(dict.fromkeys([*PER90, *PARTS, *SEASONAL.values()]))   # unweighted counts, as shown


def rng_range(x: np.ndarray):
    """The 90% range of a resampled figure; none if a tenth of the resamples have no figure."""
    x = x[~np.isnan(x)]
    if len(x) < BOOT_N * 0.9:
        return None
    lo, hi = np.percentile(x, BOOT_CI)
    return [round(float(lo), 3), round(float(hi), 3)]


def boot(rows: pd.DataFrame, present: pd.Series, roles: list[str], ctx: dict, k: float, rng) -> dict:
    """90% ranges from resampling his matches with replacement (as many as he played), BOOT_N times: every per 90
    (unweighted, as shown) and its percentile, and each role's job scores and rating recomputed in full for every
    resample (weighted, adjusted and pulled towards the role's average as the rating is)."""
    # Whether he has a figure: a rate (RATIO) has none of its own in `present`, which holds counts; its denominator's
    # says. (Before 16 Dec 2026 every rate was dropped from the ranges here, so a job's range missed its rates.)
    present = {x: bool(present.get(RATIO[x][1] if x in RATE else x, False)) for x in [*PER90, *RATE]}
    M = len(rows)
    W = rng.multinomial(M, np.full(M, 1 / M), size=BOOT_N).astype(float)
    col = lambda c: np.nan_to_num(rows[c].to_numpy(float))
    tot = W @ np.nan_to_num(rows[CNT].to_numpy(float))
    t = lambda c: tot[:, CNT.index(c)]
    mins, wm = W @ col("minutes"), W @ col("w_minutes")
    with np.errstate(divide="ignore", invalid="ignore"):
        shown, adj_b = {}, {}
        for x in PER90:
            if x in SEASONAL:
                den, wden = t(SEASONAL[x]), W @ col("w_" + SEASONAL[x])
                ok = den >= ps.SEASONAL_MIN_MINUTES
            else:
                den, wden, ok = mins, wm, np.ones(BOOT_N, bool)
            shown[x] = np.where(ok & (den > 0), t(x) / den * 90, np.nan)
            adj_b[x] = (np.where(ok & (wden > 0), (W @ col("r_" + x)) / wden * 90, np.nan), wden)
        for x in RATE:
            num, den = RATIO[x]
            shown[x] = np.where(t(den) > 0, 100 * t(num) / t(den), np.nan)
            wd = W @ col("w_" + den)
            adj_b[x] = (np.where(wd > 0, 100 * (W @ col("w_" + num)) / wd, np.nan), wm)
    shown = {x: v if present.get(x, False) else np.full(BOOT_N, np.nan) for x, v in shown.items()}
    per90 = {x: rng_range(v) for x, v in shown.items()}
    out = {"per90": per90, "groups": {}}
    for r in roles:
        c = ctx[r]
        pct_ci = {}
        for x in FEATURES[r]:
            rr = per90[x]
            if rr is None:
                pct_ci[x] = None
                continue
            a, b = pct(np.array(rr), c["raw"][x], STATS[x][1])
            pct_ci[x] = [round(float(min(a, b)), 1), round(float(max(a, b)), 1)]
        P = {}
        for x in FEATURES[r]:
            v, den = adj_b[x]
            v = (den * v + k * c["mu"][x]) / (den + k) if present.get(x, False) else np.full(BOOT_N, np.nan)
            P[x] = pct(v, c["adj"][x], STATS[x][1])
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            J = {j: np.nanmean(np.vstack([P[x] for x in ks]) / 100, axis=0) for j, (_, ks) in COMPONENTS[r].items()}
        wf = flex_w(J, r)
        score_b = sum(wf[j] * J[j] for j in COMPONENTS[r])
        alt = rs.alt_weights(r)
        if alt:   # as score(): the better of the two ways to play the role, per resample
            score_b = np.maximum(score_b, sum(alt[j] * J[j] for j in COMPONENTS[r]))
        if c["half"]:   # the sample-size discount, with each resample's minutes
            score_b = c["score_mu"] + (score_b - c["score_mu"]) * mins / (mins + c["half"])
        out["groups"][r] = {"rating": rng_range(pct(score_b, c["score"], 1)),
                            "jobs": {j: rng_range(pct(J[j], c["jobs"][j], 1)) for j in COMPONENTS[r]}, "pct": pct_ci}
    return out


def rate(rows: pd.DataFrame, min_minutes: int, k: float, rng, half: float = 0,
         usual: pd.Series | None = None) -> tuple[list[dict], dict, dict]:
    g = rows.groupby("pid")
    mins = g.minutes.sum()
    n_matches = g.game_id.nunique()
    wcols = ["w_" + c for c in dict.fromkeys(["minutes", *PARTS, *SEASONAL.values()])]
    sums = g[list(dict.fromkeys([*CNT, *["r_" + x for x in PER90], *wcols]))].sum(min_count=1)
    present = g[CNT].agg(lambda d: d.notna().any())
    raw, rated, wmin = (pd.DataFrame(index=sums.index) for _ in range(3))
    for x in PER90:
        den, wden = (sums[SEASONAL[x]], sums["w_" + SEASONAL[x]]) if x in SEASONAL else (mins, sums.w_minutes)
        ok = present[x] & ((den >= ps.SEASONAL_MIN_MINUTES) if x in SEASONAL else True)
        raw[x] = (sums[x] / (den / 90)).where(ok)
        rated[x] = (sums["r_" + x] / (wden / 90)).where(ok)
        wmin[x] = wden
    for x in RATE:
        num, den = RATIO[x]
        raw[x] = (100 * sums[num] / sums[den]).where(sums[den] > 0)
        rated[x] = (100 * sums["w_" + num] / sums["w_" + den]).where(sums["w_" + den] > 0)
        wmin[x] = sums.w_minutes
    raw, rated = raw.round(9), rated.round(9)
    main, alt, share = roles_of(rows)
    main, alt = main.reindex(mins.index).fillna(""), alt.reindex(mins.index).fillna("")
    if usual is not None:   # his usual role (all seasons) as second role if he started there at all (as ratings.py)
        started = rows[rows.role.notna()].groupby(["pid", "role"]).minutes.sum()
        for p_ in mins.index:
            u = usual.get(p_, "")
            if not alt[p_] and main[p_] and u in GROUPS and u != main[p_] and started.get((p_, u), 0) > 0:
                alt[p_] = u
    ids = mins.index[(mins >= min_minutes) & main.isin(GROUPS)]
    pop = {r: ids[main[ids] == r] for r in GROUPS}
    # Every role is rated in every league and scope (16 Dec 2026, the user: one season's keepers are about 21, La Liga's
    # 2026/27 attacking midfielders 9); a group under ps.MIN_GROUP is marked "a small group" on the site. Only a role
    # with fewer than LEAGUE_FLOOR players (none at present) is left out, as percentiles among so few mean nothing.
    small = {r: len(p) for r, p in pop.items() if len(p) < LEAGUE_FLOOR}
    rated_g = [r for r in GROUPS if r not in small]
    ctx = {}     # role -> its population's figures, for the ranges
    out_g = {}   # role -> per-player figures for everyone rated in it (main or second role)
    for r in rated_g:
        F = FEATURES[r]
        mu = rated.loc[pop[r], F].mean()
        adj = pd.DataFrame({x: (wmin[x] * rated[x] + k * mu[x]) / (wmin[x] + k) for x in F}).round(9)
        P_pop = pd.DataFrame({x: pct(adj.loc[pop[r], x].to_numpy(), adj.loc[pop[r], x].to_numpy(), STATS[x][1]) for x in F},
                             index=pop[r])
        J_pop, S_pop = job_means(P_pop, r), None
        S_pop = score(J_pop, r)
        members = ids[(main[ids] == r) | (alt[ids] == r)]
        P = pd.DataFrame({x: pct(adj.loc[members, x].to_numpy(), adj.loc[pop[r], x].to_numpy(), STATS[x][1]) for x in F},
                         index=members)
        J, S = job_means(P, r), None
        S = score(J, r)
        score_mu = float(S_pop.mean())
        if half:   # sample-size discount: pulled towards the role's mean score by his minutes in this league
            S_pop = score_mu + (S_pop - score_mu) * mins[S_pop.index] / (mins[S_pop.index] + half)
            S = score_mu + (S - score_mu) * mins[S.index] / (mins[S.index] + half)
        shown = pd.DataFrame({x: pct(raw.loc[members, x].to_numpy(), raw.loc[pop[r], x].to_numpy(), STATS[x][1])
                              for x in STATS}, index=members)
        rating = pd.Series(pct(S.to_numpy(), S_pop.to_numpy(), 1), index=members)
        jobs = pd.DataFrame({c: pct(J[c].to_numpy(), J_pop[c].to_numpy(), 1) for c in COMPONENTS[r]}, index=members)
        out_g[r] = (rating, jobs, shown)
        ctx[r] = {"mu": mu, "raw": {x: raw.loc[pop[r], x].to_numpy() for x in STATS},
                  "adj": {x: adj.loc[pop[r], x].to_numpy() for x in F}, "score": S_pop.to_numpy(),
                  "score_mu": score_mu, "half": half,
                  "jobs": {c: J_pop[c].to_numpy() for c in COMPONENTS[r]}}
    last = rows.sort_values(["date", "minutes"], kind="stable").groupby("pid")
    club, name = last.team.last(), last.player.last()
    clubs = rows.sort_values("date", kind="stable").groupby("pid").team.agg(lambda s: list(dict.fromkeys(s)))
    r1 = lambda v: None if v is None or (isinstance(v, float) and math.isnan(v)) else round(float(v), 1)
    by_player = dict(tuple(rows.groupby("pid")))
    players = []
    for pid in sorted(ids[main[ids].isin(rated_g)], key=lambda i: (name[i], i)):
        roles = [main[pid]] + ([alt[pid]] if alt[pid] in rated_g and alt[pid] != main[pid] else [])
        ci = boot(by_player[pid], present.loc[pid], roles, ctx, k, rng)
        groups = {r: {"rating": r1(out_g[r][0][pid]), "rating_ci": ci["groups"][r]["rating"],
                      "jobs": {c: r1(v) for c, v in out_g[r][1].loc[pid].items()}, "jobs_ci": ci["groups"][r]["jobs"],
                      "pct": {x: r1(v) for x, v in out_g[r][2].loc[pid].items()}, "pct_ci": ci["groups"][r]["pct"]}
                  for r in roles}
        best = max(roles, key=lambda r: (groups[r]["rating"] if groups[r]["rating"] is not None else -1, r == roles[0]))
        players.append({"id": ps.slug(name[pid]), "player": name[pid], "club": club[pid], "clubs": clubs[pid],
                        "minutes": int(mins[pid]), "matches": int(n_matches[pid]),
                        "main": main[pid], "alt": roles[1] if len(roles) > 1 else None, "headline": best,
                        "role_share": share.get(pid),
                        "per90": {x: None if pd.isna(v) else round(float(v), 3) for x, v in raw.loc[pid].items()},
                        "per90_ci": ci["per90"],
                        "groups": groups})
    dup = pd.Series([p["id"] for p in players])
    assert not dup.duplicated().any(), f"players sharing an id: {sorted(dup[dup.duplicated()])}"
    return players, {r: int(len(p)) for r, p in pop.items()}, small


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    result = {"source": "Sportmonks", "credit": CREDIT, "method": {
                  "roles": {g: ps.ROLE_LABEL[g] for g in GROUPS}, "jobs": {g: {c: {"label": lab, "stats": ks, "weight": round(WEIGHTS[g][c], 4)}
                                                                             for c, (lab, ks) in COMPONENTS[g].items()} for g in GROUPS},
                  "stats": {k: {"label": v[0], "lower_is_better": v[1] < 0, "opponent_adjusted": v[2], "possession_adjusted": k in POSS}
                            for k, v in STATS.items()},
                  "elo": {"k": ELO_K, "home_advantage": HOME_ADV, "coef": ELO_COEF},
                  "big_weight": BIG_WEIGHT, "top_n": TOP_N, "flex": {g: list(p) for g, p in rs.FLEX.items()},
                  "alt": {g: rs.alt_weights(g) for g in rs.ALT_WEIGHTS if g in COMPONENTS}, "alt_label": dict(rs.ALT_LABEL),
                  "bootstrap": {"resamples": BOOT_N, "seed": BOOT_SEED, "interval": 90, "unit": "match",
                                "percentiles": list(BOOT_CI)},
                  "scopes": {s: {"season": f, "min_minutes": mn, "halfway_minutes": k, "sample_halfway": SAMPLE_HALF[s]}
                             for s, (f, mn, k) in SCOPES.items()}},
              "leagues": {}}
    for league in LEAGUES:
        rows = rows_of(league)
        lg = {"name": NAMES[league], "through": str(rows.date.max()), "top": rows.attrs["top"]}
        for scope, (season, mn, k) in SCOPES.items():
            sub = rows if season is None else rows[rows.season == season]
            usual = roles_of(rows)[0] if season is not None else None
            players, sizes, small = rate(sub, mn, k, np.random.default_rng(BOOT_SEED), SAMPLE_HALF[scope], usual)
            lg[scope] = {"pop_size": {g: n for g, n in sizes.items() if g not in small}, "unrated_roles": sorted(small),
                         "players": players}
            print(f"{NAMES[league]} {scope}: {len(players)} rated, " + ", ".join(f"{g} {n}" for g, n in sizes.items())
                  + (f"; not rated (under {LEAGUE_FLOOR}): {', '.join(small)}" if small else ""))
        result["leagues"][league] = lg
    OUT.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {OUT.relative_to(ROOT)} (local, gitignored)")
    publish(result)


SITE_PLAYER = ["id", "player", "club", "clubs", "minutes", "matches", "main", "alt", "headline", "role_share", "per90"]
SITE_GROUP = ["rating", "rating_ci", "jobs", "jobs_ci"]


def publish(result: dict) -> None:
    """The site's files: one per league (loaded only when that league is opened) and index.json (the leagues, the
    method, the credit). Per player only what the Leagues page shows."""
    PUBLIC.mkdir(parents=True, exist_ok=True)
    index = {"source": result["source"], "credit": result["credit"], "method": result["method"], "leagues": {}}
    for league, lg in result["leagues"].items():
        out = {"league": league, "name": lg["name"], "through": lg["through"], "top": lg["top"]}
        for scope in SCOPES:
            sc = lg[scope]
            out[scope] = {"pop_size": sc["pop_size"], "unrated_roles": sc["unrated_roles"],
                          "players": [{**{k: p[k] for k in SITE_PLAYER},
                                       "groups": {g: {k: v[k] for k in SITE_GROUP} for g, v in p["groups"].items()}}
                                      for p in sc["players"]]}
        (PUBLIC / f"{league}.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        index["leagues"][league] = {"name": lg["name"], "through": lg["through"],
                                    "players": {s: len(lg[s]["players"]) for s in SCOPES}}
    (PUBLIC / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {PUBLIC.relative_to(ROOT)}/ (site files, committed): " + ", ".join(f"{l}.json" for l in result["leagues"]))


if __name__ == "__main__":
    main()
