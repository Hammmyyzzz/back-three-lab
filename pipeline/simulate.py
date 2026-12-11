"""Monte Carlo simulation of the Champions League league phase.

Each league phase is replayed 10,000 times with the real fixtures, using the
Poisson goals model fitted in analyze.py. Two views:

  * "luck": ratings = each club's Elo at the end of that season, a measure of
    how good they really were. Comparing the real finish with the simulated
    spread shows who over- or under-achieved.
  * "preseason" (2025/26 only): ratings = Elo going into the season. Clubs
    new to the competition start at 1500.

Run after analyze.py; it adds a "simulation" block to data/app_data.json.
"""
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd

import availability
import bracket
import bracket_rules
import league_table
from upsets import is_upset

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
N_SIMS = 10_000
rng = np.random.default_rng(2026)

app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
P = app["models"]["poisson"]
m = pd.DataFrame(app["matches"])
league = m[m.stage == "League phase"]
teams_tbl = pd.DataFrame(app["teams"])

# Ratings going into 2025/26: replay 2024/25 with the same Elo settings.
hist = app["elo_history"]
first_2526 = m.index[m.season == "2025/26"][0]
pre_2526 = {}
for t, pts in hist.items():
    before = [v for i, v in pts if i < first_2526]
    pre_2526[t] = before[-1] if before else 1500


def simulate(fx, rating):
    clubs = sorted(set(fx.home) | set(fx.away))
    idx = {c: i for i, c in enumerate(clubs)}
    h = np.array([idx[x] for x in fx.home])
    a = np.array([idx[x] for x in fx.away])
    diff = np.array([rating[x] - rating[y] for x, y in zip(fx.home, fx.away)], float)
    c = P["coef_diff_per_100"] / 100
    lam_h = np.exp(P["intercept"] + c * diff + P["coef_home"])
    lam_a = np.exp(P["intercept"] - c * diff)
    gh = rng.poisson(lam_h, size=(N_SIMS, len(fx)))
    ga = rng.poisson(lam_a, size=(N_SIMS, len(fx)))
    nT = len(clubs)
    # UEFA's tiebreak order (Article 18.01, league_table.py); a random draw settles anything
    # left after criterion 8 (the real rules go on to disciplinary points and coefficients).
    rank, pts = league_table.rank_sims(h, a, gh, ga, nT, rng.random((N_SIMS, nT)))
    return clubs, pts, rank


def summarise(season, fx, rating, mode):
    clubs, pts, rank = simulate(fx, rating)
    actual = teams_tbl[teams_tbl.season == season].set_index("team")
    out = []
    for i, c in enumerate(clubs):
        r, p = rank[:, i], pts[:, i]
        a_rank, a_pts = int(actual.loc[c, "league_rank"]), int(actual.loc[c, "league_pts"])
        out.append({
            "team": c, "rating": round(rating[c]),
            "p_top8": round(float((r <= 8).mean()), 4),
            "p_playoff": round(float(((r > 8) & (r <= 24)).mean()), 4),
            "p_out": round(float((r > 24).mean()), 4),
            "p_first": round(float((r == 1).mean()), 4),
            "mean_pts": round(float(p.mean()), 1),
            "pts_p10": int(np.percentile(p, 10)), "pts_p90": int(np.percentile(p, 90)),
            "rank_p10": int(np.percentile(r, 10)), "rank_median": int(np.median(r)), "rank_p90": int(np.percentile(r, 90)),
            "actual_rank": a_rank, "actual_pts": a_pts,
            # Share of simulations in which the club did at least as well as it really did.
            "p_as_good": round(float((r <= a_rank).mean()), 4),
        })
    out.sort(key=lambda x: (-x["p_top8"], -x["mean_pts"]))
    return {"season": season, "mode": mode, "sims": N_SIMS, "teams": out}


sims = {}
for season in ["2024/25", "2025/26"]:
    fx = league[league.season == season]
    end = {t: v for (s, t), v in zip(zip(teams_tbl.season, teams_tbl.team), teams_tbl.elo_end) if s == season}
    sims[f"{season}|luck"] = summarise(season, fx, end, "luck")
fx = league[league.season == "2025/26"]
clubs_2526 = set(fx.home) | set(fx.away)
# Clubs new to the competition start halfway between 1500 and the average
# 2024/25 rating of clubs from their own league.
# Monaco plays in the French league, so count it with France.
nat = {t: ("FRA" if c == "MCO" else c) for t, c in zip(teams_tbl.team, teams_tbl.country)}
returning = {c for c in clubs_2526 if c in pre_2526 and any(i < first_2526 for i, _ in hist[c])}
by_nat = {}
for c in set(teams_tbl[teams_tbl.season == "2024/25"].team):
    by_nat.setdefault(nat[c], []).append(pre_2526[c])
pre_rating, seeded = {}, []
for c in clubs_2526:
    if c in returning:
        pre_rating[c] = pre_2526[c]
    else:
        vals = by_nat.get(nat[c])
        # Halfway between the league's 2024/25 average and 1500: newcomers are
        # usually weaker than the clubs that already qualify every year.
        pre_rating[c] = (float(np.mean(vals)) + 1500.0) / 2 if vals else 1500.0
        seeded.append(c)
print("Seeded new clubs:", {c: round(pre_rating[c]) for c in seeded})
sims["2025/26|preseason"] = summarise("2025/26", fx, pre_rating, "preseason")

app["simulation"] = sims
(DATA / "app_data.json").write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
for k, v in sims.items():
    top = v["teams"][:3]
    lucky = min(v["teams"], key=lambda x: x["p_as_good"])
    print(k, [(t["team"], t["p_top8"]) for t in top], "| luckiest:", lucky["team"], lucky["actual_rank"], lucky["p_as_good"])


# ---------- 2026/27 live: current table + the 45 remaining fixtures ----------
# Uses the walk-forward-tested goals model from predictor.py.
PR = json.loads((DATA / "predictor.json").read_text(encoding="utf-8"))
fixtures = pd.read_csv(DATA / "fixtures.csv")
played = pd.read_csv(DATA / "matches.csv")
played = played[played.season == "2026/27"]
played = played[played.phase == "League"]   # the league-phase table; knockout results go to the bracket


lam = bracket.make_lam(PR)   # the goals model's expected goals for team v opp (home 1/0)


clubs = sorted(set(played.home) | set(played.away))
ix = {c: i for i, c in enumerate(clubs)}
base_pts = np.zeros(len(clubs)); base_gd = np.zeros(len(clubs)); base_gf = np.zeros(len(clubs))
for r in played.itertuples():
    h, a = ix[r.home], ix[r.away]
    base_gf[h] += r.home_goals; base_gf[a] += r.away_goals
    base_gd[h] += r.home_goals - r.away_goals; base_gd[a] += r.away_goals - r.home_goals
    base_pts[h] += 3 if r.home_goals > r.away_goals else 1 if r.home_goals == r.away_goals else 0
    base_pts[a] += 3 if r.away_goals > r.home_goals else 1 if r.home_goals == r.away_goals else 0
lh = np.array([lam(r.home, r.away, 1) for r in fixtures.itertuples()])
la = np.array([lam(r.away, r.home, 0) for r in fixtures.itertuples()])
gh, ga = rng.poisson(lh, (N_SIMS, len(fixtures))), rng.poisson(la, (N_SIMS, len(fixtures)))
base = league_table.base_arrays(played, clubs)
hi_ = np.array([ix[x] for x in fixtures.home]); ai_ = np.array([ix[x] for x in fixtures.away])
tiebreak = rng.random((N_SIMS, len(clubs)))
rank, pts = league_table.rank_sims(hi_, ai_, gh, ga, len(clubs), tiebreak, base=base)

# ---------- the same runs with known absences (availability.py): an adjustment, not the tested model ----------
# Every remaining match inside a listed absence gets the Predictor's factors: the club's expected goals x its
# attack factor, the opponent's x its defence factor. Goal counts are coupled to the tested run's
# (bracket.coupled) and the tiebreak draws are shared, so the two differ only by the absences. A separate
# generator, so the tested numbers above and below are exactly what they would be without this.
absences = availability.load_entries(set(PR["teams"]))
absences_shown, absences_poor = availability.published()
rng_abs = np.random.default_rng(20261210)
fx_md = fixtures["round"].str.extract(r"(\d+)$")[0].astype(int)
fa = [(availability.factors(absences, r.home, r.date, m), availability.factors(absences, r.away, r.date, m))
      for r, m in zip(fixtures.itertuples(), fx_md)]
lh2 = np.array([lh_ * h[0] * a[1] for lh_, (h, a) in zip(lh, fa)])
la2 = np.array([la_ * a[0] * h[1] for la_, (h, a) in zip(la, fa)])
gh2, ga2 = bracket.coupled(gh, lh, lh2, rng_abs), bracket.coupled(ga, la, la2, rng_abs)
rank2, pts2 = league_table.rank_sims(hi_, ai_, gh2, ga2, len(clubs), tiebreak, base=base)
cur_rank = league_table.ranks(played)
played_n = {c: int(((played.home == c) | (played.away == c)).sum()) for c in clubs}
live = []
for c, i in ix.items():
    r_ = rank[:, i]
    live.append({"team": c, "rating": round(PR["teams"][c]["elo"]), "played": played_n[c],
                 "pts_now": int(base_pts[i]), "gd_now": int(base_gd[i]), "rank_now": cur_rank[c],
                 "p_top8": round(float((r_ <= 8).mean()), 4), "p_playoff": round(float(((r_ > 8) & (r_ <= 24)).mean()), 4),
                 "p_out": round(float((r_ > 24).mean()), 4), "p_first": round(float((r_ == 1).mean()), 4),
                 "mean_pts": round(float(pts[:, i].mean()), 1), "rank_median": int(np.median(r_)),
                 "pts_p10": int(np.percentile(pts[:, i], 10)), "pts_p90": int(np.percentile(pts[:, i], 90))})
live.sort(key=lambda x: (-x["p_top8"], x["rank_now"]))

# Predictions for every remaining fixture, with a Dixon-Coles low-score adjustment.
from scipy.stats import poisson as _po
rho = PR["rho"]
def grid(a, b):
    g = np.outer(_po.pmf(np.arange(11), a), _po.pmf(np.arange(11), b))
    g[0, 0] *= 1 - a * b * rho; g[0, 1] *= 1 + a * rho; g[1, 0] *= 1 + b * rho; g[1, 1] *= 1 - rho
    return g / g.sum()
upcoming = []
for r, a, b in zip(fixtures.itertuples(), lh, la):
    g = grid(a, b); i, j = np.unravel_index(np.argmax(g), g.shape)
    upcoming.append({"date": r.date, "round": r.round, "home": r.home, "away": r.away,
                     "xg_home": round(float(a), 2), "xg_away": round(float(b), 2),
                     "p_home": round(float(np.tril(g, -1).sum()), 3), "p_draw": round(float(np.trace(g)), 3),
                     "p_away": round(float(np.triu(g, 1).sum()), 3), "likely": f"{i}-{j}"})

app["simulation"]["2026/27|live"] = {"season": "2026/27", "mode": "live", "sims": N_SIMS, "teams": live,
                                     "after": str(played.date.max()), "remaining": int(len(fixtures))}
app["upcoming"] = upcoming

# ---------- 2026/27 knockout phase (bracket.py), from the same 10,000 league-phase runs ----------
legs = pd.read_csv(DATA / "knockout_2026-27.csv").to_dict("records")
for l in legs:
    for k in ("home_goals", "away_goals", "leg"):
        l[k] = None if pd.isna(l[k]) else int(l[k])
league_done = len(played) == 144
fixed_table = league_table.ranks(played, strict=True) if league_done else None
_ko_cache = {}


def ko_factor(rnd, leg):
    """Absence factors by club for a knockout leg, dated by the last day of its window (bracket_rules)."""
    if (rnd, leg) not in _ko_cache:
        day = bracket_rules.KO_CALENDAR["2026/27"][rnd][leg - 1]
        f = [availability.factors(absences, c, day) for c in clubs]
        _ko_cache[(rnd, leg)] = (np.array([x[0] for x in f]), np.array([x[1] for x in f]))
    return _ko_cache[(rnd, leg)]


ko = bracket.simulate_knockout(clubs, rank, lam, rng, legs, season="2026/27", fixed_table=fixed_table,
                               adjusted={"rank": rank2, "factor": ko_factor, "rng": rng_abs} if absences_shown else None)
base_table = fixed_table or bracket.likely_table(clubs, rank)
draws = ko.pop("draw_outcomes")
# The most likely bracket: the knockouts again from the single most likely final table (the real one once the
# league phase is over, when this is the same run), so each slot holds a definite club or the clubs a draw
# decides between. The reach odds above keep the full uncertainty of the table.
likely = ko if fixed_table else bracket.simulate_knockout(clubs, rank, lam, rng, legs, season="2026/27",
                                                          fixed_table=base_table)
app["bracket"] = {
    "season": "2026/27", "sims": N_SIMS, "after": str(played.date.max()), "league_complete": league_done,
    "final_venue": bracket_rules.FINAL_VENUE["2026/27"], "et_share": bracket.ET_SHARE, "penalties": 0.5,
    "teams": sorted(({"team": c, **v} for c, v in ko["reach"].items()), key=lambda x: (-x["win"], -x["final"], -x["ko"])),
    "opponents": ko["opponents"],
    "slots": likely["slots"],   # from the most likely final table (see above)
    # positions 1-24 for "Make your own bracket": the real table once the league phase ends, else the most likely one
    "table": [c for c, _ in sorted(base_table.items(), key=lambda x: x[1])][:24],
    # draw outcomes still possible (bracket.encode_draw); null = every outcome (no draw made yet)
    "draws": None if len(draws) == 2048 else [bracket.encode_draw(d) for d in draws],
    "legs": legs,
    "ties": bracket.tie_matrices(clubs, lam, "2026/27"),
}
print("bracket: win", [(t["team"], t["win"]) for t in app["bracket"]["teams"][:5]], "| draws possible:", len(draws))

# Side by side: the tested model and the same runs with known absences.
ko_adj = ko.pop("adjusted", None)
live_by = {t["team"]: t for t in live}
app.pop("with_absences", None)
if not absences_shown:
    # Not published until every club has at least limited research coverage (availability.published).
    app["absences_hidden"] = {"note": availability.HIDDEN_NOTE, "poor_clubs": absences_poor}
    print("Known absences hidden: poor research coverage for", ", ".join(absences_poor))
else:
    app.pop("absences_hidden", None)
    app["with_absences"] = {
        "label": "With known absences (adjustment, not part of the tested model)",
        "method": availability.METHOD,
        "replacement": availability.REPLACEMENT, "cap": availability.CAP,
        "stats_source": f"{availability.player_source.LABEL[availability.player_source.source()]} (2026/27 Champions League)",
        "players": [{"team": e["team"], **availability.player_entry(e)} for e in absences],
        "ko_dates": {r: list(d) for r, d in bracket_rules.KO_CALENDAR["2026/27"].items()},
        "matches_adjusted": int(sum((h != (1.0, 1.0)) or (a != (1.0, 1.0)) for h, a in fa)),
        "live": {c: {"p_top8": round(float((rank2[:, i] <= 8).mean()), 4),
                     "p_playoff": round(float(((rank2[:, i] > 8) & (rank2[:, i] <= 24)).mean()), 4),
                     "p_out": round(float((rank2[:, i] > 24).mean()), 4),
                     "p_first": round(float((rank2[:, i] == 1).mean()), 4),
                     "mean_pts": round(float(pts2[:, i].mean()), 1)} for c, i in ix.items()},
        "bracket": ko_adj,
    }
    if "PSG" in ix:
        print(f"PSG with absences: top 8 {live_by['PSG']['p_top8']} -> {app['with_absences']['live']['PSG']['p_top8']}, "
              f"win {ko['reach']['PSG']['win']} -> {ko_adj['PSG']['win']}")
app["predictor"] = {k: PR[k] for k in ("model", "features", "alpha", "half_life_days", "rho", "intercept", "coef", "teams", "h2h", "report")}

# Each played match gets the model's pre-match forecast and the upset flag that follows from it (upsets.py).
pre = {(x["date"], x["home"], x["away"]): x for x in PR["prematch"]}
for mt in app["matches"]:
    x = pre.get((mt["date"], mt["home"], mt["away"]))
    mt["pre"] = {k: x[k] for k in ("p_home", "p_draw", "p_away", "source")} if x else None
    mt["upset"] = is_upset(mt["hg"], mt["ag"], x and x["p_home"], x and x["p_away"])
print("Upsets:", sum(mt["upset"] for mt in app["matches"]), "of", len(app["matches"]), "matches;",
      sum(mt["pre"] is None for mt in app["matches"]), "without a pre-match forecast")
(DATA / "app_data.json").write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
print("live:", [(t["team"], t["pts_now"], t["p_top8"]) for t in live[:8]])
print("next:", upcoming[2])
