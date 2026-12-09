"""Regenerate the Results table in README.md from data/predictor.json.

Rewrites everything between <!-- results:start --> and <!-- results:end -->,
so the numbers in the README always match the latest walk-forward test. The
scheduled update workflow runs it and commits README.md with the new data.

Run after predictor.py. Stops with an error if the markers are missing or the
holdout count doesn't match the 2026/27 matches in data/matches.csv.
"""
import json
import re
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
README = ROOT / "README.md"
START, END = "<!-- results:start -->", "<!-- results:end -->"
FULL_MATCHDAY = 18  # 36 clubs, 18 games per league-phase matchday


def coverage(rounds):
    """'Matchdays 1-5 and the first 11 games of Matchday 6' from the 2026/27 rounds played."""
    counts = rounds.value_counts()
    league = {int(r.split()[-1]): n for r, n in counts.items() if r.startswith("Matchday")}
    if len(league) != len(counts):
        return f"{len(rounds)} matches"  # knockout rounds too: just give the count
    full = [md for md in sorted(league) if league[md] == FULL_MATCHDAY]
    part = [md for md in sorted(league) if league[md] != FULL_MATCHDAY]
    bits = []
    if full:
        contiguous = full == list(range(full[0], full[-1] + 1))
        if len(full) == 1:
            bits.append(f"Matchday {full[0]}")
        elif contiguous:
            bits.append(f"Matchdays {full[0]}-{full[-1]}")
        else:
            bits.append("Matchdays " + ", ".join(map(str, full)))
    for md in part:
        bits.append(f"the first {league[md]} games of Matchday {md}")
    return " and ".join(bits) if bits else "no matches yet"


def block(nl="\n"):
    pr = json.loads((ROOT / "data" / "predictor.json").read_text(encoding="utf-8"))
    rep = pr["report"]
    n, tune_n = rep["holdout_matches"], rep["tune_matches"]
    m = pd.read_csv(ROOT / "data" / "matches.csv")
    hold = m[m.season == "2026/27"]
    if len(hold) != n:
        sys.exit(f"ERROR: predictor.json holds out {n} matches but matches.csv has {len(hold)} for 2026/27; rerun predictor.py")
    c, e = rep["holdout"]["chosen"], rep["holdout"]["elo_only"]
    right_c, right_e = round(c["accuracy_1x2"] * n), round(e["accuracy_1x2"] * n)
    gap = right_c - right_e
    if gap == 0:
        acc_line = f"Both models picked the right result in {right_c} of {n} matches"
    else:
        word = "match" if abs(gap) == 1 else "matches"
        acc_line = (f"The accuracy gap is {abs(gap)} {word} out of {n} ({right_c} correct against {right_e}"
                    f"{'' if gap > 0 else ', in the Elo-only model’s favour'})")
    better_rps = c["rps"] < e["rps"]
    rps_line = ("the clearer gain is in RPS, which scores the full probabilities rather than only the most likely result"
                if better_rps else "RPS, which scores the full probabilities, does not favour this model on this sample")
    return nl.join([
        f"Held-out check on **{n} matches of 2026/27** ({coverage(hold['round'])}),",
        "predicted walk-forward. Generated from `data/predictor.json` by `pipeline/readme_results.py`",
        f"after every update; last results on {hold.date.max()}." if n else "after every update.",
        "",
        "| | This model | Elo-only model |",
        "|---|---:|---:|",
        f"| Correct result (win/draw/loss) | {c['accuracy_1x2'] * 100:.1f}% | {e['accuracy_1x2'] * 100:.1f}% |",
        f"| RPS (lower is better) | {c['rps']:.3f} | {e['rps']:.3f} |",
        f"| Goals MAE per team | {c['goals_mae']:.3f} | {e['goals_mae']:.3f} |",
        "",
        f"{acc_line}; {rps_line}. Settings were chosen on all {tune_n} matches of 2025/26.",
    ])


def main():
    text = README.read_bytes().decode("utf-8")
    nl = "\r\n" if "\r\n" in text else "\n"  # keep the file's own line endings
    pattern = re.compile(re.escape(START) + r".*?" + re.escape(END), re.S)
    if len(pattern.findall(text)) != 1:
        sys.exit(f"ERROR: README.md needs exactly one {START} ... {END} block")
    new = pattern.sub(lambda _: f"{START}{nl}{block(nl)}{nl}{END}", text)
    if new != text:
        README.write_bytes(new.encode("utf-8"))
        print("README.md results table updated")
    else:
        print("README.md results table already current")


if __name__ == "__main__":
    main()
