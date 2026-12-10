"""Score the logged predictions (data/predictions_log.csv) against the results.

Adds app_data["track_record"]: every logged prediction with its result once played, the
running accuracy and RPS of the model and of the Elo-only baseline logged beside it, and a
calibration table (predicted probability in 10% bins against how often it happened).

Read-only on the log: scoring never changes a logged row. A prediction is matched to its
result by season, round and clubs; it is scored only if it was logged before its match day.
"""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
LOG = DATA / "predictions_log.csv"
LOG_START = "2026-12-10"      # nothing before this is in the log, and nothing is backfilled
FIRST_ROUND = "Matchday 7"    # the first matchday whose fixtures were all logged before kickoff
OUTCOMES = ["H", "D", "A"]


def rps(p: list[float], o: int) -> float:
    """Ranked probability score for home/draw/away, as in predictor.py's evaluate()."""
    y = [1.0 if i == o else 0.0 for i in range(3)]
    cp, cy = [p[0], p[0] + p[1]], [y[0], y[0] + y[1]]
    return 0.5 * sum((a - b) ** 2 for a, b in zip(cp, cy))


def calibration(rows: list[dict], prefix: str) -> list[dict]:
    """Each match gives three predictions (home, draw, away); bin them by predicted probability."""
    bins = [{"lo": i / 10, "hi": (i + 1) / 10, "n": 0, "sum_p": 0.0, "hits": 0} for i in range(10)]
    for r in rows:
        for i, o in enumerate(OUTCOMES):
            p = r[f"{prefix}p_{['home', 'draw', 'away'][i]}"]
            b = bins[min(int(p * 10), 9)]
            b["n"] += 1
            b["sum_p"] += p
            b["hits"] += int(r["outcome"] == o)
    return [{"lo": b["lo"], "hi": b["hi"], "n": b["n"],
             "mean_p": round(b["sum_p"] / b["n"], 4) if b["n"] else None,
             "freq": round(b["hits"] / b["n"], 4) if b["n"] else None} for b in bins]


def main() -> None:
    app = json.loads((DATA / "app_data.json").read_text(encoding="utf-8"))
    with LOG.open(encoding="utf-8", newline="") as f:
        log = list(csv.DictReader(f))
    with (DATA / "matches.csv").open(encoding="utf-8", newline="") as f:
        results = {(r["season"], r["round"], r["home"], r["away"]): r for r in csv.DictReader(f)}

    num = ["xg_home", "xg_away", "p_home", "p_draw", "p_away",
           "base_xg_home", "base_xg_away", "base_p_home", "base_p_draw", "base_p_away"]
    rows = []
    for r in log:
        row = {k: (float(r[k]) if k in num else r[k]) for k in r}
        res = results.get((r["season"], r["round"], r["home"], r["away"]))
        row.update({"home_goals": None, "away_goals": None, "outcome": None,
                    "rps": None, "base_rps": None, "correct": None, "base_correct": None})
        if res and r["logged_at"][:10] < res["date"]:
            hg, ag = int(res["home_goals"]), int(res["away_goals"])
            o = 0 if hg > ag else 1 if hg == ag else 2
            p = [row["p_home"], row["p_draw"], row["p_away"]]
            b = [row["base_p_home"], row["base_p_draw"], row["base_p_away"]]
            row.update({"home_goals": hg, "away_goals": ag, "outcome": OUTCOMES[o], "date": res["date"],
                        "rps": round(rps(p, o), 4), "base_rps": round(rps(b, o), 4),
                        "correct": p.index(max(p)) == o, "base_correct": b.index(max(b)) == o})
        rows.append(row)
    rows.sort(key=lambda r: (r["date"], r["home"]))

    scored = [r for r in rows if r["outcome"] is not None]
    running, n, acc, bacc, s, bs = [], 0, 0, 0, 0.0, 0.0
    for d in sorted({r["date"] for r in scored}):
        day = [r for r in scored if r["date"] == d]
        n += len(day)
        acc += sum(r["correct"] for r in day); bacc += sum(r["base_correct"] for r in day)
        s += sum(r["rps"] for r in day); bs += sum(r["base_rps"] for r in day)
        running.append({"date": d, "round": day[0]["round"], "matches": len(day), "n": n,
                        "accuracy": round(acc / n, 4), "base_accuracy": round(bacc / n, 4),
                        "rps": round(s / n, 4), "base_rps": round(bs / n, 4)})

    first = min((r["logged_at"] for r in log), default=None)
    app["track_record"] = {
        "log_start": LOG_START, "first_round": FIRST_ROUND, "first_logged_at": first,
        "logged": len(rows), "scored": len(scored),
        "model": rows[-1]["model"] if rows else app["predictor"]["model"],
        "baseline": "Elo gap only",
        "summary": running[-1] if running else None,
        "running": running,
        "calibration": {"model": calibration(scored, ""), "baseline": calibration(scored, "base_")},
        "rows": rows,
    }
    (DATA / "app_data.json").write_text(json.dumps(app, ensure_ascii=False), encoding="utf-8")
    print(f"Track record: {len(rows)} logged predictions, {len(scored)} scored"
          + (f"; accuracy {running[-1]['accuracy']:.3f} v {running[-1]['base_accuracy']:.3f} Elo-only, "
             f"RPS {running[-1]['rps']:.4f} v {running[-1]['base_rps']:.4f}" if running else ""))


if __name__ == "__main__":
    main()
