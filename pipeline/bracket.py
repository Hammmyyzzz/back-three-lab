"""Knockout-phase simulation for 2026/27: the play-offs, round of 16, quarter-finals, semi-finals and final.

simulate.py calls `simulate_knockout` with the same 10,000 league-phase runs it uses for the live odds, so a
club's top-eight chance is identical on the Simulator and the Bracket page. The rules come from bracket_rules.py.

Each run:
  * League positions 1-24 from that run's final table (the real table once all 144 matches are played).
  * The draws: each path k (bracket_rules) has three coin flips, which club of the top-8 pair, of the seeded
    play-off pair and of the unseeded play-off pair goes into the half holding league position 1. Every draw
    outcome is equally likely; once real pairings are known (data/raw/cl_2026-27_knockout.csv, written by
    update_live.py from football-data.org) only the draw outcomes that produce them are kept.
  * Each two-legged tie: goals in each leg from the tested goals model (predictor.json, the same `lam` as the
    league-phase simulation), with home advantage for whoever is at home in that leg. Level on aggregate:
    30 minutes of extra time at the second leg's ground (a third of the 90-minute scoring rate), then penalties
    as a coin flip (only 3 shoot-outs in our data, far too few to model).
  * The final: one match at a neutral ground, except that the club whose stadium hosts it plays at home
    (2026/27: the Estadio Metropolitano, Atlético Madrid; no one else, Real Madrid included).
  * Legs already played use the real score; ties already decided use the real winner.

Output (`app_data.json` "bracket"): each club's chance of reaching each round and winning, the most likely
occupant of every slot of the bracket (with the next most likely), each club's likely opponents by round, and
the model's chance for any possible tie (for "Make your own bracket").
"""
import itertools
import math

import numpy as np
from scipy.optimize import linear_sum_assignment
from scipy.stats import poisson

import bracket_rules as br

ET_SHARE = 30 / 90       # extra time: 30 minutes at the 90-minute scoring rate
PATHS = [1, 2, 3, 4]
ROUND_KEYS = ["ko", "r16", "qf", "sf", "final", "win"]
MAX_G = 16               # goal grid for exact tie probabilities


def make_lam(PR):
    """Expected goals for `team` against `opp` (home 1 or 0) from the tested goals model in predictor.json.
    The same maths as predictor.py, web/src/data.ts and app/index.html."""
    def lam(team, opp, home):
        a, b = PR["teams"][team], PR["teams"][opp]
        c = PR["coef"]
        x = PR["intercept"] + a["att"] + b["def"] + c.get("home", 0) * home
        x += c.get("elo", 0) * (a["elo"] - b["elo"]) / 100
        x += c.get("country", 0) * (a["country"] - b["country"])
        return math.exp(x)
    return lam


# ---------- exact tie probabilities (for the page's own bracket and as a check on the simulation) ----------
def _pmf(lam):
    return poisson.pmf(np.arange(MAX_G), lam)


def _p_more(px, py):
    """P(X > Y), P(X == Y) for independent goal counts with pmfs px, py."""
    joint = np.outer(px, py)
    return float(np.tril(joint, -1).sum()), float(np.trace(joint))


def p_two_legs(lam, x, y):
    """Chance that x goes through against y over two legs, y at home in the second leg."""
    gx = _pmf(lam(x, y, 1) + lam(x, y, 0))   # x at home in leg 1, away in leg 2
    gy = _pmf(lam(y, x, 0) + lam(y, x, 1))
    win, level = _p_more(gx, gy)
    ex, ey = _pmf(lam(x, y, 0) * ET_SHARE), _pmf(lam(y, x, 1) * ET_SHARE)
    ewin, elevel = _p_more(ex, ey)
    return win + level * (ewin + 0.5 * elevel)


def p_final(lam, x, y, home_club=None):
    """Chance that x wins a one-match final against y (home advantage only for the stadium's own club)."""
    hx, hy = int(x == home_club), int(y == home_club)
    gx, gy = _pmf(lam(x, y, hx)), _pmf(lam(y, x, hy))
    win, level = _p_more(gx, gy)
    ewin, elevel = _p_more(_pmf(lam(x, y, hx) * ET_SHARE), _pmf(lam(y, x, hy) * ET_SHARE))
    return win + level * (ewin + 0.5 * elevel)


# ---------- draw outcomes ----------
# A draw outcome: for each path k, bits (t, s, u) = 1 if the second club of the top-8 / seeded / unseeded pair
# is in half 0. Half 0 is always the half holding league position 1 (so t for path 1 is 0).
def all_draws():
    out = []
    for bits in itertools.product([0, 1], repeat=11):
        d = {1: (0, bits[0], bits[1])}
        for i, k in enumerate([2, 3, 4]):
            d[k] = tuple(bits[2 + 3 * i: 5 + 3 * i])
        out.append(d)
    return out


def encode_draw(draw):
    """A draw outcome as an 11-bit number: bits, lowest first, path 1 (s, u), path 2 (t, s, u), path 3, path 4.
    web/src/bracket.ts decodes the same way."""
    bits = list(draw[1][1:]) + [b for k in (2, 3, 4) for b in draw[k]]
    return sum(b << i for i, b in enumerate(bits))


def slot_positions(draw):
    """{(half, k): (top position, seeded play-off position, unseeded play-off position)}."""
    out = {}
    for k in PATHS:
        for h in (0, 1):
            pick = []
            for bit, pair in zip(draw[k], (br.TOP[k], br.PO_SEEDED[k], br.PO_UNSEEDED[k])):
                # bit 1: the pair's second club is in half 0
                in_half0 = pair[1] if bit else pair[0]
                pick.append(in_half0 if h == 0 else (pair[0] if bit else pair[1]))
            out[(h, k)] = tuple(pick)
    return out


def consistent_draws(table_pos, ties, decided):
    """Draw outcomes that produce every real pairing.

    table_pos: club -> league position (the final table); ties: [(round, club a, club b)];
    decided: {(round, frozenset(clubs)): winner} for ties already settled (to follow clubs into later rounds)."""
    draws = []
    for d in all_draws():
        occ = _slot_clubs(slot_positions(d), table_pos, decided)
        if all(_tie_fits(occ, table_pos, rnd, a, b) for rnd, a, b in ties):
            draws.append(d)
    return draws


def _slot_clubs(slots, table_pos, decided):
    """For one draw outcome: the clubs that can still occupy each slot, given decided ties."""
    club_at = {p: c for c, p in table_pos.items()}
    occ = {}
    for (h, k), (tp, sp, up) in slots.items():
        po = {club_at[sp], club_at[up]}
        w = decided.get(("Playoffs", frozenset(po)))
        occ[("po", h, k)] = po
        occ[("r16in", h, k)] = {w} if w else po
        r16 = {club_at[tp]} | occ[("r16in", h, k)]
        occ[("r16", h, k)] = r16
    for h in (0, 1):
        for j, (k1, k2) in enumerate(br.QF_PATHS):
            side = []
            for k in (k1, k2):
                cands = occ[("r16", h, k)]
                w = next((decided[(r, f)] for (r, f) in decided if r == "Round of 16" and f <= cands and len(f) == 2), None)
                side.append({w} if w else cands)
            occ[("qf", h, j)] = side
    return occ


def _tie_fits(occ, table_pos, rnd, a, b):
    if rnd == "Playoffs":
        return any(occ[("po", h, k)] == {a, b} for h in (0, 1) for k in PATHS)
    if rnd == "Round of 16":
        return any({a, b} <= occ[("r16", h, k)] and table_pos[min((a, b), key=table_pos.get)] <= 8
                   for h in (0, 1) for k in PATHS)
    if rnd == "Quarterfinals":
        return any((a in s0 and b in s1) or (b in s0 and a in s1)
                   for h in (0, 1) for j in (0, 1) for s0, s1 in [occ[("qf", h, j)]])
    if rnd == "Semifinals":
        return any((a in set().union(*occ[("qf", h, 0)]) and b in set().union(*occ[("qf", h, 1)])) or
                   (b in set().union(*occ[("qf", h, 0)]) and a in set().union(*occ[("qf", h, 1)])) for h in (0, 1))
    return True   # the final: the two semi-final winners, whatever the draw


# ---------- the simulation ----------
def coupled(g, L, L2, rng2):
    """A Poisson(L2) draw tied to the Poisson(L) draw g: one uniform, chosen at random inside the slice of the
    Poisson(L) CDF that gives g, pushed through the Poisson(L2) CDF. The result has exactly the Poisson(L2)
    distribution, equals g wherever L2 == L, and moves only as far as the change in rate moves it, so the two
    runs differ by the change and not by fresh noise."""
    lo, hi = poisson.cdf(g - 1, L), poisson.cdf(g, L)
    u = lo + rng2.random(np.shape(g)) * (hi - lo)
    return np.where(L2 == L, g, np.maximum(poisson.ppf(u, L2), 0).astype(int))


def simulate_knockout(clubs, rank, lam, rng, legs, season="2026/27", fixed_table=None, adjusted=None):
    """clubs: club names (index order of `rank`); rank: sims x clubs league positions;
    legs: real knockout legs, dicts with round, leg, home, away, home_goals, away_goals, decided, status;
    fixed_table: club -> position when the league phase is complete (then `rank` is ignored).

    adjusted: optional second run with known absences (availability.py), not part of the tested model:
    {"rank": its league positions, "factor": f(round, leg) -> (attack, defence) arrays by club, "rng": a
    separate generator}. It shares the draw outcomes and coin flips and ties every goal count to the tested
    run's (`coupled`); the tested run's own random numbers are untouched. Its reach odds go in "adjusted"."""
    n, nc = rank.shape
    ix = {c: i for i, c in enumerate(clubs)}
    Lh = np.array([[lam(a, b, 1) if a != b else 0 for b in clubs] for a in clubs])
    La = np.array([[lam(a, b, 0) if a != b else 0 for b in clubs] for a in clubs])
    home_club = br.final_home_club(season)

    if fixed_table is not None:
        rank = np.tile(np.array([fixed_table[c] for c in clubs]), (n, 1))
    pos_club = np.zeros((n, 37), int)
    pos_club[np.arange(n)[:, None], rank] = np.arange(nc)[None, :]
    if adjusted is not None:
        rank2 = rank if fixed_table is not None else adjusted["rank"]
        pos_club2 = np.zeros((n, 37), int)
        pos_club2[np.arange(n)[:, None], rank2] = np.arange(nc)[None, :]
        rng2, factor = adjusted["rng"], adjusted["factor"]

    played = [l for l in legs if l["status"] == "played"]
    ties_known = sorted({(l["round"], *sorted((l["home"], l["away"]))) for l in legs})
    decided = _decided(played)
    if ties_known and fixed_table is None:
        raise ValueError("knockout pairings exist but the league phase is not complete")
    if ties_known:
        draws = consistent_draws(fixed_table, ties_known, decided)
        if not draws:
            raise ValueError("no draw outcome produces the real pairings: they break the rules in bracket_rules.py")
    else:
        draws = all_draws()
    pick = rng.integers(0, len(draws), n)
    D = np.array([[draws[i][k] for k in PATHS] for i in range(len(draws))])[pick]   # n x 4 x 3

    def club(pos_arr, table=None):
        return (pos_club if table is None else table)[np.arange(n), pos_arr]

    # slot occupants
    def pair_pos(k, which, h):
        pair = (br.TOP[k], br.PO_SEEDED[k], br.PO_UNSEEDED[k])[which]
        bit = D[:, k - 1, which]
        first_in_half0 = bit == 0
        return np.where(first_in_half0 == (h == 0), pair[0], pair[1])

    leg_by = {}
    for l in played:
        leg_by[(l["round"], l["home"], l["away"])] = l
    win_by = {(r, f): w for (r, f), w in decided.items()}

    def tie(x, y, rnd, base=None):
        """x and y: club index arrays; y hosts the second leg. Returns the winner array and the draws behind it.
        With `base` (the tested run's draws for the same slot) it is the adjusted run: rates scaled by each
        leg's absence factors, goal counts coupled to the tested run's."""
        if base is None:
            L = [Lh[x, y], La[y, x], Lh[y, x], La[x, y], Lh[y, x] * ET_SHARE, La[x, y] * ET_SHARE]
            g = [rng.poisson(l) for l in L]   # g1x, g1y, g2y, g2x, e_y, e_x
            coin = rng.random(n) < 0.5
        else:
            Lb, gb, coin = base
            a1, d1 = factor(rnd, 1)
            a2, d2 = factor(rnd, 2)
            L = [Lh[x, y] * a1[x] * d1[y], La[y, x] * a1[y] * d1[x], Lh[y, x] * a2[y] * d2[x],
                 La[x, y] * a2[x] * d2[y], Lh[y, x] * ET_SHARE * a2[y] * d2[x], La[x, y] * ET_SHARE * a2[x] * d2[y]]
            g = [coupled(gi, li, l2, rng2) for gi, li, l2 in zip(gb, Lb, L)]
        draws = (L, [gi.copy() for gi in g], coin)
        g1x, g1y, g2y, g2x, e_y, e_x = g
        for (r, h_, a_), l in leg_by.items():
            if r != rnd or l["leg"] != 1:
                continue
            m = (x == ix[h_]) & (y == ix[a_])
            g1x[m], g1y[m] = l["home_goals"], l["away_goals"]
        ax, ay = g1x + g2x, g1y + g2y
        w = np.where(ax > ay, x, np.where(ay > ax, y,
                     np.where(e_x > e_y, x, np.where(e_y > e_x, y, np.where(coin, x, y)))))
        for (r, f), win in win_by.items():
            if r != rnd:
                continue
            a_, b_ = tuple(f)
            m = ((x == ix[a_]) & (y == ix[b_])) | ((x == ix[b_]) & (y == ix[a_]))
            w[m] = ix[win]
        return w, draws

    def final(x, y, base=None):
        hx = (np.array(clubs)[x] == home_club).astype(int) if home_club else np.zeros(n, int)
        hy = (np.array(clubs)[y] == home_club).astype(int) if home_club else np.zeros(n, int)
        lx = np.where(hx == 1, Lh[x, y], La[x, y]); ly = np.where(hy == 1, Lh[y, x], La[y, x])
        if base is None:
            L = [lx, ly, lx * ET_SHARE, ly * ET_SHARE]
            gx, gy = rng.poisson(lx), rng.poisson(ly)
            ex, ey = rng.poisson(lx * ET_SHARE), rng.poisson(ly * ET_SHARE)
            coin = rng.random(n) < 0.5
        else:
            Lb, gb, coin = base
            a, d = factor("Final", 1)
            lx, ly = lx * a[x] * d[y], ly * a[y] * d[x]
            L = [lx, ly, lx * ET_SHARE, ly * ET_SHARE]
            gx, gy, ex, ey = (coupled(gi, li, l2, rng2) for gi, li, l2 in zip(gb, Lb, L))
        draws = (L, [gx, gy, ex, ey], coin)
        w = np.where(gx > gy, x, np.where(gy > gx, y, np.where(ex > ey, x, np.where(ey > ex, y, np.where(coin, x, y)))))
        for (r, f), win in win_by.items():
            if r == "Final":
                a_, b_ = tuple(f)
                m = ((x == ix[a_]) & (y == ix[b_])) | ((x == ix[b_]) & (y == ix[a_]))
                w[m] = ix[win]
        return w, draws

    S = {}       # slot name -> club index array
    S2 = {}      # the same for the adjusted run (only with `adjusted`)
    adj = adjusted is not None

    def play(name, fn, a, b, *rnd):
        """The winner of slots a v b into slot `name`, in the tested run and (coupled) in the adjusted one."""
        S[name], base = fn(S[a], S[b], *rnd)
        if adj:
            S2[name], _ = fn(S2[a], S2[b], *rnd, base=base)

    for h in (0, 1):
        for k in PATHS:
            T, Sd, U = (club(pair_pos(k, i, h)) for i in range(3))
            S[f"po{h}{k}s"], S[f"po{h}{k}u"], S[f"r16{h}{k}t"] = Sd, U, T
            if adj:
                T2, Sd2, U2 = (club(pair_pos(k, i, h), pos_club2) for i in range(3))
                S2[f"po{h}{k}s"], S2[f"po{h}{k}u"], S2[f"r16{h}{k}t"] = Sd2, U2, T2
            play(f"po{h}{k}w", tie, f"po{h}{k}u", f"po{h}{k}s", "Playoffs")          # seeded club hosts the second leg
            play(f"r16{h}{k}w", tie, f"po{h}{k}w", f"r16{h}{k}t", "Round of 16")     # top-8 club hosts the second leg
        for j, (k1, k2) in enumerate(br.QF_PATHS):
            # the 1/2 (or 3/4) slot holds the better seeding position and hosts the second leg
            play(f"qf{h}{j}w", tie, f"r16{h}{k2}w", f"r16{h}{k1}w", "Quarterfinals")
        play(f"sf{h}w", tie, f"qf{h}1w", f"qf{h}0w", "Semifinals")   # the 1/2 path hosts the second leg
    play("champion", final, "sf0w", "sf1w")

    # ---- summaries
    def share(mask_counts):
        return np.bincount(mask_counts, minlength=nc) / n

    def reach_of(S, rank):
        return {
            "ko": ((rank >= 1) & (rank <= 24)).mean(0),
            "top8": (rank <= 8).mean(0),
            "r16": share(np.concatenate([S[f"r16{h}{k}t"] for h in (0, 1) for k in PATHS] +
                                        [S[f"po{h}{k}w"] for h in (0, 1) for k in PATHS])),
            "qf": share(np.concatenate([S[f"r16{h}{k}w"] for h in (0, 1) for k in PATHS])),
            "sf": share(np.concatenate([S[f"qf{h}{j}w"] for h in (0, 1) for j in (0, 1)])),
            "final": share(np.concatenate([S["sf0w"], S["sf1w"]])),
            "win": share(S["champion"]),
        }

    reach = reach_of(S, rank)

    def top(arr, k=3):
        c = np.bincount(arr, minlength=nc) / n
        o = np.argsort(-c, kind="stable")[:k]
        return [[clubs[i], round(float(c[i]), 4)] for i in o if c[i] > 0]

    slots = {name: top(arr) for name, arr in S.items()}

    # likely opponents by round, given the club gets there
    pairs = {
        "po": [(S[f"po{h}{k}s"], S[f"po{h}{k}u"]) for h in (0, 1) for k in PATHS],
        "r16": [(S[f"r16{h}{k}t"], S[f"po{h}{k}w"]) for h in (0, 1) for k in PATHS],
        "qf": [(S[f"r16{h}{k1}w"], S[f"r16{h}{k2}w"]) for h in (0, 1) for k1, k2 in br.QF_PATHS],
        "sf": [(S[f"qf{h}0w"], S[f"qf{h}1w"]) for h in (0, 1)],
        "final": [(S["sf0w"], S["sf1w"])],
    }
    opponents = {c: {} for c in clubs}
    for rnd, plist in pairs.items():
        cnt = np.zeros((nc, nc))
        for a, b in plist:
            np.add.at(cnt, (a, b), 1); np.add.at(cnt, (b, a), 1)
        for i, c in enumerate(clubs):
            tot = cnt[i].sum()
            if tot == 0:
                continue
            o = np.argsort(-cnt[i], kind="stable")[:3]
            opponents[c][rnd] = [[clubs[j], round(float(cnt[i, j] / tot), 3)] for j in o if cnt[i, j] > 0]

    out = {"reach": {c: {k: round(float(v[i]), 4) for k, v in reach.items()} for i, c in enumerate(clubs)},
           "slots": slots, "opponents": opponents, "draws_possible": len(draws),
           "draw_outcomes": draws}
    if adj:
        r2 = reach_of(S2, rank2)
        out["adjusted"] = {c: {k: round(float(v[i]), 4) for k, v in r2.items()} for i, c in enumerate(clubs)}
    return out


def _decided(played):
    """{(round, frozenset(two clubs)): winner} for ties whose last leg is played."""
    out = {}
    by_tie = {}
    for l in played:
        by_tie.setdefault((l["round"], frozenset((l["home"], l["away"]))), []).append(l)
    for (rnd, f), ls in by_tie.items():
        if rnd == "Final":
            l = ls[0]
            out[(rnd, f)] = _leg_winner(l, l["home_goals"], l["away_goals"])
            continue
        if not any(l["leg"] == 2 for l in ls):
            continue
        if len(ls) != 2:
            raise ValueError(f"second leg played without a first leg: {sorted(f)}")
        l1, l2 = sorted(ls, key=lambda l: l["leg"])
        agg_home2 = l2["home_goals"] + l1["away_goals"]   # second-leg host's aggregate
        agg_away2 = l2["away_goals"] + l1["home_goals"]
        out[(rnd, f)] = _leg_winner(l2, agg_home2, agg_away2)
    return out


def _leg_winner(l, h, a):
    if h != a:
        return l["home"] if h > a else l["away"]
    d = str(l.get("decided", ""))
    if not d.startswith("PEN"):
        raise ValueError(f"level tie without a shoot-out: {l['home']} v {l['away']}")
    x, y = map(int, d.split()[1].split("-"))
    return l["home"] if x > y else l["away"]


def likely_table(clubs, rank):
    """The single most likely league finish: assign clubs to positions 1-36 maximising the summed log
    chance of each club finishing exactly there (Hungarian method)."""
    n, nc = rank.shape
    p = np.stack([(rank == r).mean(0) for r in range(1, nc + 1)], axis=1)   # club x position
    cost = -np.log(p + 1e-6)
    rows, cols = linear_sum_assignment(cost)
    return {clubs[r]: int(c) + 1 for r, c in zip(rows, cols)}


def tie_matrices(clubs, lam, season="2026/27"):
    """Model chances for every possible tie: two_legs[x][y] = x goes through with y at home in the second
    leg; final[x][y] = x wins the final. Rounded to 3 places."""
    home = br.final_home_club(season)
    two = [[round(p_two_legs(lam, x, y), 3) if x != y else None for y in clubs] for x in clubs]
    fin = [[round(p_final(lam, x, y, home), 3) if x != y else None for y in clubs] for x in clubs]
    return {"clubs": list(clubs), "two_legs": two, "final": fin}


# ---------- checking real knockout fixtures against the rules (update_live.py stops on any problem) ----------
def held_positions(table, decided):
    """Seeding position each club holds now: its own league position, or the better position of a club it
    knocked out (bracket_rules: never recalculated)."""
    held = dict(table)
    for rnd in br.ROUNDS:
        for (r, f), w in decided.items():
            if r == rnd:
                held[w] = min(held[c] for c in f)
    return held


def check_knockout(table, legs, season="2026/27"):
    """Problems (list of text) with real knockout legs: the pairings must come from a possible draw under
    bracket_rules, each tie must have its legs in order with the hosts swapped, and the right club must host
    the second leg. table: club -> final league position."""
    problems = []
    by_tie = {}
    for l in legs:
        by_tie.setdefault((l["round"], frozenset((l["home"], l["away"]))), []).append(l)
    for (rnd, f), ls in by_tie.items():
        names = " v ".join(sorted(f))
        if rnd not in br.ROUNDS:
            problems.append(f"{names}: unknown round {rnd!r}")
            continue
        if any(c not in table for c in f):
            problems.append(f"{names}: club not in the league phase")
            continue
        legs_n = sorted(l["leg"] for l in ls)
        if rnd == "Final":
            if legs_n != [1]:
                problems.append(f"{names}: the final is one match, found legs {legs_n}")
            continue
        if legs_n not in ([1], [2], [1, 2]):
            problems.append(f"{names} ({rnd}): legs {legs_n}")
            continue
        if legs_n == [1, 2]:
            l1, l2 = sorted(ls, key=lambda l: l["leg"])
            if (l1["home"], l1["away"]) != (l2["away"], l2["home"]):
                problems.append(f"{names} ({rnd}): the second leg does not swap the hosts")
            if str(l1["date"]) >= str(l2["date"]):
                problems.append(f"{names} ({rnd}): second leg not after the first")
    if problems:
        return problems
    played = [l for l in legs if l["status"] == "played"]
    try:
        decided = _decided(played)
    except ValueError as e:
        return [str(e)]
    ties = sorted({(l["round"], *sorted((l["home"], l["away"]))) for l in legs})
    if not consistent_draws(table, ties, decided):
        problems.append("the pairings cannot come from any draw under UEFA's rules (bracket_rules.py): "
                        + "; ".join(f"{r}: {a} v {b}" for r, a, b in ties))
        return problems
    # Return-leg hosts: positions held before the round (results of earlier rounds only).
    for (rnd, f), ls in by_tie.items():
        if rnd == "Final":
            continue
        earlier = {k: w for k, w in decided.items() if br.ROUNDS.index(k[0]) < br.ROUNDS.index(rnd)}
        held = held_positions(table, earlier)
        if not br.seeded_hosts_return(season, rnd):
            continue
        better = min(f, key=held.get)
        for l in ls:
            host2 = l["home"] if l["leg"] == 2 else l["away"]
            if host2 != better:
                problems.append(f"{' v '.join(sorted(f))} ({rnd}): {host2} hosts the second leg, but {better} "
                                f"holds the better position ({held[better]})")
                break
    return problems
