"""Turn the saved Sportmonks responses (data/raw/sportmonks/, from fetch_sportmonks.py) into one row per
player per match, with club names as matches.csv spells them.

Writes (all gitignored under data/sportmonks/, never committed until the Sportmonks terms are confirmed):
  player_matches.csv   one row per player who played (minutes > 0), every stat type Sportmonks gave as a column
                       (lower-case developer name). Sportmonks leaves out a stat that is zero, so a blank means
                       "zero or not recorded"; coverage.csv says which stats each match records at all.
  coverage.csv         per season and stat: share of matches where any player has it, share of player-matches
  unmatched.csv        players with no name match in FBref's season totals for the same club and season

Fixtures are tied to matches.csv by date and score; club names are learnt from those ties (every pairing must be
the same each time) and the run stops on anything that does not tie up.
"""
from __future__ import annotations

import difflib
import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "sportmonks"
OUT = ROOT / "data" / "sportmonks"
SEASONS = ["2024/25", "2025/26", "2026/27"]
# Event types: 14 goal, 15 own goal, 16 penalty scored, 17 penalty missed
EV_GOAL, EV_OWN, EV_PEN, EV_PEN_MISS = 14, 15, 16, 17
POSITION = {24: "GK", 25: "DF", 26: "MF", 27: "FW"}


FOLD = str.maketrans({"ł": "l", "Ł": "L", "ø": "o", "Ø": "O", "đ": "d", "Đ": "D", "ı": "i", "ß": "ss", "æ": "ae", "Æ": "Ae"})


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s).translate(FOLD)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z ]", "", s.replace("-", " ")).strip()


def load(season: str) -> list[dict]:
    d = RAW / season.replace("/", "-")
    return [json.loads(f.read_text(encoding="utf-8"))["data"] for f in sorted(d.glob("fixture_*.json"))]


def score(fx: dict) -> dict[str, int]:
    """Goals at the end of play (extra time included, shoot-out not), by home/away."""
    s = {x["score"]["participant"]: x["score"]["goals"] for x in fx["scores"] if x["description"] == "CURRENT"}
    return s


def tie_fixtures(fixtures: dict[str, list[dict]], m: pd.DataFrame, fut: pd.DataFrame) -> tuple[dict[int, int], dict[str, str], list]:
    """fixture id -> matches.csv row, Sportmonks club name -> ours, and fixtures played but not yet in
    matches.csv (still in fixtures.csv: our results have not caught up; they are left out)."""
    names: dict[str, str] = {}
    ahead = []
    tie: dict[int, int] = {}
    pending = [(s, fx) for s, fl in fixtures.items() for fx in fl]
    for _ in range(10):
        left = []
        for season, fx in pending:
            home = next(p["name"] for p in fx["participants"] if p["meta"]["location"] == "home")
            away = next(p["name"] for p in fx["participants"] if p["meta"]["location"] == "away")
            sc = score(fx)
            day = fx["starting_at"][:10]
            c = m[(m.season == season) & (m.date == day) & (m.home_goals == sc["home"]) & (m.away_goals == sc["away"])]
            if home in names:
                c = c[c.home == names[home]]
            if away in names:
                c = c[c.away == names[away]]
            if len(c) == 1:
                i = c.index[0]
                for sm, ours in [(home, c.home.iat[0]), (away, c.away.iat[0])]:
                    assert names.get(sm, ours) == ours, f"{sm} is both {names[sm]} and {ours}"
                    names[sm] = ours
                assert i not in tie.values(), f"two fixtures tie to {m.loc[i].to_dict()}"
                tie[fx["id"]] = i
            elif len(c) == 0 and ((fut.season == season) & (fut.date == day)).any() and \
                    not ((m.season == season) & (m.date == day) & ((m.home == names.get(home)) | (m.away == names.get(away)))).any():
                ahead.append((season, fx))
            elif len(c) == 0:
                sys.exit(f"{season} {fx['name']} {day} {sc}: no match in matches.csv")
            else:
                left.append((season, fx))
        if not left:
            break
        pending = left
    assert not pending or not left, f"{len(left)} fixtures could not be tied: {[f['name'] for _, f in left[:5]]}"
    return tie, names, ahead


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    m = pd.read_csv(ROOT / "data" / "matches.csv")
    fixtures = {s: load(s) for s in SEASONS}
    tie, names, ahead = tie_fixtures(fixtures, m, pd.read_csv(ROOT / "data" / "fixtures.csv"))
    if ahead:
        print(f"Left out, not yet in matches.csv: " + ", ".join(f"{fx['name']} {fx['starting_at'][:10]}" for _, fx in ahead))
        for season, fx in ahead:
            fixtures[season].remove(fx)
    for s in SEASONS:
        ours = (m.season == s).sum()
        print(f"{s}: {len(fixtures[s])} Sportmonks fixtures tied to matches.csv ({ours} there)")
    renamed = {k: v for k, v in names.items() if k != v}
    print(f"Club names that differ ({len(renamed)}): " + ", ".join(f"{k} -> {v}" for k, v in sorted(renamed.items())))

    rows = []
    stat_matches = defaultdict(set)   # (season, stat) -> fixture ids where any player has it
    for season, fl in fixtures.items():
        for fx in fl:
            r = m.loc[tie[fx["id"]]]
            side = {p["id"]: p["meta"]["location"] for p in fx["participants"]}
            team = {p["id"]: names[p["name"]] for p in fx["participants"]}
            ev = defaultdict(lambda: defaultdict(int))
            club_of = {ln["player_id"]: ln["team_id"] for ln in fx["lineups"]}
            for e in fx["events"]:
                t = e["type_id"]
                # Some goals are filed as type 14 though they are own goals; the event's club (the one that benefits)
                # then differs from the scorer's own. The "info" text is not used: it is sometimes on the wrong event.
                if t == EV_GOAL and e.get("player_id") in club_of and club_of[e["player_id"]] != e["participant_id"]:
                    t = EV_OWN
                if t in (EV_GOAL, EV_OWN, EV_PEN, EV_PEN_MISS) and e.get("player_id"):
                    ev[e["player_id"]][t] += 1
            for ln in fx["lineups"]:
                d = {}
                for x in ln["details"]:
                    v = x["data"].get("value")
                    if isinstance(v, bool) or not isinstance(v, (int, float)):
                        continue
                    k = x["type"]["developer_name"].lower()
                    d[k] = v
                if not d.get("minutes_played"):
                    continue
                for k in d:
                    stat_matches[(season, k)].add(fx["id"])
                pid = ln["player_id"]
                rows.append({"season": season, "fixture_id": fx["id"], "date": r.date, "phase": r.phase, "round": r["round"],
                             "team": team[ln["team_id"]], "opp": r.away if side[ln["team_id"]] == "home" else r.home,
                             "home": side[ln["team_id"]] == "home",
                             "conceded": int(r.away_goals if side[ln["team_id"]] == "home" else r.home_goals),
                             "player_id": pid, "player": ln["player_name"],
                             "position": POSITION.get(ln["position_id"]), "started": ln["type_id"] == 11,
                             # Starters only: "row:column" in the line-up drawing (row 1 the keeper), for the roles.
                             "formation_field": ln.get("formation_field") if ln["type_id"] == 11 else None,
                             "ev_goals": ev[pid][EV_GOAL] + ev[pid][EV_PEN], "ev_pens": ev[pid][EV_PEN],
                             "ev_pens_missed": ev[pid][EV_PEN_MISS], "ev_own_goals": ev[pid][EV_OWN], **d})
    pm = pd.DataFrame(rows)
    stats = [c for c in pm.columns if c not in rows[0] or c in d]
    stats = sorted(set(pm.columns) - {"season", "fixture_id", "date", "phase", "round", "team", "opp", "home", "conceded", "player_id",
                                      "player", "position", "started", "formation_field", "ev_goals", "ev_pens", "ev_pens_missed",
                                      "ev_own_goals"})
    OUT.mkdir(parents=True, exist_ok=True)
    pm.to_csv(OUT / "player_matches.csv", index=False)

    cov = []
    for s in SEASONS:
        sub = pm[pm.season == s]
        nfx = sub.fixture_id.nunique()
        if not nfx:
            continue
        for k in stats:
            cov.append({"season": s, "stat": k, "matches_with_any": len(stat_matches[(s, k)]), "matches": nfx,
                        "pct_matches": round(100 * len(stat_matches[(s, k)]) / nfx, 1),
                        "pct_player_matches": round(100 * sub[k].notna().mean(), 1)})
    cov = pd.DataFrame(cov)
    cov.to_csv(OUT / "coverage.csv", index=False)

    print(f"Player rows: {len(pm)}")

    # Names against FBref's season totals, same club and season.
    adv = pd.read_csv(ROOT / "data" / "players_advanced.csv")
    fb_club = {"Manchester City": "Man City", "Manchester Utd": "Man United", "Paris SG": "PSG",
               "Sabah FK": "Sabah", "Shakhtar D.": "Shakhtar Donetsk", "RB Salzburg": "Salzburg",
               "Red Star": "Red Star Belgrade", "FC Copenhagen": "Copenhagen", "FC Kairat": "Kairat Almaty",
               "Frankfurt": "Eintracht Frankfurt", "Pafos FC": "Pafos", "Union SG": "Union Saint-Gilloise"}
    adv["club"] = adv.team.map(lambda t: fb_club.get(t, t))
    # One entry per player (by Sportmonks id) per club and season, with every spelling he has in its matches.
    tot = pm.groupby(["season", "team", "player_id"]).agg(minutes=("minutes_played", "sum"),
                                                          names=("player", lambda v: list(dict.fromkeys(v))))
    matched, unmatched = {}, []
    rules = [
        lambda n, k: n == k,                                          # same name (accents, case, hyphens ignored)
        lambda n, k: sorted(n.split()) == sorted(k.split()),          # same names in another order (Kim Min-jae)
        lambda n, k: len(n.split()) > 1 and len(k.split()) > 1 and n.split()[-1] == k.split()[-1] and n[0] == k[0],
        # one name inside the other on word boundaries ("Bremer" / "Gleison Bremer"); only when exactly one name at
        # the club fits, so "Gabriel" at a club with Gabriel Jesus and Gabriel Magalhães stays unmatched
        lambda n, k: len(n) > 3 and len(k) > 3 and (f" {n} " in f" {k} " or f" {k} " in f" {n} "),
    ]
    for (s, c), grp in tot.groupby(level=[0, 1]):
        pool = {norm(p): p for p in adv[(adv.season == s) & (adv.club == c)].player}
        left = dict(grp.reset_index().set_index("player_id").names.map(lambda ns: {norm(x) for x in ns}))
        taken = set()        # FBref names of this club and season already given to someone
        for rule in rules:   # every player tries the strictest rule before anyone tries a looser one
            for pid, ns in sorted(left.items()):
                cands = {p for k, p in pool.items() for n in ns if p not in taken and rule(n, k)}
                if len(cands) == 1:
                    matched[(s, pid)] = cands.pop()
                    taken.add(matched[(s, pid)])
            left = {pid: ns for pid, ns in left.items() if (s, pid) not in matched}
        for pid, ns in left.items():
            r = tot.loc[(s, c, pid)]
            close = difflib.get_close_matches(norm(r.names[0]), [k for k, p in pool.items() if p not in taken], n=1, cutoff=0.8)
            unmatched.append({"season": s, "club": c, "player": " / ".join(r.names), "player_id": pid,
                              "minutes": int(r.minutes), "suggested_fbref": pool[close[0]] if close else ""})
    pd.DataFrame(unmatched).to_csv(OUT / "unmatched.csv", index=False)
    pm["fbref_name"] = [matched.get((s, p)) for s, p in zip(pm.season, pm.player_id)]
    pm.to_csv(OUT / "player_matches.csv", index=False)
    print(f"Names: {len(matched)} player-seasons matched to FBref, {len(unmatched)} not")
    # The derived season totals, the only Sportmonks file that is committed (player_source.write_totals).
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import player_source
    tot = player_source.write_totals()
    print(f"Season totals: {len(tot)} player-seasons to {player_source.TOTALS_FILE.name}")


if __name__ == "__main__":
    main()
