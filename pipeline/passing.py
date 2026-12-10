"""2024/25 passing, dribbling and duels from API-Football: adds `passing` to app_data.json.

A separate view, kept out of the three-season statistical rating: API-Football's free plan has
2024/25 only, so these figures cover one season. Reads data/api_football_2024-25.csv (from
fetch_api_football.py), FBref's 2024/25 season totals (data/players_advanced.csv) for names,
clubs and positions, and data/api_football_aliases.csv for name pairs the user has confirmed.

Rules:
- Empty fields. API-Football leaves a count empty when nothing was recorded, so empty can mean 0
  or missing. In a match where the player has minutes and at least one detailed stat recorded
  (passes, shots, tackles, duels, dribbles or fouls), an empty count is 0. Where he has minutes
  but none of those, every stat from that match is missing and its minutes leave the per-90s.
- Names. A player is matched by club plus name: his API-Football name, with accents, case,
  dots and hyphens ignored, equal to an FBref name at the same club, or a confirmed alias. Nothing
  is guessed: every unmatched name is written to data/api_football_unmatched.csv with its club,
  minutes and the closest FBref name at that club, for the user to confirm or reject.
- Completeness. The view is published only when all 189 matches are in. Until then `passing`
  holds the count alone, so half a season (nearly all league phase) never ranks anyone.
  PASSING_PREVIEW=1 writes the partial figures to web/preview/ instead (gitignored, local only).
"""
from __future__ import annotations

import difflib
import json
import os
import re
import unicodedata
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SRC = DATA / "api_football_2024-25.csv"
ALIASES = DATA / "api_football_aliases.csv"
UNMATCHED = DATA / "api_football_unmatched.csv"
PREVIEW = ROOT / "web" / "preview" / "passing_PREVIEW_partial.json"
SEASON, MAIN_DRAW = "2024/25", 189
MIN_MINUTES = 450          # five full matches of recorded minutes in the one season
GROUPS = ["GK", "DF", "MF", "FW"]
BOOT_N, BOOT_SEED, BOOT_CI = 2000, 20261210, (5, 95)
# Same list as ratings.py: FBref club spellings -> the names used in matches.csv.
FBREF_CLUB = {"Manchester City": "Man City", "Manchester Utd": "Man United", "Paris SG": "PSG",
              "Sabah FK": "Sabah", "Shakhtar D.": "Shakhtar Donetsk", "RB Salzburg": "Salzburg",
              "Red Star": "Red Star Belgrade", "FC Copenhagen": "Copenhagen", "FC Kairat": "Kairat Almaty",
              "Frankfurt": "Eintracht Frankfurt", "Pafos FC": "Pafos", "Union SG": "Union Saint-Gilloise"}

DETAIL = ["passes", "passes_accurate", "key_passes", "dribbles_att", "dribbles_won", "dribbled_past", "duels",
          "duels_won", "tackles", "interceptions", "blocks", "shots", "shots_on", "fouls_drawn", "fouls_committed"]
STATS = {
    "passes": "Passes", "pass_pct": "Pass accuracy", "key_passes": "Key passes",
    "dribbles_won": "Successful dribbles", "duels_won": "Duels won",
}
PER90 = ["passes", "key_passes", "dribbles_won", "duels_won"]


def norm(name: str) -> str:
    s = unicodedata.normalize("NFKD", str(name))
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = s.replace("ø", "o").replace("ł", "l").replace("ß", "ss").replace("đ", "d").replace("æ", "ae").replace("ı", "i")
    s = re.sub(r"[.\-'’`]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


app_path = DATA / "app_data.json"
app = json.loads(app_path.read_text(encoding="utf-8"))
base = {"source": "API-Football", "season": SEASON, "of": MAIN_DRAW, "min_minutes": MIN_MINUTES,
        "stats": {k: {"label": v, "per90": k in PER90} for k, v in STATS.items()}}

if not SRC.exists():
    app["passing"] = {**base, "complete": False, "matches": 0, "players": []}
    app_path.write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
    raise SystemExit(f"passing: {SRC.name} not found; nothing to add")

api = pd.read_csv(SRC)
n_matches = int(api.fixture.nunique())
complete = n_matches == MAIN_DRAW
if not complete and os.environ.get("PASSING_PREVIEW") == "1" and os.environ.get("PASSING_PREVIEW_MIN"):
    MIN_MINUTES = int(os.environ["PASSING_PREVIEW_MIN"])   # local preview only; the published view always uses 450

# FBref 2024/25 season rows: names, clubs, minutes and positions.
fb = pd.read_csv(DATA / "players_advanced.csv")
fb = fb[fb.season == SEASON].copy()
fb["club"] = fb.team.map(lambda t: FBREF_CLUB.get(t, t))
fb["key"] = fb.player.map(norm)

# Clubs: API-Football and FBref spell some clubs differently, so pair each API club with the FBref
# club that shares the most player names; every pairing must be one-to-one and clear.
api["key"] = api.player.map(norm)
api_names = api.groupby("team").key.apply(set)
fb_names = fb.groupby("club").key.apply(set)
club_of = {}
for t, names in api_names.items():
    best = sorted(((len(names & fn), c) for c, fn in fb_names.items()), reverse=True)
    (top, c), (second, _) = best[0], best[1]
    assert top >= 5 and top >= 3 * max(second, 1), f"passing: no clear FBref club for {t} ({best[:2]})"
    club_of[t] = c
assert len(set(club_of.values())) == len(club_of), "passing: two API clubs paired with one FBref club"
api["club"] = api.team.map(club_of)

# Names: exact (normalised) at the same club, or a confirmed alias.
alias = {}
if ALIASES.exists():
    al = pd.read_csv(ALIASES)
    alias = {(r.club, norm(r.api_name)): r.fbref_name for r in al.itertuples()}
fb_by = {(r.club, r.key): r.player for r in fb.itertuples()}
api["fbref"] = [alias.get((c, k)) or fb_by.get((c, k)) for c, k in zip(api.club, api.key)]

un = api[api.fbref.isna()].groupby(["club", "player"], as_index=False).agg(
    player_id=("player_id", "first"), minutes=("minutes", "sum"), matches=("fixture", "nunique"))
matched_fb = set(api.fbref.dropna())
rows = []
for r in un.itertuples():
    pool = fb[(fb.club == r.club) & ~fb.player.isin(matched_fb)]
    cand = difflib.get_close_matches(norm(r.player), pool.key.tolist(), n=1, cutoff=0.0)
    hit = pool[pool.key == cand[0]].iloc[0] if cand else None
    rows.append({"club": r.club, "api_name": r.player, "api_player_id": r.player_id, "api_minutes": int(r.minutes),
                 "api_matches": int(r.matches),
                 "closest_fbref": "" if hit is None else hit.player,
                 "fbref_minutes": "" if hit is None else int(hit.minutes),
                 "similarity": "" if hit is None else round(difflib.SequenceMatcher(None, norm(r.player), hit.key).ratio(), 2)})
pd.DataFrame(rows, columns=["club", "api_name", "api_player_id", "api_minutes", "api_matches", "closest_fbref",
                            "fbref_minutes", "similarity"]).sort_values(["club", "api_minutes"], ascending=[True, False]) \
    .to_csv(UNMATCHED, index=False, lineterminator="\n")

# Empty fields: 0 where the match has detailed stats for the player, otherwise missing.
api["recorded"] = api[DETAIL].notna().any(axis=1)
for c in DETAIL:
    api.loc[api.recorded, c] = api.loc[api.recorded, c].fillna(0)
m = api[api.fbref.notna()].copy()
rec = m[m.recorded]

# Position: the player's FBref 2024/25 position (the club where he played most, first listed role).
pos = fb.sort_values("minutes", ascending=False).drop_duplicates("player").set_index("player").position.str[:2]


def figures(rows: pd.DataFrame, W: np.ndarray | None = None) -> dict[str, np.ndarray]:
    """Per-90s and pass accuracy for a player's recorded matches; W (resamples x matches) weights them."""
    w = np.ones((1, len(rows))) if W is None else W
    mins = w @ rows.minutes.to_numpy(float)
    out = {}
    with np.errstate(divide="ignore", invalid="ignore"):
        for k in PER90:
            out[k] = (w @ rows[k].to_numpy(float)) / mins * 90
        att = w @ rows.passes.to_numpy(float)
        out["pass_pct"] = np.where(att > 0, 100 * (w @ rows.passes_accurate.to_numpy(float)) / att, np.nan)
    return out


players = {}
for name, g in rec.groupby("fbref"):
    mins = int(g.minutes.sum())
    f = figures(g)
    players[name] = {"player": name, "clubs": sorted(g.club.unique()), "position": pos.get(name),
                     "matches": int(g.fixture.nunique()), "minutes": mins,
                     "minutes_all": int(m[m.fbref == name].minutes.sum()),
                     "per90": {k: (None if np.isnan(v[0]) else round(float(v[0]), 3)) for k, v in f.items()}, "rows": g}

eligible = {n: p for n, p in players.items() if p["minutes"] >= MIN_MINUTES and p["position"] in GROUPS}
pop = {(gr, k): np.sort([p["per90"][k] for p in eligible.values() if p["position"] == gr and p["per90"][k] is not None])
       for gr in GROUPS for k in STATS}


def pct(v, ref):
    v = np.asarray(v, float)
    return 100 * (np.searchsorted(ref, v, "left") + np.searchsorted(ref, v, "right")) / 2 / len(ref)


rng = np.random.default_rng(BOOT_SEED)
out = []
for name in sorted(eligible):
    p = eligible[name]
    g = p.pop("rows")
    M = len(g)
    W = rng.multinomial(M, np.full(M, 1 / M), size=BOOT_N).astype(float)
    sample = figures(g, W)
    ci, ci_pct, pc = {}, {}, {}
    for k in STATS:
        ref = pop[(p["position"], k)]
        v = p["per90"][k]
        pc[k] = None if v is None or not len(ref) else round(float(pct(v, ref)), 1)
        x = sample[k][~np.isnan(sample[k])]
        if v is None or len(x) < BOOT_N * 0.9:
            ci[k] = ci_pct[k] = None
            continue
        lo, hi = np.percentile(x, BOOT_CI)
        ci[k] = [round(float(lo), 3), round(float(hi), 3)]
        a, b = pct([lo, hi], ref)
        ci_pct[k] = [round(float(a), 1), round(float(b), 1)]
    out.append({**p, "pct": pc, "ci": {"matches": M, "per90": ci, "pct": ci_pct}})
for p in players.values():
    p.pop("rows", None)

minutes_all, minutes_rec = int(api.minutes.sum()), int(api[api.recorded].minutes.sum())
summary = {
    **base, "complete": complete, "matches": n_matches, "min_minutes": MIN_MINUTES,
    "rounds": api.drop_duplicates("fixture")["round"].map(lambda r: "League phase" if r.startswith("League Stage") else r)
        .value_counts().to_dict(),
    "coverage": {"player_matches": int(len(api)), "recorded": int(api.recorded.sum()),
                 "minutes": minutes_all, "minutes_recorded": minutes_rec},
    "names": {"api_players": int(api.groupby(["club", "player"]).ngroups), "matched": int(m.groupby(["club", "player"]).ngroups),
              "aliases": len(alias), "unmatched": len(rows), "unmatched_minutes": int(un.minutes.sum())},
    "peers": {gr: int(sum(p["position"] == gr for p in eligible.values())) for gr in GROUPS},
    "bootstrap": {"resamples": BOOT_N, "seed": BOOT_SEED, "interval": 90, "unit": "match", "percentiles": list(BOOT_CI)},
}
print(f"passing: {n_matches} of {MAIN_DRAW} matches; {summary['names']['matched']} of {summary['names']['api_players']} "
      f"API-Football names matched ({len(alias)} by confirmed alias), {len(rows)} unmatched "
      f"({summary['names']['unmatched_minutes']:,} minutes) -> {UNMATCHED.name}; {len(out)} players with {MIN_MINUTES}+ recorded minutes; "
      f"{minutes_rec / max(minutes_all, 1):.1%} of minutes have detailed stats")

if complete:
    app["passing"] = {**summary, "players": out}
    if PREVIEW.exists():
        PREVIEW.unlink()
else:
    # Not published: only the count, so the live site keeps the view hidden.
    app["passing"] = {**base, "complete": False, "matches": n_matches, "players": []}
    print(f"passing: view stays hidden until all {MAIN_DRAW} matches are in")
    if os.environ.get("PASSING_PREVIEW") == "1":
        PREVIEW.parent.mkdir(parents=True, exist_ok=True)
        PREVIEW.write_text(json.dumps({**summary, "preview": True, "players": out}, ensure_ascii=False), encoding="utf-8")
        print(f"passing: PREVIEW of the partial season written to {PREVIEW.relative_to(ROOT)} (local only, never deployed)")
app_path.write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
