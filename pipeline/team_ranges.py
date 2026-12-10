"""90% ranges for each club's goals scored and conceded per match, bootstrapped by match.

Adds app_data["team_ranges"], used where the Predictor sets two clubs side by side. For each
club, its new-format Champions League matches (2024/25 onward, from data/matches.csv) are
resampled with replacement, as many as it played, 2,000 times with a fixed seed; the 5th and
95th percentiles of the resampled goals per match are the 90% range. Penalty shoot-out goals
are not goals; extra-time goals count, as in the match score. Run after ratings.
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

DATA = Path(__file__).resolve().parents[1] / "data"
BOOT_N, BOOT_SEED, BOOT_CI = 2000, 20261210, (5, 95)   # the same settings as the player ranges

app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
m = pd.read_csv(DATA / "matches.csv").sort_values("date", kind="stable")
long = pd.concat([
    pd.DataFrame({"team": m.home, "gf": m.home_goals, "ga": m.away_goals}),
    pd.DataFrame({"team": m.away, "gf": m.away_goals, "ga": m.home_goals}),
])
rng = np.random.default_rng(BOOT_SEED)
teams = {}
for team, g in sorted(long.groupby("team"), key=lambda x: x[0]):
    n = len(g)
    W = rng.multinomial(n, np.full(n, 1 / n), size=BOOT_N) / n      # resampled match weights, rows sum to 1
    out = {"matches": int(n)}
    for k in ("gf", "ga"):
        x = g[k].to_numpy(float)
        lo, hi = np.percentile(W @ x, BOOT_CI)
        out[k] = {"value": round(float(x.mean()), 3), "range": [round(float(lo), 3), round(float(hi), 3)]}
    teams[team] = out

app["team_ranges"] = {"resamples": BOOT_N, "seed": BOOT_SEED, "interval": 90, "unit": "match",
                      "seasons": sorted(m.season.unique()), "teams": teams}
(DATA / "app_data.json").write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
t = teams.get("Arsenal")
print(f"Team ranges for {len(teams)} clubs; Arsenal {t['matches']} matches, scored {t['gf']['value']} {t['gf']['range']}, "
      f"conceded {t['ga']['value']} {t['ga']['range']}" if t else f"Team ranges for {len(teams)} clubs")
