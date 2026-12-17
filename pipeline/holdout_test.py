"""Held-out (split-half) test for changes to the CL player ratings. Writes nothing.

How a ratings change is kept or dropped (CLAUDE.md): it must predict Champions League matches the rating has not seen
better than what it replaces. This runs ratings.py up to its scopes (definitions and match rows only; nothing is
written), then for each split puts a random half of the CL matches in A and the rest in B, rates A's players three ways
and scores each by Spearman against B's role-average rating (players rated in both halves in the same role):
  none      every figure pulled towards the role's average (no league data)
  equal     the league prior, the five leagues counted as equally strong
  strength  the league prior with each league scaled by its strength (league_prior.league_strength, live since
            17 Dec 2026)
To test another change, add a variant to VARIANTS. Needs the local Sportmonks files (data/sportmonks/, gitignored), so
it runs on the machine that fetched them, not in CI. Seeds 1000 + split number, so a run is repeatable.

Result of 17 Dec 2026 (30 splits, 450, 450): mean none 0.443, equal 0.495, strength 0.499 (22 of 30 better).
About 1 to 2 minutes a split.

Usage: .venv\Scripts\python.exe pipeline/holdout_test.py [SPLITS=30] [MIN_MINUTES=450] [K=450]
"""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import spearmanr

REPO = Path(__file__).resolve().parents[1]
src = (REPO / "pipeline" / "ratings.py").read_text(encoding="utf-8")
cut = src.index("# League prior (league_prior.py): all three seasons")
ns = {"__file__": str(REPO / "pipeline" / "ratings.py"), "__name__": "ratings_holdout"}
sys.path.insert(0, str(REPO / "pipeline"))
args = sys.argv[1:] + [None] * 3
SPLITS, MINM, K = int(args[0] or 30), int(args[1] or 450), float(args[2] or 450)
sys.argv = [sys.argv[0]]   # ratings.py reads its own flags
exec(compile(src[:cut], "ratings.py", "exec"), ns)

import league_prior as LP  # noqa: E402

VARIANTS = {"none": None, "equal": LP.relative(strength=None), "strength": LP.relative(strength=True)}
Scope, pm_played = ns["Scope"], ns["pm_played"]
games = np.array(sorted(pm_played.game_id.unique()))


def ratings(sc):
    out = {}
    for p in sc.ids:
        g = sc.main[p]
        r = sc.group(p, g)["rating"]
        if r is not None:
            out[p] = (g, r)
    return out


res = []
for i in range(SPLITS):
    rng = np.random.default_rng(1000 + i)
    a = set(rng.choice(games, len(games) // 2, replace=False))
    A, B = pm_played[pm_played.game_id.isin(a)], pm_played[~pm_played.game_id.isin(a)]
    truth = ratings(Scope(B, MINM, K))
    row = {}
    for name, league in VARIANTS.items():
        pred = ratings(Scope(A, MINM, K, league=league))
        both = [p for p in pred if p in truth and pred[p][0] == truth[p][0]]
        row[name] = spearmanr([pred[p][1] for p in both], [truth[p][1] for p in both]).statistic
        row["n"] = len(both)
    res.append(row)
    print(f"split {i + 1:2}: n={row['n']}  none {row['none']:.3f}  equal {row['equal']:.3f}  strength {row['strength']:.3f}", flush=True)

R = pd.DataFrame(res)
print(f"\nmean Spearman  none {R.none.mean():.3f}  equal {R.equal.mean():.3f}  strength {R.strength.mean():.3f}")
print(f"strength beats equal in {(R.strength > R.equal).sum()} of {len(R)} splits "
      f"(mean gain {(R.strength - R.equal).mean():+.4f}, sd {(R.strength - R.equal).std():.4f})")
