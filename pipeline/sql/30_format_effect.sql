-- Who benefits from the new format (analyze.py "Who benefits"): clubs and countries in both the last
-- three old-format seasons (2021/22-2023/24, baseline only) and the 36-team seasons.
CREATE OR REPLACE TABLE format_club_matches AS
SELECT 'old' AS era, season, stage, home AS team, home_country AS country, home_goals AS gf, away_goals AS ga,
       0 AS side, file_row AS ord FROM matches_old_format
UNION ALL
SELECT 'old', season, stage, away, away_country, away_goals, home_goals, 1, file_row FROM matches_old_format
UNION ALL
SELECT 'new', season, stage, home, home_country, home_goals, away_goals, 0, idx FROM matches_ordered
UNION ALL
SELECT 'new', season, stage, away, away_country, away_goals, home_goals, 1, idx FROM matches_ordered;

CREATE OR REPLACE VIEW format_club_points AS
SELECT *, CASE WHEN gf > ga THEN 3 WHEN gf = ga THEN 1 ELSE 0 END AS pts FROM format_club_matches;

-- How far a club went each season: group 1, last 16 2, quarters 3, semis 4, final 5, winners 6.
CREATE OR REPLACE TABLE format_depth AS
WITH old_champions AS (
    SELECT season,
           CASE WHEN decided LIKE 'PEN%'
                THEN CASE WHEN split_part(split_part(decided, ' ', 2), '-', 1)::INTEGER
                             > split_part(split_part(decided, ' ', 2), '-', 2)::INTEGER THEN home ELSE away END
                WHEN home_goals > away_goals THEN home ELSE away END AS champion
    FROM matches_old_format WHERE stage = 'Final'
)
SELECT 'old' AS era, f.season, f.team,
       CASE WHEN c.champion = f.team THEN 6
            ELSE max(CASE f.stage WHEN 'Group' THEN 1 WHEN 'Round of 16' THEN 2 WHEN 'Quarter-finals' THEN 3
                                  WHEN 'Semi-finals' THEN 4 WHEN 'Final' THEN 5 END) END AS depth
FROM format_club_matches f JOIN old_champions c USING (season)
WHERE f.era = 'old'
GROUP BY f.season, f.team, c.champion
UNION ALL
SELECT 'new', season, team,
       CASE reached WHEN 'League phase' THEN 1 WHEN 'Knockout play-offs' THEN 1 WHEN 'Round of 16' THEN 2
                    WHEN 'Quarter-finals' THEN 3 WHEN 'Semi-finals' THEN 4 WHEN 'Final' THEN 5 WHEN 'Winners' THEN 6 END
FROM team_seasons
WHERE season <> (SELECT current_season FROM params);   -- complete seasons only

CREATE OR REPLACE TABLE format_clubs AS
WITH per_era AS (
    SELECT team,
           count(*) FILTER (WHERE era = 'old') AS old_matches,
           count(*) FILTER (WHERE era = 'new') AS new_matches,
           count(DISTINCT season) FILTER (WHERE era = 'old') AS old_seasons,
           count(DISTINCT season) FILTER (WHERE era = 'new') AS new_seasons,
           avg(pts) FILTER (WHERE era = 'old') AS old_mean,
           avg(pts) FILTER (WHERE era = 'new') AS new_mean,
           avg(gf - ga) FILTER (WHERE era = 'old') AS old_gd,
           avg(gf - ga) FILTER (WHERE era = 'new') AS new_gd,
           count(*) FILTER (WHERE era = 'new' AND season <> (SELECT current_season FROM params)) AS new_done_matches,
           count(DISTINCT season) FILTER (WHERE era = 'new' AND season <> (SELECT current_season FROM params)) AS new_done_seasons,
           -- country as listed for the club's last away match in the new format
           arg_max(country, ord) FILTER (WHERE era = 'new' AND side = 1) AS country
    FROM format_club_points GROUP BY team
)
SELECT p.team, p.country, p.old_matches, p.new_matches, p.old_seasons, p.new_seasons,
       round_even(p.old_mean, 2) AS old_ppg, round_even(p.new_mean, 2) AS new_ppg,
       round_even(p.new_mean - p.old_mean, 2) AS ppg_change,
       round_even(p.old_gd, 2) AS old_gd_pg, round_even(p.new_gd, 2) AS new_gd_pg,
       round_even((SELECT avg(depth) FROM format_depth d WHERE d.era = 'old' AND d.team = p.team), 2) AS old_depth,
       round_even((SELECT avg(depth) FROM format_depth d WHERE d.era = 'new' AND d.team = p.team), 2) AS new_depth,
       round_even(p.old_matches / p.old_seasons, 1) AS matches_per_season_old,
       CASE WHEN p.new_done_matches > 0 THEN round_even(p.new_done_matches / p.new_done_seasons, 1) END AS matches_per_season_new
FROM per_era p
WHERE p.old_matches > 0 AND p.new_matches > 0
ORDER BY p.new_mean - p.old_mean DESC, p.team;   -- the unrounded change, as analyze.py sorts it

CREATE OR REPLACE TABLE format_countries AS
WITH x AS (SELECT *, CASE WHEN country = 'MCO' THEN 'FRA' ELSE country END AS nation FROM format_club_points),
per_era AS (
    SELECT nation AS country,
           count(*) FILTER (WHERE era = 'old') AS old_m, count(*) FILTER (WHERE era = 'new') AS new_m,
           avg(pts) FILTER (WHERE era = 'old') AS old_mean, avg(pts) FILTER (WHERE era = 'new') AS new_mean
    FROM x GROUP BY nation
),
clubs AS (
    SELECT country, era, avg(n) AS clubs_per_season
    FROM (SELECT nation AS country, era, season, count(DISTINCT team) AS n FROM x GROUP BY ALL)
    GROUP BY ALL
)
SELECT p.country, round_even(p.old_mean, 2) AS old_ppg, round_even(p.new_mean, 2) AS new_ppg,
       round_even(p.new_mean - p.old_mean, 2) AS change,
       round_even(o.clubs_per_season, 1) AS old_clubs_per_season,
       round_even(n.clubs_per_season, 1) AS new_clubs_per_season
FROM per_era p
JOIN clubs o ON o.country = p.country AND o.era = 'old'
JOIN clubs n ON n.country = p.country AND n.era = 'new'
WHERE p.old_m >= 20 AND p.new_m >= 20
ORDER BY p.new_mean - p.old_mean DESC, p.country;

-- Era summaries: goals per match, draws, home wins, wins by three or more.
CREATE OR REPLACE TABLE format_eras AS
WITH x AS (
    SELECT 'old_era' AS era, home_goals, away_goals FROM matches_old_format
    UNION ALL SELECT 'new_era', home_goals, away_goals FROM matches_ordered
    UNION ALL SELECT 'old_group', home_goals, away_goals FROM matches_old_format WHERE stage = 'Group'
    UNION ALL SELECT 'new_league', home_goals, away_goals FROM matches_ordered WHERE phase = 'League'
)
SELECT era, count(*) AS matches,
       round_even(avg(home_goals + away_goals), 2) AS goals_pg,
       round_even(100 * (count(*) FILTER (WHERE home_goals = away_goals) / count(*)), 1) AS draw_pct,
       round_even(100 * (count(*) FILTER (WHERE home_goals > away_goals) / count(*)), 1) AS home_win_pct,
       round_even(100 * (count(*) FILTER (WHERE abs(home_goals - away_goals) >= 3) / count(*)), 1) AS big_wins_pct
FROM x GROUP BY era;
