"""Goals model for Back Three Lab: built and tested walk-forward.

For every matchday from 2025/26 on, each candidate model is fitted only on
matches played BEFORE that day, then predicts that day's goals. Nothing is
scored on data it has seen. 2025/26 is used to choose settings; 2026/27 is a
held-out check of the chosen model.

Candidate features (each kept only if it improves out-of-sample accuracy):
  * team attack and defence strengths (ridge-penalised Poisson regression)
  * home advantage, switched off at neutral venues (the final)
  * time decay: recent matches count more
  * Elo gap before kick-off
  * country strength: how clubs from the same league have done (helps newcomers)
  * head-to-head: goal difference in earlier meetings of the same two clubs
  * old-format record: a club's goals for/against per game in 2021/22-2023/24
  * Dixon-Coles adjustment for low scores (0-0, 1-0, 0-1, 1-1)

Writes data/predictor.json (model parameters + test report) for the app.
"""
import json
import math
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import minimize_scalar
from scipy.stats import poisson
from sklearn.linear_model import PoissonRegressor

warnings.filterwarnings("ignore")
ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"

m = pd.read_csv(DATA / "matches.csv").sort_values("date", kind="stable").reset_index(drop=True)
old = pd.read_csv(DATA / "matches_old_format.csv")
m["neutral"] = ((m["round"] == "Final")).astype(int)
m["dt"] = pd.to_datetime(m.date)

# ---------- Elo before each match (finals neutral) ----------
K, HOME_ADV = 32, 60
elo, pre_h, pre_a = {}, [], []
for r in m.itertuples():
    eh, ea = elo.get(r.home, 1500.0), elo.get(r.away, 1500.0)
    pre_h.append(eh); pre_a.append(ea)
    adv = 0 if r.neutral else HOME_ADV
    exp_h = 1 / (1 + 10 ** ((ea - eh - adv) / 400))
    s = 1.0 if r.home_goals > r.away_goals else 0.0 if r.home_goals < r.away_goals else 0.5
    mg = abs(r.home_goals - r.away_goals)
    d = K * ((math.log(mg + 1) + 1) if mg else 1) * (s - exp_h)
    elo[r.home], elo[r.away] = eh + d, ea - d
m["elo_h"], m["elo_a"] = pre_h, pre_a

# ---------- Pre-match head-to-head and form, from earlier matches only ----------
meet, last = {}, {}
h2h_h, form_h, form_a = [], [], []
for r in m.itertuples():
    key = tuple(sorted([r.home, r.away]))
    prior = meet.get(key, [])
    # average goal difference from the home side's point of view in earlier meetings
    h2h_h.append(float(np.mean([(g if t == r.home else -g) for t, g in prior])) if prior else 0.0)
    for side, lst in ((r.home, form_h), (r.away, form_a)):
        hist = last.get(side, [])[-5:]
        lst.append(float(np.mean(hist)) if hist else 0.0)
    meet.setdefault(key, []).append((r.home, r.home_goals - r.away_goals))
    last.setdefault(r.home, []).append(r.home_goals - r.away_goals)
    last.setdefault(r.away, []).append(r.away_goals - r.home_goals)
m["h2h_h"], m["form_h"], m["form_a"] = h2h_h, form_h, form_a

# ---------- Old-format record per club (goals for/against per game, shrunk) ----------
o_rows = pd.concat([
    pd.DataFrame({"team": old.home, "gf": old.home_goals, "ga": old.away_goals}),
    pd.DataFrame({"team": old.away, "gf": old.away_goals, "ga": old.home_goals})])
avg_g = o_rows.gf.mean()
og = o_rows.groupby("team").agg(n=("gf", "size"), gf=("gf", "sum"), ga=("ga", "sum"))
SHRINK = 10  # pseudo-matches at the average
old_att = ((og.gf + SHRINK * avg_g) / (og.n + SHRINK) / avg_g).apply(np.log).to_dict()
old_def = ((og.ga + SHRINK * avg_g) / (og.n + SHRINK) / avg_g).apply(np.log).to_dict()

country = {**dict(zip(m.home, m.home_country)), **dict(zip(m.away, m.away_country))}
country = {t: ("FRA" if c == "MCO" else c) for t, c in country.items()}


def long_rows(df):
    """Two rows per match: goals for the home side, goals for the away side."""
    h = pd.DataFrame({"team": df.home, "opp": df.away, "home": 1 - df.neutral, "goals": df.home_goals,
                      "elo": (df.elo_h - df.elo_a) / 100, "h2h": df.h2h_h, "form": df.form_h - df.form_a,
                      "dt": df.dt, "idx": df.index})
    a = pd.DataFrame({"team": df.away, "opp": df.home, "home": 0, "goals": df.away_goals,
                      "elo": (df.elo_a - df.elo_h) / 100, "h2h": -df.h2h_h, "form": df.form_a - df.form_h,
                      "dt": df.dt, "idx": df.index})
    return pd.concat([h, a], ignore_index=True)


def country_strength(train_long):
    """Mean goals for minus against per game by club country, from training rows only."""
    t = train_long.assign(c=train_long.team.map(country), oc=train_long.opp.map(country))
    gf = t.groupby("c").goals.mean()
    ga = t.groupby("oc").goals.mean()
    base = t.goals.mean()
    n = t.groupby("c").size()
    w = n / (n + 30)
    return ((gf - ga).fillna(0) * w).to_dict(), base


def h2h_feature(train_long, team, opp):
    g = train_long[(train_long.team == team) & (train_long.opp == opp)]
    g2 = train_long[(train_long.team == opp) & (train_long.opp == team)]
    if not len(g):
        return 0.0
    return float((g.goals.values.mean() - g2.goals.values.mean()))


def design(rows, teams, feats, ctry=None, train_long=None):
    X = []
    for r in rows.itertuples():
        x = {"home": r.home}
        if "teams" in feats:
            x[f"att_{r.team}"] = 1
            x[f"def_{r.opp}"] = 1
        if "elo" in feats:
            x["elo"] = r.elo
        if "country" in feats:
            x["country"] = ctry.get(country.get(r.team), 0) - ctry.get(country.get(r.opp), 0)
        if "h2h" in feats:
            x["h2h"] = r.h2h
        if "form" in feats:
            x["form"] = r.form
        if "old" in feats:
            x["old_att"] = old_att.get(r.team, 0.0)
            x["old_def"] = old_def.get(r.opp, 0.0)
        X.append(x)
    return pd.DataFrame(X).fillna(0)


def fit_predict(train, test, feats, alpha, half_life):
    tl, sl = long_rows(train), long_rows(test)
    ctry, _ = country_strength(tl) if "country" in feats else ({}, None)
    Xtr = design(tl, None, feats, ctry, tl)
    Xte = design(sl, None, feats, ctry, tl).reindex(columns=Xtr.columns, fill_value=0)
    if half_life:
        age = (sl.dt.min() - tl.dt).dt.days.clip(lower=0)
        w = np.power(0.5, age / half_life)
    else:
        w = np.ones(len(tl))
    model = PoissonRegressor(alpha=alpha, max_iter=500).fit(Xtr, tl.goals, sample_weight=w)
    lam = model.predict(Xte)
    n = len(test)
    return lam[:n], lam[n:], model, list(Xtr.columns)


def dc_tau(i, j, lh, la, rho):
    if i == 0 and j == 0: return 1 - lh * la * rho
    if i == 0 and j == 1: return 1 + lh * rho
    if i == 1 and j == 0: return 1 + la * rho
    if i == 1 and j == 1: return 1 - rho
    return 1.0


def score_grid(lh, la, rho=0.0, maxg=10):
    g = np.outer(poisson.pmf(np.arange(maxg + 1), lh), poisson.pmf(np.arange(maxg + 1), la))
    for i in (0, 1):
        for j in (0, 1):
            g[i, j] *= dc_tau(i, j, lh, la, rho)
    return g / g.sum()


def evaluate(df, lh, la, rho=0.0):
    ll_goals, rps, ll_1x2, exact, correct = [], [], [], [], []
    for r, a, b in zip(df.itertuples(), lh, la):
        ll_goals.append(poisson.logpmf(r.home_goals, a) + poisson.logpmf(r.away_goals, b))
        g = score_grid(a, b, rho)
        pw, pd_, pl = np.tril(g, -1).sum(), np.trace(g), np.triu(g, 1).sum()
        o = 0 if r.home_goals > r.away_goals else 1 if r.home_goals == r.away_goals else 2
        p = np.array([pw, pd_, pl]); y = np.eye(3)[o]
        rps.append(0.5 * ((np.cumsum(p)[:2] - np.cumsum(y)[:2]) ** 2).sum())
        ll_1x2.append(math.log(max(p[o], 1e-12)))
        hg, ag = min(r.home_goals, 10), min(r.away_goals, 10)
        exact.append(math.log(max(g[hg, ag], 1e-12)))
        correct.append(int(np.argmax(p) == o))
    return {"goals_logloss": -float(np.mean(ll_goals)) / 2, "rps": float(np.mean(rps)),
            "logloss_1x2": -float(np.mean(ll_1x2)), "exact_score_logloss": -float(np.mean(exact)),
            "accuracy_1x2": float(np.mean(correct)),
            "goals_mae": float(np.mean(np.abs(np.r_[df.home_goals.values - lh, df.away_goals.values - la])))}


def walk_forward(test_mask, feats, alpha, half_life):
    lh_all, la_all = np.full(len(m), np.nan), np.full(len(m), np.nan)
    for d in sorted(m[test_mask].date.unique()):
        train, test = m[m.date < d], m[m.date == d]
        if feats == "baseline":
            tl = long_rows(train)
            home_rate = tl[tl.home == 1].goals.mean(); away_rate = tl[tl.home == 0].goals.mean()
            lh_all[test.index] = np.where(test.neutral == 1, tl.goals.mean(), home_rate)
            la_all[test.index] = np.where(test.neutral == 1, tl.goals.mean(), away_rate)
            continue
        lh, la, _, _ = fit_predict(train, test, feats, alpha, half_life)
        lh_all[test.index], la_all[test.index] = lh, la
    return lh_all[test_mask.values], la_all[test_mask.values]


tune = m.season == "2025/26"
hold = m.season == "2026/27"

CANDIDATES = [
    ("Average goals only (baseline)", "baseline"),
    ("Elo gap only (previous app model)", ("elo",)),
    ("Team attack and defence", ("teams",)),
    ("Teams + Elo", ("teams", "elo")),
    ("Teams + Elo + country", ("teams", "elo", "country")),
    ("Teams + Elo + country + old-format record", ("teams", "elo", "country", "old")),
    ("Teams + Elo + head-to-head", ("teams", "elo", "h2h")),
    ("Teams + Elo + recent form (last 5)", ("teams", "elo", "form")),
    ("Teams + Elo + country + head-to-head", ("teams", "elo", "country", "h2h")),
]
ALPHAS = [0.03, 0.1, 0.3]
HALF_LIVES = [None, 730, 365]

results, best = [], None
for name, feats in CANDIDATES:
    grid = [(None, None)] if feats == "baseline" else [(a, hl) for a in ALPHAS for hl in HALF_LIVES]
    scored = []
    for a, hl in grid:
        lh, la = walk_forward(tune, feats, a, hl)
        scored.append((evaluate(m[tune], lh, la), a, hl))
    met, a, hl = min(scored, key=lambda x: x[0]["goals_logloss"])
    results.append({"model": name, "features": list(feats) if feats != "baseline" else [], "alpha": a,
                    "half_life_days": hl, "tune": met})
    print(f"{name:55s} goals LL {met['goals_logloss']:.4f}  RPS {met['rps']:.4f}  acc {met['accuracy_1x2']:.3f}  (alpha {a}, half-life {hl})")
    # Parsimony: a model with more features must beat the current best by 0.001.
    if best is None or met["goals_logloss"] < best[0]["goals_logloss"] - (0.001 if best and feats != "baseline" and len(feats) > len(best[2]) else 0):
        best = (met, name, feats, a, hl)

met, name, feats, alpha, hl = best
print("\nChosen:", name, alpha, hl)

# Dixon-Coles rho, fitted on the tuning season's out-of-sample predictions.
lh_t, la_t = walk_forward(tune, feats, alpha, hl)
def neg_ll(rho):
    return -sum(math.log(max(score_grid(a, b, rho)[min(r.home_goals, 10), min(r.away_goals, 10)], 1e-12))
                for r, a, b in zip(m[tune].itertuples(), lh_t, la_t))
rho = float(minimize_scalar(neg_ll, bounds=(-0.2, 0.2), method="bounded").x)
tune_dc = evaluate(m[tune], lh_t, la_t, rho)
print("rho", rho, "tune exact-score LL without/with DC:", round(evaluate(m[tune], lh_t, la_t)["exact_score_logloss"], 4), round(tune_dc["exact_score_logloss"], 4))

# Held-out check on 2026/27, plus the old app model and baseline for comparison.
hold_report = {}
for nm, f, a, h in [("chosen", feats, alpha, hl), ("elo_only", ("elo",), results[1]["alpha"], results[1]["half_life_days"]),
                    ("baseline", "baseline", None, None)]:
    lh, la = walk_forward(hold, f, a, h)
    hold_report[nm] = evaluate(m[hold], lh, la, rho if nm == "chosen" else 0.0)
    print("holdout", nm, {k: round(v, 4) for k, v in hold_report[nm].items()})

# ---------- Pre-match forecast for every played match (Matches page, upsets) ----------
# The chosen model, fitted only on matches before each match day, as it would have been at kick-off.
# A forecast in the prediction log (logged before the match) is used as it was published instead.
# The first matchday of 2024/25 has no earlier new-format match to fit on, so it gets none.
pre_h, pre_a = np.full(len(m), np.nan), np.full(len(m), np.nan)
for d in sorted(m.date.unique()):
    train, test = m[m.date < d], m[m.date == d]
    if len(train):
        pre_h[test.index], pre_a[test.index], _, _ = fit_predict(train, test, feats, alpha, hl)
log_path = DATA / "predictions_log.csv"
logged = {}
if log_path.exists():
    for r in pd.read_csv(log_path).itertuples():
        logged.setdefault((r.date, r.home, r.away), (r.p_home, r.p_draw, r.p_away))
prematch = []
for r, a, b in zip(m.itertuples(), pre_h, pre_a):
    key = (r.date, r.home, r.away)
    if key in logged:
        p, src = logged[key], "log"
    elif np.isnan(a):
        continue
    else:
        g = score_grid(a, b, rho)
        p, src = (np.tril(g, -1).sum(), np.trace(g), np.triu(g, 1).sum()), "walk-forward"
    prematch.append({"date": r.date, "home": r.home, "away": r.away,
                     "p_home": round(float(p[0]), 3), "p_draw": round(float(p[1]), 3), "p_away": round(float(p[2]), 3),
                     "source": src})
print(f"Pre-match forecasts: {len(prematch)} of {len(m)} played matches "
      f"({sum(x['source'] == 'log' for x in prematch)} from the prediction log)")

# ---------- Final fit on every match, for the app ----------
lh_f, la_f, model, cols = fit_predict(m, m.iloc[:1], feats, alpha, hl)
coef = dict(zip(cols, model.coef_))
tl_all = long_rows(m)
ctry, _ = country_strength(tl_all) if "country" in feats else ({}, None)
clubs = sorted(set(m.home) | set(m.away))
h2h = {}
for r in m.itertuples():
    key = "|".join(sorted([r.home, r.away]))
    h2h.setdefault(key, []).append({"date": r.date, "season": r.season, "home": r.home, "away": r.away,
                                    "hg": int(r.home_goals), "ag": int(r.away_goals)})
team_params = {}
for t in clubs:
    team_params[t] = {
        "att": float(coef.get(f"att_{t}", 0.0)), "def": float(coef.get(f"def_{t}", 0.0)),
        "elo": round(elo[t], 1), "country": float(ctry.get(country.get(t), 0.0)),
        "old_att": float(old_att.get(t, 0.0)), "old_def": float(old_def.get(t, 0.0)),
    }
_, _, model_e, cols_e = fit_predict(m, m.iloc[:1], ("elo",), results[1]["alpha"], results[1]["half_life_days"])
elo_only = {"model": results[1]["model"], "alpha": results[1]["alpha"], "half_life_days": results[1]["half_life_days"],
            "intercept": float(model_e.intercept_), "coef": {k: float(v) for k, v in zip(cols_e, model_e.coef_)}}
out = {
    "model": name, "features": list(feats), "alpha": alpha, "half_life_days": hl, "rho": rho,
    "intercept": float(model.intercept_),
    "coef": {k: float(v) for k, v in coef.items() if not k.startswith(("att_", "def_"))},
    "teams": team_params, "h2h": h2h,
    # The Elo-gap-only model (the previous app model), refitted on every match: the baseline the
    # Track record page scores the chosen model against. Same Poisson maths, no Dixon-Coles step.
    "elo_only": elo_only,
    "prematch": prematch,
    "report": {"candidates": results, "tune_with_dc": tune_dc, "holdout": hold_report,
               "tune_matches": int(tune.sum()), "holdout_matches": int(hold.sum())},
}
(DATA / "predictor.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
print("Wrote predictor.json; home coef", round(coef["home"], 3), "elo coef", round(coef.get("elo", 0), 3))
