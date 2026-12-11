"""Per-90 player comparisons and a position-specific statistical rating.

Reads data/players_advanced.csv (FBref season totals), data/matches.csv, the Elo
history and goals model already in data/app_data.json, and data/uefa_team_of_season.csv
(UEFA's official Champions League Team of the Season, names only, with sources).
Adds "player_ratings" to data/app_data.json. Run after predictor.py.

What it does, in order:
  1. Per-90 rates for every player-season, grouped by the player's main FBref position
     (the first code of e.g. "MFFW"; the second code is offered as an alternative group).
  2. Opponent strength: FBref only has season totals, so a player is credited with his
     club's average pre-match opponent Elo in that season (every match, knockouts too).
     Goals, assists and shots are scaled by exp(elo_coef * gap / 100) and a
     keeper's goals against by the inverse, where elo_coef is the goals model's Elo
     coefficient and gap is how much stronger than average the opponents were. Tackles,
     interceptions, crosses, fouls and save % are left as they are.
  3. Weights: for each position a logistic regression learns which stats separate UEFA's
     Team of the Season picks (2024/25 and 2025/26) from everyone else in that position
     with 600+ minutes that season. It is tested by training on one season and scoring the
     other (both ways). The trained weights are used only if they rank the held-out picks
     higher than equal weights do; otherwise every stat counts the same.
  4. Ratings over all new-format seasons for players with 900+ minutes: the weighted sum of
     the stat percentiles, shown as a percentile within the position (0-100).

Missing figures stay missing (null), and a rating needs every stat of its position.

On Sportmonks (the ratings source since its written consent of 11 Dec 2026) steps 1 and 3 work differently: players
are grouped by line-up role (player_source.ROLES, from where each started), each role is rated on its jobs (COMPONENTS,
main jobs double, see MAIN_JOBS; a job is the mean of the percentiles it has a figure for), defensive and
passing-volume counts are possession-adjusted (the _padj columns), and nothing is fitted to the Team of the Season,
which is kept as a check (validation). Sportmonks' terms allow derived numbers only, so the output carries per-90s,
percentiles, ratings, ranges and roles, while each player's id, minutes and match counts come from FBref
(published_view): no raw Sportmonks count is written.
"""
import json
import math
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import minimize
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score

import player_source

DATA = Path(__file__).resolve().parents[1] / "data"
MIN_RATED = 900      # new-format minutes to be compared and rated
MIN_TRAIN = 600      # minutes in one season to be in the training sample (every pick has 740+)
TRAIN_SEASONS = ["2024/25", "2025/26"]
GROUPS = ["GK", "DF", "MF", "FW"]

# FBref club spellings -> the names used in matches.csv (same list as the web app's FBREF_TEAM).
FBREF_CLUB = player_source.FBREF_CLUB

# --preview: build from Sportmonks while it is unpublished, into web/preview/ (gitignored) for local
# development only; app_data.json is left as it is. Without it, the published source (player_source.py).
PREVIEW = "--preview" in sys.argv
SRC = player_source.ratings_source(PREVIEW)
PREVIEW_FILE = DATA.parent / "web" / "preview" / "sportmonks_PREVIEW.json"
if PREVIEW and player_source.SPORTMONKS_PUBLISHED:
    PREVIEW_FILE.unlink(missing_ok=True)   # an old preview would cover the published figures on the dev server
if PREVIEW and (player_source.SPORTMONKS_PUBLISHED or not player_source.available("sportmonks")):
    print("ratings --preview: " + ("Sportmonks is already the published source" if player_source.SPORTMONKS_PUBLISHED
                                   else "no local Sportmonks data (run sportmonks_extract.py)") + "; nothing to do")
    sys.exit(0)

# Published Sportmonks ratings need its per-match file, which stays on the machine that fetched it. Without it
# (CI), keep the ratings last built from it (data/player_ratings.json, derived numbers only; update_local.ps1
# rebuilds them after each matchday).
SNAPSHOT = DATA / "player_ratings.json"
if not PREVIEW and SRC == "sportmonks" and player_source.match_rows(SRC) is None:
    if not SNAPSHOT.exists():
        sys.exit("ratings: no Sportmonks per-match file and no data/player_ratings.json; run update_local.ps1")
    app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
    app["player_ratings"] = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    (DATA / "app_data.json").write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
    print(f"ratings: kept the Sportmonks ratings built locally ({len(app['player_ratings']['players'])} players, "
          f"statistics through {max(app['player_ratings']['big_games']['through'].values())})")
    sys.exit(0)

# key, label, direction (+1 higher is better, -1 lower is better), opponent-adjusted
STATS = {
    "np_goals": ("Non-penalty goals", 1, True), "assists": ("Assists", 1, True),
    "shots": ("Shots", 1, True), "shots_on_target": ("Shots on target", 1, True),
    "fouled": ("Fouls drawn", 1, False), "crosses": ("Crosses", 1, False),
    "tackles_won": ("Tackles won", 1, False), "interceptions": ("Interceptions", 1, False),
    "fouls": ("Fouls committed", -1, False),
    "save_pct": ("Save %", 1, False), "goals_against": ("Goals against", -1, True),
    "clean_sheets": ("Clean sheets", 1, False),
}
FEATURES = {
    "FW": ["np_goals", "assists", "shots_on_target", "shots", "fouled"],
    "MF": ["np_goals", "assists", "shots", "tackles_won", "interceptions", "fouled", "crosses"],
    "DF": ["tackles_won", "interceptions", "crosses", "assists", "np_goals", "fouls"],
    "GK": ["save_pct", "goals_against", "clean_sheets"],
}
# Rates, not divided by minutes: numerator and denominator counts.
RATIO = {"save_pct": ("saves", "shots_on_target_against"), "pass_pct": ("accurate_passes", "passes")}
# No overall rating where our sources miss the core of the role: a midfielder's passing, progressive
# play and key passes are not in FBref's published CL stats for all three seasons. Instead, separate
# scores built only from what we have, each named with the stats it uses (equal weights, the same
# opponent-adjusted percentiles as the rating, shown as a percentile among the position).
NO_OVERALL = {"MF": "no passing data in our sources"}
CANDIDATES, SELECT = [], []
SUBSCORES = {"MF": {"attack": ("Shooting", ["np_goals", "shots"]),
                    "defence": ("Defensive work", ["tackles_won", "interceptions"])}}
if SRC == "sportmonks":
    # Sportmonks records every player's passing, chance creation, dribbles, duels and clearances in every match,
    # so each position is rated on the core of its role and midfielders get an overall rating again.
    STATS.update({
        "key_passes": ("Key passes", 1, True), "passes": ("Passes", 1, False), "pass_pct": ("Pass accuracy %", 1, False),
        "final_third_passes": ("Passes in the final third", 1, False), "dribbles": ("Successful dribbles", 1, False),
        "duels_won": ("Duels won", 1, False), "aerials_won": ("Aerial duels won", 1, False),
        "clearances": ("Clearances", 1, False), "recoveries": ("Ball recoveries", 1, False),
        # Recorded in every match of all three seasons too (10 Dec 2026, coverage.csv), for all-round players.
        "touches": ("Touches", 1, False), "long_balls_won": ("Accurate long balls", 1, False),
        "blocks": ("Blocks", 1, False), "dispossessed": ("Dispossessed", -1, False),
        "duels_lost": ("Duels lost", -1, False), "accurate_crosses": ("Accurate crosses", 1, False),
        # Quality rather than volume: success rates (won over won plus lost) and how often he is dribbled past.
        "duel_pct": ("Duels won %", 1, False), "aerial_pct": ("Aerial duels won %", 1, False),
        "dribbled_past": ("Dribbled past", -1, False),
        # Recorded from 2025/26 only (player_source.SEASONAL): per 90 over the matches that record them.
        "chances_created": ("Chances created", 1, True), "big_chances_created": ("Big chances created", 1, True),
    })
    RATIO.update({"duel_pct": ("duels_won", "duels_contested"), "aerial_pct": ("aerials_won", "aerials_contested")})
    # Role-based (10 Dec 2026): players are compared within the role they started in (player_source.line_roles), and
    # each role is rated on its jobs. A job (component) is the mean of its stats' percentiles; the rating is the mean
    # of the role's components, every component counting the same. Nothing is fitted to UEFA's Team of the Season:
    # it is kept as a check (section 3).
    GROUPS = list(player_source.ROLES)
    COMPONENTS = {
        "GK": {"shot_stopping": ("Shot stopping", ["save_pct", "goals_against"]),
               "distribution": ("Distribution", ["pass_pct", "long_balls_won"])},
        "CB": {"defending": ("Defensive actions", ["tackles_won", "interceptions", "clearances", "blocks"]),
               "duels": ("Duels", ["duel_pct", "aerial_pct", "dribbled_past"]),
               "passing": ("Passing", ["passes", "pass_pct", "long_balls_won"])},
        "FB": {"defending": ("Defending", ["tackles_won", "interceptions", "recoveries", "duel_pct", "dribbled_past"]),
               "passing": ("Passing", ["passes", "pass_pct", "final_third_passes"]),
               "creating": ("Creating", ["assists", "key_passes", "accurate_crosses"]),
               "carrying": ("Carrying", ["dribbles", "dispossessed"])},
        "CM": {"defending": ("Defending", ["tackles_won", "interceptions", "recoveries", "duel_pct"]),
               "passing": ("Passing", ["passes", "pass_pct", "final_third_passes", "long_balls_won"]),
               # Chances and big chances created (11 Dec 2026, the user's full midfielder rating): from 2025/26 on
               "creating": ("Creating", ["assists", "key_passes", "chances_created", "big_chances_created"]),
               "carrying": ("Carrying", ["dribbles", "dispossessed"]),
               "scoring": ("Scoring", ["np_goals", "shots_on_target"])},
        "AM": {"creating": ("Creating", ["assists", "key_passes", "chances_created", "big_chances_created"]),
               "scoring": ("Scoring", ["np_goals", "shots_on_target"]),
               "carrying": ("Carrying", ["dribbles", "fouled", "dispossessed"]),
               "link": ("Link play", ["final_third_passes", "pass_pct"])},
        # Strikers and wingers together (11 Dec 2026, from the user's six roles): jobs both do, no target-man job
        "FW": {"scoring": ("Scoring", ["np_goals", "shots_on_target", "shots"]),
               "creating": ("Creating", ["assists", "key_passes", "accurate_crosses"]),
               "carrying": ("Carrying", ["dribbles", "fouled", "dispossessed"])},
    }
    # A role's main jobs count double, the rest once (everything counts the same for central midfielders, the
    # all-round role): a keeper is there to stop shots, a centre-back to defend, a full-back to defend, a number 10 to
    # create, a forward or winger to score and create.
    MAIN_JOBS = {"GK": ["shot_stopping"], "CB": ["defending", "duels"], "FB": ["defending"], "CM": [],
                 "AM": ["creating"], "FW": ["scoring", "creating"]}
    FEATURES = {g: list(dict.fromkeys(k for _, ks in comps.values() for k in ks)) for g, comps in COMPONENTS.items()}
    SUBSCORES = COMPONENTS
    NO_OVERALL = {}
    # Possession-adjusted counts (player_source: _padj, scaled to an even share of the ball) used by the rating.
    POSS = set(player_source.POSS_DEF + player_source.POSS_VOL) & set(STATS)
    ROLE_BASED = True
else:
    COMPONENTS, POSS, ROLE_BASED = {}, set(), False
# Later-season stats: per 90 over their own minutes column, only with SEASONAL_MIN of them (player_source.SEASONAL).
SEASONAL = {k: k + "_min" for k in player_source.SEASONAL if k in STATS}
SEASONAL_MIN = player_source.SEASONAL_MIN_MINUTES
RATE = {k for k in RATIO if k in STATS}
PARTS = list(dict.fromkeys(x for k in RATE for x in RATIO[k]))

app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
adv = player_source.season_totals(SRC)
adv["club"] = adv.team.map(lambda t: FBREF_CLUB.get(t, t))
adv["np_goals"] = adv.goals - adv.penalties
adv["main"] = adv.position.fillna("").str[:2]
adv["alt"] = adv.position.fillna("").str[2:4]
ROLE_COLS = ["min_" + r for r in GROUPS] if ROLE_BASED else []
if ROLE_BASED:
    # The role he started most minutes in that season (level: the first in ROLES order); none without a started role.
    rm = adv[ROLE_COLS].fillna(0)
    adv["main"] = np.where(rm.max(axis=1) > 0, rm.idxmax(axis=1).str[4:], "")
    adv["alt"] = ""

# ---------- 2. opponent strength per club-season, from the Elo history ----------
m = pd.read_csv(DATA / "matches.csv").sort_values(["date"], kind="stable").reset_index(drop=True)
assert len(m) == len(app["matches"]), "matches.csv and app_data.json disagree; run analyze.py first"
hist = app["elo_history"]   # team -> [[match index, rating after that match], ...]
def pre_match(team: str, i: int) -> float:
    before = [e for k, e in hist.get(team, []) if k < i]
    return before[-1] if before else 1500.0
opp = []
for i, r in m.iterrows():
    opp.append((r.season, r.home, pre_match(r.away, i)))
    opp.append((r.season, r.away, pre_match(r.home, i)))
opp = pd.DataFrame(opp, columns=["season", "club", "opp_elo"])
club_opp = opp.groupby(["season", "club"]).opp_elo.mean()
mean_opp = float(opp.opp_elo.mean())
missing = set(adv.club) - set(opp.club)
assert not missing, f"{player_source.LABEL[SRC]} clubs with no matches: {sorted(missing)}"
elo_coef = float(app["predictor"]["coef"]["elo"])
adv["opp_elo"] = [club_opp[(s, c)] for s, c in zip(adv.season, adv.club)]
adv["factor"] = np.exp(elo_coef * (adv.opp_elo - mean_opp) / 100)


def per90(df: pd.DataFrame, adjust: bool) -> pd.DataFrame:
    """Per-90 rates from summed counts. With adjust, attacking counts are scaled up for
    stronger opponents and keepers' goals against scaled down, season by season."""
    out = pd.DataFrame(index=df.index)
    nineties = df.minutes / 90
    for k, (_, direction, adj) in STATS.items():
        if k in RATE:
            continue
        v = df[k + "_padj"] if adjust and k in POSS else df[k]
        if adjust and adj:
            v = v * df.factor if direction > 0 else v / df.factor
        out[k] = (v / (df[SEASONAL[k]] / 90)).where(df[SEASONAL[k]] >= SEASONAL_MIN) if k in SEASONAL else v / nineties
    return out


def pct_against(values: pd.Series, population: pd.Series, direction: int) -> pd.Series:
    """Share of the population below each value (ties count half), 0-100; null stays null."""
    pop = np.sort(population.dropna().to_numpy() * direction)
    def one(v):
        if pd.isna(v) or not len(pop):
            return np.nan
        v *= direction
        return 100 * (np.searchsorted(pop, v, "left") + np.searchsorted(pop, v, "right")) / 2 / len(pop)
    return values.map(one)


# ---------- 3. training sample: player-seasons, percentiles within season and position ----------
tots = pd.read_csv(DATA / "uefa_team_of_season.csv")
# The picks are listed by their FBref names (for Sportmonks, the extractor matched those by club): each to one pid.
pid_of = {}
for s_, f, p in zip(adv.season, adv.fbref_name, adv.pid):
    if isinstance(f, str):
        pid_of.setdefault((s_, f), set()).add(p)
unmapped = [(s_, f) for s_, f in zip(tots.season, tots.fbref_name) if len(pid_of.get((s_, f), ())) != 1]
assert not unmapped, f"Team of the Season players with no single {player_source.LABEL[SRC]} player: {unmapped}"
picked = {(s_, next(iter(pid_of[(s_, f)]))) for s_, f in zip(tots.season, tots.fbref_name)}
train = adv[adv.season.isin(TRAIN_SEASONS) & (adv.minutes >= MIN_TRAIN) & adv.main.isin(GROUPS)].copy()
not_in = [(s, n) for s, n in picked if not ((train.season == s) & (train.pid == n)).any()]
assert not not_in, f"Team of the Season players missing from the training sample: {not_in}"
rates = per90(train, adjust=True)
for k in RATE:
    rates[k] = train[k] if k in train else (100 * train[RATIO[k][0]] / train[RATIO[k][1]]).where(train[RATIO[k][1]] > 0)
train["picked"] = [(s, p) in picked for s, p in zip(train.season, train.pid)]


def season_pcts(df: pd.DataFrame, rates: pd.DataFrame, group: str) -> pd.DataFrame:
    rows = df[df.main == group]
    out = pd.DataFrame(index=rows.index)
    for k in FEATURES[group]:
        parts = []
        for s, g in rows.groupby("season"):
            parts.append(pct_against(rates.loc[g.index, k], rates.loc[g.index, k], STATS[k][1]))
        out[k] = pd.concat(parts)
    return out


def fit(X: pd.DataFrame, y: pd.Series) -> np.ndarray:
    model = LogisticRegression(C=1.0, class_weight="balanced", max_iter=2000)
    model.fit(X / 100, y)
    return model.coef_[0]


def fit_nonneg(X: pd.DataFrame, y: pd.Series) -> np.ndarray:
    """The same regression (balanced classes, L2 with C=1, free intercept) with every weight kept at 0 or above:
    a stat can count for little but never against a player. Tested as an alternative to the free weights."""
    Z, t = X.to_numpy() / 100, y.to_numpy().astype(float)
    n, k = Z.shape
    sw = np.where(t == 1, n / (2 * t.sum()), n / (2 * (n - t.sum())))

    def loss(theta):
        w, b = theta[:k], theta[k]
        p = 1 / (1 + np.exp(-(Z @ w + b)))
        ll = -(sw * (t * np.log(p + 1e-12) + (1 - t) * np.log(1 - p + 1e-12))).sum()
        r = sw * (p - t)
        return ll + 0.5 * w @ w, np.r_[Z.T @ r + w, r.sum()]
    res = minimize(loss, np.zeros(k + 1), jac=True, method="L-BFGS-B", bounds=[(0, None)] * k + [(None, None)])
    return res.x[:k]


def cv(g: str):
    X = season_pcts(train, rates, g)
    ok = X.notna().all(axis=1)
    X, rows = X[ok], train.loc[X.index[ok]]
    y = rows.picked
    equal = np.ones(len(FEATURES[g])) / len(FEATURES[g])
    folds = []
    for test_season in TRAIN_SEASONS:
        tr, te = rows.season != test_season, rows.season == test_season
        w = fit(X[tr], y[tr])
        folds.append({"test_season": test_season, "test_picks": int(y[te].sum()), "test_players": int(te.sum()),
                      "auc_trained": round(float(roc_auc_score(y[te], X[te] @ w)), 3),
                      "auc_equal": round(float(roc_auc_score(y[te], X[te] @ equal)), 3)})
    best = max(np.mean([f["auc_trained"] for f in folds]), np.mean([f["auc_equal"] for f in folds]))
    return X, rows, y, equal, folds, float(best)


selection = {}
for g in SELECT:
    core = list(FEATURES[g])
    best = cv(g)[-1]
    steps = [{"added": None, "auc": round(best, 3)}]
    while True:
        tried = []
        for c in CANDIDATES:
            if c in FEATURES[g]:
                continue
            FEATURES[g] = core + [x for x in FEATURES[g] if x not in core] + [c]
            tried.append((cv(g)[-1], c))
            FEATURES[g] = FEATURES[g][:-1]
        if not tried or max(tried)[0] <= best + 1e-9:
            break
        best, c = max(tried)
        FEATURES[g] = FEATURES[g] + [c]
        steps.append({"added": c, "auc": round(best, 3)})
    selection[g] = {"core": core, "candidates": CANDIDATES, "kept": FEATURES[g][len(core):], "steps": steps}
    print(f"{g}: kept {selection[g]['kept'] or 'none'} of {len(CANDIDATES)} candidates, mean fold AUC "
          + " -> ".join(str(st["auc"]) for st in steps))

weights = {}
for g in ([] if ROLE_BASED else GROUPS):
    X, rows, y, equal, folds, _ = cv(g)
    for f in folds:   # the non-negative weights, tested the same way
        tr, te = rows.season != f["test_season"], rows.season == f["test_season"]
        f["auc_nonneg"] = round(float(roc_auc_score(y[te], X[te] @ fit_nonneg(X[tr], y[tr]))), 3)
    w_all, w_nn = fit(X, y), fit_nonneg(X, y)
    mean = {way: np.mean([f[f"auc_{way}"] for f in folds]) for way in ("trained", "nonneg", "equal")}
    # The simplest that does best: equal, then non-negative, then free weights, each only if it beats the simpler.
    method = "equal"
    for way in ("nonneg", "trained"):
        if mean[way] > mean[method]:
            method = way
    use = {"trained": w_all, "nonneg": w_nn, "equal": equal}[method]
    weights[g] = {
        "method": method,
        "trained": {k: round(float(v), 3) for k, v in zip(FEATURES[g], w_all)},
        "nonneg": {k: round(float(v), 3) for k, v in zip(FEATURES[g], w_nn)},
        "equal": {k: round(float(v), 3) for k, v in zip(FEATURES[g], equal)},
        "used": {k: round(float(v), 3) for k, v in zip(FEATURES[g], use)},
        "sample": int(len(rows)), "picks": int(y.sum()), "folds": folds,
    }
    print(f"{g}: {weights[g]['method']:7s} n={len(rows)} picks={int(y.sum())} "
          + " ".join(f"{f['test_season']} trained {f['auc_trained']} non-negative {f['auc_nonneg']} equal {f['auc_equal']}" for f in folds))

validation = None
if ROLE_BASED:
    # Every component counts the same, and every stat the same within its component.
    for g, comps in COMPONENTS.items():
        w = {k: 0.0 for k in FEATURES[g]}
        cw = {c: 2 if c in MAIN_JOBS[g] else 1 for c in comps}
        for c, (_, ks) in comps.items():
            for k in ks:
                w[k] += cw[c] / sum(cw.values()) / len(ks)
        weights[g] = {"method": "components", "used": {k: round(v, 6) for k, v in w.items()},
                      "components": {c: round(cw[c] / sum(cw.values()), 6) for c in comps}}


def job_score(pa, g: str) -> float:
    """Role rating before scaling: the jobs' weighted sum, a job being the mean of the percentiles / 100 it has a
    figure for (chances created start in 2025/26); NaN if a job has none. Summed in order, the same for a player and
    his population (and in SQL), so ties never depend on float noise."""
    total = 0.0
    for c, (_, ks) in COMPONENTS[g].items():
        vals = [pa[k] for k in ks if not math.isnan(pa[k])]
        if not vals:
            return float("nan")
        part = 0.0
        for v in vals:
            part += v / 100
        total += weights[g]["components"][c] * (part / len(vals))
    return total


if ROLE_BASED:
    # The check: how well each season's role ratings (the same formula, percentiles within the season and role) rank
    # UEFA's Team of the Season above everyone else with MIN_TRAIN+ minutes. Nothing above was chosen with it.
    scored = []
    for g in GROUPS:
        X = season_pcts(train, rates, g)
        sc = X.apply(lambda r: job_score(r, g), axis=1).dropna()
        X = X.loc[sc.index]
        for s_, idx in X.groupby(train.loc[X.index, "season"]).groups.items():
            pc = pct_against(sc.loc[idx], sc.loc[idx], 1)
            scored += [(s_, g, float(v), bool(train.at[i, "picked"])) for i, v in pc.items()]
    sc = pd.DataFrame(scored, columns=["season", "role", "pct", "picked"])
    missing_picks = len(picked) - int(sc.picked.sum())
    assert missing_picks == 0, f"{missing_picks} Team of the Season picks without a role rating"

    def auc(d):
        return round(float(roc_auc_score(d.picked, d.pct)), 3) if d.picked.any() and not d.picked.all() else None
    out_ = sc[sc.role != "GK"]
    validation = {
        "seasons": {s_: {"auc": auc(d), "picks": int(d.picked.sum()), "players": int(len(d))} for s_, d in out_.groupby("season")},
        "roles": {g: {"auc": auc(d), "picks": int(d.picked.sum()), "players": int(len(d))} for g, d in sc.groupby("role")},
        "outfield": {"auc": auc(out_), "picks": int(out_.picked.sum()), "players": int(len(out_))},
    }
    print("Team of the Season check (outfield, percentile within role and season): "
          + ", ".join(f"{s_} AUC {v['auc']} ({v['picks']} picks)" for s_, v in validation["seasons"].items())
          + "; by role " + ", ".join(f"{g} {v['auc']} ({v['picks']})" for g, v in validation["roles"].items()))

# ---------- 4. ratings over all new-format seasons ----------
counts = list(dict.fromkeys([k for k in STATS if k not in RATE] + PARTS + [k + "_padj" for k in sorted(POSS)]
                            + list(SEASONAL.values())))
adj = adv.copy()
for k, (_, direction, a) in STATS.items():
    if a and k not in RATE:
        adj[k + "_adj"] = adj[k] * adj.factor if direction > 0 else adj[k] / adj.factor
agg = {k: "sum" for k in counts + [k + "_adj" for k, v in STATS.items() if v[2] and k not in RATE]}
agg.update({"minutes": "sum", **{c: "sum" for c in ROLE_COLS}})
adj["opp_x_min"] = adj.opp_elo * adj.minutes
agg["opp_x_min"] = "sum"
# Every player is keyed by pid (player_source): his Sportmonks ID, or FBref's name split where two people share it.
tot = adj.groupby("pid").agg(agg)
label = adj.groupby("pid").player.first()
# Position: the code listed in the player's busiest season (level on minutes: the later row). Stable sorts
# keep the file's order among ties, so clubs within a season are listed as the source lists them.
busiest = adj.sort_values("minutes", kind="stable").groupby("pid").tail(1).set_index("pid")
tot["main"], tot["alt"] = busiest.main, busiest.alt
if ROLE_BASED:
    # Roles over all his new-format minutes started: the busiest (level: first in ROLES order), and a second role
    # if it has a quarter of them.
    def two_roles(r):
        top = sorted(((-r["min_" + g], i, g) for i, g in enumerate(GROUPS) if r["min_" + g] > 0))
        if not top:
            return "", ""
        alt = top[1][2] if len(top) > 1 and -top[1][0] >= 0.25 * sum(r[c] for c in ROLE_COLS) else ""
        return top[0][2], alt
    tot["main"], tot["alt"] = zip(*tot.apply(two_roles, axis=1))
tot["clubs"] = adj.sort_values("season", kind="stable").groupby("pid").club.agg(lambda s: list(dict.fromkeys(s)))
tot["seasons"] = adj.groupby("pid").season.agg(lambda s: sorted(set(s)))
tot["opp_elo"] = tot.opp_x_min / tot.minutes
tot = tot[(tot.minutes >= MIN_RATED) & tot.main.isin(GROUPS)]
# A stat with no figure in any season (e.g. a keeper stat for an outfielder) stays missing.
present = adj.groupby("pid")[counts].apply(lambda d: d.notna().any())
raw = pd.DataFrame(index=tot.index)
rated = pd.DataFrame(index=tot.index)
for k, (_, direction, a) in STATS.items():
    if k in RATE:
        continue
    has = present.loc[tot.index, k]
    mins = tot[SEASONAL[k]] if k in SEASONAL else tot.minutes
    if k in SEASONAL:
        has = has & (mins >= SEASONAL_MIN)
    raw[k] = (tot[k] / (mins / 90)).where(has)
    rated[k] = ((tot[k + "_adj"] if a else tot[k + "_padj"] if k in POSS else tot[k]) / (mins / 90)).where(has)
for k in RATE:
    num, den = RATIO[k]
    raw[k] = rated[k] = (100 * tot[num] / tot[den]).where(tot[den] > 0)

# ---------- 5. big games: matches against each season's top 8 clubs by end-of-season Elo ----------
# Elo starts every club at 1500 in 2024/25, so kick-off ratings early that season say little;
# end-of-season Elo (Elo to date for the season in progress) is what strength of schedule uses too.
TOP_N, MIN_BIG = 8, 270
ranked = {}
for t in app["teams"]:
    ranked.setdefault(t["season"], []).append((t["elo_end"], t["team"]))
top = {s: [n for _, n in sorted(v, reverse=True)[:TOP_N]] for s, v in sorted(ranked.items())}
fetched_file = DATA / "players_matches_fetched.json"
big_rows = None
pm = player_source.match_rows(SRC)
def match_clubs(pm: pd.DataFrame) -> pd.DataFrame:
    """Match rows with clubs as matches.csv names them and each row's opponent (opp)."""
    pm = pm.copy()
    # Match reports spell clubs in full ("Paris Saint-Germain"), the schedule short ("Paris SG").
    # Learn full -> short from matches where one report name equals a schedule name (the other name
    # is then the other side), then apply it everywhere; every pairing must be the same each time.
    games = [(gid, g.home_team.iat[0], g.away_team.iat[0], list(dict.fromkeys(g.team))) for gid, g in pm.groupby("game_id")]
    assert all(len(n) == 2 for *_, n in games), "a match without exactly two clubs"
    full = {}
    for gid, h, a, names in games:
        for x, y in [(h, a), (a, h)]:
            if x in names:
                other = next(n for n in names if n != x)
                assert full.get(other, y) == y, f"{other} is both {full[other]} and {y}"
                full[other] = y
    for n in set(pm.team):
        full.setdefault(n, n)
    for gid, h, a, names in games:
        assert {full[n] for n in names} == {h, a}, f"match {gid}: {names} do not map onto {h} v {a}"
    pm["team"] = pm.team.map(full)
    for c in ["team", "home_team", "away_team"]:
        pm[c] = pm[c].map(lambda t: FBREF_CLUB.get(t, t))
    assert ((pm.team == pm.home_team) | (pm.team == pm.away_team)).all(), "player rows whose club is not in the match"
    pm["opp"] = np.where(pm.team == pm.home_team, pm.away_team, pm.home_team)
    unknown = {(s, o) for s, o in zip(pm.season, pm.opp)} - {(t["season"], t["team"]) for t in app["teams"]}
    assert not unknown, f"opponents not in the team tables: {sorted(unknown)[:5]}"
    return pm


if pm is not None:
    pm = match_clubs(pm)
    pm["np_goals"] = pm.goals - pm.penalties
    # FBref's clean sheet, as its season totals count it: every keeper who played in a match his club
    # did not concede in, substitutes included (Neuer 57 min + Urbig 33 min v Leverkusen both get one).
    team_ga = pm.groupby(["game_id", "team"]).goals_against.transform(lambda s: s.sum(min_count=1))
    pm["clean_sheets"] = np.where(pm.goals_against.notna(), (team_ga == 0).astype(float), np.nan)
    # Check the match reports add up to FBref's season totals (complete seasons must match exactly).
    chk = ["minutes", "goals", "assists", "shots", "tackles_won", "interceptions", "fouls", "fouled", "crosses", "saves", "clean_sheets"]
    msum = pm.groupby(["season", "pid"])[chk].sum(min_count=1)
    ssum = adv.groupby(["season", "pid"])[chk].sum(min_count=1)
    both = msum.join(ssum, lsuffix="_m", rsuffix="_s", how="inner")
    for s in sorted(both.index.get_level_values(0).unique()):
        b = both.loc[s]
        off = {c: int(((b[c + "_m"].fillna(0) - b[c + "_s"].fillna(0)).abs() > 0).sum()) for c in chk}
        off = {c: n for c, n in off.items() if n}
        print(f"Match reports vs season totals {s}: {len(b)} players, "
              + (f"differ on {off}" if off else "all agree"))
    pm["big"] = [o in top[s] for s, o in zip(pm.season, pm.opp)]
    big_rows = pm[pm.big & (pm.minutes > 0)]
    big_tot = big_rows.groupby("pid").agg({**{k: "sum" for k in counts}, "minutes": "sum", "game_id": "nunique"})
    big_has = big_rows.groupby("pid")[counts].apply(lambda d: d.notna().any())
    big_raw = pd.DataFrame(index=big_tot.index)
    for k in counts:
        if k in SEASONAL:
            big_raw[k] = (big_tot[k] / (big_tot[SEASONAL[k]] / 90)).where(big_has[k] & (big_tot[SEASONAL[k]] >= MIN_BIG))
        elif k in STATS and k not in RATE:
            big_raw[k] = (big_tot[k] / (big_tot.minutes / 90)).where(big_has[k])
    for k in RATE:
        num, den = RATIO[k]
        big_raw[k] = (100 * big_tot[num] / big_tot[den]).where(big_tot[den] > 0)
    big_ok = set(big_tot.index[big_tot.minutes >= MIN_BIG])
else:
    print(f"No per-match {player_source.LABEL[SRC]} rows: big-game split and ranges left empty")

players = []
pop = {g: tot.index[tot.main == g] for g in GROUPS}
def weighted_score(pa, g: str) -> float:
    """Sum of weight x adjusted percentile / 100 in feature order (NaN if any is missing). One formula for a
    player and for the population he is ranked in, so float rounding never puts him above or below himself."""
    return sum(weights[g]["used"][k] * pa[k] / 100 for k in FEATURES[g])


score_of = job_score if ROLE_BASED else weighted_score
score_pop = {}
for g in GROUPS:   # composite scores of each position's own players, for the 0-100 scale
    P = pd.DataFrame({k: pct_against(rated.loc[pop[g], k], rated.loc[pop[g], k], STATS[k][1]) for k in FEATURES[g]})
    score_pop[g] = P.apply(lambda r: score_of(r, g), axis=1)
# Sub-scores (midfielders): the mean of the named stats' percentiles, for the 0-100 scale. One formula, summed in
# feature order, for a player and his population (and in SQL), so ties never depend on float noise.
def sub_mean(vals: list) -> float:
    vals = [v for v in vals if not math.isnan(v)]
    total = 0.0
    for v in vals:
        total += v / 100
    return total / len(vals) if vals else float("nan")


sub_pop = {}
for g, subs in SUBSCORES.items():
    P = pd.DataFrame({k: pct_against(rated.loc[pop[g], k], rated.loc[pop[g], k], STATS[k][1]) for k in FEATURES[g]})
    for s, (_, ks) in subs.items():
        sub_pop[(g, s)] = P[ks].apply(lambda r: sub_mean(r.tolist()), axis=1)


def sub_scores(name: str, g: str) -> dict:
    pa = {k: pct_against(pd.Series([rated.at[name, k]]), rated.loc[pop[g], k], STATS[k][1])[0] for k in FEATURES[g]}
    out = {}
    for s, (_, ks) in SUBSCORES[g].items():
        vals = [pa[k] for k in ks]
        # A role's job needs one figure (chances created start in 2025/26); FBref's scores need them all.
        gap = all(math.isnan(v) for v in vals) if ROLE_BASED else any(math.isnan(v) for v in vals)
        out[s] = None if gap else round(float(pct_against(pd.Series([sub_mean(vals)]), sub_pop[(g, s)], 1)[0]), 1)
    return out


def big_for(name: str):
    """Raw per-90 against top-8 opponents, with percentiles among the same position's rated
    players who have MIN_BIG+ such minutes. None without match reports; zeros if he never faced one."""
    if big_rows is None:
        return None
    if name not in big_tot.index:
        return {"minutes": 0, "matches": 0, "per90": {k: None for k in STATS}, "pct": {}}
    r = tot.loc[name]
    pct = {}
    if name in big_ok:
        for g in dict.fromkeys([r.main] + ([r.alt] if r.alt in GROUPS and r.alt != r.main else [])):
            peers = [p for p in pop[g] if p in big_ok]
            pct[g] = {k: (None if math.isnan(v := pct_against(pd.Series([big_raw.at[name, k]]), big_raw.loc[peers, k], STATS[k][1])[0])
                          else round(float(v), 1)) for k in FEATURES[g]}
    return {"minutes": int(big_tot.at[name, "minutes"]), "matches": int(big_tot.at[name, "game_id"]),
            "per90": {k: None if pd.isna(big_raw.at[name, k]) else round(float(big_raw.at[name, k]), 3) for k in STATS},
            "pct": pct}


# ---------- 6. confidence: every per-90 bootstrapped by match ----------
# Resample a player's own matches with replacement (as many as he played), recompute each per-90
# from the resampled totals, 2,000 times with a fixed seed; the 5th-95th percentiles are the 90%
# range. Percentile ranges place those per-90 bounds against the same position's point figures;
# the rating range redoes the whole weighted rating for each resample. Needs the match reports.
BOOT_N, BOOT_SEED, BOOT_CI = 2000, 20261210, (5, 95)
CNT = counts


def pct_sorted(values: np.ndarray, pop_sorted: np.ndarray, direction: int) -> np.ndarray:
    """pct_against for an array, against a population already multiplied by direction and sorted."""
    v = values * direction
    out = 100 * (np.searchsorted(pop_sorted, v, "left") + np.searchsorted(pop_sorted, v, "right")) / 2 / len(pop_sorted)
    return np.where(np.isnan(values), np.nan, out)


def sorted_pop(series: pd.Series, direction: int) -> np.ndarray:
    return np.sort(series.dropna().to_numpy() * direction)


def rng_range(x: np.ndarray):
    x = x[~np.isnan(x)]
    if len(x) < BOOT_N * 0.9:     # too many resamples without a figure (e.g. no shots on target faced)
        return None
    lo, hi = np.percentile(x, BOOT_CI)
    return [round(float(lo), 3), round(float(hi), 3)]


boot_rng = np.random.default_rng(BOOT_SEED)
pop_raw = {(g, k): sorted_pop(raw.loc[pop[g], k], STATS[k][1]) for g in GROUPS for k in STATS}
pop_rated = {(g, k): sorted_pop(rated.loc[pop[g], k], STATS[k][1]) for g in GROUPS for k in FEATURES[g]}
pop_score = {g: np.sort(score_pop[g].dropna().to_numpy()) for g in GROUPS}
pop_sub = {key: np.sort(v.dropna().to_numpy()) for key, v in sub_pop.items()}
if big_rows is not None:
    pm_played = pm[pm.minutes > 0].copy()
    pm_played["factor"] = [math.exp(elo_coef * (club_opp[(s, c)] - mean_opp) / 100) for s, c in zip(pm_played.season, pm_played.team)]
    by_player = dict(tuple(pm_played.groupby("pid")))
    by_player_big = dict(tuple(pm_played[pm_played.big].groupby("pid")))


def boot(rows: pd.DataFrame, groups_of: list[str], present: pd.Series, peers=None, rating=True):
    """90% ranges for one player's per-90s (and percentiles, rating) from his match rows."""
    M = len(rows)
    W = boot_rng.multinomial(M, np.full(M, 1 / M), size=BOOT_N).astype(float)   # B x M match weights
    mins = W @ rows.minutes.to_numpy(float)
    C = rows[CNT].to_numpy(float)
    C = np.nan_to_num(C)
    tot_b = W @ C
    with np.errstate(divide="ignore", invalid="ignore"):
        p90 = tot_b / mins[:, None] * 90
        ratio = {k: np.where(tot_b[:, CNT.index(RATIO[k][1])] > 0,
                             100 * tot_b[:, CNT.index(RATIO[k][0])] / tot_b[:, CNT.index(RATIO[k][1])], np.nan) for k in RATE}
        seas_min = {k: tot_b[:, CNT.index(m_)] for k, m_ in SEASONAL.items()}
        for k, sm_ in seas_min.items():   # per 90 of the minutes in matches that record it
            ratio[k] = np.where(sm_ > 0, tot_b[:, CNT.index(k)] / sm_ * 90, np.nan)
    sample = {k: (ratio[k] if k in RATE or k in SEASONAL else p90[:, CNT.index(k)]) for k in STATS}
    sample = {k: (v if present.get(k, False) else np.full(BOOT_N, np.nan)) for k, v in sample.items()}
    out = {"matches": int(M), "per90": {k: rng_range(v) for k, v in sample.items()}, "pct": {}, "rating": {}}
    for g in groups_of:
        out["pct"][g] = {}
        for k in FEATURES[g]:
            r = out["per90"][k]
            ref = peers[(g, k)] if peers is not None else pop_raw[(g, k)]
            if r is None or not len(ref):
                out["pct"][g][k] = None
                continue
            a, b = pct_sorted(np.array(r), ref, STATS[k][1])
            out["pct"][g][k] = [round(float(min(a, b)), 1), round(float(max(a, b)), 1)]
        if rating:
            f = rows.factor.to_numpy(float)
            P = []
            for k in FEATURES[g]:
                _, direction, adj = STATS[k]
                if k in RATE:
                    v = sample[k]
                elif k in POSS:
                    with np.errstate(divide="ignore", invalid="ignore"):
                        v = (W @ C[:, CNT.index(k + "_padj")]) / mins * 90
                    v = v if present.get(k, False) else np.full(BOOT_N, np.nan)
                elif adj:
                    col = C[:, CNT.index(k)] * (f if direction > 0 else 1 / f)
                    with np.errstate(divide="ignore", invalid="ignore"):
                        v = (W @ col) / (seas_min[k] if k in SEASONAL else mins) * 90
                    v = v if present.get(k, False) else np.full(BOOT_N, np.nan)
                else:
                    v = sample[k]
                P.append(pct_sorted(v, pop_rated[(g, k)], direction))
            P = np.vstack(P).T
            if ROLE_BASED:   # job_score for every resample: a job's mean over the figures it has
                score = np.zeros(BOOT_N)
                with np.errstate(invalid="ignore"), warnings.catch_warnings():
                    warnings.simplefilter("ignore", RuntimeWarning)
                    for c, (_, ks) in COMPONENTS[g].items():
                        score += weights[g]["components"][c] * np.nanmean(P[:, [FEATURES[g].index(k) for k in ks]] / 100, axis=1)
            else:
                w = np.array([weights[g]["used"][k] for k in FEATURES[g]])
                score = (P / 100) @ w
            out["rating"][g] = None if g in NO_OVERALL else rng_range(pct_sorted(score, pop_score[g], 1))
            if g in SUBSCORES:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", RuntimeWarning)
                    out.setdefault("scores", {})[g] = {
                        s: rng_range(pct_sorted(np.nanmean(P[:, [FEATURES[g].index(k) for k in ks]] / 100, axis=1)
                                                if ROLE_BASED else (P[:, [FEATURES[g].index(k) for k in ks]] / 100).mean(axis=1),
                                                pop_sub[(g, s)], 1))
                        for s, (_, ks) in SUBSCORES[g].items()}
    return out


def ci_for(name: str, r) -> tuple:
    if big_rows is None:
        return None, None
    gs = list(dict.fromkeys([r.main] + ([r.alt] if r.alt in GROUPS and r.alt != r.main else [])))
    rows = by_player[name]
    assert abs(rows.minutes.sum() - r.minutes) < 1, f"{name}: match reports and season totals disagree on minutes"
    present = raw.loc[name].notna()
    ci = boot(rows, gs, present)
    big_ci = None
    if name in by_player_big:
        peers = {(g, k): sorted_pop(big_raw.loc[[p for p in pop[g] if p in big_ok], k], STATS[k][1])
                 for g in gs for k in FEATURES[g]} if name in big_ok else None
        b = boot(by_player_big[name], gs if peers else [], big_raw.loc[name].notna(), peers, rating=False)
        big_ci = {"matches": b["matches"], "per90": b["per90"], "pct": b["pct"]}
    return ci, big_ci


# ---------- 7. shown on Compare, not rated: stats Sportmonks does not record in every match of all three seasons ----------
# "recorded": only seasons where at least 85% of matches have the stat (big chances: 2025/26 on; 2024/25 has them in
# 114 of 189), and in those only the matches that have it. "events": listed only where it happened (a through ball),
# so a match without one counts as none, in every season. Per 90 over those minutes, a percentile among the same
# position's rated players with EXTRA_MIN+ such minutes, and a 90% range from resampling his matches (own seed,
# so the rating ranges above are unchanged).
EXTRA = {"big_chances_created": ("Big chances created", "recorded"), "chances_created": ("Chances created", "recorded"),
         "through_balls": ("Through balls", "events")} if SRC == "sportmonks" else {}
EXTRA = {k: v for k, v in EXTRA.items() if k not in STATS}   # chances created are rated now (CM and AM creating)
EXTRA_MIN, EXTRA_SHARE = 450, 0.85
extra_info, extra_of = {}, {}
if EXTRA and big_rows is not None:
    played = pm[pm.minutes > 0]
    xrng = np.random.default_rng(BOOT_SEED + 1)
    for k, (lab, mode) in EXTRA.items():
        has = played.groupby(["season", "game_id"])[k].apply(lambda v: v.notna().any())
        share = has.groupby(level=0).mean()
        if mode == "recorded":
            seasons = sorted(s for s, v in share.items() if v >= EXTRA_SHARE)
            rows = played[played.season.isin(seasons) & played[k].notna()]
        else:
            seasons = sorted(played.season.unique())
            rows = played.assign(**{k: played[k].fillna(0)})
        extra_info[k] = {"label": lab, "seasons": seasons, "min_minutes": EXTRA_MIN, "mode": mode,
                         "matches": {s: [int(has.loc[s].sum()), int(len(has.loc[s]))] for s in sorted(share.index)}}
        rows = rows[rows.pid.isin(tot.index)]
        agg = rows.groupby("pid").agg(total=(k, "sum"), minutes=("minutes", "sum"), matches=("game_id", "nunique"))
        p90 = agg.total / agg.minutes * 90
        for g in GROUPS:
            peers = [p for p in pop[g] if p in agg.index and agg.at[p, "minutes"] >= EXTRA_MIN]
            ref = np.sort(p90.loc[peers].to_numpy())
            for p in sorted(tot.index, key=lambda i: (label[i], i)):
                if g not in (tot.at[p, "main"], tot.at[p, "alt"]):
                    continue
                e = extra_of.setdefault(p, {}).setdefault(k, {"per90": None, "minutes": 0, "matches": 0, "ci": None, "pct": {}})
                if p not in agg.index:
                    continue
                e.update(per90=round(float(p90[p]), 3), minutes=int(agg.at[p, "minutes"]), matches=int(agg.at[p, "matches"]))
                if e["ci"] is None:
                    rp = rows[rows.pid == p]
                    W = xrng.multinomial(len(rp), np.full(len(rp), 1 / len(rp)), size=BOOT_N).astype(float)
                    with np.errstate(divide="ignore", invalid="ignore"):
                        e["ci"] = rng_range((W @ rp[k].to_numpy(float)) / (W @ rp.minutes.to_numpy(float)) * 90)
                ok = e["minutes"] >= EXTRA_MIN and len(ref)
                e["pct"][g] = round(float(pct_sorted(np.array([p90[p]]), ref, 1)[0]), 1) if ok else None

for name, r in tot.loc[sorted(tot.index, key=lambda i: (label[i], i))].iterrows():   # name: the pid
    groups = {}
    for g in dict.fromkeys([r.main] + ([r.alt] if r.alt in GROUPS and r.alt != r.main else [])):
        # Percentiles for every stat (Compare shows the ones outside the rating too); the rating uses FEATURES[g].
        pr = {k: pct_against(pd.Series([raw.at[name, k]]), raw.loc[pop[g], k], STATS[k][1])[0]
              for k in FEATURES[g] + [x for x in STATS if x not in FEATURES[g]]}
        pa = {k: pct_against(pd.Series([rated.at[name, k]]), rated.loc[pop[g], k], STATS[k][1])[0] for k in FEATURES[g]}
        rating = None
        if g not in NO_OVERALL and (ROLE_BASED or all(not math.isnan(v) for v in pa.values())):
            s = score_of(pa, g)
            if not math.isnan(s):
                rating = round(float(pct_against(pd.Series([s]), score_pop[g], 1)[0]), 1)
        groups[g] = {"pct": {k: None if math.isnan(v) else round(float(v), 1) for k, v in pr.items()}, "rating": rating}
        if g in SUBSCORES:
            groups[g]["scores"] = sub_scores(name, g)
    ci, big_ci = ci_for(name, r)
    big = big_for(name)
    if big is not None:
        big["ci"] = big_ci
    players.append({
        "id": name, "player": label[name], "clubs": r.clubs, "seasons": r.seasons, "minutes": int(r.minutes),
        "main": r.main, "alt": r.alt if r.alt in GROUPS and r.alt != r.main else None,
        "opp_elo": round(float(r.opp_elo)),
        "per90": {k: None if pd.isna(raw.at[name, k]) else round(float(raw.at[name, k]), 3) for k in STATS},
        "groups": groups,
        "ci": ci,
        "big": big,
        "extra": extra_of.get(name) if EXTRA else None,
    })



def published_view(players: list[dict]) -> dict:
    """Sportmonks' terms: derived numbers only. Each player's id becomes the site's (FBref) id, and his minutes and
    match counts (all matches, top-8 matches, the seasons of each extra stat) are FBref's, from its match reports;
    null where FBref has no row for him. The per-90s, percentiles, ratings and ranges stay Sportmonks-derived."""
    ids = player_source.published_ids(adv)
    fbm = match_clubs(player_source.match_rows("fbref"))
    fbm = fbm[fbm.minutes > 0]
    fbm["big"] = [o in top[s_] for s_, o in zip(fbm.season, fbm.opp)]
    def sample(rows):
        g = rows.groupby("pid")
        return {p_: (int(mn), int(n)) for p_, mn, n in zip(g.minutes.sum().index, g.minutes.sum(), g.game_id.nunique())}
    every, big = sample(fbm), sample(fbm[fbm.big])
    by_seasons = {}
    for p_ in players:
        fid = ids[p_["id"]]
        known = fid in every
        mn, n = every.get(fid, (None, None))
        p_["id"], p_["minutes"] = fid, mn
        if p_["ci"]:
            p_["ci"]["matches"] = n
        if p_["big"] is not None:
            bm, bn = big.get(fid, (0, 0) if known else (None, None))
            p_["big"]["minutes"], p_["big"]["matches"] = bm, bn
            if p_["big"]["ci"]:
                p_["big"]["ci"]["matches"] = bn
        for k, e in (p_.get("extra") or {}).items():
            seasons = tuple(extra_info[k]["seasons"])
            if seasons not in by_seasons:
                by_seasons[seasons] = sample(fbm[fbm.season.isin(seasons)])
            e["minutes"], e["matches"] = by_seasons[seasons].get(fid, (0, 0) if known else (None, None))
    missing = sorted(p_["player"] for p_ in players if p_["minutes"] is None)
    print(f"published view: {len(players)} players with FBref ids, minutes and match counts"
          + (f"; no FBref row (shown without minutes): {missing}" if missing else ""))
    return {"minutes": "FBref", "through": {s_: str(d) for s_, d in fbm.groupby("season").date.max().items()},
            "no_fbref": missing}


samples = published_view(players) if SRC == "sportmonks" and not PREVIEW else None
result = {
    "source": player_source.LABEL[SRC],
    # Where each player's minutes and match counts come from (FBref, under Sportmonks' terms), and how far they run.
    "samples": samples,
    "min_minutes": MIN_RATED, "min_train_minutes": MIN_TRAIN, "train_seasons": TRAIN_SEASONS,
    "stats": {k: {"label": v[0], "lower_is_better": v[1] < 0, "opponent_adjusted": v[2], "possession_adjusted": k in POSS,
                  # per 90 of the minutes in matches that record it, from the first season that does (2025/26)
                  "recorded_from": (sorted(adv.season[adv[k].notna()].unique())[0] if k in SEASONAL else None),
                  "ratio": list(RATIO[k]) if k in RATIO else None} for k, v in STATS.items()},
    "features": FEATURES, "weights": weights,
    "no_overall": NO_OVERALL,
    "scores": {g: {s: {"label": lab, "stats": ks} for s, (lab, ks) in subs.items()} for g, subs in SUBSCORES.items()},
    "opponent": {"elo_coef": round(elo_coef, 4), "mean_opp_elo": round(mean_opp)},
    "team_of_season": tots.to_dict(orient="records"),
    "bootstrap": None if big_rows is None else {"resamples": BOOT_N, "seed": BOOT_SEED, "interval": 90,
                                                 "unit": "match", "percentiles": list(BOOT_CI)},
    "big_games": None if big_rows is None else {
        "top_n": TOP_N, "min_minutes": MIN_BIG, "clubs": top,
        "peers": {g: sum(p in big_ok for p in pop[g]) for g in GROUPS},
        "matches": int(pm.game_id.nunique()),
        "through": {s: str(d) for s, d in pm.groupby("season").date.max().items()},
        # When each season's reports were downloaded, and how many of its played matches they cover,
        # so the page can say when the season in progress is behind the results.
        "fetched": (json.loads(fetched_file.read_text(encoding="utf-8")) if fetched_file.exists() else {}) if SRC == "fbref" else {},
        "coverage": {s: {"reports": int(pm[pm.season == s].game_id.nunique()), "played": int((m.season == s).sum())}
                     for s in sorted(m.season.unique())},
    },
    "extra_stats": extra_info if EXTRA else {},
    "selection": selection,
    "roles": {g: player_source.ROLE_LABEL[g] for g in GROUPS} if ROLE_BASED else None,
    "possession_adjusted": sorted(POSS),
    "validation": validation,
    "players": players,
}
# Stats the source has but the rating leaves out because they are not recorded in every season: in how many
# played matches each season has them (a match counts if any player has a figure).
NOT_RATED = {k: v for k, v in {"big_chances_created": "Big chances created", "big_chances_missed": "Big chances missed"}.items()
             if k not in STATS} if SRC == "sportmonks" else {}
result["not_rated"] = {k: {"label": lab, "recorded": {s: [int(g.groupby("game_id")[k].apply(lambda v: v.notna().any()).sum()),
                                                         int(g.game_id.nunique())] for s, g in pm.groupby("season")}}
                       for k, lab in NOT_RATED.items()}
if PREVIEW:
    PREVIEW_FILE.parent.mkdir(parents=True, exist_ok=True)
    # The preview's players carry Sportmonks IDs, so it also brings the stats rows and the leaderboards' ids in
    # those IDs; otherwise player pages would look for one id in the ratings and another in the rest.
    cols = list(pd.read_csv(DATA / "players_advanced.csv", nrows=0).columns)
    adv_out = adv.reindex(columns=["pid"] + cols).rename(columns={"pid": "id"})
    lb_ids = {s_: player_source.leaderboard_ids(pd.read_csv(DATA / f"players_{s_.replace('/', '-')}.csv"), s_, adv)
              for s_ in ["2024/25", "2025/26", "2026/27"]}
    PREVIEW_FILE.write_text(json.dumps({"PREVIEW": "Sportmonks figures, not published: local development only",
                                        "player_ratings": result,
                                        "advanced": json.loads(adv_out.to_json(orient="records")),
                                        "leaderboard_ids": lb_ids}, ensure_ascii=False), encoding="utf-8")
    print(f"PREVIEW written to {PREVIEW_FILE.relative_to(DATA.parent)} (local only, never deployed)")
else:
    app["player_ratings"] = result
    (DATA / "app_data.json").write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
    if SRC == "sportmonks":   # the copy CI keeps (see SNAPSHOT)
        SNAPSHOT.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
print(f"{player_source.LABEL[SRC]}: rated {len(players)} players with {MIN_RATED}+ minutes: "
      + ", ".join(f"{g} {len(pop[g])}" for g in GROUPS))
