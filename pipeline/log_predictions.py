"""Append the model's forecast for every not-yet-played fixture to data/predictions_log.csv.

Run by the scheduled workflow (update_live.py --log-predictions), right after simulate.py
has made fresh forecasts from the latest results. The rules that keep the log honest:

  * Append only. The file is opened in append mode; old rows are never rewritten, and the
    script checks afterwards that the bytes before the new rows are exactly as they were.
    tests/test_predictions_log.py fails if any committed row ever changes.
  * One row per fixture, the first time it is seen. A fixture already in the log is skipped,
    so a forecast is never updated as kickoff gets closer.
  * Only fixtures dated after today (Europe/Paris, the date the fixture list uses) and
    without a result, so no forecast can be made once a result might be known.
  * Each row carries when it was logged (UTC), the model and the code version that made it,
    and the data version: the date of the latest result the model had seen.

Each row also logs the Elo-gap-only baseline (predictor.json "elo_only") made at the same
moment, so the Track record page compares both on the same matches. Nothing is backfilled:
the log starts on 10 December 2026, so its first matchday is Matchday 7.
"""
import csv
import json
import math
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
from scipy.stats import poisson

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
LOG = DATA / "predictions_log.csv"
LOCAL_TZ = ZoneInfo("Europe/Paris")
COLUMNS = ["logged_at", "model", "model_version", "data_version", "season", "round", "date", "home", "away",
           "xg_home", "xg_away", "p_home", "p_draw", "p_away",
           "base_xg_home", "base_xg_away", "base_p_home", "base_p_draw", "base_p_away"]


def key(r) -> tuple:
    return (r["season"], r["round"], r["home"], r["away"])


def code_version() -> str:
    sha = os.environ.get("GITHUB_SHA")
    if not sha:
        try:
            sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
        except (OSError, subprocess.CalledProcessError):
            return "unknown"
    return sha.strip()[:7]


def baseline(pr: dict, home: str, away: str) -> tuple[float, float, float, float, float]:
    """Elo-gap-only Poisson model; outcome probabilities from the 0-10 goals grid, no Dixon-Coles."""
    e = pr["elo_only"]
    gap = (pr["teams"][home]["elo"] - pr["teams"][away]["elo"]) / 100
    lh = math.exp(e["intercept"] + e["coef"].get("home", 0) + e["coef"]["elo"] * gap)
    la = math.exp(e["intercept"] + e["coef"]["elo"] * -gap)
    g = np.outer(poisson.pmf(np.arange(11), lh), poisson.pmf(np.arange(11), la))
    g /= g.sum()
    return lh, la, float(np.tril(g, -1).sum()), float(np.trace(g)), float(np.triu(g, 1).sum())


def read_log() -> list[dict]:
    if not LOG.exists():
        return []
    with LOG.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def main() -> None:
    app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
    pr = json.loads((DATA / "predictor.json").read_text(encoding="utf-8"))
    with (DATA / "fixtures.csv").open(encoding="utf-8", newline="") as f:
        fixtures = {(r["date"], r["home"], r["away"]): r for r in csv.DictReader(f)}
    with (DATA / "matches.csv").open(encoding="utf-8", newline="") as f:
        played = list(csv.DictReader(f))
    results = {key(r) for r in played}
    data_version = max(r["date"] for r in played)
    today = datetime.now(LOCAL_TZ).date().isoformat()
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    version = code_version()

    seen = {key(r) for r in read_log()}
    new = []
    for u in app["upcoming"]:
        fx = fixtures[(u["date"], u["home"], u["away"])]
        row = {"season": fx["season"], "round": fx["round"], "date": u["date"], "home": u["home"], "away": u["away"]}
        if key(row) in seen or key(row) in results or u["date"] <= today or u["date"] <= data_version:
            continue
        bh, ba, bph, bpd, bpa = baseline(pr, u["home"], u["away"])
        row.update({
            "logged_at": now, "model": pr["model"], "model_version": version, "data_version": data_version,
            "xg_home": u["xg_home"], "xg_away": u["xg_away"],
            "p_home": u["p_home"], "p_draw": u["p_draw"], "p_away": u["p_away"],
            "base_xg_home": round(bh, 2), "base_xg_away": round(ba, 2),
            "base_p_home": round(bph, 3), "base_p_draw": round(bpd, 3), "base_p_away": round(bpa, 3),
        })
        new.append(row)
        seen.add(key(row))

    before = LOG.read_bytes() if LOG.exists() else b""
    if before and not before.endswith(b"\n"):
        sys.exit("predictions_log.csv does not end with a newline; it was edited by hand. Not appending.")
    with LOG.open("a", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS, lineterminator="\n")
        if not before:
            w.writeheader()
        w.writerows(new)
    if not LOG.read_bytes().startswith(before):
        sys.exit("predictions_log.csv: existing rows changed while appending. Stopping.")
    rounds = sorted({r["round"] for r in new})
    print(f"Predictions log: {len(new)} new fixtures logged ({', '.join(rounds) or 'none'}); "
          f"data through {data_version}, code {version}; {len(seen)} fixtures in the log")


if __name__ == "__main__":
    main()
