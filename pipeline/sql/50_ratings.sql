-- Position ratings (ratings.py sections 2 and 4): per-90 figures, percentiles within position,
-- the weighted rating and the midfield sub-scores, over all new-format seasons.
-- Inputs from build_db.py: player_seasons (the published player-stats source, one row per player,
-- club and season), club_names, and the parameter tables rating_stats, rating_features
-- (with the weights ratings.py fitted), rating_scores, rating_no_overall and params.

-- Opponent strength: each club's mean opponent rating before kick-off (rounded, as in elo_history).
CREATE OR REPLACE TABLE rating_opponents AS
SELECT season, home AS club, round_even(pre_away, 0) AS opp_elo FROM elo_matches
UNION ALL
SELECT season, away, round_even(pre_home, 0) FROM elo_matches;

CREATE OR REPLACE TABLE rating_mean_opponent AS SELECT avg(opp_elo) AS mean_opp FROM rating_opponents;

CREATE OR REPLACE TABLE rating_player_seasons AS
WITH club_opp AS (SELECT season, club, avg(opp_elo) AS opp_elo FROM rating_opponents GROUP BY ALL)
SELECT p.file_row, p.season, p.pid, p.player AS label, p.minutes,
       coalesce(n.club, p.team) AS club,
       substr(coalesce(p.position, ''), 1, 2) AS main,
       substr(coalesce(p.position, ''), 3, 2) AS alt,
       o.opp_elo,
       exp((SELECT elo_coef FROM params) * (o.opp_elo - (SELECT mean_opp FROM rating_mean_opponent)) / 100) AS factor
FROM player_seasons p
LEFT JOIN club_names n ON n.source_name = p.team
JOIN club_opp o ON o.season = p.season AND o.club = coalesce(n.club, p.team);

-- Every count, one row per player-season and stat; attacking counts scaled up against stronger
-- opponents and goals against scaled down (the opponent adjustment).
CREATE OR REPLACE VIEW rating_count_columns AS
SELECT file_row, * EXCLUDE (file_row, season, team, pid, player, position), goals - penalties AS np_goals FROM player_seasons;

CREATE OR REPLACE TABLE rating_counts AS
WITH long AS (
    SELECT * FROM rating_count_columns UNPIVOT INCLUDE NULLS (value FOR stat IN (COLUMNS(* EXCLUDE (file_row))))
),
wanted AS (   -- per-90 stats, plus the numerators and denominators of the rate stats
    SELECT stat, direction, adjusted, possession FROM rating_stats WHERE ratio_num IS NULL
    -- a part that is also a per-90 stat (passes) is already in the list: rates use its raw value
    UNION SELECT ratio_num, 1, FALSE, FALSE FROM rating_stats
          WHERE ratio_num IS NOT NULL AND ratio_num NOT IN (SELECT stat FROM rating_stats WHERE ratio_num IS NULL)
    UNION SELECT ratio_den, 1, FALSE, FALSE FROM rating_stats
          WHERE ratio_den IS NOT NULL AND ratio_den NOT IN (SELECT stat FROM rating_stats WHERE ratio_num IS NULL)
    -- later-season stats' minutes columns (Sportmonks: minutes in the matches that record them)
    UNION SELECT CAST(minutes_col AS VARCHAR), 1, FALSE, FALSE FROM rating_stats WHERE minutes_col IS NOT NULL
)
-- Possession-adjusted stats (Sportmonks) are rated on their _padj column, summed from each match scaled to an even
-- share of the ball (player_source.py).
SELECT ps.pid, ps.season, ps.file_row, w.stat, l.value,
       CASE WHEN w.possession THEN lp.value
            WHEN NOT w.adjusted THEN l.value
            WHEN w.direction > 0 THEN l.value * ps.factor ELSE l.value / ps.factor END AS adj_value
FROM long l JOIN wanted w USING (stat) JOIN rating_player_seasons ps USING (file_row)
LEFT JOIN long lp ON lp.file_row = l.file_row AND lp.stat = w.stat || '_padj';

-- Line-up roles (Sportmonks): minutes started in each role over all seasons; the busiest is his group (level: the
-- first in rating_roles order) and a second one if it has a quarter of them. None of this on FBref (no roles).
CREATE OR REPLACE TABLE rating_role_minutes AS
WITH long AS (
    SELECT * FROM (SELECT pid, COLUMNS('^min_') FROM player_seasons)
    UNPIVOT (minutes FOR col IN (COLUMNS(* EXCLUDE (pid))))
)
SELECT l.pid, r.grp, r.ord, sum(l.minutes) AS minutes
FROM long l JOIN rating_roles r ON r.grp = substr(l.col, 5)
GROUP BY ALL;

CREATE OR REPLACE TABLE rating_role_pick AS
WITH ranked AS (
    SELECT pid, grp, minutes, sum(minutes) OVER (PARTITION BY pid) AS total,
           row_number() OVER (PARTITION BY pid ORDER BY minutes DESC, ord) AS rk
    FROM rating_role_minutes WHERE minutes > 0
)
SELECT pid, max(grp) FILTER (WHERE rk = 1) AS role_main,
       coalesce(max(grp) FILTER (WHERE rk = 2 AND minutes >= 0.25 * total), '') AS role_alt
FROM ranked GROUP BY pid;

-- One row per player (pid: his Sportmonks ID, or the FBref name split where two people share it): minutes, position from his busiest season, clubs in season order.
CREATE OR REPLACE TABLE rating_players AS
WITH first_club AS (SELECT pid, club, min((season, file_row)) AS first FROM rating_player_seasons GROUP BY ALL),
seasons AS (SELECT pid, list(DISTINCT season ORDER BY season) AS seasons FROM rating_player_seasons GROUP BY ALL)
SELECT p.pid, arg_max(p.label, p.file_row) AS player, sum(p.minutes) AS minutes,
       CASE WHEN (SELECT count(*) FROM rating_roles) > 0 THEN coalesce(any_value(rp.role_main), '')
            ELSE arg_max(p.main, (p.minutes, p.file_row)) END AS main,
       CASE WHEN (SELECT count(*) FROM rating_roles) > 0 THEN coalesce(any_value(rp.role_alt), '')
            ELSE arg_max(p.alt, (p.minutes, p.file_row)) END AS alt,
       kahan_sum(p.opp_elo * p.minutes) / sum(p.minutes) AS opp_elo,
       (SELECT list(club ORDER BY first) FROM first_club c WHERE c.pid = p.pid) AS clubs,
       (SELECT seasons FROM seasons s WHERE s.pid = p.pid) AS seasons
FROM rating_player_seasons p
LEFT JOIN rating_role_pick rp ON rp.pid = p.pid
GROUP BY p.pid
HAVING sum(p.minutes) >= (SELECT min_rated FROM params)
   AND CASE WHEN (SELECT count(*) FROM rating_roles) > 0 THEN coalesce(any_value(rp.role_main), '')
            ELSE arg_max(p.main, (p.minutes, p.file_row)) END IN (SELECT DISTINCT grp FROM rating_features);

-- Per-90 figures (raw) and opponent-adjusted per-90 (rated); a stat he never has a figure for stays null.
CREATE OR REPLACE TABLE rating_values AS
WITH t AS (
    SELECT c.pid, c.stat, kahan_sum(c.value) AS total, kahan_sum(c.adj_value) AS adj_total, count(c.value) > 0 AS present
    FROM rating_counts c JOIN rating_players USING (pid) GROUP BY ALL
)
-- A later-season stat is per 90 of its own minutes, and only with seasonal_min of them.
SELECT p.pid, s.stat, s.direction,
       CASE WHEN s.ratio_num IS NOT NULL THEN CASE WHEN d.total > 0 THEN 100 * n.total / d.total END
            WHEN s.minutes_col IS NOT NULL THEN CASE WHEN t.present AND mc.total >= (SELECT seasonal_min FROM params)
                                                     THEN t.total / (mc.total / 90) END
            WHEN t.present THEN t.total / (p.minutes / 90) END AS raw,
       CASE WHEN s.ratio_num IS NOT NULL THEN CASE WHEN d.total > 0 THEN 100 * n.total / d.total END
            WHEN s.minutes_col IS NOT NULL THEN CASE WHEN t.present AND mc.total >= (SELECT seasonal_min FROM params)
                                                     THEN t.adj_total / (mc.total / 90) END
            WHEN t.present THEN t.adj_total / (p.minutes / 90) END AS rated
FROM rating_players p
CROSS JOIN rating_stats s
LEFT JOIN t ON t.pid = p.pid AND t.stat = s.stat
LEFT JOIN t n ON n.pid = p.pid AND n.stat = s.ratio_num
LEFT JOIN t d ON d.pid = p.pid AND d.stat = s.ratio_den
LEFT JOIN t mc ON mc.pid = p.pid AND mc.stat = CAST(s.minutes_col AS VARCHAR);

-- Positions a player is compared in: his main one, and a second one listed after it.
CREATE OR REPLACE TABLE rating_groups AS
SELECT pid, main AS grp FROM rating_players
UNION
SELECT pid, alt FROM rating_players WHERE alt <> main AND alt IN (SELECT DISTINCT grp FROM rating_features);

-- Share of the position's players below each value, ties counting half (0-100), both for the
-- raw per-90 (shown) and the adjusted per-90 (used by the rating). Population: players whose main position it is.
CREATE OR REPLACE TABLE rating_percentiles AS
WITH pop AS (
    SELECT p.main AS grp, v.stat, v.raw * v.direction AS raw, v.rated * v.direction AS rated
    FROM rating_players p JOIN rating_values v USING (pid)
)
SELECT g.pid, g.grp, f.stat, f.ord, f.weight,
       CASE WHEN v.raw IS NOT NULL AND x.n_raw > 0 THEN 100 * (x.raw_lt + x.raw_le) / 2 / x.n_raw END AS pct_raw,
       CASE WHEN v.rated IS NOT NULL AND x.n_rated > 0 THEN 100 * (x.rated_lt + x.rated_le) / 2 / x.n_rated END AS pct_rated
FROM rating_groups g
JOIN rating_features f ON f.grp = g.grp
JOIN rating_values v ON v.pid = g.pid AND v.stat = f.stat
CROSS JOIN LATERAL (
    SELECT count(pop.raw) AS n_raw, count(pop.rated) AS n_rated,
           count(*) FILTER (WHERE pop.raw < v.raw * v.direction) AS raw_lt,
           count(*) FILTER (WHERE pop.raw <= v.raw * v.direction) AS raw_le,
           count(*) FILTER (WHERE pop.rated < v.rated * v.direction) AS rated_lt,
           count(*) FILTER (WHERE pop.rated <= v.rated * v.direction) AS rated_le
    FROM pop WHERE pop.grp = g.grp AND pop.stat = f.stat
) x;

-- Weighted score. FBref: sum of weight x adjusted percentile / 100, term by term in feature order; null if any is
-- missing. Line-up roles (rating_jobs): each job's mean of the percentiles / 100 it has a figure for, then the jobs'
-- weighted sum in order; null if a job has none (ratings.py job_score).
CREATE OR REPLACE TABLE rating_scores_raw AS
WITH jobs AS (
    SELECT p.pid, p.grp, j.score, j.ord, j.weight,
           list_reduce(list(p.pct_rated / 100 ORDER BY p.ord) FILTER (WHERE p.pct_rated IS NOT NULL), lambda a, b: a + b, 0.0)
               / count(p.pct_rated) AS mean,
           count(p.pct_rated) AS n
    FROM rating_percentiles p
    JOIN rating_scores sc ON sc.grp = p.grp AND sc.stat = p.stat
    JOIN rating_jobs j ON j.grp = sc.grp AND j.score = sc.score
    GROUP BY ALL
)
SELECT pid, grp,
       CASE WHEN count(pct_rated) = count(*)
            THEN list_reduce(list(weight * pct_rated / 100 ORDER BY ord), lambda a, b: a + b, 0.0) END AS score
FROM rating_percentiles WHERE (SELECT count(*) FROM rating_jobs) = 0 GROUP BY ALL
UNION ALL
SELECT pid, grp,
       CASE WHEN bool_and(n > 0) THEN list_reduce(list(weight * mean ORDER BY ord), lambda a, b: a + b, 0.0) END AS score
FROM jobs GROUP BY ALL;

CREATE OR REPLACE TABLE rating_overall AS
SELECT s.pid, s.grp,
       CASE WHEN s.score IS NOT NULL AND s.grp NOT IN (SELECT grp FROM rating_no_overall) AND x.n > 0
            THEN round_even(100 * (x.lt + x.le) / 2 / x.n, 1) END AS rating
FROM rating_scores_raw s
CROSS JOIN LATERAL (
    SELECT count(p.score) AS n,
           count(*) FILTER (WHERE p.score < s.score) AS lt,
           count(*) FILTER (WHERE p.score <= s.score) AS le
    FROM rating_scores_raw p JOIN rating_players rp ON rp.pid = p.pid AND rp.main = s.grp
    WHERE p.grp = s.grp
) x;

-- Sub-scores (FBref midfielders; the all-round score on Sportmonks): the mean of the named stats' adjusted percentiles, as a percentile
-- among the position (the same mean of percentile / 100 for him and for the population, which skips a missing stat;
-- his own needs every stat).
CREATE OR REPLACE TABLE rating_subscores AS
WITH parts AS (
    SELECT p.pid, p.grp, sc.score, p.ord, p.pct_rated
    FROM rating_percentiles p JOIN rating_scores sc ON sc.grp = p.grp AND sc.stat = p.stat
),
s AS (
    SELECT pid, grp, score,
           -- his own: every stat on FBref; at least one for a line-up role's job (chances created start in 2025/26)
           CASE WHEN count(pct_rated) = count(*)
                THEN list_reduce(list(pct_rated / 100 ORDER BY ord), lambda a, b: a + b, 0.0) / count(*)
                WHEN (SELECT count(*) FROM rating_jobs) > 0 AND count(pct_rated) > 0
                THEN list_reduce(list(pct_rated / 100 ORDER BY ord) FILTER (WHERE pct_rated IS NOT NULL), lambda a, b: a + b, 0.0)
                     / count(pct_rated) END AS own,
           list_reduce(list(pct_rated / 100 ORDER BY ord) FILTER (WHERE pct_rated IS NOT NULL), lambda a, b: a + b, 0.0)
               / count(pct_rated) AS pop
    FROM parts GROUP BY ALL
)
SELECT s.pid, s.grp, s.score,
       CASE WHEN s.own IS NOT NULL AND x.n > 0 THEN round_even(100 * (x.lt + x.le) / 2 / x.n, 1) END AS value
FROM s
CROSS JOIN LATERAL (
    SELECT count(p.pop) AS n, count(*) FILTER (WHERE p.pop < s.own) AS lt, count(*) FILTER (WHERE p.pop <= s.own) AS le
    FROM s p JOIN rating_players rp ON rp.pid = p.pid AND rp.main = s.grp
    WHERE p.grp = s.grp AND p.score = s.score
) x;
