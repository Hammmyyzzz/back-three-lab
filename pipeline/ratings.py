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
weighted by JOB_WEIGHTS; a job is the mean of the percentiles it has a figure for), defensive and
passing-volume counts are possession-adjusted (the _padj columns), every count is opponent-adjusted per club-season,
top-8 matches count BIG_WEIGHT times, figures are pulled towards the role mean, or a player's own top-5 league
figures where he has them (league_prior.py; halfway at K_FULL weighted minutes),
450-899 minute players get a provisional rating and the current season is rated on its own (Scope), and nothing is fitted to the Team of the Season,
which is kept as a check (validation). Sportmonks' terms allow derived numbers only, so the output carries per-90s,
percentiles, ratings, ranges and roles, while each player's id, minutes and match counts come from FBref
(published_view): no raw Sportmonks count is written.
"""
import copy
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

import league_prior
import player_source
import rating_spec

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
# (CI), or once Sportmonks access has ended (fetch_sportmonks.py leaves player_source.SM_NO_ACCESS), keep the
# ratings last built from it (data/player_ratings.json, derived numbers only; `through` says how far they run, and
# the site shows it). update_local.ps1 rebuilds them after each matchday while access lasts.
SNAPSHOT = DATA / "player_ratings.json"
NO_ACCESS = player_source.SM_NO_ACCESS.exists()
if not PREVIEW and SRC == "sportmonks" and (NO_ACCESS or player_source.match_rows(SRC) is None):
    if not SNAPSHOT.exists():
        sys.exit("ratings: no Sportmonks per-match file and no data/player_ratings.json; run update_local.ps1")
    app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
    app["player_ratings"] = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    (DATA / "app_data.json").write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
    thru = (app["player_ratings"].get("through") or {}).get("label") or "an unknown matchday"
    if NO_ACCESS:
        print(f"WARNING: no Sportmonks access ({player_source.SM_NO_ACCESS.read_text(encoding='utf-8').strip()}); "
              f"keeping the player ratings through {thru}")
    print(f"ratings: kept the Sportmonks ratings built locally ({len(app['player_ratings']['players'])} players, "
          f"through {thru})")
    sys.exit(0)

# key, label, direction (+1 higher is better, -1 lower is better), opponent-adjusted
STATS = dict(rating_spec.BASE_STATS)
FEATURES = {
    "FW": ["np_goals", "assists", "shots_on_target", "shots", "fouled"],
    "MF": ["np_goals", "assists", "shots", "tackles_won", "interceptions", "fouled", "crosses"],
    "DF": ["tackles_won", "interceptions", "crosses", "assists", "np_goals", "fouls"],
    "GK": ["save_pct", "goals_against", "clean_sheets"],
}
# Rates, not divided by minutes: numerator and denominator counts.
RATIO = dict(rating_spec.BASE_RATIO)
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
    STATS.update(rating_spec.SM_STATS)
    RATIO.update(rating_spec.SM_RATIO)
    # Every count is opponent-adjusted (11 Dec 2026, the user: "all the stats"), the lower-is-better ones the other
    # way; rates (a share of what happened) are left as they are.
    STATS = {k: (lab, d, k not in RATIO) for k, (lab, d, _) in STATS.items()}
    # Role-based (10 Dec 2026): players are compared within the role they started in (player_source.line_roles), and
    # each role is rated on its jobs. A job (component) is the mean of its stats' percentiles; the rating is the mean
    # of the role's components, every component counting the same. Nothing is fitted to UEFA's Team of the Season:
    # it is kept as a check (section 3).
    GROUPS = list(player_source.ROLES)
    COMPONENTS = copy.deepcopy(rating_spec.COMPONENTS)
    # How much each job counts (the user's decisions of 11 Dec 2026, docs/PRESENTATION_SPEC.md rounds 1-3): a
    # centre-back's defending, duels and passing equal and team defence double; a full-back's five jobs equal; a
    # central midfielder's passing and defending double; a number 10's creating double; a striker's scoring double;
    # a winger's creating and scoring double; a keeper's shot stopping double.
    JOB_WEIGHTS = copy.deepcopy(rating_spec.JOB_WEIGHTS)
    # A role folded into another group (player_source.MERGED: too few players) is rated on that group's jobs.
    for g in player_source.MERGED:
        COMPONENTS.pop(g, None)
        JOB_WEIGHTS.pop(g, None)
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
        cw = JOB_WEIGHTS[g]
        for c, (_, ks) in comps.items():
            for k in ks:
                w[k] += cw[c] / sum(cw.values()) / len(ks)
        weights[g] = {"method": "components", "used": {k: round(v, 6) for k, v in w.items()},
                      "components": {c: round(cw[c] / sum(cw.values()), 6) for c in comps},
                      # rating_spec.FLEX: these two jobs trade weights when the second is his stronger
                      "flex": list(rating_spec.FLEX[g]) if g in rating_spec.FLEX else None,
                      # rating_spec.ALT_WEIGHTS: a second set of job weights; the better of the two sums counts
                      "alt": rating_spec.alt_weights(g), "alt_label": rating_spec.ALT_LABEL.get(g)}


def job_score(pa, g: str) -> float:
    """Role rating before scaling: the jobs' weighted sum, a job being the mean of the percentiles / 100 it has a
    figure for (chances created start in 2025/26); NaN if a job has none. Summed in order, the same for a player and
    his population (and in SQL), so ties never depend on float noise."""
    means = {}
    for c, (_, ks) in COMPONENTS[g].items():
        vals = [pa[k] for k in ks if not math.isnan(pa[k])]
        if not vals:
            return float("nan")
        part = 0.0
        for v in vals:
            part += v / 100
        means[c] = part / len(vals)
    w = rating_spec.flex_weights(g, weights[g]["components"], means)   # FLEX: the stronger output job counts double
    total = 0.0
    for c in COMPONENTS[g]:
        total += w[c] * means[c]
    alt = rating_spec.alt_weights(g)
    if alt:   # ALT_WEIGHTS: the better of the two ways to play the role
        other = 0.0
        for c in COMPONENTS[g]:
            other += alt[c] * means[c]
        total = max(total, other)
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

# ---------- 4. the match rows: clubs, opponents, top-8 matches and their weight ----------
# Big games: matches against each season's top 8 clubs by end-of-season Elo. Elo starts every club at 1500 in 2024/25,
# so kick-off ratings early that season say little; end-of-season Elo (Elo to date for the season in progress) is what
# strength of schedule uses too.
TOP_N, MIN_BIG = 8, 270
# The user's decisions of 11 Dec 2026 (docs/PRESENTATION_SPEC.md): every stat in a match against a top-8 club counts
# 1.5 times (BIG_WEIGHT); fewer minutes pull a player's rated figures towards his role's average, trusted halfway at
# K_FULL minutes; players with MIN_PROVISIONAL to MIN_RATED minutes get a provisional rating (player pages only),
# measured against the rated players without joining them; the season in progress has its own view from SEASON_MIN
# minutes, trusted halfway at SEASON_MIN.
BIG_WEIGHT, K_FULL, MIN_PROVISIONAL, SEASON_MIN = 1.5, 900, 450, 270
# Sample-size discount (the user, 16 Dec 2026): in the all-seasons ratings a player's role score is pulled towards the
# role's mean score by his CL minutes before it becomes a percentile, keeping minutes / SAMPLE_FULL of his distance
# from it, capped at all of it: players with SAMPLE_FULL+ minutes keep their whole score (900 keep 60%), so 1500+
# minute regulars are not outranked by a strong 900-minute sample. (A first version, m/(m+600), still discounted
# regulars and was replaced the same day.) The league prior pulls each figure towards his own league level, which a
# bigger halfway (K_FULL) alone could not offset. This season's view has none (0). Job scores are not discounted.
SAMPLE_FULL = 1500
CURRENT = max(m.season)
ranked = {}
for t in app["teams"]:
    ranked.setdefault(t["season"], []).append((t["elo_end"], t["team"]))
top = {s: [n for _, n in sorted(v, reverse=True)[:TOP_N]] for s, v in sorted(ranked.items())}
fetched_file = DATA / "players_matches_fetched.json"
pm = player_source.match_rows(SRC)
assert pm is not None, f"no per-match {player_source.LABEL[SRC]} rows"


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


pm = match_clubs(pm)
pm["np_goals"] = pm.goals - pm.penalties
# FBref's clean sheet, as its season totals count it: every keeper who played in a match his club
# did not concede in, substitutes included (Neuer 57 min + Urbig 33 min v Leverkusen both get one).
team_ga = pm.groupby(["game_id", "team"]).goals_against.transform(lambda s: s.sum(min_count=1))
pm["clean_sheets"] = np.where(pm.goals_against.notna(), (team_ga == 0).astype(float), np.nan)
pm["big"] = [o in top[s] for s, o in zip(pm.season, pm.opp)]
pm_played = pm[pm.minutes > 0].copy()
pm_played["factor"] = [math.exp(elo_coef * (club_opp[(s, c)] - mean_opp) / 100) for s, c in zip(pm_played.season, pm_played.team)]
pm_played["w"] = np.where(pm_played.big, BIG_WEIGHT, 1.0)
counts = list(dict.fromkeys([k for k in STATS if k not in RATE] + PARTS + [k + "_padj" for k in sorted(POSS)]
                            + list(SEASONAL.values())))
CNT = counts
PER90 = [k for k in STATS if k not in RATE]


def rated_col(k: str) -> np.ndarray:
    """A stat's rated count in every match row: possession-adjusted where it is, then opponent-adjusted (scaled up
    against stronger opponents, a lower-is-better count down), then weighted (top-8 matches 1.5 times)."""
    _, direction, a = STATS[k]
    v = pm_played[k + "_padj"] if k in POSS else pm_played[k]
    if a:
        v = v * pm_played.factor if direction > 0 else v / pm_played.factor
    return (v * pm_played.w).to_numpy(float)


for k in PER90:
    pm_played["r_" + k] = rated_col(k)
for c in ["minutes"] + PARTS + list(SEASONAL.values()):
    pm_played["w_" + c] = pm_played[c] * pm_played.w


def shrink(x, m, mu, k):
    """Fewer minutes pull a figure towards the role's average: trusted halfway at k (weighted) minutes."""
    return (m * x + k * mu) / (m + k)


def pct_sorted(values: np.ndarray, pop_sorted: np.ndarray, direction: int) -> np.ndarray:
    """pct_against for an array, against a population already multiplied by direction and sorted."""
    v = values * direction
    if not len(pop_sorted):
        return np.full(len(v), np.nan)
    out = 100 * (np.searchsorted(pop_sorted, v, "left") + np.searchsorted(pop_sorted, v, "right")) / 2 / len(pop_sorted)
    return np.where(np.isnan(values), np.nan, out)


def sorted_pop(series: pd.Series, direction: int) -> np.ndarray:
    return np.sort(series.dropna().to_numpy() * direction)


def sub_mean(vals: list) -> float:
    """A job's figure: the mean of its percentiles / 100 over the stats he has (summed in order, the same for a player
    and his population, so ties never depend on float noise)."""
    vals = [v for v in vals if not math.isnan(v)]
    total = 0.0
    for v in vals:
        total += v / 100
    return total / len(vals) if vals else float("nan")


def weighted_score(pa, g: str) -> float:
    """FBref (legacy): sum of weight x adjusted percentile / 100 in feature order (NaN if any is missing)."""
    return sum(weights[g]["used"][k] * pa[k] / 100 for k in FEATURES[g])


score_of = job_score if ROLE_BASED else weighted_score
BOOT_N, BOOT_SEED, BOOT_CI = 2000, 20261210, (5, 95)
boot_rng = np.random.default_rng(BOOT_SEED)


def rng_range(x: np.ndarray):
    x = x[~np.isnan(x)]
    if len(x) < BOOT_N * 0.9:     # too many resamples without a figure (e.g. no shots on target faced)
        return None
    lo, hi = np.percentile(x, BOOT_CI)
    return [round(float(lo), 3), round(float(hi), 3)]


def roles_of(rows: pd.DataFrame) -> pd.DataFrame:
    """Each player's role (where he started most minutes; level: the first in ROLES order) and a second role if it has
    a quarter of his minutes started."""
    started = rows[rows.role.notna()].groupby(["pid", "role"]).minutes.sum().unstack(fill_value=0)
    out = {}
    for pid_, r in started.iterrows():
        top_ = sorted((-r.get(g, 0), i, g) for i, g in enumerate(GROUPS) if r.get(g, 0) > 0)
        if not top_:
            continue
        alt = top_[1][2] if len(top_) > 1 and -top_[1][0] >= 0.25 * r.sum() else ""
        out[pid_] = (top_[0][2], alt)
    return pd.DataFrame.from_dict(out, orient="index", columns=["main", "alt"])


def role_shares(rows: pd.DataFrame) -> dict[str, dict[str, int]]:
    """The minutes behind each player's role: his share (whole per cent) of the minutes he started in each role, most
    first. A share, not the minutes: those come from Sportmonks line-ups, and its terms allow derived numbers only."""
    started = rows[rows.role.notna()].groupby(["pid", "role"]).minutes.sum().unstack(fill_value=0)
    out = {}
    for pid_, r in started.iterrows():
        r = r[r > 0]
        if r.sum() > 0:
            out[pid_] = {g: int(round(100 * v / r.sum())) for g, v in sorted(r.items(), key=lambda x: (-x[1], GROUPS.index(x[0])))}
    return out


class Scope:
    """One set of ratings: the match rows it uses, who is rated (min_minutes+), how strongly small samples are pulled
    to the average (k), and everyone else measured against those players without joining them (provisional)."""

    def __init__(self, rows: pd.DataFrame, min_minutes: int, k: float, min_measured: int | None = None,
                 league: pd.DataFrame | None = None, discount: float = 0, usual: pd.Series | None = None):
        self.rows, self.k, self.discount = rows, k, discount
        # A later-season stat needs SEASONAL_MIN of its own minutes, or the scope's minimum if lower (the season view's
        # 270: this season records them in every match, 16 Dec 2026).
        self.seasonal_min = min(SEASONAL_MIN, min_minutes)
        g = rows.groupby("pid")
        self.minutes = g.minutes.sum()
        self.matches = g.game_id.nunique()
        roles = roles_of(rows)
        self.share = role_shares(rows) if ROLE_BASED else {}
        self.main = roles.main.reindex(self.minutes.index).fillna("")
        self.alt = roles.alt.reindex(self.minutes.index).fillna("")
        if usual is not None:
            # His usual role (all seasons) as his second role when he started there at all in this scope and has no
            # other (16 Dec 2026, the user: Fermín López, AM over three seasons, started 3 of 4 this season in a
            # midfield three, so CM 79% / AM 21% and was missing from the attacking midfielders).
            started = rows[rows.role.notna()].groupby(["pid", "role"]).minutes.sum()
            for p_ in self.minutes.index:
                u = usual.get(p_, "")
                if (not self.alt[p_] and u in GROUPS and u != self.main[p_] and self.main[p_]
                        and started.get((p_, u), 0) > 0):
                    self.alt[p_] = u
        sums = g[counts + ["w_minutes"] + ["r_" + k_ for k_ in PER90] + ["w_" + c for c in PARTS + list(SEASONAL.values())]].sum(min_count=1)
        present = g[counts].apply(lambda d: d.notna().any())
        self.raw, self.rated, self.wmin = pd.DataFrame(index=sums.index), pd.DataFrame(index=sums.index), pd.DataFrame(index=sums.index)
        for k_ in PER90:
            has = present[k_]
            mins, wmins = (sums[SEASONAL[k_]], sums["w_" + SEASONAL[k_]]) if k_ in SEASONAL else (self.minutes, sums.w_minutes)
            if k_ in SEASONAL:
                has = has & (mins >= self.seasonal_min)
            self.raw[k_] = (sums[k_] / (mins / 90)).where(has)
            self.rated[k_] = (sums["r_" + k_] / (wmins / 90)).where(has)
            self.wmin[k_] = wmins
        for k_ in RATE:
            num, den = RATIO[k_]
            self.raw[k_] = (100 * sums[num] / sums[den]).where(sums[den] > 0)
            self.rated[k_] = (100 * sums["w_" + num] / sums["w_" + den]).where(sums["w_" + den] > 0)
            self.wmin[k_] = sums.w_minutes
        # Rounded to 9 places so that equal figures (teammates' team defence) stay equal whatever the summing order.
        self.raw, self.rated = self.raw.round(9), self.rated.round(9)
        self.present = present
        ok = self.minutes >= min_minutes
        self.ids = self.minutes.index[ok & self.main.isin(GROUPS)]
        self.measured = self.minutes.index[(self.minutes >= (min_measured or min_minutes)) & ~ok & self.main.isin(GROUPS)]
        self.pop = {g_: self.ids[self.main[self.ids] == g_] for g_ in GROUPS}
        # Each role's figures pulled towards that role's average (of its rated players), for everyone in the scope.
        self.mu = {g_: {k_: float(self.rated.loc[self.pop[g_], k_].mean()) for k_ in FEATURES[g_]} for g_ in GROUPS}
        # What each figure is pulled towards: the role's average, or for a player with top-5 league matches his own
        # league figure on the CL scale (league_prior.py; the user, 15 Dec 2026).
        self.target = league_prior.targets(league if league is not None else pd.DataFrame(columns=league_prior.COLUMNS),
                                           self.mu, sums.index)
        self.adj = {g_: pd.DataFrame({k_: shrink(self.rated[k_], self.wmin[k_], self.target[g_][k_], k) for k_ in FEATURES[g_]}).round(9)
                    for g_ in GROUPS}
        self.pop_raw = {(g_, k_): sorted_pop(self.raw.loc[self.pop[g_], k_], STATS[k_][1]) for g_ in GROUPS for k_ in STATS}
        self.pop_adj = {(g_, k_): sorted_pop(self.adj[g_].loc[self.pop[g_], k_], STATS[k_][1]) for g_ in GROUPS for k_ in FEATURES[g_]}
        self.score_pop, self.sub_pop, self.score_mu = {}, {}, {}
        for g_ in GROUPS:
            P = pd.DataFrame({k_: pct_against(self.adj[g_].loc[self.pop[g_], k_], self.adj[g_].loc[self.pop[g_], k_], STATS[k_][1])
                              for k_ in FEATURES[g_]})
            self.score_pop[g_] = P.apply(lambda r: score_of(r, g_), axis=1)
            if ROLE_BASED and discount:
                self.score_mu[g_] = float(self.score_pop[g_].mean())
                self.score_pop[g_] = self.discounted(self.score_pop[g_], self.minutes.reindex(self.score_pop[g_].index), g_)
            for s_, (_, ks) in SUBSCORES.get(g_, {}).items():
                self.sub_pop[(g_, s_)] = P[ks].apply(lambda r: sub_mean(r.tolist()), axis=1)
        self.pop_score = {g_: np.sort(self.score_pop[g_].dropna().to_numpy()) for g_ in GROUPS}
        self.pop_sub = {key: np.sort(v.dropna().to_numpy()) for key, v in self.sub_pop.items()}
        self.by_player = dict(tuple(rows.groupby("pid")))

    def discounted(self, score, minutes, g: str):
        """The sample-size discount (SAMPLE_FULL): the score pulled towards the role's mean score by his minutes. The
        same order of operations as sql/50_ratings.sql, so the two agree."""
        if not self.discount:
            return score
        mu = self.score_mu[g]
        kept = np.minimum(1.0, minutes / self.discount)
        return mu + (score - mu) * kept

    def groups_of(self, p: str) -> list[str]:
        return list(dict.fromkeys([self.main[p]] + ([self.alt[p]] if self.alt[p] in GROUPS and self.alt[p] != self.main[p] else [])))

    def group(self, p: str, g: str) -> dict:
        """His figures in role g: every stat's percentile and place among the role's rated players (raw per 90s),
        the rating, and the job scores."""
        pr, rank = {}, {}
        for k_ in FEATURES[g] + [x for x in STATS if x not in FEATURES[g]]:
            v = self.raw.at[p, k_]
            pr[k_] = pct_against(pd.Series([v]), self.raw.loc[self.pop[g], k_], STATS[k_][1])[0]
            pop_ = self.raw.loc[self.pop[g], k_].dropna() * STATS[k_][1]
            rank[k_] = None if pd.isna(v) else int((pop_ > v * STATS[k_][1]).sum() + 1)
        pa = {k_: pct_against(pd.Series([self.adj[g].at[p, k_]]), self.adj[g].loc[self.pop[g], k_], STATS[k_][1])[0]
              for k_ in FEATURES[g]}
        rating = None
        if g not in NO_OVERALL and (ROLE_BASED or all(not math.isnan(v) for v in pa.values())):
            sc = score_of(pa, g)
            if ROLE_BASED:
                sc = self.discounted(sc, float(self.minutes[p]), g)
            if not math.isnan(sc):
                rating = round(float(pct_against(pd.Series([sc]), self.score_pop[g], 1)[0]), 1)
        out = {"pct": {k_: None if math.isnan(v) else round(float(v), 1) for k_, v in pr.items()},
               "rank": rank, "rating": rating}
        if g in SUBSCORES:
            out["scores"] = {}
            for s_, (_, ks) in SUBSCORES[g].items():
                vals = [pa[k_] for k_ in ks]
                gap = all(math.isnan(v) for v in vals) if ROLE_BASED else any(math.isnan(v) for v in vals)
                out["scores"][s_] = None if gap else round(float(pct_against(pd.Series([sub_mean(vals)]), self.sub_pop[(g, s_)], 1)[0]), 1)
        return out

    def boot(self, p: str, groups_of: list[str], rows: pd.DataFrame | None = None, present=None, peers=None, rating=True):
        """90% ranges from resampling his matches with replacement (as many as he played), 2,000 times: every per 90
        (unweighted, as shown), its percentile, and the rating and job scores recomputed in full for each resample
        (weighted, adjusted and pulled to the average as the rating is)."""
        rows = self.by_player[p] if rows is None else rows
        present = self.raw.loc[p].notna() if present is None else present
        M = len(rows)
        W = boot_rng.multinomial(M, np.full(M, 1 / M), size=BOOT_N).astype(float)   # B x M match weights
        mins = W @ rows.minutes.to_numpy(float)
        C = np.nan_to_num(rows[CNT].to_numpy(float))
        tot_b = W @ C
        with np.errstate(divide="ignore", invalid="ignore"):
            p90 = tot_b / mins[:, None] * 90
            sample = {k_: p90[:, CNT.index(k_)] for k_ in PER90}
            for k_ in RATE:
                sample[k_] = np.where(tot_b[:, CNT.index(RATIO[k_][1])] > 0,
                                      100 * tot_b[:, CNT.index(RATIO[k_][0])] / tot_b[:, CNT.index(RATIO[k_][1])], np.nan)
            for k_, m_ in SEASONAL.items():   # per 90 of the minutes in matches that record it
                sm_ = tot_b[:, CNT.index(m_)]
                sample[k_] = np.where(sm_ > 0, tot_b[:, CNT.index(k_)] / sm_ * 90, np.nan)
        sample = {k_: (v if present.get(k_, False) else np.full(BOOT_N, np.nan)) for k_, v in sample.items()}
        out = {"matches": int(M), "per90": {k_: rng_range(v) for k_, v in sample.items()}, "pct": {}, "rating": {}}
        if rating:
            wm = W @ rows.w_minutes.to_numpy(float)
            with np.errstate(divide="ignore", invalid="ignore"):
                adj_b = {}
                for k_ in PER90:
                    den = (W @ rows["w_" + SEASONAL[k_]].to_numpy(float)) if k_ in SEASONAL else wm
                    adj_b[k_] = ((W @ np.nan_to_num(rows["r_" + k_].to_numpy(float))) / den * 90, den)
                for k_ in RATE:
                    num, den = RATIO[k_]
                    d = W @ np.nan_to_num(rows["w_" + den].to_numpy(float))
                    adj_b[k_] = (np.where(d > 0, 100 * (W @ np.nan_to_num(rows["w_" + num].to_numpy(float))) / d, np.nan), wm)
        for g in groups_of:
            out["pct"][g] = {}
            for k_ in FEATURES[g]:
                r = out["per90"][k_]
                ref = peers[(g, k_)] if peers is not None else self.pop_raw[(g, k_)]
                if r is None or not len(ref):
                    out["pct"][g][k_] = None
                    continue
                a, b = pct_sorted(np.array(r), ref, STATS[k_][1])
                out["pct"][g][k_] = [round(float(min(a, b)), 1), round(float(max(a, b)), 1)]
            if not rating:
                continue
            P = []
            for k_ in FEATURES[g]:
                v, den = adj_b[k_]
                v = shrink(v, den, self.target[g][k_].get(p, self.mu[g][k_]), self.k) if present.get(k_, False) else np.full(BOOT_N, np.nan)
                if k_ in SEASONAL:
                    v = np.where(W @ rows[SEASONAL[k_]].to_numpy(float) >= self.seasonal_min, v, np.nan) if present.get(k_, False) else v
                P.append(pct_sorted(v, self.pop_adj[(g, k_)], STATS[k_][1]))
            P = np.vstack(P).T
            if ROLE_BASED:   # job_score for every resample: a job's mean over the figures it has
                score = np.zeros(BOOT_N)
                with np.errstate(invalid="ignore"), warnings.catch_warnings():
                    warnings.simplefilter("ignore", RuntimeWarning)
                    Jb = {c: np.nanmean(P[:, [FEATURES[g].index(k_) for k_ in ks]] / 100, axis=1) for c, (_, ks) in COMPONENTS[g].items()}
                    wb = {c: np.full(BOOT_N, weights[g]["components"][c]) for c in COMPONENTS[g]}
                    if g in rating_spec.FLEX:   # per resample, as job_score does for the player
                        a_, b_ = rating_spec.FLEX[g]
                        swap = Jb[b_] > Jb[a_]
                        wb[a_], wb[b_] = np.where(swap, wb[b_], wb[a_]), np.where(swap, wb[a_], wb[b_])
                    for c in COMPONENTS[g]:
                        score += wb[c] * Jb[c]
                    alt = rating_spec.alt_weights(g)
                    if alt:   # as job_score: the better of the two sums, per resample
                        other = np.zeros(BOOT_N)
                        for c in COMPONENTS[g]:
                            other += alt[c] * Jb[c]
                        score = np.maximum(score, other)
            else:
                w = np.array([weights[g]["used"][k_] for k_ in FEATURES[g]])
                score = (P / 100) @ w
            if ROLE_BASED:
                score = self.discounted(score, mins, g)
            out["rating"][g] = None if g in NO_OVERALL else rng_range(pct_sorted(score, self.pop_score[g], 1))
            if g in SUBSCORES:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", RuntimeWarning)
                    out.setdefault("scores", {})[g] = {
                        s_: rng_range(pct_sorted(np.nanmean(P[:, [FEATURES[g].index(k_) for k_ in ks]] / 100, axis=1)
                                                 if ROLE_BASED else (P[:, [FEATURES[g].index(k_) for k_ in ks]] / 100).mean(axis=1),
                                                 self.pop_sub[(g, s_)], 1))
                        for s_, (_, ks) in SUBSCORES[g].items()}
        return out

    def headline(self, groups: dict) -> str:
        """The role he rates best in (each role he has a quarter of his minutes started in); level: his main role."""
        best = max(groups, key=lambda g: (groups[g]["rating"] if groups[g]["rating"] is not None else -1, g == list(groups)[0]))
        return best


# League prior (league_prior.py): all three seasons' league matches for the full ratings, this season's for this season's.
LEAGUE_PRIOR = league_prior.available()
if ROLE_BASED and not LEAGUE_PRIOR:
    print("WARNING: no top-5 league files (data/sportmonks/leagues/); ratings pulled towards role averages only")
league_rel = {"all": league_prior.relative() if ROLE_BASED else None,
              "season": league_prior.relative(CURRENT) if ROLE_BASED else None}
full = Scope(pm_played, MIN_RATED, K_FULL, MIN_PROVISIONAL, league=league_rel["all"], discount=SAMPLE_FULL)
season_scope = Scope(pm_played[pm_played.season == CURRENT], SEASON_MIN, SEASON_MIN, league=league_rel["season"],
                     usual=full.main)
if ROLE_BASED and LEAGUE_PRIOR:
    print(f"League prior: {league_rel['all'].pid.nunique()} players with top-5 league figures "
          f"({len(set(league_rel['all'].pid) & set(full.ids))} of {len(full.ids)} rated); this season "
          f"{len(set(league_rel['season'].pid) & set(season_scope.ids))} of {len(season_scope.ids)}")
# Who is pulled towards his own league figures (shown on his player page), per scope.
with_league = {sc: set(r.pid) if r is not None else set() for sc, r in league_rel.items()}
pop = full.pop
if ROLE_BASED:   # every role group needs player_source.MIN_GROUP players, or it is folded in (player_source.MERGED)
    small = {(where, g): len(sc.pop[g]) for where, sc in (("all seasons", full), (CURRENT, season_scope)) for g in GROUPS
             if len(sc.pop[g]) < player_source.MIN_GROUP and g not in player_source.SMALL_OK}
    if small:
        sys.exit(f"ratings: role groups under {player_source.MIN_GROUP} players: {small}; "
                 "fold them into their nearest group in player_source.MERGED")
tot = pd.DataFrame({"minutes": full.minutes, "main": full.main, "alt": full.alt}).loc[full.ids]
raw = full.raw.loc[full.ids]
label = adv.groupby("pid").player.first()
clubs_of = adv.sort_values("season", kind="stable").groupby("pid").club.agg(lambda s: list(dict.fromkeys(s)))
seasons_of = adv.groupby("pid").season.agg(lambda s: sorted(set(s)))
opp_of = (adv.opp_elo * adv.minutes).groupby(adv.pid).sum() / adv.groupby("pid").minutes.sum()
mins_adv = adv.groupby("pid").minutes.sum()
off = [p_ for p_ in full.minutes.index if abs(full.minutes[p_] - mins_adv.get(p_, 0)) >= 1]
assert not off, f"match rows and season totals disagree on minutes for {len(off)} players, e.g. {off[:3]}"

# Check the match reports add up to the season totals (complete seasons must match exactly).
chk = [c for c in ["minutes", "goals", "assists", "shots", "tackles_won", "interceptions", "fouls", "fouled", "crosses", "saves", "clean_sheets"] if c in pm and c in adv]
msum = pm.groupby(["season", "pid"])[chk].sum(min_count=1)
ssum = adv.groupby(["season", "pid"])[chk].sum(min_count=1)
both = msum.merge(ssum, left_index=True, right_index=True, how="inner", suffixes=("_m", "_s"))
for s in sorted(both.index.get_level_values(0).unique()):
    b = both.loc[s]
    diff = {c: int(((b[c + "_m"].fillna(0) - b[c + "_s"].fillna(0)).abs() > 0).sum()) for c in chk}
    diff = {c: n for c, n in diff.items() if n}
    print(f"Match reports vs season totals {s}: {len(b)} players, " + (f"differ on {diff}" if diff else "all agree"))

# ---------- 5. big games: raw per 90 against top-8 opponents (Compare's top-8 column) ----------
big_rows = pm_played[pm_played.big]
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
by_player_big = dict(tuple(big_rows.groupby("pid")))


def big_for(name: str):
    """Raw per-90 against top-8 opponents, with percentiles among the same role's rated players who have MIN_BIG+
    such minutes. Zeros if he never faced one."""
    if name not in big_tot.index:
        return {"minutes": 0, "matches": 0, "per90": {k: None for k in STATS}, "pct": {}}
    pct = {}
    if name in big_ok:
        for g in full.groups_of(name):
            peers = [p for p in pop[g] if p in big_ok]
            pct[g] = {k: (None if math.isnan(v := pct_against(pd.Series([big_raw.at[name, k]]), big_raw.loc[peers, k], STATS[k][1])[0])
                          else round(float(v), 1)) for k in FEATURES[g]}
    return {"minutes": int(big_tot.at[name, "minutes"]), "matches": int(big_tot.at[name, "game_id"]),
            "per90": {k: None if pd.isna(big_raw.at[name, k]) else round(float(big_raw.at[name, k]), 3) for k in STATS},
            "pct": pct}


def ci_for(name: str) -> tuple:
    gs = full.groups_of(name)
    ci = full.boot(name, gs)
    big_ci = None
    if name in by_player_big:
        peers = {(g, k): sorted_pop(big_raw.loc[[p for p in pop[g] if p in big_ok], k], STATS[k][1])
                 for g in gs for k in FEATURES[g]} if name in big_ok else None
        b = full.boot(name, gs if peers else [], by_player_big[name], big_raw.loc[name].notna(), peers, rating=False)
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

# Role fit (31 Dec 2026, the user): his rating in each other outfield role, from his own matches, measured against that
# role's rated players exactly as a second role is (figures pulled towards that role's targets, the same discount). He
# has not played there: it says how his numbers would rank in that group, not how he would play the position. Not for
# goalkeepers, nor outfield players as goalkeepers.
def role_fit(sc, p: str, own: list[str]) -> dict | None:
    if not ROLE_BASED or sc.main[p] == "GK":
        return None
    out = {g: sc.group(p, g)["rating"] for g in GROUPS if g != "GK" and g not in own}
    return {g: v for g, v in out.items() if v is not None} or None


players = []
for name in sorted(full.ids, key=lambda i: (label[i], i)):   # name: the pid
    groups = {g: full.group(name, g) for g in full.groups_of(name)}
    ci, big_ci = ci_for(name)
    big = big_for(name)
    big["ci"] = big_ci
    players.append({
        "id": name, "player": label[name], "clubs": clubs_of[name], "seasons": seasons_of[name],
        "minutes": int(full.minutes[name]),
        "main": full.main[name], "alt": full.alt[name] if full.alt[name] in GROUPS and full.alt[name] != full.main[name] else None,
        "headline": full.headline(groups),
        "role_share": full.share.get(name),
        "opp_elo": round(float(opp_of[name])),
        "per90": {k: None if pd.isna(raw.at[name, k]) else round(float(raw.at[name, k]), 3) for k in STATS},
        "groups": groups,
        "ci": ci,
        "big": big,
        "extra": extra_of.get(name) if EXTRA else None,
        "league_prior": name in with_league["all"],
        "fit": role_fit(full, name, list(groups)),
    })

# Provisional ratings (player pages only): MIN_PROVISIONAL to MIN_RATED minutes, measured in his main role against the
# rated players, who do not move.
provisional = []
for name in sorted(full.measured, key=lambda i: (label[i], i)):
    g = full.main[name]
    grp = full.group(name, g)
    ci = full.boot(name, [g])
    provisional.append({"id": name, "player": label[name], "clubs": clubs_of[name], "minutes": int(full.minutes[name]),
                        "main": g, "role_share": full.share.get(name), "rating": grp["rating"], "range": ci["rating"].get(g),
                        "per90": {k: None if pd.isna(full.raw.at[name, k]) else round(float(full.raw.at[name, k]), 3) for k in STATS},
                        "groups": {g: grp}, "ci": ci, "league_prior": name in with_league["all"]})

# This season: the season in progress on its own, SEASON_MIN+ minutes, pulled halfway at SEASON_MIN.
season_players = []
# His clubs this season (FBref's, in order), for the This season list.
clubs_now = (adv[adv.season == CURRENT].sort_values("season", kind="stable").groupby("pid").club
             .agg(lambda s: list(dict.fromkeys(s))))
for name in sorted(season_scope.ids, key=lambda i: (label[i], i)):
    groups = {g: season_scope.group(name, g) for g in season_scope.groups_of(name)}
    season_players.append({
        "id": name, "player": label[name], "clubs": clubs_now.get(name, clubs_of.get(name, [])),
        "minutes": int(season_scope.minutes[name]),
        "main": season_scope.main[name],
        "alt": season_scope.alt[name] if season_scope.alt[name] in GROUPS and season_scope.alt[name] != season_scope.main[name] else None,
        "headline": season_scope.headline(groups),
        "role_share": season_scope.share.get(name),
        "league_prior": name in with_league["season"],
        "per90": {k: None if pd.isna(season_scope.raw.at[name, k]) else round(float(season_scope.raw.at[name, k]), 3) for k in STATS},
        "groups": groups,
        "ci": season_scope.boot(name, season_scope.groups_of(name)),
    })

def published_view(players: list[dict], provisional: list[dict], season_players: list[dict]) -> dict:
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
    for p_ in provisional:
        fid = ids[p_["id"]]
        mn, n = every.get(fid, (None, None))
        p_["id"], p_["minutes"] = fid, mn
        p_["ci"]["matches"] = n
    now = sample(fbm[fbm.season == CURRENT])
    # This season's minutes and matches: UEFA's official figures (data/players_uefa_stats.csv, frozen as last
    # published, which runs a matchday past FBref's file; 16 Dec 2026, the user: Huijsen showed 225 of his 315
    # minutes), FBref's where UEFA has no row for him.
    if player_source.uefa_available(CURRENT):
        u = player_source.uefa_season_stats(CURRENT).groupby("pid")[["minutes", "games"]].sum()
        now.update({i: (int(r.minutes), int(r.games)) for i, r in u.iterrows()})
    for p_ in season_players:
        fid = ids[p_["id"]]
        mn, n = now.get(fid, (None, None))
        p_["id"], p_["minutes"] = fid, mn
        p_["ci"]["matches"] = n
    missing = sorted(p_["player"] for p_ in players if p_["minutes"] is None)
    print(f"published view: {len(players)} players with FBref ids, minutes and match counts"
          + (f"; no FBref row (shown without minutes): {missing}" if missing else ""))
    return {"minutes": "FBref", "through": {s_: str(d) for s_, d in fbm.groupby("season").date.max().items()},
            "no_fbref": missing}


samples = published_view(players, provisional, season_players) if SRC == "sportmonks" and not PREVIEW else None

# How far the ratings run: the last round of the season in progress whose every match is in the match rows. The site
# shows "Player ratings through <label>"; a kept snapshot (no Sportmonks access) carries it unchanged.
KO_LABEL = {"Round of 16": "the round of 16", "Quarterfinals": "the quarter-finals", "Semifinals": "the semi-finals",
            "Final": "the final"}


def through_round() -> dict | None:
    have = {(str(d), h, a) for d, h, a in zip(pm.date, pm.home_team, pm.away_team)}
    cur = m[m.season == CURRENT].assign(key=lambda d: list(zip(d.date.astype(str), d.home, d.away)))
    done = [(g.date.max(), ph, rd) for (ph, rd), g in cur.groupby(["phase", "round"]) if g.key.isin(have).all()]
    if not done:
        return None
    _, ph, rd = max(done)
    # Play-off legs are rounds of their own ("Matchday 1", "Matchday 2"); later rounds hold both legs.
    lab = (rd if ph == "League" else f"the knockout play-off {'first' if rd.endswith('1') else 'second'} legs"
           if ph == "Playoffs" else KO_LABEL.get(rd, rd))
    return {"season": CURRENT, "phase": ph, "round": rd, "label": lab}


through = through_round()
result = {
    "source": player_source.LABEL[SRC],
    # The last complete round of the season in progress the ratings include ("Matchday 6"): shown on every ratings page.
    "through": through,
    # Where each player's minutes and match counts come from (FBref, under Sportmonks' terms), and how far they run.
    "samples": samples,
    "min_minutes": MIN_RATED, "min_train_minutes": MIN_TRAIN, "train_seasons": TRAIN_SEASONS,
    # Weighting (docs/PRESENTATION_SPEC.md): top-8 matches count big_weight times; rated figures pulled towards the
    # role's average, trusted halfway at halfway_minutes (weighted minutes).
    "big_weight": BIG_WEIGHT, "halfway_minutes": K_FULL,
    # Sample-size discount (all seasons; none this season): the role score keeps minutes / this (at most all) of
    # its distance from the role's mean score before it becomes a percentile.
    "sample_full_minutes": SAMPLE_FULL if ROLE_BASED else 0,
    # A player with top-5 league matches is pulled towards his own league figure on the CL scale instead of the role's
    # average (league_prior.py; the user, 15 Dec 2026; the held-out test it was kept on in `test`).
    "league_prior": {"used": bool(ROLE_BASED and LEAGUE_PRIOR), "halfway_minutes": league_prior.K_LEAGUE,
                     "leagues": list(league_prior.LR.NAMES.values()), "credit": league_prior.LR.CREDIT,
                     "test": {"method": "CL matches split at random in halves, 30 splits; Spearman between the rating "
                                        "from one half and the role-average rating from the other",
                              "before": 0.357, "after": 0.439, "splits_better": 30, "splits": 30},
                     # each league's counts scaled by its strength (Opta; league_prior.league_strength)
                     "strength": {"source": league_prior.OPTA_SOURCE,
                                  "leagues": {league_prior.LR.NAMES[lg]: {"opta": v, "factor": round(league_prior.league_strength()[lg], 3)}
                                              for lg, v in league_prior.OPTA_LEAGUE.items()},
                                  "test": league_prior.STRENGTH_TEST}},
    "pop_size": {g: int(len(pop[g])) for g in GROUPS},
    "stats": {k: {"label": v[0], "lower_is_better": v[1] < 0, "opponent_adjusted": v[2], "possession_adjusted": k in POSS,
                  # per 90 of the minutes in matches that record it, from the first season that does (2025/26)
                  "recorded_from": (sorted(adv.season[adv[k].notna()].unique())[0] if k in SEASONAL else None),
                  "ratio": list(RATIO[k]) if k in RATIO else None} for k, v in STATS.items()},
    "features": FEATURES, "weights": weights,
    "no_overall": NO_OVERALL,
    "scores": {g: {s: {"label": lab, "stats": ks} for s, (lab, ks) in subs.items()} for g, subs in SUBSCORES.items()},
    "opponent": {"elo_coef": round(elo_coef, 4), "mean_opp_elo": round(mean_opp)},
    "team_of_season": tots.to_dict(orient="records"),
    "bootstrap": {"resamples": BOOT_N, "seed": BOOT_SEED, "interval": 90,
                                                 "unit": "match", "percentiles": list(BOOT_CI)},
    "big_games": {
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
    "provisional": {"min_minutes": MIN_PROVISIONAL, "players": provisional},
    "season": {"season": CURRENT, "min_minutes": SEASON_MIN, "halfway_minutes": SEASON_MIN,
               "pop_size": {g: int(len(season_scope.pop[g])) for g in GROUPS}, "players": season_players},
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
print(f"{player_source.LABEL[SRC]}: rated {len(players)} players with {MIN_RATED}+ minutes ({len(provisional)} provisional, {len(season_players)} this season): "
      + ", ".join(f"{g} {len(pop[g])}" for g in GROUPS))
