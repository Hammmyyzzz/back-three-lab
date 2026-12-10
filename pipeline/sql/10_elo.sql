-- Elo ratings, replayed match by match across all new-format seasons (analyze.py):
-- every club starts at 1500; K = 32; home advantage 60 (none in the final); a shoot-out is a draw;
-- the change is scaled by ln(margin + 1) + 1 for a win by margin > 0.
-- The state is one map of every club's rating, carried from match to match by a recursive query.
CREATE OR REPLACE TABLE elo_matches AS
WITH RECURSIVE replay(idx, ratings, home, away, pre_home, pre_away, post_home, post_away) AS (
    SELECT -1::BIGINT, MAP {}::MAP(VARCHAR, DOUBLE), NULL::VARCHAR, NULL::VARCHAR,
           NULL::DOUBLE, NULL::DOUBLE, NULL::DOUBLE, NULL::DOUBLE
    UNION ALL
    SELECT m.idx,
           map_concat(r.ratings, MAP([m.home, m.away], [s.eh + s.delta, s.ea - s.delta])),
           m.home, m.away, s.eh, s.ea, s.eh + s.delta, s.ea - s.delta
    FROM replay r
    JOIN matches_ordered m ON m.idx = r.idx + 1
    CROSS JOIN LATERAL (
        SELECT eh, ea,
               32 * (CASE WHEN abs(m.home_goals - m.away_goals) > 0
                          THEN ln(abs(m.home_goals - m.away_goals) + 1) + 1 ELSE 1 END)
                  * ((CASE WHEN m.home_goals > m.away_goals THEN 1.0
                           WHEN m.home_goals < m.away_goals THEN 0.0 ELSE 0.5 END)
                     - 1 / (1 + pow(10, (ea - eh - (CASE WHEN m.stage = 'Final' THEN 0 ELSE 60 END)) / 400))) AS delta
        FROM (SELECT coalesce(r.ratings[m.home], 1500.0) AS eh, coalesce(r.ratings[m.away], 1500.0) AS ea)
    ) s
)
SELECT r.idx, m.season, r.home, r.away, r.pre_home, r.pre_away, r.post_home, r.post_away
FROM replay r JOIN matches_ordered m USING (idx)
WHERE r.idx >= 0;

-- One row per club per match: its rating after the match (app_data elo_history keeps it rounded).
CREATE OR REPLACE TABLE elo_after AS
SELECT idx, season, home AS team, post_home AS elo FROM elo_matches
UNION ALL
SELECT idx, season, away AS team, post_away AS elo FROM elo_matches;

-- Rating after each club's last match of a season, and now.
CREATE OR REPLACE TABLE elo_season_end AS
SELECT season, team, arg_max(elo, idx) AS elo_end FROM elo_after GROUP BY season, team;

CREATE OR REPLACE TABLE elo_current AS
SELECT team, round_even(arg_max(elo, idx), 0)::INTEGER AS elo FROM elo_after GROUP BY team;
