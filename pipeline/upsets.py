"""What counts as an upset on the Matches and team pages.

A match is an upset when the side that won it had less than a 20% chance (1 in 5) of winning before kick-off,
by the model's pre-match home / draw / away probabilities (simulate.py attaches them to each match from
predictor.json's `prematch`). The rule is the same for home and away winners.

The winner is the side with more goals in the recorded score, extra time included. A draw is never an
upset, and neither is a shoot-out: a tie settled on penalties was drawn on the day. A match with no
pre-match forecast (the first matchday of 2024/25, with no earlier new-format match to fit on) is not
an upset.
"""
from __future__ import annotations

UPSET_MAX = 0.20  # the winner's pre-match chance must be below this (1 in 5)


def winner_chance(hg: int, ag: int, p_home: float | None, p_away: float | None) -> float | None:
    """The winning side's pre-match chance of winning; None after a draw or without a forecast."""
    if hg == ag:
        return None
    p = p_home if hg > ag else p_away
    return None if p is None else float(p)


def is_upset(hg: int, ag: int, p_home: float | None, p_away: float | None) -> bool:
    """True when the winner was given under UPSET_MAX before kick-off."""
    p = winner_chance(hg, ag, p_home, p_away)
    return p is not None and p < UPSET_MAX
