"""Build team stats, Elo ratings and regression models from the match table.

Outputs data/app_data.json, which the web app reads.
"""
import json
import math
import re
from pathlib import Path
from urllib.parse import quote_plus

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.metrics import accuracy_score, brier_score_loss, log_loss

import league_table
import player_source

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"

m = pd.read_csv(DATA / "matches.csv").sort_values(["date"], kind="stable").reset_index(drop=True)
m["total_goals"] = m.home_goals + m.away_goals

# ---------- stage reached ----------
ORDER = ["In progress", "League phase", "Knockout play-offs", "Round of 16", "Quarter-finals",
         "Semi-finals", "Final", "Winners"]
CURRENT = "2026/27"  # in-progress season: no final yet
ROUND_NAME = {"Round of 16": "Round of 16", "Quarterfinals": "Quarter-finals",
              "Semifinals": "Semi-finals", "Final": "Final"}


def stage_label(row):
    if row.phase == "League":
        return "League phase"
    if row.phase == "Playoffs":
        return "Knockout play-offs"
    return ROUND_NAME[row["round"]]


m["stage"] = m.apply(stage_label, axis=1)


def final_winner(row):
    if row.decided.startswith("PEN"):
        a, b = map(int, row.decided.split()[1].split("-"))
        return row.home if a > b else row.away
    return row.home if row.home_goals > row.away_goals else row.away


# ---------- Elo ratings (chronological across both seasons) ----------
K, HOME_ADV = 32, 60
elo = {}
pre_home, pre_away = [], []
for r in m.itertuples():
    eh, ea = elo.get(r.home, 1500.0), elo.get(r.away, 1500.0)
    pre_home.append(eh)
    pre_away.append(ea)
    exp_h = 1 / (1 + 10 ** ((ea - eh - (0 if r.stage == 'Final' else HOME_ADV)) / 400))
    # A shoot-out counts as a draw for rating purposes.
    if r.home_goals > r.away_goals:
        s = 1.0
    elif r.home_goals < r.away_goals:
        s = 0.0
    else:
        s = 0.5
    margin = abs(r.home_goals - r.away_goals)
    mult = math.log(margin + 1) + 1 if margin else 1
    delta = K * mult * (s - exp_h)
    elo[r.home] = eh + delta
    elo[r.away] = ea - delta
m["elo_home_pre"] = pre_home
m["elo_away_pre"] = pre_away
m["elo_diff"] = m.elo_home_pre - m.elo_away_pre

# ---------- Logistic regression: does the home side win? ----------
# Train on 2024/25 (after Matchday 2 so ratings have some signal), test on 2025/26.
m["home_win"] = (m.home_goals > m.away_goals).astype(int)
m["md_index"] = m.groupby("season").cumcount()
train = m[(m.season == "2024/25") & (m.md_index >= 36)]
test = m[m.season == "2025/26"]
logit = LogisticRegression().fit(train[["elo_diff"]], train.home_win)
p_test = logit.predict_proba(test[["elo_diff"]])[:, 1]
base_rate = train.home_win.mean()
logit_result = {
    "intercept": float(logit.intercept_[0]),
    "coef_per_100_elo": float(logit.coef_[0][0] * 100),
    "train_matches": int(len(train)), "test_matches": int(len(test)),
    "test_accuracy": float(accuracy_score(test.home_win, p_test > 0.5)),
    "baseline_accuracy": float(max(base_rate, 1 - base_rate)),
    "test_brier": float(brier_score_loss(test.home_win, p_test)),
    "baseline_brier": float(brier_score_loss(test.home_win, np.full(len(test), base_rate))),
    "test_log_loss": float(log_loss(test.home_win, p_test)),
    "curve": [{"elo_diff": int(d), "p_home_win": float(p)}
              for d, p in zip(range(-400, 401, 25),
                              logit.predict_proba(pd.DataFrame({"elo_diff": np.arange(-400, 401, 25)}))[:, 1])],
}
m["p_home_win"] = logit.predict_proba(m[["elo_diff"]])[:, 1]

# ---------- Team-season tables ----------
teams = []
for season, g in m.groupby("season"):
    names = sorted(set(g.home) | set(g.away))
    fin_rows = g[g.stage == "Final"]
    champion = final_winner(fin_rows.iloc[0]) if len(fin_rows) else None
    for t in names:
        hm, am = g[g.home == t], g[g.away == t]
        gf = hm.home_goals.sum() + am.away_goals.sum()
        ga = hm.away_goals.sum() + am.home_goals.sum()
        played = len(hm) + len(am)
        res = list(np.sign(hm.home_goals - hm.away_goals)) + list(np.sign(am.away_goals - am.home_goals))
        w, d, l = res.count(1), res.count(0), res.count(-1)
        lg_h, lg_a = hm[hm.phase == "League"], am[am.phase == "League"]
        lres = list(np.sign(lg_h.home_goals - lg_h.away_goals)) + list(np.sign(lg_a.away_goals - lg_a.home_goals))
        lgf = lg_h.home_goals.sum() + lg_a.away_goals.sum()
        lga = lg_h.away_goals.sum() + lg_a.home_goals.sum()
        cs = (hm.away_goals == 0).sum() + (am.home_goals == 0).sum()
        fts = (hm.home_goals == 0).sum() + (am.away_goals == 0).sum()
        # Comebacks: behind at half-time, won the match (90-minute games with HT score only).
        cb = (((hm.ht_home < hm.ht_away) & (hm.home_goals > hm.away_goals)).sum()
              + ((am.ht_away < am.ht_home) & (am.away_goals > am.home_goals)).sum())
        stages = [s for s in pd.concat([hm.stage, am.stage]).unique()]
        reached = max(stages, key=ORDER.index)
        if t == champion:
            reached = "Winners"
        if champion is None:
            reached = "In progress"
        teams.append({
            "season": season, "team": t,
            "country": (hm.home_country.iloc[0] if len(hm) else am.away_country.iloc[0]),
            "played": played, "won": w, "drawn": d, "lost": l,
            "gf": int(gf), "ga": int(ga), "gd": int(gf - ga),
            "gf_pg": round(gf / played, 2), "ga_pg": round(ga / played, 2),
            "clean_sheets": int(cs), "failed_to_score": int(fts), "comebacks": int(cb),
            "win_pct": round(100 * w / played, 1),
            "league_pts": 3 * lres.count(1) + lres.count(0), "league_played": len(lres),
            "league_gf": int(lgf), "league_ga": int(lga), "league_gd": int(lgf - lga),
            "reached": reached, "stage_rank": ORDER.index(reached),
            "elo_end": None,
        })
tdf = pd.DataFrame(teams)
# League position by UEFA's full tiebreak order (Article 18.01), see league_table.py.
for season, g in tdf.groupby("season"):
    pos = league_table.ranks(m[(m.season == season) & (m.phase == "League")])
    tdf.loc[g.index, "league_rank"] = g.team.map(pos)
tdf["league_rank"] = tdf.league_rank.astype(int)

# Elo at the end of each season.
for season, g in m.groupby("season"):
    last = {}
    for r in g.itertuples():
        last[r.home] = (r.Index, "h")
        last[r.away] = (r.Index, "a")
    # Rating after the team's last match of that season: recompute by replaying.
season_end_elo = {}
elo2 = {}
for r in m.itertuples():
    eh, ea = elo2.get(r.home, 1500.0), elo2.get(r.away, 1500.0)
    exp_h = 1 / (1 + 10 ** ((ea - eh - (0 if r.stage == 'Final' else HOME_ADV)) / 400))
    s = 1.0 if r.home_goals > r.away_goals else 0.0 if r.home_goals < r.away_goals else 0.5
    margin = abs(r.home_goals - r.away_goals)
    mult = math.log(margin + 1) + 1 if margin else 1
    delta = K * mult * (s - exp_h)
    elo2[r.home], elo2[r.away] = eh + delta, ea - delta
    season_end_elo[(r.season, r.home)] = elo2[r.home]
    season_end_elo[(r.season, r.away)] = elo2[r.away]
tdf["elo_end"] = [round(season_end_elo[(s, t)]) for s, t in zip(tdf.season, tdf.team)]

# Strength of schedule: the new format gives every club 8 different opponents,
# so average the opponents' end-of-season ratings in the league phase.
sos = {}
for season, g in m[m.phase == "League"].groupby("season"):
    for t in set(g.home) | set(g.away):
        opp = list(g[g.home == t].away) + list(g[g.away == t].home)
        sos[(season, t)] = round(float(np.mean([season_end_elo[(season, o)] for o in opp])))
tdf["sos"] = [sos[(s_, t)] for s_, t in zip(tdf.season, tdf.team)]
tdf["sos_rank"] = tdf.groupby("season").sos.rank(ascending=False, method="min").astype(int)

# Rating after every match, for the rating-race chart.
elo3, elo_history = {}, {}
for i, r in enumerate(m.itertuples()):
    eh, ea = elo3.get(r.home, 1500.0), elo3.get(r.away, 1500.0)
    exp_h = 1 / (1 + 10 ** ((ea - eh - (0 if r.stage == 'Final' else HOME_ADV)) / 400))
    s = 1.0 if r.home_goals > r.away_goals else 0.0 if r.home_goals < r.away_goals else 0.5
    margin = abs(r.home_goals - r.away_goals)
    mult = math.log(margin + 1) + 1 if margin else 1
    delta = K * mult * (s - exp_h)
    elo3[r.home], elo3[r.away] = eh + delta, ea - delta
    for t in (r.home, r.away):
        elo_history.setdefault(t, []).append([i, round(elo3[t])])

# ---------- Linear regression: league points from scoring and conceding ----------
# Fitted on complete seasons only, as points per league game; an in-progress
# season is scored on the games it has played so far.
lg_all = tdf.assign(lgf_pg=tdf.league_gf / tdf.league_played, lga_pg=tdf.league_ga / tdf.league_played,
                    ppg=tdf.league_pts / tdf.league_played)
lg = lg_all[lg_all.season != CURRENT]
lin = LinearRegression().fit(lg[["lgf_pg", "lga_pg"]], lg.ppg * 8)
# A straight line has no floor or ceiling, so a club that barely scores and concedes heavily is predicted below
# zero points (Slovan Bratislava 2026/27: -2.8, so 0 points looked like +2.8 "vs expected"). Points can only be
# 0 to 3 a game, so the prediction is held inside that range.
def expected_pts(rows):
    return np.clip(lin.predict(rows[["lgf_pg", "lga_pg"]]), 0, 3 * 8) * rows.league_played / 8
pred_all = expected_pts(lg_all)
tdf["pts_expected"] = np.round(pred_all, 1)
tdf["pts_vs_expected"] = np.round(tdf.league_pts - pred_all, 1)
pred = expected_pts(lg)
ss_res = float(((lg.league_pts - pred) ** 2).sum())
ss_tot = float(((lg.league_pts - lg.league_pts.mean()) ** 2).sum())
lin_result = {
    "intercept": float(lin.intercept_),
    "coef_goal_scored_per_game": float(lin.coef_[0]),
    "coef_goal_conceded_per_game": float(lin.coef_[1]),
    "r2": 1 - ss_res / ss_tot, "n": int(len(lg)),
    "points": [{"team": t, "season": s, "actual": int(a), "expected": round(float(e), 1)}
               for t, s, a, e in zip(lg.team, lg.season, lg.league_pts, pred)],
}

# Second linear model: how far a team goes in the knockouts vs its league-phase goal difference.
done = tdf[tdf.season != CURRENT]
lin2 = LinearRegression().fit(done[["league_gd"]], done.stage_rank)
r2_2 = lin2.score(done[["league_gd"]], done.stage_rank)
lin2_result = {"coef_per_goal": float(lin2.coef_[0]), "intercept": float(lin2.intercept_), "r2": float(r2_2)}

# ---------- Composite team performance index (0-100) ----------
def pct_rank(s):
    return s.rank(pct=True)


idx = (0.30 * pct_rank(tdf.gf_pg) + 0.30 * (1 - pct_rank(tdf.ga_pg))
       + 0.25 * pct_rank(tdf.win_pct) + 0.15 * pct_rank(tdf.elo_end))
tdf["performance_index"] = np.round(100 * idx, 1)

# ---------- Match log ----------
# The match's own video on CBS Sports Golazo where fetch_highlights.py found one (data/highlights.csv,
# committed), else a YouTube search for it.
_hl_path = DATA / "highlights.csv"
HIGHLIGHT_VIDEOS = {}
if _hl_path.exists():
    for h in pd.read_csv(_hl_path, dtype=str).itertuples():
        if re.fullmatch(r"[A-Za-z0-9_-]{11}", str(h.video_id)):
            HIGHLIGHT_VIDEOS[(h.season, h.date, h.home, h.away)] = h.video_id


def highlights_link(r):
    vid = HIGHLIGHT_VIDEOS.get((r.season, r.date, r.home, r.away))
    if vid:
        return "https://www.youtube.com/watch?v=" + vid
    q = f"{r.home} vs {r.away} {r.home_goals}-{r.away_goals} UEFA Champions League {r.season} {r.round if r.stage == 'League phase' else r.stage} highlights"
    return "https://www.youtube.com/results?search_query=" + quote_plus(q)


matches_out = []
for r in m.itertuples():
    matches_out.append({
        "season": r.season, "date": r.date, "stage": r.stage,
        "round": r.round if isinstance(r.round, str) else "",
        "home": r.home, "away": r.away, "hg": int(r.home_goals), "ag": int(r.away_goals),
        "ht": f"{int(r.ht_home)}-{int(r.ht_away)}" if not pd.isna(r.ht_home) else "",
        "decided": r.decided, "p_home_win": round(float(r.p_home_win), 3),  # pre-match forecast and upset: simulate.py
        "highlights": highlights_link(r),
    })

# ---------- Season summaries ----------
seasons = {}
for season, g in m.groupby("season"):
    fins = g[g.stage == "Final"]
    fin = fins.iloc[0] if len(fins) else None
    big = g.assign(margin=(g.home_goals - g.away_goals).abs()).sort_values(["margin", "total_goals"], ascending=False).iloc[0]
    seasons[season] = {
        "matches": int(len(g)), "goals": int(g.total_goals.sum()),
        "goals_per_match": round(float(g.total_goals.mean()), 2),
        "home_win_pct": round(100 * float((g.home_goals > g.away_goals).mean()), 1),
        "draw_pct": round(100 * float((g.home_goals == g.away_goals).mean()), 1),
        "champion": final_winner(fin) if fin is not None else None,
        "final": (f"{fin.home} {fin.home_goals}-{fin.away_goals} {fin.away}" + (f" ({fin.decided.lower().replace('pen', 'pens')})" if fin.decided != "FT" else "")) if fin is not None else None,
        "last_date": str(g.date.max()),
        "biggest_win": f"{big.home} {big.home_goals}-{big.away_goals} {big.away}",
    }

SRC = player_source.source()
ADV_COLS = list(pd.read_csv(DATA / "players_advanced.csv", nrows=0).columns)   # the published contract (types.ts)
adv = player_source.season_totals(SRC) if player_source.available(SRC) else None
FBREF_CLUB = player_source.FBREF_CLUB


# ---------- Goals and assists: every player with one, per season and over all three (UEFA, official) ----------
# UEFA's official figures (data/players_uefa.csv; frozen since 14 Dec 2026: the feed is no longer fetched), tied to the site's ids; FBref is the check
# (tests/test_scoring.py). The published top-50 leaderboards (data/players_*.csv) left out anyone below each cut.
scoring = player_source.season_scoring()
COLS = {"2024/25": ["id", "player", "club", "position", "apps", "minutes", "goals", "penalties", "assists"],
        "2025/26": ["id", "player", "club", "position", "matches", "minutes", "goals", "assists"],
        "2026/27": ["id", "player", "club", "position", "matches", "minutes", "goals", "assists"]}
players = {s_: json.loads(scoring[scoring.season == s_].rename(columns={"matches": "apps"} if s_ == "2024/25" else {})[c]
                          .to_json(orient="records", force_ascii=False))
           for s_, c in COLS.items()}

# ---------- All three seasons combined (players) ----------
combo = []
for pid, g in scoring.sort_values("season").groupby("id", sort=False):
    last = g.iloc[-1]
    combo.append({"id": pid, "player": last.player, "club": last.club, "position": last.position,
                  "seasons": int(g.season.nunique()), "matches": int(g.matches.sum()), "minutes": int(g.minutes.sum()),
                  "goals": int(g.goals.sum()), "assists": int(g.assists.sum()),
                  "by_season": {r.season: {"g": int(r.goals), "a": int(r.assists)} for r in g.itertuples()}})
combo.sort(key=lambda x: (x["player"], x["id"]))
players["all"] = combo

# ---------- All three seasons combined (clubs) ----------
allteams = []
for t, g in tdf.groupby("team"):
    played = int(g.played.sum())
    allteams.append({
        "team": t, "country": g.country.iloc[-1], "seasons": int(len(g)), "played": played,
        "won": int(g.won.sum()), "drawn": int(g.drawn.sum()), "lost": int(g.lost.sum()),
        "gf": int(g.gf.sum()), "ga": int(g.ga.sum()), "gd": int(g.gd.sum()),
        "gf_pg": round(g.gf.sum() / played, 2), "ga_pg": round(g.ga.sum() / played, 2),
        "ppg": round((3 * g.won.sum() + g.drawn.sum()) / played, 2),
        "win_pct": round(100 * g.won.sum() / played, 1), "clean_sheets": int(g.clean_sheets.sum()),
        "comebacks": int(g.comebacks.sum()), "league_pts": int(g.league_pts.sum()),
        "best": ORDER[int(g.stage_rank.max())], "titles": int((g.reached == "Winners").sum()),
        "elo_now": int(g.sort_values("season").elo_end.iloc[-1]),
    })

# ---------- Who benefits from the new format ----------
# Baseline: the last three old-format seasons (2021/22-2023/24). Used only here.
old = pd.read_csv(DATA / "matches_old_format.csv")
def club_rows(df, stage_col):
    h = pd.DataFrame({"team": df.home, "country": df.home_country, "season": df.season, "stage": df[stage_col],
                      "gf": df.home_goals, "ga": df.away_goals})
    a = pd.DataFrame({"team": df.away, "country": df.away_country, "season": df.season, "stage": df[stage_col],
                      "gf": df.away_goals, "ga": df.home_goals})
    x = pd.concat([h, a])
    x["pts"] = np.where(x.gf > x.ga, 3, np.where(x.gf == x.ga, 1, 0))
    x["w"] = (x.gf > x.ga).astype(int)
    return x
OLD_DEPTH = {"Group": 1, "Round of 16": 2, "Quarter-finals": 3, "Semi-finals": 4, "Final": 5}
NEW_DEPTH = {"League phase": 1, "Knockout play-offs": 1, "Round of 16": 2, "Quarter-finals": 3, "Semi-finals": 4, "Final": 5, "Winners": 6}
orow = club_rows(old, "stage")
nrow = club_rows(m, "stage")
def old_winner(g):
    f = g[g.stage == "Final"].iloc[0]
    if f.decided.startswith("PEN"):
        a_, b_ = map(int, f.decided.split()[1].split("-")); return f.home if a_ > b_ else f.away
    return f.home if f.home_goals > f.away_goals else f.away
old_champs = {s_: old_winner(g) for s_, g in old.groupby("season")}
def depth_old(team):
    out_ = []
    for s_, g in orow[orow.team == team].groupby("season"):
        d = max(OLD_DEPTH[x] for x in g.stage)
        out_.append(6 if old_champs[s_] == team else d)
    return out_
def depth_new(team):
    g = tdf[(tdf.team == team) & (tdf.season != CURRENT)]
    return [NEW_DEPTH[x] for x in g.reached]
fe = []
for t in sorted(set(orow.team) & set(nrow.team)):
    o_, n_ = orow[orow.team == t], nrow[nrow.team == t]
    do, dn = depth_old(t), depth_new(t)
    fe.append({"team": t, "country": n_.country.iloc[-1],
               "old_matches": int(len(o_)), "new_matches": int(len(n_)),
               "old_seasons": int(o_.season.nunique()), "new_seasons": int(n_.season.nunique()),
               "old_ppg": round(o_.pts.mean(), 2), "new_ppg": round(n_.pts.mean(), 2),
               "ppg_change": round(n_.pts.mean() - o_.pts.mean(), 2),
               "old_gd_pg": round((o_.gf - o_.ga).mean(), 2), "new_gd_pg": round((n_.gf - n_.ga).mean(), 2),
               "old_depth": round(float(np.mean(do)), 2) if do else None,
               "new_depth": round(float(np.mean(dn)), 2) if dn else None,
               "matches_per_season_old": round(len(o_) / o_.season.nunique(), 1),
               "matches_per_season_new": round(len(n_[n_.season != CURRENT]) / max(1, n_[n_.season != CURRENT].season.nunique()), 1) if len(n_[n_.season != CURRENT]) else None})
fe.sort(key=lambda x: -x["ppg_change"])
def nat_rows(x):
    x = x.assign(country=x.country.replace({"MCO": "FRA"}))
    return x.groupby("country").agg(m=("pts", "size"), ppg=("pts", "mean"), clubs=("team", "nunique"))
on, nn = nat_rows(orow), nat_rows(nrow)
fe_nat = []
for c in sorted(set(on.index) & set(nn.index)):
    if on.loc[c, "m"] >= 20 and nn.loc[c, "m"] >= 20:
        fe_nat.append({"country": c, "old_ppg": round(on.loc[c, "ppg"], 2), "new_ppg": round(nn.loc[c, "ppg"], 2),
                       "change": round(nn.loc[c, "ppg"] - on.loc[c, "ppg"], 2),
                       "old_clubs_per_season": round(orow[orow.country.replace({"MCO": "FRA"}) == c].groupby("season").team.nunique().mean(), 1),
                       "new_clubs_per_season": round(nrow[nrow.country.replace({"MCO": "FRA"}) == c].groupby("season").team.nunique().mean(), 1)})
fe_nat.sort(key=lambda x: -x["change"])
def era(df):
    tg = df.home_goals + df.away_goals
    return {"matches": int(len(df)), "goals_pg": round(float(tg.mean()), 2),
            "draw_pct": round(100 * float((df.home_goals == df.away_goals).mean()), 1),
            "home_win_pct": round(100 * float((df.home_goals > df.away_goals).mean()), 1),
            "big_wins_pct": round(100 * float(((df.home_goals - df.away_goals).abs() >= 3).mean()), 1)}
format_effect = {"clubs": fe, "countries": fe_nat, "old_era": era(old), "new_era": era(m),
                 "old_group": era(old[old.stage == "Group"]), "new_league": era(m[m.phase == "League"])}

# ---------- Calibration of the logistic model on the test season ----------
bins = np.linspace(0, 1, 6)
calib = []
for lo_, hi_ in zip(bins[:-1], bins[1:]):
    mask = (p_test >= lo_) & (p_test < hi_ + (1e-9 if hi_ == 1 else 0))
    if mask.sum():
        calib.append({"bin": f"{int(lo_*100)}–{int(hi_*100)}%", "predicted": float(p_test[mask].mean()),
                      "actual": float(test.home_win.values[mask].mean()), "n": int(mask.sum())})
logit_result["calibration"] = calib

# ---------- Poisson goals model: full scoreline probabilities ----------
from sklearn.linear_model import PoissonRegressor
from math import factorial


def long_goals(df):
    h = pd.DataFrame({"diff": df.elo_diff, "home": 1, "goals": df.home_goals})
    a = pd.DataFrame({"diff": -df.elo_diff, "home": 0, "goals": df.away_goals})
    return pd.concat([h, a])


tr_long = long_goals(train)
pois = PoissonRegressor(alpha=0).fit(tr_long[["diff", "home"]], tr_long.goals)


def outcome_probs(diff, home=True, maxg=8):
    lam_h = pois.predict(pd.DataFrame({"diff": [diff], "home": [1 if home else 0]}))[0]
    lam_a = pois.predict(pd.DataFrame({"diff": [-diff], "home": [0]}))[0]
    ph = [math.exp(-lam_h) * lam_h**k / factorial(k) for k in range(maxg + 1)]
    pa = [math.exp(-lam_a) * lam_a**k / factorial(k) for k in range(maxg + 1)]
    grid = np.outer(ph, pa)
    return lam_h, lam_a, float(np.tril(grid, -1).sum()), float(np.trace(grid)), float(np.triu(grid, 1).sum()), grid


pred_out, actual_out = [], []
for r in test.itertuples():
    _, _, pw, pd_, pl, _ = outcome_probs(r.elo_diff)
    pred_out.append(np.argmax([pw, pd_, pl]))
    actual_out.append(0 if r.home_goals > r.away_goals else 1 if r.home_goals == r.away_goals else 2)
pois_acc = float(np.mean(np.array(pred_out) == np.array(actual_out)))
pois_result = {
    "coef_diff_per_100": float(pois.coef_[0] * 100), "coef_home": float(pois.coef_[1]),
    "intercept": float(pois.intercept_),
    "test_accuracy_3way": pois_acc,
    "baseline_3way": float(max(np.bincount(actual_out)) / len(actual_out)),
}

# Current ratings for the predictor: every club's rating after its last match.
current_elo = {t: round(v) for t, v in elo3.items()}

# ---------- Leagues compared (by club country) ----------
nat_rows = []
for r in m.itertuples():
    nat_rows.append({"nation": r.home_country, "gf": r.home_goals, "ga": r.away_goals, "w": int(r.home_goals > r.away_goals), "season": r.season, "team": r.home})
    nat_rows.append({"nation": r.away_country, "gf": r.away_goals, "ga": r.home_goals, "w": int(r.away_goals > r.home_goals), "season": r.season, "team": r.away})
nd = pd.DataFrame(nat_rows)
best = tdf.groupby("country").stage_rank.max().to_dict()
nations = []
for nat, g in nd.groupby("nation"):
    nations.append({"nation": nat, "clubs": int(g.team.nunique()), "matches": int(len(g)),
                    "win_pct": round(100 * g.w.mean(), 1), "gf_pg": round(g.gf.mean(), 2),
                    "ga_pg": round(g.ga.mean(), 2), "best": ORDER[best.get(nat, 0)]})
nations.sort(key=lambda x: -x["win_pct"])

# The published stat lists: FBref for finished seasons; the season in progress from UEFA's feed, which runs to the
# latest match (FBref is no longer fetched and stops at Matchday 5 or 6). Each row names its source.
live_src = "UEFA" if player_source.uefa_available(CURRENT) else player_source.LABEL[SRC]
if adv is not None:
    pub = adv[adv.season.isin(["2024/25", "2025/26", "2026/27"])].assign(source=player_source.LABEL[SRC])
    if live_src == "UEFA":
        pub = pd.concat([pub[pub.season != CURRENT], player_source.uefa_season_stats(CURRENT).assign(source="UEFA")],
                        ignore_index=True)
    adv_out = pub[["pid"] + ADV_COLS + ["source"]].rename(columns={"pid": "id"})
    players["advanced"] = json.loads(adv_out.to_json(orient="records"))
    print(f"Loaded {len(adv_out)} advanced player-seasons; {CURRENT} from {live_src}")

# ---------- How far each player source runs in the season in progress ----------
# The Nth match a club played gives the matchday and date its player stats run to (player_source.club_coverage).
FBREF_CLUB = {"Manchester City": "Man City", "Manchester Utd": "Man United", "Paris SG": "PSG",
              "Sabah FK": "Sabah", "Shakhtar D.": "Shakhtar Donetsk"}
played_now = m[(m.season == CURRENT) & m["round"].str.startswith("Matchday")]
md_now = max((int(r.split()[-1]) for r in played_now["round"]), default=0)
coverage = {"season": CURRENT,
            # UEFA's goals and assists cover every match played (fetched with the results each matchday).
            "scoring": {"matchday": md_now, "date": played_now.date.max() if len(played_now) else None},
            "stats_source": live_src,
            "stats": player_source.club_coverage(pub if live_src == "UEFA" else adv, m, CURRENT,
                                                 "uefa" if live_src == "UEFA" else SRC, lambda t: FBREF_CLUB.get(t, t))
            if adv is not None else {}}
players["coverage"] = coverage
print(f"{live_src} coverage:", sorted({(v["matchday"]) for v in coverage["stats"].values()}), "matchdays")

out = {
    "generated": pd.Timestamp.now().strftime("%Y-%m-%d"),
    "seasons": seasons, "teams": tdf.to_dict("records"), "matches": matches_out,
    "players": players, "elo_history": elo_history, "all_teams": allteams, "format_effect": format_effect,
    "season_starts": {s_: int(m.index[m.season == s_][0]) for s_ in m.season.unique()},
    "match_dates": list(m.date),
    "nations": nations, "current_elo": current_elo,
    "models": {"poisson": pois_result, "logistic": logit_result, "linear_points": lin_result, "linear_progress": lin2_result,
               "elo": {"k": K, "home_advantage": HOME_ADV}},
}
(DATA / "app_data.json").write_text(json.dumps(out, ensure_ascii=False, default=lambda o: o.item() if hasattr(o, "item") else str(o)), encoding="utf-8")
print(json.dumps({k: v for k, v in out["models"].items() if k != "linear_points"}, indent=1, default=str)[:1500])
print(json.dumps(seasons, indent=1, ensure_ascii=False))
print("R2 points:", lin_result["r2"], lin_result["coef_goal_scored_per_game"], lin_result["coef_goal_conceded_per_game"])
