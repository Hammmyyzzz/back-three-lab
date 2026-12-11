# Back Three Lab

**Champions League analytics for the 36-team format: ratings, simulations and a match predictor tested on games it never saw.**

**Live site: https://hammmyyzzz.github.io/back-three-lab/**

![Back Three Lab team leaderboard, 1280px wide](docs/screenshot.png)

## What it does

- **Home:** leads with the biggest finding in the data (which club gained most from the new format), one chart and four key numbers.
- **Teams:** sortable season leaderboards with a performance index, expected points and strength of schedule.
- **Players:** scorers and assisters across all three seasons or one at a time, by position, plus FBref stats (shots, tackles, saves, per 90).
- **Compare:** any two players side by side, stat by stat, with a plain verdict on each ("clear edge" only when the
  90% ranges don't overlap), their rating, and how they do against top-eight opponents (the big-game split).
- **By position:** a statistical rating for every player with 900+ minutes, ranked within his position; players
  who also play a second position are listed there too.
- **Who benefits:** the old 32-team format (2021/22-2023/24) against the new one, by club and by country.
- **Simulator:** each league phase replayed 10,000 times, and live 2026/27 odds for the top 8, play-offs and elimination.
- **Bracket:** projected, live and make-your-own. The same runs carried through the knockouts under UEFA's rules give
  each club's odds of reaching every round and winning, and the most likely bracket with draw-dependent pairings shown
  both ways; once the draws are made, the real pairings and results come in and replace the simulated ones. Make your own
  shows the model's chance for every pick, the chance it all comes true, a boldest-pick badge, a share link and an image card.
- **Predictor:** any two clubs, with win/draw/loss odds, expected goals and likely scores.
- **Track record:** every forecast is logged before kick-off in an append-only file, then scored against the result:
  running accuracy and RPS against an Elo-only baseline, and a calibration chart (did 30% chances happen 30% of the time?).
- **Matches:** a searchable log of every result with the model's pre-match odds and highlight links, upsets marked
  (the 20% rule: the winner had less than a 1-in-5 chance before kick-off; draws and shoot-outs never count), and a
  forecast for every fixture still to play.
- **Club and player reports:** a page for every club and player (`#team/Arsenal`), with a headline stat, a plain-English summary written from the data, the club's Elo rating through the new format, and the detail tables.
- **Methods:** Elo, the Poisson goals model, Dixon-Coles, walk-forward testing and the Monte Carlo in plain English, with the real test results and the limitations.

The live site is the TypeScript + React app in `web/`. Every view has its own link, down to a chosen
comparison (`#compare/harry-kane/vinicius-junior`), and Compare, the Predictor, club and player pages have
**Copy link** and **Download image** buttons: the image is a 1200×675 card with the verdict and key figures.
It is styled like night-match broadcast graphics ("Floodlit"): dark by default, with a light theme, and built for phone width first.
The original single-file prototype (`app/index.html`) still holds the all-clubs rating race and the leagues
view, which are next to port ([roadmap](web/README.md)).

## How the model works

- **Elo ratings.** Every club starts at 1500 and is updated after each match (K = 32, 60 points of
  home advantage, bigger wins move ratings more, a shoot-out counts as a draw).
- **Poisson goals model.** Each side's expected goals come from a ridge-penalised Poisson regression
  on four things: the club's attack and the opponent's defence strength, the Elo gap before kick-off,
  country strength (how clubs from the same league have done, which helps with newcomers) and home
  advantage (switched off for the final).
- **Dixon-Coles.** A correction for low scores (0-0, 1-0, 0-1, 1-1), which a plain Poisson model tends to misprice.
- **Walk-forward testing.** For every matchday the model is refitted only on matches played before it,
  then predicts that day. Nine candidate models were compared this way on 2025/26 (the tuning
  season). The chosen one was then checked on 2026/27, which was held out. Head-to-head, recent form and
  old-format records were tested and left out.
- **Knockouts.** Each run goes on through the play-offs, round of 16, quarter-finals, semi-finals and final:
  draws as coin flips under UEFA's rules (only the real pairings once drawn), two legs with home advantage in each,
  extra time, penalties as 50/50, and a neutral final except for the stadium's own club (Atlético Madrid in 2027).
  The rules follow UEFA's 2026/27 regulations (Articles 19-22) and are tested by rebuilding the real 2024/25 and
  2025/26 brackets tie by tie (`tests/test_bracket_rules.py`).
- **Monte Carlo.** The remaining fixtures are played 10,000 times from the model's expected goals,
  ranked by points, then UEFA's tiebreaks in order (goal difference, goals, away goals, wins, away wins,
  then opponents' points, goal difference and goals). With the full order the 2024/25 table matches UEFA's
  official one: Real Madrid 11th and Bayern 12th, level until away wins, where an earlier version had them swapped.
- **Known absences.** An optional adjustment, shown beside the tested figures and never mixed into them. A missing
  player's share of his club's goals and assists (and, for defenders and goalkeepers, of their minutes) is halved, on the
  assumption that his replacement produces about half as much, and no club's expected goals move more than 20% either
  way. The view is paused until the injury research covers every club.
- **Player rating.** On the site: FBref's per-90 stats, rated within each FBref position (goalkeeper, defender,
  midfielder, forward), opponent-adjusted, with weights tested against UEFA's Team of the Season (equal, non-negative or
  free, whichever tests best); midfielders get separate scores but no overall rating, as FBref has no passing data.
- **Confidence ranges.** Every per-90 figure and rating has a 90% range from 2,000 bootstrap resamples of the
  player's matches, overall and against top-eight opponents. Compare calls a "clear edge" only when two ranges
  don't overlap; otherwise it says the data can't separate them.
- **Built locally, not yet published.** A role rating from Sportmonks data, waiting on Sportmonks' consent to publish. Each player is compared only with others in the role he started in (from the line-ups:
  goalkeeper, centre-back, full-back or wing-back, central midfielder, attacking midfielder or winger, striker) and
  rated on that role's jobs, such as defending, passing, creating, carrying and scoring for a central midfielder. A job
  is the average of its stats' percentiles; a role's main jobs count double. Defensive and passing numbers are adjusted
  for possession; goals, assists and shots for opponent strength. Nothing is fitted to UEFA's Team of the Season; it is used
  only as a check.

## Results

<!-- results:start -->
Held-out check on **108 matches of 2026/27** (Matchdays 1-6),
predicted walk-forward. Generated from `data/predictor.json` by `pipeline/readme_results.py`
after every update; last results on 2026-12-09.

| | This model | Elo-only model |
|---|---:|---:|
| Correct result (win/draw/loss) | 62.0% | 62.0% |
| RPS (lower is better) | 0.194 | 0.208 |
| Goals MAE per team | 1.082 | 1.107 |

Both models picked the right result in 67 of 108 matches; the clearer gain is in RPS, which scores the full probabilities rather than only the most likely result. Settings were chosen on all 189 matches of 2025/26.
<!-- results:end -->

## Data sources

| Data | Source | Licence |
|---|---|---|
| Matches 2024/25, 2025/26 and the 2021/22-2023/24 baseline | [openfootball/champions-league](https://github.com/openfootball/champions-league) | CC0 1.0 (public domain), [copy here](data/raw/OPENFOOTBALL_LICENSE.md) |
| 2026/27 results and fixtures | UEFA.com fixtures and results page, cross-checked against Wikipedia (Matchdays 1-3) | Facts only; Wikipedia text is CC BY-SA 4.0 |
| 2026/27 automatic updates | [football-data.org](https://www.football-data.org) API, free tier | Used under football-data.org's terms |
| Player statistics on the site: minutes, goals, shots, tackles, interceptions, crosses, saves | [FBref](https://fbref.com) | Used under Sports Reference's terms; no open licence |
| Goals, assists and appearances | UEFA's official statistics (public stats feed, every player; checked against FBref in `tests/test_scoring.py`) | Facts only; no open licence |

Sportmonks player data is used only in local development while its consent to publish is pending; nothing from it is
in this repository or on the site.

Unofficial project, not affiliated with UEFA. No UEFA logos or branding are used.

## How it updates

A GitHub Actions workflow ([`update-results.yml`](.github/workflows/update-results.yml)) runs every
Wednesday and Thursday at 06:00 UTC from September to June, after the Tuesday and Wednesday games, and on
Sundays in May and June for the final. It fetches results from football-data.org and checks them against the
stored file. If anything disagrees, such as a score, a date or a missing match, or a knockout pairing or host
breaks UEFA's rules, it stops without changing anything. Otherwise
it reruns the full pipeline, logs forecasts for any fixture not yet logged, redraws the link-preview image,
commits the new data and redeploys the site. It can also be started by hand from the Actions tab. Every
deploy runs the tests first (including the SQL check, the append-only prediction log and the design tokens).

## SQL

The cleaned data is also loaded into a DuckDB database, `data/backthree.duckdb`, by
[`pipeline/build_db.py`](pipeline/build_db.py). It holds the matches, fixtures, old-format baseline,
player leaderboards, player season and match stats (the published source only) and the predictions log.
The database is rebuilt on every pipeline run and in CI, and is not committed.

The main analysis tables are written again as SQL in [`pipeline/sql/`](pipeline/sql/):

- Elo ratings, replayed match by match with a recursive query
- team-season tables, with strength of schedule
- the format effect (which clubs and countries gained from the 36-team format)
- the all-seasons player leaderboards
- the player ratings: FBref position ratings on the site; locally, from Sportmonks, the role ratings (line-up roles, possession- and opponent-adjusted per-90s, percentiles within each role, the jobs and the weighted rating)

The rating weights are passed to SQL from app_data.json as a table.
[`pipeline/sql_check.py`](pipeline/sql_check.py) compares every SQL table with the pandas output, value
for value, and the build stops if any number differs. `python -m pytest tests` runs the same comparison
(`tests/test_sql_layer.py`).
To explore the data:

```powershell
.\.venv\Scripts\python.exe -c "import duckdb; print(duckdb.connect('data/backthree.duckdb').sql('SELECT * FROM team_seasons ORDER BY elo_end DESC LIMIT 10').df())"
```

## Security

A static site with no accounts and no server of its own ([SECURITY.md](SECURITY.md)). API keys live only in a
gitignored `.env` and GitHub Actions secrets, never in code, logs or the built site. Workflows start with no
permissions and each job asks only for what it needs; actions are pinned to commit SHAs. Production builds carry a
Content-Security-Policy, links that come from data must be http(s), and nothing is inserted as raw HTML.

## Design

Every font, size, colour, spacing step, border and radius is a token in one place, the `:root` block at the
top of [`web/src/styles.css`](web/src/styles.css); `tests/test_design_tokens.py` fails if a font family, font
size or colour is written anywhere else (styles, components, the download card or the link preview).

| Tokens | Values |
|---|---|
| Fonts | `--display` Big Shoulders Display, for headlines, tabs and big numbers; `--text` Public Sans, for text, inputs and labels; `--num` the same Public Sans with tabular figures, for stats and tables, so numbers never switch face mid-line. Both self-hosted as subset WOFF2 files in `web/public/fonts/` (SIL OFL, licences alongside), so no request leaves the site |
| Text sizes | `--fs-xs` 13px (captions, table headers, chart text) · `--fs-sm` 14px (tables, controls, notes) · `--fs-md` 16px (body) · `--fs-lg` 18px (standfirsts, Methods) |
| Display sizes | `--fs-h1`, `--fs-h2`, `--fs-h3` (24px, also scores), `--fs-num` (key figures), `--fs-num-hero` (a report's headline figure) |
| Weights | `--w-regular` 400 and `--w-bold` 600 for Public Sans; `--w-num` 400 and `--w-num-bold` 600 for stats; `--w-nav` 700 for the section tabs; `--w-display` 800 for Big Shoulders; `--w-brand` 900 for the wordmark only |
| Colours | `--bg` (pitch green-black / chalk white), `--ink`, `--mute`, `--rule`, `--strong-rule`, `--faint`, `--hover`, `--track`, `--control-border`, `--accent` and `--accent-fill` (floodlight yellow, only for the selected club, the favourite and upsets), `--support` (cyan, the second club), `--on-accent`, `--heat-fill` (probability heatmaps; `heat()` in `ui.tsx` skips the middle shades so every cell's text passes 4.5:1), `--rk-1` to `--rk-5` (one low-to-high scale for percentile and rating chips) and `--kit-<club>` / `--kit-<club>-2` (kit colours for club chips; colours only, no badges). Each theme colour is a `light-dark()` pair: dark is the default, the toggle stores the choice in `localStorage` (`btl-theme`) |
| Spacing | `--sp-0` to `--sp-7`: 2, 4, 8, 12, 16, 24, 32 and 48px |
| Borders and controls | `--line` 1px rule, `--line-strong` 2px rule, `--bw-bar` 3px, `--radius` 2px; chips, selects and inputs share `--control-h` 44px and `--control-px` 14px. Motion: `--dur` 160ms, `--dur-slow` 280ms, off under `prefers-reduced-motion` |

The download cards and `og.png` read the same tokens: `card.ts` resolves them from the stylesheet when it
draws, and `og_image.py` reads the dark colours from `styles.css`.

## Run it locally

Python 3.12 and Node 22 (Windows commands; on macOS/Linux use `.venv/bin/python`).

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe pipeline\parse_matches.py
.\.venv\Scripts\python.exe pipeline\analyze.py
.\.venv\Scripts\python.exe pipeline\predictor.py
.\.venv\Scripts\python.exe pipeline\simulate.py
.\.venv\Scripts\python.exe pipeline\availability.py
.\.venv\Scripts\python.exe pipeline\ratings.py
.\.venv\Scripts\python.exe pipeline\team_ranges.py
.\.venv\Scripts\python.exe pipeline\track_record.py
.\.venv\Scripts\python.exe pipeline\build_db.py
.\.venv\Scripts\python.exe pipeline\readme_results.py
Copy-Item data\app_data.json web\public\
cd web; npm install; npm run dev    # http://localhost:5173
```

To pull new results yourself, put `FOOTBALL_DATA_KEY=...` in a `.env` file and run
`pipeline\update_live.py`, which does all of the above. `--dry-run` only checks.

## Limitations

- **Knockout odds rest on assumptions.** Penalties are a coin flip and extra time runs at a third of the normal
  scoring rate (too few shoot-outs and extra times in the data to test either), and every draw outcome counts as equally
  likely. The bracket rules are checked against the real 2024/25 and 2025/26 knockouts (`tests/test_bracket_rules.py`).
- **Injuries are a manual adjustment, paused for now.** Absences come from a hand-kept, sourced file
  ([format](data/availability_README.md)). The 50% replacement factor and the 20% caps are assumptions, not fitted:
  there is no injury history to test them on. A club's rating already includes the matches it played without the
  player, so part of an absence can be counted twice. The view stays off until every club's injury research is at
  least "limited" ([coverage](data/availability_coverage_2026-27.csv)), so researched clubs are not marked down while
  clubs with research gaps look fully fit.
- **No xG model.** Predictions use goals, not expected goals: the player data has no xG column.
- **No passing stats yet.** The site's player data (FBref) has no passing, so midfielders have no overall rating.
  Passing comes with the Sportmonks data, which stays off the site until Sportmonks gives permission to publish.
- **FBref use is pending confirmation.** Sports Reference has said academic use is fine under its terms; a question
  about the automated fetch is still open, so no new FBref data is fetched until it is answered and the 2026/27
  player stats run only to the last fetch.
- **Players are keyed by ID, not name.** FBref has no player IDs, so players are keyed by name, and two people
  FBref lists under one name are split by hand in [`data/player_identities.csv`](data/player_identities.csv)
  (FBref had merged Man City's Nico González with the Argentine Nicolás González). Where two players share a name,
  the site adds the club. `pipeline/player_identity.py` lists every shared name.
- **Small test set.** The held-out season is enough to compare models but not to settle small differences, and
  the Track record has no scored matches until Matchday 7.

## Built by

Hamza Malik

Python (pandas, NumPy, scikit-learn, SciPy) for the pipeline; TypeScript,
React and Vite for the site; GitHub Actions and GitHub Pages for updates and hosting.
