# CLAUDE.md: Back Three Lab

Champions League analytics app by Hamza Malik. Stats from the 36-team
format only: 2024/25, 2025/26 and 2026/27 (in progress). The old format (2021/22-2023/24)
is parsed only as a baseline for the "Who benefits" comparison.

## Layout
- `data/raw/` openfootball match files (CC0) and `cl_2026-27_uefa.csv` (UEFA.com results + fixtures).
  `data/players_*.csv` player stats.
- `pipeline/parse_matches.py` → `data/matches.csv`, `data/fixtures.csv`, `data/matches_old_format.csv`
  (asserts 189 matches per complete season; 2026/27 checked against published tables)
- `pipeline/analyze.py` → `data/app_data.json` (team tables, Elo, regressions, all-seasons, format effect)
  and `players.coverage` (how far this season's stats run, worked out from minutes; `stats_source` UEFA; `scoring`: UEFA's matchday). Goals,
  assists and matches (players' season lists and `all`) are UEFA's official figures for every player (11 Dec 2026, the
  user: the published top-50 leaderboards left Raphinha and others short). **No longer fetched (14 Dec 2026, the user: we don't
  scrape UEFA.com or its internal APIs; never add a fetch from uefa.com or compstats.uefa.com).** The fetcher
  (`fetch_uefa_stats.py`, which read compstats.uefa.com, the undocumented API behind uefa.com's statistics pages) is
  removed; the two CSVs below stay as last published (through Matchday 6). They hold UEFA's official minutes, which the Players page's goals/assists per 90 use, 270+ minutes, so count
  and minutes come from one source; save % keeps 450) → `data/players_uefa.csv` (facts only, committed); update_live.py refreshes the current season before each
  rebuild (a feed failure only warns). `player_source.season_scoring` ties each UEFA player to the site's id (name
  words, then same club, then `UEFA_IDS` by hand). `tests/test_scoring.py` checks it against FBref (finished seasons'
  goals equal player by player, known cases listed; assists differ by definition). The same fetch writes
  `data/players_uefa_stats.csv` (every player who played: minutes, matches, shots, shots on target, fouls, fouls won,
  crosses attempted, offsides, cards, saves, clean sheets, goals conceded, goals, assists; committed, facts only).
  `player_source.uefa_season_stats` turns the season in progress into FBref's columns (`UEFA_AS_FBREF`, `KEEPER_ONLY`,
  save % = saves / (saves + goals conceded)), ids from the same matching (`_match_uefa`) as season_scoring, and analyze.py
  publishes it as 2026/27's `players.advanced` rows (each row has `source`: FBref for finished seasons, UEFA for the
  current one; 13 Dec 2026, the user: the most recent stats). Not taken from UEFA: tackles won (about 40% fewer than
  FBref's: another definition) and interceptions (not in the feed), so both are empty for 2026/27 and left out of any
  Players view that includes it. `tests/test_uefa_stats.py` (totals within 3% of FBref on finished seasons, ids agree with
  the goals list, published rows). `data/players_*.csv`
  (MyFootballFacts, ESPN) are no longer used
- `pipeline/predictor.py` → `data/predictor.json` (goals model chosen by walk-forward testing) and `prematch`: every played
  match's pre-kick-off home/draw/away chances (the chosen model fitted only on earlier matches, or the logged forecast)
- `pipeline/league_table.py` league-phase ranking by UEFA's full tiebreak order (Article 18.01: GD, goals, away goals,
  wins, away wins, then opponents' points, GD and goals together; we have no data for 9-10, disciplinary points and
  coefficient). Used for every real table (analyze.py `league_rank`, simulate.py `rank_now`), in every simulation
  (`rank_sims`, random only after criterion 8) and mirrored in `sql/20_teams.sql`. A tie left after 8 is ordered by
  name with a warning (`strict=True` raises). `tests/test_league_table.py`
- `pipeline/bracket_rules.py` UEFA's knockout rules (Art. 19-22): positions 1-8 / 9-24 / out, play-off and round-of-16
  paths, the fixed quarter- and semi-final slots (Annex B as both real brackets follow it), inherited seeding, who
  hosts each return leg (quarter- and semi-final order drawn in 2024/25, by seeding from 2025/26) and `FINAL_VENUE`
  (home advantage in a final only for the club whose stadium it is: 2026/27 Atlético Madrid, never Real Madrid).
  `tests/test_bracket_rules.py` proves the rules against the real 2024/25 and 2025/26 brackets
- `pipeline/bracket.py` the 2026/27 knockout simulation, called by simulate.py on the same 10,000 league-phase runs
  (so the Bracket page's top-eight odds are the Simulator's). Draws as coin flips per path (only outcomes producing
  the real pairings once drawn), two legs with home advantage per leg, extra time at a third of the 90-minute rate,
  penalties 50/50, a neutral final except for the stadium's own club (`bracket_rules.FINAL_VENUE`); real legs and
  winners are used as played. → `bracket` in app_data (reach odds, slot occupants, opponents, exact tie chances
  for Make your own bracket). `check_knockout` is the rules check update_live.py runs. `tests/test_bracket_sim.py`
- Knockout results: update_live.py writes drawn ties and results from football-data.org to
  `data/raw/cl_2026-27_knockout.csv` (goals include extra time; football-data's fullTime adds the shoot-out, so goals
  come from regularTime + extraTime; `PEN h-a` kept apart) and stops on any rule break or a knockout fixture before
  the league phase is complete. parse_matches.py → played legs into matches.csv, every leg into
  `data/knockout_2026-27.csv`. The workflow runs Wed/Thu Sep-Jun and Sundays in May-Jun. `tests/test_update_knockout.py`
- `pipeline/upsets.py` the upset rule: the winner had under 20% (1 in 5) before kick-off, home or away; draws and
  shoot-outs never count. simulate.py adds `pre` and `upset` to each match; `tests/test_upsets.py`
- `pipeline/simulate.py` → adds simulations, 2026/27 live odds, fixture forecasts and the predictor to `app_data.json`
- `pipeline/availability.py` → adds `availability` (absences from `data/availability_2026-27.csv`, filled by hand,
  format in `data/availability_README.md`) to `app_data.json`. An adjustment shown in the Predictor, not part of the tested model.
  A row with `out_until` covers every match from its matchday to that day, knockouts included (dated by
  `bracket_rules.KO_CALENDAR`, the last day of each leg's window). simulate.py imports `load_entries`/`factors` and runs the
  live league phase and knockouts a second time with the factors → `with_absences` (shown beside the tested figures on the
  Simulator and Bracket). Published only when every club in `data/availability_coverage_2026-27.csv` is
  `good` or `limited` (`availability.published()`); until then app_data carries `absences_hidden` and the pages show its note. That run uses its own generator and `bracket.coupled` goal counts, so the tested numbers never
  change and the gap is the absences only. `tests/test_absences.py`
- `pipeline/player_source.py` the player-stats source in one place: `season_totals(src)` and `match_rows(src)` give
  FBref's columns from either FBref (committed `players_advanced.csv`, `players_matches.csv`) or Sportmonks
  (`data/sportmonks/player_matches.csv`, local). **Sportmonks consent: written, 11 Dec 2026 (the user has the email);
  `SPORTMONKS_PUBLISHED = True`.** Its conditions, which every change must keep:
  1. We may store Champions League player match stats locally.
  2. We may publish only numbers we DERIVE (per-90s, percentiles, ratings, roles from line-ups), on the site and in the
     public repo; they may stay up after the subscription ends.
  3. Their underlying data (raw totals or match-by-match values) needs an active subscription to show: never display a
     raw Sportmonks count. Minutes and sample sizes shown come from FBref, not Sportmonks.
  4. The repo never contains raw Sportmonks data or the API token.
  5. Pages using it credit "Data: Sportmonks" with a link (`DataCredit`).
  So two sources: `source()` (raw counts: finished seasons' advanced lists, availability) is always FBref (the season
  in progress's lists and squads come from UEFA's feed); `ratings_source()` (ratings.py) is Sportmonks. ratings.py's `published_view` gives
  each rated player his FBref id (`published_ids`: season, club and FBref name; `FBREF_SPELLING` for three names the
  extractor missed; a name slug if FBref has no row, never a Sportmonks ID) and FBref minutes and match counts
  (`samples` in player_ratings). `data/player_ratings.json` (derived only) is the one Sportmonks file committed; CI has no
  raw files, so ratings.py keeps it and build_db skips the two rating SQL checks. `data/raw/sportmonks/`,
  `data/sportmonks/` and `data/players_sportmonks.csv` (season totals: raw) are gitignored and never committed.
  `tests/test_sportmonks_gate.py` enforces it (raw files untracked and ignored, the token in no tracked file, published
  players carry only derived fields with FBref minutes and match counts, the advanced lists FBref columns only).
  History: purged 14 Dec 2026 (the user, Sportmonks condition 4) with git filter-repo. The six commits of 10 Dec 2026
  made before consent (now 94d6dde "Publish the Sportmonks player stats" to the one before "Take the Sportmonks player
  stats off the live site") lost `data/players_sportmonks.csv`; in their app_data.json copies the `players` section is
  the FBref one of the commit before, and in `player_ratings` (and data/player_ratings.json) minutes and match counts
  are null and Sportmonks IDs are name slugs, every derived figure unchanged. main and the Dependabot branches holding
  them were force-pushed; GitHub Support was asked to purge cached views of the old commits and PR refs. No
  per-match file, raw response or token was ever committed. `ratings.py --preview` is a no-op now (it deletes any old `web/preview/` file).
  analyze, availability and ratings read player stats only through it. Players are keyed by `pid`, never by name:
  the Sportmonks player ID, or on FBref (no IDs) the name's slug, split by hand in `data/player_identities.csv` where two
  people share a name. `player` is the display label (club added where names clash, accents ignored), `name` the plain
  name; app_data carries `id` on every player entry and web links use it (`#player/<id>`; old name links still resolve).
  `pipeline/player_identity.py` lists shared names; `tests/test_player_identity.py` fails if an id's clubs overlap in a
  season (two people merged), a published id is two Sportmonks players, or two ids would look alike on the page
- `pipeline/ratings.py` → adds `player_ratings` (and writes `data/player_ratings.json`). On Sportmonks (live since 11 Dec 2026): players are rated within their line-up role
  (`player_source.ROLES`: GK, CB, FB, CM central or defensive midfielder, ST striker, W winger or attacking midfielder (edges of a front line of 3+ and wide
  midfielders are W);
  `line_roles` reads each starter's `formation_field`; a player's role is where he started most minutes, a second one at 25%+).
  Every role group needs `MIN_GROUP` (25) rated players over all seasons and this season, or ratings.py stops; a smaller one
  is folded into its nearest group (`MERGED`, empty now) unless it is in `SMALL_OK` (`AM`: folded into W 14-16 Dec 2026, its own role again since 16 Dec 2026, the user; 18 rated, 20 this season, marked "a small group" on the site). `role_share` on each published player:
  per cent of his starting minutes in each role (a share, never minutes: Sportmonks' terms), shown on player pages.
  Roles come from line-ups only; override one only with a source (14 Dec 2026 recheck: Valverde FB 53%, 15 starts incl.
  the 2024/25 knockouts; Mauro Júnior CM 63% / FB 37%; both kept). `tests/test_ratings_access.py`. Each role is rated on its
  jobs (`COMPONENTS`: a job is the mean of its stats' percentiles in the role, over the stats he has a figure for; the
  rating is the jobs' weighted sum (`job_score`, mirrored in `sql/50_ratings.sql` via `rating_jobs`), weights in
  `JOB_WEIGHTS`; CB and FB have `team_defence` (club goals and shots on target conceded while on the pitch), AM, ST and W
  `work_rate`). Ratings are built from match rows (`pm_played`): every count opponent-adjusted by a club-season factor,
  top-8 matches weighted `BIG_WEIGHT` (1.5), figures pulled towards a target (the role mean; for a player with top-5 league matches his own league figure on the CL scale, `pipeline/league_prior.py`, the user 15 Dec 2026, kept on a held-out split-half test: Spearman 0.357 -> 0.439, 30 of 30 splits; mirrored in `sql/50_ratings.sql` via `rating_league_rel`; since 17 Dec 2026 (the user) each league's counts are scaled by its strength, `league_prior.league_strength()`: Opta Power Rankings league ratings (`OPTA_LEAGUE`, 17 Dec 2026, the mean of each league's club ratings) turned into Elo gaps (`ELO_PER_OPTA` 31.98, from our Elo on Opta's over 21 clubs, r 0.883) and scaled like the opponent adjustment (PL x1.115 ... Ligue 1 x0.952; rates untouched); held-out test 0.495 -> 0.499, 22 of 30 splits; refresh `OPTA_LEAGUE` from a new Opta table now and then; `league_prior` flag on each published player, credit "Data provided by the Sportmonks Football API" via `DataCredit league`) halfway at `K_FULL` (900) weighted
  minutes, values rounded to 9 places so SQL ties match. `Scope` runs this for the full list, `provisional` (450-899
  minutes, measured against the rated players, player pages only) and `season` (current season, 270+, halfway at 270).
  The full scope's role score is discounted by CL minutes before its percentile (`SAMPLE_FULL` 1500: keeps
  min(1, m/1500) of its distance from the role mean, so 1500+ minute players keep their whole score and 900 keep 60%;
  the user, 16 Dec 2026; SQL `params.sample_full`). Season scope: none.
  AM's stronger job of creating and scoring counts double (`rating_spec.FLEX`; SQL `rating_flex`); FB, ST and W creating
  include chances created and big chances created. Rates added 16 Dec 2026 (split-half tested, kept only where
  stability rose): `back_pass_pct` and `long_ball_pct` in CB passing (replacing the `long_balls_won` count there: split-half +0.016), `long_ball_pct` in GK distribution,
  `loss_per_touch` in FB/CM/ST/W carrying, `dribble_pct` in AM carrying. Jobs added 1 Jan 2027 (the user asked for
  the best stats for every role; 10 splits each, split-half as above): CB `security` (ball security: loss_per_touch,
  dispossessed; the stand-in for press resistance, Sportmonks has no pressures) 0.283 -> 0.346, 9 of 10; ST `link`
  (pass_pct, final_third_passes, as AM link) 0.609 -> 0.694, 8 of 10. Two ways to be a striker (`rating_spec.ALT_WEIGHTS`, 2 Jan 2027, the user: pure scorers were marked down for link play, Haaland 71 -> 40): the role score is the better of JOB_WEIGHTS and a finisher's (scoring 3, creating, carrying, work rate 1, link 0); mirrored in league_ratings, the bootstrap and `sql/50_ratings.sql` (`rating_alt`, `greatest`); published as `weights[g].alt`, explained on Methods. A fairness choice like FLEX, not a stability gain: split-half -0.016, 4 of 10 (0.694 -> ~0.678; other templates tried: old weights -0.031, scoring 3 with creating and carrying 0.5 -0.027). Rates defined 31 Dec 2026 and tried, not rated
  (shown under "Not in the rating"): `stop_pct` dribblers stopped (tackles / (tackles + dribbled past); `challenges`
  in player_source) CB +0.004 / swap +0.017 (5-6 of 10), FB -0.031; `shot_acc_pct` and `conv_pct` worse for AM, ST,
  W, CM +0.004; `cross_pct` FB/W worse; `ft_pass_pct` CB/CM/FB worse; ST dribble_pct +0.012, W dribble_pct worse,
  AM loss_per_touch -0.015, CM long_ball_pct/back_pass_pct/dribble_pct/stop_pct worse, ST aerial job worse. Tried and dropped: tackle success %, saves
  inside the box, errors leading to shots, high claims. No xG: the Starter key has no xG add-on (403 on xGFixture).
  Season views (CL `season_scope`, league `season`): a player's usual (all-seasons) role is his second role when he
  started there at all this season and has no other (`usual=`; Fermín López, CM 79% / AM 21% in 2026/27). The season
  scope's later-season stats need its own minimum (270), not 450 (`Scope.seasonal_min`). League ranges count rates via
  their denominator's presence (before 16 Dec 2026 every rate was dropped from them). League player names link to the
  CL player page when the id matches (Leagues `clPlayers`).
  The CL season view publishes UEFA's official minutes and matches (`uefa_season_stats`, frozen file; FBref's
  `players_matches.csv` is no longer updated and stops at 8 Dec 2026), FBref's where UEFA has none. All-seasons
  minutes stay FBref's (top-8 and extra-stat samples need match rows), so they lag by the 9 Dec 2026 games.
  `headline` is the better-rated of main and alt; `rank` gives each stat's place ("4 of 77" with `pop_size`). CM and AM creating include chances created and big chances created
  (`player_source.SEASONAL`: recorded from 2025/26, so per 90 of the minutes in matches that record them, 450+ needed;
  `recorded_from` in stats). CB and FB have a passing job. Defensive and passing-volume counts are possession-adjusted (`_padj`
  columns: each club's pass share stands in for possession, clipped 25-75%); counts are also
  opponent-adjusted. Duel and aerial win % and dribbled past add quality to volume. Nothing is fitted to UEFA's Team of
  the Season (`data/uefa_team_of_season.csv`): it is a check only (`validation`, AUC by season and role). The jobs are
  the sub-scores (`SUBSCORES`), shown on Compare, By position and player pages. On FBref (legacy) the old position
  ratings remain, with groups from FBref's first-listed position except where `data/position_overrides.csv` gives the
  player's own club's position (kept as a sourced manual fallback, 14 Dec 2026, the user; official club site only, URL and date checked; `player_source.apply_overrides`: the club's
  group first, FBref's other listed one second; unconfirmed rows carry no group; `tests/test_position_overrides.py`): weights from a logistic regression on the TOTS picks (equal, non-negative or free, the simplest that
  tests best), no overall midfielder rating (`NO_OVERALL`). Every stat not rated still has percentiles and shows on
  Compare under "Not in the rating"; big chances created, chances created and through balls are `extra_stats` (`EXTRA`),
  shown from the seasons that record them. Run after availability.
  Headlines come from the clearest verdicts (`clearestHeadline`)
- `pipeline/holdout_test.py` the held-out (split-half) test every CL ratings change is kept or dropped on: random halves of the CL
  matches, Spearman of the rating from one half against the role-average rating from the other; variants in `VARIANTS`
  (none / equal leagues / league strength). Local only (needs the Sportmonks files), writes nothing, seeds 1000+split,
  1-2 min a split. 17 Dec 2026, 30 splits: 0.443 / 0.495 / 0.499
- `pipeline/team_style.py` → `team_style` in app_data.json and `data/team_style.json` (derived only, committed; CI and
  no-access runs keep it, like player_ratings.json): each club-season's style from the Sportmonks per-match stats summed
  over its players: share of the passes, opponent passes per defensive action (whole pitch, not PPDA: no event
  locations), long balls and final-third passes per 100 passes, possession lost per 100 touches, crosses per 100 passes,
  shots for and against per match, each with a place out of 100 among the season's clubs. Rates and averages only, never
  a summed count (`tests/test_sportmonks_gate.py` checks the file's shape). Run after ratings. Team pages: "How they play"
  (`components/TeamStyle.tsx`)
- Profiles (web only, 31 Dec 2026, from the published ratings): the percentile radar (`components/Radar.tsx`, the role's
  rated stats grouped by job; player pages, and overlaid on Compare in one role), "Plays like" on player pages
  (`components/Similar.tsx`: same role and scope, 100 less the mean percentile gap over shared stats, 75%+ of them),
  the Player finder (`finder/<role>/<scope>/<minutes>/j.<job>.<min>/s.<stat>.<min>`, `components/Finder.tsx`), and
  Key players and matchups on the Predictor (`components/Matchups.tsx`: line against line from minutes-weighted job
  scores; both sides switch to this season's ratings when either has under three players rated over all seasons).
  Explained on Methods under "Profiles and style"
- `pipeline/log_predictions.py` appends forecasts (model and Elo-only baseline) for fixtures not yet logged to
  `data/predictions_log.csv`: append-only, one row per fixture when first seen, only if dated after today. Run only by
  the scheduled workflow (`update_live.py --log-predictions`), right after simulate. Started 10 Dec 2026, first matchday MD7
- `pipeline/track_record.py` → adds `track_record` (logged forecasts scored against results: running accuracy and RPS
  v Elo only, calibration in 10% bins). Read-only on the log. Run after ratings
- 90% ranges: ratings.py bootstraps every player per-90 (all matches and v top 8) and the rating by match from
  `data/players_matches.csv`; `pipeline/team_ranges.py` → `team_ranges` (club goals for/against per match, for the
  Predictor). 2,000 resamples, seed 20261210. "Clear edge" only when ranges do not overlap. Run team_ranges after ratings
- End of Sportmonks access (the old CL trial is over; since 16 Dec 2026 the key is the Starter plan, top-5 leagues only, no
  CL; next billing 14 Jan 2027): `fetch_sportmonks.py` turns any failure (no
  key, refused, no answer, a fixture the plan no longer covers) into a WARNING, keeps every saved file, writes
  `data/sportmonks/NO_ACCESS` (gitignored; `player_source.SM_NO_ACCESS`) and exits 0; update_local.ps1 then skips the
  extract, and ratings.py keeps `data/player_ratings.json` as it is (the same path CI takes). `through` in player_ratings
  (the last complete round of the season in progress in the ratings) is shown by `DataCredit` on Compare, By position, player
  pages and Methods: "Player ratings through Matchday 6". A run that reaches Sportmonks again removes the marker
- `pipeline/fetch_sportmonks.py` per-match player stats for every main-draw match from Sportmonks (football API v3, league 2,
  key `SPORTMONKS_KEY` in `.env`, never printed; one request a second). Raw responses go to `data/raw/sportmonks/`
  (gitignored, never committed; resumes, never re-fetches). `pipeline/sportmonks_extract.py` → `data/sportmonks/`
  (gitignored until published): `player_matches.csv`, `coverage.csv` (share of matches and player-matches with each stat),
  `unmatched.csv` (players with no FBref name match, with club and minutes; only used for the Team of the Season labels).
  Fixtures are tied to matches.csv by date and score; fixtures played but not yet in matches.csv are left out
- Top 5 leagues (14 Dec 2026): Sportmonks confirmed in writing that its terms cover league data (the user, 15 Dec
  2026, reply to the league-terms email): the same four conditions (store locally; publish derived numbers only, which
  may stay up after the plan ends; no raw counts, match-by-match values, raw data or token in the repo; credit "Data
  provided by the Sportmonks Football API" linked). Unlike the CL data, each player's Sportmonks total minutes and match
  count MAY be shown as the sample size behind a league rating. Nothing changes for the CL figures already published.
  The user's order: league data first improves the CL ratings (kept only if a held-out test says so), league pages after. `pipeline/fetch_sportmonks_leagues.py` (Premier
  League, La Liga, Bundesliga, Serie A, Ligue 1; 2024/25-2026/27) → `data/raw/sportmonks/leagues/` (gitignored);
  `pipeline/sportmonks_league_extract.py` → `data/sportmonks/leagues/<league>/` (player_matches.csv in the CL extractor's
  columns, matches.csv; one player under two Sportmonks IDs at the same club is merged and printed);
  `pipeline/league_ratings.py` → `data/sportmonks/leagues/ratings.json` (derived only): the CL method within each league
  and role, opponent factor from each league's own Elo, all three seasons (900+) and 2026/27 (450+); a role under
  `MIN_GROUP` in a scope is not rated there (`unrated_roles`: one season's goalkeepers); Celta v Real Sociedad
  (21 Dec 2024) has no line-up drawing, so its starters take their primary role (the user). Matches against the
  league's top 6 by Elo (season end; to date for 2026/27; the user, 14 Dec 2026: 8 is 40% of a 20-club league) count 1.5 times; 90% ranges (`*_ci`) from resampling each
  player's matches 2,000 times (seed 20261210), every per 90, percentile, job score and rating recomputed. The rating definitions (stats, jobs, weights) live in `pipeline/rating_spec.py`, shared with ratings.py
  and build_db.py. Since 16 Dec 2026 (the user) the all-seasons scope (900+) discounts each
  role score by league minutes (`SAMPLE_HALF` 1500, the CL uses min(1, minutes/1500), ratings.py SAMPLE_FULL; not a 2,500 minimum), every role is rated in every league and scope (only under `LEAGUE_FLOOR`, 5, is one left out; under 25
  is "a small group" on the site), and league_ratings.py also writes the site's files `web/public/leagues/<league>.json`
  + `index.json` (committed; derived numbers plus each player's total minutes and matches, which the league terms allow;
  CI keeps them). The Leagues page (`web/src/components/Leagues.tsx`, `#leagues/<league>/<role>`) loads one league's
  file when it is opened and credits "Data provided by the Sportmonks Football API", linked; no badges or logos;
  `tests/test_league_site_files.py`
- `pipeline/build_db.py` → `data/backthree.duckdb` (gitignored, rebuilt every run and in CI): the cleaned CSVs (published
  player source only) plus parameter tables, then runs `pipeline/sql/*.sql` in name order (Elo, team seasons, strength of
  schedule, format effect, player leaderboards, position ratings). `pipeline/sql_check.py` compares each with app_data.json
  and the build stops on any difference; `tests/test_sql_layer.py` (pytest) does the same. Run after track_record. When a
  pandas table changes, change its SQL in the same change. Ratings use one score formula for a player and his population
  and stable sorts, so ties never depend on float noise
- `tests/test_predictions_log.py` fails if any committed row of the log changes (needs full git history)
- `pipeline/fetch_highlights.py` → `data/highlights.csv` (season, date, home, away, video_id; committed): each played
  match's video on CBS Sports Golazo (the user's choice, 16 Dec 2026), from the YouTube Data API (`YOUTUBE_API_KEY` in
  `.env` / Actions secret, sent in a header only). Lists the channel's uploads (no search calls), matches titles to
  matches by club names (`ALIASES`), 0-3 days after the match, the score if the title has one; extended highlights
  first. Rewritten from the channel every run (a removed video drops out); any failure warns and keeps the file.
  update_live.py runs it before the pipeline; analyze.py links `watch?v=` where a row exists, else a YouTube search.
  `tests/test_highlights.py`
- `pipeline/readme_results.py` → rewrites the README Results table (between `<!-- results:start/end -->`) from `predictor.json`
- `pipeline/og_image.py` redraws `web/public/og.png` (the link preview) from app_data.json on every run, in the site's fonts
  (`pipeline/fonts/`, SIL OFL). Same layout as the Download image card (`web/src/components/card.ts`): keep the two in step. Run last
- `pipeline/update_live.py` fetches 2026/27 results from football-data.org (key `FOOTBALL_DATA_KEY` in `.env`),
  rejects unexpected data (`validate`: wrong shape, unknown or repeated clubs, matchday outside 1-8, duplicate fixtures,
  scores not whole numbers 0-15; `tests/test_update_validation.py`), stops on any conflict with `cl_2026-27_uefa.csv`, writes new results, reruns the pipeline and copies `app_data.json`
- FBref is no longer fetched (the fetch scripts were removed once Sportmonks matched it). `data/players_advanced.csv`,
  `data/players_matches.csv` and `players_matches_fetched.json` stay committed as the published source (FBref's own
  consent from Sports Reference): finished seasons' raw counts and minutes on the site are FBref's, 2026/27's are UEFA's
  (above); the ratings are Sportmonks-derived, with FBref minutes and match counts as their sample sizes (FBref's 2026/27
  runs only through Matchday 5-6)
- `update_local.ps1` the post-matchday refresh in one command: pull, fetch new Sportmonks matches and extract,
  update_live.py (results + pipeline + copies), build, commit, push. From Sportmonks it commits only `data/player_ratings.json` (derived)
- `app/index.html` the original single-file prototype (reads `app/app_data.json`)
- `web/` the TypeScript + React (Vite) app; data contract in `web/src/types.ts`. The build splits `public/app_data.json` into
  `core.json` (first paint) and `players.json` (`players`, `player_ratings`; fetched on player, team and league pages, or
  2 s after load except on a phone (700px or less) or with data saving on) in `vite.config.ts`; the provisional ratings'
  player list goes to `provisional.json` (players.json keeps it empty), fetched only by a player page (`loadProvisional`); pages other than Home and Teams are lazy-loaded. Fonts are self-hosted in `web/public/fonts/` (no Google Fonts). The Bracket page (`components/Bracket.tsx`)
  uses `web/src/bracket.ts` (slots, draw decoding and share codes, mirroring bracket.py); `npm run check:bracket`
  (`web/scripts/check-bracket.mts`, run in the deploy) checks it against app_data.json. Picks are saved in localStorage
  (`btl-bracket-2026-27`, inside try/catch) and in the link (`#bracket/mine/<code>`)
- Addresses (1 Jan 2027): real paths, not hash routes. `web/src/paths.ts`: `ROOT` (the site's folder, worked out from
  the bundle's own URL), `href()` for every link, `asset()` for every data fetch, `routePath()`, `navigate()`
  (pushState; App.tsx turns clicks on the site's links into it). An old `#player/...` link is rewritten to its path on
  arrival. The build's `pages()` plugin (`web/vite.config.ts`) writes `dist/<section>/`, `dist/team/<Name-With-Hyphens>/`
  and `dist/player/<id>/` index.html files (relative paths deepened; own title, description, canonical, og:url),
  `404.html` (paths from the site root; any other address, such as a comparison, opens the app), `sitemap.xml` and
  `robots.txt`. `SITE_URL` overrides the address (default the GitHub Pages one). Search (`components/Search.tsx`): the
  masthead button, Ctrl/⌘+K or /; clubs, players (once players.json is in) and sections, accents ignored
- `.github/workflows/deploy.yml` builds data + site and publishes to GitHub Pages
- `.github/workflows/update-results.yml` runs `update_live.py` Wed + Thu 06:00 UTC, Sep-Jun, and Sundays in May-Jun (secret `FOOTBALL_DATA_KEY`),
  commits changed data and starts the deploy

## Commands (Windows)
- Python env: `python -m venv .venv` then `.\.venv\Scripts\python.exe -m pip install -r requirements.txt` (pinned; CI uses the same file)
- Rebuild data: run parse_matches, analyze, predictor, simulate, availability, ratings, ratings --preview, team_style, team_ranges, track_record, build_db, readme_results, og_image in that order, then copy `data/app_data.json` to `app/` and `web/public/`
- After each matchday: results, the whole pipeline (ratings included) and the deploy run automatically in the
  scheduled workflow (`update_live.py`; `--dry-run` to only check, `--pipeline-only` to rebuild without fetching).
  If it reports a conflict, fix the CSV by hand from UEFA.com. Sportmonks is the one manual step: run `.\update_local.ps1`
  (a few minutes a matchday; `-SkipResults`, `-NoPush`)
- Web app: `cd web`, `npm install`, `npm run dev` (http://localhost:5173), `npm run build`

## Rules
- Only real, sourced data. Never invent stats; if a source is missing, leave the field empty and say so.
- Sportmonks raw responses (`data/raw/sportmonks/`), the per-match file (`data/sportmonks/`) and the season totals
  (`data/players_sportmonks.csv`) are never committed or deployed (the repo is public), nor the token: only derived
  numbers (`data/player_ratings.json`), and the site gets only app_data.json.
  Every page using Sportmonks figures shows "Data: Sportmonks" linked (`DataCredit`, which adds FBref for totals,
  minutes and matches): Compare, By position, player pages and Methods; cards say "Data: Sportmonks". Never show a raw
  Sportmonks count (totals, match-by-match values, its minutes): only per-90s, percentiles, ratings, ranges and roles.
- Only seasons from 2024/25 onward.
- Keep the goals-model maths identical in `predictor.py`, `simulate.py`, `app/index.html` and `web/src/data.ts`.
- A new model feature only goes in if it improves the walk-forward test in `predictor.py`.
- When a field changes in `app_data.json`, update `web/src/types.ts` in the same change.
- Run `npm run build` (type-check) and the Python scripts before committing.
- Never edit, reorder or delete rows of `data/predictions_log.csv`, and never log by hand or backfill;
  `python -m unittest discover -s tests` and `python -m pytest tests` must pass.
- No UEFA logos or branding; the name is Back Three Lab.
- Security (see SECURITY.md): keys only in `.env` / Actions secrets, never in code, logs or the bundle (no `VITE_` secrets).
  Workflows start from `permissions: {}` and each job asks only for what it needs; actions are pinned to commit SHAs.
  Links from data go through `safeUrl` (http(s) only); no `innerHTML` or `dangerouslySetInnerHTML`. The CSP is added to
  production builds in `web/vite.config.ts`: a new external host (font, image, API) must be added there.

## Next up (see web/README.md)
Everything in `app/index.html` is ported to React, the rating race last (`components/RatingRace.tsx`, on the Teams page).
Design rules for the web app are at the top of `web/src/styles.css` and in `web/README.md`.
