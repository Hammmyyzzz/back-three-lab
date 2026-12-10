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
  and `players.coverage` (how far each player source runs in 2026/27). When `players_2026-27.csv` is refreshed,
  update `LEADERBOARD_THROUGH` in analyze.py to the matchday the leaderboards cover; FBref's is worked out from minutes
- `pipeline/predictor.py` → `data/predictor.json` (goals model chosen by walk-forward testing)
- `pipeline/simulate.py` → adds simulations, 2026/27 live odds, fixture forecasts and the predictor to `app_data.json`
- `pipeline/availability.py` → adds `availability` (absences from `data/availability_2026-27.csv`, filled by hand,
  format in `data/availability_README.md`) to `app_data.json`. An adjustment shown in the Predictor, not part of the tested model
- `pipeline/player_source.py` the player-stats source in one place: `season_totals(src)` and `match_rows(src)` give
  FBref's columns from either FBref (committed `players_advanced.csv`, `players_matches.csv`) or Sportmonks
  (`data/sportmonks/player_matches.csv`, local). `SPORTMONKS_PUBLISHED = True` (10 Dec 2026, the user has Sportmonks'
  written consent to store the data and publish derived numbers): the site's player stats are Sportmonks'. Only derived
  numbers are committed: `data/players_sportmonks.csv` (season totals, `TOTALS_COLUMNS`, written by sportmonks_extract.py)
  and `data/player_ratings.json` (ratings.py's output). Without the per-match file (CI) season_totals reads the totals,
  match_rows is None, ratings.py keeps player_ratings.json and build_db skips the two rating checks.
  `tests/test_sportmonks_gate.py` enforces it.
  analyze, availability and ratings read player stats only through it. Players are keyed by `pid`, never by name:
  the Sportmonks player ID, or on FBref (no IDs) the name's slug, split by hand in `data/player_identities.csv` where two
  people share a name. `player` is the display label (club added where names clash, accents ignored), `name` the plain
  name; app_data carries `id` on every player entry and web links use it (`#player/<id>`; old name links still resolve).
  `pipeline/player_identity.py` lists shared names; `tests/test_player_identity.py` fails if an id's clubs overlap in a
  season (two people merged), a published id is two Sportmonks players, or two ids would look alike on the page
- `pipeline/ratings.py` → adds `player_ratings` (per-90 percentiles by position, an opponent-adjusted
  statistical rating; weights from a logistic regression on `data/uefa_team_of_season.csv`, used only where they beat
  equal weights out of sample). Run after availability. `--preview` builds the same from Sportmonks while unpublished into
  `web/preview/sportmonks_PREVIEW.json` (gitignored; the dev server shows it with a preview banner, never the build) and
  leaves app_data.json alone. On FBref there is no overall midfielder rating (`NO_OVERALL`: no passing data); they get
  separate labelled scores (`SUBSCORES`). On Sportmonks every position has an overall rating, midfielders with passing and
  key passes. Extra stats (`CANDIDATES`: duels won, long balls, crosses, ...) join a position's rating only by forward
  selection on the out-of-sample TOTS AUC (`selection`; midfielders and defenders only, too few FW/GK picks); every stat
  not rated still has percentiles and shows on Compare under "Not in the rating". Big chances and chances created are
  recorded in too few 2024/25 matches to rate (`not_rated`); they and through balls are `extra_stats` (`EXTRA`), shown
  on Compare from the seasons that have them. Weights: equal, non-negative (`fit_nonneg`) or free, the simplest that
  tests best. Sportmonks midfielders also get an all-round score (`SUBSCORES`: every rated stat equally weighted), shown
  beside the rating and labelled as not tested against UEFA's picks
  Headlines come from the clearest verdicts (`clearestHeadline`)
- `pipeline/log_predictions.py` appends forecasts (model and Elo-only baseline) for fixtures not yet logged to
  `data/predictions_log.csv`: append-only, one row per fixture when first seen, only if dated after today. Run only by
  the scheduled workflow (`update_live.py --log-predictions`), right after simulate. Started 10 Dec 2026, first matchday MD7
- `pipeline/track_record.py` → adds `track_record` (logged forecasts scored against results: running accuracy and RPS
  v Elo only, calibration in 10% bins). Read-only on the log. Run after ratings
- 90% ranges: ratings.py bootstraps every player per-90 (all matches and v top 8) and the rating by match from
  `data/players_matches.csv`; `pipeline/team_ranges.py` → `team_ranges` (club goals for/against per match, for the
  Predictor). 2,000 resamples, seed 20261210. "Clear edge" only when ranges do not overlap. Run team_ranges after ratings
- `pipeline/fetch_sportmonks.py` per-match player stats for every main-draw match from Sportmonks (football API v3, league 2,
  key `SPORTMONKS_KEY` in `.env`, never printed; one request a second). Raw responses go to `data/raw/sportmonks/`
  (gitignored, never committed; resumes, never re-fetches). `pipeline/sportmonks_extract.py` → `data/sportmonks/`
  (gitignored until published): `player_matches.csv`, `coverage.csv` (share of matches and player-matches with each stat),
  `unmatched.csv` (players with no FBref name match, with club and minutes; only used for the Team of the Season labels).
  Fixtures are tied to matches.csv by date and score; fixtures played but not yet in matches.csv are left out
- `pipeline/build_db.py` → `data/backthree.duckdb` (gitignored, rebuilt every run and in CI): the cleaned CSVs (published
  player source only) plus parameter tables, then runs `pipeline/sql/*.sql` in name order (Elo, team seasons, strength of
  schedule, format effect, player leaderboards, position ratings). `pipeline/sql_check.py` compares each with app_data.json
  and the build stops on any difference; `tests/test_sql_layer.py` (pytest) does the same. Run after track_record. When a
  pandas table changes, change its SQL in the same change. Ratings use one score formula for a player and his population
  and stable sorts, so ties never depend on float noise
- `tests/test_predictions_log.py` fails if any committed row of the log changes (needs full git history)
- `pipeline/readme_results.py` → rewrites the README Results table (between `<!-- results:start/end -->`) from `predictor.json`
- `pipeline/og_image.py` redraws `web/public/og.png` (the link preview) from app_data.json on every run, in the site's fonts
  (`pipeline/fonts/`, SIL OFL). Same layout as the Download image card (`web/src/components/card.ts`): keep the two in step. Run last
- `pipeline/update_live.py` fetches 2026/27 results from football-data.org (key `FOOTBALL_DATA_KEY` in `.env`),
  rejects unexpected data (`validate`: wrong shape, unknown or repeated clubs, matchday outside 1-8, duplicate fixtures,
  scores not whole numbers 0-15; `tests/test_update_validation.py`), stops on any conflict with `cl_2026-27_uefa.csv`, writes new results, reruns the pipeline and copies `app_data.json`
- FBref is no longer fetched (the fetch scripts were removed once Sportmonks matched it). `data/players_advanced.csv`,
  `data/players_matches.csv` and `players_matches_fetched.json` stay committed as the published source until Sportmonks is
  published, so the live player stats stay as they are (2026/27 through Matchday 5-6) until then
- `update_local.ps1` the post-matchday refresh in one command: pull, fetch new Sportmonks matches and extract,
  update_live.py (results + pipeline + copies), build, commit, push. From Sportmonks it commits only the two derived files
- `app/index.html` the original single-file prototype (reads `app/app_data.json`)
- `web/` the TypeScript + React (Vite) app; data contract in `web/src/types.ts`
- `.github/workflows/deploy.yml` builds data + site and publishes to GitHub Pages
- `.github/workflows/update-results.yml` runs `update_live.py` Wed + Thu 06:00 UTC, Sep-Jan (secret `FOOTBALL_DATA_KEY`),
  commits changed data and starts the deploy

## Commands (Windows)
- Python env: `python -m venv .venv` then `.\.venv\Scripts\python.exe -m pip install -r requirements.txt` (pinned; CI uses the same file)
- Rebuild data: run parse_matches, analyze, predictor, simulate, availability, ratings, ratings --preview, team_ranges, track_record, build_db, readme_results, og_image in that order, then copy `data/app_data.json` to `app/` and `web/public/`
- After each matchday: results, the whole pipeline (ratings included) and the deploy run automatically in the
  scheduled workflow (`update_live.py`; `--dry-run` to only check, `--pipeline-only` to rebuild without fetching).
  If it reports a conflict, fix the CSV by hand from UEFA.com. Sportmonks is the one manual step: run `.\update_local.ps1`
  (a few minutes a matchday; `-SkipResults`, `-NoPush`)
- Web app: `cd web`, `npm install`, `npm run dev` (http://localhost:5173), `npm run build`

## Rules
- Only real, sourced data. Never invent stats; if a source is missing, leave the field empty and say so.
- Sportmonks raw responses (`data/raw/sportmonks/`) and the per-match file (`data/sportmonks/`) are never committed or
  deployed (the repo is public): only the derived season totals and ratings, and the site gets only app_data.json.
  Every page using Sportmonks figures shows "Data: Sportmonks" linked (`DataCredit`): Compare, By position, player pages,
  squads, the advanced player lists, the availability box and Methods; cards say "Data: Sportmonks".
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
Port the all-clubs rating race and the leagues view from `app/index.html` to React (everything else,
plus Home, club/player reports and Methods, is done; routes use the URL hash); then knockout simulation.
Design rules for the web app are at the top of `web/src/styles.css` and in `web/README.md`.
