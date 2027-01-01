"""What the player ratings measure, shared by the Champions League ratings (ratings.py) and the league ratings
(league_ratings.py), so the two never drift apart. Moved here unchanged from ratings.py on 14 Dec 2026.

STATS: key -> (label, direction: +1 higher is better, -1 lower is better, opponent-adjusted). BASE_* are FBref's
(and the start of every source's); SM_* are what Sportmonks adds. RATIO: rates, not divided by minutes (numerator,
denominator counts). COMPONENTS: each line-up role's jobs, a job being the mean of its stats' percentiles;
JOB_WEIGHTS: how much each job counts. A role in player_source.MERGED is dropped by the caller.
"""

BASE_STATS = {
    "np_goals": ("Non-penalty goals", 1, True), "assists": ("Assists", 1, True),
    "shots": ("Shots", 1, True), "shots_on_target": ("Shots on target", 1, True),
    "fouled": ("Fouls drawn", 1, False), "crosses": ("Crosses", 1, False),
    "tackles_won": ("Tackles won", 1, False), "interceptions": ("Interceptions", 1, False),
    "fouls": ("Fouls committed", -1, False),
    "save_pct": ("Save %", 1, False), "goals_against": ("Goals against", -1, True),
    "clean_sheets": ("Clean sheets", 1, False),
}

BASE_RATIO = {"save_pct": ("saves", "shots_on_target_against"), "pass_pct": ("accurate_passes", "passes")}

SM_STATS = {
    "key_passes": ("Key passes", 1, True), "passes": ("Passes", 1, False), "pass_pct": ("Pass accuracy %", 1, False),
    "final_third_passes": ("Passes in the final third", 1, False), "dribbles": ("Successful dribbles", 1, False),
    "duels_won": ("Duels won", 1, False), "aerials_won": ("Aerial duels won", 1, False),
    "clearances": ("Clearances", 1, False), "recoveries": ("Ball recoveries", 1, False),
    # Recorded in every match of all three seasons too (10 Dec 2026, coverage.csv), for all-round players.
    "touches": ("Touches", 1, False), "long_balls_won": ("Accurate long balls", 1, False),
    "blocks": ("Blocks", 1, False), "dispossessed": ("Dispossessed", -1, False),
    "duels_lost": ("Duels lost", -1, False), "accurate_crosses": ("Accurate crosses", 1, False),
    # Quality rather than volume: success rates (won over won plus lost) and how often he is dribbled past.
    "duel_pct": ("Duels won %", 1, False), "aerial_pct": ("Aerial duels won %", 1, False),
    "dribbled_past": ("Dribbled past", -1, False),
    # Recorded from 2025/26 only (player_source.SEASONAL): per 90 over the matches that record them.
    "chances_created": ("Chances created", 1, True), "big_chances_created": ("Big chances created", 1, True),
    # Team defence (centre-backs and full-backs, 11 Dec 2026): what his club conceded while he was on the pitch.
    "team_ga_on": ("Team goals conceded while on the pitch", -1, True),
    "team_sot_on": ("Team shots on target conceded while on the pitch", -1, True),
    # Rates added 16 Dec 2026 (the user: the best stats available; split-half tested one at a time, kept only where
    # stability rose): stand-ins for progressive passing, passing range, ball security and dribbling quality.
    "back_pass_pct": ("Backward passes %", -1, False), "long_ball_pct": ("Long ball accuracy %", 1, False),
    "loss_per_touch": ("Possession lost per 100 touches", -1, False), "dribble_pct": ("Dribble success %", 1, False),
    # Dribblers stopped: tackles over tackles plus times dribbled past (a stand-in for 1v1 defending).
    "stop_pct": ("Dribblers stopped %", 1, False),
    # Finishing and delivery quality, and how far forward his passing is.
    "shot_acc_pct": ("Shots on target %", 1, False), "conv_pct": ("Non-penalty goals per shot %", 1, False),
    "cross_pct": ("Cross accuracy %", 1, False), "ft_pass_pct": ("Passes in the final third %", 1, False),
}

SM_RATIO = {"duel_pct": ("duels_won", "duels_contested"), "aerial_pct": ("aerials_won", "aerials_contested"),
            "back_pass_pct": ("backward_passes", "passes"), "long_ball_pct": ("long_balls_won", "long_balls"),
            "loss_per_touch": ("possession_lost", "touches"), "dribble_pct": ("dribbles", "dribble_attempts"),
            "stop_pct": ("tackles", "challenges"),
            "shot_acc_pct": ("shots_on_target", "shots"), "conv_pct": ("np_goals", "shots"),
            "cross_pct": ("accurate_crosses", "crosses"), "ft_pass_pct": ("final_third_passes", "passes")}

COMPONENTS = {
    "GK": {"shot_stopping": ("Shot stopping", ["save_pct", "goals_against"]),
           "distribution": ("Distribution", ["pass_pct", "long_balls_won", "long_ball_pct"])},
    "CB": {"defending": ("Defensive actions", ["tackles_won", "interceptions", "clearances", "blocks"]),
           "duels": ("Duels", ["duel_pct", "aerial_pct", "dribbled_past"]),
           # Long-ball accuracy, not the count of accurate long balls (16 Dec 2026, the user: the count rewarded going
           # long, not passing well; split-half +0.016, CL +0.028).
           "passing": ("Passing", ["passes", "pass_pct", "long_ball_pct", "back_pass_pct"]),
           "team_defence": ("Team defence", ["team_ga_on", "team_sot_on"]),
           # Ball security (31 Dec 2026, the user asked for press resistance; Sportmonks records no pressures, so this is
           # the stand-in): how rarely he loses the ball. Split-half test, 10 splits: CB 0.283 -> 0.346, 9 of 10 better.
           "security": ("Ball security", ["loss_per_touch", "dispossessed"])},
    "FB": {"defending": ("Defending", ["tackles_won", "interceptions", "recoveries", "duel_pct", "dribbled_past"]),
           "passing": ("Passing", ["passes", "pass_pct", "final_third_passes"]),
           # Chances and big chances created in every creating job (16 Dec 2026, the user; split-half test: no change
           # in stability for full-backs, strikers or wingers). Recorded from 2025/26 (player_source.SEASONAL).
           "creating": ("Creating", ["assists", "key_passes", "accurate_crosses", "chances_created", "big_chances_created"]),
           "carrying": ("Carrying", ["dribbles", "dispossessed", "loss_per_touch"]),
           "team_defence": ("Team defence", ["team_ga_on", "team_sot_on"])},
    "CM": {"defending": ("Defending", ["tackles_won", "interceptions", "recoveries", "duel_pct"]),
           "passing": ("Passing", ["passes", "pass_pct", "final_third_passes", "long_balls_won"]),
           # Chances and big chances created (11 Dec 2026, the user's full midfielder rating): from 2025/26 on
           "creating": ("Creating", ["assists", "key_passes", "chances_created", "big_chances_created"]),
           "carrying": ("Carrying", ["dribbles", "dispossessed", "loss_per_touch"]),
           "scoring": ("Scoring", ["np_goals", "shots_on_target"])},
    "AM": {"creating": ("Creating", ["assists", "key_passes", "chances_created", "big_chances_created"]),
           "scoring": ("Scoring", ["np_goals", "shots_on_target"]),
           "carrying": ("Carrying", ["dribbles", "fouled", "dispossessed", "dribble_pct"]),
           "link": ("Link play", ["final_third_passes", "pass_pct"]),
           "work_rate": ("Work rate", ["tackles_won", "interceptions", "recoveries", "duels_won"])},
    "ST": {"scoring": ("Scoring", ["np_goals", "shots_on_target", "shots"]),
           "creating": ("Creating", ["assists", "key_passes", "accurate_crosses", "chances_created", "big_chances_created"]),
           "carrying": ("Carrying", ["dribbles", "fouled", "dispossessed", "loss_per_touch"]),
           "work_rate": ("Work rate", ["tackles_won", "interceptions", "recoveries", "duels_won"]),
           # Link play (1 Jan 2027, the same stats as AM link): hold-up and combination play, how well he keeps and moves
           # the ball on. Split-half test, 10 splits: ST 0.609 -> 0.694, 8 of 10 better.
           "link": ("Link play", ["final_third_passes", "pass_pct"])},
    "W": {"creating": ("Creating", ["assists", "key_passes", "accurate_crosses", "chances_created", "big_chances_created"]),
          "scoring": ("Scoring", ["np_goals", "shots_on_target", "shots"]),
          "carrying": ("Carrying", ["dribbles", "fouled", "dispossessed", "loss_per_touch"]),
          "work_rate": ("Work rate", ["tackles_won", "interceptions", "recoveries", "duels_won"])},
}
JOB_WEIGHTS = {"GK": {"shot_stopping": 2, "distribution": 1},
               "CB": {"defending": 1, "duels": 1, "passing": 1, "team_defence": 2, "security": 1},
               "FB": {"defending": 1, "passing": 1, "creating": 1, "carrying": 1, "team_defence": 1},
               "CM": {"defending": 2, "passing": 2, "creating": 1, "carrying": 1, "scoring": 1},
               "AM": {"creating": 2, "scoring": 1, "carrying": 1, "link": 1, "work_rate": 1},
               "ST": {"scoring": 2, "creating": 1, "carrying": 1, "work_rate": 1, "link": 1},
               "W": {"creating": 2, "scoring": 2, "carrying": 1, "work_rate": 1}}
# The stronger of two jobs takes the bigger weight (16 Dec 2026, the user): an attacking midfielder's creating and
# scoring trade weights when his scoring figure is higher, so a goal-scoring 10 and a creating 10 both count their
# main output double. Ties keep JOB_WEIGHTS. Split-half test: stability 0.631 -> 0.604 (scoring double for all: 0.582).
FLEX = {"AM": ("creating", "scoring")}
# A second way to be good at a role (1-2 Jan 2027, the user: "some are pure scorers while others are complete"): a
# player's role score is the better of the JOB_WEIGHTS sum and this one's, so a finisher is not marked down for the
# build-up play a complete forward is asked to do (link play alone took Haaland from 71 to 40). Split-half test, 10
# splits: see CLAUDE.md. Weights normalised like JOB_WEIGHTS; a job missing here counts 0.
ALT_WEIGHTS = {"ST": {"scoring": 3, "creating": 1, "carrying": 1, "work_rate": 1, "link": 0}}
ALT_LABEL = {"ST": "finisher"}


def alt_weights(g: str) -> dict | None:
    """The alternative job weights for role g, normalised to sum to 1 and rounded as ratings.py rounds JOB_WEIGHTS."""
    if g not in ALT_WEIGHTS:
        return None
    raw = ALT_WEIGHTS[g]
    return {c: round(raw.get(c, 0) / sum(raw.values()), 6) for c in COMPONENTS[g]}


def flex_weights(g: str, weights: dict, means: dict) -> dict:
    """weights for one player in role g, given his job figures: the FLEX pair swapped when the second is higher."""
    if g not in FLEX:
        return weights
    a, b = FLEX[g]
    if means[b] > means[a]:
        weights = {**weights, a: weights[b], b: weights[a]}
    return weights
