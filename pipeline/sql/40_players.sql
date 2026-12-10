-- Player leaderboards over all three 36-team seasons (analyze.py players.all), from the published
-- per-season leaderboards (ESPN / UEFA lists). One row per player and season in `leaderboards`.
CREATE OR REPLACE TABLE player_leaderboard AS
SELECT any_value(id) AS id, player,
       arg_max(club, season) AS club,                                         -- club in his latest season
       arg_max(position, ord) FILTER (WHERE position IS NOT NULL) AS position, -- last position listed
       count(DISTINCT season) AS seasons,
       coalesce(sum(matches), 0)::INTEGER AS matches,
       coalesce(sum(goals), 0)::INTEGER AS goals,
       coalesce(sum(assists), 0)::INTEGER AS assists,
       map(list(season ORDER BY ord), list({'g': goals::INTEGER, 'a': assists::INTEGER} ORDER BY ord)) AS by_season
FROM leaderboards
GROUP BY player
HAVING count(DISTINCT id) = 1   -- a name that is two players stops the check (sql_check counts the rows)
ORDER BY player;
