-- Goals and assists over all three 36-team seasons (analyze.py players.all), from UEFA's official per-season figures
-- (player_source.season_scoring). One row per player id and season in `leaderboards`.
CREATE OR REPLACE TABLE player_leaderboard AS
SELECT id,
       arg_max(player, season) AS player,                                     -- his name in his latest season
       arg_max(club, season) AS club,                                         -- club in his latest season
       arg_max(position, season) AS position,                                 -- position in his latest season
       count(DISTINCT season) AS seasons,
       sum(matches)::INTEGER AS matches,
       sum(minutes)::INTEGER AS minutes,
       sum(goals)::INTEGER AS goals,
       sum(assists)::INTEGER AS assists,
       map(list(season ORDER BY season), list({'g': goals::INTEGER, 'a': assists::INTEGER} ORDER BY season)) AS by_season
FROM leaderboards
GROUP BY id
ORDER BY player, id;
