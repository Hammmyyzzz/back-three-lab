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
- `pipeline/ratings.py` → adds `player_ratings` (per-90 percentiles by FBref position, an opponent-adjusted
  statistical rating; weights from a logistic regression on `data/uefa_team_of_season.csv`, used only where they beat
  equal weights out of sample). Run after availability. No overall rating for midfielders (`NO_OVERALL`: no passing data
  in our sources); they get separate labelled scores instead (`SUBSCORES`: attacking output = non-penalty goals + shots,
  defensive work = tackles won + interceptions). Headlines come from the clearest verdicts (`clearestHeadline`)
- `pipeline/log_predictions.py` appends forecasts (model and Elo-only baseline) for fixtures not yet logged to
  `data/predictions_log.csv`: append-only, one row per fixture when first seen, only if dated after today. Run only by
  the scheduled workflow (`update_live.py --log-predictions`), right after simulate. Started 10 Dec 2026, first matchday MD7
- `pipeline/track_record.py` → adds `track_record` (logged forecasts scored against results: running accuracy and RPS
  v Elo only, calibration in 10% bins). Read-only on the log. Run after ratings
- 90% ranges: ratings.py bootstraps every player per-90 (all matches and v top 8) and the rating by match from
  `data/players_matches.csv`; `pipeline/team_ranges.py` → `team_ranges` (club goals for/against per match, for the
  Predictor). 2,000 resamples, seed 20261210. "Clear edge" only when ranges do not overlap. Run team_ranges after ratings
- `pipeline/fetch_api_football.py` 2024/25 per-match player stats from API-Football (`fixtures/players`; free plan covers
  seasons 2022-2024 only, 100 requests a day reset 00:00 UTC, key `API_FOOTBALL_KEY` in `.env`). Raw responses go to
  `data/raw/api_football/` (gitignored; resumes, never re-fetches) and `--extract` writes `data/api_football_2024-25.csv`. Local only
- `pipeline/passing.py` → `passing` (the 2024/25 passing view on Compare and By position, kept out of the rating). Names are
  matched by club plus name; unmatched ones go to `data/api_football_unmatched.csv`, and `data/api_football_aliases.csv` holds
  only pairs the user has confirmed. Published only when all 189 matches are in. Run after team_ranges
- `tests/test_predictions_log.py` fails if any committed row of the log changes (needs full git history)
- `pipeline/readme_results.py` → rewrites the README Results table (between `<!-- results:start/end -->`) from `predictor.json`
- `pipeline/og_image.py` redraws `web/public/og.png` (the link preview) from app_data.json on every run, in the site's fonts
  (`pipeline/fonts/`, SIL OFL). Same layout as the Download image card (`web/src/components/card.ts`): keep the two in step. Run last
- `pipeline/update_live.py` fetches 2026/27 results from football-data.org (key `FOOTBALL_DATA_KEY` in `.env`),
  stops on any conflict with `cl_2026-27_uefa.csv`, writes new results, reruns the pipeline and copies `app_data.json`
- `pipeline/fetch_fbref.py` advanced player stats via soccerdata (run locally; FBref blocks servers)
- `pipeline/fetch_match_logs.py` per-match player stats from FBref match reports → `data/players_matches.csv`
  and the fetch date per season → `data/players_matches_fetched.json` (shown on Compare). ratings.py uses it for the
  "vs top-8 Elo" lines and checks it against season totals. FBref requests go through `pipeline/fbref_strict.py`: ordinary Chrome,
  7 s+ between requests, and a hard stop (exit 2) on any CAPTCHA or block, never solved, retried or worked around; keep it so
- `update_local.ps1` the post-matchday refresh in one command (the FBref part GitHub cannot do): pull, re-fetch 2026/27 FBref
  season totals and match reports, update_live.py (results + pipeline + copies), build, commit, push
- `app/index.html` the original single-file prototype (reads `app/app_data.json`)
- `web/` the TypeScript + React (Vite) app; data contract in `web/src/types.ts`
- `.github/workflows/deploy.yml` builds data + site and publishes to GitHub Pages
- `.github/workflows/update-results.yml` runs `update_live.py` Wed + Thu 06:00 UTC, Sep-Jan (secret `FOOTBALL_DATA_KEY`),
  commits changed data and starts the deploy

## Commands (Windows)
- Python env: `python -m venv .venv` then `.\.venv\Scripts\python.exe -m pip install pandas numpy scikit-learn scipy pillow soccerdata`
- Rebuild data: run parse_matches, analyze, predictor, simulate, availability, ratings, team_ranges, passing, track_record, readme_results, og_image in that order, then copy `data/app_data.json` to `app/` and `web/public/`
- After each matchday: results, the whole pipeline (ratings included) and the deploy run automatically in the
  scheduled workflow (`update_live.py`; `--dry-run` to only check, `--pipeline-only` to rebuild without fetching).
  If it reports a conflict, fix the CSV by hand from UEFA.com. FBref is the one manual step: run `.\update_local.ps1`
  (about 15 min a matchday; `-SkipResults`, `-NoPush`)
- Web app: `cd web`, `npm install`, `npm run dev` (http://localhost:5173), `npm run build`

## Rules
- Only real, sourced data. Never invent stats; if a source is missing, leave the field empty and say so.
- Only seasons from 2024/25 onward.
- Keep the goals-model maths identical in `predictor.py`, `simulate.py`, `app/index.html` and `web/src/data.ts`.
- A new model feature only goes in if it improves the walk-forward test in `predictor.py`.
- When a field changes in `app_data.json`, update `web/src/types.ts` in the same change.
- Run `npm run build` (type-check) and the Python scripts before committing.
- Never edit, reorder or delete rows of `data/predictions_log.csv`, and never log by hand or backfill;
  `python -m unittest discover -s tests` must pass.
- No UEFA logos or branding; the name is Back Three Lab.

## Next up (see web/README.md)
Port the all-clubs rating race and the leagues view from `app/index.html` to React (everything else,
plus Home, club/player reports and Methods, is done; routes use the URL hash); then knockout simulation.
Design rules for the web app are at the top of `web/src/styles.css` and in `web/README.md`.
