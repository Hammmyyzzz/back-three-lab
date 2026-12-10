-- Matches in the order every analysis replays them: by date, then as listed in matches.csv
-- (analyze.py: sort_values("date", kind="stable")). idx is the 0-based match index used in elo_history.
CREATE OR REPLACE TABLE matches_ordered AS
SELECT
    row_number() OVER (ORDER BY date, file_row) - 1 AS idx,
    *,
    CASE
        WHEN phase = 'League' THEN 'League phase'
        WHEN phase = 'Playoffs' THEN 'Knockout play-offs'
        WHEN round = 'Quarterfinals' THEN 'Quarter-finals'
        WHEN round = 'Semifinals' THEN 'Semi-finals'
        ELSE round                                   -- 'Round of 16', 'Final'
    END AS stage,
    home_goals + away_goals AS total_goals
FROM matches;

-- Stage order (analyze.py ORDER): the index is stage_rank.
CREATE OR REPLACE TABLE stage_order AS
SELECT * FROM (VALUES
    (0, 'In progress'), (1, 'League phase'), (2, 'Knockout play-offs'), (3, 'Round of 16'),
    (4, 'Quarter-finals'), (5, 'Semi-finals'), (6, 'Final'), (7, 'Winners')) AS t(stage_rank, stage);
