"""UEFA's knockout-phase rules for the 36-team format, in one place (Regulations 2026/27, Articles 19-22).

  * League positions 1-8 go to the round of 16, 9-24 to the knockout phase play-offs, 25-36 are out (Art. 19.01).
  * Play-offs (19.02): seeded pairs 9/10, 11/12, 13/14, 15/16 meet unseeded pairs 23/24, 21/22, 19/20, 17/18;
    the draw decides which club of each pair meets which. The seeded club hosts the return leg.
  * Round of 16 (19.03): each top-8 pair meets the winners of one play-off path: 1/2 the 15/16 v 17/18 ties,
    3/4 the 13/14 v 19/20 ties, 5/6 the 11/12 v 21/22 ties, 7/8 the 9/10 v 23/24 ties. The draw puts the two
    clubs of each pair into opposite halves. The top-8 club hosts the return leg.
  * Quarter-finals and semi-finals (19.04, Annex B): fixed, no draw. In each half the 1/2 slot meets the 7/8 slot
    and the 3/4 slot meets the 5/6 slot; the semi-final is the 1/2 path v the 3/4 path. A club that knocks out a
    seeded club takes over its seeding position (never recalculated).
  * Home order (from 2025/26): positions 1-4 host the quarter-final return leg, 1-2 the semi-final return leg,
    which is always the better position held. In 2024/25 a draw after the round of 16 set it (ESPN, 10 Feb 2025).
  * Ties level on aggregate: two 15-minute periods of extra time at the end of the second leg, then penalties
    (Art. 21.01; no away goals). The final is one match at a predetermined stadium (Art. 22.01).

The Annex B diagram itself is an image; the slot structure here is the one both real brackets (2024/25 and
2025/26) follow, checked by tests/test_bracket_rules.py.

"Path" k (1-4) names the four groups that meet in the round of 16: path 1 is league positions 1/2 with the
play-off ties of 15/16 v 17/18, and so on. Each half of the bracket holds one round-of-16 tie from every path.
"""

ROUNDS = ["Playoffs", "Round of 16", "Quarterfinals", "Semifinals", "Final"]

TOP = {1: (1, 2), 2: (3, 4), 3: (5, 6), 4: (7, 8)}            # round of 16 seeds, by path
PO_SEEDED = {1: (15, 16), 2: (13, 14), 3: (11, 12), 4: (9, 10)}  # play-off seeded pair, by path
PO_UNSEEDED = {1: (17, 18), 2: (19, 20), 3: (21, 22), 4: (23, 24)}
QF_PATHS = [(1, 4), (2, 3)]   # in each half: path 1 meets path 4, path 2 meets path 3; the winners meet in the semi

# The final's stadium and the club, if any, that plays its home games there (that club alone gets home advantage).
FINAL_VENUE = {
    "2024/25": {"stadium": "Allianz Arena, Munich", "home_club": "Bayern Munich"},
    "2025/26": {"stadium": "Puskás Aréna, Budapest", "home_club": None},
    "2026/27": {"stadium": "Estadio Metropolitano, Madrid", "home_club": "Atlético Madrid"},
}


def path_of(pos: int) -> int:
    """The path (1-4) of a league position 1-24."""
    for k in TOP:
        if pos in TOP[k] or pos in PO_SEEDED[k] or pos in PO_UNSEEDED[k]:
            return k
    raise ValueError(f"league position {pos} is not in the knockout phase")


def qf_partner(k: int) -> int:
    return {1: 4, 4: 1, 2: 3, 3: 2}[k]


def seeded_hosts_return(season: str, rnd: str) -> bool:
    """True when the club holding the better seeding position plays the return leg at home.
    False for 2024/25 quarter-finals and semi-finals, whose order was drawn."""
    if rnd in ("Playoffs", "Round of 16"):
        return True
    if rnd in ("Quarterfinals", "Semifinals"):
        return season >= "2025/26"
    raise ValueError(rnd)


# The knockout calendar: the last day of each leg's window (a match counts inside an absence only if the player
# is out to that day). Used only for the absence adjustment (availability.py), never for the tested model.
# Source: UEFA's 2026/27 match calendar as listed on Wikipedia's 2026-27 UEFA Champions League page (checked
# 10 Dec 2026): play-offs 16-17 / 23-24 Feb, round of 16 9-10 / 16-17 Mar, quarter-finals 6-7 / 13-14 Apr,
# semi-finals 27-28 Apr / 4-5 May, final 5 Jun 2027.
KO_CALENDAR = {
    "2026/27": {"Playoffs": ("2027-02-17", "2027-02-24"), "Round of 16": ("2027-03-10", "2027-03-17"),
                "Quarterfinals": ("2027-04-07", "2027-04-14"), "Semifinals": ("2027-04-28", "2027-05-05"),
                "Final": ("2027-06-05",)},
}

def final_home_club(season: str):
    return FINAL_VENUE.get(season, {}).get("home_club")
