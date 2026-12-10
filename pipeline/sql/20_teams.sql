-- Team-season tables (analyze.py "Team-season tables", "Strength of schedule").
-- Every match seen from each club's side.
CREATE OR REPLACE TABLE club_matches AS
SELECT idx, season, phase, stage, home AS team, home_country AS country, away AS opponent,
       home_goals AS gf, away_goals AS ga, ht_home AS ht_for, ht_away AS ht_against, TRUE AS at_home
FROM matches_ordered
UNION ALL
SELECT idx, season, phase, stage, away, away_country, home, away_goals, home_goals, ht_away, ht_home, FALSE
FROM matches_ordered;

-- The winner of each season's final (a shoot-out score is recorded as 'PEN a-b', home first).
CREATE OR REPLACE TABLE champions AS
SELECT season,
       CASE WHEN decided LIKE 'PEN%'
            THEN CASE WHEN split_part(split_part(decided, ' ', 2), '-', 1)::INTEGER
                         > split_part(split_part(decided, ' ', 2), '-', 2)::INTEGER THEN home ELSE away END
            WHEN home_goals > away_goals THEN home ELSE away END AS champion
FROM matches_ordered
WHERE stage = 'Final';

CREATE OR REPLACE TABLE team_seasons AS
WITH base AS (
    SELECT season, team,
           -- the club's country as listed for its first home match (its first away match if it had none)
           coalesce(arg_min(country, idx) FILTER (WHERE at_home), arg_min(country, idx)) AS country,
           count(*) AS played,
           count(*) FILTER (WHERE gf > ga) AS won,
           count(*) FILTER (WHERE gf = ga) AS drawn,
           count(*) FILTER (WHERE gf < ga) AS lost,
           sum(gf)::INTEGER AS gf, sum(ga)::INTEGER AS ga,
           count(*) FILTER (WHERE ga = 0) AS clean_sheets,
           count(*) FILTER (WHERE gf = 0) AS failed_to_score,
           -- behind at half-time and won (matches without a half-time score never count)
           count(*) FILTER (WHERE ht_for < ht_against AND gf > ga) AS comebacks,
           coalesce(3 * count(*) FILTER (WHERE phase = 'League' AND gf > ga)
                    + count(*) FILTER (WHERE phase = 'League' AND gf = ga), 0) AS league_pts,
           count(*) FILTER (WHERE phase = 'League') AS league_played,
           coalesce(sum(gf) FILTER (WHERE phase = 'League'), 0)::INTEGER AS league_gf,
           coalesce(sum(ga) FILTER (WHERE phase = 'League'), 0)::INTEGER AS league_ga,
           max(o.stage_rank) AS furthest
    FROM club_matches JOIN stage_order o USING (stage)
    GROUP BY season, team
),
-- UEFA's tiebreaks (Article 18.01, league_table.py): away goals, wins, away wins, then the
-- league-phase opponents' points, goal difference and goals scored, all counted together.
league_extra AS (
    SELECT season, team,
           coalesce(sum(gf) FILTER (WHERE NOT at_home), 0) AS league_away_gf,
           count(*) FILTER (WHERE gf > ga) AS league_wins,
           count(*) FILTER (WHERE gf > ga AND NOT at_home) AS league_away_wins
    FROM club_matches WHERE phase = 'League'
    GROUP BY season, team
),
opponents AS (
    SELECT c.season, c.team,
           sum(b.league_pts) AS opp_pts,
           sum(b.league_gf - b.league_ga) AS opp_gd,
           sum(b.league_gf) AS opp_gf
    FROM club_matches c JOIN base b ON b.season = c.season AND b.team = c.opponent
    WHERE c.phase = 'League'
    GROUP BY c.season, c.team
),
reached AS (
    SELECT b.*, x.league_away_gf, x.league_wins, x.league_away_wins, p.opp_pts, p.opp_gd, p.opp_gf,
           CASE WHEN c.champion IS NULL THEN 0            -- no final yet: every club 'In progress'
                WHEN c.champion = b.team THEN 7            -- 'Winners'
                ELSE b.furthest END AS stage_rank
    FROM base b LEFT JOIN champions c USING (season)
    LEFT JOIN league_extra x USING (season, team)
    LEFT JOIN opponents p USING (season, team)
)
SELECT r.season, r.team, r.country, r.played, r.won, r.drawn, r.lost, r.gf, r.ga, r.gf - r.ga AS gd,
       round_even(r.gf / r.played, 2) AS gf_pg, round_even(r.ga / r.played, 2) AS ga_pg,
       r.clean_sheets, r.failed_to_score, r.comebacks,
       round_even(100 * r.won / r.played, 1) AS win_pct,
       r.league_pts, r.league_played, r.league_gf, r.league_ga, r.league_gf - r.league_ga AS league_gd,
       o.stage AS reached, r.stage_rank,
       round_even(e.elo_end, 0)::INTEGER AS elo_end,
       -- league-phase table by Article 18.01 criteria 1-8; still level, by name
       row_number() OVER (PARTITION BY r.season
                          ORDER BY r.league_pts DESC, r.league_gf - r.league_ga DESC, r.league_gf DESC,
                                   r.league_away_gf DESC, r.league_wins DESC, r.league_away_wins DESC,
                                   r.opp_pts DESC, r.opp_gd DESC, r.opp_gf DESC, r.team) AS league_rank
FROM reached r
JOIN stage_order o USING (stage_rank)
JOIN elo_season_end e USING (season, team);

-- Strength of schedule: the mean end-of-season rating of a club's eight league-phase opponents.
CREATE OR REPLACE TABLE strength_of_schedule AS
WITH s AS (
    SELECT c.season, c.team, round_even(avg(e.elo_end), 0)::INTEGER AS sos
    FROM club_matches c
    JOIN elo_season_end e ON e.season = c.season AND e.team = c.opponent
    WHERE c.phase = 'League'
    GROUP BY c.season, c.team
)
SELECT season, team, sos, rank() OVER (PARTITION BY season ORDER BY sos DESC) AS sos_rank FROM s;
