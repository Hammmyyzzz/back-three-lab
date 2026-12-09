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
     Attacking output (goals, assists, shots) is scaled by exp(elo_coef * gap / 100) and a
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
"""
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score

DATA = Path(__file__).resolve().parents[1] / "data"
MIN_RATED = 900      # new-format minutes to be compared and rated
MIN_TRAIN = 600      # minutes in one season to be in the training sample (every pick has 740+)
TRAIN_SEASONS = ["2024/25", "2025/26"]
GROUPS = ["GK", "DF", "MF", "FW"]

# FBref club spellings -> the names used in matches.csv (same list as the web app's FBREF_TEAM).
FBREF_CLUB = {"Manchester City": "Man City", "Manchester Utd": "Man United", "Paris SG": "PSG",
              "Sabah FK": "Sabah", "Shakhtar D.": "Shakhtar Donetsk", "RB Salzburg": "Salzburg",
              "Red Star": "Red Star Belgrade", "FC Copenhagen": "Copenhagen", "FC Kairat": "Kairat Almaty",
              "Frankfurt": "Eintracht Frankfurt", "Pafos FC": "Pafos", "Union SG": "Union Saint-Gilloise"}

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
RATE = {"save_pct"}   # already a rate, not divided by minutes

app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
adv = pd.read_csv(DATA / "players_advanced.csv")
adv["club"] = adv.team.map(lambda t: FBREF_CLUB.get(t, t))
adv["np_goals"] = adv.goals - adv.penalties
adv["main"] = adv.position.fillna("").str[:2]
adv["alt"] = adv.position.fillna("").str[2:4]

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
assert not missing, f"FBref clubs with no matches: {sorted(missing)}"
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
        v = df[k]
        if adjust and adj:
            v = v * df.factor if direction > 0 else v / df.factor
        out[k] = v / nineties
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
picked = set(zip(tots.season, tots.fbref_name))
train = adv[adv.season.isin(TRAIN_SEASONS) & (adv.minutes >= MIN_TRAIN) & adv.main.isin(GROUPS)].copy()
not_in = [(s, n) for s, n in picked if not ((train.season == s) & (train.player == n)).any()]
assert not not_in, f"Team of the Season players missing from the training sample: {not_in}"
rates = per90(train, adjust=True)
rates["save_pct"] = train.save_pct
train["picked"] = [(s, p) in picked for s, p in zip(train.season, train.player)]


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


weights = {}
for g in GROUPS:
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
    w_all = fit(X, y)
    trained_better = np.mean([f["auc_trained"] for f in folds]) > np.mean([f["auc_equal"] for f in folds])
    use = w_all if trained_better else equal
    weights[g] = {
        "method": "trained" if trained_better else "equal",
        "trained": {k: round(float(v), 3) for k, v in zip(FEATURES[g], w_all)},
        "equal": {k: round(float(v), 3) for k, v in zip(FEATURES[g], equal)},
        "used": {k: round(float(v), 3) for k, v in zip(FEATURES[g], use)},
        "sample": int(len(rows)), "picks": int(y.sum()), "folds": folds,
    }
    print(f"{g}: {weights[g]['method']:7s} n={len(rows)} picks={int(y.sum())} "
          + " ".join(f"{f['test_season']} trained {f['auc_trained']} equal {f['auc_equal']}" for f in folds))

# ---------- 4. ratings over all new-format seasons ----------
counts = [k for k in STATS if k not in RATE] + ["saves", "shots_on_target_against"]
adj = adv.copy()
for k, (_, direction, a) in STATS.items():
    if a and k not in RATE:
        adj[k + "_adj"] = adj[k] * adj.factor if direction > 0 else adj[k] / adj.factor
agg = {k: "sum" for k in counts + [k + "_adj" for k, v in STATS.items() if v[2] and k not in RATE]}
agg.update({"minutes": "sum"})
adj["opp_x_min"] = adj.opp_elo * adj.minutes
agg["opp_x_min"] = "sum"
tot = adj.groupby("player").agg(agg)
# Position: the code listed in the player's busiest season.
busiest = adj.sort_values("minutes").groupby("player").tail(1).set_index("player")
tot["main"], tot["alt"] = busiest.main, busiest.alt
tot["clubs"] = adj.sort_values("season").groupby("player").club.agg(lambda s: list(dict.fromkeys(s)))
tot["seasons"] = adj.groupby("player").season.agg(lambda s: sorted(set(s)))
tot["opp_elo"] = tot.opp_x_min / tot.minutes
tot = tot[(tot.minutes >= MIN_RATED) & tot.main.isin(GROUPS)]
# A stat with no figure in any season (e.g. a keeper stat for an outfielder) stays missing.
present = adj.groupby("player")[counts].apply(lambda d: d.notna().any())
raw = pd.DataFrame(index=tot.index)
rated = pd.DataFrame(index=tot.index)
for k, (_, direction, a) in STATS.items():
    if k in RATE:
        continue
    has = present.loc[tot.index, k]
    raw[k] = (tot[k] / (tot.minutes / 90)).where(has)
    rated[k] = ((tot[k + "_adj"] if a else tot[k]) / (tot.minutes / 90)).where(has)
sp = (100 * tot.saves / tot.shots_on_target_against).where(tot.shots_on_target_against > 0)
raw["save_pct"] = rated["save_pct"] = sp

players = []
pop = {g: tot.index[tot.main == g] for g in GROUPS}
score_pop = {}
for g in GROUPS:   # composite scores of each position's own players, for the 0-100 scale
    P = pd.DataFrame({k: pct_against(rated.loc[pop[g], k], rated.loc[pop[g], k], STATS[k][1]) for k in FEATURES[g]})
    w = np.array([weights[g]["used"][k] for k in FEATURES[g]])
    score_pop[g] = (P[FEATURES[g]] / 100) @ w
for name, r in tot.iterrows():
    groups = {}
    for g in dict.fromkeys([r.main] + ([r.alt] if r.alt in GROUPS and r.alt != r.main else [])):
        pr = {k: pct_against(pd.Series([raw.at[name, k]]), raw.loc[pop[g], k], STATS[k][1])[0] for k in FEATURES[g]}
        pa = {k: pct_against(pd.Series([rated.at[name, k]]), rated.loc[pop[g], k], STATS[k][1])[0] for k in FEATURES[g]}
        rating = None
        if all(not math.isnan(v) for v in pa.values()):
            s = sum(weights[g]["used"][k] * pa[k] / 100 for k in FEATURES[g])
            rating = round(float(pct_against(pd.Series([s]), score_pop[g], 1)[0]), 1)
        groups[g] = {"pct": {k: None if math.isnan(v) else round(float(v), 1) for k, v in pr.items()}, "rating": rating}
    players.append({
        "player": name, "clubs": r.clubs, "seasons": r.seasons, "minutes": int(r.minutes),
        "main": r.main, "alt": r.alt if r.alt in GROUPS and r.alt != r.main else None,
        "opp_elo": round(float(r.opp_elo)),
        "per90": {k: None if pd.isna(raw.at[name, k]) else round(float(raw.at[name, k]), 3) for k in STATS},
        "groups": groups,
    })

app["player_ratings"] = {
    "min_minutes": MIN_RATED, "min_train_minutes": MIN_TRAIN, "train_seasons": TRAIN_SEASONS,
    "stats": {k: {"label": v[0], "lower_is_better": v[1] < 0, "opponent_adjusted": v[2]} for k, v in STATS.items()},
    "features": FEATURES, "weights": weights,
    "opponent": {"elo_coef": round(elo_coef, 4), "mean_opp_elo": round(mean_opp)},
    "team_of_season": tots.to_dict(orient="records"),
    "players": players,
}
(DATA / "app_data.json").write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
print(f"Rated {len(players)} players with {MIN_RATED}+ minutes: "
      + ", ".join(f"{g} {len(pop[g])}" for g in GROUPS))
